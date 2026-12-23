import { estadoVisible } from './estadoVentas';
import type { Ctx, Env, User } from './env';
import { HttpError, now } from './env';
import { canWrite } from './auth';
import { duenosVistos, esMarketing, ladoComercial, puedeVer, tienePerfil, veTodo, visibleSql } from './alcance';
import { avisarNc, cerrarTareaNc, tomarNc } from './ncAvisos';
import { escribir } from './conversacion';
import { feriados, plazos } from './ncPlazos';
import { likeContiene } from './like';

// No conformidades (pedido de Rodrigo del 09/12/2026; docs/NO-CONFORMIDADES.md). El registro de reclamos de clientes que
// estaba en Formas Studio, ahora en el Hub y atado al pedido: la empresa, el PDV y los artículos de Producción (con su
// proveedor e impresor) salen del pedido, no se escriben a mano.
//
// Quién ve qué (como en Studio, con los permisos del Hub):
//   - Ven todas: los administradores, Producción, Back office y las vendedoras con «Lo de todos».
//   - Las demás personas ven las que cargaron, las que tienen de responsables y las de sus cuentas: el pedido es de ellas o
//     de alguien cuyo trabajo ven («Qué ve»), o la cargó una de esas personas.
//   - Logística, además, las del área Logística y, solo para mirar, las que lleva Producción (23/12/2026): las del área
//     Producción y las que van a Producción y todavía no tienen área.
//   - Marketing no las tiene. «Solo mira» ve según su perfil y no cambia nada.
// Quién cambia qué:
//   - El reclamo (fecha, canal, causa, severidad, descripción, productos y adjuntos) y las notas: quien la ve, salvo
//     Logística en las que solo mira.
//   - El tratamiento (acción, área, responsable, estado, cierre, verificación, costo): quien la gestiona (administradores y
//     Producción), su responsable y el área a la que le toca (Back office en Administración, Logística en Logística, la
//     ejecutiva de la cuenta en Ventas).
//   - Borrar: quien la gestiona.

export const ESTADOS = ['Pendiente de aprobación', 'En proceso', 'En verificación', 'Cerrada', 'Reabierta'] as const;
export const PENDIENTE = ESTADOS[0];
export const CERRADA = 'Cerrada';
export const SEVERIDADES = ['Leve', 'Moderada', 'Grave', 'Crítica'] as const;
// Días hábiles para resolver, según la severidad (los de Studio, ahora hábiles: parte 5, ncPlazos.ts).
export const SLA: Record<string, number> = { Leve: 10, Moderada: 8, Grave: 5, Crítica: 2 };
export const CAUSAS = ['Faltaron unidades', 'Mal impreso', 'Otro color', 'No cumplió fecha de evento', 'Mala calidad', 'Otro producto', 'Otros'] as const;
export const CANALES = ['Cliente', 'Vendedor', 'Producción', 'Administración', 'Logística', 'Otros'] as const;
export const DESTINOS = ['Administración', 'Producción'] as const;
export const AREAS = ['Administración', 'Producción', 'Ventas', 'Logística', 'Compras'] as const;
export const VERIFICACIONES = ['Pendiente', 'Eficaz', 'No eficaz', 'No aplica'] as const;
// Parte 4 (P8): dónde se rompió, además de lo que vio el cliente (la causa).
export const ORIGENES = ['Ventas o arte', 'Compras o proveedor', 'Producción', 'Logística', 'El cliente'] as const;
export const VERIFICACION = 'En verificación';
const GRAVES = ['Grave', 'Crítica'];
// Días para revisar la eficacia si no ponen la fecha (P10: «los próximos pedidos o 90 días»).
const DIAS_VERIFICAR = 90;
const COSTOS = ['costo_reposicion', 'costo_flete', 'costo_descuento', 'costo_horas', 'costo_otros'] as const;

const MAX_ADJUNTO = 25 * 1024 * 1024;
const MAX_ADJUNTOS = 30;
// Lo que se puede adjuntar: fotos, videos, audios y documentos.
const TIPOS: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/heic': 'heic',
  'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm',
  'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/webm': 'weba', 'audio/x-m4a': 'm4a',
  'application/pdf': 'pdf',
  'application/msword': 'doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt', 'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
};

export const codigoNc = (n: number) => `NC-${String(n).padStart(4, '0')}`;

// ---------- Permisos ----------

// Las ven todas: administradores, Producción, Back office y vendedoras con «Lo de todos».
export const veTodas = (u: User) => u.role === 'admin' || tienePerfil(u, 'produccion') || tienePerfil(u, 'backoffice') || veTodo(u);
// La gestionan (aprueban, cambian todo, borran): administradores y Producción (en Studio, Producción era administradora de NC).
export const gestiona = (u: User) => u.role === 'admin' || tienePerfil(u, 'produccion');
// Marketing (y solo Marketing) no las tiene.
export const sinNc = (u: User) => u.role !== 'admin' && esMarketing(u) && !veTodas(u) && !ladoComercial(u) && !tienePerfil(u, 'logistica');
export function acceso(u: User) {
  if (sinNc(u)) throw new HttpError(403, 'No conformidades no está en el perfil Marketing.');
}

const enteros = (ns: Iterable<number>) => [...ns].map(Number).filter(Number.isInteger).join(', ') || '0';

const NO_LA_VES = 'No tenés permiso para ver esta no conformidad. Si la necesitás, pedile a un administrador del Hub.';

// La condición SQL de las que ve (`al`: la tabla no_conformidades): las que le tocan y, Logística, las que lleva Producción.
export async function ncVisibleSql(db: D1Database, user: User, al = 'n') {
  const propias = await ncPropiaSql(db, user, al);
  if (propias === '1' || !tienePerfil(user, 'logistica')) return propias;
  return `(${propias} OR COALESCE(NULLIF(${al}.area, ''), ${al}.destino) = 'Producción')`;
}

// Las que ve y además puede completar (el reclamo, los archivos, las notas).
async function ncPropiaSql(db: D1Database, user: User, al = 'n') {
  if (veTodas(user)) return '1';
  const id = Number(user.id);
  // Además, las que le avisaron (ncAvisos.ts): si le tocó enterarse, la puede abrir.
  const c = [`${al}.created_by = ${id}`, `${al}.responsable_id = ${id}`, `${al}.vendedor_id = ${id}`,
    `EXISTS (SELECT 1 FROM avisos nav WHERE nav.nc_id = ${al}.id AND nav.user_id = ${id})`];
  if (ladoComercial(user)) {
    const ve = await duenosVistos(db, user);
    if (ve) c.push(`${al}.created_by IN (${enteros(ve)})`, `${al}.vendedor_id IN (${enteros(ve)})`);
    c.push(`EXISTS (SELECT 1 FROM records nr WHERE nr.id = ${al}.record_id AND ${visibleSql('nr', user)})`);
  }
  if (tienePerfil(user, 'logistica')) c.push(`${al}.area = 'Logística'`);
  return `(${c.join(' OR ')})`;
}

