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

// Parte 2: importar con permiso. DNS simulado en el puerto 8792 (DNS_API_URL en .dev.vars): «nada.com.ar» no existe.
import http from 'node:http';
function dnsFalso() {
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const name = u.searchParams.get('name'); const type = u.searchParams.get('type');
    const body = name.startsWith('nada') ? { Status: 3 } : { Status: 0, Answer: [{ type: type === 'MX' ? 15 : 1 }] };
    res.setHeader('content-type', 'application/dns-json'); res.end(JSON.stringify(body));
  });
  return new Promise((r) => srv.listen(8792, () => r(srv)));
}

test('email marketing: importar revisa los mails y aplica el permiso con confirmación', async () => {
  const srv = await dnsFalso();
  try {
    const eva = await usuario('eva-imp', { perfiles: ['marketing'] });
    const olga = await usuario('olga-imp', { profile: 'comercial' });
    const E = { 'x-dev-user': eva.email };
    // Uno ya dado de baja.
    await call('POST', '/marketing/supresion/importar', { filas: [{ email: `baja.imp.${RUN}@empresa.com`, motivo: 'baja' }] });

    const emails = [`ok.${RUN}@empresa.com`, `tipeo.${RUN}@gmial.com`, 'mal escrito', `x.${RUN}@nada${RUN}.com.ar`, `ok.${RUN}@empresa.com`, `baja.imp.${RUN}@empresa.com`, `info@sector${RUN}.com`, ''];
    const rev = (await call('POST', '/marketing/revisar-emails', { emails }, E)).data;
    assert.equal(rev.total, 7, JSON.stringify(rev));
    assert.equal(rev.invalidos, 1);
    assert.equal(rev.tipeos, 1);
    assert.equal(rev.problemas.find((p) => p.problema === 'tipeo').sugerencia, `tipeo.${RUN}@gmail.com`);
    assert.equal(rev.sin_correo, 1);
    assert.equal(rev.duplicados, 1);
    assert.equal(rev.suprimidos, 1);
    assert.equal(rev.de_sector, 1);
    assert.equal(rev.problemas.find((p) => p.problema === 'invalido').fila, 3, 'la fila es la posición en el archivo');
    assert.equal((await call('POST', '/marketing/revisar-emails', { emails }, { 'x-dev-user': olga.email })).status, 403);

    // Permiso al importar: sin confirmar, no.
    const filas = [{ firstname: 'Ok', lastname: `Imp ${RUN}`, email: `ok.${RUN}@empresa.com` }, { firstname: 'Baja', lastname: `Imp ${RUN}`, email: `baja.imp.${RUN}@empresa.com` }, { firstname: 'Sin', lastname: `Mail ${RUN}` }];
    const mk = { base: 'evento', temas: ['eventos'], detalle: 'Inscriptos a la feria', archivo: 'feria.csv' };
    assert.equal((await call('POST', '/import/contact', { rows: filas, marketing: { ...mk, confirmo: false } }, E)).status, 400);
    assert.equal((await call('POST', '/import/contact', { rows: filas, marketing: { ...mk, detalle: '', confirmo: true } }, E)).status, 400);
    const r = (await call('POST', '/import/contact', { rows: filas, marketing: { ...mk, confirmo: true }, desde_fila: 1 }, E)).data;
    assert.deepEqual(r.marketing, { con_permiso: 1, ya_tenia: 0, suprimido: 1, sin_email: 1 }, JSON.stringify(r));

    const buscar = async (q) => (await call('GET', `/records/contact?q=${encodeURIComponent(q)}`, undefined, E)).data.results[0];
    const ok = await buscar(`ok.${RUN}@empresa.com`);
    let m = (await call('GET', `/records/contact/${ok.id}/marketing`, undefined, E)).data;
    assert.equal(m.estado, 'puede_recibir');
    assert.equal(m.base, 'evento');
    assert.equal(m.evidencia.archivo, 'feria.csv');
    assert.equal(m.evidencia.confirmado_por, eva.name);
    assert.ok(m.evidencia.confirmacion.startsWith('Confirmo'));
    assert.equal(m.evidencia.fila, 2);
    assert.ok(m.historial.some((h) => h.origen === 'importacion'));
    const baja = await buscar(`baja.imp.${RUN}@empresa.com`);
    m = (await call('GET', `/records/contact/${baja.id}/marketing`, undefined, E)).data;
    assert.equal(m.estado, 'baja', 'la supresión manda aunque se importe con permiso');

    // Importar sin permiso no le saca el permiso a quien ya lo tenía; otra vez con permiso, «ya lo tenía».
    await call('POST', '/import/contact', { rows: [filas[0]] }, E);
    assert.equal((await call('GET', `/records/contact/${ok.id}/marketing`, undefined, E)).data.estado, 'puede_recibir');
    const r2 = (await call('POST', '/import/contact', { rows: [filas[0]], marketing: { ...mk, confirmo: true } }, E)).data;
    assert.equal(r2.marketing.ya_tenia, 1);
    // Empresas: el permiso va con los contactos.
    assert.equal((await call('POST', '/import/company', { rows: [], marketing: { ...mk, confirmo: true } })).status, 400);
  } finally { srv.close(); }
});

