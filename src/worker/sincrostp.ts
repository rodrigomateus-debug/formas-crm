// Las fotos y el costo del logo de los productos (y los totales de los pedidos) los carga el workflow de GitHub
// «Totales de pedidos» (.github/workflows/pedidos-totales.yml). Su cron de GitHub tendría que correr cada hora de 9 a 20,
// pero GitHub saltea muchas corridas programadas: a fines de noviembre de 2026 corría 1 a 3 veces por día, y un PDV
// cargado a la mañana seguía a la noche sin el costo del logo ni las fotos de su cotización (aviso de Rodrigo del
// 01/12/2026, PDV 31889). Acá el cron del Worker, que sí es puntual, lo dispara cada hora en horario de trabajo si no
// corrió en los últimos 50 minutos.
// Y, sobre todo, cuando entra un PDV nuevo (idea de Rodrigo del 01/12/2026): el aviso de Finnegans de un pedido de venta
// creado (avisoDeFinnegans en pedidosfin.ts) o un PDV nuevo de ClickUp (upsertPdv en clickup.ts) lo disparan en el momento,
// así el costo del logo y las fotos llegan a los pocos minutos. Lo de cada hora queda de respaldo, por si un aviso no llega o
// la vendedora cambia la cotización después.
// Necesita el secreto GITHUB_DISPATCH_TOKEN (token «fine-grained» de GitHub con permiso Actions: lectura y escritura sobre
// el repo); sin él no hace nada y queda solo el cron de GitHub. GITHUB_REPO cambia el repo (por defecto el del CRM).
import type { Env } from './env';

const WORKFLOW = 'pedidos-totales.yml';
const REPO = 'rodrigomateus-debug/formas-crm';
const MARGEN_MS = 50 * 60_000;

interface Corrida { status: string; created_at: string }

// Si hay que dispararlo. Cada hora: no hay una corrida en curso o en cola, ni una que haya empezado hace menos de 50
// minutos. Por un PDV nuevo: no hay una en cola que todavía no empezó (esa ya lo va a leer); si hay una en curso, puede
// haber bajado el STP antes del PDV, así que se dispara otra y GitHub la deja esperando a que termine (concurrency).
export function hayQueDisparar(ultima: Corrida | null | undefined, ahora: number, porPdvNuevo = false) {
  if (!ultima) return true;
  if (porPdvNuevo) return !['queued', 'pending', 'waiting', 'requested'].includes(ultima.status);
  if (ultima.status !== 'completed') return false;
  return ahora - Date.parse(ultima.created_at) >= MARGEN_MS;
}

// Disparar un workflow de este repo ya, sin mirar las corridas (por ejemplo «Facturas de pedidos (PDF)» al emitir una factura
// desde el Hub, para que el PDF llegue en minutos y no en la próxima media hora).
export async function dispararWorkflowCrm(env: Env, workflow: string) {
  const token = env.GITHUB_DISPATCH_TOKEN;
  if (!token) return 'sin_token';
  const res = await fetch(`${env.GITHUB_API_URL ?? 'https://api.github.com'}/repos/${env.GITHUB_REPO ?? REPO}/actions/workflows/${workflow}/dispatches`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'formas-crm', 'x-github-api-version': '2022-11-28', 'content-type': 'application/json' },
    body: JSON.stringify({ ref: 'main' }),
  });
  if (!res.ok) throw new Error(`GitHub: no se pudo disparar ${workflow} (HTTP ${res.status}).`);
  return 'disparado';
}

// Por un PDV nuevo: no frena el alta si GitHub falla (queda el respaldo de cada hora).
export async function sincroPorPdvNuevo(env: Env, pedido: string) {
  try { return await dispararSincroPedidos(env, Date.now(), true); }
  catch (e) { console.error('sincro STP por PDV nuevo', pedido, (e as Error).message); return 'error'; }
}

export async function dispararSincroPedidos(env: Env, ahora = Date.now(), porPdvNuevo = false): Promise<'sin_token' | 'reciente' | 'disparado'> {
  const token = env.GITHUB_DISPATCH_TOKEN;
  if (!token) return 'sin_token';
  const base = `${env.GITHUB_API_URL ?? 'https://api.github.com'}/repos/${env.GITHUB_REPO ?? REPO}/actions/workflows/${WORKFLOW}`;
  const headers = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'formas-crm', 'x-github-api-version': '2022-11-28' };
  const res = await fetch(`${base}/runs?per_page=1`, { headers });
  if (!res.ok) throw new Error(`GitHub: no se pudo leer las corridas de ${WORKFLOW} (HTTP ${res.status}).`);
  const { workflow_runs: corridas } = await res.json<{ workflow_runs?: Corrida[] }>();
  if (!hayQueDisparar(corridas?.[0], ahora, porPdvNuevo)) return 'reciente';
  const disp = await fetch(`${base}/dispatches`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ ref: 'main' }) });
  if (!disp.ok) throw new Error(`GitHub: no se pudo disparar ${WORKFLOW} (HTTP ${disp.status}).`);
  return 'disparado';
}
