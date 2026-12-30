import { ORDER_ANULADO } from './records';
import { NOMBRE_RENGLON_SQL } from './genericos';
import { agruparItems, masProductos, primeros, type ItemCambio } from './itemsEntrega';
import { TIPO_SQL } from './servicios';
import { VA_SIN_LOGO } from './bocetoRegla';
import { claveRenglon, sinLogoDe } from './sinLogo';

// El PDV en los mails automáticos (pedido de Ro del 28/12/2026): todo aviso que nombra un PDV lleva el link directo y qué
// productos lo componen, con su cantidad: los primeros cinco y cuántos más hay. Es una sola pieza para todos los mails:
// avisos.ts la pone sola a cualquier aviso de un pedido, de una no conformidad con pedido o de una tarea de un pedido, así un
// aviso nuevo sale con sus productos sin hacer nada. test/avisos-pdv-productos.test.mjs falla si alguno sale sin ellos.

export interface ProductoPdv { nombre: string; cantidad: number | null; nota?: string }
export interface PdvDeAviso { id: number; npdv: string | null; anulado: boolean; productos: ProductoPdv[] }
// Cuando el aviso es de una parte del pedido (un retiro que quedó colgado): solo esos, y qué son («Lo que quedó colgado»).
export interface ParteDePdv { que: string; productos: ProductoPdv[] }

const ANULADOS = ['anulado', 'anulada', 'cancelado'];
const limpio = (s: string) => s.replace(/\s+-\s+(proveedor|impresor|stock)\s*$/i, '').trim();

// Los productos de varios pedidos, todos en una sola tanda. Salen de Producción, sin los servicios (envío, setup), sin los anulados,
// sin los que se quitaron en Finnegans y sin las piezas de un kit que ya está en la lista; los talles de una prenda, juntos. Si el
// pedido todavía no está en Producción (o se anuló entero), salen de sus renglones de Finnegans.
export async function pdvsParaAvisos(db: D1Database, recordIds: Iterable<number | null | undefined>): Promise<Map<number, PdvDeAviso>> {
  const ids = [...new Set([...recordIds].filter((x): x is number => Number.isInteger(x)))];
  const out = new Map<number, PdvDeAviso>();
  if (!ids.length) return out;
  const lista = JSON.stringify(ids);
  const [tandas, sinLogo] = await Promise.all([db.batch([
    db.prepare(`SELECT id, json_extract(props, '$.pdv_finnegans') AS npdv, json_extract(props, '$.hs_pipeline_stage') AS etapa FROM records
      WHERE id IN (SELECT value FROM json_each(?)) AND +object_type = 'order' AND +archived = 0`).bind(lista),
    db.prepare(`SELECT p.record_id, p.npdv, a.task_id, a.nombre, a.cantidad, a.estado, a.talle, a.grupo_talle, a.kit_task, a.quitado_fin
      FROM produccion p JOIN produccion a ON a.pdv_task = p.task_id AND a.es_pdv = 0
      WHERE p.es_pdv = 1 AND p.record_id IN (SELECT value FROM json_each(?)) ORDER BY p.npdv, a.orden, a.task_id`).bind(lista),
    db.prepare(`SELECT li.record_id, li.position, li.clickup_task AS task, ${NOMBRE_RENGLON_SQL()} AS nombre, li.quantity AS cantidad, li.talle, li.grupo_talle, ${TIPO_SQL()} AS tipo
      FROM line_items li LEFT JOIN products p ON p.code = li.code WHERE li.record_id IN (SELECT value FROM json_each(?)) ORDER BY li.record_id, li.position`).bind(lista),
  ]), sinLogoDe(db, ids)]);
  const [pedidos, arts, renglones] = tandas;
  type Art = { record_id: number; npdv: string | null; task_id: string; nombre: string; cantidad: number | null; estado: string; talle: string | null; grupo_talle: string | null; kit_task: string | null; quitado_fin: string | null };
  type Renglon = { record_id: number; position: number; task: string | null; nombre: string; cantidad: number | null; talle: string | null; grupo_talle: string | null; tipo: string };
  const porPedido = <T extends { record_id: number }>(xs: T[]) => { const m = new Map<number, T[]>(); for (const x of xs) m.set(x.record_id, [...(m.get(x.record_id) ?? []), x]); return m; };
  const artsDe = porPedido(arts.results as unknown as Art[]), renglonesDe = porPedido(renglones.results as unknown as Renglon[]);
  const item = (task: string, nombre: string, x: { cantidad: number | null; talle: string | null; grupo_talle: string | null }, mas: Partial<ItemCambio> = {}): ItemCambio =>
    ({ clave: task, task, nombre: limpio(nombre), cantidad: x.cantidad, talle: x.talle, grupo: x.grupo_talle, sitio: null, entregado: false, colgado: false, antes: null, ahora: null, ...mas });
  for (const r of pedidos.results as Array<{ id: number; npdv: string | number | null; etapa: string | null }>) {
    const rs = renglonesDe.get(r.id) ?? [], todos = artsDe.get(r.id) ?? [], anulado = r.etapa === ORDER_ANULADO;
    const deTarea = new Map(rs.filter((x) => x.task).map((x) => [x.task!, x]));
    const nombre = (a: Art) => (/\bGENERICO\b/i.test(a.nombre) ? deTarea.get(a.task_id)?.nombre : null) ?? a.nombre;
    const van = todos.filter((a) => (anulado || !ANULADOS.includes(a.estado)) && !a.quitado_fin && deTarea.get(a.task_id)?.tipo !== 'servicio');
    const tareas = new Set(van.map((a) => a.task_id));
    const items = todos.length && (van.length || !anulado) ? van.filter((a) => !a.kit_task || !tareas.has(a.kit_task)).map((a) => item(a.task_id, nombre(a), a, { entregado: a.estado === 'entregados' }))
      : rs.filter((x) => x.tipo !== 'servicio').map((x) => item(`r${x.position}`, x.nombre, x));
    const parcial = items.some((x) => x.entregado) && items.some((x) => !x.entregado);
    // El mismo producto dos veces suma.
    const juntos = new Map<string, ProductoPdv>();
    for (const x of agruparItems(items)) {
      const liso = sinLogo.tareas.has(x.task) || (x.task.startsWith('r') && sinLogo.renglones.has(claveRenglon(r.id, Number(x.task.slice(1)))));
      const nota = [liso ? VA_SIN_LOGO.toLowerCase() : '', parcial && x.entregado ? 'ya entregado' : ''].filter(Boolean).join(', ') || undefined, k = `${x.nombre}|${nota ?? ''}`, y = juntos.get(k);
      if (y) y.cantidad = y.cantidad == null && x.cantidad == null ? null : (y.cantidad ?? 0) + (x.cantidad ?? 0);
      else juntos.set(k, { nombre: x.nombre, cantidad: x.cantidad, ...(nota ? { nota } : {}) });
    }
    const npdv = r.npdv != null && r.npdv !== '' ? String(r.npdv) : todos.find((a) => a.npdv)?.npdv ?? null;
    out.set(r.id, { id: r.id, npdv, anulado, productos: [...juntos.values()] });
  }
  return out;
}

