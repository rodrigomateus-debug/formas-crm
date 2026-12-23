// Los bocetos desde Claude (src/worker/bocetosClaude.ts, bocetosMcp.ts): buscarlos, verlos, bajarlos con un link que vence y
// mandarlos por mail o a la conversación, con los permisos de la pantalla. Contra un Google simulado: no sale ningún mail real.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { googleFalso } from './google-falso.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, como) {
  const form = body instanceof FormData;
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined || form ? {} : { 'content-type': 'application/json' }), ...(como ? { 'x-dev-user': como } : {}) },
    body: form ? body : body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const usuario = async (n, extra) => (await call('POST', '/users', { email: `${n}.bc.${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', ...extra })).data;
const claudeDe = async (u) => {
  const { token } = (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data;
  const mcp = async (method, params) => (await (await fetch(`${CRM}/mcp/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
  const usar = (name, args = {}) => mcp('tools/call', { name, arguments: args });
  usar.lista = async () => (await mcp('tools/list', {})).tools.map((t) => t.name);
  return usar;
};
const datos = (r) => { assert.equal(r.isError, undefined, r.content?.[0]?.text); return r.structuredContent ?? JSON.parse(r.content.find((c) => c.type === 'text').text); };
const error = (r) => { assert.equal(r.isError, true, JSON.stringify(r)); return r.content[0].text; };
const PDF = Buffer.from(`%PDF-1.4\n% ${RUN}\n%%EOF`);
const subir = async (tipo, id, nombre, producto, contenido = PDF, mime = 'application/pdf') => {
  const fd = new FormData();
  fd.append('archivo', new File([contenido], nombre, { type: mime }));
  fd.append('producto_nombre', producto);
  const r = await call('POST', `/records/${tipo}/${id}/bocetos`, fd);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
let g;
before(async () => { g = await googleFalso(); });
after(async () => { await g.cerrar(); });

test('bocetos desde Claude: buscar, ver, bajar y mandar con los permisos de la pantalla', async (t) => {
  if (!(await call('GET', '/integrations/bocetos')).data.cuenta_de_servicio) { t.skip('wrangler dev sin GOOGLE_SA_JSON de prueba (node test/gmail-dev-vars.mjs)'); return; }
  await call('PUT', '/integrations/bocetos', { carpeta: 'https://drive.google.com/drive/folders/0ARaizDeBocetos123', usuario: 'rodrigo.mateus@formaspublicitarias.com' });
  const vera = await usuario('vera', { profile: 'comercial' }), otra = await usuario('otra', { profile: 'comercial' });
  const marta = await usuario('marta', { perfiles: ['marketing'] }), depo = await usuario('depo', { perfiles: ['deposito'] });
  const mira = await usuario('mira', { role: 'viewer', profile: 'comercial' });
  assert.equal((await call('PATCH', `/users/${mira.id}`, { ve: 'todos' })).status, 200);
  const emp = (await call('POST', '/records/company', { props: { name: `Ñandú Cañón ${RUN}` } })).data;
  const npdv = String(84000 + Math.floor(Math.random() * 900));
  const ped = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${npdv} · ${RUN}`, pdv_finnegans: npdv, owner_id: vera.id }, associations: [emp.id] })).data;
  const neg = (await call('POST', '/records/deal', { props: { dealname: `Ajeno ${RUN}`, owner_id: otra.id }, associations: [] })).data;
  const taza = await subir('order', ped.id, `Boceto ${RUN} tazón.pdf`, 'Tazón Roma');
  const gorro = await subir('order', ped.id, `Boceto ${RUN} gorro.png`, 'Gorro Mesh', Buffer.from([0x89, 0x50, 0x4e, 0x47]), 'image/png');
  const ajeno = await subir('deal', neg.id, `Boceto ${RUN} ajeno.pdf`, 'Tazón Roma');
  const [deVera, deMarta, deDepo, deMira] = [await claudeDe(vera), await claudeDe(marta), await claudeDe(depo), await claudeDe(mira)];
  const admin = await claudeDe({ ...(await call('GET', '/me')).data, name: 'admin' });
  const buscar = async (usar, args) => datos(await usar('bocetos_buscar', args)).bocetos.map((b) => b.clave);

  // Buscar: por cliente sin tildes, PDV, producto y archivo, juntos; solo lo que ve.
  assert.deepEqual(await buscar(deVera, { q: `nandu canon ${RUN}` }), [`boceto:${gorro.id}`, `boceto:${taza.id}`], 'del más nuevo al más viejo');
  assert.deepEqual(await buscar(deVera, { q: `${npdv} TAZON` }), [`boceto:${taza.id}`]);
  assert.deepEqual(await buscar(deVera, { q: `${RUN} ajeno` }), [], 'el de otra comercial no aparece');
  assert.deepEqual(await buscar(admin, { q: `${RUN} ajeno` }), [`boceto:${ajeno.id}`]);
  const uno = datos(await deVera('bocetos_buscar', { q: `${npdv} gorro` })).bocetos[0];
  assert.deepEqual([uno.pdv, uno.cliente, uno.de.id, uno.producto], [npdv, `Ñandú Cañón ${RUN}`, ped.id, 'Gorro Mesh']);
  assert.equal(datos(await deVera('bocetos_buscar', { q: RUN, limite: 1 })).hay_mas, true);
  assert.match(error(await deVera('bocetos_buscar', { q: ' % ' })), /qué buscar/);

  // Ver y bajar: vista previa que entra en la respuesta y el archivo original, por el link.
  const visto = await deVera('boceto_archivo', { clave: `boceto:${taza.id}` });
  assert.deepEqual([visto.content[0].type, visto.content[0].mimeType, visto.structuredContent], ['image', 'image/png', undefined]);
  const { link } = datos(visto);
  const baja = await fetch(link);
  assert.equal(baja.status, 200);
  assert.equal(Buffer.compare(Buffer.from(await baja.arrayBuffer()), PDF), 0, 'el mismo archivo');
  assert.match(baja.headers.get('content-disposition'), /^attachment/);
  assert.match(baja.headers.get('cache-control'), /no-store/);
  // Si la vista previa grande no entra, va una más chica.
  g.drive.pesoMiniatura = 200_000; g.drive.miniaturas.length = 0;
  assert.equal((await deVera('boceto_archivo', { clave: `boceto:${taza.id}` })).content[0].data.length < 1000, true);
  assert.deepEqual(g.drive.miniaturas, [1000, 600]);

  // El link no sirve para otro archivo, ni cambiado, ni vencido, ni con la clave de sesión, ni si ya no ve el pedido.
  const firmado = link.split('/').pop(), [cuerpo, firma] = firmado.split('.');
  const abrir = async (f) => (await fetch(`${CRM}/mcp/archivo/${f}`)).status;
  const b64 = (x) => Buffer.from(JSON.stringify(x)).toString('base64url');
  const contenido = JSON.parse(Buffer.from(cuerpo, 'base64url'));
  assert.equal(await abrir(`${b64({ ...contenido, k: `boceto:${ajeno.id}` })}.${firma}`), 404, 'otro archivo con la misma firma');
  const secreto = /^SESSION_SECRET=(.*)$/m.exec(readFileSync(new URL('../.dev.vars', import.meta.url), 'utf8'))?.[1].replace(/^"|"$/g, '');
  const firmar = (clave, x) => { const c = b64(x); return `${c}.${createHmac('sha256', clave).update(c).digest('base64url')}`; };
  assert.equal(await abrir(firmar(`archivo-claude:${secreto}`, contenido)), 200, 'la firma de esta prueba es la del Hub');
  assert.equal(await abrir(firmar(`archivo-claude:${secreto}`, { ...contenido, exp: Date.now() - 1000 })), 404, 'vencido');
  assert.equal(await abrir(firmar(secreto, contenido)), 404, 'firmado como sesión');
  assert.equal(await abrir(firmar(`archivo-claude:${secreto}`, { ...contenido, k: `boceto:${ajeno.id}` })), 403, 'aunque esté firmado, mira el permiso');

  // Permisos: el mismo «no» que en la pantalla.
  const pantalla = await call('GET', `/bocetos/${ajeno.id}/archivo`, undefined, vera.email);
  assert.equal(pantalla.status, 403);
  assert.equal(error(await deVera('boceto_archivo', { clave: `boceto:${ajeno.id}` })), `Error: ${pantalla.data.error}`);
  assert.match(error(await deVera('boceto_archivo', { clave: '../users' })), /no es un archivo/);
  assert.ok(!(await deMarta.lista()).some((n) => /^bocetos?_(buscar|archivo|mandar)$/.test(n)));
  assert.match(error(await deMarta('bocetos_buscar', { q: RUN })), /no está en tu perfil/);
  assert.deepEqual((await deDepo.lista()).filter((n) => !n.startsWith('deposito_')), []);
  assert.equal((await deDepo('deposito_boceto', { id: taza.id })).isError, true, 'ese pedido no pasa por la mesa');
  assert.equal(datos(await deMira('bocetos_buscar', { q: `${npdv} gorro` })).bocetos.length, 1);

  // Mandar: sin confirmar no sale nada.
  const mail = { archivos: [`boceto:${taza.id}`, `boceto:${gorro.id}`], para: ['Cliente@Ejemplo.com'], cc: ['copia@ejemplo.com'], asunto: `Bocetos ${RUN}`, texto: 'Hola, <van> los bocetos.\nGracias' };
  assert.equal(error(await deMira('boceto_mandar', { ...mail, mandar: true })), 'Error: El usuario del token es de solo lectura.');
  const bor = datos(await deVera('boceto_mandar', mail));
  assert.deepEqual([bor.enviado, bor.borrador.desde, bor.borrador.para, bor.borrador.adjuntos.length], [false, vera.email, ['cliente@ejemplo.com'], 2]);
  assert.match(error(await deVera('boceto_mandar', { ...mail, para: [] })), /para quién/);
  assert.match(error(await deVera('boceto_mandar', { ...mail, para: ['a@b.com\r\nBcc: x@y.com'] })), /no es un mail/);
  assert.equal((await deVera('boceto_mandar', { ...mail, archivos: [`boceto:${ajeno.id}`], mandar: true })).isError, true);
  assert.equal(g.gmail.mails.length, 0);

  // Confirmado: desde su casilla, con los archivos, una sola vez y anotado en el pedido.
  assert.equal(datos(await deVera('boceto_mandar', { ...mail, mandar: true })).enviado, true);
  assert.equal(datos(await deVera('boceto_mandar', { ...mail, mandar: true })).ya_estaba, true);
  assert.equal(g.gmail.mails.length, 1, 'repetir la llamada no lo manda dos veces');
  const { de, crudo } = g.gmail.mails[0];
  assert.equal(de, vera.email);
  assert.match(crudo, /To: <cliente@ejemplo\.com>\r\nCc: <copia@ejemplo\.com>\r\nMessage-ID: </);
  assert.ok(crudo.replace(/\r\n/g, '').includes(PDF.toString('base64')), 'el PDF va adjunto');
  assert.equal(crudo.match(/Content-Disposition: attachment/g).length, 2);
  const linea = (await call('GET', `/records/order/${ped.id}/timeline?types=email`)).data;
  const anotado = (linea.activities ?? linea).filter((a) => a.subject === mail.asunto);
  assert.equal(anotado.length, 1, JSON.stringify(linea).slice(0, 400));
  assert.match(anotado[0].body, /Adjuntos: .*tazón\.pdf/);
  assert.equal(datos(await deVera('boceto_mandar', { ...mail, mandar: true, otra_vez: true })).enviado, true);
  assert.equal(g.gmail.mails.length, 2);
  // Si Gmail lo rechaza, no salió y se puede repetir; si no contesta bien, avisa la duda y no insiste.
  g.gmail.falla = 400;
  assert.match(error(await deVera('boceto_mandar', { ...mail, asunto: `Falla ${RUN}`, mandar: true })), /no salió/);
  g.gmail.falla = 500;
  assert.match(error(await deVera('boceto_mandar', { ...mail, asunto: `Falla ${RUN}`, mandar: true })), /no confirmó/);
  g.gmail.falla = null;
  assert.match(error(await deVera('boceto_mandar', { ...mail, asunto: `Falla ${RUN}`, mandar: true })), /no confirmó/);
  assert.equal(g.gmail.mails.length, 2);

  // A la conversación del mismo pedido.
  datos(await deVera('usar_de_antes', { id: ped.id, clave: `boceto:${taza.id}` }));
  const conv = JSON.stringify((await call('GET', `/records/order/${ped.id}/conversacion`)).data);
  assert.ok(conv.includes('Boceto de este pedido.') && conv.includes('tazón.pdf'));
  assert.equal((await deVera('usar_de_antes', { id: ped.id, clave: `boceto:${ajeno.id}` })).isError, true, 'el de otro registro que no ve, no');
});
