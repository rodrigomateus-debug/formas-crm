import { createActivity } from './activities';
import { canWrite, firmar, leerFirmado, userByEmail } from './auth';
import { SEND_SCOPE } from './avisos';
import { miniaturaDrive } from './drive';
import type { Ctx, Env } from './env';
import { HttpError, now } from './env';
import { anotarFalla, esFalla } from './errores';
import { serviceToken } from './google';
import { MAIL_OK, MAX_ARCHIVOS, mimeConAdjuntos, type Archivo } from './mailImpresor';
import { ConImagen, pedirArchivo, type Exec } from './mcpPuente';

// Los bocetos desde el Claude de cada usuario (Ro, 23/12/2026: «acceder a estos bocetos y poder descargarlos, enviarlos o lo que
// quieran»). El conector no puede dejarle un PDF adentro del chat a Claude, así que:
//   - verlo: una vista previa (imagen) que Claude mira;
//   - bajarlo: un link firmado que vence y abre solo ese archivo;
//   - mandarlo: el Hub toma el archivo de Drive y lo manda adjunto desde la casilla de quien lo pide.
// Los archivos se piden siempre por la ruta de la pantalla (mcpPuente.ts), con los permisos del usuario.
//
// Una clave dice qué archivo es, como en «Usados antes»: boceto:12, logo:5, adjunto:9 (de una conversación). mesa:12 y mesa_adjunto:9 son lo
// mismo visto desde «Hoy en el depósito», con el permiso de esa pantalla.

const RUTAS: Record<string, (id: number) => string> = {
  boceto: (id) => `/bocetos/${id}/archivo`, logo: (id) => `/logos/${id}/archivo`, adjunto: (id) => `/mensaje-adjuntos/${id}`, mesa: (id) => `/deposito/bocetos/${id}`,
  mesa_adjunto: (id) => `/deposito/adjuntos/${id}`,
};
function leerClave(v: unknown) {
  const m = /^(boceto|logo|adjunto|mesa|mesa_adjunto):(\d{1,12})$/.exec(String(v ?? '').trim());
  if (!m) throw new HttpError(400, `«${String(v ?? '').slice(0, 60)}» no es un archivo: usá la clave de bocetos_buscar o usados_antes (boceto:12, logo:5, adjunto:9).`);
  return { clave: m[0], tipo: m[1], id: Number(m[2]) };
}
type Clave = ReturnType<typeof leerClave>;
const pedir = (env: Env, ctx: Ctx, exec: Exec | undefined, k: Clave) => pedirArchivo(env, ctx, exec, `${RUTAS[k.tipo](k.id)}?descargar=1`);

interface Datos { nombre: string; mime: string | null; size: number | null; drive_id: string | null; record_id: number; producto: string | null; estado: string | null; interno: number }
// Solo después de `pedir`, que es quien controla el permiso.
async function datosDe(db: D1Database, k: Clave) {
  const d = await db.prepare(k.tipo === 'logo'
    ? "SELECT nombre, mime, size, drive_id, company_id AS record_id, NULL AS producto, NULL AS estado, 0 AS interno FROM logos WHERE id = ?"
    : k.tipo === 'adjunto' || k.tipo === 'mesa_adjunto'
      ? "SELECT a.nombre, a.mime, a.size, a.drive_id, a.record_id, NULL AS producto, NULL AS estado, COALESCE(m.interno, 0) AS interno FROM mensaje_adjuntos a LEFT JOIN mensajes m ON m.id = a.mensaje_id WHERE a.id = ?"
      : 'SELECT nombre, mime, size, drive_id, record_id, producto_nombre AS producto, estado, 0 AS interno FROM bocetos WHERE id = ?').bind(k.id).first<Datos>();
  if (!d) throw new HttpError(404, 'No existe el archivo.');
  return d;
}

// ---------- Verlo y bajarlo ----------

