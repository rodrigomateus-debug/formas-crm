import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { http, qs, useAsync, useDebounced, useMeta, useToast, Icon, Cargando, AvisoError, fmtDate, recordUrl, type CrmRecord } from '../lib';
import { ThCol, useOrden } from '../tablas';
import { BarraPie } from '../vistas';
import { ChipFiltro, filaClic } from '../botones';
import { Drawer, Modal, MultiPick, RecordPicker, UserChip, useCierreAlta } from '../components';
import { Select } from '../Select';
import { Cuerpo, Escribir } from './Conversacion';
import { NcNumerosPanel } from './NcNumeros';

// No conformidades (pedido de Rodrigo del 09/12/2026; src/worker/noConformidades.ts, docs/NO-CONFORMIDADES.md): los reclamos
// de clientes, atados al pedido. Cada persona ve las suyas o lo que su permiso deja (administradores, Producción y Back
// office, todas). Se cargan desde acá (eligiendo el PDV y los productos afectados), desde la ficha del pedido y desde cada
// artículo de Producción. Lista o tablero por estado.

export interface Nc {
  id: number; numero: number; codigo: string; record_id: number | null; pedido: string | null; company_id: number | null; empresa: string | null;
  npdv: string | null; cliente: string | null; unidad: string | null; vendedor_id: number | null; vendedor: string | null; fecha_reclamo: string; canal: string;
  canal_otro: string | null; destino: string; causa: string | null; severidad: string | null; evento: number; fecha_preferida: string | null; descripcion: string;
  accion: string | null; area: string | null; responsable_id: number | null; responsable: string | null; fecha_solucion: string | null; costo: number | null;
  estado: string; fecha_cierre: string | null; verificacion: string | null; obs: string | null; todos_productos: number; origen: string; created_by: number | null;
  cargo: string | null; created_at: string; updated_at: string; vence: string | null; vencida: boolean; productos?: string | null; adjuntos_n?: number;
  contencion?: string | null; correctiva?: string | null; correctiva_motivo?: string | null; origen_falla?: string | null; no_detectado?: string | null;
  verif_criterio?: string | null; verif_fecha?: string | null; resuelta_at?: string | null; costo_reposicion?: number | null; costo_flete?: number | null;
  costo_descuento?: number | null; costo_horas?: number | null; costo_otros?: number | null; recupero?: number | null;
  etapa?: string | null; etapa_texto?: string | null; atraso?: number; vence_cliente?: string | null;
  cliente_contacto?: string | null; cliente_oferta?: string | null; cliente_acepto?: string | null; satisfaccion?: number | null; satisfaccion_obs?: string | null;
  proveedor?: string | null; proveedor_reclamo?: string | null; proveedor_respuesta?: string | null;
}
interface Item { id?: number; task_id: string | null; codigo: string | null; nombre: string; cantidad: number | null; afectada: number | null; proveedor: string | null; impresor: string | null }
interface Adjunto { id: number; nombre: string; mime: string; size: number; user_id: number | null; created_at: string }
interface Detalle extends Nc {
  items: Item[]; adjuntos: Adjunto[]; historial: Array<{ campo: string; de: string | null; a: string | null; nombre: string | null; origen: string | null; created_at: string }>;
  puede: { editar: boolean; tratar: boolean; borrar: boolean; tomar?: boolean; cliente?: boolean }; ya_no_la_ves?: boolean; porques: string[]; proveedor_sugerido?: string | null;
  notas: Array<{ id: number; user_id: number | null; autor: string | null; body: string; source: string; created_at: string }>;
}
interface Opciones { estados: string[]; severidades: string[]; sla: Record<string, number>; causas: string[]; canales: string[]; destinos: string[]; areas: string[]; verificaciones: string[];
  origenes: string[]; dias_verificar: number; aceptos?: string[];
  puede: { cargar: boolean; gestionar: boolean; ve_todas: boolean } }
interface Articulo { task_id: string | null; nombre: string; codigo: string | null; cantidad: number | null; estado: string | null; talle: string | null; proveedor: string | null; impresor: string | null }

const TONO_ESTADO: Record<string, string> = { 'Pendiente de aprobación': 'warn', 'En proceso': 'info', 'En verificación': 'info', Cerrada: 'ok', Reabierta: 'bad' };
const TONO_SEV: Record<string, string> = { Leve: 'info', Moderada: 'warn', Grave: 'bad', Crítica: 'bad' };
// El costo desglosado (parte 4, P12).
const COSTOS: Array<[string, string]> = [['costo_reposicion', 'Reposición'], ['costo_flete', 'Flete'], ['costo_descuento', 'Descuento o nota de crédito'],
  ['costo_horas', 'Horas'], ['costo_otros', 'Otros']];
