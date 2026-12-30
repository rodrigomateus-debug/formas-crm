import { esBeneficio } from '../beneficiosRegla';
import { ChipBeneficio } from '../components';
import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { http, qs, useMeta, useToast, useAsync, olvidarMemoria, fmtMoney, fmtMoneyExact, cobroPedido, facturacionPedido, fmtRelative, recordUrl, userName, propsOf, propOf, formatValue, Icon, Cargando, AvisoError, unidadesDe, type Activity, type CrmRecord, type ObjectType, type Filter, type Meta } from '../lib';
import { AREAS_PEDIDO, Avatar, EtapaIcono, MultiPick, QuienProduce, UnidadBadge, UserAvatar, areaPedido, etapaPedidoSlug, type AreaPedido, type PersonaProduccion } from '../components';
import { BotonVacias, SortPick, useColapso, type CardActions } from './Board';
import { Select } from '../Select';
import { BotonColapsar, hayAbiertos } from '../vistaControles';
import { siFestejaPedido } from '../Chispin';
import { ChatChip } from './Conversacion';
import { LlevaProducto } from '../productoBuscado';
import { hayResumen, PREF_PRODUCTOS, ProductosTarjeta, ResumenProduccion, useEsperaCorta, useProduccionPedidos, useProductosAbiertos, type ProduccionPedido, type ProductosAbiertos } from './PedidosProductos';

// amount: suma del monto de la columna (en pedidos, el total sin IVA); sin_monto: cuántas tarjetas no lo tienen.
interface Column { value: string; label: string; total: number; amount: number; sin_monto: number; records: CrmRecord[] }

// Fecha de entrega de un pedido contada desde hoy, como «7 días a partir de ahora» en HubSpot.
const daysTo = (v: string) => { const d = new Date(`${String(v).slice(0, 10)}T00:00:00`); const t = new Date(); t.setHours(0, 0, 0, 0); return Math.round((d.getTime() - t.getTime()) / 86_400_000); };
const ENTREGADO = '1237498998';
const ANULADO = '3c85a297-e9ce-400b-b42e-9f16853d69d6';
// La fecha completa (18/11/2026), como en ClickUp y Finnegans.
const fullDate = (v: string) => new Date(`${String(v).slice(0, 10)}T12:00:00`).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' });
// Cuánto falta, corto para que entre en la tarjeta («16 d», «hoy», «vencida 3 d») y largo para el cartelito.
const falta = (n: number) => (n === 0 ? 'hoy' : n === 1 ? 'mañana' : n > 1 ? `${n} d` : `vencida ${-n} d`);
const faltaLargo = (n: number) => (n === 0 ? 'es hoy' : n === 1 ? 'es mañana' : n > 1 ? `faltan ${n} días` : `venció hace ${-n} ${n === -1 ? 'día' : 'días'}`);

// Tag «Sin facturar» (rojo: falta facturar todo) o «Facturado en parte» (ámbar), según Finnegans (facturacionPedido en
// lib.tsx). En la tarjeta del tablero y en la tabla de Pedidos (pedido de Rodrigo del 07/12/2026).
export function SinFacturar({ r }: { r: CrmRecord }) {
  const f = facturacionPedido(r.props);
  if (!f) return null;
  const parte = f.estado === 'en_parte';
  return (
    <span className={`chip-facturar${parte ? ' parte' : ''}`}
      title={parte ? `Ya tiene factura, pero en Finnegans falta facturar ${fmtMoneyExact(f.falta, 'ARS')} sin IVA.` : `En Finnegans no tiene factura: falta facturar ${fmtMoneyExact(f.falta, 'ARS')} sin IVA.`}>
      <Icon name="receipt" size={12} />{parte ? 'Facturado en parte' : 'Sin facturar'}
    </span>
  );
}

