import type { Ctx, Env, User } from './env';
import { HttpError } from './env';
import { llamarApi, type Exec } from './mcpPuente';

// Salud del Hub desde Claude (pedido de Rodrigo del 17/12/2026; errores.ts, docs/SALUD.md): la lista de errores anotados
// (servidor, pantalla, tareas programadas y conector) y marcarlos resueltos o volver a abrirlos. Solo administradores, como
// Configuración → Salud del Hub; pasa por las mismas rutas (mcpPuente.ts). Es lo que lee la guardia de Claude para
// encontrar qué arreglar: nunca cambia datos del Hub ni publica nada.

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean; ver?: (u: User) => boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}
const soloAdmin = (u: User) => u.role === 'admin';

export const SALUD_TOOLS: Tool[] = [
  {
    name: 'salud_errores',
    description: 'Salud del Hub (solo administradores): los errores que tuvo el Hub, agrupados (el mismo error con otro número de pedido cuenta como uno). '
      + 'Cada uno trae origen (servidor = una ruta de la API que contestó 500; pantalla = algo que se rompió en el navegador; tarea = una tarea programada; '
      + 'conector = una herramienta de Claude), ruta, mensaje, detalle (stack), veces, primera y última vez, personas que lo tuvieron y si se reabrió '
      + '(volvió a pasar después de marcarlo resuelto). `estado`: abiertos (por defecto), resueltos o todos. Para arreglar uno, buscá la ruta y el '
      + 'mensaje en el código de formas-crm, abrí un PR con el arreglo y su prueba, y marcalo con salud_error_marcar con el link del PR en la nota.',
    readOnly: true,
    ver: soloAdmin,
    inputSchema: {
      type: 'object',
      properties: {
        estado: { type: 'string', enum: ['abiertos', 'resueltos', 'todos'] },
        origen: { type: 'string', enum: ['servidor', 'pantalla', 'tarea', 'conector'] },
        limite: { type: 'integer', description: 'Cuántos traer (1 a 300, por defecto 100), los más recientes primero.' },
      },
    },
    run: async (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/salud/errores', { query: { estado: a.estado, origen: a.origen, limite: a.limite } }),
  },
  {
    name: 'salud_error_marcar',
    description: 'Salud del Hub (solo administradores): marca un error como resuelto (resuelto: true) o lo vuelve a abrir (false), con una `nota` '
      + 'opcional de qué se hizo (por ejemplo «PR #390»). Si después vuelve a pasar, se reabre solo. `firma`: la que trae salud_errores.',
    ver: soloAdmin,
    inputSchema: {
      type: 'object',
      properties: { firma: { type: 'string' }, resuelto: { type: 'boolean' }, nota: { type: 'string' } },
      required: ['firma', 'resuelto'],
    },
    run: async (a, ctx, env, _base, exec) => {
      if (!a.firma) throw new HttpError(400, 'Falta `firma` (la da salud_errores).');
      await llamarApi(env, ctx, exec, 'PATCH', `/salud/errores/${encodeURIComponent(a.firma)}`, { body: { resuelto: a.resuelto, nota: a.nota } });
      return { ok: true, mensaje: a.resuelto ? 'Marcado como resuelto. Si vuelve a pasar, se reabre solo.' : 'Vuelve a estar abierto.' };
    },
  },
];
