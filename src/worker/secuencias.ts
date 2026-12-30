import { EMPRESA } from '../empresa';
import type { Ctx, Env, User } from './env';
import { HttpError } from './env';
import { duenosVistos, esMarketing, ladoComercial, suyoSql } from './alcance';
import { createActivity } from './activities';
import { armarMail, SEND_SCOPE } from './avisos';
import { Budget } from './budget';
import { deArgentina } from './campanas';
import { claveLinks } from './envio';
import { anotarFalla } from './errores';
import { b64url, serviceToken } from './google';
import { emailValido, normEmail } from './marketing';
import { Meta } from './meta';
import { esHabil, feriados, hoyBA } from './ncPlazos';
import { datosDeContactos, EJEMPLO, type Datos } from './plantillas';
import { buildWhere, type SearchParams } from './records';
import { DOMINIOS_FORMAS, esProveedorSql, tieneRelacionSql } from './relacion';
import { hoyDePrueba } from './reloj';
import { ABRIO, CATALOGO_JSON, INTERESADO, leerRespuestas, resultadosDe, SUMAS, tokenPixel } from './secuenciasResultados';
import { correrSeguimientos } from './secuenciasSeguir';
import { armarSecuencia, CABECERA_ENVIO, leerRebote, variablesDesconocidas, VARIABLES_SECUENCIA } from './secuenciasMail';

// Secuencias, parte 1 (docs/SECUENCIAS.md): tandas de un mail personalizado, con su catálogo, que cada comercial manda desde
// su propia casilla de Gmail. Nada sale hasta que un administrador prende la llave y habilita a la persona.
//
// - Sale de a pocos (por corrida del cron, cada 5 minutos), en días hábiles y en horario, con un tope por día y por casilla.
// - Nunca dos veces: cada mail se reserva antes de salir. Si Gmail no confirma, queda «dudoso» y se lo busca en Enviados por
//   su encabezado; si no está, queda en error. No se reintenta solo.
// - Justo antes de cada mail se vuelve a mirar todo: bajas, rebotes, de quién es el contacto, si recibió otra tanda hace poco.
// - Los avisos de rebote se leen de la casilla: los que no existen van a la supresión y, si son muchos, la tanda se pausa.
// - Cada mail queda en la ficha del contacto y de su empresa.

export const ESTADOS_TANDA = ['borrador', 'programada', 'enviando', 'pausada', 'enviada', 'cancelada'] as const;
type Estado = (typeof ESTADOS_TANDA)[number];
export const MOTIVOS: Record<string, string> = {
  sin_contacto: 'El contacto ya no está en el Hub', mail_cambiado: 'Cambió el mail del contacto', ajeno: 'El contacto es de otra persona',
  suprimido: 'Se dio de baja, rebotó o se quejó', baja_anterior: 'Se había dado de baja en HubSpot', rebote_anterior: 'Había rebotado en HubSpot',
  pausa: 'Tiene el marketing en pausa', interno: `Es de ${EMPRESA.nombre}`, proveedor: 'Es un proveedor', reciente: 'Recibió otra tanda en los últimos 7 días',
};
const MAX_CONTACTOS = 1000;
const DIAS_RECIENTE = 7;
const DUDOSO_MIN = 15;
const REBOTES_MIN = 40;
const DIAS_REBOTES = 5;

const parse = <T>(s: string | null | undefined, d: T): T => { try { return s ? JSON.parse(s) as T : d; } catch { return d; } };
const ahora = () => new Date().toISOString();
const hace = (ms: number) => new Date(Date.now() - ms).toISOString();
const azar = (n: number, abc: string) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => abc[b % abc.length]).join('');
const BAJAS = 'abcdefghijkmnpqrstuvwxyz23456789';
const LETRAS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
const appUrl = (env: Env) => (env.APP_URL ?? 'http://localhost:8787').replace(/\/$/, '');

// ---------- Configuración (solo administradores) ----------

export interface ConfigSecuencias { activo: boolean; usuarios: number[]; por_dia: number; por_corrida: number; desde: string; hasta: string; rebotes_pct: number; medir: boolean; seguir: boolean; seguir_por_dia: number }
const DEFAULT: ConfigSecuencias = { activo: false, usuarios: [], por_dia: 400, por_corrida: 20, desde: '09:30', hasta: '17:30', rebotes_pct: 5, medir: true, seguir: true, seguir_por_dia: 15 };

export async function leerConfig(db: D1Database): Promise<ConfigSecuencias> {
  const r = await db.prepare("SELECT value FROM settings WHERE key = 'secuencias'").first<{ value: string }>();
  return { ...DEFAULT, ...parse<Partial<ConfigSecuencias>>(r?.value, {}) };
}

