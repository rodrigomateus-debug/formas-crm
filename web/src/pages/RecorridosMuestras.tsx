import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { http, qs, useMeta, useToast, useAsync, Icon, Cargando, fmtMoneyExact, fmtRelative, fmtDate, useDebounced, UNIDADES, recordUrl } from '../lib';
import { Modal, RecordPicker, UnidadBadge, InfoTip } from '../components';
import { Select } from '../Select';
import { proximoHabil, type EncargoInicial } from './Recorridos';
import { ThCol, useOrden, totalTexto } from '../tablas';
import { BarraPie } from '../vistas';

// Muestras (pedido de Rodrigo del 09/12/2026; src/worker/muestras.ts, docs/MUESTRAS.md): la pestaña «Muestras» de
// Recorridos, que reemplaza la de Formas Studio. Las OC de Finnegans que dicen «muestra» y no tienen pedido llegan solas;
// también se cargan a mano. El estado se mueve en el tablero (arrastrando) o en la lista (de a varias). Se atan a una
// empresa y a un negocio: si el negocio termina en pedido, la muestra pasa sola a «Terminó en pedido».

type Estado = 'pedida' | 'en_formas' | 'en_cliente' | 'devuelta' | 'regalada' | 'pedido';
interface Ref { id: number; nombre: string }
export interface Muestra {
  id: number; oc: string | null; oc_url: string | null; fecha: string; proveedor: string | null; descripcion: string; items: Array<{ nombre: string; cantidad: number | null }>;
  costo: number | null; owner_id: number | null; duena: string | null; unidad: string | null; cargo: string | null; empresa: Ref | null; negocio: Ref | null; pedido: Ref | null;
  estado: Estado; estado_nombre: string; desde: string; dias_en_estado: number; pedir_de_vuelta: boolean; nota: string | null; origen: string; actualizada: string; editable: boolean;
  historial?: Array<{ at: string; por: string | null; origen: string; que: string; de: string | null; a: string | null }>;
  viajes?: Array<{ id: number; fecha: string; viaje: string; viaje_nombre: string; estado: string; destino: string; motivo: string | null; hecho_por: string | null }>;
  puede_viaje?: boolean;
}
// Los viajes de una muestra en Recorridos (muestras.ts, «Viajes»): cuál conviene según dónde está.
const VIAJES: Array<{ id: string; nombre: string; desde: Estado[] }> = [
  { id: 'retirar_proveedor', nombre: 'Retirar del proveedor', desde: ['pedida'] },
  { id: 'llevar_cliente', nombre: 'Llevar al cliente', desde: ['pedida', 'en_formas', 'devuelta'] },
  { id: 'retirar_cliente', nombre: 'Retirar del cliente', desde: ['en_cliente'] },
];
const ESTADO_ENC: Record<string, string> = { pendiente: 'Pendiente', hecho: 'Hecho', no_se_pudo: 'No se pudo', cancelado: 'Cancelado' };
interface Propuesta {
  viaje: string; viaje_nombre: string; queda_nombre: string; llevar: EncargoInicial['llevar']; retirar: EncargoInicial['retirar'];
  destino: EncargoInicial['destino']; record_id: number | null; notas: string;
}
interface Datos {
  muestras: Muestra[]; conteo: Record<Estado, number>; estados: Array<{ id: Estado; nombre: string }>;
  duenas: Array<{ id: number | null; nombre: string; unidad: string | null; n: number }>; puede: { cargar: boolean; asignar: boolean; ve_todas: boolean }; leido: string | null;
}
const MOVIBLES: Estado[] = ['pedida', 'en_formas', 'en_cliente', 'devuelta', 'regalada'];
const NOMBRE: Record<Estado, string> = { pedida: 'Pedida', en_formas: 'En Formas', en_cliente: 'En el cliente', devuelta: 'Devuelta', regalada: 'Regalada', pedido: 'Terminó en pedido' };
const AYUDA: Record<Estado, string> = {
  pedida: 'Comprada al proveedor; todavía no llegó.', en_formas: 'Llegó y está en Formas.', en_cliente: 'La tiene el cliente y tiene que volver.',
  devuelta: 'Volvió a Formas.', regalada: 'Se la quedó el cliente.', pedido: 'Su negocio terminó en un pedido (se pone solo).',
};
const VISTA = 'muestras:vista';
const productos = (m: Muestra) => m.items.map((i) => `${i.cantidad != null ? `${i.cantidad} × ` : ''}${i.nombre}`).join(', ');

