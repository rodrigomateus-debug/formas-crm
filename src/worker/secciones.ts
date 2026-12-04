import type { Ctx } from './env';
import { HttpError, now } from './env';
import { asegurarEditar, asegurarVer, validar, type Seccion } from './plantillas';

// Email marketing, parte 4.5 (docs/EMAIL-MARKETING.md): secciones guardadas del equipo.
//
// Se arma una sección una vez (un encabezado con la promo del mes, una vidriera, un cierre con datos de contacto) y se reusa
// desde la paleta del editor. Hay dos formas:
// - copia: se pega tal cual y después cada plantilla la cambia por su lado;
// - sincronizada: la plantilla guarda qué versión copió (`guardada: {id, version}` en la sección). Cuando alguien cambia la
//   del equipo, sube la versión y el editor de cada plantilla que la usa avisa: se ve la nueva y se decide actualizar.
//   Nada cambia solo: las campañas ya copiadas o mandadas no se tocan nunca.
//
// Quién: la ven Admin y Marketing (Solo mira incluido); la guardan, cambian y borran Admin y Marketing.

interface Fila { id: number; nombre: string; seccion: string; version: number; sincronizada: number; user_id: number | null; updated_by: number | null;
  created_at: string; updated_at: string; quien?: string | null }
const aSalida = (r: Fila, usos: number) => {
  let seccion: Seccion | null = null;
  try { seccion = JSON.parse(r.seccion); } catch { /* rota */ }
  return { id: r.id, nombre: r.nombre, seccion, version: r.version, sincronizada: !!r.sincronizada, quien: r.quien ?? null, updated_at: r.updated_at, usos };
};

// Cuántas plantillas usan cada sección sincronizada (la referencia va en el JSON de los bloques).
async function usos(db: D1Database, ids: number[]) {
  const out = new Map<number, number>();
  if (!ids.length) return out;
  const { results } = await db.prepare("SELECT bloques FROM mk_plantillas WHERE archivado_at IS NULL AND bloques LIKE '%\"guardada\"%'").all<{ bloques: string }>();
  for (const r of results) {
    for (const m of r.bloques.matchAll(/"guardada":\{"id":(\d+)/g)) out.set(Number(m[1]), (out.get(Number(m[1])) ?? 0) + 1);
  }
  return out;
}

// La sección que se guarda: limpia (sin la referencia) y válida por sí sola.
function limpiar(x: unknown): Seccion {
  const s = x as Seccion;
  if (!s || s.tipo !== 'seccion' || !Array.isArray(s.columnas)) throw new HttpError(400, 'Falta la sección.');
  const { guardada: _g, ...resto } = s;
  const v = validar({ asunto: 'x', preheader: 'x', bloques: [resto] });
  const errores = v.errores.filter((e) => !/solo imágenes|no tiene contenido/.test(e)).map((e) => e.replace(/^Sección 1: /, ''));
  if (errores.length) throw new HttpError(400, `La sección tiene errores: ${errores.join(' ')}`);
  if (JSON.stringify(resto).length > 60_000) throw new HttpError(400, 'La sección es demasiado grande.');
  return resto as Seccion;
}

export async function listarSecciones(db: D1Database, ctx: Ctx) {
  asegurarVer(ctx.user);
  const { results } = await db.prepare(`SELECT s.*, u.name AS quien FROM mk_secciones s LEFT JOIN users u ON u.id = COALESCE(s.updated_by, s.user_id)
    WHERE s.archivado_at IS NULL ORDER BY s.nombre COLLATE NOCASE`).all<Fila>();
  const u = await usos(db, results.map((r) => r.id));
  return { secciones: results.map((r) => aSalida(r, u.get(r.id) ?? 0)), puede: ctx.user.role !== 'viewer' };
}

async function una(db: D1Database, id: number) {
  const r = await db.prepare(`SELECT s.*, u.name AS quien FROM mk_secciones s LEFT JOIN users u ON u.id = COALESCE(s.updated_by, s.user_id)
    WHERE s.id = ? AND s.archivado_at IS NULL`).bind(id).first<Fila>();
  if (!r) throw new HttpError(404, 'Esa sección ya no está.');
  return r;
}

export async function crearSeccion(db: D1Database, ctx: Ctx, body: { nombre?: string; seccion?: unknown; sincronizada?: boolean }) {
  asegurarEditar(ctx.user);
  const nombre = String(body.nombre ?? '').trim().slice(0, 120);
  if (!nombre) throw new HttpError(400, 'Ponele un nombre a la sección.');
  const s = limpiar(body.seccion);
  const r = await db.prepare('INSERT INTO mk_secciones (nombre, seccion, sincronizada, user_id, updated_by) VALUES (?, ?, ?, ?, ?) RETURNING id')
    .bind(nombre, JSON.stringify(s), body.sincronizada ? 1 : 0, ctx.user.id, ctx.user.id).first<{ id: number }>();
  return aSalida(await una(db, r!.id), 0);
}

export async function cambiarSeccion(db: D1Database, ctx: Ctx, id: number, body: { nombre?: string; seccion?: unknown; sincronizada?: boolean }) {
  asegurarEditar(ctx.user);
  const antes = await una(db, id);
  const nombre = body.nombre === undefined ? antes.nombre : String(body.nombre).trim().slice(0, 120);
  if (!nombre) throw new HttpError(400, 'Ponele un nombre a la sección.');
  const s = body.seccion === undefined ? antes.seccion : JSON.stringify(limpiar(body.seccion));
  // La versión sube solo si cambió el contenido: es lo que avisa a las plantillas sincronizadas.
  const version = s !== antes.seccion ? antes.version + 1 : antes.version;
  const sinc = body.sincronizada === undefined ? antes.sincronizada : body.sincronizada ? 1 : 0;
  await db.prepare('UPDATE mk_secciones SET nombre = ?, seccion = ?, version = ?, sincronizada = ?, updated_by = ?, updated_at = ? WHERE id = ?')
    .bind(nombre, s, version, sinc, ctx.user.id, now(), id).run();
  const u = await usos(db, [id]);
  return aSalida(await una(db, id), u.get(id) ?? 0);
}

export async function borrarSeccion(db: D1Database, ctx: Ctx, id: number) {
  asegurarEditar(ctx.user);
  await una(db, id);
  // Las plantillas que la usaban se quedan con su copia; solo deja de avisar cambios.
  await db.prepare('UPDATE mk_secciones SET archivado_at = ?, updated_by = ? WHERE id = ?').bind(now(), ctx.user.id, id).run();
  return { ok: true };
}
