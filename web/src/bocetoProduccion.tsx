import { lazy, Suspense, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Modal } from './components';
import { fmtDate, Icon } from './lib';
import { importarConRecarga } from './recargaVersion';
import { ESPERA_BOCETO, iconoBoceto, iconoBocetoPdv, leFaltaBoceto, NOMBRE_BOCETO, preguntaBoceto, tieneBoceto, VA_SIN_LOGO, type Boceto, type BocetosSueltos, type EligeBoceto, type IconoBoceto as Icono, type MarcaBoceto } from '../../src/worker/bocetoRegla';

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

// El iconito de bocetos (28 y 29/12/2026; la regla está en bocetoRegla.ts): verde, no le falta (tiene boceto, va sin logo o no lleva);
// naranja, no tiene y el PDV tiene alguno sin asignar; rojo, no hay ninguno. Si está aprobado lo dice la marca de al lado. El color
// no va solo: el texto está al pasar el mouse y para el lector de pantalla. Al tocarlo se ve, se asigna o se resuelve ahí.
// `arts`: el producto (con talles, todos). `puede`: si esta persona puede editar los artículos de ese PDV en Producción.
const Ventana = lazy(importarConRecarga(() => import('./pages/BocetosSinAsignar')));
type ArtConIcono = ConBoceto & { task_id: string; nombre: string; grupo?: string | null; kit?: { task_id: string } | null };
interface PdvConBocetos { record_id: number | null; bocetos_sin_asignar?: BocetosSueltos | null; articulos: ArtConIcono[]; articulos_pdv?: ArtConIcono[]; grupos?: Record<string, { nombre: string }> }
interface Comun { p: PdvConBocetos; puede?: boolean; fijo?: boolean }
// Lo que muestra la ventana: a qué productos les falta, los asignados y los que no llevan archivo, con el porqué.
export interface DetalleBocetos { faltan: Array<{ nombre: string; tareas: string[] }>; asignados: Array<{ id: number; producto: string }>; resueltos: Array<{ producto: string; motivo: string }> }
const sinAsignar = (n: number) => (n === 1 ? 'un boceto sin asignar' : `${n} bocetos sin asignar`);
const porque = (a: ConBoceto) => (a.sin_logo ? VA_SIN_LOGO : a.boceto === 'no_lleva' ? NOMBRE_BOCETO.no_lleva : 'Aprobado, sin el archivo cargado');

function detalleDe(arts: ArtConIcono[], p: PdvConBocetos): DetalleBocetos {
  const d: DetalleBocetos = { faltan: [], asignados: [], resueltos: [] };
  const vistos = new Set<string>();
  for (const a of arts) {
    if (a.piezas || (a.grupo && vistos.has(a.grupo))) continue;
    if (a.grupo) vistos.add(a.grupo);
    // Por producto: los talles de una prenda, una sola vez.
    const suyos = a.grupo ? arts.filter((x) => x.grupo === a.grupo) : [a];
    const nombre = (a.grupo && p.grupos?.[a.grupo]?.nombre) || a.nombre;
    const con = suyos.find((x) => x.boceto_id), resuelto = suyos.find(tieneBoceto);
    if (con) d.asignados.push({ id: con.boceto_id!, producto: nombre });
    else if (resuelto) d.resueltos.push({ producto: nombre, motivo: porque(resuelto) });
    else if (suyos.some(leFaltaBoceto)) d.faltan.push({ nombre, tareas: suyos.map((x) => x.task_id) });
  }
  return d;
}

