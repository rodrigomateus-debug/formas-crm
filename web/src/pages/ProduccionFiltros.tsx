import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../lib';
import { EstadoClickup, InputNumero, nombreEstado } from '../components';
import { useFloating } from '../Select';
import { CalendarioRango, isoDia } from '../Fecha';
import { FAMILIAS, SUBFAMILIAS, subcategoriaDe } from '../iconosProducto';

// Filtros por columna de Producción (pedido de Rodrigo del 12/11/2026): cada columna de la lista tiene el suyo (el embudo
// del encabezado) y también se agregan desde «+ Filtro» (sirve en el tablero). Filtran PRODUCTOS: se ven solo los que
// cumplen, cada uno con su PDV; los PDV que se quedan sin productos no se ven. Se guardan en las vistas.
// La fecha de creación (pedido de Rodrigo del 19/11/2026) es del PDV, no de sus productos: filtra PDV enteros
// (cumpleCreado), con rangos hacia atrás (últimos 7 o 30 días, este mes).
// Desde el 16/12/2026 (pedido de Rodrigo: todas las listas abren con todas las fechas) sin elegir nada son todas las fechas
// (CREADO_BASE = 'todo'; del 10/12 al 16/12 fueron los últimos 90 días). «Ver entregados» trae los entregados del rango
// elegido (limitesCreado); sin rango, todos. Tiene su botón propio en la barra (FiltroCreado) y no va entre los chips de «Filtros».
// La familia y la subfamilia (pedido de Rodrigo del 23/11/2026) salen del nombre del producto, con la misma clasificación
// que usan las consultas de Darwin y Chispín (iconosProducto.ts): Drinkware → Botella, Termo…; Textil → Remera, Gorra…
// Con una familia elegida, la subfamilia ofrece solo las de esa familia.

export type Rango = '' | 'vencidas' | 'hoy' | 'semana' | 'proximos' | 'ultimos7' | 'ultimos30' | 'ultimos90' | 'ultimos180' | 'ultimos365' | 'mes' | 'anio_pasado' | 'con' | 'sin' | 'todo' | { desde?: string; hasta?: string };
export interface FiltrosCol {
  familia?: string[];      // del nombre del producto (iconosProducto.ts)
  subfamilia?: string[];   // el tipo: «Botella», «Mochila»…
  estado?: string[];
  cantidad?: { min?: number | null; max?: number | null };
  proveedor?: string[];   // id de la opción de ClickUp; '' = sin proveedor
  impresor?: string[];
  entrega_real?: Rango; ingreso_proveedor?: Rango; retiro_proveedor?: Rango; egreso_impresor?: Rango; retiro_impresor?: Rango; ingreso_impresor?: Rango;
  creado?: Rango;   // del PDV; sin elegir, CREADO_BASE
  entrega?: Rango;  // del PDV: sus entregas reales o, si no tiene, la pactada (pedido de Rodrigo del 10/12/2026; fechasEntrega)
}
// Los filtros del PDV entero (no de sus productos): tienen su botón en la barra y no van entre los chips de «Filtros».
const DEL_PDV: ColFiltro[] = ['creado', 'entrega'];
// La fecha de creación por defecto: todas las fechas (pedido de Rodrigo del 16/12/2026; antes, los últimos 90 días).
export const CREADO_BASE: Rango = 'todo';
export const creadoDe = (f: FiltrosCol): Rango => f.creado || CREADO_BASE;
export type ColFiltro = keyof FiltrosCol;
type ColFecha = 'entrega_real' | 'ingreso_proveedor' | 'retiro_proveedor' | 'egreso_impresor' | 'retiro_impresor' | 'ingreso_impresor' | 'creado' | 'entrega';
const FECHAS: Array<Exclude<ColFecha, 'creado' | 'entrega'>> = ['entrega_real', 'ingreso_proveedor', 'retiro_proveedor', 'egreso_impresor', 'retiro_impresor', 'ingreso_impresor'];
export const NOMBRE_COL: Record<ColFiltro, string> = {
  creado: 'Creado', entrega: 'Entrega', familia: 'Familia', subfamilia: 'Subfamilia', estado: 'Estado', cantidad: 'Cantidad', proveedor: 'Proveedor', impresor: 'Impresor', entrega_real: 'Entrega real',
  ingreso_proveedor: 'Ingreso prov.', retiro_proveedor: 'Retiro prov.', egreso_impresor: 'Egreso imp.', retiro_impresor: 'Retiro imp.', ingreso_impresor: 'Ingreso imp.',
};
const COLUMNAS: ColFiltro[] = ['creado', 'entrega', 'familia', 'subfamilia', 'estado', 'cantidad', 'entrega_real', 'proveedor', 'impresor', 'ingreso_proveedor', 'retiro_proveedor', 'egreso_impresor', 'retiro_impresor', 'ingreso_impresor'];

