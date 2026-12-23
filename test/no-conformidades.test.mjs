// No conformidades (src/worker/noConformidades.ts, docs/NO-CONFORMIDADES.md): carga desde un pedido con los artículos de
// Producción, quién ve qué (la ejecutiva, otra vendedora, Back office, Producción, Logística, Marketing), quién cambia el
// tratamiento, el aviso de cambio cruzado, los adjuntos en R2, borrar y el conector.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  let data;
  try { data = t ? JSON.parse(t) : null; } catch { data = t; }
  return { status: res.status, data };
}
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' });
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const como = (u) => ({ 'x-dev-user': u.email });
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const mcpDe = (tok) => async (method, params) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
const herramienta = (mcp) => (name, args = {}) => mcp('tools/call', { name, arguments: args });
const json = (r) => JSON.parse(r.content[0].text);

const st = {};
before(async () => {
  st.ana = await usuario('ana-nc', { profile: 'comercial' });
  st.bea = await usuario('bea-nc', { profile: 'comercial' });
  st.bo = await usuario('bo-nc', { perfiles: ['backoffice'] });
  st.pia = await usuario('pia-nc', { profile: 'produccion' });
  st.lu = await usuario('lu-nc', { profile: 'logistica' });
  st.ma = await usuario('ma-nc', { perfiles: ['marketing'] });
  st.vic = await usuario('vic-nc', { profile: 'comercial', role: 'viewer' });
  const npdv = String(80000 + Math.floor(Math.random() * 9999));
  st.npdv = npdv;
  st.emp = (await call('POST', '/records/company', { props: { name: `Cliente NC ${RUN}`, owner_id: st.ana.id } })).data;
  st.pedido = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${npdv} · Gorras ${RUN}`, pdv_finnegans: npdv, owner_id: st.ana.id, unidad_de_negocio: 'CORPORATE' },
    associations: [st.emp.id] })).data;
  assert.ok(st.pedido?.id, JSON.stringify(st.pedido));
  // Otro pedido, sin Producción: los renglones de Finnegans.
  st.otro = (await call('POST', '/records/order', { props: { hs_order_name: `Pedido sin PDV ${RUN}`, owner_id: st.ana.id } })).data;
  sql(`INSERT INTO line_items (record_id, position, code, name, quantity) VALUES (${st.otro.id}, 0, 'TAZ${RUN}', 'Taza ${RUN}', 50)`);
  // El PDV en Producción con dos artículos; uno con proveedor e impresor.
  const p = `nc-pdv-${RUN}`;
  st.art1 = `nc-a1-${RUN}`; st.art2 = `nc-a2-${RUN}`;
  sql(`INSERT INTO produccion_opciones (campo, option_id, nombre) VALUES ('proveedor', 'prov-${RUN}', 'Proveedor NC ${RUN}'), ('impresor', 'imp-${RUN}', 'Impresor NC ${RUN}')`);
  sql(`INSERT INTO produccion (task_id, pdv_task, es_pdv, record_id, nombre, npdv, estado, unidad, cliente) VALUES ('${p}', '${p}', 1, ${st.pedido.id}, 'PDV ${npdv}', '${npdv}', 'pdv', 'CORPORATE', 'Cliente NC ${RUN}'),
    ('${st.art1}', '${p}', 0, ${st.pedido.id}, 'Gorra ${RUN}', '${npdv}', 'en el impresor', 'CORPORATE', NULL),
    ('${st.art2}', '${p}', 0, ${st.pedido.id}, 'Lapicera ${RUN}', '${npdv}', 'pdv', 'CORPORATE', NULL)`);
  sql(`UPDATE produccion SET cantidad = 100, proveedor = 'prov-${RUN}', impresor = 'imp-${RUN}' WHERE task_id = '${st.art1}'`);
});

test('la ejecutiva carga una NC desde su pedido, con el artículo de Producción y su proveedor', async () => {
  const arts = await call('GET', `/no-conformidades/pedido/${st.pedido.id}/articulos`, undefined, como(st.ana));
  assert.equal(arts.status, 200, JSON.stringify(arts.data));
  assert.equal(arts.data.fuente, 'produccion');
  assert.deepEqual(arts.data.articulos.map((a) => a.task_id).sort(), [st.art1, st.art2].sort());
  // Sin descripción o sin destino, no.
  assert.equal((await call('POST', '/no-conformidades', { record_id: st.pedido.id, destino: 'Producción' }, como(st.ana))).status, 400);
  assert.equal((await call('POST', '/no-conformidades', { record_id: st.pedido.id, descripcion: 'x' }, como(st.ana))).status, 400);
  // El tratamiento no lo pone la vendedora.
  assert.equal((await call('POST', '/no-conformidades', { record_id: st.pedido.id, destino: 'Producción', descripcion: 'x', estado: 'Cerrada' }, como(st.ana))).status, 403);
  // Un artículo de otro pedido, no.
  assert.equal((await call('POST', '/no-conformidades', { record_id: st.otro.id, destino: 'Producción', descripcion: 'x', items: [{ task_id: st.art1 }] }, como(st.ana))).status, 400);

  const r = await call('POST', '/no-conformidades', { record_id: st.pedido.id, destino: 'Producción', descripcion: `Llegaron mal impresas ${RUN}`, causa: 'Mal impreso',
    severidad: 'Grave', items: [{ task_id: st.art1, afectada: 20 }] }, como(st.ana));
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const n = r.data;
  st.nc = n;
  assert.match(n.codigo, /^NC-\d{4,}$/);
  assert.equal(n.estado, 'Pendiente de aprobación');
  assert.equal(n.npdv, st.npdv);
  assert.equal(n.vendedor_id, st.ana.id);
  assert.equal(n.company_id, st.emp.id);
  assert.equal(n.unidad, 'CORPORATE');
  assert.equal(n.items.length, 1);
  assert.deepEqual([n.items[0].nombre, n.items[0].cantidad, n.items[0].afectada, n.items[0].proveedor, n.items[0].impresor], [`Gorra ${RUN}`, 100, 20, `Proveedor NC ${RUN}`, `Impresor NC ${RUN}`]);
  assert.ok(n.vence, 'Grave: plazo de 5 días');
  assert.deepEqual([n.puede.editar, n.puede.tratar, n.puede.borrar], [true, false, false]);
  // Desde un pedido sin Producción: los renglones del pedido.
  const o = await call('GET', `/no-conformidades/pedido/${st.otro.id}/articulos`, undefined, como(st.ana));
  assert.equal(o.data.fuente, 'pedido');
  const r2 = await call('POST', '/no-conformidades', { record_id: st.otro.id, destino: 'Administración', descripcion: `Facturaron de más ${RUN}`, items: [{ nombre: `Taza ${RUN}`, afectada: 5 }] }, como(st.ana));
  assert.equal(r2.status, 201, JSON.stringify(r2.data));
  assert.equal(r2.data.items[0].codigo, `TAZ${RUN}`);
  st.nc2 = r2.data;
});

test('quién ve qué: la ejecutiva, otra vendedora, Back office, Producción, Logística, Marketing', async () => {
  const lista = async (u) => (await call('GET', `/no-conformidades?q=${RUN}`, undefined, como(u)));
  const ids = async (u) => (await lista(u)).data.items.map((x) => x.id);
  assert.ok((await ids(st.ana)).includes(st.nc.id));
  assert.ok(!(await ids(st.bea)).includes(st.nc.id), 'otra vendedora no la ve');
  assert.equal((await call('GET', `/no-conformidades/${st.nc.id}`, undefined, como(st.bea))).status, 403);
  assert.equal((await call('POST', '/no-conformidades', { record_id: st.pedido.id, destino: 'Producción', descripcion: 'x' }, como(st.bea))).status, 403, 'ni carga en un pedido que no ve');
  assert.ok((await ids(st.bo)).includes(st.nc.id), 'Back office ve todas');
  assert.ok((await ids(st.pia)).includes(st.nc.id), 'Producción ve todas');
  assert.ok((await ids(st.lu)).includes(st.nc.id), 'Logística ve las que van a Producción');
  assert.ok(!(await ids(st.lu)).includes(st.nc2.id), 'pero no las que van a Administración');
  assert.equal((await lista(st.ma)).status, 403, 'Marketing no las tiene');
  // «Solo mira» ve según su perfil y no cambia nada.
  assert.equal((await call('POST', '/no-conformidades', { record_id: st.pedido.id, destino: 'Producción', descripcion: 'x' }, como(st.vic))).status, 403);
});

test('Logística mira las que lleva Producción, sin cambiarlas; de las demás, un «no tenés permiso» sin datos', async () => {
  const id = st.nc.id, lu = como(st.lu);
  const ver = () => call('GET', `/no-conformidades/${id}`, undefined, lu);
  const enLista = async () => (await call('GET', `/no-conformidades?q=${RUN}`, undefined, lu)).data.items.some((x) => x.id === id);
  const area = async (a) => assert.equal((await call('PATCH', `/no-conformidades/${id}`, { area: a }, como(st.pia))).status, 200);
  // Sin área, va a Producción: la ve y no puede nada más.
  let r = await ver();
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.puede, { editar: false, tratar: false, borrar: false, cliente: false, tomar: false });
  assert.equal((await call('PATCH', `/no-conformidades/${id}`, { descripcion: 'otra cosa' }, lu)).status, 403);
  assert.equal((await call('PATCH', `/no-conformidades/${id}`, { estado: 'En proceso' }, lu)).status, 403);
  assert.equal((await call('POST', `/no-conformidades/${id}/notas`, { texto: 'nota' }, lu)).status, 403);
  assert.equal((await call('POST', `/no-conformidades/${id}/tomar`, undefined, lu)).status, 403);
  assert.equal((await call('DELETE', `/no-conformidades/${id}`, undefined, lu)).status, 403);
  const fd = new FormData();
  fd.append('archivo', new Blob(['x'], { type: 'application/pdf' }), 'a.pdf');
  assert.equal((await fetch(`${CRM}/api/no-conformidades/${id}/adjuntos`, { method: 'POST', body: fd, headers: lu })).status, 403);
  // Los números y el conector cuentan lo mismo que la lista.
  const total = (await call('GET', '/no-conformidades?abiertas=1&limit=1', undefined, lu)).data.total;
  assert.equal((await call('GET', '/no-conformidades/numeros', undefined, lu)).data.abiertas, total);
  const deLu = herramienta(mcpDe(await tokenDe(st.lu)));
  assert.ok(json(await deLu('no_conformidades', { q: RUN })).items.some((x) => x.id === id));
  assert.equal(json(await deLu('no_conformidad', { id })).puede.editar, false);
  assert.equal((await deLu('no_conformidad_nota', { id, texto: 'nota' })).isError, true);
  // Con área manda el área: Producción sí, Ventas no.
  await area('Producción');
  assert.ok(await enLista());
  await area('Ventas');
  assert.ok(!(await enLista()));
  r = await ver();
  assert.equal(r.status, 403);
  assert.match(r.data.error, /No tenés permiso/);
  assert.ok(!JSON.stringify(r.data).includes(RUN), 'sin datos de la no conformidad');
  // La que va a Administración pero está en el área Producción, también.
  assert.equal((await call('PATCH', `/no-conformidades/${st.nc2.id}`, { area: 'Producción' }, como(st.pia))).status, 200);
  assert.equal((await call('GET', `/no-conformidades/${st.nc2.id}`, undefined, lu)).status, 200);
  assert.equal((await call('PATCH', `/no-conformidades/${st.nc2.id}`, { area: null }, como(st.pia))).status, 200);
  // De responsable, la completa y la trata; al sacársela, vuelve a solo mirar.
  await area(null);
  assert.equal((await call('PATCH', `/no-conformidades/${id}`, { responsable_id: st.lu.id }, como(st.pia))).status, 200);
  r = await ver();
  assert.deepEqual([r.data.puede.editar, r.data.puede.tratar], [true, true]);
  assert.equal((await call('POST', `/no-conformidades/${id}/notas`, { texto: `Lo retiramos mañana ${RUN}` }, lu)).status, 201);
  assert.equal((await call('PATCH', `/no-conformidades/${id}`, { responsable_id: null }, como(st.pia))).status, 200);
  assert.equal((await ver()).data.puede.editar, false);
  // Una que no existe sigue diciendo eso.
  assert.equal((await call('GET', '/no-conformidades/99999999', undefined, lu)).status, 404);
});

test('el tratamiento lo cambian Producción, el responsable y el área; el cambio cruzado avisa', async () => {
  const id = st.nc.id;
  // La vendedora cambia el reclamo, no el tratamiento.
  let r = await call('PATCH', `/no-conformidades/${id}`, { descripcion: `Llegaron mal impresas, 20 unidades ${RUN}` }, como(st.ana));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await call('PATCH', `/no-conformidades/${id}`, { estado: 'En proceso' }, como(st.ana))).status, 403);
  // Producción la toma, le pone área Logística y de responsable a Bea.
  const antes = r.data.updated_at;
  r = await call('PATCH', `/no-conformidades/${id}`, { estado: 'En proceso', area: 'Logística', responsable_id: st.bea.id, accion: 'Reimprimir', costo: '12.500,50' }, como(st.pia));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.costo, 12500.5);
  assert.ok(r.data.historial.some((h) => h.campo === 'estado' && h.de === 'Pendiente de aprobación' && h.a === 'En proceso'));
  // Con lo que tenía en pantalla antes del cambio de Producción: avisa en vez de pisar.
  assert.equal((await call('PATCH', `/no-conformidades/${id}`, { descripcion: 'otra', base: antes }, como(st.ana))).status, 409);
  // Bea, responsable: ahora la ve y la puede tratar. Logística la ve por el área.
  const deBea = await call('GET', `/no-conformidades/${id}`, undefined, como(st.bea));
  assert.equal(deBea.status, 200);
  assert.equal(deBea.data.puede.tratar, true);
  assert.equal((await call('GET', `/no-conformidades/${id}`, undefined, como(st.lu))).data.puede.tratar, true);
  r = await call('PATCH', `/no-conformidades/${id}`, { estado: 'Cerrada', verificacion: 'Eficaz', origen_falla: 'Producción', porques: ['Se usó otro archivo', 'No se comparó con el boceto', 'No hay control antes de imprimir'], no_detectado: 'No hay control de salida', correctiva_motivo: 'Prueba' }, como(st.bea));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.fecha_cierre, 'al cerrar, la fecha de cierre');
  assert.equal(r.data.vencida, false);
  // Valores fuera de lista, no.
  assert.equal((await call('PATCH', `/no-conformidades/${id}`, { severidad: 'Terrible' }, como(st.pia))).status, 400);
  // Filtro de abiertas.
  assert.ok(!(await call('GET', `/no-conformidades?abiertas=1&q=${RUN}`, undefined, como(st.pia))).data.items.some((x) => x.id === id));
});

test('adjuntos en R2: los ve quien ve la NC y los saca quien los subió', async () => {
  const id = st.nc.id;
  const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
  const fd = new FormData();
  fd.append('archivo', new Blob([png], { type: 'image/png' }), 'foto.png');
  let r = await fetch(`${CRM}/api/no-conformidades/${id}/adjuntos`, { method: 'POST', body: fd, headers: como(st.ana) });
  assert.equal(r.status, 201, await r.clone().text());
  const adj = (await r.json()).adjuntos[0];
  const malo = new FormData();
  malo.append('archivo', new Blob(['MZ'], { type: 'application/x-msdownload' }), 'virus.exe');
  assert.equal((await fetch(`${CRM}/api/no-conformidades/${id}/adjuntos`, { method: 'POST', body: malo, headers: como(st.ana) })).status, 415);
  r = await fetch(`${CRM}/api/no-conformidades/adjuntos/${adj.id}`, { headers: como(st.pia) });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/png');
  assert.equal((await r.arrayBuffer()).byteLength, png.length);
  // Bea, responsable de esta, la ve; los de la otra NC de Ana (Bea no es responsable), no.
  assert.equal((await fetch(`${CRM}/api/no-conformidades/adjuntos/${adj.id}`, { headers: como(st.bea) })).status, 200);
  const fd2 = new FormData();
  fd2.append('archivo', new Blob([png], { type: 'image/png' }), 'otra.png');
  const a2 = (await (await fetch(`${CRM}/api/no-conformidades/${st.nc2.id}/adjuntos`, { method: 'POST', body: fd2, headers: como(st.ana) })).json()).adjuntos[0];
  assert.equal((await fetch(`${CRM}/api/no-conformidades/adjuntos/${a2.id}`, { headers: como(st.bea) })).status, 403);
  assert.equal((await call('DELETE', `/no-conformidades/adjuntos/${adj.id}`, undefined, como(st.bea))).status, 403, 'no lo subió ella');
  assert.equal((await call('DELETE', `/no-conformidades/adjuntos/${adj.id}`, undefined, como(st.ana))).status, 200);
  assert.equal((await call('GET', `/no-conformidades/${id}`, undefined, como(st.ana))).data.adjuntos.length, 0);
});

test('conector: mismas reglas que la pantalla', async () => {
  const lista = await mcpDe(await tokenDe(st.ana))('tools/list', {});
  for (const t of ['no_conformidades', 'no_conformidad', 'no_conformidad_articulos', 'no_conformidad_cargar', 'no_conformidad_editar']) assert.ok(lista.tools.some((x) => x.name === t), t);
  assert.ok(!(await mcpDe(await tokenDe(st.ma))('tools/list', {})).tools.some((x) => x.name === 'no_conformidades'), 'Marketing no las tiene');
  const deAna = herramienta(mcpDe(await tokenDe(st.ana)));
  const deBea = herramienta(mcpDe(await tokenDe(st.bea)));
  const r = await deAna('no_conformidad_cargar', { record_id: st.pedido.id, destino: 'Producción', descripcion: `Desde Claude ${RUN}`, causa: 'Faltaron unidades', items: [{ task_id: st.art2, afectada: 3 }] });
  assert.ok(!r.isError, r.content[0].text);
  const n = json(r);
  assert.equal(n.origen, 'mcp');
  assert.equal(n.items[0].task_id, st.art2);
  const e = await deAna('no_conformidad_editar', { id: n.id, estado: 'Cerrada' });
  assert.equal(e.isError, true, 'el tratamiento no es de la vendedora');
  assert.equal(e.content[0].text, `Error: ${(await call('PATCH', `/no-conformidades/${n.id}`, { estado: 'Cerrada' }, como(st.ana))).data.error}`, 'el mismo «no» que en la pantalla');
  assert.equal((await deBea('no_conformidad', { id: n.id })).isError, true, 'Bea no la ve');
  assert.ok(json(await deAna('no_conformidades', { q: `Desde Claude ${RUN}` })).items.some((x) => x.id === n.id));
  st.nc3 = n;
});

test('borrar: solo quien gestiona', async () => {
  assert.equal((await call('DELETE', `/no-conformidades/${st.nc3.id}`, undefined, como(st.ana))).status, 403);
  assert.equal((await call('DELETE', `/no-conformidades/${st.nc3.id}`, undefined, como(st.pia))).status, 200);
  assert.equal((await call('GET', `/no-conformidades/${st.nc3.id}`)).status, 404);
  // Las del pedido, para su ficha.
  const delPedido = (await call('GET', `/no-conformidades?record_id=${st.pedido.id}`, undefined, como(st.ana))).data.items.map((x) => x.id);
  assert.deepEqual(delPedido, [st.nc.id]);
});
