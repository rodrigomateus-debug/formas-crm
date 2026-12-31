import { useState, type ChangeEvent, type FormEvent } from 'react';
import { BotonIcono, filaClic } from '../botones';
import { InputNumero, MultiPick, UserChip } from '../components';
import { AvisoError, Cargando, http, Icon, useAsync, useMeta, useToast } from '../lib';
import { Select } from '../Select';
import { ThCol, totalTexto, useOrden } from '../tablas';
import { BarraPie } from '../vistas';
import { DIAS, MAX_NUMEROS, MINUTOS, PARTES, total } from '../../../src/eosReglas';
import { usePersonas, verMeta, type Eos, type Equipo, type Numero } from './datos';
import { ICONO, ICONO_PARTE, Ico } from './iconos';
import { LogoEos } from './Logo';
import { ElegirPersona, Foto, Panel, Vacio } from './partes';

// Armar EOS (docs/EOS.md). Los equipos los crea y los cierra quien dirige la empresa, en Configuración; cada líder elige los
// números y la gente del suyo, desde el propio equipo.

// ---------- Los números del tablero ----------

interface Fuentes { fuentes: Array<{ clave: string; nombre: string; unidad: Numero['unidad']; regla: Numero['regla']; que: string; por_unidad: boolean }>; unidades: string[] }
const UNIDAD: Array<[Numero['unidad'], string]> = [['n', 'Cantidad'], ['pesos', 'Pesos'], ['pct', 'Porcentaje']];
const NOMBRE_UNIDAD: Record<string, string> = { corporate: 'Corporate', shop: 'Shop', noestres: 'NoEstrés' };
function FormNumero({ t, n, fuentes, cerrar }: { t: Eos; n?: Numero; fuentes: Fuentes | null; cerrar: () => void }) {
  const [f, setF] = useState({ nombre: n?.nombre ?? '', fuente: n?.fuente ?? '', fuente_unidad: n?.fuente_unidad ?? '', duenio_id: n?.duenio_id ?? null, meta: n?.meta ?? null, regla: n?.regla ?? 'min' as Numero['regla'], unidad: n?.unidad ?? 'n' as Numero['unidad'] }), [va, setVa] = useState(false);
  const pon = (x: Partial<typeof f>) => setF((a) => ({ ...a, ...x })), de = fuentes?.fuentes.find((x) => x.clave === f.fuente);
  const guardar = async (e: FormEvent) => {
    e.preventDefault(); setVa(true);
    // Quien no elige las fuentes automáticas igual cambia la meta y el responsable de un número que se carga solo.
    const { fuente, fuente_unidad, unidad, ...resto } = f, d = { ...resto, ...(fuentes ? { fuente: fuente || null, fuente_unidad: fuente_unidad || null } : {}), ...(fuente ? {} : { unidad }) };
    const ok = await t.hacer(n ? 'PATCH' : 'POST', n ? `/eos/numeros/${n.id}` : `/eos/equipos/${t.equipo.id}/numeros`, d, n ? 'Número guardado.' : 'Número agregado.');
    setVa(false); if (ok) cerrar();
  };
  return (
    <Panel icono={ICONO.tablero} titulo={n ? 'Editar número' : 'Número nuevo'}>
      <form className="panel-body eq-form" onSubmit={guardar}>
        {fuentes && <div className="field">De dónde sale<Select className="input" value={f.fuente} aria-label="De dónde sale" onChange={(e) => { const x = fuentes.fuentes.find((y) => y.clave === e.target.value); pon({ fuente: e.target.value, ...(x ? { unidad: x.unidad, regla: x.regla, nombre: !f.nombre || fuentes.fuentes.some((y) => y.nombre === f.nombre) ? x.nombre : f.nombre } : {}) }); }}>
          <option value="">Se carga a mano</option>{fuentes.fuentes.map((x) => <option key={x.clave} value={x.clave}>{x.nombre}</option>)}</Select>{de && <span className="small muted">{de.que}</span>}</div>}
        <label className="field">Nombre<input className="input" required maxLength={60} value={f.nombre} onChange={(e) => pon({ nombre: e.target.value })} /></label>
        <div className="eq-campos">
          {de?.por_unidad && <div className="field">Unidad de negocio<Select className="input" value={f.fuente_unidad} aria-label="Unidad de negocio" onChange={(e) => pon({ fuente_unidad: e.target.value })}><option value="">Todas</option>{fuentes!.unidades.map((u) => <option key={u} value={u}>{NOMBRE_UNIDAD[u] ?? u}</option>)}</Select></div>}
          <div className="field">Responsable<ElegirPersona ids={t.miembros} value={f.duenio_id} onChange={(duenio_id) => pon({ duenio_id })} label="Responsable" vacio="Sin responsable" className="input" /></div>
          {!f.fuente && <div className="field">Qué es<Select className="input" value={f.unidad} aria-label="Qué es" onChange={(e) => pon({ unidad: e.target.value as Numero['unidad'] })}>{UNIDAD.map(([k, x]) => <option key={k} value={k}>{x}</option>)}</Select></div>}
          <div className="field">Está bien si es<Select className="input" value={f.regla} aria-label="Está bien si es" onChange={(e) => pon({ regla: e.target.value as Numero['regla'] })}><option value="min">Igual o más que la meta</option><option value="max">Igual o menos que la meta</option></Select></div>
          <label className="field">Meta por semana<InputNumero value={f.meta} onChange={(meta) => pon({ meta })} moneda={f.unidad === 'pesos' ? 'ARS' : undefined} /></label>
        </div>
        <div className="row eq-fin"><button type="button" className="btn" onClick={cerrar}>Cancelar</button><button className="btn primary" disabled={va || !f.nombre.trim()}>Guardar</button></div>
      </form>
    </Panel>
  );
}
export function NumerosConfig({ t }: { t: Eos }) {
  const [edita, setEdita] = useState<number | 'nuevo' | null>(null);
  const { data: fuentes } = useAsync(() => (t.puede_automaticos ? http<Fuentes>('GET', '/eos/fuentes') : Promise.resolve(null)), [t.puede_automaticos]);
  const mover = async (i: number, d: number) => { const a = t.numeros[i], b = t.numeros[i + d]; await t.hacer('PATCH', `/eos/numeros/${a.id}`, { orden: b.orden }); await t.hacer('PATCH', `/eos/numeros/${b.id}`, { orden: a.orden }); };
  const n = t.numeros.find((x) => x.id === edita);
  return (
    <div className="eq-dos">
      <Panel icono={ICONO.tablero} titulo="Números del tablero" nota={`${t.numeros.length} de ${MAX_NUMEROS}`} ayuda={`Hasta ${MAX_NUMEROS}`} acciones={t.numeros.length < MAX_NUMEROS && <button type="button" className="btn" onClick={() => setEdita('nuevo')}><Icon name="plus" size={16} />Agregar número</button>}>
        {t.numeros.map((x, i) => (
          <div className={`eq-it${x.id === edita ? ' elegida' : ''}`} key={x.id}><Foto id={x.duenio_id} />
            <div className="grow"><b>{x.nombre}</b><div className="small muted eq-datos"><Ico name={x.fuente ? ICONO.solo : ICONO.mano} dice={x.fuente ? 'Se carga solo' : 'Se carga a mano'} /><span className="eq-con"><Ico name={ICONO.meta} dice="Meta" />{x.meta == null ? 'Falta la meta' : verMeta(x)}</span>{!x.duenio_id && <span>Falta el responsable</span>}</div></div>
            <BotonIcono icono="up" titulo={`Subir ${x.nombre}`} chico disabled={!i} onClick={() => mover(i, -1)} /><BotonIcono icono="down" titulo={`Bajar ${x.nombre}`} chico disabled={i === t.numeros.length - 1} onClick={() => mover(i, 1)} />
            <BotonIcono icono="edit" titulo={`Editar ${x.nombre}`} chico onClick={() => setEdita(x.id)} />
            <BotonIcono icono="trash" titulo={`Sacar ${x.nombre}`} chico onClick={() => { if (window.confirm(`¿Sacar «${x.nombre}» del tablero?`)) { setEdita(null); void t.hacer('DELETE', `/eos/numeros/${x.id}`, undefined, 'Número sacado.'); } }} /></div>))}
        {!t.numeros.length && <Vacio>Empezá con pocos: de 5 a 15 números que digan cómo viene la semana.</Vacio>}
      </Panel>
      {edita != null && (edita === 'nuevo' || n) && <FormNumero key={edita} t={t} n={n} fuentes={fuentes ?? null} cerrar={() => setEdita(null)} />}
    </div>
  );
}

