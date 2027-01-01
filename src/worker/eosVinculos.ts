import type { Ctx, Env, ObjectType, User } from './env';
import { HttpError, now } from './env';
import { esOperaciones, idsVisibles } from './alcance';
import { APP_URL } from './avisos';
import { nombreEtapaPedido } from './etapasPedido';
import { Meta } from './meta';
import { linkSano, MAX_VINCULOS, nombreDeLink, registroDeLink, type CosaEos } from '../eosLinks';

// Lo que se vincula en EOS (docs/EOS.md, «Vínculos»): contactos, empresas, negocios y pedidos, documentos de la sección Documentos,
// links y archivos, en asuntos, to-dos, uno a uno, titulares y rocas. Acá se leen, se controlan y se guardan; las rutas están en
// eosVinculosApi.ts.
//
// Permisos: para ver o cambiar un vínculo hay que participar del equipo (`entrar`, en las rutas). Y lo vinculado respeta el perfil
// de cada uno: de un registro que no puede ver aparece solo el nombre, igual que en Tareas. En la ficha no queda ningún rastro para
// quien no participa.

export const TABLA_DE: Record<CosaEos, string> = { asunto: 'eos_asuntos', todo: 'eos_todos', uno: 'eos_uno', titular: 'eos_titulares', roca: 'eos_rocas' };
const CAMINO: Record<ObjectType, string> = { contact: 'contacts', company: 'companies', deal: 'deals', order: 'orders' };
const IMAGENES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

export interface Vinculo {
  id: number; tipo: 'registro' | 'documento' | 'link' | 'archivo'; nombre: string;
  url: string | null;        // null: no está en su perfil
  objeto?: ObjectType; registro?: number; documento?: number;
  detalle?: string | null;   // cómo está hoy: etapa y monto, PDV, teléfono
  mime?: string; size?: number; imagen?: boolean;
}
interface Fila {
  id: number; equipo_id: number; cosa: CosaEos; cosa_id: number; tipo: Vinculo['tipo']; record_id: number | null; document_id: number | null; url: string | null; nombre: string | null; mime: string | null; size: number | null; r2_key: string | null;
  object_type: ObjectType | null; rec_nombre: string | null; archivado: number | null; etapa: string | null; monto: number | null; pdv: string | null; etapa_pedido: string | null; unidad: string | null; telefono: string | null; empresa: string | null; dominio: string | null;
  doc_nombre: string | null; doc_archivado: string | null;
}

// CROSS JOIN: arranca por la lista, con el índice de eos_vinculos.
const LEER = `SELECT v.*, r.object_type, r.name AS rec_nombre, r.archived AS archivado, s.label AS etapa, COALESCE(r.amount, json_extract(r.props, '$.hs_total_price')) AS monto,
    json_extract(r.props, '$.pdv_finnegans') AS pdv, json_extract(r.props, '$.hs_pipeline_stage') AS etapa_pedido, json_extract(r.props, '$.unidad_de_negocio') AS unidad,
    COALESCE(NULLIF(json_extract(r.props, '$.mobilephone'), ''), NULLIF(json_extract(r.props, '$.phone'), ''), r.phone) AS telefono, json_extract(r.props, '$.company') AS empresa, json_extract(r.props, '$.domain') AS dominio,
    d.nombre AS doc_nombre, d.archived_at AS doc_archivado
  FROM json_each(?1) j CROSS JOIN eos_vinculos v ON v.cosa = json_extract(j.value, '$[0]') AND v.cosa_id = json_extract(j.value, '$[1]')
    LEFT JOIN records r ON r.id = v.record_id LEFT JOIN stages s ON s.id = r.stage_id LEFT JOIN documents d ON d.id = v.document_id
  ORDER BY v.id`;
type Ref = readonly [CosaEos, number];
const leer = async (db: D1Database, cosas: Ref[]) => (cosas.length ? (await db.prepare(LEER).bind(JSON.stringify(cosas)).all<Fila>()).results : []);

export const plata = (n: unknown) => `$ ${Math.round(Number(n)).toLocaleString('es-AR')}`;
const juntar = (...x: Array<string | null | undefined | false>) => x.filter(Boolean).join(' · ') || null;
// Cómo se llama hoy la etapa de un pedido, con el nombre que usa su unidad.
export async function etapasDePedido(db: D1Database) {
  const o = (await new Meta(db).property('order', 'hs_pipeline_stage'))?.options ?? [];
  return (valor: string | null, unidad: string | null) => (valor ? nombreEtapaPedido(valor, o.find((x) => x.value === valor)?.label ?? '', [unidad]) : '');
}
type Etapas = Awaited<ReturnType<typeof etapasDePedido>>;

