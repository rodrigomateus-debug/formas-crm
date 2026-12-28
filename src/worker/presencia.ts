import { Hono } from 'hono';
import { esDeFormas, firmar, leerFirmado, mailInterno } from './auth';
import type { Ctx, Env, MensajeNuevo, User } from './env';
import { HttpError } from './env';

// Quién está usando el Hub ahora (pedido de Rodrigo del 24/12/2026; docs/PRESENCIA.md).
//
// Regla: NO carga la base. La lista vive en la memoria de un Durable Object (`Presencia`, uno solo para todo el Hub) y cada
// pantalla abierta le habla por un WebSocket. A D1 no se escribe nunca y no se la lee al conectar, al latir ni al cambiar de
// estado: el pase con el que se conecta va firmado en /meta, que ya sabe quién es. Se vuelve a leer el usuario solo al renovar el
// pase (cada 4 horas), y los nombres, solo si Claude pregunta.
//
// Quien lo usa a través de Claude no tiene una pantalla abierta: hace llamadas sueltas al conector. Cada una es una señal que se apaga
// sola a los cinco minutos (senalClaude).
//
// Qué se guarda: el id, si está activo mientras la pantalla está abierta y la hora de la última señal de Claude, que se borra al
// apagarse. Ni en qué pantalla está, ni qué le pidió a Claude, ni horarios, ni historial.

const HORAS_PASE = 4;
export const PROTOCOLO = 'presencia';
const SIN_LATIDO_MS = 3 * 60_000;   // la pantalla late cada minuto (también en segundo plano); tres sin latir: se fue sin avisar
const REVISAR_MS = 2 * 60_000;
export const PASE_VENCIDO = 4001;   // el código de cierre que le dice a la pantalla que pida un pase nuevo

const CLAUDE_MS = 5 * 60_000;        // cuánto dura una señal de Claude
const CADA_SENAL_MS = 60_000;       // una por minuto por persona alcanza, aunque haga cien llamadas

// abierto: tiene el Hub en una pantalla; activo: la está tocando; claude: cuándo fue su última llamada desde Claude, si es reciente.
export interface Persona { id: number; abierto: boolean; activo: boolean; claude?: number }
interface Pase { id: number; exp: number }
// v: con qué versión de la pantalla se conectó (web/src/versionNueva.ts); las de antes del 28/12/2026 no la dicen.
interface Ficha { id: number; activo: boolean; desde: number; hasta: number; v?: string }

// Un invitado de afuera («Solo mira» con mail de otro dominio) no ve al equipo ni aparece. Los del Depósito entran con código
// (mail interno) y son del equipo.
export const vePresencia = (env: Env, u: User) => mailInterno(u.email) || esDeFormas(env, u.email);

// Con una clave derivada: un pase no sirve como sesión ni una sesión como pase.
const clave = (env: Env) => `${env.SESSION_SECRET}:presencia`;

// Lo que va en /meta. El pase es siempre de la persona de la sesión, también en «Ver como»: mirar como otro no lo muestra conectado.
// Con un token (Claude, integraciones) no hay pase: preguntar algo desde Claude no es estar usando el Hub.
export async function presenciaPara(env: Env, ctx: Ctx) {
  const yo = ctx.realUser ?? ctx.user;
  if (!env.PRESENCIA || !env.SESSION_SECRET || ctx.source !== 'crm' || !vePresencia(env, yo)) return null;
  const pase = await firmar(clave(env), { id: yo.id, exp: Date.now() + HORAS_PASE * 3600_000 });
  return { pase, yo: yo.id, ve: vePresencia(env, ctx.user) };
}

const objeto = (env: Env) => env.PRESENCIA!.get(env.PRESENCIA!.idFromName('hub'));

// GET /api/presencia/vivo: la conexión. Va antes de los middlewares de index.ts porque esos leen la base. El navegador no puede
// mandar cabeceras en un WebSocket, así que el pase va como segundo «protocolo» (en la dirección quedaría en los registros).
export async function conectarPresencia(env: Env, req: Request) {
  if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') throw new HttpError(426, 'Esto es una conexión en vivo.');
  if (!env.PRESENCIA || !env.SESSION_SECRET) throw new HttpError(503, 'La presencia no está configurada.');
  const [protocolo, firmado] = (req.headers.get('sec-websocket-protocol') ?? '').split(',').map((x) => x.trim());
  const pase = protocolo === PROTOCOLO ? await leerFirmado<Pase>(clave(env), firmado) : null;
  if (!pase) throw new HttpError(401, 'El pase venció.');
  const v = /^[0-9a-f]{12}$/.exec(new URL(req.url).searchParams.get('v') ?? '')?.[0] ?? '';
  return objeto(env).fetch(`https://presencia/vivo?id=${pase.id}&hasta=${pase.exp}&v=${v}`, { headers: { upgrade: 'websocket' } });
}

