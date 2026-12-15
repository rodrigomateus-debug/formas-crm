// Diagnóstico (solo lectura, rama aparte): ¿el pedido de venta y el cliente de Finnegans traen dirección de entrega?
// EL REPO ES PÚBLICO: imprime solo nombres de campos y cantidades, nunca valores.
const FIN = 'https://api.finneg.com/api';
const id = process.env.FIN_ID, sec = process.env.FIN_SECRET;
const tok = (await (await fetch(`${FIN}/oauth/token?grant_type=client_credentials&client_id=${encodeURIComponent(id)}&client_secret=${encodeURIComponent(sec)}`)).text()).trim().replace(/^"|"$/g, '');
const get = async (p, q = {}) => { const r = await fetch(`${FIN}/${p}?${new URLSearchParams({ ...q, ACCESS_TOKEN: tok })}`); return r.ok ? r.json().catch(() => null) : null; };
const hoy = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const desde = new Date(Date.now() - 12 * 86400_000).toISOString().slice(0, 10);
const filas = await get('reports/AnalisisdePedidosdeVentaPorProducto', { PARAMWEBREPORT_FechaDesde: desde, PARAMWEBREPORT_FechaHasta: hoy, PARAMWEBREPORT_Empresa: 'EMPRE01' }) ?? [];
console.log('Informe: columnas', Object.keys(filas[0] ?? {}).filter((k) => /direc|domic|entreg|lugar|calle|local|provin|postal/i.test(k)).join(', ') || '(ninguna de dirección)');
const ies = [...new Set(filas.map((r) => String(r.DOCNROINT ?? '')).filter((k) => /^PEDVTA(STP|FP|NE)/.test(k)))].slice(0, 15);
const relevante = /direc|domic|entreg|lugar|calle|local|provin|postal|despach|destin/i;
const cuenta = {}; let n = 0; const cuentaCli = {}; let nc = 0;
const llaves = (o, pre = '') => Object.entries(o ?? {}).flatMap(([k, v]) => v && typeof v === 'object' && !Array.isArray(v) ? llaves(v, `${pre}${k}.`) : Array.isArray(v) && v[0] && typeof v[0] === 'object' ? [`${pre}${k}[]`, ...llaves(v[0], `${pre}${k}[].`)] : [[`${pre}${k}`, v]]).map((x) => (Array.isArray(x) ? x : [x, null]));
for (const ie of ies) {
  const [t, num] = ie.split(/\s*-\s*/);
  const p = await get(`pedidoVenta/${encodeURIComponent(`${t} - ${String(Number(num)).padStart(8, '0')}`)}`) ?? await get(`pedidoVenta/${encodeURIComponent(ie)}`);
  if (!p) continue; n++;
  for (const [k, v] of llaves(p)) if (relevante.test(k)) { cuenta[k] ??= { con: 0, sin: 0 }; cuenta[k][v != null && String(v).trim() !== '' ? 'con' : 'sin']++; }
  if (nc < 5 && p.Cliente) { const c = await get(`cliente/${encodeURIComponent(p.Cliente)}`); if (c) { nc++; for (const [k, v] of llaves(c)) if (relevante.test(k)) { cuentaCli[k] ??= { con: 0, sin: 0 }; cuentaCli[k][v != null && String(v).trim() !== '' ? 'con' : 'sin']++; } } }
  if (n === 1) console.log('Pedido de venta: todos los campos', llaves(p).map(([k]) => k).join(', '));
}
console.log(`Pedidos leídos: ${n} de ${ies.length}`);
for (const [k, v] of Object.entries(cuenta)) console.log(`  pedido ${k}: con dato ${v.con}, vacío ${v.sin}`);
console.log(`Clientes leídos: ${nc}`);
for (const [k, v] of Object.entries(cuentaCli)) console.log(`  cliente ${k}: con dato ${v.con}, vacío ${v.sin}`);
