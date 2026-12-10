// No conformidades, parte 3 (src/worker/ncImportar.ts): importar el registro de Formas Studio. Todo con datos inventados.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  let data;
  try { data = t ? JSON.parse(t) : null; } catch { data = t; }
  return { status: res.status, data };
}
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' });
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const como = (u) => ({ 'x-dev-user': u.email });
const cod = (n) => `NC-${String(n).padStart(4, '0')}`;

const st = {};
before(async () => {
  st.ana = await usuario('ana-ncimp', { profile: 'comercial' });
  st.pia = await usuario('pia-ncimp', { profile: 'produccion' });
  const npdv = String(80000 + Math.floor(Math.random() * 9999));
  st.npdv = npdv;
  st.pedido = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${npdv} · Importar ${RUN}`, pdv_finnegans: npdv, owner_id: st.ana.id, unidad_de_negocio: 'CORPORATE' } })).data;
  st.pdvTask = `imp-pdv-${RUN}`; st.art = `imp-a1-${RUN}`;
  sql(`INSERT INTO produccion (task_id, pdv_task, es_pdv, record_id, nombre, npdv, estado, unidad) VALUES ('${st.pdvTask}', '${st.pdvTask}', 1, ${st.pedido.id}, 'PDV ${npdv}', '${npdv}', 'pdv', 'CORPORATE'),
    ('${st.art}', '${st.pdvTask}', 0, ${st.pedido.id}, 'Mochila ${RUN}', '${npdv}', 'pdv', 'CORPORATE')`);
  // Una NC nueva del Hub, para ver qué pasa si Studio trae el mismo número.
  st.delHub = (await call('POST', '/no-conformidades', { record_id: st.pedido.id, destino: 'Producción', descripcion: `Del Hub ${RUN}` }, como(st.ana))).data;
  st.n = 900000 + Math.floor(Math.random() * 90000);
});

const casos = () => [
  { id: cod(st.n), n: st.n, fReclamo: '2026-11-03', canal: 'Mail', usuario: `Ana-ncimp ${RUN}`, pdv: `${st.npdv}`, pdvId: st.pdvTask, cliente: 'Cliente de prueba',
    destinatario: 'Producción', productos: [{ id: st.art, nombre: `Mochila ${RUN}`, cantidad: '50', afectada: 5 }, { id: 'otra-tarea', nombre: 'Algo sin tarea', cantidad: '' }],
    causaCat: 'Faltaron unidades', severidad: 'Grave', descripcion: `Faltan mochilas ${RUN}`, areaResp: 'Producción', responsable: `pia-ncimp ${RUN}`, estado: 'En proceso',
    hist: [{ de: 'Pendiente', a: 'En proceso', f: '2026-11-04T12:00:00.000Z', por: 'Alguien' }], creado: '2026-11-03T10:00:00.000Z', creadoPor: 'Alguien', creadoPorMail: st.ana.email,
    fotos: [{ id: `foto${RUN}abc`, nombre: 'foto.jpg', tipo: 'image/jpeg', tam: 4 }] },
  { id: cod(st.delHub.numero), n: st.delHub.numero, fReclamo: '2026-10-01', canal: 'Otros', canalOtro: 'Teléfono', usuario: 'Otros', usuarioOtro: 'Persona sin usuario',
    pdv: 'PDV 1', cliente: 'Otro cliente', destinatario: 'Administración', causaCat: 'Error de facturación', severidad: 'Leve', descripcion: `Factura mal ${RUN}`, estado: 'Cerrada',
    fCierre: '2026-10-05', verificacion: 'Eficaz', creado: '2026-10-01T09:00:00.000Z' },
];

test('solo un administrador importa; la prueba no guarda nada', async () => {
  assert.equal((await call('POST', '/no-conformidades/importar', { casos: casos() }, como(st.pia))).status, 403);
  const p = await call('POST', '/no-conformidades/importar', { casos: casos(), probar: true });
  assert.equal(p.status, 200, JSON.stringify(p.data));
  assert.equal(p.data.importadas, 2);
  assert.equal((await call('GET', `/no-conformidades?q=${RUN}`)).data.items.filter((n) => n.origen === 'studio').length, 0);
});

test('importa con su número, pedido, productos, responsable e historial, sin avisos, y se puede repetir', async () => {
  const r = await call('POST', '/no-conformidades/importar', { casos: casos() });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.importadas, 2);
  assert.deepEqual(r.data.sin_pedido, [cod(st.delHub.numero)]);
  // La del Hub que tenía ese número pasó a otro.
  assert.equal(r.data.renumeradas.length, 1);
  const hub = (await call('GET', `/no-conformidades/${st.delHub.id}`)).data;
  assert.notEqual(hub.numero, st.delHub.numero);
  assert.ok(hub.historial.some((h) => h.campo === 'número'));
  assert.equal(r.data.adjuntos.length, 1);

  const lista = (await call('GET', `/no-conformidades?q=${RUN}`)).data.items;
  const a = lista.find((n) => n.codigo === cod(st.n));
  assert.ok(a, JSON.stringify(lista));
  const d = (await call('GET', `/no-conformidades/${a.id}`)).data;
  assert.equal(d.origen, 'studio');
  assert.equal(d.record_id, st.pedido.id);
  assert.equal(d.vendedor_id, st.ana.id);
  assert.equal(d.created_by, st.ana.id);
  assert.equal(d.responsable_id, st.pia.id);
  assert.equal(d.estado, 'En proceso');
  assert.equal(d.severidad, 'Grave');
  assert.equal(d.items.length, 2);
  assert.equal(d.items.find((i) => i.task_id === st.art)?.afectada, 5);
  assert.equal(d.items.find((i) => i.nombre === 'Algo sin tarea')?.task_id, null);
  assert.ok(d.historial.some((h) => h.origen === 'studio' && h.a === 'En proceso'));
  // La ejecutiva la ve; no se mandó ningún aviso.
  assert.equal((await call('GET', `/no-conformidades/${a.id}`, undefined, como(st.ana))).status, 200);
  const avisos = (await call('GET', '/notificaciones?limite=100', undefined, como(st.pia))).data.items.filter((n) => n.kind === 'nc' && n.nc_id === a.id);
  assert.equal(avisos.length, 0);
  const b = lista.find((n) => n.codigo === cod(st.delHub.numero) && n.origen === 'studio');
  assert.equal(b?.estado, 'Cerrada');
  assert.equal((await call('GET', `/no-conformidades/${b.id}`)).data.cargo_nombre, 'Persona sin usuario');

  // Adjunto: va a R2 una sola vez.
  const put = (fid) => fetch(`${CRM}/api/no-conformidades/importar/${cod(st.n)}/adjuntos/${fid}`, { method: 'PUT', headers: { 'content-type': 'image/jpeg', 'x-nombre': encodeURIComponent('foto ñ.jpg') }, body: new Uint8Array([1, 2, 3, 4]) });
  assert.equal((await put(`foto${RUN}abc`)).status, 200);
  assert.deepEqual(await (await put(`foto${RUN}abc`)).json(), { ya_estaba: true });
  const adj = (await call('GET', `/no-conformidades/${a.id}`)).data.adjuntos;
  assert.equal(adj.length, 1);
  assert.equal(adj[0].nombre, 'foto ñ.jpg');
  assert.equal((await fetch(`${CRM}/api/no-conformidades/adjuntos/${adj[0].id}`)).status, 200);

  // Repetir: no duplica. Si alguien la tocó en el Hub, no se pisa.
  const otra = await call('POST', '/no-conformidades/importar', { casos: casos() });
  assert.equal(otra.data.importadas, 0);
  assert.equal(otra.data.actualizadas, 2);
  await call('PATCH', `/no-conformidades/${a.id}`, { obs: `Seguimos en el Hub ${RUN}` }, como(st.pia));
  const tercera = await call('POST', '/no-conformidades/importar', { casos: casos() });
  assert.equal(tercera.data.tocadas_en_el_hub, 1);
  assert.equal((await call('GET', `/no-conformidades/${a.id}`)).data.obs, `Seguimos en el Hub ${RUN}`);
  assert.equal((await call('GET', `/no-conformidades?q=${RUN}`)).data.items.filter((n) => n.origen === 'studio').length, 2);
});
