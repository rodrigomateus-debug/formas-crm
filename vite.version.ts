import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

// Qué versión de la pantalla es esta (web/src/versionNueva.ts, docs/VERSION.md). Al compilar, la misma marca queda en dos lugares: en el
// index.html, que es la que se lleva cada pestaña al abrir, y en version.json, que la pestaña mira cada tanto para saber si ya hay otra.
// Sale del contenido (los nombres de los archivos ya cambian cuando cambia lo de adentro): una publicación que no toca la pantalla
// conserva la versión y no le pide nada a nadie.
export function versionDeLaPantalla(): Plugin {
  let datos = { version: '', fecha: 0 };
  let salida = '';
  return {
    name: 'version-de-la-pantalla',
    apply: 'build',
    configResolved(c) { salida = path.resolve(c.root, c.build.outDir); },
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const h = createHash('sha256').update(html);
        for (const archivo of Object.keys(ctx.bundle ?? {}).sort()) h.update(archivo);
        datos = { version: h.digest('hex').slice(0, 12), fecha: Date.now() };
        return [{ tag: 'meta', attrs: { name: 'hub-version', content: datos.version, 'data-fecha': String(datos.fecha) }, injectTo: 'head' }];
      },
    },
    writeBundle() { fs.writeFileSync(path.join(salida, 'version.json'), JSON.stringify(datos)); },
  };
}
