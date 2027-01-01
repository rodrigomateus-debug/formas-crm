import { useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BotonIcono } from '../botones';
import { Icon } from '../lib';
import type { Eos, Vision as Textos } from './datos';
import { ICONO } from './iconos';
import { Estado, Foto, Panel, Seg, Vacio } from './partes';

// La Visión (docs/EOS.md), en una sola página: hacia dónde va el equipo, a la izquierda; qué se hace este año, a la derecha. Las
// metas del año muestran las rocas que responden a cada una, y los asuntos de largo plazo son los del trimestre. La escribe
// cualquiera que participe.

const LISTAS = ['valores', 'foto_3'] as const;
const CAMPOS = [
  ['valores', 'Valores', ICONO.valores, 'Uno por renglón, de 3 a 7', 4, 1000], ['foco', 'Foco', ICONO.meta, 'Para qué existe y en qué es bueno', 2, 400], ['meta_10', 'Meta a 10 años', ICONO.cierre, 'Una sola, grande', 2, 400],
  ['marketing', 'Estrategia de marketing', ICONO.cascada, 'A quién le vende y por qué lo eligen', 3, 1200], ['foto_3', 'Foto a 3 años', ICONO.detras, 'Cómo se ve, uno por renglón', 4, 3200],
] as const;
type Campo = (typeof CAMPOS)[number][0];
const texto = (v: Textos | null, k: Campo) => { const x = v?.[k]; return Array.isArray(x) ? x.join('\n') : x ?? ''; };

export function Vision({ t }: { t: Eos }) {
  const v = t.fijo.vision, escrita = CAMPOS.some(([k]) => texto(v, k)), [edita, setEdita] = useState(!escrita);
  return (
    <div className="eq-dos">
      <Panel icono={ICONO.vision} titulo="Visión" acciones={!edita && <button type="button" className="btn sm" onClick={() => setEdita(true)}><Icon name="edit" size={14} />Editar</button>}>
        {edita ? <Formulario t={t} cerrar={escrita ? () => setEdita(false) : undefined} listo={() => setEdita(false)} /> : CAMPOS.map(([k, n, icono]) => texto(v, k) && (
          <div className="eq-bl" key={k}><h3><Icon name={icono} size={15} />{n}</h3>{(LISTAS as readonly string[]).includes(k) ? <ul className="eq-lista">{(v![k] as string[]).map((x) => <li key={x}>{x}</li>)}</ul> : <div className={k === 'meta_10' || k === 'foco' ? 'eq-grandes' : ''}>{texto(v, k)}</div>}</div>))}
      </Panel>
      <div className="eq-pila"><Plan t={t} /><LargoPlazo t={t} /></div>
    </div>
  );
}

function Formulario({ t, cerrar, listo }: { t: Eos; cerrar?: () => void; listo: () => void }) {
  const [f, setF] = useState(() => Object.fromEntries(CAMPOS.map(([k]) => [k, texto(t.fijo.vision, k)])) as Record<Campo, string>), [va, setVa] = useState(false);
  // Solo lo que cambió: si dos la editan a la vez, no se pisan los demás textos.
  const cambios = Object.fromEntries(CAMPOS.filter(([k]) => f[k].trim() !== texto(t.fijo.vision, k)).map(([k]) => [k, f[k].trim()]));
  const guardar = async (e: FormEvent) => { e.preventDefault(); setVa(true); const ok = await t.hacer('PUT', `/eos/equipos/${t.equipo.id}/vision`, cambios, 'Visión guardada.'); setVa(false); if (ok) listo(); };
  return (
    <form className="panel-body eq-form" onSubmit={guardar}>
      {CAMPOS.map(([k, n, , ayuda, renglones, largo]) => <label className="field" key={k}>{n}<textarea className="input" rows={renglones} maxLength={largo} value={f[k]} placeholder={ayuda} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>)}
      <div className="row eq-fin">{cerrar && <button type="button" className="btn" onClick={cerrar}>Cancelar</button>}<button className="btn primary" disabled={va || !Object.keys(cambios).length}>Guardar</button></div>
    </form>
  );
}

