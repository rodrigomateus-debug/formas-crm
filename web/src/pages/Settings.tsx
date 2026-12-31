import { BeneficiosConfig } from './Beneficios';
import { tieneOperaciones, tieneSeccion, NOMBRE_INTERNOS } from '../../../src/empresa';
import { useEffect, useState, type CSSProperties } from 'react';
import { Cargando } from '../lib';
import { Link, useLocation } from 'react-router-dom';
import { http, qs, useMeta, useToast, useAsync, propsOf, OBJECTS, fmtDate, TagChips, type Filter, type ObjectType, type Option, type Pipeline, type Property, type Stage, type Tag, canSeePipeline, pipelinesDe, perfilesDe, nombresPerfiles, teamsOf, PROFILE_LABEL, ROLE_LABEL, Icon, verComo, esDeposito } from '../lib';
import { filaClic } from '../botones';
import { Avatar, FilterRow, InputNumero, Modal, teclasAlSalir, MultiPick, UserChip, describeFilter, filterableProps, opsFor, userOption } from '../components';
import { Select } from '../Select';
import SaludHub from './SaludHub';
import EosConfig from '../eos/Configurar';
import { StpIntegracion } from './Cotizaciones';
import { LinkedinIntegracion } from './Linkedin';
import { ThCol, useOrden, filtrarPorTexto, totalTexto } from '../tablas';
import { BarraPie } from '../vistas';

const TABS: Array<[string, string]> = [['users', 'Usuarios'], ['properties', 'Propiedades'], ['pipelines', 'Pipelines'], ['tags', 'Etiquetas'], ['integrations', 'Integraciones y Claude'], ['facturacion', 'Facturación'], ['inbound', 'Registro de entradas'], ['beneficios', 'Beneficios al personal'], ['eos', 'EOS'], ['salud', 'Salud del Hub']];
const TYPES: Array<[string, string]> = [['string', 'Texto corto'], ['text', 'Texto largo'], ['number', 'Número'], ['currency', 'Moneda'], ['date', 'Fecha'], ['datetime', 'Fecha y hora'], ['enum', 'Lista desplegable'], ['multienum', 'Selección múltiple'], ['bool', 'Sí / No'], ['email', 'Email'], ['phone', 'Teléfono'], ['url', 'Link'], ['owner', 'Usuario']];

