import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useFloating } from '../Select';
import { http, qs, useAsync, useDebounced, useMeta, useToast, Icon } from '../lib';
import { Modal, alEsc } from '../components';
import { juntarTalles } from '../talles';

// Direcciones de entrega del pedido (src/worker/direcciones.ts), arriba de la tarjeta «Entrega».
// Por defecto, una dirección y todo va ahí. Con varias, cuánto de cada producto lleva cada una; lo repartido se descuenta
// del total de cada producto y no se puede pasar de lo que tiene el pedido. Las direcciones se eligen de Google Maps
// (quedan validadas); escritas a mano quedan «sin validar».
// Retira en Formas (pedido de Rodrigo del 13/11/2026): en vez de enviarlo, lo retira el cliente en una de las direcciones de
// Formas (Depósito Gral. Roca u Oficina Matienzo). Es una dirección más: también sirve repartido (parte retira, parte se envía).

interface Direccion { id: number; direccion: string; detalle: string | null; place_id: string | null; validada: boolean; precisa: boolean; maps: string; localidad: string | null;
  retira: string | null; retira_nombre: string | null;
  fecha: string | null; hecho_at: string | null;   // con varias direcciones: el día de este lugar en el cronograma y si ya se entregó acá
  contacto: string | null; horario: string | null;   // quién recibe (nombre y teléfono) y en qué horario: van en el aviso de la entrega y al chofer
  nombre: string | null; observaciones: string | null; obs_por: string | null;   // cómo se llama el lugar y su anotación, con quién la escribió
  dividida_de: number | null; motivo: string | null }   // una entrega dividida desde el Cronograma («Dividir entrega…»): de cuál salió y por qué
interface Producto { clave: string; nombre: string; codigo: string | null; total: number | null; asignado: number; quedan: number | null;
  talle?: string | null; grupo?: string | null; producto?: string | null }   // una prenda en varios talles (talles.ts): se reparte talle por talle
interface Base { id: string; nombre: string; direccion: string }
interface Datos { direcciones: Direccion[]; cantidades: Array<{ direccion_id: number; clave: string; cantidad: number }>; productos: Producto[]; varias: boolean;
  sugerida: string | null; sugerida_de?: 'finnegans' | 'empresa' | null;
  sugerida_lugar?: { place_id: string; direccion: string; detalle: string | null; texto: string } | null; maps: boolean; sin_repartir: number; bases: Base[] }
export interface Sugerencia { place_id: string; texto: string; principal: string; secundario: string }

const cant = (n: number) => n.toLocaleString('es-AR', { maximumFractionDigits: 2 });
const diaLugar = (f: string) => { const d = new Date(`${f}T12:00:00`); return `${['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'][d.getDay()]} ${d.getDate()}/${d.getMonth() + 1}`; };

function Validacion({ d }: { d: Pick<Direccion, 'validada' | 'precisa'> }) {
  if (!d.validada) return <span className="tag warn" title="Cargada a mano: no se verificó con Google Maps. Elegila de las sugerencias de Google para validarla.">Sin validar</span>;
  if (!d.precisa) return <span className="tag warn" title="Google la encontró, pero sin la altura (calle y número). Conviene elegir la dirección exacta.">Sin altura</span>;
  return <span className="tag ok" title="Elegida de Google Maps: existe y está ubicada en el mapa.">Validada en Google Maps</span>;
}

