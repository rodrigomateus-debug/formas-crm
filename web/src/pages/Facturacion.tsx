import { useState } from 'react';
import { http, useAsync, useToast, fmtDate, Cargando, Icon, type CrmRecord } from '../lib';
import { Modal } from '../components';
import { MostrarOcultar } from '../botones';

// Facturar el pedido desde el Hub con un agente (src/worker/facturacion.ts, docs/FACTURACION.md). El botón «Facturar» deja
// una solicitud; el agente pregunta acá lo que es de criterio y propone la tabla de validación; la factura se emite recién
// cuando alguien con «Aprueba facturas» toca «Aprobar y emitir». Desde el 10/12/2026, si el caso es normal y no hay dudas, se
// emite sin aprobación; si el agente encuentra una traba nueva, la deja para aprobar.

type Estado = 'solicitada' | 'en_revision' | 'con_preguntas' | 'para_aprobar' | 'aprobada' | 'emitiendo' | 'emitida' | 'cancelada' | 'error';
interface Evento { id: number; tipo: string; texto: string | null; user_id: number | null; user_name: string | null; created_at: string }
interface Item { producto?: string; descripcion?: string; cantidad?: number; precio?: number; subtotal?: number }
type Tabla = Record<string, unknown> & { items?: Item[] };
interface Solicitud {
  id: number; estado: Estado; nota: string | null; pedido_finnegans: string | null; solicitada_por: { id: number; name: string | null };
  created_at: string; pregunta: { texto: string; opciones?: string[]; error?: boolean } | null;
  en_espera?: { id: number; titulo: string; detalle: string | null; responsable: string | null; desde: string } | null;
  propuesta: { tabla: Tabla; body: unknown; avisos: string[]; cambios_ficha: string[]; controles?: string[]; notas?: string[]; cambios_arca?: string[];
    traba_nueva?: { titulo: string; detalle?: string } | null; no_directa?: string | null;
    que_cambio?: Array<{ campo: string; antes: string | null; ahora: string | null }> } | null; huella: string | null;
  aprobada: { por: string | null; at: string | null; enviar_mail: boolean; directa?: boolean } | null; directa?: boolean;
  factura: { ie: string | null; numero: string | null; cae: string | null; cae_vto: string | null; total: number | null } | null;
  error: string | null; agente_sesion: string | null; eventos?: Evento[];
  mail?: { enviado: boolean; texto: string | null; at: string } | null;
}
interface Vista {
  activa: boolean; puede_pedir: boolean; puede_aprobar: boolean; puede_responder: boolean; sin_pedido_finnegans: boolean; motivo_no_pide?: string | null; urgente?: boolean;
  actual: Solicitud | null; anteriores: Solicitud[];
  agente?: { activa: boolean; proxima: string | null; directa?: boolean }; aprobadores?: Array<{ id: number; name: string }>; ya_facturado?: boolean;
  puede_confirmar_mail?: boolean;
}

