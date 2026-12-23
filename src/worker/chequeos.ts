import { Hono } from 'hono';
import type { Ctx, Env, ObjectType } from './env';
import { HttpError, now } from './env';
import { requireRole } from './auth';
import { cu } from './clickup';
import { crearPdvsDelHub } from './produccionhub';
import { quedaronSinProveedor } from './produccion';
import { PDF_NO_LLEGO_SQL } from './facturaPdf';
import { contarSueltas, pasarSql, registrosConSueltas } from './combinar';
import { ETAPA_PRODUCCION_SQL, PDV_EN_OTRO_PEDIDO_SQL, SIN_PDV_SQL } from './pedidosSinPdv';

// Salud del Hub, parte 2: chequeos de datos (pedido de Rodrigo del 17/12/2026; docs/SALUD.md). Una vez por día, de
// madrugada (index.ts), busca datos que quedaron mal: lo que ya le pasó al Hub y encontró Rodrigo antes que nosotros
// (opciones de impresor atadas a una empresa archivada, un PDV que salía dos veces) y lo que puede pasar después de
// combinar registros. Cada chequeo es una consulta liviana (un conteo y hasta 10 ejemplos), una por vez, para no
// pisarse con otras cargas de D1. Lo que encuentra se ve en Configuración → Salud del Hub y por Claude (salud_chequeos),
// que es lo que lee la guardia de Claude para proponer arreglos.
//
// Arreglar NUNCA es automático (decisión de Rodrigo del 17/12/2026): solo los chequeos con un arreglo seguro tienen
// «Arreglar», y lo aprieta un administrador (o Claude con su token, cuando él lo pide). Los demás se revisan a mano.

type Ejemplo = { texto: string; link?: string; n?: number };   // `n`: cuántos cuenta ese renglón, si es más de uno
interface Chequeo {
  clave: string;
  titulo: string;
  explicacion: string;        // qué significa y por qué importa, en castellano llano
  contar?: string;            // SQL que devuelve { n }
  ejemplos?: string;          // SQL con hasta 10 filas { texto, link }
  revisar?: (db: D1Database) => Promise<{ n: number; muestra: Ejemplo[] }>;   // en vez de los dos de arriba, si no entra en una consulta
  // Solo si es seguro y se puede deshacer a mano. `sql`: consultas fijas; `fn`: cuando hace falta mirar afuera (ClickUp).
  arreglo?: { texto: string; sql?: string[]; fn?: (env: Env) => Promise<void> };
}

const COMBINADOS = 'SELECT id FROM records WHERE merged_into IS NOT NULL';
const CUIT = "replace(replace(replace(json_extract(props, '$.cuit'), '-', ''), ' ', ''), '.', '')";

// Un artículo abierto con el nombre de la ficha genérica, en un pedido que tiene un renglón de ese SKU con descripción útil
// (la misma regla que NOMBRE_RENGLON_SQL, genericos.ts).
const GENERICO_SIN_NOMBRE_SQL = `a.es_pdv = 0 AND a.kit_task IS NULL AND a.record_id IS NOT NULL AND instr(UPPER(a.nombre), 'GENERIC') > 0
  AND a.estado NOT IN ('entregados', 'anulado', 'anulada', 'cancelado')
  AND EXISTS (SELECT 1 FROM line_items li WHERE li.record_id = a.record_id AND (li.clickup_task = a.task_id OR (li.clickup_task IS NULL AND UPPER(TRIM(li.code)) = UPPER(TRIM(a.codigo))))
    AND (instr(UPPER(li.code), '_GE_') > 0 OR substr(UPPER(TRIM(li.code)), -3) = '_GE')
    AND length(TRIM(COALESCE(li.description, ''))) >= 4 AND instr(UPPER(li.description), 'GENERIC') = 0)`;

