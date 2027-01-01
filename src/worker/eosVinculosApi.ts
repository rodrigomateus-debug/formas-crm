import { Hono } from 'hono';
import type { Ctx, Env, ObjectType } from './env';
import { HttpError, now } from './env';
import { esOperaciones, puedeVer } from './alcance';
import { ARCHIVO_MAX, MIMES_IMAGEN, seVe, tipoArchivo } from './conversacion';
import { archivoDeJson } from './encargoAdjuntos';
import { guardar } from './eosCambios';
import { detras } from './eosDetras';
import { cuerpo, entrar, filaDe, misEquipos, type Cuerpo } from './eosEquipos';
import { clave, leerNuevos, nombreCorto, plata, poner, TABLA_DE, textoDeTarea, vinculosDe, type Nuevo, type Vinculo } from './eosVinculos';
import { searchRecords } from './records';
import { COSAS, MAX_VINCULOS, type CosaEos } from '../eosLinks';

// EOS, las rutas de los vínculos (docs/EOS.md, «Vínculos»; lo que hacen está en eosVinculos.ts): buscar para vincular, sumar o
// sacar en algo que ya está anotado, los archivos, qué de EOS habla de una ficha y qué hay detrás de un número del tablero.

type App = { Bindings: Env; Variables: { ctx: Ctx } };
export const eosVinculosApi = new Hono<App>();
const QUE: Record<CosaEos, string> = { asunto: 'ese asunto', todo: 'ese to-do', uno: 'ese uno a uno', titular: 'ese titular', roca: 'esa roca' };

// La cosa a la que se le cambian los vínculos: de un equipo en el que participa. Los de una roca los cambia quien cambia la roca.
async function laCosa(env: Env, ctx: Ctx, cosa: unknown, id: unknown) {
  if (!COSAS.includes(cosa as CosaEos)) throw new HttpError(400, `Cosa: ${COSAS.join(', ')}.`);
  const k = cosa as CosaEos, { fila, e } = await filaDe<{ id: number; equipo_id: number; duenio_id?: number | null; archivado_at?: string | null }>(env, ctx, TABLA_DE[k], String(id), QUE[k]);
  if (fila.archivado_at) throw new HttpError(404, `No existe ${QUE[k]}.`);
  if (k === 'roca' && !e.manda && fila.duenio_id !== ctx.user.id) throw new HttpError(403, 'La cambia su responsable o quien lidera el equipo.');
  return { cosa: k, id: fila.id, e };
}
const suyos = async (env: Env, ctx: Ctx, cosa: CosaEos, id: number) => (await vinculosDe(env.DB, ctx.user, [[cosa, id]])).get(clave(cosa, id)) ?? [];
// Si el to-do ya está en los recordatorios de su responsable, la tarea dice lo que hay ahora.
async function alDia(env: Env, cosa: CosaEos, id: number) {
  if (cosa !== 'todo') return;
  const t = await env.DB.prepare('SELECT t.tarea_id, t.equipo_id, e.nombre AS equipo FROM eos_todos t JOIN eos_equipos e ON e.id = t.equipo_id WHERE t.id = ? AND t.tarea_id IS NOT NULL').bind(id).first<{ tarea_id: number; equipo_id: number; equipo: string }>();
  if (t) await env.DB.prepare('UPDATE activities SET body = ?, updated_at = ? WHERE id = ?').bind(await textoDeTarea(env, { cosa, id, ...t }), now(), t.tarea_id).run();
}
async function sumar(env: Env, ctx: Ctx, x: Awaited<ReturnType<typeof laCosa>>, nuevos: Nuevo[]) {
  const n = (await env.DB.prepare('SELECT COUNT(*) AS n FROM eos_vinculos WHERE cosa = ? AND cosa_id = ?').bind(x.cosa, x.id).first<number>('n')) ?? 0;
  if (n + nuevos.length > MAX_VINCULOS) throw new HttpError(400, `Se vinculan hasta ${MAX_VINCULOS} cosas: sacá alguna para sumar otra.`);
  await guardar(env.DB, ctx, x.e.equipo.id, poner(env.DB, ctx, x.e.equipo.id, x.cosa, x.id, nuevos), { que: 'vincular', cosa: x.cosa, cosa_id: x.id });
  await alDia(env, x.cosa, x.id);
  return { ok: true, vinculos: await suyos(env, ctx, x.cosa, x.id) };
}

