// Todo mail automático que nombra un PDV lleva el link directo y qué productos lo componen (Ro, 28/12/2026): los primeros
// cinco y cuántos más hay (pdvMail.ts). Los tipos de aviso se leen del código: uno nuevo entra solo a esta prueba, y si sale
// por mail sin el link o sin los productos, falla. Mails contra un Google simulado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readdirSync, readFileSync } from 'node:fs';
import { enLaBase } from './enLaBase.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const WORKER = new URL('../src/worker/', import.meta.url);
const FUENTES = readdirSync(WORKER).filter((f) => f.endsWith('.ts')).map((f) => ({ f, s: readFileSync(new URL(f, WORKER), 'utf8') }));
let como = null;
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}${path.startsWith('/hooks') ? '' : '/api'}${path}`, { method,
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(como ? { 'x-dev-user': como } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const filas = (q) => JSON.parse(enLaBase(q))[0].results;

const sent = [];
let server, H, conMail, vende, ajena;
before(async () => {
  server = http.createServer(async (req, res) => {
    let body = '';
    for await (const ch of req) body += ch;
    const send = (b) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(b)); };
    if (req.url === '/token') return send({ access_token: 'tok', expires_in: 3600 });
    if (req.url === '/gmail/v1/users/me/messages/send') { sent.push(Buffer.from(JSON.parse(body).raw, 'base64url').toString()); return send({ id: `s${sent.length}` }); }
    res.statusCode = 404; send({});
  });
  await new Promise((r) => server.listen(8799, r));
  const alta = async (k) => {
    const u = (await call('POST', '/users', { email: `${k}.pp.${RUN}@formas.ar`, name: `${k} ${RUN}`, role: 'member', profile: 'comercial' })).data;
    await call('PATCH', `/users/${u.id}`, { avisos_mail: true });
    return u;
  };
  vende = await alta('vende'); ajena = await alta('ajena');
  H = { authorization: `Bearer ${(await call('POST', '/tokens', { name: `PP ${RUN}`, source: 'api' })).data.token}` };
  conMail = (await call('GET', '/hooks/avisos', undefined, H)).data.has_credentials;
  if (conMail) { await call('PUT', '/hooks/avisos', { enabled: true }, H); await mails(vende); }
});
after(async () => {
  for (const u of [vende, ajena]) if (u) await call('PATCH', `/users/${u.id}`, { avisos_mail: false });
  server.close();
});
const decode = (raw) => { const [texto, html] = raw.split(/--fcrm\w+/).flatMap((p) => { const [head, ...r] = p.split('\r\n\r\n'); return /base64/.test(head) && /^Content-Type: text/im.test(head) ? [Buffer.from(r.join('').replace(/\s+/g, ''), 'base64').toString()] : []; }); return { texto, html }; };
async function mails(u, resumen = false) { sent.length = 0; const r = await call('POST', `/hooks/avisos/enviar${resumen ? '?resumen=1' : ''}`, undefined, H); assert.ok(!r.data.error, r.data.error); return sent.filter((m) => m.includes(`<${u.email}>`)).map(decode); }

let n = 0;
const BASE = 1900000 + Math.floor(Math.random() * 9000);   // de ahí para arriba, de a uno: no se repiten
// Un pedido con su PDV en Producción. `arts`: [nombre, cantidad, { estado, kit, quitado, talle, grupo }].
async function armar(arts) {
  const k = `pp-${RUN}-${++n}`, npdv = String(BASE + n);
  const p = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${npdv} · Cliente ${k}`, pdv_finnegans: npdv, owner_id: vende.id } })).data;
  const v = (x) => (x == null ? 'NULL' : `'${x}'`);
  enLaBase(`INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, npdv, cliente, unidad, estado) VALUES ('${k}', ${p.id}, '${k}', 1, 'PDV', '${npdv}', 'Cliente ${k}', 'CORPORATE', 'pdv')`
    + (arts.length ? `;INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, unidad, estado, cantidad, orden, kit_task, quitado_fin, talle, grupo_talle) VALUES ${arts.map(([nombre, cantidad, o = {}], i) =>
      `('${k}-${i}', ${p.id}, '${k}', 0, '${nombre}', 'CORPORATE', '${o.estado ?? 'pdv'}', ${cantidad ?? 'NULL'}, ${i}, ${o.kit == null ? 'NULL' : `'${k}-${o.kit}'`}, ${v(o.quitado)}, ${v(o.talle)}, ${v(o.grupo)})`).join(', ')}` : ''));
  enLaBase(`DELETE FROM avisos WHERE record_id = ${p.id}`);   // el de «te lo asignó», que nace al crearlo
  return { id: p.id, npdv, k };
}
const aviso = (u, kind, x) => enLaBase(`INSERT INTO avisos (user_id, kind, record_id, activity_id, nc_id, detalle, datos) VALUES (${u.id}, '${kind}', ${x.record_id ?? 'NULL'}, ${x.activity_id ?? 'NULL'}, ${x.nc_id ?? 'NULL'}, '${x.detalle ?? 'Algo pasó'}', ${x.datos ? `'${JSON.stringify(x.datos)}'` : 'NULL'})`);
const SIETE = [['Bolso trabajo', 1200], ['Mate', 50], ['Gorra', 30], ['Cuaderno', 20], ['Taza', 10], ['Lapicera', 5], ['Llavero', 1]];

