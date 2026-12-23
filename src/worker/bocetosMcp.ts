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
const MAILS = { type: 'array', items: { type: 'string' } };

export const BOCETOS_TOOLS: Tool[] = [
  {
    name: 'bocetos_buscar',
    description: 'Busca bocetos en todos los pedidos y negocios que ve el usuario. q: cliente, N° de PDV, producto, nombre del pedido o del archivo, juntos y en cualquier orden '
      + '(«acme taza», «31277»). Del más nuevo al más viejo, con su `clave` («boceto:12») para boceto_archivo, boceto_mandar y usar_de_antes. hay_mas: hay otros, afiná la búsqueda.',
    readOnly: true,
    ver,
    inputSchema: { type: 'object', properties: { q: { type: 'string' }, estado: { type: 'string', enum: ['para_aprobar', 'aprobado'] }, limite: { type: 'integer', description: 'hasta 50; por defecto, 20' } }, required: ['q'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', '/bocetos/buscar', { query: { q: a.q, estado: a.estado, limite: a.limite } }),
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
      + 'solo si la persona pide repetirlo.',
    ver,
    inputSchema: {
      type: 'object',
      properties: { archivos: { type: 'array', items: { type: 'string' }, description: 'claves: boceto:12, logo:5, adjunto:9' }, para: MAILS, cc: MAILS, asunto: { type: 'string' }, texto: { type: 'string' },
        mandar: { type: 'boolean' }, otra_vez: { type: 'boolean' } },
      required: ['archivos', 'para', 'asunto', 'texto'],
    },
    run: (a, ctx, env, _b, exec) => mandarBocetos(env, ctx, exec, a),
  },
];
