// Vigía del Hub: aviso inmediato cada 10 minutos (Salud del Hub, plan unificado, PR F; docs/SALUD.md).
//
// Pedido de Rodrigo del 17/12/2026: el Hub «nunca debería dejar de funcionar, sea como sea» y hay que anticiparse.
// El análisis diario mide el riesgo; este vigía mira cada 10 minutos, desde afuera de Cloudflare (GitHub Actions),
// lo que no puede esperar a mañana:
// - que el Hub conteste (/health), con 3 intentos separados 20 s para no avisar por un corte de un segundo;
// - que la base no esté ocupada en ráfaga (avisos «base ocupada» de los últimos 15 minutos en Analytics Engine).
// Si encuentra un problema, el workflow termina en rojo y GitHub le manda un mail a quien lo programó. Para no llenar la
// casilla, si ya hubo un aviso en la última hora, deja el detalle en el registro y no vuelve a avisar.
//
// El repositorio es público: el registro muestra solo cantidades y códigos, nunca datos del Hub.
const URL_HUB = (process.env.CRM_URL ?? '').replace(/\/$/, '');
const CF_TOKEN = process.env.CLOUDFLARE_API_TOKEN;
const CF_CUENTA = process.env.CLOUDFLARE_ACCOUNT_ID;
const GH_TOKEN = process.env.GH_TOKEN;
const REPO = process.env.GITHUB_REPOSITORY;
const RUN_ID = process.env.GITHUB_RUN_ID;

export const INTENTOS = 3;
export const ESPERA_MS = Number(process.env.VIGIA_ESPERA_MS ?? 20000);
export const TIEMPO_MAX_MS = 15000;
export const RAFAGA = 30;          // avisos «base ocupada» en 15 minutos que cuentan como ráfaga
export const LENTO_MS = 5000;      // /health más lento que esto se anota (no avisa solo)
export const SILENCIO_MIN = 60;    // después de un aviso, no repetir por esta cantidad de minutos

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

async function probarHealth() {
  const intentos = [];
  for (let i = 0; i < INTENTOS; i++) {
    const t0 = Date.now();
    try {
      const r = await fetch(`${URL_HUB}/health`, { signal: AbortSignal.timeout(TIEMPO_MAX_MS), redirect: 'manual' });
      intentos.push({ estado: r.status, ms: Date.now() - t0 });
      if (r.ok) return { ok: true, intentos };
    } catch (e) {
      intentos.push({ estado: e.name === 'TimeoutError' ? 'sin respuesta' : 'sin conexión', ms: Date.now() - t0 });
    }
    if (i < INTENTOS - 1) await dormir(ESPERA_MS);
  }
  return { ok: false, intentos };
}

async function baseOcupada() {
  if (!CF_TOKEN || !CF_CUENTA) return null;
  const sql = "SELECT SUM(_sample_interval) AS n FROM formas_hub_sobrecargas WHERE timestamp > NOW() - INTERVAL '15' MINUTE AND blob4 != 'Respaldo de la base'";
  try {
    const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${CF_CUENTA}/analytics_engine/sql`, {
      method: 'POST', headers: { authorization: `Bearer ${CF_TOKEN}` }, body: sql, signal: AbortSignal.timeout(TIEMPO_MAX_MS),
    });
    const t = await r.text();
    // Hasta que haya un primer aviso, la tabla no existe: no es un problema.
    if (!r.ok) return /unknown table|does not exist|not found/i.test(t) ? 0 : null;
    return Number(JSON.parse(t).data?.[0]?.n ?? 0);
  } catch { return null; }
}

// ¿Hubo otro aviso (corrida en rojo) en la última hora? Así no se repite el mail cada 10 minutos.
async function avisoReciente() {
  if (!GH_TOKEN || !REPO) return false;
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/vigia.yml/runs?status=failure&per_page=5`, {
      headers: { authorization: `Bearer ${GH_TOKEN}`, accept: 'application/vnd.github+json' },
    });
    if (!r.ok) return false;
    const desde = Date.now() - SILENCIO_MIN * 60000;
    return (await r.json()).workflow_runs.some((w) => String(w.id) !== String(RUN_ID) && Date.parse(w.created_at) > desde);
  } catch { return false; }
}

// Lo que hay que avisar, a partir de lo medido. Separado para poder probarlo.
export function problemas({ health, ocupada }) {
  const out = [];
  if (!health.ok) {
    out.push(`El Hub no contesta: ${health.intentos.map((i) => i.estado).join(', ')} en ${health.intentos.length} intentos. `
      + 'Mirá «Probar y publicar» (¿la última publicación?) y, si hace falta, «Volver a la versión anterior».');
  }
  if (ocupada != null && ocupada >= RAFAGA) {
    out.push(`La base está ocupada en ráfaga: ${ocupada} avisos «base ocupada» en 15 minutos. Mirá Configuración → Salud del Hub → «Base ocupada» para ver de dónde vienen.`);
  }
  return out;
}

async function main() {
  if (!URL_HUB) { console.log('Falta la variable CRM_URL: no hay nada que mirar.'); return; }
  const health = await probarHealth();
  const ocupada = await baseOcupada();
  const ms = health.intentos.at(-1)?.ms ?? 0;
  console.log(`Hub: ${health.ok ? 'contesta' : 'NO contesta'} (${health.intentos.map((i) => `${i.estado} en ${i.ms} ms`).join(', ')})`);
  console.log(`Base ocupada en 15 min: ${ocupada ?? 'no se pudo medir'}`);
  if (health.ok && ms > LENTO_MS) console.log(`Ojo: /health tardó ${ms} ms.`);
  const lista = problemas({ health, ocupada });
  const resumen = lista.length ? `## ⚠️ El Hub tiene un problema\n\n${lista.map((p) => `- ${p}`).join('\n')}\n` : '## El Hub anda bien\n';
  if (process.env.GITHUB_STEP_SUMMARY) (await import('node:fs')).appendFileSync(process.env.GITHUB_STEP_SUMMARY, resumen);
  if (!lista.length) return;
  for (const p of lista) console.log(`PROBLEMA: ${p}`);
  if (await avisoReciente()) {
    console.log(`Ya hubo un aviso en los últimos ${SILENCIO_MIN} minutos: no se repite el mail.`);
    return;
  }
  process.exitCode = 1; // en rojo: GitHub manda el mail
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
