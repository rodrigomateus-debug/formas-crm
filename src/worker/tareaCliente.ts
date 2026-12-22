import type { User } from './env';
import { HttpError } from './env';
import { normPhone } from './records';
import { puedeVer } from './alcance';

// Escribirle al cliente desde la tarea (pedido de Rodrigo del 17/12/2026): las tareas de después de la entrega
// («Post-entrega: …», «Pedir fotos y reseña: …») traen tres botones, Darwin, WhatsApp y mail, con el mensaje ya escrito
// pidiendo la reseña, las fotos o las dos cosas. Solo aparecen los que tienen datos:
// - Darwin: el «Link a Darwin» del negocio del pedido o la conversación de Darwin del contacto (por teléfono o contacto).
//   Darwin no deja precargar el mensaje en el link: la pantalla lo copia para pegarlo.
// - WhatsApp: el celular del contacto (o el teléfono de su conversación de Darwin), con el mensaje en el link.
// - Mail: el mail del contacto, con asunto y mensaje.
// El contacto sale de lo que tiene relacionado la tarea: un contacto, o el de sus pedidos y negocios, o el de su empresa.

export type PedidoCliente = 'fotos_resena' | 'resena' | 'fotos';

const sinTildes = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// Qué le pide al cliente la tarea, por su título (o la marca que deja postentrega.ts); null si no es de esas.
export function pedidoDeTarea(subject: string | null | undefined, meta?: Record<string, unknown> | null): PedidoCliente | null {
  const s = sinTildes(String(subject ?? ''));
  const resena = /\bresen/.test(s);
  const fotos = /\bfotos?\b/.test(s);
  if (resena && fotos) return 'fotos_resena';
  if (/^post-?\s?entrega\b/.test(s) || meta?.postentrega) return 'fotos_resena';
  if (/\b(pedir|pedile|solicitar)\b/.test(s) && resena) return 'resena';
  if (/\b(pedir|pedile|solicitar)\b/.test(s) && fotos) return 'fotos';
  return null;
}

export const CLAVE_CONFIG = 'mensajes_cliente';
export interface ConfigMensajes { link_resena: string }

export async function configMensajes(db: D1Database): Promise<ConfigMensajes> {
  const r = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(CLAVE_CONFIG).first<{ value: string }>();
  const v = r ? (JSON.parse(r.value) as Partial<ConfigMensajes>) : {};
  return { link_resena: String(v.link_resena ?? '') };
}

export async function guardarConfigMensajes(db: D1Database, user: User, b: Partial<ConfigMensajes>) {
  if (user.role !== 'admin') throw new HttpError(403, 'El link de las reseñas lo cambian los administradores.');
  const link = String(b.link_resena ?? '').trim();
  if (link && !/^https:\/\/[^\s]+$/i.test(link)) throw new HttpError(400, 'El link de la reseña tiene que empezar con https:// (el que da Google para «Pedir reseñas»).');
  await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .bind(CLAVE_CONFIG, JSON.stringify({ link_resena: link })).run();
  return configMensajes(db);
}

const primerNombre = (s: unknown) => String(s ?? '').trim().split(/\s+/)[0] ?? '';

// El mensaje sugerido. `cliente`: el nombre de pila del contacto; `yo`: quien lo manda.
export function mensajeSugerido(pedido: PedidoCliente, cliente: string, yo: string, linkResena: string) {
  const hola = `¡Hola${cliente ? ` ${cliente}` : ''}! ¿Cómo estás? Te escribe ${yo || 'el equipo'} de Formas.`;
  const resena = `Y si te gustó cómo trabajamos, ¿nos dejarías una reseña en Google? Nos ayuda muchísimo${linkResena ? `: ${linkResena}` : '.'}`;
  const fotos = 'Si tenés alguna foto de los productos en uso, nos encantaría verla 📸';
  const partes = pedido === 'resena'
    ? [hola, 'Quería saber cómo te fue con el pedido.', resena.replace(/^Y si/, 'Si')]
    : pedido === 'fotos'
      ? [hola, 'Quería saber cómo te fue con el pedido y si llegó todo bien.', `${fotos}. ¿Nos mandarías una?`]
      : [hola, 'Quería saber cómo te fue con el pedido y si llegó todo bien.', `${fotos}.`, resena];
  const asunto = pedido === 'resena' ? '¿Cómo te fue con tu pedido? Tu opinión nos ayuda'
    : pedido === 'fotos' ? '¿Cómo te fue con tu pedido?' : '¿Cómo te fue con tu pedido? Fotos y reseña';
  return { texto: [...partes, '¡Gracias!'].join('\n\n'), asunto };
}

