import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import type { Bultos } from '../bultos';
import { useSearchParams } from 'react-router-dom';
import { http, qs, useMeta, useToast, Icon, fmtRelative, Cargando, AvisoError, initials, atiende, tienePerfil, useDebounced, useAsync, recordUrl, type CrmRecord } from '../lib';
import { Link } from 'react-router-dom';
import { InfoTip, Modal, QuienPidio, RecordPicker, alEsc, useCierreAlta } from '../components';
import { BotonAgregar } from '../botones';
import { Select, useFloating } from '../Select';
import { SelectorFecha } from '../Fecha';
import { lindo } from './Cronograma';
import { marcaProveedor } from '../proveedores';
import { ZONAS, nombreZona, type Zona } from '../zonas';
import { importarConRecarga } from '../recargaVersion';
import { MuestrasTab } from './RecorridosMuestras';
import { AdjuntosEncargo, MiniaturasEncargo, filtrarArchivos, subirAdjuntos, useSoltarArchivos, type AdjuntoEnc } from '../adjuntosEncargo';

// Recorridos (pedido de Rodrigo del 13/11/2026; src/worker/recorridos.ts, docs/RECORRIDOS.md): reemplaza la planilla
// «Recorridos» de Logística. Cualquiera carga un encargo al recorrido de un día —llevar o retirar muestras, un sobre,
// mercadería— eligiendo el destino de una sola base de destinos. Al elegirlo, el Hub dice si ese día (o el siguiente, o la
// semana que viene) ya se va a ese lugar, para sumarlo ahí, y qué días se suele ir. Logística lo ve en el cronograma y lo
// mete en el recorrido de un chofer.

// muestra: es una muestra. codigo: el número con que entrega el proveedor o el impresor (su pedido, su código de retiro), que
// el chofer pide al retirar.
export interface ItemEnc { cant: number | null; que: string; pdv: string | null; muestra?: boolean; codigo?: string | null }
export type EstadoEnc = 'pendiente' | 'hecho' | 'no_se_pudo' | 'cancelado';
import type { NotaLogistica } from '../NotasLogistica';
export interface Encargo {
  id: number; fecha: string; user_id: number | null; quien: string | null; destino: string; direccion: string | null; lugar_id: number | null; company_id: number | null;
  record_id: number | null; llevar: ItemEnc[]; retirar: ItemEnc[]; desde: string | null; hacia: string | null; horario: string | null; contacto: string | null;
  notas: string | null; urgente: boolean; estado: EstadoEnc; motivo: string | null; remito: number | null; hecho_chofer: string | null; hecho_por: number | null;
  origen: string; created_at: string; chofer?: string | null; parada?: string; hora?: string | null;
  junto_a?: string | null;   // a mano (Logística): la parada con la que va ese día, o «aparte»; sin nada, lo decide el Hub
  anotaciones?: NotaLogistica[];   // las anotaciones de logística de siempre de ese destino (NotasLogistica.tsx)
  bultos?: Bultos | null;   // los bultos que anotó Logística en su tarjeta del cronograma, por medida
  ajeno?: boolean; zona?: string | null;   // en el cronograma de la vendedora, el encargo de otra persona: sin el detalle, con la zona
  registro?: RegistroEnc | null;   // el pedido o negocio al que va atado (record_id)
  adjuntos?: AdjuntoEnc[];   // fotos y archivos (adjuntosEncargo.tsx); sin el campo, no tiene
}
export interface RegistroEnc { id: number; tipo: 'deal' | 'order'; nombre: string }
interface Habitual { texto: string; dias: number[]; por_semana: number }
export interface DestinoOpcion {
  tipo: 'lugar' | 'empresa' | 'expreso' | 'base' | 'suelto'; key: string; nombre: string; direccion: string | null; detalle: string | null;
  lugar_id: number | null; company_id: number | null; record_id?: number | null; motivo?: string | null; horario?: string | null; contacto?: string | null;
  proximos?: Array<{ fecha: string; que: string[] }>; habitual?: Habitual | null; veces?: number;
  cerca?: Cerca[]; dominio?: string | null; zona?: Zona | null;
}
// Un día que el recorrido pasa cerca (a menos de 2 km) de un destino, sin ir justo ahí.
interface Cerca { fecha: string; nombre: string; metros: number }
interface Base { id: string; nombre: string }

// ---------- Fechas ----------

const D = (iso: string) => new Date(`${iso}T12:00:00`);
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const sumar = (dia: string, n: number) => { const d = D(dia); d.setDate(d.getDate() + n); return iso(d); };
export const hoyIso = () => iso(new Date());
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const corto = (dia: string) => `${DIAS[D(dia).getDay()].slice(0, 3)} ${D(dia).getDate()}/${D(dia).getMonth() + 1}`;
// «Hoy», «Mañana», «El lunes 17/11».
export function cuando(dia: string, hoy = hoyIso()) {
  if (dia === hoy) return 'Hoy';
  if (dia === sumar(hoy, 1)) return 'Mañana';
  const d = D(dia);
  return `El ${DIAS[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1}`;
}
// El primer día hábil después de hoy: lo que se carga es, en general, para el día siguiente.
export function proximoHabil(desde = hoyIso()) { let d = sumar(desde, 1); while ([0, 6].includes(D(d).getDay())) d = sumar(d, 1); return d; }

const num = new Intl.NumberFormat('es-AR');
export const itemTexto = (i: ItemEnc) => [i.cant != null ? num.format(i.cant) : '', i.que, i.muestra ? '(muestra)' : '', i.pdv ? `(PDV ${i.pdv})` : '', i.codigo ? `(N° ${i.codigo})` : ''].filter(Boolean).join(' ');
export const ESTADO: Record<EstadoEnc, { nombre: string; clase: string }> = {
  pendiente: { nombre: 'Pendiente', clase: '' }, hecho: { nombre: 'Hecho', clase: 'ok' }, no_se_pudo: { nombre: 'No se pudo', clase: 'mal' }, cancelado: { nombre: 'Cancelado', clase: 'off' },
};

// El remito de traslado de los egresos de una parada del cronograma (lo que se le lleva al impresor ese día).
export async function abrirRemitoEgreso(fecha: string, clave: string, toast: (m: string, e?: boolean) => void) {
  const w = window.open('about:blank', '_blank');
  try {
    const r = await http<{ id: number }>('POST', '/cronograma/remito-traslado', { fecha, clave });
    if (w) w.location.href = `/api/cronograma/remito-traslado/${r.id}#imprimir`; else window.location.href = `/api/cronograma/remito-traslado/${r.id}`;
  } catch (e) { w?.close(); toast((e as Error).message, true); }
}
// El remito de traslado: se numera (la primera vez) y se abre para imprimir. La ventana se abre en el mismo clic, si no el
// navegador la bloquea.
export async function abrirRemito(id: number, toast: (m: string, e?: boolean) => void) {
  const w = window.open('about:blank', '_blank');
  try {
    await http('POST', `/recorridos/encargos/${id}/remito`);
    if (w) w.location.href = `/api/recorridos/encargos/${id}/remito#imprimir`; else window.location.href = `/api/recorridos/encargos/${id}/remito`;
  } catch (e) { w?.close(); toast((e as Error).message, true); }
}

// El mapa y las localidades solo se necesitan dentro de Destinos.
const DestinosTab = lazy(importarConRecarga(async () => ({ default: (await import('./RecorridosDestinos')).DestinosTab })));

// ---------- La página ----------

type Pestaña = 'agenda' | 'encargos' | 'muestras' | 'destinos';
export default function RecorridosPage() {
  const [sp, setSp] = useSearchParams();
  const { meta } = useMeta();
  const tab: Pestaña = (['agenda', 'encargos', 'muestras', 'destinos'] as const).find((t) => t === sp.get('tab')) ?? 'agenda';
  const abierto = Number(sp.get('encargo')) || null;
  const [nuevo, setNuevo] = useState<EncargoInicial | null>(sp.get('nuevo') ? {} : null);
  const [version, setVersion] = useState(0);
  const ir = (cambios: Record<string, string | null>) => setSp((p) => { const n = new URLSearchParams(p); for (const [k, v] of Object.entries(cambios)) { if (v == null) n.delete(k); else n.set(k, v); } return n; }, { replace: true });
  const cambio = useCallback(() => setVersion((v) => v + 1), []);
  // Un encargo cargado desde «Crear» (arriba, App.tsx) también se ve acá.
  useEffect(() => { window.addEventListener('encargos:cambio', cambio); return () => window.removeEventListener('encargos:cambio', cambio); }, [cambio]);
  const puede = meta.me.role !== 'viewer';
  // A la derecha de las pestañas: los botones de la pestaña Destinos (los pone DestinosTab con un portal).
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  return (
    <div className={`content rc-page${tab === 'destinos' ? ' list-fixed' : ''}`}>
      <div className="page-head">
        <h1 className="rc-titulo">Recorridos <InfoTip label="Qué es Recorridos">Lo que necesitás que el chofer lleve o retire un día: muestras, un sobre, mercadería, un trámite. Elegí el destino y te decimos si ese día ya se va ahí.</InfoTip></h1>
        {/* Una sola acción principal por pantalla: en Muestras y Destinos la principal es la de la pestaña. */}
        {puede && <button type="button" className={`btn${tab === 'muestras' || tab === 'destinos' ? '' : ' primary'}`} onClick={() => setNuevo({})}><Icon name="plus" size={16} />Nuevo encargo</button>}
      </div>
      <div className="rc-tabs-fila">
      <div className="tabs" role="tablist">
        {([['agenda', 'Próximos días'], ['encargos', 'Encargos'], ['muestras', 'Muestras'], ['destinos', 'Destinos']] as const).map(([k, t]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={`tab${tab === k ? ' on' : ''}`} onClick={() => ir({ tab: k === 'agenda' ? null : k })}>{t}</button>
        ))}
      </div>
      {tab === 'destinos' && <div className="rc-tab-acciones" ref={setSlot} />}
      </div>
      {tab === 'agenda' && <Agenda version={version} puede={puede} onCambio={cambio} onNuevo={(destino, fecha) => setNuevo({ destino, fecha })} onAbrir={(id) => ir({ encargo: String(id) })} />}
      {tab === 'encargos' && <ListaEncargos version={version} onAbrir={(id) => ir({ encargo: String(id) })} />}
      {tab === 'muestras' && <MuestrasTab version={version} onViaje={setNuevo} onAbrirEncargo={(id) => ir({ encargo: String(id) })} />}
      {tab === 'destinos' && <Suspense fallback={<Cargando />}><DestinosTab slot={slot} admin={meta.me.role === 'admin' ? <AdminRecorridos abierto /> : null} /></Suspense>}
      {nuevo && <EncargoModal inicial={nuevo} onClose={() => { setNuevo(null); ir({ nuevo: null }); }} onListo={() => { setNuevo(null); ir({ nuevo: null }); cambio(); }} />}
      {abierto && <EncargoModal id={abierto} onClose={() => ir({ encargo: null })} onListo={() => { ir({ encargo: null }); cambio(); }} />}
    </div>
  );
}

