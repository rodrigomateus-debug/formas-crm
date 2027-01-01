import type { User } from './env';
import { HttpError } from './env';
import { idsVisibles } from './alcance';
import { FUENTES, registrosDe } from './eosNumeros';
import { etapasDePedido } from './eosVinculos';
import { codigoNc, ncVisibleSql, sinNc } from './noConformidades';
import { UNIDADES } from './records';
import { diaAr, lunesDe, SEMANAS, semanasCerradas } from '../eosReglas';

// Qué hay detrás de un número que carga el Hub (docs/EOS.md, «Vínculos»): los pedidos, los negocios o las no conformidades de esa
// semana. Con el perfil de cada uno: lo que no puede ver se cuenta, sin decir qué es. El número quedó fijo el lunes y la lista se
// arma ahora, así que puede no dar igual: la pantalla lo dice.

export interface Detras { id: number; objeto: 'order' | 'deal' | 'nc'; nombre: string; url: string; dia: string | null; monto: number | null; tarde: boolean; pactada: string | null; detalle: string | null; persona: number | null }
const MAX = 100;

export async function detras(db: D1Database, user: User, n: { fuente: string | null; fuente_unidad: string | null }, pedida?: string) {
  const f = n.fuente ? FUENTES[n.fuente] : null, hoy = diaAr(Date.now()), semanas = semanasCerradas(hoy);
  const semana = pedida && /^\d{4}-\d{2}-\d{2}$/.test(pedida) ? lunesDe(pedida) : semanas[0];
  if (!semanas.includes(semana)) throw new HttpError(400, `Se ven las últimas ${SEMANAS} semanas cerradas.`);
  const nada = (motivo: string) => ({ semana, filas: [] as Detras[], total: 0, ocultos: 0, motivo });
  if (!f) return nada('Este número se carga a mano.');
  if (n.fuente === 'venta_probable') return nada('Sale de la estimación de todos los negocios abiertos: está en el Inicio.');
  if (n.fuente === 'nc_abiertas') {
    if (semana !== semanas[0]) return nada('De las no conformidades se ven solo las que están abiertas ahora.');
    const u = n.fuente_unidad ? JSON.stringify(UNIDADES[n.fuente_unidad].pedido) : null;
    const ABIERTAS = "n.estado != 'Cerrada' AND n.deleted_at IS NULL AND (?1 IS NULL OR UPPER(COALESCE(n.unidad, '')) IN (SELECT value FROM json_each(?1)))";
    const total = (await db.prepare(`SELECT COUNT(*) AS n FROM no_conformidades n WHERE ${ABIERTAS}`).bind(u).first<number>('n')) ?? 0;
    const ve = sinNc(user) ? [] : (await db.prepare(`SELECT n.id, n.numero, n.cliente, n.npdv, n.estado, n.responsable_id, substr(datetime(n.created_at, '-3 hours'), 1, 10) AS dia, COUNT(*) OVER () AS cuantas
      FROM no_conformidades n WHERE ${ABIERTAS} AND ${await ncVisibleSql(db, user)} ORDER BY n.numero LIMIT ${MAX}`).bind(u).all<{ id: number; numero: number; cliente: string | null; npdv: string | null; estado: string; responsable_id: number | null; dia: string; cuantas: number }>()).results;
    return { semana, total, ocultos: total - (ve[0]?.cuantas ?? 0), ahora: true, filas: ve.map((x): Detras => ({ id: x.id, objeto: 'nc', nombre: `${codigoNc(x.numero)}${x.cliente ? `, ${x.cliente}` : ''}`, url: `/no-conformidades?nc=${x.id}`, dia: x.dia, monto: null, tarde: false, pactada: null,
      detalle: [x.npdv && `PDV ${x.npdv}`, x.estado].filter(Boolean).join(' · '), persona: x.responsable_id })) };
  }
  const todos = await registrosDe(db, n.fuente!, n.fuente_unidad, semana), ven = await idsVisibles(db, user, todos.map((r) => r.id)), suyos = todos.filter((r) => ven.has(r.id));
  const etapa = suyos.some((r) => r.objeto === 'order') ? await etapasDePedido(db) : null, tiempo = n.fuente === 'entregas_a_tiempo', ventas = n.fuente!.startsWith('ventas_');
  const filas = suyos.map((r): Detras => ({ id: r.id, objeto: r.objeto, nombre: r.nombre || 'Sin nombre', url: `/${r.objeto === 'order' ? 'orders' : 'deals'}/${r.id}`, dia: r.dia, monto: r.monto, pactada: tiempo ? r.pactada : null, tarde: tiempo && !!r.pactada && r.dia > r.pactada,
    detalle: [r.pdv && !r.nombre.includes(r.pdv) && `PDV ${r.pdv}`, tiempo ? null : r.objeto === 'order' ? etapa!(r.etapa, r.unidad) : r.etapa].filter(Boolean).join(' · ') || null, persona: r.persona }));
  // Primero lo que explica el número: lo que llegó tarde, o lo más grande.
  filas.sort((a, b) => Number(b.tarde) - Number(a.tarde) || (ventas ? (b.monto ?? 0) - (a.monto ?? 0) : 0) || (b.dia ?? '').localeCompare(a.dia ?? '') || b.id - a.id);
  return { semana, filas: filas.slice(0, MAX), total: todos.length, ocultos: todos.length - suyos.length };
}
