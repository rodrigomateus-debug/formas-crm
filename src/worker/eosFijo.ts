import { Hono } from 'hono';
import type { Ctx, Env, User } from './env';
import { HttpError, now } from './env';
import { esMarketing, esOperaciones, esVentas } from './alcance';
import { esSuperadmin } from './auth';
import { guardar } from './eosCambios';
import { cuerpo, deEllos, entrar, filaDe, hay, numero, opcional, texto, type Cuerpo, type Entrada } from './eosEquipos';
import { MENU } from './menu';
import { debajo, puedeDepender, type Nodo } from '../eosDiagrama';
import { linkSano } from '../eosLinks';
import { AREAS, diaAr, instanteAr, trimestreDe, type Area } from '../eosReglas';

// EOS, lo que cambia poco (docs/EOS.md): Responsables, la Visión y The Formas Way de cada equipo.
//
// Lo ve y lo cambia quien participa de ese equipo, y nadie más (`entrar`). Un proceso lo cambia su responsable o quien lidera; si
// no tiene responsable, cualquiera que participe.
//
// Responsables: primero la función y después la persona. Cada función es de una sola persona, que puede ser un usuario del Hub o
// un nombre, y depende de otra como mucho. El diagrama se guarda por una sola ruta (`PUT …/responsables`), entero o nada: arrastrar,
// conectar, quitar y deshacer son el mismo pedido, y ninguno puede dejar una vuelta.

type App = { Bindings: Env; Variables: { ctx: Ctx } };
export const eosFijoApi = new Hono<App>();

const MAX_FUNCIONES = 80, MAX_PROCESOS = 12, MAX_PASOS = 12, MAX_METAS = 10;
interface Funcion extends Nodo { nombre: string; user_id: number | null; persona: string | null; hace: string | null; area: string | null; archivado_at: string | null }
interface Flecha { id: number; de_id: number; a_id: number; texto: string | null }
interface Proceso { id: number; equipo_id: number; nombre: string; duenio_id: number | null; numero_id: number | null; pasos: string; detalle_url: string | null; borrador: number; orden: number }
interface Meta { id: number; equipo_id: number; anio: number; titulo: string }
const renglones = (v: string | null) => (v ? v.split('\n') : []);
const PANTALLAS = MENU.flatMap((g) => g.secciones.map(({ nombre, ruta, ve }) => ({ nombre, ruta, ve })));