function Plan({ t }: { t: Eos }) {
  const este = Number(t.hoy.slice(0, 4)), anios = [...new Set([este, ...t.fijo.metas.map((m) => m.anio)])].sort(), [anio, setAnio] = useState(este), [edita, setEdita] = useState<number | null>(null);
  const metas = t.fijo.metas.filter((m) => m.anio === anio), borrar = (m: { id: number; titulo: string }) => { if (window.confirm(`¿Borrar la meta «${m.titulo}»? Las rocas que le responden quedan sin meta.`)) void t.hacer('DELETE', `/eos/metas/${m.id}`, undefined, 'Meta borrada.'); };
  return (
    <Panel icono={ICONO.meta} titulo={`Plan de ${anio}`} ayuda="Cada meta muestra las rocas que la empujan" acciones={anios.length > 1 ? <Seg ops={anios.map((a) => [String(a), String(a)] as const)} value={String(anio)} onChange={(a) => setAnio(Number(a))} label="Año" /> : undefined}>
      {metas.map((m) => (edita === m.id ? <Meta key={m.id} inicial={m.titulo} cancelar={() => setEdita(null)} guardar={(titulo) => t.hacer('PATCH', `/eos/metas/${m.id}`, { titulo }).then((ok) => { if (ok) setEdita(null); return ok; })} /> : (
        <div className="eq-bl" key={m.id}><div className="row"><b className="grow eq-fuerte">{m.titulo}</b><BotonIcono icono="edit" titulo={`Cambiar «${m.titulo}»`} chico onClick={() => setEdita(m.id)} /><BotonIcono icono="trash" titulo={`Borrar «${m.titulo}»`} chico onClick={() => borrar(m)} /></div><RocasDe t={t} id={m.id} /></div>)))}
      {!metas.length && <Vacio>De 3 a 7 metas para el año.</Vacio>}
      <Meta key={`n${anio}-${metas.length}`} guardar={(titulo) => t.hacer('POST', `/eos/equipos/${t.equipo.id}/metas`, { titulo, anio })} />
    </Panel>
  );
}
function RocasDe({ t, id }: { t: Eos; id: number }) {
  const rocas = t.rocas.filter((r) => r.meta_id === id);
  if (!rocas.length) return <span className="small muted">Sin rocas este trimestre</span>;
  return <>{rocas.map((r) => <div className="row eq-hito" key={r.id}><Icon name={ICONO.rocas} size={14} /><Link className="eq-lk grow" to={`/eos?e=${t.equipo.id}&t=rocas&n=${r.id}`}>{r.titulo}</Link><Estado va={r.va} /></div>)}</>;
}
function Meta({ inicial = '', guardar, cancelar }: { inicial?: string; guardar: (titulo: string) => Promise<unknown>; cancelar?: () => void }) {
  const [v, setV] = useState(inicial), [va, setVa] = useState(false);
  const mandar = async (e: FormEvent) => { e.preventDefault(); if (!v.trim() || va) return; setVa(true); await guardar(v.trim()); setVa(false); };
  return <form className="eq-anota" onSubmit={mandar}><input className="input" value={v} maxLength={160} autoFocus={!!inicial} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') cancelar?.(); }} placeholder="Sumar una meta del año" aria-label={inicial ? 'Meta' : 'Meta nueva'} /><BotonIcono icono={inicial ? 'check' : 'plus'} titulo={inicial ? 'Guardar' : 'Agregar'} type="submit" className="eq-mas" disabled={va || !v.trim()} /></form>;
}

function LargoPlazo({ t }: { t: Eos }): ReactNode {
  const largos = t.asuntos.filter((a) => a.plazo === 'trimestre' && !a.resuelto_at);
  return (
    <Panel icono={ICONO.asuntos} titulo="Asuntos de largo plazo" ayuda="Se tratan en la reunión trimestral" acciones={<Link className="btn sm" to={`/eos?e=${t.equipo.id}&t=asuntos`}>Abrir Asuntos</Link>}>
      {largos.map((a) => <div className="eq-it" key={a.id}><span className="grow">{a.titulo}</span><Foto id={a.de_id} /></div>)}
      {!largos.length && <Vacio>Ninguno. Son los asuntos del trimestre.</Vacio>}
    </Panel>
  );
}
