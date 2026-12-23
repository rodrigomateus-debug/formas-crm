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
import { paraHuella, totalDesde, variasCantidades, type CotizacionStp, type ProductoCot } from './cotizacionesCalc';

// Las cotizaciones que las comerciales hacen en formas.shop (STP), en los negocios del Hub. STP las manda solas (stp.ts,
// docs/STP-API.md) con el número de negocio que eligió la comercial. Reglas:
// - Una sola por id de STP: si se vuelve a mandar igual no pasa nada; si cambió, es la versión siguiente de la misma.
// - Al llegar a un negocio: queda la nota con el link en la línea de tiempo, «Cotización adjuntada al negocio» en Sí y el
//   monto, solo si estaba vacío o era el de una versión anterior de esta misma cotización. Nunca pisa un monto cargado por
//   una persona ni el de los pedidos, y no mueve la etapa: eso lo decide la comercial, con un botón.
// - Sin negocio (o con uno que no es suyo): se guarda igual y le avisa a la comercial para que lo elija.

export interface CotizacionRow {
  id: number; stp_id: string; numero: string; deal_id: number | null; negocio_stp: number | null; owner_id: number | null; comercial_mail: string;
  cliente: string | null; link: string; link_pdf: string | null; moneda: string; total: number | null; productos: string; estado: string;
  version: number; aplicada: number; huella: string; stp_at: string | null; descartada: number; recibida_at: string; actualizada_at: string;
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

// ---------- Lo que llega ----------

export type Resultado = 'creada' | 'actualizada' | 'sin_cambios' | 'mas_vieja';

export async function recibirCotizacion(env: Env, c: CotizacionStp): Promise<{ resultado: Resultado; version: number; negocio: number | null }> {
  const db = env.DB;
  const user = await comercialDe(env, c.comercial);
  const huella = await sha256(paraHuella(c));
  const total = totalDesde(c.productos), productos = JSON.stringify(c.productos);
  // Dos envíos a la vez de la misma: el segundo encuentra lo que guardó el primero y vuelve a mirar.
  for (let i = 0; i < 4; i++) {
    const ts = now();
    const ya = await db.prepare('SELECT * FROM cotizaciones WHERE stp_id = ?').bind(c.id).first<CotizacionRow>();
    if (!ya) {
      const deal = user && c.negocio ? (await negocioDe(db, user, c.negocio))?.id ?? null : null;
      const r = await db.prepare(`INSERT INTO cotizaciones (stp_id, numero, deal_id, negocio_stp, owner_id, comercial_mail, cliente, link, link_pdf, moneda, total,
          productos, estado, huella, stp_at, recibida_at, actualizada_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(stp_id) DO NOTHING RETURNING id`)
        .bind(c.id, c.numero, deal, c.negocio, user?.id ?? null, c.comercial, c.cliente, c.link, c.link_pdf, c.moneda, total, productos, c.estado, huella, c.actualizada, ts, ts).first<{ id: number }>();
      if (!r) continue;
      await aplicar(env, r.id);
      return { resultado: 'creada', version: 1, negocio: deal };
    }
    if (c.actualizada && ya.stp_at && c.actualizada < ya.stp_at) return { resultado: 'mas_vieja', version: ya.version, negocio: ya.deal_id };
    // El negocio cambia solo si STP mandó otro distinto del último que había mandado: si la comercial lo eligió o lo corrigió
    // en el Hub, reenviar la cotización no lo deshace. Mandarla sin negocio tampoco la saca del que tiene.
    const otro = c.negocio && c.negocio !== ya.negocio_stp;
    const duenio = user?.id ?? ya.owner_id;
    const nuevo = c.negocio && (otro || (!ya.deal_id && !ya.owner_id)) && user ? (await negocioDe(db, user, c.negocio))?.id ?? null : null;
    const deal = nuevo ?? ya.deal_id;
    const cambio = ya.huella !== huella;
    if (!cambio && deal === ya.deal_id && !otro && duenio === ya.owner_id) {
      if (ya.aplicada < ya.version) await aplicar(env, ya.id);
      return { resultado: 'sin_cambios', version: ya.version, negocio: ya.deal_id };
    }
    const version = ya.version + (cambio ? 1 : 0);
    const upd = db.prepare(`UPDATE cotizaciones SET numero = ?, deal_id = ?, negocio_stp = COALESCE(?, negocio_stp), owner_id = ?, comercial_mail = ?, cliente = ?, link = ?,
        link_pdf = ?, moneda = ?, total = ?, productos = ?, estado = ?, version = ?, aplicada = ?, huella = ?, stp_at = COALESCE(?, stp_at), actualizada_at = ?
        WHERE id = ? AND version = ? AND huella = ? RETURNING id`)
      .bind(c.numero, deal, c.negocio, duenio, c.comercial, c.cliente, c.link, c.link_pdf, c.moneda, total, productos, c.estado, version, ya.version - 1, huella, c.actualizada, ts,
        ya.id, ya.version, ya.huella);
    const vieja = db.prepare('INSERT OR IGNORE INTO cotizacion_versiones (cotizacion_id, version, total, link, productos, recibida_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(ya.id, ya.version, ya.total, ya.link, ya.productos, ya.actualizada_at);
    const res = await db.batch(cambio ? [vieja, upd] : [upd]);
    if (!res[res.length - 1].results.length) continue;
    await aplicar(env, ya.id, ya.deal_id);
    return { resultado: cambio ? 'actualizada' : 'sin_cambios', version, negocio: deal };
  }
  throw new HttpError(409, 'La misma cotización está entrando varias veces a la vez.');
}

const plata = (n: number | null, moneda: string) => (n == null ? '' : `${moneda === 'USD' ? 'US$' : '$'} ${new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 }).format(n)}`);

function textoNota(c: CotizacionRow) {
  const ps = JSON.parse(c.productos) as ProductoCot[];
  return [
    `Cotización N° ${c.numero} de formas.shop`,
    c.estado === 'anulada' ? 'Anulada en formas.shop.' : `Total ${variasCantidades(ps) ? 'desde ' : ''}${plata(c.total, c.moneda)} + IVA${c.version > 1 ? ` · versión ${c.version}` : ''}`,
    ...ps.slice(0, 15).map((p) => `• ${p.nombre}: ${p.opciones.map((o) => `${o.cantidad} u. a ${plata(o.precio_unitario, c.moneda)}`).join(' · ')}`),
    ...(ps.length > 15 ? [`• y ${ps.length - 15} productos más`] : []),
    c.link,
  ].join('\n');
}

// Pasa la cotización a su negocio. Se puede repetir sin duplicar nada (la nota es una sola): si se cortó a la mitad, el
// reenvío de STP la termina. `antes`: el negocio en el que estaba.
export async function aplicar(env: Env, id: number, antes: number | null = null, actor?: Ctx) {
  const db = env.DB;
  const c = await db.prepare('SELECT * FROM cotizaciones WHERE id = ?').bind(id).first<CotizacionRow>();
  if (!c) return;
  const nota = await db.prepare("SELECT id FROM activities WHERE type = 'note' AND external_id = ?").bind(SUFIJO_NOTA(id)).first<{ id: number }>();
  const user = c.owner_id == null ? null : await db.prepare('SELECT * FROM users WHERE id = ?').bind(c.owner_id).first<User>();
  if (nota && antes && antes !== c.deal_id) await unlinkActivity(db, nota.id, antes);
  if (c.deal_id && user) {
    const ctx: Ctx = actor ?? { user, source: 'stp', sourceDetail: 'formas.shop' };
    const deal = await getRow(db, c.deal_id, 'deal');
    const subject = `Cotización N° ${c.numero} de formas.shop`, body = textoNota(c);
    if (nota) {
      await updateActivity(db, ctx, nota.id, { subject, body, archived: false });
      await linkActivity(db, nota.id, [deal.id]);
    } else await createActivity(db, ctx, { type: 'note', subject, body, owner_id: user.id, external_id: SUFIJO_NOTA(id), links: [deal.id], link_primary_company: false })
      // Dos envíos a la vez: la otra ya la creó (la nota es única por cotización).
      .catch((e) => { if (!/UNIQUE/.test((e as Error).message)) throw e; });
    if (c.estado === 'vigente') {
      const p = JSON.parse(deal.props) as Record<string, unknown>;
      const cambios: Record<string, unknown> = {};
      if (String(p.cotizacion_adjuntada_al_negocio) !== 'true') cambios.cotizacion_adjuntada_al_negocio = true;
      if (c.total && deal.amount !== c.total && await montoLibre(db, deal, p, c)) cambios.amount = c.total;
      if (Object.keys(cambios).length) await updateRecord(db, ctx, 'deal', deal.id, cambios, { strict: false });
    }
  } else if (c.estado === 'vigente' && !c.descartada) await avisarSinNegocio(db, c);
  await db.prepare('UPDATE cotizaciones SET aplicada = ? WHERE id = ? AND version = ?').bind(c.version, id, c.version).run();
}

// ¿Se puede poner solo el monto? En pesos, con el negocio abierto, sin pedidos, y si está vacío o tiene el total de una
// versión anterior de esta misma cotización. Cualquier otro monto lo cargó alguien.
async function montoLibre(db: D1Database, deal: RecordRow, p: Record<string, unknown>, c: CotizacionRow) {
  if (c.moneda !== 'ARS' || String(p.deal_currency_code || 'ARS') !== 'ARS' || String(p.monto_a_mano) === 'true') return false;
  if ((await db.prepare('SELECT is_closed FROM stages WHERE id = ?').bind(deal.stage_id).first<{ is_closed: number }>())?.is_closed) return false;
  if (deal.amount && !(await db.prepare('SELECT 1 FROM cotizacion_versiones WHERE cotizacion_id = ? AND total = ?').bind(c.id, deal.amount).first())) return false;
  return !(await tienePedidos(db, deal.id));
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
const mostrar = (c: Fila, versiones: Array<{ version: number; total: number | null; link: string; recibida_at: string }> = []) => {
  const productos = JSON.parse(c.productos) as ProductoCot[];
  return {
    id: c.id, numero: c.numero, cliente: c.cliente, link: c.link, link_pdf: c.link_pdf, moneda: c.moneda, total: c.total, desde: variasCantidades(productos), productos,
    estado: c.estado, version: c.version, owner_id: c.owner_id, negocio: c.deal_id && c.deal_name != null ? { id: c.deal_id, nombre: c.deal_name } : null,
    recibida_at: c.recibida_at, actualizada_at: c.actualizada_at, versiones,
  };
};

function sinAcceso(u: User) {
  if (u.role !== 'admin' && !ladoComercial(u)) throw new HttpError(403, 'Las cotizaciones de formas.shop son de los comerciales y los administradores.');
}

// ?negocio=<id>: las de un negocio (quien ve el negocio). ?sin_negocio=1: las que esperan que se les elija uno: las propias
// y las de quienes atiende; un administrador, con todas=1, las de todos.
cotizacionesApi.get('/cotizaciones', async (c) => {
  const { user } = c.get('ctx'), db = c.env.DB;
  const id = Number(c.req.query('negocio'));
  if (id) {
    if (esOperaciones(user)) throw new HttpError(403, 'Los negocios no están en tu perfil.');
    const meta = new Meta(db), deal = await getRow(db, id, 'deal');
    await assertDealVisible(meta, user, deal.pipeline_id);
    await assertVisible(db, meta, user, deal);
    const [cs, vs] = await db.batch([
      db.prepare('SELECT c.*, d.name AS deal_name FROM cotizaciones c JOIN records d ON d.id = c.deal_id WHERE c.deal_id = ? ORDER BY c.actualizada_at DESC LIMIT 100').bind(id),
      db.prepare('SELECT v.cotizacion_id, v.version, v.total, v.link, v.recibida_at FROM cotizaciones c JOIN cotizacion_versiones v ON v.cotizacion_id = c.id WHERE c.deal_id = ? ORDER BY v.version DESC LIMIT 500').bind(id),
    ]);
    const versiones = vs.results as Array<{ cotizacion_id: number; version: number; total: number | null; link: string; recibida_at: string }>;
    return c.json({ cotizaciones: (cs.results as Fila[]).map((x) => mostrar(x, versiones.filter((v) => v.cotizacion_id === x.id).map(({ cotizacion_id: _, ...v }) => v))) });
  }
  if (!c.req.query('sin_negocio')) throw new HttpError(400, 'Pasá «negocio» o «sin_negocio=1».');
  sinAcceso(user);
  const todas = user.role === 'admin' && c.req.query('todas') === '1';
  const { results } = await db.prepare(`SELECT c.*, NULL AS deal_name FROM cotizaciones c LEFT JOIN records d ON d.id = c.deal_id AND d.archived = 0
    WHERE d.id IS NULL AND c.descartada = 0 AND c.estado = 'vigente' ${todas ? '' : `AND c.owner_id IN ${propiosSql(user)}`} ORDER BY c.actualizada_at DESC LIMIT 200`).all<Fila>();
  return c.json({ cotizaciones: results.map((x) => mostrar(x)) });
});

// {negocio: id | null, descartada: true | false}. Solo quien es dueña de la cotización (o la atiende) y a un negocio suyo.
cotizacionesApi.patch('/cotizaciones/:id', async (c) => {
  const ctx = c.get('ctx'), db = c.env.DB, id = Number(c.req.param('id'));
  canWrite(ctx);
  sinAcceso(ctx.user);
  const b = await c.req.json<{ negocio?: number | null; descartada?: boolean }>().catch(() => ({} as { negocio?: number | null; descartada?: boolean }));
  const cot = await db.prepare('SELECT * FROM cotizaciones WHERE id = ?').bind(id).first<CotizacionRow>();
  const admin = ctx.user.role === 'admin';
  const suya = cot?.owner_id != null && !!(await db.prepare(`SELECT 1 FROM users WHERE id = ? AND id IN ${propiosSql(ctx.user)}`).bind(cot.owner_id).first());
  if (!cot || !(admin || suya)) throw new HttpError(404, 'No existe esa cotización o no es tuya.');
  if (b.negocio === undefined && b.descartada === undefined) throw new HttpError(400, 'Pasá «negocio» o «descartada».');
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
  if (deal && descartada) throw new HttpError(400, 'Tiene un negocio: sacala del negocio antes de descartarla.');
  await db.prepare('UPDATE cotizaciones SET deal_id = ?, descartada = ? WHERE id = ?').bind(deal, descartada, id).run();
  // A nombre de quien lo hizo en el Hub: la nota y el historial del negocio lo dicen.
  if (deal) await aplicar(c.env, id, cot.deal_id, ctx);
  else if (cot.deal_id) {
    const nota = await db.prepare("SELECT id FROM activities WHERE type = 'note' AND external_id = ?").bind(SUFIJO_NOTA(id)).first<{ id: number }>();
    if (nota) await unlinkActivity(db, nota.id, cot.deal_id);
  }
  const fila = await db.prepare('SELECT c.*, d.name AS deal_name FROM cotizaciones c LEFT JOIN records d ON d.id = c.deal_id WHERE c.id = ?').bind(id).first<Fila>();
  return c.json(mostrar(fila!));
});

// Un mail de STP es de tal persona. Vale también para las que ya habían llegado: si traían un negocio suyo, van solas.
export async function elegirMail(env: Env, ctx: Ctx, mail: string, userId: number) {
  requireRole(ctx, 'admin');
  const db = env.DB, m = mail.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+$/.test(m)) throw new HttpError(400, 'Falta el mail de STP.');
  const user = await db.prepare('SELECT * FROM users WHERE id = ? AND active = 1 AND deleted_at IS NULL').bind(userId).first<User>();
  if (!user) throw new HttpError(400, 'Elegí una persona activa del Hub.');
  await db.prepare('INSERT INTO stp_mails (mail, user_id, creado_por, creado_at) VALUES (?, ?, ?, ?) ON CONFLICT(mail) DO UPDATE SET user_id = excluded.user_id, creado_por = excluded.creado_por, creado_at = excluded.creado_at')
    .bind(m, userId, ctx.user.id, now()).run();
  const { results } = await db.prepare('SELECT * FROM cotizaciones WHERE comercial_mail = ? AND owner_id IS NULL LIMIT 200').bind(m).all<CotizacionRow>();
  for (const c of results) {
    const deal = c.negocio_stp ? (await negocioDe(db, user, c.negocio_stp))?.id ?? null : null;
    await db.prepare('UPDATE cotizaciones SET owner_id = ?, deal_id = ? WHERE id = ?').bind(userId, deal, c.id).run();
    await aplicar(env, c.id);
  }
  return { ok: true, cotizaciones: results.length };
}
