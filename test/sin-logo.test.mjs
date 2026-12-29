// «Va sin logo» (Ro, 28/12/2026; sinLogo.ts): el producto que se le entrega liso al cliente. Controla quién lo marca y desde dónde
// (pedido, Producción, conector), que valga para todos los talles y para las piezas de un kit, que no se mezclen dos productos con
// el mismo código, que cargar un logo o un boceto le saque la marca, que cuente el impresor «SIN LOGO» de antes, que lo digan el
// Depósito y los mails, y que con el anticipo el pedido entero sin logo pase derecho a «Listo para producción». Datos inventados.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase } from './enLaBase.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const CONFIRMADO = '4b27b500-f031-4927-9811-68a0b525cbae', ANTICIPO = '937ea84d-0a4f-4dcf-9028-3f9c2aafbf03';
const BOCETO = 'aa99e8d0-c1d5-4071-b915-d240bbb1aed9', LISTO = '3725360f-519b-4b18-a593-494d60a29c9f';
let n = 1910000 + Math.floor(Math.random() * 3000) * 3;   // rango propio de esta prueba
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const filas = (command) => JSON.parse(enLaBase(command)).at(-1).results;
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `T ${u.name}`, source: 'api', user_id: u.id })).data.token;
const N = (x) => `${x} ${RUN}`;

let antes = null;
after(async () => {
  if (antes) await call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades });
  enLaBase(`DELETE FROM produccion_opciones WHERE option_id = 'imp-liso-${RUN}'`);
});

