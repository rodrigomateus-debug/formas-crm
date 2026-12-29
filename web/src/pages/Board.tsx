import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { BotonColapsar, hayAbiertos } from '../vistaControles';
import { Link } from 'react-router-dom';
import {
  http, qs, useMeta, useToast, useAsync, olvidarMemoria, fmtMoney, fmtDate, fmtRelative, recordUrl, userName, Icon, Cargando, AvisoError, missingFor, faltaDato, formatValue, propOf, safeUrl, ACTIVITY_LABEL, TagChips,
  type Activity, type CrmRecord, type Stage, type Pipeline, type Property, type Filter,
} from '../lib';
import { ChatDarwin, ChatWhatsApp, Modal, PropertyInput, UserAvatar, telDeDarwin } from '../components';
import { Select } from '../Select';
import { CotizadosTarjeta, type Cotizado } from './Cotizados';
import { useProductosAbiertos } from './PedidosProductos';
import { siGano } from '../Chispin';

// Lo que el servidor agrega a cada tarjeta: contacto y empresa asociados y la próxima actividad.
export interface CardInfo { contact?: { id: number; name: string; phone?: string | null }; company?: { id: number; name: string; domain?: string | null }; next?: { type: string; subject: string; at: string } }
type Card = CrmRecord & { card?: CardInfo; cotizados?: Cotizado[] };
interface Column { stage: Stage; total: number; amount: number; weighted: number; deals: Card[] }

// «Ordenar por» del tablero (como en HubSpot). Se guarda en la vista junto con el orden de la tabla.
export const BOARD_SORTS: Array<[string, string]> = [
  ['hs_lastmodifieddate', 'Última modificación'], ['closedate', 'Fecha de cierre'], ['amount', 'Monto'],
  ['createdate', 'Fecha de creación'], ['notes_last_updated', 'Última actividad'], ['hs_v2_date_entered_current_stage', 'Entrada a la etapa'],
];

