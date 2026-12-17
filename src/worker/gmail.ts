import type { Ctx, Env, User } from './env';
import { now } from './env';
import { createActivity } from './activities';
import { findContact, upsertContact } from './upsert';
import { updateRecord, type Props, type RecordRow } from './records';
import { Budget, OutOfBudget } from './budget';
import { serviceToken } from './google';

// Registro automático de mails, como la conexión de bandeja de HubSpot: cada 10 minutos lee los Gmail del equipo
// (cuenta de servicio con delegación de dominio, solo lectura) y guarda en el CRM los mails con contactos.
// - Recibidos: solo si el remitente ya es contacto.
// - Enviados: si el destinatario no existe y `create_contacts_on_sent` está activo, se crea el contacto (como el
//   botón «Registrar» de la extensión de HubSpot).
// - El mismo mail en dos bandejas del equipo se guarda una vez (se deduplica por Message-ID).
// Corre en su propia corrida del cron (a los :05, :15…), con su tope de consultas (budget.ts): cada mail leído es una
// consulta. Empieza por la bandeja que hace más que no se lee y, si llega al tope, la próxima sigue donde quedó.

export interface GmailConfig {
  enabled: boolean;
  internal_domains: string[];
  ignore_domains: string[];
  ignore_addresses: string[];
  create_contacts_on_sent: boolean;
  users: string[] | 'all';
  lookback_days: number;
}

export const DEFAULT_GMAIL: GmailConfig = {
  enabled: false,
  internal_domains: ['formaspublicitarias.com', 'formas.ar', 'soutex.com.ar'],
  ignore_domains: ['google.com', 'hubspot.com', 'mercadolibre.com', 'mercadolibre.com.ar', 'afip.gob.ar', 'arca.gob.ar', 'clickup.com', 'getdarwin.ai'],
  ignore_addresses: [],
  create_contacts_on_sent: true,
  users: 'all',
  lookback_days: 2,
};

export async function gmailConfig(db: D1Database): Promise<GmailConfig> {
  const row = await db.prepare("SELECT value FROM settings WHERE key = 'gmail'").first<{ value: string }>();
  return { ...DEFAULT_GMAIL, ...(row ? JSON.parse(row.value) : {}) };
}

// ---------- Token de la cuenta de servicio ----------

// ---------- Lectura de mensajes ----------

interface Part { partId?: string; mimeType?: string; filename?: string; body?: { data?: string; attachmentId?: string; size?: number }; parts?: Part[]; headers?: Array<{ name: string; value: string }> }
interface GMessage { id: string; threadId: string; labelIds?: string[]; internalDate: string; snippet?: string; payload: Part }

function decode(data?: string) {
  if (!data) return '';
  const bin = atob(data.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

function findPart(p: Part, mime: string): string {
  if (p.mimeType === mime && p.body?.data) return decode(p.body.data);
  for (const c of p.parts ?? []) {
    const r = findPart(c, mime);
    if (r) return r;
  }
  return '';
}

export function textOf(p: Part) {
  const plain = findPart(p, 'text/plain');
  const raw = plain || findPart(p, 'text/html').replace(/<(br|\/p|\/div)[^>]*>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ');
  // Corta la cita del mail anterior ("El jue, 22 oct 2026 … escribió:" / "On … wrote:").
  // El encabezado de la cita puede venir cortado en dos renglones («… Argentina (<\nventas@…>) escribió:»).
  const cut = raw.search(/\n\s*((El|On) [^\n]{5,120}(\n[^\n]{1,80})?(escribió|wrote):|-----Original Message-----|De: .+\nEnviado)/);
  return (cut > 0 ? raw.slice(0, cut) : raw).replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 20000);
}

export function addresses(v?: string) {
  if (!v) return [] as Array<{ email: string; name: string }>;
  const out: Array<{ email: string; name: string }> = [];
  for (const part of v.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)) {
    const m = part.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/) ?? part.match(/^\s*()([^\s<>]+@[^\s<>]+)\s*$/);
    if (m) out.push({ name: m[1].trim(), email: m[2].trim().toLowerCase() });
  }
  return out;
}

