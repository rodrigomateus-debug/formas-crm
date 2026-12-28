import { useState } from 'react';
import { http, qs, useMeta, useToast, soloMira, propsOf, propOf, stageOf, faltanObligatorias, OBJECTS, Icon, esMarketing, propietariosPosibles, type Filter, type ObjectType, type Property } from '../lib';
import { Modal, PropertyInput, StageSelect, userOption } from '../components';
import { Select } from '../Select';
import { AgregarALista } from './Segmentos';
import { armaSecuencias, SumarASecuencia } from './SecuenciaSumar';
import { veEmailMarketing } from './EmailMarketing';
import { PermisoEnLote } from './PermisoLote';

// Acciones masivas, como la barra de selección de HubSpot: Asignar, Editar, Crear tareas y Borrar, en la tabla y en el
// tablero. Con «Seleccionar los N» se trabaja sobre todo lo filtrado (no solo la página). Se manda de a 200 y, al final,
// se informa cuántos se hicieron y cuáles no y por qué (un negocio sin el dato que pide la etapa no frena al resto).

export type Selection = { ids: Set<number>; all: boolean };
type Failed = { id: number; name?: string; error: string };
type Resultado = { verb: string; body: Record<string, unknown>; done: number; failed: Failed[]; sinConfirmar: number[]; pendientes: number[]; error?: string };
type Kind = '' | 'assign' | 'edit' | 'tasks' | 'result' | 'lista' | 'permiso' | 'secuencia';