const HORAS_LINK = 2;
const MAX_VISTA = 90 * 1024;   // en base64, unas 120.000 letras: claude.ai corta la respuesta de una herramienta en unas 150.000
const claveLinks = (env: Env) => `archivo-claude:${env.SESSION_SECRET}`;   // una firma de acá no sirve de sesión, ni al revés

function base64(bytes: Uint8Array) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}

async function vistaPrevia(env: Env, d: Datos, res: Response) {
  try {
    if (/^image\/(jpeg|png|webp|gif)$/.test(d.mime ?? '') && d.size && d.size <= MAX_VISTA) return { mime: d.mime!, bytes: new Uint8Array(await res.arrayBuffer()) };
    await res.body?.cancel();
    for (const lado of d.drive_id ? [1000, 600] : []) {
      const v = await miniaturaDrive(env, d.drive_id!, lado);
      if (!v) return null;
      if (v.bytes.length <= MAX_VISTA) return v;
    }
  } catch (e) { console.error('vista previa', (e as Error).message); }   // sin vista previa, el link sirve igual
  return null;
}

export async function archivoParaClaude(env: Env, ctx: Ctx, exec: Exec | undefined, base: string, clave: unknown) {
  const k = leerClave(clave);
  if (!env.SESSION_SECRET) throw new HttpError(409, 'El Hub no puede firmar links de descarga (falta SESSION_SECRET).');
  const res = await pedir(env, ctx, exec, k);
  const d = await datosDe(env.DB, k);
  const vista = await vistaPrevia(env, d, res);
  const exp = Date.now() + HORAS_LINK * 3_600_000;
  const datos = {
    clave: k.clave, nombre: d.nombre, mime: d.mime, size: d.size, producto: d.producto, estado: d.estado,
    link: `${base}/mcp/archivo/${await firmar(claveLinks(env), { u: ctx.user.email, k: k.clave, exp })}`, vence: new Date(exp).toISOString(),
    nota: `Pasale el link a la persona para que lo baje: vence en ${HORAS_LINK} horas y quien lo tenga puede bajar este archivo.${vista ? ' La imagen es una vista previa, no el archivo.' : ' No hay vista previa.'}`,
  };
  return vista ? new ConImagen(datos, { base64: base64(vista.bytes), mime: vista.mime }) : datos;
}

// El link. Se abre sin sesión, pero con los permisos de hoy de quien lo pidió: si lo dieron de baja o ya no ve ese pedido, no anda.
// No tira errores hacia afuera: la dirección lleva la firma y no tiene que quedar anotada en Salud del Hub.
export async function servirArchivoFirmado(env: Env, exec: Exec, firmado: string) {
  const texto = (s: string, status: number) => new Response(s, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
  try {
    const x = env.SESSION_SECRET ? await leerFirmado<{ u: string; k: string; exp: number }>(claveLinks(env), firmado) : null;
    if (!x) return texto('Este link venció. Pedile a Claude uno nuevo.', 404);
    const res = await pedir(env, { user: await userByEmail(env, x.u), source: 'mcp', desdeConector: true }, exec, leerClave(x.k));
    const h = new Headers(res.headers);
    h.set('cache-control', 'private, no-store');
    h.set('referrer-policy', 'no-referrer');
    h.set('x-content-type-options', 'nosniff');
    return new Response(res.body, { headers: h });
  } catch (e) {
    if (e instanceof HttpError && e.status < 500) return texto('Ese archivo ya no está o ya no tenés permiso para verlo.', e.status === 403 ? 403 : 404);
    console.error('archivo firmado', (e as Error).message);
    if (esFalla(e)) exec.waitUntil(anotarFalla(env.DB, e, { origen: 'servidor', ruta: '/mcp/archivo', metodo: 'GET', usuarioId: null }));
    return texto('No se pudo bajar el archivo. Probá de nuevo en un rato.', 502);
  }
}

// ---------- Mandarlo por mail ----------

const MAX_MAILS = 10;
const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));
function mails(v: unknown) {
  const xs = [...new Set((Array.isArray(v) ? v : v == null ? [] : String(v).split(/[,;]/)).map((x) => String(x).trim().toLowerCase()).filter(Boolean))];
  const mal = xs.find((x) => !MAIL_OK.test(x));
  if (mal) throw new HttpError(400, `«${mal.slice(0, 80)}» no es un mail.`);
  return xs;
}