function mostrar(f: Fila, ve: boolean, docs: boolean, etapa: Etapas | null): Vinculo | null {
  if (f.tipo === 'registro') {
    if (!f.object_type) return null;   // ya no existe
    const base = { id: f.id, tipo: f.tipo, objeto: f.object_type, registro: f.record_id!, nombre: f.rec_nombre || 'Sin nombre' };
    if (!ve || f.archivado) return { ...base, url: null };
    const monto = f.monto != null && Number(f.monto) ? plata(f.monto) : null;
    return { ...base, url: `/${CAMINO[f.object_type]}/${f.record_id}`, detalle: f.object_type === 'deal' ? juntar(f.etapa, monto)
      : f.object_type === 'order' ? juntar(f.pdv && !base.nombre.includes(String(f.pdv)) && `PDV ${f.pdv}`, etapa?.(f.etapa_pedido, f.unidad), monto)
      : f.object_type === 'contact' ? juntar(f.empresa, f.telefono) : juntar(f.dominio, f.telefono) };
  }
  if (f.tipo === 'documento') return f.doc_nombre ? { id: f.id, tipo: f.tipo, documento: f.document_id!, nombre: f.doc_nombre, url: docs && !f.doc_archivado ? `/documentos?doc=${f.document_id}` : null } : null;
  if (f.tipo === 'link') return { id: f.id, tipo: f.tipo, nombre: f.nombre || nombreDeLink(f.url!), url: f.url };
  return { id: f.id, tipo: f.tipo, nombre: f.nombre || 'Archivo', url: `/api/eos/vinculos/${f.id}/archivo`, mime: f.mime!, size: f.size!, imagen: IMAGENES.includes(f.mime!) };
}

export const clave = (cosa: CosaEos, id: number) => `${cosa}:${id}`;
// Lo vinculado a cada cosa, como lo ve esa persona. Las cosas tienen que ser de equipos en los que participa: lo controla quien llama.
export async function vinculosDe(db: D1Database, user: User, cosas: Ref[]): Promise<Map<string, Vinculo[]>> {
  const filas = await leer(db, cosas), out = new Map<string, Vinculo[]>();
  if (!filas.length) return out;
  const [ven, etapa] = await Promise.all([
    idsVisibles(db, user, [...new Set(filas.flatMap((f) => (f.record_id && f.object_type ? [f.record_id] : [])))]),
    filas.some((f) => f.object_type === 'order') ? etapasDePedido(db) : null,
  ]);
  for (const f of filas) {
    const v = mostrar(f, !!f.record_id && ven.has(f.record_id), !esOperaciones(user), etapa), k = clave(f.cosa, f.cosa_id);
    if (v) out.set(k, [...(out.get(k) ?? []), v]);
  }
  return out;
}

// Nombre y link, en texto: para la tarea del Hub, la invitación de Google Calendar y el mail. Cada link pide los permisos al abrirse.
export async function enTexto(env: Env, cosa: CosaEos, id: number) {
  return (await leer(env.DB, [[cosa, id]])).flatMap((f) => {
    const v = mostrar(f, true, true, null);
    return v ? [`${v.nombre}${v.url ? `: ${v.url.startsWith('/') ? APP_URL(env) + v.url : v.url}` : ''}`] : [];
  });
}
// Lo que dice la tarea de un to-do o un hito que pasó a los recordatorios. De la roca no dice nada: las de la empresa las ve solo
// Dirección, y las tareas de cada uno las ve quien ve sus tareas. Lo vinculado va escrito, y no como vínculo de la tarea: si no, el
// to-do aparecería en la ficha del pedido o del negocio, a la vista de quien no participa de EOS.
export async function textoDeTarea(env: Env, t: { cosa: 'todo' | 'hito'; id: number; equipo_id: number; equipo: string }) {
  const todo = t.cosa === 'todo';
  return [`${todo ? 'To-do' : 'Hito'} de EOS, ${t.equipo}: ${APP_URL(env)}/eos?e=${t.equipo_id}&t=${todo ? 'todos' : 'rocas'}`, ...(todo ? await enTexto(env, 'todo', t.id) : [])].join('\n');
}