export const CHEQUEOS: Chequeo[] = [
  {
    clave: 'opciones_empresa_combinada',
    titulo: 'Proveedores o impresores atados a una empresa combinada',
    explicacion: 'La opción de Producción apunta a una empresa que se combinó en otra: no aparece en la empresa que quedó y sus productos no se ven ahí.',
    contar: `SELECT COUNT(*) AS n FROM produccion_opciones WHERE combinada_en IS NULL AND company_id IN (${COMBINADOS})`,
    ejemplos: `SELECT o.campo || ': ' || o.nombre || ' → ' || r.name AS texto, '/companies/' || r.merged_into AS link
      FROM produccion_opciones o JOIN records r ON r.id = o.company_id
      WHERE o.combinada_en IS NULL AND r.merged_into IS NOT NULL LIMIT 10`,
    arreglo: {
      texto: 'Pasarlas a la empresa que quedó después de combinar.',
      // Dos pasadas por si hubo combinaciones encadenadas (como la migración 0158).
      sql: [0, 1].map(() => `UPDATE produccion_opciones SET company_id = (SELECT merged_into FROM records WHERE id = produccion_opciones.company_id)
        WHERE combinada_en IS NULL AND company_id IN (${COMBINADOS})`),
    },
  },
  {
    clave: 'opciones_empresa_archivada',
    titulo: 'Proveedores o impresores atados a una empresa archivada',
    explicacion: 'La opción sigue en los desplegables de Producción pero su empresa está archivada (no combinada). Hay que ver si la empresa se archivó por error o si la opción ya no se usa.',
    contar: `SELECT COUNT(*) AS n FROM produccion_opciones o JOIN records r ON r.id = o.company_id
      WHERE o.combinada_en IS NULL AND r.archived = 1 AND r.merged_into IS NULL`,
    ejemplos: `SELECT o.campo || ': ' || o.nombre || ' → ' || r.name AS texto, '/companies/' || r.id AS link
      FROM produccion_opciones o JOIN records r ON r.id = o.company_id
      WHERE o.combinada_en IS NULL AND r.archived = 1 AND r.merged_into IS NULL LIMIT 10`,
  },
  {
    clave: 'facturas_sin_pdf',
    titulo: 'Facturas a las que no les llegó el PDF',
    explicacion: 'La factura está en el pedido pero su PDF no se pudo bajar de Finnegans, o pasaron más de 3 días. En el pedido, «Volver a buscar» lo pide de nuevo.',
    contar: `SELECT COUNT(*) AS n FROM files f WHERE ${PDF_NO_LLEGO_SQL}`,
    ejemplos: `SELECT r.name || ' · ' || COALESCE(json_extract(f.meta, '$.numero'), f.name) AS texto, '/orders/' || r.id AS link
      FROM files f JOIN records r ON r.id = f.record_id WHERE ${PDF_NO_LLEGO_SQL} ORDER BY f.id DESC LIMIT 10`,
  },
  {
    clave: 'subarticulos_sin_articulo',
    titulo: 'Subartículos de Producción sin su artículo',
    explicacion: 'Una pieza de kit apunta a un artículo que ya no está en Producción: queda suelta y fuera de orden.',
    contar: `SELECT COUNT(*) AS n FROM produccion p WHERE p.kit_task IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM produccion k WHERE k.task_id = p.kit_task)`,
    ejemplos: `SELECT COALESCE(NULLIF(p.npdv, ''), '?') || ' · ' || p.nombre AS texto,
      CASE WHEN p.record_id IS NOT NULL THEN '/orders/' || p.record_id END AS link
      FROM produccion p WHERE p.kit_task IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM produccion k WHERE k.task_id = p.kit_task) LIMIT 10`,
  },
  {
    clave: 'pdv_repetido',
    titulo: 'PDV que sale dos veces en Producción',
    explicacion: 'El mismo pedido tiene dos PDV con el mismo número (pasó con el 31923 cuando se borró y se volvió a cargar en ClickUp).',
    contar: `SELECT COUNT(*) AS n FROM (SELECT 1 FROM produccion WHERE es_pdv = 1 AND COALESCE(npdv, '') != '' AND record_id IS NOT NULL
      GROUP BY record_id, npdv HAVING COUNT(DISTINCT pdv_task) > 1)`,
    ejemplos: `SELECT 'PDV ' || npdv || ' (' || COUNT(DISTINCT pdv_task) || ' veces)' AS texto, '/orders/' || record_id AS link
      FROM produccion WHERE es_pdv = 1 AND COALESCE(npdv, '') != '' AND record_id IS NOT NULL
      GROUP BY record_id, npdv HAVING COUNT(DISTINCT pdv_task) > 1 LIMIT 10`,
    arreglo: {
      texto: 'Sacar de Producción el PDV repetido que en ClickUp está archivado o borrado (con sus artículos). Si los dos siguen activos, quedan los dos.',
      fn: pdvsRepetidosArchivados,
    },
  },
  {
    clave: 'pedido_sin_pdv',
    titulo: 'Pedidos listos para producción que no están en Producción',
    explicacion: 'El pedido está en «Listo para producción» o más adelante y no tiene PDV, así que Producción no lo ve con ningún filtro (pasó con el 32041 el 18/12). El Hub los arma solo cada 10 minutos; si alguno queda acá es porque le falta el N° de PDV o de pedido de Finnegans, la unidad o los productos, o porque su N° de PDV ya está en otro pedido.',
    contar: `SELECT COUNT(*) AS n FROM records r WHERE ${SIN_PDV_SQL} AND ${ETAPA_PRODUCCION_SQL}`,
    ejemplos: `SELECT COALESCE(r.name, 'Pedido ' || r.id) || CASE
        WHEN json_extract(r.props, '$.pdv_finnegans') IS NULL OR json_extract(r.props, '$.pedido_finnegans') IS NULL THEN ' — sin N° de PDV o de pedido de Finnegans'
        WHEN upper(COALESCE(json_extract(r.props, '$.unidad_de_negocio'), '')) NOT IN ('FORMAS SHOP', 'CORPORATE', 'NO ESTRÉS', 'MERCADO LIBRE') THEN ' — sin unidad de negocio'
        WHEN ${PDV_EN_OTRO_PEDIDO_SQL} THEN ' — su N° de PDV ya está en Producción en otro pedido (revisar cuál es el bueno)'
        WHEN NOT EXISTS (SELECT 1 FROM line_items li WHERE li.record_id = r.id) THEN ' — sin productos leídos de Finnegans'
        ELSE ' — se puede armar' END AS texto, '/orders/' || r.id AS link
      FROM records r WHERE ${SIN_PDV_SQL} AND ${ETAPA_PRODUCCION_SQL} ORDER BY r.id DESC LIMIT 10`,
    arreglo: {
      texto: 'Armarles el PDV con los productos del pedido de Finnegans (como los pedidos nuevos). Los que no tienen N° de PDV, unidad o productos, o cuyo PDV está en otro pedido, quedan para revisar a mano.',
      fn: armarPdvsFaltantes,
    },
  },
  {
    clave: 'generico_sin_nombre',
    titulo: 'Artículos de Producción con nombre genérico aunque el pedido dice qué producto es',
    explicacion: 'El artículo se ve como «PRODUCCION SIMPLE … GENERICO» y el renglón de Finnegans ya tiene la descripción (pasó con dos productos del mismo código, 22/12). El Hub los corrige solo al releer el pedido, una vez por día; si alguno queda acá, no pudo saber qué renglón es de qué artículo: se le pone el nombre con el lápiz en Producción.',
    contar: `SELECT COUNT(*) AS n FROM produccion a WHERE ${GENERICO_SIN_NOMBRE_SQL}`,
    ejemplos: `SELECT 'PDV ' || COALESCE(a.npdv, '?') || ' · ' || a.nombre AS texto, '/orders/' || a.record_id AS link
      FROM produccion a WHERE ${GENERICO_SIN_NOMBRE_SQL} LIMIT 10`,
  },
  {
    clave: 'sku_sin_proveedor',
    titulo: 'Artículos de Producción sin proveedor aunque el SKU dice de quién son',
    explicacion: 'El SKU empieza con el prefijo de un importador conocido (ZEC, CDO, IMP…) y el proveedor sigue vacío. El Hub lo completa solo cada 10 minutos (dejó de hacerlo del 10 al 23/12 y nadie se enteró). Si alguno queda acá, falta ese importador en la lista de proveedores de Producción o la tarea no está corriendo. No cuenta los que alguien vació a mano.',
    revisar: (db) => quedaronSinProveedor(db),
  },
  {
    clave: 'cuit_repetido',
    titulo: 'Empresas con el mismo CUIT',
    explicacion: 'Dos o más empresas activas con el mismo CUIT: probablemente son la misma y hay que combinarlas (o es un grupo con varias razones sociales).',
    contar: `SELECT COUNT(*) AS n FROM (SELECT 1 FROM records WHERE object_type = 'company' AND archived = 0 AND length(${CUIT}) >= 11
      GROUP BY ${CUIT} HAVING COUNT(*) > 1)`,
    ejemplos: `SELECT 'CUIT ' || ${CUIT} || ': ' || group_concat(name, ' / ') AS texto, '/companies/' || MIN(id) AS link
      FROM records WHERE object_type = 'company' AND archived = 0 AND length(${CUIT}) >= 11
      GROUP BY ${CUIT} HAVING COUNT(*) > 1 LIMIT 10`,
  },
  {
    clave: 'asociaciones_a_combinados',
    titulo: 'Asociaciones a registros combinados',
    explicacion: 'Un contacto, empresa, negocio o pedido sigue asociado al registro que se combinó en otro, en vez de al que quedó.',
    contar: `SELECT COUNT(*) AS n FROM associations WHERE from_id IN (${COMBINADOS}) OR to_id IN (${COMBINADOS})`,
    ejemplos: `SELECT f.name || ' ↔ ' || t.name AS texto,
      '/' || CASE COALESCE(f.merged_into, 0) WHEN 0 THEN CASE f.object_type WHEN 'contact' THEN 'contacts' WHEN 'company' THEN 'companies' WHEN 'deal' THEN 'deals' ELSE 'orders' END || '/' || f.id
        ELSE CASE t.object_type WHEN 'contact' THEN 'contacts' WHEN 'company' THEN 'companies' WHEN 'deal' THEN 'deals' ELSE 'orders' END || '/' || t.id END AS link
      FROM associations a JOIN records f ON f.id = a.from_id JOIN records t ON t.id = a.to_id
      WHERE f.merged_into IS NOT NULL OR t.merged_into IS NOT NULL LIMIT 10`,
    arreglo: {
      texto: 'Pasarlas al registro que quedó (como cuando se combina) y sacar las viejas.',
      sql: [
        `INSERT OR IGNORE INTO associations (from_type, from_id, to_type, to_id, label, is_primary, created_at)
          SELECT a.from_type, r.merged_into, a.to_type, a.to_id, a.label, 0, a.created_at FROM associations a JOIN records r ON r.id = a.from_id
          WHERE r.merged_into IS NOT NULL AND r.merged_into != a.to_id`,
        `INSERT OR IGNORE INTO associations (from_type, from_id, to_type, to_id, label, is_primary, created_at)
          SELECT a.from_type, a.from_id, a.to_type, r.merged_into, a.label, 0, a.created_at FROM associations a JOIN records r ON r.id = a.to_id
          WHERE r.merged_into IS NOT NULL AND r.merged_into != a.from_id`,
        `DELETE FROM associations WHERE from_id IN (${COMBINADOS}) OR to_id IN (${COMBINADOS})`,
      ],
    },
  },
  {
    clave: 'logos_empresa_combinada',
    titulo: 'Logos guardados en una empresa combinada',
    explicacion: 'El logo quedó en la empresa que se combinó en otra: no se ve en la empresa que quedó ni se ofrece en sus pedidos y negocios (el archivo sigue en Drive).',
    contar: `SELECT COUNT(*) AS n FROM logos WHERE archived = 0 AND company_id IN (${COMBINADOS})`,
    ejemplos: `SELECT COALESCE(l.etiqueta, l.nombre) || ' → ' || COALESCE(q.name, r.name) AS texto, '/companies/' || r.merged_into AS link
      FROM logos l JOIN records r ON r.id = l.company_id LEFT JOIN records q ON q.id = r.merged_into
      WHERE l.archived = 0 AND r.merged_into IS NOT NULL LIMIT 10`,
    arreglo: {
      texto: 'Pasarlos a la empresa que quedó después de combinar. Si ya tiene un logo principal, sigue siendo ese.',
      sql: [
        // Dos pasadas por si hubo combinaciones encadenadas; al final, un solo principal por empresa.
        ...[0, 1].flatMap(() => [
          `UPDATE logos SET principal = 0 WHERE principal = 1 AND company_id IN (${COMBINADOS})
            AND EXISTS (SELECT 1 FROM records r JOIN logos q ON q.company_id = r.merged_into WHERE r.id = logos.company_id AND q.principal = 1 AND q.archived = 0)`,
          `UPDATE logos SET company_id = (SELECT merged_into FROM records WHERE id = logos.company_id) WHERE company_id IN (${COMBINADOS})`,
        ]),
        `UPDATE logos SET principal = 0 WHERE principal = 1
          AND EXISTS (SELECT 1 FROM logos q WHERE q.company_id = logos.company_id AND q.principal = 1 AND q.archived = 0 AND q.id < logos.id)`,
      ],
    },
  },
  {
    clave: 'produccion_de_pedido_combinado',
    titulo: 'Producción de un pedido combinado',
    explicacion: 'Un PDV o artículo de Producción apunta a un pedido que se combinó en otro: no se ve en el pedido que quedó.',
    contar: `SELECT COUNT(*) AS n FROM produccion WHERE record_id IN (${COMBINADOS})`,
    ejemplos: `SELECT COALESCE(NULLIF(p.npdv, ''), '?') || ' · ' || p.nombre || ' → ' || r.name AS texto, '/orders/' || r.merged_into AS link
      FROM produccion p JOIN records r ON r.id = p.record_id WHERE r.merged_into IS NOT NULL LIMIT 10`,
  },
  {
    clave: 'datos_de_combinados',
    titulo: 'Datos que quedaron en un registro combinado',
    explicacion: 'Muestras, no conformidades, encargos, notas y demás que siguen en el registro que se combinó en otro: en el que quedó no se ven. Desde el 22/12/2026 al combinar pasa todo; esto es lo de las combinaciones de antes.',
    revisar: revisarSueltas,
    arreglo: { texto: 'Pasarlos al registro que quedó, igual que al combinar. Si el que quedó ya tiene lo suyo (direcciones de entrega, por ejemplo), no se toca.', fn: pasarSueltas },
  },
];

