import { tieneSeccion } from '../../../src/empresa';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useMeta, propOf, UNIDADES, Icon, esOperaciones, type Filter, type ObjectType } from '../lib';
import { Avatar, UnidadBadge } from '../components';
import { CalendarioRango, fechaCorta } from '../Fecha';

// Filtros rápidos, como los de HubSpot: propietarios (varios a la vez) y fechas con rangos listos.
// Se guardan en la vista (`owners`, `dates`, `tags` y `unidades`) y se suman a los filtros avanzados en cada grupo.

type Preset = { key: string; label: string };
const PAST: Preset[] = [
  { key: 'today', label: 'Hoy' }, { key: 'week', label: 'Esta semana' }, { key: 'last7', label: 'Últimos 7 días' },
  { key: 'month', label: 'Este mes' }, { key: 'last_month', label: 'El mes pasado' }, { key: 'last30', label: 'Últimos 30 días' },
  { key: 'last90', label: 'Últimos 90 días' }, { key: 'year', label: 'Este año' }, { key: 'last_year', label: 'El año pasado' },
];
// Además de los rangos listos, cada fecha deja elegir un rango propio entre dos días (pedido de Rodrigo del 15/12/2026), con el
// calendario del Hub. Se guarda en la vista como «rango:AAAA-MM-DD:AAAA-MM-DD» (también desde el conector, vista_guardar).
const RANGO_RE = /^rango:(\d{4}-\d{2}-\d{2}):(\d{4}-\d{2}-\d{2})$/;
export const rangoDe = (key: string | undefined) => { const m = key ? RANGO_RE.exec(key) : null; return m ? { desde: m[1], hasta: m[2] } : null; };
export const claveRango = (desde: string, hasta: string) => `rango:${desde}:${hasta}`;
export const DATE_CHIPS: Record<string, { label: string; presets: Preset[] }> = {
  createdate: { label: 'Fecha de creación', presets: PAST },
  fecha_pedido: { label: 'Fecha de creación', presets: PAST },
  notes_last_updated: {
    label: 'Última actividad',
    presets: [...PAST, { key: 'older30', label: 'Hace más de 30 días o nunca' }, { key: 'older90', label: 'Hace más de 90 días o nunca' }, { key: 'none', label: 'Nunca' }],
  },
  closedate: {
    label: 'Fecha de cierre',
    presets: [
      { key: 'overdue', label: 'Vencida (antes de hoy)' }, { key: 'week', label: 'Esta semana' }, { key: 'month', label: 'Este mes' },
      { key: 'next_month', label: 'El mes que viene' }, { key: 'next30', label: 'Próximos 30 días' }, { key: 'quarter', label: 'Este trimestre' },
      { key: 'last_month', label: 'El mes pasado' }, { key: 'none', label: 'Sin fecha' },
    ],
  },
};
// En Pedidos la fecha de creación es la del pedido en Finnegans (fecha_pedido, «Fecha de creación», 18/12/2026); el alta en
// el Hub (createdate, «Alta en el Hub») sale solo si una vista de antes la tiene elegida, para que no quede un filtro escondido.
export const dateChipsFor = (type: ObjectType, dates?: Record<string, string>) => (type === 'deal' ? ['createdate', 'notes_last_updated', 'closedate']
  : type === 'order' ? ['fecha_pedido', ...(dates?.createdate ? ['createdate'] : []), 'notes_last_updated'] : ['createdate', 'notes_last_updated']);

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

