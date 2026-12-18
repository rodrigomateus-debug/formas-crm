// Pantalla abierta desde antes de una publicación: cada deploy cambia el nombre de los archivos de la pantalla
// (Movil-XXXX.js, App-XXXX.js…) y borra los viejos. Si después de publicar la pantalla vieja necesita uno de esos
// archivos (por ejemplo al pasar a la versión celular), el navegador no lo encuentra («Failed to fetch dynamically
// imported module») y se veía «Algo falló en esta pantalla». No es un error del Hub: hay una versión nueva. En ese caso se
// recarga la página sola, una vez; si vuelve a fallar enseguida, sí es un error y queda anotado en Salud del Hub.

const CLAVE = 'hub-recarga-version';
const ESPERA_MS = 60_000;

// Los mensajes de Chrome/Edge, Firefox y Safari cuando falta el archivo de una parte de la pantalla.
const VERSION_VIEJA = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS|Failed to load module script/i;
export const esVersionVieja = (error: unknown) =>
  VERSION_VIEJA.test(error instanceof Error ? error.message : typeof error === 'string' ? error : '');

/** Recarga la página si no se recargó por esto en el último minuto. Devuelve si recargó. */
export function recargarPorVersionNueva(): boolean {
  try {
    const antes = Number(sessionStorage.getItem(CLAVE) || 0);
    if (Date.now() - antes < ESPERA_MS) return false;
    sessionStorage.setItem(CLAVE, String(Date.now()));
  } catch { return false; } // sin sessionStorage no se puede evitar recargar en bucle: mejor mostrar el error
  location.reload();
  return true;
}

/** Para `lazy()`: si el archivo ya no está porque se publicó una versión nueva, recarga en vez de romper la pantalla. */
export function importarConRecarga<T>(importar: () => Promise<T>): () => Promise<T> {
  return () => importar().catch((e: unknown) => {
    if (esVersionVieja(e) && recargarPorVersionNueva()) return new Promise<T>(() => { /* la página se está recargando */ });
    throw e;
  });
}

// Vite avisa con «vite:preloadError» cuando no puede bajar un archivo que precarga (JS o CSS) por el mismo motivo.
if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (ev) => { if (recargarPorVersionNueva()) ev.preventDefault(); });
}
