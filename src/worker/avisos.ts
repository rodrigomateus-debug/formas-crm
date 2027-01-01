import { VA_SIN_LOGO } from './bocetoRegla';
import { EMPRESA } from '../empresa';
import { saludoDe } from './apodo';
import type { Ctx, Env, User } from './env';
import { b64url, serviceToken } from './google';
import { Budget, OutOfBudget } from './budget';
import { textoPlano } from './conversacion';
import { equipoInternoSql, idsVisibles } from './alcance';
import { enLista, entregasParaMail, faltaDe, fotosParaMail, textoCambio, type DatosEntrega, type LineaCambio } from './avisosEntrega';
import { agruparItems, enLinea, estadoItem, lineaItem, lineaMovido, masProductos, pasoDe, primeros, resumirCambio, type ItemCambio } from './itemsEntrega';
import { ponerItems } from './itemsPedido';
import { bloquePdv, linkMail, MAX_EN_LISTA, pdvsParaAvisos, urlPdv, verPdv, type ParteDePdv, type PdvDeAviso } from './pdvMail';
import { fotosConPropias } from './produccion';
import { diaCorto, enPalabras, paraAvisarHoy } from './eosFalta';

// Avisos por mail del CRM, por Gmail con la cuenta de servicio (permiso gmail.send en la delegación de dominio):
// - Resumen del día: a la mañana (días hábiles), las tareas que vencen hoy y las vencidas de cada persona.
// - Asignaciones: cuando alguien le asigna a otra persona un registro o una tarea, le llega un mail en la próxima corrida
//   (cada 10 minutos, junta todo lo que se acumuló).
// - Faltantes de entrega (remitos.ts): a Logística y a los administradores.
// - Menciones (conversacion.ts): a quien arroban en la conversación de un pedido o negocio, con lo que le escribieron.
// Cada mail sale de la casilla de quien lo recibe, a sí misma, salvo que se configure `desde` (una casilla del dominio).
// Solo les llegan a los usuarios con «Avisos por mail» prendido (users.avisos_mail, Configuración → Usuarios), que está
// apagado por defecto. Antes era una lista de mails en esta configuración (`users`): ya no se usa.
// Salvo los avisos de entregas al comercial y su back office (ENTREGAS_SIEMPRE, pedido de Rodrigo del 15/12/2026): las
// próximas entregas (dos días hábiles antes), el cambio de la fecha real de entrega y la entrega en partes salen por mail a
// todos, con o sin «Avisos por mail», y cada tipo en su propio mail (no mezclado con otras novedades) para que se lea.

// Los avisos de entregas que salen por mail a todos (también a quien no tiene «Avisos por mail»).
// Desde el 17/12/2026 también la entrega que quedó colgada (sin día en el Cronograma) y el recordatorio cada 3 días
// hábiles mientras siga así (cronograma.ts: colgarMovimiento y revisarColgados). Y desde el 21/12/2026 lo que cambia en una
// entrega que ya se había avisado a las 16 (`entrega_cambio`, avisosEntrega.ts).
export const ENTREGAS_SIEMPRE = ['entrega_manana', 'entrega_fecha', 'entrega_parte', 'entrega_colgada', 'entrega_colgada_sigue', 'entrega_cambio'];
const CAMBIOS_ENTREGA = ['entrega_cambio', 'entrega_fecha', 'entrega_parte', 'entrega_colgada', 'entrega_colgada_sigue'];
// En qué mail va cada aviso: los cambios de entrega (fecha y partes) juntos, las próximas entregas aparte y lo demás junto.
const grupoMail = (kind: string) => (CAMBIOS_ENTREGA.includes(kind) ? 'cambio' : kind === 'entrega_manana' ? 'proxima' : 'resto');

export interface AvisosConfig { enabled: boolean; resumen: boolean; asignaciones: boolean; hora: number; desde: string }
export const DEFAULT_AVISOS = (): AvisosConfig => ({ enabled: true, resumen: true, asignaciones: true, hora: 8, desde: '' });
export const SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
export const APP_URL = (env: Env) => (env.APP_URL ?? 'https://formas-crm.rodrigo-mateus.workers.dev').replace(/\/$/, '');
const ART = -3 * 3600_000;   // Buenos Aires
const PATHS: Record<string, string> = { contact: 'contacts', company: 'companies', deal: 'deals', order: 'orders' };

export async function avisosConfig(env: Env): Promise<AvisosConfig> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'avisos'").first<{ value: string }>();
  const { users: _lista, ...cfg } = { ...DEFAULT_AVISOS(), ...(row ? JSON.parse(row.value) : {}) } as AvisosConfig & { users?: unknown };
  return cfg;
}

// Se anota cuando una persona le asigna algo a otra desde la pantalla o desde Claude (no lo que mueven las integraciones).
export async function avisarAsignacion(db: D1Database, ctx: Ctx, to: number | null | undefined, ref: { recordId?: number; activityId?: number }) {
  if (!to || to === ctx.user.id || !['crm', 'mcp'].includes(ctx.source)) return;
  await db.prepare('INSERT INTO avisos (user_id, kind, record_id, activity_id, by_user) VALUES (?, ?, ?, ?, ?)')
    .bind(to, ref.activityId ? 'tarea' : 'registro', ref.recordId ?? null, ref.activityId ?? null, ctx.user.id).run();
}

// Producción sin ClickUp (pedido de Rodrigo del 07/12/2026): lo que mandaban las automatizaciones de ClickUp, ahora desde
// el Hub, a cada vendedor del pedido (el dueño del pedido y el de cada negocio vinculado). `pdv_completo`: todos los
// artículos están listos para entregar («artículos completos»). `pdv_entregado`: se entregó completo («entregas
// completadas»). Llega como notificación en el Hub y, a quien tiene «Avisos por mail», por mail.
export async function avisarVendedoresPdv(db: D1Database, recordId: number, kind: 'pdv_completo' | 'pdv_entregado', detalle: string) {
  const { results } = await db.prepare(`SELECT DISTINCT u.id FROM users u WHERE u.active = 1 AND u.deleted_at IS NULL AND u.id IN (
      SELECT json_extract(r.props, '$.owner_id') FROM records r WHERE r.id = ?1
      UNION SELECT json_extract(d.props, '$.owner_id') FROM associations x JOIN records d ON d.id = x.to_id AND d.archived = 0 AND d.object_type = 'deal' WHERE x.from_id = ?1
      UNION SELECT json_extract(d.props, '$.owner_id') FROM associations x JOIN records d ON d.id = x.from_id AND d.archived = 0 AND d.object_type = 'deal' WHERE x.to_id = ?1)`)
    .bind(recordId).all<{ id: number }>();
  // Una sola vez por pedido y tipo (si el pedido vuelve atrás y otra vez adelante, no se repite).
  const ya = new Set((await db.prepare('SELECT user_id FROM avisos WHERE record_id = ? AND kind = ?').bind(recordId, kind).all<{ user_id: number }>()).results.map((r) => r.user_id));
  const nuevos = results.filter((r) => !ya.has(r.id));
  if (!nuevos.length) return 0;
  await db.batch(nuevos.map((u) => db.prepare('INSERT INTO avisos (user_id, kind, record_id, by_user, detalle) VALUES (?, ?, ?, NULL, ?)').bind(u.id, kind, recordId, detalle.slice(0, 300))));
  return nuevos.length;
}

// ---------- Envío ----------

function mimeB64(s: string) {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/.{76}/g, '$&\r\n');
}

// `responde`: el Message-ID del mail que se contesta (va en In-Reply-To y References, así queda en el mismo hilo).
export function armarMail(from: string, to: string, subject: string, text: string, html: string, fromName = EMPRESA.hub, messageId?: string, responde?: string, encabezados: string[] = []) {
  const boundary = `fcrm${Date.now().toString(36)}`;
  const enc = (s: string) => `=?UTF-8?B?${mimeB64(s).replace(/\r\n/g, '')}?=`;
  return [
    `From: ${enc(fromName)} <${from}>`, `To: <${to}>`, `Subject: ${enc(subject)}`, ...(messageId ? [`Message-ID: ${messageId}`] : []),
    ...(responde ? [`In-Reply-To: ${responde}`, `References: ${responde}`] : []), ...encabezados, 'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`, '',
    `--${boundary}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', mimeB64(text),
    `--${boundary}`, 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', mimeB64(html),
    `--${boundary}--`, '',
  ].join('\r\n');
}

export async function enviar(env: Env, cfg: AvisosConfig, to: string, subject: string, text: string, html: string, b: Budget) {
  const from = cfg.desde || to;
  b.take();
  b.take();
  await mandarPorGmail(env, from, to, subject, text, html);
}

// Un mail desde la casilla `from` (del dominio), con la cuenta de servicio. Lo usan los avisos y las pruebas de las campañas.
export async function mandarPorGmail(env: Env, from: string, to: string, subject: string, text: string, html: string, fromName?: string, messageId?: string,
  hilo?: { id: string; message_id: string }) {
  const token = await serviceToken(env, from, SEND_SCOPE);
  const api = env.GMAIL_API_URL ?? 'https://gmail.googleapis.com';
  const res = await fetch(`${api}/gmail/v1/users/me/messages/send`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ raw: b64url(armarMail(from, to, subject, text, html, fromName, messageId, hilo?.message_id)), ...(hilo ? { threadId: hilo.id } : {}) }),
  });
  if (!res.ok) throw new Error(`Gmail no mandó el mail a ${to}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
}

const recorte = (s: string, n = 200) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
export const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));
const fecha = (iso: string | null) => (iso ? new Date(Date.parse(iso) + ART).toISOString().slice(0, 10).split('-').reverse().slice(0, 2).join('/') : '');