// Nombre y apellido a partir del nombre que trae el mail («Julia Malan», «"Malan, Julia"»). Vacío si no hay nombre.
export function personName(raw: string): { firstname?: string; lastname?: string } {
  let n = raw.replace(/['"]/g, '').replace(/\s+/g, ' ').trim();
  if (!n || n.includes('@')) return {};
  // «Apellido, Nombre» (y Outlook a veces agrega la oficina: «Poloni, Pascual,AR-Santa Fe, Firmat»): se queda con nombre y apellido.
  const comma = n.match(/^([^,]+),\s*([^,]+)/);
  if (comma) n = `${comma[2].trim()} ${comma[1].trim()}`;
  const [firstname, ...rest] = n.split(' ');
  return { firstname, lastname: rest.join(' ') || undefined };
}

// Los adjuntos de verdad (no las imágenes pegadas en el cuerpo, que llevan Content-ID): nombre, tipo y tamaño, para que la
// línea de tiempo muestre el clip sin ir a Gmail. Se bajan por la parte (mailVista.ts).
export function adjuntosDe(p: Part, out: Array<{ parte: string; nombre: string; tipo: string; tamano: number }> = []) {
  const cid = p.headers?.some((h) => h.name.toLowerCase() === 'content-id');
  const disp = p.headers?.find((h) => h.name.toLowerCase() === 'content-disposition')?.value ?? '';
  if (p.filename && p.body?.attachmentId && p.partId && (!cid || /^attachment/i.test(disp))) {
    out.push({ parte: p.partId, nombre: p.filename, tipo: p.mimeType ?? 'application/octet-stream', tamano: p.body.size ?? 0 });
  }
  for (const c of p.parts ?? []) adjuntosDe(c, out);
  return out;
}

const header = (m: GMessage, name: string) => m.payload.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? '';

export async function openDealOf(db: D1Database, contactId: number) {
  const { results } = await db.prepare(
    `SELECT d.id FROM associations a JOIN records d ON d.id = a.to_id AND d.archived = 0 JOIN stages s ON s.id = d.stage_id AND s.is_closed = 0
     WHERE a.from_id = ? AND a.to_type = 'deal'`,
  ).bind(contactId).all<{ id: number }>();
  return results.length === 1 ? results[0].id : null;
}

export async function syncMailbox(env: Env, user: User, cfg: GmailConfig, b: Budget = Budget.of(env)) {
  const db = env.DB;
  const api = env.GMAIL_API_URL ?? 'https://gmail.googleapis.com';
  b.take();
  const token = await serviceToken(env, user.email);
  const stateKey = `gmail_state:${user.email}`;
  const state = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(stateKey).first<{ value: string }>();
  const prev = state ? (JSON.parse(state.value) as { after: number; seen_ids?: Array<[string, number]> }) : null;
  const since = prev ? prev.after : Math.floor(Date.now() / 1000) - cfg.lookback_days * 86400;
  // Se relee un margen de 10 minutos (por mails que Gmail indexa tarde); los que ya se leyeron en ese margen no se
  // vuelven a pedir. Si no, una tanda de más de ~40 mails en 10 minutos se releería siempre y no avanzaría.
  const already = new Map(prev?.seen_ids ?? []);
  const startedAt = Math.floor(Date.now() / 1000);
  const q = `after:${since - 600} -in:chats -in:spam -in:trash -category:promotions -category:social`;
  const ids: string[] = [];
  let pageToken: string | undefined;
  do {
    b.take();
    const res = await fetch(`${api}/gmail/v1/users/me/messages?q=${encodeURIComponent(q)}&maxResults=100${pageToken ? `&pageToken=${pageToken}` : ''}`, { headers: { authorization: `Bearer ${token}` } });
    const data = (await res.json()) as { messages?: Array<{ id: string }>; nextPageToken?: string; error?: { message: string } };
    if (data.error) throw new Error(data.error.message);
    ids.push(...(data.messages ?? []).map((m) => m.id));
    pageToken = data.nextPageToken;
  } while (pageToken && ids.length < 1000);

  const ctx: Ctx = { user, source: 'gmail' };
  const internal = (e: string) => cfg.internal_domains.some((d) => e.endsWith(`@${d}`));
  const ignored = (e: string) => cfg.ignore_addresses.includes(e) || cfg.ignore_domains.some((d) => e.endsWith(`@${d}`) || e.endsWith(`.${d}`))
    || /^(no-?reply|notifications?|mailer-daemon|postmaster)([-+._][^@]*)?@/.test(e);
  let logged = 0;
  let read = 0;
  let lastSeen = since;
  // Gmail lista del más nuevo al más viejo: se procesa desde el más viejo para poder seguir donde quedó.
  const batch = ids.reverse().filter((id) => !already.has(id));
  for (const id of batch) {
    if (b.left() < 1) break;
    b.take();
    read++;
    const res = await fetch(`${api}/gmail/v1/users/me/messages/${id}?format=full`, { headers: { authorization: `Bearer ${token}` } });
    const m = (await res.json()) as GMessage;
    if (!m.payload) { already.set(id, startedAt); continue; }
    lastSeen = Math.max(lastSeen, Math.floor(Number(m.internalDate) / 1000));
    already.set(id, Math.floor(Number(m.internalDate) / 1000));
    const messageId = header(m, 'Message-ID') || `${user.email}:${m.id}`;
    const from = addresses(header(m, 'From'))[0];
    if (!from) continue;
    const to = addresses(header(m, 'To'));
    const cc = addresses(header(m, 'Cc'));
    const outgoing = from.email === user.email.toLowerCase() || (m.labelIds ?? []).includes('SENT');
    const external = (outgoing ? [...to, ...cc] : [from]).filter((a) => !internal(a.email) && !ignored(a.email));
    if (!external.length) continue;
    const contacts: RecordRow[] = [];
    for (const a of external.slice(0, 10)) {
      let c = await findContact(db, { email: a.email });
      const name = personName(a.name);
      if (!c && outgoing && cfg.create_contacts_on_sent && a === external[0]) {
        c = (await upsertContact(db, { ...ctx, sourceDetail: 'mail enviado' }, { email: a.email, ...name, owner_id: user.id, origen_del_contacto: 'Contacto por email' })).row;
      } else if (c && name.firstname) {
        // Un contacto creado por un mail enviado sin nombre («a juan@…») toma el nombre cuando escribe él («Juan Pérez <juan@…>»).
        const cur = JSON.parse(c.props) as Props;
        if (!cur.firstname && !cur.lastname) c = await updateRecord(db, ctx, 'contact', c.id, name, { strict: false });
      }
      if (c) contacts.push(c);
    }
    if (!contacts.length) continue;
    const links = contacts.map((c) => c.id);
    for (const c of contacts) {
      const deal = await openDealOf(db, c.id);
      if (deal) links.push(deal);
    }
    const act = await createActivity(db, ctx, {
      type: 'email', direction: outgoing ? 'out' : 'in', subject: header(m, 'Subject'), body: textOf(m.payload),
      occurred_at: new Date(Number(m.internalDate)).toISOString(), owner_id: user.id, thread_id: m.threadId, external_id: messageId, links,
      meta: {
        from: from.email, to: to.map((a) => a.email).join(';'), cc: cc.map((a) => a.email).join(';'), gmail_id: m.id, mailbox: user.email,
        // Los nombres que trae el encabezado (para mostrar «Juan Pérez» y no el mail) y los adjuntos (mailVista.ts).
        nombres: Object.fromEntries([from, ...to, ...cc].map((a) => [a.email, personName(a.name).firstname ? a.name.replace(/['"]/g, '').trim() : '']).filter(([, n]) => n).slice(0, 30)),
        adjuntos: adjuntosDe(m.payload).slice(0, 20),
      },
    });
    // El mismo mail en otra casilla (mismo Message-ID: una sola actividad): se anota que llegó también a esta, para que lo vea
    // su dueña aunque no figure en el encabezado (copia oculta, reenvío de un grupo). Ver `mailVisibleSql` (alcance.ts).
    const casillas = String(act.meta?.casillas ?? '').split(';').filter(Boolean);
    const yo = user.email.toLowerCase();
    if (String(act.meta?.mailbox ?? '').toLowerCase() !== yo && !casillas.includes(yo)) {
      await db.prepare("UPDATE activities SET meta = json_set(CASE WHEN json_valid(meta) THEN meta ELSE '{}' END, '$.casillas', ?) WHERE id = ?")
        .bind([...casillas, yo].join(';'), act.id).run();
    }
    logged++;
  }
  const pending = batch.length - read;
  const after = pending ? lastSeen : startedAt;
  const seen_ids = [...already.entries()].filter(([, t]) => t >= after - 700);
  await db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
    .bind(stateKey, JSON.stringify({ after, at: now(), seen: read, pending, logged, seen_ids })).run();
  return { mailbox: user.email, seen: read, pending, logged };
}

// Las bandejas que se leen: los usuarios activos con mail de un dominio propio y, si `users` no es 'all', solo esos.
// (La prueba del 2 de noviembre se hizo con `users` = la casilla de Rodrigo; mientras quede así, no se lee ninguna otra.)
export async function mailboxesToRead(db: D1Database, cfg: GmailConfig) {
  const { results } = await db.prepare('SELECT * FROM users WHERE active = 1').all<User>();
  const wanted = cfg.users === 'all' ? null : cfg.users.map((e) => e.toLowerCase());
  return results.filter((u) => cfg.internal_domains.some((d) => u.email.toLowerCase().endsWith(`@${d}`)) && (!wanted || wanted.includes(u.email.toLowerCase())));
}

export async function syncAll(env: Env, b: Budget = Budget.of(env)) {
  if (!env.GOOGLE_SA_JSON) return [{ error: 'Falta el secreto GOOGLE_SA_JSON.' }];
  const cfg = await gmailConfig(env.DB);
  if (!cfg.enabled) return [{ skipped: 'La sincronización de Gmail está apagada.' }];
  const users = await mailboxesToRead(env.DB, cfg);
  // Primero la bandeja que hace más que no se lee.
  const states = await env.DB.prepare("SELECT key, json_extract(value, '$.at') AS at FROM settings WHERE key LIKE 'gmail_state:%'").all<{ key: string; at: string | null }>();
  const lastAt = new Map(states.results.map((r) => [r.key.slice('gmail_state:'.length), r.at ?? '']));
  users.sort((x, y) => (lastAt.get(x.email) ?? '').localeCompare(lastAt.get(y.email) ?? ''));
  const out = [];
  for (const u of users) {
    if (b.left() < 3) { out.push({ mailbox: u.email, skipped: 'Sigue en la próxima corrida (tope de consultas).' }); continue; }
    try { out.push(await syncMailbox(env, u, cfg, b)); } catch (e) {
      out.push(e instanceof OutOfBudget ? { mailbox: u.email, skipped: 'Sigue en la próxima corrida (tope de consultas).' } : { mailbox: u.email, error: (e as Error).message });
    }
  }
  await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('gmail_last_run', ?)").bind(JSON.stringify({ at: now(), out })).run();
  return out;
}