export async function verConfig(db: D1Database, ctx: Ctx) {
  asegurarVer(ctx.user);
  const c = await leerConfig(db);
  if (ctx.user.role !== 'admin') return { ...c, usuarios: undefined, habilitada: c.usuarios.includes(ctx.user.id), puede_armar: puedeArmar(ctx.user), puede_cambiar: false };
  const { results } = await db.prepare('SELECT id, name FROM users WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(c.usuarios)).all();
  return { ...c, usuarios: results, habilitada: c.usuarios.includes(ctx.user.id), puede_armar: puedeArmar(ctx.user), puede_cambiar: true };
}

export async function guardarConfig(db: D1Database, ctx: Ctx, body: Partial<Record<keyof ConfigSecuencias, unknown>>) {
  if (ctx.user.role !== 'admin') throw new HttpError(403, 'La configuración de las secuencias la cambia un administrador.');
  const antes = await leerConfig(db);
  const c = { ...antes };
  const entero = (v: unknown, min: number, max: number, que: string) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${que} va de ${min} a ${max}.`);
    return n;
  };
  if (body.activo !== undefined) {
    if (typeof body.activo !== 'boolean') throw new HttpError(400, 'La llave va en true o false.');
    c.activo = body.activo;
  }
  if (body.medir !== undefined) {
    if (typeof body.medir !== 'boolean') throw new HttpError(400, 'Medir aperturas va en true o false.');
    c.medir = body.medir;
  }
  if (body.seguir !== undefined) {
    if (typeof body.seguir !== 'boolean') throw new HttpError(400, 'Las tareas de seguimiento van en true o false.');
    c.seguir = body.seguir;
  }
  if (body.seguir_por_dia !== undefined) c.seguir_por_dia = entero(body.seguir_por_dia, 1, 50, 'El tope de seguimientos por día');
  // Gmail corta en 2.000 por día con Workspace: el tope queda lejos, porque la casilla también se usa para trabajar.
  if (body.por_dia !== undefined) c.por_dia = entero(body.por_dia, 1, 1000, 'El tope por día y casilla');
  if (body.por_corrida !== undefined) c.por_corrida = entero(body.por_corrida, 1, 40, 'Los mails cada 5 minutos');
  if (body.rebotes_pct !== undefined) c.rebotes_pct = entero(body.rebotes_pct, 1, 50, 'El porcentaje de rebotes que pausa la tanda');
  for (const k of ['desde', 'hasta'] as const) {
    if (body[k] === undefined) continue;
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(body[k]))) throw new HttpError(400, 'El horario va como 09:30.');
    c[k] = String(body[k]);
  }
  if (c.desde >= c.hasta) throw new HttpError(400, 'El horario tiene que terminar después de empezar.');
  if (body.usuarios !== undefined) {
    if (!Array.isArray(body.usuarios)) throw new HttpError(400, 'Las personas habilitadas van como una lista de ids.');
    const ids = [...new Set(body.usuarios.map(Number))];
    const { results } = await db.prepare('SELECT * FROM users WHERE id IN (SELECT value FROM json_each(?)) AND active = 1 AND deleted_at IS NULL').bind(JSON.stringify(ids)).all<User>();
    const no = ids.filter((id) => !results.some((u) => u.id === id && puedeArmar(u)));
    if (no.length) throw new HttpError(400, `Solo se habilita a personas activas de Comercial, Back office o administradores, con mail de ${EMPRESA.nombre} (no se puede: ${no.join(', ')}).`);
    c.usuarios = ids;
  }
  const cambios = (Object.keys(DEFAULT) as (keyof ConfigSecuencias)[]).filter((k) => JSON.stringify(c[k]) !== JSON.stringify(antes[k]));
  await db.batch([
    db.prepare("INSERT INTO settings (key, value) VALUES ('secuencias', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(c)),
    ...cambios.map((k) => db.prepare('INSERT INTO mk_config_cambios (clave, antes, despues, user_id) VALUES (?, ?, ?, ?)')
      .bind(`secuencias.${k}`, JSON.stringify(antes[k]), JSON.stringify(c[k]), ctx.user.id)),
  ]);
  return verConfig(db, ctx);
}

// ---------- Quién ----------

// Arma y manda: Comercial, Back office y administradores, siempre desde su propia casilla. Ve lo de todos: Marketing y los
// administradores; los demás, lo suyo y lo de las personas cuyo trabajo ven. Pausa o cancela lo de otra persona: un admin.
const deFormas = (u: Pick<User, 'email'>) => EMPRESA.dominiosEnvian.includes(normEmail(u.email).split('@')[1] ?? '');
export const puedeArmar = (u: User) => u.role !== 'viewer' && (u.role === 'admin' || ladoComercial(u)) && deFormas(u);
export const puedeVerSecuencias = (u: User) => u.role !== 'viewer' && (u.role === 'admin' || ladoComercial(u) || esMarketing(u));
export function asegurarVer(u: User) { if (!puedeVerSecuencias(u)) throw new HttpError(403, 'Las secuencias son de Comercial, Back office y Marketing.'); }
function asegurarArmar(u: User) {
  asegurarVer(u);
  if (!puedeArmar(u)) throw new HttpError(403, `Las secuencias las mandan Comercial, Back office y los administradores, desde su casilla de ${EMPRESA.nombre}.`);
}

interface Tanda {
  id: number; nombre: string; user_id: number; asunto: string; texto: string; document_id: number | null; estado: Estado; programada_para: string | null;
  iniciada_at: string | null; terminada_at: string | null; avance_at: string | null; frenos_desde: string | null; created_at: string; updated_at: string; archivado_at: string | null;
}
// De quiénes ve las secuencias (null: de todos).
export const quienesVe = async (db: D1Database, ctx: Ctx) => (ctx.user.role === 'admin' || esMarketing(ctx.user) ? null : duenosVistos(db, ctx.user));
async function tandaVisible(db: D1Database, ctx: Ctx, id: number) {
  asegurarVer(ctx.user);
  const t = await db.prepare('SELECT * FROM sec_tandas WHERE id = ? AND archivado_at IS NULL').bind(id).first<Tanda>();
  if (!t) throw new HttpError(404, 'Esa secuencia no existe.');
  const ven = await quienesVe(db, ctx);
  if (ven && !ven.has(t.user_id)) throw new HttpError(403, 'Esa secuencia es de otra persona.');
  return t;
}
async function tandaMia(db: D1Database, ctx: Ctx, id: number, o: { admin?: boolean } = {}) {
  const t = await tandaVisible(db, ctx, id);
  if (o.admin && ctx.user.role === 'admin') return t;
  asegurarArmar(ctx.user);
  if (t.user_id !== ctx.user.id) throw new HttpError(403, 'La cambia y la manda solo su dueña o dueño: sale de su casilla.');
  return t;
}
function exigir(t: Tanda, estados: Estado[], version?: unknown) {
  if (version !== undefined && version !== t.updated_at) throw new HttpError(409, 'La secuencia cambió. Volvé a mirarla antes de seguir.');
  if (!estados.includes(t.estado)) throw new HttpError(409, `La secuencia está ${t.estado}: esto se puede solo si está ${estados.join(' o ')}.`);
}

// ---------- A quién no ----------

// El motivo por el que un renglón (`v`, de sec_envios) no sale, o NULL si sale. La usan el conteo y la reserva justo antes
// de mandar, así lo que se ve al revisar es lo que pasa. `u`: la dueña o el dueño de la tanda.
export function motivoSql(v: string, u: User) {
  const marca = (p: string) => `LOWER(COALESCE(json_extract(r.props, '$.${p}'), '')) IN ('true', '1')`;
  const internos = DOMINIOS_FORMAS.map((d) => `'${d}'`).join(', ');
  return `(SELECT CASE
      WHEN r.id IS NULL THEN 'sin_contacto'
      WHEN LOWER(TRIM(COALESCE(r.email, ''))) != ${v}.email THEN 'mail_cambiado'
      WHEN NOT ${u.role === 'admin' ? '1' : suyoSql('r', u)} THEN 'ajeno'
      WHEN EXISTS (SELECT 1 FROM mk_supresion s WHERE s.email = ${v}.email) THEN 'suprimido'
      WHEN ${marca('hs_email_optout')} OR ${marca('hs_email_optout_432151910')} THEN 'baja_anterior'
      WHEN COALESCE(json_extract(r.props, '$.hs_email_hard_bounce_reason_enum'), '') != '' THEN 'rebote_anterior'
      WHEN EXISTS (SELECT 1 FROM mk_estado e WHERE e.contact_id = r.id AND e.estado = 'pausa') THEN 'pausa'
      WHEN SUBSTR(${v}.email, INSTR(${v}.email, '@') + 1) IN (${internos}) OR ${tieneRelacionSql('r', 'equipo')} THEN 'interno'
      WHEN ${esProveedorSql('r')} AND NOT ${tieneRelacionSql('r', 'cliente')} THEN 'proveedor'
      WHEN ${v}.aunque_reciente = 0 AND EXISTS (SELECT 1 FROM sec_envios w WHERE w.email = ${v}.email AND w.tanda_id != ${v}.tanda_id
        AND w.reservado_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-${DIAS_RECIENTE} days') AND w.estado IN ('enviando', 'enviado', 'dudoso')) THEN 'reciente'
      END FROM (SELECT 1) LEFT JOIN records r ON r.id = ${v}.contact_id AND r.object_type = 'contact' AND r.archived = 0)`;
}

const duenio = async (db: D1Database, id: number) => (await db.prepare('SELECT * FROM users WHERE id = ?').bind(id).first<User>())!;

async function numeros(db: D1Database, t: Tanda, u: User) {
  const vivo = ['borrador', 'programada', 'enviando', 'pausada'].includes(t.estado);
  const [pend, resto] = await Promise.all([
    vivo ? db.prepare(`SELECT motivo, COUNT(*) AS n FROM (SELECT ${motivoSql('v', u)} AS motivo FROM sec_envios v WHERE v.tanda_id = ? AND v.estado = 'pendiente') GROUP BY motivo`)
      .bind(t.id).all<{ motivo: string | null; n: number }>().then((r) => r.results) : [],
    db.prepare(`SELECT estado, motivo, COUNT(*) AS n, COUNT(rebote_at) AS rebotes, COUNT(baja_at) AS bajas FROM sec_envios
      WHERE tanda_id = ? AND estado != 'pendiente' GROUP BY estado, motivo`).bind(t.id).all<{ estado: string; motivo: string | null; n: number; rebotes: number; bajas: number }>().then((r) => r.results),
  ]);
  const suma = (e: string) => resto.filter((r) => r.estado === e).reduce((a, r) => a + r.n, 0);
  const afuera = new Map<string, number>();
  for (const r of [...pend, ...resto.filter((x) => x.estado === 'salteado')]) if (r.motivo) afuera.set(r.motivo, (afuera.get(r.motivo) ?? 0) + r.n);
  return {
    faltan: pend.find((r) => r.motivo == null)?.n ?? 0,
    enviados: suma('enviado'), saliendo: suma('enviando'), dudosos: suma('dudoso'), errores: suma('error'), cancelados: suma('cancelado'),
    rebotes: resto.reduce((a, r) => a + r.rebotes, 0), bajas: resto.reduce((a, r) => a + r.bajas, 0),
    no_salen: [...afuera].map(([motivo, n]) => ({ motivo, texto: MOTIVOS[motivo] ?? motivo, n })),
  };
}

// ---------- Leer ----------

export async function listarSecuencias(db: D1Database, ctx: Ctx) {
  asegurarVer(ctx.user);
  const ven = await quienesVe(db, ctx);
  const { results } = await db.prepare(`SELECT t.id, t.nombre, t.asunto, t.estado, t.user_id, u.name AS de, t.programada_para, t.iniciada_at, t.terminada_at, t.created_at, t.updated_at AS version,
      d.nombre AS catalogo, COUNT(v.id) AS contactos, ${SUMAS}
    FROM (SELECT * FROM sec_tandas WHERE archivado_at IS NULL ${ven ? 'AND user_id IN (SELECT value FROM json_each(?))' : ''} ORDER BY id DESC LIMIT 200) t
    JOIN users u ON u.id = t.user_id LEFT JOIN documents d ON d.id = t.document_id LEFT JOIN sec_envios v ON v.tanda_id = t.id GROUP BY t.id ORDER BY t.id DESC`)
    .bind(...(ven ? [JSON.stringify([...ven])] : [])).all();
  return { secuencias: results };
}

export async function verSecuencia(db: D1Database, ctx: Ctx, id: number) {
  const t = await tandaVisible(db, ctx, id);
  const u = await duenio(db, t.user_id);
  const [n, resultados, doc, eventos] = await Promise.all([
    numeros(db, t, u),
    t.iniciada_at ? resultadosDe(db, id) : null,
    t.document_id ? db.prepare('SELECT id, nombre, archived_at IS NOT NULL AS archivado FROM documents WHERE id = ?').bind(t.document_id).first() : null,
    db.prepare('SELECT e.accion, e.detalle, e.created_at, u.name AS quien FROM sec_eventos e LEFT JOIN users u ON u.id = e.user_id WHERE e.tanda_id = ? ORDER BY e.id DESC LIMIT 50').bind(id).all(),
  ]);
  return {
    id: t.id, nombre: t.nombre, de: { id: u.id, nombre: u.name, email: u.email }, asunto: t.asunto, texto: t.texto, catalogo: doc, estado: t.estado,
    programada_para: t.programada_para, iniciada_at: t.iniciada_at, terminada_at: t.terminada_at, version: t.updated_at, numeros: n, resultados, eventos: eventos.results,
    es_mia: t.user_id === ctx.user.id,
  };
}

export async function enviosDeSecuencia(db: D1Database, ctx: Ctx, id: number, q: { estado?: string; limite?: number; despues?: number }) {
  const t = await tandaVisible(db, ctx, id);
  const u = await duenio(db, t.user_id);
  const limite = Math.min(Math.max(Math.trunc(Number(q.limite)) || 100, 1), 500);
  const w = ['v.tanda_id = ?', 'v.id > ?'];
  const b: unknown[] = [id, Number(q.despues) || 0];
  if (q.estado === 'rebote') w.push('v.rebote_at IS NOT NULL');
  else if (q.estado === 'baja') w.push('v.baja_at IS NOT NULL');
  else if (q.estado === 'interesado') w.push(INTERESADO);
  else if (q.estado === 'respondio') w.push('v.respondio_at IS NOT NULL');
  else if (q.estado === 'miro_catalogo') w.push('v.miro_at IS NOT NULL');
  else if (q.estado === 'abrio') w.push(ABRIO);
  else if (q.estado === 'sin_abrir') w.push(`v.estado = 'enviado' AND v.rebote_at IS NULL AND NOT ${ABRIO}`);
  else if (q.estado) { w.push('v.estado = ?'); b.push(q.estado); }
  const { results } = await db.prepare(`SELECT v.id, v.contact_id, c.name AS nombre, json_extract(c.props, '$.company') AS empresa, v.email, v.estado,
      CASE WHEN v.estado = 'pendiente' THEN ${motivoSql('v', u)} ELSE v.motivo END AS motivo, v.enviado_at, v.rebote_at, v.rebote, v.rebote_detalle, v.baja_at, v.error,
      v.respondio_at, v.automatica_at, v.miro_at, v.abierto_at, v.apertura_at, v.aperturas, v.thread_id, CASE WHEN v.miro_at IS NOT NULL THEN ${CATALOGO_JSON} END AS catalogo,
      (SELECT json_object('tarea', s.task_id, 'estado', CASE WHEN s.enviado_at IS NOT NULL THEN 'enviado' WHEN s.reservado_at IS NOT NULL THEN 'sin_confirmar' WHEN a.archived = 1 OR a.status = 'COMPLETED' THEN 'cerrado' ELSE 'pendiente' END)
        FROM sec_seguimientos s JOIN activities a ON a.id = s.task_id WHERE s.envio_id = v.id) AS seguimiento
    FROM sec_envios v LEFT JOIN records c ON c.id = v.contact_id WHERE ${w.join(' AND ')} ORDER BY v.id LIMIT ${limite + 1}`)
    .bind(...b).all<{ id: number; motivo: string | null; thread_id: string | null; catalogo: string | null; seguimiento: string | null } & Record<string, unknown>>();
  return {
    envios: results.slice(0, limite).map(({ thread_id, catalogo, seguimiento, ...r }) => ({ ...r, catalogo: parse<unknown>(catalogo, null), seguimiento: parse<unknown>(seguimiento, null),
      // La conversación en Gmail: solo para quien la mandó, que es de quien es la casilla.
      respuesta_url: r.respondio_at && thread_id && t.user_id === ctx.user.id ? `https://mail.google.com/mail/?authuser=${encodeURIComponent(u.email)}#all/${thread_id}` : null,
      motivo_texto: r.motivo ? MOTIVOS[r.motivo] ?? r.motivo : null })),
    siguiente: results.length > limite ? results[limite - 1].id : null,
  };
}

