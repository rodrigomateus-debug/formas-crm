import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './lib';
import { OcLinks, type OcRef } from './components';
import { useFloating } from './Select';

// La OC de un producto en Producción (Ro, 24/12/2026; ocManual.ts en el servidor). La que ata Finnegans por el código sale
// como siempre y no se edita. Un producto sin OC, si el pedido tiene alguna que no es de ningún producto (`libres`), lleva
// un desplegable para vincularla a mano: se pueden elegir varias (la mercadería y el logo). Lo elegido a mano se cambia o se
// saca con la misma flechita. Sin nada para elegir, el «—» de siempre.
export type CambioOc = { oc: string; accion: 'vincular' | 'sacar' };
export function OcCelda({ ocs = [], libres = [], editable, onChange, nombre, compacta }: {
  ocs?: OcRef[]; libres?: OcRef[]; editable: boolean; onChange: (c: CambioOc) => Promise<void> | void; nombre: string; compacta?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [guardando, setGuardando] = useState<string | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const cerrar = (volver = false) => { setOpen(false); if (volver) btn.current?.focus(); };
  const { style } = useFloating(btn, pop, open, () => cerrar(), 320);
  const manuales = ocs.filter((o) => o.manual);
  // Con una OC de Finnegans no se suman otras; si había una a mano de antes, se puede sacar.
  const ofrecidas = ocs.length > manuales.length ? [] : libres;
  const opciones = [...manuales, ...ofrecidas].sort((a, b) => a.numero.localeCompare(b.numero, 'es', { numeric: true }));
  const elige = editable && opciones.length > 0;
  useEffect(() => {
    if (!open) return;
    const fuera = (e: MouseEvent) => { const t = e.target as Node; if (!btn.current?.contains(t) && !pop.current?.contains(t)) cerrar(); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); cerrar(true); } };
    document.addEventListener('mousedown', fuera);
    document.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('mousedown', fuera); document.removeEventListener('keydown', esc, true); };
  }, [open]);
  useEffect(() => { if (open) pop.current?.querySelector<HTMLInputElement>('input')?.focus(); }, [open]);
  useEffect(() => { if (!elige) setOpen(false); }, [elige]);
  if (!elige) return <OcLinks ocs={ocs} vacio={compacta ? null : <span className="muted">—</span>} />;
  const cambiar = async (o: OcRef) => {
    setGuardando(o.ie);
    try { await onChange({ oc: o.ie, accion: o.manual ? 'sacar' : 'vincular' }); } finally { setGuardando(null); }
  };
  const label = `Orden de compra de ${nombre}`;
  return (
    <span className="oc-celda" onClick={(e) => e.stopPropagation()}>
      <OcLinks ocs={ocs} />
      <button ref={btn} type="button" className={`oc-elegir${ocs.length ? ' chica' : ''}${open ? ' on' : ''}`} aria-haspopup="dialog" aria-expanded={open} aria-label={label}
        title={ocs.length ? 'Cambiar la OC elegida a mano' : 'Elegir una OC del pedido que no tiene producto'} onClick={() => (open ? cerrar() : setOpen(true))}>
        {!ocs.length && 'Elegir OC'}<Icon name="down" size={13} />
      </button>
      {open && createPortal(
        <div ref={pop} className="popover oc-elegir-pop" role="dialog" aria-label={label} style={style} onClick={(e) => e.stopPropagation()}>
          <div className="grp">OC del pedido sin producto</div>
          {opciones.map((o) => (
            <label key={o.ie} className="opt small">
              <input type="checkbox" checked={!!o.manual} disabled={guardando != null} onChange={() => cambiar(o)} />
              <b>{o.numero}</b>{o.proveedor && <span className="muted ellipsis" title={o.proveedor}>{o.proveedor}</span>}
            </label>
          ))}
        </div>, document.body)}
    </span>
  );
}
