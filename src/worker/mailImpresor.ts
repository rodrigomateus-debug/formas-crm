import { sinLogoDe } from './sinLogo';
import { miles, nombreParaImpresor, resumenArticulos } from './articuloCorto';
import { SEND_SCOPE } from './avisos';
import { fotosParaMail } from './avisosEntrega';
import { normArchivo } from './adjuntosAsignados';
import { equipoInterno } from './alcance';
import { canWrite } from './auth';
import { actualizarBoceto, bocetoDesdeAdjunto, bocetoPorId, copiarBoceto, subirBoceto } from './bocetos';
import { adjunto } from './conversacion';
import { hoyBsAs } from './cronograma';
import { bajarArchivo } from './drive';
import type { Ctx, Env, User } from './env';
import { HttpError, now } from './env';
import { bajarFotos, elegirFoto, revisarFotos, type FotoMail } from './fotosMail';
import { esGenerico } from './genericos';
import { estadoArchivo } from './bocetoRegla';
import { serviceToken } from './google';
import { elegirLogo, empresaDe, EXTENSIONES, subirLogo } from './logos';
import { esPruebaDeMail, fotosConPropias, mailDeEmpresaSql, puedeEditarProduccion, type FilaDb } from './produccion';
import { otrasFotos } from './productos';
import { SIN_DESGLOSAR_SQL } from './kits';
import { compararTalles, nombreSinTalle, talleCanonico } from './talles';

// El mail al impresor (lo que hacía el bot de ClickUp para Ceci y Sole). Desde un artículo, junta los del mismo PDV que van a
// ese impresor y arma el mail con el texto que pidió Producción el 23/12/2026, sin firma ni frases extra; abajo, la lista de
// productos con su foto. Sale desde la casilla de quien lo manda cuando toca «Enviar» (un link de Gmail no lleva fotos ni
// adjuntos). Producción y administradores.
// Cada producto va con su boceto y su logo adjuntos (Ro, 23/12/2026). Si le falta alguno, la ventana pregunta si va con o sin:
// «con» deja subirlo o elegirlo entre los archivos del pedido y lo deja cargado en ese producto (asociarArchivo), aunque
// después el mail no salga.
// Nunca sale con un hueco: si falta la fecha de retiro, una cantidad o qué producto es, dice qué falta (`faltan`) y no se manda.

export const MAX_ARCHIVOS = 17 * 1024 * 1024;   // Gmail acepta 25 MB por mail, con los adjuntos ya pasados a texto (un tercio más)
export const MAIL_OK = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;
const NO_VAN = ['listo para entergar', 'listo para entregar', 'parcial entregado'];   // ya volvieron: van solo si se lo pide desde ellos
const norm = (s: string | null | undefined) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const fecha = (d: string) => d.slice(0, 10).split('-').reverse().join('/');   // DD/MM/AAAA: en la base ya es el día de Buenos Aires
const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));

// `archivos`: qué boceto y qué logo son los suyos, cuando no son los mismos para todos.
export interface ProductoMail { tarea: string; nombre: string; cantidad: number | null; talles: string | null; foto: string | null; archivos?: string }
type Slot = 'boceto' | 'logo';
// `drive`: el archivo de Drive. El mismo boceto o logo en varios productos se adjunta una sola vez.
export interface ArchivoMail { id: string; nombre: string; size: number | null; detalle: string; url: string; drive: string | null; interno?: true; sin_aprobar?: true }
// Lo que tiene cargado cada producto. `boceto`: el que va si no se elige otro (el último que se eligió
// para el mail o, si no hay, el último cargado, como en bocetoRegla.ts). `masNuevo`: uno que se cargó después de elegirlo.
interface Cargado { boceto: ArchivoMail | null; bocetos: ArchivoMail[]; logo: ArchivoMail | null; clave: string; masNuevo: ArchivoMail | null }
interface Item { tareas: string[]; nombre: string; cantidad: number | null; talles: string | null; egreso: string | null; retiro: string | null; codigo: string | null }

// Los talles de una prenda, con las mismas fechas: un solo producto, con sus talles («S 11, M 23, L 16»).
function juntarTalles(arts: FilaDb[], proveedores: string[]): Item[] {
  const grupos = new Map<string, FilaDb[]>();
  for (const a of arts) {
    const k = [a.grupo_talle || a.task_id, a.egreso_impresor, a.retiro_impresor ?? a.ingreso_impresor].join('|');
    grupos.set(k, [...(grupos.get(k) ?? []), a]);
  }
  return [...grupos.values()].map((xs) => {
    const conTalle = xs.filter((x) => x.talle).sort((a, b) => compararTalles(talleCanonico(a.talle), talleCanonico(b.talle)));
    return { tareas: xs.map((x) => x.task_id), codigo: xs[0].codigo,
      nombre: nombreParaImpresor(conTalle.length ? nombreSinTalle(xs[0].nombre) : xs[0].nombre, proveedores),
      cantidad: xs.some((x) => !x.cantidad) ? null : xs.reduce((n, x) => n + x.cantidad!, 0),
      talles: conTalle.length > 1 ? conTalle.map((x) => `${x.talle} ${x.cantidad == null ? '?' : miles(x.cantidad)}`).join(', ') : conTalle.length ? `Talle ${conTalle[0].talle}` : null,
      // El impresor lo tiene listo para el día en que se lo retira o, si lo trae él, para el día en que lo trae.
      egreso: xs[0].egreso_impresor, retiro: xs[0].retiro_impresor ?? xs[0].ingreso_impresor };
  });
}