// ---------- Logos y zonas ----------

// El logo del lugar: el isotipo si es un importador VIP, el favicon de su dominio si es una empresa del CRM y, si no, sus
// iniciales sobre un color propio (siempre el mismo para el mismo nombre).
const sinLogo = new Set<string>();
const SOCIEDAD = /\b(s\.?\s?a\.?|s\.?\s?r\.?\s?l\.?|s\.?\s?a\.?\s?s\.?|s\.?\s?a\.?\s?i\.?\s?c\.?|y asociados|argentina)\b\.?/gi;
function monograma(nombre: string) {
  const limpio = lindo(nombre).replace(/\(.*?\)/g, '').replace(SOCIEDAD, '').trim() || nombre;
  return initials(limpio).slice(0, 2).toUpperCase();
}
function tono(nombre: string) { let h = 0; for (const c of nombre.toLowerCase()) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }
export function LogoLugar({ nombre, dominio, grande }: { nombre: string; dominio?: string | null; grande?: boolean }) {
  const marca = marcaProveedor(nombre) ?? marcaProveedor(nombre.replace(/\(.*?\)/g, '').trim());
  const src = !marca && dominio ? `/api/favicon/${encodeURIComponent(dominio)}` : '';
  const [mal, setMal] = useState(() => !src || sinLogo.has(src));
  useEffect(() => { setMal(!src || sinLogo.has(src)); }, [src]);
  const cls = `rc-logo${grande ? ' lg' : ''}`;
  if (marca) return <span className={`${cls} img`} style={{ background: marca.plate }} aria-hidden="true"><img src={`/proveedores/${marca.id}.png`} alt="" loading="lazy" /></span>;
  if (src && !mal) return <span className={`${cls} img`} aria-hidden="true"><img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => { sinLogo.add(src); setMal(true); }} /></span>;
  return <span className={`${cls} mono`} style={{ ['--h' as string]: tono(nombre) }} aria-hidden="true">{monograma(nombre)}</span>;
}
const ZonaTxt = ({ zona, localidad }: { zona?: Zona | null; localidad?: string | null }) => {
  const loc = localidad ? lindo(localidad) : '';
  if (!zona && !loc) return null;
  // «CABA · Villa Crespo», «Zona Norte · Florida»; si la localidad ya es la zona, una vez.
  const z = zona ? nombreZona(zona) : '';
  return <span className="rc-zona" data-z={zona ?? undefined}>{[z, loc && loc.toLowerCase() !== z.toLowerCase() && loc.toLowerCase() !== 'caba' ? loc : ''].filter(Boolean).join(' · ')}</span>;
};

// ---------- Próximos días ----------

interface ParadaAgenda { clave: string; nombre: string; localidad: string | null; direccion: string | null; tipos: Record<string, number>; detalle: string[]; encargos: Encargo[];
  anonima: boolean; chofer: string | null; company_id: number | null; lugar_id: number | null; zona: Zona | null; dominio: string | null;
  juntar?: SitioJuntar[] }
// Una parada de ese día que puede ser el mismo lugar (la misma empresa o el mismo nombre, en otra dirección): «Juntar».
export interface SitioJuntar { clave: string; nombre: string; direccion: string | null }
interface DiaAgenda { fecha: string; feriado: string | null; armado: boolean; paradas: ParadaAgenda[] }
const TIPOS: Array<[string, string, string]> = [['entrega', 'entrega', 'entregas'], ['retiro', 'retiro', 'retiros'], ['egreso', 'egreso', 'egresos'], ['encargo', 'encargo', 'encargos']];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const movimientosTxt = (t: Record<string, number>) => TIPOS.filter(([k]) => t[k]).map(([k, uno, varios]) => (t[k] > 1 ? `${t[k]} ${varios}` : uno)).join(' · ');
const ORDEN_ZONA = (z: Zona | null) => (z ? ZONAS.indexOf(z) : ZONAS.length);

