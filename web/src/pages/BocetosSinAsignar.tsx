import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Modal } from '../components';
import { Cargando, fmtDate, http, Icon, recordUrl, useAsync } from '../lib';
import { usePrimeraHoja } from '../miniatura';
import { productosParaElegir, type RenglonPedido } from '../talles';
import { BocetoVisor, useBocetos, type Boceto } from './Bocetos';
import { usePuedeBocetear } from './Boceteador';
import { CargarAdjunto, EVENTO_ARCHIVOS, sePuedeCargar, type AdjuntoRef } from './CargarAdjunto';
import type { BocetosSueltos } from '../../../src/worker/bocetoRegla';

// Lo que abre el iconito de bocetos de Producción (28/12/2026; IconoBoceto en bocetoProduccion.tsx). En verde (`ver`), el boceto
// del producto. En naranja, los del PDV que nadie asignó, para verlos y asignarlos con las ventanas de siempre: el visor si está
// cargado en el pedido, «Cargar en un producto» si se mandó por la conversación. Desde la fila del PDV (`delPdv`), también a qué
// productos les falta y los que ya están asignados. Una ventana por vez, no una adentro de otra.

const esPdf = (x: { mime: string | null; nombre: string }) => x.mime === 'application/pdf' || /\.pdf$/i.test(x.nombre);

function Fila({ url, nombre, mime, detalle, onAsignar, onVer }: { url: string; nombre: string; mime: string | null; detalle: string; onAsignar?: () => void; onVer?: () => void }) {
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
      : onVer ? <button type="button" className="btn sm" onClick={onVer} aria-label={`Ver el boceto de ${nombre}`}>Ver</button>
      : <a className="btn sm" href={url} target="_blank" rel="noreferrer">Ver</a>}
  </li>;
}

export default function BocetosSinAsignar({ recordId, ver, sueltos, delPdv, onCerrar }: { recordId: number; ver?: number | null; sueltos?: BocetosSueltos | null; delPdv?: { asignados: Array<{ id: number; producto: string }>; faltan: string[] }; onCerrar: () => void }) {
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
  const hay = delPedido.length + charla.length > 0;
  const asignados = (delPdv?.asignados ?? []).flatMap(({ id, producto }) => { const x = lista.find((y) => y.id === id); return x ? [{ x, producto }] : []; });
  const error = bo.error ?? (ver && bo.data && !b ? 'Ese boceto ya no está en el pedido. Actualizá la pantalla.' : null);
  return <Modal title={ver ? 'Boceto' : delPdv ? 'Bocetos del PDV' : 'Bocetos sin asignar'} onClose={cerrar} footer={<button type="button" className="btn" onClick={cerrar}>Cerrar</button>}>
    {error ? <div className="aviso bad">{error}</div> : ver || !bo.data ? <Cargando /> : <>
      {!!delPdv?.faltan.length && <><h3 className="bocetos-parte">{delPdv.faltan.length === 1 ? 'Le falta a un producto' : `Les falta a ${delPdv.faltan.length} productos`}</h3>
        <p className="small" style={{ margin: '4px 0 0' }}>{delPdv.faltan.join(', ')}. <Link to={recordUrl('order', recordId)}>Cargar en el pedido</Link></p></>}
      {delPdv ? hay && <h3 className="bocetos-parte">Sin asignar</h3> : <p className="small muted" style={{ margin: 0 }}>Están en el pedido y todavía no son de ningún producto.</p>}
      {(hay || !delPdv) && <ul className="bocetos-sueltos">
        {delPedido.map((x) => <Fila key={x.id} url={`/api/bocetos/${x.id}/archivo`} nombre={x.nombre} mime={x.mime} detalle={`Cargado en el pedido el ${fmtDate(x.created_at)}`} onAsignar={puede ? () => setAbierto(x) : undefined} />)}
        {charla.map((x) => <Fila key={`c${x.id}`} url={`/api/mensaje-adjuntos/${x.id}`} nombre={x.nombre} mime={x.mime} detalle={`En la conversación${x.quien ? `, de ${x.quien}` : ''}, el ${fmtDate(x.at)}`}
          onAsignar={puede && sePuedeCargar(x) ? () => setCargar(x) : undefined} />)}
        {!hay && <li className="small muted">Ya no queda ninguno sin asignar. Actualizá la pantalla.</li>}
      </ul>}
      {!!asignados.length && <><h3 className="bocetos-parte">Asignados</h3><ul className="bocetos-sueltos">
        {asignados.map(({ x, producto }) => <Fila key={`${x.id}-${producto}`} url={`/api/bocetos/${x.id}/archivo`} nombre={producto} mime={x.mime} detalle={x.nombre} onVer={() => setAbierto(x)} />)}
      </ul></>}</>}
  </Modal>;
}
