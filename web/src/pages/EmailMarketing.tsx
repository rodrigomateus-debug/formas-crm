import { lazy, Suspense, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { http, qs, Icon, fmtDate, Cargando, AvisoError, useMeta, useToast, useAsync, useDebounced, recordUrl, esMarketing } from '../lib';
import { Modal } from '../components';
import { Select } from '../Select';
import { parseCsv } from './Import';
import { SegmentosPanel } from './Segmentos';
import { importarConRecarga } from '../recargaVersion';
import { EnvioPanel } from './Envio';
import { CampanasPanel } from './Campanas';
import { PermisoPorDefecto } from './PermisoLote';
import { ThCol, useOrden, useOrdenServidor, totalTexto } from '../tablas';
import { BarraPie } from '../vistas';

// Email marketing (pedido de Rodrigo del 03/12/2026, sobre los requisitos de Eros; src/worker/marketing.ts,
// docs/EMAIL-MARKETING.md). Parte 1: el estado de marketing en la ficha del contacto y la lista de supresión. Parte 3: los
// segmentos y listas (Segmentos.tsx). Parte 4: plantillas (Plantillas.tsx). Parte 5: campañas (Campanas.tsx).

type Estado = 'puede_recibir' | 'sin_permiso' | 'pausa' | 'baja' | 'rebotado' | 'queja';
export const ESTADO_MK: Record<Estado, { texto: string; clase: string }> = {
  puede_recibir: { texto: 'Puede recibir', clase: 'ec-activo' },
  sin_permiso: { texto: 'Sin permiso', clase: 'ec-dormido' },
  pausa: { texto: 'En pausa', clase: 'ec-en-riesgo' },
  baja: { texto: 'Se dio de baja', clase: 'ec-perdido' },
  rebotado: { texto: 'Rebotado', clase: 'ec-perdido' },
  queja: { texto: 'Marcó spam', clase: 'ec-perdido' },
};
const MOTIVO: Record<string, string> = { baja: 'Baja', rebote_duro: 'Rebote duro', queja: 'Queja de spam' };
const FUENTE: Record<string, string> = { crm: 'Hub', hubspot: 'HubSpot', datacrush: 'DataCrush', importacion: 'Archivo' };
const fuente = (f: string) => FUENTE[f] ?? f;
const CAMPO: Record<string, string> = { estado: 'Estado', base: 'Permiso', temas: 'Temas', supresion: 'Supresión' };

interface Marketing {
  email: string | null; estado: Estado; estado_guardado: 'puede_recibir' | 'sin_permiso' | 'pausa'; puede_recibir: boolean;
  base: string | null; evidencia: Record<string, unknown> | null; base_at: string | null; temas: string[];
  actualizado: { at: string; quien: string | null } | null;
  supresion: { motivo: string; fuente: string; detalle: string | null; at: string; quien: string | null } | null;
  casilla: { tipo: 'personal' | 'laboral' | null; rol: boolean; descartable: boolean } | null;
  listas?: Array<{ id: number; nombre: string }>;
  historial: Array<{ id: number; campo: string; antes: string | null; despues: string | null; motivo: string | null; origen: string; created_at: string; quien: string | null }>;
  opciones: { bases: Record<string, string>; temas: Array<{ clave: string; nombre: string }> };
  puede_cambiar: boolean; puede_dar_baja: boolean;
}

export function EstadoMarketing({ estado }: { estado: Estado }) {
  const e = ESTADO_MK[estado] ?? ESTADO_MK.sin_permiso;
  return <span className={`estado-cliente ${e.clase}`}>{e.texto}</span>;
}

// ---------- En la ficha del contacto ----------

// «Email marketing» en la ficha: si puede recibir mails de marketing, con qué permiso y de qué temas; si se dio de baja, lo ve
// también su comercial, para no escribirle masivos desde Gmail.
export function MarketingCard({ contactId, onCambio }: { contactId: number; onCambio?: () => void }) {
  const res = useAsync(() => http<Marketing>('GET', `/records/contact/${contactId}/marketing`), [contactId]);
  const [editar, setEditar] = useState(false);
  const [baja, setBaja] = useState(false);
  const [verHist, setVerHist] = useState(false);
  const m = res.data;
  if (res.error) return null;   // Producción y Logística no lo ven
  if (!m) return <div className="panel assoc-card"><div className="panel-head"><h3>Email marketing</h3></div><div className="panel-body"><Cargando chico /></div></div>;
  const listo = () => { res.reload(); onCambio?.(); };
  const temas = m.opciones.temas.filter((t) => m.temas.includes(t.clave)).map((t) => t.nombre);
  return (
    <div className="panel assoc-card">
      <div className="panel-head"><h3>Email marketing</h3><EstadoMarketing estado={m.estado} /></div>
      <div className="panel-body stack small" style={{ gap: 6 }}>
        {!m.email && <div className="muted">Sin email: no puede recibir marketing.</div>}
        {m.supresion && <div>
          {MOTIVO[m.supresion.motivo]} el {fmtDate(m.supresion.at)}{m.supresion.fuente !== 'crm' ? ` (de ${fuente(m.supresion.fuente)})` : ''}{m.supresion.quien ? `, cargada por ${m.supresion.quien}` : ''}.
          {m.supresion.detalle ? <span className="muted"> {m.supresion.detalle}</span> : null}
          <div className="muted">No le mandes mails masivos ni newsletters, tampoco desde Gmail.</div>
        </div>}
        {!m.supresion && m.base && <div><span className="muted">Permiso:</span> {m.opciones.bases[m.base] ?? m.base}{m.base_at ? `, ${fmtDate(m.base_at)}` : ''}
          {m.evidencia?.detalle ? <div className="muted">{String(m.evidencia.detalle)}</div> : null}</div>}
        {!m.supresion && temas.length > 0 && <div><span className="muted">Temas:</span> {temas.join(', ')}</div>}
        {m.listas && m.listas.length > 0 && <div><span className="muted">Listas:</span> {m.listas.map((l) => l.nombre).join(', ')}</div>}
        {m.casilla && <div className="muted">
          Casilla {m.casilla.tipo === 'personal' ? 'personal' : 'laboral'}{m.casilla.rol ? ' · de un sector (no de una persona)' : ''}{m.casilla.descartable ? ' · descartable' : ''}
        </div>}
        <div className="row wrap" style={{ gap: 6, marginTop: 4 }}>
          {m.puede_cambiar && !m.supresion && m.email && <button className="btn sm" onClick={() => setEditar(true)}><Icon name="edit" size={14} />Permiso y temas</button>}
          {m.puede_dar_baja && <button className="btn sm ghost" onClick={() => setBaja(true)}>Dar de baja</button>}
          {m.historial.length > 0 && <button className="btn sm ghost" onClick={() => setVerHist(true)}><Icon name="history" size={14} />Historial</button>}
        </div>
      </div>
      {editar && <EditarPermiso contactId={contactId} m={m} onClose={() => setEditar(false)} onListo={() => { setEditar(false); listo(); }} />}
      {baja && <DarDeBaja contactId={contactId} email={m.email!} onClose={() => setBaja(false)} onListo={() => { setBaja(false); listo(); }} />}
      {verHist && <Historial m={m} onClose={() => setVerHist(false)} />}
    </div>
  );
}

function EditarPermiso({ contactId, m, onClose, onListo }: { contactId: number; m: Marketing; onClose: () => void; onListo: () => void }) {
  const toast = useToast();
  const [estado, setEstado] = useState(m.estado_guardado);
  const [base, setBase] = useState(m.base ?? '');
  const [temas, setTemas] = useState<string[]>(m.temas.length ? m.temas : m.opciones.temas.slice(0, 1).map((t) => t.clave));
  const [motivo, setMotivo] = useState('');
  const [guardando, setGuardando] = useState(false);
  const guardar = async () => {
    setGuardando(true);
    try {
      await http('PATCH', `/records/contact/${contactId}/marketing`, { email: m.email, estado, base: base || null, temas, motivo });
      toast('Guardado');
      onListo();
    } catch (e) { toast((e as Error).message, true); } finally { setGuardando(false); }
  };
  return (
    <Modal title="Permiso de marketing" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancelar</button>
      <button className="btn primary" disabled={guardando || !motivo.trim()} onClick={guardar}>{guardando ? 'Guardando…' : 'Guardar'}</button>
    </>}>
      <div className="stack">
        <label className="field">Estado
          <Select className="input" value={estado} onChange={(e) => setEstado(e.target.value as typeof estado)}>
            <option value="puede_recibir">Puede recibir</option>
            <option value="sin_permiso">Sin permiso</option>
            <option value="pausa">En pausa</option>
          </Select>
        </label>
        <label className="field">Base del permiso (cómo lo dio)
          <Select className="input" value={base} onChange={(e) => setBase(e.target.value)}>
            <option value="">—</option>
            {Object.entries(m.opciones.bases).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Select>
        </label>
        <div className="field">Temas
          <div className="row wrap" style={{ gap: 6 }}>
            {m.opciones.temas.map((t) => <button key={t.clave} type="button" className={`chip${temas.includes(t.clave) ? ' on' : ''}`}
              onClick={() => setTemas((v) => v.includes(t.clave) ? v.filter((x) => x !== t.clave) : [...v, t.clave])}>{t.nombre}</button>)}
          </div>
        </div>
        <label className="field">Motivo y evidencia (queda en el historial)
          <textarea className="input" rows={3} value={motivo} onChange={(e) => setMotivo(e.target.value)}
            placeholder="Ej.: se suscribió en la feria Expo Regalos 2026; aceptó recibir novedades en el formulario de inscripción." />
        </label>
        {m.casilla?.rol && <div className="small muted">Es una casilla de un sector ({m.email}): no se usa para calentar el dominio.</div>}
      </div>
    </Modal>
  );
}

function DarDeBaja({ contactId, email, onClose, onListo }: { contactId: number; email: string; onClose: () => void; onListo: () => void }) {
  const toast = useToast();
  const [motivo, setMotivo] = useState('');
  const [guardando, setGuardando] = useState(false);
  const guardar = async () => {
    setGuardando(true);
    try { await http('POST', `/records/contact/${contactId}/marketing/baja`, { motivo }); toast('Dado de baja de todo el marketing'); onListo(); }
    catch (e) { toast((e as Error).message, true); } finally { setGuardando(false); }
  };
  return (
    <Modal title="Dar de baja de marketing" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancelar</button>
      <button className="btn primary" disabled={guardando || !motivo.trim()} onClick={guardar}>{guardando ? 'Guardando…' : 'Dar de baja'}</button>
    </>}>
      <div className="stack">
        <p className="small">{email} deja de recibir todo el marketing, al instante. Solo vuelve si se suscribe de nuevo y lo confirma desde su casilla.</p>
        <label className="field">Cómo lo pidió
          <textarea className="input" rows={2} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej.: me lo pidió por teléfono el 03/12." autoFocus />
        </label>
      </div>
    </Modal>
  );
}