export async function fijoDe(env: Env, ctx: Ctx, e: Entrada, ahora = Date.now()) {
  const db = env.DB, id = e.equipo.id, todos = esSuperadmin(env, ctx.user), desde = new Date(instanteAr(trimestreDe(diaAr(ahora)).desde, '00:00')).toISOString();
  const [fun, fle, vis, met, pro, fal, eqs] = await db.batch([
    // `se_fue`: la cubría alguien que ya no usa el Hub. Hay que pasársela a otro.
    db.prepare(`SELECT f.id, f.padre_id, f.nombre, f.user_id, f.persona, f.hace, f.area, f.x, f.y, CASE WHEN f.user_id IS NOT NULL AND (u.id IS NULL OR u.active = 0 OR u.deleted_at IS NOT NULL) THEN 1 ELSE 0 END AS se_fue
      FROM eos_funciones f LEFT JOIN users u ON u.id = f.user_id WHERE f.equipo_id = ? AND f.archivado_at IS NULL ORDER BY f.id`).bind(id),
    db.prepare(`SELECT l.id, l.de_id, l.a_id, l.texto FROM eos_flechas l JOIN eos_funciones a ON a.id = l.de_id AND a.archivado_at IS NULL JOIN eos_funciones b ON b.id = l.a_id AND b.archivado_at IS NULL WHERE l.equipo_id = ? ORDER BY l.id`).bind(id),
    db.prepare('SELECT valores, foco, meta_10, marketing, foto_3 FROM eos_vision WHERE equipo_id = ?').bind(id),
    db.prepare('SELECT id, anio, titulo FROM eos_metas WHERE equipo_id = ? ORDER BY anio, orden, id').bind(id),
    db.prepare('SELECT * FROM eos_procesos WHERE equipo_id = ? AND archivado_at IS NULL ORDER BY orden, id').bind(id),
    db.prepare('SELECT a.proceso_id, a.id, a.titulo FROM eos_asuntos a JOIN eos_procesos p ON p.id = a.proceso_id WHERE p.equipo_id = ? AND a.archivado_at IS NULL AND a.created_at >= ? ORDER BY a.created_at DESC').bind(id, desde),
    // Para Personas: en qué equipos está cada uno. Solo los equipos de quien mira; un superadmin, que es quien los arma, todos.
    db.prepare(`SELECT q.id, q.nombre, q.lider_id, m.user_id FROM eos_equipos q JOIN eos_miembros m ON m.equipo_id = q.id JOIN users u ON u.id = m.user_id AND u.active = 1 AND u.deleted_at IS NULL
      WHERE q.activo = 1 AND (?1 = 1 OR q.id IN (SELECT equipo_id FROM eos_miembros WHERE user_id = ?2)) ORDER BY q.padre_id IS NOT NULL, q.nombre, q.id`).bind(todos ? 1 : 0, ctx.user.id),
  ]);
  const v = vis.results[0] as unknown as Record<'valores' | 'foco' | 'meta_10' | 'marketing' | 'foto_3', string | null> | undefined, fallas = fal.results as Array<{ proceso_id: number; id: number; titulo: string }>;
  const equipos: Array<{ id: number; nombre: string; manda: boolean; miembros: number[] }> = [];
  for (const q of eqs.results as Array<{ id: number; nombre: string; lider_id: number; user_id: number }>) { if (equipos.at(-1)?.id !== q.id) equipos.push({ id: q.id, nombre: q.nombre, manda: todos || q.lider_id === ctx.user.id, miembros: [] }); equipos.at(-1)!.miembros.push(q.user_id); }
  return {
    funciones: (fun.results as unknown as Array<Funcion & { se_fue: number }>).map((f) => ({ ...f, hace: renglones(f.hace), se_fue: !!f.se_fue })),
    flechas: fle.results as unknown as Flecha[],
    vision: v ? { ...v, valores: renglones(v.valores), foto_3: renglones(v.foto_3) } : null,
    metas: met.results as unknown as Array<Omit<Meta, 'equipo_id'>>,
    procesos: (pro.results as unknown as Proceso[]).map((p) => ({
      id: p.id, nombre: p.nombre, duenio_id: p.duenio_id, numero_id: p.numero_id, detalle_url: p.detalle_url, borrador: !!p.borrador,
      // La pantalla del Hub donde se hace cada paso: el link, solo si está en el perfil de quien mira.
      pasos: (JSON.parse(p.pasos) as Array<{ texto: string; ruta: string | null }>).map((x) => { const s = PANTALLAS.find((y) => y.ruta === x.ruta); return { texto: x.texto, ruta: s?.ruta ?? null, pantalla: s?.nombre ?? null, abre: !!s?.ve(ctx.user) }; }),
      fallas: fallas.filter((f) => f.proceso_id === p.id).map((f) => ({ id: f.id, titulo: f.titulo })), edita: editaProceso(ctx, e, p),
    })),
    // `todos`: están todos los equipos, así que quien no figura en ninguno no está en EOS.
    equipos: { todos, lista: equipos },
  };
}
eosFijoApi.get('/eos/equipos/:id/fijo', async (c) => {
  const ctx = c.get('ctx'), e = await entrar(c.env, ctx, Number(c.req.param('id')));
  return c.json({ equipo: { id: e.equipo.id, nombre: e.equipo.nombre }, miembros: e.miembros, ...await fijoDe(c.env, ctx, e), areas: AREAS, pantallas: PANTALLAS.filter((p) => p.ve(ctx.user)).map(({ nombre, ruta }) => ({ nombre, ruta })) });
});

