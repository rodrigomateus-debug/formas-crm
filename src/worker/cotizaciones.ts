import { Hono } from 'hono';
import type { Ctx, Env, User } from './env';
import { HttpError, now } from './env';
import { canWrite, dominiosFormas, requireRole, sha256 } from './auth';
import { assertVisible, esOperaciones, ladoComercial, propiosSql } from './alcance';
import { createActivity, linkActivity, unlinkActivity, updateActivity } from './activities';
import { tienePedidos } from './montos';
import { getRow, updateRecord, type RecordRow } from './records';
import { Meta } from './meta';
import { assertDealVisible } from './pipelines';
import { sugerencias } from './cotizacionesSugerencias';
import { DatoMalo, montoElegido, paraHuella, rangoDe, type CotizacionStp, type Elegido, type ProductoCot } from './cotizacionesCalc';

// Las cotizaciones que las comerciales hacen en formas.shop (STP), en los negocios del Hub. STP las manda solas (stp.ts,
// docs/STP-API.md) con el número de negocio que eligió la comercial. Reglas:
// - Una sola por id de STP: si se vuelve a mandar igual no pasa nada; si cambió, es la versión siguiente de la misma.
// - Al llegar a un negocio: queda la nota con el link en la línea de tiempo y «Cotización adjuntada al negocio» en Sí. No
//   mueve la etapa ni toca el monto: una cotización lleva opciones que no se suman. La comercial marca cuáles valen y ese
//   es el monto del negocio.
// - El PDF que se genera en la tienda llega aparte y queda guardado, uno por versión.
// - Sin negocio (o con uno que no es suyo): se guarda igual y le avisa a la comercial para que lo elija.

export interface CotizacionRow {
  id: number; stp_id: string; numero: string; deal_id: number | null; negocio_stp: number | null; owner_id: number | null; comercial_mail: string;
  cliente: string | null; link: string; link_pdf: string | null; moneda: string; productos: string; estado: string;
  version: number; aplicada: number; elegido: string | null; huella: string; stp_at: string | null; descartada: number; recibida_at: string; actualizada_at: string;
}

const SUFIJO_NOTA = (id: number) => `cotizacion:${id}`;

// ---------- De quién es ----------

// El usuario del Hub de un mail de STP: el que eligió un administrador; si no, el mismo mail; si no, la misma persona en el
// otro dominio de Formas (ana@formas.ar y ana@formaspublicitarias.com), si es una sola.
export async function comercialDe(env: Env, mail: string): Promise<User | null> {
  const db = env.DB, m = mail.trim().toLowerCase();
  const elegido = await db.prepare('SELECT u.* FROM stp_mails s JOIN users u ON u.id = s.user_id WHERE s.mail = ? AND u.active = 1 AND u.deleted_at IS NULL').bind(m).first<User>();
  if (elegido) return elegido;
  const igual = await db.prepare('SELECT * FROM users WHERE email = ? AND active = 1 AND deleted_at IS NULL').bind(m).first<User>();
  if (igual) return igual;
  const [parte, dominio] = m.split('@');
  const dominios = dominiosFormas(env);
  if (!dominio || !dominios.includes(dominio)) return null;
  const { results } = await db.prepare('SELECT * FROM users WHERE email IN (SELECT value FROM json_each(?)) AND active = 1 AND deleted_at IS NULL LIMIT 2')
    .bind(JSON.stringify(dominios.map((d) => `${parte}@${d}`))).all<User>();
  return results.length === 1 ? results[0] : null;
}

// El negocio, si es de ella (o de quienes atiende, o de su equipo si es gerenta). Si se combinó con otro, el que quedó.
async function negocioDe(db: D1Database, user: User, id: number): Promise<RecordRow | null> {
  let row: RecordRow | null = null;
  for (let i = 0, buscar: number | null = id; i < 4 && buscar; i++) {
    row = await db.prepare("SELECT * FROM records WHERE id = ? AND object_type = 'deal'").bind(buscar).first<RecordRow>();
    if (!row?.archived) break;
    buscar = (row as RecordRow & { merged_into?: number | null }).merged_into ?? null;
  }
  if (!row || row.archived || row.owner_id == null) return null;
  return (await db.prepare(`SELECT 1 FROM users WHERE id = ? AND id IN ${propiosSql(user)}`).bind(row.owner_id).first()) ? row : null;
}