export default function Settings() {
  // Un aviso puede abrir una pestaña (/settings?tab=salud).
  const pedida = new URLSearchParams(useLocation().search).get('tab');
  const [tab, setTab] = useState('users');
  const { meta } = useMeta(), armaEos = tieneSeccion('eos') && !!meta.eos?.configura;   // EOS: solo quien dirige la empresa
  useEffect(() => { if (pedida && TABS.some(([k]) => k === pedida)) setTab(pedida); }, [pedida]);
  return (
    <div className="content">
      <div className="page-head"><h1>Configuración</h1></div>
      <div className="tabs">{TABS.filter(([k]) => (k !== 'facturacion' || tieneSeccion('facturacion')) && (k !== 'pipelines' || tieneSeccion('deals')) && (k !== 'eos' || armaEos)).map(([k, l]) => <button key={k} className={`tab ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>{l}</button>)}</div>
      {tab === 'users' && <Users />}
      {tab === 'properties' && <Properties />}
      {tab === 'pipelines' && <Pipelines />}
      {tab === 'tags' && <Tags />}
      {tab === 'integrations' && <Integrations />}
      {tab === 'facturacion' && <FacturacionConfig />}
      {tab === 'inbound' && <Inbound />}
      {tab === 'beneficios' && <BeneficiosConfig />}
      {tab === 'eos' && armaEos && <EosConfig />}
      {tab === 'salud' && <SaludHub />}
    </div>
  );
}

// Cuándo corre el agente (hora de Argentina): con esto el pedido dice «Próxima facturación: hoy a las 12:00». Tiene que
// coincidir con la tarea programada de Claude; cambiarlo acá no cambia la tarea (pedido de Rodrigo del 07/12/2026).
const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
function HorarioAgente({ h, puede, onGuardado }: { h: { dias: number[]; desde: number; hasta: number; minuto: number }; puede: boolean; onGuardado: () => void }) {
  const toast = useToast();
  const [v, setV] = useState(h);
  const cambiado = JSON.stringify(v) !== JSON.stringify(h);
  const horas = Array.from({ length: 24 }, (_, i) => i);
  const dos = (n: number) => String(n).padStart(2, '0');
  return (
    <div className="stack" style={{ gap: 6 }}>
      <span className="small">Corre cada hora, a los <input className="input" type="number" min={0} max={59} disabled={!puede} style={{ width: 64 }} value={v.minuto}
        onChange={(e) => setV({ ...v, minuto: Math.max(0, Math.min(59, Number(e.target.value) || 0)) })} aria-label="Minuto de cada hora" /> minutos, de las{' '}
        <Select style={{ width: 80, display: 'inline-flex' }} disabled={!puede} value={v.desde} onChange={(e) => setV({ ...v, desde: Number(e.target.value) })} aria-label="Primera corrida">{horas.map((x) => <option key={x} value={x}>{dos(x)}</option>)}</Select> a las{' '}
        <Select style={{ width: 80, display: 'inline-flex' }} disabled={!puede} value={v.hasta} onChange={(e) => setV({ ...v, hasta: Number(e.target.value) })} aria-label="Última corrida">{horas.map((x) => <option key={x} value={x}>{dos(x)}</option>)}</Select> (hora de Argentina).</span>
      <div className="row wrap" style={{ gap: 10 }}>
        {DIAS.map((n, i) => <label key={n} className="row small" style={{ gap: 4 }}><input type="checkbox" disabled={!puede} checked={v.dias.includes(i)}
          onChange={() => setV({ ...v, dias: v.dias.includes(i) ? v.dias.filter((x) => x !== i) : [...v.dias, i].sort() })} />{n}</label>)}
        {puede && cambiado && <button className="btn sm primary" onClick={async () => {
          try { await http('PUT', '/facturacion/config', { horario: v }); toast('Horario guardado'); onGuardado(); } catch (e) { toast((e as Error).message, true); }
        }}>Guardar horario</button>}
      </div>
      <span className="muted small">Es lo que el pedido muestra como «Próxima facturación». Tiene que coincidir con la tarea programada de Claude: cambiarlo acá no la cambia.</span>
    </div>
  );
}

// Facturación desde el Hub (src/worker/facturacion.ts, docs/FACTURACION.md): el interruptor, quién aprueba la emisión y el
// usuario del agente. Lo cambian solo los superadmins.
function FacturacionConfig() {
  const { meta } = useMeta();
  const toast = useToast();
  const cfg = useAsync(() => http<{ activa: boolean; directa?: boolean; tope_directa?: number | null; horario?: { dias: number[]; desde: number; hasta: number; minuto: number }; disparo: { configurado: boolean; canal?: 'rutina' | 'github' | null; ultimo_at?: string; ok?: boolean; sesion_url?: string; error?: string } }>('GET', '/facturacion/config'), []);
  const [probando, setProbando] = useState(false);
  const d = cfg.data?.disparo;
  const users = useAsync(() => http<Array<UsuarioFila & { aprueba_facturas?: number; agente_facturacion?: number }>>('GET', '/users'), []);
  const puede = !!meta.superadmin;
  const patch = async (id: number, body: Record<string, unknown>) => {
    try { await http('PATCH', `/users/${id}`, body); users.reload(); toast('Guardado'); } catch (e) { toast((e as Error).message, true); }
  };
  const activos = (users.data ?? []).filter((u) => u.active);
  const { filas: permisos, orden, setOrden } = useOrden(activos, {
    usuario: (u) => u.name, aprueba: (u) => u.principal || !!u.aprueba_facturas, agente: (u) => !!u.agente_facturacion,
  }, null, 'facturacion-permisos');
  return (
    <div className="stack" style={{ gap: 16, maxWidth: 720 }}>
      <p className="muted small" style={{ margin: 0 }}>Con esto prendido, en los pedidos aparece «Facturar». El botón no emite nada: deja una solicitud que revisa el agente
        de facturación (Claude con el skill de Finnegans), que pregunta lo que haga falta en el pedido y propone la factura. La factura se graba en Finnegans
        recién cuando alguien con «Aprueba facturas» toca «Aprobar y emitir», salvo los casos normales (abajo). La piden los administradores, el back office
        (de los pedidos que edita) y los comerciales (de sus pedidos).</p>
      <label className="row" style={{ gap: 8 }}>
        <input type="checkbox" disabled={!puede || !cfg.data} checked={!!cfg.data?.activa} onChange={async (e) => {
          try { await http('PUT', '/facturacion/config', { activa: e.target.checked }); cfg.reload(); toast(e.target.checked ? 'Facturación desde el Hub prendida' : 'Facturación desde el Hub apagada'); }
          catch (err) { toast((err as Error).message, true); }
        }} /><b>Facturar desde el Hub</b>{!cfg.data?.activa && <span className="muted small">(apagado: no aparece el botón y el agente no toma nada)</span>}
      </label>
      <EmisionDirecta cfg={cfg.data} puede={puede} onGuardado={cfg.reload} />
      <TrabasConocidas />
      <div className="stack" style={{ gap: 4 }}>
        <b>El agente</b>
        {cfg.data?.horario && <HorarioAgente h={cfg.data.horario} puede={puede} onGuardado={cfg.reload} />}
        {!d?.configurado ? <span className="muted small">Corre solo según ese horario, desde la tarea programada de Claude de facturación.
          Para lo urgente, en el pedido está «Urgente: revisarla ya» (GitHub Actions, ver docs/FACTURACION.md).</span>
          : <span className="small">{d.canal === 'github' && <span className="muted">Al tocar «Facturar», contestar o aprobar, el agente arranca en el momento (GitHub Actions). La tarea de cada hora queda de respaldo. </span>}
            {!d.ultimo_at ? 'Conectado. Todavía no se despertó nunca.'
            : <>{d.ok ? 'Se despertó' : 'Falló al despertarlo'} el {new Date(d.ultimo_at).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' })}
              {d.ok && d.sesion_url && <> · <a href={d.sesion_url} target="_blank" rel="noreferrer">ver la sesión</a></>}
              {!d.ok && d.error && <span className="muted"> ({d.error})</span>}</>}</span>}
        {puede && d?.configurado && <div><button className="btn" disabled={probando || !cfg.data?.activa} title={cfg.data?.activa ? undefined : 'Primero prendé la facturación.'} onClick={async () => {
          setProbando(true);
          try { await http('POST', '/facturacion/despertar', {}); toast('El agente se despertó'); } catch (e) { toast((e as Error).message, true); }
          finally { setProbando(false); cfg.reload(); }
        }}>{probando ? 'Despertando…' : 'Probar el agente'}</button></div>}
      </div>
      <table className="grid">
        <thead><tr><ThCol col="usuario" orden={orden} onOrden={setOrden}>Usuario</ThCol>
          <ThCol col="aprueba" orden={orden} onOrden={setOrden} className="centro" titulo="Aprueba la emisión, sobre la tabla que propone el agente. El administrador principal aprueba siempre. Tocá para ordenar.">Aprueba facturas</ThCol>
          <ThCol col="agente" orden={orden} onOrden={setOrden} className="centro" titulo="El usuario con que entra el agente (su token del MCP). Solo puede trabajar las solicitudes; nunca aprueba. Tocá para ordenar.">Es el agente</ThCol></tr></thead>
        <tbody>{permisos.map((u) => (
          <tr key={u.id}>
            <td><span className="user-chip"><Avatar name={u.name} photo={u.photo_url} /><span className="ellipsis">{u.name}</span></span></td>
            <td className="centro"><input type="checkbox" disabled={!puede || u.principal || !!u.agente_facturacion || u.role === 'viewer'} checked={u.principal || !!u.aprueba_facturas}
              title={u.principal ? 'Administrador principal: aprueba siempre.' : undefined} onChange={(e) => patch(u.id, { aprueba_facturas: e.target.checked })} aria-label={`Aprueba facturas: ${u.name}`} /></td>
            <td className="centro"><input type="checkbox" disabled={!puede || u.principal} checked={!!u.agente_facturacion}
              onChange={(e) => patch(u.id, { agente_facturacion: e.target.checked })} aria-label={`Agente de facturación: ${u.name}`} /></td>
          </tr>
        ))}</tbody>
      </table>
      {!puede && <p className="muted small" style={{ margin: 0 }}>Lo cambian solo los superadmins.</p>}
    </div>
  );
}

// Emitir sin aprobación los casos normales (pedido de Rodrigo del 10/12/2026): la llave y el tope. Lo cambian los superadmins.
function EmisionDirecta({ cfg, puede, onGuardado }: { cfg?: { activa: boolean; directa?: boolean; tope_directa?: number | null } | null; puede: boolean; onGuardado: () => void }) {
  const toast = useToast();
  const [tope, setTope] = useState<string>(cfg?.tope_directa != null ? String(cfg.tope_directa) : '');
  useEffect(() => { setTope(cfg?.tope_directa != null ? String(cfg.tope_directa) : ''); }, [cfg?.tope_directa]);
  const guardar = async (body: Record<string, unknown>, ok: string) => {
    try { await http('PUT', '/facturacion/config', body); toast(ok); onGuardado(); } catch (e) { toast((e as Error).message, true); }
  };
  const cambiado = tope !== (cfg?.tope_directa != null ? String(cfg.tope_directa) : '');
  return (
    <div className="stack" style={{ gap: 6 }}>
      <label className="row" style={{ gap: 8 }}>
        <input type="checkbox" disabled={!puede || !cfg} checked={cfg?.directa !== false}
          onChange={(e) => guardar({ directa: e.target.checked }, e.target.checked ? 'Los casos normales se emiten sin aprobación' : 'Todas las facturas esperan la aprobación')} />
        <b>Emitir sin aprobación los casos normales</b>
      </label>
      <span className="muted small">Si el agente no tiene dudas (cliente con facturas previas y la misma letra, el pedido entero o el saldo exacto, percepción del padrón
        sin tocar la ficha, fecha de hoy, sin avisos) y el Hub confirma que el pedido tiene ese saldo por facturar, la emite directo. Si encuentra una traba que no
        está en la lista de abajo, frena y la deja para aprobar. Igual llega el aviso de cada factura emitida.</span>
      <span className="small row wrap" style={{ gap: 6 }}>Tope: las de más de $
        <InputNumero className="input" disabled={!puede} style={{ width: 140 }} placeholder="sin tope" value={tope === '' ? null : Number(tope)}
          onChange={(n) => setTope(n == null ? '' : String(n))} aria-label="Tope para emitir sin aprobación" /> (total con IVA) siempre piden aprobación.
        {puede && cambiado && <button className="btn sm primary" onClick={() => guardar({ tope_directa: tope === '' ? null : Number(tope) }, 'Tope guardado')}>Guardar tope</button>}
      </span>
    </div>
  );
}

// Trabas conocidas del agente de facturación (10/12/2026): lo que ya se resolvió alguna vez y cómo. Las cargan y cambian quienes
// aprueban facturas; también desde «Resolver así la próxima vez» al aprobar una traba nueva.
interface Traba { id: number; titulo: string; como_resolver: string; activa: boolean; creada_por: string | null; created_at: string }
function TrabasConocidas() {
  const toast = useToast();
  const lista = useAsync(() => http<Traba[]>('GET', '/facturacion/trabas?todas=1'), []);
  const [nueva, setNueva] = useState<{ titulo: string; como_resolver: string } | null>(null);
  const [editando, setEditando] = useState<Traba | null>(null);
  const { filas: trabas, orden, setOrden } = useOrden(lista.data ?? [], {
    traba: (t) => t.titulo, como: (t) => t.como_resolver, activa: (t) => t.activa,
  }, null, 'facturacion-trabas');
  if (lista.error) return null;   // sin permiso para verlas
  const guardar = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); toast(ok); setNueva(null); setEditando(null); lista.reload(); } catch (e) { toast((e as Error).message, true); }
  };
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="row" style={{ gap: 8 }}><b className="grow">Trabas conocidas</b>
        {!nueva && <button className="btn sm" onClick={() => setNueva({ titulo: '', como_resolver: '' })}><Icon name="plus" size={14} />Agregar</button>}</div>
      <span className="muted small">Con una traba de esta lista el agente la resuelve solo y la factura sale sin aprobación. Las cargan quienes aprueban facturas.</span>
      {nueva && (
        <div className="stack" style={{ gap: 6 }}>
          <input className="input" placeholder="Qué pasa (por ejemplo: «pedido de FP DEMO con cliente de Formas»)" value={nueva.titulo} onChange={(e) => setNueva({ ...nueva, titulo: e.target.value })} />
          <textarea className="input" placeholder="Cómo se resuelve" value={nueva.como_resolver} onChange={(e) => setNueva({ ...nueva, como_resolver: e.target.value })} />
          <div className="row" style={{ gap: 6 }}>
            <button className="btn sm" onClick={() => setNueva(null)}>Cancelar</button>
            <button className="btn sm primary" disabled={!nueva.titulo.trim() || !nueva.como_resolver.trim()} onClick={() => guardar(() => http('POST', '/facturacion/trabas', nueva), 'Traba guardada')}>Guardar</button>
          </div>
        </div>
      )}
      {!lista.data?.length ? <span className="muted small">{lista.data ? 'Todavía no hay ninguna.' : <Cargando chico />}</span> : (
        <table className="grid">
          <thead><tr><ThCol col="traba" orden={orden} onOrden={setOrden}>Traba</ThCol><ThCol col="como" orden={orden} onOrden={setOrden}>Cómo se resuelve</ThCol>
            <ThCol col="activa" orden={orden} onOrden={setOrden} className="centro">Activa</ThCol><th className="nosort" /></tr></thead>
          <tbody>{trabas.map((t) => editando?.id === t.id ? (
            <tr key={t.id}>
              <td><input className="input" value={editando.titulo} onChange={(e) => setEditando({ ...editando, titulo: e.target.value })} /></td>
              <td><textarea className="input" value={editando.como_resolver} onChange={(e) => setEditando({ ...editando, como_resolver: e.target.value })} /></td>
              <td />
              <td className="row" style={{ gap: 4 }}>
                <button className="btn sm" onClick={() => setEditando(null)}>Cancelar</button>
                <button className="btn sm primary" onClick={() => guardar(() => http('PATCH', `/facturacion/trabas/${t.id}`, { titulo: editando.titulo, como_resolver: editando.como_resolver }), 'Traba guardada')}>Guardar</button>
              </td>
            </tr>
          ) : (
            <tr key={t.id} style={t.activa ? undefined : { opacity: 0.55 }}>
              <td>{t.titulo}{t.creada_por && <div className="small muted">{t.creada_por} · {fmtDate(t.created_at)}</div>}</td>
              <td className="small" style={{ whiteSpace: 'pre-wrap' }}>{t.como_resolver}</td>
              <td className="centro"><input type="checkbox" checked={t.activa} aria-label={`Activa: ${t.titulo}`}
                onChange={(e) => guardar(() => http('PATCH', `/facturacion/trabas/${t.id}`, { activa: e.target.checked }), e.target.checked ? 'Traba activa' : 'Traba desactivada: el agente vuelve a frenar por esto')} /></td>
              <td><button className="btn sm ghost" onClick={() => setEditando(t)}>Editar</button></td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </div>
  );
}

function Users() {
  const { meta, reload } = useMeta();
  const toast = useToast();
  const users = useAsync(() => http<Array<UsuarioFila>>('GET', '/users'), []);
  const [add, setAdd] = useState(false);
  const [borrar, setBorrar] = useState<UsuarioFila | null>(null);
  // Fotos: las de la cuenta de Google de cada uno (src/worker/fotos.ts). Se actualizan solas una vez por semana; el botón las trae ya.
  const fotos = useAsync(() => http<{ cuenta_de_servicio: boolean; error?: string | null }>('GET', '/users/fotos'), []);
  const [trayendo, setTrayendo] = useState(false);
  const traerFotos = async () => {
    setTrayendo(true);
    try {
      const r = await http<{ error: string | null; actualizadas: number; sin_foto: number; pendientes: number }>('POST', '/users/fotos');
      users.reload(); reload(); fotos.reload();
      toast(r.error ?? `Fotos de Google: ${r.actualizadas} ${r.actualizadas === 1 ? 'usuario' : 'usuarios'} con foto${r.sin_foto ? `, ${r.sin_foto} sin cuenta de Google` : ''}${r.pendientes ? `; ${r.pendientes} más en unos minutos` : ''}.`, !!r.error);
    } catch (e) { toast((e as Error).message, true); } finally { setTrayendo(false); }
  };
  // Resumen corto: «Todos», «Todos menos: …» o la lista de los que ve.
  const pipelinesSummary = (u: Parameters<typeof canSeePipeline>[0]) => {
    if (u.role === 'admin') return 'Todos (administrador)';
    const sees = meta.pipelines.filter((p) => canSeePipeline(u, p));
    const hidden = meta.pipelines.filter((p) => !canSeePipeline(u, p));
    if (!hidden.length) return 'Todos';
    if (!sees.length) return 'Ninguno';
    return hidden.length <= sees.length ? `Todos menos: ${hidden.map((p) => p.label).join(', ')}` : sees.map((p) => p.label).join(', ');
  };
  const [f, setF] = useState({ email: '', name: '', perfiles: ['comercial'], role: 'member', teams: [] as string[], avisos_mail: false });
  // Equipos: una sola lista. El primero es el principal (Negocios arranca en su pipeline); al sumar uno va al final.
  const teamsPick = (values: string[], onChange: (v: string[]) => void, small = true) => (
    <MultiPick small={small} options={meta.teams.map((t) => ({ value: String(t.id), label: t.name }))} values={values} onChange={onChange} />
  );
  // Perfiles (pedido de Rodrigo del 20/11/2026): puede tener varios, como Carmen (Comercial + Back office). Una sola lista: el
  // primero es el principal (con el que arranca el Hub). Admin va solo: elegirlo saca los demás, y sumar otro lo saca.
  const perfilesPick = (values: string[], onChange: (v: string[]) => void, small = true, nombre?: string) => (
    <MultiPick small={small} options={Object.entries(PROFILE_LABEL).map(([v, l]) => ({ value: v, label: l }))} values={values}
      resumen={values.map((x) => PROFILE_LABEL[x] ?? x).join(' + ') || 'Elegir…'} ariaLabel={nombre ? `Perfiles de ${nombre}` : 'Perfiles'}
      title={`${values.map((x) => PROFILE_LABEL[x] ?? x).join(' + ')}. El primero es el principal (con el que arranca el Hub).`}
      onChange={(v) => {
        const nuevo = v.find((x) => !values.includes(x));
        // Admin, Marketing y Depósito van solos: elegir uno saca los demás; sumar otro lo saca.
        const SOLOS = ['admin', 'marketing', 'deposito'];
        const r = nuevo && SOLOS.includes(nuevo) ? [nuevo] : nuevo ? v.filter((x) => !SOLOS.includes(x)) : v;
        if (r.length) onChange(r); else toast('Tiene que tener al menos un perfil.', true);
      }} />
  );
  const roleSelect = (value: string, onChange: (v: string) => void, cls = 'input sm', style: CSSProperties = { minWidth: 124 }) => (
    <Select className={cls} style={style} value={value} onChange={(e) => onChange(e.target.value)} aria-label="Permisos">
      {Object.entries(ROLE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
  );
  const enTabla: CSSProperties = { width: '100%' };
  const patch = async (id: number, body: Record<string, unknown>) => {
    try { await http('PATCH', `/users/${id}`, body); users.reload(); reload(); toast('Guardado'); } catch (e) { toast((e as Error).message, true); }
  };
  const [queVe, setQueVe] = useState<UsuarioFila | null>(null);
  const [codigo, setCodigo] = useState<UsuarioFila | null>(null);
  const [mail, setMail] = useState<UsuarioFila | null>(null);
  // Los mismos límites que la API: ni el propio, ni el del administrador principal; el de superadmins y quien factura, un superadmin.
  const puedeMail = (u: UsuarioFila) => u.id !== meta.me.id && !u.principal && (!!meta.superadmin || !(u.superadmin || u.aprueba_facturas || u.agente_facturacion));
  const lista = users.data ?? [];
  const [q, setQ] = useState('');
  const ROLES = Object.keys(ROLE_LABEL);
  const visibles = filtrarPorTexto(lista, q, (u) => [u.name, u.apodo, u.email, u.whatsapp, ...perfilesDe(u).map((x) => PROFILE_LABEL[x] ?? x),
    ...teamsOf(u).map((t) => meta.teams.find((x) => x.id === t)?.name)]);
  // La columna «Empresas» sale solo si este Hub tiene a dónde pasar y quien mira también cambia de empresa.
  const conEmpresa = !!meta.otros_hubs?.length;
  const { filas, orden, setOrden } = useOrden(visibles, {
    usuario: (u) => u.name, apodo: (u) => u.apodo || null,
    perfiles: (u) => perfilesDe(u).map((x) => PROFILE_LABEL[x] ?? x).join(' + '),
    permisos: (u) => (u.role === 'admin' ? -1 - (u.superadmin ? 1 : 0) : ROLES.indexOf(u.role)),
    equipos: (u) => teamsOf(u).map((t) => meta.teams.find((x) => x.id === t)?.name ?? '').join(', ') || null,
    ve: (u) => resumenVe(u, lista, meta.teams).corto,
    pipelines: (u) => pipelinesSummary(u),
    direccion: (u) => !!u.direccion, empresa: (u) => !!u.cambia_empresa, avisos: (u) => !!u.avisos_mail, whatsapp: (u) => u.whatsapp || null, activo: (u) => !!u.active,
  }, null, 'usuarios');
  return (
    <>
      <div className="toolbar"><div className="search" style={{ maxWidth: 260 }}><Icon name="search" /><input className="input" placeholder="Buscar usuario, perfil o equipo…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar usuarios" /></div>
        <span className="muted small grow">Entra al CRM quien está en esta lista y activo, con su mail de {NOMBRE_INTERNOS}. Para dar acceso, agregalo; para sacarlo, desactivalo o eliminalo. Para cambiarle el mail, tocalo en la tabla.</span>
        <button className="btn" disabled={trayendo || !fotos.data?.cuenta_de_servicio} onClick={traerFotos}
          title={fotos.data && !fotos.data.cuenta_de_servicio ? 'Falta la cuenta de servicio de Google (GOOGLE_SA_JSON).' : 'Trae la foto de la cuenta de Google de cada usuario (también se actualizan solas una vez por semana).'}>
          {trayendo ? 'Trayendo fotos…' : 'Traer fotos de Google'}</button>
        <button className="btn primary" onClick={() => setAdd(true)}>Agregar usuario</button></div>
      {fotos.data?.error && <p className="small danger-text" style={{ marginTop: 0 }}>Fotos de Google: {fotos.data.error}</p>}
      {/* La tabla se desplaza sola de costado (con el nombre fijo a la izquierda): la página, el título y las pestañas quedan
          quietos aunque la pantalla sea angosta. Los desplegables flotan, así que no hace falta dejarla desbordar. */}
      <div className="table-wrap usuarios-tabla tabla-alta"><table className="grid">
        {/* Anchos fijos: los textos largos se cortan con «…» (y se leen enteros al pasar el mouse) en lugar de estirar la tabla. */}
        <colgroup><col style={{ width: 160 }} /><col style={{ width: 96 }} /><col style={{ width: 206 }} /><col style={{ width: 130 }} /><col style={{ width: 130 }} /><col style={{ width: 150 }} />
          <col style={{ width: 126 }} /><col style={{ width: 96 }} />{conEmpresa && <col style={{ width: 96 }} />}<col style={{ width: 60 }} /><col style={{ width: 150 }} /><col style={{ width: 62 }} /><col style={{ width: 66 }} /></colgroup>
        <thead><tr><ThCol col="usuario" orden={orden} onOrden={setOrden}>Usuario</ThCol>
          <ThCol col="apodo" orden={orden} onOrden={setOrden} titulo="Con el que lo saluda el Hub («Hola, …» del Inicio, la celular y los mails de avisos). Vacío: su primer nombre. Cada uno lo puede cambiar desde su menú. Tocá para ordenar.">Apodo</ThCol>
          <ThCol col="perfiles" orden={orden} onOrden={setOrden} titulo="Puede tener varios (por ejemplo, Comercial + Back office). El primero es el principal: con ese arranca el Hub. Admin va solo. Tocá para ordenar.">Perfiles</ThCol>
          <ThCol col="permisos" orden={orden} onOrden={setOrden}>Permisos</ThCol>
          <ThCol col="equipos" orden={orden} onOrden={setOrden} titulo="El primero es el principal: Negocios arranca en su pipeline. Tocá para ordenar.">Equipos</ThCol>
          <ThCol col="ve" orden={orden} onOrden={setOrden} titulo="De quiénes ve los contactos, empresas, negocios y pedidos (perfil Comercial): lo suyo, lo de su equipo, todo o personas elegidas. Acá también va la Gerencia. Tocá para ordenar.">Qué ve</ThCol>
          <ThCol col="pipelines" orden={orden} onOrden={setOrden} titulo="Los pipelines de negocios que le aparecen. Si tiene más de uno, elige cuál se le abre guardando una vista con ese pipeline y dejándola primera. Tocá para ordenar.">Pipelines que ve</ThCol>
          <ThCol col="direccion" orden={orden} onOrden={setOrden} className="centro" titulo="Dirección: Inicio con los resultados de todo el equipo (ganado por vendedora con sus pedidos, embudos, ranking por empresa), sin tareas. Tocá para ordenar.">Dirección</ThCol>
          {conEmpresa && <ThCol col="empresa" orden={orden} onOrden={setOrden} className="centro" titulo="Cambia de empresa: en su menú (abajo a la izquierda) puede pasar al Hub de la otra empresa. Para entrar tiene que tener usuario también allá. Tocá para ordenar.">Empresas</ThCol>}
          <ThCol col="avisos" orden={orden} onOrden={setOrden} className="centro" titulo="Recibe los avisos del CRM por mail: resumen de tareas, asignaciones y faltantes de entrega. Tocá para ordenar.">Avisos</ThCol>
          <ThCol col="whatsapp" orden={orden} onOrden={setOrden} titulo="Su WhatsApp: el botón «Me gustó esto» de los catálogos le escribe directo a este número. Tocá para ordenar.">WhatsApp</ThCol>
          <ThCol col="activo" orden={orden} onOrden={setOrden} className="centro">Activo</ThCol><th className="nosort" aria-label="Acciones" /></tr></thead>
        <tbody>{!filas.length && users.data && <tr><td colSpan={conEmpresa ? 13 : 12} className="vacio-tabla muted">{q.trim() ? `Ningún usuario con «${q.trim()}».` : 'Todavía no hay usuarios.'}</td></tr>}
          {filas.map((u) => {
          const aMano = !!pipelinesDe(u);
          const ve = resumenVe(u, lista, meta.teams);
          return (
            <tr key={u.id} className={u.active ? undefined : 'inactivo'}>
              <td className="usuario"><span className="user-chip"><Avatar name={u.name} photo={u.photo_url} />
                <span className="usuario-txt"><span className="ellipsis" title={u.name}>{u.name}</span>{esDeposito(u)
                  // Perfil Depósito: el código de ingreso a la vista, bajo el nombre (la llave del final de la fila queda fuera de la
                  // pantalla en una compu común; Rodrigo 16/12/2026: «de qué llave amarilla me hablás, no veo nada»).
                  ? <button type="button" className={`codigo-link${u.tiene_codigo ? '' : ' falta'}`} onClick={() => setCodigo(u)}
                      title={u.tiene_codigo ? 'Dar un código nuevo o sacarlo' : 'Todavía no tiene código: darle uno'}>
                      <Icon name="key" size={12} />{u.tiene_codigo ? 'Código' : 'Dar código'}</button>
                  : puedeMail(u)
                    ? <button type="button" className="ellipsis muted mail-link" onClick={() => setMail(u)} title={`${u.email}. Tocá para cambiar el mail con el que entra.`} aria-label={`Cambiar el mail de ${u.name}`}>{u.email}</button>
                    : <span className="ellipsis muted" title={u.email}>{u.email}</span>}</span></span></td>
              <td><input key={u.apodo ?? ''} className="input sm" style={{ width: '100%' }} defaultValue={u.apodo ?? ''} maxLength={30} placeholder={u.name.trim().split(/\s+/)[0]}
                title="Con el que lo saluda el Hub. Vacío: su primer nombre." aria-label={`Apodo de ${u.name}`}
                onBlur={(e) => { const v = e.target.value.trim(); if (v !== (u.apodo ?? '')) patch(u.id, { apodo: v || null }); }} /></td>
              <td>{perfilesPick(perfilesDe(u), (v) => patch(u.id, { perfiles: v }), true, u.name)}</td>
              <td>{u.role === 'admin'
                // Admin puede todo (lo dice el perfil); acá va solo la marca de superadmin.
                ? (meta.superadmin
                  ? <label className="row small" style={{ gap: 6, flexWrap: 'nowrap' }} title={u.principal ? 'Administrador principal del CRM (ADMIN_EMAIL): es superadmin siempre.' : 'Admin: puede todo. Superadmin: además puede «Ver como» otro usuario y dar este permiso.'}>
                    <input type="checkbox" checked={!!u.superadmin} disabled={u.principal} onChange={(e) => patch(u.id, { superadmin: e.target.checked })} aria-label={`Superadmin: ${u.name}`} />Superadmin</label>
                  : u.superadmin ? <span className="tag">Superadmin</span> : <span className="muted small">Todo</span>)
                : roleSelect(u.role, (v) => patch(u.id, { role: v }), 'input sm', enTabla)}</td>
              <td className="ancho">{teamsPick(teamsOf(u).map(String), (v) => patch(u.id, { teams: v.map(Number) }))}</td>
              <td className="ancho">{ve.editable
                ? <button type="button" className="input select-like sm" onClick={() => setQueVe(u)} title={ve.largo} aria-label={`Qué ve ${u.name}: ${ve.largo}`}>
                  <span className="select-value">{ve.corto}</span></button>
                : <span className="muted small" title={ve.largo}>{ve.corto}</span>}</td>
              <td className="ancho">{u.role === 'admin'
                ? <span className="muted small ellipsis" title="Administrador: ve todos los pipelines.">{pipelinesSummary(u)}</span>
                : !delLadoComercial(u)
                  ? <span className="muted small ellipsis" title="Producción y Logística no ven negocios: los pipelines no les cambian nada.">No ven negocios</span>
                  : <MultiPick small options={meta.pipelines.map((p) => ({ value: p.id, label: p.label }))} values={meta.pipelines.filter((p) => canSeePipeline(u, p)).map((p) => p.id)}
                    resumen={`${pipelinesSummary(u)}${aMano ? ' · a mano' : ''}`}
                    title={`${pipelinesSummary(u)}. ${aMano ? 'Elegidos a mano para esta persona.' : 'Según sus equipos (lo que dice cada pipeline en Pipelines).'}`}
                    ariaLabel={`Pipelines que ve ${u.name}`} onChange={(v) => patch(u.id, { pipelines: v })}
                    pie={aMano
                      ? <button type="button" className="cr-link" onClick={() => patch(u.id, { pipelines: null })}>Elegidos a mano · volver a «según sus equipos»</button>
                      : <span className="muted">Según sus equipos. Al marcar o desmarcar, quedan elegidos a mano.</span>} />}</td>
              <td className="centro"><input type="checkbox" checked={!!u.direccion} onChange={(e) => patch(u.id, { direccion: e.target.checked })} aria-label={`Dirección: ${u.name}`} /></td>
              {conEmpresa && <td className="centro"><input type="checkbox" checked={!!u.cambia_empresa} onChange={(e) => patch(u.id, { cambia_empresa: e.target.checked })} aria-label={`Cambia de empresa: ${u.name}`} /></td>}
              <td className="centro"><input type="checkbox" checked={!!u.avisos_mail} onChange={(e) => patch(u.id, { avisos_mail: e.target.checked })} aria-label={`Avisos por mail para ${u.name}`} /></td>
              <td><input key={u.whatsapp ?? ''} className="input sm" style={{ width: '100%' }} type="tel" defaultValue={u.whatsapp ?? ''} placeholder="11 1234-5678"
                aria-label={`WhatsApp de ${u.name}`} onBlur={(e) => { const v = e.target.value.trim(); if (v !== (u.whatsapp ?? '')) patch(u.id, { whatsapp: v || null }); }} /></td>
              <td className="centro"><input type="checkbox" checked={!!u.active} onChange={(e) => patch(u.id, { active: e.target.checked })} aria-label={`Activo: ${u.name}`} /></td>
              <td className="acciones"><span className="row" style={{ gap: 2, justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                {esDeposito(u) && <button className={`btn sm ghost icon${u.tiene_codigo ? '' : ' aviso-codigo'}`} title={u.tiene_codigo ? `Código de ingreso de ${u.name}: dar uno nuevo o sacarlo` : `${u.name} todavía no tiene código de ingreso: darle uno`}
                  aria-label={`Código de ingreso de ${u.name}`} onClick={() => setCodigo(u)}><Icon name="key" size={14} /></button>}
                {meta.superadmin && u.active && u.id !== meta.me.id && <button className="btn sm ghost icon" title={`Ver el CRM como ${u.name} (solo para mirar)`}
                  aria-label={`Ver como ${u.name}`} onClick={() => verComo(u.id)}><Icon name="eye" size={14} /></button>}
                {u.id !== meta.me.id && <button className="btn sm ghost icon danger" title={`Eliminar a ${u.name}`} aria-label={`Eliminar a ${u.name}`} onClick={() => setBorrar(u)}><Icon name="trash" size={14} /></button>}</span></td>
            </tr>
          );
        })}</tbody>
      </table></div>
      {users.data && <BarraPie onRecargar={users.reload} total={totalTexto(visibles.length, lista.length, 'usuario', 'usuarios')} />}
      <div className="muted small usuarios-ayuda">
        <p><b>Perfiles</b> (puede tener varios; el primero es el principal, con el que arranca el Hub). Admin ve y puede todo, incluida esta configuración, y va solo. Comercial (ventas) ve lo suyo, lo que no tiene propietario (para tomarlo) y lo asociado a eso, con sus tareas y conversaciones; ve el saldo y la deuda del cliente y los remitos de sus pedidos, pero no Producción, la bandeja de Entregas ni el ranking del equipo, y no importa ni exporta listas. Back office es lo mismo, más lo de las personas que atiende (en «Qué ve»): lo ve y lo edita, se lo asigna y carga cosas a su nombre. Producción y Logística ven todos los pedidos y sus pantallas; no ven negocios ni las listas de contactos y empresas (solo abren el cliente y los contactos de un pedido y los proveedores). Con perfiles de los dos lados (por ejemplo, Comercial y Producción) tiene las pantallas y lo que ven los dos.</p>
        {tieneSeccion('deposito') && <p><b>Depósito</b> (la mesa de producción y depósito) ve solo «Hoy en el depósito»: lo que sale y entra hoy y mañana, sin plata, vendedoras ni la parte comercial, y va solo. No necesita mail de Formas: entra con un código de 8 números que se le da con la llave de su fila y se le pasa por WhatsApp. Darle uno nuevo anula el anterior.</p>}
        <p><b>Permisos</b> (para los que no son Admin): «Edita» crea y edita, «Edita y borra» además borra y restaura registros, y «Solo mira» no cambia nada. Superadmin (un Admin con la marca; el administrador principal lo es siempre): puede ver el CRM como otro usuario (el ojito), solo para mirar, y dar o sacar este permiso.</p>
        <p><b>Qué ve</b> (Comercial y Back office): lo suyo o todo y, además, lo de las personas que elijas, de a una. Sin el perfil Back office, lo de esas personas lo ve sin editarlo (la ficha dice «Solo para ver»); con Back office, lo ve, lo edita, se lo asigna y lo carga a su nombre (por ejemplo, Carmen es el back office de Mili y de Sonia). La Gerencia, en la misma ventana, es ver y editar todo lo de un equipo. Los negocios, además, solo de los pipelines que ve.</p>
        <p><b>Pipelines que ve:</b> por defecto, según sus equipos (lo que dice cada pipeline en Pipelines); al marcarlos acá quedan elegidos a mano («· a mano»; desde la misma lista se vuelve a «según sus equipos»). Producción y Logística no ven negocios. <b>Dirección:</b> su Inicio muestra los resultados de todo el equipo, aunque su perfil sea Comercial. <b>Avisos:</b> el resumen de tareas de la mañana, lo que le asignan otros y, a Logística y a los administradores, los pedidos con faltantes de entrega; arranca apagado. <b>Apodo:</b> con el que lo saluda el Hub («Hola, …» del Inicio, la celular, los mails de avisos y la charla semanal); vacío, su primer nombre. Cada uno también lo cambia desde su menú (tocando su nombre). <b>WhatsApp:</b> cuando un cliente toca «Me gustó esto» en un catálogo, el botón de WhatsApp le escribe directo a este número (sin número, el cliente elige a quién mandarlo).</p>
      </div>
      {add && <Modal title="Agregar usuario" onClose={() => setAdd(false)} footer={<button className="btn primary" onClick={async () => {
        try { await http('POST', '/users', { ...f, teams: f.teams.map(Number) }); setAdd(false); users.reload(); reload(); toast('Usuario agregado'); } catch (e) { toast((e as Error).message, true); }
      }}>Agregar</button>}>
        <label className="field">Nombre<input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label className="field">{f.perfiles.includes('deposito') ? 'Email (opcional: el depósito entra con un código)' : 'Email'}<input className="input" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
        <label className="field">Perfiles{perfilesPick(f.perfiles, (v) => setF({ ...f, perfiles: v }), false)}</label>
        {!f.perfiles.includes('admin') && <label className="field">Permisos{roleSelect(f.role, (v) => setF({ ...f, role: v }), 'input')}</label>}
        <label className="field">Equipos{teamsPick(f.teams, (v) => setF({ ...f, teams: v }), false)}</label>
        <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={f.avisos_mail} onChange={(e) => setF({ ...f, avisos_mail: e.target.checked })} />Recibe avisos por mail</label>
      </Modal>}
      {borrar && <EliminarUsuario u={borrar} onClose={() => setBorrar(null)} onDone={() => { setBorrar(null); users.reload(); reload(); }} />}
      {mail && <CambiarMail u={mail} onClose={() => setMail(null)} onDone={() => { setMail(null); users.reload(); reload(); }} />}
      {codigo && <CodigoIngreso u={codigo} onClose={() => setCodigo(null)} onCambio={() => users.reload()} />}
      {queVe && <QueVe u={queVe} usuarios={lista} onClose={() => setQueVe(null)} onGuardado={() => { setQueVe(null); users.reload(); reload(); }} />}
    </>
  );
}

type UsuarioFila = { id: number; email: string; name: string; role: string; profile: string; perfiles?: string | null; team_id: number | null; extra_teams?: string; pipelines?: string | null; active: number; hs_owner_id: string | null; photo_url: string | null; avisos_mail: number; whatsapp?: string | null; apodo?: string | null;
  superadmin: number; direccion?: number; cambia_empresa?: number; gerencia_team?: number | null; ve?: string; ve_usuarios?: string; principal: boolean; aprueba_facturas?: number; agente_facturacion?: number; tiene_codigo?: boolean; codigo_at?: string | null };

// El mail con el que entra (23/12/2026). Es el mismo usuario: solo cambia con qué cuenta de Google ingresa.
function CambiarMail({ u, onClose, onDone }: { u: UsuarioFila; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [email, setEmail] = useState(u.email);
  const [yendo, setYendo] = useState(false);
  const [error, setError] = useState('');
  const nuevo = email.trim().toLowerCase();
  const listo = !!nuevo && nuevo !== u.email.toLowerCase() && !yendo;
  const guardar = async () => {
    if (!listo) return;
    setYendo(true); setError('');
    try {
      await http('PATCH', `/users/${u.id}`, { email: nuevo });
      toast(`${u.name} ahora entra con ${nuevo}.`);
      onDone();
    } catch (e) { setError((e as Error).message); setYendo(false); }
  };
  return (
    <Modal title={`Cambiar el mail de ${u.name}`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancelar</button>
      <button className="btn primary" disabled={!listo} onClick={guardar}>{yendo ? 'Guardando…' : 'Guardar'}</button>
    </>}>
      <label className="field">Mail con el que entra
        <input className="input" type="email" autoFocus autoComplete="off" value={email} onChange={(e) => { setEmail(e.target.value); setError(''); }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void guardar(); } }} /></label>
      {error && <p className="small danger-text" role="alert" style={{ margin: 0 }}>{error}</p>}
      <p className="muted small" style={{ margin: 0 }}>Conserva sus permisos, sus registros y su historial. Con el mail anterior deja de entrar: si tiene el Hub abierto,
        tiene que volver a ingresar con el nuevo.</p>
    </Modal>
  );
}

// Código de ingreso del perfil Depósito (src/worker/login.ts, «Entrar con código»): 8 números que se muestran una sola vez, para
// pasárselos a la persona. Darle uno nuevo anula el anterior; sacarlo la deja sin entrar (salvo con Google, si tiene mail).
function CodigoIngreso({ u, onClose, onCambio }: { u: UsuarioFila; onClose: () => void; onCambio: () => void }) {
  const toast = useToast();
  const [codigo, setCodigo] = useState<string | null>(null);
  const [haciendo, setHaciendo] = useState(false);
  const dar = async () => {
    setHaciendo(true);
    try { setCodigo((await http<{ codigo: string }>('POST', `/users/${u.id}/codigo`)).codigo); onCambio(); } catch (e) { toast((e as Error).message, true); } finally { setHaciendo(false); }
  };
  const sacar = async () => {
    setHaciendo(true);
    try { await http('DELETE', `/users/${u.id}/codigo`); onCambio(); toast('Código sacado'); onClose(); } catch (e) { toast((e as Error).message, true); } finally { setHaciendo(false); }
  };
  const lindo = codigo ? `${codigo.slice(0, 4)} ${codigo.slice(4)}` : '';
  const whatsapp = codigo ? `https://wa.me/?text=${encodeURIComponent(`Hola ${u.name.split(' ')[0]}, tu código para entrar a Formas Hub es ${lindo}. Entrá a ${location.origin}/login y tocá «¿Sos del depósito? Entrá con tu código».`)}` : '';
  return (
    <Modal title={`Código de ingreso · ${u.name}`} onClose={onClose} footer={<>
      {u.tiene_codigo && !codigo && <button className="btn danger" disabled={haciendo} onClick={sacar}>Sacar el código</button>}
      <button className="btn primary" disabled={haciendo} onClick={dar}>{haciendo ? 'Un momento…' : u.tiene_codigo || codigo ? 'Dar un código nuevo' : 'Dar código'}</button></>}>
      {codigo
        ? <div className="codigo-ingreso">
          <p className="muted small">Pasáselo ahora: después no se puede volver a ver (si se pierde, se le da otro).</p>
          <div className="codigo-ingreso-num" aria-label={`Código: ${codigo.split('').join(' ')}`}>{lindo}</div>
          <div className="row" style={{ gap: 8 }}>
            <button className="btn" onClick={() => { navigator.clipboard?.writeText(codigo).then(() => toast('Copiado')); }}><Icon name="copy" size={14} />Copiar</button>
            <a className="btn" href={whatsapp} target="_blank" rel="noreferrer">Mandar por WhatsApp</a></div>
        </div>
        : <p className="muted">{u.tiene_codigo
          ? `Ya tiene un código${u.codigo_at ? ` (desde el ${fmtDate(u.codigo_at)})` : ''}. Dar uno nuevo anula el anterior.`
          : 'Entra al Hub con un código de 8 números, sin mail: en la pantalla de ingreso, «¿Sos del depósito? Entrá con tu código».'}</p>}
    </Modal>
  );
}

// ---------- Perfiles, Qué ve y back office (src/worker/alcance.ts, docs/PERFILES.md) ----------
// Varios perfiles por usuario (el primero, el principal). Del lado comercial (Comercial y Back office), «Qué ve»: lo suyo o
// todo y, además, lo de estas personas, por usuario (las reglas para compartir de Salesforce). Con el perfil Back office,
// lo de esas personas además lo edita, se lo asigna y lo carga a su nombre. La Gerencia va en la misma ventana.
type Ve = 'suyo' | 'todos';
const veDe = (u: UsuarioFila): Ve => (u.ve === 'todos' ? 'todos' : 'suyo');
function idsDe(json?: string | null): number[] {
  try { const a = JSON.parse(json || '[]'); return Array.isArray(a) ? a.map(Number).filter(Number.isInteger) : []; } catch { return []; }
}
const delLadoComercial = (u: UsuarioFila) => u.role !== 'admin' && perfilesDe(u).some((p) => p === 'comercial' || p === 'backoffice');
// Nombres cortos: el primer nombre, salvo que se repita («Alejandra Alvarez» y «Alejandra Mansilla»).
function nombresCortos(us: UsuarioFila[], todos: UsuarioFila[]) {
  return us.map((x) => { const n = x.name.split(' ')[0]; return todos.filter((y) => y.name.split(' ')[0] === n).length > 1 ? x.name : n; });
}
const yLista = (ns: string[]) => (ns.length > 1 ? `${ns.slice(0, -1).join(', ')} y ${ns[ns.length - 1]}` : ns[0] ?? '');
// Ya lo ve (y edita) sin marcarlo, por la gerencia de su equipo.
const porGerencia = (x: UsuarioFila, gerencia: number | null) => gerencia != null && teamsOf(x).includes(gerencia);
function resumenVe(u: UsuarioFila, usuarios: UsuarioFila[], teams: Array<{ id: number; name: string }>): { corto: string; largo: string; editable: boolean } {
  if (u.role === 'admin') return { corto: 'Todo (administrador)', largo: 'Administrador: ve y edita todo.', editable: false };
  if (!delLadoComercial(u)) {
    return { corto: 'Según su perfil', editable: false,
      largo: 'Producción y Logística ven todos los pedidos y, de contactos y empresas, los proveedores y los que están en algún pedido. No ven negocios.' };
  }
  const ve = veDe(u), ger = u.gerencia_team ?? null, bo = perfilesDe(u).includes('backoffice');
  const gerNombre = ger != null ? teams.find((t) => t.id === ger)?.name ?? 'su equipo' : null;
  const personas = usuarios.filter((x) => x.id !== u.id && idsDe(u.ve_usuarios).includes(x.id) && !porGerencia(x, ger));
  const mostrar = bo || ve !== 'todos' ? personas : [];
  const nombres = nombresCortos(mostrar, usuarios);
  const partes = [ve === 'todos' ? 'Todo' : 'Lo suyo',
    ...(mostrar.length ? [`+ ${mostrar.length <= 2 ? nombres.join(' y ') : `${mostrar.length} personas`}${bo ? ' (back office)' : ''}`] : []),
    ...(gerNombre ? [`+ gerencia de ${gerNombre}`] : [])];
  const largo = [
    ve === 'todos' ? 'Ve todo; edita lo suyo' : 'Ve y edita lo suyo',
    mostrar.length ? (bo ? `es back office de ${yLista(mostrar.map((x) => x.name))}: ve y edita lo de ellas, se lo asigna y lo carga a su nombre`
      : `además ve (sin editar) lo de ${yLista(mostrar.map((x) => x.name))}`) : '',
    gerNombre ? `es gerenta de ${gerNombre}: ve y edita todo lo de ese equipo` : '',
  ].filter(Boolean).join('; ') + '.';
  return { corto: partes.join(' '), largo, editable: true };
}

function QueVe({ u, usuarios, onClose, onGuardado }: { u: UsuarioFila; usuarios: UsuarioFila[]; onClose: () => void; onGuardado: () => void }) {
  const { meta, reload } = useMeta();
  const toast = useToast();
  const [ve, setVe] = useState<Ve>(veDe(u));
  const [extra, setExtra] = useState<number[]>(idsDe(u.ve_usuarios));
  const [gerencia, setGerencia] = useState<number | null>(u.gerencia_team ?? null);
  const [bo, setBo] = useState(perfilesDe(u).includes('backoffice'));
  const [q, setQ] = useState('');
  const [yendo, setYendo] = useState(false);
  const nombre = u.name.split(' ')[0];
  const equipos = teamsOf(u);
  const nombreEquipo = (t: number) => meta.teams.find((x) => x.id === t)?.name ?? `Equipo ${t}`;
  // Las personas, agrupadas por equipo: primero los suyos. Las inactivas solo si ya estaban elegidas.
  const candidatas = usuarios.filter((x) => x.id !== u.id && (x.active || extra.includes(x.id)));
  const orden = [...equipos, ...meta.teams.map((t) => t.id).filter((t) => !equipos.includes(t))];
  const grupos: Array<{ titulo: string; us: UsuarioFila[] }> = [];
  const puestos = new Set<number>();
  for (const t of orden) {
    const us = candidatas.filter((x) => !puestos.has(x.id) && teamsOf(x).includes(t));
    us.forEach((x) => puestos.add(x.id));
    if (us.length) grupos.push({ titulo: `${equipos.includes(t) ? 'Su equipo · ' : ''}${nombreEquipo(t)}`, us });
  }
  const sinEquipo = candidatas.filter((x) => !puestos.has(x.id));
  if (sinEquipo.length) grupos.push({ titulo: 'Sin equipo', us: sinEquipo });
  const nq = q.trim().toLowerCase();
  const filtra = (x: UsuarioFila) => !nq || x.name.toLowerCase().includes(nq) || x.email.toLowerCase().includes(nq);
  const verLista = bo || ve !== 'todos';
  // A quiénes ve en total (para avisar de los pipelines que no ve).
  const vistas = usuarios.filter((x) => x.id !== u.id && (delLadoComercial(x) || x.role === 'admin') && (ve === 'todos' || porGerencia(x, gerencia) || extra.includes(x.id)));
  // Los negocios de las personas que ve, solo en los pipelines que ve: los pipelines de sus equipos que ella no ve.
  const faltan = meta.pipelines.filter((p) => !canSeePipeline(u, p) && p.team_id != null)
    .map((p) => ({ p, de: vistas.filter((x) => teamsOf(x).includes(p.team_id!)) })).filter((x) => x.de.length);
  // «Sumar esos pipelines»: se suman al guardar, junto con lo demás (quedan elegidos a mano, como en la columna).
  const [sumar, setSumar] = useState(false);
  const pipesFaltan = faltan.map((x) => `«${x.p.label}»`);
  const guardar = async () => {
    setYendo(true);
    const perfiles = perfilesDe(u);
    const nuevos = bo ? (perfiles.includes('backoffice') ? perfiles : [...perfiles, 'backoffice']) : perfiles.filter((p) => p !== 'backoffice');
    try {
      await http('PATCH', `/users/${u.id}`, { ve, ve_usuarios: extra, gerencia_team: gerencia,
        ...(nuevos.join() !== perfiles.join() ? { perfiles: nuevos.length ? nuevos : ['comercial'] } : {}),
        ...(sumar && faltan.length ? { pipelines: [...meta.pipelines.filter((p) => canSeePipeline(u, p)).map((p) => p.id), ...faltan.map((x) => x.p.id)] } : {}) });
      toast('Guardado'); reload(); onGuardado();
    } catch (e) { toast((e as Error).message, true); setYendo(false); }
  };
  const opcion = (v: Ve, titulo: string, detalle: string) => (
    <label className={`que-ve-op${ve === v ? ' on' : ''}`}>
      <input type="radio" name="que-ve" checked={ve === v} onChange={() => setVe(v)} />
      <span><b>{titulo}</b><span className="muted small">{detalle}</span></span>
    </label>
  );
  return (
    <Modal title={`Qué ve y edita ${u.name}`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancelar</button>
      <button className="btn primary" disabled={yendo} onClick={guardar}>{yendo ? 'Guardando…' : 'Guardar'}</button>
    </>}>
      <div className="que-ve">
        <div className="stack" style={{ gap: 6 }} role="radiogroup" aria-label="Qué ve">
          {opcion('suyo', 'Lo suyo', 'Lo que tiene a su nombre, lo que no tiene propietario (para tomarlo) y lo asociado a eso; y lo de las personas que elijas abajo.')}
          {opcion('todos', 'Lo de todos', 'Todos los contactos, empresas, negocios y pedidos, con sus tareas. Lo de los demás lo ve sin editarlo.')}
        </div>
        <label className={`que-ve-op${bo ? ' on' : ''}`}>
          <input type="checkbox" checked={bo} onChange={(e) => setBo(e.target.checked)} />
          <span><b>Es back office (perfil Back office)</b><span className="muted small">Lo de las personas que elijas abajo lo ve y lo edita como si fuera suyo: les asigna negocios, contactos y pedidos, y carga cosas a su nombre (también encargos de Recorridos). Ve sus números en Inicio.</span></span>
        </label>
        {verLista && <div className="stack" style={{ gap: 6 }}>
          <div className="row" style={{ gap: 8 }}><b className="small grow">{bo ? `Back office de estas personas` : 'Y además, ve lo de estas personas (sin editar)'}</b>
            <input className="input sm" style={{ width: 180 }} placeholder="Buscar…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar personas" /></div>
          <div className="que-ve-lista">
            {grupos.map((g) => {
              const us = g.us.filter(filtra);
              if (!us.length) return null;
              return (
                <div key={g.titulo}>
                  <div className="grp">{g.titulo}</div>
                  {us.map((x) => {
                    const por = porGerencia(x, gerencia);
                    return (
                      <label key={x.id} className={`opt small${por ? ' muted' : ''}`} title={por ? 'Ya lo ve y lo edita por la gerencia de su equipo.' : undefined}>
                        <input type="checkbox" checked={por || extra.includes(x.id)} disabled={por}
                          onChange={(e) => setExtra(e.target.checked ? [...extra, x.id] : extra.filter((i) => i !== x.id))} />
                        <Avatar name={x.name} photo={x.photo_url} />
                        <span className="grow ellipsis">{x.name}{!x.active ? ' (inactivo)' : ''}</span>
                        {por ? <span className="tag">Por la gerencia</span> : <span className="muted">{nombresPerfiles(x)}</span>}
                      </label>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>}
        {faltan.length > 0 && (sumar
          ? <div className="aviso-que-ve ok small">
            <Icon name="check" size={14} />
            <span className="grow">Al guardar, {nombre} ve también {yLista(pipesFaltan)}.</span>
            <button type="button" className="btn sm" onClick={() => setSumar(false)}>Deshacer</button>
          </div>
          : <div className="aviso-que-ve small">
            <Icon name="alert" size={14} />
            <span className="grow">Los negocios se ven solo en los pipelines que ve, y {nombre} no ve {yLista(pipesFaltan)}, donde trabaja{new Set(faltan.flatMap((x) => x.de.map((d) => d.id))).size > 1 ? 'n' : ''} {yLista(nombresCortos([...new Map(faltan.flatMap((x) => x.de).map((x) => [x.id, x])).values()], usuarios))}. De ahí verá sus contactos, empresas y pedidos, pero no sus negocios.</span>
            <button type="button" className="btn sm" onClick={() => setSumar(true)}>Sumar {faltan.length === 1 ? 'ese pipeline' : 'esos pipelines'}</button>
          </div>)}
        <div className="stack que-ve-edita" style={{ gap: 6 }}>
          <label className="field">Gerencia de
            <Select className="input" value={gerencia ?? ''} onChange={(e) => setGerencia(e.target.value ? Number(e.target.value) : null)} aria-label={`Gerencia de: ${u.name}`}>
              <option value="">Ninguno</option>
              {meta.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </Select></label>
          <p className="muted small" style={{ margin: 0 }}>La gerenta de un equipo ve y edita todo lo de ese equipo como si fuera suyo (lo de sus integrantes, los negocios de sus pipelines y los pedidos de su unidad) y se lo puede asignar a cualquiera del equipo.</p>
        </div>
      </div>
    </Modal>
  );
}
type Uso = { registros: Record<ObjectType, number>; tareas_abiertas: number; tokens: number; choferes: number };

// Eliminar un usuario: antes dice qué tiene a su nombre y a quién se le pasa (src/worker/api.ts, DELETE /users/:id).
function EliminarUsuario({ u, onClose, onDone }: { u: UsuarioFila; onClose: () => void; onDone: () => void }) {
  const { meta } = useMeta();
  const toast = useToast();
  const uso = useAsync(() => http<Uso>('GET', `/users/${u.id}/uso`), [u.id]);
  const [a, setA] = useState('');   // '' sin elegir, 'nadie' sin propietario, o el id
  const [yendo, setYendo] = useState(false);
  const cuenta = (n: number, uno: string, varios: string) => `${n.toLocaleString('es-AR')} ${n === 1 ? uno : varios}`;
  const partes = uso.data ? [
    ...(Object.keys(OBJECTS) as ObjectType[]).filter((t) => uso.data!.registros[t]).map((t) => cuenta(uso.data!.registros[t], OBJECTS[t].single.toLowerCase(), OBJECTS[t].plural.toLowerCase())),
    ...(uso.data.tareas_abiertas ? [cuenta(uso.data.tareas_abiertas, 'tarea abierta', 'tareas abiertas')] : []),
  ] : [];
  const tiene = partes.length > 0;
  const listo = !!uso.data && (!tiene || a !== '');
  const receptor = a && a !== 'nadie' ? meta.users.find((x) => x.id === Number(a))?.name : null;
  const eliminar = async () => {
    setYendo(true);
    try {
      await http('DELETE', `/users/${u.id}`, { reasignar_a: a && a !== 'nadie' ? Number(a) : null });
      toast(tiene ? `${u.name} eliminado. Sus registros y tareas ${receptor ? `pasaron a ${receptor}` : 'quedaron sin propietario'}.` : `${u.name} eliminado.`);
      onDone();
    } catch (e) { toast((e as Error).message, true); setYendo(false); }
  };
  return (
    <Modal title={`Eliminar a ${u.name}`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancelar</button>
      <button className="btn danger" disabled={!listo || yendo} onClick={eliminar}>{yendo ? 'Eliminando…' : 'Eliminar'}</button>
    </>}>
      <p style={{ margin: 0 }}>{u.email} deja de entrar al CRM y sale de esta lista y de los desplegables. En el historial, las notas, los mails y las tareas
        hechas sigue figurando su nombre. Si más adelante lo agregás de nuevo con el mismo mail, vuelve.</p>
      {uso.loading && <p className="muted small" style={{ margin: 0 }}>Viendo qué tiene a su nombre…</p>}
      {uso.error && <p className="small danger-text" style={{ margin: 0 }}>{String(uso.error)}</p>}
      {uso.data && (tiene ? <>
        <p style={{ margin: 0 }}>Tiene a su nombre {partes.length > 1 ? `${partes.slice(0, -1).join(', ')} y ${partes[partes.length - 1]}` : partes[0]}.</p>
        <label className="field">¿A quién se los pasamos?
          <Select className="input" value={a} onChange={(e) => setA(e.target.value)}>
            <option value="">Elegir…</option>
            {meta.users.filter((x) => x.active && !x.deleted_at && x.id !== u.id).map((x) => <option key={x.id} value={x.id}>{userOption(x)}</option>)}
            <option value="nadie">Nadie (quedan sin propietario)</option>
          </Select></label>
      </> : <p className="muted" style={{ margin: 0 }}>No tiene registros ni tareas abiertas a su nombre.</p>)}
      {!!uso.data?.tokens && <p className="small muted" style={{ margin: 0 }}>También se revocan sus {cuenta(uso.data.tokens, 'token', 'tokens')} de integraciones (Claude, API…).</p>}
      {!!uso.data?.choferes && <p className="small muted" style={{ margin: 0 }}>{cuenta(uso.data.choferes, 'link de chofer creado por', 'links de choferes creados por')} {u.name} {uso.data.choferes === 1 ? 'sigue' : 'siguen'} andando:
        {' '}{uso.data.choferes === 1 ? 'pasa' : 'pasan'} a {receptor ?? 'vos'}.</p>}
    </Modal>
  );
}

function Properties() {
  const { meta, reload } = useMeta();
  const [type, setType] = useState<ObjectType>('deal');
  const [edit, setEdit] = useState<Property | 'new' | null>(null);
  const [f, setF] = useState('');
  const todas = propsOf(meta, type);
  const visibles = filtrarPorTexto(todas, f, (p) => [p.label, p.name, p.group_name]);
  const { filas: list, orden, setOrden } = useOrden(visibles, {
    etiqueta: (p) => p.label, nombre: (p) => p.name, tipo: (p) => TYPES.find(([k]) => k === p.type)?.[1] ?? p.type,
    grupo: (p) => p.group_name, opciones: (p) => p.options.length || null, alta: (p) => !!p.in_create_form,
  }, null, 'propiedades');
  return (
    <>
      <div className="toolbar">
        <Select className="input" style={{ width: 180 }} value={type} onChange={(e) => setType(e.target.value as ObjectType)}>{(Object.keys(OBJECTS) as ObjectType[]).map((t) => <option key={t} value={t}>{OBJECTS[t].plural}</option>)}</Select>
        <div className="search" style={{ maxWidth: 260 }}><Icon name="search" /><input className="input" placeholder="Buscar propiedad…" value={f} onChange={(e) => setF(e.target.value)} aria-label="Buscar propiedades" /></div>
        <span className="grow" /><button className="btn primary" onClick={() => setEdit('new')}>Crear propiedad</button>
      </div>
      <div className="table-wrap tabla-alta"><table className="grid">
        <thead><tr>
          <ThCol col="etiqueta" orden={orden} onOrden={setOrden}>Etiqueta</ThCol><ThCol col="nombre" orden={orden} onOrden={setOrden}>Nombre interno</ThCol>
          <ThCol col="tipo" orden={orden} onOrden={setOrden}>Tipo</ThCol><ThCol col="grupo" orden={orden} onOrden={setOrden}>Grupo</ThCol>
          <ThCol col="opciones" orden={orden} onOrden={setOrden} num>Opciones</ThCol><ThCol col="alta" orden={orden} onOrden={setOrden}>En el alta</ThCol>
        </tr></thead>
        <tbody>{!list.length && <tr><td colSpan={6} className="vacio-tabla muted">{f.trim() ? `Ninguna propiedad con «${f.trim()}».` : 'No hay propiedades.'}</td></tr>}
          {list.map((p) => (
          <tr key={p.name} className={p.read_only ? undefined : 'fila-clic'} {...(p.read_only ? {} : filaClic(() => setEdit(p)))}>
            <td>{p.label}{p.system ? <span className="tag" style={{ marginLeft: 6 }}>sistema</span> : null}</td>
            <td className="muted small">{p.name}</td><td>{TYPES.find(([k]) => k === p.type)?.[1] ?? p.type}</td><td>{p.group_name}</td>
            <td className="small numcell">{p.options.length || ''}</td><td>{p.in_create_form ? 'Sí' : ''}</td>
          </tr>
        ))}</tbody>
      </table></div>
      <BarraPie onRecargar={reload} total={totalTexto(visibles.length, todas.length, 'propiedad', 'propiedades')} />
      {edit && <PropertyEditor type={type} prop={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </>
  );
}

function PropertyEditor({ type, prop, onClose, onSaved }: { type: ObjectType; prop: Property | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ label: prop?.label ?? '', type: prop?.type ?? 'string', group_name: prop?.group_name ?? 'Información', description: prop?.description ?? '', in_create_form: !!prop?.in_create_form, required: !!prop?.required });
  // Las opciones que ya existían conservan su valor interno aunque se les cambie la etiqueta (los registros lo tienen
  // guardado); las nuevas toman como valor la etiqueta completa mientras se escribe.
  const [opts, setOpts] = useState<Array<Option & { nueva?: boolean }>>(prop?.options ?? []);
  const setLabel = (i: number, label: string) => setOpts(opts.map((x, j) => (j === i ? { ...x, label, value: x.nueva || !prop ? label.trim() : x.value } : x)));
  const moveOpt = (i: number, d: number) => setOpts((os) => { const n = [...os]; [n[i], n[i + d]] = [n[i + d], n[i]]; return n; });
  const save = async (archived = false) => {
    const options = opts.map(({ value, label }) => ({ value, label: label.trim() }));
    if (['enum', 'multienum'].includes(f.type) && !archived) {
      if (options.some((o) => !o.value || !o.label)) { toast('Hay una opción sin etiqueta.', true); return; }
      const rep = options.find((o, i) => options.findIndex((x) => x.value === o.value) !== i);
      if (rep) { toast(`La opción «${rep.label}» está repetida.`, true); return; }
    }
    try {
      if (prop) await http('PATCH', `/properties/${type}/${prop.name}`, { ...f, options, archived });
      else await http('POST', `/properties/${type}`, { ...f, options });
      toast(archived ? 'Propiedad archivada' : 'Propiedad guardada');
      onSaved();
    } catch (e) { toast((e as Error).message, true); }
  };
  return (
    <Modal title={prop ? `Editar «${prop.label}»` : 'Nueva propiedad'} onClose={onClose} footer={<>
      {prop && !prop.system && <button className="btn danger" onClick={() => confirm('¿Archivar la propiedad? Los valores quedan guardados.') && save(true)}>Archivar</button>}
      <span className="grow" /><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" onClick={() => save()}>Guardar</button>
    </>}>
      <label className="field">Etiqueta<input className="input" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} /></label>
      <label className="field">Tipo<Select className="input" disabled={!!prop} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></label>
      <label className="field">Grupo<input className="input" value={f.group_name} onChange={(e) => setF({ ...f, group_name: e.target.value })} /></label>
      <label className="field">Descripción<input className="input" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
      <label className="row small"><input type="checkbox" checked={f.in_create_form} onChange={(e) => setF({ ...f, in_create_form: e.target.checked })} />Mostrar en el formulario de alta</label>
      <label className="row small"><input type="checkbox" checked={f.required} onChange={(e) => setF({ ...f, required: e.target.checked })} />Obligatoria</label>
      {['enum', 'multienum'].includes(f.type) && (
        <div className="stack">
          <b className="small">Opciones</b>
          {opts.map((o, i) => (
            <div key={i} className="row">
              <input className="input" placeholder="Etiqueta" value={o.label} onChange={(e) => setLabel(i, e.target.value)} />
              <span className="small muted ellipsis" style={{ width: 160 }} title={`Valor interno: ${o.value}`}>{o.value}</span>
              <button className="btn ghost sm" disabled={i === 0} title="Subir" aria-label={`Subir ${o.label}`} onClick={() => moveOpt(i, -1)}>↑</button>
              <button className="btn ghost sm" disabled={i === opts.length - 1} title="Bajar" aria-label={`Bajar ${o.label}`} onClick={() => moveOpt(i, 1)}>↓</button>
              <button className="btn ghost sm icon" title="Quitar" aria-label={`Quitar ${o.label}`} onClick={() => setOpts(opts.filter((_, j) => j !== i))}><Icon name="x" size={14} /></button>
            </div>
          ))}
          <button className="btn ghost sm agregar" style={{ alignSelf: 'flex-start' }} onClick={() => setOpts([...opts, { value: '', label: '', nueva: true }])}><Icon name="plus" size={14} />Opción</button>
          <span className="small muted">El orden de las opciones es el de las columnas del tablero. Quitar una opción no cambia los registros que ya la tienen.</span>
        </div>
      )}
    </Modal>
  );
}

type StageDraft = Stage & { _new?: boolean };

// Pipelines como en HubSpot: etapas (orden, probabilidad, tipo), lo que pide cada etapa, tarea automática,
// reglas del pipeline, datos de las tarjetas del tablero y de «Acerca de este negocio».
function Pipelines() {
  const { meta, reload } = useMeta();
  const toast = useToast();
  const [selId, setSelId] = useState<string | null>(meta.pipelines[0]?.id ?? null);
  const [draft, setDraft] = useState<(Omit<Pipeline, 'stages'> & { stages: StageDraft[] }) | null>(null);
  const [removed, setRemoved] = useState<Array<{ id: string; label: string; move_to: string }>>([]);
  const [creating, setCreating] = useState(false);
  const dealProps = propsOf(meta, 'deal').filter((p) => !p.read_only);
  const propOpts = dealProps.map((p) => ({ value: p.name, label: p.label }));
  useEffect(() => {
    const p = meta.pipelines.find((x) => x.id === selId);
    setDraft(p ? JSON.parse(JSON.stringify(p)) : null);
    setRemoved([]);
  }, [selId, meta]);
  if (!draft) return null;
  const rules = draft.config.rules ?? {};
  const setRules = (patch: Partial<NonNullable<typeof rules>>) => setDraft({ ...draft, config: { ...draft.config, rules: { ...rules, ...patch } } });
  const setStage = (i: number, patch: Partial<StageDraft>) => setDraft({ ...draft, stages: draft.stages.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const moveStage = (i: number, d: number) => {
    const st = [...draft.stages];
    [st[i], st[i + d]] = [st[i + d], st[i]];
    setDraft({ ...draft, stages: st });
  };
  const removeStage = (i: number) => {
    const st = draft.stages[i];
    const rest = draft.stages.filter((_, j) => j !== i);
    if (!st._new) setRemoved([...removed, { id: st.id, label: st.label, move_to: (rest[Math.max(0, i - 1)] ?? rest[0]).id }]);
    setDraft({ ...draft, stages: rest });
  };
  const save = async () => {
    try {
      await http('PUT', `/pipelines/${draft.id}`, {
        label: draft.label, team_id: draft.team_id, config: draft.config,
        stages: draft.stages.map((s) => ({ id: s._new ? undefined : s.id, label: s.label, probability: s.probability, is_closed: !!s.is_closed, is_won: !!s.is_won, config: s.config ?? {} })),
        remove: removed.map((r) => ({ id: r.id, move_to: r.move_to })),
      });
      toast('Pipeline guardado');
      await reload();
    } catch (e) { toast((e as Error).message, true); }
  };
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row wrap">
        <Select className="input" style={{ width: 300 }} value={selId ?? ''} onChange={(e) => setSelId(e.target.value)} aria-label="Pipeline">
          {meta.pipelines.map((p) => <option key={p.id} value={p.id}>{p.label}{p.team_id ? ` · ${meta.teams.find((t) => t.id === p.team_id)?.name ?? ''}` : ''}</option>)}
        </Select>
        <button className="btn ghost sm agregar" onClick={() => setCreating(true)}><Icon name="plus" size={14} />Crear pipeline</button>
        <span className="grow" />
        <button className="btn danger" onClick={async () => {
          if (!confirm(`¿Borrar el pipeline «${draft.label}»? Solo se puede si no tiene negocios.`)) return;
          try { await http('DELETE', `/pipelines/${draft.id}`); toast('Pipeline borrado'); await reload(); setSelId(meta.pipelines.find((p) => p.id !== draft.id)?.id ?? null); }
          catch (e) { toast((e as Error).message, true); }
        }}>Borrar pipeline</button>
        <button className="btn primary" onClick={save}>Guardar cambios</button>
      </div>

      <div className="grid-2">
        <div className="panel"><div className="panel-head"><h2>General</h2></div><div className="panel-body stack">
          <label className="field">Nombre<input className="input" value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} /></label>
          <label className="field">Equipo (arranca en este pipeline)<Select className="input" value={draft.team_id ?? ''} onChange={(e) => setDraft({ ...draft, team_id: e.target.value ? Number(e.target.value) : null })}>
            <option value="">Ninguno</option>{meta.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></label>
          <div className="field">Quién lo ve
            <div className="row wrap">
              <label className="row small" style={{ fontWeight: 400 }}><input type="radio" name="vis" checked={!draft.config.visible_teams?.length} onChange={() => setDraft({ ...draft, config: { ...draft.config, visible_teams: [] } })} />Todos</label>
              <label className="row small" style={{ fontWeight: 400 }}><input type="radio" name="vis" checked={!!draft.config.visible_teams?.length} onChange={() => setDraft({ ...draft, config: { ...draft.config, visible_teams: draft.team_id ? [draft.team_id] : meta.teams.slice(0, 1).map((t) => t.id) } })} />Solo estos equipos</label>
            </div>
            {!!draft.config.visible_teams?.length && <MultiPick options={meta.teams.map((t) => ({ value: String(t.id), label: t.name }))} values={draft.config.visible_teams.map(String)} onChange={(v) => setDraft({ ...draft, config: { ...draft.config, visible_teams: v.map(Number) } })} />}
            <span className="small muted" style={{ fontWeight: 400 }}>Lo ven: {draft.config.visible_teams?.length
              ? meta.users.filter((u) => u.active && canSeePipeline(u, draft as unknown as Pipeline)).map((u) => u.name).join(', ')
              : 'todos los usuarios'}. Los administradores ven siempre todos los pipelines.</span>
          </div>
          <label className="field">Datos de las tarjetas del tablero<MultiPick options={propOpts} values={draft.config.card_props ?? ['amount', 'closedate']} onChange={(v) => setDraft({ ...draft, config: { ...draft.config, card_props: v } })} /></label>
          <label className="field">«Acerca de este negocio» en la ficha<MultiPick options={propOpts} values={draft.config.key_props ?? []} onChange={(v) => setDraft({ ...draft, config: { ...draft.config, key_props: v } })} /></label>
          <span className="small muted">Si no elegís nada, se usan los datos de siempre.</span>
        </div></div>
        <div className="panel"><div className="panel-head"><h2>Reglas</h2></div><div className="panel-body stack">
          <label className="row"><input type="checkbox" checked={!!rules.no_skip} onChange={(e) => setRules({ no_skip: e.target.checked })} />No saltear etapas (hay que pasar por cada etapa abierta)</label>
          <label className="row"><input type="checkbox" checked={!!rules.no_backward} onChange={(e) => setRules({ no_backward: e.target.checked })} />No volver a una etapa anterior ni reabrir negocios cerrados</label>
          <label className="row"><input type="checkbox" checked={!!rules.require_company} onChange={(e) => setRules({ require_company: e.target.checked })} />El negocio tiene que tener una empresa asociada</label>
          <label className="field">Los negocios se crean solo en<MultiPick options={draft.stages.filter((s) => !s._new).map((s) => ({ value: s.id, label: s.label }))} values={rules.create_stages ?? []} onChange={(v) => setRules({ create_stages: v })} /></label>
          <span className="small muted">Vacío = en cualquier etapa. Los administradores pueden saltear las reglas de movimiento (como en HubSpot); los datos obligatorios de cada etapa valen para todos.</span>
        </div></div>
      </div>

      <div className="panel"><div className="panel-head"><h2>Etapas</h2>
        <button className="btn ghost sm agregar" onClick={() => setDraft({ ...draft, stages: [...draft.stages.filter((s) => !s.is_closed), { id: `nueva-${Date.now()}`, _new: true, pipeline_id: draft.id, label: 'Nueva etapa', display_order: 0, probability: 0.5, is_closed: 0, is_won: 0, config: {} }, ...draft.stages.filter((s) => s.is_closed)] })}><Icon name="plus" size={14} />Etapa</button></div>
        <div className="table-wrap" style={{ border: 0, overflow: 'visible' }}><table className="grid" data-sin-orden="las etapas van en el orden del embudo y se mueven con ↑ ↓">
          <thead><tr><th className="nosort" /><th className="nosort">Etapa</th><th className="nosort">Probabilidad</th><th className="nosort">Tipo</th><th className="nosort">Para entrar pide</th><th className="nosort" title="Se pregunta al entrar a la etapa, pero se puede seguir sin completarlo">Pregunta (opcional)</th><th className="nosort">Tarea automática al entrar</th><th className="nosort" /></tr></thead>
          <tbody>{draft.stages.map((s, i) => (
            <tr key={s.id}>
              <td style={{ whiteSpace: 'nowrap' }}><button className="btn ghost sm" disabled={i === 0} onClick={() => moveStage(i, -1)} aria-label="Subir">↑</button><button className="btn ghost sm" disabled={i === draft.stages.length - 1} onClick={() => moveStage(i, 1)} aria-label="Bajar">↓</button></td>
              <td><input className="input" style={{ minWidth: 200 }} value={s.label} onChange={(e) => setStage(i, { label: e.target.value })} /></td>
              <td><input className="input num" style={{ width: 80 }} type="number" min={0} max={100} value={Math.round(s.probability * 100)} onChange={(e) => setStage(i, { probability: Number(e.target.value) / 100 })} /></td>
              <td><Select className="input" style={{ width: 120 }} value={s.is_closed ? (s.is_won ? 'won' : 'lost') : 'open'} onChange={(e) => setStage(i, { is_closed: e.target.value === 'open' ? 0 : 1, is_won: e.target.value === 'won' ? 1 : 0, probability: e.target.value === 'won' ? 1 : e.target.value === 'lost' ? 0 : s.probability })}>
                <option value="open">Abierta</option><option value="won">Ganada</option><option value="lost">Perdida</option></Select></td>
              <td style={{ minWidth: 220, overflow: 'visible' }}><MultiPick options={propOpts} values={s.config?.required_props ?? []} onChange={(v) => setStage(i, { config: { ...s.config, required_props: v } })} /></td>
              <td style={{ minWidth: 200, overflow: 'visible' }}><MultiPick options={propOpts} values={s.config?.ask_props ?? []} onChange={(v) => setStage(i, { config: { ...s.config, ask_props: v } })} /></td>
              <td style={{ minWidth: 300 }}><div className="row">
                <input className="input" placeholder="Ej.: Seguimiento de {negocio}" value={s.config?.task?.subject ?? ''} onChange={(e) => setStage(i, { config: { ...s.config, task: e.target.value ? { ...(s.config?.task ?? {}), subject: e.target.value } : null } })} />
                <input className="input num" style={{ width: 70 }} type="number" min={0} title="Vence en días hábiles" value={s.config?.task?.due_days ?? 1} disabled={!s.config?.task?.subject} onChange={(e) => setStage(i, { config: { ...s.config, task: { ...(s.config?.task ?? { subject: '' }), due_days: Number(e.target.value) } } })} />
                <span className="small muted">días hábiles</span>
              </div></td>
              <td><button className="btn ghost sm danger" disabled={draft.stages.filter((x) => !x.is_closed).length <= 1 && !s.is_closed} onClick={() => removeStage(i)}>Borrar</button></td>
            </tr>
          ))}</tbody>
        </table></div>
        {removed.length > 0 && <div className="panel-body stack">
          <b className="small">Etapas que se borran al guardar</b>
          {removed.map((r, i) => (
            <div key={r.id} className="row small">«{r.label}»: si tiene negocios, pasan a
              <Select className="input sm" style={{ width: 240 }} value={r.move_to} onChange={(e) => setRemoved(removed.map((x, j) => (j === i ? { ...x, move_to: e.target.value } : x)))}>
                {draft.stages.filter((s) => !s._new).map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </Select>
              <button className="btn ghost sm" onClick={() => { const st = meta.pipelines.find((p) => p.id === draft.id)!.stages.find((x) => x.id === r.id)!; setRemoved(removed.filter((_, j) => j !== i)); setDraft({ ...draft, stages: [...draft.stages, st] }); }}>No borrar</button>
            </div>
          ))}
        </div>}
        <div className="panel-body small muted">En la tarea automática, {'{negocio}'} se reemplaza por el nombre del negocio. Se le asigna al propietario del negocio.</div>
      </div>
      {creating && <NewPipeline onClose={() => setCreating(false)} onCreated={async (id) => { setCreating(false); await reload(); setSelId(id); }} />}
    </div>
  );
}

function NewPipeline({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { meta } = useMeta();
  const toast = useToast();
  const [f, setF] = useState({ label: '', team_id: '', copy_from: '' });
  return (
    <Modal title="Crear pipeline" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancelar</button>
      <button className="btn primary" disabled={!f.label.trim()} onClick={async () => {
        try {
          const r = await http<{ id: string }>('POST', '/pipelines', { label: f.label, team_id: f.team_id ? Number(f.team_id) : null, copy_from: f.copy_from || undefined });
          toast('Pipeline creado'); onCreated(r.id);
        } catch (e) { toast((e as Error).message, true); }
      }}>Crear</button>
    </>}>
      <label className="field">Nombre<input className="input" autoFocus value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder="Ej.: Licitaciones" /></label>
      <label className="field">Equipo<Select className="input" value={f.team_id} onChange={(e) => setF({ ...f, team_id: e.target.value })}>
        <option value="">Ninguno</option>{meta.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></label>
      <label className="field">Etapas<Select className="input" value={f.copy_from} onChange={(e) => setF({ ...f, copy_from: e.target.value })}>
        <option value="">Etapas básicas (oportunidad, cotización, negociación, ganado, perdido)</option>
        {meta.pipelines.map((p) => <option key={p.id} value={p.id}>Copiar de «{p.label}» (etapas y reglas)</option>)}</Select></label>
    </Modal>
  );
}

// Pedidos: ClickUp (estado, cada 10 minutos) y Finnegans (facturas, cada hora). Solo leen; acá se ve cómo vienen.
interface SyncState { configured: boolean; at?: string; error?: string | null; creados?: number; actualizados?: number; pendientes?: number; leyendo_lista?: boolean; revisados?: number; facturas?: number; pdf_pendientes?: number }
function Pedidos() {
  const toast = useToast();
  const st = useAsync(() => http<{ clickup: SyncState; finnegans: SyncState; remitos?: { configured: boolean; sin_leer: number | null; revisar: number | null; leidos: number | null; at: string | null } }>('GET', '/integrations/pedidos'), []);
  const [busy, setBusy] = useState('');
  const go = async (what: string, path: string, body?: unknown) => {
    setBusy(what);
    try { const r = await http<SyncState & { skipped?: string }>('POST', path, body ?? {}); toast(r.skipped ?? (r.error ? `Error: ${r.error}` : 'Listo')); st.reload(); }
    catch (e) { toast((e as Error).message, true); } finally { setBusy(''); }
  };
  const c = st.data?.clickup;
  const f = st.data?.finnegans;
  const r = st.data?.remitos;
  const when = (s?: SyncState) => (s?.at ? fmtDate(s.at, true) : 'nunca');
  return (
    <div className="panel"><div className="panel-head"><h2>Pedidos: ClickUp y Finnegans</h2></div><div className="panel-body stack small">
      <p style={{ margin: 0 }}>Los pedidos salen de la lista PEC de ClickUp: cada PDV nuevo crea su pedido y su estado se mueve solo según los artículos. Antes de producción lo mueven las vendedoras y el backoffice: «Pedido confirmado», «$ Pendiente de Anticipo» (Formas Shop y No Estrés), «Pendiente Boceto Digital» y «Listo para producción». Cuando la factura de Finnegans tiene CAE se adjunta sola. Los remitos llegan de ClickUp (cuando los suben al entregar), de la app del chofer y de la ficha del pedido; Claude los lee y el pedido sabe qué falta entregar. ClickUp y Finnegans solo se leen.</p>
      <div className="row wrap">
        <b style={{ width: 90 }}>ClickUp</b>
        {c?.configured ? <span className="grow">Última vez: {when(c)}{c.at ? ` · ${c.creados ?? 0} creados, ${c.actualizados ?? 0} actualizados${c.pendientes ? `, ${c.pendientes} PDV para las próximas corridas` : ''}${c.leyendo_lista ? ' · todavía leyendo la lista' : ''}` : ''}{c.error ? <span className="danger-text"> · {c.error}</span> : null}</span>
          : <span className="grow muted">Falta el secreto CLICKUP_TOKEN en el repo (se carga en el próximo despliegue).</span>}
        <button className="btn sm" disabled={!c?.configured || !!busy} onClick={() => go('cu', '/integrations/clickup/sync')}>{busy === 'cu' ? 'Sincronizando…' : 'Sincronizar ahora'}</button>
        <button className="btn sm ghost" disabled={!c?.configured || !!busy} onClick={() => go('cufull', '/integrations/clickup/sync', { full: true })} title="Revisa todos los PDV abiertos y los entregados de los últimos 45 días">Revisar todo</button>
      </div>
      <div className="row wrap">
        <b style={{ width: 90 }}>Finnegans</b>
        {f?.configured ? <span className="grow">Última vez: {when(f)}{f.at ? ` · ${f.revisados ?? 0} pedidos revisados, ${f.facturas ?? 0} facturas nuevas` : ''}{f.pdf_pendientes ? ` · ${f.pdf_pendientes} PDF por bajar` : ''}{f.error ? <span className="danger-text"> · {f.error}</span> : null}</span>
          : <span className="grow muted">Faltan los secretos FINNEGANS_CLIENT_ID y FINNEGANS_CLIENT_SECRET en el repo.</span>}
        <button className="btn sm" disabled={!f?.configured || !!busy} onClick={() => go('fin', '/integrations/finnegans/sync')}>{busy === 'fin' ? 'Buscando…' : 'Buscar facturas ahora'}</button>
      </div>
      <PedidosAMano />
      {/* Lectura de remitos con la API de Claude (src/worker/remitos.ts). */}
      <div className="row wrap">
        <b style={{ width: 90 }}>Remitos</b>
        {r?.configured ? <span className="grow">Lectura con Claude conectada · {r.leidos ?? 0} leídos{r.at ? ` (el último ${fmtDate(r.at, true)})` : ''} · {r.sin_leer ?? 0} sin leer · {r.revisar ?? 0} para revisar en <Link to="/entregas">Entregas</Link></span>
          : <span className="grow muted">Falta el secreto ANTHROPIC_API_KEY en el repo: los remitos se guardan, pero no se leen ni cuentan para la entrega.</span>}
        <button className="btn sm" disabled={!r?.configured || !!busy} onClick={() => go('rem', '/integrations/remitos/leer')}>{busy === 'rem' ? 'Leyendo…' : 'Leer pendientes'}</button>
      </div>
    </div></div>
  );
}

// «Crear pedidos a mano» (src/worker/pedidosAMano.ts, 18/12/2026): los pedidos vienen de Finnegans. Apagada, nadie los crea
// (pantalla, importar, clonar, API ni Claude); prendida, solo los administradores. Lo automático sigue igual.
function PedidosAMano() {
  const toast = useToast();
  const { meta, reload } = useMeta();
  const st = useAsync(() => http<{ prendida: boolean; modo: string }>('GET', '/config/pedidos-a-mano'), []);
  const [busy, setBusy] = useState(false);
  const admin = meta.me.role === 'admin';
  const cambiar = async (prendida: boolean) => {
    setBusy(true);
    try { await http('PUT', '/config/pedidos-a-mano', { prendida }); toast(prendida ? 'Los administradores pueden crear pedidos a mano' : 'Nadie crea pedidos a mano: vienen de Finnegans'); st.reload(); reload(); }
    catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
  };
  return (
    <div className="row wrap">
      <b style={{ width: 90 }}>A mano</b>
      <label className="row grow" title="Los pedidos vienen de Finnegans. Apagada, nadie crea pedidos en el Hub (ni importa ni clona, ni por la API ni por Claude). Prendida, solo los administradores. Traer pedidos y la lectura de Finnegans siguen igual.">
        <input type="checkbox" disabled={!admin || busy || !st.data} checked={!!st.data?.prendida} onChange={(e) => cambiar(e.target.checked)} />
        Crear pedidos a mano (solo administradores)
        <span className="muted">· {st.data?.prendida ? 'prendida' : 'apagada: los pedidos vienen de Finnegans'}</span>
      </label>
    </div>
  );
}

// Dónde se guardan los bocetos de producción: una unidad compartida (o carpeta) de Drive de Formas, y el usuario con el que
// entra el CRM (necesita el permiso de Drive en la delegación de la cuenta de servicio).
// Responsable de Producción automático (produccionAsignar.ts, pedido de Rodrigo del 18/12/2026): a quién queda asignado
// solo el PDV de cada unidad apenas entra a Producción (desde el 21/12/2026; antes, al pasar a Listo). Una vez por PDV: reasignarlo o sacarle la
// asignación después no se pisa. Completar los de antes que siguen sin nadie es de administradores.
const UNIDADES_ASIGNAR: Array<[string, string]> = [['FORMAS SHOP', 'Formas Shop'], ['NO ESTRÉS', 'NoEstres'], ['CORPORATE', 'Corporate'], ['MERCADO LIBRE', 'Mercado Libre']];
type EstadoAsignar = { por_unidad: Record<string, number | null>; desde: string | null; responsables: Array<{ id: number; name: string }>;
  sin_asignar: Array<{ record_id: number; npdv: string | null; unidad: string | null; anterior: boolean }>;
  ultimas: Array<{ record_id: number; npdv: string | null; resultado: string; at: string; responsable: string | null }> };
function ProduccionAsignar() {
  const toast = useToast();
  const { meta } = useMeta();
  const est = useAsync(() => http<EstadoAsignar>('GET', '/produccion/asignar'), []);
  const [busy, setBusy] = useState(false);
  const d = est.data;
  const cambiar = async (unidad: string, v: string) => {
    try { await http('PUT', '/produccion/asignar', { por_unidad: { [unidad]: v ? Number(v) : null } }); est.reload(); toast('Guardado'); } catch (e) { toast((e as Error).message, true); }
  };
  const faltan = d?.sin_asignar ?? [];
  return (
    <div className="panel"><div className="panel-head"><h2>Producción: responsable automático</h2></div>
      <div className="panel-body stack small">
        <p style={{ margin: 0 }}>Apenas el PDV de un pedido entra a Producción, queda asignado solo a esta persona (y sus productos sin nadie). Pasa una vez por PDV: si después lo reasignan o le sacan la asignación, queda así. Si el PDV ya tenía a alguien, no se toca.</p>
        {est.error && <span className="muted">{est.error}</span>}
        {d && <div className="stack" style={{ gap: 6 }}>{UNIDADES_ASIGNAR.map(([u, l]) => (
          <label key={u} className="row" style={{ gap: 8 }}><span style={{ width: 120 }}>{l}</span>
            <Select style={{ width: 240 }} value={d.por_unidad[u] ?? ''} onChange={(e) => cambiar(u, e.target.value)} aria-label={`Responsable de ${l}`}>
              <option value="">Nadie (queda sin asignar)</option>
              {d.responsables.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </Select></label>))}</div>}
        {d && (faltan.length
          ? <div className="row" style={{ gap: 8 }}><span>{faltan.length === 1 ? '1 PDV abierto sigue' : `${faltan.length} PDV abiertos siguen`} sin nadie: {faltan.slice(0, 8).map((f) => f.npdv ?? f.record_id).join(', ')}{faltan.length > 8 ? '…' : ''}.</span>
            {meta.me.role === 'admin' && <button className="btn sm" disabled={busy} onClick={async () => {
              if (!confirm(`¿Asignar ya ${faltan.length === 1 ? 'ese PDV' : `esos ${faltan.length} PDV`} a la responsable de su unidad?`)) return;
              setBusy(true);
              try { const r = await http<{ asignados: number }>('POST', '/produccion/asignar/completar', {}); toast(`${r.asignados} asignado${r.asignados === 1 ? '' : 's'}`); est.reload(); } catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
            }}>Completar los que faltan</button>}</div>
          : <span className="muted">No hay PDV abiertos sin asignar.</span>)}
      </div>
    </div>
  );
}

function BocetosDrive() {
  const toast = useToast();
  const cfg = useAsync(() => http<{ carpeta: string | null; usuario: string | null; cuenta_de_servicio: boolean }>('GET', '/integrations/bocetos'), []);
  const [f, setF] = useState<{ carpeta: string; usuario: string } | null>(null);
  const v = f ?? { carpeta: cfg.data?.carpeta ?? '', usuario: cfg.data?.usuario ?? '' };
  return (
    <div className="panel"><div className="panel-head"><h2>Bocetos en Drive</h2>
      {cfg.data?.carpeta && cfg.data.usuario ? <span className="tag ok">Configurado</span> : <span className="tag warn">Sin configurar</span>}</div>
      <div className="panel-body stack">
        <p className="small muted" style={{ margin: 0 }}>Los bocetos de producción (PDF o fotos) se guardan en una unidad compartida de Drive, con una carpeta por
          empresa y, adentro, una por pedido o negocio. Pegá el link de la unidad compartida (o de una carpeta) y el mail con el que entra el CRM, que tiene que
          poder editar ahí.{!cfg.data?.cuenta_de_servicio && ' Falta la cuenta de servicio de Google (GOOGLE_SA_JSON).'}</p>
        <div className="row wrap">
          <input className="input" style={{ width: 380 }} placeholder="Link de la unidad compartida o carpeta de Drive" value={v.carpeta} onChange={(e) => setF({ ...v, carpeta: e.target.value })} />
          <input className="input" style={{ width: 260 }} placeholder="Mail con el que entra (ej. rodrigo.mateus@…)" value={v.usuario} onChange={(e) => setF({ ...v, usuario: e.target.value })} />
          <button className="btn primary" disabled={!f} onClick={async () => {
            try { await http('PUT', '/integrations/bocetos', v); toast('Carpeta de bocetos guardada'); setF(null); cfg.reload(); } catch (e) { toast((e as Error).message, true); }
          }}>Guardar</button>
          <button className="btn" disabled={!!f || !cfg.data?.carpeta} onClick={async () => {
            try {
              const r = await http<{ ok: boolean; carpeta: string | null; unidad_compartida: boolean; error: string | null }>('GET', '/integrations/bocetos/probar');
              toast(r.ok ? `Anda: el CRM puede guardar en «${r.carpeta}»${r.unidad_compartida ? ' (unidad compartida)' : ''}.` : r.error ?? 'No anda.', !r.ok);
            } catch (e) { toast((e as Error).message, true); }
          }}>Probar acceso</button>
        </div>
      </div>
    </div>
  );
}

function Integrations() {
  const toast = useToast();
  const tokens = useAsync(() => http<Array<{ id: number; name: string; source: string; created_at: string; last_used_at: string | null; revoked: number; user_id: number; user_name: string }>>('GET', '/tokens'), []);
  const [fresh, setFresh] = useState<{ token: string; source: string } | null>(null);
  const [f, setF] = useState({ name: '', source: 'mcp' });
  const origin = window.location.origin;
  const [qt, setQt] = useState('');
  const todosTokens = tokens.data ?? [];
  const tokensVisibles = filtrarPorTexto(todosTokens, qt, (t) => [t.name, t.source, t.user_name]);
  const { filas: filasTokens, orden, setOrden } = useOrden(tokensVisibles, {
    nombre: (t) => t.name, tipo: (t) => t.source, usuario: (t) => t.user_name, creado: (t) => t.created_at, uso: (t) => t.last_used_at,
    estado: (t) => (t.revoked ? 'Revocado' : 'Activo'),
  }, null, 'tokens');
  return (
    <div className="stack" style={{ gap: 16 }}>
      {tieneOperaciones && <><Pedidos />
      <ProduccionAsignar />
      <BocetosDrive /></>}
      <Gmail />
      <Calendario />
      {tieneOperaciones && <><DarwinActividad />
      <StpIntegracion />
      <LinkedinIntegracion />
      <MensajesCliente />
      <FotosResena /></>}
      <OutboundHooks />
      <div className="panel"><div className="panel-head"><h2>Claude (MCP)</h2></div><div className="panel-body stack">
        <p style={{ margin: 0 }}>Para que Claude y Cowork lean y actualicen el CRM: creá un token de tipo «Claude (MCP)» y cargá esta URL como conector personalizado en claude.ai (Configuración → Conectores → Agregar conector personalizado):</p>
        <code className="panel panel-body small">{origin}/mcp/&lt;token&gt;</code>
        <p className="muted small" style={{ margin: 0 }}>Herramientas: buscar, traer ficha con actividad, crear, actualizar, alta inteligente (contacto + empresa + negocio), asociar, registrar actividad, crear y listar tareas, combinar duplicados, reportes, propiedades, pipelines y usuarios. Todo queda en el historial con origen «mcp».</p>
      </div></div>
      <div className="panel"><div className="panel-head"><h2>Webhooks y API</h2></div><div className="panel-body stack small">
        {tieneOperaciones && <div><b>Darwin (WhatsApp, hoy por Pipedream):</b> <code>POST {origin}/hooks/darwin</code> con <code>Authorization: Bearer &lt;token&gt;</code>. Arma el negocio «Nombre - Producto - Cantidad - Darwin» en Formas Shop (Inbound) / Lead calificado.</div>}
        <div><b>Prospección por LinkedIn (reemplaza a Zapier):</b> <code>POST {origin}/hooks/linkedin</code> con el lead (URL del perfil, nombre, empresa, cargo). No duplica el mismo perfil.</div>
        <div><b>Cualquier otra integración:</b> <code>POST {origin}/hooks/bundle</code> con {'{ contact, company, deal, note, task, owner_email }'}. Busca antes de crear y asocia todo.</div>
        <div><b>Formularios web:</b> <code>POST {origin}/hooks/form/&lt;formulario&gt;</code> (público, se configura en la base).</div>
        <div><b>Tableros (compatibilidad HubSpot):</b> cambiar <code>https://api.hubapi.com</code> por <code>{origin}/hubspot</code> y usar un token de tipo «API».</div>
      </div></div>
      <div className="panel"><div className="panel-head"><h2>Tokens</h2></div><div className="panel-body stack">
        <div className="row wrap">
          <input className="input" style={{ width: 260 }} placeholder="Nombre (ej. Cowork Rodrigo)" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <Select className="input" style={{ width: 200 }} value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })}>
            <option value="mcp">Claude (MCP)</option><option value="darwin">Darwin</option><option value="linkedin">LinkedIn</option><option value="api">API / tableros</option>
          </Select>
          <button className="btn primary" disabled={!f.name.trim()} onClick={async () => {
            try { const r = await http<{ token: string }>('POST', '/tokens', f); setFresh({ token: r.token, source: f.source }); setF({ name: '', source: f.source }); tokens.reload(); } catch (e) { toast((e as Error).message, true); }
          }}>Crear token</button>
        </div>
        {fresh && <div className="panel panel-body" style={{ background: 'var(--ok-soft)' }}>
          <b>Copiá el token ahora: no se vuelve a mostrar.</b>
          <code style={{ display: 'block', wordBreak: 'break-all', margin: '6px 0' }}>{fresh.source === 'mcp' ? `${origin}/mcp/${fresh.token}` : fresh.token}</code>
          <button className="btn sm" onClick={() => { navigator.clipboard.writeText(fresh.source === 'mcp' ? `${origin}/mcp/${fresh.token}` : fresh.token); toast('Copiado'); }}>Copiar</button>
        </div>}
        {todosTokens.length > 0 && <div className="search" style={{ maxWidth: 260 }}><Icon name="search" /><input className="input" placeholder="Buscar token, tipo o usuario…" value={qt} onChange={(e) => setQt(e.target.value)} aria-label="Buscar tokens" /></div>}
        <div className="table-wrap tabla-alta"><table className="grid">
          <thead><tr>
            <ThCol col="nombre" orden={orden} onOrden={setOrden}>Nombre</ThCol><ThCol col="tipo" orden={orden} onOrden={setOrden}>Tipo</ThCol>
            <ThCol col="usuario" orden={orden} onOrden={setOrden}>Usuario</ThCol><ThCol col="creado" orden={orden} onOrden={setOrden}>Creado</ThCol>
            <ThCol col="uso" orden={orden} onOrden={setOrden}>Último uso</ThCol><ThCol col="estado" orden={orden} onOrden={setOrden} titulo="Ordenar: activos o revocados">Estado</ThCol>
          </tr></thead>
          <tbody>{tokens.data && !filasTokens.length && <tr><td colSpan={6} className="vacio-tabla muted">{qt.trim() ? `Ningún token con «${qt.trim()}».` : 'Todavía no hay tokens.'}</td></tr>}
            {filasTokens.map((t) => (
            <tr key={t.id} style={{ opacity: t.revoked ? 0.5 : 1 }}>
              <td>{t.name}</td><td>{t.source}</td><td><UserChip id={t.user_id} name={t.user_name} /></td><td>{fmtDate(t.created_at)}</td><td>{t.last_used_at ? fmtDate(t.last_used_at, true) : '—'}</td>
              <td>{!t.revoked ? <button className="btn sm danger" onClick={async () => { if (confirm('¿Revocar el token? Lo que lo use deja de andar.')) { await http('DELETE', `/tokens/${t.id}`); tokens.reload(); } }}>Revocar</button> : 'revocado'}</td>
            </tr>
          ))}</tbody>
        </table></div>
        {tokens.data && <BarraPie onRecargar={tokens.reload} total={totalTexto(tokensVisibles.length, todosTokens.length, 'token', 'tokens')} />}
      </div></div>
    </div>
  );
}

// Darwin → resumen del día y consultas (darwin.ts, docs/DARWIN.md § 4).
function DarwinActividad() {
  const toast = useToast();
  const st = useAsync(() => http<{ configured: boolean; webhook: { configurada: boolean; clave: boolean; eventos?: string[]; error?: string }; eventos_24h: number; ultimo_evento: string | null;
    pendientes: number; hechos: number; sin_contacto: number; errores: number; consultas: number }>('GET', '/darwin/estado'), []);
  const [busy, setBusy] = useState(false);
  const d = st.data;
  const accion = async (path: string, ok: (r: Record<string, unknown>) => string) => {
    setBusy(true);
    try { const r = await http<Record<string, unknown>>('POST', path, {}); toast(ok(r)); st.reload(); } catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
  };
  return (
    <div className="panel"><div className="panel-head"><h2>Darwin: resumen del día y consultas</h2>
      {d && (d.webhook.configurada ? <span className="tag ok">Conectado</span> : <span className="tag warn">Sin conectar</span>)}</div>
      <div className="panel-body stack small">
        <p style={{ margin: 0 }}>Darwin le avisa al Hub cada movimiento de las conversaciones (con Maru y con cada vendedora). A la madrugada el Hub deja en cada contacto un resumen del día con IA y anota lo que consultó en <a href="/consultas">Consultas</a>.</p>
        {d && <>
          {!d.webhook.clave && <div className="tag warn">Falta la clave de la API de Darwin en el Worker: <code>npx wrangler secret put DARWIN_API_KEY</code>.</div>}
          {d.webhook.error && <div className="tag bad">{d.webhook.error}</div>}
          {!d.configured && <div className="tag warn">Falta la clave de Claude (ANTHROPIC_API_KEY): los eventos se guardan y se resumen cuando esté.</div>}
          <div className="muted">
            Eventos en las últimas 24 h: <b>{d.eventos_24h}</b>{d.ultimo_evento ? ` (el último ${fmtDate(d.ultimo_evento, true)})` : ''} · días resumidos: <b>{d.hechos}</b> · por resumir: <b>{d.pendientes}</b>
            {' '}· sin contacto en el Hub: {d.sin_contacto} · con error: {d.errores} · consultas: <b>{d.consultas}</b>
          </div>
        </>}
        <div className="row wrap">
          <button className="btn primary sm" disabled={busy || !d?.webhook.clave} onClick={() => accion('/darwin/conectar', () => 'Darwin conectado: manda los eventos de las conversaciones al Hub')}>
            {d?.webhook.configurada ? 'Volver a conectar' : 'Conectar Darwin'}</button>
          <button className="btn sm" disabled={busy || !d?.pendientes} onClick={() => accion('/darwin/resumir', (r) => `Resumidos: ${Number(r.hecho ?? 0)} · sin novedad: ${Number(r.sin_novedad ?? 0)} · quedan ${Number(r.quedan ?? 0)}`)}>Resumir ahora lo de días anteriores</button>
        </div>
      </div>
    </div>
  );
}

// El link de Google para dejar la reseña, que va en el mensaje sugerido de las tareas de reseñas y fotos (ContactarCliente.tsx).
function MensajesCliente() {
  const toast = useToast();
  const cfg = useAsync(() => http<{ link_resena: string }>('GET', '/mensajes-cliente'), []);
  const guardar = async (v: string) => {
    if (v.trim() === (cfg.data?.link_resena ?? '')) return;
    try { await http('PUT', '/mensajes-cliente', { link_resena: v.trim() }); cfg.reload(); toast('Guardado'); } catch (e) { toast((e as Error).message, true); }
  };
  return (
    <div className="panel"><div className="panel-head"><h2>Mensajes al cliente: reseñas y fotos</h2></div>
      <div className="panel-body stack small">
        <p style={{ margin: 0 }}>Las tareas que piden reseña o fotos («Post-entrega», «Pedir fotos y reseña») traen botones para escribirle al cliente por Darwin, WhatsApp o mail con el mensaje ya escrito. Este link va en el mensaje para que deje la reseña en Google; sin link, el mensaje la pide igual.</p>
        {cfg.data && <label className="stack" style={{ gap: 4 }}>Link para dejar la reseña en Google
          <input key={cfg.data.link_resena} className="input" type="url" placeholder="https://g.page/r/…/review" defaultValue={cfg.data.link_resena}
            onBlur={(e) => guardar(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></label>}
      </div>
    </div>
  );
}

// «Pedir fotos y reseña» al entregar (fotosResena.ts, pedido de Rodrigo del 21/12/2026): cuando un pedido de las unidades
// elegidas pasa a Entregado, posventa recibe la tarea a los N días. Solo cambia las próximas.
const UNIDADES_FOTOS: Array<[string, string]> = [['FORMAS SHOP', 'Formas Shop'], ['NO ESTRÉS', 'NoEstres'], ['CORPORATE', 'Corporate'], ['MERCADO LIBRE', 'Mercado Libre']];
type EstadoFotos = { activo: boolean; owner_id: number | null; dias: number; unidades: string[]; responsables: Array<{ id: number; name: string }> };
function FotosResena() {
  const toast = useToast();
  const est = useAsync(() => http<EstadoFotos>('GET', '/tareas-automaticas/fotos-resena'), []);
  const d = est.data;
  const guardar = async (cambio: Partial<EstadoFotos>) => {
    try { await http('PUT', '/tareas-automaticas/fotos-resena', cambio); est.reload(); toast('Guardado'); } catch (e) { toast((e as Error).message, true); }
  };
  return (
    <div className="panel"><div className="panel-head"><h2>Tarea de fotos y reseña al entregar</h2>
      {d && (d.activo && d.owner_id ? <span className="tag ok">Prendida</span> : <span className="tag warn">Apagada</span>)}</div>
      <div className="panel-body stack small">
        <p style={{ margin: 0 }}>Cuando un pedido de estas unidades pasa a Entregado, esta persona recibe «Pedir fotos y reseña» para escribirle al cliente. Si no contesta, la pasa a «Stand by». Donde está prendida, la post-entrega de la vendedora ya no pide la reseña. Solo cambia las próximas.</p>
        {est.error && <span className="muted">{est.error}</span>}
        {d && <div className="stack" style={{ gap: 8 }}>
          <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={d.activo} onChange={(e) => guardar({ activo: e.target.checked })} />Crear la tarea al entregar</label>
          <label className="row" style={{ gap: 8 }}><span style={{ width: 120 }}>Para</span>
            <Select style={{ width: 240 }} value={d.owner_id ?? ''} onChange={(e) => guardar({ owner_id: e.target.value ? Number(e.target.value) : null })} aria-label="Quién recibe la tarea">
              {d.owner_id == null && <option value="">Nadie todavía (no se crea)</option>}
              {d.responsables.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </Select></label>
          <label className="row" style={{ gap: 8 }}><span style={{ width: 120 }}>Días después</span>
            <input key={d.dias} className="input" type="number" min={1} max={30} style={{ width: 80 }} defaultValue={d.dias} aria-label="Días después de recibido"
              onBlur={(e) => { const v = Number(e.target.value); if (v !== d.dias) guardar({ dias: v }); }} />
            <span className="muted">de recibido, a las 9</span></label>
          <div className="row wrap" style={{ gap: 12 }}><span style={{ width: 120 }}>Unidades</span>
            {UNIDADES_FOTOS.map(([u, l]) => <label key={u} className="row" style={{ gap: 4 }}>
              <input type="checkbox" checked={d.unidades.includes(u)} onChange={(e) => guardar({ unidades: e.target.checked ? [...d.unidades, u] : d.unidades.filter((x) => x !== u) })} />{l}</label>)}
          </div>
        </div>}
      </div>
    </div>
  );
}

function Inbound() {
  const log = useAsync(() => http<Array<{ id: number; source: string; received_at: string; payload: string; result: string; ok: number }>>('GET', '/inbound'), []);
  const [open, setOpen] = useState<number | null>(null);
  const [q, setQ] = useState('');
  const todos = log.data ?? [];
  const visibles = filtrarPorTexto(todos, q, (l) => [l.source, l.result, l.ok ? 'ok' : 'error']);
  const { filas, orden, setOrden } = useOrden(visibles, {
    cuando: (l) => l.received_at, origen: (l) => l.source, resultado: (l) => `${l.ok ? 1 : 0} ${l.result}`,
  }, { col: 'cuando', dir: 'desc' }, 'registro-entradas');
  return (
    <>
    {todos.length > 0 && <div className="toolbar"><div className="search" style={{ maxWidth: 280 }}><Icon name="search" /><input className="input" placeholder="Buscar origen o resultado…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar en el registro" /></div></div>}
    <div className="table-wrap tabla-alta"><table className="grid">
      <thead><tr>
        <ThCol col="cuando" orden={orden} onOrden={setOrden}>Cuándo</ThCol><ThCol col="origen" orden={orden} onOrden={setOrden}>Origen</ThCol>
        <ThCol col="resultado" orden={orden} onOrden={setOrden} titulo="Ordenar: primero los errores o primero los que salieron bien">Resultado</ThCol><th className="nosort" />
      </tr></thead>
      <tbody>{filas.map((l) => (
        <tr key={l.id} className="fila-clic" {...filaClic(() => setOpen(open === l.id ? null : l.id))}>
          <td>{fmtDate(l.received_at, true)}</td><td>{l.source}</td>
          <td style={{ whiteSpace: open === l.id ? 'pre-wrap' : undefined, maxWidth: 600 }}>{l.ok ? <span className="tag ok">ok</span> : <span className="tag bad">error</span>} {open === l.id ? `${l.result}\n\n${l.payload}` : l.result}</td><td />
        </tr>
      ))}</tbody>
    </table>{log.data && !filas.length && <div className="empty">{q.trim() && todos.length ? `Nada con «${q.trim()}».` : 'Todavía no entró nada por integraciones.'}</div>}</div>
    {log.data && <BarraPie onRecargar={log.reload} total={`${totalTexto(visibles.length, todos.length, 'entrada', 'entradas')}${todos.length >= 200 ? ' (las últimas)' : ''}`} />}
    </>
  );
}

interface GmailStatus {
  config: { enabled: boolean; internal_domains: string[]; ignore_domains: string[]; create_contacts_on_sent: boolean; users: string[] | 'all' };
  has_credentials: boolean;
  team: Array<{ email: string; name: string }>;
  state: Record<string, { at?: string; logged?: number; seen?: number; pending?: number; out?: Array<{ mailbox?: string; error?: string; logged?: number }> }>;
}

function Gmail() {
  const toast = useToast();
  const st = useAsync(() => http<GmailStatus>('GET', '/gmail'), []);
  const [busy, setBusy] = useState(false);
  if (!st.data) return null;
  const cfg = st.data.config;
  const save = async (patch: Partial<GmailStatus['config']>) => {
    try { await http('PUT', '/gmail', patch); st.reload(); toast('Guardado'); } catch (e) { toast((e as Error).message, true); }
  };
  const last = st.data.state.gmail_last_run as { at?: string; out?: Array<{ mailbox?: string; error?: string; logged?: number; skipped?: string }> } | undefined;
  return (
    <div className="panel"><div className="panel-head"><h2>Mails (Gmail)</h2>
      {st.data.has_credentials ? <span className={`tag ${cfg.enabled ? 'ok' : ''}`}>{cfg.enabled ? 'Activo' : 'Apagado'}</span> : <span className="tag warn">Falta la cuenta de servicio</span>}</div>
      <div className="panel-body stack">
        <p style={{ margin: 0 }}>Cada 10 minutos registra en el CRM los mails del equipo con contactos (como la conexión de bandeja de HubSpot). Los recibidos se guardan si el remitente ya es contacto; los enviados pueden crear el contacto.</p>
        {!st.data.has_credentials && <p className="small muted" style={{ margin: 0 }}>Hace falta cargar el secreto GOOGLE_SA_JSON (cuenta de servicio con delegación de dominio y permiso gmail.readonly). Ver README, «Gmail».</p>}
        <label className="row"><input type="checkbox" checked={cfg.enabled} disabled={!st.data.has_credentials} onChange={(e) => save({ enabled: e.target.checked })} />Registrar mails automáticamente</label>
        <label className="row"><input type="checkbox" checked={cfg.create_contacts_on_sent} onChange={(e) => save({ create_contacts_on_sent: e.target.checked })} />Crear el contacto cuando le escribimos a alguien nuevo</label>
        <label className="field">Dominios propios (no se registran)<input className="input" defaultValue={cfg.internal_domains.join(', ')} title="Se guarda al salir del campo o con Enter; Esc deshace"
          onKeyDown={teclasAlSalir(cfg.internal_domains.join(', '))}
          onBlur={(e) => { const v = e.target.value.split(/[,\s]+/).filter(Boolean); if (v.join(', ') !== cfg.internal_domains.join(', ')) save({ internal_domains: v }); }} /></label>
        <label className="field">Dominios que nunca se registran (proveedores, avisos)<input className="input" defaultValue={cfg.ignore_domains.join(', ')} title="Se guarda al salir del campo o con Enter; Esc deshace"
          onKeyDown={teclasAlSalir(cfg.ignore_domains.join(', '))}
          onBlur={(e) => { const v = e.target.value.split(/[,\s]+/).filter(Boolean); if (v.join(', ') !== cfg.ignore_domains.join(', ')) save({ ignore_domains: v }); }} /></label>
        <div className="row">
          <button className="btn" disabled={busy || !st.data.has_credentials || !cfg.enabled} onClick={async () => {
            setBusy(true);
            try { const r = await http<Array<{ mailbox?: string; logged?: number; error?: string }>>('POST', '/gmail/sync'); toast(`Listo: ${r.reduce((n, x) => n + (x.logged ?? 0), 0)} mails registrados`); st.reload(); }
            catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
          }}>Sincronizar ahora</button>
          {last?.at && <span className="small muted">Última pasada: {fmtDate(last.at, true)}</span>}
        </div>
        {last?.out?.some((o) => o.error) && <div className="small" style={{ color: 'var(--bad)' }}>{last.out.filter((o) => o.error).map((o) => `${o.mailbox}: ${o.error}`).join(' · ')}</div>}
        <GmailBandejas data={st.data} last={last} save={save} />
      </div>
    </div>
  );
}

// Qué bandejas se leen y cómo le fue a cada una. Si la configuración quedó con una lista (`users`, por ejemplo de una
// prueba con una sola casilla), las demás no se leen: se avisa y se puede volver a todo el equipo.
function GmailBandejas({ data, last, save }: {
  data: GmailStatus;
  last?: { out?: Array<{ mailbox?: string; error?: string; logged?: number; skipped?: string }> };
  save: (patch: Partial<GmailStatus['config']>) => Promise<void>;
}) {
  const users = data.config.users;
  const wanted = users === 'all' ? null : users.map((e) => e.toLowerCase());
  const lee = (email: string) => !wanted || wanted.includes(email.toLowerCase());
  const afuera = data.team.filter((u) => !lee(u.email));
  const out = new Map((last?.out ?? []).filter((o) => o.mailbox).map((o) => [o.mailbox!.toLowerCase(), o]));
  const estado = (u: { email: string }) => {
    const o = out.get(u.email.toLowerCase());
    return !lee(u.email) ? 'No se lee' : o?.error ? `Error: ${o.error}` : o?.skipped ? 'Sigue en la próxima pasada' : data.state[u.email]?.at ? 'Al día' : 'Todavía no se leyó';
  };
  // Una fila por persona del equipo (no hace falta buscador); el total de bandejas ya lo dice el texto de arriba.
  const { filas, orden, setOrden } = useOrden(data.team, {
    bandeja: (u) => u.name, lectura: (u) => data.state[u.email]?.at, registrados: (u) => data.state[u.email]?.logged, estado: (u) => estado(u),
  }, null, 'gmail-bandejas');
  return (
    <>
      {wanted ? (
        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          <span className="small" style={{ color: 'var(--bad)' }}>
            Solo se leen {wanted.length === 1 ? 'la bandeja' : `${wanted.length} bandejas`} ({wanted.join(', ')}). {afuera.length} del equipo quedan afuera.
          </span>
          <button className="btn" disabled={!data.config.enabled} onClick={() => save({ users: 'all' })}>Leer las de todo el equipo</button>
        </div>
      ) : <span className="small muted">Se leen las bandejas de todo el equipo ({data.team.length}), con la cuenta de servicio: nadie tiene que conectar nada.</span>}
      <div className="table-wrap"><table className="grid small">
        <thead><tr>
          <ThCol col="bandeja" orden={orden} onOrden={setOrden}>Bandeja</ThCol><ThCol col="lectura" orden={orden} onOrden={setOrden}>Última lectura</ThCol>
          <ThCol col="registrados" orden={orden} onOrden={setOrden} num>Registrados</ThCol><ThCol col="estado" orden={orden} onOrden={setOrden}>Estado</ThCol>
        </tr></thead>
        <tbody>
          {!filas.length && <tr><td colSpan={4} className="vacio-tabla muted">No hay nadie del equipo con mail.</td></tr>}
          {filas.map((u) => {
            const s = data.state[u.email];
            const o = out.get(u.email.toLowerCase());
            return (
              <tr key={u.email}>
                <td>{u.name}<div className="muted">{u.email}</div></td>
                <td>{s?.at ? fmtDate(s.at, true) : 'nunca'}</td>
                <td className="numcell">{s?.logged ?? '—'}{s?.pending ? ` · ${s.pending} pendientes` : ''}</td>
                <td>{!lee(u.email) ? <span className="muted">No se lee</span>
                  : o?.error ? <span style={{ color: 'var(--bad)' }}>{o.error}</span>
                  : o?.skipped ? <span className="muted">Sigue en la próxima pasada</span>
                  : s?.at ? 'Al día' : <span className="muted">Todavía no se leyó</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table></div>
    </>
  );
}

interface CalendarStatus {
  config: { enabled: boolean; create_contacts: boolean; users: string[] | 'all' };
  has_credentials: boolean;
  state: Record<string, { at?: string; out?: Array<{ calendar?: string; error?: string; nuevas?: number; skipped?: string }> }>;
}

// Google Calendar (calendar.ts): las reuniones con gente de afuera quedan como actividad; desde la ficha se agendan.
function Calendario() {
  const toast = useToast();
  const st = useAsync(() => http<CalendarStatus>('GET', '/calendar'), []);
  const [busy, setBusy] = useState(false);
  if (!st.data) return null;
  const cfg = st.data.config;
  const save = async (patch: Partial<CalendarStatus['config']>) => {
    try { await http('PUT', '/calendar', patch); st.reload(); toast('Guardado'); } catch (e) { toast((e as Error).message, true); }
  };
  const last = st.data.state.calendar_last_run;
  return (
    <div className="panel"><div className="panel-head"><h2>Reuniones (Google Calendar)</h2>
      {st.data.has_credentials ? <span className={`tag ${cfg.enabled ? 'ok' : ''}`}>{cfg.enabled ? 'Activo' : 'Apagado'}</span> : <span className="tag warn">Falta la cuenta de servicio</span>}</div>
      <div className="panel-body stack">
        <p style={{ margin: 0 }}>Cada 10 minutos mira los calendarios del equipo: las reuniones con invitados de afuera quedan como actividad «Reunión» en sus contactos, su empresa y su negocio abierto. Si se mueven, se actualizan; si se cancelan, se archivan. Desde la ficha, «Reunión» la agenda en el calendario de quien la crea y manda la invitación (con Meet).</p>
        <p className="small muted" style={{ margin: 0 }}>Usa la misma cuenta de servicio que Gmail y sus dominios propios e ignorados. En Google Workspace (Seguridad → Control de API → Delegación de todo el dominio) hay que sumarle el permiso https://www.googleapis.com/auth/calendar.events.</p>
        <label className="row"><input type="checkbox" checked={cfg.enabled} disabled={!st.data.has_credentials} onChange={(e) => save({ enabled: e.target.checked })} />Registrar las reuniones automáticamente</label>
        <label className="row"><input type="checkbox" checked={cfg.create_contacts} onChange={(e) => save({ create_contacts: e.target.checked })} />Crear el contacto (y su empresa) cuando un invitado no está en el CRM</label>
        <div className="row">
          <button className="btn" disabled={busy || !st.data.has_credentials || !cfg.enabled} onClick={async () => {
            setBusy(true);
            try { const r = await http<Array<{ nuevas?: number; error?: string }>>('POST', '/calendar/sync'); toast(`Listo: ${r.reduce((n, x) => n + (x.nuevas ?? 0), 0)} reuniones nuevas`); st.reload(); }
            catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
          }}>Sincronizar ahora</button>
          {last?.at && <span className="small muted">Última pasada: {fmtDate(last.at, true)}</span>}
        </div>
        {last?.out?.some((o) => o.error) && <div className="small" style={{ color: 'var(--bad)' }}>{last.out.filter((o) => o.error).map((o) => `${o.calendar}: ${o.error}`).join(' · ')}</div>}
      </div>
    </div>
  );
}

interface Hook { event: 'deal.won' | 'deal.stage_changed'; url: string; name?: string; secret?: string }

function OutboundHooks() {
  const toast = useToast();
  const hooks = useAsync(() => http<Hook[]>('GET', '/webhooks'), []);
  const [draft, setDraft] = useState<Hook[] | null>(null);
  const list = draft ?? hooks.data ?? [];
  const set = (i: number, patch: Partial<Hook>) => setDraft(list.map((h, j) => (j === i ? { ...h, ...patch } : h)));
  return (
    <div className="panel"><div className="panel-head"><h2>Avisos a otros sistemas</h2>
      {draft && <button className="btn sm primary" onClick={async () => {
        try { await http('PUT', '/webhooks', draft); setDraft(null); hooks.reload(); toast('Guardado'); } catch (e) { toast((e as Error).message, true); }
      }}>Guardar</button>}</div>
      <div className="panel-body stack">
        <p className="small muted" style={{ margin: 0 }}>Cuando un negocio se gana (o cambia de etapa) el CRM le avisa a esta URL con el negocio, el monto, los contactos y el hilo de WhatsApp. Sirve para que Darwin marque la venta y registre el ingreso. Lo enviado queda en «Registro de entradas».</p>
        {list.map((h, i) => (
          <div key={i} className="row wrap">
            <input className="input" style={{ width: 140 }} placeholder="Nombre" value={h.name ?? ''} onChange={(e) => set(i, { name: e.target.value })} />
            <Select className="input" style={{ width: 200 }} value={h.event} onChange={(e) => set(i, { event: e.target.value as Hook['event'] })}>
              <option value="deal.won">Negocio ganado</option><option value="deal.stage_changed">Cambio de etapa</option>
            </Select>
            <input className="input grow" style={{ minWidth: 240 }} placeholder="https://…" value={h.url} onChange={(e) => set(i, { url: e.target.value })} />
            <input className="input" style={{ width: 160 }} placeholder="Clave para firmar (opcional)" value={h.secret ?? ''} onChange={(e) => set(i, { secret: e.target.value || undefined })} />
            <button className="btn ghost sm danger" onClick={() => setDraft(list.filter((_, j) => j !== i))}>Quitar</button>
          </div>
        ))}
        <button className="btn ghost sm agregar" style={{ alignSelf: 'flex-start' }} onClick={() => setDraft([...list, { event: 'deal.won', url: '', name: 'Darwin' }])}><Icon name="plus" size={14} />Aviso</button>
      </div>
    </div>
  );
}

// Etiquetas de color con regla, como las «Etiquetas de negocio» de HubSpot: se ponen solas a los registros que cumplen
// la regla (en los pipelines elegidos). Se ven en las tarjetas, como columna y como filtro rápido.
const TAG_COLORS = ['#2f7d32', '#1565c0', '#6a1b9a', '#c62828', '#ef6c00', '#5d4037', '#00838f', '#ad1457', '#455a64', '#9e9d24'];

function Tags() {
  const { meta, reload } = useMeta();
  const toast = useToast();
  const [edit, setEdit] = useState<Partial<Tag> | null>(null);
  const admin = meta.me.role === 'admin';
  return (
    <div className="stack">
      <div className="row">
        <p className="muted small grow" style={{ margin: 0 }}>Cada etiqueta tiene una regla: los negocios (o contactos, empresas, pedidos) que la cumplen la muestran solos, sin cargarla a mano.</p>
        {admin && <button className="btn primary" onClick={() => setEdit({ name: '', color: TAG_COLORS[0], object_type: 'deal', description: '', rule: { groups: [[]], pipelines: [] } })}>Crear etiqueta</button>}
      </div>
      <div className="panel">
        {(meta.tags ?? []).map((t) => <TagRow key={t.id} t={t} onEdit={admin ? () => setEdit(t) : undefined} onDelete={admin ? async () => {
          if (!confirm(`¿Borrar la etiqueta «${t.name}»? Deja de verse en todos lados.`)) return;
          await http('DELETE', `/tags/${t.id}`); toast('Etiqueta borrada'); reload();
        } : undefined} />)}
        {!meta.tags?.length && <div className="panel-body muted">Todavía no hay etiquetas.</div>}
      </div>
      {edit && <TagEditor tag={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </div>
  );
}

function TagRow({ t, onEdit, onDelete }: { t: Tag; onEdit?: () => void; onDelete?: () => void }) {
  const { meta } = useMeta();
  const count = useAsync(() => http<{ total: number }>('GET', `/records/${t.object_type}${qs({ limit: 1, groups: [[{ prop: '__tag', op: 'eq', value: String(t.id) }]] })}`), [t.id, JSON.stringify(t.rule)]);
  const pipes = t.rule.pipelines?.length ? t.rule.pipelines.map((id) => meta.pipelines.find((p) => p.id === id)?.label ?? id).join(', ') : 'Todos los pipelines';
  const rule = (t.rule.groups ?? []).map((g) => g.map((f) => describeFilter(meta, t.object_type, f)).join(' y ')).join(' — o — ');
  return (
    <div className="assoc-item" style={{ alignItems: 'center' }}>
      <TagChips meta={meta} ids={[t.id]} />
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="small"><b>{OBJECTS[t.object_type].plural}</b>{t.object_type === 'deal' ? ` · ${pipes}` : ''}</div>
        <div className="small muted">{rule || 'Sin regla'}{t.description ? ` · ${t.description}` : ''}</div>
      </div>
      <span className="small muted num" style={{ whiteSpace: 'nowrap' }}>{count.data ? `${count.data.total.toLocaleString('es-AR')} con la etiqueta` : ''}</span>
      {onEdit && <button className="btn sm" onClick={onEdit}>Editar</button>}
      {onDelete && <button className="btn sm ghost danger" onClick={onDelete}>Borrar</button>}
    </div>
  );
}

function TagEditor({ tag, onClose, onSaved }: { tag: Partial<Tag>; onClose: () => void; onSaved: () => void }) {
  const { meta } = useMeta();
  const toast = useToast();
  const [t, setT] = useState<Partial<Tag>>(tag);
  const type = (t.object_type ?? 'deal') as ObjectType;
  const groups: Filter[][] = t.rule?.groups?.length ? t.rule.groups : [[]];
  const first = filterableProps(meta, type).find((p) => p.name !== '__tag')!;
  const blank = (): Filter => ({ prop: first.name, op: opsFor(first)[0][0] });
  const setGroups = (g: Filter[][]) => setT((x) => ({ ...x, rule: { ...x.rule, groups: g } }));
  return (
    <Modal title={tag.id ? `Etiqueta «${tag.name}»` : 'Nueva etiqueta'} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancelar</button>
      <button className="btn primary" disabled={!t.name?.trim()} onClick={async () => {
        try {
          const body = { name: t.name, color: t.color, object_type: type, description: t.description, rule: { groups: groups.map((g) => g.filter((f) => f.prop)).filter((g) => g.length), pipelines: type === 'deal' ? t.rule?.pipelines ?? [] : [] } };
          await http(tag.id ? 'PUT' : 'POST', tag.id ? `/tags/${tag.id}` : '/tags', body);
          toast('Etiqueta guardada'); onSaved();
        } catch (e) { toast((e as Error).message, true); }
      }}>Guardar</button>
    </>}>
      <div className="row wrap">
        <label className="field" style={{ flex: 2 }}>Nombre<input className="input" autoFocus value={t.name ?? ''} onChange={(e) => setT({ ...t, name: e.target.value })} /></label>
        <label className="field" style={{ flex: 1 }}>De
          <Select className="input" value={type} onChange={(e) => setT({ ...t, object_type: e.target.value as ObjectType, rule: { groups: [[]], pipelines: [] } })}>
            {(['deal', 'company', 'contact', 'order'] as ObjectType[]).map((o) => <option key={o} value={o}>{OBJECTS[o].plural}</option>)}
          </Select>
        </label>
      </div>
      <div className="field">Color
        <div className="row wrap" style={{ gap: 6 }}>
          {TAG_COLORS.map((c) => <button key={c} type="button" aria-label={`Color ${c}`} className={`swatch${t.color === c ? ' on' : ''}`} style={{ background: c }} onClick={() => setT({ ...t, color: c })} />)}
          <span className="tag-chip" style={{ '--tag': t.color } as CSSProperties}>{t.name || 'Vista previa'}</span>
        </div>
      </div>
      {type === 'deal' && (
        <div className="field">Pipelines (vacío = todos)
          <MultiPick options={meta.pipelines.map((p) => ({ value: p.id, label: p.label }))} values={t.rule?.pipelines ?? []} onChange={(v) => setT({ ...t, rule: { ...t.rule, pipelines: v } })} />
        </div>
      )}
      <div className="field">Regla: se pone a los que cumplen
        {groups.map((g, gi) => (
          <div key={gi} className="panel" style={{ marginTop: 6 }}>
            <div className="panel-body stack">
              {gi > 0 && <b className="small">o bien</b>}
              {g.map((f, fi) => (
                <FilterRow key={fi} type={type} f={f} onChange={(nf) => setGroups(groups.map((gg, i) => i === gi ? gg.map((x, j) => j === fi ? nf : x) : gg))}
                  onRemove={() => setGroups(groups.map((gg, i) => i === gi ? gg.filter((_, j) => j !== fi) : gg))} />
              ))}
              <div className="row">
                <button className="btn ghost sm agregar" onClick={() => setGroups(groups.map((gg, i) => i === gi ? [...gg, blank()] : gg))}><Icon name="plus" size={14} />Agregar filtro (y)</button>
                {gi === groups.length - 1 && <button className="btn ghost sm agregar" onClick={() => setGroups([...groups, [blank()]])}><Icon name="plus" size={14} />Otro grupo (o)</button>}
              </div>
            </div>
          </div>
        ))}
      </div>
      <label className="field">Descripción<input className="input" value={t.description ?? ''} onChange={(e) => setT({ ...t, description: e.target.value })} placeholder="Para qué sirve o de dónde sale" /></label>
    </Modal>
  );
}
