// Las fotos y el costo del logo de los productos (y los totales de los pedidos) los carga el workflow de GitHub
// «Totales de pedidos» (.github/workflows/pedidos-totales.yml). Su cron de GitHub tendría que correr cada hora de 9 a 20,
// pero GitHub saltea muchas corridas programadas: a fines de noviembre de 2026 corría 1 a 3 veces por día, y un PDV
// cargado a la mañana seguía a la noche sin el costo del logo ni las fotos de su cotización (aviso de Rodrigo del
// 01/12/2026, PDV 31889). Acá el cron del Worker, que sí es puntual, lo dispara cada hora en horario de trabajo si no
// corrió en los últimos 50 minutos.
// Necesita el secreto GITHUB_DISPATCH_TOKEN (token «fine-grained» de GitHub con permiso Actions: lectura y escritura sobre
// el repo); sin él no hace nada y queda solo el cron de GitHub. GITHUB_REPO cambia el repo (por defecto el del CRM).
import type { Env } from './env';

const WORKFLOW = 'pedidos-totales.yml';
const REPO = 'rodrigomateus-debug/formas-crm';
const MARGEN_MS = 50 * 60_000;

interface Corrida { status: string; created_at: string }

// Si hay que dispararlo: no hay una corrida en curso o en cola, ni una que haya empezado hace menos de 50 minutos.
export function hayQueDisparar(ultima: Corrida | null | undefined, ahora: number) {
  if (!ultima) return true;
  if (ultima.status !== 'completed') return false;
  return ahora - Date.parse(ultima.created_at) >= MARGEN_MS;
}

export async function dispararSincroPedidos(env: Env, ahora = Date.now()): Promise<'sin_token' | 'reciente' | 'disparado'> {
  const token = env.GITHUB_DISPATCH_TOKEN;
  if (!token) return 'sin_token';
  const base = `${env.GITHUB_API_URL ?? 'https://api.github.com'}/repos/${env.GITHUB_REPO ?? REPO}/actions/workflows/${WORKFLOW}`;
  const headers = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'formas-crm', 'x-github-api-version': '2022-11-28' };
  const res = await fetch(`${base}/runs?per_page=1`, { headers });
  if (!res.ok) throw new Error(`GitHub: no se pudo leer las corridas de ${WORKFLOW} (HTTP ${res.status}).`);
  const { workflow_runs: corridas } = await res.json<{ workflow_runs?: Corrida[] }>();
  if (!hayQueDisparar(corridas?.[0], ahora)) return 'reciente';
  const disp = await fetch(`${base}/dispatches`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ ref: 'main' }) });
  if (!disp.ok) throw new Error(`GitHub: no se pudo disparar ${WORKFLOW} (HTTP ${disp.status}).`);
  return 'disparado';
}
