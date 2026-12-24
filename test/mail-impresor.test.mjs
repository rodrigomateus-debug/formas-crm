// El mail al impresor (src/worker/mailImpresor.ts, 23/12/2026): el asunto y el texto que pidió Producción, letra por letra;
// las fechas (sin egreso, distintas, que faltan o al revés), los talles, el logo y los bocetos que van adjuntos y el envío
// desde la casilla de quien lo manda, contra un Google simulado: una sola vez, y con aviso si Gmail no confirma.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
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
let g, antes = null, tienda;
// La tienda: una foto que anda y otra que ya no está (contesta 404 con una página, como la de verdad).
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
before(async () => {
  g = await googleFalso();
  tienda = http.createServer((req, res) => (req.url.startsWith('/viva') ? res.writeHead(200, { 'content-type': 'image/png' }).end(PNG) : res.writeHead(404, { 'content-type': 'text/html' }).end('<p>No está</p>')));
  await new Promise((ok) => tienda.listen(0, '127.0.0.1', ok));
});
after(async () => {
  como = null;
  if (antes) await call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades });
  tienda.close();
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
  assert.deepEqual(m.fechas, [{ tareas: [lapicera], nombre: 'Lapicera Nando - Azul', egreso: null, retiro: null }], 'la ventana deja cargarla');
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
  assert.deepEqual(m.productos.map((p) => [p.boceto, p.logo]), [[null, null], [null, null]]);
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

  // El boceto de cada producto va solo; el que se pasó a «para aprobar», con aviso.
  const subir = async (producto, nombre) => {
    const fd = new FormData(); fd.append('archivo', new File([PDF], nombre, { type: 'application/pdf' })); fd.append('producto', producto); fd.append('producto_nombre', nombre.split(' ')[1]);
    const r = await call('POST', `/records/order/${ped.id}/bocetos`, fd); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data;
  };
  const b1 = await subir(`GOR${RUN}`, 'Boceto Gorro ñandú.pdf'), b2 = await subir(`LAP${RUN}`, 'Boceto Lapicera.pdf');
  assert.equal((await call('PATCH', `/bocetos/${b2.id}`, { estado: 'para_aprobar' })).status, 200);
  const suyo = (m, i) => [m.productos[i].boceto?.id ?? null, m.productos[i].logo?.id ?? null];
  m = await mail();
  assert.deepEqual([suyo(m, 0), suyo(m, 1)], [[`boceto:${b1.id}`, null], [`boceto:${b2.id}`, null]]);
  assert.deepEqual([m.avisos, m.productos.map((p) => !!p.boceto.sin_aprobar)], [[], [false, true]], 'sin aprobar: el aviso va en su producto');

  // Las fotos: si la guardada ya no está en la tienda, va otra del mismo producto; si no hay, sin foto y con aviso.
  const foto = (x) => `http://127.0.0.1:${tienda.address().port}/${x}-${RUN}.png`;
  sql(`INSERT INTO stp_imagenes (pedido, sku, image_url) VALUES ('PEDVTAFP - ${npdv}', 'GOR${RUN.toUpperCase()}', '${foto('muerta')}'), ('PEDVTAFP - ${npdv}', 'LAP${RUN.toUpperCase()}', '${foto('muerta')}');
    INSERT OR REPLACE INTO products (code, name, image_url, tipo, checked_at) VALUES ('GOR${RUN}', 'Gorro', '${foto('viva')}', 'producto', '2999-01-01')`);
  m = await mail();
  assert.deepEqual(m.productos.map((p) => p.foto), [foto('viva'), null]);
  assert.deepEqual(m.avisos, ['La foto guardada de Lapicera Nando - Azul ya no anda: va sin foto.']);

  // Permisos: Ventas no lo ve ni lo manda.
  como = vende.email;
  assert.equal((await call('GET', `/produccion/${gorro}/borrador-impresor`)).status, 403);
  assert.equal((await call('POST', `/produccion/${gorro}/mail-impresor`, { para: 'a@ejemplo.com' })).status, 403);
  assert.equal((await call('POST', `/produccion/${gorro}/mail-impresor/archivo`, { como: 'logo', tareas: [gorro], id: 'logo:1' })).status, 403);
  como = prod.email;
  const mandar = (b) => call('POST', `/produccion/${gorro}/mail-impresor`, { para: 'imprenta@ejemplo.com', clave: `clave-${RUN}-1`, ...b });
  assert.equal((await mandar({ para: 'imprenta' })).status, 400);
  assert.equal((await mandar({ para: 'a@ejemplo.com>\r\nBcc: <b@ejemplo.com' })).status, 400);
  // Falta el logo: no sale sin que alguien diga que va sin. Y solo salen archivos de ese producto.
  assert.match((await mandar({})).data.error, /Falta el logo de Gorro Mesh Negro - Algodon, el logo de Lapicera/);
  assert.equal((await mandar({ sin_lo_que_falta: true, adjuntos: { [gorro]: { boceto: `boceto:${b2.id}` } } })).status, 409);
  assert.equal((await mandar({ sin_lo_que_falta: true, adjuntos: { [taza]: { boceto: null } } })).status, 409);
  assert.equal(g.gmail.mails.length, 0);

  // Gmail lo rechaza: no salió y se puede volver a mandar con la misma clave.
  g.gmail.falla = 403;
  assert.match((await mandar({ sin_lo_que_falta: true })).data.error, /no salió/);
  g.gmail.falla = null;
  // A una casilla de la casa sale igual, pero es una prueba: ni la ventana ni la tabla lo dan por enviado al impresor.
  assert.equal((await mandar({ para: prod.email, clave: `prueba-${RUN}`, sin_lo_que_falta: true })).status, 200);
  assert.equal(g.gmail.mails.splice(0).length, 1);
  assert.deepEqual((await mail()).enviados, []);
  assert.ok((await call('GET', '/produccion?unidades=CORPORATE')).data.pdvs.find((x) => x.npdv === npdv).articulos.every((a) => !a.mail_impresor));
  const ok = await mandar({ adjuntos: { [gorro]: { logo: null }, [lapicera]: { boceto: null, logo: null } } });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal((await mandar({ sin_lo_que_falta: true })).data.ya_estaba, true);
  assert.equal(g.gmail.mails.length, 1, 'con la misma clave sale una sola vez');
  const [{ de, crudo }] = g.gmail.mails;
  assert.equal(de, prod.email, 'sale desde la casilla de quien lo manda');
  assert.match(crudo, /\r\nTo: <imprenta@ejemplo\.com>\r\n/);
  assert.equal(deB64(crudo.match(/Subject: =\?UTF-8\?B\?([^?]+)\?=/)[1]).toString(), `PDV - ${npdv}- 5 Gorros, 10 Lapiceras`);
  const ps = partes(crudo);
  assert.equal(ps.find((p) => p.tipo === 'text/plain').datos.toString(), `${m.cuerpo.replace('logo y bocetos', 'bocetos')}\n\n- Gorro Mesh Negro - Algodon: 5 unidades\n  Boceto: Boceto Gorro ñandú.pdf · Logo: no lleva\n- Lapicera Nando - Azul: 10 unidades\n  Boceto: no lleva · Logo: no lleva`);
  assert.match(ps.find((p) => p.tipo === 'text/html').datos.toString(), /Comparto bocetos para.*Gorro Mesh Negro/s);
  // La foto va adentro del mail, no como link a la tienda.
  const cid = crudo.match(/Content-ID: <([^>]+)>/)[1], html = ps.find((p) => p.tipo === 'text/html').datos.toString();
  assert.deepEqual([...html.matchAll(/<img src="([^"]+)"/g)].map((x) => x[1]), [`cid:${cid}`]);
  assert.equal(Buffer.compare(ps.find((p) => p.tipo === 'image/png').datos, PNG), 0, 'la foto llega entera');
  const adj = ps.filter((p) => p.nombre);
  assert.deepEqual(adj.map((p) => p.nombre), ['Boceto Gorro ñandú.pdf']);
  assert.equal(Buffer.compare(adj[0].datos, PDF), 0, 'el adjunto llega entero');
  m = await mail();
  assert.deepEqual(m.enviados.map((e) => [e.para, e.quien, e.confirmado]), [['imprenta@ejemplo.com', prod.name, true]]);
  // La tabla marca los artículos que ya salieron (el que se manda a otro impresor, no) y deja de marcarlo si cambia de impresor.
  const marcas = async () => Object.fromEntries((await call('GET', '/produccion?unidades=CORPORATE')).data.pdvs.find((x) => x.npdv === npdv).articulos.map((a) => [a.task_id, a.mail_impresor?.para ?? null]));
  assert.deepEqual(await marcas(), { [gorro]: 'imprenta@ejemplo.com', [lapicera]: 'imprenta@ejemplo.com', [taza]: null });
  await poner(lapicera, 'impresor', `imp-mi2-${RUN}`);
  assert.equal((await marcas())[lapicera], null);
  await poner(lapicera, 'impresor', `imp-mi-${RUN}`);

  // Cargar lo que falta desde el mail: el logo que se mandó por la conversación, para los dos productos de una vez. Queda en
  // los logos de la empresa y elegido en cada producto, y sale adjunto una sola vez.
  const adjuntar = async (nombre, tipo, bytes) => {
    const r = await call('POST', `/records/order/${ped.id}/conversacion/adjuntos`, (() => { const fd = new FormData(); fd.append('archivo', new File([bytes], nombre, { type: tipo })); return fd; })());
    assert.ok(r.status < 300, JSON.stringify(r.data));
    const x = await call('POST', `/records/order/${ped.id}/conversacion`, { body: nombre, adjuntos: [r.data.id] }); assert.ok(x.status < 300, JSON.stringify(x.data));
    return `conversacion:${r.data.id}`;
  };
  const cargar = (b) => call('POST', `/produccion/${gorro}/mail-impresor/archivo`, b);
  const SVG = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg"><!--${RUN}--><path d="M0 0h9v9z"/></svg>`);
  const cLogo = await adjuntar('Marca final.svg', 'image/svg+xml', SVG), cBoc = await adjuntar('Boceto nuevo.pdf', 'application/pdf', Buffer.from(`%PDF-1.4\n% nuevo ${RUN}\n%%EOF`));
  m = await mail();
  assert.ok(m.opciones.logo.some((x) => x.id === cLogo) && !m.opciones.boceto.some((x) => x.id === cLogo), 'un SVG va como logo y no como boceto');
  assert.ok(m.opciones.boceto.some((x) => x.id === cBoc));
  assert.equal((await cargar({ como: 'logo', tareas: [taza], id: cLogo })).status, 400, 'la taza no va en este mail');
  assert.equal((await cargar({ como: 'logo', tareas: [gorro], id: 'conversacion:999999999' })).status, 400);
  let r = await cargar({ como: 'logo', tareas: [gorro, lapicera], id: cLogo });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const logo = r.data.elegidos[gorro];
  assert.match(logo, /^logo:\d+$/);
  assert.equal(r.data.elegidos[lapicera], logo);
  const ls = (await call('GET', `/records/order/${ped.id}/logos`)).data;
  assert.deepEqual([ls.logos.length, ls.elegidos.map((e) => e.producto).sort()], [1, [`GOR${RUN}`, `LAP${RUN}`]]);
  assert.ok(!(await mail()).opciones.logo.some((x) => x.id === cLogo), 'ya cargado: no se ofrece dos veces');

  // Cambiar el boceto del gorro: se suma como uno más, aprobado como todos, y va el elegido. Si Gmail lo rechaza, sigue cargado.
  r = await cargar({ como: 'boceto', tareas: [gorro], id: cBoc });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const b3 = r.data.elegidos[gorro];
  assert.deepEqual(r.data.mail.productos[0].bocetos.map((x) => x.id), [b3, `boceto:${b1.id}`]);
  // El elegido es el que va la próxima vez; si después se carga uno más nuevo, lo ofrece.
  m = await mail();
  assert.deepEqual([m.productos[0].boceto.id, m.productos[0].mas_nuevo], [b3, null]);
  const b5 = await subir(`GOR${RUN}`, 'Boceto Gorro corregido.pdf');
  m = await mail();
  assert.deepEqual([m.productos[0].boceto.id, m.productos[0].mas_nuevo?.id], [b3, `boceto:${b5.id}`]);
  assert.equal((await call('PATCH', `/bocetos/${b3.split(':')[1]}`, { estado: 'para_aprobar' })).status, 200);
  m = await mail();
  assert.deepEqual([m.productos[0].boceto.id, m.productos[0].mas_nuevo], [`boceto:${b5.id}`, null], 'el elegido estaba mal: va el último cargado');
  assert.equal((await call('PATCH', `/bocetos/${b3.split(':')[1]}`, { estado: 'aprobado' })).status, 200);
  assert.equal((await cargar({ como: 'boceto', tareas: [gorro], id: b3 })).data.mail.productos[0].boceto.id, b3);
  // El mismo boceto para la lapicera: el mismo archivo, sin duplicarlo al adjuntar; pedirlo de nuevo no suma otro.
  r = await cargar({ como: 'boceto', tareas: [gorro, lapicera], id: b3 });
  assert.equal(r.data.elegidos[gorro], b3);
  const b4 = r.data.elegidos[lapicera];
  assert.notEqual(b4, b3);
  assert.equal((await cargar({ como: 'boceto', tareas: [lapicera], id: b3 })).data.elegidos[lapicera], b4);
  const adjuntos = { [gorro]: { boceto: b3 }, [lapicera]: { boceto: b4 } };
  g.gmail.falla = 403;
  assert.match((await mandar({ clave: `clave-${RUN}-2`, adjuntos })).data.error, /no salió/);
  g.gmail.falla = null;
  assert.equal((await mail()).productos[0].boceto.id, b3, 'lo cargado queda');
  assert.equal((await mandar({ clave: `clave-${RUN}-2`, adjuntos })).status, 200);
  const ps2 = partes(g.gmail.mails[1].crudo);
  assert.deepEqual(ps2.filter((p) => p.nombre).map((p) => p.nombre).sort(), ['Boceto nuevo.pdf', 'Marca final.svg']);
  assert.match(ps2.find((p) => p.tipo === 'text/plain').datos.toString(), /Comparto logo y bocetos para/);

  // Subido de la computadora: queda en el producto. Un formato que no va se rechaza y no deja nada.
  const subido = (como, nombre, tipo, bytes) => { const fd = new FormData(); fd.append('como', como); fd.append('tareas', JSON.stringify([lapicera])); fd.append('archivo', new File([bytes], nombre, { type: tipo })); return cargar(fd); };
  assert.equal((await subido('boceto', 'nota.txt', 'text/plain', Buffer.from('x'))).status, 400);
  r = await subido('logo', 'Otra marca.png', 'image/png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
  assert.notEqual(r.data.elegidos[lapicera], logo);
  assert.equal(r.data.mail.productos[0].logo.id, logo, 'el del gorro no cambia');

  // Muy pesado: no sale, y sin ese archivo sí. Sin nada adjunto, el texto no dice «Comparto».
  sql(`UPDATE bocetos SET size = 18000000 WHERE id = ${b3.split(':')[1]}`);
  assert.match((await mandar({ clave: `clave-${RUN}-3`, adjuntos })).data.error, /más de 17 MB/);
  const nada = { [gorro]: { boceto: null, logo: null }, [lapicera]: { boceto: null, logo: null } };
  assert.equal((await mandar({ clave: `clave-${RUN}-3`, adjuntos: nada })).status, 200);
  const ps3 = partes(g.gmail.mails[2].crudo);
  assert.deepEqual([ps3.filter((p) => p.nombre).length, ps3.find((p) => p.tipo === 'text/plain').datos.toString().split('\n')[2].slice(0, 45)], [0, 'Les encargamos la aplicación en 5 Gorros, 10 '.slice(0, 45)]);

  // Si Gmail no confirma, avisa y con la misma clave no se repite.
  g.gmail.falla = 500;
  assert.match((await mandar({ clave: `clave-${RUN}-4`, adjuntos: nada })).data.error, /no confirmó/);
  g.gmail.falla = null;
  assert.equal((await mandar({ clave: `clave-${RUN}-4`, adjuntos: nada })).status, 409);
  assert.equal(g.gmail.mails.length, 3);
  assert.equal((await mail()).enviados[0].confirmado, false);
});

