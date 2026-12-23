import { useState } from 'react';
import type { GrupoApi, TiemposApi } from '../../../src/worker/tiemposApi';
import { http, useAsync, fmtDate } from '../lib';
import { MostrarOcultar } from '../botones';
import { ThCol, filtrarPorTexto, totalTexto, useOrden } from '../tablas';

// Configuración → Salud del Hub → «Solidez de la base» (parte 5; pedido de Rodrigo del 17/12/2026; src/worker/saludBase.ts,
// docs/SALUD.md): el semáforo de la base D1 de todo el Hub, para ver venir los problemas de escala antes de que aparezca
// «La base del CRM está con mucha carga». Solo administradores. Lo mismo lee la guardia de Claude con salud_base.

type Nivel = 'rojo' | 'amarillo';
interface Alerta { nivel: Nivel; clave: string; titulo: string; detalle: string; arreglo?: string }
interface Consulta { consulta: string; veces: number; ms: number; msProm: number; filasLeidas: number; filasDevueltas: number | null; plan?: string[]; recorre?: string[] }
interface Respuesta {
  semaforo: 'verde' | Nivel; alertas: Alerta[]; limiteBytes: number;
  informe: {
    tiemposApi?: TiemposApi;
    at: string; base: { bytes: number | null; tablas: number | null }; consultas: Consulta[]; minutosOcupados: number; corrida: string | null;
    integraciones?: Array<{ clave: string; nombre: string; critica: boolean; configurada: boolean; ok: boolean; detalle: string; aviso?: string; vence?: string | null }>;
    worker?: { medido: boolean; porEstado: Array<{ estado: string; pedidos: number }>; cpuP99: number };
    sobrecargas?: {
      medido: boolean; total24: number;
      motivos?: Array<{ motivo: string; n: number }>;
      minutos?: Array<{ minuto: string; n: number; principal?: string; principalVeces?: number; principalMs?: number }>;
      donde: Array<{ origen: string; donde: string; nombre?: string | null; n: number }>;
    };
  } | null;
  tablas: Array<{ tabla: string; filas: number; haceUnaSemana: number | null }>;
  corridas: Array<{ cron: string; corridas: number; postergadas?: number; msMax: number; msProm: number; pasos: Array<{ paso: string; ms: number }> }>;
}

const SEMAFORO = { verde: ['ok', 'Bien'], amarillo: ['warn', 'Para mirar'], rojo: ['bad', 'Urgente'] } as const;
const CRON: Record<string, string> = {
  '*/10 * * * *': 'ClickUp y Finnegans (cada 10 min)',
  '4-59/10 * * * *': 'Mantenimiento (cada 10 min)',
  '5-59/10 * * * *': 'Avisos, Gmail y calendario (cada 10 min)',
  '2-59/5 * * * *': 'Campañas de marketing (cada 5 min)',
};
const n = (x: number | null | undefined) => (x == null ? '—' : Math.round(x).toLocaleString('es-AR'));
const tam = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(2)} GB` : `${(b / 1024 ** 2).toFixed(0)} MB`);
const seg = (ms: number) => (ms >= 60_000 ? `${(ms / 60_000).toFixed(1)} min` : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`);

