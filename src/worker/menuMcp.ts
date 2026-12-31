import type { Ctx, Env } from './env';
import { HttpError } from './env';
import { llamarApi, type Exec } from './mcpPuente';

// El menú lateral a gusto de cada uno desde Claude (pedido de Rodrigo del 15/12/2026; menu.ts y MenuLateral.tsx): ver cómo
// lo tiene el usuario y cambiar el orden o qué secciones se ven de cada grupo, o volverlo a como viene. Pasa por las mismas
// rutas que la pantalla (mcpPuente.ts): solo las secciones que el perfil del usuario permite, con las mismas validaciones.

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}
type Grupo = { clave: string; nombre: string; personalizado: boolean; secciones: Array<{ clave: string; nombre: string; ruta: string; oculta: boolean }> };
const GRUPO = { type: 'string', enum: ['crm', 'marketing', 'operaciones', 'recursos', 'reportes'], description: 'El grupo del menú: crm, marketing (Email marketing y Documentos), operaciones, recursos o reportes.' };
const SECCIONES = { type: 'array', items: { type: 'string' } };

const leer = async (env: Env, ctx: Ctx, exec: Exec | undefined, base: string) => {
  const r = await llamarApi(env, ctx, exec, 'GET', '/menu') as { grupos: Grupo[]; solo_iconos: boolean };
  return { grupos: r.grupos.map((g) => ({ ...g, secciones: g.secciones.map((s) => ({ ...s, url: `${base}${s.ruta}` })) })), solo_iconos: r.solo_iconos };
};

export const MENU_TOOLS: Tool[] = [
  {
    name: 'menu_lateral',
    description: 'El menú lateral del Hub como lo ve el usuario: cada grupo (CRM, Marketing, Operaciones, Recursos, Reportes) con sus secciones en el orden '
      + 'que eligió y cuáles ocultó, y si tiene la barra achicada a solo los íconos (`solo_iconos`). Solo trae las secciones que su perfil permite. Usala antes de menu_lateral_guardar.',
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    run: async (_a, ctx, env, base, exec) => leer(env, ctx, exec, base),
  },
  {
    name: 'menu_lateral_guardar',
    description: 'Cambia el menú lateral del usuario (solo el suyo), como el ícono ⋯ al lado de cada grupo en la pantalla. Por grupo: `orden` '
      + '(las claves de las secciones en el orden que quiere; las que no nombra quedan al final) y `ocultos` (las que no quiere ver). '
      + 'Si no mandás `orden` u `ocultos`, se mantiene lo que tenía. Con `volver_a_como_viene`, el grupo (o todo el menú, sin `grupo`) '
      + 'vuelve al orden de siempre y sin nada oculto. Con `solo_iconos`, achica toda la barra a los íconos (true) o vuelve a mostrar los nombres (false). '
      + 'Esconder una sección no cambia permisos: solo se pueden ordenar u ocultar las que el perfil deja ver.',
    inputSchema: {
      type: 'object',
      properties: {
        grupo: GRUPO,
        orden: { ...SECCIONES, description: 'Claves de las secciones en orden (las da menu_lateral), por ejemplo ["orders", "deals", "contacts"].' },
        ocultos: { ...SECCIONES, description: 'Claves de las secciones que no quiere ver; [] para mostrar todas.' },
        solo_iconos: { type: 'boolean', description: 'true: la barra queda en solo los íconos; false: con los nombres. Va solo o junto con lo demás; no cambia el orden ni lo oculto.' },
        volver_a_como_viene: { type: 'boolean', description: 'Borra lo guardado: del grupo, o de todo el menú si no viene `grupo`.' },
      },
    },
    run: async (a, ctx, env, base, exec) => {
      if (a.solo_iconos != null) {
        await llamarApi(env, ctx, exec, 'PUT', '/menu', { body: { solo_iconos: a.solo_iconos } });
        if (!a.volver_a_como_viene && !a.grupo && a.orden == null && a.ocultos == null) {
          return { ok: true, mensaje: `La barra queda ${a.solo_iconos ? 'en solo los íconos' : 'con los nombres'} la próxima vez que se abra o recargue el Hub.`, ...await leer(env, ctx, exec, base) };
        }
      }
      if (a.volver_a_como_viene) {
        await llamarApi(env, ctx, exec, 'DELETE', a.grupo ? `/menu/${encodeURIComponent(a.grupo)}` : '/menu');
        return { ok: true, mensaje: a.grupo ? `«${a.grupo}» vuelve a verse como viene.` : 'El menú vuelve a verse como viene.', ...await leer(env, ctx, exec, base) };
      }
      if (!a.grupo) throw new HttpError(400, 'Falta `grupo`: crm, marketing, operaciones, recursos o reportes.');
      if (a.orden == null && a.ocultos == null) throw new HttpError(400, 'No hay nada para guardar: mandá `orden`, `ocultos`, `solo_iconos` o `volver_a_como_viene`.');
      const actual = (await leer(env, ctx, exec, base)).grupos.find((g) => g.clave === a.grupo);
      const body = {
        orden: a.orden ?? actual?.secciones.map((s) => s.clave) ?? [],
        ocultos: a.ocultos ?? actual?.secciones.filter((s) => s.oculta).map((s) => s.clave) ?? [],
      };
      await llamarApi(env, ctx, exec, 'PUT', `/menu/${encodeURIComponent(a.grupo)}`, { body });
      return { ok: true, mensaje: 'Menú guardado: se ve así en el Hub la próxima vez que se abra o recargue.', ...await leer(env, ctx, exec, base) };
    },
  },
];
