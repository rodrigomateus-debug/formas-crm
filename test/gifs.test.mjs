// GIFs y stickers en los chats (src/worker/gifs.ts): la búsqueda pasa por el Worker (la clave de GIPHY no sale de ahí),
// y un GIF se manda como un mensaje con la marca [gif:AxB](url), que en la bandeja y la campanita se lee «GIF».
// GIPHY simulado en el puerto 8797 (GIPHY_API_URL de .dev.vars.example).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}

const llamadas = [];
let giphy;
const item = (id) => ({ id, title: `Gracias ${id} GIF by Alguien`, images: {
  fixed_height: { url: `https://media2.giphy.com/media/${id}/200.gif?cid=abc&rid=200.gif`, width: '300', height: '200' },
  fixed_width_small: { url: `https://media2.giphy.com/media/${id}/100w.gif?cid=abc`, webp: `https://media2.giphy.com/media/${id}/100w.webp?cid=abc`, width: '100', height: '67' },
} });
before(async () => {
  giphy = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    llamadas.push({ path: u.pathname, params: Object.fromEntries(u.searchParams) });
    res.setHeader('content-type', 'application/json');
    if (u.searchParams.get('api_key') !== 'prueba') { res.statusCode = 403; return res.end('{}'); }
    if (!/^\/giphy\/v1\/(gifs|stickers)\/(search|trending)$/.test(u.pathname)) { res.statusCode = 404; return res.end('{}'); }
    // Uno con una URL que no es de GIPHY: no se devuelve.
    res.end(JSON.stringify({ data: [item('a1'), item('b2'), { id: 'malo', images: { fixed_height: { url: 'https://otro.com/x.gif' } } }],
      pagination: { total_count: 100, count: 3, offset: Number(u.searchParams.get('offset')) } }));
  });
  await new Promise((r) => giphy.listen(8797, r));
});
after(() => giphy?.close());

test('GIFs y stickers: búsqueda por el Worker y mensaje con GIF', async (t) => {
  const r = await call('GET', '/gifs?tipo=gif&q=gracias');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  if (!r.data.configurado) { t.skip('wrangler dev sin GIPHY_API_KEY de prueba (ver .dev.vars.example)'); return; }
  const busca = llamadas.at(-1);
  assert.equal(busca.path, '/giphy/v1/gifs/search');
  assert.equal(busca.params.q, 'gracias');
  assert.equal(r.data.items.length, 2, 'la que no es de GIPHY no se devuelve');
  assert.deepEqual(r.data.items[0], { id: 'a1', url: 'https://media2.giphy.com/media/a1/200.gif', preview: 'https://media2.giphy.com/media/a1/100w.webp',
    ancho: 300, alto: 200, titulo: 'Gracias a1' });
  assert.equal(r.data.siguiente, '3');

  // Sin texto: los del momento; stickers por su ruta.
  await call('GET', '/gifs?tipo=sticker&pos=24');
  assert.equal(llamadas.at(-1).path, '/giphy/v1/stickers/trending');
  assert.equal(llamadas.at(-1).params.offset, '24');

  // Se manda como mensaje y en la bandeja se lee «GIF».
  const yo = (await call('GET', '/meta')).data.me;
  const ceci = (await call('POST', '/users', { email: `ceci.gif.${RUN}@formas.ar`, name: `Ceci Gif ${RUN}`, profile: 'produccion', role: 'member' })).data;
  const tok = (await call('POST', '/tokens', { name: `Ceci Gif ${RUN}`, source: 'api', user_id: ceci.id })).data.token;
  const pedido = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${RUN} · GIFs`, owner_id: yo.id } })).data;
  const body = `[gif:300x200](${r.data.items[0].url})`;
  const m = await call('POST', `/records/order/${pedido.id}/conversacion`, { body }, { authorization: `Bearer ${tok}` });
  assert.equal(m.status, 201, JSON.stringify(m.data));
  assert.equal(m.data.body, body);
  const mia = (await call('GET', '/conversaciones?no_leidas=1')).data.conversaciones.find((c) => c.record_id === pedido.id);
  assert.equal(mia?.ultimo.body, '🎞️ GIF');
});
