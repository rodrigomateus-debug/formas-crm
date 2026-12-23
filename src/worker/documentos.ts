import { EMPRESA } from '../empresa';
import { Hono } from 'hono';
import type { Ctx, Env } from './env';
import { HttpError, now } from './env';
import { canWrite } from './auth';
import { duenosVistos, esOperaciones, esSuyo, ladoComercial } from './alcance';
import { associate } from './associations';
import { emailDomain, type RecordRow } from './records';
import { findCompany, upsertContact } from './upsert';
import { derivarMeGusta, derivarVisita, notasDeVisitas, revisarFuerte } from './documentosDerivar';
import { revisarSeguimientos } from './documentosSeguimiento';
import { marcarMirado } from './secuenciasResultados';

// Documentos con tracking (pedido de Rodrigo del 01/12/2026; fase 1 de docs/DOCUMENTOS.md). Reemplaza Documentos de HubSpot:
// - Biblioteca: PDFs (catálogos, propuestas) guardados en R2 (binding DOCUMENTOS).
// - Enlaces: uno por destinatario, /d/<token>. Opciones: pedir el mail para ver, permitir la descarga, vencimiento.
// - Visor propio (web/visor): el documento nunca sale como PDF suelto. Mide qué página está a la vista y cuánto tiempo, con
//   la pestaña activa, y lo manda cada 5 segundos (y al cerrar). Con eso cada visita sabe la última página, la más lejana,
//   el % leído y el tiempo por página.
// - Una visita termina a los 30 minutos sin señales (el cron la cierra); si vuelve a abrir, es una visita nueva.
// - Fase 2 (documentosDerivar.ts): cada visita identificada va al comercial con una tarea y un aviso, y queda en la ficha.

export const CATEGORIAS = ['catalogo', 'propuesta', 'otro'] as const;
const MAX = 80 * 1024 * 1024;
const VISITA_MS = 30 * 60_000;     // sin señales por más de esto, la visita se cierra
const VISTA_MIN_MS = 2_000;        // una página cuenta como vista con 2 s o más a la vista
const SENAL_MAX_MS = 20_000;       // tope por página en cada señal (el visor manda cada 5 s)
const PAGINAS_MAX = 2_000;

type App = { Bindings: Env; Variables: { ctx: Ctx } };

function bucket(env: Env) {
  if (!env.DOCUMENTOS) throw new HttpError(503, 'Falta el almacenamiento de documentos (R2, binding DOCUMENTOS). Ver docs/DOCUMENTOS.md.');
  return env.DOCUMENTOS;
}

const azar = (n: number) => {
  const abc = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const b = crypto.getRandomValues(new Uint8Array(n));
  return [...b].map((x) => abc[x % abc.length]).join('');
};
const emailValido = (s: unknown): string | null => {
  const e = typeof s === 'string' ? s.trim().toLowerCase() : '';
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 200 ? e : null;
};

interface Documento { id: number; nombre: string; categoria: string; r2_key: string; archivo: string; size: number | null; paginas: number | null;
  owner_id: number | null; tapa_key: string | null; tapa_mini_key: string | null; created_at: string; updated_at: string | null; archived_at: string | null }
interface Enlace { id: number; token: string; document_id: number; contact_id: number | null; email: string | null; nombre: string | null; created_by: number | null;
  pide_email: number; permite_descarga: number; vence_el: string | null; revocado_at: string | null; created_at: string }

export async function documento(db: D1Database, id: number) {
  const d = await db.prepare('SELECT * FROM documents WHERE id = ? AND archived_at IS NULL').bind(id).first<Documento>();
  if (!d) throw new HttpError(404, 'No existe ese documento.');
  return d;
}
async function contactoPorEmail(db: D1Database, email: string | null) {
  if (!email) return null;
  const r = await db.prepare("SELECT id FROM records WHERE object_type = 'contact' AND archived = 0 AND email = ? ORDER BY id LIMIT 1").bind(email).first<{ id: number }>();
  return r?.id ?? null;
}
// Enlaces que ve: los administradores y quien ve todo, todos; Ventas, los que crearon ella y las personas que ve (alcance.ts).
export async function filtroEnlaces(db: D1Database, ctx: Ctx, al = 'l') {
  const ve = await duenosVistos(db, ctx.user);
  return ve ? `${al}.created_by IN (${[...ve].map(Number).join(', ') || '0'})` : '1';
}

// ---------- Para el Hub (/api/documentos, con sesión) ----------

export const documentosApi = new Hono<App>();

// Perfiles (regla de Rodrigo del 01/12/2026: cada cosa nueva dice quién la ve): administradores y el lado comercial (Comercial
// y Back office). Producción y Logística no lo tienen en el menú ni en la API. «Solo mira» ve, pero no sube ni crea enlaces.
documentosApi.use('*', async (c, next) => {
  if (esOperaciones(c.get('ctx').user)) throw new HttpError(403, 'Documentos es para el equipo comercial.');
  await next();
});

// La biblioteca, con los números de cada uno (de los enlaces que ve quien mira).
documentosApi.get('/', async (c) => {
  const db = c.env.DB;
  const f = await filtroEnlaces(db, c.get('ctx'));
  const { results } = await db.prepare(`SELECT d.id, d.nombre, d.categoria, d.archivo, d.size, d.paginas, d.owner_id, d.created_at, d.updated_at, d.tapa_key IS NOT NULL AS tiene_tapa, d.tapa_mini_key IS NOT NULL AS tiene_mini,
      u.name AS owner_name,
      (SELECT COUNT(*) FROM document_links l WHERE l.document_id = d.id AND ${f}) AS enlaces,
      (SELECT COUNT(*) FROM document_sessions s JOIN document_links l ON l.id = s.link_id WHERE s.document_id = d.id AND ${f}) AS visitas,
      (SELECT COUNT(DISTINCT COALESCE(s.email, s.link_id)) FROM document_sessions s JOIN document_links l ON l.id = s.link_id WHERE s.document_id = d.id AND ${f}) AS visitantes,
      (SELECT MAX(s.inicio) FROM document_sessions s JOIN document_links l ON l.id = s.link_id WHERE s.document_id = d.id AND ${f}) AS ultima_visita
    FROM documents d LEFT JOIN users u ON u.id = d.owner_id WHERE d.archived_at IS NULL
    ORDER BY COALESCE(d.updated_at, d.created_at) DESC`).all();
  return c.json({ documentos: results, categorias: CATEGORIAS });
});

