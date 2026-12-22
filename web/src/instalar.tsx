import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Modal } from './components';

// El Hub instalado como app de escritorio (docs/ESCRITORIO.md): el mismo hub.formas.ar en su propia ventana, con ícono
// en la barra de tareas o el Dock. Mismos datos y mismo login: no es otra base ni otro programa que actualizar.
// Este archivo registra el service worker (public/sw.js) y ofrece «Instalar el Hub en la compu» en el menú del nombre.

// Chrome y Edge avisan que se puede instalar con «beforeinstallprompt»; se guarda para abrir su ventana al tocar la opción.
type PedidoInstalar = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };
let pedido: PedidoInstalar | null = null;
const oyentes = new Set<() => void>();
const avisar = () => oyentes.forEach((f) => f());

// Abierto como app instalada (ventana propia), en la compu o el celular.
export const esAppInstalada = () =>
  typeof matchMedia === 'function' && (matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: window-controls-overlay)').matches)
  || (navigator as Navigator & { standalone?: boolean }).standalone === true;

// Safari de Mac no avisa: se instala a mano con Archivo → Agregar al Dock (macOS 14 o más nuevo).
const esSafariMac = () => {
  const ua = navigator.userAgent;
  return /Macintosh/.test(ua) && /Safari\//.test(ua) && !/Chrome|Chromium|CriOS|Edg|Firefox|FxiOS|OPR/.test(ua) && navigator.maxTouchPoints === 0;
};

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // sin el cartel automático del navegador: la opción queda en el menú del nombre
    pedido = e as PedidoInstalar;
    avisar();
  });
  window.addEventListener('appinstalled', () => { pedido = null; avisar(); });

  // Solo en producción: con «vite» en la compu un service worker se queda pegado y confunde al probar.
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => { /* sin service worker el Hub anda igual */ });
    });
  }
}

// Con la barra de título propia (window-controls-overlay), los botones de la ventana toman el color de theme-color.
// Que tengan el mismo color que lo que queda debajo: la barra de arriba (Windows, a la derecha) o el menú azul (Mac, a la
// izquierda). En el celular y en el navegador sigue el azul del manifest.
type Wco = EventTarget & { visible: boolean; getTitlebarAreaRect: () => DOMRect };
function colorDeLaBarra() {
  const wco = (navigator as Navigator & { windowControlsOverlay?: Wco }).windowControlsOverlay;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!wco || !meta) return;
  const azul = '#000085';
  if (!wco.visible) { meta.content = azul; return; }
  const botonesALaIzquierda = wco.getTitlebarAreaRect().x > 0;
  const barra = document.querySelector('.topbar');
  meta.content = botonesALaIzquierda || !barra ? azul : getComputedStyle(barra).backgroundColor || azul;
}
if (typeof window !== 'undefined' && 'windowControlsOverlay' in navigator) {
  const wco = (navigator as Navigator & { windowControlsOverlay: Wco }).windowControlsOverlay;
  wco.addEventListener('geometrychange', colorDeLaBarra);
  // Al cambiar el tema (claro, oscuro, contraste) y cuando aparece la barra de arriba después de cargar.
  new MutationObserver(colorDeLaBarra).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  window.addEventListener('load', () => { colorDeLaBarra(); setTimeout(colorDeLaBarra, 1500); });
}

// La opción del menú: «chrome» abre la ventana del navegador; «safari» muestra los pasos; null no se muestra
// (ya instalada, Firefox, o el navegador todavía no ofreció instalar).
export function useInstalar() {
  const [, refrescar] = useState(0);
  useEffect(() => {
    const f = () => refrescar((n) => n + 1);
    oyentes.add(f);
    return () => { oyentes.delete(f); };
  }, []);
  const [pasos, setPasos] = useState(false);
  const modo: 'chrome' | 'safari' | null = esAppInstalada() ? null : pedido ? 'chrome' : esSafariMac() ? 'safari' : null;
  const instalar = async () => {
    if (modo === 'safari') { setPasos(true); return; }
    const p = pedido;
    if (!p) return;
    await p.prompt();
    const { outcome } = await p.userChoice.catch(() => ({ outcome: 'dismissed' as const }));
    // El navegador no deja abrir su ventana dos veces con el mismo aviso; si dijo que sí, igual desaparece la opción.
    if (outcome === 'accepted') pedido = null;
    avisar();
  };
  const ventana = pasos ? createPortal(<PasosSafari onClose={() => setPasos(false)} />, document.body) : null;
  return { modo, instalar, ventana };
}

function PasosSafari({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Instalar el Hub en la compu" onClose={onClose} footer={<button type="button" className="btn primary" onClick={onClose}>Listo</button>}>
      <p>En Safari, el Hub queda como una app más en el Dock, con su propia ventana:</p>
      <ol style={{ margin: '0 0 12px', paddingLeft: 20, lineHeight: 1.7 }}>
        <li>En la barra de arriba de la pantalla, tocá <b>Archivo</b>.</li>
        <li>Elegí <b>Agregar al Dock…</b> y después <b>Agregar</b>.</li>
        <li>Abrí el Hub desde el Dock e ingresá una vez (con Google, o con tu código si sos del depósito).</li>
      </ol>
      <p className="small muted" style={{ margin: 0 }}>Hace falta macOS Sonoma (14) o más nuevo. En Chrome o Edge aparece un botón para instalarlo directo.</p>
    </Modal>
  );
}
