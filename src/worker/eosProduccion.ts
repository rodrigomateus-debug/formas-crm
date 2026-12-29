import { sinBeneficiosSql } from '../../web/src/beneficiosRegla';
import type { Ctx } from './env';
import { HttpError } from './env';
import { esMarketing, esVentas, conPerfilSql } from './alcance';
import { diasHabiles } from './eosCalc';

// «EOS - KPIs» del Inicio de Producción (pedido de Rodrigo del 17/12/2026). Tarjetas con números:
// - Pedidos en producción asignados a la persona: PDV en producción en los que ella está asignada (en el PDV o en alguno de
//   sus artículos en curso). «Asignado» es el de Producción (clickup_personas → su usuario del Hub).
// - Ítems asignados a la persona: artículos en curso que tiene asignados (una prenda en varios talles cuenta una vez).
// - Pedidos en producción de Formas Shop, NoEstrés y Corporate: el total y, en chiquito, los asignados a la persona.
//   «En producción» = PDV abierto en Producción (algún artículo sin entregar ni anular, como la pantalla) que no está
//   todo listo para entregar.
// - Pedidos nuevos de los últimos 7 días (hoy y los 6 anteriores): pedidos de esas tres unidades, sin anulados, por la
//   fecha del pedido en Finnegans (la misma «Creado» de Producción).
// - Pedidos con menos de 10 días hábiles: de los que están en producción, los que tienen menos de 10 días hábiles (lunes a
//   viernes, sin los feriados del Cronograma) entre la creación y la fecha de entrega pactada por el comercial.
// - Pedidos entregados en los últimos 7 días (por «Entregado el»).

const UNIDADES = [['shop', 'FORMAS SHOP', 'Formas Shop'], ['noestres', 'NO ESTRÉS', 'NoEstrés'], ['corporate', 'CORPORATE', 'Corporate']] as const;
const CERRADOS = ['entregados', 'anulado', 'anulada', 'cancelado'];
const LISTOS = ['listo para entergar', 'listo para entregar'];
const ENTREGADO = '1237498998';
const ANULADO = '3c85a297-e9ce-400b-b42e-9f16853d69d6';
const DIA = 86_400_000, HABILES = 10;
const diaAr = (t: number) => new Date(t - 3 * 3_600_000).toISOString().slice(0, 10);
const CREADO = `COALESCE(json_extract(r.props, '$.fecha_pedido'), p.creado, CASE WHEN r.source NOT LIKE 'clickup%' THEN substr(r.created_at, 1, 10) END)`;

const lista = (s: string | null) => { try { const v = JSON.parse(s ?? '[]'); return Array.isArray(v) ? v.map(Number) : []; } catch { return []; } };