export interface EnvioBocetos { archivos?: unknown; para?: unknown; cc?: unknown; asunto?: unknown; texto?: unknown; mandar?: unknown; otra_vez?: unknown }
// Sin `mandar: true` arma el borrador y no sale nada. Un mail igual (mismos archivos, destinatarios y texto) no sale dos veces en
// tres días, aunque Claude repita la llamada, salvo con `otra_vez`.
export async function mandarBocetos(env: Env, ctx: Ctx, exec: Exec | undefined, b: EnvioBocetos) {
  canWrite(ctx);
  const claves = [...new Map((Array.isArray(b.archivos) ? b.archivos : [b.archivos]).map(leerClave).map((k) => [k.clave, k])).values()];
  if (claves.length > MAX_MAILS) throw new HttpError(400, `Hasta ${MAX_MAILS} archivos por mail.`);
  const para = mails(b.para), cc = mails(b.cc).filter((x) => !para.includes(x));
  if (!para.length) throw new HttpError(400, 'Falta para quién es: preguntale el mail a la persona, no lo supongas.');
  if (para.length + cc.length > MAX_MAILS) throw new HttpError(400, `Hasta ${MAX_MAILS} destinatarios por mail.`);
  const asunto = String(b.asunto ?? '').replace(/\s+/g, ' ').trim(), texto = String(b.texto ?? '').replace(/\r\n/g, '\n').trim();
  if (!asunto || !texto) throw new HttpError(400, 'Faltan el asunto o el texto.');
  if (asunto.length > 200 || texto.length > 10_000) throw new HttpError(400, 'El mail es demasiado largo.');

  const pesado = () => new HttpError(400, `Los archivos pesan más de ${MAX_ARCHIVOS / 1024 / 1024} MB, lo que acepta Gmail. Mandá alguno por otro lado o pasá el link de boceto_archivo.`);
  const mandar = b.mandar === true, archivos: Archivo[] = [], datos: Datos[] = [], avisos: string[] = [];
  let peso = 0;
  for (const k of claves) {
    const res = await pedir(env, ctx, exec, k);
    const d = await datosDe(env.DB, k);
    if (d.interno) { await res.body?.cancel(); throw new HttpError(403, `«${d.nombre}» es del chat interno del pedido: para mandarlo afuera, cargalo antes como boceto.`); }
    if (peso + (d.size ?? 0) > MAX_ARCHIVOS) { await res.body?.cancel(); throw pesado(); }
    // El mismo archivo en dos productos se adjunta una vez.
    if (d.drive_id && datos.some((x) => x.drive_id === d.drive_id)) { await res.body?.cancel(); continue; }
    if (d.estado === 'para_aprobar') avisos.push(`«${d.nombre}» está marcado para aprobar: alguien vio algo para corregir.`);
    datos.push(d);
    if (!mandar) { peso += d.size ?? 0; await res.body?.cancel(); continue; }
    const bytes = new Uint8Array(await res.arrayBuffer());
    peso += bytes.length;
    if (peso > MAX_ARCHIVOS) throw pesado();
    archivos.push({ nombre: d.nombre, mime: d.mime ?? '', bytes });
  }
  const adjuntos = datos.map((d) => d.nombre);
  const mail = { desde: ctx.user.email, para, cc, asunto, texto, adjuntos };
  if (!mandar) return { enviado: false, borrador: mail, avisos, nota: 'No salió nada. Mostrale a la persona para quién es, el texto y los adjuntos; si lo confirma, repetí con mandar: true.' };

  if (!env.GOOGLE_SA_JSON) throw new HttpError(409, 'El Hub no tiene conectado Gmail.');
  let token: string;
  try { token = await serviceToken(env, ctx.user.email, SEND_SCOPE); } catch (e) {
    console.error('mandar boceto', (e as Error).message);
    throw new HttpError(409, `El Hub no pudo entrar a la casilla ${ctx.user.email}: el mail no salió.`);
  }
  const huella = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([ctx.user.id, claves.map((k) => k.clave).sort(), [...para].sort(), [...cc].sort(), asunto, texto, b.otra_vez === true ? crypto.randomUUID() : ''])));
  const clave = `mail-${[...new Uint8Array(huella)].map((x) => x.toString(16).padStart(2, '0')).join('').slice(0, 48)}`;
  const messageId = `<boceto.${clave.slice(5, 25)}.${Date.now().toString(36)}@formas.ar>`;
  const blob = mimeConAdjuntos({ desde: ctx.user.email, nombre: ctx.user.name, para, cc, asunto, texto, message_id: messageId,
    html: `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5">${esc(texto).replace(/\n/g, '<br>')}</div>` }, archivos);

  // Se reserva antes de salir (cambiosUnicos.ts: se borra solo a los 3 días). 202: salió o está saliendo; 200: Gmail lo confirmó.
  const db = env.DB, DUDA = 'Gmail no confirmó si el mail salió. Que la persona se fije en sus Enviados antes de volver a mandarlo; si no está, repetí con otra_vez: true.';
  const r = await db.prepare("INSERT OR IGNORE INTO cambios_hechos (clave, user_id, estado, respuesta, creado) VALUES (?, ?, 202, '{}', ?)").bind(clave, ctx.user.id, now()).run();
  if (!r.meta.changes) {
    const y = await db.prepare('SELECT estado, creado FROM cambios_hechos WHERE clave = ?').bind(clave).first<{ estado: number; creado: string }>();
    if (y?.estado === 200) return { enviado: true, ya_estaba: true, cuando: y.creado, ...mail, nota: 'Este mismo mail ya había salido: no se mandó de nuevo. Si la persona quiere repetirlo, otra_vez: true.' };
    throw new HttpError(409, DUDA);
  }
  let res: Response;
  try {
    res = await fetch(`${env.GMAIL_API_URL ?? 'https://gmail.googleapis.com'}/upload/gmail/v1/users/me/messages/send?uploadType=media`,
      { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'message/rfc822' }, body: blob });
  } catch (e) { console.error('mandar boceto', (e as Error).message); throw new HttpError(502, DUDA); }
  if (!res.ok) {
    console.error('mandar boceto', res.status, (await res.text()).slice(0, 300));
    if (res.status >= 500) throw new HttpError(502, DUDA);
    await db.prepare('DELETE FROM cambios_hechos WHERE clave = ?').bind(clave).run();
    throw new HttpError(502, `Gmail no aceptó el mail (${res.status}): no salió.`);
  }
  // Ya salió: lo que falle de acá en más no es un error de envío.
  await db.prepare('UPDATE cambios_hechos SET estado = 200 WHERE clave = ?').bind(clave).run().catch((e) => console.error('mandar boceto', (e as Error).message));
  let anotado = true;
  try {
    // El mismo Message-ID que trae la sincronización de Gmail: no queda dos veces.
    await createActivity(db, ctx, { type: 'email', direction: 'out', subject: asunto, body: `${texto}\n\nAdjuntos: ${adjuntos.join(', ')}`, owner_id: ctx.user.id, external_id: messageId,
      links: [...new Set(datos.map((d) => d.record_id))], meta: { from: ctx.user.email, to: para.join(';'), cc: cc.join(';'), mailbox: ctx.user.email, origen: 'boceto' } });
  } catch (e) { anotado = false; console.error('mandar boceto, en la ficha', (e as Error).message); }
  return { enviado: true, ...mail, avisos: anotado ? avisos : [...avisos, 'El mail salió, pero no se pudo anotar en la ficha.'] };
}