// ¿Le toca el tratamiento? Quien gestiona, el responsable y el área a la que le toca.
export function tocaTratamiento(user: User, nc: Pick<Nc, 'responsable_id' | 'area' | 'vendedor_id'>) {
  if (gestiona(user)) return true;
  if (nc.responsable_id != null && Number(nc.responsable_id) === user.id) return true;
  if (nc.area === 'Administración' && tienePerfil(user, 'backoffice')) return true;
  if (nc.area === 'Logística' && tienePerfil(user, 'logistica')) return true;
  if (nc.area === 'Ventas' && nc.vendedor_id != null && Number(nc.vendedor_id) === user.id) return true;
  return false;
}

// ---------- Lectura ----------

export interface Nc {
  id: number; numero: number; codigo: string; record_id: number | null; pedido: string | null; company_id: number | null; empresa: string | null;
  pdv_task: string | null; npdv: string | null; cliente: string | null; unidad: string | null; vendedor_id: number | null; vendedor: string | null;
  fecha_reclamo: string; canal: string; canal_otro: string | null; destino: string; causa: string | null; severidad: string | null; evento: number;
  fecha_preferida: string | null; descripcion: string; accion: string | null; area: string | null; responsable_id: number | null; responsable: string | null;
  fecha_solucion: string | null; costo: number | null; estado: string; fecha_cierre: string | null; verificacion: string | null; obs: string | null;
  todos_productos: number; origen: string; studio_id: string | null; created_by: number | null; cargo: string | null; created_at: string;
  updated_by: number | null; updated_at: string; vence: string | null; vencida: boolean; productos?: string | null; adjuntos_n?: number;
  contencion?: string | null; correctiva?: string | null; correctiva_motivo?: string | null; origen_falla?: string | null; porques?: string | null; no_detectado?: string | null;
  verif_criterio?: string | null; verif_fecha?: string | null; resuelta_at?: string | null; costo_reposicion?: number | null; costo_flete?: number | null;
  costo_descuento?: number | null; costo_horas?: number | null; costo_otros?: number | null; recupero?: number | null;
}
export interface Item { id: number; task_id: string | null; codigo: string | null; nombre: string; cantidad: number | null; afectada: number | null; proveedor: string | null; impresor: string | null }
export interface Adjunto { id: number; nombre: string; mime: string; size: number; user_id: number | null; created_at: string }

const COLS = `n.*, r.name AS pedido, co.name AS empresa, uv.name AS vendedor, COALESCE(ur.name, n.responsable_nombre) AS responsable,
  COALESCE(uc.name, n.cargo_nombre) AS cargo`;
const JOINS = `LEFT JOIN records r ON r.id = n.record_id LEFT JOIN records co ON co.id = n.company_id LEFT JOIN users uv ON uv.id = n.vendedor_id
  LEFT JOIN users ur ON ur.id = n.responsable_id LEFT JOIN users uc ON uc.id = n.created_by`;

