import type { Ctx, Env } from './env';
import { HttpError, now } from './env';
import { abiertaPara, evento, facturacionConfig, puedeResponder } from './facturacion';

// Despertar al agente de facturación (docs/FACTURACION.md, etapa 2). El agente es una tarea programada de Claude sin horario,
// en la cuenta de quien factura (corre con su suscripción), con un disparador por API: el Hub le hace un POST cuando hay algo
// para hacer. Lo que hace el agente lo decide la cola (facturacion_pendientes), no el aviso: el aviso solo lo despierta.
//
// Secretos del Worker (wrangler secret put): FACT_AGENTE_URL (la «Fire URL» de la tarea) y FACT_AGENTE_TOKEN (su token).
// Sin los dos, no se dispara nada y el agente se corre a mano.
//
// Cuándo: al pedir una factura, al contestar una pregunta, al pedir cambios y al aprobar (enseguida, salvo que ya se haya
// despertado en los últimos 2 minutos: esa corrida repasa la cola entera), y en el cron cada 10 minutos si quedó algo sin
// tomar y la última vez fue hace más de 10 minutos (si una corrida se cortó o el aviso falló). Tope: 20 por hora (Claude
// acepta 30 por hora por tarea).

const CLAVE = 'facturacion_disparo';
const ESPERA_EVENTO = 2 * 60_000;
const ESPERA_CRON = 10 * 60_000;
const TOPE_HORA = 20;
const TOMA_DURA = 30 * 60_000;   // igual que en facturacion.ts

export interface DisparoEstado {
  ultimo_at?: string;        // el último intento
  ok?: boolean;
  sesion_url?: string;       // la sesión de Claude que abrió el último aviso bueno
  error?: string;
  hora?: string;             // la hora (UTC, AAAA-MM-DDTHH) que cuenta el tope
  en_hora?: number;
}

async function leer(db: D1Database): Promise<DisparoEstado> {
  const r = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(CLAVE).first<{ value: string }>();
  return r ? JSON.parse(r.value) : {};
}
async function guardar(db: D1Database, e: DisparoEstado) {
  await db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(CLAVE, JSON.stringify(e)).run();
}

const rutinaConfigurada = (env: Env) => !!env.FACT_AGENTE_URL && !!env.FACT_AGENTE_TOKEN;
// Por dónde se despierta al agente: la tarea programada de Claude con disparador por API (si está configurada) o, si no, el
// workflow del repo privado del agente en GitHub Actions (el mismo de «Urgente»). Desde el 07/12/2026 «Facturar» y «Aprobar»
// lo despiertan en el momento por GitHub (pedido de Rodrigo: que facture al aprobar, sin esperar la corrida de la hora).
export const canalDisparo = (env: Env): 'rutina' | 'github' | null => (rutinaConfigurada(env) ? 'rutina' : env.FACT_GH_TOKEN ? 'github' : null);
export const disparoConfigurado = (env: Env) => canalDisparo(env) !== null;

export async function estadoDisparo(env: Env) {
  return { configurado: disparoConfigurado(env), canal: canalDisparo(env), ...(await leer(env.DB)) };
}

// Lo que espera al agente y nadie está trabajando: nuevas o contestadas (siempre), y aprobadas, a medio grabar o en revisión
// que ningún agente tomó en los últimos 30 minutos (una corrida que se cortó).
async function sinTomar(db: D1Database) {
  const { results } = await db.prepare(`SELECT id, estado, tomada_at, agente_sesion FROM facturaciones
    WHERE estado IN ('solicitada', 'en_revision', 'aprobada', 'emitiendo') AND bloqueo_id IS NULL ORDER BY id`).all<{ id: number; estado: string; tomada_at: string | null; agente_sesion: string | null }>();
  return results.filter((f) => f.estado === 'solicitada' || !f.tomada_at || Date.now() - Date.parse(f.tomada_at) >= TOMA_DURA);
}

export type ResultadoDisparo = { disparado: boolean; motivo: string; sesion_url?: string };

