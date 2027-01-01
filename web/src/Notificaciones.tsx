import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { http, leerDeFondo, qs, useMeta, useToast, Icon, recordUrl, fmtDate, fmtRelative, userOf, type ObjectType } from './lib';
import { UserAvatar } from './components';
import { refrescarNoLeidas } from './pages/Conversacion';
import { abrirChispin } from './Chispin';
import { escuchar } from './sonidoMensajes';

// La campanita de arriba a la derecha (pedido de Rodrigo del 13/11/2026; src/worker/notificaciones.ts): lo último que te
// pasó en el CRM —te mencionaron, te respondieron, te asignaron una tarea o un registro, faltan entregas— con lo no leído
// marcado. Un clic lleva al mensaje (o a la tarea, o al pedido) y la marca leída. Se actualiza sola cada 45 segundos.

export interface Notificacion {
  id: number; kind: 'mencion' | 'respuesta' | 'tarea' | 'registro' | 'entrega' | 'producto' | string; record_id: number | null; object_type: ObjectType | null;
  name: string | null; activity_id: number | null; subject: string | null; mensaje_id: number | null; texto: string | null; by_user: number | null;
  created_at: string; leido_at: string | null;
  encargo_id?: number | null; encargo_destino?: string | null; encargo_fecha?: string | null;
  idea_id?: number | null;
  document_id?: number | null;
  nc_id?: number | null;
  muestra_id?: number | null;
  comentario_id?: number | null;
}
interface Res { no_leidas: number; items: Notificacion[] }

let estado: Res = { no_leidas: 0, items: [] };
const oyentes = new Set<(r: Res) => void>();
let pidiendo: Promise<void> | null = null;
export function refrescarNotificaciones() {
  pidiendo ??= leerDeFondo<Res>(`/notificaciones${qs({ limite: 40 })}`)
    .then((r) => { estado = r; oyentes.forEach((f) => f(r)); }, () => undefined)
    .finally(() => { pidiendo = null; });
  return pidiendo;
}
const publicar = (r: Res) => { estado = r; oyentes.forEach((f) => f(r)); };
// Cada lectura, para quien no la dibuja (AvisoMensajes.ts): no pide nada por su cuenta.
export const alLeerNotificaciones = (f: (r: Res) => void) => { oyentes.add(f); return () => { oyentes.delete(f); }; };
let reloj: ReturnType<typeof setInterval> | null = null;
export function useNotificaciones() {
  const [v, setV] = useState(estado);
  useEffect(() => {
    oyentes.add(setV);
    if (!reloj) {
      refrescarNotificaciones();
      reloj = setInterval(() => { if (document.visibilityState === 'visible') refrescarNotificaciones(); }, 45_000);
    }
    return () => {
      oyentes.delete(setV);
      if (!oyentes.size && reloj) { clearInterval(reloj); reloj = null; }
    };
  }, []);
  return v;
}

