import { useEffect, useMemo, useState } from 'react';
import { Cargando } from '../lib';
import { http, useAsync, useToast, Icon, cabecerasVerComo } from '../lib';
import { Modal } from '../components';
import { ChipSinLogo } from '../bocetoProduccion';
import { Select } from '../Select';
import { bocetosPorProducto, estadoArchivo, ultimoBoceto } from '../../../src/worker/bocetoRegla';
import { subir as subirBoceto, useBocetos, type BocetosRes } from './Bocetos';
import { subirLogo, useLogos, nombreLogo, type LogosRes } from './Logos';
import { productosParaElegir, type RenglonPedido } from '../talles';

// Cargar en un producto un archivo de la conversación del pedido (pedido de Rodrigo del 19/11/2026): al equipo le resulta
// más fácil mandar el boceto o el logo por el chat del PDV que ir al producto y subirlo ahí. Desde el archivo ya mandado,
// «Cargar en un producto» lo sube como boceto (PDF o imagen) o como logo original (AI, EPS, CDR, SVG, PDF, PNG…) del producto
// elegido, igual que si se subiera desde el producto: el boceto queda aprobado y el logo queda guardado en la empresa y
// elegido para ese producto. El archivo sigue en la conversación.

// `origen` y `drive_id`: los de un logo o boceto de antes (UsadosAntes.tsx), que ya están en Drive y no se suben de nuevo.
export interface AdjuntoRef { id: number; nombre: string; mime: string; origen?: string | null; drive_id?: string | null }
const logoDeAntes = (a: AdjuntoRef) => Number(a.origen?.match(/^logo:(\d+)$/)?.[1]) || null;
type Como = 'boceto' | 'logo';

const esBoceto = (a: AdjuntoRef) => a.mime === 'application/pdf' || a.mime.startsWith('image/') || /\.pdf$/i.test(a.nombre);
const esLogo = (a: AdjuntoRef) => /\.(ai|eps|cdr|svg|pdf|psd|png|jpe?g|webp|tiff?)$/i.test(a.nombre) || /^(application\/pdf|image\/)/.test(a.mime);
export const sePuedeCargar = (a: AdjuntoRef) => esBoceto(a) || esLogo(a);

// Avisa a la tarjeta de productos del pedido que se cargó algo (vuelve a pedir bocetos y logos).
export const EVENTO_ARCHIVOS = 'crm:archivos-producto';
export function useCambioArchivos(recordId: number, f: () => void) {
  useEffect(() => {
    const h = (e: Event) => { if ((e as CustomEvent<number>).detail === recordId) f(); };
    window.addEventListener(EVENTO_ARCHIVOS, h);
    return () => window.removeEventListener(EVENTO_ARCHIVOS, h);
  });
}

interface Producto { key: string; nombre: string; claves: string[]; foto: string | null; sin_logo?: boolean }

// Si el producto ya tiene logo y boceto (pedido de Rodrigo del 07/12/2026: ver en la lista cuál falta). Logo: el elegido para
// el producto o, si no se eligió, el que se sugiere de la empresa (no se aplica solo; Ro, 21/12/2026).
// Boceto: el estado del último cargado (arranca aprobado; «para aprobar» si Producción vio que está mal).
export function estadoArchivos(p: Producto, productos: Producto[], bocetos: BocetosRes | null | undefined, logos: LogosRes | null | undefined) {
  // Va sin logo (sinLogo.ts): no le falta nada. Cargarle un logo o un boceto le saca la marca.
  if (p.sin_logo) return { boceto: 'aprobado' as const, bocetos: 0, logo: 'elegido' as const, logoNombre: null, liso: true };
  const bs = bocetosPorProducto(bocetos?.bocetos ?? [], productos)[productos.indexOf(p)] ?? [];
  const boceto = !bs.length ? 'falta' as const : estadoArchivo(ultimoBoceto(bs)!);
  const idElegido = logos?.elegidos.find((e) => p.claves.includes(e.producto))?.logo_id;
  const elegido = idElegido ? logos?.logos.find((l) => l.id === idElegido) ?? null : null;
  const sugerido = logos ? logos.logos.find((l) => l.principal) ?? logos.logos[0] ?? null : null;
  const logo = elegido ?? sugerido;
  return { boceto, bocetos: bs.length, logo: elegido ? 'elegido' as const : logo ? 'sugerido' as const : 'falta' as const, logoNombre: logo ? nombreLogo(logo) : null, liso: false };
}

