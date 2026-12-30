import { Hono } from 'hono';
import type { Ctx, Env, User } from './env';
import { HttpError, now } from './env';
import { authenticate, requireRole, sha256 } from './auth';
import { conPerfilSql, ladoComercial } from './alcance';
import { tieneOperaciones } from '../empresa';

// LinkedIn en el Hub (pedido del 28/12/2026; docs/LINKEDIN.md): la conexión con Inbound Tools, la herramienta con la que el equipo
// comercial trabaja LinkedIn, y el permiso de cada persona para que el Hub lea lo suyo.
//
// Se conecta con OAuth a su MCP, como lo haría Claude: un administrador toca «Conectar», inicia sesión allá y vuelve. El Hub ve lo que
// ve esa cuenta. Inbound Tools da un solo permiso, que también deja mandar mensajes y tocar campañas; por eso acá hay una lista fija
// de herramientas (LECTURAS) y ninguna otra se puede llamar. get_contact_profile no está a propósito: al leer un perfil, Inbound
// Tools lo vincula con su empresa, así que cambia algo allá.
//
// Los tokens se guardan cifrados y no salen del servidor. De quien no dio permiso no se lee nada.

const SERVIDOR = 'https://backoffice-server-production.up.railway.app';
export const LECTURAS = ['get_logged_in_user', 'get_team_activity_by_user', 'list_inbox_chats', 'get_chat_messages'] as const;
export type Lectura = (typeof LECTURAS)[number];

const VUELTA = '/conectar/inbound/vuelta';
const MINUTOS_PEDIDO = 10;
const MAX_RESPUESTA = 4_000_000;
const servidor = (env: Env) => (env.INBOUND_URL ?? SERVIDOR).replace(/\/$/, '');
const recurso = (env: Env) => `${servidor(env)}/api/mcp`;

// ---------- Cifrado ----------

const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const b64url = (b: Uint8Array) => b64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const deB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const aleatorio = () => b64url(crypto.getRandomValues(new Uint8Array(32)));

async function clave(env: Env) {
  if (!env.SESSION_SECRET) throw new HttpError(503, 'Falta SESSION_SECRET en el Worker: sin esa clave no se puede guardar la conexión.');
  const bits = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`inbound-tools:${env.SESSION_SECRET}`));
  return crypto.subtle.importKey('raw', bits, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function cifrar(env: Env, texto: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const c = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await clave(env), new TextEncoder().encode(texto));
  return `${b64(iv)}.${b64(new Uint8Array(c))}`;
}
async function descifrar(env: Env, guardado: string) {
  const [iv, c] = guardado.split('.');
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: deB64(iv) }, await clave(env), deB64(c)));
}

// ---------- Conexión ----------

interface Conexion { client_id: string; credencial: string; version: number; vence_at: string | null; user_id: number; conectada_at: string; error: string | null; probada_at: string | null }
interface Credencial { acceso: string; renovar: string | null }
const leerConexion = (db: D1Database) => db.prepare('SELECT * FROM inbound_conexion WHERE id = 1').first<Conexion>();
const RECONECTAR = 'Hay que volver a conectar Inbound Tools en Configuración → Integraciones.';

// Lo que contesta Inbound Tools puede traer datos de clientes: en los errores va solo el estado, nunca el cuerpo.
// Sin seguir redirecciones (el token no va a otro sitio): una cuenta como error, porque no es «ok».
async function pedir(url: string, init: RequestInit) {
  try { return await fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(20_000) }); } catch {
    throw new HttpError(502, 'Inbound Tools no contestó. Probá de nuevo en unos minutos.');
  }
}

type Token = { access_token?: string; refresh_token?: string; expires_in?: number; error?: string };
async function pedirToken(env: Env, campos: Record<string, string>): Promise<{ ok: true; t: Token & { access_token: string } } | { ok: false; status: number; invalido: boolean }> {
  const res = await pedir(`${servidor(env)}/oauth/token`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({ ...campos, resource: recurso(env) }).toString(),
  });
  const t = await res.json<Token>().catch(() => ({} as Token));
  if (!res.ok || !t.access_token) return { ok: false, status: res.status, invalido: t.error === 'invalid_grant' || t.error === 'invalid_client' || res.status === 401 };
  return { ok: true, t: t as Token & { access_token: string } };
}
const venceAt = (t: Token) => (Number(t.expires_in) > 0 ? new Date(Date.now() + Number(t.expires_in) * 1000).toISOString() : null);