// El negocio que se le contesta a STP: uno archivado no cuenta (en el Hub, la cotización figura sin negocio).
const vivo = async (db: D1Database, id: number | null) =>
  (id == null ? null : (await db.prepare('SELECT id FROM records WHERE id = ? AND archived = 0').bind(id).first<{ id: number }>())?.id ?? null);

// ---------- Lo que llega ----------

export type Resultado = 'creada' | 'actualizada' | 'sin_cambios' | 'mas_vieja';

export async function recibirCotizacion(env: Env, c: CotizacionStp): Promise<{ resultado: Resultado; version: number; negocio: number | null }> {
  const db = env.DB;
  const user = await comercialDe(env, c.comercial);
  const huella = await sha256(paraHuella(c));
  const productos = JSON.stringify(c.productos);
  // Dos envíos a la vez de la misma: el segundo encuentra lo que guardó el primero y vuelve a mirar.
  for (let i = 0; i < 4; i++) {
    const ts = now();
    const ya = await db.prepare('SELECT * FROM cotizaciones WHERE stp_id = ?').bind(c.id).first<CotizacionRow>();
    if (!ya) {
      const deal = user && c.negocio ? (await negocioDe(db, user, c.negocio))?.id ?? null : null;
      const r = await db.prepare(`INSERT INTO cotizaciones (stp_id, numero, deal_id, negocio_stp, owner_id, comercial_mail, cliente, link, link_pdf, moneda,
          productos, estado, huella, stp_at, recibida_at, actualizada_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(stp_id) DO NOTHING RETURNING id`)
        .bind(c.id, c.numero, deal, c.negocio, user?.id ?? null, c.comercial, c.cliente, c.link, c.link_pdf, c.moneda, productos, c.estado, huella, c.actualizada, ts, ts).first<{ id: number }>();
      if (!r) continue;
      await aplicar(env, r.id);
      return { resultado: 'creada', version: 1, negocio: deal };
    }
    if (c.actualizada && ya.stp_at && c.actualizada < ya.stp_at) return { resultado: 'mas_vieja', version: ya.version, negocio: await vivo(db, ya.deal_id) };
    // El negocio cambia solo si STP mandó otro distinto del último que había mandado: si la comercial lo eligió o lo corrigió
    // en el Hub, reenviar la cotización no lo deshace. Mandarla sin negocio tampoco la saca del que tiene.
    const otro = c.negocio && c.negocio !== ya.negocio_stp;
    const duenio = user?.id ?? ya.owner_id;
    const nuevo = c.negocio && (otro || (!ya.deal_id && !ya.owner_id)) && user ? (await negocioDe(db, user, c.negocio))?.id ?? null : null;
    const deal = nuevo ?? ya.deal_id;
    const cambio = ya.huella !== huella;
    if (!cambio && deal === ya.deal_id && !otro && duenio === ya.owner_id) {
      if (ya.aplicada < ya.version) await aplicar(env, ya.id);
      return { resultado: 'sin_cambios', version: ya.version, negocio: await vivo(db, ya.deal_id) };
    }
    const version = ya.version + (cambio ? 1 : 0);
    // Lo elegido como monto vale para esos productos, en esa moneda y en ese negocio. Una descartada que ahora trae negocio, vuelve.
    const upd = db.prepare(`UPDATE cotizaciones SET numero = ?, deal_id = ?, negocio_stp = COALESCE(?, negocio_stp), owner_id = ?, comercial_mail = ?, cliente = ?, link = ?,
        link_pdf = ?, moneda = ?, elegido = CASE WHEN productos = ? AND ? THEN elegido END, descartada = CASE WHEN ? THEN 0 ELSE descartada END, productos = ?, estado = ?, version = ?, aplicada = ?, huella = ?, stp_at = COALESCE(?, stp_at), actualizada_at = ?
        WHERE id = ? AND version = ? AND huella = ? RETURNING id`)
      .bind(c.numero, deal, c.negocio, duenio, c.comercial, c.cliente, c.link, c.link_pdf, c.moneda, productos, c.moneda === ya.moneda && deal === ya.deal_id ? 1 : 0, deal ? 1 : 0, productos, c.estado, version, ya.version - 1, huella, c.actualizada, ts,
        ya.id, ya.version, ya.huella);
    const vieja = db.prepare('INSERT OR IGNORE INTO cotizacion_versiones (cotizacion_id, version, link, productos, recibida_at) VALUES (?, ?, ?, ?, ?)')
      .bind(ya.id, ya.version, ya.link, ya.productos, ya.actualizada_at);
    const res = await db.batch(cambio ? [vieja, upd] : [upd]);
    if (!res[res.length - 1].results.length) continue;
    await aplicar(env, ya.id);
    return { resultado: cambio ? 'actualizada' : 'sin_cambios', version, negocio: await vivo(db, deal) };
  }
  throw new HttpError(409, 'La misma cotización está entrando varias veces a la vez.');
}