interface Rec { id: number; object_type: string; name: string; props: string; email: string | null; phone: string | null; owner_id: number | null }
const props = (r: Rec | null | undefined) => (r ? (JSON.parse(r.props || '{}') as Record<string, unknown>) : {});
const esDarwin = (v: unknown) => { const s = String(v ?? '').trim(); return /^https:\/\/app\.getdarwin\.ai\//i.test(s) ? s : null; };
// El teléfono que trae al final el link de Darwin (…/conversations/all/15552-5493511234567).
const telDeDarwin = (url: string | null) => { const d = String(url ?? '').split('/').pop()?.split('-').pop()?.replace(/\D/g, '') ?? ''; return d.length >= 10 ? `+${d}` : null; };

// Los registros asociados a `ids` del tipo `tipo` (las asociaciones se guardan en un sentido o en el otro).
export async function asociados(db: D1Database, ids: number[], tipo: string): Promise<Rec[]> {
  if (!ids.length) return [];
  const ph = ids.map(() => '?').join(',');
  const { results } = await db.prepare(`SELECT r.id, r.object_type, r.name, r.props, r.email, r.phone, r.owner_id FROM associations a
    JOIN records r ON r.id = CASE WHEN a.from_id IN (${ph}) THEN a.to_id ELSE a.from_id END
    WHERE ((a.from_id IN (${ph}) AND a.to_type = ?) OR (a.to_id IN (${ph}) AND a.from_type = ?)) AND r.archived = 0
    ORDER BY a.is_primary DESC, r.updated_at DESC LIMIT 20`).bind(...ids, ...ids, tipo, ...ids, tipo).all<Rec>();
  const vistos = new Set<number>();
  return results.filter((r) => !vistos.has(r.id) && vistos.add(r.id));
}

export interface ContactoTarea {
  pedido: PedidoCliente | null;
  contacto: { id: number; nombre: string } | null;
  darwin: string | null;
  telefono: string | null;
  email: string | null;
  mensaje: { texto: string; asunto: string } | null;
}

// La bandeja muestra hasta 25 destinatarios. Cargar juntos los contactos vinculados directamente.
// Se comprueba la visibilidad al elegir y nunca se comparte esta lista entre pedidos o usuarios.
export async function contactosDirectos(db: D1Database, ids: number[]) {
  if (!ids.length) return new Map<number, Rec>();
  const { results } = await db.prepare(`SELECT r.id, r.object_type, r.name, r.props, r.email, r.phone, r.owner_id
    FROM json_each(?) j CROSS JOIN records r ON r.id = j.value
    WHERE r.object_type = 'contact' AND r.archived = 0`)
    .bind(JSON.stringify([...new Set(ids)])).all<Rec>();
  return new Map(results.map((r) => [r.id, r]));
}

// Lo que hace falta para escribirle al cliente de una tarea (la visibilidad de la tarea la controla quien llama).
// Con `cualquiera`, también para tareas que no piden reseña ni fotos (Prioridades: mail escrito por Claude); `mensaje` viene null.
export async function contactoDeTarea(db: D1Database, user: User, t: { subject: string | null; meta?: Record<string, unknown> | null; links: Array<{ id: number; type: string }> }, opts: { cualquiera?: boolean; bandeja?: Map<number, Rec> } = {}): Promise<ContactoTarea> {
  const pedido = pedidoDeTarea(t.subject, t.meta);
  if (!pedido && !opts.cualquiera) return { pedido: null, contacto: null, darwin: null, telefono: null, email: null, mensaje: null };
  const de = (tipo: string) => t.links.filter((l) => l.type === tipo).map((l) => l.id);
  const pedidos = de('order');
  // El contacto: el relacionado con la tarea, después el de sus pedidos o negocios y al final el de su empresa.
  const directos = de('contact');
  const fichas = opts.bandeja ?? await contactosDirectos(db, directos);
  let contactos = directos.flatMap((id) => fichas.get(id) ?? []).sort((a, b) => a.id - b.id);
  const negocios = contactos.length && opts.bandeja ? []
    : [...new Set([...de('deal'), ...(await asociados(db, pedidos, 'deal')).map((r) => r.id)])];
  if (!contactos.length) contactos = await asociados(db, [...pedidos, ...negocios], 'contact');
  if (!contactos.length) contactos = await asociados(db, de('company'), 'contact');
  // Solo los contactos que el perfil deja ver (el teléfono y el mail son datos del contacto).
  const visibles: Rec[] = [];
  for (const r of contactos) if (await puedeVer(db, user, { id: r.id, object_type: 'contact', owner_id: r.owner_id })) visibles.push(r);
  contactos = visibles;
  const tel = (r: Rec) => { const p = props(r); return String(p.mobilephone || p.phone || r.phone || '').trim(); };
  // El elegido en la tarea («Escribirle a este», tareaVinculos.ts) va primero; si no, el primero con celular, o con mail.
  const elegido = Number(t.meta?.escribir_a) || null;
  const c = contactos.find((r) => r.id === elegido) ?? contactos.find((r) => tel(r)) ?? contactos.find((r) => r.email) ?? contactos[0] ?? null;

  const correo = c?.email || String(props(c).email ?? '').trim();
  // Para ofrecer «Escribirle» solo hace falta el destinatario. Al abrir el borrador o mandar,
  // se busca de nuevo con los permisos actuales y se arma el mensaje completo.
  const negociosRec = !opts.bandeja && negocios.length
    ? (await db.prepare(`SELECT id, object_type, name, props, email, phone, owner_id FROM records WHERE id IN (${negocios.map(() => '?').join(',')})`).bind(...negocios).all<Rec>()).results
    : [];
  const pedidosRec = !opts.bandeja && pedidos.length
    ? (await db.prepare(`SELECT id, object_type, name, props, email, phone, owner_id FROM records WHERE id IN (${pedidos.map(() => '?').join(',')})`).bind(...pedidos).all<Rec>()).results
    : [];
  // Darwin: el link del negocio (o del pedido); si no, la conversación de Darwin de ese contacto.
  let darwin = [...negociosRec, ...pedidosRec].map((r) => esDarwin(props(r).link_a_darwin)).find(Boolean) ?? null;
  let conv: { link: string | null; telefono: string | null; email: string | null } | null = null;
  if (c && (!opts.bandeja || !correo)) {
    const telNorm = normPhone(tel(c));
    conv = await db.prepare(`SELECT link, telefono, email FROM darwin_conversaciones WHERE contact_id = ?1 OR (?2 IS NOT NULL AND telefono = ?2)
      ORDER BY updated_at DESC LIMIT 1`).bind(c.id, telNorm).first<{ link: string | null; telefono: string | null; email: string | null }>();
    darwin ??= esDarwin(conv?.link);
  }
  const telefono = (c && tel(c)) || (conv?.telefono ? (conv.telefono.length === 10 ? `+549${conv.telefono}` : `+${conv.telefono}`) : null) || telDeDarwin(darwin);
  const email = correo || conv?.email || null;
  const cliente = c ? primerNombre(props(c).firstname || c.name) : '';
  const mensaje = pedido && !opts.bandeja ? mensajeSugerido(pedido, cliente, primerNombre(user.name), (await configMensajes(db)).link_resena) : null;
  return {
    pedido,
    contacto: c ? { id: c.id, nombre: c.name } : null,
    darwin,
    telefono: telefono || null,
    email: email || null,
    mensaje,
  };
}