// Lo que necesita saber de un producto.
export interface ArticuloFiltrable {
  nombre: string; estado: string; cantidad: number | null; proveedor: string | null; impresor: string | null;
  entrega_real: string | null; ingreso_proveedor: string | null; retiro_proveedor: string | null; egreso_impresor: string | null; retiro_impresor: string | null; ingreso_impresor: string | null;
  varios?: string[];   // desglosado: en qué no coinciden sus piezas
}
export interface Ctx {
  estados: Array<{ status: string; color: string }>;
  opciones: { proveedor: Array<{ value: string; label: string }>; impresor: Array<{ value: string; label: string }> };
  // Para el proveedor o impresor elegidos: las opciones repetidas de ClickUp que son la misma empresa.
  mismaEmpresa: (campo: 'proveedor' | 'impresor', id: string) => string[];
  cuenta: (col: ColFiltro, valor: string) => number;
}

export const activo = (f: FiltrosCol, c: ColFiltro) => {
  const x = f[c];
  // La creación: en color solo si se eligió un rango (sin elegir, todas las fechas).
  if (c === 'creado') return creadoDe(f) !== 'todo';
  if (Array.isArray(x)) return x.length > 0;
  if (c === 'cantidad') { const r = x as FiltrosCol['cantidad']; return r?.min != null || r?.max != null; }
  return !!x && (typeof x === 'string' || !!(x as { desde?: string }).desde || !!(x as { hasta?: string }).hasta);
};
// Los filtros de productos (sin la creación, que es del PDV y tiene su botón).
export const hayFiltros = (f: FiltrosCol) => COLUMNAS.some((c) => !DEL_PDV.includes(c) && activo(f, c));
// Las vistas guardadas antes del 22/12/2026 filtraban por «ingreso de pedido» y «pdv», que ahora se ven con el estado del
// pedido en ventas (src/worker/estadoVentas.ts): se leen con los nombres de ahora.
const ESTADO_VIEJO: Record<string, string[]> = { pdv: ['listo para producción'], 'ingreso de pedido': ['pedido confirmado', 'pendiente boceto digital', 'pendiente de boceto u oc'] };
export const alDia = (f: FiltrosCol): FiltrosCol => (f.estado?.some((e) => ESTADO_VIEJO[e]) ? { ...f, estado: [...new Set(f.estado.flatMap((e) => ESTADO_VIEJO[e] ?? [e]))] } : f);
// Para guardar y comparar vistas: sin lo vacío; la creación, solo si no es la de por defecto.
export const limpiar = (sin: FiltrosCol): FiltrosCol => {
  const f = alDia(sin);
  const out = Object.fromEntries(COLUMNAS.filter((c) => c !== 'creado' && activo(f, c)).map((c) => [c, f[c]])) as FiltrosCol;   // con la entrega
  const cr = creadoDe(f);
  if (JSON.stringify(cr) !== JSON.stringify(CREADO_BASE)) out.creado = cr;
  return out;
};

const DIAS_ATRAS: Record<string, number> = { ultimos7: 7, ultimos30: 30, ultimos90: 90, ultimos180: 180, ultimos365: 365 };
// Desde y hasta qué día (AAAA-MM-DD) va un rango de creación, para pedirle al servidor los entregados de ese rango
// («Ver entregados»). Sin límites (null), todos: «Cualquier fecha» y «Sin fecha».
export function limitesCreado(r: Rango, hoy = isoDia(new Date())): { desde: string | null; hasta: string | null } {
  if (typeof r === 'object') return { desde: r.desde ?? null, hasta: r.hasta ?? null };
  const d = new Date(`${hoy}T12:00:00`);
  const atras = DIAS_ATRAS[r];
  if (atras) { const h = new Date(d); h.setDate(h.getDate() - (atras - 1)); return { desde: isoDia(h), hasta: null }; }
  if (r === 'hoy') return { desde: hoy, hasta: hoy };
  if (r === 'mes') return { desde: `${hoy.slice(0, 7)}-01`, hasta: null };
  if (r === 'anio_pasado') { const y = Number(hoy.slice(0, 4)) - 1; return { desde: `${y}-01-01`, hasta: `${y}-12-31` }; }
  if (r === 'semana') { const lunes = new Date(d); lunes.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return { desde: isoDia(lunes), hasta: null }; }
  return { desde: null, hasta: null };
}

