import { lazy, Suspense, useState } from 'react';
import { createPortal } from 'react-dom';
import { Modal } from './components';
import { fmtDate, Icon } from './lib';
import { importarConRecarga } from './recargaVersion';
import { ESPERA_BOCETO, iconoBoceto, NOMBRE_BOCETO, preguntaBoceto, type Boceto, type BocetosSueltos, type EligeBoceto, type MarcaBoceto } from '../../src/worker/bocetoRegla';

// El boceto de cada producto en Producción, aparte del estado (docs/PRODUCCION.md, «El boceto va aparte del estado»): la marca
// debajo del nombre y la ventana que pregunta cómo está, al tocar la marca o al cambiar un estado que lo necesita.

export interface ConBoceto { estado: string; piezas?: number; boceto?: Boceto | null; boceto_id?: number; boceto_archivo?: boolean; boceto_por?: { quien: string | null; at: string } }
// `archivo`: el boceto sale de uno cargado en el pedido; 'algunos', en lote.
interface Pregunta { texto: string; estado?: string; actual?: Boceto | null; archivo?: boolean | 'algunos' }
export type PreguntaDeBoceto = Pregunta & ({ motivo: 'marcar'; responder: (b: EligeBoceto | null) => void } | { motivo: 'avanza' | 'imprimir'; responder: (b: MarcaBoceto) => void })

// Lo primero que hay que preguntar entre los artículos que cambian a `estado` (lo más importante: si se aprueba la impresión).
export function quePreguntar(arts: ConBoceto[], estado: string): 'imprimir' | 'avanza' | null {
  const ps = arts.filter((a) => !a.piezas).map((a) => preguntaBoceto(a.estado, estado, a.boceto));
  return ps.includes('imprimir') ? 'imprimir' : ps.includes('avanza') ? 'avanza' : null;
}

// Si el boceto de esos artículos sale de uno cargado en el pedido: todos, algunos o ninguno.
export const conArchivo = (arts: ConBoceto[]): boolean | 'algunos' => { const n = arts.filter((a) => a.boceto_archivo).length; return n > 0 && (n === arts.length || 'algunos'); };

const AYUDA: Record<Boceto, string> = {
  falta: 'Todavía falta el boceto', para_aprobar: 'El boceto cargado en el pedido está para aprobar: hay que corregirlo', esperando_cliente: 'Se le mandó al cliente y todavía no aprobó esta versión', aprobado: 'El boceto está aprobado',
  no_lleva: 'No lleva boceto', sin_dato: 'Está en el impresor y no se sabe si tiene el boceto',
};
// En «boceto pendiente» el estado ya dice que falta: ahí no se repite.
export function ChipBoceto({ a, onClick }: { a: ConBoceto; onClick?: () => void }) {
  const b = a.boceto;
  if (!b || (b === 'falta' && a.estado === ESPERA_BOCETO)) return null;
  const quien = a.boceto_por ? `. Lo marcó ${a.boceto_por.quien ?? 'alguien de Producción'} el ${fmtDate(a.boceto_por.at)}` : '';
  const title = `${AYUDA[b]}${quien}.${onClick ? ' Clic para cambiarlo.' : ''}`;
  const cls = `prod-boceto ${b}`;
  return onClick ? <button type="button" className={cls} title={title} onClick={(e) => { e.stopPropagation(); onClick(); }}>{NOMBRE_BOCETO[b]}</button>
    : <span className={cls} title={title}>{NOMBRE_BOCETO[b]}</span>;
}

// El iconito de bocetos (28/12/2026; la regla está en bocetoRegla.ts): verde, el producto tiene un boceto asignado; naranja, no
// tiene y el PDV tiene alguno sin asignar; si no, nada. Dice si hay archivo; si está aprobado lo dice la marca de al lado. El color
// no va solo: el texto está al pasar el mouse y para el lector de pantalla. Tocarlo abre el boceto o los que faltan asignar.
// `arts`: el producto (con talles, todos) o, en la fila del PDV, sus artículos; ahí solo avisa que hay sin asignar.
const Ventana = lazy(importarConRecarga(() => import('./pages/BocetosSinAsignar')));
export function IconoBoceto({ arts, p, delPdv, fijo }: { arts: ConBoceto[]; p: { record_id: number | null; bocetos_sin_asignar?: BocetosSueltos | null }; delPdv?: boolean; fijo?: boolean }) {
  const [abierto, setAbierto] = useState(false);
  const sueltos = p.bocetos_sin_asignar, cuales = arts.map((a) => iconoBoceto(a, sueltos));
  const cual = !delPdv && cuales.includes('asignado') ? 'asignado' : cuales.includes('sin_asignar') ? 'sin_asignar' : null;
  if (!cual || !p.record_id) return null;
  const hay = sueltos?.total === 1 ? 'un boceto sin asignar' : `${sueltos?.total} bocetos sin asignar`;
  const texto = cual === 'asignado' ? 'Tiene un boceto asignado' : delPdv ? `Este PDV tiene ${hay}` : `No tiene un boceto asignado. El PDV tiene ${hay}`;
  const clase = `icono-boceto ${cual}`, dibujo = <Icon name="boceto" size={10} />;
  if (fijo) return <span className={clase} role="img" title={texto} aria-label={texto}>{dibujo}</span>;
  return <>
    <button type="button" className={clase} title={`${texto}. Clic para ${cual === 'asignado' ? 'verlo' : 'verlos'}.`} aria-label={texto} onClick={(e) => { e.stopPropagation(); setAbierto(true); }}>{dibujo}</button>
    {/* Fuera de la tabla, como el mail al impresor: el clic adentro de la ventana no llega a la fila. */}
    {abierto && createPortal(<div onClick={(e) => e.stopPropagation()}><Suspense fallback={null}>
      <Ventana recordId={p.record_id} ver={cual === 'asignado' ? arts.find((a) => a.boceto_id)?.boceto_id : null} sueltos={sueltos} onCerrar={() => setAbierto(false)} /></Suspense></div>, document.body)}
  </>;
}

