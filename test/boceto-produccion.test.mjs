// El boceto de cada producto en Producción, aparte del estado (bocetoRegla.ts, bocetoProduccion.ts; Producción 23/12/2026): el
// producto avanza sin boceto y no se pierde de vista que falta. Controla la regla, lo que sale de los archivos y de lo que marca
// Producción, la pregunta al aprobar la impresión (de a uno, con talles y en lote), los kits, los permisos, el aviso a la
// comercial (una vez, y nada por lo viejo) y el conector. Datos inventados; no sale ningún mail.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { bocetoDe, preguntaBoceto } from '../src/worker/bocetoRegla.ts';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const BASE = 500000 + Math.floor(Math.random() * 90000);   // rango propio de esta prueba
const CONFIRMADO = '4b27b500-f031-4927-9811-68a0b525cbae';
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--json', '--command', command], { stdio: 'pipe' }).toString();
const filas = (command) => JSON.parse(sql(command))[0].results;
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const tokenDe = async (u, source = 'api') => (await call('POST', '/tokens', { name: `T ${u.name}`, source, user_id: u.id })).data.token;

let antes = null;
after(async () => {
  if (antes) await call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades });
  sql(`UPDATE avisos SET sent_at = '2026-01-01T00:00:00Z', error = 'prueba' WHERE sent_at IS NULL AND kind IN ('pdv_sin_boceto', 'pdv_boceto_mal'); DELETE FROM produccion_opciones WHERE option_id = 'imp-sl-${RUN}'`);
});

test('la regla: el archivo manda, después lo último que se marcó', () => {
  const b = (x) => bocetoDe({ estado: 'pedido al proveedor', archivo: null, marca: null, sinLogo: false, ...x });
  const A = (ok, nuevo = '2026-12-02') => ({ estado: ok ? 'aprobado' : 'para_aprobar', nuevo }), M = (marca, at = '2026-12-01') => ({ marca, at });
  assert.equal(b({}), null, 'sin nada cargado ni marcado no se afirma nada');
  assert.equal(b({ estado: 'boceto pendiente' }), 'falta');
  assert.equal(b({ estado: 'en el impresor' }), 'sin_dato', 'lo viejo que ya está en el impresor se pregunta');
  assert.equal(b({ estado: 'en el impresor', sinLogo: true }), 'no_lleva');
  assert.equal(b({ archivo: A(true), marca: M('falta', '2026-12-09') }), 'aprobado');
  assert.equal(b({ archivo: A(false), marca: M('falta', '2026-12-09') }), 'para_aprobar', 'con uno cargado ya no «falta»');
  assert.equal(b({ archivo: A(false), marca: M('aprobado', '2026-12-09') }), 'para_aprobar', 'si el cargado está mal, un «aprobado» marcado antes no lo tapa');
  assert.equal(b({ archivo: A(false), marca: M('no_lleva', '2026-12-09') }), 'no_lleva');
  assert.equal(b({ archivo: { estado: 'esperando_cliente', nuevo: '2026-12-02' }, marca: M('aprobado', '2026-12-09') }), 'esperando_cliente', 'se le mandó al cliente y no contestó');
  assert.equal(preguntaBoceto('en el impresor', 'impresión aprobada', 'falta'), 'imprimir');
  assert.equal(preguntaBoceto('en el impresor', 'impresión aprobada', 'esperando_cliente'), 'imprimir');
  assert.equal(preguntaBoceto('en el impresor', 'impresión aprobada', 'aprobado'), null);
  for (const e of ['pedido confirmado', 'pendiente de anticipo', 'pendiente boceto digital', 'pendiente de boceto u oc', 'listo para producción', 'ingreso de pedido', 'pdv']) assert.equal(preguntaBoceto(e, 'impresión aprobada', null), 'imprimir', `sin arrancar: ${e}`);
  assert.equal(preguntaBoceto('impresión aprobada', 'articulo con logo', 'falta'), null, 'ya se confirmó');
  assert.equal(preguntaBoceto('boceto pendiente', 'en el impresor', 'falta'), 'avanza');
  assert.equal(preguntaBoceto('boceto pendiente', 'ingreso de pedido', 'falta'), null);
  assert.equal(preguntaBoceto('boceto pendiente', 'anulado', 'falta'), null);
});

