// Salud del Hub, parte 1 (pedido de Rodrigo del 17/12/2026; docs/SALUD.md): lo que se rompe en la pantalla se le avisa al
// Hub (POST /api/errores, src/worker/errores.ts) para que quede en Configuración → Salud del Hub y lo vea la guardia de
// Claude. Antes, si una pantalla fallaba, no quedaba nada: lo encontraba Rodrigo antes que nosotros.
//
// Para no llenar la lista de ruido: el mismo error se avisa una sola vez por página abierta, como mucho 10 por página, y
// no se avisa lo que no es del Hub (extensiones del navegador, «Script error.» de otro sitio, el aviso del ResizeObserver).

import { estaRecargando } from './recargaVersion';

const avisados = new Set<string>();
const MAXIMO = 10;
// Tampoco los «sin señal» de lib.tsx: son de la conexión de quien lo usa, no del Hub.
const RUIDO = /ResizeObserver loop|^Script error\.?$|Non-Error promise rejection captured|^Sin conexión|^No se pudo conectar con el Hub|AbortError|The user aborted/i;

export function avisarError(error: unknown, extra?: string) {
  try {
    const e = error instanceof Error ? error : new Error(typeof error === 'string' ? error : JSON.stringify(error) ?? String(error));
    const mensaje = (e.message || String(error)).slice(0, 500);
    if (!mensaje || RUIDO.test(mensaje)) return;
    // La página se está recargando por una versión nueva: lo que falle en ese segundo es consecuencia, no un error.
    if (estaRecargando()) return;
    // Los errores de la API ya los anota el servidor si fueron suyos (500); los demás (permisos, validaciones) son respuestas.
    if ((e as Error & { data?: unknown }).data !== undefined) return;
    const clave = `${location.pathname}|${mensaje}`;
    if (avisados.has(clave) || avisados.size >= MAXIMO) return;
    avisados.add(clave);
    const detalle = [e.stack, extra].filter(Boolean).join('\n\n').slice(0, 4000) || null;
    void fetch('/api/errores', {
      method: 'POST', credentials: 'same-origin', keepalive: true, redirect: 'manual',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mensaje, detalle, ruta: location.pathname }),
    }).catch(() => undefined);
  } catch { /* avisar nunca rompe la pantalla */ }
}

window.addEventListener('error', (ev) => {
  // Un archivo de otro sitio (extensión, mapa, widget): no es del Hub.
  if (ev.filename && !ev.filename.startsWith(location.origin)) return;
  avisarError(ev.error ?? ev.message);
});
window.addEventListener('unhandledrejection', (ev) => avisarError(ev.reason));