// Una herramienta usada desde Claude (mcp.ts). Va aparte: la llamada no espera y, si esto falla, no se entera. Cuentan solo los Claude
// que conectó una persona («Conectar con Claude»); los tokens hechos a mano son integraciones, como el agente de facturación.
// Las tareas programadas y los hilos de una persona entran con esa misma conexión: no se pueden distinguir.
const avisadas = new Map<number, number>();
export function senalClaude(env: Env, ctx: Ctx, exec: { waitUntil(p: Promise<unknown>): void }) {
  try {
    const { id } = ctx.user, ya = Date.now();
    if (!env.PRESENCIA || !ctx.claudeConectado || !vePresencia(env, ctx.user) || ya - (avisadas.get(id) ?? 0) < CADA_SENAL_MS) return;
    avisadas.set(id, ya);
    exec.waitUntil(objeto(env).fetch(`https://presencia/claude?id=${id}`, { method: 'POST' }).catch(() => undefined));
  } catch { /* la presencia nunca rompe una llamada */ }
}

// Le llegó un mensaje (conversacion.ts, tareas.ts): se les avisa a las pantallas abiertas de esas personas, que suenan (web/src/
// AvisoMensajes.ts, docs/CONVERSACION.md). Por la misma conexión, así ninguna pantalla consulta la base más seguido. Va aparte: quien
// escribe no espera y, si esto falla, el mensaje igual queda y se ve en la próxima lectura.
export function avisarMensaje(env: Env, exec: { waitUntil(p: Promise<unknown>): void }, m: MensajeNuevo, para: () => Promise<number[]>) {
  if (!env.PRESENCIA) return;
  exec.waitUntil((async () => {
    const ids = await para();
    if (ids.length) await objeto(env).fetch('https://presencia/mensaje', { method: 'POST', body: JSON.stringify({ para: ids, mensaje: { tipo: m.tipo, id: m.id, en: m.en } }) });
  })().catch(() => undefined));
}

type App = { Bindings: Env; Variables: { ctx: Ctx } };
export const presenciaApi = new Hono<App>();

presenciaApi.get('/presencia/pase', async (c) => c.json({ presencia: await presenciaPara(c.env, c.get('ctx')) }));

