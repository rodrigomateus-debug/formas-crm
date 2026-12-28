import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { Fragment, createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { equipoInterno, http, leerDeFondo, qs, useMeta, useToast, Icon, OBJECTS, achicarImagen, formatValue, propOf, fmtDate, fmtRelative, userOf, type Meta, type ObjectType, type User, cabecerasVerComo, Cargando, AvisoError } from '../lib';
import { useConversacionAbierta } from '../sonidoMensajes';
import { contarEnvio } from '../sinGuardar';
import { Avatar, EstadoClickup, UserAvatar } from '../components';
import { RecordPreview } from './RecordPage';
import { VistaPdf } from './Bocetos';
import { EstadoCurvas, LogoMini, type Curvas, type Logo } from './Logos';
import { CrearTareaDesdeMensaje } from '../TareaDesdeMensaje';
import { TiraUsados, UsadosAntes, useUsadosAntes } from './UsadosAntes';
import { avisarOc, useCambioOc } from './OcCliente';
import { pareceOc } from '../../../src/worker/ocClienteRegla';
import { CargarAdjunto, sePuedeCargar, useCambioArchivos, type AdjuntoRef } from './CargarAdjunto';

// Conversación de un pedido o negocio (src/worker/conversacion.ts): un chat grupal entre el vendedor, producción y
// logística, con @menciones, y entremezclada la actividad del pedido (cambios de estado, de cada artículo, bocetos,
// remitos, notas, mails y tareas), como los comentarios de una tarea de ClickUp. Se actualiza sola mientras está abierta.

export interface Mensaje {
  key: string; kind: 'mensaje'; at: string; id: number; record_id: number; user_id: number | null; body: string; menciones: number[];
  responde_a: number | null; source: string; editado_at: string | null; borrado_at: string | null; created_at: string; adjuntos: Adjunto[];
  reacciones?: Array<{ emoji: string; users: number[] }>;
  nc_id?: number | null; nc_numero?: number | null;   // nota de la bitácora de una no conformidad
  interno?: boolean;   // del chat interno del pedido (solo Producción, Logística y admin lo reciben)
}
export interface Adjunto { id: number; nombre: string; mime: string; size: number; ancho: number | null; alto: number | null; no_es_oc?: number }
const urlImagen = (id: number, descargar = false) => `/api/mensaje-adjuntos/${id}${descargar ? '?descargar=1' : ''}`;
type Evento =
  | { key: string; kind: 'cambio'; at: string; prop: string; antes: string | null; despues: string | null; user_id: number | null; actor: string | null; source: string }
  | { key: string; kind: 'articulo'; at: string; campo: string; articulo: string; es_pdv: boolean; antes: string | null; despues: string | null; user_id: number | null; actor: string | null; source: string }
  | { key: string; kind: 'boceto'; at: string; accion: 'subido' | 'aprobado'; boceto_id: number; nombre: string; producto: string | null; version: number; tipo: string; mime: string | null; user_id: number | null }
  | { key: string; kind: 'remito'; at: string; remito_id: number; numero: string | null; estado: string; origen: string; chofer: string | null; user_id: number | null }
  | { key: string; kind: 'logo'; at: string; accion: 'subido' | 'elegido'; logo_id: number; nombre: string; archivo: string; formato: string; vista: 'pdf' | 'svg' | 'imagen' | null;
      curvas: Curvas; producto: string | null; user_id: number | null }
  | { key: string; kind: 'actividad'; at: string; activity_id: number; tipo: string; subject: string; body: string; direction: string | null; status: string | null; due_at: string | null; user_id: number | null };
type Item = Mensaje | Evento;
interface Participante { user_id: number; leido_hasta: number; leido_interno_hasta?: number; siguiendo: boolean; motivo: string | null }
interface Respuesta { ahora: string; nombre?: string; items: Item[]; participantes: Participante[]; siguiendo: boolean; leido_hasta: number; estados?: Array<{ status: string; color: string }>;
  interno?: boolean; leido_interno_hasta?: number; asignados?: Record<string, Asignacion[]>; oc_cliente?: OcEnConversacion }

// Archivos de la conversación ya cargados en un producto (src/worker/adjuntosAsignados.ts, pedido de Rodrigo del 18/12/2026):
// por id del adjunto, en qué productos está y como qué. Llega entero en cada lectura (también en las de «lo nuevo»), porque
// la marca de un mensaje viejo cambia cuando alguien lo carga.
export interface Asignacion { como: 'boceto' | 'logo'; producto: string; producto_nombre: string; estado?: 'aprobado' | 'para_aprobar' | 'esperando_cliente' }
// La orden de compra del cliente (OcCliente.tsx): qué archivos de la conversación lo son, si el pedido ya tiene una y si la
// persona la puede cargar (`puede` llega solo en la primera lectura).
interface OcEnConversacion { hay: boolean; adjuntos: number[]; puede?: boolean }
const OcCtx = createContext<OcEnConversacion & { marcar: (a: Adjunto) => void; noEs: (a: Adjunto) => void; ocupado: number | null }>({ hay: false, adjuntos: [], marcar: () => undefined, noEs: () => undefined, ocupado: null });
// «¿Es la orden de compra del cliente?», abajo de un archivo que por el nombre lo parece, mientras el pedido no tenga una.
const sugiereOc = (oc: OcEnConversacion, a: Adjunto) => !!oc.puede && !oc.hay && !a.no_es_oc && !oc.adjuntos.includes(a.id) && pareceOc(a.nombre);
function SugerirOc({ a }: { a: Adjunto }) {
  const oc = useContext(OcCtx);
  if (!sugiereOc(oc, a)) return null;
  return (
    <div className="oc-sugerida small"><span>¿Es la orden de compra del cliente?</span>
      <button type="button" className="btn sm" disabled={oc.ocupado === a.id} onClick={() => oc.marcar(a)}>Sí</button>
      <button type="button" className="btn ghost sm" disabled={oc.ocupado === a.id} onClick={() => oc.noEs(a)}>No</button></div>
  );
}
const AsignadosCtx = createContext<Record<string, Asignacion[]>>({});
const detalleAsignacion = (x: Asignacion) => `${x.como === 'logo' ? 'Logo' : x.estado === 'aprobado' ? 'Boceto aprobado' : x.estado === 'esperando_cliente' ? 'Boceto esperando al cliente' : 'Boceto para aprobar'} en ${x.producto_nombre}`;
// La marquita verde: «En <producto>» o «En N productos»; al pasar el mouse, el detalle (boceto o logo, en cuál).
export function MarcaAsignado({ id, sobreImagen }: { id: number; sobreImagen?: boolean }) {
  const l = useContext(AsignadosCtx)[String(id)];
  const esOc = useContext(OcCtx).adjuntos.includes(id);
  if (esOc) return (
    <span className={`adj-asignado${sobreImagen ? ' sobre-img' : ''}`} title={['Es la orden de compra del cliente', ...(l ?? []).map(detalleAsignacion)].join(' · ')}>
      <Icon name="check" size={11} /><span className="ellipsis">Orden de compra</span>
    </span>
  );
  if (!l?.length) return null;
  const productos = [...new Set(l.map((x) => x.producto_nombre))];
  const texto = productos.length === 1 ? `En ${productos[0]}` : `En ${productos.length} productos`;
  const detalle = `Ya está cargado en un producto: ${l.map(detalleAsignacion).join(' · ')}`;
  return (
    <span className={`adj-asignado${sobreImagen ? ' sobre-img' : ''}`} title={detalle} aria-label={detalle}>
      <Icon name="check" size={11} /><span className="ellipsis">{texto}</span>
    </span>
  );
}

// ---------- Mensajes sin leer (el globito del menú y de las tarjetas) ----------

export interface ConvResumen {
  record_id: number; object_type: ObjectType; name: string; no_leidos: number; menciones: number; ultimo_id: number;
  internos_no_leidos?: number;   // de no_leidos, los del chat interno (solo Producción, Logística y admin)
  ultimo: { id: number; user_id: number | null; body: string; created_at: string; interno?: boolean } | null;
}
interface NoLeidas { no_leidos: number; menciones: number; conversaciones: ConvResumen[] }
let noLeidas: NoLeidas = { no_leidos: 0, menciones: 0, conversaciones: [] };
const oyentes = new Set<(n: NoLeidas) => void>();
let pidiendo: Promise<void> | null = null;
export function refrescarNoLeidas() {
  pidiendo ??= leerDeFondo<NoLeidas>(`/conversaciones${qs({ no_leidas: 1 })}`)
    .then((r) => { noLeidas = r; oyentes.forEach((f) => f(r)); }, () => undefined)
    .finally(() => { pidiendo = null; });
  return pidiendo;
}
// Cada lectura, para quien no la dibuja (AvisoMensajes.ts): no pide nada por su cuenta.
export const alLeerNoLeidas = (f: (n: NoLeidas) => void) => { oyentes.add(f); return () => { oyentes.delete(f); }; };
let reloj: ReturnType<typeof setInterval> | null = null;
export function useNoLeidas() {
  const [v, setV] = useState(noLeidas);
  useEffect(() => {
    oyentes.add(setV);
    if (!reloj) {
      refrescarNoLeidas();
      reloj = setInterval(() => { if (document.visibilityState === 'visible') refrescarNoLeidas(); }, 45_000);
    }
    return () => {
      oyentes.delete(setV);
      if (!oyentes.size && reloj) { clearInterval(reloj); reloj = null; }
    };
  }, []);
  return v;
}
// Los sin leer de un registro (para su tarjeta y la vista previa).
export function useNoLeidosDe(recordId: number) {
  const n = useNoLeidas();
  return n.conversaciones.find((c) => c.record_id === recordId);
}

// En la tarjeta del tablero de pedidos: cuántos mensajes tiene la conversación y, si hay sin leer, en color.
export function ChatChip({ recordId, mensajes }: { recordId: number; mensajes: number }) {
  const sin = useNoLeidosDe(recordId);
  if (!mensajes && !sin) return null;
  const titulo = sin ? `${sin.no_leidos} sin leer${sin.menciones ? ' · te mencionaron' : ''}` : `${mensajes} ${mensajes === 1 ? 'mensaje' : 'mensajes'} en la conversación`;
  return (
    <span className={`adj chat${sin ? ' nuevo' : ' ok'}`} title={titulo}>
      <Icon name="chat" size={14} /><span className="n">{sin ? (sin.menciones ? '@' : '') + sin.no_leidos : mensajes}</span>
    </span>
  );
}

// ---------- Chat interno: el candado de las tarjetas de Producción y Cronograma ----------

// Los pedidos con chat interno y cuántos no leyó (GET /conversaciones/internos). Una sola pedida para toda la pantalla, que
// se refresca con los no leídos. Solo para el equipo (Producción, Logística y admin): a los demás no les aparece nada.
interface Internos { [recordId: number]: { total: number; no_leidos: number } }
let internosCache: Internos = {};
const oyentesInternos = new Set<(n: Internos) => void>();
let pidiendoInternos: Promise<void> | null = null;
let relojInternos: ReturnType<typeof setInterval> | null = null;
export function refrescarInternos() {
  pidiendoInternos ??= leerDeFondo<{ pedidos: Internos }>('/conversaciones/internos')
    .then((r) => { internosCache = r.pedidos; oyentesInternos.forEach((f) => f(r.pedidos)); }, () => undefined)
    .finally(() => { pidiendoInternos = null; });
  return pidiendoInternos;
}
function useInternos(activo: boolean) {
  const [v, setV] = useState(internosCache);
  useEffect(() => {
    if (!activo) return;
    oyentesInternos.add(setV);
    if (!relojInternos) {
      refrescarInternos();
      relojInternos = setInterval(() => { if (document.visibilityState === 'visible') refrescarInternos(); }, 60_000);
    }
    return () => {
      oyentesInternos.delete(setV);
      if (!oyentesInternos.size && relojInternos) { clearInterval(relojInternos); relojInternos = null; }
    };
  }, [activo]);
  return v;
}
// Lleno (ámbar): hay mensajes internos sin leer. Con borde: tiene chat interno, ya leído. Sin chat interno, nada.
export function ChipInterno({ recordId }: { recordId: number | null | undefined }) {
  const { meta } = useMeta();
  const activo = !!meta.me && equipoInterno(meta.me);
  const todos = useInternos(activo);
  const x = recordId ? todos[recordId] : undefined;
  if (!activo || !x) return null;
  const titulo = x.no_leidos ? `Chat interno: ${x.no_leidos} sin leer (lo ven Producción, Logística y admin)` : `Chat interno: ${x.total} ${x.total === 1 ? 'mensaje' : 'mensajes'}, ya leído`;
  return <span className={`chip-interno${x.no_leidos ? ' nuevo' : ''}`} title={titulo} aria-label={titulo}>🔒{x.no_leidos ? <b>{x.no_leidos}</b> : null}</span>;
}

// ---------- Texto con menciones y links ----------

const MENCION = /@\[([^\]\n]{1,80})\]\((\d{1,15})\)/g;
const LINK = /\bhttps?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]]/g;
// Para editar: el texto como se escribe (@Nombre) y las menciones que tiene.
const aEditable = (body: string) => ({
  texto: body.replace(MENCION, '@$1'),
  menciones: [...body.matchAll(MENCION)].map((m) => ({ id: Number(m[2]), name: m[1] })),
});
// Al mandar: «@Nombre» de las personas elegidas en la lista pasa a @[Nombre](id).
function conMarcas(texto: string, menciones: Array<{ id: number; name: string }>) {
  let out = texto;
  const unicas = [...new Map(menciones.map((m) => [m.name, m])).values()].sort((a, b) => b.name.length - a.name.length);
  for (const m of unicas) {
    const esc = m.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`(^|[^\\w\\]])@${esc}(?![\\wÀ-ÿ])`, 'g'), (_, pre: string) => `${pre}\u0000${m.id}\u0001`);
  }
  // Las marcas provisorias (para no volver a reemplazar adentro de una ya puesta).
  return out.replace(/\u0000(\d+)\u0001/g, (_, id: string) => `@[${unicas.find((m) => m.id === Number(id))!.name}](${id})`);
}
// GIFs y stickers de GIPHY (src/worker/gifs.ts): el mensaje es solo la marca `[gif:200x150](https://media.giphy.com/…)`.
const MARCA_GIF = /^\[(gif|sticker)(?::(\d{1,4})x(\d{1,4}))?\]\((https:\/\/(?:media\d?|i)\.giphy\.com\/[^\s)]+)\)$/;
export function gifDe(body: string) {
  const g = body.trim().match(MARCA_GIF);
  return g ? { tipo: g[1] as 'gif' | 'sticker', ancho: Number(g[2]) || 200, alto: Number(g[3]) || 200, url: g[4] } : null;
}
export const textoPlano = (body: string) => {
  const g = gifDe(body);
  return g ? (g.tipo === 'gif' ? '🎞️ GIF' : '✨ Sticker') : body.replace(MENCION, '@$1');
};

