import { sinBeneficiosSql } from '../../web/src/beneficiosRegla';
import type { Ctx } from './env';
import { HttpError } from './env';
import { visibleSql } from './alcance';
import { acceso, ncVisibleSql } from './noConformidades';
import { feriados, habilesEntre, hoyBA, plazos } from './ncPlazos';

// No conformidades, parte 5 (P6; docs/NO-CONFORMIDADES.md): los números, para Analíticas, el Inicio y la reunión semanal.
// Cada persona ve los de las no conformidades que ve (las mismas reglas que la lista), así que Dirección ve todas y una
// vendedora, las suyas. La tasa es cada 100 pedidos que ve, cargados en el período.

interface Fila {
  id: number; numero: number; estado: string; severidad: string | null; causa: string | null; origen_falla: string | null; area: string | null; destino: string;
  fecha_reclamo: string; fecha_solucion: string | null; fecha_cierre: string | null; resuelta_at: string | null; created_at: string; costo: number | null;
  responsable_id: number | null; responsable_nombre: string | null; accion: string | null; verif_fecha: string | null; cliente: string | null; empresa: string | null;
  responsable: string | null; proveedor: string | null; recupero: number | null; satisfaccion: number | null;
}
const contar = (xs: Array<string | null>) => Object.entries(xs.reduce<Record<string, number>>((a, x) => { const k = x ?? 'Sin definir'; a[k] = (a[k] ?? 0) + 1; return a; }, {}))
  .map(([nombre, n]) => ({ nombre, n })).sort((a, b) => b.n - a.n);
const fecha = (v: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) ? String(v) : null);

export async function numerosNc(db: D1Database, ctx: Ctx, q: { desde?: string; hasta?: string }) {
  const user = ctx.user;
  acceso(user);
  const hoy = hoyBA();
  const desde = fecha(q.desde) ?? `${hoy.slice(0, 7)}-01`, hasta = fecha(q.hasta) ?? hoy;
  if (desde > hasta) throw new HttpError(400, 'El período empieza después de terminar.');
  const fer = await feriados(db);
  const { results } = await db.prepare(`SELECT n.*, co.name AS empresa, COALESCE(ur.name, n.responsable_nombre) AS responsable FROM no_conformidades n
      LEFT JOIN records co ON co.id = n.company_id LEFT JOIN users ur ON ur.id = n.responsable_id
      WHERE n.deleted_at IS NULL AND ${await ncVisibleSql(db, user)}`).all<Fila>();
  const enPeriodo = (d: string | null) => !!d && d >= desde && d <= hasta;
  const nuevas = results.filter((n) => enPeriodo(n.fecha_reclamo));
  const abiertas = results.filter((n) => n.estado !== 'Cerrada').map((n) => ({ ...n, ...plazos(n, fer, hoy) }));
  const resueltas = results.filter((n) => n.resuelta_at && enPeriodo(hoyBA(new Date(n.resuelta_at))));
  const dias = resueltas.map((n) => habilesEntre(n.fecha_reclamo, hoyBA(new Date(n.resuelta_at!)), fer));
  const pedidos = (await db.prepare(`SELECT COUNT(*) AS n FROM records r WHERE r.object_type = 'order' AND r.archived = 0 AND ${sinBeneficiosSql()} AND ${visibleSql('r', user)}
      AND substr(r.created_at, 1, 10) BETWEEN ? AND ?`).bind(desde, hasta).first<{ n: number }>())?.n ?? 0;
  const atrasada = (n: (typeof abiertas)[number]) => ({ id: n.id, codigo: `NC-${String(n.numero).padStart(4, '0')}`, cliente: n.empresa ?? n.cliente, severidad: n.severidad,
    etapa: n.etapa_texto, vence: n.vence, atraso: n.atraso, responsable: n.responsable });
  const porCausa = contar(nuevas.map((n) => n.causa));
  return {
    periodo: { desde, hasta },
    nuevas: nuevas.length,
    por_severidad: contar(nuevas.map((n) => n.severidad)),
    por_causa: porCausa,
    por_origen: contar(nuevas.map((n) => n.origen_falla)),
    por_area: contar(nuevas.map((n) => n.area ?? n.destino)),
    // Las causas que se repiten en el período (dos o más): para la reunión semanal.
    se_repiten: porCausa.filter((c) => c.n >= 2 && c.nombre !== 'Sin definir'),
    costo: Math.round(nuevas.reduce((a, n) => a + (n.costo ?? 0), 0) * 100) / 100,
    // Parte 6: a qué proveedor se le reclamó, cuánto se le recuperó y cómo quedó el cliente (1 a 5).
    por_proveedor: contar(nuevas.filter((n) => n.proveedor).map((n) => n.proveedor)),
    recuperado: Math.round(nuevas.reduce((a, n) => a + (n.recupero ?? 0), 0) * 100) / 100,
    satisfaccion: (() => { const xs = nuevas.map((n) => n.satisfaccion).filter((x): x is number => x != null); return xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null; })(),
    cerradas: results.filter((n) => enPeriodo(n.fecha_cierre)).length,
    resueltas: resueltas.length,
    dias_para_resolver: dias.length ? Math.round((dias.reduce((a, b) => a + b, 0) / dias.length) * 10) / 10 : null,
    pedidos, cada_100_pedidos: pedidos ? Math.round((nuevas.length / pedidos) * 1000) / 10 : null,
    // Ahora (no dependen del período).
    abiertas: abiertas.length,
    en_verificacion: abiertas.filter((n) => n.estado === 'En verificación').length,
    vencidas: abiertas.filter((n) => n.vencida).length,
    por_etapa: contar(abiertas.map((n) => n.etapa_texto)),
    graves_atrasadas: abiertas.filter((n) => n.vencida && ['Grave', 'Crítica'].includes(n.severidad ?? '')).sort((a, b) => b.atraso - a.atraso).slice(0, 20).map(atrasada),
    mias_atrasadas: abiertas.filter((n) => n.vencida && n.responsable_id === user.id).slice(0, 20).map(atrasada),
  };
}
