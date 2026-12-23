import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { http, Icon, Cargando, useAsync, useMeta, recordUrl } from '../lib';
import { EstadoCliente } from '../components';
import { NuevaTarea } from '../TareaPanel';
import { Select } from '../Select';
import { ThCol, useOrden, filtrarPorTexto, totalTexto } from '../tablas';
import { BarraPie } from '../vistas';

// Email marketing, parte 7 (src/worker/seguimiento.ts, docs/EMAIL-MARKETING.md): los resultados arriba de la ficha de una
// campaña real. Cada número abre abajo la lista de quiénes son. Tablero (enviados, entregados, abrieron, clickearon, CTR, CTOR, rebotes y spam, bajas), por estado del cliente, cómo fue llegando
// por hora y quiénes clickearon, abrieron o no abrieron, con link al contacto. Lo ven Marketing y Admin (la ficha ya es solo
// de ellos). Los clics de antivirus no cuentan; las aperturas de Apple Mail son estimadas.

export interface Metricas {
  seguimiento: boolean; enviados: number; entregados: number; abrieron: number; abrieron_solo_apple: number; clickearon: number; por_confirmar: number; clics: number;
  tasa_apertura: number | null; ctr: number | null; ctor: number | null; rebotes: number; quejas: number; bajas: number; descartados_antivirus: number;
  links: Array<{ clave: string; n: number; url: string; clics: number; personas: number }>;
  por_hora: Array<{ hora: string; aperturas: number; clics: number }>;
  por_estado: PorEstado[];
}
type Que = 'enviados' | 'apertura' | 'clic' | 'por_confirmar' | 'sin_abrir' | 'rebotes' | 'bajas';
type PorEstado = { estado: string } & Record<Que, number>;
interface Foco { que: Que; estado: string }   // qué lista se ve en «Quiénes»; estado vacío = todos
interface Quien { envio_id: number; email: string; contact_id: number | null; name: string | null; comercial: string | null;
  empresa_id: number | null; empresa: string | null; estado_cliente: string; comercial_id: number | null; enviado_at: string | null; baja_at: string | null;
  queja_at: string | null; rebote: string | null; abierto_at: string | null; clic_at: string | null; clic_dudoso_at: string | null; clics: number; links: string[] }

