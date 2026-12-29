import type { Ctx, User } from './env';
import { HttpError, now } from './env';
import { tienePerfil } from './alcance';
import { clavePedido } from './totales';
import { updateRecord } from './records';
import { BENEFICIO, dniDe, esBeneficio, reconocer, type Compra, type Persona, type Reconocido } from '../../web/src/beneficiosRegla';

// Beneficios al personal (Ro, 29/12/2026; docs/BENEFICIOS.md). El pedido lleva el tipo «Beneficios al personal» (tipo_de_pedido): con
// eso no tiene comercial (records.ts) y queda fuera de ventas (sinBeneficiosSql). Acá, quién es de la casa, cómo se reconoce un
// pedido al entrar y cómo se pone o se saca. Los datos de las personas no salen de estas rutas.

export const puedeBeneficios = (u: User) => u.role !== 'viewer' && (u.role === 'admin' || tienePerfil(u, 'backoffice'));
export function assertBeneficios(ctx: Ctx) {
  if (!puedeBeneficios(ctx.user)) throw new HttpError(403, 'Beneficios al personal lo manejan los administradores y Back office.');
}

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const personas = async (db: D1Database) => (await db.prepare('SELECT id, nombre, doc, desde, hasta FROM personal WHERE borrada_at IS NULL ORDER BY nombre').all<Persona>()).results;

// ---------- Al entrar ----------

export async function reconocerPedido(db: D1Database, c: Compra): Promise<Reconocido | null> {
  return reconocer(await personas(db), c);
}
// Queda anotado por qué. Lo que ya decidió una persona no se toca.
export async function anotarReconocido(db: D1Database, recordId: number, r: Reconocido) {
  await db.prepare(`INSERT INTO beneficio_pedido (record_id, estado, origen, motivo, persona_id, at) VALUES (?, ?, 'auto', ?, ?, ?)
    ON CONFLICT(record_id) DO NOTHING`).bind(recordId, r.seguro ? 'si' : 'dudoso', r.motivo, r.persona.id, now()).run();
}
// Un pedido que ya estaba y recién ahora trae con qué documento se factura.
export async function reconocerExistente(db: D1Database, ctx: Ctx, recordId: number, c: Compra) {
  const quien = await reconocerPedido(db, c);
  if (!quien) return;
  const rec = await db.prepare(`SELECT r.owner_id, json_extract(r.props, '$.tipo_de_pedido') AS tipo, json_extract(r.props, '$.unidad_de_negocio') AS unidad,
    EXISTS (SELECT 1 FROM beneficio_pedido b WHERE b.record_id = r.id) AS ya FROM records r WHERE r.id = ?`).bind(recordId).first<{ owner_id: number | null; tipo: string | null; unidad: string | null; ya: number }>();
  if (!rec || rec.ya || esBeneficio(rec.tipo)) return;
  const r = await reconocerPedido(db, { ...c, unidad: rec.unidad, comercial: rec.owner_id != null });
  if (!r) return;
  if (r.seguro) await poner(db, ctx, recordId, { origen: 'auto', motivo: r.motivo, persona_id: r.persona.id });
  else await anotarReconocido(db, recordId, r);
}

// ---------- Poner y sacar ----------

interface Fila { id: number; owner_id: number | null; tipo: string | null; updated_at: string }
const pedido = async (db: D1Database, id: number) => {
  const r = await db.prepare("SELECT id, owner_id, json_extract(props, '$.tipo_de_pedido') AS tipo, updated_at FROM records WHERE id = ? AND object_type = 'order' AND archived = 0").bind(id).first<Fila>();
  if (!r) throw new HttpError(404, 'Ese pedido no está en el Hub.');
  return r;
};

async function poner(db: D1Database, ctx: Ctx, id: number, o: { origen: 'auto' | 'mano'; motivo?: string | null; persona_id?: number | null; con_logo?: boolean }) {
  const r = await pedido(db, id), ya = esBeneficio(r.tipo);
  const quien = o.origen === 'mano' ? ctx.user.id : null;
  // Cómo estaba antes se guarda una sola vez: si ya era de beneficios, no se pisa.
  await db.prepare(`INSERT INTO beneficio_pedido (record_id, estado, origen, motivo, persona_id, con_logo, owner_antes, tipo_antes, user_id, at) VALUES (?1, 'si', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
    ON CONFLICT(record_id) DO UPDATE SET estado = 'si', origen = excluded.origen, motivo = COALESCE(excluded.motivo, motivo), persona_id = COALESCE(excluded.persona_id, persona_id),
      con_logo = CASE WHEN ?10 THEN excluded.con_logo ELSE con_logo END, owner_antes = CASE WHEN ?11 THEN owner_antes ELSE excluded.owner_antes END,
      tipo_antes = CASE WHEN ?11 THEN tipo_antes ELSE excluded.tipo_antes END, user_id = excluded.user_id, at = excluded.at`)
    .bind(id, o.origen, o.motivo ?? null, o.persona_id ?? null, o.con_logo ? 1 : 0, ya ? null : r.owner_id, ya ? null : r.tipo, quien, now(), o.con_logo == null ? 0 : 1, ya ? 1 : 0).run();
  if (ya) return;
  await updateRecord(db, ctx, 'order', id, { tipo_de_pedido: BENEFICIO, owner_id: null }, { system: true, strict: false });
  // Clasificarlo no es trabajarlo: no sube al principio de las listas.
  await db.prepare('UPDATE records SET updated_at = ? WHERE id = ?').bind(r.updated_at, id).run();
}

