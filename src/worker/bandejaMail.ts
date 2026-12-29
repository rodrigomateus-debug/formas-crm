import Anthropic from '@anthropic-ai/sdk';
import type { Ctx, Env } from './env';
import { HttpError } from './env';
import { canWrite } from './auth';
import { createActivity, timeline, updateActivity } from './activities';
import { contactoDeTarea, contactosDirectos } from './tareaCliente';
import { mandarPorGmail } from './avisos';
import { MODELO_RESUMEN } from './darwin';
import { escribirSeguimiento, esSeguimientoMio, mandarSeguimiento, verSeguimiento } from './secuenciasSeguir';

// Prioridades: la tarea que es escribirle a un cliente la deja escrita Claude, y sale desde la casilla de quien la manda
// cuando toca «Mandar» (docs/PRIORIDADES.md). El mail queda en la ficha del contacto y la tarea, hecha.

export interface Tarea { id: number; subject: string | null; body?: string | null; meta?: Record<string, unknown> | null; links?: Array<{ id: number; type: string; name?: string }> }
export interface Para { contacto_id: number; nombre: string; email: string }

// Tareas que piden escribirle a alguien. Las internas («Revisar el boceto») no.
const ES_ESCRIBIR = /mail|correo|cotiz|seguimiento|contact|envi|mand|escrib|record|confirm|pedi|reseñ|resen|fotos|propuesta|presupuesto|respond|avis|agradec/i;

export async function paraDeTarea(db: D1Database, ctx: Ctx, t: Tarea): Promise<(Para & { sugerido: { asunto: string; texto: string } | null }) | null> {
  if (!ES_ESCRIBIR.test(t.subject ?? '')) return null;
  const r = await contactoDeTarea(db, ctx.user, { subject: t.subject, meta: t.meta, links: t.links ?? [] }, { cualquiera: true });
  if (!r.contacto || !r.email) return null;
  return { contacto_id: r.contacto.id, nombre: r.contacto.nombre, email: r.email, sugerido: r.mensaje };
}

// Una lectura para las fichas directas. Las búsquedas adicionales por pedido, negocio o empresa
// se hacen de a una para no lanzar hasta 25 cadenas de consultas en paralelo.
export async function destinatariosDeBandeja(db: D1Database, ctx: Ctx, tareas: Tarea[]) {
  const candidatas = tareas.filter((t) => ES_ESCRIBIR.test(t.subject ?? ''));
  const ids = candidatas.flatMap((t) => (t.links ?? []).filter((l) => l.type === 'contact').map((l) => l.id));
  const bandeja = await contactosDirectos(db, ids);
  const correos = new Map<number, { nombre: string; email: string }>();
  for (const t of candidatas) {
    const r = await contactoDeTarea(db, ctx.user, { ...t, links: t.links ?? [] }, { cualquiera: true, bandeja });
    if (r.contacto && r.email) correos.set(t.id, { nombre: r.contacto.nombre, email: r.email });
  }
  return correos;
}

const ESQUEMA = {
  type: 'object', additionalProperties: false, required: ['asunto', 'texto'],
  properties: { asunto: { type: 'string' }, texto: { type: 'string' } },
};
const INSTRUCCIONES = `Escribís mails cortos de vendedores de Formas Publicitarias (regalos empresariales y merchandising, Buenos Aires) a sus clientes.
Te pasan la tarea que tiene que cumplir el mail, el cliente y lo último que se habló. Escribí el mail que cumple la tarea.
- Español rioplatense, voseo, tono cordial y directo, como lo escribiría la persona. Sin signos de exclamación de más, sin frases hechas de venta.
- Saludo con el nombre de pila del cliente, 2 a 5 oraciones, y la firma con el nombre de pila de quien manda.
- No inventes precios, fechas, cantidades ni adjuntos que no estén en los datos. Si falta un dato, pedíselo al cliente o dejalo afuera.
- Asunto corto y concreto.`;

