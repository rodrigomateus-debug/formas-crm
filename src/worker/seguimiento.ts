import type { Ctx, Env, User } from './env';
import { HttpError } from './env';
import { esMarketing } from './alcance';
import { idDeToken } from './envio';
import { PERSONALES } from './marketing';
import { vistaPrevia, type Plantilla } from './plantillas';

// Email marketing, parte 7 (docs/EMAIL-MARKETING.md): aperturas y clics, medidos por el propio Hub (Rodrigo eligió esto el
// 21/12/2026 en lugar de prender el seguimiento de SES: los links no pasan por un dominio de Amazon y se pueden separar los
// clics de los antivirus).
//
// - Cada mail real (no las pruebas ni la vista previa) lleva un píxel de 1×1 (/d/mk/o/<token>.gif) y cada link pasa por
//   /d/mk/l/<token>/<n>/<firma>?u=<destino>, que anota el clic y manda a destino. La firma (HMAC con MK_SECRET) ata el
//   destino al mail: nadie puede usar el Hub para redirigir a otro lado. El link de baja y el de preferencias no se tocan.
// - De dónde vino cada apertura o clic: «persona»; «apple» (Apple Mail baja las imágenes de todos los mails solo, con lo que
//   la apertura es estimada); «escaner» (antivirus, vistas previas y programas que abren y prueban todos los links solos: no
//   cuentan); «dudoso» (un clic que puede ser de un antivirus: aparte, «Por confirmar»). Los filtros de correo usan un
//   navegador común, así que se reconocen por cómo actúan: ver revisarAutomaticos.
//   La redirección nunca falla aunque la base esté ocupada: anotar va aparte.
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
// Un filtro de correo abre el mail y toca sus links ni bien llega, con un navegador común: en la primera campaña medida
// (23/12/2026, 200 mails) hubo 485 clics, casi todos en los primeros 2 minutos. Eso no cuenta; si después la persona vuelve a
// abrir o toca un link, eso sí.
const SEG_FILTRO = 120;
// Dos links distintos del mismo mail con menos de esto entre uno y otro: un programa que los prueba todos.
const SEG_ENTRE_LINKS = 10;
// Entre los 2 y los 10 minutos un clic puede ser de un filtro lento o de una persona rápida: el tiempo solo no alcanza. Con
// otra señal (ver revisarAutomaticos) queda «Por confirmar»: no suma en «Clickearon» y se ve quién es.
const SEG_DUDA = 600;
const SEG_JUNTOS = 120;    // dos personas de la misma empresa con menos de esto entre sus clics
const RED_MAILS = 3;       // en cuántos mails de la campaña tiene que haber actuado como antivirus una red para desconfiar
const ASN_APPLE = new Set([714, 6185]);

export function clasificar(tipo: 'apertura' | 'clic', v: Visita, segundosDesdeEnvio: number | null): 'persona' | 'apple' | 'escaner' {
  if (v.metodo === 'HEAD') return 'escaner';
  const ua = v.ua.trim();
  if (!ua || ESCANER.test(ua)) return 'escaner';
  if (segundosDesdeEnvio != null && segundosDesdeEnvio < SEG_FILTRO) return 'escaner';
  if (tipo === 'apertura' && (ASN_APPLE.has(v.asn ?? 0) || ua === 'Mozilla/5.0')) return 'apple';
  return 'persona';
}

interface FilaEnvio { id: number; campana_id: number; enviado_at: string | null; entregado_at: string | null }
const envio = (db: D1Database, id: number) =>
  db.prepare("SELECT id, campana_id, enviado_at, entregado_at FROM mk_envios WHERE id = ? AND estado IN ('enviado', 'dudoso')").bind(id).first<FilaEnvio>();
const segundos = (desde: string | null) => (desde ? (Date.now() - Date.parse(desde)) / 1000 : null);

