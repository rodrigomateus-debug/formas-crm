import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AvisoError, Cargando, http, Icon, useAsync } from '../lib';
import { ThCol, totalTexto, useOrden } from '../tablas';
import { BarraPie } from '../vistas';
import { verNota, type Sigue } from '../../../src/eosReglas';
import { diaMes, usePersonas, verMeta, verValor, type Eos, type Numero } from './datos';
import { ICONO, Ico } from './iconos';
import { Agregar, AsuntoAbierto, Estado, Foto, Panel, Seg, Vacio } from './partes';

// El trimestre (docs/EOS.md): todo lo de la reunión trimestral en una pantalla, en el orden en que se hace. El informe, cerrar las
// rocas, repasar la Visión, los asuntos largos y las rocas que siguen. El informe sale solo de lo cargado.

interface Tri { clave: string; nombre: string; desde: string; hasta: string }
interface RocaT { id: number; titulo: string; duenio_id: number | null; empresa: number; vence: string; estado: string; sigue: Sigue | null; hitos: [number, number]; con_numero: boolean; viene: { de: string; como: string | null; titulo: string | null } | null; edita: boolean; decide: boolean; pasa_a: string }
interface NumeroT extends Pick<Numero, 'id' | 'nombre' | 'duenio_id' | 'meta' | 'regla' | 'unidad'> { semanas: number; bien: number; ultimo: number | null; en_meta: boolean | null }
interface Informe { reuniones: number; rocas: [number, number]; asuntos: [number, number]; todos: [number, number]; nota: number | null; notas: number; numeros: [number, number]; detalle: NumeroT[] }
interface Datos { hoy: string; trimestre: Tri; siguiente: Tri; otros: Tri[]; informe: Informe; manda: boolean; cerrar: RocaT[]; nuevas: RocaT[] }

const corto = (n: string) => n.split(' ')[0];   // «T1 2027» se lee «T1» cuando ya se sabe de qué año se habla

export function Trimestre({ t, recargar }: { t: Eos; recargar: () => void }) {
  const [elegido, setElegido] = useState<string | null>(null), esta = useRef<string | null>(null), de = elegido ?? esta.current;
  const { data: d, error, reload } = useAsync(() => http<Datos>('GET', `/eos/equipos/${t.equipo.id}/trimestre${de ? `?de=${de}` : ''}`), [t.equipo.id, elegido]);
  useEffect(() => { if (d) reload(); }, [t.equipo.version]);   // eslint-disable-line react-hooks/exhaustive-deps
  // El que se abrió queda fijo: al cerrar la última roca no salta al trimestre siguiente en medio de la reunión.
  if (d) esta.current = d.trimestre.clave;
  if (!d) return error ? <AvisoError mensaje={error} reintentar={reload} /> : <Cargando />;
  const largos = t.asuntos.filter((a) => a.plazo === 'trimestre' && !a.resuelto_at), abiertas = d.cerrar.filter((r) => r.estado === 'abierta').length, sigue = corto(d.siguiente.nombre), deEmpresa = !t.equipo.padre_id;
  const cuentan = d.nuevas.filter((r) => r.estado !== 'baja' && (!deEmpresa || r.empresa)).length;
  const pasos: Array<[string, string, string, string, boolean]> = [
    ['informe', ICONO.trimestre, 'Informe', '', false],
    ['cerrar', ICONO.cierre, 'Cerrar rocas', d.cerrar.length ? `${d.cerrar.length - abiertas} de ${d.cerrar.length}` : '', !!d.cerrar.length && !abiertas],
    ['vision', ICONO.vision, 'Visión', '', false],
    ['largos', ICONO.asuntos, 'Asuntos largos', largos.length ? String(largos.length) : '', !largos.length],
    ['nuevas', ICONO.rocas, `Rocas del ${sigue}`, String(cuentan), cuentan >= 3],
  ];
  return (
    <>
      <div className="eq-pasos">
        {d.otros.length > 1 && <Seg ops={d.otros.slice(0, 4).reverse().map((x) => [x.clave, x.nombre] as const)} value={d.trimestre.clave} onChange={setElegido} label="Trimestre" />}
        <nav aria-label="La reunión trimestral, en orden"><ol>{pasos.map(([k, icono, nombre, cuanto, ya]) => { const dentro = <><Icon name={ya ? 'check' : icono} size={15} />{nombre}{cuanto && <span className="eq-num muted">{cuanto}</span>}</>; return (
          <li key={k}>{k === 'vision' ? <Link className={`eq-paso${ya ? ' ya' : ''}`} to={`/eos?e=${t.equipo.id}&t=vision`}>{dentro}</Link> : <a className={`eq-paso${ya ? ' ya' : ''}`} href={`#eq-${k}`} onClick={(e) => { e.preventDefault(); document.getElementById(`eq-${k}`)?.scrollIntoView({ block: 'start' }); }}>{dentro}</a>}</li>); })}</ol></nav>
      </div>
      <div className="eq-dos">
        <div className="eq-pila">
          <div id="eq-informe"><InformeT d={d} /></div>
          <div id="eq-cerrar"><Cerrar t={t} d={d} /></div>
        </div>
        <div className="eq-pila">
          <div id="eq-nuevas"><Nuevas t={t} d={d} /></div>
          <div id="eq-largos"><Largos t={t} largos={largos} /></div>
        </div>
      </div>
      <BarraPie total={`${totalTexto(d.cerrar.length, d.cerrar.length, 'roca', 'rocas')} del ${d.trimestre.nombre}${abiertas ? `, ${abiertas} sin cerrar` : ''}`} onRecargar={() => { reload(); recargar(); }} />
    </>
  );
}

