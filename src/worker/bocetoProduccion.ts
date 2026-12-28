import { actualizarBoceto, bocetoPorId } from './bocetos';
import { bocetoDe, esNombreDeBoceto, estadoArchivo, EN_IMPRESOR, ESPERA_BOCETO, MARCAS_BOCETO, preguntaBoceto, type Boceto, type BocetosSueltos, type EligeBoceto, type EstadoArchivo, type MarcaBoceto } from './bocetoRegla';
import { comercialesYBackoffice } from './entregaReal';
import { equipoInterno, visibleSql } from './alcance';
import type { Ctx, Env, User } from './env';
import { HttpError, now } from './env';
import { pdvVista, produccionConfig, puedeEditarProduccion, type FilaDb } from './produccion';
import { marcarArticuloSinLogo, sinLogoDe } from './sinLogo';
import { esGenerico, nombreSinTalle } from './talles';

// El boceto de cada artículo de Producción, aparte de su estado (Producción, 23/12/2026; la regla está en bocetoRegla.ts).
// Sale de los archivos cargados en el pedido (tabla bocetos) y de lo que marca Producción (produccion_boceto), porque muchos
// bocetos todavía se aprueban por mail o WhatsApp y no se cargan. No frena nada: al dar por aprobada la impresión sin boceto
// se pide confirmar, y la comercial recibe un aviso si el producto ya está en el impresor.

type Art = Pick<FilaDb, 'task_id' | 'pdv_task' | 'nombre' | 'estado' | 'codigo' | 'impresor' | 'record_id' | 'grupo_talle' | 'kit_task'>;
export interface BocetoArticulo { boceto: Boceto | null; sin_logo: boolean; por: { quien: string | null; at: string } | null; archivos: Array<{ id: number; estado: EstadoArchivo; version: number }> }   // el último cargado, primero

const norm = (s: string | null | undefined) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const json = (v: unknown) => JSON.stringify(v);

// El boceto de cada artículo. `arts`: los del PDV completos, para ver los talles y las piezas juntos; con su pedido.
export const bocetosDeArticulos = async (db: D1Database, arts: Art[]) => (await leerBocetos(db, arts)).articulos;

