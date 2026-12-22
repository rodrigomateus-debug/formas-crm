import { useCallback, useEffect, useRef, useState } from 'react';
import { BaseOcupada, http } from './api';

const AL_VOLVER = 15_000;

// Solo lecturas, una a la vez por recurso. Los datos viven en esta instancia de la app.
// Los cambios confirmados invalidan una respuesta en vuelo y se agrupan en una actualización.
export function useLectura<T>(ruta: string, activa: boolean, intervalo?: number) {
  const [datos, setDatos] = useState<T | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const estado = useRef({ activa: false, leyendo: false, cambio: false, ultima: 0, desde: 0, fallos: 0, reloj: 0 });

  const pedir = useCallback(async function leer() {
    const s = estado.current;
    window.clearTimeout(s.reloj);
    if (!s.activa || document.hidden || s.leyendo) return;
    if (s.desde > Date.now()) {
      s.reloj = window.setTimeout(leer, s.desde - Date.now());
      return;
    }
    s.leyendo = true;
    s.cambio = false;
    try {
      const nuevos = await http<T>('GET', ruta);
      s.fallos = 0;
      s.desde = 0;
      if (!s.cambio) {
        s.ultima = Date.now();
        setDatos(nuevos);
        setError(null);
      }
    } catch (e) {
      if (e instanceof BaseOcupada) {
        // Retry-After es un mínimo. Espaciar progresivamente los intentos de varios celulares.
        const espera = Math.max(e.espera, Math.min(300_000, 2000 * 2 ** s.fallos++));
        s.desde = Date.now() + espera + Math.random() * 1000;
      } else {
        s.desde = 0;
        setDatos(null);
      }
      setError(e as Error);
    } finally {
      s.leyendo = false;
      if (s.activa && !document.hidden) {
        const espera = s.desde ? s.desde - Date.now() : s.cambio ? 200 : intervalo;
        if (espera != null) s.reloj = window.setTimeout(leer, Math.max(0, espera));
      }
    }
  }, [ruta, intervalo]);

  useEffect(() => {
    const s = estado.current;
    s.activa = activa;
    const volver = () => {
      window.clearTimeout(s.reloj);
      if (!activa || document.hidden || s.leyendo) return;
      const espera = s.cambio || s.desde ? 0 : s.ultima + AL_VOLVER - Date.now();
      if (espera > 0) s.reloj = window.setTimeout(pedir, espera);
      else void pedir();
    };
    volver();
    document.addEventListener('visibilitychange', volver);
    return () => {
      s.activa = false;
      document.removeEventListener('visibilitychange', volver);
      window.clearTimeout(s.reloj);
    };
  }, [activa, pedir]);

  const actualizar = useCallback(() => {
    const s = estado.current;
    s.cambio = true;
    window.clearTimeout(s.reloj);
    if (s.activa && !s.leyendo && !document.hidden) s.reloj = window.setTimeout(pedir, 200);
  }, [pedir]);

  return { datos, error, setDatos, actualizar, pedir };
}

export type Lectura<T> = ReturnType<typeof useLectura<T>>;

export function EstadoLectura<T>({ lectura: { error, datos, pedir } }: { lectura: Lectura<T> }) {
  if (error instanceof BaseOcupada) return (
    <div className={datos ? 'actualizacion' : 'estado'} role="status">
      {datos ? 'Ves la última actualización. Vamos a reintentar en breve.' : 'La base está ocupada. Vamos a reintentar automáticamente.'}
    </div>
  );
  if (error) return (
    <div className="estado" role="alert">
      <span>{error.message}</span>
      <button type="button" className="btn" onClick={pedir}>Probar de nuevo</button>
    </div>
  );
  return datos ? null : <div className="estado">Cargando…</div>;
}
