// NP del proveedor (pedido de Rodrigo del 16/12/2026; npproveedor.ts en el servidor): el número de pedido o de retiro que da
// el proveedor, para que Producción, Logística y Depósito sepan qué pedido ir a buscar. En los productos del pedido:
// «NP proveedor» al lado de «Nuevo boceto» y «Subir bocetos» abre un cuadro con uno general (vale para todos los productos) y uno por producto
// (si un producto viene de otro proveedor). El de un producto le gana al general. Cada producto muestra el suyo.
import { useEffect, useRef, useState } from 'react';
import { http, Icon, useAsync, useToast } from '../lib';
import { Modal } from '../components';

export interface NpPedido { general: string | null; productos: Record<string, string>; puede_cargar: boolean }
// Un producto del pedido: `claves`, las de sus renglones (una prenda con talles tiene una por talle; se guarda en todas).
export interface ProductoNp { key: string; nombre: string; claves: string[]; foto: string | null }

export function useNp(recordId: number) {
  return useAsync(() => http<NpPedido>('GET', `/records/order/${recordId}/np`), [recordId]);
}

// El NP de un producto: el propio (de cualquiera de sus talles) o el general. `propio`: si es el suyo.
export function npDeProducto(np: NpPedido | undefined, claves: string[]): { np: string; propio: boolean } | null {
  if (!np) return null;
  const propio = claves.map((k) => np.productos[k]).find(Boolean);
  if (propio) return { np: propio, propio: true };
  return np.general ? { np: np.general, propio: false } : null;
}

// El botón de la cabecera de Productos. Sin NP, «NP proveedor»; con el general cargado, lo muestra.
export function BotonNp({ np, onAbrir }: { np: NpPedido | undefined; onAbrir: () => void }) {
  if (!np) return null;
  const hay = !!np.general || Object.keys(np.productos).length > 0;
  if (!np.puede_cargar && !hay) return null;
  const texto = np.general ? `NP ${np.general}` : hay ? 'NP por producto' : 'NP proveedor';
  if (!np.puede_cargar) return np.general ? <span className="np-chip" title="NP del proveedor de todo el pedido">{texto}</span> : null;
  return (
    <button type="button" className={`btn sm${hay ? ' np-boton' : ''}`} onClick={onAbrir}
      title={hay ? 'NP del proveedor: cambiarlo, o cargar uno distinto por producto' : 'El número de pedido o de retiro del proveedor: uno para todo el pedido o uno por producto'}>
      <Icon name="receipt" size={14} />{texto}
    </button>
  );
}

// En cada producto: su NP (el propio, o el general en gris). Un clic abre el cuadro en ese producto.
export function ChipNpProducto({ np, claves, onAbrir }: { np: NpPedido | undefined; claves: string[]; onAbrir: () => void }) {
  const x = npDeProducto(np, claves);
  if (!x) return np?.puede_cargar ? (
    <button type="button" className="btn ghost sm" onClick={onAbrir} title="Cargar el número de pedido o retiro del proveedor">
      <Icon name="plus" size={15} />NP proveedor
    </button>
  ) : null;
  if (!np?.puede_cargar) return <span className={`np-chip${x.propio ? '' : ' general'}`} title={x.propio ? 'NP del proveedor de este producto' : 'NP general del pedido'}>NP {x.np}</span>;
  return (
    <button type="button" className={`np-chip${x.propio ? '' : ' general'}`} onClick={onAbrir}
      title={x.propio ? `NP del proveedor de este producto: ${x.np}` : `NP general del pedido: ${x.np}`}>
      NP {x.np}{!x.propio && <span className="np-chip-de"> · general</span>}
    </button>
  );
}

// El cuadro: el general y el de cada producto. `foco`: el producto en el que se abrió (desde su chip).
export function ModalNp({ recordId, np, productos, foco, onClose, onGuardado }: {
  recordId: number; np: NpPedido; productos: ProductoNp[]; foco?: string | null; onClose: () => void; onGuardado: () => void;
}) {
  const toast = useToast();
  const [general, setGeneral] = useState(np.general ?? '');
  const [propios, setPropios] = useState<Record<string, string>>(() =>
    Object.fromEntries(productos.map((p) => [p.key, p.claves.map((k) => np.productos[k]).find(Boolean) ?? ''])));
  // Abierto desde un producto (o con alguno que ya tiene el suyo): se ve la lista por producto.
  const [porProducto, setPorProducto] = useState(!!foco || productos.some((p) => propios[p.key]));
  const [guardando, setGuardando] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (foco) document.getElementById(`np-${foco}`)?.focus(); else ref.current?.focus(); }, [foco]);
  const solo = productos.length <= 1;

  const guardar = async () => {
    setGuardando(true);
    try {
      const body: { general: string | null; productos: Record<string, string | null> } = { general: general.trim() || null, productos: {} };
      for (const p of productos) {
        const v = (propios[p.key] ?? '').trim();
        // Igual al general no hace falta guardarlo aparte: así, si después cambia el general, lo sigue.
        const propio = v && v !== body.general ? v : null;
        for (const k of p.claves) if ((np.productos[k] ?? null) !== propio) body.productos[k] = propio;
      }
      await http('PUT', `/records/order/${recordId}/np`, body);
      toast('NP del proveedor guardado');
      onGuardado();
      onClose();
    } catch (e) { toast((e as Error).message, true); } finally { setGuardando(false); }
  };

  return (
    <Modal title="NP del proveedor" onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>Cancelar</button>
        <button type="button" className="btn primary" onClick={guardar} disabled={guardando}>{guardando ? 'Guardando…' : 'Guardar'}</button></>}>
      <form className="np-form" onSubmit={(e) => { e.preventDefault(); void guardar(); }}>
        <p className="small muted" style={{ margin: 0 }}>El número de pedido o de retiro que da el proveedor. Producción, Logística y Depósito lo ven en
          Producción, en el Cronograma y en «Hoy en el depósito», para saber qué pedido ir a buscar.</p>
        <label className="field">{solo ? 'NP del proveedor' : 'Para todos los productos'}
          <input ref={ref} className="input" value={general} onChange={(e) => setGeneral(e.target.value)} maxLength={40} placeholder="Ej. 45821" inputMode="text" autoComplete="off" />
        </label>
        {!solo && (porProducto ? (
          <div className="np-productos">
            <div className="eyebrow">Por producto</div>
            <div className="small muted">Si un producto viene de otro proveedor, con otro número. Vacío, usa el de todos.</div>
            {productos.map((p) => (
              <label key={p.key} className="np-producto">
                <span className="product-img">{p.foto ? <img src={p.foto} alt="" loading="lazy" /> : <Icon name="order" size={16} />}</span>
                <span className="np-producto-nombre ellipsis" title={p.nombre}>{p.nombre}</span>
                <input id={`np-${p.key}`} className="input sm" value={propios[p.key] ?? ''} maxLength={40} autoComplete="off"
                  placeholder={general.trim() ? `${general.trim()} (el de todos)` : 'Sin NP'} aria-label={`NP de ${p.nombre}`}
                  onChange={(e) => setPropios((x) => ({ ...x, [p.key]: e.target.value }))} />
              </label>
            ))}
          </div>
        ) : <button type="button" className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => setPorProducto(true)}>Cargar uno distinto por producto</button>)}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