// Lo mismo y, con `user`, los bocetos de cada pedido que nadie asignó a un producto (`sueltos`, para el iconito naranja; la regla
// está en bocetoRegla.ts). Va todo en la misma tanda. De la conversación, solo lo que esa persona puede leer: los pedidos que ve
// y, del chat interno, solo el equipo.
export async function leerBocetos(db: D1Database, arts: Art[], user?: User): Promise<{ articulos: Map<string, BocetoArticulo>; sueltos: Map<number, BocetosSueltos> }> {
  const out = new Map<string, BocetoArticulo>(), sueltos = new Map<number, BocetosSueltos>();
  if (!arts.length) return { articulos: out, sueltos };
  const pedidos = json([...new Set(arts.map((a) => a.record_id).filter((x): x is number => x != null))]);
  type B = { id: number; record_id: number; nombre: string; producto: string | null; producto_nombre: string | null; estado: string; cliente: string | null; version: number; created_at: string };
  type R = { record_id: number; clickup_task: string | null; code: string | null; name: string | null; grupo_talle: string | null };
  type M = { task_id: string; marca: MarcaBoceto; at: string; quien: string | null };
  type A = { id: number; record_id: number; nombre: string; mime: string; at: string; quien: string | null };
  const [tandas, { tareas: sinLogo }] = await Promise.all([db.batch([
    db.prepare(`SELECT id, record_id, nombre, producto, producto_nombre, estado, cliente, version, created_at FROM bocetos
      WHERE archived = 0 AND record_id IN (SELECT value FROM json_each(?)) ORDER BY id DESC`).bind(pedidos),
    db.prepare('SELECT record_id, clickup_task, code, name, grupo_talle FROM line_items WHERE record_id IN (SELECT value FROM json_each(?))').bind(pedidos),
    db.prepare(`SELECT m.task_id, m.marca, m.at, u.name AS quien FROM produccion_boceto m LEFT JOIN users u ON u.id = m.user_id
      WHERE m.task_id IN (SELECT value FROM json_each(?))`).bind(json(arts.map((a) => a.task_id))),
    // Se entra por el índice de adjuntos del pedido y se filtra por nombre antes de mirar el mensaje. «boc_to» deja pasar «bocéto».
    ...(user ? [db.prepare(`SELECT a.id, a.record_id, a.nombre, a.mime, m.created_at AS at, u.name AS quien FROM mensaje_adjuntos a
        CROSS JOIN mensajes m ON m.id = a.mensaje_id CROSS JOIN records r ON r.id = a.record_id LEFT JOIN users u ON u.id = m.user_id
      WHERE a.record_id IN (SELECT value FROM json_each(?)) AND a.nombre LIKE '%boc_to%' AND m.borrado_at IS NULL
        ${equipoInterno(user) ? '' : 'AND COALESCE(m.interno, 0) = 0'} AND ${visibleSql('r', user)} ORDER BY a.id DESC`).bind(pedidos)] : []),
  ]), sinLogoDe(db, arts.map((a) => a.record_id))]);
  const [bocs, renglones, marcas, adjuntos] = tandas as unknown as [{ results: B[] }, { results: R[] }, { results: M[] }, { results: A[] } | undefined];
  const de = <T, K>(xs: T[], k: (x: T) => K) => { const m = new Map<K, T[]>(); for (const x of xs) { const l = m.get(k(x)); if (l) l.push(x); else m.set(k(x), [x]); } return m; };
  const bocsDe = de(bocs.results, (b) => b.record_id), rensDe = de(renglones.results, (r) => r.record_id);
  const marcaDe = new Map(marcas.results.map((m) => [m.task_id, m]));
  const porId = new Map(arts.map((a) => [a.task_id, a]));
  const grupos = de(arts.filter((a) => a.grupo_talle), (a) => `${a.pdv_task}|${a.grupo_talle}`);
  const conPiezas = new Set(arts.map((a) => a.kit_task).filter((k): k is string => !!k && porId.has(k)));
  // Los archivos de un artículo, con la misma regla que el mail al impresor: por el código (el suyo y los de sus talles) o por el
  // nombre. Dos productos con el mismo SKU genérico se distinguen solo por el nombre.
  const archivosDe = (a: Art, suyos: Art[]): B[] => {
    const todos = a.record_id == null ? undefined : bocsDe.get(a.record_id);
    if (!todos) return [];
    const rens = rensDe.get(a.record_id!) ?? [], tareas = new Set(suyos.map((x) => x.task_id));
    const mios = rens.filter((r) => r.clickup_task && tareas.has(r.clickup_task));
    const deTalles = new Set(mios.map((r) => r.grupo_talle).filter(Boolean));
    const cods = new Set([...suyos.map((x) => x.codigo), ...mios.map((r) => r.code), ...rens.filter((r) => r.grupo_talle && deTalles.has(r.grupo_talle)).map((r) => r.code)].filter((c): c is string => !!c));
    const nombres = [...new Set(suyos.flatMap((x) => [x.nombre, nombreSinTalle(x.nombre)]))];
    const delPedido = new Set(rens.map((r) => r.code));
    const ambiguo = [...cods].some((c) => esGenerico(c) && rens.filter((r) => r.code === c && r.grupo_talle == null).length > 1);
    const porNombre = (b: B) => !!b.producto_nombre && nombres.some((n) => norm(n).startsWith(norm(b.producto_nombre)));
    return todos.filter((b) => (b.producto && cods.has(b.producto) ? !ambiguo || porNombre(b)
      : (!!b.producto && nombres.includes(b.producto)) || (!(b.producto && delPedido.has(b.producto)) && porNombre(b))));
  };
  const ultima = (xs: Art[]) => xs.map((x) => marcaDe.get(x.task_id)).filter((m): m is M => !!m).sort((x, y) => y.at.localeCompare(x.at))[0] ?? null;
  const usados = new Set<number>();   // los bocetos que son de algún artículo
  for (const a of arts) {
    // El kit con piezas no se imprime como tal: el boceto es de cada pieza.
    if (conPiezas.has(a.task_id)) { for (const b of archivosDe(a, [a])) usados.add(b.id); continue; }
    const suyos = a.grupo_talle ? grupos.get(`${a.pdv_task}|${a.grupo_talle}`)! : [a];
    const kit = a.kit_task ? porId.get(a.kit_task) : undefined;
    let archivos = archivosDe(a, suyos);
    for (const b of archivos) usados.add(b.id);
    if (!archivos.length && kit) archivos = archivosDe(kit, [kit]);
    const marca = ultima(suyos) ?? (kit ? ultima([kit]) : null);
    const boceto = bocetoDe({ estado: a.estado, marca, sinLogo: sinLogo.has(a.task_id),
      archivo: archivos.length ? { estado: estadoArchivo(archivos[0]), nuevo: archivos[0].created_at } : null });
    out.set(a.task_id, { boceto, sin_logo: sinLogo.has(a.task_id), por: marca && boceto === marca.marca && !(archivos[0] && estadoArchivo(archivos[0]) === 'aprobado') ? { quien: marca.quien, at: marca.at } : null,
      archivos: archivos.map((b) => ({ id: b.id, estado: estadoArchivo(b), version: b.version })) });
  }
  if (!user) return { articulos: out, sueltos };
  const poner = (id: number) => { let s = sueltos.get(id); if (!s) sueltos.set(id, s = { total: 0, bocetos: [], conversacion: [] }); s.total++; return s; };
  for (const b of bocs.results) {
    if (usados.has(b.id)) continue;
    // El de un renglón del pedido que no se ve acá (un servicio, otro PDV) tiene producto. Con un SKU genérico en varios
    // renglones no se sabe de cuál es: falta asignarlo.
    const suyos = b.producto ? (rensDe.get(b.record_id) ?? []).filter((r) => (r.code || r.name) === b.producto) : [];
    if (!suyos.length || (suyos.length > 1 && esGenerico(suyos[0].code))) poner(b.record_id).bocetos.push(b.id);
  }
  for (const { record_id, ...a } of adjuntos?.results ?? []) {
    if (!esNombreDeBoceto(a.nombre) || (bocsDe.get(record_id) ?? []).some((b) => norm(b.nombre) === norm(a.nombre))) continue;   // ya cargado
    poner(record_id).conversacion.push(a);
  }
  return { articulos: out, sueltos };
}

