import { EMPRESA, EMPRESAS, type ClaveEmpresa } from '../empresa';
import type { Env, User } from './env';

// Los Hubs de las otras empresas del grupo, para pasar de uno a otro desde el menú (docs/EMPRESAS.md). Salen de la variable
// OTROS_HUBS («soutex=https://…»). Sin la variable, nada. Por ahora solo para administradores, que son quienes tienen
// usuario en los dos: a cualquier otro el link lo dejaría en un ingreso que no puede pasar.
export function otrosHubs(env: Pick<Env, 'OTROS_HUBS'>, u: Pick<User, 'role'>) {
  if (u.role !== 'admin') return [];
  return (env.OTROS_HUBS ?? '').split(',').flatMap((par) => {
    const i = par.indexOf('=');
    const clave = par.slice(0, i).trim(), url = par.slice(i + 1).trim();
    if (i < 0 || clave === EMPRESA.clave || !Object.hasOwn(EMPRESAS, clave) || !/^https:\/\//.test(url)) return [];
    return [{ clave, nombre: EMPRESAS[clave as ClaveEmpresa].hub, url }];
  });
}
