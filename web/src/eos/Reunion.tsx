import { useEffect, useRef, useState } from 'react';
import { http, Icon, useToast } from '../lib';
import { ASISTENCIA, ASUNTOS, CIERRE, DIAS, diaSemana, horaAr, instanteAr, loQueFalta, MIN_ASUNTO, NOMBRE_ASISTE, NOMBRE_ROL, PARTES, reloj, segundosQueQuedan, total, type Asiste, type Rol } from '../../../src/eosReglas';
import { diaMes, useAhora, usePersonas, type Eos, type Reunion } from './datos';
import { ICONO, ICONO_PARTE, ICONO_ROL, Ico } from './iconos';
import { AvisoGraba, Grabando, PanelMic, quiereGrabar, recordarGrabar } from './Grabacion';
import * as grabadora from './grabar';
import { PanelNota } from './Nota';
import { Repaso } from './Repaso';
import { PanelRoles, RolesFila, RolesSala } from './Roles';
import { DetalleNumero } from './Detras';
import { AsuntoAbierto, Asuntos, Foto, Noticias, Panel, Reconocimientos, Rocas, Seg, Tablero, Titulares, Todos, Uno } from './partes';

// La reunión semanal (docs/EOS.md): cómo se empieza, el reloj con sus siete partes y el cierre. El tiempo lo lleva el servidor;
// quien la conduce (líder, y a quienes les tocó dirigir, ser policía o tomar nota) la maneja, y las demás pantallas la siguen.

const MIN = 60_000;
const SI_NO = [['si', 'Sí'], ['no', 'No']] as const;
// La asistencia, con ícono y color además del nombre.
const ICONO_ASISTE: Record<Asiste, string> = { presente: 'check', tarde: ICONO.hora, se_fue: 'sale', ausente: 'x' };
// Si llegó con lo suyo listo: números cargados, y to-dos e hitos que vencían hasta hoy.
function SuParte({ t, id }: { t: Eos; id: number }) {
  const f = loQueFalta(t, id, t.hoy), n = (x: unknown[], uno: string, varios: string) => x.length && `${x.length} ${x.length === 1 ? uno : varios}`;
  if (!f.cuantos) return <Ico className="eq-ok" name={ICONO.todos} dice="Llegó con su parte lista" size={16} />;
  return <span className="small muted eq-nw" title={`Le falta: ${[n(f.numeros, 'número', 'números'), n(f.todos, 'to-do', 'to-dos'), n(f.hitos, 'hito', 'hitos')].filter(Boolean).join(', ')}`}>{f.cuantos === 1 ? 'Falta 1' : `Faltan ${f.cuantos}`}</span>;
}
function Llave({ icono, titulo, detalle, on, onChange }: { icono: string; titulo: string; detalle: string; on: boolean; onChange: (v: boolean) => void }) {
  return <div className="eq-it"><Icon name={icono} size={18} /><div className="grow">{titulo}<div className="small muted">{detalle}</div></div><Seg ops={SI_NO} value={on ? 'si' : 'no'} onChange={(k) => onChange(k === 'si')} label={titulo} /></div>;
}

// ---------- Los sonidos ----------

// Suena solo la compu que empezó la reunión (la que proyecta): si no, en una sala con cinco notebooks sonarían todas.
const SONIDO = 'eos-sonido';
const suenaAca = (id: number) => { try { return localStorage.getItem(SONIDO) === String(id); } catch { return false; } };
const sonarAca = (id: number | null) => { try { if (id) localStorage.setItem(SONIDO, String(id)); else localStorage.removeItem(SONIDO); } catch { /* sin guardar: no suena al recargar */ } };
let audio: AudioContext | null = null;
function tono(notas: number[], largo = 0.2) {
  try {
    audio ??= new AudioContext(); void audio.resume();
    notas.forEach((f, i) => {
      const o = audio!.createOscillator(), g = audio!.createGain(), t = audio!.currentTime + i * largo;
      o.type = 'sine'; o.frequency.value = f; o.connect(g); g.connect(audio!.destination);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + largo + 0.25);
      o.start(t); o.stop(t + largo + 0.3);
    });
  } catch { /* sin sonido en este navegador */ }
}
const CAMBIO = [523, 659, 784], FALTA_UNO = [740, 740], SE_ACABO = [740, 740, 740];

