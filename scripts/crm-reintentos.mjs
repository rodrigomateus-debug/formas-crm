// Llamadas de los scripts al CRM que esperan si la base está ocupada (guardia del 23/12/2026).
//
// El CRM contesta 429 con Retry-After cuando D1 tiene mucha carga (src/worker/sobrecarga.ts): es pasajero. Antes, «Totales
// de pedidos» se cortaba ahí y los totales y saldos quedaban sin actualizar hasta la corrida siguiente. Los envíos de estos
// scripts se pueden repetir: son los mismos que se mandan cada hora.
export const ESPERAS_S = [30, 60, 90, 120];   // unos 5 minutos en total

export async function fetchCrm(url, init = {}, { esperas = ESPERAS_S, dormir = (ms) => new Promise((r) => setTimeout(r, ms)), pedir = fetch } = {}) {
  for (let i = 0; ; i++) {
    const res = await pedir(url, init);
    if (res.status !== 429 || i >= esperas.length) return res;
    const pide = Number(res.headers.get('retry-after')) || 0;
    const s = Math.min(Math.max(pide, esperas[i]), 120);
    await res.body?.cancel();
    console.log(`CRM ${new URL(url).pathname}: base ocupada, espero ${s} s (${i + 1}/${esperas.length}).`);
    await dormir(s * 1000);
  }
}