const hoy = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);   // Buenos Aires
const sumarDias = (dia: string, n: number) => new Date(Date.parse(`${dia}T12:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
// Los plazos (parte 5, ncPlazos.ts): en qué paso está, hasta cuándo tiene (días hábiles) y si se pasó.
function conPlazo<T extends Omit<Nc, 'codigo' | 'vence' | 'vencida'>>(n: T, fer: Set<string>): T & Pick<Nc, 'codigo' | 'vence' | 'vencida'> & ReturnType<typeof plazos> {
  return { ...n, codigo: codigoNc(n.numero), ...plazos(n, fer) };
}

export interface FiltroNc { vencidas?: string; estado?: string; abiertas?: string; severidad?: string; area?: string; record_id?: string; company_id?: string; responsable_id?: string; q?: string; mias?: string; limit?: string; offset?: string }

export async function listarNc(db: D1Database, ctx: Ctx, f: FiltroNc = {}) {
  const user = ctx.user;
  acceso(user);
  const w = ['n.deleted_at IS NULL', await ncVisibleSql(db, user)];
  const b: unknown[] = [];
  if (f.estado) { w.push('n.estado = ?'); b.push(f.estado); }
  if (f.abiertas === '1') w.push(`n.estado != '${CERRADA}'`);
  if (f.severidad) { w.push('n.severidad = ?'); b.push(f.severidad); }
  if (f.area) { w.push('n.area = ?'); b.push(f.area); }
  if (f.record_id) { w.push('n.record_id = ?'); b.push(Number(f.record_id)); }
  if (f.company_id) { w.push('n.company_id = ?'); b.push(Number(f.company_id)); }
  if (f.responsable_id) { w.push('n.responsable_id = ?'); b.push(Number(f.responsable_id)); }
  if (f.mias === '1') w.push(`(n.created_by = ${Number(user.id)} OR n.responsable_id = ${Number(user.id)} OR n.vendedor_id = ${Number(user.id)})`);
  if (f.q?.trim()) {
    const q = f.q.trim();
    const num = q.match(/^(?:nc-?)?0*(\d+)$/i)?.[1];
    const like = likeContiene(q);
    w.push(`(${num ? 'n.numero = ? OR ' : ''}n.npdv LIKE ? OR n.cliente LIKE ? OR co.name LIKE ? OR n.descripcion LIKE ?
      OR EXISTS (SELECT 1 FROM no_conformidad_items qi WHERE qi.nc_id = n.id AND (qi.nombre LIKE ? OR qi.codigo LIKE ?)))`);
    if (num) b.push(Number(num));
    b.push(like, like, like, like, like, like);
  }
  const limit = Math.min(Math.max(Number(f.limit) || 500, 1), 1000), offset = Math.max(Number(f.offset) || 0, 0);
  const where = w.join(' AND ');
  const [{ results }, total] = await Promise.all([
    db.prepare(`SELECT ${COLS},
        (SELECT group_concat(i.nombre, ' · ') FROM no_conformidad_items i WHERE i.nc_id = n.id) AS productos,
        (SELECT COUNT(*) FROM no_conformidad_adjuntos a WHERE a.nc_id = n.id AND a.deleted_at IS NULL) AS adjuntos_n
      FROM no_conformidades n ${JOINS} WHERE ${where} ORDER BY n.numero DESC LIMIT ${limit} OFFSET ${offset}`).bind(...b).all<Omit<Nc, 'codigo' | 'vence' | 'vencida'>>(),
    db.prepare(`SELECT COUNT(*) AS n FROM no_conformidades n LEFT JOIN records co ON co.id = n.company_id WHERE ${where}`).bind(...b).first<{ n: number }>(),
  ]);
  const fer = await feriados(db);
  let items = results.map((n) => conPlazo(n, fer));
  // Vencidas: las que pasaron el plazo del paso en que están (se calcula, no está en la tabla).
  if (f.vencidas === '1') items = items.filter((n) => n.vencida);
  return { items, total: f.vencidas === '1' ? items.length : total?.n ?? 0, puede: permisos(user) };
}

export function permisos(user: User) {
  return { cargar: user.role !== 'viewer', gestionar: gestiona(user) && user.role !== 'viewer', ve_todas: veTodas(user) };
}

export function opcionesNc() {
  return { estados: ESTADOS, severidades: SEVERIDADES, sla: SLA, causas: CAUSAS, canales: CANALES, destinos: DESTINOS, areas: AREAS, verificaciones: VERIFICACIONES,
    origenes: ORIGENES, dias_verificar: DIAS_VERIFICAR, aceptos: ACEPTO };
}

async function leerNc(db: D1Database, id: number) {
  const n = await db.prepare(`SELECT ${COLS} FROM no_conformidades n ${JOINS} WHERE n.id = ? AND n.deleted_at IS NULL`).bind(id).first<Omit<Nc, 'codigo' | 'vence' | 'vencida'>>();
  if (!n) throw new HttpError(404, 'No existe esa no conformidad.');
  return conPlazo(n, await feriados(db));
}

export async function ncVisible(db: D1Database, user: User, id: number) {
  acceso(user);
  const n = await leerNc(db, id);
  const ok = await db.prepare(`SELECT 1 FROM no_conformidades n WHERE n.id = ? AND ${await ncVisibleSql(db, user)}`).bind(id).first();
  // Se le dice que es por permisos, sin ningún dato de la no conformidad: «No existe» hacía pensar en una falla (23/12/2026).
  if (!ok) throw new HttpError(403, NO_LA_VES);
  return n;
}

async function completa(db: D1Database, user: User, id: number) {
  return !!(await db.prepare(`SELECT 1 FROM no_conformidades n WHERE n.id = ? AND ${await ncPropiaSql(db, user)}`).bind(id).first());
}
// Para cambiarla, sumarle archivos o notas: que la vea y que no sea de las que solo mira.
async function ncEditable(db: D1Database, user: User, id: number) {
  const n = await ncVisible(db, user, id);
  if (!(await completa(db, user, id))) throw new HttpError(403, `${n.codigo} la lleva Producción: la podés ver, pero no cambiar.`);
  return n;
}

export async function verNc(db: D1Database, ctx: Ctx, id: number) {
  const n = await ncVisible(db, ctx.user, id);
  const [items, adjuntos, historial] = await Promise.all([
    db.prepare('SELECT id, task_id, codigo, nombre, cantidad, afectada, proveedor, impresor FROM no_conformidad_items WHERE nc_id = ? ORDER BY id').bind(id).all<Item>(),
    db.prepare('SELECT id, nombre, mime, size, user_id, created_at FROM no_conformidad_adjuntos WHERE nc_id = ? AND deleted_at IS NULL ORDER BY id').bind(id).all<Adjunto>(),
    db.prepare('SELECT campo, de, a, nombre, origen, created_at FROM no_conformidad_historial WHERE nc_id = ? ORDER BY id').bind(id).all(),
  ]);
  const notas = await db.prepare(`SELECT m.id, m.user_id, u.name AS autor, m.body, m.menciones, m.source, m.editado_at, m.created_at FROM mensajes m
    LEFT JOIN users u ON u.id = m.user_id WHERE m.nc_id = ? AND m.borrado_at IS NULL ORDER BY m.id`).bind(id)
    .all<{ id: number; user_id: number | null; autor: string | null; body: string; menciones: string; source: string; editado_at: string | null; created_at: string }>();
  const user = ctx.user;
  return {
    // El proveedor del reclamo (parte 6): si no lo pusieron y los productos afectados tienen uno solo, ese.
    proveedor_sugerido: (n as unknown as { proveedor?: string | null }).proveedor ?? (() => { const ps = [...new Set(items.results.map((i) => i.proveedor).filter(Boolean))]; return ps.length === 1 ? ps[0] : null; })(),
    ...n, porques: porquesDe(n.porques), items: items.results, adjuntos: adjuntos.results, historial: historial.results,
    notas: notas.results.map((m) => ({ ...m, menciones: JSON.parse(m.menciones || '[]') as number[] })),
    puede: {
      editar: user.role !== 'viewer' && await completa(db, user, id), tratar: user.role !== 'viewer' && tocaTratamiento(user, n), borrar: user.role !== 'viewer' && gestiona(user),
      cliente: user.role !== 'viewer' && (tocaTratamiento(user, n) || n.vendedor_id === user.id || n.created_by === user.id),
      tomar: user.role !== 'viewer' && n.estado !== CERRADA && n.responsable_id !== user.id && (!n.responsable_id || gestiona(user)) && await puedeTomar(db, user, n),
    },
  };
}

// «La tomo» (ncAvisos.ts): quien gestiona, el área a la que le toca o quien recibió el aviso.
async function puedeTomar(db: D1Database, user: User, n: Pick<Nc, 'id' | 'responsable_id' | 'area' | 'vendedor_id' | 'destino'>) {
  if (tocaTratamiento(user, n) || tocaTratamiento(user, { ...n, area: n.area ?? n.destino })) return true;
  if (!n.area && n.destino === 'Producción' && tienePerfil(user, 'produccion')) return true;
  return !!(await db.prepare('SELECT 1 FROM avisos WHERE nc_id = ? AND user_id = ?').bind(n.id, user.id).first());
}

export async function tomarNcRuta(env: Env, ctx: Ctx, id: number) {
  const n = await ncVisible(env.DB, ctx.user, id);
  await tomarNc(env, ctx, n, await puedeTomar(env.DB, ctx.user, n), gestiona(ctx.user));
  return verNc(env.DB, ctx, id);
}

// ---------- Del pedido: los artículos para elegir los afectados ----------

export async function articulosDePedido(db: D1Database, ctx: Ctx, recordId: number) {
  acceso(ctx.user);
  const rec = await pedidoVisible(db, ctx.user, recordId);
  // Los artículos de Producción (sin el PDV, los anulados ni el kit que se desglosó en piezas), con proveedor e impresor.
  const { results } = await db.prepare(`SELECT a.task_id, a.nombre, a.codigo, a.cantidad, a.estado, a.talle, op.nombre AS proveedor, oi.nombre AS impresor
      FROM produccion a LEFT JOIN produccion_opciones op ON op.campo = 'proveedor' AND op.option_id = a.proveedor
        LEFT JOIN produccion_opciones oi ON oi.campo = 'impresor' AND oi.option_id = a.impresor
      WHERE a.record_id = ?1 AND a.es_pdv = 0 AND a.estado NOT IN ('anulado', 'anulada', 'cancelado')
        AND NOT EXISTS (SELECT 1 FROM produccion pk WHERE pk.kit_task = a.task_id)
      ORDER BY a.orden, a.nombre`).bind(recordId).all<{ task_id: string; nombre: string; codigo: string | null; cantidad: number | null; estado: string; talle: string | null; proveedor: string | null; impresor: string | null }>();
  if (results.length) {
    const props = JSON.parse(rec.props) as { hs_pipeline_stage?: string; unidad_de_negocio?: string };
    return { pedido: { id: rec.id, nombre: rec.name }, fuente: 'produccion', articulos: results.map((a) => ({ ...a, estado: estadoVisible(a.estado, props.hs_pipeline_stage, props.unidad_de_negocio) })) };
  }
  // Sin Producción (todavía no se armó el PDV): los renglones del pedido de Finnegans.
  const li = await db.prepare(`SELECT id, code AS codigo, COALESCE(name, description) AS nombre, quantity AS cantidad FROM line_items WHERE record_id = ? ORDER BY position`)
    .bind(recordId).all<{ id: number; codigo: string | null; nombre: string | null; cantidad: number | null }>();
  return {
    pedido: { id: rec.id, nombre: rec.name }, fuente: 'pedido',
    articulos: li.results.filter((r) => r.nombre).map((r) => ({ task_id: null, nombre: r.nombre!, codigo: r.codigo, cantidad: r.cantidad, estado: null, talle: null, proveedor: null, impresor: null })),
  };
}

async function pedidoVisible(db: D1Database, user: User, recordId: number) {
  const rec = await db.prepare("SELECT id, name, owner_id, object_type, props FROM records WHERE id = ? AND object_type = 'order' AND archived = 0")
    .bind(recordId).first<{ id: number; name: string; owner_id: number | null; object_type: 'order'; props: string }>();
  if (!rec) throw new HttpError(404, 'No existe ese pedido.');
  if (!(await puedeVer(db, user, rec))) throw new HttpError(403, 'Ese pedido no está entre los que ves.');
  return rec;
}

// ---------- Alta y cambios ----------

const texto = (v: unknown, max = 4000) => (typeof v === 'string' ? v.trim().slice(0, max) : v == null ? '' : String(v).trim().slice(0, max));
const opcional = (v: unknown, max = 4000) => texto(v, max) || null;
function fecha(v: unknown, campo: string): string | null {
  const s = texto(v, 40);
  if (!s) return null;
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (!m || Number.isNaN(Date.parse(`${m[1]}T00:00:00Z`))) throw new HttpError(400, `${campo}: la fecha va como AAAA-MM-DD.`);
  return m[1];
}
function deLista(v: unknown, lista: readonly string[], campo: string, requerido = false): string | null {
  const s = texto(v, 80);
  if (!s) { if (requerido) throw new HttpError(400, `Falta ${campo}.`); return null; }
  const ok = lista.find((x) => x.toLowerCase() === s.toLowerCase());
  if (!ok) throw new HttpError(400, `${campo}: tiene que ser ${lista.join(', ')}.`);
  return ok;
}
const numero = (v: unknown, campo: string): number | null => {
  if (v == null || v === '') return null;
  const n = Number(typeof v === 'string' ? v.replace(/\$|\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.') : v);
  if (!Number.isFinite(n) || n < 0) throw new HttpError(400, `${campo}: tiene que ser un número.`);
  return n;
};

interface ItemIn { task_id?: unknown; codigo?: unknown; nombre?: unknown; cantidad?: unknown; afectada?: unknown }

// Los productos elegidos: los del pedido (por task_id o por nombre, si no tiene Producción). El proveedor y el impresor salen
// de Producción, no del pedido de quien carga.
async function itemsValidos(db: D1Database, ctx: Ctx, recordId: number | null, items: unknown): Promise<Array<Omit<Item, 'id'>>> {
  if (items == null) return [];
  if (!Array.isArray(items)) throw new HttpError(400, 'Los productos van como una lista.');
  if (items.length > 100) throw new HttpError(400, 'Son demasiados productos (hasta 100).');
  const art = recordId ? (await articulosDePedido(db, ctx, recordId)).articulos : [];
  return (items as ItemIn[]).map((it) => {
    const tid = texto(it?.task_id, 80) || null;
    let base = tid ? art.find((a) => a.task_id === tid) : undefined;
    if (tid && !base) throw new HttpError(400, 'Uno de los productos no es de este pedido.');
    const nombre = texto(it?.nombre, 300) || base?.nombre || '';
    if (!nombre) throw new HttpError(400, 'Cada producto lleva su nombre.');
    base ??= art.find((a) => !a.task_id && a.nombre === nombre);
    return {
      task_id: tid, codigo: opcional(it?.codigo, 80) ?? base?.codigo ?? null, nombre, cantidad: numero(it?.cantidad, 'Cantidad') ?? base?.cantidad ?? null,
      afectada: numero(it?.afectada, 'Unidades afectadas'), proveedor: base?.proveedor ?? null, impresor: base?.impresor ?? null,
    };
  });
}

async function usuarioActivo(db: D1Database, v: unknown) {
  if (v == null || v === '') return null;
  const u = await db.prepare('SELECT id, name FROM users WHERE id = ? AND active = 1 AND deleted_at IS NULL').bind(Number(v)).first<{ id: number; name: string }>();
  if (!u) throw new HttpError(400, 'El responsable tiene que ser un usuario activo del Hub.');
  return u.id;
}

const RECLAMO = ['fecha_reclamo', 'canal', 'canal_otro', 'destino', 'causa', 'severidad', 'evento', 'fecha_preferida', 'descripcion', 'todos_productos'] as const;
const TRATAMIENTO = ['accion', 'area', 'responsable_id', 'fecha_solucion', 'costo', 'estado', 'fecha_cierre', 'verificacion', 'obs',
  'contencion', 'correctiva', 'correctiva_motivo', 'origen_falla', 'porques', 'no_detectado', 'verif_criterio', 'verif_fecha', ...COSTOS, 'recupero',
  'proveedor', 'proveedor_reclamo', 'proveedor_respuesta'] as const;
// Lo del cliente (parte 6, P3): lo carga quien le habla. Además de quien tiene el tratamiento, la ejecutiva de la cuenta y quien la cargó.
const CLIENTE = ['cliente_contacto', 'cliente_oferta', 'cliente_acepto', 'satisfaccion', 'satisfaccion_obs'] as const;
export const ACEPTO = ['Sí', 'No', 'Lo está pensando'] as const;
type Campo = (typeof RECLAMO)[number] | (typeof TRATAMIENTO)[number] | (typeof CLIENTE)[number] | 'resuelta_at' | 'record_id' | 'company_id' | 'pdv_task' | 'npdv' | 'cliente' | 'vendedor_id' | 'unidad';

// Valida los campos que vinieron (los que no, no se tocan).
async function campos(db: D1Database, d: Record<string, unknown>) {
  const out: Partial<Record<Campo, string | number | null>> = {};
  const hay = (k: string) => Object.prototype.hasOwnProperty.call(d, k);
  if (hay('fecha_reclamo')) out.fecha_reclamo = fecha(d.fecha_reclamo, 'Fecha del reclamo');
  if (hay('canal')) out.canal = deLista(d.canal, CANALES, 'Canal');
  if (hay('canal_otro')) out.canal_otro = opcional(d.canal_otro, 200);
  if (hay('destino')) out.destino = deLista(d.destino, DESTINOS, 'A quién va (destino)');
  if (hay('causa')) out.causa = deLista(d.causa, CAUSAS, 'Causa');
  if (hay('severidad')) out.severidad = deLista(d.severidad, SEVERIDADES, 'Severidad');
  if (hay('evento')) out.evento = d.evento === true || d.evento === 1 || d.evento === '1' || d.evento === 'true' ? 1 : 0;
  if (hay('fecha_preferida')) out.fecha_preferida = fecha(d.fecha_preferida, 'Fecha preferida');
  if (hay('descripcion')) out.descripcion = texto(d.descripcion, 8000);
  if (hay('todos_productos')) out.todos_productos = d.todos_productos === true || d.todos_productos === 1 || d.todos_productos === '1' ? 1 : 0;
  if (hay('accion')) out.accion = opcional(d.accion, 8000);
  if (hay('area')) out.area = deLista(d.area, AREAS, 'Área responsable');
  if (hay('responsable_id')) out.responsable_id = await usuarioActivo(db, d.responsable_id);
  if (hay('fecha_solucion')) out.fecha_solucion = fecha(d.fecha_solucion, 'Fecha de solución');
  if (hay('costo')) out.costo = numero(d.costo, 'Costo');
  if (hay('estado')) out.estado = deLista(d.estado, ESTADOS, 'Estado', true);
  if (hay('fecha_cierre')) out.fecha_cierre = fecha(d.fecha_cierre, 'Fecha de cierre');
  if (hay('verificacion')) out.verificacion = deLista(d.verificacion, VERIFICACIONES, 'Verificación');
  if (hay('obs')) out.obs = opcional(d.obs, 8000);
  if (hay('contencion')) out.contencion = opcional(d.contencion, 8000);
  if (hay('correctiva')) out.correctiva = opcional(d.correctiva, 8000);
  if (hay('correctiva_motivo')) out.correctiva_motivo = opcional(d.correctiva_motivo, 2000);
  if (hay('origen_falla')) out.origen_falla = deLista(d.origen_falla, ORIGENES, 'Dónde se originó');
  if (hay('porques')) {
    const ps = (Array.isArray(d.porques) ? d.porques : d.porques == null ? [] : [d.porques]).map((x) => texto(x, 1000)).filter(Boolean);
    if (ps.length > 5) throw new HttpError(400, 'Van hasta cinco «¿por qué?».');
    out.porques = ps.length ? JSON.stringify(ps) : null;
  }
  if (hay('no_detectado')) out.no_detectado = opcional(d.no_detectado, 4000);
  if (hay('verif_criterio')) out.verif_criterio = opcional(d.verif_criterio, 2000);
  if (hay('verif_fecha')) out.verif_fecha = fecha(d.verif_fecha, 'Fecha para revisar la eficacia');
  for (const k of COSTOS) if (hay(k)) out[k] = numero(d[k], 'Costo');
  if (hay('recupero')) out.recupero = numero(d.recupero, 'Recuperado del proveedor');
  if (hay('proveedor')) out.proveedor = opcional(d.proveedor, 200);
  if (hay('proveedor_reclamo')) out.proveedor_reclamo = fecha(d.proveedor_reclamo, 'Cuándo se le reclamó al proveedor');
  if (hay('proveedor_respuesta')) out.proveedor_respuesta = opcional(d.proveedor_respuesta, 4000);
  if (hay('cliente_contacto')) out.cliente_contacto = fecha(d.cliente_contacto, 'Cuándo se le habló al cliente');
  if (hay('cliente_oferta')) out.cliente_oferta = opcional(d.cliente_oferta, 4000);
  if (hay('cliente_acepto')) out.cliente_acepto = deLista(d.cliente_acepto, ACEPTO, '¿Lo aceptó?');
  if (hay('satisfaccion')) {
    const v = d.satisfaccion == null || d.satisfaccion === '' ? null : Number(d.satisfaccion);
    if (v != null && !(Number.isInteger(v) && v >= 1 && v <= 5)) throw new HttpError(400, 'Qué tan conforme quedó el cliente va del 1 al 5.');
    out.satisfaccion = v;
  }
  if (hay('satisfaccion_obs')) out.satisfaccion_obs = opcional(d.satisfaccion_obs, 2000);
  return out;
}

export function porquesDe(v: unknown): string[] {
  if (Array.isArray(v)) return v as string[];
  try { const a = JSON.parse(String(v ?? '[]')); return Array.isArray(a) ? a : []; } catch { return []; }
}

type Valores = Partial<Record<Campo, string | number | null>>;
// El costo desglosado (P12): si cargan alguna parte, el total es la suma menos lo recuperado del proveedor.
function totalCosto(m: Valores, c: Valores) {
  if (![...COSTOS, 'recupero'].some((k) => k in c)) return;
  const partes = COSTOS.map((k) => m[k]).filter((x): x is number => typeof x === 'number');
  if (!partes.length && m.recupero == null) return;
  c.costo = Math.round((partes.reduce((a, b) => a + b, 0) - (Number(m.recupero) || 0)) * 100) / 100;
}

// Lo que tiene que estar para dar por resuelta una no conformidad (P7, P8, P10): resuelta para el cliente («En
// verificación») o cerrada. Solo al pasar a ese estado: lo que ya estaba cerrado (o vino de Studio) no se toca.
function alResolver(m: Valores, estado: string, previo: string | null) {
  const resuelve = (e: string | null) => e === VERIFICACION || e === CERRADA;
  if (!resuelve(estado) || estado === previo) return;
  const falta: string[] = [];
  const t = (k: Campo) => String(m[k] ?? '').trim();
  if (!t('accion')) falta.push('qué hicimos con este pedido');
  if (!t('origen_falla')) falta.push('dónde se originó');
  if (!t('correctiva') && !t('correctiva_motivo')) falta.push('qué cambiamos para que no vuelva a pasar (o por qué no hace falta)');
  // ISO 10002 7.9: si el cliente no aceptó la solución, el reclamo sigue abierto (parte 6).
  if (m.cliente_acepto === 'No') throw new HttpError(400, 'El cliente no aceptó lo que le ofrecimos: la no conformidad sigue abierta hasta ofrecerle otra cosa que acepte.');
  if (GRAVES.includes(String(m.severidad ?? ''))) {
    if (porquesDe(m.porques).length < 3) falta.push(`al menos tres «¿por qué?» (es ${m.severidad})`);
    if (!t('no_detectado')) falta.push(`por qué no lo vimos antes de entregar (es ${m.severidad})`);
  }
  if (estado === VERIFICACION && t('correctiva') && !t('verif_criterio')) falta.push('cómo vamos a saber que funcionó (criterio de verificación)');
  if (estado === CERRADA) {
    if (m.verificacion === 'No eficaz') throw new HttpError(400, 'Si no fue eficaz no se cierra: cargá otra acción correctiva y dejala «Reabierta» o «En proceso».');
    if (t('correctiva') && m.verificacion !== 'Eficaz') falta.push('la verificación: «Eficaz» si no se repitió');
  }
  if (falta.length) throw new HttpError(400, `Para pasarla a «${estado}» falta: ${falta.join('; ')}.`);
}

// Al pasar a «En verificación» o «Cerrada»: la fecha en que quedó resuelta para el cliente, la fecha para revisar la eficacia
// y, si no hay acción correctiva (no hacía falta), la verificación «No aplica».
function completarAlResolver(m: Valores, c: Valores, previa: { estado?: string | null; resuelta_at?: string | null } | null) {
  const estado = String(m.estado ?? '');
  if (estado !== VERIFICACION && estado !== CERRADA) return;
  if (!previa?.resuelta_at) c.resuelta_at = now();
  if (estado === VERIFICACION && String(m.correctiva ?? '').trim() && !m.verif_fecha) c.verif_fecha = sumarDias(hoy(), DIAS_VERIFICAR);
  if (!String(m.correctiva ?? '').trim() && !m.verificacion) c.verificacion = 'No aplica';
}

export async function crearNc(env: Env, ctx: Ctx, d: Record<string, unknown>) {
  const db = env.DB, user = ctx.user;
  acceso(user);
  canWrite(ctx);
  const recordId = d.record_id == null || d.record_id === '' ? null : Number(d.record_id);
  if (!recordId) throw new HttpError(400, 'Elegí el pedido (PDV) del reclamo.');
  const rec = await pedidoVisible(db, user, recordId);
  const c = await campos(db, d);
  if (!c.descripcion) throw new HttpError(400, 'Contá qué pasó (descripción).');
  if (!c.destino) throw new HttpError(400, 'Elegí a quién va: Administración o Producción.');
  for (const k of TRATAMIENTO) if (k in c && !gestiona(user)) throw new HttpError(403, 'El tratamiento (acción, área, responsable, estado) lo completa quien gestiona las no conformidades.');
  const items = await itemsValidos(db, ctx, recordId, d.items);
  const { emp, pdv, npdv, cliente, props } = await delPedido(db, rec);
  const t = now();
  const estado = (c.estado as string | undefined) ?? PENDIENTE;
  totalCosto(c, c);
  alResolver({ ...c, estado }, estado, null);
  completarAlResolver({ ...c, estado }, c, null);
  const origen = ctx.source === 'mcp' ? 'mcp' : 'hub';
  const fila = await db.prepare(`INSERT INTO no_conformidades (numero, record_id, company_id, pdv_task, npdv, cliente, unidad, vendedor_id, fecha_reclamo, canal, canal_otro,
      destino, causa, severidad, evento, fecha_preferida, descripcion, accion, area, responsable_id, fecha_solucion, costo, estado, fecha_cierre, verificacion, obs,
      todos_productos, origen, created_by, created_at, updated_by, updated_at)
    VALUES ((SELECT COALESCE(MAX(numero), 0) + 1 FROM no_conformidades), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    RETURNING id, numero`).bind(
    recordId, emp?.id ?? null, pdv?.task_id ?? null, npdv, cliente, opcional(props.unidad_de_negocio, 80), rec.owner_id ?? null,
    c.fecha_reclamo ?? hoy(), c.canal ?? 'Cliente', c.canal_otro ?? null, c.destino, c.causa ?? null, c.severidad ?? null, c.evento ?? 0, c.fecha_preferida ?? null,
    c.descripcion, c.accion ?? null, c.area ?? null, c.responsable_id ?? null, c.fecha_solucion ?? null, c.costo ?? null, estado,
    estado === CERRADA ? (c.fecha_cierre ?? hoy()) : (c.fecha_cierre ?? null), c.verificacion ?? null, c.obs ?? null,
    items.length && c.todos_productos ? 1 : 0, origen, user.id, t, user.id, t,
  ).first<{ id: number; numero: number }>();
  const id = fila!.id;
  const extra = NUEVOS.filter((k) => k in c);
  await db.batch([
    ...(extra.length ? [db.prepare(`UPDATE no_conformidades SET ${extra.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).bind(...extra.map((k) => c[k] ?? null), id)] : []),
    ...items.map((i) => db.prepare('INSERT INTO no_conformidad_items (nc_id, task_id, codigo, nombre, cantidad, afectada, proveedor, impresor) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, i.task_id, i.codigo, i.nombre, i.cantidad, i.afectada, i.proveedor, i.impresor)),
    historial(db, ctx, id, 'estado', null, estado),
  ]);
  await avisarNc(db, ctx, await leerNc(db, id));
  return verNc(db, ctx, id);
}