// Lo que quedó en registros combinados, tabla por tabla (combinar.ts). Los ejemplos son un renglón por tipo de dato.
async function revisarSueltas(db: D1Database) {
  const partes = contarSueltas();
  const muestra: Ejemplo[] = [];
  let n = 0;
  for (let i = 0; i < partes.length; i += 20) {
    const res = await db.batch<{ n: number; id: number | null; tipo: string | null }>(partes.slice(i, i + 20).map((p) => db.prepare(p.sql)));
    res.forEach((r, k) => {
      const f = r.results[0];
      if (!f?.n) return;
      n += f.n;
      muestra.push({ texto: `${partes[i + k].que}: ${f.n}`, link: `/${RUTA[f.tipo!]}/${f.id}`, n: f.n });
    });
  }
  return { n, muestra };
}

const RUTA: Record<string, string> = { contact: 'contacts', company: 'companies', deal: 'deals', order: 'orders' };

// Los pasa con las mismas consultas que mergeRecords. Varias pasadas por si hubo combinaciones encadenadas.
async function pasarSueltas(env: Env) {
  const db = env.DB;
  for (let vuelta = 0; vuelta < 5; vuelta++) {
    const pares = new Map<number, { de: number; a: number; tipo: ObjectType }>();
    const sqls = registrosConSueltas();
    for (let i = 0; i < sqls.length; i += 20) {
      const res = await db.batch<{ de: number; a: number; tipo: ObjectType }>(sqls.slice(i, i + 20).map((s) => db.prepare(s)));
      for (const r of res) for (const f of r.results) pares.set(f.de, f);
    }
    if (!pares.size) return;
    for (const p of pares.values()) await db.batch(pasarSql(p.tipo, p.de, p.a).map((q) => db.prepare(q.sql).bind(...q.binds)));
  }
}