// ---------- Armar ----------

const evento = (db: D1Database, id: number, accion: string, user: number | null, detalle: string | null = null, siCambio = false) =>
  db.prepare(`INSERT INTO sec_eventos (tanda_id, accion, detalle, user_id) SELECT ?, ?, ?, ? ${siCambio ? 'WHERE changes() = 1' : ''}`).bind(id, accion, detalle, user);

export interface CuerpoSecuencia { nombre?: unknown; asunto?: unknown; texto?: unknown; document_id?: unknown; version?: unknown }

async function catalogoVivo(db: D1Database, id: number) {
  const d = await db.prepare('SELECT id, nombre FROM documents WHERE id = ? AND archived_at IS NULL').bind(id).first<{ id: number; nombre: string }>();
  if (!d) throw new HttpError(400, 'Ese catálogo ya no está en Documentos.');
  return d;
}

async function limpiar(db: D1Database, body: CuerpoSecuencia, antes: Pick<Tanda, 'nombre' | 'asunto' | 'texto' | 'document_id'>) {
  const c = { nombre: antes.nombre, asunto: antes.asunto, texto: antes.texto, document_id: antes.document_id };
  const txt = (v: unknown, max: number, que: string) => {
    const s = String(v ?? '').trim();
    if (s.length > max) throw new HttpError(400, `${que} es demasiado largo (hasta ${max} letras).`);
    return s;
  };
  if (body.nombre !== undefined) c.nombre = txt(body.nombre, 120, 'El nombre');
  if (body.asunto !== undefined) c.asunto = txt(body.asunto, 200, 'El asunto').replace(/\s+/g, ' ');
  if (body.texto !== undefined) c.texto = txt(body.texto, 10_000, 'El texto');
  if (body.document_id !== undefined) c.document_id = body.document_id ? (await catalogoVivo(db, Number(body.document_id))).id : null;
  if (!c.nombre) throw new HttpError(400, 'Ponele un nombre a la secuencia.');
  const raras = variablesDesconocidas(`${c.asunto} ${c.texto}`);
  if (raras.length) throw new HttpError(400, `No existe ${raras.map((v) => `{{${v}}}`).join(', ')}. Se puede usar ${VARIABLES_SECUENCIA.map((v) => `{{${v}}}`).join(', ')}.`);
  if (!c.document_id && /\{\{\s*catalogo\s*\}\}/i.test(`${c.asunto} ${c.texto}`)) throw new HttpError(400, 'El mail dice {{catalogo}}: elegí qué catálogo va.');
  return c;
}

export async function crearSecuencia(db: D1Database, ctx: Ctx, body: CuerpoSecuencia) {
  asegurarArmar(ctx.user);
  const c = await limpiar(db, body, { nombre: '', asunto: '', texto: '', document_id: null });
  const r = await db.prepare('INSERT INTO sec_tandas (nombre, user_id, asunto, texto, document_id) VALUES (?, ?, ?, ?, ?) RETURNING id')
    .bind(c.nombre, ctx.user.id, c.asunto, c.texto, c.document_id).first<{ id: number }>();
  await evento(db, r!.id, 'creada', ctx.user.id).run();
  return verSecuencia(db, ctx, r!.id);
}

// Un cambio de la tanda: solo si sigue como se la leyó. El evento y lo demás dependen de que haya cambiado.
async function pasar(db: D1Database, t: Tanda, ctx: Ctx, sets: string, binds: unknown[], accion: string, detalle: string | null = null, luego: D1PreparedStatement[] = []) {
  const [r] = await db.batch([
    db.prepare(`UPDATE sec_tandas SET ${sets}, updated_at = ? WHERE id = ? AND estado = ? AND updated_at = ? AND archivado_at IS NULL`).bind(...binds, ahora(), t.id, t.estado, t.updated_at),
    evento(db, t.id, accion, ctx.user.id, detalle, true),
    ...luego,
  ]);
  if (!r.meta.changes) throw new HttpError(409, 'La secuencia cambió durante la operación. Volvé a mirarla.');
}

export async function cambiarSecuencia(db: D1Database, ctx: Ctx, id: number, body: CuerpoSecuencia) {
  const t = await tandaMia(db, ctx, id);
  exigir(t, ['borrador'], body.version);
  const c = await limpiar(db, body, t);
  await pasar(db, t, ctx, 'nombre = ?, asunto = ?, texto = ?, document_id = ?', [c.nombre, c.asunto, c.texto, c.document_id], 'cambiada');
  return verSecuencia(db, ctx, id);
}

export async function borrarSecuencia(db: D1Database, ctx: Ctx, id: number) {
  const t = await tandaMia(db, ctx, id);
  exigir(t, ['borrador']);
  await pasar(db, t, ctx, 'archivado_at = ?', [ahora()], 'borrada');
  return { ok: true };
}

// Otra igual, en borrador y de quien la copia: el mail y, con `con_contactos`, los mismos contactos (los que puede editar).
export async function copiarSecuencia(db: D1Database, ctx: Ctx, id: number, body: { nombre?: unknown; con_contactos?: unknown }) {
  asegurarArmar(ctx.user);
  const t = await tandaVisible(db, ctx, id);
  const vivo = t.document_id ? await db.prepare('SELECT 1 FROM documents WHERE id = ? AND archived_at IS NULL').bind(t.document_id).first() : null;
  const nombre = String(body.nombre ?? '').trim() || `${t.nombre.slice(0, 112)} (copia)`;
  // Si el catálogo ya no está, la copia queda sin él y sin su lugar en el texto.
  const sin = (s: string) => (vivo ? s : s.replace(/ ?\{\{\s*catalogo\s*\}\}/gi, '').trim());
  const r = await crearSecuencia(db, ctx, { nombre, asunto: sin(t.asunto), texto: sin(t.texto), document_id: vivo ? t.document_id : null });
  const hay = body.con_contactos === true && await db.prepare('SELECT 1 FROM sec_envios WHERE tanda_id = ? AND contact_id IS NOT NULL LIMIT 1').bind(id).first();
  return hay ? sumarContactos(db, ctx, r.id, { de_secuencia: id }) : r;
}