export function enRango(fecha: string | null, r: Rango, hoy = isoDia(new Date())) {
  if (!r || r === 'todo') return true;
  if (r === 'sin') return !fecha;
  if (r === 'con') return !!fecha;
  if (!fecha) return false;
  if (r === 'vencidas') return fecha < hoy;
  if (r === 'hoy') return fecha === hoy;
  const d = new Date(`${hoy}T12:00:00`);
  if (r === 'proximos') { const h = new Date(d); h.setDate(h.getDate() + 7); return fecha >= hoy && fecha <= isoDia(h); }
  const atras = DIAS_ATRAS[r as string];
  if (atras) { const h = new Date(d); h.setDate(h.getDate() - (atras - 1)); return fecha >= isoDia(h) && fecha <= hoy; }
  if (r === 'mes') return fecha.slice(0, 7) === hoy.slice(0, 7);
  if (r === 'anio_pasado') return fecha.slice(0, 4) === String(Number(hoy.slice(0, 4)) - 1);
  if (r === 'semana') {
    const lunes = new Date(d); lunes.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    const domingo = new Date(lunes); domingo.setDate(lunes.getDate() + 6);
    return fecha >= isoDia(lunes) && fecha <= isoDia(domingo);
  }
  if (typeof r !== 'object') return true;
  return (!r.desde || fecha >= r.desde) && (!r.hasta || fecha <= r.hasta);
}

export function cumple(a: ArticuloFiltrable, f: FiltrosCol, ctx: Pick<Ctx, 'mismaEmpresa'>, hoy = isoDia(new Date())) {
  if (f.familia?.length || f.subfamilia?.length) {
    const sub = subcategoriaDe(a.nombre);
    if (f.familia?.length && !f.familia.includes(sub.familia)) return false;
    if (f.subfamilia?.length && !f.subfamilia.includes(sub.tipo)) return false;
  }
  if (f.estado?.length && !f.estado.includes(a.estado)) return false;
  const c = f.cantidad;
  if (c?.min != null && (a.cantidad ?? 0) < c.min) return false;
  if (c?.max != null && (a.cantidad ?? 0) > c.max) return false;
  for (const campo of ['proveedor', 'impresor'] as const) {
    const sel = f[campo];
    if (!sel?.length) continue;
    if (a.varios?.includes(campo)) return false;   // desglosado: lo dice cada pieza
    const ok = sel.some((id) => (id === '' ? !a[campo] : !!a[campo] && ctx.mismaEmpresa(campo, id).includes(a[campo]!)));
    if (!ok) return false;
  }
  for (const k of FECHAS) if (f[k] && !enRango(a[k], f[k]!, hoy)) return false;
  return true;
}
// El filtro de la fecha de creación, sobre el PDV.
export const cumpleCreado = (creado: string | null, f: FiltrosCol, hoy = isoDia(new Date())) => enRango(creado, creadoDe(f), hoy);
// El de la entrega, sobre el PDV: sus entregas reales (la del PDV y las de sus productos sin entregar) o, si no tiene
// ninguna, la pactada con el cliente. Cumple si alguna cae en el rango.
type ConEntregas = { entrega_real: string | null; entrega_prometida: string | null; articulos: Array<{ estado: string; entrega_real: string | null }> };
export function fechasEntrega(p: ConEntregas) {
  const reales = [p.entrega_real, ...p.articulos.filter((a) => !['entregados', 'anulado'].includes(a.estado)).map((a) => a.entrega_real)].filter((x): x is string => !!x);
  if (reales.length) return [...new Set(reales)];
  const pactada = p.entrega_prometida?.slice(0, 10);
  return pactada ? [pactada] : [];
}
export function cumpleEntrega(p: ConEntregas, f: FiltrosCol, hoy = isoDia(new Date())) {
  if (!f.entrega) return true;
  const fechas = fechasEntrega(p);
  return fechas.length ? fechas.some((x) => enRango(x, f.entrega!, hoy)) : enRango(null, f.entrega, hoy);
}

