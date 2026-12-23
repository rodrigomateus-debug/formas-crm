import { EMPRESA } from '../../../src/empresa';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { http, contarSegmentos, Icon, fmtDate, Cargando, useMeta, useToast, useAsync, useDebounced, recordUrl, type Filter } from '../lib';
import { MostrarOcultar, filaClic } from '../botones';
import { Modal, FilterRow, MultiPick, describeFilter, filterableProps, opsFor } from '../components';
import { Select } from '../Select';
import { PermisoEnLote } from './PermisoLote';
import { ThCol, useOrden, filtrarPorTexto, totalTexto } from '../tablas';
import { BarraPie } from '../vistas';

// Email marketing, parte 3 (src/worker/segmentos.ts, docs/EMAIL-MARKETING.md): segmentos y listas.
// Un segmento usa los mismos filtros Y/O de las listas del CRM y se actualiza solo; una lista fija se carga a mano (desde la
// lista de contactos con «Agregar a una lista», o pegando mails). El conteo muestra cuántos entran y por qué no el resto.

type Tipo = 'dinamico' | 'fijo';
interface Exclusiones { internos?: boolean; negocio_abierto?: boolean; segmentos?: number[] }
export interface Segmento {
  id: number; nombre: string; descripcion: string; tipo: Tipo; regla: { groups: Filter[][] }; exclusiones: Exclusiones;
  sistema: boolean; quien: string | null; miembros: number; updated_at: string;
}
type Motivo = 'sin_email' | 'suprimido' | 'pausa' | 'sin_permiso' | 'sin_tema' | 'interno' | 'negocio_abierto' | 'otro_segmento';
interface Conteo {
  total: number; entran: number; repetidos: number; excluidos: Record<Motivo, number>; ver: string;
  otros_segmentos: Array<{ id: number; nombre: string }>;
  muestra: Array<{ id: number; name: string; email: string | null; empresa: string | null }>;
}
export const MOTIVOS: Array<[Motivo, string, string]> = [
  ['sin_email', 'Sin email', 'siempre'],
  ['suprimido', 'En la supresión', 'siempre'],
  ['pausa', 'En pausa', 'siempre'],
  ['sin_permiso', 'Sin permiso', 'siempre'],
  ['sin_tema', 'Sin ese tema', 'siempre'],
  ['interno', `Internos de ${EMPRESA.nombre}`, 'elegida'],
  ['negocio_abierto', 'Con un negocio abierto', 'elegida'],
  ['otro_segmento', 'En un segmento o lista excluido', 'elegida'],
];
const n = (x: number) => x.toLocaleString('es-AR');

// Sugeridos (segmentos.ts, SUGERIDOS): segmentos de partida con criterio, para elegir, ajustar y guardar.
interface Sugerido {
  clave: string; nombre: string; descripcion: string; para_que: string; consejo: string; tema?: string; ajustar?: string;
  regla: { groups: Filter[][] }; exclusiones: Exclusiones; ya_existe: boolean;
}
type Abierto = Partial<Segmento> & { sugerido?: Sugerido };

