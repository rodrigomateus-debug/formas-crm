import { tieneSeccion } from '../../../src/empresa';
import { lazy, Suspense, useState } from 'react';
import { Cargando } from '../lib';
import { Link, useSearchParams } from 'react-router-dom';
import { importarConRecarga } from '../recargaVersion';
import { UnidadFilter } from './QuickFilters';
import { saludoDe, http, qs, useMeta, esVentas, esOperaciones, esMarketing, atiende, useAsync, fmtMoney, fmtDate, recordUrl, stageOf, type Activity, type CrmRecord } from '../lib';
import { UserChip, userOption } from '../components';
import { Select } from '../Select';
import { ContactarClienteLista } from '../ContactarCliente';
import InicioDireccion from './InicioDireccion';
import InicioProduccion from './InicioProduccion';
import { SinRespuestaInicio } from './Consultas';
import { CharlaInicio } from './Charla';
import { NcInicio } from './NcNumeros';
import { MuestrasInicio } from './RecorridosMuestras';
import { EosComercial } from './Eos';
import { CotizacionesInicio } from './Cotizaciones';
import { NovedadesEmpresas } from './NovedadesEmpresas';

interface Vendedora {
  estimacion: { semana: number; mes: number; negocios_semana: number; negocios_mes: number; tasa_cierre: number | null; cerrados: number; lag_mediana: number | null;
    fuentes: { vendedora: number; equipo: number; etapa: number };
    negocios: Array<{ id: number; name: string; owner_id: number | null; stage_id: string; amount: number; dias_en_etapa: number; p: number; p7: number; p30: number; esperado_mes: number; cierre_estimado: string | null; fuente: string; parecidos: number }> };
  negocios_abiertos: { n: number; monto: number };
  pedidos: { abiertos: number; monto: number; previos: { n: number; monto: number }; produccion: { n: number; monto: number }; listos: { n: number; monto: number } };
  producciones: { articulos: number; pedidos: number };
}
const pct = (x: number | null) => (x == null ? '—' : `${Math.round(x * 100)} %`);

interface Dash {
  open: Array<{ pipeline_id: string; stage_id: string; n: number; amount: number }>;
  won: Array<{ owner_id: number; pipeline_id: string; n: number; amount: number }>;
  created: Array<{ pipeline_id: string; n: number }>;
  lost: Array<{ motivo: string | null; n: number }>;
  tasks: { overdue: number; today: number; open: number };
}

const InicioEos = lazy(importarConRecarga(() => import('../eos/InicioEos')));

// El Inicio de cada perfil. Con más de una vista, pestañas arriba: las de Dirección y la de EOS, para quien participa de alguna
// reunión (docs/EOS.md). El Inicio abre siempre como siempre; EOS va en la dirección (`/?eos=1`) y muestra un número si falta algo.
export default function Home() {
  const { meta } = useMeta(), [q, setQ] = useSearchParams();
  // Dirección (Configuración → Usuarios): resultados de todo el equipo, sin tareas (InicioDireccion.tsx), y una pestaña con
  // el Inicio de Producción. Producción y Logística: su Inicio, con sus tareas (InicioProduccion.tsx).
  const negocios = tieneSeccion('deals'), direccion = negocios && !!meta.me.direccion, participa = tieneSeccion('eos') && !!meta.eos?.participa, enEos = participa && q.get('eos') === '1';
  const [vista, setVista] = useState<'comercial' | 'produccion'>(() => { try { return localStorage.getItem('crm.inicio.vista') === 'produccion' ? 'produccion' : 'comercial'; } catch { return 'comercial'; } });
  const falta = useAsync(() => participa ? http<{ cuantos: number }>('GET', '/eos/mio/falta') : Promise.resolve(null), [participa]), n = falta.data?.cuantos ?? 0;
  const elegir = (v: 'comercial' | 'produccion') => { setVista(v); try { localStorage.setItem('crm.inicio.vista', v); } catch { /* sin almacenamiento */ } if (enEos) setQ({}); };
  const inicio = !negocios ? <InicioSimple /> : direccion ? (vista === 'comercial' ? <InicioDireccion /> : <InicioProduccion tareas={false} />) : esOperaciones(meta.me) ? <InicioProduccion /> : <InicioEquipo />;
  if (!direccion && !participa) return inicio;
  const pestana = (k: string, nombre: string, on: boolean, ir: () => void, cuantos = 0) => <button key={k} type="button" role="tab" aria-selected={on} className={`chip${on ? ' on' : ''}`} onClick={ir}>{nombre}{cuantos > 0 && <span className="inicio-falta" title={cuantos === 1 ? 'Te falta 1 cosa para la reunión' : `Te faltan ${cuantos} cosas para la reunión`}>{cuantos}</span>}</button>;
  return (
    <>
      <div className="inicio-pestanas" role="tablist" aria-label="Inicio">
        {direccion ? <>{pestana('comercial', 'Comercial', !enEos && vista === 'comercial', () => elegir('comercial'))}{pestana('produccion', 'Producción y entregas', !enEos && vista === 'produccion', () => elegir('produccion'))}</>
          : pestana('inicio', 'Inicio', !enEos, () => setQ({}))}
        {participa && pestana('eos', 'EOS', enEos, () => setQ({ eos: '1' }), n)}
      </div>
      {enEos ? <Suspense fallback={<div className="content"><Cargando /></div>}><InicioEos alCambiar={falta.reload} /></Suspense> : inicio}
    </>
  );
}