function Consultas({ consultas }: { consultas: Consulta[] }) {
  const [q, setQ] = useState('');
  const [plan, setPlan] = useState<number | null>(null);
  const visibles = filtrarPorTexto(consultas, q, (c) => [c.consulta, ...(c.recorre ?? [])]);
  const { filas, orden, setOrden } = useOrden(visibles, {
    consulta: (c) => c.consulta, veces: (c) => c.veces, tiempo: (c) => c.ms, prom: (c) => c.msProm, leidas: (c) => c.filasLeidas,
    indice: (c) => (c.recorre?.length ? 1 : 0),
  }, { col: 'tiempo', dir: 'desc' }, 'salud-base-consultas');
  return (
    <div className="stack">
      <input className="input" placeholder="Buscar consulta o tabla…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar consulta" style={{ maxWidth: 320 }} />
      <div className="table-wrap" style={{ maxHeight: 420 }}><table className="grid">
        <thead><tr>
          <ThCol col="consulta" orden={orden} onOrden={setOrden}>Consulta</ThCol>
          <ThCol col="veces" orden={orden} onOrden={setOrden} num>Veces</ThCol>
          <ThCol col="tiempo" orden={orden} onOrden={setOrden} num>Tiempo de base</ThCol>
          <ThCol col="prom" orden={orden} onOrden={setOrden} num>Cada una</ThCol>
          <ThCol col="leidas" orden={orden} onOrden={setOrden} num>Filas leídas</ThCol>
          <ThCol col="indice" orden={orden} onOrden={setOrden}>Índice</ThCol>
        </tr></thead>
        <tbody>{filas.map((c, i) => (
          <tr key={i} style={{ cursor: c.plan ? 'pointer' : undefined }} onClick={() => setPlan(plan === i ? null : i)}>
            <td style={{ maxWidth: 520, whiteSpace: 'normal', overflowWrap: 'anywhere' }}><code className="small">{c.consulta.slice(0, 220)}</code>
              {plan === i && c.plan && <pre className="small muted" style={{ whiteSpace: 'pre-wrap', margin: '6px 0 0' }}>{c.plan.join('\n')}</pre>}</td>
            <td className="numcell">{n(c.veces)}</td>
            <td className="numcell">{seg(c.ms)}</td>
            <td className="numcell">{c.msProm} ms</td>
            <td className="numcell">{n(c.filasLeidas)}{c.filasDevueltas ? <div className="small muted">devuelve {n(c.filasDevueltas)}</div> : null}</td>
            <td>{c.recorre?.length ? <span className="tag warn" title="Según el plan, lee la tabla entera">Falta en {c.recorre.join(', ')}</span> : c.plan ? <span className="tag ok">Usa índice</span> : <span className="small muted">—</span>}</td>
          </tr>
        ))}</tbody>
      </table>
        {!filas.length && <div className="empty">{q ? 'Ninguna consulta coincide.' : 'Sin consultas medidas.'}</div>}
      </div>
      <div className="small muted">{totalTexto(filas.length, consultas.length, 'consulta', 'consultas')} de las últimas 24 h · tocá una para ver su plan</div>
    </div>
  );
}

const ORIGEN: Record<string, string> = { pantalla: 'Pantalla', token: 'Token de API', conector: 'Claude', tarea: 'Tarea programada', integracion: 'Integración' };
function Ocupada({ donde }: { donde: NonNullable<NonNullable<Respuesta['informe']>['sobrecargas']>['donde'] }) {
  const { filas, orden, setOrden } = useOrden(donde, {
    origen: (d) => ORIGEN[d.origen] ?? d.origen, donde: (d) => d.donde, quien: (d) => d.nombre ?? '', veces: (d) => d.n,
  }, { col: 'veces', dir: 'desc' }, 'salud-base-ocupada');
  return (
    <div className="stack">
      <div className="table-wrap"><table className="grid">
        <thead><tr><ThCol col="origen" orden={orden} onOrden={setOrden}>Desde</ThCol><ThCol col="donde" orden={orden} onOrden={setOrden}>Dónde</ThCol>
          <ThCol col="quien" orden={orden} onOrden={setOrden}>Quién</ThCol><ThCol col="veces" orden={orden} onOrden={setOrden} num>Veces</ThCol></tr></thead>
        <tbody>{filas.map((d, i) => (
          <tr key={i}><td>{ORIGEN[d.origen] ?? d.origen}</td><td><code className="small">{d.donde}</code></td><td>{d.nombre ?? '—'}</td><td className="numcell">{n(d.n)}</td></tr>
        ))}</tbody>
      </table></div>
      <div className="small muted">{totalTexto(filas.length, donde.length, 'lugar', 'lugares')}</div>
    </div>
  );
}