// Los avisos que se anotan en el código, por tipo. Los que nacen con `sent_at` son solo de la campanita.
const LIBRES = {   // no son de un pedido (su registro, si tienen, es un contacto o un negocio)
  charla: 'la charla semanal', secuencia_seguir: 'las secuencias', documento: 'documentos que abrió un cliente', beta: 'la Beta',
};
const TIPOS = new Set();
for (const { s } of FUENTES) for (const m of s.matchAll(/INSERT INTO avisos \(([^)]*)\)\s*(?:VALUES\s*\(|SELECT\s)([^`"]*)/g)) {
  if (/sent_at/.test(m[1])) continue;
  const k = m[2].match(/'([a-z_]+)'/);
  if (k) TIPOS.add(k[1]);
}
// Los que se escriben con el tipo en una variable.
const VARIABLES = ['registro', 'tarea', 'pdv_completo', 'pdv_entregado', 'pdv_nuevo', 'pdv_sin_avanzar', 'facturado', 'facturacion', 'entrega'];

test('cualquier aviso de un pedido, por mail, lleva el link al PDV y sus productos con la cantidad', async (t) => {
  assert.ok(TIPOS.size > 15, `se leen los tipos del código: ${[...TIPOS]}`);
  if (!conMail) return t.skip('sin GOOGLE_SA_JSON de prueba');
  // De a uno: cada aviso en su mail, con su pedido.
  const faltan = [];
  for (const kind of new Set([...TIPOS, ...VARIABLES, 'un_aviso_que_todavia_no_existe'])) {
    if (LIBRES[kind]) continue;
    const p = await armar(SIETE);
    if (kind === 'entrega') enLaBase(`UPDATE records SET props = json_set(props, '$.estado_entrega', 'parcial', '$.falta_entregar', '5 Taza') WHERE id = ${p.id}`);
    const x = { record_id: p.id };
    if (kind === 'mencion') { await call('POST', `/records/order/${p.id}/conversacion`, { body: `@[${vende.name}](${vende.id}) ¿sale?` }); }
    else if (kind.startsWith('tarea')) {
      const a = (await call('POST', '/activities', { type: 'task', subject: `Tarea ${kind}`, due_at: new Date().toISOString(), links: [p.id] })).data;
      if (kind === 'tarea_mencion') enLaBase(`INSERT INTO tarea_comentarios (activity_id, user_id, body) VALUES (${a.id}, 1, 'Mirá esto');
        INSERT INTO avisos (user_id, kind, activity_id, by_user, comentario_id) VALUES (${vende.id}, 'tarea_mencion', ${a.id}, 1, (SELECT MAX(id) FROM tarea_comentarios))`);
      else aviso(vende, kind, { activity_id: a.id });
    } else if (kind === 'nc') {
      const num = filas('SELECT COALESCE(MAX(numero), 0) + 1 AS n FROM no_conformidades')[0].n;
      enLaBase(`INSERT INTO no_conformidades (numero, record_id, npdv, descripcion, fecha_reclamo, destino) VALUES (${num}, ${p.id}, '${p.npdv}', 'Vino mal', '2026-12-28', 'Producción')`);
      aviso(vende, kind, { nc_id: filas(`SELECT id FROM no_conformidades WHERE numero = ${num}`)[0].id, detalle: `NC-1 · PDV ${p.npdv}: Para Ventas` });
    } else aviso(vende, kind, x);
    const ms = await mails(vende);
    if (ms.length !== 1) { faltan.push(`${kind}: ${ms.length} mails`); continue; }
    for (const [parte, s] of Object.entries(ms[0])) {
      if (!s.includes(`/orders/${p.id}`)) faltan.push(`${kind}: sin link al PDV (${parte})`);
      const plano = s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
      if (!/1\.200 Bolso trabajo.*50 Mate.*30 Gorra.*20 Cuaderno.*10 Taza.*y 2 productos más/.test(plano) || /Llavero/.test(plano)) faltan.push(`${kind}: sin los productos (${parte}): ${plano.slice(0, 400)}`);
    }
  }
  assert.deepEqual(faltan, []);
});

test('qué se cuenta: sin servicios, anulados, quitados ni piezas del kit; talles juntos; genéricos con su nombre', async (t) => {
  if (!conMail) return t.skip('sin GOOGLE_SA_JSON de prueba');
  const x = await armar([['Kit bienvenida', 100], ['Pieza del kit', 100, { kit: 0 }], ['Anulado', 9, { estado: 'anulado' }], ['Quitado', 8, { quitado: '2026-12-01' }], ['Remera S', 10, { talle: 'S', grupo: 'g' }],
    ['Remera M', 15, { talle: 'M', grupo: 'g' }], ['PRODUCCION SIMPLE TEXTIL GENERICO', 7], ['Envio', 1], ['Mate - Proveedor', 40, { estado: 'entregados' }]]);
  enLaBase(`INSERT INTO line_items (record_id, position, code, name, description, quantity, clickup_task) VALUES (${x.id}, 0, 'PICPS_GE_${RUN}', NULL, 'Delantal bordado', 7, '${x.k}-6'), (${x.id}, 1, 'ENV${RUN}', 'Envio', NULL, 1, '${x.k}-7');
    INSERT OR REPLACE INTO line_item_tipos (record_id, code, tipo, user_id, updated_at) VALUES (${x.id}, 'ENV${RUN}', 'servicio', 1, '2026-12-01')`);
  aviso(vende, 'facturado', { record_id: x.id });
  const [m] = await mails(vende);
  assert.match(m.texto, new RegExp(`El PDV ${x.npdv} lleva:\\n  - 100 Kit bienvenida\\n  - 25 Remera \\(S, M\\)\\n  - 7 Delantal bordado\\n  - 40 Mate \\(ya entregado\\)\\n  Ver el PDV ${x.npdv}: `));
  // Sin PDV en Producción todavía: los renglones del pedido. Anulado entero: lo que llevaba.
  const r = (await call('POST', '/records/order', { props: { hs_order_name: `PDV R${RUN}`, owner_id: vende.id } })).data;
  enLaBase(`INSERT INTO line_items (record_id, position, code, name, quantity) VALUES (${r.id}, 0, 'A${RUN}', 'Termo', 12)`);
  aviso(vende, 'pdv_razon_fin', { record_id: r.id });
  assert.match((await mails(vende))[0].texto, /El pedido lleva:\n {2}- 12 Termo/);
  const z = await armar([['Vaso', 3, { estado: 'anulado' }]]);
  const anulado = readFileSync(new URL('records.ts', WORKER), 'utf8').match(/ORDER_ANULADO = '([^']+)'/)[1];
  enLaBase(`UPDATE records SET props = json_set(props, '$.hs_pipeline_stage', '${anulado}') WHERE id = ${z.id}`);
  aviso(vende, 'pdv_anulado_fin', { record_id: z.id });
  assert.match((await mails(vende))[0].texto, new RegExp(`El PDV ${z.npdv} llevaba:\\n {2}- 3 Vaso`));
  // Sin nada cargado, lo dice.
  const v = await armar([]);
  aviso(vende, 'pdv_sin_boceto', { record_id: v.id });
  assert.match((await mails(vende))[0].texto, /todavía no tiene productos cargados/);
});

test('lo que quedó colgado es una parte del PDV: solo esos productos, y lo dice', async (t) => {
  if (!conMail) return t.skip('sin GOOGLE_SA_JSON de prueba');
  const x = await armar(SIETE);
  enLaBase(`UPDATE produccion SET retiro_proveedor = '2027-03-10' WHERE task_id = '${x.k}-1'`);
  const r = await call('POST', '/cronograma/colgar', { ids: [`${x.k}-1`], tipo: 'retiro_proveedor', motivo: 'No estaba listo' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const [m] = await mails(vende);
  assert.match(m.texto, new RegExp(`Lo que quedó colgado del PDV ${x.npdv}:\\n {2}- 50 Mate\\n {2}Ver el PDV`));
  assert.doesNotMatch(m.texto, /Bolso/);
});

test('muchos PDV en un mail: en un renglón, sin repetir los de un PDV que ya salió', async (t) => {
  if (!conMail) return t.skip('sin GOOGLE_SA_JSON de prueba');
  const xs = [];
  for (let i = 0; i < 7; i++) { xs.push(await armar(SIETE)); aviso(vende, 'pdv_sin_boceto', { record_id: xs[i].id }); }
  aviso(vende, 'facturado', { record_id: xs[0].id });
  const [m] = await mails(vende);
  assert.equal(m.texto.match(/lleva: 1\.200 Bolso trabajo · 50 Mate · 30 Gorra · 20 Cuaderno · 10 Taza · y 2 productos más/g).length, 7);
  assert.equal(m.texto.match(/Los productos del PDV \d+ están más arriba\./g).length, 1);
  assert.equal(m.html.match(new RegExp(`>Ver el PDV ${xs[0].npdv}<`, 'g')).length, 2);
});

test('el resumen de tareas también; y a quien no ve el pedido no le llegan los productos', async (t) => {
  const p = await armar(SIETE);
  await call('POST', '/activities', { type: 'task', subject: `Llamar ${RUN}`, owner_id: vende.id, due_at: new Date().toISOString(), links: [p.id] });
  await call('POST', `/records/order/${p.id}/conversacion`, { body: `@[${ajena.name}](${ajena.id}) ¿sabés algo?` });
  if (conMail) {
    const ms = await mails(ajena, true);
    assert.equal(ms.length, 1);
    assert.match(ms[0].texto, /sabés algo/);
    assert.doesNotMatch(ms[0].texto, /Bolso|Ver el PDV/);
    const resumen = sent.filter((m) => m.includes(`<${vende.email}>`)).map(decode).find((m) => /tus tareas de hoy/.test(m.texto));
    assert.match(resumen.texto, new RegExp(`1\\.200 Bolso trabajo[\\s\\S]*y 2 productos más\\n {2}Ver el PDV ${p.npdv}`));
  }
  // Lo mismo desde el conector (la campanita, con sus productos si se los piden).
  aviso(vende, 'facturado', { record_id: p.id });
  como = vende.email;
  const it = (await call('GET', '/notificaciones?productos=1')).data.items.find((x) => x.record_id === p.id);
  assert.deepEqual([it.pdv.npdv, it.pdv.productos.length, it.pdv.mas, it.pdv.productos[0]], [p.npdv, 5, 2, { nombre: 'Bolso trabajo', cantidad: 1200 }]);
  assert.equal((await call('GET', '/notificaciones')).data.items.find((x) => x.record_id === p.id).pdv, undefined);
  como = null;
  // El que se entrega liso lo dice al lado de la cantidad (sinLogo.ts).
  const c = filas(`SELECT COALESCE(codigo, nombre) AS clave, nombre FROM produccion WHERE record_id = ${p.id} AND es_pdv = 0 AND nombre LIKE 'Bolso trabajo%'`)[0];
  assert.equal((await call('PUT', `/records/order/${p.id}/sin-logo`, { producto: c.clave, producto_nombre: c.nombre, sin_logo: true })).status, 200);
  como = vende.email;
  assert.deepEqual((await call('GET', '/notificaciones?productos=1')).data.items.find((x) => x.record_id === p.id).pdv.productos[0], { nombre: 'Bolso trabajo', cantidad: 1200, nota: 'va sin logo' });
  como = null;
});

// Un mail a alguien de Formas sale por avisos.ts, que pone el PDV y sus productos. El que se manda por otro lado se suma acá con
// el motivo; si le llega a una comercial y nombra un PDV, tiene que usar bloquePdv (pdvMail.ts).
test('ningún mail nuevo se manda por otro lado sin decirlo', () => {
  const OTROS = {
    'avisos.ts': 'los avisos y el resumen de tareas: con bloquePdv',
    'charlas.ts': 'el resumen de la charla, a la gerencia: habla de negocios',
    'bandejaMail.ts': 'lo que cada uno le manda a un cliente, después de verlo', 'campanas.ts': 'campañas de marketing', 'secuencias.ts': 'secuencias, a contactos',
    'mailImpresor.ts': 'al impresor', 'bocetosCliente.ts': 'bocetos, al cliente', 'bocetosClaude.ts': 'bocetos, a quien elija la persona',
  };
  const mandan = FUENTES.filter(({ s }) => /mandarPorGmail\(|users\/me\/messages\/send/.test(s)).map(({ f }) => f).sort();
  assert.deepEqual(mandan, Object.keys(OTROS).sort());
});