export async function kpisEosProduccion(db: D1Database, ctx: Ctx, q: { persona?: string }, ahora = Date.now()) {
  if (esMarketing(ctx.user) || (esVentas(ctx.user) && !ctx.user.direccion)) throw new HttpError(403, 'Los KPIs EOS de Producción no están en tu perfil.');
  // De quién son «los míos»: cada uno, los suyos; administradores y Dirección eligen la persona.
  const libre = ctx.user.role === 'admin' || !!ctx.user.direccion;
  const pedida = q.persona && q.persona !== 'me' ? Number(q.persona) : ctx.user.id;
  if (!Number.isInteger(pedida)) throw new HttpError(400, 'persona: id de usuario o «me».');
  const personaId = libre ? pedida : ctx.user.id;
  const hoy = diaAr(ahora), desde7 = diaAr(ahora - 6 * DIA);
  const unidades = UNIDADES.map((u) => u[1]);

  const [pdvs, arts, cu, nuevos, entregados, gente, persona] = await db.batch([
    // PDV abiertos en Producción (como la pantalla), con la creación y la fecha pactada del pedido.
    db.prepare(`SELECT p.task_id, p.unidad, p.estado, p.asignados, r.id AS record_id, ${CREADO} AS creado,
        substr(json_extract(r.props, '$.fecha_de_entrega'), 1, 10) AS pactada
      FROM produccion p LEFT JOIN records r ON r.id = p.record_id
      WHERE p.es_pdv = 1 AND COALESCE(p.unidad, '') IN (SELECT value FROM json_each(?1))
        AND NOT EXISTS (SELECT 1 FROM records x WHERE x.id = p.record_id AND x.archived = 1)
        AND ${sinBeneficiosSql()}
        AND (EXISTS (SELECT 1 FROM produccion a WHERE a.pdv_task = p.task_id AND a.es_pdv = 0 AND a.estado NOT IN (SELECT value FROM json_each(?2)))
          OR (NOT EXISTS (SELECT 1 FROM produccion a WHERE a.pdv_task = p.task_id AND a.es_pdv = 0) AND p.estado NOT IN (SELECT value FROM json_each(?2))))`)
      .bind(JSON.stringify(unidades), JSON.stringify(CERRADOS)),
    // Sus artículos en curso (ni entregados, ni anulados, ni listos).
    db.prepare(`SELECT a.task_id, a.pdv_task, a.asignados, COALESCE(a.pdv_task || '|' || a.grupo_talle, a.task_id) AS item,
        EXISTS (SELECT 1 FROM produccion pk WHERE pk.kit_task = a.task_id) AS es_kit FROM produccion a
      JOIN produccion p ON p.task_id = a.pdv_task AND p.es_pdv = 1 AND COALESCE(p.unidad, '') IN (SELECT value FROM json_each(?1))
      WHERE a.es_pdv = 0 AND a.estado NOT IN (SELECT value FROM json_each(?2))`).bind(JSON.stringify(unidades), JSON.stringify([...CERRADOS, ...LISTOS])),
    db.prepare('SELECT clickup_id FROM clickup_personas WHERE user_id = ?').bind(personaId),
    db.prepare(`SELECT UPPER(COALESCE(json_extract(r.props, '$.unidad_de_negocio'), '')) AS unidad, COUNT(*) AS n FROM records r
      WHERE r.object_type = 'order' AND r.archived = 0 AND ${sinBeneficiosSql()} AND COALESCE(json_extract(r.props, '$.hs_pipeline_stage'), '') != ?
        AND COALESCE(json_extract(r.props, '$.fecha_pedido'), CASE WHEN COALESCE(r.source, '') NOT LIKE 'clickup%' THEN substr(datetime(r.created_at, '-3 hours'), 1, 10) END) BETWEEN ? AND ?
      GROUP BY unidad`).bind(ANULADO, desde7, hoy),
    db.prepare(`SELECT UPPER(COALESCE(json_extract(r.props, '$.unidad_de_negocio'), '')) AS unidad, COUNT(*) AS n FROM records r
      WHERE r.object_type = 'order' AND r.archived = 0 AND ${sinBeneficiosSql()} AND json_extract(r.props, '$.hs_pipeline_stage') = ?
        AND substr(json_extract(r.props, '$.entregado_el'), 1, 10) BETWEEN ? AND ? GROUP BY unidad`).bind(ENTREGADO, desde7, hoy),
    // Para el selector de administradores: quienes tienen algo asignado en Producción y usuario en el Hub.
    db.prepare(`SELECT DISTINCT u.id, u.name FROM clickup_personas cp JOIN users u ON u.id = cp.user_id AND u.deleted_at IS NULL AND u.active = 1
      WHERE ${conPerfilSql('produccion', 'u')} OR u.id = ? ORDER BY u.name`).bind(ctx.user.id),
    db.prepare('SELECT id, name FROM users WHERE id = ?').bind(personaId),
  ]);
  const mios = new Set((cu.results as Array<{ clickup_id: number }>).map((r) => Number(r.clickup_id)));
  const filas = pdvs.results as Array<{ task_id: string; unidad: string | null; estado: string; asignados: string | null; record_id: number | null; creado: string | null; pactada: string | null }>;
  const articulos = arts.results as Array<{ task_id: string; pdv_task: string; asignados: string | null; item: string; es_kit: number }>;
  const enCurso = new Map<string, typeof articulos>();
  for (const a of articulos) enCurso.set(a.pdv_task, [...(enCurso.get(a.pdv_task) ?? []), a]);
  const tieneArts = new Set((await db.prepare(`SELECT DISTINCT pdv_task FROM produccion WHERE es_pdv = 0 AND pdv_task IN (SELECT value FROM json_each(?))`)
    .bind(JSON.stringify(filas.map((f) => f.task_id))).all<{ pdv_task: string }>()).results.map((r) => r.pdv_task));
  // En producción: con algún artículo en curso o, si no tiene artículos, el PDV mismo sin estar listo.
  const enProd = filas.filter((f) => enCurso.has(f.task_id) || (!tieneArts.has(f.task_id) && !LISTOS.includes(f.estado)));
  const esMio = (asig: string | null) => lista(asig).some((x) => mios.has(x));
  const pedidoMio = (f: (typeof filas)[number]) => esMio(f.asignados) || (enCurso.get(f.task_id) ?? []).some((a) => esMio(a.asignados));
  const misPedidos = enProd.filter(pedidoMio);
  // Un kit desglosado cuenta por sus piezas, no por el kit (como el resto de Producción).
  const deProd = new Set(enProd.map((f) => f.task_id));
  const misItems = new Set(articulos.filter((a) => !a.es_kit && deProd.has(a.pdv_task) && esMio(a.asignados)).map((a) => a.item));

  const conPactada = enProd.filter((f) => f.creado && f.pactada && f.pactada >= f.creado);
  const fer = conPactada.length ? new Set((await db.prepare('SELECT fecha FROM feriados WHERE fecha BETWEEN ? AND ?')
    .bind(conPactada.reduce((m, f) => (f.creado! < m ? f.creado! : m), hoy), conPactada.reduce((m, f) => (f.pactada! > m ? f.pactada! : m), hoy))
    .all<{ fecha: string }>()).results.map((r) => r.fecha)) : new Set<string>();
  const cortos = conPactada.filter((f) => diasHabiles(f.creado!, f.pactada!, fer) < HABILES);

  const contar = (rows: Array<{ unidad: string; n: number }>) => {
    const out = Object.fromEntries(UNIDADES.map(([k]) => [k, 0])) as Record<string, number>;
    for (const r of rows) { const u = UNIDADES.find((x) => x[1] === r.unidad || (x[0] === 'noestres' && ['NO ESTRES', 'NOESTRES'].includes(r.unidad))); if (u) out[u[0]] += Number(r.n); }
    return out;
  };
  const nuevosU = contar(nuevos.results as Array<{ unidad: string; n: number }>);
  const entregadosU = contar(entregados.results as Array<{ unidad: string; n: number }>);
  const suma = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
  const p = persona.results[0] as { id: number; name: string } | undefined;
  return {
    persona: { id: personaId, nombre: p?.name ?? null, en_produccion: mios.size > 0 },
    personas: libre ? gente.results : undefined,
    desde: desde7, hasta: hoy,
    asignados: { pedidos: misPedidos.length, items: misItems.size },
    en_produccion: UNIDADES.map(([k, u, nombre]) => {
      const de = enProd.filter((f) => f.unidad === u);
      return { unidad: k, nombre, total: de.length, mios: de.filter(pedidoMio).length };
    }),
    nuevos: { total: suma(nuevosU), por_unidad: nuevosU },
    menos_de_10_habiles: { n: cortos.length, con_pactada: conPactada.length, en_produccion: enProd.length },
    entregados: { total: suma(entregadosU), por_unidad: entregadosU },
  };
}