// ---------- Responsables ----------

const lista = (v: unknown, nombre: string, cuantos: number, max: number) => {
  const l = (Array.isArray(v) ? v : typeof v === 'string' ? v.split('\n') : []).map((x) => String(x).trim()).filter(Boolean);
  if (l.length > cuantos) throw new HttpError(400, `${nombre}: hasta ${cuantos} renglones.`);
  return l.length ? l.map((x) => texto(x, nombre, max)).join('\n') : null;
};
const lugar = (v: unknown) => { const n = numero(v, 'Lugar en el diagrama'); if (n != null && Math.abs(n) > 20_000) throw new HttpError(400, 'Ese lugar queda fuera del diagrama.'); return n == null ? null : Math.round(n); };
async function datosFuncion(env: Env, d: Cuerpo) {
  const set: Cuerpo = {};
  if (hay(d, 'nombre')) set.nombre = texto(d.nombre, 'el nombre de la función', 60);
  if (hay(d, 'hace')) set.hace = lista(d.hace, 'por qué responde', 10, 160);
  if (hay(d, 'area')) { if (d.area && !AREAS.some(([k]) => k === d.area)) throw new HttpError(400, `Área: ${AREAS.map(([k]) => k).join(', ')}, o vacía.`); set.area = d.area || null; }
  if (hay(d, 'x') || hay(d, 'y')) { set.x = lugar(d.x); set.y = lugar(d.y); if ((set.x == null) !== (set.y == null)) throw new HttpError(400, 'El lugar va con los dos números, x e y.'); }
  // De una persona sola: un usuario del Hub, participe o no de este equipo, o el nombre de quien no lo usa.
  if (hay(d, 'user_id') || hay(d, 'persona')) {
    const u = numero(d.user_id, 'Persona');
    if (u && !(await env.DB.prepare('SELECT 1 FROM users WHERE id = ? AND active = 1 AND deleted_at IS NULL').bind(u).first())) throw new HttpError(400, 'Esa persona no usa el Hub. Poné su nombre.');
    set.user_id = u || null; set.persona = u ? null : opcional(d.persona, 'el nombre de la persona', 60);
  }
  return set;
}
// Deja el diagrama como lo piden. `funciones`: las que cambian, con lo que cambia; sin id es una nueva, y con «archivada» sale o
// vuelve. Al cambiar de quién depende, ella y las de abajo vuelven a acomodarse solas, salvo que digan dónde van.
async function guardarDiagrama(env: Env, ctx: Ctx, e: Entrada, d: Cuerpo) {
  const db = env.DB, equipoId = e.equipo.id, at = now(), pedidas = (Array.isArray(d.funciones) ? d.funciones : []) as Cuerpo[], poner = (Array.isArray(d.flechas) ? d.flechas : []) as Cuerpo[], sacar = (Array.isArray(d.sacar_flechas) ? d.sacar_flechas : []).map(Number);
  if (pedidas.length + poner.length + sacar.length > 200) throw new HttpError(400, 'Son demasiados cambios juntos.');
  const todas = (await db.prepare('SELECT * FROM eos_funciones WHERE equipo_id = ?').bind(equipoId).all<Funcion>()).results.map((f) => ({ ...f }));
  const st: D1PreparedStatement[] = [], nuevas: Cuerpo[] = [], van = new Map<number, Cuerpo>(), hechas: string[] = [];
  const cambiar = (id: number, set: Cuerpo) => { van.set(id, { ...van.get(id), ...set }); Object.assign(todas.find((f) => f.id === id)!, set); };
  const vivas = () => todas.filter((f) => !f.archivado_at);
  for (const p of pedidas) {
    const set = await datosFuncion(env, p);
    if (!p.id) { nuevas.push({ ...set, nombre: texto(p.nombre, 'el nombre de la función', 60), padre_id: numero(p.padre_id, 'De quién depende') || null }); continue; }
    const f = todas.find((x) => x.id === Number(p.id));
    if (!f) throw new HttpError(404, 'No existe esa función en este equipo.');
    hechas.push(f.nombre);
    if (hay(p, 'archivada')) set.archivado_at = p.archivada ? f.archivado_at ?? at : null;
    if (hay(p, 'padre_id')) {
      const padre = numero(p.padre_id, 'De quién depende') || null;
      if (padre !== f.padre_id) { set.padre_id = padre; for (const x of [f.id, ...debajo(vivas(), f.id)]) cambiar(x, { x: null, y: null }); }
    }
    cambiar(f.id, { ...set, ...(hay(p, 'x') ? { x: set.x, y: set.y } : {}) });
    // Si sale, lo que tenía debajo pasa a la de arriba.
    if (p.archivada) for (const h of vivas().filter((x) => x.padre_id === f.id)) { for (const x of [h.id, ...debajo(vivas(), h.id)]) cambiar(x, { x: null, y: null }); cambiar(h.id, { padre_id: f.padre_id }); }
  }
  const quedan = vivas();
  for (const f of quedan) {
    if (f.padre_id == null) continue;
    if (!quedan.some((x) => x.id === f.padre_id)) { if (van.has(f.id) && hay(van.get(f.id)!, 'padre_id')) throw new HttpError(400, 'La función de la que depende no está en este equipo.'); continue; }
    if (!puedeDepender(quedan, f.id, f.padre_id)) throw new HttpError(400, 'No puede depender de una función que está debajo.');
  }
  for (const n of nuevas) if (n.padre_id && !quedan.some((x) => x.id === n.padre_id)) throw new HttpError(400, 'La función de la que depende no está en este equipo.');
  if (quedan.length + nuevas.length > MAX_FUNCIONES) throw new HttpError(400, `Un equipo tiene hasta ${MAX_FUNCIONES} funciones.`);
  for (const [id, set] of van) { const k = Object.keys(set); if (k.length) st.push(db.prepare(`UPDATE eos_funciones SET ${k.map((x) => `${x} = ?`).join(', ')} WHERE id = ? AND equipo_id = ?`).bind(...k.map((x) => set[x]), id, equipoId)); }
  if (sacar.length) st.push(db.prepare('DELETE FROM eos_flechas WHERE equipo_id = ? AND id IN (SELECT value FROM json_each(?))').bind(equipoId, JSON.stringify(sacar)));
  for (const l of poner) {
    const de = Number(l.de_id), a = Number(l.a_id);
    if (de === a || ![de, a].every((x) => quedan.some((f) => f.id === x))) throw new HttpError(400, 'Una flecha va entre dos funciones distintas de este equipo.');
    st.push(db.prepare('INSERT INTO eos_flechas (equipo_id, de_id, a_id, texto) VALUES (?, ?, ?, ?) ON CONFLICT(de_id, a_id) DO UPDATE SET texto = excluded.texto').bind(equipoId, de, a, opcional(l.texto, 'qué le pasa o le pide', 120)));
    hechas.push(`${todas.find((f) => f.id === de)!.nombre} con ${todas.find((f) => f.id === a)!.nombre}`);
  }
  for (const n of nuevas) { const s: Cuerpo = { ...n, equipo_id: equipoId, created_at: at }, k = Object.keys(s); st.push(db.prepare(`INSERT INTO eos_funciones (${k.join(', ')}) VALUES (${k.map(() => '?').join(', ')}) RETURNING id`).bind(...k.map((x) => s[x]))); }
  if (!st.length) throw new HttpError(400, 'No hay nada para cambiar.');
  const { res } = await guardar(db, ctx, equipoId, st, { que: nuevas.length ? 'crear' : pedidas.some((p) => p.archivada) ? 'sacar' : 'cambiar', cosa: 'funcion', cosa_id: Number(pedidas[0]?.id) || 0, detalle: [...hechas, ...nuevas.map((n) => String(n.nombre))].join(', ').slice(0, 300) || null });
  return { ok: true, ids: nuevas.map((_, i) => Number((res[st.length - nuevas.length + i].results[0] as { id: number }).id)) };
}
eosFijoApi.put('/eos/equipos/:id/responsables', async (c) => {
  const ctx = c.get('ctx'), e = await entrar(c.env, ctx, Number(c.req.param('id')));
  return c.json(await guardarDiagrama(c.env, ctx, e, await cuerpo(c)));
});