test('avanzar sin boceto, marcarlo, aprobar la impresión y avisar', async () => {
  antes = (await call('GET', '/produccion/config')).data;
  assert.equal((await call('PUT', '/produccion/config', { replica_clickup: false })).status, 200);
  const vera = await usuario('vera-boc', { profile: 'comercial' });
  const ceci = await usuario('ceci-boc', { profile: 'produccion' });
  const V = { authorization: `Bearer ${await tokenDe(vera)}` }, C = { authorization: `Bearer ${await tokenDe(ceci)}` };
  const npdv = String(BASE);
  const ped = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${npdv} · Bocetos ${RUN}`, pdv_finnegans: npdv, unidad_de_negocio: 'CORPORATE', cliente_clickup: `Cliente ${RUN}`,
    hs_pipeline_stage: CONFIRMADO, fecha_de_entrega: '2027-01-15', owner_id: vera.id } })).data;
  const N = (x) => `${x} ${RUN}`;
  const prods = [['GOR', 'Gorra'], ['TAZ', 'Taza'], ['BOT', 'Botella'], ['LIB', 'Libreta'], ['KIT', 'Kit'], ['R-S', 'Remera Talle S'], ['R-M', 'Remera Talle M']];
  // Otra prueba puede dejar guardada la lista de estados de su ClickUp simulado, sin «boceto pendiente».
  sql(`DELETE FROM settings WHERE key = 'clickup_estados';
    UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTAFP - ${npdv}') WHERE id = ${ped.id};
    INSERT INTO line_items (record_id, position, code, name, quantity) VALUES ${prods.map(([k, n], i) => `(${ped.id}, ${i}, '${k}${RUN}', '${N(n)}', 10)`).join(', ')};
    INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${ped.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999);
    INSERT INTO produccion_opciones (campo, option_id, nombre, orden) VALUES ('impresor', 'imp-sl-${RUN}', 'SIN LOGO', 99)`);
  await call('POST', '/integrations/clickup/sync', {});
  const pdv = async () => (await call('GET', '/produccion?unidades=CORPORATE')).data.pdvs.find((x) => x.record_id === ped.id);
  const art = async (n) => (await pdv()).articulos.find((a) => a.nombre === N(n));
  const id = Object.fromEntries((await pdv()).articulos.map((a) => [a.nombre.replace(` ${RUN}`, ''), a.task_id]));
  const pasar = (n, valor, extra = {}, h = C) => call('PATCH', `/produccion/${id[n]}`, { campo: 'estado', valor, ...extra }, h);
  const marcar = (ns, boceto, h = C) => call('POST', '/produccion/boceto', { tareas: ns.map((n) => id[n]), boceto }, h);
  // Los talles de la remera, como un producto (talles.ts los agrupa solo si reconoce la prenda; acá se fija a mano).
  sql(`UPDATE produccion SET grupo_talle = 'rem-${RUN}', talle = CASE WHEN nombre LIKE '%Talle S%' THEN 'S' ELSE 'M' END WHERE task_id IN ('${id['Remera Talle S']}', '${id['Remera Talle M']}')`);

  // 1. Sale de «boceto pendiente» sin decir nada: queda que falta y acompaña al producto. El PDV sigue por su estado.
  assert.equal((await pasar('Gorra', 'boceto pendiente')).status, 200);
  assert.equal((await art('Gorra')).boceto, 'falta');
  assert.equal((await pasar('Gorra', 'en el impresor')).status, 200, 'avanza aunque falte');
  let g = await art('Gorra');
  assert.deepEqual([g.estado, g.boceto, g.boceto_por?.quien], ['en el impresor', 'falta', ceci.name]);

  // 2. Aprobar la impresión sin boceto: pide decirlo y no cambia nada; confirmado, pasa y sigue a la vista que falta.
  const no = await pasar('Gorra', 'impresión aprobada');
  assert.equal(no.status, 409); assert.equal(no.data.falta_boceto, true, JSON.stringify(no.data));
  assert.equal((await art('Gorra')).estado, 'en el impresor');
  assert.equal((await pasar('Gorra', 'impresión aprobada', { boceto: 'cualquiera' })).status, 400);
  assert.equal((await pasar('Gorra', 'impresión aprobada', { boceto: 'falta' })).status, 200);
  g = await art('Gorra');
  assert.deepEqual([g.estado, g.boceto], ['impresión aprobada', 'falta']);

  // 3. Lo que ya estaba en el impresor sin ningún dato: se pregunta, no se afirma ni se avisa. Con «SIN LOGO», no lleva.
  sql(`UPDATE produccion SET estado = 'en el impresor' WHERE task_id IN ('${id.Taza}', '${id.Botella}')`);
  assert.equal((await art('Taza')).boceto, 'sin_dato');
  assert.equal((await call('PATCH', `/produccion/${id.Botella}`, { campo: 'impresor', valor: `imp-sl-${RUN}` }, C)).status, 200);
  assert.equal((await art('Botella')).boceto, 'no_lleva');
  assert.equal((await pasar('Botella', 'impresión aprobada')).status, 200, 'lo que no lleva pasa sin preguntar');

  // 4. El archivo cargado: para aprobar gana a «falta»; marcarlo aprobado aprueba ese archivo; después no se puede decir que falta.
  sql(`INSERT INTO bocetos (record_id, producto, producto_nombre, tipo, estado, version, nombre, mime, size, drive_id) VALUES (${ped.id}, 'TAZ${RUN}', '${N('Taza')}', 'referencia', 'para_aprobar', 1, 'taza.pdf', 'application/pdf', 10, 'dr-${RUN}')`);
  assert.equal((await art('Taza')).boceto, 'para_aprobar');
  assert.equal((await art('Libreta')).boceto, null, 'el boceto de un producto no se le pone a otro');
  assert.equal((await marcar(['Taza'], 'falta')).status, 409);
  assert.equal((await marcar(['Taza'], 'aprobado')).status, 200);
  assert.equal((await art('Taza')).boceto, 'aprobado');
  assert.equal(filas(`SELECT estado, aprobado_por FROM bocetos WHERE drive_id = 'dr-${RUN}'`)[0].estado, 'aprobado');
  assert.equal((await marcar(['Taza'], 'no_lleva')).status, 409);
  // Producción ve que está mal: para aprobar, aunque esté marcado aprobado. El corregido (así entra todo lo que se carga) lo resuelve;
  // y si el último está mal, no lo tapa uno anterior aprobado.
  assert.equal((await marcar(['Taza'], 'para_aprobar')).status, 200);
  assert.equal((await art('Taza')).boceto, 'para_aprobar');
  assert.equal((await pasar('Taza', 'impresión aprobada')).status, 409);
  // La comercial se entera de que hay que corregirlo; si se vuelve a aprobar antes de que salga el mail, el aviso se saca.
  const mal = () => filas(`SELECT user_id, by_user, detalle, sent_at FROM avisos WHERE kind = 'pdv_boceto_mal' AND record_id = ${ped.id}`);
  const m1 = mal();
  assert.deepEqual(m1.map((x) => [x.user_id, x.by_user]), [[vera.id, ceci.id]]);
  assert.match(m1[0].detalle, new RegExp(`PDV ${npdv}.*mal el boceto de ${N('Taza')}`));
  assert.equal((await call('PATCH', `/bocetos/${filas(`SELECT id FROM bocetos WHERE drive_id = 'dr-${RUN}'`)[0].id}`, { estado: 'aprobado' }, C)).status, 200);
  assert.deepEqual(mal(), []);
  // Que lo cambie la propia comercial no le avisa a nadie.
  assert.equal((await call('PATCH', `/bocetos/${filas(`SELECT id FROM bocetos WHERE drive_id = 'dr-${RUN}'`)[0].id}`, { estado: 'para_aprobar' }, V)).status, 200);
  assert.deepEqual(mal(), []);
  sql(`INSERT INTO bocetos (record_id, producto, producto_nombre, tipo, estado, version, nombre, mime, size, drive_id) VALUES (${ped.id}, 'TAZ${RUN}', '${N('Taza')}', 'referencia', 'aprobado', 2, 'taza2.pdf', 'application/pdf', 10, 'dr2-${RUN}')`);
  assert.deepEqual([(await art('Taza')).boceto, (await art('Taza')).boceto_archivo], ['aprobado', true]);
  assert.equal((await marcar(['Taza'], 'aprobado')).status, 200);
  sql(`UPDATE bocetos SET estado = 'aprobado' WHERE drive_id = 'dr-${RUN}'`);
  assert.equal((await marcar(['Taza'], 'para_aprobar')).status, 200);
  assert.deepEqual(filas(`SELECT estado FROM bocetos WHERE drive_id IN ('dr-${RUN}', 'dr2-${RUN}') ORDER BY id`).map((x) => x.estado), ['aprobado', 'para_aprobar']);
  assert.equal((await art('Taza')).boceto, 'para_aprobar');
  assert.equal((await marcar(['Libreta'], 'para_aprobar')).status, 409, 'sin ninguno cargado no hay qué corregir');
  assert.equal((await marcar(['Taza'], 'aprobado')).status, 200);
  assert.equal((await pasar('Taza', 'impresión aprobada')).status, 200);

  // 5. Los talles van juntos: se marca uno y vale para todos; el cambio de estado del producto entero contesta una vez.
  assert.equal((await marcar(['Remera Talle S'], 'falta')).data.cambiados, 2);
  const rem = [id['Remera Talle S'], id['Remera Talle M']];
  const grupo = (valor, boceto) => call('PATCH', '/produccion/grupo', { tareas: rem, campo: 'estado', valor, boceto }, C);
  assert.equal((await grupo('en el impresor')).status, 200);
  assert.equal((await grupo('impresión aprobada')).status, 409);
  assert.equal((await grupo('impresión aprobada', 'aprobado')).data.error, null);
  assert.ok((await pdv()).articulos.filter((a) => rem.includes(a.task_id)).every((a) => a.estado === 'impresión aprobada' && a.boceto === 'aprobado'));

  // 6. Un kit: el boceto es de cada pieza. Volver a «boceto pendiente» saca el «aprobado» que se había marcado.
  assert.equal((await call('POST', `/produccion/${id.Kit}/piezas`, { nombre: N('Pieza') }, C)).status, 200);
  assert.equal((await marcar(['Kit'], 'aprobado')).data.cambiados, 1);
  const pieza = await art('Pieza'); id.Pieza = pieza.task_id;
  assert.deepEqual([pieza.boceto, (await art('Kit')).boceto], ['aprobado', null]);
  await pasar('Pieza', 'boceto pendiente');
  assert.equal((await art('Pieza')).boceto, 'falta');

  // 7. En lote: sin decir nada, quedan como estaban los que lo necesitan, con el motivo; la respuesta no toca a los resueltos.
  assert.equal((await marcar(['Libreta'], 'no_lleva')).status, 200);
  const lote = (boceto) => call('POST', '/produccion/lote', { tareas: [id.Libreta, id.Pieza], campo: 'estado', valor: 'impresión aprobada', boceto }, C);
  let l = await lote();
  assert.equal(l.data.cambiados, 1); assert.match(l.data.fallas[0].error, /boceto/);
  l = await lote('falta');
  assert.equal(l.data.fallas.length, 0, JSON.stringify(l.data.fallas));
  assert.deepEqual([(await art('Libreta')).boceto, (await art('Pieza')).boceto], ['no_lleva', 'falta']);

  // 8. La comercial no marca, pero lo ve en los productos de su pedido.
  assert.equal((await marcar(['Gorra'], 'aprobado', V)).status, 403);
  const items = (await call('GET', `/records/order/${ped.id}/products`, undefined, V)).data.items;
  assert.equal(items.find((i) => i.name === N('Gorra')).boceto, 'falta');
  assert.equal(items.find((i) => i.name === N('Taza')).boceto, null);

  // 9. El aviso: solo lo marcado «falta» que está en el impresor, a la comercial, una vez. Con espera, todavía no.
  const avisos = () => filas(`SELECT user_id, detalle FROM avisos WHERE kind = 'pdv_sin_boceto' AND record_id = ${ped.id}`);
  sql(`UPDATE produccion SET estado = 'en el impresor' WHERE task_id = '${id.Gorra}'`);
  assert.equal(avisos().length, 0);
  assert.equal((await call('POST', '/produccion/avisos-boceto', {}, C)).status, 403);
  assert.equal((await call('POST', '/produccion/avisos-boceto', {})).status, 200);
  assert.equal((await call('POST', '/produccion/avisos-boceto', {})).status, 200);
  const a = avisos();
  assert.equal(a.length, 1, JSON.stringify(a));
  assert.equal(a[0].user_id, vera.id);
  assert.match(a[0].detalle, new RegExp(`PDV ${npdv}.*falta el boceto: ${N('Gorra')}$`));
  // Sacar la marca: vuelve a lo que se sabe (nada).
  assert.equal((await marcar(['Gorra'], null)).status, 200);
  assert.equal((await art('Gorra')).boceto, 'sin_dato');

  // 10. El conector, con los mismos permisos y validaciones.
  const mcp = async (tok, name, args) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
  const tc = await tokenDe(ceci, 'mcp'), tv = await tokenDe(vera, 'mcp');
  const r = await mcp(tc, 'produccion_boceto', { tareas: [id.Gorra], boceto: 'falta' });
  assert.ok(!r.isError, JSON.stringify(r).slice(0, 300));
  assert.ok((await mcp(tv, 'produccion_boceto', { tareas: [id.Gorra], boceto: 'aprobado' })).isError);
  assert.ok((await mcp(tc, 'produccion_editar', { tarea: id.Gorra, campo: 'estado', valor: 'impresión aprobada' })).isError);
  const v = JSON.parse((await mcp(tc, 'produccion', { pedido: ped.id, sin_boceto: true, unidades: ['CORPORATE'] })).content[0].text);
  assert.deepEqual(v.pdvs[0].articulos.map((x) => x.nombre).sort(), [N('Gorra'), N('Pieza')]);
  assert.ok(!(await mcp(tc, 'produccion_editar', { tarea: id.Gorra, campo: 'estado', valor: 'impresión aprobada', boceto: 'aprobado' })).isError);
  assert.equal((await art('Gorra')).boceto, 'aprobado');
});
