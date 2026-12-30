# Logos del cliente (en curvas)

Pedido del 13/11/2026: además del boceto, producción necesita el logo original del cliente «en curvas» (vectorial, con los
textos convertidos a trazos) en el formato que sea.

## Dónde está

- **Empresa → Logos** (`web/src/pages/Logos.tsx`, `LogosCard`): todas las versiones del cliente (color, negativo, isotipo…),
  la principal con ★. Se suben con «Subir» o soltándolos encima. Un clic abre el visor: nombre, estado de curvas, hacerlo
  principal, descargar, abrir en Drive, quitar (deja de ofrecerse; el archivo queda en Drive).
- **Pedido → Productos** y **Negocio → Bocetos**: cada producto tiene su fichita de logo (`LogoProducto`). Un clic abre el
  cuadro para elegir entre los logos de la empresa o «Subir uno nuevo», que lo guarda en la empresa y lo deja elegido para
  ese producto. Sin elegir, el producto queda sin logo y se ve cuál
  se sugiere («+ Logo sugerido: Color»; hasta el 21/12/2026 iba solo el principal). Los logos son de la empresa del pedido o negocio: si no tiene, el cuadro pide
  asociarle una, y al asociarla (o crearla) desde la vista previa o la ficha, los logos se vuelven a pedir enseguida
  (`useLogos` con las empresas asociadas; aviso de Rodrigo del 13/11/2026: seguía diciendo «no tiene empresa» hasta cerrar
  y abrir la vista previa).
- **Descargar** (pedido de Rodrigo del 13/11/2026): al lado de la fichita del logo de cada producto (en el
  negocio y el visor del boceto), un botón baja el archivo original de un clic, con su nombre (`BajarLogo`); en el pedido, desde el
  menú del casillero «Logo»; en el cuadro
  para elegir, cada versión tiene «ver grande» y «descargar». Antes había que abrir el cuadro, el ojito y recién ahí
  «Descargar». Desde la empresa, en el visor del logo, como siempre.
- **Visor del boceto**: el mismo selector, para el producto del boceto.
- **Producción**: al lado del nombre del artículo, «Logo» en rojo si el logo cargado tiene textos sin curvas o no es
  vectorial. No se muestra en los artículos ya listos, entregados o anulados. El «Sin logo» de los artículos sin logo
  cargado se sacó el 16/12/2026 (confundía y no se usaba).
- En **Productos**, el casillero «Logo» de cada producto está siempre a la vista (23/12/2026,
  [PEDIDOS.md](PEDIDOS.md)): si falta, abre el cuadro para elegir o subir; si ya está, su menú trae ver, descargar el original y
  cambiar o sacar. La sugerencia de la empresa se ve al pasar el mouse y en el cuadro; se aplica recién al elegirla.

## Por marca (Ro, 30/12/2026)

Si el cliente tiene marcas ([MARCAS.md](MARCAS.md)), cada logo es de una marca (`logos.marca_id`) o general de la empresa. Hay **un principal por
marca** y otro de los generales. Se sugiere el principal de la marca que nombra el pedido o negocio en su título; si no nombra ninguna, el
principal de la empresa (`logosYMarcas`, `sugerido_id`). En un pedido también se pueden elegir los logos de las empresas que se miden junto.

## Va sin logo (Ro, 28/12/2026)

El producto que se le entrega liso al cliente. Se dice siempre **«Va sin logo»**: «Sin logo» se leía como «todavía no se cargó».

- **Lo marca una persona**, nunca se deduce de que falte el archivo: en el pedido, «Logo» → «Va sin logo»; en Producción, tocando la marca
  del boceto o en la ventana del boceto; desde Claude, `logo_cambiar` (`sin_logo`) o `produccion_boceto` (`sin_logo`). Se deshace con
  «Ahora lleva logo».
- **Vale para el producto entero**: todos los talles de una prenda y las piezas de un kit. Dos productos con el mismo código genérico se
  distinguen por el nombre.
- **No le falta boceto**: no cuenta en «Sin boceto», no pregunta al aprobar la impresión y no genera avisos. En el pedido ocupa el lugar de
  los casilleros Logo y Boceto.
- **Cargar un boceto o elegir un logo le saca la marca.** Con un boceto ya cargado no se puede marcar: primero se quita el boceto.
- El impresor «SIN LOGO» de Producción, que se usaba para lo mismo, cuenta igual, salvo que el producto tenga un boceto cargado.
- Se ve en Producción (tabla, tablero y celular), en Depósito y en los mails, al lado de la cantidad. No va en los rótulos de las cajas
  ni en la app del chofer: los lee gente de afuera y no cambia la entrega.
- Si todos los productos de un pedido van sin logo, al entrar el anticipo pasa derecho a «Listo para producción» ([PEDIDOS.md](PEDIDOS.md)).

