import type { Ctx, Env, User } from './env';
import { HttpError } from './env';
import type { Budget } from './budget';
import { claveLinks } from './envio';
import { anotarFalla } from './errores';
import { addresses } from './gmail';
import { b64url, serviceToken } from './google';
import { DOMINIOS_FORMAS } from './relacion';
import { asegurarVer, gmail, quienesVe } from './secuencias';
import { tipoRespuesta } from './secuenciasMail';
import { clasificar, type Visita } from './seguimiento';

// Secuencias, parte 3 (docs/SECUENCIAS.md): los resultados. De la señal más firme a la más floja:
//
// - Respondió: se busca en la casilla de quien la mandó, por el hilo del mail. Las respuestas automáticas van aparte. De esos
//   mails se lee el encabezado y se guarda solo que respondió: el contenido llega a la ficha con la sincronización de Gmail.
// - Miró el catálogo: tuvo al menos una página a la vista (lo mide Documentos con el enlace personal de cada uno).
// - Abrió: estimado. Hay correos que cargan las imágenes solos y otros que las bloquean. Se puede apagar en la configuración.
//
// Los demás links del mail salen como están: cambiarlos por uno del Hub en un mail personal ayuda a que caiga en spam.

const DIAS_RESPUESTAS = 30;
const CADA_MIN = 15;
const TRAMO = 86_400_000;
const hace = (ms: number) => new Date(Date.now() - ms).toISOString();

// ---------- La apertura ----------

async function firmaPixel(env: Env, id: number) {
  return b64url(await crypto.subtle.sign('HMAC', await claveLinks(env), new TextEncoder().encode(`secuencia-abierta:${id}`))).slice(0, 22);
}
export const tokenPixel = async (env: Env, id: number) => `${id}.${await firmaPixel(env, id)}`;

export async function aperturaDeSecuencia(env: Env, token: string, v: Visita) {
  const m = /^(\d{1,12})\.([A-Za-z0-9_-]{22})$/.exec(token);
  if (!m || clasificar('apertura', v, null) === 'escaner') return;
  const buena = await firmaPixel(env, Number(m[1]));
  let d = 0;
  for (let i = 0; i < buena.length; i++) d |= buena.charCodeAt(i) ^ m[2].charCodeAt(i);
  if (d) return;
  // Una por minuto alcanza: los correos piden la imagen varias veces.
  await env.DB.prepare(`UPDATE sec_envios SET abierto_at = COALESCE(abierto_at, ?1), apertura_at = ?1, aperturas = aperturas + 1
    WHERE id = ?2 AND estado IN ('enviado', 'enviando', 'dudoso') AND (apertura_at IS NULL OR apertura_at < ?3)`).bind(new Date().toISOString(), Number(m[1]), hace(60_000)).run();
}

// ---------- El catálogo ----------

// Va con la señal del visor (documentos.ts), después de sumar las páginas de la visita.
export const marcarMirado = (db: D1Database, token: string, visita: string, ts: string) =>
  db.prepare(`UPDATE sec_envios SET miro_at = ?1 WHERE enlace = ?2 AND miro_at IS NULL
    AND EXISTS (SELECT 1 FROM document_sessions WHERE id = ?3 AND paginas_vistas > 0)`).bind(ts, token, visita);

// ---------- Las respuestas ----------

interface Mensaje { id: string; threadId: string; internalDate?: string; labelIds?: string[]; payload?: { headers?: { name: string; value: string }[] } }
const CABECERAS = ['From', 'Subject', 'Auto-Submitted', 'X-Autoreply', 'X-Autorespond', 'Precedence'];

