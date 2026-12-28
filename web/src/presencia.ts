import { useEffect, useSyncExternalStore } from 'react';
import { useMeta } from './lib';
import { MIA } from './versionNueva';

// Quién está usando el Hub ahora (pedido de Rodrigo del 24/12/2026; servidor: src/worker/presencia.ts, docs/PRESENCIA.md).
// La conexión de esta pantalla. Avisa solo cuando cambia algo (la persona dejó de tocar, volvió) y late una vez por minuto; nada de
// eso toca la base. Si falla, no se ve nada, sin errores, y reintenta cada vez más espaciado hasta dejar de intentar.

// abierto: tiene el Hub en una pantalla; activo: la está tocando; claude: su última llamada desde Claude, en la hora de esta compu.
export interface Persona { id: number; abierto: boolean; activo: boolean; claude?: number }

const LATIDO_MS = 60_000;
const QUIETO_MS = 5 * 60_000;       // sin tocar esta pestaña (o en segundo plano): «hace unos minutos que no toca nada»
const GRACIA_MS = 5_000;            // quien recarga la página se va y vuelve en un segundo: que no parpadee
const REINTENTO_MS = 10_000;        // 10 s, 20 s, 40 s… hasta 10 minutos, con azar para que no vuelvan todos juntos
const REINTENTO_MAX_MS = 10 * 60_000;
const INTENTOS = 8;
const PASE_VENCIDO = 4001;

let lista: Persona[] | null = null;
const oyentes = new Set<() => void>();
function mostrar(l: Persona[] | null) { lista = l; oyentes.forEach((f) => f()); }
const suscribir = (f: () => void) => { oyentes.add(f); return () => { oyentes.delete(f); }; };

/** Quiénes están, o null si no se sabe (sin conexión, apagado): entonces no se muestra nada. */
export const usePersonas = () => useSyncExternalStore(suscribir, () => lista);

// Un mensaje que le acaba de llegar a esta persona viene por la misma conexión (AvisoMensajes.ts): qué es y dónde, sin el texto.
export interface MensajeNuevo { tipo: 'mensaje' | 'tarea'; id: number; en: number }
const oyentesMensaje = new Set<(m: MensajeNuevo) => void>();
export const alLlegarMensaje = (f: (m: MensajeNuevo) => void) => { oyentesMensaje.add(f); return () => { oyentesMensaje.delete(f); }; };

// Cada publicación corta la conexión: es la señal más rápida para mirar si hay una versión nueva (versionNueva.ts).
const huboCambio = () => window.dispatchEvent(new Event('hub:conexion'));