// El texto: el pedido, tal cual. Sin egreso (el proveedor se lo deja directo) no dice cuándo se lo enviamos. Con fechas
// distintas, un renglón por fecha que dice de qué productos es.
export function textoMail(items: Item[]) {
  const prods = (xs: Item[]) => resumenArticulos(xs.map((x) => ({ nombre: x.nombre, cantidad: x.cantidad! })));
  const cuando = (x: Item, inicio: boolean) => (x.egreso ? `${inicio ? 'Se' : 'se'} los enviamos el ${fecha(x.egreso)} y los` : inicio ? 'Los' : 'los') + ` necesitamos listos para el ${fecha(x.retiro!)}, por favor.`;
  const fechas = new Map<string, Item[]>();
  for (const x of items) { const k = `${x.egreso}|${x.retiro}`; fechas.set(k, [...(fechas.get(k) ?? []), x]); }
  const comparto = `Comparto logo y bocetos para aplicación en ${prods(items).join(', ')}.`;
  if (fechas.size === 1) return `Hola!\n\n${comparto} ${cuando(items[0], true)}\n\nMuchas gracias!`;
  // Si el mismo tipo de producto está en dos fechas («5.000 Bolígrafos» y «5.000 Bolígrafos»), va con el nombre completo.
  const grupos = [...fechas.values()], tipos = grupos.map((xs) => prods(xs).map((t) => t.replace(/^[\d.]+ /, '')));
  const repetido = tipos.some((ts, i) => ts.some((t) => tipos.some((o, j) => j !== i && o.includes(t))));
  const de = (xs: Item[]) => (repetido ? xs.map((x) => `${miles(x.cantidad!)} ${x.nombre}`) : prods(xs)).join(', ');
  return `Hola!\n\n${comparto}\n\n${grupos.map((xs) => `${de(xs)}: ${cuando(xs[0], false)}`).join('\n')}\n\nMuchas gracias!`;
}

// El texto dice qué se adjunta: si algo va sin logo o sin boceto en todos los productos, no lo nombra.
export const FRASES = { ambos: 'Comparto logo y bocetos para aplicación en', logo: 'Comparto logo para aplicación en', boceto: 'Comparto bocetos para aplicación en', nada: 'Les encargamos la aplicación en' };
const conFrase = (cuerpo: string, logo: boolean, boceto: boolean) => cuerpo.replace(FRASES.ambos, FRASES[logo && boceto ? 'ambos' : logo ? 'logo' : boceto ? 'boceto' : 'nada']);

const renglon = (p: Pick<ProductoMail, 'nombre' | 'cantidad' | 'talles'>) => ({ nombre: p.nombre, cuanto: `${p.cantidad == null ? '' : `${miles(p.cantidad)} ${p.cantidad === 1 ? 'unidad' : 'unidades'}`}${p.talles ? ` · ${p.talles}` : ''}` });
export const listaTexto = (ps: ProductoMail[]) => ps.map((p) => { const r = renglon(p); return `- ${r.nombre}: ${r.cuanto}${p.archivos ? `\n  ${p.archivos}` : ''}`; }).join('\n');
export function htmlMail(cuerpo: string, ps: ProductoMail[], fotos: Map<string, string>) {
  const url = (p: ProductoMail) => (p.foto ? fotos.get(p.foto) : undefined);
  const conFoto = ps.some(url);
  const filas = ps.map((p) => {
    const u = url(p), r = renglon(p);
    return `<tr>${conFoto ? `<td width="96" style="width:96px;padding:0 16px 14px 0;vertical-align:middle">${u ? `<img src="${esc(u)}" width="96" alt="${esc(p.nombre)}" style="display:block;width:96px;height:auto;border:0">` : ''}</td>` : ''}`
      + `<td style="padding:0 0 ${conFoto ? 14 : 8}px;vertical-align:middle">${esc(r.nombre)}<br><span style="color:#5b5f7a">${esc(r.cuanto)}${p.archivos ? `<br>${esc(p.archivos)}` : ''}</span></td></tr>`;
  }).join('');
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:21px"><div>${esc(cuerpo).replace(/\n/g, '<br>')}</div>`
    + `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;margin-top:24px;font-size:14px;line-height:21px">${filas}</table></div>`;
}

// ---------- Armarlo ----------

