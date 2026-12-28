import { useEffect, useRef, useState } from 'react';
import { Cargando, fmtDate, http, Icon, useAsync, useToast } from '../lib';
import { EditarEnLinea } from '../components';
import { MenuMas } from '../MenuMas';
import { useSoltarArchivos } from '../adjuntosEncargo';
import { Visor } from './Conversacion';

// La orden de compra que manda el cliente (28/12/2026; src/worker/ocCliente.ts): el recuadro de la ficha del pedido
// (OcClienteCard), el renglón de la vista previa (OcClienteFila) y, desde la conversación, «Es la orden de compra»
// (Conversacion.tsx). No es la OC a proveedores de cada producto (ocProducto.tsx): por eso dice siempre «del cliente».

export interface OcCliente { id: number; numero: string | null; nombre: string; mime: string; size: number; se_ve: boolean; url: string; adjunto_id: number | null; user_id: number | null; quien: string | null; at: string }
interface Respuesta { ocs: OcCliente[]; puede_cargar: boolean }

const ACEPTA = 'application/pdf,image/*,.doc,.docx,.xls,.xlsx,.odt,.ods';

// Cambió la orden de compra de un pedido: la vuelven a leer el recuadro, la vista previa y la conversación que estén abiertos.
const EVENTO = 'crm:oc-cliente';
export const avisarOc = (recordId: number) => window.dispatchEvent(new CustomEvent(EVENTO, { detail: recordId }));
export function useCambioOc(recordId: number, f: () => void) {
  useEffect(() => {
    const h = (e: Event) => { if ((e as CustomEvent<number>).detail === recordId) f(); };
    window.addEventListener(EVENTO, h);
    return () => window.removeEventListener(EVENTO, h);
  });
}

const titulo = (o: OcCliente) => (o.numero ? `N° ${o.numero}` : o.nombre);

// Lo común del recuadro y del renglón: leerlas, cargarlas, cambiarles el número y quitarlas.
function useOcCliente(recordId: number) {
  const toast = useToast();
  const res = useAsync(() => http<Respuesta>('GET', `/records/order/${recordId}/oc-cliente`), [recordId]);
  useCambioOc(recordId, res.reload);
  const [subiendo, setSubiendo] = useState(false);
  const [viendo, setViendo] = useState<number | null>(null);
  const [numerando, setNumerando] = useState<number | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const reemplaza = useRef<number | null>(null);
  const ocs = res.data?.ocs ?? [];
  const elegir = (id: number | null = null) => { reemplaza.current = id; input.current?.click(); };
  const subir = async (archivos: File[], id: number | null = null) => {
    if (!archivos.length || subiendo) return;
    setSubiendo(true);
    try {
      for (const f of id ? archivos.slice(0, 1) : archivos) {
        const fd = new FormData();
        fd.append('archivo', f, f.name || 'orden de compra');
        if (id) fd.append('reemplaza', String(id));
        await http('POST', `/records/order/${recordId}/oc-cliente`, fd);
      }
      toast(id ? 'Orden de compra reemplazada' : 'Orden de compra cargada');
    } catch (e) { toast((e as Error).message, true); }
    setSubiendo(false);
    avisarOc(recordId);
  };
  const numerar = async (o: OcCliente, numero: string) => {
    try { await http('PATCH', `/oc-cliente/${o.id}`, { numero: numero.trim() || null }); setNumerando(null); avisarOc(recordId); } catch (e) { toast((e as Error).message, true); }
  };
  const quitar = async (o: OcCliente) => {
    if (!confirm(`¿Quitar la orden de compra ${titulo(o)} de este pedido?`)) return;
    try { await http('DELETE', `/oc-cliente/${o.id}`); toast('Orden de compra quitada'); avisarOc(recordId); } catch (e) { toast((e as Error).message, true); }
  };
  const abrir = (o: OcCliente) => { if (o.se_ve) setViendo(o.id); else window.location.assign(`${o.url}?descargar=1`); };
  const menu = (o: OcCliente) => (
    <MenuMas label={`Acciones de la orden de compra ${titulo(o)}`} items={[
      ...(res.data?.puede_cargar ? [
        { label: o.numero ? 'Cambiar el número' : 'Poner el número', icon: 'edit', onClick: () => setNumerando(o.id) },
        { label: 'Reemplazar', icon: 'upload', title: 'Subir otra en lugar de esta', onClick: () => elegir(o.id) },
      ] : []),
      { label: 'Descargar', icon: 'download', onClick: () => window.location.assign(`${o.url}?descargar=1`) },
      ...(res.data?.puede_cargar ? [{ label: 'Quitar', icon: 'trash', danger: true, onClick: () => { void quitar(o); } }] : []),
    ]} />
  );
  const extras = <>
    <input ref={input} type="file" hidden multiple accept={ACEPTA} onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; void subir(f, reemplaza.current); }} />
    {viendo != null && <Visor inicio={viendo} onClose={() => setViendo(null)}
      imagenes={ocs.filter((o) => o.se_ve).map((o) => ({ ...o, ancho: null, alto: null, autor: 'Orden de compra del cliente' }))} />}
  </>;
  return { res, ocs, puede: !!res.data?.puede_cargar, subiendo, subir, elegir, abrir, menu, numerando, numerar, dejarNumero: () => setNumerando(null), extras };
}

