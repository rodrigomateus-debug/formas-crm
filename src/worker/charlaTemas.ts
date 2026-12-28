import type { Ctx, Env, User } from './env';
import { HttpError } from './env';
import { puedeVer } from './alcance';
import { asociados } from './tareaCliente';
import { borradorMail, mandarDesdeSuCasilla } from './bandejaMail';
import { pasadaDe } from './bandejaAvisos';

// Lo que se puede hacer con un tema de la charla semanal sin esperar a la charla (rediseño que eligió Rodrigo el 21/12/2026,
// docs/CHARLAS.md): que Claude le escriba al cliente (el borrador se corrige y sale desde la casilla de la persona) o, si su
// Claude pasa por Prioridades, que lo haga él (bandejaAvisos.ts, clave «negocio:<id>»).

export const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[a-z]{2,}$/i;
export interface ContactoMail { id: number; nombre: string; email: string }

// Los contactos con mail de un negocio o empresa que la persona puede ver; en un negocio sin contactos, los de su empresa.
export async function contactosConMail(db: D1Database, user: User, r: { tipo: 'negocio' | 'empresa'; id: number }): Promise<ContactoMail[]> {
  let l = await asociados(db, [r.id], 'contact');
  if (!l.length && r.tipo === 'negocio') l = await asociados(db, (await asociados(db, [r.id], 'company')).slice(0, 1).map((x) => x.id), 'contact');
  const out: ContactoMail[] = [];
  for (const x of l.filter((k) => k.email).slice(0, 8)) {
    if (await puedeVer(db, user, { id: x.id, object_type: 'contact', owner_id: x.owner_id })) out.push({ id: x.id, nombre: x.name, email: x.email! });
  }
  return out;
}

// El contacto de una dirección (el elegido, si es el suyo), si la persona lo puede ver.
export async function contactoPorMail(db: D1Database, user: User, email: string, elegido?: number | null) {
  const k = await db.prepare("SELECT id, name, owner_id FROM records INDEXED BY records_email WHERE object_type = 'contact' AND archived = 0 AND email = ? ORDER BY id = ? DESC LIMIT 1")
    .bind(email, Number(elegido) || 0).first<{ id: number; name: string; owner_id: number | null }>();
  return k && await puedeVer(db, user, { id: k.id, object_type: 'contact', owner_id: k.owner_id }) ? { id: k.id, nombre: k.name } : null;
}

export interface TemaMail { tipo: 'negocio' | 'empresa'; id: number; nombre: string; seccion?: string; detalle: string }
const PARA_QUE: Record<string, string> = {
  seguimiento: 'Preguntarle si ya puede confirmar el pedido y qué falta', cierre: 'Seguimiento de la cotización: preguntarle qué falta para confirmar',
  riesgo: 'Retomar un pedido que quedó frenado y preguntarle si sigue en pie', cliente_frio: 'Retomar el contacto con un cliente que hace tiempo no compra',
  cuenta: 'Proponerle a un cliente ver qué necesita para lo que viene (fechas, eventos, otra área)', prospecto: 'Retomar el contacto con alguien que todavía no pidió cotización',
};

export async function borradorDeTema(env: Env, ctx: Ctx, t: TemaMail, contactoId?: number | null) {
  const contactos = await contactosConMail(env.DB, ctx.user, t);
  const para = contactos.find((k) => k.id === contactoId) ?? contactos[0];
  if (!para) return { contactos, para: null, asunto: '', texto: '' };
  const { asunto, texto } = await borradorMail(env, ctx, {
    id: 0, subject: t.seccion === 'propio' ? `Escribirle por este tema: ${t.detalle}` : PARA_QUE[t.seccion ?? ''] ?? PARA_QUE.riesgo,
    body: `Dato interno, para que entiendas el caso (no lo menciones: ni etapas, ni días sin actividad, ni que es un buen cliente): ${t.detalle}`,
    links: [{ id: t.id, type: t.tipo === 'negocio' ? 'deal' : 'company', name: t.nombre }],
  }, { contacto_id: para.id, nombre: para.nombre, email: para.email, sugerido: null });
  return { contactos, para, asunto, texto };
}

export async function mandarDeTema(env: Env, ctx: Ctx, t: TemaMail, b: { email?: unknown; contacto_id?: unknown; asunto?: unknown; texto?: unknown }) {
  const email = String(b.email ?? '').trim().toLowerCase();
  if (!EMAIL.test(email)) throw new HttpError(400, 'Falta a quién va el mail (la dirección).');
  const k = await contactoPorMail(env.DB, ctx.user, email, Number(b.contacto_id));
  await mandarDesdeSuCasilla(env, ctx, { email, asunto: b.asunto, texto: b.texto, origen: 'charla', clave: `tema${t.id}`, links: [k?.id, t.id].filter((x): x is number => !!x) });
  return { ok: true, email, nombre: k?.nombre ?? null };
}

// Qué ofrece cada tema a quien hace la charla: si su Claude está pasando (la última semana), lo que ya le pasó y a quién ya le
// escribió desde la charla esta semana.
export async function accionesDe(db: D1Database, ctx: Ctx, ids: number[], semana: string) {
  const desde = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const [pasada, avisos, mails] = await Promise.all([
    pasadaDe(db, ctx),
    db.prepare(`SELECT id, clave, estado, resultado FROM bandeja_avisos WHERE user_id = ? AND origen = 'frenado' AND estado IN ('decidido', 'hecho') AND updated_at > ?
      AND clave IN (SELECT 'negocio:' || value FROM json_each(?))`).bind(ctx.user.id, desde, JSON.stringify(ids)).all<{ id: number; clave: string; estado: string; resultado: string | null }>(),
    db.prepare(`SELECT l.record_id, MAX(a.occurred_at) AS cuando FROM activity_links l JOIN activities a ON a.id = l.activity_id
      WHERE l.record_id IN (SELECT value FROM json_each(?)) AND a.type = 'email' AND a.owner_id = ? AND a.occurred_at >= ? AND a.external_id LIKE '<charla.%' GROUP BY l.record_id`)
      .bind(JSON.stringify(ids), ctx.user.id, semana).all<{ record_id: number; cuando: string }>(),
  ]);
  return {
    claude: !!pasada.ultima && pasada.ultima > desde,
    delegados: Object.fromEntries(avisos.results.map((a) => [a.clave.slice(8), { aviso: `aviso:${a.id}`, hecho: a.estado === 'hecho', resultado: a.resultado }])),
    escritos: Object.fromEntries(mails.results.map((m) => [m.record_id, m.cuando])),
  };
}
