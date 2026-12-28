import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AvisoError, Cargando, Icon, fmtDate, http, soloMira, useAsync, useMeta, useToast } from '../lib';
import { LinkedinLogo } from '../LinkedinLogo';
import { Beta } from '../beta';
import { ThCol, filtrarPorTexto, totalTexto, useOrden } from '../tablas';
import { BarraPie } from '../vistas';

// LinkedIn (src/worker/inbound.ts, docs/LINKEDIN.md): en Analíticas, el permiso de cada persona para que el Hub lea lo suyo de Inbound
// Tools; en Configuración → Integraciones, la conexión.

interface Permiso { permite: boolean | null; desde: string | null }
interface Persona extends Permiso { id: number; nombre: string; equipo: string | null }
const respuesta = (p: boolean | null) => (p == null ? 'Sin contestar' : p ? 'Sí' : 'No');

export function LinkedinPanel() {
  const { meta } = useMeta();
  const [vez, setVez] = useState(0);
  return (
    <>
      <MiPermiso onCambio={() => setVez((v) => v + 1)} />
      {meta.me.role === 'admin' && <Permisos vez={vez} />}
    </>
  );
}

function MiPermiso({ onCambio }: { onCambio: () => void }) {
  const { meta } = useMeta();
  const toast = useToast();
  const res = useAsync(() => http<Permiso>('GET', '/linkedin/permiso'), []);
  const [busy, setBusy] = useState(false);
  const d = res.data;
  if (res.error) return <AvisoError mensaje="No se pudo cargar tu permiso de LinkedIn." reintentar={res.reload} />;
  if (!d) return <Cargando />;
  const elegir = async (permite: boolean) => {
    setBusy(true);
    try {
      await http('PUT', '/linkedin/permiso', { permite });
      toast(permite ? 'Listo: el Hub puede leer tu LinkedIn' : 'Listo: el Hub no lee tu LinkedIn');
      res.reload(); onCambio();
    } catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
  };
  const mira = soloMira(meta);
  return (
    <div className="panel" style={{ maxWidth: 780, marginBottom: 20 }}>
      <div className="panel-head"><h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}><LinkedinLogo size={18} />Tu LinkedIn en el Hub</h2><Beta de="linkedin" />
        {d.permite != null && <span className={`tag${d.permite ? ' ok' : ''}`}>{d.permite ? 'Permitido' : 'No permitido'}</span>}</div>
      <div className="panel-body stack">
        <p style={{ margin: 0 }}>¿Permitís que el Hub lea tu actividad y tus conversaciones de LinkedIn en Inbound Tools? Las va a usar para dos cosas:</p>
        <ul style={{ margin: 0, paddingLeft: 20 }}>
          <li>Tus números: invitaciones, mensajes y respuestas. Los ven vos y los administradores.</li>
          <li>Un resumen del día, hecho con IA, en el contacto con el que hablaste. Lo ve quien ya ve ese contacto.</li>
        </ul>
        <p className="muted" style={{ margin: 0 }}>El texto de los mensajes no se guarda. Podés cambiarlo cuando quieras.</p>
        {d.permite && <p style={{ margin: 0 }}>Falta un paso en Inbound Tools: en Inbox, tocá el engranaje y activá «Permitir que los admins accedan a mis conversaciones». Mientras esté
          activado, los administradores de Inbound Tools pueden leer ahí tus conversaciones completas.</p>}
        {!mira && <div className="row wrap">
          {d.permite !== true && <button className="btn primary" disabled={busy} onClick={() => elegir(true)}>Permitir</button>}
          {d.permite !== false && <button className="btn" disabled={busy} onClick={() => elegir(false)}>{d.permite ? 'Dejar de permitir' : 'No permitir'}</button>}
        </div>}
      </div>
    </div>
  );
}

function Permisos({ vez }: { vez: number }) {
  const res = useAsync(() => http<{ personas: Persona[] }>('GET', '/linkedin/permisos'), [vez]);
  const [q, setQ] = useState('');
  const todas = res.data?.personas ?? [];
  const visibles = filtrarPorTexto(todas, q, (p) => [p.nombre, p.equipo, respuesta(p.permite)]);
  const { filas, orden, setOrden } = useOrden(visibles, {
    comercial: (p) => p.nombre, equipo: (p) => p.equipo, permite: (p) => respuesta(p.permite), desde: (p) => p.desde,
  }, { col: 'comercial', dir: 'asc' }, 'linkedin-permisos');
  if (res.error) return <AvisoError mensaje="No se pudieron cargar los permisos." reintentar={res.reload} />;
  if (!res.data) return <Cargando />;
  return (
    <>
      <div className="row wrap" style={{ marginBottom: 12 }}>
        <h2 style={{ margin: 0, fontSize: 16, flex: '1 0 auto' }}>Quién permite el acceso</h2>
        <div className="search a-la-derecha"><Icon name="search" /><input className="input sm" placeholder="Buscar comercial…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar comercial" /></div>
      </div>
      <div className="table-wrap tabla-alta"><table className="grid">
        <thead><tr>
          <ThCol col="comercial" orden={orden} onOrden={setOrden}>Comercial</ThCol>
          <ThCol col="equipo" orden={orden} onOrden={setOrden}>Equipo</ThCol>
          <ThCol col="permite" orden={orden} onOrden={setOrden}>Permite el acceso</ThCol>
          <ThCol col="desde" orden={orden} onOrden={setOrden}>Contestó</ThCol>
        </tr></thead>
        <tbody>
          {!filas.length && <tr><td colSpan={4} className="vacio-tabla muted">{q.trim() ? `Nadie con «${q.trim()}».` : 'Todavía no hay comerciales.'}</td></tr>}
          {filas.map((p) => <tr key={p.id}>
            <td><b>{p.nombre}</b></td><td>{p.equipo ?? '—'}</td>
            <td><span className={`tag${p.permite ? ' ok' : ''}`}>{respuesta(p.permite)}</span></td><td>{p.desde ? fmtDate(p.desde) : '—'}</td>
          </tr>)}
        </tbody>
      </table></div>
      <BarraPie onRecargar={res.reload} total={<>{totalTexto(visibles.length, todas.length, 'comercial', 'comerciales')} · {visibles.filter((p) => p.permite).length} permiten</>} />
    </>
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