// Visitantes (pedido de Rodrigo del 02/12/2026): mails que abrieron un documento (sobre todo por el enlace general) y no están en el CRM. No se crean
// contactos solos: quedan en esta lista (qué abrió, cuánto leyó) y el comercial lo convierte en contacto con un clic. Si el
// dominio es de una empresa del CRM, se muestra y el contacto nuevo va a esa empresa. Cada uno ve los de sus enlaces y los
// de quienes ve («Qué ve»); los administradores, todos. Las visitas de gente de Formas no aparecen.
async function visitantes(db: D1Database, ctx: Ctx) {
  const f = await filtroEnlaces(db, ctx);
  const { results } = await db.prepare(`SELECT lower(s.email) AS email, COUNT(*) AS visitas, SUM(s.tiempo_ms) AS tiempo_ms, MAX(s.pct_leido) AS pct_leido,
      MAX(s.descargo) AS descargo, MAX(s.inicio) AS ultima, MIN(s.inicio) AS primera, json_group_array(DISTINCT json_object('id', d.id, 'nombre', d.nombre)) AS documentos,
      MAX(u.name) AS comercial
    FROM document_sessions s JOIN document_links l ON l.id = s.link_id JOIN documents d ON d.id = s.document_id
    LEFT JOIN users u ON u.id = COALESCE(s.comercial_id, l.created_by)
    WHERE s.contact_id IS NULL AND s.email IS NOT NULL AND COALESCE(s.derivada, '') != 'interna' AND ${f}
    GROUP BY lower(s.email) ORDER BY ultima DESC LIMIT 300`).all<Record<string, any>>();
  const empresas = new Map<string, { id: number; name: string } | null>();
  for (const r of results) {
    const dom = emailDomain(r.email);
    if (dom && !empresas.has(dom)) {
      const e = await findCompany(db, { domain: dom });
      empresas.set(dom, e ? { id: e.id, name: e.name } : null);
    }
  }
  return results.map((r) => ({ email: String(r.email), visitas: Number(r.visitas), tiempo_ms: Number(r.tiempo_ms ?? 0), pct_leido: Number(r.pct_leido ?? 0),
    ultima: String(r.ultima), primera: String(r.primera), comercial: (r.comercial as string | null) ?? null,
    documentos: (JSON.parse(r.documentos) as (string | { id: number; nombre: string })[]).map((d) => (typeof d === 'string' ? JSON.parse(d) : d) as { id: number; nombre: string }), descargo: !!r.descargo,
    empresa: empresas.get(emailDomain(r.email) ?? '') ?? null }));
}
documentosApi.get('/visitantes', async (c) => {
  const lista = await visitantes(c.env.DB, c.get('ctx'));
  const empresa = Number(c.req.query('company_id')) || null;
  return c.json({ visitantes: empresa ? lista.filter((v) => v.empresa?.id === empresa) : lista });
});
// Convertirlo en contacto: a nombre de quien lo convierte, en la empresa del dominio si existe (y, con el perfil Ventas, si
// es suya). Sus visitas pasan al contacto y el cron deja el evento «Vio …» en la ficha.
documentosApi.post('/visitantes/convertir', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const db = c.env.DB;
  const body = await c.req.json<{ email?: string; firstname?: string; lastname?: string }>();
  const email = emailValido(body.email);
  if (!email) throw new HttpError(400, 'Falta el mail.');
  if (!(await visitantes(db, ctx)).some((v) => v.email === email)) throw new HttpError(404, 'Ese visitante no está en tu lista.');
  const local = email.split('@')[0].replace(/[._-]+/g, ' ').trim();
  const { row } = await upsertContact(db, ctx, {
    email, firstname: body.firstname?.trim() || (local ? local.charAt(0).toUpperCase() + local.slice(1) : email), lastname: body.lastname?.trim() || undefined,
    owner_id: ctx.user.id, origen_del_contacto: 'Contacto por email',
  }, { autoCompany: false });
  const dom = emailDomain(email);
  const empresa: RecordRow | null = dom ? await findCompany(db, { domain: dom }) : null;
  const asociar = empresa && (!ladoComercial(ctx.user) || await esSuyo(db, ctx.user, empresa)) ? empresa : null;
  if (asociar) await associate(db, ctx, row.id, asociar.id, { primary: true });
  const r = await db.prepare(`UPDATE document_sessions SET contact_id = ?, company_id = COALESCE(company_id, ?),
      nota_id = CASE WHEN derivada IN ('primera', 'volvio') AND nota_id = -1 THEN NULL ELSE nota_id END
    WHERE lower(email) = ? AND contact_id IS NULL`).bind(row.id, asociar?.id ?? null, email).run();
  return c.json({ contacto: { id: row.id, name: row.name }, empresa: asociar ? { id: asociar.id, name: asociar.name } : null, visitas: r.meta.changes ?? 0 });
});

// Subir uno: formulario con «archivo» (PDF), «nombre», «categoria» y «paginas» (las cuenta la pantalla con PDF.js).
documentosApi.post('/', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const form = await c.req.formData();
  const archivo = form.get('archivo');
  if (!(archivo instanceof File)) throw new HttpError(400, 'Falta el archivo.');
  if (archivo.type !== 'application/pdf' && !/\.pdf$/i.test(archivo.name)) throw new HttpError(400, 'Solo PDF.');
  if (archivo.size > MAX) throw new HttpError(400, `El PDF pesa más de ${MAX / 1024 / 1024} MB.`);
  const s = (k: string) => (typeof form.get(k) === 'string' ? (form.get(k) as string).trim() : '');
  const nombre = s('nombre') || archivo.name.replace(/\.pdf$/i, '');
  const categoria = (CATEGORIAS as readonly string[]).includes(s('categoria')) ? s('categoria') : 'otro';
  const paginas = Number(s('paginas')) > 0 && Number(s('paginas')) <= PAGINAS_MAX ? Math.round(Number(s('paginas'))) : null;
  const key = `documentos/${Date.now().toString(36)}-${azar(10)}.pdf`;
  await bucket(c.env).put(key, archivo.stream(), { httpMetadata: { contentType: 'application/pdf' }, customMetadata: { nombre: archivo.name.slice(0, 200) } });
  const tapa = form.get('tapa');
  const tapaKey = tapa instanceof File ? await guardarTapa(c.env, key, tapa) : null;
  const mini = form.get('mini');
  const miniKey = mini instanceof File ? await guardarTapa(c.env, key, mini, true) : null;
  const r = await c.env.DB.prepare('INSERT INTO documents (nombre, categoria, r2_key, archivo, size, paginas, owner_id, tapa_key, tapa_mini_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *')
    .bind(nombre.slice(0, 200), categoria, key, archivo.name.slice(0, 200), archivo.size, paginas, ctx.user.id, tapaKey, miniKey).first<Documento>();
  return c.json(r, 201);
});

