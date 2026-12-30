import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AvisoError, Cargando, Icon, fmtDate, http, qs, soloMira, useAsync, useMeta, useToast } from '../lib';
import { FiltroPeriodo, isoDia, limitesPeriodo, type Periodo } from '../Fecha';
import { Select } from '../Select';
import { LinkedinLogo } from '../LinkedinLogo';
import { Beta } from '../beta';
import { ThCol, filtrarPorTexto, totalTexto, useOrden } from '../tablas';
import { BarraPie } from '../vistas';

// LinkedIn (src/worker/inbound.ts, docs/LINKEDIN.md): en Analíticas, el permiso de cada persona para que el Hub lea lo suyo de
// Inbound Tools y la actividad por comercial (src/worker/linkedin.ts); en Configuración → Integraciones, la conexión.

interface Permiso { permite: boolean | null; desde: string | null }
interface Numeros { invitaciones: number; aceptadas: number; contactadas: number | null; respuestas: number | null; comentarios: number; reacciones: number; visitas: number }
interface Fila { id: number; nombre: string; equipo: string | null; permite: boolean | null; contesto: string | null; vinculada: boolean; conversaciones: boolean | null; numeros: Numeros | null }
const respuesta = (p: boolean | null) => (p == null ? 'Sin contestar' : p ? 'Sí' : 'No');

export function LinkedinPanel() {
  const [vez, setVez] = useState(0);
  return (
    <>
      <MiPermiso onCambio={() => setVez((v) => v + 1)} />
      <Actividad vez={vez} />
      <Sugeridas vez={vez} />
    </>
  );
}

function MiPermiso({ onCambio }: { onCambio: () => void }) {
  const { meta } = useMeta();
  const toast = useToast();
  const res = useAsync(() => http<Permiso>('GET', '/linkedin/permiso'), []);
  const [busy, setBusy] = useState(false);
  const [ver, setVer] = useState(false);
  const d = res.data;
  if (res.error) return <AvisoError mensaje="No se pudo cargar tu permiso de LinkedIn." reintentar={res.reload} />;
  if (!d) return <Cargando />;
  const elegir = async (permite: boolean) => {
    setBusy(true);
    try {
      await http('PUT', '/linkedin/permiso', { permite });
      toast(permite ? 'Listo: el Hub puede leer tu LinkedIn' : 'Listo: el Hub no lee tu LinkedIn');
      setVer(permite); res.reload(); onCambio();
    } catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
  };
  const mira = soloMira(meta);
  const abierta = d.permite == null || ver;   // ya contestó: queda en un renglón
  return (
    <div className="panel" style={{ maxWidth: 780, marginBottom: 20 }}>
      <div className="panel-head" style={{ flexWrap: 'wrap', ...(abierta ? {} : { borderBottom: 0 }) }}><h2 style={{ display: 'flex', alignItems: 'center', gap: 8, flex: '1 0 auto' }}><LinkedinLogo size={18} />Tu LinkedIn en el Hub</h2><Beta de="linkedin" />
        {d.permite != null && <span className={`tag${d.permite ? ' ok' : ''}`}>{d.permite ? 'Permitido' : 'No permitido'}</span>}
        {d.permite != null && <button className="btn sm" aria-expanded={abierta} onClick={() => setVer(!ver)}>{ver ? 'Cerrar' : 'Ver o cambiar'}</button>}</div>
      {abierta && <div className="panel-body stack">
        <p style={{ margin: 0 }}>¿Permitís que el Hub lea tu actividad y tus conversaciones de LinkedIn en Inbound Tools? Las usa para dos cosas:</p>
        <ul style={{ margin: 0, paddingLeft: 20 }}>
          <li>Tus números: invitaciones, mensajes y respuestas, desde 30 días antes de permitirlo. Los ven vos y los administradores.</li>
          <li>Un resumen del día, hecho con IA, en los contactos del Hub con los que hablaste, solo si hubo algo relevante. Lo ve quien ya ve ese contacto.</li>
        </ul>
        <p className="muted" style={{ margin: 0 }}>El texto de los mensajes no se guarda. Podés cambiarlo cuando quieras; si dejás de permitirlo, tus números se borran y no se hacen más resúmenes. Los ya escritos quedan.</p>
        {d.permite && <p style={{ margin: 0 }}>Falta un paso en Inbound Tools: en la Bandeja de entrada, tocá el engranaje que está al lado de las pestañas y activá «Permitir que los admins accedan a mis conversaciones». Mientras esté
          activado, los administradores de Inbound Tools pueden leer ahí tus conversaciones completas.</p>}
        {!mira && <div className="row wrap">
          {d.permite !== true && <button className="btn primary" disabled={busy} onClick={() => elegir(true)}>Permitir</button>}
          {d.permite !== false && <button className="btn" disabled={busy} onClick={() => elegir(false)}>{d.permite ? 'Dejar de permitir' : 'No permitir'}</button>}
        </div>}
      </div>}
    </div>
  );
}

