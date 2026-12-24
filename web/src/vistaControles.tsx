import { useEffect, useRef, useState } from 'react';
import { Icon } from './lib';

// Los controles de la fila de vista (.toolbar.vista), iguales en todos los módulos (pedido de Rodrigo del 20/11/2026): el
// mismo botón para colapsar (productos, columnas vacías) y el mismo selector de columnas. El orden en la fila es siempre:
// Agrupar por · Ordenar · Colapsar productos · Colapsar vacías · Tarjeta · Columnas (y a la derecha, los totales).

// Expandir o colapsar todo: UN solo botón para todas las vistas (pedido del 24/12/2026). Dice siempre lo que va a
// hacer: «Colapsar productos» cuando están abiertos y «Expandir productos» cuando están cerrados; por eso el texto lo arma
// este componente y no cada pantalla. No se pinta como un filtro prendido: el texto y la flecha ya dicen cómo está.
export const verboColapsar = (abierto: boolean) => (abierto ? 'Colapsar' : 'Expandir');
export function BotonColapsar({ abierto, onChange, que, title, icon }: {
  abierto: boolean; onChange?: (abrir: boolean) => void; que: string; title?: string; icon?: string;
}) {
  if (!onChange) return null;
  return (
    <button type="button" className="btn qf-btn" aria-expanded={abierto} onClick={() => onChange(!abierto)} title={title}>
      {icon ? <Icon name={icon} size={14} /> : <span className={`flecha${abierto ? '' : ' cerrada'}`}><Icon name="down" size={14} /></span>}{verboColapsar(abierto)} {que}
    </button>
  );
}
// Con unos abiertos y otros cerrados, el criterio es uno solo: si queda alguno abierto, el botón colapsa todos; recién con
// todos cerrados dice «Expandir». Si no hay nada para abrir (o todavía carga), vale lo elegido (`porDefecto`).
export function hayAbiertos<T>(items: T[], abierto: (x: T) => boolean, porDefecto: boolean) {
  return items.length ? items.some(abierto) : porDefecto;
}

// Agregar o sacar columnas de una tabla: las que no se pueden sacar (`fijas`) no se listan. El menú se abre hacia la
// derecha del botón (el botón está a la izquierda de la fila de vista).
export function ElegirColumnas({ columnas, ocultas, onChange, fijas = [] }: {
  columnas: Array<[string, string]>; ocultas: string[]; onChange: (ocultas: string[]) => void; fijas?: string[];
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, [open]);
  const elegibles = columnas.filter(([k]) => !fijas.includes(k));
  const n = elegibles.filter(([k]) => !ocultas.includes(k)).length;
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button type="button" className={`btn qf-btn${ocultas.length ? ' on' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open} title="Agregar o sacar columnas de la tabla">
        <Icon name="columns" size={14} />Columnas{ocultas.length ? ` (${n}/${elegibles.length})` : ''}
      </button>
      {open && (
        <div className="popover" style={{ left: 0, top: 36, minWidth: 230, maxHeight: 360, overflow: 'auto' }}>
          <div className="grp">Columnas</div>
          {elegibles.map(([k, l]) => (
            <label key={k} className="opt small">
              <input type="checkbox" checked={!ocultas.includes(k)} onChange={() => onChange(ocultas.includes(k) ? ocultas.filter((x) => x !== k) : [...ocultas, k])} />{l}
            </label>
          ))}
          {ocultas.length > 0 && <button type="button" className="btn sm ghost" style={{ margin: '4px 8px' }} onClick={() => onChange([])}>Mostrar todas</button>}
        </div>
      )}
    </div>
  );
}
