// Email marketing desde Claude (src/worker/marketingMcp.ts; pedido de Rodrigo del 04/12/2026): todo el módulo por el
// conector MCP, con los mismos permisos y validaciones que la pantalla.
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
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const rpc = async (tok, method, params) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
const clienteDe = async (u) => {
  const tok = await tokenDe(u);
  const fn = async (name, args = {}) => {
    const r = await rpc(tok, 'tools/call', { name, arguments: args });
    return r.isError ? { error: r.content[0].text } : r.structuredContent;
  };
  fn.herramientas = async () => (await rpc(tok, 'tools/list', {})).tools.map((t) => t.name);
  return fn;
};
const ok = (r) => { assert.ok(!r?.error, r?.error); return r; };

test('marketing por MCP: quién ve qué herramienta', async () => {
  const yo = (await call('GET', '/me')).data;
  const eva = await usuario('eva-mcp', { perfiles: ['marketing'] });
  const vio = await usuario('vio-mcp', { perfiles: ['marketing'], role: 'viewer' });
  const olga = await usuario('olga-mcp', { profile: 'comercial' });
  const pepe = await usuario('pepe-mcp', { profile: 'produccion' });
  const [A, E, V, O, P] = await Promise.all([yo, eva, vio, olga, pepe].map(clienteDe));
  const [la, le, lv, lo, lp] = await Promise.all([A, E, V, O, P].map((c) => c.herramientas()));

  for (const t of ['marketing_opciones', 'marketing_guardar_plantilla', 'marketing_campana_estado', 'marketing_guardar_pie', 'marketing_tope', 'marketing_importar_supresion']) assert.ok(la.includes(t), `admin: ${t}`);
  for (const t of ['marketing_opciones', 'marketing_importar_contactos', 'marketing_guardar_segmento', 'marketing_guardar_plantilla', 'marketing_subir_imagen', 'marketing_campana_estado', 'marketing_pie']) assert.ok(le.includes(t), `marketing: ${t}`);
  for (const t of ['marketing_guardar_pie', 'marketing_tope', 'marketing_importar_supresion', 'marketing_correr_campanas']) assert.ok(!le.includes(t), `marketing no: ${t}`);
  assert.ok(lv.includes('marketing_plantillas'), 'Solo mira ve las de lectura');
  assert.ok(lo.includes('marketing_contacto') && lo.includes('marketing_baja'), 'la comercial ve el estado y registra bajas');
  assert.ok(!lo.some((t) => t.startsWith('marketing_') && !['marketing_contacto', 'marketing_baja'].includes(t)), 'la comercial no ve el resto');
  assert.ok(!lp.some((t) => t.startsWith('marketing_')), 'Producción no ve nada de marketing');
  // Y llamarlas igual da error.
  assert.match((await O('marketing_plantillas')).error, /perfil/);
  assert.match((await P('marketing_contacto', { contact_id: 1 })).error, /perfil/);
  assert.match((await E('marketing_tope', { por_semana: 3 })).error, /perfil/);
  assert.match((await V('marketing_guardar_segmento', { nombre: 'x', tipo: 'fijo' })).error, /solo lectura/);
  ok(await V('marketing_pie'));
});

