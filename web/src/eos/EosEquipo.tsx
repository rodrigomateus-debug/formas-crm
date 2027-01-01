import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Beta } from '../beta';
import { filaClic } from '../botones';
import { AvisoError, Cargando, http, Icon, useAsync, useMeta } from '../lib';
import { ThCol, totalTexto, useOrden } from '../tablas';
import { BarraPie } from '../vistas';
import { DIAS, enMeta, horaAr, NOMBRE_ASISTE, seEspera, verNota } from '../../../src/eosReglas';
import { FormEquipo, NumerosConfig } from './Configurar';
import { diaMes, useEquipo, usePersonas, type Eos, type EquipoCorto, type Reunion } from './datos';
import { PanelNota } from './Nota';
import { DetalleNumero } from './Detras';
import { Chips, type Vinculo } from './vinculos';
import { Asuntos, Foto, Noticias, Panel, Reconocimientos, Rocas, Tablero, Titulares, Todos, Uno } from './partes';
import { Personas } from './Personas';
import { Procesos, WAY } from './Procesos';
import { Responsables } from './Responsables';
import { Arranque, Sala } from './Reunion';
import { LogoEos } from './Logo';
import { ICONO, Ico } from './iconos';
import { PanelRoles, RolesArriba, RolesFila } from './Roles';
import { LoHablado, Repaso } from './Repaso';
import { Trimestre } from './Trimestre';
import { Vision } from './Vision';
import { MenuMas } from '../MenuMas';

// EOS (docs/EOS.md): lo de cada equipo y su reunión semanal. Lo ve solo quien participa; quien está en varios cambia arriba.
// Todo queda en la dirección (?e=equipo&t=pestaña), así se comparte y vuelve igual al recargar.

const TABS = [['tablero', 'Tablero'], ['rocas', 'Rocas'], ['asuntos', 'Asuntos'], ['todos', 'To-dos'], ['titulares', 'Titulares'], ['responsables', 'Responsables'], ['personas', 'Personas'], ['vision', 'Visión'], ['procesos', WAY], ['trimestre', 'Trimestre'], ['reuniones', 'Reuniones'], ['configurar', 'Configurar']] as const;
type Tab = (typeof TABS)[number][0] | 'reunion';
// Lo que cambia poco no se muestra mientras está vacío: se empieza con el «+» del final.
const vacia = (t: Eos, k: string) => (k === 'responsables' || k === 'personas' ? !t.fijo.funciones.length : k === 'vision' ? !t.fijo.metas.length && !Object.values(t.fijo.vision ?? {}).some((x) => x?.length) : k === 'trimestre' ? !t.rocas.length : k === 'procesos' && !t.fijo.procesos.length);