// PDV repetidos (pedido de Rodrigo del 18/12/2026: 31367, 31704 y 31781, cargados dos veces por la integración de
// ClickUp). Con la réplica a ClickUp apagada ya no hay sincronización que pode el que sobra (podarPdvsReemplazados en
// produccion.ts solo corre al leer de ClickUp), así que se archiva el que sobra allá y este arreglo lo saca del Hub.
// Solo saca un PDV si ClickUp contesta que está archivado o que no existe, y nunca deja el pedido sin ninguno.
async function pdvsRepetidosArchivados(env: Env) {
  const db = env.DB;
  const { results } = await db.prepare(`SELECT record_id, npdv, group_concat(DISTINCT pdv_task) AS tareas FROM produccion
      WHERE es_pdv = 1 AND COALESCE(npdv, '') != '' AND record_id IS NOT NULL
      GROUP BY record_id, npdv HAVING COUNT(DISTINCT pdv_task) > 1`).all<{ record_id: number; npdv: string; tareas: string }>();
  for (const g of results) {
    const tareas = g.tareas.split(',');
    const fuera: string[] = [];
    for (const t of tareas) {
      try {
        const x = await cu<{ archived?: boolean }>(env, `/task/${encodeURIComponent(t)}`);
        if (x.archived) fuera.push(t);
      } catch (e) {
        if (/HTTP 404/.test((e as Error).message)) fuera.push(t);
        // Otro error (ClickUp caído, sin permiso): no se toca nada de este pedido.
        else { console.error('salud: PDV repetido', t, (e as Error).message); fuera.length = 0; break; }
      }
    }
    if (!fuera.length || fuera.length === tareas.length) continue;
    await db.batch(fuera.map((t) => db.prepare('DELETE FROM produccion WHERE task_id = ?1 OR pdv_task = ?1').bind(t)));
  }
}