// Qué dice cada una y adónde lleva.
function describir(n: Notificacion, quien: string): { titulo: ReactNode; detalle: string | null; icono: string; destino: string } {
  const reg = <b>{n.name ?? 'un registro'}</b>;
  const aReg = n.record_id && n.object_type ? recordUrl(n.object_type, n.record_id) : '/';
  switch (n.kind) {
    case 'mencion': return { titulo: <><b>{quien}</b> te mencionó en {reg}</>, detalle: n.texto, icono: 'at', destino: `${aReg}?conversacion=1&mensaje=${n.mensaje_id ?? ''}` };
    case 'respuesta': return { titulo: <><b>{quien}</b> te respondió en {reg}</>, detalle: n.texto, icono: 'reply', destino: `${aReg}?conversacion=1&mensaje=${n.mensaje_id ?? ''}` };
    case 'tarea': return { titulo: n.texto === 'colaborador' ? <><b>{quien}</b> te sumó a una tarea</> : <><b>{quien}</b> te asignó una tarea</>, detalle: n.subject, icono: 'task', destino: `/tasks?tarea=${n.activity_id ?? ''}` };
    case 'tarea_mencion': return { titulo: <><b>{quien}</b> te mencionó en la tarea <b>{n.subject ?? ''}</b></>, detalle: n.texto, icono: 'at', destino: `/tasks?tarea=${n.activity_id ?? ''}` };
    case 'tarea_comentario': return { titulo: <><b>{quien}</b> comentó en la tarea <b>{n.subject ?? ''}</b></>, detalle: n.texto, icono: 'chat', destino: `/tasks?tarea=${n.activity_id ?? ''}` };
    case 'encargo': return { titulo: <>Tu encargo a <b>{n.encargo_destino ?? 'un destino'}</b>{n.encargo_fecha ? ` (${Number(n.encargo_fecha.slice(8))}/${Number(n.encargo_fecha.slice(5, 7))})` : ''}</>, detalle: n.texto, icono: 'route', destino: `/recorridos?tab=encargos&encargo=${n.encargo_id ?? ''}` };
    // Entró un pedido con un producto que tiene notas de Producción (notasproducto.ts): el texto dice cuál y qué pasa.
    case 'producto': return { titulo: <>Ojo con un producto de {reg}</>, detalle: n.texto, icono: 'alert', destino: aReg };
    // El buzón de ideas (Chispin.tsx): «chispin:<id>» abre el buzón en esa idea, sin cambiar de pantalla.
    case 'idea_nueva': return { titulo: <><b>{quien}</b> propuso una idea para el Hub</>, detalle: n.texto, icono: 'spark', destino: `chispin:${n.idea_id ?? ''}` };
    case 'idea_en_curso': return { titulo: <>Tu idea está <b>en marcha</b> 🔧</>, detalle: n.texto, icono: 'spark', destino: `chispin:${n.idea_id ?? ''}` };
    case 'idea_hecha': return { titulo: <>¡Se hizo tu idea! 🎉</>, detalle: n.texto, icono: 'check', destino: `chispin:${n.idea_id ?? ''}` };
    case 'idea_votada_hecha': return { titulo: <>Se hizo una idea que votaste 🎉</>, detalle: n.texto, icono: 'check', destino: `chispin:${n.idea_id ?? ''}` };
    case 'idea_descartada': return { titulo: <>Tu idea quedó en <b>no va</b> (por ahora)</>, detalle: n.texto, icono: 'spark', destino: `chispin:${n.idea_id ?? ''}` };
    // Cronograma: no se pudo hacer y quedó en «Colgados»; el texto dice qué era y por qué (cronograma.ts).
    case 'colgado': return { titulo: <><b>{quien}</b> dejó pendiente en el cronograma {reg}</>, detalle: n.texto, icono: 'alert', destino: aReg };
    // Se destrabó lo que lo colgó (a Logística) o lleva una semana colgado (al responsable del pedido).
    case 'colgado_listo': return { titulo: <>Ya se puede reprogramar {reg}</>, detalle: n.texto, icono: 'calendar', destino: '/cronograma' };
    case 'colgado_reaviso': return { titulo: <>Sigue colgado en el cronograma {reg}</>, detalle: n.texto, icono: 'alert', destino: aReg };
    // Una entrega de sus pedidos quedó colgada (sin día en el Cronograma) o sigue así (cada 3 días hábiles): cronograma.ts.
    case 'entrega_colgada': return { titulo: <>{n.by_user ? <><b>{quien}</b> colgó la entrega de {reg}</> : <>Quedó colgada la entrega de {reg}</>}</>, detalle: n.texto, icono: 'alert', destino: aReg };
    case 'entrega_colgada_sigue': return { titulo: <>Sigue colgada la entrega de {reg}</>, detalle: n.texto, icono: 'alert', destino: aReg };
    // Lo que se entrega en dos días hábiles de sus pedidos (cronograma.ts, avisosEntrega.ts): el texto trae el día y qué va.
    case 'entrega_manana': return { titulo: <>Se entrega {reg}</>, detalle: n.texto, icono: 'truck', destino: aReg };
    // Cambió algo de una entrega que ya se había avisado a las 16 (avisosEntrega.ts): el texto dice qué.
    case 'entrega_cambio': return { titulo: <>Cambió la entrega de {reg}</>, detalle: n.texto, icono: 'truck', destino: aReg };
    // Cambió el día de entrega (entregaReal.ts): Logística la movió en el Cronograma o Producción cambió la «Entrega real».
    case 'entrega_fecha': return { titulo: <>{n.by_user ? <><b>{quien}</b> cambió la entrega de {reg}</> : <>Cambió la entrega de {reg}</>}</>, detalle: n.texto, icono: 'calendar', destino: aReg };
    // Un pedido que sale en partes (cronograma.ts): Logística dividió la entrega, o salió una parte y falta otra.
    case 'entrega_parte': return { titulo: <>{(n.texto ?? '').startsWith('Se divide') ? <>{n.by_user ? <><b>{quien}</b> dividió</> : <>Se dividió</>} la entrega de {reg}</> : <>Salió una parte de {reg}</>}</>, detalle: n.texto, icono: 'truck', destino: aReg };
    case 'entrega': return { titulo: <>Faltan entregas en {reg}</>, detalle: 'Según los remitos, todavía falta entregar algo.', icono: 'truck', destino: aReg };
    // Documentos (documentosDerivar.ts): un cliente abrió lo que le mandaste, volvió a abrirlo o lo está leyendo en serio.
    // Lleva a la tarea de seguimiento si hay; si no, al documento con sus visitas.
    // Aperturas (documentosSeguimiento.ts): a quien creó el enlace; al jefe, para asignar, el recordatorio y los vencidos.
    case 'documento_abierto': return { titulo: <>Abrieron tu documento{n.record_id ? <>: {n.name ? reg : <b>alguien que no está en el Hub</b>}</> : null}</>, detalle: n.texto, icono: 'clip', destino: `/documentos?doc=${n.document_id ?? ''}` };
    case 'documento_asignar': case 'documento_recordatorio': return {
      titulo: n.kind === 'documento_recordatorio' ? <>Sigue para asignar: {n.name ? reg : <b>alguien que no está en el Hub</b>}</> : <>Para asignar: {n.name ? reg : <b>alguien que no está en el Hub</b>}</>,
      detalle: n.texto, icono: 'alert', destino: n.activity_id ? `/tasks?tarea=${n.activity_id}` : `/documentos?doc=${n.document_id ?? ''}` };
    // Los interesados de las secuencias (secuenciasSeguir.ts): un aviso por día con los seguimientos nuevos.
    case 'secuencia_seguir': return { titulo: <>Tenés interesados en tus secuencias</>, detalle: n.texto, icono: 'email', destino: '/tasks' };
    case 'documento_vencido': return { titulo: <>Sin contactar en 48 h: {n.name ? reg : <b>alguien que no está en el Hub</b>}</>, detalle: n.texto, icono: 'alert', destino: n.activity_id ? `/tasks?tarea=${n.activity_id}` : `/documentos?doc=${n.document_id ?? ''}` };
    // «Me gustó esto» en el visor (documentosDerivar.ts, derivarMeGusta): la página que le gustó y que le puede estar mandando.
    case 'documento_megusta': return { titulo: <>❤️ A {n.name ? reg : <b>un cliente</b>} le gustó algo</>, detalle: n.texto, icono: 'clip',
      destino: `/documentos?doc=${n.document_id ?? ''}` };
    case 'documento': case 'documento_volvio': case 'documento_fuerte': case 'documento_reenviado': return {
      titulo: n.kind === 'documento_reenviado' ? <>Reenviaron un documento a {reg}</> : n.kind === 'documento_fuerte' ? <>🔥 {reg} está leyendo en serio</> : n.kind === 'documento_volvio' ? <>{reg} volvió a abrir un documento</> : <>{reg} abrió un documento</>,
      detalle: n.texto, icono: 'clip', destino: n.activity_id ? `/tasks?tarea=${n.activity_id}` : `/documentos?doc=${n.document_id ?? ''}` };
    // Facturación desde el Hub (facturacion.ts): pedidos, preguntas del agente, propuestas para aprobar y facturas emitidas.
    case 'facturacion': {
      const t = n.texto ?? '';
      return { titulo: <>Facturación de {reg}</>, detalle: n.by_user ? `${quien} ${t}` : t.charAt(0).toUpperCase() + t.slice(1), icono: 'task', destino: aReg };
    }
    // Ya está facturado (facturacion.ts, avisarFacturado): a la vendedora y su back office; lleva al pedido, donde está la factura.
    // Producción sin ClickUp (avisos.ts, avisarVendedoresPdv; produccionhub.ts, recordatoriosProduccion).
    case 'pdv_completo': return { titulo: <>Artículos completos en {reg}</>, detalle: n.texto, icono: 'check', destino: aReg };
    case 'pdv_entregado': return { titulo: <>Entrega completada: {reg}</>, detalle: n.texto, icono: 'truck', destino: aReg };
    // Se sacaron o se sumaron productos al pedido en Finnegans después de armado el PDV (cambiosFinnegans.ts).
    case 'pdv_cambio_fin': return { titulo: <>Cambiaron productos de {reg} en Finnegans</>, detalle: n.texto, icono: 'alert', destino: aReg };
    case 'pdv_razon_fin': return { titulo: <>Cambió la razón social de {reg} en Finnegans</>, detalle: n.texto, icono: 'alert', destino: aReg };
    // Anulado en Finnegans: quedó anulado también en el Hub, con sus productos (anuladosFin.ts).
    case 'pdv_anulado_fin': return { titulo: <>Se anuló {reg} en Finnegans</>, detalle: n.texto, icono: 'alert', destino: aReg };
    // Lo eliminaron en Finnegans y hay otro igual: en la ficha se elige qué hacer (eliminadosFin.ts).
    case 'pdv_recarga_fin': return { titulo: <>Eliminaron {reg} en Finnegans y hay otro igual</>, detalle: n.texto, icono: 'alert', destino: aReg };
    case 'pdv_vence': return { titulo: <>Vence mañana {reg}</>, detalle: n.texto, icono: 'alert', destino: aReg };
    // A Producción (produccionAvisos.ts): un pedido nuevo listo para producción y el recordatorio de los que siguen sin avanzar.
    case 'pdv_nuevo': return { titulo: <>Pedido nuevo para producción: {reg}</>, detalle: n.texto, icono: 'box', destino: aReg };
    case 'pdv_sin_avanzar': return { titulo: <>Sigue sin avanzar: {reg}</>, detalle: n.texto, icono: 'alert', destino: aReg };
    // Ya está en el impresor y Producción marcó que le falta el boceto (bocetoProduccion.ts): a la comercial y su back office.
    case 'pdv_sin_boceto': return { titulo: <>Falta el boceto en {reg}</>, detalle: n.texto, icono: 'alert', destino: aReg };
    // Producción vio que el boceto cargado está mal y lo pasó a «para aprobar» (bocetoProduccion.ts, avisarBocetoMal).
    case 'pdv_boceto_mal': return { titulo: <>Hay que corregir el boceto de {reg}</>, detalle: n.texto, icono: 'alert', destino: aReg };
    // Cotizaciones de formas.shop (cotizaciones.ts): una quedó sin negocio, o llegó de un mail que el Hub no sabe de quién es.
    case 'cotizacion_sin_negocio': return { titulo: <>Elegí el negocio de tu cotización de formas.shop</>, detalle: n.texto, icono: 'alert', destino: '/deals?cotizaciones=1' };
    case 'cotizacion_sin_comercial': return { titulo: <>Cotización de formas.shop: ¿de quién es este mail?</>, detalle: n.texto, icono: 'alert', destino: '/settings?tab=integrations' };
    case 'facturado': return { titulo: <>Ya está facturado {reg}</>, detalle: n.texto ? `${n.texto} · ver la factura` : 'Ver la factura', icono: 'receipt', destino: aReg };
    // La charla semanal con la IA (charlas.ts): lista para hacerla o con cambios para revisar.
    // No conformidades (ncAvisos.ts): el texto trae «NC-0001 · Cliente · PDV 123: para qué área, causa y qué pasó».
    case 'nc': {
      const t = n.texto ?? '';
      return { titulo: <>No conformidad <b>{t.split(':')[0]}</b></>, detalle: t.split(':').slice(1).join(':').trim() || null, icono: 'alert', destino: `/no-conformidades?nc=${n.nc_id ?? ''}` };
    }
    // Una muestra con más de 30 días en el cliente (muestras.ts, avisarVueltas).
    case 'muestra_vuelta': return { titulo: <>Pedí de vuelta una <b>muestra</b></>, detalle: n.texto, icono: 'route', destino: `/recorridos?tab=muestras&muestra=${n.muestra_id ?? ''}` };
    // EOS (eosEquipos.ts): alguien te reconoció en su reunión.
    case 'eos_reconocimiento': return { titulo: <><b>{quien}</b> te hizo un reconocimiento</>, detalle: n.texto, icono: 'star', destino: '/' };
    // Antes de la reunión de EOS (src/worker/eosFalta.ts): qué le falta, solo a esa persona.
    case 'eos_falta': return { titulo: <>Tu parte para la <b>reunión de EOS</b></>, detalle: n.texto, icono: 'despertador', destino: '/?eos=1' };
    case 'charla': return { titulo: <>Tu <b>charla de la semana</b></>, detalle: n.texto, icono: 'chat', destino: '/charla' };
    // Una función en beta que ya cumplió todo (beta.ts): a los superadmins, para decidir si sale.
    case 'beta': return { titulo: <><b>{n.texto}</b> ya puede salir de beta</>, detalle: 'Cumplió todo lo que le faltaba. Sacale la etiqueta en Salud del Hub.', icono: 'check', destino: '/settings?tab=salud' };
    default: return { titulo: <><b>{quien}</b> te asignó {reg}</>, detalle: null, icono: n.object_type ?? 'note', destino: aReg };
  }
}

