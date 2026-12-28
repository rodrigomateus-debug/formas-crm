import { nombreDeRenglon } from './genericos';
import { likeContiene } from './like';
import { TIPO_SQL } from './servicios';
import { nombreSinTalle } from './talles';

// Buscar pedidos por lo que llevan (idea de Lara en el Buzón, 23/12/2026): escribir «mochila» o un SKU en el buscador de Pedidos trae los
// pedidos con ese producto. Mira el nombre de cada producto (el de la ficha y el que le puso Producción), su SKU y la
// descripción del renglón de Finnegans, que en los genéricos es el producto real (genericos.ts). Los servicios (envío, setup
// de logo) no cuentan. Lo prende `porProducto` en buildWhere (records.ts); los que buscan un pedido puntual (la lupa de
// arriba, elegir un pedido) siguen por número y nombre, para que los productos no les ganen el lugar.
//
// Los productos se buscan una sola vez por pedido a la API, aparte: el tablero usa el mismo filtro en siete consultas, y así no
// recorren los renglones cada una. Devuelve qué producto coincidió, para mostrarlo.

export interface ProductoCoincide { nombre: string; detalle: string | null }   // detalle: el SKU o la descripción, si coincidió ahí y no en el nombre
export interface Coincidencia { palabras: string[]; productos: ProductoCoincide[] }

const plano = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const MAX_PALABRAS = 6;

/** Las palabras a buscar, sin tildes ni plural («Mochilas» → «mochila»). Null si el texto no puede ser un producto: muy corto, un
 *  mail, un teléfono o un número de PDV. */
export function palabrasDeProducto(q: string): string[] | null {
  const t = plano(q).trim();
  if (t.includes('@') || /^(?:pdv\s*)?[\d\s+()./-]*$/.test(t)) return null;
  const ps = [...new Set(t.split(/\s+/).filter((p) => p.length > 1).map((p) => (p.length > 4 && p.endsWith('s') ? p.slice(0, -1) : p)))].slice(0, MAX_PALABRAS);
  return ps.join('').length >= 3 ? ps : null;
}

// LIKE no iguala «á» con «a» y sacarle las tildes a cada renglón es caro. Una palabra lleva a lo sumo una tilde (o una ñ): se prueba
// con cada letra que puede llevarla cambiada por «_» (cualquier letra). Trae de más, y lo que sobra se saca abajo, en JS.
function variantes(palabra: string) {
  const p = palabra.slice(0, 20);   // con 6 palabras no pasa de los 100 parámetros de D1
  const out = [...p].flatMap((l, i) => ('aeiounc'.includes(l) ? [`${p.slice(0, i)}_${p.slice(i + 1)}`] : []));
  return out.length ? out : [p];
}
function tieneSql(texto: string, palabras: string[], binds: unknown[]) {
  return palabras.map((p) => `(${variantes(p).map((v) => { binds.push(likeContiene(v)); return `${texto} LIKE ?`; }).join(' OR ')})`).join(' AND ');
}

type Renglon = { record_id: number; code: string | null; li_name: string | null; description: string | null; ficha: string | null; task: string | null; talle: string | null };
type Articulo = { record_id: number; task: string; nombre: string; codigo: string | null; talle: string | null };

export async function pedidosConProducto(db: D1Database, q: string): Promise<Map<number, Coincidencia> | null> {
  const palabras = palabrasDeProducto(q);
  if (!palabras) return null;
  const esta = (s: string) => { const t = plano(s); return palabras.every((p) => t.includes(p)); };
  const bl: unknown[] = [], ba: unknown[] = [];
  const [renglones, articulos] = await db.batch([
    db.prepare(`SELECT li.record_id, li.code, li.name AS li_name, substr(li.description, 1, 400) AS description, p.name AS ficha, li.clickup_task AS task, li.talle
      FROM line_items li LEFT JOIN products p ON p.code = li.code
      WHERE ${tieneSql("(COALESCE(li.code, '') || ' ' || COALESCE(p.name, '') || ' ' || COALESCE(li.name, '') || ' ' || COALESCE(substr(li.description, 1, 400), ''))", palabras, bl)}
        AND ${TIPO_SQL()} != 'servicio' ORDER BY li.record_id, li.position`).bind(...bl),
    // INDEXED BY: sin eso SQLite podía recorrer todos los renglones por cada artículo que coincide.
    // El artículo de Producción puede tener otro nombre (se lo cambiaron a mano) o ser una pieza de un kit. El pedido es el de su PDV.
    db.prepare(`SELECT p.record_id, a.task_id AS task, a.nombre, a.codigo, a.talle FROM produccion a JOIN produccion p ON p.task_id = a.pdv_task
      WHERE a.es_pdv = 0 AND p.record_id IS NOT NULL AND a.estado NOT IN ('anulado', 'anulada', 'cancelado')
        AND ${tieneSql("(a.nombre || ' ' || COALESCE(a.codigo, ''))", palabras, ba)}
        AND NOT EXISTS (SELECT 1 FROM line_items li INDEXED BY idx_line_items_clickup_task LEFT JOIN products p ON p.code = li.code WHERE li.clickup_task = a.task_id AND ${TIPO_SQL()} = 'servicio')
      ORDER BY p.record_id, a.orden`).bind(...ba),
  ]);
  const out = new Map<number, Coincidencia>();
  const sumar = (id: number, nombre: string, talle: string | null, detalles: Array<string | null>) => {
    const n = (talle ? nombreSinTalle(nombre) : nombre).trim();
    const c = out.get(id) ?? { palabras, productos: [] };
    out.set(id, c);
    if (c.productos.some((x) => x.nombre === n)) return;
    const d = esta(n) ? null : detalles.find((x) => x && esta(x)) ?? detalles.find((x) => x && palabras.some((p) => plano(x).includes(p))) ?? null;
    c.productos.push({ nombre: n, detalle: d && d.length > 90 ? `${d.slice(0, 90)}…` : d });
  };
  const vistos = new Set<string>();
  for (const a of articulos.results as Articulo[]) {
    if (!esta(`${a.nombre} ${a.codigo ?? ''}`)) continue;
    vistos.add(a.task);
    sumar(a.record_id, a.nombre, a.talle, [a.codigo]);
  }
  for (const l of renglones.results as Renglon[]) {
    if ((l.task && vistos.has(l.task)) || !esta([l.code, l.ficha, l.li_name, l.description].join(' '))) continue;
    sumar(l.record_id, nombreDeRenglon({ ...l }), l.talle, [l.code, l.li_name, l.description, l.ficha]);
  }
  return out;
}