// ---------- Mail de cambios de entrega ----------
// Pedido de Rodrigo (15/12/2026): cuando Logística o Producción cambian la fecha real de entrega, o la entrega se divide o
// sale una parte, el comercial y su back office reciben un mail que lo dice bien claro: de qué día a qué día pasó, quién lo
// cambió y dónde; o qué sale (o salió) y cuándo va el resto. Un bloque por pedido, con el link al pedido. Los datos vienen
// en `avisos.datos` (entregaReal.ts y cronograma.ts); un aviso viejo sin datos muestra su texto.
interface FilaEntrega { kind: string; record_id: number | null; rec_name: string | null; by_name: string | null; detalle: string | null; datos: string | null }
type ParteMail = { nombre?: string; items?: string; fecha?: string | null; productos?: Array<{ nombre: string; cantidad: number }> };
const DIAS_MAIL = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const diaMail = (d: string | null | undefined) => (d ? `${DIAS_MAIL[new Date(`${d.slice(0, 10)}T12:00:00Z`).getUTCDay()]} ${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}` : 'sin fecha');
const diaMailCorto = (d: string | null | undefined) => (d ? diaMail(d).replace(/^(\S{3})\S*/, '$1') : 'sin fecha');

// Cómo se ven los mails de entregas (rediseño del 22/12/2026, pedido de Rodrigo): sin tarjetas ni bordes de color. Ordenan la
// letra y el espacio, con una línea fina entre pedidos; el azul de Formas es solo para los links y el rojo, solo para el dato
// que falta. Los colores van en cada etiqueta (Gmail) y las clases los cambian en modo oscuro donde el correo lo permite
// (Apple Mail, Outlook); la app de Gmail los oscurece sola.
const mayuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const LETRA = "font-family:Poppins,'Helvetica Neue',Helvetica,Arial,sans-serif";
export const gris = (t: string) => `<span class="gris" style="color:#5b5f7a">${esc(t)}</span>`;
const antesMail = (t: string) => `<span class="gris" style="color:#5b5f7a;text-decoration:line-through">${esc(t)}</span>`;
export const fuerte = (t: string) => `<span style="font-weight:600">${esc(t)}</span>`;
export const renglon = (k: string, v: string) => `<tr><td class="gris dato" width="152" style="width:152px;padding:3px 16px 3px 0;color:#5b5f7a;vertical-align:top">${esc(k)}</td><td style="padding:3px 0;vertical-align:top">${v}</td></tr>`;
export const tabla = (html: string) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;margin-top:10px;font-size:14px;line-height:21px">${html}</table>`;
export const seccion = (html: string) => `<div class="linea" style="border-top:1px solid #dfe2eb;padding:20px 0 22px">${html}</div>`;
export const tituloMail = (t: string) => `<p style="margin:0;font-size:18px;line-height:25px;font-weight:600">${esc(t)}</p>`;
// El pedido, con el PDV y el cliente si su nombre no los dice.
const pedidoMail = (pedido: string, extra: string, chico: boolean) => `<p style="margin:0${chico ? ' 0 3px' : ''};font-size:${chico ? 14 : 16}px;line-height:${chico ? 21 : 23}px${chico ? '' : ';font-weight:600'}">${chico ? gris([pedido, extra].filter(Boolean).join(' · ')) : `${esc(pedido)}${extra ? ` <span class="gris" style="color:#5b5f7a;font-weight:400">· ${esc(extra)}</span>` : ''}`}</p>`;
export const documentoMail = (intro: string, html: string, pie = '') => `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
<style>@media (max-width:480px){.dato{width:120px!important}}@media (prefers-color-scheme: dark){.fondo{background:#14162b!important}.tinta{color:#eef0ff!important}.gris{color:#b6badb!important}.link{color:#a9b0ff!important}.falta{color:#ff9c95!important}.linea{border-color:#2a2d4a!important}.hueco{background:#1c1f3a!important}}</style></head>
<body class="fondo" style="margin:0;padding:0;background:#ffffff"><div class="tinta" style="max-width:560px;margin:0 auto;padding:24px 20px;${LETRA};font-size:14px;line-height:22px;color:#12143a">
<p style="margin:0 0 24px">${esc(intro)}</p>${html}
<p class="linea gris" style="margin:0;padding-top:16px;border-top:1px solid #dfe2eb;color:#5b5f7a;font-size:12px;line-height:18px">${pie}Aviso automático de ${EMPRESA.hub}.</p></div></body></html>`;

// Los demás avisos y el resumen de tareas: un título por tema y, abajo, cada aviso con su link y lo que pasó. El que es de un
// pedido lleva además el link al PDV y sus productos (pdvMail.ts). Con muchos PDV en el mismo mail, los productos van en un
// renglón corrido, y los de un PDV que ya salió más arriba no se repiten.
// El título ya dice qué PDV y de quién: el detalle no lo repite.
function sinRepetir(titulo: string, detalle: string) {
  const dichos = titulo.split(' · '), partes = detalle.split(' · ');
  while (partes.length > 1 && dichos.includes(partes[0])) partes.shift();
  return partes.join(' · ');
}
interface Linea { titulo: string; detalle: string; url: string; pdvs?: PdvDeAviso[]; parte?: ParteDePdv | null }
function cuerpo(env: Env, intro: string, grupos: Array<[string, Linea[]]>) {
  const app = APP_URL(env), vistos = new Set<number>();
  const compacto = new Set(grupos.flatMap(([, ls]) => ls.flatMap((l) => (l.pdvs ?? []).map((p) => p.id)))).size > MAX_EN_LISTA;
  const partes = grupos.map(([h, ls]) => ({ h, ls: ls.map((l) => {
    const detalle = sinRepetir(l.titulo, l.detalle);
    const bs = (l.pdvs ?? []).map((p) => {
      const b = bloquePdv(app, p, { parte: l.parte, compacto, repetido: vistos.has(p.id) });
      if (!l.parte) vistos.add(p.id);
      return b;
    });
    return {
      text: [`• ${l.titulo}${detalle ? ` · ${detalle}` : ''}`, `  ${l.url}`, ...bs.flatMap((b) => b.text.map((t) => `  ${t}`))],
      html: `<p style="margin:0"><a class="link" href="${esc(l.url)}" style="color:#000085;font-weight:600;text-decoration:underline;text-underline-offset:3px">${esc(l.titulo)}</a></p>${detalle ? `<p style="margin:2px 0 0">${esc(mayuscula(detalle))}</p>` : ''}${bs.map((b) => b.html).join('')}`,
    };
  }) }));
  const text = [intro, '', ...partes.flatMap(({ h, ls }) => [h, ...ls.flatMap((l) => l.text), '']), `Abrí ${EMPRESA.hub}: ${app}/tasks`].join('\n');
  const html = documentoMail(intro, partes.map(({ h, ls }) => seccion(tituloMail(h) + ls.map((l) => `<div style="margin-top:14px">${l.html}</div>`).join(''))).join(''),
    `<a class="link" href="${esc(`${app}/tasks`)}" style="color:#000085">Abrir mis tareas en ${EMPRESA.hub}</a><br>`);
  return { text, html };
}

// La dirección, quién recibe y el horario de una entrega (pedido de Rodrigo del 21/12/2026): siempre los tres renglones, y si
// alguno no está cargado lo dice, así el comercial lo ve y lo carga a tiempo.
const miles = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
// Los productos de la entrega: miniatura, nombre y cantidad. Al que no tiene foto le queda el lugar vacío, para que los nombres
// sigan alineados; si ninguno tiene, van sin la columna de fotos.
function productosMail(e: Pick<DatosEntrega, 'productos'>, fotos: Map<string, string>) {
  const ps = e.productos ?? [], { ver, mas } = primeros(ps);   // el resto se cuenta: están todos en el pedido
  if (!ps.length) return '';
  const url = (f: string | null) => (f ? fotos.get(f) : undefined);
  const conFoto = ver.some((p) => url(p.foto));
  const filas = ver.map((p) => {
    const u = url(p.foto);
    const img = u ? `<img src="${esc(u)}" width="52" alt="" style="display:block;width:52px;height:auto;border:0">` : '';
    return `<tr>${conFoto ? `<td class="${u ? '' : 'hueco'}" width="52" height="52" align="center" style="width:52px;height:52px;vertical-align:middle;background:${u ? '#ffffff' : '#f1f2f6'}">${img}</td><td width="14" style="width:14px"></td>` : ''}`
      + `<td style="padding:${conFoto ? 0 : 3}px 0;vertical-align:middle">${esc(p.nombre)}${p.cantidad == null && !p.nota ? '' : `<br>${gris([p.cantidad == null ? '' : `${miles(p.cantidad)} ${p.cantidad === 1 ? 'unidad' : 'unidades'}`, p.nota].filter(Boolean).join(' · '))}`}</td></tr>`;
  });
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;margin-top:12px;font-size:14px;line-height:20px">${filas.join(conFoto ? '<tr><td height="10" style="height:10px;line-height:10px;font-size:0">&nbsp;</td></tr>' : '')}</table>`
    + (mas ? `<p style="margin:10px 0 0">${gris(masProductos(mas))}</p>` : '');
}
// Los productos de un cambio, con su nota (el día en que quedó cada uno).
const itemsMail = (xs: ItemCambio[], nota: (x: ItemCambio) => string | undefined, fotos: Map<string, string>) =>
  productosMail({ productos: xs.map((x) => ({ nombre: `${x.nombre}${x.sitio ? ` · ${x.sitio}` : ''}`, cantidad: x.cantidad, foto: x.foto ?? null, nota: [x.sin_logo && VA_SIN_LOGO.toLowerCase(), nota(x)].filter(Boolean).join(' · ') || undefined })) }, fotos);