// La línea del pedido en la tarjeta: «Evento» (los normales no llevan marca) y la entrega. Uno ya entregado dice cuándo se
// entregó; uno anulado, nada; el resto, la fecha prometida y cuánto falta (en rojo si ya pasó, en ámbar si es hoy o mañana).
function OrderLine({ r }: { r: CrmRecord }) {
  const { meta } = useMeta();
  const p = r.props;
  const evento = p.tipo_de_pedido === 'EVENTO', beneficio = esBeneficio(p.tipo_de_pedido);
  let when: { text: string; cls: string; title: string } | null = null;
  if (p.hs_pipeline_stage === ENTREGADO) {
    if (p.entregado_el) when = { text: `Entregado ${fullDate(p.entregado_el)}`, cls: '', title: 'Fecha real de entrega' };
  } else if (p.hs_pipeline_stage !== ANULADO && p.fecha_de_entrega) {
    const n = daysTo(p.fecha_de_entrega);
    when = {
      text: `${fullDate(p.fecha_de_entrega)} · ${falta(n)}`,
      cls: n < 0 ? ' late' : n <= 1 ? ' soon' : '',
      title: `Entrega pactada: ${fullDate(p.fecha_de_entrega)} (${faltaLargo(n)})`,
    };
  }
  const unidad = unidadesDe(meta, 'order', p)[0];
  const sinFacturar = !!facturacionPedido(p);
  if (!evento && !beneficio && !when && !unidad && !sinFacturar) return null;
  return (
    <div className="meta order-line">
      {unidad && <UnidadBadge k={unidad} compact />}
      {evento && <span className="chip-evento">Evento</span>}
      {beneficio && <ChipBeneficio />}
      <SinFacturar r={r} />
      {when && <span className={`when${when.cls}`} title={when.title}><Icon name="meeting" size={13} /><span className="ellipsis">{when.text}</span></span>}
    </div>
  );
}

// Saldo pendiente del pedido (Finnegans, sin IVA: lo facturado que falta cobrar más lo que falta facturar), bien a la vista:
// en rojo «· total» si no pagó nada; en ámbar «· parcial» si ya pagó algo (el anticipo), con cuánto al pasar el mouse
// (aviso de Rodrigo del 13/11/2026); en verde, con un tilde, si está todo pago. Sin dato de Finnegans (o anulado), no se
// muestra: no saber no es lo mismo que estar pago.
// Dice «Debe $ 1,5 M · parcial», no «Saldo pendiente $ 1,5 M · parcial»: en la tarjeta no entraba y salía cortado (aviso de
// Rodrigo del 20/11/2026). La explicación larga queda al pasar el mouse.
export function Saldo({ r }: { r: CrmRecord }) {
  const p = r.props;
  const num = (v: unknown) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const saldo = num(p.saldo_pendiente_de_pago_mxn);
  if (saldo == null || p.hs_pipeline_stage === ANULADO) return null;
  if (saldo <= 0) return <div className="saldo pago" title="Sin saldo pendiente en Finnegans: está todo pago."><Icon name="check" size={13} />Pagado</div>;
  const pf = num(p.importe_por_facturar);
  const detalle = pf ? (pf >= saldo - 1 ? ' Todavía sin facturar.' : ` ${fmtMoney(pf)} todavía sin facturar.`) : '';
  const c = cobroPedido(p);
  const title = c?.parcial ? `Ya pagó ${fmtMoneyExact(c.pagado, 'ARS')} (${c.pct} %) de ${fmtMoneyExact(c.total, 'ARS')}; falta ${fmtMoneyExact(saldo, 'ARS')}. Sin IVA, de Finnegans.${detalle}`
    : c ? `No pagó nada todavía: falta todo el pedido, ${fmtMoneyExact(saldo, 'ARS')}. Sin IVA, de Finnegans.${detalle}`
    : `Saldo pendiente en Finnegans: ${fmtMoneyExact(saldo, 'ARS')} sin IVA.${detalle}`;
  return (
    <div className={`saldo debe${c?.parcial ? ' parcial' : ''}`} title={title}>
      <span>Debe</span><span className="num">{fmtMoney(saldo)}</span>{c && <span className="saldo-tipo">· {c.parcial ? 'parcial' : 'total'}</span>}
    </div>
  );
}

// Miniaturas de los productos del pedido (solo si alguno tiene foto): hasta 3, una al lado de la otra, y «+X» si tiene más
// productos. Un clic abre la vista previa del pedido, con la lista de productos. Solo si no está el detalle de los productos:
// con él, las fotos son las de ProductosTarjeta (PedidosProductos.tsx).
function Fotos({ r, onOpen }: { r: CrmRecord; onOpen: () => void }) {
  const { fotos, productos } = r as CrmRecord & { fotos?: string[]; productos?: number };
  const [rotas, setRotas] = useState<string[]>([]);
  const ok = (fotos ?? []).filter((u) => !rotas.includes(u));
  if (!ok.length) return null;
  const mas = Math.max(0, (productos ?? ok.length) - ok.length);
  return (
    <button type="button" className="card-fotos" title={`Ver ${productos === 1 ? 'el producto' : `los ${productos} productos`}`}
      aria-label={`Ver los productos de ${r.name}`} onClick={(e) => { e.stopPropagation(); onOpen(); }}>
      {ok.map((u) => <span key={u} className="thumb"><img src={u} alt="" loading="lazy" draggable={false} onError={() => setRotas((x) => [...x, u])} /></span>)}
      {mas > 0 && <span className="thumb more">+{mas}</span>}
    </button>
  );
}

