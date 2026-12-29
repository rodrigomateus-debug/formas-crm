import type { Ctx, Env, User } from './env';
import { HttpError } from './env';
import { esMarketing, esOperaciones } from './alcance';
import { llamarApi, type Exec } from './mcpPuente';

// La información de las empresas, desde el Claude de cada ejecutiva (docs/INFORMACION-EMPRESAS.md). Por las mismas rutas que la pantalla,
// con sus permisos: cada una investiga sus empresas (y el back office, las de quienes atiende).

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean; ver?: (u: User) => boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}
const ver = (u: User) => !esOperaciones(u);
const verDiaria = (u: User) => ver(u) && !esMarketing(u);
const EMPRESA = { type: 'integer', description: 'El id de la empresa en el Hub (search_records, object_type company).' };
const ruta = (a: Record<string, any>, resto = '') => {
  const id = Number(a.empresa_id);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Falta `empresa_id`.');
  return `/records/company/${id}/informacion${resto}`;
};

export const INVESTIGACION_TOOLS: Tool[] = [
  {
    name: 'investigacion_empezar',
    description: 'Empieza a investigar una empresa cliente cuando el usuario lo pide. Devuelve qué buscar (`buscar`), las reglas, lo que el Hub ya sabe de sus compras '
      + 'y lo ya guardado, para no repetirlo. Después buscá en internet, guardá con investigacion_guardar y contale al usuario en pocas líneas qué encontraste. '
      + 'De a una empresa. Si otra persona la está investigando, lo dice: seguí con `igual: true` solo si el usuario quiere.',
    ver,
    inputSchema: {
      type: 'object',
      properties: { empresa_id: EMPRESA, pedido: { type: 'string', description: 'Algo puntual que pidió el usuario, además de la lista de siempre.' }, igual: { type: 'boolean' } },
      required: ['empresa_id'],
    },
    run: async (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', ruta(a, '/empezar'), { body: { pedido: a.pedido, igual: a.igual } }),
  },
  {
    name: 'investigacion_guardar',
    description: 'Guarda en la ficha de la empresa lo que encontraste (hasta 40 datos por vez; podés guardar de a partes). También sirve para lo que el usuario te pide '
      + 'aparte sobre esa empresa (tipo «extra»). Al terminar, `terminada: true` y en `sin_datos` lo que buscaste y no encontraste. Lo que no entra vuelve en '
      + '`no_entraron` con el motivo: corregilo solo si tenés el dato, nunca lo inventes. Lo ve todo el equipo con acceso a la empresa: no cargues nada de mails, de Drive ni personal.',
    ver,
    inputSchema: {
      type: 'object',
      properties: {
        empresa_id: EMPRESA,
        datos: { type: 'array', maxItems: 40, items: { type: 'object', properties: {
          tipo: { type: 'string', enum: ['disparador', 'novedad', 'base', 'marca', 'extra'] },
          campo: { type: 'string', enum: ['rubro', 'tamano', 'sedes', 'eventos', 'quien_compra'], description: 'Solo en «base».' },
          titulo: { type: 'string', description: 'El dato en una frase corta. En «base», el dato completo; en «marca», el nombre.' },
          detalle: { type: 'string' },
          ofrecer: { type: 'string', description: 'En «disparador»: qué ofrecerle y por qué.' },
          para_fecha: { type: 'string', description: 'En «disparador»: hasta qué día sirve, AAAA-MM-DD.' },
          fecha: { type: 'string', description: 'La fecha del dato o de la nota, AAAA-MM-DD. Obligatoria en «novedad» y «disparador».' },
          fuente: { type: 'string', description: 'El nombre del medio o del sitio.' },
          url: { type: 'string', description: 'El link a la página de donde salió. Obligatorio salvo en «extra».' },
        }, required: ['tipo', 'titulo'] } },
        sin_datos: { type: 'array', items: { type: 'string' }, description: 'Lo que buscaste y no encontraste.' },
        terminada: { type: 'boolean' },
      },
      required: ['empresa_id'],
    },
    run: async (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', ruta(a), { body: { datos: a.datos, sin_datos: a.sin_datos, terminada: a.terminada } }),
  },
  {
    name: 'investigacion_ver',
    description: 'Lo que ya se sabe de una empresa: posibles pedidos, novedades, datos, marcas, cómo compra (calculado por el Hub), quién la investigó y cuándo. No busca nada nuevo.',
    readOnly: true, ver,
    inputSchema: { type: 'object', properties: { empresa_id: EMPRESA }, required: ['empresa_id'] },
    run: async (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', ruta(a)),
  },
  {
    name: 'investigacion_cambiar',
    description: 'Cambia un dato de la información de una empresa, solo si el usuario lo pide: descartarlo (no le sirvió), marcar que le sirvió (sirve), restaurarlo, sumar a la ficha una marca propuesta (agregar_marca) '
      + 'o anotar que ya tiene su tarea (tarea, con el `tarea_id` que devolvió create_task).',
    ver,
    inputSchema: {
      type: 'object',
      properties: { empresa_id: EMPRESA, dato_id: { type: 'integer', description: 'Lo da investigacion_ver.' }, accion: { type: 'string', enum: ['descartar', 'sirve', 'restaurar', 'agregar_marca', 'tarea'] }, tarea_id: { type: 'integer' } },
      required: ['empresa_id', 'dato_id', 'accion'],
    },
    run: async (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', ruta(a, `/${Number(a.dato_id)}`), { body: { accion: a.accion, tarea_id: a.tarea_id } }),
  },
  {
    name: 'investigacion_hoy',
    description: 'La búsqueda diaria: qué empresas del usuario tocan hoy, por qué, y cómo hacerlo (`que_hacer`). La llama su tarea programada cada mañana. Si no hay empresas, '
      + 'terminá ahí. Llamarla de nuevo el mismo día devuelve las que faltan.',
    ver: verDiaria,
    inputSchema: { type: 'object', properties: {} },
    run: async (_a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', '/investigacion/diaria/hoy', { body: {} }),
  },
  {
    name: 'investigacion_diaria',
    description: 'Cómo viene la búsqueda diaria del usuario (apagada, esperando la primera corrida, andando o parada), cuántas empresas por día y lo que encontró en la última semana '
      + 'que todavía no revisó. A los administradores les trae también cómo está cada persona (`equipo`).',
    readOnly: true, ver: verDiaria,
    inputSchema: { type: 'object', properties: {} },
    run: async (_a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', '/investigacion/diaria'),
  },
  {
    name: 'investigacion_diaria_cambiar',
    description: 'Prende o apaga la búsqueda diaria del usuario en el Hub, o cambia cuántas empresas por día (3, 5 o 10), solo si lo pide. Prenderla acá no crea la tarea programada: '
      + 'creala vos si podés (días hábiles, a las 7:30 de Buenos Aires, que llame a investigacion_hoy y haga lo que dice).',
    ver: verDiaria,
    inputSchema: { type: 'object', properties: { activa: { type: 'boolean' }, por_dia: { type: 'integer', enum: [3, 5, 10] } } },
    run: async (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'PUT', '/investigacion/diaria', { body: { activa: a.activa, por_dia: a.por_dia } }),
  },
];