// Los artículos de esos PDV, con el pedido del PDV si el artículo no lo tiene.
async function articulosDePdvs(db: D1Database, pdvs: string[]) {
  return (await db.prepare(`SELECT a.task_id, a.pdv_task, a.nombre, a.estado, a.codigo, a.impresor, COALESCE(a.record_id, p.record_id) AS record_id, a.grupo_talle, a.kit_task, p.unidad
    FROM produccion a LEFT JOIN produccion p ON p.task_id = a.pdv_task WHERE a.es_pdv = 0 AND a.pdv_task IN (SELECT value FROM json_each(?))`).bind(json(pdvs)).all<Art & { unidad: string | null }>()).results;
}
export const bocetosDePdvs = async (db: D1Database, pdvs: string[]) => bocetosDeArticulos(db, await articulosDePdvs(db, pdvs));

export const esMarca = (v: unknown): v is MarcaBoceto => MARCAS_BOCETO.includes(v as MarcaBoceto);
export function leerMarca(v: unknown): MarcaBoceto | undefined {
  if (v == null || v === '') return undefined;
  if (!esMarca(v)) throw new HttpError(400, '`boceto`: aprobado, falta o no_lleva.');
  return v;
}

// Guarda la marca. Si cambia, el aviso a la comercial vuelve a poder salir.
const guardar = (db: D1Database, taskId: string, marca: MarcaBoceto, userId: number | null) =>
  db.prepare(`INSERT INTO produccion_boceto (task_id, marca, user_id, at) VALUES (?1, ?2, ?3, ?4)
    ON CONFLICT(task_id) DO UPDATE SET avisado_at = CASE WHEN marca = ?2 THEN avisado_at END, marca = ?2, user_id = ?3, at = ?4`).bind(taskId, marca, userId, now());

// Por qué no se puede marcar así, o null. Lo cargado en el pedido manda: decir otra cosa acá sería contradecirlo.
function choca(x: BocetoArticulo | undefined, marca: MarcaBoceto): string | null {
  if (x?.sin_logo) return 'va sin logo: no lleva boceto. Si ahora lleva, sacá primero esa marca.';
  if (marca === 'aprobado' || !x) return null;
  if (x.archivos[0]?.estado === 'aprobado') return 'ya tiene un boceto cargado en el pedido. Si está mal, pasalo a «para aprobar»; si no va, quitalo del pedido.';
  return marca === 'falta' && x.archivos.length ? `ya tiene un boceto cargado en el pedido, ${x.archivos[0].estado === 'esperando_cliente' ? 'esperando al cliente' : 'para aprobar'}.` : null;
}