const n = (v: number | null) => (v == null ? '—' : v.toLocaleString('es-AR'));
const pct = (a: number | null, b: number | null) => (a != null && b ? ` (${Math.round((a / b) * 100)} %)` : '');
const PERIODOS = ['semana', 'semana_pasada', 'mes', 'mes_pasado', 'ultimos90', 'anio'];

// Los administradores ven a todo el equipo comercial, con lo que contestó cada persona; una comercial, su renglón.
function Actividad({ vez }: { vez: number }) {
  const { meta } = useMeta();
  const toast = useToast();
  const admin = meta.me.role === 'admin';
  const hoy = isoDia(new Date());
  const [periodo, setPeriodo] = useState<Periodo>({ k: 'mes' });
  const p = limitesPeriodo(periodo, hoy) ?? limitesPeriodo({ k: 'mes' }, hoy)!;
  const res = useAsync(() => http<{ filas: Fila[]; actualizado: string | null }>('GET', `/linkedin/actividad${qs({ desde: p.desde, hasta: p.hasta })}`), [p.desde, p.hasta, vez]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const todas = res.data?.filas ?? [];
  const visibles = filtrarPorTexto(todas, q, (f) => [f.nombre, f.equipo, respuesta(f.permite)]);
  const { filas, orden, setOrden } = useOrden(visibles, {
    comercial: (f) => f.nombre, equipo: (f) => f.equipo, permite: (f) => respuesta(f.permite),
    invitaciones: (f) => f.numeros?.invitaciones, aceptadas: (f) => f.numeros?.aceptadas, contactadas: (f) => f.numeros?.contactadas, respuestas: (f) => f.numeros?.respuestas,
    interacciones: (f) => f.numeros && f.numeros.comentarios + f.numeros.reacciones, visitas: (f) => f.numeros?.visitas,
  }, { col: 'comercial', dir: 'asc' }, 'linkedin-actividad');
  if (res.error) return <AvisoError mensaje="No se pudo cargar la actividad de LinkedIn." reintentar={res.reload} />;
  if (!res.data) return <Cargando />;
  if (!admin && !todas[0]?.permite) return null;
  const actualizar = async () => {
    setBusy(true);
    try {
      const r = await http<{ leidos: number; quedan: number; resumidas: number; resumenes_quedan: number }>('POST', '/linkedin/actualizar', {});
      const falta = [r.quedan ? `${n(r.quedan)} días` : '', r.resumenes_quedan ? `${n(r.resumenes_quedan)} resúmenes` : ''].filter(Boolean).join(' y ');
      toast(falta ? `Quedan ${falta}: siguen esta madrugada, o tocá de nuevo.` : 'Está al día');
      res.reload();
    } catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
  };
  // Si falta el de alguien, el total no se muestra: sería menos de lo que es.
  const suma = (k: keyof Numeros) => n(visibles.some((f) => f.numeros && f.numeros[k] == null) ? null : visibles.reduce((t, f) => t + (f.numeros?.[k] ?? 0), 0));
  const SIN_LEER = 'Inbound Tools no contestó. Probá de nuevo en un rato.';
  // Por qué no hay números, para no confundirlo con un cero.
  const falta = (f: Fila) => (!f.permite ? '' : !f.vinculada ? 'Falta decir quién es en Inbound Tools' : 'Sin datos en este período');
  return (
    <>
      <div className="row wrap" style={{ marginBottom: 12 }}>
        <FiltroPeriodo label="Período" claves={PERIODOS} valor={periodo} onChange={(x) => { if (x) setPeriodo(x); }} />
        {admin && !soloMira(meta) && <button className="btn sm" disabled={busy} aria-busy={busy} onClick={actualizar}>{busy ? 'Leyendo…' : 'Leer lo que falta'}</button>}
        {admin && <div className="search a-la-derecha"><Icon name="search" /><input className="input sm" placeholder="Buscar comercial…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar comercial" /></div>}
      </div>
      <div className="table-wrap tabla-alta"><table className="grid rd-tabla">
        <thead><tr>
          <ThCol col="comercial" orden={orden} onOrden={setOrden}>Comercial</ThCol>
          {admin && <><ThCol col="equipo" orden={orden} onOrden={setOrden}>Equipo</ThCol>
          <ThCol col="permite" orden={orden} onOrden={setOrden} titulo="Si permite que el Hub lea su LinkedIn. Tocá para ordenar.">Permite</ThCol></>}
          <ThCol col="invitaciones" orden={orden} onOrden={setOrden} num>Invitaciones</ThCol>
          <ThCol col="aceptadas" orden={orden} onOrden={setOrden} num titulo="Invitaciones aceptadas, sobre las enviadas en el período. Tocá para ordenar.">Aceptadas</ThCol>
          <ThCol col="contactadas" orden={orden} onOrden={setOrden} num titulo="Personas a las que les escribió en el período, cada una una sola vez. Tocá para ordenar.">Contactadas</ThCol>
          <ThCol col="respuestas" orden={orden} onOrden={setOrden} num titulo="Respuestas, sobre las personas contactadas en el período. Tocá para ordenar.">Respuestas</ThCol>
          <ThCol col="interacciones" orden={orden} onOrden={setOrden} num titulo="Comentarios y reacciones en publicaciones. Tocá para ordenar.">Interacciones</ThCol>
          <ThCol col="visitas" orden={orden} onOrden={setOrden} num titulo="Perfiles que visitó. Tocá para ordenar.">Visitas</ThCol>
        </tr></thead>
        <tbody>
          {!filas.length && <tr><td colSpan={9} className="vacio-tabla muted">{q.trim() ? `Nadie con «${q.trim()}».` : 'Todavía no hay comerciales.'}</td></tr>}
          {filas.map((f) => <tr key={f.id}>
            <td><b>{f.nombre}</b></td>
            {admin && <><td>{f.equipo ?? '—'}</td><td><span className={`tag${f.permite ? ' ok' : ''}`} title={f.contesto ? `Contestó el ${fmtDate(f.contesto)}` : undefined}>{respuesta(f.permite)}</span>{f.permite && f.conversaciones === false && <span className="muted small" title="Le falta activar «Permitir que los admins accedan a mis conversaciones» en Inbound Tools: Bandeja de entrada, engranaje al lado de las pestañas"> sin conversaciones</span>}</td></>}
            {f.numeros ? <>
              <td className="der">{n(f.numeros.invitaciones)}</td>
              <td className="der">{n(f.numeros.aceptadas)}<span className="muted small">{pct(f.numeros.aceptadas, f.numeros.invitaciones)}</span></td>
              <td className="der" title={f.numeros.contactadas == null ? SIN_LEER : undefined}>{n(f.numeros.contactadas)}</td>
              <td className="der" title={f.numeros.respuestas == null ? SIN_LEER : undefined}>{n(f.numeros.respuestas)}<span className="muted small">{pct(f.numeros.respuestas, f.numeros.contactadas)}</span></td>
              <td className="der" title={`${n(f.numeros.comentarios)} comentarios y ${n(f.numeros.reacciones)} reacciones`}>{n(f.numeros.comentarios + f.numeros.reacciones)}</td><td className="der">{n(f.numeros.visitas)}</td>
            </> : <td colSpan={6} className="muted small">{falta(f)}</td>}
          </tr>)}
        </tbody>
      </table></div>
      <p className="muted small" style={{ margin: '8px 0 20px' }}>{res.data.actualizado ? `Llega hasta ayer. Última lectura de Inbound Tools: ${fmtDate(res.data.actualizado, true)}` : 'Todavía no se leyó nada de Inbound Tools.'}</p>
      {admin && <Vincular vez={vez} filas={todas} onCambio={res.reload} />}
      <BarraPie onRecargar={res.reload} total={<>{admin && <>{totalTexto(visibles.length, todas.length, 'comercial', 'comerciales')} · {n(visibles.filter((f) => f.permite).length)} permiten · </>}{suma('invitaciones')} invitaciones · {suma('contactadas')} contactadas · {suma('respuestas')} respuestas</>} />
    </>
  );
}

// Inbound Tools no manda el mail: a quien el Hub no reconoce por el nombre lo elige un administrador.
function Vincular({ vez, filas, onCambio }: { vez: number; filas: Fila[]; onCambio: () => void }) {
  const toast = useToast();
  const { meta } = useMeta();
  const res = useAsync(() => http<{ personas: Array<{ inbound_id: string; nombre: string; user_id: number | null }> }>('GET', '/linkedin/personas'), [vez, filas]);
  const sin = (res.data?.personas ?? []).filter((p) => p.user_id == null);
  const faltan = filas.filter((f) => f.permite && !f.vinculada);
  if (!sin.length || !faltan.length || soloMira(meta)) return null;
  const elegir = async (user_id: number, inbound_id: string) => {
    try { await http('PUT', `/linkedin/personas/${encodeURIComponent(inbound_id)}`, { user_id }); toast('Listo. Sus números aparecen con la próxima lectura.'); res.reload(); onCambio(); } catch (e) { toast((e as Error).message, true); }
  };
  return (
    <div className="panel" style={{ maxWidth: 780, marginBottom: 20 }}><div className="panel-head"><h2>¿Quién es en Inbound Tools?</h2></div><div className="panel-body stack">
      <p className="muted" style={{ margin: 0 }}>El nombre no coincide con el del Hub.</p>
      {faltan.map((f) => <div key={f.id} className="row wrap"><span className="grow">{f.nombre}</span>
        <Select className="input sm" style={{ width: 240 }} value="" placeholder="Elegir persona" aria-label={`${f.nombre} en Inbound Tools`} onChange={(e) => elegir(f.id, e.target.value)}>
          {sin.map((x) => <option key={x.inbound_id} value={x.inbound_id}>{x.nombre}</option>)}
        </Select></div>)}
    </div></div>
  );
}

interface Sugerida { chat_id: number; comercial: string; nombre: string; titular: string | null; perfil: string | null; contact_id: number; contacto: string; empresa: string | null }
// Conversaciones con alguien que se llama igual que un contacto: una persona confirma si es, y ahí empiezan sus resúmenes.
function Sugeridas({ vez }: { vez: number }) {
  const toast = useToast();
  const { meta } = useMeta();
  const res = useAsync(() => http<{ sin_contacto: number; sugeridas: Sugerida[] }>('GET', '/linkedin/sugeridas'), [vez]);
  const [busy, setBusy] = useState(0);
  const d = res.data;
  if (!d?.sin_contacto) return null;
  const elegir = async (s: Sugerida, contact_id: number | null) => {
    setBusy(s.chat_id);
    try { await http('PUT', `/linkedin/sugeridas/${s.chat_id}`, { contact_id }); toast(contact_id ? 'Listo: su LinkedIn quedó en el contacto' : 'Listo: no se sugiere más'); res.reload(); }
    catch (e) { toast((e as Error).message, true); } finally { setBusy(0); }
  };
  return (
    <div className="panel" style={{ maxWidth: 780, marginBottom: 20 }}><div className="panel-head"><h2>¿Son estos contactos?</h2></div><div className="panel-body stack">
      <p className="muted" style={{ margin: 0 }}>{n(d.sin_contacto)} {d.sin_contacto === 1 ? 'conversación reciente no está vinculada' : 'conversaciones recientes no están vinculadas'} con un contacto del Hub, y sin eso no hay resumen.
        {d.sugeridas.length ? ' Estas personas se llaman igual que un contacto:' : ' Ninguna se llama igual que un contacto. Se vinculan solas al cargar el LinkedIn en la ficha.'}</p>
      {d.sugeridas.map((s) => <div key={s.chat_id} className="row wrap">
        <div className="grow" style={{ minWidth: 220 }}>
          <div>{s.perfil ? <a href={s.perfil} target="_blank" rel="noopener noreferrer"><b>{s.nombre}</b></a> : <b>{s.nombre}</b>}{s.titular && <span className="muted"> · {s.titular}</span>}</div>
          <div className="small muted">En el Hub: <Link to={`/contacts/${s.contact_id}`}>{s.contacto}</Link>{s.empresa ? `, de ${s.empresa}` : ''}{meta.me.role === 'admin' ? ` · habla con ${s.comercial}` : ''}</div>
        </div>
        {!soloMira(meta) && <><button className="btn sm" disabled={!!busy} onClick={() => elegir(s, s.contact_id)}>Es esta persona</button>
          <button className="btn ghost sm" disabled={!!busy} onClick={() => elegir(s, null)}>No es</button></>}
      </div>)}
    </div></div>
  );
}

// La ficha del contacto: con quién habla en LinkedIn y cómo está.
export function LinkedinCard({ id }: { id: number }) {
  const { data: d } = useAsync(() => http<{ conversaciones: Array<{ comercial: string; respondio: boolean; ultimo_nuestro: boolean | null; ultimo_dia: string; perfil: string | null }> }>('GET', `/linkedin/contacto/${id}`), [id]);
  if (!d?.conversaciones.length) return null;
  return (
    <div className="panel assoc-card">
      <div className="panel-head"><h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}><LinkedinLogo size={16} />LinkedIn</h3><Beta de="linkedin" /></div>
      <div className="panel-body stack" style={{ gap: 14 }}>
        {d.conversaciones.map((c, i) => <div key={i} className="stack small" style={{ gap: 6 }}>
          {([['Habla con', c.comercial], ['Respondió', c.respondio ? 'Sí' : 'Todavía no'], ['Último mensaje', `${fmtDate(`${c.ultimo_dia}T12:00:00-03:00`)}${c.ultimo_nuestro == null ? '' : c.ultimo_nuestro ? ', nuestro' : ', del contacto'}`]] as const)
            .map(([k, v]) => <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}><span className="muted" style={{ flex: 'none' }}>{k}</span><span style={{ textAlign: 'right' }}>{v}</span></div>)}
        </div>)}
      </div>
    </div>
  );
}

