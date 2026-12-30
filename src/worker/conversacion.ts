import type { Ctx, Env, User } from './env';
import { HttpError, now } from './env';
import { bajarArchivo } from './drive';
import { estadosPec } from './produccion';
import { colorVisible, LISTO_PRODUCCION } from './estadoVentas';
import { conHistorialSql, equipoInterno, equipoInternoSql, mailVisibleSql, puedeVer, visibleSql } from './alcance';
import { asignacionesDe, type Asignacion, type BocetoBase, type LogoElegidoBase, type RenglonBase } from './adjuntosAsignados';
import { adjuntosOc } from './ocCliente';
import { compararTalles, nombreSinTalle, talleCanonico } from './talles';

// Conversación de un pedido (o de un negocio), como los comentarios de una tarea de ClickUp (pedido de Rodrigo del
// 12/11/2026): un chat grupal entre el vendedor, producción y logística, con @menciones, que queda registrado. Entre los
// mensajes se ve la actividad del pedido, leída de donde ya está (no se copia):
// - cambios de etapa, propietario, monto, fecha de entrega, factura… (tabla changes)
// - cambios de estado de cada artículo en producción (produccion_cambios: los de ClickUp y los del CRM)
// - bocetos subidos y aprobados (bocetos)
// - remitos subidos (remitos)
// - notas, mails, llamadas, reuniones, tareas y WhatsApp del registro (activities)
//
// Quiénes la siguen (conversacion_participantes): quien escribe, a quien mencionan, el propietario y quien lo tiene
// asignado en producción. A ellos se les cuentan los mensajes sin leer (el globito del menú y de la tarjeta); a quien
// mencionan, además, le llega un aviso por mail si lo tiene prendido (avisos.ts).
//
// La pantalla la tiene abierta y pide las novedades cada tanto (`desde`): son pocas filas por índice.

// Las menciones van en el texto como @[Nombre](id). Así el texto se entiende solo (en el mail, en Claude) y el id no se
// pierde si cambia el nombre.
const MENCION = /@\[([^\]\n]{1,80})\]\((\d{1,15})\)/g;
const MAX = 5000;
// Imágenes: achicadas en el navegador (lado mayor 2000 px); acá, el tope de una fila de D1 y cuántas por mensaje.
const IMAGENES_POR_MENSAJE = 10;   // imágenes y archivos
const MIMES_IMAGEN = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

export function mencionesDe(body: string) {
  return [...new Set([...body.matchAll(MENCION)].map((m) => Number(m[2])))];
}
// El texto sin la marca de las menciones («@Ceci Dachary»), para el mail y las vistas previas.
// Un GIF o un sticker (gifs.ts) se lee «GIF» o «Sticker».
const MARCA_GIF = /^\[(gif|sticker)(?::\d{1,4}x\d{1,4})?\]\(https:\/\/[^\s)]+\)$/;
export const textoPlano = (body: string) => {
  const g = body.trim().match(MARCA_GIF);
  return g ? (g[1] === 'gif' ? '🎞️ GIF' : '✨ Sticker') : body.replace(MENCION, '@$1');
};

// Lo que se muestra de cada cambio del registro.
const PROPS_CAMBIO = ['hs_pipeline_stage', 'dealstage', 'pipeline', 'owner_id', 'amount', 'hs_total_price', 'closedate', 'fecha_de_entrega', 'fecha_entrega_real',
  'estado_entrega', 'factura_numero', 'oc_cliente', 'archived', 'merged'];

export interface Mensaje {
  id: number; record_id: number; user_id: number | null; body: string; menciones: number[]; responde_a: number | null;
  source: string; editado_at: string | null; borrado_at: string | null; created_at: string; adjuntos: Adjunto[]; reacciones: Reaccion[];
  nc_id?: number | null; nc_numero?: number | null;
  interno: boolean;   // del chat interno del pedido (Producción, Logística y admin; ver más abajo)
}
// Las reacciones de un mensaje, por emoji (en el orden en que se pusieron) con quiénes.
export interface Reaccion { emoji: string; users: number[] }
export interface Adjunto { id: number; mensaje_id: number | null; nombre: string; mime: string; size: number; ancho: number | null; alto: number | null; asignado?: Asignacion[];
  // Un logo o boceto de antes (usadosAntes.ts): de dónde sale y el archivo de Drive al que apunta.
  drive_id?: string | null; origen?: string | null;
  no_es_oc?: number }   // dijeron que no es la orden de compra del cliente (ocCliente.ts)
const COLS_ADJUNTO = 'id, mensaje_id, nombre, mime, size, ancho, alto, drive_id, origen, no_es_oc';
interface MensajeRow extends Omit<Mensaje, 'menciones' | 'adjuntos' | 'reacciones' | 'interno'> { menciones: string; interno: number }
const mensaje = (r: MensajeRow, adjuntos: Adjunto[] = [], reacciones: Reaccion[] = []): Mensaje => ({
  ...r, interno: !!r.interno, menciones: JSON.parse(r.menciones || '[]'), body: r.borrado_at ? '' : r.body, adjuntos: r.borrado_at ? [] : adjuntos,
  reacciones: r.borrado_at ? [] : reacciones,
});
function agrupar(filas: Array<{ mensaje_id: number; emoji: string; user_id: number }>) {
  const por = new Map<number, Reaccion[]>();
  for (const f of filas) {
    const lista = por.get(f.mensaje_id) ?? [];
    const r = lista.find((x) => x.emoji === f.emoji);
    if (r) r.users.push(f.user_id); else lista.push({ emoji: f.emoji, users: [f.user_id] });
    por.set(f.mensaje_id, lista);
  }
  return por;
}
async function reaccionesDe(db: D1Database, mensajeId: number) {
  const { results } = await db.prepare('SELECT mensaje_id, emoji, user_id FROM mensaje_reacciones WHERE mensaje_id = ? ORDER BY created_at, rowid').bind(mensajeId)
    .all<{ mensaje_id: number; emoji: string; user_id: number }>();
  return agrupar(results).get(mensajeId) ?? [];
}

export type Item =
  | ({ key: string; kind: 'mensaje'; at: string } & Mensaje)
  | { key: string; kind: 'cambio'; at: string; prop: string; antes: string | null; despues: string | null; user_id: number | null; actor: string | null; source: string }
  | { key: string; kind: 'articulo'; at: string; campo: string; articulo: string; es_pdv: boolean; antes: string | null; despues: string | null; user_id: number | null; actor: string | null; source: string }
  | { key: string; kind: 'boceto'; at: string; accion: 'subido' | 'aprobado'; boceto_id: number; nombre: string; producto: string | null; version: number; tipo: string; mime: string | null; user_id: number | null }
  | { key: string; kind: 'remito'; at: string; remito_id: number; numero: string | null; estado: string; origen: string; chofer: string | null; user_id: number | null }
  | { key: string; kind: 'logo'; at: string; accion: 'subido' | 'elegido'; logo_id: number; nombre: string; archivo: string; formato: string; vista: string | null; curvas: string;
      producto: string | null; user_id: number | null }
  | { key: string; kind: 'actividad'; at: string; activity_id: number; tipo: string; subject: string; body: string; direction: string | null; status: string | null; due_at: string | null; user_id: number | null };

