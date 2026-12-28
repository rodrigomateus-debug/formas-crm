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
    stdin: { contents: ["import './index';", ...['plantillas', 'inicios', 'envio', 'marketing', 'secuencias', 'secuenciasMail', 'menu', 'login', 'mcp', 'otrosHubs', 'seed', 'campanas']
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

test('la carga de cada Hub usa el logo de su empresa', async () => {
  const pagina = fileURLToPath(new URL('../web/src/', import.meta.url));
  const dibujar = async (nombre, define) => {
    const salida = path.join(dir, `carga-${nombre}.mjs`);
    await build({
      stdin: {
        contents: `import { renderToStaticMarkup } from 'react-dom/server'; import { LogoCarga } from './LogoCarga';
          export const entero = renderToStaticMarkup(<LogoCarga solo={false} />); export const solo = renderToStaticMarkup(<LogoCarga solo />);`,
        resolveDir: pagina, loader: 'tsx',
      },
      bundle: true, format: 'esm', platform: 'node', outfile: salida, jsx: 'automatic', logLevel: 'silent', define,
      banner: { js: `import { createRequire as __cr } from 'node:module'; const require = __cr(${JSON.stringify(import.meta.url)});` },
    });
    return import(pathToFileURL(salida).href);
  };
  const [f, s] = await Promise.all([dibujar('formas', {}), dibujar('soutex', { __EMPRESA__: '"soutex"' })]);
  assert.ok(f.entero.includes('class="giro"') && !f.entero.includes('carga-soutex'));
  assert.equal(f.solo, f.entero, 'el de Formas es el mismo en todos los tamaños');
  assert.ok(s.entero.includes('carga-soutex') && !s.entero.includes('class="giro"'));
  assert.equal(s.entero.match(/class="letra /g).length, 6);
  // En las tablas y los renglones va solo la espiral; la etiqueta entera, al abrir el Hub.
  assert.ok(s.solo.includes('espiral') && !s.solo.includes('letra') && !s.solo.includes('tela'));
  assert.match(fs.readFileSync(path.join(pagina, 'lib.tsx'), 'utf8'), /<LogoCarga solo=\{!pantalla\} \/>/);
});

test('ninguna página del Worker lleva fijo el ícono o el logo de Formas', () => {
  for (const f of fs.readdirSync(worker).filter((x) => x.endsWith('.ts'))) {
    assert.ok(!fs.readFileSync(path.join(worker, f), 'utf8').includes('/formas-favicon.svg'), `${f}: usá EMPRESA.faviconHub`);
  }
});

test('una empresa mal escrita no arranca', async () => {
  await assert.rejects(compilar('mal', { __EMPRESA__: '"sotex"' }), /No existe la empresa «sotex»/);
});

// ---------- El Hub entero, no solo lo que le llega a un cliente (etapa 2) ----------

const ADMIN = { id: 1, email: 'admin@ejemplo.com', name: 'Admin', role: 'admin', profile: 'admin', active: 1 };
const COMERCIAL = { ...ADMIN, id: 2, role: 'user', profile: 'comercial' };
const claves = (m, u) => m.menu.menuDe(u, {}).flatMap((g) => g.secciones.map((x) => x.clave));
const herramientas = async (m) => {
  const req = new Request('https://hub.ejemplo/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
  return (await (await m.mcp.handleMcp(req, { user: ADMIN, source: 'mcp' }, {})).json()).result.tools.map((t) => t.name);
};

test('Formas conserva todas las secciones y Soutex muestra solo las suyas, según el perfil', () => {
  assert.equal(claves(formas, ADMIN).length, 17);
  assert.deepEqual(claves(soutex, ADMIN), ['contacts', 'companies', 'marketing', 'documentos']);
  assert.deepEqual(claves(soutex, COMERCIAL), ['contacts', 'companies', 'documentos'], 'Email marketing sigue siendo de Marketing y administradores');
});

test('el conector de Soutex no ofrece lo que ese Hub no usa', async () => {
  const [f, s] = await Promise.all([herramientas(formas), herramientas(soutex)]);
  for (const t of ['produccion', 'cronograma_semana', 'facturacion_pendientes', 'charlas', 'ideas_del_hub', 'list_pipelines']) {
    assert.ok(f.includes(t), `Formas perdió ${t}`);
    assert.ok(!s.includes(t), `Soutex ofrece ${t}`);
  }
  for (const t of ['search_records', 'marketing_campanas', 'documentos', 'secuencias', 'menu_lateral', 'salud_resumen']) assert.ok(s.includes(t), `Soutex perdió ${t}`);
});

test('el ingreso de Soutex no nombra a Formas', async () => {
  const pagina = async (m) => (await m.login.login.request('/login', {}, { SESSION_SECRET: 'x' })).text().then((t) => t.replace(/<style>[\s\S]*?<\/style>/g, ''));
  const [f, s] = await Promise.all([pagina(formas), pagina(soutex)]);
  assert.match(f, /Ingresá a Formas Hub/); assert.match(f, /\/login\/hero\.webp/);
  assert.match(s, /Ingresá a Soutex Hub/);
  assert.doesNotMatch(s, /Formas (Hub|Publicitarias)|de Formas\b|hero\.webp|¿Sos del depósito/);
});

test('el pase a otro Hub sale solo para quien tiene la marca y solo con la variable', () => {
  const { otrosHubs } = formas.otrosHubs;
  const con = { cambia_empresa: 1 };
  assert.deepEqual(otrosHubs({}, con), []);
  const env = { OTROS_HUBS: 'soutex=https://hub.ejemplo, formas=https://uno-mismo, nadie=https://x, soutex=javascript:alert(1)' };
  assert.deepEqual(otrosHubs(env, con), [{ clave: 'soutex', empresa: 'Soutex', nombre: 'Soutex Hub', icono: '/soutex/favicon.png', url: 'https://hub.ejemplo' }]);
  assert.deepEqual(otrosHubs(env, ADMIN), [], 'ser administrador no alcanza');
  assert.deepEqual(otrosHubs(env, COMERCIAL), []);
});

test('la prueba de una campaña sale por Gmail o, si no se puede, desde la dirección de los newsletters', () => {
  const cfg = { desde: 'hola@novedades.ejemplo', responder_a: 'r@ejemplo' }, ses = { AWS_SES_ACCESS_KEY_ID: 'x', AWS_SES_SECRET_ACCESS_KEY: 'x' };
  const f = formas.campanas.viaPrueba, s = soutex.campanas.viaPrueba;
  assert.equal(f({ GOOGLE_SA_JSON: '{}', ...ses }, 'ana@formas.ar', cfg), 'gmail', 'Formas, como siempre');
  assert.throws(() => f({}, 'ana@formas.ar', cfg), /Gmail no está conectado/);
  assert.equal(s({ GOOGLE_SA_JSON: '{}', ...ses }, 'ana@formas.ar', cfg), 'ses', 'nunca manda por Soutex desde una casilla de Formas');
  assert.equal(s(ses, 'ana@soutex.com.ar', cfg), 'ses');
  assert.throws(() => s({}, 'ana@formas.ar', cfg), /Email marketing → Envío/);
  assert.throws(() => s(ses, 'ana@formas.ar', { desde: '', responder_a: '' }), /Email marketing → Envío/);
});

test('una base nueva de Soutex no arranca con los equipos ni los pipelines de Formas', () => {
  assert.equal(formas.seed.TEAMS.length, 3);
  assert.deepEqual(soutex.seed.TEAMS, []);
  assert.doesNotMatch(JSON.stringify(soutex.seed.PIPELINES), /Formas|Corporate|NOESTRES/i);
});

// ---------- La publicación ----------

const raiz = new URL('../', import.meta.url);
const leer = (f) => fs.readFileSync(new URL(f, raiz), 'utf8');
const config = (f) => JSON.parse(leer(f).replace(/^\s*\/\/.*$/gm, ''));

test('los dos Hubs comparten la configuración y no comparten ningún recurso', () => {
  const f = config('wrangler.jsonc'), s = config('wrangler.soutex.jsonc');
  for (const k of ['main', 'compatibility_date', 'compatibility_flags', 'assets', 'durable_objects', 'exports', 'triggers', 'placement', 'observability']) assert.deepEqual(s[k], f[k], k);
  const enlaces = (c) => ['d1_databases', 'r2_buckets', 'analytics_engine_datasets', 'ratelimits'].flatMap((k) => c[k].map((x) => x.binding ?? x.name));
  assert.deepEqual(enlaces(s), enlaces(f), 'falta un enlace en wrangler.soutex.jsonc');
  const recursos = (c) => [c.name, c.d1_databases[0].database_name, c.r2_buckets[0].bucket_name, ...c.analytics_engine_datasets.map((x) => x.dataset), ...c.ratelimits.map((x) => x.namespace_id), c.vars.APP_URL];
  assert.deepEqual(recursos(s).filter((x) => recursos(f).includes(x)), []);
  assert.equal(s.define.__EMPRESA__, '"soutex"');
  assert.equal(f.define, undefined);
});

test('publicar Soutex es a mano, con su configuración y sin ninguna clave que mande mails', () => {
  const w = leer('.github/workflows/publicar-soutex.yml');
  assert.doesNotMatch(w, /^\s+(push|schedule|pull_request):/m);
  assert.doesNotMatch(w, /secrets\.(GOOGLE_SA_JSON|AWS_|CLICKUP|FINNEGANS|FIN_|DARWIN|ELEVENLABS)/);
  for (const l of w.split('\n').filter((x) => /npx wrangler (deploy|secret|d1)/.test(x))) assert.match(l, /-c wrangler\.soutex\.jsonc/, l);
});