// ---------- Un equipo ----------

type Armado = Omit<Equipo, 'version'> & { activo?: number; miembros: number[] };
export function FormEquipo({ e, equipos, jefe, guardado, cancelar }: { e?: Armado; equipos: Array<{ id: number; nombre: string }>; jefe: boolean; guardado: () => void; cancelar?: () => void }) {
  const { pueden } = usePersonas(), toast = useToast(), [va, setVa] = useState(false);
  const [f, setF] = useState({ nombre: e?.nombre ?? '', lider_id: e?.lider_id ?? null as number | null, miembros: e?.miembros ?? [], dia: e?.dia ?? 1, hora: e?.hora ?? '09:00', minutos: e?.minutos ?? MINUTOS, padre_id: e?.padre_id ?? null, anota_id: e?.anota_id ?? null, tiempo_id: e?.tiempo_id ?? null, meet_url: e?.meet_url ?? '' });
  const pon = (x: Partial<typeof f>) => setF((a) => ({ ...a, ...x })), todos = [...new Set([...f.miembros, ...(f.lider_id ? [f.lider_id] : [])])], suma = total(f.minutos);
  const mandar = async (d: object, dicho: string) => {
    setVa(true);
    try { await http(e ? 'PATCH' : 'POST', e ? `/eos/equipos/${e.id}` : '/eos/equipos', d); toast(dicho); guardado(); } catch (x) { toast((x as Error).message, true); }
    setVa(false);
  };
  const guardar = (ev: FormEvent) => {
    ev.preventDefault();
    const { lider_id, padre_id, ...resto } = f, esta = (id: number | null) => (id && todos.includes(id) ? id : null);
    void mandar({ ...resto, miembros: todos, anota_id: esta(f.anota_id), tiempo_id: esta(f.tiempo_id), ...(jefe ? { lider_id, padre_id } : {}) }, e ? 'Equipo guardado.' : 'Equipo creado.');
  };
  return (
    <form className="panel-body eq-form" onSubmit={guardar}>
      <div className="eq-campos">
        <label className="field">Nombre<input className="input" required maxLength={60} value={f.nombre} onChange={(x) => pon({ nombre: x.target.value })} placeholder="Por ejemplo, Operaciones" /></label>
        {jefe && <div className="field">Líder<ElegirPersona ids={pueden.map((u) => u.id)} value={f.lider_id} onChange={(lider_id) => pon({ lider_id })} label="Líder" className="input" /></div>}
        <div className="field">Participan<MultiPick ariaLabel="Participan" options={pueden.filter((u) => u.id !== f.lider_id).map((u) => ({ value: String(u.id), label: u.name }))} values={f.miembros.filter((id) => id !== f.lider_id).map(String)} onChange={(v) => pon({ miembros: v.map(Number) })} /></div>
        {jefe && <div className="field">Depende de<Select className="input" value={f.padre_id ?? ''} aria-label="Depende de" onChange={(x) => pon({ padre_id: Number(x.target.value) || null })}><option value="">Ninguno</option>{equipos.filter((x) => x.id !== e?.id).map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}</Select></div>}
        <div className="field">Día<Select className="input" value={f.dia} aria-label="Día" onChange={(x) => pon({ dia: Number(x.target.value) })}>{DIAS.map((d, i) => i > 0 && <option key={d} value={i}>{d[0].toUpperCase() + d.slice(1)}</option>)}</Select></div>
        <label className="field">Hora<input className="input" type="time" required value={f.hora} onChange={(x) => pon({ hora: x.target.value })} /></label>
        <div className="field">Toma nota<ElegirPersona ids={todos} value={f.anota_id} onChange={(anota_id) => pon({ anota_id })} label="Toma nota" vacio="Sin elegir" className="input" /></div>
        <div className="field">Cuida el tiempo<ElegirPersona ids={todos} value={f.tiempo_id} onChange={(tiempo_id) => pon({ tiempo_id })} label="Cuida el tiempo" vacio="Sin elegir" className="input" /></div>
        <label className="field">Link del Meet<input className="input" type="url" value={f.meet_url} onChange={(x) => pon({ meet_url: x.target.value })} placeholder="https://meet.google.com/…" /></label>
      </div>
      <div className="field">Minutos de cada parte, {suma} en total<div className="eq-minutos">{PARTES.map((p, i) => <label key={p}><span className="eq-con"><Icon name={ICONO_PARTE[i]} size={15} />{p}</span><input className="input" type="number" min={1} max={180} required value={f.minutos[i] || ''} onChange={(x) => pon({ minutos: f.minutos.map((m, j) => (j === i ? Math.round(Number(x.target.value)) : m)) })} /></label>)}</div></div>
      <div className="row eq-fin">{jefe && e && <button type="button" className="btn danger" disabled={va} onClick={() => { if (e.activo === 0 || window.confirm(`¿Cerrar «${e.nombre}»? Deja de verse para todos. El historial queda y se puede volver a abrir.`)) void mandar({ activo: e.activo === 0 }, e.activo === 0 ? 'Equipo abierto otra vez.' : 'Equipo cerrado.'); }}>{e.activo === 0 ? 'Volver a abrir' : 'Cerrar el equipo'}</button>}<span className="grow" />
        {cancelar && <button type="button" className="btn" onClick={cancelar}>Cancelar</button>}<button className="btn primary" disabled={va || !f.nombre.trim() || (jefe && !f.lider_id)}>{e ? 'Guardar' : 'Crear equipo'}</button></div>
    </form>
  );
}