export function MuestrasTab({ version: vExt = 0, onViaje, onAbrirEncargo }: { version?: number; onViaje?: (p: EncargoInicial) => void; onAbrirEncargo?: (id: number) => void }) {
  const { meta } = useMeta();
  const toast = useToast();
  const [vista, setVista] = useState<'tablero' | 'lista'>(() => (localStorage.getItem(VISTA) === 'lista' ? 'lista' : 'tablero'));
  const [estado, setEstado] = useState<Estado | ''>('');
  const [unidad, setUnidad] = useState('');
  const [duena, setDuena] = useState('');
  const [vuelta, setVuelta] = useState(false);
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 250);
  const [datos, setDatos] = useState<Datos | null>(null);
  const [error, setError] = useState('');
  // ?muestra=<id>: abre esa (desde la tarjeta de la empresa o del negocio, Inicio o el aviso de la campanita).
  const [sp, setSp] = useSearchParams();
  const [abierta, setAbiertaState] = useState<number | null>(() => Number(sp.get('muestra')) || null);
  const setAbierta = (id: number | null) => {
    setAbiertaState(id);
    if (!id && sp.get('muestra')) setSp((p) => { const n = new URLSearchParams(p); n.delete('muestra'); return n; }, { replace: true });
  };
  useEffect(() => { const id = Number(sp.get('muestra')) || null; if (id) setAbiertaState(id); }, [sp]);
  const [nueva, setNueva] = useState(false);
  const [version, setVersion] = useState(0);
  const recargar = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => { localStorage.setItem(VISTA, vista); }, [vista]);
  useEffect(() => {
    let vivo = true;
    http<Datos>('GET', `/recorridos/muestras${qs({ unidad: unidad || undefined, duena: duena || undefined, vuelta: vuelta ? '1' : undefined, q: dq || undefined })}`)
      .then((r) => { if (vivo) { setDatos(r); setError(''); } }, (e) => vivo && setError((e as Error).message));
    return () => { vivo = false; };
  }, [unidad, duena, vuelta, dq, version, vExt]);

  const lista = useMemo(() => (datos?.muestras ?? []).filter((m) => !estado || m.estado === estado), [datos, estado]);
  // Mover una (arrastrar o el selector de la fila), con la versión que se vio: si otra persona la cambió, se avisa.
  const mover = async (m: Muestra, a: Estado) => {
    if (a === m.estado) return;
    try { await http('PATCH', `/recorridos/muestras/${m.id}`, { estado: a, antes: m.actualizada }); toast(`Pasó a «${NOMBRE[a]}».`); }
    catch (e) { toast((e as Error).message, true); }
    recargar();
  };
  const unidades = useMemo(() => UNIDADES.filter((u) => datos?.duenas.some((d) => d.unidad === u.key)), [datos]);

  return (
    <div className="mu">
      <div className="mu-cuentas" role="group" aria-label="Por estado">
        {(datos?.estados ?? []).map((e) => (
          <button key={e.id} type="button" className={`mu-cuenta e-${e.id}${estado === e.id ? ' on' : ''}`} aria-pressed={estado === e.id} title={AYUDA[e.id]}
            onClick={() => setEstado(estado === e.id ? '' : e.id)}>
            <b>{datos?.conteo[e.id] ?? 0}</b><span>{e.nombre}</span>
          </button>
        ))}
      </div>
      <div className="toolbar">
        {datos?.puede.ve_todas && unidades.length > 1 && (
          <div className="row" role="group" aria-label="Unidad de negocio">
            <button type="button" className={`chip${!unidad ? ' on' : ''}`} aria-pressed={!unidad} onClick={() => setUnidad('')}>Todas</button>
            {unidades.map((u) => <button key={u.key} type="button" className={`chip${unidad === u.key ? ' on' : ''}`} aria-pressed={unidad === u.key} onClick={() => { setUnidad(u.key); setDuena(''); }}>{u.label}</button>)}
          </div>
        )}
        {datos && datos.duenas.length > 1 && (
          <Select className="input bar-select" value={duena} onChange={(e) => setDuena(e.target.value)} aria-label="Vendedora">
            <option value="">Todas las vendedoras</option>
            {datos.duenas.map((d) => <option key={d.id ?? 'sin'} value={d.id ?? 'sin'}>{`${d.nombre} (${d.n})`}</option>)}
          </Select>
        )}
        <label className="small row" style={{ gap: 6 }}><input type="checkbox" checked={vuelta} onChange={(e) => setVuelta(e.target.checked)} />Más de 30 días en el cliente</label>
        <span className="grow" />
        <div className="search"><Icon name="search" /><input className="input" placeholder="Buscar cliente, producto, OC, nota…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar muestras" /></div>
        <div className="seg" role="group" aria-label="Vista">
          <button type="button" className={vista === 'tablero' ? 'on' : ''} aria-pressed={vista === 'tablero'} onClick={() => setVista('tablero')}>Tablero</button>
          <button type="button" className={vista === 'lista' ? 'on' : ''} aria-pressed={vista === 'lista'} onClick={() => setVista('lista')}>Lista</button>
        </div>
        {datos?.puede.cargar && <button type="button" className="btn primary" onClick={() => setNueva(true)}><Icon name="plus" size={16} />Nueva muestra</button>}
        <InfoTip label="Qué es una muestra">Llegan solas las órdenes de compra de Finnegans que dicen «muestra» y no tienen pedido de venta, con la vendedora que dice la OC. También se cargan a mano. Atala al negocio: si termina en pedido, la muestra lo dice sola.{datos?.leido ? ` Última lectura de Finnegans: ${fmtRelative(datos.leido)}.` : ''}</InfoTip>
      </div>
      {error && <div className="aviso warn small">{error}</div>}
      {!datos && !error && <Cargando />}
      {datos && !lista.length && <div className="empty plain">{datos.muestras.length ? 'No hay muestras con ese filtro.' : 'Todavía no hay muestras tuyas. Llegan solas de las órdenes de compra de Finnegans que dicen «muestra», o cargalas con «Nueva muestra».'}</div>}
      {datos && !!lista.length && (vista === 'tablero'
        ? <Tablero muestras={lista} estados={estado ? [estado] : (datos.estados.map((e) => e.id))} onMover={mover} onAbrir={setAbierta} />
        : <Lista muestras={lista} estados={datos.estados.map((e) => e.id)} asignar={datos.puede.asignar} onMover={mover} onAbrir={setAbierta} onListo={recargar} />)}
      {datos && <BarraPie onRecargar={recargar} total={totalTexto(lista.length, datos.muestras.length, 'muestra', 'muestras')} />}
      {abierta && <MuestraModal id={abierta} asignar={!!datos?.puede.asignar} onClose={() => setAbierta(null)} onCambio={recargar}
        onViaje={onViaje && ((p) => { setAbierta(null); onViaje(p); })} onAbrirEncargo={onAbrirEncargo && ((id) => { setAbierta(null); onAbrirEncargo(id); })} />}
      {nueva && <NuevaMuestra asignar={!!datos?.puede.asignar} meId={meta.me.id} onClose={() => setNueva(false)} onListo={(id) => { setNueva(false); recargar(); setAbierta(id); }} />}
    </div>
  );
}