async function leerPedido(env: Env, user: User, artTask: string) {
  if (!puedeEditarProduccion(user)) throw new HttpError(403, 'El mail al impresor lo arman las usuarias con perfil Producción y los administradores.');
  const db = env.DB;
  const art = await db.prepare('SELECT * FROM produccion WHERE task_id = ? AND es_pdv = 0').bind(artTask).first<FilaDb>();
  if (!art) throw new HttpError(404, 'No está ese artículo.');
  if (!art.impresor) throw new HttpError(400, 'Ese artículo todavía no tiene impresor.');
  if (await db.prepare('SELECT 1 FROM produccion WHERE kit_task = ?').bind(artTask).first()) throw new HttpError(400, `${art.nombre} está desglosado: el mail al impresor sale desde cada pieza.`);
  const pdv = await db.prepare('SELECT * FROM produccion WHERE task_id = ?').bind(art.pdv_task).first<FilaDb>();
  // Para quién: el «Mail para Producción» de la empresa del impresor y, si no tiene, su contacto o su mail (produccion.ts).
  const imp = await db.prepare(`SELECT o.nombre, o.company_id, CASE WHEN e.id IS NULL THEN NULL ELSE ${mailDeEmpresaSql('e')} END AS email
    FROM produccion_opciones o LEFT JOIN records e ON e.id = o.company_id AND e.archived = 0 WHERE o.campo = 'impresor' AND o.option_id = ?`).bind(art.impresor).first<{ nombre: string; company_id: number | null; email: string | null }>();
  // Un subartículo (pieza de un kit) tiene su propio mail (Rodrigo 17/12/2026: «lo dividen justamente para manejarlos por
  // separado»): solo él. Desde un artículo, los del PDV que van a ese impresor, sin los subartículos (cada uno tiene el suyo).
  const esSub = !!art.kit_task && !!await db.prepare('SELECT 1 FROM produccion WHERE task_id = ?').bind(art.kit_task).first();
  const todos = esSub ? [art] : (await db.prepare(`SELECT * FROM produccion WHERE pdv_task = ? AND es_pdv = 0 AND impresor = ? AND estado NOT IN ('entregados', 'anulado', 'anulada', 'cancelado')
      AND (kit_task IS NULL OR kit_task NOT IN (SELECT task_id FROM produccion WHERE pdv_task = ?1)) AND ${SIN_DESGLOSAR_SQL('produccion')} ORDER BY orden`).bind(art.pdv_task, art.impresor).all<FilaDb>()).results;
  const arts = todos.filter((a) => a.task_id === artTask || !NO_VAN.includes(a.estado));
  const proveedores = (await db.prepare("SELECT nombre FROM produccion_opciones WHERE campo = 'proveedor'").all<{ nombre: string }>()).results.map((r) => r.nombre);
  return { art, pdv, imp, arts, items: juntarTalles(arts, proveedores), recordId: art.record_id ?? pdv?.record_id ?? null };
}

