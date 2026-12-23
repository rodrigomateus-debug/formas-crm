import { Fragment, useState } from 'react';
import { Link } from 'react-router-dom';
import { http, qs, useAsync, useMeta, useToast, fmtDate, Icon } from '../lib';
import { ChipFiltro, MostrarOcultar } from '../botones';
import SolidezBase, { RiesgoHub } from './SaludBase';
import { ThCol, useOrden, filtrarPorTexto, totalTexto } from '../tablas';
import { BarraPie } from '../vistas';

// Configuración → Salud del Hub (pedido de Rodrigo del 17/12/2026; docs/SALUD.md, src/worker/errores.ts): los errores que
// tuvo el Hub, agrupados, para encontrarlos antes que quien los sufre. Solo administradores. Lo mismo lee la guardia de
// Claude con salud_errores para proponer el arreglo en un PR.

interface ErrorHub {
  firma: string; origen: 'servidor' | 'pantalla' | 'tarea' | 'conector' | 'humo'; mensaje: string; detalle: string | null; ruta: string | null;
  metodo: string | null; veces: number; primera: string; ultima: string; personas: string[]; ultimo_usuario: string | null;
  navegador: string | null; resuelto_at: string | null; resuelto_por_nombre: string | null; nota: string | null; reabierto_at: string | null;
}
interface Respuesta { errores: ErrorHub[]; resumen: { abiertos: number; ultimas_24h: number; reaparecidos: number } }

const ORIGEN: Record<ErrorHub['origen'], string> = { servidor: 'Servidor', pantalla: 'Pantalla', tarea: 'Tarea programada', conector: 'Claude', humo: 'Prueba de humo' };
const ESTADOS: Array<[string, string]> = [['abiertos', 'Abiertos'], ['resueltos', 'Resueltos'], ['todos', 'Todos']];