async function contexto(db: D1Database, ctx: Ctx, t: Tarea, para: Para) {
  const lineas = [`Tarea: ${t.subject ?? ''}`];
  if (t.body?.trim()) lineas.push(`Detalle de la tarea: ${t.body.trim().slice(0, 1500)}`);
  lineas.push(`Cliente: ${para.nombre} <${para.email}>`, `Quien manda: ${ctx.user.name}`);
  const otros = (t.links ?? []).filter((l) => l.type !== 'contact' && l.name).map((l) => `${l.type === 'deal' ? 'Negocio' : l.type === 'order' ? 'Pedido' : 'Empresa'}: ${l.name}`);
  lineas.push(...otros);
  // Lo último con ese contacto que quien manda puede ver (mails según permisos, alcance.ts).
  const h = await timeline(db, para.contacto_id, { types: ['email', 'note', 'linkedin', 'call', 'whatsapp', 'meeting'], limit: 6, user: ctx.user });
  const previas = (h.activities as Array<Record<string, any>>).filter((a) => a.id !== t.id).map((a) =>
    `- ${String(a.occurred_at ?? '').slice(0, 10)} ${a.type}${a.direction === 'in' ? ' (del cliente)' : ''}: ${String(a.subject ?? '').slice(0, 120)} ${String(a.body ?? '').replace(/\s+/g, ' ').slice(0, 400)}`);
  if (previas.length) lineas.push('Lo último que se habló:', ...previas);
  return lineas.join('\n');
}

export async function borradorMail(env: Env, ctx: Ctx, t: Tarea, para: Para & { sugerido: { asunto: string; texto: string } | null }) {
  if (await esSeguimientoMio(env.DB, ctx, t)) {
    const s = await verSeguimiento(env.DB, ctx, t.id);
    const listo = s.texto ? s : await escribirSeguimiento(env, ctx, t.id, {});
    return { asunto: listo.asunto, texto: listo.texto! };
  }
  if (para.sugerido) return { asunto: para.sugerido.asunto, texto: para.sugerido.texto };
  if (!env.ANTHROPIC_API_KEY) throw new HttpError(503, 'Falta la llave de Claude (ANTHROPIC_API_KEY).');
  const res = await new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, baseURL: env.ANTHROPIC_BASE_URL || undefined, maxRetries: 1, timeout: 45_000 }).beta.messages.create({
    model: MODELO_RESUMEN, max_tokens: 1200,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: ESQUEMA } },
    system: INSTRUCCIONES,
    messages: [{ role: 'user', content: await contexto(env.DB, ctx, t, para) }],
  });
  const r = JSON.parse(res.content.map((x) => (x.type === 'text' ? x.text : '')).join('').trim()) as { asunto: string; texto: string };
  return { asunto: r.asunto.trim(), texto: r.texto.trim() };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));

// Manda un mail desde la casilla de quien lo pide y lo deja en las fichas (`links`). Lo usan Prioridades y la charla semanal.
export async function mandarDesdeSuCasilla(env: Env, ctx: Ctx, m: { email: string; asunto: unknown; texto: unknown; links: number[]; origen: string; clave: string;
  hilo?: { id: string; message_id: string } }) {
  canWrite(ctx);
  const { asunto, texto } = m;
  const a = typeof asunto === 'string' ? asunto.trim() : '';
  const x = typeof texto === 'string' ? texto.trim() : '';
  if (!a || !x) throw new HttpError(400, 'Faltan el asunto o el texto.');
  if (a.length > 200 || x.length > 10_000) throw new HttpError(400, 'El mail es demasiado largo.');
  const messageId = `<${m.origen}.${m.clave}.${Date.now().toString(36)}@formas.ar>`;
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5">${esc(x).replace(/\n/g, '<br>')}</div>`;
  await mandarPorGmail(env, ctx.user.email, m.email, a, x, html, ctx.user.name, messageId, m.hilo);
  // Mismo Message-ID que va a traer la sincronización de Gmail: así no queda dos veces.
  // El mail ya salió: si la ficha no se puede escribir ahora, no es un error de envío (la sincronización lo trae igual).
  try {
    await createActivity(env.DB, ctx, { type: 'email', direction: 'out', subject: a, body: x, owner_id: ctx.user.id, external_id: messageId, links: [...new Set(m.links)],
      meta: { from: ctx.user.email, to: m.email, mailbox: ctx.user.email, origen: m.origen } });
  } catch (e) { console.error('mail en la ficha', m.origen, m.clave, (e as Error).message); }
}

// Prioridades: manda el mail de la tarea y la completa.
export async function mandarMail(env: Env, ctx: Ctx, t: Tarea, para: Para, asunto: unknown, texto: unknown) {
  // El seguimiento de una secuencia va en su conversación, con su asunto y sus controles.
  if (await esSeguimientoMio(env.DB, ctx, t)) return mandarSeguimiento(env, ctx, t.id, { texto });
  await mandarDesdeSuCasilla(env, ctx, { email: para.email, asunto, texto, origen: 'prioridades', clave: String(t.id), links: [para.contacto_id, ...(t.links ?? []).map((l) => l.id)] });
  await updateActivity(env.DB, ctx, t.id, { status: 'COMPLETED' });
  return { ok: true, para: { nombre: para.nombre, email: para.email } };
}