export interface CuerpoContactos { contact_ids?: unknown; de_secuencia?: unknown; filtro?: Pick<SearchParams, 'q' | 'filters' | 'groups'>; aunque_reciente?: unknown }

// Suma contactos: por id, los de otra tanda o los de un filtro de la lista de Contactos. Solo los que puede editar.
export async function sumarContactos(db: D1Database, ctx: Ctx, id: number, body: CuerpoContactos) {
  const t = await tandaMia(db, ctx, id);
  exigir(t, ['borrador']);
  let ids: number[] = [];
  if (Array.isArray(body.contact_ids)) ids = body.contact_ids.map(Number);
  else if (body.de_secuencia) {
    const otra = await tandaVisible(db, ctx, Number(body.de_secuencia));
    ids = (await db.prepare('SELECT contact_id FROM sec_envios WHERE tanda_id = ? AND contact_id IS NOT NULL').bind(otra.id).all<{ contact_id: number }>()).results.map((r) => r.contact_id);
  } else if (body.filtro) {
    const f = body.filtro;
    if (!f.q && !f.filters?.length && !f.groups?.length) throw new HttpError(400, 'El filtro está vacío: elegí al menos una condición.');
    const { whereSql, binds } = await buildWhere(new Meta(db), ctx, 'contact', { q: f.q, filters: f.filters, groups: f.groups });
    ids = (await db.prepare(`SELECT r.id FROM records r WHERE ${whereSql} AND ${ctx.user.role === 'admin' ? '1' : suyoSql('r', ctx.user)} ORDER BY r.id LIMIT ${MAX_CONTACTOS + 1}`).bind(...binds).all<{ id: number }>()).results.map((r) => r.id);
  } else throw new HttpError(400, 'Decime qué contactos: contact_ids, de_secuencia o filtro.');
  ids = [...new Set(ids.filter((n) => Number.isInteger(n) && n > 0))];
  if (!ids.length) throw new HttpError(400, 'No hay ningún contacto para sumar.');
  // Los de otra secuencia pueden ser los 2.000 que entran en una: copiarla no puede fallar por eso.
  if (ids.length > MAX_CONTACTOS * (body.de_secuencia ? 2 : 1)) throw new HttpError(400, `Son más de ${MAX_CONTACTOS} contactos: elegí menos o armá dos secuencias.`);
  const { results } = await db.prepare(`SELECT r.id, r.email, ${ctx.user.role === 'admin' ? '1' : suyoSql('r', ctx.user)} AS suyo FROM records r
    WHERE +r.object_type = 'contact' AND +r.archived = 0 AND r.id IN (SELECT value FROM json_each(?)) ORDER BY r.id`).bind(JSON.stringify(ids)).all<{ id: number; email: string | null; suyo: number }>();
  const suyos = results.filter((r) => r.suyo);
  const buenos = suyos.map((r) => ({ id: r.id, email: normEmail(r.email) })).filter((r) => emailValido(r.email));
  const antes = (await db.prepare('SELECT COUNT(*) AS n FROM sec_envios WHERE tanda_id = ?').bind(id).first<{ n: number }>())!.n;
  if (antes + buenos.length > MAX_CONTACTOS * 2) throw new HttpError(400, `Una secuencia lleva hasta ${MAX_CONTACTOS * 2} contactos.`);
  if (buenos.length) {
    const forzar = body.aunque_reciente === true ? 1 : 0;
    await pasar(db, t, ctx, 'nombre = nombre', [], 'contactos', `Sumó ${buenos.length}${forzar ? ', aunque hayan recibido otra hace poco' : ''}`, [
      db.prepare(`INSERT INTO sec_envios (tanda_id, contact_id, email, aunque_reciente)
        SELECT ?1, json_extract(j.value, '$.id'), json_extract(j.value, '$.email'), ?3 FROM json_each(?2) j
        WHERE changes() = 1 AND EXISTS (SELECT 1 FROM sec_tandas WHERE id = ?1 AND estado = 'borrador')
        ON CONFLICT (tanda_id, email) DO UPDATE SET aunque_reciente = MAX(aunque_reciente, excluded.aunque_reciente)`).bind(id, JSON.stringify(buenos), forzar),
    ]);
  }
  const r = await verSecuencia(db, ctx, id);
  const total = (await db.prepare('SELECT COUNT(*) AS n FROM sec_envios WHERE tanda_id = ?').bind(id).first<{ n: number }>())!.n;
  return { ...r, sumados: total - antes, ya_estaban: buenos.length - (total - antes), sin_mail: suyos.length - buenos.length, no_son_suyos: ids.length - suyos.length };
}

export async function sacarContactos(db: D1Database, ctx: Ctx, id: number, body: { contact_ids?: unknown; todos?: unknown }) {
  const t = await tandaMia(db, ctx, id);
  exigir(t, ['borrador']);
  const ids = Array.isArray(body.contact_ids) ? body.contact_ids.map(Number) : [];
  if (!ids.length && body.todos !== true) throw new HttpError(400, 'Decime qué contactos sacar.');
  await pasar(db, t, ctx, 'nombre = nombre', [], 'contactos', body.todos === true ? 'Sacó a todos' : `Sacó ${ids.length}`, [
    db.prepare(`DELETE FROM sec_envios WHERE tanda_id = ?1 AND estado = 'pendiente' AND (?3 = 1 OR contact_id IN (SELECT value FROM json_each(?2)))
      AND changes() = 1`).bind(id, JSON.stringify(ids), body.todos === true ? 1 : 0),
  ]);
  return verSecuencia(db, ctx, id);
}

// ---------- La firma ----------

export async function verFirma(db: D1Database, ctx: Ctx) {
  asegurarArmar(ctx.user);
  return { firma: (await db.prepare('SELECT firma FROM sec_casillas WHERE user_id = ?').bind(ctx.user.id).first<{ firma: string }>())?.firma ?? '', email: ctx.user.email };
}
export async function guardarFirma(db: D1Database, ctx: Ctx, body: { firma?: unknown }) {
  asegurarArmar(ctx.user);
  const firma = String(body.firma ?? '').trim();
  if (firma.length > 1000) throw new HttpError(400, 'La firma es demasiado larga (hasta 1.000 letras).');
  await db.prepare('INSERT INTO sec_casillas (user_id, firma, updated_at) VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET firma = excluded.firma, updated_at = excluded.updated_at')
    .bind(ctx.user.id, firma, ahora()).run();
  return verFirma(db, ctx);
}

// ---------- Ver y probar ----------

export async function firmaDe(db: D1Database, userId: number) {
  return (await db.prepare('SELECT firma FROM sec_casillas WHERE user_id = ?').bind(userId).first<{ firma: string }>())?.firma ?? '';
}

function loQueFalta(t: Tanda, firma: string) {
  const f: string[] = [];
  if (!t.asunto) f.push('El asunto.');
  if (!t.texto) f.push('El texto.');
  if (!firma) f.push('Tu firma: Gmail no la agrega sola en estos mails.');
  return f;
}

// El mail como le llega a uno de los contactos (o con datos de ejemplo), a cuántos sale y a quiénes no.
export async function vistaPreviaSecuencia(env: Env, ctx: Ctx, id: number, body: { contact_id?: unknown }) {
  const db = env.DB;
  const t = await tandaVisible(db, ctx, id);
  const u = await duenio(db, t.user_id);
  const [firma, doc, n, cfg] = await Promise.all([firmaDe(db, u.id), t.document_id ? catalogoVivo(db, t.document_id) : null, numeros(db, t, u), leerConfig(db)]);
  const elegido = await db.prepare(`SELECT v.contact_id, v.email FROM sec_envios v WHERE v.tanda_id = ? AND (? IS NULL OR v.contact_id = ?) ORDER BY ${motivoSql('v', u)} IS NOT NULL, v.id LIMIT 1`)
    .bind(id, body.contact_id ? Number(body.contact_id) : null, body.contact_id ? Number(body.contact_id) : null).first<{ contact_id: number; email: string }>();
  if (body.contact_id && !elegido) throw new HttpError(404, 'Ese contacto no está en la secuencia.');
  const datos: Datos = elegido ? (await datosDeContactos(db, [elegido.contact_id])).get(elegido.contact_id) ?? {} : EJEMPLO;
  const m = armarSecuencia({ asunto: t.asunto, texto: t.texto, firma, datos, catalogo: doc ? { nombre: doc.nombre, url: `${appUrl(env)}/d/ejemplo` } : null, mide: cfg.medir, bajaUrl: `${appUrl(env)}/d/sec/baja/ejemplo` });
  return { de: `${u.name} <${u.email}>`, para: elegido?.email ?? 'ejemplo', asunto: m.asunto, texto: m.texto, html: m.html, salen: n.faltan, no_salen: n.no_salen, falta: loQueFalta(t, firma), version: t.updated_at };
}