export function BulkBar({ type, sel, total, query, onClear, onSelectAll, onDone }: {
  type: ObjectType; sel: Selection; total?: number; query: { q?: string; groups?: Filter[][]; pipeline?: string; closed_days?: number };
  onClear: () => void; onSelectAll?: () => void; onDone: () => void;
}) {
  const { meta } = useMeta();
  const toast = useToast();
  const [show, setShow] = useState<Kind>('');
  const [progress, setProgress] = useState<string>('');
  const [result, setResult] = useState<Resultado | null>(null);
  const count = sel.all && total != null ? total : sel.ids.size;
  const word = count === 1 ? OBJECTS[type].single.toLowerCase() : OBJECTS[type].plural.toLowerCase();

  // En el tablero de negocios, «todos» son los mismos que muestran las columnas: mismo embudo y mismo corte de cerrados
  // (GET /board?ids=1). En la tabla, lo filtrado (GET /records/:type/ids).
  const ids = async () => {
    if (!sel.all) return [...sel.ids];
    const groups = query.groups?.length ? query.groups : undefined;
    if (type === 'deal' && query.pipeline) {
      return (await http<{ ids: number[] }>('GET', `/board${qs({ q: query.q, groups, pipeline: query.pipeline, closed_days: query.closed_days, ids: 1 })}`)).ids;
    }
    return (await http<{ ids: number[] }>('GET', `/records/${type}/ids${qs({ q: query.q, groups, por_producto: type === 'order' && query.q ? 1 : undefined })}`)).ids;
  };

  // Se manda de a 200. Si un lote no contesta (la base con mucha carga, se cortó la conexión), se frena: ese lote queda
  // «sin confirmar» (pudo haberse aplicado o no) y el resto, pendiente. «Continuar» manda solo los pendientes, así no se
  // repite lo hecho (por ejemplo, tareas creadas dos veces).
  const run = async (verb: string, body: Record<string, unknown>, anterior?: Resultado) => {
    if (progress) return;
    setShow('');
    setResult(null);
    let all: number[];
    try { all = anterior ? anterior.pendientes : await ids(); }
    catch (e) { toast((e as Error).message, true); return; }
    const r0: Resultado = { verb, body, done: anterior?.done ?? 0, failed: [...(anterior?.failed ?? [])], sinConfirmar: [...(anterior?.sinConfirmar ?? [])], pendientes: [] };
    for (let i = 0; i < all.length; i += 200) {
      const lote = all.slice(i, i + 200);
      setProgress(`${verb}: ${Math.min(i + 200, all.length).toLocaleString('es-AR')} de ${all.length.toLocaleString('es-AR')}…`);
      try {
        const r = await http<{ updated?: number; tasks?: number; archived?: number; failed: Failed[] }>('POST', `/records/${type}/batch`, { ids: lote, ...body });
        r0.done += (r.updated ?? 0) + (r.tasks ?? 0) + (r.archived ?? 0);
        r0.failed.push(...(r.failed ?? []));
      } catch (e) {
        r0.error = (e as Error).message;
        // Si se canceló la confirmación que pide el Hub, ese lote no se aplicó: queda con los pendientes.
        if ((e as Error & { data?: { cancelado?: boolean } }).data?.cancelado) r0.pendientes = all.slice(i);
        else { r0.sinConfirmar.push(...lote); r0.pendientes = all.slice(i + 200); }
        break;
      }
    }
    setProgress('');
    if (r0.failed.length || r0.error || r0.sinConfirmar.length) { setResult(r0); setShow('result'); }
    else toast(`${verb}: ${r0.done.toLocaleString('es-AR')} listos`);
    onDone();
  };

  const cerrarResultado = () => { setShow(''); setResult(null); };
  const n = (x: number) => x.toLocaleString('es-AR');
  const resultado = show === 'result' && result && (
    <Modal title={`${result.verb}: ${n(result.done)} listos${result.failed.length ? `, ${n(result.failed.length)} no` : ''}${result.pendientes.length ? `, faltan ${n(result.pendientes.length)}` : ''}`} onClose={cerrarResultado}
      footer={<>
        <span className="grow" />
        <button className={`btn${result.pendientes.length ? '' : ' primary'}`} onClick={cerrarResultado}>{result.pendientes.length ? 'Dejar así' : 'Entendido'}</button>
        {result.pendientes.length > 0 && <button className="btn primary" disabled={!!progress} onClick={() => run(result.verb, result.body, result)}>Continuar con los {n(result.pendientes.length)} que faltan</button>}
      </>}>
      {result.error && <div className="aviso bad" role="alert">Se frenó a mitad de camino: {result.error}</div>}
      {result.sinConfirmar.length > 0 && <p className="small" style={{ margin: 0 }}>
        <b>{n(result.sinConfirmar.length)} sin confirmar:</b> el Hub no llegó a contestar si se aplicaron. No se vuelven a mandar al continuar; revisalos en la lista antes de repetirlos a mano.
      </p>}
      {result.failed.length > 0 && <>
        <p className="muted small" style={{ margin: 0 }}>Estos no se cambiaron:</p>
        <div className="stack" style={{ gap: 4, maxHeight: 360, overflow: 'auto' }}>
          {result.failed.slice(0, 100).map((f) => <div key={f.id} className="small"><b>{f.name ?? f.id}</b>: {f.error}</div>)}
          {result.failed.length > 100 && <div className="small muted">y {n(result.failed.length - 100)} más.</div>}
        </div>
      </>}
    </Modal>
  );
  // Sin selección, solo queda a la vista el resultado de la última operación (si hay).
  if (!count && !progress) return resultado || null;
  if (soloMira(meta)) return (
    <div className="bulkbar">
      <b>{count.toLocaleString('es-AR')} {word} · Solo para mirar</b>
      <button className="btn sm ghost" onClick={onClear}>Deseleccionar</button>
    </div>
  );
  return (
    <div className="bulkbar">
      <b>{count.toLocaleString('es-AR')} {word} seleccionados</b>
      {!sel.all && onSelectAll && total != null && total > sel.ids.size && (
        <button className="btn sm ghost" onClick={onSelectAll}>Seleccionar los {total.toLocaleString('es-AR')}</button>
      )}
      {progress ? <span className="small muted">{progress}</span> : <>
        {propOf(meta, type, 'owner_id') && <button className="btn sm" onClick={() => setShow('assign')}>Asignar</button>}
        <button className="btn sm" onClick={() => setShow('edit')}>Editar</button>
        <button className="btn sm" onClick={() => setShow('tasks')}>Crear tareas</button>
        {type === 'contact' && armaSecuencias(meta.me) && <button className="btn sm" onClick={() => setShow('secuencia')}>Sumar a una secuencia</button>}
        {type === 'contact' && veEmailMarketing(meta.me) && meta.me.role !== 'viewer' && <button className="btn sm" onClick={() => setShow('lista')}>Agregar a una lista</button>}
        {type === 'contact' && veEmailMarketing(meta.me) && meta.me.role !== 'viewer' && <button className="btn sm" onClick={() => setShow('permiso')}>Permiso de marketing</button>}
        {/* Admin y manager borran todo; el resto, en Negocios y Pedidos, lo que creó (los demás vuelven con el motivo). */}
        {(['admin', 'manager'].includes(meta.me.role) || ((type === 'deal' || type === 'order') && meta.me.role !== 'viewer' && !meta.real_user)) && (
          <button className="btn sm danger" onClick={() => {
            if (confirm(`¿Borrar ${count.toLocaleString('es-AR')} ${word}? Se pueden restaurar desde la ficha.`)) run('Borrados', { archive: true });
          }}><Icon name="trash" size={14} />Borrar</button>
        )}
        <button className="btn sm ghost" onClick={onClear}>Deseleccionar</button>
      </>}
      {show === 'assign' && <AssignModal label={type === 'order' ? 'Comercial' : 'Propietario'} count={count} onClose={() => setShow('')} onSave={(owner) => run('Asignados', { props: { owner_id: owner } })} />}
      {show === 'edit' && <BulkEdit type={type} count={count} onClose={() => setShow('')} onSave={(props) => run('Actualizados', { props })} />}
      {show === 'tasks' && <TasksModal type={type} count={count} onClose={() => setShow('')} onSave={(task) => run('Tareas creadas', { task })} />}
      {show === 'permiso' && <PermisoEnLote count={count} ids={ids} onClose={() => setShow('')} onListo={() => { setShow(''); onDone(); }} />}
      {show === 'secuencia' && <SumarASecuencia count={count} ids={ids} onClose={() => setShow('')} onListo={() => { setShow(''); onClear(); }} />}
      {show === 'lista' && <AgregarALista count={count} ids={ids} onClose={() => setShow('')} onListo={() => { setShow(''); onClear(); }} />}
      {resultado}
    </div>
  );
}

