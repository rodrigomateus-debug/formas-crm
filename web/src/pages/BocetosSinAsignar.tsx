import { useMemo, useRef, useState } from 'react';
import { Modal } from '../components';
import type { DetalleBocetos } from '../bocetoProduccion';
import { Cargando, fmtDate, http, Icon, useAsync, useToast } from '../lib';
import { usePrimeraHoja } from '../miniatura';
import { productosParaElegir, type RenglonPedido } from '../talles';
import { BocetoVisor, BotonArchivos, useBocetos, useSubirBocetos, type Boceto } from './Bocetos';
import { usePuedeBocetear } from './Boceteador';
import { CargarAdjunto, EVENTO_ARCHIVOS, sePuedeCargar, type AdjuntoRef } from './CargarAdjunto';
import { VA_SIN_LOGO, type BocetosSueltos } from '../../../src/worker/bocetoRegla';

// Lo que abre el iconito de bocetos de Producción (28/12/2026; IconoBoceto en bocetoProduccion.tsx). En verde (`ver`), el boceto
// del producto. En naranja, los del PDV que nadie asignó, para verlos y asignarlos con las ventanas de siempre: el visor si está
// cargado en el pedido, «Cargar en un producto» si se mandó por la conversación. En rojo, los productos a los
// que les falta, para subirles el boceto o marcar «Va sin logo» ahí mismo. La fila del PDV junta todo (`detalle`). Una ventana por vez, no una adentro de otra.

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

// Un producto al que le falta: se sube el boceto o se dice que va sin logo, sin salir de Producción.
function Falta({ nombre, ocupado, avance, onSubir, onSinLogo }: { nombre: string; ocupado: boolean; avance: string | null; onSubir?: (f: File[]) => void; onSinLogo?: () => void }) {
  return <li>
    <span className="grow" style={{ minWidth: 0 }}><span className="ellipsis" style={{ display: 'block' }} title={nombre}>{nombre}</span>{avance && <span className="small muted" role="status">{avance}</span>}</span>
    {onSinLogo && <button type="button" className="btn sm" disabled={ocupado} onClick={onSinLogo} title="Se le entrega liso al cliente: no lleva logo ni boceto" aria-label={`${nombre} va sin logo`}>{VA_SIN_LOGO}</button>}
    {onSubir && <BotonArchivos className="btn sm" multiple={false} disabled={ocupado} title="PDF o foto" onArchivos={onSubir}><Icon name="upload" size={14} />Subir boceto</BotonArchivos>}
  </li>;
}

