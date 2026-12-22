// Email marketing, parte 4.4 (src/worker/plantillasia.ts): la IA del editor de mails. Asunto, texto de un bloque, una
// sección y el mail entero; todo pasa por la revisión del editor, con tope diario por persona y solo para quien edita
// plantillas. Claude simulado en el puerto 8797 (ver .dev.vars.example).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;

// Lo que "contesta" Claude según lo que se le pide.
const sec = (bloques, fondo = '') => ({ fondo, columnas: [{ bloques }] });
const bl = (tipo, x = {}) => ({ tipo, texto: '', titulo: '', url: '', alt: '', codigo: '', documento_id: 0, filas: [], ...x });
const pedidos = [];
let claude;
before(async () => {
  claude = http.createServer(async (req, res) => {
    let body = '';
    for await (const ch of req) body += ch;
    res.setHeader('content-type', 'application/json');
    if (!req.url.startsWith('/anthropic/v1/messages')) { res.statusCode = 404; return res.end('{}'); }
    const p = JSON.parse(body);
    pedidos.push({ ...p, beta: req.headers['anthropic-beta'] });
    const m = p.messages[0].content;
    let out;
    if (m.includes('Proponé 3 asuntos')) {
      out = { opciones: [
        { asunto: '¡Termos GRATIS para tu equipo!', preheader: 'Pedí los tuyos' },
        { asunto: '{{nombre}}, llegaron los termos', preheader: 'Sin valor por defecto: no pasa' },
        { asunto: '{{nombre|Hola}}, ¿ya pensaste los regalos?', preheader: 'Termos con el logo de {{empresa}}' },
      ] };
    } else if (m.includes('Es un bloque de tipo')) {
      out = m.includes('Corregí') ? { opciones: ['Hola, te escribimos por los termos.'] }
        : { opciones: ['Llegaron los termos nuevos, con el logo de {{empresa}}.', 'Mirá los termos: [ver el catálogo](http://formas.ar)', 'Termos nuevos 100% acero.'] };
    } else if (m.includes('UNA sección')) {
      out = { opciones: [
        { fondo: '#eef6e4', columnas: [{ bloques: [bl('imagen', { alt: 'Foto del termo' }), bl('titulo', { texto: 'Termo Andes' })] }, { bloques: [bl('imagen', { alt: 'Foto de la botella' }), bl('titulo', { texto: 'Botella Sur' })] }] },
        { fondo: '#123456', columnas: [{ bloques: [bl('catalogo', { documento_id: 999999, titulo: 'No existe' }), bl('boton', { texto: 'Pedí muestra', url: 'javascript:alert(1)' })] }] },
        { fondo: '', columnas: [{ bloques: [] }] },
      ] };
    } else if (m.includes('Armá 2 propuestas')) {
      out = { opciones: [
        { nombre: 'Termos fin de año', asunto: '{{nombre|Hola}}, termos para fin de año', preheader: 'Pedí una muestra', secciones: [
          sec([bl('titulo', { texto: 'Termos con tu logo' })]), sec([bl('imagen', { alt: 'Foto de los termos' })]),
          sec([bl('texto', { texto: 'Para tu equipo, entrega en [fecha].' }), bl('boton', { texto: 'Pedí una muestra', url: 'https://formas.ar/muestra' })], '#f2f3f7'),
          sec([bl('tabla', { filas: [['Producto', 'Mínimo'], ['Termo', '50']] })]), sec([bl('firma')]),
        ] },
        { nombre: 'Corta', asunto: 'Regalos de fin de año', preheader: 'Termos y más', secciones: [sec([bl('titulo', { texto: 'Hola' }), bl('texto', { texto: 'Te contamos.' })])] },
      ] };
    }
    res.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: p.model, stop_reason: 'end_turn', usage: { input_tokens: 120, output_tokens: 80 },
      content: [{ type: 'text', text: JSON.stringify(out ?? { opciones: [] }) }] }));
  });
  await new Promise((r) => claude.listen(8797, r));
});
after(() => { claude?.close(); });

