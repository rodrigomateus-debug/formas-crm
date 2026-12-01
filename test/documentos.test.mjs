// Documentos con tracking (documentos.ts, docs/DOCUMENTOS.md): subir un PDF a R2, crear enlaces por destinatario y, desde el
// visor público (/d/<token>, sin login), la visita con el tiempo por página, la última página, la más lejana y el % leído.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const BASE = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
let asUser = null;
async function api(method, path, body) {
  const res = await fetch(`${BASE}/api${path}`, {
    method, headers: { ...(body instanceof FormData || body === undefined ? {} : { 'content-type': 'application/json' }), ...(asUser ? { 'x-dev-user': asUser } : {}) },
    body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
  });
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, data: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}
// El visor: sin sesión del Hub (como un cliente).
async function visor(method, path, body, tipo = 'application/json') {
  const res = await fetch(`${BASE}/d/${path}`, { method, headers: body === undefined ? {} : { 'content-type': tipo }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, headers: res.headers, data: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}
const PDF = Buffer.from(`%PDF-1.4\n% Catálogo ${RUN}\n%%EOF`);
const form = (campos) => {
  const fd = new FormData();
  fd.append('archivo', new File([PDF], `Catalogo ${RUN}.pdf`, { type: 'application/pdf' }));
  for (const [k, v] of Object.entries(campos)) fd.append(k, v);
  return fd;
};
const senal = (token, cuerpo) => visor('POST', `${token}/senal`, JSON.stringify(cuerpo), 'text/plain');

test('documentos: biblioteca, enlaces y visitas con el tiempo por página', async () => {
  asUser = null;
  // Subir: solo PDF.
  const malo = new FormData();
  malo.append('archivo', new File([Buffer.from('hola')], 'nota.txt', { type: 'text/plain' }));
  assert.equal((await api('POST', '/documentos', malo)).status, 400);
  const sub = await api('POST', '/documentos', form({ nombre: `Catálogo fin de año ${RUN}`, categoria: 'catalogo', paginas: '10' }));
  assert.equal(sub.status, 201, JSON.stringify(sub.data));
  const doc = sub.data;
  assert.deepEqual([doc.categoria, doc.paginas], ['catalogo', 10]);
  const enLista = (await api('GET', '/documentos')).data.documentos.find((d) => d.id === doc.id);
  assert.ok(enLista, 'aparece en la biblioteca');
  // La tapa: no venía en el formulario; la pantalla la manda después y queda para la vista previa.
  assert.equal((await api('GET', `/documentos/${doc.id}/tapa`)).status, 404);
  const tapa = new FormData();
  tapa.append('tapa', new File([Buffer.from([0xff, 0xd8, 0xff, 0xe0])], 'tapa.jpg', { type: 'image/jpeg' }));
  assert.equal((await api('PUT', `/documentos/${doc.id}/tapa`, tapa)).status, 200);
  assert.equal((await api('GET', `/documentos/${doc.id}/tapa`)).data.length, 4);
  assert.equal((await api('GET', '/documentos')).data.documentos.find((d) => d.id === doc.id).tiene_tapa, 1);
  const archivo = await api('GET', `/documentos/${doc.id}/archivo`);
  assert.equal(Buffer.compare(archivo.data, PDF), 0, 'el mismo PDF, desde R2');

  // Un contacto con mail: el enlace queda atado a él.
  const email = `daniela.${RUN}@empresa.com`;
  const contacto = (await api('POST', '/records/contact', { props: { origen_del_contacto: 'Linkedin', firstname: 'Daniela', lastname: `Gallardo ${RUN}`, email } })).data;
  const l1 = await api('POST', `/documentos/${doc.id}/enlaces`, { email: email.toUpperCase() });
  assert.equal(l1.status, 201, JSON.stringify(l1.data));
  assert.deepEqual([l1.data.contact_id, l1.data.email, l1.data.pide_email], [contacto.id, email, 0]);
  assert.match(l1.data.url, new RegExp(`/d/${l1.data.token}$`));
  const t1 = l1.data.token;

  // El visor: la página, los datos (con el comercial) y el PDF, sin login.
  const pagina = await visor('GET', t1);
  assert.equal(pagina.status, 200);
  assert.match(pagina.headers.get('content-type'), /text\/html/);
  const info = (await visor('GET', `${t1}/info`)).data;
  assert.deepEqual([info.nombre, info.paginas, info.pide_email, info.permite_descarga], [`Catálogo fin de año ${RUN}`, 10, false, false]);
  assert.ok(info.comercial?.email, 'el comercial que creó el enlace');
  assert.equal(Buffer.compare((await visor('GET', `${t1}/pdf`)).data, PDF), 0);
  assert.equal((await visor('GET', `${t1}/pdf?descargar=1`)).status, 403, 'no permite descargar');

  // Una visita: lee las páginas 1, 2, 3 y 7 (la 3 menos de 2 s, no cuenta como vista).
  const v = (await visor('POST', `${t1}/visita`, {})).data.visita;
  assert.ok(v);
  assert.equal((await senal(t1, { visita: v, actual: 1, paginas: { 1: 5000 } })).status, 200);
  assert.equal((await senal(t1, { visita: v, actual: 2, paginas: { 1: 1000, 2: 5000, 3: 1500 } })).status, 200);
  assert.equal((await senal(t1, { visita: v, actual: 7, paginas: { 7: 13000, 99: 5000, 4: -10 } })).status, 200, 'lo inválido se ignora');
  assert.equal((await senal(t1, { visita: v, actual: 7, paginas: { 7: 999999 } })).status, 200, 'con tope por señal');
  assert.equal((await senal(t1, { visita: 'x', actual: 1 })).status, 400);

  let det = (await api('GET', `/documentos/${doc.id}`)).data;
  let vis = det.visitas.find((x) => x.id === v);
  assert.equal(vis.contact_id, contacto.id);
  assert.equal(vis.email, email);
  assert.deepEqual([vis.ultima_pagina, vis.pagina_max, vis.paginas_vistas, vis.pct_leido], [7, 7, 3, 30]);
  assert.equal(vis.tiempo_ms, 5000 + 1000 + 5000 + 1500 + 13000 + 20000);
  assert.deepEqual(vis.paginas, { 1: 6000, 2: 5000, 3: 1500, 7: 33000 });
  assert.equal(det.enlaces.find((e) => e.id === l1.data.id).visitas, 1);

  // Un enlace general: pide el mail; con el mail, la visita se atribuye a ese contacto.
  const l2 = (await api('POST', `/documentos/${doc.id}/enlaces`, { permite_descarga: true, vence_el: '2099-12-31' })).data;
  assert.equal(l2.pide_email, 1, 'sin destinatario, pide el mail');
  assert.equal((await visor('POST', `${l2.token}/visita`, {})).status, 400);
  const v2 = (await visor('POST', `${l2.token}/visita`, { email })).data.visita;
  const baj = await visor('GET', `${l2.token}/pdf?descargar=1&visita=${v2}`);
  assert.equal(baj.status, 200);
  assert.match(baj.headers.get('content-disposition'), /^attachment/);
  det = (await api('GET', `/documentos/${doc.id}`)).data;
  vis = det.visitas.find((x) => x.id === v2);
  assert.deepEqual([vis.contact_id, vis.descargo], [contacto.id, 1]);
  assert.equal(det.visitas.length, 2);

  // Vencido, desactivado o inexistente: no abre.
  const l3 = (await api('POST', `/documentos/${doc.id}/enlaces`, { email, vence_el: '2020-01-01' })).data;
  assert.equal((await visor('GET', `${l3.token}/info`)).status, 410);
  assert.equal((await api('DELETE', `/documentos/enlaces/${l2.id}`)).status, 200);
  assert.equal((await visor('GET', `${l2.token}/info`)).status, 410);
  assert.equal((await visor('GET', 'NoExisteEsteToken123/info')).status, 404);

  // Ventas ve solo los enlaces y visitas de lo suyo.
  const vend = (await api('POST', '/users', { email: `vend.docs.${RUN}@formas.ar`, name: `Vend ${RUN}`, profile: 'comercial', role: 'member' })).data;
  asUser = vend.email;
  const suyo = (await api('GET', `/documentos/${doc.id}`)).data;
  assert.deepEqual([suyo.enlaces.length, suyo.visitas.length], [0, 0]);
  const l4 = (await api('POST', `/documentos/${doc.id}/enlaces`, { email: `otro.${RUN}@empresa.com` })).data;
  assert.equal((await api('GET', `/documentos/${doc.id}`)).data.enlaces.map((e) => e.id).join(), String(l4.id));
  assert.equal((await api('DELETE', `/documentos/${doc.id}`)).status, 403, 'no lo subió ella');

  // Producción y Logística no lo ven; «Solo mira» ve pero no crea enlaces.
  asUser = null;
  const prod = (await api('POST', '/users', { email: `prod.docs.${RUN}@formas.ar`, name: `Prod ${RUN}`, profile: 'produccion', role: 'member' })).data;
  const mira = (await api('POST', '/users', { email: `mira.docs.${RUN}@formas.ar`, name: `Mira ${RUN}`, profile: 'comercial', role: 'viewer' })).data;
  asUser = prod.email;
  assert.equal((await api('GET', '/documentos')).status, 403);
  asUser = mira.email;
  assert.equal((await api('GET', '/documentos')).status, 200);
  assert.equal((await api('POST', `/documentos/${doc.id}/enlaces`, { email })).status, 403);

  // Quitarlo: sus enlaces dejan de andar.
  asUser = null;
  assert.equal((await api('DELETE', `/documentos/${doc.id}`)).status, 200);
  assert.equal((await visor('GET', `${t1}/info`)).status, 404);
  assert.ok(!(await api('GET', '/documentos')).data.documentos.some((d) => d.id === doc.id));
});

// Fase 2 (documentosDerivar.ts): cada visita termina en el comercial, con tarea, aviso y el evento en la ficha.
const esperar = async (f, ms = 5000) => {
  const hasta = Date.now() + ms;
  for (;;) { const r = await f(); if (r || Date.now() > hasta) return r; await new Promise((ok) => setTimeout(ok, 150)); }
};
test('documentos: la visita va al comercial con tarea, aviso y evento en la ficha', async () => {
  asUser = null;
  const doc = (await api('POST', '/documentos', form({ nombre: `Presentación ${RUN}`, categoria: 'presentacion', paginas: '4' }))).data;
  const vend = (await api('POST', '/users', { email: `vend.deriva.${RUN}@formas.ar`, name: `Vera ${RUN}`, profile: 'comercial', role: 'member' })).data;
  const email = `martin.${RUN}@cliente.com`;
  const contacto = (await api('POST', '/records/contact', { props: { origen_del_contacto: 'Linkedin', firstname: 'Martín', lastname: `Paz ${RUN}`, email, owner_id: vend.id } })).data;
  const negocio = (await api('POST', '/records/deal', { props: { dealname: `Negocio docs ${RUN}`, pipeline: 'default', owner_id: vend.id } })).data;
  assert.equal((await api('POST', '/associations', { from_id: negocio.id, to_id: contacto.id })).status, 200);
  // El enlace lo crea otra persona (el admin): igual va a Vera, que es la dueña del contacto.
  const l = (await api('POST', `/documentos/${doc.id}/enlaces`, { email })).data;
  const visita = async () => (await visor('POST', `${l.token}/visita`, {})).data.visita;
  const verVisita = async (id) => (await api('GET', `/documentos/${doc.id}`)).data.visitas.find((x) => x.id === id);
  const avisosDe = async () => { asUser = vend.email; const r = (await api('GET', '/notificaciones?limite=100')).data.items.filter((n) => n.document_id === doc.id); asUser = null; return r; };

  // Primera visita: tarea para Vera, para el próximo día hábil, ligada al contacto, y aviso en su campanita.
  const v1 = await visita();
  const d1 = await esperar(async () => { const x = await verVisita(v1); return x?.tarea_id ? x : null; });
  assert.ok(d1, 'se derivó');
  assert.deepEqual([d1.derivada, d1.comercial, d1.fuerte], ['primera', vend.name, 0]);
  const tarea = (await api('GET', `/activities/${d1.tarea_id}`)).data;
  assert.equal(tarea.type, 'task');
  assert.equal(tarea.owner_id, vend.id);
  assert.equal(tarea.priority, 'medium');
  assert.match(tarea.subject, /^Seguimiento: Martín Paz .* abrió «Presentación/);
  assert.ok(new Date(tarea.due_at) > new Date(), 'vence más adelante');
  assert.ok(![0, 6].includes(new Date(new Date(tarea.due_at).getTime() - 3 * 3600_000).getUTCDay()), 'en día hábil');
  let avisos = await esperar(async () => { const a = await avisosDe(); return a.length ? a : null; });
  assert.deepEqual(avisos.map((a) => [a.kind, a.record_id, a.activity_id]), [['documento', contacto.id, d1.tarea_id]]);

  // Lectura larga: con la primera señal ya pasa la mitad → aviso «leyendo en serio» y la tarea pasa a alta. Una sola vez.
  await senal(l.token, { visita: v1, actual: 3, paginas: { 1: 8000, 2: 9000, 3: 12000 } });
  await senal(l.token, { visita: v1, actual: 3, paginas: { 3: 4000 } });
  avisos = await esperar(async () => { const a = await avisosDe(); return a.length >= 2 ? a : null; });
  assert.deepEqual(avisos.map((a) => a.kind), ['documento_fuerte', 'documento']);
  assert.match(avisos[0].texto, /llegó a la pág\. 3 de 4 \(75 % leído\)/);
  assert.match(avisos[0].texto, /donde más se detuvo fue la pág\. 3 \(12 s\)/);
  assert.equal((await api('GET', `/activities/${d1.tarea_id}`)).data.priority, 'high');
  assert.equal((await verVisita(v1)).fuerte, 1);

  // Vuelve a abrirlo con la tarea abierta: aviso «volvió», sin tarea nueva.
  const v2 = await visita();
  const d2 = await esperar(async () => { const x = await verVisita(v2); return x?.tarea_id ? x : null; });
  assert.deepEqual([d2.derivada, d2.tarea_id], ['volvio', d1.tarea_id]);
  avisos = await esperar(async () => { const a = await avisosDe(); return a.length >= 3 ? a : null; });
  assert.equal(avisos[0].kind, 'documento_volvio');
  assert.match(avisos[0].texto, /volvió a abrir .*\(2ª vez\)/);
  // Con la tarea hecha, la próxima vez es la 3ª: tarea nueva, ya en alta, y aviso de señal fuerte.
  await api('PATCH', `/activities/${d1.tarea_id}`, { status: 'COMPLETED' });
  const v3 = await visita();
  const d3 = await esperar(async () => { const x = await verVisita(v3); return x?.tarea_id ? x : null; });
  assert.notEqual(d3.tarea_id, d1.tarea_id);
  assert.equal(d3.fuerte, 1);
  assert.equal((await api('GET', `/activities/${d3.tarea_id}`)).data.priority, 'high');

  // Alguien de Formas abriendo el enlace general: no se deriva, ni tarea ni aviso ni evento.
  const lg = (await api('POST', `/documentos/${doc.id}/enlaces`, {})).data;
  const vi = (await visor('POST', `${lg.token}/visita`, { email: `alguien.${RUN}@formas.ar` })).data.visita;
  const di = await esperar(async () => { const x = await verVisita(vi); return x?.derivada ? x : null; });
  assert.deepEqual([di.derivada, di.tarea_id], ['interna', null]);

  // Al cerrarse la visita: el evento «Vio …» en la ficha del contacto y en su negocio abierto, de Vera.
  const fin = (await api('POST', `/documentos/visitas/${v1}/terminar`)).data;
  assert.ok(fin.notas >= 1, JSON.stringify(fin));
  const notas = (await api('GET', `/records/contact/${contacto.id}/timeline?types=note`)).data.activities.filter((a) => a.subject?.startsWith('Vio «'));
  assert.equal(notas.length, 1);
  assert.equal(notas[0].owner_id, vend.id);
  assert.match(notas[0].body, /75 % leído/);
  const enNegocio = (await api('GET', `/records/deal/${negocio.id}/timeline?types=note`)).data.activities.some((a) => a.id === notas[0].id);
  assert.ok(enNegocio, 'también en el negocio abierto');
  const ni = (await api('GET', `/documentos/${doc.id}`)).data.visitas.find((x) => x.id === vi);
  assert.equal(ni.cerrada, 0, 'la interna sigue su curso, sin nota');

  // Otro comercial no ve estas visitas ni sus avisos.
  const otra = (await api('POST', '/users', { email: `otra.deriva.${RUN}@formas.ar`, name: `Otra ${RUN}`, profile: 'comercial', role: 'member' })).data;
  asUser = otra.email;
  assert.equal((await api('GET', `/documentos/${doc.id}`)).data.visitas.length, 0);
  assert.equal((await api('GET', '/notificaciones?limite=100')).data.items.filter((n) => n.document_id === doc.id).length, 0);
  asUser = null;
  await api('DELETE', `/documentos/${doc.id}`);
});