export default function EosEquipoPage() {
  const { meta } = useMeta(), [q, setQ] = useSearchParams();
  const { data: lista, error, reload } = useAsync(() => http<{ equipos: EquipoCorto[] }>('GET', '/eos'), [], 'eos-lista');
  const id = Number(q.get('e')) || lista?.equipos[0]?.id || null, tab = (q.get('t') ?? 'tablero') as Tab;
  const { t, error: falla, reload: otra } = useEquipo(id);
  const ir = (x: Record<string, string | null>) => setQ((a) => { const n = new URLSearchParams(a); for (const [k, v] of Object.entries(x)) if (v == null) n.delete(k); else n.set(k, v); return n; });
  if (!lista) return <div className="content">{error ? <AvisoError mensaje={error} reintentar={reload} /> : <Cargando />}</div>;
  if (!lista.equipos.length) return <div className="content"><div className="panel"><div className="empty">Todavía no participás de ninguna reunión de EOS.{meta.eos?.configura && <Link className="btn" to="/settings?tab=eos">Armar equipos</Link>}</div></div></div>;
  if (!t || t.equipo.id !== id) return <div className="content">{falla ? <><AvisoError mensaje={falla} reintentar={otra} /><button type="button" className="btn" onClick={() => ir({ e: null, t: null })}>Ir a mi equipo</button></> : <Cargando />}</div>;
  if (tab === 'reunion') return t.reunion ? <div className="content flush eq-lleno"><Sala key={t.reunion.id} t={t} r={t.reunion} terminada={() => ir({ t: 'reuniones' })} /></div> : <div className="content"><Arranque key={id} t={t} volver={() => ir({ t: null })} /></div>;
  const tabs = TABS.filter(([k]) => (k !== 'configurar' || t.manda) && (k === tab || !vacia(t, k))), faltan = TABS.filter(([k]) => k !== 'personas' && k !== 'trimestre' && !tabs.some(([x]) => x === k) && vacia(t, k)), ve = tabs.some(([k]) => k === tab) ? tab : 'tablero';
  return (
    <div className="content">
      <div className="page-head eq-cabeza"><h1><LogoEos v={meta.eos?.logo ?? null} /><Beta de="eos" /></h1>
        {lista.equipos.length > 1 ? <div className="seg eq-equipos" role="group" aria-label="Reunión">{lista.equipos.map((e) => <button key={e.id} type="button" className={e.id === id ? 'on' : ''} aria-pressed={e.id === id} onClick={() => ir({ e: String(e.id), n: null })}>{e.nombre}</button>)}</div> : <h2>{t.equipo.nombre}</h2>}
        <span className="muted small eq-con"><Ico name={ICONO.reuniones} dice="La reunión es los" />{DIAS[t.equipo.dia]} {t.equipo.hora}</span><RolesArriba t={t} abrir={() => ir({ t: 'reuniones', n: null })} /><span className="grow" />
        <button type="button" className="btn primary" onClick={() => ir({ t: 'reunion' })}><Icon name={ICONO.empezar} size={16} />{t.reunion ? 'Entrar a la reunión' : 'Empezar la reunión'}</button></div>
      <div className="tabs eq-tabs" role="tablist">{tabs.map(([k, n]) => <button key={k} type="button" role="tab" aria-selected={ve === k} {...(k === 'configurar' ? { title: n, 'aria-label': n } : {})} className={`tab${ve === k ? ' on' : ''}`} onClick={() => ir({ t: k === 'tablero' ? null : k, n: null })}><Icon name={ICONO[k]} size={16} />{k !== 'configurar' && n}</button>)}
        {!!faltan.length && <MenuMas items={faltan.map(([k, n]) => ({ label: n, icon: ICONO[k], onClick: () => ir({ t: k, n: null }) }))} boton={{ className: 'tab add', title: 'Sumar una parte', contenido: <Icon name="plus" size={16} /> }} label="Sumar una parte" ancho={220} />}</div>
      <Pestana key={id} t={t} tab={ve} n={Number(q.get('n')) || null} abrir={(n) => ir({ n: n ? String(n) : null })} recargar={otra} />
    </div>
  );
}