// Del pedido: PDV, cliente, unidad y empresa.
async function delPedido(db: D1Database, rec: { id: number; props: string }) {
  const props = JSON.parse(rec.props || '{}') as Record<string, unknown>;
  const pdv = await db.prepare('SELECT task_id, npdv, cliente FROM produccion WHERE record_id = ? AND es_pdv = 1 ORDER BY leido_at DESC LIMIT 1').bind(rec.id)
    .first<{ task_id: string; npdv: string | null; cliente: string | null }>();
  const emp = await db.prepare(`SELECT r.id, r.name FROM associations a JOIN records r ON r.id = a.to_id AND r.archived = 0
      WHERE a.from_id = ? AND a.to_type = 'company' ORDER BY a.is_primary DESC, a.created_at LIMIT 1`).bind(rec.id).first<{ id: number; name: string }>();
  const npdv = pdv?.npdv ?? (props.pdv_finnegans != null ? String(props.pdv_finnegans) : null);
  const cliente = emp?.name ?? pdv?.cliente ?? (texto(props.cliente_clickup, 200) || null);
  return { emp, pdv, npdv, cliente, props };
}

// Las columnas de la parte 4, que el alta guarda aparte.
const NUEVOS = ['contencion', 'correctiva', 'correctiva_motivo', 'origen_falla', 'porques', 'no_detectado', 'verif_criterio', 'verif_fecha', 'resuelta_at',
  ...COSTOS, 'recupero', 'proveedor', 'proveedor_reclamo', 'proveedor_respuesta', ...CLIENTE] as const;

