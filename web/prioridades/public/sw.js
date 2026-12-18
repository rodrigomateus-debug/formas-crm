// Service worker de «Prioridades»: solo lo que hace falta para instalarla como app. No guarda nada (lo que te toca cambia
// todo el tiempo y se resuelve en el Hub, así que sin señal no hay nada útil que mostrar): si no hay conexión, avisa.
const SIN_CONEXION = `<!doctype html><html lang="es-AR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Prioridades</title><body style="font-family:system-ui,sans-serif;background:#f4f5f9;color:#12143a;display:grid;place-items:center;min-height:100vh;margin:0;text-align:center;padding:24px">
<div><p style="font-size:20px;font-weight:600;margin:0 0 8px">Sin conexión</p><p style="margin:0 0 20px;color:#4b4f6b">Prioridades necesita internet para traer lo que te toca.</p>
<button onclick="location.reload()" style="font:inherit;padding:12px 20px;border-radius:10px;border:0;background:#000085;color:#fff">Probar de nuevo</button></div></body></html>`;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => new Response(SIN_CONEXION, {
    status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  })));
});
