import { useEffect, useState, type RefObject } from 'react';
import { cabecerasVerComo } from './lib';

// La primera hoja de un PDF, chiquita (pdf.js se carga solo cuando hace falta). Se baja recién cuando está por verse, y una sola
// vez aunque el mismo archivo esté en varios productos. Sin miniatura devuelve null y se muestra el formato.
const hojas = new Map<string, Promise<string | null>>();
const listas = new Map<string, string>();

async function dibujar(url: string): Promise<string | null> {
  try {
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
    const res = await fetch(url, { credentials: 'same-origin', headers: cabecerasVerComo() });
    if (!res.ok) return null;
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await res.arrayBuffer()) }).promise;
    const page = await doc.getPage(1);
    const uno = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: 200 / Math.max(uno.width, uno.height) });
    const canvas = document.createElement('canvas');
    canvas.width = vp.width; canvas.height = vp.height;
    await page.render({ canvasContext: canvas.getContext('2d')!, viewport: vp }).promise;
    await doc.destroy();
    return canvas.toDataURL('image/png');
  } catch { return null; }
}

export function usePrimeraHoja(url: string | null, ref: RefObject<HTMLElement | null>): string | null {
  const [hoja, setHoja] = useState<{ url: string; src: string | null } | null>(null);
  useEffect(() => {
    if (!url || listas.has(url)) return;
    let vivo = true;
    const pedir = async () => {
      let p = hojas.get(url);
      if (!p) { p = dibujar(url); hojas.set(url, p); }
      const src = await p;
      if (src) listas.set(url, src); else hojas.delete(url);
      if (vivo) setHoja({ url, src });
    };
    const el = ref.current;
    if (!el) { void pedir(); return () => { vivo = false; }; }
    const ojo = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { ojo.disconnect(); void pedir(); } }, { rootMargin: '150px' });
    ojo.observe(el);
    return () => { vivo = false; ojo.disconnect(); };
  }, [url, ref]);
  if (!url) return null;
  return listas.get(url) ?? (hoja?.url === url ? hoja.src : null);
}

// Bajar un archivo desde una opción de menú.
export function bajarArchivo(url: string, nombre: string) {
  const a = document.createElement('a');
  a.href = url; a.download = nombre;
  document.body.appendChild(a); a.click(); a.remove();
}