// Un pedido con sus renglones de Finnegans: [código, nombre] o [código, nombre, grupo de talles].
async function pedido(productos, extra = {}, associations = []) {
  const npdv = String(++n);
  const ped = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${npdv} · Liso ${RUN}`, pdv_finnegans: npdv, unidad_de_negocio: 'CORPORATE', cliente_clickup: N('Cliente'),
    hs_pipeline_stage: CONFIRMADO, fecha_de_entrega: '2027-01-15', ...extra }, associations })).data;
  enLaBase(`DELETE FROM settings WHERE key = 'clickup_estados';
    UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTAFP - ${npdv}') WHERE id = ${ped.id};
    INSERT INTO line_items (record_id, position, code, name, quantity, grupo_talle) VALUES ${productos.map(([c, nom, g], i) => `(${ped.id}, ${i}, '${c}${RUN}', '${N(nom)}', 10, ${g ? `'${g}${RUN}'` : 'NULL'})`).join(', ')};
    INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${ped.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999)`);
  return { id: ped.id, npdv };
}
const marcar = (p, codigo, nombre, sin_logo, h) => call('PUT', `/records/order/${p.id}/sin-logo`, { producto: `${codigo}${RUN}`, producto_nombre: N(nombre), sin_logo }, h);
const lisos = async (p, h) => (await call('GET', `/records/order/${p.id}/products`, undefined, h)).data.items.filter((i) => i.sin_logo).map((i) => i.name.replace(` ${RUN}`, '')).sort();

test('en el pedido: talles, mismo código, permisos y deshacer', async () => {
  const p = await pedido([['GOR', 'Gorra'], ['REMS', 'Remera S', 'rem'], ['REMM', 'Remera M', 'rem'], ['VAR', 'Mate'], ['VAR', 'Termo']]);
  assert.deepEqual(await lisos(p), [], 'que falte el logo no quiere decir que vaya sin logo');
  let r = await marcar(p, 'REMS', 'Remera S', true);
  assert.deepEqual([r.status, r.data?.sin_logo, r.data?.todo_sin_logo], [200, true, false], JSON.stringify(r.data));
  assert.deepEqual(await lisos(p), ['Remera M', 'Remera S'], 'una prenda es un solo producto');
  assert.equal((await marcar(p, 'VAR', 'Termo', true)).status, 200);
  assert.deepEqual(await lisos(p), ['Remera M', 'Remera S', 'Termo'], 'el que comparte el código no se marca');
  assert.equal((await marcar(p, 'REMM', 'Remera M', false)).status, 200, 'se saca desde cualquier talle');
  assert.deepEqual(await lisos(p), ['Termo']);
  await marcar(p, 'GOR', 'Gorra', true); await marcar(p, 'REMM', 'Remera M', true);
  assert.equal((await marcar(p, 'VAR', 'Mate', true)).data.todo_sin_logo, true);
  assert.equal((await marcar(p, 'NOESTA', 'Nada', true)).status, 404);
  assert.equal((await call('PUT', `/records/order/${p.id}/sin-logo`, { producto: `GOR${RUN}` })).status, 400);
  // Quien solo mira lo ve y no lo cambia.
  const mira = await usuario('mira-liso', { profile: 'comercial', role: 'viewer' }), M = { authorization: `Bearer ${await tokenDe(mira)}` };
  assert.ok([403, 404].includes((await marcar(p, 'GOR', 'Gorra', false, M)).status));
  assert.equal((await lisos(p)).length, 5);
});

test('un boceto cargado manda, y cargarlo o elegir un logo saca la marca', async () => {
  const emp = (await call('POST', '/records/company', { props: { name: N('Empresa') } })).data;
  const p = await pedido([['GOR', 'Gorra'], ['TAZ', 'Taza']], {}, [emp.id]);
  enLaBase(`INSERT INTO bocetos (record_id, producto, producto_nombre, tipo, estado, version, nombre, mime, size, drive_id) VALUES (${p.id}, 'GOR${RUN}', '${N('Gorra')}', 'tecnico', 'aprobado', 1, 'gorra.pdf', 'application/pdf', 10, 'liso-${RUN}')`);
  assert.equal((await marcar(p, 'GOR', 'Gorra', true)).status, 409);
  assert.equal((await marcar(p, 'TAZ', 'Taza', true)).status, 200);
  // El boceto de la gorra pasa a ser el de la taza: la taza ya no va lisa.
  const b = filas(`SELECT id FROM bocetos WHERE drive_id = 'liso-${RUN}'`)[0].id;
  assert.equal((await call('PATCH', `/bocetos/${b}`, { producto: `TAZ${RUN}`, producto_nombre: N('Taza') })).status, 200);
  assert.deepEqual(await lisos(p), []);
  assert.equal((await marcar(p, 'GOR', 'Gorra', true)).status, 200, 'la gorra quedó sin boceto');
  const logo = filas(`INSERT INTO logos (company_id, nombre, formato, size, curvas, principal, drive_id) VALUES (${emp.id}, 'logo.svg', 'svg', 10, 'ok', 1, 'logo-${RUN}') RETURNING id`)[0].id;
  const r = await call('PUT', `/records/order/${p.id}/logos/producto`, { producto: `GOR${RUN}`, producto_nombre: N('Gorra'), logo_id: logo });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(await lisos(p), []);
});

test('en Producción: no le falta boceto; kits, impresor «SIN LOGO», conector y Depósito', async () => {
  antes = (await call('GET', '/produccion/config')).data;
  assert.equal((await call('PUT', '/produccion/config', { replica_clickup: false })).status, 200);
  const vera = await usuario('vera-liso', { profile: 'comercial' }), ceci = await usuario('ceci-liso', { profile: 'produccion' });
  const tv = await tokenDe(vera), tc = await tokenDe(ceci), V = { authorization: `Bearer ${tv}` }, C = { authorization: `Bearer ${tc}` };
  const p = await pedido([['GOR', 'Gorra'], ['TAZ', 'Taza'], ['KIT', 'Kit'], ['BOT', 'Botella']], { owner_id: vera.id });
  enLaBase(`INSERT INTO produccion_opciones (campo, option_id, nombre, orden) VALUES ('impresor', 'imp-liso-${RUN}', 'SIN LOGO', 99)`);
  await call('POST', '/integrations/clickup/sync', {});
  const pdv = async () => (await call('GET', '/produccion?unidades=CORPORATE')).data.pdvs.find((x) => x.record_id === p.id);
  const art = async (nom) => (await pdv()).articulos.find((a) => a.nombre === N(nom));
  const id = Object.fromEntries((await pdv()).articulos.map((a) => [a.nombre.replace(` ${RUN}`, ''), a.task_id]));
  const enProd = (ns, boceto, h = C) => call('POST', '/produccion/boceto', { tareas: ns.map((x) => id[x]), boceto }, h);

  // En «boceto pendiente» le falta; sin logo, ya no.
  assert.equal((await call('PATCH', `/produccion/${id.Gorra}`, { campo: 'estado', valor: 'boceto pendiente' }, C)).status, 200);
  assert.deepEqual([(await art('Gorra')).boceto, !!(await art('Gorra')).sin_logo], ['falta', false]);
  assert.equal((await marcar(p, 'GOR', 'Gorra', true, V)).status, 200, 'la comercial, en su pedido');
  assert.deepEqual([(await art('Gorra')).boceto, (await art('Gorra')).sin_logo], ['no_lleva', true]);
  assert.equal((await enProd(['Gorra'], 'falta')).status, 409, 'no se contradice');
  // Producción lo marca en lote y lo saca; la comercial no toca esa pantalla.
  assert.equal((await enProd(['Taza', 'Kit'], 'sin_logo', V)).status, 403);
  assert.equal((await enProd(['Taza', 'Kit'], 'sin_logo')).data.cambiados, 2);
  assert.deepEqual(await lisos(p, V), ['Gorra', 'Kit', 'Taza']);
  assert.equal((await enProd(['Taza'], null)).status, 200);
  assert.deepEqual(await lisos(p, V), ['Gorra', 'Kit']);
  // La pieza de un kit que va liso, también.
  assert.equal((await call('POST', `/produccion/${id.Kit}/piezas`, { nombres: [N('Pieza'), N('Caja')] }, C)).status, 200);
  assert.equal((await art('Pieza')).sin_logo, true);
  // El impresor «SIN LOGO» que ya se usaba dice lo mismo, y se saca cambiando ese impresor.
  assert.equal((await call('PATCH', `/produccion/${id.Botella}`, { campo: 'impresor', valor: `imp-liso-${RUN}` }, C)).status, 200);
  assert.equal((await art('Botella')).sin_logo, true);
  assert.equal((await marcar(p, 'BOT', 'Botella', false, V)).status, 409);

  // El conector, con los mismos permisos.
  const mcp = async (tok, name, args) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
  const logos = async () => JSON.parse((await mcp(tv, 'productos_logo_boceto', { type: 'order', id: p.id })).content[0].text);
  let r = await mcp(tv, 'logo_cambiar', { type: 'order', id: p.id, producto: `TAZ${RUN}`, sin_logo: true });
  assert.ok(!r.isError, JSON.stringify(r));
  assert.match(JSON.stringify(await logos()), /va_sin_logo/);
  r = await mcp(tv, 'logo_cambiar', { type: 'order', id: p.id, producto: `TAZ${RUN}`, sin_logo: false });
  assert.ok(!r.isError); assert.deepEqual(await lisos(p), ['Botella', 'Gorra', 'Kit']);
  assert.ok(!(await mcp(tc, 'produccion_boceto', { tareas: [id.Taza], boceto: 'sin_logo' })).isError);
  assert.equal((await art('Taza')).sin_logo, true);

  // La mesa de Depósito lo ve en lo que sale ese día, y solo en ese producto.
  assert.equal((await enProd(['Taza'], null)).status, 200);
  enLaBase(`UPDATE produccion SET estado = 'listo para entregar', entrega_real = '2027-01-15' WHERE task_id IN ('${id.Gorra}', '${id.Taza}')`);
  const sale = (await call('GET', '/deposito/dia?fecha=2027-01-15')).data.tarjetas.find((x) => x.pdv === p.npdv);
  assert.ok(sale, 'el pedido sale ese día');
  assert.deepEqual(sale.productos.map((x) => [x.nombre, !!x.sin_logo]).sort(), [[N('Gorra'), true], [N('Taza'), false]]);
});

test('con el anticipo: todo sin logo pasa a «Listo para producción»; si algo lleva logo, a «Pendiente Boceto Digital»', async () => {
  const H = { authorization: `Bearer ${(await call('POST', '/tokens', { name: `Liso ${RUN}`, source: 'api' })).data.token}` };
  const hook = (path, body) => fetch(`${CRM}/hooks${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...H }, body: JSON.stringify(body) }).then((r) => r.json());
  const etapaTras = async (marcados) => {
    const num = ++n, clave = `PEDVTASTP - ${num}`;
    await hook('/pedidos/totales', { totales: { [clave]: 1000 }, pedidos: { [clave]: { cliente: N('Prueba'), cuit: '30711111119', fecha: '2026-12-01' } } });
    const id = (await call('GET', `/records/order?q=${encodeURIComponent(`PDV ${num}`)}`)).data.results[0].id;
    assert.equal((await call('PATCH', `/records/order/${id}`, { props: { hs_pipeline_stage: ANTICIPO } })).status, 200);
    enLaBase(`DELETE FROM line_items WHERE record_id = ${id};
      INSERT INTO line_items (record_id, position, code, name, quantity) VALUES (${id}, 0, 'GOR${RUN}', '${N('Gorra')}', 10), (${id}, 1, 'TAZ${RUN}', '${N('Taza')}', 5)`);
    for (const [c, nom] of marcados) assert.equal((await marcar({ id }, c, nom, true)).status, 200);
    await hook('/pedidos/saldos', { filas: [], cobrado: { [clave]: 500 }, porFacturar: { [clave]: 500 } });
    return { id, etapa: (await call('GET', `/records/order/${id}`)).data.record.props.hs_pipeline_stage };
  };
  const todo = await etapaTras([['GOR', 'Gorra'], ['TAZ', 'Taza']]);
  assert.equal(todo.etapa, LISTO);
  assert.equal(filas(`SELECT COUNT(*) AS n FROM clickup_salida WHERE record_id = ${todo.id} AND action = 'pasar_a_pdv'`)[0].n, 1, 'entra a Producción como cuando lo pasa la comercial');
  assert.equal((await etapaTras([['GOR', 'Gorra']])).etapa, BOCETO);
  assert.equal((await etapaTras([])).etapa, BOCETO);
});