export function SegmentosPanel() {
  const { meta } = useMeta();
  const res = useAsync(() => http<{ segmentos: Segmento[] }>('GET', '/marketing/segmentos'), []);
  const sug = useAsync(() => res.data ? http<{ sugeridos: Sugerido[]; buenas_practicas: string[] }>('GET', '/marketing/segmentos/sugeridos') : Promise.resolve(null), [res.data]);
  const [abierto, setAbierto] = useState<Abierto | null>(null);
  const [verSug, setVerSug] = useState<boolean | null>(null);
  const puede = meta.me.role !== 'viewer';
  const segs = res.data?.segmentos ?? [];
  // Abiertos de entrada mientras haya pocos segmentos propios; después, con el botón.
  const mostrarSug = verSug ?? (!!res.data && segs.filter((x) => !x.sistema).length < 3);
  const [q, setQ] = useState('');
  const [entran, setEntran] = useState<Record<number, number | null>>({});
  const [errorConteo, setErrorConteo] = useState('');
  // Una tanda a la vez. Actualizar la lista también invalida los totales de las filas que siguen montadas.
  useEffect(() => {
    if (!res.data) return;
    const ids = res.data.segmentos.map((s) => s.id);
    const control = new AbortController();
    setEntran({});
    setErrorConteo('');
    const cargar = async () => {
      for (let i = 0; i < ids.length; i += 6) {
        const r = await contarSegmentos(ids.slice(i, i + 6), control.signal);
        if (control.signal.aborted) return;
        setEntran((anteriores) => ({ ...anteriores, ...r.conteos }));
      }
    };
    cargar().catch(() => {
      if (!control.signal.aborted) setErrorConteo('Faltan conteos. Usá Actualizar para volver a pedirlos.');
    });
    return () => control.abort();
  }, [res.data]);
  const visibles = filtrarPorTexto(segs, q, (x) => [x.nombre, x.descripcion, x.quien, x.tipo === 'fijo' ? 'lista fija' : 'segmento']);
  const { filas, orden, setOrden } = useOrden(visibles, {
    nombre: (x) => x.nombre, tipo: (x) => (x.tipo === 'fijo' ? 'Lista fija' : 'Segmento'),
    quienes: (x) => (x.tipo === 'fijo' ? x.miembros : resumenRegla(meta, x.regla.groups)),
    entran: (x) => entran[x.id] ?? undefined, cambiado: (x) => x.updated_at,
  }, null, 'segmentos');
  const usar = (x: Sugerido) => setAbierto({ tipo: 'dinamico', nombre: x.nombre, descripcion: x.descripcion, regla: JSON.parse(JSON.stringify(x.regla)), exclusiones: { ...x.exclusiones }, sugerido: x });
  return (
    <>
      <p className="muted small" style={{ maxWidth: 760 }}>
        Un <b>segmento</b> es una regla con los mismos filtros de las listas del CRM (datos del contacto, de su empresa, etiquetas, unidad) y
        <b> se actualiza solo</b>: cada vez que se cuenta o sale una campaña entran los que la cumplen en ese momento, también los contactos nuevos.
        Una <b>lista fija</b> tiene solo a los que cargás a mano (desde Contactos, con «Agregar a una lista», o pegando sus mails) y no suma a nadie sola.
        A nadie sin permiso, sin el tema, en pausa o en la supresión le llega nada, aunque esté en el segmento.
      </p>
      <div className="row wrap" style={{ gap: 8, margin: '12px 0' }}>
        <span className="grow" />
        <button className={`btn${mostrarSug ? ' on' : ''}`} aria-expanded={mostrarSug} onClick={() => setVerSug(!mostrarSug)}><Icon name="star" size={16} />Sugeridos</button>
        {puede && <>
          <button className="btn" onClick={() => setAbierto({ tipo: 'fijo', nombre: '', descripcion: '', exclusiones: { internos: true } })}><Icon name="plus" size={16} />Nueva lista fija</button>
          <button className="btn primary" onClick={() => setAbierto({ tipo: 'dinamico', nombre: '', descripcion: '', regla: { groups: [[]] }, exclusiones: { internos: true } })}><Icon name="plus" size={16} />Nuevo segmento</button>
        </>}
      </div>
      {errorConteo && <div className="muted small" role="status">{errorConteo}</div>}
      {res.error && <div className="panel panel-body muted">{res.error}</div>}
      {!res.data && !res.error && <Cargando />}
      {res.data && !segs.length && <div className="panel"><div className="panel-body muted">Todavía no hay segmentos.</div></div>}
      {segs.length > 0 && <div className="toolbar"><div className="search"><Icon name="search" /><input className="input" placeholder="Buscar segmento o lista…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar segmentos" /></div></div>}
      {segs.length > 0 && !filas.length && <div className="empty plain" style={{ marginTop: 12 }}>Ningún segmento ni lista con «{q.trim()}».</div>}
      {filas.length > 0 && (
        <div className="table-wrap tabla-alta" style={{ marginTop: 12 }}>
          <table className="grid">
            <thead><tr>
              <ThCol col="nombre" orden={orden} onOrden={setOrden}>Nombre</ThCol><ThCol col="tipo" orden={orden} onOrden={setOrden}>Tipo</ThCol>
              <ThCol col="quienes" orden={orden} onOrden={setOrden}>Quiénes</ThCol><ThCol col="entran" orden={orden} onOrden={setOrden} num>Entran hoy</ThCol>
              <ThCol col="cambiado" orden={orden} onOrden={setOrden}>Cambiado</ThCol>
            </tr></thead>
            <tbody>
              {filas.map((s) => (
                <tr key={s.id} className="fila-clic" {...filaClic(() => setAbierto(s))}>
                  <td><b>{s.nombre}</b>{s.descripcion && <div className="small muted">{s.descripcion}</div>}</td>
                  <td>{s.tipo === 'fijo' ? <>Lista fija<div className="small muted">se carga a mano</div></> : <>Segmento<div className="small muted">se actualiza solo</div></>}</td>
                  <td className="small">{s.tipo === 'fijo' ? `${n(s.miembros)} ${s.miembros === 1 ? 'contacto' : 'contactos'}` : resumenRegla(meta, s.regla.groups)}</td>
                  <td className="numcell">{entran[s.id] != null ? n(entran[s.id]!) : errorConteo || entran[s.id] === null ? '—' : '…'}</td>
                  <td className="small muted">{fmtDate(s.updated_at)}{s.quien ? ` · ${s.quien}` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {mostrarSug && sug.data && (
        <div className="panel" style={{ marginTop: 16 }}>
          <div className="panel-head"><h3>Segmentos sugeridos</h3><MostrarOcultar abierto onClick={() => setVerSug(false)}>Ocultar</MostrarOcultar></div>
          <div className="panel-body stack" style={{ gap: 12 }}>
            <p className="small muted" style={{ margin: 0 }}>Puntos de partida con los datos que ya tiene el Hub. Elegí uno, ajustalo si hace falta y guardalo: queda como segmento y se actualiza solo.</p>
            <div className="mk-sugeridos">
              {sug.data.sugeridos.map((x) => (
                <div key={x.clave} className="mk-sugerido">
                  <b>{x.nombre}</b>
                  <div className="small">{x.descripcion}</div>
                  <div className="small muted"><b>Para:</b> {x.para_que}</div>
                  <div className="row" style={{ gap: 6, marginTop: 'auto', paddingTop: 6 }}>
                    {x.ya_existe ? <span className="small muted">Ya lo tenés</span>
                      : puede ? <button className="btn sm" onClick={() => usar(x)}>Usar</button>
                      : <button className="btn sm ghost" onClick={() => usar(x)}>Ver</button>}
                  </div>
                </div>
              ))}
            </div>
            <div className="small">
              <b>Buenas prácticas</b>
              <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{sug.data.buenas_practicas.map((b) => <li key={b}>{b}</li>)}</ul>
            </div>
          </div>
        </div>
      )}
      {res.data && <BarraPie onRecargar={res.reload} total={totalTexto(visibles.length, segs.length, 'segmento o lista', 'segmentos y listas')} />}
      {abierto && <EditorSegmento inicial={abierto} todos={segs} onClose={() => setAbierto(null)} onListo={() => { setAbierto(null); res.reload(); }} onCambio={res.reload} />}
    </>
  );
}

function resumenRegla(meta: ReturnType<typeof useMeta>['meta'], groups: Filter[][]) {
  return groups.map((g) => g.map((f) => describeFilter(meta, 'contact', f)).join(' y ')).join(' — o — ');
}

async function todosSinPermiso(pedido: string) {
  const ids: number[] = [];
  let despues: number | null = 0;
  do {
    const r: { ids: number[]; siguiente: number | null } = await http('POST', '/marketing/segmentos/ids', {
      ...JSON.parse(pedido), motivo: 'sin_permiso', despues,
    });
    ids.push(...r.ids);
    despues = r.siguiente;
  } while (despues);
  return ids;
}

function EditorSegmento({ inicial, todos, onClose, onListo, onCambio }: {
  inicial: Abierto; todos: Segmento[]; onClose: () => void; onListo: () => void; onCambio: () => void;
}) {
  const { meta } = useMeta();
  const toast = useToast();
  const { meta: m0 } = useMeta();
  // Un segmento nuevo arranca con un filtro vacío para completar.
  const [s, setS] = useState<Partial<Segmento>>(() => {
    if (inicial.id || inicial.tipo !== 'dinamico' || inicial.regla?.groups?.some((g) => g.length)) return inicial;
    const p0 = filterableProps(m0, 'contact')[0];
    return { ...inicial, regla: { groups: [[{ prop: p0.name, op: opsFor(p0)[0][0] }]] } };
  });
  const [tema, setTema] = useState(inicial.sugerido?.tema ?? '');
  const [ver, setVer] = useState('entra');
  const [pegar, setPegar] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [tick, setTick] = useState(0);
  const temas = useAsync(() => http<{ temas: Array<{ clave: string; nombre: string }> }>('GET', '/marketing/opciones'), []);
  const tipo = s.tipo as Tipo;
  const puede = meta.me.role !== 'viewer';
  const groups: Filter[][] = s.regla?.groups?.length ? s.regla.groups : [[]];
  const props = filterableProps(meta, 'contact');
  const blank = (): Filter => ({ prop: props[0].name, op: opsFor(props[0])[0][0] });
  const setGroups = (g: Filter[][]) => setS((x) => ({ ...x, regla: { groups: g } }));
  const excl = s.exclusiones ?? {};
  const setExcl = (e: Exclusiones) => setS((x) => ({ ...x, exclusiones: { ...x.exclusiones, ...e } }));
  // Solo los filtros completos (un «contiene» sin texto todavía no cuenta).
  const completo = (f: Filter) => !!f.prop && (['known', 'unknown'].includes(f.op) || (f.values ? f.values.length > 0 : f.value != null && String(f.value).trim() !== ''));
  const limpias = groups.map((g) => g.filter(completo)).filter((g) => g.length);

  // Conteo en vivo de lo que se está armando (SEG-05).
  const pedido = useDebounced(JSON.stringify({ segmento_id: s.id, tipo, regla: tipo === 'dinamico' ? { groups: limpias } : undefined, exclusiones: excl, tema: tema || undefined, ver }), 400);
  const [conteo, setConteo] = useState<{ data?: Conteo; error?: string }>({});
  const [permiso, setPermiso] = useState(false);
  useEffect(() => {
    const p = JSON.parse(pedido);
    if (p.tipo === 'dinamico' && !p.regla.groups.length) { setConteo({ error: 'Completá al menos un filtro para ver quiénes entran.' }); return; }
    if (p.tipo === 'fijo' && !p.segmento_id) { setConteo({ error: 'Guardá la lista para cargarle contactos.' }); return; }
    let vivo = true;
    http<Conteo>('POST', '/marketing/segmentos/contar', p).then((data) => vivo && setConteo({ data }), (e) => vivo && setConteo({ error: (e as Error).message }));
    return () => { vivo = false; };
  }, [pedido, tick]);

  const guardar = async (cerrar: boolean) => {
    setGuardando(true);
    try {
      const body = { nombre: s.nombre, descripcion: s.descripcion, tipo, regla: { groups: limpias }, exclusiones: excl };
      const r = await http<Segmento>(s.id ? 'PUT' : 'POST', s.id ? `/marketing/segmentos/${s.id}` : '/marketing/segmentos', body);
      toast(tipo === 'fijo' ? 'Lista guardada' : 'Segmento guardado');
      if (cerrar) onListo(); else { setS(r); onCambio(); }
    } catch (e) { toast((e as Error).message, true); }
    setGuardando(false);
  };
  const agregarMails = async () => {
    const emails = pegar.split(/[\s,;]+/).map((x) => x.trim()).filter((x) => x.includes('@'));
    if (!emails.length) return;
    try {
      const r = await http<{ agregados: number; ya_estaban: number; no_encontrados: string[] }>('POST', `/marketing/segmentos/${s.id}/contactos`, { emails });
      toast(`${n(r.agregados)} agregados${r.ya_estaban ? `, ${n(r.ya_estaban)} ya estaban` : ''}${r.no_encontrados.length ? `, ${n(r.no_encontrados.length)} sin contacto en el CRM` : ''}`);
      setPegar(''); setTick((t) => t + 1); onCambio();
    } catch (e) { toast((e as Error).message, true); }
  };
  const quitar = async (id: number) => {
    try { await http('POST', `/marketing/segmentos/${s.id}/quitar`, { ids: [id] }); setTick((t) => t + 1); onCambio(); } catch (e) { toast((e as Error).message, true); }
  };
  const borrar = async () => {
    if (!confirm(`¿Borrar «${s.nombre}»? Los contactos no se tocan.`)) return;
    try { await http('DELETE', `/marketing/segmentos/${s.id}`); toast('Borrado'); onListo(); } catch (e) { toast((e as Error).message, true); }
  };

  const c = conteo.data;
  // La muestra (hasta 50) se ordena en la pantalla, sin guardar el orden: cambia con cada conteo.
  const { filas: muestra, orden: ordenM, setOrden: setOrdenM } = useOrden(c?.muestra ?? [], {
    contacto: (m) => m.name, email: (m) => m.email, empresa: (m) => m.empresa,
  });
  const otros = todos.filter((x) => x.id !== s.id).map((x) => ({ value: String(x.id), label: x.nombre }));
  const titulo = s.id ? `«${inicial.nombre}»` : tipo === 'fijo' ? 'Nueva lista fija' : 'Nuevo segmento';
  return (
    <Modal title={titulo} wide onClose={onClose} footer={<>
      {s.id && !s.sistema && puede && <button className="btn danger ghost" onClick={borrar}><Icon name="trash" size={14} />Borrar</button>}
      <span className="grow" />
      <button className="btn" onClick={onClose}>Cerrar</button>
      {puede && <button className="btn primary" disabled={guardando || !s.nombre?.trim() || (tipo === 'dinamico' && !limpias.length)}
        onClick={() => guardar(tipo === 'dinamico' || !!s.id)}>{tipo === 'fijo' && !s.id ? 'Crear y cargar contactos' : 'Guardar'}</button>}
    </>}>
      <div className="row wrap">
        <label className="field" style={{ flex: 1 }}>Nombre<input className="input" autoFocus={!s.id} disabled={!puede} value={s.nombre ?? ''} onChange={(e) => setS({ ...s, nombre: e.target.value })} /></label>
        <label className="field" style={{ flex: 2 }}>Para qué es<input className="input" disabled={!puede} value={s.descripcion ?? ''} onChange={(e) => setS({ ...s, descripcion: e.target.value })} placeholder="Ej.: clientes de Corporate de CABA para el catálogo de fin de año" /></label>
      </div>
      {inicial.sugerido && <div className="panel panel-body small mk-avisos stack" style={{ gap: 4 }}>
        <div><b>Para:</b> {inicial.sugerido.para_que}</div>
        <div><b>Consejo:</b> {inicial.sugerido.consejo}</div>
        {inicial.sugerido.ajustar && <div><b>Ajustá:</b> {inicial.sugerido.ajustar}</div>}
      </div>}
      <p className="small muted" style={{ margin: 0 }}>{tipo === 'fijo'
        ? 'Lista fija: están solo los contactos que cargues a mano. Si querés que se sumen solos los que cumplan un criterio, armá un segmento.'
        : 'Segmento: se actualiza solo. Cada vez que se cuenta o sale una campaña entran los contactos que cumplen la regla en ese momento, también los nuevos.'}</p>

      {tipo === 'dinamico' && (
        <div className="field">Entran los contactos que cumplen
          {groups.map((g, gi) => (
            <div key={gi} className="panel" style={{ marginTop: 6 }}>
              <div className="panel-body stack">
                {gi > 0 && <b className="small">o bien</b>}
                {g.map((f, fi) => (
                  <FilterRow key={fi} type="contact" f={f} onChange={(nf) => setGroups(groups.map((gg, i) => i === gi ? gg.map((x, j) => j === fi ? nf : x) : gg))}
                    onRemove={() => setGroups(groups.map((gg, i) => i === gi ? gg.filter((_, j) => j !== fi) : gg))} />
                ))}
                {puede && <div className="row">
                  <button className="btn ghost sm agregar" onClick={() => setGroups(groups.map((gg, i) => i === gi ? [...gg, blank()] : gg))}><Icon name="plus" size={14} />Agregar filtro (y)</button>
                  {gi === groups.length - 1 && <button className="btn ghost sm agregar" onClick={() => setGroups([...groups, [blank()]])}><Icon name="plus" size={14} />Otro grupo (o)</button>}
                </div>}
              </div>
            </div>
          ))}
        </div>
      )}

      {tipo === 'fijo' && s.id && puede && (
        <div className="field">Agregar pegando mails (uno por línea o separados por coma; tienen que estar cargados como contactos)
          <textarea className="input" rows={3} value={pegar} onChange={(e) => setPegar(e.target.value)} />
          <div><button className="btn sm" disabled={!pegar.trim()} onClick={agregarMails}>Agregar</button></div>
        </div>
      )}

      <div className="field">Excluir además
        <label className="row small" style={{ gap: 8, alignItems: 'center' }}><input type="checkbox" disabled={!puede} checked={!!excl.internos} onChange={(e) => setExcl({ internos: e.target.checked })} />Internos de {EMPRESA.nombre} (mails de {EMPRESA.nombre} o tipo de relación «Equipo»)</label>
        <label className="row small" style={{ gap: 8, alignItems: 'center' }}><input type="checkbox" disabled={!puede} checked={!!excl.negocio_abierto} onChange={(e) => setExcl({ negocio_abierto: e.target.checked })} />Los que tienen un negocio abierto (ellos o su empresa)</label>
        {otros.length > 0 && <div className="row" style={{ gap: 8, alignItems: 'center' }}>
          <span className="small">Los que están en</span>
          <MultiPick small options={otros} values={(excl.segmentos ?? []).map(String)} onChange={(v) => setExcl({ segmentos: v.map(Number) })} ariaLabel="Segmentos o listas a excluir" />
        </div>}
        <span className="small muted">Siempre quedan afuera, sin poder sacarlo: sin email, en la supresión, en pausa, sin permiso y, al elegir el tema del envío, sin ese tema.</span>
      </div>

      <div className="panel">
        <div className="panel-head">
          <h3>{c ? <>Entran {n(c.entran)} <span className="muted small">de {n(c.total)} {c.total === 1 ? 'contacto' : 'contactos'}</span></> : 'Quiénes entran'}</h3>
          <label className="row small" style={{ gap: 6, alignItems: 'center', whiteSpace: 'nowrap' }}>Para el tema
            <Select className="input sm" value={tema} onChange={(e) => setTema(e.target.value)}>
              <option value="">Cualquiera</option>
              {(temas.data?.temas ?? []).map((t) => <option key={t.clave} value={t.clave}>{t.nombre}</option>)}
            </Select>
          </label>
        </div>
        <div className="panel-body stack small" style={{ gap: 8 }}>
          {conteo.error && <div className="muted">{conteo.error}</div>}
          {!c && !conteo.error && <Cargando chico />}
          {c && <>
            <div className="row wrap" style={{ gap: 6 }}>
              <button type="button" className={`chip${ver === 'entra' ? ' on' : ''}`} onClick={() => setVer('entra')}>Entran <span className="num">{n(c.entran)}</span></button>
              {MOTIVOS.filter(([k]) => c.excluidos[k] > 0).map(([k, texto]) => (
                <button key={k} type="button" className={`chip${ver === k ? ' on' : ''}`} onClick={() => setVer(k)}>{texto} <span className="muted num">{n(c.excluidos[k])}</span></button>
              ))}
            </div>
            {ver === 'sin_permiso' && puede && c.excluidos.sin_permiso > 0 && <div className="row" style={{ gap: 8, alignItems: 'center' }}>
              <button className="btn sm" onClick={() => setPermiso(true)}>Darles permiso a los {n(c.excluidos.sin_permiso)}</button>
              <span className="muted">Con la base, los temas y la confirmación, como al importar.</span>
            </div>}
            {permiso && <PermisoEnLote soloDar count={c.excluidos.sin_permiso} onClose={() => setPermiso(false)} onListo={() => { setPermiso(false); setTick((x) => x + 1); onCambio(); }}
              ids={() => todosSinPermiso(pedido)} />}
            {c.repetidos > 0 && <div className="muted">{n(c.repetidos)} {c.repetidos === 1 ? 'contacto tiene' : 'contactos tienen'} el mismo mail que otro: a cada mail le llega uno solo.</div>}
            {c.muestra.length > 0 ? (
              <div className="table-wrap" style={{ maxHeight: 320, overflow: 'auto' }}>
                <table className="grid">
                  <thead><tr>
                    <ThCol col="contacto" orden={ordenM} onOrden={setOrdenM}>Contacto</ThCol><ThCol col="email" orden={ordenM} onOrden={setOrdenM}>Email</ThCol>
                    <ThCol col="empresa" orden={ordenM} onOrden={setOrdenM}>Empresa</ThCol>{tipo === 'fijo' && puede && <th className="nosort" />}
                  </tr></thead>
                  <tbody>
                    {muestra.map((m) => (
                      <tr key={m.id}>
                        <td><Link to={recordUrl('contact', m.id)} target="_blank">{m.name || '(sin nombre)'}</Link></td>
                        <td>{m.email ?? '—'}</td>
                        <td>{m.empresa ?? '—'}</td>
                        {tipo === 'fijo' && puede && <td><button className="btn sm ghost danger" onClick={() => quitar(m.id)}>Quitar</button></td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <div className="muted">Nadie{ver === 'entra' ? ' entra todavía' : ''}.</div>}
            {c.muestra.length >= 50 && <div className="muted">Se ven los primeros 50.</div>}
          </>}
        </div>
      </div>
    </Modal>
  );
}

// «Agregar a una lista» de la barra de selección de Contactos: a una lista fija que ya existe o a una nueva.
export function AgregarALista({ count, ids, onClose, onListo }: { count: number; ids: () => Promise<number[]>; onClose: () => void; onListo: () => void }) {
  const toast = useToast();
  const res = useAsync(() => http<{ segmentos: Segmento[] }>('GET', '/marketing/segmentos'), []);
  const fijas = (res.data?.segmentos ?? []).filter((s) => s.tipo === 'fijo');
  const [elegida, setElegida] = useState('');
  const [nueva, setNueva] = useState('');
  const [progreso, setProgreso] = useState('');
  const ir = async () => {
    try {
      let id = Number(elegida);
      if (!id) id = (await http<Segmento>('POST', '/marketing/segmentos', { nombre: nueva, tipo: 'fijo', exclusiones: { internos: true } })).id;
      const todos = await ids();
      let agregados = 0; let ya = 0;
      for (let i = 0; i < todos.length; i += 1000) {
        setProgreso(`${n(Math.min(i + 1000, todos.length))} de ${n(todos.length)}…`);
        const r = await http<{ agregados: number; ya_estaban: number }>('POST', `/marketing/segmentos/${id}/contactos`, { ids: todos.slice(i, i + 1000) });
        agregados += r.agregados; ya += r.ya_estaban;
      }
      toast(`${n(agregados)} agregados a la lista${ya ? `, ${n(ya)} ya estaban` : ''}`);
      onListo();
    } catch (e) { setProgreso(''); toast((e as Error).message, true); }
  };
  return (
    <Modal title={`Agregar ${n(count)} a una lista`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancelar</button>
      <button className="btn primary" disabled={!!progreso || (elegida === 'nueva' ? !nueva.trim() : !elegida)} onClick={ir}>{progreso || 'Agregar'}</button>
    </>}>
      {!res.data && !res.error && <Cargando chico />}
      {res.error && <div className="muted">{res.error}</div>}
      {res.data && <>
        <label className="field">Lista fija
          <Select className="input" value={elegida} onChange={(e) => setElegida(e.target.value)}>
            <option value="">Elegir…</option>
            {fijas.map((s) => <option key={s.id} value={s.id}>{s.nombre} ({n(s.miembros)})</option>)}
            <option value="nueva">+ Lista nueva</option>
          </Select>
        </label>
        {elegida === 'nueva' && <label className="field">Nombre de la lista nueva<input className="input" autoFocus value={nueva} onChange={(e) => setNueva(e.target.value)} /></label>}
        <p className="small muted" style={{ margin: 0 }}>Estar en una lista no da permiso: al mandar quedan afuera los que no tienen permiso, el tema o están en la supresión.</p>
      </>}
    </Modal>
  );
}
