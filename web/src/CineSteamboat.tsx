import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { fmtMoneyExact, http, useToast } from './lib';
import { victoriaPorMonto } from './victorias';
import type { CierrePendiente } from './cierres';
import { Steamboat } from './Steamboat';
export { Steamboat, precargarSteamboat } from './Steamboat';

const ruta = '/festejos/cierres';
const movimiento = '(prefers-reduced-motion: reduce)';
const terminar = (reserva: string, visto: boolean) => http('POST', ruta + '/terminar', { reserva, visto });

export function PendientesSteamboat({ persona, alReproducir }: { persona: string; alReproducir: (valor: boolean) => void }) {
  const [pendientes, setPendientes] = useState(0);
  const [total, setTotal] = useState(0);
  const [reducir, setReducir] = useState(() => matchMedia(movimiento).matches);
  const [sinImagen, setSinImagen] = useState(false);
  const salir = useCallback(() => setTotal(0), []);
  const devolviendo = useRef<Promise<unknown>>();
  const devolver = useCallback((clave: string) => {
    devolviendo.current = terminar(clave, false).catch(() => { /* La reserva vence sola si se corta la conexión. */ });
  }, []);
  useEffect(() => {
    const media = matchMedia(movimiento);
    const cambio = () => { setReducir(media.matches); salir(); };
    media.addEventListener('change', cambio);
    return () => media.removeEventListener('change', cambio);
  }, [salir]);

  useEffect(() => {
    if (total) {
      alReproducir(true);
      setPendientes(0);
      return () => alReproducir(false);
    }
    let activo = true, consultando = false;
    async function consultar() {
      if (document.hidden || consultando) return;
      consultando = true;
      try {
        await devolviendo.current;
        if (!activo) return;
        const datos = await http<{ pendientes: number }>('GET', ruta);
        if (activo) setPendientes(datos.pendientes);
      } catch { /* Reintentar al volver a la pestaña o en el próximo intervalo. */ }
      finally { consultando = false; }
    }
    void consultar();
    const timer = setInterval(consultar, 45000);
    window.addEventListener('focus', consultar);
    document.addEventListener('visibilitychange', consultar);
    return () => {
      activo = false;
      clearInterval(timer);
      window.removeEventListener('focus', consultar);
      document.removeEventListener('visibilitychange', consultar);
    };
  }, [total, alReproducir]);

  if (total) return createPortal(<Tanda persona={persona} total={total} reducir={reducir} salir={salir} devolver={devolver} />, document.body);
  if (!pendientes) return null;
  const titulo = pendientes === 1 ? 'Ver 1 festejo pendiente' : `Ver ${pendientes} festejos pendientes`;
  return <button type="button" className="sb-pendientes" aria-label={titulo} onClick={() => setTotal(pendientes)}>
    <span className="sb-ventana" aria-hidden="true">
      {!reducir && !sinImagen && <img src="/festejos/steamboat-mickey.webp?v=2" alt="" draggable={false} onError={() => setSinImagen(true)} />}
      <svg viewBox="0 0 20 20" fill="currentColor"><path d="M6 4.5a1 1 0 0 1 1.5-.87l9 5.5a1 1 0 0 1 0 1.74l-9 5.5a1 1 0 0 1-1.5-.87Z" /></svg>
    </span>
    <b aria-hidden="true">{pendientes > 99 ? '99+' : pendientes}</b>
    <span className="sb-pista" aria-hidden="true">{titulo}</span>
  </button>;
}

type Proyeccion = CierrePendiente & { numero: number; avanzar: () => void };

function Tanda({ persona, total, reducir, salir, devolver }: {
  persona: string; total: number; reducir: boolean; salir: () => void; devolver: (clave: string) => void;
}) {
  const toast = useToast();
  const [actual, setActual] = useState<Proyeccion>();
  const [mudo, silenciar] = useState(false);
  useEffect(() => {
    let activa = true;
    let reserva: string | undefined;
    const error = (e: Error) => { if (activa) { toast(e.message, true); salir(); } };
    async function siguiente(numero: number) {
      if (!activa) return;
      const { cierre } = await http<{ cierre: CierrePendiente | null }>('POST', ruta + '/siguiente');
      if (!activa) { if (cierre) devolver(cierre.reserva); return; }
      if (!cierre) { salir(); return; }
      const clave = cierre.reserva;
      reserva = clave;
      async function avanzar() {
        // El clic, el fin de la película y la tecla Enter pueden coincidir.
        if (!activa || reserva !== clave || document.hidden) return;
        reserva = undefined;
        setActual(undefined);
        try {
          await terminar(clave, true).catch(() => terminar(clave, true));
          if (!activa) return;
          if (numero === total) salir();
          else await siguiente(numero + 1);
        } catch (e) { error(e as Error); }
      }
      setActual({ ...cierre, numero, avanzar });
    }
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') salir(); };
    const visibilidad = () => { if (document.hidden) salir(); };
    window.addEventListener('keydown', tecla);
    document.addEventListener('visibilitychange', visibilidad);
    // StrictMode puede desmontar y montar la tanda en el mismo turno. Solo la activa pide una reserva.
    void Promise.resolve().then(() => siguiente(1)).catch(error);
    return () => {
      activa = false;
      window.removeEventListener('keydown', tecla);
      document.removeEventListener('visibilitychange', visibilidad);
      if (reserva) devolver(reserva);
    };
  }, [total, salir, devolver, toast]);

  if (!actual) return null;
  const { monto, moneda, nombre, numero } = actual;
  const importe = monto && monto > 0 ? fmtMoneyExact(monto, moneda) : '';
  const cierre = { nombre, persona, importe, victoria: victoriaPorMonto(monto, moneda) };
  return <Steamboat key={actual.reserva} cierre={cierre} saltear={actual.avanzar}
    tanda={{ numero, total, salir, reducir, mudo, silenciar }} />;
}
