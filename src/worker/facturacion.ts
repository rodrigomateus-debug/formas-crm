import type { Ctx, Env, User } from './env';
import { HttpError, now } from './env';
import { Meta } from './meta';
import { getRow, updateRecord } from './records';
import { assertVisible, atiende, esBackoffice, esSuyo, suyoSql, tienePerfil } from './alcance';
import { esSuperadmin } from './auth';
import { createActivity } from './activities';
import { completarFacturaEmitida, EMPRESAS_PDF, FP_DEMO } from './finnegans';
import { dispararWorkflowCrm } from './sincrostp';

// Facturar un pedido desde el Hub con un agente (pedido de Rodrigo del 02/12/2026; plan aprobado el 03/12/2026, docs/FACTURACION.md).
//
// El botón «Facturar» del pedido no emite nada: deja una solicitud. Un agente (Claude con el skill facturar-en-finnegans, con
// su propio usuario del Hub) la toma por el MCP, revisa el pedido y al cliente, deja preguntas en el pedido y propone la tabla
// de validación con el body exacto que va a mandar a Finnegans. La factura se graba y se pide el CAE recién cuando alguien con
// «Aprueba facturas» toca «Aprobar y emitir» en la pantalla, sobre esa propuesta (su huella). Si algo cambió, vuelve a aprobación.
//
// Estados: solicitada → en_revision ⇄ con_preguntas → para_aprobar → aprobada → emitiendo → emitida (o cancelada / error).
//
// Permisos (todo se controla acá, para la pantalla, la API y el MCP):
//   - Ver el estado: quien ve el pedido.
//   - Pedir la factura: administradores y back office (de los pedidos que edita como suyos), y quien aprueba.
//   - Contestar preguntas y pedir cambios: quien la pidió, quien puede pedirla en ese pedido y quien aprueba.
//   - Aprobar y emitir: solo quien tiene «Aprueba facturas» (o el administrador principal), en la pantalla o desde su Claude (15/12/2026).
//   - Lo del agente (tomar, preguntar, proponer, resultado): el usuario marcado como agente, o un administrador (para probar).
//   - Todo se apaga con el interruptor de Configuración (settings «facturacion»): sin él no se pide ni se emite nada.
//
// Emisión directa (pedido de Rodrigo del 10/12/2026: «que todo lo que sea normal y no tenga dudas directamente se facture con
// ese botón»): el agente propone con `directa` cuando el caso es normal y el Hub, si sus propios controles cierran (sin avisos
// ni cambios de ficha, sin traba nueva, con saldo por facturar que cubre el neto, debajo del tope), la da por aprobada sola y
// el agente la emite en la misma corrida. Si el agente encuentra una traba que no está en la lista de trabas conocidas, frena
// y pide aprobación; al aprobar se puede guardar cómo se resolvió («Resolver así la próxima vez»). Llave en Configuración.

export const ESTADOS = ['solicitada', 'en_revision', 'con_preguntas', 'para_aprobar', 'aprobada', 'emitiendo', 'emitida', 'cancelada', 'error'] as const;
export type Estado = (typeof ESTADOS)[number];
const CERRADOS: Estado[] = ['emitida', 'cancelada', 'error'];
// La aprobación ya no vence a las 24 horas (15/12/2026): vale mientras no cambie lo que se aprobó y siga siendo el mismo mes.
const TOMA_DURA = 30 * 60_000;            // un agente tiene la solicitud tomada 30 minutos; después la puede tomar otro
const MAX_TEXTO = 4000;
const REINTENTAR = 'Ya está resuelto: reintentá';

export interface FacturacionRow {
  id: number; record_id: number; estado: Estado; nota: string | null; pedido_finnegans: string | null; solicitada_por: number;
  pregunta: string | null; propuesta: string | null; huella: string | null; aprobada_por: number | null; aprobada_at: string | null;
  aprobada_huella: string | null; enviar_mail: number | null; tomada_at: string | null; agente_sesion: string | null;
  factura_ie: string | null; factura_numero: string | null; cae: string | null; cae_vto: string | null; total: number | null;
  error: string | null; created_at: string; updated_at: string | null; cerrada_at: string | null; directa: number | null;
  bloqueo_id: number | null;
}

// ---------- Configuración ----------

// `horario`: cuándo corre la tarea programada del agente (hora de Argentina), para que el pedido diga «Próxima facturación:
// hoy a las 12:00» (pedido de Rodrigo del 07/12/2026). Tiene que coincidir con la tarea programada de Claude: cambiarlo acá
// no cambia la tarea. Por defecto, lo acordado el 03/12/2026: cada hora, de lunes a viernes de 9 a 19.
export interface Horario { dias: number[]; desde: number; hasta: number; minuto: number }
export const HORARIO_DEFECTO: Horario = { dias: [1, 2, 3, 4, 5], desde: 9, hasta: 19, minuto: 0 };
// `directa`: emitir sin aprobación los casos normales (10/12/2026; prendida salvo que un superadmin la apague).
// `tope_directa`: total (con IVA) a partir del cual siempre se pide aprobación; null = sin tope.
export interface FacturacionConfig { activa: boolean; horario: Horario; directa: boolean; tope_directa: number | null }
export async function facturacionConfig(db: D1Database): Promise<FacturacionConfig> {
  const r = await db.prepare("SELECT value FROM settings WHERE key = 'facturacion'").first<{ value: string }>();
  const v = r ? JSON.parse(r.value) : {};
  return { activa: false, directa: true, tope_directa: null, ...v, horario: { ...HORARIO_DEFECTO, ...(v.horario ?? {}) } };
}
function horarioValido(h: unknown): Horario {
  const o = (h && typeof h === 'object' ? h : {}) as Record<string, unknown>;
  const ent = (v: unknown, min: number, max: number, nombre: string) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `Horario: ${nombre} tiene que ser un número entre ${min} y ${max}.`);
    return n;
  };
  const dias = Array.isArray(o.dias) ? [...new Set(o.dias.map((d) => ent(d, 0, 6, 'cada día (0 domingo … 6 sábado)')))].sort() : [];
  if (!dias.length) throw new HttpError(400, 'Horario: elegí al menos un día.');
  const desde = ent(o.desde, 0, 23, 'la hora de la primera corrida');
  const hasta = ent(o.hasta, 0, 23, 'la hora de la última corrida');
  if (hasta < desde) throw new HttpError(400, 'Horario: la última corrida no puede ser antes que la primera.');
  return { dias, desde, hasta, minuto: ent(o.minuto ?? 0, 0, 59, 'el minuto') };
}

function topeValido(v: unknown): number | null {
  if (v === null || v === '' || v === 0) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new HttpError(400, 'El tope tiene que ser un importe en pesos (o vacío, sin tope).');
  return Math.round(n * 100) / 100;
}

// La próxima corrida del agente según el horario, en hora de Argentina (UTC−3, sin horario de verano). null si no hay.
const AR = -3 * 3600_000;
export function proximaTanda(h: Horario, desde: Date = new Date()): string | null {
  const local = new Date(desde.getTime() + AR);
  for (let i = 0; i < 8 * 24; i++) {
    const t = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), local.getUTCHours() + i, h.minuto));
    if (t.getTime() <= local.getTime()) continue;
    if (h.dias.includes(t.getUTCDay()) && t.getUTCHours() >= h.desde && t.getUTCHours() <= h.hasta) return new Date(t.getTime() - AR).toISOString();
  }
  return null;
}

export async function guardarFacturacionConfig(env: Env, ctx: Ctx, body: Partial<FacturacionConfig>) {
  if (!esSuperadmin(env, ctx.realUser ?? ctx.user)) throw new HttpError(403, 'Solo un superadmin prende o apaga la facturación desde el Hub.');
  const cfg = { ...(await facturacionConfig(env.DB)), ...(body.activa !== undefined ? { activa: !!body.activa } : {}),
    ...(body.horario !== undefined ? { horario: horarioValido(body.horario) } : {}),
    ...(body.directa !== undefined ? { directa: !!body.directa } : {}),
    ...(body.tope_directa !== undefined ? { tope_directa: topeValido(body.tope_directa) } : {}) };
  await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('facturacion', ?)").bind(JSON.stringify(cfg)).run();
  return cfg;
}

// ---------- Quién puede qué ----------

export const esAgente = (u: User) => !!u.agente_facturacion || u.role === 'admin';
export const apruebaFacturas = (env: Env, u: User) => u.role !== 'viewer' && u.active === 1 && !u.agente_facturacion
  && (!!u.aprueba_facturas || (!!env.ADMIN_EMAIL && u.email.toLowerCase() === env.ADMIN_EMAIL.toLowerCase()));

async function puedePedir(env: Env, u: User, pedido: { id: number; owner_id: number | null }) {
  if (u.role === 'viewer' || u.agente_facturacion) return false;
  if (u.role === 'admin' || apruebaFacturas(env, u)) return true;
  if (esBackoffice(u)) return esSuyo(env.DB, u, pedido);
  // Las vendedoras piden la factura de sus propios pedidos (o los de su equipo, si lo gerencian), no de los sin
  // propietario (pedido de Rodrigo del 07/12/2026: «las vendedoras deberían poder solicitar facturas»). Aprobar, no.
  if (tienePerfil(u, 'comercial')) return pedido.owner_id != null && (await esSuyo(env.DB, u, pedido));
  return false;
}

// ---------- Lectura ----------

const ANULADO = '3c85a297-e9ce-400b-b42e-9f16853d69d6';
const propsDe = (row: { props: string }) => (JSON.parse(row.props || '{}') as Record<string, unknown>);

async function pedidoVisible(env: Env, ctx: Ctx, recordId: number) {
  const row = await getRow(env.DB, recordId, 'order');
  await assertVisible(env.DB, new Meta(env.DB), ctx.user, row);
  return row;
}

async function fila(db: D1Database, id: number) {
  const f = await db.prepare('SELECT * FROM facturaciones WHERE id = ?').bind(id).first<FacturacionRow>();
  if (!f) throw new HttpError(404, 'No existe esa solicitud de facturación.');
  return f;
}

async function eventos(db: D1Database, id: number) {
  const { results } = await db.prepare(`SELECT e.id, e.tipo, e.texto, e.user_id, u.name AS user_name, e.created_at FROM facturacion_eventos e
    LEFT JOIN users u ON u.id = e.user_id WHERE e.facturacion_id = ? ORDER BY e.id`).bind(id).all();
  return results;
}

const json = <T>(s: string | null): T | null => { try { return s ? JSON.parse(s) as T : null; } catch { return null; } };

async function vista(db: D1Database, f: FacturacionRow, conEventos = true) {
  const nombres = await db.prepare('SELECT id, name FROM users WHERE id IN (?, ?)').bind(f.solicitada_por, f.aprobada_por ?? 0).all<{ id: number; name: string }>();
  const nombre = (id: number | null) => nombres.results.find((u) => u.id === id)?.name ?? null;
  return {
    id: f.id, record_id: f.record_id, estado: f.estado, nota: f.nota, pedido_finnegans: f.pedido_finnegans,
    solicitada_por: { id: f.solicitada_por, name: nombre(f.solicitada_por) }, created_at: f.created_at, updated_at: f.updated_at,
    pregunta: f.estado === 'con_preguntas' ? json<{ texto: string; opciones?: string[] }>(f.pregunta) : null,
    propuesta: json<Record<string, unknown>>(f.propuesta), huella: f.huella,
    aprobada: f.aprobada_por ? { por: nombre(f.aprobada_por), at: f.aprobada_at, enviar_mail: !!f.enviar_mail, directa: false }
      : f.directa && f.aprobada_at ? { por: null, at: f.aprobada_at, enviar_mail: !!f.enviar_mail, directa: true } : null,
    // Emitida (o en camino) sin aprobación de una persona: caso normal, sin dudas (10/12/2026).
    directa: !!f.directa,
    factura: f.factura_numero || f.factura_ie ? { ie: f.factura_ie, numero: f.factura_numero, cae: f.cae, cae_vto: f.cae_vto, total: f.total } : null,
    error: f.error, agente_sesion: f.agente_sesion, cerrada_at: f.cerrada_at,
    // Esperando algo de afuera (15/12/2026): qué, quién lo resuelve y desde cuándo. Sigue sola cuando se resuelve.
    en_espera: f.bloqueo_id ? await bloqueoVista(db, f.bloqueo_id) : null,
    // Si salió el mail de la factura y a quién (lo deja el agente con facturacion_mail; pedido de Rodrigo del 07/12/2026).
    mail: f.estado === 'emitida' ? await mailDe(db, f.id) : null,
    ...(conEventos ? { eventos: await eventos(db, f.id) } : {}),
  };
}

