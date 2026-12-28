import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './lib';
import { useFloating } from './Select';

// Menú «⋯» chiquito para las acciones de un renglón (pedido de Rodrigo del 16/12/2026: «Pasar a servicio» en cada producto
// del pedido ocupaba un renglón entero). Es el lugar para las acciones del producto que se vayan sumando. Mismo patrón que
// el menú de las ideas (Chispin.tsx) y el de la tarjeta del Cronograma: el desplegable va al body, alineado por la derecha
// con el botón, y se cierra con Esc o tocando afuera. Sin acciones no muestra nada.
export type AccionMas = { label: string; icon: string; title?: string; danger?: boolean; onClick: () => void };

// `boton`: otro botón en lugar del «⋯» (el «Boceto» de cada producto); `label` es su nombre para el lector de pantalla.
export function MenuMas({ items, principal, boton, label = 'Más acciones', ancho = 200 }: {
  items: AccionMas[]; principal?: string; boton?: { className: string; title: string; contenido: ReactNode }; label?: string; ancho?: number;
}) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const cerrar = (volver = true) => { setOpen(false); if (volver) btn.current?.focus(); };
  const { style } = useFloating(btn, pop, open, () => cerrar(false), 320);
  useEffect(() => {
    if (!open) return;
    const fuera = (e: MouseEvent) => { const t = e.target as Node; if (!btn.current?.contains(t) && !pop.current?.contains(t)) cerrar(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); cerrar(); } };
    document.addEventListener('mousedown', fuera);
    document.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('mousedown', fuera); document.removeEventListener('keydown', esc, true); };
  }, [open]);
  // Al abrir, el foco va a la primera acción (para usarlo con el teclado).
  useEffect(() => { if (open) pop.current?.querySelector<HTMLButtonElement>('button')?.focus(); }, [open]);
  if (!items.length) return null;
  const r = open ? btn.current?.getBoundingClientRect() : undefined;
  const pos = r && 'left' in style ? { ...style, left: Math.max(8, boton ? Math.min(r.left, window.innerWidth - ancho - 8) : r.right - ancho) } : style;
  return (
    <>
      <button ref={btn} type="button" className={boton ? boton.className : principal ? 'btn primary sm' : `menu-mas-btn${open ? ' on' : ''}`}
        aria-label={principal ?? label} title={boton?.title ?? principal ?? label} aria-haspopup="menu" aria-expanded={open}
        onClick={() => (open ? cerrar(false) : setOpen(true))}>
        {boton ? boton.contenido : principal ? <><Icon name="plus" size={16} />{principal}<Icon name="down" size={14} /></> : <Icon name="dots" size={16} />}
      </button>
      {open && createPortal(
        <div ref={pop} className="popover menu-mas-pop" role="menu" aria-label={principal ?? label} style={{ ...pos, width: ancho, minWidth: ancho }}>
          {items.map((it, i) => (
            <button key={`${i}-${it.label}`} type="button" role="menuitem" className={`opt${it.danger ? ' danger-text' : ''}`} title={it.title}
              onClick={() => { cerrar(); it.onClick(); }}><Icon name={it.icon} size={14} />{it.label}</button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}
