import { useState } from 'react';
import { http, qs, recordUrl, useMeta, useToast, propsOf, propOf, stageOf, faltanObligatorias, OBJECTS, Icon, type Filter, type ObjectType, type Property } from '../lib';
import { useProtegerSalida, useCierreAlta, Modal, PropertyInput, StageSelect, userOption } from '../components';
import { Select } from '../Select';
import { AgregarALista } from './Segmentos';
import { veEmailMarketing } from './EmailMarketing';
import { PermisoEnLote } from './PermisoLote';

// Acciones masivas, como la barra de selección de HubSpot: Asignar, Editar, Crear tareas y Borrar, en la tabla y en el
// tablero. Con «Seleccionar los N» se trabaja sobre todo lo filtrado (no solo la página). Se manda de a 200 y, al final,
// se informa cuántos se hicieron y cuáles no y por qué (un negocio sin el dato que pide la etapa no frena al resto).

export type Selection = { ids: Set<number>; all: boolean };
type Failed = { id: number; name?: string; error: string };
type Resultado = {
  verb: string; body: Record<string, unknown>; done: number; failed: Failed[];
  borrados: number[]; sinConfirmar: number[]; pendientes: number[]; error?: string;
};
type Kind = '' | 'assign' | 'edit' | 'tasks' | 'result' | 'lista' | 'permiso';