// «hoy a las 12:00», «mañana a las 9:00», «el lunes a las 9:00»: la próxima tanda del agente, en hora de Argentina.
const AR = 'America/Argentina/Buenos_Aires';
const diaAr = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: AR });
export function cuandoTanda(iso: string) {
  const d = new Date(iso);
  const hora = d.toLocaleTimeString('es-AR', { timeZone: AR, hour: '2-digit', minute: '2-digit', hour12: false });
  const hoy = new Date();
  if (diaAr(d) === diaAr(hoy)) return `hoy a las ${hora}`;
  if (diaAr(d) === diaAr(new Date(hoy.getTime() + 86_400_000))) return `mañana a las ${hora}`;
  return `el ${d.toLocaleDateString('es-AR', { timeZone: AR, weekday: 'long' })} a las ${hora}`;
}
const lista = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} o ${xs[xs.length - 1]}`);

// En qué está la factura, dicho claro arriba del recuadro: en cola (y cuándo la toma el agente), en proceso, esperando una
// respuesta, esperando la autorización (y de quién, para pedirle que apure), autorizada, facturada o con error
// (pedido de Rodrigo del 07/12/2026).
// Si salió el mail de la factura y a quién (lo informa el agente después de emitir; pedido de Rodrigo del 07/12/2026).
// Ya emitida, la tarjeta corta no repite el texto largo del agente (16/12/2026: es ruido una vez que la factura está): si el
// mail salió, una línea chica; si no salió, la marca «Mail sin enviar», porque eso sigue pendiente. El texto completo queda en
// «Ver detalle».
function MailCorto({ s, puedeConfirmar, onConfirmar, ocupado }: { s: Solicitud; puedeConfirmar: boolean; onConfirmar: () => void; ocupado: boolean }) {
  if (s.estado !== 'emitida') return null;
  if (!s.mail) return s.aprobada && !s.aprobada.enviar_mail ? <div className="small muted">Sin mail (así se aprobó).</div> : null;
  if (s.mail.enviado) return <div className="small muted"><Icon name="check" size={12} /> Mail enviado</div>;
  return (
    <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
      <span className="tag warn" title={s.mail.texto ?? undefined}>Mail sin enviar</span>
      {puedeConfirmar && <button className="btn ghost sm" disabled={ocupado} title="Ya lo mandaste vos o viste que salió desde Finnegans: saca la marca" onClick={onConfirmar}>Ya salió</button>}
    </div>
  );
}

function MailFactura({ s }: { s: Solicitud }) {
  if (s.estado !== 'emitida') return null;
  if (!s.mail) return <div className="small muted">{s.aprobada && !s.aprobada.enviar_mail ? 'Sin mail (así se aprobó).' : 'Mail: el agente todavía no informó si salió.'}</div>;
  return <div className="small" style={s.mail.enviado ? undefined : { color: 'var(--ui-negative-ink)' }}>{s.mail.enviado ? 'Mail enviado' : 'El mail no salió'}{s.mail.texto ? `: ${s.mail.texto}` : ''}</div>;
}

// Ya se había aprobado y el agente volvió a proponer (corrigió algo antes de grabar): es una segunda vuelta.
function esReaprobacion(s: Solicitud) {
  const ev = s.eventos ?? [];
  const ultimaProp = ev.map((e) => e.tipo).lastIndexOf('propuesta');
  return s.estado === 'para_aprobar' && ultimaProp > 0 && ev.slice(0, ultimaProp).some((e) => e.tipo === 'aprobacion');
}

function EstadoClaro({ s, d }: { s: Solicitud; d: Vista }) {
  const prox = d.agente?.activa && d.agente.proxima ? cuandoTanda(d.agente.proxima) : null;
  const apagado = d.agente && !d.agente.activa;
  const quienes = (d.aprobadores ?? []).map((u) => u.name).filter(Boolean);
  // Si lo último que pasó es que el Hub despertó al agente (facturacionDisparo.ts), ya está en camino: no espera la tanda.
  const ev = s.eventos ?? [];
  const enCamino = ev.length > 0 && ev[ev.length - 1].tipo === 'disparo';
  const [clase, titulo, detalle]: [string, string, string | null] = (() => {
    // En espera de algo de afuera (15/12/2026): qué falta y quién lo resuelve; sigue sola, sin pedirla de nuevo.
    if (s.en_espera) return ['warn', 'En espera', `Esperando${s.en_espera.responsable ? ` a ${s.en_espera.responsable}` : ''}: ${s.en_espera.titulo}. `
      + `Sigue sola cuando se resuelva${s.aprobada ? ', sin volver a autorizarla' : ''}.`];
    switch (s.estado) {
      case 'solicitada': return ['info', 'En cola', enCamino ? 'El agente ya arrancó: la revisa en unos minutos.' : apagado ? 'El agente está apagado: no la toma hasta que prendan la facturación (Configuración → Facturación).'
        : prox ? `El agente la toma en la próxima tanda, ${prox}.` : 'El agente la toma en la próxima tanda.'];
      case 'en_revision': return ['info', 'En proceso', 'El agente la está revisando.'];
      case 'con_preguntas': if (s.pregunta?.error) return ['bad', 'No se pudo facturar', 'No se grabó nada en Finnegans. Cuando esté resuelto, tocá «Ya está resuelto: reintentá».'];
        return ['warn', 'Esperando una respuesta', s.aprobada
        ? 'El agente preguntó algo: contestalo acá abajo. Ya estaba autorizada: si la factura no cambia, sale sin volver a autorizarla.'
        : 'El agente preguntó algo: contestalo acá abajo para que siga.'];
      case 'para_aprobar': {
        // Tarjeta corta (15/12/2026): una línea con quién tiene la pelota; el porqué va abajo, en hasta 3 renglones.
        const reaprobar = esReaprobacion(s);
        if (d.puede_aprobar) return ['warn', reaprobar ? 'Te toca volver a autorizarla' : 'Te toca aprobarla', reaprobar ? 'El agente corrigió algo antes de grabar.' : null];
        return ['warn', reaprobar ? 'Hay que volver a autorizarla' : 'Esperando autorización',
          quienes.length ? `La autoriza ${lista(quienes)}.` : 'La autoriza quien tiene «Aprueba facturas».'];
      }
      case 'aprobada': if (s.directa) return ['ok', 'Sin dudas: se emite sola', 'Es un caso normal: el agente la está emitiendo sin aprobación.'];
        return ['ok', 'Autorizada', enCamino ? 'El agente ya arrancó: la emite en unos minutos.' : apagado ? 'El agente está apagado: la emite cuando prendan la facturación.'
        : prox ? `El agente la emite en la próxima tanda, ${prox}.` : 'El agente la emite en la próxima tanda.'];
      case 'emitiendo': return ['info', 'Emitiendo', 'El agente la está grabando en Finnegans.'];
      case 'emitida': return ['ok', 'Facturado', null];
      case 'error': return ['bad', 'Con error', 'El agente no pudo facturarla. Revisá el motivo y pedila de nuevo.'];
      default: return ['bad', 'Cancelada', null];
    }
  })();
  return (
    <div className={`fact-estado ${clase}`} role="status">
      <b>{titulo}</b>{detalle && <span> · {detalle}</span>}
    </div>
  );
}

const ESTADO: Record<Estado, { label: string; tag: string }> = {
  solicitada: { label: 'Esperando al agente', tag: 'info' },
  en_revision: { label: 'En revisión', tag: 'info' },
  con_preguntas: { label: 'Con preguntas', tag: 'warn' },
  para_aprobar: { label: 'Para aprobar', tag: 'warn' },
  aprobada: { label: 'Aprobada', tag: 'ok' },
  emitiendo: { label: 'Emitiendo', tag: 'info' },
  emitida: { label: 'Emitida', tag: 'ok' },
  cancelada: { label: 'Cancelada', tag: 'bad' },
  error: { label: 'Error', tag: 'bad' },
};
const ABIERTA: Estado[] = ['solicitada', 'en_revision', 'con_preguntas', 'para_aprobar', 'aprobada', 'emitiendo'];

const EVENTO: Record<string, string> = {
  solicitud: 'pidió la factura', urgente: 'pidió que el agente la revise ya', disparo: 'arrancó a trabajarla', mail: 'mandó el mail', mail_error: 'no pudo mandar el mail', respuesta: 'respondió', cambios: 'pidió cambios', aprobacion: 'aprobó la emisión', cancelacion: 'canceló',
  pregunta: 'preguntó', propuesta: 'propuso la factura', directa: 'la dio por caso normal y la emite sin aprobación', emitida: 'emitió la factura', error: 'no pudo facturar', mensaje: '', espera: 'la dejó en espera',
};

// Importes exactos, con centavos: es lo que se aprueba (fmtMoney redondea a «$ 2,5 M»).
const plata = (v: unknown) => (typeof v === 'number' ? `$ ${v.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : v == null || v === '' ? '' : String(v));
const hora = (s: string) => new Date(s).toLocaleString('es-AR', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });

