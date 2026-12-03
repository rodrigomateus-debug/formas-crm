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
  assert.match(tarea.subject, /^Contactar: Martín Paz .* abrió «Presentación/);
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

// Fase 3 (documentosMcp.ts): desde Claude, con los mismos permisos que la pantalla; y el mapa de calor del documento.
test('documentos: herramientas para Claude y mapa de calor', async () => {
  asUser = null;
  const nombre = `Catálogo MCP ${RUN}`;
  const doc = (await api('POST', '/documentos', form({ nombre, categoria: 'catalogo', paginas: '6' }))).data;
  const vend = (await api('POST', '/users', { email: `vend.mcp.${RUN}@formas.ar`, name: `Vale ${RUN}`, profile: 'comercial', role: 'member' })).data;
  const email = `lucia.${RUN}@cliente.com`;
  const contacto = (await api('POST', '/records/contact', { props: { origen_del_contacto: 'Linkedin', firstname: 'Lucía', lastname: `Mcp ${RUN}`, email, owner_id: vend.id } })).data;
  const tokenDe = async (u) => (await api('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
  const mcpDe = (tok) => async (name, args = {}) => {
    const res = await fetch(`${BASE}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
    return (await res.json()).result;
  };
  const mcp = mcpDe(await tokenDe(vend));

  // Están en la lista de herramientas.
  const lista = await (await fetch(`${BASE}/mcp/${await tokenDe(vend)}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })).json();
  for (const t of ['documentos', 'crear_enlace_documento', 'quien_vio', 'documento_vistas', 'vistas_sin_comercial']) assert.ok(lista.result.tools.some((x) => x.name === t), t);

  // La biblioteca y un enlace, buscando el documento por nombre.
  assert.ok((await mcp('documentos', { buscar: `MCP ${RUN}` })).structuredContent.results.some((d) => d.id === doc.id));
  const enl = await mcp('crear_enlace_documento', { documento: nombre, email });
  assert.equal(enl.isError, undefined, enl.content?.[0]?.text);
  assert.equal(enl.structuredContent.contact_id, contacto.id);
  const token = enl.structuredContent.url.split('/d/')[1];
  assert.equal((await visor('GET', `${token}/info`)).status, 200);
  assert.equal((await mcp('crear_enlace_documento', { documento: `No existe ${RUN}` })).isError, true);

  // Lucía lo lee: 1 y 2, y la 4 apenas (no cuenta como vista).
  const v = (await visor('POST', `${token}/visita`, {})).data.visita;
  await senal(token, { visita: v, actual: 2, paginas: { 1: 8000, 2: 4000, 4: 1000 } });

  // El mapa de calor: todas las páginas, con el tiempo y la parte de las visitas que la vio.
  const det = (await api('GET', `/documentos/${doc.id}`)).data;
  assert.deepEqual(det.mapa.map((p) => [p.pagina, p.ms, p.pct]), [[1, 8000, 100], [2, 4000, 100], [3, 0, 0], [4, 1000, 0], [5, 0, 0], [6, 0, 0]]);
  assert.equal(det.visitas[0].pct_leido, 33, '2 de 6, entero');
  // Reporte nuevo (03/12/2026): la mediana de quienes vieron la página (2 s o más) y cuántas visitas llegaron hasta ella.
  assert.deepEqual(det.mapa.map((p) => [p.pagina, p.mediana_ms, p.llegaron]), [[1, 8000, 1], [2, 4000, 1], [3, 0, 1], [4, 0, 1], [5, 0, 0], [6, 0, 0]]);

  const vistas = (await mcp('documento_vistas', { documento: doc.id })).structuredContent;
  assert.deepEqual([vistas.visitas, vistas.visitantes], [1, 1]);
  assert.equal(vistas.mas_leidas[0].pagina, 1);
  assert.equal(vistas.mapa_de_calor.length, 6);
  assert.equal(vistas.ultimas[0].contact_id, contacto.id);
  const quien = (await mcp('quien_vio', { contact_id: contacto.id })).structuredContent;
  assert.equal(quien.visitas, 1);
  assert.deepEqual(quien.documentos, [nombre]);
  assert.equal((await mcp('quien_vio', { email })).structuredContent.visitas, 1);
  assert.equal((await mcp('quien_vio', {})).isError, true);

  // Sin comercial: un enlace a un mail sin contacto, creado por alguien que después se dio de baja.
  const baja = (await api('POST', '/users', { email: `baja.mcp.${RUN}@formas.ar`, name: `Baja ${RUN}`, profile: 'comercial', role: 'member' })).data;
  asUser = baja.email;
  const lb = (await api('POST', `/documentos/${doc.id}/enlaces`, { email: `suelto.${RUN}@otro.com` })).data;
  asUser = null;
  assert.equal((await api('PATCH', `/users/${baja.id}`, { active: false })).status, 200);
  const vb = (await visor('POST', `${lb.token}/visita`, {})).data.visita;
  await esperar(async () => (await api('GET', `/documentos/${doc.id}`)).data.visitas.find((x) => x.id === vb)?.derivada);
  const mcpAdmin = mcpDe(await tokenDe((await api('GET', '/me')).data));
  const sueltas = (await mcpAdmin('vistas_sin_comercial')).structuredContent.results;
  assert.ok(sueltas.some((x) => x.email === `suelto.${RUN}@otro.com`), JSON.stringify(sueltas));
  assert.ok(!(await mcp('vistas_sin_comercial')).structuredContent.results.some((x) => x.email === `suelto.${RUN}@otro.com`), 'Vale no ve los enlaces de otra');

  // Permisos: otra comercial no ve las visitas de Vale; Producción no tiene Documentos; «Solo mira» consulta pero no crea enlaces.
  const otra = (await api('POST', '/users', { email: `otra.mcp.${RUN}@formas.ar`, name: `Otra ${RUN}`, profile: 'comercial', role: 'member' })).data;
  assert.equal((await mcpDe(await tokenDe(otra))('documento_vistas', { documento: doc.id })).structuredContent.visitas, 0);
  const prod = (await api('POST', '/users', { email: `prod.mcp.${RUN}@formas.ar`, name: `Prod ${RUN}`, profile: 'produccion', role: 'member' })).data;
  assert.equal((await mcpDe(await tokenDe(prod))('documentos')).isError, true);
  const mira = (await api('POST', '/users', { email: `mira.mcp.${RUN}@formas.ar`, name: `Mira ${RUN}`, profile: 'comercial', role: 'viewer' })).data;
  const mcpMira = mcpDe(await tokenDe(mira));
  assert.equal((await mcpMira('documentos')).isError, undefined);
  assert.equal((await mcpMira('crear_enlace_documento', { documento: doc.id, email })).isError, true);
  await api('DELETE', `/documentos/${doc.id}`);
});

// Reenviados (pedido de Rodrigo del 02/12/2026): un enlace personal que abre otra persona.
test('documentos: enlace personal reenviado a otra persona', async () => {
  asUser = null;
  const doc = (await api('POST', '/documentos', form({ nombre: `Propuesta reenvío ${RUN}`, categoria: 'propuesta', paginas: '3' }))).data;
  const vend = (await api('POST', '/users', { email: `vend.reenvio.${RUN}@formas.ar`, name: `Rena ${RUN}`, profile: 'comercial', role: 'member' })).data;
  const dominio = `acme${RUN}.com`;
  const empresa = (await api('POST', '/records/company', { props: { name: `Acme ${RUN}`, domain: dominio, owner_id: vend.id } })).data;
  const dani = (await api('POST', '/records/contact', { props: { origen_del_contacto: 'Linkedin', firstname: 'Dani', lastname: `Destinataria ${RUN}`, email: `dani@${dominio}`, owner_id: vend.id } })).data;
  await api('POST', '/associations', { from_id: dani.id, to_id: empresa.id, primary: true });
  const l = (await api('POST', `/documentos/${doc.id}/enlaces`, { email: `dani@${dominio}` })).data;

  // El visor sabe para quién era (tapado) para preguntar «¿Sos vos?».
  const info = (await visor('GET', `${l.token}/info`)).data;
  assert.equal(info.para, `d•••@${dominio}`);
  assert.equal(info.pide_email, false);

  const verVisita = async (id) => esperar(async () => {
    const x = (await api('GET', `/documentos/${doc.id}`)).data.visitas.find((y) => y.id === id);
    return x?.derivada ? x : null;
  });
  // «Soy yo»: a nombre de la destinataria, sin marca.
  const v1 = (await visor('POST', `${l.token}/visita`, {})).data.visita;
  const d1 = await verVisita(v1);
  assert.deepEqual([d1.contact_id, d1.reenviado], [dani.id, 0]);

  // «Me lo reenviaron» con un mail de la misma empresa: contacto nuevo de Rena, en Acme; tarea y aviso de reenvío.
  const juan = `juan.perez@${dominio}`;
  const v2 = (await visor('POST', `${l.token}/visita`, { email: juan })).data.visita;
  const d2 = await esperar(async () => { const x = await verVisita(v2); return x?.tarea_id ? x : null; });
  assert.equal(d2.reenviado, 1);
  assert.equal(d2.email, juan);
  assert.notEqual(d2.contact_id, dani.id);
  const nuevo = (await api('GET', `/records/contact/${d2.contact_id}`)).data;
  assert.equal(nuevo.record.props.owner_id, vend.id);
  assert.equal(nuevo.record.props.email, juan);
  assert.ok(nuevo.associations.company.some((c) => c.id === empresa.id), 'en la misma empresa');
  const tarea = (await api('GET', `/activities/${d2.tarea_id}`)).data;
  assert.equal(tarea.owner_id, vend.id);
  assert.match(tarea.subject, /se lo reenvió Dani Destinataria/);
  asUser = vend.email;
  const avisos = await esperar(async () => {
    const a = (await api('GET', '/notificaciones?limite=100')).data.items.filter((n) => n.document_id === doc.id && n.kind === 'documento_reenviado');
    return a.length ? a : null;
  });
  asUser = null;
  assert.match(avisos[0].texto, new RegExp(`Dani Destinataria ${RUN} se lo reenvió a Juan perez`));

  // Reenviado a un mail personal: contacto nuevo sin empresa.
  const v3 = (await visor('POST', `${l.token}/visita`, { email: `alguien.${RUN}@gmail.com` })).data.visita;
  const d3 = await esperar(async () => { const x = await verVisita(v3); return x?.contact_id ? x : null; });
  assert.equal(d3.reenviado, 1);
  const suelto = (await api('GET', `/records/contact/${d3.contact_id}`)).data;
  assert.equal((suelto.associations.company ?? []).length, 0);
  assert.equal(suelto.record.props.owner_id, vend.id);

  // Si el mail ya es de un contacto, se usa ese (no se duplica).
  const v4 = (await visor('POST', `${l.token}/visita`, { email: juan })).data.visita;
  const d4 = await verVisita(v4);
  assert.equal(d4.contact_id, d2.contact_id);

  // El enlace general no marca reenviados.
  const lg = (await api('POST', `/documentos/${doc.id}/enlaces`, {})).data;
  assert.equal((await visor('GET', `${lg.token}/info`)).data.para, null);
  await api('DELETE', `/documentos/${doc.id}`);
});

test('documentos: fondo borroso del pedido de mail (solo la miniatura)', async () => {
  asUser = null;
  const jpg = (n) => new File([Buffer.alloc(n, 0xd8)], 'x.jpg', { type: 'image/jpeg' });
  // Sin miniatura: el visor no muestra fondo.
  const sin = (await api('POST', '/documentos', form({ nombre: `Sin mini ${RUN}`, categoria: 'catalogo' }))).data;
  const ls = (await api('POST', `/documentos/${sin.id}/enlaces`, {})).data;
  assert.equal((await visor('GET', `${ls.token}/info`)).data.fondo, false);
  assert.equal((await visor('GET', `${ls.token}/fondo`)).status, 404);
  // La miniatura sola (documentos que ya tenían tapa): hasta 8 KB.
  const grande = new FormData(); grande.append('mini', jpg(9000));
  assert.equal((await api('PUT', `/documentos/${sin.id}/tapa`, grande)).status, 400, 'la miniatura tiene que ser chica');
  const mini = new FormData(); mini.append('mini', jpg(700));
  assert.equal((await api('PUT', `/documentos/${sin.id}/tapa`, mini)).status, 200);
  const enLista = (await api('GET', '/documentos')).data.documentos.find((d) => d.id === sin.id);
  assert.deepEqual([enLista.tiene_tapa, enLista.tiene_mini], [0, 1]);
  assert.equal((await visor('GET', `${ls.token}/info`)).data.fondo, true);
  const f = await visor('GET', `${ls.token}/fondo`);
  assert.equal(f.status, 200);
  assert.equal(f.data.length, 700, 'la miniatura, no la tapa ni el PDF');
  assert.match(f.headers.get('content-type'), /image\/jpeg/);

  // Al subir con tapa y miniatura: el fondo es la miniatura.
  const con = (await api('POST', '/documentos', form({ nombre: `Con mini ${RUN}`, categoria: 'catalogo', tapa: jpg(5000), mini: jpg(600) }))).data;
  const lc = (await api('POST', `/documentos/${con.id}/enlaces`, {})).data;
  assert.equal((await visor('GET', `${lc.token}/fondo`)).data.length, 600);
  // Enlace dado de baja: sin fondo.
  assert.equal((await api('DELETE', `/documentos/enlaces/${lc.id}`)).status, 200);
  assert.notEqual((await visor('GET', `${lc.token}/fondo`)).status, 200);
  // Un usuario de solo lectura no puede cambiarla.
  const mira = (await api('POST', '/users', { email: `mira.fondo.${RUN}@formas.ar`, name: `Mira ${RUN}`, profile: 'comercial', role: 'viewer' })).data;
  asUser = mira.email;
  const otra = new FormData(); otra.append('mini', jpg(500));
  assert.equal((await api('PUT', `/documentos/${sin.id}/tapa`, otra)).status, 403);
  asUser = null;
  await api('DELETE', `/documentos/${sin.id}`);
  await api('DELETE', `/documentos/${con.id}`);
});

// Visitantes (pedido de Rodrigo del 02/12/2026): mails del enlace general que no están en el CRM; se convierten a mano.
test('documentos: visitantes sin contacto y convertirlos', async () => {
  asUser = null;
  const vend = (await api('POST', '/users', { email: `vend.visit.${RUN}@formas.ar`, name: `Vito ${RUN}`, profile: 'comercial', role: 'member' })).data;
  const dominio = `globex${RUN}.com`;
  const globex = (await api('POST', '/records/company', { props: { name: `Globex ${RUN}`, domain: dominio, owner_id: vend.id } })).data;
  asUser = vend.email;
  const doc = (await api('POST', '/documentos', form({ nombre: `Catálogo visitantes ${RUN}`, categoria: 'catalogo', paginas: '4' }))).data;
  const lg = (await api('POST', `/documentos/${doc.id}/enlaces`, {})).data;
  asUser = null;
  const ana = `ana.${RUN}@${dominio}`;
  const pepe = `pepe.${RUN}@gmail.com`;
  const va = (await visor('POST', `${lg.token}/visita`, { email: ana })).data.visita;
  await senal(lg.token, { visita: va, actual: 2, paginas: { 1: 6000, 2: 9000 } });
  await visor('POST', `${lg.token}/visita`, { email: pepe });
  await visor('POST', `${lg.token}/visita`, { email: `interno.${RUN}@formas.ar` });
  // Que termine la derivación (interna) antes de mirar.
  await esperar(async () => (await api('GET', `/documentos/${doc.id}`)).data.visitas.every((x) => x.derivada));

  asUser = vend.email;
  const lista = (await api('GET', '/documentos/visitantes')).data.visitantes.filter((v) => v.email.includes(RUN));
  assert.deepEqual(lista.map((v) => v.email).sort(), [ana, pepe].sort(), 'sin la visita interna');
  const deAna = lista.find((v) => v.email === ana);
  assert.deepEqual([deAna.empresa?.id, deAna.visitas, deAna.tiempo_ms, deAna.documentos[0].id], [globex.id, 1, 15000, doc.id]);
  assert.equal(lista.find((v) => v.email === pepe).empresa, null);
  assert.deepEqual((await api('GET', `/documentos/visitantes?company_id=${globex.id}`)).data.visitantes.map((v) => v.email), [ana]);

  // Otra comercial no los ve ni los puede convertir; Producción no tiene Documentos; «Solo mira» no convierte.
  asUser = null;
  const otra = (await api('POST', '/users', { email: `otra.visit.${RUN}@formas.ar`, name: `Otra V ${RUN}`, profile: 'comercial', role: 'member' })).data;
  const prod = (await api('POST', '/users', { email: `prod.visit.${RUN}@formas.ar`, name: `Prod V ${RUN}`, profile: 'produccion', role: 'member' })).data;
  const mira = (await api('POST', '/users', { email: `mira.visit.${RUN}@formas.ar`, name: `Mira V ${RUN}`, profile: 'comercial', role: 'viewer' })).data;
  asUser = otra.email;
  assert.ok(!(await api('GET', '/documentos/visitantes')).data.visitantes.some((v) => v.email === ana));
  assert.equal((await api('POST', '/documentos/visitantes/convertir', { email: ana })).status, 404);
  asUser = prod.email;
  assert.equal((await api('GET', '/documentos/visitantes')).status, 403);
  asUser = mira.email;
  assert.equal((await api('POST', '/documentos/visitantes/convertir', { email: ana })).status, 403);

  // Vito la convierte: contacto suyo, en Globex, con su visita; deja de ser visitante y queda el evento en la ficha.
  asUser = vend.email;
  const conv = await api('POST', '/documentos/visitantes/convertir', { email: ana.toUpperCase(), firstname: 'Ana', lastname: `Globex ${RUN}` });
  assert.equal(conv.status, 200, JSON.stringify(conv.data));
  assert.deepEqual([conv.data.empresa?.id, conv.data.visitas], [globex.id, 1]);
  const cont = (await api('GET', `/records/contact/${conv.data.contacto.id}`)).data;
  assert.equal(cont.record.props.owner_id, vend.id);
  assert.ok(cont.associations.company.some((c) => c.id === globex.id));
  assert.ok(!(await api('GET', '/documentos/visitantes')).data.visitantes.some((v) => v.email === ana));
  assert.equal((await api('GET', `/documentos/${doc.id}`)).data.visitas.find((x) => x.id === va).contact_id, conv.data.contacto.id);
  asUser = null;
  await api('POST', `/documentos/visitas/${va}/terminar`);
  const notas = (await api('GET', `/records/contact/${conv.data.contacto.id}/timeline?types=note`)).data.activities;
  assert.ok(notas.some((a) => a.subject?.startsWith('Vio «')), 'el evento en la ficha');
  await api('DELETE', `/documentos/${doc.id}`);
});

// Aperturas (pedido de Rodrigo del 02/12/2026, documentosSeguimiento.ts): aviso al creador, reparto sin comercial por tamaño
// al jefe del equipo, estado del interesado y seguimiento de 48 h hábiles.
test('documentos: reparto de aperturas y seguimiento', async () => {
  asUser = null;
  const CORPORATE = 58079782;
  const yo = (await api('GET', '/me')).data;
  // Una sola jefa de Corporate en esta base de prueba.
  for (const u of (await api('GET', '/users')).data.filter((x) => x.gerencia_team === CORPORATE)) await api('PATCH', `/users/${u.id}`, { gerencia_team: null });
  const jefa = (await api('POST', '/users', { email: `jefa.rep.${RUN}@formas.ar`, name: `Jefa ${RUN}`, profile: 'comercial', role: 'member', team_id: CORPORATE })).data;
  assert.equal((await api('PATCH', `/users/${jefa.id}`, { gerencia_team: CORPORATE })).status, 200);
  const vend = (await api('POST', '/users', { email: `vend.rep.${RUN}@formas.ar`, name: `Rita ${RUN}`, profile: 'comercial', role: 'member', team_id: CORPORATE })).data;
  const sol = (await api('POST', '/users', { email: `sol.rep.${RUN}@formas.ar`, name: `Sol ${RUN}`, profile: 'comercial', role: 'member', team_id: CORPORATE })).data;
  // El catálogo y los enlaces los crea Sol.
  asUser = sol.email;
  const doc = (await api('POST', '/documentos', form({ nombre: `Catálogo reparto ${RUN}`, categoria: 'catalogo', paginas: '4' }))).data;
  asUser = null;
  const avisos = async (u) => { asUser = u.email; const r = (await api('GET', '/notificaciones?limite=100')).data.items.filter((n) => n.document_id === doc.id); asUser = null; return r; };
  const verVisita = async (id) => (await api('GET', `/documentos/${doc.id}`)).data.visitas.find((x) => x.id === id);
  const abrir = async (email) => {
    asUser = sol.email;
    const l = (await api('POST', `/documentos/${doc.id}/enlaces`, { email })).data;
    asUser = null;
    const v = (await visor('POST', `${l.token}/visita`, {})).data.visita;
    return esperar(async () => { const x = await verVisita(v); return x?.derivada ? x : null; });
  };
  const seguir = (v, horas = 0) => api('POST', `/documentos/visitas/${v.id}/seguimiento`, { horas }).then((r) => r.data);

  // 1) Cliente con comercial: tarea «Contactar» y aviso con la ficha a Rita; Sol (que creó el enlace) recibe «Catálogo abierto».
  const acme = (await api('POST', '/records/company', { props: { name: `Rep Acme ${RUN}`, domain: `repacme${RUN}.com`, lifecyclestage: 'customer', numberofemployees: 80 } })).data;
  await api('PATCH', `/records/company/${acme.id}`, { props: { owner_id: null } });
  const ana = (await api('POST', '/records/contact', { props: { origen_del_contacto: 'Linkedin', firstname: 'Ana', lastname: `Rep Acme ${RUN}`, email: `ana@repacme${RUN}.com`, phone: '11 5555-1234', owner_id: vend.id } })).data;
  await api('POST', '/associations', { from_id: ana.id, to_id: acme.id });
  const v1 = await abrir(`ana@repacme${RUN}.com`);
  assert.equal(v1.comercial, vend.name);
  const t1 = (await api('GET', `/activities/${v1.tarea_id}`)).data;
  assert.match(t1.subject, /^Contactar: Ana Rep Acme/);
  assert.ok(Date.parse(t1.due_at) - Date.now() > 36 * 3600_000, '48 h hábiles');
  const deRita = await esperar(async () => { const a = await avisos(vend); return a.length ? a : null; });
  assert.equal(deRita[0].kind, 'documento');
  assert.match(deRita[0].texto, new RegExp(`Rep Acme ${RUN} \\(80 empleados\\) · ana@repacme${RUN}\\.com · 1155551234 · Cliente · sin contactos registrados`));
  const deSol = await esperar(async () => { const a = await avisos(sol); return a.length ? a : null; });
  assert.deepEqual(deSol.map((a) => [a.kind, a.texto]), [['documento_abierto', `Catálogo abierto: ana@repacme${RUN}.com · Catálogo reparto ${RUN}`]]);
  // Contactado: una llamada registrada en el contacto.
  assert.equal((await seguir(v1)).contactados, 0);
  await api('POST', '/activities', { type: 'call', subject: 'Llamada', owner_id: vend.id, links: [ana.id] });
  assert.equal((await seguir(v1)).contactados, 1);

  // 2) Sin comercial propio ni de la empresa: el de otro contacto de la misma empresa.
  const beto = (await api('POST', '/records/contact', { props: { origen_del_contacto: 'Linkedin', firstname: 'Beto', lastname: `Rep Acme ${RUN}`, email: `beto@repacme${RUN}.com` } })).data;
  await api('POST', '/associations', { from_id: beto.id, to_id: acme.id });
  await api('PATCH', `/records/contact/${beto.id}`, { props: { owner_id: null } });
  const v2 = await abrir(`beto@repacme${RUN}.com`);
  assert.equal(v2.comercial, vend.name);

  // 3) Sin comercial, empresa de 1.200 empleados: a la jefa de Corporate, con el motivo, para asignar.
  const big = (await api('POST', '/records/company', { props: { name: `Big ${RUN}`, domain: `big${RUN}.com`, numberofemployees: 1200 } })).data;
  await api('PATCH', `/records/company/${big.id}`, { props: { owner_id: null } });
  const caro = (await api('POST', '/records/contact', { props: { origen_del_contacto: 'Linkedin', firstname: 'Caro', lastname: `Big ${RUN}`, email: `caro@big${RUN}.com` } })).data;
  await api('POST', '/associations', { from_id: caro.id, to_id: big.id });
  await api('PATCH', `/records/contact/${caro.id}`, { props: { owner_id: null } });
  const v3 = await abrir(`caro@big${RUN}.com`);
  assert.equal(v3.comercial, null);
  const deJefa = await esperar(async () => { const a = await avisos(jefa); return a.length ? a : null; });
  assert.equal(deJefa[0].kind, 'documento_asignar');
  assert.match(deJefa[0].texto, /^Para asignar \(Corporate\): Caro Big .* Motivo: 1\.200 empleados: 500 o más → Corporate\./);
  const asignar = (await api('GET', `/activities/${deJefa[0].activity_id}`)).data;
  assert.deepEqual([asignar.owner_id, asignar.subject.startsWith('Asignar (Corporate): Caro Big')], [jefa.id, true]);
  assert.match(asignar.body, /· Lead · sin contactos registrados/);
  // Sin asignar en 24 h hábiles: un recordatorio, una sola vez.
  assert.equal((await seguir(v3, 24 * 5)).recordatorios, 1);
  assert.equal((await seguir(v3, 24 * 6)).recordatorios, 0);
  // La jefa se lo asigna a Rita: Rita recibe «Contactar» y la tarea de la jefa queda hecha.
  assert.equal((await api('PATCH', `/records/contact/${caro.id}`, { props: { owner_id: vend.id } })).status, 200);
  assert.equal((await seguir(v3)).asignados, 1);
  const v3b = await verVisita(v3.id);
  assert.equal(v3b.comercial, vend.name);
  assert.match((await api('GET', `/activities/${v3b.tarea_id}`)).data.subject, /^Contactar: Caro Big/);
  assert.equal((await api('GET', `/activities/${asignar.id}`)).data.status, 'COMPLETED');
  // Sin contacto en 48 h hábiles: aviso a la jefa del equipo de Rita, una vez.
  assert.equal((await seguir(v3, 24 * 7)).vencidos, 1);
  assert.equal((await seguir(v3, 24 * 8)).vencidos, 0);
  const vencido = await esperar(async () => (await avisos(jefa)).find((a) => a.kind === 'documento_vencido'));
  assert.match(vencido.texto, new RegExp(`Sin contacto en 48 h hábiles: Caro Big .* ${vend.name} no lo contactó`));

  // 4) Mail personal, sin registro: Shop → al administrador principal, que lo tiene que pasar a contacto para asignarlo.
  const v4 = await abrir(`dani.${RUN}@gmail.com`);
  assert.equal(v4.comercial, null);
  const deAdmin = await esperar(async () => (await avisos(yo)).find((a) => a.kind === 'documento_asignar'));
  assert.match(deAdmin.texto, /^Para asignar \(Shop\): dani\..* Motivo: mail personal → Shop\./);

  // Permisos: otra comercial no ve estos avisos.
  const otra = (await api('POST', '/users', { email: `otra.rep.${RUN}@formas.ar`, name: `Otra R ${RUN}`, profile: 'comercial', role: 'member' })).data;
  assert.equal((await avisos(otra)).length, 0);
  await api('PATCH', `/users/${jefa.id}`, { gerencia_team: null });
  await api('DELETE', `/documentos/${doc.id}`);
});

test('documentos: «Me gustó esto» va al comercial y queda en el reporte', async () => {
  asUser = null;
  const doc = (await api('POST', '/documentos', form({ nombre: `Catálogo gustos ${RUN}`, categoria: 'catalogo', paginas: '8' }))).data;
  const vend = (await api('POST', '/users', { email: `vend.gusta.${RUN}@formas.ar`, name: `Gala ${RUN}`, profile: 'comercial', role: 'member' })).data;
  // El WhatsApp del comercial: se guarda como lo pide wa.me (con 549 para un celular argentino); uno inválido no.
  assert.equal((await api('PATCH', `/users/${vend.id}`, { whatsapp: '011 15-2345-6789' })).status, 200);
  assert.equal((await api('GET', '/users')).data.find((u) => u.id === vend.id).whatsapp, '5491123456789');
  assert.equal((await api('PATCH', `/users/${vend.id}`, { whatsapp: '123' })).status, 400);
  const email = `lucia.${RUN}@gustos.com`;
  const contacto = (await api('POST', '/records/contact', { props: { origen_del_contacto: 'Linkedin', firstname: 'Lucía', lastname: `Sol ${RUN}`, email, owner_id: vend.id } })).data;
  const l = (await api('POST', `/documentos/${doc.id}/enlaces`, { email })).data;
  const v = (await visor('POST', `${l.token}/visita`, {})).data.visita;
  const verVisita = async () => (await api('GET', `/documentos/${doc.id}`)).data.visitas.find((x) => x.id === v);
  await esperar(async () => (await verVisita())?.derivada);

  const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
  const gusta = async (pagina, conImagen = true, visita = v) => {
    const fd = new FormData();
    fd.append('visita', visita);
    fd.append('pagina', String(pagina));
    if (conImagen) fd.append('imagen', new File([JPG], 'p.jpg', { type: 'image/jpeg' }));
    const res = await fetch(`${BASE}/d/${l.token}/megusta`, { method: 'POST', body: fd });
    return { status: res.status, data: await res.json() };
  };
  // Le gustó la pág. 3: el enlace para mandar, al comercial dueño del contacto con su WhatsApp.
  const g = await gusta(3);
  assert.equal(g.status, 201, JSON.stringify(g.data));
  assert.match(g.data.url, new RegExp(`/d/${l.token}/g/${g.data.id}$`));
  assert.deepEqual(g.data.comercial, { nombre: vend.name, email: vend.email, whatsapp: '5491123456789' });
  // Otra vez la misma página: el mismo enlace, sin duplicar. Páginas que no existen o visitas ajenas, no.
  const otra = await gusta(3, false);
  assert.deepEqual([otra.status, otra.data.id], [200, g.data.id]);
  assert.equal((await gusta(9)).status, 400);
  assert.equal((await gusta(2, true, 'x'.repeat(24))).status, 404);
  // Por dónde lo mandó.
  assert.equal((await visor('POST', `${l.token}/megusta/${g.data.id}/canal`, JSON.stringify({ canal: 'whatsapp' }), 'text/plain')).status, 200);
  assert.equal((await visor('POST', `${l.token}/megusta/${g.data.id}/canal`, JSON.stringify({ canal: 'fax' }), 'text/plain')).status, 400);

  // Lo que abre el comercial: la página con la imagen (og:image para la vista previa de WhatsApp) y la imagen sola.
  const pag = await visor('GET', `${l.token}/g/${g.data.id}`);
  assert.equal(pag.status, 200);
  const html = pag.data.toString();
  assert.match(html, /Me gustó esto: pág\. 3 de «Catálogo gustos/);
  assert.match(html, new RegExp(`og:image" content="[^"]*/d/${l.token}/g/${g.data.id}\\.jpg"`));
  assert.match(html, /#pagina-3/);
  assert.equal(Buffer.compare((await visor('GET', `${l.token}/g/${g.data.id}.jpg`)).data, JPG), 0);
  assert.equal((await visor('GET', `${l.token}/g/AAAAAAAAAAAAAAAA`)).status, 404);

  // En el Hub: aviso al comercial, evento en la ficha y la tarea de seguimiento en prioridad alta.
  asUser = vend.email;
  const aviso = await esperar(async () => (await api('GET', '/notificaciones?limite=100')).data.items.find((n) => n.document_id === doc.id && n.kind === 'documento_megusta'));
  asUser = null;
  assert.ok(aviso, 'aviso al comercial');
  assert.match(aviso.texto, /le gustó la pág\. 3 de 8 de «Catálogo gustos/);
  const nota = await esperar(async () => (await api('GET', `/records/contact/${contacto.id}/timeline?types=note`)).data.activities.find((a) => /^Le gustó la pág\. 3/.test(a.subject ?? '')));
  assert.ok(nota, 'evento en la ficha');
  const vis = await verVisita();
  assert.equal((await api('GET', `/activities/${vis.tarea_id}`)).data.priority, 'high');

  // El reporte: qué página, de qué visita, por dónde, con la imagen.
  await gusta(6, false);
  const rep = (await api('GET', `/documentos/${doc.id}`)).data;
  assert.deepEqual(rep.megusta.map((x) => [x.pagina, x.session_id, x.canal, x.imagen]).sort(), [[3, v, 'whatsapp', 1], [6, v, null, 0]]);
  assert.equal(Buffer.compare((await api('GET', `/documentos/megusta/${g.data.id}/imagen`)).data, JPG), 0);
});
