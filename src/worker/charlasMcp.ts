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
  description: 'Corrección antes de aprobar, según el tipo: etapa {stage_id, extra: {campo: valor} con los datos que pide la etapa, como motivo_de_cierre_perdido}, cierre {fecha AAAA-MM-DD}, monto {monto}, proximo_paso y nota {texto}, tarea {titulo, vence AAAA-MM-DD o null}.',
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
    name: 'charla',
    description: 'Una charla semanal con todo: la agenda (los temas que pregunta la IA y por qué), la transcripción, el resumen y las propuestas de cambios con su estado. '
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
      + 'con las correcciones de `datos` si se pasan. Confirmá con la persona antes de aprobar.',
    inputSchema: { type: 'object', properties: { id: { type: 'integer' }, accion: { type: 'string', enum: ['aprobar', 'descartar'] }, datos: DATOS }, required: ['id', 'accion'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', `/charlas/propuestas/${Number(a.id)}`, { body: { accion: a.accion, datos: a.datos } }),
  },
  {
    name: 'charla_aprobar_todas',
    description: 'Aprueba como están todos los cambios pendientes de una charla. Si alguno falla, sigue con el resto y lo devuelve en `errores`. Confirmá con la persona antes.',
    inputSchema: { type: 'object', properties: { id: { type: 'integer', description: 'La charla.' } }, required: ['id'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', `/charlas/${Number(a.id)}/aprobar-todas`),
  },
  {
    name: 'charlas_config',
    description: 'Administradores: la configuración de la charla semanal (si está activa, quiénes participan, qué día y a qué hora de Buenos Aires se arma la de la semana, '
      + 'el agente de ElevenLabs y si están las claves). Con cambios (activa, participantes, dia 1–5, hora 0–23, agent_id), los guarda.',
    ver: admin,
    inputSchema: {
      type: 'object',
      properties: {
        activa: { type: 'boolean' }, participantes: { type: 'array', items: { type: 'integer' } }, dia: { type: 'integer' }, hora: { type: 'integer' }, agent_id: { type: 'string' },
      },
    },
    run: (a, ctx, env, _base, exec) => {
      const cambios = Object.fromEntries(Object.entries(a).filter(([k, v]) => ['activa', 'participantes', 'dia', 'hora', 'agent_id'].includes(k) && v !== undefined));
      return Object.keys(cambios).length
        ? llamarApi(env, ctx, exec, 'PUT', '/charlas/config', { body: cambios })
        : llamarApi(env, ctx, exec, 'GET', '/charlas/config');
    },
  },
];