test('plantillas IA: asunto, texto, sección y mail entero, revisados', async () => {
  const eva = await usuario('eva-ia', { perfiles: ['marketing'] });
  const E = { 'x-dev-user': eva.email };
  const ctx = { asunto: 'Fin de año', preheader: '', bloques: [{ tipo: 'texto', texto: 'Termos personalizados.' }] };

  // Asunto: la del {{nombre}} sin valor por defecto se descarta; la que suena a spam va última y avisa.
  let r = await call('POST', '/marketing/plantillas/ia', { accion: 'asunto', ...ctx }, E);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.opciones.map((o) => o.asunto), ['{{nombre|Hola}}, ¿ya pensaste los regalos?', '¡Termos GRATIS para tu equipo!']);
  assert.deepEqual(r.data.opciones[1].riesgo, ['gratis']);
  assert.equal(r.data.quedan, 49);
  const ultimo = pedidos.at(-1);
  assert.equal(ultimo.model, 'claude-opus-5-5');
  assert.equal(ultimo.fallbacks, 'default');
  assert.match(ultimo.beta, /server-side-fallback-2026-07-01/);
  assert.equal(ultimo.output_config.format.type, 'json_schema');
  assert.match(ultimo.system, /voseo/);
  assert.match(ultimo.system, /«gratis»/, 'le pasa la lista de palabras de riesgo');
  assert.match(ultimo.messages[0].content, /Termos personalizados/, 'le pasa el mail que se está armando');

  // Texto: el link sin https no pasa la revisión; el «100%» avisa.
  r = await call('POST', '/marketing/plantillas/ia', { accion: 'texto', modo: 'escribir', tipo: 'texto', pedido: 'contá de los termos', ...ctx }, E);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.opciones.map((o) => o.texto), ['Llegaron los termos nuevos, con el logo de {{empresa}}.', 'Termos nuevos 100% acero.']);
  assert.deepEqual(r.data.opciones[1].riesgo, ['100%']);
  r = await call('POST', '/marketing/plantillas/ia', { accion: 'texto', modo: 'corregir', tipo: 'texto', texto: 'ola, te escrivimos', ...ctx }, E);
  assert.deepEqual(r.data.opciones.map((o) => o.texto), ['Hola, te escribimos por los termos.']);
  assert.match(pedidos.at(-1).messages[0].content, /ola, te escrivimos/);
  // Lo que no tiene sentido no gasta un pedido.
  assert.equal((await call('POST', '/marketing/plantillas/ia', { accion: 'texto', modo: 'acortar', tipo: 'texto', texto: '' }, E)).status, 400);
  assert.equal((await call('POST', '/marketing/plantillas/ia', { accion: 'texto', modo: 'volar', tipo: 'texto', texto: 'x' }, E)).status, 400);
  assert.equal((await call('POST', '/marketing/plantillas/ia', { accion: 'otra' }, E)).status, 400);
  assert.equal((await call('POST', '/marketing/plantillas/ia', { accion: 'plantilla', pedido: 'corto' }, E)).status, 400);

  // Sección: se arman bloques reales; las imágenes quedan para subir; el catálogo que no existe y el link raro no pasan.
  r = await call('POST', '/marketing/plantillas/ia', { accion: 'seccion', pedido: 'vidriera de 2 productos', ...ctx }, E);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.opciones.length, 2);
  const [a, b] = r.data.opciones;
  assert.equal(a.tipo, 'seccion');
  assert.equal(a.columnas.length, 2);
  assert.deepEqual(a.estilo, { fondo: '#eef6e4' });
  assert.deepEqual(a.columnas[0].bloques[0], { tipo: 'imagen', src: '', alt: 'Foto del termo', url: '' });
  assert.deepEqual(b.columnas[0].bloques, [{ tipo: 'boton', texto: 'Pedí muestra', url: 'https://formas.ar' }]);
  assert.equal(b.estilo, undefined, 'un fondo que no es de la marca no pasa');

  // El mail entero: 2 propuestas, que el servidor puede mostrar en la vista previa; lo pendiente se cuenta.
  r = await call('POST', '/marketing/plantillas/ia', { accion: 'plantilla', pedido: 'Lanzamiento de termos para fin de año, que pidan muestra' }, E);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.opciones.length, 2);
  const p = r.data.opciones[0];
  assert.equal(p.nombre, 'Termos fin de año');
  assert.equal(p.secciones.length, 5);
  assert.equal(p.pendientes, 1, 'la foto para subir');
  const v = await call('POST', '/marketing/plantillas/vista-previa', { asunto: p.asunto, preheader: p.preheader, bloques: p.secciones }, E);
  assert.equal(v.status, 200);
  assert.deepEqual(v.data.errores, ['Bloque 2: falta subir la imagen.']);
  assert.match(v.data.html, /Termos con tu logo/);
  assert.equal(r.data.opciones[1].pendientes, 0);

  const cupo = await call('GET', '/marketing/plantillas/ia/cupo', undefined, E);
  assert.deepEqual(cupo.data, { tope: 50, usados: 5, quedan: 45 });
});

test('plantillas IA: tope diario y permisos', async () => {
  const flor = await usuario('flor-ia', { perfiles: ['marketing'] });
  const F = { 'x-dev-user': flor.email };
  const pedido = { accion: 'texto', modo: 'corregir', tipo: 'titulo', texto: 'Hola' };
  for (let i = 0; i < 50; i++) assert.equal((await call('POST', '/marketing/plantillas/ia', pedido, F)).status, 200);
  const r = await call('POST', '/marketing/plantillas/ia', pedido, F);
  assert.equal(r.status, 429);
  assert.match(r.data.error, /50 pedidos de IA de hoy/);

  // Solo mira y quien no es de Marketing no la usan (tampoco por la API).
  const sol = await usuario('sol-ia', { perfiles: ['marketing'], role: 'viewer' });
  const pepe = await usuario('pepe-ia', { perfiles: ['comercial'] });
  assert.equal((await call('POST', '/marketing/plantillas/ia', pedido, { 'x-dev-user': sol.email })).status, 403);
  assert.equal((await call('POST', '/marketing/plantillas/ia', pedido, { 'x-dev-user': pepe.email })).status, 403);
  assert.equal((await call('GET', '/marketing/plantillas/ia/cupo', undefined, { 'x-dev-user': pepe.email })).status, 403);
});