export function IconoBoceto({ arts, p, puede, fijo }: Comun & { arts: ArtConIcono[] }) {
  // Un artículo desglosado resume a sus piezas.
  if (arts.length === 1 && arts[0].piezas) return <Conjunto arts={(p.articulos_pdv ?? p.articulos).filter((x) => x.kit?.task_id === arts[0].task_id)} p={p} puede={puede} fijo={fijo} que="pieza" />;
  const sueltos = p.bocetos_sin_asignar, cuales = arts.map((a) => iconoBoceto(a, sueltos));
  const cual = (['asignado', 'sin_asignar', 'falta'] as const).find((c) => cuales.includes(c));
  if (!cual || !p.record_id) return null;
  const con = arts.find((a) => a.boceto_id), resuelto = arts.find(tieneBoceto);
  const texto = con ? 'Tiene un boceto asignado' : resuelto ? `${porque(resuelto)}: no falta nada`
    : cual === 'falta' ? 'Falta el boceto: no hay ninguno cargado' : `No tiene un boceto asignado. El PDV tiene ${sinAsignar(sueltos?.total ?? 0)}`;
  // Verde sin archivo: no hay nada que abrir; se cambia desde la marca de al lado.
  return <Redondel cual={cual} texto={texto} fijo={fijo || (!con && !!resuelto)} clic={con ? 'verlo' : cual === 'falta' ? 'resolverlo' : 'verlos'}
    ventana={(cerrar) => <Ventana recordId={p.record_id!} ver={con?.boceto_id ?? null} sueltos={sueltos} detalle={con ? undefined : detalleDe(arts, p)} puede={!!puede} titulo={cual === 'falta' ? 'Falta el boceto' : 'Bocetos sin asignar'} onCerrar={cerrar} />} />;
}

// En la fila del PDV. Si la lista muestra solo algunos productos (un filtro, un grupo), cuenta los de todo el PDV.
export const IconoBocetoPdv = ({ p, puede, fijo }: Comun) => <Conjunto arts={p.articulos_pdv ?? p.articulos} p={p} puede={puede} fijo={fijo} que="producto" />;

function Conjunto({ arts, p, puede, fijo, que }: Comun & { arts: ArtConIcono[]; que: 'producto' | 'pieza' }) {
  const sueltos = p.bocetos_sin_asignar, x = iconoBocetoPdv(arts, sueltos);
  if (!x || !p.record_id) return null;
  const d = detalleDe(arts, p), hay = sueltos?.total ? sinAsignar(sueltos.total) : null, parcial = x.con > 0 && x.con < x.de;
  const todos = que === 'pieza' ? 'todas las piezas' : 'todos los productos';
  const texto = parcial ? `${x.con} de ${x.de} ${que}s ${x.con === 1 ? 'tiene' : 'tienen'} resuelto el boceto${hay ? `. Además hay ${hay}` : ''}`
    : x.icono === 'falta' ? `Falta el boceto${x.de === 1 ? '' : ` de ${todos}`}: no hay ninguno cargado`
    : x.icono === 'sin_asignar' ? `Este PDV tiene ${hay}`
    : !d.asignados.length && d.resueltos.every((r) => r.motivo === VA_SIN_LOGO) ? 'Va todo sin logo: no falta ningún boceto'
    : d.resueltos.length ? 'No falta ningún boceto' : x.de === 1 ? 'Su producto tiene boceto' : `${todos[0].toUpperCase()}${todos.slice(1)} tienen boceto`;
  const uno = x.icono === 'asignado' && d.asignados.length === 1 && !d.resueltos.length;
  return <Redondel cual={x.icono} texto={texto} fijo={fijo} cuenta={parcial ? `${x.con}/${x.de}` : undefined} clic={x.icono === 'falta' ? 'resolverlo' : uno ? 'verlo' : 'ver el detalle'}
    ventana={(cerrar) => <Ventana recordId={p.record_id!} ver={uno ? d.asignados[0].id : null} sueltos={sueltos} detalle={d} puede={!!puede} titulo={que === 'pieza' ? 'Bocetos de las piezas' : 'Bocetos del PDV'} onCerrar={cerrar} />} />;
}

function Redondel({ cual, texto, cuenta, clic, fijo, ventana }: { cual: Icono; texto: string; cuenta?: string; clic: string; fijo?: boolean; ventana: (cerrar: () => void) => ReactNode }) {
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