export default function BocetosSinAsignar({ recordId, ver, sueltos, detalle, puede: edita, titulo, onCerrar }: { recordId: number; ver?: number | null; sueltos?: BocetosSueltos | null; detalle?: DetalleBocetos; puede: boolean; titulo: string; onCerrar: () => void }) {
  const puede = usePuedeBocetear();
  const toast = useToast();
  const bo = useBocetos('order', recordId);
  const ped = useAsync(() => http<{ items: RenglonPedido[]; grupos?: Record<string, { nombre: string }> }>('GET', `/records/order/${recordId}/products`), [recordId]);
  const productos = useMemo(() => productosParaElegir(ped.data?.items ?? [], ped.data?.grupos), [ped.data]);
  const [abierto, setAbierto] = useState<Boceto | null>(null);
  const [cargar, setCargar] = useState<AdjuntoRef | null>(null);
  // Lo que se resolvió con la ventana abierta, por producto (sus tareas): «Boceto cargado» o «Va sin logo».
  const [hechos, setHechos] = useState<Record<string, string>>({});
  const [ocupado, setOcupado] = useState<string | null>(null);
  // Producción se vuelve a leer al cerrar y solo si algo cambió: es la lectura más pesada del Hub.
  const cambio = useRef(false);
  const cerrar = () => { if (cambio.current) window.dispatchEvent(new CustomEvent(EVENTO_ARCHIVOS, { detail: recordId })); onCerrar(); };
  const actual = useRef('');
  const sub = useSubirBocetos('order', recordId, null, () => { cambio.current = true; setHechos((h) => ({ ...h, [actual.current]: 'Boceto cargado' })); });

  const lista = bo.data?.bocetos ?? [];
  const b = abierto ?? (ver ? lista.find((x) => x.id === ver) : undefined);
  if (b && (ped.data || ped.error)) return <BocetoVisor key={b.id} b={b} esPedido productos={ped.data ? productos : undefined} onClose={cerrar} onCambio={() => { cambio.current = true; }} />;
  if (cargar) return <CargarAdjunto recordId={recordId} adjunto={cargar} onClose={cambio.current ? cerrar : onCerrar} />;   // avisa sola si se cargó

  type Uno = DetalleBocetos['faltan'][number];
  const clave = (x: Uno) => x.tareas.join(',');
  const subir = (x: Uno, files: File[]) => {
    actual.current = clave(x);
    // Con la clave del producto en el pedido, así se ve también ahí. Una pieza no está en el pedido: va por su nombre.
    void sub.elegir(files, productos.find((q) => q.nombre === x.nombre) ?? { key: x.nombre, nombre: x.nombre });
  };
  const sinLogo = async (x: Uno) => {
    setOcupado(clave(x));
    try {
      const r = await http<{ fallas: Array<{ error: string }> }>('POST', '/produccion/boceto', { tareas: x.tareas, boceto: 'sin_logo' });
      cambio.current = true;
      if (r.fallas.length) toast(r.fallas[0].error, true); else setHechos((h) => ({ ...h, [clave(x)]: VA_SIN_LOGO }));
    } catch (e) { toast((e as Error).message, true); }
    setOcupado(null);
  };

  const delPedido = lista.filter((x) => sueltos?.bocetos.includes(x.id)), charla = sueltos?.conversacion ?? [];
  const hay = delPedido.length + charla.length > 0;
  const { faltan = [], resueltos = [] } = detalle ?? {};
  const asignados = (detalle?.asignados ?? []).flatMap(({ id, producto }) => { const x = lista.find((y) => y.id === id); return x ? [{ x, producto }] : []; });
  const sube = puede && !!bo.data?.configurado && (!!ped.data || !!ped.error);
  const error = bo.error ?? (ver && bo.data && !b ? 'Ese boceto ya no está en el pedido. Actualizá la pantalla.' : null);
  return <Modal title={ver ? 'Boceto' : titulo} onClose={() => { if (!sub.subiendo) cerrar(); }} footer={<button type="button" className="btn" disabled={sub.subiendo} onClick={cerrar}>Cerrar</button>}>
    {error ? <div className="aviso bad">{error}</div> : ver || !bo.data ? <Cargando /> : <>
      {!!sueltos?.total && <><h3 className="bocetos-parte">Sin asignar</h3><ul className="bocetos-sueltos">
        {delPedido.map((x) => <Fila key={x.id} url={`/api/bocetos/${x.id}/archivo`} nombre={x.nombre} mime={x.mime} detalle={`Cargado en el pedido el ${fmtDate(x.created_at)}`} onAsignar={puede ? () => setAbierto(x) : undefined} />)}
        {charla.map((x) => <Fila key={`c${x.id}`} url={`/api/mensaje-adjuntos/${x.id}`} nombre={x.nombre} mime={x.mime} detalle={`En la conversación${x.quien ? `, de ${x.quien}` : ''}, el ${fmtDate(x.at)}`}
          onAsignar={puede && sePuedeCargar(x) ? () => setCargar(x) : undefined} />)}
        {!hay && <li className="small muted">Ya no queda ninguno sin asignar. Actualizá la pantalla.</li>}
      </ul></>}
      {!!faltan.length && <><h3 className="bocetos-parte">{faltan.length === 1 ? 'Le falta a un producto' : `Les falta a ${faltan.length} productos`}</h3>
        <ul className="bocetos-sueltos">{faltan.map((x) => (hechos[clave(x)] ? <li key={clave(x)}><span className="grow ellipsis">{x.nombre}</span><span className="small muted" role="status">{hechos[clave(x)]}</span></li>
          : <Falta key={clave(x)} nombre={x.nombre} ocupado={sub.subiendo || !!ocupado}
            avance={sub.progreso && actual.current === clave(x) ? (sub.progreso.fase === 'guardando' ? 'Guardando…' : `Subiendo… ${Math.round(sub.progreso.pct * 100)} %`) : null}
            onSubir={sube ? (f) => subir(x, f) : undefined} onSinLogo={edita ? () => void sinLogo(x) : undefined} />))}</ul></>}
      {!!asignados.length && <><h3 className="bocetos-parte">Asignados</h3><ul className="bocetos-sueltos">
        {asignados.map(({ x, producto }) => <Fila key={`${x.id}-${producto}`} url={`/api/bocetos/${x.id}/archivo`} nombre={producto} mime={x.mime} detalle={x.nombre} onVer={() => setAbierto(x)} />)}
      </ul></>}
      {!!resueltos.length && <><h3 className="bocetos-parte">No les falta</h3><ul className="bocetos-sueltos">
        {resueltos.map((x, i) => <li key={i}><span className="grow ellipsis">{x.producto}</span><span className="small muted">{x.motivo}</span></li>)}
      </ul></>}</>}
    {sub.cuadro}
  </Modal>;
}