// Los filtros de valores elegidos de una lista (para contar cuántos productos tiene cada opción).
export const DE_LISTA: ColFiltro[] = ['familia', 'subfamilia', 'estado', 'proveedor', 'impresor'];
// Las subfamilias que se ofrecen: con familias elegidas, solo las de esas familias.
const subfamiliasDe = (familias?: string[]) => SUBFAMILIAS.filter((s) => !familias?.length || familias.includes(s.familia));
// Elegir familias saca las subfamilias elegidas que ya no son de ninguna (si no, no quedaría ningún producto).
const coherente = (f: FiltrosCol): FiltrosCol => {
  if (!f.familia?.length || !f.subfamilia?.length) return f;
  const ok = new Set(subfamiliasDe(f.familia).map((s) => s.tipo));
  return { ...f, subfamilia: f.subfamilia.filter((t) => ok.has(t)) };
};

// Cómo se lee un filtro en su chip.
const RANGOS: Array<[Exclude<Rango, object>, string]> = [['vencidas', 'Ya pasó'], ['hoy', 'Hoy'], ['semana', 'Esta semana'], ['proximos', 'Próximos 7 días'], ['anio_pasado', 'El año pasado'], ['con', 'Con fecha'], ['sin', 'Sin fecha']];
// La creación ya pasó: rangos hacia atrás.
const RANGOS_CREADO: Array<[Exclude<Rango, object>, string]> = [['hoy', 'Hoy'], ['semana', 'Esta semana'], ['ultimos7', 'Últimos 7 días'], ['mes', 'Este mes'],
  ['ultimos30', 'Últimos 30 días'], ['ultimos90', 'Últimos 90 días'], ['ultimos180', 'Últimos 6 meses'], ['ultimos365', 'Último año'], ['anio_pasado', 'El año pasado'], ['sin', 'Sin fecha']];