export function Cuerpo({ body, meId }: { body: string; meId: number }) {
  const gif = gifDe(body);
  if (gif) {
    // Alto fijo (como en GIPHY), así la lista no salta mientras carga; el ancho sale de la proporción.
    const alto = gif.tipo === 'sticker' ? 140 : 180;
    const ancho = Math.min(320, Math.round(gif.ancho * (alto / gif.alto)));
    return <div className={`msg-gif ${gif.tipo}`}><img src={gif.url} alt={gif.tipo === 'gif' ? 'GIF' : 'Sticker'} loading="lazy" width={ancho} height={alto} /></div>;
  }
  const partes: ReactNode[] = [];
  let i = 0;
  const conLinks = (s: string, k: string) => {
    const out: ReactNode[] = [];
    let j = 0;
    for (const m of s.matchAll(LINK)) {
      if (m.index! > j) out.push(s.slice(j, m.index));
      out.push(<a key={`${k}-${m.index}`} href={m[0]} target="_blank" rel="noreferrer">{m[0]}</a>);
      j = m.index! + m[0].length;
    }
    if (j < s.length) out.push(s.slice(j));
    return out;
  };
  for (const m of body.matchAll(MENCION)) {
    if (m.index! > i) partes.push(...conLinks(body.slice(i, m.index), `t${i}`));
    partes.push(<span key={`m${m.index}`} className={`mencion${Number(m[2]) === meId ? ' yo' : ''}`}>@{m[1]}</span>);
    i = m.index! + m[0].length;
  }
  if (i < body.length) partes.push(...conLinks(body.slice(i), `t${i}`));
  return <div className="msg-body">{partes}</div>;
}

// ---------- Eventos ----------

const FUENTE: Record<string, string> = { clickup: 'ClickUp', finnegans: 'Finnegans', mcp: 'Claude', hubspot: 'HubSpot', api: 'API', remitos: 'remitos', pedidos: 'pedidos', chofer: 'app del chofer' };
const CAMBIO: Record<string, string> = { hs_pipeline_stage: 'la etapa', dealstage: 'la etapa', pipeline: 'el pipeline', owner_id: 'el propietario', amount: 'el monto',
  hs_total_price: 'el total sin IVA', closedate: 'la fecha de cierre', fecha_de_entrega: 'la fecha de entrega', fecha_entrega_real: 'la fecha real de entrega', estado_entrega: 'el estado de entrega', factura_numero: 'la factura' };
const ICONO: Record<string, string> = { cambio: 'history', articulo: 'printer', boceto: 'boceto', remito: 'truck', logo: 'vector' };

function Quien({ meta, id, actor, source }: { meta: Meta; id: number | null; actor?: string | null; source?: string }) {
  const u = userOf(meta, id);
  if (u) return <b>{u.name}</b>;
  if (actor) return <b>{actor}{source && source !== 'crm' ? ` (${FUENTE[source] ?? source})` : ''}</b>;
  return <b>{source && FUENTE[source] ? FUENTE[source] : 'El sistema'}</b>;
}

function EventoLinea({ e, type, estados }: { e: Evento; type: ObjectType; estados: Array<{ status: string; color: string }> }) {
  const { meta } = useMeta();
  const [abierto, setAbierto] = useState(false);
  const hora = new Date(e.at).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
  const val = (prop: string, v: string | null) => (v == null || v === '' ? '—' : prop === 'archived' ? (v === 'true' ? 'borrado' : 'restaurado')
    : prop === 'owner_id' ? (userOf(meta, v)?.name ?? `Usuario ${v}`) : formatValue(meta, type, prop, v) || v);
  const est = (s: string | null) => (s ? <EstadoClickup estado={s} color={estados.find((x) => x.status === s)?.color} /> : <span className="muted">sin estado</span>);
  let icono = ICONO[e.kind] ?? 'note';
  let texto: ReactNode;
  let detalle: ReactNode = null;
  if (e.kind === 'cambio') {
    if (e.prop === 'archived') texto = <><Quien meta={meta} id={e.user_id} actor={e.actor} source={e.source} /> {e.despues === 'true' ? 'borró' : 'restauró'} el registro</>;
    else if (e.prop === 'oc_cliente') {
      icono = 'receipt';
      texto = <><Quien meta={meta} id={e.user_id} actor={e.actor} source={e.source} /> {!e.despues ? 'quitó' : e.antes ? 'reemplazó' : 'cargó'} la orden de compra del cliente{e.antes && e.despues ? <> {e.antes} por <b>{e.despues}</b></> : <> <b>{e.despues ?? e.antes}</b></>}</>;
    } else if (e.prop === 'merged') texto = <><Quien meta={meta} id={e.user_id} actor={e.actor} source={e.source} /> lo combinó con <b>{e.despues}</b></>;
    else {
      const nombre = CAMBIO[e.prop] ?? (propOf(meta, type, e.prop)?.label ?? e.prop).toLowerCase();
      texto = <><Quien meta={meta} id={e.user_id} actor={e.actor} source={e.source} /> cambió {nombre}{e.antes != null && e.antes !== '' ? <> de {val(e.prop, e.antes)}</> : null} a <b>{val(e.prop, e.despues)}</b></>;
    }
  } else if (e.kind === 'articulo' && e.campo === 'oc') {
    icono = 'receipt';
    texto = <><Quien meta={meta} id={e.user_id} actor={e.actor} source={e.source} /> {e.despues ? 'vinculó' : 'sacó'} la <b>{e.despues ?? e.antes}</b> {e.despues ? 'a' : 'de'} «{e.articulo}»</>;
  } else if (e.kind === 'articulo') {
    texto = <><Quien meta={meta} id={e.user_id} actor={e.actor} source={e.source} /> pasó {e.es_pdv ? 'el PDV' : <>«{e.articulo}»</>} {e.antes ? <>de {est(e.antes)} </> : null}a {est(e.despues)}</>;
  } else if (e.kind === 'boceto') {
    const link = <a href={`/api/bocetos/${e.boceto_id}/archivo`} target="_blank" rel="noreferrer">{e.nombre}</a>;
    texto = e.accion === 'aprobado'
      ? <><Quien meta={meta} id={e.user_id} /> aprobó el boceto {link}{e.producto ? <> de <b>{e.producto}</b></> : null}</>
      : <><Quien meta={meta} id={e.user_id} /> subió {e.tipo === 'referencia' ? 'una referencia' : 'el boceto técnico'} {link}{e.version > 1 ? ` (versión ${e.version})` : ''}{e.producto ? <> para <b>{e.producto}</b></> : null}</>;
    if (e.accion === 'aprobado') icono = 'check';
  } else if (e.kind === 'logo') {
    // Con la miniatura del logo (la misma de Logos), que abre el archivo; y si está en curvas.
    const nombre = <a href={`/api/logos/${e.logo_id}/archivo`} target="_blank" rel="noreferrer">{e.nombre}</a>;
    texto = e.accion === 'subido'
      ? <><Quien meta={meta} id={e.user_id} /> subió el logo {nombre} ({e.formato.toUpperCase()}){e.producto ? <> para <b>{e.producto}</b></> : null}</>
      : <><Quien meta={meta} id={e.user_id} /> eligió el logo {nombre}{e.producto ? <> para <b>{e.producto}</b></> : null}</>;
    detalle = (
      <a className="ev-logo-mini" href={`/api/logos/${e.logo_id}/archivo`} target="_blank" rel="noreferrer" title={`Abrir ${e.archivo}`}>
        <LogoMini logo={{ id: e.logo_id, vista: e.vista, formato: e.formato } as Logo} grande />
        <EstadoCurvas curvas={e.curvas} corto />
      </a>
    );
  } else if (e.kind === 'remito') {
    const quien = e.origen === 'chofer' ? <b>{e.chofer || 'El chofer'}</b> : e.origen === 'clickup' ? <b>ClickUp</b> : <Quien meta={meta} id={e.user_id} />;
    texto = <>{quien} subió <a href={`/api/remitos/${e.remito_id}/archivo`} target="_blank" rel="noreferrer">{e.numero ? `el remito N° ${e.numero}` : 'un remito'}</a>{e.estado === 'revisar' ? ' · para revisar' : ''}</>;
  } else {
    icono = e.tipo;
    const t = e.tipo;
    const q = <Quien meta={meta} id={e.user_id} />;
    texto = t === 'task' ? <>{q} creó la tarea <b>{e.subject || 'sin título'}</b>{e.due_at ? ` · vence ${fmtDate(e.due_at)}` : ''}{e.status === 'COMPLETED' ? ' · hecha' : ''}</>
      : t === 'email' ? <>{e.direction === 'in' ? 'Llegó un mail' : <>{q} mandó un mail</>}{e.subject ? <>: <b>{e.subject}</b></> : null}</>
        : t === 'call' ? <>{q} registró una llamada</>
          : t === 'meeting' ? <>{q} registró una reunión{e.subject ? <>: <b>{e.subject}</b></> : null}</>
            : t === 'whatsapp' ? <>WhatsApp {e.direction === 'in' ? 'recibido' : 'enviado'}</>
              : <>{q} dejó una nota</>;
    if (e.body) detalle = <div className={`ev-detalle${abierto ? ' abierto' : ''}`} onClick={() => setAbierto(true)}>{e.body}</div>;
  }
  return (
    <div className={`conv-ev ev-${e.kind}${e.kind === 'boceto' && e.accion === 'aprobado' ? ' ev-ok' : ''}`}>
      <span className="ev-ic"><Icon name={icono} size={11} /></span>
      <div className="ev-txt">{texto}{detalle}</div>
      <time dateTime={e.at} title={fmtDate(e.at, true)}>{hora}</time>
    </div>
  );
}

// ---------- Actualizaciones agrupadas (pedido de Rodrigo del 13/11/2026) ----------