export async function despertarAgente(env: Env, origen: 'evento' | 'cron' | 'prueba'): Promise<ResultadoDisparo> {
  const canal = canalDisparo(env);
  if (!canal) return { disparado: false, motivo: 'sin_configurar' };
  if (!(await facturacionConfig(env.DB)).activa) return { disparado: false, motivo: 'apagada' };
  const cola = await sinTomar(env.DB);
  if (!cola.length && origen !== 'prueba') return { disparado: false, motivo: 'nada_pendiente' };
  if (canal === 'github') return despertarPorGithub(env, origen, cola);
  const e = await leer(env.DB);
  const desde = e.ultimo_at ? Date.now() - Date.parse(e.ultimo_at) : Infinity;
  if (origen !== 'prueba' && e.ok && desde < (origen === 'cron' ? ESPERA_CRON : ESPERA_EVENTO)) return { disparado: false, motivo: 'reciente' };
  // Si el último falló, el cron reintenta igual cada 10 minutos (no cada 2, para no insistir contra algo caído).
  if (origen === 'evento' && !e.ok && desde < ESPERA_CRON) return { disparado: false, motivo: 'reintento_en_cron' };
  const hora = new Date().toISOString().slice(0, 13);
  const enHora = e.hora === hora ? e.en_hora ?? 0 : 0;
  if (enHora >= TOPE_HORA) return { disparado: false, motivo: 'tope_hora' };

  const base = (env.APP_URL ?? '').replace(/\/$/, '');
  const texto = cola.length
    ? `Hay ${cola.length} ${cola.length === 1 ? 'solicitud' : 'solicitudes'} de facturación en el Hub (${cola.map((f) => `#${f.id} ${f.estado}`).join(', ')}). Empezá por facturacion_pendientes.`
    : 'Prueba del disparo desde Configuración → Facturación: no hay solicitudes. Llamá a facturacion_pendientes y terminá.';
  const sig: DisparoEstado = { ...e, ultimo_at: now(), hora, en_hora: enHora + 1 };
  try {
    const res = await fetch(env.FACT_AGENTE_URL!, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.FACT_AGENTE_TOKEN}`,
        'anthropic-beta': 'experimental-cc-routine-2026-04-01',
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ text: `${texto}${base ? ` Hub: ${base}` : ''}` }),
      signal: AbortSignal.timeout(15_000),
    });
    const cuerpo = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${cuerpo.slice(0, 300)}`);
    let url: string | undefined;
    try { url = JSON.parse(cuerpo).claude_code_session_url; } catch { /* sin cuerpo JSON: igual se disparó */ }
    sig.ok = true; sig.error = undefined; sig.sesion_url = url;
    // El link a la sesión queda en las solicitudes que va a trabajar (lo ven quienes aprueban), si el agente no puso otro.
    if (url && cola.length) {
      await env.DB.prepare(`UPDATE facturaciones SET agente_sesion = ? WHERE id IN (${cola.map(() => '?').join(',')})`)
        .bind(url, ...cola.map((f) => f.id)).run();
    }
    await guardar(env.DB, sig);
    return { disparado: true, motivo: 'ok', sesion_url: url };
  } catch (err) {
    sig.ok = false; sig.error = String((err as Error).message).slice(0, 500);
    await guardar(env.DB, sig);
    if (origen === 'prueba') throw new HttpError(502, `No se pudo despertar al agente: ${sig.error}`);
    console.error('facturación: no se pudo despertar al agente', sig.error);
    return { disparado: false, motivo: 'error' };
  }
}

// ---------- Corrida urgente (GitHub Actions) ----------
//
// La tarea programada corre cada hora en horario laboral. Para lo que no puede esperar, el botón «Urgente: revisarla ya» del
// pedido dispara el workflow `agente.yml` del repo privado del agente (FACT_GH_REPO), que corre Claude Code con el mismo
// skill y el mismo usuario del Hub. Es privado porque sus registros muestran clientes e importes. Lo pueden tocar quien pidió
// la factura, quien puede pedirla y quien aprueba; una vez cada 10 minutos por solicitud y 6 por hora en total.

const REPO_AGENTE = 'rodrigomateus-debug/formas-facturacion-agente';
const WORKFLOW_AGENTE = 'agente.yml';
const URGENTE_ESPERA_MIN = 10;
const URGENTE_TOPE_HORA = 6;
const GH_ESPERA_CRON = 30 * 60_000;   // el cron reintenta por GitHub cada 30 minutos como mucho (cada corrida gasta minutos de Actions)

