import { useSyncExternalStore } from 'react';
import { cabecerasVerComo } from '../lib';
import { CIERRE, MIN_TRAMO, SIN_NOTICIAS } from '../../../src/eosReglas';
import type { Reunion } from './datos';

// La grabadora de la reunión de EOS (docs/EOS.md, «Grabación y repaso»): junta el micrófono de esta compu con el sonido del Meet,
// si hay alguien a distancia, y lo va mandando al Hub de a pedazos. Vive afuera de las pantallas: cambiar de sección no la corta.
//
// Todo pasa por una fila, en orden: si se corta internet, los pedazos esperan acá y salen cuando vuelve.

export interface Grabador { listo: boolean; meet: boolean; reunion: number | null; equipo: number | null; fase: 'no' | 'graba' | 'pausa'; mudo: boolean; error: string; pendientes: number; enSala: boolean }
const CERO: Grabador = { listo: false, meet: false, reunion: null, equipo: null, fase: 'no', mudo: false, error: '', pendientes: 0, enSala: false };
let e = CERO, nivel = 0;
const oyen = new Set<() => void>(), oyenNivel = new Set<() => void>();
const suscribir = (s: Set<() => void>) => (f: () => void) => { s.add(f); return () => { s.delete(f); }; };
const pone = (x: Partial<Grabador>) => { if (Object.entries(x).every(([k, v]) => e[k as keyof Grabador] === v)) return; e = { ...e, ...x }; oyen.forEach((f) => f()); };
export const useGrabador = () => useSyncExternalStore(suscribir(oyen), () => e);
export const useNivel = () => useSyncExternalStore(suscribir(oyenNivel), () => nivel);
export const grabador = () => e;

const CADA = 15_000, SILENCIO = 30_000, UMBRAL = 0.012, KBPS = 32_000;
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const sePuedeGrabar = () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
export const sePuedeSumarMeet = () => !!navigator.mediaDevices?.getDisplayMedia;

// Sin la fila de guardar del Hub (lib.tsx): un pedazo de audio no entra ahí, y un repaso puede tardar más de un minuto.
class Rechazo extends Error { constructor(m: string, readonly status: number) { super(m); } }
export async function pedir<T>(method: string, path: string, body?: unknown): Promise<T> {
  const crudo = body instanceof Blob;
  const res = await fetch(`/api${path}`, { method, credentials: 'same-origin', redirect: 'manual', body: body === undefined ? undefined : crudo ? body : JSON.stringify(body),
    headers: { ...(body === undefined ? {} : { 'content-type': crudo ? body.type || 'application/octet-stream' : 'application/json' }), ...cabecerasVerComo() } });
  const d = await res.json().catch(() => null) as (T & { error?: string }) | null;
  if (!res.ok || !d) throw new Rechazo(d?.error ?? 'No se pudo conectar con el Hub.', res.status);
  return d;
}

// ---------- El sonido ----------

let ctx: AudioContext | null = null, mezcla: MediaStreamAudioDestinationNode | null = null, oido: AnalyserNode | null = null, mic: MediaStream | null = null, delMeet: MediaStream | null = null, micId = '';
let mide: ReturnType<typeof setInterval> | undefined, ultimoSonido = 0, pantalla: { release(): Promise<void> } | null = null;
const cortar = (s: MediaStream | null) => s?.getTracks().forEach((t) => { t.onended = null; t.stop(); });