// Abajo de la tarjeta de pedido: si tiene factura, remito y bocetos (cuántos de sus productos tienen), con un iconito
// cada uno que se pinta cuando está.
interface AdjuntosPedido { facturas: number; remitos: number; bocetos: number; con_boceto: number; productos: number; mensajes?: number; produccion?: { asignados: PersonaProduccion[]; listos: number; total: number } }
export function Adjuntos({ r }: { r: CrmRecord }) {
  const a = (r as CrmRecord & { adjuntos?: AdjuntosPedido }).adjuntos;
  if (!a) return null;
  const n = (k: number, uno: string, varios: string) => `${k} ${k === 1 ? uno : varios}`;
  const factura = a.facturas ? (a.facturas > 1 ? `${a.facturas} facturas` : 'Con factura') : 'Sin factura';
  const remito = a.remitos ? (a.remitos > 1 ? `${a.remitos} remitos` : 'Con remito') : 'Sin remito';
  const [bocetos, bClase, bTexto] = a.productos
    ? [`Bocetos: ${a.con_boceto} de ${n(a.productos, 'producto', 'productos')}`, a.con_boceto >= a.productos ? ' ok' : a.con_boceto ? ' parcial' : '', `${a.con_boceto}/${a.productos}`]
    : a.bocetos ? [n(a.bocetos, 'boceto', 'bocetos'), ' parcial', String(a.bocetos)] : ['Sin bocetos', '', ''];
  return (
    <span className="card-adj" role="img" aria-label={`${factura}. ${remito}. ${bocetos}.`}>
      <span className={`adj${a.facturas ? ' ok' : ''}`} title={factura}><Icon name="receipt" size={14} /></span>
      <span className={`adj${a.remitos ? ' ok' : ''}`} title={remito}><Icon name="truck" size={14} /></span>
      <span className={`adj${bClase}`} title={bocetos}><Icon name="boceto" size={14} />{bTexto && <span className="n">{bTexto}</span>}</span>
      <ChatChip recordId={r.id} mensajes={a.mensajes ?? 0} />
    </span>
  );
}

// Quién lo tiene en producción, con su foto, y la fecha real que propuso Producción (PedidosProductos.tsx), mientras se
// produce (no en los entregados ni anulados).
function Produccion({ r, prod }: { r: CrmRecord; prod?: ProduccionPedido }) {
  if ([ENTREGADO, ANULADO].includes(r.props.hs_pipeline_stage)) return null;
  if (hayResumen(r, prod)) return <div className="card-prod"><ResumenProduccion p={prod} r={r} tarjeta /></div>;
  const p = (r as CrmRecord & { adjuntos?: AdjuntosPedido }).adjuntos?.produccion;
  if (!p) return null;
  return <div className="card-prod"><QuienProduce asignados={p.asignados} listos={p.listos} total={p.total} /></div>;
}
type Acciones = CardActions & { productos?: (id: number) => void };

// Tarjeta del tablero (empresas, contactos o pedidos). No se vuelve a dibujar si no cambió: lo que hace al tocarla lo lee
// de `acciones`, que el tablero actualiza en cada vuelta.
const subtitleDe = (type: ObjectType, r: CrmRecord, conProductos = false) => (type === 'company' ? [r.props.domain, r.props.city].filter(Boolean).join(' · ')
    // El PDV solo si el nombre no lo dice ya; mientras se produce, cómo vienen los artículos («2 en el impresor · 1 listo…»).
    : type === 'order' ? [r.props.hs_total_price != null && r.props.hs_total_price !== '' && fmtMoney(r.props.hs_total_price, r.props.hs_currency_code),
      r.props.pdv_finnegans && !r.name.includes(String(r.props.pdv_finnegans)) && `PDV ${r.props.pdv_finnegans}`,
      // Con los productos a la vista (cada uno con su estado), el resumen de ClickUp sobra.
      !conProductos && ![ENTREGADO, ANULADO].includes(r.props.hs_pipeline_stage) && String(r.props.detalle_produccion ?? '').replace(/(\d+) (?:ingreso de pedido|pdv)(?= ·|$)/g, '$1 sin arrancar')].filter(Boolean).join(' · ')
      : [r.props.jobtitle, r.props.company || r.props.email].filter(Boolean).join(' · '));;