// Lo que recién se sabe después: el segundo link tocado delata también al primero, y el aviso de entrega de SES puede llegar
// más tarde que la visita del filtro. Vuelve a mirar todo lo de un mail y deja en mk_envios la primera apertura y el primer
// clic de verdad. Va después de anotar (acá) y al llegar la entrega (envio.ts). La misma regla corrió sobre lo viejo en las
// migraciones 0222 y 0223.
//
// Un clic de entre 2 y 10 minutos queda «dudoso» si además: no hubo antes una apertura del mail, o vino de una red que ya
// actuó como antivirus en otros mails de la campaña, o alguien más del mismo dominio (no Gmail y similares) tocó un link casi
// a la vez. Se decide de nuevo cada vez: si la entrega llega tarde, la cuenta de minutos cambia.
export const revisarAutomaticos = (db: D1Database, envioId: number) => [
  db.prepare(`UPDATE mk_interacciones SET origen = 'escaner' WHERE envio_id = ?1 AND origen <> 'escaner' AND (
      julianday(created_at) < (SELECT julianday(COALESCE(v.entregado_at, v.enviado_at)) FROM mk_envios v WHERE v.id = ?1) + ${SEG_FILTRO} / 86400.0
      OR (tipo = 'clic' AND EXISTS (SELECT 1 FROM mk_interacciones o WHERE o.envio_id = ?1 AND o.tipo = 'clic' AND o.n <> mk_interacciones.n
        AND ABS(julianday(o.created_at) - julianday(mk_interacciones.created_at)) < ${SEG_ENTRE_LINKS} / 86400.0)))`).bind(envioId),
  db.prepare(`UPDATE mk_interacciones AS c SET origen = CASE WHEN EXISTS (SELECT 1 FROM mk_envios v WHERE v.id = ?1
        AND julianday(c.created_at) < julianday(COALESCE(v.entregado_at, v.enviado_at)) + ${SEG_DUDA} / 86400.0
        AND (NOT EXISTS (SELECT 1 FROM mk_interacciones a WHERE a.envio_id = ?1 AND a.tipo = 'apertura' AND a.origen IN ('persona', 'apple') AND a.created_at <= c.created_at)
          OR (SELECT COUNT(DISTINCT r.envio_id) FROM mk_interacciones r WHERE r.campana_id = c.campana_id AND r.asn = c.asn AND r.origen = 'escaner' AND r.asn IS NOT NULL AND r.envio_id <> ?1) >= ${RED_MAILS}
          OR (${dominio('v.email')} NOT IN (${personales()}) AND EXISTS (SELECT 1 FROM mk_interacciones o JOIN mk_envios w ON w.id = o.envio_id
            WHERE o.campana_id = c.campana_id AND o.tipo = 'clic' AND o.created_at BETWEEN ${corrida('c.created_at', -SEG_JUNTOS)} AND ${corrida('c.created_at', SEG_JUNTOS)}
              AND o.envio_id <> ?1 AND o.origen IN ('persona', 'dudoso') AND ${dominio('w.email')} = ${dominio('v.email')}
              AND julianday(o.created_at) < julianday(COALESCE(w.entregado_at, w.enviado_at)) + ${SEG_DUDA} / 86400.0))))
      THEN 'dudoso' ELSE 'persona' END
    WHERE c.envio_id = ?1 AND c.tipo = 'clic' AND c.origen IN ('persona', 'dudoso')`).bind(envioId),
  db.prepare(`UPDATE mk_envios SET
      abierto_at = (SELECT MIN(created_at) FROM mk_interacciones WHERE envio_id = ?1 AND origen IN ('persona', 'apple')),
      clic_at = (SELECT MIN(created_at) FROM mk_interacciones WHERE envio_id = ?1 AND tipo = 'clic' AND origen = 'persona'),
      clic_dudoso_at = (SELECT MIN(created_at) FROM mk_interacciones WHERE envio_id = ?1 AND tipo = 'clic' AND origen = 'dudoso')
    WHERE id = ?1`).bind(envioId),
];
const dominio = (c: string) => `lower(substr(${c}, instr(${c}, '@') + 1))`;
const personales = () => [...PERSONALES].map((d) => `'${d}'`).join(', ');
const corrida = (c: string, seg: number) => `strftime('%Y-%m-%dT%H:%M:%fZ', ${c}, '${seg} seconds')`;

