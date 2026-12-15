// Diagnóstico (solo lectura, rama aparte): cómo viene USR_DireccionEntrega en el pedido de venta de Finnegans.
// EL REPO ES PÚBLICO: imprime solo largos, si tiene números y las modalidades de entrega (valores de una lista fija).
const FIN = 'https://api.finneg.com/api';
const tok = (await (await fetch(`${FIN}/oauth/token?grant_type=client_credentials&client_id=${encodeURIComponent(process.env.FIN_ID)}&client_secret=${encodeURIComponent(process.env.FIN_SECRET)}`)).text()).trim().replace(/^"|"$/g, '');
const get = async (p, q = {}) => { const r = await fetch(`${FIN}/${p}?${new URLSearchParams({ ...q, ACCESS_TOKEN: tok })}`); return r.ok ? r.json().catch(() => null) : null; };
const hoy = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const desde = new Date(Date.now() - 20 * 86400_000).toISOString().slice(0, 10);
for (const emp of ['EMPRE01', '7']) {
  const filas = await get('reports/AnalisisdePedidosdeVentaPorProducto', { PARAMWEBREPORT_FechaDesde: desde, PARAMWEBREPORT_FechaHasta: hoy, PARAMWEBREPORT_Empresa: emp }) ?? [];
  const ped = new Map();
  for (const r of filas) { const k = String(r.DOCNROINT ?? ''); if (!/^PEDVTA(STP|FP|NE)/.test(k)) continue; const y = ped.get(k); if (!y || (!String(y.USRDIRECCIONENTREGA ?? '').trim() && String(r.USRDIRECCIONENTREGA ?? '').trim())) ped.set(k, r); }
  const stats = { total: ped.size, vacia: 0, corta: 0, conNumero: 0, sinNumero: 0, largos: [] };
  const modal = {}, porTipo = {};
  for (const [k, r] of ped) {
    const d = String(r.USRDIRECCIONENTREGA ?? '').trim();
    const tipo = k.split(' ')[0];
    porTipo[tipo] ??= { total: 0, con: 0 }; porTipo[tipo].total++;
    if (!d) stats.vacia++; else if (d.length < 8) stats.corta++; else { porTipo[tipo].con++; (/\d/.test(d) ? stats.conNumero++ : stats.sinNumero++); }
    stats.largos.push(d.length);
    const m = String(r.USRMODALIDADENTREGA ?? '(vacía)').trim() || '(vacía)'; modal[m] = (modal[m] ?? 0) + 1;
  }
  stats.largos = stats.largos.sort((a, b) => a - b).filter((_, i, a) => i % Math.max(1, Math.floor(a.length / 10)) === 0);
  console.log(`Empresa ${emp}: ${JSON.stringify(stats)}`);
  console.log(`  por tipo (con dirección de 8+ letras): ${JSON.stringify(porTipo)}`);
  console.log(`  modalidad de entrega: ${JSON.stringify(modal)}`);
}

// El mismo dato leído del pedido de venta (GET pedidoVenta), en 12 pedidos recientes de Shop y 8 de Corporate.
const filas = await get('reports/AnalisisdePedidosdeVentaPorProducto', { PARAMWEBREPORT_FechaDesde: desde, PARAMWEBREPORT_FechaHasta: hoy, PARAMWEBREPORT_Empresa: 'EMPRE01' }) ?? [];
const ks = [...new Set(filas.map((r) => String(r.DOCNROINT ?? '')))];
const muestra = [...ks.filter((k) => /^PEDVTASTP/.test(k)).slice(-12), ...ks.filter((k) => /^PEDVTAFP/.test(k)).slice(-8)];
for (const k of muestra) {
  const [t, n] = k.split(/\s*-\s*/);
  const p = await get(`pedidoVenta/${encodeURIComponent(`${t} - ${n.padStart(8, '0')}`)}`);
  const v = p?.USR_DireccionEntrega;
  const enInforme = String(filas.find((r) => r.DOCNROINT === k && String(r.USRDIRECCIONENTREGA ?? '').trim())?.USRDIRECCIONENTREGA ?? '').trim();
  console.log(`  ${t}: pedidoVenta ${p ? `tipo ${typeof v}, largo ${String(v ?? '').trim().length}, con número ${/\d/.test(String(v ?? ''))}` : 'no leído'} · informe largo ${enInforme.length} · iguales ${String(v ?? '').trim() === enInforme}`);
}