export class ErrorGmail extends Error {
  constructor(message: string, public tipo: 'rechazo' | 'esperar' | 'permiso' | 'incierto') { super(message); }
}

const api = (env: Env) => env.GMAIL_API_URL ?? 'https://gmail.googleapis.com';

// Un mail por Gmail. Distingue lo que seguro no salió (Gmail lo rechazó) de lo que no se sabe (corte o error de Google).
export async function mandar(env: Env, token: string, m: { de: User; para: string; asunto: string; texto: string; html: string; messageId: string; bajaUrl?: string; hilo?: { id: string; message_id: string } }) {
  const raw = b64url(armarMail(m.de.email, m.para, m.asunto, m.texto, m.html, m.de.name, m.messageId, m.hilo?.message_id, [
    `${CABECERA_ENVIO}: ${m.messageId}`, ...(m.bajaUrl ? [`List-Unsubscribe: <${m.bajaUrl}>`, 'List-Unsubscribe-Post: List-Unsubscribe=One-Click'] : []),
  ]));
  let res: Response;
  let cuerpo: string;
  try {
    res = await fetch(`${api(env)}/gmail/v1/users/me/messages/send`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ raw, ...(m.hilo ? { threadId: m.hilo.id } : {}) }), signal: AbortSignal.timeout(20_000),
    });
    cuerpo = await res.text();
  } catch (e) { throw new ErrorGmail(`Gmail no contestó: ${(e as Error).message}`, 'incierto'); }
  if (res.ok) {
    const r = parse<{ id?: string; threadId?: string }>(cuerpo, {});
    return { id: r.id ?? null, thread: r.threadId ?? null };
  }
  const detalle = `HTTP ${res.status} ${parse<{ error?: { message?: string } }>(cuerpo, {}).error?.message ?? ''}`.trim().slice(0, 300);
  if (res.status === 429 || (res.status === 403 && /limit|quota/i.test(cuerpo))) throw new ErrorGmail(`Gmail pidió esperar: ${detalle}`, 'esperar');
  if (res.status === 401 || res.status === 403) throw new ErrorGmail(`Gmail no dejó mandar desde ${m.de.email}: ${detalle}`, 'permiso');
  if (res.status >= 400 && res.status < 500 && res.status !== 408) throw new ErrorGmail(`Gmail lo rechazó: ${detalle}`, 'rechazo');
  throw new ErrorGmail(`Gmail no confirmó: ${detalle}`, 'incierto');
}

export const messageIdDe = (id: number) => `<secuencia.${id}.${azar(12, BAJAS)}@${EMPRESA.dominio}>`;

// El mail de prueba: solo a la propia casilla de quien arma la secuencia.
export async function probarSecuencia(env: Env, ctx: Ctx, id: number) {
  const db = env.DB;
  const t = await tandaMia(db, ctx, id);
  if (!(await leerConfig(db)).activo && ctx.user.role !== 'admin') throw new HttpError(409, 'Las secuencias todavía están apagadas. Las prende un administrador.');
  if (!env.GOOGLE_SA_JSON) throw new HttpError(409, 'El Hub no tiene conectado Gmail.');
  const p = await vistaPreviaSecuencia(env, ctx, id, {});
  if (!t.asunto || !t.texto) throw new HttpError(400, `Falta: ${p.falta.join(' ')}`);
  const token = await serviceToken(env, ctx.user.email, SEND_SCOPE);
  await mandar(env, token, { de: ctx.user, para: ctx.user.email, asunto: `[Prueba] ${p.asunto}`, texto: p.texto, html: p.html, messageId: messageIdDe(0), bajaUrl: `${appUrl(env)}/d/sec/baja/ejemplo` })
    .catch((e) => { throw new HttpError(502, (e as Error).message); });
  await evento(db, id, 'prueba', ctx.user.id, `A ${ctx.user.email}`).run();
  return { ok: true, a: ctx.user.email };
}

// ---------- Programar, pausar, cancelar ----------

export const habilitada = (c: ConfigSecuencias, u: User) => c.usuarios.includes(u.id);

export async function programarSecuencia(env: Env, ctx: Ctx, id: number, body: { cuando?: unknown; version?: unknown }) {
  const db = env.DB;
  const t = await tandaMia(db, ctx, id);
  if (typeof body.version !== 'string') throw new HttpError(400, 'Falta la versión que se revisó: mirá la vista previa antes de mandar.');
  exigir(t, ['borrador'], body.version);
  const cfg = await leerConfig(db);
  if (!cfg.activo) throw new HttpError(409, 'Las secuencias todavía están apagadas. Las prende un administrador.');
  if (!habilitada(cfg, ctx.user)) throw new HttpError(403, 'Todavía no estás en la lista de quienes pueden mandar secuencias. Te habilita un administrador.');
  if (!env.GOOGLE_SA_JSON) throw new HttpError(409, 'El Hub no tiene conectado Gmail.');
  await limpiar(db, {}, t);
  if (t.document_id) await catalogoVivo(db, t.document_id);
  const falta = loQueFalta(t, await firmaDe(db, ctx.user.id));
  if (falta.length) throw new HttpError(400, `Falta: ${falta.join(' ')}`);
  const n = await numeros(db, t, ctx.user);
  if (!n.faltan) throw new HttpError(400, 'No le saldría a nadie: sumá contactos o mirá por qué quedaron afuera.');
  let cuando = ahora();
  if (body.cuando) {
    cuando = deArgentina(String(body.cuando));
    if (cuando < hace(5 * 60_000)) throw new HttpError(400, 'Esa hora ya pasó.');
    if (cuando > new Date(Date.now() + 90 * 86_400_000).toISOString()) throw new HttpError(400, 'Se programa hasta 90 días adelante.');
  }
  await pasar(db, t, ctx, "estado = 'programada', programada_para = ?", [cuando], 'programada', `Para ${n.faltan} contactos`);
  return { ...(await verSecuencia(db, ctx, id)), aviso: `Sale de a ${cfg.por_corrida} cada 5 minutos, en días hábiles de ${cfg.desde} a ${cfg.hasta} y hasta ${cfg.por_dia} por día.` };
}

// Vuelve a borrador para corregirla, si todavía no salió ninguno.
export async function desprogramarSecuencia(db: D1Database, ctx: Ctx, id: number) {
  const t = await tandaMia(db, ctx, id);
  exigir(t, ['programada', 'pausada']);
  if (t.iniciada_at) throw new HttpError(409, 'Ya empezó a salir: se puede seguir o cancelar, pero no cambiar.');
  await pasar(db, t, ctx, "estado = 'borrador', programada_para = NULL", [], 'desprogramada');
  return verSecuencia(db, ctx, id);
}
export async function pausarSecuencia(db: D1Database, ctx: Ctx, id: number) {
  const t = await tandaMia(db, ctx, id, { admin: true });
  exigir(t, ['programada', 'enviando']);
  await pasar(db, t, ctx, "estado = 'pausada'", [], 'pausada');
  return verSecuencia(db, ctx, id);
}
export async function reanudarSecuencia(db: D1Database, ctx: Ctx, id: number) {
  const t = await tandaMia(db, ctx, id);
  exigir(t, ['pausada']);
  await pasar(db, t, ctx, 'estado = ?, frenos_desde = ?', [t.iniciada_at ? 'enviando' : 'programada', ahora()], 'reanudada');
  return verSecuencia(db, ctx, id);
}
export async function cancelarSecuencia(db: D1Database, ctx: Ctx, id: number) {
  const t = await tandaMia(db, ctx, id, { admin: true });
  exigir(t, ['programada', 'enviando', 'pausada']);
  await pasar(db, t, ctx, "estado = 'cancelada', terminada_at = ?", [ahora()], 'cancelada', null, [
    db.prepare("UPDATE sec_envios SET estado = 'cancelado' WHERE tanda_id = ?1 AND estado = 'pendiente' AND changes() = 1").bind(id),
  ]);
  return verSecuencia(db, ctx, id);
}

// ---------- La baja, desde el mail ----------

// Firmado con su propio prefijo: un link de baja de una campaña no sirve acá, ni al revés.
async function firmaBaja(env: Env, id: number) {
  return b64url(await crypto.subtle.sign('HMAC', await claveLinks(env), new TextEncoder().encode(`secuencia:${id}`))).slice(0, 22);
}
async function envioDeToken(env: Env, t: string) {
  const m = /^(\d{1,12})\.([A-Za-z0-9_-]{22})$/.exec(t);
  if (!m) return null;
  const buena = await firmaBaja(env, Number(m[1]));
  let d = 0;
  for (let i = 0; i < buena.length; i++) d |= buena.charCodeAt(i) ^ m[2].charCodeAt(i);
  if (d) return null;
  return env.DB.prepare('SELECT id, tanda_id, email, contact_id FROM sec_envios WHERE id = ?').bind(Number(m[1])).first<{ id: number; tanda_id: number; email: string; contact_id: number | null }>();
}