function Conexiones({ lista }: { lista: NonNullable<NonNullable<Respuesta['informe']>['integraciones']> }) {
  const estado = (i: (typeof lista)[number]) => (!i.configurada ? 3 : !i.ok ? 0 : i.aviso ? 1 : 2);
  const { filas, orden, setOrden } = useOrden(lista, {
    nombre: (i) => i.nombre, estado, vence: (i) => i.vence ?? null,
  }, { col: 'estado', dir: 'asc' }, 'salud-base-conexiones');
  return (
    <div className="stack">
      <div className="table-wrap"><table className="grid">
        <thead><tr><ThCol col="nombre" orden={orden} onOrden={setOrden}>Servicio</ThCol><ThCol col="estado" orden={orden} onOrden={setOrden}>Estado</ThCol>
          <th className="nosort">Detalle</th><ThCol col="vence" orden={orden} onOrden={setOrden}>Vence la clave</ThCol></tr></thead>
        <tbody>{filas.map((i) => (
          <tr key={i.clave}>
            <td>{i.nombre}{i.critica && <span className="small muted"> · frena el trabajo</span>}</td>
            <td>{!i.configurada ? <span className="small muted">Sin configurar</span> : !i.ok ? <span className="tag bad">No anda</span> : i.aviso ? <span className="tag warn">Mirar</span> : <span className="tag ok">Anda</span>}</td>
            <td className="small" style={{ whiteSpace: 'normal', maxWidth: 460 }}>{i.aviso ?? i.detalle}</td>
            <td className="small">{i.vence ? fmtDate(i.vence) : '—'}</td>
          </tr>
        ))}</tbody>
      </table></div>
      <div className="small muted">{totalTexto(filas.length, lista.length, 'servicio', 'servicios')} · se prueban una vez por día, sin cambiar nada</div>
    </div>
  );
}

function Tablas({ tablas }: { tablas: Respuesta['tablas'] }) {
  const { filas, orden, setOrden } = useOrden(tablas, {
    tabla: (t) => t.tabla, filas: (t) => t.filas, crece: (t) => (t.haceUnaSemana ? t.filas / t.haceUnaSemana - 1 : null),
  }, { col: 'filas', dir: 'desc' }, 'salud-base-tablas');
  return (
    <div className="stack">
      <div className="table-wrap" style={{ maxHeight: 360 }}><table className="grid">
        <thead><tr><ThCol col="tabla" orden={orden} onOrden={setOrden}>Tabla</ThCol><ThCol col="filas" orden={orden} onOrden={setOrden} num>Filas (aprox.)</ThCol>
          <ThCol col="crece" orden={orden} onOrden={setOrden} num>En 7 días</ThCol></tr></thead>
        <tbody>{filas.map((t) => {
          const crece = t.haceUnaSemana ? t.filas / t.haceUnaSemana - 1 : null;
          return (
            <tr key={t.tabla}><td><code className="small">{t.tabla}</code></td><td className="numcell">{n(t.filas)}</td>
              <td className="numcell">{crece == null ? '—' : <span className={crece > 0.25 ? 'tag warn' : undefined}>{crece >= 0 ? '+' : ''}{Math.round(crece * 100)} %</span>}</td></tr>
          );
        })}</tbody>
      </table>
        {!filas.length && <div className="empty">Sin medir todavía.</div>}
      </div>
      <div className="small muted">Las {tablas.length} tablas más grandes</div>
    </div>
  );
}

