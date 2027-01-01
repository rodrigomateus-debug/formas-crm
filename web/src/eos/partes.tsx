import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BotonIcono } from '../botones';
import { UserAvatar, InputNumero, userOption } from '../components';
import { SelectorFecha } from '../Fecha';
import { Cargando, http, Icon, useAsync, useToast } from '../lib';
import { escribirNumero, leerNumero } from '../numeros';
import { Select } from '../Select';
import { DIAS_AMARILLA, DIAS_TODO, enMeta, esperadoHoy, sumarDias, type EstadoRoca } from '../../../src/eosReglas';
import type { CosaEos } from '../../../src/eosLinks';
import { ICONO, Ico } from './iconos';
import { BotonArchivo, CampoVinculos, Chips, Editar, paraMandar, subir, usePendientes, useSoltarArchivos, useVinculos, VinculosGrandes, type Vinculo } from './vinculos';
import { cuando, diaMes, dm, usePersonas, verMeta, verValor, type Asunto, type Eos, type Hacer, type Numero, type Roca, type Titular, type Todo, type Uno as Tema } from './datos';

// Las partes de EOS (docs/EOS.md): tablero, rocas, asuntos, to-dos, uno a uno y titulares. Son las mismas en la pantalla del
// equipo y en la reunión (`reunion`), donde se ve lo justo para tratarlo en el momento.

// `icono`: el de esa parte (iconos.tsx). `ayuda`: lo que antes era una aclaración al lado del título, al pasar el mouse.
export function Panel({ titulo, icono, nota, ayuda, acciones, children }: { titulo: ReactNode; icono?: string; nota?: ReactNode; ayuda?: string; acciones?: ReactNode; children?: ReactNode }) {
  return <section className="panel eq-panel"><div className="panel-head"><h2 title={ayuda}>{icono && <Icon name={icono} size={18} />}<span>{titulo}</span>{nota && <span className="eq-nota">{nota}</span>}</h2>{acciones}</div>{children}</section>;
}
export const Seg = <K extends string>({ ops, value, onChange, label }: { ops: ReadonlyArray<readonly [K, string, string?]>; value: K; onChange: (k: K) => void; label: string }) => (
  <div className="seg" role="group" aria-label={label}>{ops.map(([k, n, i]) => <button key={k} type="button" className={value === k ? 'on' : ''} aria-pressed={value === k} onClick={() => onChange(k)}>{i && <Icon name={i} size={15} />}{n}</button>)}</div>
);
export const Vacio = ({ children }: { children: ReactNode }) => <div className="eq-it muted">{children}</div>;
export const Foto = ({ id }: { id: number | null | undefined }) => (id ? <UserAvatar id={id} size="sm" /> : <span className="eq-sin" title="Sin responsable">?</span>);
export function ElegirPersona({ ids, value, onChange, label, vacio, className = 'input eq-persona' }: { ids: number[]; value: number | null; onChange: (id: number | null) => void; label: string; vacio?: string; className?: string }) {
  const { de } = usePersonas();
  return (
    <Select className={className} value={value ?? ''} onChange={(e) => onChange(Number(e.target.value) || null)} aria-label={label} placeholder={vacio ?? 'Elegir…'}>
      {vacio && <option value="">{vacio}</option>}
      {ids.map((id) => { const u = de(id); return u ? <option key={id} value={id}>{userOption(u)}</option> : null; })}
    </Select>
  );
}

// Un renglón para sumar algo a la lista: se escribe y Enter. `personas`: además, de quién es o para quién. `cosa`: qué se anota, para
// subirle los archivos. Con «/» se vincula una ficha, y se pueden pegar links y archivos (vinculos.tsx).
export function Agregar({ que, personas, inicial = null, antes, despues, cosa, hacer, onAgregar }: { que: string; personas?: number[]; inicial?: number | null; antes?: ReactNode; despues?: ReactNode; cosa: CosaEos; hacer: Hacer; onAgregar: (texto: string, persona: number | null, vinculos: unknown[]) => Promise<any> }) {
  const [texto, setTexto] = useState(''), [quien, setQuien] = useState<number | null>(inicial), [va, setVa] = useState(false), { ps, sumar, archivos, chips, vaciar } = usePendientes(), { encima, props } = useSoltarArchivos(archivos);
  const mandar = async (e: FormEvent) => {
    e.preventDefault();
    if (!texto.trim() || va) return;
    setVa(true);
    const r = await onAgregar(texto.trim(), quien, paraMandar(ps));
    if (r) { setTexto(''); setQuien(inicial); vaciar(); if (r.id) await subir(ps, cosa, r.id, hacer); }
    setVa(false);
  };
  return (
    <form className={`eq-it eq-agregar${antes || despues ? ' eq-dosrenglones' : ''}${ps.length ? ' eq-envuelve' : ''}${encima ? ' encima' : ''}`} onSubmit={mandar} {...props}>
      <CampoVinculos que={que} texto={texto} onTexto={setTexto} onElegir={sumar} />
      {antes}{personas && <ElegirPersona ids={personas} value={quien} onChange={setQuien} label={antes ? 'La otra persona' : 'Persona'} />}{despues}
      <BotonArchivo onArchivos={archivos} /><BotonIcono icono="plus" titulo="Agregar" type="submit" className="eq-mas" disabled={va || !texto.trim()} />
      {chips}
    </form>
  );
}

// Lo que está mal pasa a Asuntos con un clic. Si ya está, lo dice y no se repite.
export function AAsuntos({ t, origen, id, titulo }: { t: Eos; origen: 'numero' | 'roca' | 'titular' | 'uno' | 'nota'; id: number | null; titulo: string }) {
  if (t.asuntos.some((a) => a.origen === origen && (origen === 'nota' ? a.titulo === titulo : a.origen_id === id))) return <span className="muted small eq-nw eq-con"><Icon name={ICONO.asuntos} size={14} />En Asuntos</span>;
  return <button type="button" className="btn ghost sm" onClick={() => t.hacer('POST', `/eos/equipos/${t.equipo.id}/asuntos`, { titulo: titulo.slice(0, 200), origen, origen_id: id }, 'Quedó en Asuntos.')}><Icon name={ICONO.asuntos} size={14} />A asuntos</button>;
}
const Borrar = ({ t, ruta, id, de, que }: { t: Eos; ruta: string; id: number; de: number | null; que: string }) => {
  const { yo } = usePersonas();
  return t.conduce || de === yo ? <BotonIcono icono="trash" titulo={`Borrar ${que}`} chico onClick={() => { if (window.confirm(`¿Borrar ${que}?`)) void t.hacer('DELETE', `/eos/${ruta}/${id}`); }} /> : null;
};