// El boceto y el logo de cada producto y, para los que no tienen o quieren otro, de dónde elegir: los bocetos del pedido, los
// logos de la empresa y los archivos de la conversación del pedido (cualquiera que pueda serlo, primero los que lo dicen en el nombre).
async function archivosDe(db: D1Database, user: User, items: Item[], arts: FilaDb[], recordId: number | null) {
  const opciones: Record<Slot, ArchivoMail[]> = { boceto: [], logo: [] };
  const vacio = (x: Item): Cargado => ({ boceto: null, bocetos: [], logo: null, clave: x.codigo ?? x.nombre, masNuevo: null });
  if (!recordId) return { cargado: items.map(vacio), opciones };
  const empresa = await empresaDe(db, { id: recordId, object_type: 'order' });
  type B = { id: number; producto: string | null; producto_nombre: string | null; nombre: string; size: number | null; estado: string; cliente: string | null; drive_id: string; created_at: string; elegido_at: string | null };
  type L = { id: number; nombre: string; size: number | null; etiqueta: string | null; drive_id: string; producto: string | null };
  type R = { clickup_task: string | null; code: string | null; grupo_talle: string | null };
  type A = { id: number; nombre: string; mime: string; size: number | null; drive_id: string | null; interno: number };
  const [bocs, elegidos, delCliente, renglones, conv] = await db.batch([
    db.prepare('SELECT id, producto, producto_nombre, nombre, size, estado, cliente, drive_id, created_at, elegido_at FROM bocetos WHERE record_id = ? AND archived = 0 ORDER BY id DESC').bind(recordId),
    db.prepare('SELECT l.id, l.nombre, l.size, l.etiqueta, l.drive_id, pl.producto FROM producto_logos pl JOIN logos l ON l.id = pl.logo_id AND l.archived = 0 WHERE pl.record_id = ? ORDER BY pl.updated_at DESC').bind(recordId),
    db.prepare('SELECT id, nombre, size, etiqueta, drive_id, NULL AS producto FROM logos WHERE company_id = ? AND archived = 0 ORDER BY principal DESC, created_at DESC LIMIT 40').bind(empresa ?? 0),
    db.prepare('SELECT clickup_task, code, grupo_talle FROM line_items WHERE record_id = ? ORDER BY position').bind(recordId),
    db.prepare(`SELECT a.id, a.nombre, a.mime, a.size, a.drive_id, m.interno FROM mensaje_adjuntos a JOIN mensajes m ON m.id = a.mensaje_id WHERE a.record_id = ? AND m.borrado_at IS NULL
      AND (m.interno = 0 OR ?) ORDER BY a.id DESC LIMIT 80`).bind(recordId, equipoInterno(user) ? 1 : 0),
  ]) as unknown as [{ results: B[] }, { results: L[] }, { results: L[] }, { results: R[] }, { results: A[] }];
  const boceto = (b: B): ArchivoMail => ({ id: `boceto:${b.id}`, nombre: b.nombre, size: b.size, drive: b.drive_id, url: `/api/bocetos/${b.id}/archivo`,
    detalle: `Boceto${b.producto_nombre ? ` de ${b.producto_nombre}` : ''}${estadoArchivo(b) === 'aprobado' ? '' : b.estado === 'aprobado' ? ', esperando al cliente' : ', sin aprobar'}`, ...(estadoArchivo(b) === 'aprobado' ? {} : { sin_aprobar: true as const }) });
  // Cuándo se eligió ese boceto para el mail. Vacío: nadie lo eligió. Que esté aprobado no lo decide: todos arrancan aprobados.
  const iso = (x: string | null) => (x ?? '').replace(' ', 'T'), decidido = (b: B) => iso(b.elegido_at);
  const logo = (l: L): ArchivoMail => ({ id: `logo:${l.id}`, nombre: l.nombre, size: l.size, drive: l.drive_id, url: `/api/logos/${l.id}/archivo`, detalle: `Logo${l.etiqueta ? ` ${l.etiqueta}` : ''} de la empresa` });
  const delPedido = new Set(renglones.results.map((x) => x.code));
  const cargado = items.map((x): Cargado => {
    const suyos = arts.filter((a) => x.tareas.includes(a.task_id));
    const r = renglones.results.find((y) => y.clickup_task && x.tareas.includes(y.clickup_task));
    // Los códigos del producto: el suyo y, en una prenda, los de todos sus talles (se carga para el producto entero).
    const cods = new Set([...suyos.map((a) => a.codigo), r?.code, ...(r?.grupo_talle ? renglones.results.filter((y) => y.grupo_talle === r.grupo_talle).map((y) => y.code) : [])].filter((c): c is string => !!c));
    const nombres = [...new Set(suyos.flatMap((a) => [a.nombre, nombreSinTalle(a.nombre)]))];
    // Dos productos sin ficha pueden tener el mismo SKU genérico: ahí el código no dice cuál es y manda el nombre.
    const ambiguo = [...cods].some((c) => esGenerico(c) && renglones.results.filter((y) => y.code === c && y.grupo_talle == null).length > 1);
    const porNombre = (b: B) => !!b.producto_nombre && nombres.some((n) => norm(n).startsWith(norm(b.producto_nombre)));
    const mios = bocs.results.filter((b) => (b.producto && cods.has(b.producto) ? !ambiguo || porNombre(b)
      : (b.producto && nombres.includes(b.producto)) || (!(b.producto && delPedido.has(b.producto)) && porNombre(b))));
    const va = mios.reduce<B | undefined>((x, b) => (!x || decidido(b) > decidido(x) ? b : x), undefined);
    // Al elegirlo en el mail se vieron los que había: avisa solo si después se cargó otro.
    const nuevo = va && decidido(va) ? mios.find((b) => b.id > va.id && b.drive_id !== va.drive_id && iso(b.created_at) > decidido(va)) : undefined;
    const l = elegidos.results.find((e) => nombres.includes(e.producto!)) ?? (ambiguo ? undefined : elegidos.results.find((e) => cods.has(e.producto!)));
    // Dónde se guarda lo que se elija: donde ya estaba el logo o, si no, el código del primer talle, como la ficha del pedido.
    const primero = renglones.results.find((y) => y.code && cods.has(y.code))?.code ?? x.codigo;
    return { bocetos: mios.map(boceto), boceto: va ? boceto(va) : null, logo: l ? { ...logo(l), detalle: `Logo${l.etiqueta ? ` ${l.etiqueta}` : ''}` } : null,
      clave: l?.producto ?? (ambiguo || !primero ? nombres[0] : primero), masNuevo: nuevo ? boceto(nuevo) : null };
  });
  // Un archivo de la conversación ya cargado como boceto o logo es ese mismo: no se ofrece dos veces.
  const sumar = (s: Slot, x: ArchivoMail) => { if (!opciones[s].some((y) => normArchivo(y.nombre) === normArchivo(x.nombre) && y.size === x.size)) opciones[s].push(x); };
  for (const l of delCliente.results) sumar('logo', logo(l));
  for (const b of bocs.results) sumar('boceto', boceto(b));
  const ext = (n: string) => (n.match(/\.([a-z0-9]+)$/i)?.[1] ?? '').toLowerCase().replace('jpeg', 'jpg').replace('tiff', 'tif');
  for (const s of ['boceto', 'logo'] as const) {
    const sirve = conv.results.filter((a) => (s === 'logo' ? EXTENSIONES.includes(ext(a.nombre)) : /^(application\/pdf|image\/(jpeg|png|webp|gif|heic))$/.test(a.mime)));
    // Primero los que lo dicen en el nombre; un «boceto…» no es el logo; al final, los del chat interno.
    const lugar = (a: A) => (a.interno ? 4 : 0) + (s === 'logo' && normArchivo(a.nombre).includes('boceto') ? 2 : 0) + (normArchivo(a.nombre).includes(s) ? 0 : 1);
    for (const a of [...sirve].sort((x, y) => lugar(x) - lugar(y))) sumar(s, { id: `conversacion:${a.id}`, nombre: a.nombre, size: a.size, drive: a.drive_id,
      detalle: a.interno ? 'Del chat interno del pedido' : 'De la conversación del pedido', url: `/api/mensaje-adjuntos/${a.id}`, ...(a.interno ? { interno: true as const } : {}) });
  }
  return { cargado, opciones };
}