// ---------- Antes de empezar ----------

const SIGUE: Record<Asiste, Asiste> = { presente: 'tarde', tarde: 'ausente', ausente: 'presente', se_fue: 'presente' };
export function Arranque({ t, volver }: { t: Eos; volver: () => void }) {
  const { nombre } = usePersonas(), ahora = useAhora(t.desfase), e = t.equipo;
  const [modo, setModo] = useState<'aca' | 'distancia'>('aca'), [hora, setHora] = useState<string | null>(null), [fin, setFin] = useState<'igual' | 'corre'>('igual');
  const [auto, setAuto] = useState(true), [sonido, setSonido] = useState(true), [vino, setVino] = useState<Record<number, Asiste>>({}), [va, setVa] = useState(false);
  const [meet, setMeet] = useState(e.meet_url ?? ''), [cambiaMeet, setCambiaMeet] = useState(false);
  const toast = useToast(), puede = t.puede_grabar && grabadora.sePuedeGrabar(), [graba, setGraba] = useState(() => puede && quiereGrabar()), { listo, meet: sumado } = grabadora.useGrabador();
  const toca = diaSemana(t.hoy) === e.dia, prevista = toca ? instanteAr(t.hoy, e.hora) : null, dura = total(e.minutos) * MIN;
  const inicio = hora ? instanteAr(t.hoy, hora) : ahora, tarde = prevista == null ? 0 : Math.max(0, Math.round((inicio - prevista) / MIN)), alcanza = prevista != null && prevista + dura > ahora + 15 * MIN;
  const termina = alcanza && fin === 'igual' ? prevista! + dura : inicio + dura, asuntos = Math.max(1, Math.round((termina - Math.max(ahora, inicio)) / MIN) - (total(e.minutos) - e.minutos[ASUNTOS]));
  const empezar = async () => {
    setVa(true);
    // Primero el micrófono: si no anda, se arregla o se elige no grabar antes de que corra el reloj.
    if (graba && !listo) { try { await grabadora.preparar(); } catch (x) { toast(`${(x as Error).message} También pueden empezar sin grabar.`, true); setVa(false); return; } }
    if (sonido) tono(CAMBIO);
    const r = await t.hacer('POST', `/eos/equipos/${e.id}/reunion`, { modo, auto, sonido, fin: alcanza ? fin : 'corre', ...(hora ? { inicio: hora } : {}), asistencia: Object.fromEntries(t.miembros.map((id) => [id, vino[id] ?? 'presente'])) });
    if (r?.id && sonido) sonarAca(r.id);
    if (r?.id && graba) await grabadora.empezar(r.id, e.id).catch((x: Error) => toast(`Empezó sin grabar. ${x.message}`, true));
    setVa(false);
  };
  return (
    <>
      <div className="page-head"><h1>Antes de empezar<span className="small">{e.nombre}, {DIAS[diaSemana(t.hoy)]} {diaMes(t.hoy)}</span></h1><button type="button" className="btn" onClick={volver}>Volver</button></div>
      <div className="eq-dos">
        <div className="eq-pila">
          <Panel icono={ICONO.lugar} titulo="Cómo se juntan hoy">
            <div className="eq-it"><Seg ops={[['aca', 'Estamos todos acá', ICONO.equipo], ['distancia', 'Hay alguien a distancia', ICONO.distancia]]} value={modo} onChange={setModo} label="Cómo se juntan hoy" /></div>
            {modo === 'distancia' && <div className="eq-it eq-envuelve"><div className="grow">Meet de la reunión<div className="small muted">{e.meet_url ? 'Se abre en otra pestaña.' : 'No hay uno guardado: se abre uno nuevo.'}</div></div>
              {t.manda && !cambiaMeet && <button type="button" className="btn ghost sm" onClick={() => setCambiaMeet(true)}>{e.meet_url ? 'Cambiar' : 'Guardar uno fijo'}</button>}
              <a className="btn" href={e.meet_url ?? 'https://meet.google.com/new'} target="_blank" rel="noreferrer"><Icon name={ICONO.distancia} size={16} />Abrir el Meet</a>
              {cambiaMeet && <form className="row eq-todo" onSubmit={(ev) => { ev.preventDefault(); void t.hacer('PATCH', `/eos/equipos/${e.id}`, { meet_url: meet.trim() }, 'Meet guardado.').then((ok) => ok && setCambiaMeet(false)); }}><input className="input grow" type="url" autoFocus value={meet} onChange={(ev) => setMeet(ev.target.value)} placeholder="https://meet.google.com/…" aria-label="Link del Meet" /><button className="btn">Guardar</button></form>}</div>}
          </Panel>
          <Panel icono={ICONO.hora} titulo="Hora de inicio" nota={toca ? `estaba para las ${e.hora}` : `es los ${DIAS[e.dia]} a las ${e.hora}`}>
            <div className="eq-it"><label className="grow" htmlFor="eq-hora">Empieza a las</label><input id="eq-hora" className="input eq-hora" type="time" value={hora ?? horaAr(ahora)} onChange={(ev) => setHora(ev.target.value || null)} />{toca && <span className={`tag ${tarde ? 'warn' : 'ok'}`} title={tarde ? 'Queda en el historial de reuniones' : undefined}>{tarde ? `${tarde} min tarde` : 'En hora'}</span>}</div>
            {tarde > 0 && alcanza && <div className="eq-it eq-envuelve"><Seg ops={[['igual', `Terminar ${horaAr(prevista! + dura)} igual`], ['corre', `Correr el final a las ${horaAr(inicio + dura)}`]]} value={fin} onChange={setFin} label="Cuándo termina" />{fin === 'igual' && <span className="small muted eq-con"><Icon name={ICONO.asuntos} size={14} />Asuntos queda en {asuntos} min</span>}</div>}
          </Panel>
          <section className="panel eq-panel">
            <Llave icono={ICONO.avanza} titulo="Avanza sola" detalle="Pasa a la parte que sigue cuando se cumple el tiempo." on={auto} onChange={setAuto} />
            <Llave icono={sonido ? ICONO.sonido : ICONO.silencio} titulo="Sonido" detalle="Suena solo en esta compu." on={sonido} onChange={(v) => { setSonido(v); if (v) tono([740]); }} />
            {puede && <Llave icono={ICONO.grabar} titulo="Grabar con Claude" detalle="Al final propone lo que hablaron y no quedó anotado." on={graba} onChange={(v) => { setGraba(v); recordarGrabar(v); if (!v) grabadora.soltar(); }} />}
            {puede && graba && <PanelMic meet={modo === 'distancia'} />}
          </section>
        </div>
        <div className="eq-pila"><Panel icono={ICONO.equipo} titulo="Quiénes están" nota={`${t.miembros.filter((id) => (vino[id] ?? 'presente') !== 'ausente').length} de ${t.miembros.length}`}>
          {t.miembros.map((id) => { const s = vino[id] ?? 'presente'; return <div className="eq-it" key={id}><Foto id={id} /><span className="grow">{nombre(id)}</span><SuParte t={t} id={id} /><button type="button" className={`btn sm eq-asiste ${s}`} title="Tocá para cambiar" aria-label={`${nombre(id)}: ${NOMBRE_ASISTE[s]}. Cambiar`} onClick={() => setVino({ ...vino, [id]: SIGUE[s] })}><Icon name={ICONO_ASISTE[s]} size={14} />{NOMBRE_ASISTE[s]}</button></div>; })}
          <div className="eq-it"><button type="button" className="btn primary eq-grande" disabled={va || !t.miembros.some((id) => (vino[id] ?? 'presente') !== 'ausente')} onClick={empezar}><Icon name={graba ? ICONO.grabar : ICONO.empezar} size={16} />{graba ? 'Grabar y empezar' : 'Empezar'}</button></div>
        </Panel>
        <PanelRoles t={t} titulo="Roles de hoy" falta={t.miembros.filter((id) => vino[id] === 'ausente')} /></div>
      </div>
    </>
  );
}