const suprimir = (db: D1Database, v: { email: string; contact_id: number | null }, motivo: 'baja' | 'rebote_duro', detalle: string) => [
  db.prepare("INSERT OR IGNORE INTO mk_supresion (email, motivo, fuente, detalle, ocurrio_at, user_id) VALUES (?, ?, 'secuencia', ?, ?, NULL)").bind(v.email, motivo, detalle, ahora()),
  db.prepare("INSERT INTO mk_historial (email, contact_id, campo, antes, despues, motivo, origen, user_id) SELECT ?, ?, 'supresion', NULL, ?, ?, 'secuencia', NULL WHERE changes() = 1")
    .bind(v.email, v.contact_id, motivo, detalle),
];

export async function bajaDeSecuencia(env: Env, token: string, hacer: boolean) {
  const v = await envioDeToken(env, token);
  if (!v) return null;
  if (hacer) {
    await env.DB.batch([
      ...suprimir(env.DB, v, 'baja', `Desde el link del mail (secuencia ${v.tanda_id}).`),
      env.DB.prepare('UPDATE sec_envios SET baja_at = COALESCE(baja_at, ?) WHERE id = ?').bind(ahora(), v.id),
    ]);
  }
  const ya = hacer || !!(await env.DB.prepare('SELECT 1 FROM mk_supresion WHERE email = ?').bind(v.email).first());
  return { email: v.email, baja: ya };
}

