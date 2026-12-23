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
      + '(también las que colabora), los WhatsApp de Darwin de sus clientes sin contestar hace más de una hora y sus negocios frenados (21 días en la etapa, 14 sin actividad, sin tarea abierta). Cada ítem trae `pestana` (decisiones o tareas). Cada ítem trae `semaforo` '
      + '(rojo: vencida, vence hoy o cliente esperando; amarillo: vence en 1 a 3 días hábiles; verde: después), `detalle`, `acciones`, '
      + '`recomendada` (clave de la acción) con `recomendacion`, y `link`. Un WhatsApp sale solo cuando le contestan en Darwin. '
      + 'Trae también los avisos que cargó su Claude (`bandeja_cargar`) y `decididos`: lo que la persona eligió en esos avisos o te delegó con «Que lo haga Claude» (avisos y tareas del Hub, `eleccion` «Que lo haga Claude») y falta hacer. `en_manos`: lo que tiene su Claude (`en_curso`) y lo que terminó hoy (`listo`, con `resultado`); `pasada`: la última y la próxima. Al mirarla desde acá queda anotada la pasada de su Claude. `hub`: si el Hub hace las pasadas por la persona (bandeja_hub).',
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
      + 'Para un aviso con `mail` («Contestarle», clave «aviso:N»), la respuesta a ese mail, leyendo el hilo en el momento. '
      + 'No manda nada. Mostráselo a la persona antes de `bandeja_mandar`.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { clave: CLAVE }, required: ['clave'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/bandeja/borrador', { body: { clave: a.clave } }),
  },
  {
    name: 'bandeja_mandar',
    description: 'Manda el mail de una tarea de `bandeja` al cliente desde la casilla de la persona, lo deja en la ficha y completa la tarea. '
      + 'Con un aviso («Contestarle»), la respuesta sale en el mismo hilo y el aviso queda hecho. '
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
      + 'Lo que la persona elige aparece en `decididos` de `bandeja`: hacelo en tu próxima pasada y cerralo con `bandeja_resolver`. '
      + 'Negocios (origen negocio): si un mail o un WhatsApp muestra que un negocio de la persona avanzó o se cayó (pidió cotización, la aprobó, mandó la OC, '
      + 'dijo que no), cargá la sugerencia con una opción que lo mueve: { texto: «Pasar a Envío de cotización», negocio: id, etapa: id de la etapa } '
      + '(ids con search_records y list_pipelines). Esa opción la hace el Hub en el momento al tocarla, con los permisos y los campos obligatorios de la pantalla. '
      + 'Antes de cargar, fijate en el origen si ya está resuelto (el mail ya tiene respuesta, la invitación ya se aceptó, el pago ya salió, la reunión '
      + 'ya pasó): eso no se carga. El Hub tampoco vuelve a cargar lo que la persona resolvió, descartó o te delegó en los últimos 30 días (misma clave, '
      + 'mismo link o mismo título): lo devuelve en `ya_resueltos`. Para volver a abrir uno a propósito (no pudiste hacerlo, o un mail nuevo lo reabre), '
      + '`reabrir: true` explicando en la deducción qué pasó. Cada aviso es algo que hacés vos cuando la persona toca el botón: poné en `boton` '
      + 'la acción («Facturar», «Aceptar la invitación», «Pedirle el reemplazo a Adaly») y en `recomendacion` qué vas a hacer, nunca '
      + 'instrucciones para que lo haga la persona («Abrí… y emití…»). `sensible: true` es lo que no se deshace (facturar, emitir, firmar): '
      + 'se hace igual, con una confirmación en la app. Solo un pago (título que empieza con Pagar, Abonar, Transferir) no lo hacés: ahí poné '
      + '`opciones` que sí puedas hacer (avisarle a quien paga, dar de baja). '
      + 'Hasta 30 por vez; vencen a los 14 días.',
    inputSchema: {
      type: 'object', required: ['items'],
      properties: {
        items: {
          type: 'array', maxItems: 30,
          items: {
            type: 'object', required: ['origen', 'clave', 'titulo'],
            properties: {
              origen: { type: 'string', enum: ['calendar', 'mail', 'suscripcion', 'oportunidad', 'negocio', 'otro'] },
              clave: { type: 'string' }, titulo: { type: 'string' }, detalle: { type: 'string' }, link: { type: 'string' },
              sensible: { type: 'boolean', description: 'Algo que no se deshace (facturar, emitir): la app pide confirmar antes de pasártelo. Un pago no se delega.' },
              boton: { type: 'string', description: 'El botón con el que la persona te lo pasa, hasta 40 letras: «Facturar», «Aceptar la invitación». Sin esto, «Que lo haga Claude».' },
              reabrir: { type: 'boolean', description: 'Volver a abrir uno ya resuelto, descartado o delegado (explicá por qué en la deducción).' },
              vence_at: { type: 'string' }, deduccion: { type: 'string' }, recomendacion: { type: 'string' },
              opciones: { type: 'array', maxItems: 3, items: { anyOf: [{ type: 'string' }, {
                type: 'object', required: ['texto', 'negocio', 'etapa'],
                properties: { texto: { type: 'string' }, negocio: { type: 'integer' }, etapa: { type: 'string' } },
              }] } },
            },
          },
        },
      },
    },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/bandeja/cargar', { body: { items: a.items } }),
  },
  {
    name: 'bandeja_elegir',
    description: 'Elige una de las `opciones` de un aviso (por su número, desde 0), como el botón de la app. La que mueve un negocio se hace en el momento '
      + '(`hecho: true`); las demás quedan en `decididos` hasta que se hacen.',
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
    description: 'Da por hecha una tarea o un aviso de `bandeja` (la tarea se completa en Tareas). Usala cuando la persona confirme que ya lo hizo, '
      + 'cuando termines algo de `decididos` (si es una tarea delegada, clave «aviso:…» de origen «Tarea», se completa también la tarea) o cuando '
      + 'veas en el origen que ya está resuelto (el mail ya tiene respuesta, la invitación ya se aceptó, la reunión ya pasó).',
    inputSchema: { type: 'object', properties: { clave: CLAVE,
      resultado: { type: 'string', description: 'Al cerrar algo de `decididos`: qué hiciste, en una línea y en castellano («Le escribí a Ana; el borrador está en Decisiones»). La persona lo ve en «En manos de Claude».' } }, required: ['clave'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/bandeja/resolver', { body: { clave: a.clave, ...(a.resultado ? { resultado: a.resultado } : {}) } }),
  },
  {
    name: 'bandeja_delegar',
    description: '«Que lo haga Claude»: deja una tarea («tarea:123») o un aviso sin opciones («aviso:123») de `bandeja` para que lo haga el Claude de la '
      + 'persona en su próxima pasada: aparece en `decididos` y se cierra con `bandeja_resolver`. Mientras, la tarea no se muestra. Lo sensible no se delega. '
      + 'Con `texto` («Otra cosa…» de la app) va lo que la persona escribió a mano: llega en `decididos` como `eleccion` y vale también en avisos con '
      + 'opciones, sensibles, tareas y negocios frenados.',
    inputSchema: { type: 'object', properties: { clave: CLAVE, texto: { type: 'string', description: 'Lo que la persona quiere que haga su Claude, con sus palabras (3 a 500 caracteres).' } }, required: ['clave'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/bandeja/delegar', { body: { clave: a.clave, texto: a.texto } }),
  },
  {
    name: 'bandeja_deshacer',
    description: 'Deshace un «Que lo haga Claude» (o una opción elegida) mientras el Claude de la persona todavía no lo hizo: clave «aviso:123», la que '
      + 'devuelve `bandeja_delegar` en `aviso` o la de `en_manos`. El aviso vuelve a abierto; una tarea o un negocio delegados vuelven a aparecer.',
    inputSchema: { type: 'object', properties: { clave: CLAVE }, required: ['clave'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/bandeja/deshacer', { body: { clave: a.clave } }),
  },
  {
    name: 'bandeja_negocio',
    description: 'Para un negocio frenado de `bandeja` (clave «negocio:123», pestaña Decisiones): `accion` «seguimiento» crea una tarea de llamada para '
      + 'el próximo día hábil vinculada al negocio y su contacto; «cierre» corre la fecha de cierre 2 semanas. Con los permisos de la pantalla.',
    inputSchema: { type: 'object', properties: { clave: { type: 'string' }, accion: { type: 'string', enum: ['seguimiento', 'cierre'] } }, required: ['clave', 'accion'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/bandeja/negocio', { body: { clave: a.clave, accion: a.accion } }),
  },
  {
    name: 'bandeja_whatsapp_borrador',
    description: 'Para un WhatsApp que espera respuesta en `bandeja` (clave «whatsapp:…»): Claude escribe la respuesta con lo que el Hub sabe de la '
      + 'conversación (resumen de Darwin, mensajes cargados, datos de la IA). No manda nada: mostráselo a la persona antes de `bandeja_whatsapp_mandar`.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { clave: { type: 'string' } }, required: ['clave'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/bandeja/whatsapp/borrador', { body: { clave: a.clave } }),
  },
  {
    name: 'bandeja_whatsapp_mandar',
    description: 'Manda por Darwin (mismo canal de WhatsApp de la conversación) la respuesta a un WhatsApp de `bandeja`, la deja en la ficha del contacto '
      + 'y la conversación deja de esperar. Solo con el texto aprobado por la persona y dentro de las 24 horas del último mensaje del cliente.',
    inputSchema: { type: 'object', properties: { clave: { type: 'string' }, texto: { type: 'string' } }, required: ['clave', 'texto'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/bandeja/whatsapp/mandar', { body: { clave: a.clave, texto: a.texto } }),
  },
  {
    name: 'bandeja_hub',
    description: 'Prioridades «Activar»: el Hub hace las pasadas por quien usa el conector (cada hora, lunes a viernes de 7 a 20): lee sus mails nuevos de la '
      + 'bandeja de entrada y sus reuniones de hoy y mañana (solo lectura) y deja como avisos privados lo que necesita algo suyo; un mail que espera '
      + 'respuesta trae «Contestarle» (bandeja_borrador y bandeja_mandar con la clave «aviso:N»: sale desde su casilla, en el mismo hilo). Sin `activo` '
      + 'dice el estado (`disponible`, `activo`, `pasada_at`, `proxima`, `error`); con `activo` true o false lo prende o lo apaga, solo para sí mismo. '
      + 'Quien tiene su Claude pasando por Prioridades no lo necesita: mientras su Claude pase, el Hub no pasa. Solo casillas del dominio de Formas.',
    inputSchema: { type: 'object', properties: { activo: { type: 'boolean', description: 'true lo prende (y hace la primera pasada), false lo apaga' } } },
    run: (a, ctx, env, _base, exec) => (a.activo === undefined ? llamarApi(env, ctx, exec, 'GET', '/bandeja/hub') : llamarApi(env, ctx, exec, 'POST', '/bandeja/hub', { body: { activo: a.activo } })),
  },
  {
    name: 'bandeja_plata',
    description: 'Pestaña «Plata» de Prioridades, por unidad de negocio (Formas Shop primero, Corporate, NoEstrés) y el total: `anio`, lo vendido en el año a hoy contra el objetivo del año (la suma de los meses cargados) y lo exigible a hoy, con semáforo; a una vendedora de Corporate, `por_cerrar` (sus negocios abiertos de la unidad) en lugar de por cobrar; venta del mes (pedidos de '
      + 'Finnegans sin IVA, cantidad y ticket), objetivo del mes de Finnegans y lo exigible a hoy con semáforo (solo a quien ve la unidad entera), '
      + 'a qué ritmo cerraría el mes, últimos 7 días contra los 7 anteriores con la estimación de los próximos 7, por cobrar y por facturar con '
      + 'los pedidos más grandes y, en Formas Shop y Corporate, la venta del mes por vendedora (en Corporate, con el objetivo personal de cada una, '
      + 'lo exigible a hoy y su semáforo; una vendedora de Corporate ve su propio objetivo). A quien ve la unidad entera, además `comparar`: el mes y el año a hoy '
      + 'contra los mismos días del año anterior (venta de Finnegans por día), en pesos (`ars`), en pesos del último IPC publicado (`ipc`) y en dólar '
      + 'MEP de cada día (`usd`); `indices` dice hasta qué mes hay IPC y la última cotización del MEP. '
      + 'Dirección ve todo; la gerencia, su unidad; una vendedora, lo suyo. '
      + 'Lado comercial y administradores.',
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    run: async (_a, ctx, env, base, exec) => {
      const r = await llamarApi(env, ctx, exec, 'GET', '/bandeja/plata');
      for (const u of r?.unidades ?? []) for (const k of ['cobrar', 'facturar']) for (const p of u?.[k]?.pedidos ?? []) p.link = `${base}${p.link}`;
      return r;
    },
  },
];