const PropCard = memo(function PropCard({ r, type, cardProps, dragging, on, sel, selecting, canSelect, acciones, prod, abierto = false }: {
  r: CrmRecord; type: ObjectType; cardProps?: string[]; dragging: boolean; on: boolean; sel: boolean; selecting: boolean; canSelect: boolean; acciones: { current: Acciones };
  prod?: ProduccionPedido; abierto?: boolean;   // pedidos: sus productos (PedidosProductos.tsx) y si se ven en la tarjeta
}) {
  const { meta } = useMeta();
  const onOpen = (id: number, t?: Activity['type']) => acciones.current.onOpen?.(id, t);
  const ultima = r.props.notes_last_updated || r.props.createdate;   // nunca vacía: cargarlo ya es actividad
  const stale = ultima && Date.now() - Date.parse(ultima) > 30 * 86_400_000;
  const act = (e: React.MouseEvent, t: Activity['type']) => { e.stopPropagation(); onOpen(r.id, t); };
  const conProductos = abierto && !!prod?.articulos.length;
  const subtitle = subtitleDe(type, r, conProductos);
  const titulo = <Link className="t" to={recordUrl(type, r.id)} draggable={false} onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) e.preventDefault(); }}>{r.name}</Link>;
  return (
    <div className={`card${dragging ? ' dragging' : ''}${on ? ' on' : ''}${sel ? ' sel' : ''}`} draggable={!r.ajeno}
      onClick={(e) => (canSelect && !r.ajeno && (e.metaKey || e.ctrlKey || e.shiftKey || selecting) ? acciones.current.onSelect?.(r.id) : onOpen(r.id))}
      onDragStart={(e) => { acciones.current.setDragId?.(r.id); e.dataTransfer.effectAllowed = 'move'; }} onDragEnd={() => acciones.current.setDragId?.(null)}>
      {canSelect && !r.ajeno && <input type="checkbox" className="card-check" checked={sel} aria-label={`Seleccionar ${r.name}`} onClick={(e) => e.stopPropagation()} onChange={() => acciones.current.onSelect?.(r.id)} />}
      {/* Empresas: con su logo al lado del nombre (pedido de Rodrigo del 01/12/2026), el mismo de la lista (favicon del
          dominio, cacheado en el Worker, sin tocar D1); sin dominio o sin imagen, las iniciales. */}
      {type === 'company'
        ? <div className="card-titulo"><Avatar name={r.name} type="company" domain={r.props.domain} />{titulo}</div>
        : titulo}
      {cardProps?.length
        ? cardProps.map((k) => { const v = formatValue(meta, type, k, r.props[k], r.props); return v ? <div key={k} className="meta" title={propOf(meta, type, k)?.label}><span className="ellipsis">{v}</span></div> : null; })
        : subtitle && <div className="meta"><span className="ellipsis">{subtitle}</span></div>}
      {type === 'order' && !cardProps?.length && <OrderLine r={r} />}
      {type === 'order' && <Saldo r={r} />}
      <div className="meta">
        <UserAvatar id={r.props.owner_id} />
        <span className="ellipsis grow" title={type === 'order' ? 'Comercial' : 'Propietario'}>{userName(meta, r.props.owner_id) || (type === 'order' ? 'Sin comercial' : 'Sin propietario')}</span>
      </div>
      {type === 'order' && <Produccion r={r} prod={prod} />}
      {!r.ajeno && <div className="card-actions">
        <button className="btn ghost sm icon" title="Registrar una nota" aria-label={`Nota en ${r.name}`} onClick={(e) => act(e, 'note')}><Icon name="note" size={14} /></button>
        <button className="btn ghost sm icon" title="Crear una tarea" aria-label={`Tarea en ${r.name}`} onClick={(e) => act(e, 'task')}><Icon name="task" size={14} /></button>
        {type === 'order' && <Adjuntos r={r} />}
        <span className={`grow small${stale ? ' stale' : ' muted'}`} style={{ textAlign: 'right' }} title={`Última actividad${ultima ? `: ${fmtRelative(ultima)}` : ''}`}>
          {ultima ? fmtRelative(ultima, true) : ''}
        </span>
      </div>}
      {/* Los productos, abajo de todo y en un solo bloque (pedido del 24/12/2026): «6 productos» con sus fotos y, al
          expandir, el detalle en ese mismo lugar. Sin el detalle (todavía no llegó, o son todos servicios), solo las fotos. */}
      {type === 'order' && (prod?.articulos.length
        ? <ProductosTarjeta p={prod} r={r} abierto={abierto} onToggle={() => acciones.current.productos?.(r.id)} />
        : <><LlevaProducto r={r} /><Fotos r={r} onOpen={() => onOpen(r.id)} /></>)}
    </div>
  );
});

