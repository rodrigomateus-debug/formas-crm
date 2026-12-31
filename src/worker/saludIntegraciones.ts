import type { Env } from './env';
import { finnegansToken, finnegansState } from './finnegans';
import { serviceToken } from './google';
import { MODELO_RESUMEN, suscripcionDarwin } from './darwin';
import { cuentaSes, leerEnvio } from './envio';
import { cu } from './clickup';
import { BAJAS_CLAUDE, BAJAS_OPENAI, evaluarBoceteador, leerBajas, modelosBoceteador, textoBajas } from './modelosIa';
import { MODELO } from './remitos';
import { avisoFinnegans, type Integracion } from './saludBaseCalc';

// Salud del Hub, PR B del plan unificado (pedido de Rodrigo del 17/12/2026: «nunca debería dejar de funcionar»; docs/SALUD.md):
// una vez por día, con el informe de la base, se prueba cada conexión con otro servicio con la llamada más barata que
// confirma que la clave sirve, y se mira si lo que llega de ese servicio sigue llegando. Así una clave vencida, una
// suscripción que se cayó o una cuota por terminarse se ven antes de que alguien note que «no entran los mails».
//
// Ninguna prueba cambia nada afuera: piden un token, leen la cuenta o una lista. Cada una tiene su tope de tiempo y si falla
// sigue la próxima.

const ESPERA_MS = 12_000;
const conTope = <T>(p: Promise<T>) => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error(`No contestó en ${ESPERA_MS / 1000} s`)), ESPERA_MS))]);
const horas = (iso: string | null | undefined) => (iso ? (Date.now() - Date.parse(iso)) / 3600_000 : Infinity);
const esHabil = () => { const d = new Date(Date.now() - 3 * 3600_000); return d.getUTCDay() >= 1 && d.getUTCDay() <= 5; };

// Un token de GitHub: si sirve y cuándo vence (GitHub lo dice en el encabezado de cualquier respuesta).
async function tokenGithub(env: Env, token: string) {
  const r = await fetch(`${env.GITHUB_API_URL ?? 'https://api.github.com'}/rate_limit`, { headers: { authorization: `Bearer ${token}`, 'user-agent': 'formas-hub-salud', accept: 'application/vnd.github+json' } });
  if (r.status === 401) throw new Error('GitHub rechazó el token (vencido o revocado)');
  const vence = r.headers.get('github-authentication-token-expiration');
  return { vence: vence ? new Date(vence.replace(' UTC', 'Z').replace(' ', 'T')).toISOString() : null };
}

