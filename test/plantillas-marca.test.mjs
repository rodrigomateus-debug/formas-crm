// Email marketing, parte 4.5: la marca de los mails (la cambia Admin, con contraste mínimo), las secciones guardadas del
// equipo (copia o sincronizada, con versión) y la galería de plantillas de inicio.
import { test } from 'node:test';
import assert from 'node:assert/strict';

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

test('marca: la ve Marketing, la cambia Admin, se lee y llega al mail', async () => {
  const eva = await usuario('eva-marca', { perfiles: ['marketing'] });
  const E = { 'x-dev-user': eva.email };
  const pepe = await usuario('pepe-marca', { perfiles: ['comercial'] });
  let r = await call('GET', '/marketing/marca', undefined, E);
  assert.equal(r.status, 200);
  assert.equal(r.data.puede_cambiar, false);
  assert.equal(r.data.marca.principal, '#000085');
  assert.equal((await call('PUT', '/marketing/marca', { principal: '#123456' }, E)).status, 403);
  assert.equal((await call('GET', '/marketing/marca', undefined, { 'x-dev-user': pepe.email })).status, 403);

  // Contraste: un texto clarito o un botón que no se lee no pasan.
  r = await call('PUT', '/marketing/marca', { texto: '#cccccc' });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /texto se lee poco/);
  r = await call('PUT', '/marketing/marca', { boton: '#8cc63f', boton_texto: '#ffffff' });
  assert.match(r.data.error, /texto del botón se lee poco/);
  assert.match((await call('PUT', '/marketing/marca', { principal: 'rojo' })).data.error, /#1A2B3C/);
  assert.match((await call('PUT', '/marketing/marca', { encabezado: 'blanco' })).data.error, /falta el logo a color/);

  try {
    r = await call('PUT', '/marketing/marca', { principal: '#7a1f5c', acento: '#f5a623', boton: '#0b6e4f', boton_texto: '#ffffff', redondeo: 20,
      encabezado: 'blanco', logo_color: 'https://formas.ar/logo-color.png' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.cambios.length > 0, true);
    const v = await call('POST', '/marketing/plantillas/vista-previa', { asunto: 'Hola', preheader: 'x', bloques: [{ tipo: 'titulo', texto: 'Título' }, { tipo: 'texto', texto: 'Mirá [esto](https://formas.ar).' }, { tipo: 'boton', texto: 'Ver', url: 'https://formas.ar' }] }, E);
    assert.equal(v.status, 200);
    assert.match(v.data.html, /color:#7a1f5c">Título/);
    assert.match(v.data.html, /bgcolor="#0b6e4f" style="border-radius:20px"/);
    assert.match(v.data.html, /background:#f5a623/);
    assert.match(v.data.html, /class="mk-logo-c" src="https:\/\/formas.ar\/logo-color.png"/);
    assert.match(v.data.html, /class="mk-logo-o"/, 'en modo oscuro pasa al logo claro');
    assert.match(v.data.html, /<a href="https:\/\/formas.ar" style="color:#7a1f5c/);
  } finally {
    // Vuelve a la de Formas para el resto de las pruebas.
    await call('PUT', '/marketing/marca', { principal: '#000085', acento: '#8cc63f', texto: '#1f2333', fondo: '#f2f3f7', boton: '#000085', boton_texto: '#ffffff', redondeo: 8, encabezado: 'color', logo_claro: '', logo_color: '' });
  }
  const v = await call('POST', '/marketing/plantillas/vista-previa', { asunto: 'Hola', preheader: 'x', bloques: [{ tipo: 'titulo', texto: 'Título' }] }, E);
  assert.match(v.data.html, /formas-logo-white\.png/);
  assert.doesNotMatch(v.data.html, /class="mk-logo-c"/);
});

test('secciones del equipo: copia o sincronizada, versión, usos y permisos', async () => {
  const eva = await usuario('eva-sec-eq', { perfiles: ['marketing'] });
  const E = { 'x-dev-user': eva.email };
  const sol = await usuario('sol-sec-eq', { perfiles: ['marketing'], role: 'viewer' });
  const pepe = await usuario('pepe-sec-eq', { perfiles: ['comercial'] });
  const cierre = { tipo: 'seccion', columnas: [{ bloques: [{ tipo: 'texto', texto: `Cierre ${RUN}` }, { tipo: 'firma' }] }], estilo: { fondo: '#eef6e4' } };

  assert.equal((await call('POST', '/marketing/secciones', { nombre: 'X', seccion: cierre }, { 'x-dev-user': sol.email })).status, 403);
  assert.equal((await call('GET', '/marketing/secciones', undefined, { 'x-dev-user': pepe.email })).status, 403);
  assert.equal((await call('GET', '/marketing/secciones', undefined, { 'x-dev-user': sol.email })).status, 200, 'Solo mira la ve');
  assert.equal((await call('POST', '/marketing/secciones', { nombre: '', seccion: cierre }, E)).status, 400);
  const mala = await call('POST', '/marketing/secciones', { nombre: 'Mala', seccion: { tipo: 'seccion', columnas: [{ bloques: [{ tipo: 'boton', texto: 'Ver', url: 'http://x.com' }] }] } }, E);
  assert.equal(mala.status, 400);
  assert.match(mala.data.error, /https/);

  let g = await call('POST', '/marketing/secciones', { nombre: `Cierre ${RUN}`, seccion: { ...cierre, guardada: { id: 99, version: 9 } }, sincronizada: true }, E);
  assert.equal(g.status, 200, JSON.stringify(g.data));
  assert.equal(g.data.version, 1);
  assert.equal(g.data.sincronizada, true);
  assert.equal(g.data.seccion.guardada, undefined, 'se guarda sin la referencia');
  const id = g.data.id;

  // Una plantilla que la usa sincronizada.
  const pl = await call('POST', '/marketing/plantillas', { nombre: `Usa ${RUN}`, asunto: 'Hola', preheader: 'x', bloques: [{ tipo: 'titulo', texto: 'Hola' }, { ...cierre, guardada: { id, version: 1 } }] }, E);
  assert.equal(pl.status, 200, JSON.stringify(pl.data));
  assert.deepEqual(pl.data.secciones[1].guardada, { id, version: 1 });
  let lista = (await call('GET', '/marketing/secciones', undefined, E)).data.secciones;
  assert.equal(lista.find((x) => x.id === id).usos, 1);

  // Cambiar el nombre no sube la versión; cambiar el contenido sí.
  g = await call('PUT', `/marketing/secciones/${id}`, { nombre: `Cierre nuevo ${RUN}` }, E);
  assert.equal(g.data.version, 1);
  g = await call('PUT', `/marketing/secciones/${id}`, { seccion: { ...cierre, estilo: { fondo: '#fff4d6' } } }, E);
  assert.equal(g.data.version, 2);
  assert.equal(g.data.usos, 1);
  // La plantilla no cambia sola.
  assert.equal((await call('GET', `/marketing/plantillas/${pl.data.id}`, undefined, E)).data.secciones[1].estilo.fondo, '#eef6e4');

  // Una referencia mal armada no se guarda.
  const mal = await call('POST', '/marketing/plantillas', { nombre: 'Mal', asunto: 'Hola', preheader: 'x', bloques: [{ tipo: 'titulo', texto: 'Hola' }, { ...cierre, guardada: { id: 'x' } }] }, E);
  assert.equal(mal.status, 400);

  assert.equal((await call('DELETE', `/marketing/secciones/${id}`, undefined, { 'x-dev-user': sol.email })).status, 403);
  assert.equal((await call('DELETE', `/marketing/secciones/${id}`, undefined, E)).status, 200);
  lista = (await call('GET', '/marketing/secciones', undefined, E)).data.secciones;
  assert.equal(lista.some((x) => x.id === id), false);
  assert.equal((await call('GET', `/marketing/plantillas/${pl.data.id}`, undefined, E)).data.secciones.length, 2, 'la plantilla se queda con su copia');
});

test('galería: las plantillas de inicio pasan la revisión', async () => {
  const eva = await usuario('eva-gal', { perfiles: ['marketing'] });
  const E = { 'x-dev-user': eva.email };
  const pepe = await usuario('pepe-gal', { perfiles: ['comercial'] });
  assert.equal((await call('GET', '/marketing/plantillas/inicios', undefined, { 'x-dev-user': pepe.email })).status, 403);
  const r = await call('GET', '/marketing/plantillas/inicios', undefined, E);
  assert.equal(r.status, 200);
  assert.ok(r.data.inicios.length >= 6);
  for (const i of r.data.inicios) {
    const v = await call('POST', '/marketing/plantillas/vista-previa', { asunto: i.asunto, preheader: i.preheader, bloques: i.bloques }, E);
    assert.deepEqual(v.data.errores, [], i.clave);
    assert.deepEqual(v.data.riesgo, [], `${i.clave}: sin palabras de riesgo`);
  }
  assert.equal((await call('GET', '/marketing/plantillas/inicios/fin-de-ano', undefined, E)).data.nombre, 'Fin de año');
  assert.equal((await call('GET', '/marketing/plantillas/inicios/nada', undefined, E)).status, 404);
});

test('marca, secciones y galería desde Claude (conector MCP)', async () => {
  const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
  const rpc = async (tok, method, params) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
  const clienteDe = async (u) => {
    const tok = await tokenDe(u);
    const fn = async (name, args = {}) => { const r = await rpc(tok, 'tools/call', { name, arguments: args }); return r.isError ? { error: r.content[0].text } : r.structuredContent; };
    fn.herramientas = async () => (await rpc(tok, 'tools/list', {})).tools.map((t) => t.name);
    return fn;
  };
  const ok = (r) => { assert.ok(!r?.error, r?.error); return r; };
  const eva = await usuario('eva-mcp-marca', { perfiles: ['marketing'] });
  const sol = await usuario('sol-mcp-marca', { perfiles: ['marketing'], role: 'viewer' });
  const olga = await usuario('olga-mcp-marca', { perfiles: ['comercial'] });
  const [A, E, S, O] = await Promise.all([(await call('GET', '/me')).data, eva, sol, olga].map(clienteDe));

  const le = await E.herramientas();
  for (const t of ['marketing_marca', 'marketing_secciones', 'marketing_guardar_seccion', 'marketing_borrar_seccion', 'marketing_inicios']) assert.ok(le.includes(t), t);
  assert.ok(!le.includes('marketing_guardar_marca'), 'la marca la cambia Admin');
  assert.ok((await A.herramientas()).includes('marketing_guardar_marca'));
  assert.ok(!(await O.herramientas()).includes('marketing_marca'));

  assert.equal(ok(await E('marketing_marca')).puede_cambiar, false);
  assert.match((await E('marketing_guardar_marca', { principal: '#123456' })).error, /perfil/);
  assert.match((await A('marketing_guardar_marca', { texto: '#dddddd' })).error, /se lee poco/);
  ok(await A('marketing_guardar_marca', { redondeo: 8 }));

  const sec = { tipo: 'seccion', columnas: [{ bloques: [{ tipo: 'texto', texto: `Desde Claude ${RUN}` }] }] };
  const g = ok(await E('marketing_guardar_seccion', { nombre: `Claude ${RUN}`, seccion: sec, sincronizada: true }));
  assert.equal(g.version, 1);
  assert.equal(ok(await E('marketing_guardar_seccion', { id: g.id, seccion: { ...sec, estilo: { fondo: '#eef6e4' } } })).version, 2);
  assert.ok(ok(await S('marketing_secciones')).secciones.some((x) => x.id === g.id));
  assert.match((await S('marketing_borrar_seccion', { id: g.id })).error, /solo lectura/);
  ok(await E('marketing_borrar_seccion', { id: g.id }));

  assert.ok(ok(await E('marketing_inicios')).inicios.length >= 6);
  assert.equal(ok(await E('marketing_inicios', { clave: 'evento' })).clave, 'evento');
  assert.match((await E('marketing_inicios', { clave: 'nada' })).error, /no existe/);
});
