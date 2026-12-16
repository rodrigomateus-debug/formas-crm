import { useLayoutEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';

// Memoria acotada a la pestaña. Solo guarda controles y posiciones, nunca resultados, permisos ni selecciones.
interface Posicion { x: number; y: number }
interface Vista {
  campos: Map<string, unknown>;
  posiciones: Map<string, Posicion>;
  origen?: Entrada;
  foco?: string;
}
interface Entrada { ruta: string; url: string; vista: Vista }
const historial = new Map<string, Vista>();
let actual: Entrada | undefined;

export function prepararVista(ruta: string, busqueda: string, key: string, ficha: boolean) {
  const url = ruta + busqueda;
  if (actual?.ruta !== ruta) {
    const salida = actual?.vista.origen;
    const vuelta = salida?.url === url ? salida.vista : undefined;
    const vista = historial.get(key) ?? vuelta ?? {
      campos: new Map(), posiciones: new Map(), origen: ficha ? salida ?? actual : undefined,
    };
    actual = { ruta, url, vista };
  }
  actual.url = url;
  historial.set(key, actual.vista);
  if (historial.size > 40) historial.delete(historial.keys().next().value!);
  return actual.vista.origen;
}

// Para vistas compuestas cuyos controles ya tienen estado propio.
export function useGuardarVista<T>(campo: string, valor: T) {
  const vista = actual?.vista;
  useLayoutEffect(() => { vista?.campos.set(campo, valor); }, [vista, campo, valor]);
}

export function datoVista<T>(campo: string) {
  return actual?.vista.campos.get(campo) as T | undefined;
}

export function useEstadoVista<T>(campo: string, inicial: T | (() => T)) {
  const vista = actual?.vista;
  const [valor, cambiar] = useState<T>(() => vista?.campos.has(campo) ? vista.campos.get(campo) as T
    : typeof inicial === 'function' ? (inicial as () => T)() : inicial);
  useLayoutEffect(() => { vista?.campos.set(campo, valor); }, [vista, campo, valor]);
  return [valor, cambiar] as const;
}

const zonas = ['.content', '.table-wrap', '.board', '.col-body', '.record > aside', '.record > .center',
  '.cr-semana', '.cr-dia', '.tabs', '.m-main', '.m-pag', '.m-chips-scroll'];
const selector = zonas.join(',');
export function usePosiciones() {
  const { pathname } = useLocation();
  const raiz = useRef<HTMLDivElement>(null);
  const vista = actual?.vista;
  useLayoutEffect(() => {
    const contenedor = raiz.current;
    if (!contenedor || !vista) return;
    const pendientes = new Map(vista.posiciones);
    const identificar = (n: Element) => {
      const s = zonas.find((z) => n.matches(z));
      return s && s + ':' + [...contenedor.querySelectorAll(s)].indexOf(n);
    };
    const guardar = (event: Event) => {
      const el = event.target;
      if (!(el instanceof HTMLElement) || !el.matches(selector)) return;
      const k = identificar(el);
      if (!k || pendientes.has(k)) return;
      if (el.scrollLeft || el.scrollTop) vista.posiciones.set(k, { x: el.scrollLeft, y: el.scrollTop });
      else vista.posiciones.delete(k);
    };
    const recordarFoco = (e: MouseEvent) => {
      const link = e.target instanceof Element && e.target.closest('a[href]');
      if (link instanceof HTMLAnchorElement && !link.target && !e.ctrlKey && !e.metaKey) vista.foco = link.getAttribute('href') ?? undefined;
    };
    let foco = vista.foco;
    vista.foco = undefined;
    let obs: MutationObserver | undefined;
    const terminar = () => { obs?.disconnect(); pendientes.clear(); };
    const restaurar = () => {
      for (const el of contenedor.querySelectorAll<HTMLElement>(selector)) {
        const k = identificar(el);
        if (!k) continue;
        const pos = pendientes.get(k);
        if (!pos) continue;
        el.scrollTo(pos.x, pos.y);
        if (Math.abs(el.scrollTop - pos.y) < 1 && Math.abs(el.scrollLeft - pos.x) < 1) pendientes.delete(k);
      }
      if (foco && document.activeElement === document.body) {
        const enlace = contenedor.querySelector<HTMLElement>(`a[href="${CSS.escape(foco)}"]`);
        if (enlace) { enlace.focus({ preventScroll: true }); foco = undefined; }
      }
      if (!pendientes.size && !foco) terminar();
    };
    contenedor.addEventListener('scroll', guardar, true);
    contenedor.addEventListener('click', recordarFoco, true);
    if (pendientes.size || foco) {
      obs = new MutationObserver(restaurar);
      obs.observe(contenedor, { childList: true, subtree: true });
      restaurar();
    }
    const eventos = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
    for (const e of eventos) contenedor.addEventListener(e, terminar, { passive: true });
    const limite = window.setTimeout(terminar, 8000);
    return () => {
      terminar();
      clearTimeout(limite);
      contenedor.removeEventListener('scroll', guardar, true);
      contenedor.removeEventListener('click', recordarFoco, true);
      for (const e of eventos) contenedor.removeEventListener(e, terminar);
    };
  }, [pathname, vista]);
  return raiz;
}