// ---------- Tablero (kanban) ----------

function Tarjeta({ m, onAbrir }: { m: Muestra; onAbrir: (id: number) => void }) {
  return (
    <article className={`mu-tarjeta${m.pedir_de_vuelta ? ' vuelta' : ''}`} draggable={m.editable && m.estado !== 'pedido'} tabIndex={0}
      onDragStart={(e) => { e.dataTransfer.setData('text/muestra', String(m.id)); e.dataTransfer.effectAllowed = 'move'; }}
      onClick={() => onAbrir(m.id)} onKeyDown={(e) => { if (e.key === 'Enter') onAbrir(m.id); }} aria-label={`Muestra ${m.oc ?? ''} ${m.descripcion}`}>
      <div className="mu-t-cab">
        {m.unidad && <UnidadBadge k={m.unidad as never} compact />}
        <b className="ellipsis">{m.empresa?.nombre ?? m.descripcion}</b>
      </div>
      {m.empresa && <div className="small ellipsis">{m.descripcion}</div>}
      <div className="small muted ellipsis">{productos(m) || 'Sin detalle'}</div>
      <div className="mu-t-pie small muted">
        <span>{m.duena ?? 'Sin dueña'}</span>
        {m.oc && <span>{m.oc}</span>}
        {m.pedir_de_vuelta && <span className="cr-tag late" title="Más de 30 días en el cliente">Pedirla</span>}
        {m.pedido && <span className="cr-tag">{m.pedido.nombre}</span>}
      </div>
    </article>
  );
}

function Tablero({ muestras, estados, onMover, onAbrir }: { muestras: Muestra[]; estados: Estado[]; onMover: (m: Muestra, a: Estado) => void; onAbrir: (id: number) => void }) {
  const [sobre, setSobre] = useState<Estado | null>(null);
  return (
    <div className="mu-tablero">
      {estados.map((e) => {
        const es = muestras.filter((m) => m.estado === e);
        const recibe = e !== 'pedido';
        return (
          <section key={e} className={`mu-col e-${e}${sobre === e ? ' sobre' : ''}`} aria-label={NOMBRE[e]}
            onDragOver={(ev) => { if (recibe) { ev.preventDefault(); setSobre(e); } }} onDragLeave={() => setSobre(null)}
            onDrop={(ev) => { ev.preventDefault(); setSobre(null); const id = Number(ev.dataTransfer.getData('text/muestra')); const m = muestras.find((x) => x.id === id); if (m && recibe) onMover(m, e); }}>
            <h3 title={AYUDA[e]}>{NOMBRE[e]} <span className="muted">{es.length}</span></h3>
            <div className="mu-col-lista">
              {es.slice(0, 200).map((m) => <Tarjeta key={m.id} m={m} onAbrir={onAbrir} />)}
              {es.length > 200 && <div className="small muted">Y {es.length - 200} más: usá los filtros o la lista.</div>}
            </div>
          </section>
        );
      })}
    </div>
  );
}

