// Campañas de marketing: el arranque (21/12/2026, la campaña 1 de Eros quedó «programada» y no salió). La corrida guardaba
// la lista y se cortaba antes de pasarla a «enviando», sin dejar error. Ahora la lista, el estado y el evento van en un solo
// batch; una lista vieja que no salió se rearma con el segmento de ahora; y la que lleva más de 15 minutos atrasada queda
// anotada en el historial de la campaña y en Salud del Hub, una sola vez.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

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
// `wrangler d1 execute` abre la misma base local que el servidor de prueba: si justo está escribiendo, se reintenta.
const sql = (command) => {
  for (let i = 0; ; i++) {
    try { return execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' }); }
    catch (e) {
      if (i >= 5 || !/database is locked|SQLITE_BUSY/.test(String(e.stderr ?? '') + String(e.stdout ?? '') + e.message)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 * (i + 1));
    }
  }
};
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const crear = async (props) => {
  const r = await call('POST', '/records/contact', { props: { origen_del_contacto: 'Linkedin', ...props } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};

test('campañas: arranque en un solo paso, lista vieja rearmada y aviso de atrasada', async () => {
  const eva = await usuario('eva-arr', { perfiles: ['marketing'] });
  const E = { 'x-dev-user': eva.email };
  const marca = `Arr${RUN}`;
  assert.equal((await call('PUT', '/marketing/pie', { domicilio: 'Matienzo 1308, Florida' })).status, 200);
  const permiso = async (c) => assert.equal((await call('PATCH', `/records/contact/${c.id}/marketing`, { estado: 'puede_recibir', base: 'cliente', temas: ['catalogos'], motivo: 'cliente' }, E)).status, 200);
  const a = await crear({ firstname: 'Ana', lastname: marca, email: `ana.${RUN}@empresa-arr.com` });
  const b = await crear({ firstname: 'Beto', lastname: marca, email: `beto.${RUN}@empresa-arr.com` });
  await permiso(a); await permiso(b);
  const seg = (await call('POST', '/marketing/segmentos', { nombre: `Arr ${RUN}`, tipo: 'dinamico', regla: { groups: [[{ prop: 'lastname', op: 'contains', value: marca }]] } }, E)).data;
  const pl = (await call('POST', '/marketing/plantillas', { nombre: `Pl arr ${RUN}`, asunto: 'Novedades', bloques: [{ tipo: 'titulo', texto: 'Hola' }] }, E)).data;
  const k = (await call('POST', '/marketing/campanas', { nombre: `Arranque ${RUN}`, plantilla_id: pl.id, segmento_id: seg.id, tema: 'catalogos' }, E)).data;
  const id = k.id;
  const P = (accion, body = {}, h = E) => call('POST', `/marketing/campanas/${id}/${accion}`, body, h);
  if (!k.tema) assert.equal((await call('PUT', `/marketing/campanas/${id}`, { tema: 'catalogos' }, E)).status, 200);
  assert.equal((await P('revision')).status, 200);
  assert.equal((await P('aprobar', {}, {})).status, 200, 'la aprueba un administrador');
  const dia = new Date(Date.now() + 2 * 86400_000 - 3 * 3600_000).toISOString().slice(0, 10);
  assert.equal((await P('programar', { fecha: `${dia} 09:30` })).data.estado, 'programada');

  // Como quedó la del 21/12: la hora ya pasó hace más de 15 minutos y hay una lista guardada de un arranque que se cortó,
  // con alguien que ya no está en el segmento.
  const vieja = new Date(Date.now() - 3 * 3600_000).toISOString();
  sql(`UPDATE mk_campanas SET programada_para = '${vieja}' WHERE id = ${id}`);
  sql(`INSERT INTO mk_envios (campana_id, email, contact_id, created_at) VALUES (${id}, 'se-fue.${RUN}@empresa-arr.com', ${a.id}, '${vieja}'), (${id}, 'ana.${RUN}@empresa-arr.com', ${a.id}, '${vieja}')`);

  assert.equal((await call('POST', '/marketing/campanas/correr')).status, 200);
  let c = (await call('GET', `/marketing/campanas/${id}`, undefined, E)).data;
  // Arrancó y terminó (modo prueba en local): la lista es la del segmento de ahora, sin el que se fue.
  assert.equal(c.modo, 'prueba');
  assert.ok(['enviando', 'enviada'].includes(c.estado), c.estado);
  assert.ok(c.iniciada_at);
  const arranco = c.eventos.filter((e) => e.accion === 'arranco');
  assert.equal(arranco.length, 1);
  assert.equal(arranco[0].detalle.entran, 2, 'Ana y Beto');
  assert.equal(c.resumen.entran, 2, 'el resumen se cuenta después del arranque');
  const lista = (await call('GET', `/marketing/campanas/${id}/envios`, undefined, E)).data.envios.map((x) => x.email).sort();
  assert.deepEqual(lista, [`ana.${RUN}@empresa-arr.com`, `beto.${RUN}@empresa-arr.com`]);
  // Atrasada: anotada una vez en el historial y en Salud del Hub.
  const atrasada = c.eventos.filter((e) => e.accion === 'atrasada');
  assert.equal(atrasada.length, 1, JSON.stringify(c.eventos));
  assert.match(atrasada[0].detalle, /sigue programada/);
  const errores = (await call('GET', '/salud/errores?estado=abiertos&origen=tarea')).data;
  const lista2 = errores.errores ?? errores;
  // Salud agrupa los avisos iguales (la firma no lleva el número): si otra prueba dejó una campaña atrasada antes, el renglón
  // puede tener el número de esa.
  assert.ok(lista2.some((x) => /^campaña \d+: arrancar$/.test(x.ruta) && /atrasada/.test(x.mensaje)), JSON.stringify(lista2).slice(0, 500));

  // Otra corrida no repite nada.
  assert.equal((await call('POST', '/marketing/campanas/correr')).status, 200);
  c = (await call('GET', `/marketing/campanas/${id}`, undefined, E)).data;
  assert.equal(c.eventos.filter((e) => e.accion === 'arranco').length, 1);
  assert.equal(c.eventos.filter((e) => e.accion === 'atrasada').length, 1);
});

test('una campaña guardada con una lista ya archivada vuelve a borrador una sola vez', async () => {
  const nombre = 'Anterior-' + RUN;
  const lista = (await call('POST', '/marketing/segmentos', { nombre, tipo: 'fijo' })).data;
  assert.ok(Number.isInteger(lista.id));
  assert.equal((await call('DELETE', '/marketing/segmentos/' + lista.id)).status, 200);
  // Simula una programación de antes del control al archivar. La API ya impide crear este estado.
  sql(`INSERT INTO mk_campanas (nombre, segmento_id, estado, programada_para)
    VALUES ('${nombre}', ${lista.id}, 'programada', '${new Date().toISOString()}')`);
  const { campanas } = (await call('GET', '/marketing/campanas')).data;
  const { id } = campanas.find(c => c.nombre === nombre);
  for (let i = 0; i < 2; i++) {
    assert.equal((await call('POST', '/marketing/campanas/correr')).status, 200);
    const c = (await call('GET', '/marketing/campanas/' + id)).data;
    assert.equal(c.estado, 'borrador');
    assert.equal(c.programada_para, null);
    assert.equal(c.iniciada_at, null);
    assert.equal(c.eventos.filter(e => e.accion === 'error').length, 1);
  }
});