// ---------- El informe ----------

function InformeT({ d }: { d: Datos }) {
  const i = d.informe, [ver, setVer] = useState(false), de = ([a, b]: [number, number]) => (b ? <>{a}<small> de {b}</small></> : '–');
  const cajas: Array<[string, string, ReactNode, string]> = [
    [ICONO.rocas, 'Rocas hechas', de(i.rocas), 'Las que vencen en el trimestre, sin las que se bajaron'],
    [ICONO.asuntos, 'Asuntos resueltos', de(i.asuntos), 'De los que se resolvieron o siguen pendientes'],
    [ICONO.todos, 'To-dos a tiempo', i.todos[1] ? <>{Math.round((100 * i.todos[0]) / i.todos[1])}<small> %</small></> : '–', i.todos[1] ? `${i.todos[0]} de ${i.todos[1]} que vencían, reunión por reunión` : 'Sale de lo que se marca en cada reunión'],
    [ICONO.nota, 'Nota promedio', i.nota == null ? '–' : verNota(i.nota), i.notas ? `De ${i.notas === 1 ? 'una reunión' : `${i.notas} reuniones`} con todas las notas` : 'Cuando cargan todos'],
    [ICONO.tablero, 'Números en meta', de(i.numeros), 'En meta más de la mitad de las semanas'],
  ];
  return (
    <Panel icono={ICONO.trimestre} titulo={`Informe del ${d.trimestre.nombre}`} nota={`${d.trimestre.hasta > d.hoy ? 'hasta hoy, ' : ''}${i.reuniones ? (i.reuniones === 1 ? 'una reunión' : `${i.reuniones} reuniones`) : 'sin reuniones'}`}
      acciones={!!i.detalle.length && <button type="button" className="btn sm" aria-expanded={ver} onClick={() => setVer(!ver)}><Icon name={ICONO.detras} size={14} />Número por número</button>}>
      <dl className="eq-cifras">{cajas.map(([icono, nombre, valor, ayuda]) => <div key={nombre} title={ayuda}><dt><Icon name={icono} size={15} />{nombre}</dt><dd>{valor}</dd></div>)}</dl>
      {ver && <Numeros lista={i.detalle} />}
    </Panel>
  );
}
function Numeros({ lista }: { lista: NumeroT[] }) {
  const { nombre } = usePersonas(), { filas, orden, setOrden } = useOrden(lista, { nombre: (n) => n.nombre, quien: (n) => (n.duenio_id ? nombre(n.duenio_id) : null), bien: (n) => (n.semanas ? n.bien / n.semanas : null), ultimo: (n) => n.ultimo });
  return (
    <div className="table-wrap eq-lisa"><table className="grid"><thead><tr><ThCol col="nombre" orden={orden} onOrden={setOrden}>Número</ThCol><ThCol col="quien" orden={orden} onOrden={setOrden} titulo="Responsable">De</ThCol><ThCol col="bien" orden={orden} onOrden={setOrden} num titulo="Semanas en meta">En meta</ThCol><ThCol col="ultimo" orden={orden} onOrden={setOrden} num titulo="El de la última semana">Último</ThCol></tr></thead>
      <tbody>{filas.map((n) => <tr key={n.id}><td title={`Meta ${verMeta(n)}`}>{n.nombre}</td><td><Foto id={n.duenio_id} /></td><td className={`numcell${n.en_meta === false ? ' eq-mal' : ''}`}>{n.semanas ? `${n.bien} de ${n.semanas}` : '–'}</td><td className="numcell">{n.ultimo == null ? '–' : verValor(n.ultimo, n.unidad)}</td></tr>)}</tbody></table></div>
  );
}