// Pedidos listos sin PDV (pedido de Rodrigo del 18/12/2026, PDV 32041): les arma el PDV como a los pedidos nuevos
// (crearPdvsDelHub), aunque sean de antes del corte. De a 10 por vez, para no cargar la base ni Finnegans.
async function armarPdvsFaltantes(env: Env) {
  const { results } = await env.DB.prepare(`SELECT r.id FROM records r WHERE ${SIN_PDV_SQL} AND ${ETAPA_PRODUCCION_SQL} ORDER BY r.id DESC LIMIT 50`).all<{ id: number }>();
  const ids = results.map((r) => r.id);
  for (let i = 0; i < ids.length; i += 10) await crearPdvsDelHub(env, 10, undefined, ids.slice(i, i + 10));
}

const porClave = new Map(CHEQUEOS.map((c) => [c.clave, c]));

async function contarYMostrar(db: D1Database, c: Chequeo) {
  const n = (await db.prepare(c.contar!).first<{ n: number }>())?.n ?? 0;
  const muestra: Ejemplo[] = n ? (await db.prepare(c.ejemplos!).all<Ejemplo>()).results.map((e) => (e.link ? e : { texto: e.texto })) : [];
  return { n, muestra };
}

async function correrUno(db: D1Database, c: Chequeo) {
  const { n, muestra } = c.revisar ? await c.revisar(db) : await contarYMostrar(db, c);
  const t = now();
  await db.prepare(`INSERT INTO salud_chequeos (clave, cantidad, muestra, corrido_at, desde) VALUES (?1, ?2, ?3, ?4, CASE WHEN ?2 > 0 THEN ?4 END)
    ON CONFLICT(clave) DO UPDATE SET cantidad = excluded.cantidad, muestra = excluded.muestra, corrido_at = excluded.corrido_at,
      desde = CASE WHEN excluded.cantidad = 0 THEN NULL ELSE COALESCE(salud_chequeos.desde, excluded.corrido_at) END`)
    .bind(c.clave, n, JSON.stringify(muestra), t).run();
  return n;
}