// Las casillas que mandaron en los últimos 30 días, cada 15 minutos. Se listan los mails que entraron desde la última vez (solo
// ids e hilos) y se pide el encabezado de los que son de un hilo de una secuencia. De a un día por vez: con mucho atraso,
// sigue en la próxima corrida.
export async function leerRespuestas(env: Env, b: Budget, hasta: number, ya = false) {
  const db = env.DB;
  const { results: casillas } = await db.prepare(`SELECT u.id, u.email, c.respuestas_at, c.respuestas_hasta,
      (SELECT MIN(v.enviado_at) FROM sec_envios v JOIN sec_tandas x ON x.id = v.tanda_id WHERE x.user_id = u.id AND x.avance_at >= ?1 AND v.enviado_at >= ?1) AS desde
    FROM users u LEFT JOIN sec_casillas c ON c.user_id = u.id
    WHERE u.active = 1 AND u.deleted_at IS NULL AND u.id IN (SELECT user_id FROM sec_tandas WHERE avance_at >= ?1) ORDER BY COALESCE(c.respuestas_at, '')`)
    .bind(hace(DIAS_RESPUESTAS * 86_400_000)).all<{ id: number; email: string; respuestas_at: string | null; respuestas_hasta: string | null; desde: string | null }>();
  for (const c of casillas) {
    if (!c.desde) continue;
    // Si pasó un tiempo sin mandar, lo de antes del primer mail no interesa.
    const inicio = Math.max(Date.parse(c.desde), c.respuestas_hasta ? Date.parse(c.respuestas_hasta) : 0);
    const atrasada = Date.now() - inicio > TRAMO;
    if (!ya && !atrasada && c.respuestas_at && c.respuestas_at > hace(CADA_MIN * 60_000)) continue;
    if (b.left() < 8 || Date.now() >= hasta) return;
    const guardar = (leido: string | null) => db.prepare(`INSERT INTO sec_casillas (user_id, respuestas_at, respuestas_hasta) VALUES (?1, ?2, ?3)
      ON CONFLICT (user_id) DO UPDATE SET respuestas_at = ?2, respuestas_hasta = COALESCE(?3, respuestas_hasta)`).bind(c.id, new Date().toISOString(), leido).run();
    try {
      const fin = Math.min(Date.now(), inicio + TRAMO);
      await guardar(await leerTramo(env, b, c, inicio, fin) ? new Date(fin).toISOString() : null);
    } catch (e) {
      await guardar(null).catch(() => undefined);
      await anotarFalla(db, e, { origen: 'tarea', ruta: 'secuencias: respuestas' }).catch(() => undefined);
    }
  }
}

// true si se leyó entero. Se relee un margen de 10 minutos, por los mails que Gmail indexa tarde.
async function leerTramo(env: Env, b: Budget, c: Pick<User, 'id' | 'email'>, inicio: number, fin: number) {
  const db = env.DB;
  b.take(); b.take();
  const token = await serviceToken(env, c.email);
  const q = encodeURIComponent(`-in:sent -in:drafts -in:chats after:${Math.floor(inicio / 1000) - 600} before:${Math.floor(fin / 1000) + 1}`);
  const mensajes: { id: string; threadId: string }[] = [];
  let pagina = '';
  do {
    if (b.left() < 5) return false;
    b.take();
    const r = await gmail<{ messages?: { id: string; threadId: string }[]; nextPageToken?: string }>(env, token, `messages?q=${q}&maxResults=500${pagina ? `&pageToken=${encodeURIComponent(pagina)}` : ''}`);
    mensajes.push(...(r.messages ?? []));
    pagina = r.nextPageToken ?? '';
  } while (pagina);
  if (!mensajes.length) return true;
  const { results: hilos } = await db.prepare(`SELECT v.id, v.thread_id, v.gmail_id FROM sec_envios v CROSS JOIN sec_tandas t ON t.id = v.tanda_id
    WHERE t.user_id = ? AND v.thread_id IN (SELECT value FROM json_each(?))`).bind(c.id, JSON.stringify([...new Set(mensajes.map((m) => m.threadId))])).all<{ id: number; thread_id: string; gmail_id: string | null }>();
  if (!hilos.length) return true;
  const envioDe = new Map(hilos.map((h) => [h.thread_id, h]));
  const { results: vistos } = await db.prepare('SELECT gmail_id FROM sec_respuestas WHERE user_id = ? AND gmail_id IN (SELECT value FROM json_each(?))')
    .bind(c.id, JSON.stringify(mensajes.map((m) => m.id))).all<{ gmail_id: string }>();
  const leidos = new Set(vistos.map((v) => v.gmail_id));
  for (const { id, threadId } of mensajes.reverse()) {
    const envio = envioDe.get(threadId);
    if (!envio || leidos.has(id) || id === envio.gmail_id) continue;
    if (b.left() < 5) return false;
    b.take();
    const m = await gmail<Mensaje>(env, token, `messages/${id}?format=metadata&${CABECERAS.map((h) => `metadataHeaders=${h}`).join('&')}`);
    const cab = (k: string) => m.payload?.headers?.find((h) => h.name.toLowerCase() === k.toLowerCase())?.value ?? '';
    const de = addresses(cab('From'))[0]?.email ?? '';
    const tipo = m.labelIds?.includes('SENT') || DOMINIOS_FORMAS.includes(de.split('@')[1] ?? '') ? 'interna' : tipoRespuesta(de, cab);
    const cuando = m.internalDate ? new Date(Number(m.internalDate)).toISOString() : new Date().toISOString();
    const col = { persona: 'respondio_at', automatica: 'automatica_at' }[tipo as string];
    await db.batch([
      db.prepare('INSERT OR IGNORE INTO sec_respuestas (user_id, gmail_id, envio_id, tipo, recibida_at) VALUES (?, ?, ?, ?, ?)').bind(c.id, id, envio.id, tipo, cuando),
      ...(col ? [db.prepare(`UPDATE sec_envios SET ${col} = COALESCE(${col}, ?) WHERE id = ?`).bind(cuando, envio.id)] : []),
    ]);
  }
  return true;
}

