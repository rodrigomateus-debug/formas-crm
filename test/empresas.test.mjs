// La ficha por empresa (src/empresa.ts, docs/EMPRESAS.md). Lo que importa: que Formas siga saliendo igual, que en el Hub de
// Soutex no se escape nada de Formas en lo que ve un cliente, y que un nombre mal escrito no termine mandando como Formas.
// Compila el Worker de cada empresa como lo hace la publicación. No usa la base ni la red.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const worker = fileURLToPath(new URL('../src/worker/', import.meta.url));
const visor = fileURLToPath(new URL('../web/visor/public/', import.meta.url));
let dir;
const compilar = async (nombre, define) => {
  const salida = path.join(dir, `${nombre}.mjs`);
  await build({
    // index primero: es el orden en que carga el Worker (hay imports cruzados).
    stdin: { contents: ["import './index';", ...['plantillas', 'inicios', 'envio', 'marketing', 'secuencias', 'secuenciasMail']
      .map((m) => `export * as ${m} from './${m}';`), "export { EMPRESA } from '../empresa';"].join('\n'), resolveDir: worker },
    bundle: true, format: 'esm', platform: 'node', outfile: salida, external: ['cloudflare:*'], logLevel: 'silent', define,
    banner: { js: `import { createRequire as __cr } from 'node:module'; const require = __cr(${JSON.stringify(import.meta.url)});` },
  });
  return import(pathToFileURL(salida).href);
};
let formas; let soutex;
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'empresas-'));
  [formas, soutex] = await Promise.all([compilar('formas', {}), compilar('soutex', { __EMPRESA__: '"soutex"' })]);
});
after(() => fs.rmSync(dir, { recursive: true, force: true }));

// Todo lo que le llega a un cliente: los mails de la galería (con y sin comercial) y las páginas de baja y preferencias.
function loQueVeUnCliente(m) {
  const { armar, EJEMPLO, PIE_DEFAULT } = m.plantillas;
  const persona = { email: 'ana@ejemplo.com', temas: m.marketing.TEMAS_DEFAULT.map((t) => ({ ...t, elegido: true })) };
  return [
    ...m.inicios.INICIOS.flatMap((i) => [EJEMPLO, {}].map((datos) => {
      const r = armar(i, { datos, origin: 'https://hub.ejemplo', pie: PIE_DEFAULT, seguimiento: true });
      return `${r.asunto}\n${r.html}\n${r.texto}`;
    })),
    ...[true, false].flatMap((baja) => [m.envio.paginaPreferencias({ ...persona, baja }, { accion: '/x' }), m.secuencias.paginaBajaSecuencia({ email: persona.email, baja })]),
  ];
}

test('sin elegir empresa es Formas, con su nombre, su marca y sus identificadores de siempre', () => {
  assert.equal(formas.EMPRESA.clave, 'formas');
  const { MARCA_DEFAULT, PIE_DEFAULT } = formas.plantillas;
  assert.deepEqual([MARCA_DEFAULT.principal, MARCA_DEFAULT.acento, MARCA_DEFAULT.boton], ['#000085', '#8cc63f', '#000085']);
  assert.equal(PIE_DEFAULT.razon_social, 'Formas Publicitarias S.A.');
  // Estos quedaron guardados en mails ya mandados: si cambian, sus rebotes y respuestas dejan de reconocerse.
  assert.equal(formas.secuenciasMail.CABECERA_ENVIO, 'X-Formas-Envio');
  assert.ok(formas.secuenciasMail.ID_ENVIO.test('<secuencia.12.abcdef012345@formas.ar>'));
  assert.ok(!formas.secuenciasMail.ID_ENVIO.test('<secuencia.12.abcdef012345@formasXar>'), 'el punto del dominio es un punto');
  assert.deepEqual(formas.marketing.TEMAS_DEFAULT.map((t) => t.clave), ['catalogos', 'eventos', 'ofertas_shop']);
  const todo = loQueVeUnCliente(formas).join('\n');
  assert.match(todo, /te damos la bienvenida a Formas/);
  assert.match(todo, /\/d\/formas-logo-white\.png/);
  assert.doesNotMatch(todo, /soutex/i);
});

test('en el Hub de Soutex, a un cliente no le llega nada de Formas', () => {
  for (const pieza of loQueVeUnCliente(soutex)) {
    assert.doesNotMatch(pieza, /formas\s+publicitarias|\bFormas\b|formas\.(ar|shop)|formas-|#000085|#8cc63f|#eef6e4|undefined/);
  }
  const todo = loQueVeUnCliente(soutex).join('\n');
  assert.match(todo, /te damos la bienvenida a Soutex/);
  assert.match(todo, /Soutex S\.A\./);
  assert.ok(soutex.secuenciasMail.ID_ENVIO.test('<secuencia.12.abcdef012345@soutex.com.ar>'));
  assert.ok(!soutex.secuenciasMail.ID_ENVIO.test('<secuencia.12.abcdef012345@formas.ar>'));
});

test('desde Soutex manda solo una casilla de Soutex, y nadie del grupo recibe marketing', () => {
  assert.deepEqual(soutex.EMPRESA.dominiosEnvian, ['soutex.com.ar']);
  for (const m of [formas, soutex]) assert.deepEqual([...m.EMPRESA.dominiosInternos].sort(), ['formas.ar', 'formaspublicitarias.com', 'soutex.com.ar']);
});

test('el logo y el ícono de cada empresa existen', () => {
  for (const { EMPRESA } of [formas, soutex]) {
    for (const ruta of [EMPRESA.logoClaro, EMPRESA.favicon.ruta]) assert.ok(fs.existsSync(path.join(visor, ruta.replace('/d/', ''))), ruta);
  }
});

test('una empresa mal escrita no arranca', async () => {
  await assert.rejects(compilar('mal', { __EMPRESA__: '"sotex"' }), /No existe la empresa «sotex»/);
});