export function BulkBar({ type, sel, total, query, onClear, onSelectAll, onDone }: {
  type: ObjectType; sel: Selection; total?: number; query: { q?: string; groups?: Filter[][]; pipeline?: string; closed_days?: number };
  onClear: () => void; onSelectAll?: () => void; onDone: () => void;
}) {
  const { meta } = useMeta();
  const toast = useToast();
  const [show, setShow] = useState<Kind>('');
  const [progress, setProgress] = useState<string>('');
  useProtegerSalida(false, !!progress);
  const [result, setResult] = useState<Resultado | null>(null);
  const count = sel.all && total != null ? total : sel.ids.size;
  const word = count === 1 ? OBJECTS[type].single.toLowerCase() : OBJECTS[type].plural.toLowerCase();

  const ids = async () => {
    if (!sel.all) return [...sel.ids];
    const tablero = type === 'deal' && query.closed_days != null;
    const ruta = tablero ? '/board' : `/records/${type}/ids`;
    const { ids } = await http<{ ids: number[] }>('GET', ruta + qs({
      ...query, groups: query.groups?.length ? query.groups : undefined, ids: tablero ? 1 : undefined,
    }));
    if (ids.length !== total || new Set(ids).size !== total) {
      throw new Error('La selección cambió. Actualizá la vista y revisá la cantidad antes de continuar.');
    }
    return ids;
  };

  // Un lote sin respuesta pudo haberse aplicado. Nunca reenviarlo al continuar con el resto.
  const run = async (verb: string, body: Record<string, unknown>, anterior?: Resultado) => {
    if (progress) return;
    setShow('');
    setProgress('Preparando la selección…');
    let all: number[];
    try { all = anterior?.pendientes ?? await ids(); }
    catch (e) {
      setProgress('');
      toast(`No se inició la operación. ${(e as Error).message}`, true);
      return;
    }
    const resumen: Resultado = {
      verb, body, done: anterior?.done ?? 0, failed: [...(anterior?.failed ?? [])],
      borrados: [...(anterior?.borrados ?? [])], sinConfirmar: [...(anterior?.sinConfirmar ?? [])], pendientes: [],
    };
    for (let i = 0; i < all.length; i += 200) {
      const lote = all.slice(i, i + 200);
      setProgress(`Procesando ${i + 1}–${i + lote.length} de ${all.length.toLocaleString('es-AR')}…`);
      try {
        const r = await http<{ updated?: number; tasks?: number; archived?: number; failed: Failed[] }>('POST', `/records/${type}/batch`, { ids: lote, ...body });
        const listos = (r.updated ?? 0) + (r.tasks ?? 0) + (r.archived ?? 0);
        if (!Array.isArray(r.failed) || listos + r.failed.length !== lote.length) throw new Error('La respuesta del Hub está incompleta.');
        resumen.done += listos;
        resumen.failed.push(...r.failed);
        if (body.archive) {
          const errores = new Set(r.failed.map((f) => f.id));
          resumen.borrados.push(...lote.filter((id) => !errores.has(id)));
        }
      } catch (e) {
        const cancelado = (e as { data?: { cancelado?: boolean } }).data?.cancelado;
        if (!cancelado) resumen.sinConfirmar.push(...lote);
        resumen.pendientes = all.slice(cancelado ? i : i + lote.length);
        resumen.error = cancelado ? 'Cancelaste la operación. Se detuvo el envío.' : (e as Error).message;
        break;
      }
    }
    setProgress('');
    if (resumen.borrados.length || resumen.failed.length || resumen.sinConfirmar.length || resumen.pendientes.length) {
      setResult(resumen);
      setShow('result');
    } else toast(`${verb}: ${resumen.done.toLocaleString('es-AR')} listos`);
    onDone();
  };

  if (show === 'result' && result) {
    const cerrar = () => { setShow(''); setResult(null); };
    return (
      <Modal title={result.verb} onClose={cerrar} footer={<>
        <button className="btn" onClick={cerrar}>Cerrar</button>
        {!!result.pendientes.length && <button className="btn primary" onClick={() => run(result.verb, result.body, result)}>
          Enviar solo los {result.pendientes.length.toLocaleString('es-AR')} pendientes
        </button>}
      </>}>
        <strong>{result.done.toLocaleString('es-AR')} confirmados · {result.failed.length} con error · {result.sinConfirmar.length} sin confirmar · {result.pendientes.length} sin enviar</strong>
        {result.error && <div role="alert" className="aviso warn">{result.error}</div>}
        {!!result.borrados.length && <FichasBorradas type={type} ids={result.borrados} />}
        {!!result.sinConfirmar.length && <details>
          <summary>Revisar los registros sin confirmación</summary>
          <p>El Hub pudo haber aplicado estos cambios. Revisalos antes de repetir la acción. Al continuar se envían únicamente los pendientes.</p>
          <div className="row wrap">{result.sinConfirmar.map((id) =>
            <a key={id} href={recordUrl(type, id)} target="_blank" rel="noopener noreferrer">#{id}</a>)}</div>
        </details>}
        {!!result.failed.length && <div className="stack" style={{ gap: 4 }}>
          {result.failed.map((f) => <div key={f.id} className="small"><b>{f.name ?? f.id}</b>: {f.error}</div>)}
        </div>}
      </Modal>
    );
  }
  if (progress) return <Modal title="Operación en curso">
    <div role="status">{progress}</div>
    <p className="small muted">Esperá a que termine para revisar el resultado.</p>
  </Modal>;
  if (!count || (sel.all && total == null)) return null;
  if (meta.real_user || meta.me.role === 'viewer') return (
    <div className="bulkbar">
      <b>{count.toLocaleString('es-AR')} {word} · Solo lectura</b>
      <button className="btn sm ghost" onClick={onClear}>Deseleccionar</button>
    </div>
  );
  return (
    <div className="bulkbar">
      <b>{count.toLocaleString('es-AR')} {word} seleccionados</b>
      {!sel.all && onSelectAll && total != null && total > sel.ids.size && (
        <button className="btn sm ghost" onClick={onSelectAll}>Seleccionar los {total.toLocaleString('es-AR')}</button>
      )}
      <>
        {propOf(meta, type, 'owner_id') && <button className="btn sm" onClick={() => setShow('assign')}>Asignar</button>}
        <button className="btn sm" onClick={() => setShow('edit')}>Editar</button>
        <button className="btn sm" onClick={() => setShow('tasks')}>Crear tareas</button>
        {type === 'contact' && veEmailMarketing(meta.me) && meta.me.role !== 'viewer' && <button className="btn sm" onClick={() => setShow('lista')}>Agregar a una lista</button>}
        {type === 'contact' && veEmailMarketing(meta.me) && meta.me.role !== 'viewer' && <button className="btn sm" onClick={() => setShow('permiso')}>Permiso de marketing</button>}
        {['admin', 'manager'].includes(meta.me.role) && (
          <button className="btn sm danger" onClick={() => {
            if (confirm(`¿Borrar ${count.toLocaleString('es-AR')} ${word}? Se pueden restaurar desde la ficha.`)) run('Borrados', { archive: true });
          }}><Icon name="trash" size={14} />Borrar</button>
        )}
        <button className="btn sm ghost" onClick={onClear}>Deseleccionar</button>
      </>
      {show === 'assign' && <AssignModal label={type === 'order' ? 'Comercial' : 'Propietario'} count={count} onClose={() => setShow('')} onSave={(owner) => run('Asignados', { props: { owner_id: owner } })} />}
      {show === 'edit' && <BulkEdit type={type} count={count} onClose={() => setShow('')} onSave={(props) => run('Actualizados', { props })} />}
      {show === 'tasks' && <TasksModal type={type} count={count} onClose={() => setShow('')} onSave={(task) => run('Tareas creadas', { task })} />}
      {show === 'permiso' && <PermisoEnLote count={count} ids={ids} onClose={() => setShow('')} onListo={() => { setShow(''); onDone(); }} />}
      {show === 'lista' && <AgregarALista count={count} ids={ids} onClose={() => setShow('')} onListo={() => { setShow(''); onClear(); }} />}
    </div>
  );
}

function FichasBorradas({ type, ids }: { type: ObjectType; ids: number[] }) {
  const [limite, setLimite] = useState(50);
  return <details open>
    <summary>Fichas borradas ({ids.length.toLocaleString('es-AR')})</summary>
    <p>Para recuperar un registro, abrí su ficha en otra pestaña y elegí «Restaurar».</p>
    <div className="row wrap">
      {ids.slice(0, limite).map((id) => <a key={id} href={recordUrl(type, id)} target="_blank" rel="noopener noreferrer">#{id}</a>)}
      {ids.length > limite && <button className="btn sm" onClick={() => setLimite((n) => n + 50)}>Ver más</button>}
    </div>
  </details>;
}

function AssignModal({ label, count, onClose, onSave }: { label: string; count: number; onClose: () => void; onSave: (owner: number | null) => void }) {
  const { meta } = useMeta();
  const [owner, setOwner] = useState<string>(String(meta.me.id));
  const cerrar = useCierreAlta(owner, false, onClose);
  return (
    <Modal title={`Asignar ${count.toLocaleString('es-AR')}`} onClose={cerrar} footer={<>
      <button className="btn" onClick={cerrar}>Cancelar</button>
      <button className="btn primary" onClick={() => onSave(owner ? Number(owner) : null)}>Asignar</button>
    </>}>
      <label className="field">{label}
        <Select className="input" value={owner} onChange={(e) => setOwner(e.target.value)} autoFocus>
          <option value="">Sin asignar</option>
          {meta.users.filter((u) => u.active).map((u) => <option key={u.id} value={u.id}>{userOption(u, u.id === meta.me.id ? ' (yo)' : '')}</option>)}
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
  const ready = value != null && String(value).trim() !== '' && needs.every((n) => extra[n.name] != null && extra[n.name] !== '');
  const cerrar = useCierreAlta({ prop, value, extra }, false, onClose);
  return (
    <Modal title={`Editar ${count.toLocaleString('es-AR')}`} onClose={cerrar} footer={<>
      <button className="btn" onClick={cerrar}>Cancelar</button>
      {!p.required && prop !== 'dealstage' && <button className="btn danger" onClick={() => {
        if (confirm(`¿Vaciar «${p.label}» en ${count} registros?`)) onSave({ [prop]: null });
      }}>Vaciar campo</button>}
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
  const cerrar = useCierreAlta(f, false, onClose);
  return (
    <Modal title={`Crear una tarea en cada uno (${count.toLocaleString('es-AR')})`} onClose={cerrar} footer={<>
      <button className="btn" onClick={cerrar}>Cancelar</button>
      <button className="btn primary" disabled={!f.subject.trim() || !f.due} onClick={() => onSave({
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
