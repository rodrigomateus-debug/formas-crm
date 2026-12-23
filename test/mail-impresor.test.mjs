// El mail al impresor (src/worker/mailImpresor.ts, 23/12/2026): el asunto y el texto que pidió Producción, letra por letra;
// las fechas (sin egreso, distintas, que faltan o al revés), los talles, el logo y los bocetos que van adjuntos y el envío
// desde la casilla de quien lo manda, contra un Google simulado: una sola vez, y con aviso si Gmail no confirma.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { googleFalso } from './google-falso.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const CONFIRMADO = '4b27b500-f031-4927-9811-68a0b525cbae';
let como = null;
async function call(method, path, body) {
  const form = body instanceof FormData;
  const res = await fetch(`${CRM}${path.startsWith('/mcp') ? '' : '/api'}${path}`, { method, headers: { ...(body === undefined || form ? {} : { 'content-type': 'application/json' }), ...(como ? { 'x-dev-user': como } : {}) },
    body: form ? body : body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' });
let g, antes = null;
before(async () => { g = await googleFalso(); });
after(async () => {
  como = null;
  if (antes) await call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades });
  await g.cerrar();
});
const deB64 = (s) => Buffer.from(s.replace(/\s+/g, ''), 'base64');
// Las partes de un mail: tipo, nombre del adjunto y contenido.
const partes = (crudo) => crudo.split(/\r\n--\w+(?:--)?\r\n|^--\w+\r\n/m).slice(1).map((p) => {
  const [head, ...resto] = p.split('\r\n\r\n');
  return { tipo: head.match(/Content-Type: ([^;\r]+)/)?.[1], nombre: decodeURIComponent(head.match(/filename\*=UTF-8''(\S+)/)?.[1] ?? '') || null, datos: /base64/.test(head) ? deB64(resto.join('')) : null };
}).filter((p) => p.datos);
const PDF = Buffer.from(`%PDF-1.4\n% ${RUN}\n%%EOF`);

test('mail al impresor: el texto pedido, las fechas, los adjuntos y el envío', async (t) => {
  const cfg0 = (await call('GET', '/integrations/bocetos')).data;
  if (!cfg0.cuenta_de_servicio) { t.skip('wrangler dev sin GOOGLE_SA_JSON de prueba (node test/gmail-dev-vars.mjs)'); return; }
  await call('PUT', '/integrations/bocetos', { carpeta: 'https://drive.google.com/drive/folders/0ARaizDeBocetos123', usuario: 'rodrigo.mateus@formaspublicitarias.com' });
  antes = (await call('GET', '/produccion/config')).data;
  assert.equal((await call('PUT', '/produccion/config', { replica_clickup: false })).status, 200);
  const usuario = async (n, perfiles) => (await call('POST', '/users', { email: `${n}.mi.${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', perfiles })).data;
  const prod = await usuario('produ', ['produccion']), vende = await usuario('vende', ['comercial']);
  const emp = (await call('POST', '/records/company', { props: { name: `Cliente ${RUN}` } })).data;
  const npdv = String(70000 + Math.floor(Math.random() * 9000));
  const ped = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${npdv} · Prueba ${RUN}`, pdv_finnegans: npdv, unidad_de_negocio: 'CORPORATE', cliente_clickup: `Cliente ${RUN}`,
    hs_pipeline_stage: CONFIRMADO, fecha_de_entrega: '2099-02-01' }, associations: [emp.id] })).data;
  sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTAFP - ${npdv}') WHERE id = ${ped.id};
    INSERT INTO line_items (record_id, position, code, name, quantity) VALUES (${ped.id}, 0, 'GOR${RUN}', 'Gorro Mesh Negro - Negro - Algodon - Zecat', 5), (${ped.id}, 1, 'LAP${RUN}', 'Lapicera Nando - Azul - CDO', 10), (${ped.id}, 2, 'TAZ${RUN}', 'Taza Roma', 7);
    INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${ped.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999);
    INSERT OR IGNORE INTO produccion_opciones (campo, option_id, nombre, orden) VALUES ('impresor', 'imp-mi-${RUN}', 'Imprenta ${RUN}', 99), ('impresor', 'imp-mi2-${RUN}', 'Otra ${RUN}', 99)`);
  await call('POST', '/integrations/clickup/sync', {});
  const arts = (await call('GET', '/produccion?unidades=CORPORATE')).data.pdvs.find((x) => x.npdv === npdv).articulos;
  const [gorro, lapicera, taza] = ['Gorro', 'Lapicera', 'Taza'].map((n) => arts.find((a) => a.nombre.startsWith(n)).task_id);
  const poner = async (task, campo, valor) => assert.equal((await call('PATCH', `/produccion/${task}`, { campo, valor })).status, 200, `${campo} ${valor}`);
  const mail = async (task = gorro) => (await call('GET', `/produccion/${task}/borrador-impresor`)).data;
  for (const x of [gorro, lapicera]) await poner(x, 'impresor', `imp-mi-${RUN}`);
  await poner(taza, 'impresor', `imp-mi2-${RUN}`);   // otro impresor: no va en este mail

  // Sin retiro no hay mail: dice qué falta y no se puede mandar.
  await poner(gorro, 'retiro_impresor', '2099-01-15');
  let m = await mail();
  assert.deepEqual([m.asunto, m.cuerpo, m.gmail_url], [null, null, null]);
  assert.deepEqual(m.faltan, ['Falta la fecha de retiro del impresor de Lapicera Nando - Azul.']);
  assert.equal((await call('POST', `/produccion/${gorro}/mail-impresor`, { para: 'a@ejemplo.com' })).status, 400);
  // El egreso después del retiro: tampoco.
  await poner(lapicera, 'retiro_impresor', '2099-01-15');
  await poner(lapicera, 'egreso_impresor', '2099-01-20');
  assert.match((await mail()).faltan.join(), /el retiro \(15\/01\/2099\) es anterior al egreso \(20\/01\/2099\)/);

  // Todo cargado: letra por letra lo que pidió Producción.
  for (const x of [gorro, lapicera]) await poner(x, 'egreso_impresor', '2099-01-10');
  m = await mail();
  assert.deepEqual(m.faltan, []);
  assert.equal(m.asunto, `PDV - ${npdv}- 5 Gorros, 10 Lapiceras`);
  assert.equal(m.cuerpo, 'Hola!\n\nComparto logo y bocetos para aplicación en 5 Gorros, 10 Lapiceras. Se los enviamos el 10/01/2099 y los necesitamos listos para el 15/01/2099, por favor.\n\nMuchas gracias!');
  assert.deepEqual(m.productos.map((p) => [p.nombre, p.cantidad]), [['Gorro Mesh Negro - Algodon', 5], ['Lapicera Nando - Azul', 10]]);
  assert.match(m.avisos.join(' '), /Ningún producto tiene logo elegido.*Ningún producto tiene boceto aprobado/);
  // Fechas distintas: un renglón por fecha. Y si el impresor lo trae él, cuenta el día en que lo trae.
  await poner(lapicera, 'retiro_impresor', null);
  await poner(lapicera, 'ingreso_impresor', '2099-01-20');
  assert.match((await mail()).cuerpo, /en 5 Gorros, 10 Lapiceras\.\n\n5 Gorros: se los enviamos el 10\/01\/2099 y los necesitamos listos para el 15\/01\/2099, por favor\.\n10 Lapiceras: se los enviamos el 10\/01\/2099 y los necesitamos listos para el 20\/01\/2099, por favor\.\n\nMuchas/);
  // Sin egreso: no dice cuándo se lo enviamos, y avisa.
  await poner(taza, 'retiro_impresor', '2099-01-15');
  const mt = await mail(taza);
  assert.match(mt.cuerpo, /en 7 Tazas\. Los necesitamos listos para el 15\/01\/2099, por favor\./);
  assert.match(mt.avisos.join(' '), /Taza Roma no tiene fecha de egreso/);
  await poner(lapicera, 'ingreso_impresor', null);
  await poner(lapicera, 'retiro_impresor', '2099-01-15');

  // El boceto aprobado del gorro va tildado; el de la lapicera, sin aprobar, se ofrece sin tildar.
  const subir = async (producto, nombre) => {
    const fd = new FormData(); fd.append('archivo', new File([PDF], nombre, { type: 'application/pdf' })); fd.append('producto', producto); fd.append('producto_nombre', nombre.split(' ')[1]);
    const r = await call('POST', `/records/order/${ped.id}/bocetos`, fd); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data;
  };
  const b1 = await subir(`GOR${RUN}`, 'Boceto Gorro ñandú.pdf'), b2 = await subir(`LAP${RUN}`, 'Boceto Lapicera.pdf');
  assert.equal((await call('PATCH', `/bocetos/${b1.id}`, { estado: 'aprobado' })).status, 200);
  m = await mail();
  assert.deepEqual(m.archivos.map((x) => [x.id, x.elegido]), [[`boceto:${b1.id}`, true], [`boceto:${b2.id}`, false]]);
  assert.match(m.avisos.join(' '), /Sin boceto aprobado: Lapicera Nando - Azul\./);

  // Permisos: Ventas no lo ve ni lo manda.
  como = vende.email;
  assert.equal((await call('GET', `/produccion/${gorro}/borrador-impresor`)).status, 403);
  assert.equal((await call('POST', `/produccion/${gorro}/mail-impresor`, { para: 'a@ejemplo.com' })).status, 403);
  como = prod.email;
  const mandar = (b) => call('POST', `/produccion/${gorro}/mail-impresor`, { para: 'imprenta@ejemplo.com', clave: `clave-${RUN}-1`, ...b });
  assert.equal((await mandar({ para: 'imprenta' })).status, 400);
  assert.equal((await mandar({ para: 'a@ejemplo.com>\r\nBcc: <b@ejemplo.com' })).status, 400);
  assert.match((await mandar({ archivos: [] })).data.error, /adjuntá al menos uno/);
  assert.equal((await mandar({ archivos: ['boceto:999999999'] })).status, 400, 'solo archivos de este pedido');
  assert.equal(g.gmail.mails.length, 0);

  // Gmail lo rechaza: no salió y se puede volver a mandar con la misma clave.
  g.gmail.falla = 403;
  assert.match((await mandar({})).data.error, /no salió/);
  g.gmail.falla = null;
  const ok = await mandar({});
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal((await mandar({})).data.ya_estaba, true);
  assert.equal(g.gmail.mails.length, 1, 'con la misma clave sale una sola vez');
  const [{ de, crudo }] = g.gmail.mails;
  assert.equal(de, prod.email, 'sale desde la casilla de quien lo manda');
  assert.match(crudo, /\r\nTo: <imprenta@ejemplo\.com>\r\n/);
  assert.equal(deB64(crudo.match(/Subject: =\?UTF-8\?B\?([^?]+)\?=/)[1]).toString(), `PDV - ${npdv}- 5 Gorros, 10 Lapiceras`);
  const ps = partes(crudo);
  assert.equal(ps.find((p) => p.tipo === 'text/plain').datos.toString(), `${m.cuerpo}\n\n- Gorro Mesh Negro - Algodon: 5 unidades\n- Lapicera Nando - Azul: 10 unidades`);
  assert.match(ps.find((p) => p.tipo === 'text/html').datos.toString(), /Comparto logo y bocetos.*Gorro Mesh Negro/s);
  const adj = ps.filter((p) => p.nombre);
  assert.deepEqual(adj.map((p) => p.nombre), ['Boceto Gorro ñandú.pdf']);
  assert.equal(Buffer.compare(adj[0].datos, PDF), 0, 'el adjunto llega entero');
  m = await mail();
  assert.deepEqual(m.enviados.map((e) => [e.para, e.quien, e.confirmado]), [['imprenta@ejemplo.com', prod.name, true]]);

  // Un archivo de la computadora; y si Gmail no confirma, avisa y con la misma clave no se repite.
  const conArchivo = (clave) => { const fd = new FormData(); fd.append('datos', JSON.stringify({ para: 'imprenta@ejemplo.com', archivos: [], clave })); fd.append('archivo', new File([Buffer.from('logo')], 'logo.ai')); return call('POST', `/produccion/${gorro}/mail-impresor`, fd); };
  assert.equal((await conArchivo(`clave-${RUN}-2`)).status, 200);
  assert.deepEqual(partes(g.gmail.mails[1].crudo).filter((p) => p.nombre).map((p) => [p.nombre, p.datos.toString()]), [['logo.ai', 'logo']]);
  g.gmail.falla = 500;
  assert.match((await conArchivo(`clave-${RUN}-3`)).data.error, /no confirmó/);
  g.gmail.falla = null;
  assert.equal((await conArchivo(`clave-${RUN}-3`)).status, 409);
  assert.equal(g.gmail.mails.length, 2);
  assert.equal((await mail()).enviados[0].confirmado, false);
});
