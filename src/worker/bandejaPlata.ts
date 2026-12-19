import type { Ctx } from './env';
import { HttpError } from './env';
import { duenosVistos, esDeposito, esMarketing, esOperaciones, gerenciaDe, ladoComercial } from './alcance';
import { esDireccion } from './direccion';
import { kpisEos, unidadesEosDe, UNIDADES_EOS, type UnidadEos } from './eos';
import { UNIDADES } from './records';
import { hoyBA, feriados, habilesEntre } from './ncPlazos';
import type { ItemBandeja } from './bandeja';

// Prioridades, pestañas «Decisiones» (negocios frenados) y «Plata» (docs/PRIORIDADES.md). Solo lee: las acciones de los
// negocios pasan por las rutas de la pantalla (bandeja.ts, llamarApi).

const ANULADO = '3c85a297-e9ce-400b-b42e-9f16853d69d6';   // etapa «Anulado» de pedidos (montos.ts)
const FRENADO_ETAPA = 21;      // días en la misma etapa
const FRENADO_ACTIVIDAD = 14;  // días sin actividad
const DIA = 86_400_000;

// Negocios propios abiertos que no se mueven: 21 días en la misma etapa, 14 sin actividad y sin una tarea abierta.
export async function negociosFrenados(db: D1Database, ctx: Ctx): Promise<Array<ItemBandeja & { orden: number }>> {
  const ahora = Date.now();
  const { results } = await db.prepare(`SELECT r.id, r.name, COALESCE(r.amount, 0) AS amount, r.close_date, s.label AS etapa,
      COALESCE(r.stage_entered_at, r.created_at) AS entro, COALESCE(r.last_activity_at, r.created_at) AS actividad
    FROM records r JOIN stages s ON s.id = r.stage_id
    WHERE r.object_type = 'deal' AND r.archived = 0 AND s.is_closed = 0 AND r.owner_id = ?
      AND COALESCE(r.stage_entered_at, r.created_at) < ? AND COALESCE(r.last_activity_at, r.created_at) < ?
      AND NOT EXISTS (SELECT 1 FROM activity_links l JOIN activities a ON a.id = l.activity_id
        WHERE l.record_id = r.id AND a.type = 'task' AND COALESCE(a.status, '') != 'COMPLETED')
    ORDER BY r.amount DESC LIMIT 15`)
    .bind(ctx.user.id, new Date(ahora - FRENADO_ETAPA * DIA).toISOString(), new Date(ahora - FRENADO_ACTIVIDAD * DIA).toISOString())
    .all<{ id: number; name: string; amount: number; close_date: string | null; etapa: string; entro: string; actividad: string }>();
  const hoy = hoyBA();
  const fer = await feriados(db);
  return results.map((d) => {
    const dias = Math.floor((ahora - Date.parse(d.entro)) / DIA);
    const sinTocar = Math.floor((ahora - Date.parse(d.actividad)) / DIA);
    const cierre = d.close_date ? d.close_date.slice(0, 10) : null;
    const vencido = cierre != null && cierre < hoy;
    const monto = d.amount > 0 ? ` · ${pesos(d.amount)}` : '';
    return {
      clave: `negocio:${d.id}`, tipo: 'negocio' as const, pestana: 'decisiones' as const,
      semaforo: vencido ? 'rojo' as const : 'amarillo' as const,
      titulo: d.name,
      detalle: `${dias} días en ${d.etapa}${monto}`,
      deduccion: vencido
        ? `El cierre era el ${cierre!.slice(8, 10)}/${cierre!.slice(5, 7)} (hace ${habilesEntre(cierre!, hoy, fer)} días hábiles) y no tiene nada pendiente.`
        : `Nadie lo tocó en ${sinTocar} días y no tiene ninguna tarea abierta.`,
      vence_at: cierre, link: `/deals/${d.id}`,
      registro: { id: d.id, type: 'deal', name: d.name },
      acciones: [
        { clave: 'seguimiento' as const, etiqueta: 'Seguimiento mañana' },
        { clave: 'cierre' as const, etiqueta: 'Cierre en 2 semanas' },
        { clave: 'abrir' as const, etiqueta: 'Abrir', link: `/deals/${d.id}` },
      ],
      recomendada: 'seguimiento' as const,
      recomendacion: vencido ? 'Llamalo o escribile mañana, o mové el cierre' : 'Agendá un seguimiento para mañana',
      orden: Date.parse(d.actividad),
    };
  });
}

const pesos = (n: number) => `$ ${Math.round(n).toLocaleString('es-AR')}`;

// Lo de plata que le toca: pedidos con saldo por cobrar, pedidos por facturar y cómo vienen los pedidos de la semana.
// Mismos permisos que el Inicio comercial (KPIs EOS): Marketing, Producción, Logística y Depósito no.
export async function plata(db: D1Database, ctx: Ctx) {
  const u = ctx.user;
  if (esMarketing(u) || esOperaciones(u) || esDeposito(u)) throw new HttpError(403, 'La plata es del lado comercial: no está en tu perfil.');
  const duenos = await duenosVistos(db, u);
  const ob = duenos == null ? [] : [...duenos];
  const ow = duenos == null ? '' : ob.length ? ` AND r.owner_id IN (${ob.map(() => '?').join(', ')})` : ' AND 0';
  const n = (campo: string) => `CAST(json_extract(r.props, '$.${campo}') AS REAL)`;
  const consulta = (campo: string) => db.prepare(`SELECT r.id, r.name, ${n(campo)} AS monto, r.owner_id,
      json_extract(r.props, '$.fecha_pedido') AS fecha
    FROM records r WHERE r.object_type = 'order' AND r.archived = 0
      AND COALESCE(json_extract(r.props, '$.hs_pipeline_stage'), '') != ? AND ${n(campo)} > 1${ow}
    ORDER BY monto DESC`).bind(ANULADO, ...ob);
  const [cobrar, facturar] = await db.batch([consulta('saldo_pendiente_de_pago_mxn'), consulta('importe_por_facturar')]);
  const resumen = (rs: unknown[]) => {
    const filas = rs as Array<{ id: number; name: string; monto: number; fecha: string | null }>;
    return {
      total: Math.round(filas.reduce((s, f) => s + f.monto, 0)), n: filas.length,
      pedidos: filas.slice(0, 10).map((f) => ({ id: f.id, nombre: f.name, monto: Math.round(f.monto), fecha: f.fecha, link: `/orders/${f.id}` })),
    };
  };

  // Pedidos de la semana: los de la persona; la gerencia, los de su unidad; Dirección y quien no es de Ventas, todo.
  const gt = gerenciaDe(u);
  let owner: number | null = u.id;
  let unidades: UnidadEos[];
  if (esDireccion(u) || !ladoComercial(u)) { owner = null; unidades = [...UNIDADES_EOS]; }
  else if (gt != null) { owner = null; unidades = UNIDADES_EOS.filter((k) => UNIDADES[k].team === gt); }
  else unidades = unidadesEosDe(u);
  const ventas = [];
  for (const k of unidades) {
    const r = await kpisEos(db, owner, k);
    ventas.push({ unidad: k, nombre: r.nombre, pedidos: r.pedidos, semana_anterior: r.semana_anterior, estimacion: r.estimacion.monto });
  }
  return {
    de: duenos == null ? 'todos' : ob.length > 1 ? 'tuyos y de quienes ves' : 'tuyos',
    cobrar: resumen(cobrar.results), facturar: resumen(facturar.results), ventas,
  };
}