async function armar(env: Env, user: User, artTask: string) {
  const db = env.DB;
  const { art, pdv, imp, arts, items, recordId } = await leerPedido(env, user, artTask);
  const [fotos, otras, { cargado, opciones }, previos] = await Promise.all([
    fotosConPropias(db, arts.map((a) => ({ ...a, record_id: recordId }))), otrasFotos(db, arts.map((a) => a.task_id)), archivosDe(db, user, items, arts, recordId),
    db.prepare(`SELECT m.tareas, m.para, m.estado, m.at, u.name AS quien FROM produccion_mails m LEFT JOIN users u ON u.id = m.user_id
      WHERE m.pdv_task = ? AND m.impresor = ? ORDER BY m.at DESC LIMIT 10`).bind(art.pdv_task, art.impresor).all<{ tareas: string; para: string; estado: string; at: string; quien: string | null }>(),
  ]);
  // La foto que ya no anda se cambia por otra del mismo producto: la ventana muestra la que va a llegar.
  const candidatas = items.map((x) => [...new Set([...x.tareas.map((t) => fotos.get(t)), ...x.tareas.flatMap((t) => otras.get(t) ?? [])])].filter((u): u is string => !!u));
  const como = await revisarFotos(candidatas.flat());
  const productos: ProductoMail[] = items.map((x, i) => ({ tarea: x.tareas[0], nombre: x.nombre, cantidad: x.cantidad, talles: x.talles, foto: elegirFoto(candidatas[i], como) }));
  // Lo que falta para que el mail no salga con un hueco ni con una fecha que no es.
  const faltan: string[] = [], avisos: string[] = [], hoy = hoyBsAs();
  if (!pdv?.npdv) faltan.push('El PDV no tiene número.');
  for (const x of items) {
    if (/\bGENERICO\b/i.test(x.nombre) && (!x.codigo || esGenerico(x.codigo))) faltan.push(`«${x.nombre}» todavía tiene el nombre genérico de Finnegans: poné qué producto es con el lápiz.`);
    if (!x.cantidad) faltan.push(`Falta la cantidad de ${x.nombre}.`);
    if (!x.retiro) faltan.push(`Falta la fecha de retiro del impresor de ${x.nombre}.`);
    else if (x.egreso && x.retiro < x.egreso) faltan.push(`${x.nombre}: el retiro (${fecha(x.retiro)}) es anterior al egreso (${fecha(x.egreso)}).`);
    else if (x.retiro < hoy) avisos.push(`La fecha de retiro de ${x.nombre} ya pasó (${fecha(x.retiro)}).`);
    if (x.retiro && !x.egreso) avisos.push(`${x.nombre} no tiene fecha de egreso: el mail no dice cuándo se lo enviamos.`);
  }
  const { tareas: lisos } = await sinLogoDe(db, [recordId]);
  for (const x of items) if (x.tareas.some((t) => lisos.has(t))) avisos.push(`${x.nombre} está marcado «Va sin logo»: fijate si tiene que ir al impresor.`);
  const rotas = productos.filter((p, i) => !p.foto && candidatas[i].length).map((p) => p.nombre);
  if (rotas.length) avisos.push(`${rotas.length === 1 ? 'La foto guardada' : 'Las fotos guardadas'} de ${rotas.join(', ')} ya no ${rotas.length === 1 ? 'anda: va' : 'andan: van'} sin foto.`);
  // Las fechas que faltan o están al revés: la ventana deja cargarlas ahí mismo.
  const fechas = items.filter((x) => !x.retiro || (x.egreso && x.retiro < x.egreso)).map((x) => ({ tareas: x.tareas, nombre: x.nombre, egreso: x.egreso, retiro: x.retiro }));
  const mias = new Set(arts.map((a) => a.task_id));
  const listo = !faltan.length;
  const asunto = listo ? `PDV - ${pdv!.npdv}- ${resumenArticulos(items.map((x) => ({ nombre: x.nombre, cantidad: x.cantidad! }))).join(', ')}` : null;
  return { art, recordId, impresor: imp?.nombre ?? null, para: imp?.email ?? null, asunto, cuerpo: listo ? textoMail(items) : null, productos, articulos: arts.length, tareas: [...mias],
    faltan, fechas, avisos, cargado, opciones,
    enviados: previos.results.filter((p) => !esPruebaDeMail(p.para) && (JSON.parse(p.tareas) as string[]).some((t) => mias.has(t))).map((p) => ({ at: p.at, para: p.para, quien: p.quien, confirmado: p.estado === 'enviado' })) };
}

// Lo que ve la ventana y el conector. El link de Gmail queda como otra forma de mandarlo: abre el mail sin fotos ni adjuntos.
export async function borradorImpresor(env: Env, user: User, artTask: string) {
  const { art: _a, recordId, tareas: _t, cargado, ...m } = await armar(env, user, artTask);
  const q = m.asunto ? new URLSearchParams({ view: 'cm', fs: '1', su: m.asunto, body: `${m.cuerpo}\n\n${listaTexto(m.productos)}`, ...(m.para ? { to: m.para } : {}) }) : null;
  return { ...m, record_id: recordId, frases: FRASES,
    productos: m.productos.map((p, i) => ({ ...p, boceto: cargado[i].boceto, bocetos: cargado[i].bocetos, logo: cargado[i].logo, mas_nuevo: cargado[i].masNuevo })), desde: user.email, max_archivos: MAX_ARCHIVOS, gmail_url: q ? `https://mail.google.com/mail/?${q}` : null };
}