// ---------- Chat interno (pedido de Producción, Rodrigo 10/12/2026) ----------
// Producción y Logística hablan de un pedido sin que lo vean los comerciales («a veces son problemas que se solucionan y
// no quieren preocupar de más»). Son mensajes de la misma conversación marcados `interno`, solo en pedidos. Los ven, los
// escriben y se los cuenta como sin leer solo a quien es del equipo (alcance.ts, equipoInterno: Producción, Logística y
// admin; Back office no). A los demás no les llegan por ningún lado: ni la conversación, ni la bandeja, ni el globito, ni
// la campanita, ni los archivos, ni Claude. Se leen aparte (leido_interno_hasta): la pestaña «🔒 Interno» de la pantalla.
// Lo que ve cada uno, en SQL sobre `mensajes` (con alias).
export const internoVisibleSql = (ctx: Ctx, al = '') => (equipoInterno(ctx.user) ? '1' : `${al ? `${al}.` : ''}interno = 0`);
// Un mensaje interno, para quien no es del equipo, no existe.
function verInterno(ctx: Ctx, m: { interno?: number | null }) {
  if (m.interno && !equipoInterno(ctx.user)) throw new HttpError(404, 'No existe el mensaje.');
}

async function registro(db: D1Database, recordId: number) {
  const r = await db.prepare('SELECT id, object_type, name, owner_id FROM records WHERE id = ?').bind(recordId)
    .first<{ id: number; object_type: string; name: string; owner_id: number | null }>();
  if (!r) throw new HttpError(404, `No existe el registro ${recordId}.`);
  return r;
}

// Los cambios de estado de los talles de una prenda (talles.ts), hechos juntos (el mismo cambio, por la misma persona, en el
// mismo par de minutos: como el cambio desde el renglón del producto en Producción), van en uno: «pasó «Campera Stone -
// Negro» (5 talles: XS, S, M, L, XL) de … a …».
type FilaCambio = { id: number; campo: string; articulo: string; es_pdv: number; antes: string | null; despues: string | null; user_id: number | null; actor: string | null; source: string; at: string;
  talle: string | null; grupo: string | null };
function juntarTalles(filas: FilaCambio[]) {
  const out: Array<FilaCambio & { talles?: FilaCambio[] }> = [];
  for (const f of filas) {
    const junto = f.grupo ? out.find((x) => x.grupo === f.grupo && x.antes === f.antes && x.despues === f.despues && x.user_id === f.user_id && x.actor === f.actor
      && Math.abs(Date.parse(x.at) - Date.parse(f.at)) <= 120_000 && !(x.talles ?? [x]).some((y) => y.talle === f.talle)) : undefined;
    if (junto) junto.talles = [...(junto.talles ?? [junto]), f];
    else out.push({ ...f });
  }
  return out.map((x) => {
    if (!x.talles) return x;
    const ts = [...x.talles].sort((a, b) => compararTalles(talleCanonico(a.talle), talleCanonico(b.talle)));
    return { ...x, articulo: `${nombreSinTalle(x.articulo)} (${ts.length} talles: ${ts.map((t) => t.talle).join(', ')})` };
  });
}

