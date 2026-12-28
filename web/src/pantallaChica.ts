import { useEffect, useState } from 'react';

// Pantallas chicas de escritorio (notebooks de 14 pulgadas o menos, también con Windows al 125 o 150 %). El navegador no sabe
// de pulgadas: se mira el lugar que queda. Angosta: menú y columnas. Baja: alto de barras y filtros. Los estilos, con las
// mismas medidas, están en pantallaChica.css. Los monitores grandes y el celular quedan afuera.
export const ANGOSTA = '(min-width: 861px) and (max-width: 1439px)';
export const BAJA = '(min-width: 861px) and (max-height: 820px)';

export function useMedia(q: string) {
  const [si, setSi] = useState(() => matchMedia(q).matches);
  useEffect(() => {
    const m = matchMedia(q);
    const h = () => setSi(m.matches);
    h();
    m.addEventListener('change', h);
    return () => m.removeEventListener('change', h);
  }, [q]);
  return si;
}

// En una pantalla angosta el menú va compacto (ícono y nombre). Quien lo prefiera entero lo agranda con el botón de arriba y
// queda así en este navegador.
const CLAVE = 'hub:menu-entero';
export function useMenuEntero() {
  const [entero, setEntero] = useState(() => { try { return localStorage.getItem(CLAVE) === '1'; } catch { return false; } });
  const cambiar = () => setEntero((v) => {
    try { if (v) localStorage.removeItem(CLAVE); else localStorage.setItem(CLAVE, '1'); } catch { /* sin memoria */ }
    return !v;
  });
  return { entero, cambiar };
}