// Una empresa sin negocios ni pedidos (src/empresa.ts): las tareas y los accesos a lo que usa.
function InicioSimple() {
  const { meta } = useMeta();
  const tasks = useAsync(() => http<{ results: Activity[] }>('GET', `/tasks${qs({ due: 'today', limit: 8 })}`), []);
  const accesos = [
    { a: '/contacts', nombre: 'Contactos', detalle: 'Las personas y su permiso de marketing', ve: !esOperaciones(meta.me) },
    { a: '/companies', nombre: 'Empresas', detalle: 'Los clientes y quién los atiende', ve: true },
    { a: '/marketing', nombre: 'Email marketing', detalle: 'Campañas, plantillas y segmentos', ve: meta.me.role === 'admin' || esMarketing(meta.me) },
    { a: '/documentos', nombre: 'Documentos', detalle: 'Catálogos con seguimiento y secuencias', ve: !esOperaciones(meta.me) },
  ].filter((x) => x.ve);
  return (
    <div className="content">
      <div className="page-head"><h1>Hola, {saludoDe(meta.me)}</h1></div>
      <div className="kpis">
        {accesos.map((x) => <Link key={x.a} to={x.a} className="panel kpi"><div className="value" style={{ fontSize: 18 }}>{x.nombre}</div><div className="small muted">{x.detalle}</div></Link>)}
      </div>
      <div className="panel">
        <div className="panel-head"><h2>Tareas para hoy y vencidas</h2><Link to="/tasks" className="small">Todas</Link></div>
        {tasks.data?.results.length ? tasks.data.results.map((t) => (
          <div key={t.id} className="assoc-item">
            <div className="grow"><div className="ellipsis">{t.subject}</div><div className="small muted">{t.links.map((l) => l.name).join(' · ')}</div></div>
            <span className={`small${t.due_at && Date.parse(t.due_at) < Date.now() ? ' overdue' : ' muted'}`}>{fmtDate(t.due_at, true)}</span>
          </div>
        )) : tasks.loading ? <Cargando texto="Buscando tus tareas…" /> : <div className="empty">No tenés tareas para hoy.</div>}
      </div>
    </div>
  );
}

