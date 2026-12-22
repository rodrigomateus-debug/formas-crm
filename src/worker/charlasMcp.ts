import type { Ctx, Env, User } from './env';
import { llamarApi, type Exec } from './mcpPuente';

// Charla semanal con la IA desde Claude (charlas.ts, docs/CHARLAS.md). Por las rutas de la pantalla (mcpPuente.ts): cada una
// ve y revisa lo suyo (el back office, también lo de quienes atiende; los administradores, todo) y la configuración es de los
// administradores. La charla de voz en sí queda en la pantalla («Mi charla»): necesita el micrófono de la persona.

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean; ver?: (u: User) => boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

const admin = (u: User) => u.role === 'admin';
const DATOS = {
  type: 'object',
  description: 'Corrección antes de aprobar, según el tipo: etapa {stage_id, extra: {campo: valor} con los datos que pide la etapa, como motivo_de_cierre_perdido}, cierre {fecha AAAA-MM-DD}, monto {monto}, proximo_paso y nota {texto}, tarea {titulo, vence AAAA-MM-DD o null}, mail {email, asunto, texto}.',
};

export const CHARLAS_TOOLS: Tool[] = [
  {
    name: 'charlas',
    description: 'Las charlas semanales con la IA (la entrevista de voz de cada vendedora): semana, estado (pendiente, en_curso, procesando, para_revisar, revisada, '
      + 'sin_datos, error), cuántos temas tuvo y cuántos cambios quedan para revisar. Cada una ve las suyas; los administradores, las de todas. Filtros: user_id, semana (el lunes, AAAA-MM-DD), estado.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { user_id: { type: 'integer' }, semana: { type: 'string' }, estado: { type: 'string' } } },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/charlas', { query: { user_id: a.user_id, semana: a.semana, estado: a.estado } }),
  },
  {
    name: 'charlas_equipo',
    description: 'Administradores: la charla de una semana de todo el equipo, con quien no la hizo («Las de todas»). Por persona: estado, `falta` (participa y no la hizo), `hechas` de las últimas `de` semanas, '
      + 'duración, cambios para revisar y guardados, y cuándo se le recordó. Sin `semana`, la actual.',
    readOnly: true, ver: admin,
    inputSchema: { type: 'object', properties: { semana: { type: 'string', description: 'El lunes, AAAA-MM-DD.' } } },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/charlas/equipo', { query: { semana: a.semana } }),
  },
  {
    name: 'charla_recordar',
    description: 'Administradores: les manda un recordatorio (campanita, y mail a quien tiene los avisos por mail) a las que no hicieron la charla de esta semana, o solo a las de `user_ids`. '
      + 'Como mucho uno por día a cada una: a las que ya se les recordó hoy las devuelve en `ya_avisadas`. Confirmá con la persona antes: les llega en el momento.',
    ver: admin,
    inputSchema: { type: 'object', properties: { user_ids: { type: 'array', items: { type: 'integer' } } } },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/charlas/recordar', { body: a.user_ids ? { user_ids: a.user_ids } : {} }),
  },
  {
    name: 'charla',
    description: 'Una charla semanal con todo: la agenda (los temas que pregunta la IA, por sección: lo que prometió, próximos cierres, negocios en riesgo, clientes que dejaron de comprar, '
      + 'cuentas para crecer, oportunidades y en qué la ayudamos), la transcripción, el resumen, lo que se habló en bullets, en qué pidió ayuda, a quién le salió el resumen por mail y las propuestas de cambios con su estado. '
      + '`prospectos`: los negocios sin cotizar y sin actividad, que no se hablan en la charla. `anterior`: lo que quedó guardado de la charla anterior y si se cumplió (hecho, pendiente en fecha o falta). '
      + '`acciones`: para quien hace la charla, si su Claude está pasando por Prioridades, qué negocios ya le pasó y a quién le escribió. `sacados`: los temas que sacó. `modo`: con validación o automático; `aplicando`: en automático, todavía se están guardando los cambios. '
      + 'Con id, esa charla; sin id, la de esta semana del usuario (o de user_id, para un administrador o back office): si todavía no existe, la arma.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { id: { type: 'integer' }, user_id: { type: 'integer' } } },
    run: (a, ctx, env, _base, exec) => (a.id
      ? llamarApi(env, ctx, exec, 'GET', `/charlas/${Number(a.id)}`)
      : llamarApi(env, ctx, exec, 'GET', '/charlas/mia', { query: { user_id: a.user_id } })),
  },
  {
    name: 'charla_rearmar_agenda',
    description: 'Vuelve a armar la agenda de una charla que todavía no empezó, con lo que está trabado hoy (por ejemplo, después de ponerse al día).',
    inputSchema: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', `/charlas/${Number(a.id)}/agenda`),
  },
  {
    name: 'charla_propuesta',
    description: 'Aprobar o descartar un cambio que propuso la IA después de la charla. Al aprobar se guarda en el Hub como si se hiciera en la pantalla (mismos permisos), '
      + 'con las correcciones de `datos` si se pasan. Aprobar una de tipo mail LO MANDA en el momento desde la casilla de quien hizo la charla (solo esa persona puede): mostrale antes a quién va, el asunto y el texto. '
      + 'Si trae `datos.revisar`, eso es lo que quedó dudoso. Confirmá con la persona antes de aprobar.',
    inputSchema: { type: 'object', properties: { id: { type: 'integer' }, accion: { type: 'string', enum: ['aprobar', 'descartar'] }, datos: DATOS }, required: ['id', 'accion'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', `/charlas/propuestas/${Number(a.id)}`, { body: { accion: a.accion, datos: a.datos } }),
  },
  {
    name: 'charla_aprobar_todas',
    description: 'Hace todos los cambios recomendados de una charla como están (el botón «Hacer todos los cambios recomendados»). Cada uno pasa por las reglas de la pantalla '
      + '(por ejemplo, los datos obligatorios al mover un negocio de etapa): lo que no se puede guardar queda «con error» con el motivo, para completarlo con charla_propuesta, '
      + 'y vuelve en `errores`; `guardados` dice cuántos se hicieron. Incluye mandar los mails que quedaron claros. Confirmá con la persona antes.',
    inputSchema: { type: 'object', properties: { id: { type: 'integer', description: 'La charla.' } }, required: ['id'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', `/charlas/${Number(a.id)}/aprobar-todas`),
  },
  {
    name: 'charla_temas',
    description: 'Cambia de qué se habla en la charla semanal, mientras no empezó: «agregar» un tema (texto, o un negocio o empresa con record_id y tipo, más lo que quiere hablar en texto), '
      + '«sacar» uno («No hablarlo esta semana»: por record_id, o por clave si lo agregó sin registro) y «volver» a poner lo que sacó (record_id, o sin nada, todos).',
    inputSchema: {
      type: 'object', required: ['id', 'accion'],
      properties: { id: { type: 'integer', description: 'La charla.' }, accion: { type: 'string', enum: ['agregar', 'sacar', 'volver'] }, texto: { type: 'string' },
        tipo: { type: 'string', enum: ['negocio', 'empresa'] }, record_id: { type: 'integer' }, clave: { type: 'string' } },
    },
    run: ({ id, ...b }, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', `/charlas/${Number(id)}/temas`, { body: b }),
  },
  {
    name: 'charla_mail',
    description: 'El mail de un tema (o de un prospecto quieto) de la charla semanal propia. Sin `mandar`, devuelve el borrador que escribe Claude y los contactos con mail. Con `mandar: true`, LO MANDA '
      + 'desde la casilla de quien hace la charla (email, asunto y texto) y queda en la ficha: mostrale antes a la persona a quién va y qué dice, y esperá su OK. '
      + 'Para que lo haga su Claude en Prioridades está bandeja_delegar (clave «negocio:<id>»).',
    inputSchema: {
      type: 'object', required: ['id', 'record_id'],
      properties: { id: { type: 'integer', description: 'La charla.' }, record_id: { type: 'integer', description: 'El negocio o la empresa del tema.' }, contacto_id: { type: 'integer' },
        mandar: { type: 'boolean' }, email: { type: 'string' }, asunto: { type: 'string' }, texto: { type: 'string' } },
    },
    run: ({ id, mandar, ...b }, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', `/charlas/${Number(id)}/mail${mandar === true ? '' : '/borrador'}`, { body: b }),
  },
  {
    name: 'charla_modo',
    description: 'Cómo termina la charla semanal del usuario: «validacion» (al final revisa los cambios y los aprueba juntos o de a uno; por defecto) o «automatico» (al cortar se guardan solos '
      + 'los cambios y salen los mails que pidió, sin preguntar; lo que no quedó claro espera revisión). Cada uno cambia el suyo y queda para las próximas. El actual lo dice `charla` en `modo`.',
    inputSchema: { type: 'object', properties: { modo: { type: 'string', enum: ['validacion', 'automatico'] } }, required: ['modo'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'PUT', '/charlas/modo', { body: { modo: a.modo } }),
  },
  {
    name: 'charlas_config',
    description: 'Administradores: la configuración de la charla semanal (si está activa, quiénes participan, qué día y a qué hora de Buenos Aires se arma la de la semana, '
      + 'el agente de ElevenLabs, el dólar para ordenar negocios en dólares, a quién le llega el resumen por mail de cada unidad y si están las claves). '
      + 'Con cambios (activa, participantes, dia 1–5, hora 0–23, agent_id, dolar, resumen_a {corporate, noestres, shop: [ids de usuario]}), los guarda.',
    ver: admin,
    inputSchema: {
      type: 'object',
      properties: {
        activa: { type: 'boolean' }, participantes: { type: 'array', items: { type: 'integer' } }, dia: { type: 'integer' }, hora: { type: 'integer' }, agent_id: { type: 'string' },
        dolar: { type: 'number', description: 'Pesos por dólar.' },
        resumen_a: {
          type: 'object', description: 'A quién le llega el resumen por mail, por unidad de la vendedora: lista de ids de usuario (reemplaza la de esa unidad).',
          properties: { corporate: { type: 'array', items: { type: 'integer' } }, noestres: { type: 'array', items: { type: 'integer' } }, shop: { type: 'array', items: { type: 'integer' } } },
        },
      },
    },
    run: (a, ctx, env, _base, exec) => {
      const cambios = Object.fromEntries(Object.entries(a).filter(([k, v]) => ['activa', 'participantes', 'dia', 'hora', 'agent_id', 'dolar', 'resumen_a'].includes(k) && v !== undefined));
      return Object.keys(cambios).length
        ? llamarApi(env, ctx, exec, 'PUT', '/charlas/config', { body: cambios })
        : llamarApi(env, ctx, exec, 'GET', '/charlas/config');
    },
  },
];
