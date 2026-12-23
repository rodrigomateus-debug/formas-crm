import { Fragment, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { http, qs, useAsync, useMeta, useToast, Icon, Cargando, fmtDate, fmtMoneyExact, recordUrl, propOf, esVentas, type ObjectType } from '../lib';
import { BotonAgregar, ChipFiltro, filaClic, MostrarOcultar } from '../botones';
import { ThCol, useOrden, filtrarPorTexto, totalTexto } from '../tablas';
import { Select } from '../Select';
import { BarraPie } from '../vistas';
import { InputNumero, PropertyInput } from '../components';
import { Beta } from '../beta';
import { AccionesTema, AgregarTema, type Acciones } from '../CharlaAcciones';
import { abrirLlamada, ModoCharla, useCharlaEnCurso, type Modo } from '../CharlaLlamada';

// Charla semanal con la IA (pedido de Rodrigo del 08/12/2026; src/worker/charlas.ts, docs/CHARLAS.md).
//
// «Mi charla»: la vendedora ve los temas de la semana, toca «Empezar» y habla con el agente de voz (ElevenLabs) desde el
// navegador. Al terminar, el Hub arma las propuestas de cambios y acá mismo las aprueba (corrigiendo si hace falta) o las
// descarta: nada se guarda sin su OK, salvo que elija el modo automático (ModoCharla). Los administradores ven además las charlas de todas y la configuración.

// tipo: negocio, empresa o abierta (desde el 17/12/2026, la charla de gerente comercial); pedido y tarea, charlas anteriores.
interface Tema {
  n: number; tipo: 'negocio' | 'empresa' | 'abierta' | 'pedido' | 'tarea'; seccion?: string; id: number; record_id: number | null; nombre: string; empresa: string | null;
  etapa: string | null; monto: number | null; moneda: string | null; detalle: string; pregunta: string; clave?: string; tareas?: Array<{ id: number; nombre: string }>;
}
// Los grupos de la pantalla, en el orden de la charla (rediseño que eligió Rodrigo el 21/12/2026: por tema, con el total de
// cada uno). «viejo» es de las charlas anteriores al 17/12/2026, que no tenían sección.
const GRUPOS: Array<[string, string]> = [
  ['seguimiento', 'Lo que prometiste'], ['cierre', 'Próximos cierres'], ['riesgo', 'Negocios en riesgo'], ['cliente_frio', 'Dejaron de comprar'],
  ['cuenta', 'Cuentas para crecer'], ['propio', 'Lo que agregaste'], ['viejo', 'Temas'], ['abierta', 'Para cerrar'],
];
const grupoDe = (t: Tema) => (t.seccion === 'propio' ? 'propio' : t.tipo === 'abierta' ? 'abierta' : t.seccion ?? 'viejo');
const mayuscula = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
// «3 negocios, $ 5.164.000» (los dólares, aparte: no se suman con los pesos).
function totalGrupo(temas: Tema[]) {
  const negocios = temas.filter((t) => t.tipo === 'negocio');
  if (!negocios.length || negocios.length !== temas.length) return null;
  const suma = (usd: boolean) => negocios.reduce((a, t) => a + ((t.moneda === 'USD') === usd ? t.monto ?? 0 : 0), 0);
  const montos = [suma(false) ? fmtMoneyExact(suma(false)) : null, suma(true) ? fmtMoneyExact(suma(true), 'USD') : null].filter(Boolean).join(' y ');
  return `${negocios.length} ${negocios.length === 1 ? 'negocio' : 'negocios'}${montos ? `, ${montos}` : ''}`;
}
const temaUrl = (t: Tema) => (t.record_id && t.tipo !== 'tarea' && t.tipo !== 'abierta'
  ? recordUrl(t.tipo === 'negocio' ? 'deal' : t.tipo === 'empresa' ? 'company' : 'order', t.record_id) : null);
interface Propuesta { id: number; tipo: string; record_id: number | null; registro: string | null; object_type: ObjectType | null; datos: Record<string, any>; motivo: string | null; estado: string; resultado: string | null }
interface Anterior { id: number; semana: string; sin_revisar: number; items: Array<{ tipo: string; texto: string; record_id: number | null; object_type: ObjectType | null; registro: string | null; estado: 'hecho' | 'pendiente' | 'falta' }> }
interface Prospecto { id: number; nombre: string; etapa: string; dias: number }
interface Charla {
  anterior?: Anterior | null; prospectos?: Prospecto[]; modo: Modo; aplicando?: boolean; acciones?: Acciones | null; sacados?: Array<{ id: number; nombre: string }>;
  id: number; user_id: number; vendedora: string | null; semana: string; estado: string; agenda: Tema[]; resumen: string | null; puntos?: string[]; ayuda?: string[]; resumen_enviado_a?: string[]; duracion_seg: number | null; detalle: string | null;
  transcripcion: Array<{ rol: 'ia' | 'vendedora'; texto: string }> | null; propuestas: Propuesta[]; participa?: boolean; configurada?: boolean; terminada_at: string | null;
}
interface FilaEquipo { user_id: number; vendedora: string; id: number | null; estado: string; falta: boolean; hechas: number; duracion_seg: number | null; pendientes: number; aprobadas: number; recordada_at: string | null }
interface EquipoSemana { semana: string; semana_actual: string; semanas: string[]; de: number; filas: FilaEquipo[] }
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
    return <div className="content charla"><div className="page-head"><h1>Charla semanal<Beta de="charla" /></h1></div>
      {ver ? <CharlaVista id={ver} /> : <p className="muted">La charla semanal es del equipo comercial.</p>}</div>;
  }
  if (!admin && ver) {
    return <div className="content charla"><div className="page-head"><h1>Charla semanal<Beta de="charla" /></h1></div>
      <Link to="/charla" className="btn sm"><Icon name="chevron" size={14} />Mi charla</Link><CharlaVista id={ver} /></div>;
  }
  return (
    <div className="content charla">
      <div className="page-head"><h1>Charla semanal<Beta de="charla" /></h1></div>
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
  const { meta } = useMeta();
  const mia = c.user_id === meta.me.id;
  const [est, nivel] = c.aplicando ? ['Guardando los cambios…', 'warn'] : ESTADO[c.estado] ?? [c.estado, 'info'];
  const [modo, setModo] = useState<Modo>(c.modo);
  useEffect(() => setModo(c.modo), [c]);
  // Lo que se va corrigiendo en cada propuesta, para que «Hacer todos» guarde lo que se ve.
  const corregidas = useRef<Record<number, Record<string, any>>>({});
  // Mientras se arman las propuestas o se guardan solas, se vuelve a preguntar cada 5 segundos.
  useEffect(() => {
    if (c.estado !== 'procesando' && !c.aplicando) return;
    const t = setTimeout(onCambio, 5000);
    return () => clearTimeout(t);
  }, [c, onCambio]);
  // Sacar, agregar o volver a poner un tema (mientras la charla no empezó).
  const [agregando, setAgregando] = useState(false);
  const temasCambiar = async (b: Record<string, unknown>) => {
    try { await http('POST', `/charlas/${c.id}/temas`, b); onCambio(); return true; }
    catch (e) { toast((e as Error).message, true); return false; }
  };
  const [rearmando, setRearmando] = useState(false);
  const rearmar = async () => {
    setRearmando(true);
    try { await http('POST', `/charlas/${c.id}/agenda`); onCambio(); } catch (e) { toast((e as Error).message, true); }
    setRearmando(false);
  };
  const pendientes = c.propuestas.filter((p) => p.estado === 'pendiente' || p.estado === 'error');
  // En automático, lo que falta revisar va primero: lo demás ya está hecho.
  const enOrden = c.modo === 'automatico' ? [...pendientes, ...c.propuestas.filter((p) => !pendientes.includes(p))] : c.propuestas;
  const porGuardar = c.propuestas.filter((p) => p.estado === 'pendiente');
  const mails = mia ? porGuardar.filter((p) => p.tipo === 'mail' && (!p.datos.revisar || corregidas.current[p.id])).length : 0;
  // «Hacer todos los cambios recomendados» (pedido de Rodrigo del 17/12/2026): cada uno con las reglas de la pantalla. Lo que
  // no se puede (por ejemplo, una etapa que pide un dato que no dijo) queda marcado con lo que falta para completarlo.
  const aprobarTodas = async () => {
    if (!confirm(`¿Hacer los ${porGuardar.length} ${porGuardar.length === 1 ? 'cambio recomendado' : 'cambios recomendados'} como están?${mails ? ` ${mails === 1 ? 'Sale 1 mail' : `Salen ${mails} mails`} desde tu casilla.` : ''}`)) return;
    try {
      const r = await http<{ errores: string[]; guardados?: number }>('POST', `/charlas/${c.id}/aprobar-todas`, { datos: corregidas.current });
      if (r.errores.length) toast(`Se guardaron ${r.guardados ?? 0}. Quedan ${r.errores.length} para completar: ${r.errores[0]}`, true);
      else toast('Listo, quedó todo guardado');
    } catch (e) { toast((e as Error).message, true); }
    onCambio();
  };
  // También si quedó «Lista» sin ningún cambio (por ejemplo, no se escuchó el micrófono): no se pierde nada.
  const puedeHablar = propia && (['pendiente', 'en_curso', 'sin_datos'].includes(c.estado) || (c.estado === 'revisada' && !c.propuestas.length));
  const guardados = c.propuestas.filter((p) => p.estado === 'aprobada').length;
  const minutosDe = Math.max(3, c.agenda.length + 2);
  const temas = `${c.agenda.length} ${c.agenda.length === 1 ? 'tema' : 'temas'}`;
  return (
    <div className="charla-cuerpo">
      <aside className="charla-lado">
        <section className="panel charla-estado" aria-label="Estado de la charla">
          <div className="row wrap">
            <h2>{propia ? `Semana del ${diaMes(c.semana)}` : `${c.vendedora ?? 'Charla'}, semana del ${diaMes(c.semana)}`}</h2>
            <span className={`tag ${nivel}`}>{est}</span>
          </div>
          {c.detalle && c.estado !== 'revisada' && <p>{c.detalle}</p>}
          {c.estado === 'pendiente' && <p>{propia ? `${temas}, unos ${minutosDe} minutos. Hablás con la IA, y si querés le pedís que mande un mail desde tu casilla.` : `${temas}. Todavía no la hizo.`}</p>}
          {['para_revisar', 'revisada'].includes(c.estado) && (
            <p>{[c.duracion_seg ? `Duró ${minutos(c.duracion_seg)}` : null,
              pendientes.length ? `${pendientes.length} ${pendientes.length === 1 ? 'cambio' : 'cambios'} para revisar` : null,
              guardados ? `${guardados} ${guardados === 1 ? 'guardado' : 'guardados'}` : null].filter(Boolean).join(', ') || 'No quedaron cambios para guardar'}.</p>
          )}
          {propia && c.configurada === false && <p>La charla todavía no está configurada (falta el agente de voz): avisale a un administrador.</p>}
          {puedeHablar && c.configurada !== false && <><ModoCharla modo={modo} onCambio={setModo} /><Empezar c={{ ...c, modo }} onFin={onCambio} /></>}
        </section>
        {c.anterior && <LaAnterior a={c.anterior} />}
      </aside>

      <div className="charla-principal">
      {(c.estado === 'pendiente' || puedeHablar) && (
        <section className="panel charla-temas">
          <div className="panel-head"><h2>De qué {propia ? 'vamos' : 'van'} a hablar</h2>
            {c.estado === 'pendiente' && <button type="button" className="btn sm ghost" disabled={rearmando} aria-busy={rearmando} onClick={rearmar} title="Volver a armar la lista con lo de hoy"><Icon name="refresh" size={14} />{rearmando ? 'Actualizando…' : 'Actualizar'}</button>}
          </div>
          {c.agenda.length === 0 && <p className="muted charla-vacio">No hay temas con datos esta semana. La charla va a ser corta: solo novedades.</p>}
          {GRUPOS.map(([k, titulo]) => {
            const temasG = c.agenda.filter((t) => grupoDe(t) === k);
            const total = totalGrupo(temasG);
            return (<Fragment key={k}>
              {k === 'abierta' && !!c.prospectos?.length && <Prospectos lista={c.prospectos} charla={c.id} acciones={c.acciones ?? null} onCambio={onCambio} />}
              {temasG.length > 0 && (
                <section className="charla-grupo" aria-label={titulo}>
                  <div className="charla-grupo-cab"><h3>{!propia && k === 'seguimiento' ? 'Lo que prometió' : titulo}</h3>{total && <span className="small muted num">{total}</span>}</div>
                  {temasG.map((t) => <TemaFila key={t.clave ?? t.record_id ?? t.nombre} t={t} charla={c.id} acciones={c.acciones ?? null} onCambio={onCambio}
                    onSacar={c.estado === 'pendiente' && (t.record_id || t.clave) ? () => { void temasCambiar({ accion: 'sacar', record_id: t.record_id, clave: t.clave }); } : undefined} />)}
                </section>
              )}
            </Fragment>);
          })}
          {c.estado === 'pendiente' && (
            <div className="charla-pie">
              <BotonAgregar onClick={() => setAgregando(true)}>Agregar un tema</BotonAgregar>
              {!!c.sacados?.length && <span className="small muted">No se {c.sacados.length === 1 ? 'habla' : 'hablan'} esta semana: {c.sacados.map((x) => x.nombre).join(', ')}.{' '}
                <button type="button" className="btn sm ghost" onClick={() => temasCambiar({ accion: 'volver' })}>{c.sacados.length === 1 ? 'Volver a ponerlo' : 'Volver a ponerlos'}</button></span>}
            </div>
          )}
          {agregando && <AgregarTema onClose={() => setAgregando(false)} onAgregar={async (b) => { const ok = await temasCambiar({ accion: 'agregar', ...b }); if (ok) setAgregando(false); return ok; }} />}
        </section>
      )}

      {c.estado === 'procesando' && <Cargando texto="Armando las propuestas con lo que hablaste… (tarda un minuto)" />}

      {c.propuestas.length > 0 && (
        <section className="panel">
          <div className="panel-head charla-guardar"><h2>{c.modo === 'automatico' && !pendientes.length ? 'Lo que se hizo en el Hub' : 'Cambios para guardar en el Hub'}</h2>
            {porGuardar.length > 0 && !c.aplicando && <button type="button" className="btn sm primary" onClick={aprobarTodas}><Icon name="check" size={14} />Hacer todos los cambios recomendados</button>}
          </div>
          <p className="small muted charla-ayuda">{c.modo !== 'automatico' ? 'Revisá cada uno: si algo no es así, corregilo antes de guardarlo o descartalo. Nada se guarda sin tu OK.'
            : c.aplicando ? 'Modo automático: se están guardando los cambios y mandando los mails.'
            : pendientes.length ? 'Modo automático: lo que quedó claro ya se hizo. Falta que revises lo demás.' : 'Modo automático: se hizo todo al terminar la charla.'}</p>
          <div className="charla-props">{enOrden.map((p) => <PropuestaFila key={p.id} p={p} mia={mia} quien={c.vendedora} quieta={c.aplicando} onDatos={(d) => { corregidas.current[p.id] = d; }} onCambio={onCambio} />)}</div>
        </section>
      )}

      {(c.puntos?.length || c.ayuda?.length) ? (
        <section className="panel">
          <div className="panel-head"><h2>Lo que se habló</h2></div>
          {c.puntos?.length ? <ul className="charla-puntos">{c.puntos.map((x, i) => <li key={i}>{x}</li>)}</ul> : null}
          {c.ayuda?.length ? <><h3 className="charla-sub">Pidió ayuda con</h3><ul className="charla-puntos">{c.ayuda.map((x, i) => <li key={i}>{x}</li>)}</ul></> : null}
          {c.resumen_enviado_a?.length ? <p className="small muted charla-salio">El resumen salió por mail a {c.resumen_enviado_a.join(', ')}.</p> : null}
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
          <summary>Transcripción</summary>
          {c.transcripcion.map((l, i) => <p key={i} className={l.rol}><b>{l.rol === 'ia' ? 'IA' : (c.vendedora ?? 'Vendedora').split(' ')[0]}:</b> {l.texto}</p>)}
        </details>
      )}
      </div>
    </div>
  );
}