// La entrega: hacia adelante y hacia atrás.
const RANGOS_ENTREGA: Array<[Exclude<Rango, object>, string]> = [['vencidas', 'Ya pasó'], ['hoy', 'Hoy'], ['semana', 'Esta semana'], ['proximos', 'Próximos 7 días'], ['mes', 'Este mes'], ['anio_pasado', 'El año pasado'], ['sin', 'Sin fecha']];
const rangosDe = (c: ColFiltro) => (c === 'creado' ? RANGOS_CREADO : c === 'entrega' ? RANGOS_ENTREGA : RANGOS);
const ddmm = (s?: string) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}` : '');
export function resumen(f: FiltrosCol, c: ColFiltro, ctx: Ctx) {
  const x = c === 'creado' ? creadoDe(f) : f[c];
  if (c === 'estado') return (x as string[]).map(nombreEstado).join(', ');
  if (c === 'familia' || c === 'subfamilia') return (x as string[]).join(', ');
  if (c === 'proveedor' || c === 'impresor') return (x as string[]).map((id) => (id === '' ? `Sin ${c}` : ctx.opciones[c].find((o) => o.value === id)?.label ?? id)).join(', ');
  if (c === 'cantidad') { const r = x as NonNullable<FiltrosCol['cantidad']>; return r.min != null && r.max != null ? `${r.min} a ${r.max}` : r.min != null ? `${r.min} o más` : `hasta ${r.max}`; }
  if (x === 'todo' || x === '' || x == null) return 'Todas las fechas';
  if (typeof x === 'string') return rangosDe(c).find(([k]) => k === x)?.[1] ?? x;
  const r = x as { desde?: string; hasta?: string };
  if (!r.desde && !r.hasta) return 'elegí las fechas';
  return r.desde && r.hasta ? `${ddmm(r.desde)} al ${ddmm(r.hasta)}` : r.desde ? `desde ${ddmm(r.desde)}` : `hasta ${ddmm(r.hasta)}`;
}

// ---------- Los controles de cada columna ----------

function Lista({ opciones, sel, onChange, buscar, cuenta, render }: {
  opciones: Array<{ value: string; label: string }>; sel: string[]; onChange: (v: string[]) => void; buscar?: boolean; cuenta: (v: string) => number;
  render?: (o: { value: string; label: string }) => ReactNode;
}) {
  const [q, setQ] = useState('');
  const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const vis = opciones.filter((o) => !q || norm(o.label).includes(norm(q)));
  return (
    <div className="fcol-lista">
      {buscar && <input className="input sm" autoFocus placeholder="Buscar…" value={q} onChange={(e) => setQ(e.target.value)} />}
      <div className="fcol-ops">
        {vis.map((o) => {
          const n = cuenta(o.value);
          return (
            <label key={o.value} className={`opt small${n ? '' : ' cero'}`}>
              <input type="checkbox" checked={sel.includes(o.value)} onChange={(e) => onChange(e.target.checked ? [...sel, o.value] : sel.filter((x) => x !== o.value))} />
              <span className="grow ellipsis">{render ? render(o) : o.label}</span><span className="fcol-n">{n}</span>
            </label>
          );
        })}
        {!vis.length && <div className="opt small muted">Nada coincide.</div>}
      </div>
    </div>
  );
}

function Control({ col, f, set, ctx }: { col: ColFiltro; f: FiltrosCol; set: (x: FiltrosCol[ColFiltro] | undefined) => void; ctx: Ctx }) {
  if (col === 'familia') {
    return <Lista opciones={FAMILIAS.map((x) => ({ value: x, label: x }))} sel={f.familia ?? []} onChange={set} cuenta={(v) => ctx.cuenta('familia', v)} />;
  }
  if (col === 'subfamilia') {
    // Sin familia elegida van todas, con su familia al lado para ubicarlas.
    const subs = subfamiliasDe(f.familia);
    const conFamilia = !f.familia?.length;
    return <Lista buscar opciones={subs.map((s) => ({ value: s.tipo, label: conFamilia ? `${s.tipo} · ${s.familia}` : s.tipo }))} sel={f.subfamilia ?? []} onChange={set}
      cuenta={(v) => ctx.cuenta('subfamilia', v)}
      render={conFamilia ? (o) => { const s = subs.find((x) => x.tipo === o.value)!; return <>{s.tipo} <span className="muted">· {s.familia}</span></>; } : undefined} />;
  }
  if (col === 'estado') {
    return <Lista opciones={ctx.estados.map((e) => ({ value: e.status, label: nombreEstado(e.status) }))} sel={f.estado ?? []} onChange={set} cuenta={(v) => ctx.cuenta('estado', v)}
      render={(o) => <EstadoClickup estado={o.value} color={ctx.estados.find((e) => e.status === o.value)?.color} />} />;
  }
  if (col === 'proveedor' || col === 'impresor') {
    return <Lista buscar opciones={[{ value: '', label: `Sin ${col}` }, ...ctx.opciones[col]]} sel={f[col] ?? []} onChange={set} cuenta={(v) => ctx.cuenta(col, v)} />;
  }
  if (col === 'cantidad') {
    const r = f.cantidad ?? {};
    return (
      <div className="row" style={{ gap: 8 }}>
        <label className="field small" style={{ flex: 1 }}>Desde<InputNumero className="input sm" autoFocus value={r.min} onChange={(n) => set({ ...r, min: n })} /></label>
        <label className="field small" style={{ flex: 1 }}>Hasta<InputNumero className="input sm" value={r.max} onChange={(n) => set({ ...r, max: n })} /></label>
      </div>
    );
  }
  const r = col === 'creado' ? creadoDe(f) : f[col as ColFecha] ?? '';
  const rango = typeof r === 'object' ? r : null;
  return (
    <div className="fcol-ops">
      {/* Arriba, sin filtro: «Todas las fechas» (lo de por defecto en todas las fechas, pedido de Rodrigo del 16/12/2026). */}
      <label className="opt small"><input type="radio" name={`r-${col}`} checked={r === '' || r === 'todo'} onChange={() => set(undefined)} /><span className="grow">Todas las fechas</span>
        <span className="fcol-n">{ctx.cuenta(col, 'todo')}</span></label>
      {rangosDe(col).map(([k, l]) => (
        <label key={k} className="opt small"><input type="radio" name={`r-${col}`} checked={r === k} onChange={() => set(k)} /><span className="grow">{l}</span>
          <span className="fcol-n">{ctx.cuenta(col, k)}</span></label>
      ))}
      <label className="opt small"><input type="radio" name={`r-${col}`} checked={!!rango} onChange={() => set({})} /><span className="grow">Entre fechas</span></label>
      {rango && (
        <div className="fcol-entre">
          <CalendarioRango valor={rango} onElegir={(r) => set(r)} />
        </div>
      )}
    </div>
  );
}

// Un popover flotante con el filtro de una columna, anclado a lo que lo abrió (el embudo, el chip o «+ Filtro»).
function Pop({ ancla, col, f, onChange, ctx, onClose }: { ancla: React.RefObject<HTMLElement | null>; col: ColFiltro; f: FiltrosCol; onChange: (f: FiltrosCol) => void; ctx: Ctx; onClose: () => void }) {
  const pop = useRef<HTMLDivElement>(null);
  const { style } = useFloating(ancla, pop, true, onClose, 460);
  useEffect(() => {
    // Fuera del filtro (y del calendario que abre adentro), se cierra.
    const fuera = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (!pop.current?.contains(t) && !ancla.current?.contains(t) && !t.closest('.cal-pop')) onClose();
    };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.cal-pop')) { e.stopPropagation(); onClose(); } };
    document.addEventListener('mousedown', fuera);
    window.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('mousedown', fuera); window.removeEventListener('keydown', esc, true); };
  }, [ancla, onClose]);
  const set = (x: FiltrosCol[ColFiltro] | undefined) => onChange(coherente({ ...f, [col]: x }));
  return createPortal(
    <div ref={pop} className="popover fcol-pop" role="dialog" aria-label={`Filtrar por ${NOMBRE_COL[col]}`} style={{ ...style, minWidth: 260 }} onMouseDown={(e) => e.stopPropagation()}>
      <div className="fcol-head"><b>{NOMBRE_COL[col]}</b><span className="grow" />
        {activo(f, col) && <button type="button" className="btn ghost sm" onClick={() => set(undefined)}>Quitar filtro</button>}</div>
      <Control col={col} f={f} set={set} ctx={ctx} />
    </div>,
    document.body,
  );
}

// El embudo del encabezado de una columna (en color si está filtrando).
export function FiltroEncabezado({ col, f, onChange, ctx }: { col: ColFiltro; f: FiltrosCol; onChange: (f: FiltrosCol) => void; ctx: Ctx }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const on = activo(f, col);
  return (
    <>
      <button ref={btn} type="button" className={`fcol-btn${on ? ' on' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open}
        aria-label={`Filtrar por ${NOMBRE_COL[col]}${on ? `: ${resumen(f, col, ctx)}` : ''}`} title={on ? `Filtrando: ${resumen(f, col, ctx)}` : `Filtrar por ${NOMBRE_COL[col].toLowerCase()}`}>
        <Icon name="filter" size={12} />
      </button>
      {open && <Pop ancla={btn} col={col} f={f} onChange={onChange} ctx={ctx} onClose={() => setOpen(false)} />}
    </>
  );
}