// Pide el permiso: registra al Hub como app y arma la dirección a la que va el administrador.
async function empezar(env: Env, userId: number, origen: string) {
  await clave(env);   // sin la clave de cifrado, avisar antes de mandarlo a iniciar sesión
  const vuelta = `${origen}${VUELTA}`;
  const res = await pedir(`${servidor(env)}/oauth/register`, {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ client_name: 'Hub (solo lectura)', redirect_uris: [vuelta], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }),
  });
  const cli = await res.json<{ client_id?: string }>().catch(() => ({} as { client_id?: string }));
  if (!res.ok || !cli.client_id) throw new HttpError(502, `Inbound Tools no aceptó la conexión (${res.status}).`);
  const estado = aleatorio(), verificador = aleatorio();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM inbound_pedidos WHERE vence_at < ?').bind(now()),
    env.DB.prepare('INSERT INTO inbound_pedidos (estado_hash, client_id, verificador, vuelta, user_id, vence_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(await sha256(estado), cli.client_id, await cifrar(env, verificador), vuelta, userId, new Date(Date.now() + MINUTOS_PEDIDO * 60_000).toISOString()),
  ]);
  const reto = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verificador))));
  return `${servidor(env)}/oauth/authorize?${new URLSearchParams({ response_type: 'code', client_id: cli.client_id, redirect_uri: vuelta, code_challenge: reto,
    code_challenge_method: 'S256', state: estado, scope: 'mcp:full', resource: recurso(env) })}`;
}

// La vuelta de Inbound Tools. Tiene que ser la misma persona que la pidió, con su sesión del Hub, y una sola vez.
export const inboundVuelta = new Hono<{ Bindings: Env }>();
inboundVuelta.get(VUELTA, async (c) => {
  const env = c.env;
  const fin = (r: string) => c.redirect(`/settings?tab=integrations&inbound=${r}`);
  let user: User;
  try {
    const ctx = await authenticate(env, c.req.raw);
    if (ctx.realUser) return fin('error');
    user = ctx.user;
  } catch { return c.redirect('/login'); }
  if (user.role !== 'admin' || !tieneOperaciones) return fin('error');
  const estado = c.req.query('state') ?? '';
  const p = await env.DB.prepare('DELETE FROM inbound_pedidos WHERE estado_hash = ? AND user_id = ? RETURNING client_id, verificador, vuelta, vence_at')
    .bind(await sha256(estado), user.id).first<{ client_id: string; verificador: string; vuelta: string; vence_at: string }>();
  if (!p || p.vence_at < now()) return fin('vencido');
  const code = c.req.query('code');
  if (!code) return fin('cancelado');
  try {
    const r = await pedirToken(env, { grant_type: 'authorization_code', code, client_id: p.client_id, redirect_uri: p.vuelta, code_verifier: await descifrar(env, p.verificador) });
    if (!r.ok) return fin('error');
    const credencial = await cifrar(env, JSON.stringify({ acceso: r.t.access_token, renovar: r.t.refresh_token ?? null } satisfies Credencial));
    await env.DB.prepare(`INSERT INTO inbound_conexion (id, client_id, credencial, vence_at, user_id, conectada_at) VALUES (1, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET client_id = excluded.client_id, credencial = excluded.credencial, vence_at = excluded.vence_at, user_id = excluded.user_id,
        conectada_at = excluded.conectada_at, version = inbound_conexion.version + 1, error = NULL, probada_at = NULL`)
      .bind(p.client_id, credencial, venceAt(r.t), user.id, now()).run();
    return fin('ok');
  } catch { return fin('error'); }
});

// El token para leer, renovado si vence en menos de un minuto. Si dos pedidos lo renuevan a la vez, vale el primero que guardó.
async function acceso(env: Env, renovarYa?: number): Promise<{ token: string; version: number }> {
  const db = env.DB;
  const con = await leerConexion(db);
  if (!con) throw new HttpError(409, 'Inbound Tools no está conectado (Configuración → Integraciones).');
  if (con.error) throw new HttpError(409, RECONECTAR);
  const falla = async () => { await db.prepare('UPDATE inbound_conexion SET error = ? WHERE id = 1 AND version = ?').bind(RECONECTAR, con.version).run(); };
  let cred: Credencial;
  try { cred = JSON.parse(await descifrar(env, con.credencial)) as Credencial; } catch { await falla(); throw new HttpError(409, RECONECTAR); }
  const vencido = con.vence_at != null && Date.parse(con.vence_at) < Date.now() + 60_000;
  if (!vencido && renovarYa !== con.version) return { token: cred.acceso, version: con.version };
  if (!cred.renovar) { await falla(); throw new HttpError(409, RECONECTAR); }
  const r = await pedirToken(env, { grant_type: 'refresh_token', refresh_token: cred.renovar, client_id: con.client_id });
  if (!r.ok) {
    const otra = await leerConexion(db);
    if (otra && !otra.error && otra.version !== con.version) return { token: (JSON.parse(await descifrar(env, otra.credencial)) as Credencial).acceso, version: otra.version };
    if (r.invalido) { await falla(); throw new HttpError(409, RECONECTAR); }
    throw new HttpError(502, `Inbound Tools no renovó el permiso (${r.status}). Probá de nuevo en unos minutos.`);
  }
  await db.prepare('UPDATE inbound_conexion SET credencial = ?, vence_at = ?, version = version + 1 WHERE id = 1 AND version = ?')
    .bind(await cifrar(env, JSON.stringify({ acceso: r.t.access_token, renovar: r.t.refresh_token ?? cred.renovar } satisfies Credencial)), venceAt(r.t), con.version).run();
  return { token: r.t.access_token, version: con.version + 1 };
}