// ---------- Configuración → EOS ----------

export default function EosConfig() {
  const { data, error, reload } = useAsync(() => http<{ equipos: Armado[]; logo: number | null }>('GET', '/eos/config'), []), { reload: otraVez } = useMeta(), { nombre } = usePersonas(), toast = useToast();
  const [edita, setEdita] = useState<number | 'nuevo' | null>(null);
  const { filas, orden, setOrden } = useOrden(data?.equipos ?? [], { nombre: (e) => e.nombre, lider: (e) => nombre(e.lider_id), gente: (e) => e.miembros.length, cuando: (e) => e.dia * 10_000 + Number(e.hora.replace(':', '')), padre: (e) => data?.equipos.find((x) => x.id === e.padre_id)?.nombre, estado: (e) => (e.activo ? 'Activo' : 'Cerrado') }, null, 'eos-equipos');
  if (!data) return error ? <AvisoError mensaje={error} reintentar={reload} /> : <Cargando />;
  const e = data.equipos.find((x) => x.id === edita), listo = () => { setEdita(null); reload(); otraVez(); };
  const logo = async (d: string | null) => { try { await http('PUT', '/eos/logo', { data: d }); toast(d ? 'Logo guardado.' : 'Logo sacado.'); reload(); otraVez(); } catch (x) { toast((x as Error).message, true); } };
  const elegirLogo = (ev: ChangeEvent<HTMLInputElement>) => {
    const a = ev.target.files?.[0]; ev.target.value = '';
    if (!a) return;
    if (a.size > 100_000) return toast('El logo pesa mucho: hasta 100 KB.', true);
    const l = new FileReader(); l.onload = () => void logo(String(l.result)); l.readAsDataURL(a);
  };
  return (
    <div className="eq-pila">
      <p className="muted eq-con"><Icon name="lock" size={15} />Lo de cada equipo lo ven solo los que participan, ni siquiera los demás administradores.</p>
      <div className="eq-dos">
        <Panel icono={ICONO.equipo} titulo="Equipos" acciones={<button type="button" className="btn" onClick={() => setEdita('nuevo')}><Icon name="plus" size={16} />Crear equipo</button>}>
          {data.equipos.length ? <div className="table-wrap eq-lisa"><table className="grid">
            <thead><tr><ThCol col="nombre" orden={orden} onOrden={setOrden}>Equipo</ThCol><ThCol col="lider" orden={orden} onOrden={setOrden}>Líder</ThCol><ThCol col="gente" orden={orden} onOrden={setOrden} num>Personas</ThCol><ThCol col="cuando" orden={orden} onOrden={setOrden}>Reunión</ThCol><ThCol col="padre" orden={orden} onOrden={setOrden}>Depende de</ThCol><ThCol col="estado" orden={orden} onOrden={setOrden}>Estado</ThCol></tr></thead>
            <tbody>{filas.map((x) => <tr key={x.id} className={`fila-clic${x.id === edita ? ' sel' : ''}`} {...filaClic(() => setEdita(x.id))}><td><b>{x.nombre}</b></td><td><UserChip id={x.lider_id} /></td><td className="numcell">{x.miembros.length}</td><td>{DIAS[x.dia]}, {x.hora}</td><td>{data.equipos.find((y) => y.id === x.padre_id)?.nombre ?? <span className="muted">Ninguno</span>}</td><td>{x.activo ? 'Activo' : <span className="muted">Cerrado</span>}</td></tr>)}</tbody>
          </table></div> : <Vacio>Todavía no hay equipos. Creá el primero.</Vacio>}
        </Panel>
        {edita != null && (edita === 'nuevo' || e) && <Panel icono={ICONO.equipo} titulo={e ? e.nombre : 'Equipo nuevo'}><FormEquipo key={edita} e={e} equipos={data.equipos.filter((x) => x.activo)} jefe guardado={listo} cancelar={() => setEdita(null)} /></Panel>}
      </div>
      <Panel icono="image" titulo="Logo del menú" nota="se ve en un solo color">
        <div className="eq-it eq-envuelve">{data.logo ? <LogoEos v={data.logo} /> : <span className="muted">Sin logo, el menú dice «EOS».</span>}<span className="grow small muted">PNG, WebP o SVG con fondo transparente, hasta 100 KB.</span>
          {data.logo && <button type="button" className="btn ghost danger" onClick={() => void logo(null)}>Sacar</button>}<label className="btn eq-archivo">{data.logo ? 'Cambiar logo' : 'Cargar logo'}<input type="file" accept="image/png,image/webp,image/svg+xml" onChange={elegirLogo} /></label></div>
      </Panel>
      <BarraPie total={totalTexto(data.equipos.length, data.equipos.length, 'equipo', 'equipos')} onRecargar={reload} />
    </div>
  );
}