export function DireccionesEntrega({ orderId, onChange }: { orderId: number; onChange?: () => void }) {
  const { meta } = useMeta();
  const toast = useToast();
  const res = useAsync(() => http<Datos>('GET', `/records/order/${orderId}/direcciones`), [orderId]);
  const [editar, setEditar] = useState<null | { varias: boolean }>(null);
  const [guardando, setGuardando] = useState(false);
  // «Retira en Formas ▾»: las direcciones de Formas se despliegan abajo, dentro de la tarjeta (en la vista previa, angosta,
  // un globo se salía del panel).
  const [elegirRetira, setElegirRetira] = useState(false);
  const puede = meta.me.role !== 'viewer';
  const d = res.data;
  if (!d) return null;
  const dirs = d.direcciones;
  const items = (dirId: number) => d.cantidades.filter((c) => c.direccion_id === dirId && c.cantidad > 0);
  // Cuántos productos van a un lugar: una prenda en varios talles cuenta una vez (talles.ts).
  const grupoDe = (clave: string) => d.productos.find((p) => p.clave === clave)?.grupo ?? clave;
  const nProductos = (dirId: number) => new Set(items(dirId).map((c) => grupoDe(c.clave))).size;
  const unidades = (dirId: number) => items(dirId).reduce((s, c) => s + c.cantidad, 0);
  // Retira en Formas, de un toque (sin abrir el cuadro): queda como la única «dirección» del pedido.
  const retirar = async (b: Base) => {
    setGuardando(true);
    try {
      await http('PUT', `/records/order/${orderId}/direcciones`, { direcciones: [{ retira: b.id }] });
      toast(`Retira en Formas: ${b.nombre}`);
      res.reload(); onChange?.();
    } catch (e) { toast((e as Error).message, true); } finally { setGuardando(false); }
  };
  const soloRetira = dirs.length === 1 && !!dirs[0].retira;
  return (
    <div className="panel-body direcciones">
      <div className="remitos-sub" style={{ padding: 0 }}>{dirs.length > 1 ? (dirs.some((x) => x.dividida_de) ? `${dirs.length} entregas` : `Entrega en ${dirs.length} direcciones`) : soloRetira ? 'Retira en Formas' : 'Dirección de entrega'}</div>
      {!dirs.length && (
        <div className="stack" style={{ gap: 6 }}>
          <div className="aviso warn small">Este pedido todavía no tiene dirección de entrega.</div>
          {puede && <div className="row wrap" style={{ gap: 6 }}>
            <button className="btn sm primary" disabled={guardando} onClick={() => setEditar({ varias: false })}><Icon name="pin" size={14} />Cargar dirección</button>
            <button className="btn sm" disabled={guardando} onClick={() => setEditar({ varias: true })} title="El pedido se reparte entre varios lugares: cuánto va a cada uno y qué hay que saber de cada uno">
              <Icon name="route" size={14} />Varias direcciones</button>
            {d.bases.length > 0 && (
              <button className="btn sm" disabled={guardando} aria-expanded={elegirRetira} onClick={() => setElegirRetira((x) => !x)}
                title="El cliente lo retira en una de las direcciones de Formas: no va en el recorrido del chofer">
                <Icon name="company" size={14} />Retira en Formas
                <span style={{ display: 'inline-flex', transform: elegirRetira ? 'rotate(180deg)' : undefined }}><Icon name="down" size={12} /></span>
              </button>
            )}
          </div>}
          {puede && elegirRetira && (
            <div className="retira-lista" role="group" aria-label="¿En cuál de las direcciones de Formas lo retira?" onKeyDown={alEsc(() => setElegirRetira(false))}>
              {d.bases.map((b) => (
                <button key={b.id} type="button" className="retira-item" disabled={guardando} onClick={() => retirar(b)}>
                  <Icon name="company" size={14} />
                  <span><span className="retira-nombre">{b.nombre}</span><span className="small muted">{b.direccion}</span></span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {dirs.map((x, i) => (
        <div key={x.id} className="direccion">
          <Icon name={x.retira ? 'company' : 'pin'} size={16} />
          <div className="grow" style={{ minWidth: 0 }}>
            <div className="direccion-texto">{dirs.length > 1 && <span className="muted">{dirs.some((y) => y.dividida_de) ? `Entrega ${i + 1} · ` : `${i + 1}. `}</span>}
              {dirs.length > 1 && x.nombre && <b>{x.nombre} · </b>}
              {x.retira ? (soloRetira ? x.retira_nombre : <>Retira en Formas: {x.retira_nombre}</>) : x.direccion}</div>
            {x.retira && <div className="small muted">{x.direccion}</div>}
            {x.detalle && <div className="small muted">{x.detalle}</div>}
            {!x.retira && !x.hecho_at && <div className="small">
              <div><span className="muted">Contacto:</span> {x.contacto ?? <span className="warn-text">Sin contacto de entrega cargado</span>}</div>
              <div><span className="muted">Horario:</span> {x.horario ?? <span className="warn-text">Sin horario cargado</span>}</div>
            </div>}
            {dirs.length > 1 && x.observaciones && <div className="lg-nota" style={{ marginTop: 4 }}><p>{x.observaciones}</p>
              <span className="lg-nota-pie"><span className="lg-nota-tag">Solo este lugar</span>{x.obs_por ? x.obs_por.split(' ')[0] : ''}</span></div>}
            <div className="row wrap small" style={{ gap: 6, marginTop: 2 }}>
              {x.retira ? <span className="tag info" title="No va en el recorrido del chofer: el cliente lo retira en esta dirección de Formas.">Lo retira el cliente</span> : <Validacion d={x} />}
              {(x.validada || x.retira) && <a href={x.maps} target="_blank" rel="noreferrer">Ver en el mapa</a>}
              {x.dividida_de != null && <span className="tag warn" title="Logística dividió la entrega en el Cronograma: esta parte va otro día al mismo lugar">Entrega dividida{x.motivo ? `: ${x.motivo}` : ''}</span>}
              {dirs.length > 1 && x.hecho_at && <span className="tag ok" title="Ya se entregó en este lugar">Entregado</span>}
              {dirs.length > 1 && x.fecha && !x.hecho_at && <span className="tag info" title="El día de este lugar en el cronograma (lo mueve Logística)">Va el {diaLugar(x.fecha)}</span>}
              {dirs.length > 1 && <span className="muted">{items(x.id).length ? `${nProductos(x.id)} ${nProductos(x.id) === 1 ? 'producto' : 'productos'} · ${cant(unidades(x.id))} u.` : 'Sin productos asignados'}</span>}
            </div>
            {/* Una entrega dividida: qué lleva cada parte, así se ve qué salió y qué falta. */}
            {dirs.some((y) => y.dividida_de) && items(x.id).length > 0 && (
              <div className="small" style={{ marginTop: 2 }}>{(() => {
                const ls = items(x.id).map((c) => `${cant(c.cantidad)} ${d.productos.find((p) => p.clave === c.clave)?.nombre ?? c.clave}`);
                return `${ls.slice(0, 4).join(' · ')}${ls.length > 4 ? ` y ${ls.length - 4} más` : ''}`;
              })()}</div>
            )}
          </div>
        </div>
      ))}
      {d.varias && d.sin_repartir > 0 && (() => {
        // Lo que falta repartir: una prenda en varios talles, en un renglón con lo que falta de cada talle.
        const falta = juntarTalles(d.productos.filter((p) => (p.quedan ?? 0) > 0)).map((e) => (e.k === 'uno' ? `${cant(e.x.quedan!)} ${e.x.nombre}`
          : `${cant(e.xs.reduce((n, p) => n + (p.quedan ?? 0), 0))} ${e.xs[0].producto ?? e.xs[0].nombre} (${e.xs.map((p) => `${p.talle} ${cant(p.quedan!)}`).join(' · ')})`));
        return <div className="aviso warn small">{falta.length === 1 ? 'Queda 1 producto' : `Quedan ${falta.length} productos`} sin repartir entre las direcciones:
          {' '}{falta.slice(0, 3).join(' · ')}{falta.length > 3 ? '…' : ''}</div>;
      })()}
      {puede && dirs.length > 0 && (
        <div className="row wrap" style={{ gap: 6 }}>
          <button className="btn sm" onClick={() => setEditar({ varias: d.varias })}>{d.varias ? 'Cambiar direcciones y reparto' : soloRetira ? 'Cambiar' : dirs[0].contacto && dirs[0].horario ? 'Cambiar dirección' : 'Cargar contacto y horario'}</button>
          {!d.varias && <button className="btn sm" onClick={() => setEditar({ varias: true })} title="El pedido se reparte entre varios lugares: cuánto va a cada uno y qué hay que saber de cada uno">
            <Icon name="route" size={14} />Entregar en varias direcciones</button>}
        </div>
      )}
      {editar && <EditorDirecciones orderId={orderId} datos={d} varias={editar.varias} onClose={() => setEditar(null)} onSaved={() => { setEditar(null); res.reload(); onChange?.(); }} />}
    </div>
  );
}

// ---------- Editor ----------

// `retira`: el id de la dirección de Formas donde lo retira el cliente (entonces no hay dirección que buscar).
interface Fila { key: string; id?: number; texto: string; place_id: string | null; detalle: string; validada: boolean; retira: string | null; nombre: string; obs: string; contacto: string; horario: string }
export const nuevaSesion = () => (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2));
let n = 0;
const k = () => `f${++n}`;

function EditorDirecciones({ orderId, datos, varias: variasIn, onClose, onSaved }: { orderId: number; datos: Datos; varias: boolean; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const sesion = useRef(nuevaSesion()).current;
  const [filas, setFilas] = useState<Fila[]>(() => {
    const f: Fila[] = datos.direcciones.map((d) => ({ key: k(), id: d.id, texto: d.retira ? '' : d.direccion, place_id: d.place_id, detalle: d.detalle ?? '', validada: d.validada, retira: d.retira, nombre: d.nombre ?? '', obs: d.observaciones ?? '', contacto: d.contacto ?? '', horario: d.horario ?? '' }));
    if (!f.length) f.push({ key: k(), texto: '', place_id: null, detalle: '', validada: false, retira: null, nombre: '', obs: '', contacto: '', horario: '' });
    if (variasIn && f.length < 2) f.push({ key: k(), texto: '', place_id: null, detalle: '', validada: false, retira: null, nombre: '', obs: '', contacto: '', horario: '' });
    return f;
  });
  const baseDe = (id: string | null) => datos.bases.find((b) => b.id === id);
  // Cantidades por fila (key) y producto (clave). Al pasar de una dirección a varias, todo arranca en la primera.
  const [q, setQ] = useState<Record<string, Record<string, string>>>(() => {
    const out: Record<string, Record<string, string>> = {};
    const porId = new Map(filas.map((f) => [f.id, f.key]));
    if (datos.varias) for (const c of datos.cantidades) { const key = porId.get(c.direccion_id); if (key) (out[key] ??= {})[c.clave] = String(c.cantidad); }
    else if (filas[0]) for (const p of datos.productos) if (p.total) (out[filas[0].key] ??= {})[p.clave] = String(p.total);
    return out;
  });
  const [guardando, setGuardando] = useState(false);
  const varias = filas.length > 1;
  const num = (v: string | undefined) => (v == null || v.trim() === '' ? 0 : Number(v.replace(',', '.')));
  const repartido = (clave: string) => filas.reduce((s, f) => s + (num(q[f.key]?.[clave]) || 0), 0);
  const quedan = (p: Producto) => (p.total == null ? null : Math.round((p.total - repartido(p.clave)) * 1000) / 1000);
  const pasados = varias ? datos.productos.filter((p) => (quedan(p) ?? 0) < 0) : [];
  const invalidas = varias && filas.some((f) => Object.values(q[f.key] ?? {}).some((v) => v.trim() !== '' && (!Number.isFinite(num(v)) || num(v) < 0)));
  const vacias = filas.some((f) => !f.retira && f.texto.trim().length < 5);
  const setFila = (key: string, cambio: Partial<Fila>) => setFilas((fs) => fs.map((f) => (f.key === key ? { ...f, ...cambio } : f)));
  const quitar = (key: string) => { setFilas((fs) => fs.filter((f) => f.key !== key)); setQ((c) => { const x = { ...c }; delete x[key]; return x; }); };
  const agregar = () => setFilas((fs) => [...fs, { key: k(), texto: '', place_id: null, detalle: '', validada: false, retira: null, nombre: '', obs: '', contacto: '', horario: '' }]);
  // Lo que falta repartir de cada producto, a esta dirección.
  const restoA = (key: string) => setQ((c) => {
    const x = { ...c, [key]: { ...(c[key] ?? {}) } };
    for (const p of datos.productos) { const r = quedan(p); if (r && r > 0) x[key][p.clave] = String(num(x[key][p.clave]) + r); }
    return x;
  });
  const guardar = async () => {
    setGuardando(true);
    try {
      await http('PUT', `/records/order/${orderId}/direcciones`, {
        sesion,
        // El nombre del lugar y su anotación van solo con varias direcciones (con una sola, la anotación es la del pedido).
        direcciones: filas.map((f) => ({ ...(f.retira ? { id: f.id, retira: f.retira, detalle: f.detalle } : { id: f.id, place_id: f.place_id, direccion: f.texto, detalle: f.detalle, contacto: f.contacto, horario: f.horario }),
          ...(varias ? { nombre: f.nombre, observaciones: f.obs } : {}) })),
        cantidades: varias ? filas.flatMap((f, i) => Object.entries(q[f.key] ?? {}).filter(([, v]) => num(v) > 0).map(([clave, v]) => ({ direccion: i, clave, cantidad: num(v) }))) : [],
      });
      toast(varias ? 'Direcciones y reparto guardados' : 'Dirección de entrega guardada');
      onSaved();
    } catch (e) { toast((e as Error).message, true); } finally { setGuardando(false); }
  };
  const sinValidar = filas.filter((f) => !f.retira && !f.place_id && f.texto.trim()).length;
  return (
    <Modal title={varias ? 'Entrega en varias direcciones' : 'Dirección de entrega'} wide={varias} onClose={onClose} footer={<>
      {sinValidar > 0 && <span className="small warn-text grow">{sinValidar === 1 ? 'Una dirección queda' : `${sinValidar} direcciones quedan`} sin validar: elegilas de las sugerencias de Google.</span>}
      <button className="btn" onClick={onClose}>Cancelar</button>
      <button className="btn primary" disabled={guardando || vacias || pasados.length > 0 || invalidas} onClick={guardar}
        title={pasados.length ? 'Hay productos repartidos de más' : vacias ? 'Falta completar una dirección' : undefined}>{guardando ? 'Validando…' : 'Guardar'}</button>
    </>}>
      {!datos.maps && <div className="aviso warn small" style={{ marginBottom: 10 }}>Google Maps no está conectado en el CRM: las direcciones se guardan como se escriben, sin validar.</div>}
      <div className="stack direcciones-editor">
        {filas.map((f, i) => (
          <div key={f.key} className="direccion-fila">
            <div className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
              {varias && <span className="direccion-num">{i + 1}</span>}
              <div className="grow stack" style={{ gap: 6 }}>
                {varias && <input className="input sm direccion-nombre" placeholder="Nombre del lugar: Central, Sucursal Santa Fe, Depósito de stock…" value={f.nombre} maxLength={80}
                  onChange={(e) => setFila(f.key, { nombre: e.target.value })} aria-label={`Nombre del lugar ${i + 1}`} />}
                {datos.bases.length > 0 && (
                  <div className="seg" role="group" aria-label={varias ? `Cómo se entrega lo de la dirección ${i + 1}` : 'Cómo se entrega'} style={{ alignSelf: 'flex-start' }}>
                    <button type="button" className={f.retira ? '' : 'on'} aria-pressed={!f.retira} onClick={() => setFila(f.key, { retira: null })}><Icon name="truck" size={13} />Envío</button>
                    <button type="button" className={f.retira ? 'on' : ''} aria-pressed={!!f.retira} onClick={() => setFila(f.key, { retira: f.retira ?? datos.bases[0].id })}>
                      <Icon name="company" size={13} />Retira en Formas</button>
                  </div>
                )}
                {f.retira
                  ? <div className="retira-opciones" role="radiogroup" aria-label="En cuál de las direcciones de Formas lo retira">
                      {datos.bases.map((b) => (
                        <label key={b.id} className={`retira-op${f.retira === b.id ? ' on' : ''}`}>
                          <input type="radio" name={`retira-${f.key}`} checked={f.retira === b.id} onChange={() => setFila(f.key, { retira: b.id })} />
                          <span style={{ minWidth: 0 }}><span className="retira-nombre">{b.nombre}</span><span className="small muted">{b.direccion}</span></span>
                        </label>
                      ))}
                    </div>
                  : <BuscarDireccion valor={f.texto} validada={!!f.place_id} sesion={sesion} maps={datos.maps}
                      sugerida={i === 0 && !datos.direcciones.length ? datos.sugerida : null} sugeridaDe={datos.sugerida_de ?? 'empresa'}
                      onTexto={(texto) => setFila(f.key, { texto, place_id: null, validada: false })}
                      onElegir={(s) => setFila(f.key, { texto: s.texto, place_id: s.place_id, validada: true })}
                      // La de Finnegans ya ubicada en Google Maps: con un toque queda validada, y el piso o depto va al detalle.
                      onUsarSugerida={i === 0 && datos.sugerida_lugar ? () => { const l = datos.sugerida_lugar!;
                        setFila(f.key, { texto: l.direccion, place_id: l.place_id, validada: true, ...(l.detalle && !f.detalle ? { detalle: l.detalle } : {}) }); } : undefined}
                      sugeridaOriginal={i === 0 ? datos.sugerida_lugar?.texto ?? null : null} />}
                <input className="input sm" placeholder={f.retira ? 'Detalle (opcional): quién retira, día y horario…' : 'Detalle (opcional): piso, depto, timbre, entrada…'}
                  value={f.detalle} maxLength={300} onChange={(e) => setFila(f.key, { detalle: e.target.value })} aria-label={`Detalle de la dirección ${i + 1}`} />
                {!f.retira && <div className="row wrap" style={{ gap: 6 }}>
                  <input className="input sm grow" style={{ minWidth: 180 }} placeholder="Quién recibe: nombre y teléfono" value={f.contacto} maxLength={160}
                    onChange={(e) => setFila(f.key, { contacto: e.target.value })} aria-label={`Contacto de la dirección ${i + 1}`} />
                  <input className="input sm grow" style={{ minWidth: 180 }} placeholder="Horario: lunes a viernes de 9 a 17" value={f.horario} maxLength={120}
                    onChange={(e) => setFila(f.key, { horario: e.target.value })} aria-label={`Horario de la dirección ${i + 1}`} />
                </div>}
                {varias && <textarea className="input sm" rows={2} placeholder="Anotación para este lugar (solo acá): por dónde entrar, por quién preguntar…" value={f.obs} maxLength={500}
                  onChange={(e) => setFila(f.key, { obs: e.target.value })} aria-label={`Anotación del lugar ${i + 1}`} />}
              </div>
              {varias && <button className="btn ghost icon sm danger" title="Quitar esta dirección" aria-label={`Quitar la dirección ${i + 1}`} onClick={() => quitar(f.key)}><Icon name="trash" size={14} /></button>}
            </div>
          </div>
        ))}
        <div><button className="btn sm" onClick={agregar}><Icon name="plus" size={14} />{varias ? 'Agregar otra dirección' : 'Entregar en varias direcciones'}</button></div>
      </div>

      {varias && (
        <div className="reparto">
          <h3>Qué va a cada dirección</h3>
          {!datos.productos.length
            ? <div className="muted small">El pedido todavía no tiene productos (llegan de Finnegans o de ClickUp). Las direcciones se guardan igual; el reparto, cuando estén.</div>
            : <div className="table-wrap"><table className="grid reparto-tabla" data-sin-orden="formulario de reparto: productos en el orden del pedido, con los talles bajo su prenda">
              <thead><tr><th className="nosort">Producto</th><th className="nosort num">Pedido</th>
                {filas.map((f, i) => <th key={f.key} className="nosort num" title={f.retira ? `Retira en Formas: ${baseDe(f.retira)?.nombre ?? ''}` : f.texto}>{f.retira ? `Retira (${i + 1})` : `Dirección ${i + 1}`}
                  <button className="link-btn small" style={{ display: 'block', marginLeft: 'auto' }} onClick={() => restoA(f.key)} title="Pasar acá todo lo que falta repartir">+ lo que falta</button></th>)}
                <th className="nosort num">Falta repartir</th></tr></thead>
              {/* Una prenda en varios talles: el producto arriba (con el total) y abajo cada talle, en orden (talles.ts). */}
              <tbody>{juntarTalles(datos.productos).flatMap((e) => (e.k === 'uno' ? [{ p: e.x, enGrupo: false, cab: null as Producto[] | null }]
                : [{ p: e.xs[0], enGrupo: false, cab: e.xs }, ...e.xs.map((p) => ({ p, enGrupo: true, cab: null }))])).map(({ p, enGrupo, cab }) => {
                if (cab) return (
                  <tr key={`g-${p.clave}`} className="reparto-grupo">
                    <td colSpan={3 + filas.length}><b>{p.producto ?? p.nombre}</b> <span className="small muted">{cant(cab.reduce((n, x) => n + (x.total ?? 0), 0))} u. en {cab.length} talles</span></td>
                  </tr>
                );
                const r = quedan(p);
                return (
                  <tr key={p.clave} className={`${r != null && r < 0 ? 'pasado' : ''}${enGrupo ? ' reparto-talle' : ''}`}>
                    <td style={{ maxWidth: 260 }}>{enGrupo
                      ? <div className="row" style={{ gap: 6 }} title={p.nombre}><span className="prod-talle grande">{p.talle}</span>{p.codigo && <span className="small muted ellipsis">{p.codigo}</span>}</div>
                      : <><div className="ellipsis" title={p.nombre}>{p.nombre}</div>{p.codigo && <div className="small muted">{p.codigo}</div>}</>}</td>
                    <td className="num">{p.total == null ? '—' : cant(p.total)}</td>
                    {filas.map((f, i) => (
                      <td key={f.key} className="num"><input className="input sm num reparto-input" inputMode="decimal" value={q[f.key]?.[p.clave] ?? ''} placeholder="0"
                        aria-label={`${p.nombre} en la dirección ${i + 1}`}
                        onChange={(e) => setQ((c) => ({ ...c, [f.key]: { ...(c[f.key] ?? {}), [p.clave]: e.target.value.replace(/[^\d.,]/g, '') } }))} /></td>
                    ))}
                    <td className="num">{r == null ? '—' : r < 0 ? <b className="danger-text" title="No se puede entregar más que lo pedido">{cant(r)} (de más)</b>
                      : r === 0 ? <span className="tag ok">Completo</span> : <b className="warn-text">{cant(r)}</b>}</td>
                  </tr>
                );
              })}</tbody>
            </table></div>}
          {pasados.length > 0 && <div className="aviso bad small" role="alert">No se puede entregar más que lo pedido: {pasados.map((p) => p.nombre).join(', ')}.</div>}
        </div>
      )}
    </Modal>
  );
}

// Buscador de direcciones con las sugerencias de Google Maps (las pide el servidor, con la clave de Google).
export function BuscarDireccion({ valor, validada, sesion, maps, sugerida, sugeridaDe = 'empresa', onTexto, onElegir, onUsarSugerida, sugeridaOriginal, etiqueta = 'Dirección de entrega' }: {
  valor: string; validada: boolean; sesion: string; maps: boolean; sugerida: string | null; sugeridaDe?: 'finnegans' | 'empresa'; onTexto: (t: string) => void; onElegir: (s: Sugerencia) => void;
  onUsarSugerida?: () => void; sugeridaOriginal?: string | null; etiqueta?: string;
}) {
  const [abierto, setAbierto] = useState(false);
  const [lista, setLista] = useState<Sugerencia[]>([]);
  const [activa, setActiva] = useState(0);
  const dq = useDebounced(valor, 250);
  const ref = useRef<HTMLDivElement>(null);
  const caja = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!maps || validada || dq.trim().length < 3) { setLista([]); return; }
    let vivo = true;
    http<{ sugerencias: Sugerencia[] }>('GET', `/maps/sugerencias${qs({ q: dq, sesion })}`).then((r) => { if (vivo) { setLista(r.sugerencias); setActiva(0); } }).catch(() => vivo && setLista([]));
    return () => { vivo = false; };
  }, [dq, maps, validada, sesion]);
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && !pop.current?.contains(e.target as Node) && setAbierto(false);
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  const elegir = (s: Sugerencia) => { onElegir(s); setAbierto(false); setLista([]); };
  const mostrar = abierto && lista.length > 0 && !validada;
  // La lista flota sobre la pantalla (en document.body): dentro de un modal no queda cortada ni tapada (18/12/2026).
  const { style } = useFloating(caja, pop, mostrar, () => setAbierto(false), 360);
  const ayuda = useMemo(() => {
    if (!valor.trim()) return null;
    if (validada) return null;
    return maps ? 'Elegí la dirección de la lista de Google para validarla.' : null;
  }, [valor, validada, maps]);
  return (
    <div className="buscar-direccion" ref={ref}>
      <div ref={caja} className={`search${validada ? ' validada' : ''}`}>
        <Icon name={validada ? 'check' : 'pin'} />
        <input className="input" autoFocus={!valor} placeholder="Calle y número, localidad…" value={valor} aria-label={etiqueta} role="combobox" aria-expanded={mostrar} aria-autocomplete="list"
          onChange={(e) => { onTexto(e.target.value); setAbierto(true); }} onFocus={() => setAbierto(true)}
          onKeyDown={(e) => {
            if (!mostrar) return;
            if (e.key === 'ArrowDown') { e.preventDefault(); setActiva((a) => Math.min(a + 1, lista.length - 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setActiva((a) => Math.max(a - 1, 0)); }
            else if (e.key === 'Enter') { e.preventDefault(); elegir(lista[activa]); }
            else if (e.key === 'Escape') setAbierto(false);
          }} />
      </div>
      {mostrar && createPortal(
        <div ref={pop} className="popover dir-sugerencias" role="listbox" style={style}>
          {lista.map((s, i) => (
            <div key={s.place_id} className={`opt${i === activa ? ' on' : ''}`} role="option" aria-selected={i === activa} onMouseDown={(e) => { e.preventDefault(); elegir(s); }}>
              <Icon name="pin" size={14} /><div className="grow" style={{ minWidth: 0 }}><div className="ellipsis">{s.principal}</div><div className="small muted ellipsis">{s.secundario}</div></div>
            </div>
          ))}
          <div className="small muted" style={{ padding: '4px 10px', textAlign: 'right' }}>Sugerencias de Google Maps</div>
        </div>,
        document.body,
      )}
      {validada && <div className="small ok-text"><Icon name="check" size={12} /> Validada con Google Maps</div>}
      {ayuda && <div className="small muted">{ayuda}</div>}
      {sugerida && !valor && (
        <div className="small">{sugeridaDe === 'finnegans' ? 'La del pedido en Finnegans' : 'La de la empresa'}: <button className="link-btn" title={sugeridaOriginal ? `En Finnegans: ${sugeridaOriginal}` : undefined}
          onClick={() => { if (onUsarSugerida) onUsarSugerida(); else onTexto(sugerida); }}>{sugerida}</button>
          {onUsarSugerida ? <span className="ok-text"> <Icon name="check" size={12} /> ubicada en Google Maps</span> : maps ? ' (después elegila de la lista de Google)' : ''}</div>
      )}
    </div>
  );
}
