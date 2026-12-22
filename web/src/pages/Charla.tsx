import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { http, qs, useAsync, useMeta, useToast, Icon, Cargando, fmtDate, recordUrl, propOf, esVentas, type ObjectType } from '../lib';
import { filaClic } from '../botones';
import { ThCol, useOrden, filtrarPorTexto, totalTexto } from '../tablas';
import { BarraPie } from '../vistas';
import { InputNumero, PropertyInput } from '../components';
import { abrirLlamada, useCharlaEnCurso } from '../CharlaLlamada';

// Charla semanal con la IA (pedido de Rodrigo del 08/12/2026; src/worker/charlas.ts, docs/CHARLAS.md).
//
// «Mi charla»: la vendedora ve los temas de la semana, toca «Empezar» y habla con el agente de voz (ElevenLabs) desde el
// navegador. Al terminar, el Hub arma las propuestas de cambios y acá mismo las aprueba (corrigiendo si hace falta) o las
// descarta: nada se guarda sin su OK. Los administradores ven además las charlas de todas y la configuración.

// tipo: negocio, empresa o abierta (desde el 17/12/2026, la charla de gerente comercial); pedido y tarea, charlas anteriores.
interface Tema {
  n: number; tipo: 'negocio' | 'empresa' | 'abierta' | 'pedido' | 'tarea'; seccion?: string; id: number; record_id: number | null; nombre: string; empresa: string | null;
  etapa: string | null; monto: number | null; moneda: string | null; detalle: string; pregunta: string; tareas?: Array<{ id: number; nombre: string }>;
}
const SECCION: Record<string, string> = {
  seguimiento: 'Lo que prometiste', cierre: 'Próximo cierre', riesgo: 'Negocio en riesgo', cliente_frio: 'Dejó de comprar',
  cuenta: 'Cuenta para crecer', oportunidades: 'Oportunidades nuevas', ayuda: 'En qué te ayudamos',
};
const temaUrl = (t: Tema) => (t.record_id && t.tipo !== 'tarea' && t.tipo !== 'abierta'
  ? recordUrl(t.tipo === 'negocio' ? 'deal' : t.tipo === 'empresa' ? 'company' : 'order', t.record_id) : null);
interface Propuesta { id: number; tipo: string; record_id: number | null; registro: string | null; object_type: ObjectType | null; datos: Record<string, any>; motivo: string | null; estado: string; resultado: string | null }
interface Charla {
  id: number; user_id: number; vendedora: string | null; semana: string; estado: string; agenda: Tema[]; resumen: string | null; puntos?: string[]; ayuda?: string[]; resumen_enviado_a?: string[]; duracion_seg: number | null; detalle: string | null;
  transcripcion: Array<{ rol: 'ia' | 'vendedora'; texto: string }> | null; propuestas: Propuesta[]; participa?: boolean; configurada?: boolean; terminada_at: string | null;
}
interface Fila { id: number; user_id: number; vendedora: string; semana: string; estado: string; duracion_seg: number | null; temas: number; pendientes: number; aprobadas: number }
type Unidad = 'corporate' | 'noestres' | 'shop';
interface Config {
  activa: boolean; participantes: number[]; dia: number; hora: number; agent_id: string; dolar: number; resumen_a: Partial<Record<Unidad, number[]>>;
  clave_elevenlabs: boolean; clave_claude: boolean;
}
const UNIDADES: Array<[Unidad, string]> = [['corporate', 'Corporate'], ['noestres', 'NoEstrés'], ['shop', 'Formas Shop']];

