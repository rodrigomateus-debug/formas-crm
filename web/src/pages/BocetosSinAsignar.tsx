import { useMemo, useRef, useState } from 'react';
import { Modal } from '../components';
import { Cargando, fmtDate, http, Icon, useAsync } from '../lib';
import { usePrimeraHoja } from '../miniatura';
import { productosParaElegir, type RenglonPedido } from '../talles';
import { BocetoVisor, useBocetos, type Boceto } from './Bocetos';
import { usePuedeBocetear } from './Boceteador';
import { CargarAdjunto, EVENTO_ARCHIVOS, sePuedeCargar, type AdjuntoRef } from './CargarAdjunto';
import type { BocetosSueltos } from '../../../src/worker/bocetoRegla';

// Lo que abre el iconito de bocetos de Producción (28/12/2026; IconoBoceto en bocetoProduccion.tsx). En verde (`ver`), el boceto
// del producto. En naranja, los del PDV que nadie asignó, para verlos y asignarlos con las ventanas de siempre: el visor si está
// cargado en el pedido, «Cargar en un producto» si se mandó por la conversación. Una ventana por vez, no una adentro de otra.

const esPdf = (x: { mime: string | null; nombre: string }) => x.mime === 'application/pdf' || /\.pdf$/i.test(x.nombre);

function Fila({ url, nombre, mime, detalle, onAsignar }: { url: string; nombre: string; mime: string | null; detalle: string; onAsignar?: () => void }) {
  const ref = useRef<HTMLAnchorElement>(null);
  const pdf = esPdf({ mime, nombre });
  const hoja = usePrimeraHoja(pdf ? url : null, ref);
  const [rota, setRota] = useState(false);
  const src = rota ? null : pdf ? hoja : url;
  return <li>
    <a ref={ref} className="logo-mini" href={url} target="_blank" rel="noreferrer" title={`Ver ${nombre}`} aria-label={`Ver ${nombre}`}>
      {src ? <img src={src} alt="" loading="lazy" onError={() => setRota(true)} /> : <span className="logo-ext">{pdf ? 'PDF' : 'IMG'}</span>}</a>
    <span className="grow" style={{ minWidth: 0 }}><span className="ellipsis" style={{ display: 'block' }} title={nombre}>{nombre}</span><span className="small muted">{detalle}</span></span>
    {onAsignar ? <button type="button" className="btn sm" onClick={onAsignar} aria-label={`Asignar ${nombre} a un producto`}>Asignar</button>
      : <a className="btn sm" href={url} target="_blank" rel="noreferrer">Ver</a>}
  </li>;
}

export default function BocetosSinAsignar({ recordId, ver, sueltos, onCerrar }: { recordId: number; ver?: number | null; sueltos?: BocetosSueltos | null; onCerrar: () => void }) {
  const puede = usePuedeBocetear();
  const bo = useBocetos('order', recordId);
  const ped = useAsync(() => http<{ items: RenglonPedido[]; grupos?: Record<string, { nombre: string }> }>('GET', `/records/order/${recordId}/products`), [recordId]);
  const productos = useMemo(() => productosParaElegir(ped.data?.items ?? [], ped.data?.grupos), [ped.data]);
  const [abierto, setAbierto] = useState<Boceto | null>(null);
  const [cargar, setCargar] = useState<AdjuntoRef | null>(null);
  // Producción se vuelve a leer al cerrar y solo si algo cambió: es la lectura más pesada del Hub.
  const cambio = useRef(false);
  const cerrar = () => { if (cambio.current) window.dispatchEvent(new CustomEvent(EVENTO_ARCHIVOS, { detail: recordId })); onCerrar(); };

  const lista = bo.data?.bocetos ?? [];
  const b = abierto ?? (ver ? lista.find((x) => x.id === ver) : undefined);
  if (b && (ped.data || ped.error)) return <BocetoVisor key={b.id} b={b} esPedido productos={ped.data ? productos : undefined} onClose={cerrar} onCambio={() => { cambio.current = true; }} />;
  if (cargar) return <CargarAdjunto recordId={recordId} adjunto={cargar} onClose={onCerrar} />;   // avisa sola si se cargó

  const delPedido = lista.filter((x) => sueltos?.bocetos.includes(x.id)), charla = sueltos?.conversacion ?? [];
  const error = bo.error ?? (ver && bo.data && !b ? 'Ese boceto ya no está en el pedido. Actualizá la pantalla.' : null);
  return <Modal title={ver ? 'Boceto' : 'Bocetos sin asignar'} onClose={cerrar} footer={<button type="button" className="btn" onClick={cerrar}>Cerrar</button>}>
    {error ? <div className="aviso bad">{error}</div> : ver || !bo.data ? <Cargando /> : <>
      <p className="small muted" style={{ margin: 0 }}>Están en el pedido y todavía no son de ningún producto.</p>
      <ul className="bocetos-sueltos">
        {delPedido.map((x) => <Fila key={x.id} url={`/api/bocetos/${x.id}/archivo`} nombre={x.nombre} mime={x.mime} detalle={`Cargado en el pedido el ${fmtDate(x.created_at)}`} onAsignar={puede ? () => setAbierto(x) : undefined} />)}
        {charla.map((x) => <Fila key={`c${x.id}`} url={`/api/mensaje-adjuntos/${x.id}`} nombre={x.nombre} mime={x.mime} detalle={`En la conversación${x.quien ? `, de ${x.quien}` : ''}, el ${fmtDate(x.at)}`}
          onAsignar={puede && sePuedeCargar(x) ? () => setCargar(x) : undefined} />)}
        {!delPedido.length && !charla.length && <li className="small muted">Ya no queda ninguno sin asignar. Actualizá la pantalla.</li>}
      </ul></>}
  </Modal>;
}