// ---------- La Visión ----------

eosFijoApi.put('/eos/equipos/:id/vision', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), db = c.env.DB, e = await entrar(c.env, ctx, Number(c.req.param('id'))), set: Cuerpo = {};
  if (hay(d, 'valores')) set.valores = lista(d.valores, 'los valores', 8, 120);
  if (hay(d, 'foco')) set.foco = opcional(d.foco, 'el foco', 400);
  if (hay(d, 'meta_10')) set.meta_10 = opcional(d.meta_10, 'la meta a 10 años', 400);
  if (hay(d, 'marketing')) set.marketing = opcional(d.marketing, 'la estrategia de marketing', 1200);
  if (hay(d, 'foto_3')) set.foto_3 = lista(d.foto_3, 'la foto a 3 años', 15, 200);
  const k = Object.keys(set);
  if (!k.length) throw new HttpError(400, 'No hay nada para cambiar.');
  await guardar(db, ctx, e.equipo.id, [db.prepare(`INSERT INTO eos_vision (equipo_id, updated_by, updated_at, ${k.join(', ')}) VALUES (?, ?, ?, ${k.map(() => '?').join(', ')}) ON CONFLICT(equipo_id) DO UPDATE SET updated_by = excluded.updated_by, updated_at = excluded.updated_at, ${k.map((x) => `${x} = excluded.${x}`).join(', ')}`)
    .bind(e.equipo.id, ctx.user.id, now(), ...k.map((x) => set[x]))], { que: 'cambiar', cosa: 'vision', cosa_id: e.equipo.id, detalle: k.join(', ') });
  return c.json({ ok: true });
});
// Las metas de cada año, que son el plan. Las rocas dicen a cuál responden (`meta_id`).
const anioDe = (v: unknown) => { const n = Number(v ?? diaAr(Date.now()).slice(0, 4)); if (!Number.isInteger(n) || n < 2020 || n > 2100) throw new HttpError(400, 'Año: por ejemplo 2027.'); return n; };
eosFijoApi.post('/eos/equipos/:id/metas', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), db = c.env.DB, e = await entrar(c.env, ctx, Number(c.req.param('id'))), titulo = texto(d.titulo, 'la meta', 160), anio = anioDe(d.anio);
  const { n, o } = (await db.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(orden), 0) AS o FROM eos_metas WHERE equipo_id = ? AND anio = ?').bind(e.equipo.id, anio).first<{ n: number; o: number }>())!;
  if (n >= MAX_METAS) throw new HttpError(400, `Hasta ${MAX_METAS} metas por año.`);
  const { id } = await guardar(db, ctx, e.equipo.id, [db.prepare('INSERT INTO eos_metas (equipo_id, anio, titulo, orden) VALUES (?, ?, ?, ?)').bind(e.equipo.id, anio, titulo, o + 1)], { que: 'crear', cosa: 'meta', detalle: titulo });
  return c.json({ ok: true, id });
});
eosFijoApi.patch('/eos/metas/:id', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), { fila } = await filaDe<Meta>(c.env, ctx, 'eos_metas', c.req.param('id'), 'esa meta'), titulo = hay(d, 'titulo') ? texto(d.titulo, 'la meta', 160) : fila.titulo, anio = hay(d, 'anio') ? anioDe(d.anio) : fila.anio;
  await guardar(c.env.DB, ctx, fila.equipo_id, [c.env.DB.prepare('UPDATE eos_metas SET titulo = ?, anio = ? WHERE id = ?').bind(titulo, anio, fila.id)], { que: 'cambiar', cosa: 'meta', cosa_id: fila.id, detalle: titulo });
  return c.json({ ok: true, id: fila.id });
});
eosFijoApi.delete('/eos/metas/:id', async (c) => {
  const ctx = c.get('ctx'), { fila } = await filaDe<Meta>(c.env, ctx, 'eos_metas', c.req.param('id'), 'esa meta');
  await guardar(c.env.DB, ctx, fila.equipo_id, [c.env.DB.prepare('UPDATE eos_rocas SET meta_id = NULL WHERE meta_id = ?').bind(fila.id), c.env.DB.prepare('DELETE FROM eos_metas WHERE id = ?').bind(fila.id)], { que: 'borrar', cosa: 'meta', cosa_id: fila.id, detalle: fila.titulo });
  return c.json({ ok: true, id: fila.id });
});