async function sacar(db: D1Database, ctx: Ctx, id: number, motivo?: string | null) {
  const r = await pedido(db, id);
  const b = await db.prepare('SELECT owner_antes, tipo_antes FROM beneficio_pedido WHERE record_id = ?').bind(id).first<{ owner_antes: number | null; tipo_antes: string | null }>();
  await db.prepare(`INSERT INTO beneficio_pedido (record_id, estado, origen, motivo, user_id, at) VALUES (?, 'no', 'mano', ?, ?, ?)
    ON CONFLICT(record_id) DO UPDATE SET estado = 'no', origen = 'mano', motivo = COALESCE(excluded.motivo, motivo), user_id = excluded.user_id, at = excluded.at`).bind(id, motivo ?? null, ctx.user.id, now()).run();
  if (!esBeneficio(r.tipo)) return;
  // Vuelve como estaba, con su comercial si sigue en el Hub.
  const dueno = b?.owner_antes ? await db.prepare('SELECT id FROM users WHERE id = ? AND active = 1 AND deleted_at IS NULL').bind(b.owner_antes).first<{ id: number }>() : null;
  await updateRecord(db, ctx, 'order', id, { tipo_de_pedido: b?.tipo_antes ?? 'PEDIDO NORMAL', ...(dueno ? { owner_id: dueno.id } : {}) }, { system: true, strict: false });
  await db.prepare('UPDATE records SET updated_at = ? WHERE id = ?').bind(r.updated_at, id).run();
}

const texto = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max) || null;

export async function cambiarBeneficio(db: D1Database, ctx: Ctx, id: number, b: Record<string, unknown>) {
  assertBeneficios(ctx);
  if (typeof b.beneficio !== 'boolean') throw new HttpError(400, 'Falta `beneficio`: true para ponerlo en Beneficios al personal, false para sacarlo.');
  if (b.beneficio) await poner(db, ctx, id, { origen: 'mano', motivo: texto(b.motivo, 300), con_logo: typeof b.con_logo === 'boolean' ? b.con_logo : undefined });
  else await sacar(db, ctx, id, texto(b.motivo, 300));
  return beneficioDe(db, ctx.user, id);
}