// La dirección del tablero por propiedad: la misma para pedirlo y para precargarlo desde las otras pestañas.
export function urlTableroProp(meta: Meta, type: ObjectType, propIn: string | undefined, q: string, groups: Filter[][] | undefined, sort?: string, dir?: string) {
  const groupable = propsOf(meta, type).filter((p) => ['enum', 'bool', 'owner'].includes(p.type) && !p.read_only);
  const prop = propIn && groupable.some((p) => p.name === propIn) ? propIn
    : groupable.some((p) => p.name === DEFAULT_BOARD_PROP[type]) ? DEFAULT_BOARD_PROP[type] : groupable[0]?.name ?? 'owner_id';
  return { prop, groupable, url: `/board-prop/${type}${qs({ prop, q, listado: type === 'company' ? 1 : undefined, por_producto: type === 'order' && q ? 1 : undefined, groups: groups?.length ? groups : undefined, sort, dir })}` };
}

// Por qué propiedad se agrupa cada tablero si la vista no dice otra cosa: los pedidos por su etapa, el resto por ciclo de vida.
export const DEFAULT_BOARD_PROP: Record<ObjectType, string> = { contact: 'lifecyclestage', company: 'lifecyclestage', deal: 'dealstage', order: 'hs_pipeline_stage' };

