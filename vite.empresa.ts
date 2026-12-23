import fs from 'node:fs';
import type { Plugin } from 'vite';
import { EMPRESAS, type ClaveEmpresa } from './src/empresa.ts';

// De qué empresa es lo que se compila (src/empresa.ts): la variable EMPRESA, o Formas si no está.
const clave = process.env.EMPRESA || 'formas';
if (!Object.hasOwn(EMPRESAS, clave)) throw new Error(`No existe la empresa «${clave}» (src/empresa.ts).`);
const empresa = EMPRESAS[clave as ClaveEmpresa];

export const definirEmpresa = { __EMPRESA__: JSON.stringify(clave) };

// Lo de la empresa que va escrito en un index.html, como {{empresa.logo}}.
export function empresaEnHtml(): Plugin {
  const valores: Record<string, string> = {
    nombreCompleto: empresa.nombreCompleto, color: empresa.colores.principal, logo: empresa.logoClaro,
    hub: empresa.hub, faviconHub: empresa.faviconHub.ruta, faviconHubTipo: empresa.faviconHub.tipo, iconos: empresa.iconos,
    favicon: empresa.favicon.ruta, faviconTipo: empresa.favicon.tipo,
  };
  return {
    name: 'empresa-en-html',
    transformIndexHtml: { order: 'pre', handler: (html) => html.replace(/\{\{empresa\.(\w+)\}\}/g, (_m, k: string) => {
      if (!(k in valores)) throw new Error(`No existe {{empresa.${k}}} (vite.empresa.ts).`);
      return valores[k];
    }) },
  };
}

// Los colores de la pantalla: Formas son los de web/src/styles.css; otra empresa los pisa con web/temas/<empresa>.css.
export function temaEmpresa(): Plugin {
  const archivo = new URL(`./web/temas/${clave}.css`, import.meta.url);
  return {
    name: 'tema-empresa',
    transformIndexHtml: () => (fs.existsSync(archivo) ? [{ tag: 'style', children: fs.readFileSync(archivo, 'utf8'), injectTo: 'head' }] : []),
  };
}
