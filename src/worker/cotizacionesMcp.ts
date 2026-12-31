import type { Ctx, Env, User } from './env';
import { HttpError } from './env';
import type { Sugerencias } from './cotizacionesSugerencias';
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
    description: 'Las cotizaciones hechas en formas.shop que entraron solas al Hub: las de un negocio (negocio_id), con link para abrirla en la tienda, PDF, productos y cantidades (son opciones para el cliente: no se suman; '
      + 'desde y hasta dicen entre cuánto va cada opción, sin IVA), lo elegido como monto del negocio y versiones anteriores; o, sin negocio_id, las que esperan que se les elija un negocio (las propias; un administrador, con todas=true, las de todos).',
    readOnly: true,
    inputSchema: { type: 'object', properties: { negocio_id: { type: 'integer' }, todas: { type: 'boolean', description: 'Solo administradores, sin negocio_id.' } } },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/cotizaciones', { query: a.negocio_id ? { negocio: a.negocio_id } : { sin_negocio: 1, todas: a.todas ? 1 : null } }),
  },
  {
    name: 'cotizacion_shop_vincular',
    description: 'Pone una cotización de formas.shop en un negocio (negocio_id), la saca de donde está (negocio_id null) o la descarta porque no corresponde a ninguno (descartada=true). Al ponerla queda la nota '
      + 'con el link en el negocio. No mueve la etapa (para eso, update_record) ni toca el monto (para eso, cotizacion_shop_monto).',
    ver: comercial,
    inputSchema: { type: 'object', properties: { id: { type: 'integer', description: 'El id de cotizaciones_shop (no el número).' }, negocio_id: { type: ['integer', 'null'] }, descartada: { type: 'boolean' } }, required: ['id'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'PATCH', `/cotizaciones/${Number(a.id)}`, {
      body: { ...(a.negocio_id !== undefined ? { negocio: a.negocio_id } : {}), ...(a.descartada !== undefined ? { descartada: a.descartada } : {}) } }),
  },
  {
    name: 'cotizacion_shop_sugerencias',
    description: 'Para una cotización de formas.shop sin negocio: cómo se llamaría el negocio nuevo, en qué pipeline, la empresa (si hay una sola con ese nombre), otras empresas parecidas con quién las tiene asignadas y los negocios '
      + 'abiertos de la misma comercial que podrían ser la misma venta (por: empresa, cliente o productos). Miralo antes de vincularla o de crear un negocio.',
    readOnly: true, ver: comercial,
    inputSchema: { type: 'object', properties: { id: { type: 'integer', description: 'El id de cotizaciones_shop (no el número).' } }, required: ['id'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', `/cotizaciones/${Number(a.id)}/sugerencias`),
  },
  {
    name: 'cotizacion_shop_crear_negocio',
    description: 'Crea un negocio nuevo desde una cotización de formas.shop sin negocio y la deja ahí, con su PDF. Lo que no se pasa sale de cotizacion_shop_sugerencias (nombre, pipeline y empresa); queda a nombre de la comercial de la '
      + 'cotización y sin monto (se marca después con cotizacion_shop_monto). Si ya hay un negocio abierto parecido no crea nada y lo devuelve: preguntale a la persona si es ese (cotizacion_shop_vincular) y, si no lo es, '
      + 'repetí con aunque_haya_parecidos=true.',
    ver: comercial,
    inputSchema: { type: 'object', properties: { id: { type: 'integer', description: 'El id de cotizaciones_shop (no el número).' }, nombre: { type: 'string' },
      asociar: { type: 'array', items: { type: 'integer' }, description: 'Ids de la empresa y los contactos. Sin esto, la empresa sugerida; [] para ninguna.' }, pipeline: { type: 'string', description: 'De list_pipelines.' },
      propiedades: { type: 'object', description: 'Otras propiedades del negocio (nombre interno → valor), como dealstage. Sin amount.' }, aunque_haya_parecidos: { type: 'boolean' } }, required: ['id'] },
    run: async (a, ctx, env, _base, exec) => {
      const id = Number(a.id), s = await llamarApi(env, ctx, exec, 'GET', `/cotizaciones/${id}/sugerencias`) as Sugerencias & { numero: string; owner_id: number | null; estado: string; negocio: { id: number; nombre: string } | null };
      if (s.negocio) throw new HttpError(400, `Ya está en el negocio «${s.negocio.nombre}» (${s.negocio.id}).`);
      if (s.estado !== 'vigente') throw new HttpError(400, 'Está anulada en formas.shop.');
      if (s.owner_id == null) throw new HttpError(400, 'Primero hay que decir de quién es ese mail (stp_mail_persona).');
      if (s.negocios.length && a.aunque_haya_parecidos !== true) return { creado: false, motivo: 'Ya hay negocios abiertos parecidos: confirmá con la persona si es uno de estos.', negocios: s.negocios };
      const { amount: _, ...otras } = (a.propiedades ?? {}) as Record<string, unknown>;
      const deal = await llamarApi(env, ctx, exec, 'POST', '/records/deal', { body: {
        props: { ...(a.pipeline ?? s.pipeline ? { pipeline: a.pipeline ?? s.pipeline } : {}), ...otras, dealname: a.nombre?.trim() || s.nombre, owner_id: s.owner_id },
        associations: Array.isArray(a.asociar) ? a.asociar : s.empresa ? [s.empresa.id] : [] } }) as { id: number; name: string };
      try {
        const cot = await llamarApi(env, ctx, exec, 'PATCH', `/cotizaciones/${id}`, { body: { negocio: deal.id } });
        return { creado: true, negocio: { id: deal.id, nombre: deal.name }, cotizacion: cot };
      } catch (e) { throw new HttpError(500, `El negocio se creó (${deal.id}), pero la cotización no quedó ahí: ${(e as Error).message} Usá cotizacion_shop_vincular con ese negocio, sin crear otro.`); }
    },
  },
  {
    name: 'cotizacion_shop_monto',
    description: 'Dice qué opciones de una cotización de formas.shop son la oportunidad de verdad: de cada producto que va, una cantidad de las cotizadas. La suma pasa a ser el monto del negocio (pisa el que tenía) y vale '
      + 'solo la última cotización marcada. Mostrale antes a la persona qué opciones y qué monto queda. No se puede si el negocio ya tiene pedidos: el monto sale de ahí.',
    ver: comercial,
    inputSchema: { type: 'object', properties: { id: { type: 'integer', description: 'El id de cotizaciones_shop (no el número).' },
      elegido: { type: 'array', minItems: 1, items: { type: 'object', properties: { producto: { type: 'integer', description: 'El lugar del producto en la lista «productos», desde 0.' }, cantidad: { type: 'number', description: 'Una de sus cantidades cotizadas.' }, precio_unitario: { type: 'number', description: 'Solo si esa cantidad está cotizada a más de un precio: cuál.' } }, required: ['producto', 'cantidad'] } } }, required: ['id', 'elegido'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'PATCH', `/cotizaciones/${Number(a.id)}`, { body: { elegido: a.elegido } }),
  },
  {
    name: 'negocio_productos_cotizados',
    description: 'Los productos que se cotizaron en un negocio (de la última versión de cada cotización de formas.shop, sin repetir), con sus cantidades y su estado: cotizado (sin pedido todavía), ganado (está en el pedido), '
      + 'perdido (no está, o el negocio se perdió), dudoso (en el pedido hay algo parecido: «parecidos») o esperando (faltan llegar los productos del pedido). «sin_cotizar»: lo que está en el pedido y no se había cotizado.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { negocio_id: { type: 'integer' } }, required: ['negocio_id'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/cotizaciones/productos', { query: { negocio: a.negocio_id } }),
  },
  {
    name: 'negocio_producto_vendido',
    description: 'Dice si un producto cotizado se vendió o no, cuando el pedido no alcanza para saberlo (estado dudoso o perdido). Solo la comercial del negocio o un administrador, y si ya hay pedido. '
      + 'resultado null borra la respuesta y vuelve a lo que dice el pedido. Preguntáselo a la persona: no lo deduzcas.',
    ver: comercial,
    inputSchema: { type: 'object', properties: { negocio_id: { type: 'integer' }, clave: { type: 'string', description: 'La «clave» del producto en negocio_productos_cotizados.' }, resultado: { enum: ['ganado', 'perdido', null] } }, required: ['negocio_id', 'clave', 'resultado'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'PUT', '/cotizaciones/productos', { body: { negocio: a.negocio_id, clave: a.clave, resultado: a.resultado } }),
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
    name: 'stp_pruebas',
    description: 'Administradores: los últimos 30 envíos que hizo formas.shop con la clave de prueba (hasta 7 días): qué mandó, tal cual, y qué le contestó el Hub, con el error y el campo si algo vino mal. '
      + 'De los PDF, solo cuánto pesan. Sirve para revisar la integración con quien la arma.',
    readOnly: true, ver: admin,
    inputSchema: { type: 'object', properties: {} },
    run: (_a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/stp/pruebas'),
  },
  {
    name: 'stp_rechazos',
    description: 'Administradores: las cotizaciones y los PDF que formas.shop mandó con la clave de verdad y el Hub rechazó en los últimos 30 días, con el motivo y el campo. Los reintentos de la misma van juntos (veces). '
      + 'entro_at: después entró bien, no hay nada que hacer. reintenta: la tienda la vuelve a mandar sola; si no, hay que corregirla y volver a guardarla en la tienda.',
    readOnly: true, ver: admin,
    inputSchema: { type: 'object', properties: {} },
    run: (_a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/stp/rechazos'),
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
    description: 'Administradores: dice de quién es un mail de formas.shop que el Hub no reconoce. Vale para las próximas cotizaciones y para las que ya habían llegado con ese mail: '
      + 'esas van de a 20, así que mientras «quedan» sea mayor a 0 hay que llamarla otra vez igual.',
    ver: admin,
    inputSchema: { type: 'object', properties: { mail: { type: 'string' }, user_id: { type: 'integer', description: 'De list_users.' } }, required: ['mail', 'user_id'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'PUT', '/stp/mails', { body: { mail: a.mail, user_id: a.user_id } }),
  },
];