// Los mismos en la versión de texto, uno por renglón.
const itemsTexto = (xs: ItemCambio[], linea: (x: ItemCambio) => string, sangria = '    ') => { const { ver, mas } = primeros(xs); return [...ver.map((x) => `${sangria}${linea(x)}`), ...(mas ? [`${sangria}${masProductos(mas)}`] : [])]; };
const subtituloMail = (t: string) => `<p style="margin:18px 0 0;font-weight:600">${esc(t)}</p>`;
function datosEntrega(e: DatosEntrega, conQue: boolean, fotos: Map<string, string>): { text: string[]; html: string } {
  const filas: Array<[string, string, string]> = [];   // el renglón, el texto y su html
  const poner = (k: string, v: string | null, vacio: string, nota?: string | null) => filas.push(v ? [k, `${v}${nota ? ` (${nota})` : ''}`, `${esc(v)}${nota ? ` ${gris(`(${nota})`)}` : ''}`]
    : [k, `${vacio} ⚠`, `<span class="falta" style="color:#b3261e">${esc(vacio)}</span>`]);
  const prods = productosMail(e, fotos), que = `  Qué va: ${enLinea(e.items) || '—'}`;
  if (e.soloProductos) return { text: [que], html: prods };
  if (conQue && !prods) poner('Qué va', enLinea(e.items) || '—', '');
  if (e.sitio) poner('Lugar', e.sitio, '');
  if (e.retira) poner('Entrega', `Lo retira el cliente en ${EMPRESA.nombre}: ${e.retira}`, '');
  else {
    if (e.expreso) poner('Va por expreso', e.expreso, '');
    poner('Dirección de entrega', e.direccion, 'Sin dirección de entrega cargada', e.origen ? `${e.origen}, sin confirmar en el pedido` : null);
    poner('Contacto', e.contacto, 'Sin contacto de entrega cargado');
    if (!e.expreso) poner('Horario de atención', e.horario, 'Sin horario cargado');
    if (e.aclaraciones) poner('Aclaraciones', e.aclaraciones, '');
    if (e.hora) poner('Hora de entrega', e.hora, '');
  }
  return { text: [...(prods ? [que] : []), ...filas.map(([k, t]) => `  ${k}: ${t}`)], html: prods + tabla(filas.map(([k, , h]) => renglon(k, h)).join('')) };
}
// El mail de las 16: lo que se entrega dentro de dos días hábiles, un bloque por pedido. Un aviso sin datos (de antes de
// este cambio) muestra su texto.
interface DatosManana { fecha: string; npdv: string | null; cliente: string | null; faltaba?: boolean; de?: string | null; entregas: DatosEntrega[] }
const fotosDeItems = (datos: string | null) => { try { const d = datos ? JSON.parse(datos) as { items?: ItemCambio[]; resto?: ItemCambio[] } : null; return [...(d?.items ?? []), ...(d?.resto ?? [])].map((x) => x.foto ?? null); } catch { return []; } };
const entregasDelAviso = (datos: string | null) => { try { return (datos ? (JSON.parse(datos) as DatosManana).entregas : null) ?? []; } catch { return []; } };
export function mailProximas(env: Env, nombre: string, rows: FilaEntrega[], fotos = new Map<string, string>(), pdvs = new Map<number, PdvDeAviso>()) {
  let conFaltas = 0;
  const dias = new Set<string>();
  const bloques = rows.map((r) => {
    let d: DatosManana | null = null;
    try { d = r.datos ? JSON.parse(r.datos) as DatosManana : null; } catch { /* sin datos */ }
    const url = urlPdv(APP_URL(env), r.record_id), pedido = r.rec_name || 'Pedido', pdv = pdvs.get(r.record_id ?? -1);
    const ver = verPdv(d?.npdv ?? pdv?.npdv), todo = pdv ? bloquePdv(APP_URL(env), pdv, { link: false }) : { text: [], html: '' };
    if (!d?.entregas) return { fecha: '', text: [pedido, `  ${r.detalle ?? ''}`, ...todo.text.map((t) => `  ${t}`), `  ${ver}: ${url}`], html: seccion(`${pedidoMail(pedido, '', false)}<p style="margin:6px 0 0">${esc(r.detalle ?? '')}</p>${todo.html}${linkMail(url, ver)}`) };
    dias.add(d.fecha);
    const extra = [d.npdv ? `PDV ${d.npdv}` : null, d.cliente].filter((x): x is string => !!x && !pedido.toLowerCase().includes(x.toLowerCase())).join(' · ');
    const falta = [...new Set(d.entregas.flatMap(faltaDe))];
    if (falta.length) conFaltas++;
    const titulo = `Se entrega el ${diaMail(d.fecha)}${d.faltaba ? ': es lo que había faltado del pedido' : ''}`;
    const partes = d.entregas.map((e) => datosEntrega(e, true, fotos));
    const cargar = falta.length ? `Cargar ${enLista(falta)} en el ${ver.replace(/^Ver el /, '')}` : ver;
    if (!d.entregas.some((e) => e.items.length)) partes.push(todo);   // no se sabe qué sale: qué lleva el PDV
    return {
      text: [`${pedido}${extra ? ` (${extra})` : ''}${d.de ? ` · de ${d.de}` : ''}`, `  ${titulo}`, ...partes.flatMap((p, i) => [...(i ? ['  —'] : []), ...p.text]), `  ${cargar}: ${url}`],
      fecha: d.fecha,
      html: seccion(pedidoMail(pedido, [extra, d.de ? `de ${d.de}` : ''].filter(Boolean).join(' · '), false) + (d.faltaba ? `<p style="margin:2px 0 0">${gris('Es lo que había faltado del pedido.')}</p>` : '')
        + partes.map((p) => p.html).join('') + linkMail(url, cargar)),
    };
  });
  const cuando = dias.size === 1 ? `el ${diaMail([...dias][0])}` : 'en los próximos días hábiles';
  const intro = `Hola ${nombre}, ${rows.length === 1 ? 'este pedido se entrega' : `estos ${rows.length} pedidos se entregan`} ${cuando}. `
    + (conFaltas ? `${rows.length === 1 ? 'Le faltan datos' : conFaltas === 1 ? 'A uno le faltan datos' : `A ${conFaltas} les faltan datos`} para la entrega: cargalos en el pedido, para que no vayan y nadie atienda.` : 'Revisá que los datos estén bien. Si algo cambió, avisale a Logística.')
    + ' Si después cambia algo en el cronograma, te avisamos.';
  const subject = (rows.length === 1 ? `Próxima entrega: ${rows[0].rec_name ?? 'un pedido'} · ${dias.size ? diaMailCorto([...dias][0]) : ''}` : `Próximas entregas: ${rows.length} pedidos ${cuando}`).replace(/ · $/, '')
    + (conFaltas ? ` (${rows.length === 1 ? 'faltan datos' : `a ${conFaltas} ${conFaltas === 1 ? 'le' : 'les'} faltan datos`})` : '');
  return { subject: subject.slice(0, 180), text: [intro, '', ...bloques.flatMap((b) => [...b.text, '']), `Aviso automático de ${EMPRESA.hub}.`].join('\n'), html: documentoMail(intro,
    // Un título por día y, abajo, sus pedidos.
    [...new Set(bloques.map((b) => b.fecha))].map((f, i) => (f ? `<p style="margin:${i ? 20 : 0}px 0 14px;font-size:22px;line-height:29px;font-weight:600">${esc(mayuscula(diaMail(f)))}</p>` : '') + bloques.filter((b) => b.fecha === f).map((b) => b.html).join('')).join('')) };
}

