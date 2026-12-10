// Importar las muestras de Formas Studio al Hub (parte 2 de Muestras, docs/MUESTRAS.md#importar-lo-de-formas-studio). Lo
// corre a mano el workflow importar-muestras-studio.yml. Lee del KV de Studio (el namespace KIT_HISTORY del proyecto de Pages
// kits-formas) la lista de muestras y el seguimiento de cada dueña, y lo manda a POST /hooks/muestras/importar-studio de a
// tandas. Se puede repetir sin duplicar.
//
//   CLOUDFLARE_API_TOKEN=… CLOUDFLARE_ACCOUNT_ID=… CRM_URL=https://… CRM_TOKEN=fcrm_… node scripts/importar-muestras-studio.mjs
//   (opcional STUDIO_KV_NAMESPACE=<id> si el token no puede leer el proyecto de Pages; SECO=1 solo cuenta, no importa)
//
// EL REPO ES PÚBLICO: solo imprime cantidades, nunca datos de las muestras.
const { CLOUDFLARE_API_TOKEN: CF, CLOUDFLARE_ACCOUNT_ID: CUENTA, CRM_TOKEN } = process.env;
const CRM = (process.env.CRM_URL ?? '').replace(/\/$/, '');
if (!CF || !CUENTA || !CRM || !CRM_TOKEN) { console.error('Faltan CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, CRM_URL o CRM_TOKEN.'); process.exit(1); }
const LISTA = 'muestras:v1:lista', ESTADOS = 'muestras:v1:produccion:estado:';

async function cf(path, crudo = false) {
  const res = await fetch(`https://api.cloudflare.com/client/v4${path}`, { headers: { authorization: `Bearer ${CF}` } });
  if (!res.ok) throw new Error(`Cloudflare ${path.split('?')[0].replace(/[^/]+$/, '…')}: HTTP ${res.status}`);
  return crudo ? res.text() : res.json();
}

// El namespace: STUDIO_KV_NAMESPACE, o el KIT_HISTORY del proyecto de Pages kits-formas, o (si el token no lee Pages) el que
// se llama «kits-formas-KIT_HISTORY», que es como lo crea publicar_kv.py en formas-shop-tablero.
let ns = process.env.STUDIO_KV_NAMESPACE;
if (!ns) {
  try {
    const p = await cf(`/accounts/${CUENTA}/pages/projects/kits-formas`);
    ns = p.result?.deployment_configs?.production?.kv_namespaces?.KIT_HISTORY?.namespace_id;
  } catch (e) { console.error(`No se pudo leer el proyecto kits-formas (${e.message}): lo busco por nombre en los KV de la cuenta.`); }
}
if (!ns) {
  try {
    for (let pag = 1; !ns && pag <= 10; pag++) {
      const r = await cf(`/accounts/${CUENTA}/storage/kv/namespaces?per_page=100&page=${pag}`);
      ns = (r.result ?? []).find((n) => n.title === 'kits-formas-KIT_HISTORY')?.id;
      if (!(r.result ?? []).length) break;
    }
  } catch (e) { console.error(`No se pudo listar los KV de la cuenta (${e.message}). Cargá STUDIO_KV_NAMESPACE o un token con «Workers KV Storage: Read».`); process.exit(1); }
}
if (!ns) { console.error('kits-formas no tiene el KV KIT_HISTORY en producción.'); process.exit(1); }
const base = `/accounts/${CUENTA}/storage/kv/namespaces/${ns}`;
const valor = async (k) => cf(`${base}/values/${encodeURIComponent(k)}`, true);

let lista;
try { lista = JSON.parse(await valor(LISTA)); } catch (e) { console.error(`No se pudo leer la lista de Studio (${e.message}). El token necesita «Workers KV Storage: Read».`); process.exit(1); }
const muestras = Array.isArray(lista?.muestras) ? lista.muestras : [];
// El seguimiento de cada dueña (un documento por clave; «_» las sin dueña).
const docs = {};
let cursor = '';
do {
  const r = await cf(`${base}/keys?prefix=${encodeURIComponent(ESTADOS)}&limit=1000${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
  for (const k of r.result ?? []) { try { docs[k.name.slice(ESTADOS.length)] = JSON.parse(await valor(k.name)); } catch { /* uno roto no frena */ } }
  cursor = r.result_info?.cursor ?? '';
} while (cursor);
for (const m of muestras) { const s = docs[m.duena || '_']?.[m.id]; if (s) m.seguimiento = s; }
const conEstado = muestras.filter((m) => m.seguimiento).length;
console.log(`Studio: ${muestras.length} muestras, ${conEstado} con estado o nota, ${Object.keys(docs).length} documentos de seguimiento.`);
if (process.env.SECO) { console.log('SECO=1: no se importa nada.'); process.exit(0); }

const suma = {};
for (let i = 0; i < muestras.length; i += 150) {
  const res = await fetch(`${CRM}/hooks/muestras/importar-studio`, { method: 'POST', redirect: 'manual',
    headers: { authorization: `Bearer ${CRM_TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ muestras: muestras.slice(i, i + 150) }) });
  if (!res.ok) { console.error(`Hub: HTTP ${res.status} en la tanda ${i / 150 + 1}.`); process.exit(1); }
  for (const [k, v] of Object.entries(await res.json())) if (typeof v === 'number') suma[k] = (suma[k] ?? 0) + v;
}
console.log(`Hub: ${Object.entries(suma).map(([k, v]) => `${k} ${v}`).join(', ')}.`);
const fin = await (await fetch(`${CRM}/hooks/muestras/importar-studio`, { headers: { authorization: `Bearer ${CRM_TOKEN}` }, redirect: 'manual' })).json();
console.log(`En el Hub, de Studio: ${fin.de_studio} (${Object.entries(fin.por_estado).map(([k, v]) => `${k} ${v}`).join(', ')}).`);
