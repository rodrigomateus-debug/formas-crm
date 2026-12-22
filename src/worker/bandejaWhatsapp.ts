import Anthropic from '@anthropic-ai/sdk';
import type { Ctx, Env } from './env';
import { HttpError } from './env';
import { canWrite } from './auth';
import { createActivity } from './activities';
import { MODELO_RESUMEN, mandarWhatsApp, pendientesDeRespuesta } from './darwin';

// Prioridades: el WhatsApp que espera respuesta lo deja escrito Claude, con lo que el Hub sabe de la conversación (el
// resumen de Darwin al pasarla, los mensajes cargados y los datos que juntó la IA), y sale por Darwin al tocar «Mandar»
// (docs/PRIORIDADES.md). WhatsApp deja escribir libre solo hasta 24 horas después del último mensaje del cliente.

export const VENTANA_WA_HORAS = 24;

export interface Conversacion {
  conversation_id: string; titulo: string | null; contacto: string | null; contact_id: number | null; ultima_respuesta_cliente: string;
}

// La conversación, solo si es una de las que esperan respuesta de quien pregunta (mismos permisos que la lista).
export async function conversacionPendiente(db: D1Database, ctx: Ctx, clave: unknown): Promise<Conversacion> {
  const m = typeof clave === 'string' ? /^whatsapp:(.+)$/.exec(clave) : null;
  if (!m) throw new HttpError(400, 'Clave de WhatsApp inválida («whatsapp:…»).');
  const { pendientes } = await pendientesDeRespuesta(db, ctx.user, 0, ctx.user.id);
  const c = (pendientes as unknown as Conversacion[]).find((p) => p.conversation_id === m[1]);
  if (!c) throw new HttpError(404, 'Esa conversación ya no espera respuesta tuya.');
  return c;
}

export const fueraDeVentana = (c: { ultima_respuesta_cliente: string }) =>
  Date.now() - Date.parse(c.ultima_respuesta_cliente) > VENTANA_WA_HORAS * 3600_000;

// Lo que dijo Darwin al pasarla o resumirla (session.forwarded / session.analyzed traen `summary`), lo más nuevo primero.
export async function resumenesDarwin(db: D1Database, ids: string[]) {
  const resumenes = new Map<string, string>();
  if (!ids.length) return resumenes;
  // Solo las conversaciones ya autorizadas. Recorrer los eventos de cada una desde el último
  // hasta el primer resumen, en una sola consulta, sin traer los payloads al Worker.
  const { results } = await db.prepare(`SELECT j.value AS conv, (
    SELECT COALESCE(json_extract(e.payload, '$.data.summary'), json_extract(e.payload, '$.data.data.summary'))
    FROM darwin_eventos e WHERE e.conversation_id = j.value AND json_valid(e.payload)
      AND COALESCE(json_extract(e.payload, '$.data.summary'), json_extract(e.payload, '$.data.data.summary'), '') != ''
    ORDER BY e.ocurrido_at DESC, e.id DESC LIMIT 1
  ) AS s FROM json_each(?) j`).bind(JSON.stringify(ids)).all<{ conv: string; s: string | null }>();
  for (const r of results) if (r.s) resumenes.set(r.conv, String(r.s).replace(/\s+/g, ' ').trim().slice(0, 300));
  return resumenes;
}

const ESQUEMA = { type: 'object', additionalProperties: false, required: ['texto'], properties: { texto: { type: 'string' } } };
const INSTRUCCIONES = `Escribís respuestas de WhatsApp de vendedores de Formas Publicitarias (regalos empresariales y merchandising, Buenos Aires) a clientes que esperan respuesta.
Te pasan lo que se sabe de la conversación. Escribí el próximo mensaje de quien atiende.
- Español rioplatense, voseo, cordial y breve: 1 a 3 oraciones, como un WhatsApp de una persona. Sin emojis de más ni frases hechas.
- Respondé lo que pidió el cliente. No inventes precios, plazos, stock ni cantidades que no estén en los datos: si hace falta un dato, decí que se lo confirmás hoy o pedíselo.
- Si no se sabe qué pidió, retomá con una pregunta concreta.`;

export async function borradorWhatsApp(env: Env, ctx: Ctx, c: Conversacion) {
  if (!env.ANTHROPIC_API_KEY) throw new HttpError(503, 'Falta la llave de Claude (ANTHROPIC_API_KEY).');
  const db = env.DB;
  const lineas = [`Cliente: ${c.contacto || c.titulo || 'sin nombre'}`, `Quien atiende: ${ctx.user.name}`];
  const resumen = (await resumenesDarwin(db, [c.conversation_id])).get(c.conversation_id);
  if (resumen) lineas.push(`Resumen de Darwin: ${resumen}`);
  const campos = await db.prepare('SELECT campos FROM darwin_conversaciones WHERE conversation_id = ?').bind(c.conversation_id).first<{ campos: string | null }>();
  if (campos?.campos && campos.campos !== '{}') lineas.push(`Datos que juntó la IA: ${campos.campos.slice(0, 800)}`);
  const { results } = await db.prepare('SELECT at, de, texto FROM darwin_mensajes WHERE conversation_id = ? ORDER BY at DESC, id DESC LIMIT 12')
    .bind(c.conversation_id).all<{ at: string; de: string; texto: string }>();
  if (results.length) lineas.push('Últimos mensajes (del más viejo al más nuevo):', ...results.reverse().map((m) => `- ${m.de}: ${m.texto.replace(/\s+/g, ' ').slice(0, 300)}`));
  const res = await new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, baseURL: env.ANTHROPIC_BASE_URL || undefined, maxRetries: 1, timeout: 45_000 }).beta.messages.create({
    model: MODELO_RESUMEN, max_tokens: 600,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: ESQUEMA } },
    system: INSTRUCCIONES,
    messages: [{ role: 'user', content: lineas.join('\n') }],
  });
  const r = JSON.parse(res.content.map((x) => (x.type === 'text' ? x.text : '')).join('').trim()) as { texto: string };
  return { texto: r.texto.trim(), resumen };
}

// Sale por Darwin, desde el mismo canal de la conversación; queda en la ficha del contacto y la conversación deja de esperar.
export async function mandarWhatsAppPendiente(env: Env, ctx: Ctx, c: Conversacion, texto: unknown) {
  canWrite(ctx);
  const x = typeof texto === 'string' ? texto.trim() : '';
  if (!x) throw new HttpError(400, 'Falta el texto.');
  if (x.length > 4000) throw new HttpError(400, 'El mensaje es demasiado largo.');
  if (fueraDeVentana(c)) throw new HttpError(409, 'Pasaron más de 24 horas desde que escribió el cliente: WhatsApp solo deja mandar una plantilla. Abrilo en Darwin.');
  await mandarWhatsApp(env, c.conversation_id, x);
  const ahora = new Date().toISOString();
  await env.DB.prepare('UPDATE darwin_conversaciones SET ultima_actividad_equipo = ?, updated_at = ? WHERE conversation_id = ?').bind(ahora, ahora, c.conversation_id).run();
  if (c.contact_id) {
    await createActivity(env.DB, ctx, { type: 'whatsapp', direction: 'out', subject: 'WhatsApp desde Prioridades', body: x, owner_id: ctx.user.id,
      links: [c.contact_id], meta: { origen: 'prioridades', conversation_id: c.conversation_id } });
  }
  return { ok: true, para: c.contacto || c.titulo || 'el cliente' };
}
