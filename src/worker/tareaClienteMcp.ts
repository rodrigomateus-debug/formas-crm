import type { Ctx, Env } from './env';
import { llamarApi, type Exec } from './mcpPuente';
import type { ContactoTarea } from './tareaCliente';

// Escribirle al cliente desde una tarea de reseñas y fotos, desde Claude (pedido de Rodrigo del 17/12/2026; tareaCliente.ts):
// los mismos tres caminos que los botones de la tarea (Darwin, WhatsApp y mail) con el mensaje sugerido. Pasa por las mismas
// rutas que la pantalla (mcpPuente.ts): solo tareas que el usuario ve y contactos que su perfil deja ver.

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

// El link de WhatsApp como lo arma la pantalla (lib.tsx whatsappUrl): los de Argentina con 549 + característica + número.
export function whatsappLink(tel: string | null, texto: string) {
  const s = String(tel ?? '').trim();
  let d = s.replace(/\D/g, '');
  const intl = s.startsWith('+') || d.startsWith('00');
  d = d.replace(/^00/, '');
  if (d.length < 8) return null;
  const q = `?text=${encodeURIComponent(texto)}`;
  if (d.startsWith('54') && (intl || d.length >= 12)) d = d.slice(2).replace(/^9/, '');
  else if (intl || (!d.startsWith('0') && d.length !== 10 && !(d.length === 12 && /^\d{2,4}15/.test(d)))) return `https://wa.me/${d}${q}`;
  d = d.replace(/^0/, '');
  if (d.length === 12) { const i = [2, 3, 4].find((k) => d.slice(k, k + 2) === '15'); if (i != null) d = d.slice(0, i) + d.slice(i + 2); }
  return d.length >= 10 ? `https://wa.me/549${d.slice(-10)}${q}` : null;
}

export const TAREA_CLIENTE_TOOLS: Tool[] = [
  {
    name: 'tarea_contactar_cliente',
    description: 'Para las tareas que piden reseña o fotos al cliente («Post-entrega: …», «Pedir fotos y reseña: …»): los mismos botones que la tarea '
      + 'en el Hub. Devuelve el contacto, el link a su conversación de Darwin, el link de WhatsApp y el de mail con el mensaje sugerido ya escrito '
      + '(pide la reseña, las fotos o las dos cosas, según la tarea), y el texto del mensaje. Solo los que tienen datos. Darwin no deja precargar '
      + 'el mensaje: se pega a mano. No manda nada: los links los abre la persona. Si la tarea no es de reseñas o fotos, `pedido` viene null.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { id: { type: 'integer', description: 'El id de la tarea (list_tasks).' } }, required: ['id'] },
    run: async (a, ctx, env, _base, exec) => {
      const r = await llamarApi(env, ctx, exec, 'GET', `/tasks/${Number(a.id)}/contactar-cliente`) as ContactoTarea;
      if (!r.pedido || !r.mensaje) return { ...r, mensaje: null, nota: 'Esta tarea no pide reseña ni fotos al cliente.' };
      const whatsapp = whatsappLink(r.telefono, r.mensaje.texto);
      const mail = r.email ? `mailto:${r.email}?subject=${encodeURIComponent(r.mensaje.asunto)}&body=${encodeURIComponent(r.mensaje.texto)}` : null;
      return {
        ...r,
        links: { darwin: r.darwin, whatsapp, mail },
        sin_datos: [!r.darwin && 'Darwin', !whatsapp && 'WhatsApp', !mail && 'mail'].filter(Boolean),
      };
    },
  },
  {
    name: 'mensajes_cliente_config',
    description: 'El link para dejar la reseña en Google que va en los mensajes sugeridos de las tareas de reseñas y fotos. Sin `link_resena`, '
      + 'dice el que hay. Con `link_resena` lo cambia (administradores; "" lo saca y el mensaje pide la reseña sin link).',
    inputSchema: { type: 'object', properties: { link_resena: { type: 'string', description: 'El link de Google para pedir reseñas (https://…).' } } },
    run: async (a, ctx, env, _base, exec) => (a.link_resena === undefined
      ? llamarApi(env, ctx, exec, 'GET', '/mensajes-cliente')
      : llamarApi(env, ctx, exec, 'PUT', '/mensajes-cliente', { body: { link_resena: a.link_resena } })),
  },
];
