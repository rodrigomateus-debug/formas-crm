import { miles, nombreParaImpresor, resumenArticulos } from './articuloCorto';
import { SEND_SCOPE } from './avisos';
import { fotosParaMail } from './avisosEntrega';
import { adjunto } from './conversacion';
import { hoyBsAs } from './cronograma';
import { bajarArchivo } from './drive';
import type { Ctx, Env, User } from './env';
import { HttpError, now } from './env';
import { esGenerico } from './genericos';
import { serviceToken } from './google';
import { empresaDe } from './logos';
import { fotosConPropias, mailDeEmpresaSql, puedeEditarProduccion, type FilaDb } from './produccion';
import { compararTalles, nombreSinTalle, talleCanonico } from './talles';

// El mail al impresor (lo que hacía el bot de ClickUp para Ceci y Sole). Desde un artículo, junta los del mismo PDV que van a
// ese impresor y arma el mail con el texto que pidió Producción el 23/12/2026, sin firma ni frases extra; abajo, la lista de
// productos con su foto. Una ventana lo muestra, con el logo y los bocetos que tiene el Hub para adjuntar, y sale desde la
// casilla de quien lo manda cuando toca «Enviar» (un link de Gmail no lleva fotos ni adjuntos). Producción y administradores.
// Nunca sale con un hueco: si falta la fecha de retiro, una cantidad o qué producto es, dice qué falta (`faltan`) y no se manda.

export const MAX_ARCHIVOS = 17 * 1024 * 1024;   // Gmail acepta 25 MB por mail, con los adjuntos ya pasados a texto (un tercio más)
const MAIL_OK = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;
const NO_VAN = ['listo para entergar', 'listo para entregar', 'parcial entregado'];   // ya volvieron: van solo si se lo pide desde ellos
const norm = (s: string | null | undefined) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const fecha = (d: string) => d.slice(0, 10).split('-').reverse().join('/');   // DD/MM/AAAA: en la base ya es el día de Buenos Aires
const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));

export interface ProductoMail { nombre: string; cantidad: number | null; talles: string | null; foto: string | null }
export interface ArchivoMail { id: string; tipo: 'logo' | 'boceto'; nombre: string; size: number | null; detalle: string; elegido: boolean; url: string }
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

