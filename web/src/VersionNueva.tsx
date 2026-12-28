import { useEffect, useRef, useSyncExternalStore } from 'react';
import { actualizar, actualizarDesdeAviso, leerEstado, seguirUnRato, suscribir, vigilar } from './versionNueva';
import './versionNueva.css';

// El aviso de versión nueva y la pantalla que obliga a actualizar (versionNueva.ts decide cuándo; docs/VERSION.md). La usan el Hub en todas
// sus formas (compu, celular, Depósito) y Prioridades.
export function VersionNueva({ archivo, nombre, onNoPudo }: { archivo: string; nombre: string; onNoPudo?: () => void }) {
  const e = useSyncExternalStore(suscribir, leerEstado);
  useEffect(() => vigilar(archivo), [archivo]);
  const noPudo = e.fase === 'no-pudo';
  useEffect(() => { if (noPudo) onNoPudo?.(); }, [noPudo]); // eslint-disable-line react-hooks/exhaustive-deps

  if (e.fase === 'al-dia') return null;
  if (e.fase === 'obligatoria') return <Obligatoria nombre={nombre} sinGuardar={e.sinGuardar} actualizando={e.actualizando} />;
  return (
    <div className="version-aviso" role="status">
      {noPudo ? <span>No se pudo actualizar. Cerrá {nombre} del todo y volvé a abrirlo.</span> : <>
        <span>{e.prorroga ? 'Guardá lo que estabas haciendo.' : 'Hay una versión nueva.'} Se actualiza en {e.faltan} min.</span>
        <button type="button" className="btn" onClick={actualizarDesdeAviso}>Actualizar ahora</button>
      </>}
    </div>
  );
}

// Un <dialog> modal del navegador: queda arriba de todo, también de otra ventana abierta, y nada de atrás se puede tocar ni con el
// teclado. Lo de atrás sigue montado: al volver a guardar está tal cual.
function Obligatoria({ nombre, sinGuardar, actualizando }: { nombre: string; sinGuardar: boolean; actualizando: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const abrir = () => { if (d.isConnected && !d.open) d.showModal(); };
    const no = (ev: Event) => ev.preventDefault();
    // Escape no la cierra, y tampoco llega a la ventana de atrás (la cerraría con lo escrito).
    const tecla = (ev: KeyboardEvent) => { if (!d.open) return; if (ev.key === 'Escape') ev.preventDefault(); if (ev.key !== 'Tab' && ev.key !== 'Enter' && ev.key !== ' ') ev.stopImmediatePropagation(); };
    abrir();
    d.addEventListener('cancel', no);
    d.addEventListener('close', abrir);
    window.addEventListener('keydown', tecla, true);
    return () => {
      d.removeEventListener('cancel', no);
      d.removeEventListener('close', abrir);
      window.removeEventListener('keydown', tecla, true);
      d.close();
    };
  }, []);
  return (
    <dialog ref={ref} className="version-obliga" aria-labelledby="version-titulo" aria-describedby="version-texto">
      <h1 id="version-titulo">Estás usando una versión desactualizada {nombre === 'Prioridades' ? 'de Prioridades' : 'del Hub'}</h1>
      <p id="version-texto">{actualizando ? 'Terminando de guardar lo último…'
        : sinGuardar ? 'Puede que tengas algo sin guardar en esta pantalla. Volvé, guardalo y actualizá: si no, se pierde.'
        : 'Para seguir trabajando, actualizá. Tarda unos segundos y volvés a esta misma pantalla.'}</p>
      <div className="version-botones">
        {sinGuardar && !actualizando ? <>
          <button type="button" className="btn primary" onClick={seguirUnRato}>Volver a guardar</button>
          <button type="button" className="btn" onClick={actualizar}>Actualizar sin guardar</button>
        </> : <button type="button" className="btn primary" disabled={actualizando} onClick={actualizar}>{actualizando ? 'Actualizando…' : 'Actualizar ahora'}</button>}
      </div>
    </dialog>
  );
}