// Columnas achicadas de cada tablero, recordadas en este navegador.
export function useCollapsed(key: string) {
  const load = () => { try { return new Set<string>(JSON.parse(localStorage.getItem(key) ?? '[]')); } catch { return new Set<string>(); } };
  const [set, setSet] = useState<Set<string>>(load);
  useEffect(() => { setSet(load()); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [key]);
  const toggle = (id: string) => setSet((cur) => {
    const next = new Set(cur);
    next.has(id) ? next.delete(id) : next.add(id);
    try { localStorage.setItem(key, JSON.stringify([...next])); } catch { /* ignorar */ }
    return next;
  });
  return [set, toggle] as const;
}

// «Colapsar vacías» (pedido de Rodrigo del 13/11/2026), opcional y guardado con la vista. Prendido, el tablero se
// ordena solo por el conteo: las columnas con 0 se ven angostas y las que tienen algo, abiertas (aunque antes se hayan
// achicado a mano). Es dinámico: en cuanto una recibe algo (se arrastra una tarjeta, cambia un filtro) se abre sola, y
// si se vacía vuelve a cerrarse. Igual se puede abrir o cerrar cualquiera con un clic; eso dura hasta que cambie si está
// vacía o no, se toque el botón o se salga de la pantalla. Apagado, vale el colapso a mano de siempre (useCollapsed).
export function useColapso(key: string, vacias: boolean) {
  const [manual, toggleManual] = useCollapsed(key);
  // Clics con el botón prendido: «id:vacía» → la columna se invierte respecto de lo automático mientras siga igual.
  const [invertidas, setInvertidas] = useState<Set<string>>(new Set());
  useEffect(() => { setInvertidas(new Set()); }, [vacias, key]);
  const llave = (id: string, total: number) => `${id}:${total === 0 ? 1 : 0}`;
  const cerrada = (id: string, total: number) => (vacias ? (total === 0) !== invertidas.has(llave(id, total)) : manual.has(id));
  const alternar = (id: string, total: number) => (vacias
    ? setInvertidas((s) => { const n = new Set(s); const k = llave(id, total); n.has(k) ? n.delete(k) : n.add(k); return n; })
    : toggleManual(id));
  return { cerrada, alternar };
}

// El botón del tablero para prenderlo o apagarlo: «Colapsar vacías» o, si ya está prendido, «Expandir vacías». Sigue a lo
// elegido (se guarda con la vista), no a una columna abierta o cerrada a mano.
export function BotonVacias({ value, onChange }: { value: boolean; onChange?: (v: boolean) => void }) {
  return <BotonColapsar abierto={!value} onChange={onChange && ((abrir) => onChange(!abrir))} que="vacías" icon="columns"
    title={value ? 'Las columnas con 0 se ven angostas y las que tienen algo, abiertas; se acomodan solas. Clic para volver a como estaban.' : 'Achicar las columnas con 0 y abrir las que tienen algo (se acomodan solas). Se guarda con la vista.'} />;
}

export function SortPick({ type, sort, dir, onSort }: { type: 'deal' | 'contact' | 'company' | 'order'; sort?: string; dir?: 'asc' | 'desc'; onSort: (sort: string, dir: 'asc' | 'desc') => void }) {
  const { meta } = useMeta();
  const opts = type === 'deal' ? BOARD_SORTS : BOARD_SORTS.filter(([k]) => ['hs_lastmodifieddate', 'createdate', 'notes_last_updated'].includes(k));
  const cur = sort ?? 'hs_lastmodifieddate';
  const all = opts.some(([k]) => k === cur) ? opts : [...opts, [cur, propOf(meta, type, cur)?.label ?? cur] as [string, string]];
  return (
    <div className="row" style={{ gap: 4 }}>
      <Select className="input sm orden-select" style={{ width: 220 }} value={cur} aria-label="Ordenar por" onChange={(e) => onSort(e.target.value, dir ?? 'desc')}>
        {all.map(([k, l]) => <option key={k} value={k}>Ordenar: {l}</option>)}
      </Select>
      <button className="btn sm icon" style={{ width: 32 }} title={dir === 'asc' ? 'De menor a mayor' : 'De mayor a menor'} aria-label="Cambiar el sentido del orden"
        onClick={() => onSort(cur, dir === 'asc' ? 'desc' : 'asc')}>{dir === 'asc' ? '↑' : '↓'}</button>
    </div>
  );
}

// Tablero de negocios por pipeline: arrastrar una tarjeta a otra columna cambia la etapa.
export default function Board({ pipelineId, q, groups, sort, dir, onSort, tools, search, onSearch, openId, onOpen, reloadKey, selected, onSelect, onTotal, onResumen, onCreate, vacias = false, onVacias, closedDays = 0 }: {
  vacias?: boolean; onVacias?: (v: boolean) => void;
  pipelineId: string; q: string; groups?: Filter[][]; sort?: string; dir?: 'asc' | 'desc'; onSort: (sort: string, dir: 'asc' | 'desc') => void;
  tools?: ReactNode; search: string; onSearch: (s: string) => void; closedDays?: number;
  openId?: number | null; onOpen?: (id: number, compose?: Activity['type']) => void; reloadKey?: number;
  selected?: Set<number>; onSelect?: (id: number) => void; onTotal?: (n: number) => void; onResumen?: (r: ReactNode) => void; onCreate?: (defaults: Record<string, unknown>) => void;
}) {
  const { meta } = useMeta();
  const toast = useToast();
  const [dragId, setDragId] = useState<number | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [ask, setAsk] = useState<{ deal: CrmRecord; stage: Stage; missing: string[] } | null>(null);
  const [loadingMore, setLoadingMore] = useState<string | null>(null);
  const colapso = useColapso(`crm.board.collapsed.${pipelineId}`, vacias);
  const productos = useProductosAbiertos('crm.negocios.tablero.productos');
  const params = { pipeline: pipelineId, q, closed_days: closedDays, groups: groups?.length ? groups : undefined, sort, dir };
  const url = `/board${qs(params)}`;
  const board = useAsync(() => http<{ pipeline: Pipeline; columns: Column[] }>('GET', url),
    [pipelineId, q, closedDays, JSON.stringify(groups ?? []), sort, dir, reloadKey], url);
  const [cols, setCols] = useState<Column[]>([]);
  const pipe = meta.pipelines.find((p) => p.id === pipelineId);
  const cardProps = useMemo(() => (pipe?.config.card_props?.length ? pipe.config.card_props : ['amount', 'closedate']), [pipe]);
  // Las tarjetas no se vuelven a dibujar si no cambiaron: lo que hacen al tocarlas lo leen de acá.
  const acciones = useRef<CardActions>({});
  acciones.current = { onOpen, onSelect, setDragId };
  // Cada respuesta del tablero es una versión nueva: una página de «Cargar más» que llega tarde no se suma a otra consulta.
  const version = useRef(0);
  useEffect(() => { version.current++; setLoadingMore(null); if (board.data) setCols(board.data.columns); }, [board.data]);
  const conProds = cols.flatMap((c) => (colapso.cerrada(c.stage.id, c.total) ? [] : c.deals.filter((d) => d.cotizados?.length)));
  const prodsAbiertos = hayAbiertos(conProds, productos.abierto, !productos.cerrados);
  const sum = cols.reduce((a, c) => ({ n: a.n + c.total, amount: a.amount + c.amount, weighted: a.weighted + c.weighted }), { n: 0, amount: 0, weighted: 0 });
  useEffect(() => { if (board.data) onTotal?.(sum.n); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [sum.n, board.data]);
  // Total y ponderado, en la barra de abajo al lado de cuántos negocios hay: un solo lugar (pedido de Rodrigo del 10/12/2026).
  useEffect(() => {
    if (board.data) onResumen?.(<><span className="sep">·</span>Total <b className="num">{fmtMoney(sum.amount) || '$ 0'}</b><span className="sep">·</span>Ponderado <b className="num">{fmtMoney(sum.weighted) || '$ 0'}</b></>);
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [sum.amount, sum.weighted, board.data]);
  useEffect(() => () => onResumen?.(null), []); // eslint-disable-line react-hooks/exhaustive-deps

  const move = async (dealId: number, stage: Stage, extra: Record<string, unknown> = {}) => {
    const from = cols.find((c) => c.deals.some((d) => d.id === dealId));
    const deal = from?.deals.find((d) => d.id === dealId);
    if (!from || !deal || from.stage.id === stage.id) return;
    // Lo que la etapa pide para entrar (por ejemplo, el motivo al perder), como las propiedades condicionales de HubSpot.
    const missing = missingFor(stage, { ...deal.props, ...extra }, extra);
    if (missing.length) { setAsk({ deal, stage, missing }); return; }
    const amt = Number(deal.props.amount || 0);
    setCols((cs) => cs.map((c) => c.stage.id === from.stage.id
      ? { ...c, deals: c.deals.filter((d) => d.id !== dealId), total: c.total - 1, amount: c.amount - amt, weighted: c.weighted - amt * c.stage.probability }
      : c.stage.id === stage.id ? {
        ...c, deals: [{ ...deal, props: { ...deal.props, dealstage: stage.id, hs_v2_date_entered_current_stage: new Date().toISOString() } }, ...c.deals],
        total: c.total + 1, amount: c.amount + amt, weighted: c.weighted + amt * c.stage.probability,
      } : c));
    try {
      await http('PATCH', `/records/deal/${dealId}`, { props: { dealstage: stage.id, ...extra } });
      olvidarMemoria('/board');
      toast(`«${deal.name}» pasó a ${stage.label}`);
      siGano(from.stage, stage, deal, extra);
    } catch (e) {
      const missing = (e as Error & { data?: { missing?: string[] } }).data?.missing;
      if (missing?.length) setAsk({ deal, stage, missing }); else toast((e as Error).message, true);
      board.reload();
    }
  };

  // «Cargar más»: las siguientes tarjetas de esa columna, con el mismo filtro y orden.
  const loadMore = async (c: Column) => {
    const pedido = version.current;
    setLoadingMore(c.stage.id);
    try {
      const r = await http<{ deals: Card[] }>('GET', `/board${qs({ ...params, stage: c.stage.id, offset: c.deals.length })}`);
      if (version.current !== pedido) return;
      setCols((cs) => cs.map((x) => (x.stage.id === c.stage.id ? { ...x, deals: [...x.deals, ...r.deals.filter((d) => !x.deals.some((y) => y.id === d.id))] } : x)));
    } catch (e) { if (version.current === pedido) toast((e as Error).message, true); }
    finally { if (version.current === pedido) setLoadingMore(null); }
  };

  const drop = (c: Column) => ({
    onDragOver: (e: React.DragEvent) => { e.preventDefault(); setOver(c.stage.id); },
    onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver((o) => (o === c.stage.id ? null : o)); },
    onDrop: (e: React.DragEvent) => { e.preventDefault(); setOver(null); if (dragId) move(dragId, c.stage); setDragId(null); },
  });

  return (
    <>
      {/* Filtros arriba; los controles de vista (ordenar, colapsar) y el buscador, en su propia fila (los totales, en la barra de abajo). «Cerrados: N días» va
          con los filtros, en el lugar de «ver terminados» (lo arma ObjectIndex). */}
      <div className="toolbar">
        {tools}
      </div>
      <div className="toolbar vista">
        <SortPick type="deal" sort={sort} dir={dir} onSort={onSort} />
        {conProds.length > 0 && <BotonColapsar abierto={prodsAbiertos} onChange={(abrir) => productos.todos(abrir, conProds)} que="productos"
          title={prodsAbiertos ? 'Tarjetas compactas, solo con las fotos' : 'Mostrar en cada tarjeta los productos cotizados'} />}
        <BotonVacias value={vacias} onChange={onVacias} />
        <div className="search a-la-derecha"><Icon name="search" /><input className="input" placeholder="Buscar negocios…" aria-label="Buscar" value={search} onChange={(e) => onSearch(e.target.value)} /></div>
      </div>
      {board.error && <AvisoError mensaje={board.error} reintentar={board.reload} />}
      <div className={`board${!board.data || board.fresh ? '' : ' cargando'}`} aria-busy={board.loading}>
        {!board.data && !board.error && <Cargando />}
        {cols.map((c) => (colapso.cerrada(c.stage.id, c.total) ? (
          <div key={c.stage.id} className={`col collapsed${over === c.stage.id ? ' over' : ''}`} {...drop(c)} onClick={() => colapso.alternar(c.stage.id, c.total)}
            title={`${c.stage.label}: ${c.total} · ${fmtMoney(c.amount) || '$ 0'}. Clic para expandir.`} role="button" tabIndex={0}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
            aria-label={`Expandir la columna ${c.stage.label}`}>
            <Icon name="chevron" size={14} />
            <span className="n num">{c.total}</span>
            <span className="vlabel">{c.stage.label}</span>
          </div>
        ) : (
          <div key={c.stage.id} className={`col${over === c.stage.id ? ' over' : ''}`} {...drop(c)}>
            <div className="col-head">
              <div className="t">
                <span className="ellipsis">{c.stage.label}</span><span className="n num">{c.total}</span>
                {onCreate && <button className="col-fold" title={`Crear un negocio en «${c.stage.label}»`} aria-label={`Crear un negocio en ${c.stage.label}`} onClick={() => onCreate({ pipeline: pipelineId, dealstage: c.stage.id })}><Icon name="plus" size={14} /></button>}
                <button className="col-fold" title="Colapsar la columna" aria-label={`Colapsar la columna ${c.stage.label}`} onClick={() => colapso.alternar(c.stage.id, c.total)}><Icon name="chevron" size={14} /></button>
              </div>
              <div className="prob" title={`Probabilidad ${Math.round(c.stage.probability * 100)}%`}><i style={{ width: `${c.stage.probability * 100}%` }} /></div>
            </div>
            <div className="col-body">
              {c.deals.map((d) => <DealCard key={d.id} d={d} cardProps={cardProps} on={openId === d.id} dragging={dragId === d.id}
                sel={!!selected?.has(d.id)} selecting={!!selected?.size} canSelect={!!onSelect} acciones={acciones}
                prodsAbiertos={!!d.cotizados?.length && productos.abierto(d)} onProds={productos.alternar} />)}
              {c.total > c.deals.length && (
                <button className="btn sm ghost more" disabled={loadingMore === c.stage.id} onClick={() => loadMore(c)}>
                  {loadingMore === c.stage.id ? 'Cargando…' : `Cargar más (quedan ${(c.total - c.deals.length).toLocaleString('es-AR')})`}
                </button>
              )}
            </div>
            <div className="col-foot">
              <div><b className="num">{fmtMoney(c.amount) || '$ 0'}</b> <span className="muted">total</span></div>
              <div><span className="num">{fmtMoney(c.weighted) || '$ 0'}</span> <span className="muted">ponderado ({Math.round(c.stage.probability * 100)}%)</span></div>
            </div>
          </div>
        )))}
      </div>
      {ask && <StageProps deal={ask.deal} stage={ask.stage} missing={ask.missing} onClose={() => setAsk(null)} onSave={(extra) => { const a = ask; setAsk(null); move(a.deal.id, a.stage, extra); }} />}
    </>
  );
}

// Tarjeta de negocio, como en HubSpot: datos del pipeline, con quién es, la próxima actividad, propietario,
// días en la etapa y atajos (Darwin, nota, tarea).
export interface CardActions { onOpen?: (id: number, compose?: Activity['type']) => void; onSelect?: (id: number) => void; setDragId?: (id: number | null) => void }

const DealCard = memo(function DealCard({ d, cardProps, on, dragging, sel, selecting, canSelect, acciones, prodsAbiertos, onProds }: {
  d: Card; cardProps: string[]; on: boolean; dragging: boolean; sel: boolean; selecting: boolean; canSelect: boolean; acciones: { current: CardActions }; prodsAbiertos: boolean; onProds: (id: number) => void;
}) {
  const { meta } = useMeta();
  const onOpen = (id: number, t?: Activity['type']) => acciones.current.onOpen?.(id, t);
  const onSelect = canSelect ? (id: number) => acciones.current.onSelect?.(id) : undefined;
  const day = 86_400_000;
  // Última actividad: nunca vacía (cargar el negocio ya es actividad); si faltara, la fecha de creación.
  const ultima = d.props.notes_last_updated || d.props.createdate;
  const stale = ultima && Date.now() - Date.parse(ultima) > 14 * day;
  const entered = d.props.hs_v2_date_entered_current_stage ? Date.parse(d.props.hs_v2_date_entered_current_stage) : NaN;
  const days = Number.isNaN(entered) ? null : Math.max(0, Math.floor((Date.now() - entered) / day));
  const next = d.card?.next;
  const late = next && Date.parse(next.at) < Date.now();
  const darwin = safeUrl(d.props.link_a_darwin);
  const owner = userName(meta, d.props.owner_id);
  const contacto = d.card?.contact?.name;
  const empresa = d.card?.company?.name;
  const act = (e: React.MouseEvent, t: Activity['type']) => { e.stopPropagation(); onOpen?.(d.id, t); };
  return (
    <div className={`card${dragging ? ' dragging' : ''}${on ? ' on' : ''}${sel ? ' sel' : ''}`} draggable
      onClick={(e) => (onSelect && (e.metaKey || e.ctrlKey || e.shiftKey || selecting) ? onSelect(d.id) : onOpen?.(d.id))}
      onDragStart={(e) => { acciones.current.setDragId?.(d.id); e.dataTransfer.effectAllowed = 'move'; }} onDragEnd={() => acciones.current.setDragId?.(null)}>
      {onSelect && <input type="checkbox" className="card-check" checked={sel} aria-label={`Seleccionar ${d.name}`} onClick={(e) => e.stopPropagation()} onChange={() => onSelect(d.id)} />}
      <Link className="t" to={recordUrl('deal', d.id)} draggable={false} onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) e.preventDefault(); }}>{d.name}</Link>
      <TagChips meta={meta} ids={d.tags} small />
      {cardProps.map((k) => {
        if (k === 'link_a_darwin') return null;
        const v = k === 'amount' ? fmtMoney(d.props.amount, d.props.deal_currency_code) || 'Sin monto' : formatValue(meta, 'deal', k, d.props[k], d.props);
        if (!v) return null;
        return <div key={k} className="meta"><span className={k === 'amount' ? 'amount num' : 'ellipsis'} title={propOf(meta, 'deal', k)?.label}>{k === 'closedate' ? `Cierre ${v}` : v}</span></div>;
      })}
      {/* Con quién es: contacto y empresa, cada uno en su renglón y dicho si falta (pedido de Rodrigo del 17/11/2026). */}
      <div className={`meta${contacto ? '' : ' falta'}`} title="Contacto asociado"><Icon name="contact" size={13} /><span className="ellipsis">{contacto || 'Sin contacto asociado'}</span></div>
      <div className={`meta${empresa ? '' : ' falta'}`} title="Empresa asociada"><LogoEmpresa domain={d.card?.company?.domain} /><span className="ellipsis">{empresa || 'Sin empresa asociada'}</span></div>
      {/* La próxima actividad solo si hay una; si no, no se dice nada. */}
      {next && (
        <div className={`next${late ? ' late' : ''}`} title={`Próxima ${ACTIVITY_LABEL[next.type as Activity['type']]?.toLowerCase() ?? 'actividad'}`}>
          <Icon name={next.type === 'meeting' ? 'meeting' : 'task'} size={13} /><span className="ellipsis grow">{next.subject || ACTIVITY_LABEL[next.type as Activity['type']]}</span><span className="num">{fmtDate(next.at)}</span>
        </div>
      )}
      <div className="meta">
        <UserAvatar id={d.props.owner_id} />
        <span className="ellipsis grow" title="Propietario">{owner || 'Sin propietario'}</span>
        {days != null && <span className="days" title="Días en esta etapa">{days} d</span>}
      </div>
      <div className="card-actions">
        <button className="btn ghost sm icon" title="Registrar una nota" aria-label={`Nota en ${d.name}`} onClick={(e) => act(e, 'note')}><Icon name="note" size={14} /></button>
        <button className="btn ghost sm icon" title="Escribir un mail" aria-label={`Mail en ${d.name}`} onClick={(e) => act(e, 'email')}><Icon name="email" size={14} /></button>
        <button className="btn ghost sm icon" title="Crear una tarea" aria-label={`Tarea en ${d.name}`} onClick={(e) => act(e, 'task')}><Icon name="task" size={14} /></button>
        {/* Chat: en Darwin (si el cliente habló con Darwin) y directo por WhatsApp con su celular. */}
        {darwin && <ChatDarwin url={darwin} className="btn sm" compacto />}
        <ChatWhatsApp phone={d.card?.contact?.phone || telDeDarwin(darwin)} quien={d.card?.contact?.name} className="btn sm" compacto />
        <span className={`grow small${stale ? ' stale' : ' muted'}`} style={{ textAlign: 'right' }}
          title={`${stale ? 'Inactivo hace más de 14 días' : 'Última actividad'}${ultima ? `: ${fmtRelative(ultima)}` : ''}`}>
          {stale && <Icon name="timer" size={12} />} {ultima ? fmtRelative(ultima, true) : ''}
        </span>
      </div>
      <CotizadosTarjeta productos={d.cotizados} nombre={d.name} abierto={prodsAbiertos} onToggle={() => onProds(d.id)} />
    </div>
  );
});