function Estados({ e, cargando }: { e: ReturnType<typeof estadoArchivos> | null; cargando: boolean }) {
  if (!e) return <span className="small muted">{cargando ? 'Viendo logo y boceto…' : ''}</span>;
  if (e.liso) return <span className="prod-archivos small"><ChipSinLogo /></span>;
  return (
    <span className="prod-archivos small">
      {e.logo === 'falta' ? <span className="falta" title="Ni este producto ni la empresa tienen logo cargado">Falta logo</span>
        : <span className={e.logo === 'elegido' ? 'ok' : 'falta'} title={e.logo === 'elegido' ? `Logo elegido: ${e.logoNombre}` : `No se eligió uno para este producto. Sugerido de la empresa: ${e.logoNombre}`}>
          {e.logo === 'elegido' ? <>Logo <Icon name="check" size={12} /></> : 'Falta elegir logo'}</span>}
      {e.boceto === 'falta' ? <span className="falta">Falta boceto</span>
        : e.boceto === 'aprobado' ? <span className="ok" title={`${e.bocetos} ${e.bocetos === 1 ? 'boceto' : 'bocetos'}, el último aprobado`}>Boceto <Icon name="check" size={12} /></span>
          : <span title={`${e.bocetos} ${e.bocetos === 1 ? 'boceto' : 'bocetos'}: el último está ${e.boceto === 'esperando_cliente' ? 'esperando que lo apruebe el cliente' : 'para aprobar'}`}><span className="boceto-pend" aria-hidden />{e.boceto === 'esperando_cliente' ? 'Boceto esperando al cliente' : 'Boceto para aprobar'}</span>}
    </span>
  );
}

