import { sinLogoDe } from './sinLogo';
import { clavesDeTareas, direccionesDePedidos } from './direcciones';
import { nombrarGenericos } from './genericos';
import { compararItems, seMovio, type ItemCambio, type ItemEntrega, type ItemsAntes } from './itemsEntrega';
import { tareasServicio } from './servicios';

// Los artículos de un pedido con su día de entrega, para los avisos que dicen cuál cambió (itemsEntrega.ts). Aparte de ese
// archivo porque entregaReal.ts lo usa y no puede importar direcciones.ts: se importarían entre sí y el Worker no arranca.

// Los artículos de esos pedidos con su día de entrega, como en el Cronograma: sin los anulados ni los servicios, y en un pedido
// que va a varios lugares (o dividido en dos entregas), una vez por lugar.
export async function itemsDePedidos(db: D1Database, recordIds: Iterable<number | null | undefined>): Promise<Map<number, ItemEntrega[]>> {
  const ids = [...new Set([...recordIds].filter((x): x is number => Number.isInteger(x)))];
  const out = new Map<number, ItemEntrega[]>();
  if (!ids.length) return out;
  const lista = JSON.stringify(ids);
  const [arts, colg, lug] = await db.batch([
    db.prepare(`SELECT p.record_id, a.task_id, a.nombre AS articulo, a.cantidad, a.estado, a.talle, a.grupo_talle, a.kit_task, COALESCE(a.entrega_real, p.entrega_real) AS fecha
      FROM produccion p JOIN produccion a ON a.pdv_task = p.task_id AND a.es_pdv = 0
      WHERE p.es_pdv = 1 AND p.record_id IN (SELECT value FROM json_each(?)) AND a.estado NOT IN ('anulado', 'anulada', 'cancelado') ORDER BY p.npdv, a.orden, a.task_id`).bind(lista),
    db.prepare(`SELECT c.task_id, c.dir FROM cronograma_colgados c WHERE c.tipo = 'entrega' AND c.task_id IN (
      SELECT a.task_id FROM produccion p JOIN produccion a ON a.pdv_task = p.task_id WHERE p.es_pdv = 1 AND p.record_id IN (SELECT value FROM json_each(?)))`).bind(lista),
    db.prepare('SELECT record_id FROM entrega_direcciones WHERE retira IS NULL AND record_id IN (SELECT value FROM json_each(?)) GROUP BY record_id HAVING COUNT(*) > 1').bind(lista),
  ]);
  type Fila = { record_id: number; task_id: string; articulo: string; cantidad: number | null; estado: string; talle: string | null; grupo_talle: string | null; kit_task: string | null; fecha: string | null };
  const servicios = await tareasServicio(db, ids);
  // Las piezas de un artículo desglosado se entregan con él (kits.ts): cuenta el producto armado.
  const hay = new Set((arts.results as unknown as Fila[]).map((f) => f.task_id));
  const filas = (arts.results as unknown as Fila[]).filter((f) => !servicios.has(f.task_id) && !(f.kit_task && hay.has(f.kit_task)));
  await nombrarGenericos(db, filas);
  const colgados = new Set((colg.results as Array<{ task_id: string; dir: number | null }>).map((c) => `${c.task_id}@${c.dir ?? 0}`));
  const varios = (lug.results as Array<{ record_id: number }>).map((l) => l.record_id);
  const [dirs, claves] = varios.length ? await Promise.all([direccionesDePedidos(db, varios), clavesDeTareas(db, varios)]) : [new Map(), new Map()] as [Awaited<ReturnType<typeof direccionesDePedidos>>, Awaited<ReturnType<typeof clavesDeTareas>>];
  for (const f of filas) {
    const base: ItemEntrega = { clave: f.task_id, task: f.task_id, nombre: f.articulo.replace(/\s+-\s+(proveedor|impresor|stock)\s*$/i, '').trim(), cantidad: f.cantidad, grupo: f.grupo_talle, talle: f.talle, sitio: null,
      fecha: f.fecha?.slice(0, 10) ?? null, entregado: f.estado === 'entregados', colgado: colgados.has(`${f.task_id}@0`), ...(f.kit_task ? { kit: f.kit_task } : {}) };
    const suyos = out.get(f.record_id) ?? [];
    out.set(f.record_id, suyos);
    const ds = varios.includes(f.record_id) ? (dirs.get(f.record_id) ?? []).filter((d) => !d.retira) : [];
    const k = claves.get(f.task_id), repartido = !!k && ds.some((d) => (d.cantidades.get(k) ?? 0) > 0);
    if (ds.length < 2) { suyos.push(base); continue; }
    // Una entrega dividida va dos veces al mismo lugar: ahí el lugar no dice nada y alcanza con el día.
    const lugares = new Set(ds.map((d) => `${d.direccion}|${d.detalle ?? ''}`.toLowerCase())).size;
    for (const d of ds) {
      const q = repartido ? d.cantidades.get(k!) ?? 0 : null;
      if (q !== null && q <= 0) continue;
      suyos.push({ ...base, clave: `${f.task_id}@${d.id}`, cantidad: q ?? f.cantidad, sitio: lugares > 1 ? d.nombre || d.direccion : null, fecha: d.fecha?.slice(0, 10) ?? base.fecha,
        entregado: base.entregado || !!d.hecho_at, colgado: base.colgado || colgados.has(`${f.task_id}@${d.id}`) });
    }
  }
  return out;
}