// En las acciones del artículo (al pasar el mouse).
export function BotonBoceto({ nombre, onClick }: { nombre: string; onClick: () => void }) {
  return <button type="button" className="btn ghost xs prod-acc-btn" title="Decir cómo está el boceto" aria-label={`Boceto de ${nombre}`}
    onClick={(e) => { e.stopPropagation(); onClick(); }}><Icon name="image" size={14} /></button>;
}

// Con un boceto cargado (arranca aprobado) se elige entre dejarlo aprobado o pasarlo a «para aprobar» si está mal (Ro, 23/12/2026).
// Sin ninguno cargado, si está aprobado igual, falta o no lleva.
export function VentanaBoceto({ p, onCerrar }: { p: PreguntaDeBoceto; onCerrar: () => void }) {
  const [enviado, setEnviado] = useState(false);
  const marcar = p.motivo === 'marcar', imprimir = p.motivo === 'imprimir', cargado = p.archivo === true;
  const elegir = (b: EligeBoceto | null) => {
    if (enviado) return;
    setEnviado(true);
    if (p.motivo === 'marcar') p.responder(b); else if (b && b !== 'para_aprobar') p.responder(b);
    onCerrar();
  };
  const opcion = (b: EligeBoceto, titulo: string, detalle: string) => <button type="button" className={`boceto-op${marcar && p.actual === b ? ' on' : ''}`} onClick={() => elegir(b)}>
    <b>{titulo}</b><span className="small muted">{detalle}</span></button>;
  const sacar = marcar && !!p.actual && p.actual !== 'sin_dato' && (!cargado || p.actual === 'no_lleva');
  return createPortal(<div className="ventana-boceto" onClick={(e) => e.stopPropagation()}>
    <Modal title={imprimir ? '¿Está aprobado el boceto?' : p.motivo === 'avanza' ? '¿Ya está el boceto?' : 'Boceto'} onClose={onCerrar}
      footer={<>{sacar && <button type="button" className="btn ghost" onClick={() => elegir(null)}>Sacar la marca</button>}
        <button type="button" className="btn" onClick={onCerrar}>Cancelar</button></>}>
      <p style={{ margin: 0 }}>{marcar ? p.texto : <>{p.texto} pasa a <b>{p.estado?.replace('entergar', 'entregar')}</b>{cargado ? (p.actual === 'esperando_cliente' ? ' y el cliente todavía no aprobó el boceto.' : ' y el boceto cargado está para aprobar.') : imprimir ? ' y no figura un boceto aprobado.' : '.'}</>}</p>
      <div className="boceto-ops">
        {opcion('aprobado', 'Sí, está aprobado', cargado ? 'Vale el último cargado en el pedido' : 'Aunque no esté cargado en el pedido')}
        {marcar && p.archivo && opcion('para_aprobar', 'Está mal, pasarlo a «Para aprobar»', 'Le avisamos a la comercial. Cuando se cargue el corregido, vuelve a aprobado solo')}
        {marcar ? !cargado && opcion('falta', 'Todavía falta', 'Puede avanzar igual. Cuando esté en el impresor le avisamos a la comercial')
          : cargado ? opcion('falta', 'Pasarlo igual', p.actual === 'esperando_cliente' ? 'Sigue a la vista que espera al cliente' : 'Sigue a la vista que está para aprobar')
          : opcion('falta', imprimir ? 'Pasarlo igual, sin boceto' : 'Todavía falta', imprimir ? 'Queda a la vista que falta el boceto' : 'Puede avanzar igual. Cuando esté en el impresor le avisamos a la comercial')}
        {!(marcar && cargado && p.actual === 'aprobado') && opcion('no_lleva', 'No lleva', 'Este producto no necesita boceto')}
      </div>
    </Modal></div>, document.body);
}