const pesos = (x: number | null | undefined) => (x == null ? '—' : `$ ${x.toLocaleString('es-AR', { maximumFractionDigits: 2 })}`);
const dia = (iso: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(2, 4)}` : '');

let opcionesCache: Opciones | null = null;
export function useOpcionesNc() {
  const [o, setO] = useState<Opciones | null>(opcionesCache);
  useEffect(() => { if (!o) http<Opciones>('GET', '/no-conformidades/opciones').then((r) => { opcionesCache = r; setO(r); }).catch(() => {}); }, [o]);
  return o;
}

export default function NoConformidadesPage() {
  const { meta } = useMeta();
  const [tab, setTab] = useState<'lista' | 'numeros' | 'avisos'>('lista');
  const admin = meta.me.role === 'admin';
  const tabs = (
    <div className="tabs" role="tablist">
      {([['lista', 'No conformidades'], ['numeros', 'Números'], ...(admin ? [['avisos', 'Avisos']] : [])] as Array<[typeof tab, string]>).map(([k, l]) => (
        <button key={k} type="button" role="tab" aria-selected={tab === k} className={`tab${tab === k ? ' on' : ''}`} onClick={() => setTab(k)}>{l}</button>
      ))}
    </div>
  );
  return (
    <div className="content nc">
      {tab === 'lista' ? <Registro tabs={tabs} /> : <>
        <div className="page-head"><h1>No conformidades</h1></div>
        {tabs}
        {tab === 'numeros' ? <NcNumerosPanel /> : <AvisosConfig />}
      </>}
    </div>
  );
}

// Quién recibe los avisos de cada área (ncAvisos.ts): administradores.
function AvisosConfig() {
  const { meta } = useMeta();
  const toast = useToast();
  const res = useAsync(() => http<Record<string, number[]>>('GET', '/no-conformidades/avisos'), []);
  const [cfg, setCfg] = useState<Record<string, number[]> | null>(null);
  useEffect(() => { if (res.data) setCfg(res.data); }, [res.data]);
  const opciones = meta.users.filter((u) => u.active && !u.deleted_at).sort((a, b) => a.name.localeCompare(b.name)).map((u) => ({ value: String(u.id), label: u.name }));
  const GRUPOS: Array<[string, string, string]> = [
    ['administracion', 'Administración', 'Las no conformidades que van a Administración o pasan a esa área.'],
    ['produccion', 'Producción', 'Las que van a Producción o pasan a esa área.'],
    ['ventas_corporate', 'Ventas, Corporate', 'Las del área Ventas de pedidos Corporate (además de la ejecutiva de la cuenta).'],
    ['ventas_shop', 'Ventas, Formas Shop', 'Las del área Ventas de pedidos de Formas Shop (además de la ejecutiva de la cuenta).'],
    ['grave', 'Graves y críticas', 'Cuando una pasa a Grave o Crítica, además del área.'],
  ];
  const guardar = async () => {
    try { setCfg(await http('PUT', '/no-conformidades/avisos', cfg)); toast('Guardado.'); } catch (e) { toast((e as Error).message, true); }
  };
  if (res.error) return <AvisoError mensaje={res.error} reintentar={res.reload} />;
  if (!cfg) return <Cargando />;
  return (
    <div className="stack" style={{ maxWidth: 640 }}>
      <p className="muted small">Les llega un aviso en la campanita y un mail (aunque no tengan prendido «Avisos por mail»). Al cerrarse, el aviso va a quien la cargó y a la ejecutiva de la cuenta. Logística y Compras no reciben avisos, como en Formas Studio.</p>
      {GRUPOS.map(([k, t, d]) => (
        <div key={k} className="field"><span>{t}</span>
          <MultiPick options={opciones} values={(cfg[k] ?? []).map(String)} onChange={(v) => setCfg({ ...cfg, [k]: v.map(Number) })} ariaLabel={t} />
          <span className="small muted">{d}</span>
        </div>
      ))}
      <div><button type="button" className="btn primary" onClick={guardar}>Guardar</button></div>
    </div>
  );
}

function Registro({ tabs }: { tabs: React.ReactNode }) {
  const opc = useOpcionesNc();
  const [params, setParams] = useSearchParams();
  const [vista, setVista] = useState<'lista' | 'tablero'>(() => (localStorage.getItem('nc:vista') === 'tablero' ? 'tablero' : 'lista'));
  // ?q= viene de la alerta de un producto (Producción, Productos): ahí interesan también las cerradas.
  const [q, setQ] = useState(() => params.get('q') ?? '');
  const dq = useDebounced(q, 300);
  const [abiertas, setAbiertas] = useState(() => !params.get('q'));
  const [mias, setMias] = useState(false);
  const [vencidas, setVencidas] = useState(false);
  const [severidad, setSeveridad] = useState('');
  const [area, setArea] = useState('');
  const [cargar, setCargar] = useState(false);
  const abierta = Number(params.get('nc')) || null;
  const abrir = (id: number | null) => setParams(id ? { nc: String(id) } : {}, { replace: false });
  // En el tablero se ven también las cerradas (su columna).
  const res = useAsync(() => http<{ items: Nc[]; total: number }>('GET', `/no-conformidades${qs({ q: dq || undefined, abiertas: abiertas && vista === 'lista' ? 1 : undefined,
    mias: mias ? 1 : undefined, vencidas: vencidas ? 1 : undefined, severidad: severidad || undefined, area: area || undefined })}`), [dq, abiertas, mias, vencidas, severidad, area, vista]);
  useEffect(() => { localStorage.setItem('nc:vista', vista); }, [vista]);
  const items = res.data?.items ?? [];
  return (
    <>
      <div className="page-head">
        <h1>No conformidades</h1>
        <span className="grow" />
        {opc?.puede.cargar && <button type="button" className="btn primary" onClick={() => setCargar(true)}><Icon name="plus" size={16} />Cargar no conformidad</button>}
      </div>
      {tabs}
      <div className="row wrap nc-filtros">
        <div className="seg" role="group" aria-label="Vista">
          <button type="button" className={vista === 'lista' ? 'on' : ''} onClick={() => setVista('lista')}><Icon name="table" size={14} />Lista</button>
          <button type="button" className={vista === 'tablero' ? 'on' : ''} onClick={() => setVista('tablero')}><Icon name="board" size={14} />Tablero</button>
        </div>
        {vista === 'lista' && <ChipFiltro on={abiertas} onClick={() => setAbiertas(!abiertas)}>Solo abiertas</ChipFiltro>}
        {opc?.puede.ve_todas && <ChipFiltro on={mias} onClick={() => setMias(!mias)}>Las mías</ChipFiltro>}
        <ChipFiltro on={vencidas} onClick={() => setVencidas(!vencidas)} title="Pasaron el plazo del paso en que están">Vencidas</ChipFiltro>
        <Select className="input sm" style={{ width: 170 }} value={severidad} onChange={(e) => setSeveridad(e.target.value)} aria-label="Severidad">
          <option value="">Toda severidad</option>{opc?.severidades.map((s) => <option key={s} value={s}>{s}</option>)}
        </Select>
        <Select className="input sm" style={{ width: 170 }} value={area} onChange={(e) => setArea(e.target.value)} aria-label="Área">
          <option value="">Toda área</option>{opc?.areas.map((s) => <option key={s} value={s}>{s}</option>)}
        </Select>
        <div className="search a-la-derecha"><Icon name="search" /><input className="input" placeholder="Buscar por número, PDV, cliente o producto…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      </div>
      {res.error && <AvisoError mensaje={res.error} reintentar={res.reload} />}
      {!res.data && !res.error && <Cargando />}
      {res.data && !items.length && <p className="muted">{dq ? `Ninguna no conformidad con «${dq}»` : 'No hay no conformidades'}{abiertas && vista === 'lista' ? ' abiertas' : ''}{severidad || area || mias || vencidas ? ' con estos filtros' : ''}.</p>}
      {res.data && !!items.length && (vista === 'lista' ? <Lista items={items} estados={opc?.estados ?? []} severidades={opc?.severidades ?? []} onAbrir={abrir} /> : <Tablero items={items} estados={opc?.estados ?? []} onAbrir={abrir} />)}
      {cargar && <CargarNc onClose={() => setCargar(false)} onListo={(n) => { setCargar(false); res.reload(); abrir(n.id); }} />}
      {abierta && <DetalleNc id={abierta} onClose={() => abrir(null)} onCambio={res.reload} />}
      {res.data && <BarraPie onRecargar={res.reload} total={`${res.data.total.toLocaleString('es-AR')} ${res.data.total === 1 ? 'no conformidad' : 'no conformidades'}`} />}
    </>
  );
}

function Estado({ e }: { e: string }) { return <span className={`tag ${TONO_ESTADO[e] ?? ''}`}>{e}</span>; }
function Severidad({ s }: { s: string | null }) { return s ? <span className={`tag ${TONO_SEV[s] ?? ''}`}>{s}</span> : <span className="muted">—</span>; }
// El plazo del paso en que está (parte 5: días hábiles): tomarla, decidir qué hacemos, resolverla o revisar la eficacia.
function Vence({ n }: { n: Nc }) {
  if (!n.vence || n.estado === 'Cerrada') return <span className="muted">{n.estado === 'Cerrada' ? dia(n.fecha_cierre) : '—'}</span>;
  return <span className={n.vencida ? 'bad-text' : ''} title={`${n.etapa_texto ? `Para ${n.etapa_texto}` : 'Plazo'}${n.vencida ? ` · ${n.atraso} ${n.atraso === 1 ? 'día hábil' : 'días hábiles'} de atraso` : ''}`}>
    {dia(n.vence)}{n.etapa_texto && <span className="small muted"> · {n.etapa_texto}</span>}</span>;
}

// La lista (docs/TABLAS.md): se ordena por cualquier columna; severidad y estado en su orden (no alfabético).
function Lista({ items, estados, severidades, onAbrir }: { items: Nc[]; estados: string[]; severidades: string[]; onAbrir: (id: number) => void }) {
  const rango = (lista: string[], v: string | null) => (v == null ? null : lista.indexOf(v) < 0 ? lista.length : lista.indexOf(v));
  const { filas, orden, setOrden } = useOrden(items, {
    numero: (n) => n.numero, fecha: (n) => n.fecha_reclamo, pdv: (n) => n.npdv, cliente: (n) => n.empresa ?? n.cliente, productos: (n) => n.productos,
    causa: (n) => n.causa, severidad: (n) => rango(severidades, n.severidad), estado: (n) => rango(estados, n.estado), area: (n) => n.area,
    responsable: (n) => n.responsable, plazo: (n) => (n.estado === 'Cerrada' ? n.fecha_cierre : n.vence),
  }, null, 'no-conformidades');
  return (
    <div className="table-wrap tabla-alta">
      <table className="grid">
        <thead><tr><ThCol col="numero" orden={orden} onOrden={setOrden}>N°</ThCol><ThCol col="fecha" orden={orden} onOrden={setOrden}>Fecha</ThCol><ThCol col="pdv" orden={orden} onOrden={setOrden}>PDV</ThCol><ThCol col="cliente" orden={orden} onOrden={setOrden}>Cliente</ThCol>
          <ThCol col="productos" orden={orden} onOrden={setOrden}>Productos</ThCol><ThCol col="causa" orden={orden} onOrden={setOrden}>Causa</ThCol>
          <ThCol col="severidad" orden={orden} onOrden={setOrden}>Severidad</ThCol><ThCol col="estado" orden={orden} onOrden={setOrden} titulo="Ordenar por el paso en que está">Estado</ThCol>
          <ThCol col="area" orden={orden} onOrden={setOrden}>Área</ThCol><ThCol col="responsable" orden={orden} onOrden={setOrden}>Responsable</ThCol><ThCol col="plazo" orden={orden} onOrden={setOrden}>Plazo</ThCol></tr></thead>
        <tbody>
          {filas.map((n) => (
            <tr key={n.id} className="fila-clic" {...filaClic(() => onAbrir(n.id))}>
              <td><a className="nc-num" href={`?nc=${n.id}`} onClick={(e) => { e.preventDefault(); onAbrir(n.id); }}>{n.codigo}</a></td>
              <td>{dia(n.fecha_reclamo)}</td>
              <td>{n.npdv ?? '—'}</td>
              <td title={n.cliente ?? ''}>{n.empresa ?? n.cliente ?? '—'}</td>
              <td title={n.productos ?? ''}>{n.productos ?? <span className="muted">—</span>}</td>
              <td>{n.causa ?? '—'}</td>
              <td><Severidad s={n.severidad} /></td>
              <td><Estado e={n.estado} /></td>
              <td>{n.area ?? <span className="muted">Sin área</span>}</td>
              <td>{n.responsable_id ? <UserChip id={n.responsable_id} name={n.responsable} /> : n.responsable ?? <span className="muted">Sin asignar</span>}</td>
              <td><Vence n={n} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Tablero({ items, estados, onAbrir }: { items: Nc[]; estados: string[]; onAbrir: (id: number) => void }) {
  return (
    <div className="board">
      {estados.map((e) => {
        const col = items.filter((n) => n.estado === e);
        return (
          <div key={e} className="col">
            <div className="col-head"><div className="t"><Estado e={e} /><span className="n">{col.length}</span></div></div>
            <div className="col-body nc-col">
              {col.map((n) => (
                <button key={n.id} type="button" className="card nc-card" onClick={() => onAbrir(n.id)}>
                  <div className="row"><b>{n.codigo}</b><span className="grow" /><Severidad s={n.severidad} /></div>
                  <div className="ellipsis">{n.empresa ?? n.cliente ?? 'Sin cliente'}{n.npdv ? ` · PDV ${n.npdv}` : ''}</div>
                  <div className="small muted ellipsis">{n.causa ?? n.descripcion}</div>
                  <div className="row small"><span className="muted">{n.area ?? 'Sin área'}</span><span className="grow" /><Vence n={n} /></div>
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ---------- Cargar ----------

// El formulario de carga. Desde la lista se elige el pedido (PDV); desde la ficha del pedido o un artículo de Producción, ya
// viene elegido (y, desde un artículo, ese producto ya marcado).
export function CargarNc({ onClose, onListo, recordId, pedidoNombre, taskId }: {
  onClose: () => void; onListo: (n: Nc) => void; recordId?: number; pedidoNombre?: string; taskId?: string;
}) {
  const opc = useOpcionesNc();
  const toast = useToast();
  const [pedido, setPedido] = useState<{ id: number; name: string } | null>(recordId ? { id: recordId, name: pedidoNombre ?? `Pedido ${recordId}` } : null);
  const [arts, setArts] = useState<Articulo[] | null>(null);
  const [fuente, setFuente] = useState<string>('');
  const [elegidos, setElegidos] = useState<Record<string, { on: boolean; afectada: string }>>(taskId ? { [taskId]: { on: true, afectada: '' } } : {});
  const [f, setF] = useState({ fecha_reclamo: new Date().toLocaleDateString('sv-SE'), canal: 'Cliente', canal_otro: '', destino: '', causa: '', severidad: '', evento: false, fecha_preferida: '', descripcion: '' });
  const [archivos, setArchivos] = useState<File[]>([]);
  const [guardando, setGuardando] = useState(false);
  const cerrar = useCierreAlta({ f, pedido: pedido?.id, archivos: archivos.map((a) => a.name), elegidos }, guardando, onClose);
  const clave = (a: Articulo) => a.task_id ?? `n:${a.nombre}`;
  useEffect(() => {
    if (!pedido) { setArts(null); return; }
    // Si se cambia de pedido antes de que conteste, los artículos del anterior no se cargan en el nuevo.
    let vigente = true;
    setArts(null);
    http<{ fuente: string; articulos: Articulo[] }>('GET', `/no-conformidades/pedido/${pedido.id}/articulos`).then((r) => {
      if (!vigente) return;
      setArts(r.articulos); setFuente(r.fuente);
      setElegidos(taskId ? { [taskId]: { on: true, afectada: '' } } : {});
    }).catch((e) => { if (vigente) { toast((e as Error).message, true); setArts([]); } });
    return () => { vigente = false; };
  }, [pedido?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof typeof f, v: unknown) => setF({ ...f, [k]: v });
  const guardar = async () => {
    if (!pedido) return toast('Elegí el pedido (PDV).', true);
    if (!f.destino) return toast('Elegí a quién va: Administración o Producción.', true);
    if (!f.descripcion.trim()) return toast('Contá qué pasó.', true);
    setGuardando(true);
    try {
      const items = (arts ?? []).filter((a) => elegidos[clave(a)]?.on).map((a) => ({ task_id: a.task_id, nombre: a.nombre, cantidad: a.cantidad, afectada: elegidos[clave(a)].afectada || null }));
      const n = await http<Nc>('POST', '/no-conformidades', { record_id: pedido.id, ...f, causa: f.causa || null, severidad: f.severidad || null, fecha_preferida: f.fecha_preferida || null, items });
      if (archivos.length) {
        const fd = new FormData();
        for (const a of archivos) fd.append('archivo', a);
        await http('POST', `/no-conformidades/${n.id}/adjuntos`, fd).catch((e) => toast(`${n.codigo} quedó cargada, pero los archivos no: ${(e as Error).message}`, true));
      }
      toast(`${n.codigo} cargada.`);
      onListo(n);
    } catch (e) { toast((e as Error).message, true); } finally { setGuardando(false); }
  };
  return (
    <Modal title="Cargar no conformidad" onClose={cerrar} wide
      footer={<><button type="button" className="btn" onClick={cerrar}>Cancelar</button><button type="button" className="btn primary" disabled={guardando || !pedido} onClick={guardar}>{guardando ? 'Guardando…' : 'Cargar'}</button></>}>
      <div className="stack nc-form">
        <div className="field">
          <span>Pedido (PDV)</span>
          {pedido ? (
            <div className="row"><b className="ellipsis">{pedido.name}</b>{!recordId && <button type="button" className="btn sm ghost" onClick={() => setPedido(null)}>Cambiar</button>}</div>
          ) : <RecordPicker type="order" placeholder="Buscá el pedido por número de PDV o cliente…" onPick={(r: CrmRecord) => setPedido({ id: r.id, name: r.name })} />}
        </div>
        {pedido && (
          <div className="field">
            <span>Productos afectados{fuente === 'pedido' ? ' (del pedido: todavía no está en Producción)' : ''}</span>
            {!arts ? <Cargando /> : !arts.length ? <span className="muted small">El pedido no tiene productos cargados. Contalo en la descripción.</span> : (
              <div className="nc-arts">
                {arts.map((a) => {
                  const k = clave(a), e = elegidos[k];
                  return (
                    <label key={k} className={`nc-art${e?.on ? ' on' : ''}`}>
                      <input type="checkbox" checked={!!e?.on} onChange={(ev) => setElegidos({ ...elegidos, [k]: { on: ev.target.checked, afectada: e?.afectada ?? '' } })} />
                      <span className="grow" style={{ minWidth: 0 }}>
                        <span className="ellipsis" style={{ display: 'block' }}>{a.nombre}{a.talle ? ` · ${a.talle}` : ''}</span>
                        <span className="small muted ellipsis" style={{ display: 'block' }}>{[a.cantidad != null ? `${a.cantidad} u.` : '', a.proveedor && `Proveedor: ${a.proveedor}`, a.impresor && `Impresor: ${a.impresor}`].filter(Boolean).join(' · ')}</span>
                      </span>
                      {e?.on && <input className="input sm" style={{ width: 110 }} inputMode="numeric" placeholder="Afectadas" aria-label={`Unidades afectadas de ${a.nombre}`}
                        value={e.afectada} onChange={(ev) => setElegidos({ ...elegidos, [k]: { on: true, afectada: ev.target.value } })} />}
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        )}
        <div className="nc-grid">
          <label className="field">Fecha del reclamo<input className="input" type="date" value={f.fecha_reclamo} onChange={(e) => set('fecha_reclamo', e.target.value)} /></label>
          <label className="field">A quién va<Select value={f.destino} placeholder="Elegí…" onChange={(e) => set('destino', e.target.value)} aria-label="A quién va">
            {opc?.destinos.map((d) => <option key={d} value={d}>{d}</option>)}</Select></label>
          <label className="field">Por dónde llegó<Select value={f.canal} onChange={(e) => set('canal', e.target.value)} aria-label="Canal">
            {opc?.canales.map((d) => <option key={d} value={d}>{d}</option>)}</Select></label>
          {f.canal === 'Otros' && <label className="field">¿Cuál?<input className="input" value={f.canal_otro} onChange={(e) => set('canal_otro', e.target.value)} /></label>}
          <label className="field">Causa<Select value={f.causa} placeholder="Elegí…" onChange={(e) => set('causa', e.target.value)} aria-label="Causa">
            <option value="">Sin definir</option>{opc?.causas.map((d) => <option key={d} value={d}>{d}</option>)}</Select></label>
          <label className="field">Severidad<Select value={f.severidad} placeholder="Elegí…" onChange={(e) => set('severidad', e.target.value)} aria-label="Severidad">
            <option value="">Sin definir</option>{opc?.severidades.map((d) => <option key={d} value={d}>{d}{opc.sla[d] ? ` (${opc.sla[d]} días)` : ''}</option>)}</Select></label>
          <label className="field">Lo necesita resuelto para<input className="input" type="date" value={f.fecha_preferida} onChange={(e) => set('fecha_preferida', e.target.value)} /></label>
        </div>
        <label className="row small"><input type="checkbox" checked={f.evento} onChange={(e) => set('evento', e.target.checked)} />Era para un evento con fecha</label>
        <label className="field">Qué pasó<textarea className="input" rows={4} value={f.descripcion} onChange={(e) => set('descripcion', e.target.value)} placeholder="Qué reclama el cliente, cuántas unidades, qué se ve en las fotos…" /></label>
        <label className="field">Fotos, videos o documentos
          <input type="file" multiple accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx" onChange={(e) => setArchivos([...(e.target.files ?? [])])} />
        </label>
      </div>
    </Modal>
  );
}

// ---------- Detalle ----------

export function DetalleNc({ id, onClose, onCambio }: { id: number; onClose: () => void; onCambio?: () => void }) {
  const opc = useOpcionesNc();
  const { meta } = useMeta();
  const toast = useToast();
  const res = useAsync(() => http<Detalle>('GET', `/no-conformidades/${id}`), [id]);
  const [cambios, setCambios] = useState<Record<string, unknown>>({});
  const [guardando, setGuardando] = useState(false);
  useEffect(() => setCambios({}), [id]);
  const n = res.data;
  const v = (k: keyof Detalle) => (k in cambios ? cambios[k] : n?.[k]) as any;
  const set = (k: string, val: unknown) => setCambios({ ...cambios, [k]: val });
  const usuarios = useMemo(() => meta.users.filter((u) => u.active && !u.deleted_at).sort((a, b) => a.name.localeCompare(b.name)), [meta.users]);
  const guardar = async (extra: Record<string, unknown> = {}) => {
    if (!n) return;
    let motivo: string | undefined;
    if ('fecha_solucion' in cambios && n.fecha_solucion && cambios.fecha_solucion !== n.fecha_solucion) {
      const m = window.prompt('¿Por qué cambia la fecha comprometida de solución? Queda en el historial.');
      if (!m?.trim()) return;
      motivo = m.trim();
    }
    setGuardando(true);
    try {
      const r = await http<Detalle>('PATCH', `/no-conformidades/${id}`, { ...cambios, ...extra, ...(motivo ? { motivo_fecha: motivo } : {}), base: n.updated_at });
      setCambios({}); onCambio?.();
      if (r.ya_no_la_ves) { toast('Guardado. Con este cambio ya no está entre las que ves.'); onClose(); return; }
      res.reload(); toast('Guardado.');
    } catch (e) { toast((e as Error).message, true); } finally { setGuardando(false); }
  };
  const subir = async (files: FileList | null) => {
    if (!files?.length) return;
    const fd = new FormData();
    for (const a of files) fd.append('archivo', a);
    try { await http('POST', `/no-conformidades/${id}/adjuntos`, fd); res.reload(); onCambio?.(); } catch (e) { toast((e as Error).message, true); }
  };
  const quitar = async (a: Adjunto) => {
    if (!window.confirm(`¿Sacar ${a.nombre}?`)) return;
    try { await http('DELETE', `/no-conformidades/adjuntos/${a.id}`); res.reload(); onCambio?.(); } catch (e) { toast((e as Error).message, true); }
  };
  const nota = async (body: string) => {
    try { await http('POST', `/no-conformidades/${id}/notas`, { texto: body }); res.reload(); onCambio?.(); return true; } catch (e) { toast((e as Error).message, true); return false; }
  };
  const asignarPedido = async (r: CrmRecord) => {
    if (!n || !window.confirm(`¿Poner ${n.codigo} en ${r.name}?`)) return;
    try { await http('PATCH', `/no-conformidades/${id}`, { record_id: r.id, base: n.updated_at }); res.reload(); onCambio?.(); toast('Listo: quedó en el pedido.'); } catch (e) { toast((e as Error).message, true); }
  };
  const tomar = async () => {
    try { await http('POST', `/no-conformidades/${id}/tomar`); setCambios({}); res.reload(); onCambio?.(); toast('Es tuya: te quedó una tarea para resolverla.'); } catch (e) { toast((e as Error).message, true); }
  };
  const borrar = async () => {
    if (!n || !window.confirm(`¿Borrar ${n.codigo}? Deja de verse en la lista.`)) return;
    try { await http('DELETE', `/no-conformidades/${id}`); onCambio?.(); onClose(); toast(`${n.codigo} borrada.`); } catch (e) { toast((e as Error).message, true); }
  };
  const sucio = Object.keys(cambios).length > 0;
  const ed = !!n?.puede.editar, tr = !!n?.puede.tratar, cl = !!n?.puede.cliente;
  return (
    <Drawer title={n ? `${n.codigo}${n.empresa || n.cliente ? ` · ${n.empresa ?? n.cliente}` : ''}` : 'No conformidad'} onClose={onClose}
      actions={n?.puede.borrar ? <button type="button" className="btn ghost icon danger" title="Borrar" aria-label="Borrar" onClick={borrar}><Icon name="trash" size={16} /></button> : undefined}
      footer={n && (ed || tr) ? <><span className="grow" /><button type="button" className="btn" disabled={!sucio} onClick={() => setCambios({})}>Descartar</button>
        <button type="button" className="btn primary" disabled={!sucio || guardando} onClick={() => guardar()}>{guardando ? 'Guardando…' : 'Guardar'}</button></> : undefined}>
      {res.error && <AvisoError mensaje={res.error} reintentar={res.reload} />}
      {!n && !res.error && <Cargando />}
      {n && (
        <div className="stack nc-detalle">
          <div className="row wrap">
            <Estado e={n.estado} />{n.severidad && <Severidad s={n.severidad} />}
            {n.vence && n.estado !== 'Cerrada' && <span className={`small${n.vencida ? ' bad-text' : ' muted'}`} title="En días hábiles">{n.etapa_texto ? `Para ${n.etapa_texto}: ` : ''}{n.vencida ? 'venció' : 'vence'} el {dia(n.vence)}{n.vencida && n.atraso ? ` (${n.atraso} ${n.atraso === 1 ? 'día hábil' : 'días hábiles'})` : ''}</span>}
 <span className="grow" />
            {n.puede.tomar && <button type="button" className="btn sm primary" onClick={tomar} title="Quedás de responsable, con una tarea para resolverla">La tomo</button>}
            {n.record_id && <Link className="btn sm" to={recordUrl('order', n.record_id)}><Icon name="order" size={14} />{n.npdv ? `PDV ${n.npdv}` : 'Pedido'}</Link>}
          </div>
          <div className="small muted">
            Cargada por {n.cargo ?? 'alguien'} el {fmtDate(n.created_at)}{n.origen === 'mcp' ? ' (desde Claude)' : n.origen === 'studio' ? ' (en Formas Studio)' : ''}
            {n.vendedor ? ` · Cuenta de ${n.vendedor}` : ''}{n.unidad ? ` · ${n.unidad}` : ''}
          </div>

          {!ed && meta.me.role !== 'viewer' && <p className="small muted">La lleva Producción: la podés ver, pero no cambiar.</p>}

          <h3>El reclamo</h3>
          <div className="nc-grid">
            <label className="field">Fecha del reclamo<input className="input" type="date" disabled={!ed} value={v('fecha_reclamo') ?? ''} onChange={(e) => set('fecha_reclamo', e.target.value)} /></label>
            <label className="field">A quién va<Select disabled={!ed} value={v('destino')} onChange={(e) => set('destino', e.target.value)} aria-label="A quién va">
              {opc?.destinos.map((d) => <option key={d} value={d}>{d}</option>)}</Select></label>
            <label className="field">Por dónde llegó<Select disabled={!ed} value={v('canal')} onChange={(e) => set('canal', e.target.value)} aria-label="Canal">
              {opc?.canales.map((d) => <option key={d} value={d}>{d}</option>)}</Select></label>
            <label className="field">Causa<Select disabled={!ed} value={v('causa') ?? ''} onChange={(e) => set('causa', e.target.value || null)} aria-label="Causa">
              <option value="">Sin definir</option>{opc?.causas.map((d) => <option key={d} value={d}>{d}</option>)}</Select></label>
            <label className="field">Severidad<Select disabled={!ed} value={v('severidad') ?? ''} onChange={(e) => set('severidad', e.target.value || null)} aria-label="Severidad">
              <option value="">Sin definir</option>{opc?.severidades.map((d) => <option key={d} value={d}>{d}</option>)}</Select></label>
            <label className="field">Lo necesita resuelto para<input className="input" type="date" disabled={!ed} value={v('fecha_preferida') ?? ''} onChange={(e) => set('fecha_preferida', e.target.value || null)} /></label>
          </div>
          <label className="field">Qué pasó<textarea className="input" rows={4} disabled={!ed} value={v('descripcion') ?? ''} onChange={(e) => set('descripcion', e.target.value)} /></label>
          {!!n.items.length && (
            <div className="field"><span>Productos afectados</span>
              <ul className="nc-items">{n.items.map((i) => <li key={i.id}><b>{i.nombre}</b>{i.afectada != null ? ` · ${i.afectada} afectadas` : ''}{i.cantidad != null ? ` de ${i.cantidad}` : ''}
                {(i.proveedor || i.impresor) && <span className="small muted"> · {[i.proveedor && `Proveedor: ${i.proveedor}`, i.impresor && `Impresor: ${i.impresor}`].filter(Boolean).join(' · ')}</span>}</li>)}</ul>
            </div>
          )}
          <div className="field"><span>Archivos</span>
            <div className="nc-adjuntos">
              {n.adjuntos.map((a) => (
                <div key={a.id} className="nc-adj">
                  <a href={`/api/no-conformidades/adjuntos/${a.id}`} target="_blank" rel="noreferrer">
                    {a.mime.startsWith('image/') ? <img src={`/api/no-conformidades/adjuntos/${a.id}`} alt={a.nombre} loading="lazy" /> : <span className="nc-adj-ic"><Icon name="clip" size={18} /></span>}
                    <span className="small ellipsis">{a.nombre}</span>
                  </a>
                  {ed && (a.user_id === meta.me.id || n.puede.borrar) && <button type="button" className="btn ghost icon sm" aria-label={`Sacar ${a.nombre}`} onClick={() => quitar(a)}><Icon name="x" size={14} /></button>}
                </div>
              ))}
              {!n.adjuntos.length && <span className="muted small">Sin archivos.</span>}
            </div>
            {ed && <label className="btn sm"><Icon name="upload" size={14} />Agregar archivos<input type="file" hidden multiple accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx" onChange={(e) => subir(e.target.files)} /></label>}
          </div>

          {!n.record_id && n.puede.borrar && (
            <div className="field"><span>Sin pedido (vino así de Formas Studio): elegilo para sumarle notas y verla en el pedido</span>
              <RecordPicker type="order" placeholder="Buscá el pedido por número de PDV o cliente…" onPick={asignarPedido} /></div>
          )}

          <h3>El tratamiento</h3>
          {!tr && <p className="small muted">Lo completan quien gestiona las no conformidades (administradores y Producción), su responsable y el área a la que le toca.</p>}
          <div className="nc-grid">
            <label className="field">Estado<Select disabled={!tr} value={v('estado')} onChange={(e) => set('estado', e.target.value)} aria-label="Estado">
              {opc?.estados.map((d) => <option key={d} value={d}>{d}</option>)}</Select></label>
            <label className="field">Área responsable<Select disabled={!tr} value={v('area') ?? ''} onChange={(e) => set('area', e.target.value || null)} aria-label="Área">
              <option value="">Sin área</option>{opc?.areas.map((d) => <option key={d} value={d}>{d}</option>)}</Select></label>
            <label className="field">Responsable<Select disabled={!tr} value={v('responsable_id') ?? ''} onChange={(e) => set('responsable_id', e.target.value ? Number(e.target.value) : null)} aria-label="Responsable">
              <option value="">{n.responsable && !n.responsable_id ? n.responsable : 'Sin asignar'}</option>{usuarios.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></label>
            <label className="field" title="Si ya tenía una, cambiarla pide el motivo">Fecha comprometida de solución<input className="input" type="date" disabled={!tr} value={v('fecha_solucion') ?? ''} onChange={(e) => set('fecha_solucion', e.target.value || null)} /></label>
            {v('estado') === 'Cerrada' && <label className="field">Fecha de cierre<input className="input" type="date" disabled={!tr} value={v('fecha_cierre') ?? ''} onChange={(e) => set('fecha_cierre', e.target.value || null)} /></label>}
          </div>
          <p className="small muted">Resuelta para el cliente pasa a «En verificación»; cuando se comprobó que no se repite, a «Cerrada». Para cualquiera de las dos hace falta lo que
            hicimos con el pedido, dónde se originó y qué cambiamos (o por qué no hace falta){GRAVES.includes(v('severidad')) ? '; por ser grave, además tres «¿por qué?» y por qué no lo vimos antes' : ''}.</p>
          <label className="field">Qué frenamos ya<textarea className="input" rows={2} disabled={!tr} placeholder="El resto del lote, lo que está en depósito…" value={v('contencion') ?? ''} onChange={(e) => set('contencion', e.target.value || null)} /></label>
          <label className="field">Qué hicimos con este pedido<textarea className="input" rows={2} disabled={!tr} placeholder="Reponer, reimprimir, nota de crédito, descuento…" value={v('accion') ?? ''} onChange={(e) => set('accion', e.target.value || null)} /></label>

          <h4>Por qué pasó</h4>
          <div className="nc-grid">
            <label className="field">Dónde se originó<Select disabled={!tr} value={v('origen_falla') ?? ''} onChange={(e) => set('origen_falla', e.target.value || null)} aria-label="Dónde se originó">
              <option value="">Sin definir</option>{opc?.origenes.map((d) => <option key={d} value={d}>{d}</option>)}</Select></label>
          </div>
          <Porques valor={(v('porques') as string[] | undefined) ?? []} disabled={!tr} onChange={(ps) => set('porques', ps)} />
          <label className="field">¿Por qué no lo vimos antes de entregar?<textarea className="input" rows={2} disabled={!tr} value={v('no_detectado') ?? ''} onChange={(e) => set('no_detectado', e.target.value || null)} /></label>

          <h4>Para que no vuelva a pasar</h4>
          <label className="field">Qué cambiamos<textarea className="input" rows={2} disabled={!tr} placeholder="Por ejemplo: pedir el Pantone por escrito en el boceto aprobado" value={v('correctiva') ?? ''} onChange={(e) => set('correctiva', e.target.value || null)} /></label>
          {!String(v('correctiva') ?? '').trim() && <label className="field">Si no hace falta, por qué<input className="input" disabled={!tr} placeholder="Por ejemplo: Leve y aislada" value={v('correctiva_motivo') ?? ''} onChange={(e) => set('correctiva_motivo', e.target.value || null)} /></label>}
          {!!String(v('correctiva') ?? '').trim() && (
            <div className="nc-grid">
              <label className="field">Cómo sabremos que funcionó<input className="input" disabled={!tr} placeholder="Los próximos 5 pedidos con este proveedor" value={v('verif_criterio') ?? ''} onChange={(e) => set('verif_criterio', e.target.value || null)} /></label>
              <label className="field">Revisarlo el<input className="input" type="date" disabled={!tr} title={`Si no la ponés, ${opc?.dias_verificar ?? 90} días después de resolverla`} value={v('verif_fecha') ?? ''} onChange={(e) => set('verif_fecha', e.target.value || null)} /></label>
              <label className="field">Verificación<Select disabled={!tr} value={v('verificacion') ?? ''} onChange={(e) => set('verificacion', e.target.value || null)} aria-label="Verificación">
                <option value="">Sin verificar</option>{opc?.verificaciones.map((d) => <option key={d} value={d}>{d}</option>)}</Select></label>
            </div>
          )}

          <h4>Cuánto costó</h4>
          <div className="nc-grid">
            {COSTOS.map(([k, l]) => <label key={k} className="field">{l} ($)<input className="input" inputMode="decimal" disabled={!tr} value={v(k as keyof Detalle) ?? ''} onChange={(e) => set(k, e.target.value === '' ? null : e.target.value)} /></label>)}
            <label className="field">Recuperado del proveedor ($)<input className="input" inputMode="decimal" disabled={!tr} value={v('recupero') ?? ''} onChange={(e) => set('recupero', e.target.value === '' ? null : e.target.value)} /></label>
          </div>
          <p className="small">Total: <b>{pesos(n.costo)}</b>{COSTOS.some(([k]) => (n as any)[k] != null) || n.recupero != null ? <span className="muted"> (las partes menos lo recuperado)</span> : null}</p>
          <label className="field">Observaciones<textarea className="input" rows={2} disabled={!tr} value={v('obs') ?? ''} onChange={(e) => set('obs', e.target.value || null)} /></label>

          <h4>Con el cliente</h4>
          {!cl && <p className="small muted">Lo completan la ejecutiva de la cuenta, quien la cargó y quien la trata.</p>}
          <div className="nc-grid">
            <label className="field">Le hablamos el<input className="input" type="date" disabled={!cl} value={v('cliente_contacto') ?? ''} onChange={(e) => set('cliente_contacto', e.target.value || null)} /></label>
            <label className="field">¿Aceptó?<Select disabled={!cl} value={v('cliente_acepto') ?? ''} onChange={(e) => set('cliente_acepto', e.target.value || null)} aria-label="¿Aceptó?">
              <option value="">Todavía no sabemos</option>{(opc?.aceptos ?? ['Sí', 'No', 'Lo está pensando']).map((d) => <option key={d} value={d}>{d}</option>)}</Select></label>
            <label className="field">Cómo quedó (1 a 5)<Select disabled={!cl} value={v('satisfaccion') ?? ''} onChange={(e) => set('satisfaccion', e.target.value ? Number(e.target.value) : null)} aria-label="Cómo quedó el cliente">
              <option value="">Sin preguntar</option>{[5, 4, 3, 2, 1].map((x) => <option key={x} value={x}>{x}{x === 5 ? ' · muy conforme' : x === 1 ? ' · nada conforme' : ''}</option>)}</Select></label>
          </div>
          <label className="field">Qué le ofrecimos<textarea className="input" rows={2} disabled={!cl} placeholder="Reponer las 50 unidades el jueves, sin cargo" value={v('cliente_oferta') ?? ''} onChange={(e) => set('cliente_oferta', e.target.value || null)} /></label>
          {v('cliente_acepto') === 'No' && <p className="small nc-aviso">Si el cliente no aceptó, no se puede dar por resuelta: hay que ofrecerle otra cosa.</p>}
          <label className="field">Qué dijo<input className="input" disabled={!cl} value={v('satisfaccion_obs') ?? ''} onChange={(e) => set('satisfaccion_obs', e.target.value || null)} /></label>
          {ed && <MensajesCliente n={n} oferta={v('cliente_oferta')} />}

          <h4>Reclamo al proveedor</h4>
          <div className="nc-grid">
            <label className="field">Proveedor<input className="input" disabled={!tr} placeholder={n.proveedor_sugerido ?? ''} value={v('proveedor') ?? ''} onChange={(e) => set('proveedor', e.target.value || null)} /></label>
            <label className="field">Se le reclamó el<input className="input" type="date" disabled={!tr} value={v('proveedor_reclamo') ?? ''} onChange={(e) => set('proveedor_reclamo', e.target.value || null)} /></label>
          </div>
          {!v('proveedor') && n.proveedor_sugerido && tr && <p className="small muted">Los productos afectados son de <button type="button" className="link-btn" onClick={() => set('proveedor', n.proveedor_sugerido)}>{n.proveedor_sugerido}</button>.</p>}
          <label className="field">Qué respondió<textarea className="input" rows={2} disabled={!tr} placeholder="Reconoce la falla y repone sin cargo / descuenta en la próxima factura…" value={v('proveedor_respuesta') ?? ''} onChange={(e) => set('proveedor_respuesta', e.target.value || null)} /></label>
          <p className="small muted">Lo que nos devuelva o descuente va en «Recuperado del proveedor», arriba.</p>

          <Parecidas id={id} puedeReabrir={ed} onCambio={() => { res.reload(); onCambio?.(); }} />

          <h3>Bitácora</h3>
          {n.notas.length ? (
            <ul className="nc-notas">{n.notas.map((m) => (
              <li key={m.id}><div className="small muted"><b>{m.autor ?? 'Alguien'}</b> · {fmtDate(m.created_at, true)}{m.source === 'mcp' ? ' · con Claude' : ''}</div><Cuerpo body={m.body} meId={meta.me.id} /></li>
            ))}</ul>
          ) : <p className="small muted">Todavía no hay notas. Lo que se habla del reclamo queda acá y en la conversación del pedido; si nombrás a alguien con @, le llega el aviso.</p>}
          {ed && n.record_id && <Escribir placeholder="Sumá una nota: «llamé al proveedor», «el cliente pide reposición antes del jueves»… (@ para nombrar a alguien)" onEnviar={async (b) => nota(b)} />}

          {!!n.historial.length && (
            <details className="nc-hist"><summary className="small">Historial ({n.historial.length})</summary>
              <ul className="small">{n.historial.map((h, i) => <li key={i}><span className="muted">{fmtDate(h.created_at, true)}</span> · {h.nombre ?? 'Alguien'}: {h.campo}
                {h.de != null || h.a != null ? <> {h.de != null && <s className="muted">{h.de}</s>} → {h.a ?? '—'}</> : null}</li>)}</ul>
            </details>
          )}
        </div>
      )}
    </Drawer>
  );
}

const GRAVES = ['Grave', 'Crítica'];

// Los mensajes al cliente (P3): el tablero no manda nada solo; arma el texto y abre WhatsApp o el mail de quien lo usa.
function MensajesCliente({ n, oferta }: { n: Detalle; oferta: string | null }) {
  const ref = n.npdv ? ` (pedido ${n.npdv})` : '';
  const textos = [
    ...(oferta?.trim() ? [{ k: 'oferta', l: 'La propuesta', t: `Hola, te escribo por el reclamo${ref}. Lamentamos lo que pasó. Te proponemos: ${oferta.trim()}. ¿Te parece bien?` }] : []),
    { k: 'satisfaccion', l: 'Cómo quedó', t: `Hola, te escribo por el reclamo${ref}. ¿Quedaste conforme con cómo lo resolvimos? Si nos decís del 1 al 5, nos ayuda a mejorar.` },
  ];
  return (
    <div className="nc-mensajes small">
      {textos.map((m) => (
        <span key={m.k}>{m.l}:{' '}
          <a href={`https://wa.me/?text=${encodeURIComponent(m.t)}`} target="_blank" rel="noreferrer">WhatsApp</a>{' · '}
          <a href={`mailto:?subject=${encodeURIComponent(`Tu reclamo${ref}`)}&body=${encodeURIComponent(m.t)}`}>Mail</a>
        </span>
      ))}
    </div>
  );
}