// Tres o más actualizaciones seguidas (sin mensajes en el medio) se juntan en una fila: cuántas son y de qué («Etapa:
// Listo para producción · 2 bocetos subidos · 1 aprobado»). Un clic las despliega en el riel.
export const AGRUPAR_DESDE = 3;
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;
function resumenEventos(evs: Evento[], meta: Meta, type: ObjectType) {
  const chips: string[] = [];
  const cambios = evs.filter((e): e is Extract<Evento, { kind: 'cambio' }> => e.kind === 'cambio');
  const etapa = [...cambios].reverse().find((e) => e.prop === 'hs_pipeline_stage' || e.prop === 'dealstage');
  if (etapa) chips.push(`Etapa: ${formatValue(meta, type, etapa.prop, etapa.despues) || etapa.despues || '—'}`);
  const otros = cambios.filter((e) => e !== etapa && e.prop !== 'hs_pipeline_stage' && e.prop !== 'dealstage').length;
  const deArts = evs.filter((e): e is Extract<Evento, { kind: 'articulo' }> => e.kind === 'articulo');
  const arts = deArts.filter((e) => e.campo !== 'oc'), deOc = deArts.length - arts.length;
  if (arts.length) {
    const finales = new Set(arts.map((a) => a.despues));
    chips.push(finales.size === 1 && arts[0].despues ? `${plural(arts.length, 'artículo', 'artículos')} → ${arts[0].despues.charAt(0).toUpperCase()}${arts[0].despues.slice(1)}` : plural(arts.length, 'cambio en producción', 'cambios en producción'));
  }
  if (deOc) chips.push(plural(deOc, 'cambio de OC', 'cambios de OC'));
  const subidos = evs.filter((e) => e.kind === 'boceto' && e.accion === 'subido').length;
  const aprobados = evs.filter((e) => e.kind === 'boceto' && e.accion === 'aprobado').length;
  if (subidos) chips.push(plural(subidos, 'boceto subido', 'bocetos subidos'));
  if (aprobados) chips.push(subidos ? plural(aprobados, 'aprobado', 'aprobados') : plural(aprobados, 'boceto aprobado', 'bocetos aprobados'));
  const logos = evs.filter((e) => e.kind === 'logo').length;
  if (logos) chips.push(plural(logos, 'logo', 'logos'));
  const remitos = evs.filter((e) => e.kind === 'remito').length;
  if (remitos) chips.push(plural(remitos, 'remito', 'remitos'));
  const acts = evs.filter((e): e is Extract<Evento, { kind: 'actividad' }> => e.kind === 'actividad');
  const tareas = acts.filter((a) => a.tipo === 'task').length, notas = acts.filter((a) => a.tipo === 'note').length, mails = acts.filter((a) => a.tipo === 'email').length;
  if (tareas) chips.push(plural(tareas, 'tarea', 'tareas'));
  if (notas) chips.push(plural(notas, 'nota', 'notas'));
  if (mails) chips.push(plural(mails, 'mail', 'mails'));
  const resto = acts.length - tareas - notas - mails;
  if (resto) chips.push(plural(resto, 'actividad', 'actividades'));
  if (otros) chips.push(plural(otros, 'cambio', 'cambios'));
  return chips;
}

function GrupoEventos({ evs, type, estados, abierto, onToggle }: {
  evs: Evento[]; type: ObjectType; estados: Array<{ status: string; color: string }>; abierto: boolean; onToggle: () => void;
}) {
  const { meta } = useMeta();
  const chips = resumenEventos(evs, meta, type);
  const hora = (iso: string) => new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
  const desde = hora(evs[0].at), hasta = hora(evs[evs.length - 1].at);
  // Quiénes: las fotos de los que hicieron algo (hasta 3).
  const quienes = [...new Set(evs.map((e) => e.user_id).filter((x): x is number => x != null))].slice(0, 3);
  return (
    <>
      <button type="button" className={`ev-grupo${abierto ? ' abierto' : ''}`} onClick={onToggle} aria-expanded={abierto}
        title={abierto ? 'Juntar las actualizaciones' : 'Ver cada actualización'}>
        <span className="ev-ic"><Icon name="history" size={11} /></span>
        <span className="ev-grupo-caja">
          <b>{evs.length} actualizaciones</b>
          {chips.slice(0, 3).map((c) => <span key={c} className="ev-chip">{c}</span>)}
          {chips.length > 3 && <span className="ev-chip">+{chips.length - 3}</span>}
          <span className="grow" />
          {quienes.length > 0 && <span className="avatar-stack ev-quienes">{quienes.map((u) => <UserAvatar key={u} id={u} size="xs" />)}</span>}
          <time>{desde === hasta ? desde : `${desde}–${hasta}`}</time>
          <Icon name="down" size={14} />
        </span>
      </button>
      {abierto && evs.map((e) => <EventoLinea key={e.key} e={e} type={type} estados={estados} />)}
    </>
  );
}

// ---------- Escribir: el cuadro con @menciones ----------

