// Marcas del cliente (docs/MARCAS.md, src/worker/marcas.ts): permisos, logos por marca, grupo, imagen, combinar y conector. Datos inventados;
// Drive simulado (test/google-falso.mjs).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase } from './enLaBase.mjs';
import { googleFalso } from './google-falso.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787', RUN = Date.now().toString(36);
const pedir = async (method, path, body, headers = {}) => {
  const fd = body instanceof FormData;
  const r = await fetch(`${CRM}/api${path}`, { method, headers: { ...(fd || body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: fd || body === undefined ? body : JSON.stringify(body) });
  return { status: r.status, tipo: r.headers.get('content-type') ?? '', data: (r.headers.get('content-type') ?? '').includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
};
const api = async (...a) => { const r = await pedir(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const como = (u) => ({ 'x-dev-user': u.email });
const usuario = (n, extra = {}) => api('POST', '/users', { email: `${n}.${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', profile: 'comercial', ...extra });
const empresa = (n, owner) => api('POST', '/records/company', { props: { name: `${n} ${RUN}`, ...(owner ? { owner_id: owner.id } : {}) } });
const SVG = (n) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0h${n}v10z"/></svg>`;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const logo = (nombre, contenido, campos = {}) => { const fd = new FormData(); fd.append('archivo', new File([contenido], nombre)); for (const [k, v] of Object.entries(campos)) fd.append(k, String(v)); return fd; };
const nombres = (d) => d.marcas.map((m) => m.nombre);

let g, drive = false, ana, bea, prod;
before(async () => {
  g = await googleFalso();
  drive = (await api('GET', '/integrations/bocetos')).cuenta_de_servicio;
  if (drive) await api('PUT', '/integrations/bocetos', { carpeta: '0ARaizDeBocetos123', usuario: 'drive@formas.ar' });
  [ana, bea, prod] = await Promise.all([usuario('anam'), usuario('beam'), usuario('prodm', { profile: undefined, perfiles: ['produccion'] })]);
});
after(() => g.cerrar());

test('las crea y cambia quien tiene la empresa; las demás las ven, sin las propuestas', async () => {
  const e = await empresa('Lunaria', ana), ruta = `/records/company/${e.id}/marcas`;
  await api('POST', ruta, { proponer: ['Brumal', 'Ostral'], origen: 'En 3 negocios' }, como(ana));
  let d = await api('POST', ruta, { agregar: ['Solárix', 'solarix', 'Brumal'], descartar: ['Ostral'] }, como(ana));
  assert.deepEqual([nombres(d), d.propuestas, d.puede], [['Brumal', 'solarix'], [], true]);
  d = await api('POST', ruta, { proponer: ['Ostral', 'Ferrana', 'SOLÁRIX'] }, como(ana));
  assert.deepEqual(d.propuestas.map((p) => p.nombre), ['Ferrana'], 'lo descartado y lo que ya está no se proponen de nuevo');
  // Quien solo tiene un negocio en la empresa ve las marcas, sin lo que falta confirmar; quien la ve en resumen, los nombres.
  const deBea = await api('POST', '/records/deal', { props: { dealname: `De Bea ${RUN}`, owner_id: bea.id }, associations: [e.id] });
  const otra = await api('GET', ruta, undefined, como(bea));
  assert.deepEqual([nombres(otra), otra.propuestas, otra.puede], [['Brumal', 'solarix'], [], false]);
  const cai = await usuario('caim');
  assert.equal((await pedir('GET', ruta, undefined, como(cai))).status, 403);
  assert.equal((await api('GET', `/empresas/${e.id}/resumen`, undefined, como(cai))).record.props.marcas.split(', ').length, 2);
  assert.ok(deBea.id);
  assert.equal((await pedir('POST', ruta, { agregar: ['X1 marca'] }, como(bea))).status, 403);
  assert.ok((await pedir('POST', ruta, { agregar: ['X1 marca'] }, como(prod))).status === 403);
  assert.equal((await pedir('POST', ruta, { agregar: ['Una, dos'] }, como(ana))).status, 400);
  // Se busca por la marca.
  assert.ok(((r) => (r.results ?? r.records).some((x) => x.id === e.id))(await api('GET', '/records/company?q=solarix', undefined, como(ana))));
  // La lista para confirmar de una vez: la ve ella, no la otra.
  assert.ok((await api('GET', '/marcas/pendientes', undefined, como(ana))).empresas.some((x) => x.id === e.id));
  assert.ok(!(await api('GET', '/marcas/pendientes', undefined, como(bea))).empresas.some((x) => x.id === e.id));
  const m = d.marcas.find((x) => x.nombre === 'Brumal');
  assert.equal((await pedir('PATCH', `/marcas/${m.id}`, { nombre: 'Solarix' }, como(ana))).status, 409);
  assert.equal((await pedir('PATCH', `/marcas/${m.id}`, { nombre: 'Otra' }, como(bea))).status, 403);
  assert.deepEqual(nombres(await api('PATCH', `/marcas/${m.id}`, { nombre: 'Brumal Sur' }, como(ana))), ['Brumal Sur', 'solarix']);
  assert.deepEqual(nombres(await api('DELETE', `/marcas/${m.id}`, undefined, como(ana))), ['solarix']);
});

test('la imagen: PNG en lugar del nombre, y se puede sacar', async () => {
  const e = await empresa('Imagen', ana);
  const m = (await api('POST', `/records/company/${e.id}/marcas`, { agregar: ['Tamboril'] }, como(ana))).marcas[0];
  const fd = (b) => { const f = new FormData(); f.append('foto', new File([b], 'marca.png', { type: 'image/png' })); return f; };
  assert.equal(m.imagen, null);
  assert.equal((await pedir('POST', `/marcas/${m.id}/imagen`, fd('hola'), como(ana))).status, 400, 'no es una imagen');
  assert.equal((await pedir('POST', `/marcas/${m.id}/imagen`, fd(PNG), como(bea))).status, 403);
  const con = (await api('POST', `/marcas/${m.id}/imagen`, fd(PNG), como(ana))).marcas[0];
  const img = await pedir('GET', con.imagen.replace('/api', ''), undefined, como(ana));
  assert.deepEqual([img.status, img.tipo, img.data.equals(PNG)], [200, 'image/png', true]);
  assert.equal((await api('DELETE', `/marcas/${m.id}/imagen`, undefined, como(ana))).marcas[0].imagen, null);
  assert.equal((await pedir('GET', `/marcas/${m.id}/imagen`)).status, 404);
});

test('logos por marca: un principal en cada una, se sugiere la que nombra el pedido y valen en todo el grupo', async (t) => {
  if (!drive) { t.skip('sin GOOGLE_SA_JSON de prueba'); return; }
  const [e, f, otra] = [await empresa('Madre', ana), await empresa('Hermana', ana), await empresa('Ajena', ana)];
  const { marcas } = await api('POST', `/records/company/${e.id}/marcas`, { agregar: ['Ferrana', 'Ostral'] }, como(ana));
  const [fer, ost] = marcas, ruta = `/records/company/${e.id}/logos`;
  const general = await api('POST', ruta, logo('madre.svg', SVG(1)));
  const f1 = await api('POST', ruta, logo('f1.svg', SVG(2), { marca_id: fer.id })), f2 = await api('POST', ruta, logo('f2.svg', SVG(3), { marca_id: fer.id }));
  const o1 = await api('POST', ruta, logo('o1.svg', SVG(4)));
  assert.deepEqual([general.principal, f1.principal, f2.principal, o1.principal], [1, 1, 0, 0]);
  assert.equal((await api('PATCH', `/logos/${o1.id}`, { marca_id: ost.id })).principal, 1, 'al pasar a una marca sin logos, es su principal');
  await api('PATCH', `/logos/${f2.id}`, { principal: true });
  const estado = async () => Object.fromEntries((await api('GET', ruta)).logos.map((l) => [l.id, l.principal]));
  assert.deepEqual(await estado(), { [general.id]: 1, [f1.id]: 0, [f2.id]: 1, [o1.id]: 1 });

  const deal = (n, emp) => api('POST', '/records/deal', { props: { dealname: `${n} ${RUN}` }, associations: [emp.id] });
  const [conMarca, sinMarca, hermana, ajena] = [await deal('Gorras Ferrana', e), await deal('Gorras', e), await deal('Tazas Ostral', f), await deal('Tazas', otra)];
  const sug = async (d) => (await api('GET', `/records/deal/${d.id}/logos`)).sugerido_id;
  assert.deepEqual([await sug(conMarca), await sug(sinMarca), await sug(hermana)], [f2.id, general.id, null]);
  const elegir = (d, l) => pedir('PUT', `/records/deal/${d.id}/logos/producto`, { producto: 'P1', logo_id: l.id });
  assert.equal((await elegir(hermana, o1)).status, 400, 'todavía no son un grupo');
  await api('PUT', `/grupos/empresa/${e.id}`, { con: f.id, modo: 'junto' });
  assert.equal(await sug(hermana), o1.id);
  assert.equal((await elegir(hermana, o1)).status, 200);
  assert.equal((await elegir(ajena, o1)).status, 400);
  assert.deepEqual(nombres(await api('GET', `/records/company/${f.id}/marcas`)), ['Ferrana', 'Ostral']);
  assert.equal((await api('GET', `/records/company/${f.id}/logos`)).logos.find((l) => l.id === o1.id).de_empresa, e.name);

  // Quitar la marca: sus logos quedan como generales, con un solo principal.
  await api('DELETE', `/marcas/${fer.id}`);
  const gen = (await api('GET', ruta)).logos.filter((l) => l.marca_id == null);
  assert.deepEqual([gen.length, gen.filter((l) => l.principal).map((l) => l.id)], [3, [general.id]]);
});

test('al combinar empresas, las marcas que se llaman igual quedan en una con todos sus logos', async (t) => {
  if (!drive) { t.skip('sin GOOGLE_SA_JSON de prueba'); return; }
  const [a, b] = [await empresa('Queda', ana), await empresa('Se va', ana)];
  const [ma] = (await api('POST', `/records/company/${a.id}/marcas`, { agregar: ['Brumal'] })).marcas;
  const mb = (await api('POST', `/records/company/${b.id}/marcas`, { agregar: ['BRUMAL', 'Ferrana'] })).marcas;
  await api('POST', `/records/company/${a.id}/logos`, logo('a.svg', SVG(5), { marca_id: ma.id }));
  await api('POST', `/records/company/${b.id}/logos`, logo('b.svg', SVG(6), { marca_id: mb.find((m) => m.nombre === 'BRUMAL').id }));
  await api('POST', `/records/company/${b.id}/logos`, logo('c.svg', SVG(7), { marca_id: mb.find((m) => m.nombre === 'Ferrana').id }));
  await api('POST', `/records/company/${a.id}/merge`, { other_id: b.id });
  const d = await api('GET', `/records/company/${a.id}/marcas`);
  assert.deepEqual(d.marcas.map((m) => [m.nombre, m.logos]), [['Brumal', 2], ['Ferrana', 1]]);
  const ls = (await api('GET', `/records/company/${a.id}/logos`)).logos;
  assert.equal(ls.filter((l) => l.marca_id === ma.id && l.principal).length, 1);
  assert.equal((await api('GET', `/records/company/${a.id}`)).record.props.marcas, 'Brumal, Ferrana');
});

test('el Hub propone solo, y desde Claude se ve, propone y confirma con los mismos permisos', async () => {
  const e = await empresa('Conector', ana);
  const w = [`Zumbral${RUN}`, `Quimera${RUN}`].map((x) => x.replace(/\d/g, 'x'));
  for (const m of w) for (const p of ['Remeras', 'Tazas']) await api('POST', '/records/deal', { props: { dealname: `${p} ${m}` }, associations: [e.id] });
  assert.equal((await pedir('POST', '/marcas/buscar', {}, como(ana))).status, 403);
  await api('POST', '/marcas/buscar', {});
  const claude = async (u) => {
    const { token } = await api('POST', '/tokens', { name: `Claude ${RUN}`, source: 'mcp', user_id: u.id });
    const rpc = async (method, params) => (await (await fetch(`${CRM}/mcp/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
    return { lista: async () => (await rpc('tools/list')).tools.map((x) => x.name), usar: async (name, args) => { const r = await rpc('tools/call', { name, arguments: args }); return r.isError ? { error: r.content[0].text } : JSON.parse(r.content[0].text); } };
  };
  const [ca, cb, cp] = [await claude(ana), await claude(bea), await claude(prod)];
  const pend = (await ca.usar('marcas_ver', {})).empresas.find((x) => x.id === e.id);
  assert.deepEqual(pend.propuestas.map((p) => p.nombre).sort(), [...w].sort());
  assert.equal(pend.propuestas[0].origen, 'En 2 negocios');
  const d = await ca.usar('marcas_cambiar', { empresa_id: e.id, agregar: [w[0]], descartar: [w[1]] });
  assert.deepEqual([nombres(d), d.propuestas], [[w[0]], []]);
  assert.ok((await ca.usar('marcas_imagen', { marca_id: d.marcas[0].id, base64: PNG.toString('base64'), tipo: 'image/png' })).marcas[0].imagen);
  assert.match((await cb.usar('marcas_cambiar', { empresa_id: e.id, agregar: ['Nada'] })).error, /es de/);
  assert.ok(!(await cp.lista()).includes('marcas_cambiar'));
  assert.equal((await ca.usar('marcas_cambiar', { marca_id: d.marcas[0].id, quitar: true })).marcas.length, 0);
  enLaBase(`DELETE FROM settings WHERE key = 'marcas_propuestas_at'`);
});
