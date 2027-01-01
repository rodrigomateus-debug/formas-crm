import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { AvisoError, Cargando, http, Icon, saludoDe, useAsync, useMeta, useToast } from '../lib';
import { Beta } from '../beta';
import { Select } from '../Select';
import { leerNumero } from '../numeros';
import { MultiPick } from '../components';
import { ThCol, useOrden } from '../tablas';
import { DIAS, diaSemana, EN_INICIO, enMeta, NOMBRE_ROL, verNota, type Rol } from '../../../src/eosReglas';
import { diaMes, dm, useHacer, usePersonas, verMeta, verValor, type Hacer, type Numero, type Roca, type Todo, type Uno } from './datos';
import { ICONO, ICONO_ROL, Ico } from './iconos';
import { Agregar, Foto, LineaRoca, Panel, Recordar, RenglonTodo, RenglonUno, Seg, Tilde, Vacio } from './partes';
import './eos.css';

// EOS en el Inicio (docs/EOS.md, «Lo de cada uno»): lo de quien mira y nada más, de todos sus equipos juntos. Qué le falta para la
// próxima reunión, sus to-dos, rocas, números y uno a uno, y un renglón para anotar algo sin esperar a la reunión. Qué números ve
// primero lo dice su función en Responsables, y cada uno puede elegir otros.

interface Mio {
  id: number; nombre: string; hora: string; proxima: string; reunion_id: number | null; roles: Rol[]; pregunta: string | null; contestada: boolean; semana: string;
  falta: { numeros: number[]; todos: number[]; hitos: number[] }; todos: Todo[]; numeros: Numero[]; rocas: Roca[]; uno: Uno[]; resumen: { numeros: [number, number]; rocas: [number, number]; nota: number | null };
  // `ve`: los números que muestra su Inicio, en orden. `eligio`: si los eligió a mano.
  lider_id: number; es_direccion: boolean; funciones: string[]; ve: number[]; eligio: boolean; tablero: Array<{ id: number; nombre: string }>;
}

export default function InicioEos({ alCambiar }: { alCambiar?: () => void }) {
  const { meta } = useMeta(), { pueden, yo } = usePersonas();
  const { data, error, reload } = useAsync(() => http<{ hoy: string; equipos: Mio[] }>('GET', '/eos/mio'), [], 'eos-mio');
  const hacer = useHacer(() => { reload(); alCambiar?.(); });
  if (!data) return <div className="content">{error ? <AvisoError mensaje={error} reintentar={reload} /> : <Cargando />}</div>;
  const es = data.equipos, hoy = data.hoy, varios = es.length > 1, de = (e: Mio) => (varios ? e.nombre : undefined);
  const rocas = es.flatMap((e) => e.rocas.map((r) => ({ e, r }))), uno = es.flatMap((e) => e.uno.map((x) => ({ e, x })));
  return (
    <div className="content">
      <div className="page-head"><h1>Hola, {saludoDe(meta.me)}<Beta de="eos" /></h1></div>
      <div className="eq-dos">
        <div className="eq-pila">
          {es.map((e) => <TuParte key={e.id} e={e} hoy={hoy} hacer={hacer} />)}
          {!!es.length && <Anotar es={es} hacer={hacer} personas={pueden.map((u) => u.id).filter((id) => id !== yo)} />}
        </div>
        <div className="eq-pila">
          {varios ? <Equipos es={es} /> : <Panel icono={ICONO.reuniones} titulo="Tu reunión de EOS">{es.map((e) => (
            <div className="eq-it" key={e.id}><div className="grow"><b className="eq-fuerte">{e.nombre}</b><div className="small muted eq-datos">
              <span className="eq-con"><Ico name={ICONO.tablero} dice="Números en meta" />{van(e.resumen.numeros)}</span><span className="eq-con"><Ico name={ICONO.rocas} dice="Rocas en camino" />{van(e.resumen.rocas)}</span>
              {e.resumen.nota != null && <span className="eq-con"><Ico name={ICONO.nota} dice="Nota de la última reunión" />{verNota(e.resumen.nota)}</span>}</div></div>
              <Link className="btn sm" to={`/eos?e=${e.id}`}>Abrir</Link></div>))}</Panel>}
          {es.map((e) => <Numeros key={e.id} e={e} equipo={de(e)} hacer={hacer} />)}
          {!!rocas.length && <Panel icono={ICONO.rocas} titulo="Tus rocas">{rocas.map(({ e, r }) => { const h = r.hitos.find((x) => !x.hecho_at); return <LineaRoca key={r.id} t={{ hoy, numeros: [] }} r={r} a={`/eos?e=${e.id}&t=rocas&n=${r.id}`} accion={h && <Recordar hacer={hacer} cosa="hitos" x={h} />} />; })}</Panel>}
          {!!uno.length && <Panel icono={ICONO.uno} titulo="Tus uno a uno">{uno.map(({ e, x }) => <RenglonUno key={x.id} x={x} ahora={new Date().toISOString()} hacer={hacer} equipo={de(e)} />)}</Panel>}
        </div>
      </div>
    </div>
  );
}

