import { useEffect } from 'react';

// Los enlaces internos de React Router no disparan beforeunload.
export function useSalidaMarketing(pendiente: boolean) {
  useEffect(() => {
    if (!pendiente) return;
    const salir = (e: BeforeUnloadEvent) => e.preventDefault();
    const seguirEnlace = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      const a = e.target instanceof Element ? e.target.closest('a[href]') : null;
      if (!(a instanceof HTMLAnchorElement) || a.target || a.download || a.origin !== location.origin) return;
      if (!confirm('Hay cambios sin guardar. ¿Salir y descartarlos?')) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('beforeunload', salir);
    document.addEventListener('click', seguirEnlace, true);
    return () => {
      window.removeEventListener('beforeunload', salir);
      document.removeEventListener('click', seguirEnlace, true);
    };
  }, [pendiente]);
}