// El rango se calcula cada vez (con la fecha de hoy), así «Este mes» de una vista guardada sigue siendo este mes.
export function presetFilter(prop: string, key: string): Filter | null {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const range = (from: Date, to: Date): Filter => ({ prop, op: 'between', value: ymd(from), high: `${ymd(to)}T23:59:59.999Z` });
  const monday = addDays(today, -((today.getDay() + 6) % 7));
  const first = new Date(today.getFullYear(), today.getMonth(), 1);
  switch (key) {
    case 'today': return range(today, today);
    case 'week': return range(monday, addDays(monday, 6));
    case 'last7': return range(addDays(today, -6), today);
    case 'month': return range(first, new Date(today.getFullYear(), today.getMonth() + 1, 0));
    case 'last_month': return range(new Date(today.getFullYear(), today.getMonth() - 1, 1), new Date(today.getFullYear(), today.getMonth(), 0));
    case 'next_month': return range(new Date(today.getFullYear(), today.getMonth() + 1, 1), new Date(today.getFullYear(), today.getMonth() + 2, 0));
    case 'last30': return range(addDays(today, -29), today);
    case 'last90': return range(addDays(today, -89), today);
    case 'next30': return range(today, addDays(today, 30));
    case 'year': return range(new Date(today.getFullYear(), 0, 1), new Date(today.getFullYear(), 11, 31));
    case 'last_year': return range(new Date(today.getFullYear() - 1, 0, 1), new Date(today.getFullYear() - 1, 11, 31));
    case 'quarter': { const q = Math.floor(today.getMonth() / 3) * 3; return range(new Date(today.getFullYear(), q, 1), new Date(today.getFullYear(), q + 3, 0)); }
    case 'overdue': return { prop, op: 'lt', value: ymd(today) };
    case 'older30': return { prop, op: 'before_days_ago', value: 30 };
    case 'older90': return { prop, op: 'before_days_ago', value: 90 };
    case 'none': return { prop, op: 'unknown' };
    default: {
      const r = rangoDe(key);
      return r ? { prop, op: 'between', value: r.desde, high: `${r.hasta}T23:59:59.999Z` } : null;
    }
  }
}

// Relación de contactos y empresas (relacion.ts, varias a la vez): sin elegir, solo clientes y prospectos; [] = todos.
export const RELACION_OPCIONES: Array<{ key: string; label: string }> = [
  { key: 'cliente', label: 'Clientes y prospectos' }, { key: 'proveedor', label: 'Proveedores' }, { key: 'impresor', label: 'Impresores' }, { key: 'equipo', label: 'Equipo Formas' }, { key: 'otro', label: 'Otros' },
];
export const conRelacion = (type: ObjectType) => type === 'contact' || type === 'company';
export const relacionDe = (type: ObjectType, relacion: string[] | undefined) => (conRelacion(type) ? relacion ?? ['cliente'] : []);
const relacionDefault = (r: string[]) => r.length === 1 && r[0] === 'cliente';

export function quickFilters(owners: string[] | undefined, dates: Record<string, string> | undefined, tags?: string[], unidades?: string[], relacion?: string[]): Filter[] {
  const out: Filter[] = [];
  if (relacion?.length && relacion.length < RELACION_OPCIONES.length) out.push({ prop: '__relacion', op: 'in', values: relacion });
  if (unidades?.length) out.push({ prop: '__unidad', op: 'in', values: unidades });
  if (tags?.length) out.push({ prop: '__tag', op: 'in', values: tags });
  if (owners?.length) out.push(owners.length === 1 && owners[0] === 'none' ? { prop: 'owner_id', op: 'unknown' } : { prop: 'owner_id', op: 'in', values: owners });
  for (const [prop, key] of Object.entries(dates ?? {})) { const f = presetFilter(prop, key); if (f) out.push(f); }
  return out;
}

// El botón de un filtro rápido con su desplegable (también lo usan los filtros propios del Cronograma).
export function Pop({ label, on, children }: { label: ReactNode; on: boolean; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, [open]);
  return (
    <div className="qf" ref={ref}>
      <button className={`btn qf-btn${on ? ' on' : ''}`} aria-expanded={open} onClick={() => setOpen(!open)}>{label}<span className="caret" aria-hidden="true">▾</span></button>
      {open && <div className="popover qf-pop" role="dialog">{children(() => setOpen(false))}</div>}
    </div>
  );
}

