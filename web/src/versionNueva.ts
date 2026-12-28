import { loQueHay } from './sinGuardar';

// Que nadie siga trabajando con una versión vieja del Hub (pedido del 28/12/2026; docs/VERSION.md).
//
// recargaVersion.ts recarga recién cuando a la pantalla le falta un archivo; una pestaña que ya bajó todo lo que usa podía quedar días
// con lo viejo. Acá la pestaña compara su versión con version.json, un archivo suelto que contesta Cloudflare sin pasar por el
// Worker ni por la base. Si hay otra:
// - sin uso y sin nada pendiente, se recarga sola;
// - con alguien trabajando, avisa chico, da unos minutos y después tapa la pantalla hasta que actualice;
// - con algo sin guardar, deja volver a guardarlo, y vuelve a pedirlo a los minutos.
// Lo dibuja VersionNueva.tsx. Los tiempos se cambian acá.

const min = 60_000;
export const MARGEN_MS = 10 * min;      // desde que la pestaña se entera hasta que obliga
export const PRORROGA_MS = 5 * min;     // para terminar de guardar
const QUIETO_MS = 5 * min;              // sin tocar: se puede recargar sola
const MIRAR_MS = 5 * min;               // cada cuánto mira si hay otra
const AZAR_MS = 3 * min;                // las pestañas de fondo no se recargan todas juntas
const PASO_MS = 5_000;
const VOLVER_ATRAS_MS = 10 * min;       // una versión anterior a la propia tiene que sostenerse: recién publicado conviven las dos
const REINTENTAR_MS = 60 * min;         // si actualizar no dio resultado, no insiste por una hora

export interface Version { version: string; fecha: number }
export type Estado =
  | { fase: 'al-dia' }
  | { fase: 'aviso'; faltan: number; prorroga: boolean }   // faltan: minutos
  | { fase: 'obligatoria'; sinGuardar: boolean; actualizando: boolean }
  | { fase: 'no-pudo' };

let estado: Estado = { fase: 'al-dia' };
const oyentes = new Set<() => void>();
export const leerEstado = () => estado;
export const suscribir = (f: () => void) => { oyentes.add(f); return () => { oyentes.delete(f); }; };
function poner(e: Estado) {
  if (JSON.stringify(e) === JSON.stringify(estado)) return;
  estado = e;
  oyentes.forEach((f) => f());
}

function leerMia(): Version | null {
  const m = typeof document === 'undefined' ? null : document.querySelector<HTMLMetaElement>('meta[name=hub-version]');
  return m?.content ? { version: m.content, fecha: Number(m.dataset.fecha) || 0 } : null;
}
/** La versión de esta pestaña; null en desarrollo. */
export const MIA = leerMia();
const ABIERTA = Date.now();

// ---------- Actualizar, sin quedar en un círculo ----------

// Cuántas veces se recargó buscando esta versión. Si después de dos sigue la vieja (la memoria del navegador), se deja trabajar.
const CLAVE = 'hub-version-intentos';
interface Intentos { version: string; n: number; at: number }
function intentos(version: string): Intentos {
  try {
    const i = JSON.parse(sessionStorage.getItem(CLAVE) ?? 'null') as Intentos | null;
    if (i?.version === version && Date.now() - i.at < REINTENTAR_MS) return i;
  } catch { /* sin memoria */ }
  return { version, n: 0, at: 0 };
}
function anotarIntento(i: Intentos) {
  try { sessionStorage.setItem(CLAVE, JSON.stringify({ version: i.version, n: i.n + 1, at: Date.now() })); return true; } catch { return false; }
}

let nueva: Version | null = null;
let limite = 0, prorroga = false, yendo = false, esperando = false;

async function recargar(sola: boolean) {
  if (!nueva || yendo) return;
  const i = intentos(nueva.version);
  // Sola, solo si se pudo anotar el intento: sin eso no hay cómo cortar el círculo.
  if (!anotarIntento(i) && sola) return;
  yendo = true;
  // La segunda vez se le pide al navegador que baje la página de nuevo, sin usar la que tiene guardada.
  if (i.n > 0) await fetch(location.href, { cache: 'reload', credentials: 'same-origin' }).catch(() => undefined);
  location.reload();
  // Si había algo sin guardar, el navegador puede preguntar y la persona quedarse: que el botón vuelva a andar.
  window.setTimeout(() => { yendo = false; esperando = false; paso(); }, 15_000);
}

/** «Actualizar ahora». Si algo se está guardando, espera a que termine. */
export function actualizar() {
  esperando = true;
  paso();
}
/** El botón del aviso chico: si puede haber algo sin guardar, primero lo dice. */
export function actualizarDesdeAviso() {
  if (loQueHay() !== 'algo') return actualizar();
  prorroga = false;
  limite = 0;
  paso();
}
/** «Volver a guardar»: unos minutos más, y lo vuelve a pedir. */
export function seguirUnRato() {
  prorroga = true;
  limite = Date.now() + PRORROGA_MS;
  paso();
}

