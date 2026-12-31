import type { Ctx, Env, User } from './env';
import { HttpError } from './env';
import { esMarketing, esOperaciones } from './alcance';
import { llamarApi, type Exec } from './mcpPuente';

// Las marcas de cada cliente, desde Claude (docs/MARCAS.md). Por las mismas rutas que la pantalla, con sus permisos.

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean; ver?: (u: User) => boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}
const cambia = (u: User) => !esOperaciones(u) && !esMarketing(u) && u.role !== 'viewer';
const EMPRESA = { type: 'integer', description: 'El id de la empresa en el Hub (search_records, object_type company).' };
const NOMBRES = { type: 'array', maxItems: 60, items: { type: 'string' } };
const PARES = { type: 'array', maxItems: 2000, items: { type: 'object', properties: { id: { type: 'integer' }, marcas: { type: 'array', items: { type: 'integer' } } }, required: ['id', 'marcas'] } };
const id = (v: unknown, que: string) => { const n = Number(v); if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, `Falta \`${que}\`.`); return n; };

export const MARCAS_TOOLS: Tool[] = [
  {
    name: 'marcas_ver',
    description: 'Las marcas de una empresa cliente: unidades de negocio de la misma empresa, con logos propios. No son sus razones sociales (grupo_empresas) ni las marcas de los productos. '
      + 'Trae también las de las empresas que se miden junto con ella y, a quien las puede confirmar, las `propuestas`. Sin `empresa_id`: las propuestas que faltan confirmar en las empresas del usuario '
      + '(`todas: true`, solo administradores: en todas). Con `marca_id` y `que` (contactos, negocios o bocetos): los de esa marca que ve el usuario.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { empresa_id: EMPRESA, todas: { type: 'boolean' }, marca_id: { type: 'integer' }, que: { type: 'string', enum: ['contactos', 'negocios', 'bocetos'] } } },
    run: async (a, ctx, env, _b, exec) => a.marca_id !== undefined ? llamarApi(env, ctx, exec, 'GET', `/marcas/${id(a.marca_id, 'marca_id')}/registros`, { query: { que: a.que ?? 'negocios' } }) : a.empresa_id === undefined
      ? llamarApi(env, ctx, exec, 'GET', `/marcas/pendientes${a.todas ? '?todas=1' : ''}`) : llamarApi(env, ctx, exec, 'GET', `/records/company/${id(a.empresa_id, 'empresa_id')}/marcas`),
  },
  {
    name: 'marcas_cambiar',
    description: 'Cambia las marcas de una empresa. Con `empresa_id`, listas de nombres: `agregar` (también confirma las propuestas), `descartar` (propuestas que no van: no vuelven a aparecer) y `proponer` '
      + '(las que encontraste en sus negocios, contactos o logos: quedan para que una persona las confirme; en `origen`, de dónde salieron). Con `marca_id` (de marcas_ver): `nombre` la renombra y `quitar: true` la saca '
      + '(sus logos quedan como generales). Agregá, descartá o quitá solo lo que el usuario dijo; si lo dedujiste vos, va en `proponer`. Una marca tiene logo propio y se le vende por separado: '
      + 'no van plantas, áreas ni programas internos. Para pasarle un logo: logo_cambiar con marca_id.',
    ver: cambia,
    inputSchema: {
      type: 'object',
      properties: { empresa_id: EMPRESA, agregar: NOMBRES, descartar: NOMBRES, proponer: NOMBRES, origen: { type: 'string' }, marca_id: { type: 'integer' }, nombre: { type: 'string' }, quitar: { type: 'boolean' } },
    },
    run: async (a, ctx, env, _b, exec) => {
      if (a.marca_id === undefined) return llamarApi(env, ctx, exec, 'POST', `/records/company/${id(a.empresa_id, 'empresa_id')}/marcas`, { body: { agregar: a.agregar, descartar: a.descartar, proponer: a.proponer, origen: a.origen } });
      const ruta = `/marcas/${id(a.marca_id, 'marca_id')}`;
      return a.quitar === true ? llamarApi(env, ctx, exec, 'DELETE', ruta) : llamarApi(env, ctx, exec, 'PATCH', ruta, { body: { nombre: a.nombre } });
    },
  },
  {
    name: 'marca_de_registro',
    description: 'De qué marcas del cliente es un contacto o un negocio (pueden ser varias). Sin cambios, muestra las que tiene, las `sugeridas` con su motivo y las `opciones` (las marcas de su empresa). '
      + '`agregar` y `quitar`: listas de ids o nombres; quitar una sugerida hace que no se sugiera más. Las sugeridas no valen hasta que el usuario las confirma. Para muchos juntos: marcas_ordenar. '
      + 'Para buscarlos: search_records por nombre de la marca, o con el filtro `marcas`.',
    ver: cambia,
    inputSchema: { type: 'object', properties: { type: { type: 'string', enum: ['contact', 'deal'] }, id: { type: 'integer' }, agregar: { type: 'array', items: { type: ['integer', 'string'] } }, quitar: { type: 'array', items: { type: ['integer', 'string'] } } }, required: ['type', 'id'] },
    run: async (a, ctx, env, _b, exec) => {
      if (!['contact', 'deal'].includes(a.type)) throw new HttpError(400, '`type` es contact o deal.');
      const ruta = `/records/${a.type}/${id(a.id, 'id')}/marcas`;
      return a.agregar || a.quitar ? llamarApi(env, ctx, exec, 'POST', ruta, { body: { agregar: a.agregar, quitar: a.quitar } }) : llamarApi(env, ctx, exec, 'GET', ruta);
    },
  },
  {
    name: 'marcas_ordenar',
    description: 'Los contactos y negocios de una empresa que todavía no tienen marca y el Hub reconoce por el nombre, el cargo, el mail, el logo o el contacto. Sin cambios, los lista con la marca que propone y el motivo '
      + '(`sin_pista`: cuántos no reconoce). Para confirmarlos en lote: `asignar` y `descartar`, listas de { id, marcas: [ids] }. Mostrale la lista al usuario antes de asignar.',
    ver: cambia,
    inputSchema: { type: 'object', properties: { empresa_id: EMPRESA, asignar: PARES, descartar: PARES }, required: ['empresa_id'] },
    run: async (a, ctx, env, _b, exec) => {
      const ruta = `/records/company/${id(a.empresa_id, 'empresa_id')}/marcas/ordenar`;
      return a.asignar || a.descartar ? llamarApi(env, ctx, exec, 'POST', ruta, { body: { asignar: a.asignar, descartar: a.descartar } }) : llamarApi(env, ctx, exec, 'GET', ruta);
    },
  },
  {
    name: 'marcas_imagen',
    description: 'La imagen de una marca, que se muestra en lugar de su nombre. PNG (también JPG o WebP), hasta 2 MB, mejor con fondo transparente: en `base64`, en `url` https, o `logo_id` para usar uno de los logos ya cargados. '
      + '`quitar: true` la saca y vuelve a verse el nombre. No es el logo para producir: ese va en Logos.',
    ver: cambia,
    inputSchema: { type: 'object', properties: { marca_id: { type: 'integer' }, base64: { type: 'string' }, tipo: { type: 'string' }, url: { type: 'string' }, logo_id: { type: 'integer' }, quitar: { type: 'boolean' } }, required: ['marca_id'] },
    run: async (a, ctx, env, _b, exec) => {
      const ruta = `/marcas/${id(a.marca_id, 'marca_id')}/imagen`;
      return a.quitar === true ? llamarApi(env, ctx, exec, 'DELETE', ruta) : llamarApi(env, ctx, exec, 'POST', ruta, { body: { base64: a.base64, tipo: a.tipo, url: a.url, logo_id: a.logo_id } });
    },
  },
];