// ---------- Guardar ----------

export interface Nuevo { tipo: Vinculo['tipo']; record_id?: number; document_id?: number; url?: string; nombre?: string; mime?: string; size?: number; r2_key?: string }
export const nombreCorto = (v: unknown, si_no: string) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 160) : '') || si_no;

// Lo que llega para vincular: {registro: id}, {documento: id} o {url, nombre?}. Solo lo que esa persona puede ver.
export async function leerNuevos(env: Env, ctx: Ctx, v: unknown, origen: string): Promise<Nuevo[]> {
  if (v == null) return [];
  if (!Array.isArray(v)) throw new HttpError(400, 'Vínculos: una lista de {registro: id}, {documento: id} o {url, nombre}.');
  if (v.length > MAX_VINCULOS) throw new HttpError(400, `Se vinculan hasta ${MAX_VINCULOS} cosas.`);
  const nuevos: Nuevo[] = v.map((x: Record<string, unknown>) => {
    if (x?.registro != null) return { tipo: 'registro', record_id: Number(x.registro) };
    if (x?.documento != null) return { tipo: 'documento', document_id: Number(x.documento) };
    const url = linkSano(x?.url), ficha = typeof x?.url === 'string' ? registroDeLink(x.url, [APP_URL(env), origen]) : null;
    if (ficha) return { tipo: 'registro', record_id: ficha };
    if (!url) throw new HttpError(400, 'Link: uno que empiece con https://, sin usuario ni clave adentro.');
    return { tipo: 'link', url, nombre: nombreCorto(x.nombre, nombreDeLink(url)) };
  });
  const db = env.DB, regs = [...new Set(nuevos.flatMap((n) => (n.tipo === 'registro' ? [n.record_id!] : [])))], docs = [...new Set(nuevos.flatMap((n) => (n.tipo === 'documento' ? [n.document_id!] : [])))];
  if (regs.length) {
    const hay = (await db.prepare('SELECT id FROM records WHERE archived = 0 AND id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(regs)).all<{ id: number }>()).results.map((r) => r.id), ven = await idsVisibles(db, ctx.user, hay);
    if (regs.some((id) => !ven.has(id))) throw new HttpError(400, 'Ese contacto, empresa, negocio o pedido no existe o no está en tu perfil.');
  }
  if (docs.length) {
    const hay = esOperaciones(ctx.user) ? [] : (await db.prepare('SELECT id FROM documents WHERE archived_at IS NULL AND id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(docs)).all()).results;
    if (hay.length !== docs.length) throw new HttpError(400, 'Ese documento no existe o no está en tu perfil.');
  }
  return nuevos;
}

const COLS = 'equipo_id, cosa, cosa_id, tipo, record_id, document_id, url, nombre, mime, size, r2_key, user_id, created_at';
// Sin `id`, van a la fila que se acaba de crear en el mismo lote (`guardar`, eosCambios.ts). Lo repetido no se vincula dos veces.
const destino = (cosa: CosaEos, id: number | null) => (id == null ? `(SELECT MAX(id) FROM ${TABLA_DE[cosa]})` : String(Number(id)));
export const poner = (db: D1Database, ctx: Ctx, equipoId: number, cosa: CosaEos, id: number | null, nuevos: Nuevo[]) => nuevos.map((n) =>
  db.prepare(`INSERT OR IGNORE INTO eos_vinculos (${COLS}) VALUES (?, ?, ${destino(cosa, id)}, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(equipoId, cosa, n.tipo, n.record_id ?? null, n.document_id ?? null, n.url ?? null, n.nombre ?? null, n.mime ?? null, n.size ?? null, n.r2_key ?? null, ctx.user.id, now()));
// El vínculo viaja: de un titular, un uno a uno o una roca al asunto, y del asunto al to-do.
export const copiar = (db: D1Database, ctx: Ctx, de: Ref, a: CosaEos, id: number | null = null) =>
  db.prepare(`INSERT OR IGNORE INTO eos_vinculos (${COLS}) SELECT equipo_id, ?, ${destino(a, id)}, tipo, record_id, document_id, url, nombre, mime, size, r2_key, ?, ? FROM eos_vinculos WHERE cosa = ? AND cosa_id = ? ORDER BY id`)
    .bind(a, ctx.user.id, now(), de[0], de[1]);