// ---------- Lista (con selección para mover de a varias) ----------

function Lista({ muestras: todasLasMuestras, estados, asignar, onMover, onAbrir, onListo }: { muestras: Muestra[]; estados: string[]; asignar: boolean; onMover: (m: Muestra, a: Estado) => void; onAbrir: (id: number) => void; onListo: () => void }) {
  const { meta } = useMeta();
  const toast = useToast();
  // Se ordena por cualquier columna (docs/TABLAS.md); el estado, en el orden del circuito.
  const { filas: muestras, orden, setOrden } = useOrden(todasLasMuestras, {
    fecha: (m) => m.fecha, que: (m) => m.empresa?.nombre ?? m.descripcion, productos: (m) => productos(m), duena: (m) => m.duena, oc: (m) => m.oc,
    costo: (m) => m.costo, estado: (m) => estados.indexOf(m.estado),
  }, null, 'muestras');
  const [sel, setSel] = useState<Set<number>>(new Set());
  useEffect(() => { setSel((s) => new Set([...s].filter((id) => muestras.some((m) => m.id === id)))); }, [muestras]);
  const editables = muestras.filter((m) => m.editable);
  const todas = editables.length > 0 && editables.every((m) => sel.has(m.id));
  const lote = async (body: Record<string, unknown>, txt: string) => {
    const ids = [...sel];
    const antes = Object.fromEntries(muestras.filter((m) => sel.has(m.id)).map((m) => [m.id, m.actualizada]));
    try { const r = await http<{ cambiadas: number }>('POST', '/recorridos/muestras/lote', { ids, antes, ...body }); toast(`${r.cambiadas} ${r.cambiadas === 1 ? 'muestra' : 'muestras'} ${txt}.`); setSel(new Set()); }
    catch (e) { toast((e as Error).message, true); }
    onListo();
  };
  const usuarios = meta.users.filter((u) => u.active && !u.deleted_at);
  return (
    <>
      {sel.size > 0 && (
        <div className="mu-lote">
          <b>{sel.size} {sel.size === 1 ? 'elegida' : 'elegidas'}</b>
          <Select className="input bar-select" value="" placeholder="Pasarlas a…" onChange={(e) => e.target.value && lote({ estado: e.target.value }, `pasaron a «${NOMBRE[e.target.value as Estado]}»`)} aria-label="Pasarlas a">
            <option value="">Pasarlas a…</option>
            {MOVIBLES.map((e) => <option key={e} value={e}>{NOMBRE[e]}</option>)}
          </Select>
          {asignar && (
            <Select className="input bar-select" value="" placeholder="Asignarlas a…" onChange={(e) => e.target.value && lote({ owner_id: e.target.value === 'sin' ? null : Number(e.target.value) }, 'cambiaron de dueña')} aria-label="Asignarlas a">
              <option value="">Asignarlas a…</option>
              {usuarios.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              <option value="sin">Sin dueña</option>
            </Select>
          )}
          <button type="button" className="btn ghost sm" onClick={() => setSel(new Set())}>Deshacer la selección</button>
        </div>
      )}
      <div className="table-wrap tabla-alta">
        <table className="grid mu-tabla">
          <thead><tr>
            <th className="nosort" style={{ width: 32 }}><input type="checkbox" aria-label="Elegir todas" checked={todas} onChange={() => setSel(todas ? new Set() : new Set(editables.map((m) => m.id)))} /></th>
            <ThCol col="fecha" orden={orden} onOrden={setOrden}>Fecha</ThCol><ThCol col="que" orden={orden} onOrden={setOrden}>Qué y para quién</ThCol>
            <ThCol col="productos" orden={orden} onOrden={setOrden}>Productos</ThCol><ThCol col="duena" orden={orden} onOrden={setOrden}>Dueña</ThCol>
            <ThCol col="oc" orden={orden} onOrden={setOrden}>OC</ThCol><ThCol col="costo" orden={orden} onOrden={setOrden} num>Costo</ThCol>
            <ThCol col="estado" orden={orden} onOrden={setOrden} titulo="Ordenar por el paso del circuito">Estado</ThCol>
          </tr></thead>
          <tbody>
            {muestras.map((m) => (
              <tr key={m.id} className={m.pedir_de_vuelta ? 'mu-vuelta' : ''}>
                <td><input type="checkbox" aria-label={`Elegir ${m.descripcion}`} disabled={!m.editable} checked={sel.has(m.id)} onChange={() => setSel((s) => { const n = new Set(s); if (n.has(m.id)) n.delete(m.id); else n.add(m.id); return n; })} /></td>
                <td className="nowrap">{fmtDate(m.fecha)}</td>
                <td><button type="button" className="cr-link" onClick={() => onAbrir(m.id)}>{m.empresa?.nombre ?? m.descripcion}</button>{m.empresa && <div className="small muted">{m.descripcion}</div>}</td>
                <td className="small">{productos(m) || '—'}</td>
                <td className="nowrap">{m.unidad && <UnidadBadge k={m.unidad as never} compact />} {m.duena ?? <span className="muted">Sin dueña</span>}</td>
                <td className="nowrap">{m.oc_url ? <a href={m.oc_url} target="_blank" rel="noreferrer">{m.oc}</a> : m.oc ?? <span className="muted">A mano</span>}</td>
                <td className="nowrap" style={{ textAlign: 'right' }}>{m.costo != null ? fmtMoneyExact(m.costo) : '—'}</td>
                <td className="nowrap">
                  {m.editable && m.estado !== 'pedido'
                    ? <Select className="input sm" value={m.estado} onChange={(e) => onMover(m, e.target.value as Estado)} aria-label="Estado">{MOVIBLES.map((e) => <option key={e} value={e}>{NOMBRE[e]}</option>)}</Select>
                    : <span className={`mu-estado e-${m.estado}`}>{m.estado_nombre}</span>}
                  {m.pedir_de_vuelta && <div className="small" style={{ color: 'var(--ui-warning-ink)' }}>Hace {m.dias_en_estado} días</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ---------- La muestra ----------

function Elegir({ tipo, valor, onCambio, deshabilitado }: { tipo: 'company' | 'deal'; valor: Ref | null; onCambio: (r: Ref | null) => void; deshabilitado?: boolean }) {
  const [buscando, setBuscando] = useState(false);
  if (buscando) return <div className="mu-picker"><RecordPicker type={tipo} onPick={(r) => { onCambio({ id: r.id, nombre: r.name }); setBuscando(false); }} /><button type="button" className="btn sm" onClick={() => setBuscando(false)}>Cancelar</button></div>;
  return (
    <div className="row" style={{ gap: 6 }}>
      {valor ? <a href={recordUrl(tipo, valor.id)} target="_blank" rel="noreferrer">{valor.nombre}</a> : <span className="muted">{tipo === 'company' ? 'Sin empresa' : 'Sin negocio'}</span>}
      {!deshabilitado && <button type="button" className="btn ghost sm" onClick={() => setBuscando(true)}>{valor ? 'Cambiar' : 'Elegir'}</button>}
      {!deshabilitado && valor && <button type="button" className="btn ghost sm" onClick={() => onCambio(null)}>Sacar</button>}
    </div>
  );
}

function MuestraModal({ id, asignar, onClose, onCambio, onViaje, onAbrirEncargo }: {
  id: number; asignar: boolean; onClose: () => void; onCambio: () => void; onViaje?: (p: EncargoInicial) => void; onAbrirEncargo?: (id: number) => void;
}) {
  const { meta } = useMeta();
  const toast = useToast();
  const [m, setM] = useState<Muestra | null>(null);
  const [f, setF] = useState<{ estado: Estado; nota: string; empresa: Ref | null; negocio: Ref | null; owner: string }>({ estado: 'pedida', nota: '', empresa: null, negocio: null, owner: '' });
  const [error, setError] = useState('');
  const [guardando, setGuardando] = useState(false);
  const cargar = useCallback((x: Muestra) => { setM(x); setF({ estado: x.estado, nota: x.nota ?? '', empresa: x.empresa, negocio: x.negocio, owner: x.owner_id ? String(x.owner_id) : '' }); }, []);
  useEffect(() => { http<Muestra>('GET', `/recorridos/muestras/${id}`).then(cargar, (e) => setError((e as Error).message)); }, [id, cargar]);
  const sucio = !!m && (f.estado !== m.estado || f.nota !== (m.nota ?? '') || f.empresa?.id !== m.empresa?.id || f.negocio?.id !== m.negocio?.id || f.owner !== (m.owner_id ? String(m.owner_id) : ''));
  const guardar = async () => {
    if (!m) return;
    const b: Record<string, unknown> = { antes: m.actualizada };
    if (f.estado !== m.estado) b.estado = f.estado;
    if (f.nota !== (m.nota ?? '')) b.nota = f.nota;
    if (f.negocio?.id !== m.negocio?.id) b.deal_id = f.negocio?.id ?? null;
    if (f.empresa?.id !== m.empresa?.id) b.company_id = f.empresa?.id ?? null;
    if (f.owner !== (m.owner_id ? String(m.owner_id) : '')) b.owner_id = f.owner ? Number(f.owner) : null;
    setGuardando(true);
    try {
      const r = await http<Muestra>('PATCH', `/recorridos/muestras/${m.id}`, b);
      cargar(r); onCambio();
      toast(r.estado === 'pedido' && m.estado !== 'pedido' ? `Guardado. Su negocio ya tiene un pedido: quedó «Terminó en pedido».` : 'Guardado.');
    } catch (e) { toast((e as Error).message, true); }
    setGuardando(false);
  };
  // Pedir un viaje: el Hub propone el encargo (renglón, destino, negocio) y se termina de armar en el formulario de siempre.
  const pedirViaje = async (viaje: string) => {
    if (!m || !onViaje) return;
    try {
      const p = await http<Propuesta>('GET', `/recorridos/muestras/${m.id}/viaje${qs({ viaje })}`);
      onViaje({ destino: p.destino, fecha: proximoHabil(), llevar: p.llevar, retirar: p.retirar, record_id: p.record_id, notas: p.notas,
        muestra: { id: m.id, viaje: p.viaje, viaje_nombre: p.viaje_nombre, queda_nombre: p.queda_nombre } });
    } catch (e) { toast((e as Error).message, true); }
  };
  const usuarios = meta.users.filter((u) => u.active && !u.deleted_at);
  const ed = !!m?.editable;
  return (
    <Modal title={m ? `Muestra${m.oc ? ` · ${m.oc}` : ''}` : 'Muestra'} onClose={onClose} wide
      footer={ed ? <><button type="button" className="btn" onClick={onClose}>Cerrar</button><button type="button" className="btn primary" disabled={!sucio || guardando} onClick={guardar}>{guardando ? 'Guardando…' : 'Guardar'}</button></> : <button type="button" className="btn" onClick={onClose}>Cerrar</button>}>
      {error && <div className="aviso warn small">{error}</div>}
      {!m && !error && <Cargando />}
      {m && (
        <div className="mu-ficha">
          <p className="mu-desc"><b>{m.descripcion}</b></p>
          <dl className="mu-datos">
            <dt>Productos</dt><dd>{m.items.length ? <ul>{m.items.map((i, k) => <li key={k}>{i.cantidad != null ? `${i.cantidad} × ` : ''}{i.nombre}</li>)}</ul> : '—'}</dd>
            <dt>Proveedor</dt><dd>{m.proveedor ?? '—'}</dd>
            <dt>Orden de compra</dt><dd>{m.oc_url ? <a href={m.oc_url} target="_blank" rel="noreferrer">{m.oc} en Finnegans</a> : m.oc ?? 'Cargada a mano'} · {fmtDate(m.fecha)}</dd>
            <dt>Costo</dt><dd>{m.costo != null ? fmtMoneyExact(m.costo) : '—'}</dd>
            <dt>La cargó</dt><dd>{m.cargo ?? '—'}</dd>
            <dt>Dueña</dt>
            <dd>{asignar && ed
              ? <Select className="input" value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })} aria-label="Dueña"><option value="">Sin dueña</option>{usuarios.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select>
              : <>{m.unidad && <UnidadBadge k={m.unidad as never} compact />} {m.duena ?? 'Sin dueña'}</>}</dd>
            <dt>Empresa</dt><dd><Elegir tipo="company" valor={f.empresa} onCambio={(r) => setF({ ...f, empresa: r })} deshabilitado={!ed} /></dd>
            <dt>Negocio</dt><dd><Elegir tipo="deal" valor={f.negocio} onCambio={(r) => setF({ ...f, negocio: r })} deshabilitado={!ed} />
              {ed && <div className="small muted">Si el negocio termina en pedido (o ya lo tiene), la muestra pasa sola a «Terminó en pedido».</div>}</dd>
            {m.pedido && <><dt>Pedido</dt><dd><a href={recordUrl('order', m.pedido.id)} target="_blank" rel="noreferrer">{m.pedido.nombre}</a></dd></>}
            <dt>Estado</dt>
            <dd>{ed && m.estado !== 'pedido'
              ? <Select className="input" value={f.estado} onChange={(e) => setF({ ...f, estado: e.target.value as Estado })} aria-label="Estado">{MOVIBLES.map((e) => <option key={e} value={e}>{NOMBRE[e]}</option>)}</Select>
              : <span className={`mu-estado e-${m.estado}`}>{m.estado_nombre}</span>}
              <div className="small muted">Desde {fmtRelative(m.desde)}{m.pedir_de_vuelta ? ': hace más de 30 días que la tiene el cliente, pedila de vuelta.' : ''}</div></dd>
            <dt>Nota</dt>
            <dd>{ed ? <textarea className="input" rows={2} maxLength={600} value={f.nota} onChange={(e) => setF({ ...f, nota: e.target.value })} placeholder="Para quién es, a quién se la llevaron…" /> : m.nota ?? '—'}</dd>
          </dl>
          {(m.puede_viaje || !!m.viajes?.length) && (
            <div className="mu-viajes">
              <b>Viajes</b> <span className="small muted">El chofer la busca o la lleva; cuando queda hecho, la muestra cambia de estado sola.</span>
              {!!m.viajes?.length && <ul>{m.viajes.map((v) => (
                <li key={v.id} className="small">
                  {onAbrirEncargo ? <button type="button" className="link-btn" onClick={() => onAbrirEncargo(v.id)}>{v.viaje_nombre}</button> : v.viaje_nombre} · {v.destino} · {fmtDate(v.fecha)} · <b>{ESTADO_ENC[v.estado] ?? v.estado}</b>
                  {v.hecho_por && v.estado === 'hecho' ? ` (${v.hecho_por})` : ''}{v.motivo ? `: ${v.motivo}` : ''}
                </li>))}</ul>}
              {m.puede_viaje && onViaje && m.estado !== 'pedido' && m.estado !== 'regalada' && (
                <div className="row wrap">{VIAJES.map((v) => (
                  <button key={v.id} type="button" className={`btn sm${v.desde.includes(m.estado) ? '' : ' ghost'}`} onClick={() => pedirViaje(v.id)}><Icon name="truck" size={14} />{v.nombre}</button>
                ))}</div>
              )}
            </div>
          )}
          {!!m.historial?.length && (
            <details className="mu-hist">
              <summary>Historial ({m.historial.length})</summary>
              <ul>{m.historial.map((h, k) => <li key={k} className="small"><span className="muted">{fmtDate(h.at, true)}</span> · {h.por ?? 'El Hub'}{h.origen === 'mcp' ? ' (Claude)' : ''}: {h.que}{h.de || h.a ? ` (${[h.de, h.a].filter(Boolean).join(' → ')})` : ''}</li>)}</ul>
            </details>
          )}
        </div>
      )}
    </Modal>
  );
}

// ---------- Cargar una a mano ----------

function NuevaMuestra({ asignar, meId, onClose, onListo }: { asignar: boolean; meId: number; onClose: () => void; onListo: (id: number) => void }) {
  const { meta } = useMeta();
  const toast = useToast();
  const [f, setF] = useState({ descripcion: '', proveedor: '', costo: '', estado: 'en_formas' as Estado, nota: '', owner: String(meId) });
  const [items, setItems] = useState([{ nombre: '', cantidad: '' }]);
  const [empresa, setEmpresa] = useState<Ref | null>(null);
  const [negocio, setNegocio] = useState<Ref | null>(null);
  const [guardando, setGuardando] = useState(false);
  const guardar = async () => {
    setGuardando(true);
    try {
      const r = await http<Muestra>('POST', '/recorridos/muestras', {
        descripcion: f.descripcion, proveedor: f.proveedor || undefined, costo: f.costo ? Number(f.costo.replace(/\./g, '').replace(',', '.')) : undefined, estado: f.estado, nota: f.nota || undefined,
        items: items.filter((i) => i.nombre.trim()).map((i) => ({ nombre: i.nombre, cantidad: i.cantidad ? Number(i.cantidad) : null })),
        company_id: empresa?.id, deal_id: negocio?.id, ...(asignar ? { owner_id: f.owner ? Number(f.owner) : null } : {}),
      });
      toast(r.estado === 'pedido' ? 'Cargada. Su negocio ya tiene un pedido: quedó «Terminó en pedido».' : 'Muestra cargada.');
      onListo(r.id);
    } catch (e) { toast((e as Error).message, true); }
    setGuardando(false);
  };
  const usuarios = meta.users.filter((u) => u.active && !u.deleted_at);
  return (
    <Modal title="Nueva muestra" onClose={onClose} wide
      footer={<><button type="button" className="btn" onClick={onClose}>Cancelar</button><button type="button" className="btn primary" disabled={!f.descripcion.trim() || guardando} onClick={guardar}>{guardando ? 'Guardando…' : 'Cargar'}</button></>}>
      <p className="small muted" style={{ marginTop: 0 }}>Para las que no salen de una orden de compra de Finnegans (de stock, del showroom). Las que se compran llegan solas.</p>
      <div className="mu-form">
        <label>Qué es y para quién<input className="input" autoFocus maxLength={300} value={f.descripcion} onChange={(e) => setF({ ...f, descripcion: e.target.value })} placeholder="Ej.: Mochilas para la propuesta de fin de año" /></label>
        <div>
          <div className="small muted">Productos</div>
          {items.map((it, k) => (
            <div key={k} className="row" style={{ gap: 6, marginTop: 4 }}>
              <input className="input" style={{ width: 80 }} inputMode="numeric" placeholder="Cant." value={it.cantidad} onChange={(e) => setItems(items.map((x, j) => (j === k ? { ...x, cantidad: e.target.value } : x)))} aria-label="Cantidad" />
              <input className="input grow" placeholder="Producto" value={it.nombre} onChange={(e) => setItems(items.map((x, j) => (j === k ? { ...x, nombre: e.target.value } : x)))} aria-label="Producto" />
              {items.length > 1 && <button type="button" className="btn ghost icon" aria-label="Sacar" onClick={() => setItems(items.filter((_, j) => j !== k))}><Icon name="x" size={14} /></button>}
            </div>
          ))}
          <button type="button" className="btn ghost sm" onClick={() => setItems([...items, { nombre: '', cantidad: '' }])}><Icon name="plus" size={14} />Otro producto</button>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <label className="grow">Proveedor (opcional)<input className="input" value={f.proveedor} onChange={(e) => setF({ ...f, proveedor: e.target.value })} /></label>
          <label>Costo (opcional)<input className="input" inputMode="decimal" value={f.costo} onChange={(e) => setF({ ...f, costo: e.target.value })} /></label>
        </div>
        <label>Dónde está<Select className="input" value={f.estado} onChange={(e) => setF({ ...f, estado: e.target.value as Estado })}>{MOVIBLES.map((e) => <option key={e} value={e}>{NOMBRE[e]}</option>)}</Select></label>
        {asignar && <label>Dueña<Select className="input" value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })}><option value="">Sin dueña</option>{usuarios.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></label>}
        <div><div className="small muted">Empresa</div><Elegir tipo="company" valor={empresa} onCambio={setEmpresa} /></div>
        <div><div className="small muted">Negocio</div><Elegir tipo="deal" valor={negocio} onCambio={setNegocio} /></div>
        <label>Nota (opcional)<textarea className="input" rows={2} maxLength={600} value={f.nota} onChange={(e) => setF({ ...f, nota: e.target.value })} /></label>
      </div>
    </Modal>
  );
}

// ---------- En la empresa, el negocio e Inicio ----------

interface Lista { muestras: Muestra[] }
const ESTADO_CORTO = (m: Muestra) => (m.pedir_de_vuelta ? `En el cliente hace ${m.dias_en_estado} días` : m.estado_nombre);
function FilaMuestra({ m }: { m: Muestra }) {
  return (
    <Link to={`/recorridos?tab=muestras&muestra=${m.id}`} className="assoc-item">
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="ellipsis">{m.descripcion}</div>
        <div className="small muted ellipsis">{[m.duena, m.oc, fmtDate(m.fecha)].filter(Boolean).join(' · ')}</div>
      </div>
      <span className={`mu-estado e-${m.estado}${m.pedir_de_vuelta ? ' tarde' : ''}`}>{ESTADO_CORTO(m)}</span>
    </Link>
  );
}

// La tarjeta «Muestras» de la empresa o del negocio: las que tiene atadas y que la persona ve (Marketing no: no la muestra).
export function MuestrasCard({ tipo, id }: { tipo: 'company' | 'deal'; id: number }) {
  const res = useAsync(() => http<Lista>('GET', `/recorridos/muestras${qs(tipo === 'company' ? { empresa: id } : { negocio: id })}`).catch(() => null), [tipo, id]);
  const lista = res.data?.muestras ?? [];
  if (!lista.length) return null;
  const afuera = lista.filter((m) => m.estado === 'en_cliente').length;
  return (
    <div className="panel assoc-card">
      <div className="panel-head">
        <h3>Muestras <span className="muted small">({lista.length}{afuera ? ` · ${afuera} en el cliente` : ''})</span></h3>
        <Link to="/recorridos?tab=muestras" className="small">Todas</Link>
      </div>
      {lista.slice(0, 6).map((m) => <FilaMuestra key={m.id} m={m} />)}
      {lista.length > 6 && <div className="small muted" style={{ padding: '6px 16px' }}>Y {lista.length - 6} más en Recorridos → Muestras.</div>}
    </div>
  );
}

// En Inicio: las muestras propias (o, para quien ve todas, las de todos) que hace más de 30 días tiene el cliente.
export function MuestrasInicio() {
  const { meta } = useMeta();
  const res = useAsync(() => http<Lista & { puede: { ve_todas: boolean } }>('GET', '/recorridos/muestras?vuelta=1').catch(() => null), []);
  const todas = !!res.data?.puede.ve_todas;
  const lista = (res.data?.muestras ?? []).filter((m) => todas || m.owner_id === meta.me.id);
  if (!lista.length) return null;
  return (
    <div className="panel">
      <div className="panel-head"><h2>Muestras para pedir de vuelta</h2><Link to="/recorridos?tab=muestras" className="small">Todas</Link></div>
      {lista.slice(0, 6).map((m) => <FilaMuestra key={m.id} m={m} />)}
    </div>
  );
}