// Cobro de los pedidos (saldo pendiente de Finnegans, con IVA): «Saldo pendiente» (queda algo por cobrar) y «Pagado» (nada
// por cobrar), con los mismos colores que las tarjetas. Va como un filtro más de la vista sobre el saldo: mayor que 0, 0 o
// menos, o con dato (las dos). Los pedidos sin dato de Finnegans no entran en ninguna.
export type Cobro = 'pendiente' | 'pagado';
export const SALDO = 'saldo_pendiente_de_pago_mxn';
export const esFiltroCobro = (f: Filter) => f.prop === SALDO && ['gt', 'lte', 'known'].includes(f.op);
export function cobroDe(groups: Filter[][]): Cobro[] {
  const f = groups.flat().find(esFiltroCobro);
  return !f ? [] : f.op === 'gt' ? ['pendiente'] : f.op === 'lte' ? ['pagado'] : ['pendiente', 'pagado'];
}
export function conCobro(groups: Filter[][], cobro: Cobro[]): Filter[][] {
  const sin = groups.map((g) => g.filter((f) => !esFiltroCobro(f))).filter((g) => g.length);
  if (!cobro.length) return sin;
  const f: Filter = cobro.length === 2 ? { prop: SALDO, op: 'known' } : cobro[0] === 'pendiente' ? { prop: SALDO, op: 'gt', value: 0 } : { prop: SALDO, op: 'lte', value: 0 };
  return sin.length ? sin.map((g) => [...g, f]) : [[f]];
}
export const CobroPill = ({ k }: { k: Cobro }) => (k === 'pagado'
  ? <span className="saldo pago"><Icon name="check" size={13} />Pagado</span>
  : <span className="saldo debe">Saldo pendiente</span>);
export function CobroFilter({ value, onChange }: { value: Cobro[]; onChange: (v: Cobro[]) => void }) {
  const opciones: Cobro[] = ['pendiente', 'pagado'];
  return (
    <Pop label={value.length ? <>Cobro{value.map((k) => <CobroPill key={k} k={k} />)}</> : 'Cobro'} on={value.length > 0}>
      {() => (
        <div className="stack" style={{ gap: 0 }}>
          {opciones.map((k) => (
            <label key={k} className="opt"><input type="checkbox" checked={value.includes(k)}
              onChange={() => onChange(value.includes(k) ? value.filter((x) => x !== k) : opciones.filter((x) => x === k || value.includes(x)))} /><CobroPill k={k} /></label>
          ))}
          <div className="small muted" style={{ padding: '4px 10px', maxWidth: 240 }}>Según el saldo de Finnegans (con IVA). Los pedidos sin ese dato no entran.</div>
          {value.length > 0 && <button className="btn sm ghost" style={{ alignSelf: 'flex-start', marginTop: 4 }} onClick={() => onChange([])}>Cualquiera</button>}
        </div>
      )}
    </Pop>
  );
}