Regla en `src/worker/sinLogo.ts`, tabla `producto_sin_logo` (migración 0232). Pruebas: `test/sin-logo.test.mjs` y `test/pantalla-sin-logo.test.mjs`.

## Usados antes (Ro, 21/12/2026)

En la conversación de un pedido o negocio, los logos y bocetos que ya se hicieron para la empresa (`web/src/pages/UsadosAntes.tsx`,
`src/worker/usadosAntes.ts`). Son sugerencias, nada se aplica solo:

- Mientras el pedido no tiene logo ni boceto, los últimos se ven arriba del cuadro de escribir. El botón del reloj los abre siempre.
- La lista junta los logos de la empresa, los bocetos de sus pedidos y negocios, y los archivos con «logo», «boceto» o «bto» en
  el nombre que solo se mandaron por las conversaciones de los otros (nunca los del chat interno). El mismo archivo sale una vez.
- «Usar en este pedido» lo deja en la conversación y pregunta a qué producto va (`Cargar en un producto`). El boceto queda
  aprobado, como todo el que se carga, salvo que el original no lo esté: usarlo en otro producto no lo aprueba.
- Desde el 24/12/2026 están también los bocetos de este mismo pedido, con «En uso en este pedido» y en qué producto (`en_uso`).
  Usar uno en otro producto lo suma ahí: el que ya lo tenía lo conserva.
- De cada boceto va solo la última versión (`idsUltimaVersion`: mismo pedido y mismo producto), con su estado si no está aprobado.
  La última manda aunque la anterior esté aprobada. `bocetos_buscar` hace lo mismo; con `todas`, vienen todas.
- El adjunto apunta al archivo de Drive (`mensaje_adjuntos.drive_id`, `origen`; migración 0203): no se copia. Solo se copia el
  que vivía en otra conversación, que se borra con su mensaje.
- Permisos: lo de un pedido que el usuario no ve no aparece. Los logos de la empresa sí, sin decir de qué pedido.
- Subir dos veces el mismo archivo como logo no deja otra copia (mismo nombre, tamaño y bytes).
- Desde Claude: `usados_antes`, `usar_de_antes` (también un boceto del mismo registro) y `cargar_usado_antes`.

API: `GET/POST /records/:type/:id/usados-antes`, `POST /records/:type/:id/bocetos/desde-adjunto`. Pruebas:
`test/usados-antes.test.mjs` y `test/pantalla-usados-antes.test.mjs`.

## Archivos

Drive: `<carpeta de bocetos>/<empresa>/Logos`. Formatos: AI, EPS, CDR, SVG, PDF (vectoriales) y PNG, JPG, WebP, TIFF, PSD
(«no vectorial»). Hasta 50 MB. El formato se confirma con los primeros bytes (un `.ai` que no es AI se rechaza).

Se ven en el CRM los PDF, los AI guardados compatibles con PDF (pdf.js), los SVG y las imágenes. Los SVG se sirven con
`Content-Security-Policy: sandbox` (sin scripts); CDR, EPS y el resto siempre como descarga.

## ¿Está en curvas?

`revisar()` en `src/worker/logos.ts`:

| Formato | Cómo se revisa |
| --- | --- |
| SVG | `<text>`, `<tspan>` o `<textPath>` → textos sin curvas |
| PDF / AI compatible | `/Type /Font` sin comprimir → textos; si no, lo que vio pdf.js en el navegador (texto en las primeras 5 páginas) |
| EPS / AI PostScript | `%%DocumentFonts:` o `%%+ font …` → textos; si no, sin verificar |
| CDR | sin verificar |
| Imágenes, PSD | no vectorial |

## ClickUp

Al adjuntar el boceto aprobado a la subtarea del artículo (`clickup.ts`, `adjuntarBoceto`), también se adjunta el logo del
producto. Si el logo se elige o se sube después, va a la cola (`clickup_salida`, `adjuntar_logo`) y sale a la misma subtarea.
`logos_clickup` recuerda qué logo ya está en qué tarea, para no mandarlo dos veces.

## Datos

Migración `0050_logos.sql`: `logos` (de la empresa), `producto_logos` (el elegido por producto de un pedido o negocio; la clave
del producto es la misma que en `bocetos`) y `logos_clickup`. Un boceto del negocio usado en el pedido se lleva el logo elegido
para ese producto.

**Al combinar dos empresas** (desde el 21/12/2026, `mergeRecords`), los logos de la que se va pasan a la que queda, que
conserva su principal si ya tenía. Antes quedaban en la empresa archivada y no se ofrecían más. Los de combinaciones
anteriores los encuentra el chequeo `logos_empresa_combinada` de Salud del Hub, y pasan con «Arreglar».

API: `GET/POST /records/:type/:id/logos`, `PUT /records/:type/:id/logos/producto`, `PATCH/DELETE /logos/:id`,
`GET /logos/:id/archivo`. Pruebas: `test/logos.test.mjs` y el final de «bocetos» en `test/pedidos.test.mjs`.