// ---------- La reunión ----------

export function Sala({ t, r, terminada }: { t: Eos; r: Reunion; terminada: () => void }) {
  const { nombre, pila } = usePersonas(), toast = useToast(), ahora = useAhora(t.desfase, !r.pausada_at);
  const seg = segundosQueQuedan(r, ahora), resta = Math.max(0, Math.ceil((Date.parse(r.paso_fin) - ahora) / 1000)), conduce = r.conduce, maneja = (d: unknown) => t.hacer('PATCH', `/eos/reuniones/${r.id}`, d);
  const [local, setLocal] = useState(() => suenaAca(r.id)), suena = local && r.sonido;
  const [cascada, setCascada] = useState(''), [equipos, setEquipos] = useState<number[]>([]);
  // El título grande de la parte que empieza, unos segundos. Al recargar en el medio de una parte, no.
  const [cartel, setCartel] = useState(() => ahora - Date.parse(r.paso_desde) < 4000), antes = useRef(r.paso);
  useEffect(() => {
    if (antes.current !== r.paso) { antes.current = r.paso; setCartel(true); if (suena) tono(CAMBIO); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r.paso]);
  useEffect(() => { if (!cartel) return; const x = setTimeout(() => setCartel(false), 4200); return () => clearTimeout(x); }, [cartel, r.paso]);
  // Avisos del reloj: falta un minuto y se terminó (si no avanza sola).
  const aviso = useRef('');
  useEffect(() => {
    const que = r.pausada_at ? '' : seg <= 0 ? 'fin' : seg <= 60 ? 'uno' : '', k = `${r.paso}-${r.paso_fin}-${que}`;
    if (!que || aviso.current === k) return;
    const primera = !aviso.current; aviso.current = k;
    if (primera && que === 'fin') return;   // se entró con el tiempo ya cumplido
    if (suena && que === 'uno' && seg > 45) tono(FALTA_UNO, 0.16);
    if (suena && que === 'fin' && (!r.auto || r.paso === CIERRE)) tono(SE_ACABO, 0.2);
  }, [seg, r.paso, r.paso_fin, r.pausada_at, r.auto, suena]);
  // Pasar sola: la pide la pantalla de quien conduce, y el servidor la acepta una sola vez.
  const pidiendo = useRef(false);
  useEffect(() => {
    if (!conduce || !r.auto || r.pausada_at || seg > 0 || r.paso >= CIERRE || pidiendo.current) return;
    pidiendo.current = true;
    void t.hacer('PATCH', `/eos/reuniones/${r.id}`, { paso: r.paso + 1, de: r.paso, sola: true }).finally(() => setTimeout(() => { pidiendo.current = false; }, 1500));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seg, r.paso, r.auto, r.pausada_at, conduce]);

  const asunto = t.asuntos.find((a) => a.id === r.asunto_id), deAsunto = MIN_ASUNTO * 60 - Math.round((Math.min(ahora, r.pausada_at ? Date.parse(r.pausada_at) : ahora) - Date.parse(r.asunto_desde ?? r.paso_desde)) / 1000);
  const termina = horaAr(Date.parse(r.fin)), sigue = PARTES[r.paso + 1];
  const cancelar = async () => {
    if (!window.confirm('¿Cancelar esta reunión? Se borran la asistencia y la hora. Lo que cargaron queda.')) return;
    try { await http('DELETE', `/eos/reuniones/${r.id}`); terminada(); } catch (e) { toast((e as Error).message, true); }
  };
  // Si se fue alguien con un rol, lo toma otro: se dice quién.
  const asiste = async (user_id: number, estado: Asiste) => {
    const x = await t.hacer('PUT', `/eos/reuniones/${r.id}/asistencia`, { user_id, estado }) as { pasan: Array<{ rol: Rol; user_id: number }> } | null;
    if (x?.pasan.length) toast(x.pasan.map((y) => `${NOMBRE_ROL[y.rol]}: ahora ${pila(y.user_id)}.`).join(' '));
  };
  const terminar = async () => {
    const faltan = r.notas.esperan.filter((id) => !r.notas.cargaron.includes(id));
    if (!window.confirm(`¿Terminar la reunión?${faltan.length ? ` Todavía faltan ${faltan.length} notas: el link sigue abierto.` : ''}`)) return;
    if (await t.hacer('POST', `/eos/reuniones/${r.id}/terminar`, { cascada: cascada.trim(), equipos: cascada.trim() ? equipos : [] }, 'Reunión terminada.')) { sonarAca(null); terminada(); }
  };
  // Lo que dura de verdad la parte en curso, y lo que le queda a Asuntos, que se lleva lo que se adelanta o se atrasa.
  const dura = (i: number) => (i === r.paso ? Math.max(1, Math.round((Date.parse(r.paso_fin) - Date.parse(r.paso_desde)) / MIN)) : i === ASUNTOS && r.paso < ASUNTOS ? Math.max(1, Math.round((Date.parse(r.fin) - Date.parse(r.paso_fin)) / MIN) - total(r.minutos.filter((_, j) => j > r.paso && j !== ASUNTOS))) : r.minutos[i]);
  const cuerpo = [
    () => <div className="eq-dos"><Noticias t={t} /><Reconocimientos t={t} /></div>,
    () => <TableroSala t={t} />,
    () => <Rocas t={t} reunion />,
    () => <Titulares t={t} />,
    () => <div className="eq-dos"><Todos t={t} /><Uno t={t} /></div>,
    () => <div className="eq-dos"><Asuntos t={t} reunion />{asunto ? <AsuntoAbierto key={asunto.id} t={t} a={asunto} tiempo={<span className={deAsunto < 0 ? 'eq-aviso' : 'muted'}>{deAsunto < 0 ? <>pasaron <b className="eq-num">{reloj(-deAsunto)}</b> de los {MIN_ASUNTO} min</> : <>quedan <b className="eq-num">{reloj(deAsunto)}</b> de {MIN_ASUNTO}:00</>}</span>} />
      : <Panel icono={ICONO.asuntos} titulo="Elegí qué tratar"><div className="eq-it muted">{conduce ? 'Tocá un asunto de la lista, empezando por los más votados.' : 'Lo elige quien conduce la reunión.'}</div></Panel>}</div>,
    () => <Cierre t={t} r={r} cascada={cascada} setCascada={setCascada} equipos={equipos} setEquipos={setEquipos} terminar={terminar} />,
  ][r.paso];

  return (
    <div className="eq-reunion" data-no-interrumpir>
      <aside className="eq-agenda">
        {PARTES.map((p, i) => <button key={p} type="button" className={i === r.paso ? 'on' : i < r.paso ? 'ya' : ''} aria-current={i === r.paso ? 'step' : undefined} disabled={!conduce} onClick={() => i !== r.paso && maneja({ paso: i, de: r.paso })}><Icon name={ICONO_PARTE[i]} size={17} /><span className="grow">{p}</span>{i < r.paso ? <Ico name="check" dice="Ya pasó" /> : <span className="small" title={`${dura(i)} minutos`}>{dura(i)}′</span>}</button>)}
        <RolesSala t={t} r={r} />
        <div className="eq-asistencia"><h3><Icon name={ICONO.equipo} size={17} />Asistencia</h3>{Object.entries(r.asistencia).map(([id, s]) => <div className="row" key={id}><Foto id={Number(id)} /><span className="small ellipsis grow" title={nombre(Number(id))}>{pila(Number(id))}</span>
          <button type="button" className={`eq-asiste ${s}`} disabled={!conduce} title={NOMBRE_ASISTE[s]} aria-label={`${nombre(Number(id))}: ${NOMBRE_ASISTE[s]}. Cambiar`} onClick={() => void asiste(Number(id), ASISTENCIA[(ASISTENCIA.indexOf(s) + 1) % ASISTENCIA.length])}><Icon name={ICONO_ASISTE[s]} size={16} /></button></div>)}</div>
        {conduce && r.paso === 0 && <button type="button" className="eq-cancelar" onClick={cancelar}>Cancelar la reunión</button>}
      </aside>
      <div className="eq-sala">
        <header className="eq-reloj">
          <div className={`eq-tiempo${seg < 0 ? ' mal' : seg <= 60 ? ' poco' : ''}`} role="timer" aria-label="Tiempo que queda de esta parte">{reloj(seg)}</div>
          <div className="grow"><h1><Icon name={ICONO_PARTE[r.paso]} size={24} />{PARTES[r.paso]}</h1><div className="muted eq-datos"><b>{t.equipo.nombre}</b>{r.roles.dirige != null && <span className="eq-con"><Ico name={ICONO_ROL.dirige} dice={`Dirige ${nombre(r.roles.dirige)}`} />{pila(r.roles.dirige)}</span>}<span className="eq-con"><Ico name={ICONO.cierre} dice="Termina" />{termina}</span>{r.atraso > 0 && <span className="eq-con" title="Empezó más tarde"><Icon name={ICONO.hora} size={14} />{r.atraso} min tarde</span>}
            {r.pausada_at ? <b className="eq-con"><Icon name="pausa" size={14} />En pausa</b> : r.auto && sigue && (seg <= 60 ? <b className="eq-aviso eq-con"><Icon name={ICONO_PARTE[r.paso + 1]} size={14} />En {reloj(resta)} pasa a {sigue}</b> : <span className="eq-con"><Ico name="sale" dice="Sigue" />{sigue}</span>)}</div></div>
          <Grabando t={t} r={r} ahora={ahora} />
          {conduce && <>
            {seg <= 60 && <button type="button" className="btn" onClick={() => maneja({ mas: 2 })}>+2 min</button>}
            <button type="button" className="btn icon eq-llave" aria-pressed={!!suena} title={`Sonido: ${suena ? 'sí' : 'no'}`} aria-label="Sonido" onClick={() => { if (suena) { setLocal(false); sonarAca(null); } else { sonarAca(r.id); setLocal(true); tono([740]); if (!r.sonido) void maneja({ sonido: true }); } }}><Icon name={suena ? ICONO.sonido : ICONO.silencio} size={17} /></button>
            {r.paso < CIERRE && <button type="button" className="btn icon eq-llave" aria-pressed={r.auto} title={`Avanza sola: ${r.auto ? 'sí' : 'no'}`} aria-label="Avanza sola" onClick={() => maneja({ auto: !r.auto })}><Icon name={ICONO.avanza} size={17} /></button>}
            <button type="button" className="btn" onClick={() => maneja({ pausa: !r.pausada_at })}><Icon name={r.pausada_at ? 'seguir' : 'pausa'} size={16} />{r.pausada_at ? 'Seguir' : 'Pausa'}</button>
            {r.paso < CIERRE && <button type="button" className={`btn${r.paso === ASUNTOS && asunto ? '' : ' primary'}`} onClick={() => maneja({ paso: r.paso + 1, de: r.paso })}>Siguiente<Icon name="siguiente" size={16} /></button>}
          </>}
        </header>
        <AvisoGraba r={r} />
        <div className="eq-cuerpo">{cartel ? <button type="button" className="eq-cartel" onClick={() => setCartel(false)} title="Tocá para seguir"><span>{r.paso + 1} de {PARTES.length}</span><Icon name={ICONO_PARTE[r.paso]} size={92} /><b>{PARTES[r.paso]}</b><span>{dura(r.paso)} minutos</span>{r.paso === 0 && <span className="eq-cartel-roles"><RolesFila roles={r.roles} conNombre /></span>}<i><i /></i></button> : cuerpo()}</div>
      </div>
    </div>
  );
}

// Tocar un número muestra qué hay detrás, ahí mismo.
function TableroSala({ t }: { t: Eos }) {
  const [id, setId] = useState<number | null>(null), n = t.numeros.find((x) => x.id === id);
  return n ? <DetalleNumero key={n.id} t={t} n={n} volver={() => setId(null)} /> : <Tablero t={t} reunion abrir={setId} />;
}

function Cierre({ t, r, cascada, setCascada, equipos, setEquipos, terminar }: { t: Eos; r: Reunion; cascada: string; setCascada: (s: string) => void; equipos: number[]; setEquipos: (e: number[]) => void; terminar: () => void }) {
  // Si se grabó, lo primero es el repaso: es lo que hay que decidir antes de irse.
  const [ver, setVer] = useState<'repaso' | 'final' | 'nota'>(r.grabacion?.mia ? 'repaso' : 'final'), n = r.grabacion?.n?.pendientes;
  return (
    <>
      <div className="row wrap eq-titulo"><Seg ops={[...(r.grabacion || t.puede_grabar ? [['repaso', n ? `Repaso de Claude (${n})` : 'Repaso de Claude', ICONO.repaso] as const] : []), ['final', 'To-dos y cascada', ICONO.todos], ['nota', 'Nota', ICONO.nota]]} value={ver} onChange={setVer} label="Cierre" /><span className="grow" />{ver === 'final' && <button type="button" className={`btn${r.conduce ? '' : ' primary'}`} onClick={() => setVer('nota')}><Icon name={ICONO.nota} size={16} />Poner la nota</button>}{r.conduce && <button type="button" className="btn primary" onClick={terminar}><Icon name={ICONO.cierre} size={16} />Terminar la reunión</button>}</div>
      {ver === 'repaso' ? <Repaso t={t} r={r} hacerlo={r.conduce} /> : ver === 'nota' ? <PanelNota key={r.id} t={t} r={r} /> : <div className="eq-dos"><Todos t={t} solo="nuevos" />
        <Panel icono={ICONO.cascada} titulo="Para contarle al resto"><div className="panel-body stack"><textarea className="input" rows={3} value={cascada} onChange={(e) => setCascada(e.target.value)} aria-label="Para contarle al resto" placeholder="Qué tiene que saber el resto de la empresa" maxLength={400} disabled={!r.conduce} />
          {t.cercanos.length ? <div className="row wrap"><span className="muted eq-con"><Icon name={ICONO.titulares} size={14} />A los titulares de</span>{t.cercanos.map((e) => <button key={e.id} type="button" className={`chip filtro${equipos.includes(e.id) ? ' on' : ''}`} aria-pressed={equipos.includes(e.id)} disabled={!r.conduce} onClick={() => setEquipos(equipos.includes(e.id) ? equipos.filter((x) => x !== e.id) : [...equipos, e.id])}>{e.nombre}</button>)}</div> : <p className="small muted">Queda en el resumen de la reunión.</p>}</div></Panel></div>}
    </>
  );
}
