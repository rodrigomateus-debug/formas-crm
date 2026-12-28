import { lazy, Suspense, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Modal } from './components';
import { fmtDate, Icon } from './lib';
import { importarConRecarga } from './recargaVersion';
import { ESPERA_BOCETO, iconoBoceto, iconoBocetoPdv, leFaltaBoceto, NOMBRE_BOCETO, preguntaBoceto, VA_SIN_LOGO, type Boceto, type BocetosSueltos, type EligeBoceto, type MarcaBoceto } from '../../src/worker/bocetoRegla';

// El boceto de cada producto en Producción, aparte del estado (docs/PRODUCCION.md, «El boceto va aparte del estado»): la marca
// debajo del nombre y la ventana que pregunta cómo está, al tocar la marca o al cambiar un estado que lo necesita.

export interface ConBoceto { estado: string; piezas?: number; sin_logo?: boolean; boceto?: Boceto | null; boceto_id?: number; boceto_archivo?: boolean; boceto_por?: { quien: string | null; at: string } }
// `archivo`: el boceto sale de uno cargado en el pedido; 'algunos', en lote.
interface Pregunta { sinLogo?: boolean; texto: string; estado?: string; actual?: Boceto | null; archivo?: boolean | 'algunos' }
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
// Lo que se entrega liso lo dice esta etiqueta, en lugar de la del boceto y en cualquier estado (Ro, 28/12/2026).
export function ChipSinLogo({ grande, onClick }: { grande?: boolean; onClick?: () => void }) {
  const cls = `chip-sin-logo${grande ? ' grande' : ''}`, title = 'Se le entrega liso al cliente: no lleva logo ni boceto.';
  return onClick ? <button type="button" className={cls} title={`${title} Clic para cambiarlo.`} onClick={(e) => { e.stopPropagation(); onClick(); }}>{VA_SIN_LOGO}</button>
    : <span className={cls} title={title}>{VA_SIN_LOGO}</span>;
}
export function ChipBoceto({ a, onClick }: { a: ConBoceto; onClick?: () => void }) {
  if (a.sin_logo) return <ChipSinLogo onClick={a.piezas ? undefined : onClick} />;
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
// `arts`: el producto (con talles, todos). El de la fila del PDV es IconoBocetoPdv.
const Ventana = lazy(importarConRecarga(() => import('./pages/BocetosSinAsignar')));
interface PdvConBocetos { record_id: number | null; bocetos_sin_asignar?: BocetosSueltos | null }
const sinAsignar = (n: number) => (n === 1 ? 'un boceto sin asignar' : `${n} bocetos sin asignar`);

export function IconoBoceto({ arts, p, fijo }: { arts: ConBoceto[]; p: PdvConBocetos; fijo?: boolean }) {
  const sueltos = p.bocetos_sin_asignar, cuales = arts.map((a) => iconoBoceto(a, sueltos));
  const cual = cuales.includes('asignado') ? 'asignado' : cuales.includes('sin_asignar') ? 'sin_asignar' : null;
  if (!cual || !p.record_id) return null;
  const texto = cual === 'asignado' ? 'Tiene un boceto asignado' : `No tiene un boceto asignado. El PDV tiene ${sinAsignar(sueltos?.total ?? 0)}`;
  return <Redondel cual={cual} texto={texto} fijo={fijo} clic={cual === 'asignado' ? 'verlo' : 'verlos'}
    ventana={(cerrar) => <Ventana recordId={p.record_id!} ver={cual === 'asignado' ? arts.find((a) => a.boceto_id)?.boceto_id : null} sueltos={sueltos} onCerrar={cerrar} />} />;
}

// En la fila del PDV (iconoBocetoPdv): verde, todos sus productos tienen boceto; naranja con la cuenta, a alguno le falta; naranja
// solo, ninguno tiene y hay sin asignar. Si la lista muestra solo algunos productos (un filtro, un grupo), cuenta los de todo el PDV.
type ArtDePdv = ConBoceto & { nombre: string; grupo?: string | null };
export function IconoBocetoPdv({ p, fijo }: { p: PdvConBocetos & { articulos: ArtDePdv[]; articulos_pdv?: ArtDePdv[]; grupos?: Record<string, { nombre: string }> }; fijo?: boolean }) {
  const arts = p.articulos_pdv ?? p.articulos, sueltos = p.bocetos_sin_asignar;
  const x = iconoBocetoPdv(arts, sueltos);
  if (!x || !p.record_id) return null;
  const hay = sueltos?.total ? sinAsignar(sueltos.total) : null, parcial = x.con > 0 && x.con < x.de;
  const texto = parcial ? `${x.con} de ${x.de} productos ${x.con === 1 ? 'tiene' : 'tienen'} boceto${hay ? `. Además hay ${hay}` : ''}`
    : x.icono === 'sin_asignar' ? `Este PDV tiene ${hay}` : x.de === 1 ? 'Su producto tiene boceto' : 'Todos los productos tienen boceto';
  // Por producto: los talles de una prenda, una sola vez.
  const nombre = (a: ArtDePdv) => (a.grupo && p.grupos?.[a.grupo]?.nombre) || a.nombre;
  const conBoceto = new Set(arts.filter((a) => a.boceto_id && a.grupo).map((a) => a.grupo));
  const unicos = (xs: ArtDePdv[]) => xs.filter((a, i) => !a.grupo || xs.findIndex((y) => y.grupo === a.grupo) === i);
  const asignados = unicos(arts.filter((a) => a.boceto_id)).map((a) => ({ id: a.boceto_id!, producto: nombre(a) }));
  const faltan = unicos(arts.filter((a) => leFaltaBoceto(a) && !(a.grupo && conBoceto.has(a.grupo)))).map(nombre);
  return <Redondel cual={x.icono} texto={texto} fijo={fijo} cuenta={parcial ? `${x.con}/${x.de}` : undefined} clic={asignados.length + (sueltos?.total ?? 0) === 1 ? 'verlo' : 'verlos'}
    ventana={(cerrar) => <Ventana recordId={p.record_id!} ver={x.icono === 'asignado' && asignados.length === 1 ? asignados[0].id : null} sueltos={sueltos} delPdv={{ asignados, faltan }} onCerrar={cerrar} />} />;
}

function Redondel({ cual, texto, cuenta, clic, fijo, ventana }: { cual: 'asignado' | 'sin_asignar'; texto: string; cuenta?: string; clic: string; fijo?: boolean; ventana: (cerrar: () => void) => ReactNode }) {
  const [abierto, setAbierto] = useState(false);
  const clase = `icono-boceto ${cual}${cuenta ? ' con-cuenta' : ''}`, dibujo = <><i><Icon name="boceto" size={10} /></i>{cuenta}</>;
  if (fijo) return <span className={clase} role="img" title={texto} aria-label={texto}>{dibujo}</span>;
  return <>
    <button type="button" className={clase} title={`${texto}. Clic para ${clic}.`} aria-label={texto} onClick={(e) => { e.stopPropagation(); setAbierto(true); }}>{dibujo}</button>
    {/* Fuera de la tabla, como el mail al impresor: el clic adentro de la ventana no llega a la fila. */}
    {abierto && createPortal(<div onClick={(e) => e.stopPropagation()}><Suspense fallback={null}>{ventana(() => setAbierto(false))}</Suspense></div>, document.body)}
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
    if (p.motivo === 'marcar') p.responder(b); else if (b && b !== 'para_aprobar' && b !== 'sin_logo') p.responder(b);
    onCerrar();
  };
  const opcion = (b: EligeBoceto, titulo: string, detalle: string) => <button type="button" className={`boceto-op${marcar && (p.sinLogo ? b === 'sin_logo' : p.actual === b) ? ' on' : ''}`} onClick={() => elegir(b)}>
    <b>{titulo}</b><span className="small muted">{detalle}</span></button>;
  const sacar = marcar && !!p.actual && p.actual !== 'sin_dato' && (!cargado || p.actual === 'no_lleva');
  return createPortal(<div className="ventana-boceto" onClick={(e) => e.stopPropagation()}>
    <Modal title={imprimir ? '¿Está aprobado el boceto?' : p.motivo === 'avanza' ? '¿Ya está el boceto?' : 'Boceto'} onClose={onCerrar}
      footer={<>{sacar && <button type="button" className="btn ghost" onClick={() => elegir(null)}>{p.sinLogo ? 'Ahora lleva logo' : 'Sacar la marca'}</button>}
        <button type="button" className="btn" onClick={onCerrar}>Cancelar</button></>}>
      <p style={{ margin: 0 }}>{marcar ? p.texto : <>{p.texto} pasa a <b>{p.estado?.replace('entergar', 'entregar')}</b>{cargado ? (p.actual === 'esperando_cliente' ? ' y el cliente todavía no aprobó el boceto.' : ' y el boceto cargado está para aprobar.') : imprimir ? ' y no figura un boceto aprobado.' : '.'}</>}</p>
      <div className="boceto-ops">
        {marcar && p.sinLogo ? opcion('sin_logo', VA_SIN_LOGO, 'Se entrega liso, no lleva boceto') : <>
        {opcion('aprobado', 'Sí, está aprobado', cargado ? 'Vale el último cargado en el pedido' : 'Aunque no esté cargado en el pedido')}
        {marcar && p.archivo && opcion('para_aprobar', 'Está mal, pasarlo a «Para aprobar»', 'Le avisamos a la comercial. Cuando se cargue el corregido, vuelve a aprobado solo')}
        {marcar ? !cargado && opcion('falta', 'Todavía falta', 'Puede avanzar igual. Cuando esté en el impresor le avisamos a la comercial')
          : cargado ? opcion('falta', 'Pasarlo igual', p.actual === 'esperando_cliente' ? 'Sigue a la vista que espera al cliente' : 'Sigue a la vista que está para aprobar')
          : opcion('falta', imprimir ? 'Pasarlo igual, sin boceto' : 'Todavía falta', imprimir ? 'Queda a la vista que falta el boceto' : 'Puede avanzar igual. Cuando esté en el impresor le avisamos a la comercial')}
        {!(marcar && cargado && p.actual === 'aprobado') && opcion('no_lleva', 'No lleva boceto', 'Este producto no necesita boceto')}
        {marcar && !cargado && opcion('sin_logo', VA_SIN_LOGO, 'Se le entrega liso al cliente')}</>}
      </div>
    </Modal></div>, document.body);
}