// El logo de la empresa (el favicon de su dominio) en la tarjeta; si no tiene dominio o no hay imagen, el iconito.
const sinLogo = new Set<string>();
function LogoEmpresa({ domain }: { domain?: string | null }) {
  const src = domain ? `/api/favicon/${encodeURIComponent(domain.trim().toLowerCase())}` : '';
  const [falla, setFalla] = useState(() => !src || sinLogo.has(src));
  useEffect(() => { setFalla(!src || sinLogo.has(src)); }, [src]);
  if (falla) return <Icon name="company" size={13} />;
  return <img className="logo-empresa" src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => { sinLogo.add(src); setFalla(true); }} />;
}

// Antes de mover un negocio a una etapa que pide datos (motivo de pérdida, monto…), se piden en un cuadro.
export function StageProps({ deal, stage, missing, onClose, onSave }: { deal: CrmRecord; stage: Stage; missing: string[]; onClose: () => void; onSave: (extra: Record<string, unknown>) => void }) {
  const { meta } = useMeta();
  const props = missing.map((m) => propOf(meta, 'deal', m)).filter(Boolean) as Property[];
  const lost = !!stage.is_closed && !stage.is_won;   // is_closed es 0/1: sin el !! se veía un «0» suelto en la ventana
  const detail = propOf(meta, 'deal', 'closed_lost_reason');
  const [vals, setVals] = useState<Record<string, unknown>>({});
  // Lo opcional (ask_props) se puede dejar vacío: se manda igual con su clave, así no se vuelve a preguntar.
  const opcional = (p: Property) => !(stage.config?.required_props ?? []).includes(p.name) && (stage.config?.ask_props ?? []).includes(p.name);
  const soloOpcionales = props.length > 0 && props.every(opcional);
  const ready = props.every((p) => opcional(p) || !faltaDato(p.name, vals[p.name]));
  const guardar = () => onSave({ ...Object.fromEntries(props.filter(opcional).map((p) => [p.name, ''])), ...vals });
  return (
    <Modal title={`${stage.label}: ${deal.name}`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancelar</button>
      <button className="btn primary" disabled={!ready} onClick={guardar}>{soloOpcionales && props.every((p) => faltaDato(p.name, vals[p.name])) ? 'Seguir sin cargarlo' : 'Guardar'}</button>
    </>}>
      <p className="muted small" style={{ margin: 0 }}>{soloOpcionales ? `Al pasar a «${stage.label}», si ya lo tenés:` : `Para pasar a «${stage.label}» hay que completar:`}</p>
      {props.map((p, i) => {
        // La selección múltiple son casillas con su propio texto: dentro de un <label> tocar el título marcaba la primera.
        const Campo = p.type === 'multienum' ? 'div' : 'label';
        return <Campo key={p.name} className="field">{p.label}{opcional(p) ? <span className="muted small"> (opcional){p.description ? ` · ${p.description}` : ''}</span> : ' *'}<PropertyInput prop={p} type="deal" value={vals[p.name]} onChange={(v) => setVals((x) => ({ ...x, [p.name]: v }))} autoFocus={i === 0} registroId={deal.id} /></Campo>;
      })}
      {lost && detail && !missing.includes('closed_lost_reason') && (
        <label className="field">{detail.label}<PropertyInput prop={detail} type="deal" value={vals.closed_lost_reason} onChange={(v) => setVals((x) => ({ ...x, closed_lost_reason: v }))} /></label>
      )}
    </Modal>
  );
}
