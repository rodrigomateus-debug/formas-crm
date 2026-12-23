import { esGenerico } from './talles';

// Artículos genéricos de Finnegans (pedido de Rodrigo del 21/12/2026, PDV 32190). Cuando un producto no tiene ficha, las
// vendedoras cargan un SKU genérico («PICPS_GE_6000» = «PRODUCCION SIMPLE HOGAR & TIEMPO LIBRE GENERICO») y escriben el
// producto real en la descripción del renglón («bolso trabajo reforzado»). El 95 % de los renglones genéricos la traen.
// En ClickUp Producción los renombraba a mano; el Hub los armaba con el nombre de la ficha (el genérico) y se perdía qué
// producto era. Para un genérico, el nombre es la descripción del renglón si dice algo; si no, el de la ficha.

export { esGenerico };

const norm = (s: string | null | undefined) => String(s ?? '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Z0-9]+/g, ' ').trim();

// La descripción del renglón sirve como nombre si tiene al menos 4 letras o números y no repite el genérico.
export function descripcionUtil(descripcion: string | null | undefined, ficha?: string | null) {
  const d = String(descripcion ?? '').replace(/\s+/g, ' ').trim();
  const n = norm(d);
  if (n.replace(/ /g, '').length < 4 || /GENERIC/.test(n) || (ficha && n === norm(ficha))) return null;
  return d.slice(0, 120);
}

// El nombre de un renglón del pedido: la ficha de Finnegans y, si el SKU es genérico, la descripción del renglón.
export function nombreDeRenglon(r: { code: string | null; ficha?: string | null; li_name?: string | null; description?: string | null }) {
  const desc = esGenerico(r.code) ? descripcionUtil(r.description, r.ficha) : null;
  return desc ?? r.ficha ?? r.li_name ?? r.description ?? r.code ?? 'Producto';
}

// Lo mismo en SQL, para las consultas que arman el nombre ahí (`li` el renglón, `p` la ficha). La regla de «útil» es la
// de descripcionUtil, salvo el largo, que cuenta caracteres (alcanza: las descripciones cortas son «.», «-» o «x»).
export const NOMBRE_RENGLON_SQL = (li = 'li', p = 'p') => `CASE
    WHEN (instr(UPPER(${li}.code), '_GE_') > 0 OR substr(UPPER(TRIM(${li}.code)), -3) = '_GE')
      AND length(TRIM(COALESCE(${li}.description, ''))) >= 4 AND instr(UPPER(${li}.description), 'GENERIC') = 0
      AND UPPER(TRIM(${li}.description)) != UPPER(TRIM(COALESCE(${p}.name, '')))
    THEN substr(TRIM(${li}.description), 1, 120)
    ELSE COALESCE(${p}.name, ${li}.name, ${li}.description, ${li}.code, 'Producto') END`;

// El tipo de genérico, corto y con su color (Rodrigo 21/12/2026: «solo lo que es tipo Producción simple, Desarrollo,
// Importación, más cortito, sacando lo obvio, y con distintos colores»). Las fichas genéricas son «<TIPO> <RUBRO> GENERICO»
// y su SKU empieza con el tipo: PICPS_ (Producción simple), PICD_ (Desarrollo), PICI_ (Importación). El rubro («HOGAR &
// TIEMPO LIBRE») ya se ve en el nombre del producto, así que se saca. Regla: esta lista, por prefijo del SKU o por cómo
// empieza el nombre de la ficha. Un tipo nuevo que no esté acá cae solo: la primera palabra de la ficha, en gris.
export const TIPOS_GENERICO = [
  { tipo: 'Producción simple', prefijo: 'PICPS_', nombre: /^PRODUCCION SIMPLE\b/, color: '#2563eb' },
  { tipo: 'Desarrollo', prefijo: 'PICD_', nombre: /^DESARROLLO\b/, color: '#9333ea' },
  { tipo: 'Importación', prefijo: 'PICI_', nombre: /^IMPORTACION\b/, color: '#d97706' },
] as const;
export const COLOR_GENERICO_OTRO = '#64748b';

export interface TipoGenerico { sku: string | null; tipo: string; color: string }

// `code` el SKU y `ficha` el nombre de la ficha genérica (o el nombre del artículo, si todavía es el genérico).
export function tipoGenerico(code: string | null | undefined, ficha?: string | null): TipoGenerico {
  const sku = String(code ?? '').trim().toUpperCase() || null;
  const n = norm(ficha);
  const t = TIPOS_GENERICO.find((x) => (sku && sku.startsWith(x.prefijo)) || (n && x.nombre.test(n)));
  if (t) return { sku, tipo: t.tipo, color: t.color };
  const primera = n.split(' ')[0] ?? '';
  const tipo = primera && primera !== 'GENERICO' ? primera.charAt(0) + primera.slice(1).toLowerCase() : 'Genérico';
  return { sku, tipo, color: COLOR_GENERICO_OTRO };
}

// Los nombres de las fichas genéricas (son pocas, unas 25), para el tipo de un artículo que ya se llama como su producto.
// Se leen una vez cada 10 minutos por instancia, o enseguida si aparece un SKU genérico que no estaba (una ficha nueva).
// Un SKU que tampoco estaba al releer queda anotado y no vuelve a disparar la lectura hasta los 10 minutos.
let fichas: { at: number; m: Map<string, string>; faltan: Set<string> } | null = null;
export async function cargarFichasGenericas(db: D1Database, codigos: Array<string | null> = []) {
  const genericos = [...new Set(codigos.filter((c): c is string => !!c && esGenerico(c)).map((c) => c.trim().toUpperCase()))];
  const nuevos = genericos.filter((c) => !fichas?.m.has(c) && !fichas?.faltan.has(c));
  if (fichas && Date.now() - fichas.at < 600_000 && !nuevos.length) return;
  try {
    const rs = (await db.prepare(`SELECT code, name FROM products WHERE (instr(UPPER(code), '_GE_') > 0 OR substr(UPPER(TRIM(code)), -3) = '_GE') AND name IS NOT NULL`)
      .all<{ code: string; name: string }>()).results;
    const m = new Map(rs.map((r) => [r.code.trim().toUpperCase(), r.name]));
    fichas = { at: Date.now(), m, faltan: new Set(genericos.filter((c) => !m.has(c))) };
  } catch (e) { console.error('genericos: fichas', (e as Error).message); }
}
// El tipo de un artículo de Producción: por su SKU y la ficha genérica; si no hay ficha, por su nombre (los de ClickUp que
// todavía se llaman como el genérico).
export const tipoDeArticulo = (codigo: string | null, nombre: string) =>
  tipoGenerico(codigo, (codigo && fichas?.m.get(codigo.trim().toUpperCase())) || nombre);

// Un artículo que todavía se llama como la ficha genérica de Finnegans («PRODUCCION SIMPLE … GENERICO») toma el nombre real,
// el del renglón del pedido.
export async function nombrarGenericos(db: D1Database, movs: Array<{ record_id: number | null; task_id: string; articulo: string }>) {
  const gen = movs.filter((m) => m.record_id && /\bGENERICO\b/i.test(m.articulo));
  if (!gen.length) return;
  const { results } = await db.prepare(`SELECT li.clickup_task AS task, ${NOMBRE_RENGLON_SQL()} AS nombre FROM line_items li LEFT JOIN products p ON p.code = li.code
      WHERE li.record_id IN (SELECT value FROM json_each(?1)) AND li.clickup_task IN (SELECT value FROM json_each(?2))`)
    .bind(JSON.stringify([...new Set(gen.map((m) => m.record_id))]), JSON.stringify([...new Set(gen.map((m) => m.task_id))])).all<{ task: string; nombre: string }>();
  const de = new Map(results.map((r) => [r.task, r.nombre]));
  for (const m of gen) m.articulo = de.get(m.task_id) ?? m.articulo;
}
