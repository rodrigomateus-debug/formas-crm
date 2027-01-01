import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { BotonIcono } from '../botones';
import { http, Icon, useAsync } from '../lib';
import { Select } from '../Select';
import { EMPRESA } from '../../../src/empresa';
import { enMeta } from '../../../src/eosReglas';
import { usePersonas, verMeta, verValor, type Eos, type Paso, type Proceso } from './datos';
import { ICONO } from './iconos';
import { ElegirPersona, Foto, Panel, Vacio } from './partes';

// The Formas Way (docs/EOS.md): los 6 a 10 procesos clave, uno por página y solo con los pasos que no se saltean. Cada paso puede
// llevar a la pantalla del Hub donde se hace, y el proceso a un número del tablero que dice si se sigue. Un asunto puede marcar qué
// proceso falló: si se repite, se corrige el proceso y no solo ese caso. Lo cambia su responsable o quien lidera.

export const WAY = `The ${EMPRESA.nombre} Way`;
const comoVa = (p: Proceso): [string, string] => (!p.pasos.length ? ['', 'Falta escribir'] : p.borrador ? ['warn', 'Borrador'] : ['ok', 'Escrito']);

export function Procesos({ t, inicial }: { t: Eos; inicial: number | null }) {
  const ps = t.fijo.procesos, [sel, setSel] = useState<number | null>(inicial), [form, setForm] = useState<'nuevo' | 'editar' | null>(ps.length ? null : 'nuevo');
  const p = ps.find((x) => x.id === sel) ?? ps[0];
  return (
    <div className="eq-dos">
      <Panel icono={ICONO.procesos} titulo={WAY} ayuda="Los procesos clave: cómo se hacen las cosas acá" acciones={!!ps.length && <button type="button" className="btn" onClick={() => setForm('nuevo')}><Icon name="plus" size={16} />Agregar proceso</button>}>
        {ps.map((x) => {
          const n = t.numeros.find((y) => y.id === x.numero_id), [clase, dice] = comoVa(x), mal = n && enMeta(n.valores[0], n.meta, n.regla) === false;
          return <div key={x.id} className={`eq-it${!form && x.id === p?.id ? ' elegida' : ''}`}><Foto id={x.duenio_id} /><div className="grow"><button type="button" className="eq-lk" aria-pressed={!form && x.id === p?.id} onClick={() => { setForm(null); setSel(x.id); }}>{x.nombre}</button>{(n || !!x.fallas.length) && <div className="small muted eq-datos">{n && <span className={`eq-con${mal ? ' eq-mal' : ''}`}><Icon name={ICONO.tablero} size={13} />{n.nombre}: {n.valores[0] == null ? 'sin cargar' : verValor(n.valores[0], n.unidad)}</span>}{!!x.fallas.length && <span className="eq-con"><Icon name={ICONO.asuntos} size={13} />falló {x.fallas.length === 1 ? '1 vez' : `${x.fallas.length} veces`}</span>}</div>}</div><span className={`tag ${clase}`}>{dice}</span></div>;
        })}
        {!ps.length && <Vacio>De 6 a 10 procesos, no más. Por ejemplo: vender, cotizar, producir, entregar, cobrar.</Vacio>}
      </Panel>
      {form ? <Formulario key={form === 'nuevo' ? 'nuevo' : p?.id} t={t} p={form === 'editar' ? p : undefined} cerrar={ps.length ? () => setForm(null) : undefined} listo={(id) => { setForm(null); setSel(id); }} /> : p && <Detalle key={p.id} t={t} p={p} editar={() => setForm('editar')} />}
    </div>
  );
}

