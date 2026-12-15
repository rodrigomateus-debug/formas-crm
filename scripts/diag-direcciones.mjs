// Diagnóstico (solo lectura, rama aparte). EL REPO ES PÚBLICO: imprime solo cantidades, nunca el texto de un cliente.
// ¿Cuántas direcciones de Finnegans (columna u observaciones) ubica bien Google Maps después de limpiarlas?
import { direccionDeEntrega, partesDireccion } from './pedidos-totales.mjs';
const FIN = 'https://api.finneg.com/api';
const tok = (await (await fetch(`${FIN}/oauth/token?grant_type=client_credentials&client_id=${encodeURIComponent(process.env.FIN_ID)}&client_secret=${encodeURIComponent(process.env.FIN_SECRET)}`)).text()).trim().replace(/^"|"$/g, '');
const get = async (p, q = {}) => { const r = await fetch(`${FIN}/${p}?${new URLSearchParams({ ...q, ACCESS_TOKEN: tok })}`); return r.ok ? r.json().catch(() => null) : null; };
const hoy = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const desde = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
const dirs = new Map();
for (const emp of ['EMPRE01', '7']) {
  const filas = await get('reports/AnalisisdePedidosdeVentaPorProducto', { PARAMWEBREPORT_FechaDesde: desde, PARAMWEBREPORT_FechaHasta: hoy, PARAMWEBREPORT_Empresa: emp }) ?? [];
  for (const r of filas) {
    const k = String(r.DOCNROINT ?? ''); if (!/^PEDVTA/.test(k) || dirs.has(k) || /anulad/i.test(String(r.ESTADO ?? ''))) continue;
    const d = direccionDeEntrega(r.USRDIRECCIONENTREGA, r.USROBSERVACIONESENTREGA);
    if (d) dirs.set(k, { d, de: typeof r.USRDIRECCIONENTREGA === 'string' && r.USRDIRECCIONENTREGA.trim().length >= 8 ? 'columna' : 'observaciones', u: k.split(' ')[0] });
  }
}
const google = async (q) => {
  const res = await fetch('https://places.googleapis.com/v1/places:searchText', { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GOOGLE_MAPS_API_KEY,
    'x-goog-fieldmask': 'places.id,places.location,places.types,places.addressComponents' }, body: JSON.stringify({ textQuery: q, languageCode: 'es', regionCode: 'ar', pageSize: 1 }) });
  if (!res.ok) return { error: res.status };
  return (await res.json()).places?.[0] ?? null;
};
const cuenta = {};
// La forma de un texto sin su contenido: cada letra es «a», cada cifra «9» (las etiquetas comunes quedan para entender).
const forma = (t) => String(t ?? '').replace(/\b(piso|dpto|depto|cp|c\.p|av|avenida|calle|ruta|km|barrio|lote|casa|manzana|mz|torre|local|oficina|ciudad|provincia|localidad|buenos aires|caba|capital federal|nro|n°|esquina|esq|entre|y)\b|[a-záéíóúñü]|\d/gi, (m) => (/\d/.test(m) ? '9' : m.length > 1 ? `«${m.toLowerCase()}»` : 'a')).replace(/a{2,}/g, 'a+').slice(0, 140);
const muestras = [];
const sumar = (k) => { cuenta[k] = (cuenta[k] ?? 0) + 1; };
for (const [, x] of dirs) {
  const p = partesDireccion(x.d);
  const g = { u: x.u, de: x.de };
  sumar(`${g.u} ${g.de}: total`);
  if (!p.consulta) { sumar(`${g.u} ${g.de}: sin calle y altura reconocibles`); muestras.push(`SIN CALLE ${g.u} ${g.de}: ${forma(x.d)}`); continue; }
  if (p.cp) sumar(`${g.u} ${g.de}: con CP`);
  if (p.localidad || p.provincia) sumar(`${g.u} ${g.de}: con localidad o provincia`);
  let r = await google(`${p.consulta}, Argentina`);
  const okAltura = (x) => x && !x.error && (x.addressComponents ?? []).some((c) => c.types?.includes('street_number') && c.longText === p.altura)
    && (!p.cp || !(x.addressComponents ?? []).some((c) => c.types?.includes('postal_code') && (c.longText ?? '').match(/\d{4}/)?.[0] !== p.cp));
  if (!okAltura(r) && p.cp) { const r2 = await google(`${p.calle}, ${p.cp}, Argentina`); if (okAltura(r2)) { r = r2; sumar(`${g.u} ${g.de}: (salió con la 2ª búsqueda: calle + CP)`); } }
  if (r?.error) { sumar(`google error ${r.error}`); continue; }
  if (!r) { sumar(`${g.u} ${g.de}: Google no la encuentra`); muestras.push(`NO ENCUENTRA ${g.u}: texto ${forma(x.d)} | consulta ${forma(p.consulta)}`); continue; }
  const comp = (t) => (r.addressComponents ?? []).filter((c) => c.types?.includes(t)).map((c) => c.longText ?? '');
  const num = comp('street_number')[0];
  const cpG = (comp('postal_code')[0] ?? '').match(/\d{4}/)?.[0];
  if (!num) { sumar(`${g.u} ${g.de}: Google la ubica sin altura (calle, barrio o ciudad)`); continue; }
  if (p.altura && num !== p.altura) { sumar(`${g.u} ${g.de}: Google la ubica en otra altura`); muestras.push(`OTRA ALTURA ${g.u}: texto ${forma(x.d)} | consulta ${forma(p.consulta)} | Google ${forma(num)}`); continue; }
  if (p.cp && cpG && cpG !== p.cp) { sumar(`${g.u} ${g.de}: altura bien pero otro CP`); continue; }
  sumar(`${g.u} ${g.de}: BIEN (altura${p.cp ? (cpG ? ' y CP' : ', CP sin dato en Google') : ', sin CP para comparar'})`);
}
for (const [k, n] of Object.entries(cuenta).sort()) console.log(`${n} × ${k}`);
for (const m of muestras) console.log(`M ${m}`);