// ---------- Los números ----------

// Sobre `v` (sec_envios). Quien respondió o miró el catálogo también abrió, aunque su correo no muestre imágenes.
export const ABRIO = '(v.abierto_at IS NOT NULL OR v.miro_at IS NOT NULL OR v.respondio_at IS NOT NULL)';
export const INTERESADO = '(v.respondio_at IS NOT NULL OR v.miro_at IS NOT NULL)';
export const SUMAS = `COUNT(CASE WHEN v.estado = 'enviado' THEN 1 END) AS enviados, COUNT(v.respondio_at) AS respondieron, COUNT(v.miro_at) AS miraron,
  COUNT(CASE WHEN ${ABRIO} THEN 1 END) AS abrieron, COUNT(CASE WHEN ${INTERESADO} THEN 1 END) AS interesados, COUNT(CASE WHEN v.respondio_at IS NULL THEN v.automatica_at END) AS automaticas,
  COUNT(v.rebote_at) AS rebotes, COUNT(v.baja_at) AS bajas, COUNT(v.enlace) AS con_catalogo`;
export interface Sumas { enviados: number; respondieron: number; miraron: number; abrieron: number; interesados: number; automaticas: number; rebotes: number; bajas: number; con_catalogo: number }

export async function resultadosDe(db: D1Database, id: number) {
  return (await db.prepare(`SELECT ${SUMAS} FROM sec_envios v WHERE v.tanda_id = ?`).bind(id).first<Sumas>())!;
}

// Cuánto miró cada uno (`v.enlace`): la visita en la que vio más páginas y el tiempo de todas.
export const CATALOGO_JSON = `(SELECT json_object('paginas', MAX(s.paginas_vistas), 'de', MAX(d.paginas), 'segundos', CAST(SUM(s.tiempo_ms) / 1000 AS INTEGER), 'visitas', COUNT(*), 'ultima', MAX(s.inicio))
  FROM document_links l JOIN document_sessions s ON s.link_id = l.id AND s.paginas_vistas > 0 JOIN documents d ON d.id = l.document_id WHERE l.token = v.enlace)`;

// Los resultados de cada comercial, de las secuencias que quien mira puede ver. `dias`: de las que empezaron en ese tiempo.
export async function porComercial(db: D1Database, ctx: Ctx, q: { dias?: number }) {
  asegurarVer(ctx.user);
  const dias = q.dias ? Math.trunc(Number(q.dias)) : 0;
  if (!Number.isFinite(dias) || dias < 0 || dias > 3650) throw new HttpError(400, 'dias va como un número, por ejemplo 90.');
  const ven = await quienesVe(db, ctx);
  const w = ['t.archivado_at IS NULL', 't.iniciada_at IS NOT NULL'];
  const b: unknown[] = [];
  if (dias) { w.push('t.iniciada_at >= ?'); b.push(hace(dias * 86_400_000)); }
  if (ven) { w.push('t.user_id IN (SELECT value FROM json_each(?))'); b.push(JSON.stringify([...ven])); }
  const { results } = await db.prepare(`SELECT u.id AS user_id, u.name AS de, COUNT(DISTINCT t.id) AS secuencias, ${SUMAS}
    FROM sec_tandas t JOIN users u ON u.id = t.user_id JOIN sec_envios v ON v.tanda_id = t.id WHERE ${w.join(' AND ')} GROUP BY u.id ORDER BY u.name`).bind(...b).all<Sumas & { user_id: number; de: string; secuencias: number }>();
  return { dias: dias || null, comerciales: results };
}
