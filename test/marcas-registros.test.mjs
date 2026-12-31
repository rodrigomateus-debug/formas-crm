// La marca del cliente en contactos, negocios y bocetos (docs/MARCAS.md, src/worker/marcasRegistros.ts): sugerencias, permisos, lote, buscador,
// filtro, bocetos, combinar y conector. Datos inventados; Drive simulado (test/google-falso.mjs).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase } from './enLaBase.mjs';
import { googleFalso } from './google-falso.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787', RUN = Date.now().toString(36);
const pedir = async (method, path, body, headers = {}) => {
  const fd = body instanceof FormData;
  const r = await fetch(`${CRM}/api${path}`, { method, headers: { ...(fd || body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: fd || body === undefined ? body : JSON.stringify(body) });
  return { status: r.status, data: await r.json() };
};
const api = async (...a) => { const r = await pedir(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const como = (u) => ({ 'x-dev-user': u.email });
const usuario = (n, extra = {}) => api('POST', '/users', { email: `${n}.${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', profile: 'comercial', ...extra });
const empresa = (n, owner) => api('POST', '/records/company', { props: { name: `${n} ${RUN}`, owner_id: owner.id } });
const deal = (n, owner, ...con) => api('POST', '/records/deal', { props: { dealname: `${n} ${RUN}`, owner_id: owner.id }, associations: con.map((x) => x.id) });
const persona = (n, props, owner, ...con) => api('POST', '/records/contact', { props: { firstname: n, lastname: RUN, origen_del_contacto: 'Llamada entrante', owner_id: owner.id, ...props }, associations: con.map((x) => x.id) });
const marcas = async (e, ...agregar) => (await api('POST', `/records/company/${e.id}/marcas`, { agregar })).marcas;
const ver = (t, r, u) => api('GET', `/records/${t}/${r.id}/marcas`, undefined, u ? como(u) : {});
const sug = (d) => d.sugeridas.map((s) => [s.marca.nombre, s.motivo]);
const son = (d) => d.marcas.map((m) => m.nombre);
const campo = async (t, r) => (await api('GET', `/records/${t}/${r.id}`)).record.props.marcas ?? null;

let g, drive, ana, bea, prod, mkt;
before(async () => {
  g = await googleFalso();
  drive = (await api('GET', '/integrations/bocetos')).cuenta_de_servicio;
  if (drive) await api('PUT', '/integrations/bocetos', { carpeta: '0ARaizDeBocetos123', usuario: 'drive@formas.ar' });
  [ana, bea, prod, mkt] = await Promise.all([usuario('anar'), usuario('bear'), usuario('prodr', { profile: undefined, perfiles: ['produccion'] }), usuario('mktr', { profile: undefined, perfiles: ['marketing'] })]);
});
after(() => g.cerrar());

test('se sugiere con su motivo, nada se marca solo, y lo que se dice que no no vuelve', async () => {
  const e = await empresa('Lunaria', ana);
  const [bru, sur, ost] = await marcas(e, 'Brumal', 'Brumal Sur', 'Ostral');
  const neg = await deal('Gorras Brumal Sur', ana, e);
  let d = await ver('deal', neg, ana);
  assert.deepEqual([son(d), sug(d), d.opciones.length, d.puede], [[], [['Brumal Sur', 'Por el nombre']], 3, true], 'no suma además «Brumal»');
  assert.equal(await campo('deal', neg), null);
  d = await api('POST', `/records/deal/${neg.id}/marcas`, { agregar: [sur.id, 'ostral'] }, como(ana));
  assert.deepEqual([son(d), d.sugeridas, await campo('deal', neg)], [['Brumal Sur', 'Ostral'], [], 'Brumal Sur, Ostral'], 'puede tener varias');
  const cargo = await persona('Caro', { jobtitle: 'Marketing Ostral', email: `caro.${RUN}@brumal.com.ar` }, ana, e), mail = await persona('Mia', { email: `mia.${RUN}@brumal.com.ar` }, ana, e);
  assert.deepEqual([sug(await ver('contact', cargo, ana)), sug(await ver('contact', mail, ana))], [[['Ostral', 'Por su cargo']], [['Brumal', 'Por su mail']]]);
  // Con o sin apóstrofo y pegada a un número; y la casilla de la empresa no es la de una marca que se llama igual.
  const f = await empresa("D'Arvel", ana);
  await marcas(f, "Kirel's", 'Nanel', "D'Arvel");
  const nombra = async (n) => sug(await ver('deal', await deal(n, ana, f), ana)).map((x) => x[0]).sort();
  assert.deepEqual([await nombra('Neceser KIRELS'), await nombra('Kit kirel´s y NANEL3'), await nombra('Merch DARVEL')], [["Kirel's"], ["Kirel's", 'Nanel'], ["D'Arvel"]]);
  assert.deepEqual(sug(await ver('contact', await persona('Eva', { email: `eva.${RUN}@darvel.com.ar` }, ana, f), ana)), []);
  // Un negocio sin nada en el nombre toma la de su contacto, si está confirmada.
  const tazas = await deal('Tazas', ana, e, mail);
  assert.deepEqual(sug(await ver('deal', tazas, ana)), []);
  await api('POST', `/records/contact/${mail.id}/marcas`, { agregar: [bru.id] }, como(ana));
  assert.deepEqual(sug(await ver('deal', tazas, ana)).map((x) => [x[0], x[1].startsWith('Por su contacto, Mia')]), [['Brumal', true]]);
  d = await api('POST', `/records/deal/${tazas.id}/marcas`, { quitar: [bru.id] }, como(ana));
  assert.deepEqual([son(d), d.sugeridas], [[], []]);
  assert.equal((await pedir('POST', `/records/deal/${tazas.id}/marcas`, { agregar: ['Inventada'] }, como(ana))).status, 400);
  assert.equal((await pedir('POST', `/records/deal/${tazas.id}/marcas`, {}, como(ana))).status, 400);
  // Sin marcas en la empresa no hay nada para mostrar.
  const sin = await ver('deal', await deal('Gorras Brumal', ana, await empresa('Sin marcas', ana)), ana);
  assert.deepEqual([sin.marcas, sin.sugeridas, sin.opciones], [[], [], []]);
  assert.ok(ost.id);
});

test('la cambia quien puede cambiar el registro; se busca y se filtra por ella', async () => {
  const e = await empresa('Permisos', ana), n = `Zafral${RUN.replace(/\d/g, 'x')}`, [m] = await marcas(e, n);
  const [deAna, deBea] = [await deal('Uno', ana, e), await deal('Dos', bea, e)], c = await persona('Leo', {}, ana, e);
  const poner = (t, r, u) => pedir('POST', `/records/${t}/${r.id}/marcas`, { agregar: [m.id] }, como(u));
  assert.ok((await poner('deal', deAna, bea)).status >= 403);
  assert.equal((await poner('deal', deBea, bea)).status, 200, 'la elige aunque la empresa sea de otra');
  assert.ok((await poner('deal', deAna, prod)).status >= 403);
  assert.ok((await poner('deal', deAna, mkt)).status >= 403);
  assert.equal((await poner('deal', deAna, ana)).status, 200);
  assert.equal((await poner('contact', c, ana)).status, 200);
  const lista = async (q, u) => { const r = await api('GET', `/records/deal?${q}`, undefined, u ? como(u) : {}); return (r.results ?? r.records).map((x) => x.id).sort(); };
  assert.deepEqual(await lista(`q=${n}`), [deAna.id, deBea.id].sort());
  // Los de una marca: cada una ve los suyos.
  const de = async (u, que) => (await api('GET', `/marcas/${m.id}/registros?que=${que}`, undefined, como(u)))[que].map((x) => x.id);
  assert.deepEqual([await de(bea, 'negocios'), await de(ana, 'contactos')], [[deBea.id], [c.id]]);
  assert.equal((await pedir('GET', `/marcas/${m.id}/registros?que=nada`, undefined, como(ana))).status, 400);
  const cuentas = (await api('GET', `/records/company/${e.id}/marcas`)).marcas[0];
  assert.deepEqual([cuentas.contactos, cuentas.negocios], [1, 2]);
  // Renombrar, quitar y volver a agregar la marca se ve en los registros.
  await api('PATCH', `/marcas/${m.id}`, { nombre: `${n} Dos` });
  assert.equal(await campo('deal', deAna), `${n} Dos`);
  await api('DELETE', `/marcas/${m.id}`);
  assert.deepEqual([await campo('deal', deAna), son(await ver('deal', deAna))], [null, []]);
  await marcas(e, `${n} Dos`);
  assert.equal(await campo('contact', c), `${n} Dos`, 'vuelve con sus contactos y negocios');
  // El campo no se escribe a mano.
  await pedir('PATCH', `/records/deal/${deAna.id}`, { props: { marcas: 'Cualquiera' } });
  assert.equal(await campo('deal', deAna), `${n} Dos`);
});

test('ordenar lo anterior: en lote, solo lo que puede cambiar, y lo destildado no vuelve', async () => {
  const e = await empresa('Lote', ana), otra = await empresa('Otra', ana), [bru, ost] = await marcas(e, 'Brumal', 'Ostral'), [ajena] = await marcas(otra, 'Ferrana');
  const [a, b, sin, deBea, fuera] = [await deal('Gorras Brumal', ana, e), await deal('Tazas Ostral', ana, e), await deal('Lapiceras', ana, e), await deal('Mochilas Ostral', bea, e), await deal('Gorras Brumal', ana, otra)];
  const ruta = `/records/company/${e.id}/marcas/ordenar`;
  const d = await api('GET', ruta);
  assert.deepEqual([d.registros.map((r) => r.id).sort(), d.sin_pista], [[a.id, b.id, deBea.id].sort(), 1]);
  assert.equal((await pedir('GET', ruta, undefined, como(bea))).status, 403, 'es de quien tiene la empresa');
  const deAna = (await api('GET', ruta, undefined, como(ana))).registros.map((r) => r.id);
  assert.ok(!deAna.includes(deBea.id), 'los negocios de otra no');
  const aplicar = (body, u = ana) => pedir('POST', ruta, body, como(u));
  assert.equal((await aplicar({ asignar: [{ id: a.id, marcas: [ajena.id] }] })).status, 400);
  assert.equal((await aplicar({ asignar: [{ id: a.id, marcas: [bru.id] }, { id: fuera.id, marcas: [bru.id] }] })).status, 403);
  assert.equal((await aplicar({ asignar: [{ id: deBea.id, marcas: [ost.id] }] })).status, 403);
  assert.equal(await campo('deal', a), null, 'si algo no va, no se cambia nada');
  assert.equal((await aplicar({ asignar: 'todo' })).status, 400);
  assert.deepEqual((await aplicar({ asignar: [{ id: a.id, marcas: [bru.id] }], descartar: [{ id: b.id, marcas: [ost.id] }] })).data, { asignados: 1, descartados: 1 });
  assert.deepEqual([await campo('deal', a), await campo('deal', b), (await api('GET', ruta, undefined, como(ana))).registros], ['Brumal', null, []]);
  assert.ok(sin.id);
});

test('bocetos y logos: primero los de su marca', async (t) => {
  if (!drive) { t.skip('sin GOOGLE_SA_JSON de prueba'); return; }
  const n = RUN.replace(/\d/g, 'x'), [A, B] = [`Quilmar${n}`, `Vendral${n}`];
  const e = await empresa('Bocetera', ana), [ma, mb] = await marcas(e, A, B);
  const [na, nb, ns] = [await deal('Gorras', ana, e), await deal(`Tazas ${B}`, ana, e), await deal('Lapiceras', ana, e)];
  await api('POST', `/records/deal/${na.id}/marcas`, { agregar: [ma.id] });
  const pdf = Buffer.from('%PDF-1.4\n%%EOF');
  const subir = (r, nombre) => { const fd = new FormData(); fd.append('archivo', new File([pdf], nombre, { type: 'application/pdf' })); return api('POST', `/records/deal/${r.id}/bocetos`, fd); };
  await subir(na, 'uno.pdf'); await subir(nb, 'dos.pdf'); await subir(ns, 'tres.pdf');
  const de = async (m) => (await api('GET', `/marcas/${m.id}/registros?que=bocetos`)).bocetos.map((b) => b.de.id);
  assert.deepEqual([await de(ma), await de(mb)], [[na.id], [nb.id]]);
  // En un negocio de la marca A, «Usados antes» trae primero lo de A aunque sea lo más viejo.
  const nuevo = await deal('Remeras', ana, e);
  const antes = async () => api('GET', `/records/deal/${nuevo.id}/usados-antes`);
  assert.deepEqual((await antes()).primero, []);
  await api('POST', `/records/deal/${nuevo.id}/marcas`, { agregar: [ma.id] });
  const u = await antes();
  assert.deepEqual([u.primero, u.items[0].marcas, u.items.length], [[A], [A], 3]);
  // El logo sugerido es el de la marca puesta, aunque el nombre no la diga.
  const logo = async (m, c) => { const fd = new FormData(); fd.append('archivo', new File([`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0h${c}v10z"/></svg>`], `l${c}.svg`)); if (m) fd.append('marca_id', m.id); return api('POST', `/records/company/${e.id}/logos`, fd); };
  await logo(null, 1); const la = await logo(ma, 2); await logo(mb, 3);
  assert.equal((await api('GET', `/records/deal/${nuevo.id}/logos`)).sugerido_id, la.id);
  // Un logo elegido sugiere la marca del negocio.
  await api('PUT', `/records/deal/${ns.id}/logos/producto`, { producto: 'P1', logo_id: la.id });
  assert.deepEqual(sug(await ver('deal', ns, ana)), [[A, 'Por el logo elegido']]);
});

test('al combinar, las marcas no se pierden', async () => {
  const [a, b] = [await empresa('Queda', ana), await empresa('Se va', ana)];
  const [ma] = await marcas(a, 'Brumal'), mb = await marcas(b, 'BRUMAL', 'Ferrana');
  const [x, y, z] = [await deal('X', ana, a), await deal('Y', ana, b), await deal('Z', ana, b)];
  await api('POST', `/records/deal/${x.id}/marcas`, { agregar: [ma.id] });
  await api('POST', `/records/deal/${y.id}/marcas`, { agregar: mb.map((m) => m.id) });
  await api('POST', `/records/company/${a.id}/merge`, { other_id: b.id });
  const d = await ver('deal', y);
  assert.deepEqual([son(d), d.marcas[0].id, await campo('deal', y)], [['Brumal', 'Ferrana'], ma.id, 'Brumal, Ferrana']);
  await api('POST', `/records/deal/${z.id}/merge`, { other_id: y.id });
  assert.deepEqual([son(await ver('deal', z)), await campo('deal', z)], [['Brumal', 'Ferrana'], 'Brumal, Ferrana']);
  assert.equal(enLaBase(`SELECT COUNT(*) AS n FROM marca_registros WHERE record_id = ${y.id}`)[0]?.n ?? 0, 0);
});

test('desde Claude, con los mismos permisos', async () => {
  const e = await empresa('Conector', ana), [m] = await marcas(e, 'Brumal'), neg = await deal('Gorras Brumal', ana, e), otro = await deal('Tazas Brumal', ana, e);
  const claude = async (u) => {
    const { token } = await api('POST', '/tokens', { name: `Claude ${RUN}`, source: 'mcp', user_id: u.id });
    const rpc = async (method, params) => (await (await fetch(`${CRM}/mcp/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
    return async (name, args) => { const r = await rpc('tools/call', { name, arguments: args }); return r.isError ? { error: r.content[0].text } : JSON.parse(r.content[0].text); };
  };
  const [ca, cb] = [await claude(ana), await claude(bea)];
  assert.deepEqual(sug(await ca('marca_de_registro', { type: 'deal', id: neg.id })), [['Brumal', 'Por el nombre']]);
  assert.deepEqual(son(await ca('marca_de_registro', { type: 'deal', id: neg.id, agregar: ['Brumal'] })), ['Brumal']);
  assert.ok((await cb('marca_de_registro', { type: 'deal', id: neg.id, quitar: ['Brumal'] })).error);
  assert.deepEqual((await ca('marcas_ordenar', { empresa_id: e.id })).registros.map((r) => r.id), [otro.id]);
  assert.equal((await ca('marcas_ordenar', { empresa_id: e.id, asignar: [{ id: otro.id, marcas: [m.id] }] })).asignados, 1);
  assert.ok((await cb('marcas_ordenar', { empresa_id: e.id })).error);
  assert.equal((await ca('marcas_ver', { marca_id: m.id, que: 'negocios' })).negocios.length, 2);
});