// ---------- Cargar el boceto o el logo que falta (o cambiarlo) ----------

// `id`: uno de `opciones`; o `archivo`, subido. Queda en cada producto de `tareas`, igual que con «Cargar en un producto»: el
// boceto, aprobado como todos, y el logo guardado en la empresa y elegido. No manda nada: si después el mail falla, ya quedó cargado.
export async function asociarArchivo(env: Env, ctx: Ctx, artTask: string, b: { como?: unknown; tareas?: unknown; id?: unknown; archivo?: File | null; curvas?: string | null }) {
  canWrite(ctx);
  const db = env.DB, m = await armar(env, ctx.user, artTask);
  const como = b.como === 'boceto' || b.como === 'logo' ? b.como : null;
  if (!como) throw new HttpError(400, 'Decí si es boceto o logo.');
  const tareas = Array.isArray(b.tareas) ? b.tareas.map(String) : [];
  const destinos = m.productos.flatMap((p, i) => (tareas.includes(p.tarea) ? [{ tarea: p.tarea, nombre: p.nombre, ...m.cargado[i] }] : []));
  if (!destinos.length || destinos.length !== new Set(tareas).size) throw new HttpError(400, 'Ese producto ya no va en este mail. Volvé a abrirlo.');
  const rec = m.recordId ? await db.prepare("SELECT id, object_type, name, props FROM records WHERE id = ? AND object_type = 'order' AND archived = 0").bind(m.recordId).first<{ id: number; object_type: string; name: string; props: string }>() : null;
  if (!rec) throw new HttpError(400, 'Ese PDV no tiene su pedido en el Hub: no hay dónde cargar el archivo.');
  // También los bocetos de cada producto: `opciones` muestra una sola vez el que está en varios.
  const op = b.archivo ? null : [...m.opciones[como], ...(como === 'boceto' ? m.cargado.flatMap((x) => x.bocetos) : [])].find((x) => x.id === String(b.id ?? ''));
  if (!b.archivo && !op) throw new HttpError(400, 'Ese archivo ya no está en el pedido. Volvé a abrir el mail.');
  const [de, n] = op ? [op.id.split(':')[0], Number(op.id.split(':')[1])] : ['', 0];
  const archivo = async () => {
    if (b.archivo) return b.archivo;
    const a = await adjunto(env, ctx, n);
    return new File([await new Response(a.bytes).arrayBuffer()], a.nombre, { type: a.mime });
  };
  if (como === 'logo') {
    let id = n;
    if (de !== 'logo') {
      const empresa = await empresaDe(db, rec);
      if (!empresa) throw new HttpError(400, 'El pedido no tiene empresa: asociale una para guardar el logo.');
      id = (await subirLogo(env, ctx, empresa, await archivo(), { curvas: b.curvas, recordId: rec.id })).id;
    }
    for (const d of destinos) await elegirLogo(db, ctx, rec, d.clave, id, d.nombre);
    return { elegidos: Object.fromEntries(destinos.map((d) => [d.tarea, `logo:${id}`])) };
  }
  const elegidos: Record<string, string> = {};
  let base = de === 'boceto' ? await bocetoPorId(db, n) : null;
  // Queda anotado que es el elegido: es el que va la próxima vez, aunque haya otro aprobado antes.
  const elegido = async (id: string) => { await db.prepare('UPDATE bocetos SET elegido_at = ? WHERE id = ?').bind(new Date().toISOString(), Number(id.split(':')[1])).run(); };
  for (const d of destinos) {
    // El que ya es de este producto se usa; el general del pedido pasa a ser suyo; el de otro producto se suma también acá.
    const ya = base && d.bocetos.find((x) => x.id === `boceto:${base!.id}` || x.drive === base!.drive_id);
    if (ya) { elegidos[d.tarea] = ya.id; await elegido(ya.id); continue; }
    const producto = d.clave, producto_nombre = d.nombre;
    const nuevo: { id: number } = !base ? (op?.drive ? await bocetoDesdeAdjunto(db, ctx, rec, { adjunto_id: n, producto, producto_nombre }) : await subirBoceto(env, ctx, rec, await archivo(), { producto, producto_nombre }))
      : !base.producto && !base.producto_nombre ? await actualizarBoceto(db, base.id, { producto, producto_nombre }) : await copiarBoceto(db, ctx, base, rec.id, producto, producto_nombre, base.estado);
    elegidos[d.tarea] = `boceto:${nuevo.id}`;
    await elegido(elegidos[d.tarea]);
    base = await bocetoPorId(db, nuevo.id);
  }
  return { elegidos };
}

// ---------- Mandarlo ----------