test('marketing por MCP: de punta a punta (importar, segmento, plantilla, campaña)', async () => {
  const eva = await usuario('eva-e2e', { perfiles: ['marketing'] });
  const mia = await usuario('mia-e2e', { perfiles: ['marketing'] });
  const olga = await usuario('olga-e2e', { profile: 'comercial' });
  const [E, M, O, A] = await Promise.all([eva, mia, olga, (await call('GET', '/me')).data].map(clienteDe));
  assert.equal((await call('PUT', '/marketing/pie', { domicilio: 'Matienzo 1308, Florida' })).status, 200);
  const marca = `Mcp${RUN}`;

  const op = ok(await E('marketing_opciones'));
  assert.ok(op.temas.some((t) => t.clave === 'catalogos'));
  assert.ok(op.plantillas.tipos_de_bloque.includes('seccion') || op.plantillas.tipos_de_bloque.includes('titulo'));
  assert.match(op.texto_confirmacion_importar, /Confirmo/);

  // Revisar e importar con permiso; sin confirmar, no.
  const emails = [`ana.${RUN}@empresa-mcp.com`, `beto.${RUN}@empresa-mcp.com`, `ceci.${RUN}@gmial.com`];
  const rev = ok(await E('marketing_revisar_emails', { emails }));
  assert.ok(rev.problemas.some((p) => p.problema === 'tipeo'), JSON.stringify(rev));
  const filas = [
    { firstname: 'Ana', lastname: marca, email: emails[0], __company: `Empresa ${marca}` },
    { firstname: 'Beto', lastname: marca, email: emails[1] },
    { firstname: 'Dani', lastname: marca },
  ];
  const permiso = { base: 'cliente', temas: ['catalogos'], detalle: 'Clientes 2026 de la planilla de ventas', archivo: 'clientes.csv' };
  assert.match((await E('marketing_importar_contactos', { filas, permiso: { ...permiso, confirmo: false } })).error, /confirmar/);
  assert.match((await O('marketing_importar_contactos', { filas, permiso: { ...permiso, confirmo: true } })).error, /perfil/);
  const imp = ok(await E('marketing_importar_contactos', { filas, permiso: { ...permiso, confirmo: true } }));
  assert.equal(imp.created, 3, JSON.stringify(imp));
  assert.equal(imp.marketing.con_permiso, 2);
  assert.equal(imp.marketing.sin_email, 1);

  const ana = (await call('GET', `/records/contact?q=${encodeURIComponent(emails[0])}`)).data.results[0];
  const beto = (await call('GET', `/records/contact?q=${encodeURIComponent(emails[1])}`)).data.results[0];
  let mk = ok(await E('marketing_contacto', { contact_id: ana.id }));
  assert.equal(mk.estado, 'puede_recibir');
  assert.equal(mk.evidencia.origen, 'importacion');

  // Cambiar a mano pide motivo; la comercial registra una baja y nadie la deshace.
  assert.match((await E('marketing_cambiar_contacto', { contact_id: beto.id, estado: 'pausa' })).error, /motivo|por qué/i);
  ok(await E('marketing_cambiar_contacto', { contact_id: beto.id, temas: ['catalogos', 'eventos'], motivo: 'pidió eventos' }));
  assert.match((await O('marketing_cambiar_contacto', { contact_id: beto.id, estado: 'pausa', motivo: 'x' })).error, /perfil/);
  // La comercial solo toca los contactos que ve: el de Eva no; uno suyo, sí.
  assert.match((await O('marketing_baja', { contact_id: beto.id, motivo: 'x' })).error, /es de eva-e2e/);
  assert.equal((await call('PATCH', `/records/contact/${beto.id}`, { props: { owner_id: olga.id } })).status, 200);
  mk = ok(await O('marketing_baja', { contact_id: beto.id, motivo: 'Lo pidió por teléfono' }));
  assert.equal(mk.estado, 'baja');
  assert.equal((await E('marketing_cambiar_contacto', { contact_id: beto.id, estado: 'puede_recibir', base: 'cliente', temas: ['catalogos'], motivo: 'volvió' })).error?.includes('supresión'), true);
  assert.ok(ok(await E('marketing_supresion', { buscar: emails[1] })).filas.some((f) => f.email === emails[1]));

  // Segmento dinámico y lista fija.
  const regla = { groups: [[{ prop: 'lastname', op: 'contains', value: marca }]] };
  const cuenta = ok(await E('marketing_contar_segmento', { regla, tema: 'catalogos' }));
  assert.equal(cuenta.entran, 1, JSON.stringify(cuenta));
  assert.equal(cuenta.excluidos.suprimido, 1);
  assert.equal(cuenta.excluidos.sin_email, 1);
  const seg = ok(await E('marketing_guardar_segmento', { nombre: `Seg ${marca}`, tipo: 'dinamico', regla }));
  const lista = ok(await E('marketing_guardar_segmento', { nombre: `Lista ${marca}`, tipo: 'fijo' }));
  ok(await E('marketing_lista', { id: lista.id, accion: 'agregar', emails: [emails[0]] }));
  assert.equal(ok(await E('marketing_segmentos')).segmentos.find((s) => s.id === lista.id).miembros, 1);
  ok(await E('marketing_lista', { id: lista.id, accion: 'quitar', ids: [ana.id] }));
  ok(await E('marketing_borrar_segmento', { id: lista.id }));

  // Imagen en base64 (un PNG de 1x1).
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const img = ok(await E('marketing_subir_imagen', { base64: png, tipo: 'image/png' }));
  assert.match(img.url, /\/d\/mk\/img\/[a-f0-9]{32}\.png$/);
  assert.match((await E('marketing_subir_imagen', { base64: png, tipo: 'image/bmp' })).error, /JPG, PNG/);

  // Plantilla con secciones y columnas: la vista previa avisa (antispam incluida) y no trae el HTML salvo que se pida.
  const bloques = [
    { tipo: 'titulo', texto: 'Hola {{nombre|a todos}}', estilo: { alinear: 'center' } },
    { tipo: 'seccion', columnas: [{ bloques: [{ tipo: 'imagen', src: img.url, alt: 'Producto' }] }, { bloques: [{ tipo: 'texto', texto: 'Lo nuevo de **fin de año** para tu equipo.' }] }], anchos: [40, 60] },
    { tipo: 'boton', texto: 'Ver catálogo', url: 'https://formas.shop/novedades' },
  ];
  const vp = ok(await E('marketing_vista_previa', { asunto: 'Novedades de fin de año', preheader: 'Lo nuevo', bloques, contact_id: ana.id }));
  assert.deepEqual(vp.errores, []);
  assert.equal(vp.html, undefined);
  assert.equal(vp.se_puede_guardar, true);
  assert.match(vp.texto, /HOLA ANA/);
  assert.ok(ok(await E('marketing_vista_previa', { asunto: 'x', preheader: 'y', bloques, incluir_html: true })).html.includes('<html'));
  assert.match((await E('marketing_guardar_plantilla', { nombre: `Pl ${marca}`, asunto: 'Hola', preheader: 'x', bloques: [{ tipo: 'texto', texto: 'Hola {{nombre}}' }] })).error, /nombre/);
  const pl = ok(await E('marketing_guardar_plantilla', { nombre: `Pl ${marca}`, asunto: 'Novedades de fin de año', preheader: 'Lo nuevo', bloques }));
  assert.equal(pl.bloques.length, 3);
  // Cambiar solo el asunto deja los bloques.
  const pl2 = ok(await E('marketing_guardar_plantilla', { id: pl.id, asunto: 'Novedades 2027' }));
  assert.equal(pl2.asunto, 'Novedades 2027');
  assert.equal(pl2.bloques.length, 3);
  assert.ok(ok(await E('marketing_plantillas')).plantillas.some((p) => p.id === pl.id && p.filas === 3));
  assert.ok(ok(await E('marketing_pie')).normas.length === 2);
  assert.match((await E('marketing_guardar_pie', { domicilio: 'x' })).error, /perfil/);

  // Campaña: aprobación por otra persona, programación en hora de Argentina y envío en modo prueba.
  assert.match((await E('marketing_guardar_campana', { nombre: 'x', plantilla_id: 999999 })).error, /plantilla/);
  let k = ok(await E('marketing_guardar_campana', { nombre: `Camp ${marca}`, plantilla_id: pl.id, segmento_id: seg.id }));
  assert.equal(k.estado, 'borrador');
  const id = k.id;
  const est = (c, accion, extra = {}) => c('marketing_campana_estado', { id, accion, ...extra });
  assert.match((await est(E, 'pedir_revision')).error, /tema/);
  ok(await E('marketing_guardar_campana', { id, tema: 'catalogos' }));
  const cvp = ok(await E('marketing_campana_vista_previa', { id, contact_id: ana.id }));
  assert.equal(cvp.conteo.entran, 1);
  assert.equal(cvp.html, undefined);
  assert.match(cvp.texto, /utm_source=formas_hub/);
  assert.match((await E('marketing_campana_prueba', { id, emails: ['alguien@gmail.com'] })).error, /casillas de Formas/);
  assert.equal(ok(await est(E, 'pedir_revision')).estado, 'en_revision');
  assert.match((await est(E, 'aprobar')).error, /otra persona/);
  assert.match((await est(M, 'devolver')).error, /qué hay que cambiar/);
  assert.equal(ok(await est(M, 'aprobar')).estado, 'aprobada');
  const dia = new Date(Date.now() + 2 * 86400_000 - 3 * 3600_000).toISOString().slice(0, 10);
  k = ok(await est(E, 'programar', { fecha: `${dia} 09:30` }));
  assert.equal(k.programada_para, `${dia}T12:30:00.000Z`);
  assert.equal(ok(await est(E, 'desprogramar')).estado, 'aprobada');
  k = ok(await est(E, 'programar', { ahora: true }));
  assert.equal(k.estado, 'enviada');
  assert.equal(k.modo, 'prueba');
  assert.equal(k.envios.simulado, 1);
  assert.equal(ok(await E('marketing_campana_envios', { id, estado: 'simulado' })).envios.length, 1);
  assert.ok(ok(await E('marketing_campanas')).campanas.some((c) => c.id === id));

  // «Aprueba sus propias campañas» (17/12/2026): mirarlo, Marketing; darlo o sacarlo, solo un administrador (como la pantalla).
  assert.ok(Array.isArray(ok(await E('marketing_aprueba_propias')).aprueban_propias));
  assert.ok((await E('marketing_aprueba_propias', { usuario_id: eva.id, si: true })).error, 'no se lo da uno mismo');
  assert.ok(ok(await A('marketing_aprueba_propias', { usuario_id: eva.id, si: true })).aprueban_propias.some((u) => u.id === eva.id));
  assert.ok(!ok(await A('marketing_aprueba_propias', { usuario_id: eva.id, si: false })).aprueban_propias.some((u) => u.id === eva.id));

  // Copiar: como campaña nueva en borrador y como plantilla.
  const copia = ok(await E('marketing_campana_copiar', { id, como: 'campana' }));
  assert.equal(copia.estado, 'borrador');
  const comoPl = ok(await E('marketing_campana_copiar', { id, como: 'plantilla', nombre: `De camp ${marca}` }));
  assert.equal(comoPl.nombre, `De camp ${marca}`);
  ok(await E('marketing_borrar_campana', { id: copia.id }));
  ok(await E('marketing_borrar_plantilla', { id: comoPl.id }));

  // La IA del editor (por la misma ruta que la pantalla): el cupo, y los pedidos incompletos no gastan.
  const cupo = ok(await E('marketing_ia'));
  assert.equal(cupo.tope, 50);
  assert.match((await E('marketing_ia', { accion: 'seccion', plantilla_id: pl.id })).error, /sección/);
  assert.equal(ok(await E('marketing_ia')).usados, cupo.usados);
  assert.match((await O('marketing_ia')).error, /perfil/);

  // Lo de administradores.
  assert.equal(ok(await A('marketing_tope')).por_semana >= 1, true);
  ok(await A('marketing_correr_campanas'));
});

