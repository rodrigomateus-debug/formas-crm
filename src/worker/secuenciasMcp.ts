import type { Ctx, Env, User } from './env';
import { llamarApi, type Exec } from './mcpPuente';
import { ESTADOS_TANDA, puedeArmar, puedeVerSecuencias } from './secuencias';

// Secuencias desde Claude (docs/SECUENCIAS.md): por las mismas rutas que la pantalla, con los mismos permisos.

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean; ver?: (u: User) => boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

const ID = { type: 'integer', description: 'El número de la secuencia, como lo devuelve `secuencias`.' };
const TAREA = { type: 'integer', description: 'El número de la tarea del seguimiento, como lo devuelve `secuencia_seguimientos`.' };
const TEXTO = 'Texto simple, sin firma (se agrega sola). Variables: {{nombre}} (nombre de pila; si falta, se omite), {{empresa}} y {{catalogo}} (el link personal al catálogo; sin ella, va al final).';

export const SECUENCIAS_TOOLS: Tool[] = [
  {
    name: 'secuencias',
    description: 'Secuencias de mails: una tanda es un mail personalizado, con su catálogo, que sale desde la casilla de la comercial a muchos de sus contactos. Sin `id`, la lista '
      + '(las propias y las de quienes puede ver; Marketing y administradores, todas). Con `id`: el mail, el estado, cuántos salieron, faltan, rebotaron o se dieron de baja, a quiénes no les sale y por qué, qué pasó y los resultados '
      + '(`resultados`: respondieron, miraron el catálogo, abrieron). Las aperturas son estimadas: algunos correos cargan las imágenes solos y otros las bloquean. Para saber quién tiene interés, usá las respuestas y el catálogo.',
    readOnly: true, ver: puedeVerSecuencias,
    inputSchema: { type: 'object', properties: { id: ID } },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', a.id ? `/secuencias/${Number(a.id)}` : '/secuencias'),
  },
  {
    name: 'secuencia_envios',
    description: 'Contacto por contacto de una secuencia: si salió, cuándo, si respondió, cuánto miró del catálogo (páginas y segundos), cuántas veces abrió (estimado), si rebotó, se dio de baja o por qué no sale. '
      + '`estado` filtra: «interesado» son quienes respondieron o miraron el catálogo. De a 100 (`siguiente` va en `despues`).',
    readOnly: true, ver: puedeVerSecuencias,
    inputSchema: { type: 'object', properties: { id: ID, estado: { type: 'string', enum: ['pendiente', 'enviado', 'salteado', 'error', 'dudoso', 'cancelado', 'rebote', 'baja', 'interesado', 'respondio', 'miro_catalogo', 'abrio', 'sin_abrir'] },
      limite: { type: 'integer' }, despues: { type: 'integer' } }, required: ['id'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', `/secuencias/${Number(a.id)}/envios`, { query: { estado: a.estado, limite: a.limite, despues: a.despues } }),
  },
  {
    name: 'secuencias_por_comercial',
    description: 'Compara los resultados de las secuencias de cada comercial: cuántas mandó, a cuántas personas, cuántas respondieron, miraron el catálogo, abrieron (estimado), rebotaron o pidieron la baja. Solo de quienes la persona puede ver.',
    readOnly: true, ver: puedeVerSecuencias,
    inputSchema: { type: 'object', properties: { dias: { type: 'integer', description: 'Solo las que empezaron en los últimos N días. Sin esto, todas.' } } },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', '/secuencias/por-comercial', { query: { dias: a.dias } }),
  },
  {
    name: 'secuencia_seguimientos',
    description: 'Los interesados de las secuencias: quienes miraron el catálogo o abrieron varias veces y no contestaron. Al día hábil siguiente, cada uno tiene una tarea con el mail de seguimiento escrito. Sin `tarea`, los abiertos '
      + '(con `cerrados`, también los que ya salieron o se cerraron). Con `tarea`: qué hizo, el asunto y el texto del mail.',
    readOnly: true, ver: puedeVerSecuencias,
    inputSchema: { type: 'object', properties: { tarea: TAREA, cerrados: { type: 'boolean' } } },
    run: (a, ctx, env, _b, exec) => (a.tarea ? llamarApi(env, ctx, exec, 'GET', `/secuencias/seguimientos/${Number(a.tarea)}`)
      : llamarApi(env, ctx, exec, 'GET', '/secuencias/seguimientos', { query: { cerrados: a.cerrados ? 1 : undefined } })),
  },
  {
    name: 'secuencia_seguimiento_escribir',
    description: 'Cambia el borrador de un seguimiento propio. No manda nada. Con `texto`, guarda ese mail tal cual (incluí la firma, como viene en el borrador). Sin `texto`, lo escribe el Hub; `pedido` dice qué cambiar. '
      + 'El mail no tiene que decir que sabemos que abrió el mail o miró el catálogo.',
    ver: puedeArmar,
    inputSchema: { type: 'object', properties: { tarea: TAREA, texto: { type: 'string' }, pedido: { type: 'string' } }, required: ['tarea'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', `/secuencias/seguimientos/${Number(a.tarea)}/escribir`, { body: a.texto ? { texto: a.texto, guardar: true } : { pedido: a.pedido } }),
  },
  {
    name: 'secuencia_seguimiento_mandar',
    description: 'Manda un seguimiento propio desde la casilla de la persona, en la misma conversación, y completa la tarea. Es un mail real a un cliente: mostrale antes el destinatario y el texto, y usala solo si la persona lo confirma. '
      + 'Con `texto` manda ese; sin `texto`, el borrador guardado.',
    ver: puedeArmar,
    inputSchema: { type: 'object', properties: { tarea: TAREA, texto: { type: 'string' } }, required: ['tarea'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', `/secuencias/seguimientos/${Number(a.tarea)}/mandar`, { body: { texto: a.texto } }),
  },
  {
    name: 'secuencia_guardar',
    description: 'Crea una secuencia en borrador (sin `id`) o cambia una propia que está en borrador. No manda nada. El catálogo sale de `documentos`.',
    ver: puedeArmar,
    inputSchema: { type: 'object', properties: { id: ID, nombre: { type: 'string' }, asunto: { type: 'string' }, texto: { type: 'string', description: TEXTO },
      document_id: { type: ['integer', 'null'], description: 'El catálogo, de `documentos`. null: sin catálogo.' } } },
    run: ({ id, ...body }, ctx, env, _b, exec) => (id ? llamarApi(env, ctx, exec, 'PUT', `/secuencias/${Number(id)}`, { body }) : llamarApi(env, ctx, exec, 'POST', '/secuencias', { body })),
  },
  {
    name: 'secuencia_borrar',
    description: 'Borra una secuencia propia que está en borrador.',
    ver: puedeArmar,
    inputSchema: { type: 'object', properties: { id: ID }, required: ['id'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'DELETE', `/secuencias/${Number(a.id)}`),
  },
  {
    name: 'secuencia_copiar',
    description: 'Crea una secuencia nueva en borrador con el mail y el catálogo de otra. Con `con_contactos`, también sus contactos (los que la persona puede editar).',
    ver: puedeArmar,
    inputSchema: { type: 'object', properties: { id: ID, nombre: { type: 'string' }, con_contactos: { type: 'boolean' } }, required: ['id'] },
    run: ({ id, ...body }, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', `/secuencias/${Number(id)}/copiar`, { body }),
  },
  {
    name: 'secuencia_contactos',
    description: 'Suma o saca contactos de una secuencia propia en borrador. Para sumar, una de tres: `contact_ids`, `de_secuencia` (los mismos de otra) o `filtro` (como en search_records: q, filters, groups). '
      + 'Solo entran los contactos que la persona puede editar. Las bajas, los rebotes, los proveedores y quienes recibieron otra en los últimos 7 días quedan afuera solos; '
      + '`aunque_reciente` incluye a estos últimos, solo si la persona lo pide.',
    ver: puedeArmar,
    inputSchema: { type: 'object', properties: { id: ID, accion: { type: 'string', enum: ['sumar', 'sacar'] }, contact_ids: { type: 'array', items: { type: 'integer' } },
      de_secuencia: { type: 'integer' }, filtro: { type: 'object', properties: { q: { type: 'string' }, filters: { type: 'array', items: { type: 'object' } }, groups: { type: 'array', items: { type: 'array', items: { type: 'object' } } } } },
      aunque_reciente: { type: 'boolean' }, todos: { type: 'boolean', description: 'Con accion «sacar»: vacía la lista.' } }, required: ['id', 'accion'] },
    run: ({ id, accion, ...body }, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', `/secuencias/${Number(id)}/contactos${accion === 'sacar' ? '/sacar' : ''}`, { body }),
  },
  {
    name: 'secuencia_vista_previa',
    description: 'El mail como le llega a un contacto de la secuencia (`contact_id`, o el primero), a cuántos sale, a quiénes no y qué falta. Trae `version`, que pide `secuencia_programar`. '
      + 'Mostrale a la persona el asunto, el texto y a cuántos sale antes de programar.',
    readOnly: true, ver: puedeVerSecuencias,
    inputSchema: { type: 'object', properties: { id: ID, contact_id: { type: 'integer' } }, required: ['id'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', `/secuencias/${Number(a.id)}/vista-previa`, { query: { contact_id: a.contact_id } }),
  },
  {
    name: 'secuencia_prueba',
    description: 'Manda el mail de una secuencia propia solo a la casilla de la misma persona, para verlo en Gmail.',
    ver: puedeArmar,
    inputSchema: { type: 'object', properties: { id: ID }, required: ['id'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', `/secuencias/${Number(a.id)}/prueba`),
  },
  {
    name: 'secuencia_programar',
    description: 'Manda una secuencia propia a sus contactos, desde la casilla de la persona. Son mails reales a clientes: usala solo después de mostrarle `secuencia_vista_previa` y de que la persona apruebe el mail y a cuántos sale. '
      + 'Sale de a pocos, en días hábiles y en horario.',
    ver: puedeArmar,
    inputSchema: { type: 'object', properties: { id: ID, version: { type: 'string', description: 'La `version` de la vista previa que aprobó la persona.' },
      cuando: { type: 'string', description: 'Día y hora de Argentina, como 2026-12-10 09:30. Sin esto, arranca ahora.' } }, required: ['id', 'version'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', `/secuencias/${Number(a.id)}/programar`, { body: { version: a.version, cuando: a.cuando } }),
  },
  {
    name: 'secuencia_estado',
    description: `Pausa, reanuda, cancela o desprograma una secuencia (estados: ${ESTADOS_TANDA.join(', ')}). desprogramar la vuelve a borrador si todavía no salió ninguno. cancelar no se deshace: a los que faltan no les sale. `
      + 'Un administrador puede pausar y cancelar las de otros.',
    ver: puedeArmar,
    inputSchema: { type: 'object', properties: { id: ID, accion: { type: 'string', enum: ['pausar', 'reanudar', 'cancelar', 'desprogramar'] } }, required: ['id', 'accion'] },
    run: (a, ctx, env, _b, exec) => {
      if (!['pausar', 'reanudar', 'cancelar', 'desprogramar'].includes(a.accion)) throw new Error('La acción es pausar, reanudar, cancelar o desprogramar.');
      return llamarApi(env, ctx, exec, 'POST', `/secuencias/${Number(a.id)}/${a.accion}`);
    },
  },
  {
    name: 'secuencia_firma',
    description: 'La firma de la persona en sus secuencias (Gmail no la agrega sola). Sin `firma`, la muestra; con `firma`, la cambia. Texto simple.',
    ver: puedeArmar,
    inputSchema: { type: 'object', properties: { firma: { type: 'string' } } },
    run: (a, ctx, env, _b, exec) => (a.firma === undefined ? llamarApi(env, ctx, exec, 'GET', '/secuencias/firma') : llamarApi(env, ctx, exec, 'PUT', '/secuencias/firma', { body: { firma: a.firma } })),
  },
  {
    name: 'secuencias_config',
    description: 'Si las secuencias están prendidas, el horario y los topes.',
    readOnly: true, ver: puedeVerSecuencias,
    inputSchema: { type: 'object', properties: {} },
    run: (_a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', '/secuencias/config'),
  },
  {
    name: 'secuencias_guardar_config',
    description: 'Solo administradores. `activo` en false frena todas las secuencias al instante. `usuarios`: ids de quienes pueden mandar (la lista completa, reemplaza a la anterior). '
      + 'Con `correr`: true hace ahora lo que el Hub hace cada 5 minutos. Prenderla habilita mails reales a clientes: solo si el administrador lo pide.',
    ver: (u) => u.role === 'admin',
    inputSchema: { type: 'object', properties: { activo: { type: 'boolean' }, usuarios: { type: 'array', items: { type: 'integer' } }, por_dia: { type: 'integer', description: 'Tope de mails por día y casilla (1 a 1000).' },
      por_corrida: { type: 'integer', description: 'Mails cada 5 minutos por casilla (1 a 40).' }, desde: { type: 'string' }, hasta: { type: 'string' },
      rebotes_pct: { type: 'integer', description: 'Con más de este porcentaje de rebotes, la tanda se pausa sola.' }, medir: { type: 'boolean', description: 'Contar las aperturas (el mail lo avisa). En false, los mails salen sin la imagen que las cuenta.' },
      seguir: { type: 'boolean', description: 'Crear al día siguiente las tareas para seguir a los interesados.' }, seguir_por_dia: { type: 'integer', description: 'Tope de esas tareas por día y persona (1 a 50).' }, correr: { type: 'boolean' } } },
    run: async ({ correr, ...body }, ctx, env, _b, exec) => {
      const r = await llamarApi(env, ctx, exec, 'PUT', '/secuencias/config', { body });
      return correr === true ? { ...r, corrida: await llamarApi(env, ctx, exec, 'POST', '/secuencias/correr') } : r;
    },
  },
];