// Todos, uno por vez. Si uno falla (por ejemplo, una tabla que cambió), sigue con el resto y el error queda en Salud del
// Hub como tarea programada (index.ts, safe) o en la respuesta.
export async function correrChequeos(db: D1Database) {
  const fallas: string[] = [];
  for (const c of CHEQUEOS) {
    try { await correrUno(db, c); } catch (e) { fallas.push(`${c.clave}: ${(e as Error).message}`); }
  }
  if (fallas.length) throw new Error(`Chequeos de datos con error: ${fallas.join(' | ')}`);
}

type Guardado = { clave: string; cantidad: number; muestra: string; corrido_at: string; desde: string | null; arreglado_at: string | null; arreglado_por: number | null; arreglados: number | null };

export async function lista(db: D1Database) {
  const [g, u] = await db.batch([db.prepare('SELECT * FROM salud_chequeos'), db.prepare('SELECT id, name FROM users')]);
  const guardados = new Map((g.results as unknown as Guardado[]).map((r) => [r.clave, r]));
  const nombres = new Map((u.results as Array<{ id: number; name: string }>).map((x) => [x.id, x.name]));
  return CHEQUEOS.map((c) => {
    const r = guardados.get(c.clave);
    return {
      clave: c.clave, titulo: c.titulo, explicacion: c.explicacion, arreglo: c.arreglo?.texto ?? null,
      cantidad: r?.cantidad ?? null, muestra: r ? JSON.parse(r.muestra) as Ejemplo[] : [], corrido_at: r?.corrido_at ?? null, desde: r?.desde ?? null,
      arreglado_at: r?.arreglado_at ?? null, arreglados: r?.arreglados ?? null,
      arreglado_por: r?.arreglado_por ? nombres.get(r.arreglado_por) ?? null : null,
    };
  });
}

