import type { Ctx, Env, User } from './env';
import { HttpError } from './env';
import { ladoComercial } from './alcance';
import { llamarApi, type Exec } from './mcpPuente';

// LinkedIn desde Claude (inbound.ts, docs/LINKEDIN.md), por las mismas rutas que la pantalla. Conectar y desconectar Inbound Tools
// queda en Configuración → Integraciones: hay que iniciar sesión allá.

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean; ver?: (u: User) => boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

export const LINKEDIN_TOOLS: Tool[] = [
  {
    name: 'linkedin_permiso',
    description: 'Si la persona permite que el Hub lea su actividad y sus conversaciones de LinkedIn en Inbound Tools (el Hub guarda números y un resumen, '
      + 'no el texto de los mensajes). Sin `permite`, dice cómo está. Con `permite`, lo cambia: solo lo propio y SOLO si la persona lo pidió con sus palabras. '
      + 'Nadie lo puede cambiar por otra persona.',
    ver: (u) => u.role === 'admin' || ladoComercial(u),
    inputSchema: { type: 'object', properties: { permite: { type: 'boolean' } } },
    run: (a, ctx, env, _b, exec) => {
      if (a.permite !== undefined && typeof a.permite !== 'boolean') throw new HttpError(400, '`permite` va en true o false.');
      return a.permite === undefined ? llamarApi(env, ctx, exec, 'GET', '/linkedin/permiso') : llamarApi(env, ctx, exec, 'PUT', '/linkedin/permiso', { body: { permite: a.permite } });
    },
  },
  {
    name: 'linkedin_estado',
    description: 'LinkedIn en el Hub (administradores): si Inbound Tools está conectado y qué contestó cada comercial al permiso para leer lo suyo '
      + '(permite: true, false o null si todavía no contestó). Conectar o desconectar, desde Configuración → Integraciones.',
    readOnly: true,
    ver: (u) => u.role === 'admin',
    inputSchema: { type: 'object', properties: {} },
    run: async (_a, ctx, env, _b, exec) => ({
      conexion: await llamarApi(env, ctx, exec, 'GET', '/linkedin/conexion'),
      ...(await llamarApi(env, ctx, exec, 'GET', '/linkedin/permisos')),
    }),
  },
  {
    name: 'linkedin_actividad',
    description: 'La actividad de LinkedIn por comercial (Inbound Tools), entre dos fechas: invitaciones enviadas y aceptadas, personas contactadas, respuestas, '
      + 'comentarios, reacciones y visitas a perfiles. Los administradores ven a todos; cada comercial, lo suyo. `numeros: null`: no lo permitió o todavía no se '
      + 'leyó (mirá `permite` y `vinculada`). `conversaciones: false`: en Inbound Tools falta que permita leer las suyas. Llega hasta ayer. Por defecto, los últimos 30 días. '
      + '`contactadas` y `respuestas` cuentan a cada persona una vez por período, como Inbound Tools: no sumes las de dos períodos. En null: Inbound Tools no contestó, probá en un rato.',
    readOnly: true,
    ver: (u) => u.role === 'admin' || ladoComercial(u),
    inputSchema: { type: 'object', properties: { desde: { type: 'string', description: 'AAAA-MM-DD' }, hasta: { type: 'string', description: 'AAAA-MM-DD' } } },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', '/linkedin/actividad', { query: { desde: a.desde, hasta: a.hasta } }),
  },
  {
    name: 'linkedin_vincular',
    description: 'Administradores: quién es en el Hub una persona de Inbound Tools (no trae mail; el Hub la vincula sola si el nombre es igual). Sin argumentos, la lista. '
      + 'Con inbound_id y user_id la vincula; con user_id null la desvincula. Si no es evidente quién es, preguntá.',
    ver: (u) => u.role === 'admin',
    inputSchema: { type: 'object', properties: { inbound_id: { type: 'string' }, user_id: { anyOf: [{ type: 'integer' }, { type: 'null' }] } } },
    run: (a, ctx, env, _b, exec) => {
      if (!a.inbound_id) return llamarApi(env, ctx, exec, 'GET', '/linkedin/personas');
      if (a.user_id === undefined) throw new HttpError(400, 'Falta `user_id` (o null para desvincular).');
      return llamarApi(env, ctx, exec, 'PUT', `/linkedin/personas/${encodeURIComponent(a.inbound_id)}`, { body: { user_id: a.user_id } });
    },
  },
  {
    name: 'linkedin_contacto',
    description: 'La relación en LinkedIn con un contacto del Hub: con qué comercial habla, si respondió, de quién fue el último mensaje y qué día. Los resúmenes de '
      + 'cada día están en su actividad (get_record). El texto de los mensajes no está en el Hub.',
    readOnly: true,
    ver: (u) => u.role === 'admin' || ladoComercial(u),
    inputSchema: { type: 'object', properties: { contact_id: { type: 'integer' } }, required: ['contact_id'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', `/linkedin/contacto/${Number(a.contact_id)}`),
  },
  {
    name: 'linkedin_sugeridas',
    description: 'Conversaciones de LinkedIn de personas que no están vinculadas con un contacto del Hub, con un contacto del mismo nombre como sugerencia. Sin argumentos, la '
      + 'lista (cada comercial, las suyas). Con chat_id y contact_id confirma que es esa persona (guarda su LinkedIn en el contacto); con contact_id null, que no es. '
      + 'Confirmá SOLO si la persona lo dijo: el mismo nombre puede ser de otra persona.',
    ver: (u) => u.role === 'admin' || ladoComercial(u),
    inputSchema: { type: 'object', properties: { chat_id: { type: 'integer' }, contact_id: { anyOf: [{ type: 'integer' }, { type: 'null' }] } } },
    run: (a, ctx, env, _b, exec) => {
      if (a.chat_id == null) return llamarApi(env, ctx, exec, 'GET', '/linkedin/sugeridas');
      if (a.contact_id === undefined) throw new HttpError(400, 'Falta `contact_id` (o null si no es).');
      return llamarApi(env, ctx, exec, 'PUT', `/linkedin/sugeridas/${Number(a.chat_id)}`, { body: { contact_id: a.contact_id } });
    },
  },
  {
    name: 'linkedin_actualizar',
    description: 'Administradores: lee ahora de Inbound Tools los días que faltan y arma los resúmenes pendientes (de madrugada lo hace solo). Va de a tandas: dice cuántos quedan.',
    ver: (u) => u.role === 'admin',
    inputSchema: { type: 'object', properties: {} },
    run: (_a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', '/linkedin/actualizar', { body: {} }),
  },
];