function Detalle({ t, p, editar }: { t: Eos; p: Proceso; editar: () => void }) {
  const { nombre } = usePersonas(), n = t.numeros.find((x) => x.id === p.numero_id), sueltos = t.asuntos.filter((a) => !a.resuelto_at && !a.proceso_id);
  return (
    <Panel icono={ICONO.procesos} titulo={p.nombre} nota={p.duenio_id ? nombre(p.duenio_id) : <span className="eq-mal">sin responsable</span>} acciones={p.edita && <BotonIcono icono="edit" titulo="Editar el proceso" chico onClick={editar} />}>
      {p.pasos.length ? <div className="eq-bl"><h3><Icon name={ICONO.hitos} size={15} />Los pasos que no se saltean</h3><ol className="eq-lista">{p.pasos.map((x, i) => <li key={i}>{x.texto}{x.pantalla && (x.abre ? <> <Link className="eq-lk small" to={x.ruta!}>{x.pantalla}</Link></> : <span className="small muted"> {x.pantalla}</span>)}</li>)}</ol></div>
        : <Vacio>Todavía no está escrito.{p.edita ? <> <button type="button" className="eq-lk" onClick={editar}>Escribirlo</button></> : ''}</Vacio>}
      {n && <div className="eq-bl"><h3><Icon name={ICONO.tablero} size={15} />Cómo se ve si se sigue</h3><Link className="eq-lk" to={`/eos?e=${t.equipo.id}&n=${n.id}`}>{n.nombre}</Link>: <span className={enMeta(n.valores[0], n.meta, n.regla) === false ? 'eq-mal' : ''}>{n.valores[0] == null ? 'sin cargar' : verValor(n.valores[0], n.unidad)}</span>, con meta {verMeta(n)}</div>}
      <div className="eq-bl"><h3><Icon name={ICONO.asuntos} size={15} />Veces que falló este trimestre</h3>
        {p.fallas.map((f) => <div className="eq-hito" key={f.id}>{f.titulo}</div>)}{!p.fallas.length && <div className="muted">Ninguna.</div>}{p.fallas.length > 1 && <div className="small eq-aviso">Se repite: conviene corregir el proceso.</div>}
        {!!sueltos.length && <Select className="input" aria-label="Marcar un asunto como falla de este proceso" placeholder="Marcar un asunto…" value="" onChange={(e) => { const id = Number(e.target.value); if (id) void t.hacer('PATCH', `/eos/asuntos/${id}`, { proceso_id: p.id }, 'Quedó anotado en este proceso.'); }}>{sueltos.map((a) => <option key={a.id} value={a.id}>{a.titulo}</option>)}</Select>}</div>
      {p.detalle_url && <div className="eq-it"><Icon name={ICONO.vincular} size={16} /><a className="eq-lk" href={p.detalle_url} target="_blank" rel="noreferrer">Ver el detalle completo</a></div>}
    </Panel>
  );
}