export function conectar(paseInicial: string) {
  let pase: string | null = paseInicial;
  let ws: WebSocket | null = null;
  let fin = false, fallas = 0, activo = true, esperaLatido = false;
  let ultimoToque = Date.now(), abierta = 0;
  let reintento = 0, sacar = 0, olvidar = 0;

  const recibir = (nueva: Persona[]) => {
    clearTimeout(sacar);
    const faltan = (lista ?? []).filter((p) => !nueva.some((n) => n.id === p.id));
    if (!faltan.length) return mostrar(nueva);
    mostrar([...nueva, ...faltan]);
    sacar = window.setTimeout(() => mostrar(nueva), GRACIA_MS);
  };

  const programar = (ms: number) => { clearTimeout(reintento); reintento = window.setTimeout(() => void abrir(), ms); };
  const caida = (codigo: number) => {
    ws = null;
    if (fin) return;
    // Un corte corto no borra las fotos.
    clearTimeout(olvidar);
    olvidar = window.setTimeout(() => { clearTimeout(sacar); mostrar(null); }, 3 * REINTENTO_MS);
    if (codigo === PASE_VENCIDO && Date.now() - abierta > LATIDO_MS) { pase = null; programar(Math.random() * 2000); return; }
    if (++fallas > INTENTOS) return;
    if (fallas > 1) pase = null;   // por si lo que falla es el pase
    programar(Math.min(REINTENTO_MS * 2 ** (fallas - 1), REINTENTO_MAX_MS) * (0.5 + Math.random()));
  };

  async function abrir() {
    if (fin || ws) return;
    if (!pase) {
      // Directo y sin los avisos de lib.tsx: si la base está ocupada, esto espera callado. Sin «Ver como»: el pase es de la sesión.
      const r = await fetch('/api/presencia/pase').then((x) => (x.ok ? x.json() as Promise<{ presencia: { pase: string } | null }> : undefined)).catch(() => undefined);
      if (fin || ws) return;
      if (r && !r.presencia) return mostrar(null);   // ya no le toca
      if (!r) return caida(0);
      pase = r.presencia!.pase;
    }
    let s: WebSocket;
    try { s = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/api/presencia/vivo${MIA ? `?v=${MIA.version}` : ''}`, ['presencia', pase]); } catch { return caida(0); }
    ws = s;
    esperaLatido = false;
    s.onmessage = (e) => {
      if (ws !== s) return;
      if (e.data === ':') { esperaLatido = false; return; }
      try {
        const { personas, ahora, mensaje } = JSON.parse(String(e.data)) as { personas: Persona[]; ahora: number; mensaje?: MensajeNuevo };
        if (mensaje) { oyentesMensaje.forEach((f) => f(mensaje)); return; }
        const reloj = Date.now() - ahora;
        if (Array.isArray(personas)) { clearTimeout(olvidar); fallas = 0; recibir(personas.map((p) => (p.claude ? { ...p, claude: p.claude + reloj } : p))); }
      } catch { /* un mensaje que no se entiende no rompe la pantalla */ }
    };
    s.onopen = () => { abierta = Date.now(); huboCambio(); if (!activo) s.send('inactivo'); };
    s.onclose = (e) => { if (ws === s) { caida(e.code); huboCambio(); } };
  }

  const avisar = (a: boolean) => { activo = a; if (ws?.readyState === WebSocket.OPEN) ws.send(a ? 'activo' : 'inactivo'); };
  const toque = () => { ultimoToque = Date.now(); if (!activo) avisar(true); };
  const latir = () => {
    if (activo && Date.now() - ultimoToque > QUIETO_MS) avisar(false);
    const s = ws;
    if (s?.readyState !== WebSocket.OPEN) return;
    // El latido anterior no volvió: la compu estuvo dormida o cambió de red. Se da por cortada sin esperar al navegador.
    if (esperaLatido) { s.close(); caida(0); return; }
    esperaLatido = true;
    s.send('.');
  };
  const irse = () => { const s = ws; ws = null; clearTimeout(reintento); s?.close(); };
  const volver = (e: PageTransitionEvent) => { if (e.persisted) programar(0); };   // el botón «atrás» del navegador

  const TOQUES = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'];
  TOQUES.forEach((t) => window.addEventListener(t, toque, { passive: true, capture: true }));
  window.addEventListener('pagehide', irse);
  window.addEventListener('pageshow', volver);
  const reloj = window.setInterval(latir, LATIDO_MS);
  programar(1500);   // primero la pantalla
  return () => {
    fin = true;
    irse();
    clearInterval(reloj); clearTimeout(sacar); clearTimeout(olvidar);
    TOQUES.forEach((t) => window.removeEventListener(t, toque, { capture: true }));
    window.removeEventListener('pagehide', irse);
    window.removeEventListener('pageshow', volver);
    mostrar(null);
  };
}

// Mientras el Hub está abierto, en cualquiera de sus versiones (compu, celular o Depósito; Raiz.tsx).
export function usePresencia() {
  const { meta } = useMeta();
  const yo = meta.presencia?.yo;
  const pase = meta.presencia?.pase;
  // El pase cambia cada vez que se vuelve a leer /meta: eso no corta la conexión.
  useEffect(() => (yo && pase ? conectar(pase) : undefined), [yo]); // eslint-disable-line react-hooks/exhaustive-deps
}