export async function itemsAntesDe(db: D1Database, recordIds: number[]): Promise<ItemsAntes> {
  return { antes: await itemsDePedidos(db, recordIds), ahora: async (id) => (await itemsDePedidos(db, [id])).get(id) ?? [] };
}

// ---------- Al armar el mail ----------
// Entre el cambio y el mail pasan unos minutos, y Producción suele cambiar un artículo atrás del otro. El mail cuenta todo junto:
// de cada pedido queda un solo aviso de fecha, desde cómo estaba al primero hasta cómo está ahora. `callar`: los que ya no
// tienen nada que contar (volvió a como estaba, o lo cuenta el último). El último queda guardado con todo lo que contó, así la
// revisión de los cambios (avisosEntrega.ts) no lo repite.
// `fotosDe`: la foto de cada artículo (fotosConPropias, produccion.ts), que no se importa acá porque produccion.ts usa entregaReal.ts.
type FotosDe = (db: D1Database, arts: Array<{ task_id: string; record_id: number; nombre: string; cantidad: number | null }>) => Promise<Map<string, string>>;
interface FilaAviso { id: number; kind: string; record_id: number | null; by_name: string | null; datos: string | null }
export async function ponerItems<T extends FilaAviso>(db: D1Database, rows: T[], fotosDe: FotosDe): Promise<{ rows: T[]; callar: number[] }> {
  const leer = (r: T) => { try { return r.datos ? JSON.parse(r.datos) as Record<string, any> : null; } catch { return null; } };
  const datos = new Map(rows.map((r) => [r.id, leer(r)]));
  const conItems = rows.filter((r) => r.record_id && datos.get(r.id) && (datos.get(r.id)!.items || r.kind === 'entrega_cambio'));
  if (!conItems.length) return { rows, callar: [] };
  const actuales = await itemsDePedidos(db, conItems.map((r) => r.record_id));
  const callar: number[] = [], out: T[] = [], guardar: D1PreparedStatement[] = [];
  const fechas = new Map<number, T[]>();
  for (const r of conItems) if (r.kind === 'entrega_fecha') fechas.set(r.record_id!, [...(fechas.get(r.record_id!) ?? []), r]);
  for (const r of rows) {
    const d = datos.get(r.id), hoy = actuales.get(r.record_id ?? -1);
    if (!conItems.includes(r) || !d || !hoy?.length) { out.push(r); continue; }
    if (r.kind !== 'entrega_fecha') {
      // Colgada o cambio después de las 16: los demás, como están ahora.
      if (r.kind === 'entrega_cambio') {
        const suyos = new Set<string>(((d.cambios ?? []) as Array<{ que: string; tareas?: string[] }>).filter((c) => ['dia', 'suma', 'saca'].includes(c.que)).flatMap((c) => c.tareas ?? []));
        if (suyos.size) d.resto = compararItems(hoy, hoy).filter((x) => !suyos.has(x.task));
      }
      out.push({ ...r, datos: JSON.stringify(d) });
      continue;
    }
    const suyas = fechas.get(r.record_id!)!;
    if (r !== suyas[suyas.length - 1]) { callar.push(r.id); continue; }
    const era = new Map<string, string | null>();
    for (const s of suyas) for (const x of datos.get(s.id)!.items as ItemCambio[]) if (!era.has(x.clave)) era.set(x.clave, x.antes);
    const items = compararItems(hoy, hoy).map((x) => (era.has(x.clave) ? { ...x, antes: era.get(x.clave)! } : x));
    if (!items.some(seMovio)) {
      // Volvió a como estaba. Si lo que pasó es otra cosa (se entregó en el medio), el aviso sale como se guardó.
      if (items.some((x) => x.entregado) || hoy.length !== (d.items as ItemCambio[]).length) out.push(r); else callar.push(r.id);
      continue;
    }
    const quien = [...new Set(suyas.map((s) => s.by_name).filter(Boolean))].join(' y ') || null;
    const texto = JSON.stringify({ ...d, antes: datos.get(suyas[0].id)!.antes, items });
    if (texto !== r.datos) guardar.push(db.prepare('UPDATE avisos SET datos = ? WHERE id = ?').bind(texto, r.id));
    out.push({ ...r, by_name: quien, datos: texto });
  }
  if (guardar.length) await db.batch(guardar);
  const { tareas: lisos } = await sinLogoDe(db, actuales.keys());
  // Las fotos de los productos, para los que se nombran.
  const arts = [...actuales].flatMap(([record_id, xs]) => [...new Map(xs.map((x) => [x.task, { task_id: x.task, record_id, nombre: x.nombre, cantidad: x.cantidad }])).values()]);
  const fotos = await fotosDe(db, arts).catch((e) => { console.error('avisos: fotos de items', (e as Error).message); return new Map<string, string>(); });
  const conFotos = out.map((r) => {
    const d = conItems.some((x) => x.id === r.id) ? leer(r) : null;
    if (!d) return r;
    for (const x of [...(d.items ?? []), ...(d.resto ?? [])] as ItemCambio[]) { x.foto = fotos.get(x.task) ?? null; if (lisos.has(x.task)) x.sin_logo = true; else delete x.sin_logo; }
    return { ...r, datos: JSON.stringify(d) };
  });
  return { rows: conFotos, callar };
}
