import { EMPRESA, EMPRESAS, type ClaveEmpresa } from '../empresa';
import type { Env, User } from './env';

// Los Hubs de las otras empresas del grupo, para pasar de uno a otro desde el menú del usuario (docs/EMPRESAS.md). Salen de la
// variable OTROS_HUBS («soutex=https://…»). Sin la variable, nada. Solo para quienes tienen la marca «Cambia de empresa»
// (Configuración → Usuarios): a cualquier otro el link lo dejaría en un ingreso que no puede pasar. No da permisos: en el otro
// Hub entra quien tenga usuario ahí.
export function otrosHubs(env: Pick<Env, 'OTROS_HUBS'>, u: Pick<User, 'cambia_empresa'>) {
  if (!u.cambia_empresa) return [];
  return (env.OTROS_HUBS ?? '').split(',').flatMap((par) => {
    const i = par.indexOf('=');
    const clave = par.slice(0, i).trim(), url = par.slice(i + 1).trim();
    if (i < 0 || clave === EMPRESA.clave || !Object.hasOwn(EMPRESAS, clave) || !/^https:\/\//.test(url)) return [];
    const e = EMPRESAS[clave as ClaveEmpresa];
    return [{ clave, empresa: e.nombre, nombre: e.hub, icono: e.faviconHub.ruta, url }];
  });
}