// Lo de facturación que espera algo de vos, en una línea arriba de la lista (15/12/2026): «2 para aprobar · 1 pregunta».
// Cada pedido tiene un solo aviso de facturación (facturacion.ts) y se marca leído solo cuando se resuelve.
function resumenFacturacion(items: Notificacion[]) {
  const abiertas = items.filter((n) => n.kind === 'facturacion' && !n.leido_at).map((n) => n.texto ?? '');
  const aprobar = abiertas.filter((t) => /^(Lista para aprobar|Cambió la propuesta|Traba nueva)/.test(t)).length;
  const preguntas = abiertas.filter((t) => t.startsWith('Te pregunta')).length;
  const errores = abiertas.filter((t) => t.startsWith('No se pudo')).length;
  const partes = [aprobar && `${aprobar} para aprobar`, preguntas && `${preguntas} ${preguntas === 1 ? 'pregunta' : 'preguntas'}`, errores && `${errores} con error`].filter(Boolean);
  return partes.length ? partes.join(' · ') : null;
}

// «Sonido con cada mensaje» (AvisoMensajes.ts): prenderlo o apagarlo, para todas sus pantallas, y escucharlo.
function SonidoMensajes() {
  const { meta, reload } = useMeta();
  const toast = useToast();
  const guardado = meta.me.sonido_mensajes !== 0;
  const [cambiando, setCambiando] = useState<boolean | null>(null);
  const activo = cambiando ?? guardado;
  const cambiar = async (si: boolean) => {
    setCambiando(si);
    if (si) void escuchar();
    try { await http('PUT', '/me/sonido', { activo: si }); await reload(); } catch (e) { toast((e as Error).message, true); }
    setCambiando(null);
  };
  return (
    <div className="notif-sonido">
      <label><input type="checkbox" checked={activo} disabled={cambiando != null || !!meta.real_user} onChange={(e) => void cambiar(e.target.checked)} />
        <span>Sonido con cada mensaje</span></label>
      <span className="grow" />
      <button type="button" className="btn ghost sm" onClick={() => void escuchar().then((ok) => { if (!ok) toast('El navegador no dejó sonar al Hub: revisá que la pestaña no esté silenciada.', true); })}>
        <Icon name="sound" size={14} />Escuchar</button>
    </div>
  );
}