// La tapa: una imagen chica (JPEG/PNG/WebP, hasta 1,5 MB) que dibuja la pantalla con PDF.js. Se guarda al lado del PDF.
// La «mini» (hasta 8 KB, unos 48 px de ancho) es la que ve el visor de fondo antes de que la persona ponga su mail.
const TAPA_MAX = 1_500_000;
const MINI_MAX = 8_000;
async function guardarTapa(env: Env, pdfKey: string, tapa: File, mini = false) {
  if (!/^image\/(jpeg|png|webp)$/.test(tapa.type) || tapa.size > (mini ? MINI_MAX : TAPA_MAX)) {
    throw new HttpError(400, mini ? 'La tapa en miniatura tiene que ser una imagen de hasta 8 KB.' : 'La tapa tiene que ser una imagen de hasta 1,5 MB.');
  }
  const key = pdfKey.replace(/\.pdf$/, '') + (mini ? '-tapa-mini' : '-tapa');
  await bucket(env).put(key, tapa.stream(), { httpMetadata: { contentType: tapa.type } });
  return key;
}
documentosApi.get('/:id/tapa', async (c) => {
  const d = await documento(c.env.DB, Number(c.req.param('id')));
  if (!d.tapa_key) throw new HttpError(404, 'Todavía no tiene tapa.');
  const obj = await bucket(c.env).get(d.tapa_key);
  if (!obj) throw new HttpError(404, 'Todavía no tiene tapa.');
  return new Response(obj.body, { headers: { 'content-type': obj.httpMetadata?.contentType ?? 'image/jpeg', 'cache-control': 'private, max-age=86400' } });
});
// Para los que se subieron sin tapa (o sin la mini): la pantalla la dibuja la primera vez que los ve y la manda
// (formulario con «tapa», «mini» o las dos).
documentosApi.put('/:id/tapa', async (c) => {
  canWrite(c.get('ctx'));
  const d = await documento(c.env.DB, Number(c.req.param('id')));
  const form = await c.req.formData();
  const tapa = form.get('tapa');
  const mini = form.get('mini');
  if (!(tapa instanceof File) && !(mini instanceof File)) throw new HttpError(400, 'Falta la imagen de la tapa.');
  if (tapa instanceof File) await c.env.DB.prepare('UPDATE documents SET tapa_key = ? WHERE id = ?').bind(await guardarTapa(c.env, d.r2_key, tapa), d.id).run();
  if (mini instanceof File) await c.env.DB.prepare('UPDATE documents SET tapa_mini_key = ? WHERE id = ?').bind(await guardarTapa(c.env, d.r2_key, mini, true), d.id).run();
  return c.json({ ok: true });
});

// Solo en desarrollo (con DEV_USER_EMAIL, como reloj.ts): da por terminada una visita (30 minutos atrás) y corre lo del cron.
// Lo usan las pruebas de punta a punta (test/documentos.test.mjs).
documentosApi.post('/visitas/:visita/terminar', async (c) => {
  if (!c.env.DEV_USER_EMAIL) throw new HttpError(404, 'No existe.');
  await c.env.DB.prepare('UPDATE document_sessions SET ultima_senal = ? WHERE id = ?').bind(new Date(Date.now() - VISITA_MS - 60_000).toISOString(), c.req.param('visita')).run();
  return c.json(await cerrarVisitas(c.env));
});
// Solo en desarrollo: corre el seguimiento de una visita como si hubieran pasado `horas` horas (las pruebas).
documentosApi.post('/visitas/:visita/seguimiento', async (c) => {
  if (!c.env.DEV_USER_EMAIL) throw new HttpError(404, 'No existe.');
  const horas = Number((await c.req.json<{ horas?: number }>().catch(() => ({}) as { horas?: number })).horas ?? 0);
  return c.json(await revisarSeguimientos(c.env, new Date(Date.now() + horas * 3_600_000), c.req.param('visita')));
});

// La página que le gustó a un cliente (la imagen que mandó el visor), para el reporte. Con el mismo filtro que las visitas.
documentosApi.get('/megusta/:likeId/imagen', async (c) => {
  const db = c.env.DB;
  const f = await filtroEnlaces(db, c.get('ctx'));
  const g = await db.prepare(`SELECT g.imagen_key FROM document_likes g JOIN document_links l ON l.id = g.link_id WHERE g.id = ? AND ${f}`)
    .bind(c.req.param('likeId')).first<{ imagen_key: string | null }>();
  const obj = g?.imagen_key ? await bucket(c.env).get(g.imagen_key) : null;
  if (!obj) throw new HttpError(404, 'Sin imagen.');
  return new Response(obj.body, { headers: { 'content-type': obj.httpMetadata?.contentType ?? 'image/jpeg', 'cache-control': 'private, max-age=86400' } });
});