async function cambiarArchivo(db: D1Database, ctx: Ctx, id: number, estado: 'aprobado' | 'para_aprobar') {
  const antes = await bocetoPorId(db, id);
  await actualizarBoceto(db, id, { estado }, ctx.user.id);
  await avisarBocetoMal(db, ctx, antes, estado);
}

async function ponerMarca(db: D1Database, ctx: Ctx, taskId: string, x: BocetoArticulo | undefined, marca: MarcaBoceto) {
  // Aprobado con un archivo sin aprobar (para aprobar o esperando al cliente): se aprueba ese archivo (el último), así el pedido y Producción dicen lo mismo.
  if (marca === 'aprobado' && x?.archivos.length && x.archivos[0].estado !== 'aprobado') await cambiarArchivo(db, ctx, x.archivos[0].id, 'aprobado');
  await guardar(db, taskId, marca, ctx.user.id).run();
}

// Marcar el boceto de uno o varios artículos: aprobado, falta, no lleva, para aprobar (el último cargado está mal: hace falta que
// haya uno), sin logo (se entrega liso, sinLogo.ts) o nada (saca lo marcado y queda lo que digan los archivos). En una prenda vale para todos sus talles; en un kit, para sus piezas. Producción y administradores.
export async function marcarBoceto(env: Env, ctx: Ctx, b: { tareas?: unknown; boceto?: unknown }) {
  const db = env.DB;
  if (!puedeEditarProduccion(ctx.user)) throw new HttpError(403, 'El boceto lo marcan las usuarias con perfil Producción y los administradores.');
  const elige: EligeBoceto | null = b.boceto === 'para_aprobar' || b.boceto === 'sin_logo' ? b.boceto : leerMarca(b.boceto) ?? null;
  const ids = [...new Set((Array.isArray(b.tareas) ? b.tareas : []).map((t) => String(t ?? '').trim()).filter(Boolean))];
  if (!ids.length) throw new HttpError(400, 'Elegí al menos un artículo.');
  if (ids.length > 300) throw new HttpError(400, 'Son demasiados juntos: hasta 300 por vez.');
  const elegidos = (await db.prepare('SELECT task_id, pdv_task, es_pdv FROM produccion WHERE task_id IN (SELECT value FROM json_each(?))').bind(json(ids)).all<{ task_id: string; pdv_task: string; es_pdv: number }>()).results;
  if (elegidos.length !== ids.length) throw new HttpError(404, 'Algún artículo ya no está en Producción: actualizá la pantalla.');
  if (elegidos.some((e) => e.es_pdv)) throw new HttpError(400, 'El boceto se marca en cada artículo, no en el PDV.');
  const pdvs = [...new Set(elegidos.map((e) => e.pdv_task))];
  const [arts, cfg] = await Promise.all([articulosDePdvs(db, pdvs), produccionConfig(db)]);
  const van = new Set<string>();
  for (const id of ids) {
    const a = arts.find((x) => x.task_id === id)!;
    const piezas = arts.filter((x) => x.kit_task === id);
    for (const x of piezas.length ? piezas : a.grupo_talle ? arts.filter((y) => y.pdv_task === a.pdv_task && y.grupo_talle === a.grupo_talle) : [a]) van.add(x.task_id);
  }
  const bocetos = await bocetosDeArticulos(db, arts);
  const fallas: Array<{ task_id: string; nombre: string; error: string }> = [];
  const vistos = new Set<string>();
  let cambiados = 0;
  for (const a of arts.filter((x) => van.has(x.task_id))) {
    const x = bocetos.get(a.task_id);
    const error = !cfg.unidades.includes(a.unidad ?? '') ? `los PDV de ${a.unidad ?? 'esta unidad'} no se editan desde el Hub.`
      : elige === 'para_aprobar' ? (x?.archivos.length ? null : 'no tiene un boceto cargado en el pedido. Si falta, marcá que falta.') : elige && elige !== 'sin_logo' ? choca(x, elige) : null;
    if (error) { fallas.push({ task_id: a.task_id, nombre: a.nombre, error: `${a.nombre}: ${error}` }); continue; }
    // «Va sin logo», o sacarlo: el producto entero de una vez, y los talles que siguen ya lo tienen.
    if (elige === 'sin_logo' || (!elige && x?.sin_logo)) {
      const k = `${a.pdv_task}|${a.grupo_talle ?? a.task_id}`;
      if (!vistos.has(k)) {
        vistos.add(k);
        const falla = await marcarArticuloSinLogo(db, ctx, a, elige === 'sin_logo').then(() => null, (e) => { if (e instanceof HttpError) return e.message; throw e; });
        if (falla) { fallas.push({ task_id: a.task_id, nombre: a.nombre, error: `${a.nombre}: ${falla}` }); continue; }
      }
      if (elige) { await db.prepare('DELETE FROM produccion_boceto WHERE task_id = ?').bind(a.task_id).run(); cambiados++; continue; }
    }
    if (elige === 'para_aprobar') await cambiarArchivo(db, ctx, x!.archivos[0].id, 'para_aprobar');
    if (elige && elige !== 'para_aprobar') await ponerMarca(db, ctx, a.task_id, x, elige as MarcaBoceto);
    else await db.prepare('DELETE FROM produccion_boceto WHERE task_id = ?').bind(a.task_id).run();
    cambiados++;
  }
  if (!cambiados && fallas.length) throw new HttpError(409, fallas[0].error);
  return { cambiados, fallas, pdvs: (await Promise.all(pdvs.slice(0, 60).map((p) => pdvVista(db, p)))).filter(Boolean) };
}

