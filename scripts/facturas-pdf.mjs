// Baja de Finnegans GO el PDF de las facturas que el CRM ya adjuntó a los pedidos (con su número interno) y lo sube al CRM.
// La API de Finnegans no da el PDF: sale de Finnegans GO con la sesión iniciada (Sr2, el mismo PDF que «Previsualizar»).
// Solo lee de Finnegans. Lo corre el workflow «Facturas de pedidos (PDF)» cada hora en horario de oficina.
//
//   CRM_URL=https://formas-crm.rodrigo-mateus.workers.dev CRM_TOKEN=fcrm_… \
//   FINNEGANS_GO_USUARIO=… FINNEGANS_GO_PASSWORD=… [FINNEGANS_GO_ESPACIO_DE_TRABAJO=…] node scripts/facturas-pdf.mjs
//
// El token tiene que ser de un administrador del CRM. Nunca se imprimen las credenciales.
import { chromium } from 'playwright';

const CRM = (process.env.CRM_URL ?? '').replace(/\/$/, '');
const TOKEN = process.env.CRM_TOKEN;
const USER = process.env.FINNEGANS_GO_USUARIO;
const PASS = process.env.FINNEGANS_GO_PASSWORD;
const SPACE = process.env.FINNEGANS_GO_ESPACIO_DE_TRABAJO;
// Con qué imprimible sale cada empresa y su id en Teamplace. FP DEMO («7», sin CAE), siempre con «FP DEMO Proforma» y nunca
// otro (regla del 17/12/2026); hasta el 21/12/2026 no se bajaban y quedaban en «PDF en camino» para siempre. Una empresa que
// se sume acá va también en EMPRESAS_PDF (src/worker/finnegans.ts).
const REPORTES = {
  EMPRE01: { empresaId: 16, archivo: 'FacturaSF.jrxml', formato: 'FACTURA DE VENTA FP' },
  7: { empresaId: 90, archivo: 'ProformaFPDemo.jrxml', formato: 'FP DEMO Proforma' },
};
const reporteDe = (f) => REPORTES[f.empresa ?? 'EMPRE01'];
function urlPdf(host, f) {
  const r = reporteDe(f);
  return `https://${host}/BSA/Sr2?XMLFILE=${r.archivo}&DATASOURCE=SOUTEXVF_0240&primaryKey=${f.transaccion_id}`
    + `&MULTIREPORTPARAMS=${encodeURIComponent(`${r.archivo}|SOUTEXVF_0240|${r.formato}|1|`)}&EMPRESAIDTRANSACCION=${r.empresaId}`;
}

if (!CRM || !TOKEN) { console.error('Faltan CRM_URL y CRM_TOKEN.'); process.exit(1); }
const crm = (path, init = {}) => fetch(`${CRM}${path}`, { ...init, headers: { authorization: `Bearer ${TOKEN}`, ...(init.headers ?? {}) } });

// Las pendientes, de a 100. La corrida sigue hasta bajarlas todas (o hasta 20 minutos): GitHub a veces saltea corridas
// programadas y, de a 50 por corrida, se acumulaban.
const saltear = new Set();   // las que Finnegans no devolvió en esta corrida, después de los reintentos
// Una factura recién emitida (el Hub dispara esta tarea al emitir) a veces todavía no tiene el PDF armado en Finnegans: se
// reintenta hasta 4 veces, con un minuto entre vueltas, antes de dejarla para la próxima corrida (pedido de Rodrigo del
// 07/12/2026: «que siempre muestre la factura»).
const intentos = new Map();
const REINTENTOS = 4;
let sinId = 0;   // todavía sin su número interno de Finnegans (sin CAE, o no apareció): no se pueden bajar
async function pendientes() {
  const res = await crm('/hooks/facturas/pendientes?limit=100');
  if (!res.ok) { console.error(`CRM: HTTP ${res.status} ${await res.text()}`); process.exit(1); }
  const total = Number(res.headers.get('x-total') ?? 0);
  const todas = await res.json();
  sinId = todas.filter((f) => !f.transaccion_id).length;
  return { total, list: todas.filter((f) => f.transaccion_id && reporteDe(f) && !saltear.has(f.id)) };
}
// Que el pedido diga que no llegó y por qué, en vez de seguir «en camino». La próxima corrida la vuelve a intentar.
const avisar = (f, motivo) => crm(`/hooks/facturas/${f.id}/pdf-error`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ motivo }) })
  .then((r) => { if (!r.ok) console.error(`${f.numero}: no se pudo avisar al CRM (HTTP ${r.status}).`); }, (e) => console.error(`${f.numero}: no se pudo avisar al CRM (${e.message}).`));