// ---------- The Formas Way ----------

const editaProceso = (ctx: Ctx, e: Entrada, p: Pick<Proceso, 'duenio_id'>) => e.manda || p.duenio_id == null || p.duenio_id === ctx.user.id;
async function datosProceso(env: Env, e: Entrada, d: Cuerpo) {
  const set: Cuerpo = {};
  if (hay(d, 'nombre')) set.nombre = texto(d.nombre, 'el nombre del proceso', 60);
  if (hay(d, 'duenio_id')) set.duenio_id = deEllos(e, d.duenio_id, 'El responsable');
  if (hay(d, 'numero_id')) {
    const n = numero(d.numero_id, 'Número') || null;
    if (n && !(await env.DB.prepare('SELECT 1 FROM eos_numeros WHERE id = ? AND equipo_id = ? AND archivado_at IS NULL').bind(n, e.equipo.id).first())) throw new HttpError(400, 'Ese número no está en el tablero del equipo.');
    set.numero_id = n;
  }
  if (hay(d, 'detalle_url')) {
    const u = d.detalle_url ? linkSano(d.detalle_url) : null;
    if (d.detalle_url && !u) throw new HttpError(400, 'El link al detalle tiene que empezar con https://');
    set.detalle_url = u;
  }
  if (hay(d, 'borrador')) set.borrador = d.borrador ? 1 : 0;
  if (hay(d, 'orden')) set.orden = numero(d.orden, 'Orden') ?? 0;
  if (hay(d, 'pasos')) {
    const ps = (Array.isArray(d.pasos) ? d.pasos : []).map((p) => (typeof p === 'string' ? { texto: p } : p) as Cuerpo).filter((p) => String(p.texto ?? '').trim());
    if (ps.length > MAX_PASOS) throw new HttpError(400, `Hasta ${MAX_PASOS} pasos: solo los que no se pueden saltear.`);
    set.pasos = JSON.stringify(ps.map((p) => {
      if (p.ruta && !PANTALLAS.some((s) => s.ruta === p.ruta)) throw new HttpError(400, `«${p.ruta}» no es una pantalla del Hub. Son: ${PANTALLAS.map((s) => s.ruta).join(', ')}.`);
      return { texto: texto(p.texto, 'el paso', 200), ruta: p.ruta || null };
    }));
  }
  return set;
}
eosFijoApi.post('/eos/equipos/:id/procesos', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), db = c.env.DB, e = await entrar(c.env, ctx, Number(c.req.param('id')));
  const set = { nombre: texto(d.nombre, 'el nombre del proceso', 60), ...await datosProceso(c.env, e, d) } as Cuerpo;
  const { n, o } = (await db.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(orden), 0) AS o FROM eos_procesos WHERE equipo_id = ? AND archivado_at IS NULL').bind(e.equipo.id).first<{ n: number; o: number }>())!;
  if (n >= MAX_PROCESOS) throw new HttpError(400, `Hasta ${MAX_PROCESOS} procesos: son los clave, no todos.`);
  if (!hay(d, 'orden')) set.orden = o + 1;
  const k = Object.keys(set);
  const { id } = await guardar(db, ctx, e.equipo.id, [db.prepare(`INSERT INTO eos_procesos (equipo_id, created_at, ${k.join(', ')}) VALUES (?, ?, ${k.map(() => '?').join(', ')})`).bind(e.equipo.id, now(), ...k.map((x) => set[x]))], { que: 'crear', cosa: 'proceso', detalle: String(set.nombre) });
  return c.json({ ok: true, id });
});
const suProceso = async (env: Env, ctx: Ctx, id: string) => {
  const r = await filaDe<Proceso>(env, ctx, 'eos_procesos', id, 'ese proceso');
  if (!editaProceso(ctx, r.e, r.fila)) throw new HttpError(403, 'Lo cambia su responsable o quien lidera el equipo.');
  return r;
};
eosFijoApi.patch('/eos/procesos/:id', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), { fila, e } = await suProceso(c.env, ctx, c.req.param('id')), set = await datosProceso(c.env, e, d), k = Object.keys(set);
  if (!k.length) throw new HttpError(400, 'No hay nada para cambiar.');
  await guardar(c.env.DB, ctx, fila.equipo_id, [c.env.DB.prepare(`UPDATE eos_procesos SET ${k.map((x) => `${x} = ?`).join(', ')} WHERE id = ?`).bind(...k.map((x) => set[x]), fila.id)], { que: 'cambiar', cosa: 'proceso', cosa_id: fila.id, detalle: fila.nombre });
  return c.json({ ok: true, id: fila.id });
});
eosFijoApi.delete('/eos/procesos/:id', async (c) => {
  const ctx = c.get('ctx'), { fila } = await suProceso(c.env, ctx, c.req.param('id'));
  await guardar(c.env.DB, ctx, fila.equipo_id, [c.env.DB.prepare('UPDATE eos_procesos SET archivado_at = ? WHERE id = ?').bind(now(), fila.id)], { que: 'borrar', cosa: 'proceso', cosa_id: fila.id, detalle: fila.nombre });
  return c.json({ ok: true, id: fila.id });
});

