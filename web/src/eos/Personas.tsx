import { useState } from 'react';
import { Link } from 'react-router-dom';
import { filaClic } from '../botones';
import { Avatar, UserAvatar } from '../components';
import { Icon } from '../lib';
import { Select } from '../Select';
import { filtrarPorTexto, ThCol, totalTexto, useOrden } from '../tablas';
import { BarraPie } from '../vistas';
import { usePersonas, type Eos, type Funcion } from './datos';
import { ICONO } from './iconos';
import { Panel, Vacio } from './partes';

// Personas (docs/EOS.md): lo mismo que Responsables, visto por persona. Sale de los usuarios del Hub y de quienes figuran en el
// diagrama sin tener cuenta. Desde acá se le da una función, se la suma a un equipo o se le pasa una roca. No dice nada de cómo
// trabaja cada uno: ni puntajes, ni sueldos, ni devoluciones.

const MUCHAS_ROCAS = 3;
interface Una { k: string; id: number | null; nombre: string; funciones: Funcion[]; equipos: string[]; jefe: string; numeros: number; rocas: number }

export function Personas({ t, recargar }: { t: Eos; recargar: () => void }) {
  const { nombre, de } = usePersonas(), { funciones: fs, equipos } = t.fijo, [q, setQ] = useState(''), [sel, setSel] = useState<string | null>(null);
  const link = (tab: string, n?: number) => `/eos?e=${t.equipo.id}${tab ? `&t=${tab}` : ''}${n ? `&n=${n}` : ''}`, abiertas = t.rocas.filter((r) => r.estado === 'abierta');
  const ids = [...new Set([...t.miembros, ...equipos.lista.flatMap((e) => e.miembros), ...fs.flatMap((f) => (f.user_id && !f.se_fue ? [f.user_id] : []))])].filter((id) => de(id)), sinCuenta = [...new Set(fs.flatMap((f) => (!f.user_id && f.persona ? [f.persona] : [])))];
  const una = (k: string, id: number | null, n: string, suyas: Funcion[]): Una => {
    // A quién reporta: la persona de la función de arriba. Si esa no está cubierta, la función.
    const arriba = suyas.map((f) => fs.find((x) => x.id === f.padre_id)).find((x) => x && (x.user_id == null || x.user_id !== id));
    return { k, id, nombre: n, funciones: suyas, equipos: equipos.lista.filter((e) => id && e.miembros.includes(id)).map((e) => e.nombre), jefe: arriba ? (arriba.user_id && !arriba.se_fue ? nombre(arriba.user_id) : arriba.persona ?? arriba.nombre) : '', numeros: id ? t.numeros.filter((x) => x.duenio_id === id).length : 0, rocas: id ? abiertas.filter((r) => r.duenio_id === id).length : 0 };
  };
  const todas = [...ids.map((id) => una(`u${id}`, id, nombre(id), fs.filter((f) => f.user_id === id))), ...sinCuenta.map((n) => una(`n${n}`, null, n, fs.filter((f) => !f.user_id && f.persona === n)))];
  const ven = filtrarPorTexto(todas, q, (p) => [p.nombre, p.jefe, ...p.funciones.map((f) => f.nombre), ...p.equipos]);
  const { filas, orden, setOrden } = useOrden(ven, { persona: (p) => p.nombre, funcion: (p) => p.funciones.map((f) => f.nombre).join(', '), equipos: (p) => p.equipos.join(', '), jefe: (p) => p.jefe, numeros: (p) => p.numeros, rocas: (p) => p.rocas }, { col: 'persona', dir: 'asc' });
  const p = todas.find((x) => x.k === sel) ?? filas[0], libres = fs.filter((f) => !f.user_id && !f.persona), seFueron = fs.filter((f) => f.se_fue), afuera = equipos.todos ? todas.filter((x) => x.id && !x.equipos.length) : [], cargadas = todas.filter((x) => x.rocas > MUCHAS_ROCAS);
  const aviso = (k: string, clase: string, texto: string, a?: string) => (a ? <Link key={k} className={`tag ${clase}`} to={a}>{texto}</Link> : <span key={k} className={`tag ${clase}`}>{texto}</span>);
  const avisos = [
    ...libres.map((f) => aviso(`l${f.id}`, 'bad', `Sin cubrir: ${f.nombre}`, link('responsables', f.id))), ...seFueron.map((f) => aviso(`f${f.id}`, 'bad', `${f.nombre}: ${nombre(f.user_id)} ya no usa el Hub`, link('responsables', f.id))),
    ...afuera.map((x) => aviso(x.k, 'warn', `${x.nombre} no está en ningún equipo: no ve EOS`)), ...cargadas.map((x) => aviso(`r${x.k}`, 'warn', `${x.nombre} tiene ${x.rocas} rocas`, link('rocas'))),
  ];
  return (
    <>
      {!!avisos.length && <div className="eq-avisos">{avisos}</div>}
      <div className="eq-dos eq-lateral">
        <Panel icono={ICONO.personas} titulo="Personas" acciones={<input className="input eq-filtro" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar" aria-label="Buscar personas" />}>
          <div className="table-wrap eq-lisa"><table className="grid eq-gente"><thead><tr><ThCol col="persona" orden={orden} onOrden={setOrden}>Persona</ThCol><ThCol col="funcion" orden={orden} onOrden={setOrden}>Función</ThCol><ThCol col="equipos" orden={orden} onOrden={setOrden}>Equipos de EOS</ThCol><ThCol col="jefe" orden={orden} onOrden={setOrden}>Reporta a</ThCol><ThCol col="numeros" orden={orden} onOrden={setOrden} num>Números</ThCol><ThCol col="rocas" orden={orden} onOrden={setOrden} num>Rocas</ThCol></tr></thead>
            <tbody>{filas.map((x) => (
              <tr key={x.k} className={x.k === p?.k ? 'sel' : ''} aria-current={x.k === p?.k || undefined} {...filaClic(() => setSel(x.k))}>
                <td><span className="eq-con"><Cara p={x} />{x.nombre}</span></td><td className="eq-varias">{x.funciones.map((f) => f.nombre).join(' y ') || <span className="muted">–</span>}</td><td className="eq-varias">{x.equipos.join(', ') || <span className="muted">Ninguno</span>}</td>
                <td>{x.jefe || <span className="muted">–</span>}</td><td className="numcell">{x.numeros || ''}</td><td className="numcell">{x.rocas || ''}</td></tr>))}</tbody></table></div>
          {!filas.length && <Vacio>Nadie coincide con «{q}».</Vacio>}
        </Panel>
        {p && <Detalle key={p.k} t={t} p={p} libres={libres} link={link} />}
      </div>
      <BarraPie total={totalTexto(filas.length, todas.length, 'persona', 'personas')} onRecargar={recargar} />
    </>
  );
}
const Cara = ({ p }: { p: Una }) => (p.id ? <UserAvatar id={p.id} size="sm" /> : <Avatar name={p.nombre} size="sm" />);

function Detalle({ t, p, libres, link }: { t: Eos; p: Una; libres: Funcion[]; link: (tab: string, n?: number) => string }) {
  const { lista } = t.fijo.equipos, numeros = p.id ? t.numeros.filter((n) => n.duenio_id === p.id) : [], rocas = p.id ? t.rocas.filter((r) => r.duenio_id === p.id && r.estado === 'abierta') : [], otras = t.rocas.filter((r) => r.estado === 'abierta' && r.duenio_id !== p.id);
  const dar = (id: number) => t.hacer('PUT', `/eos/equipos/${t.equipo.id}/responsables`, { funciones: [{ id, user_id: p.id, persona: p.id ? null : p.nombre }] }, `${libres.find((f) => f.id === id)!.nombre} ahora es de ${p.nombre}.`);
  // Sumar o sacar de un equipo lo hace quien lo lidera, igual que en «Configurar». Quien lidera no se puede sacar.
  const cambiar = (e: (typeof lista)[number], esta: boolean) => {
    if (esta && !window.confirm(`¿Sacar a ${p.nombre} de ${e.nombre}? Lo que tiene a cargo ahí queda sin responsable.`)) return;
    void t.hacer('PATCH', `/eos/equipos/${e.id}`, { miembros: esta ? e.miembros.filter((x) => x !== p.id) : [...e.miembros, p.id] }, `${p.nombre} ${esta ? 'ya no participa' : 'ahora participa'} de ${e.nombre}.`);
  };
  const suyos = lista.filter((e) => e.manda || p.equipos.includes(e.nombre));
  return (
    <Panel titulo={<span className="eq-con"><Cara p={p} />{p.nombre}</span>} nota={p.id ? undefined : 'sin cuenta en el Hub'}>
      <div className="eq-bl"><h3><Icon name={ICONO.responsables} size={15} />Función</h3>
        {p.funciones.map((f) => <div className="eq-hito" key={f.id}><Link className="eq-lk" to={link('responsables', f.id)}>{f.nombre}</Link></div>)}
        {!p.funciones.length && !libres.length && <span className="muted">Ninguna.</span>}
        {!!libres.length && <Select className="input" aria-label="Darle una función sin cubrir" placeholder="Darle una función sin cubrir…" value="" onChange={(e) => { const id = Number(e.target.value); if (id) void dar(id); }}>{libres.map((f) => <option key={f.id} value={f.id}>{f.nombre}</option>)}</Select>}</div>
      {p.id && !!suyos.length && <div className="eq-bl"><h3><Icon name={ICONO.equipo} size={15} />Equipos de EOS</h3><div className="eq-equiposde">{suyos.map((e) => {
        const esta = e.miembros.includes(p.id!);
        return e.manda ? <button key={e.id} type="button" className={`btn sm${esta ? ' eq-voto' : ''}`} aria-pressed={esta} title={esta ? 'Sacar del equipo' : 'Sumar al equipo'} onClick={() => cambiar(e, esta)}><Icon name={esta ? 'check' : 'plus'} size={14} />{e.nombre}</button> : <span key={e.id} className="tag">{e.nombre}</span>;
      })}</div></div>}
      {!!numeros.length && <div className="eq-bl"><h3><Icon name={ICONO.tablero} size={15} />Sus números</h3>{numeros.map((n) => <div className="eq-hito" key={n.id}><Link className="eq-lk" to={link('', n.id)}>{n.nombre}</Link></div>)}</div>}
      {p.id && (!!rocas.length || (t.manda && t.miembros.includes(p.id) && !!otras.length)) && <div className="eq-bl"><h3><Icon name={ICONO.rocas} size={15} />Sus rocas</h3>
        {rocas.map((r) => <div className="eq-hito" key={r.id}><Link className="eq-lk" to={link('rocas', r.id)}>{r.titulo}</Link></div>)}
        {t.manda && t.miembros.includes(p.id) && !!otras.length && <Select className="input" aria-label="Pasarle una roca" placeholder="Pasarle una roca…" value="" onChange={(e) => { const r = otras.find((x) => x.id === Number(e.target.value)); if (r) void t.hacer('PATCH', `/eos/rocas/${r.id}`, { duenio_id: p.id }, `«${r.titulo}» ahora es de ${p.nombre}.`); }}>{otras.map((r) => <option key={r.id} value={r.id}>{r.titulo}</option>)}</Select>}</div>}
    </Panel>
  );
}
