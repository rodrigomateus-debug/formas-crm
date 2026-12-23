import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Modal } from './components';
import { fmtDate, Icon } from './lib';
import { ESPERA_BOCETO, NOMBRE_BOCETO, preguntaBoceto, type Boceto, type MarcaBoceto } from '../../src/worker/bocetoRegla';

// El boceto de cada producto en Producción, aparte del estado (docs/PRODUCCION.md, «El boceto va aparte del estado»): la marca
// debajo del nombre y la ventana que pregunta cómo está, al tocar la marca o al cambiar un estado que lo necesita.

export interface ConBoceto { estado: string; piezas?: number; boceto?: Boceto | null; boceto_por?: { quien: string | null; at: string } }
export interface PreguntaDeBoceto { motivo: 'marcar' | 'avanza' | 'imprimir'; texto: string; estado?: string; actual?: Boceto | null; responder: (b: MarcaBoceto | null) => void }

// Lo primero que hay que preguntar entre los artículos que cambian a `estado` (lo más importante: si se aprueba la impresión).
export function quePreguntar(arts: ConBoceto[], estado: string): 'imprimir' | 'avanza' | null {
  const ps = arts.filter((a) => !a.piezas).map((a) => preguntaBoceto(a.estado, estado, a.boceto));
  return ps.includes('imprimir') ? 'imprimir' : ps.includes('avanza') ? 'avanza' : null;
}

const AYUDA: Record<Boceto, string> = {
  falta: 'Todavía falta el boceto', para_aprobar: 'Hay un boceto cargado en el pedido, sin aprobar', aprobado: 'El boceto está aprobado',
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

// En las acciones del artículo (al pasar el mouse).
export function BotonBoceto({ nombre, onClick }: { nombre: string; onClick: () => void }) {
  return <button type="button" className="btn ghost xs prod-acc-btn" title="Decir cómo está el boceto" aria-label={`Boceto de ${nombre}`}
    onClick={(e) => { e.stopPropagation(); onClick(); }}><Icon name="image" size={14} /></button>;
}

export function VentanaBoceto({ p, onCerrar }: { p: PreguntaDeBoceto; onCerrar: () => void }) {
  const [enviado, setEnviado] = useState(false);
  const elegir = (b: MarcaBoceto | null) => { if (enviado) return; setEnviado(true); p.responder(b); onCerrar(); };
  const falta = p.motivo === 'imprimir' ? 'Pasarlo igual, sin boceto' : 'Todavía falta';
  const opcion = (b: MarcaBoceto, titulo: string, detalle: string) => <button type="button" className={`boceto-op${p.motivo === 'marcar' && p.actual === b ? ' on' : ''}`} onClick={() => elegir(b)}>
    <b>{titulo}</b><span className="small muted">{detalle}</span></button>;
  return createPortal(<div className="ventana-boceto" onClick={(e) => e.stopPropagation()}>
    <Modal title={p.motivo === 'imprimir' ? '¿Está aprobado el boceto?' : p.motivo === 'avanza' ? '¿Ya está el boceto?' : 'Boceto'} onClose={onCerrar}
      footer={<>{p.motivo === 'marcar' && p.actual && <button type="button" className="btn ghost" onClick={() => elegir(null)}>Sacar la marca</button>}
        <button type="button" className="btn" onClick={onCerrar}>Cancelar</button></>}>
      <p style={{ margin: 0 }}>{p.motivo === 'marcar' ? p.texto : <>{p.texto} pasa a <b>{p.estado?.replace('entergar', 'entregar')}</b>{p.motivo === 'imprimir' ? ' y no figura un boceto aprobado.' : '.'}</>}</p>
      <div className="boceto-ops">
        {opcion('aprobado', 'Sí, está aprobado', 'Aunque no esté cargado en el pedido')}
        {opcion('falta', falta, p.motivo === 'imprimir' ? 'Queda a la vista que falta el boceto' : 'Puede avanzar igual. Cuando esté en el impresor le avisamos a la comercial')}
        {opcion('no_lleva', 'No lleva', 'Este producto no necesita boceto')}
      </div>
    </Modal></div>, document.body);
}