function b64(bytes: Uint8Array) {
  const out: string[] = [], N = 57 * 512;   // 57 bytes por renglón de 76 letras
  for (let i = 0; i < bytes.length; i += N) out.push(btoa(String.fromCharCode(...bytes.subarray(i, i + N))).replace(/.{76}/g, '$&\r\n'));
  return out.join('').replace(/([^\n])$/, '$1\r\n');
}
const texto64 = (s: string) => b64(new TextEncoder().encode(s));
export interface Archivo { nombre: string; mime: string; bytes: Uint8Array }
export function mimeConAdjuntos(m: { desde: string; nombre: string; para: string | string[]; cc?: string[]; asunto: string; texto: string; html: string; message_id?: string; responde_a?: string; fotos?: FotoMail[] }, archivos: Archivo[]) {
  const id = crypto.randomUUID().replace(/-/g, ''), mixto = `mix${id}`, alt = `alt${id}`, rel = `rel${id}`;
  const enc = (s: string) => `=?UTF-8?B?${texto64(s).replace(/\r\n/g, '')}?=`;
  const gente = (xs: string | string[]) => [xs].flat().map((x) => `<${x}>`).join(', ');
  const parte = (tipo: string, s: string, de = alt) => [`--${de}\r\nContent-Type: ${tipo}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n`, texto64(s), '\r\n'];
  return new Blob([
    `From: ${enc(m.nombre)} <${m.desde}>\r\nTo: ${gente(m.para)}\r\n${m.cc?.length ? `Cc: ${gente(m.cc)}\r\n` : ''}${m.message_id ? `Message-ID: ${m.message_id}\r\n` : ''}${m.responde_a ? `In-Reply-To: ${m.responde_a}\r\nReferences: ${m.responde_a}\r\n` : ''}Subject: ${enc(m.asunto)}\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="${mixto}"\r\n\r\n`,
    `--${mixto}\r\nContent-Type: multipart/alternative; boundary="${alt}"\r\n\r\n`, ...parte('text/plain', m.texto),
    // Las fotos van adentro, atadas al HTML por su Content-ID.
    ...(m.fotos?.length ? [`--${alt}\r\nContent-Type: multipart/related; boundary="${rel}"\r\n\r\n`, ...parte('text/html', m.html, rel),
      ...m.fotos.flatMap((f) => [`--${rel}\r\nContent-Type: ${f.mime}\r\nContent-Transfer-Encoding: base64\r\nContent-ID: <${f.cid}>\r\nContent-Disposition: inline\r\n\r\n`, b64(f.bytes)]), `--${rel}--\r\n`]
      : parte('text/html', m.html)), `--${alt}--\r\n`,
    ...archivos.flatMap((a) => {
      const mime = /^[\w.+-]+\/[\w.+-]+$/.test(a.mime) ? a.mime : 'application/octet-stream';
      const simple = a.nombre.normalize('NFD').replace(/[^\x20-\x7e]/g, '').replace(/["\\]/g, '') || 'archivo';
      const completo = encodeURIComponent(a.nombre).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
      return [`--${mixto}\r\nContent-Type: ${mime}\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment; filename="${simple}"; filename*=UTF-8''${completo}\r\n\r\n`, b64(a.bytes)];
    }),
    `--${mixto}--\r\n`,
  ], { type: 'message/rfc822' });
}

async function bajar(env: Env, x: ArchivoMail): Promise<Archivo> {
  const [de, id] = x.id.split(':');
  try {
    const f = await env.DB.prepare(`SELECT mime, drive_id FROM ${de === 'logo' ? 'logos' : 'bocetos'} WHERE id = ?`).bind(Number(id)).first<{ mime: string | null; drive_id: string }>();
    return { nombre: x.nombre, mime: f!.mime ?? '', bytes: new Uint8Array(await (await bajarArchivo(env, f!.drive_id)).arrayBuffer()) };
  } catch (e) {
    console.error('mail al impresor', x.id, (e as Error).message);
    throw new HttpError(502, `No se pudo bajar «${x.nombre}», así que el mail no salió. Probá de nuevo o mandalo sin ese archivo.`);
  }
}

// `adjuntos`, por producto (su `tarea`): qué boceto y qué logo van; null = va sin. Lo que no se dice es lo que tiene cargado, y si
// no tiene, no sale: hay que elegirlo o confirmar que va sin (`sin_lo_que_falta`: todos).
export interface EnvioImpresor { para?: unknown; asunto?: unknown; cuerpo?: unknown; adjuntos?: unknown; sin_lo_que_falta?: unknown; clave?: unknown }
export async function mandarMailImpresor(env: Env, ctx: Ctx, artTask: string, b: EnvioImpresor) {
  const m = await armar(env, ctx.user, artTask);
  if (m.faltan.length) throw new HttpError(400, m.faltan.join(' '));
  const para = String(b.para ?? m.para ?? '').trim().toLowerCase();
  if (!MAIL_OK.test(para)) throw new HttpError(400, 'Poné el mail del impresor.');
  const pedidos = (b.adjuntos && typeof b.adjuntos === 'object' ? b.adjuntos : {}) as Record<string, Partial<Record<Slot, unknown>> | undefined>;
  const suyos = m.productos.map(() => ({}) as Partial<Record<Slot, ArchivoMail>>);
  const elegidos: ArchivoMail[] = [], sin: string[] = [], hay = { boceto: false, logo: false };
  if (Object.keys(pedidos).some((t) => !m.productos.some((p) => p.tarea === t))) throw new HttpError(409, 'Los productos de este mail cambiaron. Volvé a abrirlo.');
  m.productos.forEach((p, i) => {
    for (const s of ['boceto', 'logo'] as const) {
      const c = m.cargado[i], v = pedidos[p.tarea]?.[s];
      if (v === null) continue;
      const x = v === undefined ? c[s] : (s === 'boceto' ? c.bocetos : c.logo ? [c.logo] : []).find((y) => y.id === v);
      if (!x && v !== undefined) throw new HttpError(409, `El ${s} de ${p.nombre} cambió. Volvé a abrir el mail.`);
      if (!x) { if (b.sin_lo_que_falta !== true) sin.push(`${s} de ${p.nombre}`); continue; }
      hay[s] = true;
      suyos[i][s] = x;
      if (!elegidos.some((y) => y.id === x.id || y.drive === x.drive)) elegidos.push(x);
    }
  });
  if (sin.length) throw new HttpError(400, `Falta el ${sin.join(', el ')}: cargalo o confirmá que va sin.`);
  const asunto = String(b.asunto ?? m.asunto).replace(/\s+/g, ' ').trim(), cuerpo = String(b.cuerpo ?? conFrase(m.cuerpo!, hay.logo, hay.boceto)).replace(/\r\n/g, '\n').trim();
  if (!asunto || !cuerpo) throw new HttpError(400, 'El mail no puede ir sin asunto o sin texto.');
  if (!env.GOOGLE_SA_JSON) throw new HttpError(409, 'El Hub no tiene conectado Gmail.');
  const pesado = () => new HttpError(400, `Los archivos pesan más de ${MAX_ARCHIVOS / 1024 / 1024} MB, lo que acepta Gmail. Mandá alguno por otro lado.`);
  if (elegidos.reduce((n, x) => n + (x.size ?? 0), 0) > MAX_ARCHIVOS) throw pesado();
  const db = env.DB;
  const clave = /^[\w-]{8,64}$/.test(String(b.clave ?? '')) ? String(b.clave) : crypto.randomUUID();
  const archivos: Archivo[] = [];
  let peso = 0;
  for (const x of elegidos) { const a = await bajar(env, x); peso += a.bytes.length; if (peso > MAX_ARCHIVOS) throw pesado(); archivos.push(a); }
  // Con bocetos o logos distintos (o alguno sin), la lista dice cuál es de cada producto: el impresor no tiene que adivinar.
  const distintos = (['boceto', 'logo'] as const).some((s) => new Set(suyos.map((x) => x[s]?.drive ?? x[s]?.id)).size > 1);
  const productos: ProductoMail[] = m.productos.map((p, i) => ({ ...p, ...(distintos ? { archivos: `Boceto: ${suyos[i].boceto?.nombre ?? 'no lleva'} · Logo: ${suyos[i].logo?.nombre ?? 'no lleva'}` } : {}) }));
  // La foto va adentro del mail. La que no se pudo bajar (pesa mucho, tardó) va como link, si sigue andando.
  const adentro = await bajarFotos(env, productos.map((p) => p.foto));
  const links = await fotosParaMail(env, productos.map((p) => p.foto).filter((f) => f && !adentro.has(f)));
  const blob = mimeConAdjuntos({ desde: ctx.user.email, nombre: ctx.user.name, para, asunto, texto: `${cuerpo}\n\n${listaTexto(productos)}`,
    html: htmlMail(cuerpo, productos, new Map([...links, ...[...adentro].map(([u, f]) => [u, `cid:${f.cid}`] as const)])), fotos: [...adentro.values()] }, archivos);
  const token = await serviceToken(env, ctx.user.email, SEND_SCOPE);

  // Se reserva antes de salir: con la misma clave no sale dos veces, aunque se corte la respuesta.
  const r = await db.prepare(`INSERT OR IGNORE INTO produccion_mails (clave, pdv_task, impresor, tareas, para, asunto, archivos, user_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(clave, m.art.pdv_task, m.art.impresor, JSON.stringify(m.tareas), para, asunto, JSON.stringify(archivos.map((a) => a.nombre)), ctx.user.id, now()).run();
  const DUDA = 'Gmail no confirmó si el mail salió. Fijate en tus Enviados antes de volver a mandarlo.';
  if (!r.meta.changes) {
    const y = await db.prepare('SELECT estado FROM produccion_mails WHERE clave = ?').bind(clave).first<{ estado: string }>();
    if (y?.estado === 'enviado') return { ok: true, para, asunto, archivos: archivos.map((a) => a.nombre), ya_estaba: true };
    throw new HttpError(409, DUDA);
  }
  let res: Response;
  try {
    res = await fetch(`${env.GMAIL_API_URL ?? 'https://gmail.googleapis.com'}/upload/gmail/v1/users/me/messages/send?uploadType=media`,
      { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'message/rfc822' }, body: blob });
  } catch (e) { console.error('mail al impresor', (e as Error).message); throw new HttpError(502, DUDA); }
  if (!res.ok) {
    console.error('mail al impresor', res.status, (await res.text()).slice(0, 300));
    if (res.status >= 500) throw new HttpError(502, DUDA);
    await db.prepare('DELETE FROM produccion_mails WHERE clave = ?').bind(clave).run();
    throw new HttpError(502, `Gmail no aceptó el mail (${res.status}): no salió.`);
  }
  // Ya salió: si no se puede anotar, no es un error para quien lo mandó (la ventana avisa que no quedó confirmado).
  await db.prepare("UPDATE produccion_mails SET estado = 'enviado' WHERE clave = ?").bind(clave).run().catch((e) => console.error('mail al impresor', (e as Error).message));
  return { ok: true, para, asunto, archivos: archivos.map((a) => a.nombre) };
}