const plata = (n: number, moneda: string) => `${moneda === 'USD' ? 'US$' : '$'} ${new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 }).format(n)}`;

function textoNota(c: CotizacionRow) {
  const ps = JSON.parse(c.productos) as ProductoCot[];
  return [
    `Cotización N° ${c.numero} de formas.shop`,
    ...(c.estado === 'anulada' ? ['Anulada en formas.shop.'] : c.version > 1 ? [`Versión ${c.version}`] : []),
    ...ps.slice(0, 15).map((p) => `• ${p.nombre}: ${p.opciones.map((o) => `${o.cantidad} u. a ${plata(o.precio_unitario, c.moneda)} + IVA`).join(' · ')}`),
    ...(ps.length > 15 ? [`• y ${ps.length - 15} productos más`] : []),
    c.link,
  ].join('\n');
}

// Pasa la cotización a su negocio. Se puede repetir sin duplicar nada (la nota es una sola): si se cortó a la mitad, el
// reenvío de STP la termina. La nota sale de cualquier otro negocio en el que haya quedado, sin depender de saber en cuál estaba.
// `actor`: quien lo hizo en el Hub (a esa persona no hace falta avisarle).
export async function aplicar(env: Env, id: number, actor?: Ctx) {
  const db = env.DB;
  const c = await db.prepare('SELECT * FROM cotizaciones WHERE id = ?').bind(id).first<CotizacionRow>();
  if (!c) return;
  const nota = await db.prepare("SELECT id FROM activities WHERE type = 'note' AND external_id = ?").bind(SUFIJO_NOTA(id)).first<{ id: number }>();
  const user = c.owner_id == null ? null : await db.prepare('SELECT * FROM users WHERE id = ?').bind(c.owner_id).first<User>();
  if (nota) {
    const { results } = await db.prepare("SELECT record_id FROM activity_links WHERE activity_id = ? AND object_type = 'deal' AND record_id IS NOT ?").bind(nota.id, c.deal_id).all<{ record_id: number }>();
    for (const otro of results) await unlinkActivity(db, nota.id, otro.record_id);
  }
  const negocio = await vivo(db, c.deal_id);
  if (negocio && user) {
    const ctx: Ctx = actor ?? { user, source: 'stp', sourceDetail: 'formas.shop' };
    const deal = await getRow(db, negocio, 'deal');
    const subject = `Cotización N° ${c.numero} de formas.shop`, body = textoNota(c);
    if (nota) {
      await updateActivity(db, ctx, nota.id, { subject, body, archived: false });
      await linkActivity(db, nota.id, [deal.id]);
    } else await createActivity(db, ctx, { type: 'note', subject, body, owner_id: user.id, external_id: SUFIJO_NOTA(id), links: [deal.id], link_primary_company: false })
      // Dos envíos a la vez: la otra ya la creó (la nota es única por cotización).
      .catch((e) => { if (!/UNIQUE/.test((e as Error).message)) throw e; });
    if (c.estado === 'vigente') {
      const p = JSON.parse(deal.props) as Record<string, unknown>;
      if (String(p.cotizacion_adjuntada_al_negocio) !== 'true') await updateRecord(db, ctx, 'deal', deal.id, { cotizacion_adjuntada_al_negocio: true }, { strict: false });
    }
  } else if (c.estado === 'vigente' && !c.descartada && !actor) await avisarSinNegocio(db, c);
  // Resuelta (con negocio, descartada o anulada): su aviso de la campanita queda leído solo.
  if (c.owner_id != null && ((negocio && user) || c.descartada || c.estado !== 'vigente')) {
    await db.prepare(`UPDATE avisos SET leido_at = ?1 WHERE user_id = ?2 AND kind = 'cotizacion_sin_negocio' AND leido_at IS NULL AND (detalle = ?3 OR substr(detalle, 1, length(?3) + 3) = ?3 || ' · ')`)
      .bind(now(), c.owner_id, `N° ${c.numero}`).run();
  }
  await db.prepare('UPDATE cotizaciones SET aplicada = ? WHERE id = ? AND version = ?').bind(c.version, id, c.version).run();
}

