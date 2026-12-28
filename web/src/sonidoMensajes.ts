import { useEffect } from 'react';
import archivo from './sonidos/mensaje.mp3';

// El sonido de «te llegó un mensaje» (idea del Buzón del 28/12/2026; docs/CONVERSACION.md). Acá, cómo suena: una sola vez por mensaje
// aunque haya varias pestañas, y una sola vez si llegan muchos juntos. Qué cuenta como mensaje, en AvisoMensajes.ts.

type Tipo = 'mensaje' | 'tarea';
interface Marca { mensaje: number; tarea: number; at: number }   // el último de cada tipo que ya sonó (o no hacía falta) y cuándo sonó
const CLAVE = 'crm:sonido-mensajes';
const RAFAGA_MS = 5000;
const espera = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
function leerMarca(): Marca {
  try { return { mensaje: 0, tarea: 0, at: 0, ...JSON.parse(localStorage.getItem(CLAVE) ?? '{}') }; } catch { return { mensaje: 0, tarea: 0, at: 0 }; }
}
const guardarMarca = (m: Marca) => { try { localStorage.setItem(CLAVE, JSON.stringify(m)); } catch { /* sin memoria: cada pestaña por su cuenta */ } };

// ---------- El audio ----------

// El navegador no deja sonar una página hasta que la persona la toca: el audio se arma en el primer toque o tecla. Entre un
// sonido y otro queda en pausa, para no gastar batería.
let audio: AudioContext | null = null;
let sonido: Promise<AudioBuffer | null> | null = null;
let sonando = 0;
function preparar() {
  if (!audio) {
    try { audio = new AudioContext(); } catch { return; }
  }
  const a = audio;
  sonido ??= fetch(archivo).then((r) => { if (!r.ok) throw new Error('sin sonido'); return r.arrayBuffer(); }).then((b) => a.decodeAudioData(b)).catch(() => { sonido = null; return null; });
  void a.resume().then(() => { if (!sonando) void a.suspend(); }, () => undefined);
}

/** Lo hace sonar. Devuelve si el navegador lo dejó. */
export async function sonar() {
  if (!audio) return false;
  const a = audio;
  sonando++;
  const terminar = () => { if (!--sonando) void a.suspend().catch(() => undefined); };
  const b = await sonido;
  // Sin permiso, resume() queda esperando para siempre.
  if (b) await Promise.race([a.resume().catch(() => undefined), espera(1500)]);
  if (!b || (a.state as string) !== 'running') { terminar(); return false; }
  const s = a.createBufferSource();
  s.buffer = b;
  s.connect(a.destination);
  s.onended = terminar;
  s.start();
  return true;
}
/** Desde un botón: escucharlo ahora. */
export function escuchar() { preparar(); return sonar(); }

const TOQUES = ['click', 'keydown', 'touchend'];
/** Mientras el sonido está prendido, tenerlo listo desde el primer toque. */
export function prepararAlTocar() {
  const tocar = () => { preparar(); sacar(); };
  const sacar = () => TOQUES.forEach((t) => window.removeEventListener(t, tocar, { capture: true }));
  TOQUES.forEach((t) => window.addEventListener(t, tocar, { capture: true, passive: true }));
  return sacar;
}

// ---------- Una sola vez ----------

// Las conversaciones que esta pestaña tiene abiertas: si la persona la está mirando, el mensaje aparece ahí y no hace falta que suene.
const abiertas: string[] = [];
export function useConversacionAbierta(tipo: Tipo, en: number) {
  useEffect(() => {
    const k = `${tipo}:${en}`;
    abiertas.push(k);
    return () => { abiertas.splice(abiertas.indexOf(k), 1); };
  }, [tipo, en]);
}
const mirando = (tipo: Tipo, en: number) => abiertas.includes(`${tipo}:${en}`) && document.visibilityState === 'visible' && document.hasFocus();

// De a una pestaña por vez: la primera que puede sonar deja la marca y las demás se callan.
const deAUna = (f: () => Promise<void>) => (navigator.locks ? navigator.locks.request(CLAVE, f) : f());

export async function sonarPor(tipo: Tipo, id: number, en: number) {
  // Primero la pestaña que tiene abierta esa conversación (para callar a las demás), después las que están a la vista.
  const laMira = mirando(tipo, en);
  if (!laMira) await espera(document.visibilityState === 'visible' ? 150 : 400);
  await deAUna(async () => {
    const m = leerMarca();
    if (id <= m[tipo]) return;
    const rafaga = Math.abs(Date.now() - m.at) < RAFAGA_MS;
    if (laMira || rafaga) return guardarMarca({ ...m, [tipo]: id });
    // Si este navegador todavía no la deja sonar, no deja la marca: que lo haga otra pestaña.
    if (await sonar()) guardarMarca({ ...m, [tipo]: id, at: Date.now() });
  });
}