function InicioEquipo() {
  const { meta } = useMeta();
  // Perfil Ventas: siempre sus números (el servidor no le da los del equipo).
  const ventas = esVentas(meta.me);
  // Perfil Producción: Inicio con sus tareas, sin los números de ventas.
  const prod = esOperaciones(meta.me);
  // Marketing: los números de negocios de todo el equipo; sin la estimación ni los pedidos (son de cada vendedora).
  const mkt = esMarketing(meta.me);
  const [owner, setOwner] = useState(mkt || (!ventas && (meta.me.role === 'admin' || meta.me.role === 'manager')) ? 'all' : 'me');
  const [unidades, setUnidades] = useState<string[]>([]);
  // Bloques «EOS - KPIs» que se ven arriba: con alguno, su estimación de 7 días reemplaza la de abajo (que no filtra atípicos).
  const [eos, setEos] = useState(0);
  const u = unidades.length ? unidades.join(',') : undefined;
  const dash = useAsync(() => http<Dash>('GET', `/dashboard${qs({ owner, unidades: u })}`), [owner, u]);
  // Estimación de ventas, pedidos y producciones (forecast.ts). Sin filtro de unidad: es lo de la vendedora.
  const vend = useAsync(() => prod || mkt ? Promise.resolve(null) : http<Vendedora>('GET', `/dashboard/vendedora${qs({ owner })}`), [owner]);
  const v = vend.data;
  const tasks = useAsync(() => http<{ results: Activity[] }>('GET', `/tasks${qs({ due: 'today', limit: 8, unidades: u })}`), [u]);
  const closed = meta.pipelines.flatMap((p) => p.stages.filter((s) => s.is_closed).map((s) => s.id));
  const stale = useAsync(() => prod ? Promise.resolve({ results: [] as CrmRecord[], total: 0 }) : http<{ results: CrmRecord[]; total: number }>('GET', `/records/deal${qs({
    filters: [
      ...(owner === 'all' ? [] : [{ prop: 'owner_id', op: 'eq', value: owner }]),
      ...(unidades.length ? [{ prop: '__unidad', op: 'in', values: unidades }] : []),
      { prop: 'dealstage', op: 'not_in', values: closed },
      { prop: 'notes_last_updated', op: 'before_days_ago', value: 14 },
    ],
    sort: 'amount', dir: 'desc', limit: 8,
  })}`), [owner, u]);
  const d = dash.data;
  const sum = (xs: Array<{ n: number; amount?: number }> = [], k: 'n' | 'amount' = 'n') => xs.reduce((a, x) => a + Number(x[k] ?? 0), 0);
  const month = new Date().toLocaleDateString('es-AR', { month: 'long' });
  const openOnly = (d?.open ?? []).filter((x) => !stageOf(meta, x.stage_id)?.stage.is_closed);
  const byPipe = meta.pipelines.map((p) => ({ p, rows: openOnly.filter((x) => x.pipeline_id === p.id) })).filter((x) => x.rows.length);
  return (
    <div className="content">
      <div className="page-head">
        <h1>Hola, {saludoDe(meta.me)}</h1>
        <UnidadFilter value={unidades} onChange={setUnidades} />
        {/* Back office: sus números o los de una persona que atiende (el servidor no le da otros). */}
        {ventas && atiende(meta.me).length > 0 && <Select className="input" style={{ width: 220 }} value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Ver datos de">
          <option value="me">Mis números</option>
          {meta.users.filter((u) => atiende(meta.me).includes(u.id)).map((u) => <option key={u.id} value={u.id}>Los de {u.name}</option>)}
        </Select>}
        {!ventas && !prod && <Select className="input" style={{ width: 220 }} value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Ver datos de">
          <option value="me">Mis números</option>
          <option value="all">Todo el equipo</option>
          {meta.users.filter((u) => u.active && u.id !== meta.me.id).map((u) => <option key={u.id} value={u.id}>{userOption(u)}</option>)}
        </Select>}
      </div>
      {/* EOS - KPIs de Formas Shop y NoEstres, arriba de todo (Eos.tsx, eos.ts): de quien se mira, uno por unidad. */}
      {!prod && !mkt && <EosComercial owner={owner} unidades={u} onBloques={setEos} />}
      {/* La charla semanal con la IA, a quien participa (Charla.tsx). */}
      <CharlaInicio />
      <CotizacionesInicio />
      {!prod && !mkt && <NovedadesEmpresas />}
      <div className="kpis">
        <div className="panel kpi"><div className="label">Tareas vencidas</div><div className={`value${d?.tasks.overdue ? ' overdue' : ''}`}>{d?.tasks.overdue ?? '–'}</div><Link className="small" to="/tasks">Ver tareas</Link></div>
        <div className="panel kpi"><div className="label">Para hoy</div><div className="value">{d?.tasks.today ?? '–'}</div></div>
        {!prod && <>
        <div className="panel kpi"><div className="label">Negocios abiertos</div><div className="value">{sum(openOnly)}</div><div className="small muted">{fmtMoney(sum(openOnly, 'amount'))}</div></div>
        <div className="panel kpi"><div className="label">Ganado en {month}</div><div className="value">{fmtMoney(sum(d?.won, 'amount'))}</div><div className="small muted">{sum(d?.won)} {sum(d?.won) === 1 ? 'negocio' : 'negocios'}</div></div>
        <div className="panel kpi"><div className="label">Negocios nuevos en {month}</div><div className="value">{sum(d?.created)}</div></div>
        </>}
      </div>
      {!prod && !mkt && <div className="kpis">
        {!eos && <div className="panel kpi" title="Lo que se espera ganar en los próximos 7 días: cada negocio abierto por la probabilidad de ganarlo en ese plazo, según los negocios parecidos del último año (misma etapa, mismo tiempo quieto)">
          <div className="label">Estimado próximos 7 días</div><div className="value">{v ? fmtMoney(v.estimacion.semana) || '$ 0' : '–'}</div>
          <div className="small muted">{v ? `${v.estimacion.negocios_semana} ${v.estimacion.negocios_semana === 1 ? 'negocio' : 'negocios'} con chance esta semana` : ''}</div></div>}
        <div className="panel kpi" title="Lo mismo para los próximos 30 días (incluye la semana)">
          <div className="label">Estimado próximos 30 días</div><div className="value">{v ? fmtMoney(v.estimacion.mes) || '$ 0' : '–'}</div>
          <div className="small muted">{v ? `cierre ${pct(v.estimacion.tasa_cierre)} · lag ${v.estimacion.lag_mediana == null ? '—' : `${Math.round(v.estimacion.lag_mediana)} días`}` : ''}</div></div>
        <div className="panel kpi" title="Pedidos no entregados ni anulados"><div className="label">Pedidos abiertos</div><div className="value">{v?.pedidos.abiertos ?? '–'}</div>
          <div className="small muted">{v ? `${v.pedidos.previos.n} por arrancar · ${v.pedidos.produccion.n} en producción · ${v.pedidos.listos.n} listos` : ''}</div></div>
        <div className="panel kpi" title="Artículos de sus pedidos que hoy se están produciendo (pedidos al proveedor, en depósito, en el impresor, con logo o en revisión)">
          <div className="label">Producciones en curso hoy</div><div className="value">{v?.producciones.articulos ?? '–'}</div>
          <div className="small muted">{v ? `en ${v.producciones.pedidos} ${v.producciones.pedidos === 1 ? 'pedido' : 'pedidos'}` : ''}</div></div>
      </div>}
      <div className="grid-2">
        {!mkt && <NcInicio />}
        {!mkt && <MuestrasInicio />}
        <div className="panel">
          <div className="panel-head"><h2>Tareas para hoy y vencidas</h2><Link to="/tasks" className="small">Todas</Link></div>
          {tasks.data?.results.length ? tasks.data.results.map((t) => (
            <div key={t.id} className="assoc-item">
              <div className="grow"><div className="ellipsis">{t.subject}</div><div className="small muted">{t.links.map((l) => l.name).join(' · ')}</div></div>
              <ContactarClienteLista t={t} />
              <span className={`small${t.due_at && Date.parse(t.due_at) < Date.now() ? ' overdue' : ' muted'}`}>{fmtDate(t.due_at, true)}</span>
            </div>
          )) : <div className="empty">Nada pendiente para hoy.</div>}
        </div>
        {!prod && <>
        {!mkt && <div className="panel">
          <div className="panel-head"><h2>Lo que más pesa en los próximos 30 días</h2><span className="small muted" title="Probabilidad de ganarlo en 30 días y monto esperado">chance · esperado</span></div>
          {v?.estimacion.negocios.length ? v.estimacion.negocios.map((n) => (
            <div key={n.id} className="assoc-item">
              <div className="grow" style={{ minWidth: 0 }}><Link to={recordUrl('deal', n.id)} className="ellipsis" style={{ display: 'block' }}>{n.name}</Link>
                <div className="small muted">{stageOf(meta, n.stage_id)?.stage.label} · {n.dias_en_etapa} días en la etapa{owner === 'all' ? <> · <UserChip id={n.owner_id} size="xs" /></> : null}{n.fuente === 'equipo' ? ' · según el equipo' : ''}</div></div>
              <span className="small num" style={{ textAlign: 'right' }} title={`Probabilidad de ganarlo: ${pct(n.p)} en total, ${pct(n.p7)} en 7 días, ${pct(n.p30)} en 30 días (${n.parecidos} negocios parecidos). Monto ${fmtMoney(n.amount)}.`}>
                {pct(n.p30)} · <b>{fmtMoney(n.esperado_mes)}</b></span>
            </div>
          )) : <div className="empty">{vend.loading ? <Cargando chico texto="Calculando…" /> : 'Sin negocios con chance de cerrarse en 30 días.'}</div>}
          {v && v.estimacion.fuentes.etapa > 0 && <div className="small muted" style={{ padding: '8px 20px' }}>{v.estimacion.fuentes.etapa} negocios sin historial parecido: no suman a la estimación.</div>}
        </div>}
        {/* Los clientes que escribieron por WhatsApp y nadie les contestó (Consultas.tsx, darwin.ts). */}
        <SinRespuestaInicio />
        <div className="panel">
          <div className="panel-head"><h2>Negocios sin actividad hace 14 días</h2><span className="muted small">{stale.data?.total ?? ''}</span></div>
          {stale.data?.results.length ? stale.data.results.map((r) => (
            <div key={r.id} className="assoc-item">
              <div className="grow" style={{ minWidth: 0 }}><Link to={recordUrl('deal', r.id)} className="ellipsis" style={{ display: 'block' }}>{r.name}</Link>
                <div className="small muted">{stageOf(meta, r.props.dealstage)?.stage.label} · <UserChip id={r.props.owner_id} size="xs" /></div></div>
              <span className="small num">{fmtMoney(r.props.amount)}</span>
            </div>
          )) : <div className="empty">Todo con movimiento.</div>}
        </div>
        <div className="panel">
          <div className="panel-head"><h2>Pipeline abierto</h2></div>
          <div className="panel-body stack">
            {byPipe.map(({ p, rows }) => (
              <div key={p.id}>
                <div className="row"><b className="grow">{p.label}</b><span className="small num">{sum(rows)} · {fmtMoney(sum(rows, 'amount'))}</span></div>
                {p.stages.filter((s) => !s.is_closed).map((s) => {
                  const r = rows.find((x) => x.stage_id === s.id);
                  if (!r) return null;
                  const max = Math.max(...rows.map((x) => x.n));
                  return (
                    <Link key={s.id} to={`/deals?view=board`} className="row small" style={{ color: 'inherit', padding: '2px 0' }}>
                      <span style={{ width: 170 }} className="ellipsis">{s.label}</span>
                      <span className="grow" style={{ background: 'var(--sunken)', borderRadius: 3, height: 8 }}><i style={{ display: 'block', height: 8, borderRadius: 3, background: 'var(--viz-1)', width: `${(r.n / max) * 100}%` }} /></span>
                      <span className="num" style={{ width: 34, textAlign: 'right' }}>{r.n}</span>
                    </Link>
                  );
                })}
              </div>
            ))}
            {!byPipe.length && <div className="muted">Sin negocios abiertos.</div>}
          </div>
        </div>
        <div className="panel">
          <div className="panel-head"><h2>Ganado en {month}{ventas ? '' : ' por vendedora'}</h2></div>
          <div className="panel-body stack">
            {Object.entries((d?.won ?? []).reduce<Record<string, { n: number; amount: number }>>((acc, w) => {
              const k = String(w.owner_id); acc[k] = { n: (acc[k]?.n ?? 0) + w.n, amount: (acc[k]?.amount ?? 0) + w.amount }; return acc;
            }, {})).sort((a, b) => b[1].amount - a[1].amount).map(([o, v]) => (
              <div key={o} className="row"><span className="grow" style={{ minWidth: 0 }}><UserChip id={o === 'null' ? null : o} /></span><span className="small muted">{v.n} {v.n === 1 ? 'negocio' : 'negocios'}</span><b className="num">{fmtMoney(v.amount)}</b></div>
            ))}
            {!d?.won.length && <div className="muted">Todavía no hay cierres ganados este mes.</div>}
            {d?.lost.length ? <>
              <h3 style={{ marginTop: 10 }}>Motivos de pérdida en {month}</h3>
              {d.lost.map((l) => <div key={l.motivo ?? 'x'} className="row small"><span className="grow">{l.motivo ?? 'Sin motivo cargado'}</span><span className="num">{l.n}</span></div>)}
            </> : null}
          </div>
        </div>
        </>}
      </div>
    </div>
  );
}
