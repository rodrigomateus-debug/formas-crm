import type { Ctx, Env } from './env';
import { esMarketing } from './alcance';
import type { User } from './env';
import { archivoParaClaude, mandarBocetos } from './bocetosClaude';
import { llamarApi, type Exec } from './mcpPuente';

// Encontrar, ver, bajar y mandar bocetos desde Claude (bocetosClaude.ts). Los de un pedido o negocio que ya se tiene abierto, con
// `bocetos` (fichaMcp.ts); ponerlos en la conversación, con `usar_de_antes` (conversacionMcp.ts); los de la mesa de depósito, con
// `deposito_boceto` (depositoMcp.ts).

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean; ver?: (u: User) => boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}
const ver = (u: User) => !esMarketing(u);   // Marketing no ve bocetos, tampoco en la pantalla
const DE = { type: 'string', enum: ['order', 'deal'] };
const de = (t: unknown) => (t === 'deal' ? 'deal' : 'order');
const MAILS = { type: 'array', items: { type: 'string' } };

export const BOCETOS_TOOLS: Tool[] = [
  {
    name: 'bocetos_buscar',
    description: 'Busca bocetos en todos los pedidos y negocios que ve el usuario. q: cliente, N° de PDV, producto, nombre del pedido o del archivo, juntos y en cualquier orden '
      + '(«acme taza», «31277»). Del más nuevo al más viejo, con su `clave` («boceto:12») para boceto_archivo, boceto_mandar y usar_de_antes. De cada boceto va la última versión; versiones_anteriores: cuántas '
      + 'viejas coincidían (con todas: true, vienen). estado y con_cliente (espera, mandar, cambios): si no está aprobado, decilo. hay_mas: hay otros, afiná la búsqueda.',
    readOnly: true,
    ver,
    inputSchema: { type: 'object', properties: { q: { type: 'string' }, estado: { type: 'string', enum: ['para_aprobar', 'aprobado'] }, limite: { type: 'integer', description: 'hasta 50; por defecto, 20' }, todas: { type: 'boolean' } }, required: ['q'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', '/bocetos/buscar', { query: { q: a.q, estado: a.estado, limite: a.limite, todas: a.todas === true ? '1' : undefined } }),
  },
  {
    name: 'boceto_archivo',
    description: 'El archivo de un boceto, un logo o un adjunto de una conversación: muestra una vista previa y da un `link` para bajar el original (PDF o imagen). El link abre solo ese '
      + 'archivo y vence a las 2 horas. clave: boceto:12, logo:5 o adjunto:9 (de bocetos_buscar, bocetos, logos, usados_antes o conversacion_ficha). Para mandárselo a alguien por mail con '
      + 'el archivo adjunto, boceto_mandar.',
    readOnly: true,
    ver,
    inputSchema: { type: 'object', properties: { clave: { type: 'string' } }, required: ['clave'] },
    run: (a, ctx, env, base, exec) => archivoParaClaude(env, ctx, exec, base, a.clave),
  },
  {
    name: 'boceto_mandar',
    description: 'Manda por mail uno o varios bocetos (o logos) con el archivo adjunto, desde la casilla del usuario, y lo deja anotado en la ficha. SIEMPRE en dos pasos: primero sin '
      + '`mandar`, que devuelve el borrador y no manda nada; se lo mostrás a la persona (para quién, asunto, texto, adjuntos y avisos) y, solo si lo confirma, repetís con mandar: true. '
      + 'para: los mails que dijo la persona o los del contacto en el Hub; si hay dudas, preguntá. No inventes datos en el texto. Hasta 17 MB. El mismo mail no sale dos veces: otra_vez: true '
      + 'solo si la persona pide repetirlo. Para que el cliente apruebe los bocetos de su pedido, bocetos_cliente_mandar.',
    ver,
    inputSchema: {
      type: 'object',
      properties: { archivos: { type: 'array', items: { type: 'string' }, description: 'claves: boceto:12, logo:5, adjunto:9' }, para: MAILS, cc: MAILS, asunto: { type: 'string' }, texto: { type: 'string' },
        mandar: { type: 'boolean' }, otra_vez: { type: 'boolean' } },
      required: ['archivos', 'para', 'asunto', 'texto'],
    },
    run: (a, ctx, env, _b, exec) => mandarBocetos(env, ctx, exec, a),
  },
  {
    name: 'bocetos_cliente',
    description: 'Con qué se arma el mail de bocetos al cliente de un pedido o negocio: cada producto con su último boceto y cómo está (cliente: espera, mandar, cambios o aprobado), los contactos a los que se le puede mandar '
      + '(`sugerido`: el id del que se propone; null: hay que preguntar), y `envios`: lo que ya se mandó, qué contestó el cliente (`contesto`, sus mails) y lo anotado de cada producto.',
    readOnly: true,
    ver,
    inputSchema: { type: 'object', properties: { type: DE, id: { type: 'number' } }, required: ['type', 'id'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', `/records/${de(a.type)}/${Number(a.id)}/bocetos/cliente`),
  },
  {
    name: 'bocetos_cliente_mandar',
    description: 'Le manda al cliente los bocetos de un pedido o negocio por mail, adjuntos y con la imagen de cada uno, desde la casilla del usuario. Quedan «Esperando al cliente» hasta anotar qué contestó (salvo aprobar: false). '
      + 'SIEMPRE en dos pasos: primero sin `mandar`, que devuelve el borrador y no manda nada; mostráselo a la persona (para quién, texto, bocetos y avisos) y, solo si lo confirma, repetí con mandar: true. '
      + 'bocetos: ids de bocetos_cliente. Para quién: contact_id, o nombre y mail si es alguien nuevo (queda como contacto de la empresa). Si no hay `sugerido`, preguntá: no lo supongas. Sin asunto ni texto, van los de siempre. '
      + 'Un mail a una casilla de Formas sale como prueba y no cambia nada. El mismo mail no sale dos veces: otra_vez: true solo si la persona pide repetirlo.',
    ver,
    inputSchema: { type: 'object', properties: { type: DE, id: { type: 'number' }, bocetos: { type: 'array', items: { type: 'number' } }, contact_id: { type: 'number' }, nombre: { type: 'string' }, mail: { type: 'string' }, cc: MAILS,
      asunto: { type: 'string' }, texto: { type: 'string' }, aprobar: { type: 'boolean', description: 'por defecto true: necesita que los apruebe' }, mandar: { type: 'boolean' }, otra_vez: { type: 'boolean' } }, required: ['type', 'id', 'bocetos'] },
    run: ({ type, id, mandar, clave: _c, ...b }, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', `/records/${de(type)}/${Number(id)}/bocetos/cliente`, { body: { ...b, borrador: mandar !== true } }),
  },
  {
    name: 'bocetos_cliente_respuesta',
    description: 'Anota qué contestó el cliente de los bocetos de un mail (envio_id de bocetos_cliente): respuestas, una por boceto, con respuesta aprobado, cambios (y comentario: qué pidió) o null (no contestó). '
      + 'Producción lo ve en cada producto. mail_id: el mail en que lo dijo (`contesto`). Si lo que escribió el cliente no es claro para algún producto, preguntale a la persona: no des nada por aprobado.',
    ver,
    inputSchema: { type: 'object', properties: { envio_id: { type: 'number' }, mail_id: { type: 'number' }, respuestas: { type: 'array', items: { type: 'object',
      properties: { boceto_id: { type: 'number' }, respuesta: { type: ['string', 'null'], enum: ['aprobado', 'cambios', null] }, comentario: { type: 'string' } }, required: ['boceto_id', 'respuesta'] } } }, required: ['envio_id', 'respuestas'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', `/bocetos/envios/${Number(a.envio_id)}/respuesta`, { body: { respuestas: a.respuestas, mail_id: a.mail_id } }),
  },
  {
    name: 'bocetos_esperando',
    description: 'Los bocetos que se le mandaron a un cliente para aprobar y todavía no contestó, de lo más viejo a lo más nuevo: producto, pedido o negocio, a quién, quién lo mandó y hace cuántos días.',
    readOnly: true,
    ver,
    inputSchema: { type: 'object', properties: {} },
    run: (_a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', '/bocetos/esperando'),
  },
];