// Lo que falta para la próxima reunión de un equipo, con los to-dos que vencen después al final.
function TuParte({ e, hoy, hacer }: { e: Mio; hoy: string; hacer: Hacer }) {
  const { numeros, hitos } = e.falta, cuantos = numeros.length + e.falta.todos.length + hitos.length, deHitos = e.rocas.flatMap((r) => r.hitos.filter((h) => hitos.includes(h.id)).map((h) => ({ r, h })));
  const dia = e.proxima === hoy ? 'hoy' : `${DIAS[diaSemana(e.proxima)]} ${dm(e.proxima)}`;
  return (
    <Panel icono={ICONO.reuniones} titulo={`Tu parte para ${e.nombre}`} nota={<span className="eq-con">{e.reunion_id ? 'en curso' : `${dia}, ${e.hora}`}{e.roles.map((r) => <Ico key={r} name={ICONO_ROL[r]} dice={`Te toca: ${NOMBRE_ROL[r]}`} size={15} />)}</span>}
      acciones={e.reunion_id ? <Link className="btn primary sm" to={`/eos?e=${e.id}&t=reunion`}>Entrar</Link> : cuantos ? <span className="tag warn">{cuantos === 1 ? 'Falta 1' : `Faltan ${cuantos}`}</span> : <span className="tag ok">Lista</span>}>
      {e.numeros.filter((n) => numeros.includes(n.id)).map((n) => <CargarNumero key={n.id} n={n} semana={e.semana} hacer={hacer} />)}
      {deHitos.map(({ r, h }) => (
        <div className="eq-it" key={h.id}><Tilde hecho={false} titulo={h.titulo} onClick={() => hacer('PATCH', `/eos/hitos/${h.id}`, { hecho: true }, 'Hito hecho.')} />
          <div className="grow">{h.titulo}<div className="small muted eq-con"><Ico name={ICONO.rocas} dice="Hito de la roca" size={13} />{r.titulo}</div></div><span className={`small eq-dia ${h.vence < hoy ? 'eq-mal' : 'muted'}`}>{diaMes(h.vence)}</span><Recordar hacer={hacer} cosa="hitos" x={h} conTexto /></div>))}
      {e.todos.map((x) => <RenglonTodo key={x.id} x={x} hoy={hoy} hacer={hacer}><Recordar hacer={hacer} cosa="todos" x={x} conTexto /></RenglonTodo>)}
      {!cuantos && !e.todos.length && <Vacio>No te falta nada.</Vacio>}
      {e.pregunta && (e.contestada ? <div className="eq-it"><Icon name={ICONO.pregunta} size={18} /><span className="grow muted">{e.pregunta}</span><span className="small muted eq-con"><Icon name={ICONO.asuntos} size={14} />En Asuntos</span></div>
        : <div className="eq-pregunta"><div className="eq-con"><Icon name={ICONO.pregunta} size={18} />{e.pregunta}</div><Agregar que="Opcional. Queda en Asuntos" cosa="asunto" hacer={hacer} onAgregar={(titulo, _, vinculos) => hacer('POST', `/eos/equipos/${e.id}/asuntos`, { titulo, origen: 'pregunta', vinculos }, 'Quedó en Asuntos.')} /></div>)}
    </Panel>
  );
}