// Antes de cambiar el estado de un artículo (editarProduccion). `dice`: lo que contestó quien lo cambia; si ese artículo no lo
// necesita (ya está resuelto, en un lote), no se usa. Aprobar la impresión sin
// boceto pide decirlo; `libre` (Logística y el chofer, desde el Cronograma) no se frena.
export async function controlarBoceto(db: D1Database, fila: FilaDb, estado: string, dice: MarcaBoceto | undefined, opts: { libre?: boolean; bocetos?: Map<string, BocetoArticulo> }) {
  if (!preguntaBoceto(fila.estado, estado, null)) return null;
  const x = (opts.bocetos ?? await bocetosDePdvs(db, [fila.pdv_task])).get(fila.task_id);
  const pregunta = preguntaBoceto(fila.estado, estado, x?.boceto);
  if (pregunta === 'imprimir' && !dice && !opts.libre) {
    throw new HttpError(409, `${fila.nombre} ${x?.boceto === 'para_aprobar' ? 'tiene el boceto para aprobar' : x?.boceto === 'esperando_cliente' ? 'tiene el boceto esperando que lo apruebe el cliente' : 'no tiene un boceto aprobado'}. Para pasarlo a «${estado}», decí cómo está el boceto (\`boceto\`): aprobado, no_lleva o falta (pasarlo igual).`,
      { falta_boceto: true });
  }
  return { x, pregunta };
}
// Y después de cambiarlo: queda lo que se contestó. Sin respuesta, lo que salió de «boceto pendiente» y siguió queda «falta».
// Al revés, lo que vuelve a «boceto pendiente» ya no está aprobado ni «no lleva».
export async function anotarBoceto(db: D1Database, ctx: Ctx, taskId: string, estado: string, c: { x: BocetoArticulo | undefined; pregunta: 'imprimir' | 'avanza' | null } | null, dice: MarcaBoceto | undefined) {
  if (estado === ESPERA_BOCETO && !dice) await db.prepare("DELETE FROM produccion_boceto WHERE task_id = ? AND marca != 'falta'").bind(taskId).run();
  if (!c?.pregunta) return;
  if (dice && !choca(c.x, dice)) await ponerMarca(db, ctx, taskId, c.x, dice);
  else if (c.pregunta === 'avanza' && !c.x?.archivos.length && !c.x?.por) await guardar(db, taskId, 'falta', ctx.user.id).run();
}

// ---------- El aviso a la comercial ----------