export function mailEntregas(env: Env, nombre: string, rows: FilaEntrega[], entregas: DatosEntrega[][] = [], fotos = new Map<string, string>(), pdvs = new Map<number, PdvDeAviso>()) {
  const leer = (r: FilaEntrega) => { try { return r.datos ? JSON.parse(r.datos) as Record<string, any> : null; } catch { return null; } };
  const url = (r: FilaEntrega) => urlPdv(APP_URL(env), r.record_id);
  // Lo que lleva una parte: los productos con su cantidad (un aviso de antes del 28/12/2026 trae solo el texto).
  const lleva = (p?: ParteMail) => (p?.productos?.length ? enLinea(p.productos.map((x) => `${miles(x.cantidad)} ${x.nombre}`)) : p?.items);
  const bloques: Array<{ text: string[]; html: string }> = rows.map((r, i) => {
    const d = leer(r);
    const pedido = r.rec_name || 'Pedido';
    // El PDV y el cliente, si el nombre del pedido no los dice ya.
    const extra = [d?.npdv ? `PDV ${d.npdv}` : null, d?.cliente].filter((x): x is string => !!x && !pedido.toLowerCase().includes(String(x).toLowerCase())).join(' · ');
    const t: string[] = [pedido + (extra ? ` (${extra})` : '')];
    let h = '';
    const res = r.kind === 'entrega_fecha' ? resumirCambio(d?.items) : null;
    let dijo = false;       // el bloque ya dice qué productos son; si no, va lo que lleva el PDV
    let conResto = false;   // el bloque ya muestra los productos, uno por uno
    if (r.kind === 'entrega_fecha' && d && res && (res.parcial || !res.juntos)) {
      // Cambió una parte del pedido (o cada producto a su día): cuál, de qué día a qué día, y cómo quedaron los demás.
      conResto = dijo = true;
      const [m] = res.movidos;
      t.push(res.titulo.toUpperCase(), ...itemsTexto(res.movidos, lineaMovido, '  '));
      if (r.by_name || d.por) t.push(`  Lo cambió: ${[r.by_name, d.por].filter(Boolean).join(', ')}`);
      if (d.pactada) t.push(`  Fecha pactada con el cliente: ${diaMail(d.pactada)}`);
      if (res.resto.length) t.push(`  ${res.restoTitulo}:`, ...itemsTexto(res.resto, lineaItem));
      h = tituloMail(res.titulo) + itemsMail(res.movidos, res.juntos ? () => undefined : (x) => pasoDe(x.antes, x.ahora), fotos)
        + tabla((res.juntos && m.antes ? renglon('Antes', antesMail(diaMail(m.antes))) : '') + (res.juntos ? renglon('Ahora', fuerte(m.ahora ? diaMail(m.ahora) : 'sin fecha')) : '')
          + (r.by_name || d.por ? renglon('Lo cambió', esc([r.by_name, d.por].filter(Boolean).join(', '))) : '')
          + (d.pactada ? renglon('Pactada con el cliente', esc(diaMail(d.pactada))) : ''))
        + (res.resto.length ? subtituloMail(res.restoTitulo) + itemsMail(res.resto, estadoItem, fotos) : '');
    } else if (r.kind === 'entrega_fecha' && d) {
      const titulo = res?.titulo ?? (d.antes && d.despues ? `La entrega pasó del ${diaMail(d.antes)} al ${diaMail(d.despues)}`
        : d.despues ? `La entrega quedó para el ${diaMail(d.despues)}` : `La entrega quedó sin fecha (era el ${diaMail(d.antes)})`);
      // Con los artículos a la vista, el día es el de ellos.
      if (res) { d.antes = res.movidos[0].antes; d.despues = res.movidos[0].ahora; }
      t.push(titulo.toUpperCase());
      if (d.antes) t.push(`  Antes: ${diaMail(d.antes)}`);
      t.push(`  Ahora: ${d.despues ? diaMail(d.despues) : 'sin fecha'}`);
      if (r.by_name || d.por) t.push(`  Lo cambió: ${[r.by_name, d.por].filter(Boolean).join(', ')}`);
      if (d.pactada) t.push(`  Fecha pactada con el cliente: ${diaMail(d.pactada)}`);
      h = tituloMail(titulo) + tabla((d.antes ? renglon('Antes', antesMail(diaMail(d.antes))) : '')
        + renglon('Ahora', fuerte(d.despues ? diaMail(d.despues) : 'sin fecha'))
        + (r.by_name || d.por ? renglon('Lo cambió', esc([r.by_name, d.por].filter(Boolean).join(', '))) : '')
        + (d.pactada ? renglon('Pactada con el cliente', esc(diaMail(d.pactada))) : ''));
    } else if (r.kind === 'entrega_cambio' && d) {
      // Cambió algo de una entrega que ya se había avisado (avisosEntrega.ts): cada cambio en un renglón.
      const cs = (d.cambios ?? []) as LineaCambio[];
      const fechas = [...new Set(cs.map((c) => c.de ?? c.a ?? c.fecha).filter(Boolean))] as string[];
      const nueva = cs.every((c) => c.que === 'suma') && fechas.length === 1;
      const titulo = nueva ? `Se sumó a la entrega del ${diaMail(fechas[0])}${d.faltaba ? ': es lo que había faltado del pedido' : ''}` : `Cambió la entrega del ${fechas.map((f) => diaMail(f)).join(' y del ')}`;
      const ls = nueva ? cs.map((c) => enLinea(c.items ?? [])) : cs.map(textoCambio);
      dijo = cs.some((c) => c.que !== 'cantidad' && c.items?.length);
      t.push(titulo.toUpperCase(), ...ls.map((l) => `  ${l}`));
      if (r.by_name) t.push(`  Lo cambió: ${r.by_name}`);
      h = tituloMail(titulo) + (nueva && entregas[i]?.length ? [] : ls).map((l) => `<p style="margin:6px 0 0">${esc(l)}</p>`).join('') + (r.by_name ? `<p style="margin:6px 0 0">${gris(`Lo cambió ${r.by_name}`)}</p>` : '');
    } else if (r.kind === 'entrega_parte' && d?.tipo === 'dividida') {
      const [a, b] = (d.partes ?? []) as ParteMail[];
      dijo = !!lleva(a) && !!lleva(b);
      const titulo = `La entrega se dividió en dos: una parte el ${diaMail(a?.fecha)} y el resto el ${diaMail(b?.fecha)}`;
      t.push(titulo.toUpperCase(), `  ${diaMail(a?.fecha)}: ${lleva(a) || '—'}`, `  ${diaMail(b?.fecha)} (el resto): ${lleva(b) || '—'}`);
      if (d.motivo) t.push(`  Motivo: ${d.motivo}`);
      if (r.by_name) t.push(`  La dividió: ${r.by_name}`);
      h = tituloMail(titulo) + tabla((new Set((entregas[i] ?? []).map((e) => e.fecha)).size > 1 ? '' : renglon(diaMail(a?.fecha), esc(lleva(a) || '—')) + renglon(`${diaMail(b?.fecha)} (el resto)`, fuerte(lleva(b) || '—')))
        + (d.motivo ? renglon('Motivo', esc(d.motivo)) : '') + (r.by_name ? renglon('La dividió', esc(r.by_name)) : ''));
    } else if (r.kind === 'entrega_parte' && d?.tipo === 'salio') {
      const salieron = (d.salieron ?? []) as ParteMail[], faltan = (d.faltan ?? []) as ParteMail[];
      dijo = [...salieron, ...faltan].every((x) => !!lleva(x));
      const prox = faltan.map((f) => f.fecha).filter(Boolean).sort()[0];
      const titulo = `Se entregó una parte; el resto va ${prox ? `el ${diaMail(prox)}` : 'cuando Logística le ponga día'}`;
      t.push(titulo.toUpperCase(), ...salieron.map((x) => `  Se entregó: ${lleva(x) || x.nombre}`), ...faltan.map((x) => `  Falta: ${lleva(x) || x.nombre} · ${x.fecha ? diaMail(x.fecha) : 'sin fecha todavía'}`));
      h = tituloMail(titulo) + tabla(salieron.map((x) => renglon(`Se entregó${x.fecha ? ` (${diaMailCorto(x.fecha)})` : ''}`, esc(lleva(x) || x.nombre || '—'))).join('')
        + faltan.map((x) => renglon('Falta', `${fuerte(lleva(x) || x.nombre || '—')} · ${esc(x.fecha ? diaMail(x.fecha) : 'sin fecha todavía')}`)).join(''));
    } else if ((r.kind === 'entrega_colgada' || r.kind === 'entrega_colgada_sigue') && d) {
      // La entrega quedó colgada (sin día) o sigue así: qué día tenía, por qué, desde cuándo y quién la colgó.
      const sigue = r.kind === 'entrega_colgada_sigue';
      const todos = (d.items ?? []) as ItemCambio[], colg = agruparItems(todos.filter((x) => x.colgado && !x.entregado)), resto = agruparItems(todos.filter((x) => !x.colgado || x.entregado));
      // Quedó colgada una parte: cuál, y los demás con su día.
      const parte = dijo = colg.length > 0 && resto.some((x) => !x.entregado);
      const cual = !parte ? 'La entrega' : colg.length === 1 ? `La entrega de ${colg[0].nombre.split(' - ')[0]}` : `La entrega de ${colg.length} productos`;
      const titulo = sigue ? `${cual} sigue colgada, sin día, hace ${d.dias === 1 ? '1 día' : `${d.dias} días`} (${d.habiles} hábiles)`
        : `${parte ? `${cual}, del ${diaMail(d.fecha)},` : `La entrega del ${diaMail(d.fecha)}`} quedó colgada: no tiene día en el Cronograma`;
      t.push(titulo.toUpperCase(), `  Tenía día: ${diaMail(d.fecha)}`, `  Motivo: ${d.motivo ?? '—'}`);
      if (r.by_name) t.push(`  La colgó: ${r.by_name}`);
      if (d.pactada) t.push(`  Fecha pactada con el cliente: ${diaMail(d.pactada)}`);
      if (d.listo) t.push('  Ya se destrabó: Logística la puede reprogramar.');
      if (parte) t.push('  Quedó colgado:', ...itemsTexto(colg, lineaItem), '  El resto del pedido sigue igual:', ...itemsTexto(resto, lineaItem));
      h = tituloMail(titulo) + (parte ? itemsMail(colg, () => undefined, fotos) : '') + tabla(renglon('Tenía día', antesMail(diaMail(d.fecha)))
        + renglon('Ahora', fuerte('sin día (colgada)'))
        + renglon('Motivo', esc(d.motivo ?? '—'))
        + (r.by_name ? renglon('La colgó', esc(r.by_name)) : '')
        + (d.pactada ? renglon('Pactada con el cliente', esc(diaMail(d.pactada))) : '')
        + (d.listo ? renglon('Estado', 'ya se destrabó: Logística la puede reprogramar') : ''))
        + (parte ? subtituloMail('El resto del pedido sigue igual') + itemsMail(resto, estadoItem, fotos) : '');
    } else {
      t.push(`  ${r.detalle ?? ''}${r.by_name ? ` · ${r.by_name}` : ''}`);
      h = `<p style="margin:0">${esc(r.detalle ?? '')}${r.by_name ? ` ${gris(`· ${r.by_name}`)}` : ''}</p>`;
    }
    // Si la entrega queda en un día que ya se avisó, a dónde va y quién recibe: nadie más se lo va a recordar.
    for (const e0 of entregas[i] ?? []) {
      if (conResto && e0.soloProductos) continue;
      const e = conResto ? { ...e0, productos: [] } : e0;
      const x = datosEntrega(e, false, fotos);
      if (!x.html) continue;
      const que = e.soloProductos ? `Qué va el ${diaMail(e.fecha)}` : `Cómo queda la entrega del ${diaMail(e.fecha)}`;
      t.push(`  ${que}:`, ...x.text.map((l) => `  ${l}`));
      h += `<p style="margin:16px 0 0;font-weight:600">${esc(que)}</p>${x.html}`;
    }
    // Un cambio después de las 16 que mueve productos: los que no se movieron, con su día.
    const quietos = agruparItems((r.kind === 'entrega_cambio' ? d?.resto ?? [] : []) as ItemCambio[]);
    if (quietos.some((x) => !x.entregado)) {
      t.push('  El resto del pedido sigue igual:', ...itemsTexto(quietos, lineaItem));
      h += subtituloMail('El resto del pedido sigue igual') + itemsMail(quietos, estadoItem, fotos);
    }
    const pdv = pdvs.get(r.record_id ?? -1), ver = verPdv(d?.npdv ?? pdv?.npdv);
    if (pdv && !dijo && !(entregas[i] ?? []).some((e) => e.items.length)) { const b = bloquePdv(APP_URL(env), pdv, { link: false }); t.push(...b.text.map((x) => `  ${x}`)); h += b.html; }
    t.push(`  ${ver}: ${url(r)}`);
    return { text: t, html: seccion(pedidoMail(pedido, extra, true) + h + linkMail(url(r), ver)) };
  });
  const r0 = rows[0], d0 = leer(r0);
  const res0 = rows.length === 1 && r0.kind === 'entrega_fecha' ? resumirCambio(d0?.items) : null;
  const unos = res0?.parcial ? (res0.productos === 1 ? 'un producto' : `${res0.productos} productos`) : null;
  const subject = rows.length > 1 ? `Cambios en la entrega de ${new Set(rows.map((r) => r.record_id)).size > 1 ? `${new Set(rows.map((r) => r.record_id)).size} pedidos` : (r0.rec_name ?? 'un pedido')}`
    : r0.kind === 'entrega_cambio' && d0 ? `${(d0.cambios as LineaCambio[] ?? []).every((c) => c.que === 'suma') ? 'Se sumó una entrega' : 'Cambió la entrega'} de ${r0.rec_name ?? 'un pedido'}`
      + `${[d0.cambios?.[0]?.a ?? d0.cambios?.[0]?.fecha].filter(Boolean).map((f) => `: ${diaMailCorto(f)}`).join('')}`
    : unos && res0 ? `Cambió la fecha de entrega de ${unos} de ${r0.rec_name ?? 'un pedido'}${res0.juntos ? `: ${res0.movidos[0].antes && res0.movidos[0].ahora ? `del ${diaMailCorto(res0.movidos[0].antes)} al ${diaMailCorto(res0.movidos[0].ahora)}` : res0.movidos[0].ahora ? `ahora el ${diaMailCorto(res0.movidos[0].ahora)}` : 'quedó sin fecha'}` : ''}`
    : r0.kind === 'entrega_fecha' && d0 ? (d0.antes && d0.despues ? `Cambió la fecha de entrega de ${r0.rec_name ?? 'un pedido'}: del ${diaMailCorto(d0.antes)} al ${diaMailCorto(d0.despues)}`
      : `Cambió la fecha de entrega de ${r0.rec_name ?? 'un pedido'}: ${d0.despues ? `ahora el ${diaMailCorto(d0.despues)}` : 'quedó sin fecha'}`)
    : r0.kind === 'entrega_parte' && d0?.tipo === 'dividida' ? `Se dividió la entrega de ${r0.rec_name ?? 'un pedido'}: el resto va el ${diaMailCorto(d0.partes?.[1]?.fecha)}`
    : r0.kind === 'entrega_parte' && d0?.tipo === 'salio' ? `Se entregó una parte de ${r0.rec_name ?? 'un pedido'}: falta el resto`
    : r0.kind === 'entrega_colgada' ? `Entrega colgada, sin día: ${r0.rec_name ?? 'un pedido'}${d0?.motivo ? ` (${d0.motivo})` : ''}`
    : r0.kind === 'entrega_colgada_sigue' ? `Sigue colgada${d0?.dias ? ` hace ${d0.dias} días` : ''}: la entrega de ${r0.rec_name ?? 'un pedido'}`
    : r0.kind === 'entrega_fecha' ? `Cambió la fecha de entrega: ${r0.rec_name ?? 'un pedido'}` : `Entrega en partes: ${r0.rec_name ?? 'un pedido'}`;
  const soloSigue = rows.every((r) => r.kind === 'entrega_colgada_sigue');
  const intro = soloSigue ? `Hola ${nombre}, ${rows.length === 1 ? 'la entrega de un pedido tuyo sigue colgada' : 'hay entregas de pedidos tuyos que siguen colgadas'}, sin día en el Cronograma. Fijate con Logística y, si hace falta, avisale al cliente.`
    : unos ? `Hola ${nombre}, cambió la entrega de ${unos} de un pedido tuyo. Si hace falta, avisale al cliente.`
    : `Hola ${nombre}, ${rows.length === 1 ? 'cambió la entrega de un pedido tuyo' : 'cambió la entrega de pedidos tuyos'}. Si hace falta, avisale al cliente.`;
  const text = [intro, '', ...bloques.flatMap((b) => [...b.text, '']), `Aviso automático de ${EMPRESA.hub}.`].join('\n');
  const html = documentoMail(intro, bloques.map((b) => b.html).join(''));
  return { subject: subject.slice(0, 180), text, html };
}