// ---------- Lectura por su MCP ----------

type Rpc = { id?: number; result?: Record<string, unknown>; error?: { code?: number } };
// La respuesta viene como JSON o como eventos (SSE), según el servidor.
export function leerRpc(texto: string, tipo: string, id: number): Rpc | null {
  const partes = tipo.includes('event-stream')
    ? texto.split(/\r?\n\r?\n/).map((e) => e.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n')).filter(Boolean)
    : [texto];
  for (const p of partes) {
    try { const m = [JSON.parse(p)].flat().find((x) => x && x.id === id); if (m) return m as Rpc; } catch { /* otro evento */ }
  }
  return null;
}

async function sesion(env: Env) {
  let cred = await acceso(env);
  let sesionId: string | null = null, protocolo: string | null = null, n = 0;
  const mandar = async (cuerpo: Record<string, unknown>) => {
    const hacer = () => pedir(recurso(env), { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', ...cuerpo }), headers: {
      'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${cred.token}`,
      ...(sesionId ? { 'mcp-session-id': sesionId } : {}), ...(protocolo ? { 'mcp-protocol-version': protocolo } : {}) } });
    let res = await hacer();
    if (res.status === 401) { cred = await acceso(env, cred.version); res = await hacer(); }
    if (res.status === 429) throw new HttpError(429, 'Inbound Tools pide esperar un minuto antes de volver a leer.');
    if (!res.ok) throw new HttpError(502, `Inbound Tools contestó con un error (${res.status}).`);
    return res;
  };
  const rpc = async (method: string, params: Record<string, unknown>) => {
    const id = ++n;
    const res = await mandar({ id, method, params });
    sesionId = res.headers.get('mcp-session-id') ?? sesionId;
    const texto = await res.text();
    if (texto.length > MAX_RESPUESTA) throw new HttpError(502, 'Inbound Tools mandó más datos de los esperados.');
    const r = leerRpc(texto, res.headers.get('content-type') ?? '', id);
    if (!r || r.error || !r.result) throw new HttpError(502, `Inbound Tools no pudo contestar (${method}).`);
    return r.result;
  };
  const ini = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'hub', version: '1.0.0' } });
  protocolo = String(ini.protocolVersion ?? '2025-06-18');
  await (await mandar({ method: 'notifications/initialized' })).body?.cancel();
  return rpc;
}

// Abre una sesión para leer: devuelve la función que llama a una herramienta de la lista fija. Es el ÚNICO lugar que lee datos de
// Inbound Tools. Quien la usa controla el permiso de la persona.
export async function abrirLectura(env: Env) {
  const rpc = await sesion(env);
  return async (herramienta: Lectura, args: Record<string, unknown> = {}): Promise<unknown> => {
    if (!(LECTURAS as readonly string[]).includes(herramienta)) throw new HttpError(403, 'El Hub solo lee de Inbound Tools.');
    const r = await rpc('tools/call', { name: herramienta, arguments: args });
    if (r.isError) throw new HttpError(502, `Inbound Tools no pudo contestar (${herramienta}).`);
    if (r.structuredContent) return r.structuredContent;
    const texto = (Array.isArray(r.content) ? r.content : []).map((x: { type?: string; text?: string }) => (x?.type === 'text' ? x.text ?? '' : '')).join('');
    try { return JSON.parse(texto) as unknown; } catch { throw new HttpError(502, `Inbound Tools mandó algo que el Hub no entiende (${herramienta}).`); }
  };
}

// ---------- API (montada en api.ts) ----------

export const inboundApi = new Hono<{ Bindings: Env; Variables: { ctx: Ctx } }>();
const puede = (u: User) => tieneOperaciones && (u.role === 'admin' || ladoComercial(u));
inboundApi.use('/linkedin/*', async (c, next) => {
  if (!puede(c.get('ctx').user)) throw new HttpError(403, 'LinkedIn no está en tu perfil.');
  await next();
});

const permiso = (v: number | null | undefined) => (v == null ? null : v === 1);