// En la campanita, una vez por cotización (sin mail: `sent_at` ya puesto). Sin comercial reconocida, a los administradores.
async function avisarSinNegocio(db: D1Database, c: CotizacionRow) {
  const kind = c.owner_id ? 'cotizacion_sin_negocio' : 'cotizacion_sin_comercial';
  const detalle = c.owner_id ? `N° ${c.numero}${c.cliente ? ` · ${c.cliente}` : ''}` : c.comercial_mail;
  const ts = now();
  await db.prepare(`INSERT INTO avisos (user_id, kind, detalle, sent_at) SELECT u.id, ?1, ?2, ?3 FROM users u
      WHERE ${c.owner_id ? 'u.id = ?4' : "u.role = 'admin' AND u.active = 1 AND u.deleted_at IS NULL AND ?4 IS NULL"}
      AND NOT EXISTS (SELECT 1 FROM avisos v WHERE v.user_id = u.id AND v.kind = ?1 AND v.detalle = ?2)`)
    .bind(kind, detalle, ts, c.owner_id).run();
}

// ---------- Pantalla y conector ----------

type App = { Bindings: Env; Variables: { ctx: Ctx } };
export const cotizacionesApi = new Hono<App>();

type Fila = CotizacionRow & { deal_name: string | null };
type Version = { cotizacion_id: number; version: number; link: string; productos: string; recibida_at: string };
type Pdf = { id: number; cotizacion_id: number; version: number; size: number; recibido_at: string };
const mostrar = (c: Fila, versiones: Version[] = [], pdfs: Pdf[] = []) => {
  const productos = JSON.parse(c.productos) as ProductoCot[];
  const pdf = (version: number) => { const p = pdfs.find((x) => x.cotizacion_id === c.id && x.version === version); return p ? { url: `/api/cotizaciones/pdf/${p.id}`, size: p.size, recibido_at: p.recibido_at } : null; };
  const elegido = c.elegido ? JSON.parse(c.elegido) as Elegido[] : null;
  return {
    id: c.id, numero: c.numero, cliente: c.cliente, link: c.link, link_pdf: c.link_pdf, pdf: pdf(c.version), moneda: c.moneda, ...rangoDe(productos), productos,
    elegido, monto_elegido: elegido ? montoElegido(productos, elegido).monto : null,
    estado: c.estado, version: c.version, owner_id: c.owner_id, negocio: c.deal_id && c.deal_name != null ? { id: c.deal_id, nombre: c.deal_name } : null,
    recibida_at: c.recibida_at, actualizada_at: c.actualizada_at,
    versiones: versiones.filter((v) => v.cotizacion_id === c.id).map((v) => ({ version: v.version, link: v.link, recibida_at: v.recibida_at, pdf: pdf(v.version), ...rangoDe(JSON.parse(v.productos)) })),
  };
};