function Historial({ m, onClose }: { m: Marketing; onClose: () => void }) {
  const nombre = (campo: string, v: string | null) => {
    if (v == null || v === '') return '—';
    if (campo === 'estado') return ESTADO_MK[v as Estado]?.texto ?? v;
    if (campo === 'base') return m.opciones.bases[v] ?? v;
    if (campo === 'supresion') return MOTIVO[v] ?? v;
    return v;
  };
  const { filas, orden, setOrden } = useOrden(m.historial, {
    cuando: (h) => h.created_at, que: (h) => CAMPO[h.campo] ?? h.campo, antes: (h) => nombre(h.campo, h.antes).replace(/^—$/, ''),
    despues: (h) => nombre(h.campo, h.despues).replace(/^—$/, ''), quien: (h) => h.quien, motivo: (h) => h.motivo,
  }, { col: 'cuando', dir: 'desc' }, 'historial-marketing');
  return (
    <Modal title="Historial de marketing" onClose={onClose} wide>
      {!m.historial.length && <div className="empty plain">Todavía no hubo cambios de marketing en este contacto.</div>}
      {m.historial.length > 0 && <div className="table-wrap" style={{ maxHeight: '60vh', overflow: 'auto' }}>
        <table className="grid">
          <thead><tr>
            <ThCol col="cuando" orden={orden} onOrden={setOrden}>Cuándo</ThCol><ThCol col="que" orden={orden} onOrden={setOrden}>Qué</ThCol>
            <ThCol col="antes" orden={orden} onOrden={setOrden}>Antes</ThCol><ThCol col="despues" orden={orden} onOrden={setOrden}>Después</ThCol>
            <ThCol col="quien" orden={orden} onOrden={setOrden}>Quién</ThCol><ThCol col="motivo" orden={orden} onOrden={setOrden}>Motivo</ThCol>
          </tr></thead>
          <tbody>
            {filas.map((h) => (
              <tr key={h.id}>
                <td>{fmtDate(h.created_at, true)}</td>
                <td>{CAMPO[h.campo] ?? h.campo}</td>
                <td>{nombre(h.campo, h.antes)}</td>
                <td>{nombre(h.campo, h.despues)}</td>
                <td>{h.quien ?? '—'}{h.origen !== 'crm' ? <span className="muted"> ({fuente(h.origen)})</span> : null}</td>
                <td className="small">{h.motivo ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>}
    </Modal>
  );
}

// ---------- La pantalla (menú Marketing → Email marketing) ----------

interface Supresion { filas: Array<{ email: string; motivo: string; fuente: string; detalle: string | null; at: string; quien: string | null; contact_id: number | null }>;
  totales: Record<string, number>; total: number }

const PlantillasPanel = lazy(importarConRecarga(async () => ({ default: (await import('./Plantillas')).PlantillasPanel })));

export default function EmailMarketingPage() {
  const [sp, setSp] = useSearchParams();
  const t = sp.get('t');
  const pestana = t === 'supresion' || t === 'plantillas' || t === 'campanas' || t === 'envio' ? t : 'segmentos';
  const tab = (k: string, texto: string) => (
    <button type="button" role="tab" aria-selected={pestana === k} className={`tab${pestana === k ? ' on' : ''}`} onClick={() => setSp(k === 'segmentos' ? {} : { t: k }, { replace: true })}>{texto}</button>
  );
  return (
    <div className="content">
      <div className="page-head"><h1>Email marketing</h1></div>
      <p className="muted" style={{ marginTop: -8, marginBottom: 16, maxWidth: 760 }}>
        A quién le pueden llegar mails de marketing, a quién no, con qué contenido y cuándo.
      </p>
      <div className="tabs" role="tablist">
        {tab('segmentos', 'Segmentos y listas')}
        {tab('campanas', 'Campañas')}
        {tab('plantillas', 'Plantillas')}
        {tab('supresion', 'Supresión')}
        {tab('envio', 'Envío')}
      </div>
      {pestana === 'segmentos' ? <SegmentosPanel /> : pestana === 'campanas' ? <CampanasPanel /> : pestana === 'plantillas' ? <Suspense fallback={<Cargando />}><PlantillasPanel /></Suspense> : pestana === 'envio' ? <EnvioPanel /> : <SupresionPanel />}
    </div>
  );
}

const COLS_SUPRESION = ['email', 'motivo', 'cuando', 'fuente', 'quien', 'detalle'] as const;

function SupresionPanel() {
  const { meta } = useMeta();
  const [buscar, setBuscar] = useState('');
  const q = useDebounced(buscar, 300);
  const [motivo, setMotivo] = useState('');
  const [cargar, setCargar] = useState(false);
  // La lista puede ser larga (trae de a 200): la ordena el servidor, así el orden vale para toda la lista y no solo para lo que se ve.
  const { orden, setOrden } = useOrdenServidor('supresion', COLS_SUPRESION, null, ['cuando']);
  const res = useAsync(() => http<Supresion>('GET', `/marketing/supresion${qs({ q: q || undefined, motivo: motivo || undefined, limite: 200, orden: orden?.col, dir: orden?.dir })}`),
    [q, motivo, `${orden?.col}-${orden?.dir}`]);
  const d = res.data;
  const enFiltro = d ? (motivo ? d.totales[motivo] ?? 0 : d.total) : 0;
  return (
    <>
      <PermisoPorDefecto />
      <p className="muted small" style={{ maxWidth: 760 }}>
        Bajas, rebotes duros y quejas de spam. A estos mails no les llega marketing nunca más, aunque se vuelvan a importar o los cargue un comercial.
        Solo vuelven si la persona se suscribe de nuevo y lo confirma desde su casilla.
      </p>
      <div className="row wrap" style={{ gap: 8, margin: '12px 0' }}>
        <div className="search" style={{ maxWidth: 280 }}><Icon name="search" /><input className="input" placeholder="Buscar un email" value={buscar} onChange={(e) => setBuscar(e.target.value)} aria-label="Buscar en la supresión" /></div>
        {(['', 'baja', 'rebote_duro', 'queja'] as const).map((k) => (
          <button key={k} type="button" className={`chip${motivo === k ? ' on' : ''}`} onClick={() => setMotivo(k)}>
            {k ? MOTIVO[k] : 'Todos'} <span className="muted num">{d ? (k ? d.totales[k] ?? 0 : d.total).toLocaleString('es-AR') : ''}</span>
          </button>
        ))}
        <span className="grow" />
        {meta.me.role === 'admin' && !meta.real_user && <button className="btn" onClick={() => setCargar(true)}><Icon name="upload" size={16} />Cargar desde CSV</button>}
      </div>
      {res.error && <AvisoError mensaje={res.error} reintentar={res.reload} />}
      {!d && !res.error && <Cargando />}
      {d && !d.filas.length && <div className="panel"><div className="panel-body muted">{q ? `Ningún mail con «${q}».` : motivo ? 'No hay nada con ese filtro.' : 'La lista está vacía.'}</div></div>}
      {d && d.filas.length > 0 && (
        <div className="table-wrap tabla-alta">
          <table className="grid">
            <thead><tr>
              <ThCol col="email" orden={orden} onOrden={setOrden}>Email</ThCol><ThCol col="motivo" orden={orden} onOrden={setOrden}>Motivo</ThCol>
              <ThCol col="cuando" orden={orden} onOrden={setOrden}>Cuándo</ThCol><ThCol col="fuente" orden={orden} onOrden={setOrden}>De dónde</ThCol>
              <ThCol col="quien" orden={orden} onOrden={setOrden}>Cargó</ThCol><ThCol col="detalle" orden={orden} onOrden={setOrden}>Detalle</ThCol>
            </tr></thead>
            <tbody>
              {d.filas.map((f) => (
                <tr key={f.email}>
                  <td>{f.contact_id ? <Link to={recordUrl('contact', f.contact_id)}>{f.email}</Link> : f.email}</td>
                  <td>{MOTIVO[f.motivo] ?? f.motivo}</td>
                  <td>{fmtDate(f.at)}</td>
                  <td>{fuente(f.fuente)}</td>
                  <td>{f.quien ?? '—'}</td>
                  <td className="small muted">{f.detalle ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {d && <BarraPie onRecargar={res.reload} total={q ? `${d.filas.length.toLocaleString('es-AR')}${d.filas.length >= 200 ? '+' : ''} con «${q}»` : totalTexto(d.filas.length, enFiltro, 'mail', 'mails')} />}
      {cargar && <CargarSupresion onClose={() => setCargar(false)} onListo={() => { setCargar(false); res.reload(); }} />}
    </>
  );
}

// Columnas que se reconocen solas en el CSV (las de HubSpot y DataCrush incluidas).
const COLS: Record<string, string[]> = {
  email: ['email', 'mail', 'correo', 'e-mail', 'email address'],
  motivo: ['motivo', 'estado', 'status', 'tipo', 'reason'],
  fecha: ['fecha', 'date', 'cuando', 'created', 'timestamp'],
  detalle: ['detalle', 'nota', 'notes', 'detail'],
};

function CargarSupresion({ onClose, onListo }: { onClose: () => void; onListo: () => void }) {
  const toast = useToast();
  const [filas, setFilas] = useState<Array<Record<string, string>> | null>(null);
  const [fuente, setFuente] = useState('hubspot');
  const [motivoFijo, setMotivoFijo] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [resultado, setResultado] = useState<{ agregados: number; ya_estaban: number; errores: Array<{ fila: number; error: string }> } | null>(null);
  const leer = async (f: File) => {
    const tabla = parseCsv(await f.text());
    const [cab = [], ...resto] = tabla;
    const idx = Object.fromEntries(Object.entries(COLS).map(([k, alias]) => [k, cab.findIndex((c) => alias.includes(c.trim().toLowerCase()))]));
    if (idx.email < 0) { toast('No encontré la columna del email.', true); return; }
    setFilas(resto.filter((r) => r.some((c) => c.trim())).map((r) => Object.fromEntries(Object.entries(idx).filter(([, i]) => i >= 0).map(([k, i]) => [k, r[i] ?? '']))));
  };
  useEffect(() => setResultado(null), [filas]);
  const sinMotivo = filas?.some((f) => !f.motivo) ?? false;
  const guardar = async () => {
    if (!filas) return;
    setGuardando(true);
    try {
      const datos = filas.map((f) => ({ ...f, motivo: motivoFijo || f.motivo }));
      const total = { agregados: 0, ya_estaban: 0, errores: [] as Array<{ fila: number; error: string }> };
      for (let i = 0; i < datos.length; i += 1000) {
        const r = await http<typeof total>('POST', '/marketing/supresion/importar', { filas: datos.slice(i, i + 1000), fuente });
        total.agregados += r.agregados; total.ya_estaban += r.ya_estaban;
        total.errores.push(...r.errores.map((e) => ({ ...e, fila: e.fila + i })));
      }
      setResultado(total);
      if (total.agregados) toast(`${total.agregados.toLocaleString('es-AR')} agregados a la supresión`);
    } catch (e) { toast((e as Error).message, true); } finally { setGuardando(false); }
  };
  return (
    <Modal title="Cargar bajas, rebotes y quejas" onClose={resultado ? onListo : onClose} footer={resultado
      ? <button className="btn primary" onClick={onListo}>Listo</button>
      : <><button className="btn" onClick={onClose}>Cancelar</button>
        <button className="btn primary" disabled={!filas?.length || guardando || (sinMotivo && !motivoFijo)} onClick={guardar}>{guardando ? 'Cargando…' : `Cargar ${filas?.length ?? 0}`}</button></>}>
      {resultado ? (
        <div className="stack small">
          <div>Agregados: <b>{resultado.agregados.toLocaleString('es-AR')}</b> · Ya estaban: {resultado.ya_estaban.toLocaleString('es-AR')} · Con error: {resultado.errores.length}</div>
          {resultado.errores.slice(0, 20).map((e) => <div key={e.fila} className="muted">Fila {e.fila}: {e.error}</div>)}
        </div>
      ) : (
        <div className="stack">
          <p className="small muted">Un CSV con una columna de email y, si la tiene, el motivo (baja, rebote o queja) y la fecha. Lo que ya estaba en la lista queda como estaba.</p>
          <input type="file" accept=".csv,text/csv" onChange={(e) => e.target.files?.[0] && leer(e.target.files[0])} />
          {filas && <div className="small">{filas.length.toLocaleString('es-AR')} filas leídas.</div>}
          <label className="field">De dónde salen
            <Select className="input" value={fuente} onChange={(e) => setFuente(e.target.value)}>
              <option value="hubspot">HubSpot</option>
              <option value="datacrush">DataCrush</option>
              <option value="importacion">Otro archivo</option>
            </Select>
          </label>
          <label className="field">Motivo {sinMotivo ? '(el archivo no lo trae en todas las filas)' : '(si querés pisar el del archivo)'}
            <Select className="input" value={motivoFijo} onChange={(e) => setMotivoFijo(e.target.value)}>
              <option value="">{sinMotivo ? 'Elegí uno' : 'El del archivo'}</option>
              <option value="baja">Baja</option>
              <option value="rebote_duro">Rebote duro</option>
              <option value="queja">Queja de spam</option>
            </Select>
          </label>
        </div>
      )}
    </Modal>
  );
}

// Quién ve la entrada del menú: Marketing y los administradores.
export const veEmailMarketing = (me: Parameters<typeof esMarketing>[0] & { role: string }) => me.role === 'admin' || esMarketing(me);