interface TareaRow { id: number; subject: string; due_at: string | null; rec_id: number | null; rec_type: string | null; rec_name: string | null }
const tareaUrl = (env: Env, t: TareaRow) => (t.rec_id ? `${APP_URL(env)}/${PATHS[t.rec_type!]}/${t.rec_id}` : `${APP_URL(env)}/tasks`);
const TAREA_SELECT = `SELECT a.id, a.subject, a.due_at,
  (SELECT r.id FROM activity_links l JOIN records r ON r.id = l.record_id WHERE l.activity_id = a.id ORDER BY r.object_type = 'company' DESC LIMIT 1) AS rec_id,
  (SELECT r.object_type FROM activity_links l JOIN records r ON r.id = l.record_id WHERE l.activity_id = a.id ORDER BY r.object_type = 'company' DESC LIMIT 1) AS rec_type,
  (SELECT r.name FROM activity_links l JOIN records r ON r.id = l.record_id WHERE l.activity_id = a.id ORDER BY r.object_type = 'company' DESC LIMIT 1) AS rec_name
  FROM activities a`;

// Los pedidos de esas tareas que esa persona puede ver, con sus productos. Si falla, el mail sale sin ellos.
const PDV_POR_TAREA = 3;
async function pedidosDeTareas(db: D1Database, tareas: number[]): Promise<Map<number, number[]>> {
  const out = new Map<number, number[]>();
  if (!tareas.length) return out;
  const { results } = await db.prepare(`SELECT l.activity_id AS tarea, r.id FROM activity_links l JOIN records r ON r.id = l.record_id AND r.object_type = 'order' AND r.archived = 0
    WHERE l.activity_id IN (SELECT value FROM json_each(?)) ORDER BY r.id DESC`).bind(JSON.stringify([...new Set(tareas)])).all<{ tarea: number; id: number }>();
  for (const r of results) { const xs = out.get(r.tarea) ?? []; if (xs.length < PDV_POR_TAREA) out.set(r.tarea, [...xs, r.id]); }
  return out;
}
async function pdvsDeTareas(db: D1Database, u: User, tareas: number[]): Promise<Map<number, PdvDeAviso[]>> {
  try {
    const de = await pedidosDeTareas(db, tareas);
    const pdvs = await pdvsParaAvisos(db, await idsVisibles(db, u, [...new Set([...de.values()].flat())]));
    return new Map([...de].map(([t, ids]) => [t, ids.map((id) => pdvs.get(id)).filter((x): x is PdvDeAviso => !!x)]));
  } catch (e) { console.error('avisos: productos de las tareas', (e as Error).message); return new Map(); }
}

// Resumen de la mañana: una vez por día hábil, desde la hora configurada (hora de Buenos Aires).
async function resumenes(env: Env, cfg: AvisosConfig, b: Budget, now: Date, force: boolean) {
  const db = env.DB;
  const local = new Date(now.getTime() + ART);
  const hoy = local.toISOString().slice(0, 10);
  const habil = local.getUTCDay() >= 1 && local.getUTCDay() <= 5;
  const estado = await db.prepare("SELECT value FROM settings WHERE key = 'avisos_resumen'").first<{ value: string }>();
  const st = estado ? JSON.parse(estado.value) as { fecha: string; listos: number[] } : { fecha: '', listos: [] };
  if (!force && (!habil || local.getUTCHours() < cfg.hora)) return { resumenes: 0 };
  const listos = st.fecha === hoy && !force ? st.listos : [];
  const finDelDia = new Date(Date.parse(`${hoy}T23:59:59.999Z`) - ART).toISOString();
  const { results: users } = await db.prepare('SELECT * FROM users WHERE active = 1 AND avisos_mail = 1 AND deleted_at IS NULL ORDER BY id').all<User>();
  // EOS (eosFalta.ts): el día hábil anterior a la reunión, lo que le falta a cada uno; ese día, los números que siguen vacíos.
  const eos = await paraAvisarHoy(db, now.getTime()).catch((e) => { console.error('avisos: eos', (e as Error).message); return []; });
  let n = 0;
  try {
    for (const u of users) {
      if (listos.includes(u.id)) continue;
      const inicioDelDia = new Date(Date.parse(`${hoy}T00:00:00Z`) - ART).toISOString();
      const abiertas = `${TAREA_SELECT} WHERE a.type = 'task' AND a.archived = 0 AND a.status != 'COMPLETED' AND a.owner_id = ?`;
      const { results: deHoy } = await db.prepare(`${abiertas} AND a.due_at >= ? AND a.due_at <= ? ORDER BY a.due_at LIMIT 30`)
        .bind(u.id, inicioDelDia, finDelDia).all<TareaRow>();
      // Vencidas: las más recientes primero (las de hace meses no ayudan a arrancar el día) y cuántas más hay.
      const { results: vencidas } = await db.prepare(`${abiertas} AND a.due_at < ? ORDER BY a.due_at DESC LIMIT 15`).bind(u.id, inicioDelDia).all<TareaRow>();
      const totalVencidas = vencidas.length < 15 ? vencidas.length
        : (await db.prepare(`SELECT COUNT(*) AS n FROM activities a WHERE a.type = 'task' AND a.archived = 0 AND a.status != 'COMPLETED' AND a.owner_id = ? AND a.due_at < ?`)
          .bind(u.id, inicioDelDia).first<{ n: number }>())!.n;
      // Lo que pasó a sus recordatorios y ya está entre las tareas de este mail no se repite.
      const yaEstan = new Set([...deHoy, ...vencidas].map((t) => t.id));
      const deEos = eos.filter((x) => x.user_id === u.id).map((x) => ({ ...x, filas: x.filas.filter((f) => !f.tarea_id || !yaEstan.has(f.tarea_id)) })).filter((x) => x.filas.length);
      const lineasEos = deEos.map((x): Linea => ({ titulo: `${x.equipo.nombre}, ${x.equipo.fecha === hoy ? 'hoy' : `el ${diaCorto(x.equipo.fecha)}`} a las ${x.equipo.hora}`, detalle: x.filas.slice(0, 6).map((f) => f.titulo).join(' · ') + (x.filas.length > 6 ? ` y ${x.filas.length - 6} más` : ''), url: `${APP_URL(env)}/?eos=1` }));
      if (deHoy.length || vencidas.length || deEos.length) {
        const pdvs = await pdvsDeTareas(db, u, [...deHoy, ...vencidas].map((t) => t.id));
        const linea = (t: TareaRow): Linea => ({ pdvs: pdvs.get(t.id), titulo: t.subject || 'Tarea', detalle: [t.rec_name, t.due_at && (t.due_at < inicioDelDia ? `venció el ${fecha(t.due_at)}` : '')].filter(Boolean).join(' · '), url: tareaUrl(env, t) });
        const partes = [deHoy.length && `${deHoy.length} para hoy`, totalVencidas && `${totalVencidas} vencida${totalVencidas > 1 ? 's' : ''}`].filter(Boolean).join(' y ');
        const asunto = partes ? `Tus tareas en ${EMPRESA.hub}: ${partes}` : `Para la reunión de EOS te falta: ${enPalabras(deEos.flatMap((x) => x.filas))}`;
        const masVencidas = totalVencidas > vencidas.length
          ? [{ titulo: `y ${totalVencidas - vencidas.length} vencidas más`, detalle: '', url: `${APP_URL(env)}/tasks` }] : [];
        const { text, html } = cuerpo(env, partes ? `Hola ${saludoDe(u)}, estas son tus tareas de hoy en ${EMPRESA.hub}.` : `Hola ${saludoDe(u)}, esto te falta para la reunión de EOS.`,
          [['Para hoy', deHoy.map(linea)], ['Vencidas', [...vencidas.map(linea), ...masVencidas]], ['Para la reunión de EOS', lineasEos]].filter(([, ls]) => ls.length) as Array<[string, Linea[]]>);
        await enviar(env, cfg, u.email, asunto, text, html, b);
        n++;
      }
      listos.push(u.id);
    }
  } finally {
    await db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('avisos_resumen', ?)").bind(JSON.stringify({ fecha: hoy, listos })).run();
  }
  return { resumenes: n };
}