function Pestana({ t, tab, n, abrir, recargar }: { t: Eos; tab: Tab; n: number | null; abrir: (n: number | null) => void; recargar: () => void }) {
  const num = t.numeros.find((x) => x.id === n), fuera = t.numeros.filter((x) => enMeta(x.valores[0], x.meta, x.regla) === false).length, faltan = t.numeros.filter((x) => x.valores[0] == null).length;
  const rocas = t.rocas.filter((r) => r.estado === 'abierta'), hechos = t.todos.filter((x) => x.hecho_at).length, pend = t.asuntos.filter((a) => !a.resuelto_at);
  const { funciones, flechas, procesos, metas } = t.fijo, solas = funciones.filter((f) => f.se_fue || (!f.user_id && !f.persona)).length, escribir = procesos.filter((p) => !p.pasos.length).length;
  const pie: Partial<Record<Tab, string>> = {
    tablero: `${totalTexto(t.numeros.length, t.numeros.length, 'número', 'números')}${fuera ? `, ${fuera} fuera de meta` : ''}${faltan ? `, ${faltan} sin cargar` : ''}`,
    rocas: `${totalTexto(rocas.length, rocas.length, 'roca abierta', 'rocas abiertas')}, ${rocas.filter((r) => r.va === 'camino').length} en camino`,
    asuntos: `${totalTexto(pend.length, pend.length, 'asunto', 'asuntos')}, ${pend.filter((a) => a.plazo === 'trimestre').length} del trimestre, ${t.uno.length} uno a uno`,
    todos: `${totalTexto(t.todos.length, t.todos.length, 'to-do', 'to-dos')}, ${t.todos.length - hechos} por hacer`,
    responsables: `${totalTexto(funciones.length, funciones.length, 'función', 'funciones')}${solas ? `, ${solas} sin cubrir` : ''}${flechas.length ? `, ${totalTexto(flechas.length, flechas.length, 'flecha', 'flechas')}` : ''}`,
    vision: totalTexto(metas.length, metas.length, 'meta', 'metas'),
    procesos: `${totalTexto(procesos.length, procesos.length, 'proceso', 'procesos')}${escribir ? `, ${escribir} sin escribir` : ''}`,
  };
  return (
    <>
      {tab === 'tablero' && (num ? <DetalleNumero t={t} n={num} volver={() => abrir(null)} /> : <Tablero t={t} abrir={abrir} />)}
      {tab === 'rocas' && <Rocas t={t} inicial={n} />}
      {tab === 'asuntos' && <div className="eq-dos"><Asuntos t={t} /><Uno t={t} /></div>}
      {tab === 'todos' && <Todos t={t} />}
      {tab === 'titulares' && <div className="eq-dos"><Titulares t={t} /><div className="eq-pila"><Noticias t={t} /><Reconocimientos t={t} /></div></div>}
      {tab === 'responsables' && <Responsables t={t} inicial={n} />}
      {tab === 'personas' && <Personas t={t} recargar={recargar} />}
      {tab === 'vision' && <Vision t={t} />}
      {tab === 'procesos' && <Procesos t={t} inicial={n} />}
      {tab === 'trimestre' && <Trimestre t={t} recargar={recargar} />}
      {tab === 'reuniones' && <Reuniones t={t} recargar={recargar} />}
      {tab === 'configurar' && t.manda && <Configurar t={t} recargar={recargar} />}
      {pie[tab] && <BarraPie total={pie[tab]} onRecargar={recargar} />}
    </>
  );
}

function Configurar({ t, recargar }: { t: Eos; recargar: () => void }) {
  const [ver, setVer] = useState<'numeros' | 'equipo'>('numeros');
  return (
    <>
      <div className="seg eq-titulo" role="group" aria-label="Qué configurar">{([['numeros', 'Números', ICONO.tablero], ['equipo', 'Equipo y reunión', ICONO.equipo]] as const).map(([k, n, i]) => <button key={k} type="button" className={ver === k ? 'on' : ''} aria-pressed={ver === k} onClick={() => setVer(k)}><Icon name={i} size={14} />{n}</button>)}</div>
      {ver === 'numeros' ? <NumerosConfig t={t} /> : <Panel icono={ICONO.equipo} titulo="Equipo y reunión" nota="al líder lo cambia quien dirige la empresa"><FormEquipo e={{ ...t.equipo, miembros: t.miembros }} equipos={[]} jefe={false} guardado={recargar} /></Panel>}
    </>
  );
}

// ---------- Las reuniones que ya pasaron ----------