function Errores() {
  const toast = useToast();
  const [estado, setEstado] = useState('abiertos');
  const lista = useAsync(() => http<Respuesta>('GET', `/salud/errores${qs({ estado })}`), [estado]);
  const [abierto, setAbierto] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const marcar = async (e: ErrorHub, resuelto: boolean) => {
    setOcupado(e.firma);
    try { await http('PATCH', `/salud/errores/${encodeURIComponent(e.firma)}`, { resuelto }); lista.reload(); toast(resuelto ? 'Marcado como resuelto' : 'Vuelve a estar abierto'); }
    catch (err) { toast((err as Error).message, true); } finally { setOcupado(null); }
  };
  const r = lista.data?.resumen;
  const [q, setQ] = useState('');
  const todos = lista.data?.errores ?? [];
  const visibles = filtrarPorTexto(todos, q, (e) => [ORIGEN[e.origen], e.ruta, e.mensaje, e.nota, ...e.personas]);
  const { filas, orden, setOrden } = useOrden(visibles, {
    donde: (e) => `${ORIGEN[e.origen]} ${e.ruta ?? ''}`, error: (e) => e.mensaje, veces: (e) => e.veces,
    quienes: (e) => e.personas.join(', ') || null, ultima: (e) => e.ultima,
  }, null, 'salud-errores');
  return (
    <div className="stack">
      <p className="muted" style={{ margin: 0 }}>
        Lo que falló en el Hub: rutas del servidor, pantallas que se rompieron, tareas programadas y herramientas de Claude. El mismo error
        con otro número cuenta como uno. Si un error resuelto vuelve a pasar, se reabre solo.
      </p>
      <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
        {ESTADOS.map(([k, l]) => <ChipFiltro key={k} on={estado === k} onClick={() => setEstado(k)}>{l}</ChipFiltro>)}
        {todos.length > 0 && <div className="search" style={{ maxWidth: 280 }}><Icon name="search" /><input className="input" placeholder="Buscar error, ruta o persona…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar errores" /></div>}
        {r && <span className="small muted">{r.abiertos} abiertos · {r.ultimas_24h} en las últimas 24 h{r.reaparecidos ? ` · ${r.reaparecidos} volvieron a pasar` : ''}</span>}
      </div>
      {lista.error && <div className="small" style={{ color: 'var(--bad)' }}>{lista.error}</div>}
      <div className="table-wrap tabla-alta"><table className="grid">
        <thead><tr>
          <ThCol col="donde" orden={orden} onOrden={setOrden}>Dónde</ThCol><ThCol col="error" orden={orden} onOrden={setOrden}>Error</ThCol>
          <ThCol col="veces" orden={orden} onOrden={setOrden} num>Veces</ThCol><ThCol col="quienes" orden={orden} onOrden={setOrden}>Quiénes</ThCol>
          <ThCol col="ultima" orden={orden} onOrden={setOrden}>Última vez</ThCol><th className="nosort" />
        </tr></thead>
        <tbody>{filas.map((e) => (
          <Fragment key={e.firma}>
            <tr>
              <td style={{ whiteSpace: 'nowrap' }}>
                <span className="tag">{ORIGEN[e.origen]}</span>
                <div className="small muted">{[e.metodo, e.ruta].filter(Boolean).join(' ')}</div>
              </td>
              <td style={{ maxWidth: 460, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
                {e.reabierto_at && !e.resuelto_at && <span className="tag warn" style={{ marginRight: 6 }}>Volvió a pasar</span>}
                {e.mensaje}
                {e.nota && <div className="small muted">Nota: {e.nota}</div>}
              </td>
              <td className="numcell">{e.veces}</td>
              <td className="small" style={{ whiteSpace: 'normal', maxWidth: 180 }}>{e.personas.length ? e.personas.join(', ') : '—'}</td>
              <td className="small" style={{ whiteSpace: 'nowrap' }}>{fmtDate(e.ultima, true)}<div className="muted">desde {fmtDate(e.primera, true)}</div></td>
              <td style={{ whiteSpace: 'nowrap' }}>
                <MostrarOcultar abierto={abierto === e.firma} onClick={() => setAbierto(abierto === e.firma ? null : e.firma)}>
                  {abierto === e.firma ? 'Ocultar detalle' : 'Mostrar detalle'}
                </MostrarOcultar>
                <button type="button" className="btn sm" disabled={ocupado === e.firma} aria-busy={ocupado === e.firma} onClick={() => marcar(e, !e.resuelto_at)}>
                  {ocupado === e.firma ? 'Guardando…' : e.resuelto_at ? 'Reabrir' : 'Resuelto'}
                </button>
              </td>
            </tr>
            {abierto === e.firma && (
              <tr><td colSpan={6}>
                {e.resuelto_at && <div className="small muted">Resuelto el {fmtDate(e.resuelto_at, true)}{e.resuelto_por_nombre ? ` por ${e.resuelto_por_nombre}` : ''}.</div>}
                {e.navegador && <div className="small muted">Navegador: {e.navegador}</div>}
                <pre className="small" style={{ whiteSpace: 'pre-wrap', margin: '6px 0 0', maxHeight: 320, overflow: 'auto' }}>{e.detalle || 'Sin más detalle.'}</pre>
              </td></tr>
            )}
          </Fragment>
        ))}</tbody>
      </table>
        {lista.data && !filas.length && <div className="empty">{q.trim() && todos.length ? `Ningún error con «${q.trim()}».` : estado === 'abiertos' ? 'No hay errores abiertos.' : 'No hay errores en esta lista.'}</div>}
      </div>
      {lista.data && <BarraPie onRecargar={lista.reload} total={totalTexto(visibles.length, todos.length, 'error', 'errores')} />}
    </div>
  );
}

// ---------- Chequeos de datos (parte 2, src/worker/chequeos.ts) ----------

interface Chequeo {
  clave: string; titulo: string; explicacion: string; arreglo: string | null; cantidad: number | null;
  muestra: Array<{ texto: string; link?: string; n?: number }>; corrido_at: string | null; desde: string | null;
  arreglado_at: string | null; arreglados: number | null; arreglado_por: string | null;
}
// Un renglón de ejemplo puede valer por varios («Muestras: 3»).
const mostrados = (c: Chequeo) => c.muestra.reduce((s, m) => s + (m.n ?? 1), 0);

function Chequeos() {
  const toast = useToast();
  const lista = useAsync(() => http<{ chequeos: Chequeo[] }>('GET', '/salud/chequeos'), []);
  const [corriendo, setCorriendo] = useState(false);
  const [abierto, setAbierto] = useState<string | null>(null);
  const [arreglando, setArreglando] = useState<string | null>(null);
  const correr = async () => {
    setCorriendo(true);
    try { await http('POST', '/salud/chequeos/correr'); lista.reload(); toast('Chequeos corridos'); }
    catch (e) { toast((e as Error).message, true); } finally { setCorriendo(false); }
  };
  const arreglar = async (c: Chequeo) => {
    if (!window.confirm(`${c.titulo}: ${c.arreglo}\n\n¿Lo arreglo ahora?`)) return;
    setArreglando(c.clave);
    try {
      const r = await http<{ arreglados: number; quedan: number }>('POST', `/salud/chequeos/${c.clave}/arreglar`);
      lista.reload(); toast(r.quedan ? `Arreglados ${r.arreglados}; quedan ${r.quedan}` : `Listo: ${r.arreglados} arreglados`);
    } catch (e) { toast((e as Error).message, true); } finally { setArreglando(null); }
  };
  const ultima = lista.data?.chequeos.map((c) => c.corrido_at).filter(Boolean).sort().pop();
  // Pocos chequeos fijos (no hace falta buscador): se ordenan por nombre o por cuántos casos encontraron.
  const { filas: chequeos, orden, setOrden } = useOrden(lista.data?.chequeos ?? [], {
    chequeo: (c) => c.titulo, encontro: (c) => c.cantidad,
  }, null, 'salud-chequeos');
  return (
    <div className="panel"><div className="panel-head"><h2>Chequeos de datos</h2>
      <button type="button" className="btn ghost sm" disabled={corriendo} aria-busy={corriendo} onClick={correr}>{corriendo ? 'Corriendo…' : 'Correr ahora'}</button></div>
      <div className="panel-body stack">
        <p className="small muted" style={{ margin: 0 }}>
          Corren solos todas las madrugadas{ultima ? ` (última vez: ${fmtDate(ultima, true)})` : ''}. Nada se arregla solo: los que tienen un arreglo seguro
          muestran «Arreglar», y el resto se revisa a mano.
        </p>
        {lista.error && <div className="small" style={{ color: 'var(--bad)' }}>{lista.error}</div>}
        <div className="table-wrap"><table className="grid">
          <thead><tr>
            <ThCol col="chequeo" orden={orden} onOrden={setOrden}>Chequeo</ThCol><ThCol col="encontro" orden={orden} onOrden={setOrden} num>Encontró</ThCol><th className="nosort" />
          </tr></thead>
          <tbody>{chequeos.map((c) => (
            <Fragment key={c.clave}>
              <tr>
                <td style={{ whiteSpace: 'normal', maxWidth: 620 }}>{c.titulo}<div className="small muted">{c.explicacion}</div>
                  {c.arreglado_at && <div className="small muted">Arreglado el {fmtDate(c.arreglado_at, true)}{c.arreglado_por ? ` por ${c.arreglado_por}` : ''} ({c.arreglados ?? 0}).</div>}</td>
                <td className="numcell" style={{ whiteSpace: 'nowrap' }}>{c.cantidad == null ? <span className="small muted">Sin correr</span>
                  : c.cantidad ? <><span className="tag warn">{c.cantidad}</span>{c.desde && <div className="small muted">desde {fmtDate(c.desde)}</div>}</>
                  : <span className="tag ok">Bien</span>}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {!!c.cantidad && <MostrarOcultar abierto={abierto === c.clave} onClick={() => setAbierto(abierto === c.clave ? null : c.clave)}>
                    {abierto === c.clave ? 'Ocultar ejemplos' : 'Mostrar ejemplos'}</MostrarOcultar>}
                  {!!c.cantidad && c.arreglo && <button type="button" className="btn sm" disabled={arreglando === c.clave} aria-busy={arreglando === c.clave}
                    title={c.arreglo} onClick={() => arreglar(c)}>{arreglando === c.clave ? 'Arreglando…' : 'Arreglar'}</button>}
                </td>
              </tr>
              {abierto === c.clave && (
                <tr><td colSpan={3}><ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
                  {c.muestra.map((m, i) => <li key={i}>{m.link ? <Link to={m.link}>{m.texto}</Link> : m.texto}</li>)}
                  {c.cantidad! > mostrados(c) && <li className="muted">y {c.cantidad! - mostrados(c)} más</li>}
                </ul></td></tr>
              )}
            </Fragment>
          ))}</tbody>
        </table>
          {lista.data && !chequeos.length && <div className="empty">Todavía no hay chequeos.</div>}
        </div>
      </div>
    </div>
  );
}

// ---------- Prueba de humo (parte 3, scripts/humo.mjs) ----------

interface Humo { at: string; ok: boolean; paginas: number; fallas: Array<{ pagina: string; problema: string }>; commit?: string | null; corrida?: string | null; motivo?: string | null }

function PruebaHumo() {
  const h = useAsync(() => http<{ humo: Humo | null }>('GET', '/salud/humo'), []);
  const humo = h.data?.humo;
  return (
    <div className="panel"><div className="panel-head"><h2>Prueba de humo</h2>
      {humo && <span className={`tag ${humo.ok ? 'ok' : 'bad'}`}>{humo.ok ? 'Bien' : `${humo.fallas.length} con problemas`}</span>}</div>
      <div className="panel-body stack">
        <p className="small muted" style={{ margin: 0 }}>
          Después de cada publicación y cada mañana hábil, un navegador abre las pantallas principales del Hub, solo para mirar, y revisa que carguen sin errores.
        </p>
        {!humo ? <span className="small muted">Todavía no corrió.</span> : (
          <>
            <span className="small">
              Última vez: {fmtDate(humo.at, true)}{humo.motivo === 'deploy' ? ', después de publicar' : humo.motivo === 'mañana' ? ', la de la mañana' : ''} · {humo.paginas} pantallas
              {humo.commit ? ` · versión ${humo.commit.slice(0, 7)}` : ''}
              {humo.corrida && <> · <a href={humo.corrida} target="_blank" rel="noreferrer">ver la corrida</a></>}
            </span>
            {!!humo.fallas.length && <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
              {humo.fallas.map((f, i) => <li key={i}><Link to={f.pagina}>{f.pagina}</Link>: {f.problema}</li>)}
            </ul>}
          </>
        )}
      </div>
    </div>
  );
}

// ---------- Lo que está en beta (src/worker/beta.ts, docs/BETA.md) ----------

interface FuncionBeta { clave: string; nombre: string; ruta?: string; desde: string; en_beta: boolean; fuera_at: string | null; lista: boolean; criterios: Array<{ texto: string; ok: boolean; valor: string }> }

function EnBeta() {
  const toast = useToast();
  const { reload } = useMeta();
  const r = useAsync(() => http<{ puede_sacar: boolean; funciones: FuncionBeta[] }>('GET', '/beta'), []);
  const [ocupada, setOcupada] = useState<string | null>(null);
  const cambiar = async (f: FuncionBeta) => {
    const falta = f.criterios.filter((c) => !c.ok);
    if (f.en_beta && !window.confirm(falta.length ? `A «${f.nombre}» todavía le falta:\n\n${falta.map((c) => `• ${c.texto}: ${c.valor}`).join('\n')}\n\n¿Sacarla de beta igual?`
      : `«${f.nombre}» ya cumplió todo. ¿La saco de beta? La etiqueta desaparece para todos.`)) return;
    setOcupada(f.clave);
    try { await http('PUT', `/beta/${f.clave}`, { en_beta: !f.en_beta, igual: true }); r.reload(); await reload(); toast(f.en_beta ? `«${f.nombre}» salió de beta` : `«${f.nombre}» vuelve a estar en beta`); }
    catch (e) { toast((e as Error).message, true); } finally { setOcupada(null); }
  };
  return (
    <div className="panel"><div className="panel-head"><h2>En beta</h2></div>
      <div className="panel-body stack">
        <p className="small muted" style={{ margin: 0 }}>
          Lo que está en prueba lleva la etiqueta «Beta». Cuando una función cumple todo lo de su lista te llega un aviso; sale de beta recién cuando alguien la saca acá.
        </p>
        {r.error && <div className="small" style={{ color: 'var(--bad)' }}>{r.error}</div>}
        {r.data && !r.data.funciones.length && <span className="small muted">No hay nada en beta.</span>}
        {r.data?.funciones.map((f) => {
          const falta = f.criterios.filter((c) => !c.ok).length;
          return (
            <section key={f.clave} className="beta-fn" aria-label={f.nombre}>
              <div className="beta-cab">
                {f.ruta ? <Link to={f.ruta}><b>{f.nombre}</b></Link> : <b>{f.nombre}</b>}
                {f.en_beta ? <span className={`tag${falta ? '' : ' ok'}`}>{falta ? `${falta === 1 ? 'Falta 1' : `Faltan ${falta}`} de ${f.criterios.length}` : 'Lista para salir'}</span>
                  : <span className="small muted">Salió de beta el {fmtDate(f.fuera_at)}</span>}
                <span className="grow" />
                {r.data!.puede_sacar && <button type="button" className="btn sm" disabled={ocupada === f.clave} aria-busy={ocupada === f.clave} onClick={() => cambiar(f)}>{f.en_beta ? 'Sacar de beta' : 'Volver a beta'}</button>}
              </div>
              {f.en_beta && <ul className="beta-lista">{f.criterios.map((c) => (
                <li key={c.texto}><span className="beta-ok" role="img" aria-label={c.ok ? 'Cumplido' : 'Falta'}>{c.ok && <Icon name="check" size={14} />}</span>
                  <span>{c.texto}</span><span className={`num${c.ok ? ' muted' : ''}`}>{c.valor}</span></li>
              ))}</ul>}
            </section>
          );
        })}
      </div>
    </div>
  );
}

export default function SaludHub() {
  return (
    <div className="stack">
      <RiesgoHub />
      <PruebaHumo />
      <EnBeta />
      <SolidezBase />
      <Chequeos />
      <div className="panel"><div className="panel-head"><h2>Errores</h2></div><div className="panel-body"><Errores /></div></div>
    </div>
  );
}
