import type { Ctx, Env, User } from './env';
import { llamarApi, type Exec } from './mcpPuente';

// Prioridades desde Claude (bandeja.ts): por las mismas rutas que la app, con los mismos permisos (mcpPuente.ts).

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean; ver?: (u: User) => boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

const CLAVE = { type: 'string', description: 'La clave, como la devuelve `bandeja` («tarea:123» o «aviso:123»).' };

export const BANDEJA_TOOLS: Tool[] = [
  {
    name: 'bandeja',
    description: 'Pendientes de quien usa el conector, por urgencia (lo mismo que la app /prioridades): sus tareas abiertas vencidas o de los próximos 7 días '
      + '(también las que colabora) y los WhatsApp de Darwin de sus clientes sin contestar hace más de 24 horas. Cada ítem trae `semaforo` '
      + '(rojo: vencida, vence hoy o cliente esperando; amarillo: vence en 1 a 3 días hábiles; verde: después), `detalle`, `acciones`, '
      + '`recomendada` (clave de la acción) con `recomendacion`, y `link`. Un WhatsApp sale solo cuando le contestan en Darwin. '
      + 'Trae también los avisos que cargó su Claude (`bandeja_cargar`) y `decididos`: lo que la persona eligió en esos avisos y falta hacer.',
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    run: async (_a, ctx, env, base, exec) => {
      const r = await llamarApi(env, ctx, exec, 'GET', '/bandeja');
      for (const it of r.items ?? []) if (typeof it.link === 'string' && it.link.startsWith('/')) it.link = `${base}${it.link}`;
      return r;
    },
  },
  {
    name: 'bandeja_posponer',
    description: 'Pospone una tarea de `bandeja` moviéndole el vencimiento en Tareas. '
      + '`hasta`: «manana» (el próximo día hábil, por defecto), «lunes» o una fecha YYYY-MM-DD; queda para las 9.',
    inputSchema: { type: 'object', properties: { clave: CLAVE, hasta: { type: 'string' } }, required: ['clave'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/bandeja/posponer', { body: { clave: a.clave, hasta: a.hasta } }),
  },
  {
    name: 'bandeja_borrador',
    description: 'Para una tarea de `bandeja` con la acción `mail`: Claude escribe el mail al cliente (asunto y texto) con lo último que se habló. '
      + 'No manda nada. Mostráselo a la persona antes de `bandeja_mandar`.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { clave: CLAVE }, required: ['clave'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/bandeja/borrador', { body: { clave: a.clave } }),
  },
  {
    name: 'bandeja_mandar',
    description: 'Manda el mail de una tarea de `bandeja` al cliente desde la casilla de la persona, lo deja en la ficha y completa la tarea. '
      + 'Solo después de que la persona apruebe el asunto y el texto.',
    inputSchema: { type: 'object', properties: { clave: CLAVE, asunto: { type: 'string' }, texto: { type: 'string' } }, required: ['clave', 'asunto', 'texto'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/bandeja/mandar', { body: { clave: a.clave, asunto: a.asunto, texto: a.texto } }),
  },
  {
    name: 'bandeja_cargar',
    description: 'Carga en la app Prioridades de quien usa el conector avisos que encontraste en SUS conectores (Gmail, Calendar…): solo los ve esa persona. '
      + 'Cargá lo que pide hacer algo y el Hub no tiene ya como tarea: reuniones de hoy y mañana para preparar o confirmar (origen calendar), '
      + 'mails que esperan respuesta y no son de clientes del Hub (mail), suscripciones o servicios que vencen, cobran o se pueden dar de baja (suscripcion), '
      + 'y oportunidades de venta que aparecen en mails o reuniones (oportunidad). Nada de publicidad ni avisos automáticos. '
      + 'Cada item: `origen`, `clave` (el id del evento o del mail, para no repetir: cargar de nuevo actualiza), `titulo` corto en infinitivo '
      + '(«Confirmar la reunión con Acme»), `detalle` (una línea con el dato que importa), `link` https al mail o evento, `vence_at` ISO si tiene fecha, '
      + '`deduccion` (lo que sacaste en limpio cruzando datos: «es la 3.ª vez que pide precio, está por comprar»), `recomendacion` (tu sugerencia) '
      + 'y, si hay que decidir algo, `opciones` (hasta 3, la recomendada primero, cosas que vos podés hacer después: «Aceptar la reunión», «Dar de baja»). '
      + 'Lo que la persona elige aparece en `decididos` de `bandeja`: hacelo en tu próxima pasada y cerralo con `bandeja_resolver`. Hasta 30 por vez; vencen a los 14 días.',
    inputSchema: {
      type: 'object', required: ['items'],
      properties: {
        items: {
          type: 'array', maxItems: 30,
          items: {
            type: 'object', required: ['origen', 'clave', 'titulo'],
            properties: {
              origen: { type: 'string', enum: ['calendar', 'mail', 'suscripcion', 'oportunidad', 'otro'] },
              clave: { type: 'string' }, titulo: { type: 'string' }, detalle: { type: 'string' }, link: { type: 'string' },
              vence_at: { type: 'string' }, deduccion: { type: 'string' }, recomendacion: { type: 'string' },
              opciones: { type: 'array', maxItems: 3, items: { type: 'string' } },
            },
          },
        },
      },
    },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/bandeja/cargar', { body: { items: a.items } }),
  },
  {
    name: 'bandeja_elegir',
    description: 'Elige una de las `opciones` de un aviso (por su número, desde 0), como el botón de la app. Queda en `decididos` hasta que se hace.',
    inputSchema: { type: 'object', properties: { clave: { type: 'string' }, opcion: { type: 'integer' } }, required: ['clave', 'opcion'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/bandeja/elegir', { body: { clave: a.clave, opcion: a.opcion } }),
  },
  {
    name: 'bandeja_descartar',
    description: 'Saca de Prioridades un aviso cargado con `bandeja_cargar` («No me interesa»). Para darlo por hecho, `bandeja_resolver`.',
    inputSchema: { type: 'object', properties: { clave: { type: 'string', description: '«aviso:123», como la devuelve `bandeja`.' } }, required: ['clave'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/bandeja/descartar', { body: { clave: a.clave } }),
  },
  {
    name: 'bandeja_resolver',
    description: 'Da por hecha una tarea de `bandeja` (la completa en Tareas). Solo cuando la persona confirme que ya la hizo.',
    inputSchema: { type: 'object', properties: { clave: CLAVE }, required: ['clave'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/bandeja/resolver', { body: { clave: a.clave } }),
  },
];
