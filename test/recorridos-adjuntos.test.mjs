// Fotos y archivos de los encargos (encargoAdjuntos.ts, idea de Lara del Buzón de ideas): se suman con un formulario (la
// pantalla) o con base64 (el conector, recorridos_adjuntar), se ven en el encargo, en la lista, en el Cronograma y en la
// app del chofer, y tienen los mismos permisos que el encargo: lo cambia quien lo pidió mientras no está hecho y Logística
// siempre; otra vendedora no lo ve; «Solo mira» no suma nada. Se mira el contenido, no solo el nombre del archivo.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const BASE = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const N = (parseInt(RUN.slice(-5), 36) % 8000) + 1000;
const HOY = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const dia = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
// Una imagen PNG de 1×1 de verdad (la firma del archivo es lo que mira el Hub).
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const png = () => Uint8Array.from(Buffer.from(PNG, 'base64'));

async function api(method, path, body, user) {
  const res = await fetch(`${BASE}/api${path}`, {
    method, headers: { ...(body === undefined || body instanceof FormData ? {} : { 'content-type': 'application/json' }), ...(user ? { 'x-dev-user': user } : {}) },
    body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
  });
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, type, data: type.includes('json') ? await res.json() : await res.text() };
}
const subir = (id, bytes, nombre, tipo, user) => {
  const fd = new FormData();
  fd.append('archivo', new Blob([bytes], { type: tipo }), nombre);
  fd.append('ancho', '1'); fd.append('alto', '1');
  return api('POST', `/recorridos/encargos/${id}/adjuntos`, fd, user);
};
const mcp = async (tok, name, args) => (await (await fetch(`${BASE}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;

test('encargos: fotos y archivos en la pantalla, el Cronograma, el chofer y el conector, con los permisos del encargo', async () => {
  const usuario = async (nombre, extra) => (await api('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
  const vera = await usuario('vera-adj', { profile: 'comercial' });
  const wanda = await usuario('wanda-adj', { profile: 'comercial' });
  const lola = await usuario('lola-adj', { profile: 'logistica' });
  const mira = await usuario('mira-adj', { profile: 'logistica', role: 'viewer' });
  assert.ok(vera.id && wanda.id && lola.id && mira.id);

  // Vera pide un encargo para hoy (sin nada adjunto: la lista no trae el campo).
  let r = await api('POST', '/recorridos/encargos', { fecha: HOY, destino: { nombre: `Imprenta Adj ${RUN}`, direccion: `Av. Prueba ${N}, CABA` },
    retirar: [{ cant: 2, que: 'Cajas de muestras' }] }, vera.email);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const enc = r.data;
  assert.equal(enc.adjuntos, undefined);

  // Desde la pantalla: una foto. Vuelve con la miniatura (imagen) y la url del Hub.
  r = await subir(enc.id, png(), 'caja.png', 'image/png', vera.email);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const foto = r.data.adjunto;
  assert.deepEqual([foto.nombre, foto.mime, foto.imagen, foto.ancho, foto.url], ['caja.png', 'image/png', true, 1, `/api/recorridos/encargos/adjuntos/${foto.id}`]);
  // Un PDF que dice ser .pdf pero es texto: no pasa. Un .exe, tampoco. Uno vacío, tampoco.
  assert.equal((await subir(enc.id, new TextEncoder().encode('hola'), 'oc.pdf', 'application/pdf', vera.email)).status, 415);
  assert.equal((await subir(enc.id, new TextEncoder().encode('MZ'), 'programa.exe', 'application/octet-stream', vera.email)).status, 415);
  assert.equal((await subir(enc.id, new Uint8Array(), 'nada.png', 'image/png', vera.email)).status, 400);
  // Una planilla va por la extensión y se descarga.
  r = await subir(enc.id, new TextEncoder().encode('a,b\n1,2\n'), 'lista.csv', 'text/csv', vera.email);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const planilla = r.data.adjunto;
  assert.equal(planilla.imagen, false);

  // Se ve en el encargo y en la lista.
  assert.deepEqual((await api('GET', `/recorridos/encargos/${enc.id}`, undefined, vera.email)).data.adjuntos.map((a) => a.nombre), ['caja.png', 'lista.csv']);
  const lista = (await api('GET', `/recorridos/encargos?desde=${HOY}&hasta=${HOY}`, undefined, vera.email)).data.encargos;
  assert.equal(lista.find((e) => e.id === enc.id).adjuntos.length, 2);
  // El archivo: la foto se abre, la planilla se descarga.
  r = await api('GET', foto.url.replace('/api', ''), undefined, vera.email);
  assert.equal(r.status, 200);
  assert.equal(r.type, 'image/png');
  const res = await fetch(`${BASE}${planilla.url}`, { headers: { 'x-dev-user': vera.email } });
  assert.match(res.headers.get('content-disposition') ?? '', /^attachment/);

  // Otra vendedora no lo ve ni le suma nada; «Solo mira», tampoco suma.
  assert.equal((await api('GET', foto.url.replace('/api', ''), undefined, wanda.email)).status, 403);
  assert.equal((await subir(enc.id, png(), 'otra.png', 'image/png', wanda.email)).status, 403);
  assert.equal((await subir(enc.id, png(), 'otra.png', 'image/png', mira.email)).status, 403);
  assert.equal((await api('DELETE', `/recorridos/encargos/adjuntos/${foto.id}`, undefined, wanda.email)).status, 403);

  // Logística suma otra: a Vera le llega el aviso.
  r = await subir(enc.id, png(), 'porton.png', 'image/png', lola.email);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const porton = r.data.adjunto;
  const notifs = (await api('GET', '/notificaciones', undefined, vera.email)).data.items;
  assert.ok(notifs.some((n) => n.kind === 'encargo' && n.encargo_id === enc.id && /sumó una foto/.test(n.texto)), JSON.stringify(notifs.slice(0, 3)));

  // En el Cronograma (las miniaturas de la tarjeta) y en la ruta del día.
  const semana = (await api('GET', `/cronograma?desde=${HOY}&hasta=${HOY}`, undefined, lola.email)).data;
  assert.equal(semana.encargos.find((e) => e.id === enc.id).adjuntos.length, 3);
  const ruta = (await api('GET', `/cronograma/ruta?fecha=${HOY}`, undefined, lola.email)).data;
  const parada = ruta.paradas.find((p) => (p.encargos ?? []).some((e) => e.id === enc.id));
  assert.ok(parada, 'el encargo está en la ruta de hoy');
  assert.equal(parada.encargos.find((e) => e.id === enc.id).adjuntos.length, 3);

  // La app del chofer: los ve en la parada y los abre con su link.
  const nombreChofer = `Chofer Adj ${RUN}`;
  const ch = (await api('POST', '/choferes', { name: nombreChofer })).data;
  assert.ok(ch.token, JSON.stringify(ch));
  assert.equal((await api('PUT', '/cronograma/ruta', { fecha: HOY, rutas: [{ chofer: nombreChofer, base: 'roca', salida: 510, orden: [parada.clave] }] })).status, 200);
  const chofer = (ruta2) => fetch(`${BASE}/hooks/chofer/api${ruta2}`, { headers: { authorization: `Bearer ${ch.token}` } });
  const rc = await (await chofer('/ruta')).json();
  const ec = rc.recorridos.flatMap((x) => x.paradas).flatMap((p) => p.encargos ?? []).find((e) => e.id === enc.id);
  assert.deepEqual(ec.adjuntos.map((a) => [a.nombre, a.imagen]), [['caja.png', true], ['lista.csv', false], ['porton.png', true]]);
  assert.equal(ec.adjuntos[0].url, undefined, 'sin la url del Hub (la app usa la suya)');
  const fc = await chofer(`/encargos/adjuntos/${foto.id}`);
  assert.equal(fc.status, 200);
  assert.equal(fc.headers.get('content-type'), 'image/png');
  // Sin el link, no; y un encargo de otro día, tampoco.
  assert.equal((await fetch(`${BASE}/hooks/chofer/api/encargos/adjuntos/${foto.id}`)).status, 401);
  r = await api('POST', '/recorridos/encargos', { fecha: dia(HOY, 20), destino: { nombre: `Otro Adj ${RUN}`, direccion: `Calle Falsa ${N}, CABA` }, notas: 'Llevar sobre' }, vera.email);
  const lejos = (await subir(r.data.id, png(), 'lejos.png', 'image/png', vera.email)).data.adjunto;
  assert.equal((await chofer(`/encargos/adjuntos/${lejos.id}`)).status, 404);
  // Un token del Hub no sirve en la ruta del chofer (y al revés).
  assert.equal((await fetch(`${BASE}/api${foto.url.replace('/api', '')}`, { headers: { authorization: `Bearer ${ch.token}` } })).status, 403);

  // Desde el conector, con los mismos permisos: Vera suma con base64 y saca; Wanda no puede.
  const tokVera = (await api('POST', '/tokens', { name: `MCP ${vera.name}`, source: 'mcp', user_id: vera.id })).data.token;
  const tokWanda = (await api('POST', '/tokens', { name: `MCP ${wanda.name}`, source: 'mcp', user_id: wanda.id })).data.token;
  let m = await mcp(tokVera, 'recorridos_adjuntar', { id: enc.id, base64: `data:image/png;base64,${PNG}`, nombre: 'desde-claude.png' });
  assert.ok(!m.isError, JSON.stringify(m));
  const deClaude = JSON.parse(m.content[0].text).adjunto;
  assert.equal(deClaude.nombre, 'desde-claude.png');
  m = await mcp(tokVera, 'recorridos_encargos', { id: enc.id });
  assert.equal(JSON.parse(m.content[0].text).adjuntos.length, 4, 'recorridos_encargos trae los adjuntos');
  m = await mcp(tokWanda, 'recorridos_adjuntar', { id: enc.id, base64: PNG, nombre: 'x.png' });
  assert.ok(m.isError, 'otra vendedora no suma');
  m = await mcp(tokVera, 'recorridos_adjuntar', { quitar: deClaude.id });
  assert.ok(!m.isError, JSON.stringify(m));
  assert.equal(JSON.parse(m.content[0].text).adjuntos.length, 3);

  // Quien lo pidió saca uno; hecho, ya no toca nada (Logística, sí).
  assert.equal((await api('DELETE', `/recorridos/encargos/adjuntos/${planilla.id}`, undefined, vera.email)).status, 200);
  assert.equal((await api('PATCH', `/recorridos/encargos/${enc.id}`, { estado: 'hecho' }, lola.email)).status, 200);
  assert.equal((await subir(enc.id, png(), 'tarde.png', 'image/png', vera.email)).status, 400);
  assert.equal((await api('DELETE', `/recorridos/encargos/adjuntos/${porton.id}`, undefined, vera.email)).status, 400);
  assert.equal((await api('DELETE', `/recorridos/encargos/adjuntos/${porton.id}`, undefined, lola.email)).status, 200);
  assert.equal((await api('GET', porton.url.replace('/api', ''), undefined, lola.email)).status, 404, 'el archivo sacado ya no está');
});