// Varios de una vez, por su id o su pedido de Finnegans («PEDVTASTP - 31277»). Lo que no se puede, se dice y no frena al resto.
const MAX_LOTE = 40;
export async function cambiarBeneficios(db: D1Database, ctx: Ctx, b: Record<string, unknown>) {
  assertBeneficios(ctx);
  const lista = Array.isArray(b.pedidos) ? b.pedidos : [];
  if (!lista.length) throw new HttpError(400, 'Falta `pedidos`: sus ids o sus números de Finnegans.');
  if (lista.length > MAX_LOTE) throw new HttpError(400, `De a ${MAX_LOTE} pedidos como máximo.`);
  const claves = lista.map((x) => (typeof x === 'string' ? clavePedido(x) : null)).filter((x): x is string => !!x);
  const porClave = new Map(claves.length ? (await db.prepare(`SELECT id, json_extract(props, '$.pedido_finnegans') AS pedido FROM records
    WHERE object_type = 'order' AND archived = 0 AND json_extract(props, '$.pedido_finnegans') IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(claves)).all<{ id: number; pedido: string }>()).results.map((r) => [r.pedido, r.id]) : []);
  const hechos: number[] = [], no: Array<{ pedido: unknown; motivo: string }> = [];
  for (const x of lista) {
    const id = typeof x === 'string' && clavePedido(x) ? porClave.get(clavePedido(x)!) : Number(x);
    try {
      if (!id) throw new HttpError(404, 'Ese pedido no está en el Hub.');
      await cambiarBeneficio(db, ctx, id, b);
      hechos.push(id);
    } catch (e) { if (!(e instanceof HttpError)) throw e; no.push({ pedido: x, motivo: e.message }); }
  }
  return { hechos: hechos.length, ids: hechos, no };
}

// ---------- Ver ----------

export async function beneficioDe(db: D1Database, user: User, id: number) {
  const r = await db.prepare(`SELECT json_extract(r.props, '$.tipo_de_pedido') AS tipo, b.estado, b.origen, b.motivo, b.con_logo, b.at, u.name AS quien, o.name AS comercial_antes
    FROM records r LEFT JOIN beneficio_pedido b ON b.record_id = r.id LEFT JOIN users u ON u.id = b.user_id LEFT JOIN users o ON o.id = b.owner_antes
    WHERE r.id = ? AND r.object_type = 'order'`).bind(id).first<{ tipo: string | null; estado: string | null; origen: string | null; motivo: string | null; con_logo: number | null; at: string | null; quien: string | null; comercial_antes: string | null }>();
  if (!r) throw new HttpError(404, 'Ese pedido no está en el Hub.');
  const puede = puedeBeneficios(user), es = esBeneficio(r.tipo);
  return { beneficio: es, puede, ...(puede ? { a_confirmar: !es && r.estado === 'dudoso', automatico: r.origen === 'auto', motivo: r.motivo, con_logo: !!r.con_logo, quien: r.quien, at: r.at, comercial_antes: r.comercial_antes } : {}) };
}

export async function verBeneficios(db: D1Database, ctx: Ctx) {
  assertBeneficios(ctx);
  const [lista, dudosos, total] = await Promise.all([
    personas(db),
    db.prepare(`SELECT r.id, r.name, json_extract(r.props, '$.fecha_pedido') AS fecha, r.amount AS monto, b.motivo, p.nombre AS persona, u.name AS comercial
      FROM beneficio_pedido b JOIN records r ON r.id = b.record_id AND r.archived = 0 LEFT JOIN personal p ON p.id = b.persona_id LEFT JOIN users u ON u.id = r.owner_id
      WHERE b.estado = 'dudoso' ORDER BY fecha DESC LIMIT 200`).all<{ id: number; name: string; fecha: string | null; monto: number | null; motivo: string | null; persona: string | null; comercial: string | null }>(),
    db.prepare("SELECT COUNT(*) AS n FROM beneficio_pedido b JOIN records r ON r.id = b.record_id AND r.archived = 0 WHERE b.estado = 'si'").first<{ n: number }>(),
  ]);
  return { personas: lista, a_confirmar: dudosos.results, pedidos: total?.n ?? 0 };
}

// ---------- Las personas ----------

export async function guardarPersonas(db: D1Database, ctx: Ctx, b: Record<string, unknown>) {
  assertBeneficios(ctx);
  const lista = (Array.isArray(b.personas) ? b.personas : [b]) as Array<Record<string, unknown> | null>;
  if (!lista.length || lista.length > 500) throw new HttpError(400, 'Mandá entre 1 y 500 personas.');
  const hay = await personas(db), stmts: D1PreparedStatement[] = [], vistos = new Set<string>();
  for (const x of lista) {
    const nombre = texto(x?.nombre, 120), escrito = String(x?.doc ?? '').trim(), doc = dniDe(escrito);
    if (!nombre) throw new HttpError(400, 'Falta el nombre.');
    if (escrito && !doc) throw new HttpError(400, `El documento de ${nombre} no es un DNI ni un CUIL.`);
    const dia = (v: unknown, que: string) => { const s = String(v ?? '').trim(); if (s && !FECHA.test(s)) throw new HttpError(400, `${que} de ${nombre}: va como AAAA-MM-DD.`); return s || null; };
    const desde = dia(x?.desde, 'El ingreso'), hasta = dia(x?.hasta, 'La salida');
    if (desde && hasta && hasta < desde) throw new HttpError(400, `${nombre}: la salida es anterior al ingreso.`);
    if (doc && vistos.has(doc)) throw new HttpError(400, `El documento de ${nombre} está repetido.`);
    if (doc) vistos.add(doc);
    const suya = x?.id != null ? hay.find((p) => p.id === Number(x.id)) : hay.find((p) => (doc ? p.doc === doc : !p.doc && p.nombre === nombre));
    if (x?.id != null && !suya) throw new HttpError(404, 'Esa persona ya no está.');
    if (doc && hay.some((p) => p.doc === doc && p.id !== suya?.id)) throw new HttpError(409, `Ya hay otra persona con el documento de ${nombre}.`);
    stmts.push(suya ? db.prepare('UPDATE personal SET nombre = ?, doc = ?, desde = ?, hasta = ? WHERE id = ?').bind(nombre, doc, desde, hasta, suya.id)
      : db.prepare('INSERT INTO personal (nombre, doc, desde, hasta, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(nombre, doc, desde, hasta, ctx.user.id, now()));
  }
  await db.batch(stmts);
  return { guardadas: stmts.length };
}
export async function quitarPersona(db: D1Database, ctx: Ctx, id: number) {
  assertBeneficios(ctx);
  const r = await db.prepare('UPDATE personal SET borrada_at = ? WHERE id = ? AND borrada_at IS NULL').bind(now(), id).run();
  if (!r.meta.changes) throw new HttpError(404, 'Esa persona ya no está.');
  return { ok: true };
}