// El píxel. Una apertura por minuto y por mail alcanza (los lectores piden la imagen varias veces).
export async function registrarApertura(env: Env, token: string, v: Visita) {
  const id = await idDeToken(env, token);
  if (!id) return;
  const db = env.DB;
  const e = await envio(db, id);
  if (!e) return;
  const origen = clasificar('apertura', v, segundos(e.entregado_at ?? e.enviado_at));
  const ts = new Date().toISOString();
  // La apertura de un filtro no tapa la de la persona que abre enseguida: el minuto se cuenta aparte.
  await db.batch([db.prepare(`INSERT INTO mk_interacciones (envio_id, campana_id, tipo, origen, ua, asn, created_at)
    SELECT ?1, ?2, 'apertura', ?3, ?4, ?7, ?5 WHERE NOT EXISTS (SELECT 1 FROM mk_interacciones WHERE envio_id = ?1 AND tipo = 'apertura' AND created_at > ?6
      AND (origen = 'escaner') = (?3 = 'escaner'))`)
    .bind(e.id, e.campana_id, origen, v.ua.slice(0, 200), ts, new Date(Date.now() - 60_000).toISOString(), v.asn ?? null),
  ...(origen === 'escaner' ? [] : revisarAutomaticos(db, e.id))]);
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
  const origen = clasificar('clic', v, segundos(e.entregado_at ?? e.enviado_at));
  const ts = new Date().toISOString();
  await db.batch([db.prepare("INSERT INTO mk_interacciones (envio_id, campana_id, tipo, n, url, origen, ua, asn, created_at) VALUES (?, ?, 'clic', ?, ?, ?, ?, ?, ?)")
    .bind(e.id, e.campana_id, n, url.slice(0, 2000), origen, v.ua.slice(0, 200), v.asn ?? null, ts), ...revisarAutomaticos(db, e.id)]);
  // Este clic también puede delatar al de un compañero de empresa de hace un momento.
  const s = segundos(e.entregado_at ?? e.enviado_at);
  if (origen !== 'persona' || s == null || s >= SEG_DUDA) return;
  const { results } = await db.prepare(`SELECT DISTINCT o.envio_id AS id FROM mk_interacciones o JOIN mk_envios w ON w.id = o.envio_id JOIN mk_envios v ON v.id = ?1
    WHERE o.campana_id = ?2 AND o.tipo = 'clic' AND o.created_at >= ?3 AND o.origen = 'persona' AND o.envio_id <> ?1
      AND ${dominio('w.email')} = ${dominio('v.email')} AND ${dominio('v.email')} NOT IN (${personales()}) LIMIT 50`)
    .bind(e.id, e.campana_id, new Date(Date.parse(ts) - SEG_JUNTOS * 1000).toISOString()).all<{ id: number }>();
  if (results.length) await db.batch(results.flatMap((x) => revisarAutomaticos(db, x.id)));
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
        SUM(clic_dudoso_at IS NOT NULL AND clic_at IS NULL) AS por_confirmar, SUM(rebote = 'Permanent') AS rebotes, COUNT(queja_at) AS quejas
      FROM mk_envios WHERE campana_id = ? AND estado IN ('enviado', 'dudoso')`).bind(id)
      .first<{ enviados: number; entregados: number; abrieron: number; clickearon: number; por_confirmar: number | null; rebotes: number | null; quejas: number }>(),
    // Abrieron solo por Apple Mail (sin otra apertura ni clic): la parte estimada.
    db.prepare(`SELECT COUNT(*) AS c FROM mk_envios v WHERE v.campana_id = ? AND v.abierto_at IS NOT NULL AND v.clic_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM mk_interacciones i WHERE i.envio_id = v.id AND i.tipo = 'apertura' AND i.origen = 'persona')`).bind(id).first<{ c: number }>(),
    db.prepare(`SELECT n, url, COUNT(*) AS clics, COUNT(DISTINCT envio_id) AS personas FROM mk_interacciones
      WHERE campana_id = ? AND tipo = 'clic' AND origen = 'persona' GROUP BY n, url ORDER BY n`).bind(id)
      .all<{ n: number; url: string; clics: number; personas: number }>(),
    db.prepare(`SELECT substr(created_at, 1, 13) AS hora, SUM(tipo = 'apertura') AS aperturas, SUM(tipo = 'clic') AS clics FROM mk_interacciones
      WHERE campana_id = ? AND origen IN ('persona', 'apple') GROUP BY hora ORDER BY hora`).bind(id).all<{ hora: string; aperturas: number; clics: number }>(),
    db.prepare("SELECT COUNT(DISTINCT e.envio_id) AS c FROM mk_ses_eventos e JOIN mk_envios v ON v.id = e.envio_id WHERE v.campana_id = ? AND e.tipo = 'Baja'").bind(id).first<{ c: number }>(),
    leerSeguimiento(db),
  ]);
  const escaner = await db.prepare("SELECT COUNT(*) AS c FROM mk_interacciones WHERE campana_id = ? AND origen = 'escaner'").bind(id).first<{ c: number }>();
  const estados = await porEstado(db, id);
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
    por_confirmar: t?.por_confirmar ?? 0,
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
    por_estado: estados,
  };
}

// Cada mail de la campaña con la empresa principal de su contacto y el estado del cliente de esa empresa (Nuevo, Activo,
// Recuperado, En riesgo, Perdido o Dormido: docs/CLIENTES.md). Es el estado de HOY, no el del día del envío: se recalcula
// cada noche con las compras y no se guarda al mandar. Sin empresa o sin compras: «Sin estado».
export const ESTADOS_CLIENTE = ['Activo', 'Recuperado', 'Nuevo', 'En riesgo', 'Perdido', 'Dormido'];
const SIN_ESTADO = 'Sin estado';
const MAILS = `m AS (SELECT v.*, x.id AS empresa_id, x.name AS empresa, COALESCE(NULLIF(json_extract(x.props, '$.estado_cliente'), ''), '${SIN_ESTADO}') AS estado_cliente,
    (SELECT MIN(e.created_at) FROM mk_ses_eventos e WHERE e.envio_id = v.id AND +e.tipo = 'Baja') AS baja_at
  FROM mk_envios v LEFT JOIN records x ON x.id = (SELECT a.to_id FROM associations a JOIN records y ON y.id = a.to_id AND y.archived = 0
    WHERE a.from_id = v.contact_id AND a.to_type = 'company' ORDER BY a.is_primary DESC, a.created_at LIMIT 1)
  WHERE v.campana_id = ?1 AND v.estado IN ('enviado', 'dudoso'))`;
// Qué se cuenta de cada mail: lo mismo en el desglose por estado y en «Quiénes», para que el número y la lista coincidan.
const CUENTA = {
  enviados: '1', apertura: 'm.abierto_at IS NOT NULL', clic: 'm.clic_at IS NOT NULL', sin_abrir: 'm.abierto_at IS NULL AND m.clic_dudoso_at IS NULL AND m.entregado_at IS NOT NULL',
  por_confirmar: 'm.clic_dudoso_at IS NOT NULL AND m.clic_at IS NULL',
  rebotes: "(m.rebote = 'Permanent' OR m.queja_at IS NOT NULL)", bajas: 'm.baja_at IS NOT NULL',
};
type Que = keyof typeof CUENTA;

async function porEstado(db: D1Database, id: number) {
  const { results } = await db.prepare(`WITH ${MAILS} SELECT estado_cliente AS estado, ${Object.entries(CUENTA).map(([k, c]) => `SUM(CASE WHEN ${c} THEN 1 ELSE 0 END) AS ${k}`).join(', ')}
    FROM m GROUP BY 1`).bind(id).all<{ estado: string } & Record<Que, number>>();
  const pos = (e: string) => { const i = ESTADOS_CLIENTE.indexOf(e); return i < 0 ? ESTADOS_CLIENTE.length + (e === SIN_ESTADO ? 1 : 0) : i; };
  return results.sort((a, b) => pos(a.estado) - pos(b.estado));
}

// Las personas detrás de cada número, con su empresa, su estado de cliente y su comercial. que: enviados | apertura | clic |
// por_confirmar | sin_abrir | rebotes | bajas; estado: uno de ESTADOS_CLIENTE o «Sin estado».
export async function quienesCampana(db: D1Database, ctx: Ctx, id: number, q: { que?: string; estado?: string; limite?: number }) {
  if (!puedeVer(ctx.user)) throw new HttpError(403, 'Las campañas son de Marketing y los administradores.');
  const que = (q.que || 'clic') as Que;
  if (!Object.hasOwn(CUENTA, que)) throw new HttpError(400, `que va como ${Object.keys(CUENTA).join(', ')}.`);
  if (q.estado && q.estado !== SIN_ESTADO && !ESTADOS_CLIENTE.includes(q.estado)) throw new HttpError(400, `estado va como ${ESTADOS_CLIENTE.join(', ')} o ${SIN_ESTADO}.`);
  const limite = Math.min(Math.max(Number(q.limite) || 200, 1), 1000);
  const orden = { clic: 'm.clic_at', por_confirmar: 'm.clic_dudoso_at', apertura: 'm.abierto_at', bajas: 'm.baja_at', enviados: 'm.id', sin_abrir: 'm.id', rebotes: 'm.id' }[que];
  const { results } = await db.prepare(`WITH ${MAILS} SELECT m.id AS envio_id, m.email, m.contact_id, r.name, m.empresa_id, m.empresa, m.estado_cliente,
      r.owner_id AS comercial_id, u.name AS comercial, m.enviado_at, m.abierto_at, m.clic_at, m.clic_dudoso_at, m.baja_at, m.queja_at, m.rebote,
      (SELECT COUNT(*) FROM mk_interacciones i WHERE i.envio_id = m.id AND i.tipo = 'clic' AND i.origen = '${que === 'por_confirmar' ? 'dudoso' : 'persona'}') AS clics,
      (SELECT json_group_array(DISTINCT i.url) FROM mk_interacciones i WHERE i.envio_id = m.id AND i.tipo = 'clic' AND i.origen = '${que === 'por_confirmar' ? 'dudoso' : 'persona'}') AS links
    FROM m LEFT JOIN records r ON r.id = m.contact_id LEFT JOIN users u ON u.id = r.owner_id
    WHERE ${CUENTA[que]} AND (?2 = '' OR m.estado_cliente = ?2) ORDER BY ${orden}, m.id LIMIT ${limite}`).bind(id, q.estado ?? '')
    .all<{ envio_id: number; email: string; contact_id: number | null; name: string | null; empresa_id: number | null; empresa: string | null; estado_cliente: string;
      comercial_id: number | null; comercial: string | null; enviado_at: string | null; abierto_at: string | null; clic_at: string | null; clic_dudoso_at: string | null; baja_at: string | null;
      queja_at: string | null; rebote: string | null; clics: number; links: string }>();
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
