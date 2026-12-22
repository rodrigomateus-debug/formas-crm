// El filtro «cada uno ve lo suyo» de las fichas (alcance.ts, assertVisible) tiene que valer SIEMPRE, también cuando la
// dirección trae algo de más al final del id (un carácter extra o un salto de línea codificado). Antes, un id así hacía
// que el middleware no reconociera el registro y la ficha se devolviera sin pasar por el filtro. Estas pruebas cubren la
// ficha, el historial, la línea de tiempo y los archivos, para que no vuelva.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = `af${Date.now().toString(36)}`;

async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}

test('el id con un carácter de más al final no saltea el filtro de permisos', async () => {
  const uno = (await call('POST', '/users', { email: `af-uno.${RUN}@formas.ar`, name: `AF Uno ${RUN}`, profile: 'comercial', role: 'member' })).data;
  const dos = (await call('POST', '/users', { email: `af-dos.${RUN}@formas.ar`, name: `AF Dos ${RUN}`, profile: 'comercial', role: 'member' })).data;
  const mkt = (await call('POST', '/users', { email: `af-mkt.${RUN}@formas.ar`, name: `AF Mkt ${RUN}`, profile: 'marketing', role: 'member' })).data;
  const UNO = { 'x-dev-user': uno.email };
  const MKT = { 'x-dev-user': mkt.email };

  // Registros de «dos», que «uno» no debería poder ver.
  const crear = async (type, props, assoc) => {
    const r = await call('POST', `/records/${type}`, { props: type === 'contact' ? { origen_del_contacto: 'Linkedin', ...props } : props, associations: assoc }, { 'x-dev-user': dos.email });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  const contacto = await crear('contact', { firstname: 'Ajeno', lastname: `AF ${RUN}`, email: `ajeno.${RUN}@cliente.com`, owner_id: dos.id });
  const empresa = await crear('company', { name: `Empresa AF ${RUN}`, domain: `af-${RUN}.com`, owner_id: dos.id });
  const negocio = await crear('deal', { dealname: `Negocio AF ${RUN}`, pipeline: 'default', dealstage: 'appointmentscheduled', owner_id: dos.id, amount: 123456 });
  const pedido = await crear('order', { hs_order_name: `Pedido AF ${RUN}`, owner_id: dos.id });

  // Direcciones «con algo de más al final del id» que antes salteaban el filtro.
  const sufijos = ['%0a', '%0d', '%09', ' ', '%20'];

  // Ficha de contacto, empresa y negocio: de otra comercial, nunca se abren.
  for (const [type, rec] of [['contact', contacto], ['company', empresa], ['deal', negocio]]) {
    const normal = await call('GET', `/records/${type}/${rec.id}`, undefined, UNO);
    assert.equal(normal.status, 403, `${type} normal debería dar 403`);
    for (const s of sufijos) {
      const r = await call('GET', `/records/${type}/${rec.id}${s}`, undefined, UNO);
      assert.equal(r.status, 403, `${type} con sufijo ${JSON.stringify(s)} debería dar 403 (no devolver la ficha)`);
      assert.ok(!(r.data && r.data.record), `${type} con sufijo ${JSON.stringify(s)} no debe devolver la ficha`);
    }
  }

  // Historial, línea de tiempo y archivos del contacto ajeno: tampoco con un sufijo.
  for (const sub of ['history', 'timeline', 'files']) {
    const normal = await call('GET', `/records/contact/${contacto.id}/${sub}`, undefined, UNO);
    assert.equal(normal.status, 403, `${sub} normal debería dar 403`);
    for (const s of sufijos) {
      const r = await call('GET', `/records/contact/${contacto.id}${s}/${sub}`, undefined, UNO);
      assert.equal(r.status, 403, `${sub} con sufijo ${JSON.stringify(s)} debería dar 403`);
    }
  }

  // Marketing no ve pedidos: tampoco con un sufijo en el id.
  const pedNormal = await call('GET', `/records/order/${pedido.id}`, undefined, MKT);
  assert.equal(pedNormal.status, 403, 'Marketing no ve pedidos (normal)');
  for (const s of sufijos) {
    const r = await call('GET', `/records/order/${pedido.id}${s}`, undefined, MKT);
    assert.equal(r.status, 403, `Marketing no ve el pedido con sufijo ${JSON.stringify(s)}`);
  }

  // El dueño sí abre su ficha con normalidad (el filtro no rompe el caso bueno).
  const propio = await call('GET', `/records/contact/${contacto.id}`, undefined, { 'x-dev-user': dos.email });
  assert.equal(propio.status, 200, 'el dueño abre su ficha');
});