// En el chat interno, solo se puede mencionar al equipo (el servidor tampoco deja otra cosa).
function useUsuariosMencionables(meta: Meta, soloEquipo = false) {
  return useMemo(() => meta.users.filter((u) => u.active && !u.deleted_at && (!soloEquipo || equipoInterno(u))), [meta.users, soloEquipo]);
}
const sinTildes = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Una imagen elegida para el próximo mensaje: se achica y se sube enseguida (se ve la miniatura mientras tanto).
// En el celular no hay Ctrl+V: la ayuda del cuadro no lo nombra (el clip sigue para adjuntar fotos y archivos).
const TACTIL = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
// Un archivo elegido para el próximo mensaje: se sube enseguida (las imágenes, achicadas) y se ve mientras tanto.
interface Pendiente { tmp: string; url: string | null; nombre: string; size: number; adj?: Adjunto; error?: string }
const ARCHIVO_MAX = 20 * 1024 * 1024;
export const esImagen = (mime: string) => /^image\/(jpeg|png|webp|gif)$/.test(mime);
export const esPdf = (mime: string) => mime === 'application/pdf';
const extension = (nombre: string) => (nombre.match(/\.([a-z0-9]{1,5})$/i)?.[1] ?? '').toUpperCase();
const peso = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB`);
const MAX_IMAGENES = 10;

// Las medidas, para reservar el lugar de la miniatura antes de que cargue (si no, la lista salta).
async function medidas(f: File): Promise<{ ancho?: number; alto?: number }> {
  try { const b = await createImageBitmap(f); const m = { ancho: b.width, alto: b.height }; b.close(); return m; } catch { return {}; }
}

export function Escribir({ inicial, respondiendo, onCancelarRespuesta, onEnviar, onCancelar, placeholder, autoFocus, subirA, registrarSoltar, soloEquipo, extra }: {
  inicial?: string; respondiendo?: ReactNode; onCancelarRespuesta?: () => void; onEnviar: (body: string, adjuntos: number[]) => Promise<boolean>; onCancelar?: () => void;
  placeholder?: string; autoFocus?: boolean; soloEquipo?: boolean; extra?: ReactNode;
  // Adónde se suben las imágenes (sin esto, como al editar, no se adjunta nada) y cómo el panel le pasa lo que se suelta encima.
  subirA?: string; registrarSoltar?: (f: ((files: File[]) => void) | null) => void;
}) {
  const toast = useToast();
  const [pendientes, setPendientes] = useState<Pendiente[]>([]);
  const vivos = useRef(pendientes);
  vivos.current = pendientes;
  useEffect(() => () => { for (const p of vivos.current) if (p.url) URL.revokeObjectURL(p.url); }, []);
  // Imágenes, capturas pegadas, PDF y otros archivos (planillas, documentos, ZIP, diseño): hasta 20 MB cada uno.
  const agregar = useCallback((files: File[]) => {
    if (!subirA || !files.length) return;
    const grandes = files.filter((f) => f.size > ARCHIVO_MAX);
    if (grandes.length) toast(`${grandes.map((f) => f.name).join(', ')}: pesa más de 20 MB. Comprimilo o compartí el link de Drive.`, true);
    const ok = files.filter((f) => f.size <= ARCHIVO_MAX);
    const lugar = MAX_IMAGENES - vivos.current.length;
    if (ok.length > lugar) toast(`Van hasta ${MAX_IMAGENES} archivos por mensaje.`, true);
    for (const f of ok.slice(0, Math.max(0, lugar))) {
      const tmp = `${Date.now()}-${Math.random()}`;
      const img = f.type.startsWith('image/') && !/heic|heif/.test(f.type);
      setPendientes((ps) => [...ps, { tmp, url: img ? URL.createObjectURL(f) : null, nombre: f.name || 'archivo', size: f.size }]);
      (async () => {
        const fd = new FormData();
        if (img) {
          const chica = await achicarImagen(f, 2000, 1_800_000);
          fd.append('archivo', chica, f.name || 'captura.png');
          const m = await medidas(chica);
          if (m.ancho) { fd.append('ancho', String(m.ancho)); fd.append('alto', String(m.alto)); }
        } else fd.append('archivo', f, f.name || 'archivo');
        const res = await contarEnvio(fetch(`/api${subirA}`, { method: 'POST', body: fd, credentials: 'same-origin', headers: cabecerasVerComo() }));
        const data = await res.json().catch(() => null) as (Adjunto & { error?: string }) | null;
        if (!res.ok) throw new Error(data?.error ?? `Error ${res.status}`);
        return data as Adjunto;
      })().then((adj) => {
        // Si la sacaron mientras subía, se borra.
        if (!vivos.current.some((p) => p.tmp === tmp)) { http('DELETE', `/mensaje-adjuntos/${adj.id}`).catch(() => undefined); return; }
        setPendientes((ps) => ps.map((p) => (p.tmp === tmp ? { ...p, adj } : p)));
      }, (e: Error) => setPendientes((ps) => ps.map((p) => (p.tmp === tmp ? { ...p, error: e.message } : p))));
    }
  }, [subirA, toast]);
  useEffect(() => { registrarSoltar?.(agregar); return () => registrarSoltar?.(null); }, [registrarSoltar, agregar]);
  const quitar = (p: Pendiente) => {
    if (p.url) URL.revokeObjectURL(p.url);
    setPendientes((ps) => ps.filter((x) => x.tmp !== p.tmp));
    if (p.adj) http('DELETE', `/mensaje-adjuntos/${p.adj.id}`).catch(() => undefined);
  };
  const archivo = useRef<HTMLInputElement>(null);
  const subiendo = pendientes.some((p) => !p.adj && !p.error);
  const listas = pendientes.filter((p) => p.adj);
  const { meta } = useMeta();
  const usuarios = useUsuariosMencionables(meta, soloEquipo);
  const ini = useMemo(() => aEditable(inicial ?? ''), [inicial]);
  const [texto, setTexto] = useState(ini.texto);
  const [menc, setMenc] = useState(ini.menciones);
  const [busy, setBusy] = useState(false);
  const [lista, setLista] = useState<{ desde: number; q: string; sel: number } | null>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = 'auto';
    // scrollHeight no cuenta el borde: sin sumarlo, la caja queda 2 px corta y aparece la barra de desplazamiento.
    const borde = el.offsetHeight - el.clientHeight;
    el.style.height = `${Math.min(el.scrollHeight + borde, 220)}px`;
  }, [texto]);
  useEffect(() => { if (autoFocus) ta.current?.focus(); }, [autoFocus]);
  const opciones = useMemo(() => {
    if (!lista) return [];
    const q = sinTildes(lista.q);
    return usuarios.filter((u) => !q || sinTildes(u.name).split(/\s+/).some((p) => p.startsWith(q)) || sinTildes(u.name).startsWith(q)).slice(0, 8);
  }, [lista, usuarios]);
  // ¿Se está escribiendo una mención? «@» al principio o después de un espacio, y lo escrito hasta el cursor.
  const mirar = (v: string, pos: number) => {
    const antes = v.slice(0, pos);
    const m = antes.match(/(^|\s)@([\p{L}\p{N}._-]{0,30})$/u);
    setLista(m ? { desde: pos - m[2].length - 1, q: m[2], sel: 0 } : null);
  };
  const elegir = (u: User) => {
    if (!lista) return;
    const pos = ta.current?.selectionStart ?? texto.length;
    const nuevo = `${texto.slice(0, lista.desde)}@${u.name} ${texto.slice(pos)}`;
    setTexto(nuevo);
    setMenc((m) => [...m.filter((x) => x.id !== u.id), { id: u.id, name: u.name }]);
    setLista(null);
    const cursor = lista.desde + u.name.length + 2;
    requestAnimationFrame(() => { ta.current?.focus(); ta.current?.setSelectionRange(cursor, cursor); });
  };
  const puedeMandar = (!!texto.trim() || listas.length > 0) && !subiendo && !busy;
  const enviar = async () => {
    const t = texto.trim();
    if (!puedeMandar) return;
    setBusy(true);
    const ok = await onEnviar(conMarcas(t, menc), listas.map((p) => p.adj!.id)).finally(() => setBusy(false));
    if (ok && inicial === undefined) {
      setTexto(''); setMenc([]);
      for (const p of pendientes) if (p.url) URL.revokeObjectURL(p.url);
      setPendientes([]);
    }
  };
  return (
    <div className="conv-escribir">
      {respondiendo && <div className="conv-respondiendo"><Icon name="reply" size={13} /><div className="grow ellipsis">{respondiendo}</div>
        <button className="btn ghost sm icon" onClick={onCancelarRespuesta} aria-label="No responder"><Icon name="x" size={14} /></button></div>}
      {pendientes.length > 0 && (
        <div className="conv-pendientes" data-sin-guardar>
          {pendientes.map((p) => (
            <div key={p.tmp} className={`conv-pend${p.error ? ' error' : ''}${!p.adj && !p.error ? ' subiendo' : ''}${p.url ? '' : ' archivo'}`}
              title={p.error ?? `${p.nombre}${p.adj ? '' : ' · subiendo…'}`}>
              {p.url ? <img src={p.url} alt="" />
                : <><span className="pend-ext">{extension(p.nombre) || 'ARCHIVO'}</span><span className="pend-nombre">{p.nombre}</span><span className="pend-peso">{peso(p.size)}</span></>}
              {!p.adj && !p.error && <span className="spinner"><Cargando icono texto="Subiendo" /></span>}
              {p.error && <span className="pend-error">No se subió</span>}
              <button type="button" className="pend-x" onClick={() => quitar(p)} aria-label={`Sacar ${p.nombre}`}><Icon name="x" size={12} /></button>
            </div>
          ))}
        </div>
      )}
      <div className="conv-caja">
        <div className="conv-herr">
        {subirA && <>
          <input ref={archivo} type="file" multiple hidden onChange={(e) => { agregar([...(e.target.files ?? [])]); e.target.value = ''; }} />
          <button type="button" className="btn ghost sm icon conv-clip" onClick={() => archivo.current?.click()}
            title="Adjuntar archivos: fotos, PDF, planillas, documentos… (también podés pegar una captura con Ctrl+V o arrastrarlos acá)"
            aria-label="Adjuntar archivos"><Icon name="clip" size={18} /></button>
        </>}
        {extra}
        {inicial === undefined && <ElegirGif onElegir={async (body) => { setBusy(true); try { return await onEnviar(body, []); } finally { setBusy(false); } }} />}
        </div>
        <textarea ref={ta} className="input" rows={1} value={texto} placeholder={placeholder ?? 'Escribí un comentario…'}
          title={subirA && !TACTIL ? '@ para mencionar · Ctrl+V para pegar una captura · Enter manda, Shift+Enter baja de línea' : '@ para mencionar'}
          onChange={(e) => { setTexto(e.target.value); mirar(e.target.value, e.target.selectionStart); }}
          onClick={(e) => mirar(texto, e.currentTarget.selectionStart)}
          onPaste={(e) => {
            // Una captura o un archivo copiado (Ctrl+V) se adjunta; si además viene texto, el texto se pega igual.
            const files = [...e.clipboardData.files];
            if (!files.length || !subirA) return;
            if (!e.clipboardData.types.includes('text/plain')) e.preventDefault();
            agregar(files);
          }}
          onBlur={() => setTimeout(() => setLista(null), 150)}
          onKeyDown={(e) => {
            if (lista && opciones.length) {
              if (e.key === 'ArrowDown') { e.preventDefault(); setLista({ ...lista, sel: (lista.sel + 1) % opciones.length }); return; }
              if (e.key === 'ArrowUp') { e.preventDefault(); setLista({ ...lista, sel: (lista.sel - 1 + opciones.length) % opciones.length }); return; }
              if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); elegir(opciones[lista.sel]); return; }
            }
            if (e.key === 'Escape') { if (lista) { e.stopPropagation(); setLista(null); } else if (onCancelar) { e.stopPropagation(); onCancelar(); } return; }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); enviar(); }
          }} />
        {onCancelar && <button className="btn sm" onClick={onCancelar}>Cancelar</button>}
        <button className="btn primary sm conv-enviar" disabled={!puedeMandar} onClick={enviar} aria-label={inicial !== undefined ? 'Guardar' : 'Enviar'} title="Enviar (Enter) · Shift+Enter: otra línea">
          {inicial !== undefined ? 'Guardar' : <Icon name="send" size={16} />}
        </button>
        {lista && opciones.length > 0 && (
          <div className="popover conv-menciones" role="listbox" aria-label="Mencionar a">
            {opciones.map((u, i) => (
              <div key={u.id} role="option" aria-selected={i === lista.sel} className={`opt${i === lista.sel ? ' on' : ''}`}
                onMouseDown={(e) => { e.preventDefault(); elegir(u); }} onMouseEnter={() => setLista({ ...lista, sel: i })}>
                <Avatar name={u.name} photo={u.photo_url} size="sm" /><span className="grow ellipsis">{u.name}</span><span className="small muted ellipsis">{u.email.split('@')[0]}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------- GIFs y stickers ----------

// El selector de GIFs y stickers de GIPHY (pedido de Rodrigo del 01/12/2026): arranca con los más usados del momento y
// busca a medida que se escribe. Tocar uno lo manda enseguida (como en WhatsApp), respondiendo si se estaba respondiendo.
interface Gif { id: string; url: string; preview: string; ancho: number; alto: number; titulo: string }
interface Gifs { configurado: boolean; items: Gif[]; siguiente: string | null }
const SUGERIDOS: Record<'gif' | 'sticker', string[]> = {
  gif: ['gracias', 'genial', 'aplausos', 'ok', 'jaja', 'urgente', 'listo', 'buen día'],
  sticker: ['gracias', 'ok', 'corazón', 'fiesta', 'jaja', 'perfecto', 'wow', 'café'],
};
function ElegirGif({ onElegir }: { onElegir: (body: string) => Promise<boolean> }) {
  const [abierto, setAbierto] = useState(false);
  const [tipo, setTipo] = useState<'gif' | 'sticker'>('gif');
  const [q, setQ] = useState('');
  const [res, setRes] = useState<Gifs | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mandando, setMandando] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const buscar = useRef<HTMLInputElement>(null);
  const pedido = useRef(0);
  const pedir = useCallback(async (t: 'gif' | 'sticker', texto: string, pos?: string) => {
    const n = ++pedido.current;
    setCargando(true); setError(null);
    try {
      const r = await http<Gifs>('GET', `/gifs${qs({ tipo: t, q: texto.trim() || undefined, pos })}`);
      if (n !== pedido.current) return;
      setRes((antes) => (pos && antes ? { ...r, items: [...antes.items, ...r.items.filter((g) => !antes.items.some((a) => a.id === g.id))] } : r));
    } catch (e) { if (n === pedido.current) setError((e as Error).message); }
    finally { if (n === pedido.current) setCargando(false); }
  }, []);
  // Busca al dejar de escribir (un tercio de segundo), y de nuevo al cambiar de pestaña.
  useEffect(() => {
    if (!abierto) return;
    const t = setTimeout(() => pedir(tipo, q), q ? 350 : 0);
    return () => clearTimeout(t);
  }, [abierto, tipo, q, pedir]);
  useEffect(() => {
    if (!abierto) return;
    requestAnimationFrame(() => buscar.current?.focus());
    const fuera = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setAbierto(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setAbierto(false); } };
    document.addEventListener('mousedown', fuera);
    document.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('mousedown', fuera); document.removeEventListener('keydown', esc, true); };
  }, [abierto]);
  const elegir = async (g: Gif) => {
    if (mandando) return;
    setMandando(g.id);
    const ok = await onElegir(`[${tipo}:${g.ancho}x${g.alto}](${g.url})`).finally(() => setMandando(null));
    if (ok) setAbierto(false);
  };
  const alScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (res?.siguiente && !cargando && el.scrollTop + el.clientHeight > el.scrollHeight - 120) pedir(tipo, q, res.siguiente);
  };
  return (
    <div className="gif-elegir" ref={ref}>
      <button type="button" className={`btn ghost sm conv-gif${abierto ? ' on' : ''}`} onClick={() => setAbierto((a) => !a)}
        title="Mandar un GIF o un sticker" aria-label="Mandar un GIF o un sticker" aria-expanded={abierto}>GIF</button>
      {abierto && (
        <div className="gif-pop" role="dialog" aria-label="Elegir un GIF o un sticker">
          <div className="gif-tabs" role="tablist">
            {(['gif', 'sticker'] as const).map((t) => (
              <button key={t} type="button" role="tab" aria-selected={tipo === t} className={tipo === t ? 'on' : ''}
                onClick={() => { if (t !== tipo) { setRes(null); setTipo(t); } }}>{t === 'gif' ? 'GIFs' : 'Stickers'}</button>
            ))}
          </div>
          <input ref={buscar} className="input gif-buscar" type="search" value={q} placeholder={tipo === 'gif' ? 'Buscar GIFs…' : 'Buscar stickers…'}
            onChange={(e) => setQ(e.target.value)} />
          {!q && <div className="gif-sugeridos">{SUGERIDOS[tipo].map((s) => <button key={s} type="button" className="chip" onClick={() => setQ(s)}>{s}</button>)}</div>}
          <div className={`gif-grilla ${tipo}`} onScroll={alScroll}>
            {res && !res.configurado
              ? <p className="gif-aviso">Falta cargar la clave de GIPHY (<code>GIPHY_API_KEY</code>) en el servidor para buscar GIFs y stickers.</p>
              : error ? <p className="gif-aviso">{error}</p>
                : res && !res.items.length && !cargando ? <p className="gif-aviso">No encontré nada con «{q}».</p>
                  : res?.items.map((g) => (
                    <button key={g.id} type="button" className={`gif-item${mandando === g.id ? ' mandando' : ''}`} onClick={() => elegir(g)} title={g.titulo || undefined}
                      aria-label={`Mandar ${g.titulo || (tipo === 'gif' ? 'este GIF' : 'este sticker')}`} disabled={!!mandando}>
                      <img src={g.preview} alt="" loading="lazy" style={{ aspectRatio: `${g.ancho} / ${g.alto}` }} />
                      {mandando === g.id && <span className="spinner"><Cargando icono texto="Mandando" /></span>}
                    </button>
                  ))}
            {cargando && <div className="gif-cargando"><span className="spinner"><Cargando icono /></span></div>}
          </div>
          <div className="gif-pie">Powered by GIPHY</div>
        </div>
      )}
    </div>
  );
}

// ---------- Un mensaje ----------

// La primera página de un PDF, chiquita (con pdf.js, que se carga solo cuando hace falta). Se guarda la imagen por si se
// vuelve a ver.
const miniaturas = new Map<number, string>();
function MiniPdf({ id }: { id: number }) {
  const [src, setSrc] = useState(() => miniaturas.get(id) ?? null);
  useEffect(() => {
    if (src) return;
    let vivo = true;
    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
        const res = await fetch(urlImagen(id), { credentials: 'same-origin', headers: cabecerasVerComo() });
        if (!res.ok) return;
        const doc = await pdfjs.getDocument({ data: new Uint8Array(await res.arrayBuffer()) }).promise;
        const page = await doc.getPage(1);
        const vp = page.getViewport({ scale: 240 / page.getViewport({ scale: 1 }).width });
        const canvas = document.createElement('canvas');
        canvas.width = vp.width; canvas.height = vp.height;
        await page.render({ canvasContext: canvas.getContext('2d')!, viewport: vp }).promise;
        await doc.destroy();
        const url = canvas.toDataURL('image/jpeg', 0.8);
        miniaturas.set(id, url);
        if (vivo) setSrc(url);
      } catch { /* sin miniatura: queda el ícono */ }
    })();
    return () => { vivo = false; };
  }, [id, src]);
  return src ? <img src={src} alt="" /> : <span className="arch-ext">PDF</span>;
}

// Los archivos de un mensaje: las imágenes (una sola, grande, con su proporción para que la lista no salte al cargar;
// varias, en grilla) y abajo los demás como tarjetas. Un PDF se abre en el visor; el resto se descarga.
// `onCargar`: en la conversación de un pedido, cargar el archivo como boceto o logo de un producto (CargarAdjunto.tsx).
function Adjuntos({ adjuntos, onAbrir, onCargar }: { adjuntos: Adjunto[]; onAbrir: (id: number) => void; onCargar?: (a: Adjunto) => void }) {
  const oc = useContext(OcCtx);
  if (!adjuntos.length) return null;
  const imgs = adjuntos.filter((a) => esImagen(a.mime));
  const otros = adjuntos.filter((a) => !esImagen(a.mime));
  return <>
    {imgs.length > 0 && <Imagenes adjuntos={imgs} onAbrir={onAbrir} onCargar={onCargar} />}
    {otros.length > 0 && (
      <div className="msg-archivos">
        {otros.map((a) => {
          const pdf = esPdf(a.mime);
          const cuerpo = <>
            <span className={`arch-mini${pdf ? ' pdf' : ''}`}>{pdf ? <MiniPdf id={a.id} /> : <span className="arch-ext">{extension(a.nombre) || 'ARCHIVO'}</span>}</span>
            <span className="arch-info"><span className="arch-nombre" title={a.nombre}>{a.nombre}</span>
              <span className="arch-peso">{[extension(a.nombre), peso(a.size)].filter(Boolean).join(' · ')}</span>
              <MarcaAsignado id={a.id} /></span>
          </>;
          return (
            <Fragment key={a.id}><div className="msg-archivo">
              {pdf ? <button type="button" className="arch-abrir" onClick={() => onAbrir(a.id)} aria-label={`Ver ${a.nombre}`}>{cuerpo}</button>
                : <a className="arch-abrir" href={urlImagen(a.id, true)} aria-label={`Descargar ${a.nombre}`}>{cuerpo}</a>}
              {onCargar && sePuedeCargar(a) && <button type="button" className="btn ghost sm icon" title="Cargar en un producto (boceto o logo)" aria-label={`Cargar ${a.nombre} en un producto`} onClick={() => onCargar(a)}><Icon name="boceto" size={15} /></button>}
              {oc.puede && !oc.adjuntos.includes(a.id) && !sugiereOc(oc, a) && <button type="button" className="btn ghost sm icon" disabled={oc.ocupado === a.id} title="Es la orden de compra del cliente" aria-label={`${a.nombre} es la orden de compra del cliente`} onClick={() => oc.marcar(a)}><Icon name="receipt" size={15} /></button>}
              <a className="btn ghost sm icon" href={urlImagen(a.id, true)} title="Descargar" aria-label={`Descargar ${a.nombre}`}><Icon name="download" size={15} /></a>
            </div><SugerirOc a={a} /></Fragment>
          );
        })}
      </div>
    )}
  </>;
}

function Imagenes({ adjuntos, onAbrir, onCargar }: { adjuntos: Adjunto[]; onAbrir: (id: number) => void; onCargar?: (a: Adjunto) => void }) {
  const oc = useContext(OcCtx);
  if (!adjuntos.length) return null;
  const una = adjuntos.length === 1;
  return <>
    <div className={`msg-imagenes${una ? ' una' : ''}`}>
      {adjuntos.map((a) => (
        <span key={a.id} className="msg-img-caja">
          <button type="button" className="msg-img" onClick={() => onAbrir(a.id)} title={a.nombre} aria-label={`Ver ${a.nombre}`}
            style={una && a.ancho && a.alto ? { aspectRatio: `${a.ancho} / ${a.alto}`, width: `min(100%, ${Math.round(240 * a.ancho / a.alto)}px, ${a.ancho}px)` } : undefined}>
            <img src={urlImagen(a.id)} alt={a.nombre} loading="lazy" draggable={false} />
          </button>
          <MarcaAsignado id={a.id} sobreImagen />
          {onCargar && <button type="button" className="msg-img-cargar" title="Cargar en un producto (boceto o logo)" aria-label={`Cargar ${a.nombre} en un producto`} onClick={() => onCargar(a)}><Icon name="boceto" size={14} /></button>}
          {oc.puede && !oc.adjuntos.includes(a.id) && !sugiereOc(oc, a) && <button type="button" className="msg-img-cargar es-oc" disabled={oc.ocupado === a.id} title="Es la orden de compra del cliente" aria-label={`${a.nombre} es la orden de compra del cliente`} onClick={() => oc.marcar(a)}><Icon name="receipt" size={14} /></button>}
        </span>
      ))}
    </div>
    {adjuntos.map((a) => <SugerirOc key={a.id} a={a} />)}
  </>;
}

// Una imagen o un PDF a pantalla completa, con las flechas para pasar a los otros de la conversación.
// También la usa la orden de compra del cliente (OcCliente.tsx), con la dirección de su archivo en `url`.
export function Visor({ imagenes, inicio, onClose, onCargar }: { imagenes: Array<Adjunto & { autor: string; at: string; url?: string }>; inicio: number; onClose: () => void; onCargar?: (a: Adjunto) => void }) {
  const [i, setI] = useState(Math.max(0, imagenes.findIndex((a) => a.id === inicio)));
  const a = imagenes[i];
  const oc = useContext(OcCtx);
  const url = (descargar = false) => (a.url ? `${a.url}${descargar ? '?descargar=1' : ''}` : urlImagen(a.id, descargar));
  useEffect(() => {
    // En captura: que Escape cierre el visor y no la vista previa de atrás.
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
      else if (e.key === 'ArrowLeft') { e.stopPropagation(); setI((x) => Math.max(0, x - 1)); }
      else if (e.key === 'ArrowRight') { e.stopPropagation(); setI((x) => Math.min(imagenes.length - 1, x + 1)); }
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [imagenes.length, onClose]);
  if (!a) return null;
  return createPortal(
    <div className="visor" role="dialog" aria-label="Imagen" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="visor-barra">
        <span className="grow ellipsis"><b>{a.autor}</b> · {fmtDate(a.at, true)} · {a.nombre}</span>
        <MarcaAsignado id={a.id} />
        {imagenes.length > 1 && <span className="num">{i + 1} de {imagenes.length}</span>}
        {onCargar && <button className="btn sm" onClick={() => { onCargar(a); onClose(); }} title="Cargarlo como boceto o logo de un producto del pedido"><Icon name="boceto" size={14} />Cargar en un producto</button>}
        {oc.puede && !oc.adjuntos.includes(a.id) && <button className="btn sm" onClick={() => { oc.marcar(a); onClose(); }} title="Queda cargada en el pedido como orden de compra del cliente"><Icon name="receipt" size={14} />Es la orden de compra</button>}
        <a className="btn sm" href={url(true)}><Icon name="download" size={14} />Descargar</a>
        <a className="btn sm" href={url()} target="_blank" rel="noreferrer"><Icon name="external" size={14} />Abrir</a>
        <button className="btn ghost icon visor-x" onClick={onClose} aria-label="Cerrar"><Icon name="x" size={20} /></button>
      </div>
      {i > 0 && <button className="visor-flecha izq" onClick={() => setI(i - 1)} aria-label="Anterior"><Icon name="chevron" size={28} /></button>}
      {esPdf(a.mime)
        ? <div key={a.id} className="visor-pdf" onMouseDown={(e) => e.stopPropagation()}><VistaPdf url={url()} paginas={30} cargando="Cargando el PDF…" ayuda="Descargalo para verlo." /></div>
        : <img key={a.id} src={url()} alt={a.nombre} onMouseDown={(e) => e.stopPropagation()} />}
      {i < imagenes.length - 1 && <button className="visor-flecha der" onClick={() => setI(i + 1)} aria-label="Siguiente"><Icon name="chevron" size={28} /></button>}
    </div>,
    document.body,
  );
}

// Reacciones con emojis (pedido de Rodrigo del 13/11/2026): los más usados en el equipo. Tocar uno lo pone o lo saca.
const EMOJIS = ['👍', '❤️', '😂', '🎉', '🙏', '👀', '✅', '🔥'];

// Las reacciones de un mensaje: cada emoji con cuántos (en color si estás vos) y, al pasar el mouse, quiénes.
function Reacciones({ m, meId, puede, onReaccionar }: { m: Mensaje; meId: number; puede: boolean; onReaccionar: (emoji: string) => void }) {
  const { meta } = useMeta();
  const lista = m.reacciones ?? [];
  if (!lista.length) return null;
  const nombres = (ids: number[]) => ids.map((id) => (id === meId ? 'Vos' : userOf(meta, id)?.name.split(' ')[0] ?? 'Alguien')).join(', ');
  return (
    <div className="msg-reacciones">
      {lista.map((r) => {
        const mia = r.users.includes(meId);
        return (
          <button key={r.emoji} type="button" className={`reac${mia ? ' mia' : ''}`} disabled={!puede} onClick={() => onReaccionar(r.emoji)}
            title={`${nombres(r.users)} ${r.users.length === 1 && !mia ? 'reaccionó' : 'reaccionaron'} con ${r.emoji}`} aria-pressed={mia}
            aria-label={`${r.emoji} ${r.users.length}: ${nombres(r.users)}${puede ? `. ${mia ? 'Sacar' : 'Sumar'} la tuya` : ''}`}>
            <span className="reac-e">{r.emoji}</span><span className="reac-n">{r.users.length}</span>
          </button>
        );
      })}
      {puede && <ElegirEmoji onElegir={onReaccionar} chico />}
    </div>
  );
}

// El botón de la carita que abre los emojis.
function ElegirEmoji({ onElegir, chico }: { onElegir: (emoji: string) => void; chico?: boolean }) {
  const [abierto, setAbierto] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!abierto) return;
    const fuera = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setAbierto(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setAbierto(false); } };
    document.addEventListener('mousedown', fuera);
    window.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('mousedown', fuera); window.removeEventListener('keydown', esc, true); };
  }, [abierto]);
  return (
    <div className="emoji-elegir" ref={ref}>
      <button type="button" className={chico ? 'reac reac-mas' : 'btn ghost sm icon'} title="Reaccionar" aria-label="Reaccionar" aria-expanded={abierto}
        onClick={() => setAbierto(!abierto)}><Icon name="smile" size={chico ? 13 : 14} />{chico && <span className="reac-n">+</span>}</button>
      {abierto && (
        <div className="emoji-pop" role="menu" aria-label="Elegir una reacción">
          {EMOJIS.map((e) => <button key={e} type="button" role="menuitem" onClick={() => { setAbierto(false); onElegir(e); }} aria-label={`Reaccionar con ${e}`}>{e}</button>)}
        </div>
      )}
    </div>
  );
}

function MensajeVista({ m, cont, citado, meId, esAdmin, puedeReaccionar, vistoPor, onResponder, onEditado, onIrA, onAbrirImagen, onTarea, onCargar }: {
  m: Mensaje; cont: boolean; citado?: Mensaje; meId: number; esAdmin: boolean; puedeReaccionar: boolean; vistoPor?: User[];
  onResponder: () => void; onEditado: (m: Mensaje) => void; onIrA: (id: number) => void; onAbrirImagen: (id: number) => void; onTarea?: () => void; onCargar?: (a: Adjunto) => void;
}) {
  const { meta } = useMeta();
  const toast = useToast();
  const [editando, setEditando] = useState(false);
  const u = userOf(meta, m.user_id);
  const mio = m.user_id === meId;
  const hora = new Date(m.created_at).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
  const mencionado = m.menciones.includes(meId) && !mio;
  // Se ve enseguida y se manda; si no se pudo, vuelve como estaba.
  const reaccionar = async (emoji: string) => {
    const antes = m.reacciones ?? [];
    const yaEsta = antes.some((r) => r.emoji === emoji && r.users.includes(meId));
    const luego = yaEsta ? antes.map((r) => (r.emoji === emoji ? { ...r, users: r.users.filter((x) => x !== meId) } : r)).filter((r) => r.users.length)
      : antes.some((r) => r.emoji === emoji) ? antes.map((r) => (r.emoji === emoji ? { ...r, users: [...r.users, meId] } : r)) : [...antes, { emoji, users: [meId] }];
    onEditado({ ...m, reacciones: luego });
    try { const r = await http<{ reacciones: Mensaje['reacciones'] }>('POST', `/mensajes/${m.id}/reacciones`, { emoji }); onEditado({ ...m, reacciones: r.reacciones }); }
    catch (e) { onEditado({ ...m, reacciones: antes }); toast((e as Error).message, true); }
  };
  if (m.borrado_at) {
    return <div className={`conv-msg borrado${cont ? ' cont' : ''}`} id={`msg-${m.id}`}><div className="msg-av" /><div className="msg-main"><span className="muted small">Mensaje borrado</span></div></div>;
  }
  return (
    <div className={`conv-msg${cont ? ' cont' : ''}${mio ? ' mio' : ''}${mencionado ? ' mencionado' : ''}`} id={`msg-${m.id}`}>
      <div className="msg-av">{!cont && <UserAvatar id={m.user_id} />}</div>
      <div className="msg-main">
        {!cont && <div className="msg-head"><b>{u?.name ?? 'Alguien'}</b>{m.source === 'mcp' && <span className="tag">con Claude</span>}<time dateTime={m.created_at} title={fmtDate(m.created_at, true)}>{hora}</time></div>}
        {m.nc_id && <Link className="tag bad msg-nc" to={`/no-conformidades?nc=${m.nc_id}`} title="Nota de la bitácora de la no conformidad">
          <Icon name="alert" size={12} />{m.nc_numero ? `NC-${String(m.nc_numero).padStart(4, '0')}` : 'No conformidad'}</Link>}
        {citado && (
          <button type="button" className="msg-cita" onClick={() => onIrA(citado.id)}>
            <b>{userOf(meta, citado.user_id)?.name ?? 'Alguien'}</b> <span className="ellipsis">{citado.borrado_at ? 'Mensaje borrado' : textoPlano(citado.body) || '📎 Adjunto'}</span>
          </button>
        )}
        {editando
          ? <Escribir inicial={m.body} autoFocus onCancelar={() => setEditando(false)} onEnviar={async (body) => {
            try { onEditado({ ...m, ...(await http<Omit<Mensaje, 'key' | 'kind' | 'at'>>('PATCH', `/mensajes/${m.id}`, { body })) }); setEditando(false); return true; }
            catch (e) { toast((e as Error).message, true); return false; }
          }} />
          : m.body ? <Cuerpo body={m.body} meId={meId} /> : null}
        {!editando && <Adjuntos adjuntos={m.adjuntos ?? []} onAbrir={onAbrirImagen} onCargar={onCargar} />}
        {!editando && <Reacciones m={m} meId={meId} puede={puedeReaccionar} onReaccionar={reaccionar} />}
        {(m.editado_at || (vistoPor && vistoPor.length > 0)) && !editando && (
          <div className="msg-pie">
            {m.editado_at && <span className="muted" title={fmtDate(m.editado_at, true)}>(editado)</span>}
            {vistoPor && vistoPor.length > 0 && <span className="muted visto" title={`Visto por ${vistoPor.map((v) => v.name).join(', ')}`}>
              Visto por {vistoPor.slice(0, 3).map((v) => v.name.split(' ')[0]).join(', ')}{vistoPor.length > 3 ? ` y ${vistoPor.length - 3} más` : ''}</span>}
          </div>
        )}
      </div>
      {!editando && (
        <div className="msg-acciones">
          {cont && <time className="msg-hora" dateTime={m.created_at}>{hora}</time>}
          {puedeReaccionar && <ElegirEmoji onElegir={reaccionar} />}
          <button className="btn ghost sm icon" title="Responder" aria-label="Responder" onClick={onResponder}><Icon name="reply" size={14} /></button>
          {onTarea && puedeReaccionar && <button className="btn ghost sm icon" title="Crear una tarea con este mensaje" aria-label="Crear tarea" onClick={onTarea}><Icon name="task" size={14} /></button>}
          {mio && !gifDe(m.body) && <button className="btn ghost sm icon" title="Editar" aria-label="Editar" onClick={() => setEditando(true)}><Icon name="edit" size={14} /></button>}
          {(mio || esAdmin) && <button className="btn ghost sm icon danger" title="Borrar" aria-label="Borrar" onClick={async () => {
            if (!confirm('¿Borrar este mensaje? Va a quedar «Mensaje borrado».')) return;
            try { await http('DELETE', `/mensajes/${m.id}`); onEditado({ ...m, borrado_at: new Date().toISOString(), body: '' }); } catch (e) { toast((e as Error).message, true); }
          }}><Icon name="trash" size={14} /></button>}
        </div>
      )}
    </div>
  );
}

// ---------- El panel ----------

const DIA = (iso: string) => {
  const d = new Date(iso);
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  const ese = new Date(d); ese.setHours(0, 0, 0, 0);
  const dif = Math.round((hoy.getTime() - ese.getTime()) / 86_400_000);
  if (dif === 0) return 'Hoy';
  if (dif === 1) return 'Ayer';
  return d.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long', ...(d.getFullYear() !== hoy.getFullYear() ? { year: 'numeric' } : {}) });
};
const leerFiltro = () => { try { return localStorage.getItem('crm:conv-filtro') === 'mensajes' ? 'mensajes' : 'todo'; } catch { return 'todo'; } };

export function ConversacionPanel({ type, recordId, onClose, className = '', mensaje }: { type: ObjectType; recordId: number; onClose?: () => void; className?: string; mensaje?: number }) {
  const { meta } = useMeta();
  const toast = useToast();
  const me = meta.me;
  const [items, setItems] = useState<Map<string, Item>>(new Map());
  const [estado, setEstado] = useState<{ participantes: Participante[]; siguiendo: boolean; estados: Array<{ status: string; color: string }> }>({ participantes: [], siguiendo: false, estados: [] });
  const [error, setError] = useState<string | null>(null);
  const [cargado, setCargado] = useState(false);
  // Hasta dónde había leído al abrir: la raya de «Nuevos» queda ahí mientras está abierta.
  const [leidoAlAbrir, setLeidoAlAbrir] = useState<number | null>(null);
  const [filtro, setFiltro] = useState<'todo' | 'mensajes'>(leerFiltro);
  // Chat interno (pedidos; Producción, Logística y admin): la pestaña «🔒 Interno», que se lee aparte.
  const [puedeInterno, setPuedeInterno] = useState(false);
  const [pestana, setPestana] = useState<'todos' | 'interno'>('todos');
  const [leidoInternoAlAbrir, setLeidoInternoAlAbrir] = useState<number | null>(null);
  const marcadoInterno = useRef(0);
  const [respondiendo, setRespondiendo] = useState<Mensaje | null>(null);
  const [abajoNuevos, setAbajoNuevos] = useState(0);
  const cursor = useRef<string | null>(null);
  useConversacionAbierta('mensaje', recordId);
  const lista = useRef<HTMLDivElement>(null);
  const pegado = useRef(true);
  const marcado = useRef(0);
  const [visor, setVisor] = useState<number | null>(null);
  // Cargar un archivo de la conversación en un producto del pedido (CargarAdjunto.tsx).
  const [cargar, setCargar] = useState<AdjuntoRef | null>(null);
  const [oc, setOc] = useState<OcEnConversacion>({ hay: false, adjuntos: [] });
  const [ocOcupado, setOcOcupado] = useState<number | null>(null);
  const [asignados, setAsignados] = useState<Record<string, Asignacion[]>>({});
  const [nombre, setNombre] = useState('');
  const [tarea, setTarea] = useState<Mensaje | null>(null);
  // Los grupos de actualizaciones que se abrieron (por la primera de cada uno).
  const [abiertos, setAbiertos] = useState<Set<string>>(new Set());
  const alternar = (k: string) => setAbiertos((prev) => { const n = new Set(prev); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  // Soltar imágenes en cualquier parte del panel: van al cuadro de escribir.
  const soltar = useRef<((files: File[]) => void) | null>(null);
  const registrarSoltar = useCallback((f: ((files: File[]) => void) | null) => { soltar.current = f; }, []);
  const [encima, setEncima] = useState(0);

  const mezclar = useCallback((nuevos: Item[]) => {
    if (!nuevos.length) return;
    setItems((prev) => {
      const m = new Map(prev);
      for (const it of nuevos) m.set(it.key, it);
      return m;
    });
  }, []);

  const traer = useCallback(async (inicial: boolean) => {
    // Lo de los últimos 20 minutos de nuevo (no solo desde la última vez): lo que llega de ClickUp viene con su hora.
    const desde = inicial || !cursor.current ? undefined : new Date(Date.parse(cursor.current) - 20 * 60_000).toISOString();
    const r = await http<Respuesta>('GET', `/records/${type}/${recordId}/conversacion${qs({ desde })}`);
    cursor.current = r.ahora;
    if (r.nombre) setNombre(r.nombre);
    if (r.asignados) setAsignados(r.asignados);
    if (r.oc_cliente) setOc((x) => ({ ...r.oc_cliente!, puede: r.oc_cliente!.puede ?? x.puede }));
    if (inicial) {
      setItems(new Map(r.items.map((it) => [it.key, it])));
      setLeidoAlAbrir(r.leido_hasta);
      setLeidoInternoAlAbrir(r.leido_interno_hasta ?? 0);
      setPuedeInterno(!!r.interno);
      setCargado(true);
    } else mezclar(r.items);
    setEstado((s) => ({ participantes: r.participantes, siguiendo: r.siguiendo, estados: r.estados ?? s.estados }));
  }, [type, recordId, mezclar]);

  useEffect(() => {
    let vivo = true;
    setCargado(false); setItems(new Map()); setAsignados({}); setOc({ hay: false, adjuntos: [] }); cursor.current = null; marcado.current = 0; marcadoInterno.current = 0; pegado.current = true; setPestana('todos');
    traer(true).catch((e) => vivo && setError((e as Error).message));
    const t = setInterval(() => { if (document.visibilityState === 'visible') traer(false).catch(() => undefined); }, 12_000);
    const alVolver = () => { if (document.visibilityState === 'visible') traer(false).catch(() => undefined); };
    document.addEventListener('visibilitychange', alVolver);
    return () => { vivo = false; clearInterval(t); document.removeEventListener('visibilitychange', alVolver); };
  }, [traer]);

  // Recién cargado en un producto (CargarAdjunto.tsx): la marca enseguida, sin esperar la próxima lectura.
  useCambioArchivos(recordId, () => { traer(false).catch(() => undefined); });
  useCambioOc(recordId, () => { traer(false).catch(() => undefined); });

  const ordenados = useMemo(() => [...items.values()].sort((x, y) => x.at.localeCompare(y.at) || x.key.localeCompare(y.key)), [items]);
  const todosLosMensajes = useMemo(() => ordenados.filter((i): i is Mensaje => i.kind === 'mensaje'), [ordenados]);
  const porId = useMemo(() => new Map(todosLosMensajes.map((m) => [m.id, m])), [todosLosMensajes]);
  const enInterno = puedeInterno && pestana === 'interno';
  // Cada pestaña con lo suyo: «Todos» sin lo interno (con la actividad); «Interno», solo sus mensajes.
  const publicos = useMemo(() => todosLosMensajes.filter((m) => !m.interno), [todosLosMensajes]);
  const internos = useMemo(() => todosLosMensajes.filter((m) => m.interno), [todosLosMensajes]);
  const mensajes = enInterno ? internos : publicos;
  const visibles = enInterno ? internos : filtro === 'mensajes' ? publicos : ordenados.filter((i) => i.kind !== 'mensaje' || !i.interno);
  const ultimoId = mensajes.length ? Math.max(...mensajes.map((m) => m.id)) : 0;
  const leidoDe = (p: Participante | undefined, interno: boolean) => (interno ? p?.leido_interno_hasta ?? 0 : p?.leido_hasta ?? 0);
  const yoPart = estado.participantes.find((p) => p.user_id === me.id);
  // Lo que falta leer en la otra pestaña (el numerito de la pestaña).
  const sinLeerEn = (lista: Mensaje[], interno: boolean) => lista.filter((m) => !m.borrado_at && m.user_id !== me.id && m.id > leidoDe(yoPart, interno)).length;
  const sinLeerTodos = puedeInterno && pestana !== 'todos' ? sinLeerEn(publicos, false) : 0;
  const sinLeerInterno = puedeInterno && pestana !== 'interno' ? sinLeerEn(internos, true) : 0;

  // Marcar leído lo que está a la vista (si la pestaña está a la vista): cada pestaña lo suyo.
  useEffect(() => {
    const ref = enInterno ? marcadoInterno : marcado;
    if (!cargado || ultimoId <= ref.current || document.visibilityState !== 'visible') return;
    ref.current = ultimoId;
    setEstado((s) => ({ ...s, participantes: s.participantes.map((p) => (p.user_id === me.id ? { ...p, ...(enInterno ? { leido_interno_hasta: Math.max(ultimoId, p.leido_interno_hasta ?? 0) } : { leido_hasta: Math.max(ultimoId, p.leido_hasta) }) } : p)) }));
    http('POST', `/records/${type}/${recordId}/conversacion/leido`, { hasta: ultimoId, ...(enInterno ? { interno: true } : {}) })
      .then(() => { refrescarNoLeidas(); if (enInterno) refrescarInternos(); }, () => undefined);
  }, [cargado, ultimoId, type, recordId, enInterno, me.id]);
  const cambiarPestana = (p: 'todos' | 'interno') => {
    if (p === pestana) return;
    setPestana(p); setRespondiendo(null); pegado.current = true; prevLargo.current = 0;
  };

  // Abajo de todo al abrir y cuando llega algo nuevo (si se estaba abajo); si no, el aviso de «nuevos».
  const largo = visibles.length;
  const prevLargo = useRef(0);
  useLayoutEffect(() => {
    const el = lista.current;
    if (!el || !cargado) return;
    if (pegado.current || prevLargo.current === 0) { el.scrollTop = el.scrollHeight; setAbajoNuevos(0); }
    else if (largo > prevLargo.current) setAbajoNuevos((n) => n + largo - prevLargo.current);
    prevLargo.current = largo;
  }, [largo, cargado]);
  const alScroll = () => {
    const el = lista.current;
    if (!el) return;
    pegado.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    if (pegado.current) setAbajoNuevos(0);
  };
  const irAbajo = () => { const el = lista.current; if (el) { el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }); pegado.current = true; setAbajoNuevos(0); } };
  const irA = (id: number) => {
    const el = document.getElementById(`msg-${id}`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('destello');
    setTimeout(() => el.classList.remove('destello'), 1600);
  };
  // Desde una notificación: al mensaje (una vez cargada; queda resaltado un momento).
  const fuiA = useRef<number | null>(null);
  useEffect(() => {
    if (!cargado || !mensaje || fuiA.current === mensaje || !porId.has(mensaje)) return;
    fuiA.current = mensaje;
    // Una mención del chat interno abre esa pestaña.
    const destino = porId.get(mensaje)?.interno ? 'interno' : 'todos';
    if (destino !== pestana) setPestana(destino);
    pegado.current = false;
    setTimeout(() => irA(mensaje), 80);
  }, [cargado, mensaje, porId]); // eslint-disable-line react-hooks/exhaustive-deps

  const enviar = async (body: string, adjuntos: number[]) => {
    try {
      const m = await http<Omit<Mensaje, 'key' | 'kind' | 'at'>>('POST', `/records/${type}/${recordId}/conversacion`,
        { body, responde_a: respondiendo?.id ?? null, adjuntos, ...(enInterno ? { interno: true } : {}) });
      pegado.current = true;
      mezclar([{ ...m, key: `m${m.id}`, kind: 'mensaje', at: m.created_at }]);
      setRespondiendo(null);
      if (enInterno) refrescarInternos();
      // Quien escribe pasa a seguirla (y leyó hasta acá en esta pestaña).
      const leyo = enInterno ? { leido_interno_hasta: m.id } : { leido_hasta: m.id };
      setEstado((s) => ({ ...s, siguiendo: true, participantes: s.participantes.some((p) => p.user_id === me.id) ? s.participantes.map((p) => (p.user_id === me.id ? { ...p, siguiendo: true, ...leyo } : p))
        : [...s.participantes, { user_id: me.id, leido_hasta: enInterno ? 0 : m.id, leido_interno_hasta: enInterno ? m.id : 0, siguiendo: true, motivo: 'escribio' }] }));
      traer(false).catch(() => undefined);
      return true;
    } catch (e) { toast((e as Error).message, true); return false; }
  };

  const seguir = async () => {
    try {
      const r = await http<{ siguiendo: boolean }>('PUT', `/records/${type}/${recordId}/conversacion/seguir`, { siguiendo: !estado.siguiendo });
      toast(r.siguiendo ? 'Te van a contar los mensajes nuevos' : 'Dejaste de seguir la conversación');
      traer(false).catch(() => undefined);
      refrescarNoLeidas();
    } catch (e) { toast((e as Error).message, true); }
  };

  const siguen = estado.participantes.filter((p) => p.siguiendo).map((p) => userOf(meta, p.user_id)).filter((u): u is User => !!u);
  // «Visto por»: en el último mensaje, los que ya lo leyeron (sin contar a quien lo escribió).
  const ultimo = mensajes.filter((m) => !m.borrado_at).at(-1);
  const vistoUltimo = ultimo ? estado.participantes.filter((p) => p.user_id !== ultimo.user_id && leidoDe(p, enInterno) >= ultimo.id)
    .map((p) => userOf(meta, p.user_id)).filter((u): u is User => !!u) : [];
  const puedeEscribir = me.role !== 'viewer';
  // Solo en pedidos (los productos con boceto y logo) y para quien puede cambiar cosas.
  const puedeCargar = type === 'order' && puedeEscribir && !meta.real_user;
  // «Es la orden de compra»: queda cargada en el pedido (una copia; el archivo sigue en la conversación).
  const marcarOc = async (a: Adjunto) => {
    if (ocOcupado) return;
    setOcOcupado(a.id);
    try { await http('POST', `/records/order/${recordId}/oc-cliente`, { adjunto_id: a.id }); toast('Quedó como orden de compra del cliente'); avisarOc(recordId); }
    catch (e) { toast((e as Error).message, true); }
    setOcOcupado(null);
  };
  const noEsOc = async (a: Adjunto) => {
    try {
      await http('PUT', `/records/order/${recordId}/conversacion/adjuntos/${a.id}/no-es-oc`);
      setItems((prev) => new Map([...prev].map(([k, it]) => [k, it.kind === 'mensaje' && it.adjuntos?.some((y) => y.id === a.id) ? { ...it, adjuntos: it.adjuntos.map((y) => (y.id === a.id ? { ...y, no_es_oc: 1 } : y)) } : it])));
    } catch (e) { toast((e as Error).message, true); }
  };
  // Los logos y bocetos anteriores de la empresa (UsadosAntes.tsx): los últimos, sugeridos mientras el pedido no tiene
  // ninguno, y todos con el botón del cuadro de escribir.
  const conUsados = (type === 'order' || type === 'deal') && puedeEscribir && !meta.real_user;
  const usados = useUsadosAntes(type, recordId, conUsados);
  useCambioArchivos(recordId, () => { usados.reload(); });
  const [verUsados, setVerUsados] = useState<{ clave?: string } | null>(null);
  const [sinTira, setSinTira] = useState<number | null>(null);
  // Lo que se ve en el visor: las imágenes y los PDF (lo demás se descarga).
  const imagenes = mensajes.filter((m) => !m.borrado_at).flatMap((m) => (m.adjuntos ?? []).filter((a) => esImagen(a.mime) || esPdf(a.mime))
    .map((a) => ({ ...a, autor: userOf(meta, m.user_id)?.name ?? 'Alguien', at: m.created_at })));
  const conArchivos = (e: React.DragEvent) => e.dataTransfer.types.includes('Files');

  let diaAnt = '';
  let autorAnt: { id: number | null; at: number } | null = null;
  let rayaPuesta = false;
  const leidoAbrir = enInterno ? leidoInternoAlAbrir : leidoAlAbrir;
  return (
    <OcCtx.Provider value={{ ...oc, puede: puedeCargar && !!oc.puede && !enInterno, ocupado: ocOcupado,
      marcar: (a) => { void marcarOc(a); }, noEs: (a) => { void noEsOc(a); } }}>
    <AsignadosCtx.Provider value={asignados}>
    <section className={`conv ${className}${encima > 0 ? ' soltando' : ''}${enInterno ? ' interno' : ''}`} aria-label={enInterno ? 'Chat interno' : 'Conversación'}
      onDragEnter={(e) => { if (puedeEscribir && conArchivos(e)) { e.preventDefault(); setEncima((n) => n + 1); } }}
      onDragLeave={(e) => { if (conArchivos(e)) setEncima((n) => Math.max(0, n - 1)); }}
      onDragOver={(e) => { if (puedeEscribir && conArchivos(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }}
      onDrop={(e) => { if (!conArchivos(e)) return; e.preventDefault(); setEncima(0); soltar.current?.([...e.dataTransfer.files]); }}>
      {encima > 0 && <div className="conv-soltar"><Icon name="clip" size={28} />Soltá los archivos para adjuntarlos</div>}
      {visor != null && <Visor imagenes={imagenes} inicio={visor} onClose={() => setVisor(null)} onCargar={puedeCargar ? setCargar : undefined} />}
      {cargar && <CargarAdjunto recordId={recordId} adjunto={cargar} onClose={() => setCargar(null)} />}
      {verUsados && <UsadosAntes<Omit<Mensaje, 'key' | 'kind' | 'at'>> type={type} recordId={recordId} interno={enInterno} inicial={verUsados.clave} onClose={() => setVerUsados(null)}
        onUsado={(m) => {
          setVerUsados(null);
          pegado.current = true;
          mezclar([{ ...m, key: `m${m.id}`, kind: 'mensaje', at: m.created_at }]);
          usados.reload();
          if (enInterno) refrescarInternos();
          traer(false).catch(() => undefined);
          toast('Quedó en la conversación');
          // En un pedido, enseguida a qué producto va (se puede cancelar y hacerlo después desde el archivo).
          const a = m.adjuntos?.[0];
          if (a && puedeCargar && sePuedeCargar(a)) setCargar(a);
        }} />}
      <header className="conv-head">
        <Icon name="chat" size={16} />
        <h3>Conversación</h3>
        {siguen.length > 0 && (
          <span className="avatar-stack conv-siguen" title={`La siguen: ${siguen.map((u) => u.name).join(', ')}`}>
            {siguen.slice(0, 5).map((u) => <Avatar key={u.id} name={u.name} photo={u.photo_url} size="sm" />)}
            {siguen.length > 5 && <span className="avatar sm">+{siguen.length - 5}</span>}
          </span>
        )}
        <span className="grow" />
        {!enInterno && <div className="seg" role="group" aria-label="Qué mostrar">
          <button className={filtro === 'todo' ? 'on' : ''} onClick={() => { setFiltro('todo'); try { localStorage.setItem('crm:conv-filtro', 'todo'); } catch { /* sin memoria */ } }}>Todo</button>
          <button className={filtro === 'mensajes' ? 'on' : ''} onClick={() => { setFiltro('mensajes'); try { localStorage.setItem('crm:conv-filtro', 'mensajes'); } catch { /* sin memoria */ } }} title="Solo los mensajes, sin la actividad">Mensajes</button>
        </div>}
        <button className={`btn ghost sm icon${estado.siguiendo ? ' on' : ''}`} onClick={seguir} title={estado.siguiendo ? 'Dejar de seguir (no te cuenta los mensajes nuevos)' : 'Seguir: te cuenta los mensajes nuevos'}
          aria-label={estado.siguiendo ? 'Dejar de seguir' : 'Seguir'} aria-pressed={estado.siguiendo}><Icon name="bell" size={15} /></button>
        {onClose && <button className="btn ghost sm icon" onClick={onClose} aria-label="Cerrar la conversación"><Icon name="x" size={16} /></button>}
      </header>
      {puedeInterno && (
        <div className="conv-pestanas" role="tablist" aria-label="Conversación o chat interno">
          <button type="button" role="tab" aria-selected={!enInterno} className={!enInterno ? 'on' : ''} onClick={() => cambiarPestana('todos')}
            title="La conversación de todos: el comercial, Back office, Producción y Logística">
            Todos{sinLeerTodos > 0 && <span className="count nuevo">{sinLeerTodos}</span>}</button>
          <button type="button" role="tab" aria-selected={enInterno} className={`int${enInterno ? ' on' : ''}`} onClick={() => cambiarPestana('interno')}
            title="Solo Producción, Logística, Depósito y administradores: el comercial no lo ve">
            <span aria-hidden="true">🔒</span> Interno{sinLeerInterno > 0 && <span className="count interno">{sinLeerInterno}</span>}</button>
        </div>
      )}
      <div className={`conv-lista${filtro === 'todo' && !enInterno ? ' con-riel' : ''}`} ref={lista} onScroll={alScroll}>
        {error && <div className="empty plain">{error}</div>}
        {!cargado && !error && <div className="conv-vacio"><Cargando /></div>}
        {cargado && enInterno && <div className="conv-interno-aviso"><span aria-hidden="true">🔒</span> Solo Producción, Logística, Depósito y administradores. El comercial y Back office no lo ven.</div>}
        {cargado && enInterno && !visibles.length && (
          <div className="conv-vacio">
            <span className="conv-vacio-candado" aria-hidden="true">🔒</span>
            <p><b>Todavía no hay nada interno.</b><br />Lo que escribas acá queda entre Producción, Logística y administración: ideal para resolver un problema del pedido antes de preocupar al comercial.</p>
          </div>
        )}
        {cargado && !enInterno && !visibles.length && (
          <div className="conv-vacio">
            <Icon name="chat" size={28} />
            <p><b>Todavía no hay comentarios.</b><br />Escribí lo que haga falta del {OBJECTS[type].single.toLowerCase()} y mencioná con @ a quien tenga que enterarse: le llega un aviso. Podés pegar capturas o adjuntar fotos.</p>
          </div>
        )}
        {(() => {
          // Mensajes como tarjetas; las actualizaciones, en el riel. Tres o más seguidas (del mismo día, sin mensajes en el
          // medio), juntas en una fila que se despliega.
          const out: ReactNode[] = [];
          let tanda: Evento[] = [];
          const vaciar = () => {
            if (!tanda.length) return;
            const evs = tanda;
            tanda = [];
            if (evs.length >= AGRUPAR_DESDE) {
              const k = evs[0].key;
              out.push(<GrupoEventos key={`g${k}`} evs={evs} type={type} estados={estado.estados} abierto={abiertos.has(k)} onToggle={() => alternar(k)} />);
            } else for (const e of evs) out.push(<EventoLinea key={e.key} e={e} type={type} estados={estado.estados} />);
          };
          for (const it of visibles) {
            const dia = DIA(it.at);
            if (dia !== diaAnt) { vaciar(); out.push(<div key={`d${it.key}`} className="conv-dia"><span>{dia}</span></div>); diaAnt = dia; autorAnt = null; }
            if (it.kind !== 'mensaje') { autorAnt = null; tanda.push(it); continue; }
            vaciar();
            if (!rayaPuesta && leidoAbrir != null && it.id > leidoAbrir && it.user_id !== me.id) {
              rayaPuesta = true;
              out.push(<div key={`n${it.key}`} className="conv-nuevos"><span>Nuevos</span></div>);
              autorAnt = null;
            }
            const t = Date.parse(it.created_at);
            const cont = !it.responde_a && !!autorAnt && autorAnt.id === it.user_id && t - autorAnt.at < 5 * 60_000;
            autorAnt = { id: it.user_id, at: t };
            out.push(
              <MensajeVista key={it.key} m={it} cont={cont} citado={it.responde_a ? porId.get(it.responde_a) : undefined} meId={me.id} esAdmin={me.role === 'admin'} puedeReaccionar={puedeEscribir && !meta.real_user}
                vistoPor={ultimo && it.id === ultimo.id ? vistoUltimo : undefined}
                onResponder={() => setRespondiendo(it)} onIrA={irA} onAbrirImagen={setVisor}
                onEditado={(m) => mezclar([m])} onTarea={() => setTarea(it)} onCargar={puedeCargar ? setCargar : undefined} />,
            );
          }
          vaciar();
          return out;
        })()}
      </div>
      {abajoNuevos > 0 && <button className="btn sm conv-hay-nuevos" onClick={irAbajo}>↓ {abajoNuevos === 1 ? 'Hay algo nuevo' : `${abajoNuevos} novedades`}</button>}
      {conUsados && !enInterno && usados.data?.sugerir && sinTira !== recordId && (
        <TiraUsados res={usados.data} onElegir={(u) => setVerUsados({ clave: u.clave })} onTodos={() => setVerUsados({})} onOcultar={() => setSinTira(recordId)} />
      )}
      {puedeEscribir && enInterno && <div className="conv-interno-pie"><span aria-hidden="true">🔒</span> Lo ven Producción, Logística, Depósito y administradores</div>}
      {puedeEscribir
        ? <Escribir key={`${type}-${recordId}-${enInterno ? 'i' : 't'}`} onEnviar={enviar} subirA={`/records/${type}/${recordId}/conversacion/adjuntos`} registrarSoltar={registrarSoltar}
          extra={conUsados && <button type="button" className="btn ghost sm icon conv-clip" onClick={() => setVerUsados({})} title="Usados antes: logos y bocetos anteriores de esta empresa"
            aria-label="Logos y bocetos usados antes"><Icon name="history" size={18} /></button>}
          soloEquipo={enInterno} placeholder={enInterno ? 'Escribí al equipo interno… @ para mencionar' : undefined}
          respondiendo={respondiendo ? <>Respondiendo a <b>{userOf(meta, respondiendo.user_id)?.name ?? 'Alguien'}</b>: {textoPlano(respondiendo.body) || '📎 Adjunto'}</> : undefined}
          onCancelarRespuesta={() => setRespondiendo(null)} />
        : <div className="muted small conv-solo-mira">Tu usuario es de «Solo mira»: podés leer la conversación pero no escribir.</div>}
      {tarea && <CrearTareaDesdeMensaje m={{ id: tarea.id, user_id: tarea.user_id, texto: textoPlano(tarea.body), recordId, type, recordName: nombre || OBJECTS[type].single }}
        onClose={() => setTarea(null)} onCreada={() => traer(false).catch(() => undefined)} />}
    </section>
    </AsignadosCtx.Provider>
    </OcCtx.Provider>
  );
}

// ---------- Bandeja: las conversaciones que sigo ----------

// Por defecto, lo que falta leer; «Todas» es el historial. Agrupadas por día, con quién escribió lo último (y su foto), la
// mención a mí resaltada y, al pasar el mouse, crear una tarea con ese mensaje o marcarla leída / no leída.
const GRUPO = (iso: string) => {
  const d = new Date(iso); d.setHours(0, 0, 0, 0);
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  const dif = Math.round((hoy.getTime() - d.getTime()) / 86_400_000);
  return dif <= 0 ? 'Hoy' : dif === 1 ? 'Ayer' : dif < 7 ? 'Esta semana' : dif < 31 ? 'Este mes' : 'Antes';
};
function Resaltado({ texto, nombre }: { texto: string; nombre: string }) {
  const marca = `@${nombre}`;
  const partes = texto.split(marca);
  return <>{partes.map((p, i) => <Fragment key={i}>{i > 0 && <span className="mencion yo">{marca}</span>}{p}</Fragment>)}</>;
}
const leerPestana = (): 'sin_leer' | 'todas' => { try { return localStorage.getItem('crm:bandeja') === 'todas' ? 'todas' : 'sin_leer'; } catch { return 'sin_leer'; } };

export default function ConversacionesPage() {
  const { meta } = useMeta();
  const toast = useToast();
  const sinLeer = useNoLeidas();
  const [pestana, setPestanaState] = useState(leerPestana);
  const setPestana = (p: 'sin_leer' | 'todas') => { setPestanaState(p); try { localStorage.setItem('crm:bandeja', p); } catch { /* sin memoria */ } };
  const [tick, setTick] = useState(0);
  const [lista, setLista] = useState<NoLeidas | null>(null);
  const [fallo, setFallo] = useState('');
  const [abierta, setAbierta] = useState<{ type: ObjectType; id: number } | null>(null);
  const [tarea, setTarea] = useState<ConvResumen | null>(null);
  const solo = pestana === 'sin_leer';
  useEffect(() => {
    // Si se cambió de pestaña antes de que conteste, la respuesta vieja no pisa la nueva.
    let vigente = true;
    setFallo('');
    http<NoLeidas>('GET', `/conversaciones${qs({ no_leidas: solo ? 1 : undefined, limite: 100 })}`)
      .then((d) => { if (vigente) setLista(d); }, (e) => { if (vigente) { setLista(null); setFallo((e as Error).message); } });
    return () => { vigente = false; };
  }, [solo, tick, sinLeer.no_leidos]);
  const convs = lista?.conversaciones ?? [];
  const puede = meta.me.role !== 'viewer' && !meta.real_user;
  const actualizar = () => { setTick((t) => t + 1); refrescarNoLeidas(); };
  const marcar = async (c: ConvResumen, leida: boolean) => {
    try {
      if (leida) {
        await http('POST', `/records/${c.object_type}/${c.record_id}/conversacion/leido`, { hasta: c.ultimo_id });
        // El chat interno se lee aparte.
        if (c.internos_no_leidos) await http('POST', `/records/${c.object_type}/${c.record_id}/conversacion/leido`, { hasta: c.ultimo_id, interno: true });
      }
      else await http('POST', `/records/${c.object_type}/${c.record_id}/conversacion/no-leido`);
      toast(leida ? 'Marcada como leída' : 'Marcada como no leída: vuelve a quedar pendiente');
      actualizar();
    } catch (e) { toast((e as Error).message, true); }
  };
  const grupos: Array<[string, ConvResumen[]]> = [];
  for (const c of convs) {
    const g = c.ultimo ? GRUPO(c.ultimo.created_at) : 'Antes';
    const ult = grupos[grupos.length - 1];
    if (ult && ult[0] === g) ult[1].push(c); else grupos.push([g, [c]]);
  }
  return (
    <div className="content">
      <div className="page-head">
        <h1>Conversaciones</h1>
        <span className="grow" />
        <div className="seg" role="group" aria-label="Cuáles">
          <button className={solo ? 'on' : ''} onClick={() => setPestana('sin_leer')}>Sin leer{sinLeer.no_leidos ? <span className={`seg-n${sinLeer.menciones ? ' mencion' : ''}`}>{sinLeer.no_leidos}</span> : null}</button>
          <button className={!solo ? 'on' : ''} onClick={() => setPestana('todas')}>Todas</button>
        </div>
      </div>
      <p className="muted small" style={{ marginTop: 0 }}>{solo
        ? 'Lo que todavía no leíste en los pedidos y negocios que seguís. Al abrir una conversación queda leída; si querés retomarla después, marcala como no leída.'
        : 'El historial de las conversaciones que seguís: donde escribiste, te mencionaron, sos el propietario o lo tenés en producción.'}</p>
      {fallo && <AvisoError mensaje={fallo} reintentar={actualizar} />}
      {!lista && !fallo && <Cargando />}
      {lista && !convs.length && (solo
        ? <div className="panel bandeja-vacia"><span className="bandeja-ok"><Icon name="check" size={22} /></span><b>Estás al día</b>
            <span className="muted small">No tenés mensajes sin leer.</span><button className="btn sm" onClick={() => setPestana('todas')}>Ver todas las conversaciones</button></div>
        : <div className="empty panel">Todavía no seguís ninguna conversación. Abrí un pedido y escribí en «Conversación».</div>)}
      {grupos.map(([g, cs]) => (
        <section key={g} className="bandeja-grupo">
          <div className="bandeja-dia">{g}</div>
          <div className="panel conv-bandeja">
            {cs.map((c) => {
              const autor = c.ultimo ? userOf(meta, c.ultimo.user_id) : null;
              const mio = c.ultimo?.user_id === meta.me.id;
              return (
                <div key={c.record_id} className={`conv-fila${c.no_leidos ? ' sin-leer' : ''}${c.menciones ? ' con-mencion' : ''}`} role="button" tabIndex={0}
                  onClick={() => setAbierta({ type: c.object_type, id: c.record_id })} onKeyDown={(e) => { if (e.key === 'Enter') setAbierta({ type: c.object_type, id: c.record_id }); }}>
                  <span className="conv-av"><Avatar name={c.name} type={c.object_type} />{c.no_leidos > 0 && <span className="conv-punto" aria-hidden />}</span>
                  <div className="grow" style={{ minWidth: 0 }}>
                    <div className="conv-fila-t">
                      <span className="ellipsis conv-nombre">{c.name}</span>
                      <span className={`tag conv-tipo ${c.object_type}`}>{OBJECTS[c.object_type].single}</span>
                      {c.menciones > 0 && <span className="tag mencion-tag" title="Te mencionaron"><Icon name="at" size={11} />Te mencionaron</span>}
                    </div>
                    {c.ultimo && (
                      <div className="conv-ultimo">
                        {c.ultimo.user_id ? <UserAvatar id={c.ultimo.user_id} size="xs" /> : null}
                        <span className="ellipsis">{c.ultimo.interno && <span className="chip-interno" title="Del chat interno">🔒</span>}<b>{mio ? 'Vos' : autor?.name.split(' ')[0] ?? 'Alguien'}:</b> <Resaltado texto={c.ultimo.body} nombre={meta.me.name} /></span>
                      </div>
                    )}
                  </div>
                  <div className="conv-lado">
                    {c.ultimo && <span className="small muted" title={fmtDate(c.ultimo.created_at, true)}>{fmtRelative(c.ultimo.created_at, true)}</span>}
                    {c.no_leidos > 0 && <span className={`count${c.menciones ? ' mencion' : ''}`} title={`${c.no_leidos} sin leer`}>{c.no_leidos}</span>}
                  </div>
                  <div className="conv-acciones" onClick={(e) => e.stopPropagation()}>
                    {puede && c.ultimo && <button className="btn ghost sm" title="Crear una tarea con este mensaje" onClick={() => setTarea(c)}><Icon name="task" size={14} />Tarea</button>}
                    {c.no_leidos > 0
                      ? <button className="btn ghost sm" title="Marcar como leída" onClick={() => marcar(c, true)}><Icon name="check" size={14} />Leída</button>
                      : <button className="btn ghost sm" title="Marcar como no leída: vuelve a quedar pendiente" onClick={() => marcar(c, false)}><Icon name="eye" size={14} />No leída</button>}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ))}
      {tarea?.ultimo && <CrearTareaDesdeMensaje m={{ id: tarea.ultimo.id, user_id: tarea.ultimo.user_id, texto: tarea.ultimo.body, recordId: tarea.record_id, type: tarea.object_type, recordName: tarea.name }}
        onClose={() => setTarea(null)} />}
      {abierta && <RecordPreview type={abierta.type} id={abierta.id} onClose={() => { setAbierta(null); actualizar(); }} />}
    </div>
  );
}