// Los artículos del aviso, si es de una parte del pedido (cronograma.ts, parteColgada).
const parteDe = (datos: string | null) => { try { return (datos ? (JSON.parse(datos) as { parte?: ParteDePdv }).parte : null) ?? null; } catch { return null; } };

// Asignaciones pendientes: un mail por persona con todo lo que le asignaron desde la corrida anterior.
async function asignaciones(env: Env, cfg: AvisosConfig, b: Budget) {
  const db = env.DB;
  const { results } = await db.prepare(`SELECT v.id, v.user_id, v.kind, v.record_id, v.activity_id, v.document_id, v.nc_id, nc.record_id AS nc_pedido, CASE WHEN v.nc_id IS NOT NULL AND (nc.id IS NULL OR nc.deleted_at IS NOT NULL) THEN 1 END AS nc_borrada, v.created_at, u.email, u.name AS user_name, u.apodo AS user_apodo, u.avisos_mail,
      p.name AS by_name, r.name AS rec_name, r.object_type AS rec_type, a.subject AS act_subject, a.due_at AS act_due,
      json_extract(r.props, '$.estado_entrega') AS entrega, json_extract(r.props, '$.falta_entregar') AS falta,
      CASE WHEN m.borrado_at IS NULL THEN m.body END AS msg_body, m.interno AS msg_interno, ${equipoInternoSql('u')} AS u_equipo, v.detalle, CASE WHEN tc.borrado_at IS NULL THEN tc.body END AS com_body, v.datos
    FROM avisos v JOIN users u ON u.id = v.user_id AND u.active = 1 LEFT JOIN users p ON p.id = v.by_user
    LEFT JOIN records r ON r.id = v.record_id LEFT JOIN activities a ON a.id = v.activity_id LEFT JOIN mensajes m ON m.id = v.mensaje_id
    LEFT JOIN tarea_comentarios tc ON tc.id = v.comentario_id LEFT JOIN no_conformidades nc ON nc.id = v.nc_id
    WHERE v.sent_at IS NULL ORDER BY v.user_id, v.id LIMIT 200`).all<{ id: number; user_id: number; kind: string; nc_id: number | null; nc_pedido: number | null; nc_borrada: number | null; record_id: number | null; activity_id: number | null; document_id: number | null;
      created_at: string; email: string; user_name: string; user_apodo: string | null; avisos_mail: number; by_name: string | null; rec_name: string | null; rec_type: string | null; act_subject: string | null; act_due: string | null;
      entrega: string | null; falta: string | null; msg_body: string | null; msg_interno: number | null; u_equipo: number; detalle: string | null; com_body: string | null; datos: string | null }>();
  // Un mail por persona y grupo (grupoMail): los cambios de entrega no se pierden entre otras novedades.
  const porPersona = new Map<string, typeof results>();
  for (const r of results) { const k = `${r.user_id}|${grupoMail(r.kind)}`; porPersona.set(k, [...(porPersona.get(k) ?? []), r]); }
  const marcar = (ids: number[], error: string | null) => db.batch(ids.map((id) => db.prepare('UPDATE avisos SET sent_at = ?, error = ? WHERE id = ?').bind(new Date().toISOString(), error, id)));
  let n = 0;
  // Los pedidos de los avisos que salen por mail y sus productos, de una sola vez para todos (pdvMail.ts): el del aviso, el de la
  // no conformidad o los de la tarea.
  const salen = results.filter((r) => r.avisos_mail || r.kind === 'nc' || ENTREGAS_SIEMPRE.includes(r.kind));
  let deTareas = new Map<number, number[]>(), lleva = new Map<number, PdvDeAviso>();
  const pedidosDe = (r: (typeof results)[number]) => (r.rec_type === 'order' && r.record_id ? [r.record_id] : r.nc_pedido ? [r.nc_pedido] : r.kind.startsWith('tarea') ? deTareas.get(r.activity_id ?? -1) ?? [] : []);
  try {
    deTareas = await pedidosDeTareas(db, salen.filter((r) => r.kind.startsWith('tarea') && r.activity_id).map((r) => r.activity_id!));
    lleva = await pdvsParaAvisos(db, salen.flatMap(pedidosDe));
  } catch (e) { console.error('avisos: productos', (e as Error).message); }   // sin los productos, sale igual
  const personas = new Map((salen.length ? (await db.prepare('SELECT * FROM users WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify([...new Set(salen.map((r) => r.user_id))])).all<User>()).results : []).map((x) => [Number(x.id), x]));
  const entregasDia = new Map<string, Map<number, DatosEntrega[]>>();   // las entregas de cada día, una sola vez para todos
  for (const [, todas] of porPersona) {
    // Faltantes de entrega (remitos.ts): si el pedido ya se completó o se finalizó, no se avisa.
    const resueltas = todas.filter((r) => r.kind === 'entrega' && r.entrega !== 'parcial' && r.entrega !== 'diferencias').map((r) => r.id);
    if (resueltas.length) await marcar(resueltas, 'ya no falta nada');
    // Una mención en un mensaje que después se borró no se avisa.
    // Una mención interna a quien ya no es del equipo (le cambiaron el perfil) tampoco.
    const borradas = todas.filter((r) => (r.kind === 'mencion' && (r.msg_body == null || (r.msg_interno && !r.u_equipo))) || (r.kind === 'tarea_mencion' && r.com_body == null) || r.nc_borrada).map((r) => r.id);
    if (borradas.length) await marcar(borradas, 'mensaje borrado');
    resueltas.push(...borradas);
    // Solo a quien tiene «Avisos por mail» prendido (lo de los demás se marca y no sale). Las no conformidades salen igual
    // (ncAvisos.ts, como en Formas Studio: es como se entera el área).
    // Los de entregas al comercial (ENTREGAS_SIEMPRE), también.
    const fuera = todas.filter((r) => !r.avisos_mail && r.kind !== 'nc' && !ENTREGAS_SIEMPRE.includes(r.kind) && !resueltas.includes(r.id)).map((r) => r.id);
    if (fuera.length) await marcar(fuera, 'sin avisos por mail');
    let rows = todas.filter((r) => !resueltas.includes(r.id) && !fuera.includes(r.id));
    if (!rows.length) continue;
    // Los productos, solo de los pedidos que esa persona ve (a alguien lo pueden mencionar en uno que no): alcance.ts.
    const veo = await idsVisibles(db, personas.get(rows[0].user_id)!, [...new Set(rows.flatMap(pedidosDe))]);
    // Los cambios de entrega dicen qué producto cambió y cómo quedaron los demás (itemsEntrega.ts). Si falla, salen sin eso.
    if (rows.every((r) => CAMBIOS_ENTREGA.includes(r.kind))) {
      const x = await ponerItems(db, rows, fotosConPropias).catch((e) => { console.error('avisos: items', (e as Error).message); return { rows, callar: [] as number[] }; });
      if (x.callar.length) await marcar(x.callar, 'lo cuenta otro aviso del pedido, o volvió a como estaba');
      rows = x.rows;
      if (!rows.length) continue;
    }
    const ids = rows.map((r) => r.id);
    const u = rows[0];
    // Lo que no pudo salir en 3 días no se manda más (por ejemplo, si falta el permiso de Google).
    const viejos = rows.filter((r) => Date.now() - Date.parse(r.created_at) > 3 * 86_400_000).map((r) => r.id);
    if (viejos.length === rows.length) { await marcar(ids, 'vencido'); continue; }
    const esMencion = (k: string) => k === 'mencion' || k === 'tarea_mencion';
    // Documentos (documentosDerivar.ts): un cliente abrió, volvió a abrir o está leyendo en serio lo que le mandaron.
    const esDoc = (k: string) => k.startsWith('documento');
    const lineas = rows.map((r): Linea => esDoc(r.kind)
      ? { titulo: r.rec_name || 'Documento', detalle: `${r.kind === 'documento_fuerte' ? '🔥 ' : ''}${r.detalle ?? ''}${r.act_subject ? ' · tarea de seguimiento' : ''}`,
          url: r.activity_id ? `${APP_URL(env)}/tasks?tarea=${r.activity_id}` : `${APP_URL(env)}/documentos?doc=${r.document_id ?? ''}` }
      // Los seguimientos del día de las secuencias (secuenciasSeguir.ts): uno solo por persona.
      : r.kind === 'secuencia_seguir'
      ? { titulo: 'Interesados en tus secuencias', detalle: r.detalle ?? '', url: `${APP_URL(env)}/tasks` }
      : r.kind === 'tarea_mencion'
      ? { titulo: r.act_subject || 'Tarea', detalle: `${r.by_name ?? 'Alguien'}: «${recorte(textoPlano(r.com_body ?? ''))}»`, url: `${APP_URL(env)}/tasks?tarea=${r.activity_id}` }
      : r.kind === 'mencion'
      ? { titulo: r.rec_name || 'Conversación', detalle: `${r.msg_interno ? '🔒 Chat interno · ' : ''}${r.by_name ?? 'Alguien'}: «${recorte(textoPlano(r.msg_body ?? ''))}»`, url: r.record_id && r.rec_type ? `${APP_URL(env)}/${PATHS[r.rec_type]}/${r.record_id}?conversacion=1` : APP_URL(env) }
      : r.kind === 'colgado'
      ? { titulo: r.rec_name || 'Pedido', detalle: `quedó pendiente en el cronograma · ${recorte(r.detalle ?? '')}${r.by_name ? ` · lo dejó ${r.by_name}` : ''}`, url: `${APP_URL(env)}/orders/${r.record_id}` }
      // Los colgados que ya se pueden reprogramar (a Logística) o que llevan una semana (al responsable): cronograma.ts.
      : r.kind === 'colgado_listo' || r.kind === 'colgado_reaviso'
      ? { titulo: r.rec_name || 'Pedido', detalle: recorte(r.detalle ?? ''), url: `${APP_URL(env)}/cronograma` }
      // Lo que se entrega en dos días hábiles (avisosEntrega.ts, avisarEntregasManana): el detalle trae el día y los artículos.
      : r.kind === 'entrega_manana'
      ? { titulo: r.rec_name || 'Pedido', detalle: r.detalle ?? '', url: `${APP_URL(env)}/orders/${r.record_id}` }
      // Cambió el día de entrega (entregaReal.ts): de qué día a qué día y quién.
      : r.kind === 'entrega_fecha'
      ? { titulo: r.rec_name || 'Pedido', detalle: `${r.detalle ?? ''}${r.by_name ? ` · lo cambió ${r.by_name}` : ''}`, url: `${APP_URL(env)}/orders/${r.record_id}` }
      // Cambió algo de una entrega ya avisada (avisosEntrega.ts).
      : r.kind === 'entrega_cambio'
      ? { titulo: r.rec_name || 'Pedido', detalle: r.detalle ?? '', url: `${APP_URL(env)}/orders/${r.record_id}` }
      // Un pedido que sale en partes (cronograma.ts, avisarEntregaParte): se dividió la entrega, o salió una parte y falta otra.
      : r.kind === 'entrega_parte' || r.kind === 'entrega_colgada' || r.kind === 'entrega_colgada_sigue'
      ? { titulo: r.rec_name || 'Pedido', detalle: `${r.detalle ?? ''}${r.by_name ? ` · ${r.by_name}` : ''}`, url: `${APP_URL(env)}/orders/${r.record_id}` }
      // Producción (avisarVendedoresPdv): artículos completos o entregado completo.
      : r.kind === 'pdv_completo' || r.kind === 'pdv_entregado' || r.kind === 'pdv_vence' || r.kind === 'pdv_cambio_fin' || r.kind === 'pdv_razon_fin' || r.kind === 'pdv_anulado_fin' || r.kind === 'pdv_recarga_fin'
      ? { titulo: r.rec_name || 'Pedido', detalle: r.detalle ?? '', url: `${APP_URL(env)}/orders/${r.record_id}` }
      // A Producción (produccionAvisos.ts): un pedido nuevo listo para producción, o que sigue sin avanzar.
      : r.kind === 'pdv_nuevo' || r.kind === 'pdv_sin_avanzar' || r.kind === 'pdv_sin_boceto' || r.kind === 'pdv_boceto_mal'
      ? { titulo: r.rec_name || 'Pedido', detalle: r.detalle ?? '', url: `${APP_URL(env)}/orders/${r.record_id}` }
      : r.kind === 'entrega'
      ? { titulo: r.rec_name || 'Pedido', detalle: r.entrega === 'diferencias' ? `con diferencias${r.falta ? ` · falta ${r.falta}` : ''}` : `falta ${r.falta ?? 'entregar'}`, url: `${APP_URL(env)}/orders/${r.record_id}` }
      // Facturación desde el Hub (facturacion.ts): el pedido ya está facturado (a la vendedora y su back office) y las novedades
      // de una solicitud (a quien la pidió y a quien aprueba). El link lleva al pedido, donde está la factura.
      : r.kind === 'facturado' || r.kind === 'facturacion'
      ? { titulo: r.rec_name || 'Pedido', detalle: r.kind === 'facturado' ? `ya está facturado · ${r.detalle ?? ''} · ver la factura en el pedido` : (r.detalle ?? ''), url: `${APP_URL(env)}/orders/${r.record_id}` }
      // La charla semanal con la IA (charlas.ts): está lista para hacerla, o dejó cambios para revisar.
      // No conformidades (ncAvisos.ts): el detalle trae «NC-0001 · Cliente · PDV 123: qué pasó».
      : r.kind === 'nc'
      ? { titulo: (r.detalle ?? 'No conformidad').split(':')[0], detalle: (r.detalle ?? '').split(':').slice(1).join(':').trim(), url: `${APP_URL(env)}/no-conformidades?nc=${r.nc_id ?? ''}` }
      : r.kind === 'charla'
      ? { titulo: 'Tu charla de la semana', detalle: r.detalle ?? '', url: `${APP_URL(env)}/charla` }
      : r.kind === 'tarea'
      ? { titulo: r.act_subject || 'Tarea', detalle: [r.act_due && `vence el ${fecha(r.act_due)}`, r.by_name && (r.detalle === 'colaborador' ? `te sumó ${r.by_name}` : `te la asignó ${r.by_name}`)].filter(Boolean).join(' · '),
          url: `${APP_URL(env)}/tasks?tarea=${r.activity_id}` }
      : { titulo: r.rec_name || 'Registro', detalle: r.by_name ? `te lo asignó ${r.by_name}` : '', url: r.record_id && r.rec_type ? `${APP_URL(env)}/${PATHS[r.rec_type]}/${r.record_id}` : APP_URL(env) })
      // El link al PDV y sus productos, en cualquier aviso de un pedido.
      .map((l, i) => ({ ...l, pdvs: pedidosDe(rows[i]).filter((id) => veo.has(id)).map((id) => lleva.get(id)).filter((x): x is PdvDeAviso => !!x), parte: parteDe(rows[i].datos) }));
    const quien = [...new Set(rows.map((r) => r.by_name).filter(Boolean))];
    const entregas = rows.filter((r) => r.kind === 'entrega');
    const menciones = rows.filter((r) => esMencion(r.kind));
    const colgados = rows.filter((r) => r.kind.startsWith('colgado'));
    const manana = rows.filter((r) => r.kind === 'entrega_manana');
    const docs = rows.filter((r) => esDoc(r.kind));
    const facturados = rows.filter((r) => r.kind === 'facturado');
    const charlas = rows.filter((r) => r.kind === 'charla');
    const pdvs = rows.filter((r) => r.kind.startsWith('pdv_'));
    const fechas = rows.filter((r) => r.kind === 'entrega_fecha');
    const partes = rows.filter((r) => r.kind === 'entrega_cambio' || r.kind === 'entrega_parte' || r.kind === 'entrega_colgada' || r.kind === 'entrega_colgada_sigue');
    const ncs = rows.filter((r) => r.kind === 'nc');
    const subject = partes.length === rows.length
      ? (rows.length === 1 ? `${(rows[0].detalle ?? '').startsWith('Se divide') ? 'Se divide la entrega' : 'Salió una parte de la entrega'}: ${rows[0].rec_name ?? 'un pedido'}` : `${rows.length} novedades de entregas en partes`)
      : fechas.length === rows.length
      ? (rows.length === 1 ? `Cambió la fecha de entrega: ${rows[0].rec_name ?? 'un pedido'}` : `Cambió la fecha de entrega de ${rows.length} pedidos`)
      : ncs.length === rows.length
      ? (rows.length === 1 ? `No conformidad ${(rows[0].detalle ?? '').split(':')[0]}: ${(rows[0].detalle ?? '').split(':')[1]?.split('·')[0]?.trim() ?? ''}`.slice(0, 140) : `${rows.length} avisos de no conformidades`)
      : charlas.length === rows.length
      ? (rows[0].detalle ?? 'Tu charla de la semana').slice(0, 120)
      : pdvs.length === rows.length
      ? (rows.length === 1 ? `${rows[0].kind === 'pdv_entregado' ? 'Entrega completada' : rows[0].kind === 'pdv_vence' ? 'Vence mañana' : rows[0].kind === 'pdv_cambio_fin' ? 'Cambió el pedido en Finnegans' : rows[0].kind === 'pdv_anulado_fin' ? 'Se anuló en Finnegans' : rows[0].kind === 'pdv_recarga_fin' ? 'Lo eliminaron en Finnegans y hay otro igual' : rows[0].kind === 'pdv_razon_fin' ? 'Cambió la razón social en Finnegans' : rows[0].kind === 'pdv_nuevo' ? 'Pedido nuevo para producción'
        : rows[0].kind === 'pdv_sin_boceto' ? 'Falta el boceto' : rows[0].kind === 'pdv_boceto_mal' ? 'Hay que corregir el boceto' : rows[0].kind === 'pdv_sin_avanzar' ? 'Sigue sin avanzar' : 'Artículos completos'}: ${rows[0].rec_name ?? 'un pedido'}`
        : `${rows.length} novedades de Producción`)
      : facturados.length === rows.length
      ? (rows.length === 1 ? `Ya está facturado: ${rows[0].rec_name ?? 'tu pedido'}` : `${rows.length} pedidos tuyos ya están facturados`)
      : docs.length === rows.length
      ? (rows.length === 1 ? (rows[0].detalle ?? 'Abrieron un documento').replace(/:.*$/, '').replace(/\.$/, '').slice(0, 120) : `${rows.length} novedades de tus documentos`)
      : manana.length === rows.length
      ? (rows.length === 1 ? `Próxima entrega: ${rows[0].rec_name ?? 'un pedido'} · ${(rows[0].detalle ?? '').replace(/^Se entrega el /, '').split(' (')[0]}` : `Próximas entregas: ${rows.length} pedidos`)
      : colgados.length === rows.length
      ? (rows.length === 1 ? (rows[0].kind === 'colgado_listo' ? `Ya se puede reprogramar: ${rows[0].rec_name ?? 'un pedido'}` : rows[0].kind === 'colgado_reaviso' ? `Sigue colgado en el cronograma: ${rows[0].rec_name ?? 'un pedido'}`
        : `Quedó pendiente en el cronograma: ${rows[0].rec_name ?? 'un pedido'}`) : `${rows.length} novedades de lo colgado en el cronograma`)
      : colgados.length || manana.length || docs.length || facturados.length || charlas.length || pdvs.length || ncs.length || fechas.length || partes.length || rows.some((r) => r.kind === 'facturacion') ? `Tenés ${rows.length} novedades en ${EMPRESA.hub}`
      : menciones.length === rows.length
      ? (rows.length === 1 ? `${quien[0] ?? 'Alguien'} te mencionó en «${(rows[0].kind === 'tarea_mencion' ? rows[0].act_subject : rows[0].rec_name) ?? 'una conversación'}»` : `Te mencionaron ${rows.length} veces en ${EMPRESA.hub}`)
      : entregas.length === rows.length
      ? (rows.length === 1 ? `Faltan entregas: ${rows[0].rec_name ?? 'un pedido'}` : `${rows.length} pedidos con faltantes de entrega`)
      : rows.length === 1
      ? `${quien[0] ?? 'Alguien'} te asignó ${rows[0].kind === 'tarea' ? 'una tarea' : `«${rows[0].rec_name ?? 'un registro'}»`}`
      : `Te asignaron ${rows.length} cosas en ${EMPRESA.hub}`;
    const grupos: Array<[string, Linea[]]> = [
      ['Abrieron lo que mandaste', lineas.filter((_, i) => esDoc(rows[i].kind))],
      ['Te mencionaron', lineas.filter((_, i) => esMencion(rows[i].kind))],
      ['Cambió la fecha de entrega', lineas.filter((_, i) => rows[i].kind === 'entrega_fecha')],
      ['Entregas en partes', lineas.filter((_, i) => rows[i].kind === 'entrega_parte')],
      ['Entregas colgadas (sin día en el Cronograma)', lineas.filter((_, i) => rows[i].kind === 'entrega_colgada' || rows[i].kind === 'entrega_colgada_sigue')],
      ['Se entregan en dos días hábiles', lineas.filter((_, i) => rows[i].kind === 'entrega_manana')],
      ['Pedidos con faltantes de entrega (según los remitos)', lineas.filter((_, i) => rows[i].kind === 'entrega')],
      ['Quedó pendiente en el cronograma (no se pudo hacer)', lineas.filter((_, i) => rows[i].kind === 'colgado')],
      ['Ya se puede reprogramar (se destrabó lo que lo colgó)', lineas.filter((_, i) => rows[i].kind === 'colgado_listo')],
      ['Sigue colgado hace más de una semana', lineas.filter((_, i) => rows[i].kind === 'colgado_reaviso')],
      ['Pedidos facturados', lineas.filter((_, i) => rows[i].kind === 'facturado')],
      ['Artículos completos (listos para entregar)', lineas.filter((_, i) => rows[i].kind === 'pdv_completo')],
      ['Entregas completadas', lineas.filter((_, i) => rows[i].kind === 'pdv_entregado')],
      ['Vencen mañana y todavía no están listos', lineas.filter((_, i) => rows[i].kind === 'pdv_vence')],
      ['Pedidos anulados en Finnegans (también quedaron anulados en el Hub)', lineas.filter((_, i) => rows[i].kind === 'pdv_anulado_fin')],
      ['Eliminados en Finnegans y cargados de nuevo (falta decir si es el mismo)', lineas.filter((_, i) => rows[i].kind === 'pdv_recarga_fin')],
      ['Cambiaron productos del pedido en Finnegans', lineas.filter((_, i) => rows[i].kind === 'pdv_cambio_fin')],
      ['Cambió la razón social del pedido en Finnegans', lineas.filter((_, i) => rows[i].kind === 'pdv_razon_fin')],
      ['Pedidos nuevos listos para producción', lineas.filter((_, i) => rows[i].kind === 'pdv_nuevo')],
      ['Siguen sin avanzar (listos para producción desde antes de hoy)', lineas.filter((_, i) => rows[i].kind === 'pdv_sin_avanzar')],
      ['Ya están en el impresor y falta el boceto', lineas.filter((_, i) => rows[i].kind === 'pdv_sin_boceto')],
      ['Hay que corregir el boceto', lineas.filter((_, i) => rows[i].kind === 'pdv_boceto_mal')],
      ['Facturación', lineas.filter((_, i) => rows[i].kind === 'facturacion')],
      ['Charla semanal', lineas.filter((_, i) => rows[i].kind === 'charla')],
      ['No conformidades', lineas.filter((_, i) => rows[i].kind === 'nc')],
      ['Asignado a vos', lineas.filter((_, i) => rows[i].kind !== 'entrega' && rows[i].kind !== 'entrega_manana' && !rows[i].kind.startsWith('colgado') && !esMencion(rows[i].kind) && !esDoc(rows[i].kind)
        && rows[i].kind !== 'facturado' && rows[i].kind !== 'facturacion' && rows[i].kind !== 'charla' && rows[i].kind !== 'nc' && !rows[i].kind.startsWith('pdv_') && !CAMBIOS_ENTREGA.includes(rows[i].kind))],
    ].filter(([, ls]) => ls.length) as Array<[string, Linea[]]>;
    const hola = saludoDe({ name: u.user_name, apodo: u.user_apodo });
    const cambios = partes.length + fechas.length === rows.length ? await entregasParaMail(env, rows, entregasDia) : null;
    const proximas = !cambios && manana.length === rows.length;
    const fotos = await fotosParaMail(env, (cambios?.flat() ?? (proximas ? rows.flatMap((r) => entregasDelAviso(r.datos)) : [])).flatMap((e) => (e.productos ?? []).map((p) => p.foto)).concat(cambios ? rows.flatMap((r) => fotosDeItems(r.datos)) : []))
      .catch((e) => { console.error('avisos: fotos', (e as Error).message); return new Map<string, string>(); });   // sin fotos sale igual
    const claro = cambios ? mailEntregas(env, hola, rows, cambios, fotos, lleva) : proximas ? mailProximas(env, hola, rows, fotos, lleva) : null;
    const { text, html } = claro ?? cuerpo(env, partes.length === rows.length ? `Hola ${saludoDe({ name: u.user_name, apodo: u.user_apodo })}, novedades de ${rows.length === 1 ? 'un pedido que sale' : 'pedidos que salen'} en partes:`
      : fechas.length === rows.length ? `Hola ${saludoDe({ name: u.user_name, apodo: u.user_apodo })}, cambió la fecha de entrega de ${rows.length === 1 ? 'este pedido' : 'estos pedidos'}:`
      : ncs.length === rows.length ? `Hola ${saludoDe({ name: u.user_name, apodo: u.user_apodo })}, ${rows.length === 1 ? 'hay una no conformidad que te toca' : 'hay no conformidades que te tocan'}:`
      : charlas.length === rows.length ? `Hola ${saludoDe({ name: u.user_name, apodo: u.user_apodo })}, novedades de tu charla semanal:`
      : pdvs.length === rows.length ? `Hola ${saludoDe({ name: u.user_name, apodo: u.user_apodo })}, novedades de Producción:`
      : facturados.length === rows.length ? `Hola ${saludoDe({ name: u.user_name, apodo: u.user_apodo })}, ${rows.length === 1 ? 'este pedido ya está facturado' : 'estos pedidos ya están facturados'}:`
      : docs.length === rows.length ? `Hola ${saludoDe({ name: u.user_name, apodo: u.user_apodo })}, novedades de lo que mandaste desde Documentos:`
      : manana.length === rows.length ? `Hola ${saludoDe({ name: u.user_name, apodo: u.user_apodo })}, ${rows.length === 1 ? 'este pedido tuyo se entrega' : 'estos pedidos tuyos se entregan'} en dos días hábiles. Si algo no está listo o cambió, avisale a Logística:`
      : colgados.length === rows.length ? `Hola ${saludoDe({ name: u.user_name, apodo: u.user_apodo })}, novedades de lo colgado en el cronograma:`
      : colgados.length || manana.length || docs.length || facturados.length || charlas.length || pdvs.length || ncs.length || fechas.length || partes.length || rows.some((r) => r.kind === 'facturacion') ? `Hola ${saludoDe({ name: u.user_name, apodo: u.user_apodo })}, tenés estas novedades en ${EMPRESA.hub}:`
      : menciones.length === rows.length ? `Hola ${saludoDe({ name: u.user_name, apodo: u.user_apodo })}, te mencionaron en:`
      : entregas.length === rows.length ? `Hola ${saludoDe({ name: u.user_name, apodo: u.user_apodo })}, a estos pedidos les falta entregar algo según sus remitos:`
      : `Hola ${saludoDe({ name: u.user_name, apodo: u.user_apodo })}, te asignaron esto en ${EMPRESA.hub}:`, grupos);
    try {
      await enviar(env, cfg, u.email, claro?.subject ?? subject, text, html, b);
      await marcar(ids, null);
      n++;
    } catch (e) {
      if (e instanceof OutOfBudget) throw e;
      await db.batch(ids.map((id) => db.prepare('UPDATE avisos SET error = ? WHERE id = ?').bind((e as Error).message.slice(0, 300), id)));
      throw e;
    }
  }
  return { asignaciones: n };
}

export async function correrAvisos(env: Env, b: Budget = Budget.of(env), opts: { forceResumen?: boolean; now?: Date } = {}) {
  const cfg = await avisosConfig(env);
  const out: Record<string, unknown> = { at: new Date().toISOString() };
  if (!cfg.enabled) return { ...out, skipped: 'Avisos apagados.' };
  if (!env.GOOGLE_SA_JSON) return { ...out, skipped: 'Falta el secreto GOOGLE_SA_JSON.' };
  try {
    if (cfg.asignaciones) Object.assign(out, await asignaciones(env, cfg, b));
    if (cfg.resumen) Object.assign(out, await resumenes(env, cfg, b, opts.now ?? new Date(), !!opts.forceResumen));
  } catch (e) {
    out.error = e instanceof OutOfBudget ? 'Sigue en la próxima corrida (tope de consultas).' : (e as Error).message;
  }
  await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('avisos_estado', ?)").bind(JSON.stringify(out)).run();
  return out;
}