export function Campanita() {
  const { meta } = useMeta();
  const navigate = useNavigate();
  const res = useNotificaciones();
  const [abierto, setAbierto] = useState(false);
  const [soloSinLeer, setSoloSinLeer] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!abierto) return;
    refrescarNotificaciones();
    const fuera = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setAbierto(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setAbierto(false); };
    document.addEventListener('mousedown', fuera);
    window.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', fuera); window.removeEventListener('keydown', esc); };
  }, [abierto]);
  // Cambia enseguida en pantalla y después se confirma con el servidor.
  const marcar = async (ids: number[] | null, leidas: boolean) => {
    const ahora = new Date().toISOString();
    const cambian = res.items.filter((n) => (!ids || ids.includes(n.id)) && !n.leido_at === leidas).length;
    publicar({
      no_leidas: ids ? Math.max(0, res.no_leidas + (leidas ? -cambian : cambian)) : 0,
      items: res.items.map((n) => (!ids || ids.includes(n.id) ? { ...n, leido_at: leidas ? n.leido_at ?? ahora : null } : n)),
    });
    try { await http('POST', leidas ? '/notificaciones/leidas' : '/notificaciones/no-leidas', ids ? { ids } : {}); } catch { /* se corrige solo en la próxima vuelta */ }
    refrescarNotificaciones();
  };
  const abrir = (n: Notificacion, destino: string) => {
    setAbierto(false);
    if (!n.leido_at) marcar([n.id], true);
    if (destino.startsWith('chispin:')) { abrirChispin(Number(destino.slice(8)) || undefined); return; }
    navigate(destino);
    setTimeout(() => refrescarNoLeidas(), 1500);
  };
  const lista = soloSinLeer ? res.items.filter((n) => !n.leido_at) : res.items;
  const hay = res.no_leidas;
  const fact = resumenFacturacion(res.items);
  return (
    <div ref={ref} className="campanita">
      <button type="button" className={`btn ghost icon campanita-btn${hay ? ' con' : ''}`} onClick={() => setAbierto(!abierto)} aria-haspopup="dialog" aria-expanded={abierto}
        aria-label={hay ? `Notificaciones: ${hay} sin leer` : 'Notificaciones'} title={hay ? `${hay} sin leer` : 'Notificaciones'}>
        <Icon name="bell" size={20} />
        {hay > 0 && <span className="campanita-n">{hay > 99 ? '99+' : hay}</span>}
      </button>
      {abierto && (
        <div className="popover notif-pop" role="dialog" aria-label="Notificaciones">
          <div className="notif-head">
            <b>Notificaciones</b>
            <span className="grow" />
            <div className="seg sm" role="group" aria-label="Cuáles">
              <button className={!soloSinLeer ? 'on' : ''} onClick={() => setSoloSinLeer(false)}>Todas</button>
              <button className={soloSinLeer ? 'on' : ''} onClick={() => setSoloSinLeer(true)}>Sin leer{hay ? ` (${hay})` : ''}</button>
            </div>
          </div>
          {fact && <div className="notif-resumen small" role="status"><Icon name="receipt" size={14} /> <b>Facturación:</b> {fact}</div>}
          <div className="notif-lista">
            {!lista.length && (
              <div className="notif-vacio"><Icon name="bell" size={22} /><div>{soloSinLeer ? 'Estás al día: no tenés nada sin leer.' : 'Todavía no hay notificaciones.'}</div>
                <div className="small muted">Acá aparece cuando te mencionan, te responden o te asignan algo.</div></div>
            )}
            {lista.map((n) => {
              const quien = n.by_user ? userOf(meta, n.by_user)?.name.split(' ')[0] ?? 'Alguien' : 'El CRM';
              const d = describir(n, quien);
              return (
                <div key={n.id} className={`notif${n.leido_at ? '' : ' nueva'}`}>
                  <button type="button" className="notif-cuerpo" onClick={() => abrir(n, d.destino)}>
                    <span className="notif-av">
                      {n.by_user ? <UserAvatar id={n.by_user} size="sm" /> : <span className="notif-ic"><Icon name={d.icono as 'bell'} size={16} /></span>}
                      <span className={`notif-tipo ${n.kind}`}><Icon name={d.icono as 'bell'} size={10} /></span>
                    </span>
                    <span className="notif-texto">
                      <span className="notif-titulo">{d.titulo}</span>
                      {d.detalle && <span className="notif-detalle">{d.detalle}</span>}
                      <span className="notif-hora" title={fmtDate(n.created_at, true)}>{fmtRelative(n.created_at, true)}</span>
                    </span>
                  </button>
                  <button type="button" className="notif-punto" onClick={() => marcar([n.id], !n.leido_at)}
                    title={n.leido_at ? 'Marcar como no leída' : 'Marcar como leída'} aria-label={n.leido_at ? 'Marcar como no leída' : 'Marcar como leída'}>
                    <span />
                  </button>
                </div>
              );
            })}
          </div>
          <SonidoMensajes />
          <div className="notif-pie">
            <button type="button" className="btn ghost sm" disabled={!hay} onClick={() => marcar(null, true)}><Icon name="check" size={14} />Marcar todas como leídas</button>
            <span className="grow" />
            <button type="button" className="btn ghost sm" onClick={() => { setAbierto(false); navigate('/conversaciones'); }}>Ver conversaciones</button>
          </div>
        </div>
      )}
    </div>
  );
}
