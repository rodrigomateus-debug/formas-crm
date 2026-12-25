import { EMPRESA } from '../empresa';
import type { Ctx, Env } from './env';
import { HttpError } from './env';
import { esMarketing } from './alcance';
import { emailValido, normEmail, temasConfig } from './marketing';
import { leerPie } from './plantillas';
import { revisarAutomaticos } from './seguimiento';
import { firmaValida, certUrlDeAws, type MensajeSns } from './firmaSns';

// Email marketing, parte 6 (docs/EMAIL-MARKETING.md): el envío real, por Amazon SES (API v2).
//
// - La configuración (región, dirección de envío, casilla de respuestas, configuration set, tema de SNS, tasa por segundo,
//   tope por día y la llave «envío real») la cambia solo un administrador, y cada cambio queda en mk_config_cambios. Las
//   claves de AWS no pasan por la base: son secretos del Worker (AWS_SES_ACCESS_KEY_ID y AWS_SES_SECRET_ACCESS_KEY).
// - Cada mail lleva su link de baja y de preferencias (firmado: nadie puede dar de baja a otro cambiando el número) y los
//   encabezados List-Unsubscribe / List-Unsubscribe-Post para la baja en un clic de Gmail y Yahoo (RFC 8058).
// - SES avisa por SNS a /hooks/ses/<clave>: los rebotes duros y las quejas van directo a la supresión.
// - Frenos: la campaña se pausa sola si rebota el 4% o más (AWS revisa la cuenta al 5%) o si las quejas llegan al 0,1%
//   (AWS la revisa ahí); si SES pausó la cuenta, no sale nada más hasta que vuelva.

export interface ConfigEnvio {
  region: string; desde: string; responder_a: string; config_set: string; topic_arn: string;
  por_segundo: number; por_dia: number; activo: boolean; hook: string;
}
const DEFAULT: ConfigEnvio = { region: 'us-east-1', desde: '', responder_a: '', config_set: '', topic_arn: '', por_segundo: 1, por_dia: 200, activo: false, hook: '' };
export const MAX_POR_SEGUNDO = 50;
// Frenos de cada campaña (ver arriba): desde cuántos enviados se miran y a partir de qué proporción.
export const FRENO = { rebotes_min: 100, rebotes: 0.04, quejas_min: 2, quejas: 0.001 };

const parse = <T>(s: string | null | undefined, d: T): T => { try { return s ? JSON.parse(s) as T : d; } catch { return d; } };
const azar = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => 'abcdefghijkmnopqrstuvwxyz23456789'[b % 33]).join('');

export async function leerEnvio(db: D1Database): Promise<ConfigEnvio> {
  const r = await db.prepare("SELECT value FROM settings WHERE key = 'mk_envio'").first<{ value: string }>();
  return { ...DEFAULT, ...parse<Partial<ConfigEnvio>>(r?.value, {}) };
}

// Lo que falta para poder mandar de verdad. Vacío = se puede prender la llave.
export async function faltan(env: Env, cfg: ConfigEnvio) {
  const f: string[] = [];
  if (!env.AWS_SES_ACCESS_KEY_ID || !env.AWS_SES_SECRET_ACCESS_KEY) f.push('Las claves de AWS (secretos AWS_SES_ACCESS_KEY_ID y AWS_SES_SECRET_ACCESS_KEY del Worker).');
  if (!env.MK_SECRET && !env.SESSION_SECRET) f.push('La clave con que se firman los links de baja (secreto MK_SECRET del Worker).');
  if (!cfg.desde) f.push('La dirección de envío (la del subdominio verificado en SES).');
  if (!cfg.responder_a) f.push('La casilla de respuestas.');
  if (!cfg.config_set) f.push('El configuration set de SES (sin eso no llegan los rebotes ni las quejas).');
  if (!(await leerPie(env.DB)).domicilio) f.push('El domicilio legal del pie (Plantillas → Pie legal).');
  return f;
}

const puedeVer = (ctx: Ctx) => ctx.user.role === 'admin' || esMarketing(ctx.user);