// ---------- El Inicio de cada uno ----------

// Qué números ve primero en su Inicio: los de su función y, si no tiene o no dice el área, los de su perfil. Solo ordena: los
// números salen siempre de los tableros de sus equipos.
export const areaDe = (u: User): Area => (u.direccion ? 'direccion' : esMarketing(u) ? 'marketing' : esOperaciones(u) ? 'produccion' : esVentas(u) ? 'ventas' : 'administracion');
// Los que eligió en un equipo; vacío, los que le tocan.
eosFijoApi.put('/eos/equipos/:id/inicio', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), db = c.env.DB, e = await entrar(c.env, ctx, Number(c.req.param('id')));
  const ids = d.numeros == null ? null : [...new Set((Array.isArray(d.numeros) ? d.numeros : []).map(Number))];
  if (ids) {
    const estan = (await db.prepare('SELECT id FROM eos_numeros WHERE equipo_id = ? AND archivado_at IS NULL').bind(e.equipo.id).all<{ id: number }>()).results.map((n) => n.id);
    if (ids.some((x) => !estan.includes(x))) throw new HttpError(400, 'Ese número no está en el tablero del equipo.');
  }
  // Es de cada uno: no cambia nada del equipo, así que no va a su historial.
  await db.prepare('UPDATE eos_miembros SET inicio = ? WHERE equipo_id = ? AND user_id = ?').bind(ids && JSON.stringify(ids), e.equipo.id, ctx.user.id).run();
  return c.json({ ok: true });
});