// ---------- API (montada en api.ts, bajo /api/salud) ----------

type App = { Bindings: Env; Variables: { ctx: Ctx } };
export const chequeosApi = new Hono<App>();

chequeosApi.get('/salud/chequeos', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  return c.json({ chequeos: await lista(c.env.DB) });
});

// Correr ahora (además de la corrida de madrugada). Como mucho una vez por minuto, para no cargar la base.
let ultimaCorrida = 0;
chequeosApi.post('/salud/chequeos/correr', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  // En desarrollo (pruebas) no hay pausa, salvo que la prueba la pida (x-probar-pausa): así se pueden repetir.
  const pausa = c.env.DEV_USER_EMAIL && !c.req.header('x-probar-pausa') ? 0 : 60_000;
  if (Date.now() - ultimaCorrida < pausa) throw new HttpError(429, 'Los chequeos se corrieron hace menos de un minuto. Probá de nuevo en un rato.');
  ultimaCorrida = Date.now();
  await correrChequeos(c.env.DB);
  return c.json({ chequeos: await lista(c.env.DB) });
});

// Arreglar: solo los chequeos con arreglo seguro, y lo pide un administrador. Después se vuelve a contar ese chequeo.
chequeosApi.post('/salud/chequeos/:clave/arreglar', async (c) => {
  const ctx = c.get('ctx');
  requireRole(ctx, 'admin');
  const ch = porClave.get(c.req.param('clave'));
  if (!ch) throw new HttpError(404, 'Ese chequeo no existe.');
  if (!ch.arreglo) throw new HttpError(400, 'Este chequeo no tiene arreglo automático: hay que revisarlo a mano.');
  const db = c.env.DB;
  const antes = (ch.revisar ? (await ch.revisar(db)).n : (await db.prepare(ch.contar!).first<{ n: number }>())?.n) ?? 0;
  if (antes && ch.arreglo.fn) await ch.arreglo.fn(c.env);
  else if (antes && ch.arreglo.sql?.length) await db.batch(ch.arreglo.sql.map((s) => db.prepare(s)));
  const despues = await correrUno(db, ch);
  const arreglados = Math.max(antes - despues, 0);
  if (antes) await db.prepare('UPDATE salud_chequeos SET arreglado_at = ?2, arreglado_por = ?3, arreglados = ?4 WHERE clave = ?1').bind(ch.clave, now(), ctx.user.id, arreglados).run();
  return c.json({ ok: true, arreglados, quedan: despues, chequeos: await lista(db) });
});