// ---------- Cerrar las rocas ----------

const Cuanto = ({ r }: { r: RocaT }) => <span className="small muted eq-con">{r.con_numero ? <><Icon name={ICONO.tablero} size={13} />Con un número</> : <><Icon name={ICONO.hitos} size={13} />{r.hitos[1] ? `${r.hitos[0]} de ${r.hitos[1]} hito${r.hitos[1] === 1 ? '' : 's'}` : 'Sin hitos'}</>}</span>;
const Empresa = ({ r }: { r: RocaT }) => (r.empresa ? <Ico name={ICONO.empresa} dice="De la empresa" size={14} /> : null);

function Cerrar({ t, d }: { t: Eos; d: Datos }) {
  return (
    <Panel icono={ICONO.cierre} titulo={`Cerrar las rocas del ${corto(d.trimestre.nombre)}`} ayuda="Hecha o no hecha, sin porcentajes">
      {d.cerrar.map((r) => <UnaRoca key={r.id} t={t} r={r} desde={d.trimestre.desde} />)}
      {!d.cerrar.length && <Vacio>En este trimestre no hubo rocas.</Vacio>}
    </Panel>
  );
}
function UnaRoca({ t, r, desde }: { t: Eos; r: RocaT; desde: string }) {
  const [achica, setAchica] = useState<string | null>(null), [va, setVa] = useState(false), sigue = achica != null ? 'achica' : r.sigue;
  const cerrar = async (b: { hecha: boolean | null; sigue?: Sigue; titulo?: string }, dicho?: string) => { setVa(true); const ok = await t.hacer('PUT', `/eos/rocas/${r.id}/cierre`, b, dicho); setVa(false); if (ok) setAchica(null); };
  // Otra vez el mismo, la vuelve a abrir.
  const boton = (hecha: boolean, nombre: string) => { const on = r.estado === (hecha ? 'hecha' : 'no_hecha'); return <button type="button" className={`btn sm eq-cierre${on ? (hecha ? ' si' : ' no') : ''}`} aria-pressed={on} disabled={va} title={on ? 'Otra vez, la vuelve a abrir' : undefined} aria-label={`${nombre}: ${r.titulo}`} onClick={() => cerrar({ hecha: on ? null : hecha })}>{on && <Icon name={hecha ? 'check' : 'x'} size={14} />}{nombre}</button>; };
  const elegir = (k: Sigue) => (k === 'achica' ? setAchica(r.titulo) : void cerrar({ hecha: false, sigue: k }, k === 'pasa' ? `Pasó al ${r.pasa_a}.` : undefined));
  const guardar = (e: FormEvent) => { e.preventDefault(); if (achica?.trim()) void cerrar({ hecha: false, sigue: 'achica', titulo: achica.trim() }, `Pasó al ${r.pasa_a}, más chica.`); };
  return (
    <div className="eq-it eq-envuelve eq-unaroca">
      <Foto id={r.duenio_id} />
      <div className="grow"><Link className="eq-lk" to={`/eos?e=${t.equipo.id}&t=rocas&n=${r.id}`}>{r.titulo}</Link><div className="eq-datos"><Empresa r={r} /><Cuanto r={r} />{r.vence < desde && <span className="small eq-mal">Venció el {diaMes(r.vence)}</span>}</div></div>
      {r.estado === 'baja' ? <Estado va="baja" /> : r.edita ? <span className="row">{boton(true, 'Hecha')}{boton(false, 'No hecha')}</span> : r.estado !== 'abierta' && <Estado va={r.estado as 'hecha'} />}
      {r.estado === 'no_hecha' && (r.decide || r.sigue) && <div className="eq-todo eq-sigue">
        {r.decide ? <Seg ops={[['pasa', `Pasa al ${corto(r.pasa_a)}`, 'siguiente'], ['achica', 'Se achica', 'achicar'], ['baja', 'Se baja', 'x']] as const} value={sigue as Sigue} onChange={elegir} label={`Cómo sigue: ${r.titulo}`} />
          : <span className="small muted">{{ pasa: `Pasa al ${corto(r.pasa_a)}`, achica: 'Se achica', baja: 'Se baja' }[r.sigue!]}</span>}
        {achica != null && <form className="row" onSubmit={guardar}><input className="input grow" autoFocus maxLength={160} value={achica} onChange={(e) => setAchica(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setAchica(null); }} aria-label="Qué parte sí se puede hacer" placeholder="Qué parte sí se puede hacer" /><button className="btn" disabled={va || !achica.trim()}>Guardar</button></form>}
      </div>}
    </div>
  );
}