// ---------- Buscar mientras se escribe ----------
// Lo mismo que el buscador de arriba, sin las fichas que son de otra persona, y los documentos.
const TIPOS: ObjectType[] = ['order', 'deal', 'company', 'contact'];
eosVinculosApi.get('/eos/buscar', async (c) => {
  const ctx = c.get('ctx'), q = (c.req.query('q') ?? '').trim(), db = c.env.DB;
  if (!(await misEquipos(c.env, ctx)).length) throw new HttpError(404, 'No participás de ningún equipo de EOS.');
  if (q.length < 2) return c.json({ encontrados: [] });
  const [por, docs] = await Promise.all([
    Promise.all(TIPOS.map((t) => searchRecords(db, ctx, t, { q, limit: 5, noCount: true }).then((r) => r.results.filter((x) => !(x as { ajeno?: true }).ajeno)).catch((x) => { if (x instanceof HttpError) return []; throw x; }))),
    esOperaciones(ctx.user) ? [] : db.prepare("SELECT id, nombre FROM documents WHERE archived_at IS NULL AND instr(lower(nombre), lower(?)) > 0 ORDER BY COALESCE(updated_at, created_at) DESC LIMIT 4").bind(q).all<{ id: number; nombre: string }>().then((r) => r.results),
  ]);
  const dato = (p: Record<string, unknown>, ...k: string[]) => k.map((x) => p[x]).find((v) => v != null && v !== '');
  return c.json({ encontrados: [
    ...por.flatMap((l, i) => l.map((r) => {
      const t = TIPOS[i], p = r.props, pdv = dato(p, 'pdv_finnegans');
      return { tipo: 'registro', registro: r.id, objeto: t, nombre: r.name, detalle: String((t === 'order' ? pdv && !r.name.includes(String(pdv)) && `PDV ${pdv}` : t === 'contact' ? dato(p, 'company', 'email') : t === 'company' ? dato(p, 'domain') : plata(p.amount)) || '') || null };
    })),
    ...docs.map((d) => ({ tipo: 'documento', documento: d.id, nombre: d.nombre, detalle: null })),
  ] });
});

// ---------- En algo que ya está anotado ----------
eosVinculosApi.post('/eos/vinculos', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), x = await laCosa(c.env, ctx, d.cosa, d.id), nuevos = await leerNuevos(c.env, ctx, d.vinculos, new URL(c.req.url).origin);
  if (!nuevos.length) throw new HttpError(400, 'Decí qué vincular.');
  return c.json(await sumar(c.env, ctx, x, nuevos));
});

interface FilaV { id: number; equipo_id: number; cosa: CosaEos; cosa_id: number; tipo: Vinculo['tipo']; url: string | null; nombre: string | null; mime: string; size: number; r2_key: string | null }
const elVinculo = async (env: Env, id: string) => {
  const v = await env.DB.prepare('SELECT * FROM eos_vinculos WHERE id = ?').bind(Number(id)).first<FilaV>();
  if (!v) throw new HttpError(404, 'Ese vínculo ya no está.');
  return v;
};
// Cambiarle el nombre a un link o a un archivo. Lo demás se llama como se llame en su ficha.
eosVinculosApi.patch('/eos/vinculos/:id', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), v = await elVinculo(c.env, c.req.param('id')), x = await laCosa(c.env, ctx, v.cosa, v.cosa_id);
  if (v.tipo !== 'link' && v.tipo !== 'archivo') throw new HttpError(400, 'Ese nombre se cambia en su ficha.');
  const nombre = nombreCorto(d.nombre, '');
  if (!nombre) throw new HttpError(400, 'Falta el nombre.');
  await guardar(c.env.DB, ctx, v.equipo_id, [c.env.DB.prepare('UPDATE eos_vinculos SET nombre = ? WHERE id = ?').bind(nombre, v.id)], { que: 'cambiar vínculo', cosa: v.cosa, cosa_id: v.cosa_id, detalle: nombre });
  await alDia(c.env, x.cosa, x.id);
  return c.json({ ok: true, vinculos: await suyos(c.env, ctx, x.cosa, x.id) });
});
eosVinculosApi.delete('/eos/vinculos/:id', async (c) => {
  const ctx = c.get('ctx'), db = c.env.DB, v = await elVinculo(c.env, c.req.param('id')), x = await laCosa(c.env, ctx, v.cosa, v.cosa_id);
  await guardar(db, ctx, v.equipo_id, [db.prepare('DELETE FROM eos_vinculos WHERE id = ?').bind(v.id)], { que: 'desvincular', cosa: v.cosa, cosa_id: v.cosa_id, detalle: v.nombre });
  // El archivo se borra cuando ya no está en ningún otro lado: el asunto que salió de un titular usa el mismo.
  if (v.r2_key && c.env.DOCUMENTOS && !(await db.prepare('SELECT 1 FROM eos_vinculos WHERE r2_key = ?').bind(v.r2_key).first())) await c.env.DOCUMENTOS.delete(v.r2_key).catch(() => undefined);
  await alDia(c.env, x.cosa, x.id);
  return c.json({ ok: true, vinculos: await suyos(c.env, ctx, x.cosa, x.id) });
});