// La conversación entera (los últimos `limite` de cada cosa) o, con `desde`, lo que cambió después.
export async function conversacion(db: D1Database, ctx: Ctx, recordId: number, opts: { desde?: string | null; limite?: number } = {}) {
  const rec = await registro(db, recordId);
  const ahora = now();
  const desde = opts.desde && !Number.isNaN(Date.parse(opts.desde)) ? new Date(opts.desde).toISOString() : '';
  const lim = Math.min(Math.max(opts.limite ?? 300, 1), 500);
  const [msgs, chs, arts, bocs, rems, acts, parts, adjs, reacs, lgs, elegs, asBocs, asLogos, asRenglones, ocs] = await db.batch([
    // Con `desde`: lo nuevo, lo editado o borrado y aquello a lo que le cambió una reacción.
    // Las notas de la bitácora de una no conformidad llevan su número (nc_numero).
    db.prepare(`SELECT x.*, (SELECT nn.numero FROM no_conformidades nn WHERE nn.id = x.nc_id) AS nc_numero FROM (SELECT * FROM mensajes WHERE record_id = ?1 AND ${internoVisibleSql(ctx)}
      AND (COALESCE(borrado_at, editado_at, created_at) > ?2 OR reaccion_at > ?2) ORDER BY id DESC LIMIT ?3) x ORDER BY x.id`).bind(recordId, desde, lim),
    db.prepare(`SELECT id, prop, old_value, new_value, changed_at, user_id, actor, source FROM changes
      WHERE record_id = ? AND changed_at > ? AND prop IN (SELECT value FROM json_each(?)) ORDER BY changed_at DESC LIMIT ?`)
      .bind(recordId, desde, JSON.stringify(PROPS_CAMBIO), lim),
    db.prepare(`SELECT c.*, pr.talle, CASE WHEN pr.grupo_talle IS NOT NULL THEN pr.pdv_task || '|' || pr.grupo_talle END AS grupo
      FROM produccion_cambios c LEFT JOIN produccion pr ON pr.task_id = c.task_id WHERE c.record_id = ? AND c.at > ? ORDER BY c.at DESC LIMIT ?`).bind(recordId, desde, lim),
    db.prepare(`SELECT id, nombre, producto_nombre, producto, version, tipo, mime, user_id, created_at, aprobado_at, aprobado_por FROM bocetos
      WHERE record_id = ?1 AND archived = 0 AND (created_at > ?2 OR aprobado_at > ?2) ORDER BY id DESC LIMIT 200`).bind(recordId, desde),
    db.prepare(`SELECT id, numero, estado, origen, chofer, subido_por, created_at FROM remitos
      WHERE record_id = ? AND created_at > ? AND estado NOT IN ('duplicado', 'descartado') ORDER BY id DESC LIMIT 100`).bind(recordId, desde),
    db.prepare(`SELECT a.id, a.type, a.subject, substr(a.body, 1, 600) AS body, a.direction, a.status, a.due_at, a.occurred_at, a.created_at, a.owner_id, a.created_by
      FROM activities a JOIN activity_links l ON l.activity_id = a.id AND l.record_id = ?
      WHERE a.archived = 0 AND ${mailVisibleSql('a', ctx.user)} AND (CASE WHEN a.type = 'task' THEN a.created_at ELSE a.occurred_at END) > ?
      ORDER BY a.id DESC LIMIT 150`).bind(recordId, desde),
    db.prepare('SELECT user_id, leido_hasta, leido_interno_hasta, siguiendo, motivo FROM conversacion_participantes WHERE record_id = ?').bind(recordId),
    // Las imágenes de los mensajes (sin el archivo: se baja aparte, /api/mensaje-adjuntos/:id).
    db.prepare(`SELECT ${COLS_ADJUNTO.split(', ').map((c) => `a.${c}`).join(', ')} FROM mensaje_adjuntos a JOIN mensajes m ON m.id = a.mensaje_id
      WHERE a.record_id = ? AND ${internoVisibleSql(ctx, 'm')} ORDER BY a.id`).bind(recordId),
    db.prepare(`SELECT r.mensaje_id, r.emoji, r.user_id FROM mensaje_reacciones r JOIN mensajes m ON m.id = r.mensaje_id
      WHERE m.record_id = ? AND ${internoVisibleSql(ctx, 'm')} ORDER BY r.created_at, r.rowid`).bind(recordId),
    // Logos (logos.ts): los subidos desde este pedido o negocio y los elegidos para sus productos, con lo necesario para
    // la miniatura.
    db.prepare(`SELECT id, etiqueta, nombre, formato, vista, curvas, user_id, created_at FROM logos WHERE record_id = ? AND archived = 0 AND created_at > ? ORDER BY id DESC LIMIT 50`)
      .bind(recordId, desde),
    db.prepare(`SELECT pl.producto, pl.logo_id, pl.user_id, pl.updated_at, l.etiqueta, l.nombre, l.formato, l.vista, l.curvas, l.record_id AS l_record, l.created_at AS l_created,
        (SELECT b.producto_nombre FROM bocetos b WHERE b.record_id = pl.record_id AND b.producto = pl.producto AND b.producto_nombre IS NOT NULL LIMIT 1) AS producto_nombre
      FROM producto_logos pl JOIN logos l ON l.id = pl.logo_id AND l.archived = 0 WHERE pl.record_id = ? AND pl.updated_at > ? LIMIT 100`).bind(recordId, desde),
    // Para marcar los adjuntos ya cargados en un producto (adjuntosAsignados.ts): todos los bocetos vigentes, los logos
    // elegidos y los nombres de los productos. Siempre enteros (no solo lo nuevo): la marca de un mensaje viejo cambia.
    db.prepare('SELECT nombre, size, producto, producto_nombre, estado, cliente FROM bocetos WHERE record_id = ? AND archived = 0 LIMIT 500').bind(recordId),
    db.prepare(`SELECT l.nombre, l.size, pl.producto FROM producto_logos pl JOIN logos l ON l.id = pl.logo_id AND l.archived = 0 WHERE pl.record_id = ? LIMIT 300`).bind(recordId),
    db.prepare('SELECT code, name, grupo_talle FROM line_items WHERE record_id = ? ORDER BY position LIMIT 300').bind(recordId),
    // Las órdenes de compra del cliente (ocCliente.ts), para marcar su archivo en la conversación.
    db.prepare('SELECT adjunto_id, nombre, size FROM oc_cliente WHERE record_id = ? AND archived_at IS NULL').bind(recordId),
  ]);
  const reaccionesPor = agrupar(reacs.results as Array<{ mensaje_id: number; emoji: string; user_id: number }>);
  const asignados = asignacionesDe(adjs.results as unknown as Adjunto[], asBocs.results as unknown as BocetoBase[], asLogos.results as unknown as LogoElegidoBase[],
    asRenglones.results as unknown as RenglonBase[]);
  const adjuntosDe = new Map<number, Adjunto[]>();
  for (const a0 of adjs.results as unknown as Adjunto[]) {
    const a = asignados[String(a0.id)] ? { ...a0, asignado: asignados[String(a0.id)] } : a0;
    adjuntosDe.set(a.mensaje_id!, [...(adjuntosDe.get(a.mensaje_id!) ?? []), a]);
  }
  const items: Item[] = [];
  for (const m of msgs.results as unknown as MensajeRow[]) items.push({ key: `m${m.id}`, kind: 'mensaje', at: m.created_at, ...mensaje(m, adjuntosDe.get(m.id), reaccionesPor.get(m.id)) });
  for (const c of chs.results as Array<{ id: number; prop: string; old_value: string | null; new_value: string | null; changed_at: string; user_id: number | null; actor: string | null; source: string }>) {
    items.push({ key: `c${c.id}`, kind: 'cambio', at: c.changed_at, prop: c.prop, antes: c.old_value, despues: c.new_value, user_id: c.user_id, actor: c.actor, source: c.source });
  }
  for (const a of juntarTalles(arts.results as unknown as FilaCambio[])) {
    items.push({ key: `p${a.id}`, kind: 'articulo', at: a.at, campo: a.campo, articulo: a.articulo, es_pdv: !!a.es_pdv, antes: a.antes, despues: a.despues, user_id: a.user_id, actor: a.actor, source: a.source });
  }
  for (const b of bocs.results as Array<{ id: number; nombre: string; producto_nombre: string | null; producto: string | null; version: number; tipo: string; mime: string | null; user_id: number | null; created_at: string; aprobado_at: string | null; aprobado_por: number | null }>) {
    const base = { boceto_id: b.id, nombre: b.nombre, producto: b.producto_nombre ?? b.producto, version: b.version, tipo: b.tipo, mime: b.mime };
    if (b.created_at > desde) items.push({ key: `b${b.id}`, kind: 'boceto', at: b.created_at, accion: 'subido', ...base, user_id: b.user_id });
    if (b.aprobado_at && b.aprobado_at > desde) items.push({ key: `ba${b.id}`, kind: 'boceto', at: b.aprobado_at, accion: 'aprobado', ...base, user_id: b.aprobado_por });
  }
  for (const r of rems.results as Array<{ id: number; numero: string | null; estado: string; origen: string; chofer: string | null; subido_por: number | null; created_at: string }>) {
    items.push({ key: `r${r.id}`, kind: 'remito', at: r.created_at, remito_id: r.id, numero: r.numero, estado: r.estado, origen: r.origen, chofer: r.chofer, user_id: r.subido_por });
  }
  for (const a of acts.results as Array<{ id: number; type: string; subject: string; body: string; direction: string | null; status: string | null; due_at: string | null; occurred_at: string; created_at: string; owner_id: number | null; created_by: number | null }>) {
    items.push({ key: `a${a.id}`, kind: 'actividad', at: a.type === 'task' ? a.created_at : a.occurred_at, activity_id: a.id, tipo: a.type, subject: a.subject, body: a.body,
      direction: a.direction, status: a.status, due_at: a.due_at, user_id: a.type === 'task' ? (a.created_by ?? a.owner_id) : a.owner_id });
  }
  type LogoFila = { id: number; etiqueta: string | null; nombre: string; formato: string; vista: string | null; curvas: string; user_id: number | null; created_at: string };
  type Elegido = { producto: string; logo_id: number; user_id: number | null; updated_at: string; etiqueta: string | null; nombre: string; formato: string; vista: string | null;
    curvas: string; l_record: number | null; l_created: string; producto_nombre: string | null };
  const elegidos = elegs.results as Elegido[];
  // Subido desde un producto: un solo evento «subió el logo … para …» (no también «eligió»).
  const juntos = new Set<string>();
  for (const l of lgs.results as LogoFila[]) {
    const e = elegidos.find((x) => x.logo_id === l.id && Math.abs(Date.parse(x.updated_at) - Date.parse(l.created_at)) < 60_000);
    if (e) juntos.add(`${e.producto}|${e.logo_id}`);
    items.push({ key: `lg${l.id}`, kind: 'logo', at: l.created_at, accion: 'subido', logo_id: l.id, nombre: l.etiqueta || l.nombre, archivo: l.nombre, formato: l.formato,
      vista: l.vista, curvas: l.curvas, producto: e ? e.producto_nombre ?? e.producto : null, user_id: l.user_id });
  }
  for (const e of elegidos) {
    if (juntos.has(`${e.producto}|${e.logo_id}`)) continue;
    items.push({ key: `le${e.logo_id}-${e.producto}`, kind: 'logo', at: e.updated_at, accion: 'elegido', logo_id: e.logo_id, nombre: e.etiqueta || e.nombre, archivo: e.nombre,
      formato: e.formato, vista: e.vista, curvas: e.curvas, producto: e.producto_nombre ?? e.producto, user_id: e.user_id });
  }
  items.sort((x, y) => x.at.localeCompare(y.at) || x.key.localeCompare(y.key));
  // Quien no es del equipo no ve hasta dónde leyó cada uno lo interno.
  const equipo = equipoInterno(ctx.user);
  const participantes = (parts.results as Array<{ user_id: number; leido_hasta: number; leido_interno_hasta: number; siguiendo: number; motivo: string | null }>)
    .map(({ leido_interno_hasta, ...p }) => ({ ...p, siguiendo: !!p.siguiendo, ...(equipo ? { leido_interno_hasta } : {}) }));
  const yo = participantes.find((p) => p.user_id === ctx.user.id);
  // Los estados de producción con su color de ClickUp, para pintar los cambios de los artículos (solo al abrirla).
  const estados = desde ? undefined : (await estadosPec(db)).map((e) => ({ status: e.status, color: e.status === 'pdv' ? colorVisible(LISTO_PRODUCCION, [])! : e.color }));
  // `interno`: si a quien mira le toca la pestaña «Interno» (pedidos, y del equipo).
  const interno = equipo && rec.object_type === 'order';
  return { ahora, nombre: rec.name, items, participantes, siguiendo: !!yo?.siguiendo, leido_hasta: yo?.leido_hasta ?? 0,
    interno, ...(interno ? { leido_interno_hasta: yo?.leido_interno_hasta ?? 0 } : {}), ...(estados ? { estados } : {}), asignados,
    // `hay`: el pedido ya tiene una (no se sugiere otra); `adjuntos`: los archivos de la conversación que lo son.
    oc_cliente: { hay: ocs.results.length > 0, adjuntos: adjuntosOc(adjs.results as unknown as Adjunto[], ocs.results as unknown as Array<{ adjunto_id: number | null; nombre: string; size: number }>) } };
}

