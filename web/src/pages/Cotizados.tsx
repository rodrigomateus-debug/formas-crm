import { useState } from 'react';
import { esOperaciones, fmtNumber, http, ladoComercial, qs, soloMira, useAsync, useMeta, useToast, type CrmRecord } from '../lib';
import { Beta } from '../beta';
import { FotoProducto } from '../FotoProducto';
import { MostrarOcultar } from '../botones';
import { MenuMas } from '../MenuMas';
import { verboColapsar } from '../vistaControles';
import { Flecha } from './Produccion';

// Los productos que se cotizaron en un negocio y cuáles se vendieron (src/worker/cotizados.ts): en la tarjeta del tablero,
// como los de Pedidos (PedidosProductos.tsx), y en la ficha, la vista previa y el celular. Sin cotizaciones no aparece nada.

export interface Cotizado {
  clave: string; sku: string | null; nombre: string; cantidades: number[]; cotizaciones: Array<{ id: number; numero: string }>;
  estado: 'cotizado' | 'ganado' | 'perdido' | 'dudoso' | 'esperando'; parecidos: string[]; a_mano: boolean; foto: string | null;
}
interface Respuesta { productos: Cotizado[]; sin_cotizar: string[]; pedidos: number }

const ESTADO: Record<Cotizado['estado'], { texto: string; clase: string; ayuda: string } | null> = {
  cotizado: null,
  ganado: { texto: 'Vendido', clase: 'tag ok', ayuda: 'Está en el pedido' },
  perdido: { texto: 'No vendido', clase: 'tag', ayuda: 'Se cotizó y no se vendió' },
  dudoso: { texto: 'Confirmar', clase: 'tag warn', ayuda: 'En el pedido hay un producto parecido' },
  esperando: { texto: 'Esperando el pedido', clase: 'tag', ayuda: 'Todavía no llegaron los productos del pedido' },
};
// Primero lo que se vendió; lo que no, al final.
const LUGAR: Record<Cotizado['estado'], number> = { ganado: 0, dudoso: 1, cotizado: 2, esperando: 2, perdido: 3 };
const enOrden = (ps: Cotizado[]) => [...ps].sort((a, b) => LUGAR[a.estado] - LUGAR[b.estado]);

function EstadoCotizado({ p }: { p: Cotizado }) {
  const e = ESTADO[p.estado];
  return e && <span className={e.clase} title={p.a_mano ? 'Lo confirmó la comercial' : e.ayuda}>{e.texto}</span>;
}
const cantidades = (p: Cotizado) => `${p.cantidades.slice(0, 5).map((n) => fmtNumber(n)).join(' · ')}${p.cantidades.length > 5 ? ' …' : ''} u.`;