// Las parecidas de los últimos 12 meses (P9). Si una cerrada como «Eficaz» se repite, se ofrece reabrirla.
interface Parecida { id: number; codigo: string; estado: string; causa: string | null; severidad: string | null; fecha_reclamo: string; cliente: string | null; motivos: string[]; reabrir_sugerida: boolean }
function Parecidas({ id, puedeReabrir, onCambio }: { id: number; puedeReabrir: boolean; onCambio: () => void }) {
  const toast = useToast();
  const res = useAsync(() => http<{ items: Parecida[] }>('GET', `/no-conformidades/${id}/parecidas`), [id]);
  const xs = res.data?.items ?? [];
  const reabrir = async (p: Parecida) => {
    if (!window.confirm(`¿Marcar ${p.codigo} como «No eficaz» y reabrirla? Lo que se cambió no alcanzó: volvió a pasar.`)) return;
    try { await http('PATCH', `/no-conformidades/${p.id}`, { verificacion: 'No eficaz', estado: 'Reabierta' }); res.reload(); onCambio(); toast(`${p.codigo} reabierta.`); }
    catch (e) { toast((e as Error).message, true); }
  };
  if (!xs.length) return null;
  return (
    <>
      <h3>Parecidas ({xs.length})</h3>
      <ul className="nc-parecidas small">{xs.map((p) => (
        <li key={p.id} className={p.reabrir_sugerida ? 'nc-reabrir' : undefined}>
          <a href={`/no-conformidades?nc=${p.id}`}>{p.codigo}</a> · {fmtDate(p.fecha_reclamo)}{p.cliente ? ` · ${p.cliente}` : ''} · {p.causa ?? 'sin causa'} <Estado e={p.estado} />
          <div className="muted">{p.motivos.join(' · ')}</div>
          {p.reabrir_sugerida && <div>La cerraron como «Eficaz» y volvió a pasar.{puedeReabrir && <> <button type="button" className="btn sm" onClick={() => reabrir(p)}>Marcar como no eficaz y reabrir</button></>}</div>}
        </li>
      ))}</ul>
    </>
  );
}
// Los «¿por qué?» encadenados (P8): de a uno, hasta cinco.
function Porques({ valor, disabled, onChange }: { valor: string[]; disabled: boolean; onChange: (ps: string[]) => void }) {
  const filas = Math.min(5, Math.max(3, valor.length + (valor.length && valor[valor.length - 1]?.trim() ? 1 : 0)));
  return (
    <div className="field"><span>Los «¿por qué?» (el último tiene que llegar a un proceso, no a una persona)</span>
      <ol className="nc-porques">
        {Array.from({ length: filas }, (_, i) => (
          <li key={i}><input className="input" disabled={disabled} aria-label={`Por qué ${i + 1}`} placeholder={i === 0 ? '¿Por qué pasó?' : '¿Y por qué pasó eso?'} value={valor[i] ?? ''}
            onChange={(e) => { const ps = [...valor]; ps[i] = e.target.value; onChange(ps.slice(0, 5)); }} /></li>
        ))}
      </ol>
    </div>
  );
}