const renglon = (p: ProductoMail) => ({ nombre: p.nombre, cuanto: `${p.cantidad == null ? '' : `${miles(p.cantidad)} ${p.cantidad === 1 ? 'unidad' : 'unidades'}`}${p.talles ? ` · ${p.talles}` : ''}` });
export const listaTexto = (ps: ProductoMail[]) => ps.map((p) => { const r = renglon(p); return `- ${r.nombre}: ${r.cuanto}`; }).join('\n');
export function htmlMail(cuerpo: string, ps: ProductoMail[], fotos: Map<string, string>) {
  const url = (p: ProductoMail) => (p.foto ? fotos.get(p.foto) : undefined);
  const conFoto = ps.some(url);
  const filas = ps.map((p) => {
    const u = url(p), r = renglon(p);
    return `<tr>${conFoto ? `<td width="96" style="width:96px;padding:0 16px 14px 0;vertical-align:middle">${u ? `<img src="${esc(u)}" width="96" alt="${esc(p.nombre)}" style="display:block;width:96px;height:auto;border:0">` : ''}</td>` : ''}`
      + `<td style="padding:0 0 ${conFoto ? 14 : 8}px;vertical-align:middle">${esc(r.nombre)}<br><span style="color:#5b5f7a">${esc(r.cuanto)}</span></td></tr>`;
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
  const pdv = await db.prepare('SELECT * FROM produccion WHERE task_id = ?').bind(art.pdv_task).first<FilaDb>();
  // Para quién: el «Mail para Producción» de la empresa del impresor y, si no tiene, su contacto o su mail (produccion.ts).
  const imp = await db.prepare(`SELECT o.nombre, o.company_id, CASE WHEN e.id IS NULL THEN NULL ELSE ${mailDeEmpresaSql('e')} END AS email
    FROM produccion_opciones o LEFT JOIN records e ON e.id = o.company_id AND e.archived = 0 WHERE o.campo = 'impresor' AND o.option_id = ?`).bind(art.impresor).first<{ nombre: string; company_id: number | null; email: string | null }>();
  // Un subartículo (pieza de un kit) tiene su propio mail (Rodrigo 17/12/2026: «lo dividen justamente para manejarlos por
  // separado»): solo él. Desde un artículo, los del PDV que van a ese impresor, sin los subartículos (cada uno tiene el suyo).
  const esSub = !!art.kit_task && !!await db.prepare('SELECT 1 FROM produccion WHERE task_id = ?').bind(art.kit_task).first();
  const todos = esSub ? [art] : (await db.prepare(`SELECT * FROM produccion WHERE pdv_task = ? AND es_pdv = 0 AND impresor = ? AND estado NOT IN ('entregados', 'anulado', 'anulada', 'cancelado')
      AND (kit_task IS NULL OR kit_task NOT IN (SELECT task_id FROM produccion WHERE pdv_task = ?1)) ORDER BY orden`).bind(art.pdv_task, art.impresor).all<FilaDb>()).results;
  const arts = todos.filter((a) => a.task_id === artTask || !NO_VAN.includes(a.estado));
  const proveedores = (await db.prepare("SELECT nombre FROM produccion_opciones WHERE campo = 'proveedor'").all<{ nombre: string }>()).results.map((r) => r.nombre);
  return { art, pdv, imp, arts, items: juntarTalles(arts, proveedores), recordId: art.record_id ?? pdv?.record_id ?? null };
}

// El logo y los bocetos que el Hub tiene para esos productos. Van tildados el logo elegido en cada producto y su último boceto
// aprobado; los demás (sin aprobar, los de la conversación, otros logos de la empresa) se ofrecen sin tildar.
async function archivosDe(db: D1Database, arts: FilaDb[], recordId: number | null) {
  const archivos: ArchivoMail[] = [], sinLogo: string[] = [], sinBoceto: string[] = [];
  if (!recordId) return { archivos, sinLogo: arts.map((a) => a.task_id), sinBoceto: arts.map((a) => a.task_id) };
  const empresa = await empresaDe(db, { id: recordId, object_type: 'order' });
  type B = { id: number; producto: string | null; producto_nombre: string | null; nombre: string; size: number | null; estado: string };
  type L = { id: number; nombre: string; size: number | null; etiqueta: string | null; producto: string | null };
  const [bocs, elegidos, delCliente, renglones, conv] = await db.batch([
    db.prepare('SELECT id, producto, producto_nombre, nombre, size, estado FROM bocetos WHERE record_id = ? AND archived = 0 ORDER BY version DESC, id DESC').bind(recordId),
    db.prepare('SELECT l.id, l.nombre, l.size, l.etiqueta, pl.producto FROM producto_logos pl JOIN logos l ON l.id = pl.logo_id AND l.archived = 0 WHERE pl.record_id = ?').bind(recordId),
    db.prepare('SELECT id, nombre, size, etiqueta, NULL AS producto FROM logos WHERE company_id = ? AND archived = 0 ORDER BY principal DESC, created_at DESC LIMIT 8').bind(empresa ?? 0),
    db.prepare('SELECT clickup_task, code, grupo_talle FROM line_items WHERE record_id = ?').bind(recordId),
    db.prepare(`SELECT a.id, a.nombre, a.size FROM mensaje_adjuntos a JOIN mensajes m ON m.id = a.mensaje_id WHERE a.record_id = ? AND m.borrado_at IS NULL
      AND (a.nombre LIKE '%boc_to%' OR a.nombre LIKE '%logo%') ORDER BY a.id DESC LIMIT 12`).bind(recordId),
  ]) as unknown as [{ results: B[] }, { results: L[] }, { results: L[] }, { results: Array<{ clickup_task: string | null; code: string | null; grupo_talle: string | null }> }, { results: Array<{ id: number; nombre: string; size: number | null }> }];
  // Los códigos de un artículo: el suyo y, en una prenda, los de todos sus talles (el logo se elige para el producto entero).
  const codigos = (a: FilaDb) => {
    const r = renglones.results.find((x) => x.clickup_task === a.task_id);
    return new Set([a.codigo, r?.code, a.nombre, ...(r?.grupo_talle ? renglones.results.filter((x) => x.grupo_talle === r.grupo_talle).map((x) => x.code) : [])].filter((x): x is string => !!x));
  };
  const sumar = (x: ArchivoMail) => { const y = archivos.find((z) => z.id === x.id); if (y) y.elegido ||= x.elegido; else archivos.push(x); };
  const boceto = (b: B, elegido: boolean) => sumar({ id: `boceto:${b.id}`, tipo: 'boceto', nombre: b.nombre, size: b.size, elegido, url: `/api/bocetos/${b.id}/archivo`,
    detalle: `Boceto${b.producto_nombre ? ` de ${b.producto_nombre}` : ''}${b.estado === 'aprobado' ? '' : ', sin aprobar'}` });
  for (const a of arts) {
    const cods = codigos(a);
    const suyos = bocs.results.filter((b) => (b.producto && cods.has(b.producto)) || (b.producto_nombre && norm(a.nombre).startsWith(norm(b.producto_nombre))));
    const k = suyos.findIndex((b) => b.estado === 'aprobado');
    if (k >= 0) boceto(suyos[k], true); else sinBoceto.push(a.task_id);
    if (k !== 0 && suyos[0]) boceto(suyos[0], false);   // hay uno más nuevo, sin aprobar
    const logo = elegidos.results.find((l) => l.producto && cods.has(l.producto));
    if (logo) sumar({ id: `logo:${logo.id}`, tipo: 'logo', nombre: logo.nombre, size: logo.size, elegido: true, detalle: `Logo${logo.etiqueta ? ` ${logo.etiqueta}` : ''}`, url: `/api/logos/${logo.id}/archivo` });
    else sinLogo.push(a.task_id);
  }
  for (const b of bocs.results.filter((x) => !x.producto && !x.producto_nombre)) boceto(b, false);
  for (const l of delCliente.results) sumar({ id: `logo:${l.id}`, tipo: 'logo', nombre: l.nombre, size: l.size, elegido: false, detalle: `Logo${l.etiqueta ? ` ${l.etiqueta}` : ''} de la empresa`, url: `/api/logos/${l.id}/archivo` });
  const ya = new Set(archivos.map((x) => norm(x.nombre)));
  for (const a of conv.results) {
    if (ya.has(norm(a.nombre))) continue;
    const logo = !/\bboceto/.test(norm(a.nombre));
    sumar({ id: `conversacion:${a.id}`, tipo: logo ? 'logo' : 'boceto', nombre: a.nombre, size: a.size, elegido: false, detalle: 'De la conversación del pedido', url: `/api/mensaje-adjuntos/${a.id}` });
  }
  return { archivos, sinLogo, sinBoceto };
}

async function armar(env: Env, user: User, artTask: string) {
  const db = env.DB;
  const { art, pdv, imp, arts, items, recordId } = await leerPedido(env, user, artTask);
  const [fotos, { archivos, sinLogo, sinBoceto }, previos] = await Promise.all([
    fotosConPropias(db, arts.map((a) => ({ ...a, record_id: recordId }))), archivosDe(db, arts, recordId),
    db.prepare(`SELECT m.tareas, m.para, m.estado, m.at, u.name AS quien FROM produccion_mails m LEFT JOIN users u ON u.id = m.user_id
      WHERE m.pdv_task = ? AND m.impresor = ? ORDER BY m.at DESC LIMIT 10`).bind(art.pdv_task, art.impresor).all<{ tareas: string; para: string; estado: string; at: string; quien: string | null }>(),
  ]);
  const productos: ProductoMail[] = items.map((x) => ({ nombre: x.nombre, cantidad: x.cantidad, talles: x.talles, foto: x.tareas.map((t) => fotos.get(t)).find(Boolean) ?? null }));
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
  const de = (ts: string[]) => items.filter((x) => x.tareas.some((t) => ts.includes(t))).map((x) => x.nombre).join(', ');
  const todo = (xs: string[]) => xs.length === arts.length && items.length > 1;
  if (sinLogo.length) avisos.push(todo(sinLogo) ? 'Ningún producto tiene logo elegido: tildá o agregá abajo el que va.' : `Sin logo elegido: ${de(sinLogo)}.`);
  if (sinBoceto.length) avisos.push(todo(sinBoceto) ? 'Ningún producto tiene boceto aprobado: tildá o agregá abajo el que va.' : `Sin boceto aprobado: ${de(sinBoceto)}.`);
  const mias = new Set(arts.map((a) => a.task_id));
  const listo = !faltan.length;
  const asunto = listo ? `PDV - ${pdv!.npdv}- ${resumenArticulos(items.map((x) => ({ nombre: x.nombre, cantidad: x.cantidad! }))).join(', ')}` : null;
  return { art, recordId, impresor: imp?.nombre ?? null, para: imp?.email ?? null, asunto, cuerpo: listo ? textoMail(items) : null, productos, articulos: arts.length, tareas: [...mias],
    faltan, avisos, archivos,
    enviados: previos.results.filter((p) => (JSON.parse(p.tareas) as string[]).some((t) => mias.has(t))).map((p) => ({ at: p.at, para: p.para, quien: p.quien, confirmado: p.estado === 'enviado' })) };
}

// Lo que ve la ventana y el conector. El link de Gmail queda como otra forma de mandarlo: abre el mail sin fotos ni adjuntos.
export async function borradorImpresor(env: Env, user: User, artTask: string) {
  const { art: _a, recordId: _r, tareas: _t, ...m } = await armar(env, user, artTask);
  const q = m.asunto ? new URLSearchParams({ view: 'cm', fs: '1', su: m.asunto, body: `${m.cuerpo}\n\n${listaTexto(m.productos)}`, ...(m.para ? { to: m.para } : {}) }) : null;
  return { ...m, desde: user.email, max_archivos: MAX_ARCHIVOS, gmail_url: q ? `https://mail.google.com/mail/?${q}` : null };
}

// ---------- Mandarlo ----------

function b64(bytes: Uint8Array) {
  const out: string[] = [], N = 57 * 512;   // 57 bytes por renglón de 76 letras
  for (let i = 0; i < bytes.length; i += N) out.push(btoa(String.fromCharCode(...bytes.subarray(i, i + N))).replace(/.{76}/g, '$&\r\n'));
  return out.join('').replace(/([^\n])$/, '$1\r\n');
}
const texto64 = (s: string) => b64(new TextEncoder().encode(s));
interface Archivo { nombre: string; mime: string; bytes: Uint8Array }
export function mimeConAdjuntos(m: { desde: string; nombre: string; para: string; asunto: string; texto: string; html: string }, archivos: Archivo[]) {
  const id = crypto.randomUUID().replace(/-/g, ''), mixto = `mix${id}`, alt = `alt${id}`;
  const enc = (s: string) => `=?UTF-8?B?${texto64(s).replace(/\r\n/g, '')}?=`;
  const parte = (tipo: string, s: string) => [`--${alt}\r\nContent-Type: ${tipo}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n`, texto64(s), '\r\n'];
  return new Blob([
    `From: ${enc(m.nombre)} <${m.desde}>\r\nTo: <${m.para}>\r\nSubject: ${enc(m.asunto)}\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="${mixto}"\r\n\r\n`,
    `--${mixto}\r\nContent-Type: multipart/alternative; boundary="${alt}"\r\n\r\n`, ...parte('text/plain', m.texto), ...parte('text/html', m.html), `--${alt}--\r\n`,
    ...archivos.flatMap((a) => {
      const mime = /^[\w.+-]+\/[\w.+-]+$/.test(a.mime) ? a.mime : 'application/octet-stream';
      const simple = a.nombre.normalize('NFD').replace(/[^\x20-\x7e]/g, '').replace(/["\\]/g, '') || 'archivo';
      const completo = encodeURIComponent(a.nombre).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
      return [`--${mixto}\r\nContent-Type: ${mime}\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment; filename="${simple}"; filename*=UTF-8''${completo}\r\n\r\n`, b64(a.bytes)];
    }),
    `--${mixto}--\r\n`,
  ], { type: 'message/rfc822' });
}

async function bajar(env: Env, ctx: Ctx, x: ArchivoMail): Promise<Archivo> {
  const [de, id] = x.id.split(':');
  try {
    if (de === 'conversacion') {
      const a = await adjunto(env, ctx, Number(id));
      return { nombre: a.nombre, mime: a.mime, bytes: new Uint8Array(await new Response(a.bytes).arrayBuffer()) };
    }
    const f = await env.DB.prepare(`SELECT mime, drive_id FROM ${de === 'logo' ? 'logos' : 'bocetos'} WHERE id = ?`).bind(Number(id)).first<{ mime: string | null; drive_id: string }>();
    return { nombre: x.nombre, mime: f!.mime ?? '', bytes: new Uint8Array(await (await bajarArchivo(env, f!.drive_id)).arrayBuffer()) };
  } catch (e) {
    console.error('mail al impresor', x.id, (e as Error).message);
    throw new HttpError(502, `No se pudo bajar «${x.nombre}», así que el mail no salió. Probá de nuevo o destildalo.`);
  }
}

export interface EnvioImpresor { para?: unknown; asunto?: unknown; cuerpo?: unknown; archivos?: unknown; clave?: unknown; subidos?: File[] }
export async function mandarMailImpresor(env: Env, ctx: Ctx, artTask: string, b: EnvioImpresor) {
  const m = await armar(env, ctx.user, artTask);
  if (m.faltan.length) throw new HttpError(400, m.faltan.join(' '));
  const para = String(b.para ?? m.para ?? '').trim().toLowerCase();
  if (!MAIL_OK.test(para)) throw new HttpError(400, 'Poné el mail del impresor.');
  const asunto = String(b.asunto ?? m.asunto).replace(/\s+/g, ' ').trim(), cuerpo = String(b.cuerpo ?? m.cuerpo).replace(/\r\n/g, '\n').trim();
  if (!asunto || !cuerpo) throw new HttpError(400, 'El mail no puede ir sin asunto o sin texto.');
  if (!env.GOOGLE_SA_JSON) throw new HttpError(409, 'El Hub no tiene conectado Gmail.');
  // Solo archivos de este pedido: los que se ofrecieron.
  const ids = Array.isArray(b.archivos) ? [...new Set(b.archivos.map(String))] : m.archivos.filter((x) => x.elegido).map((x) => x.id);
  const elegidos = ids.map((id) => m.archivos.find((x) => x.id === id));
  if (elegidos.some((x) => !x)) throw new HttpError(400, 'Uno de los archivos ya no está en el pedido. Volvé a abrir el mail.');
  const subidos = b.subidos ?? [];
  if (!elegidos.length && !subidos.length) throw new HttpError(400, 'El mail dice «Comparto logo y bocetos»: adjuntá al menos uno.');
  const pesado = () => new HttpError(400, `Los archivos pesan más de ${MAX_ARCHIVOS / 1024 / 1024} MB, lo que acepta Gmail. Sacá alguno.`);
  if (elegidos.reduce((n, x) => n + (x!.size ?? 0), 0) + subidos.reduce((n, f) => n + f.size, 0) > MAX_ARCHIVOS) throw pesado();
  const db = env.DB;
  const clave = /^[\w-]{8,64}$/.test(String(b.clave ?? '')) ? String(b.clave) : crypto.randomUUID();
  const archivos: Archivo[] = [];
  let peso = 0;
  for (const x of elegidos) { const a = await bajar(env, ctx, x!); peso += a.bytes.length; if (peso > MAX_ARCHIVOS) throw pesado(); archivos.push(a); }
  for (const f of subidos) archivos.push({ nombre: f.name || 'archivo', mime: f.type, bytes: new Uint8Array(await f.arrayBuffer()) });
  const blob = mimeConAdjuntos({ desde: ctx.user.email, nombre: ctx.user.name, para, asunto, texto: `${cuerpo}\n\n${listaTexto(m.productos)}`,
    html: htmlMail(cuerpo, m.productos, await fotosParaMail(env, m.productos.map((p) => p.foto))) }, archivos);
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