async function abrirMic(id: string) {
  const pide = (deviceId?: string) => navigator.mediaDevices.getUserMedia({ audio: { ...(deviceId ? { deviceId: { exact: deviceId } } : {}), channelCount: 1, autoGainControl: true, noiseSuppression: false, echoCancellation: !!delMeet } });
  try { return await pide(id); } catch (x) {
    if (id && ['OverconstrainedError', 'NotFoundError'].includes((x as Error).name)) return pide();
    throw new Error((x as Error).name === 'NotAllowedError' ? 'El navegador no deja usar el micrófono. Habilitalo en el candado de la barra de direcciones.' : 'No se encontró un micrófono en esta compu.');
  }
}
function escuchar() {
  clearInterval(mide); ultimoSonido = Date.now();
  const buf = new Float32Array(oido!.fftSize);
  mide = setInterval(() => {
    oido!.getFloatTimeDomainData(buf);
    let pico = 0;
    for (const v of buf) pico = Math.max(pico, Math.abs(v));
    if (pico > UMBRAL) ultimoSonido = Date.now();
    pone({ mudo: Date.now() - ultimoSonido > SILENCIO });
    const n = Math.round(Math.min(1, pico * 2.5) * 50) / 50;
    if (n !== nivel) { nivel = n; oyenNivel.forEach((f) => f()); }
  }, 120);
}
/** Abre el micrófono (o cambia a otro) sin grabar todavía. Pide permiso la primera vez. */
export async function preparar(id = micId) {
  const nuevo = await abrirMic(id);
  if (!ctx || ctx.state === 'closed') { ctx = new AudioContext(); mezcla = ctx.createMediaStreamDestination(); oido = ctx.createAnalyser(); oido.fftSize = 2048; }
  await Promise.race([ctx.resume(), espera(600)]);
  cortar(mic); mic = nuevo; micId = id;
  const n = ctx.createMediaStreamSource(nuevo); n.connect(mezcla!); n.connect(oido!);
  nuevo.getAudioTracks()[0].onended = () => { pone({ listo: false, error: 'Se desconectó el micrófono.' }); };
  escuchar(); pone({ listo: true, error: '' });
}
/** El sonido de la pestaña del Meet: el navegador muestra sus pestañas y la persona elige cuál. */
export async function sumarMeet() {
  let s: MediaStream;
  try { s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 1 }, audio: true }); } catch { return false; }
  if (!s.getAudioTracks().length) { cortar(s); throw new Error('Esa pestaña vino sin sonido. Elegí de nuevo la del Meet y dejá marcado «Compartir también el audio de la pestaña».'); }
  cortar(delMeet); delMeet = s;
  await preparar();   // con el Meet sonando, el micrófono tiene que cancelar el eco
  const n = ctx!.createMediaStreamSource(new MediaStream(s.getAudioTracks())); n.connect(mezcla!); n.connect(oido!);
  s.getTracks().forEach((t) => { t.onended = () => { cortar(delMeet); delMeet = null; pone({ meet: false, ...(e.fase === 'graba' ? { error: 'Se dejó de compartir el sonido del Meet: solo se graba esta sala.' } : {}) }); }; });
  pone({ meet: true });
  return true;
}
/** Suelta el micrófono y el Meet. Lo que falte mandar sigue saliendo. */
export function soltar() {
  clearInterval(mide); cortar(mic); cortar(delMeet); mic = delMeet = null; void ctx?.close(); ctx = null; nivel = 0;
  void pantalla?.release().catch(() => undefined); pantalla = null;
  pone({ listo: false, meet: false, mudo: false });
}
export const permisoDado = async () => { try { return (await navigator.permissions.query({ name: 'microphone' as PermissionName })).state === 'granted'; } catch { return false; } };

// ---------- La fila ----------

type Envio = { tramo: number; hacer: () => Promise<unknown> };
let fila: Envio[] = [], anda = false;
const encolar = (x: Envio) => { fila.push(x); pone({ pendientes: fila.length }); void mandar(); };
async function mandar() {
  if (anda) return;
  anda = true;
  for (let falla = 0; fila.length;) {
    try { await fila[0].hacer(); fila.shift(); falla = 0; } catch (x) {
      const s = (x as Rechazo).status;
      // El Hub no la quiere más (otra compu siguió, se borró o ya terminó): lo de ese tramo no se manda.
      if (s >= 400 && s < 500 && ![408, 425, 429].includes(s)) { const t = fila[0].tramo; fila = fila.filter((y) => y.tramo !== t); if (tramo === t) perder((x as Error).message); }
      else await espera(Math.min(30_000, 1000 * 2 ** falla++));
    }
    pone({ pendientes: fila.length });
  }
  anda = false;
}

// ---------- Grabar ----------

let graba: MediaRecorder | null = null, tramo = 0, desde = 0, inicio = 0, rueda: ReturnType<typeof setTimeout> | undefined, abriendo = false, sola = false;
const TIPO = () => ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t)) ?? '';
const CLAVE = 'eos-graba';
// Esta pestaña: si se recarga en el medio, sigue siendo la que graba.
const clave = (reunion: number) => { const k = `${reunion}:`; let v = ''; try { v = sessionStorage.getItem(CLAVE) ?? ''; } catch { /* sin memoria */ } if (!v.startsWith(k)) { v = k + crypto.randomUUID(); try { sessionStorage.setItem(CLAVE, v); } catch { /* sin memoria */ } } return v.slice(k.length); };
export const eraEsta = (reunion: number) => { try { return (sessionStorage.getItem(CLAVE) ?? '').startsWith(`${reunion}:`); } catch { return false; } };
const ruta = (id: number) => `/eos/reuniones/${id}/grabacion`;