// Para la ficha del pedido: sus no conformidades y el botón «Reportar un problema».
export function NcDePedido({ recordId, nombre }: { recordId: number; nombre: string }) {
  const opc = useOpcionesNc();
  const res = useAsync(() => http<{ items: Nc[] }>('GET', `/no-conformidades${qs({ record_id: recordId })}`), [recordId]);
  const [cargar, setCargar] = useState(false);
  const [abierta, setAbierta] = useState<number | null>(null);
  const items = res.data?.items ?? [];
  if (res.error) return null;
  return (
    <div className="panel assoc-card nc-pedido">
      <div className="panel-head"><h3>No conformidades {items.length ? <span className="muted small">({items.length})</span> : null}</h3>
        {opc?.puede.cargar && <button type="button" className="btn sm" onClick={() => setCargar(true)}><Icon name="alert" size={14} />Reportar un problema</button>}</div>
      <div className="panel-body">
        {items.length ? <ul className="nc-items">{items.map((n) => (
          <li key={n.id}><a href={`/no-conformidades?nc=${n.id}`} onClick={(e) => { e.preventDefault(); setAbierta(n.id); }}>{n.codigo}</a> · {n.causa ?? n.descripcion.slice(0, 60)} <Estado e={n.estado} /></li>
        ))}</ul> : res.data ? <span className="small muted">Sin reclamos.</span> : null}
      </div>
      {cargar && <CargarNc recordId={recordId} pedidoNombre={nombre} onClose={() => setCargar(false)} onListo={(n) => { setCargar(false); res.reload(); setAbierta(n.id); }} />}
      {abierta && <DetalleNc id={abierta} onClose={() => setAbierta(null)} onCambio={res.reload} />}
    </div>
  );
}