export async function guardarEnvio(env: Env, ctx: Ctx, body: Partial<Record<keyof ConfigEnvio, unknown>>) {
  if (ctx.user.role !== 'admin') throw new HttpError(403, 'La configuración del envío la cambia un administrador.');
  const db = env.DB;
  const antes = await leerEnvio(db);
  const c: ConfigEnvio = { ...antes };
  const txt = (v: unknown) => String(v ?? '').trim();
  if (body.region !== undefined) {
    c.region = txt(body.region).toLowerCase();
    if (!/^[a-z]{2}(-[a-z]+)+-\d$/.test(c.region)) throw new HttpError(400, 'La región va como en AWS, por ejemplo us-east-1 o sa-east-1.');
  }
  if (body.desde !== undefined) {
    c.desde = normEmail(body.desde);
    if (c.desde && !emailValido(c.desde)) throw new HttpError(400, 'La dirección de envío no parece un mail.');
  }
  if (body.responder_a !== undefined) {
    c.responder_a = normEmail(body.responder_a);
    if (c.responder_a && !emailValido(c.responder_a)) throw new HttpError(400, 'La casilla de respuestas no parece un mail.');
  }
  if (body.config_set !== undefined) {
    c.config_set = txt(body.config_set);
    if (c.config_set && !/^[A-Za-z0-9_-]{1,64}$/.test(c.config_set)) throw new HttpError(400, 'El configuration set va con letras, números, - y _ (hasta 64).');
  }
  if (body.topic_arn !== undefined) {
    c.topic_arn = txt(body.topic_arn);
    if (c.topic_arn && !/^arn:aws:sns:[a-z0-9-]+:\d{12}:[A-Za-z0-9_-]{1,256}$/.test(c.topic_arn)) throw new HttpError(400, 'El tema de SNS va como arn:aws:sns:<región>:<cuenta>:<nombre>.');
  }
  if (body.por_segundo !== undefined) {
    c.por_segundo = Number(body.por_segundo);
    if (!Number.isInteger(c.por_segundo) || c.por_segundo < 1 || c.por_segundo > MAX_POR_SEGUNDO) throw new HttpError(400, `Los mails por segundo van de 1 a ${MAX_POR_SEGUNDO}.`);
  }
  if (body.por_dia !== undefined) {
    c.por_dia = Number(body.por_dia);
    if (!Number.isInteger(c.por_dia) || c.por_dia < 1 || c.por_dia > 1_000_000) throw new HttpError(400, 'El tope por día va de 1 a 1.000.000.');
  }
  if (body.activo !== undefined) c.activo = body.activo === true || body.activo === 'true';
  if (c.activo && !antes.activo) {
    const f = await faltan(env, c);
    if (f.length) throw new HttpError(400, `Para prender el envío real falta: ${f.join(' ')}`);
  }
  if (!c.hook) c.hook = azar(32);
  const cambios = (Object.keys(DEFAULT) as (keyof ConfigEnvio)[]).filter((k) => k !== 'hook' && c[k] !== antes[k]);
  const stmts = [db.prepare("INSERT INTO settings (key, value) VALUES ('mk_envio', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(c))];
  for (const k of cambios) {
    stmts.push(db.prepare('INSERT INTO mk_config_cambios (clave, antes, despues, user_id) VALUES (?, ?, ?, ?)').bind(`mk_envio.${k}`, String(antes[k]), String(c[k]), ctx.user.id));
  }
  await db.batch(stmts);
  return verEnvio(env, ctx, new URL(env.APP_URL ?? 'http://localhost').origin);
}

// Lo que ve la pantalla «Envío» (y Claude): la configuración, lo que falta, lo mandado y, si se pide, cómo está la cuenta en SES.
export async function verEnvio(env: Env, ctx: Ctx, origin: string, o: { probar?: boolean } = {}) {
  if (!puedeVer(ctx)) throw new HttpError(403, 'El envío es de Marketing y los administradores.');
  const db = env.DB;
  const cfg = await leerEnvio(db);
  const admin = ctx.user.role === 'admin';
  const hace24 = new Date(Date.now() - 86400_000).toISOString();
  const hace30 = new Date(Date.now() - 30 * 86400_000).toISOString();
  const r = await db.prepare(`SELECT
      (SELECT COUNT(*) FROM mk_envios WHERE estado IN ('enviado', 'enviando', 'dudoso') AND enviado_at >= ?1) AS ultimas_24h,
      (SELECT COUNT(*) FROM mk_envios WHERE estado = 'enviado' AND enviado_at >= ?2) AS enviados_30d,
      (SELECT COUNT(*) FROM mk_envios WHERE rebote = 'Permanent' AND enviado_at >= ?2) AS rebotes_30d,
      (SELECT COUNT(*) FROM mk_envios WHERE queja_at IS NOT NULL AND enviado_at >= ?2) AS quejas_30d,
      (SELECT COUNT(*) FROM mk_envios WHERE estado = 'error' AND procesado_at >= ?2) AS errores_30d`).bind(hace24, hace30)
    .first<{ ultimas_24h: number; enviados_30d: number; rebotes_30d: number; quejas_30d: number; errores_30d: number }>();
  const { hook, ...resto } = cfg;
  let cuenta: Awaited<ReturnType<typeof cuentaSes>> | { error: string } | null = null;
  if (o.probar) {
    if (!env.AWS_SES_ACCESS_KEY_ID || !env.AWS_SES_SECRET_ACCESS_KEY) cuenta = { error: 'Faltan las claves de AWS.' };
    else {
      try { cuenta = await cuentaSes(env, cfg.region); } catch (e) { cuenta = { error: (e as Error).message }; }
    }
  }
  return {
    ...resto,
    claves: !!(env.AWS_SES_ACCESS_KEY_ID && env.AWS_SES_SECRET_ACCESS_KEY),
    // La dirección para el tema de SNS: lleva una clave, así que solo la ve un administrador, y en la pantalla (las
    // credenciales de integraciones no salen por Claude, docs/CLAUDE.md).
    sns_url: admin && hook && ctx.source !== 'mcp' ? `${(env.APP_URL ?? origin).replace(/\/$/, '')}/hooks/ses/${hook}` : null,
    faltan: await faltan(env, cfg),
    numeros: r, cuenta, frenos: FRENO, puede_cambiar: admin,
  };
}

// ---------- AWS: firma (Signature Version 4) ----------

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
async function hmac(key: ArrayBuffer | Uint8Array<ArrayBuffer>, s: string) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', k, enc.encode(s));
}
const uriEnc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

// La firma de AWS, sin red: separada para poder probarla con el ejemplo de la documentación de AWS.
export async function firmaV4(r: { method: string; url: string; headers: Record<string, string>; body: string; region: string; service: string;
  keyId: string; secret: string; amzDate: string }) {
  const u = new URL(r.url);
  const h: Record<string, string> = {};
  for (const [k, v] of Object.entries(r.headers)) h[k.toLowerCase()] = v.trim().replace(/\s+/g, ' ');
  h.host = u.host;
  const firmados = Object.keys(h).sort();
  const query = [...u.searchParams].map(([k, v]) => [uriEnc(k), uriEnc(v)]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`).join('&');
  const ruta = u.pathname.split('/').map((s) => uriEnc(decodeURIComponent(s))).join('/') || '/';
  const canonico = [r.method, ruta, query, firmados.map((k) => `${k}:${h[k]}\n`).join(''), firmados.join(';'), await sha256(r.body)].join('\n');
  const dia = r.amzDate.slice(0, 8);
  const alcance = `${dia}/${r.region}/${r.service}/aws4_request`;
  const aFirmar = ['AWS4-HMAC-SHA256', r.amzDate, alcance, await sha256(canonico)].join('\n');
  let k = await hmac(enc.encode(`AWS4${r.secret}`), dia);
  k = await hmac(k, r.region);
  k = await hmac(k, r.service);
  k = await hmac(k, 'aws4_request');
  const firma = hex(await hmac(k, aFirmar));
  return `AWS4-HMAC-SHA256 Credential=${r.keyId}/${alcance}, SignedHeaders=${firmados.join(';')}, Signature=${firma}`;
}

export class ErrorSes extends Error {
  constructor(public tipo: string, mensaje: string, public status: number) { super(`${tipo}: ${mensaje}`); }
  // Sin acuse de un POST no sabemos si SES ya aceptó el mail. Solo reencolar negativas explícitas.
  get incierto() { return this.status === 0 || this.status === 408 || this.status >= 500; }
  get reintentar() { return this.status === 429 || ['TooManyRequestsException', 'ThrottlingException', 'LimitExceededException'].includes(this.tipo); }
  // Para todo: la cuenta o la configuración no permiten mandar nada.
  get frenaTodo() {
    return ['SendingPausedException', 'AccountSuspendedException', 'MailFromDomainNotVerifiedException', 'NotFoundException'].includes(this.tipo)
      || this.status === 401 || this.status === 403;
  }
}

async function ses(env: Env, region: string, method: string, path: string, body?: unknown) {
  const base = (env.SES_API_URL ?? `https://email.${region}.amazonaws.com`).replace(/\/$/, '');
  const url = `${base}${path}`;
  const payload = body === undefined ? '' : JSON.stringify(body);
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
  const headers: Record<string, string> = { 'x-amz-date': amzDate, 'x-amz-content-sha256': await sha256(payload) };
  if (payload) headers['content-type'] = 'application/json';
  headers.authorization = await firmaV4({ method, url, headers, body: payload, region, service: 'ses', keyId: env.AWS_SES_ACCESS_KEY_ID!, secret: env.AWS_SES_SECRET_ACCESS_KEY!, amzDate });
  let res: Response, txt: string;
  try {
    res = await fetch(url, { method, headers, body: payload || undefined, signal: AbortSignal.timeout(15_000) });
    txt = await res.text();
  } catch (e) { throw new ErrorSes('Red', (e as Error).message, 0); }
  const j = parse<Record<string, unknown>>(txt, {});
  if (!res.ok) {
    const tipo = String(res.headers.get('x-amzn-errortype') ?? j.__type ?? j.code ?? j.Code ?? `HTTP${res.status}`).split(':')[0].split('#').pop()!;
    throw new ErrorSes(tipo, String(j.message ?? j.Message ?? txt.slice(0, 300)), res.status);
  }
  return j;
}

export async function cuentaSes(env: Env, region: string) {
  const a = await ses(env, region, 'GET', '/v2/email/account') as {
    ProductionAccessEnabled?: boolean; SendingEnabled?: boolean; EnforcementStatus?: string;
    SendQuota?: { Max24HourSend?: number; MaxSendRate?: number; SentLast24Hours?: number };
  };
  return {
    produccion: !!a.ProductionAccessEnabled, enviando: a.SendingEnabled !== false, estado: a.EnforcementStatus ?? null,
    max_24h: a.SendQuota?.Max24HourSend ?? null, por_segundo_max: a.SendQuota?.MaxSendRate ?? null, enviados_24h: a.SendQuota?.SentLast24Hours ?? null,
  };
}

// «Nombre» <dirección>, con el nombre codificado si tiene acentos (RFC 2047).
export function remitenteSes(nombre: string, email: string) {
  const n = nombre.replace(/["\r\n]/g, '').trim();
  if (!n) return email;
  // eslint-disable-next-line no-control-regex
  const ascii = /^[\x20-\x7e]*$/.test(n);
  const b64 = () => { let s = ''; for (const b of enc.encode(n)) s += String.fromCharCode(b); return btoa(s); };
  return `${ascii ? `"${n}"` : `=?UTF-8?B?${b64()}?=`} <${email}>`;
}

export interface MailSes { para: string; de: string; responder_a: string[]; asunto: string; html: string; texto: string;
  encabezados: { Name: string; Value: string }[]; etiquetas: { Name: string; Value: string }[] }
export async function mandarSes(env: Env, cfg: ConfigEnvio, m: MailSes) {
  const r = await ses(env, cfg.region, 'POST', '/v2/email/outbound-emails', {
    FromEmailAddress: m.de,
    Destination: { ToAddresses: [m.para] },
    ReplyToAddresses: m.responder_a,
    Content: { Simple: {
      Subject: { Data: m.asunto, Charset: 'UTF-8' },
      Body: { Html: { Data: m.html, Charset: 'UTF-8' }, Text: { Data: m.texto, Charset: 'UTF-8' } },
      Headers: m.encabezados,
    } },
    EmailTags: m.etiquetas,
    ...(cfg.config_set ? { ConfigurationSetName: cfg.config_set } : {}),
  });
  if (!r.MessageId) throw new ErrorSes('Sin acuse', 'SES no devolvió el identificador del mensaje.', 0);
  return String(r.MessageId);
}

// ---------- Links firmados de cada mail (baja, preferencias, catálogo) ----------

export async function claveLinks(env: Env) {
  const s = env.MK_SECRET ?? env.SESSION_SECRET;
  if (!s) throw new Error('Falta MK_SECRET para firmar los links de baja.');
  return crypto.subtle.importKey('raw', enc.encode(`mk-envio:${s}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}
const b64url = (b: ArrayBuffer) => { let s = ''; for (const x of new Uint8Array(b)) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
export async function tokenEnvio(env: Env, id: number) {
  return `${id}.${b64url(await crypto.subtle.sign('HMAC', await claveLinks(env), enc.encode(String(id)))).slice(0, 22)}`;
}
export async function idDeToken(env: Env, t: string) {
  const m = /^(\d{1,12})\.([A-Za-z0-9_-]{22})$/.exec(t ?? '');
  if (!m) return null;
  let bueno: string;
  try { bueno = await tokenEnvio(env, Number(m[1])); } catch { return null; }
  // Comparación sin cortar en la primera diferencia.
  let d = bueno.length ^ t.length;
  for (let i = 0; i < bueno.length; i++) d |= bueno.charCodeAt(i) ^ (t.charCodeAt(i) || 0);
  return d === 0 ? Number(m[1]) : null;
}
export const linksDe = (app: string, t: string) => ({
  baja: `${app}/d/mk/baja/${t}`,
  preferencias: `${app}/d/mk/p/${t}`,
  catalogo: (doc: number) => `${app}/d/mk/c/${t}/${doc}`,
});

// ---------- Lo que hace la persona desde el mail ----------

interface FilaEnvio { id: number; campana_id: number; email: string; contact_id: number | null }
async function envioDe(db: D1Database, id: number) {
  return db.prepare('SELECT id, campana_id, email, contact_id FROM mk_envios WHERE id = ?').bind(id).first<FilaEnvio>();
}
const histContacto = (db: D1Database, v: FilaEnvio, campo: string, antes: string | null, despues: string, motivo: string) =>
  db.prepare("INSERT INTO mk_historial (email, contact_id, campo, antes, despues, motivo, origen, user_id) VALUES (?, ?, ?, ?, ?, ?, 'contacto', NULL)")
    .bind(v.email, v.contact_id, campo, antes, despues, motivo);

// Baja de todo, desde el link o el botón de Gmail (BAJ-01): al instante y por mail, para todos los contactos con esa casilla.
export async function bajaDesdeMail(env: Env, id: number, como: 'link' | 'un_clic' | 'preferencias') {
  const db = env.DB;
  const v = await envioDe(db, id);
  if (!v) return false;
  const ya = await db.prepare('SELECT 1 FROM mk_supresion WHERE email = ?').bind(v.email).first();
  if (ya) return true;
  const detalle = { link: 'Desde el link «Darme de baja» del mail', un_clic: 'Con el botón de baja de su casilla (un clic)', preferencias: 'Desde «Elegir qué recibir»: sacó todos los temas' }[como];
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO mk_supresion (email, motivo, fuente, detalle, ocurrio_at, user_id) VALUES (?, 'baja', 'mail', ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), NULL)")
      .bind(v.email, `${detalle} (campaña ${v.campana_id}).`),
    histContacto(db, v, 'supresion', null, 'baja', `${detalle} (campaña ${v.campana_id}).`),
    db.prepare("INSERT INTO mk_ses_eventos (tipo, email, envio_id, detalle) VALUES ('Baja', ?, ?, ?)").bind(v.email, v.id, JSON.stringify({ como })),
  ]);
  return true;
}

async function contactosDe(db: D1Database, v: FilaEnvio) {
  const { results } = await db.prepare(`SELECT e.contact_id, e.temas FROM records r INDEXED BY records_contacto_mail_limpio CROSS JOIN mk_estado e ON e.contact_id = r.id
    WHERE r.object_type = 'contact' AND r.archived = 0 AND lower(trim(r.email)) = ?`).bind(v.email)
    .all<{ contact_id: number; temas: string }>();
  return results;
}

export async function preferencias(env: Env, id: number) {
  const db = env.DB;
  const v = await envioDe(db, id);
  if (!v) return null;
  const [temas, sup, filas] = await Promise.all([temasConfig(db), db.prepare('SELECT motivo FROM mk_supresion WHERE email = ?').bind(v.email).first<{ motivo: string }>(), contactosDe(db, v)]);
  const mios = new Set(filas.flatMap((f) => parse<string[]>(f.temas, [])));
  return { email: v.email, baja: !!sup, temas: temas.map((t) => ({ ...t, elegido: mios.has(t.clave) })) };
}

export async function guardarPreferencias(env: Env, id: number, elegidos: string[]) {
  const db = env.DB;
  const v = await envioDe(db, id);
  if (!v) return null;
  const validos = new Set((await temasConfig(db)).map((t) => t.clave));
  const temas = [...new Set(elegidos.filter((t) => validos.has(t)))];
  if (!temas.length) { await bajaDesdeMail(env, id, 'preferencias'); return preferencias(env, id); }
  const stmts: D1PreparedStatement[] = [];
  for (const f of await contactosDe(db, v)) {
    const antes = parse<string[]>(f.temas, []);
    if ([...antes].sort().join(',') === [...temas].sort().join(',')) continue;
    stmts.push(db.prepare("UPDATE mk_estado SET temas = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE contact_id = ? AND EXISTS (SELECT 1 FROM records WHERE id = ? AND lower(trim(email)) = ? AND archived = 0)").bind(JSON.stringify(temas), f.contact_id, f.contact_id, v.email));
    stmts.push(histContacto(db, { ...v, contact_id: f.contact_id }, 'temas', antes.join(', '), temas.join(', '), `Lo eligió desde el mail (campaña ${v.campana_id}).`));
  }
  if (stmts.length) await db.batch(stmts);
  return preferencias(env, id);
}

// El catálogo de un mail: a cada contacto, su propio enlace de Documentos (para ver quién lo leyó), creado la primera vez que
// hace clic. Lo crea a nombre de quien programó la campaña.
export async function enlaceCatalogo(env: Env, id: number, docId: number) {
  const db = env.DB;
  const v = await envioDe(db, id);
  if (!v) return null;
  const doc = await db.prepare("SELECT id FROM documents WHERE id = ? AND categoria = 'catalogo' AND archived_at IS NULL").bind(docId).first<{ id: number }>();
  if (!doc) return null;
  const ya = await db.prepare('SELECT token FROM document_links WHERE document_id = ? AND email = ? AND revocado_at IS NULL ORDER BY id DESC LIMIT 1')
    .bind(docId, v.email).first<{ token: string }>();
  if (ya) return ya.token;
  const c = await db.prepare('SELECT programada_por, user_id FROM mk_campanas WHERE id = ?').bind(v.campana_id).first<{ programada_por: number | null; user_id: number | null }>();
  const token = azar(22);
  await db.prepare(`INSERT INTO document_links (token, document_id, contact_id, email, nombre, created_by, pide_email, permite_descarga, vence_el)
    VALUES (?, ?, ?, ?, ?, ?, 0, 0, NULL)`).bind(token, docId, v.contact_id, v.email, `Campaña ${v.campana_id}`, c?.programada_por ?? c?.user_id ?? null).run();
  await db.prepare("INSERT INTO mk_ses_eventos (tipo, email, envio_id, detalle) VALUES ('Catalogo', ?, ?, ?)").bind(v.email, v.id, JSON.stringify({ documento: docId })).run();
  return token;
}

// ---------- Lo que avisa SES (por SNS) ----------

// Trae el certificado de firma de SNS (solo de una dirección de AWS) y lo cachea mientras viva el Worker: el mismo
// certificado firma muchos avisos, así no lo pedimos una y otra vez.
const certsSns = new Map<string, Promise<string>>();
function traerCertSns(url: string): Promise<string> {
  if (!certUrlDeAws(url)) return Promise.reject(new HttpError(400, 'La dirección del certificado no es de SNS.'));
  let p = certsSns.get(url);
  if (!p) {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`No pude traer el certificado de SNS (${r.status}).`);
      return r.text();
    }).catch((e) => { certsSns.delete(url); throw e; }); // si falla, no cacheamos el error
    certsSns.set(url, p);
  }
  return p;
}

export async function recibirSes(env: Env, clave: string, cuerpo: string) {
  const db = env.DB;
  const cfg = await leerEnvio(db);
  if (!cfg.hook || clave !== cfg.hook) throw new HttpError(404, 'No existe.');
  const msg = parse<Record<string, string>>(cuerpo, {});
  if (cfg.topic_arn && msg.TopicArn !== cfg.topic_arn) throw new HttpError(403, 'Ese tema de SNS no es el configurado.');
  // Comprobar que el aviso viene de verdad de AWS (firma de SNS). En local (DEV_USER_EMAIL) no, porque las pruebas
  // simulan los avisos sin poder firmarlos. Si no se puede traer el certificado, firmaValida tira error -> el webhook
  // contesta 500 y SNS reintenta (durante horas): no se pierde ningún rebote real.
  const tipoFirmado = ['Notification', 'SubscriptionConfirmation', 'UnsubscribeConfirmation'].includes(msg.Type ?? '');
  if (!env.DEV_USER_EMAIL && tipoFirmado) {
    if (!(await firmaValida(msg as MensajeSns, traerCertSns))) throw new HttpError(403, 'La firma del aviso no es válida.');
  }
  if (msg.Type === 'SubscriptionConfirmation') {
    // Confirmar la suscripción: solo a una dirección de SNS de AWS (o la de las pruebas).
    const u = new URL(msg.SubscribeURL ?? 'http://x');
    const deAws = u.protocol === 'https:' && /^sns\.[a-z0-9-]+\.amazonaws\.com$/.test(u.hostname);
    const dePrueba = !!env.SES_API_URL && u.origin === new URL(env.SES_API_URL).origin;
    if (!deAws && !dePrueba) throw new HttpError(400, 'La dirección para confirmar no es de SNS.');
    const r = await fetch(u.toString());
    await db.prepare("INSERT INTO mk_ses_eventos (tipo, detalle) VALUES ('Suscripcion', ?)").bind(JSON.stringify({ tema: msg.TopicArn, ok: r.ok })).run();
    return { confirmada: r.ok };
  }
  if (msg.Type !== 'Notification') return { ignorado: msg.Type ?? 'sin tipo' };
  return procesarEvento(db, parse<EventoSes>(msg.Message, {}));
}

interface EventoSes {
  eventType?: string; notificationType?: string;
  mail?: { messageId?: string; destination?: string[]; tags?: Record<string, string[]> };
  bounce?: { bounceType?: string; bounceSubType?: string; bouncedRecipients?: { emailAddress?: string; diagnosticCode?: string }[] };
  complaint?: { complainedRecipients?: { emailAddress?: string }[]; complaintFeedbackType?: string };
  reject?: { reason?: string };
}

export async function procesarEvento(db: D1Database, ev: EventoSes) {
  const tipo = String(ev.eventType ?? ev.notificationType ?? 'Desconocido');
  const mensajeId = ev.mail?.messageId ?? null;
  const tag = Number(ev.mail?.tags?.envio?.[0]);
  const v = Number.isInteger(tag) && tag > 0
    ? await db.prepare('SELECT id, campana_id, email, contact_id FROM mk_envios WHERE id = ?').bind(tag).first<FilaEnvio>()
    : mensajeId ? await db.prepare('SELECT id, campana_id, email, contact_id FROM mk_envios WHERE mensaje_id = ?').bind(mensajeId).first<FilaEnvio>() : null;
  const ts = new Date().toISOString();
  const stmts: D1PreparedStatement[] = [];
  const registrar = (email: string | null, detalle: unknown) =>
    stmts.push(db.prepare('INSERT INTO mk_ses_eventos (tipo, email, mensaje_id, envio_id, detalle) VALUES (?, ?, ?, ?, ?)')
      .bind(tipo, email, mensajeId, v?.id ?? null, JSON.stringify(detalle).slice(0, 4000)));
  // El historial antes que la supresión: su NOT EXISTS mira si ya estaba (un rebote repetido no se anota dos veces).
  const suprimir = (email: string, motivo: 'rebote_duro' | 'queja', detalle: string) => {
    stmts.push(db.prepare(`INSERT INTO mk_historial (email, contact_id, campo, antes, despues, motivo, origen, user_id)
      SELECT ?, ?, 'supresion', NULL, ?, ?, 'ses', NULL WHERE NOT EXISTS (SELECT 1 FROM mk_supresion WHERE email = ?)`)
      .bind(email, v && v.email === email ? v.contact_id : null, motivo, detalle, email));
    stmts.push(db.prepare("INSERT OR IGNORE INTO mk_supresion (email, motivo, fuente, detalle, ocurrio_at, user_id) VALUES (?, ?, 'ses', ?, ?, NULL)").bind(email, motivo, detalle, ts));
  };
  // Un aviso concluyente puede llegar antes de guardar el resultado local o después de perder el acuse.
  if (v && ['Delivery', 'Complaint', 'Bounce', 'Send'].includes(tipo)) {
    stmts.push(db.prepare(`UPDATE mk_envios SET estado = 'enviado', mensaje_id = COALESCE(mensaje_id, ?), error = NULL
      WHERE id = ? AND estado IN ('dudoso', 'enviando')`).bind(mensajeId, v.id));
  }
  if (tipo === 'Bounce') {
    const b = ev.bounce ?? {};
    for (const r of b.bouncedRecipients ?? [{ emailAddress: v?.email }]) {
      const email = normEmail(r.emailAddress ?? v?.email);
      registrar(email || null, { tipo: b.bounceType, subtipo: b.bounceSubType, diagnostico: r.diagnosticCode });
      if (email && b.bounceType === 'Permanent') {
        suprimir(email, 'rebote_duro', `Rebote duro (${b.bounceSubType ?? 'General'})${r.diagnosticCode ? `: ${r.diagnosticCode.slice(0, 200)}` : ''}`);
      }
    }
    if (v) stmts.push(db.prepare('UPDATE mk_envios SET rebote = ? WHERE id = ?').bind(b.bounceType ?? 'Undetermined', v.id));
  } else if (tipo === 'Complaint') {
    // Los proveedores suelen tapar la dirección de quien se quejó: entonces vale la del envío.
    const quienes = (ev.complaint?.complainedRecipients ?? []).map((r) => normEmail(r.emailAddress)).filter((e) => emailValido(e));
    for (const email of quienes.length ? quienes : v ? [v.email] : []) {
      registrar(email, { tipo: ev.complaint?.complaintFeedbackType ?? null });
      suprimir(email, 'queja', 'Marcó el mail como spam.');
    }
    if (v) stmts.push(db.prepare('UPDATE mk_envios SET queja_at = ? WHERE id = ?').bind(ts, v.id));
  } else if (tipo === 'Delivery') {
    registrar(v?.email ?? null, {});
    if (v) stmts.push(db.prepare('UPDATE mk_envios SET entregado_at = COALESCE(entregado_at, ?) WHERE id = ?').bind(ts, v.id), ...revisarAutomaticos(db, v.id));
  } else if (tipo === 'Reject') {
    registrar(v?.email ?? null, ev.reject ?? {});
    if (v) stmts.push(db.prepare("UPDATE mk_envios SET estado = 'error', error = ? WHERE id = ?").bind(`SES lo rechazó: ${ev.reject?.reason ?? 'sin motivo'}`, v.id));
  } else registrar(v?.email ?? ev.mail?.destination?.[0] ?? null, {});
  if (stmts.length) await db.batch(stmts);
  return { tipo, envio: v?.id ?? null };
}

// ---------- Las páginas de la persona (sin login) ----------

const escH = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export function paginaPreferencias(p: { email: string; baja: boolean; temas: { clave: string; nombre: string; elegido: boolean }[] } | null, o: { accion: string; pedirBaja?: boolean; listo?: string }) {
  const cuerpo = !p
    ? '<h1>Este link no sirve</h1><p>Puede que esté cortado. Si querés darte de baja, respondé el mail y te sacamos a mano.</p>'
    : p.baja
      ? `<h1>Listo, no te vamos a mandar más mails de marketing</h1><p>${escH(p.email)} quedó fuera de nuestra lista. Los mails de tu comercial sobre tus pedidos te siguen llegando.</p>`
      : `<h1>Tus mails de ${EMPRESA.nombre}</h1>
        ${o.listo ? `<p class="ok">${escH(o.listo)}</p>` : ''}
        <p>Para <strong>${escH(p.email)}</strong>. Elegí sobre qué querés que te escribamos:</p>
        <form method="post" action="${escH(o.accion)}">
          ${p.temas.map((t) => `<label><input type="checkbox" name="tema" value="${escH(t.clave)}"${t.elegido ? ' checked' : ''}> ${escH(t.nombre)}</label>`).join('')}
          <button type="submit" name="accion" value="temas">Guardar</button>
        </form>
        <form method="post" action="${escH(o.accion)}" class="baja${o.pedirBaja ? ' foco' : ''}">
          <p>${o.pedirBaja ? '¿Querés dejar de recibir todos nuestros mails de marketing?' : 'O si preferís no recibir nada:'}</p>
          <button type="submit" name="accion" value="baja">Darme de baja de todo</button>
        </form>`;
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Tus mails de ${EMPRESA.nombre}</title>
<style>body{margin:0;background:#f2f3f7;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1f2333}
main{max-width:480px;margin:40px auto;background:#fff;border-radius:14px;padding:28px 24px;border-top:6px solid ${EMPRESA.colores.acento}}
h1{font-size:22px;color:${EMPRESA.colores.principal};margin:0 0 14px}p{line-height:1.5}label{display:block;padding:8px 0;font-size:16px}
button{margin-top:12px;background:${EMPRESA.colores.boton};color:#fff;border:0;border-radius:8px;padding:12px 20px;font-size:16px;cursor:pointer}
.baja{margin-top:28px;padding-top:18px;border-top:1px solid #e3e5ec}.baja button{background:#fff;color:${EMPRESA.colores.boton};border:1px solid ${EMPRESA.colores.boton}}
.foco{border-top:0;margin-top:8px;padding:16px;background:#f7f8fb;border-radius:10px}.foco button{background:${EMPRESA.colores.boton};color:#fff}.ok{color:#2f6b10}
@media (max-width:520px){main{margin:0;border-radius:0}}</style></head>
<body><main>${cuerpo}</main></body></html>`;
}
