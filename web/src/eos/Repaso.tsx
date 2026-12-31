import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AvisoError, Cargando, http, Icon, useAsync, useToast } from '../lib';
import { Select } from '../Select';
import { DIAS_TODO, reloj, sumarDias } from '../../../src/eosReglas';
import { diaMes, usePersonas, verValor, type Eos, type Reunion } from './datos';
import { pedir, useGrabador } from './grabar';
import { ICONO } from './iconos';
import { ElegirPersona, Panel, Vacio } from './partes';
import { SelectorFecha } from '../Fecha';

// El repaso de Claude (docs/EOS.md, «Grabación y repaso»): lo que se habló y no quedó definido, lo que no coincide con lo cargado y
// lo que quedó bien. Claude propone; lo decide alguien que estuvo.

interface Dicho { i: number; user_id: number | null; voz: string; seg: number; texto: string }
type Tipo = 'todo' | 'asunto' | 'uno' | 'titular';
interface Propuesta {
  id: number; tipo: Tipo | 'corregir'; titulo: string; detalle: string | null; estado: 'pendiente' | 'agregada' | 'descartada'; user_id: number | null; dicho: Dicho[];
  datos: { duenio_id?: number | null; vence?: string | null; a_id?: number | null; b_id?: number | null; cosa?: string; id?: number; campo?: string; antes?: unknown; valor?: unknown };
}
interface DatosRepaso { estado: string; detalle: string | null; borrado_at: string | null; quedo: string[]; propuestas: Propuesta[] }
const TIPOS: ReadonlyArray<readonly [Tipo, string]> = [['todo', 'To-do'], ['asunto', 'Asunto'], ['uno', 'Uno a uno'], ['titular', 'Titular']];
const COMO: Record<string, string> = { todo: 'to-do', asunto: 'asunto', uno: 'uno a uno', titular: 'titular' };
const ICONO_TIPO: Record<string, string> = { todo: ICONO.todos, asunto: ICONO.asuntos, uno: ICONO.uno, titular: ICONO.titulares };

const Quien = ({ d }: { d: Dicho }) => { const { pila } = usePersonas(); return <b title={d.user_id ? undefined : 'No se pudo saber de quién es esta voz'}>{d.user_id ? pila(d.user_id) : `Voz ${d.voz}`}</b>; };
function Dicen({ p, children }: { p: Propuesta; children?: ReactNode }) {
  const [ver, setVer] = useState(false);
  return (
    <>
      <div className="row eq-dice"><span className="grow">{p.detalle ?? p.titulo}</span>{!!p.dicho.length && <button type="button" className="eq-lk small" aria-expanded={ver} onClick={() => setVer(!ver)}>Qué se dijo</button>}</div>
      {ver && <div className="eq-citas">{p.dicho.map((d) => <p key={d.i}><Quien d={d} /> <span className="small muted eq-num">{reloj(d.seg)}</span><br />{d.texto}</p>)}</div>}
      {children}
    </>
  );
}