// Quiénes tienen asignado el pedido en producción y son usuarios del CRM (Ceci, Sole…).
async function deProduccion(db: D1Database, recordId: number) {
  const { results } = await db.prepare(`SELECT DISTINCT cp.user_id FROM produccion pr, json_each(pr.asignados) j
      JOIN clickup_personas cp ON cp.clickup_id = j.value
    WHERE pr.record_id = ? AND cp.user_id IS NOT NULL AND (pr.es_pdv = 1 OR pr.estado NOT IN ('entregados', 'anulado'))`).bind(recordId).all<{ user_id: number }>();
  return results.map((r) => r.user_id);
}

// En un mensaje interno solo se puede mencionar a quien es del equipo (si no, el aviso le contaría lo que no tiene que ver).
async function validarMenciones(db: D1Database, ids: number[], interno = false) {
  if (!ids.length) return [];
  const { results } = await db.prepare(`SELECT id, name, ${equipoInternoSql()} AS equipo FROM users WHERE id IN (SELECT value FROM json_each(?)) AND active = 1 AND deleted_at IS NULL`)
    .bind(JSON.stringify(ids)).all<{ id: number; name: string; equipo: number }>();
  const afuera = interno ? results.filter((r) => !r.equipo) : [];
  if (afuera.length) {
    throw new HttpError(400, `${afuera.map((r) => r.name).join(', ')} no ${afuera.length === 1 ? 've' : 'ven'} el chat interno (es solo de Producción, Logística, Depósito y administradores): `
      + 'sacá la mención o escribilo en la conversación de todos.');
  }
  return results.map((r) => r.id);
}

function limpiar(body: unknown) {
  const s = String(body ?? '').replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').trim();
  if (!s) throw new HttpError(400, 'El mensaje está vacío.');
  if (s.length > MAX) throw new HttpError(400, `El mensaje es muy largo (máximo ${MAX} caracteres).`);
  return s;
}