// ---------- Archivos y fotos ----------
// Desde la pantalla, un formulario; desde Claude, el archivo en base64 o un link público. Los ve solo quien participa del equipo.
eosVinculosApi.post('/eos/vinculos/archivo', async (c) => {
  const ctx = c.get('ctx'), form = (c.req.header('content-type') ?? '').includes('multipart/form-data') ? await c.req.formData() : null, d: Cuerpo = form ? { cosa: form.get('cosa'), id: form.get('id') } : await cuerpo(c);
  const x = await laCosa(c.env, ctx, d.cosa, d.id);
  if (!c.env.DOCUMENTOS) throw new HttpError(503, 'Falta el almacenamiento de archivos (R2, binding DOCUMENTOS).');
  const archivo = form ? form.get('archivo') : await archivoDeJson(d);
  if (!archivo || typeof archivo === 'string') throw new HttpError(400, 'Falta el archivo.');
  const f = archivo as File, bytes = new Uint8Array(await f.arrayBuffer());
  if (!bytes.length) throw new HttpError(400, 'El archivo está vacío.');
  if (bytes.length > ARCHIVO_MAX) throw new HttpError(413, 'El archivo es muy pesado (más de 20 MB). Comprimilo o pegá el link de Drive.');
  const mime = tipoArchivo(bytes, f.name || ''), nombre = nombreCorto((f.name || '').replace(/[/\\]/g, ' '), MIMES_IMAGEN.includes(mime) ? 'Foto' : 'Archivo'), r2_key = `eos/${x.e.equipo.id}/${crypto.randomUUID()}`;
  await c.env.DOCUMENTOS.put(r2_key, bytes, { httpMetadata: { contentType: mime } });
  try {
    return c.json(await sumar(c.env, ctx, x, [{ tipo: 'archivo', nombre, mime, size: bytes.length, r2_key }]));
  } catch (e) { await c.env.DOCUMENTOS.delete(r2_key).catch(() => undefined); throw e; }
});
eosVinculosApi.get('/eos/vinculos/:id/archivo', async (c) => {
  const v = await elVinculo(c.env, c.req.param('id'));
  await entrar(c.env, c.get('ctx'), v.equipo_id);
  const obj = v.r2_key && c.env.DOCUMENTOS ? await c.env.DOCUMENTOS.get(v.r2_key) : null;
  if (!obj) throw new HttpError(404, 'El archivo ya no está.');
  return new Response(obj.body, { headers: {
    'content-type': v.mime, 'content-length': String(v.size), 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
    'content-disposition': `${seVe(v.mime) && c.req.query('descargar') !== '1' ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(v.nombre ?? 'archivo')}`,
  } });
});

// ---------- Desde la ficha de un negocio, un pedido, una empresa o un contacto ----------
// En qué equipos la puede llevar a la reunión, y qué hay abierto en EOS que hable de ella. Solo de los equipos en los que participa.
eosVinculosApi.get('/eos/ficha/:id', async (c) => {
  const ctx = c.get('ctx'), db = c.env.DB, id = Number(c.req.param('id')), ids = await misEquipos(c.env, ctx);
  const r = Number.isInteger(id) ? await db.prepare('SELECT id, object_type, owner_id FROM records WHERE id = ?').bind(id).first<{ id: number; object_type: ObjectType; owner_id: number | null }>() : null;
  if (!ids.length || !r || !(await puedeVer(db, ctx.user, r))) return c.json({ equipos: [], hay: [] });
  const [eq, hay] = await db.batch([
    db.prepare('SELECT id, nombre FROM eos_equipos WHERE id IN (SELECT value FROM json_each(?)) ORDER BY padre_id IS NOT NULL, nombre').bind(JSON.stringify(ids)),
    db.prepare(`SELECT v.cosa, v.cosa_id AS id, v.equipo_id, e.nombre AS equipo, COALESCE(a.titulo, t.titulo, u.titulo, i.texto, r.titulo) AS titulo
      FROM eos_vinculos v JOIN eos_equipos e ON e.id = v.equipo_id
        LEFT JOIN eos_asuntos a ON v.cosa = 'asunto' AND a.id = v.cosa_id AND a.archivado_at IS NULL AND a.resuelto_at IS NULL
        LEFT JOIN eos_todos t ON v.cosa = 'todo' AND t.id = v.cosa_id AND t.archivado_at IS NULL AND t.hecho_at IS NULL
        LEFT JOIN eos_uno u ON v.cosa = 'uno' AND u.id = v.cosa_id AND u.archivado_at IS NULL AND u.resuelto_at IS NULL
        LEFT JOIN eos_titulares i ON v.cosa = 'titular' AND i.id = v.cosa_id AND i.archivado_at IS NULL
        LEFT JOIN eos_rocas r ON v.cosa = 'roca' AND r.id = v.cosa_id AND r.estado = 'abierta'
      WHERE v.record_id = ? AND v.equipo_id IN (SELECT value FROM json_each(?)) AND COALESCE(a.id, t.id, u.id, i.id, r.id) IS NOT NULL ORDER BY v.id DESC LIMIT 20`).bind(id, JSON.stringify(ids)),
  ]);
  return c.json({ equipos: eq.results, hay: hay.results });
});

// ---------- Detrás de un número ----------
eosVinculosApi.get('/eos/numeros/:id/detalle', async (c) => {
  const ctx = c.get('ctx'), { fila } = await filaDe<{ id: number; equipo_id: number; nombre: string; fuente: string | null; fuente_unidad: string | null; archivado_at: string | null }>(c.env, ctx, 'eos_numeros', c.req.param('id'), 'ese número');
  return c.json(await detras(c.env.DB, ctx.user, fila, c.req.query('semana')));
});