function TemaFila({ t, charla, acciones, onSacar, onCambio }: { t: Tema; charla: number; acciones: Acciones | null; onSacar?: () => void; onCambio: () => void }) {
  const url = temaUrl(t);
  // Lo que compró un cliente no es la plata de un negocio: se dice de cuándo es.
  const periodo = t.seccion === 'cuenta' ? 'en el año' : t.seccion === 'cliente_frio' ? 'en dos años' : null;
  const etapa = t.etapa && !t.detalle.includes(`«${t.etapa}»`) ? `, en «${t.etapa}»` : '';
  // El nombre del negocio casi siempre empieza con el de la empresa: no se repite.
  const empresa = t.empresa && !t.nombre.toLowerCase().includes(t.empresa.toLowerCase()) ? t.empresa : null;
  return (
    <div className="charla-tema">
      <div className="charla-tema-que">
        <div>{url ? <Link to={url}>{t.nombre}</Link> : <span>{t.nombre}</span>}{empresa ? <span className="muted"> · {empresa}</span> : null}</div>
        <div className="small muted">{mayuscula(t.detalle)}{etapa}</div>
      </div>
      {t.tipo !== 'abierta' && t.tipo !== 'tarea' && (
        <div className="charla-monto num">{t.monto ? fmtMoneyExact(t.monto, t.moneda ?? undefined) : <span className="muted">Sin monto</span>}{t.monto && periodo ? <span className="small muted">{periodo}</span> : null}</div>
      )}
      {acciones && t.record_id && (t.tipo === 'negocio' || t.tipo === 'empresa')
        ? <AccionesTema charla={charla} t={{ record_id: t.record_id, tipo: t.tipo, nombre: t.nombre, seccion: t.seccion }} a={acciones} onSacar={onSacar} onCambio={onCambio} />
        : onSacar && t.seccion === 'propio' ? <button type="button" className="btn sm ghost" onClick={onSacar}>Quitar</button> : null}
    </div>
  );
}