test('segmentos sugeridos: pantalla y conector, cada regla cuenta y se puede guardar', async () => {
  const eva = await usuario('eva-sug', { perfiles: ['marketing'] });
  const olga = await usuario('olga-sug', { profile: 'comercial' });
  const H = { 'x-dev-user': eva.email };
  assert.equal((await call('GET', '/marketing/segmentos/sugeridos', undefined, { 'x-dev-user': olga.email })).status, 403);
  const r = await call('GET', '/marketing/segmentos/sugeridos', undefined, H);
  assert.equal(r.status, 200);
  const { sugeridos, buenas_practicas } = r.data;
  assert.ok(sugeridos.length >= 8 && buenas_practicas.length >= 3);
  for (const s of sugeridos) {
    assert.equal(s.tipo, 'dinamico');
    assert.ok(s.para_que && s.consejo, s.clave);
    const c = await call('POST', '/marketing/segmentos/contar', { tipo: 'dinamico', regla: s.regla, exclusiones: s.exclusiones, tema: s.tema, limite: 1 }, H);
    assert.equal(c.status, 200, `${s.clave}: ${JSON.stringify(c.data)}`);
  }
  // Guardar uno con otro nombre (para no chocar con otras corridas) y por el conector.
  const x = sugeridos.find((s) => s.clave === 'clientes_12m');
  const g = await call('POST', '/marketing/segmentos', { nombre: `${x.nombre} ${RUN}`, tipo: 'dinamico', regla: x.regla, exclusiones: x.exclusiones }, H);
  assert.equal(g.status, 200, JSON.stringify(g.data));
  const E = await clienteDe(eva);
  const O = await clienteDe(olga);
  assert.ok((await E.herramientas()).includes('marketing_segmentos_sugeridos'));
  assert.ok(!(await O.herramientas()).includes('marketing_segmentos_sugeridos'));
  const m = ok(await E('marketing_segmentos_sugeridos'));
  assert.equal(m.sugeridos.length, sugeridos.length);
});