// Parte 3 (src/worker/segmentos.ts): segmentos con los filtros del CRM, listas fijas, conteo con exclusiones y perfiles.
test('email marketing: segmentos y listas con conteo y exclusiones', async () => {
  const eva = await usuario('eva-seg', { perfiles: ['marketing'] });
  const vio = await usuario('vio-seg', { perfiles: ['marketing'], role: 'viewer' });
  const olga = await usuario('olga-seg', { profile: 'comercial' });
  const E = { 'x-dev-user': eva.email };
  const V = { 'x-dev-user': vio.email };
  const O = { 'x-dev-user': olga.email };
  const marca = `Seg${RUN}`;
  const permiso = async (c, temas) => {
    const r = await call('PATCH', `/records/contact/${c.id}/marketing`, { estado: 'puede_recibir', base: 'cliente', temas, motivo: 'cliente de hace años' }, E);
    assert.equal(r.status, 200, JSON.stringify(r.data));
  };
  const a = await crear({ firstname: 'Ana', lastname: marca, email: `ana.${RUN}@empresa-seg.com` });
  const b = await crear({ firstname: 'Beto', lastname: marca, email: `beto.${RUN}@empresa-seg.com` });
  const cc = await crear({ firstname: 'Ceci', lastname: marca, email: `ceci.${RUN}@empresa-seg.com` });
  const d = await crear({ firstname: 'Dani', lastname: marca, email: `dani.${RUN}@empresa-seg.com` });
  const e = await crear({ firstname: 'Ema', lastname: marca, email: `ema.${RUN}@formas.ar` });
  const f = await crear({ firstname: 'Fede', lastname: marca });
  await permiso(a, ['catalogos']);
  await permiso(b, ['eventos']);
  await permiso(d, ['catalogos']);
  await permiso(e, ['catalogos']);
  assert.equal((await call('POST', `/records/contact/${d.id}/marketing/baja`, { motivo: 'Lo pidió por mail' }, E)).status, 200);

  // Perfiles: Marketing y Admin; la comercial no; Solo mira ve pero no arma.
  assert.equal((await call('GET', '/marketing/segmentos', undefined, O)).status, 403);
  assert.equal((await call('GET', '/marketing/segmentos', undefined, V)).status, 200);
  const regla = { groups: [[{ prop: 'lastname', op: 'contains', value: marca }]] };
  assert.equal((await call('POST', '/marketing/segmentos', { nombre: `X ${RUN}`, tipo: 'dinamico', regla }, V)).status, 403);
  assert.equal((await call('POST', '/marketing/segmentos', { nombre: `X ${RUN}`, tipo: 'dinamico', regla: { groups: [] } }, E)).status, 400, 'sin filtros');
  assert.equal((await call('POST', '/marketing/segmentos', { nombre: `X ${RUN}`, tipo: 'dinamico', regla: { groups: [[{ prop: 'no_existe', op: 'eq', value: 1 }]] } }, E)).status, 400, 'propiedad que no existe');

  // «Activos» viene con el Hub y no se borra.
  const lista0 = (await call('GET', '/marketing/segmentos', undefined, E)).data.segmentos;
  const activos = lista0.find((s) => s.sistema);
  assert.equal(activos?.nombre, 'Activos');
  assert.equal((await call('DELETE', `/marketing/segmentos/${activos.id}`, undefined, E)).status, 400);
  assert.equal((await call('POST', '/marketing/segmentos/contar', { segmento_id: activos.id }, E)).status, 200);

  // Segmento dinámico: los 6 cumplen la regla; entran los que pueden recibir, cada uno con su motivo si no.
  const seg = await call('POST', '/marketing/segmentos', { nombre: `Clientes ${RUN}`, tipo: 'dinamico', regla, exclusiones: { internos: true, negocio_abierto: true } }, E);
  assert.equal(seg.status, 200, JSON.stringify(seg.data));
  assert.equal((await call('POST', '/marketing/segmentos', { nombre: `clientes ${RUN}`, tipo: 'fijo' }, E)).status, 409, 'nombre repetido');
  let k = (await call('POST', '/marketing/segmentos/contar', { segmento_id: seg.data.id }, E)).data;
  assert.equal(k.total, 6);
  assert.equal(k.entran, 2, JSON.stringify(k));
  assert.deepEqual(k.muestra.map((m) => m.id).sort(), [a.id, b.id].sort());
  assert.equal(k.excluidos.sin_permiso, 1);
  assert.equal(k.excluidos.suprimido, 1);
  assert.equal(k.excluidos.interno, 1);
  assert.equal(k.excluidos.sin_email, 1);
  // Para un tema: el que no lo tiene queda afuera.
  k = (await call('POST', '/marketing/segmentos/contar', { segmento_id: seg.data.id, tema: 'catalogos' }, E)).data;
  assert.equal(k.entran, 1);
  assert.equal(k.excluidos.sin_tema, 1);
  // Ver a los excluidos por un motivo.
  k = (await call('POST', '/marketing/segmentos/contar', { segmento_id: seg.data.id, ver: 'suprimido' }, E)).data;
  assert.deepEqual(k.muestra.map((m) => m.id), [d.id]);
  // Sin excluir internos, Ema entra; contar lo que se está armando, sin guardar.
  k = (await call('POST', '/marketing/segmentos/contar', { tipo: 'dinamico', regla, exclusiones: {} }, E)).data;
  assert.equal(k.entran, 3);

  // Lista fija: por id y por mail; los que no son contactos se avisan.
  const lista = (await call('POST', '/marketing/segmentos', { nombre: `Feria ${RUN}`, tipo: 'fijo' }, E)).data;
  let r = await call('POST', `/marketing/segmentos/${lista.id}/contactos`, { ids: [a.id], emails: [` BETO.${RUN}@empresa-seg.com`, `nadie.${RUN}@x.com`] }, E);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.agregados, 2);
  assert.deepEqual(r.data.no_encontrados, [`nadie.${RUN}@x.com`]);
  r = await call('POST', `/marketing/segmentos/${lista.id}/contactos`, { ids: [a.id, cc.id] }, E);
  assert.equal(r.data.agregados, 1);
  assert.equal(r.data.ya_estaban, 1);
  k = (await call('POST', '/marketing/segmentos/contar', { segmento_id: lista.id }, E)).data;
  assert.equal(k.total, 3);
  assert.equal(k.entran, 2);
  assert.equal((await call('POST', `/marketing/segmentos/${seg.data.id}/contactos`, { ids: [f.id] }, E)).status, 400, 'a un segmento no se agrega a mano');
  // En la ficha, las listas en las que está.
  const m = (await call('GET', `/records/contact/${a.id}/marketing`, undefined, E)).data;
  assert.deepEqual(m.listas.map((l) => l.nombre), [`Feria ${RUN}`]);

  // Excluir otra lista: los de la feria quedan afuera del segmento.
  r = await call('PUT', `/marketing/segmentos/${seg.data.id}`, { exclusiones: { internos: true, segmentos: [lista.id] } }, E);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  k = (await call('POST', '/marketing/segmentos/contar', { segmento_id: seg.data.id }, E)).data;
  assert.equal(k.entran, 0);
  assert.equal(k.excluidos.otro_segmento, 2);

  // Quitar y borrar.
  assert.equal((await call('POST', `/marketing/segmentos/${lista.id}/quitar`, { ids: [a.id] }, E)).data.quitados, 1);
  assert.equal((await call('DELETE', `/marketing/segmentos/${lista.id}`, undefined, E)).status, 200);
  assert.equal((await call('GET', `/marketing/segmentos/${lista.id}`, undefined, E)).status, 404);
});