// Los campos de la tabla de validación, en el orden en que se leen (lo que el agente mande de más va al final).
const CAMPOS: Array<[string, string]> = [
  ['empresa', 'Empresa'], ['pedido', 'Pedido'], ['cliente', 'Cliente'], ['cuit', 'CUIT'], ['categoria', 'Categoría'], ['comprobante', 'Comprobante'],
  ['numero', 'Número'], ['fecha', 'Fecha'], ['condicion', 'Condición de pago'], ['vendedor', 'Vendedor'], ['descripcion', 'Descripción'], ['oc', 'OC'],
  ['destino', 'Destino'], ['cae', 'CAE'], ['mail', 'Mail'],
];
const TOTALES: Array<[string, string]> = [['neto', 'Neto'], ['iva', 'IVA'], ['percepcion', 'Percepción IIBB'], ['total', 'Total']];

function TablaValidacion({ p }: { p: NonNullable<Solicitud['propuesta']> }) {
  const t = p.tabla ?? {};
  const conocidos = new Set([...CAMPOS, ...TOTALES].map(([k]) => k).concat('items'));
  const extra = Object.entries(t).filter(([k, v]) => !conocidos.has(k) && v != null && typeof v !== 'object');
  return (
    <div className="stack" style={{ gap: 12 }}>
      {p.traba_nueva && (
        <div className="fact-row warn"><b>Traba nueva: {p.traba_nueva.titulo}</b>{p.traba_nueva.detalle && <div className="small">{p.traba_nueva.detalle}</div>}</div>
      )}
      {!p.traba_nueva && p.no_directa && <div className="fact-row warn small">No se emitió sola: {p.no_directa}</div>}
      <table className="tabla-fact" data-sin-orden="datos de la factura (campo y valor), no es una lista">
        <tbody>
          {[...CAMPOS.filter(([k]) => t[k] != null && t[k] !== ''), ...extra.map(([k]) => [k, k] as [string, string])].map(([k, l]) => (
            <tr key={k}><th>{l}</th><td>{String(t[k])}</td></tr>
          ))}
        </tbody>
      </table>
      {!!t.items?.length && (
        <table className="tabla-fact" data-sin-orden="renglones de la factura, en el orden en que salen en la factura">
          <thead><tr><th>Producto</th><th className="num">Cant.</th><th className="num">Precio</th><th className="num">Subtotal</th></tr></thead>
          <tbody>
            {t.items.map((it, i) => (
              <tr key={i}><td>{it.producto}{it.descripcion ? <div className="small muted">{it.descripcion}</div> : null}</td>
                <td className="num">{it.cantidad?.toLocaleString('es-AR')}</td><td className="num">{plata(it.precio)}</td><td className="num">{plata(it.subtotal)}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      <table className="tabla-fact" data-sin-orden="totales de la factura, en el orden del comprobante">
        <tbody>{TOTALES.filter(([k]) => t[k] != null).map(([k, l]) => <tr key={k} className={k === 'total' ? 'total' : ''}><th>{l}</th><td className="num">{plata(t[k])}</td></tr>)}</tbody>
      </table>
      {!!p.cambios_ficha?.length && (
        <div><b className="small">Cambios en la ficha del cliente (se aprueban con la factura)</b>
          <ul className="small" style={{ margin: '4px 0 0', paddingLeft: 18 }}>{p.cambios_ficha.map((c) => <li key={c}>{c}</li>)}</ul></div>
      )}
      {!!p.avisos?.length && (
        <div><b className="small">Para tener en cuenta</b>
          <ul className="small" style={{ margin: '4px 0 0', paddingLeft: 18 }}>{p.avisos.map((c) => <li key={c}>{c}</li>)}</ul></div>
      )}
      {!!p.cambios_arca?.length && (
        <div><b className="small">Ficha alineada con ARCA (la ajusta el agente antes de grabar)</b>
          <ul className="small muted" style={{ margin: '4px 0 0', paddingLeft: 18 }}>{p.cambios_arca.map((c) => <li key={c}>{c}</li>)}</ul></div>
      )}
      {!!p.notas?.length && (
        <div><b className="small">Para saber (no cambia la factura)</b>
          <ul className="small muted" style={{ margin: '4px 0 0', paddingLeft: 18 }}>{p.notas.map((c) => <li key={c}>{c}</li>)}</ul></div>
      )}
      {!!p.controles?.length && (
        <div><b className="small">Lo que controló el agente</b>
          <ul className="small" style={{ margin: '4px 0 0', paddingLeft: 18 }}>{p.controles.map((c) => <li key={c}>{c}</li>)}</ul></div>
      )}
    </div>
  );
}

function Aprobacion({ s, puedeAprobar, puedeResponder, onCambio, onClose }: { s: Solicitud; puedeAprobar: boolean; puedeResponder: boolean; onCambio: () => void; onClose: () => void }) {
  const toast = useToast();
  const [mail, setMail] = useState(true);
  const [cambios, setCambios] = useState<string | null>(null);
  // «Resolver así la próxima vez»: la traba nueva pasa a la lista de trabas conocidas al aprobar (10/12/2026).
  const traba = s.propuesta?.traba_nueva ?? null;
  const [recordar, setRecordar] = useState(false);
  const [como, setComo] = useState(traba?.detalle ?? '');
  const [ocupado, setOcupado] = useState(false);
  const hacer = async (fn: () => Promise<unknown>, ok: string) => {
    setOcupado(true);
    try { await fn(); toast(ok); onCambio(); onClose(); } catch (e) { toast((e as Error).message, true); } finally { setOcupado(false); }
  };
  return (
    <Modal wide title={esReaprobacion(s) ? 'Factura corregida: volver a autorizar' : 'Factura para aprobar'} onClose={onClose} footer={s.estado === 'para_aprobar' && (puedeAprobar || puedeResponder) ? <>
      {cambios == null
        ? puedeResponder && <button className="btn" disabled={ocupado} onClick={() => setCambios('')}>Pedir cambios</button>
        : <button className="btn" disabled={ocupado || !cambios.trim()} onClick={() => hacer(() => http('POST', `/facturaciones/${s.id}/cambios`, { texto: cambios }), 'Listo: el agente la va a rehacer')}>Mandar cambios</button>}
      {puedeAprobar && cambios == null && (
        <button className={`btn ${esReaprobacion(s) ? 'warn' : 'ok'}`} disabled={ocupado} onClick={() => hacer(() => http('POST', `/facturaciones/${s.id}/aprobar`, { huella: s.huella, enviar_mail: mail, ...(traba && recordar ? { recordar_traba: como.trim() || true } : {}) }), 'Aprobada: el agente la emite ahora')}>
          <Icon name={esReaprobacion(s) ? 'refresh' : 'check'} size={14} />{esReaprobacion(s) ? 'Autorizar de nuevo y emitir' : 'Aprobar y emitir'}
        </button>
      )}
    </> : undefined}>
      {s.propuesta ? <TablaValidacion p={s.propuesta} /> : <div className="muted">Sin propuesta.</div>}
      {s.estado === 'para_aprobar' && puedeAprobar && cambios == null && (
        <label className="row small" style={{ marginTop: 12 }}>
          <input type="checkbox" checked={mail} onChange={(e) => setMail(e.target.checked)} />Mandar la factura por mail al emitirla
        </label>
      )}
      {s.estado === 'para_aprobar' && puedeAprobar && cambios == null && traba && (
        <div className="stack" style={{ gap: 6, marginTop: 8 }}>
          <label className="row small"><input type="checkbox" checked={recordar} onChange={(e) => setRecordar(e.target.checked)} />
            Resolver así la próxima vez (pasa a las trabas conocidas y no vuelve a frenar por esto)</label>
          {recordar && <textarea className="input" style={{ width: '100%', minHeight: 60 }} placeholder="Cómo se resuelve"
            value={como} onChange={(e) => setComo(e.target.value)} />}
        </div>
      )}
      {s.estado === 'para_aprobar' && !puedeAprobar && <p className="small muted" style={{ marginTop: 12 }}>La aprueba quien tiene «Aprueba facturas».</p>}
      {cambios != null && (
        <textarea className="input" style={{ marginTop: 12, width: '100%' }} autoFocus placeholder="Qué hay que cambiar (por ejemplo: «va con fecha del mes anterior»)"
          value={cambios} onChange={(e) => setCambios(e.target.value)} />
      )}
    </Modal>
  );
}

// Por qué no se emitió sola, en hasta 3 renglones (tarjeta corta, 15/12/2026): la traba nueva, lo que frenó el control del
// Hub, los avisos del agente y, si ya se había propuesto antes, qué cambió. El resto está en la tabla.
function PorQueFrena({ s }: { s: Solicitud }) {
  const p = s.propuesta;
  if (!p) return null;
  const cambio = (p.que_cambio ?? []).map((c) => (c.antes == null && c.ahora == null ? c.campo : `${c.campo}: ${c.antes ?? '—'} → ${c.ahora ?? '—'}`));
  const lineas = [
    ...(cambio.length ? [`Qué cambió: ${cambio.join(' · ')}`] : []),
    ...(p.traba_nueva ? [`Traba nueva: ${p.traba_nueva.titulo}`] : []),
    // El motivo del Hub solo si no lo dicen ya los avisos o los cambios de ficha.
    ...(!p.traba_nueva && p.no_directa && !p.avisos?.length && !p.cambios_ficha?.length ? [`No salió sola: ${p.no_directa}`] : []),
    ...(p.cambios_ficha ?? []).map((c) => `Cambia la ficha: ${c}`),
    ...(p.avisos ?? []),
  ];
  if (!lineas.length) return null;
  const corto = (t: string) => (t.length > 140 ? `${t.slice(0, 139).replace(/\s+\S*$/, '')}…` : t);
  return (
    <ul className="small fact-frena">
      {lineas.slice(0, 3).map((l, i) => <li key={i}>{corto(l)}</li>)}
      {lineas.length > 3 && <li className="muted">y {lineas.length - 3} más en la tabla</li>}
    </ul>
  );
}

// ¿El pedido ya está facturado con la factura adjunta (un archivo de factura de Finnegans en el pedido)? Mientras no,
// el recuadro de Facturación va primero en la columna de la ficha y arriba en la vista previa (pedido de Rodrigo del
// 07/12/2026); después vuelve a su lugar. Mientras carga, se guía por el número de factura del pedido para no saltar.
export function useFacturaPendiente(recordId: number | null, facturaNumero?: unknown) {
  const files = useAsync(() => (recordId ? http<Array<{ kind: string }>>('GET', `/records/order/${recordId}/files`) : Promise.resolve(null)), [recordId]);
  const adjunta = files.data ? files.data.some((f) => f.kind === 'factura') : !!facturaNumero;
  return !adjunta;
}

export interface EstadoPdf { estado: 'listo' | 'en_camino' | 'espera_cae' | 'no_llego'; motivo?: string }
interface ArchivoFactura { id: number; kind: string; ready?: boolean; pdf?: EstadoPdf; meta: { numero?: string } }

// El PDF que todavía no está (facturaPdf.ts): en camino, esperando el CAE, o no llegó, con el motivo y «Volver a buscar».
export function FaltaPdf({ recordId, fileId, pdf, onPedido }: { recordId: number; fileId: number; pdf?: EstadoPdf; onPedido: () => void }) {
  const toast = useToast();
  const [buscando, setBuscando] = useState(false);
  if (pdf?.estado === 'espera_cae') return <span className="small muted" title={pdf.motivo}>Falta el CAE</span>;
  if (pdf?.estado !== 'no_llego') return <span className="small muted" title="Se baja solo de Finnegans en unos minutos; fuera del horario de trabajo, a la mañana siguiente">PDF en camino</span>;
  const buscar = async () => {
    setBuscando(true);
    try { toast((await http<{ texto: string }>('POST', `/records/order/${recordId}/factura-pdf`, { file_id: fileId })).texto); }
    catch (e) { toast((e as Error).message, true); }
    finally { setBuscando(false); onPedido(); }
  };
  return (
    <div className="row small" style={{ gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
      <span className="danger-text" title={pdf.motivo}>El PDF no llegó</span>
      <button className="btn sm" onClick={buscar} disabled={buscando} title={pdf.motivo}><Icon name="refresh" size={14} />Volver a buscar</button>
    </div>
  );
}

// El PDF de la factura emitida: «Ver factura» si ya bajó de Finnegans; si no, avisa que está en camino (la tarea
// facturas-pdf.yml se dispara al emitir y reintenta) y deja volver a mirar sin recargar la página.
function PdfFactura({ recordId, numero, archivos, onRecargar }: { recordId: number; numero?: string | null; archivos: ArchivoFactura[] | null | undefined; onRecargar: () => void }) {
  if (!archivos) return null;
  const facturas = archivos.filter((f) => f.kind === 'factura');
  const f = facturas.find((x) => x.meta?.numero === numero) ?? facturas[0];
  if (f?.ready) return <a className="btn sm ok" style={{ alignSelf: 'flex-start' }} href={`/api/files/${f.id}`} target="_blank" rel="noreferrer"><Icon name="receipt" size={14} />Ver factura</a>;
  if (f && (f.pdf?.estado === 'no_llego' || f.pdf?.estado === 'espera_cae')) return <FaltaPdf recordId={recordId} fileId={f.id} pdf={f.pdf} onPedido={onRecargar} />;
  return (
    <div className="row small muted" style={{ gap: 6 }}>
      <span>PDF en camino: se baja solo de Finnegans en unos minutos.</span>
      <button className="btn ghost sm" onClick={onRecargar}><Icon name="refresh" size={14} />Ver si llegó</button>
    </div>
  );
}

export function FacturacionCard({ record }: { record: CrmRecord }) {
  const toast = useToast();
  const v = useAsync(() => http<Vista>('GET', `/records/order/${record.id}/facturacion`), [record.id]);
  // El PDF de la factura, para abrirlo desde el recuadro (pedido de Rodrigo del 07/12/2026: «que siempre muestre la factura»).
  const archivos = useAsync(() => http<ArchivoFactura[]>('GET', `/records/order/${record.id}/files`), [record.id]);
  const [pidiendo, setPidiendo] = useState<string | null>(null);
  const [respuesta, setRespuesta] = useState('');
  const [verTabla, setVerTabla] = useState(false);
  const [verTodo, setVerTodo] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const d = v.data;
  // Si no se pudo leer, se dice (07/12/2026: a una admin el recuadro le desaparecía sin explicación).
  if (!d) {
    // Mientras carga, el recuadro ya está, así nunca parece que no existe.
    if (!v.error) return <div className="panel"><div className="panel-head"><h3>Facturación</h3></div><div className="panel-body"><Cargando chico /></div></div>;
    return (
      <div className="panel">
        <div className="panel-head"><h3>Facturación</h3></div>
        <div className="panel-body stack small" style={{ gap: 6 }}>
          <div className="fact-row bad">No se pudo cargar la facturación de este pedido: {String(v.error)}</div>
          <button className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={v.reload}><Icon name="refresh" size={14} />Reintentar</button>
        </div>
      </div>
    );
  }
  const s = d.actual;
  // Sin la facturación prendida y sin nada pedido antes, el recuadro no aparece.
  if (!d.activa && !s) return null;
  // Sin solicitud y sin poder pedir: si quien mira podría pedirla, se dice por qué no se puede todavía (07/12/2026).
  if (!s && !d.puede_pedir) {
    if (!d.motivo_no_pide) return null;
    return (
      <div className="panel">
        <div className="panel-head"><h3>Facturación</h3></div>
        <div className="panel-body small muted">{d.motivo_no_pide}</div>
      </div>
    );
  }
  const abierta = !!s && ABIERTA.includes(s.estado);
  const hacer = async (fn: () => Promise<unknown>, ok: string) => {
    setOcupado(true);
    try { await fn(); toast(ok); setPidiendo(null); setRespuesta(''); v.reload(); } catch (e) { toast((e as Error).message, true); } finally { setOcupado(false); }
  };
  const eventos = s?.eventos ?? [];
  // Emitida: solo la factura, para que la ficha y la vista previa queden limpias (pedido de Rodrigo del 07/12/2026). Se
  // muestra apenas existe, aunque el PDF todavía no haya bajado o Finnegans no haya actualizado el saldo del pedido.
  // «Ver detalle» muestra la tabla, quién la aprobó y la historia.
  if (s?.estado === 'emitida' && s.factura && !verTodo) {
    return (
      <div className="panel">
        <div className="panel-head"><h3>Facturación</h3><span className="tag ok">Facturado</span></div>
        <div className="panel-body stack" style={{ gap: 6 }}>
          {s.factura && (
            <div className="fact-row ok" style={{ color: 'inherit' }}>
              <b>{s.factura.numero}</b>{s.factura.total != null ? ` · ${plata(s.factura.total)}` : ''}
              {s.factura.cae && <div className="small muted">CAE {s.factura.cae}{s.factura.cae_vto ? ` (vence ${fmtDate(s.factura.cae_vto)})` : ''}</div>}
            </div>
          )}
          <PdfFactura recordId={record.id} numero={s.factura?.numero} archivos={archivos.data} onRecargar={archivos.reload} />
          <MailCorto s={s} puedeConfirmar={!!d.puede_confirmar_mail} ocupado={ocupado}
            onConfirmar={() => { if (confirm(`¿Confirmás que el mail de la ${s.factura?.numero ?? 'factura'} ya salió?`)) hacer(() => http('POST', `/facturaciones/${s.id}/mail-enviado`, {}), 'Listo: el mail figura como enviado'); }} />
          <MostrarOcultar abierto={false} style={{ alignSelf: 'flex-start' }} onClick={() => setVerTodo(true)}>Ver detalle</MostrarOcultar>
        </div>
      </div>
    );
  }
  return (
    <div className="panel">
      <div className="panel-head"><h3>Facturación</h3>{s && <span className={`tag ${s.en_espera ? 'warn' : s.pregunta?.error ? 'bad' : ESTADO[s.estado].tag}`}>{s.en_espera ? 'En espera' : s.pregunta?.error ? 'No se pudo' : esReaprobacion(s) ? 'Volver a autorizar' : ESTADO[s.estado].label}</span>}</div>
      <div className="panel-body stack" style={{ gap: 10 }}>
        {s && (abierta || s.estado !== 'cancelada') && (
          <>
            <EstadoClaro s={s} d={d} />
            {s.estado === 'emitida' && s.factura && (
              <div className="fact-row ok" style={{ color: 'inherit' }}>
                <b>{s.factura.numero}</b>{s.factura.total != null ? ` · ${plata(s.factura.total)}` : ''}
                <div className="small muted">{s.factura.cae ? `CAE ${s.factura.cae}${s.factura.cae_vto ? ` (vence ${fmtDate(s.factura.cae_vto)})` : ''}` : 'Sin CAE: lo pide administración a mano.'}</div>
              </div>
            )}
            <MailFactura s={s} />
            {s.estado === 'error' && s.error && <div className="fact-row bad">{s.error}</div>}
            {s.en_espera && (
              <div className="stack" style={{ gap: 6 }}>
                {s.en_espera.detalle && <div className="fact-row warn small">{s.en_espera.detalle}</div>}
                {d.puede_aprobar && (
                  <button className="btn sm ok" style={{ alignSelf: 'flex-start' }} disabled={ocupado}
                    title="Lo que frenaba ya está resuelto: esta y las demás facturas que lo esperaban siguen solas"
                    onClick={() => hacer(() => http('POST', `/facturacion/bloqueos/${s.en_espera!.id}/resolver`, {}), 'Listo: las facturas que esperaban siguen solas')}>
                    <Icon name="check" size={14} />Ya se resolvió
                  </button>
                )}
              </div>
            )}
            {s.estado === 'con_preguntas' && s.pregunta && (
              <div className="stack" style={{ gap: 6 }}>
                <div className={`fact-row ${s.pregunta.error ? 'bad' : 'warn'}`}>{s.pregunta.error ? s.pregunta.texto : <><b>El agente pregunta:</b> {s.pregunta.texto}</>}</div>
                {d.puede_responder && (
                  <>
                    {!!s.pregunta.opciones?.length && (
                      <div className="row wrap" style={{ gap: 6 }}>
                        {s.pregunta.opciones.map((o) => <button key={o} className="btn sm info" disabled={ocupado}
                          onClick={() => hacer(() => http('POST', `/facturaciones/${s.id}/responder`, { texto: o }), 'Listo: el agente sigue')}>{o}</button>)}
                      </div>
                    )}
                    <div className="row" style={{ gap: 6 }}>
                      <input className="input grow" placeholder="Otra respuesta…" value={respuesta} onChange={(e) => setRespuesta(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter' && respuesta.trim()) hacer(() => http('POST', `/facturaciones/${s.id}/responder`, { texto: respuesta }), 'Listo: el agente sigue'); }} />
                      <button className="btn sm info" disabled={ocupado || !respuesta.trim()} onClick={() => hacer(() => http('POST', `/facturaciones/${s.id}/responder`, { texto: respuesta }), 'Listo: el agente sigue')}><Icon name="reply" size={14} />Contestar al agente</button>
                    </div>
                  </>
                )}
              </div>
            )}
            {s.propuesta && ['para_aprobar', 'aprobada', 'emitiendo', 'emitida'].includes(s.estado) && (
              <div className="row" style={{ gap: 8 }}>
                <span className="grow small">{s.propuesta.tabla?.comprobante ? String(s.propuesta.tabla.comprobante) : 'Factura'}
                  {s.propuesta.tabla?.total != null ? <> · <b style={{ whiteSpace: 'nowrap' }}>{plata(s.propuesta.tabla.total)}</b></> : null}</span>
                {/* Un solo botón según el caso (07/12/2026): aprobar (verde), volver a autorizar una corregida (ámbar) o mirar la tabla. */}
                {s.estado === 'para_aprobar' && d.puede_aprobar
                  ? esReaprobacion(s)
                    ? <button className="btn sm warn" onClick={() => setVerTabla(true)}><Icon name="refresh" size={14} />Volver a autorizar</button>
                    : <button className="btn sm ok" onClick={() => setVerTabla(true)}><Icon name="check" size={14} />Revisar y aprobar</button>
                  : <button className="btn sm" onClick={() => setVerTabla(true)}><Icon name="eye" size={14} />Ver tabla</button>}
              </div>
            )}
            {s.estado === 'para_aprobar' && <PorQueFrena s={s} />}
            {s.aprobada && (s.aprobada.directa
              ? <div className="small muted">Sin aprobación: caso normal, sin dudas{s.aprobada.at ? ` (${hora(s.aprobada.at)})` : ''}.</div>
              : <div className="small muted">Aprobada por {s.aprobada.por ?? 'alguien'}{s.aprobada.at ? ` el ${hora(s.aprobada.at)}` : ''}{s.aprobada.enviar_mail ? '' : ' (sin mail)'}.</div>)}
            {/* Tarjeta corta (15/12/2026): la historia y las opciones de siempre, plegadas. */}
            {(!!eventos.length || (abierta && d.puede_responder)) && (
              <details className="fact-mas" open={verTodo} onToggle={(e) => setVerTodo((e.target as HTMLDetailsElement).open)}>
                <summary className="small muted">Historia y opciones{eventos.length ? ` (${eventos.length})` : ''}</summary>
                <div className="stack small" style={{ gap: 4, marginTop: 6 }}>
                  {eventos.map((e) => (
                    <div key={e.id}>
                      <span className="muted">{hora(e.created_at)} · </span>
                      <b>{e.user_id ? e.user_name ?? 'Alguien' : 'Agente'}</b>{EVENTO[e.tipo] ? ` ${EVENTO[e.tipo]}` : ''}{e.texto ? `: ${e.texto}` : ''}
                    </div>
                  ))}
                  {d.puede_aprobar && s.agente_sesion && /^https:\/\//.test(s.agente_sesion) && (
                    <a href={s.agente_sesion} target="_blank" rel="noreferrer">Ver la sesión del agente</a>
                  )}
                  <div className="row wrap" style={{ gap: 8, marginTop: 4 }}>
                    {d.urgente && d.puede_responder && !s.en_espera && ['solicitada', 'en_revision', 'aprobada', 'emitiendo'].includes(s.estado) && (
                      <button className="btn sm" disabled={ocupado} title="El agente corre solo cada hora en horario laboral. Esto lo despierta ahora."
                        onClick={() => hacer(() => http('POST', `/facturaciones/${s.id}/urgente`, {}), 'Listo: el agente arranca en un par de minutos')}><Icon name="timer" size={14} />Urgente: revisarla ya</button>
                    )}
                    {abierta && d.puede_responder && s.estado !== 'emitiendo' && (
                      <button className="btn ghost sm" disabled={ocupado}
                        onClick={() => { if (confirm('¿Cancelar esta facturación? No se graba nada en Finnegans.')) hacer(() => http('POST', `/facturaciones/${s.id}/cancelar`, {}), 'Cancelada'); }}>
                        Cancelar facturación
                      </button>
                    )}
                  </div>
                </div>
              </details>
            )}
          </>
        )}
        {s?.estado === 'emitida' && s.factura && verTodo && (
          <MostrarOcultar abierto style={{ alignSelf: 'flex-start' }} onClick={() => setVerTodo(false)}>Ocultar detalle</MostrarOcultar>
        )}
        {d.puede_pedir && (pidiendo == null
          ? <div className="row wrap" style={{ gap: 8 }}>
            <button className="btn primary sm" onClick={() => setPidiendo('')}
              title="Pide la factura: el agente revisa el pedido y, si es un caso normal, la emite; si encuentra algo nuevo, la deja para aprobar"><Icon name="receipt" size={14} />Facturar</button>
            {d.agente?.proxima && <span className="small muted">Próxima facturación: {cuandoTanda(d.agente.proxima)}</span>}
          </div>
          : (
            <div className="stack" style={{ gap: 6 }}>
              <textarea className="input" style={{ minHeight: 60 }} autoFocus placeholder="Algo que el agente tenga que saber (opcional): «parcial, solo 200 unidades», «con fecha del mes anterior»…"
                value={pidiendo} onChange={(e) => setPidiendo(e.target.value)} />
              <div className="row" style={{ gap: 6 }}>
                <button className="btn sm" onClick={() => setPidiendo(null)}>Cancelar</button>
                <button className="btn primary sm" disabled={ocupado} onClick={() => hacer(() => http('POST', `/records/order/${record.id}/facturacion`, { nota: pidiendo }), 'Pedida: el agente la revisa y te avisa')}><Icon name="receipt" size={14} />Pedir factura</button>
              </div>
              <div className="small muted">El agente revisa el pedido{d.agente?.proxima ? ` (${cuandoTanda(d.agente.proxima)} a más tardar)` : ''}. {d.agente?.directa ? ' Si es un caso normal, la emite solo; si encuentra algo nuevo, la deja para que la aprueben.' : ' La factura sale cuando alguien la aprueba.'}</div>
            </div>
          ))}
        {v.loading && <Cargando chico />}
      </div>
      {verTabla && s && <Aprobacion s={s} puedeAprobar={d.puede_aprobar} puedeResponder={d.puede_responder} onCambio={v.reload} onClose={() => setVerTabla(false)} />}
    </div>
  );
}