export function CargarAdjunto({ recordId, adjunto, onClose }: { recordId: number; adjunto: AdjuntoRef; onClose: () => void }) {
  const toast = useToast();
  const res = useAsync(() => http<{ items: RenglonPedido[]; grupos?: Record<string, { nombre: string }> }>('GET', `/records/order/${recordId}/products`), [recordId]);
  // Cada producto una vez: una prenda en varios talles es un producto (talles.ts). Los servicios (envío, setup…) no llevan
  // boceto ni logo.
  const productos: Producto[] = useMemo(() => productosParaElegir(res.data?.items ?? [], res.data?.grupos), [res.data]);
  // Lo que ya tiene cada producto, con las mismas rutas (y permisos) que la tarjeta de productos del pedido.
  const bo = useBocetos('order', recordId);
  const lg = useLogos('order', recordId);
  const listos = !!bo.data && !!lg.data;
  const [como, setComo] = useState<Como>(!logoDeAntes(adjunto) && esBoceto(adjunto) && !/\.(ai|eps|cdr|svg)$/i.test(adjunto.nombre) ? 'boceto' : 'logo');
  const [producto, setProducto] = useState('');
  const [tipo, setTipo] = useState<'tecnico' | 'referencia'>(adjunto.mime.startsWith('image/') ? 'referencia' : 'tecnico');
  const [cargando, setCargando] = useState(false);
  // Con un solo producto, ese.
  useEffect(() => { if (!producto && productos.length === 1) setProducto(productos[0].key); }, [productos.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const cargar = async () => {
    const p = productos.find((x) => x.key === producto);
    if (!p) { toast('Elegí el producto.', true); return; }
    setCargando(true);
    try {
      const avisar = () => {
        window.dispatchEvent(new CustomEvent(EVENTO_ARCHIVOS, { detail: recordId }));
        toast(como === 'boceto' ? `Boceto cargado en ${p.nombre}` : `Logo cargado en ${p.nombre} (y guardado en la empresa)`);
        onClose();
      };
      // Uno de antes: se usa el mismo archivo de Drive.
      const logoId = logoDeAntes(adjunto);
      if (como === 'logo' && logoId && lg.data?.logos.some((l) => l.id === logoId)) {
        await http('PUT', `/records/order/${recordId}/logos/producto`, { producto: p.key, producto_nombre: p.nombre, logo_id: logoId });
        avisar(); return;
      }
      if (como === 'boceto' && adjunto.drive_id) {
        await http('POST', `/records/order/${recordId}/bocetos/desde-adjunto`, { adjunto_id: adjunto.id, producto: p.key, producto_nombre: p.nombre, tipo });
        avisar(); return;
      }
      const r = await fetch(`/api/mensaje-adjuntos/${adjunto.id}?descargar=1`, { credentials: 'same-origin', headers: cabecerasVerComo() });
      if (!r.ok) throw new Error('No se pudo leer el archivo de la conversación.');
      const file = new File([await r.blob()], adjunto.nombre, { type: adjunto.mime });
      if (como === 'boceto') await subirBoceto('order', recordId, { file, producto: p.key, productoNombre: p.nombre, tipo }, () => undefined);
      else await subirLogo('order', recordId, file, { producto: p.key, productoNombre: p.nombre });
      avisar();
    } catch (e) { toast((e as Error).message, true); setCargando(false); }
  };

  return (
    <Modal title="Cargar en un producto" onClose={() => !cargando && onClose()} footer={<>
      <button className="btn" disabled={cargando} onClick={onClose}>Cancelar</button>
      <button className="btn primary" disabled={cargando || !producto} onClick={cargar}>{cargando ? 'Cargando…' : 'Cargar'}</button>
    </>}>
      <div className="ellipsis small" title={adjunto.nombre}><Icon name="clip" size={14} /> {adjunto.nombre}</div>
      <div className="field">Como
        <div className="row" style={{ gap: 8 }}>
          <button type="button" className={`chip${como === 'boceto' ? ' on' : ''}`} aria-pressed={como === 'boceto'} disabled={!esBoceto(adjunto) || cargando}
            title={esBoceto(adjunto) ? 'Boceto de producción del producto' : 'Los bocetos son PDF o imágenes'} onClick={() => setComo('boceto')}>Boceto</button>
          <button type="button" className={`chip${como === 'logo' ? ' on' : ''}`} aria-pressed={como === 'logo'} disabled={!esLogo(adjunto) || cargando}
            title="El logo original del cliente: queda en la empresa y elegido para este producto" onClick={() => setComo('logo')}>Logo</button>
        </div>
      </div>
      <div className="field">Producto
        {res.loading && !res.data ? <span className="muted small"><Cargando chico texto="Cargando los productos…" /></span>
          : productos.length ? (
            <div className="elegir-producto" role="radiogroup" aria-label="Producto">
              {productos.map((x) => {
                const sel = x.key === producto;
                return (
                  <button key={x.key} type="button" role="radio" aria-checked={sel} className={`elegir-producto-op${sel ? ' sel' : ''}`} disabled={cargando}
                    onClick={() => setProducto(x.key)}>
                    {x.foto
                      ? <span className="product-img"><img src={x.foto} alt="" loading="lazy" onError={(e) => { (e.currentTarget.parentElement as HTMLElement).classList.add('broken'); }} /></span>
                      : <span className="product-img none" aria-hidden><Icon name="order" size={18} /></span>}
                    <span className="grow" style={{ minWidth: 0 }}>
                      <span className="product-name ellipsis" title={x.nombre}>{x.nombre}</span>
                      <Estados e={listos ? estadoArchivos(x, productos, bo.data, lg.data) : null} cargando={bo.loading || lg.loading} />
                    </span>
                  </button>
                );
              })}
            </div>
          )
          : <span className="muted small">El pedido todavía no tiene productos.</span>}
      </div>
      {como === 'boceto' && <label className="field">Tipo
        <Select className="input" value={tipo} onChange={(e) => setTipo(e.target.value as 'tecnico' | 'referencia')} aria-label="Tipo de boceto" disabled={cargando}>
          <option value="tecnico">Técnico (final, con medidas)</option>
          <option value="referencia">Referencia (foto o boceto rápido)</option>
        </Select></label>}
      <p className="small muted" style={{ margin: 0 }}>{como === 'boceto' ? (/^boceto:/.test(adjunto.origen ?? '') ? 'Queda como boceto del producto, aprobado salvo que el original no lo esté. Si otro producto ya lo usa, lo sigue teniendo.' : 'Queda como boceto del producto, ya aprobado, igual que si lo subieras ahí.') : 'Se guarda en los logos de la empresa (se revisa si está en curvas) y queda elegido para este producto.'} El archivo sigue en la conversación.</p>
    </Modal>
  );
}
