import { createPortal } from 'react-dom';
import { Modal } from './components';
import { cuantasPiezas, NOMBRE_DATO_KIT, pisaPiezas } from '../../src/worker/kitsRegla';

// Antes de cambiar desde el original un dato en el que las piezas no coinciden (kitsRegla.ts): cuál tiene cada una y a qué pasan.
export interface PreguntaDePiezas { campo: string; nombre: string; piezas: Array<{ id: string; nombre: string; valor: string }>; nuevo: string; responder: () => void }

// `texto`: cómo se lee un valor (la empresa o el día); vacío, sin dato. Devuelve null si no hay nada que preguntar.
export function preguntaDePiezas(a: { nombre: string }, piezas: Array<{ task_id: string; nombre: string }>, campo: string, valor: unknown,
  texto: (v: string | null) => string, responder: () => void): PreguntaDePiezas | null {
  if (!NOMBRE_DATO_KIT[campo]) return null;
  const de = (p: object) => (p as Record<string, string | null>)[campo] || null;
  const filas = piezas.map((p) => ({ id: p.task_id, nombre: p.nombre, valor: texto(de(p)) }));
  const nuevo = texto((valor as string) || null);
  // Las opciones se comparan por su nombre (la misma empresa puede estar dos veces en la lista); las fechas, enteras.
  const pisa = campo === 'proveedor' || campo === 'impresor' ? pisaPiezas(filas.map((f) => f.valor), nuevo)
    : pisaPiezas(piezas.map((p) => de(p)?.slice(0, 10) ?? ''), String(valor ?? '').slice(0, 10));
  return pisa ? { campo, nombre: a.nombre, piezas: filas, nuevo, responder } : null;
}

export function VentanaPiezas({ p, onCerrar }: { p: PreguntaDePiezas; onCerrar: () => void }) {
  const dato = NOMBRE_DATO_KIT[p.campo];
  return createPortal(<div className="ventana-boceto" onClick={(e) => e.stopPropagation()}>
    <Modal title={`¿Cambiar ${cuantasPiezas(p.piezas.length)}?`} onClose={onCerrar} footer={<>
      <button type="button" className="btn" onClick={onCerrar}>Cancelar</button>
      <button type="button" className="btn primary" onClick={() => { onCerrar(); p.responder(); }}>Cambiar {cuantasPiezas(p.piezas.length)}</button></>}>
      <p style={{ margin: 0 }}>{p.nuevo ? <>{p.nombre}: el {dato} pasa a <b>{p.nuevo}</b> en todas.</> : <>{p.nombre}: se borra el {dato} de todas.</>} Hoy tienen:</p>
      <dl className="piezas-hoy">{p.piezas.map((x) => <div key={x.id}><dt>{x.nombre}</dt><dd className={x.valor ? undefined : 'muted'}>{x.valor || 'Sin dato'}</dd></div>)}</dl>
      <p className="muted small" style={{ margin: 0 }}>Para cambiar una sola, hacelo en el renglón de esa pieza.</p>
    </Modal></div>, document.body);
}