// ---------- Enterarse ----------

let anterior: { version: string; desde: number } | null = null;
let mirando: Promise<void> | null = null, ultimaVez = 0;
export function mirar(archivo: string): Promise<void> {
  if (!MIA) return Promise.resolve();
  ultimaVez = Date.now();
  return mirando ??= (async () => {
    try {
      const r = await fetch(archivo, { cache: 'no-store', credentials: 'same-origin' });
      const v = r.ok ? await r.json() as Version : null;
      if (!v?.version) return;
      if (v.version === MIA.version) { nueva = null; anterior = null; prorroga = false; return; }
      if (v.fecha < MIA.fecha) {
        // «Volver a la versión anterior» también obliga, pero no por una respuesta suelta.
        if (anterior?.version !== v.version) anterior = { version: v.version, desde: Date.now() };
        if (Date.now() - anterior.desde < VOLVER_ATRAS_MS) return;
      }
      if (!nueva) limite = Date.now() + MARGEN_MS;   // si salen varias seguidas, el margen corre desde la primera
      nueva = v;
    } catch { /* sin conexión: se mira la próxima */ } finally { mirando = null; paso(); }
  })();
}

// ---------- Decidir ----------

let ultimoToque = Date.now(), volvioQuieto = false, azar = 0;
const quieto = () => Date.now() - ultimoToque >= QUIETO_MS;

function paso() {
  if (yendo) return;
  if (!nueva) { esperando = false; return poner({ fase: 'al-dia' }); }
  const i = intentos(nueva.version);
  if (i.n >= 2) return poner({ fase: 'no-pudo' });
  const hay = loQueHay();
  // Con la conexión lenta la página nueva puede tardar y esta sigue viva: otra recarga sola cortaría la que está en camino.
  const enCamino = i.at > ABIERTA;
  // Recién recargada y sigue la vieja: se prueba enseguida de la otra forma, sin esperar otro margen.
  if (i.n === 1 && !enCamino && Date.now() - i.at < min && !hay) return void recargar(true);
  if (esperando) {
    if (hay !== 'ocupado') return void recargar(false);
    return poner({ fase: 'obligatoria', sinGuardar: false, actualizando: true });
  }
  if (!hay && !enCamino && quieto()) {
    if (volvioQuieto || (!document.hidden && Date.now() >= limite)) return void recargar(true);
    if (document.hidden) {
      azar ||= Date.now() + Math.random() * AZAR_MS;
      if (Date.now() >= azar) return void recargar(true);
    }
  }
  // Una vez que tapó la pantalla no se destapa sola.
  const tapada = estado.fase === 'obligatoria' && !prorroga;
  const vencio = Date.now() >= limite || (prorroga && !hay);
  if (tapada || (vencio && hay !== 'ocupado')) { prorroga = false; limite = 0; return poner({ fase: 'obligatoria', sinGuardar: hay === 'algo', actualizando: false }); }
  poner({ fase: 'aviso', faltan: Math.max(1, Math.ceil((limite - Date.now()) / min)), prorroga });
}

/** Empieza a mirar. `archivo`: el version.json de esta app. Devuelve cómo dejar de mirar. */
export function vigilar(archivo: string) {
  if (!MIA) return () => undefined;
  const toque = () => { ultimoToque = Date.now(); volvioQuieto = false; azar = 0; };
  // Volver a una pestaña que estaba quieta (o a la compu dormida) es el mejor momento: todavía no empezó nada.
  const volver = () => {
    if (document.hidden) return;
    volvioQuieto = quieto();
    void mirar(archivo);
  };
  const enVivo = () => { if (Date.now() - ultimaVez > PASO_MS) void mirar(archivo); };
  const reloj = window.setInterval(() => { if (Date.now() - ultimaVez >= MIRAR_MS) void mirar(archivo); else paso(); }, PASO_MS);
  const TOQUES = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'input'];
  TOQUES.forEach((t) => window.addEventListener(t, toque, { passive: true, capture: true }));
  document.addEventListener('visibilitychange', volver);
  window.addEventListener('focus', volver);
  window.addEventListener('online', volver);
  window.addEventListener('pageshow', volver);
  window.addEventListener('hub:conexion', enVivo);   // presencia.ts: cada publicación corta la conexión en vivo
  void mirar(archivo);
  return () => {
    clearInterval(reloj);
    TOQUES.forEach((t) => window.removeEventListener(t, toque, { capture: true }));
    document.removeEventListener('visibilitychange', volver);
    window.removeEventListener('focus', volver);
    window.removeEventListener('online', volver);
    window.removeEventListener('pageshow', volver);
    window.removeEventListener('hub:conexion', enVivo);
  };
}