async function mailDe(db: D1Database, id: number) {
  const r = await db.prepare("SELECT tipo, texto, created_at FROM facturacion_eventos WHERE facturacion_id = ? AND tipo IN ('mail', 'mail_error') ORDER BY id DESC LIMIT 1")
    .bind(id).first<{ tipo: string; texto: string | null; created_at: string }>();
  return r ? { enviado: r.tipo === 'mail', texto: r.texto, at: r.created_at } : null;
}

// Neto ya facturado desde el Hub para el pedido (la suma del neto de las propuestas emitidas). Sirve mientras el
// «por facturar» de Finnegans no se actualiza (pedidos-totales corre cada hora): el 07/12/2026 el Hub dejó pedir de nuevo
// el 31983 un rato después de emitir su factura, porque todavía decía que faltaba todo.
async function netoFacturadoHub(db: D1Database, recordId: number) {
  const { results } = await db.prepare("SELECT propuesta FROM facturaciones WHERE record_id = ? AND estado = 'emitida'").bind(recordId).all<{ propuesta: string | null }>();
  return results.reduce((t, r) => t + (Number(json<{ tabla?: { neto?: unknown } }>(r.propuesta)?.tabla?.neto) || 0), 0);
}

// Ya facturado: tiene la factura adjunta (el PDF de Finnegans) y no queda nada por facturar. Entonces el botón «Facturar» no
// aparece y no se puede pedir otra (pedido de Rodrigo del 07/12/2026). Si Finnegans dice que falta facturar una parte
// (`importe_por_facturar`), una factura parcial, se puede pedir la siguiente.
async function yaFacturado(db: D1Database, row: { id: number; props: string }) {
  const p = propsDe(row);
  const porFacturar = Number(p.importe_por_facturar ?? 0);
  if (Number.isFinite(porFacturar) && porFacturar > 0) {
    // Finnegans todavía dice que falta, pero lo emitido desde el Hub ya cubre el total del pedido: está facturado.
    const total = Number(p.hs_total_price ?? 0);
    return total > 0 && (await netoFacturadoHub(db, row.id)) >= total - 1;
  }
  return !!(await db.prepare("SELECT 1 FROM files WHERE record_id = ? AND kind = 'factura' LIMIT 1").bind(row.id).first());
}

// El recuadro «Facturación» del pedido: la solicitud abierta (o la última), las anteriores y qué puede hacer quien mira.
export async function facturacionDelPedido(env: Env, ctx: Ctx, recordId: number) {
  const row = await pedidoVisible(env, ctx, recordId);
  const cfg = await facturacionConfig(env.DB);
  const { results } = await env.DB.prepare('SELECT * FROM facturaciones WHERE record_id = ? ORDER BY id DESC LIMIT 10').bind(recordId).all<FacturacionRow>();
  const abierta = results.find((f) => !CERRADOS.includes(f.estado)) ?? null;
  const pide = await puedePedir(env, ctx.user, row);
  const aprueba = apruebaFacturas(env, ctx.user);
  const p = propsDe(row);
  const conPedido = /PEDVTA/i.test(String(p.pedido_finnegans ?? '')) && p.hs_pipeline_stage !== ANULADO;
  const facturado = !abierta && (await yaFacturado(env.DB, row));
  // Ya facturado: arriba va la factura emitida, aunque después haya quedado una solicitud cancelada o con error.
  const actual = abierta ?? (facturado ? results.find((f) => f.estado === 'emitida') : undefined) ?? results[0] ?? null;
  return {
    activa: cfg.activa,
    puede_pedir: cfg.activa && pide && !abierta && conPedido && !facturado && !ctx.realUser,
    ya_facturado: facturado,
    sin_pedido_finnegans: !/PEDVTA/i.test(String(p.pedido_finnegans ?? '')),
    // Por qué no aparece «Facturar», para decirlo en el recuadro en vez de esconderlo (07/12/2026: una admin no veía el
    // botón y no sabía por qué).
    motivo_no_pide: !cfg.activa || abierta ? null
      : ctx.user.agente_facturacion && ctx.user.role === 'admin' ? 'Tu usuario está marcado como «Agente de facturación» (Configuración → Facturación): así no pide facturas. Esa marca va solo en el usuario del agente.'
      : !pide ? null
      : ctx.realUser ? 'Estás viendo el Hub como otra persona: para pedir la factura, volvé a tu usuario.'
      : p.hs_pipeline_stage === ANULADO ? 'El pedido está anulado.'
      : !/PEDVTA/i.test(String(p.pedido_finnegans ?? '')) ? 'Todavía no tiene el pedido de Finnegans (PEDVTA…): el botón aparece cuando se sincroniza.'
      : facturado ? 'Ya está facturado: la factura está adjunta en el pedido y Finnegans no tiene nada pendiente.'
      : null,
    puede_aprobar: aprueba && !ctx.realUser,
    // Botón «Urgente: revisarla ya» (facturacionDisparo.ts): dispara al agente en GitHub Actions sin esperar la corrida de cada hora.
    urgente: cfg.activa && !!env.FACT_GH_TOKEN,
    puede_responder: !!abierta && !ctx.realUser && (pide || aprueba || abierta.solicitada_por === ctx.user.id) && ctx.user.role !== 'viewer',
    // «Ya salió el mail» en una factura emitida cuyo mail no salió: los mismos que pueden intervenir en la facturación.
    puede_confirmar_mail: !!actual && actual.estado === 'emitida' && !ctx.realUser && ctx.user.role !== 'viewer'
      && (pide || aprueba || actual.solicitada_por === ctx.user.id),
    // Cuándo corre el agente y quién aprueba, para que el pedido diga en qué está y a quién pedirle que apure (07/12/2026).
    agente: { activa: cfg.activa, proxima: cfg.activa ? proximaTanda(cfg.horario) : null, horario: cfg.horario, directa: cfg.directa },
    aprobadores: await quienesAprueban(env),
    actual: actual ? await vista(env.DB, actual) : null,
    anteriores: await Promise.all(results.filter((f) => f !== actual).map((f) => vista(env.DB, f, false))),
  };
}

// ---------- Avisos (la campanita) y línea de tiempo ----------

// Quiénes pueden aprobar la emisión: los mismos a los que les llega el aviso. Con nombre, para que el pedido diga
// «Esperando la autorización de …» y el comercial sepa a quién pedirle que apure (07/12/2026).
async function quienesAprueban(env: Env) {
  const { results } = await env.DB.prepare('SELECT * FROM users WHERE active = 1 AND deleted_at IS NULL AND (aprueba_facturas = 1 OR LOWER(email) = LOWER(?))')
    .bind(env.ADMIN_EMAIL ?? '').all<User>();
  return results.filter((u) => apruebaFacturas(env, u)).map((u) => ({ id: u.id, name: u.name }));
}
export async function aprobadores(env: Env) { return (await quienesAprueban(env)).map((u) => u.id); }