// Un documento con sus enlaces y sus visitas (con el tiempo por página).
documentosApi.get('/:id', async (c) => {
  const db = c.env.DB;
  const d = await documento(db, Number(c.req.param('id')));
  const f = await filtroEnlaces(db, c.get('ctx'));
  const { results: enlaces } = await db.prepare(`SELECT l.*, u.name AS creado_por, r.name AS contacto,
      (SELECT COUNT(*) FROM document_sessions s WHERE s.link_id = l.id) AS visitas,
      (SELECT MAX(s.inicio) FROM document_sessions s WHERE s.link_id = l.id) AS ultima_visita
    FROM document_links l LEFT JOIN users u ON u.id = l.created_by LEFT JOIN records r ON r.id = l.contact_id
    WHERE l.document_id = ? AND ${f} ORDER BY l.created_at DESC`).bind(d.id).all<Enlace>();
  const { results: visitas } = await db.prepare(`SELECT s.id, s.link_id, s.email, s.contact_id, r.name AS contacto, s.inicio, s.ultima_senal, s.ultima_pagina,
      s.pagina_max, s.paginas_vistas, s.pct_leido, s.tiempo_ms, s.descargo, s.cerrada, s.derivada, s.fuerte, s.tarea_id, s.reenviado, s.seguimiento, s.equipo, s.vence_at, s.company_id, e.name AS empresa, l.nombre AS enlace, u.name AS comercial
    FROM document_sessions s JOIN document_links l ON l.id = s.link_id LEFT JOIN records r ON r.id = s.contact_id LEFT JOIN records e ON e.id = s.company_id
      LEFT JOIN users u ON u.id = CASE WHEN s.jefe_id IS NOT NULL AND s.comercial_id IS NULL THEN NULL ELSE COALESCE(s.comercial_id, l.created_by) END
    WHERE s.document_id = ? AND ${f} ORDER BY s.inicio DESC LIMIT 300`).bind(d.id).all<{ id: string }>();
  const porPagina: Record<string, Record<number, number>> = {};
  if (visitas.length) {
    const ids = visitas.map((v) => v.id);
    for (let i = 0; i < ids.length; i += 90) {
      const parte = ids.slice(i, i + 90);
      const { results } = await db.prepare(`SELECT session_id, pagina, ms FROM document_page_views WHERE session_id IN (${parte.map(() => '?').join(', ')})`)
        .bind(...parte).all<{ session_id: string; pagina: number; ms: number }>();
      for (const p of results) (porPagina[p.session_id] ??= {})[p.pagina] = p.ms;
    }
  }
  const conPaginas = visitas.map((v) => ({ ...v, paginas: porPagina[v.id] ?? {} }));
  // «Me gustó esto»: qué página, de qué visita y por dónde lo mandó (el reporte los junta por página y por persona).
  const { results: megusta } = await db.prepare(`SELECT g.id, g.session_id, g.pagina, g.canal, g.created_at, g.imagen_key IS NOT NULL AS imagen
    FROM document_likes g JOIN document_links l ON l.id = g.link_id WHERE g.document_id = ? AND ${f} ORDER BY g.created_at DESC LIMIT 500`).bind(d.id).all();
  // El mapa es solo de clientes: las visitas de gente de Formas no cuentan (como en documentosMcp.ts).
  const clientes = conPaginas.filter((v) => (v as { derivada?: string | null }).derivada !== 'interna');
  return c.json({ documento: d, enlaces, visitas: conPaginas, megusta, mapa: mapaDeCalor(clientes, d.paginas) });
});

documentosApi.patch('/:id', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const d = await documento(c.env.DB, Number(c.req.param('id')));
  const body = await c.req.json<{ nombre?: string; categoria?: string }>();
  const nombre = typeof body.nombre === 'string' && body.nombre.trim() ? body.nombre.trim().slice(0, 200) : d.nombre;
  const categoria = body.categoria && (CATEGORIAS as readonly string[]).includes(body.categoria) ? body.categoria : d.categoria;
  const r = await c.env.DB.prepare('UPDATE documents SET nombre = ?, categoria = ?, updated_at = ? WHERE id = ? RETURNING *').bind(nombre, categoria, now(), d.id).first<Documento>();
  return c.json(r);
});

// Quitar de la biblioteca: quien lo subió o un administrador. Sus enlaces dejan de andar; el archivo y las visitas quedan.
documentosApi.delete('/:id', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const d = await documento(c.env.DB, Number(c.req.param('id')));
  if (ctx.user.role !== 'admin' && d.owner_id !== ctx.user.id) throw new HttpError(403, 'Solo quien lo subió o un administrador puede quitarlo.');
  await c.env.DB.prepare('UPDATE documents SET archived_at = ? WHERE id = ?').bind(now(), d.id).run();
  return c.json({ ok: true });
});

// El PDF, para verlo desde el Hub (no cuenta como visita).
documentosApi.get('/:id/archivo', async (c) => {
  const d = await documento(c.env.DB, Number(c.req.param('id')));
  const obj = await bucket(c.env).get(d.r2_key);
  if (!obj) throw new HttpError(404, 'No se encontró el archivo.');
  return new Response(obj.body, { headers: { 'content-type': 'application/pdf', 'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(d.archivo)}`,
    'cache-control': 'private, max-age=3600' } });
});

// Crear un enlace para un destinatario. Si no se elige el contacto, se busca por el mail. También desde Claude (documentosMcp.ts).
export interface NuevoEnlace { email?: string; contact_id?: number; nombre?: string; pide_email?: boolean; permite_descarga?: boolean; vence_el?: string | null }
export async function crearEnlace(env: Env, ctx: Ctx, docId: number, body: NuevoEnlace, origen: string) {
  canWrite(ctx);
  const db = env.DB;
  const d = await documento(db, docId);
  if (body.email && !emailValido(body.email)) throw new HttpError(400, 'Ese mail no parece válido.');
  let email = emailValido(body.email);
  let contactId: number | null = null;
  if (body.contact_id) {
    const r = await db.prepare("SELECT id, email FROM records WHERE id = ? AND object_type = 'contact' AND archived = 0").bind(Number(body.contact_id)).first<{ id: number; email: string | null }>();
    if (!r) throw new HttpError(400, 'No existe ese contacto.');
    contactId = r.id;
    email ??= emailValido(r.email);
  } else contactId = await contactoPorEmail(db, email);
  const vence = body.vence_el ? String(body.vence_el).slice(0, 10) : null;
  if (vence && !/^\d{4}-\d{2}-\d{2}$/.test(vence)) throw new HttpError(400, 'La fecha de vencimiento va como AAAA-MM-DD.');
  // Sin destinatario no hay a quién atribuir la visita: el enlace pide el mail sí o sí.
  const pideEmail = body.pide_email || !email ? 1 : 0;
  const token = azar(22);
  const l = await db.prepare(`INSERT INTO document_links (token, document_id, contact_id, email, nombre, created_by, pide_email, permite_descarga, vence_el)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`)
    .bind(token, d.id, contactId, email, body.nombre?.trim().slice(0, 200) || null, ctx.user.id, pideEmail, body.permite_descarga ? 1 : 0, vence).first<Enlace>();
  return { ...l!, url: `${(env.APP_URL ?? origen).replace(/\/$/, '')}/d/${token}`, documento: d.nombre };
}
documentosApi.post('/:id/enlaces', async (c) => {
  const r = await crearEnlace(c.env, c.get('ctx'), Number(c.req.param('id')), await c.req.json<NuevoEnlace>(), new URL(c.req.url).origin);
  return c.json(r, 201);
});