// Tablero de empresas, contactos o pedidos agrupado por una propiedad (etapa del ciclo de vida, etapa del pedido…).
// Arrastrar una tarjeta a otra columna cambia esa propiedad, como en el tablero de negocios.
export default function PropBoard({ type, prop: propIn, onProp, cardProps, onCardProps, q, groups, sort, dir, onSort, tools, search, onSearch, openId, onOpen, reloadKey, selected, onSelect, onTotal, onResumen, onCreate, vacias = false, onVacias, productos: productosDeLaVista }: {
  vacias?: boolean; onVacias?: (v: boolean) => void;
  productos?: ProductosAbiertos;   // pedidos: si los productos se ven lo decide la vista (ObjectIndex); sin esto, este navegador
  type: ObjectType; prop?: string; onProp: (p: string) => void; cardProps?: string[]; onCardProps: (p: string[]) => void; q: string; groups?: Filter[][];
  sort?: string; dir?: 'asc' | 'desc'; onSort: (sort: string, dir: 'asc' | 'desc') => void;
  tools?: ReactNode; search: string; onSearch: (s: string) => void;
  openId?: number | null; onOpen?: (id: number, compose?: Activity['type']) => void; reloadKey?: number;
  selected?: Set<number>; onSelect?: (id: number) => void; onTotal?: (n: number) => void; onResumen?: (r: ReactNode) => void; onCreate?: (defaults: Record<string, unknown>) => void;
}) {
  const { meta } = useMeta();
  const toast = useToast();
  const { prop, groupable, url } = urlTableroProp(meta, type, propIn, q, groups, sort, dir);
  const params = { prop, q, listado: type === 'company' ? 1 : undefined, por_producto: type === 'order' && q ? 1 : undefined, groups: groups?.length ? groups : undefined, sort, dir };
  const board = useAsync(() => http<{ columns: Column[]; activos: number | null; activos_monto: number | null }>('GET', url), [type, prop, q, JSON.stringify(groups ?? []), sort, dir, reloadKey], url);
  const [cols, setCols] = useState<Column[]>([]);
  const [activos, setActivos] = useState<number | null>(null);
  const [montoActivos, setMontoActivos] = useState<number | null>(null);
  // Cada respuesta del tablero es una versión nueva: una página de «Cargar más» que llega tarde no se suma a otra consulta.
  const version = useRef(0);
  useEffect(() => {
    version.current++;
    setLoadingMore(null);
    if (board.data) { setCols(board.data.columns); setActivos(board.data.activos ?? null); setMontoActivos(board.data.activos_monto ?? null); }
  }, [board.data]);
  const [dragId, setDragId] = useState<number | null>(null);
  const acciones = useRef<Acciones>({});
  // Pedidos: los productos de cada tarjeta (una consulta para todo el tablero) y si se ven, como en el tablero de Producción.
  const esPedidos = type === 'order';
  const prodsRes = useProduccionPedidos(esPedidos ? cols.flatMap((c) => c.records.map((r) => r.id)) : [], esPedidos, board.data);
  const prods = prodsRes.pedidos;
  // La primera vez, las tarjetas de Pedidos aparecen junto con sus productos (si no, se estiran un instante después), salvo
  // que tarden demasiado. Lo que se mueve o se carga de más después ya no espera: sigue lo que se veía.
  const yaListo = useRef(false);
  const hayTablero = !!cols.length || board.data?.columns.length === 0;
  const tardan = useEsperaCorta(esPedidos && hayTablero && !yaListo.current && !prodsRes.listo);
  if (hayTablero && (prodsRes.listo || tardan)) yaListo.current = true;
  const esperaProductos = esPedidos && !yaListo.current;
  const productosDeAca = useProductosAbiertos(PREF_PRODUCTOS.board);
  const productos = productosDeLaVista ?? productosDeAca;
  acciones.current = { onOpen, onSelect, setDragId, productos: productos.alternar };
  const [over, setOver] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState<string | null>(null);
  const colapso = useColapso(`crm.board.collapsed.${type}.${prop}`, vacias);
  // Las tarjetas a la vista que tienen productos: de ellas sale si el botón dice «Colapsar» o «Expandir».
  const conProds = esPedidos ? cols.filter((c) => !colapso.cerrada(c.value, c.total)).flatMap((c) => c.records).filter((r) => prods[r.id]?.articulos.length) : [];
  const prodsAbiertos = hayAbiertos(conProds, productos.abierto, !productos.cerrados);
  const def = groupable.find((p) => p.name === prop);
  const total = cols.reduce((n, c) => n + c.total, 0);
  // Pedidos: el total sin IVA abajo de cada columna y, en la barra de abajo, el de los activos (como el monto en el tablero de negocios).
  const conMonto = type === 'order';
  // Pedidos agrupados por etapa: cada columna con el ícono y el color suave de su etapa.
  const etapa = (v: string) => (type === 'order' && prop === 'hs_pipeline_stage' ? etapaPedidoSlug(v) : undefined);
  const activo = (stage: string) => ![ENTREGADO, ANULADO].includes(stage);
  const montoDe = (r: CrmRecord) => { const v = r.props.hs_total_price; return v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null; };
  useEffect(() => { if (board.data) onTotal?.(total); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [total, board.data]);
  // El resto del resumen (cuántos activos y su total sin IVA) va a la barra de abajo, al lado de cuántos hay: un solo
  // lugar para toda la info (pedido de Rodrigo del 10/12/2026). El total de cada etapa sigue abajo de su columna.
  useEffect(() => {
    if (!board.data) return;
    onResumen?.(activos == null && !(conMonto && montoActivos != null) ? null : <>
      {activos != null && <><span className="sep">·</span><b className="num" title="Ni entregados ni anulados">{activos.toLocaleString('es-AR')}</b> {activos === 1 ? 'activo' : 'activos'}</>}
      {conMonto && montoActivos != null && <><span className="sep">·</span>Total activos sin IVA <b className="num" title={fmtMoneyExact(montoActivos, 'ARS')}>{fmtMoney(montoActivos, 'ARS') || '$ 0'}</b></>}
    </>);
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [activos, montoActivos, conMonto, board.data]);
  useEffect(() => () => onResumen?.(null), []); // eslint-disable-line react-hooks/exhaustive-deps

  const move = async (id: number, to: Column) => {
    const from = cols.find((c) => c.records.some((r) => r.id === id));
    const rec = from?.records.find((r) => r.id === id);
    if (!from || !rec || from.value === to.value) return;
    const m = montoDe(rec);
    // Al mover entre etapas, un pedido puede dejar de estar activo (entregado, anulado) o volver a estarlo.
    if (type === 'order' && prop === 'hs_pipeline_stage') {
      const d = (activo(to.value) ? 1 : 0) - (activo(from.value) ? 1 : 0);
      setActivos((n) => (n == null ? n : n + d));
      setMontoActivos((n) => (n == null ? n : n + d * (m ?? 0)));
    }
    setCols((cs) => cs.map((c) => (c.value === from.value ? { ...c, records: c.records.filter((r) => r.id !== id), total: c.total - 1, amount: c.amount - (m ?? 0), sin_monto: c.sin_monto - (m == null ? 1 : 0) }
      : c.value === to.value ? { ...c, records: [{ ...rec, props: { ...rec.props, [prop]: to.value } }, ...c.records], total: c.total + 1, amount: c.amount + (m ?? 0), sin_monto: c.sin_monto + (m == null ? 1 : 0) } : c)));
    try {
      const value = to.value === '' ? null : def?.type === 'owner' ? Number(to.value) : to.value;
      await http('PATCH', `/records/${type}/${id}`, { props: { [prop]: value } });
      olvidarMemoria('/board-prop');
      toast(`«${rec.name}» pasó a ${to.label}`);
      siFestejaPedido(type, prop, from.value, value, rec);
    } catch (e) {
      toast((e as Error).message, true);
      board.reload();
    }
  };

  const loadMore = async (c: Column) => {
    const pedido = version.current;
    setLoadingMore(c.value);
    try {
      // `value` va aparte: qs() saltea los vacíos y la columna «sin valor» ('') pediría otra columna.
      const r = await http<{ records: CrmRecord[] }>('GET', `/board-prop/${type}${qs({ ...params, offset: c.records.length })}&value=${encodeURIComponent(c.value)}`);
      if (version.current !== pedido) return;
      setCols((cs) => cs.map((x) => (x.value === c.value ? { ...x, records: [...x.records, ...r.records.filter((d) => !x.records.some((y) => y.id === d.id))] } : x)));
    } catch (e) { if (version.current === pedido) toast((e as Error).message, true); }
    finally { if (version.current === pedido) setLoadingMore(null); }
  };

  const drop = (c: Column) => ({
    onDragOver: (e: React.DragEvent) => { e.preventDefault(); setOver(c.value); },
    onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver((o) => (o === c.value ? null : o)); },
    onDrop: (e: React.DragEvent) => { e.preventDefault(); setOver(null); if (dragId) move(dragId, c); setDragId(null); },
  });


  const columna = (c: Column) => (colapso.cerrada(c.value, c.total) ? (
    <div key={c.value || 'vacio'} className={`col collapsed${over === c.value ? ' over' : ''}${etapa(c.value) ? ` etapa-col e-${etapa(c.value)}` : ''}`} {...drop(c)} onClick={() => colapso.alternar(c.value, c.total)}
      title={`${c.label}: ${c.total}${conMonto ? ` · ${fmtMoneyExact(c.amount, 'ARS')} sin IVA` : ''}. Clic para expandir.`} role="button" tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
      aria-label={`Expandir la columna ${c.label}`}>
      <Icon name="chevron" size={14} />
      {etapa(c.value) && <EtapaIcono value={c.value} size={15} />}
      {def?.type === 'owner' && c.value && <UserAvatar id={c.value} size="xs" />}
      <span className="n num">{c.total}</span>
      <span className="vlabel">{c.label}</span>
    </div>
  ) : (
    <div key={c.value || 'vacio'} className={`col${over === c.value ? ' over' : ''}`} {...drop(c)}>
      <div className={`col-head${etapa(c.value) ? ` etapa-col e-${etapa(c.value)}` : ''}`}>
        <div className="t">
          {etapa(c.value) && <EtapaIcono value={c.value} size={15} />}
          {def?.type === 'owner' && c.value && <UserAvatar id={c.value} size="xs" />}
          <span className="ellipsis">{c.label}</span><span className="n num">{c.total}</span>
          {onCreate && c.value !== '' && def?.type !== 'owner' && <button className="col-fold" title={`Crear en «${c.label}»`} aria-label={`Crear en ${c.label}`} onClick={() => onCreate({ [prop]: c.value })}><Icon name="plus" size={14} /></button>}
          <button className="col-fold" title="Colapsar la columna" aria-label={`Colapsar la columna ${c.label}`} onClick={() => colapso.alternar(c.value, c.total)}><Icon name="chevron" size={14} /></button>
        </div>
      </div>
      <div className="col-body">
        {c.records.map((r) => <PropCard key={r.id} r={r} type={type} cardProps={cardProps} dragging={dragId === r.id} on={openId === r.id}
          sel={!!selected?.has(r.id)} selecting={!!selected?.size} canSelect={!!onSelect} acciones={acciones}
          {...(esPedidos ? { prod: prods[r.id], abierto: productos.abierto(r) } : {})} />)}
        {c.total > c.records.length && (
          <button className="btn sm ghost more" disabled={loadingMore === c.value} onClick={() => loadMore(c)}>
            {loadingMore === c.value ? 'Cargando…' : `Cargar más (quedan ${(c.total - c.records.length).toLocaleString('es-AR')})`}
          </button>
        )}
        {!c.total && <div className="muted small" style={{ textAlign: 'center', padding: '8px 0' }}>Vacío</div>}
      </div>
      {conMonto && (
        <div className="col-foot" title={`${fmtMoneyExact(c.amount, 'ARS')} sin IVA`}>
          <div><b className="num">{fmtMoney(c.amount, 'ARS') || '$ 0'}</b> <span className="muted">total sin IVA</span></div>
          {c.sin_monto > 0 && <div className="muted">{c.sin_monto.toLocaleString('es-AR')} {c.sin_monto === 1 ? 'pedido' : 'pedidos'} sin monto</div>}
        </div>
      )}
    </div>
  ));

  // Pedidos por etapa: las columnas se agrupan en un recuadro por quién las mueve (Ventas, Producción, Logística), en el
  // orden de las etapas; las que no son de nadie (Anulado, Sin dato) quedan sueltas.
  const porArea = type === 'order' && prop === 'hs_pipeline_stage';
  const segmentos = porArea ? cols.reduce<Array<{ area: AreaPedido | null; cols: Column[] }>>((acc, c) => {
    const area = areaPedido(c.value);
    const last = acc[acc.length - 1];
    if (last && last.area === area) last.cols.push(c); else acc.push({ area, cols: [c] });
    return acc;
  }, []) : [];

  return (
    <>
      {/* Filtros arriba; los controles de vista (agrupar, ordenar, colapsar, tarjeta) y el buscador, en su propia fila. Los totales, en la barra de abajo. */}
      <div className="toolbar">
        {tools}
      </div>
      <div className="toolbar vista">
        <label className="row small bar-label"><span>Agrupar<span className="agrupar-por"> por</span></span>
          <Select className="input agrupar-select" style={{ width: 220 }} value={prop} onChange={(e) => onProp(e.target.value)} aria-label="Agrupar por">
            {groupable.map((p) => <option key={p.name} value={p.name}>{p.label}</option>)}
          </Select>
        </label>
        <SortPick type={type} sort={sort} dir={dir} onSort={onSort} />
        {esPedidos && <BotonColapsar abierto={prodsAbiertos} onChange={(abrir) => productos.todos(abrir, conProds)} que="productos"
          title={prodsAbiertos ? 'Tarjetas compactas, sin el detalle de cada producto' : 'Mostrar en cada tarjeta sus productos, con su estado, quién los tiene y la fecha real'} />}
        <BotonVacias value={vacias} onChange={onVacias} />
        <div className="row small bar-label" title="Datos que muestra cada tarjeta (se guarda en la vista)">
          <span className="tarjeta-rotulo">Tarjeta</span>
          <MultiPick small options={propsOf(meta, type).filter((p) => !['name', 'hs_order_name'].includes(p.name)).map((p) => ({ value: p.name, label: p.label }))}
            values={cardProps ?? []} onChange={(v) => onCardProps(v.slice(0, 5))} />
        </div>
        <div className="search a-la-derecha"><Icon name="search" /><input className="input" placeholder={type === 'order' ? 'Buscar PDV, cliente o producto…' : 'Buscar…'} value={search} onChange={(e) => onSearch(e.target.value)} aria-label="Buscar" /></div>
      </div>
      {board.error && <AvisoError mensaje={board.error} reintentar={board.reload} />}
      <div className={`board${!board.data || board.fresh ? '' : ' cargando'}`} aria-busy={board.loading}>
        {(!board.data || esperaProductos) && !board.error && <Cargando />}
        {esperaProductos ? null : porArea ? segmentos.map((s) => (
          <section key={`${s.area ?? 'otras'}-${s.cols[0].value || 'vacio'}`} className={`col-group${s.area ? ` area-${s.area}` : ' sin-area'}`}
            aria-label={s.area ? `${AREAS_PEDIDO[s.area].label}: ${AREAS_PEDIDO[s.area].nota.toLowerCase()}` : undefined}>
            <div className="col-group-head" title={s.area ? `${AREAS_PEDIDO[s.area].label}: ${AREAS_PEDIDO[s.area].nota.toLowerCase()}` : undefined}>
              {/* Solo el área: quién las mueve queda al pasar el mouse. */}
              {s.area && <b>{AREAS_PEDIDO[s.area].label}</b>}
            </div>
            <div className="col-group-cols">{s.cols.map(columna)}</div>
          </section>
        )) : cols.map(columna)}
      </div>
    </>
  );
}
