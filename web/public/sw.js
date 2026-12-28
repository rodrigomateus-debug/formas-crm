// Service worker del Hub (docs/ESCRITORIO.md): lo necesita el Hub instalado como app en la compu o el celular.
// A propósito no guarda nada: el Hub trabaja con datos en vivo y cada publicación tiene que verse al instante. Solo
// cuando no hay internet, en lugar de la página de error del navegador muestra «Sin conexión» y reintenta solo.
// Nunca toca la API, el login, el conector, los links públicos (/d/, /hooks/…, incluida la app del Chofer, que tiene
// su propio service worker) ni nada que no sea abrir una página del Hub.
const VERSION = 'hub-v1';

// Rutas que atiende el Worker directamente (run_worker_first en wrangler.jsonc): siempre de largo.
const DE_LARGO = ['/api/', '/hubspot/', '/crm/', '/oauth/', '/hooks/', '/mcp', '/health', '/login', '/auth/', '/conectar/', '/.well-known/', '/d/', '/favicon', '/prioridades/', '/rotulador/'];

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (e) => {
  // Por si alguna versión futura guarda algo: se borra lo que no sea de esta.
  e.waitUntil(
    caches.keys()
      .then((nombres) => Promise.all(nombres.filter((n) => n.startsWith('hub-') && n !== VERSION).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const pedido = e.request;
  if (pedido.mode !== 'navigate' || pedido.method !== 'GET') return;
  const url = new URL(pedido.url);
  if (url.origin !== self.location.origin || DE_LARGO.some((p) => url.pathname.startsWith(p))) return;
  e.respondWith(fetch(pedido).catch(() => new Response(SIN_CONEXION, {
    status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  })));
});

// Con los colores del Design System de Formas, sin nada externo (no hay internet para bajar la tipografía).
const SIN_CONEXION = `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sin conexión · Formas Hub</title><meta name="color-scheme" content="light dark">
<style>
  :root { --bg: #f4f5f9; --sf: #fff; --ink: #12143a; --ink2: #4b4f6b; --line: #e3e6ee; }
  @media (prefers-color-scheme: dark) { :root { --bg: #0b0c1e; --sf: #12142b; --ink: #eef0fa; --ink2: #b9bdd6; --line: #262a4a; } }
  html, body { height: 100%; margin: 0; }
  body { display: grid; place-items: center; background: var(--bg); color: var(--ink); padding: 16px; box-sizing: border-box;
    font: 16px/1.5 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; }
  main { max-width: 420px; background: var(--sf); border: 1px solid var(--line); border-radius: 14px; padding: 28px; text-align: center; }
  .logo { width: 56px; height: 56px; border-radius: 14px; background: #000085; border: 3px solid #8cc63f; margin: 0 auto 16px;
    display: grid; place-items: center; color: #fff; font-weight: 700; font-size: 22px; }
  h1 { font-size: 20px; margin: 0 0 8px; }
  p { margin: 0 0 18px; color: var(--ink2); }
  button { font: inherit; font-weight: 600; background: #000085; color: #fff; border: 0; border-radius: 10px; padding: 10px 20px; min-height: 44px; cursor: pointer; }
  button:focus-visible { outline: 3px solid #8cc63f; outline-offset: 2px; }
</style></head>
<body><main>
  <div class="logo" aria-hidden="true">H</div>
  <h1>Sin conexión con el Hub</h1>
  <p>Parece que no hay internet. Apenas vuelva, el Hub se abre solo.</p>
  <button type="button" onclick="location.reload()">Reintentar</button>
</main>
<script>
  addEventListener('online', function () { location.reload(); });
  setInterval(function () { if (navigator.onLine) location.reload(); }, 15000);
</script>
</body></html>`;