// Desactivar un enlace (deja de abrir; sus visitas quedan).
documentosApi.delete('/enlaces/:linkId', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const db = c.env.DB;
  const l = await db.prepare('SELECT * FROM document_links WHERE id = ?').bind(Number(c.req.param('linkId'))).first<Enlace>();
  if (!l) throw new HttpError(404, 'No existe ese enlace.');
  if (ctx.user.role !== 'admin' && l.created_by !== ctx.user.id) throw new HttpError(403, 'Solo quien creó el enlace o un administrador puede desactivarlo.');
  await db.prepare('UPDATE document_links SET revocado_at = ? WHERE id = ?').bind(now(), l.id).run();
  return c.json({ ok: true });
});

// Mapa de calor (fase 3): por página, el tiempo sumado de todas las visitas que ve quien mira, en cuántas visitas se vio
// (2 s o más) y qué parte de las visitas llegó a verla. Lo usan la pantalla y Claude (documentosMcp.ts).
// Reporte nuevo (03/12/2026): también la mediana del tiempo de quienes la vieron (una pestaña olvidada no la infla como la
// suma) y cuántas visitas llegaron hasta esa página (la más lejana a la que bajaron).
export function mapaDeCalor(visitas: { paginas: Record<number, number>; pagina_max?: number | null }[], total: number | null) {
  const n = Math.max(total ?? 0, ...visitas.flatMap((v) => Object.keys(v.paginas).map(Number)), 0);
  const hasta = visitas.map((v) => Math.max(v.pagina_max ?? 0, ...Object.keys(v.paginas).map(Number).filter((p) => (v.paginas[p] ?? 0) > 0), 0));
  return Array.from({ length: n }, (_, i) => {
    const p = i + 1;
    const ms = visitas.reduce((a, v) => a + (v.paginas[p] ?? 0), 0);
    const tiempos = visitas.map((v) => v.paginas[p] ?? 0).filter((t) => t >= VISTA_MIN_MS).sort((a, b) => a - b);
    const vistas = tiempos.length;
    const m = vistas >> 1;
    const mediana_ms = !vistas ? 0 : vistas % 2 ? tiempos[m] : Math.round((tiempos[m - 1] + tiempos[m]) / 2);
    return { pagina: p, ms, mediana_ms, visitas: vistas, llegaron: hasta.filter((h) => h >= p).length, pct: visitas.length ? Math.round((vistas / visitas.length) * 100) : 0 };
  });
}

// ---------- El visor público (/d/<token>, sin login) ----------
// Lo que necesita el visor va todo bajo /d/<token>/…: así una sola regla «sin login» (Cloudflare Access) cubre todo.

export const visor = new Hono<App>();

async function enlaceVivo(db: D1Database, token: string) {
  if (!/^[A-Za-z0-9]{10,40}$/.test(token)) throw new HttpError(404, 'Este enlace no existe.');
  const l = await db.prepare(`SELECT l.*, d.nombre AS doc_nombre, d.paginas AS doc_paginas, d.r2_key, d.archivo, d.archived_at, d.tapa_mini_key
    FROM document_links l JOIN documents d ON d.id = l.document_id WHERE l.token = ?`).bind(token)
    .first<Enlace & { doc_nombre: string; doc_paginas: number | null; r2_key: string; archivo: string; archived_at: string | null; tapa_mini_key: string | null }>();
  if (!l || l.archived_at) throw new HttpError(404, 'Este enlace no existe o el documento ya no está disponible.');
  if (l.revocado_at) throw new HttpError(410, `Este enlace fue desactivado. Pedile uno nuevo a tu contacto en ${EMPRESA.nombre}.`);
  // Vence al terminar ese día en Buenos Aires.
  if (l.vence_el && Date.now() > Date.parse(`${l.vence_el}T23:59:59.999-03:00`)) throw new HttpError(410, `Este enlace venció. Pedile uno nuevo a tu contacto en ${EMPRESA.nombre}.`);
  return l;
}

// La página del visor (web/visor, compilado a dist/d/). Los archivos (/d/assets/…) los sirve ASSETS directamente.
visor.get('/:token', async (c) => {
  // Los archivos sueltos del visor (logo, ícono) también caen acá: van a ASSETS tal cual.
  if (c.req.param('token').includes('.')) return c.env.ASSETS.fetch(c.req.raw);
  const res = await c.env.ASSETS.fetch(new Request(new URL('/d/index.html', c.req.url)));
  return new Response(res.body, { status: res.status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
    'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer' } });
});

// Datos para el encabezado y la entrada.
visor.get('/:token/info', async (c) => {
  const l = await enlaceVivo(c.env.DB, c.req.param('token'));
  const u = l.created_by ? await c.env.DB.prepare('SELECT name, email FROM users WHERE id = ?').bind(l.created_by).first<{ name: string; email: string }>() : null;
  // Enlace personal: el visor pregunta «¿Sos vos?» mostrando el mail tapado (d•••@empresa.com), por si se lo reenviaron a otra persona.
  return c.json({ nombre: l.doc_nombre, paginas: l.doc_paginas, pide_email: !!l.pide_email, permite_descarga: !!l.permite_descarga,
    para: !l.pide_email && l.email ? tapar(l.email) : null, fondo: !!l.tapa_mini_key,
    comercial: u ? { nombre: u.name, email: u.email } : null }, 200, { 'cache-control': 'no-store' });
});

