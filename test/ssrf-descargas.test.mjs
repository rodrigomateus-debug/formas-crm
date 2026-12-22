// Las subidas por dirección (foto de Producción, adjunto de encargo, imagen de marketing) solo bajan direcciones https
// públicas: una dirección interna o privada (localhost, rangos privados, metadatos de la nube) se rechaza antes de pedirla.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
async function post(path, body) {
  const res = await fetch(`${CRM}/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const t = await res.text(); let d = null; try { d = t ? JSON.parse(t) : null; } catch { d = t; }
  return { status: res.status, data: d };
}

test('la foto por URL rechaza direcciones internas/privadas', async () => {
  const internas = [
    'https://127.0.0.1/x.png', 'https://10.0.0.5/x.png', 'https://192.168.1.10/x.png',
    'https://169.254.169.254/latest/meta-data/', 'https://localhost/x.png', 'https://[::1]/x.png',
    'https://172.16.0.1/x.png',
  ];
  for (const url of internas) {
    const r = await post('/produccion/tarea-de-prueba/foto', { url });
    assert.equal(r.status, 400, `${url} debería dar 400`);
    const msg = JSON.stringify(r.data);
    assert.ok(/interna|no se puede bajar|https/i.test(msg), `${url}: el error debería ser de dirección rechazada, no otro (${msg})`);
  }
});

test('la foto por URL exige https', async () => {
  const r = await post('/produccion/tarea-de-prueba/foto', { url: 'http://ejemplo.com/x.png' });
  assert.equal(r.status, 400);
});

test('el camino base64 sigue funcionando (no se rompió lo bueno)', async () => {
  // 1x1 PNG transparente
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  const r = await post('/produccion/tarea-de-prueba/foto', { base64: png });
  // La imagen es válida: el rechazo (si lo hay) ya no es por la imagen sino porque la tarea de prueba no existe.
  const msg = JSON.stringify(r.data);
  assert.ok(!/interna|no se puede bajar|base64 .* no es válido/i.test(msg), `el base64 válido no debería rechazarse por la imagen (${r.status} ${msg})`);
});