const MAX_HIJOS = 4;
const MAX_FOTOS = 3;
export function CotizadosTarjeta({ productos, nombre, abierto, onToggle }: { productos?: Cotizado[]; nombre: string; abierto: boolean; onToggle: () => void }) {
  const [todos, setTodos] = useState(false);
  const [rotas, setRotas] = useState<string[]>([]);
  if (!productos?.length) return null;
  const orden = enOrden(productos), n = orden.length;
  const lista = todos ? orden : orden.slice(0, MAX_HIJOS);
  const parar = (e: React.MouseEvent) => e.stopPropagation();
  const conFoto = orden.map((p) => p.foto).filter((u): u is string => !!u && !rotas.includes(u)).slice(0, MAX_FOTOS);
  const accion = `${verboColapsar(abierto)} ${n === 1 ? 'el producto cotizado' : `los ${n} productos cotizados`}`;
  return (
    <div className={`ped-card-prods${abierto ? ' abierto' : ''}`}>
      <button type="button" className="ped-card-toggle" onClick={(e) => { parar(e); onToggle(); }} aria-expanded={abierto} title={accion} aria-label={`${accion} de ${nombre}`}>
        <Flecha abierto={abierto} />{n === 1 ? '1 producto cotizado' : `${n} productos cotizados`}
      </button>
      {!abierto && conFoto.length > 0 && (
        <button type="button" className="card-fotos" tabIndex={-1} aria-hidden title={accion} onClick={(e) => { parar(e); onToggle(); }}>
          {conFoto.map((u, i) => <span key={`${i}-${u}`} className="thumb"><img src={u} alt="" loading="lazy" draggable={false} onError={() => setRotas((x) => [...x, u])} /></span>)}
          {n > conFoto.length && <span className="thumb more">+{n - conFoto.length}</span>}
        </button>
      )}
      {abierto && (
        <div className="prod-hijos ped-hijos">
          {lista.map((p) => (
            <div key={p.clave} className="prod-hijo">
              <div className="cotizado-fila">
                <FotoProducto url={p.foto} nombre={p.nombre} />
                <div className="grow">
                  <div className="prod-hijo-t" title={p.nombre}>{p.nombre}</div>
                  <div className="small muted num">{cantidades(p)}</div>
                  <EstadoCotizado p={p} />
                </div>
              </div>
            </div>
          ))}
          {n > MAX_HIJOS && (
            <button type="button" className="btn ghost xs prod-mas" onClick={(e) => { parar(e); setTodos(!todos); }}>
              {todos ? 'Ver menos' : `+ ${n - lista.length} producto${n - lista.length === 1 ? '' : 's'} más`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// `max`: cuántos se ven antes de «Mostrar los N productos», como en la tarjeta de productos de Pedidos.
export function CotizadosCard({ record, max, movil = false }: { record: CrmRecord; max: number; movil?: boolean }) {
  const { meta } = useMeta();
  const toast = useToast();
  const nada = esOperaciones(meta.me);
  const res = useAsync(() => (nada ? Promise.resolve(null) : http<Respuesta>('GET', `/cotizaciones/productos${qs({ negocio: record.id })}`).catch(() => null)), [record.id, record.props.hs_lastmodifieddate]);
  const [todos, setTodos] = useState(false);
  const [busy, setBusy] = useState(false);
  const d = res.data;
  if (!d?.productos?.length) return null;
  const puede = !soloMira(meta) && (meta.me.role === 'admin' || ladoComercial(meta.me));
  const orden = enOrden(d.productos);
  const lista = todos ? orden : orden.slice(0, max);
  const decir = async (p: Cotizado, resultado: 'ganado' | 'perdido' | null) => {
    setBusy(true);
    try { await http('PUT', '/cotizaciones/productos', { negocio: record.id, clave: p.clave, resultado }); res.reload(); } catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
  };
  return (
    <div className={movil ? 'm-sec cot-movil' : 'panel assoc-card'}>
      <div className="panel-head"><h3>Productos cotizados <span className="muted small">({orden.length})</span></h3><Beta de="cotizaciones" /></div>
      {lista.map((p) => (
        <div key={p.clave} className="cotizado">
          <div className="cotizado-fila">
            <FotoProducto url={p.foto} nombre={p.nombre} grande />
            <div className="grow">
              <div className="cotizado-linea">
                <div className="cotizado-nombre">{p.nombre}</div>
                {puede && d.pedidos > 0 && (p.a_mano || p.estado === 'perdido') && (
                  <MenuMas label={`Más de ${p.nombre}`} items={p.a_mano ? [{ label: 'Volver a lo que dice el pedido', icon: 'x', onClick: () => void decir(p, null) }]
                    : [{ label: 'Marcar como vendido', icon: 'check', onClick: () => void decir(p, 'ganado') }]} />
                )}
              </div>
              <div className="cotizado-linea"><span className="small muted num">{cantidades(p)}</span><EstadoCotizado p={p} /></div>
            </div>
          </div>
          {p.estado === 'dudoso' && (
            <div className="cotizado-duda">
              <div className="small">En el pedido figura «{p.parecidos.slice(0, 2).join('» y «')}». ¿Es este producto?</div>
              {puede && <div className="row"><button className="btn sm" disabled={busy} onClick={() => void decir(p, 'ganado')}>Sí, se vendió</button><button className="btn sm" disabled={busy} onClick={() => void decir(p, 'perdido')}>No se vendió</button></div>}
            </div>
          )}
        </div>
      ))}
      {orden.length > max && <div className="cotizado-pie"><MostrarOcultar className="cot-abrir" abierto={todos} onClick={() => setTodos(!todos)}>{todos ? 'Mostrar menos' : `Mostrar los ${orden.length} productos`}</MostrarOcultar></div>}
      {d.sin_cotizar.length > 0 && <div className="cotizado-pie small"><span className="muted">En el pedido, sin cotizar: </span>{d.sin_cotizar.join(', ')}</div>}
    </div>
  );
}