function Formulario({ t, p, cerrar, listo }: { t: Eos; p?: Proceso; cerrar?: () => void; listo: (id: number) => void }) {
  const { yo } = usePersonas(), { data } = useAsync(() => http<{ pantallas: Array<{ nombre: string; ruta: string }> }>('GET', `/eos/equipos/${t.equipo.id}/fijo`), [t.equipo.id]);
  const [f, setF] = useState({ nombre: p?.nombre ?? '', duenio_id: p ? p.duenio_id : yo as number | null, numero_id: p?.numero_id ?? null, detalle_url: p?.detalle_url ?? '', borrador: p?.borrador ?? true }), [va, setVa] = useState(false);
  const [pasos, setPasos] = useState<Array<Pick<Paso, 'texto' | 'ruta' | 'pantalla'>>>(p?.pasos.length ? p.pasos : [{ texto: '', ruta: null, pantalla: null }]), pon = (x: Partial<typeof f>) => setF((a) => ({ ...a, ...x })), paso = (i: number, x: Partial<Paso>) => setPasos(pasos.map((y, j) => (j === i ? { ...y, ...x } : y)));
  const guardar = async (e: FormEvent) => {
    e.preventDefault(); setVa(true);
    const d = { ...f, detalle_url: f.detalle_url.trim() || null, pasos: pasos.filter((x) => x.texto.trim()).map(({ texto, ruta }) => ({ texto, ruta })) };
    const r = await t.hacer(p ? 'PATCH' : 'POST', p ? `/eos/procesos/${p.id}` : `/eos/equipos/${t.equipo.id}/procesos`, d, p ? 'Proceso guardado.' : 'Proceso agregado.') as { id: number } | null;
    setVa(false); if (r) listo(p?.id ?? r.id);
  };
  const borrar = () => { if (p && window.confirm(`¿Sacar «${p.nombre}» de ${WAY}?`)) void t.hacer('DELETE', `/eos/procesos/${p.id}`, undefined, 'Proceso sacado.').then((ok) => ok && cerrar?.()); };
  return (
    <Panel icono={ICONO.procesos} titulo={p ? 'Editar proceso' : 'Proceso nuevo'}>
      <form className="panel-body eq-form" onSubmit={guardar}>
        <label className="field">Proceso<input className="input" autoFocus required maxLength={60} value={f.nombre} onChange={(e) => pon({ nombre: e.target.value })} placeholder="Por ejemplo, Entregar" /></label>
        <div className="eq-campos">
          <div className="field">Responsable<ElegirPersona ids={t.miembros} value={f.duenio_id} onChange={(duenio_id) => pon({ duenio_id })} label="Responsable" vacio="Sin responsable" className="input" /></div>
          <div className="field">Cómo se ve si se sigue<Select className="input" value={f.numero_id ?? ''} onChange={(e) => pon({ numero_id: Number(e.target.value) || null })} aria-label="Número del tablero"><option value="">Sin número</option>{t.numeros.map((n) => <option key={n.id} value={n.id}>{n.nombre}</option>)}</Select></div>
        </div>
        <div className="field">Los pasos que no se saltean{pasos.map((x, i) => (
          <div className="row eq-paso" key={i}><input className="input grow" value={x.texto} maxLength={200} aria-label={`Paso ${i + 1}`} placeholder={`Paso ${i + 1}`} onChange={(e) => paso(i, { texto: e.target.value })} />
            <Select className="input eq-persona" aria-label={`Pantalla del Hub del paso ${i + 1}`} value={x.ruta ?? ''} onChange={(e) => paso(i, { ruta: e.target.value || null })}><option value="">Sin pantalla</option>{x.ruta && !data?.pantallas.some((s) => s.ruta === x.ruta) && <option value={x.ruta}>{x.pantalla ?? x.ruta}</option>}{data?.pantallas.map((s) => <option key={s.ruta} value={s.ruta}>{s.nombre}</option>)}</Select>
            <BotonIcono icono="x" titulo={`Sacar el paso ${i + 1}`} chico onClick={() => setPasos(pasos.filter((_, j) => j !== i))} /></div>))}
          {pasos.length < 12 && <button type="button" className="btn ghost sm agregar" onClick={() => setPasos([...pasos, { texto: '', ruta: null, pantalla: null }])}><Icon name="plus" size={14} />Agregar paso</button>}</div>
        <label className="field">Link al detalle, si existe<input className="input" type="url" value={f.detalle_url} onChange={(e) => pon({ detalle_url: e.target.value })} placeholder="https://" /></label>
        <div className="field">Cómo está<div className="seg" role="group" aria-label="Cómo está">{([[true, 'Borrador'], [false, 'Escrito']] as const).map(([k, n]) => <button key={n} type="button" className={f.borrador === k ? 'on' : ''} aria-pressed={f.borrador === k} onClick={() => pon({ borrador: k })}>{n}</button>)}</div></div>
        <div className="row eq-fin">{p && <button type="button" className="btn ghost danger" onClick={borrar}><Icon name="trash" size={15} />Sacar</button>}<span className="grow" />{cerrar && <button type="button" className="btn" onClick={cerrar}>Cancelar</button>}<button className="btn primary" disabled={va || !f.nombre.trim()}>Guardar</button></div>
      </form>
    </Panel>
  );
}
