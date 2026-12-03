// Email marketing, parte 1 (src/worker/marketing.ts; pedido de Rodrigo del 03/12/2026): estado de marketing del contacto,
// base del permiso, temas, lista de supresión que manda sobre todo, historial, y quién puede qué.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}
const crear = async (props, headers) => {
  const r = await call('POST', '/records/contact', { props: { origen_del_contacto: 'Linkedin', ...props } }, headers);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;

test('email marketing: permiso con evidencia, supresión que manda, historial y perfiles', async () => {
  const eva = await usuario('eva-em', { perfiles: ['marketing'] });
  const olga = await usuario('olga-em', { profile: 'comercial' });
  const pepe = await usuario('pepe-em', { profile: 'produccion' });
  const E = { 'x-dev-user': eva.email };
  const O = { 'x-dev-user': olga.email };
  const P = { 'x-dev-user': pepe.email };

  const c = await crear({ firstname: 'Ana', lastname: `Em ${RUN}`, email: `  Ana.Em.${RUN}@Gmail.com `, owner_id: olga.id });
  const base = `/records/contact/${c.id}/marketing`;

  // Sin nada cargado: sin permiso, casilla personal.
  let m = (await call('GET', base, undefined, E)).data;
  assert.equal(m.estado, 'sin_permiso');
  assert.equal(m.puede_recibir, false);
  assert.equal(m.casilla.tipo, 'personal');
  assert.equal(m.puede_cambiar, true);

  // Para que pueda recibir hace falta motivo, base del permiso y al menos un tema.
  assert.equal((await call('PATCH', base, { estado: 'puede_recibir', base: 'evento', temas: ['eventos'] }, E)).status, 400, 'sin motivo');
  assert.equal((await call('PATCH', base, { estado: 'puede_recibir', temas: ['eventos'], motivo: 'feria' }, E)).status, 400, 'sin base');
  assert.equal((await call('PATCH', base, { estado: 'puede_recibir', base: 'evento', temas: ['otro'], motivo: 'feria' }, E)).status, 400, 'tema desconocido');
  const ok = await call('PATCH', base, { estado: 'puede_recibir', base: 'evento', temas: ['eventos', 'catalogos'], motivo: 'Feria 2026: aceptó novedades' }, E);
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.estado, 'puede_recibir');
  assert.equal(ok.data.puede_recibir, true);
  assert.equal(ok.data.evidencia.cargado_por, eva.name);
  assert.ok(ok.data.historial.length >= 3, 'estado, base y temas en el historial');

  // La comercial lo ve, pero no da de alta; Producción no lo ve.
  m = (await call('GET', base, undefined, O)).data;
  assert.equal(m.estado, 'puede_recibir');
  assert.equal(m.puede_cambiar, false);
  assert.equal((await call('PATCH', base, { estado: 'pausa', motivo: 'x' }, O)).status, 403);
  assert.equal((await call('GET', base, undefined, P)).status, 403);

  // La comercial registra una baja que le pidieron: vale al instante y para todo el marketing.
  assert.equal((await call('POST', `${base}/baja`, {}, O)).status, 400, 'sin cómo lo pidió');
  m = (await call('POST', `${base}/baja`, { motivo: 'Me lo pidió por teléfono' }, O)).data;
  assert.equal(m.estado, 'baja');
  assert.equal(m.puede_recibir, false);
  assert.equal(m.supresion.fuente, 'crm');

  // Nadie lo vuelve a dar de alta a mano, ni un administrador.
  assert.equal((await call('PATCH', base, { estado: 'puede_recibir', base: 'manual', temas: ['catalogos'], motivo: 'volvió' })).status, 409);

  // La supresión va por email: otro contacto con el mismo mail (reimportado) también sale dado de baja.
  await call('DELETE', `/records/contact/${c.id}`);
  const imp = (await call('POST', '/import/contact', { rows: [{ firstname: 'Ana', lastname: `Otra ${RUN}`, email: `ana.em.${RUN}@gmail.com` }] }, E)).data;
  assert.equal(imp.errors.length, 0, JSON.stringify(imp));
  const otro = (await call('GET', `/records/contact?q=${encodeURIComponent(`ana.em.${RUN}`)}`, undefined, E)).data.results.find((r) => r.props.lastname === `Otra ${RUN}`)
    ?? (await call('GET', `/records/contact?q=${encodeURIComponent(`ana.em.${RUN}`)}`, undefined, E)).data.results[0];
  assert.ok(otro, 'el contacto reimportado');
  m = (await call('GET', `/records/contact/${otro.id}/marketing`, undefined, E)).data;
  assert.equal(m.estado, 'baja');
  assert.ok(m.historial.some((h) => h.campo === 'supresion'), 'el historial sigue al email');
});

test('email marketing: lista de supresión, carga desde CSV (solo Admin) y exportar solo Admin', async () => {
  const eva = await usuario('eva-sup', { perfiles: ['marketing'] });
  const olga = await usuario('olga-sup', { profile: 'comercial' });
  const E = { 'x-dev-user': eva.email };
  const c = await crear({ firstname: 'Rebo', lastname: `Te ${RUN}`, email: `rebote.${RUN}@empresa.com` });

  const filas = [
    { email: `REBOTE.${RUN}@empresa.com`, motivo: 'hard bounce', fecha: '2025-06-01' },
    { email: `baja.${RUN}@empresa.com`, motivo: 'unsubscribed' },
    { email: `baja.${RUN}@empresa.com`, motivo: 'baja' },
    { email: 'no-es-un-mail', motivo: 'baja' },
    { email: `queja.${RUN}@empresa.com`, motivo: 'cualquiera' },
  ];
  assert.equal((await call('POST', '/marketing/supresion/importar', { filas, fuente: 'hubspot' }, E)).status, 403, 'Marketing no carga la lista');
  const r = (await call('POST', '/marketing/supresion/importar', { filas, fuente: 'hubspot' })).data;
  assert.equal(r.agregados, 2, JSON.stringify(r));
  assert.equal(r.errores.length, 2);
  // Otra vez: no duplica.
  const r2 = (await call('POST', '/marketing/supresion/importar', { filas: filas.slice(0, 2), fuente: 'hubspot' })).data;
  assert.equal(r2.agregados, 0);
  assert.equal(r2.ya_estaban, 2);

  // El contacto que ya existía queda rebotado.
  const m = (await call('GET', `/records/contact/${c.id}/marketing`, undefined, E)).data;
  assert.equal(m.estado, 'rebotado');
  assert.equal(m.supresion.fuente, 'hubspot');
  assert.equal(m.puede_dar_baja, false);

  // Marketing ve la lista; la comercial no.
  const lista = (await call('GET', `/marketing/supresion?q=${encodeURIComponent(`${RUN}@empresa.com`)}`, undefined, E)).data;
  assert.equal(lista.filas.length, 2);
  assert.equal(lista.filas.find((f) => f.motivo === 'rebote_duro').contact_id, c.id);
  assert.equal((await call('GET', '/marketing/supresion', undefined, { 'x-dev-user': olga.email })).status, 403);

  // Exportar contactos: solo los administradores (PER-03).
  assert.equal((await call('GET', '/export/contact', undefined, E)).status, 403);
  assert.equal((await call('GET', '/export/contact')).status, 200);
});