function Corridas({ corridas }: { corridas: Respuesta['corridas'] }) {
  const { filas, orden, setOrden } = useOrden(corridas, {
    cron: (c) => CRON[c.cron] ?? c.cron, corridas: (c) => c.corridas, prom: (c) => c.msProm, max: (c) => c.msMax,
  }, { col: 'max', dir: 'desc' }, 'salud-base-corridas');
  return (
    <div className="stack">
      <div className="table-wrap"><table className="grid">
        <thead><tr><ThCol col="cron" orden={orden} onOrden={setOrden}>Tarea programada</ThCol><ThCol col="corridas" orden={orden} onOrden={setOrden} num>Corridas</ThCol>
          <ThCol col="prom" orden={orden} onOrden={setOrden} num>Promedio</ThCol><ThCol col="max" orden={orden} onOrden={setOrden} num>La más larga</ThCol>
          <th className="nosort">Lo que más tarda</th></tr></thead>
        <tbody>{filas.map((c) => (
          <tr key={c.cron}><td>{CRON[c.cron] ?? c.cron}
            {!!c.postergadas && <div className="small muted">Se postergó {c.postergadas === 1 ? '1 vez' : `${c.postergadas} veces`}</div>}
          </td><td className="numcell">{c.corridas}</td><td className="numcell">{seg(c.msProm)}</td><td className="numcell">{seg(c.msMax)}</td>
            <td className="small" style={{ whiteSpace: 'normal' }}>{c.pasos.slice(0, 3).map((p) => `${p.paso} ${seg(p.ms)}`).join(' · ') || '—'}</td></tr>
        ))}</tbody>
      </table>
        {!filas.length && <div className="empty">Todavía no hay corridas medidas.</div>}
      </div>
      <div className="small muted">Últimas 24 h</div>
    </div>
  );
}

const GRUPO: Record<GrupoApi, string> = {
  lecturas: 'Lecturas', acciones: 'Acciones', token: 'API con token', integracion: 'Integraciones', conector: 'Conector',
};
const porcentaje = (parte: number, total: number) => total
  ? (parte / total).toLocaleString('es-AR', { style: 'percent', maximumFractionDigits: 3 }) : '—';

function Tiempos({ datos }: { datos: TiemposApi }) {
  const pantalla = datos.grupos.filter((g) => g.grupo === 'lecturas' || g.grupo === 'acciones');
  const suma = (k: 'n' | 'ocupada' | 'aciertos' | 'cargas') => pantalla.reduce((s, g) => s + g[k], 0);
  return (
    <div className="stack">
      <h3 style={{ margin: 0 }}>Tiempos de la API en 24 h</h3>
      <div className="small muted">Desde que el servidor recibe el pedido hasta que prepara la respuesta. No incluye la red ni el tiempo de dibujar la pantalla.</div>
      {pantalla.map((g) => (
        <div key={g.grupo}><b>{GRUPO[g.grupo]}</b> · {porcentaje(g.rapidas, g.ok)} en menos de {g.grupo === 'lecturas' ? '1 s' : '500 ms'}
          <span className="small muted"> · {n(g.ok)} de {n(g.n)} solicitudes exitosas · objetivo del 95 % entre las exitosas</span></div>
      ))}
      {suma('n') > 0 && <div><b>Base ocupada</b> · {porcentaje(suma('ocupada'), suma('n'))} de las solicitudes de pantalla
        <span className="small muted"> · objetivo menor al 0,1 %</span></div>}
      {suma('cargas') > 0 && <div><b>Configuración de inicio</b> · {porcentaje(suma('aciertos'), suma('cargas'))} de {n(suma('cargas'))} aperturas reutilizaron la caché</div>}
      <details>
        <summary>Rutas con más tiempo acumulado</summary>
        <ul>{datos.rutas.map((r) => (
          <li key={r.grupo + r.ruta}><code className="small" style={{ overflowWrap: 'anywhere' }}>{r.ruta}</code>
            <div className="small muted">{GRUPO[r.grupo]} · {n(r.n)} solicitudes · {n(r.ms / r.n)} ms en promedio · {seg(r.ms)} en total · {n(r.ocupada)} con la base ocupada</div></li>
        ))}</ul>
      </details>
    </div>
  );
}