// ---------- Cómo se ve ----------

const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));
const miles = (n: number) => n.toLocaleString('es-AR', { maximumFractionDigits: 2 });
export const urlPdv = (app: string, id: number | null) => `${app}/orders/${id}`;
export const verPdv = (npdv: string | null | undefined) => (npdv ? `Ver el PDV ${npdv}` : 'Ver el pedido');
export const linkMail = (url: string, texto: string) => `<p style="margin:12px 0 0"><a class="link" href="${esc(url)}" style="color:#000085;text-decoration:underline;text-underline-offset:3px">${esc(texto)}</a></p>`;
const chico = (t: string) => `<p class="gris" style="margin:10px 0 0;color:#5b5f7a">${esc(t)}</p>`;
const enTexto = (p: ProductoPdv) => `${p.cantidad == null ? '' : `${miles(p.cantidad)} `}${p.nombre}${p.nota ? ` (${p.nota})` : ''}`;

// Con más de estos PDV en un mail, los productos van en un renglón corrido: si no, el mail sería eterno.
export const MAX_EN_LISTA = 6;
// `compacto`: en un renglón. `repetido`: ya salió más arriba en el mismo mail. `link: false`: el que lo usa pone el suyo.
export function bloquePdv(app: string, p: PdvDeAviso, opts: { parte?: ParteDePdv | null; compacto?: boolean; repetido?: boolean; link?: boolean } = {}): { text: string[]; html: string } {
  const parte = opts.parte?.productos.length ? opts.parte : null, pdv = p.npdv ? `PDV ${p.npdv}` : 'pedido';
  const { ver, mas } = primeros(parte?.productos ?? p.productos);
  const titulo = parte ? `${parte.que} del ${pdv}:` : `El ${pdv} ${p.anulado ? 'llevaba' : 'lleva'}:`;
  const url = urlPdv(app, p.id), text: string[] = [];
  let html = '';
  if (opts.repetido && !parte) { const t = `Los productos del ${pdv} están más arriba.`; text.push(t); html = chico(t); }
  else if (!ver.length) { const t = `El ${pdv} todavía no tiene productos cargados.`; text.push(t); html = chico(t); }
  else if (opts.compacto) {
    const t = `${titulo} ${ver.map(enTexto).join(' · ')}${mas ? ` · ${masProductos(mas)}` : ''}`;
    text.push(t); html = `<p style="margin:6px 0 0">${esc(t)}</p>`;
  } else {
    text.push(titulo, ...ver.map((x) => `- ${enTexto(x)}`), ...(mas ? [masProductos(mas)] : []));
    const conCantidad = ver.some((x) => x.cantidad != null);
    html = `${chico(titulo)}<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;margin-top:4px;font-size:14px;line-height:20px">${ver.map((x) =>
      `<tr>${conCantidad ? `<td align="right" style="padding:3px 12px 3px 0;vertical-align:top;white-space:nowrap;font-weight:600">${x.cantidad == null ? '' : miles(x.cantidad)}</td>` : ''}<td style="padding:3px 0;vertical-align:top">${esc(x.nombre)}${x.nota ? ` <span class="gris" style="color:#5b5f7a">· ${esc(x.nota)}</span>` : ''}</td></tr>`).join('')}</table>`
      + (mas ? `<p class="gris" style="margin:3px 0 0;color:#5b5f7a">${masProductos(mas)}</p>` : '');
  }
  if (opts.link !== false) { text.push(`${verPdv(p.npdv)}: ${url}`); html += linkMail(url, verPdv(p.npdv)); }
  return { text, html };
}
