import type { Ctx, Env, User } from './env';
import { ladoComercial } from './alcance';
import { llamarApi, type Exec } from './mcpPuente';

// Cotizaciones de formas.shop desde Claude (cotizaciones.ts, stp.ts). Pasan por las mismas rutas que la pantalla.
// Crear una clave de STP se hace solo en la pantalla: la clave se muestra una vez y no tiene que quedar en un chat.

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean; ver?: (u: User) => boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

const admin = (u: User) => u.role === 'admin';
const comercial = (u: User) => admin(u) || ladoComercial(u);

export const COTIZACIONES_TOOLS: Tool[] = [
  {
    name: 'cotizaciones_shop',
    description: 'Las cotizaciones hechas en formas.shop que entraron solas al Hub: las de un negocio (negocio_id), con link, productos, cantidades, total «desde» (la cantidad más chica de cada producto, sin IVA) '
      + 'y versiones anteriores; o, sin negocio_id, las que esperan que se les elija un negocio (las propias; un administrador, con todas=true, las de todos).',
    readOnly: true,
    inputSchema: { type: 'object', properties: { negocio_id: { type: 'integer' }, todas: { type: 'boolean', description: 'Solo administradores, sin negocio_id.' } } },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/cotizaciones', { query: a.negocio_id ? { negocio: a.negocio_id } : { sin_negocio: 1, todas: a.todas ? 1 : null } }),
  },
  {
    name: 'cotizacion_shop_vincular',
    description: 'Pone una cotización de formas.shop en un negocio (negocio_id), la saca de donde está (negocio_id null) o la descarta porque no corresponde a ninguno (descartada=true). Al ponerla queda la nota '
      + 'con el link en el negocio y el monto, solo si estaba vacío. No mueve la etapa: para eso, update_record.',
    ver: comercial,
    inputSchema: { type: 'object', properties: { id: { type: 'integer', description: 'El id de cotizaciones_shop (no el número).' }, negocio_id: { type: ['integer', 'null'] }, descartada: { type: 'boolean' } }, required: ['id'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'PATCH', `/cotizaciones/${Number(a.id)}`, {
      body: { ...(a.negocio_id !== undefined ? { negocio: a.negocio_id } : {}), ...(a.descartada !== undefined ? { descartada: a.descartada } : {}) } }),
  },
  {
    name: 'stp_config',
    description: 'Administradores: la conexión con formas.shop (STP): claves con su uso de los últimos 30 días, mails de la tienda ya asignados y los que todavía no se sabe de quién son. Las claves se crean solo en '
      + 'Configuración → Integraciones.',
    readOnly: true, ver: admin,
    inputSchema: { type: 'object', properties: {} },
    run: (_a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/stp/config'),
  },
  {
    name: 'stp_clave_activa',
    description: 'Administradores: apaga (activa=false) o vuelve a prender una clave de STP (id de stp_config). Apagada, formas.shop deja de ver negocios y de mandar cotizaciones al instante. Confirmalo antes con la persona.',
    ver: admin,
    inputSchema: { type: 'object', properties: { id: { type: 'integer' }, activa: { type: 'boolean' } }, required: ['id', 'activa'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'PATCH', `/stp/claves/${Number(a.id)}`, { body: { activa: a.activa } }),
  },
  {
    name: 'stp_mail_persona',
    description: 'Administradores: dice de quién es un mail de formas.shop que el Hub no reconoce. Vale para las próximas cotizaciones y para las que ya habían llegado con ese mail.',
    ver: admin,
    inputSchema: { type: 'object', properties: { mail: { type: 'string' }, user_id: { type: 'integer', description: 'De list_users.' } }, required: ['mail', 'user_id'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'PUT', '/stp/mails', { body: { mail: a.mail, user_id: a.user_id } }),
  },
];