function historial(db: D1Database, ctx: Ctx, ncId: number, campo: string, de: unknown, a: unknown) {
  const s = (v: unknown) => (v == null || v === '' ? null : String(v).slice(0, 500));
  return db.prepare('INSERT INTO no_conformidad_historial (nc_id, campo, de, a, user_id, nombre, origen) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(ncId, campo, s(de), s(a), ctx.user.id, ctx.actor?.name ?? ctx.user.name, ctx.source);
}

export async function editarNc(env: Env, ctx: Ctx, id: number, d: Record<string, unknown>) {
  const db = env.DB, user = ctx.user;
  canWrite(ctx);
  const previa = await ncEditable(db, user, id);
  // Concurrencia (como en Studio): el cambio va sobre lo que tenía en pantalla; si otra persona la cambió mientras tanto, avisa.
  const base = texto(d.base, 40);
  if (base && base !== previa.updated_at && previa.updated_by !== user.id) {
    throw new HttpError(409, `${(await db.prepare('SELECT name FROM users WHERE id = ?').bind(previa.updated_by).first<{ name: string }>())?.name ?? 'Otra persona'} cambió ${previa.codigo} mientras la tenías abierta. Volvé a abrirla.`, { conflicto: true });
  }
  const c = await campos(db, d);
  if ('descripcion' in c && !c.descripcion) throw new HttpError(400, 'La descripción no puede quedar vacía.');
  // Cambiar la fecha comprometida de solución pide el motivo, que queda en el historial (parte 5, P4).
  const motivoFecha = 'fecha_solucion' in c && previa.fecha_solucion && c.fecha_solucion !== previa.fecha_solucion ? texto(d.motivo_fecha, 500) : null;
  if (motivoFecha === '') throw new HttpError(400, `Contá por qué cambia la fecha comprometida de solución de ${previa.codigo} (motivo_fecha).`);
  if ('destino' in c && !c.destino) throw new HttpError(400, 'Falta a quién va: Administración o Producción.');
  const trata = TRATAMIENTO.filter((k) => k in c && c[k] !== (previa as unknown as Record<string, unknown>)[k]);
  const delCliente = CLIENTE.filter((k) => k in c && c[k] !== (previa as unknown as Record<string, unknown>)[k]);
  if (delCliente.length && !tocaTratamiento(user, previa) && previa.vendedor_id !== user.id && previa.created_by !== user.id) {
    throw new HttpError(403, `Lo que se habló con el cliente en ${previa.codigo} lo cargan la ejecutiva de la cuenta, quien la cargó y quien tiene el tratamiento.`);
  }
  if (trata.length && !tocaTratamiento(user, previa)) {
    throw new HttpError(403, `El tratamiento de ${previa.codigo} lo cambian quien gestiona las no conformidades (administradores y Producción), su responsable y el área a la que le toca.`);
  }
  // Resolverla (parte 4): lo que tiene que estar, y lo que se completa solo.
  const m = { ...(previa as unknown as Valores), ...c };
  totalCosto(m, c);
  if (c.estado && c.estado !== previa.estado) {
    alResolver(m, String(c.estado), previa.estado);
    completarAlResolver(m, c, previa);
  }
  // Volver a abrir una cerrada: «Reabierta». Cerrar: con la fecha de hoy si no la pusieron.
  if (c.estado === CERRADA && previa.estado !== CERRADA && !('fecha_cierre' in c && c.fecha_cierre)) c.fecha_cierre = previa.fecha_cierre ?? hoy();
  // Una que vino de Studio sin pedido: quien la gestiona le pone el pedido (y con él, la empresa, el PDV y la ejecutiva).
  if (d.record_id != null && d.record_id !== '' && Number(d.record_id) !== previa.record_id) {
    if (previa.record_id) throw new HttpError(400, `${previa.codigo} ya está en un pedido: no se cambia.`);
    if (!gestiona(user)) throw new HttpError(403, 'El pedido de una no conformidad que no tiene lo pone quien las gestiona (administradores y Producción).');
    const rec = await pedidoVisible(db, user, Number(d.record_id));
    const p = await delPedido(db, rec);
    Object.assign(c, { record_id: rec.id, company_id: p.emp?.id ?? null, pdv_task: p.pdv?.task_id ?? null, npdv: p.npdv, cliente: p.cliente,
      vendedor_id: rec.owner_id ?? null, unidad: opcional(p.props.unidad_de_negocio, 80) });
  }
  const cambios = (Object.keys(c) as Campo[]).filter((k) => c[k] !== (previa as unknown as Record<string, unknown>)[k]);
  const items = 'items' in d ? await itemsValidos(db, ctx, previa.record_id, d.items) : null;
  if (!cambios.length && !items) return verNc(db, ctx, id);
  const t = now();
  const stmts: D1PreparedStatement[] = [];
  if (cambios.length) {
    stmts.push(db.prepare(`UPDATE no_conformidades SET ${cambios.map((k) => `${k} = ?`).join(', ')}, updated_by = ?, updated_at = ? WHERE id = ?`)
      .bind(...cambios.map((k) => c[k] ?? null), user.id, t, id));
    for (const k of cambios) stmts.push(historial(db, ctx, id, k, (previa as unknown as Record<string, unknown>)[k], c[k]));
    if (motivoFecha) stmts.push(historial(db, ctx, id, 'motivo del cambio de fecha', null, motivoFecha));
  }
  if (items) {
    stmts.push(db.prepare('DELETE FROM no_conformidad_items WHERE nc_id = ?').bind(id));
    for (const i of items) stmts.push(db.prepare('INSERT INTO no_conformidad_items (nc_id, task_id, codigo, nombre, cantidad, afectada, proveedor, impresor) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, i.task_id, i.codigo, i.nombre, i.cantidad, i.afectada, i.proveedor, i.impresor));
    stmts.push(historial(db, ctx, id, 'productos', null, items.map((i) => i.nombre).join(' · ')));
    if (!cambios.length) stmts.push(db.prepare('UPDATE no_conformidades SET updated_by = ?, updated_at = ? WHERE id = ?').bind(user.id, t, id));
  }
  await db.batch(stmts);
  const nueva = await leerNc(db, id);
  await avisarNc(db, ctx, nueva);
  // Resuelta para el cliente (o cerrada): la tarea «Resolver NC-…» queda hecha.
  const resuelta = (e: string) => e === CERRADA || e === VERIFICACION;
  if (resuelta(nueva.estado) && !resuelta(previa.estado)) await cerrarTareaNc(db, (nueva as unknown as { tarea_id: number | null }).tarea_id);
  // Si con el cambio dejó de verla (por ejemplo, le pasó la responsabilidad a otra persona), quedó guardado igual.
  return verNc(db, ctx, id).catch((e) => {
    if (e instanceof HttpError && e.status === 403) return { ...nueva, ya_no_la_ves: true };
    throw e;
  });
}

export async function borrarNc(env: Env, ctx: Ctx, id: number) {
  canWrite(ctx);
  const n = await ncVisible(env.DB, ctx.user, id);
  if (!gestiona(ctx.user)) throw new HttpError(403, 'Borrar una no conformidad es de quien las gestiona (administradores y Producción).');
  await env.DB.batch([
    env.DB.prepare('UPDATE no_conformidades SET deleted_at = ?, updated_by = ?, updated_at = ? WHERE id = ?').bind(now(), ctx.user.id, now(), id),
    historial(env.DB, ctx, id, 'borrada', null, n.codigo),
  ]);
  return { ok: true };
}

// ---------- Adjuntos (R2) ----------

function bucket(env: Env) {
  if (!env.DOCUMENTOS) throw new HttpError(503, 'Falta el almacenamiento de archivos (R2, binding DOCUMENTOS).');
  return env.DOCUMENTOS;
}
const azar = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function adjuntarNc(env: Env, ctx: Ctx, id: number, archivos: File[]) {
  canWrite(ctx);
  await ncEditable(env.DB, ctx.user, id);
  if (!archivos.length) throw new HttpError(400, 'Elegí al menos un archivo.');
  const ya = (await env.DB.prepare('SELECT COUNT(*) AS n FROM no_conformidad_adjuntos WHERE nc_id = ? AND deleted_at IS NULL').bind(id).first<{ n: number }>())?.n ?? 0;
  if (ya + archivos.length > MAX_ADJUNTOS) throw new HttpError(400, `Una no conformidad lleva hasta ${MAX_ADJUNTOS} archivos${ya ? ` (ya tiene ${ya})` : ''}.`);
  for (const a of archivos) {
    if (!a.size) throw new HttpError(400, `${a.name || 'El archivo'} está vacío.`);
    if (a.size > MAX_ADJUNTO) throw new HttpError(413, `${a.name || 'El archivo'} pesa más de 25 MB. Comprimilo o compartí el link de Drive en la descripción.`);
    if (!TIPOS[a.type]) throw new HttpError(415, `${a.name || 'Ese archivo'}: se aceptan fotos, videos, audios, PDF, Word, Excel y PowerPoint.`);
  }
  const r2 = bucket(env);
  const nuevos: Adjunto[] = [];
  for (const a of archivos) {
    const key = `nc/${id}/${azar()}.${TIPOS[a.type]}`;
    await r2.put(key, a.stream(), { httpMetadata: { contentType: a.type } });
    const nombre = (a.name || `archivo.${TIPOS[a.type]}`).replace(/[\r\n]/g, ' ').slice(0, 200);
    const row = await env.DB.prepare(`INSERT INTO no_conformidad_adjuntos (nc_id, r2_key, nombre, mime, size, user_id) VALUES (?, ?, ?, ?, ?, ?)
      RETURNING id, nombre, mime, size, user_id, created_at`).bind(id, key, nombre, a.type, a.size, ctx.user.id).first<Adjunto>();
    nuevos.push(row!);
  }
  await historial(env.DB, ctx, id, 'adjuntos', null, nuevos.map((a) => a.nombre).join(' · ')).run();
  return { adjuntos: nuevos };
}

async function adjunto(env: Env, ctx: Ctx, adjId: number) {
  const a = await env.DB.prepare('SELECT * FROM no_conformidad_adjuntos WHERE id = ? AND deleted_at IS NULL').bind(adjId)
    .first<Adjunto & { nc_id: number; r2_key: string }>();
  if (!a) throw new HttpError(404, 'No existe ese archivo.');
  await ncVisible(env.DB, ctx.user, a.nc_id);
  return a;
}

export async function verAdjuntoNc(env: Env, ctx: Ctx, adjId: number) {
  const a = await adjunto(env, ctx, adjId);
  const obj = await bucket(env).get(a.r2_key);
  if (!obj) throw new HttpError(404, 'El archivo ya no está.');
  const inline = /^(image|video|audio)\/|^application\/pdf$/.test(a.mime);
  return new Response(obj.body, { headers: {
    'content-type': a.mime, 'cache-control': 'private, max-age=3600',
    'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(a.nombre)}`,
  } });
}

export async function quitarAdjuntoNc(env: Env, ctx: Ctx, adjId: number) {
  canWrite(ctx);
  const a = await adjunto(env, ctx, adjId);
  // Lo saca quien lo subió o quien gestiona.
  if (a.user_id !== ctx.user.id && !gestiona(ctx.user)) throw new HttpError(403, 'Ese archivo lo puede sacar quien lo subió o quien gestiona las no conformidades.');
  await env.DB.batch([
    env.DB.prepare('UPDATE no_conformidad_adjuntos SET deleted_at = ? WHERE id = ?').bind(now(), adjId),
    historial(env.DB, ctx, a.nc_id, 'adjunto quitado', a.nombre, null),
  ]);
  await bucket(env).delete(a.r2_key).catch(() => undefined);
  return { ok: true };
}

// Para la ficha del pedido y Producción: cuántas abiertas tiene cada pedido (de las que ve quien mira).
export async function ncAbiertasDePedidos(db: D1Database, user: User, ids: number[]) {
  if (!ids.length || sinNc(user)) return new Map<number, number>();
  const { results } = await db.prepare(`SELECT n.record_id, COUNT(*) AS c FROM no_conformidades n WHERE n.deleted_at IS NULL AND n.estado != '${CERRADA}'
      AND n.record_id IN (SELECT value FROM json_each(?)) AND ${await ncVisibleSql(db, user)} GROUP BY n.record_id`).bind(JSON.stringify(ids)).all<{ record_id: number; c: number }>();
  return new Map(results.map((r) => [r.record_id, r.c]));
}

// ---------- Bitácora (parte 4, P1) ----------

// Una nota fechada, con autor, en la no conformidad. Es un mensaje de la conversación del pedido marcado con la NC: se ve
// en los dos lugares, y nombrar a alguien (@[Nombre](id)) le manda el aviso de siempre. La escribe quien la ve (Logística no, en las que solo mira).
export async function notaNc(env: Env, ctx: Ctx, id: number, d: { texto?: unknown; body?: unknown }) {
  canWrite(ctx);
  const n = await ncEditable(env.DB, ctx.user, id);
  if (!n.record_id) throw new HttpError(400, `${n.codigo} no tiene pedido: quien gestiona las no conformidades se lo pone y después se le pueden sumar notas.`);
  const m = await escribir(env.DB, ctx, n.record_id, { body: d.texto ?? d.body, nc_id: id });
  await env.DB.prepare('UPDATE no_conformidades SET updated_by = ?, updated_at = ? WHERE id = ?').bind(ctx.user.id, now(), id).run();
  return m;
}