export async function negocioVisible(db: D1Database, user: User, id: number) {
  if (esOperaciones(user)) throw new HttpError(403, 'Los negocios no están en tu perfil.');
  const meta = new Meta(db), deal = await getRow(db, id, 'deal');
  await assertDealVisible(meta, user, deal.pipeline_id);
  await assertVisible(db, meta, user, deal);
}

// Cambiar algo de las cotizaciones de un negocio: un administrador, o la comercial en uno suyo.
export async function puedeEnNegocio(db: D1Database, user: User, id: number) {
  sinAcceso(user);
  const deal = user.role === 'admin' ? await getRow(db, id, 'deal') : await negocioDe(db, user, id);
  if (!deal || deal.archived) throw new HttpError(404, 'Ese negocio no existe o no es tuyo.');
  if (user.role !== 'admin') await assertDealVisible(new Meta(db), user, deal.pipeline_id);
}

function sinAcceso(u: User) {
  if (u.role !== 'admin' && !ladoComercial(u)) throw new HttpError(403, 'Las cotizaciones de formas.shop son de los comerciales y los administradores.');
}

// ?negocio=<id>: las de un negocio (quien ve el negocio). ?sin_negocio=1: las que esperan que se les elija uno: las propias
// y las de quienes atiende; un administrador, con todas=1, las de todos.
cotizacionesApi.get('/cotizaciones', async (c) => {
  const { user } = c.get('ctx'), db = c.env.DB;
  const id = Number(c.req.query('negocio'));
  if (id) {
    await negocioVisible(db, user, id);
    const [cs, vs, ps] = await db.batch([
      db.prepare('SELECT c.*, d.name AS deal_name FROM cotizaciones c JOIN records d ON d.id = c.deal_id WHERE c.deal_id = ? ORDER BY c.actualizada_at DESC LIMIT 100').bind(id),
      db.prepare('SELECT v.cotizacion_id, v.version, v.link, v.productos, v.recibida_at FROM cotizaciones c JOIN cotizacion_versiones v ON v.cotizacion_id = c.id WHERE c.deal_id = ? ORDER BY v.version DESC LIMIT 500').bind(id),
      db.prepare('SELECT p.id, p.cotizacion_id, p.version, p.size, p.recibido_at FROM cotizaciones c JOIN cotizacion_pdfs p ON p.cotizacion_id = c.id WHERE c.deal_id = ?').bind(id),
    ]);
    return c.json({ cotizaciones: (cs.results as Fila[]).map((x) => mostrar(x, vs.results as Version[], ps.results as Pdf[])) });
  }
  if (!c.req.query('sin_negocio')) throw new HttpError(400, 'Pasá «negocio» o «sin_negocio=1».');
  sinAcceso(user);
  const todas = user.role === 'admin' && c.req.query('todas') === '1';
  const { results } = await db.prepare(`SELECT c.*, NULL AS deal_name FROM cotizaciones c LEFT JOIN records d ON d.id = c.deal_id AND d.archived = 0
    WHERE d.id IS NULL AND c.descartada = 0 AND c.estado = 'vigente' ${todas ? '' : `AND c.owner_id IN ${propiosSql(user)}`} ORDER BY c.actualizada_at DESC LIMIT 200`).all<Fila>();
  const pdfs = await db.prepare('SELECT id, cotizacion_id, version, size, recibido_at FROM cotizacion_pdfs WHERE cotizacion_id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(results.map((x) => x.id))).all<Pdf>();
  return c.json({ cotizaciones: results.map((x) => mostrar(x, [], pdfs.results)) });
});

const esSuya = async (db: D1Database, user: User, c: { owner_id: number | null } | null) =>
  c?.owner_id != null && !!(await db.prepare(`SELECT 1 FROM users WHERE id = ? AND id IN ${propiosSql(user)}`).bind(c.owner_id).first());

// El PDF: quien ve el negocio; si todavía no tiene, la comercial de la cotización y los administradores.
cotizacionesApi.get('/cotizaciones/pdf/:id', async (c) => {
  const { user } = c.get('ctx'), db = c.env.DB;
  const p = await db.prepare(`SELECT p.r2_key, c.numero, c.owner_id, d.id AS deal_id FROM cotizacion_pdfs p JOIN cotizaciones c ON c.id = p.cotizacion_id
    LEFT JOIN records d ON d.id = c.deal_id WHERE p.id = ?`).bind(Number(c.req.param('id'))).first<{ r2_key: string; numero: string; owner_id: number | null; deal_id: number | null }>();
  if (!p) throw new HttpError(404, 'No existe ese PDF.');
  if (p.deal_id) await negocioVisible(db, user, p.deal_id);
  else if (user.role !== 'admin' && !(await esSuya(db, user, p))) throw new HttpError(404, 'No existe ese PDF.');
  const obj = c.env.DOCUMENTOS ? await c.env.DOCUMENTOS.get(p.r2_key) : null;
  if (!obj) throw new HttpError(404, 'El PDF ya no está.');
  return new Response(obj.body, { headers: { 'content-type': 'application/pdf', 'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(`Cotización ${p.numero}.pdf`)}`,
    'cache-control': 'private, no-cache', 'x-content-type-options': 'nosniff' } });
});

// Para elegirle o crearle un negocio: cómo se llamaría, la empresa y lo que ya está cargado y podría ser lo mismo.
cotizacionesApi.get('/cotizaciones/:id{[0-9]+}/sugerencias', async (c) => {
  const ctx = c.get('ctx'), db = c.env.DB;
  sinAcceso(ctx.user);
  const cot = await filaDe(db, Number(c.req.param('id')));
  if (!cot || !(ctx.user.role === 'admin' || await esSuya(db, ctx.user, cot))) throw new HttpError(404, 'No existe esa cotización o no es tuya.');
  const deal = await vivo(db, cot.deal_id);
  return c.json({ id: cot.id, numero: cot.numero, owner_id: cot.owner_id, estado: cot.estado, negocio: deal ? { id: deal, nombre: cot.deal_name } : null, ...(await sugerencias(db, ctx, cot)) });
});

// {negocio: id | null, descartada: true | false} o {elegido: [{producto, cantidad}]}. Solo quien es dueña de la cotización (o la
// atiende) y en un negocio suyo.
cotizacionesApi.patch('/cotizaciones/:id', async (c) => {
  const ctx = c.get('ctx'), db = c.env.DB, id = Number(c.req.param('id'));
  canWrite(ctx);
  sinAcceso(ctx.user);
  const b = await c.req.json<{ negocio?: number | null; descartada?: boolean; elegido?: unknown }>().catch(() => ({} as { negocio?: number | null; descartada?: boolean; elegido?: unknown }));
  const cot = await db.prepare('SELECT * FROM cotizaciones WHERE id = ?').bind(id).first<CotizacionRow>();
  const admin = ctx.user.role === 'admin';
  if (!cot || !(admin || await esSuya(db, ctx.user, cot))) throw new HttpError(404, 'No existe esa cotización o no es tuya.');
  if (b.elegido !== undefined) {
    if (b.negocio !== undefined || b.descartada !== undefined) throw new HttpError(400, '«elegido» va solo.');
    await elegirMonto(db, ctx, cot, b.elegido);
    return c.json(mostrar((await filaDe(db, id))!));
  }
  if (b.negocio === undefined && b.descartada === undefined) throw new HttpError(400, 'Pasá «negocio», «descartada» o «elegido».');
  let deal = cot.deal_id, descartada = b.descartada === undefined ? cot.descartada : b.descartada ? 1 : 0;
  if (b.negocio !== undefined) {
    if (b.negocio === null) deal = null;
    else {
      if (cot.owner_id == null) throw new HttpError(400, 'Primero elegí de quién es ese mail en Configuración → Integraciones.');
      const row = admin ? await getRow(db, Number(b.negocio), 'deal') : await negocioDe(db, ctx.user, Number(b.negocio));
      if (!row || row.archived) throw new HttpError(400, 'Ese negocio no existe o no es tuyo.');
      if (!admin) await assertDealVisible(new Meta(db), ctx.user, row.pipeline_id);
      deal = row.id;
      descartada = 0;
    }
  }
  if (deal && descartada && !(await vivo(db, deal))) deal = null; // su negocio se archivó: ya figura sin negocio
  if (deal && descartada) throw new HttpError(400, 'Tiene un negocio: sacala del negocio antes de descartarla.');
  await db.prepare('UPDATE cotizaciones SET elegido = CASE WHEN deal_id IS ?1 THEN elegido END, deal_id = ?1, descartada = ?2, aplicada = version - 1 WHERE id = ?3').bind(deal, descartada, id).run();
  // A nombre de quien lo hizo en el Hub: la nota y el historial del negocio lo dicen.
  await aplicar(c.env, id, ctx);
  return c.json(mostrar((await filaDe(db, id))!));
});

const filaDe = (db: D1Database, id: number) =>
  db.prepare('SELECT c.*, d.name AS deal_name FROM cotizaciones c LEFT JOIN records d ON d.id = c.deal_id WHERE c.id = ?').bind(id).first<Fila>();

// Lo que marcó la comercial pasa a ser el monto del negocio. Con varias cotizaciones, vale la última que marcó.
async function elegirMonto(db: D1Database, ctx: Ctx, cot: CotizacionRow, v: unknown) {
  let r: ReturnType<typeof montoElegido>;
  try { r = montoElegido(JSON.parse(cot.productos), v); } catch (e) { throw e instanceof DatoMalo ? new HttpError(400, e.message) : e; }
  const deal = cot.deal_id == null ? null : ctx.user.role === 'admin' ? await getRow(db, cot.deal_id, 'deal') : await negocioDe(db, ctx.user, cot.deal_id);
  if (!deal || deal.archived) throw new HttpError(400, 'La cotización no está en un negocio tuyo.');
  if (ctx.user.role !== 'admin') await assertDealVisible(new Meta(db), ctx.user, deal.pipeline_id);
  if (cot.estado !== 'vigente') throw new HttpError(400, 'Está anulada en formas.shop.');
  if (cot.moneda !== String((JSON.parse(deal.props) as Record<string, unknown>).deal_currency_code || 'ARS')) throw new HttpError(400, 'La cotización y el negocio están en monedas distintas: cargá el monto a mano.');
  if (await tienePedidos(db, deal.id)) throw new HttpError(400, 'El monto de este negocio sale de sus pedidos.');
  await updateRecord(db, ctx, 'deal', deal.id, { amount: r.monto });
  await db.batch([
    db.prepare('UPDATE cotizaciones SET elegido = NULL WHERE deal_id = ? AND id != ?').bind(deal.id, cot.id),
    db.prepare('UPDATE cotizaciones SET elegido = ? WHERE id = ? AND version = ?').bind(JSON.stringify(r.elegido), cot.id, cot.version),
  ]);
}

// ---------- El PDF que manda STP ----------

const MAX_PDFS_POR_DIA = 500;

// Queda en la versión que tiene la cotización en ese momento; si se genera otra vez, reemplaza al de esa versión. null: STP
// todavía no mandó esa cotización.
export async function guardarPdf(env: Env, claveId: number, stpId: string, bytes: Uint8Array<ArrayBuffer>): Promise<{ resultado: 'guardado' | 'reemplazado' | 'sin_cambios'; version: number; negocio: number | null } | null> {
  const db = env.DB;
  if (!env.DOCUMENTOS) throw new Error('Falta el almacenamiento de archivos (R2, binding DOCUMENTOS).');
  const c = await db.prepare('SELECT id, version, deal_id FROM cotizaciones WHERE stp_id = ?').bind(stpId).first<{ id: number; version: number; deal_id: number | null }>();
  if (!c) return null;
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((x) => x.toString(16).padStart(2, '0')).join('');
  const antes = await db.prepare('SELECT r2_key, hash FROM cotizacion_pdfs WHERE cotizacion_id = ? AND version = ?').bind(c.id, c.version).first<{ r2_key: string; hash: string }>();
  if (antes?.hash === hash) return { resultado: 'sin_cambios', version: c.version, negocio: await vivo(db, c.deal_id) };
  // Un tope por día: una clave filtrada no puede llenar el almacenamiento.
  const hoy = await db.prepare('SELECT pdfs FROM stp_uso WHERE dia = ? AND clave_id = ?').bind(diaArg(), claveId).first<{ pdfs: number }>();
  if ((hoy?.pdfs ?? 0) >= MAX_PDFS_POR_DIA) throw new HttpError(429, 'Tope de PDF por día.');
  const key = `cotizaciones/${c.id}/${c.version}-${crypto.randomUUID()}.pdf`;
  await env.DOCUMENTOS.put(key, bytes, { httpMetadata: { contentType: 'application/pdf' } });
  await db.prepare(`INSERT INTO cotizacion_pdfs (cotizacion_id, version, r2_key, size, hash, recibido_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(cotizacion_id, version) DO UPDATE SET r2_key = excluded.r2_key, size = excluded.size, hash = excluded.hash, recibido_at = excluded.recibido_at`)
    .bind(c.id, c.version, key, bytes.length, hash, now()).run();
  if (antes) await env.DOCUMENTOS.delete(antes.r2_key).catch(() => undefined);
  return { resultado: antes ? 'reemplazado' : 'guardado', version: c.version, negocio: await vivo(db, c.deal_id) };
}
export const diaArg = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);