function parar() {
  clearTimeout(rueda);
  const g = graba; graba = null; tramo = 0;
  if (g && g.state !== 'inactive') g.stop();
}
const perder = (error: string) => { parar(); pone({ fase: 'no', error }); };
// Un tramo: el servidor da el número, y recién con el nuevo andando se corta el anterior, así no se pierde nada en el medio.
async function abrirTramo(reunion: number, de_cero: boolean) {
  const mime = TIPO(), r = await pedir<{ tramo: number; ahora: string }>('POST', ruta(reunion), { clave: clave(reunion), mime, meet: e.meet, de_cero });
  const m = new MediaRecorder(mezcla!.stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: KBPS }), id = r.tramo;
  let n = 0;
  m.ondataavailable = (x) => { if (!x.data.size) return; const i = n++, b = x.data; encolar({ tramo: id, hacer: () => pedir('PUT', `${ruta(reunion)}/${id}/${i}`, b) }); };
  // Cerrado, ya puede pasar a texto: se pide sin esperar la respuesta.
  m.onstop = () => encolar({ tramo: id, hacer: async () => { await pedir('POST', `${ruta(reunion)}/${id}/cerrar`); void pedir('POST', `/eos/reuniones/${reunion}/repaso`, {}).catch(() => undefined); } });
  m.start(CADA);
  parar(); graba = m; tramo = id; desde = Date.parse(r.ahora);
  rueda = setTimeout(() => void rodar(reunion), MIN_TRAMO * 60_000);
}
async function rodar(reunion: number) {
  if (!graba || e.reunion !== reunion) return;
  try { await abrirTramo(reunion, false); } catch (x) {
    // Sin internet se sigue en el mismo tramo y se prueba de nuevo.
    if ((x as Rechazo).status >= 400 && (x as Rechazo).status < 500) perder((x as Error).message); else rueda = setTimeout(() => void rodar(reunion), 60_000);
  }
}
/** Empieza a grabar esa reunión, o sigue después de una pausa. */
export async function empezar(reunion: number, equipo = e.equipo) {
  if (abriendo || (e.fase === 'graba' && e.reunion === reunion)) return;
  abriendo = true;
  try {
    if (!mic?.active || !ctx) await preparar();
    if (ctx!.state !== 'running') throw new Error('El navegador frenó el micrófono. Tocá «Seguir».');
    await abrirTramo(reunion, true);
    inicio = desde; sola = false; ultimoSonido = Date.now();
    pone({ reunion, equipo, fase: 'graba', mudo: false, error: '' });
    pantalla ??= await (navigator as { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock?.request('screen').catch(() => null) ?? null;
  } finally { abriendo = false; }
}
/** Deja de grabar un rato. `solo`: por la pausa de la reunión, y vuelve con ella. */
export async function pausar(solo = false) {
  const id = e.reunion;
  if (e.fase !== 'graba' || !id) return;
  parar(); sola = solo; pone({ fase: 'pausa', mudo: false });
  await pedir('POST', `${ruta(id)}/pausar`).catch(() => undefined);
}
export function terminar() { parar(); soltar(); pone({ fase: 'no', reunion: null, error: '' }); }
// Lo que dice el servidor de la reunión que se graba acá: en el cierre se termina; si la pausan (o alguien pausa la grabación), también.
export function segun(r: Reunion, ahora: string) {
  if (e.reunion !== r.id || e.fase === 'no') return;
  if (r.terminada_at || r.paso === CIERRE) return terminar();
  if (e.fase === 'graba' && r.pausada_at) return void pausar(true);
  if (e.fase === 'graba' && r.grabacion?.estado === 'pausada' && Date.parse(ahora) > inicio) { parar(); sola = false; return pone({ fase: 'pausa', mudo: false }); }
  if (e.fase === 'pausa' && sola && !r.pausada_at) void empezar(r.id).catch((x: Error) => { sola = false; pone({ error: x.message }); });
}
export const enSala = (v: boolean) => pone({ enSala: v });
export const sinError = () => pone({ error: '' });
/** Se dice que graba y no llega nada: se cortó. */
export const seCorto = (r: Reunion, graba_at: string | null, ahora: number) => r.grabacion?.estado === 'grabando' && ahora - Math.max(Date.parse(r.grabacion.ultimo_at), Date.parse(graba_at ?? '') || 0) > SIN_NOTICIAS;

if (typeof window !== 'undefined') window.addEventListener('beforeunload', (x) => { if (e.fase === 'graba' || fila.length) { x.preventDefault(); x.returnValue = ''; } });