export default function SolidezBase() {
  const r = useAsync(() => http<Respuesta>('GET', '/salud/base'), []);
  const [ver, setVer] = useState(false);
  const d = r.data;
  const inf = d?.informe;
  const [clase, texto] = SEMAFORO[d?.semaforo ?? 'verde'];
  const uso = inf?.base.bytes && d ? inf.base.bytes / d.limiteBytes : null;
  return (
    <div className="panel"><div className="panel-head"><h2>Solidez del Hub</h2>{d && <span className={`tag ${clase}`}>{texto}</span>}</div>
      <div className="panel-body stack">
        <p className="small muted" style={{ margin: 0 }}>
          Para ver venir los problemas de la base antes de que aparezca «mucha carga»: consultas pesadas o sin índice, tablas que crecen rápido, el tamaño
          contra el límite de D1, minutos con la base ocupada y tareas programadas que se pisan. Se mide todas las madrugadas; la guardia de Claude propone los arreglos.
        </p>
        {r.error && <div className="small" style={{ color: 'var(--bad)' }}>{r.error}</div>}
        {d && <>
          {inf && <span className="small">
            Último informe: {fmtDate(inf.at, true)}
            {inf.base.bytes ? ` · ${tam(inf.base.bytes)} de ${tam(d.limiteBytes)} (${Math.round(uso! * 100)} %)` : ''}
            {inf.base.tablas ? ` · ${inf.base.tablas} tablas` : ''}
            {` · ${inf.minutosOcupados} minutos muy ocupados en 24 h`}
            {inf.sobrecargas?.medido ? ` · ${n(inf.sobrecargas.total24)} veces «base ocupada»` : ''}
            {inf.worker?.medido ? ` · ${n(inf.worker.porEstado.reduce((a, r) => a + r.pedidos, 0))} pedidos al Hub, ${n(inf.worker.porEstado.filter((r) => r.estado !== 'success' && r.estado !== 'clientDisconnected').reduce((a, r) => a + r.pedidos, 0))} con error` : ''}
            {inf.corrida && <> · <a href={inf.corrida} target="_blank" rel="noreferrer">ver la corrida</a></>}
          </span>}
          {uso != null && <div aria-hidden="true" style={{ height: 6, borderRadius: 3, background: 'var(--line)', overflow: 'hidden', maxWidth: 420 }}>
            <div style={{ width: `${Math.min(100, Math.max(1, uso * 100))}%`, height: '100%', background: uso >= 0.8 ? 'var(--bad)' : uso >= 0.5 ? 'var(--warn)' : 'var(--ok)' }} /></div>}
          {inf?.tiemposApi && <Tiempos datos={inf.tiemposApi} />}
          {d.alertas.length ? (
            <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
              {d.alertas.map((a) => (
                <li key={a.clave} style={{ marginBottom: 6 }}>
                  <span className={`tag ${a.nivel === 'rojo' ? 'bad' : 'warn'}`} style={{ marginRight: 6 }}>{a.nivel === 'rojo' ? 'Urgente' : 'Mirar'}</span>
                  <b>{a.titulo}</b> <span className="muted">{a.detalle}</span>
                  {a.arreglo && <div className="muted">Arreglo: {a.arreglo}</div>}
                </li>
              ))}
            </ul>
          ) : <span className="small muted">No hay nada para mirar.</span>}
          <div><MostrarOcultar abierto={ver} onClick={() => setVer(!ver)}>{ver ? 'Ocultar detalle' : 'Mostrar detalle'}</MostrarOcultar></div>
          {ver && <>
            <h3 style={{ margin: '8px 0 0' }}>Consultas más pesadas</h3>
            <Consultas consultas={inf?.consultas ?? []} />
            {!!inf?.integraciones?.length && <>
              <h3 style={{ margin: '8px 0 0' }}>Conexiones con otros servicios</h3>
              <Conexiones lista={inf.integraciones} />
            </>}
            {!!inf?.sobrecargas?.donde.length && <>
              <h3 style={{ margin: '8px 0 0' }}>«Base ocupada» en 24 h</h3>
              {!!inf.sobrecargas.motivos?.length && <div>{inf.sobrecargas.motivos.map((m) => `${m.motivo} (${n(m.n)})`).join(' · ')}</div>}
              {!!inf.sobrecargas.minutos?.length && <details>
                <summary>Minutos con más avisos y consulta que más tiempo llevó en cada uno</summary>
                <ul>{inf.sobrecargas.minutos.map((m) => (
                  <li key={m.minuto}>{fmtDate(m.minuto + ':00Z', true)} · {n(m.n)} avisos
                    {m.principal && <> · {seg(m.principalMs ?? 0)} en {n(m.principalVeces)} ejecuciones
                      <div><code className="small" style={{ overflowWrap: 'anywhere' }}>{m.principal}</code></div></>}
                  </li>
                ))}</ul>
              </details>}
              <div className="muted small">Estas rutas recibieron el aviso. La coincidencia con una consulta pesada es una pista para investigar el origen.</div>
              <Ocupada donde={inf.sobrecargas.donde} />
            </>}
            <h3 style={{ margin: '8px 0 0' }}>Tablas</h3>
            <Tablas tablas={d.tablas} />
            <h3 style={{ margin: '8px 0 0' }}>Tareas programadas</h3>
            <Corridas corridas={d.corridas} />
          </>}
        </>}
      </div>
    </div>
  );
}