type Pasada = Pick<Reunion, 'id' | 'fecha' | 'prevista' | 'inicio' | 'terminada_at' | 'atraso' | 'asistencia' | 'roles' | 'resumen' | 'cascada' | 'notas' | 'nota_clave' | 'notas_at' | 'grabacion'> & { resueltos: Array<{ id: number; titulo: string; solucion: string | null; vinculos?: Vinculo[] }> };
function resumenRepaso(g: NonNullable<Reunion['grabacion']>) {
  if (!g.mia) return 'Lo ven solo quienes estuvieron.';
  if (g.estado === 'error') return g.detalle ?? 'No se pudo hacer.';
  if (g.estado !== 'lista') return g.borrado_at ? 'La grabación ya se borró.' : g.estado === 'vacia' ? 'Casi no se escuchó nada.' : 'Se está haciendo.';
  const { agregadas: a, descartadas: d, pendientes: p } = g.n ?? { agregadas: 0, descartadas: 0, pendientes: 0 };
  return [a && `${a} ${a === 1 ? 'agregada o corregida' : 'agregadas o corregidas'}`, d && `${d} ${d === 1 ? 'descartada' : 'descartadas'}`, p && `${p} sin decidir`].filter(Boolean).join(', ') || 'Todo quedó anotado.';
}
function Reuniones({ t, recargar }: { t: Eos; recargar: () => void }) {
  const { nombre } = usePersonas(), [sel, setSel] = useState<number | null>(null), [ver, setVer] = useState<'repaso' | 'texto' | null>(null);
  const { data, error, reload } = useAsync(() => http<{ reuniones: Pasada[] }>('GET', `/eos/equipos/${t.equipo.id}/reuniones`), [t.equipo.id]);
  useEffect(() => { if (data) reload(); }, [t.equipo.version]);   // eslint-disable-line react-hooks/exhaustive-deps
  const vinieron = (x: Pasada) => Object.values(x.asistencia).filter((e) => e !== 'ausente').length, pct = (x: Pasada) => (x.resumen?.todos[1] ? Math.round((100 * x.resumen.todos[0]) / x.resumen.todos[1]) : null), lista = data?.reuniones ?? [];
  const { filas, orden, setOrden } = useOrden(lista, { fecha: (x) => x.inicio, atraso: (x) => x.atraso, gente: vinieron, todos: pct, resueltos: (x) => x.resumen?.resueltos, nota: (x) => x.notas.promedio }, { col: 'fecha', dir: 'desc' });
  if (!data) return error ? <AvisoError mensaje={error} reintentar={reload} /> : <Cargando />;
  const r = lista.find((x) => x.id === sel) ?? lista[0], faltan = r ? r.notas.esperan.length - r.notas.cargaron.length : 0;
  const roles = <PanelRoles t={t} titulo={t.reunion ? 'Roles de hoy' : 'Roles de la próxima reunión'} nota={t.reunion ? undefined : `${DIAS[t.equipo.dia]} ${t.equipo.hora}`} />;
  if (!r) return <div className="eq-pila">{roles}<div className="panel"><div className="empty">Todavía no hubo reuniones. Cuando termine la primera, acá queda el resumen.</div></div></div>;
  return (
    <div className="eq-pila">
      {roles}
      <div className="eq-dos">
        <Panel icono={ICONO.reuniones} titulo={`Reunión del ${diaMes(r.fecha)}`} nota={`${horaAr(Date.parse(r.inicio))} a ${horaAr(Date.parse(r.terminada_at!))}`} acciones={r.notas.promedio != null ? <span className="tag ok sin-punto"><Icon name={ICONO.nota} size={13} />Nota {verNota(r.notas.promedio)}</span> : <span className="tag warn">{faltan === 1 ? 'Falta 1 nota' : `Faltan ${faltan} notas`}</span>}>
          <div className="eq-it"><Icon name={ICONO.hora} size={16} /><span className="grow">Hora de inicio{r.prevista && <div className="small muted">estaba para las {horaAr(Date.parse(r.prevista))}</div>}</span><span className={`tag ${r.atraso ? 'warn' : 'ok'}`}>{r.atraso ? `${r.atraso} min tarde` : 'En hora'}</span></div>
          <div className="eq-it eq-envuelve"><Icon name={ICONO.equipo} size={16} /><span className="grow">Asistencia</span>{Object.entries(r.asistencia).map(([id, e]) => <span key={id} className={seEspera(e) ? '' : 'eq-falta'} title={`${nombre(Number(id))}: ${NOMBRE_ASISTE[e]}`}><Foto id={Number(id)} /></span>)}</div>
          {!!Object.keys(r.roles).length && <div className="eq-it eq-envuelve"><Icon name={ICONO.roles} size={16} /><span className="grow">Roles</span><RolesFila roles={r.roles} /></div>}
          <div className="eq-it"><Icon name={ICONO.tablero} size={16} /><span className="grow">Números en meta</span>{r.resumen?.numeros.join(' de ')}</div>
          {!!r.resumen?.todos[1] && <div className="eq-it"><Icon name={ICONO.todos} size={16} /><span className="grow">To-dos hechos</span>{r.resumen.todos.join(' de ')}</div>}
          <div className="eq-bl"><h3><Icon name={ICONO.asuntos} size={16} />Asuntos resueltos</h3>{r.resueltos.map((a) => <div className="eq-resuelto" key={a.id}>{a.titulo}{a.solucion && <div className="small muted">{a.solucion}</div>}<Chips vs={a.vinculos} texto={a.titulo} /></div>)}{!r.resueltos.length && <span className="muted">Ninguno.</span>}</div>
          {r.cascada && <div className="eq-bl"><h3><Icon name={ICONO.cascada} size={16} />Para contarle al resto</h3>{r.cascada}</div>}
          {r.grabacion && <div className="eq-it eq-envuelve"><Icon name={ICONO.repaso} size={16} /><span className="grow">Repaso de Claude<div className="small muted">{resumenRepaso(r.grabacion)}</div></span>{r.grabacion.mia && <button type="button" className="btn sm" aria-pressed={ver === 'repaso'} onClick={() => setVer(ver === 'repaso' ? null : 'repaso')}>Ver el repaso</button>}{r.grabacion.mia && r.grabacion.hay_texto && <button type="button" className="btn sm" aria-pressed={ver === 'texto'} onClick={() => setVer(ver === 'texto' ? null : 'texto')}>Ver lo que se habló</button>}</div>}
        </Panel>
        <Panel icono="history" titulo="Todas las reuniones" ayuda="Tocá una para verla">
          <div className="table-wrap eq-lisa"><table className="grid"><thead><tr><ThCol col="fecha" orden={orden} onOrden={setOrden}>Reunión</ThCol><ThCol col="atraso" orden={orden} onOrden={setOrden} num>Atraso</ThCol><ThCol col="gente" orden={orden} onOrden={setOrden} num>Vinieron</ThCol><ThCol col="todos" orden={orden} onOrden={setOrden} num>To-dos</ThCol><ThCol col="resueltos" orden={orden} onOrden={setOrden} num>Asuntos</ThCol><ThCol col="nota" orden={orden} onOrden={setOrden} num>Nota</ThCol></tr></thead>
            <tbody>{filas.map((x) => <tr key={x.id} className={x.id === r.id ? 'sel' : ''} aria-current={x.id === r.id || undefined} {...filaClic(() => { setSel(x.id); setVer(null); })}><td>{diaMes(x.fecha)}</td><td className="numcell">{x.atraso ? `${x.atraso} min` : 'En hora'}</td><td className="numcell">{vinieron(x)} de {Object.keys(x.asistencia).length}</td><td className="numcell">{pct(x) == null ? '–' : `${pct(x)} %`}</td><td className="numcell">{x.resumen?.resueltos ?? '–'}</td><td className="numcell">{x.notas.promedio == null ? '–' : verNota(x.notas.promedio)}</td></tr>)}</tbody></table></div>
        </Panel>
      </div>
      {ver === 'repaso' && r.grabacion && <Repaso key={r.id} t={t} r={r} hacerlo={t.conduce} />}
      {ver === 'texto' && r.grabacion && <LoHablado key={r.id} t={t} r={r} cerrar={() => setVer(null)} />}
      <PanelNota key={r.id} t={t} r={r} pasada />
      <BarraPie total={totalTexto(lista.length, lista.length, 'reunión', 'reuniones')} onRecargar={() => { reload(); recargar(); }} />
    </div>
  );
}