let { total, list: pending } = await pendientes();
console.log(`${total || pending.length} facturas sin PDF${sinId ? `, ${sinId} sin su número interno de Finnegans todavía` : ''}.`);
if (!pending.length) process.exit(0);
if (!USER || !PASS) { console.error('Faltan FINNEGANS_GO_USUARIO y FINNEGANS_GO_PASSWORD.'); process.exit(1); }

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
const page = await ctx.newPage();
await page.goto('https://go.finneg.com/', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#loginname', { timeout: 60000 });
await page.fill('#loginname', USER);
await page.fill('#loginpassword', PASS);
if (SPACE && await page.locator('#logincompany').isVisible().catch(() => false)) await page.fill('#logincompany', SPACE);
await page.click('[name=standardSubmit]');
await page.waitForTimeout(15000);
if (!page.url().includes('go.finneg.com')) { console.error('No se pudo iniciar sesión en Finnegans GO.'); await browser.close(); process.exit(1); }
// Abrir la vista de facturas deja abierta la sesión de Teamplace; su dirección cambia cada tanto (13.teamplace → oneteam).
await page.goto('https://go.finneg.com/mas/vista?viewID=140');
await page.waitForTimeout(15000);
const frame = page.frames().map((f) => f.url()).find((u) => u.includes('/BSA/'));
const host = frame ? new URL(frame).host : 'oneteam.finneg.com';

let ok = 0, fallidas = 0;
const hasta = Date.now() + 20 * 60_000;
while (pending.length && Date.now() < hasta) {
for (const f of pending) {
  const pdf = await ctx.request.get(urlPdf(host, f));
  const body = await pdf.body();
  if (!pdf.ok() || body.subarray(0, 5).toString() !== '%PDF-') {
    const n = (intentos.get(f.id) ?? 0) + 1;
    intentos.set(f.id, n);
    if (n >= REINTENTOS) { console.error(`${f.numero}: Finnegans no devolvió el PDF (HTTP ${pdf.status()}) en ${n} intentos.`); await avisar(f, `Finnegans no devolvió el PDF en ${n} intentos.`); saltear.add(f.id); fallidas++; }
    else console.log(`${f.numero}: el PDF todavía no está (HTTP ${pdf.status()}), reintento ${n}/${REINTENTOS - 1}.`);
    continue;
  }
  const up = await crm(`/hooks/facturas/${f.id}/pdf`, { method: 'PUT', headers: { 'content-type': 'application/pdf' }, body });
  if (up.ok) { ok++; console.log(`${f.numero}: listo (${body.length} bytes).`); } else { console.error(`${f.numero}: el CRM respondió ${up.status} ${await up.text()}`); await avisar(f, 'El PDF bajó, pero no se pudo guardar en el Hub.'); saltear.add(f.id); fallidas++; }
}
({ list: pending } = await pendientes());
// Si solo quedan las que se están reintentando, un minuto de espera antes de la próxima vuelta.
if (pending.length && pending.every((f) => intentos.has(f.id))) await page.waitForTimeout(60_000);
}
await browser.close();
console.log(`${ok} PDF subidos${fallidas ? `, ${fallidas} no se pudieron bajar` : ''}${pending.length ? `; quedan ${pending.length} para la próxima corrida` : ''}.`);
process.exit(fallidas ? 1 : 0);