// ---------- Arriba de todo: el riesgo de falla en 7 días y los 7 frentes (PR C) ----------

interface Resumen {
  riesgo: number; riesgoAyer: number | null; semaforo: 'verde' | Nivel; informeAt: string | null;
  motivos: Array<{ titulo: string; aporte: number }>;
  frentes: Array<{ clave: string; nombre: string; estado: 'verde' | Nivel; avisos: number }>;
}

export function RiesgoHub() {
  const r = useAsync(() => http<Resumen>('GET', '/salud/resumen'), []);
  const d = r.data;
  if (r.error) return <div className="small" style={{ color: 'var(--bad)' }}>{r.error}</div>;
  if (!d) return null;
  const color = d.riesgo >= 30 ? 'var(--bad)' : d.riesgo >= 10 ? 'var(--warn)' : 'var(--ok)';
  const cambio = d.riesgoAyer == null ? null : d.riesgo - d.riesgoAyer;
  return (
    <div className="panel"><div className="panel-body stack">
      <div className="row" style={{ gap: 16, alignItems: 'baseline', flexWrap: 'wrap' }}>
        <span style={{ fontSize: 36, fontWeight: 700, color, lineHeight: 1 }}>{d.riesgo} %</span>
        <span>de riesgo de que el Hub falle en los próximos 7 días
          {cambio != null && cambio !== 0 && <span className="small muted"> ({cambio > 0 ? 'subió' : 'bajó'} {Math.abs(cambio)} desde ayer)</span>}</span>
      </div>
      {d.motivos.length ? <div className="small">Sobre todo por: {d.motivos.map((m) => m.titulo).join(' · ')}</div>
        : <div className="small muted">No hay nada que lo empuje para arriba.</div>}
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        {d.frentes.map((f) => (
          <span key={f.clave} className={`tag ${f.estado === 'rojo' ? 'bad' : f.estado === 'amarillo' ? 'warn' : 'ok'}`} title={f.avisos ? `${f.avisos} aviso(s)` : 'Bien'}>{f.nombre}{f.avisos ? ` · ${f.avisos}` : ''}</span>
        ))}
      </div>
      <div className="small muted">
        Junta todo lo de abajo: errores, chequeos de datos, prueba de humo, la base, el servidor, las conexiones y las tareas programadas.
        Es una estimación que se ajusta con los incidentes reales{d.informeAt ? ` · informe del ${fmtDate(d.informeAt, true)}` : ''}.
      </div>
    </div></div>
  );
}
