// Avisos de las próximas entregas (avisosEntrega.ts, 21/12/2026): a las 16, dos días hábiles antes, con la dirección, quién
// recibe y el horario, y diciendo lo que no está cargado; después de esa hora el recorrido se da por cerrado y solo se avisa
// lo que cambia, a quien le toca. Los mails, contra un Google simulado (como en avisos.test.mjs).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const CONFIRMADO = '4b27b500-f031-4927-9811-68a0b525cbae';
// Ninguna otra prueba usa estas fechas: martes 16/11/2027 → jueves 18.
const HOY = '2027-11-16', DIA = '2027-11-18', OTRO = '2027-11-17', DESPUES = '2027-11-25';
let como = null;
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}${path.startsWith('/hooks') ? '' : '/api'}${path}`, { method,
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), 'x-hoy-prueba': HOY, ...(como ? { 'x-dev-user': como } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' });

const sent = [];
let server, antes = null;
before(async () => {
  server = http.createServer(async (req, res) => {
    let body = '';
    for await (const ch of req) body += ch;
    const send = (b) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(b)); };
    if (req.url === '/token') return send({ access_token: 'tok', expires_in: 3600 });
    if (req.url === '/gmail/v1/users/me/messages/send') { sent.push(Buffer.from(JSON.parse(body).raw, 'base64url').toString()); return send({ id: `s${sent.length}` }); }
    if (req.url.startsWith('/gmail/v1/users/me/messages')) return send({ messages: [] });
    res.statusCode = 404; send({});
  });
  await new Promise((r) => server.listen(8799, r));
});
after(async () => {
  como = null;
  if (antes) await call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades });
  sql("DELETE FROM settings WHERE key = 'avisos_entregas_ventana'; DELETE FROM entregas_avisadas");
  server.close();
});
const decode = (raw) => raw.split(/--fcrm\w+/).map((part) => {
  const [head, ...rest] = part.split('\r\n\r\n');
  return /base64/.test(head) ? Buffer.from(rest.join('').replace(/\s+/g, ''), 'base64').toString() : '';
}).join('\n');

test('aviso de las 16 con dirección, contacto y horario; después, solo lo que cambia y a quien le toca', async (t) => {
  const usuario = async (n, extra) => (await call('POST', '/users', { email: `${n}.aec.${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', ...extra })).data;
  const vende = await usuario('vende', { profile: 'comercial' });
  const bo = await usuario('bo', { perfiles: ['backoffice'] });
  const otra = await usuario('otra', { profile: 'comercial' });
  assert.equal((await call('PATCH', `/users/${bo.id}`, { ve_usuarios: [vende.id] })).status, 200);
  antes = (await call('GET', '/produccion/config')).data;
  assert.equal((await call('PUT', '/produccion/config', { replica_clickup: false })).status, 200);
  sql("DELETE FROM settings WHERE key = 'avisos_entregas_ventana'; DELETE FROM entregas_avisadas");

  // Dos pedidos: el de Vende y el de Otra (a quien no le tiene que llegar nada de lo que cambie en el primero).
  const base = 70000 + Math.floor(Math.random() * 9000);
  const armar = async (npdv, owner, nombre) => {
    const p = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${npdv} · ${nombre} ${RUN}`, pdv_finnegans: String(npdv), unidad_de_negocio: 'CORPORATE',
      cliente_clickup: `${nombre} ${RUN}`, hs_pipeline_stage: CONFIRMADO, fecha_de_entrega: DIA, owner_id: owner } })).data;
    sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTAFP - ${npdv}') WHERE id = ${p.id};
      INSERT INTO line_items (record_id, position, code, name, quantity) VALUES (${p.id}, 0, 'GOR${npdv}', 'Gorra ${npdv}', 100), (${p.id}, 1, 'TAZ${npdv}', 'Taza ${npdv}', 50);
      INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${p.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999)`);
    return p;
  };
  const p = await armar(base, vende.id, 'Cliente Uno'), q = await armar(base + 1, otra.id, 'Cliente Dos');
  // El de Otra lleva muchos: nueve en total, uno de ellos genérico (su nombre real está en la descripción del renglón).
  sql(`INSERT INTO line_items (record_id, position, code, name, quantity) VALUES ${[2, 3, 4, 5, 6, 7, 8].map((i) => `(${q.id}, ${i}, 'EXT${base}${i}', 'Extra ${i}', ${i}000)`).join(', ')}`);
  await call('POST', '/integrations/clickup/sync', {});
  const pdvs = (await call('GET', '/produccion?unidades=CORPORATE&cerrados=1')).data.pdvs;
  const arts = (n) => pdvs.find((x) => x.npdv === String(n)).articulos.map((a) => a.task_id);
  const [gorra, taza] = arts(base);
  const mover = async (ids, fecha) => { const r = await call('POST', '/cronograma/mover', { ids, tipo: 'entrega', fecha }); assert.equal(r.status, 200, JSON.stringify(r.data)); };
  await mover([gorra, taza], DIA);
  await mover(arts(base + 1), DIA);

  const avisos = async (u, kind, rec = p.id) => { como = u.email; const r = (await call('GET', '/notificaciones?limite=100')).data.items.filter((x) => x.kind === kind && x.record_id === rec); como = null; return r; };
  const tok = (await call('POST', '/tokens', { name: `AEC ${RUN}`, source: 'api' })).data.token;
  const H = { authorization: `Bearer ${tok}` };
  const conMail = (await call('GET', '/hooks/avisos', undefined, H)).data.has_credentials;
  if (conMail) await call('PUT', '/hooks/avisos', { enabled: true }, H);
  const mails = async (u) => { sent.length = 0; await call('POST', '/hooks/avisos/enviar', undefined, H); return sent.filter((m) => m.includes(`<${u.email}>`)).map(decode); };
  if (conMail) await mails(vende);   // lo que haya quedado de antes

  // Las fotos: la de la gorra es de la tienda (pública); la de la taza, propia del Hub (en R2, pide sesión).
  const foto = join(mkdtempSync(join(tmpdir(), 'foto-')), 'f.png');
  writeFileSync(foto, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  execFileSync('npx', ['wrangler', 'r2', 'object', 'put', `formas-hub-documentos/prueba/${RUN}`, '--local', '--file', foto, '--content-type', 'image/png'], { stdio: 'pipe' });
  sql(`INSERT OR REPLACE INTO products (code, name, image_url, checked_at) VALUES ('GOR${base}', 'Gorra ${base}', 'http://tienda.ejemplo/gorra-${RUN}.jpg', '2999-01-01T00:00:00Z');
    INSERT INTO produccion_foto (task_id, r2_key, mime, at) VALUES ('${taza}', 'prueba/${RUN}', 'image/png', '2027-01-01T00:00:00.000Z')`);

  const generico = (pdvs.find((x) => x.npdv === String(base + 1)).articulos.find((a) => a.nombre === `Gorra ${base + 1}`) ?? {}).task_id;
  assert.ok(generico);
  sql(`UPDATE produccion SET nombre = 'PRODUCCION SIMPLE TEXTIL GENERICO' WHERE task_id = '${generico}';
    UPDATE line_items SET code = 'PICPS_GE_${RUN}', description = 'Delantal bordado ${RUN}', clickup_task = '${generico}' WHERE record_id = ${q.id} AND position = 0`);

  // Mirarlo primero, sin avisarle a nadie.
  const ver = (await call('POST', `/cronograma/entregas-manana/avisar?hoy=${HOY}&ver=1`)).data;
  assert.equal(ver.dia, DIA);
  assert.ok(ver.entregas.some((e) => e.record_id === p.id && e.entregas[0].contacto === null));
  assert.equal((await avisos(vende, 'entrega_manana')).length, 0);
  const deOtra = ver.entregas.find((e) => e.record_id === q.id).entregas[0].productos;
  assert.equal(deOtra.length, 9);
  assert.ok(deOtra.some((x) => x.nombre === `Delantal bordado ${RUN}`), JSON.stringify(deOtra));
  assert.ok(!deOtra.some((x) => /GENERICO/.test(x.nombre)));

  // Sin nada cargado: lo dice.
  assert.equal((await call('POST', `/cronograma/entregas-manana/avisar?hoy=${HOY}`)).data.dia, DIA);
  let n = await avisos(vende, 'entrega_manana');
  assert.equal(n.length, 1);
  assert.match(n[0].texto, /^Se entrega el jueves 18\/11 \(en 2 días hábiles\) · .* · Falta cargar: dirección, contacto y horario$/);
  assert.match((await avisos(bo, 'entrega_manana'))[0].texto, /Falta cargar: .* · de vende$/);
  if (conMail) {
    const [m] = await mails(vende);
    assert.match(m, /Dirección de entrega: Sin dirección de entrega cargada/);
    assert.match(m, /Contacto: Sin contacto de entrega cargado/);
    assert.match(m, /Horario de atención: Sin horario cargado/);
    assert.match(m, new RegExp(`/orders/${p.id}`));
    // Cada producto con su miniatura, su nombre y su cantidad.
    assert.match(m, new RegExp(`<img src="https://tienda\\.ejemplo/gorra-${RUN}\\.jpg"`), 'por https');
    assert.match(m, new RegExp(`Gorra ${base}<br><span[^>]*>100 unidades`));
    assert.match(m, new RegExp(`Taza ${base}<br><span[^>]*>50 unidades`));
    // La propia se ve sin sesión solo con su link firmado; tocado, o con la foto cambiada, no.
    const link = m.match(/\/hooks\/foto-producto\/[\w.-]+/)?.[0];
    assert.ok(link, 'la foto propia va con un link firmado');
    const ver = async (l) => (await fetch(CRM + l)).status;
    assert.equal(await ver(link), 200);
    assert.equal(await ver(link.slice(0, -3) + 'abc'), 404);
    sql(`UPDATE produccion_foto SET at = '2027-01-02T00:00:00.000Z' WHERE task_id = '${taza}'`);
    assert.equal(await ver(link), 404);
    // Con muchos productos se ven seis y se cuenta el resto; sin ninguna foto, va la lista sola.
    const [muchos] = sent.filter((x) => x.includes(`<${otra.email}>`)).map(decode);   // salió en la misma corrida
    assert.match(muchos, /y 3 productos más/);
    assert.doesNotMatch(muchos, /<img/);
  } else t.diagnostic('sin GOOGLE_SA_JSON de prueba: no se miran los mails');

  // El comercial carga lo que falta: queda en el pedido, sale en la ruta del día y no cuenta como un cambio.
  const cargar = async (d) => { const r = await call('PUT', `/records/order/${p.id}/direcciones`, { direcciones: [d], cantidades: [] }); assert.ok(r.status < 300, JSON.stringify(r.data)); };
  const revisar = async (esperar = false) => { const r = await call('POST', `/cronograma/entregas-cambios/avisar?hoy=${HOY}${esperar ? '&esperar=1' : ''}`); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
  const calle = `Av. Siempreviva ${base}, Lanús`;
  await cargar({ direccion: calle, contacto: 'Ana Prueba 11 5555-0000', horario: 'lunes a viernes de 9 a 13' });
  const dir = (await call('GET', `/records/order/${p.id}/direcciones`)).data.direcciones[0];
  assert.deepEqual([dir.contacto, dir.horario], ['Ana Prueba 11 5555-0000', 'lunes a viernes de 9 a 13']);
  // Quien no los manda (una pantalla vieja abierta, el conector) no los borra.
  await cargar({ id: dir.id, direccion: calle });
  assert.equal((await call('GET', `/records/order/${p.id}/direcciones`)).data.direcciones[0].contacto, 'Ana Prueba 11 5555-0000');
  const e = (await call('POST', `/cronograma/entregas-manana/avisar?hoy=${HOY}&ver=1`)).data.entregas.find((x) => x.record_id === p.id);
  assert.deepEqual([e.entregas[0].direccion, e.entregas[0].contacto, e.entregas[0].horario], [calle, 'Ana Prueba 11 5555-0000', 'lunes a viernes de 9 a 13']);
  assert.doesNotMatch(e.texto, /Falta cargar/);
  await revisar();
  assert.equal((await avisos(vende, 'entrega_cambio')).length, 0, 'cargar lo que faltaba no avisa');

  // Cambia la dirección. La primera revisión espera a la siguiente, por si sigue cambiando; si se corrige, no se avisa nada.
  await cargar({ id: dir.id, direccion: `Mitre ${base}, Quilmes` });
  assert.ok((await revisar(true)).pendientes >= 1);
  await cargar({ id: dir.id, direccion: calle });
  await revisar(true);
  assert.equal((await avisos(vende, 'entrega_cambio')).length, 0);
  await cargar({ id: dir.id, direccion: `Mitre ${base}, Quilmes` });
  await revisar(true); await revisar(true); await revisar(true);
  n = await avisos(vende, 'entrega_cambio');
  assert.equal(n.length, 1, 'una sola vez');
  assert.match(n[0].texto, new RegExp(`Cambió la dirección: ahora Mitre ${base}, Quilmes \\(antes ${calle.replace('.', '\\.')}\\)`));
  assert.equal((await avisos(bo, 'entrega_cambio')).length, 1, 'y a su back office');
  assert.equal((await avisos(otra, 'entrega_cambio')).length, 0);
  if (conMail) {
    const [m] = await mails(vende);
    assert.match(m, /Cambió la dirección/i);
    assert.match(m, /Cómo queda la entrega del jueves 18\/11/);
    assert.match(m, /Contacto: Ana Prueba 11 5555-0000/);
  }

  // Una parte pasa al día anterior (la fecha del pedido, la última, no cambia: el aviso de cambio de fecha no sale).
  await mover([gorra], OTRO);
  await revisar();
  n = await avisos(vende, 'entrega_cambio');
  assert.equal(n.length, 2);
  assert.match(n[0].texto, new RegExp(`^Pasó del jueves 18/11 al miércoles 17/11: 100 Gorra ${base}`));

  // Todo pasa a otro día: eso ya lo dice «Cambió la fecha de entrega» y no se repite.
  const fechas = (await avisos(vende, 'entrega_fecha')).length;
  await mover([gorra, taza], DESPUES);
  await revisar();
  assert.equal((await avisos(vende, 'entrega_fecha')).length, fechas + 1);
  if (conMail) {
    const m = (await mails(vende)).join('\n');
    assert.match(m, /Toda la entrega quedó para el jueves 25\/11/, 'venían de días distintos: cada uno con el suyo');
    assert.match(m, new RegExp(`Gorra ${base}<br><span[^>]*>100 unidades · pasó del miércoles 17/11 al jueves 25/11`));
    assert.match(m, new RegExp(`Taza ${base}<br><span[^>]*>50 unidades · pasó del jueves 18/11 al jueves 25/11`));
  }
  const luego = (await avisos(vende, 'entrega_cambio')).filter((x) => /25\/11/.test(x.texto));
  assert.ok(!luego.some((x) => /Taza/.test(x.texto)), 'la taza iba del 18 al 25, como el pedido');

  // Al otro pedido no le cambió nada: su comercial no recibió nada más.
  assert.equal((await avisos(otra, 'entrega_cambio', q.id)).length, 0);
  // Dos productos que se mueven al mismo día, uno atrás del otro: el primero lo cuenta «Cambió la fecha» (nombrándolo) y no se
  // repite; el segundo, que no mueve la fecha del pedido, sale acá.
  const [uno, dos] = pdvs.find((x) => x.npdv === String(base + 1)).articulos.filter((a) => /^Extra/.test(a.nombre));
  await mover([uno.task_id], DESPUES);
  assert.match((await avisos(otra, 'entrega_fecha', q.id))[0].texto, new RegExp(`^${uno.nombre} pasó del jueves 18/11 al jueves 25/11 · Sigue igual: `));
  await mover([dos.task_id], DESPUES);
  await revisar();
  n = await avisos(otra, 'entrega_cambio', q.id);
  assert.equal(n.length, 1);
  assert.match(n[0].texto, new RegExp(dos.nombre));
  assert.doesNotMatch(n[0].texto, new RegExp(uno.nombre));
  // Solo un administrador lo dispara a mano.
  como = vende.email;
  assert.equal((await call('POST', '/cronograma/entregas-cambios/avisar')).status, 403);
  como = null;
});