// Un mail de STP es de tal persona. Vale también para las que ya habían llegado: si traían un negocio suyo, van solas. De a
// 20 por pedido (cada una son varias consultas): mientras `quedan`, se llama otra vez igual. Toma también las que se cortaron.
const POR_TANDA = 20;
export async function elegirMail(env: Env, ctx: Ctx, mail: string, userId: number) {
  requireRole(ctx, 'admin');
  const db = env.DB, m = mail.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+$/.test(m)) throw new HttpError(400, 'Falta el mail de STP.');
  const user = await db.prepare('SELECT * FROM users WHERE id = ? AND active = 1 AND deleted_at IS NULL').bind(userId).first<User>();
  if (!user) throw new HttpError(400, 'Elegí una persona activa del Hub.');
  await db.prepare('INSERT INTO stp_mails (mail, user_id, creado_por, creado_at) VALUES (?, ?, ?, ?) ON CONFLICT(mail) DO UPDATE SET user_id = excluded.user_id, creado_por = excluded.creado_por, creado_at = excluded.creado_at')
    .bind(m, userId, ctx.user.id, now()).run();
  const { results } = await db.prepare('SELECT * FROM cotizaciones WHERE comercial_mail = ? AND (owner_id IS NULL OR aplicada < version) ORDER BY id LIMIT ?').bind(m, POR_TANDA).all<CotizacionRow>();
  for (const c of results) {
    if (c.owner_id == null) {
      const deal = c.negocio_stp ? (await negocioDe(db, user, c.negocio_stp))?.id ?? null : null;
      await db.prepare('UPDATE cotizaciones SET owner_id = ?1, deal_id = ?2, descartada = CASE WHEN ?2 IS NULL THEN descartada ELSE 0 END, aplicada = version - 1 WHERE id = ?3 AND owner_id IS NULL').bind(userId, deal, c.id).run();
    }
    await aplicar(env, c.id);
  }
  const q = await db.prepare('SELECT COUNT(*) AS n FROM cotizaciones WHERE comercial_mail = ? AND (owner_id IS NULL OR aplicada < version)').bind(m).first<{ n: number }>();
  return { ok: true, cotizaciones: results.length, quedan: q?.n ?? 0 };
}
