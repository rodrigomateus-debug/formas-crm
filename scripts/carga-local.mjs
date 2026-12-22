// Desde otra terminal con wrangler dev activo. Solo GET de la instancia local de pruebas.
// Compara las mismas 100 lecturas en serie y con diez en paralelo, nunca imprime las respuestas.
const url = new URL(process.env.CRM_URL || 'http://localhost:8787');
if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || !url.port) {
  throw Error('Usá la dirección de wrangler dev con su puerto local.');
}
const rutas = ['/meta', ...['contact', 'company', 'deal', 'order'].map(t => '/records/' + t + '?limit=25')];
async function leer(ruta) {
  const inicio = performance.now();
  const r = await fetch(url.origin + '/api' + ruta, { redirect: 'error', signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw Error(`GET ${ruta} devolvió HTTP ${r.status}.`);
  const datos = await r.json();
  if (!Array.isArray(ruta === '/meta' ? datos.properties : datos.results)) throw Error('Respuesta inesperada en ' + ruta);
  return { ruta, ms: performance.now() - inicio, cache: r.headers.get('server-timing') === 'catalogo;desc="hit"' };
}

for (const ruta of rutas) await leer(ruta);
for (const concurrencia of [1, 10]) {
  const cola = Array.from({ length: 20 }, () => rutas).flat();
  const mediciones = [];
  const inicio = performance.now();
  for (let i = 0; i < cola.length; i += concurrencia) {
    mediciones.push(...await Promise.all(cola.slice(i, i + concurrencia).map(leer)));
  }
  console.log(`${mediciones.length} lecturas con concurrencia ${concurrencia} en ${Math.round(performance.now() - inicio)} ms`);
  for (const ruta of rutas) {
    const muestras = mediciones.filter(x => x.ruta === ruta).sort((a, b) => a.ms - b.ms);
    const p95 = muestras[Math.ceil(muestras.length * 0.95) - 1].ms;
    const cache = ruta === '/meta' ? ` · caché ${muestras.filter(x => x.cache).length}/${muestras.length}` : '';
    console.log(`  ${ruta} · p95 ${Math.round(p95)} ms${cache}`);
  }
}