type Decidir = (p: Propuesta, hacer: 'agregar' | 'descartar' | 'deshacer', con?: Record<string, unknown>) => Promise<void>;
const Decidida = ({ p, texto, decidir }: { p: Propuesta; texto: string; decidir: Decidir }) => {
  const { pila } = usePersonas(), si = p.estado === 'agregada';
  return <div className="eq-it"><Icon name={si ? 'check' : 'x'} size={16} /><span className={`grow${si ? '' : ' muted'}`}>{p.titulo || 'Una propuesta que se descartó'}<div className="small muted">{texto}{p.user_id ? `, ${pila(p.user_id)}` : ''}</div></span><button type="button" className="eq-lk small" onClick={() => decidir(p, 'deshacer')}>Deshacer</button></div>;
};
function Definir({ t, p, decidir, va }: { t: Eos; p: Propuesta; decidir: Decidir; va: boolean }) {
  const { yo } = usePersonas(), [tipo, setTipo] = useState<Tipo>(p.tipo as Tipo), [titulo, setTitulo] = useState(p.titulo), [a, setA] = useState<number | null>(p.datos.a_id ?? p.datos.duenio_id ?? null), [b, setB] = useState<number | null>(p.datos.b_id ?? null), [vence, setVence] = useState(p.datos.vence ?? null);
  const falta = !titulo.trim() || (tipo === 'todo' && !a) || (tipo === 'uno' && (!a || !b || a === b));
  return (
    <div className="eq-bl">
      <Dicen p={p}>
        <div className="eq-propone"><Select className="input" value={tipo} aria-label="Qué es" onChange={(e) => setTipo(e.target.value as Tipo)}>{TIPOS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</Select><input className="input grow" value={titulo} maxLength={200} aria-label="Qué dice" onChange={(e) => setTitulo(e.target.value)} /></div>
        <div className="eq-propone">
          {(tipo === 'todo' || tipo === 'uno') && <ElegirPersona ids={t.miembros} value={a} onChange={setA} label={tipo === 'todo' ? 'Responsable' : 'Quién'} vacio={a ? undefined : '¿Quién?'} />}
          {tipo === 'uno' && <><span className="muted">con</span><ElegirPersona ids={t.miembros} value={b} onChange={setB} label="Con quién" vacio={b ? undefined : '¿Con quién?'} /></>}
          {tipo === 'todo' && <SelectorFecha className="btn ghost sm" label="Cuándo vence" title="Vence" valor={vence ?? sumarDias(t.hoy, DIAS_TODO)} onElegir={(v) => v && setVence(v)}>Vence {diaMes(vence ?? sumarDias(t.hoy, DIAS_TODO))}</SelectorFecha>}
          <span className="grow" /><button type="button" className="btn sm" disabled={va} onClick={() => decidir(p, 'descartar')}>Descartar</button>
          <button type="button" className="btn primary sm" disabled={va || falta} title={falta ? 'Falta elegir quién' : undefined} onClick={() => decidir(p, 'agregar', { tipo, titulo: titulo.trim(), ...(tipo === 'todo' ? { duenio_id: a ?? yo, vence } : tipo === 'uno' ? { a_id: a, b_id: b } : {}) })}>Agregar</button>
        </div>
      </Dicen>
    </div>
  );
}
function Corregir({ t, p, decidir, va }: { t: Eos; p: Propuesta; decidir: Decidir; va: boolean }) {
  const { nombre } = usePersonas(), d = p.datos, unidad = t.numeros.find((n) => n.id === d.id)?.unidad ?? 'n';
  const dice = (v: unknown) => (d.campo === 'vence' ? (v ? diaMes(String(v)) : 'sin fecha') : d.campo === 'duenio_id' ? nombre(v as number | null) : d.campo === 'valor' ? (v == null ? 'sin cargar' : verValor(Number(v), unidad)) : '');
  const texto = d.campo === 'solucion';
  return (
    <div className="eq-bl">
      <p className="eq-fuerte eq-con"><Icon name={d.cosa === 'numero' ? ICONO.tablero : ICONO_TIPO[d.cosa ?? 'todo']} size={15} />{p.titulo}</p>
      <Dicen p={p}>
        {texto && <p className="small"><span className="muted">Solución que propone:</span> {String(d.valor ?? '')}</p>}
        <div className="eq-propone"><button type="button" className="btn primary sm" disabled={va} onClick={() => decidir(p, 'agregar')}>{texto ? 'Cambiar la solución' : `Cambiar a ${dice(d.valor)}`}</button><button type="button" className="btn sm" disabled={va} onClick={() => decidir(p, 'descartar')}>{texto ? 'Dejar la que está' : `Dejar ${dice(d.antes)}`}</button></div>
      </Dicen>
    </div>
  );
}

// `hacerlo`: esta pantalla va pidiendo los pasos que faltan (la de quien conduce, en el cierre). Si se cierra, los sigue el Hub solo.
export function Repaso({ t, r, hacerlo = false }: { t: Eos; r: Pick<Reunion, 'id' | 'grabacion'>; hacerlo?: boolean }) {
  const toast = useToast(), x = r.grabacion, { pendientes } = useGrabador(), [va, setVa] = useState(0), sigue = useRef(true);
  const { data, error, reload } = useAsync(() => (x?.mia ? http<DatosRepaso>('GET', `/eos/reuniones/${r.id}/repaso`) : Promise.resolve(null)), [r.id, x?.estado, x?.mia, t.equipo.version], `eos-repaso-${r.id}`);
  const haciendo = x?.estado === 'procesando' || x?.estado === 'grabando' || x?.estado === 'pausada';
  useEffect(() => {
    if (!hacerlo || x?.estado !== 'procesando' || !x.mia || pendientes) return;
    sigue.current = true;
    void (async () => {
      while (sigue.current) {
        const a = await pedir<{ estado: string; espera?: boolean }>('POST', `/eos/reuniones/${r.id}/repaso`, {}).catch(() => ({ estado: 'procesando', espera: true }));
        if (a.estado !== 'procesando') return;
        if (a.espera) await new Promise((z) => setTimeout(z, 5000));
      }
    })();
    return () => { sigue.current = false; };
  }, [hacerlo, x?.estado, x?.mia, r.id, !pendientes]);   // eslint-disable-line react-hooks/exhaustive-deps
  const decidir: Decidir = async (p, hacer, con = {}) => {
    setVa(p.id);
    await t.hacer('POST', `/eos/propuestas/${p.id}`, { hacer, ...con });
    setVa(0); reload();
  };
  const caja = (n: ReactNode) => <Panel icono={ICONO.repaso} titulo="Repaso de Claude">{n}</Panel>;
  if (!x) return caja(<Vacio>Esta reunión no se grabó, así que Claude no tiene qué repasar.</Vacio>);
  if (!x.mia) return caja(<Vacio>El repaso lo ven solo quienes estuvieron en la reunión.</Vacio>);
  if (haciendo) return caja(<div className="eq-it"><Cargando /><div className="grow">{pendientes ? 'Terminando de mandar la grabación…' : 'Claude está repasando lo que hablaron…'}<div className="small muted">{x.detalle ?? 'Tarda un par de minutos. Mientras tanto pueden poner la nota.'}</div></div></div>);
  if (x.estado === 'vacia') return caja(<Vacio>{x.borrado_at ? 'La grabación ya se borró.' : 'En la grabación casi no se escuchó nada, así que no hay repaso.'}</Vacio>);
  if (x.estado === 'error') return caja(<div className="eq-it eq-envuelve"><Icon name="alert" size={18} /><span className="grow">{x.detalle ?? 'No se pudo hacer el repaso.'}</span><button type="button" className="btn" onClick={() => pedir('POST', `/eos/reuniones/${r.id}/repaso`, { otra: true }).catch((e: Error) => toast(e.message, true)).finally(reload)}>Probar de nuevo</button></div>);
  if (!data) return error ? <AvisoError mensaje={error} reintentar={reload} /> : <Cargando />;
  const def = data.propuestas.filter((p) => p.tipo !== 'corregir'), cor = data.propuestas.filter((p) => p.tipo === 'corregir'), faltan = def.filter((p) => p.estado === 'pendiente').length;
  const dejo = (p: Propuesta) => (p.estado === 'descartada' ? 'Descartado' : p.tipo === 'corregir' ? 'Corregido' : `Agregado como ${COMO[p.tipo]}`);
  return (
    <div className="eq-dos">
      <Panel icono={ICONO.repaso} titulo="Se habló y no quedó definido" nota={faltan ? `${faltan} para decidir` : ''}>
        {def.map((p) => (p.estado === 'pendiente' ? <Definir key={p.id} t={t} p={p} decidir={decidir} va={va === p.id} /> : <Decidida key={p.id} p={p} texto={dejo(p)} decidir={decidir} />))}
        {!def.length && <Vacio>Todo lo que hablaron quedó anotado.</Vacio>}
      </Panel>
      <div className="eq-pila">
        {!!cor.length && <Panel icono={ICONO.riesgo} titulo="No coincide con lo que cargaron">{cor.map((p) => (p.estado === 'pendiente' ? <Corregir key={p.id} t={t} p={p} decidir={decidir} va={va === p.id} /> : <Decidida key={p.id} p={p} texto={p.estado === 'descartada' ? 'Quedó como estaba' : dejo(p)} decidir={decidir} />))}</Panel>}
        {!!data.quedo.length && <Panel icono="check" titulo="Quedó como se habló">{data.quedo.map((q) => <div className="eq-it" key={q}><Icon name="check" size={16} /><span className="grow">{q}</span></div>)}</Panel>}
        <p className="small muted">Claude solo propone. Lo que se habló con la grabación en pausa no aparece.</p>
      </div>
    </div>
  );
}

// Todo lo que se habló, por minuto. Se borra a los 90 días.
export function LoHablado({ t, r, cerrar }: { t: Eos; r: Pick<Reunion, 'id' | 'fecha'>; cerrar: () => void }) {
  const { data, error, reload } = useAsync(() => http<{ se_borra: string; lineas: Dicho[] }>('GET', `/eos/reuniones/${r.id}/texto`), [r.id]), [busca, setBusca] = useState('');
  const limpio = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(), ve = (data?.lineas ?? []).filter((l) => limpio(l.texto).includes(limpio(busca.trim())));
  const borrar = async () => { if (window.confirm('¿Borrar la grabación de esta reunión? Se borran lo que se habló y las propuestas sin decidir. Lo que agregaron queda. No se puede deshacer.') && await t.hacer('DELETE', `/eos/reuniones/${r.id}/grabacion`, undefined, 'Grabación borrada.')) cerrar(); };
  return (
    <Panel icono={ICONO.grabar} titulo={`Lo que se habló el ${diaMes(r.fecha)}`} nota={data ? `lo ven solo quienes estuvieron, se borra el ${diaMes(data.se_borra)}` : ''} acciones={<div className="row">{!!data?.lineas.length && <input className="input" type="search" placeholder="Buscar" aria-label="Buscar en lo que se habló" value={busca} onChange={(e) => setBusca(e.target.value)} />}{t.conduce && <button type="button" className="btn ghost danger sm" onClick={borrar}>Borrar</button>}<button type="button" className="btn ghost sm" onClick={cerrar}>Cerrar</button></div>}>
      {!data ? (error ? <AvisoError mensaje={error} reintentar={reload} /> : <Cargando />) : <div className="eq-texto">{ve.map((l) => <div key={l.i}><span className="small muted eq-num">{reloj(l.seg)}</span><Quien d={l} /><span>{l.texto}</span></div>)}{!ve.length && <p className="muted">{busca ? 'Nadie dijo eso.' : 'No hay nada para mostrar.'}</p>}</div>}
    </Panel>
  );
}