function Numero({ o, onGuardar, onCancelar }: { o: OcCliente; onGuardar: (n: string) => void; onCancelar: () => void }) {
  const [v, setV] = useState(o.numero ?? '');
  return (
    <EditarEnLinea sucio={v !== (o.numero ?? '')} onGuardar={() => onGuardar(v)} onCancelar={onCancelar}>
      <input className="input sm" autoFocus value={v} maxLength={40} placeholder="Ej. 4500123" aria-label="Número de la orden de compra" onChange={(e) => setV(e.target.value)} />
    </EditarEnLinea>
  );
}

// El recuadro de la ficha del pedido, al lado de Pago y Razón social.
export function OcClienteCard({ recordId }: { recordId: number }) {
  const x = useOcCliente(recordId);
  const soltar = useSoltarArchivos(x.puede ? (f) => { void x.subir(f); } : null);
  const conMouse = !window.matchMedia('(hover: none)').matches;
  return (
    // tabIndex: con un clic en el recuadro alcanza para pegar el archivo con Ctrl+V.
    <div className={`panel assoc-card soltar oc-cliente${soltar.encima ? ' soltar-encima' : ''}`} tabIndex={x.puede ? -1 : undefined} {...soltar.props}>
      <div className="panel-head"><h3>Orden de compra del cliente</h3>
        {x.puede && <button type="button" className="btn sm" disabled={x.subiendo} onClick={() => x.elegir()}>
          <Icon name="clip" size={14} />{x.subiendo ? 'Subiendo…' : x.ocs.length ? 'Agregar' : 'Adjuntar'}</button>}
      </div>
      {x.ocs.map((o) => (
        <div key={o.id} className="assoc-item oc-cliente-item">
          <div className="grow" style={{ minWidth: 0 }}>
            {x.numerando === o.id ? <Numero o={o} onGuardar={(n) => { void x.numerar(o, n); }} onCancelar={x.dejarNumero} />
              : <button type="button" className="link-btn ellipsis oc-cliente-ver" title={`${o.se_ve ? 'Ver' : 'Descargar'} ${o.nombre}`} onClick={() => x.abrir(o)}>{titulo(o)}</button>}
            {o.numero && <div className="small muted ellipsis" title={o.nombre}>{o.nombre}</div>}
            <div className="small muted">{[o.quien, fmtDate(o.at)].filter(Boolean).join(' · ')}</div>
          </div>
          {x.menu(o)}
        </div>
      ))}
      {!x.ocs.length && <div className="panel-body muted small">{x.res.loading && !x.res.data ? <Cargando chico /> : x.res.error ? x.res.error
        : x.puede && conMouse ? 'Todavía no hay ninguna. Arrastrala acá, o hacé clic y pegala con Ctrl+V.' : 'Todavía no hay ninguna.'}</div>}
      {soltar.encima && <div className="soltar-aviso">Soltá la orden de compra acá</div>}
      {x.extras}
    </div>
  );
}

// El renglón de la vista previa del pedido, entre sus datos.
export function OcClienteFila({ recordId }: { recordId: number }) {
  const x = useOcCliente(recordId);
  if (!x.res.data) return <span className="muted">{x.res.error ? 'No se pudo leer' : '…'}</span>;
  return (
    <div className="oc-cliente-fila">
      {x.ocs.map((o) => (
        <div key={o.id} className="oc-cliente-dato">
          {x.numerando === o.id ? <Numero o={o} onGuardar={(n) => { void x.numerar(o, n); }} onCancelar={x.dejarNumero} />
            : <button type="button" className="link-btn ellipsis oc-cliente-ver" title={`${o.se_ve ? 'Ver' : 'Descargar'} ${o.nombre} · ${[o.quien, fmtDate(o.at)].filter(Boolean).join(' · ')}`} onClick={() => x.abrir(o)}>{titulo(o)}</button>}
          {x.menu(o)}
        </div>
      ))}
      {!x.ocs.length && (x.puede ? <button type="button" className="link-btn oc-cliente-ver" disabled={x.subiendo} onClick={() => x.elegir()}>
        <Icon name="clip" size={13} />{x.subiendo ? 'Subiendo…' : 'Adjuntar'}</button> : <span className="muted">Sin cargar</span>)}
      {x.extras}
    </div>
  );
}