function CargarNumero({ n, semana, hacer }: { n: Numero; semana: string; hacer: Hacer }) {
  const [texto, setTexto] = useState(''), toast = useToast();
  const guardar = (ev: FormEvent) => {
    ev.preventDefault();
    const valor = leerNumero(texto);
    if (valor == null || Number.isNaN(valor)) return toast('No se entiende el número.', true);
    void hacer('PUT', `/eos/numeros/${n.id}/valor`, { valor, semana }, `${n.nombre}: cargado.`);
  };
  return (
    <form className="eq-it" onSubmit={guardar}><Icon name={ICONO.tablero} size={18} /><div className="grow">{n.nombre}<div className="small muted">Semana del {dm(semana)}, meta {verMeta(n)}</div></div>
      <input className="input eq-celda" inputMode="decimal" value={texto} onChange={(ev) => setTexto(ev.target.value)} aria-label={`${n.nombre}, semana del ${dm(semana)}`} placeholder={n.unidad === 'pesos' ? '$' : n.unidad === 'pct' ? '%' : ''} /><button className="btn sm" disabled={!texto.trim()}>Cargar</button></form>
  );
}

const van = ([bien, todos]: [number, number]) => (todos ? `${bien} de ${todos}` : '–');
// Cómo viene cada equipo en el que está, para quien tiene más de uno.
function Equipos({ es }: { es: Mio[] }) {
  const { nombre } = usePersonas(), parte = ([a, b]: [number, number]) => (b ? a / b : null);
  const { filas, orden, setOrden } = useOrden(es, { equipo: (e) => e.nombre, lider: (e) => nombre(e.lider_id), numeros: (e) => parte(e.resumen.numeros), rocas: (e) => parte(e.resumen.rocas), nota: (e) => e.resumen.nota });
  return (
    <Panel icono={ICONO.reuniones} titulo="Cómo viene cada equipo">
      <div className="table-wrap eq-lisa"><table className="grid"><thead><tr><ThCol col="equipo" orden={orden} onOrden={setOrden}>Equipo</ThCol><ThCol col="lider" orden={orden} onOrden={setOrden}>Líder</ThCol><ThCol col="numeros" orden={orden} onOrden={setOrden} num titulo="Números en meta">En meta</ThCol><ThCol col="rocas" orden={orden} onOrden={setOrden} num titulo="Rocas en camino">Rocas</ThCol><ThCol col="nota" orden={orden} onOrden={setOrden} num titulo="Nota de la última reunión">Nota</ThCol></tr></thead>
        <tbody>{filas.map((e) => <tr key={e.id}><td><Link className="eq-lk" to={`/eos?e=${e.id}`}>{e.nombre}</Link></td><td><Foto id={e.lider_id} /></td><td className="numcell">{van(e.resumen.numeros)}</td><td className="numcell">{van(e.resumen.rocas)}</td><td className="numcell">{e.resumen.nota == null ? '–' : verNota(e.resumen.nota)}</td></tr>)}</tbody></table></div>
    </Panel>
  );
}
// Sus números en ese equipo: los que tiene a cargo y, según su función, los que le conviene mirar. «Elegir» los cambia.
function Numeros({ e, equipo, hacer }: { e: Mio; equipo?: string; hacer: Hacer }) {
  const toast = useToast(), ns = e.ve.map((id) => e.numeros.find((n) => n.id === id)).filter((n): n is Numero => !!n), [elige, setElige] = useState<string[] | null>(null), ve = elige ?? e.ve.map(String);
  useEffect(() => setElige(null), [e]);
  if (!e.tablero.length) return null;
  const guardar = (v: string[] | null) => {
    if (v && v.length > ve.length && v.length > EN_INICIO) return toast(`Hasta ${EN_INICIO} números. Sacá uno primero.`, true);
    setElige(v);
    void hacer('PUT', `/eos/equipos/${e.id}/inicio`, { numeros: v?.map(Number) ?? null });
  };
  return (
    <Panel icono={ICONO.tablero} titulo="Tus números" nota={[equipo, e.funciones.join(' y ')].filter(Boolean).join(', ')}
      acciones={<span className="row">{e.eligio && <button type="button" className="btn ghost sm" title="Volver a los de tu función" onClick={() => guardar(null)}><Icon name="undo" size={14} />Los de siempre</button>}<MultiPick small options={e.tablero.map((n) => ({ value: String(n.id), label: n.nombre }))} values={ve} onChange={guardar} resumen="Elegir" title={`Hasta ${EN_INICIO}`} ariaLabel={`Qué números ver${equipo ? ` de ${equipo}` : ''}`} /></span>}>
      {ns.map((n) => <LineaNumero key={n.id} n={n} a={`/eos?e=${e.id}&n=${n.id}`} />)}{!ns.length && <Vacio>Elegí hasta {EN_INICIO} del tablero.</Vacio>}
    </Panel>
  );
}

