import { EMPRESA, NOMBRE_INTERNOS } from '../../../src/empresa';
import { useEffect, useRef, useState } from 'react';
import { useSalidaMarketing } from './useSalidaMarketing';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { http, Icon, fmtDate, Cargando, useMeta, useToast, useAsync, recordUrl, tienePerfil, type User } from '../lib';
import { ErosAlCrear } from '../ErosAlCrear';
import { filaClic } from '../botones';
import { Modal, RecordPicker } from '../components';
import { Select } from '../Select';
import { MOTIVOS } from './Segmentos';
import { ThCol, useOrden, filtrarPorTexto, totalTexto } from '../tablas';
import { BarraPie } from '../vistas';
import { MetricasCampana } from './CampanaMetricas';

// Email marketing, parte 5 (src/worker/campanas.ts, docs/EMAIL-MARKETING.md): campañas. Se arman con una plantilla, un
// segmento o lista y un tema; las aprueba otra persona (o la misma, si tiene «Aprueba sus propias campañas») y se programan en hora de Argentina. Hasta que se prende el envío real
// (parte 6, pestaña Envío) corren en modo prueba: se ve a quién le habría llegado y a quién se salteó y por qué, sin mandar nada.

type Estado = 'borrador' | 'en_revision' | 'aprobada' | 'programada' | 'enviando' | 'enviada' | 'pausada' | 'cancelada';
const ESTADO: Record<Estado, { texto: string; clase: string }> = {
  borrador: { texto: 'Borrador', clase: 'ec-dormido' },
  en_revision: { texto: 'En revisión', clase: 'ec-en-riesgo' },
  aprobada: { texto: 'Aprobada', clase: 'ec-activo' },
  programada: { texto: 'Programada', clase: 'ec-activo' },
  enviando: { texto: 'Mandándose', clase: 'ec-activo' },
  enviada: { texto: 'Enviada', clase: 'ec-activo' },
  pausada: { texto: 'Pausada', clase: 'ec-en-riesgo' },
  cancelada: { texto: 'Cancelada', clase: 'ec-perdido' },
};
const MOTIVO: Record<string, string> = { ...Object.fromEntries(MOTIVOS.map(([k, l]) => [k, l])), tope: 'Ya recibió el tope de la semana' };
const ACCION: Record<string, string> = {
  creada: 'La creó', cambiada: 'La cambió', volvio_a_revision: 'Volvió a revisión', pidio_revision: 'Pidió revisión', aprobada: 'La aprobó',
  devuelta: 'La devolvió', programada: 'La programó', desprogramada: 'La desprogramó', arranco: 'Arrancó el envío', terminada: 'Terminó',
  pausada: 'La pausó', reanudada: 'La reanudó', cancelada: 'La canceló', borrada: 'La borró', prueba: 'Mandó una prueba', error: 'Error',
  frenada: 'Se pausó sola', en_espera: 'Esperando', atrasada: 'No arrancó a horario',
};
const n = (x: number) => (x ?? 0).toLocaleString('es-AR');
const ZONA = 'America/Argentina/Buenos_Aires';
const horaAr = (iso: string | null) => (iso ? new Date(iso).toLocaleString('es-AR', { timeZone: ZONA, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : '');

export function EstadoCampana({ estado }: { estado: Estado }) {
  const e = ESTADO[estado] ?? ESTADO.borrador;
  return <span className={`estado-cliente ${e.clase}`}>{e.texto}</span>;
}

interface Fila {
  id: number; nombre: string; asunto: string; estado: Estado; modo: string; tema: string | null; programada_para: string | null; terminada_at: string | null;
  updated_at: string; plantilla: string | null; segmento: string | null; creo: string | null; llegaron: number; salteados: number; pendientes: number;
}

// ---------- La lista (pestaña Campañas) ----------

export function CampanasPanel() {
  const { meta } = useMeta();
  const nav = useNavigate();
  const res = useAsync(() => http<{ campanas: Fila[]; tope: number; temas: Array<{ clave: string; nombre: string }>; envio_real: boolean; aprueban_propias?: Array<{ id: number; name: string }> }>('GET', '/marketing/campanas'), []);
  const [nueva, setNueva] = useState(false);
  const [tope, setTope] = useState(false);
  const [propias, setPropias] = useState(false);
  const puede = meta.me.role !== 'viewer';
  const cs = res.data?.campanas ?? [];
  const tema = (k: string | null) => res.data?.temas.find((t) => t.clave === k)?.nombre ?? '';
  const [q, setQ] = useState('');
  const visibles = filtrarPorTexto(cs, q, (c) => [c.nombre, c.asunto, c.segmento, tema(c.tema), ESTADO[c.estado]?.texto]);
  const ORDEN_ESTADO = Object.keys(ESTADO);
  const mandada = (c: Fila) => ['enviando', 'enviada', 'pausada', 'cancelada'].includes(c.estado);
  const { filas, orden, setOrden } = useOrden(visibles, {
    nombre: (c) => c.nombre,
    estado: (c) => ORDEN_ESTADO.indexOf(c.estado),
    quien: (c) => c.segmento,
    cuando: (c) => c.terminada_at ?? c.programada_para ?? c.updated_at,
    llegaron: (c) => (mandada(c) ? c.llegaron : null),
    salteados: (c) => (mandada(c) ? c.salteados : null),
  }, null, 'campanas');
  return (
    <>
      <p className="muted small" style={{ maxWidth: 760 }}>
        Un mail a un segmento o lista, de un tema. La aprueba otra persona antes de programarla (salvo quien aprueba sus propias campañas), y si se cambia algo después vuelve a revisión.
        {res.data?.envio_real
          ? <b> El envío real está prendido: las que se programen salen de verdad por Amazon SES.</b>
          : <><b> Por ahora corren en modo prueba:</b> se ve a quién le habría llegado y a quién se salteó y por qué, pero no sale ningún mail hasta que un administrador prenda el envío real (pestaña Envío).</>}
      </p>
      <div className="row wrap" style={{ gap: 8, margin: '12px 0' }}>
        <span className="small muted">Tope: {res.data?.tope ?? '…'} mails de marketing por contacto en 7 días</span>
        {meta.me.role === 'admin' && <button className="btn sm ghost" onClick={() => setTope(true)}>Cambiar</button>}
        <span className="small muted" title="Pueden aprobar las campañas que armaron, cambiaron o mandaron a revisión, sin que las apruebe otra persona. Los controles corren igual.">
          · Aprueban sus propias campañas: {res.data ? (res.data.aprueban_propias?.length ? res.data.aprueban_propias.map((u) => u.name).join(', ') : 'nadie') : '…'}</span>
        {meta.me.role === 'admin' && !meta.real_user && <button className="btn sm ghost" onClick={() => setPropias(true)}>Cambiar</button>}
        <span className="grow" />
        {puede && <button className="btn primary" onClick={() => setNueva(true)}><Icon name="plus" size={16} />Nueva campaña</button>}
      </div>
      {res.error && <div className="panel panel-body muted">{res.error}</div>}
      {!res.data && !res.error && <Cargando />}
      {res.data && !cs.length && <div className="panel"><div className="panel-body muted">Todavía no hay campañas.</div></div>}
      {cs.length > 0 && <div className="toolbar"><div className="search"><Icon name="search" /><input className="input" placeholder="Buscar campaña, asunto o segmento…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar campañas" /></div></div>}
      {cs.length > 0 && !filas.length && <div className="empty plain" style={{ marginTop: 12 }}>Ninguna campaña con «{q.trim()}».</div>}
      {filas.length > 0 && (
        <div className="table-wrap tabla-alta" style={{ marginTop: 12 }}>
          <table className="grid">
            <thead><tr>
              <ThCol col="nombre" orden={orden} onOrden={setOrden}>Campaña</ThCol>
              <ThCol col="estado" orden={orden} onOrden={setOrden} titulo="Ordenar por estado, en el orden del circuito">Estado</ThCol>
              <ThCol col="quien" orden={orden} onOrden={setOrden}>A quién</ThCol>
              <ThCol col="cuando" orden={orden} onOrden={setOrden}>Cuándo</ThCol>
              <ThCol col="llegaron" orden={orden} onOrden={setOrden} num>Llegaron</ThCol>
              <ThCol col="salteados" orden={orden} onOrden={setOrden} num>Salteados</ThCol>
            </tr></thead>
            <tbody>
              {filas.map((c) => (
                <tr key={c.id} className="fila-clic" {...filaClic(() => nav(`/marketing/campanas/${c.id}`))}>
                  <td><Link to={`/marketing/campanas/${c.id}`} className="fila-enlace" tabIndex={-1} onClick={(e) => e.stopPropagation()}><b>{c.nombre}</b></Link><div className="small muted">{c.asunto}</div></td>
                  <td><EstadoCampana estado={c.estado} />{c.modo === 'prueba' && ['enviando', 'enviada', 'pausada'].includes(c.estado) && <div className="small muted">simulada</div>}</td>
                  <td className="small">{c.segmento ?? <span className="muted">Sin segmento</span>}{c.tema && <div className="muted">{tema(c.tema)}</div>}</td>
                  <td className="small muted">{c.terminada_at ? horaAr(c.terminada_at) : c.programada_para ? horaAr(c.programada_para) : `Cambiada ${fmtDate(c.updated_at)}`}</td>
                  <td className="numcell">{['enviando', 'enviada', 'pausada', 'cancelada'].includes(c.estado) && (c.llegaron || c.pendientes || c.salteados || c.estado !== 'cancelada') ? n(c.llegaron) : ''}</td>
                  <td className="numcell">{['enviando', 'enviada', 'pausada', 'cancelada'].includes(c.estado) && (c.llegaron || c.salteados) ? n(c.salteados) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {res.data && <BarraPie onRecargar={res.reload} total={totalTexto(visibles.length, cs.length, 'campaña', 'campañas')} />}
      {nueva && <NuevaCampana onClose={() => setNueva(false)} />}
      {tope && <CambiarTope actual={res.data?.tope ?? 2} onClose={() => setTope(false)} onListo={() => { setTope(false); res.reload(); }} />}
      {propias && <ApruebanPropias onClose={() => { setPropias(false); res.reload(); }} />}
    </>
  );
}

function NuevaCampana({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const toast = useToast();
  const pls = useAsync(() => http<{ plantillas: Array<{ id: number; nombre: string; asunto: string }> }>('GET', '/marketing/plantillas'), []);
  const [nombre, setNombre] = useState('');
  const [plantilla, setPlantilla] = useState('');
  const [guardando, setGuardando] = useState(false);
  const crear = async () => {
    setGuardando(true);
    try {
      const r = await http<{ id: number }>('POST', '/marketing/campanas', { nombre, plantilla_id: Number(plantilla) });
      nav(`/marketing/campanas/${r.id}`, { state: { altaId: r.id } });
    } catch (e) { toast((e as Error).message, true); setGuardando(false); }
  };
  const lista = pls.data?.plantillas ?? [];
  return (
    <Modal title="Nueva campaña" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancelar</button>
      <button className="btn primary" disabled={guardando || !nombre.trim() || !plantilla} onClick={crear}>{guardando ? 'Creando…' : 'Crear'}</button>
    </>}>
      <div className="stack" style={{ gap: 12 }}>
        <label className="field">Nombre<input className="input" autoFocus value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Ej.: Catálogo de fin de año" /></label>
        <label className="field">Plantilla
          <Select className="input" value={plantilla} onChange={(e) => setPlantilla(e.target.value)}>
            <option value="">Elegí una plantilla</option>
            {lista.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
          </Select>
        </label>
        {pls.data && !lista.length && <p className="small muted" style={{ margin: 0 }}>Primero armá una plantilla en la pestaña Plantillas.</p>}
        <p className="small muted" style={{ margin: 0 }}>La campaña se lleva una copia del mail: si después cambiás la plantilla, la campaña no cambia hasta que la traigas de nuevo.</p>
      </div>
    </Modal>
  );
}

function CambiarTope({ actual, onClose, onListo }: { actual: number; onClose: () => void; onListo: () => void }) {
  const toast = useToast();
  const [v, setV] = useState(String(actual));
  const guardar = async () => {
    try { await http('PUT', '/marketing/campanas/tope', { por_semana: Number(v) }); toast('Tope guardado'); onListo(); } catch (e) { toast((e as Error).message, true); }
  };
  return (
    <Modal title="Tope de mails por semana" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" onClick={guardar}>Guardar</button></>}>
      <label className="field">Máximo de mails de marketing por contacto en los últimos 7 días
        <input className="input" type="number" min={1} max={7} value={v} onChange={(e) => setV(e.target.value)} />
      </label>
      <p className="small muted">Una campaña saltea a quien ya llegó al tope, y queda contado con ese motivo. Mandar de más es lo que más hace que marquen spam.</p>
    </Modal>
  );
}

// «Aprueba sus propias campañas» (pedido de Rodrigo del 17/12/2026, para el gerente de marketing): un administrador lo da o
// lo saca a quienes aprueban campañas (Marketing y administradores). Se guarda en el usuario (PATCH /users/:id), como las
// demás marcas de Configuración → Usuarios. Desde Claude: marketing_aprueba_propias.
function ApruebanPropias({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const users = useAsync(() => http<Array<User & { active: number; aprueba_propias_campanas?: number }>>('GET', '/users'), []);
  const lista = (users.data ?? []).filter((u) => u.active && u.role !== 'viewer' && (u.role === 'admin' || tienePerfil(u, 'marketing')));
  const cambiar = async (id: number, si: boolean) => {
    try { await http('PATCH', `/users/${id}`, { aprueba_propias_campanas: si }); users.reload(); toast(si ? 'Ahora aprueba sus propias campañas' : 'Sus campañas las aprueba otra persona'); }
    catch (e) { toast((e as Error).message, true); }
  };
  return (
    <Modal title="Quiénes aprueban sus propias campañas" onClose={onClose} footer={<button className="btn primary" onClick={onClose}>Listo</button>}>
      <p className="small muted" style={{ marginTop: 0 }}>Sin la marca, una campaña la aprueba otra persona: no quien la armó, la cambió o pidió la revisión.
        Con la marca, la puede aprobar quien la armó. Los controles (supresión, revisión antispam, a quién va) corren igual, y en el historial queda quién la aprobó.</p>
      {!users.data ? <Cargando /> : (
        <div className="stack" style={{ gap: 6 }}>
          {lista.map((u) => (
            <label key={u.id} className="row" style={{ gap: 8 }}>
              <input type="checkbox" checked={!!u.aprueba_propias_campanas} onChange={(e) => cambiar(u.id, e.target.checked)} aria-label={`Aprueba sus propias campañas: ${u.name}`} />
              {u.name}<span className="small muted">{u.role === 'admin' ? 'Administrador' : 'Marketing'}</span>
            </label>
          ))}
        </div>
      )}
    </Modal>
  );
}

// ---------- Una campaña ----------

interface Campana {
  id: number; nombre: string; plantilla_id: number | null; plantilla: string | null; asunto: string; preheader: string;
  segmento_id: number | null; segmento: string | null; tema: string | null; remitente_user_id: number | null; remitente: string; utm_campaign: string;
  modo: 'prueba' | 'real'; estado: Estado; creo: string | null; pidio: string | null; aprobo: string | null; aprobada_at: string | null;
  programada_para: string | null; iniciada_at: string | null; terminada_at: string | null; updated_at: string;
  resumen: { total: number; entran: number; repetidos: number; excluidos: Record<string, number> } | null;
  envios: { pendiente: number; enviando: number; simulado: number; enviado: number; salteado: number; cancelado: number; error: number; dudoso: number;
    salteados: Record<string, number>; entregados: number; rebotes: number; quejas: number };
  envio_real: boolean;
  eventos: Array<{ accion: string; detalle: unknown; created_at: string; quien: string | null }>;
  puede: Record<'editar' | 'pedir_revision' | 'aprobar' | 'devolver' | 'programar' | 'desprogramar' | 'pausar' | 'reanudar' | 'cancelar' | 'borrar' | 'probar', boolean>;
  aprueba_otro: boolean; aprueba_propia?: boolean; tope: number;
}
const real = (c: Campana) => c.modo === 'real' || (c.envio_real && ['borrador', 'en_revision', 'aprobada'].includes(c.estado));
interface Vista {
  asunto: string; preheader: string; html: string; texto: string; kb: number; remitente: string; errores: string[]; avisos: string[];
  conteo: { total: number; entran: number; repetidos: number; excluidos: Record<string, number> } | null;
}

export function CampanaPage() {
  const { id } = useParams();
  const res = useAsync(() => http<Campana>('GET', `/marketing/campanas/${id}`), [id]);
  if (res.error) return <div className="content"><div className="panel panel-body muted">{res.error}</div></div>;
  if (!res.data) return <div className="content"><Cargando /></div>;
  return <Detalle c={res.data} recargar={res.reload} />;
}

function Detalle({ c, recargar }: { c: Campana; recargar: () => void }) {
  const { meta } = useMeta();
  const mandarPrueba = useRef<HTMLButtonElement>(null);
  const toast = useToast();
  const nav = useNavigate();
  const segs = useAsync(() => http<{ segmentos: Array<{ id: number; nombre: string; tipo: string }> }>('GET', '/marketing/segmentos'), []);
  const opciones = useAsync(() => http<{ temas: Array<{ clave: string; nombre: string }> }>('GET', '/marketing/opciones'), []);
  const [f, setF] = useState({ nombre: c.nombre, asunto: c.asunto, preheader: c.preheader, segmento_id: c.segmento_id ?? '', tema: c.tema ?? '', remitente_user_id: c.remitente_user_id ?? '' });
  useEffect(() => setF({ nombre: c.nombre, asunto: c.asunto, preheader: c.preheader, segmento_id: c.segmento_id ?? '', tema: c.tema ?? '', remitente_user_id: c.remitente_user_id ?? '' }), [c]);
  const [modal, setModal] = useState<'' | 'programar' | 'devolver' | 'prueba'>('');
  const [vtick, setVtick] = useState(0);
  const sucio = f.nombre !== c.nombre || f.asunto !== c.asunto || f.preheader !== c.preheader || String(f.segmento_id) !== String(c.segmento_id ?? '')
    || f.tema !== (c.tema ?? '') || String(f.remitente_user_id) !== String(c.remitente_user_id ?? '');
  useSalidaMarketing(sucio);
  const [procesando, setProcesando] = useState(false);
  const aprobadaOProg = ['aprobada', 'programada'].includes(c.estado);
  const hacer = async (fn: () => Promise<unknown>, ok?: string) => {
    if (procesando) return;
    setProcesando(true);
    try { await fn(); if (ok) toast(ok); recargar(); setVtick((t) => t + 1); }
    catch (e) { toast((e as Error).message, true); }
    finally { setProcesando(false); }
  };
  const guardar = (extra: Record<string, unknown> = {}) => {
    if (aprobadaOProg && !confirm('Ya está aprobada: si la cambiás vuelve a revisión y otra persona la tiene que aprobar de nuevo. ¿Seguir?')) return;
    hacer(() => http('PUT', `/marketing/campanas/${c.id}`, { ...f, version: c.updated_at, segmento_id: f.segmento_id || null, tema: f.tema || null, remitente_user_id: f.remitente_user_id || null, ...extra }), 'Campaña guardada');
  };
  const accion = (a: string, ok: string) => hacer(() => http('POST', `/marketing/campanas/${c.id}/${a}`, { version: c.updated_at }), ok);
  const p = c.puede;
  const editar = p.editar && !procesando;
  const personas = meta.users.filter((u) => u.active);
  return (
    <div className="content">
      <div className="page-head">
        <div><Link to="/marketing?t=campanas" className="small muted">← Campañas</Link>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: 10 }}>{c.nombre} <EstadoCampana estado={c.estado} /></h1>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          {p.borrar && <button className="btn ghost danger" onClick={() => confirm(`¿Borrar la campaña «${c.nombre}»?`) && hacer(async () => { await http('DELETE', `/marketing/campanas/${c.id}`); nav('/marketing?t=campanas'); }, 'Campaña borrada')}><Icon name="trash" size={14} />Borrar</button>}
          {meta.me.role !== 'viewer' && <button className="btn" onClick={() => hacer(async () => {
            const r = await http<{ id: number }>('POST', `/marketing/campanas/${c.id}/duplicar`);
            nav(`/marketing/campanas/${r.id}`, { state: { altaId: r.id } });
          }, 'Campaña duplicada')}>Duplicar</button>}
          {meta.me.role !== 'viewer' && <button className="btn" onClick={() => hacer(() => http('POST', `/marketing/campanas/${c.id}/como-plantilla`, {}), 'Guardada como plantilla nueva')}>Guardar como plantilla</button>}
          {p.probar && <>
            <button ref={mandarPrueba} disabled={sucio || procesando} className="btn" onClick={() => setModal('prueba')}>Mandar prueba</button>
            <ErosAlCrear id={c.id} blanco={mandarPrueba} />
          </>}
        </div>
      </div>

      {real(c) && c.modo === 'prueba' && <div className="panel panel-body small mk-avisos" style={{ marginBottom: 12 }}>
        <b>El envío real está prendido.</b> Cuando la programes, sale de verdad por Amazon SES, a la tasa y con el tope por día de Email marketing → Envío.
      </div>}
      {!real(c) && c.modo === 'prueba' && <div className="panel panel-body small mk-avisos" style={{ marginBottom: 12 }}>
        <b>Modo prueba.</b> Al llegar la hora se arma la lista y se controla cada mail como si saliera, pero no se manda ninguno: queda «simulado».
        Para mandar de verdad, un administrador prende el envío real en Email marketing → Envío.
      </div>}

      <Pasos c={c} accion={accion} abrir={setModal} pendiente={sucio || procesando} />
      {sucio && <div className="row wrap small" role="status" style={{ marginTop: 10, gap: 10 }}>
        Guardá los cambios antes de probar, revisar o programar. La vista previa muestra la versión guardada.
        <button className="btn sm" disabled={procesando} onClick={recargar}>Descartar cambios</button>
      </div>}

      {c.modo === 'real' && ['enviando', 'enviada', 'pausada', 'cancelada'].includes(c.estado) && <MetricasCampana id={c.id} nombre={c.nombre} iniciada={c.iniciada_at ?? null} />}
      <div className="mk-editor" style={{ marginTop: 16 }}>
        <div className="stack" style={{ gap: 12 }}>
          <div className="panel"><div className="panel-head"><h3>Qué y a quién</h3></div>
            <div className="panel-body stack" style={{ gap: 10 }}>
              <label className="field">Nombre<input className="input" disabled={!editar} value={f.nombre} onChange={(e) => setF({ ...f, nombre: e.target.value })} /></label>
              <label className="field">Segmento o lista
                <Select className="input" disabled={!editar} value={String(f.segmento_id)} onChange={(e) => setF({ ...f, segmento_id: e.target.value })}>
                  <option value="">Elegí a quién va</option>
                  {(segs.data?.segmentos ?? []).map((s) => <option key={s.id} value={s.id}>{s.nombre}{s.tipo === 'fijo' ? ' (lista)' : ''}</option>)}
                </Select>
              </label>
              <label className="field">Tema (solo les llega a los que lo aceptaron)
                <Select className="input" disabled={!editar} value={f.tema} onChange={(e) => setF({ ...f, tema: e.target.value })}>
                  <option value="">Elegí el tema</option>
                  {(opciones.data?.temas ?? []).map((t) => <option key={t.clave} value={t.clave}>{t.nombre}</option>)}
                </Select>
              </label>
              <label className="field">Remitente (el nombre que ve en la bandeja)
                <Select className="input" disabled={!editar} value={String(f.remitente_user_id)} onChange={(e) => setF({ ...f, remitente_user_id: e.target.value })}>
                  <option value="">{EMPRESA.nombre}</option>
                  {personas.map((u) => <option key={u.id} value={u.id}>{u.name.split(/\s+/)[0]} de {EMPRESA.nombre} ({u.name})</option>)}
                </Select>
              </label>
              <label className="field">Asunto<input className="input" disabled={!editar} value={f.asunto} onChange={(e) => setF({ ...f, asunto: e.target.value })} /></label>
              <label className="field">Preheader<input className="input" disabled={!editar} value={f.preheader} onChange={(e) => setF({ ...f, preheader: e.target.value })} /></label>
              <div className="small muted">
                Contenido de la plantilla {c.plantilla_id ? <Link to={`/marketing/plantillas/${c.plantilla_id}`}>«{c.plantilla ?? 'borrada'}»</Link> : '—'}, copiado a la campaña.
                {editar && c.plantilla_id && c.plantilla && <> <button className="btn sm ghost" onClick={() => guardar({ recargar_plantilla: true })}>Traer de nuevo la plantilla</button></>}
              </div>
              <div className="small muted">Los links salen con etiquetas UTM (<code>utm_campaign={c.utm_campaign}</code>) para ver en Analytics qué visitas vinieron de este mail.</div>
              {editar && <div className="row" style={{ gap: 8 }}><span className="grow" /><button className="btn primary" disabled={!sucio || procesando} onClick={() => guardar()}>Guardar</button></div>}
            </div>
          </div>
          <Resultado c={c} />
          <Historial c={c} />
        </div>
        <VistaCampana id={c.id} tick={vtick} />
      </div>

      {modal === 'programar' && <Programar c={c} onClose={() => setModal('')} onListo={() => { setModal(''); recargar(); }} />}
      {modal === 'devolver' && <Devolver c={c} onClose={() => setModal('')} onListo={() => { setModal(''); recargar(); }} />}
      {modal === 'prueba' && <Prueba c={c} onClose={() => setModal('')} />}
    </div>
  );
}

// Los pasos: borrador → revisión → aprobada → programada → enviada, con el botón que corresponde ahora.
function Pasos({ c, accion, abrir, pendiente }: { c: Campana; pendiente: boolean; accion: (a: string, ok: string) => void; abrir: (m: 'programar' | 'devolver') => void }) {
  const p = c.puede;
  const linea = (() => {
    switch (c.estado) {
      case 'borrador': return 'Cuando esté lista, pedí que otra persona la revise.';
      case 'en_revision': return `${c.pidio ?? 'Alguien'} pidió revisión. ${c.aprueba_otro ? 'La aprueba otra persona de Marketing o un administrador (no quien la armó o la cambió).' : c.aprueba_propia ? 'Como aprobás tus propias campañas, la podés aprobar vos: revisá el mail y a quién va.' : 'Revisá el mail y a quién va.'}`;
      case 'aprobada': return `Aprobada por ${c.aprobo ?? '—'} el ${horaAr(c.aprobada_at)}. Falta elegir cuándo sale.`;
      case 'programada': return `Sale el ${horaAr(c.programada_para)} (hora de Argentina).`;
      case 'enviando': return 'Se está mandando de a lotes.';
      case 'pausada': return 'Pausada: lo que no salió queda esperando.';
      case 'enviada': return `Terminó el ${horaAr(c.terminada_at)}.`;
      default: return 'Cancelada: lo que no había salido ya no sale.';
    }
  })();
  return (
    <div className="panel panel-body row wrap" style={{ gap: 8, alignItems: 'center' }}>
      <span className="grow small">{linea}</span>
      {p.pedir_revision && <button disabled={pendiente} className="btn primary" onClick={() => accion('revision', 'Pediste la revisión')}>Pedir revisión</button>}
      {p.devolver && <button disabled={pendiente} className="btn" onClick={() => abrir('devolver')}>Devolver con comentarios</button>}
      {p.aprobar && <button disabled={pendiente} className="btn primary" onClick={() => accion('aprobar', 'Campaña aprobada')}>Aprobar</button>}
      {p.programar && <button disabled={pendiente} className="btn primary" onClick={() => abrir('programar')}>Programar</button>}
      {p.desprogramar && <button className="btn" onClick={() => accion('desprogramar', 'Desprogramada')}>Desprogramar</button>}
      {p.pausar && <button className="btn" onClick={() => accion('pausar', 'Pausada')}>Pausar</button>}
      {p.reanudar && <button className="btn primary" onClick={() => accion('reanudar', 'Reanudada')}>Reanudar</button>}
      {p.cancelar && <button className="btn ghost danger" onClick={() => confirm('¿Cancelar la campaña? Lo que no salió ya no sale.') && accion('cancelar', 'Cancelada')}>Cancelar</button>}
    </div>
  );
}

function Resultado({ c }: { c: Campana }) {
  const [ver, setVer] = useState<string | null>(null);
  const e = c.envios;
  if (!c.resumen && !e.simulado && !e.enviado && !e.salteado && !e.pendiente && !e.error) return null;
  const llegaron = e.simulado + e.enviado;
  const chip = (k: string, texto: string) => <button className={`chip${ver === k ? ' on' : ''}`} onClick={() => setVer(ver === k ? null : k)}>{texto}</button>;
  return (
    <div className="panel"><div className="panel-head"><h3>{c.modo === 'prueba' ? 'Resultado de la simulación' : 'Resultado'}</h3></div>
      <div className="panel-body stack small" style={{ gap: 6 }}>
        <div>{c.modo === 'prueba' ? 'Le habría llegado a' : 'Salió a'} <b>{n(llegaron)}</b>{e.pendiente + e.enviando ? ` · faltan ${n(e.pendiente + e.enviando)}` : ''}{e.cancelado ? ` · ${n(e.cancelado)} no salieron por la cancelación` : ''}</div>
        {c.modo === 'real' && e.enviado > 0 && <div>Entregados {n(e.entregados)} · rebotes duros {n(e.rebotes)} · marcaron spam {n(e.quejas)}
          <span className="muted"> (los rebotes y las quejas ya están en la supresión; aperturas y clics, arriba)</span></div>}
        {e.error > 0 && <div>SES no aceptó {n(e.error)}.</div>}
        {e.dudoso > 0 && <div>{n(e.dudoso)} quedaron sin confirmación de SES y no se reintentan para evitar duplicados.</div>}
        {e.salteado > 0 && <div>Salteados al mandar: {Object.entries(e.salteados).map(([k, v]) => `${MOTIVO[k] ?? k} ${n(v)}`).join(' · ')}</div>}
        {c.resumen && <div className="muted">Al arrancar: {n(c.resumen.total)} en el segmento, {n(c.resumen.entran)} con mail que podía recibir
          {Object.entries(c.resumen.excluidos).filter(([, v]) => v).map(([k, v]) => ` · ${MOTIVO[k] ?? k} ${n(v)}`).join('')}.</div>}
        <div className="row wrap" style={{ gap: 6 }}>
          {chip('llegaron', 'Ver a quiénes')}
          {e.entregados > 0 && chip('entregado', 'Ver entregados')}
          {e.rebotes > 0 && chip('rebote', 'Ver rebotes')}
          {e.quejas > 0 && chip('queja', 'Ver quejas')}
          {e.salteado > 0 && chip('salteado', 'Ver salteados')}
          {e.error > 0 && chip('error', 'Ver los que no aceptó')}
          {e.dudoso > 0 && chip('dudoso', 'Ver los dudosos')}
        </div>
        {ver && <ListaEnvios key={`${c.id}-${ver}`} id={c.id} estado={ver === 'llegaron' ? (c.modo === 'prueba' ? 'simulado' : 'enviado') : ver} />}
      </div>
    </div>
  );
}

function ListaEnvios({ id, estado }: { id: number; estado: string }) {
  const [paginas, setPaginas] = useState([0]);
  const despues = paginas[paginas.length - 1];
  const res = useAsync(() => http<{ siguiente: number | null; envios: Array<{ email: string; contact_id: number | null; name: string | null; motivo: string | null; error: string | null; rebote: string | null; queja_at: string | null }> }>('GET', `/marketing/campanas/${id}/envios?estado=${estado}&limite=200&despues=${despues}`), [id, estado, despues]);
  if (res.error) return <div role="alert">{res.error} <button className="btn sm" onClick={res.reload}>Reintentar</button></div>;
  if (res.loading || !res.data) return <Cargando chico />;
  const siguiente = res.data.siguiente;
  return (
    <ul style={{ margin: 0, paddingLeft: 18 }}>
      {res.data.envios.map((v) => <li key={v.email}>{v.contact_id ? <Link to={recordUrl('contact', v.contact_id)}>{v.name || v.email}</Link> : v.email} <span className="muted">{v.email}{v.motivo ? ` · ${MOTIVO[v.motivo] ?? v.motivo}` : ''}{v.error ? ` · ${v.error}` : ''}{v.rebote === 'Permanent' ? ' · rebotó' : ''}{v.queja_at ? ' · marcó spam' : ''}</span></li>)}
      {(paginas.length > 1 || siguiente) && <li className="row wrap" style={{ gap: 8 }}>
        <button className="btn sm" disabled={paginas.length === 1} onClick={() => setPaginas(paginas.slice(0, -1))}>Anterior</button>
        Página {paginas.length}
        <button className="btn sm" disabled={!siguiente} onClick={() => siguiente && setPaginas([...paginas, siguiente])}>Siguiente</button>
      </li>}
    </ul>
  );
}

function Historial({ c }: { c: Campana }) {
  const texto = (d: unknown) => (d == null ? '' : typeof d === 'string' ? d : (() => {
    const x = d as Record<string, unknown>;
    if (x.para) return `para el ${horaAr(String(x.para))}`;
    if (Array.isArray(x.emails)) return `a ${(x.emails as string[]).join(', ')}`;
    if (x.entran != null) return `${n(Number(x.entran))} ${Number(x.entran) === 1 ? 'contacto' : 'contactos'}${x.propia ? ', aprobó la suya' : ''}`;
    if (x.llegaron != null) return `${n(Number(x.llegaron))} ${c.modo === 'prueba' ? 'simulados' : 'enviados'}`;
    if (x.copia_de) return 'copia de otra campaña';
    return Object.keys(x).filter((k) => k !== 'plantilla_id').join(', ');
  })());
  return (
    <div className="panel"><div className="panel-head"><h3>Historial</h3></div>
      <div className="panel-body small">
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          {c.eventos.map((e, i) => <li key={i}><span className="muted">{horaAr(e.created_at)}</span> · {e.quien ?? 'El Hub'}: {ACCION[e.accion] ?? e.accion}{texto(e.detalle) ? ` (${texto(e.detalle)})` : ''}</li>)}
        </ul>
      </div>
    </div>
  );
}

// La vista previa de la campaña: el mail como sale (con UTM y remitente), los controles y el conteo.
function VistaCampana({ id, tick }: { id: number; tick: number }) {
  const [celu, setCelu] = useState(false);
  const [oscuro, setOscuro] = useState(false);
  const [plano, setPlano] = useState(false);
  const [contacto, setContacto] = useState<{ id: number; name: string } | null>(null);
  const [elegir, setElegir] = useState(false);
  const [v, setV] = useState<{ data?: Vista; error?: string }>({});
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    let vivo = true;
    http<Vista>('POST', `/marketing/campanas/${id}/vista-previa`, { oscuro, contact_id: contacto?.id })
      .then((data) => vivo && setV({ data }), (e) => vivo && setV({ error: (e as Error).message }));
    return () => { vivo = false; };
  }, [id, tick, oscuro, contacto]);
  const alto = () => { const d = frame.current?.contentDocument; if (d && frame.current) frame.current.style.height = `${d.documentElement.scrollHeight + 4}px`; };
  const d = v.data;
  const chip = (on: boolean, t: string, fn: () => void) => <button type="button" className={`chip${on ? ' on' : ''}`} onClick={fn}>{t}</button>;
  return (
    <div className="mk-vista stack" style={{ gap: 8 }}>
      <div className="row wrap" style={{ gap: 6 }}>
        {chip(!celu, 'Computadora', () => setCelu(false))}{chip(celu, 'Celular', () => setCelu(true))}
        <span style={{ width: 8 }} />
        {chip(!oscuro, 'Claro', () => setOscuro(false))}{chip(oscuro, 'Oscuro', () => setOscuro(true))}
        <span style={{ width: 8 }} />
        {chip(!plano, 'Diseño', () => setPlano(false))}{chip(plano, 'Texto plano', () => setPlano(true))}
      </div>
      <div className="row wrap small" style={{ gap: 6, alignItems: 'center' }}>
        {contacto ? <>Con los datos de <b>{contacto.name}</b> <button className="btn sm ghost" onClick={() => setContacto(null)}>Usar datos de ejemplo</button></>
          : elegir ? <div style={{ minWidth: 280 }}><RecordPicker type="contact" placeholder="Buscar contacto…" onPick={(r) => { setContacto({ id: r.id, name: r.name }); setElegir(false); }} /></div>
          : <><span className="muted">Con datos de ejemplo.</span><button className="btn sm ghost" onClick={() => setElegir(true)}>Ver con un contacto real</button></>}
      </div>
      {v.error && <div className="panel panel-body muted">{v.error}</div>}
      {d && <>
        {d.errores.length > 0 && <div className="panel panel-body small mk-errores"><b>Para poder avanzar:</b><ul>{d.errores.map((e) => <li key={e}>{e}</li>)}</ul></div>}
        {d.avisos.length > 0 && <div className="panel panel-body small mk-avisos"><ul>{d.avisos.map((e) => <li key={e}>{e}</li>)}</ul></div>}
        <div className="panel panel-body small" style={{ padding: '8px 12px' }}>
          <div><span className="muted">De:</span> <b>{d.remitente}</b></div>
          <div><span className="muted">Asunto:</span> <b>{d.asunto || '—'}</b></div>
          {d.preheader && <div className="muted">{d.preheader}</div>}
          <div className="muted">Pesa {d.kb.toLocaleString('es-AR')} KB</div>
          {d.conteo && <div style={{ marginTop: 4 }}>Hoy le llegaría a <b>{n(d.conteo.entran)}</b> de {n(d.conteo.total)}
            {Object.entries(d.conteo.excluidos).filter(([, x]) => x).length > 0 && <span className="muted"> (no: {Object.entries(d.conteo.excluidos).filter(([, x]) => x).map(([k, x]) => `${MOTIVO[k] ?? k} ${n(x)}`).join(' · ')})</span>}</div>}
        </div>
        {plano
          ? <pre className="panel panel-body small" style={{ whiteSpace: 'pre-wrap', margin: 0, fontFamily: 'inherit' }}>{d.texto}</pre>
          : <div className="mk-marco" style={{ width: celu ? 390 : '100%', maxWidth: '100%' }}>
              <iframe ref={frame} title="Vista previa del mail" srcDoc={d.html} onLoad={alto} sandbox="allow-same-origin" style={{ colorScheme: oscuro ? 'dark' : 'light', width: '100%', border: 0, minHeight: 400, display: 'block', borderRadius: 8 }} />
            </div>}
      </>}
      {!d && !v.error && <Cargando />}
    </div>
  );
}

// ---------- Modales ----------

// La fecha y hora van en hora de Argentina (el servidor la pasa a UTC con la zona horaria, por si vuelve el horario de verano).
function Programar({ c, onClose, onListo }: { c: Campana; onClose: () => void; onListo: () => void }) {
  const toast = useToast();
  const manana = new Date(Date.now() + 86400_000).toLocaleDateString('en-CA', { timeZone: ZONA });
  const [fecha, setFecha] = useState(manana);
  const [hora, setHora] = useState('10:00');
  const [guardando, setGuardando] = useState(false);
  // Con el envío real: a cuántos le llega hoy (el conteo de la vista previa) y la confirmación de que sale de verdad.
  const esReal = real(c);
  const [confirmo, setConfirmo] = useState(false);
  const conteo = useAsync(() => (esReal ? http<Vista>('POST', `/marketing/campanas/${c.id}/vista-previa`, {}) : Promise.resolve(null)), [c.id, esReal]);
  const listo = !esReal || (confirmo && !!conteo.data?.conteo?.entran && !conteo.data.errores.length);
  const ir = async (body: Record<string, unknown>) => {
    setGuardando(true);
    try { await http('POST', `/marketing/campanas/${c.id}/programar`, { ...body, version: c.updated_at, ...(esReal ? { confirmo_real: confirmo } : {}) }); toast('Campaña programada'); onListo(); }
    catch (e) { toast((e as Error).message, true); setGuardando(false); }
  };
  return (
    <Modal title="Programar el envío" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancelar</button>
      <button className="btn" disabled={guardando || !listo} onClick={() => confirm('¿Arrancar ahora?') && ir({ ahora: true })}>Mandar ahora</button>
      <button className="btn primary" disabled={guardando || !fecha || !hora || !listo} onClick={() => ir({ fecha: `${fecha} ${hora}` })}>Programar</button>
    </>}>
      <div className="row wrap" style={{ gap: 10 }}>
        <label className="field">Día<input className="input" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} /></label>
        <label className="field">Hora (Argentina)<input className="input" type="time" value={hora} onChange={(e) => setHora(e.target.value)} /></label>
      </div>
      {!esReal && <p className="small muted">En modo prueba no sale ningún mail: se simula.</p>}
      {esReal && <div className="panel panel-body small mk-avisos" style={{ marginTop: 12 }}>
        <b>Sale de verdad.</b> {conteo.error && <p role="alert">{conteo.error}</p>}
        {conteo.data?.errores.map((error) => <p key={error} role="alert">{error}</p>)}
        {conteo.data?.conteo ? <>Hoy le llega a <b>{n(conteo.data.conteo.entran)}</b> {conteo.data.conteo.entran === 1 ? 'contacto' : 'contactos'}. </> : null}
        Arranca a la hora elegida (con «Mandar ahora», en los próximos 5 minutos) y sale de a poco, a la tasa y con el tope por día de Email marketing → Envío.
        <label className="row" style={{ gap: 8, marginTop: 8 }}><input type="checkbox" disabled={!conteo.data?.conteo?.entran || !!conteo.data.errores.length} checked={confirmo} onChange={(e) => setConfirmo(e.target.checked)} />Confirmo que esta campaña sale de verdad</label>
      </div>}
    </Modal>
  );
}

function Devolver({ c, onClose, onListo }: { c: Campana; onClose: () => void; onListo: () => void }) {
  const toast = useToast();
  const [motivo, setMotivo] = useState('');
  const ir = async () => {
    try { await http('POST', `/marketing/campanas/${c.id}/devolver`, { motivo }); toast('Devuelta a borrador'); onListo(); } catch (e) { toast((e as Error).message, true); }
  };
  return (
    <Modal title="Devolver con comentarios" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={!motivo.trim()} onClick={ir}>Devolver</button></>}>
      <label className="field">Qué hay que cambiar<textarea className="input" rows={4} autoFocus value={motivo} onChange={(e) => setMotivo(e.target.value)} /></label>
    </Modal>
  );
}

function Prueba({ c, onClose }: { c: Campana; onClose: () => void }) {
  const { meta } = useMeta();
  const toast = useToast();
  const [emails, setEmails] = useState(meta.me.email);
  const [contacto, setContacto] = useState<{ id: number; name: string } | null>(null);
  const [mandando, setMandando] = useState(false);
  const ir = async () => {
    setMandando(true);
    try {
      const r = await http<{ enviados: string[] }>('POST', `/marketing/campanas/${c.id}/prueba`, { version: c.updated_at, emails: emails.split(/[\s,;]+/).filter(Boolean), contact_id: contacto?.id });
      toast(`Prueba mandada a ${r.enviados.join(', ')}`); onClose();
    } catch (e) { toast((e as Error).message, true); setMandando(false); }
  };
  return (
    <Modal title="Mandar una prueba" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={mandando || !emails.trim()} onClick={ir}>{mandando ? 'Mandando…' : 'Mandar'}</button></>}>
      <div className="stack" style={{ gap: 10 }}>
        <label className="field">A qué casillas (solo de {NOMBRE_INTERNOS}, hasta 10)<textarea className="input" rows={2} value={emails} onChange={(e) => setEmails(e.target.value)} /></label>
        <div className="field">Con los datos de
          {contacto ? <div className="row" style={{ gap: 6 }}><b>{contacto.name}</b><button className="btn sm ghost" onClick={() => setContacto(null)}>Cambiar</button></div>
            : <RecordPicker type="contact" placeholder="Un contacto real (si no, datos de ejemplo)" onPick={(r) => setContacto({ id: r.id, name: r.name })} />}
        </div>
        <p className="small muted" style={{ margin: 0 }}>Sale desde tu casilla (si el Hub no puede usarla, desde la dirección de los newsletters), con «[Prueba]» en el asunto. Es el mismo mail que va a salir, con los links y el pie.</p>
      </div>
    </Modal>
  );
}