// ---------- Tablero ----------

function Celda({ t, n, i }: { t: Eos; n: Numero; i: number }) {
  const { yo } = usePersonas(), toast = useToast();
  const [texto, setTexto] = useState<string | null>(null);
  const v = n.valores[i], fuera = enMeta(v, n.meta, n.regla) === false, falta = v == null && i === 0;
  const carga = !n.fuente && (t.conduce || n.duenio_id === yo), semana = `semana del ${dm(t.semanas[i])}`;
  const guardar = () => {
    if (texto == null) return;
    const x = leerNumero(texto);
    if (Number.isNaN(x)) return toast('No se entiende el número.', true);
    setTexto(null);
    if (x !== v) void t.hacer('PUT', `/eos/numeros/${n.id}/valor`, { valor: x, semana: t.semanas[i] });
  };
  const ver = v == null ? (falta ? (carga ? 'Cargar' : 'Falta') : '–') : verValor(v, n.unidad, true);
  return (
    <td className={`numcell${i ? '' : ' eq-ahora'}${fuera || falta ? ' eq-off' : ''}`} title={fuera ? `Fuera de meta, ${semana}` : undefined}>
      {texto != null ? <input className="input eq-celda" autoFocus inputMode="decimal" value={texto} aria-label={`${n.nombre}, ${semana}`} onChange={(e) => setTexto(e.target.value)} onBlur={guardar}
        onKeyDown={(e) => { if (e.key === 'Enter') guardar(); if (e.key === 'Escape') setTexto(null); }} />
        : carga ? <button type="button" className="eq-valor" aria-label={`${n.nombre}, ${semana}: ${v == null ? 'sin cargar' : ver}. Cambiar`} onClick={() => setTexto(escribirNumero(v))}>{ver}</button> : ver}
    </td>
  );
}
export function Tablero({ t, reunion, abrir }: { t: Eos; reunion?: boolean; abrir?: (id: number) => void }) {
  if (!t.numeros.length) return <div className="panel"><div className="empty">Todavía no hay números.{t.manda ? ' Sumalos en «Configurar».' : ' Los elige quien lidera el equipo.'}</div></div>;
  return (
    <div className="table-wrap">
      <table className="grid eq-tablero" data-sin-orden="El orden lo elige quien lidera el equipo, como en la planilla">
        <thead><tr><th className="nosort">Número</th><th className="nosort" aria-label="Responsable" /><th className="nosort numcol">Meta</th>
          {t.semanas.map((s, i) => <th key={s} className={`nosort numcol${i ? '' : ' eq-ahora'}`} title={`Semana del lunes ${dm(s)} al domingo ${dm(sumarDias(s, 6))}`}>{dm(s)}</th>)}{reunion && <th className="nosort eq-accion" aria-label="A asuntos" />}</tr></thead>
        <tbody>{t.numeros.map((n) => (
          <tr key={n.id}>
            <td className="eq-nombre">{abrir ? <button type="button" className="eq-lk" onClick={() => abrir(n.id)}>{n.nombre}</button> : n.nombre}{n.fuente && <Ico name={ICONO.solo} dice="Se carga solo" size={13} />}</td>
            <td className="eq-foto"><Foto id={n.duenio_id} /></td><td className="numcell">{verMeta(n)}</td>
            {t.semanas.map((s, i) => <Celda key={s} t={t} n={n} i={i} />)}
            {reunion && <td className="eq-accion">{enMeta(n.valores[0], n.meta, n.regla) !== true && (n.meta != null || n.valores[0] == null) && <AAsuntos t={t} origen="numero" id={n.id} titulo={`${n.nombre}: ${n.valores[0] == null ? 'falta cargar' : 'fuera de meta'}`} />}</td>}
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

// ---------- Rocas ----------

const VA: Record<EstadoRoca, [string, string]> = { camino: ['ok', 'En camino'], riesgo: ['warn', 'En riesgo'], fuera: ['bad', 'Fuera de camino'], hecha: ['ok', 'Hecha'], no_hecha: ['bad', 'No hecha'], baja: ['', 'Se bajó'] };
export const Estado = ({ va }: { va: EstadoRoca }) => <span className={`tag ${VA[va][0]}`}>{VA[va][1]}</span>;
const abierta = (r: Roca) => r.estado === 'abierta';
const unidadDe = (t: Pick<Eos, 'numeros'>, r: Roca) => r.unidad ?? t.numeros.find((n) => n.id === r.numero_id)?.unidad ?? 'n';
// `abrir` la muestra al lado; `a`, lleva a donde está. `accion`: lo que se puede hacer desde ahí.
// De una roca ya cerrada no se dice qué le faltaba sino qué pasó con ella.
const COMO_SIGUE: Record<string, string> = { pasa: 'Pasó de trimestre', achica: 'Pasó más chica', baja: 'Se bajó' };
export function LineaRoca({ t, r, abrir, a, accion, elegida }: { t: Pick<Eos, 'hoy' | 'numeros'>; r: Roca; abrir?: () => void; a?: string; accion?: ReactNode; elegida?: boolean }) {
  const sigue = r.hitos.find((h) => !h.hecho_at), vencido = sigue && sigue.vence < t.hoy, u = unidadDe(t, r), toca = r.al ? esperadoHoy(r, r.al) : null;
  const largo = r.num_desde != null && r.num_meta != null ? (r.num_meta - r.num_desde) || 1 : null, pct = (v: number | null) => (largo == null || v == null ? 0 : Math.max(0, Math.min(100, ((v - r.num_desde!) / largo) * 100)));
  return (
    <div className={`eq-it eq-roca${elegida ? ' elegida' : ''}`}>
      {!a && <Foto id={r.duenio_id} />}
      <div className="grow">
        {a ? <Link className="eq-lk" to={a}>{r.titulo}</Link> : abrir ? <button type="button" className="eq-lk" aria-pressed={elegida} onClick={abrir}>{r.titulo}</button> : <b>{r.titulo}</b>}
        {r.numero_id ? <>
          <div className="small muted">{r.valor == null ? `Todavía sin dato. Meta: ${verValor(r.num_meta, u)}.` : `Va en ${verValor(r.valor, u)} y tocaba ${verValor(toca, u)}. Meta: ${verValor(r.num_meta, u)}.`}</div>
          <div className={`eq-barra${r.va === 'fuera' ? ' mal' : ''}`}><i style={{ width: `${pct(r.valor)}%` }} />{toca != null && <u style={{ left: `${pct(toca)}%` }} />}</div>
        </> : <div className="small muted">{r.hitos.length ? <>{r.hitos.filter((h) => h.hecho_at).length} de {r.hitos.length} hitos. {!abierta(r) ? COMO_SIGUE[r.sigue ?? ''] : sigue ? <>{vencido ? <b className="eq-mal">Vencido</b> : 'Sigue'}: {sigue.titulo}, {diaMes(sigue.vence)}</> : 'Todo hecho'}</> : 'Sin hitos'}</div>}
        {r.riesgo && abierta(r) && <div className="small eq-aviso eq-con"><Ico name={ICONO.riesgo} dice="En riesgo" />{r.riesgo}</div>}
        {!abrir && <Chips vs={r.vinculos} texto={r.titulo} />}
      </div>
      <div className="eq-der">{abierta(r) && r.desde > t.hoy ? <span className="tag">Empieza el {diaMes(r.desde)}</span> : <Estado va={r.va} />}{abrir ? <span className="small muted eq-con"><Ico name="calendar" dice="Vence" />{diaMes(r.vence)}</span> : accion}</div>
    </div>
  );
}
interface HitoForm { id?: number; titulo: string; vence: string }
function FormRoca({ t, r, cerrar }: { t: Eos; r?: Roca; cerrar: (id?: number) => void }) {
  const { yo } = usePersonas(), trimestre = finDeTrimestre(t.hoy);
  const [f, setF] = useState({ titulo: r?.titulo ?? '', hecha_cuando: r?.hecha_cuando ?? '', duenio_id: r ? r.duenio_id : yo as number | null, empresa: !!r?.empresa, vence: r?.vence ?? trimestre, numero_id: r?.numero_id ?? null, num_desde: r?.num_desde ?? null, num_meta: r?.num_meta ?? null, meta_id: r?.meta_id ?? null });
  const metas = t.fijo.metas.filter((m) => m.anio >= Number(t.hoy.slice(0, 4)) || m.id === r?.meta_id), [medir, setMedir] = useState<'hitos' | 'numero'>(r?.numero_id ? 'numero' : 'hitos');
  const [hitos, setHitos] = useState<HitoForm[]>(r?.hitos.map((h) => ({ id: h.id, titulo: h.titulo, vence: h.vence })) ?? [{ titulo: '', vence: trimestre }]);
  const [va, setVa] = useState(false), pon = (x: Partial<typeof f>) => setF((a) => ({ ...a, ...x })), num = t.numeros.find((n) => n.id === f.numero_id);
  const guardar = async (e: FormEvent) => {
    e.preventDefault(); setVa(true);
    const con = medir === 'numero' && f.numero_id;
    const d = { titulo: f.titulo, hecha_cuando: f.hecha_cuando, vence: f.vence, meta_id: f.meta_id, ...(t.manda ? { duenio_id: f.duenio_id, ...(t.equipo.padre_id ? {} : { empresa: f.empresa }) } : {}), numero_id: con || null, num_desde: con ? f.num_desde : null, num_meta: con ? f.num_meta : null, hitos: medir === 'hitos' ? hitos.filter((h) => h.titulo.trim()) : [] };
    const ok = await t.hacer(r ? 'PATCH' : 'POST', r ? `/eos/rocas/${r.id}` : `/eos/equipos/${t.equipo.id}/rocas`, d, r ? 'Roca guardada.' : 'Roca agregada.');
    setVa(false); if (ok) cerrar(r?.id ?? ok.id);
  };
  return (
    <Panel icono={ICONO.rocas} titulo={r ? 'Editar roca' : 'Roca nueva'}>
      <form className="panel-body eq-form" onSubmit={guardar}>
        <label className="field">Qué tiene que estar hecho<input className="input" autoFocus required maxLength={160} value={f.titulo} onChange={(e) => pon({ titulo: e.target.value })} /></label>
        <label className="field">Está terminada cuando<textarea className="input" rows={2} value={f.hecha_cuando} onChange={(e) => pon({ hecha_cuando: e.target.value })} /></label>
        <div className="eq-campos">
          {t.manda && <div className="field">Responsable<ElegirPersona ids={t.miembros} value={f.duenio_id} onChange={(duenio_id) => pon({ duenio_id })} label="Responsable" className="input" /></div>}
          <div className="field">Vence<SelectorFecha className="input fecha-btn" label="Vence" valor={f.vence} onElegir={(vence) => vence && pon({ vence })}>{diaMes(f.vence)}</SelectorFecha></div>
          {t.manda && !t.equipo.padre_id && <div className="field">De quién es<div className="seg" role="group" aria-label="De quién es"><button type="button" className={f.empresa ? '' : 'on'} aria-pressed={!f.empresa} onClick={() => pon({ empresa: false })}>Del equipo</button><button type="button" className={f.empresa ? 'on' : ''} aria-pressed={f.empresa} onClick={() => pon({ empresa: true })}>De la empresa</button></div></div>}
          {!!metas.length && <div className="field">A qué meta del año responde<Select className="input" value={f.meta_id ?? ''} onChange={(e) => pon({ meta_id: Number(e.target.value) || null })} aria-label="A qué meta del año responde"><option value="">Ninguna</option>{metas.map((m) => <option key={m.id} value={m.id}>{m.titulo}</option>)}</Select></div>}
          <div className="field">Cómo se mide<div className="seg" role="group" aria-label="Cómo se mide"><button type="button" className={medir === 'hitos' ? 'on' : ''} aria-pressed={medir === 'hitos'} onClick={() => setMedir('hitos')}>Con hitos</button><button type="button" className={medir === 'numero' ? 'on' : ''} aria-pressed={medir === 'numero'} disabled={!t.numeros.length} onClick={() => setMedir('numero')}>Con un número</button></div></div>
        </div>
        {medir === 'numero' ? <div className="eq-campos">
          <div className="field">Número del tablero<Select className="input" value={f.numero_id ?? ''} onChange={(e) => { const n = t.numeros.find((x) => x.id === Number(e.target.value)); pon({ numero_id: n?.id ?? null, num_desde: f.num_desde ?? n?.valores[0] ?? null }); }} aria-label="Número del tablero" placeholder="Elegir…">{t.numeros.map((n) => <option key={n.id} value={n.id}>{n.nombre}</option>)}</Select></div>
          <label className="field">Arranca en<InputNumero value={f.num_desde} onChange={(num_desde) => pon({ num_desde })} moneda={num?.unidad === 'pesos' ? 'ARS' : undefined} /></label>
          <label className="field">Tiene que llegar a<InputNumero value={f.num_meta} onChange={(num_meta) => pon({ num_meta })} moneda={num?.unidad === 'pesos' ? 'ARS' : undefined} /></label>
        </div> : <div className="field">Hitos{hitos.map((h, i) => (
          <div className="row" key={h.id ?? `n${i}`}><input className="input grow" value={h.titulo} aria-label={`Hito ${i + 1}`} placeholder="Qué tiene que estar listo" maxLength={160} onChange={(e) => setHitos(hitos.map((x, j) => (j === i ? { ...x, titulo: e.target.value } : x)))} />
            <SelectorFecha className="input fecha-btn eq-fecha" label={`Cuándo vence el hito ${i + 1}`} valor={h.vence} onElegir={(vence) => vence && setHitos(hitos.map((x, j) => (j === i ? { ...x, vence } : x)))}>{diaMes(h.vence)}</SelectorFecha>
            <BotonIcono icono="x" titulo={`Sacar el hito ${i + 1}`} chico onClick={() => setHitos(hitos.filter((_, j) => j !== i))} /></div>))}
          <button type="button" className="btn ghost sm agregar" onClick={() => setHitos([...hitos, { titulo: '', vence: f.vence }])}><Icon name="plus" size={14} />Agregar hito</button></div>}
        <div className="row eq-fin"><button type="button" className="btn" onClick={() => cerrar(r?.id)}>Cancelar</button><button className="btn primary" disabled={va || !f.titulo.trim()}>Guardar</button></div>
      </form>
    </Panel>
  );
}
const finDeTrimestre = (dia: string) => { const a = Number(dia.slice(0, 4)), q = Math.floor((Number(dia.slice(5, 7)) - 1) / 3); const f = ['03-31', '06-30', '09-30', '12-31'][q]; return `${a}-${f}` < sumarDias(dia, 14) ? (q === 3 ? `${a + 1}-03-31` : `${a}-${['06-30', '09-30', '12-31'][q]}`) : `${a}-${f}`; };
function DetalleRoca({ t, r, editar }: { t: Eos; r: Roca; editar: () => void }) {
  const [motivo, setMotivo] = useState(''), { yo } = usePersonas();
  const cambiar = (d: unknown, dicho?: string) => t.hacer('PATCH', `/eos/rocas/${r.id}`, d, dicho), meta = t.fijo.metas.find((m) => m.id === r.meta_id);
  return (
    <Panel icono={ICONO.rocas} titulo={r.titulo} acciones={r.edita && <BotonIcono icono="edit" titulo="Editar la roca" chico onClick={editar} />}>
      {r.hecha_cuando && <div className="eq-bl"><h3><Icon name={ICONO.meta} size={15} />Está terminada cuando</h3>{r.hecha_cuando}</div>}
      {meta && <div className="eq-bl"><h3><Icon name={ICONO.vision} size={15} />Responde a la meta de {meta.anio}</h3><Link className="eq-lk" to={`/eos?e=${t.equipo.id}&t=vision`}>{meta.titulo}</Link></div>}
      {r.numero_id ? <div className="eq-bl"><h3><Icon name={ICONO.tablero} size={15} />Se mide sola</h3>Con «{t.numeros.find((n) => n.id === r.numero_id)?.nombre ?? 'un número que ya no está'}», de {verValor(r.num_desde, unidadDe(t, r))} a {verValor(r.num_meta, unidadDe(t, r))} hasta el {diaMes(r.vence)}.</div>
        : <div className="eq-bl"><h3><Icon name={ICONO.hitos} size={15} />Hitos</h3>{!r.hitos.length && <span className="muted">Sin hitos, el estado sale solo de la fecha.</span>}{r.hitos.map((h) => (
          <div className="row eq-hito" key={h.id}><button type="button" className={`check-round${h.hecho_at ? ' on' : ''}`} disabled={!r.edita} aria-pressed={!!h.hecho_at} aria-label={`${h.titulo}: ${h.hecho_at ? 'hecho' : 'marcar hecho'}`} onClick={() => t.hacer('PATCH', `/eos/hitos/${h.id}`, { hecho: !h.hecho_at })}>{h.hecho_at && <Icon name="check" size={12} />}</button>
            <span className={`grow${h.hecho_at ? ' eq-hecho' : ''}`}>{h.titulo}</span><span className={`small ${!h.hecho_at && h.vence < t.hoy ? 'eq-mal' : 'muted'}`}>{diaMes(h.vence)}</span>{r.duenio_id === yo && abierta(r) && <Recordar hacer={t.hacer} cosa="hitos" x={h} />}</div>))}</div>}
      {(!!r.vinculos?.length || (r.edita && abierta(r))) && <div className="eq-bl"><h3><Icon name={ICONO.vincular} size={15} />Vinculado</h3>{r.edita && abierta(r) ? <Editar cosa="roca" id={r.id} vs={r.vinculos ?? []} hacer={t.hacer} /> : <Chips vs={r.vinculos} />}</div>}
      {abierta(r) && <div className="eq-bl">
        {r.riesgo && <p className="eq-aviso eq-con"><Ico name={ICONO.riesgo} dice="En riesgo" /><span>{r.riesgo}</span> {r.edita && <button type="button" className="btn ghost sm" onClick={() => cambiar({ riesgo: '' })}>Ya no</button>}</p>}
        {r.va === 'fuera' || r.va === 'riesgo' ? <AAsuntos t={t} origen="roca" id={r.id} titulo={r.titulo} />
          : r.edita && <form className="row" onSubmit={(e) => { e.preventDefault(); if (motivo.trim()) void cambiar({ riesgo: motivo.trim() }).then((ok) => ok && setMotivo('')); }}><input className="input grow" value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="¿Qué puede salir mal?" aria-label="Por qué está en riesgo" /><button className="btn" disabled={!motivo.trim()} title="Avisar que está en riesgo"><Icon name={ICONO.riesgo} size={15} />En riesgo</button></form>}
      </div>}
      {r.edita && <div className="eq-bl"><h3><Icon name={ICONO.cierre} size={15} />{abierta(r) ? 'Cerrarla' : 'Cerrada'}</h3><div className="row wrap">{abierta(r) ? ([['hecha', 'Hecha'], ['no_hecha', 'No hecha'], ['baja', 'Se baja']] as const).map(([estado, n]) => <button key={estado} type="button" className="btn" onClick={() => cambiar({ estado }, 'Roca cerrada.')}>{n}</button>)
        : <><Estado va={r.va} /><button type="button" className="btn" onClick={() => cambiar({ estado: 'abierta' }, 'Roca abierta otra vez.')}>Volver a abrir</button></>}</div></div>}
    </Panel>
  );
}
export function Rocas({ t, reunion, inicial = null }: { t: Eos; reunion?: boolean; inicial?: number | null }) {
  const [sel, setSel] = useState<number | null>(inicial), [form, setForm] = useState<'nueva' | 'editar' | null>(null);
  const abiertas = [...t.rocas.filter(abierta), ...t.rocas.filter((r) => !abierta(r))], r = abiertas.find((x) => x.id === sel) ?? abiertas[0];
  if (reunion) {
    const deHoy = t.rocas.filter(abierta);
    return <div className="panel eq-panel">{deHoy.map((x) => <LineaRoca key={x.id} t={t} r={x} accion={(x.va === 'fuera' || x.va === 'riesgo') && <AAsuntos t={t} origen="roca" id={x.id} titulo={x.titulo} />} />)}{!deHoy.length && <Vacio>Todavía no hay rocas de este trimestre.</Vacio>}</div>;
  }
  const cerrar = t.rocas.some((x) => abierta(x) && x.vence <= sumarDias(t.hoy, 14));
  const lista = (rs: Roca[], vacio: string) => rs.map((x) => <LineaRoca key={x.id} t={t} r={x} elegida={!form && x.id === r?.id} abrir={() => { setForm(null); setSel(x.id); }} />).concat(rs.length ? [] : [<Vacio key="v">{vacio}</Vacio>]);
  const agregar = <button type="button" className="btn" onClick={() => setForm('nueva')}><Icon name="plus" size={16} />Agregar roca</button>;
  return (
    <div className="eq-dos">
      <div className="eq-pila">
        {cerrar && <div className="eq-avisos eq-solo"><Icon name={ICONO.trimestre} size={16} /><span>Hay rocas que ya vencen</span><Link className="btn sm" to={`/eos?e=${t.equipo.id}&t=trimestre`}>Cerrar el trimestre</Link></div>}
        {!t.equipo.padre_id && <Panel icono={ICONO.empresa} titulo="De la empresa" ayuda={`Las ven solo los que participan de ${t.equipo.nombre}`} acciones={agregar}>{lista(abiertas.filter((x) => x.empresa), 'Todavía no hay rocas de la empresa.')}</Panel>}
        <Panel icono={ICONO.equipo} titulo={`De ${t.equipo.nombre}`} ayuda="Las ven los que participan" acciones={!!t.equipo.padre_id && agregar}>{lista(abiertas.filter((x) => !x.empresa), 'Todavía no hay rocas del equipo.')}</Panel>
      </div>
      {form ? <FormRoca key={form === 'nueva' ? 'nueva' : r?.id} t={t} r={form === 'editar' ? r : undefined} cerrar={(id) => { setForm(null); if (id) setSel(id); }} /> : r && <DetalleRoca key={r.id} t={t} r={r} editar={() => setForm('editar')} />}
    </div>
  );
}

// ---------- To-dos y uno a uno ----------

export function Todos({ t, solo }: { t: Eos; solo?: 'nuevos' }) {
  const { yo } = usePersonas();
  const lista = solo ? t.todos.filter((x) => x.reunion_id && x.reunion_id === t.reunion?.id) : t.todos, crear = (titulo: string, duenio_id: number | null, vinculos: unknown[]) => t.hacer('POST', `/eos/equipos/${t.equipo.id}/todos`, { titulo, duenio_id: duenio_id ?? yo, vinculos });
  return (
    <Panel icono={ICONO.todos} titulo={solo ? 'To-dos de hoy' : 'To-dos'} nota={solo ? (lista.length ? `${lista.length}` : '') : `${lista.filter((x) => x.hecho_at).length} de ${lista.length} hechos`}>
      {lista.map((x) => <LineaTodo key={x.id} t={t} id={x.id} />)}
      {!lista.length && <Vacio>{solo ? 'En esta reunión no quedaron to-dos nuevos.' : 'No hay to-dos pendientes.'}</Vacio>}
      <Agregar que={`Agregar un to-do, vence en ${DIAS_TODO} días`} personas={t.miembros} inicial={yo} cosa="todo" hacer={t.hacer} onAgregar={crear} />
    </Panel>
  );
}
// «A mis recordatorios»: lo propio pasa a las Tareas del Hub de cada uno, y de ahí en más van juntos. Otra vez, lo saca.
export function Recordar({ hacer, cosa, x, conTexto }: { hacer: Hacer; cosa: 'todos' | 'hitos'; x: { id: number; titulo: string; tarea_id: number | null; hecho_at: string | null }; conTexto?: boolean }) {
  if (x.hecho_at) return null;
  const esta = !!x.tarea_id, dice = esta ? 'En tus recordatorios. Tocá para sacarlo' : 'A mis recordatorios: pasa a tus Tareas del Hub';
  return (
    <button type="button" className={`btn ghost sm eq-recordar${conTexto ? '' : ' icon'}${esta ? ' on' : ''}`} aria-pressed={esta} title={dice} aria-label={`${x.titulo}: ${dice}`}
      onClick={() => hacer('POST', `/eos/${cosa}/${x.id}/recordar`, { recordar: !esta }, esta ? 'Salió de tus recordatorios.' : `Quedó en tus Tareas, ${'vence' in x ? `vence el ${diaMes(x.vence as string)}` : 'con su fecha'}.`)}>
      <Icon name={ICONO.recordar} size={15} />{conTexto && <span>{esta ? 'En tus tareas' : 'Recordarme'}</span>}
    </button>
  );
}
export const Tilde = ({ hecho, titulo, puede = true, onClick }: { hecho: boolean; titulo: string; puede?: boolean; onClick: () => void }) => (
  <button type="button" className={`check-round${hecho ? ' on' : ''}`} disabled={!puede} aria-pressed={hecho} aria-label={`${titulo}: ${hecho ? 'hecho' : 'marcar hecho'}`} onClick={onClick}>{hecho && <Icon name="check" size={12} />}</button>
);
// Un to-do: igual en el equipo, en la reunión y en el Inicio. `children`: lo que se suma al final.
export function RenglonTodo({ x, hoy, hacer, arriba, children }: { x: Todo; hoy: string; hacer: Hacer; arriba?: Vinculo[]; children?: ReactNode }) {
  const vencido = !x.hecho_at && x.vence < hoy, v = useVinculos({ cosa: 'todo', id: x.id, vs: x.vinculos, texto: x.titulo, hacer, puede: !x.hecho_at, arriba });
  return (
    <>
    <div className="eq-it">
      <Tilde hecho={!!x.hecho_at} titulo={x.titulo} onClick={() => hacer('PATCH', `/eos/todos/${x.id}`, { hecho: !x.hecho_at })} />
      <div className="grow"><span className={x.hecho_at ? 'eq-hecho' : ''}>{x.titulo}</span>{v.chips}</div>
      {v.boton}<SelectorFecha className={`btn ghost sm${vencido ? ' danger' : ''}`} label={`Cuándo vence «${x.titulo}»${vencido ? ', vencido' : ''}`} title={vencido ? 'Vencido' : 'Vence'} valor={x.vence} onElegir={(vence) => vence && void hacer('PATCH', `/eos/todos/${x.id}`, { vence })}>{vencido && <Icon name="alert" size={14} />}{diaMes(x.vence)}</SelectorFecha>
      {children}
    </div>
    {v.edicion}
    </>
  );
}
export function LineaTodo({ t, id, arriba }: { t: Eos; id: number; arriba?: Vinculo[] }) {
  const x = t.todos.find((y) => y.id === id), { yo } = usePersonas();
  if (!x) return null;
  return <RenglonTodo x={x} hoy={t.hoy} hacer={t.hacer} arriba={arriba}>{x.duenio_id === yo && <Recordar hacer={t.hacer} cosa="todos" x={x} />}<Foto id={x.duenio_id} /><Borrar t={t} ruta="todos" id={x.id} de={null} que="este to-do" /></RenglonTodo>;
}

// Un tema de a dos. Lo agenda cualquiera de los dos; los demás ven cuándo es.
export function RenglonUno({ x, ahora, hacer, equipo }: { x: Tema; ahora: string; hacer: Hacer; equipo?: string }) {
  const { yo, nombre } = usePersonas(), [abierto, setAbierto] = useState(false);
  const dias = Math.floor((Date.parse(ahora) - Date.parse(x.created_at)) / 86_400_000), amarilla = dias >= DIAS_AMARILLA, mio = x.a_id === yo || x.b_id === yo;
  const v = useVinculos({ cosa: 'uno', id: x.id, vs: x.vinculos, texto: x.titulo, hacer });
  const va = x.agendado_at && Date.parse(x.agendado_at) > Date.parse(ahora) ? x.agendado_at : null, hace = dias >= 7 ? (amarilla ? `${Math.floor(dias / 7)} semanas sin resolverse` : 'Una semana') : '';
  return (
    <>
      <div className="eq-it">
        {amarilla && <span className="eq-tarjeta" role="img" aria-label="Tarjeta amarilla" title="Tarjeta amarilla: dos semanas o más sin resolverse" />}
        <div className="grow">{x.titulo}{(hace || equipo) && <div className={`small ${amarilla ? 'eq-aviso' : 'muted'}`}>{[hace, equipo].filter(Boolean).join(', ')}</div>}{v.chips}</div>
        {v.boton}<span className="row" title={`${nombre(x.a_id)} y ${nombre(x.b_id)}`}><Foto id={x.a_id} /><Foto id={x.b_id} /></span>
        {va && (x.agendado_url && mio ? <a className="tag ok sin-punto" href={x.agendado_url} target="_blank" rel="noreferrer" title="Ver en Google Calendar"><Icon name={ICONO.agendar} size={13} />{cuando(va)}</a> : <span className="tag ok sin-punto"><Icon name={ICONO.agendar} size={13} />{cuando(va)}</span>)}
        {mio && <button type="button" className={`btn sm${va ? ' ghost' : ''}`} aria-expanded={abierto} onClick={() => setAbierto(!abierto)}>{!va && <Icon name={ICONO.agendar} size={14} />}{va ? 'Cambiar' : 'Agendar'}</button>}
        <BotonIcono icono="check" titulo="Ya lo hablaron" chico onClick={() => hacer('PATCH', `/eos/uno/${x.id}`, { resuelto: true }, 'Uno a uno resuelto.')} />
      </div>
      {v.edicion}
      {abierto && mio && <Horarios x={x} hacer={hacer} listo={() => setAbierto(false)} />}
    </>
  );
}
// Ratos libres de los dos. Recién al tocar uno se crea la reunión y le llega la invitación a la otra persona.
function Horarios({ x, hacer, listo }: { x: Tema; hacer: Hacer; listo: () => void }) {
  const { yo, de, pila } = usePersonas(), otro = x.a_id === yo ? x.b_id : x.a_id, [minutos, setMinutos] = useState('30'), [va, setVa] = useState(false);
  const { data, error, loading, reload } = useAsync(() => http<{ horarios: string[]; error?: string }>('GET', `/eos/uno/${x.id}/horarios?minutos=${minutos}`), [x.id, minutos]);
  const aMano = `https://calendar.google.com/calendar/render?${new URLSearchParams([['action', 'TEMPLATE'], ['text', `Uno a uno: ${x.titulo}`], ...(de(otro)?.email ? [['add', de(otro)!.email]] : [])])}`;
  const elegir = async (inicio: string) => {
    setVa(true);
    const r = await hacer('POST', `/eos/uno/${x.id}/agendar`, { inicio, minutos: Number(minutos) }, `Agendado. A ${pila(otro)} le llega la invitación.`);
    setVa(false);
    if (r) listo(); else reload();
  };
  const dice = error ?? data?.error;
  return (
    <div className="eq-it eq-envuelve eq-horarios">
      <span className="small muted eq-todo">Libres para los dos. Al elegir uno, a {pila(otro)} le llega la invitación.</span>
      <Seg ops={[['15', '15 min'], ['30', '30'], ['45', '45'], ['60', '60']]} value={minutos} onChange={setMinutos} label="Cuánto dura" />
      {loading ? <Cargando chico texto="Buscando horarios…" /> : dice ? <span className="grow small eq-aviso">{dice}</span> : data?.horarios.map((h) => <button key={h} type="button" className="btn sm" disabled={va} onClick={() => void elegir(h)}>{cuando(h)}</button>)}
      <a className="btn ghost sm" href={aMano} target="_blank" rel="noreferrer"><Icon name="external" size={14} />Otro horario</a>
    </div>
  );
}
export function Uno({ t }: { t: Eos }) {
  const { yo } = usePersonas();
  const [a, setA] = useState<number | null>(yo);
  return (
    <Panel icono={ICONO.uno} titulo="Uno a uno" ayuda="Temas que se resuelven de a dos, fuera de la reunión">
      {t.uno.map((x) => <RenglonUno key={x.id} x={x} ahora={t.ahora} hacer={t.hacer} />)}
      {!t.uno.length && <Vacio>No hay temas pendientes de a dos.</Vacio>}
      <Agregar que="Tema para verlo de a dos" antes={<><ElegirPersona ids={t.miembros} value={a} onChange={setA} label="Una persona" /><span className="muted">con</span></>} personas={t.miembros.filter((id) => id !== a)} cosa="uno" hacer={t.hacer} onAgregar={(titulo, b_id, vinculos) => t.hacer('POST', `/eos/equipos/${t.equipo.id}/uno`, { titulo, a_id: a, b_id, vinculos })} />
    </Panel>
  );
}

// ---------- Asuntos ----------

const DE_DONDE: Record<string, [string, string]> = { numero: [ICONO.tablero, 'Del tablero'], roca: [ICONO.rocas, 'De una roca'], titular: [ICONO.titulares, 'De un titular'], uno: [ICONO.uno, 'De un uno a uno'], nota: [ICONO.nota, 'De la nota'], pregunta: [ICONO.pregunta, 'De la pregunta de la semana'] };
function FilaAsunto({ t, a, reunion }: { t: Eos; a: Asunto; reunion?: boolean }) {
  const fallo = t.fijo.procesos.find((p) => p.id === a.proceso_id), tratando = reunion ? t.reunion?.asunto_id : null, maneja = reunion && t.conduce, v = useVinculos({ cosa: 'asunto', id: a.id, vs: a.vinculos, texto: a.titulo, hacer: t.hacer });
  const votar = (x: Asunto) => (maneja ? t.hacer('PATCH', `/eos/asuntos/${x.id}`, { votos_sala: x.votos_sala + 1 }) : t.hacer('PUT', `/eos/asuntos/${x.id}/voto`, { voto: !x.mi_voto }));
  return (
    <>
        <div className={`eq-it${a.id === tratando ? ' elegida' : ''}`}>
          {a.plazo === 'semana' && !a.resuelto_at && <span className="row eq-votos">
            <button type="button" className={`btn sm${!maneja && a.mi_voto ? ' eq-voto' : ''}`} aria-pressed={maneja ? undefined : a.mi_voto} title={maneja ? 'Sumar un voto de la sala' : a.mi_voto ? 'Sacar mi voto' : 'Votar'} aria-label={`${maneja ? 'Sumar un voto' : 'Votar'}, tiene ${a.votos}`} onClick={() => votar(a)}><Icon name="up" size={14} />{a.votos}</button>
            {maneja && a.votos_sala > 0 && <button type="button" className="btn ghost sm" title="Sacar un voto de la sala" aria-label="Sacar un voto" onClick={() => t.hacer('PATCH', `/eos/asuntos/${a.id}`, { votos_sala: a.votos_sala - 1 })}>−</button>}
          </span>}
          <div className="grow">{maneja && !a.resuelto_at && a.plazo === 'semana' ? <button type="button" className="eq-lk" aria-pressed={a.id === tratando} onClick={() => t.hacer('PATCH', `/eos/reuniones/${t.reunion!.id}`, { asunto_id: a.id })}>{a.titulo}</button> : <span className={a.resuelto_at ? 'eq-hecho' : 'eq-fuerte'}>{a.titulo}</span>}
            {a.resuelto_at ? <div className="small muted eq-con"><Icon name="check" size={13} />Resuelto</div> : DE_DONDE[a.origen ?? ''] && <div className="small muted eq-con"><Icon name={DE_DONDE[a.origen!][0]} size={13} />{DE_DONDE[a.origen!][1]}</div>}
            {fallo && <div className="small muted eq-con"><Ico name={ICONO.procesos} dice="Falló este proceso" size={13} />{fallo.nombre}</div>}
            {!reunion && a.detalle && <div className="small">{a.detalle}</div>}{v.chips}</div>
          {a.plazo === 'trimestre' && <button type="button" className="btn sm" onClick={() => t.hacer('PATCH', `/eos/asuntos/${a.id}`, { plazo: 'semana' }, 'Pasó a los de la semana.')}>Tratar esta semana</button>}
          {!reunion && !a.resuelto_at && v.boton}<Foto id={a.de_id} />{!reunion && <Borrar t={t} ruta="asuntos" id={a.id} de={a.de_id} que="este asunto" />}
        </div>
        {v.edicion}
    </>
  );
}
export function Asuntos({ t, reunion }: { t: Eos; reunion?: boolean }) {
  const [plazo, setPlazo] = useState<Asunto['plazo']>('semana');
  const suyos = t.asuntos.filter((a) => a.plazo === plazo);
  return (
    <Panel icono={ICONO.asuntos} titulo="Asuntos" ayuda={plazo === 'semana' ? 'Primero los más votados' : 'Se tratan en la trimestral'} acciones={<div className="seg" role="group" aria-label="Qué asuntos">{([['semana', 'Semana'], ['trimestre', 'Trimestre']] as const).map(([k, n]) => <button key={k} type="button" className={plazo === k ? 'on' : ''} aria-pressed={plazo === k} onClick={() => setPlazo(k)}>{n}</button>)}</div>}>
      {suyos.map((a) => <FilaAsunto key={a.id} t={t} a={a} reunion={reunion} />)}
      {!suyos.length && <Vacio>{plazo === 'semana' ? 'No hay asuntos pendientes.' : 'No hay asuntos para el trimestre.'}</Vacio>}
      <Agregar que="Sumar un asunto" cosa="asunto" hacer={t.hacer} onAgregar={(titulo, _, vinculos) => t.hacer('POST', `/eos/equipos/${t.equipo.id}/asuntos`, { titulo, plazo, vinculos })} />
    </Panel>
  );
}
// El que se está tratando: qué se resolvió y quién hace qué.
export function AsuntoAbierto({ t, a, tiempo, largo }: { t: Eos; a: Asunto; tiempo?: ReactNode; largo?: boolean }) {
  const { yo } = usePersonas(), [sol, setSol] = useState(a.solucion ?? ''), v = useVinculos({ cosa: 'asunto', id: a.id, vs: a.vinculos, texto: a.titulo, hacer: t.hacer });
  useEffect(() => { setSol(a.solucion ?? ''); }, [a.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  const cambio = sol.trim() !== (a.solucion ?? '').trim(), guardar = () => (cambio ? t.hacer('PATCH', `/eos/asuntos/${a.id}`, { solucion: sol.trim() }) : Promise.resolve(true)), suyos = t.todos.filter((x) => x.asunto_id === a.id);
  return (
    <Panel icono={ICONO.asuntos} titulo={a.titulo} acciones={<>{tiempo}{v.boton}</>}>
      {v.edicion || <VinculosGrandes vs={a.vinculos ?? []} />}
      <div className="eq-bl">{a.detalle && <p className="muted">{a.detalle}</p>}<label className="field">Solución<textarea className="input" rows={2} value={sol} onChange={(e) => setSol(e.target.value)} onBlur={() => void guardar()} placeholder="Qué se decidió" /></label>
        {!!t.fijo.procesos.length && <div className="field eq-fallo">¿Falló un proceso?<Select className="input" value={a.proceso_id ?? ''} onChange={(e) => void t.hacer('PATCH', `/eos/asuntos/${a.id}`, { proceso_id: Number(e.target.value) || null })} aria-label="Qué proceso falló"><option value="">Ninguno</option>{t.fijo.procesos.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}</Select></div>}</div>
      {suyos.map((x) => <LineaTodo key={x.id} t={t} id={x.id} arriba={a.vinculos} />)}
      <Agregar que="Quién hace qué" personas={t.miembros} inicial={yo} cosa="todo" hacer={t.hacer} onAgregar={(titulo, duenio_id, vinculos) => t.hacer('POST', `/eos/equipos/${t.equipo.id}/todos`, { titulo, duenio_id: duenio_id ?? yo, asunto_id: a.id, vinculos })} />
      <div className="eq-it eq-fin">{largo ? <button type="button" className="btn" onClick={() => t.hacer('PATCH', `/eos/asuntos/${a.id}`, { plazo: 'semana', solucion: sol.trim() }, 'Pasó a los de la semana.')}>Tratar esta semana</button> : <button type="button" className="btn" onClick={() => t.hacer('PATCH', `/eos/asuntos/${a.id}`, { plazo: 'trimestre', solucion: sol.trim() }, 'Quedó para la trimestral.')}>Dejar para el trimestre</button>}
        <button type="button" className="btn primary" onClick={() => t.hacer('PATCH', `/eos/asuntos/${a.id}`, { solucion: sol.trim(), resuelto: true })}><Icon name="check" size={16} />{largo ? 'Resuelto' : 'Resuelto, el que sigue'}</button></div>
    </Panel>
  );
}

// ---------- Titulares, buenas noticias y reconocimientos ----------

const sumarTitular = (t: Eos, tipo: string, valor?: string) => (texto: string, para_id: number | null, vinculos: unknown[]) => t.hacer('POST', `/eos/equipos/${t.equipo.id}/titulares`, { tipo, texto, vinculos, ...(para_id ? { para_id } : {}), ...(valor ? { valor } : {}) });
function LineaTitular({ t, x, asuntos }: { t: Eos; x: Titular; asuntos?: boolean }) {
  const { nombre } = usePersonas(), v = useVinculos({ cosa: 'titular', id: x.id, vs: x.vinculos, texto: x.texto, hacer: t.hacer });
  return <><div className="eq-it"><Foto id={x.tipo === 'reconocimiento' ? x.para_id : x.de_id} /><div className="grow">{x.tipo === 'reconocimiento' && <b>{nombre(x.para_id)}: </b>}{x.texto}{x.tipo === 'cascada' ? <div className="small muted eq-con"><Ico name={ICONO.cascada} dice="Lo contó" size={13} />{x.de_equipo ?? 'Otro equipo'}</div> : x.tipo === 'reconocimiento' && <div className="small muted eq-datos"><span>De {nombre(x.de_id)}</span>{x.valor && <span className="eq-con"><Ico name={ICONO.valores} dice="Por este valor" size={13} />{x.valor}</span>}</div>}{v.chips}</div>
    {v.boton}{asuntos && <AAsuntos t={t} origen="titular" id={x.id} titulo={x.texto} />}<Borrar t={t} ruta="titulares" id={x.id} de={x.de_id} que="este titular" /></div>{v.edicion}</>;
}
export function Titulares({ t }: { t: Eos }) {
  const lista = t.titulares.filter((x) => x.tipo === 'titular' || x.tipo === 'cascada');
  return <Panel icono={ICONO.titulares} titulo="Titulares" ayuda="Clientes, equipo y proveedores, en una línea">{lista.map((x) => <LineaTitular key={x.id} t={t} x={x} asuntos />)}{!lista.length && <Vacio>Todavía no hay titulares para esta reunión.</Vacio>}<Agregar que="Agregar un titular" cosa="titular" hacer={t.hacer} onAgregar={sumarTitular(t, 'titular')} /></Panel>;
}
export function Noticias({ t }: { t: Eos }) {
  const lista = t.titulares.filter((x) => x.tipo === 'noticia');
  return <Panel icono={ICONO.noticias} titulo="Buenas noticias" ayuda="Una cada uno, personal o del trabajo">{lista.map((x) => <LineaTitular key={x.id} t={t} x={x} />)}{!lista.length && <Vacio>Una cada uno, personal o del trabajo.</Vacio>}<Agregar que="Agregar una buena noticia" cosa="titular" hacer={t.hacer} onAgregar={sumarTitular(t, 'noticia')} /></Panel>;
}
export function Reconocimientos({ t }: { t: Eos }) {
  const { pueden, yo } = usePersonas(), lista = t.titulares.filter((x) => x.tipo === 'reconocimiento'), valores = t.fijo.vision?.valores ?? [], [valor, setValor] = useState('');
  const sumar: ReturnType<typeof sumarTitular> = async (...a) => { const r = await sumarTitular(t, 'reconocimiento', valor)(...a); if (r) setValor(''); return r; };
  return <Panel icono={ICONO.reconocimientos} titulo="Reconocimientos" nota={<span className="eq-con"><Icon name="bell" size={13} />le avisa</span>} ayuda="Le llega un aviso a esa persona">{lista.map((x) => <LineaTitular key={x.id} t={t} x={x} />)}{!lista.length && <Vacio>A quién, y por qué. Puede ser de otro equipo.</Vacio>}<Agregar que="Por qué" personas={pueden.map((u) => u.id).filter((id) => id !== yo)} cosa="titular" hacer={t.hacer} onAgregar={sumar}
    despues={!!valores.length && <Select className="input eq-persona" value={valor} onChange={(e) => setValor(e.target.value)} aria-label="Por qué valor"><option value="">Sin valor</option>{valores.map((v) => <option key={v} value={v}>{v}</option>)}</Select>} /></Panel>;
}