function Agenda({ version, puede, onNuevo, onAbrir, onCambio }: { version: number; puede: boolean; onNuevo: (d: DestinoOpcion | null, fecha: string) => void; onAbrir: (id: number) => void; onCambio: () => void }) {
  const toast = useToast();
  const [datos, setDatos] = useState<{ hoy: string; dias: DiaAgenda[] } | null>(null);
  const [juntando, setJuntando] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [buscar, setBuscar] = useState('');
  const [zona, setZona] = useState<Zona | 'otros' | null>(null);
  const [intento, recargar] = useState(0);
  useEffect(() => { http<{ hoy: string; dias: DiaAgenda[] }>('GET', `/recorridos/agenda${qs({ dias: 8 })}`).then((d) => { setDatos(d); setError(''); }, (e) => setError((e as Error).message)); }, [version, intento]);
  if (error) return <AvisoError mensaje={error} reintentar={() => recargar((n) => n + 1)} />;
  if (!datos) return <Cargando texto="Cargando los próximos días…" />;
  // «¿Es el mismo lugar?»: sus encargos van a la parada elegida, o quedan aparte y no se vuelve a preguntar.
  async function juntar(fecha: string, p: ParadaAgenda, con: SitioJuntar | null) {
    setJuntando(`${fecha}|${p.clave}`);
    try {
      await juntarEncargos(p.encargos, con ? con.clave : APARTE);
      toast(con ? `${lindo(p.nombre)} va junto con ${lindo(con.nombre)}.` : `${lindo(p.nombre)} queda como otra parada.`, false,
        { label: 'Deshacer', onClick: () => { void juntarEncargos(p.encargos, null).then(onCambio, (e) => toast((e as Error).message, true)); } });
    } catch (e) { toast((e as Error).message, true); }
    setJuntando(null);
    onCambio();
  }
  const q = buscar.trim().toLowerCase();
  const filtra = (p: ParadaAgenda) => (!q || [p.nombre, p.localidad, p.direccion, p.zona && nombreZona(p.zona), ...p.detalle].some((x) => (x ?? '').toLowerCase().includes(q)))
    && (!zona || (zona === 'otros' ? !p.zona : p.zona === zona));
  const hayZona = (z: Zona | 'otros') => datos.dias.some((d) => d.paradas.some((p) => (z === 'otros' ? !p.zona : p.zona === z)));
  return (
    <>
      <div className="toolbar rc-toolbar">
        <div className="rc-zonas" role="group" aria-label="Zona">
          <button type="button" aria-pressed={!zona} className={!zona ? 'on' : ''} onClick={() => setZona(null)}>Todas</button>
          {[...ZONAS, 'otros' as const].filter(hayZona).map((z) => (
            <button key={z} type="button" data-z={z === 'otros' ? undefined : z} aria-pressed={zona === z} className={zona === z ? 'on' : ''} onClick={() => setZona(zona === z ? null : z)}>
              {z !== 'otros' && <i />}{z === 'otros' ? 'Sin zona' : nombreZona(z)}</button>
          ))}
        </div>
        <div className="search a-la-derecha" style={{ minWidth: 220, flex: '0 1 320px' }}><Icon name="search" />
          <input className="input" placeholder="Buscar un lugar, una localidad o una zona" value={buscar} onChange={(e) => setBuscar(e.target.value)} aria-label="Buscar en los próximos días" />
        </div>
      </div>
      <div className="rc-dias">
        {datos.dias.map((d) => {
          const ps = d.paradas.filter(filtra);
          const rel = cuando(d.fecha, datos.hoy);
          const fd = D(d.fecha);
          const grupos = [...new Set(ps.map((p) => p.zona))].sort((a, b) => ORDEN_ZONA(a) - ORDEN_ZONA(b)).map((z) => [z, ps.filter((p) => p.zona === z)] as const);
          const total = ps.length || 1;
          // Con un solo chofer ese día, va en la cabecera; con varios, cada parada dice con quién va.
          const choferes = [...new Set(d.paradas.map((p) => p.chofer).filter(Boolean))] as string[];
          return (
            <section key={d.fecha} className={`rc-dia${d.fecha === datos.hoy ? ' hoy' : ''}${d.feriado ? ' feriado' : ''}`}>
              <header className="rc-dia-cab">
                <div className="rc-fecha">
                  <span className="rc-fecha-num num">{fd.getDate()}</span>
                  <span className="rc-fecha-txt"><b>{DIAS[fd.getDay()]}</b><span>{MESES[fd.getMonth()]}</span></span>
                  {['Hoy', 'Mañana'].includes(rel) && <span className="rc-rel">{rel}</span>}
                </div>
                {ps.length > 0 && (
                  <div className="rc-mezcla" aria-hidden="true">
                    {grupos.map(([z, xs]) => <span key={z ?? 'otros'} data-z={z ?? undefined} style={{ flexGrow: xs.length / total }} title={`${z ? nombreZona(z) : 'Sin zona'}: ${xs.length}`} />)}
                  </div>
                )}
                <span className="rc-dia-meta">{d.feriado ? `Feriado · ${d.feriado}` : ps.length ? `${ps.length} lugar${ps.length === 1 ? '' : 'es'}` : 'Nada todavía'}{d.armado ? ` · ${choferes.length === 1 ? `va ${choferes[0].split(' ')[0]}` : 'recorrido armado'}` : ''}</span>
              </header>
              {grupos.map(([z, xs]) => (
                <div key={z ?? 'otros'} className="rc-grupo" data-z={z ?? undefined}>
                  {grupos.length > 1 || z ? <div className="rc-grupo-cab"><span>{z ? nombreZona(z) : 'Sin zona'}</span><span className="num">{xs.length}</span></div> : null}
                  <ul>
                    {[...xs].sort((a, b) => Number(b.encargos.length > 0) - Number(a.encargos.length > 0)).map((p) => {
                      const sumar = puede && !p.anonima && d.fecha >= datos.hoy;
                      const loc = p.localidad ? lindo(p.localidad) : '';
                      return (
                        <li key={p.clave} className={`rc-p${p.encargos.length ? ' mio' : ''}`}>
                          <LogoLugar nombre={p.nombre} dominio={p.dominio} />
                          <div className="rc-p-txt">
                            <b>{p.anonima ? p.nombre : lindo(p.nombre)}</b>
                            <span>{[loc && loc.toLowerCase() !== (p.zona ?? '').toLowerCase() ? loc : '', movimientosTxt(p.encargos.length ? { ...p.tipos, encargo: 0 } : p.tipos)].filter(Boolean).join(' · ')}</span>
                          </div>
                          <div className="rc-p-lado">
                            {p.chofer && choferes.length > 1 && <span className="rc-p-chofer" title={`Va ${p.chofer}`}>{initials(p.chofer)}</span>}
                            {sumar && <button type="button" className="rc-p-mas" title="Sumar un encargo acá" aria-label={`Sumar un encargo a ${lindo(p.nombre)}`} onClick={() => onNuevo({
                              tipo: p.lugar_id ? 'lugar' : p.company_id ? 'empresa' : 'suelto', key: p.clave, nombre: p.nombre, direccion: p.direccion, detalle: null, lugar_id: p.lugar_id,
                              company_id: p.company_id, dominio: p.dominio, zona: p.zona }, d.fecha)}><Icon name="plus" size={14} /></button>}
                          </div>
                          {p.encargos.map((e) => (
                            <button key={e.id} type="button" className={`rc-talon ${ESTADO[e.estado].clase}`} onClick={() => onAbrir(e.id)}>
                              <span className="rc-talon-cab"><i />{e.estado === 'pendiente' ? 'Encargo' : ESTADO[e.estado].nombre}<QuienPidio id={e.user_id} name={e.quien} corto /></span>
                              <span className="rc-talon-que">{resumen(e)}</span>
                            </button>
                          ))}
                          {p.juntar?.length ? (
                            <div className="rc-juntar" role="group" aria-label={`¿${lindo(p.nombre)} es el mismo lugar que otra parada?`}>
                              <span><b>¿Es el mismo lugar?</b> Ese día también van a{p.juntar.length > 1 ? ':' : ''}</span>
                              {p.juntar.map((j) => (
                                <div key={j.clave} className="rc-juntar-op">
                                  <span><b>{lindo(j.nombre)}</b>{j.direccion ? ` · ${j.direccion}` : ''}</span>
                                  <button type="button" className="btn sm" disabled={juntando != null} onClick={() => juntar(d.fecha, p, j)}>Juntar</button>
                                </div>
                              ))}
                              <button type="button" className="cr-link" disabled={juntando != null} onClick={() => juntar(d.fecha, p, null)}>No, son lugares distintos</button>
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
              {!ps.length && <p className="rc-vacio">{q || zona ? 'Nada que coincida.' : d.feriado ? 'No hay recorrido.' : 'Todavía no hay nada para este día.'}</p>}
              {puede && d.fecha >= datos.hoy && !d.feriado && <button type="button" className="rc-agregar" onClick={() => onNuevo(null, d.fecha)}><Icon name="plus" size={13} />Encargo para {rel.toLowerCase()}</button>}
            </section>
          );
        })}
      </div>
    </>
  );
}
// Juntar paradas (pedido de Rodrigo del 20/11/2026): los encargos de una parada van con la de otro lugar ese día (la clave
// de esa parada), quedan aparte aunque el Hub los juntaría (APARTE), o lo vuelve a decidir el Hub (null). Lo hace Logística.
export const APARTE = 'aparte';
export async function juntarEncargos(encs: Array<Pick<Encargo, 'id'>>, con: string | null) {
  for (const e of encs) await http('PATCH', `/recorridos/encargos/${e.id}`, { junto_a: con });
}

export const resumen = (e: Pick<Encargo, 'llevar' | 'retirar' | 'notas'>) => [
  e.llevar.length ? `Lleva ${e.llevar.map(itemTexto).join(', ')}` : '', e.retirar.length ? `Retira ${e.retirar.map(itemTexto).join(', ')}` : '',
].filter(Boolean).join(' · ') || e.notas || '';

// ---------- La lista de encargos ----------

export function ListaEncargos({ version, onAbrir }: { version: number; onAbrir: (id: number) => void }) {
  const { meta } = useMeta();
  const toast = useToast();
  const organiza = meta.me.role === 'admin' || (meta.me.role !== 'viewer' && (tienePerfil(meta.me, 'logistica') || tienePerfil(meta.me, 'produccion')));
  const [todos, setTodos] = useState(false);
  const [estado, setEstado] = useState('');
  const [historial, setHistorial] = useState(false);
  const [datos, setDatos] = useState<Encargo[] | null>(null);
  const [error, setError] = useState('');
  const [intento, recargar] = useState(0);
  useEffect(() => {
    // Con los filtros cambiando rápido, solo vale la respuesta del último.
    let vigente = true;
    const hoy = hoyIso();
    http<{ encargos: Encargo[] }>('GET', `/recorridos/encargos${qs({ todos: todos ? '1' : undefined, estado: estado || undefined, desde: historial ? sumar(hoy, -182) : sumar(hoy, -14), hasta: sumar(hoy, 90) })}`)
      .then((r) => { if (vigente) { setDatos(r.encargos); setError(''); } }, (e) => { if (vigente) setError((e as Error).message); });
    return () => { vigente = false; };
  }, [todos, estado, historial, version, intento]);
  const hoy = hoyIso();
  const grupos = useMemo(() => {
    const m = new Map<string, Encargo[]>();
    for (const e of [...(datos ?? [])].sort((a, b) => (a.fecha >= hoy) === (b.fecha >= hoy) ? (a.fecha >= hoy ? a.fecha.localeCompare(b.fecha) : b.fecha.localeCompare(a.fecha)) : a.fecha >= hoy ? -1 : 1)) {
      m.set(e.fecha, [...(m.get(e.fecha) ?? []), e]);
    }
    return [...m.entries()];
  }, [datos, hoy]);
  return (
    <>
      <div className="toolbar">
        {organiza && (
          <div className="row" role="group" aria-label="De quién">
            <button type="button" className={`chip${!todos ? ' on' : ''}`} aria-pressed={!todos} onClick={() => setTodos(false)}>Los míos</button>
            <button type="button" className={`chip${todos ? ' on' : ''}`} aria-pressed={todos} onClick={() => setTodos(true)}>De todos</button>
          </div>
        )}
        <div className="row" role="group" aria-label="Estado">
          {([['', 'Todos'], ['pendiente', 'Pendientes'], ['no_se_pudo', 'No se pudo'], ['hecho', 'Hechos'], ['cancelado', 'Cancelados']] as const).map(([k, t]) => (
            <button key={k} type="button" className={`chip${estado === k ? ' on' : ''}`} aria-pressed={estado === k} onClick={() => setEstado(k)}>{t}</button>
          ))}
        </div>
        <span className="grow" />
        <label className="small row" style={{ gap: 6 }}><input type="checkbox" checked={historial} onChange={(e) => setHistorial(e.target.checked)} />Últimos 6 meses</label>
      </div>
      {error && <AvisoError mensaje={error} reintentar={() => recargar((n) => n + 1)} />}
      {!datos && !error && <Cargando />}
      {datos && !datos.length && <div className="empty plain">{todos ? 'No hay encargos con ese filtro.' : 'Todavía no cargaste encargos. Con «Nuevo encargo» le pedís algo al recorrido de un día.'}</div>}
      <div className="rc-lista">
        {grupos.map(([fecha, es]) => (
          <section key={fecha}>
            <h3 className={fecha < hoy ? 'pasado' : ''}>{cuando(fecha, hoy)}{['Hoy', 'Mañana'].includes(cuando(fecha, hoy)) ? <span className="muted"> · {corto(fecha)}</span> : null}</h3>
            {es.map((e) => (
              <article key={e.id} className={`rc-enc${e.estado === 'cancelado' ? ' off' : ''}`} onClick={(ev) => { if (!(ev.target as HTMLElement).closest('button, a')) onAbrir(e.id); }}>
                <div className="rc-enc-cab">
                  <b>{lindo(e.destino)}</b>
                  {e.urgente && <span className="cr-tag late">Urgente</span>}
                  <span className={`rc-estado ${ESTADO[e.estado].clase}`}>{ESTADO[e.estado].nombre}</span>
                  {e.origen === 'planilla' && <span className="cr-tag" title="Traído de la planilla vieja">Planilla</span>}
                </div>
                <div className="rc-enc-que">{resumen(e)}</div>
                <MiniaturasEncargo adjuntos={e.adjuntos} max={4} />
                <div className="rc-enc-pie muted small">
                  {e.direccion && <span>{e.direccion}</span>}
                  {e.quien && <span className="rc-enc-pidio">Pidió <QuienPidio id={e.user_id} name={e.quien} /></span>}
                  {e.registro && <Link className="rc-enc-registro" to={recordUrl(e.registro.tipo, e.registro.id)} title={`Abrir ${e.registro.tipo === 'deal' ? 'el negocio' : 'el pedido'}`}><Icon name={e.registro.tipo} size={12} />{e.registro.nombre}</Link>}
                  {e.motivo && <span className="rc-motivo">{e.motivo}</span>}
                  {e.hecho_chofer && e.estado === 'hecho' && <span>Lo hizo {e.hecho_chofer}</span>}
                  <span className="grow" />
                  {e.origen === 'hub' && e.llevar.length + e.retirar.length > 0 && <button type="button" className="cr-link" onClick={() => abrirRemito(e.id, toast)}><Icon name="printer" size={12} />{e.remito ? `Remito ${e.remito}` : 'Remito de traslado'}</button>}
                </div>
              </article>
            ))}
          </section>
        ))}
      </div>
    </>
  );
}

// Para los administradores: el número del remito de traslado y traer el historial de la planilla.
// Suelto (en la pestaña Destinos se abre en una ventana, con «abierto»: sin el desplegable).
function AdminRecorridos({ abierto = false }: { abierto?: boolean }) {
  const toast = useToast();
  const { meta } = useMeta();
  const [cfg, setCfg] = useState<{ remito_pv: string; remito_ultimo: number } | null>(null);
  const [ultimo, setUltimo] = useState('');
  const [meses, setMeses] = useState('6');
  const [res, setRes] = useState<{ pestañas: string[]; filas: number; en_el_hub: number; quienes: Array<{ nombre: string; filas: number; user_id: number | null }> } | null>(null);
  const [alias, setAlias] = useState<Record<string, string>>({});
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => { http<{ remito_pv: string; remito_ultimo: number }>('GET', '/recorridos/config').then((c) => { setCfg(c); setUltimo(String(c.remito_ultimo)); }, () => undefined); }, []);
  const traer = async () => {
    setOcupado(true);
    try {
      const r = await http<NonNullable<typeof res>>('POST', '/recorridos/historial', { meses: Number(meses), alias: Object.fromEntries(Object.entries(alias).filter(([, v]) => v !== '')) });
      setRes(r); toast(`Historial: ${r.filas} filas leídas de ${r.pestañas.length} pestañas.`);
    } catch (e) { toast((e as Error).message, true); }
    setOcupado(false);
  };
  if (!cfg) return null;
  return (
    <details className={`rc-admin${abierto ? ' rc-admin-suelto' : ''}`} open={abierto || undefined}>
      {!abierto && <summary>Configuración (administradores)</summary>}
      <div className="rc-form">
        <div className="row" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <label className="field">Último número de remito de traslado usado<input className="input" inputMode="numeric" value={ultimo} onChange={(e) => setUltimo(e.target.value.replace(/\D/g, ''))} style={{ width: 160 }} /></label>
          <button type="button" className="btn sm" onClick={() => http('PUT', '/recorridos/config', { remito_ultimo: Number(ultimo) }).then((c) => { setCfg(c); toast('Guardado: el próximo remito sigue de ahí.'); }, (e) => toast((e as Error).message, true))}>Guardar</button>
          <span className="muted small">El próximo es el {cfg.remito_pv}-{String(Number(ultimo || 0) + 1).padStart(9, '0')}. Si la planilla se sigue usando un tiempo, ponele el último de la planilla para que no se repitan.</span>
        </div>
        <div>
          <b>Historial de la planilla Recorridos</b>
          <p className="muted small">Trae los viajes de los últimos meses (solo los días que ya pasaron) para que las sugerencias funcionen desde el primer día: a dónde manda cada uno y qué días se va a cada lugar. Se lee con tu usuario de Google, así que tenés que poder abrir la planilla. No aparece en el cronograma y se puede repetir sin duplicar.</p>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <label className="small row" style={{ gap: 6 }}>Meses<input className="input sm" style={{ width: 64 }} inputMode="numeric" value={meses} onChange={(e) => setMeses(e.target.value.replace(/\D/g, ''))} /></label>
            <button type="button" className="btn sm" disabled={ocupado} onClick={traer}>{ocupado ? 'Leyendo la planilla…' : res ? 'Volver a traer' : 'Traer el historial'}</button>
          </div>
          {res && (
            <div className="rc-quienes">
              <p className="small">{res.filas} filas de {res.pestañas.join(', ')}. En el Hub hay {res.en_el_hub} viajes de la planilla. Quién pidió cada uno (si un nombre no se reconoció, elegí el usuario y volvé a traer):</p>
              <ul>
                {res.quienes.map((x) => (
                  <li key={x.nombre}><span>{x.nombre} <span className="muted">({x.filas})</span></span>
                    <Select className="input sm" aria-label={`Usuario de ${x.nombre}`} value={alias[x.nombre] ?? (x.user_id ? String(x.user_id) : '')} onChange={(e) => setAlias({ ...alias, [x.nombre]: e.target.value })}>
                      <option value="">Sin usuario</option>
                      {meta.users.filter((u) => u.active && !u.deleted_at).map((u) => <option key={u.id} value={String(u.id)}>{u.name}</option>)}
                    </Select></li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </details>
  );
}

// ---------- Cargar o ver un encargo ----------

interface DiaDestino { fecha: string; feriado: string | null; viajes: string[]; propios: number; habitual: boolean; cuantos: number; cerca: Cerca | null }
interface InfoDestino { destino: DestinoOpcion; lugar: { nombre: string; horario: string | null; telefono: string | null; contacto: string | null; observaciones: string | null; coordinacion: string | null; localidad: string | null } | null;
  dias: DiaDestino[]; habitual: Habitual | null; ultimos: Encargo[] }
export interface Sugerencias { frecuentes: DestinoOpcion[]; de_pedidos: DestinoOpcion[]; generales?: DestinoOpcion[]; bases: Base[]; organiza: boolean }
// En la pantalla la cantidad es el texto que se escribe («2,5»); el servidor la pasa a número.
export type ItemForm = Omit<ItemEnc, 'cant'> & { cant: number | string | null };
export const vacio = (): ItemForm => ({ cant: null, que: '', pdv: null });
const conAlgo = (i: ItemForm) => !!(i.que.trim() || i.pdv || i.codigo?.trim());
// Qué hay que hacer ahí: primero se elige llevar, retirar o las dos, y después se cargan los renglones de eso (pedido de
// Rodrigo del 30/11/2026).
export type TipoEnc = 'llevar' | 'retirar' | 'ambos';
export const tipoDe = (llevar: ItemForm[], retirar: ItemForm[]): TipoEnc | null => {
  const l = llevar.some(conAlgo), r = retirar.some(conAlgo);
  return l && r ? 'ambos' : l ? 'llevar' : r ? 'retirar' : null;
};
export const llevaAlgo = (t: TipoEnc | null) => t === 'llevar' || t === 'ambos';
export const retiraAlgo = (t: TipoEnc | null) => t === 'retirar' || t === 'ambos';
// Los renglones que van al servidor: los de lo elegido, con algo escrito.
export const renglones = (items: ItemForm[], va: boolean) => (va ? items.filter(conAlgo) : []);

// Lo que trae un encargo nuevo ya armado: el destino y el día (desde «Próximos días») o, desde una muestra, también el
// renglón, el negocio, las notas y de qué viaje de la muestra se trata (muestras.ts, «Viajes»).
export interface EncargoInicial {
  destino?: DestinoOpcion | null; fecha?: string; llevar?: ItemForm[]; retirar?: ItemForm[]; record_id?: number | null; notas?: string; registro?: RegistroEnc | null;
  muestra?: { id: number; viaje: string; viaje_nombre: string; queda_nombre: string };
}
export function EncargoModal({ id, inicial, onClose, onListo }: { id?: number; inicial?: EncargoInicial; onClose: () => void; onListo: () => void }) {
  const toast = useToast();
  const { meta } = useMeta();
  const [enc, setEnc] = useState<Encargo | null>(null);
  const [sug, setSug] = useState<Sugerencias | null>(null);
  const [destino, setDestino] = useState<DestinoOpcion | null>(inicial?.destino ?? null);
  const [fecha, setFecha] = useState(inicial?.fecha ?? proximoHabil());
  const [llevar, setLlevar] = useState<ItemForm[]>(inicial?.llevar?.length ? inicial.llevar : [vacio()]);
  const [retirar, setRetirar] = useState<ItemForm[]>(inicial?.retirar?.length ? inicial.retirar : [vacio()]);
  const [tipo, setTipo] = useState<TipoEnc | null>(() => tipoDe(inicial?.llevar ?? [], inicial?.retirar ?? []));
  const [extra, setExtra] = useState({ desde: '', hacia: '', horario: '', contacto: '', notas: inicial?.notas ?? '', urgente: false, record_id: inicial?.record_id ?? null as number | null, motivo: '' });
  // «Lo pide»: el back office carga el encargo a nombre de una persona que atiende (Logística, de cualquiera).
  const [aNombre, setANombre] = useState('');
  // El pedido o negocio al que va atado (con su nombre, para mostrarlo). Desde la ficha viene ya elegido.
  const [registro, setRegistro] = useState<RegistroEnc | null>(inicial?.registro ?? null);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState('');
  const fechaElegida = useRef(!!inicial?.fecha);
  // Fotos y archivos: los guardados (encargo que ya existe, se suben en el momento) y los que esperan a que se cargue el nuevo.
  const [adjuntos, setAdjuntos] = useState<AdjuntoEnc[]>([]);
  const [pendientes, setPendientes] = useState<File[]>([]);
  const [subiendo, setSubiendo] = useState(false);

  useEffect(() => { http<Sugerencias>('GET', '/recorridos/sugerencias').then(setSug, () => setSug({ frecuentes: [], de_pedidos: [], bases: [], organiza: false })); }, []);
  useEffect(() => {
    if (!id) return;
    http<Encargo>('GET', `/recorridos/encargos/${id}`).then((e) => {
      setEnc(e); fechaElegida.current = true; setFecha(e.fecha); setAdjuntos(e.adjuntos ?? []);
      setDestino({ tipo: e.lugar_id ? 'lugar' : e.company_id ? 'empresa' : 'suelto', key: e.lugar_id ? `l:${e.lugar_id}` : e.company_id ? `c:${e.company_id}` : 'd', nombre: e.destino, direccion: e.direccion,
        detalle: null, lugar_id: e.lugar_id, company_id: e.company_id });
      setLlevar(e.llevar.length ? e.llevar : [vacio()]); setRetirar(e.retirar.length ? e.retirar : [vacio()]); setTipo(tipoDe(e.llevar, e.retirar));
      setExtra({ desde: e.desde ?? '', hacia: e.hacia ?? '', horario: e.horario ?? '', contacto: e.contacto ?? '', notas: e.notas ?? '', urgente: e.urgente, record_id: e.record_id, motivo: '' });
      setRegistro(e.registro ?? null);
    }, (err) => setError((err as Error).message));
  }, [id]);

  const organiza = !!sug?.organiza;
  const atendidas = atiende(meta.me);
  const esSuyo = !enc || enc.user_id === meta.me.id || (enc.user_id != null && atendidas.includes(enc.user_id));
  const pidenPor = organiza ? meta.users.filter((u) => u.active && !u.deleted_at && u.id !== meta.me.id)
    : meta.users.filter((u) => atendidas.includes(u.id) && u.active && !u.deleted_at);
  const editable = meta.me.role !== 'viewer' && (!enc || (enc.origen === 'hub' && (organiza || (esSuyo && ['pendiente', 'no_se_pudo'].includes(enc.estado)))));
  const elegirDestino = (d: DestinoOpcion | null) => {
    setDestino(d);
    if (d?.record_id && !extra.record_id) { setExtra((x) => ({ ...x, record_id: d.record_id ?? null })); setRegistro(null); }
    if (d?.contacto && !extra.contacto && /[a-z]/i.test(d.contacto)) setExtra((x) => ({ ...x, contacto: d.contacto ?? '' }));
  };

  async function agregarArchivos(fs: File[]) {
    const { ok, aviso } = filtrarArchivos(fs, adjuntos.length + pendientes.length);
    if (aviso) toast(aviso, true);
    if (!ok.length) return;
    if (!enc) { setPendientes((p) => [...p, ...ok]); return; }
    setSubiendo(true);
    const r = await subirAdjuntos(enc.id, ok);
    if (r.adjuntos) setAdjuntos(r.adjuntos);
    if (r.errores.length) toast(r.errores.join(' '), true); else toast(ok.length > 1 ? 'Archivos agregados.' : 'Archivo agregado.');
    setSubiendo(false);
  }
  async function sacarAdjunto(a: AdjuntoEnc) {
    if (!window.confirm(`¿Sacar «${a.nombre}» del encargo?`)) return;
    try { setAdjuntos((await http<{ adjuntos: AdjuntoEnc[] }>('DELETE', `/recorridos/encargos/adjuntos/${a.id}`)).adjuntos); toast('Archivo sacado.'); }
    catch (e) { toast((e as Error).message, true); }
  }

  async function guardar() {
    if (!destino) { setError('Elegí a dónde va.'); return; }
    setOcupado(true); setError('');
    const body = {
      fecha, llevar: renglones(llevar, llevaAlgo(tipo)), retirar: renglones(retirar, retiraAlgo(tipo)), ...extra,
      desde: extra.desde || null, hacia: extra.hacia || null, motivo: undefined, ...(!enc && aNombre ? { en_nombre_de: Number(aNombre) } : {}),
      ...(!enc && inicial?.muestra ? { muestra_id: inicial.muestra.id, muestra_viaje: inicial.muestra.viaje } : {}),
      destino: { lugar_id: destino.lugar_id, company_id: destino.company_id, nombre: destino.nombre, direccion: destino.direccion, guardar: destino.tipo === 'suelto' && !!(destino as DestinoOpcion & { guardar?: boolean }).guardar },
    };
    try {
      const r = await http<Encargo>(enc ? 'PATCH' : 'POST', enc ? `/recorridos/encargos/${enc.id}` : '/recorridos/encargos', enc && enc.destino === destino.nombre && enc.direccion === destino.direccion ? { ...body, destino: undefined } : body);
      const de = !enc && aNombre ? meta.users.find((u) => u.id === Number(aNombre))?.name.split(' ')[0] : null;
      // Los archivos de un encargo nuevo, ya cargado: si alguno no sube, el encargo queda igual y se avisa cuál.
      let fallaron = '';
      if (!enc && pendientes.length) { setSubiendo(true); fallaron = (await subirAdjuntos(r.id, pendientes)).errores.join(' '); setSubiendo(false); }
      toast(enc ? 'Encargo guardado.' : `Listo: ${lindo(r.destino)}, ${cuando(r.fecha).toLowerCase()}${de ? `, a nombre de ${de}` : ''}. Logística lo ve en el cronograma.`);
      if (fallaron) toast(`El encargo quedó cargado, pero no subió: ${fallaron} Abrilo y volvé a agregarlo.`, true);
      onListo();
    } catch (e) { setError((e as Error).message); setOcupado(false); }
  }
  async function cambiarEstado(estado: EstadoEnc) {
    if (!enc) return;
    setOcupado(true);
    try { await http('PATCH', `/recorridos/encargos/${enc.id}`, { estado, motivo: extra.motivo || undefined }); toast(estado === 'cancelado' ? 'Encargo cancelado.' : estado === 'hecho' ? 'Marcado como hecho.' : 'Volvió a pendiente.'); onListo(); }
    catch (e) { toast((e as Error).message, true); setOcupado(false); }
  }

  const titulo = enc ? `Encargo a ${lindo(enc.destino)}` : 'Nuevo encargo';
  const pdvsDestino = pdvsDe(destino);
  const cerrar = useCierreAlta({ destino, fecha, llevar, retirar, tipo, extra, aNombre, pendientes: pendientes.length }, ocupado, onClose, !id || !!enc);
  const soltar = useSoltarArchivos(editable && destino ? (fs) => void agregarArchivos(fs) : null);
  if (id && !enc) return <Modal title="Encargo" onClose={onClose}>{error ? <div className="aviso warn small">{error}</div> : <Cargando />}</Modal>;
  return (
    <Modal wide title={titulo} onClose={cerrar} footer={<>
      {enc && editable && enc.estado !== 'cancelado' && <button type="button" className="btn ghost danger" disabled={ocupado} onClick={() => cambiarEstado('cancelado')}>Cancelar encargo</button>}
      {enc && organiza && enc.origen === 'hub' && enc.estado !== 'hecho' && <button type="button" className="btn ghost" disabled={ocupado} onClick={() => cambiarEstado('hecho')}><Icon name="check" size={14} />Marcar hecho</button>}
      {enc && enc.estado !== 'pendiente' && enc.origen === 'hub' && (organiza || (esSuyo && enc.estado === 'cancelado')) && <button type="button" className="btn ghost" disabled={ocupado} onClick={() => cambiarEstado('pendiente')}>Volver a pendiente</button>}
      {enc && enc.origen === 'hub' && enc.llevar.length + enc.retirar.length > 0 && <button type="button" className="btn ghost" onClick={() => abrirRemito(enc.id, toast)}><Icon name="printer" size={14} />{enc.remito ? `Remito ${enc.remito}` : 'Remito de traslado'}</button>}
      <span className="grow" />
      <button type="button" className="btn" onClick={cerrar}>{editable ? 'Cancelar' : 'Cerrar'}</button>
      {editable && <button type="button" className="btn primary" disabled={ocupado || subiendo || !destino} aria-busy={ocupado || undefined} onClick={guardar}>{ocupado && subiendo ? 'Subiendo archivos…' : enc ? 'Guardar' : 'Cargar encargo'}</button>}
    </>}>
      <div className={`rc-modal${soltar.encima ? ' soltando' : ''}`} {...soltar.props}>
        {soltar.encima && <div className="enc-adj-soltar" aria-hidden="true"><span><Icon name="upload" size={22} />Soltá acá para sumarlo al encargo</span></div>}
        {!enc && inicial?.muestra && <div className="aviso small">Viaje de la muestra: <b>{inicial.muestra.viaje_nombre}</b>. Cuando el chofer o Logística lo marquen hecho, la muestra pasa sola a «{inicial.muestra.queda_nombre}».</div>}
        {enc && (
          <div className="rc-estado-linea">
            <span className={`rc-estado ${ESTADO[enc.estado].clase}`}>{ESTADO[enc.estado].nombre}</span>
            <span className="muted small">Lo pidió {enc.quien ? <QuienPidio id={enc.user_id} name={enc.quien} /> : 'alguien'} {fmtRelative(enc.created_at)}{enc.hecho_chofer ? ` · lo marcó ${enc.hecho_chofer}` : ''}{enc.motivo ? ` · ${enc.motivo}` : ''}{enc.chofer ? ` · va con ${enc.chofer}` : ''}</span>
            {enc.origen === 'planilla' && <span className="cr-tag">De la planilla vieja</span>}
          </div>
        )}
        {!enc && pidenPor.length > 0 && (
          <label className="field rc-lo-pide">Lo pide
            <Select className="input" value={aNombre} onChange={(e) => setANombre(e.target.value)} aria-label="Lo pide">
              <option value="">Yo ({meta.me.name.split(' ')[0]})</option>
              {pidenPor.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </Select>
            <span className="small muted">{organiza ? 'A nombre de quien lo necesita: le llega el aviso y lo ve en sus encargos.' : 'Como back office, podés pedirlo a nombre de las personas que atendés: le llega el aviso y lo ve en sus encargos.'}</span>
          </label>
        )}
        <section className="rc-paso">
          <h3><span>1</span>¿A dónde?</h3>
          {destino ? <DestinoElegido d={destino} editable={editable && !(enc && enc.origen !== 'hub')} onCambiar={() => setDestino(null)} />
            : <ElegirDestino sug={sug} onElegir={elegirDestino} />}
        </section>
        {destino && (
          <section className="rc-paso">
            <h3><span>2</span>¿Qué día?</h3>
            <ElegirDia destino={destino} fecha={fecha} editable={editable} onFecha={(f) => { fechaElegida.current = true; setFecha(f); }} />
          </section>
        )}
        {destino && (
          <section className="rc-paso">
            <h3><span>3</span>¿Qué hay que hacer?</h3>
            <ElegirTipo tipo={tipo} editable={editable} onTipo={setTipo} />
            {llevaAlgo(tipo) && <Items titulo="Llevar" ayuda="Lo que el chofer deja ahí" items={llevar} onChange={setLlevar} editable={editable} pdvs={pdvsDestino} />}
            {llevaAlgo(tipo) && llevar.some((i) => i.que.trim()) && sug?.bases.length ? (
              <div className="rc-base"><span className="small muted">Lo que hay que llevar está en</span>
                {sug.bases.map((b) => <button key={b.id} type="button" disabled={!editable} className={`chip${(extra.desde || sug.bases[0].id) === b.id ? ' on' : ''}`} onClick={() => setExtra({ ...extra, desde: b.id })}>{b.nombre}</button>)}</div>
            ) : null}
            {retiraAlgo(tipo) && <Items titulo="Retirar" ayuda="Lo que el chofer trae" items={retirar} onChange={setRetirar} editable={editable} pdvs={pdvsDestino} conCodigo />}
            {retiraAlgo(tipo) && retirar.some((i) => i.que.trim()) && sug?.bases.length ? (
              <div className="rc-base"><span className="small muted">Lo que se retira va a</span>
                {sug.bases.map((b) => <button key={b.id} type="button" disabled={!editable} className={`chip${(extra.hacia || sug.bases[0].id) === b.id ? ' on' : ''}`} onClick={() => setExtra({ ...extra, hacia: b.id })}>{b.nombre}</button>)}</div>
            ) : null}
            <div className="rc-2">
              <label className="field">Horario<input className="input" disabled={!editable} value={extra.horario} onChange={(e) => setExtra({ ...extra, horario: e.target.value })} placeholder="10 a 16, después del mediodía…" maxLength={120} /></label>
              <label className="field">Preguntar por<input className="input" disabled={!editable} value={extra.contacto} onChange={(e) => setExtra({ ...extra, contacto: e.target.value })} placeholder="Nombre y teléfono" maxLength={200} /></label>
            </div>
            <ElegirRegistro id={extra.record_id} registro={registro} editable={editable}
              onElegir={(r) => { setRegistro(r); setExtra((x) => ({ ...x, record_id: r?.id ?? null })); }} />
            <label className="field">Notas para Logística y el chofer<textarea className="input" disabled={!editable} rows={2} value={extra.notas} onChange={(e) => setExtra({ ...extra, notas: e.target.value })} placeholder="Para Delfina Pepe, dejar en recepción…" maxLength={1000} /></label>
            <AdjuntosEncargo adjuntos={adjuntos} pendientes={pendientes} editable={editable} subiendo={subiendo} onAgregar={(fs) => void agregarArchivos(fs)}
              onSacar={(a) => void sacarAdjunto(a)} onSacarPendiente={(i) => setPendientes((p) => p.filter((_, k) => k !== i))} />
            <label className="small row rc-urgente"><input type="checkbox" disabled={!editable} checked={extra.urgente} onChange={(e) => setExtra({ ...extra, urgente: e.target.checked })} />Tiene que ir sí o sí ese día</label>
            {enc && editable && enc.estado === 'pendiente' && <label className="field">Si lo cancelás, ¿por qué? (opcional)<input className="input" value={extra.motivo} onChange={(e) => setExtra({ ...extra, motivo: e.target.value })} placeholder="Ya no hace falta, lo llevo yo…" maxLength={300} /></label>}
          </section>
        )}
        {error && <div className="aviso warn small">{error}</div>}
      </div>
    </Modal>
  );
}

export function DestinoElegido({ d, editable, onCambiar }: { d: DestinoOpcion; editable: boolean; onCambiar: () => void }) {
  return (
    <div className="rc-elegido">
      <LogoLugar nombre={d.nombre} dominio={d.dominio} grande />
      <div><b>{lindo(d.nombre)}</b><ZonaTxt zona={d.zona} /><span>{d.direccion ?? 'Sin dirección'}</span>{(d.horario || d.contacto) && <span className="muted small">{[d.horario, d.contacto].filter(Boolean).join(' · ')}</span>}</div>
      {editable && <button type="button" className="btn sm ghost" onClick={onCambiar}>Cambiar</button>}
    </div>
  );
}

// Elegir el destino: tus frecuentes y los de tus pedidos (con cuándo ya se va), o buscar en toda la base, o una dirección.
// autoFocus: en el celular no, así el teclado no tapa las sugerencias (que son el camino de un toque).
export function ElegirDestino({ sug, onElegir, autoFocus = true }: { sug: Sugerencias | null; onElegir: (d: DestinoOpcion) => void; autoFocus?: boolean }) {
  const [q, setQ] = useState('');
  const [res, setRes] = useState<DestinoOpcion[] | null>(null);
  const [otro, setOtro] = useState(false);
  const [suelto, setSuelto] = useState({ nombre: '', direccion: '', guardar: true });
  useEffect(() => {
    if (q.trim().length < 2) { setRes(null); return; }
    let vivo = true;
    const t = window.setTimeout(() => http<{ destinos: DestinoOpcion[] }>('GET', `/recorridos/destinos${qs({ q })}`).then((r) => { if (vivo) setRes(r.destinos); }, () => undefined), 220);
    return () => { vivo = false; window.clearTimeout(t); };
  }, [q]);
  return (
    <div className="rc-elegir">
      <div className="search"><Icon name="search" />
        <input className="input" autoFocus={autoFocus} type="search" enterKeyHint="search" placeholder="Buscá el lugar: proveedor, cliente, expreso, calle…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar destino" />
      </div>
      {res && (
        <ul className="rc-res">
          {res.map((d) => <li key={d.key}><button type="button" onClick={() => onElegir(d)}><LogoLugar nombre={d.nombre} dominio={d.dominio} />
            <span className="rc-res-txt"><b>{lindo(d.nombre)}</b><span>{d.direccion ?? 'Sin dirección'}</span></span>
            <span className="rc-res-lado"><ZonaTxt zona={d.zona} /><em>{d.tipo === 'empresa' ? d.detalle : d.tipo === 'expreso' ? 'Expreso' : d.tipo === 'base' ? 'De Formas' : d.detalle}</em></span></button></li>)}
          {!res.length && <li className="muted small">No está en la base. Cargalo como «Otro lugar».</li>}
        </ul>
      )}
      {!res && sug && (sug.frecuentes.length > 0 || sug.de_pedidos.length > 0 || !!sug.generales?.length) && (
        <>
          {sug.frecuentes.length > 0 && <Sugeridos titulo="A donde más mandás" items={sug.frecuentes} onElegir={onElegir} />}
          {sug.de_pedidos.length > 0 && <Sugeridos titulo="De tus pedidos y negocios" items={sug.de_pedidos} onElegir={onElegir} />}
          {!!sug.generales?.length && <Sugeridos titulo={sug.frecuentes.length || sug.de_pedidos.length ? 'Donde más va el recorrido' : 'Donde más va el recorrido (cuando cargues encargos, acá van a aparecer los tuyos)'} items={sug.generales} onElegir={onElegir} />}
        </>
      )}
      {!res && !sug && <div className="muted small"><Cargando chico texto="Buscando tus destinos de siempre…" /></div>}
      {otro ? (
        <div className="rc-otro" onKeyDown={alEsc(() => setOtro(false))}>
          <div className="rc-2">
            <label className="field">Nombre<input className="input" value={suelto.nombre} onChange={(e) => setSuelto({ ...suelto, nombre: e.target.value })} placeholder="Casa de…, Oficina de…" /></label>
            <label className="field">Dirección<input className="input" value={suelto.direccion} onChange={(e) => setSuelto({ ...suelto, direccion: e.target.value })} placeholder="Calle y altura, localidad" /></label>
          </div>
          <label className="small row"><input type="checkbox" checked={suelto.guardar} onChange={(e) => setSuelto({ ...suelto, guardar: e.target.checked })} />Guardarlo en Destinos (para la próxima)</label>
          <div className="acciones"><button type="button" className="btn sm" onClick={() => setOtro(false)}>Cancelar</button>
            <button type="button" className="btn sm primary" disabled={!suelto.direccion.trim()} onClick={() => onElegir({ tipo: 'suelto', key: 'd', nombre: suelto.nombre.trim() || suelto.direccion.trim(), direccion: suelto.direccion.trim(), detalle: null, lugar_id: null, company_id: null, ...{ guardar: suelto.guardar } } as DestinoOpcion)}>Usar esta dirección</button></div>
        </div>
      ) : <button type="button" className="cr-link" onClick={() => setOtro(true)}><Icon name="plus" size={12} />Otro lugar (una dirección que no está en la base)</button>}
    </div>
  );
}

// El porqué de cada sugerencia, corto: «Proveedor e impresor · PDV 31577, 31429 +2» en vez de la lista entera.
function porque(motivo: string | null | undefined): { rol: string; pdvs: string[] } | null {
  if (!motivo) return null;
  const roles: string[] = [], pdvs: string[] = [], otros: string[] = [];
  for (const parte of motivo.split(' · ')) {
    const m = parte.match(/^(Cliente|Proveedor|Impresor) de tu PDV (.+)$/);
    if (m) { if (!roles.includes(m[1])) roles.push(m[1]); if (!pdvs.includes(m[2])) pdvs.push(m[2]); }
    else otros.push(parte.replace(/(\d+) (vez|veces) en los últimos 6 meses/, (_, n) => `${n} ${n === '1' ? 'envío' : 'envíos'} tuyos en 6 meses`));
  }
  const rol = roles.map((r, i) => (i ? r.toLowerCase() : r)).join(' e ').replace(/ e ([^e]*) e /, ', $1 e ');
  return { rol: [rol, ...otros].filter(Boolean).join(' · '), pdvs };
}
const metros = (m: number) => (m < 1000 ? `${m} m` : `${(m / 1000).toFixed(1).replace('.', ',').replace(',0', '')} km`);
const cuandoCorto = (f: string, hoy: string) => { const c = cuando(f, hoy); return c.startsWith('El ') ? c.slice(3) : c.toLowerCase(); };
const sueleTxt = (h: Habitual) => (h.dias.length && h.dias.length < 5 ? `Suelen ir los ${h.dias.map((i) => ['domingos', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados'][i]).join(', ').replace(/, ([^,]*)$/, ' y $1')}` : h.texto);

function Sugeridos({ titulo, items, onElegir }: { titulo: string; items: DestinoOpcion[]; onElegir: (d: DestinoOpcion) => void }) {
  const hoy = hoyIso();
  return (
    <div className="rc-sug">
      <div className="rc-sug-titulo">{titulo}</div>
      <div className="rc-sug-grid">
        {items.map((d) => {
          const prox = d.proximos?.[0];
          const cerca = d.cerca?.find((c) => !prox || c.fecha < prox.fecha);
          const por = porque(d.motivo);
          const estado = prox ? 'va' : cerca ? 'cerca' : d.habitual ? 'suele' : 'nada';
          return (
            <button key={d.key} type="button" className={`rc-s ${estado}`} onClick={() => onElegir(d)} title={[d.direccion, d.habitual?.texto].filter(Boolean).join('\n') || undefined}>
              <span className="rc-s-cab">
                <LogoLugar nombre={d.nombre} dominio={d.dominio} />
                <span className="rc-s-nombre"><b>{lindo(d.nombre)}</b><ZonaTxt zona={d.zona} /></span>
              </span>
              {por && (por.rol || por.pdvs.length > 0) && (
                <span className="rc-s-por">{por.rol}{por.pdvs.length > 0 && <span className="rc-s-pdvs num">{por.pdvs.slice(0, 2).join(' · ')}{por.pdvs.length > 2 ? ` +${por.pdvs.length - 2}` : ''}</span>}</span>
              )}
              <span className="rc-s-pie">
                {prox && <span className="rc-s-va"><i />Van {cuandoCorto(prox.fecha, hoy)}</span>}
                {cerca && <span className="rc-s-cerca"><Radar />Pasan cerca {cuandoCorto(cerca.fecha, hoy)}<em>a {metros(cerca.metros)}, por {lindo(cerca.nombre)}</em></span>}
                {!prox && !cerca && (d.habitual ? <span className="rc-s-suele">{sueleTxt(d.habitual)}</span> : <span className="rc-s-nada">Parada nueva</span>)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
// «Pasan cerca»: dos anillos, como un radar.
const Radar = () => (
  <svg className="rc-radar" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="8" cy="8" r="2.2" fill="currentColor" /><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.4" strokeDasharray="2.4 2" /></svg>
);

// Los próximos días hábiles para ese destino: cuáles ya tienen viaje ahí y cuáles son los de siempre.
export function ElegirDia({ destino, fecha, editable, onFecha }: { destino: DestinoOpcion; fecha: string; editable: boolean; onFecha: (f: string) => void }) {
  const [info, setInfo] = useState<InfoDestino | null>(null);
  useEffect(() => {
    let vivo = true;
    setInfo(null);
    http<InfoDestino>('GET', `/recorridos/destino${qs({ lugar_id: destino.lugar_id ?? undefined, company_id: destino.company_id ?? undefined, nombre: destino.nombre, direccion: destino.direccion ?? undefined })}`)
      .then((r) => { if (vivo) setInfo(r); }, () => undefined);
    return () => { vivo = false; };
  }, [destino.lugar_id, destino.company_id, destino.nombre, destino.direccion]);
  const hoy = hoyIso();
  const dia = info?.dias.find((d) => d.fecha === fecha);
  const proximo = info?.dias.find((d) => d.viajes.length && d.fecha > hoy && d.propios < d.viajes.length);
  // El primer día que pasan cerca, si es antes del próximo viaje justo ahí (o no hay ninguno).
  const cercaDia = info?.dias.find((d) => d.cerca && d.fecha > hoy && (!proximo || d.fecha < proximo.fecha));
  return (
    <div className="rc-dia-elegir">
      {info && (
        <div className="rc-tira" role="group" aria-label="Día">
          {info.dias.map((d) => (
            <button key={d.fecha} type="button" disabled={!editable || !!d.feriado} aria-pressed={d.fecha === fecha} className={`rc-d${d.fecha === fecha ? ' on' : ''}${d.viajes.length ? ' va' : d.cerca ? ' cerca' : ''}${d.habitual ? ' suele' : ''}`}
              onClick={() => onFecha(d.fecha)} title={d.feriado ? `Feriado: ${d.feriado}` : d.viajes.length ? `Ese día ya van: ${d.viajes.join(', ')}` : d.cerca ? `Pasan a ${metros(d.cerca.metros)}, por ${lindo(d.cerca.nombre)}` : d.habitual ? 'Es uno de los días que se suele ir' : undefined}>
              <span className="rc-d-dia">{d.fecha === hoy ? 'Hoy' : DIAS[D(d.fecha).getDay()].slice(0, 3)}</span>
              <span className="rc-d-num num">{D(d.fecha).getDate()}/{D(d.fecha).getMonth() + 1}</span>
              <span className="rc-d-marca">{d.feriado ? 'Feriado' : d.viajes.length ? 'Van' : d.cerca ? 'Cerca' : d.habitual ? 'Suelen ir' : ''}</span>
            </button>
          ))}
          {editable && <SelectorFecha valor={fecha} onElegir={(f) => f && onFecha(f)} label="Otro día" className="rc-d otro" title="Otro día"><Icon name="calendar" size={14} /><span className="rc-d-marca">Otro día</span></SelectorFecha>}
        </div>
      )}
      {!info && <div className="muted small">Viendo cuándo se va a {lindo(destino.nombre)}…</div>}
      {info && (
        <div className="rc-pista">
          {dia?.viajes.length && dia.propios === dia.viajes.length ? <span className="rc-va"><i /><b>{cuando(fecha, hoy)} ya tenés un encargo a {lindo(destino.nombre)}.</b> Si es para sumarle algo, podés editar ese; si no, este va en la misma parada.</span>
            : dia?.viajes.length ? <span className="rc-va"><i /><b>{cuando(fecha, hoy)} ya van a {lindo(destino.nombre)}</b> ({dia.viajes.join(', ')}): tu encargo va en la misma parada.</span>
            : dia?.cerca ? <span className="rc-cerca-txt"><Radar /><span><b>{cuando(fecha, hoy)} pasan cerca</b>: hay una parada a {metros(dia.cerca.metros)}, en {lindo(dia.cerca.nombre)}. Logística lo suma al recorrido con un desvío corto.</span></span>
            : <span><b>{cuando(fecha, hoy)}</b> todavía no hay nada para {lindo(destino.nombre)}: va a ser una parada nueva.{info.habitual ? ` ${info.habitual.texto}.` : ''}</span>}
          {cercaDia && cercaDia.cerca && cercaDia.fecha !== fecha && !dia?.viajes.length && !dia?.cerca && editable && (
            <span className="rc-mejor cerca"><Radar />{cercaDia.fecha > fecha ? 'Si puede esperar' : 'Antes'}, {cuando(cercaDia.fecha, hoy).toLowerCase()} pasan a {metros(cercaDia.cerca.metros)} ({lindo(cercaDia.cerca.nombre)}).
              <button type="button" className="cr-link" onClick={() => onFecha(cercaDia.fecha)}>Pedirlo {cuando(cercaDia.fecha, hoy).toLowerCase()}</button></span>
          )}
          {proximo && proximo.fecha !== fecha && editable && (
            <span className="rc-mejor">{proximo.fecha > fecha ? 'Si puede esperar' : 'Antes'}, {cuando(proximo.fecha, hoy).toLowerCase()} ya van ({proximo.viajes.join(', ')}).
              <button type="button" className="cr-link" onClick={() => onFecha(proximo.fecha)}>Sumarlo {cuando(proximo.fecha, hoy).toLowerCase()}</button></span>
          )}
          {fecha === hoy && <span className="aviso warn small">Es para hoy: el recorrido puede haber salido. Logística se entera con un aviso; si es urgente, avisale también por teléfono.</span>}
          {[0, 6].includes(D(fecha).getDay()) && <span className="aviso warn small">Cae {DIAS[D(fecha).getDay()]}: fijate que haya recorrido ese día.</span>}
          {info.lugar && (info.lugar.horario || info.lugar.contacto || info.lugar.observaciones) && (
            <span className="muted small">De la libreta: {[info.lugar.horario && `atienden ${info.lugar.horario}`, [info.lugar.contacto, info.lugar.telefono].filter(Boolean).join(' '), info.lugar.observaciones].filter(Boolean).join(' · ')}</span>
          )}
          {info.ultimos.some((e) => e.fecha < hoy) && <span className="muted small">Lo último que se mandó ahí: {info.ultimos.filter((e) => e.fecha < hoy).map((e) => `${corto(e.fecha)} ${resumen(e)}`).slice(0, 2).join(' · ')}</span>}
        </div>
      )}
    </div>
  );
}

// Llevar, retirar o las dos: lo primero del paso 3. Al elegir aparecen los renglones de eso.
export function ElegirTipo({ tipo, editable, onTipo }: { tipo: TipoEnc | null; editable: boolean; onTipo: (t: TipoEnc) => void }) {
  const ops: Array<[TipoEnc, string, string]> = [['llevar', 'Llevar', 'El chofer deja algo ahí'], ['retirar', 'Retirar', 'El chofer trae algo de ahí'], ['ambos', 'Las dos', 'Deja algo y trae algo']];
  return (
    <div className="rc-tipo" role="radiogroup" aria-label="¿Llevar o retirar?">
      {ops.map(([t, nombre, ayuda]) => (
        <button key={t} type="button" role="radio" aria-checked={tipo === t} className={`rc-tipo-op${tipo === t ? ' on' : ''}`} disabled={!editable} onClick={() => onTipo(t)}>
          <b>{nombre}</b><span>{ayuda}</span>
        </button>
      ))}
    </div>
  );
}

// Los PDV que vienen con el destino (es cliente, proveedor o impresor de un pedido de quien carga): se ofrecen primero.
export function pdvsDe(d: DestinoOpcion | null) {
  return (porque(d?.motivo)?.pdvs ?? []).filter((p) => /^\d+$/.test(p));
}

export function Items({ titulo, ayuda, items, onChange, editable, pdvs = [], conCodigo }: {
  titulo: string; ayuda: string; items: ItemForm[]; onChange: (x: ItemForm[]) => void; editable: boolean; pdvs?: string[]; conCodigo?: boolean;
}) {
  const set = (i: number, cambio: Partial<ItemForm>) => onChange(items.map((x, j) => (j === i ? { ...x, ...cambio } : x)));
  const vacioRenglon = (x: ItemForm) => !conAlgo(x) && x.cant == null && !x.muestra;
  return (
    <div className="rc-items">
      <div className="rc-items-cab"><b>{titulo}</b><span className="muted small">{ayuda}</span></div>
      {items.map((x, i) => (
        <div key={i} className={`rc-item${conCodigo ? ' con-codigo' : ''}`}>
          <input className="input sm num rc-i-cant" inputMode="decimal" disabled={!editable} value={x.cant ?? ''} onChange={(e) => set(i, { cant: e.target.value.replace(/[^\d.,]/g, '') || null })} placeholder="Cant." aria-label={`${titulo}: cantidad`} />
          <input className="input sm rc-i-que" disabled={!editable} value={x.que} onChange={(e) => set(i, { que: e.target.value })} placeholder={titulo === 'Llevar' ? 'Muestras de termos, un sobre, 100 bolsas…' : 'Muestra de lona, cajas de hilos…'} aria-label={`${titulo}: qué`} maxLength={200} />
          <div className="rc-i-pdv"><ElegirPdv valor={x.pdv} sugeridos={pdvs} editable={editable} etiqueta={`${titulo}: PDV`} onElegir={(pdv) => set(i, { pdv })} /></div>
          {editable ? <button type="button" className="btn ghost icon sm rc-i-x" aria-label="Sacar el renglón" disabled={items.length === 1 && vacioRenglon(x)} onClick={() => onChange(items.length === 1 ? [vacio()] : items.filter((_, j) => j !== i))}><Icon name="x" size={14} /></button> : <span className="rc-i-x" />}
          <div className="rc-i-mas">
            <label className={`rc-muestra${x.muestra ? ' on' : ''}`}><input type="checkbox" disabled={!editable} checked={!!x.muestra} onChange={(e) => set(i, { muestra: e.target.checked || undefined })} />Es una muestra</label>
            {conCodigo && (
              <label className="rc-codigo"><span>N° para retirar</span>
                <input className="input sm num" disabled={!editable} value={x.codigo ?? ''} onChange={(e) => set(i, { codigo: e.target.value || null })} placeholder="Pedido o código del proveedor (opcional)" aria-label={`${titulo}: número de pedido o código de retiro`} maxLength={60} /></label>
            )}
          </div>
        </div>
      ))}
      {editable && <button type="button" className="cr-link" onClick={() => onChange([...items, vacio()])}><Icon name="plus" size={12} />Otro renglón</button>}
    </div>
  );
}

// El PDV de un renglón (opcional): se elige de los pedidos de Finnegans, buscando por número o por cliente; no se escribe
// a mano (pedido de Rodrigo del 30/11/2026). Si se escribe el número justo y se sale del campo, queda elegido.
const ANULADO = '3c85a297-e9ce-400b-b42e-9f16853d69d6';
interface OpcionPdv { pdv: string; cliente: string }
const opcionesPdv = (rs: CrmRecord[]): OpcionPdv[] => {
  const vistos = new Set<string>();
  return rs.filter((r) => r.props.pdv_finnegans != null && r.props.pdv_finnegans !== '' && r.props.hs_pipeline_stage !== ANULADO).map((r) => {
    const pdv = String(r.props.pdv_finnegans);
    return { pdv, cliente: r.name.replace(new RegExp(`^\\s*PDV\\s*-?\\s*${pdv.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*(·\\s*)?`, 'i'), '').trim() };
  }).filter((o) => (vistos.has(o.pdv) ? false : (vistos.add(o.pdv), true)));
};
const buscarPdvs = (q: string) => http<{ results: CrmRecord[] }>('GET', `/records/order${qs({ q, limit: 8 })}`).then((r) => opcionesPdv(r.results));

export function ElegirPdv({ valor, sugeridos = [], editable, etiqueta, onElegir }: { valor: string | null; sugeridos?: string[]; editable: boolean; etiqueta: string; onElegir: (pdv: string | null) => void }) {
  const [q, setQ] = useState('');
  const [abierto, setAbierto] = useState(false);
  const [res, setRes] = useState<OpcionPdv[] | null>(null);
  const [activo, setActivo] = useState(0);
  const dq = useDebounced(q.trim(), 250);
  useEffect(() => {
    if (dq.length < 2) { setRes(null); return; }
    let vivo = true;
    buscarPdvs(dq).then((r) => { if (vivo) { setRes(r); setActivo(0); } }, () => { if (vivo) setRes([]); });
    return () => { vivo = false; };
  }, [dq]);
  // La lista flota sobre la pantalla (en document.body): en el modal del encargo no queda cortada (18/12/2026).
  const caja = useRef<HTMLInputElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const mostrar = abierto && !valor && editable && (q.trim().length >= 2 || sugeridos.length > 0);
  const { style } = useFloating(caja, pop, mostrar, () => setAbierto(false), 260);
  if (valor) {
    return (
      <span className="rc-pdv-ok" title={`PDV ${valor}`}>
        <span className="num">PDV {valor}</span>
        {editable && <button type="button" aria-label={`${etiqueta}: sacar`} onClick={() => onElegir(null)}><Icon name="x" size={12} /></button>}
      </span>
    );
  }
  if (!editable) return <span className="rc-pdv-sin">Sin PDV</span>;
  const buscando = q.trim().length >= 2;
  const lista: OpcionPdv[] = buscando ? res ?? [] : sugeridos.map((pdv) => ({ pdv, cliente: '' }));
  const elegir = (o: OpcionPdv) => { onElegir(o.pdv); setQ(''); setRes(null); setAbierto(false); };
  // Al salir: si escribió el número justo, queda elegido; si no, se borra (el PDV no se escribe a mano).
  const alSalir = async () => {
    setAbierto(false);
    const t = q.trim().replace(/^pdv\s*-?\s*/i, '');
    if (!t) return;
    const exacto = (res ?? []).find((o) => o.pdv === t) ?? (/^\d+$/.test(t) ? (await buscarPdvs(t).catch(() => [])).find((o) => o.pdv === t) : undefined);
    if (exacto) elegir(exacto); else setQ('');
  };
  return (
    <div className="rc-pdv">
      <input ref={caja} className="input sm" value={q} placeholder="PDV (opcional)" aria-label={etiqueta} aria-autocomplete="list" aria-expanded={abierto}
        onChange={(e) => { setQ(e.target.value); setAbierto(true); }} onFocus={() => setAbierto(true)} onBlur={() => void alSalir()}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setActivo((a) => Math.min(a + 1, lista.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActivo((a) => Math.max(a - 1, 0)); }
          else if (e.key === 'Enter' && abierto && lista[activo]) { e.preventDefault(); elegir(lista[activo]); }
          else if (e.key === 'Escape' && abierto) { e.stopPropagation(); setAbierto(false); }
        }} />
      {mostrar && createPortal(
        <div ref={pop} className="rc-pdv-lista" role="listbox" style={alDerecha(style, caja.current)} onMouseDown={(e) => e.preventDefault()}>
          {!buscando && <span className="rc-pdv-tit">De este destino</span>}
          {lista.map((o, k) => (
            <button key={o.pdv} type="button" role="option" aria-selected={k === activo} className={k === activo ? 'on' : ''} onMouseEnter={() => setActivo(k)} onClick={() => elegir(o)}>
              <b className="num">PDV {o.pdv}</b>{o.cliente && <span>{lindo(o.cliente)}</span>}
            </button>
          ))}
          {buscando && res && !res.length && <span className="rc-pdv-nada">No hay un PDV así en los pedidos de Finnegans.</span>}
          {buscando && !res && <span className="rc-pdv-nada"><Cargando chico texto="Buscando…" /></span>}
          {!buscando && <span className="rc-pdv-nada">Escribí el número o el cliente para buscar otro.</span>}
        </div>,
        document.body,
      )}
    </div>
  );
}

// La lista del PDV, alineada con el borde derecho del campo (como antes, cuando iba adentro) y de al menos 280 px.
function alDerecha(style: CSSProperties, campo: HTMLElement | null): CSSProperties {
  const r = campo?.getBoundingClientRect();
  if (!r || style.opacity === 0) return style;
  const ancho = Math.min(Math.max(280, r.width), innerWidth - 16);
  return { ...style, width: ancho, minWidth: ancho, left: Math.max(8, Math.min(r.right - ancho, innerWidth - ancho - 8)) };
}

// ---------- El pedido o negocio del encargo ----------

// «Pedido o negocio» (pedido de Rodrigo del 17/12/2026: «los encargos deberían poder relacionarse a un negocio»): el
// encargo queda atado a uno (record_id). Se ve con su nombre y se abre; se elige con el buscador de siempre.
export function ElegirRegistro({ id, registro, editable, onElegir }: { id: number | null; registro: RegistroEnc | null; editable: boolean; onElegir: (r: RegistroEnc | null) => void }) {
  const [buscando, setBuscando] = useState<'deal' | 'order' | null>(null);
  // Atado sin el nombre a mano (vino del destino, que sale de un pedido): se busca para mostrarlo.
  const falta = id && (!registro || registro.id !== id) ? id : null;
  const res = useAsync(() => (falta ? http<{ record: CrmRecord }>('GET', `/records/order/${falta}`).catch(() => null) : Promise.resolve(null)), [falta]);
  const actual: RegistroEnc | null = registro && registro.id === id ? registro : res.data?.record && id ? { id, tipo: 'order', nombre: res.data.record.name } : null;
  return (
    <div className="field rc-registro">
      <span>Pedido o negocio</span>
      {id ? (
        <div className="row rc-registro-elegido">
          {actual ? <Link to={recordUrl(actual.tipo, actual.id)} target="_blank" rel="noreferrer"><Icon name={actual.tipo} size={14} />{actual.nombre}</Link> : <span className="muted small"><Cargando chico /></span>}
          {editable && <button type="button" className="btn ghost sm" onClick={() => onElegir(null)}>Quitar</button>}
        </div>
      ) : editable ? (
        buscando ? (
          <div className="rc-registro-buscar">
            <div className="seg" role="group" aria-label="Qué buscar">
              <button type="button" className={buscando === 'deal' ? 'on' : ''} aria-pressed={buscando === 'deal'} onClick={() => setBuscando('deal')}>Negocios</button>
              <button type="button" className={buscando === 'order' ? 'on' : ''} aria-pressed={buscando === 'order'} onClick={() => setBuscando('order')}>Pedidos</button>
            </div>
            <RecordPicker key={buscando} type={buscando} placeholder={buscando === 'deal' ? 'Buscar negocio…' : 'Buscar pedido (nombre o PDV)…'}
              onPick={(r) => { onElegir({ id: r.id, tipo: buscando, nombre: r.name }); setBuscando(null); }} />
            <button type="button" className="btn sm" onClick={() => setBuscando(null)}>Cancelar</button>
          </div>
        ) : <BotonAgregar onClick={() => setBuscando('deal')}>Atar a un negocio o pedido</BotonAgregar>
      ) : <span className="muted small">Sin pedido ni negocio.</span>}
    </div>
  );
}

// En la ficha de un pedido o negocio: sus encargos al recorrido, para verlos y pedir uno nuevo ya atado.
export function EncargosCard({ tipo, record }: { tipo: 'deal' | 'order'; record: CrmRecord }) {
  const { meta } = useMeta();
  const [version, setVersion] = useState(0);
  const [abierto, setAbierto] = useState<number | null>(null);
  const [nuevo, setNuevo] = useState(false);
  const res = useAsync(() => http<{ encargos: Encargo[] }>('GET', `/recorridos/encargos${qs({ record_id: record.id })}`).catch(() => null), [record.id, version]);
  const lista = (res.data?.encargos ?? []).filter((e) => e.estado !== 'cancelado');
  const puede = meta.me.role !== 'viewer';
  if (!lista.length && !puede) return null;
  const hoy = hoyIso();
  return (
    <div className="panel assoc-card">
      <div className="panel-head">
        <h3>Encargos al recorrido <span className="muted small">({lista.length})</span></h3>
        <Link to="/recorridos?tab=encargos" className="small">Todos</Link>
      </div>
      {lista.slice(0, 6).map((e) => (
        <button key={e.id} type="button" className="rc-ficha-enc" onClick={() => setAbierto(e.id)}>
          <span className="rc-ficha-enc-cab"><b>{lindo(e.destino)}</b><span className={`rc-estado ${ESTADO[e.estado].clase}`}>{ESTADO[e.estado].nombre}</span></span>
          <span className="small muted">{cuando(e.fecha, hoy)} · {resumen(e)}{e.quien ? ` · pidió ${e.quien.split(' ')[0]}` : ''}</span>
        </button>
      ))}
      {lista.length > 6 && <div className="small muted" style={{ padding: '6px 16px' }}>Y {lista.length - 6} más en Recorridos → Encargos.</div>}
      {puede && <div className="panel-body" style={{ paddingTop: lista.length ? 4 : 0 }}><BotonAgregar onClick={() => setNuevo(true)}>Nuevo encargo</BotonAgregar></div>}
      {nuevo && <EncargoModal inicial={{ record_id: record.id, registro: { id: record.id, tipo, nombre: record.name } }} onClose={() => setNuevo(false)} onListo={() => { setNuevo(false); setVersion((v) => v + 1); }} />}
      {abierto && <EncargoModal id={abierto} onClose={() => setAbierto(null)} onListo={() => { setAbierto(null); setVersion((v) => v + 1); }} />}
    </div>
  );
}