const tapar = (email: string) => {
  const [u, d] = email.split('@');
  return `${u.slice(0, 1)}•••@${d}`;
};

// El fondo de la pantalla que pide el mail (pedido de Rodrigo del 02/12/2026): solo la tapa en miniatura, que no se puede
// leer; el visor la agranda y la desenfoca para que se vea que el documento es genuino.
visor.get('/:token/fondo', async (c) => {
  const l = await enlaceVivo(c.env.DB, c.req.param('token'));
  const obj = l.tapa_mini_key ? await bucket(c.env).get(l.tapa_mini_key) : null;
  if (!obj) throw new HttpError(404, 'Sin fondo.');
  return new Response(obj.body, { headers: { 'content-type': obj.httpMetadata?.contentType ?? 'image/jpeg', 'cache-control': 'private, max-age=3600' } });
});

// Empieza una visita. Si el enlace pide el mail, tiene que venir. En un enlace personal, un mail distinto del destinatario
// es alguien a quien se lo reenviaron: la visita va a su nombre (y a su contacto, si existe) y queda marcada como reenviada.
visor.post('/:token/visita', async (c) => {
  const db = c.env.DB;
  const l = await enlaceVivo(db, c.req.param('token'));
  const body = await c.req.json<{ email?: string }>().catch(() => ({} as { email?: string }));
  const escrito = emailValido(body.email);
  if (l.pide_email && !escrito) throw new HttpError(400, 'Escribí tu mail para ver el documento.');
  const email = escrito ?? l.email;
  const otro = !!escrito && escrito !== l.email;
  const contactId = (otro ? await contactoPorEmail(db, escrito) : l.contact_id) ?? null;
  const reenviado = otro && !l.pide_email && !!l.email ? 1 : 0;
  const id = azar(24);
  const ahora = now();
  await db.prepare(`INSERT INTO document_sessions (id, link_id, document_id, email, contact_id, reenviado, ip, user_agent, inicio, ultima_senal)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, l.id, l.document_id, email, contactId, reenviado, c.req.header('cf-connecting-ip') ?? null,
    (c.req.header('user-agent') ?? '').slice(0, 300) || null, ahora, ahora).run();
  // Fase 2: al comercial, con una tarea y un aviso (documentosDerivar.ts), sin demorar al visor.
  c.executionCtx.waitUntil(derivarVisita(c.env, id).catch((e) => console.error('derivarVisita', (e as Error).message)));
  return c.json({ visita: id }, 201);
});

async function visitaDe(db: D1Database, linkId: number, id: unknown) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9]{24}$/.test(id)) throw new HttpError(400, 'Falta la visita.');
  const s = await db.prepare('SELECT * FROM document_sessions WHERE id = ? AND link_id = ?').bind(id, linkId)
    .first<{ id: string; ultima_senal: string; cerrada: number; pagina_max: number | null; ultima_pagina: number | null; paginas_vistas: number }>();
  if (!s) throw new HttpError(404, 'No existe esa visita.');
  return s;
}

// Las señales del visor: cada 5 s (y al cerrar u ocultar la pestaña, con sendBeacon, que manda texto).
// { visita, actual, paginas: { "<n>": ms }, total? }. Si la visita ya se cerró (30 min sin señales), contesta 409 y el
// visor empieza otra.
visor.post('/:token/senal', async (c) => {
  const db = c.env.DB;
  const l = await enlaceVivo(db, c.req.param('token'));
  let body: { visita?: string; actual?: number; paginas?: Record<string, number>; total?: number };
  try { body = JSON.parse(await c.req.text()); } catch { throw new HttpError(400, 'Señal inválida.'); }
  const s = await visitaDe(db, l.id, body.visita);
  const ahora = Date.now();
  if (s.cerrada || ahora - Date.parse(s.ultima_senal) > VISITA_MS) {
    if (!s.cerrada) await db.prepare('UPDATE document_sessions SET cerrada = 1 WHERE id = ?').bind(s.id).run();
    return c.json({ error: 'La visita terminó.', nueva: true }, 409);
  }
  const total = l.doc_paginas ?? (Number(body.total) > 0 && Number(body.total) <= PAGINAS_MAX ? Math.round(Number(body.total)) : null);
  // El visor ve cuántas páginas tiene: si al subirlo no se pudo contar, queda guardado.
  if (!l.doc_paginas && total) await db.prepare('UPDATE documents SET paginas = ? WHERE id = ? AND paginas IS NULL').bind(total, l.document_id).run();
  const tope = total ?? PAGINAS_MAX;
  const filas = Object.entries(body.paginas ?? {})
    .map(([p, ms]) => [Math.round(Number(p)), Math.min(Math.max(Math.round(Number(ms)) || 0, 0), SENAL_MAX_MS)] as const)
    .filter(([p, ms]) => p >= 1 && p <= tope && ms > 0)
    .slice(0, 50);
  const actual = Math.round(Number(body.actual));
  const pagina = actual >= 1 && actual <= tope ? actual : null;
  const stmts = filas.map(([p, ms]) => db.prepare(`INSERT INTO document_page_views (session_id, pagina, ms) VALUES (?, ?, ?)
    ON CONFLICT (session_id, pagina) DO UPDATE SET ms = ms + excluded.ms`).bind(s.id, p, ms));
  const suma = filas.reduce((a, [, ms]) => a + ms, 0);
  const masLejos = Math.max(s.pagina_max ?? 0, pagina ?? 0, ...filas.map(([p]) => p)) || null;
  // Va después de sumar las páginas (mismo batch): las páginas vistas y el % se cuentan con lo recién sumado.
  const vistas = `(SELECT COUNT(*) FROM document_page_views WHERE session_id = ?1 AND ms >= ${VISTA_MIN_MS})`;
  stmts.push(db.prepare(`UPDATE document_sessions SET ultima_senal = ?2, ultima_pagina = COALESCE(?3, ultima_pagina), pagina_max = ?4,
      tiempo_ms = tiempo_ms + ?5, paginas_vistas = ${vistas},
      pct_leido = CASE WHEN ?6 > 0 THEN MIN(100, CAST(${vistas} * 100 / CAST(?6 AS INTEGER) AS INTEGER)) ELSE 0 END
    WHERE id = ?1`).bind(s.id, new Date(ahora).toISOString(), pagina, masLejos, suma, total ?? 0));
  // Si el enlace es de una secuencia, queda que miró el catálogo (secuenciasResultados.ts). Una vez alcanza.
  if (!s.paginas_vistas) stmts.push(marcarMirado(db, l.token, s.id, new Date(ahora).toISOString()));
  await db.batch(stmts);
  if (suma > 0) c.executionCtx.waitUntil(revisarFuerte(c.env, s.id).catch((e) => console.error('revisarFuerte', (e as Error).message)));
  return c.json({ ok: true });
});

// El PDF para el visor; con ?descargar=1&visita=…, como descarga (si el enlace la permite), y queda registrada.
visor.get('/:token/pdf', async (c) => {
  const db = c.env.DB;
  const l = await enlaceVivo(db, c.req.param('token'));
  const descargar = c.req.query('descargar') === '1';
  if (descargar) {
    if (!l.permite_descarga) throw new HttpError(403, 'Este enlace no permite descargar el documento.');
    const v = c.req.query('visita');
    if (v) { const s = await visitaDe(db, l.id, v); await db.prepare('UPDATE document_sessions SET descargo = 1 WHERE id = ?').bind(s.id).run(); }
  }
  const obj = await bucket(c.env).get(l.r2_key);
  if (!obj) throw new HttpError(404, 'No se encontró el archivo.');
  const nombre = /\.pdf$/i.test(l.doc_nombre) ? l.doc_nombre : `${l.doc_nombre}.pdf`;
  return new Response(obj.body, { headers: { 'content-type': 'application/pdf', 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex',
    'content-disposition': `${descargar ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(nombre)}` } });
});

// ---------- «Me gustó esto» (pedido de Rodrigo del 03/12/2026) ----------
// En cada página del visor, un botón «Me gustó esto»: el visor manda la página como imagen (la que ya dibujó, en JPG) y
// recibe un enlace corto (/d/<token>/g/<id>) con esa imagen, para mandárselo al comercial por WhatsApp (wa.me con su número,
// Configuración → Usuarios) o por mail. Queda en el reporte del documento (qué páginas gustaron más y a quién) y avisa al
// comercial (documentosDerivar.ts, derivarMeGusta). Una vez por página y visita: volver a tocarlo devuelve el mismo enlace.
const IMAGEN_MAX = 900 * 1024;
const CANALES = ['whatsapp', 'mail', 'compartir'] as const;

// El número de WhatsApp como lo pide wa.me: solo dígitos, con código de país. Un celular argentino cargado como
// 011 15-1234-5678, 11 1234-5678 o +54 11 1234 5678 queda 5491112345678.
export function numeroWhatsapp(s: unknown): string | null {
  let d = typeof s === 'string' ? s.replace(/\D/g, '') : '';
  if (!d) return null;
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('0')) d = d.slice(1);
  if (!d.startsWith('54') && d.length === 12 && /^\d{2,4}15/.test(d)) d = d.replace(/^(\d{2,4})15/, '$1');   // 11 15 1234 5678
  if (d.length === 10) d = `549${d}`;
  if (d.startsWith('54') && !d.startsWith('549') && d.length === 12) d = `549${d.slice(2)}`;
  return d.length >= 10 && d.length <= 15 ? d : null;
}

const esImagen = (b: Uint8Array) => (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg'
  : b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 ? 'image/png'
  : b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 ? 'image/webp' : null);

const urlMeGusta = (env: Env, origen: string, token: string, id: string) => `${(env.APP_URL ?? origen).replace(/\/$/, '')}/d/${token}/g/${id}`;

visor.post('/:token/megusta', async (c) => {
  const db = c.env.DB;
  const l = await enlaceVivo(db, c.req.param('token'));
  const form = await c.req.formData().catch(() => null);
  if (!form) throw new HttpError(400, 'Faltan los datos.');
  const s = await visitaDe(db, l.id, form.get('visita'));
  const total = l.doc_paginas ?? PAGINAS_MAX;
  const pagina = Math.round(Number(form.get('pagina')));
  if (!(pagina >= 1 && pagina <= total)) throw new HttpError(400, 'Esa página no existe.');
  let g = await db.prepare('SELECT id, imagen_key FROM document_likes WHERE session_id = ? AND pagina = ?').bind(s.id, pagina).first<{ id: string; imagen_key: string | null }>();
  const nuevo = !g;
  if (!g) {
    g = { id: azar(16), imagen_key: null };
    await db.prepare('INSERT INTO document_likes (id, session_id, link_id, document_id, pagina) VALUES (?, ?, ?, ?, ?) ON CONFLICT (session_id, pagina) DO NOTHING')
      .bind(g.id, s.id, l.id, l.document_id, pagina).run();
    g = (await db.prepare('SELECT id, imagen_key FROM document_likes WHERE session_id = ? AND pagina = ?').bind(s.id, pagina).first<{ id: string; imagen_key: string | null }>())!;
  }
  const imagen = form.get('imagen');
  if (!g.imagen_key && imagen instanceof File && imagen.size > 0 && imagen.size <= IMAGEN_MAX) {
    const bytes = new Uint8Array(await imagen.arrayBuffer());
    const tipo = esImagen(bytes);
    if (tipo) {
      const key = `documentos/megusta/${l.document_id}/${g.id}.${tipo.split('/')[1]}`;
      await bucket(c.env).put(key, bytes, { httpMetadata: { contentType: tipo } });
      await db.prepare('UPDATE document_likes SET imagen_key = ? WHERE id = ?').bind(key, g.id).run();
    }
  }
  if (nuevo) c.executionCtx.waitUntil(derivarMeGusta(c.env, g.id).catch((e) => console.error('derivarMeGusta', (e as Error).message)));
  // A quién se lo manda: el comercial al que se derivó la visita o, si todavía no tiene, quien creó el enlace.
  const v = await db.prepare('SELECT comercial_id FROM document_sessions WHERE id = ?').bind(s.id).first<{ comercial_id: number | null }>();
  const uid = v?.comercial_id ?? l.created_by;
  const u = uid ? await db.prepare('SELECT name, email, whatsapp FROM users WHERE id = ? AND active = 1 AND deleted_at IS NULL').bind(uid)
    .first<{ name: string; email: string; whatsapp: string | null }>() : null;
  return c.json({ id: g.id, url: urlMeGusta(c.env, new URL(c.req.url).origin, l.token, g.id), pagina,
    comercial: u ? { nombre: u.name, email: u.email, whatsapp: numeroWhatsapp(u.whatsapp) } : null }, nuevo ? 201 : 200);
});

// Por dónde lo mandó (el visor lo avisa al tocar WhatsApp, Mail o Compartir; con sendBeacon, que manda texto).
visor.post('/:token/megusta/:id/canal', async (c) => {
  const db = c.env.DB;
  const l = await enlaceVivo(db, c.req.param('token'));
  let body: { canal?: string };
  try { body = JSON.parse(await c.req.text()); } catch { throw new HttpError(400, 'Falta el canal.'); }
  if (!(CANALES as readonly string[]).includes(body.canal ?? '')) throw new HttpError(400, 'Canal desconocido.');
  await db.prepare('UPDATE document_likes SET canal = ? WHERE id = ? AND link_id = ?').bind(body.canal, c.req.param('id'), l.id).run();
  return c.json({ ok: true });
});

async function meGustaDe(db: D1Database, linkId: number, id: string) {
  if (!/^[A-Za-z0-9]{16}$/.test(id)) throw new HttpError(404, 'No existe.');
  const g = await db.prepare(`SELECT g.*, s.email, r.name AS contacto FROM document_likes g JOIN document_sessions s ON s.id = g.session_id
    LEFT JOIN records r ON r.id = s.contact_id WHERE g.id = ? AND g.link_id = ?`).bind(id, linkId)
    .first<{ id: string; pagina: number; imagen_key: string | null; email: string | null; contacto: string | null; created_at: string }>();
  if (!g) throw new HttpError(404, 'No existe.');
  return g;
}
const html = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

// Lo que abre el comercial (y la vista previa de WhatsApp): la página que le gustó, grande, con el catálogo y quién fue.
// /d/<token>/g/<id>.jpg es la imagen sola (og:image).
visor.get('/:token/g/:id', async (c) => {
  const l = await enlaceVivo(c.env.DB, c.req.param('token'));
  const [id, ext] = c.req.param('id').split('.');
  const g = await meGustaDe(c.env.DB, l.id, id);
  if (ext) {
    const obj = g.imagen_key ? await bucket(c.env).get(g.imagen_key) : null;
    if (!obj) throw new HttpError(404, 'Sin imagen.');
    return new Response(obj.body, { headers: { 'content-type': obj.httpMetadata?.contentType ?? 'image/jpeg', 'cache-control': 'public, max-age=86400', 'x-robots-tag': 'noindex' } });
  }
  const base = `${(c.env.APP_URL ?? new URL(c.req.url).origin).replace(/\/$/, '')}/d/${l.token}`;
  const titulo = `Me gustó esto: pág. ${g.pagina} de «${l.doc_nombre}»`;
  const quien = g.contacto?.trim() || g.email || '';
  const img = g.imagen_key ? `${base}/g/${g.id}.jpg` : null;
  const pagina = `<!doctype html><html lang="es-AR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${html(titulo)}</title><meta name="robots" content="noindex, nofollow">
<meta property="og:title" content="${html(titulo)}"><meta property="og:description" content="${html(`${quien ? `${quien} · ` : ''}${EMPRESA.nombreCompleto}`)}">
${img ? `<meta property="og:image" content="${html(img)}"><meta name="twitter:card" content="summary_large_image">` : ''}<meta property="og:type" content="website">
<link rel="icon" href="${EMPRESA.favicon.ruta}" type="${EMPRESA.favicon.tipo}">
<style>body{margin:0;background:#eef0f6;color:#14152b;font-family:Poppins,system-ui,-apple-system,'Segoe UI',sans-serif}
header{background:${EMPRESA.colores.principal};color:#fff;padding:10px 16px;display:flex;align-items:center;gap:14px}header img{height:24px}
main{max-width:720px;margin:0 auto;padding:16px}h1{font-size:18px;margin:4px 0 4px}p{color:#5c6079;margin:0 0 14px;font-size:14px}
.hoja{width:100%;display:block;background:#fff;box-shadow:0 2px 10px rgba(10,12,40,.12);border-radius:2px}
a.boton{display:inline-block;margin-top:16px;padding:10px 16px;border-radius:8px;background:${EMPRESA.colores.boton};color:#fff;text-decoration:none;font-weight:600}</style>
</head><body><header><img src="${EMPRESA.logoClaro}" alt="${EMPRESA.nombreCompleto}"></header><main>
<h1>❤️ ${html(titulo)}</h1><p>${quien ? `${html(quien)} · ` : ''}${html(new Date(g.created_at).toLocaleDateString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' }))}</p>
${img ? `<img class="hoja" src="${html(img)}" alt="Página ${g.pagina}">` : ''}
<a class="boton" href="${html(`${base}#pagina-${g.pagina}`)}">Ver el catálogo en esa página</a></main></body></html>`;
  return new Response(pagina, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' } });
});

// ---------- Cron ----------
// Cierra las visitas con más de 30 minutos sin señales (la fase 2 avisa al comercial al cerrarse).
// Después, el evento «vio documento» en la ficha de las que terminaron (documentosDerivar.ts).
export async function cerrarVisitas(env: Env) {
  const limite = new Date(Date.now() - VISITA_MS).toISOString();
  const r = await env.DB.prepare('UPDATE document_sessions SET cerrada = 1 WHERE cerrada = 0 AND ultima_senal < ?').bind(limite).run();
  const notas = await notasDeVisitas(env);
  const seguimiento = await revisarSeguimientos(env);
  return { cerradas: r.meta.changes ?? 0, notas, seguimiento };
}
