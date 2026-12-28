import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { http, Icon, Cargando, useAsync, useMeta, useToast, recordUrl, OBJECTS, type Filter } from '../lib';
import { filaClic, BotonIcono, MostrarOcultar } from '../botones';
import { Modal, RecordPicker } from '../components';
import { Beta } from '../beta';
import { Select } from '../Select';
import { ThCol, useOrden, filtrarPorTexto, totalTexto } from '../tablas';
import { BarraPie } from '../vistas';
import { gruposDeVista } from './ObjectIndex';
import { armaSecuencias, textoSumados, type Sumados } from './SecuenciaSumar';
import { useSalidaMarketing } from './useSalidaMarketing';

// Secuencias, parte 2 (src/worker/secuencias.ts, docs/SECUENCIAS.md): la pantalla. Cada comercial escribe un mail (o se lo pide
// a Claude), elige el catálogo y a quién, se manda una prueba y lo programa; sale desde su casilla, de a pocos. Las reglas y los
// permisos están en el servidor: acá se muestran.

type Estado = 'borrador' | 'programada' | 'enviando' | 'pausada' | 'enviada' | 'cancelada';
const ESTADO: Record<Estado, { texto: string; clase: string }> = {
  borrador: { texto: 'Borrador', clase: 'ec-dormido' },
  programada: { texto: 'Programada', clase: 'ec-nuevo' },
  enviando: { texto: 'Mandándose', clase: 'ec-nuevo' },
  pausada: { texto: 'Pausada', clase: 'ec-en-riesgo' },
  enviada: { texto: 'Enviada', clase: 'ec-activo' },
  cancelada: { texto: 'Cancelada', clase: 'ec-perdido' },
};
const ACCION: Record<string, string> = {
  creada: 'La creó', cambiada: 'Cambió el mail', contactos: 'Contactos', prueba: 'Se mandó una prueba', programada: 'La programó', desprogramada: 'La volvió a borrador',
  empezo: 'Empezó a salir', enviada: 'Terminó', pausada: 'La pausó', reanudada: 'La siguió', cancelada: 'La canceló', frenada: 'Se pausó sola', en_espera: 'Esperando',
};
const ENVIO: Record<string, string> = { pendiente: 'Le sale', enviando: 'Saliendo', enviado: 'Salió', dudoso: 'Sin confirmar', error: 'No salió', cancelado: 'Cancelado', salteado: 'No le salió' };
const ZONA = 'America/Argentina/Buenos_Aires';
const n = (x: number) => (x ?? 0).toLocaleString('es-AR');
const personas = (x: number) => `${n(x)} ${x === 1 ? 'persona' : 'personas'}`;
const horaAr = (iso: string | null) => (iso ? new Date(iso).toLocaleString('es-AR', { timeZone: ZONA, weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).replace(/(\d)-(\d)/, '$1/$2').replace(',', '') : '');

function EstadoSecuencia({ estado }: { estado: Estado }) {
  const e = ESTADO[estado] ?? ESTADO.borrador;
  return <span className={`estado-cliente ${e.clase}`}>{e.texto}</span>;
}

interface Config {
  activo: boolean; habilitada: boolean; puede_armar: boolean; puede_cambiar: boolean; por_dia: number; por_corrida: number; desde: string; hasta: string; rebotes_pct: number; medir: boolean; seguir: boolean; seguir_por_dia: number;
  usuarios?: Array<{ id: number; name: string }>;
}
const traerConfig = () => http<Config>('GET', '/secuencias/config');

// Por qué todavía no se puede mandar, si es así.
function Apagadas({ c }: { c?: Config }) {
  if (!c || (c.activo && (c.habilitada || c.puede_cambiar || !c.puede_armar))) return null;
  return <div className="panel panel-body small" role="status" style={{ marginBottom: 12 }}>
    {!c.activo ? <><b>Los envíos están apagados.</b> Se puede armar todo y ver cómo queda, pero no sale ningún mail hasta que un administrador los prenda.</>
      : <><b>Todavía no estás en la lista de quienes mandan.</b> Podés armar la secuencia; te habilita un administrador.</>}
  </div>;
}

// Los resultados: de una secuencia o de todas las de una persona.
interface Sumas { enviados: number; respondieron: number; miraron: number; abrieron: number; interesados: number; automaticas: number; rebotes: number; bajas: number; con_catalogo: number }
const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toLocaleString('es-AR', { maximumFractionDigits: 1 })} %` : '');
// En las tablas se ordena por porcentaje: con listas de distinto tamaño, la cantidad sola no compara.
const tasa = (a: number, b: number) => (b ? a / b : null);
function Parte({ a, de }: { a: number; de: number }) {
  return de ? <>{n(a)} <span className="small muted sec-pct">{pct(a, de)}</span></> : null;
}
const ESTIMADO = 'Estimado: algunos correos cargan las imágenes solos y otros las bloquean';

// ---------- La lista ----------

interface Fila extends Sumas {
  id: number; nombre: string; asunto: string; estado: Estado; user_id: number; de: string; catalogo: string | null; contactos: number;
  programada_para: string | null; iniciada_at: string | null; terminada_at: string | null; created_at: string; version: string;
}
const cuando = (s: Fila) => s.terminada_at ?? s.iniciada_at ?? s.programada_para ?? s.version;

export default function SecuenciasPage() {
  const { meta } = useMeta();
  const nav = useNavigate();
  const res = useAsync(() => http<{ secuencias: Fila[] }>('GET', '/secuencias'), []);
  const cfg = useAsync(traerConfig, []);
  const [q, setQ] = useState('');
  const [modal, setModal] = useState<'' | 'nueva' | 'config'>('');
  const [porPersona, setPorPersona] = useState(false);
  const todas = res.data?.secuencias ?? [];
  const varias = new Set(todas.map((s) => s.user_id)).size > 1;
  const visibles = filtrarPorTexto(todas, q, (s) => [s.nombre, s.asunto, s.de, s.catalogo, ESTADO[s.estado]?.texto]);
  const { filas, orden, setOrden } = useOrden(visibles, {
    nombre: (s) => s.nombre, de: (s) => s.de, estado: (s) => Object.keys(ESTADO).indexOf(s.estado), cuando, enviados: (s) => (s.iniciada_at ? s.enviados : s.contactos),
    respondieron: (s) => tasa(s.respondieron, s.enviados), miraron: (s) => (s.con_catalogo ? tasa(s.miraron, s.enviados) : null), abrieron: (s) => tasa(s.abrieron, s.enviados),
  }, null, 'secuencias');
  return (
    <div className="content">
      <div className="page-head">
        <h1>Secuencias<Beta de="secuencias" /></h1>
        {cfg.data?.puede_cambiar && !meta.real_user && <button className="btn ghost" onClick={() => setModal('config')}><Icon name="settings" size={16} />Configurar envíos</button>}
        {armaSecuencias(meta.me) && !meta.real_user && <button className="btn primary" onClick={() => setModal('nueva')}><Icon name="plus" size={16} />Nueva secuencia</button>}
      </div>
      <Apagadas c={cfg.data} />
      {varias && <div className="seg" role="group" aria-label="Qué comparar" style={{ marginBottom: 12, alignSelf: 'flex-start', width: 'fit-content' }}>
        <button type="button" className={porPersona ? '' : 'on'} aria-pressed={!porPersona} onClick={() => setPorPersona(false)}>Secuencias</button>
        <button type="button" className={porPersona ? 'on' : ''} aria-pressed={porPersona} onClick={() => setPorPersona(true)}>Por comercial</button>
      </div>}
      {porPersona ? <PorComercial /> : <>
      <div className="toolbar"><div className="search"><Icon name="search" /><input className="input" placeholder="Buscar secuencia o comercial…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar secuencias" /></div></div>
      {res.error && <div className="panel panel-body muted">{res.error}</div>}
      {!res.data && !res.error && <Cargando />}
      {res.data && (
        <div className="table-wrap tabla-alta">
          <table className="grid">
            <thead><tr>
              <ThCol col="nombre" orden={orden} onOrden={setOrden}>Secuencia</ThCol>
              <ThCol col="de" orden={orden} onOrden={setOrden}>Sale de</ThCol>
              <ThCol col="estado" orden={orden} onOrden={setOrden} titulo="Ordenar por estado, en el orden del circuito">Estado</ThCol>
              <ThCol col="cuando" orden={orden} onOrden={setOrden}>Cuándo</ThCol>
              <ThCol col="enviados" orden={orden} onOrden={setOrden} num>Salieron</ThCol>
              <ThCol col="respondieron" orden={orden} onOrden={setOrden} num>Respondieron</ThCol>
              <ThCol col="miraron" orden={orden} onOrden={setOrden} num titulo="Ordenar por quienes miraron el catálogo">Catálogo</ThCol>
              <ThCol col="abrieron" orden={orden} onOrden={setOrden} num titulo={ESTIMADO}>Abrieron</ThCol>
            </tr></thead>
            <tbody>
              {filas.map((s) => (
                <tr key={s.id} className="fila-clic" {...filaClic(() => nav(`/secuencias/${s.id}`))}>
                  <td><Link to={`/secuencias/${s.id}`} className="fila-enlace" tabIndex={-1} onClick={(e) => e.stopPropagation()}><b>{s.nombre}</b></Link>
                    <div className="small muted">{s.asunto || 'Sin asunto todavía'}</div></td>
                  <td>{s.de}</td>
                  <td><EstadoSecuencia estado={s.estado} /></td>
                  <td className="small muted">{horaAr(cuando(s))}</td>
                  <td className="numcell">{s.iniciada_at ? n(s.enviados) : <span className="muted">0 de {n(s.contactos)}</span>}</td>
                  <td className="numcell"><Parte a={s.respondieron} de={s.enviados} /></td>
                  <td className="numcell">{s.con_catalogo ? <Parte a={s.miraron} de={s.enviados} /> : null}</td>
                  <td className="numcell"><Parte a={s.abrieron} de={s.enviados} /></td>
                </tr>
              ))}
              {!filas.length && <tr><td colSpan={8} className="vacio-tabla">{q.trim() ? `Ninguna secuencia con «${q.trim()}».` : 'Todavía no hay secuencias.'}</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {res.data && <BarraPie onRecargar={res.reload} total={totalTexto(visibles.length, todas.length, 'secuencia', 'secuencias')} />}
      </>}
      {modal === 'nueva' && <Nueva onClose={() => setModal('')} />}
      {modal === 'config' && cfg.data && <Configurar c={cfg.data} onClose={() => setModal('')} onListo={() => { setModal(''); cfg.reload(); }} />}
    </div>
  );
}

// Cada comercial, con todas sus secuencias juntas.
function PorComercial() {
  const [dias, setDias] = useState('');
  const res = useAsync(() => http<{ comerciales: Array<Sumas & { user_id: number; de: string; secuencias: number }> }>('GET', `/secuencias/por-comercial${dias ? `?dias=${dias}` : ''}`), [dias]);
  const [q, setQ] = useState('');
  const todas = res.data?.comerciales ?? [];
  const visibles = filtrarPorTexto(todas, q, (s) => [s.de]);
  const { filas, orden, setOrden } = useOrden(visibles, {
    de: (s) => s.de, secuencias: (s) => s.secuencias, enviados: (s) => s.enviados, respondieron: (s) => tasa(s.respondieron, s.enviados), miraron: (s) => tasa(s.miraron, s.con_catalogo),
    abrieron: (s) => tasa(s.abrieron, s.enviados), rebotes: (s) => tasa(s.rebotes, s.enviados), bajas: (s) => s.bajas,
  }, null, 'secuencias-comerciales');
  return <>
    <div className="toolbar"><div className="search"><Icon name="search" /><input className="input" placeholder="Buscar comercial…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar comercial" /></div>
      <Select className="input" style={{ width: 'auto' }} value={dias} onChange={(e) => setDias(e.target.value)} aria-label="Fechas">
        <option value="">Todas las fechas</option><option value="30">Últimos 30 días</option><option value="90">Últimos 90 días</option><option value="365">Último año</option>
      </Select></div>
    {res.error && <div className="panel panel-body muted" role="alert">{res.error}</div>}
    {!res.data && !res.error && <Cargando />}
    {res.data && <div className="table-wrap tabla-alta">
      <table className="grid">
        <thead><tr>
          <ThCol col="de" orden={orden} onOrden={setOrden}>Comercial</ThCol>
          <ThCol col="secuencias" orden={orden} onOrden={setOrden} num>Secuencias</ThCol>
          <ThCol col="enviados" orden={orden} onOrden={setOrden} num>Salieron</ThCol>
          <ThCol col="respondieron" orden={orden} onOrden={setOrden} num>Respondieron</ThCol>
          <ThCol col="miraron" orden={orden} onOrden={setOrden} num titulo="Sobre quienes recibieron un catálogo">Catálogo</ThCol>
          <ThCol col="abrieron" orden={orden} onOrden={setOrden} num titulo={ESTIMADO}>Abrieron</ThCol>
          <ThCol col="rebotes" orden={orden} onOrden={setOrden} num>Rebotaron</ThCol>
          <ThCol col="bajas" orden={orden} onOrden={setOrden} num>Bajas</ThCol>
        </tr></thead>
        <tbody>
          {filas.map((s) => (
            <tr key={s.user_id}>
              <td><b>{s.de}</b></td><td className="numcell">{n(s.secuencias)}</td><td className="numcell">{n(s.enviados)}</td>
              <td className="numcell"><Parte a={s.respondieron} de={s.enviados} /></td><td className="numcell"><Parte a={s.miraron} de={s.con_catalogo} /></td>
              <td className="numcell"><Parte a={s.abrieron} de={s.enviados} /></td><td className="numcell"><Parte a={s.rebotes} de={s.enviados} /></td><td className="numcell">{n(s.bajas)}</td>
            </tr>
          ))}
          {!filas.length && <tr><td colSpan={8} className="vacio-tabla">{q.trim() ? `Ningún comercial con «${q.trim()}».` : 'Todavía no salió ninguna secuencia en esas fechas.'}</td></tr>}
        </tbody>
      </table>
    </div>}
    {res.data && <BarraPie onRecargar={res.reload} total={totalTexto(visibles.length, todas.length, 'comercial', 'comerciales')} />}
  </>;
}

function Nueva({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const toast = useToast();
  const [nombre, setNombre] = useState('');
  const [creando, setCreando] = useState(false);
  const crear = async () => {
    if (!nombre.trim() || creando) return;
    setCreando(true);
    try { nav(`/secuencias/${(await http<{ id: number }>('POST', '/secuencias', { nombre })).id}`); }
    catch (e) { toast((e as Error).message, true); setCreando(false); }
  };
  return (
    <Modal title="Nueva secuencia" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancelar</button>
      <button className="btn primary" disabled={creando || !nombre.trim()} aria-busy={creando} onClick={crear}>{creando ? 'Creando…' : 'Crear'}</button>
    </>}>
      <label className="field">Nombre (lo ven solo ustedes)
        <input className="input" autoFocus value={nombre} maxLength={120} onChange={(e) => setNombre(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && crear()} placeholder="Ej.: Catálogo de verano" /></label>
    </Modal>
  );
}

// La llave, quiénes mandan y los topes. Solo administradores.
function Configurar({ c, onClose, onListo }: { c: Config; onClose: () => void; onListo: () => void }) {
  const { meta } = useMeta();
  const toast = useToast();
  const [f, setF] = useState({ activo: c.activo, usuarios: (c.usuarios ?? []).map((u) => u.id), por_dia: String(c.por_dia), por_corrida: String(c.por_corrida), desde: c.desde, hasta: c.hasta, rebotes_pct: String(c.rebotes_pct), medir: c.medir, seguir: c.seguir, seguir_por_dia: String(c.seguir_por_dia) });
  const [guardando, setGuardando] = useState(false);
  const posibles = meta.users.filter((u) => u.active && (armaSecuencias(u) || f.usuarios.includes(u.id)));
  const guardar = async () => {
    if (f.activo && !c.activo && !confirm('Desde ahora, las personas elegidas pueden mandar mails reales a sus clientes. ¿Prender los envíos?')) return;
    setGuardando(true);
    try {
      await http('PUT', '/secuencias/config', { ...f, por_dia: Number(f.por_dia), por_corrida: Number(f.por_corrida), rebotes_pct: Number(f.rebotes_pct), seguir_por_dia: Number(f.seguir_por_dia) });
      toast('Configuración guardada'); onListo();
    } catch (e) { toast((e as Error).message, true); setGuardando(false); }
  };
  const num = (k: 'por_dia' | 'por_corrida' | 'rebotes_pct' | 'seguir_por_dia', texto: string, max: number) =>
    <label className="field">{texto}<input className="input" type="number" min={1} max={max} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>;
  return (
    <Modal title="Configurar envíos" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancelar</button>
      <button className="btn primary" disabled={guardando} aria-busy={guardando} onClick={guardar}>{guardando ? 'Guardando…' : 'Guardar'}</button>
    </>}>
      <div className="stack" style={{ gap: 14 }}>
        <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={f.activo} onChange={(e) => setF({ ...f, activo: e.target.checked })} /><b>Envíos prendidos</b>
          <span className="small muted">Al apagarlos, lo que está saliendo frena.</span></label>
        <div className="field">Quiénes pueden mandar
          <div className="sec-gente">
            {posibles.map((u) => <label key={u.id} className="row" style={{ gap: 8 }}><input type="checkbox" checked={f.usuarios.includes(u.id)}
              onChange={(e) => setF({ ...f, usuarios: e.target.checked ? [...f.usuarios, u.id] : f.usuarios.filter((x) => x !== u.id) })} />{u.name}</label>)}
          </div>
        </div>
        <div className="sec-par">
          <label className="field">Desde<input className="input" type="time" value={f.desde} onChange={(e) => setF({ ...f, desde: e.target.value })} /></label>
          <label className="field">Hasta<input className="input" type="time" value={f.hasta} onChange={(e) => setF({ ...f, hasta: e.target.value })} /></label>
          {num('por_corrida', 'Mails cada 5 minutos', 40)}
          {num('por_dia', 'Tope por día y casilla', 1000)}
          {num('rebotes_pct', 'Se pausa sola si rebota más del (%)', 50)}
        </div>
        <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={f.medir} onChange={(e) => setF({ ...f, medir: e.target.checked })} />Contar quién abre
          <span className="small muted">Es estimado, y el mail lo avisa.</span></label>
        <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={f.seguir} onChange={(e) => setF({ ...f, seguir: e.target.checked })} />Tarea para seguir a los interesados
          <span className="small muted">Al día siguiente, con el mail escrito. No sale solo.</span></label>
        {f.seguir && <div className="sec-par">{num('seguir_por_dia', 'Tareas por día y persona', 50)}</div>}
      </div>
    </Modal>
  );
}

// ---------- Una secuencia ----------

interface Numeros {
  faltan: number; enviados: number; saliendo: number; dudosos: number; errores: number; cancelados: number; rebotes: number; bajas: number;
  no_salen: Array<{ motivo: string; texto: string; n: number }>;
}
interface Secuencia {
  id: number; nombre: string; de: { id: number; nombre: string; email: string }; asunto: string; texto: string; catalogo: { id: number; nombre: string; archivado: number } | null;
  estado: Estado; programada_para: string | null; iniciada_at: string | null; terminada_at: string | null; version: string; numeros: Numeros; resultados: Sumas | null; es_mia: boolean;
  eventos: Array<{ accion: string; detalle: string | null; created_at: string; quien: string | null }>;
}
interface Previa { de: string; para: string; asunto: string; texto: string; html: string; salen: number; no_salen: Numeros['no_salen']; falta: string[]; version: string }

export function SecuenciaPage() {
  const { id } = useParams();
  const res = useAsync(() => http<Secuencia>('GET', `/secuencias/${id}`), [id]);
  const cfg = useAsync(traerConfig, []);
  const vieja = res.data && String(res.data.id) !== id;
  const saliendo = res.data?.estado === 'enviando' || res.data?.estado === 'programada';
  const recargar = useRef(res.reload);
  recargar.current = res.reload;
  useEffect(() => {
    if (!saliendo) return;
    const t = setInterval(() => { if (!document.hidden) recargar.current(); }, 30_000);
    return () => clearInterval(t);
  }, [saliendo]);
  if (res.error && !res.data) return <div className="content"><Link to="/secuencias" className="small muted">← Secuencias</Link><div className="panel panel-body muted" style={{ marginTop: 8 }}>{res.error}</div></div>;
  if (!res.data || vieja) return <div className="content"><Cargando /></div>;
  return <Detalle key={res.data.id} s={res.data} cfg={cfg.data} recargar={res.reload} />;
}

const formDe = (s: Secuencia) => ({ nombre: s.nombre, asunto: s.asunto, texto: s.texto, document_id: s.catalogo && !s.catalogo.archivado ? String(s.catalogo.id) : '' });

function Detalle({ s, cfg, recargar }: { s: Secuencia; cfg?: Config; recargar: () => void }) {
  const { meta } = useMeta();
  const toast = useToast();
  const nav = useNavigate();
  const mira = !!meta.real_user;
  const mia = s.es_mia && !mira;
  const editar = mia && s.estado === 'borrador';
  const [f, setF] = useState(formDe(s));
  const guardado = useRef(formDe(s));
  const version = useRef(s.version);
  // Lo que llega del servidor reemplaza el formulario solo si no hay nada escrito sin guardar.
  useEffect(() => {
    const nuevo = formDe(s);
    version.current = s.version;
    setF((x) => (JSON.stringify(x) === JSON.stringify(guardado.current) ? nuevo : x));
    guardado.current = nuevo;
  }, [s]);
  const sucio = editar && JSON.stringify(f) !== JSON.stringify(guardado.current);
  useSalidaMarketing(sucio);
  const [ocupado, setOcupado] = useState('');
  const [modal, setModal] = useState<'' | 'programar' | 'contactos' | 'copiar'>('');
  const [ver, setVer] = useState(!editar);
  const [listas, setListas] = useState(0);
  const guardar = async () => {
    if (!sucio) return;
    const r = await http<Secuencia>('PUT', `/secuencias/${s.id}`, { ...f, document_id: f.document_id ? Number(f.document_id) : null, version: version.current });
    version.current = r.version;
    guardado.current = formDe(r);
    setF(formDe(r));
  };
  // Toda acción guarda primero lo que esté escrito: lo que se prueba o se programa es lo que se ve.
  const hacer = async (que: string, fn: () => Promise<unknown>, ok?: string, sinGuardar = false) => {
    if (ocupado) return false;
    setOcupado(que);
    try { if (!sinGuardar) await guardar(); await fn(); if (ok) toast(ok); return true; }
    catch (e) { toast((e as Error).message, true); return false; }
    finally { setOcupado(''); recargar(); setListas((t) => t + 1); }
  };
  const accion = (a: string, ok: string) => hacer(a, () => http('POST', `/secuencias/${s.id}/${a}`), ok);
  const admin = meta.me.role === 'admin' && !mira;
  const boton = (que: string, texto: string, onClick: () => void, clase = '') =>
    <button className={`btn ${clase}`.trim()} disabled={!!ocupado} aria-busy={ocupado === que} onClick={onClick}>{texto}</button>;
  // En borrador, la lista va después del mail; cuando ya salió, lo primero es a quién le interesó.
  const contactos = s.iniciada_at ? <Resultados s={s} tick={listas} recargar={recargar} />
    : <Contactos s={s} tick={listas} editar={editar} sacar={(ids) => hacer('sacar', () => http('POST', `/secuencias/${s.id}/contactos/sacar`, { contact_ids: ids }))} recargar={recargar} />;
  return (
    <div className="content">
      <div className="page-head">
        <div style={{ marginRight: 'auto', minWidth: 0 }}><Link to="/secuencias" className="small muted">← Secuencias</Link>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>{s.nombre} <EstadoSecuencia estado={s.estado} /></h1></div>
        {editar && boton('borrar', 'Borrar', () => { if (confirm(`¿Borrar la secuencia «${s.nombre}»?`)) hacer('borrar', async () => { await http('DELETE', `/secuencias/${s.id}`); nav('/secuencias'); }, 'Secuencia borrada', true); }, 'ghost danger')}
        {armaSecuencias(meta.me) && !mira && <button className="btn" disabled={!!ocupado} onClick={() => setModal('copiar')}>Copiar</button>}
        {editar && <>
          <button className="btn" disabled={!!ocupado || !(cfg?.activo || admin)} title={cfg && !cfg.activo && !admin ? 'Los envíos están apagados' : undefined} aria-busy={ocupado === 'prueba'}
            onClick={() => hacer('prueba', () => http('POST', `/secuencias/${s.id}/prueba`), `Te llega en un momento a ${s.de.email}`)}>{ocupado === 'prueba' ? 'Mandando…' : 'Mandarme una prueba'}</button>
          {boton('programar', 'Revisar y programar', async () => { if (await hacer('programar', async () => undefined)) setModal('programar'); }, 'primary')}
        </>}
        {mia && ['programada', 'pausada'].includes(s.estado) && !s.iniciada_at && boton('desprogramar', 'Volver a borrador', () => accion('desprogramar', 'Volvió a borrador'))}
        {(mia || admin) && ['programada', 'enviando', 'pausada'].includes(s.estado) && boton('cancelar', 'Cancelar envío', () => { if (confirm('A los que todavía no les salió, ya no les sale. No se puede deshacer. ¿Cancelar el envío?')) accion('cancelar', 'Envío cancelado'); }, 'ghost danger')}
        {(mia || admin) && ['programada', 'enviando'].includes(s.estado) && boton('pausar', 'Pausar', () => accion('pausar', 'Pausada'))}
        {mia && s.estado === 'pausada' && boton('reanudar', 'Seguir', () => accion('reanudar', 'Sigue saliendo'), 'primary')}
      </div>
      {editar && <Apagadas c={cfg} />}
      {!editar && <Avance s={s} />}
      {s.resultados && s.resultados.enviados > 0 && <Tablero r={s.resultados} />}
      {s.iniciada_at && contactos}
      <div className="sec-cols">
        <div className="stack" style={{ gap: 12, minWidth: 0 }}>
          <div className="panel">
            <div className="panel-head"><h3>El mail</h3><span className="grow" />
              {editar && <div className="seg" role="group" aria-label="Cómo ver el mail">
                <button type="button" className={ver ? '' : 'on'} aria-pressed={!ver} onClick={() => setVer(false)}>Escribir</button>
                <button type="button" className={ver ? 'on' : ''} aria-pressed={ver} disabled={!!ocupado} onClick={async () => { if (await hacer('ver', async () => undefined)) setVer(true); }}>Ver cómo llega</button>
              </div>}
            </div>
            <div className="panel-body">
              {ver ? <VistaMail id={s.id} tick={s.version} /> : <Escribir s={s} f={f} setF={setF} ocupado={!!ocupado} />}
            </div>
            {editar && !ver && <div className="panel-body row" style={{ gap: 8, paddingTop: 0 }}>
              <span className="small muted" role="status">{sucio ? 'Hay cambios sin guardar.' : ''}</span><span className="grow" />
              <button className="btn" disabled={!sucio || !!ocupado} aria-busy={ocupado === 'guardar'} onClick={() => hacer('guardar', async () => undefined, 'Guardada')}>{ocupado === 'guardar' ? 'Guardando…' : 'Guardar'}</button>
            </div>}
          </div>
        </div>
        <div className="stack" style={{ gap: 12, minWidth: 0 }}>
          <AQuien s={s} editar={editar} ocupado={!!ocupado} agregar={async () => { if (await hacer('contactos', async () => undefined)) setModal('contactos'); }}
            sumarRecientes={() => hacer('recientes', async () => {
              const ids = (await todosLosEnvios(s.id)).filter((e) => e.motivo === 'reciente').map((e) => e.contact_id);
              if (ids.length) await http('POST', `/secuencias/${s.id}/contactos`, { contact_ids: ids, aunque_reciente: true });
            }, 'Sumados')} />
          {editar && <Firma onGuardada={recargar} />}
          <Historial s={s} />
        </div>
      </div>
      {!s.iniciada_at && contactos}
      {modal === 'contactos' && <AgregarContactos s={s} onClose={() => setModal('')} sumar={async (body) => {
        let r: Sumados | undefined;
        const ok = await hacer('contactos', async () => { r = await http<Sumados>('POST', `/secuencias/${s.id}/contactos`, body); });
        if (ok && r) toast(textoSumados(r));
        return ok;
      }} />}
      {modal === 'programar' && <Programar s={s} cfg={cfg} onClose={() => { setModal(''); recargar(); }} onListo={() => { setModal(''); setVer(true); recargar(); setListas((t) => t + 1); }} />}
      {modal === 'copiar' && <Copiar s={s} onClose={() => setModal('')} />}
    </div>
  );
}

function Avance({ s }: { s: Secuencia }) {
  const x = s.numeros;
  const total = x.enviados + x.faltan + x.saliendo + x.dudosos;
  const linea = {
    borrador: 'En borrador: todavía no sale nada.',
    programada: `Empieza el ${horaAr(s.programada_para)}. Le sale a ${personas(x.faltan)}.`,
    enviando: `Salieron ${n(x.enviados)} de ${n(total)}. Se manda de a pocos, en días hábiles y en horario.`,
    pausada: s.iniciada_at ? `Pausada. Salieron ${n(x.enviados)} y faltan ${n(x.faltan)}.` : `Pausada antes de empezar. Le sale a ${personas(x.faltan)}.`,
    enviada: `Salió a ${personas(x.enviados)}. Terminó el ${horaAr(s.terminada_at)}.`,
    cancelada: `Cancelada el ${horaAr(s.terminada_at)}. Salieron ${n(x.enviados)}.`,
  }[s.estado];
  const freno = s.estado === 'pausada' ? s.eventos.find((e) => e.accion === 'frenada' || e.accion === 'pausada') : undefined;
  const mas = [x.errores && `${n(x.errores)} no ${x.errores === 1 ? 'salió' : 'salieron'}`, x.dudosos && `${n(x.dudosos)} sin confirmar por Gmail`].filter(Boolean);
  return (
    <div className="panel panel-body stack" style={{ gap: 8, marginBottom: 12 }}>
      <div>Sale de la casilla de <b>{s.de.nombre}</b>. {linea}</div>
      {freno?.accion === 'frenada' && <div role="status"><b>Se pausó sola:</b> {freno.detalle}</div>}
      {s.estado === 'enviando' && total > 0 && <div className="sec-barra" role="progressbar" aria-label="Avance del envío" aria-valuemin={0} aria-valuemax={total} aria-valuenow={x.enviados}><span style={{ width: `${(x.enviados / total) * 100}%` }} /></div>}
      {mas.length > 0 && <div className="small muted">{mas.join(' · ')}</div>}
    </div>
  );
}

function Tablero({ r }: { r: Sumas }) {
  const caja = (titulo: string, v: number, sub: string, ayuda?: string) =>
    <div className="mk-kpi" title={ayuda}><div className="mk-kpi-l">{titulo}</div><div className="mk-kpi-v">{n(v)}</div><div className="mk-kpi-s">{sub}</div></div>;
  return (
    <div className="panel mk-kpis" role="group" aria-label="Resultados" style={{ marginBottom: 16 }}>
      {caja('Respondieron', r.respondieron, r.automaticas ? `${pct(r.respondieron, r.enviados)}, sin contar ${n(r.automaticas)} ${r.automaticas === 1 ? 'automática' : 'automáticas'}` : pct(r.respondieron, r.enviados))}
      {r.con_catalogo > 0 && caja('Miraron el catálogo', r.miraron, pct(r.miraron, r.enviados))}
      {caja('Abrieron', r.abrieron, `${pct(r.abrieron, r.enviados)}, estimado`, ESTIMADO)}
      {caja('Rebotaron', r.rebotes, pct(r.rebotes, r.enviados))}
      {caja('Pidieron la baja', r.bajas, pct(r.bajas, r.enviados))}
    </div>
  );
}

type Form = ReturnType<typeof formDe>;
function Escribir({ s, f, setF, ocupado }: { s: Secuencia; f: Form; setF: (fn: (f: Form) => Form) => void; ocupado: boolean }) {
  const docs = useAsync(() => http<{ documentos: Array<{ id: number; nombre: string; archived_at?: string | null }> }>('GET', '/documentos'), []);
  const texto = useRef<HTMLTextAreaElement>(null);
  const [ia, setIa] = useState(false);
  const set = (k: keyof Form, v: string) => setF((x) => ({ ...x, [k]: v }));
  // En el lugar del cursor, que queda después de lo agregado.
  const poner = (v: string) => {
    const t = texto.current;
    const a = t?.selectionStart ?? f.texto.length, b = t?.selectionEnd ?? a;
    set('texto', f.texto.slice(0, a) + v + f.texto.slice(b));
    requestAnimationFrame(() => { t?.focus(); t?.setSelectionRange(a + v.length, a + v.length); });
  };
  const elegirCatalogo = (v: string) => setF((x) => ({ ...x, document_id: v, texto: v ? x.texto : x.texto.replace(/ ?\{\{\s*catalogo\s*\}\}/gi, '') }));
  const lista = (docs.data?.documentos ?? []).filter((d) => !d.archived_at);
  const conLugar = /\{\{\s*catalogo\s*\}\}/i.test(f.texto);
  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="sec-par">
        <label className="field">Nombre (lo ven solo ustedes)<input className="input" maxLength={120} disabled={ocupado} value={f.nombre} onChange={(e) => set('nombre', e.target.value)} /></label>
        <label className="field">Catálogo
          <Select className="input" disabled={ocupado} value={f.document_id} onChange={(e) => elegirCatalogo(e.target.value)}>
            <option value="">Sin catálogo</option>
            {lista.map((d) => <option key={d.id} value={d.id}>{d.nombre}</option>)}
          </Select></label>
      </div>
      {s.catalogo?.archivado ? <div className="small" role="status">El catálogo «{s.catalogo.nombre}» ya no está en Documentos: elegí otro.</div> : null}
      <label className="field">Asunto<input className="input" maxLength={200} disabled={ocupado} value={f.asunto} onChange={(e) => set('asunto', e.target.value)} placeholder="Ej.: Ideas para tu próximo evento" /></label>
      <label className="field">Texto<textarea ref={texto} className="input sec-texto" maxLength={10_000} disabled={ocupado} value={f.texto} onChange={(e) => set('texto', e.target.value)}
        placeholder={'Hola {{nombre}}, ¿cómo estás?\n\nTe paso el catálogo nuevo:\n\n{{catalogo}}\n\n¿Te sirve algo para lo que viene?'} /></label>
      <div className="row wrap" style={{ gap: 8 }}>
        <button type="button" className="btn sm" disabled={ocupado} onClick={() => setIa(true)}><Icon name="spark" size={14} />Escribir con Claude</button>
        <button type="button" className="btn sm" disabled={ocupado} onClick={() => poner('{{nombre}}')}>Agregar nombre</button>
        <button type="button" className="btn sm" disabled={ocupado} onClick={() => poner('{{empresa}}')}>Agregar empresa</button>
        {f.document_id && !conLugar && <button type="button" className="btn sm" disabled={ocupado} onClick={() => poner('{{catalogo}}')}>Agregar catálogo</button>}
      </div>
      {f.document_id && <p className="small muted" style={{ margin: 0 }}>Cada persona recibe su propio enlace al catálogo{conLugar ? '' : ', al final del texto'}. La firma se agrega sola.</p>}
      {ia && <ConClaude f={f} onClose={() => setIa(false)} onListo={(r) => { setF((x) => ({ ...x, ...r })); setIa(false); }} />}
    </div>
  );
}

function ConClaude({ f, onClose, onListo }: { f: Form; onClose: () => void; onListo: (r: { asunto: string; texto: string }) => void }) {
  const [pedido, setPedido] = useState('');
  const [r, setR] = useState<{ asunto: string; texto: string } | null>(null);
  const [error, setError] = useState('');
  const [pensando, setPensando] = useState(false);
  const hay = !!f.texto.trim();
  const pedir = async () => {
    setPensando(true); setError('');
    const base = r ?? f;
    try { setR(await http('POST', '/secuencias/ia', { pedido, asunto: base.asunto, texto: base.texto, document_id: f.document_id ? Number(f.document_id) : null })); setPedido(''); }
    catch (e) { setError((e as Error).message); }
    finally { setPensando(false); }
  };
  return (
    <Modal title="Escribir con Claude" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancelar</button>
      <button className={`btn${r ? '' : ' primary'}`} disabled={pensando || !pedido.trim()} aria-busy={pensando} onClick={pedir}>{pensando ? 'Escribiendo…' : r || hay ? 'Cambiarlo' : 'Escribirlo'}</button>
      {r && <button className="btn primary" disabled={pensando} onClick={() => onListo(r)}>Usar este</button>}
    </>}>
      {r && <div className="stack" style={{ gap: 6 }}><b>{r.asunto}</b><div className="sec-borrador">{r.texto}</div></div>}
      <label className="field">{r || hay ? 'Qué le cambiarías' : 'Qué querés contarles'}
        <textarea className="input" rows={3} autoFocus maxLength={1000} value={pedido} onChange={(e) => setPedido(e.target.value)}
          placeholder={r || hay ? 'Ej.: más corto y con una pregunta al final' : 'Ej.: que ya está el catálogo de verano, con botellas y toallones, y que lo vean antes de enero'} /></label>
      {error && <div className="small" role="alert">{error}</div>}
    </Modal>
  );
}

// El mail como le llega a uno de los contactos.
function VistaMail({ id, tick }: { id: number; tick: string }) {
  const res = useAsync(() => http<Previa>('GET', `/secuencias/${id}/vista-previa`), [id, tick]);
  if (res.error) return <div className="muted" role="alert">{res.error}</div>;
  if (!res.data) return <Cargando chico />;
  return <MailArmado p={res.data} />;
}
function MailArmado({ p }: { p: Previa }) {
  const marco = useRef<HTMLIFrameElement>(null);
  const alto = () => { const d = marco.current?.contentDocument; if (d && marco.current) marco.current.style.height = `${d.documentElement.scrollHeight + 4}px`; };
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="small">
        <div><span className="muted">De:</span> {p.de}</div>
        <div><span className="muted">Para:</span> {p.para === 'ejemplo' ? 'datos de ejemplo' : p.para}</div>
        <div><span className="muted">Asunto:</span> <b>{p.asunto || 'Falta el asunto'}</b></div>
      </div>
      <iframe ref={marco} title="El mail como llega" srcDoc={`<base target="_blank">${p.html}`} onLoad={alto} sandbox="allow-same-origin" className="sec-marco" />
    </div>
  );
}

function AQuien({ s, editar, ocupado, agregar, sumarRecientes }: { s: Secuencia; editar: boolean; ocupado: boolean; agregar: () => void; sumarRecientes: () => void }) {
  const x = s.numeros;
  const reciben = x.faltan + x.enviados + x.saliendo + x.dudosos;
  const total = reciben + x.errores + x.cancelados + x.no_salen.reduce((a, m) => a + m.n, 0);
  return (
    <div className="panel"><div className="panel-head"><h3>A quién</h3></div>
      <div className="panel-body stack" style={{ gap: 10 }}>
        {total ? <dl className="sec-cuenta">
          <div><dt>Elegidos</dt><dd>{n(total)}</dd></div>
          {x.no_salen.map((m) => <div key={m.motivo}><dt>{m.texto}
            {m.motivo === 'reciente' && editar && <button type="button" className="btn ghost sm" disabled={ocupado} onClick={() => { if (confirm(`${personas(m.n)} ya ${m.n === 1 ? 'recibió' : 'recibieron'} otra secuencia esta semana. ¿Mandarles esta también?`)) sumarRecientes(); }}>Mandarles igual</button>}
          </dt><dd>−{n(m.n)}</dd></div>)}
          {x.errores > 0 && <div><dt>Gmail no lo aceptó o no lo confirmó</dt><dd>−{n(x.errores)}</dd></div>}
          {x.cancelados > 0 && <div><dt>No salieron por la cancelación</dt><dd>−{n(x.cancelados)}</dd></div>}
          <div className="total"><dt>Reciben el mail</dt><dd>{n(reciben)}</dd></div>
        </dl> : <div className="muted small">Todavía no elegiste a nadie.</div>}
        {editar && <button type="button" className="btn" style={{ alignSelf: 'flex-start' }} disabled={ocupado} onClick={agregar}><Icon name="plus" size={16} />Agregar contactos</button>}
      </div>
    </div>
  );
}

function Firma({ onGuardada }: { onGuardada: () => void }) {
  const toast = useToast();
  const res = useAsync(() => http<{ firma: string }>('GET', '/secuencias/firma'), []);
  const [t, setT] = useState<string | null>(null);
  const guardar = async () => {
    try { await http('PUT', '/secuencias/firma', { firma: t }); toast('Firma guardada'); setT(null); res.reload(); onGuardada(); } catch (e) { toast((e as Error).message, true); }
  };
  return (
    <div className="panel"><div className="panel-head"><h3>Tu firma</h3><span className="grow" />
      {t === null && res.data && <button type="button" className="btn ghost sm" onClick={() => setT(res.data!.firma)}>{res.data.firma ? 'Cambiar' : 'Escribir'}</button>}</div>
      <div className="panel-body stack" style={{ gap: 8 }}>
        {!res.data ? <Cargando chico /> : t === null
          ? (res.data.firma ? <div className="small sec-borrador">{res.data.firma}</div> : <div className="small muted">Falta: Gmail no la agrega sola en estos mails. Se escribe una vez y queda para todas.</div>)
          : <><textarea className="input" rows={4} autoFocus maxLength={1000} aria-label="Tu firma" value={t} onChange={(e) => setT(e.target.value)} placeholder={'Tu nombre\nFormas Publicitarias\nTu teléfono'} />
            <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}><button className="btn sm" onClick={() => setT(null)}>Cancelar</button><button className="btn sm" onClick={guardar}>Guardar firma</button></div></>}
      </div>
    </div>
  );
}

function Historial({ s }: { s: Secuencia }) {
  const [abierto, setAbierto] = useState(false);
  return (
    <div>
      <MostrarOcultar abierto={abierto} onClick={() => setAbierto(!abierto)}>{abierto ? 'Ocultar historial' : 'Mostrar historial'}</MostrarOcultar>
      {abierto && <ul className="small sec-historial">{s.eventos.map((e, i) => <li key={i}><span className="muted">{horaAr(e.created_at)}</span> {e.quien ?? 'El Hub'}: {ACCION[e.accion] ?? e.accion}{e.detalle ? `. ${e.detalle}` : ''}</li>)}</ul>}
    </div>
  );
}

// ---------- Los contactos ----------

interface Envio { id: number; contact_id: number | null; nombre: string | null; empresa: string | null; email: string; estado: string; motivo: string | null; motivo_texto: string | null; enviado_at: string | null; rebote_at: string | null; baja_at: string | null; error: string | null;
  respondio_at: string | null; automatica_at: string | null; miro_at: string | null; abierto_at: string | null; aperturas: number; respuesta_url: string | null; seguimiento: { tarea: number; estado: string } | null;
  catalogo: { paginas: number; de: number | null; segundos: number; visitas: number } | null }
async function todosLosEnvios(id: number) {
  const r: Envio[] = [];
  let despues: number | null = 0;
  while (despues !== null) {
    const p: { envios: Envio[]; siguiente: number | null } = await http('GET', `/secuencias/${id}/envios?limite=500&despues=${despues}`);
    r.push(...p.envios);
    despues = p.siguiente;
  }
  return r;
}
const comoEsta = (e: Envio) => (e.baja_at ? 'Pidió la baja' : e.rebote_at ? 'Rebotó' : e.motivo ? `No le sale: ${(e.motivo_texto ?? '').replace(/^./, (l) => l.toLowerCase())}` : ENVIO[e.estado] ?? e.estado);

function Contactos({ s, tick, editar, sacar, recargar }: { s: Secuencia; tick: number; editar: boolean; sacar: (ids: number[]) => void; recargar: () => void }) {
  const res = useAsync(() => todosLosEnvios(s.id), [s.id, s.version, s.numeros.enviados, tick]);
  const [q, setQ] = useState('');
  const todos = res.data ?? [];
  const visibles = filtrarPorTexto(todos, q, (e) => [e.nombre, e.empresa, e.email, comoEsta(e)]);
  const { filas, orden, setOrden } = useOrden(visibles, {
    contacto: (e) => e.nombre || e.email, empresa: (e) => e.empresa, estado: comoEsta, cuando: (e) => e.enviado_at,
  }, null, 'secuencia-contactos');
  return (
    <section style={{ marginTop: 20 }} aria-label="Contactos de la secuencia">
      <h3 style={{ margin: '0 0 10px' }}>Contactos</h3>
      <div className="toolbar"><div className="search"><Icon name="search" /><input className="input" placeholder="Buscar contacto, empresa o estado…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar contactos de la secuencia" /></div></div>
      {res.error && <div className="panel panel-body muted" role="alert">{res.error}</div>}
      {!res.data && !res.error && <Cargando chico />}
      {res.data && <div className="table-wrap tabla-alta">
        <table className="grid">
          <thead><tr>
            <ThCol col="contacto" orden={orden} onOrden={setOrden}>Contacto</ThCol>
            <ThCol col="empresa" orden={orden} onOrden={setOrden}>Empresa</ThCol>
            <ThCol col="estado" orden={orden} onOrden={setOrden}>Estado</ThCol>
            {!editar && <ThCol col="cuando" orden={orden} onOrden={setOrden}>Salió</ThCol>}
            {editar && <th aria-label="Sacar" />}
          </tr></thead>
          <tbody>
            {filas.map((e) => (
              <tr key={e.id}>
                <td>{e.contact_id && e.nombre ? <Link to={recordUrl('contact', e.contact_id)}>{e.nombre}</Link> : e.nombre ?? e.email}<div className="small muted">{e.email}</div></td>
                <td>{e.empresa}</td>
                <td className={e.motivo || e.estado === 'error' ? 'muted' : ''} title={e.error ?? undefined}>{comoEsta(e)}</td>
                {!editar && <td className="small muted">{horaAr(e.enviado_at)}</td>}
                {editar && <td className="numcell">{e.contact_id && <BotonIcono icono="x" chico titulo={`Sacar a ${e.nombre ?? e.email}`} onClick={() => sacar([e.contact_id!])} />}</td>}
              </tr>
            ))}
            {!filas.length && <tr><td colSpan={4} className="vacio-tabla">{q.trim() ? `Ningún contacto con «${q.trim()}».` : 'Todavía no hay contactos.'}</td></tr>}
          </tbody>
        </table>
      </div>}
      {res.data && <BarraPie onRecargar={() => { res.reload(); recargar(); }} total={totalTexto(visibles.length, todos.length, 'contacto', 'contactos')} />}
    </section>
  );
}

const tiempo = (s: number) => (s < 60 ? `${s} s` : `${n(Math.round(s / 60))} min`);
const queMiro = (e: Envio) => (e.catalogo ? `${n(e.catalogo.paginas)}${e.catalogo.de ? ` de ${n(e.catalogo.de)}` : ''} ${(e.catalogo.de ?? e.catalogo.paginas) === 1 ? 'página' : 'páginas'}, ${tiempo(e.catalogo.segundos)}` : '');
const queAbrio = (e: Envio) => (e.aperturas ? `${n(e.aperturas)} ${e.aperturas === 1 ? 'vez' : 'veces'}` : e.miro_at || e.respondio_at ? 'Sí' : '');
const quePaso = (e: Envio) => (e.baja_at ? 'Pidió la baja' : e.rebote_at ? 'Rebotó' : e.respondio_at ? 'Respondió' : e.automatica_at ? 'Respuesta automática' : e.estado === 'enviado' ? 'Sin respuesta' : comoEsta(e));
const SEGUIMIENTO: Record<string, string> = { pendiente: 'Para mandar', sin_confirmar: 'Sin confirmar', enviado: 'Mandado', cerrado: 'Cerrado' };
const seguir = (e: Envio) => (e.seguimiento ? SEGUIMIENTO[e.seguimiento.estado] ?? '' : '');
const TABS = { interesados: 'Interesados', todos: 'Todos', perdidos: 'Rebotes y bajas' } as const;
const EN_TAB: Record<keyof typeof TABS, (e: Envio) => boolean> = { interesados: (e) => !!(e.respondio_at || e.miro_at), todos: () => true, perdidos: (e) => !!(e.rebote_at || e.baja_at) };

// Cuando ya empezó a salir: qué hizo cada uno. Arriba, quienes respondieron o más miraron el catálogo.
function Resultados({ s, tick, recargar }: { s: Secuencia; tick: number; recargar: () => void }) {
  const res = useAsync(() => todosLosEnvios(s.id), [s.id, s.version, s.numeros.enviados, tick]);
  const [tab, setTab] = useState<keyof typeof TABS>('interesados');
  const [q, setQ] = useState('');
  const todos = [...(res.data ?? [])].sort((a, b) => Number(!!b.respondio_at) - Number(!!a.respondio_at) || (b.catalogo?.segundos ?? -1) - (a.catalogo?.segundos ?? -1) || b.aperturas - a.aperturas);
  const deTab = todos.filter(EN_TAB[tab]);
  const visibles = filtrarPorTexto(deTab, q, (e) => [e.nombre, e.empresa, e.email, quePaso(e), seguir(e)]);
  const { filas, orden, setOrden } = useOrden(visibles, {
    contacto: (e) => e.nombre || e.email, abrio: (e) => e.aperturas || (queAbrio(e) ? 0.5 : null), catalogo: (e) => e.catalogo?.segundos ?? null, estado: quePaso, cuando: (e) => e.enviado_at, seguimiento: (e) => seguir(e) || null,
  }, null, 'secuencia-resultados');
  const conCatalogo = !!s.resultados?.con_catalogo;
  const vacio = { interesados: 'Todavía nadie respondió ni miró el catálogo.', todos: 'Todavía no hay contactos.', perdidos: 'Ninguno rebotó ni pidió la baja.' }[tab];
  return (
    <section style={{ marginBottom: 20 }} aria-label="Contactos de la secuencia">
      <div className="toolbar">
        <div className="seg" role="group" aria-label="Cuáles ver">
          {(Object.keys(TABS) as (keyof typeof TABS)[]).map((k) => <button key={k} type="button" className={tab === k ? 'on' : ''} aria-pressed={tab === k} onClick={() => setTab(k)}>{TABS[k]}{res.data ? ` ${n(todos.filter(EN_TAB[k]).length)}` : ''}</button>)}
        </div>
        <div className="search"><Icon name="search" /><input className="input" placeholder="Buscar contacto, empresa o estado…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar contactos de la secuencia" /></div>
      </div>
      {res.error && <div className="panel panel-body muted" role="alert">{res.error}</div>}
      {!res.data && !res.error && <Cargando chico />}
      {res.data && <div className="table-wrap tabla-alta">
        <table className="grid">
          <thead><tr>
            <ThCol col="contacto" orden={orden} onOrden={setOrden}>Contacto</ThCol>
            <ThCol col="estado" orden={orden} onOrden={setOrden}>Estado</ThCol>
            {conCatalogo && <ThCol col="catalogo" orden={orden} onOrden={setOrden} titulo="Ordenar por tiempo mirando el catálogo">Catálogo</ThCol>}
            <ThCol col="abrio" orden={orden} onOrden={setOrden} titulo={ESTIMADO}>Abrió</ThCol>
            <ThCol col="cuando" orden={orden} onOrden={setOrden}>Salió</ThCol>
            <ThCol col="seguimiento" orden={orden} onOrden={setOrden} titulo="La tarea para escribirle a quien se interesó y no contestó">Seguimiento</ThCol>
            <th aria-label="Respuesta" />
          </tr></thead>
          <tbody>
            {filas.map((e) => (
              <tr key={e.id}>
                <td>{e.contact_id && e.nombre ? <Link to={recordUrl('contact', e.contact_id)}>{e.nombre}</Link> : e.nombre ?? e.email}<div className="small muted">{e.empresa || e.email}</div></td>
                <td title={e.error ?? undefined}>{e.respondio_at && !e.baja_at ? <span className="estado-cliente ec-activo">Respondió</span> : <span className={e.estado === 'enviado' ? '' : 'muted'}>{quePaso(e)}</span>}</td>
                {conCatalogo && <td>{queMiro(e)}</td>}
                <td>{queAbrio(e)}</td>
                <td className="small muted">{horaAr(e.enviado_at)}</td>
                <td>{e.seguimiento && <Link to={`/tasks?tarea=${e.seguimiento.tarea}`}>{seguir(e)}</Link>}</td>
                <td className="numcell">{e.respuesta_url && <a className="btn sm" href={e.respuesta_url} target="_blank" rel="noreferrer">Ver respuesta</a>}</td>
              </tr>
            ))}
            {!filas.length && <tr><td colSpan={7} className="vacio-tabla">{q.trim() ? `Ningún contacto con «${q.trim()}».` : vacio}</td></tr>}
          </tbody>
        </table>
      </div>}
      {res.data && <BarraPie onRecargar={() => { res.reload(); recargar(); }} total={totalTexto(visibles.length, deTab.length, 'contacto', 'contactos')} />}
    </section>
  );
}

type Vista = { id: number; name: string; config: Parameters<typeof gruposDeVista>[0] & { q?: string } };
function AgregarContactos({ s, onClose, sumar }: { s: Secuencia; onClose: () => void; sumar: (body: Record<string, unknown>) => Promise<boolean> }) {
  const { meta } = useMeta();
  const [modo, setModo] = useState<'mios' | 'vista' | 'otra' | 'uno'>('mios');
  const [vista, setVista] = useState('');
  const [otra, setOtra] = useState('');
  const [sumando, setSumando] = useState(false);
  const vistas = useAsync(() => http<Vista[]>('GET', '/views/contact'), []);
  const otras = useAsync(() => http<{ secuencias: Fila[] }>('GET', '/secuencias'), []);
  const mios: Filter[][] = [[{ prop: 'owner_id', op: 'eq', value: String(meta.me.id) }]];
  const cuantos = useAsync(() => http<{ ids: number[] }>('GET', `/records/contact/ids?groups=${encodeURIComponent(JSON.stringify(mios))}`).then((r) => r.ids.length), []);
  const v = vistas.data?.find((x) => String(x.id) === vista);
  const body = modo === 'mios' ? { filtro: { groups: mios } } : modo === 'otra' ? otra && { de_secuencia: Number(otra) } : v && { filtro: { q: v.config.q || undefined, groups: gruposDeVista(v.config, 'contact') } };
  const ir = async (b: Record<string, unknown>, cerrar: boolean) => { setSumando(true); const ok = await sumar(b); setSumando(false); if (ok && cerrar) onClose(); };
  const opcion = (k: typeof modo, texto: string) => <label className="row" style={{ gap: 8 }}><input type="radio" name="sec-de-donde" checked={modo === k} onChange={() => setModo(k)} />{texto}</label>;
  return (
    <Modal title="Agregar contactos" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>{modo === 'uno' ? 'Listo' : 'Cancelar'}</button>
      {modo !== 'uno' && <button className="btn primary" disabled={sumando || !body} aria-busy={sumando} onClick={() => body && ir(body, true)}>{sumando ? 'Sumando…' : 'Agregar'}</button>}
    </>}>
      <div className="stack" style={{ gap: 12 }}>
        {opcion('mios', `Todos mis contactos${cuantos.data != null ? ` (${n(cuantos.data)})` : ''}`)}
        {opcion('vista', 'Los de una vista de Contactos')}
        {modo === 'vista' && <Select className="input" value={vista} onChange={(e) => setVista(e.target.value)} aria-label="Vista de Contactos">
          <option value="">{vistas.data && !vistas.data.length ? 'No tenés vistas guardadas' : 'Elegí la vista'}</option>
          {(vistas.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </Select>}
        {opcion('otra', 'Los mismos de otra secuencia')}
        {modo === 'otra' && <Select className="input" value={otra} onChange={(e) => setOtra(e.target.value)} aria-label="Otra secuencia">
          <option value="">Elegí la secuencia</option>
          {(otras.data?.secuencias ?? []).filter((x) => x.id !== s.id && x.contactos).map((x) => <option key={x.id} value={x.id}>{x.nombre} ({n(x.contactos)})</option>)}
        </Select>}
        {opcion('uno', 'De a uno')}
        {modo === 'uno' && <RecordPicker type="contact" onPick={(r) => { if (!sumando) ir({ contact_ids: [r.id] }, false); }} />}
        <p className="small muted" style={{ margin: 0 }}>También podés marcarlos en <Link to={`/${OBJECTS.contact.path}`}>Contactos</Link> y tocar «Sumar a una secuencia». Entran los que podés editar y tienen mail.</p>
      </div>
    </Modal>
  );
}

// ---------- Revisar y programar ----------

const minutos = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3));
// Cuánto tarda, con el ritmo, el horario y el tope por día.
export function cuantoTarda(salen: number, c: Pick<Config, 'por_corrida' | 'por_dia' | 'desde' | 'hasta'>) {
  const min = Math.ceil(salen / c.por_corrida) * 5;
  const porDia = Math.max(1, Math.min(c.por_dia, Math.floor((minutos(c.hasta) - minutos(c.desde)) / 5) * c.por_corrida));
  if (salen > porDia) return `unos ${n(Math.ceil(salen / porDia))} días hábiles`;
  if (min < 60) return `unos ${min} minutos`;
  const h = Math.floor(min / 60), m = min % 60;
  return `${h === 1 ? 'una hora' : `${h} horas`}${m ? ` y ${m} minutos` : ''}`;
}

function Programar({ s, cfg, onClose, onListo }: { s: Secuencia; cfg?: Config; onClose: () => void; onListo: () => void }) {
  const toast = useToast();
  const res = useAsync(() => http<Previa>('GET', `/secuencias/${s.id}/vista-previa`), [s.id]);
  const manana = new Date(Date.now() + 86_400_000).toLocaleDateString('en-CA', { timeZone: ZONA });
  const [despues, setDespues] = useState(false);
  const [fecha, setFecha] = useState(manana);
  const [hora, setHora] = useState('10:00');
  const [mandando, setMandando] = useState(false);
  const p = res.data;
  const cerrado = !cfg ? '' : !cfg.activo ? 'Los envíos están apagados: los prende un administrador.' : !cfg.habilitada ? 'Todavía no estás en la lista de quienes mandan: ' + (cfg.puede_cambiar ? 'agregate en Configurar envíos.' : 'te habilita un administrador.') : '';
  const falta = [...(p?.falta ?? []), ...(p && !p.salen ? ['A quién: no le saldría a nadie.'] : [])];
  const ir = async () => {
    setMandando(true);
    try {
      const r = await http<{ aviso: string }>('POST', `/secuencias/${s.id}/programar`, { version: p!.version, ...(despues ? { cuando: `${fecha} ${hora}` } : {}) });
      toast(despues ? `Programada para el ${horaAr(new Date(`${fecha}T${hora}:00-03:00`).toISOString())}` : r.aviso); onListo();
    } catch (e) { toast((e as Error).message, true); setMandando(false); }
  };
  return (
    <Modal wide title="Revisar y programar" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancelar</button>
      <button className="btn primary" disabled={!p || !cfg || mandando || !!cerrado || !!falta.length || (despues && (!fecha || !hora))} aria-busy={mandando} onClick={ir}>
        {mandando ? 'Programando…' : `${despues ? 'Programar para' : 'Mandar a'} ${p ? personas(p.salen) : '…'}`}</button>
    </>}>
      {res.error && <div role="alert">{res.error}</div>}
      {!p && !res.error && <Cargando chico />}
      {p && <div className="stack" style={{ gap: 16 }}>
        {(falta.length > 0 || cerrado) && <div role="alert"><b>{falta.length ? 'Antes de mandarla falta:' : cerrado}</b>
          {falta.length > 0 && <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{falta.map((x) => <li key={x}>{x}</li>)}</ul>}</div>}
        <div>Sale a <b>{personas(p.salen)}</b> desde tu casilla.
          {p.no_salen.length > 0 && <span className="small muted"> No les sale a {n(p.no_salen.reduce((a, m) => a + m.n, 0))}: {p.no_salen.map((m) => `${m.texto.replace(/^./, (l) => l.toLowerCase())} (${n(m.n)})`).join(', ')}.</span>}</div>
        <div className="row wrap" style={{ gap: 16, alignItems: 'center' }} role="radiogroup" aria-label="Cuándo empieza">
          <label className="row" style={{ gap: 8 }}><input type="radio" name="sec-cuando" checked={!despues} onChange={() => setDespues(false)} />Empezar ahora</label>
          <label className="row" style={{ gap: 8 }}><input type="radio" name="sec-cuando" checked={despues} onChange={() => setDespues(true)} />Elegir día y hora</label>
          {despues && <><input className="input" style={{ width: 'auto' }} type="date" aria-label="Día" value={fecha} onChange={(e) => setFecha(e.target.value)} />
            <input className="input" style={{ width: 'auto' }} type="time" aria-label="Hora de Argentina" value={hora} onChange={(e) => setHora(e.target.value)} /></>}
        </div>
        {cfg && p.salen > 0 && <p className="small muted" style={{ margin: 0 }}>Tarda {cuantoTarda(p.salen, cfg)}. Sale en días hábiles de {cfg.desde} a {cfg.hasta}; si queda fuera de horario, espera al próximo. La podés pausar cuando quieras.</p>}
        <MailArmado p={p} />
      </div>}
    </Modal>
  );
}

function Copiar({ s, onClose }: { s: Secuencia; onClose: () => void }) {
  const nav = useNavigate();
  const toast = useToast();
  const [nombre, setNombre] = useState(`${s.nombre} (copia)`);
  const [con, setCon] = useState(true);
  const [copiando, setCopiando] = useState(false);
  const ir = async () => {
    setCopiando(true);
    try { nav(`/secuencias/${(await http<{ id: number }>('POST', `/secuencias/${s.id}/copiar`, { nombre, con_contactos: con })).id}`); toast('Copiada: la nueva está en borrador'); onClose(); }
    catch (e) { toast((e as Error).message, true); setCopiando(false); }
  };
  return (
    <Modal title="Copiar para otra secuencia" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancelar</button>
      <button className="btn primary" disabled={copiando || !nombre.trim()} aria-busy={copiando} onClick={ir}>{copiando ? 'Copiando…' : 'Copiar'}</button>
    </>}>
      <label className="field">Nombre de la nueva<input className="input" autoFocus maxLength={120} value={nombre} onChange={(e) => setNombre(e.target.value)} /></label>
      <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={con} onChange={(e) => setCon(e.target.checked)} />Con los mismos contactos</label>
      {!s.es_mia && <p className="small muted" style={{ margin: 0 }}>Sale de tu casilla y entran solo los contactos que podés editar.</p>}
    </Modal>
  );
}