const n = (x: number) => (x ?? 0).toLocaleString('es-AR');
const pct = (x: number | null) => (x == null ? '–' : `${x.toLocaleString('es-AR', { maximumFractionDigits: 1 })} %`);
const ZONA = 'America/Argentina/Buenos_Aires';
const hora = (iso: string | null) => {
  if (!iso) return '';
  const p = Object.fromEntries(new Intl.DateTimeFormat('es-AR', { timeZone: ZONA, weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
    .formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.weekday} ${p.day}/${p.month} ${p.hour}:${p.minute}`;
};
// Un link para mostrar: sin https:// y, si es de WhatsApp, el texto que deja escrito.
export function nombreLink(url: string) {
  try {
    const u = new URL(url);
    if (/whatsapp\.com$|wa\.me$/.test(u.hostname)) return `WhatsApp: «${(u.searchParams.get('text') ?? '').slice(0, 60)}»`;
    return `${u.hostname.replace(/^www\./, '')}${u.pathname === '/' ? '' : u.pathname}`;
  } catch { return url; }
}

export function MetricasCampana({ id, nombre, iniciada }: { id: number; nombre: string; iniciada: string | null }) {
  const res = useAsync(() => http<Metricas>('GET', `/marketing/campanas/${id}/metricas`), [id]);
  const m = res.data;
  const [foco, setFoco] = useState<Foco | null>(null);
  const lista = useRef<HTMLDivElement>(null);
  const abrir = (que: Que, estado = '') => { setFoco({ que, estado }); requestAnimationFrame(() => lista.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })); };
  if (res.error) return <div className="panel panel-body small muted">{res.error}</div>;
  if (!m) return <div className="panel panel-body"><Cargando chico /></div>;
  const tile = (titulo: string, valor: string, sub: string, clase = '', que?: Que, cuantos = 0) => (
    <div className="mk-kpi"><div className="mk-kpi-l">{titulo}</div>
      <div className={`mk-kpi-v ${clase}`}>{que && cuantos > 0 ? <button type="button" className="mk-num" title="Ver quiénes son" aria-label={`${titulo}: ${valor}, ver quiénes son`} onClick={() => abrir(que)}>{valor}</button> : valor}</div>
      <div className="mk-kpi-s">{sub}</div></div>
  );
  const sinMedir = !m.seguimiento || (m.enviados > 0 && m.abrieron === 0 && m.clickearon === 0 && m.por_hora.length === 0);
  return (
    <div className="stack" style={{ gap: 12, marginTop: 12 }}>
      <div className="panel">
        <div className="panel-head"><h3>Resultados</h3><span className="grow" />
          <button type="button" className="btn sm icon" title="Actualizar" aria-label="Actualizar resultados" onClick={res.reload}><Icon name="refresh" size={15} /></button></div>
        <div className="mk-kpis">
          {tile('Enviados', n(m.enviados), m.entregados ? `${n(m.entregados)} entregados` : 'esperando a SES', '', 'enviados', m.enviados)}
          {tile('Abrieron', n(m.abrieron), `${pct(m.tasa_apertura)} · estimado*`, '', 'apertura', m.abrieron)}
          {tile('Clickearon', n(m.clickearon), `CTR ${pct(m.ctr)} · ${n(m.clics)} ${m.clics === 1 ? 'clic' : 'clics'}`, '', 'clic', m.clickearon)}
          {m.por_confirmar > 0 && tile('Por confirmar', n(m.por_confirmar), 'clics dudosos', '', 'por_confirmar', m.por_confirmar)}
          {tile('CTOR', pct(m.ctor), 'clic sobre abiertos')}
          {tile('Rebotes · spam', `${n(m.rebotes)} · ${n(m.quejas)}`, 'ya en la supresión', m.rebotes + m.quejas ? 'mk-kpi-neg' : '', 'rebotes', m.rebotes + m.quejas)}
          {tile('Bajas', n(m.bajas), m.entregados ? pct(Math.round((m.bajas / m.entregados) * 1000) / 10) : '', '', 'bajas', m.bajas)}
        </div>
        <div className="panel-body small muted" style={{ paddingTop: 0 }}>
          {sinMedir && !m.seguimiento && <div><b>La medición de aperturas y clics está apagada</b> (Email marketing → Envío): estos mails salen sin contarlas.</div>}
          {sinMedir && m.seguimiento && <div>Todavía no hay aperturas ni clics. Si la campaña salió antes de que el Hub midiera, no se pueden recuperar.</div>}
          * Las aperturas son estimadas: Apple Mail abre los mails solo{m.abrieron_solo_apple ? ` (${n(m.abrieron_solo_apple)} solo por eso)` : ''} y otros lectores no bajan imágenes. Los clics son el dato firme.
          {m.descartados_antivirus > 0 && <> No cuentan {n(m.descartados_antivirus)} {m.descartados_antivirus === 1 ? 'apertura o clic' : 'aperturas o clics'} automáticos: los antivirus y filtros de correo abren el mail y prueban los links en los primeros 2 minutos.</>}
          {m.por_confirmar > 0 && <div style={{ marginTop: 6 }}><b>Por confirmar:</b> tocaron un link entre 2 y 10 minutos después de recibir el mail, pero algo hace pensar en un antivirus: no lo habían abierto antes, vino de una red que ya actuó así o fueron varios de la misma empresa casi a la vez. No suman en «Clickearon».</div>}
        </div>
      </div>
      {m.por_estado?.length > 0 && <PorEstadoCliente filas={m.por_estado} abrir={abrir} />}
      {m.enviados > 0 && <div ref={lista} className="mk-quienes"><Quienes id={id} nombre={nombre} m={m} foco={foco ?? { que: m.clickearon ? 'clic' : 'apertura', estado: '' }} setFoco={setFoco} /></div>}
      {m.por_hora.length > 0 && <Evolucion horas={m.por_hora} desde={iniciada} />}
      {m.links.length > 0 && <Links id={id} links={m.links} total={m.clickearon} />}
      {m.clickearon > 0 && <QueSalio id={id} />}
    </div>
  );
}

// Cómo fue llegando: aperturas y clics por hora, desde que salió hasta 72 horas después (o hasta la última).
function Evolucion({ horas, desde }: { horas: Metricas['por_hora']; desde: string | null }) {
  const serie = useMemo(() => {
    const t0 = Date.parse(`${(desde ?? `${horas[0].hora}:00:00Z`).slice(0, 13)}:00:00Z`);
    const mapa = new Map(horas.map((h) => [Date.parse(`${h.hora}:00:00Z`), h]));
    const ultimo = Math.max(...mapa.keys());
    const total = Math.min(Math.max(Math.round((ultimo - t0) / 3600_000) + 1, 12), 72);
    return Array.from({ length: total }, (_, i) => {
      const h = mapa.get(t0 + i * 3600_000);
      return { t: t0 + i * 3600_000, a: h?.aperturas ?? 0, c: h?.clics ?? 0 };
    });
  }, [horas, desde]);
  const W = 1060, H = 180, L = 30, B = 22, T = 10;
  const max = Math.max(4, ...serie.map((s) => Math.max(s.a, s.c)));
  const x = (i: number) => L + (i * (W - L - 8)) / Math.max(serie.length - 1, 1);
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const linea = (k: 'a' | 'c') => serie.map((s, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(s[k]).toFixed(1)}`).join(' ');
  const etiquetas = serie.map((s, i) => ({ i, d: new Date(s.t) })).filter(({ d, i }) => i === 0 || d.toLocaleString('es-AR', { timeZone: ZONA, hour: '2-digit', hour12: false }) === '00');
  const tot = serie.reduce((s, h) => s + h.a, 0);
  let acum = 0; let mitad = 0;
  for (const [i, s] of serie.entries()) { acum += s.a; if (acum >= tot / 2) { mitad = i + 1; break; } }
  return (
    <div className="panel"><div className="panel-head"><h3>Cómo fue llegando</h3><span className="small muted">por hora, desde que salió</span></div>
      <div className="panel-body">
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Aperturas y clics por hora" style={{ maxWidth: W, display: 'block' }}>
          {[0, 0.5, 1].map((f) => <g key={f}><line x1={L} x2={W - 8} y1={y(max * f)} y2={y(max * f)} stroke="var(--viz-grid)" />
            <text x={L - 6} y={y(max * f) + 3} textAnchor="end" fontSize="10" fill="var(--text-3)">{Math.round(max * f)}</text></g>)}
          {etiquetas.map(({ i, d }) => <text key={i} x={x(i)} y={H - 6} fontSize="10" fill="var(--text-3)" textAnchor={i === 0 ? 'start' : 'middle'}>
            {d.toLocaleString('es-AR', { timeZone: ZONA, weekday: 'short', hour: '2-digit', hour12: false })} h</text>)}
          <path d={linea('a')} fill="none" stroke="var(--viz-1)" strokeWidth="2" />
          <path d={linea('c')} fill="none" stroke="var(--viz-2)" strokeWidth="2" />
          {serie.map((s, i) => <rect key={i} x={x(i) - 4} y={T} width={8} height={H - T - B} fill="transparent"><title>{`${new Date(s.t).toLocaleString('es-AR', { timeZone: ZONA, weekday: 'short', hour: '2-digit', minute: '2-digit' })}: ${s.a} aperturas, ${s.c} clics`}</title></rect>)}
        </svg>
        <div className="row wrap small" style={{ gap: 14, marginTop: 6, alignItems: 'center' }}>
          <span><span className="mk-ley" style={{ background: 'var(--viz-1)' }} />Aperturas</span>
          <span><span className="mk-ley" style={{ background: 'var(--viz-2)' }} />Clics</span>
          <span className="grow" />
          {tot > 0 && <span className="muted">La mitad de las aperturas llegó en {mitad <= 1 ? 'la primera hora' : `las primeras ${mitad} horas`}</span>}
        </div>
      </div>
    </div>
  );
}

// La clave de un link (igual que claveLink en src/worker/seguimiento.ts): el destino sin UTM; los catálogos, por su documento.
export function claveLink(u: string) {
  const cat = /\/d\/mk\/c\/[^/]+\/(\d+)(?:[?#]|$)/.exec(u);
  if (cat) return `catalogo:${cat[1]}`;
  try { const x = new URL(u); for (const k of [...x.searchParams.keys()]) if (k.startsWith('utm_')) x.searchParams.delete(k); return x.toString(); } catch { return u; }
}

// Del verde (pocos) al rojo (muchos), sobre el mail.
const calor = (f: number) => {
  const a = 0.18 + 0.5 * f;
  return f < 0.5 ? `rgba(140, 198, 63, ${a})` : `rgba(${Math.round(140 + 61 * (f - 0.5) * 2)}, ${Math.round(198 - 134 * (f - 0.5) * 2)}, ${Math.round(63 - 5 * (f - 0.5) * 2)}, ${a})`;
};

// Qué tocaron: el mail con cada link pintado según sus clics (o personas) y, al lado, la lista. Un mismo destino en varios
// lugares del mail (la imagen y el botón, por ejemplo) se cuenta junto y se pinta igual en los dos.
function Links({ id, links, total }: { id: number; links: Metricas['links']; total: number }) {
  const [por, setPor] = useState<'clics' | 'personas'>('clics');
  const mapa = useAsync(() => http<{ html: string }>('GET', `/marketing/campanas/${id}/mapa`), [id]);
  const frame = useRef<HTMLIFrameElement>(null);
  const [cajas, setCajas] = useState<Array<{ clave: string; x: number; y: number; w: number; h: number }>>([]);
  const [alto, setAlto] = useState(400);
  const porClave = useMemo(() => new Map(links.map((l) => [l.clave, l])), [links]);
  const max = Math.max(...links.map((l) => l[por]), 1);
  const suma = links.reduce((s, l) => s + l[por], 0) || 1;
  const medir = () => {
    const doc = frame.current?.contentDocument;
    if (!doc?.body) return;
    setAlto(doc.documentElement.scrollHeight);
    const out: typeof cajas = [];
    doc.querySelectorAll<HTMLAnchorElement>('a[href]').forEach((a) => {
      const clave = claveLink(a.href);
      if (!porClave.has(clave)) return;
      const r = (a.querySelector('img') ?? a).getBoundingClientRect();
      if (r.width && r.height) out.push({ clave, x: r.left, y: r.top, w: r.width, h: r.height });
    });
    setCajas(out);
  };
  useEffect(() => { const t = setTimeout(medir, 300); return () => clearTimeout(t); });
  const sinUbicar = links.filter((l) => !cajas.some((c) => c.clave === l.clave));
  return (
    <div className="panel"><div className="panel-head" style={{ flexWrap: 'wrap', gap: 8 }}><h3>Qué tocaron</h3><span className="small muted">mapa de calor sobre el mail</span><span className="grow" />
      <div className="row" style={{ gap: 6 }}>{(['clics', 'personas'] as const).map((k) =>
        <button key={k} type="button" className={`chip${por === k ? ' on' : ''}`} aria-pressed={por === k} onClick={() => setPor(k)}>{k === 'clics' ? 'Clics' : 'Personas'}</button>)}</div></div>
      <div className="panel-body mk-mapa">
        <div className="mk-mapa-mail">
          {!mapa.data ? <Cargando chico /> : (
            <div style={{ position: 'relative' }}>
              <iframe ref={frame} title="El mail con el mapa de calor" srcDoc={mapa.data.html} onLoad={medir} sandbox="allow-same-origin"
                style={{ width: '100%', height: alto, border: 0, display: 'block', borderRadius: 8, pointerEvents: 'none' }} />
              {cajas.map((c, i) => {
                const l = porClave.get(c.clave)!;
                return (
                  <div key={i} className="mk-mapa-caja" style={{ left: c.x - 3, top: c.y - 3, width: c.w + 6, height: c.h + 6, background: calor(l[por] / max) }}
                    title={`${nombreLink(l.url)}: ${n(l.clics)} clics de ${n(l.personas)} ${l.personas === 1 ? 'persona' : 'personas'}`}>
                    <span className={`mk-mapa-tag${c.h < 60 ? ' afuera' : ''}`}>{n(l[por])} · {Math.round((l[por] / suma) * 100)} %</span>
                  </div>
                );
              })}
            </div>
          )}
          <div className="row small muted" style={{ gap: 8, alignItems: 'center', marginTop: 8 }}>Menos <span className="mk-mapa-escala" /> Más</div>
        </div>
        <div className="stack" style={{ gap: 8, minWidth: 0 }}>
          {links.map((l) => (
            <div key={l.clave} className="mk-link-fila">
              <a href={l.url} target="_blank" rel="noreferrer noopener" className="mk-link-nombre" title={l.url}>{nombreLink(l.url)}</a>
              <span className="mk-link-barra"><span style={{ width: `${(l[por] / max) * 100}%` }} /></span>
              <span className="numcell small">{n(l.clics)} · {n(l.personas)} {l.personas === 1 ? 'persona' : 'personas'}{total ? ` (${Math.round((l.personas / total) * 100)} %)` : ''}</span>
            </div>
          ))}
          {mapa.data && sinUbicar.length > 0 && <div className="small muted">{sinUbicar.length === 1 ? 'Un link no está' : `${sinUbicar.length} links no están`} en el mail de ahora (se cambió o venía de un bloque que solo veían algunos).</div>}
          <div className="small muted">Si el mismo link está en varios lugares del mail, sus clics se cuentan juntos.</div>
        </div>
      </div>
    </div>
  );
}

// Por estado del cliente (el de hoy, según las compras de su empresa): enviados, abrieron, clickearon y bajas de cada uno.
// Cada número abre «Quiénes» con esa gente: por ejemplo, los clientes perdidos que tocaron un link.
const COLUMNAS_ESTADO = [['enviados', 'Enviados'], ['apertura', 'Abrieron'], ['clic', 'Clickearon'], ['por_confirmar', 'Por confirmar'], ['bajas', 'Bajas']] as const;
function PorEstadoCliente({ filas: todas, abrir }: { filas: PorEstado[]; abrir: (que: Que, estado: string) => void }) {
  const columnas = COLUMNAS_ESTADO.filter(([k]) => k !== 'por_confirmar' || todas.some((x) => x.por_confirmar > 0));
  const { filas, orden, setOrden } = useOrden(todas, {
    estado: (x) => todas.indexOf(x), enviados: (x) => x.enviados, apertura: (x) => x.apertura, clic: (x) => x.clic, por_confirmar: (x) => x.por_confirmar, bajas: (x) => x.bajas,
  }, null, 'campana-por-estado');
  return (
    <div className="panel"><div className="panel-head" style={{ flexWrap: 'wrap', gap: 8 }}><h3>Por estado del cliente</h3><span className="small muted">tocá un número para ver quiénes son</span></div>
      <div className="panel-body">
        <div className="table-wrap"><table className="grid mk-por-estado">
          <thead><tr>
            <ThCol col="estado" orden={orden} onOrden={setOrden}>Estado</ThCol>
            {columnas.map(([k, t]) => <ThCol key={k} col={k} orden={orden} onOrden={setOrden} num>{t}</ThCol>)}
          </tr></thead>
          <tbody>{filas.map((x) => (
            <tr key={x.estado}><td><EstadoCliente value={x.estado} /></td>
              {columnas.map(([k, t]) => <td key={k} className="numcell">
                {k !== 'enviados' && x[k] > 0 && <span className="small muted mk-pct">{Math.round((x[k] / x.enviados) * 100)} %</span>}
                {x[k] > 0 ? <button type="button" className="mk-num" title="Ver quiénes son" aria-label={`${x.estado}, ${t.toLowerCase()}: ${n(x[k])}, ver quiénes son`} onClick={() => abrir(k, x.estado)}>{n(x[k])}</button>
                  : <span className="muted">0</span>}</td>)}
            </tr>))}</tbody>
        </table></div>
        <div className="small muted" style={{ marginTop: 8 }}>
          Es el estado de hoy de la empresa de cada contacto, según sus compras: puede haber cambiado desde que salió el mail.
          {todas.some((x) => x.estado === 'Sin estado') && ' «Sin estado»: sin empresa cargada o sin compras registradas.'}
        </div>
      </div>
    </div>
  );
}

const PESTANAS: ReadonlyArray<readonly [Que, string]> = [['clic', 'Clickearon'], ['por_confirmar', 'Por confirmar'], ['apertura', 'Abrieron'], ['sin_abrir', 'No abrieron'], ['enviados', 'Enviados'], ['rebotes', 'Rebotes y spam'], ['bajas', 'Bajas']];
const CUANDO: Record<Que, readonly [string, (x: Quien) => string | null]> = {
  clic: ['Primer clic', (x) => x.clic_at], por_confirmar: ['Primer clic', (x) => x.clic_dudoso_at], apertura: ['Primera apertura', (x) => x.abierto_at], sin_abrir: ['Enviado', (x) => x.enviado_at],
  enviados: ['Enviado', (x) => x.enviado_at], rebotes: ['Enviado', (x) => x.enviado_at], bajas: ['Baja', (x) => x.baja_at],
};
const VACIO: Record<Que, string> = {
  clic: 'Todavía nadie tocó un link.', por_confirmar: 'No hay clics por confirmar.', apertura: 'Todavía nadie lo abrió.', sin_abrir: 'Todos los que lo recibieron lo abrieron.',
  enviados: 'Todavía no salió ningún mail.', rebotes: 'No rebotó ninguno ni lo marcaron como spam.', bajas: 'Nadie se dio de baja.',
};
const MOTIVO_TAREA: Partial<Record<Que, string>> = { clic: 'tocó un link de', por_confirmar: 'puede haber tocado un link de', apertura: 'abrió', sin_abrir: 'no abrió', bajas: 'se dio de baja con' };
const TOPE = 1000;
function Quienes({ id, nombre, m, foco, setFoco }: { id: number; nombre: string; m: Metricas; foco: Foco; setFoco: (f: Foco) => void }) {
  const { meta } = useMeta();
  const { que, estado } = foco;
  const res = useAsync(() => http<{ quienes: Quien[] }>('GET', `/marketing/campanas/${id}/quienes?que=${que}&limite=${TOPE}${estado ? `&estado=${encodeURIComponent(estado)}` : ''}`), [id, que, estado]);
  const [q, setQ] = useState('');
  const [tarea, setTarea] = useState<Quien | null>(null);
  const todos = res.data?.quienes ?? [];
  const visibles = filtrarPorTexto(todos, q, (x) => [x.name, x.email, x.empresa, x.comercial, ...x.links.map(nombreLink)]);
  const [tituloCuando, cuando] = CUANDO[que];
  const { filas, orden, setOrden } = useOrden(visibles, {
    contacto: (x) => x.name || x.email,
    empresa: (x) => x.empresa,
    estado: (x) => x.estado_cliente,
    comercial: (x) => x.comercial,
    toco: (x) => x.links.map(nombreLink).join(', '),
    clics: (x) => x.clics,
    paso: (x) => (x.queja_at ? 'Spam' : 'Rebotó'),
    cuando,
  }, null, 'campana-quienes');
  const estados = m.por_estado ?? [];
  const cuantos = (k: Que) => estados.filter((x) => !estado || x.estado === estado).reduce((s, x) => s + (x[k] ?? 0), 0);
  const conLinks = que === 'clic' || que === 'por_confirmar';
  const puedeCrear = meta.me.role !== 'viewer';
  return (
    <div className="panel"><div className="panel-head" style={{ flexWrap: 'wrap', gap: 8 }}><h3>Quiénes</h3>
      <div className="row wrap" style={{ gap: 6 }}>{PESTANAS.filter(([k]) => k === que || !['por_confirmar', 'rebotes', 'bajas'].includes(k) || cuantos(k) > 0).map(([k, t]) =>
        <button key={k} type="button" className={`chip${que === k ? ' on' : ''}`} aria-pressed={que === k} onClick={() => setFoco({ que: k, estado })}>{t} ({n(cuantos(k))})</button>)}</div></div>
      <div className="panel-body">
        <div className="toolbar"><div className="search"><Icon name="search" /><input className="input" placeholder="Buscar contacto, empresa o comercial…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar en quiénes" /></div>
          <Select value={estado} onChange={(e) => setFoco({ que, estado: e.target.value })} aria-label="Estado del cliente" style={{ width: 'auto' }}>
            <option value="">Estado: todos</option>
            {[...new Set([...estados.map((x) => x.estado), ...(estado ? [estado] : [])])].map((x) => <option key={x} value={x}>Estado: {x}</option>)}
          </Select></div>
        {res.error ? <div className="small muted" role="alert">{res.error} <button type="button" className="btn sm" onClick={res.reload}>Reintentar</button></div> : !res.data ? <Cargando chico /> : (
          <div className="table-wrap tabla-alta" style={{ marginTop: 8 }}>
            <table className="grid">
              <thead><tr>
                <ThCol col="contacto" orden={orden} onOrden={setOrden}>Contacto</ThCol>
                <ThCol col="empresa" orden={orden} onOrden={setOrden}>Empresa</ThCol>
                {!estado && <ThCol col="estado" orden={orden} onOrden={setOrden}>Estado</ThCol>}
                <ThCol col="comercial" orden={orden} onOrden={setOrden}>Comercial</ThCol>
                {conLinks && <ThCol col="toco" orden={orden} onOrden={setOrden}>Qué tocó</ThCol>}
                {conLinks && <ThCol col="clics" orden={orden} onOrden={setOrden} num>Clics</ThCol>}
                {que === 'rebotes' && <ThCol col="paso" orden={orden} onOrden={setOrden}>Qué pasó</ThCol>}
                <ThCol col="cuando" orden={orden} onOrden={setOrden}>{tituloCuando}</ThCol>
                {puedeCrear && <th aria-label="Acciones" />}
              </tr></thead>
              <tbody>
                {filas.map((x) => (
                  <tr key={x.envio_id}>
                    <td>{x.contact_id ? <Link to={recordUrl('contact', x.contact_id)}>{x.name || x.email}</Link> : x.email}<div className="small muted">{x.email}</div></td>
                    <td className="small">{x.empresa_id ? <Link to={recordUrl('company', x.empresa_id)}>{x.empresa || 'Empresa'}</Link> : <span className="muted">Sin empresa</span>}</td>
                    {!estado && <td><EstadoCliente value={x.estado_cliente} /></td>}
                    <td className="small">{x.comercial ?? <span className="muted">Sin comercial</span>}</td>
                    {conLinks && <td className="small mk-toco" title={x.links.map(nombreLink).join(', ')}>{x.links.map(nombreLink).join(', ')}</td>}
                    {conLinks && <td className="numcell">{n(x.clics)}</td>}
                    {que === 'rebotes' && <td className="small">{x.queja_at ? 'Lo marcó como spam' : 'Rebotó'}</td>}
                    <td className="small muted" style={{ whiteSpace: 'nowrap' }}>{hora(cuando(x))}</td>
                    {puedeCrear && <td className="numcell">{x.contact_id != null && <button type="button" className="btn sm" onClick={() => setTarea(x)}>Crear tarea</button>}</td>}
                  </tr>
                ))}
                {!filas.length && <tr><td className="vacio-tabla" colSpan={8}>{q.trim() ? `Nadie con «${q.trim()}».` : estado ? 'Nadie con ese estado.' : VACIO[que]}</td></tr>}
              </tbody>
            </table>
          </div>
        )}
        {todos.length === TOPE && <div className="small muted" style={{ marginTop: 6 }}>Se muestran los primeros {n(TOPE)}.</div>}
      </div>
      {res.data && <BarraPie onRecargar={res.reload} total={totalTexto(visibles.length, todos.length, 'persona', 'personas')} />}
      {tarea && <NuevaTarea onClose={() => setTarea(null)} onCreated={() => setTarea(null)} inicial={{
        // Para su comercial, si sigue activo; si no, para quien la crea.
        owner_id: meta.users.some((u) => u.id === tarea.comercial_id && u.active && !u.deleted_at) ? tarea.comercial_id! : undefined,
        subject: `Llamar a ${tarea.name || tarea.email}${MOTIVO_TAREA[que] ? `: ${MOTIVO_TAREA[que]} «${nombre}»` : ''}`, task_type: 'call',
        links: [{ id: tarea.contact_id!, type: 'contact', name: tarea.name || tarea.email }, ...(tarea.empresa_id ? [{ id: tarea.empresa_id, type: 'company' as const, name: tarea.empresa || 'Empresa' }] : [])],
      }} />}
    </div>
  );
}

interface QueSalio {
  clickearon: number;
  whatsapp: { cantidad: number; contactos: Array<{ contact_id: number; name: string | null }> };
  negocios: { cantidad: number; monto: number; lista: Fila[] };
  pedidos: { cantidad: number; monto: number; lista: Fila[] } | null;
  ventanas: { whatsapp_dias: number; negocios_dias: number };
}
interface Fila { id: number; name: string; amount: number | null; created_at: string; contacto: string | null }
const plata = (x: number) => (x ? `$ ${Math.round(x).toLocaleString('es-AR')}` : '—');

// Qué salió de la campaña: de quienes clickearon, WhatsApp en los 7 días y negocios y pedidos nuevos en los 30. Los pedidos,
// solo Admin (Marketing no ve pedidos ni ventas).
function QueSalio({ id }: { id: number }) {
  const res = useAsync(() => http<QueSalio>('GET', `/marketing/campanas/${id}/que-salio`), [id]);
  const [ver, setVer] = useState<'' | 'whatsapp' | 'negocios' | 'pedidos'>('');
  const d = res.data;
  const fila = (k: 'whatsapp' | 'negocios' | 'pedidos', titulo: string, cantidad: number, monto: string) => (
    <tr className="fila-clic" onClick={() => setVer(ver === k ? '' : k)}>
      <td><button type="button" className="btn sm ghost" aria-expanded={ver === k}>{ver === k ? '▾' : '▸'} {titulo}</button></td>
      <td className="numcell">{n(cantidad)}</td><td className="numcell">{monto}</td>
    </tr>
  );
  return (
    <div className="panel"><div className="panel-head"><h3>Qué salió de la campaña</h3><span className="small muted">de quienes clickearon</span></div>
      <div className="panel-body">
        {!d ? <Cargando chico /> : (
          <>
            <table className="grid mk-que-salio" data-sin-orden="resumen fijo de tres renglones, no es una lista">
              <thead><tr><th>Qué</th><th className="numcol">Cantidad</th><th className="numcol">Monto</th></tr></thead>
              <tbody>
                {fila('whatsapp', `Escribieron por WhatsApp (en ${d.ventanas.whatsapp_dias} días)`, d.whatsapp.cantidad, '')}
                {ver === 'whatsapp' && <tr><td colSpan={3} className="small">{d.whatsapp.contactos.length
                  ? d.whatsapp.contactos.map((c, i) => <span key={c.contact_id}>{i ? ', ' : ''}<Link to={recordUrl('contact', c.contact_id)}>{c.name || 'Contacto'}</Link></span>)
                  : <span className="muted">Nadie todavía.</span>}</td></tr>}
                {fila('negocios', `Negocios nuevos (en ${d.ventanas.negocios_dias} días)`, d.negocios.cantidad, plata(d.negocios.monto))}
                {ver === 'negocios' && <Lista tipo="deal" filas={d.negocios.lista} />}
                {d.pedidos && fila('pedidos', `Pedidos nuevos (en ${d.ventanas.negocios_dias} días)`, d.pedidos.cantidad, plata(d.pedidos.monto))}
                {d.pedidos && ver === 'pedidos' && <Lista tipo="order" filas={d.pedidos.lista} />}
              </tbody>
            </table>
            <div className="small muted" style={{ marginTop: 8 }}>
              Cuenta lo del contacto y lo de su empresa después del primer clic de cada uno: es lo que pasó después, no prueba que haya sido por el mail.
              {!d.pedidos && ' Los pedidos los ve un administrador.'}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
function Lista({ tipo, filas }: { tipo: 'deal' | 'order'; filas: Fila[] }) {
  return (
    <tr><td colSpan={3} className="small">
      {filas.length ? <ul style={{ margin: 0, paddingLeft: 18 }}>{filas.map((f) =>
        <li key={f.id}><Link to={recordUrl(tipo, f.id)}>{f.name || (tipo === 'deal' ? 'Negocio' : 'Pedido')}</Link>
          <span className="muted"> · {plata(f.amount ?? 0)}{f.contacto ? ` · clickeó ${f.contacto}` : ''} · {hora(f.created_at)}</span></li>)}</ul>
        : <span className="muted">Ninguno todavía.</span>}
    </td></tr>
  );
}