// Unidad de negocio (Formas Shop, Corporate, NoEstres): varias a la vez, con su ícono y color. Se usa también en Tareas.
export function UnidadFilter({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const sel = UNIDADES.filter((u) => value.includes(u.key));
  if (!tieneSeccion('deals')) return null;   // las unidades son de Formas
  return (
    <Pop label={sel.length ? <>Unidad{sel.map((u) => <UnidadBadge key={u.key} k={u.key} compact />)}</> : 'Unidad de negocio'} on={sel.length > 0}>
      {() => (
        <div className="stack" style={{ gap: 0 }}>
          {UNIDADES.map((u) => (
            <label key={u.key} className="opt"><input type="checkbox" checked={value.includes(u.key)}
              onChange={() => onChange(value.includes(u.key) ? value.filter((x) => x !== u.key) : [...value, u.key])} /><UnidadBadge k={u.key} /></label>
          ))}
          {value.length > 0 && <button className="btn sm ghost" style={{ alignSelf: 'flex-start', marginTop: 4 }} onClick={() => onChange([])}>Cualquiera</button>}
        </div>
      )}
    </Pop>
  );
}

// Contactos y empresas: con quién es la relación. Arranca en «Clientes y prospectos» (los proveedores, el equipo de Formas
// y los otros no se mezclan); se pueden elegir varios o «Todos».
export function RelacionFilter({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const todos = !value.length;
  const sel = RELACION_OPCIONES.filter((o) => value.includes(o.key));
  const label = todos ? 'Relación: todos' : sel.map((o) => o.label).join(', ');
  return (
    <Pop label={label} on={!relacionDefault(value)}>
      {() => (
        <div className="stack" style={{ gap: 0 }}>
          {RELACION_OPCIONES.map((o) => (
            <label key={o.key} className="opt"><input type="checkbox" checked={todos || value.includes(o.key)}
              onChange={() => {
                const base = todos ? RELACION_OPCIONES.map((x) => x.key) : value;
                const next = base.includes(o.key) ? base.filter((x) => x !== o.key) : [...base, o.key];
                onChange(next.length === RELACION_OPCIONES.length ? [] : next.length ? next : ['cliente']);
              }} />{o.label}</label>
          ))}
          <div className="row" style={{ gap: 4, marginTop: 4 }}>
            {!todos && <button className="btn sm ghost" onClick={() => onChange([])}>Todos</button>}
            {!relacionDefault(value) && <button className="btn sm ghost" onClick={() => onChange(['cliente'])}>Solo clientes</button>}
          </div>
        </div>
      )}
    </Pop>
  );
}

// La fila de filtros, en el mismo orden en todos los módulos (pedido de Rodrigo del 20/11/2026: «las mismas cosas en los
// mismos lugares»): unidad de negocio, la persona (propietario), los filtros propios del módulo (`propios`), las fechas, la
// etiqueta y ver lo terminado (`terminados`); después, «Filtros» (`filtros`). Los controles de vista (agrupar, ordenar,
// colapsar, columnas) no van acá: van en su propia fila, abajo (.toolbar.vista).
// Los filtros avanzados en uso (`chips`) van en un renglón propio, abajo, y «Borrar todo» al final de ese renglón; si no hay
// ninguno, «Borrar todo» va pegado a «Filtros» (pedido de Rodrigo del 20/11/2026: que no quede suelto en un renglón propio).
export function QuickFilterBar({ type, owners, dates, tags, unidades, relacion, onOwners, onDates, onTags, onUnidades, onRelacion, onClear, extra, propios, terminados, filtros, chips }: {
  type: ObjectType; owners: string[]; dates: Record<string, string>; tags: string[]; unidades: string[]; relacion?: string[];
  onOwners: (o: string[]) => void; onDates: (d: Record<string, string>) => void; onTags: (t: string[]) => void; onUnidades: (u: string[]) => void;
  onRelacion?: (r: string[]) => void; onClear: () => void; extra?: boolean; propios?: ReactNode; terminados?: ReactNode; filtros?: ReactNode; chips?: ReactNode[];
}) {
  const { meta } = useMeta();
  const sinDueno = type === 'order' ? 'Sin comercial' : 'Sin asignar';
  const name = (v: string) => (v === 'me' ? 'Yo' : v === 'none' ? sinDueno : meta.users.find((u) => String(u.id) === v)?.name ?? v);
  // La etiqueta de la propiedad: en Pedidos, «Comercial» (10/12/2026); en el resto, «Propietario».
  const ownerTxt = propOf(meta, type, 'owner_id')?.label ?? 'Propietario';
  const ownerLabel = owners.length ? `${ownerTxt}: ${owners.slice(0, 2).map(name).join(', ')}${owners.length > 2 ? ` +${owners.length - 2}` : ''}` : ownerTxt;
  const toggle = (v: string) => onOwners(owners.includes(v) ? owners.filter((x) => x !== v) : [...owners, v]);
  const rel = relacionDe(type, relacion);
  const any = owners.length > 0 || Object.keys(dates).length > 0 || tags.length > 0 || unidades.length > 0 || extra || (conRelacion(type) && !relacionDefault(rel));
  const typeTags = meta.tags?.filter((t) => t.object_type === type) ?? [];
  const tagName = (v: string) => typeTags.find((t) => String(t.id) === v)?.name ?? v;
  const borrar = <button type="button" className="btn ghost qf-clear" onClick={onClear} title="Saca todos los filtros">Borrar todo</button>;
  return (
    <>
      <UnidadFilter value={unidades} onChange={onUnidades} />
      <Pop label={ownerLabel} on={owners.length > 0}>
        {() => (
          <div className="stack" style={{ gap: 0, maxHeight: 320, overflow: 'auto' }}>
            {[{ v: 'me', l: 'Yo', u: meta.me }, { v: 'none', l: sinDueno, u: null }, ...meta.users.filter((u) => u.active).map((u) => ({ v: String(u.id), l: u.name, u }))].map(({ v, l, u }) => (
              <label key={v} className="opt"><input type="checkbox" checked={owners.includes(v)} onChange={() => toggle(v)} />{u && <Avatar name={u.name} photo={u.photo_url} size="xs" />}{l}</label>
            ))}
            {owners.length > 0 && <button className="btn sm ghost" style={{ alignSelf: 'flex-start', marginTop: 4 }} onClick={() => onOwners([])}>Cualquiera</button>}
          </div>
        )}
      </Pop>
      {/* Producción y Logística ven en Empresas solo proveedores e impresores (el servidor filtra): sin el filtro de relación. */}
      {conRelacion(type) && onRelacion && !esOperaciones(meta.me) && <RelacionFilter value={rel} onChange={onRelacion} />}
      {propios}
      {dateChipsFor(type, dates).map((prop) => <FechaChip key={prop} type={type} prop={prop} value={dates[prop]}
        onChange={(k) => { const d = { ...dates }; if (k) d[prop] = k; else delete d[prop]; onDates(d); }} />)}
      {typeTags.length > 0 && (
        <Pop label={tags.length ? `Etiqueta: ${tags.slice(0, 2).map(tagName).join(', ')}${tags.length > 2 ? ` +${tags.length - 2}` : ''}` : 'Etiqueta'} on={tags.length > 0}>
          {() => (
            <div className="stack" style={{ gap: 0 }}>
              {typeTags.map((t) => (
                <label key={t.id} className="opt"><input type="checkbox" checked={tags.includes(String(t.id))} onChange={() => onTags(tags.includes(String(t.id)) ? tags.filter((x) => x !== String(t.id)) : [...tags, String(t.id)])} />
                  <span className="tag-dot" style={{ background: t.color }} />{t.name}</label>
              ))}
            </div>
          )}
        </Pop>
      )}
      {terminados}
      {(filtros || (any && !chips?.length)) && <span className="qf-fin">{filtros}{any && !chips?.length && borrar}</span>}
      {!!chips?.length && <div className="bar-chips" role="group" aria-label="Filtros activos">{chips}{borrar}</div>}
    </>
  );
}

// Una fecha de los filtros rápidos: «Todas las fechas» (sin filtro, lo de por defecto), los rangos listos y, abajo, «Elegir
// fechas…» con el calendario de rango. Sin filtro el botón lo dice («Fecha de creación: todas»; pedido de Rodrigo del 16/12/2026).
function FechaChip({ type, prop, value, onChange }: { type: ObjectType; prop: string; value: string | undefined; onChange: (k: string | null) => void }) {
  const { meta } = useMeta();
  const chip = DATE_CHIPS[prop];
  const cur = chip.presets.find((p) => p.key === value);
  const rango = rangoDe(value);
  const label = propOf(meta, type, prop)?.label ?? chip.label;
  const txt = cur ? cur.label : rango ? (rango.desde === rango.hasta ? fechaCorta(rango.desde) : `${fechaCorta(rango.desde)} al ${fechaCorta(rango.hasta)}`) : null;
  return (
    <Pop label={`${label}: ${txt ?? 'todas'}`} on={!!txt}>
      {(close) => <FechaOpciones chip={chip} cur={cur?.key} rango={rango} onChange={onChange} close={close} />}
    </Pop>
  );
}

function FechaOpciones({ chip, cur, rango, onChange, close }: {
  chip: { presets: Preset[] }; cur?: string; rango: { desde: string; hasta: string } | null; onChange: (k: string | null) => void; close: () => void;
}) {
  const [elegir, setElegir] = useState(!!rango);
  return (
    <div className="stack" style={{ gap: 0 }}>
      {/* Con el calendario abierto, los rangos listos se esconden (así el menú no se va de la pantalla) y «Rangos listos» vuelve. */}
      {elegir ? (
        <>
          <div className="opt" role="button" onClick={() => setElegir(false)}><Icon name="chevron" size={14} />Rangos listos</div>
          <div className="qf-rango">
            <CalendarioRango valor={rango} onElegir={(r) => { onChange(claveRango(r.desde, r.hasta)); close(); }} onCerrar={close} />
          </div>
        </>
      ) : (
        <>
          <div className={`opt${!cur && !rango ? ' on' : ''}`} role="option" aria-selected={!cur && !rango} onClick={() => { onChange(null); close(); }}>Todas las fechas</div>
          {chip.presets.map((p) => (
            <div key={p.key} className={`opt${cur === p.key ? ' on' : ''}`} role="option" aria-selected={cur === p.key}
              onClick={() => { onChange(p.key); close(); }}>{p.label}</div>
          ))}
          <div className={`opt${rango ? ' on' : ''}`} role="option" aria-selected={!!rango} onClick={() => setElegir(true)}>
            <Icon name="calendar" size={14} />{rango ? `Elegir fechas… (${fechaCorta(rango.desde)} al ${fechaCorta(rango.hasta)})` : 'Elegir fechas…'}
          </div>
        </>
      )}
    </div>
  );
}