function AssignModal({ label, count, onClose, onSave }: { label: string; count: number; onClose: () => void; onSave: (owner: number | null) => void }) {
  const { meta } = useMeta();
  const [owner, setOwner] = useState<string>(String(meta.me.id));
  return (
    <Modal title={`Asignar ${count.toLocaleString('es-AR')}`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancelar</button>
      <button className="btn primary" onClick={() => onSave(owner ? Number(owner) : null)}>Asignar</button>
    </>}>
      <label className="field">{label}
        <Select className="input" value={owner} onChange={(e) => setOwner(e.target.value)} autoFocus>
          <option value="">Sin asignar</option>
          {meta.users.filter((u) => u.active && (!esMarketing(meta.me) || propietariosPosibles(meta)!.has(u.id))).map((u) => <option key={u.id} value={u.id}>{userOption(u, u.id === meta.me.id ? ' (yo)' : '')}</option>)}
        </Select>
      </label>
    </Modal>
  );
}

// Editar una propiedad para todos. Si es la etapa de negocios, pide de una vez lo que esa etapa exige para entrar.
function BulkEdit({ type, count, onClose, onSave }: { type: ObjectType; count: number; onClose: () => void; onSave: (props: Record<string, unknown>) => void }) {
  const { meta } = useMeta();
  const editable = propsOf(meta, type).filter((p) => !p.read_only && !['name', 'dealname', 'email', 'hs_order_name', 'pipeline'].includes(p.name));
  const [prop, setProp] = useState(editable.find((p) => p.name === (type === 'deal' ? 'dealstage' : 'lifecyclestage'))?.name ?? editable[0].name);
  const [value, setValue] = useState<any>(null);
  const [extra, setExtra] = useState<Record<string, unknown>>({});
  const p = editable.find((x) => x.name === prop)!;
  const stage = type === 'deal' && prop === 'dealstage' && value ? stageOf(meta, value)?.stage : undefined;
  const needs = stage ? faltanObligatorias(stage, {}).map((n) => propOf(meta, 'deal', n)).filter(Boolean) as Property[] : [];
  const ready = value != null && value !== '' ? needs.every((n) => extra[n.name] != null && extra[n.name] !== '') : true;
  return (
    <Modal title={`Editar ${count.toLocaleString('es-AR')}`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancelar</button>
      <button className="btn primary" disabled={!ready} onClick={() => onSave({ [prop]: value, ...extra })}>Actualizar</button>
    </>}>
      <label className="field">Propiedad
        <Select className="input" value={prop} onChange={(e) => { setProp(e.target.value); setValue(null); setExtra({}); }}>
          {editable.map((x) => <option key={x.name} value={x.name}>{x.label}</option>)}
        </Select>
      </label>
      <label className="field">Nuevo valor
        {prop === 'dealstage' ? <StageSelect value={value ?? ''} onChange={(v) => { setValue(v); setExtra({}); }} /> : <PropertyInput prop={p} type={type} value={value} onChange={setValue} />}
      </label>
      {needs.length > 0 && <p className="muted small" style={{ margin: 0 }}>Para pasar a «{stage!.label}» hay que completar:</p>}
      {needs.map((n) => (
        <label key={n.name} className="field">{n.label} *<PropertyInput prop={n} type="deal" value={extra[n.name]} onChange={(v) => setExtra((x) => ({ ...x, [n.name]: v }))} /></label>
      ))}
      {prop === 'dealstage' && <p className="muted small" style={{ margin: 0 }}>Si a alguno no se lo puede mover (por las reglas del pipeline), te lo muestro al final y el resto se mueve igual.</p>}
    </Modal>
  );
}