const ESTADO: Record<string, [string, string]> = {
  pendiente: ['Para hacer', 'info'], en_curso: ['En curso', 'warn'], procesando: ['Armando las propuestas…', 'warn'], para_revisar: ['Para revisar', 'warn'],
  revisada: ['Lista', 'ok'], sin_datos: ['Sin datos: se puede volver a hacer', 'bad'], error: ['Con error', 'bad'],
};
const DIAS = ['', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes'];
const minutos = (s: number | null) => (s ? `${Math.max(1, Math.round(s / 60))} min` : '');
const diaMes = (iso: string) => `${Number(iso.slice(8, 10))}/${Number(iso.slice(5, 7))}`;

export default function CharlaPage() {
  const { meta } = useMeta();
  const admin = meta.me.role === 'admin';
  // El link del mail del resumen (/charla?ver=N) abre esa charla.
  const [params] = useSearchParams();
  const ver = Number(params.get('ver')) || null;
  const [tab, setTab] = useState<'mia' | 'equipo' | 'config'>(ver && admin ? 'equipo' : 'mia');
  const [abierta, setAbierta] = useState<number | null>(ver);
  useEffect(() => { if (ver) { setAbierta(ver); if (admin) setTab('equipo'); } }, [ver, admin]);
  // Quien no es del lado comercial ni administrador solo entra por el link del mail, a mirar esa charla.
  if (!admin && !esVentas(meta.me)) {
    return <div className="content charla"><div className="page-head"><h1>Charla semanal</h1></div>
      {ver ? <CharlaVista id={ver} /> : <p className="muted">La charla semanal es del equipo comercial.</p>}</div>;
  }
  if (!admin && ver) {
    return <div className="content charla"><div className="page-head"><h1>Charla semanal</h1></div>
      <Link to="/charla" className="btn sm"><Icon name="chevron" size={14} />Mi charla</Link><CharlaVista id={ver} /></div>;
  }
  return (
    <div className="content charla">
      <div className="page-head"><h1>Charla semanal</h1></div>
      {admin && (
        <div className="tabs">
          <button type="button" className={`tab${tab === 'mia' ? ' on' : ''}`} onClick={() => { setTab('mia'); setAbierta(null); }}>Mi charla</button>
          <button type="button" className={`tab${tab === 'equipo' ? ' on' : ''}`} onClick={() => { setTab('equipo'); setAbierta(null); }}>Las de todas</button>
          <button type="button" className={`tab${tab === 'config' ? ' on' : ''}`} onClick={() => setTab('config')}>Configuración</button>
        </div>
      )}
      {tab === 'mia' && <MiCharla />}
      {tab === 'equipo' && (abierta ? <><button type="button" className="btn sm" onClick={() => setAbierta(null)}><Icon name="chevron" size={14} />Volver</button><CharlaVista id={abierta} /></> : <Equipo onAbrir={setAbierta} />)}
      {tab === 'config' && <Configuracion />}
    </div>
  );
}

function MiCharla() {
  const res = useAsync(() => http<Charla>('GET', '/charlas/mia'), []);
  if (res.error) return <p className="bad-text">{res.error}</p>;
  if (!res.data) return <Cargando />;
  return <CharlaDetalle c={res.data} propia onCambio={res.reload} />;
}

function CharlaVista({ id }: { id: number }) {
  const res = useAsync(() => http<Charla>('GET', `/charlas/${id}`), [id]);
  if (res.error) return <p className="bad-text">{res.error}</p>;
  if (!res.data) return <Cargando />;
  return <CharlaDetalle c={res.data} onCambio={res.reload} />;
}

function CharlaDetalle({ c, propia, onCambio }: { c: Charla; propia?: boolean; onCambio: () => void }) {
  const toast = useToast();
  const [est, nivel] = ESTADO[c.estado] ?? [c.estado, 'info'];
  // Mientras se arman las propuestas, se vuelve a preguntar cada 5 segundos.
  useEffect(() => {
    if (c.estado !== 'procesando') return;
    const t = setTimeout(onCambio, 5000);
    return () => clearTimeout(t);
  }, [c, onCambio]);
  const rearmar = async () => {
    try { await http('POST', `/charlas/${c.id}/agenda`); onCambio(); } catch (e) { toast((e as Error).message, true); }
  };
  const pendientes = c.propuestas.filter((p) => p.estado === 'pendiente' || p.estado === 'error');
  const porGuardar = c.propuestas.filter((p) => p.estado === 'pendiente');
  // «Hacer todos los cambios recomendados» (pedido de Rodrigo del 17/12/2026): cada uno con las reglas de la pantalla. Lo que
  // no se puede (por ejemplo, una etapa que pide un dato que no dijo) queda marcado con lo que falta para completarlo.
  const aprobarTodas = async () => {
    if (!confirm(`¿Hacer los ${porGuardar.length} ${porGuardar.length === 1 ? 'cambio recomendado' : 'cambios recomendados'} como están?`)) return;
    try {
      const r = await http<{ errores: string[]; guardados?: number }>('POST', `/charlas/${c.id}/aprobar-todas`);
      if (r.errores.length) toast(`Se guardaron ${r.guardados ?? 0}. Quedan ${r.errores.length} para completar: ${r.errores[0]}`, true);
      else toast('Listo, quedó todo guardado');
    } catch (e) { toast((e as Error).message, true); }
    onCambio();
  };
  // También si quedó «Lista» sin ningún cambio (por ejemplo, no se escuchó el micrófono): no se pierde nada.
  const puedeHablar = propia && (['pendiente', 'en_curso', 'sin_datos'].includes(c.estado) || (c.estado === 'revisada' && !c.propuestas.length));
  return (
    <div className="stack charla-cuerpo">
      <div className="row wrap">
        <b>{propia ? 'Tu charla' : `Charla de ${c.vendedora ?? '…'}`} · semana del {diaMes(c.semana)}</b>
        <span className={`tag ${nivel}`}>{est}</span>
        {c.duracion_seg ? <span className="small muted">{minutos(c.duracion_seg)}</span> : null}
      </div>
      {c.detalle && c.estado !== 'revisada' && <p className="small muted">{c.detalle}</p>}
      {propia && c.configurada === false && <p className="small muted">La charla todavía no está configurada (falta el agente de voz): avisale a un administrador.</p>}

      {(c.estado === 'pendiente' || puedeHablar) && (
        <section className="panel">
          <div className="panel-head"><h2>De qué vamos a hablar</h2>
            {c.estado === 'pendiente' && <button type="button" className="btn sm ghost" onClick={rearmar} title="Volver a armar la lista con lo de hoy"><Icon name="refresh" size={14} />Actualizar</button>}
          </div>
          <div className="charla-temas">
            {c.agenda.length === 0 && <p className="muted">No hay nada trabado esta semana. La charla va a ser cortita: solo novedades.</p>}
            {c.agenda.map((t) => {
              const url = temaUrl(t);
              return (
              <div key={t.n} className="charla-tema">
                <span className="charla-n">{t.n}</span>
                <div className="grow">
                  {t.seccion && t.tipo !== 'abierta' && <div className="small muted"><b>{SECCION[t.seccion] ?? t.seccion}</b></div>}
                  <div>{url ? <Link to={url}>{t.nombre}</Link> : <b>{t.nombre}</b>}
                    {t.empresa ? <span className="muted"> · {t.empresa}</span> : null}</div>
                  <div className="small muted">{t.detalle}</div>
                </div>
              </div>
              );
            })}
          </div>
        </section>
      )}

      {puedeHablar && c.configurada !== false && <Empezar c={c} onFin={onCambio} />}
      {c.estado === 'procesando' && <Cargando texto="Armando las propuestas con lo que hablaste… (tarda un minuto)" />}

      {c.propuestas.length > 0 && (
        <section className="panel">
          <div className="panel-head"><h2>Cambios para guardar en el Hub</h2>
            {porGuardar.length > 0 && <button type="button" className="btn sm primary" onClick={aprobarTodas}><Icon name="check" size={14} />Hacer todos los cambios recomendados</button>}
          </div>
          <p className="small muted charla-ayuda">Revisá cada uno: si algo no es así, corregilo antes de guardarlo o descartalo. Nada se guarda sin tu OK.</p>
          <div className="charla-props">{c.propuestas.map((p) => <PropuestaFila key={p.id} p={p} onCambio={onCambio} />)}</div>
        </section>
      )}

      {(c.puntos?.length || c.ayuda?.length) ? (
        <section className="panel">
          <div className="panel-head"><h2>Lo que se habló</h2></div>
          {c.puntos?.length ? <ul className="charla-puntos">{c.puntos.map((x, i) => <li key={i}>{x}</li>)}</ul> : null}
          {c.ayuda?.length ? <><b className="small">Pidió ayuda con</b><ul className="charla-puntos">{c.ayuda.map((x, i) => <li key={i}>{x}</li>)}</ul></> : null}
          {c.resumen_enviado_a?.length ? <p className="small muted">El resumen salió por mail a {c.resumen_enviado_a.join(', ')}.</p> : null}
        </section>
      ) : null}
      {c.resumen && (
        <section className="panel">
          <div className="panel-head"><h2>Resumen</h2></div>
          <p className="charla-resumen">{c.resumen}</p>
        </section>
      )}
      {c.transcripcion && c.transcripcion.length > 0 && (
        <details className="panel charla-trans">
          <summary>Lo que se habló</summary>
          {c.transcripcion.map((l, i) => <p key={i} className={l.rol}><b>{l.rol === 'ia' ? 'IA' : (c.vendedora ?? 'Vendedora').split(' ')[0]}:</b> {l.texto}</p>)}
        </details>
      )}
    </div>
  );
}

// El botón de la charla: abre la ventana de la llamada (CharlaLlamada.tsx), que sigue abierta aunque se cambie de pantalla.
function Empezar({ c, onFin }: { c: Charla; onFin: () => void }) {
  const enCurso = useCharlaEnCurso();
  const estaba = useRef(false);
  // Cuando termina la charla que se estaba haciendo, se vuelve a cargar (para ver «Armando las propuestas…»).
  useEffect(() => {
    if (enCurso?.charla.id === c.id) estaba.current = true;
    else if (estaba.current && !enCurso) { estaba.current = false; onFin(); }
    if (enCurso?.charla.id === c.id && enCurso.fase === 'lista') onFin();
  }, [enCurso?.charla.id, enCurso?.fase]); // eslint-disable-line react-hooks/exhaustive-deps
  if (enCurso) {
    return (
      <div className="charla-empezar">
        <button type="button" className="btn primary" onClick={() => abrirLlamada(c)}><Icon name="mic" size={18} />Volver a la charla en curso</button>
      </div>
    );
  }
  return (
    <div className="charla-empezar">
      <button type="button" className="btn primary" onClick={() => abrirLlamada(c)}><Icon name="mic" size={18} />{c.estado === 'pendiente' ? 'Empezar la charla' : 'Volver a hacer la charla'}</button>
      <span className="small muted">Unos {Math.max(3, c.agenda.length + 2)} minutos. Se abre una ventana con los temas y la conversación; la podés achicar y seguir usando el Hub.</span>
    </div>
  );
}

function PropuestaFila({ p, onCambio }: { p: Propuesta; onCambio: () => void }) {
  const toast = useToast();
  const { meta } = useMeta();
  const [datos, setDatos] = useState<Record<string, any>>(p.datos);
  const [ocupado, setOcupado] = useState(false);
  const abierta = p.estado === 'pendiente' || p.estado === 'error';
  const set = (k: string, v: unknown) => setDatos((d) => ({ ...d, [k]: v }));
  const revisar = async (accion: 'aprobar' | 'descartar') => {
    setOcupado(true);
    try { await http('POST', `/charlas/propuestas/${p.id}`, { accion, datos: accion === 'aprobar' ? datos : undefined }); onCambio(); }
    catch (e) { toast((e as Error).message, true); onCambio(); }
    setOcupado(false);
  };
  const reg = p.record_id && p.object_type ? <Link to={recordUrl(p.object_type, p.record_id)}>{p.registro ?? 'registro'}</Link> : null;
  const pipeline = meta.pipelines.find((pl) => pl.stages?.some((s) => s.id === p.datos.stage_id));
  let que: React.ReactNode;
  switch (p.tipo) {
    case 'etapa': que = <>Pasar {reg} a {abierta && pipeline
      ? <select className="input sm" value={datos.stage_id} onChange={(e) => set('stage_id', e.target.value)}>{pipeline.stages.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select>
      : <b>{datos.etapa}</b>}</>; break;
    case 'cierre': que = <>Fecha de cierre de {reg}: {abierta ? <input className="input sm" type="date" value={datos.fecha ?? ''} onChange={(e) => set('fecha', e.target.value)} /> : <b>{fmtDate(datos.fecha)}</b>}</>; break;
    case 'monto': que = <>Monto de {reg}: {abierta ? <InputNumero className="input sm" moneda={datos.moneda === 'USD' ? 'USD' : 'ARS'} value={datos.monto} onChange={(n) => set('monto', n)} aria-label="Monto" /> : <b>{Number(datos.monto).toLocaleString('es-AR')}</b>}</>; break;
    case 'proximo_paso': que = <>Próximo paso de {reg}: {abierta ? <input className="input sm grow" value={datos.texto ?? ''} onChange={(e) => set('texto', e.target.value)} /> : <b>{datos.texto}</b>}</>; break;
    case 'tarea': que = <>Tarea{reg ? <> en {reg}</> : null}: {abierta
      ? <><input className="input sm grow" value={datos.titulo ?? ''} onChange={(e) => set('titulo', e.target.value)} /> <input className="input sm" type="date" value={datos.vence ?? ''} onChange={(e) => set('vence', e.target.value || null)} title="Vence" /></>
      : <b>{datos.titulo}{datos.vence ? ` (vence ${fmtDate(datos.vence)})` : ''}</b>}</>; break;
    case 'tarea_hecha': que = <>Marcar hecha la tarea <b>{datos.titulo}</b>{reg ? <> de {reg}</> : null}</>; break;
    case 'nota': que = <>Nota en {reg}: {abierta ? <textarea className="input grow" rows={2} value={datos.texto ?? ''} onChange={(e) => set('texto', e.target.value)} /> : <span>{datos.texto}</span>}</>; break;
    default: que = p.tipo;
  }
  // Lo que pide la etapa elegida para entrar (el motivo de cierre perdido, por ejemplo), ya cargado si lo dijo en la charla.
  const pide = p.tipo === 'etapa' ? (pipeline?.stages.find((s) => s.id === datos.stage_id)?.config?.required_props ?? []) : [];
  const extra = (datos.extra ?? {}) as Record<string, unknown>;
  return (
    <div className={`charla-prop ${p.estado}`}>
      <div className="charla-que">{que}</div>
      {pide.length > 0 && (abierta
        ? <div className="charla-pide">{pide.map((n) => {
            const prop = propOf(meta, 'deal', n);
            return prop ? <label key={n} className="field"><span className="small">{prop.label} *</span>
              <PropertyInput prop={prop} type="deal" value={extra[n]} onChange={(v) => set('extra', { ...extra, [n]: v ?? '' })} /></label> : null;
          })}</div>
        : Object.keys(extra).length > 0 && <div className="small muted">{pide.map((n) => {
            const prop = propOf(meta, 'deal', n);
            const v = extra[n];
            return v ? `${prop?.label ?? n}: ${prop?.options.find((o) => o.value === v)?.label ?? v}` : null;
          }).filter(Boolean).join(' · ')}</div>)}
      {p.motivo && <div className="small muted">«{p.motivo}»</div>}
      {p.estado === 'error' && <div className="small bad-text">No se pudo guardar: {p.resultado}</div>}
      {abierta
        ? <div className="row"><button type="button" className="btn sm primary" disabled={ocupado} onClick={() => revisar('aprobar')}><Icon name="check" size={14} />Guardar</button>
            <button type="button" className="btn sm ghost" disabled={ocupado} onClick={() => revisar('descartar')}>Descartar</button></div>
        : <span className={`tag ${p.estado === 'aprobada' ? 'ok' : 'info'}`}>{p.estado === 'aprobada' ? 'Guardado' : 'Descartado'}</span>}
    </div>
  );
}

function Equipo({ onAbrir }: { onAbrir: (id: number) => void }) {
  const res = useAsync(() => http<{ charlas: Fila[]; semana_actual: string }>('GET', `/charlas${qs({})}`), []);
  // Tabla (docs/TABLAS.md): buscador por vendedora, orden por columna (el estado, en el orden del circuito) y total abajo.
  const [q, setQ] = useState('');
  const todas = res.data?.charlas ?? [];
  const visibles = filtrarPorTexto(todas, q, (f) => [f.vendedora, ESTADO[f.estado]?.[0]]);
  const estados = Object.keys(ESTADO);
  const { filas, orden, setOrden } = useOrden(visibles, {
    semana: (f) => f.semana, vendedora: (f) => f.vendedora, estado: (f) => estados.indexOf(f.estado), temas: (f) => f.temas, duracion: (f) => f.duracion_seg,
    pendientes: (f) => f.pendientes || null, aprobadas: (f) => f.aprobadas || null,
  }, null, 'charlas-equipo');
  if (res.error) return <p className="bad-text">{res.error}</p>;
  if (!res.data) return <Cargando />;
  if (!todas.length) return <p className="muted">Todavía no hay charlas. Se arman solas el día configurado, o cada una entrando a «Charla semanal».</p>;
  return (<>
    <div className="toolbar"><div className="search"><Icon name="search" /><input className="input" placeholder="Buscar vendedora…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar vendedora" /></div></div>
    <div className="table-wrap tabla-alta">
    <table className="grid charla-tabla">
      <thead><tr><ThCol col="semana" orden={orden} onOrden={setOrden}>Semana</ThCol><ThCol col="vendedora" orden={orden} onOrden={setOrden}>Vendedora</ThCol>
        <ThCol col="estado" orden={orden} onOrden={setOrden} titulo="Ordenar por el paso en que está">Estado</ThCol><ThCol col="temas" orden={orden} onOrden={setOrden} num>Temas</ThCol>
        <ThCol col="duracion" orden={orden} onOrden={setOrden} num>Duración</ThCol><ThCol col="pendientes" orden={orden} onOrden={setOrden} num>Para revisar</ThCol>
        <ThCol col="aprobadas" orden={orden} onOrden={setOrden} num>Guardados</ThCol></tr></thead>
      <tbody>{filas.map((f) => {
        const [est, nivel] = ESTADO[f.estado] ?? [f.estado, 'info'];
        return (
          <tr key={f.id} className="fila-clic" {...filaClic(() => onAbrir(f.id))}>
            <td>{diaMes(f.semana)}</td><td>{f.vendedora}</td><td><span className={`tag ${nivel}`}>{est}</span></td><td className="numcell">{f.temas}</td><td className="numcell">{minutos(f.duracion_seg)}</td>
            <td className="numcell">{f.pendientes || ''}</td><td className="numcell">{f.aprobadas || ''}</td>
          </tr>
        );
      })}
      {!filas.length && <tr><td colSpan={7} className="muted vacio-tabla">Ninguna charla de «{q.trim()}».</td></tr>}</tbody>
    </table>
    </div>
    <BarraPie onRecargar={res.reload} total={totalTexto(visibles.length, todas.length, 'charla', 'charlas')} />
  </>);
}

function Configuracion() {
  const toast = useToast();
  const { meta } = useMeta();
  const res = useAsync(() => http<Config>('GET', '/charlas/config'), []);
  const [cfg, setCfg] = useState<Config | null>(null);
  useEffect(() => { if (res.data) setCfg(res.data); }, [res.data]);
  if (res.error) return <p className="bad-text">{res.error}</p>;
  if (!cfg) return <Cargando />;
  const vendedoras = meta.users.filter((u) => u.active && (u.profile === 'comercial' || cfg.participantes.includes(u.id)));
  const guardar = async () => {
    try {
      setCfg(await http<Config>('PUT', '/charlas/config', {
        activa: cfg.activa, participantes: cfg.participantes, dia: cfg.dia, hora: cfg.hora, agent_id: cfg.agent_id, dolar: cfg.dolar, resumen_a: cfg.resumen_a ?? {},
      }));
      toast('Guardado');
    }
    catch (e) { toast((e as Error).message, true); }
  };
  return (
    <div className="stack charla-config">
      <label className="row"><input type="checkbox" checked={cfg.activa} onChange={(e) => setCfg({ ...cfg, activa: e.target.checked })} />Armar la charla de cada semana y avisarles</label>
      <div className="row wrap">
        <span>El</span>
        <select className="input sm" value={cfg.dia} onChange={(e) => setCfg({ ...cfg, dia: Number(e.target.value) })}>{DIAS.slice(1).map((d, i) => <option key={d} value={i + 1}>{d}</option>)}</select>
        <span>a las</span>
        <select className="input sm" value={cfg.hora} onChange={(e) => setCfg({ ...cfg, hora: Number(e.target.value) })}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{h}:00</option>)}</select>
        <span className="small muted">(hora de Buenos Aires) les llega el aviso con su charla.</span>
      </div>
      <div>
        <b>Quiénes participan</b>
        <div className="row wrap charla-quienes">
          {vendedoras.map((u) => {
            const on = cfg.participantes.includes(u.id);
            return <button key={u.id} type="button" className={`chip${on ? ' on' : ''}`}
              onClick={() => setCfg({ ...cfg, participantes: on ? cfg.participantes.filter((x) => x !== u.id) : [...cfg.participantes, u.id] })}>{on ? <Icon name="check" size={12} /> : null}{u.name}</button>;
          })}
        </div>
        <span className="small muted">Las que no están igual pueden entrar a «Charla semanal» y hacerla cuando quieran.</span>
      </div>
      <div>
        <b>Resumen por mail</b>
        <span className="small muted"> Al terminar cada charla, lo que se habló en bullets, en qué pidió ayuda y a qué se comprometió, según la unidad de la vendedora.</span>
        {UNIDADES.map(([k, nombre]) => {
          const sel = cfg.resumen_a?.[k] ?? [];
          const poner = (ids: number[]) => setCfg({ ...cfg, resumen_a: { ...(cfg.resumen_a ?? {}), [k]: ids } });
          return (
            <div key={k} className="row wrap charla-quienes">
              <span className="small"><b>{nombre}</b></span>
              {sel.map((id) => <button key={id} type="button" className="chip on" title="Sacar" onClick={() => poner(sel.filter((x) => x !== id))}>
                {meta.users.find((u) => u.id === id)?.name ?? `#${id}`}<Icon name="x" size={12} /></button>)}
              <select className="input sm" style={{ width: "auto" }} value="" aria-label={`Agregar a quién le llega el resumen de ${nombre}`}
                onChange={(e) => { if (e.target.value) poner([...sel, Number(e.target.value)]); }}>
                <option value="">+ Agregar…</option>
                {meta.users.filter((u) => u.active && !sel.includes(u.id)).sort((a, b) => a.name.localeCompare(b.name)).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
              {!sel.length && <span className="small muted">no le llega a nadie</span>}
            </div>
          );
        })}
      </div>
      <label className="row wrap"><b>Dólar para ordenar</b>
        <InputNumero className="input sm" moneda="ARS" value={cfg.dolar} onChange={(n) => setCfg({ ...cfg, dolar: n ?? 0 })} style={{ width: 110 }} aria-label="Dólar para ordenar" />
        <span className="small muted">pesos por dólar: así un negocio en dólares se ordena junto con los en pesos (lo de más plata primero).</span></label>
      <label className="stack"><b>Agente de voz (ElevenLabs)</b>
        <input className="input" value={cfg.agent_id} placeholder="agent_…" onChange={(e) => setCfg({ ...cfg, agent_id: e.target.value })} /></label>
      <div className="small">
        <div>{cfg.clave_elevenlabs ? '✓' : '✗'} Clave de ElevenLabs en el servidor (ELEVENLABS_API_KEY)</div>
        <div>{cfg.clave_claude ? '✓' : '✗'} Clave de Claude en el servidor (ANTHROPIC_API_KEY), para armar las propuestas</div>
      </div>
      <div><button type="button" className="btn primary" onClick={guardar}>Guardar</button></div>
    </div>
  );
}

// Tarjeta de Inicio (compu y celular): a quien participa de la charla semanal, un botón para hacerla cuando tenga tiempo
// (pedido de Rodrigo del 09/12/2026). Si no participa, no muestra nada.
interface Inicio { mostrar: boolean; id?: number; estado?: string; temas?: number; pendientes?: number }
export function CharlaInicio({ movil }: { movil?: boolean }) {
  const res = useAsync(() => http<Inicio>('GET', '/charlas/inicio'), []);
  const d = res.data;
  if (!d?.mostrar) return null;
  const hacer = ['pendiente', 'en_curso', 'sin_datos'].includes(d.estado ?? '');
  const revisar = (d.pendientes ?? 0) > 0;
  if (!hacer && !revisar && d.estado !== 'procesando') return null;
  const texto = hacer
    ? `${d.temas ? `${d.temas} ${d.temas === 1 ? 'tema' : 'temas'} para repasar` : 'Unos minutos para repasar la semana'}. Hacela cuando tengas un rato: son unos 10 minutos y necesitás el micrófono.`
    : revisar ? `Quedaron ${d.pendientes} ${d.pendientes === 1 ? 'cambio' : 'cambios'} para que revises antes de guardarlos.`
    : 'Estoy armando los cambios que salieron de la charla.';
  return (
    <div className={movil ? 'm-sec charla-inicio' : 'panel charla-inicio'}>
      <div className="charla-inicio-txt">
        <h2><Icon name="mic" size={18} />Tu charla de la semana</h2>
        <div className="small muted">{texto}</div>
      </div>
      <Link to="/charla" className="btn primary">{hacer ? (d.estado === 'pendiente' ? 'Arrancar la charla' : 'Volver a hacerla') : revisar ? 'Revisar los cambios' : 'Ver la charla'}</Link>
    </div>
  );
}