// Producción pasó un boceto de un pedido a «para aprobar» porque está mal (desde la marca o desde el visor): a la comercial del
// pedido y su back office, para que carguen el corregido. Si lo vuelve a aprobar antes de que salga el mail (se tocó sin querer),
// el aviso se saca. `antes`: el boceto como estaba.
export async function avisarBocetoMal(db: D1Database, ctx: Ctx, antes: { id: number; record_id: number; estado: string; producto_nombre: string | null; nombre: string }, estado: string) {
  if (antes.estado === estado) return;
  const datos = json({ boceto: antes.id });
  if (estado === 'aprobado') {
    await db.prepare("DELETE FROM avisos WHERE kind = 'pdv_boceto_mal' AND record_id = ? AND datos = ? AND sent_at IS NULL").bind(antes.record_id, datos).run();
    return;
  }
  if (!puedeEditarProduccion(ctx.user)) return;
  const ped = await db.prepare("SELECT json_extract(props, '$.pdv_finnegans') AS npdv FROM records WHERE id = ? AND object_type = 'order' AND archived = 0").bind(antes.record_id).first<{ npdv: string | null }>();
  if (!ped) return;
  const { todos } = await comercialesYBackoffice(db, antes.record_id);
  const a = todos.filter((u) => u !== ctx.user.id);
  if (!a.length) return;
  const texto = [ped.npdv ? `PDV ${ped.npdv}` : null, `${ctx.user.name} vio que está mal el boceto de ${antes.producto_nombre || antes.nombre}. Hay que cargar el corregido`].filter(Boolean).join(' · ').slice(0, 300);
  await db.batch(a.map((u) => db.prepare("INSERT INTO avisos (user_id, kind, record_id, by_user, detalle, datos) VALUES (?, 'pdv_boceto_mal', ?, ?, ?, ?)").bind(u, antes.record_id, ctx.user.id, texto, datos)));
}

// Un producto que ya está en el impresor y del que Producción dijo que falta el boceto: a la comercial del pedido y su back
// office, en la campanita y, a quien tiene «Avisos por mail», por mail. Una vez por producto; los del mismo pedido van juntos.
// Solo cuenta lo que se marcó (nada de lo viejo sin dato), y con unos minutos de espera por si se corrige enseguida.
const ESPERA_MIN = 10;
export async function avisarFaltaBoceto(env: Env, opts: { ya?: boolean } = {}) {
  const db = env.DB;
  const corte = new Date(Date.now() - (opts.ya ? 0 : ESPERA_MIN * 60_000)).toISOString();
  const { results } = await db.prepare(`SELECT m.task_id, a.pdv_task, a.nombre, a.grupo_talle, p.npdv, p.cliente, COALESCE(a.record_id, p.record_id) AS record_id
    FROM produccion_boceto m JOIN produccion a ON a.task_id = m.task_id JOIN produccion p ON p.task_id = a.pdv_task
      JOIN records r ON r.id = COALESCE(a.record_id, p.record_id) AND r.archived = 0 AND r.object_type = 'order'
    WHERE m.marca = 'falta' AND m.avisado_at IS NULL AND m.at <= ? AND a.estado = ? ORDER BY m.at LIMIT 200`).bind(corte, EN_IMPRESOR)
    .all<{ task_id: string; pdv_task: string; nombre: string; grupo_talle: string | null; npdv: string | null; cliente: string | null; record_id: number }>();
  if (!results.length) return { pedidos: 0, avisos: 0 };
  const bocetos = await bocetosDePdvs(db, [...new Set(results.map((r) => r.pdv_task))]);
  const porPedido = new Map<number, typeof results>();
  for (const r of results) if (bocetos.get(r.task_id)?.boceto === 'falta') porPedido.set(r.record_id, [...(porPedido.get(r.record_id) ?? []), r]);
  let pedidos = 0, avisos = 0;
  for (const [recordId, xs] of porPedido) {
    const { todos } = await comercialesYBackoffice(db, recordId);
    if (!todos.length) continue;   // sin comercial todavía: sale cuando el pedido tenga
    const nombres = [...new Set(xs.map((x) => (x.grupo_talle ? nombreSinTalle(x.nombre) : x.nombre)))];
    const cuales = nombres.length > 3 ? `${nombres.slice(0, 3).join(', ')} y ${nombres.length - 3} más` : nombres.join(', ');
    const texto = [xs[0].npdv ? `PDV ${xs[0].npdv}` : null, xs[0].cliente, `ya está en el impresor y falta el boceto: ${cuales}`].filter(Boolean).join(' · ').slice(0, 300);
    await db.batch([
      ...todos.map((u) => db.prepare("INSERT INTO avisos (user_id, kind, record_id, detalle) VALUES (?, 'pdv_sin_boceto', ?, ?)").bind(u, recordId, texto)),
      db.prepare('UPDATE produccion_boceto SET avisado_at = ? WHERE task_id IN (SELECT value FROM json_each(?))').bind(now(), json(xs.map((x) => x.task_id))),
    ]);
    pedidos++; avisos += todos.length;
  }
  return { pedidos, avisos };
}
