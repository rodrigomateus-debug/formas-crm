// Diagnóstico (solo lectura, rama aparte). EL REPO ES PÚBLICO: imprime solo etiquetas («Dirección:», «Piso:»), cantidades y
// nombres de columnas; nunca el texto de un cliente.
const FIN = 'https://api.finneg.com/api';
const tok = (await (await fetch(`${FIN}/oauth/token?grant_type=client_credentials&client_id=${encodeURIComponent(process.env.FIN_ID)}&client_secret=${encodeURIComponent(process.env.FIN_SECRET)}`)).text()).trim().replace(/^"|"$/g, '');
const get = async (p, q = {}) => { const r = await fetch(`${FIN}/${p}?${new URLSearchParams({ ...q, ACCESS_TOKEN: tok })}`); return r.ok ? r.json().catch(() => null) : null; };
const hoy = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const desde = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
const filas = await get('reports/AnalisisdePedidosdeVentaPorProducto', { PARAMWEBREPORT_FechaDesde: desde, PARAMWEBREPORT_FechaHasta: hoy, PARAMWEBREPORT_Empresa: 'EMPRE01' }) ?? [];
const obs = new Map();
for (const r of filas) { const k = String(r.DOCNROINT ?? ''); if (/^PEDVTA(STP|FP)/.test(k) && !obs.get(k)) obs.set(k, String(r.USROBSERVACIONESENTREGA ?? '').trim()); }
const formas = {};
for (const [k, o] of obs) {
  // Las etiquetas «Palabra palabra:» en orden y los separadores de renglón: la forma del texto, sin sus datos.
  const etiquetas = [...o.matchAll(/([A-Za-zÁÉÍÓÚáéíóúñÑ ]{3,30}):/g)].map((m) => m[1].trim().toLowerCase()).join(' | ');
  const f = `${k.split(' ')[0]} · ${etiquetas || '(sin etiquetas)'} · renglones ${o.split(/\n|\r/).length}`;
  formas[f] = (formas[f] ?? 0) + 1;
}
for (const [f, n] of Object.entries(formas).sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(`${n} × ${f}`);
// El STP: qué columnas trae el registro de cotizaciones y si hay otros archivos de pedidos.
for (const file of ['registro_cotizaciones', 'registro_pedidos', 'pedidos', 'registro_ordenes', 'ordenes', 'registro_envios']) {
  try {
    const res = await fetch(`https://www.stpo.com.ar/export?token=${encodeURIComponent(process.env.STPO_TOKEN)}&file=${file}`, { signal: AbortSignal.timeout(120_000) });
    const t = res.ok ? await res.text() : '';
    const cab = t.replace(/^﻿/, '').split('\n')[0].slice(0, 2000);
    console.log(`STP ${file}: HTTP ${res.status}, ${t.length} bytes, columnas: ${res.ok && cab.includes(';') ? cab.split(';').map((x) => x.trim().replace(/"/g, '')).join(', ') : '(no es CSV)'}`);
  } catch (e) { console.log(`STP ${file}: ${e.message}`); }
}