// Prospectos sin monto y quietos: no ocupan la charla; van juntos y se despliegan.
const TOPE_DELEGAR = 20;
function Prospectos({ lista, charla, acciones, onCambio }: { lista: Prospecto[]; charla: number; acciones: Acciones | null; onCambio: () => void }) {
  const toast = useToast();
  const [pasando, setPasando] = useState(false);
  const libres = acciones?.claude ? lista.filter((p) => !acciones.delegados[p.id]).slice(0, TOPE_DELEGAR) : [];
  const delegarTodos = async () => {
    if (!confirm(`¿Pasarle a tu Claude ${libres.length === 1 ? 'este prospecto' : `estos ${libres.length} prospectos`} para que los siga?`)) return;
    setPasando(true);
    try { for (const p of libres) await http('POST', '/bandeja/delegar', { clave: `negocio:${p.id}` }); } catch (e) { toast((e as Error).message, true); }
    setPasando(false); setAbierto(true); onCambio();
  };
  const [abierto, setAbierto] = useState(false);
  const n = lista.length;
  return (
    <section className="charla-grupo" aria-label="Prospectos quietos">
      <div className="charla-grupo-cab"><h3>Prospectos quietos</h3><span className="small muted">{n === 100 ? '100 o más' : n} sin cotizar</span></div>
      <div className="charla-tema">
        <div className="charla-tema-que">
          <div>{lista.slice(0, 3).map((p) => p.nombre).join(', ')}{n > 3 ? ` y ${n - 3} más` : ''}</div>
          <div className="small muted">Sin actividad hace 14 días o más. No se hablan en la charla.</div>
        </div>
        {libres.length > 0 && <button type="button" className="btn sm" disabled={pasando} aria-busy={pasando} onClick={delegarTodos}><Icon name="spark" size={14} />Que los siga Claude</button>}
        <MostrarOcultar abierto={abierto} onClick={() => setAbierto(!abierto)}>{abierto ? 'Ocultar' : 'Mostrar'} la lista</MostrarOcultar>
      </div>
      {abierto && <ul className="charla-prospectos">{lista.map((p) => (
        <li key={p.id} className="charla-tema"><div className="charla-tema-que"><Link to={recordUrl('deal', p.id)}>{p.nombre}</Link><div className="small muted">{p.etapa}, hace {p.dias} días</div></div>
          {acciones && <AccionesTema charla={charla} t={{ record_id: p.id, tipo: 'negocio', nombre: p.nombre, seccion: 'prospecto' }} a={acciones} onCambio={onCambio} />}</li>
      ))}</ul>}
    </section>
  );
}