// ---------- Configuración → Integraciones ----------

interface Conexion { conectada: boolean; conectada_at?: string; error?: string | null; probada_at?: string | null; cuenta_de?: string | null }
const VUELTA: Record<string, [string, boolean]> = {
  ok: ['Inbound Tools quedó conectado', false], cancelado: ['No se conectó: el permiso no se dio en Inbound Tools.', true],
  vencido: ['El pedido venció. Tocá «Conectar» de nuevo.', true], error: ['No se pudo conectar Inbound Tools. Probá de nuevo.', true],
};

export function LinkedinIntegracion() {
  const { meta } = useMeta();
  const toast = useToast();
  const [sp, setSp] = useSearchParams();
  const res = useAsync(() => http<Conexion>('GET', '/linkedin/conexion'), []);
  const [busy, setBusy] = useState(false);
  const d = res.data;
  const vuelta = sp.get('inbound');
  useEffect(() => {
    if (!vuelta) return;
    const [texto, mal] = VUELTA[vuelta] ?? VUELTA.error;
    toast(texto, mal);
    setSp((p) => { p.delete('inbound'); return p; }, { replace: true });
  }, [vuelta]);
  const hacer = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } catch (e) { toast((e as Error).message, true); } finally { setBusy(false); } };
  const conectar = () => hacer(async () => { window.location.assign((await http<{ url: string }>('POST', '/linkedin/conexion', {})).url); });
  const probar = () => hacer(async () => {
    const r = await http<{ faltan: string[] }>('POST', '/linkedin/conexion/probar', {});
    toast(r.faltan.length ? `Contesta, pero falta: ${r.faltan.join(', ')}` : 'La conexión anda', !!r.faltan.length);
    res.reload();
  });
  const desconectar = () => hacer(async () => {
    if (!window.confirm('¿Desconectar Inbound Tools? El Hub deja de leer LinkedIn hasta que lo vuelvas a conectar.')) return;
    await http('DELETE', '/linkedin/conexion'); toast('Inbound Tools desconectado'); res.reload();
  });
  return (
    <div className="panel"><div className="panel-head"><h2>LinkedIn (Inbound Tools)</h2><Beta de="linkedin" />
      {d && (d.conectada ? <span className="tag ok">Conectado</span> : <span className="tag warn">{d.error ? 'Hay que volver a conectar' : 'Sin conectar'}</span>)}</div>
      <div className="panel-body stack small">
        <p style={{ margin: 0 }}>El Hub va a leer la actividad de LinkedIn solo de quienes lo permiten en <a href="/analiticas?t=linkedin">Analíticas → LinkedIn</a>. El permiso que da Inbound Tools también deja
          mandar mensajes y tocar campañas: el Hub solo usa las funciones de lectura.</p>
        {res.error && <AvisoError mensaje="No se pudo ver cómo está la conexión." reintentar={res.reload} />}
        {d?.conectada_at && <div className="muted">Conectado el {fmtDate(d.conectada_at)}{d.cuenta_de ? ` por ${d.cuenta_de}` : ''}{d.probada_at ? ` · última prueba: ${fmtDate(d.probada_at, true)}` : ''}</div>}
        {!soloMira(meta) && <div className="row wrap">
          <button className={`btn sm${d?.conectada ? '' : ' primary'}`} disabled={busy || !d} onClick={conectar}>{d?.conectada_at ? 'Volver a conectar' : 'Conectar'}</button>
          {d?.conectada && <button className="btn sm" disabled={busy} onClick={probar}>Probar la conexión</button>}
          {d?.conectada_at && <button className="btn sm danger" disabled={busy} onClick={desconectar}>Desconectar</button>}
        </div>}
      </div>
    </div>
  );
}
