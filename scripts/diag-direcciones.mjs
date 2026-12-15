// Diagnóstico (solo lectura, rama aparte): USRDIRECCIONENTREGA y USROBSERVACIONESENTREGA del informe de pedidos de venta.
// EL REPO ES PÚBLICO: imprime solo cantidades y la «forma» del texto (letras → a, dígitos → 9), recortada, nunca el texto.
const FIN = 'https://api.finneg.com/api';
const tok = (await (await fetch(`${FIN}/oauth/token?grant_type=client_credentials&client_id=${encodeURIComponent(process.env.FIN_ID)}&client_secret=${encodeURIComponent(process.env.FIN_SECRET)}`)).text()).trim().replace(/^"|"$/g, '');
const get = async (p, q = {}) => { const r = await fetch(`${FIN}/${p}?${new URLSearchParams({ ...q, ACCESS_TOKEN: tok })}`); return r.ok ? r.json().catch(() => null) : null; };
const hoy = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const desde = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
const CALLE = /\b(av\.?|avda|avenida|calle|ruta|km|pje|pasaje|bv\.?|boulevard|diagonal|esquina|piso|dto|depto|oficina|of\.|local|cp|c\.p\.|caba|capital|provincia|bs\.? ?as|buenos aires|barrio|lote|n[°º]|nro)\b/i;
const pareceDir = (s) => /[a-zá-ú]{3,}\s+\d{2,5}\b/i.test(s) || (CALLE.test(s) && /\d/.test(s));
// Palabras de la observación (sin dígitos ni nombres propios largos): las 25 más comunes, para ver qué escriben.
const palabras = {};
for (const emp of ['EMPRE01', '7']) {
  const filas = await get('reports/AnalisisdePedidosdeVentaPorProducto', { PARAMWEBREPORT_FechaDesde: desde, PARAMWEBREPORT_FechaHasta: hoy, PARAMWEBREPORT_Empresa: emp }) ?? [];
  const ped = new Map();
  for (const r of filas) {
    const k = String(r.DOCNROINT ?? ''); if (!/^PEDVTA(STP|FP|NE)/.test(k)) continue;
    const y = ped.get(k) ?? { dir: '', obs: '' };
    y.dir ||= String(r.USRDIRECCIONENTREGA ?? '').trim(); y.obs ||= String(r.USROBSERVACIONESENTREGA ?? '').trim();
    ped.set(k, y);
  }
  const t = {};
  for (const [k, { dir, obs }] of ped) {
    const tipo = k.split(' ')[0];
    const x = t[tipo] ??= { total: 0, dir: 0, obs: 0, obsDir: 0, soloObsDir: 0 };
    x.total++; if (dir.length >= 8) x.dir++; if (obs) x.obs++;
    if (obs && pareceDir(obs)) { x.obsDir++; if (dir.length < 8) x.soloObsDir++; }
    for (const w of obs.toLowerCase().split(/[^a-zá-úñ]+/)) if (w.length >= 3 && w.length <= 12) palabras[w] = (palabras[w] ?? 0) + 1;
  }
  console.log(`Empresa ${emp}: ${JSON.stringify(t)}`);
}
// Solo palabras de uso común (aparecen en 3 o más pedidos): no son nombres de clientes.
console.log('Palabras comunes en observaciones:', Object.entries(palabras).filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]).slice(0, 40).map(([w, n]) => `${w}:${n}`).join(' '));