export function paginaBajaSecuencia(p: { email: string; baja: boolean } | null) {
  const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));
  const cuerpo = !p ? '<h1>Este link no sirve</h1><p>Puede que esté cortado. Si no querés recibir más mails, respondé el que te llegó y te sacamos.</p>'
    : p.baja ? `<h1>Listo, no te mandamos más</h1><p>${esc(p.email)} quedó fuera de nuestros envíos. Los mails sobre tus pedidos te siguen llegando.</p>`
      : `<h1>¿No querés recibir más estos mails?</h1><p>Vamos a sacar a <strong>${esc(p.email)}</strong> de nuestros envíos. Los mails sobre tus pedidos te siguen llegando.</p>
         <form method="post"><button type="submit">Darme de baja</button></form>`;
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Tus mails de ${EMPRESA.nombre}</title>
<style>body{margin:0;background:#f2f3f7;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1f2333}main{max-width:480px;margin:40px auto;background:#fff;border-radius:14px;padding:28px 24px}
h1{font-size:22px;color:${EMPRESA.colores.principal};margin:0 0 14px}p{line-height:1.5}button{background:${EMPRESA.colores.boton};color:#fff;border:0;border-radius:8px;padding:12px 20px;font-size:16px;cursor:pointer}
@media (max-width:520px){main{margin:0;border-radius:0}}</style></head><body><main>${cuerpo}</main></body></html>`;
}

// ---------- La corrida (cron de campañas, cada 5 minutos) ----------

export const hoy = () => hoyDePrueba() ?? hoyBA();
export async function enHorario(db: D1Database, c: ConfigSecuencias) {
  const hora = new Date(Date.now() - 3 * 3600_000).toISOString().slice(11, 16);
  return hora >= c.desde && hora < c.hasta && esHabil(hoy(), await feriados(db));
}

async function eventoUnaVez(db: D1Database, id: number, accion: string, detalle: string) {
  await db.prepare(`INSERT INTO sec_eventos (tanda_id, accion, detalle) SELECT ?1, ?2, ?3
    WHERE NOT EXISTS (SELECT 1 FROM (SELECT accion, detalle FROM sec_eventos WHERE tanda_id = ?1 ORDER BY id DESC LIMIT 1) WHERE accion = ?2 AND detalle = ?3)`).bind(id, accion, detalle).run();
}
async function frenar(db: D1Database, id: number, motivo: string) {
  await db.batch([
    db.prepare("UPDATE sec_tandas SET estado = 'pausada', updated_at = ? WHERE id = ? AND estado = 'enviando'").bind(ahora(), id),
    evento(db, id, 'frenada', null, motivo, true),
  ]);
}

interface Envio { id: number; tanda_id: number; contact_id: number; email: string; message_id: string; enlace: string | null; enviado_at: string | null; gmail_id: string | null; thread_id: string | null }

// El mail en la ficha del contacto (y de su empresa). Con el id del envío: la sincronización de Gmail no lo repite.
async function anotarEnFicha(db: D1Database, t: Tanda, u: User, v: Envio, asunto: string, texto: string) {
  const a = await createActivity(db, { user: u, source: 'crm' }, {
    type: 'email', direction: 'out', subject: asunto, body: texto, owner_id: u.id, occurred_at: v.enviado_at ?? undefined, external_id: v.message_id, thread_id: v.thread_id ?? undefined, links: [v.contact_id],
    meta: { from: u.email, to: v.email, mailbox: u.email, origen: 'secuencia', secuencia_id: t.id, secuencia: t.nombre, ...(v.gmail_id ? { gmail_id: v.gmail_id } : {}) },
  });
  await db.prepare('UPDATE sec_envios SET activity_id = ? WHERE id = ?').bind(a.id, v.id).run();
}

async function prepararTanda(env: Env, t: Tanda) {
  const db = env.DB;
  const u = await duenio(db, t.user_id);
  const [firma, cfg, doc] = await Promise.all([firmaDe(db, u.id), leerConfig(db),
    t.document_id ? db.prepare('SELECT id, nombre, archived_at FROM documents WHERE id = ?').bind(t.document_id).first<{ id: number; nombre: string; archived_at: string | null }>() : null]);
  return {
    u, doc,
    async mail(v: Envio) {
      const datos = (await datosDeContactos(db, [v.contact_id])).get(v.contact_id) ?? {};
      if (doc && !v.enlace) {
        v.enlace = azar(22, LETRAS);
        await db.batch([
          db.prepare(`INSERT INTO document_links (token, document_id, contact_id, email, nombre, created_by, pide_email, permite_descarga, vence_el) VALUES (?, ?, ?, ?, ?, ?, 0, 0, NULL)`)
            .bind(v.enlace, doc.id, v.contact_id, v.email, `Secuencia: ${t.nombre}`, u.id),
          db.prepare('UPDATE sec_envios SET enlace = ? WHERE id = ?').bind(v.enlace, v.id),
        ]);
      }
      const bajaUrl = `${appUrl(env)}/d/sec/baja/${v.id}.${await firmaBaja(env, v.id)}`;
      return { ...armarSecuencia({ asunto: t.asunto, texto: t.texto, firma, datos, catalogo: doc && v.enlace ? { nombre: doc.nombre, url: `${appUrl(env)}/d/${v.enlace}` } : null,
        mide: cfg.medir, pixel: cfg.medir ? `${appUrl(env)}/d/sec/o/${await tokenPixel(env, v.id)}.gif` : undefined, bajaUrl }), bajaUrl };
    },
  };
}

const COLS = 'id, tanda_id, contact_id, email, message_id, enlace, enviado_at, gmail_id, thread_id';

// Manda hasta `max` mails de una tanda, de a uno. Cada uno se reserva solo si en ese momento la tanda sigue en marcha, la
// llave sigue prendida y a esa persona se le puede escribir (todo en la misma transacción que lo toma).
async function mandarTanda(env: Env, t: Tanda, max: number, b: Budget, hasta: number) {
  const db = env.DB;
  const p = await prepararTanda(env, t);
  if (t.document_id && (!p.doc || p.doc.archived_at)) { await frenar(db, t.id, 'El catálogo ya no está en Documentos. Cancelá la secuencia y armala de nuevo con otro.'); return 0; }
  b.take();
  let token: string;
  try { token = await serviceToken(env, p.u.email, SEND_SCOPE); } catch (e) { await eventoUnaVez(db, t.id, 'en_espera', (e as Error).message.slice(0, 300)); return 0; }
  const { results: cola } = await db.prepare("SELECT id FROM sec_envios WHERE tanda_id = ? AND estado = 'pendiente' ORDER BY id LIMIT ?").bind(t.id, Math.min(max * 5, 200)).all<{ id: number }>();
  let salieron = 0;
  for (const { id } of cola) {
    if (salieron >= max || b.left() < 1 || Date.now() >= hasta) break;
    const ts = ahora();
    const mid = messageIdDe(id);
    const [, r] = await db.batch([
      db.prepare(`UPDATE sec_envios AS v SET reservado_at = ?, message_id = ?, motivo = ${motivoSql('v', p.u)} WHERE v.id = ? AND v.estado = 'pendiente'
        AND EXISTS (SELECT 1 FROM sec_tandas WHERE id = v.tanda_id AND estado = 'enviando' AND archivado_at IS NULL)
        AND EXISTS (SELECT 1 FROM settings WHERE key = 'secuencias' AND json_extract(value, '$.activo') = 1)`).bind(ts, mid, id),
      db.prepare(`UPDATE sec_envios SET estado = CASE WHEN motivo IS NULL THEN 'enviando' ELSE 'salteado' END WHERE id = ? AND estado = 'pendiente' AND message_id = ? RETURNING ${COLS}, estado`).bind(id, mid),
    ]);
    const v = r.results[0] as (Envio & { estado: string }) | undefined;
    if (!v) break;   // la pausaron, la cancelaron o apagaron la llave
    if (v.estado !== 'enviando') continue;
    const mio = "WHERE id = ? AND message_id = ? AND estado IN ('enviando', 'dudoso')";
    // No salió seguro: vuelve a la cola (o queda cancelado, si la cancelaron mientras tanto).
    const devolver = () => db.prepare(`UPDATE sec_envios SET estado = CASE WHEN EXISTS (SELECT 1 FROM sec_tandas WHERE id = tanda_id AND estado = 'cancelada') THEN 'cancelado' ELSE 'pendiente' END,
      reservado_at = NULL, message_id = NULL ${mio}`).bind(id, mid).run();
    let m: Awaited<ReturnType<typeof p.mail>>;
    try { m = await p.mail(v); } catch (e) { await devolver(); throw e; }
    b.take();
    try {
      const g = await mandar(env, token, { de: p.u, para: v.email, asunto: m.asunto, texto: m.texto, html: m.html, messageId: mid, bajaUrl: m.bajaUrl });
      Object.assign(v, { enviado_at: ts, gmail_id: g.id, thread_id: g.thread });
      await db.prepare(`UPDATE sec_envios SET estado = 'enviado', enviado_at = ?, gmail_id = ?, thread_id = ?, error = NULL ${mio}`).bind(ts, g.id, g.thread, id, mid).run();
      salieron++;
    } catch (e) {
      // Lo que no es una respuesta de Gmail (la base que no guardó) tampoco se sabe: queda reservado y se busca en Enviados.
      if (!(e instanceof ErrorGmail)) throw e;
      if (e.tipo === 'incierto') {
        await db.prepare(`UPDATE sec_envios SET estado = 'dudoso', error = ? ${mio}`).bind(e.message.slice(0, 500), id, mid).run();
        await eventoUnaVez(db, t.id, 'en_espera', 'Gmail no confirmó un mail: se lo busca en Enviados antes de seguir.');
        return salieron;
      }
      if (e.tipo === 'rechazo') { await db.prepare(`UPDATE sec_envios SET estado = 'error', error = ? ${mio}`).bind(e.message.slice(0, 500), id, mid).run(); continue; }
      await devolver();
      if (e.tipo === 'permiso') await frenar(db, t.id, e.message);
      else await eventoUnaVez(db, t.id, 'en_espera', e.message);
      return salieron;
    }
    // Ya salió: si la ficha no se puede escribir ahora, la próxima corrida lo completa.
    await anotarEnFicha(db, t, p.u, v, m.asunto, m.ficha).catch((e) => console.error(`Secuencia ${t.id}, ficha del envío ${id}: ${(e as Error).message}`));
    if (!env.GMAIL_API_URL) await new Promise((ok) => setTimeout(ok, 1000));
  }
  return salieron;
}

export async function gmail<T>(env: Env, token: string, ruta: string): Promise<T> {
  const res = await fetch(`${api(env)}/gmail/v1/users/me/${ruta}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Gmail contestó ${res.status} al leer la casilla.`);
  return res.json<T>();
}

// El mail en Enviados, por su encabezado; null si no está.
export async function buscarEnEnviados(env: Env, token: string, b: Budget, v: { email: string; message_id: string; reservado_at: string }) {
  const q = encodeURIComponent(`in:sent to:${v.email} after:${Math.floor(Date.parse(v.reservado_at) / 1000) - 60}`);
  b.take();
  const lista = await gmail<{ messages?: { id: string }[] }>(env, token, `messages?q=${q}&maxResults=5`);
  for (const { id } of lista.messages ?? []) {
    b.take();
    const m = await gmail<{ id: string; threadId?: string; payload?: { headers?: { name: string; value: string }[] } }>(env, token, `messages/${id}?format=metadata&metadataHeaders=${CABECERA_ENVIO}&metadataHeaders=Message-ID`);
    if (m.payload?.headers?.some((h) => h.value.trim() === v.message_id)) return m;
  }
  return null;
}

// Los que Gmail no confirmó (o que una corrida cortada dejó a medias): se los busca en Enviados. Si están, salieron. Si
// pasaron 15 minutos y no están, quedan en error: no se reintentan solos.
async function resolverDudosos(env: Env, b: Budget) {
  const db = env.DB;
  await db.prepare("UPDATE sec_envios SET estado = 'dudoso', error = 'La corrida se cortó mientras salía.' WHERE estado = 'enviando' AND reservado_at < ?").bind(hace(10 * 60_000)).run();
  const { results } = await db.prepare(`SELECT v.id, v.email, v.message_id, v.reservado_at, t.user_id, u.email AS casilla FROM sec_envios v JOIN sec_tandas t ON t.id = v.tanda_id JOIN users u ON u.id = t.user_id
    WHERE v.estado = 'dudoso' ORDER BY v.reservado_at DESC LIMIT 10`).all<{ id: number; email: string; message_id: string; reservado_at: string; user_id: number; casilla: string }>();
  const tokens = new Map<string, string>();
  for (const v of results) {
    if (b.left() < 25) return;
    if (!tokens.has(v.casilla)) { b.take(); tokens.set(v.casilla, await serviceToken(env, v.casilla)); }
    const token = tokens.get(v.casilla)!;
    const esta = await buscarEnEnviados(env, token, b, v);
    if (esta) {
      await db.prepare("UPDATE sec_envios SET estado = 'enviado', enviado_at = reservado_at, gmail_id = ?, thread_id = ?, error = NULL WHERE id = ? AND estado = 'dudoso'").bind(esta.id, esta.threadId ?? null, v.id).run();
    } else if (v.reservado_at < hace(DUDOSO_MIN * 60_000)) {
      await db.prepare("UPDATE sec_envios SET estado = 'error', error = 'Gmail no confirmó el envío y el mail no está en Enviados: no salió. No se reintenta solo.' WHERE id = ? AND estado = 'dudoso'").bind(v.id).run();
    }
  }
}

// Los que salieron y no llegaron a quedar en la ficha.
async function completarFichas(env: Env) {
  const db = env.DB;
  const { results } = await db.prepare(`SELECT ${COLS} FROM sec_envios WHERE estado = 'enviado' AND activity_id IS NULL AND enviado_at >= ? ORDER BY enviado_at LIMIT 20`).bind(hace(7 * 86_400_000)).all<Envio>();
  const tandas = new Map<number, { t: Tanda; p: Awaited<ReturnType<typeof prepararTanda>> }>();
  for (const v of results) {
    if (!tandas.has(v.tanda_id)) {
      const t = (await db.prepare('SELECT * FROM sec_tandas WHERE id = ?').bind(v.tanda_id).first<Tanda>())!;
      tandas.set(v.tanda_id, { t, p: await prepararTanda(env, t) });
    }
    const { t, p } = tandas.get(v.tanda_id)!;
    const m = await p.mail(v);
    await anotarEnFicha(db, t, p.u, v, m.asunto, m.ficha);
  }
}

// Los avisos de rebote que llegaron a las casillas que mandaron en los últimos días.
async function leerRebotes(env: Env, b: Budget) {
  const db = env.DB;
  const { results: casillas } = await db.prepare(`SELECT u.id, u.email, MAX(t.estado = 'enviando') AS activa, c.rebotes_at FROM sec_tandas t JOIN users u ON u.id = t.user_id
    LEFT JOIN sec_casillas c ON c.user_id = u.id WHERE t.avance_at >= ? GROUP BY u.id ORDER BY c.rebotes_at`).bind(hace(DIAS_REBOTES * 86_400_000)).all<{ id: number; email: string; activa: number; rebotes_at: string | null }>();
  for (const c of casillas) {
    if (!c.activa && c.rebotes_at && c.rebotes_at > hace(30 * 60_000)) continue;
    if (b.left() < 25) return;
    try {
      b.take(); b.take();
      const token = await serviceToken(env, c.email);
      const q = encodeURIComponent(`from:(mailer-daemon OR postmaster) after:${Math.floor((Date.now() - DIAS_REBOTES * 86_400_000) / 1000)}`);
      const lista = await gmail<{ messages?: { id: string }[] }>(env, token, `messages?q=${q}&maxResults=200`);
      const ids = (lista.messages ?? []).map((m) => m.id).reverse();
      const { results: vistos } = await db.prepare('SELECT gmail_id FROM sec_avisos_rebote WHERE user_id = ? AND gmail_id IN (SELECT value FROM json_each(?))').bind(c.id, JSON.stringify(ids)).all<{ gmail_id: string }>();
      const ya = new Set(vistos.map((v) => v.gmail_id));
      for (const id of ids.filter((x) => !ya.has(x)).slice(0, 10)) {
        if (b.left() < 22) return;
        b.take();
        const m = await gmail<{ raw?: string }>(env, token, `messages/${id}?format=raw`);
        const crudo = new TextDecoder().decode(Uint8Array.from(atob((m.raw ?? '').replace(/-/g, '+').replace(/_/g, '/')), (x) => x.charCodeAt(0)));
        await anotarRebote(db, c.id, id, crudo);
      }
      await db.prepare('INSERT INTO sec_casillas (user_id, rebotes_at) VALUES (?1, ?2) ON CONFLICT (user_id) DO UPDATE SET rebotes_at = ?2').bind(c.id, ahora()).run();
    } catch (e) { await anotarFalla(db, e, { origen: 'tarea', ruta: 'secuencias: rebotes' }).catch(() => undefined); }
  }
}

async function anotarRebote(db: D1Database, userId: number, gmailId: string, crudo: string) {
  const a = leerRebote(crudo);
  type Fila = { id: number; tanda_id: number; email: string; contact_id: number | null };
  let v: Fila | null = null;
  const cols = 'v.id, v.tanda_id, v.email, v.contact_id';
  if (!a.demora) {
    // Por el id del mail original; si el aviso no lo trae, por la casilla que falló, solo si el aviso es de Google.
    if (a.message_id) v = await db.prepare(`SELECT ${cols} FROM sec_envios v JOIN sec_tandas t ON t.id = v.tanda_id WHERE v.id = ? AND v.message_id = ? AND t.user_id = ?`)
      .bind(Number(a.message_id.split('.')[1]), a.message_id, userId).first<Fila>();
    if (!v && a.de_google && a.destinatarios.length) v = await db.prepare(`SELECT ${cols} FROM sec_envios v JOIN sec_tandas t ON t.id = v.tanda_id
      WHERE v.email IN (SELECT value FROM json_each(?)) AND v.reservado_at >= ? AND v.estado = 'enviado' AND t.user_id = ? ORDER BY v.reservado_at DESC LIMIT 1`)
      .bind(JSON.stringify(a.destinatarios), hace(DIAS_REBOTES * 86_400_000), userId).first<Fila>();
  }
  const duro = !!v && a.duro && a.destinatarios.includes(v.email);
  await db.batch([
    ...(v && duro ? suprimir(db, v, 'rebote_duro', `La casilla no existe (${a.codigo}, secuencia ${v.tanda_id}).`) : []),
    ...(v ? [db.prepare('UPDATE sec_envios SET rebote_at = COALESCE(rebote_at, ?), rebote = ?, rebote_detalle = ? WHERE id = ?').bind(ahora(), duro ? 'duro' : 'blando', a.codigo, v.id)] : []),
    db.prepare('INSERT OR IGNORE INTO sec_avisos_rebote (user_id, gmail_id, envio_id) VALUES (?, ?, ?)').bind(userId, gmailId, v?.id ?? null),
  ]);
}

async function revisarFreno(db: D1Database, t: Tanda, cfg: ConfigSecuencias) {
  const r = await db.prepare("SELECT COUNT(*) AS n, COUNT(rebote_at) AS rebotes FROM sec_envios WHERE tanda_id = ? AND estado = 'enviado' AND enviado_at >= ?")
    .bind(t.id, t.frenos_desde ?? '').first<{ n: number; rebotes: number }>();
  if (!r || r.n < REBOTES_MIN || (r.rebotes / r.n) * 100 <= cfg.rebotes_pct) return false;
  await frenar(db, t.id, `Rebotaron ${r.rebotes} de ${r.n}: se pausó sola para cuidar la casilla. Revisá la lista antes de seguir.`);
  return true;
}

const terminar = (db: D1Database, id: number) => db.batch([
  db.prepare(`UPDATE sec_tandas SET estado = 'enviada', terminada_at = ?1, updated_at = ?1 WHERE id = ?2 AND estado = 'enviando'
    AND NOT EXISTS (SELECT 1 FROM sec_envios WHERE tanda_id = ?2 AND estado IN ('pendiente', 'enviando'))`).bind(ahora(), id),
  evento(db, id, 'enviada', null, null, true),
]);

export async function correrSecuencias(env: Env, o: { hasta?: number; ya?: boolean } = {}) {
  const db = env.DB;
  if (!env.GOOGLE_SA_JSON) return { mandados: 0 };
  // Si nadie usa secuencias, una sola consulta corta y nada más.
  const hay = await db.prepare(`SELECT 1 FROM sec_tandas WHERE estado IN ('programada', 'enviando') UNION ALL SELECT 1 FROM sec_tandas WHERE avance_at >= ? LIMIT 1`).bind(hace(31 * 86_400_000)).first();
  if (!hay) return { mandados: 0 };
  const hasta = o.hasta ?? Date.now() + 90_000;
  // Una sola corrida a la vez: si no, el tope por día y el ritmo se contarían dos veces.
  const llave = new Date(hasta + 60_000).toISOString();
  const tomada = await db.prepare("INSERT INTO settings (key, value) VALUES ('secuencias_llave', ?1) ON CONFLICT (key) DO UPDATE SET value = ?1 WHERE settings.value < ?2").bind(llave, ahora()).run();
  if (!tomada.meta.changes) return { mandados: 0, ocupada: true };
  let mandados = 0;
  try {
    const b = Budget.of(env);
    for (const [que, paso] of [['dudosos', () => resolverDudosos(env, b)], ['fichas', () => completarFichas(env)], ['rebotes', () => leerRebotes(env, b)]] as const) {
      try { await paso(); } catch (e) { await anotarFalla(db, e, { origen: 'tarea', ruta: `secuencias: ${que}` }).catch(() => undefined); }
    }
    const mandarLoQueToca = async () => {
      const cfg = await leerConfig(db);
      if (!cfg.activo || !(await enHorario(db, cfg))) return;
      const ts = ahora();
      await db.batch([
        db.prepare(`INSERT INTO sec_eventos (tanda_id, accion) SELECT id, 'empezo' FROM sec_tandas WHERE estado = 'programada' AND programada_para <= ? AND archivado_at IS NULL`).bind(ts),
        db.prepare("UPDATE sec_tandas SET estado = 'enviando', iniciada_at = COALESCE(iniciada_at, ?1), updated_at = ?1 WHERE estado = 'programada' AND programada_para <= ?1 AND archivado_at IS NULL").bind(ts),
      ]);
      const { results } = await db.prepare("SELECT * FROM sec_tandas WHERE estado = 'enviando' AND archivado_at IS NULL ORDER BY COALESCE(avance_at, ''), id").all<Tanda>();
      // Una tanda por casilla en cada corrida; las demás casillas se reparten lo que queda de la corrida.
      const porCasilla = [...new Map([...results].reverse().map((t) => [t.user_id, t])).values()].reverse();
      let quedan = porCasilla.length;
      for (const t of porCasilla) {
        const parte = Math.floor(b.left() / quedan--) - 1;
        if (parte < 1 || Date.now() >= hasta) break;
        try {
          const u = await duenio(db, t.user_id);
          if (!u.active || u.deleted_at || !puedeArmar(u) || !habilitada(cfg, u)) { await frenar(db, t.id, 'Quien la manda ya no está habilitado para mandar secuencias.'); continue; }
          if (await revisarFreno(db, t, cfg)) continue;
          // Si Gmail no confirmó uno, primero se aclara ese: con Google caído, seguir sería perder un mail por corrida.
          if (await db.prepare(`SELECT 1 FROM sec_envios v JOIN sec_tandas x ON x.id = v.tanda_id WHERE v.estado = 'dudoso' AND v.reservado_at >= ? AND x.user_id = ? LIMIT 1`)
            .bind(hace(DUDOSO_MIN * 60_000), t.user_id).first()) continue;
          const desde = `${hoyBA()}T03:00:00.000Z`;
          const n = (await db.prepare(`SELECT COUNT(*) AS n FROM sec_envios v JOIN sec_tandas x ON x.id = v.tanda_id WHERE x.user_id = ? AND x.avance_at >= ? AND v.reservado_at >= ? AND v.estado IN ('enviado', 'enviando', 'dudoso')`)
            .bind(t.user_id, desde, desde).first<{ n: number }>())!.n;
          const cupo = Math.min(cfg.por_corrida, parte, cfg.por_dia - n);
          if (cupo <= 0) { await eventoUnaVez(db, t.id, 'en_espera', 'Llegó al tope de mails del día: sigue el próximo día hábil.'); continue; }
          await db.prepare('UPDATE sec_tandas SET avance_at = ? WHERE id = ?').bind(ahora(), t.id).run();
          mandados += await mandarTanda(env, t, cupo, b, hasta);
          await terminar(db, t.id);
        } catch (e) { await anotarFalla(db, e, { origen: 'tarea', ruta: `secuencia ${t.id}: mandar` }).catch(() => undefined); }
      }
    };
    await mandarLoQueToca();
    // Al final y con lo que quede de la corrida: también con los envíos apagados o fuera de horario.
    await leerRespuestas(env, b, hasta, o.ya).catch((e) => anotarFalla(db, e, { origen: 'tarea', ruta: 'secuencias: respuestas' }).catch(() => undefined));
    // Después de leer las respuestas: a quien ya contestó no se le arma seguimiento.
    await correrSeguimientos(env, b, hasta).catch((e) => anotarFalla(db, e, { origen: 'tarea', ruta: 'secuencias: seguimientos' }).catch(() => undefined));
  } finally {
    await db.prepare("UPDATE settings SET value = '' WHERE key = 'secuencias_llave' AND value = ?").bind(llave).run();
  }
  return { mandados };
}