// ---------- Las que siguen ----------

function Nuevas({ t, d }: { t: Eos; d: Datos }) {
  const { yo } = usePersonas(), [empresa, setEmpresa] = useState(true), elige = t.manda && !t.equipo.padre_id, s = d.siguiente, quedan = d.nuevas.filter((r) => r.estado !== 'baja');
  const sumar = (titulo: string, quien: number | null, vinculos: unknown[]) => t.hacer('POST', `/eos/equipos/${t.equipo.id}/rocas`, { titulo, vinculos, duenio_id: t.manda ? quien : yo, desde: s.desde > d.hoy ? s.desde : d.hoy, vence: s.hasta, ...(elige ? { empresa } : {}) });
  return (
    <Panel icono={ICONO.rocas} titulo={`Rocas del ${corto(s.nombre)}`} nota={t.equipo.padre_id ? 'de 3 a 5' : 'de 3 a 5 de la empresa'}>
      {quedan.map((r) => (
        <div className="eq-it" key={r.id}><Foto id={r.duenio_id} /><div className="grow"><Link className="eq-lk" to={`/eos?e=${t.equipo.id}&t=rocas&n=${r.id}`}>{r.titulo}</Link><div className="eq-datos"><Empresa r={r} /><Cuanto r={r} /></div></div>
          {r.viene && <span className="tag sin-punto" title={r.viene.como === 'achica' ? `Era: ${r.viene.titulo}` : undefined}>{r.viene.como === 'achica' ? 'Más chica' : `Viene del ${corto(r.viene.de)}`}</span>}</div>))}
      {!quedan.length && <Vacio>Todavía no hay. Pocas y grandes.</Vacio>}
      {s.hasta >= d.hoy && <Agregar que={`Qué tiene que estar hecho al ${diaMes(s.hasta)}`} personas={t.manda ? t.miembros : undefined} inicial={yo} cosa="roca" hacer={t.hacer} onAgregar={sumar}
        despues={elige && <Seg ops={[['si', 'De la empresa'], ['no', 'Del equipo']] as const} value={empresa ? 'si' : 'no'} onChange={(k) => setEmpresa(k === 'si')} label="De quién es" />} />}
    </Panel>
  );
}

// ---------- Los asuntos que se dejaron para esta reunión ----------

function Largos({ t, largos }: { t: Eos; largos: Eos['asuntos'] }) {
  const [sel, setSel] = useState<number | null>(null), a = largos.find((x) => x.id === sel);
  return (
    <div className="eq-pila">
      <Panel icono={ICONO.asuntos} titulo="Asuntos largos" ayuda="Los que se dejaron para la trimestral. Tocá uno para tratarlo">
        {largos.map((x) => <div className={`eq-it${x.id === sel ? ' elegida' : ''}`} key={x.id}><button type="button" className="eq-lk grow" aria-pressed={x.id === sel} onClick={() => setSel(x.id === sel ? null : x.id)}>{x.titulo}</button><Foto id={x.de_id} /></div>)}
        {!largos.length && <Vacio>No quedó ninguno.</Vacio>}
        <Agregar que="Sumar un asunto largo" cosa="asunto" hacer={t.hacer} onAgregar={(titulo, _, vinculos) => t.hacer('POST', `/eos/equipos/${t.equipo.id}/asuntos`, { titulo, plazo: 'trimestre', vinculos })} />
      </Panel>
      {a && <AsuntoAbierto key={a.id} t={t} a={a} largo />}
    </div>
  );
}