inboundApi.get('/linkedin/permiso', async (c) => {
  const r = await c.env.DB.prepare('SELECT linkedin_permiso AS p, linkedin_permiso_at AS at FROM users WHERE id = ?').bind(c.get('ctx').user.id).first<{ p: number | null; at: string | null }>();
  return c.json({ permite: permiso(r?.p), desde: r?.at ?? null });
});
// Cada persona, solo lo suyo: ni un administrador lo cambia por otra.
inboundApi.put('/linkedin/permiso', async (c) => {
  const b = await c.req.json<{ permite?: unknown }>().catch(() => ({} as { permite?: unknown }));
  if (typeof b.permite !== 'boolean') throw new HttpError(400, '`permite` va en true o false.');
  const at = now();
  const yo = c.get('ctx').user.id;
  // Si deja de permitir, sus números y sus conversaciones se borran. Los resúmenes ya escritos quedan en cada contacto.
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET linkedin_permiso = ?, linkedin_permiso_at = ? WHERE id = ?').bind(b.permite ? 1 : 0, at, yo),
    ...(b.permite ? [] : [
      c.env.DB.prepare('DELETE FROM linkedin_dias WHERE user_id = ?').bind(yo),
      c.env.DB.prepare('DELETE FROM linkedin_periodos WHERE user_id = ?').bind(yo),
      c.env.DB.prepare('DELETE FROM linkedin_resumenes WHERE chat_id IN (SELECT chat_id FROM linkedin_chats WHERE user_id = ?)').bind(yo),
      c.env.DB.prepare('DELETE FROM linkedin_chats WHERE user_id = ?').bind(yo),
      c.env.DB.prepare('DELETE FROM linkedin_bandejas WHERE user_id = ?').bind(yo),
    ]),
  ]);
  return c.json({ permite: b.permite, desde: at });
});
inboundApi.get('/linkedin/permisos', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const { results } = await c.env.DB.prepare(`SELECT u.id, u.name AS nombre, t.name AS equipo, u.linkedin_permiso AS p, u.linkedin_permiso_at AS desde
    FROM users u LEFT JOIN teams t ON t.id = u.team_id
    WHERE u.active = 1 AND u.deleted_at IS NULL AND (${conPerfilSql('comercial', 'u')} OR ${conPerfilSql('backoffice', 'u')} OR (u.role = 'admin' AND u.linkedin_permiso IS NOT NULL))
    ORDER BY u.name`).all<{ id: number; nombre: string; equipo: string | null; p: number | null; desde: string | null }>();
  return c.json({ personas: results.map(({ p, ...r }) => ({ ...r, permite: permiso(p) })) });
});

inboundApi.get('/linkedin/conexion', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const r = await c.env.DB.prepare(`SELECT i.conectada_at, i.error, i.probada_at, u.name AS cuenta_de FROM inbound_conexion i LEFT JOIN users u ON u.id = i.user_id WHERE i.id = 1`)
    .first<{ conectada_at: string; error: string | null; probada_at: string | null; cuenta_de: string | null }>();
  return c.json({ conectada: !!r && !r.error, ...(r ?? {}) });
});
inboundApi.post('/linkedin/conexion', async (c) => {
  const ctx = c.get('ctx');
  requireRole(ctx, 'admin');
  if (ctx.source !== 'crm') throw new HttpError(403, 'La conexión se hace desde la pantalla: hay que iniciar sesión en Inbound Tools.');
  return c.json({ url: await empezar(c.env, ctx.user.id, new URL(c.req.url).origin) });
});
inboundApi.delete('/linkedin/conexion', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const con = await leerConexion(c.env.DB);
  await c.env.DB.prepare('DELETE FROM inbound_conexion WHERE id = 1').run();
  // Avisarle a Inbound Tools para que el permiso deje de valer también allá. Si no contesta, acá ya no queda nada.
  if (con) c.executionCtx.waitUntil((async () => {
    const cred = JSON.parse(await descifrar(c.env, con.credencial)) as Credencial;
    await (await pedir(`${servidor(c.env)}/oauth/revoke`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: cred.renovar ?? cred.acceso, client_id: con.client_id }).toString() })).body?.cancel();
  })().catch(() => undefined));
  return c.json({ ok: true });
});
// Prueba la conexión sin leer datos de nadie: pregunta qué herramientas hay y si están las que usa el Hub.
inboundApi.post('/linkedin/conexion/probar', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const r = await (await sesion(c.env))('tools/list', {});
  const hay = new Set((Array.isArray(r.tools) ? r.tools : []).map((t: { name?: string }) => t?.name));
  const at = now();
  await c.env.DB.prepare('UPDATE inbound_conexion SET probada_at = ? WHERE id = 1').bind(at).run();
  return c.json({ ok: true, probada_at: at, faltan: LECTURAS.filter((l) => !hay.has(l)) });
});
