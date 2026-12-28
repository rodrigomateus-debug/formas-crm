// Email marketing, parte 4.1 (src/worker/plantillas.ts): secciones de 1 a 4 columnas, estilo por bloque, ajustes para el
// celular y mostrar solo en un dispositivo. Las plantillas de la parte 4 (bloques sueltos) se siguen leyendo igual.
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

test('plantillas: secciones con columnas, estilos, celular y compatibilidad con la parte 4', async () => {
  const eva = await usuario('eva-sec', { perfiles: ['marketing'] });
  const E = { 'x-dev-user': eva.email };
  const vista = (bloques) => call('POST', '/marketing/plantillas/vista-previa', { asunto: 'Novedades', preheader: 'Lo nuevo', bloques }, E);
  const img = { tipo: 'imagen', src: 'https://formas.ar/a.png', alt: 'Termo' };
  const txt = { tipo: 'texto', texto: 'Hola {{nombre|che}}, mirá esto.' };

  // Dos columnas 33/67, invertidas en el celular, con fondo.
  let v = await vista([{ tipo: 'titulo', texto: 'Fin de año' },
    { tipo: 'seccion', columnas: [{ bloques: [img] }, { bloques: [txt, { tipo: 'boton', texto: 'Pedí muestra', url: 'https://formas.ar', estilo: { fondo: '#8cc63f', alinear: 'center' } }] }],
      anchos: [33, 67], movil: { invertir: true }, estilo: { fondo: '#eef6e4' } }]);
  assert.equal(v.status, 200, JSON.stringify(v.data));
  assert.deepEqual(v.data.errores, []);
  assert.match(v.data.html, /width="33%"/);
  assert.match(v.data.html, /width="67%"/);
  assert.match(v.data.html, /dir="rtl"/);
  assert.match(v.data.html, /class="mk-secf" bgcolor="#eef6e4"/);
  assert.match(v.data.html, /bgcolor="#8cc63f"/);
  assert.match(v.data.html, /align="center"/);
  // La imagen de una columna de 33% se achica a su ancho.
  assert.match(v.data.html, /width="166" style="display:block/);
  // Invertida: en el HTML va primero la columna de la derecha, pero el texto plano sigue el orden de lectura.
  assert.ok(v.data.html.indexOf('Pedí muestra') < v.data.html.indexOf('a.png'));
  assert.ok(v.data.texto.indexOf('[Termo]') < v.data.texto.indexOf('Pedí muestra'));

  // Estilo del bloque y ajustes solo para el celular.
  v = await vista([{ tipo: 'titulo', texto: 'Grande', estilo: { tam: 32, color: '#123456' }, movil: { tam: 22, alinear: 'center' } }, txt]);
  assert.deepEqual(v.data.errores, []);
  assert.match(v.data.html, /font-size:32px;line-height:1.3;font-weight:700;color:#123456/);
  assert.match(v.data.html, /\.mk-b1,\.mk-b1 \.mk-t\{font-size:22px!important;text-align:center!important\}/);
  assert.match(v.data.html, /<div class="mk-b1">/);

  // Solo en celular / solo en computadora. El texto plano lleva la versión de computadora.
  v = await vista([{ tipo: 'texto', texto: 'Versión compu', ver: 'pc' }, { tipo: 'texto', texto: 'Versión celu', ver: 'movil' }]);
  assert.deepEqual(v.data.errores, []);
  assert.match(v.data.html, /class="mk-solo-pc"/);
  assert.match(v.data.html, /class="mk-solo-movil" style="display:none;max-height:0;overflow:hidden;mso-hide:all"/);
  assert.match(v.data.texto, /Versión compu/);
  assert.doesNotMatch(v.data.texto, /Versión celu/);

  // Lo que no deja guardar.
  const errores = async (bloques) => (await vista(bloques)).data.errores.join(' | ');
  assert.match(await errores([txt, { tipo: 'seccion', columnas: [{ bloques: [txt] }, { bloques: [txt] }], anchos: [50, 40] }]), /sumar 100%/);
  assert.match(await errores([txt, { tipo: 'seccion', columnas: [{ bloques: [txt] }, { bloques: [txt] }], anchos: [90, 10] }]), /menos de 15%/);
  assert.match(await errores([txt, { tipo: 'seccion', columnas: [1, 2, 3, 4, 5].map(() => ({ bloques: [txt] })) }]), /de 1 a 4 columnas/);
  assert.match(await errores([txt, { tipo: 'seccion', columnas: [{ bloques: [{ tipo: 'productos', items: [{ src: 'https://formas.ar/p.png', nombre: 'Taza', url: 'https://formas.ar' }] }] }, { bloques: [txt] }] }]),
    /van en una sección de una sola columna/);
  assert.match(await errores([{ tipo: 'texto', texto: 'Chiquito', estilo: { tam: 10 } }]), /de 12 a 22 px/);
  assert.match(await errores([{ tipo: 'texto', texto: 'Rojo', estilo: { color: 'red' } }]), /#1A2B3C/);
  assert.match(await errores([{ tipo: 'texto', texto: 'Hola', ver: 'tablet' }]), /mostrar en/);
  assert.match(await errores([{ tipo: 'seccion', columnas: [{ bloques: [img] }, { bloques: [img] }] }]), /solo imágenes/);
  // Los bloques se numeran de arriba abajo, también adentro de las columnas.
  assert.match(await errores([txt, { tipo: 'seccion', columnas: [{ bloques: [txt] }, { bloques: [{ tipo: 'boton', texto: 'Ir', url: 'http://formas.ar' }] }] }]), /Bloque 3: el link tiene que empezar con https/);
  // Una columna vacía es un aviso, no un error.
  v = await vista([txt, { tipo: 'seccion', columnas: [{ bloques: [txt] }, { bloques: [] }] }]);
  assert.deepEqual(v.data.errores, []);
  assert.ok(v.data.avisos.some((a) => /columna 2: está vacía/.test(a)));

  // Una plantilla de la parte 4 (bloques sueltos) sale igual que antes y además trae «secciones» para el editor nuevo.
  const vieja = await call('POST', '/marketing/plantillas', { nombre: `Vieja ${RUN}`, asunto: 'Hola', preheader: 'Pre', bloques: [{ tipo: 'titulo', texto: 'Título' }, txt] }, E);
  assert.equal(vieja.status, 200, JSON.stringify(vieja.data));
  assert.equal(vieja.data.bloques.length, 2);
  assert.equal(vieja.data.secciones.length, 2);
  assert.deepEqual(vieja.data.secciones[0], { tipo: 'seccion', columnas: [{ bloques: [{ tipo: 'titulo', texto: 'Título' }] }] });
  v = await vista([{ tipo: 'titulo', texto: 'Título' }]);
  assert.match(v.data.html, /<tr><td class="mk-pad" style="padding:0 32px"><h1 class="mk-t" style="margin:0 0 14px;font-family:[^"]*;font-size:24px;line-height:1.3;font-weight:700;color:#000085">Título<\/h1><\/td><\/tr>/);

  // Se guarda una con secciones y vuelve igual.
  const sec = { tipo: 'seccion', columnas: [{ bloques: [img] }, { bloques: [txt] }], anchos: [40, 60] };
  const nueva = await call('POST', '/marketing/plantillas', { nombre: `Columnas ${RUN}`, asunto: 'Hola', preheader: 'Pre', bloques: [sec] }, E);
  assert.equal(nueva.status, 200, JSON.stringify(nueva.data));
  assert.deepEqual((await call('GET', `/marketing/plantillas/${nueva.data.id}`, undefined, E)).data.bloques, [sec]);
  for (const id of [vieja.data.id, nueva.data.id]) await call('DELETE', `/marketing/plantillas/${id}`, undefined, E);
});

// Parte 4.2: bloques nuevos del editor de arrastrar y soltar, cursiva y listas.
test('plantillas: espaciador, redes, destacado, video, tabla, cursiva y listas', async () => {
  const eva = await usuario('eva-blq', { perfiles: ['marketing'] });
  const E = { 'x-dev-user': eva.email };
  const vista = (bloques) => call('POST', '/marketing/plantillas/vista-previa', { asunto: 'Novedades', preheader: 'Lo nuevo', bloques }, E);
  let v = await vista([
    { tipo: 'texto', texto: 'Esto es *importante* y **muy**.\n\n- Uno\n- Dos' },
    { tipo: 'espaciador', alto: 32 },
    { tipo: 'redes', links: [{ red: 'instagram', url: 'https://instagram.com/formas' }, { red: 'whatsapp', url: 'https://wa.me/5491155550000' }] },
    { tipo: 'destacado', titulo: '10% off', texto: 'Hasta el 31/12', codigo: 'FORMAS10', estilo: { fondo: '#fff4d6' } },
    { tipo: 'video', src: 'https://formas.ar/v.png', alt: 'Cómo se hace', url: 'https://youtube.com/watch?v=1' },
    { tipo: 'tabla', encabezado: true, filas: [['Producto', 'Mínimo'], ['Termo', '50']] },
  ]);
  assert.equal(v.status, 200, JSON.stringify(v.data));
  assert.deepEqual(v.data.errores, []);
  assert.match(v.data.html, /<em>importante<\/em> y <strong>muy<\/strong>/);
  assert.match(v.data.html, /<ul class="mk-t"[^>]*><li style="margin:0 0 4px">Uno<\/li><li style="margin:0 0 4px">Dos<\/li><\/ul>/);
  assert.match(v.data.html, /height:32px/);
  assert.match(v.data.html, />Instagram<\/a>/);
  assert.match(v.data.html, /bgcolor="#fff4d6"/);
  assert.match(v.data.html, /FORMAS10/);
  assert.match(v.data.html, /&#9654; Ver el video/);
  assert.match(v.data.html, /font-weight:700;text-align:left">Producto/);
  assert.match(v.data.texto, /Esto es importante y muy\./);
  assert.match(v.data.texto, /Código: FORMAS10/);
  assert.match(v.data.texto, /Termo \| 50/);
  assert.match(v.data.texto, /Instagram: https:\/\/instagram.com\/formas/);

  const errores = async (bloques) => (await vista([{ tipo: 'texto', texto: 'Hola' }, ...bloques])).data.errores.join(' | ');
  assert.match(await errores([{ tipo: 'espaciador', alto: 200 }]), /de 8 a 96 px/);
  assert.match(await errores([{ tipo: 'redes', links: [] }]), /al menos una red/);
  assert.match(await errores([{ tipo: 'redes', links: [{ red: 'tiktok', url: 'https://tiktok.com' }] }]), /elegí cuál es/);
  assert.match(await errores([{ tipo: 'destacado', titulo: '' }]), /falta el título/);
  assert.match(await errores([{ tipo: 'video', src: 'https://formas.ar/v.png', alt: '', url: 'https://youtube.com' }]), /texto alternativo/);
  assert.match(await errores([{ tipo: 'tabla', filas: [['a', 'b'], ['c']] }]), /mismas columnas/);
  assert.match(await errores([{ tipo: 'tabla', filas: [['', '']] }]), /tabla está vacía/);
});

// Parte 4.3 (src/worker/antispam.ts): la revisión antispam.
test('plantillas: revisión antispam (palabras, contraste, texto e imagen, links, emojis, peso)', async () => {
  const eva = await usuario('eva-spam', { perfiles: ['marketing'] });
  const E = { 'x-dev-user': eva.email };
  const vista = (bloques, asunto = 'Novedades de diciembre', preheader = 'Lo nuevo') => call('POST', '/marketing/plantillas/vista-previa', { asunto, preheader, bloques }, E);
  const largo = 'Te contamos las novedades de diciembre para tu empresa, con productos personalizados y entregas en todo el país. '.repeat(2);

  // Un mail prolijo no tiene avisos (con el domicilio del pie cargado, que es lo que pide la ley).
  assert.equal((await call('PUT', '/marketing/pie', { domicilio: 'Matienzo 1308, Florida' })).status, 200);
  let v = await vista([{ tipo: 'titulo', texto: 'Fin de año' }, { tipo: 'texto', texto: largo }, { tipo: 'boton', texto: 'Ver el catálogo', url: 'https://formas.ar' }]);
  assert.deepEqual(v.data.errores, []);
  assert.deepEqual(v.data.avisos, []);
  assert.deepEqual(v.data.riesgo, []);
  assert.equal(v.data.max_kb, 80);

  // Palabras de riesgo, sin importar mayúsculas ni tildes; en el asunto y en el bloque, con la alternativa.
  v = await vista([{ tipo: 'texto', texto: `${largo} Envío GRATIS. Hacé clic acá.` }], 'Premio para vos 🎁🎉');
  const av = v.data.avisos.join(' | ');
  assert.match(av, /Asunto: «premio» suena a spam\. Mejor: «beneficio» o «regalo»/);
  assert.match(av, /Asunto: tiene 2 emojis/);
  assert.match(av, /Bloque 1: «gratis», «hacé clic acá» suenan a spam/);
  assert.deepEqual(v.data.riesgo.sort(), ['gratis', 'hacé clic acá', 'premio']);
  assert.deepEqual(v.data.errores, []);

  // Texto invisible (error) y poco contraste (aviso), contra el fondo de la sección.
  v = await vista([{ tipo: 'seccion', columnas: [{ bloques: [{ tipo: 'texto', texto: largo, estilo: { color: '#eef6e4' } }] }], estilo: { fondo: '#eef6e4' } }]);
  assert.match(v.data.errores.join(' '), /Bloque 1: el texto es del mismo color que el fondo/);
  v = await vista([{ tipo: 'texto', texto: largo, estilo: { color: '#bbbbbb' } }, { tipo: 'boton', texto: 'Ir', url: 'https://formas.ar', estilo: { fondo: '#8cc63f' } }]);
  assert.match(v.data.avisos.join(' '), /Bloque 1: el texto se lee poco/);
  assert.match(v.data.avisos.join(' '), /Bloque 2: el texto blanco del botón se lee poco/);

  // Mucha imagen y poco texto; una imagen que hace de botón.
  v = await vista([{ tipo: 'titulo', texto: 'Mirá' }, { tipo: 'imagen', src: 'https://formas.ar/a.png', alt: 'Comprar ahora', url: 'https://formas.ar' }, { tipo: 'imagen', src: 'https://formas.ar/b.png', alt: 'Termo' }]);
  assert.match(v.data.avisos.join(' '), /Hay 2 imágenes y poco texto/);
  assert.match(v.data.avisos.join(' '), /Bloque 2: parece un botón hecho con una imagen/);

  // Muchos links y a muchos sitios.
  const sitios = ['a.com', 'b.com', 'c.com', 'd.com', 'e.com', 'f.com'];
  v = await vista([{ tipo: 'texto', texto: `${largo} ${sitios.map((x) => `[${x}](https://${x}/)`).join(' ')}` },
    ...Array.from({ length: 11 }, () => ({ tipo: 'boton', texto: 'Ir', url: 'https://formas.ar' }))]);
  assert.match(v.data.avisos.join(' '), /El mail tiene 17 links/);
  assert.match(v.data.avisos.join(' '), /van a 7 sitios distintos/);

  // Guardar con avisos se puede; con texto invisible, no.
  const ok = await call('POST', '/marketing/plantillas', { nombre: `Spam ok ${RUN}`, asunto: 'Envío gratis', preheader: 'x', bloques: [{ tipo: 'texto', texto: largo }] }, E);
  assert.equal(ok.status, 200);
  const no = await call('POST', '/marketing/plantillas', { nombre: `Spam no ${RUN}`, asunto: 'Hola', preheader: 'x', bloques: [{ tipo: 'texto', texto: largo, estilo: { color: '#ffffff' } }] }, E);
  assert.equal(no.status, 400);
  assert.match(no.data.error ?? JSON.stringify(no.data), /no se ve/);
  await call('DELETE', `/marketing/plantillas/${ok.data.id}`, undefined, E);
});