test('mail al impresor: dos productos con el mismo SKU genérico no comparten boceto ni logo', async (t) => {
  como = null;
  if (!(await call('GET', '/integrations/bocetos')).data.cuenta_de_servicio) { t.skip('wrangler dev sin GOOGLE_SA_JSON de prueba'); return; }
  const n = String(80000 + Math.floor(Math.random() * 9000)), G = `PICPS_GE_${n}`;
  const emp = (await call('POST', '/records/company', { props: { name: `Genérico ${RUN}` } })).data;
  const ped = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${n} · G ${RUN}`, pdv_finnegans: n, unidad_de_negocio: 'CORPORATE', cliente_clickup: `Genérico ${RUN}`, hs_pipeline_stage: CONFIRMADO, fecha_de_entrega: '2099-02-01' }, associations: [emp.id] })).data;
  sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTAFP - ${n}') WHERE id = ${ped.id};
    INSERT INTO line_items (record_id, position, code, name, description, quantity) VALUES (${ped.id}, 0, '${G}', 'GENERICO', 'Bolso reforzado', 4), (${ped.id}, 1, '${G}', 'GENERICO', 'Paraguas negro', 4);
    INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${ped.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999)`);
  await call('POST', '/integrations/clickup/sync', {});
  const arts = (await call('GET', '/produccion?unidades=CORPORATE')).data.pdvs.find((x) => x.npdv === n).articulos;
  const [bolso, paraguas] = ['Bolso', 'Paraguas'].map((x) => arts.find((a) => a.nombre.startsWith(x)).task_id);
  for (const x of [bolso, paraguas]) for (const [c, v] of [['impresor', `imp-mi-${RUN}`], ['retiro_impresor', '2099-01-15']]) assert.equal((await call('PATCH', `/produccion/${x}`, { campo: c, valor: v })).status, 200);
  for (const [como2, nombre, tipo, bytes] of [['boceto', 'a.pdf', 'application/pdf', PDF], ['logo', 'a.png', 'image/png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 9])]]) {
    const fd = new FormData(); fd.append('como', como2); fd.append('tareas', JSON.stringify([bolso])); fd.append('archivo', new File([bytes], nombre, { type: tipo }));
    const r = await call('POST', `/produccion/${bolso}/mail-impresor/archivo`, fd);
    assert.equal(r.status, 200, JSON.stringify(r.data));
  }
  const m = (await call('GET', `/produccion/${bolso}/borrador-impresor`)).data;
  assert.deepEqual(m.productos.map((p) => [p.tarea === bolso, !!p.boceto, !!p.logo]), [[true, true, true], [false, false, false]]);
});