function TasksModal({ type, count, onClose, onSave }: { type: ObjectType; count: number; onClose: () => void; onSave: (task: Record<string, unknown>) => void }) {
  const tomorrow = new Date(Date.now() + 86_400_000);
  const [f, setF] = useState({ subject: `Seguimiento: {nombre}`, due: tomorrow.toISOString().slice(0, 10), task_type: 'todo', priority: 'none', owner: 'record', body: '' });
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));
  return (
    <Modal title={`Crear una tarea en cada uno (${count.toLocaleString('es-AR')})`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancelar</button>
      <button className="btn primary" disabled={!f.subject.trim()} onClick={() => onSave({
        subject: f.subject, due_at: new Date(`${f.due}T10:00:00`).toISOString(), task_type: f.task_type, priority: f.priority, owner: f.owner, body: f.body,
      })}>Crear tareas</button>
    </>}>
      <label className="field">Título<input className="input" value={f.subject} onChange={(e) => set('subject', e.target.value)} autoFocus /></label>
      <p className="muted small" style={{ margin: 0 }}>{'{nombre}'} se reemplaza por el nombre de cada {OBJECTS[type].single.toLowerCase()}.</p>
      <div className="row wrap">
        <label className="field" style={{ flex: 1 }}>Vence<input className="input" type="date" value={f.due} onChange={(e) => set('due', e.target.value)} /></label>
        <label className="field" style={{ flex: 1 }}>Tipo
          <Select className="input" value={f.task_type} onChange={(e) => set('task_type', e.target.value)}>
            <option value="todo">Por hacer</option><option value="call">Llamada</option><option value="email">Mail</option>
          </Select>
        </label>
        <label className="field" style={{ flex: 1 }}>Prioridad
          <Select className="input" value={f.priority} onChange={(e) => set('priority', e.target.value)}>
            <option value="none">Sin prioridad</option><option value="low">Baja</option><option value="medium">Media</option><option value="high">Alta</option>
          </Select>
        </label>
      </div>
      <label className="field">Responsable
        <Select className="input" value={f.owner} onChange={(e) => set('owner', e.target.value)}>
          <option value="record">El propietario de cada registro</option><option value="me">Yo</option>
        </Select>
      </label>
      <label className="field">Notas<textarea className="input" value={f.body} onChange={(e) => set('body', e.target.value)} /></label>
    </Modal>
  );
}