async function dispararWorkflow(env: Env, solicitud: string) {
  const url = `${env.GITHUB_API_URL ?? 'https://api.github.com'}/repos/${env.FACT_GH_REPO ?? REPO_AGENTE}/actions/workflows/${WORKFLOW_AGENTE}/dispatches`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${env.FACT_GH_TOKEN}`, accept: 'application/vnd.github+json', 'user-agent': 'formas-crm', 'x-github-api-version': '2022-11-28', 'content-type': 'application/json' },
    body: JSON.stringify({ ref: 'main', inputs: { solicitud } }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`GitHub HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

// Sin tarea programada con disparador, cada paso que deja trabajo para el agente (pedir, contestar, pedir cambios, aprobar) lo
// despierta enseguida en GitHub Actions. No hace falta esperar entre avisos: el workflow corre de a uno y GitHub deja uno solo
// en espera, que repasa la cola entera. Queda anotado en cada solicitud («el agente arrancó») para que el pedido lo diga.
async function despertarPorGithub(env: Env, origen: 'evento' | 'cron' | 'prueba', cola: { id: number }[]): Promise<ResultadoDisparo> {
  const e = await leer(env.DB);
  const desde = e.ultimo_at ? Date.now() - Date.parse(e.ultimo_at) : Infinity;
  if (origen === 'cron' && desde < GH_ESPERA_CRON) return { disparado: false, motivo: 'reciente' };
  const hora = new Date().toISOString().slice(0, 13);
  const enHora = e.hora === hora ? e.en_hora ?? 0 : 0;
  if (origen !== 'prueba' && enHora >= TOPE_HORA) return { disparado: false, motivo: 'tope_hora' };
  const sig: DisparoEstado = { ...e, ultimo_at: now(), hora, en_hora: enHora + 1, sesion_url: undefined };
  try {
    await dispararWorkflow(env, cola.map((f) => f.id).join(',') || 'prueba');
    sig.ok = true; sig.error = undefined;
    await guardar(env.DB, sig);
    if (cola.length) {
      await env.DB.batch(cola.map((f) => env.DB.prepare("INSERT INTO facturacion_eventos (facturacion_id, tipo, texto, user_id) VALUES (?, 'disparo', NULL, NULL)").bind(f.id)));
    }
    return { disparado: true, motivo: 'ok' };
  } catch (err) {
    sig.ok = false; sig.error = String((err as Error).message).slice(0, 500);
    await guardar(env.DB, sig);
    if (origen === 'prueba') throw new HttpError(502, `No se pudo despertar al agente: ${sig.error}`);
    console.error('facturación: no se pudo despertar al agente por GitHub', sig.error);
    return { disparado: false, motivo: 'error' };
  }
}

export async function pedirUrgente(env: Env, ctx: Ctx, id: number) {
  const { f, row } = await abiertaPara(env, ctx, id);
  await puedeResponder(env, ctx, f, row);
  if (!env.FACT_GH_TOKEN) throw new HttpError(400, 'La corrida urgente del agente no está configurada.');
  if (!(await facturacionConfig(env.DB)).activa) throw new HttpError(403, 'La facturación desde el Hub está apagada (Configuración).');
  const tomadaRecien = f.estado === 'en_revision' && !!f.tomada_at && Date.now() - Date.parse(f.tomada_at) < TOMA_DURA;
  if (!['solicitada', 'en_revision', 'aprobada', 'emitiendo'].includes(f.estado) || tomadaRecien) {
    throw new HttpError(409, tomadaRecien ? 'El agente ya la está revisando.'
      : f.estado === 'con_preguntas' ? 'El agente está esperando una respuesta: contestá la pregunta primero.'
      : f.estado === 'para_aprobar' ? 'La propuesta está esperando la aprobación.' : 'Esta facturación ya terminó.');
  }
  const reciente = await env.DB.prepare(`SELECT 1 FROM facturacion_eventos WHERE facturacion_id = ? AND tipo = 'urgente'
    AND created_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?)`).bind(id, `-${URGENTE_ESPERA_MIN} minutes`).first();
  if (reciente) throw new HttpError(429, `Ya se pidió hace menos de ${URGENTE_ESPERA_MIN} minutos: el agente está en camino.`);
  const enHora = await env.DB.prepare(`SELECT COUNT(*) AS n FROM facturacion_eventos WHERE tipo = 'urgente'
    AND created_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-60 minutes')`).first<{ n: number }>();
  if ((enHora?.n ?? 0) >= URGENTE_TOPE_HORA) throw new HttpError(429, 'Se pidieron muchas corridas urgentes en la última hora: esperá la próxima corrida del agente.');

  try { await dispararWorkflow(env, String(id)); } catch (err) {
    throw new HttpError(502, `No se pudo despertar al agente (${String((err as Error).message).split(':')[0]}).`);
  }
  await evento(env.DB, ctx, id, 'urgente', null);
  return { ok: true };
}
