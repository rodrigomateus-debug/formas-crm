import type { Env } from './env';
import { HttpError, now } from './env';
import { facturacionConfig } from './facturacion';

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

export const disparoConfigurado = (env: Env) => !!env.FACT_AGENTE_URL && !!env.FACT_AGENTE_TOKEN;

export async function estadoDisparo(env: Env) {
  return { configurado: disparoConfigurado(env), ...(await leer(env.DB)) };
}

// Lo que espera al agente y nadie está trabajando: nuevas o contestadas (siempre), y aprobadas, a medio grabar o en revisión
// que ningún agente tomó en los últimos 30 minutos (una corrida que se cortó).
async function sinTomar(db: D1Database) {
  const { results } = await db.prepare(`SELECT id, estado, tomada_at, agente_sesion FROM facturaciones
    WHERE estado IN ('solicitada', 'en_revision', 'aprobada', 'emitiendo') ORDER BY id`).all<{ id: number; estado: string; tomada_at: string | null; agente_sesion: string | null }>();
  return results.filter((f) => f.estado === 'solicitada' || !f.tomada_at || Date.now() - Date.parse(f.tomada_at) >= TOMA_DURA);
}

export type ResultadoDisparo = { disparado: boolean; motivo: string; sesion_url?: string };

export async function despertarAgente(env: Env, origen: 'evento' | 'cron' | 'prueba'): Promise<ResultadoDisparo> {
  if (!disparoConfigurado(env)) return { disparado: false, motivo: 'sin_configurar' };
  if (!(await facturacionConfig(env.DB)).activa) return { disparado: false, motivo: 'apagada' };
  const cola = await sinTomar(env.DB);
  if (!cola.length && origen !== 'prueba') return { disparado: false, motivo: 'nada_pendiente' };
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