// Va adentro de la barra de filtros: el botón «Filtros» para sumar uno y, en un renglón propio abajo, los activos como
// chips (un clic los edita, la ✕ los saca) con «Borrar filtros».
export function FiltrosActivos({ f, onChange, ctx, extra }: { f: FiltrosCol; onChange: (f: FiltrosCol) => void; ctx: Ctx; extra?: ReactNode }) {
  const [abierto, setAbierto] = useState<ColFiltro | null>(null);
  const [menu, setMenu] = useState(false);
  const anclas = useRef(new Map<string, HTMLElement | null>());
  const ancla = useMemo(() => ({ get current() { return abierto ? anclas.current.get(abierto) ?? anclas.current.get('+') ?? null : null; } }), [abierto]);
  const mas = useRef<HTMLButtonElement | null>(null);
  const menuPop = useRef<HTMLDivElement>(null);
  const { style } = useFloating(mas, menuPop, menu, () => setMenu(false), 360);
  useEffect(() => {
    if (!menu) return;
    const fuera = (e: MouseEvent) => { if (!menuPop.current?.contains(e.target as Node) && !mas.current?.contains(e.target as Node)) setMenu(false); };
    document.addEventListener('mousedown', fuera);
    return () => document.removeEventListener('mousedown', fuera);
  }, [menu]);
  // La creación y la entrega tienen su botón (FiltroCreado, FiltroEntrega): no van entre estos chips ni en este menú.
  const activos = COLUMNAS.filter((c) => !DEL_PDV.includes(c) && activo(f, c));
  return (
    <>
      <button ref={(el) => { mas.current = el; anclas.current.set('+', el); }} type="button" className={`btn qf-btn${activos.length ? ' on' : ''}`} onClick={() => setMenu(!menu)} aria-haspopup="menu" aria-expanded={menu}
        title="Filtrar los productos por familia, subfamilia, estado, cantidad, fechas, proveedor o impresor">
        <Icon name="filter" size={15} />Filtros{activos.length ? ` (${activos.length})` : ''}
      </button>
      {extra}
      {activos.length > 0 && (
        <div className="bar-chips" role="group" aria-label="Filtros por columna">
          {activos.map((c) => (
            <span key={c} className="chip on fcol-chip" ref={(el) => { anclas.current.set(c, el); }}>
              <button type="button" onClick={() => setAbierto(c)} title="Cambiar el filtro"><b>{NOMBRE_COL[c]}:</b> <span className="ellipsis">{resumen(f, c, ctx)}</span></button>
              <button type="button" onClick={() => onChange({ ...f, [c]: undefined })} aria-label={`Quitar el filtro de ${NOMBRE_COL[c]}`}><Icon name="x" size={12} /></button>
            </span>
          ))}
          <button type="button" className="btn ghost qf-clear" onClick={() => onChange({ creado: f.creado, entrega: f.entrega })}>Borrar filtros</button>
        </div>
      )}
      {menu && createPortal(
        <div ref={menuPop} className="popover" role="menu" style={{ ...style, minWidth: 200 }}>
          <div className="grp">Filtrar por</div>
          {COLUMNAS.filter((c) => !DEL_PDV.includes(c)).map((c) => <div key={c} className="opt" role="menuitem" tabIndex={0} onClick={() => { setMenu(false); setAbierto(c); }}
            onKeyDown={(e) => { if (e.key === 'Enter') { setMenu(false); setAbierto(c); } }}>{NOMBRE_COL[c]}{activo(f, c) && <span className="small muted" style={{ marginLeft: 'auto' }}>✓</span>}</div>)}
        </div>,
        document.body,
      )}
      {abierto && <Pop ancla={ancla} col={abierto} f={f} onChange={onChange} ctx={ctx} onClose={() => setAbierto(null)} />}
    </>
  );
}