const CUMPLIO = { hecho: 'Hecho', pendiente: 'En fecha', falta: 'Falta' };
function LaAnterior({ a }: { a: Anterior }) {
  const visibles = a.items.slice(0, 6);
  return (
    <section className="panel charla-anterior">
      <h2>Lo que quedó de la anterior</h2>
      {visibles.length > 0 && <ul>{visibles.map((i, n) => (
        <li key={n} className={i.estado} title={CUMPLIO[i.estado]}>
          {i.estado === 'hecho' ? <Icon name="check" size={14} /> : <i aria-hidden="true" />}
          <span>{i.texto}{i.registro && i.record_id && i.object_type ? <>{' · '}<Link to={recordUrl(i.object_type, i.record_id)}>{i.registro}</Link></> : null}
            {i.estado === 'falta' && <b> {i.tipo === 'cierre' ? 'Sigue abierto' : 'Sin hacer'}</b>}</span>
        </li>
      ))}</ul>}
      {!a.items.length && !a.sin_revisar && <p>No quedaron cambios guardados.</p>}
      {a.sin_revisar > 0 && <p>{a.sin_revisar === 1 ? 'Quedó 1 cambio' : `Quedaron ${a.sin_revisar} cambios`} sin revisar.</p>}
      <Link to={`/charla?ver=${a.id}`} className="small">Ver la charla del {diaMes(a.semana)}{a.items.length > visibles.length ? ` (${a.items.length - visibles.length} más)` : ''}</Link>
    </section>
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
    </div>
  );
}