export async function probarIntegraciones(env: Env): Promise<Integracion[]> {
  const res: Integracion[] = [];
  const probar = async (clave: string, nombre: string, critica: boolean, configurada: boolean, fn: () => Promise<Partial<Integracion> | void>) => {
    if (!configurada) { res.push({ clave, nombre, critica, configurada: false, ok: true, detalle: 'No está configurada.' }); return; }
    try {
      const r = (await conTope(fn())) ?? {};
      res.push({ clave, nombre, critica, configurada: true, ok: true, detalle: 'Anda.', ...r });
    } catch (e) {
      res.push({ clave, nombre, critica, configurada: true, ok: false, detalle: String((e as Error).message ?? e).slice(0, 300) });
    }
  };

  // Finnegans: pedidos, facturas, remitos. La clave y que la lectura de facturas no esté trabada.
  await probar('finnegans', 'Finnegans', true, !!(env.FINNEGANS_CLIENT_ID && env.FINNEGANS_CLIENT_SECRET), async () => {
    if (!(await finnegansToken(env))) throw new Error('No devolvió token');
    const st = await finnegansState(env.DB);
    if (st.error) return { ok: false, detalle: `La clave anda, pero la última lectura falló: ${st.error}`.slice(0, 300) };
    // Las que se siguen intentando (misma condición que syncFacturas), desde cuándo espera la más vieja.
    const cola = await env.DB.prepare(`SELECT MIN(p.created_at) AS desde FROM facturas_pendientes p JOIN records r ON r.id = p.record_id AND r.archived = 0
      WHERE p.intentos < 5`).first<{ desde: string | null }>();
    const aviso = st.at ? avisoFinnegans(horas(st.at), cola?.desde ? horas(cola.desde) : 0) : null;
    if (aviso) return { aviso };
  });

  // Google (Gmail y Calendar, por delegación de dominio): que la cuenta de servicio pueda entrar, y que Gmail se lea.
  await probar('google', 'Gmail y Calendar (Google)', true, !!env.GOOGLE_SA_JSON && !!env.ADMIN_EMAIL, async () => {
    await serviceToken(env, env.ADMIN_EMAIL!);
    const r = await env.DB.prepare("SELECT value FROM settings WHERE key = 'gmail_last_run'").first<{ value: string }>();
    const at = r ? (JSON.parse(r.value) as { at?: string }).at : null;
    if (at && horas(at) > 2) return { aviso: `Gmail no se lee hace ${Math.round(horas(at))} horas.` };
  });

  // Darwin: que la suscripción a los eventos siga apuntando al Hub (si se cae, no entran leads ni conversaciones).
  await probar('darwin', 'Darwin', true, !!env.DARWIN_API_KEY, async () => {
    const s = await suscripcionDarwin(env, env.APP_URL ?? '');
    if (!s.configurada) return { ok: false, detalle: 'La clave anda, pero Darwin no tiene la suscripción al Hub: no entran leads. Reconectar en Configuración.' };
    const u = await env.DB.prepare('SELECT MAX(created_at) AS at FROM darwin_eventos').first<{ at: string | null }>().catch(() => null);
    if (esHabil() && u?.at && horas(u.at.replace(' ', 'T') + (u.at.includes('Z') ? '' : 'Z')) > 24) return { aviso: 'No llegó ningún evento de Darwin en 24 horas hábiles.' };
  });

  // Amazon SES (envío de campañas): que la cuenta no esté en revisión o suspendida y cuánto queda de la cuota del día.
  const envio = await leerEnvio(env.DB).catch(() => null);
  await probar('ses', 'Amazon SES (campañas)', false, !!(envio?.activo && env.AWS_SES_ACCESS_KEY_ID), async () => {
    const c = await cuentaSes(env, envio!.region);
    if (!c.enviando || (c.estado && c.estado !== 'HEALTHY')) return { ok: false, detalle: `Amazon tiene la cuenta en «${c.estado ?? 'sin envío'}»: los mails no salen.` };
    if (c.max_24h && c.enviados_24h != null && c.enviados_24h / c.max_24h >= 0.8) return { aviso: `Usó ${c.enviados_24h} de ${c.max_24h} mails del día.` };
  });

  // Claude (Anthropic): remitos, resúmenes de Darwin, la charla semanal. La clave y que los modelos que usa el Hub
  // sigan vigentes, sin gastar (la ficha de cada modelo).
  await probar('anthropic', 'Claude (API)', false, !!env.ANTHROPIC_API_KEY, async () => {
    const base = (env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/$/, '');
    const modelos = [...new Set([MODELO, MODELO_RESUMEN])];
    const caidos: string[] = [];
    for (const m of modelos) {
      const r = await fetch(`${base}/v1/models/${m}`, { headers: { 'x-api-key': env.ANTHROPIC_API_KEY!, 'anthropic-version': '2023-06-01' } });
      if (r.status === 401 || r.status === 403) throw new Error('Rechazó la clave');
      if (r.status === 404) { caidos.push(m); continue; }
      if (!r.ok) throw new Error(`Contestó ${r.status}`);
    }
    if (caidos.length) return { ok: false, detalle: `Ya no existe el modelo ${caidos.join(' ni ')}: cambiarlo en el código (MODELO en remitos.ts, MODELO_RESUMEN en darwin.ts).` };
    const bajas = await leerBajas(BAJAS_CLAUDE, modelos);
    if (bajas.length) return { aviso: `${textoBajas(bajas)}. Hay que cambiarlo en el código antes (MODELO en remitos.ts, MODELO_RESUMEN en darwin.ts).` };
  });

  // La IA del Boceteador (OpenAI): que sus modelos sigan vigentes, y avisar si cambió solo a uno más nuevo (modelosIa.ts).
  await probar('boceteador_ia', 'IA del Boceteador (OpenAI)', false, env.APP_URL === 'https://hub.formas.ar' && !env.DEV_USER_EMAIL, async () => {
    const e = await modelosBoceteador();
    const clave = 'boceteador_ia_modelo';
    const antes = await env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind(clave).first<{ value: string }>();
    const r = evaluarBoceteador(e, await leerBajas(BAJAS_OPENAI, e.modelos), antes?.value ?? null);
    if (e.leida && antes?.value !== e.en_uso) await env.DB.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(clave, e.en_uso).run();
    return r;
  });

  // ElevenLabs (la charla semanal y la grabación de EOS): la clave y cuántos caracteres quedan del mes.
  await probar('elevenlabs', 'ElevenLabs (charla semanal y reunión de EOS)', false, !!env.ELEVENLABS_API_KEY, async () => {
    const r = await fetch(`${(env.ELEVENLABS_API_URL || 'https://api.elevenlabs.io').replace(/\/$/, '')}/v1/user/subscription`, { headers: { 'xi-api-key': env.ELEVENLABS_API_KEY! } });
    if (r.status === 401) throw new Error('Rechazó la clave');
    if (!r.ok) throw new Error(`Contestó ${r.status}`);
    const s = await r.json() as { character_count?: number; character_limit?: number; next_character_count_reset_unix?: number };
    if (s.character_limit && (s.character_count ?? 0) / s.character_limit >= 0.9) return { aviso: `Usó el ${Math.round((s.character_count ?? 0) / s.character_limit * 100)} % de los caracteres del mes.` };
  });

  // ClickUp: ya no es la fuente de Producción, pero todavía se lee lo que quedó.
  await probar('clickup', 'ClickUp', false, !!env.CLICKUP_TOKEN, async () => { await cu(env, '/user'); });

  // Los tokens de GitHub del Hub: el de facturación (despierta al agente) y el de las tareas de GitHub.
  if (env.FACT_GH_TOKEN) await probar('github_facturacion', 'GitHub (agente de facturación)', true, true, () => tokenGithub(env, env.FACT_GH_TOKEN!));
  if (env.GITHUB_DISPATCH_TOKEN) await probar('github_tareas', 'GitHub (tareas del Hub)', false, true, () => tokenGithub(env, env.GITHUB_DISPATCH_TOKEN!));

  return res;
}