// El botón de la fecha de creación en la barra (pedido de Rodrigo del 10/12/2026): «Creado: todas las fechas» por defecto;
// abre el mismo control que el embudo de la columna.
export function FiltroCreado({ f, onChange, ctx }: { f: FiltrosCol; onChange: (f: FiltrosCol) => void; ctx: Ctx }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const cambiado = !!f.creado && JSON.stringify(f.creado) !== JSON.stringify(CREADO_BASE);
  return (
    <>
      <button ref={btn} type="button" className={`btn qf-btn${cambiado ? ' on' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="dialog"
        title="Los PDV creados en ese rango (por defecto, todas las fechas). «Ver entregados» suma los entregados del mismo rango.">
        <Icon name="calendar" size={15} />Creado: {resumen(f, 'creado', ctx).toLowerCase()}<span className="caret" aria-hidden="true">▾</span>
      </button>
      {open && <Pop ancla={btn} col="creado" f={f} onChange={onChange} ctx={ctx} onClose={() => setOpen(false)} />}
    </>
  );
}

// El botón de la fecha de entrega en la barra (pedido de Rodrigo del 10/12/2026): la entrega real del PDV o, si no tiene,
// la pactada. Sin elegir, no filtra.
export function FiltroEntrega({ f, onChange, ctx }: { f: FiltrosCol; onChange: (f: FiltrosCol) => void; ctx: Ctx }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const on = activo(f, 'entrega');
  return (
    <>
      <button ref={btn} type="button" className={`btn qf-btn${on ? ' on' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="dialog"
        title="Los PDV que se entregan en ese rango: la entrega real (del PDV o de sus productos) o, si todavía no tiene, la pactada con el cliente">
        <Icon name="truck" size={15} />Entrega: {on ? resumen(f, 'entrega', ctx).toLowerCase() : 'todas las fechas'}<span className="caret" aria-hidden="true">▾</span>
      </button>
      {open && <Pop ancla={btn} col="entrega" f={f} onChange={onChange} ctx={ctx} onClose={() => setOpen(false)} />}
    </>
  );
}