function PropuestaFila({ p, mia, quien, quieta, onDatos, onCambio }: { p: Propuesta; mia: boolean; quien: string | null; quieta?: boolean; onDatos: (d: Record<string, any>) => void; onCambio: () => void }) {
  const toast = useToast();
  const { meta } = useMeta();
  const [datos, setDatos] = useState<Record<string, any>>(p.datos);
  const [ocupado, setOcupado] = useState(false);
  // Un mail lo corrige y lo manda solo quien hizo la charla: sale de su casilla.
  const abierta = !quieta && (p.estado === 'pendiente' || p.estado === 'error');
  const edita = abierta && (p.tipo !== 'mail' || mia);
  const set = (k: string, v: unknown) => { const d = { ...datos, [k]: v }; setDatos(d); onDatos(d); };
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
      : <b>{pipeline?.stages.find((s) => s.id === p.datos.stage_id)?.label ?? datos.etapa}</b>}</>; break;
    case 'cierre': que = <>Fecha de cierre de {reg}: {abierta ? <input className="input sm" type="date" value={datos.fecha ?? ''} onChange={(e) => set('fecha', e.target.value)} /> : <b>{fmtDate(datos.fecha)}</b>}</>; break;
    case 'monto': que = <>Monto de {reg}: {abierta ? <InputNumero className="input sm" moneda={datos.moneda === 'USD' ? 'USD' : 'ARS'} value={datos.monto} onChange={(n) => set('monto', n)} aria-label="Monto" /> : <b>{Number(datos.monto).toLocaleString('es-AR')}</b>}</>; break;
    case 'proximo_paso': que = <>Próximo paso de {reg}: {abierta ? <input className="input sm grow" value={datos.texto ?? ''} onChange={(e) => set('texto', e.target.value)} /> : <b>{datos.texto}</b>}</>; break;
    case 'tarea': que = <>Tarea{reg ? <> en {reg}</> : null}: {abierta
      ? <><input className="input sm grow" value={datos.titulo ?? ''} onChange={(e) => set('titulo', e.target.value)} /> <input className="input sm" type="date" value={datos.vence ?? ''} onChange={(e) => set('vence', e.target.value || null)} title="Vence" /></>
      : <b>{datos.titulo}{datos.vence ? ` (vence ${fmtDate(datos.vence)})` : ''}</b>}</>; break;
    case 'tarea_hecha': que = <>Marcar hecha la tarea <b>{datos.titulo}</b>{reg ? <> de {reg}</> : null}</>; break;
    case 'nota': que = <>Nota en {reg}: {abierta ? <textarea className="input grow" rows={2} value={datos.texto ?? ''} onChange={(e) => set('texto', e.target.value)} /> : <span>{datos.texto}</span>}</>; break;
    case 'mail': que = edita
      ? <div className="charla-mail">
          <label className="field"><span className="small">Mail para</span>
            <input className="input" type="email" list={`para-${p.id}`} value={datos.email ?? ''} placeholder="nombre@empresa.com" onChange={(e) => set('email', e.target.value)} /></label>
          {p.datos.opciones?.length > 0 && <datalist id={`para-${p.id}`}>{p.datos.opciones.map((o: { id: number; nombre: string; email: string }) => <option key={o.id} value={o.email}>{o.nombre}</option>)}</datalist>}
          {p.datos.opciones?.length > 1 && <div className="row wrap">{p.datos.opciones.map((o: { id: number; nombre: string; email: string }) =>
            <ChipFiltro key={o.id} on={datos.email === o.email} onClick={() => set('email', o.email)}>{o.nombre}</ChipFiltro>)}</div>}
          {datos.nombre && datos.email === p.datos.email && <span className="small muted">{datos.nombre}{reg ? <>, por {reg}</> : null}</span>}
          <label className="field"><span className="small">Asunto</span><input className="input" value={datos.asunto ?? ''} onChange={(e) => set('asunto', e.target.value)} /></label>
          <label className="field"><span className="small">Mensaje</span><textarea className="input" rows={7} value={datos.texto ?? ''} onChange={(e) => set('texto', e.target.value)} /></label>
        </div>
      : <>Mail a <b>{datos.nombre || datos.email || 'definir'}</b>{datos.nombre && datos.email ? <span className="muted"> ({datos.email})</span> : null}: «{datos.asunto}»
          <details className="charla-mail-texto"><summary className="small">Ver el mensaje</summary><p>{datos.texto}</p></details></>; break;
    default: que = p.tipo;
  }
  // Lo que pide la etapa elegida para entrar (el motivo de cierre perdido, por ejemplo), ya cargado si lo dijo en la charla.
  const pide = p.tipo === 'etapa' ? (pipeline?.stages.find((s) => s.id === datos.stage_id)?.config?.required_props ?? []) : [];
  const extra = (datos.extra ?? {}) as Record<string, unknown>;
  const esMail = p.tipo === 'mail';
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
      {abierta && p.datos.revisar && <div className="small bad-text">{p.datos.revisar}</div>}
      {p.estado === 'error' && <div className="small bad-text">No se pudo {esMail ? 'mandar' : 'guardar'}: {p.resultado}</div>}
      {abierta
        ? <div className="row">{edita ? <button type="button" className="btn sm primary" disabled={ocupado || (esMail && !(datos.email && datos.asunto && datos.texto))} aria-busy={ocupado} onClick={() => revisar('aprobar')}><Icon name={esMail ? 'send' : 'check'} size={14} />{esMail ? 'Mandar' : 'Guardar'}</button>
              : <span className="small muted">Lo manda {quien?.split(' ')[0] ?? 'quien hizo la charla'}, desde su casilla.</span>}
            <button type="button" className="btn sm ghost" disabled={ocupado} onClick={() => revisar('descartar')}>Descartar</button></div>
        : <span className={`tag ${p.estado === 'aprobada' ? 'ok' : 'info'}`}>{p.estado === 'aprobada' ? (esMail ? 'Mandado' : 'Guardado') : p.estado === 'descartada' ? 'Descartado' : 'En proceso'}</span>}
    </div>
  );
}