// La misma lista, con nombres, para Claude (presenciaMcp.ts).
presenciaApi.get('/presencia', async (c) => {
  if (!vePresencia(c.env, c.get('ctx').user)) throw new HttpError(403, 'Quién está en el Hub lo ve solo el equipo.');
  if (!c.env.PRESENCIA) throw new HttpError(503, 'La presencia no está configurada.');
  const { personas, ahora, versiones = [] } = await (await objeto(c.env).fetch('https://presencia/lista'))
    .json<{ personas: Persona[]; ahora: number; versiones?: Array<{ id: number; v: string | null }> }>();
  // Quién tiene alguna pestaña con una versión vieja. La publicada sale del mismo archivo que miran las pantallas; si no está, no se dice nada.
  const publicada = await c.env.ASSETS.fetch(new Request(new URL('/version.json', c.req.url))).then((r) => r.json<{ version?: string }>()).then((x) => x.version, () => undefined);
  const vieja = new Set(publicada ? versiones.filter((x) => x.v !== publicada).map((x) => x.id) : []);
  const { results } = await c.env.DB.prepare('SELECT id, name FROM users WHERE id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(personas.map((p) => p.id))).all<{ id: number; name: string }>();
  const nombre = new Map(results.map((u) => [u.id, u.name]));
  return c.json({ personas: personas.filter((p) => nombre.has(p.id)).map((p) => ({ id: p.id, nombre: nombre.get(p.id), abierto: p.abierto, activo: p.activo, ...(vieja.has(p.id) ? { version_vieja: true } : {}),
    ...(p.claude ? { con_claude_hace_min: Math.floor((ahora - p.claude) / 60_000) } : {}) })) });
});

// Una persona cuenta una vez aunque tenga varias pestañas, la compu y el celular, o además use Claude: está activa si lo está en alguna.
export function juntar(fichas: Array<{ id: number; activo: boolean }>, claude: Iterable<[number, number]> = []): Persona[] {
  const m = new Map<number, Persona>();
  for (const f of fichas) m.set(f.id, { id: f.id, abierto: true, activo: f.activo || !!m.get(f.id)?.activo });
  for (const [id, at] of claude) m.set(id, { ...(m.get(id) ?? { id, abierto: false, activo: false }), claude: at });
  return [...m.values()].sort((a, b) => a.id - b.id);
}

// Los WebSockets hibernan: Cloudflare sostiene las conexiones y contesta los latidos («.» → «:») sin despertar al objeto, que
// corre solo cuando alguien entra, sale, cambia de estado o usa Claude, y cada dos minutos para sacar a quien se fue sin avisar.
export class Presencia implements DurableObject {
  private ultima = '';   // lo último que se mandó; si hibernó, vacío: se manda de nuevo y listo
  private claude = new Map<number, number>();   // id → última señal; en el almacenamiento del objeto (no en D1) para no perderla al hibernar

  constructor(private ctx: DurableObjectState) {
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('.', ':'));
    void ctx.blockConcurrencyWhile(async () => { this.claude = await ctx.storage.get<Map<number, number>>('claude') ?? new Map(); });
  }

  async fetch(req: Request) {
    const url = new URL(req.url);
    const id = Number(url.searchParams.get('id'));
    if (url.pathname === '/lista') {
      this.sacarCaidos();
      const versiones = this.abiertos().map((ws) => ws.deserializeAttachment() as Ficha).map((f) => ({ id: f.id, v: f.v ?? null }));
      return Response.json({ personas: this.personas(), ahora: Date.now(), versiones });
    }
    if (url.pathname === '/claude') {
      this.claude.set(id, Date.now());
      await this.ctx.storage.put('claude', this.claude);
      this.publicar();
      await this.revisarDespues();
      return new Response(null, { status: 204 });
    }
    if (url.pathname === '/mensaje') {
      const { para, mensaje } = await req.json<{ para: number[]; mensaje: MensajeNuevo }>();
      const m = JSON.stringify({ mensaje });
      for (const ws of this.abiertos()) {
        if (para.includes((ws.deserializeAttachment() as Ficha).id)) { try { ws.send(m); } catch { /* se está cerrando */ } }
      }
      return new Response(null, { status: 204 });
    }
    const { 0: cliente, 1: ws } = new WebSocketPair();
    this.ctx.acceptWebSocket(ws);
    ws.serializeAttachment({ id, activo: true, desde: Date.now(), hasta: Number(url.searchParams.get('hasta')), v: url.searchParams.get('v') || undefined } satisfies Ficha);
    this.sacarCaidos();
    if (!this.publicar()) ws.send(this.mensaje(this.ultima));   // nada cambió para los demás (otra pestaña de alguien que ya estaba)
    await this.revisarDespues();
    return new Response(null, { status: 101, webSocket: cliente, headers: { 'sec-websocket-protocol': PROTOCOLO } });
  }

  webSocketMessage(ws: WebSocket, msg: string | ArrayBuffer) {
    if (msg !== 'activo' && msg !== 'inactivo') return;
    const f = ws.deserializeAttachment() as Ficha;
    if (f.activo === (msg === 'activo')) return;
    ws.serializeAttachment({ ...f, activo: msg === 'activo' } satisfies Ficha);
    this.publicar();
  }

  webSocketClose() { this.publicar(); }
  webSocketError() { this.publicar(); }

  async alarm() {
    this.sacarCaidos();
    const quedan = new Map(this.conClaude());
    if (quedan.size !== this.claude.size) {
      this.claude = quedan;
      if (quedan.size) await this.ctx.storage.put('claude', quedan); else await this.ctx.storage.delete('claude');
    }
    this.publicar();
    if (quedan.size || this.abiertos().length) await this.ctx.storage.setAlarm(Date.now() + REVISAR_MS);
  }

  private async revisarDespues() {
    if (await this.ctx.storage.getAlarm() == null) await this.ctx.storage.setAlarm(Date.now() + REVISAR_MS);
  }
  private conClaude() { const ya = Date.now(); return [...this.claude].filter(([, at]) => ya - at < CLAUDE_MS); }
  private abiertos() { return this.ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN); }
  private personas() { return juntar(this.abiertos().map((ws) => ws.deserializeAttachment() as Ficha), this.conClaude()); }

  // Una compu que se durmió o se quedó sin internet no avisa que se fue: se nota porque deja de latir.
  private sacarCaidos() {
    const ya = Date.now();
    for (const ws of this.abiertos()) {
      const f = ws.deserializeAttachment() as Ficha;
      const latido = Math.max(f.desde, this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0);
      if (ya > f.hasta) ws.close(PASE_VENCIDO, 'pase vencido');
      else if (ya - latido > SIN_LATIDO_MS) ws.close(4000, 'sin latido');
    }
  }

  // Con la hora del servidor, para que «hace 2 min» no dependa del reloj de cada compu.
  private mensaje(personas: string) { return `{"ahora":${Date.now()},"personas":${personas}}`; }

  // Le manda la lista a todos, solo si cambió. Devuelve si la mandó.
  private publicar() {
    const personas = JSON.stringify(this.personas());
    if (personas === this.ultima) return false;
    this.ultima = personas;
    const m = this.mensaje(personas);
    for (const ws of this.abiertos()) { try { ws.send(m); } catch { /* se está cerrando */ } }
    return true;
  }
}