// nc_id: una nota de la bitácora de una no conformidad (noConformidades.ts), que se ve en la conversación del pedido.
// interno: al chat interno del pedido (solo quien es del equipo, solo en pedidos; ver arriba).
export async function escribir(db: D1Database, ctx: Ctx, recordId: number, input: { body: unknown; responde_a?: number | null; adjuntos?: unknown; nc_id?: number | null; interno?: unknown }) {
  const rec = await registro(db, recordId);
  const interno = input.interno === true || input.interno === 1 || input.interno === '1' || input.interno === 'true';
  if (interno && rec.object_type !== 'order') throw new HttpError(400, 'El chat interno es solo de los pedidos.');
  if (interno && !equipoInterno(ctx.user)) throw new HttpError(403, 'El chat interno es solo de Producción, Logística, Depósito y administradores.');
  if (interno && input.nc_id) throw new HttpError(400, 'Las notas de una no conformidad van en la conversación de todos.');
  // Las imágenes ya subidas (subirImagen): de este registro, de quien escribe y todavía sin mensaje.
  const pedidos = [...new Set((Array.isArray(input.adjuntos) ? input.adjuntos : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (pedidos.length > IMAGENES_POR_MENSAJE) throw new HttpError(400, `Van hasta ${IMAGENES_POR_MENSAJE} imágenes por mensaje.`);
  const sueltos = pedidos.length ? (await db.prepare(`SELECT id FROM mensaje_adjuntos WHERE id IN (SELECT value FROM json_each(?)) AND record_id = ? AND user_id = ? AND mensaje_id IS NULL`)
    .bind(JSON.stringify(pedidos), recordId, ctx.user.id).all<{ id: number }>()).results.map((r) => r.id) : [];
  if (sueltos.length !== pedidos.length) throw new HttpError(400, 'Alguna imagen no se terminó de subir o ya es de otro mensaje: volvé a adjuntarla.');
  // Con imágenes, el texto puede ir vacío.
  const body = sueltos.length && !String(input.body ?? '').trim() ? '' : limpiar(input.body);
  let respondeA: number | null = null;
  let autorRespondido: number | null = null;
  if (input.responde_a) {
    const r = await db.prepare(`SELECT id, user_id, interno FROM mensajes WHERE id = ? AND record_id = ? AND ${internoVisibleSql(ctx)}`).bind(Number(input.responde_a), recordId)
      .first<{ id: number; user_id: number | null; interno: number }>();
    if (!r) throw new HttpError(400, 'El mensaje al que respondés no es de esta conversación.');
    // Una respuesta queda del mismo lado que el mensaje (si no, la cita de lo interno quedaría a la vista de todos).
    if (!!r.interno !== interno) throw new HttpError(400, r.interno ? 'Ese mensaje es del chat interno: respondelo ahí.' : 'Ese mensaje es de la conversación de todos: respondelo ahí.');
    respondeA = r.id;
    autorRespondido = r.user_id;
  }
  const menciones = await validarMenciones(db, mencionesDe(body), interno);
  const ts = now();
  const row = await db.prepare(`INSERT INTO mensajes (record_id, user_id, body, menciones, responde_a, source, created_at, nc_id, interno) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`)
    .bind(recordId, ctx.user.id, body, JSON.stringify(menciones), respondeA, ctx.source === 'mcp' ? 'mcp' : 'crm', ts, input.nc_id ?? null, interno ? 1 : 0).first<MensajeRow>();
  const id = row!.id;
  const prod = await deProduccion(db, recordId);
  // En lo interno, el propietario (el comercial) no entra a seguirla: solo los de producción que sean del equipo.
  const equipoIds = interno ? await delEquipo(db, [rec.owner_id, ...prod]) : null;
  const leido = interno ? 'leido_interno_hasta' : 'leido_hasta';
  const stmts: D1PreparedStatement[] = [
    // Quien escribe la sigue y ya leyó hasta acá (en su pestaña).
    db.prepare(`INSERT INTO conversacion_participantes (record_id, user_id, leido_hasta, leido_interno_hasta, siguiendo, motivo) VALUES (?1, ?2, ?3, ?3, 1, 'escribio')
      ON CONFLICT(record_id, user_id) DO UPDATE SET ${leido} = MAX(${leido}, excluded.${leido}), siguiendo = 1`).bind(recordId, ctx.user.id, id),
    // A quien mencionan: la vuelve a seguir aunque la haya dejado.
    // Los que entran ahora tienen por leer desde este mensaje (no toda la conversación de antes).
    ...menciones.filter((u) => u !== ctx.user.id).map((u) => db.prepare(`INSERT INTO conversacion_participantes (record_id, user_id, leido_hasta, leido_interno_hasta, motivo) VALUES (?1, ?2, ?3, ?3, 'mencion')
      ON CONFLICT(record_id, user_id) DO UPDATE SET siguiendo = 1`).bind(recordId, u, id - 1)),
    // El propietario y producción: si no la dejaron de seguir antes.
    ...[[rec.owner_id, 'propietario'] as const, ...prod.map((u) => [u, 'produccion'] as const)].filter(([u]) => u && u !== ctx.user.id && (!equipoIds || equipoIds.includes(u)))
      .map(([u, motivo]) => db.prepare('INSERT OR IGNORE INTO conversacion_participantes (record_id, user_id, leido_hasta, leido_interno_hasta, motivo) VALUES (?1, ?2, ?3, ?3, ?4)').bind(recordId, u, id - 1, motivo)),
    // Aviso por mail a los mencionados (sale con los demás avisos, si lo tienen prendido).
    // (Los mensajes los escribe siempre una persona, desde la pantalla, Claude o la API con su token.)
    ...menciones.filter((u) => u !== ctx.user.id).map((u) =>
      db.prepare("INSERT INTO avisos (user_id, kind, record_id, by_user, mensaje_id) VALUES (?, 'mencion', ?, ?, ?)").bind(u, recordId, ctx.user.id, id)),
    // A quien le responden (si no lo mencionan en la respuesta): a la campanita, no al mail.
    ...(autorRespondido && autorRespondido !== ctx.user.id && !menciones.includes(autorRespondido)
      ? [db.prepare("INSERT INTO avisos (user_id, kind, record_id, by_user, mensaje_id, sent_at, error) VALUES (?, 'respuesta', ?, ?, ?, ?, 'solo en el CRM')")
        .bind(autorRespondido, recordId, ctx.user.id, id, ts)] : []),
    // Las imágenes quedan del mensaje.
    ...(sueltos.length ? [db.prepare('UPDATE mensaje_adjuntos SET mensaje_id = ? WHERE id IN (SELECT value FROM json_each(?))').bind(id, JSON.stringify(sueltos))] : []),
    // La conversación cuenta como actividad del registro (lo interno no: la vería el comercial en «Última actividad»).
    ...(interno ? [] : [db.prepare('UPDATE records SET last_activity_at = ? WHERE id = ?').bind(ts, recordId)]),
  ];
  await db.batch(stmts);
  ctx.mensajeNuevo?.({ tipo: 'mensaje', id, en: recordId }, () => aQuienLeLlega(db, rec, ctx.user.id, autorRespondido, interno));
  const adjuntos = sueltos.length ? (await db.prepare(`SELECT ${COLS_ADJUNTO} FROM mensaje_adjuntos WHERE mensaje_id = ? ORDER BY id`).bind(id).all<Adjunto>()).results : [];
  return mensaje(row!, adjuntos);
}

// A quiénes les llega un mensaje: los que siguen la conversación y a quien le responden (aunque la haya dejado), menos quien lo
// escribe. Con las reglas de la bandeja: lo interno, solo al equipo; y nadie se entera de un registro que ya no ve.
async function aQuienLeLlega(db: D1Database, rec: { id: number; object_type: string; owner_id: number | null }, autor: number, respondido: number | null, interno: boolean) {
  const { results } = await db.prepare(`SELECT u.* FROM conversacion_participantes p JOIN users u ON u.id = p.user_id AND u.active = 1 AND u.deleted_at IS NULL
    WHERE p.record_id = ? AND p.user_id != ? AND (p.siguiendo = 1 OR p.user_id = ?)`).bind(rec.id, autor, respondido ?? 0).all<User>();
  const ids: number[] = [];
  for (const u of results) if ((!interno || equipoInterno(u)) && await puedeVer(db, u, rec as Parameters<typeof puedeVer>[2])) ids.push(u.id);
  return ids;
}

// De los usuarios dados, los que son del equipo del chat interno.
async function delEquipo(db: D1Database, ids: Array<number | null>) {
  const lista = [...new Set(ids.filter((u): u is number => !!u))];
  if (!lista.length) return [];
  const { results } = await db.prepare(`SELECT id FROM users WHERE id IN (SELECT value FROM json_each(?)) AND active = 1 AND ${equipoInternoSql()}`)
    .bind(JSON.stringify(lista)).all<{ id: number }>();
  return results.map((r) => r.id);
}

async function propio(db: D1Database, ctx: Ctx, id: number) {
  const m = await db.prepare('SELECT * FROM mensajes WHERE id = ?').bind(id).first<MensajeRow>();
  if (!m || m.borrado_at) throw new HttpError(404, 'No existe el mensaje.');
  verInterno(ctx, m);
  return m;
}

// Solo quien lo escribió lo edita; lo borra quien lo escribió o un administrador. Se ve que fue editado o borrado.
export async function editarMensaje(db: D1Database, ctx: Ctx, id: number, body: unknown) {
  const m = await propio(db, ctx, id);
  if (m.user_id !== ctx.user.id) throw new HttpError(403, 'Solo quien escribió el mensaje lo puede editar.');
  const adjuntos = (await db.prepare(`SELECT ${COLS_ADJUNTO} FROM mensaje_adjuntos WHERE mensaje_id = ? ORDER BY id`).bind(id).all<Adjunto>()).results;
  // Un mensaje con imágenes puede quedar sin texto.
  const texto = adjuntos.length && !String(body ?? '').trim() ? '' : limpiar(body);
  const reacciones = await reaccionesDe(db, id);
  if (texto === m.body) return mensaje(m, adjuntos, reacciones);
  const antes = JSON.parse(m.menciones || '[]') as number[];
  const menciones = await validarMenciones(db, mencionesDe(texto), !!m.interno);
  const row = await db.prepare('UPDATE mensajes SET body = ?, menciones = ?, editado_at = ? WHERE id = ? RETURNING *').bind(texto, JSON.stringify(menciones), now(), id).first<MensajeRow>();
  // Los que se mencionan recién ahora también se enteran.
  const nuevos = menciones.filter((u) => !antes.includes(u) && u !== ctx.user.id);
  if (nuevos.length) {
    await db.batch(nuevos.flatMap((u) => [
      db.prepare(`INSERT INTO conversacion_participantes (record_id, user_id, leido_hasta, leido_interno_hasta, motivo) VALUES (?1, ?2, ?3, ?3, 'mencion')
        ON CONFLICT(record_id, user_id) DO UPDATE SET siguiendo = 1, ${m.interno ? 'leido_interno_hasta = MIN(leido_interno_hasta' : 'leido_hasta = MIN(leido_hasta'}, excluded.leido_hasta)`).bind(m.record_id, u, id - 1),
      db.prepare("INSERT INTO avisos (user_id, kind, record_id, by_user, mensaje_id) VALUES (?, 'mencion', ?, ?, ?)").bind(u, m.record_id, ctx.user.id, id),
    ]));
  }
  return mensaje(row!, adjuntos, reacciones);
}

// Poner o sacar una reacción (tocar el mismo emoji otra vez la saca). Un emoji solo, no texto.
export async function reaccionar(db: D1Database, ctx: Ctx, id: number, emoji: unknown) {
  const e = String(emoji ?? '').trim();
  if (!e || e.length > 16 || !/^\p{Extended_Pictographic}/u.test(e) || /[\p{L}\p{N}]/u.test(e)) throw new HttpError(400, 'La reacción tiene que ser un emoji.');
  const m = await db.prepare('SELECT id, borrado_at, interno FROM mensajes WHERE id = ?').bind(id).first<{ id: number; borrado_at: string | null; interno: number }>();
  if (!m || m.borrado_at) throw new HttpError(404, 'No existe el mensaje.');
  verInterno(ctx, m);
  const ya = await db.prepare('SELECT 1 FROM mensaje_reacciones WHERE mensaje_id = ? AND user_id = ? AND emoji = ?').bind(id, ctx.user.id, e).first();
  await db.batch([
    ya ? db.prepare('DELETE FROM mensaje_reacciones WHERE mensaje_id = ? AND user_id = ? AND emoji = ?').bind(id, ctx.user.id, e)
      : db.prepare('INSERT INTO mensaje_reacciones (mensaje_id, user_id, emoji) VALUES (?, ?, ?)').bind(id, ctx.user.id, e),
    db.prepare('UPDATE mensajes SET reaccion_at = ? WHERE id = ?').bind(now(), id),
  ]);
  return { reacciones: await reaccionesDe(db, id) };
}

export async function borrarMensaje(db: D1Database, ctx: Ctx, id: number) {
  const m = await propio(db, ctx, id);
  if (m.user_id !== ctx.user.id && ctx.user.role !== 'admin') throw new HttpError(403, 'Solo quien escribió el mensaje (o un administrador) lo puede borrar.');
  // Las imágenes de un mensaje borrado no se ven más: se borran (y liberan lugar en la base).
  await db.batch([
    db.prepare('UPDATE mensajes SET borrado_at = ? WHERE id = ?').bind(now(), id),
    borrarPartes(db, 'mensaje_id = ?', id),
    db.prepare('DELETE FROM mensaje_adjuntos WHERE mensaje_id = ?').bind(id),
  ]);
  return { ok: true };
}

// interno: lo leído en la pestaña «Interno» (cada pestaña se lee aparte).
export async function marcarLeido(db: D1Database, ctx: Ctx, recordId: number, hasta: number, interno = false) {
  const h = Math.max(0, Math.floor(Number(hasta) || 0));
  if (interno && !equipoInterno(ctx.user)) throw new HttpError(403, 'El chat interno es solo de Producción, Logística, Depósito y administradores.');
  const col = interno ? 'leido_interno_hasta' : 'leido_hasta';
  await db.batch([
    db.prepare(`UPDATE conversacion_participantes SET ${col} = MAX(${col}, ?) WHERE record_id = ? AND user_id = ?`).bind(h, recordId, ctx.user.id),
    // Lo que se leyó en la conversación ya no queda pendiente en la campanita (los avisos de esa pestaña).
    db.prepare(`UPDATE avisos SET leido_at = ? WHERE user_id = ? AND record_id = ? AND kind IN ('mencion', 'respuesta') AND leido_at IS NULL AND mensaje_id <= ?
      AND mensaje_id IN (SELECT id FROM mensajes WHERE record_id = ? AND interno = ?)`)
      .bind(now(), ctx.user.id, recordId, h, recordId, interno ? 1 : 0),
  ]);
  return { ok: true };
}

// «Marcar como no leída» (la bandeja): vuelve a quedar pendiente desde el último mensaje de otra persona.
export async function marcarNoLeido(db: D1Database, ctx: Ctx, recordId: number) {
  await registro(db, recordId);
  const ultimo = await db.prepare('SELECT MAX(id) AS id FROM mensajes WHERE record_id = ? AND interno = 0 AND borrado_at IS NULL AND COALESCE(user_id, 0) != ?')
    .bind(recordId, ctx.user.id).first<{ id: number | null }>();
  if (!ultimo?.id) throw new HttpError(400, 'No hay mensajes de otras personas para dejar sin leer.');
  await db.prepare(`INSERT INTO conversacion_participantes (record_id, user_id, leido_hasta, siguiendo, motivo) VALUES (?, ?, ?, 1, 'manual')
    ON CONFLICT(record_id, user_id) DO UPDATE SET leido_hasta = excluded.leido_hasta, siguiendo = 1`).bind(recordId, ctx.user.id, ultimo.id - 1).run();
  return { ok: true, leido_hasta: ultimo.id - 1 };
}

export async function seguir(db: D1Database, ctx: Ctx, recordId: number, si: boolean) {
  await registro(db, recordId);
  const ultimo = await db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM mensajes WHERE record_id = ?').bind(recordId).first<{ id: number }>();
  await db.prepare(`INSERT INTO conversacion_participantes (record_id, user_id, leido_hasta, leido_interno_hasta, siguiendo, motivo) VALUES (?1, ?2, ?3, ?3, ?4, 'manual')
    ON CONFLICT(record_id, user_id) DO UPDATE SET siguiendo = excluded.siguiendo`).bind(recordId, ctx.user.id, ultimo?.id ?? 0, si ? 1 : 0).run();
  return { siguiendo: si };
}

// Las conversaciones que sigue el usuario, la más reciente primero, con cuántos mensajes no leyó (y en cuántos lo
// mencionan) y el último mensaje. Con `noLeidas`, solo las que tienen algo sin leer (el globito del menú).
export async function bandeja(db: D1Database, ctx: Ctx, opts: { noLeidas?: boolean; limite?: number } = {}) {
  const lim = Math.min(opts.limite ?? 50, 200);
  // Lo interno, solo para el equipo y contra su propia marca de leído (leido_interno_hasta); a los demás no se les cuenta.
  const eq = equipoInterno(ctx.user);
  const sinLeer = `((m.interno = 0 AND m.id > p.leido_hasta)${eq ? ' OR (m.interno = 1 AND m.id > p.leido_interno_hasta)' : ''})`;
  const ve = eq ? '1' : 'm.interno = 0';
  const { results } = await db.prepare(`SELECT * FROM (SELECT p.record_id, r.object_type, r.name, p.leido_hasta,
      (SELECT COUNT(*) FROM mensajes m WHERE m.record_id = p.record_id AND ${sinLeer} AND m.borrado_at IS NULL AND COALESCE(m.user_id, 0) != p.user_id) AS no_leidos,
      ${eq ? `(SELECT COUNT(*) FROM mensajes m WHERE m.record_id = p.record_id AND m.interno = 1 AND m.id > p.leido_interno_hasta AND m.borrado_at IS NULL AND COALESCE(m.user_id, 0) != p.user_id)` : '0'} AS internos_no_leidos,
      (SELECT COUNT(*) FROM mensajes m, json_each(m.menciones) j WHERE m.record_id = p.record_id AND ${sinLeer} AND m.borrado_at IS NULL AND j.value = p.user_id) AS menciones,
      (SELECT MAX(m.id) FROM mensajes m WHERE m.record_id = p.record_id AND ${ve} AND m.borrado_at IS NULL) AS ultimo_id,
      (SELECT MAX(m.id) FROM mensajes m WHERE m.record_id = p.record_id AND ${ve} AND m.borrado_at IS NULL AND COALESCE(m.user_id, 0) != p.user_id) AS ajeno_id
    FROM conversacion_participantes p JOIN records r ON r.id = p.record_id AND r.archived = 0
    WHERE p.user_id = ? AND p.siguiendo = 1 AND ${conHistorialSql('r', ctx.user)}) WHERE ultimo_id IS NOT NULL ${opts.noLeidas ? 'AND no_leidos > 0' : ''}
    ORDER BY ultimo_id DESC LIMIT ?`).bind(ctx.user.id, lim)
    .all<{ record_id: number; object_type: string; name: string; leido_hasta: number; no_leidos: number; internos_no_leidos: number; menciones: number; ultimo_id: number; ajeno_id: number | null }>();
  // Lo que se muestra: el último mensaje; con algo sin leer, el último de otra persona (lo que falta leer, no lo mío).
  const mostrar = (r: (typeof results)[number]) => (r.no_leidos > 0 && r.ajeno_id ? r.ajeno_id : r.ultimo_id);
  const ultimos = results.length ? new Map((await db.prepare('SELECT id, user_id, body, created_at, interno FROM mensajes WHERE id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(results.map(mostrar))).all<{ id: number; user_id: number | null; body: string; created_at: string; interno: number }>()).results.map((m) => [m.id, m])) : new Map();
  const conversaciones = results.map(({ ajeno_id: _a, ...r }) => {
    const u = ultimos.get(mostrar({ ...r, ajeno_id: _a }));
    return { ...r, ultimo: u ? { ...u, interno: !!u.interno, body: textoPlano(u.body).slice(0, 240) || '📎 Adjunto' } : null };
  });
  return {
    no_leidos: conversaciones.reduce((s, c) => s + c.no_leidos, 0),
    menciones: conversaciones.reduce((s, c) => s + c.menciones, 0),
    conversaciones,
  };
}

// Los pedidos con chat interno (para el candado de las tarjetas de Producción y Cronograma): cuántos mensajes internos
// tiene cada uno y cuántos no leyó quien mira. Solo para el equipo; a los demás, nada. `ids`: solo esos pedidos.
export async function internos(db: D1Database, ctx: Ctx, ids?: number[] | null) {
  if (!equipoInterno(ctx.user)) return { pedidos: {} as Record<number, { total: number; no_leidos: number }> };
  const lista = ids?.filter((n) => Number.isInteger(n) && n > 0).slice(0, 2000) ?? null;
  // Arranca por los mensajes internos (índice mensajes_interno), que son pocos. Con JOIN solo, SQLite partía de todos los
  // pedidos, negocios y contactos para llegar a ellos (guardia del 23/12/2026).
  const { results } = await db.prepare(`SELECT m.record_id, COUNT(*) AS total,
      SUM(CASE WHEN m.id > COALESCE(p.leido_interno_hasta, 0) AND COALESCE(m.user_id, 0) != ?1 AND COALESCE(p.siguiendo, 0) = 1 THEN 1 ELSE 0 END) AS no_leidos
    FROM mensajes m INDEXED BY mensajes_interno CROSS JOIN records r ON r.id = m.record_id AND r.archived = 0
    LEFT JOIN conversacion_participantes p ON p.record_id = m.record_id AND p.user_id = ?1
    WHERE m.interno = 1 AND m.borrado_at IS NULL ${lista ? 'AND m.record_id IN (SELECT value FROM json_each(?2))' : ''} AND ${visibleSql('r', ctx.user)}
    GROUP BY m.record_id`).bind(ctx.user.id, ...(lista ? [JSON.stringify(lista)] : []))
    .all<{ record_id: number; total: number; no_leidos: number }>();
  return { pedidos: Object.fromEntries(results.map((r) => [r.record_id, { total: r.total, no_leidos: r.no_leidos }])) };
}

// ---------- Imágenes y archivos ----------

const esGif = (b: Uint8Array) => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46;
const esJpeg = (b: Uint8Array) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
const esPng = (b: Uint8Array) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
const esWebp = (b: Uint8Array) => b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45;
const esPdf = (b: Uint8Array) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46;   // %PDF

// Hasta 20 MB por archivo, en pedazos de 1,5 MB (una fila de D1 no puede pasar de 2 MB).
const ARCHIVO_MAX = 20 * 1024 * 1024;
const PEDAZO = 1_500_000;
// Los demás archivos que se pueden adjuntar (se descargan; no se abren en el CRM): planillas, documentos, presentaciones,
// texto, comprimidos y archivos de diseño.
const OTROS: Record<string, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xls: 'application/vnd.ms-excel', csv: 'text/csv', ods: 'application/vnd.oasis.opendocument.spreadsheet',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', doc: 'application/msword', odt: 'application/vnd.oasis.opendocument.text', rtf: 'application/rtf',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ppt: 'application/vnd.ms-powerpoint', txt: 'text/plain',
  zip: 'application/zip', rar: 'application/vnd.rar', '7z': 'application/x-7z-compressed',
  ai: 'application/postscript', eps: 'application/postscript', psd: 'image/vnd.adobe.photoshop', cdr: 'application/vnd.corel-draw', svg: 'image/svg+xml',
  dxf: 'image/vnd.dxf', heic: 'image/heic', tif: 'image/tiff', tiff: 'image/tiff', mp4: 'video/mp4', mov: 'video/quicktime',
};
// Qué es un archivo, mirando el contenido: una imagen o un PDF tienen que serlo de verdad; lo demás va por la extensión.
// También lo usan los adjuntos de los encargos (encargoAdjuntos.ts).
export function tipoArchivo(bytes: Uint8Array, nombre: string) {
  const ext = (nombre.match(/\.([a-z0-9]{1,5})$/i)?.[1] ?? '').toLowerCase();
  const mime = esJpeg(bytes) ? 'image/jpeg' : esPng(bytes) ? 'image/png' : esWebp(bytes) ? 'image/webp' : esGif(bytes) ? 'image/gif'
    : esPdf(bytes) ? 'application/pdf' : OTROS[ext] ?? null;
  if (!mime) throw new HttpError(415, `No se pueden adjuntar archivos .${ext || 'sin extensión'}. Van imágenes, PDF, planillas, documentos, ZIP y archivos de diseño.`);
  return mime;
}
export { ARCHIVO_MAX, MIMES_IMAGEN };
// Lo que se muestra en el CRM (el resto se descarga).
export const seVe = (mime: string) => MIMES_IMAGEN.includes(mime) || mime === 'application/pdf';

const borrarPartes = (db: D1Database, where: string, ...binds: unknown[]) =>
  db.prepare(`DELETE FROM mensaje_adjunto_partes WHERE adjunto_id IN (SELECT id FROM mensaje_adjuntos WHERE ${where})`).bind(...binds);

// Sube un archivo para el próximo mensaje (queda sin mensaje hasta que se manda). Se mira el contenido, no solo lo que dice
// el navegador: una imagen o un PDF tienen que serlo de verdad; lo demás va por la extensión y se baja como archivo.
export async function subirAdjunto(db: D1Database, ctx: Ctx, recordId: number, archivo: File, medidas: { ancho?: unknown; alto?: unknown } = {}) {
  await registro(db, recordId);
  const bytes = new Uint8Array(await archivo.arrayBuffer());
  if (!bytes.length) throw new HttpError(400, 'El archivo está vacío.');
  if (bytes.length > ARCHIVO_MAX) throw new HttpError(413, 'El archivo es muy pesado (más de 20 MB). Comprimilo o compartí el link de Drive.');
  const mime = tipoArchivo(bytes, archivo.name);
  const dim = (v: unknown) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 && n < 20000 ? n : null; };
  const nombre = (archivo.name || (mime === 'application/pdf' ? 'documento.pdf' : 'imagen')).replace(/[\r\n]/g, ' ').slice(0, 160);
  // De paso, los que alguien subió y nunca mandó (de hace más de un día).
  const viejo = new Date(Date.now() - 86_400_000).toISOString();
  await db.batch([
    borrarPartes(db, 'user_id = ? AND mensaje_id IS NULL AND created_at < ?', ctx.user.id, viejo),
    db.prepare('DELETE FROM mensaje_adjuntos WHERE user_id = ? AND mensaje_id IS NULL AND created_at < ?').bind(ctx.user.id, viejo),
  ]);
  const row = await db.prepare(`INSERT INTO mensaje_adjuntos (record_id, user_id, nombre, mime, size, ancho, alto, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    RETURNING ${COLS_ADJUNTO}`).bind(recordId, ctx.user.id, nombre, mime, bytes.length, MIMES_IMAGEN.includes(mime) ? dim(medidas.ancho) : null,
    MIMES_IMAGEN.includes(mime) ? dim(medidas.alto) : null, bytes.subarray(0, PEDAZO)).first<Adjunto>();
  for (let n = 1; n * PEDAZO < bytes.length; n++) {
    await db.prepare('INSERT INTO mensaje_adjunto_partes (adjunto_id, n, data) VALUES (?, ?, ?)').bind(row!.id, n, bytes.subarray(n * PEDAZO, (n + 1) * PEDAZO)).run();
  }
  return row!;
}

// Sacar un archivo subido que todavía no se mandó.
export async function quitarAdjunto(db: D1Database, ctx: Ctx, id: number) {
  await db.batch([
    borrarPartes(db, 'id = ? AND user_id = ? AND mensaje_id IS NULL', id, ctx.user.id),
    db.prepare('DELETE FROM mensaje_adjuntos WHERE id = ? AND user_id = ? AND mensaje_id IS NULL').bind(id, ctx.user.id),
  ]);
  return { ok: true };
}

// El archivo entero (los pedazos, en orden): el de un mensaje (no borrado) o, mientras no se mandó, solo para quien lo subió.
export async function adjunto(env: Env, ctx: Ctx, id: number): Promise<{ record_id: number; nombre: string; mime: string; bytes: Uint8Array<ArrayBuffer> | ReadableStream | null }> {
  const db = env.DB;
  // Los archivos de un mensaje interno, solo para el equipo.
  const a = await db.prepare(`SELECT a.record_id, a.mensaje_id, a.user_id, a.nombre, a.mime, a.size, a.data, a.drive_id FROM mensaje_adjuntos a
      LEFT JOIN mensajes m ON m.id = a.mensaje_id WHERE a.id = ? AND (a.mensaje_id IS NULL OR (m.borrado_at IS NULL AND ${internoVisibleSql(ctx, 'm')}))`)
    .bind(id).first<{ record_id: number; mensaje_id: number | null; user_id: number | null; nombre: string; mime: string; size: number; data: ArrayBuffer | number[]; drive_id: string | null }>();
  if (!a || (a.mensaje_id == null && a.user_id !== ctx.user.id)) throw new HttpError(404, 'No existe el archivo.');
  // Uno de antes no está en la base: es el archivo de Drive.
  if (a.drive_id) return { record_id: a.record_id, nombre: a.nombre, mime: a.mime, bytes: (await bajarArchivo(env, a.drive_id)).body };
  const aBytes = (d: ArrayBuffer | number[]) => (d instanceof ArrayBuffer ? new Uint8Array(d) : new Uint8Array(d));
  const primero = aBytes(a.data);
  let bytes = primero;
  if (a.size > primero.length) {
    const { results } = await db.prepare('SELECT data FROM mensaje_adjunto_partes WHERE adjunto_id = ? ORDER BY n').bind(id).all<{ data: ArrayBuffer | number[] }>();
    bytes = new Uint8Array(a.size);
    bytes.set(primero, 0);
    let pos = primero.length;
    for (const r of results) { const p = aBytes(r.data); bytes.set(p, pos); pos += p.length; }
  }
  return { record_id: a.record_id, nombre: a.nombre, mime: a.mime, bytes };
}
