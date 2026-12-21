import type { Ctx, Env, User } from './env';
import { HttpError } from './env';
import { esMarketing } from './alcance';
import { idDeToken } from './envio';
import { vistaPrevia, type Plantilla } from './plantillas';

// Email marketing, parte 7 (docs/EMAIL-MARKETING.md): aperturas y clics, medidos por el propio Hub (Rodrigo eligió esto el
// 21/12/2026 en lugar de prender el seguimiento de SES: los links no pasan por un dominio de Amazon y se pueden separar los
// clics de los antivirus).
//
// - Cada mail real (no las pruebas ni la vista previa) lleva un píxel de 1×1 (/d/mk/o/<token>.gif) y cada link pasa por
//   /d/mk/l/<token>/<n>/<firma>?u=<destino>, que anota el clic y manda a destino. La firma (HMAC con MK_SECRET) ata el
//   destino al mail: nadie puede usar el Hub para redirigir a otro lado. El link de baja y el de preferencias no se tocan.
// - De dónde vino cada apertura o clic: «persona»; «apple» (Apple Mail baja las imágenes de todos los mails solo, con lo que
//   la apertura es estimada); «escaner» (antivirus, vistas previas y programas que abren y prueban todos los links en
//   segundos: no cuentan). La redirección nunca falla aunque la base esté ocupada: anotar va aparte.
// - La llave «Medir aperturas y clics» (prendida de entrada) la cambia un administrador; apagada, los mails salen sin píxel ni
//   links del Hub. Si está prendida, el pie del mail lo dice (ley 25.326: la persona sabe qué se registra).
//
// Quién: ven las métricas Admin y Marketing, igual que las campañas.

const enc = new TextEncoder();
const puedeVer = (u: User) => u.role === 'admin' || esMarketing(u);

// ---------- La llave ----------

export async function leerSeguimiento(db: D1Database) {
  const r = await db.prepare("SELECT value FROM settings WHERE key = 'mk_seguimiento'").first<{ value: string }>();
  return r?.value !== '0';
}

export async function verSeguimiento(db: D1Database, ctx: Ctx) {
  if (!puedeVer(ctx.user)) throw new HttpError(403, 'Esto es de Marketing y los administradores.');
  return { prendido: await leerSeguimiento(db), puede_cambiar: ctx.user.role === 'admin' && !ctx.realUser };
}