// El último valor contra la meta, y las cinco semanas en barritas.
function LineaNumero({ n, a }: { n: Numero; a: string }) {
  const vs = [...n.valores].reverse(), max = Math.max(...vs.map((v) => v ?? 0), n.meta ?? 0, 1), v = n.valores[0];
  return (
    <div className="eq-it"><div className="grow"><Link className="eq-lk" to={a}>{n.nombre}</Link><div className="small muted">{verMeta(n)}</div></div>
      <svg className="eq-mini" viewBox="0 0 44 22" width={44} height={22} aria-hidden="true">{vs.map((x, i) => { const h = x == null ? 1 : Math.max(2, (Math.max(0, x) / max) * 22); return <rect key={i} x={i * 9} y={22 - h} width={6} height={h} rx={1.5} className={x == null ? 'no' : enMeta(x, n.meta, n.regla) === false ? 'mal' : ''} />; })}</svg>
      <b className={`eq-num eq-ult${enMeta(v, n.meta, n.regla) === false ? ' eq-mal' : ''}`}>{v == null ? <span className="muted" title="Sin cargar">–</span> : verValor(v, n.unidad)}</b></div>
  );
}

const QUE = [['asunto', 'Asunto', ICONO.asuntos], ['titular', 'Titular', ICONO.titulares], ['reconocimiento', 'Reconocer', ICONO.reconocimientos]] as const;
const DICHO = { asunto: 'Quedó en Asuntos', titular: 'Quedó en Titulares', reconocimiento: 'Quedó para la reunión, y le avisa' };
function Anotar({ es, hacer, personas }: { es: Mio[]; hacer: Hacer; personas: number[] }) {
  const [que, setQue] = useState<(typeof QUE)[number][0]>('asunto'), [id, setId] = useState(es[0].id), e = es.find((x) => x.id === id) ?? es[0];
  const sumar = (texto: string, para_id: number | null, vinculos: unknown[]) => hacer('POST', `/eos/equipos/${e.id}/${que === 'asunto' ? 'asuntos' : 'titulares'}`, que === 'asunto' ? { titulo: texto, vinculos } : { tipo: que, texto, vinculos, ...(para_id ? { para_id } : {}) }, `${DICHO[que]}${es.length > 1 ? `, en ${e.nombre}` : ''}.`);
  return (
    <Panel icono={ICONO.mano} titulo="Anotar algo" ayuda="Para no esperar a la reunión" acciones={es.length > 1 && <Select className="input eq-persona" value={e.id} onChange={(ev) => setId(Number(ev.target.value))} aria-label="Para qué reunión">{es.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}</Select>}>
      <div className="eq-it"><Seg ops={QUE} value={que} onChange={setQue} label="Qué es" /></div>
      <Agregar key={que} que={que === 'reconocimiento' ? 'Por qué' : que === 'titular' ? 'En una línea' : 'Qué hay que resolver'} personas={que === 'reconocimiento' ? personas : undefined} cosa={que === 'asunto' ? 'asunto' : 'titular'} hacer={hacer} onAgregar={sumar} />
    </Panel>
  );
}