// Avisos de facturación (15/12/2026, pedido de Rodrigo: «me aparecen varias notificaciones, explicaciones largas, y no
// termino de entender si hay pendientes»):
//   - Uno solo por pedido y persona: el aviso nuevo reemplaza a los anteriores de ese pedido, así la campanita muestra el
//     estado de hoy y no la historia (la historia está en el recuadro del pedido).
//   - Solo a quien le toca hacer algo: a quien aprueba, cuando hay algo para aprobar, una pregunta o un error; a quien la
//     pidió, cuando hay una pregunta, un error o la factura salió. Pedir no avisa a nadie (todavía no hay nada que hacer).
//   - Una línea corta (hasta 80 caracteres): qué pasó y, si hace falta, qué hacer. El detalle queda en el pedido.
//   - Se marcan leídos solos cuando alguien hizo lo que pedían (aprobó, contestó, pidió cambios, canceló o se emitió).
const LARGO_AVISO = 80;
export function corto(t: string, max = LARGO_AVISO) {
  const s = t.replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,;:.(-]+$/, '')}…`;
}
const primeraOracion = (t: string) => { const s = t.replace(/\s+/g, ' ').trim(); return s.match(/^.+?[.!?](?=\s|$)/)?.[0] ?? s; };
// De una pregunta larga, la pregunta en sí («¿… ?»); si no tiene signos, la primera oración.
export const preguntaCorta = (t: string) => t.replace(/\s+/g, ' ').match(/¿[^?]+\?/)?.[0] ?? primeraOracion(t);
// «Factura A común, a pedido de…» → «FC A»; si no se reconoce, nada.
const letraDe = (comprobante: unknown) => { const m = String(comprobante ?? '').match(/Factura\s+(?:de\s+cr[eé]dito\s+electr[oó]nica\s+)?([ABCEM])\b|\bFCE\b/i); return m ? (m[1] ? `FC ${m[1].toUpperCase()}` : 'FCE') : null; };
const plata = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? `$ ${Math.round(n).toLocaleString('es-AR')}` : null; };

async function avisar(env: Env, ctx: Ctx, f: FacturacionRow, a: { solicitante?: boolean; aprobadores?: boolean }, detalle: string) {
  const ids = new Set<number>();
  if (a.solicitante) ids.add(f.solicitada_por);
  if (a.aprobadores) for (const id of await aprobadores(env)) ids.add(id);
  ids.delete(ctx.user.id);
  if (!ids.size) return;
  const texto = corto(detalle);
  await env.DB.batch([...ids].flatMap((id) => [
    env.DB.prepare("DELETE FROM avisos WHERE kind = 'facturacion' AND user_id = ? AND record_id = ?").bind(id, f.record_id),
    env.DB.prepare('INSERT INTO avisos (user_id, kind, record_id, by_user, detalle) VALUES (?, ?, ?, ?, ?)')
      .bind(id, 'facturacion', f.record_id, ctx.user.agente_facturacion ? null : ctx.user.id, texto),
  ]));
}

// Ya se hizo lo que pedían: los avisos de facturación de ese pedido quedan leídos para todos (y no salen por mail si todavía
// no salieron). A quien aprueba se le limpia también cuando aprobó el otro.
async function resolverAvisos(db: D1Database, recordId: number) {
  const t = now();
  await db.prepare("UPDATE avisos SET leido_at = ?, sent_at = COALESCE(sent_at, ?) WHERE kind = 'facturacion' AND record_id = ? AND leido_at IS NULL")
    .bind(t, t, recordId).run();
}

// Pedido facturado (pedido de Rodrigo del 07/12/2026): a la vendedora del pedido y a su back office (quien la atiende, según
// «Qué ve» con el perfil Back office), una notificación en el Hub y, a quien tiene «Avisos por mail», un mail con el link
// al pedido, donde está la factura. A quien ya recibe el aviso de la solicitud (quien la pidió, quien aprueba) no se le repite.
async function avisarFacturado(env: Env, ctx: Ctx, f: FacturacionRow, detalle: string) {
  const row = await env.DB.prepare('SELECT props FROM records WHERE id = ?').bind(f.record_id).first<{ props: string }>();
  const owner = Number(JSON.parse(row?.props ?? '{}').owner_id) || null;
  if (!owner) return;
  const ids = new Set<number>();
  const vend = await env.DB.prepare('SELECT id FROM users WHERE id = ? AND active = 1 AND deleted_at IS NULL').bind(owner).first<{ id: number }>();
  if (vend) ids.add(vend.id);
  const { results } = await env.DB.prepare("SELECT * FROM users WHERE active = 1 AND deleted_at IS NULL AND ve_usuarios IS NOT NULL AND ve_usuarios != '[]'").all<User>();
  for (const u of results) if (atiende(u).includes(owner)) ids.add(u.id);
  ids.delete(ctx.user.id);
  ids.delete(f.solicitada_por);
  for (const id of await aprobadores(env)) ids.delete(id);
  if (!ids.size) return;
  await env.DB.batch([...ids].map((id) => env.DB.prepare('INSERT INTO avisos (user_id, kind, record_id, by_user, detalle) VALUES (?, ?, ?, ?, ?)')
    .bind(id, 'facturado', f.record_id, null, detalle.slice(0, 300))));
}

export async function evento(db: D1Database, ctx: Ctx, id: number, tipo: string, texto: string | null) {
  await db.prepare('INSERT INTO facturacion_eventos (facturacion_id, tipo, texto, user_id) VALUES (?, ?, ?, ?)')
    .bind(id, tipo, texto, ctx.user.agente_facturacion ? null : ctx.user.id).run();
}

async function nota(env: Env, ctx: Ctx, recordId: number, body: string) {
  await createActivity(env.DB, ctx, { type: 'note', body, links: [recordId], link_primary_company: false });
}

const texto = (v: unknown, que: string, opcional = false) => {
  const s = String(v ?? '').replace(/\r\n?/g, '\n').trim();
  if (!s && !opcional) throw new HttpError(400, `Falta ${que}.`);
  if (s.length > MAX_TEXTO) throw new HttpError(400, `${que[0].toUpperCase()}${que.slice(1)} es demasiado largo.`);
  return s || null;
};

// Cambio de estado solo si sigue en el que se leyó (dos personas o dos agentes a la vez: gana el primero).
async function pasar(db: D1Database, f: FacturacionRow, desde: Estado[], cambios: Record<string, unknown>) {
  const cols = Object.keys(cambios);
  const cerrar = CERRADOS.includes(cambios.estado as Estado);
  const r = await db.prepare(`UPDATE facturaciones SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ?${cerrar ? ', cerrada_at = ?' : ''}
    WHERE id = ? AND estado IN (SELECT value FROM json_each(?))`)
    .bind(...cols.map((c) => cambios[c]), now(), ...(cerrar ? [now()] : []), f.id, JSON.stringify(desde)).run();
  if (!r.meta.changes) throw new HttpError(409, 'La solicitud cambió mientras tanto: actualizá la pantalla.');
  return fila(db, f.id);
}

// ---------- Desde la pantalla ----------

export async function pedirFactura(env: Env, ctx: Ctx, recordId: number, body: { nota?: unknown }) {
  if (ctx.realUser) throw new HttpError(403, 'Mirando como otro usuario no se puede pedir una factura.');
  const row = await pedidoVisible(env, ctx, recordId);
  if (!(await facturacionConfig(env.DB)).activa) throw new HttpError(403, 'La facturación desde el Hub está apagada (Configuración).');
  if (!(await puedePedir(env, ctx.user, row))) throw new HttpError(403, 'Tu perfil no puede pedir facturas de este pedido.');
  const p = propsDe(row);
  const pedido = String(p.pedido_finnegans ?? '');
  if (!/PEDVTA/i.test(pedido)) throw new HttpError(400, 'El pedido no tiene su pedido de Finnegans (PEDVTA…): sin eso no se puede facturar.');
  if (p.hs_pipeline_stage === ANULADO) throw new HttpError(400, 'El pedido está anulado.');
  if (await yaFacturado(env.DB, row)) throw new HttpError(409, 'Este pedido ya está facturado (tiene la factura adjunta y no queda nada por facturar).');
  const n = texto(body.nota, 'la nota', true);
  let f: FacturacionRow | null;
  try {
    f = await env.DB.prepare('INSERT INTO facturaciones (record_id, nota, pedido_finnegans, solicitada_por) VALUES (?, ?, ?, ?) RETURNING *')
      .bind(recordId, n, pedido, ctx.user.id).first<FacturacionRow>();
  } catch (e) {
    if (/UNIQUE/i.test(String((e as Error).message))) throw new HttpError(409, 'Este pedido ya tiene una facturación en curso.');
    throw e;
  }
  await evento(env.DB, ctx, f!.id, 'solicitud', n);
  // Pedir no avisa: todavía no hay nada que hacer (15/12/2026). Los avisos de una solicitud anterior (un error) quedan resueltos.
  await resolverAvisos(env.DB, recordId);
  await nota(env, ctx, recordId, `Pidió facturar el pedido ${pedido} desde el Hub.${n ? `\n${n}` : ''}`);
  return vista(env.DB, f!);
}

export async function abiertaPara(env: Env, ctx: Ctx, id: number) {
  const f = await fila(env.DB, id);
  const row = await pedidoVisible(env, ctx, f.record_id);
  return { f, row };
}

export async function puedeResponder(env: Env, ctx: Ctx, f: FacturacionRow, row: { id: number; owner_id: number | null }) {
  if (ctx.realUser) throw new HttpError(403, 'Mirando como otro usuario no se puede cambiar nada.');
  if (ctx.user.role === 'viewer') throw new HttpError(403, 'Tu usuario es de solo lectura.');
  if (f.solicitada_por === ctx.user.id || apruebaFacturas(env, ctx.user) || (await puedePedir(env, ctx.user, row))) return;
  throw new HttpError(403, 'Tu perfil no puede intervenir en esta facturación.');
}

export async function responder(env: Env, ctx: Ctx, id: number, body: { texto?: unknown }) {
  const { f, row } = await abiertaPara(env, ctx, id);
  await puedeResponder(env, ctx, f, row);
  if (f.estado !== 'con_preguntas') throw new HttpError(409, 'No hay una pregunta abierta.');
  const t = texto(body.texto, 'la respuesta')!;
  const g = await pasar(env.DB, f, ['con_preguntas'], { estado: 'solicitada', pregunta: null });
  await evento(env.DB, ctx, f.id, 'respuesta', t);
  await resolverAvisos(env.DB, f.record_id);
  return vista(env.DB, g);
}

export async function pedirCambios(env: Env, ctx: Ctx, id: number, body: { texto?: unknown }) {
  const { f, row } = await abiertaPara(env, ctx, id);
  await puedeResponder(env, ctx, f, row);
  if (!['para_aprobar', 'aprobada'].includes(f.estado)) throw new HttpError(409, 'Solo se piden cambios sobre una propuesta.');
  const t = texto(body.texto, 'qué hay que cambiar')!;
  const g = await pasar(env.DB, f, ['para_aprobar', 'aprobada'], { estado: 'solicitada', aprobada_por: null, aprobada_at: null, aprobada_huella: null, enviar_mail: null, directa: null });
  await evento(env.DB, ctx, f.id, 'cambios', t);
  await resolverAvisos(env.DB, f.record_id);
  return vista(env.DB, g);
}

export async function aprobar(env: Env, ctx: Ctx, id: number, body: { huella?: unknown; enviar_mail?: unknown; recordar_traba?: unknown }) {
  const { f } = await abiertaPara(env, ctx, id);
  // Una persona: desde su sesión en la pantalla o desde su propio Claude (el conector del Hub con su token; pedido de Rodrigo
  // del 15/12/2026: «tenemos un conector del hub especifico para estas cosas»). Nunca una integración (Darwin, Zapier,
  // formularios), nunca mirando como otro y nunca el agente: el usuario del agente no tiene «Aprueba facturas».
  const pantalla = ctx.source === 'crm' && !ctx.tokenId;
  if (!(pantalla || ctx.source === 'mcp') || ctx.realUser) throw new HttpError(403, 'La emisión se aprueba en la pantalla del Hub o desde tu Claude, con tu usuario.');
  if (!(await facturacionConfig(env.DB)).activa) throw new HttpError(403, 'La facturación desde el Hub está apagada (Configuración).');
  if (!apruebaFacturas(env, ctx.user)) throw new HttpError(403, 'No tenés permiso para aprobar facturas.');
  if (f.estado !== 'para_aprobar') throw new HttpError(409, 'No hay una propuesta para aprobar.');
  if (!f.huella || body.huella !== f.huella) throw new HttpError(409, 'La propuesta cambió mientras la mirabas: revisala de nuevo.');
  // tomada_at en blanco: la aprobada queda «sin tomar» y el aviso despierta al agente enseguida para que la emita.
  const g = await pasar(env.DB, f, ['para_aprobar'], { estado: 'aprobada', aprobada_por: ctx.user.id, aprobada_at: now(), aprobada_huella: f.huella, enviar_mail: body.enviar_mail === false ? 0 : 1, tomada_at: null });
  await evento(env.DB, ctx, f.id, 'aprobacion', body.enviar_mail === false ? 'Sin mail.' : null);
  await resolverAvisos(env.DB, f.record_id);
  // «Resolver así la próxima vez»: la traba nueva de esta propuesta pasa a la lista de trabas conocidas (10/12/2026).
  const traba = json<{ traba_nueva?: { titulo?: string; detalle?: string } }>(f.propuesta)?.traba_nueva;
  if (traba?.titulo && body.recordar_traba) {
    const como = typeof body.recordar_traba === 'string' && body.recordar_traba.trim() ? body.recordar_traba : traba.detalle ?? traba.titulo;
    await insertarTraba(env, ctx, { titulo: traba.titulo, como_resolver: como }, f.id);
  }
  return vista(env.DB, g);
}

export async function cancelar(env: Env, ctx: Ctx, id: number, body: { texto?: unknown }) {
  const { f, row } = await abiertaPara(env, ctx, id);
  await puedeResponder(env, ctx, f, row);
  if (!['solicitada', 'en_revision', 'con_preguntas', 'para_aprobar', 'aprobada'].includes(f.estado)) {
    throw new HttpError(409, f.estado === 'emitiendo' ? 'Ya se está grabando en Finnegans: no se puede cancelar.' : 'Esta facturación ya terminó.');
  }
  const t = texto(body.texto, 'el motivo', true);
  const g = await pasar(env.DB, f, ['solicitada', 'en_revision', 'con_preguntas', 'para_aprobar', 'aprobada'], { estado: 'cancelada', pregunta: null });
  await evento(env.DB, ctx, f.id, 'cancelacion', t);
  await resolverAvisos(env.DB, f.record_id);
  if (ctx.user.id !== f.solicitada_por) await avisar(env, ctx, g, { solicitante: true }, `canceló la facturación${t ? `: ${t}` : ''}`);
  return vista(env.DB, g);
}

// ---------- Trabas conocidas (10/12/2026) ----------

// Lo que el agente ya encontró alguna vez y cómo se resuelve. Con una traba de esta lista, el caso sigue siendo normal y se
// emite sin aprobación; con una que no está, frena y pide aprobación. Las ven el agente, los administradores y quienes
// aprueban; las cargan y cambian solo quienes aprueban facturas (en pantalla o desde su Claude).
export interface Traba { id: number; titulo: string; como_resolver: string; activa: number; facturacion_id: number | null; created_by: number | null; created_at: string; updated_at: string | null }

function veTrabas(env: Env, u: User) { return esAgente(u) || apruebaFacturas(env, u); }
function editaTrabas(env: Env, ctx: Ctx) {
  if (ctx.realUser) throw new HttpError(403, 'Mirando como otro usuario no se puede cambiar nada.');
  if (!apruebaFacturas(env, ctx.user)) throw new HttpError(403, 'Las trabas conocidas las cargan quienes aprueban facturas.');
}

export async function listarTrabas(env: Env, ctx: Ctx, todas = false) {
  if (!veTrabas(env, ctx.user)) throw new HttpError(403, 'Las trabas conocidas las ven el agente, los administradores y quienes aprueban facturas.');
  const { results } = await env.DB.prepare(`SELECT t.*, u.name AS creada_por FROM facturacion_trabas t LEFT JOIN users u ON u.id = t.created_by
    ${todas ? '' : 'WHERE t.activa = 1'} ORDER BY t.activa DESC, t.id`).all<Traba & { creada_por: string | null }>();
  return results.map((t) => ({ id: t.id, titulo: t.titulo, como_resolver: t.como_resolver, activa: !!t.activa, facturacion_id: t.facturacion_id, creada_por: t.creada_por, created_at: t.created_at }));
}

async function insertarTraba(env: Env, ctx: Ctx, b: { titulo?: unknown; como_resolver?: unknown }, facturacionId: number | null) {
  const titulo = texto(b.titulo, 'el título de la traba')!.slice(0, 200);
  const como = texto(b.como_resolver, 'cómo se resuelve')!;
  return env.DB.prepare('INSERT INTO facturacion_trabas (titulo, como_resolver, facturacion_id, created_by) VALUES (?, ?, ?, ?) RETURNING *')
    .bind(titulo, como, facturacionId, ctx.user.id).first<Traba>();
}

export async function crearTraba(env: Env, ctx: Ctx, b: { titulo?: unknown; como_resolver?: unknown }) {
  editaTrabas(env, ctx);
  return insertarTraba(env, ctx, b, null);
}

export async function editarTraba(env: Env, ctx: Ctx, id: number, b: { titulo?: unknown; como_resolver?: unknown; activa?: unknown }) {
  editaTrabas(env, ctx);
  const t = await env.DB.prepare('SELECT * FROM facturacion_trabas WHERE id = ?').bind(id).first<Traba>();
  if (!t) throw new HttpError(404, 'No existe esa traba.');
  const titulo = b.titulo !== undefined ? texto(b.titulo, 'el título de la traba')!.slice(0, 200) : t.titulo;
  const como = b.como_resolver !== undefined ? texto(b.como_resolver, 'cómo se resuelve')! : t.como_resolver;
  const activa = b.activa !== undefined ? (b.activa ? 1 : 0) : t.activa;
  return env.DB.prepare('UPDATE facturacion_trabas SET titulo = ?, como_resolver = ?, activa = ?, updated_at = ? WHERE id = ? RETURNING *')
    .bind(titulo, como, activa, now(), id).first<Traba>();
}

// ---------- En espera de algo de afuera (15/12/2026) ----------

// Un bloqueo frena una o varias facturas por algo que no depende del agente ni de quien aprueba (el caso de la mañana del
// 15/12/2026: la A-00006-00010213 de Corporate sin CAE frenaba todas las Factura A de Formas). Lo abre el agente con
// facturacion_esperar; mientras está abierto, las solicitudes que lo esperan quedan «En espera» con su aprobación, sin
// avisos repetidos. Lo marcan resuelto quienes aprueban, los administradores o el agente (cuando ve que ya está), y las
// solicitudes siguen solas. Lo ven los mismos que ven las trabas conocidas.
export interface Bloqueo { id: number; titulo: string; detalle: string | null; responsable: string | null; clave: string | null; facturacion_id: number | null;
  created_by: number | null; created_at: string; resuelto_at: string | null; resuelto_por: number | null; como_se_resolvio: string | null }

async function bloqueoVista(db: D1Database, id: number) {
  const b = await db.prepare('SELECT * FROM facturacion_bloqueos WHERE id = ?').bind(id).first<Bloqueo>();
  return b && !b.resuelto_at ? { id: b.id, titulo: b.titulo, detalle: b.detalle, responsable: b.responsable, desde: b.created_at } : null;
}

function veBloqueos(env: Env, u: User) { return esAgente(u) || apruebaFacturas(env, u) || u.role === 'admin'; }

export async function listarBloqueos(env: Env, ctx: Ctx, todos = false) {
  if (!veBloqueos(env, ctx.user)) throw new HttpError(403, 'Los bloqueos de facturación los ven el agente, los administradores y quienes aprueban facturas.');
  const { results } = await env.DB.prepare(`SELECT b.*, u.name AS resuelto_por_nombre,
      (SELECT json_group_array(json_object('id', f.id, 'record_id', f.record_id, 'pedido', r.name)) FROM facturaciones f JOIN records r ON r.id = f.record_id WHERE f.bloqueo_id = b.id) AS esperando
    FROM facturacion_bloqueos b LEFT JOIN users u ON u.id = b.resuelto_por ${todos ? '' : 'WHERE b.resuelto_at IS NULL'} ORDER BY b.resuelto_at IS NOT NULL, b.id DESC LIMIT 50`)
    .all<Bloqueo & { resuelto_por_nombre: string | null; esperando: string }>();
  return results.map((b) => ({ id: b.id, titulo: b.titulo, detalle: b.detalle, responsable: b.responsable, clave: b.clave, desde: b.created_at,
    resuelto_at: b.resuelto_at, resuelto_por: b.resuelto_por_nombre, como_se_resolvio: b.como_se_resolvio,
    esperando: json<Array<{ id: number; record_id: number; pedido: string }>>(b.esperando) ?? [] }));
}

// El agente deja la solicitud en espera de un bloqueo (lo reusa si ya hay uno abierto con la misma clave o el mismo título).
export async function esperar(env: Env, ctx: Ctx, id: number, a: Record<string, unknown>) {
  soloAgente(ctx);
  const f = await fila(env.DB, id);
  abiertaAgente(f, ['en_revision', 'aprobada', 'emitiendo']);
  if (f.estado === 'emitiendo' && a.grabado !== false) {
    throw new HttpError(409, 'Está emitiendo: solo queda en espera si no se grabó nada (grabado: false). Si se grabó algo, cerrala con facturacion_resultado.');
  }
  let b: Bloqueo | null = null;
  if (a.bloqueo_id != null) {
    b = await env.DB.prepare('SELECT * FROM facturacion_bloqueos WHERE id = ? AND resuelto_at IS NULL').bind(Number(a.bloqueo_id)).first<Bloqueo>();
    if (!b) throw new HttpError(404, 'Ese bloqueo no existe o ya se resolvió.');
  }
  const titulo = a.titulo != null ? corto(texto(a.titulo, 'el título del bloqueo')!, 120) : null;
  const clave = a.clave ? String(a.clave).trim().slice(0, 120) : null;
  if (!b && (clave || titulo)) {
    b = await env.DB.prepare('SELECT * FROM facturacion_bloqueos WHERE resuelto_at IS NULL AND ((? IS NOT NULL AND clave = ?) OR titulo = ?) ORDER BY id LIMIT 1')
      .bind(clave, clave, titulo).first<Bloqueo>();
  }
  const nuevo = !b;
  if (!b) {
    if (!titulo) throw new HttpError(400, 'Falta el título del bloqueo (o bloqueo_id de uno abierto).');
    b = await env.DB.prepare('INSERT INTO facturacion_bloqueos (titulo, detalle, responsable, clave, facturacion_id, created_by) VALUES (?, ?, ?, ?, ?, ?) RETURNING *')
      .bind(titulo, texto(a.detalle, 'el detalle', true), a.responsable ? String(a.responsable).trim().slice(0, 120) : null, clave, f.id,
        ctx.user.agente_facturacion ? null : ctx.user.id).first<Bloqueo>();
  }
  // Con aprobación, vuelve a «aprobada» (la emite cuando se resuelva); sin ella, a la cola para revisarla de nuevo.
  const estado: Estado = f.aprobada_at && f.aprobada_huella ? 'aprobada' : 'solicitada';
  const g = await pasar(env.DB, f, ['en_revision', 'aprobada', 'emitiendo'], { estado, bloqueo_id: b!.id, tomada_at: null, factura_ie: f.estado === 'emitiendo' ? null : f.factura_ie });
  await evento(env.DB, ctx, f.id, 'espera', `${b!.titulo}${b!.responsable ? ` (lo resuelve ${b!.responsable})` : ''}`);
  // Un aviso por bloqueo a quien aprueba (el primero); a quien la pidió, el de su pedido.
  await avisar(env, ctx, g, { solicitante: true, aprobadores: nuevo }, `En espera: ${b!.titulo}`);
  return { ...(await vista(env.DB, g, false)), bloqueo: { id: b!.id, titulo: b!.titulo, nuevo } };
}

export async function resolverBloqueo(env: Env, ctx: Ctx, id: number, a: { como?: unknown }) {
  if (ctx.realUser) throw new HttpError(403, 'Mirando como otro usuario no se puede cambiar nada.');
  if (!veBloqueos(env, ctx.user)) throw new HttpError(403, 'Los bloqueos de facturación los resuelven quienes aprueban facturas, los administradores o el agente.');
  const b = await env.DB.prepare('SELECT * FROM facturacion_bloqueos WHERE id = ?').bind(id).first<Bloqueo>();
  if (!b) throw new HttpError(404, 'No existe ese bloqueo.');
  if (b.resuelto_at) return { ok: true, ya_estaba: true, siguen: 0 };
  const como = texto(a.como, 'cómo se resolvió', true);
  await env.DB.prepare('UPDATE facturacion_bloqueos SET resuelto_at = ?, resuelto_por = ?, como_se_resolvio = ? WHERE id = ? AND resuelto_at IS NULL')
    .bind(now(), ctx.user.agente_facturacion ? null : ctx.user.id, como, id).run();
  const { results } = await env.DB.prepare('SELECT * FROM facturaciones WHERE bloqueo_id = ?').bind(id).all<FacturacionRow>();
  for (const f of results) {
    await env.DB.prepare('UPDATE facturaciones SET bloqueo_id = NULL, tomada_at = NULL, updated_at = ? WHERE id = ?').bind(now(), f.id).run();
    await evento(env.DB, ctx, f.id, 'mensaje', `Se resolvió: ${b.titulo}${como ? ` (${como})` : ''}. Sigue sola.`);
    await resolverAvisos(env.DB, f.record_id);
  }
  return { ok: true, siguen: results.length };
}

// ---------- Bandeja «Facturación» (15/12/2026) ----------

// Todas las facturas en curso en una pantalla, con quién tiene la pelota (pedido de Rodrigo del 15/12/2026: «no termino de
// entender si hay pendientes»). Grupos, uno por solicitud:
//   - me_toca: algo que hace quien mira (aprobar, si aprueba; contestar una pregunta o un error sin grabar, si puede contestar).
//   - aprobacion: esperando que apruebe otro (lo ve quien la pidió, para saber a quién pedirle que apure).
//   - agente: en manos del agente (en cola, revisando, aprobada para emitir, emitiendo).
//   - en_espera: esperando algo de afuera (un bloqueo); sigue sola cuando se resuelve.
//   - emitidas: todas las facturas emitidas, de cualquier fecha (17/12/2026, Ro: «no veo todas las facturas que ya están
//     aprobadas pasadas»; antes eran solo las de hoy). Salen de las facturas adjuntas a los pedidos (files kind 'factura'):
//     las que emitió el agente y las que se hicieron directo en Finnegans y trajo el sincronizador. `desde`/`hasta` (fecha
//     de la factura) las acotan; sin fechas, todas (regla del 16/12), hasta las HISTORIAL_MAX más nuevas.
//   - error: cerradas con error en los últimos 7 días, salvo que el pedido ya se haya facturado.
// Quién ve qué: quienes aprueban y los administradores, todas; el resto, las que pidió y las de los pedidos que son suyos
// (los mismos de «Qué ve»: propios, de su equipo si gerencia, de quienes atiende si es back office).
export type GrupoBandeja = 'me_toca' | 'aprobacion' | 'agente' | 'en_espera' | 'emitidas' | 'error';
export const GRUPOS_BANDEJA: GrupoBandeja[] = ['me_toca', 'aprobacion', 'agente', 'en_espera', 'emitidas', 'error'];

// Se puede aprobar en lote: propuesta sin nada que frene (sin avisos, sin cambios de ficha, sin traba nueva).
function aprobableEnLote(f: FacturacionRow) {
  if (f.estado !== 'para_aprobar' || !f.huella) return false;
  const p = json<{ avisos?: unknown[]; cambios_ficha?: unknown[]; traba_nueva?: unknown }>(f.propuesta);
  return !!p && !(p.avisos ?? []).length && !(p.cambios_ficha ?? []).length && !p.traba_nueva;
}

export interface ItemBandeja { id: number | string; record_id: number; pedido: string; grupo: GrupoBandeja; estado: Estado; pelota: string; letra: string | null;
  total: number | null; solicitada_por: string | null; desde: string; factura: string | null; directa: boolean; con_alertas: boolean; lote: { huella: string | null } | null;
  // Solo en las emitidas: fecha de la factura (AAAA-MM-DD) y si salió por el Hub o directo en Finnegans.
  fecha?: string | null; origen?: 'hub' | 'finnegans' }

const HISTORIAL_MAX = 1000;
const diaOk = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

// La bandeja y su contador usan las mismas 300 solicitudes, antes de filtrar por persona.
// Resolver «es suyo» en SQL evita hasta dos consultas por pedido para una gerencia.
// Sin propietario, solo se la mostramos a quien la pidió o a quien puede ver todas.
function pendientesBandeja(env: Env, u: User) {
  const aprueba = apruebaFacturas(env, u);
  const todas = aprueba || u.role === 'admin' || !!u.agente_facturacion;
  const visible = todas ? '1' : `(f.solicitada_por = ${Number(u.id)} OR (r.owner_id IS NOT NULL AND ${suyoSql('r', u)}))`;
  const desde = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const sql = `SELECT f.id, f.estado, f.bloqueo_id, ${visible} AS visible
    FROM facturaciones f JOIN records r ON r.id = f.record_id
    WHERE f.estado NOT IN ('emitida', 'cancelada') AND (f.estado <> 'error' OR f.cerrada_at >= ?)
      -- Un error que ya quedó atrás (después se pidió de nuevo, o el pedido se facturó) no se muestra (15/12/2026: el 32096
      -- figuraba «No se pudo facturar» aunque la factura había salido en la solicitud siguiente; 17/12/2026: el 32087 se
      -- terminó de facturar a mano en Finnegans y seguía en «Con error»). Facturado: tiene factura adjunta o Finnegans dice
      -- que no queda nada por facturar (sin el dato, el error se sigue mostrando).
      AND NOT (f.estado = 'error' AND (EXISTS (SELECT 1 FROM facturaciones g WHERE g.record_id = f.record_id AND g.id > f.id)
        OR EXISTS (SELECT 1 FROM files x WHERE x.record_id = f.record_id AND x.kind = 'factura')
        OR COALESCE(CAST(json_extract(r.props, '$.importe_por_facturar') AS REAL), 1) <= 0))
    ORDER BY f.id DESC LIMIT 300`;
  return { sql, desde, todas, aprueba };
}

export async function bandeja(env: Env, ctx: Ctx, opts: { desde?: unknown; hasta?: unknown } = {}) {
  const u = ctx.user;
  if (u.role === 'viewer') throw new HttpError(403, 'No tenés acceso a la facturación.');
  const { sql, desde, todas, aprueba } = pendientesBandeja(env, u);
  const { results } = await env.DB.prepare(`SELECT f.*, r.name AS pedido_nombre, r.props AS pedido_props,
      us.name AS solicitante_nombre, b.titulo AS bloqueo_titulo, b.responsable AS bloqueo_responsable
    FROM (${sql}) pendientes JOIN facturaciones f ON f.id = pendientes.id
    JOIN records r ON r.id = f.record_id LEFT JOIN users us ON us.id = f.solicitada_por
    LEFT JOIN facturacion_bloqueos b ON b.id = f.bloqueo_id AND b.resuelto_at IS NULL
    WHERE pendientes.visible ORDER BY f.id DESC`).bind(desde)
    .all<FacturacionRow & { pedido_nombre: string; pedido_props: string; solicitante_nombre: string | null; bloqueo_titulo: string | null; bloqueo_responsable: string | null }>();
  const quienes = await quienesAprueban(env);
  const otrosAprueban = quienes.filter((q) => q.id !== u.id).map((q) => q.name.split(' ')[0]);
  const items: ItemBandeja[] = [];
  for (const f of results) {
    const pregunta = f.estado === 'con_preguntas' ? json<{ texto: string; error?: boolean }>(f.pregunta) : null;
    const prop = json<{ tabla?: Record<string, unknown>; avisos?: string[]; traba_nueva?: { titulo: string } | null }>(f.propuesta);
    const tabla = prop?.tabla ?? {};
    let grupo: GrupoBandeja | null; let pelota: string;
    if (f.estado === 'error') { grupo = 'error'; pelota = `No se pudo facturar${f.error ? `: ${preguntaCorta(f.error)}` : ''}`; }
    else if (f.bloqueo_id) { grupo = 'en_espera'; pelota = `En espera: ${f.bloqueo_titulo ?? 'un bloqueo'}${f.bloqueo_responsable ? ` (lo resuelve ${f.bloqueo_responsable})` : ''}`; }
    else if (f.estado === 'para_aprobar') {
      grupo = aprueba ? 'me_toca' : 'aprobacion';
      pelota = aprueba ? (prop?.traba_nueva ? `Te toca aprobar · traba nueva: ${prop.traba_nueva.titulo}` : 'Te toca aprobar')
        : `Esperando la aprobación${otrosAprueban.length ? ` de ${otrosAprueban.join(' o ')}` : ''}`;
    } else if (f.estado === 'con_preguntas') {
      grupo = 'me_toca';
      pelota = pregunta?.error ? `No se pudo facturar: ${preguntaCorta(pregunta.texto.replace(/^No se pudo facturar:\s*/, ''))}` : `Te pregunta: ${preguntaCorta(pregunta?.texto ?? '')}`;
    } else {
      grupo = 'agente';
      pelota = f.estado === 'solicitada' ? 'En cola: la toma el agente' : f.estado === 'en_revision' ? 'El agente la está revisando'
        : f.estado === 'aprobada' ? (f.directa ? 'Caso normal: el agente la emite' : 'Aprobada: el agente la emite') : 'Emitiendo en Finnegans';
    }
    if (!grupo) continue;
    const props = propsDe({ props: f.pedido_props });
    items.push({
      id: f.id, record_id: f.record_id, pedido: f.pedido_nombre, grupo, estado: f.estado, pelota: corto(pelota, 120),
      letra: letraDe(tabla.comprobante), total: Number(tabla.total ?? props.hs_total_price ?? 0) || null,
      solicitada_por: f.solicitante_nombre, desde: f.updated_at ?? f.created_at,
      factura: f.factura_numero, directa: !!f.directa, con_alertas: !!(prop?.avisos?.length || prop?.traba_nueva),
      // Aprobar en lote (solo quien aprueba, en la pantalla): propuestas sin nada que frene.
      lote: aprueba && aprobableEnLote(f) ? { huella: f.huella } : null,
    });
  }
  const orden: Record<GrupoBandeja, number> = { me_toca: 0, error: 1, en_espera: 2, aprobacion: 3, agente: 4, emitidas: 5 };
  items.sort((a, b) => orden[a.grupo] - orden[b.grupo] || a.desde.localeCompare(b.desde));
  const hist = await historialEmitidas(env, ctx, todas, { desde: diaOk(opts.desde), hasta: diaOk(opts.hasta) });
  items.push(...hist.items);
  const cuantos = Object.fromEntries(GRUPOS_BANDEJA.map((g) => [g, items.filter((i) => i.grupo === g).length])) as Record<GrupoBandeja, number>;
  cuantos.emitidas = hist.total;
  return { cuantos, me_toca: cuantos.me_toca, puede_aprobar: aprueba && !ctx.realUser, items,
    emitidas: { total: hist.total, mostradas: hist.items.length, desde: diaOk(opts.desde), hasta: diaOk(opts.hasta) } };
}

// Las facturas emitidas, de cualquier fecha, para la bandeja (grupo «emitidas»): las adjuntas a los pedidos (las del agente y
// las hechas directo en Finnegans que trajo el sincronizador). Una consulta para la lista y otra para el total.
async function historialEmitidas(env: Env, ctx: Ctx, todas: boolean, rango: { desde: string | null; hasta: string | null }) {
  const u = ctx.user;
  // Fecha de la factura: la de Finnegans si viene como AAAA-MM-DD…, si no, cuándo quedó adjunta.
  const fecha = `COALESCE(CASE WHEN json_extract(x.meta, '$.fecha') GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*' THEN substr(json_extract(x.meta, '$.fecha'), 1, 10) END, substr(x.created_at, 1, 10))`;
  const quien = todas ? '1' : `(${suyoSql('r', u)} OR EXISTS (SELECT 1 FROM facturaciones q WHERE q.record_id = x.record_id AND q.solicitada_por = ${Number(u.id)}))`;
  const where = `x.kind = 'factura' AND r.object_type = 'order' AND ${quien} AND (?1 IS NULL OR ${fecha} >= ?1) AND (?2 IS NULL OR ${fecha} <= ?2)`;
  const [lista, total] = await Promise.all([
    env.DB.prepare(`SELECT x.id, x.record_id, x.source_ref, x.meta, x.created_at, ${fecha} AS fecha, r.name AS pedido, r.props AS pedido_props,
        f.id AS fact_id, f.directa, us.name AS solicitante
      FROM files x JOIN records r ON r.id = x.record_id
      LEFT JOIN facturaciones f ON f.id = (SELECT g.id FROM facturaciones g WHERE g.record_id = x.record_id AND g.estado = 'emitida'
        AND UPPER(TRIM(g.factura_ie)) = UPPER(TRIM(x.source_ref)) ORDER BY g.id DESC LIMIT 1)
      LEFT JOIN users us ON us.id = f.solicitada_por
      WHERE ${where} ORDER BY fecha DESC, x.id DESC LIMIT ${HISTORIAL_MAX}`).bind(rango.desde, rango.hasta)
      .all<{ id: number; record_id: number; source_ref: string; meta: string; created_at: string; fecha: string; pedido: string; pedido_props: string;
        fact_id: number | null; directa: number | null; solicitante: string | null }>(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM files x JOIN records r ON r.id = x.record_id WHERE ${where}`).bind(rango.desde, rango.hasta).first<{ n: number }>(),
  ]);
  const items: ItemBandeja[] = lista.results.map((x) => {
    const m = json<{ numero?: string; documento?: string; total?: number | string | null; cae?: string | null }>(x.meta) ?? {};
    const numero = m.numero || m.documento || x.source_ref;
    const props = propsDe({ props: x.pedido_props });
    const origen = x.fact_id ? 'hub' : 'finnegans';
    return {
      id: `f${x.id}`, record_id: x.record_id, pedido: x.pedido, grupo: 'emitidas', estado: 'emitida',
      pelota: origen === 'finnegans' ? 'Emitida directo en Finnegans' : 'Emitida desde el Hub',
      letra: null, total: Number(m.total ?? props.hs_total_price ?? 0) || null, solicitada_por: x.solicitante,
      desde: x.created_at, factura: numero, directa: !!x.directa, con_alertas: false, lote: null, fecha: x.fecha, origen,
    };
  });
  return { items, total: total?.n ?? items.length };
}

// Una sola consulta, sin traer propuestas, comprobantes, nombres ni historial para pintar un número.
export async function bandejaCuantos(env: Env, ctx: Ctx) {
  if (ctx.user.role === 'viewer') return { me_toca: 0 };
  const { sql, desde, aprueba } = pendientesBandeja(env, ctx.user);
  const total = await env.DB.prepare(`SELECT COUNT(*) AS n FROM (${sql}) pendientes
    WHERE visible AND bloqueo_id IS NULL AND (estado = 'con_preguntas' OR (estado = 'para_aprobar' AND ?))`)
    .bind(desde, Number(aprueba)).first<number>('n');
  return { me_toca: total ?? 0 };
}

// Aprobar varias de una (en la pantalla): cada una con su huella, solo las que no tienen nada que frene. Usa la misma
// aprobación que el botón del pedido; una que falle no frena a las demás.
export async function aprobarLote(env: Env, ctx: Ctx, body: { items?: unknown; enviar_mail?: unknown }) {
  const lista = Array.isArray(body.items) ? body.items.slice(0, 50) as Array<{ id?: unknown; huella?: unknown }> : [];
  if (!lista.length) throw new HttpError(400, 'No hay facturas para aprobar.');
  const resultados = [];
  for (const it of lista) {
    const id = Number(it.id);
    try {
      const f = await fila(env.DB, id);
      if (!aprobableEnLote(f)) throw new HttpError(409, 'Tiene algo para mirar: aprobala desde el pedido.');
      await aprobar(env, ctx, id, { huella: it.huella, enviar_mail: body.enviar_mail });
      resultados.push({ id, ok: true });
    } catch (e) {
      if (e instanceof HttpError && e.status === 403) throw e;
      resultados.push({ id, ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return { aprobadas: resultados.filter((r) => r.ok).length, resultados };
}

// ---------- El agente (por el MCP) ----------

function soloAgente(ctx: Ctx) {
  if (!esAgente(ctx.user)) throw new HttpError(403, 'Solo el agente de facturación (o un administrador) trabaja las solicitudes.');
}

// Las solicitudes que esperan al agente: nuevas o contestadas (revisar), aprobadas (emitir) y en revisión abandonadas. Las tomadas hace menos de 30
// minutos no, salvo que se pida una por id.
export async function pendientesAgente(env: Env, ctx: Ctx) {
  soloAgente(ctx);
  const { results } = await env.DB.prepare(`SELECT f.*, r.name AS pedido_nombre FROM facturaciones f JOIN records r ON r.id = f.record_id
    WHERE f.estado IN ('solicitada', 'en_revision', 'aprobada', 'emitiendo') AND f.bloqueo_id IS NULL ORDER BY f.id`).all<FacturacionRow & { pedido_nombre: string }>();
  // Las «en revisión» solo si la corrida que las tomó se cortó (más de 30 minutos): las retoma otra.
  const solicitudes = results.filter((f) => f.estado !== 'en_revision' || !f.tomada_at || Date.now() - Date.parse(f.tomada_at) >= TOMA_DURA).map((f) => ({
    id: f.id, pedido: f.pedido_nombre, record_id: f.record_id, pedido_finnegans: f.pedido_finnegans, estado: f.estado,
    accion: f.estado === 'aprobada' ? 'emitir' : f.estado === 'emitiendo' ? 'retomar_emision' : 'revisar',
    tomada: !!f.tomada_at && Date.now() - Date.parse(f.tomada_at) < TOMA_DURA,
  }));
  // Los bloqueos abiertos (15/12/2026): el agente mira si ya se resolvieron (por ejemplo, si la factura que frenaba ya tiene
  // CAE) y, si es así, los marca resueltos con facturacion_bloqueos; las solicitudes que esperaban siguen solas.
  const { results: bl } = await env.DB.prepare(`SELECT b.*, (SELECT COUNT(*) FROM facturaciones f WHERE f.bloqueo_id = b.id) AS esperando
    FROM facturacion_bloqueos b WHERE b.resuelto_at IS NULL ORDER BY b.id`).all<Bloqueo & { esperando: number }>();
  return [...solicitudes, ...bl.map((b) => ({ id: null, accion: 'revisar_bloqueo', bloqueo_id: b.id, titulo: b.titulo, clave: b.clave, esperando: b.esperando }))];
}

// Tomar una solicitud: devuelve todo lo que el agente necesita (pedido, historial, propuesta y aprobación) y qué hacer.
export async function tomar(env: Env, ctx: Ctx, id: number, a: { sesion?: unknown }) {
  soloAgente(ctx);
  const cfg = await facturacionConfig(env.DB);
  if (!cfg.activa) throw new HttpError(403, 'La facturación desde el Hub está apagada (Configuración): no tomes nada.');
  let f = await fila(env.DB, id);
  if (f.tomada_at && Date.now() - Date.parse(f.tomada_at) < TOMA_DURA && ['en_revision'].includes(f.estado)) {
    throw new HttpError(409, 'Otro agente la está trabajando (la tomó hace menos de 30 minutos).');
  }
  const sesion = a.sesion ? String(a.sesion).slice(0, 500) : f.agente_sesion;
  let accion: 'revisar' | 'emitir' | 'retomar_emision' | 'nada';
  if (f.bloqueo_id) accion = 'nada';   // en espera de un bloqueo: sigue sola cuando se resuelva
  else if (f.estado === 'solicitada') {
    f = await pasar(env.DB, f, ['solicitada'], { estado: 'en_revision', tomada_at: now(), agente_sesion: sesion });
    accion = 'revisar';
  } else if (f.estado === 'en_revision') {
    f = await pasar(env.DB, f, ['en_revision'], { tomada_at: now(), agente_sesion: sesion });
    accion = 'revisar';
  } else if (f.estado === 'aprobada') {
    f = await pasar(env.DB, f, ['aprobada'], { tomada_at: now(), agente_sesion: sesion });
    accion = 'emitir';
  } else if (f.estado === 'emitiendo') {
    f = await pasar(env.DB, f, ['emitiendo'], { tomada_at: now(), agente_sesion: sesion });
    accion = 'retomar_emision';
  } else accion = 'nada';
  const row = await getRow(env.DB, f.record_id, 'order');
  const base = (env.APP_URL ?? '').replace(/\/$/, '');
  const cuerpo = json<{ body?: unknown }>(f.propuesta)?.body;
  return {
    accion,
    // Imprimible del mail y del PDF: en FP DEMO, siempre «FP DEMO Proforma» (17/12/2026); en Formas, el del skill.
    imprimible: esDemo(cuerpo) ? IMPRIMIBLE_FP_DEMO : null,
    // Emisión directa de los casos normales y las trabas que ya se conocen (10/12/2026).
    emision_directa: { activa: cfg.directa, tope: cfg.tope_directa },
    trabas_conocidas: accion === 'revisar' || accion === 'emitir' ? (await listarTrabas(env, ctx)).map(({ id: tid, titulo, como_resolver }) => ({ id: tid, titulo, como_resolver })) : [],
    instrucciones: {
      revisar: 'Revisá el pedido como dice el skill facturar-en-finnegans (solo lecturas en Finnegans). Contá lo que vas viendo con facturacion_mensaje. '
        + 'Si algo es de criterio, preguntá con facturacion_preguntar y terminá. Si está todo, mandá la tabla y el body con facturacion_proponer. '
        + (cfg.directa
          ? 'Si el caso es normal (criterio del skill, sección «Emisión directa») mandala con directa: true y los controles que hiciste: si el Hub contesta '
            + 'directa: true, seguí en esta misma corrida como en «emitir». Si encontraste algo que no está en trabas_conocidas ni en el skill, mandala con '
            + 'traba_nueva (título y detalle) y terminá: la revisa una persona. '
          : 'La emisión directa está apagada: toda propuesta espera la aprobación de una persona. ')
        + 'No grabes nada en Finnegans sin que la solicitud esté aprobada en el Hub.',
      emitir: 'La propuesta está aprobada. Volvé a armar el body con los datos de hoy. La fecha (dentro del mismo mes), el número de comprobante y la '
        + 'IdentificacionExterna no forman parte de lo aprobado: si solo cambió eso, NO propongas de nuevo. '
        + 'Si cambió otra cosa o algo cambió en Finnegans, mandá una propuesta nueva con facturacion_proponer y terminá. Si no, llamá a facturacion_emitiendo '
        + 'con la IdentificacionExterna ANTES del POST, grabá, controlá con el GET, pedí el CAE según el skill y terminá con facturacion_resultado.'
        + imprimibleTxt(cuerpo),
      retomar_emision: 'Una sesión anterior empezó a grabar y no terminó. NO repitas el POST: hacé GET facturaVenta/<factura_ie>. Si existe, seguí desde ahí '
        + '(control y CAE) y terminá con facturacion_resultado; si da 404, nada quedó grabado: terminá con facturacion_resultado estado error explicándolo.',
      nada: f.bloqueo_id ? 'Está en espera de un bloqueo (en_espera): no hagas nada; sigue sola cuando se resuelva.' : 'No hay nada para hacer con esta solicitud ahora.',
    }[accion],
    solicitud: await vista(env.DB, f),
    aprobada_huella: f.aprobada_huella,
    pedido: { id: row.id, nombre: row.name, url: `${base}/orders/${row.id}`, propiedades: propsDe(row) },
  };
}

function abiertaAgente(f: FacturacionRow, estados: Estado[]) {
  if (!estados.includes(f.estado)) throw new HttpError(409, `La solicitud está en «${f.estado}»: esto no corresponde ahora.`);
}

export async function mensajeAgente(env: Env, ctx: Ctx, id: number, a: { texto?: unknown }) {
  soloAgente(ctx);
  const f = await fila(env.DB, id);
  abiertaAgente(f, ['en_revision', 'aprobada', 'emitiendo']);
  await evento(env.DB, ctx, f.id, 'mensaje', texto(a.texto, 'el mensaje'));
  return { ok: true };
}

// Después de emitir: si salió el mail de la factura (desde Finnegans, «Enviar por Mail») y a quién, o por qué no.
// Regla de Rodrigo (17/12/2026): toda factura de FP DEMO sale con el imprimible «FP DEMO Proforma», nunca otro; las de
// Formas Publicitarias SA siguen con los de siempre y nunca con ese. El agente informa con qué imprimible salió el mail y el
// Hub rechaza el que no corresponde.
export async function mailAgente(env: Env, ctx: Ctx, id: number, a: { enviado?: unknown; texto?: unknown; imprimible?: unknown }) {
  soloAgente(ctx);
  const f = await fila(env.DB, id);
  if (f.estado !== 'emitida') throw new HttpError(409, 'El mail se informa después de facturacion_resultado con estado emitida.');
  let t = texto(a.texto, 'a quién salió (o por qué no)')!;
  const ok = a.enviado !== false;
  const imprimible = String(a.imprimible ?? '').trim();
  const demo = esDemo(json<{ body?: unknown }>(f.propuesta)?.body);
  if (ok && demo && imprimible !== IMPRIMIBLE_FP_DEMO) {
    throw new HttpError(400, imprimible
      ? `En FP DEMO la factura sale siempre con el imprimible «${IMPRIMIBLE_FP_DEMO}», no con «${imprimible}». Volvé a mandarla con ese.`
      : `Falta imprimible. En FP DEMO la factura sale siempre con «${IMPRIMIBLE_FP_DEMO}»: decí con cuál salió.`);
  }
  if (ok && !demo && imprimible === IMPRIMIBLE_FP_DEMO) throw new HttpError(400, `«${IMPRIMIBLE_FP_DEMO}» es solo para facturas de FP DEMO.`);
  if (ok && imprimible) t = `${t} (imprimible «${imprimible.slice(0, 80)}»)`;
  await evento(env.DB, ctx, f.id, ok ? 'mail' : 'mail_error', t);
  await nota(env, ctx, f.record_id, ok ? `Mail de la factura ${f.factura_numero ?? ''} enviado: ${t}`.replace('  ', ' ') : `El mail de la factura ${f.factura_numero ?? ''} no salió: ${t}`.replace('  ', ' '));
  // Solo a quien la pidió, en el mismo aviso de la factura emitida (reemplaza al «Emitida»): la que la tiene que mandar es ella.
  if (!ok) await avisar(env, ctx, f, { solicitante: true }, `Emitida ${f.factura_numero ?? ''}, pero el mail no salió: mandala vos`.replace('  ', ' '));
  return { ok: true };
}

// Una persona confirma que el mail de la factura ya salió (lo mandó a mano o vio que Finnegans lo mandó): la marca «Mail sin
// enviar» del pedido se va. Lo pueden hacer quien la pidió, quien aprueba facturas o quien puede pedirla en ese pedido
// (pedido de Rodrigo del 16/12/2026).
export async function confirmarMail(env: Env, ctx: Ctx, id: number, body: { texto?: unknown }) {
  const { f, row } = await abiertaPara(env, ctx, id);
  await puedeResponder(env, ctx, f, row);
  if (f.estado !== 'emitida') throw new HttpError(409, 'Solo se confirma el mail de una factura ya emitida.');
  const previo = await mailDe(env.DB, f.id);
  if (previo?.enviado) throw new HttpError(409, 'El mail ya figura como enviado.');
  const t = texto(body.texto, 'cómo salió', true);
  await evento(env.DB, ctx, f.id, 'mail', t ? `Confirmado a mano: ${t}` : 'Confirmado a mano.');
  await nota(env, ctx, f.record_id, `Mail de la factura ${f.factura_numero ?? ''} confirmado como enviado${t ? `: ${t}` : '.'}`.replace('  ', ' '));
  await resolverAvisos(env.DB, f.record_id);
  return vista(env.DB, await fila(env.DB, f.id));
}

export async function preguntar(env: Env, ctx: Ctx, id: number, a: { texto?: unknown; opciones?: unknown; titulo?: unknown }) {
  soloAgente(ctx);
  const f = await fila(env.DB, id);
  abiertaAgente(f, ['en_revision', 'aprobada']);
  const t = texto(a.texto, 'la pregunta')!;
  const opciones = Array.isArray(a.opciones) ? a.opciones.map((o) => String(o).trim().slice(0, 200)).filter(Boolean).slice(0, 6) : [];
  // La aprobación no se borra (15/12/2026): si después de la respuesta la propuesta es la misma, sigue aprobada.
  const g = await pasar(env.DB, f, ['en_revision', 'aprobada'], { estado: 'con_preguntas', pregunta: JSON.stringify({ texto: t, opciones }) });
  await evento(env.DB, ctx, f.id, 'pregunta', t);
  const titulo = a.titulo ? String(a.titulo).trim() : '';
  await avisar(env, ctx, g, { solicitante: true, aprobadores: true }, `Te pregunta: ${titulo || preguntaCorta(t)}`);
  return vista(env.DB, g, false);
}

// La huella del body: SHA-256 del JSON con las claves ordenadas (el agente la calcula igual para comparar).
export function canonico(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonico).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonico((v as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}
async function sha256(t: string) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
// La huella de lo que se aprueba: el body sin el número de comprobante. El número es correlativo y lo toma el agente al
// emitir (última con CAE + 1): si otra factura se lo gana entre la aprobación y la emisión, la aprobación sigue valiendo
// (07/12/2026: el 31983 tuvo que volver a aprobarse solo por el número).
//
// Desde el 15/12/2026 tampoco la fecha ni la IdentificacionExterna: la fecha se aprueba por mes («2026-12»), así una propuesta
// del 14/12 que se emite el 15/12 sigue aprobada (esa mañana se perdieron tres aprobaciones solo por la fecha). Si cambia el
// mes, cambia la huella y hay que volver a aprobar. Que la fecha no sea futura lo controla facturacion_emitiendo.
const SIN_APROBAR = ['NumeroComprobante', 'IdentificacionExterna', 'Fecha', 'FechaComprobante'];
const esObjeto = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
export const fechaDe = (body: unknown) => (esObjeto(body) ? String(body.FechaComprobante ?? body.Fecha ?? '').slice(0, 10) : '');
export async function huellaDe(body: unknown) {
  if (!esObjeto(body)) return sha256(canonico(body));
  const resto: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(body)) if (!SIN_APROBAR.includes(k)) resto[k] = v;
  resto['_mes'] = fechaDe(body).slice(0, 7) || null;
  return sha256(canonico(resto));
}
// Las de antes, para las aprobadas antes de cada cambio: sin el número (07/12/2026) y con el número.
async function huellaSinNumero(body: unknown) {
  if (!esObjeto(body) || !('NumeroComprobante' in body)) return sha256(canonico(body));
  const { NumeroComprobante: _n, ...resto } = body;
  return sha256(canonico(resto));
}
const huellaConNumero = (body: unknown) => sha256(canonico(body));
async function coincideConAprobada(f: FacturacionRow, body: unknown) {
  if (!f.aprobada_huella) return false;
  return [await huellaDe(body), await huellaSinNumero(body), await huellaConNumero(body)].includes(f.aprobada_huella);
}
// Hoy en Argentina (UTC-3, sin horario de verano).
const hoyAR = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);

// ¿Se puede emitir sin aprobación? (10/12/2026) El agente dice que el caso es normal; el Hub lo confirma con lo que puede
// controlar por su cuenta. Devuelve el motivo por el que no, o null si se puede.
// FP DEMO (empresa 7 de Finnegans, lo que no lleva IVA; nunca pide CAE): se emite directo aunque el Hub no tenga el saldo
// de Finnegans y sin tope (Rodrigo, 10/12/2026: «lo de demo que no pida aprobación tampoco, se hacen sin IVA y se facturan
// de una»). Si el saldo está, igual se controla.
export const IMPRIMIBLE_FP_DEMO = 'FP DEMO Proforma';
const esDemo = (body: unknown) => !!body && typeof body === 'object' && String((body as Record<string, unknown>).EmpresaCodigo ?? '').trim() === '7';

async function motivoNoDirecta(env: Env, f: FacturacionRow, cfg: FacturacionConfig, p: { tabla: Record<string, unknown>; body: unknown; avisos: string[]; cambios_ficha: string[]; traba_nueva: { titulo: string } | null; controles: string[] }) {
  const demo = esDemo(p.body);
  if (!cfg.directa) return 'La emisión sin aprobación está apagada (Configuración → Facturación).';
  if (p.traba_nueva) return `Traba nueva: ${p.traba_nueva.titulo}`;
  if (p.avisos.length) return 'La propuesta tiene avisos para revisar.';
  if (p.cambios_ficha.length) return 'Hay que cambiar la ficha del cliente.';
  if (!p.controles.length) return 'El agente no detalló qué controló.';
  const neto = Number(p.tabla.neto);
  if (!Number.isFinite(neto) || neto <= 0) return 'La tabla no tiene el neto.';
  const total = Number(p.tabla.total);
  if (!demo && cfg.tope_directa != null && (!Number.isFinite(total) || total > cfg.tope_directa)) return `El total supera el tope para emitir sin aprobación ($ ${cfg.tope_directa.toLocaleString('es-AR')}).`;
  const row = await env.DB.prepare('SELECT id, props FROM records WHERE id = ?').bind(f.record_id).first<{ id: number; props: string }>();
  if (!row) return 'No se encontró el pedido.';
  const props = propsDe(row);
  if (props.hs_pipeline_stage === ANULADO) return 'El pedido está anulado.';
  if (await yaFacturado(env.DB, row)) return 'El pedido ya figura facturado.';
  // Lo que falta facturar: lo que dice Finnegans, descontando lo emitido desde el Hub mientras Finnegans no se actualiza.
  const porFacturar = Number(props.importe_por_facturar ?? NaN);
  const conSaldo = Number.isFinite(porFacturar) && porFacturar > 0;
  if (!conSaldo && !demo) return 'El Hub no tiene de Finnegans el saldo por facturar del pedido: no puede controlarlo.';
  const totalPedido = Number(props.hs_total_price ?? 0);
  const disponible = Math.min(conSaldo ? porFacturar : Infinity, totalPedido > 0 ? totalPedido - (await netoFacturadoHub(env.DB, f.record_id)) : Infinity);
  if (neto > disponible + 1) return `El neto ($ ${neto.toLocaleString('es-AR')}) supera lo que falta facturar del pedido ($ ${Math.max(0, disponible).toLocaleString('es-AR')}).`;
  return null;
}

function separar(v: unknown, esSegundo: (x: Record<string, unknown>) => boolean): [string[], string[]] {
  const uno: string[] = [], dos: string[] = [];
  for (const x of Array.isArray(v) ? v.slice(0, 20) : []) {
    if (x && typeof x === 'object') {
      const o = x as Record<string, unknown>;
      const t = String(o.texto ?? '').trim().slice(0, 1000);
      if (t) (esSegundo(o) ? dos : uno).push(t);
    } else {
      const t = String(x ?? '').trim().slice(0, 1000);
      if (t) uno.push(t);
    }
  }
  return [uno, dos];
}

const CAMPOS_CAMBIO: Array<[string, string]> = [['comprobante', 'Comprobante'], ['cliente', 'Cliente'], ['cuit', 'CUIT'], ['fecha', 'Fecha'],
  ['condicion', 'Condición'], ['neto', 'Neto'], ['iva', 'IVA'], ['percepcion', 'Percepción'], ['total', 'Total']];
function queCambio(antes: Record<string, unknown> | undefined, ahora: Record<string, unknown>) {
  if (!antes) return [];
  const txt = (v: unknown) => (v == null || v === '' ? null : typeof v === 'number' ? (plata(v) ?? String(v)) : String(v).slice(0, 80));
  const out = CAMPOS_CAMBIO.filter(([k]) => canonico(antes[k] ?? null) !== canonico(ahora[k] ?? null)).map(([k, campo]) => ({ campo, antes: txt(antes[k]), ahora: txt(ahora[k]) }));
  if (canonico(antes.items ?? null) !== canonico(ahora.items ?? null)) out.push({ campo: 'Productos', antes: null, ahora: null });
  return out.slice(0, 5);
}

export async function proponer(env: Env, ctx: Ctx, id: number, a: { tabla?: unknown; body?: unknown; avisos?: unknown; cambios_ficha?: unknown; directa?: unknown; controles?: unknown; traba_nueva?: unknown }) {
  soloAgente(ctx);
  const f = await fila(env.DB, id);
  abiertaAgente(f, ['en_revision', 'aprobada']);
  if (!a.body || typeof a.body !== 'object' || Array.isArray(a.body)) throw new HttpError(400, 'Falta el body que se va a mandar a Finnegans (un objeto).');
  const tabla = a.tabla && typeof a.tabla === 'object' && !Array.isArray(a.tabla) ? a.tabla as Record<string, unknown> : null;
  if (!tabla) throw new HttpError(400, 'Falta la tabla de validación.');
  const tn = a.traba_nueva && typeof a.traba_nueva === 'object' ? a.traba_nueva as Record<string, unknown> : null;
  const traba_nueva = tn && String(tn.titulo ?? '').trim()
    ? { titulo: String(tn.titulo).trim().slice(0, 200), detalle: String(tn.detalle ?? '').trim().slice(0, MAX_TEXTO) } : null;
  // Avisos y cambios de ficha con nivel (15/12/2026): solo lo que frena va a aprobación. Un texto suelto cuenta como que
  // frena (como siempre). {nivel: 'info'} es algo para saber que no cambia la factura: queda en `notas`. Un cambio de ficha
  // {tipo: 'arca'} alinea la ficha con ARCA (razón social, domicilio fiscal, categoría de IVA) o pone la condición del
  // pedido como la de siempre: lo hace el agente antes de grabar y no frena; cualquier otro cambio de ficha sí.
  const [avisos, notas] = separar(a.avisos, (x) => x.nivel === 'info');
  const [cambios_ficha, cambios_arca] = separar(a.cambios_ficha, (x) => x.tipo === 'arca');
  const propuesta = {
    tabla, body: a.body,
    avisos, notas, cambios_ficha, cambios_arca,
    controles: Array.isArray(a.controles) ? a.controles.map((c) => String(c).slice(0, 300)).filter(Boolean).slice(0, 20) : [],
    traba_nueva,
    no_directa: null as string | null,
    // Si ya había una propuesta, qué cambió de lo que se lee (tarjeta corta, 15/12/2026): «Fecha: 14/12 → 15/12».
    que_cambio: queCambio(json<{ tabla?: Record<string, unknown> }>(f.propuesta)?.tabla, tabla),
  };
  const huella = await huellaDe(a.body);
  // Ya estaba aprobada y lo que se aprobó es lo mismo (cambió solo la fecha dentro del mes, el número o la identificación,
  // o el agente volvió a proponer después de una pregunta): la aprobación sigue y el agente emite en esta corrida (15/12/2026).
  if (f.aprobada_at && (await coincideConAprobada(f, a.body)) && !traba_nueva) {
    const raw = JSON.stringify(propuesta);
    if (raw.length > 60_000) throw new HttpError(400, 'La propuesta es demasiado grande.');
    const g = await pasar(env.DB, f, ['en_revision', 'aprobada'], { estado: 'aprobada', propuesta: raw, huella, aprobada_huella: huella, pregunta: null, tomada_at: now() });
    await evento(env.DB, ctx, f.id, 'mensaje', 'Lo aprobado no cambió (solo fecha del mismo mes, número o identificación): la aprobación sigue.');
    return { ...(await vista(env.DB, g, false)), huella, directa: !!g.directa, sigue_aprobada: true,
      instrucciones: 'Lo aprobado no cambió: la aprobación sigue. Emitila ahora en esta misma corrida como en «emitir»: facturacion_emitiendo con el body exacto antes del POST, '
        + 'grabá, controlá con el GET, CAE según el skill, facturacion_resultado y facturacion_mail.' + imprimibleTxt(a.body), ...imprimibleDe(a.body) };
  }
  // Emisión directa: el agente la pide; el Hub la da por aprobada si sus controles cierran.
  const cfg = await facturacionConfig(env.DB);
  const pideDirecta = a.directa === true;
  const motivo = pideDirecta ? await motivoNoDirecta(env, f, cfg, propuesta) : null;
  if (pideDirecta && !motivo) {
    const raw = JSON.stringify(propuesta);
    if (raw.length > 60_000) throw new HttpError(400, 'La propuesta es demasiado grande.');
    const g = await pasar(env.DB, f, ['en_revision', 'aprobada'], { estado: 'aprobada', propuesta: raw, huella, pregunta: null, directa: 1,
      aprobada_por: null, aprobada_at: now(), aprobada_huella: huella, enviar_mail: 1, tomada_at: now() });
    await evento(env.DB, ctx, f.id, 'directa', propuesta.controles.join(' · ').slice(0, MAX_TEXTO));
    return { ...(await vista(env.DB, g, false)), huella, directa: true,
      instrucciones: 'Caso normal: quedó aprobada sin una persona. Seguí ahora en esta misma corrida como en «emitir»: facturacion_emitiendo con el body exacto antes del POST, '
        + 'grabá, controlá con el GET, CAE según el skill, facturacion_resultado y facturacion_mail.' + imprimibleTxt(a.body), ...imprimibleDe(a.body) };
  }
  // Pidió emitir directo y el Hub no la dejó: va a aprobación con el motivo arriba, para que quien aprueba lo vea primero.
  if (motivo) propuesta.no_directa = motivo;
  const raw = JSON.stringify(propuesta);
  if (raw.length > 60_000) throw new HttpError(400, 'La propuesta es demasiado grande.');
  const g = await pasar(env.DB, f, ['en_revision', 'aprobada'], { estado: 'para_aprobar', propuesta: raw, huella, pregunta: null, directa: null,
    aprobada_por: null, aprobada_at: null, aprobada_huella: null, tomada_at: null });
  await evento(env.DB, ctx, f.id, 'propuesta', traba_nueva ? `Traba nueva: ${traba_nueva.titulo}` : motivo ? `No se emite sola: ${motivo}` : null);
  const yaAprobada = (await env.DB.prepare("SELECT 1 FROM facturacion_eventos WHERE facturacion_id = ? AND tipo = 'aprobacion' LIMIT 1").bind(f.id).first()) != null;
  const resumen = [letraDe(tabla.comprobante), plata(tabla.total)].filter(Boolean).join(' · ');
  await avisar(env, ctx, g, { aprobadores: true }, traba_nueva ? `Traba nueva: ${traba_nueva.titulo}`
    : yaAprobada ? `Cambió la propuesta: aprobala de nuevo${resumen ? ` · ${resumen}` : ''}`
    : `Lista para aprobar${resumen ? ` · ${resumen}` : ''}`);
  return { ...(await vista(env.DB, g, false)), huella, directa: false, ...(motivo ? { motivo } : {}),
    ...(pideDirecta ? { instrucciones: 'No se emite sola: queda esperando la aprobación de una persona. No grabes nada y terminá con esta solicitud.' } : {}) };
}

// En FP DEMO el mail y el PDF salen con «FP DEMO Proforma» (17/12/2026): se lo recuerda al agente donde emite.
function imprimibleDe(body: unknown) { return esDemo(body) ? { imprimible: IMPRIMIBLE_FP_DEMO } : {}; }
function imprimibleTxt(body: unknown) {
  return esDemo(body) ? ` Es de FP DEMO: imprimí y mandá el mail con el imprimible «${IMPRIMIBLE_FP_DEMO}», nunca otro, y pasalo en facturacion_mail (imprimible).` : '';
}

// Justo antes del POST a Finnegans: confirma que lo que se va a grabar es lo aprobado y deja anotada la identificación,
// así una sesión que se corte no repite la factura (la siguiente arranca por el GET).
export async function emitiendo(env: Env, ctx: Ctx, id: number, a: { huella?: unknown; body?: unknown; factura_ie?: unknown }) {
  soloAgente(ctx);
  if (!(await facturacionConfig(env.DB)).activa) throw new HttpError(403, 'La facturación desde el Hub está apagada (Configuración): no grabes nada.');
  const f = await fila(env.DB, id);
  abiertaAgente(f, ['aprobada']);
  // Con el body, la huella la calcula el Hub (sin el número; o con él, para las aprobadas antes del 07/12/2026).
  // Con el body, la huella la calcula el Hub (sin número, identificación ni día; con las de antes para las aprobadas antes).
  const coincide = !!f.aprobada_huella && (a.body !== undefined ? await coincideConAprobada(f, a.body) : a.huella === f.aprobada_huella);
  if (!coincide) throw new HttpError(409, 'Lo que vas a grabar no es lo aprobado (fuera de la fecha del mismo mes, el número y la identificación): no grabes. Mandá una propuesta nueva.');
  if (!f.aprobada_at) throw new HttpError(409, 'La solicitud no tiene aprobación: no grabes.');
  const hoy = hoyAR();
  if (a.body !== undefined) {
    const fecha = fechaDe(a.body);
    if (fecha && fecha > hoy) throw new HttpError(409, `La fecha de la factura (${fecha}) es posterior a hoy: no grabes.`);
  } else if (f.aprobada_at.slice(0, 7) !== hoy.slice(0, 7)) {
    throw new HttpError(409, 'La aprobación es de otro mes: mandá el body para controlarlo, o una propuesta nueva.');
  }
  const ie = texto(a.factura_ie, 'la IdentificacionExterna de la factura')!;
  const g = await pasar(env.DB, f, ['aprobada'], { estado: 'emitiendo', factura_ie: ie.slice(0, 120) });
  await evento(env.DB, ctx, f.id, 'mensaje', `Grabando en Finnegans (${ie}).`);
  return vista(env.DB, g, false);
}

export async function resultado(env: Env, ctx: Ctx, id: number, a: Record<string, unknown>) {
  soloAgente(ctx);
  const f = await fila(env.DB, id);
  const ok = a.estado === 'emitida';
  if (!ok && a.estado !== 'error') throw new HttpError(400, 'estado: emitida o error.');
  abiertaAgente(f, ok ? ['emitiendo'] : ['en_revision', 'aprobada', 'emitiendo']);
  const detalle = texto(a.detalle, 'el detalle', ok);
  if (!ok) {
    // Si no se grabó nada en Finnegans (antes de emitiendo, o emitiendo con grabado: false), la solicitud no se cierra
    // (15/12/2026: el 32096 terminó en error y hubo que pedirlo de nuevo): queda como una pregunta con «Reintentar», con la
    // aprobación guardada. Si se pudo haber grabado algo, se cierra con error como siempre, para que una persona lo mire.
    const sinGrabar = f.estado !== 'emitiendo' || a.grabado === false;
    const g = sinGrabar
      ? await pasar(env.DB, f, ['en_revision', 'aprobada', 'emitiendo'], { estado: 'con_preguntas', error: detalle, tomada_at: null, factura_ie: null,
        pregunta: JSON.stringify({ texto: `No se pudo facturar: ${detalle}`, opciones: [REINTENTAR], error: true }) })
      : await pasar(env.DB, f, ['en_revision', 'aprobada', 'emitiendo'], { estado: 'error', error: detalle });
    await evento(env.DB, ctx, f.id, 'error', detalle);
    const resumen = a.resumen ? String(a.resumen).trim() : '';
    await avisar(env, ctx, g, { solicitante: true, aprobadores: true }, `No se pudo facturar: ${resumen || primeraOracion(detalle ?? '')}`);
    return vista(env.DB, g, false);
  }
  const numero = texto(a.numero, 'el número de la factura')!;
  const total = a.total == null || a.total === '' ? null : Number(a.total);
  const datos = { factura_numero: numero.slice(0, 60), cae: a.cae ? String(a.cae).slice(0, 40) : null, cae_vto: a.cae_vto ? String(a.cae_vto).slice(0, 30) : null,
    total: Number.isFinite(total) ? total : null };
  const g = await pasar(env.DB, f, ['emitiendo'], { estado: 'emitida', ...datos, error: null });
  await evento(env.DB, ctx, f.id, 'emitida', [numero, datos.cae ? `CAE ${datos.cae}` : 'sin CAE', detalle].filter(Boolean).join(' · '));
  // La factura queda en el pedido enseguida (el sincronizador de finnegans.ts la reconoce por la misma identificación).
  const fecha = a.fecha ? String(a.fecha).slice(0, 10) : now().slice(0, 10);
  // La empresa, de lo que se grabó: si el agente no la dice, la de la propuesta aprobada.
  const empresa = String(a.empresa || json<{ body?: { EmpresaCodigo?: string } }>(f.propuesta)?.body?.EmpresaCodigo || 'EMPRE01').slice(0, 20);
  await env.DB.prepare(`INSERT OR IGNORE INTO files (record_id, kind, name, mime, source, source_ref, meta) SELECT ?, 'factura', ?, 'application/pdf', 'finnegans', ?, ?
    WHERE NOT EXISTS (SELECT 1 FROM files WHERE record_id = ? AND source = 'finnegans' AND UPPER(TRIM(source_ref)) = UPPER(TRIM(?)))`)
    .bind(f.record_id, `Factura ${numero}.pdf`, f.factura_ie, JSON.stringify({
      numero, documento: a.documento ? String(a.documento).slice(0, 60) : null, fecha, cae: datos.cae, cae_vto: datos.cae_vto, total: datos.total,
      razon_social: a.razon_social ? String(a.razon_social).slice(0, 200) : null, empresa,
    }), f.record_id, f.factura_ie).run();
  // El PDF: con el id interno de Finnegans, se dispara ya la bajada (facturas-pdf.yml) en vez de esperar la media hora. Si no
  // aparece todavía, queda en la cola del sincronizador de facturas, que completa el id y el PDF baja en la próxima corrida.
  // Las de FP DEMO (sin CAE) no pasan por esa cola: si acá no aparece, lo completa la misma tarea del PDF (facturaPdf.ts).
  if (f.factura_ie && EMPRESAS_PDF.includes(empresa)) {
    if (empresa !== FP_DEMO) await env.DB.prepare('INSERT OR IGNORE INTO facturas_pendientes (record_id, ie) VALUES (?, ?)').bind(f.record_id, f.factura_ie).run();
    try {
      if ((await completarFacturaEmitida(env, f.record_id, f.pedido_finnegans ?? '', f.factura_ie, empresa)) === 'ok') await dispararWorkflowCrm(env, 'facturas-pdf.yml');
    } catch (e) { console.error('facturación: PDF de la factura emitida', (e as Error).message); }
  }
  // Si la factura tiene CAE, se marca en el pedido (como hace el sincronizador); sin CAE (Corporate) lo marca él cuando lo tenga.
  if (datos.cae) await updateRecord(env.DB, { ...ctx, source: 'finnegans', sourceDetail: 'Agente de facturación' }, 'order', f.record_id, { factura_numero: numero }, { system: true, strict: false });
  const quien = f.aprobada_por ? (await env.DB.prepare('SELECT name FROM users WHERE id = ?').bind(f.aprobada_por).first<{ name: string }>())?.name : null;
  await nota(env, ctx, f.record_id, `Factura ${numero} emitida desde el Hub${datos.cae ? ` (CAE ${datos.cae})` : ' (sin CAE)'}${quien ? `, aprobada por ${quien}` : f.directa ? ', sin aprobación (caso normal, sin dudas)' : ''}.`);
  // Salió: lo pendiente de quien aprueba queda resuelto y solo se entera quien la pidió (15/12/2026).
  await resolverAvisos(env.DB, f.record_id);
  await avisar(env, ctx, g, { solicitante: true }, `Emitida ${numero}${datos.cae ? '' : ' (sin CAE)'}${plata(datos.total) ? ` · ${plata(datos.total)}` : ''}`);
  await avisarFacturado(env, ctx, g, `Factura ${numero}${datos.total != null ? ` por $ ${datos.total.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : ''}${datos.cae ? '' : ' (sin CAE)'}`);
  return vista(env.DB, g, false);
}
