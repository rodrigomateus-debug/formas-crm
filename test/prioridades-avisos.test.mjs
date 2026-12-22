// Prioridades: avisos que carga el Claude de cada uno (src/worker/bandejaAvisos.ts): privados para su dueño, sin repetir,
// con posponer, listo y «no me interesa», y desde el conector. Datos inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const usuario = async (n, extra) => (await call('POST', '/users', { email: `${n}.${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', ...extra })).data;
const como = (u) => ({ 'x-dev-user': u.email });
const mcpDe = async (u) => {
  const tok = (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
  return async (name, args = {}) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
};
const hoy = new Date().toISOString();

test('prioridades: avisos de tu Claude, privados, sin repetir, con posponer, listo y no me interesa', async () => {
  const vera = await usuario('vera-avisos', { profile: 'comercial' });
  const otra = await usuario('otra-avisos', { profile: 'comercial' });
  const admin = await usuario('admin-avisos', { role: 'admin' });
  const mcp = await mcpDe(vera);

  const cargar = await mcp('bandeja_cargar', { items: [
    { origen: 'calendar', clave: `ev-${RUN}`, titulo: `Confirmar la reunión con Acme ${RUN}`, detalle: 'Mañana 10:00, sin confirmar', link: 'https://calendar.google.com/x', vence_at: hoy },
    { origen: 'suscripcion', clave: `sus-${RUN}`, titulo: `Dar de baja el plan de Canva ${RUN}`, detalle: 'Cobra USD 15 el 28/12', recomendacion: 'No se usa hace 3 meses' },
    { origen: 'oportunidad', clave: `op-${RUN}`, titulo: `Cotizarle a Panadería Sur ${RUN}`, deduccion: 'Es la tercera vez que pregunta por tazas',
      recomendacion: 'Mandale la cotización hoy', opciones: ['Crear el negocio', 'Recordármelo el lunes', 'Ignorarlo'] },
  ] });
  assert.ok(!cargar.isError, JSON.stringify(cargar));
  // Cargar de nuevo la misma clave actualiza, no repite.
  assert.equal((await call('POST', '/bandeja/cargar', { items: [{ origen: 'calendar', clave: `ev-${RUN}`, titulo: `Confirmar la reunión con Acme ${RUN}`, detalle: 'Mañana 10:30', link: 'https://calendar.google.com/x', vence_at: hoy }] }, como(vera))).data.actualizados, 1);
  assert.equal((await call('POST', '/bandeja/cargar', { items: [{ origen: 'nada', clave: 'x', titulo: 'x' }] }, como(vera))).status, 400);
  assert.equal((await call('POST', '/bandeja/cargar', { items: [{ origen: 'mail', clave: 'x', titulo: 'x', link: 'javascript:alert(1)' }] }, como(vera))).status, 400);

  let b = (await call('GET', '/bandeja', undefined, como(vera))).data;
  const mios = b.items.filter((i) => i.tipo === 'aviso' && i.titulo.includes(RUN));
  assert.equal(mios.length, 3);
  const reunion = mios.find((i) => i.origen === 'Calendar');
  assert.equal(reunion.detalle, 'Mañana 10:30');
  assert.equal(reunion.semaforo, 'rojo');
  assert.equal(reunion.recomendada, 'claude', 'lo recomendado es delegárselo a Claude');
  const baja = mios.find((i) => i.origen === 'Suscripción');
  assert.equal(baja.semaforo, 'amarillo');
  assert.deepEqual(baja.acciones.map((a) => a.clave), ['claude', 'hecho', 'posponer', 'descartar']);

  const op = mios.find((i) => i.origen === 'Oportunidad');
  assert.equal(op.deduccion, 'Es la tercera vez que pregunta por tazas');
  assert.equal(op.recomendada, 'elegir');
  assert.deepEqual(op.acciones.map((a) => [a.clave, a.opcion ?? null]), [['elegir', 0], ['elegir', 1], ['elegir', 2], ['posponer', null], ['descartar', null]]);
  // Quién hace cada opción, para el ícono del botón: su Claude, salvo «Ignorarlo», que es dejarlo como está.
  assert.deepEqual(op.acciones.filter((a) => a.clave === 'elegir').map((a) => a.hace), ['claude', 'claude', 'nada']);
  assert.equal((await call('POST', '/bandeja/elegir', { clave: op.clave, opcion: 5 }, como(vera))).status, 400);
  assert.equal((await call('POST', '/bandeja/elegir', { clave: op.clave, opcion: 0 }, como(otra))).status, 404);
  assert.equal((await call('POST', '/bandeja/elegir', { clave: op.clave, opcion: 0 }, como(vera))).data.eleccion, 'Crear el negocio');
  // Lo elegido queda en «decididos» para que su Claude lo haga, y sale de la lista.
  let d = (await mcp('bandeja')).content[0].text;
  d = JSON.parse(d);
  assert.ok(d.decididos.some((x) => x.clave === op.clave && x.eleccion === 'Crear el negocio'));
  assert.ok(!d.items.some((i) => i.clave === op.clave));
  assert.ok(!(await mcp('bandeja_resolver', { clave: op.clave })).isError);
  assert.ok(!(await call('GET', '/bandeja', undefined, como(vera))).data.decididos.some((x) => x.clave === op.clave), 'hecho: sale de decididos');

  // Privados: ni otra persona ni un administrador los ven o los tocan.
  for (const u of [otra, admin]) {
    assert.ok(!(await call('GET', '/bandeja', undefined, como(u))).data.items.some((i) => i.titulo.includes(RUN)));
    assert.equal((await call('POST', '/bandeja/resolver', { clave: reunion.clave }, como(u))).status, 404);
  }

  // Posponer lo saca hasta ese día; listo y «no me interesa» lo cierran.
  assert.equal((await call('POST', '/bandeja/posponer', { clave: reunion.clave, hasta: 'manana' }, como(vera))).status, 200);
  assert.equal((await call('POST', '/bandeja/descartar', { clave: baja.clave }, como(vera))).status, 200);
  b = (await call('GET', '/bandeja', undefined, como(vera))).data;
  assert.ok(!b.items.some((i) => i.titulo.includes(RUN)));
  assert.equal((await call('POST', '/bandeja/descartar', { clave: 'tarea:1' }, como(vera))).status, 400);
  assert.ok(!(await mcp('bandeja_resolver', { clave: reunion.clave })).isError, 'listo desde Claude');
});

test('prioridades: «Que lo haga Claude» en avisos y tareas, un pago no se delega y lo resuelto no vuelve', async () => {
  const vera = await usuario('vera-delega', { profile: 'comercial' });
  const mcp = await mcpDe(vera);
  const txt = (r) => JSON.parse(r.content[0].text);
  const r1 = txt(await mcp('bandeja_cargar', { items: [
    { origen: 'mail', clave: `inv-${RUN}`, titulo: `Aceptar la invitación al repo demo ${RUN}`, link: `https://mail.google.com/x/${RUN}` },
    { origen: 'suscripcion', clave: `pago-${RUN}`, titulo: `Pagar el plan de diseño ${RUN}`, link: 'https://mail.google.com/p' },
    { origen: 'suscripcion', clave: `tarj-${RUN}`, titulo: `Actualizar los datos de facturación ${RUN}`, sensible: true },
    { origen: 'calendar', clave: `vieja-${RUN}`, titulo: `Preparar la reunión de ayer ${RUN}`, vence_at: new Date(Date.now() - 30 * 3600_000).toISOString() },
  ] }));
  assert.equal(r1.nuevos, 4);
  let b = (await call('GET', '/bandeja', undefined, como(vera))).data;
  const de = (t) => b.items.find((i) => i.titulo.startsWith(t));
  const inv = de('Aceptar la invitación');
  assert.equal(inv.recomendada, 'claude');
  assert.equal(inv.acciones.find((a) => a.clave === 'claude').etiqueta, 'Que lo haga Claude');
  // Un pago no se delega (su Claude no paga): queda el link para pagar.
  const pago = de('Pagar el plan');
  assert.equal(pago.recomendada, 'abrir');
  assert.ok(!pago.acciones.some((a) => a.clave === 'claude'));
  assert.equal(pago.acciones.find((a) => a.clave === 'abrir').etiqueta, 'Ir a pagar');
  // Lo sensible que no es un pago sí: con una confirmación antes (21/12/2026, Ro: «que facturar no se pueda deshacer no es
  // motivo para mandarme a hacerlo a mano»).
  const tarj = de('Actualizar los datos');
  assert.equal(tarj.recomendada, 'claude');
  assert.ok(tarj.acciones.find((a) => a.clave === 'claude').confirmar);
  assert.equal((await call('POST', '/bandeja/delegar', { clave: pago.clave }, como(vera))).status, 400);
  // La reunión que ya pasó no se muestra.
  assert.equal(de('Preparar la reunión de ayer'), undefined);

  // Delegar: pasa a «decididos» con «Que lo haga Claude» y sale de la lista.
  assert.equal((await call('POST', '/bandeja/delegar', { clave: inv.clave }, como(vera))).status, 200);
  b = (await call('GET', '/bandeja', undefined, como(vera))).data;
  assert.ok(!b.items.some((i) => i.clave === inv.clave));
  assert.ok(b.decididos.some((x) => x.clave === inv.clave && x.eleccion === 'Que lo haga Claude'));
  // Mientras está delegado, o una vez resuelto, no se vuelve a cargar: ni con la misma clave, ni con otra clave del mismo mail o el mismo título.
  const r2 = txt(await mcp('bandeja_cargar', { items: [
    { origen: 'mail', clave: `inv-${RUN}`, titulo: `Aceptar la invitación al repo demo ${RUN}` },
    { origen: 'mail', clave: `inv-otra-${RUN}`, titulo: 'Otro título', link: `https://mail.google.com/x/${RUN}` },
    { origen: 'otro', clave: `inv-3-${RUN}`, titulo: `aceptar la invitación al repo demo ${RUN} ` },
  ] }));
  assert.equal(r2.nuevos, 0);
  assert.deepEqual(r2.ya_resueltos, [`inv-${RUN}`, `inv-otra-${RUN}`, `inv-3-${RUN}`]);
  assert.ok(!(await mcp('bandeja_resolver', { clave: inv.clave })).isError);
  assert.equal(txt(await mcp('bandeja_cargar', { items: [{ origen: 'mail', clave: `inv-${RUN}`, titulo: `Aceptar la invitación al repo demo ${RUN}` }] })).ya_resueltos.length, 1);
  // A propósito sí se reabre (no se pudo hacer, o algo cambió).
  const r3 = txt(await mcp('bandeja_cargar', { items: [{ origen: 'mail', clave: `inv-${RUN}`, titulo: `Aceptar la invitación al repo demo ${RUN}`, deduccion: 'No pude: pide tu contraseña.', reabrir: true }] }));
  assert.equal(r3.actualizados, 1);
  b = (await call('GET', '/bandeja', undefined, como(vera))).data;
  assert.equal(b.items.find((i) => i.clave === inv.clave)?.deduccion, 'No pude: pide tu contraseña.');

  // Una tarea del Hub delegada: no se muestra, aparece en «decididos» y al resolverla se completa la tarea.
  const t = (await call('POST', '/activities', { type: 'task', subject: `Pedir el logo a Ferretería Sur ${RUN}`, owner_id: vera.id, due_at: hoy }, como(vera))).data;
  b = (await call('GET', '/bandeja', undefined, como(vera))).data;
  assert.equal(b.items.find((i) => i.clave === `tarea:${t.id}`).recomendada, 'claude');
  const otra = await usuario('otra-delega', { profile: 'comercial' });
  assert.equal((await call('POST', '/bandeja/delegar', { clave: `tarea:${t.id}` }, como(otra))).status, 403, 'la de otra no');
  assert.ok(!(await mcp('bandeja_delegar', { clave: `tarea:${t.id}` })).isError, 'desde el conector');
  b = (await call('GET', '/bandeja', undefined, como(vera))).data;
  assert.ok(!b.items.some((i) => i.clave === `tarea:${t.id}`), 'la tarea delegada no se muestra');
  const dt = b.decididos.find((x) => x.clave_origen === `tarea:${t.id}`);
  assert.equal(dt.eleccion, 'Que lo haga Claude');
  assert.equal(dt.origen, 'tarea');
  // «En manos de Claude»: en curso mientras no lo hace; al resolverlo, listo con lo que hizo.
  assert.ok(b.en_manos.some((m) => m.clave === dt.clave && m.estado === 'en_curso'));
  assert.equal((await mcp('bandeja_resolver', { clave: dt.clave, resultado: 'Le pedí el logo por mail; quedó en la tarea.' })).isError, undefined);
  assert.equal((await call('GET', `/activities/${t.id}`, undefined, como(vera))).data.status, 'COMPLETED');
  b = (await call('GET', '/bandeja', undefined, como(vera))).data;
  const listo = b.en_manos.find((m) => m.clave === dt.clave);
  assert.equal(listo.estado, 'listo');
  assert.equal(listo.resultado, 'Le pedí el logo por mail; quedó en la tarea.');
  assert.ok(listo.hecho_at);
  assert.equal((await call('POST', '/bandeja/deshacer', { clave: dt.clave }, como(vera))).status, 409, 'lo hecho no se deshace');

  // «Deshacer» mientras su Claude no lo hizo: la tarea vuelve a la lista; un aviso vuelve a abierto. Lo de otra, no.
  const t2 = (await call('POST', '/activities', { type: 'task', subject: `Llamar a Vivero Las Lilas ${RUN}`, owner_id: vera.id, due_at: hoy }, como(vera))).data;
  const d2 = (await call('POST', '/bandeja/delegar', { clave: `tarea:${t2.id}` }, como(vera))).data;
  assert.match(d2.aviso, /^aviso:\d+$/, 'devuelve la clave para deshacer');
  assert.equal((await call('POST', '/bandeja/deshacer', { clave: d2.aviso }, como(otra))).status, 404);
  assert.ok(!(await mcp('bandeja_deshacer', { clave: d2.aviso })).isError, 'desde el conector');
  b = (await call('GET', '/bandeja', undefined, como(vera))).data;
  assert.ok(b.items.some((i) => i.clave === `tarea:${t2.id}`), 'la tarea volvió');
  assert.ok(!b.en_manos.some((m) => m.clave === d2.aviso));
  const inv2 = b.items.find((i) => i.clave === inv.clave);
  assert.equal((await call('POST', '/bandeja/delegar', { clave: inv2.clave }, como(vera))).data.aviso, inv2.clave);
  assert.equal((await call('POST', '/bandeja/deshacer', { clave: inv2.clave }, como(vera))).status, 200);
  b = (await call('GET', '/bandeja', undefined, como(vera))).data;
  assert.equal(b.items.find((i) => i.clave === inv.clave)?.recomendada, 'claude', 'el aviso volvió a abierto');

  // La pasada: cuando su Claude mira la bandeja por el conector, queda anotada y la app dice cuándo vuelve.
  assert.ok(!(await mcp('bandeja')).isError);
  b = (await call('GET', '/bandeja', undefined, como(vera))).data;
  assert.ok(Date.now() - Date.parse(b.pasada.ultima) < 60_000);
  const ba = new Date(Date.parse(b.pasada.ultima) + 3600_000 - 3 * 3600_000);
  const enHorario = ba.getUTCDay() >= 1 && ba.getUTCDay() <= 5 && ba.getUTCHours() >= 7 && ba.getUTCHours() < 20;
  assert.equal(b.pasada.proxima != null, enHorario, 'la próxima, solo en horario');
});

test('prioridades: «Otra cosa…» deja lo que la persona escribe a mano para su Claude, en avisos con opciones, sensibles y tareas', async () => {
  const vera = await usuario('vera-amano', { profile: 'comercial' });
  const otra = await usuario('otra-amano', { profile: 'comercial' });
  const mcp = await mcpDe(vera);
  const txt = (r) => JSON.parse(r.content[0].text);
  txt(await mcp('bandeja_cargar', { items: [
    { origen: 'mail', clave: `op-${RUN}`, titulo: `Confirmar el admin de las licencias ${RUN}`, opciones: ['Contestarle que sí', 'Dejarlo así'] },
    { origen: 'suscripcion', clave: `sens-${RUN}`, titulo: `Revisar cheques rechazados ${RUN}`, sensible: true },
  ] }));
  let b = (await call('GET', '/bandeja', undefined, como(vera))).data;
  const op = b.items.find((i) => i.titulo.startsWith('Confirmar el admin'));
  const sens = b.items.find((i) => i.titulo.startsWith('Revisar cheques'));
  // Sin texto, el aviso con opciones pide elegir una.
  assert.equal((await call('POST', '/bandeja/delegar', { clave: op.clave }, como(vera))).status, 400);
  // El texto se valida.
  assert.equal((await call('POST', '/bandeja/delegar', { clave: op.clave, texto: ' a ' }, como(vera))).status, 400);
  assert.equal((await call('POST', '/bandeja/delegar', { clave: op.clave, texto: 'x'.repeat(501) }, como(vera))).status, 400);
  assert.equal((await call('POST', '/bandeja/delegar', { clave: op.clave, texto: 'Reenviáselo a Martín' }, como(otra))).status, 404, 'el de otra no');
  // Con texto, sí: llega a su Claude como la elección.
  const r = (await call('POST', '/bandeja/delegar', { clave: op.clave, texto: '  Reenviáselo a   Martín y preguntale quién quedó ' }, como(vera))).data;
  assert.equal(r.eleccion, 'Reenviáselo a Martín y preguntale quién quedó');
  assert.ok(!(await mcp('bandeja_delegar', { clave: sens.clave, texto: 'Escribile a Adaly y preguntale cómo se reemplazan' })).isError, 'desde el conector');
  const t = (await call('POST', '/activities', { type: 'task', subject: `Prospectar Vivero Las Lilas ${RUN}`, owner_id: vera.id, due_at: hoy }, como(vera))).data;
  assert.equal((await call('POST', '/bandeja/delegar', { clave: `tarea:${t.id}`, texto: 'Buscale el mail de compras y armame el borrador' }, como(vera))).status, 200);
  b = (await call('GET', '/bandeja', undefined, como(vera))).data;
  const dec = (clave) => b.decididos.find((x) => x.clave === clave || x.clave_origen === clave);
  assert.equal(dec(op.clave).eleccion, 'Reenviáselo a Martín y preguntale quién quedó');
  assert.equal(dec(sens.clave).eleccion, 'Escribile a Adaly y preguntale cómo se reemplazan');
  assert.equal(dec(`tarea:${t.id}`).eleccion, 'Buscale el mail de compras y armame el borrador');
  assert.ok(!b.items.some((i) => [op.clave, sens.clave, `tarea:${t.id}`].includes(i.clave)), 'ninguno queda en la lista');
  assert.equal(b.en_manos.find((m) => m.clave === op.clave).eleccion, 'Reenviáselo a Martín y preguntale quién quedó', 'en «En manos de Claude», con lo que escribió');
  // «Deshacer» lo devuelve como estaba.
  assert.equal((await call('POST', '/bandeja/deshacer', { clave: op.clave }, como(vera))).status, 200);
  b = (await call('GET', '/bandeja', undefined, como(vera))).data;
  assert.ok(b.items.some((i) => i.clave === op.clave));
});

test('prioridades: cada aviso propone lo que hace Claude («Facturar»), lo que no se deshace pide confirmar y el WhatsApp viejo también se delega', async () => {
  const vera = await usuario('vera-boton', { profile: 'comercial' });
  const mcp = await mcpDe(vera);
  const txt = (r) => JSON.parse(r.content[0].text);
  txt(await mcp('bandeja_cargar', { items: [
    { origen: 'otro', clave: `fac-${RUN}`, titulo: `Facturar en la empresa demo lo que pidió Ana ${RUN}`, sensible: true, boton: 'Facturar',
      recomendacion: 'Armo la factura en Finnegans con los datos de la tarea y la mando por mail.' },
    { origen: 'suscripcion', clave: `pag-${RUN}`, titulo: `Pagar el plan del diseñador ${RUN}`, opciones: ['Avisarle a Administración que lo pague', 'Darlo de baja'] },
    { origen: 'mail', clave: `inv-${RUN}`, titulo: `Aceptar la invitación al tablero ${RUN}`, boton: 'Aceptar la invitación' },
  ] }));
  let b = (await call('GET', '/bandeja', undefined, como(vera))).data;
  const de = (t) => b.items.find((i) => i.titulo.startsWith(t));
  const fac = de('Facturar en la empresa demo');
  assert.equal(fac.recomendada, 'claude', 'lo principal es que lo haga Claude, no «Abrir»');
  const boton = fac.acciones.find((a) => a.clave === 'claude');
  assert.equal(boton.etiqueta, 'Facturar');
  assert.ok(boton.confirmar, 'facturar no se deshace: pide confirmar');
  assert.equal(de('Aceptar la invitación').acciones.find((a) => a.clave === 'claude').etiqueta, 'Aceptar la invitación');
  assert.equal(de('Aceptar la invitación').acciones.find((a) => a.clave === 'claude').confirmar, undefined, 'lo que se deshace no pregunta');
  // Un pago con opciones que sí hace Claude: se eligen, sin confirmar (no pagan nada).
  const pag = de('Pagar el plan del diseñador');
  assert.equal(pag.recomendada, 'elegir');
  assert.ok(pag.acciones.filter((a) => a.clave === 'elegir').every((a) => !a.confirmar));
  // Delegado, llega a su Claude.
  assert.equal((await call('POST', '/bandeja/delegar', { clave: fac.clave }, como(vera))).status, 200);
  b = (await call('GET', '/bandeja', undefined, como(vera))).data;
  assert.ok(b.decididos.some((d) => d.clave === fac.clave));
  // Una charla de WhatsApp que no es suya no se delega.
  assert.equal((await call('POST', '/bandeja/delegar', { clave: 'whatsapp:no-existe' }, como(vera))).status, 404);
});