export async function guardarSeguimiento(db: D1Database, ctx: Ctx, body: { prendido?: unknown }) {
  if (ctx.user.role !== 'admin') throw new HttpError(403, 'La medición de aperturas y clics la prende o apaga un administrador.');
  if (typeof body.prendido !== 'boolean') throw new HttpError(400, 'Mandá prendido: true o false.');
  const antes = await leerSeguimiento(db);
  if (antes !== body.prendido) {
    await db.batch([
      db.prepare("INSERT INTO settings (key, value) VALUES ('mk_seguimiento', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(body.prendido ? '1' : '0'),
      db.prepare("INSERT INTO mk_config_cambios (clave, antes, despues, user_id) VALUES ('mk_seguimiento', ?, ?, ?)").bind(String(antes), String(body.prendido), ctx.user.id),
    ]);
  }
  return verSeguimiento(db, ctx);
}

// ---------- Los links y el píxel de cada mail ----------

async function clave(env: Env) {
  const s = env.MK_SECRET ?? env.SESSION_SECRET;
  if (!s) throw new Error('Falta MK_SECRET para firmar los links.');
  return crypto.subtle.importKey('raw', enc.encode(`mk-seguimiento:${s}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}
const b64url = (b: ArrayBuffer) => { let s = ''; for (const x of new Uint8Array(b)) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
async function firma(k: CryptoKey, id: number, n: number, url: string) {
  return b64url(await crypto.subtle.sign('HMAC', k, enc.encode(`${id}|${n}|${url}`))).slice(0, 16);
}
function igual(a: string, b: string) {
  let d = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ (b.charCodeAt(i) || 0);
  return d === 0;
}

// Pasa los links del HTML por el Hub y suma el píxel. `token`: el del envío (tokenEnvio). `salvo`: los que no se tocan
// (baja y preferencias). El texto plano queda igual: los clics desde ahí no se cuentan.
export async function conSeguimiento(env: Env, app: string, envioId: number, token: string, html: string, salvo: string[]) {
  const k = await clave(env);
  const partes: (string | Promise<string>)[] = [];
  let n = 0;
  let desde = 0;
  for (const m of html.matchAll(/href="(https:\/\/[^"]+)"/g)) {
    const raw = m[1].replace(/&amp;/g, '&');
    partes.push(html.slice(desde, m.index));
    desde = m.index! + m[0].length;
    if (salvo.some((s) => raw.startsWith(s))) { partes.push(m[0]); continue; }
    const i = ++n;
    partes.push(firma(k, envioId, i, raw).then((f) =>
      `href="${`${app}/d/mk/l/${token}/${i}/${f}?u=${encodeURIComponent(raw)}`.replace(/&/g, '&amp;')}"`));
  }
  partes.push(html.slice(desde));
  let out = (await Promise.all(partes)).join('');
  const pixel = `<img src="${app}/d/mk/o/${token}.gif" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0;overflow:hidden">`;
  const fin = out.lastIndexOf('</body>');
  out = fin >= 0 ? `${out.slice(0, fin)}${pixel}${out.slice(fin)}` : out + pixel;
  return out;
}

// ---------- Lo que llega desde el mail ----------

export interface Visita { metodo: string; ua: string; asn?: number }

// Antivirus, filtros de correo y programas: abren y prueban los links solos. Lista corta y conservadora.
const ESCANER = /bot\b|crawler|spider|python|curl|wget|java\/|go-http|okhttp|headless|phantom|barracuda|mimecast|proofpoint|symantec|trend ?micro|forcepoint|zscaler|cisco|ironport|fortinet|sophos|safelinks|scanner|linkpreview|preview|slackbot|whatsapp|facebookexternalhit|microsoft office|ms-office|outlook-ios-linkpreview/i;
const ASN_APPLE = new Set([714, 6185]);

export function clasificar(tipo: 'apertura' | 'clic', v: Visita, segundosDesdeEnvio: number | null): 'persona' | 'apple' | 'escaner' {
  if (v.metodo === 'HEAD') return 'escaner';
  const ua = v.ua.trim();
  if (!ua || ESCANER.test(ua)) return 'escaner';
  if (tipo === 'clic' && segundosDesdeEnvio != null && segundosDesdeEnvio < 10) return 'escaner';
  if (tipo === 'apertura' && (ASN_APPLE.has(v.asn ?? 0) || ua === 'Mozilla/5.0')) return 'apple';
  return 'persona';
}

interface FilaEnvio { id: number; campana_id: number; enviado_at: string | null }
const envio = (db: D1Database, id: number) =>
  db.prepare("SELECT id, campana_id, enviado_at FROM mk_envios WHERE id = ? AND estado IN ('enviado', 'dudoso')").bind(id).first<FilaEnvio>();
const segundos = (desde: string | null) => (desde ? (Date.now() - Date.parse(desde)) / 1000 : null);

// El píxel. Una apertura por minuto y por mail alcanza (los lectores piden la imagen varias veces).
export async function registrarApertura(env: Env, token: string, v: Visita) {
  const id = await idDeToken(env, token);
  if (!id) return;
  const db = env.DB;
  const e = await envio(db, id);
  if (!e) return;
  const origen = clasificar('apertura', v, segundos(e.enviado_at));
  const ts = new Date().toISOString();
  const stmts = [db.prepare(`INSERT INTO mk_interacciones (envio_id, campana_id, tipo, origen, ua, created_at)
    SELECT ?1, ?2, 'apertura', ?3, ?4, ?5 WHERE NOT EXISTS (SELECT 1 FROM mk_interacciones WHERE envio_id = ?1 AND tipo = 'apertura' AND created_at > ?6)`)
    .bind(e.id, e.campana_id, origen, v.ua.slice(0, 200), ts, new Date(Date.now() - 60_000).toISOString())];
  if (origen !== 'escaner') stmts.push(db.prepare('UPDATE mk_envios SET abierto_at = COALESCE(abierto_at, ?) WHERE id = ?').bind(ts, e.id));
  await db.batch(stmts);
}

// El clic: devuelve a dónde ir (o null si el link no es válido). La firma se controla antes de tocar la base; anotar va
// aparte (`anotar`), para que la persona llegue aunque la base esté ocupada.
export async function destinoDeClic(env: Env, token: string, n: number, f: string, url: string) {
  const id = await idDeToken(env, token);
  if (!id || !Number.isInteger(n) || n < 1 || !/^https:\/\//.test(url)) return null;
  if (!igual(await firma(await clave(env), id, n, url), f)) return null;
  return { id, url };
}

export async function registrarClic(env: Env, id: number, n: number, url: string, v: Visita) {
  const db = env.DB;
  const e = await envio(db, id);
  if (!e) return;
  let origen = clasificar('clic', v, segundos(e.enviado_at));
  // Muchos links distintos del mismo mail en pocos segundos: es un programa probándolos.
  if (origen === 'persona') {
    const r = await db.prepare("SELECT COUNT(DISTINCT n) AS c FROM mk_interacciones WHERE envio_id = ? AND tipo = 'clic' AND n <> ? AND created_at > ?")
      .bind(e.id, n, new Date(Date.now() - 5_000).toISOString()).first<{ c: number }>();
    if ((r?.c ?? 0) >= 2) origen = 'escaner';
  }
  const ts = new Date().toISOString();
  const stmts = [db.prepare("INSERT INTO mk_interacciones (envio_id, campana_id, tipo, n, url, origen, ua, created_at) VALUES (?, ?, 'clic', ?, ?, ?, ?, ?)")
    .bind(e.id, e.campana_id, n, url.slice(0, 2000), origen, v.ua.slice(0, 200), ts)];
  if (origen === 'persona') stmts.push(db.prepare('UPDATE mk_envios SET clic_at = COALESCE(clic_at, ?), abierto_at = COALESCE(abierto_at, ?) WHERE id = ?').bind(ts, ts, e.id));
  await db.batch(stmts);
}

// GIF transparente de 1×1.
export const PIXEL = Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'), (c) => c.charCodeAt(0));

// ---------- Las métricas de una campaña ----------

const sinUtm = (u: string) => { try { const x = new URL(u); for (const k of [...x.searchParams.keys()]) if (k.startsWith('utm_')) x.searchParams.delete(k); return x.toString(); } catch { return u; } };
// La clave de un link para juntar sus clics y ubicarlo en el mail (mapa de calor): el destino sin UTM, y los catálogos por
// su documento (cada persona tiene su propio link de catálogo). Igual que claveLink en web/src/pages/CampanaMetricas.tsx.
export function claveLink(u: string) {
  const cat = /\/d\/mk\/c\/[^/]+\/(\d+)(?:[?#]|$)/.exec(u);
  return cat ? `catalogo:${cat[1]}` : sinUtm(u);
}

export async function metricasCampana(db: D1Database, ctx: Ctx, id: number) {
  if (!puedeVer(ctx.user)) throw new HttpError(403, 'Las campañas son de Marketing y los administradores.');
  const c = await db.prepare('SELECT id, iniciada_at FROM mk_campanas WHERE id = ? AND archivado_at IS NULL').bind(id).first<{ id: number; iniciada_at: string | null }>();
  if (!c) throw new HttpError(404, 'No existe esa campaña.');
  const [t, aperturasApple, links, horas, bajas, seguimiento] = await Promise.all([
    db.prepare(`SELECT COUNT(*) AS enviados, COUNT(entregado_at) AS entregados, COUNT(abierto_at) AS abrieron, COUNT(clic_at) AS clickearon,
        SUM(rebote = 'Permanent') AS rebotes, COUNT(queja_at) AS quejas
      FROM mk_envios WHERE campana_id = ? AND estado IN ('enviado', 'dudoso')`).bind(id)
      .first<{ enviados: number; entregados: number; abrieron: number; clickearon: number; rebotes: number | null; quejas: number }>(),
    // Abrieron solo por Apple Mail (sin otra apertura ni clic): la parte estimada.
    db.prepare(`SELECT COUNT(*) AS c FROM mk_envios v WHERE v.campana_id = ? AND v.abierto_at IS NOT NULL AND v.clic_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM mk_interacciones i WHERE i.envio_id = v.id AND i.tipo = 'apertura' AND i.origen = 'persona')`).bind(id).first<{ c: number }>(),
    db.prepare(`SELECT n, url, COUNT(*) AS clics, COUNT(DISTINCT envio_id) AS personas FROM mk_interacciones
      WHERE campana_id = ? AND tipo = 'clic' AND origen = 'persona' GROUP BY n, url ORDER BY n`).bind(id)
      .all<{ n: number; url: string; clics: number; personas: number }>(),
    db.prepare(`SELECT substr(created_at, 1, 13) AS hora, SUM(tipo = 'apertura') AS aperturas, SUM(tipo = 'clic') AS clics FROM mk_interacciones
      WHERE campana_id = ? AND origen <> 'escaner' GROUP BY hora ORDER BY hora`).bind(id).all<{ hora: string; aperturas: number; clics: number }>(),
    db.prepare("SELECT COUNT(DISTINCT e.envio_id) AS c FROM mk_ses_eventos e JOIN mk_envios v ON v.id = e.envio_id WHERE v.campana_id = ? AND e.tipo = 'Baja'").bind(id).first<{ c: number }>(),
    leerSeguimiento(db),
  ]);
  const escaner = await db.prepare("SELECT COUNT(*) AS c FROM mk_interacciones WHERE campana_id = ? AND origen = 'escaner'").bind(id).first<{ c: number }>();
  // Un mismo link puede aparecer con distinto n si el mail cambia por persona (bloques condicionales): se juntan por destino.
  const porDestino = new Map<string, { clave: string; url: string; n: number; clics: number; personas: number }>();
  for (const l of links.results) {
    const k = claveLink(l.url);
    const x = porDestino.get(k) ?? { clave: k, url: sinUtm(l.url), n: l.n, clics: 0, personas: 0 };
    x.clics += l.clics; x.personas += l.personas; x.n = Math.min(x.n, l.n);
    porDestino.set(k, x);
  }
  const clics = links.results.reduce((s, l) => s + l.clics, 0);
  const entregados = t?.entregados ?? 0;
  const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null);
  return {
    seguimiento,
    enviados: t?.enviados ?? 0,
    entregados,
    abrieron: t?.abrieron ?? 0,
    abrieron_solo_apple: aperturasApple?.c ?? 0,
    clickearon: t?.clickearon ?? 0,
    clics,
    tasa_apertura: pct(t?.abrieron ?? 0, entregados),
    ctr: pct(t?.clickearon ?? 0, entregados),
    ctor: pct(t?.clickearon ?? 0, t?.abrieron ?? 0),
    rebotes: t?.rebotes ?? 0,
    quejas: t?.quejas ?? 0,
    bajas: bajas?.c ?? 0,
    descartados_antivirus: escaner?.c ?? 0,
    links: [...porDestino.values()].sort((a, b) => a.n - b.n),
    por_hora: horas.results,
  };
}

// Quiénes abrieron, clickearon o no abrieron, con su contacto. que: clic | apertura | sin_abrir.
export async function quienesCampana(db: D1Database, ctx: Ctx, id: number, q: { que?: string; limite?: number }) {
  if (!puedeVer(ctx.user)) throw new HttpError(403, 'Las campañas son de Marketing y los administradores.');
  const que = q.que ?? 'clic';
  const cond = { clic: 'v.clic_at IS NOT NULL', apertura: 'v.abierto_at IS NOT NULL', sin_abrir: 'v.abierto_at IS NULL AND v.entregado_at IS NOT NULL' }[que];
  if (!cond) throw new HttpError(400, 'que va como clic, apertura o sin_abrir.');
  const limite = Math.min(Math.max(Number(q.limite) || 200, 1), 500);
  const { results } = await db.prepare(`SELECT v.id AS envio_id, v.email, v.contact_id, r.name, u.name AS comercial, v.abierto_at, v.clic_at,
      (SELECT COUNT(*) FROM mk_interacciones i WHERE i.envio_id = v.id AND i.tipo = 'clic' AND i.origen = 'persona') AS clics,
      (SELECT json_group_array(DISTINCT i.url) FROM mk_interacciones i WHERE i.envio_id = v.id AND i.tipo = 'clic' AND i.origen = 'persona') AS links
    FROM mk_envios v LEFT JOIN records r ON r.id = v.contact_id LEFT JOIN users u ON u.id = r.owner_id
    WHERE v.campana_id = ? AND v.estado IN ('enviado', 'dudoso') AND ${cond}
    ORDER BY ${que === 'sin_abrir' ? 'v.id' : que === 'clic' ? 'v.clic_at' : 'v.abierto_at'} LIMIT ${limite}`).bind(id)
    .all<{ envio_id: number; email: string; contact_id: number | null; name: string | null; comercial: string | null; abierto_at: string | null; clic_at: string | null; clics: number; links: string }>();
  return { quienes: results.map((x) => ({ ...x, links: (JSON.parse(x.links || '[]') as string[]).map(sinUtm) })) };
}

// El mail de la campaña para el mapa de calor: como en la vista previa con datos de ejemplo (todo lo condicional a la vista),
// con los links de catálogo marcados para poder ubicarlos. Los clics se cruzan en la pantalla por claveLink.
export async function mapaCampana(db: D1Database, ctx: Ctx, origin: string, id: number) {
  if (!puedeVer(ctx.user)) throw new HttpError(403, 'Las campañas son de Marketing y los administradores.');
  const c = await db.prepare('SELECT asunto, preheader, bloques FROM mk_campanas WHERE id = ? AND archivado_at IS NULL').bind(id)
    .first<{ asunto: string; preheader: string; bloques: string }>();
  if (!c) throw new HttpError(404, 'No existe esa campaña.');
  let bloques: unknown[] = [];
  try { bloques = JSON.parse(c.bloques); } catch { /* sin bloques */ }
  const v = await vistaPrevia(db, ctx, origin, { asunto: c.asunto, preheader: c.preheader, bloques: bloques as Plantilla['bloques'], catalogos_marcados: true });
  return { html: v.html };
}

// ---------- Qué salió de la campaña ----------

// De quienes clickearon: conversaciones de WhatsApp (Darwin) en los 7 días después del clic, y negocios y pedidos nuevos
// (del contacto o de su empresa) en los 30 días. Es lo que pasó después, no prueba que haya sido por el mail. Los pedidos
// (y sus montos) los ve solo Admin: Marketing no ve pedidos ni ventas (alcance.ts).
export async function queSalioCampana(db: D1Database, ctx: Ctx, id: number) {
  if (!puedeVer(ctx.user)) throw new HttpError(403, 'Las campañas son de Marketing y los administradores.');
  const verPedidos = ctx.user.role === 'admin';
  const clics = `cl AS (SELECT contact_id, clic_at FROM mk_envios WHERE campana_id = ?1 AND clic_at IS NOT NULL AND contact_id IS NOT NULL),
    de AS (SELECT contact_id, clic_at, contact_id AS duenio FROM cl
      UNION SELECT cl.contact_id, cl.clic_at, a.to_id FROM cl JOIN associations a ON a.from_id = cl.contact_id AND a.to_type = 'company')`;
  const nuevos = (tipo: 'deal' | 'order') => db.prepare(`WITH ${clics}
    SELECT r.id, r.name, r.amount, r.created_at, MIN(c.name) AS contacto FROM de
      JOIN associations x ON x.from_id = de.duenio AND x.to_type = ?2
      JOIN records r ON r.id = x.to_id AND r.archived = 0 AND r.object_type = ?2
      LEFT JOIN records c ON c.id = de.contact_id
    WHERE r.created_at >= de.clic_at AND r.created_at <= strftime('%Y-%m-%dT%H:%M:%fZ', de.clic_at, '+30 days')
    GROUP BY r.id ORDER BY r.created_at LIMIT 200`).bind(id, tipo)
    .all<{ id: number; name: string; amount: number | null; created_at: string; contacto: string | null }>();
  const [wa, negocios, pedidos, base] = await Promise.all([
    db.prepare(`WITH ${clics}
      SELECT DISTINCT cl.contact_id, c.name FROM cl JOIN darwin_conversaciones dc ON dc.contact_id = cl.contact_id
        LEFT JOIN records c ON c.id = cl.contact_id
      WHERE COALESCE(dc.ultima_respuesta_cliente, dc.abierta_at) >= cl.clic_at
        AND COALESCE(dc.ultima_respuesta_cliente, dc.abierta_at) <= strftime('%Y-%m-%dT%H:%M:%fZ', cl.clic_at, '+7 days') LIMIT 200`).bind(id)
      .all<{ contact_id: number; name: string | null }>(),
    nuevos('deal'),
    verPedidos ? nuevos('order') : Promise.resolve(null),
    db.prepare('SELECT COUNT(*) AS c FROM mk_envios WHERE campana_id = ? AND clic_at IS NOT NULL').bind(id).first<{ c: number }>(),
  ]);
  const suma = (xs: { amount: number | null }[]) => xs.reduce((s, x) => s + (x.amount ?? 0), 0);
  return {
    clickearon: base?.c ?? 0,
    whatsapp: { cantidad: wa.results.length, contactos: wa.results },
    negocios: { cantidad: negocios.results.length, monto: suma(negocios.results), lista: negocios.results },
    pedidos: pedidos ? { cantidad: pedidos.results.length, monto: suma(pedidos.results), lista: pedidos.results } : null,
    ventanas: { whatsapp_dias: 7, negocios_dias: 30 },
  };
}