function Equipo({ onAbrir }: { onAbrir: (id: number) => void }) {
  const toast = useToast();
  // La semana elegida queda en la dirección: al volver de una charla sigue la misma.
  const [params, setParams] = useSearchParams();
  const semana = params.get('semana') ?? '';
  const res = useAsync(() => http<EquipoSemana>('GET', `/charlas/equipo${qs({ semana })}`), [semana]);
  // Tabla (docs/TABLAS.md): buscador por vendedora, orden por columna (el estado, en el orden del circuito) y total abajo.
  const [q, setQ] = useState('');
  const [filtro, setFiltro] = useState<'faltan' | 'revisar' | null>(null);
  const [mandando, setMandando] = useState(false);
  const todas = res.data?.filas ?? [];
  const esta = !!res.data && res.data.semana === res.data.semana_actual;
  const estadoDe = (f: FilaEquipo): [string, string] => (f.falta && !esta && f.estado === 'pendiente' ? ['No la hizo', 'bad'] : ESTADO[f.estado] ?? [f.estado, 'info']);
  const visibles = filtrarPorTexto(todas, q, (f) => [f.vendedora, estadoDe(f)[0]]).filter((f) => (filtro === 'faltan' ? f.falta : filtro === 'revisar' ? f.pendientes > 0 : true));
  const estados = Object.keys(ESTADO);
  const { filas, orden, setOrden } = useOrden(visibles, {
    vendedora: (f) => f.vendedora, estado: (f) => estados.indexOf(f.estado), hechas: (f) => f.hechas, duracion: (f) => f.duracion_seg,
    pendientes: (f) => f.pendientes || null, aprobadas: (f) => f.aprobadas || null,
  }, null, 'charlas-equipo');
  if (res.error) return <p className="bad-text">{res.error}</p>;
  if (!res.data) return <Cargando />;
  const { de, semanas, semana_actual } = res.data;
  const faltan = todas.filter((f) => f.falta);
  // Ya recordadas hoy: el Hub no manda dos por día, así que no se cuentan en el botón.
  const recordables = esta ? faltan.filter((f) => !f.recordada_at || Date.now() - Date.parse(f.recordada_at) > 20 * 3600_000) : [];
  const recordar = async () => {
    const n = recordables.length;
    if (!confirm(`¿Mandarle${n === 1 ? '' : 's'} un recordatorio a ${recordables.map((f) => f.vendedora).join(', ')}?`)) return;
    setMandando(true);
    try {
      const r = await http<{ avisadas: string[] }>('POST', '/charlas/recordar', { user_ids: recordables.map((f) => f.user_id) });
      toast(r.avisadas.length === 1 ? `Le avisamos a ${r.avisadas[0]}` : `Les avisamos a ${r.avisadas.length}`);
      res.reload();
    } catch (e) { toast((e as Error).message, true); }
    setMandando(false);
  };
  const n = todas.length, nf = faltan.length;
  return (<>
    <div className="toolbar">
      <div className="search"><Icon name="search" /><input className="input" placeholder="Buscar vendedora…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar vendedora" /></div>
      <Select className="input charla-semana" aria-label="Semana" value={res.data.semana} onChange={(e) => setParams((p) => { p.delete('ver'); if (e.target.value === semana_actual) p.delete('semana'); else p.set('semana', e.target.value); return p; }, { replace: true })}>
        {semanas.map((s) => <option key={s} value={s}>{s === semana_actual ? `Esta semana (${diaMes(s)})` : `Semana del ${diaMes(s)}`}</option>)}
      </Select>
      <ChipFiltro on={filtro === 'faltan'} onClick={() => setFiltro(filtro === 'faltan' ? null : 'faltan')}>Sin hacer</ChipFiltro>
      <ChipFiltro on={filtro === 'revisar'} onClick={() => setFiltro(filtro === 'revisar' ? null : 'revisar')}>Con cambios para revisar</ChipFiltro>
      {recordables.length > 0 && <button type="button" className="btn charla-recordar" disabled={mandando} aria-busy={mandando} onClick={recordar}><Icon name="bell" size={15} />
        {recordables.length === 1 ? 'Recordarle a la que falta' : `Recordarles a las ${recordables.length} que faltan`}</button>}
    </div>
    <div className="table-wrap tabla-alta">
    <table className="grid charla-tabla">
      <thead><tr><ThCol col="vendedora" orden={orden} onOrden={setOrden}>Vendedora</ThCol>
        <ThCol col="estado" orden={orden} onOrden={setOrden} titulo="Ordenar por el paso en que está">Estado</ThCol>
        <ThCol col="hechas" orden={orden} onOrden={setOrden} num>{de === 1 ? 'Hechas' : `Hechas, últimas ${de} semanas`}</ThCol>
        <ThCol col="duracion" orden={orden} onOrden={setOrden} num>Duración</ThCol><ThCol col="pendientes" orden={orden} onOrden={setOrden} num>Para revisar</ThCol>
        <ThCol col="aprobadas" orden={orden} onOrden={setOrden} num>Guardados</ThCol></tr></thead>
      <tbody>{filas.map((f) => {
        const [est, nivel] = estadoDe(f);
        return (
          <tr key={f.user_id} {...(f.id ? { className: 'fila-clic', ...filaClic(() => onAbrir(f.id!)) } : {})}>
            <td>{f.vendedora}</td><td><span className={`tag ${nivel}`}>{est}</span>{esta && f.falta && f.recordada_at ? <span className="small muted charla-recordada">Recordada el {diaMes(new Date(Date.parse(f.recordada_at) - 3 * 3600_000).toISOString())}</span> : null}</td>
            <td className="numcell">{f.hechas} de {de}</td><td className="numcell">{minutos(f.duracion_seg)}</td>
            <td className="numcell">{f.pendientes || ''}</td><td className="numcell">{f.aprobadas || ''}</td>
          </tr>
        );
      })}
      {!filas.length && <tr><td colSpan={6} className="muted vacio-tabla">{q.trim() ? `Ninguna charla de «${q.trim()}».` : filtro === 'faltan' ? 'No falta ninguna.' : filtro === 'revisar' ? 'No hay cambios para revisar.' : 'Nadie participa todavía: se eligen en Configuración.'}</td></tr>}</tbody>
    </table>
    </div>
    <BarraPie onRecargar={res.reload} total={`${totalTexto(visibles.length, n, 'charla', 'charlas')}${n && visibles.length === n ? `, ${nf} sin hacer` : ''}`} />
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
        <h2><Icon name="mic" size={18} />Tu charla de la semana<Beta de="charla" /></h2>
        <div className="small muted">{texto}</div>
      </div>
      <Link to="/charla" className="btn primary">{hacer ? (d.estado === 'pendiente' ? 'Arrancar la charla' : 'Volver a hacerla') : revisar ? 'Revisar los cambios' : 'Ver la charla'}</Link>
    </div>
  );
}