// Parte 4 (src/worker/plantillas.ts): plantillas por bloques, variables con valor por defecto, pie legal fijo, imágenes.
test('email marketing: plantillas, vista previa, pie legal e imágenes', async () => {
  const eva = await usuario('eva-pl', { perfiles: ['marketing'] });
  const vio = await usuario('vio-pl', { perfiles: ['marketing'], role: 'viewer' });
  const olga = await usuario('olga-pl', { profile: 'comercial' });
  const E = { 'x-dev-user': eva.email };
  const V = { 'x-dev-user': vio.email };
  const O = { 'x-dev-user': olga.email };
  const base = {
    nombre: `Novedades ${RUN}`, asunto: '{{nombre|Hola}}, llegó el catálogo', preheader: 'Lo nuevo de fin de año',
    bloques: [
      { tipo: 'titulo', texto: 'Hola {{nombre|a todos}}' },
      { tipo: 'texto', texto: 'Mirá lo nuevo para **{{empresa}}**: [entrá acá](https://formas.shop/novedades).' },
      { tipo: 'boton', texto: 'Ver más', url: 'https://formas.shop' },
      { tipo: 'firma' },
    ],
  };
  const vista = async (p, h = E) => call('POST', '/marketing/plantillas/vista-previa', p, h);

  // Perfiles.
  assert.equal((await call('GET', '/marketing/plantillas', undefined, O)).status, 403);
  assert.equal((await call('GET', '/marketing/plantillas', undefined, V)).status, 200);
  assert.equal((await call('POST', '/marketing/plantillas', base, V)).status, 403);

  // Vista previa: datos de ejemplo, valores por defecto, texto plano y pie legal.
  let v = (await vista(base)).data;
  assert.deepEqual(v.errores, []);
  assert.equal(v.asunto, 'Lucía, llegó el catálogo');
  assert.match(v.html, /Hola Lucía/);
  assert.match(v.html, /<strong>Acme S\.A\.<\/strong>/);
  assert.match(v.html, /\/d\/formas-logo-white\.png/);
  assert.match(v.html, /Darme de baja/);
  assert.match(v.html, /Lucía|Martina Gómez/);
  assert.match(v.texto, /Ley 25\.326, art\. 27, inc\. 3/);
  assert.match(v.texto, /entrá acá \(https:\/\/formas\.shop\/novedades\)/);
  v = (await vista({ ...base, ver: 'vacio' })).data;
  assert.equal(v.asunto, 'Hola, llegó el catálogo');
  assert.match(v.html, /Hola a todos/);
  assert.match(v.html, /tu empresa/);
  assert.match(v.html, /El equipo de Formas/);
  assert.doesNotMatch(v.html + v.asunto + v.texto, /\{\{\s*[a-z]/i);

  // Lo que no deja guardar: variable sin valor por defecto, variable que no existe, links sin https o acortados,
  // imagen sin texto alternativo y un mail que es solo una imagen.
  const errores = async (bloques, extra = {}) => (await vista({ ...base, ...extra, bloques })).data.errores.join(' ');
  assert.match(await errores([{ tipo: 'texto', texto: 'Hola {{nombre}},' }]), /valor por defecto/);
  assert.match(await errores([{ tipo: 'texto', texto: 'Hola {{cargo|x}}' }]), /no es una variable/);
  assert.match(await errores([{ tipo: 'boton', texto: 'Ir', url: 'http://formas.shop' }, { tipo: 'firma' }]), /https/);
  assert.match(await errores([{ tipo: 'boton', texto: 'Ir', url: 'https://bit.ly/abc' }, { tipo: 'firma' }]), /acortadores/);
  assert.match(await errores([{ tipo: 'imagen', src: 'https://formas.shop/a.png', alt: '' }]), /texto alternativo/);
  assert.match(await errores([{ tipo: 'imagen', src: 'https://formas.shop/a.png', alt: 'Promo' }]), /solo imágenes/);
  assert.match(await errores(base.bloques, { asunto: '' }), /Falta el asunto/);
  assert.match((await vista({ ...base, asunto: 'OFERTA IMPERDIBLE PARA VOS' })).data.avisos.join(' '), /mayúsculas/);

  // Guardar: con errores no; bien, sí. Editar y borrar.
  assert.equal((await call('POST', '/marketing/plantillas', { ...base, bloques: [{ tipo: 'texto', texto: 'Hola {{nombre}}' }] }, E)).status, 400);
  const g = await call('POST', '/marketing/plantillas', base, E);
  assert.equal(g.status, 200, JSON.stringify(g.data));
  assert.equal(g.data.bloques.length, 4);
  const up = await call('PUT', `/marketing/plantillas/${g.data.id}`, { ...base, asunto: 'Cambiado {{nombre|}}y listo' }, E);
  assert.equal(up.status, 400, 'nombre sin valor por defecto (vacío)');
  assert.equal((await call('PUT', `/marketing/plantillas/${g.data.id}`, { ...base, asunto: 'Novedades de diciembre' }, E)).data.asunto, 'Novedades de diciembre');
  assert.ok((await call('GET', '/marketing/plantillas', undefined, V)).data.plantillas.some((p) => p.id === g.data.id));

  // Pie legal: lo cambia solo Admin, queda registrado y sale en todos los mails; el motivo, según la base del contacto.
  assert.equal((await call('PUT', '/marketing/pie', { domicilio: 'x' }, E)).status, 403);
  const dom = `Av. Siempreviva ${RUN}, CABA`;
  const pie = await call('PUT', '/marketing/pie', { domicilio: dom, motivos: { evento: `nos conociste en una feria ${RUN}` } });
  assert.equal(pie.status, 200, JSON.stringify(pie.data));
  assert.ok(pie.data.cambios.length >= 1);
  assert.equal((await call('PUT', '/marketing/pie', { razon_social: '' })).status, 400);
  const c = await crear({ firstname: '', lastname: `Pl ${RUN}`, email: `pl.${RUN}@empresa-pl.com`, owner_id: olga.id });
  assert.equal((await call('PATCH', `/records/contact/${c.id}/marketing`, { estado: 'puede_recibir', base: 'evento', temas: ['eventos'], motivo: 'feria' }, E)).status, 200);
  v = (await vista({ ...base, contact_id: c.id })).data;
  assert.match(v.html, new RegExp(`Av\\. Siempreviva ${RUN}`));
  assert.match(v.html, new RegExp(`nos conociste en una feria ${RUN}`));
  assert.match(v.html, /Hola a todos/, 'sin nombre: el valor por defecto');
  assert.match(v.html, new RegExp(`olga-pl ${RUN}`), 'firma del comercial del contacto');
  assert.match(v.html, new RegExp(`olga-pl\\.${RUN}@formas\\.ar`), 'con su mail');
  assert.ok(!v.avisos.some((a) => /domicilio/.test(a)));

  // Imágenes: se suben a R2 y se ven sin login en /d/mk/img/…
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const fd = new FormData();
  fd.append('imagen', new Blob([png], { type: 'image/png' }), 'pixel.png');
  const sub = await fetch(`${CRM}/api/marketing/imagenes`, { method: 'POST', body: fd, headers: E });
  const subData = await sub.json();
  assert.equal(sub.status, 200, JSON.stringify(subData));
  const img = await fetch(`${CRM}${new URL(subData.url).pathname}`);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/png');
  const mal = new FormData();
  mal.append('imagen', new Blob(['hola'], { type: 'text/plain' }), 'a.txt');
  assert.equal((await fetch(`${CRM}/api/marketing/imagenes`, { method: 'POST', body: mal, headers: E })).status, 400);
  assert.equal((await fetch(`${CRM}/d/mk/img/nada.exe`)).status, 404);

  assert.equal((await call('DELETE', `/marketing/plantillas/${g.data.id}`, undefined, E)).status, 200);
  assert.equal((await call('GET', `/marketing/plantillas/${g.data.id}`, undefined, E)).status, 404);
});

test('email marketing: campañas con aprobación de otra persona, programación y envío simulado', async (t) => {
  const http = await import('node:http');
  const eva = await usuario('eva-cam', { perfiles: ['marketing'] });
  const mia = await usuario('mia-cam', { perfiles: ['marketing'] });
  const vio = await usuario('vio-cam', { perfiles: ['marketing'], role: 'viewer' });
  const olga = await usuario('olga-cam', { profile: 'comercial' });
  const E = { 'x-dev-user': eva.email };
  const M = { 'x-dev-user': mia.email };
  const V = { 'x-dev-user': vio.email };
  const O = { 'x-dev-user': olga.email };
  const marca = `Cam${RUN}`;
  assert.equal((await call('PUT', '/marketing/pie', { domicilio: 'Matienzo 1308, Florida' })).status, 200);
  const permiso = async (c, temas) => assert.equal((await call('PATCH', `/records/contact/${c.id}/marketing`, { estado: 'puede_recibir', base: 'cliente', temas, motivo: 'cliente' }, E)).status, 200);
  const a = await crear({ firstname: 'Ana', lastname: marca, email: `ana.${RUN}@empresa-cam.com` });
  const b = await crear({ firstname: 'Beto', lastname: marca, email: `beto.${RUN}@empresa-cam.com` });
  const c = await crear({ firstname: 'Ceci', lastname: marca, email: `ceci.${RUN}@empresa-cam.com` });
  const d = await crear({ firstname: 'Dani', lastname: marca, email: `dani.${RUN}@empresa-cam.com` });
  await crear({ firstname: 'Ema', lastname: marca, email: `ema.${RUN}@empresa-cam.com` });   // sin permiso
  await permiso(a, ['catalogos']); await permiso(b, ['catalogos']); await permiso(c, ['eventos']); await permiso(d, ['catalogos']);
  const seg = (await call('POST', '/marketing/segmentos', { nombre: `Camp ${RUN}`, tipo: 'dinamico', regla: { groups: [[{ prop: 'lastname', op: 'contains', value: marca }]] } }, E)).data;
  const pl = (await call('POST', '/marketing/plantillas', { nombre: `Pl cam ${RUN}`, asunto: 'Novedades de fin de año', preheader: 'Lo nuevo',
    bloques: [{ tipo: 'titulo', texto: 'Hola {{nombre|a todos}}' }, { tipo: 'boton', texto: 'Ver más', url: 'https://formas.shop/novedades' }] }, E)).data;
  assert.ok(pl.id && seg.id);

  // Perfiles: Marketing y Admin; la comercial no; Solo mira ve pero no arma.
  assert.equal((await call('GET', '/marketing/campanas', undefined, O)).status, 403);
  assert.equal((await call('GET', '/marketing/campanas', undefined, V)).status, 200);
  assert.equal((await call('POST', '/marketing/campanas', { nombre: 'x', plantilla_id: pl.id }, V)).status, 403);
  assert.equal((await call('POST', '/marketing/campanas', { nombre: 'x', plantilla_id: 999999 }, E)).status, 400);

  const nueva = await call('POST', '/marketing/campanas', { nombre: `Fin de año ${RUN}`, plantilla_id: pl.id, segmento_id: seg.id }, E);
  assert.equal(nueva.status, 200, JSON.stringify(nueva.data));
  let k = nueva.data;
  assert.equal(k.estado, 'borrador');
  assert.equal(k.asunto, 'Novedades de fin de año', 'copia el contenido de la plantilla');
  assert.equal(k.remitente, 'Formas');
  assert.match(k.utm_campaign, new RegExp(`^fin-de-ano-${RUN.toLowerCase()}-${k.id}$`));
  const id = k.id;
  const P = (accion, body = {}, h = E) => call('POST', `/marketing/campanas/${id}/${accion}`, body, h);

  // Sin tema no se pide revisión.
  let r = await P('revision');
  assert.equal(r.status, 400);
  assert.match(r.data.error, /tema/);
  k = (await call('PUT', `/marketing/campanas/${id}`, { tema: 'catalogos', remitente_user_id: eva.id }, E)).data;
  assert.equal(k.remitente, `eva-cam de Formas`);

  // Vista previa: UTM en los links y el conteo con el tema.
  const vp = (await P('vista-previa', { contact_id: a.id })).data;
  assert.deepEqual(vp.errores, []);
  assert.match(vp.html, new RegExp(`utm_campaign=${k.utm_campaign}&amp;utm_content=link-1`));
  assert.match(vp.texto, /formas\.shop\/novedades\?utm_source=formas_hub/);
  assert.match(vp.html, /Hola Ana/);
  assert.equal(vp.conteo.entran, 3, 'Ana, Beto y Dani (Ceci es de otro tema, Ema no tiene permiso)');

  // Revisión y aprobación por otra persona (CAM-03).
  r = await P('revision');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.estado, 'en_revision');
  assert.equal(r.data.aprueba_otro, true);
  assert.equal((await P('aprobar')).status, 403, 'quien la armó no la aprueba');
  assert.equal((await P('aprobar', {}, V)).status, 403, 'Solo mira no aprueba');
  assert.equal((await P('devolver', {}, M)).status, 400, 'devolver pide motivo');
  r = await P('aprobar', {}, M);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.estado, 'aprobada');
  assert.equal(r.data.aprobo, `mia-cam ${RUN}`);

  // Programar en hora de Argentina; cambiar algo después la devuelve a revisión.
  assert.equal((await P('programar', { fecha: '2020-01-01 10:00' })).status, 400, 'hora pasada');
  const dia = new Date(Date.now() + 2 * 86400_000 - 3 * 3600_000).toISOString().slice(0, 10);
  r = await P('programar', { fecha: `${dia} 09:30` });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.estado, 'programada');
  assert.equal(r.data.programada_para, `${dia}T12:30:00.000Z`, '09:30 de Argentina son las 12:30 UTC');
  assert.equal((await call('POST', '/marketing/campanas/correr')).status, 200);
  assert.equal((await call('GET', `/marketing/campanas/${id}`, undefined, E)).data.estado, 'programada', 'todavía no es la hora');
  r = await call('PUT', `/marketing/campanas/${id}`, { asunto: 'Novedades 2027' }, E);
  assert.equal(r.data.estado, 'en_revision');
  assert.equal(r.data.programada_para, null);
  assert.ok(r.data.eventos.some((e) => e.accion === 'volvio_a_revision'));
  assert.equal((await call('PUT', `/marketing/campanas/${id}`, { nombre: `Fin de año ${RUN}` }, E)).data.estado, 'en_revision');
  assert.equal((await P('aprobar', {}, M)).data.estado, 'aprobada');
  assert.equal((await P('programar', { fecha: `${dia} 09:30` })).data.estado, 'programada');
  assert.equal((await P('desprogramar')).data.estado, 'aprobada');

  // Mandar ahora: en modo prueba no sale nada; quedan simulados (CAM-05: una vez por casilla, aunque se corra de nuevo).
  r = await P('programar', { ahora: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.estado, 'enviada');
  assert.equal(r.data.modo, 'prueba');
  assert.equal(r.data.envios.simulado, 3);
  assert.equal(r.data.resumen.excluidos.sin_tema, 1);
  assert.equal(r.data.resumen.excluidos.sin_permiso, 1);
  assert.equal((await call('POST', '/marketing/campanas/correr')).status, 200);
  assert.equal((await call('GET', `/marketing/campanas/${id}`, undefined, E)).data.envios.simulado, 3, 'no duplica');
  assert.equal((await call('PUT', `/marketing/campanas/${id}`, { asunto: 'otro' }, E)).status, 409, 'ya salió');
  const lista = (await call('GET', `/marketing/campanas/${id}/envios`, undefined, V)).data.envios;
  assert.deepEqual(lista.map((x) => x.email).sort(), ['ana', 'beto', 'dani'].map((n) => `${n}.${RUN}@empresa-cam.com`));

  // Tope de la semana (CAM-06): con tope 1, la copia se saltea a los que ya recibieron. Dani se dio de baja: no entra.
  assert.equal((await call('PUT', '/marketing/campanas/tope', { por_semana: 1 }, E)).status, 403, 'el tope lo cambia Admin');
  assert.equal((await call('PUT', '/marketing/campanas/tope', { por_semana: 1 })).status, 200);
  try {
    assert.equal((await call('POST', `/records/contact/${d.id}/marketing/baja`, { motivo: 'Lo pidió' }, E)).status, 200);
    const copia = (await P('duplicar')).data;
    assert.equal(copia.estado, 'borrador');
    assert.equal(copia.segmento_id, seg.id);
    const Q = (accion, body = {}, h = E) => call('POST', `/marketing/campanas/${copia.id}/${accion}`, body, h);
    assert.equal((await Q('revision', {}, M)).status, 200);
    assert.equal((await Q('aprobar', {}, M)).status, 403, 'quien pidió la revisión no aprueba');
    assert.equal((await Q('aprobar')).status, 403, 'quien la creó tampoco');
    assert.equal((await Q('aprobar', {}, {})).status, 200, 'un administrador sí');
    const fin = (await Q('programar', { ahora: true })).data;
    assert.equal(fin.estado, 'enviada');
    assert.equal(fin.envios.simulado, 0);
    assert.equal(fin.envios.salteados.tope, 2);
    assert.equal(fin.resumen.excluidos.suprimido, 1);

    // «Aprueba sus propias campañas» (17/12/2026, para el gerente de marketing): lo da solo un administrador, y con la marca
    // quien la armó y pidió la revisión la aprueba; los controles corren igual y queda en el historial.
    assert.equal((await call('PATCH', `/users/${eva.id}`, { aprueba_propias_campanas: true }, E)).status, 403, 'no se lo da uno mismo');
    assert.equal((await call('PATCH', `/users/${vio.id}`, { aprueba_propias_campanas: true })).status, 400, 'Solo mira no aprueba');
    assert.equal((await call('PATCH', `/users/${eva.id}`, { aprueba_propias_campanas: true })).status, 200);
    try {
      assert.ok((await call('GET', '/marketing/campanas', undefined, E)).data.aprueban_propias.some((u) => u.id === eva.id));
      const suya = (await P('duplicar')).data;
      const S = (accion, body = {}, h = E) => call('POST', `/marketing/campanas/${suya.id}/${accion}`, body, h);
      const rev = (await S('revision')).data;
      assert.equal(rev.aprueba_otro, false);
      assert.equal(rev.aprueba_propia, true);
      assert.equal(rev.puede.aprobar, true);
      const ap = await S('aprobar');
      assert.equal(ap.status, 200, JSON.stringify(ap.data));
      assert.equal(ap.data.estado, 'aprobada');
      assert.equal(ap.data.aprobo, `eva-cam ${RUN}`);
      assert.equal(ap.data.eventos.find((e) => e.accion === 'aprobada').detalle.propia, true);
      // Mia, sin la marca, sigue sin poder aprobar lo suyo.
      const deMia = (await call('POST', `/marketing/campanas/${suya.id}/duplicar`, {}, M)).data;
      assert.equal((await call('POST', `/marketing/campanas/${deMia.id}/revision`, {}, M)).data.aprueba_otro, true);
      assert.equal((await call('POST', `/marketing/campanas/${deMia.id}/aprobar`, {}, M)).status, 403);
      for (const x of [suya.id, deMia.id]) assert.equal((await call('POST', `/marketing/campanas/${x}/cancelar`, {}, E)).status, 200);
    } finally {
      await call('PATCH', `/users/${eva.id}`, { aprueba_propias_campanas: false });
    }

    // Cancelar y borrar; guardar el mail como plantilla (CAM-11).
    const otra = (await P('duplicar')).data;
    assert.equal((await call('POST', `/marketing/campanas/${otra.id}/cancelar`, {}, E)).data.estado, 'cancelada');
    assert.equal((await call('DELETE', `/marketing/campanas/${otra.id}`, undefined, E)).status, 200);
    assert.equal((await call('GET', `/marketing/campanas/${otra.id}`, undefined, E)).status, 404);
    const comoPl = await P('como-plantilla', { nombre: `Desde campaña ${RUN}` });
    assert.equal(comoPl.status, 200, JSON.stringify(comoPl.data));
    assert.equal(comoPl.data.asunto, 'Novedades 2027');
  } finally {
    await call('PUT', '/marketing/campanas/tope', { por_semana: 2 });
  }

  // Prueba (CAM-02): solo a casillas de Formas, desde la casilla de quien la pide, con los datos de un contacto real.
  assert.equal((await P('prueba', { emails: ['alguien@gmail.com'] })).status, 400);
  const sent = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const ch of req) body += ch;
    const send = (x) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(x)); };
    if (req.url === '/token') return send({ access_token: 'tok', expires_in: 3600 });
    if (req.url === '/gmail/v1/users/me/messages/send') { sent.push(Buffer.from(JSON.parse(body).raw, 'base64url').toString()); return send({ id: 'x' }); }
    res.statusCode = 404; send({});
  });
  const libre = await new Promise((ok) => server.once('error', () => ok(false)).listen(8799, () => ok(true)));
  try {
    r = await P('prueba', { emails: [`equipo.${RUN}@formas.ar`], contact_id: b.id });
    if (r.status === 400 && /Gmail no está conectado/.test(r.data.error)) { t.diagnostic('wrangler dev sin GOOGLE_SA_JSON de prueba'); return; }
    if (!libre) { t.diagnostic('el puerto 8799 está ocupado'); return; }
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(sent.length, 1);
    const raw = sent[0];
    assert.match(raw, new RegExp(`To: <equipo.${RUN}@formas.ar>`));
    assert.match(raw, new RegExp(`<${eva.email}>`));
    const cuerpo = raw.split(/--fcrm\w+/).map((p) => { const [h, ...x] = p.split('\r\n\r\n'); return /base64/.test(h) ? Buffer.from(x.join('').replace(/\s+/g, ''), 'base64').toString() : ''; }).join('\n');
    assert.match(cuerpo, /Hola Beto/);
    assert.match(cuerpo, /utm_source=formas_hub/);
    assert.ok((await call('GET', `/marketing/campanas/${id}`, undefined, E)).data.eventos.some((e) => e.accion === 'prueba'));
  } finally { server.close(); }
});
