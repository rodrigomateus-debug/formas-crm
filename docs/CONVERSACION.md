# Conversación del pedido

Pedido de Rodrigo del 12/11/2026: un chat grupal en cada pedido (y negocio), como los comentarios de una tarea de ClickUp,
que queda registrado, con @menciones y la actividad del pedido entremezclada.

## Dónde se ve

- **Vista previa** (clic en una tarjeta del tablero o «Vista previa» en la tabla): la conversación se abre a la izquierda
  del panel. Se cierra con la cruz y se vuelve a abrir con «Conversación» arriba del panel (queda como la dejó cada uno).
  En pantallas angostas se abre encima.
- **Ficha** del pedido o negocio: pestañas «Conversación» y «Actividad» en el centro (los pedidos arrancan en la
  conversación; los negocios, en la actividad).
- **Menú → Conversaciones**: las que sigo, con los mensajes sin leer (el globito rojo; con «@» si me mencionaron).
- **Tarjeta del tablero de pedidos**: el globito con cuántos mensajes tiene (en rojo si hay sin leer).

## Qué se puede hacer

- Escribir (Enter manda, Shift+Enter baja de línea) y mencionar con `@` (lista de usuarios activos).
- Responder a un mensaje (queda citado; clic en la cita lleva al original), editar los propios y borrar los propios
  (un administrador borra cualquiera). Queda «(editado)» y «Mensaje borrado».
- Adjuntar archivos (hasta 10 por mensaje y 20 MB cada uno; el mensaje puede ir sin texto): con el clip, pegando con
  Ctrl+V (una captura o un archivo copiado) o arrastrándolos sobre la conversación. Imágenes, PDF, planillas, documentos,
  presentaciones, ZIP y archivos de diseño (AI, EPS, PSD, CDR, SVG…). Las imágenes se ven en el mensaje (una sola,
  grande; varias, en grilla); los demás, como tarjetas (el PDF con la miniatura de su primera página). Imágenes y PDF se
  abren a pantalla completa (el PDF con pdf.js, igual en todos los navegadores), con flechas, «Descargar» y «Abrir»; lo
  demás se descarga.
- Reaccionar con emojis (👍 ❤️ 😂 🎉 🙏 👀 ✅ 🔥): la carita al pasar el mouse por el mensaje, o el «+» al lado de las que ya
  hay. Abajo del mensaje se ve cada emoji con cuántos (en color si está el tuyo) y, al pasar el mouse, quiénes; tocar uno
  pone o saca el tuyo. Tabla `mensaje_reacciones` (migración 0049); `mensajes.reaccion_at` hace que lleguen con las
  novedades a los demás.
- «Todo» muestra los mensajes con la actividad; «Mensajes», solo el chat.
- La campanita: seguir o dejar de seguir la conversación.
- «Visto por» abajo del último mensaje y la raya de «Nuevos» desde donde había leído.
- **Marcar la orden de compra del cliente**: en cualquier archivo de un pedido, salvo en el chat interno. Queda en el pedido
  y en su vista previa ([PEDIDOS.md](PEDIDOS.md)).

## Quién se entera

- Siguen la conversación: quien escribe, a quien mencionan (aunque la haya dejado), el propietario del registro y quienes
  lo tienen asignado en producción (Ceci, Sole…, si tienen usuario del CRM). A ellos se les cuentan los sin leer.
- A quien mencionan le llega además un mail con lo que le escribieron y el link a la conversación, con los demás avisos
  (cada 10 minutos), si tiene «Avisos por mail» prendido (Configuración → Usuarios). Si el mensaje se borra antes, no sale.

## La actividad que se ve entremezclada

Se lee de donde ya está (no se copia): cambios de etapa, propietario, monto, fecha de entrega, factura (`changes`);
cambios de estado de cada artículo en producción (`produccion_cambios`: los de ClickUp con la sincronización, a nombre
de quien tiene asignada la tarea, y los de la vista de Producción del CRM); bocetos subidos y aprobados (`bocetos`, ahora
con `aprobado_at` y `aprobado_por`); remitos subidos (`remitos`); notas, mails, llamadas, reuniones, tareas y WhatsApp
del registro (`activities`).

## Cómo está hecho

- `migrations/0041_conversacion.sql`: `mensajes`, `conversacion_participantes` (quién la sigue y hasta qué mensaje leyó),
  `produccion_cambios`, y las columnas nuevas de `bocetos` y `avisos`.
- `src/worker/conversacion.ts` y las rutas `/api/records/:type/:id/conversacion` (GET con `desde` para las novedades,
  POST para escribir, `/leido`, `/seguir`), `/api/mensajes/:id` (PATCH, DELETE) y `/api/conversaciones` (la bandeja).
- Las menciones van en el texto como `@[Nombre](id)`.
- Archivos (`mensaje_adjuntos`, migraciones 0042 y 0044): se guardan en la base, en pedazos de 1,5 MB (una fila de D1 no
  puede pasar de 2 MB: el primero en `mensaje_adjuntos.data` y el resto en `mensaje_adjunto_partes`). Las imágenes se
  achican antes en el navegador (lado mayor 2000 px). Una imagen o un PDF se reconocen por su contenido; lo demás, por la
  extensión, y se sirve como descarga. Se suben al elegirlas
  (`POST …/conversacion/adjuntos`) y quedan del mensaje al mandarlo (`adjuntos: [ids]`); se sirven en
  `/api/mensaje-adjuntos/:id`. Solo JPG, PNG, WebP o GIF (se mira el contenido del archivo). Las que se subieron y no se
  mandaron se borran al día siguiente; las de un mensaje borrado, al borrarlo.
- La pantalla (`web/src/pages/Conversacion.tsx`) pide las novedades cada 12 segundos mientras está abierta y a la vista
  (lo de los últimos 20 minutos, por índice: pocas filas), y los sin leer del menú cada 45 segundos.
- Prueba: `test/conversacion.test.mjs` (y los casos sumados en `test/produccion.test.mjs` y `test/avisos.test.mjs`).

## Lo que falta (ideas)

- Llevar los comentarios a ClickUp y traer los de ClickUp, mientras Corporate siga trabajando allá.
- Que Claude (MCP) pueda leer y escribir en la conversación.

## Bandeja, notificaciones y tareas (13/11/2026)

- **Bandeja** (`/conversaciones`): arranca en **Sin leer**; **Todas** es el historial. Agrupada por día (Hoy, Ayer, Esta
  semana, Este mes, Antes), con quién escribió lo último y su foto, la mención a vos resaltada y una barra a la izquierda en
  lo sin leer (amarilla si te mencionaron). Con algo sin leer se muestra el último mensaje de otra persona, no el tuyo.
  Al pasar el mouse (en el celular, siempre): **Tarea** y **Leída / No leída**. «No leída» deja pendiente el último mensaje
  de otra persona (`POST /records/:type/:id/conversacion/no-leido`).
- **Crear tarea con un mensaje** (`web/src/TareaDesdeMensaje.tsx`): desde la bandeja o desde las acciones de cada mensaje.
  El título sale del mensaje (sin las menciones del principio), vence mañana (atajos Hoy, Mañana, En 2 días, El lunes u otro
  día), es para vos (o para quien escribió, con un botón) y en el detalle queda el mensaje citado. Va asociada al pedido o
  negocio, así que aparece también en su conversación; guarda `meta.mensaje_id`.
- **Campanita** (arriba a la derecha, `web/src/Notificaciones.tsx`, `src/worker/notificaciones.ts`): los avisos de cada uno
  (tabla `avisos`, la misma de los mails) con leído / no leído (`avisos.leido_at`, migración 0051): te mencionaron, te
  respondieron (`kind 'respuesta'`, solo en el CRM, no por mail), te asignaron una tarea o un registro, faltan entregas.
  Un clic lleva al mensaje (`?conversacion=1&mensaje=…`: la ficha abre la conversación y lo resalta), a Tareas o al pedido,
  y la marca leída. Leer la conversación marca leídas sus menciones y respuestas. «Marcar todas como leídas», y el puntito
  de cada una para marcarla leída o no leída. Se actualiza cada 45 segundos. No se muestran las de registros que ya no ves,
  de mensajes borrados ni de tareas borradas. Lo de antes de 3 días arranca leído. La campanita no lista los productos del
  PDV (sí el mail): un clic abre el pedido. `GET /api/notificaciones?productos=1` los trae, y así los pide el conector.
- **Sonido cuando llega un mensaje** (idea del Buzón del 28/12/2026; `web/src/AvisoMensajes.ts`, `web/src/sonidoMensajes.ts`):
  - **Suena** lo que escribe otra persona en una conversación que seguís (también el chat interno, si te toca), una mención, una respuesta o
    un comentario en una tarea tuya. **No suenan** lo propio, los avisos automáticos, las tareas o registros que te asignan, ni la
    conversación que tenés abierta y a la vista.
  - Una sola vez por mensaje aunque haya varias pestañas, y una sola vez si llegan muchos en 5 segundos.
  - **Cuánto tarda**: es inmediato, también con la pestaña en segundo plano (el nombre de la pestaña dice «(1)»). Avisa la conexión de
    [PRESENCIA.md](PRESENCIA.md), que no usa la base: lleva solo el número del mensaje y dónde está. Si esa conexión no está (un invitado de
    afuera, un corte), suena con la lectura que el Hub ya hace cada 45 segundos, con la pestaña a la vista.
  - **Costo en la base**: una consulta por índice por cada mensaje que se escribe (quiénes lo reciben) y la lectura del globito en las
    pantallas a la vista de quienes lo reciben. Nada periódico.
  - **Límite del navegador**: una página no puede sonar hasta que la persona la toca una vez después de abrirla.
  - **Apagarlo**: campanita → «Sonido con cada mensaje». Es de cada uno (`users.sonido_mensajes`, migración 0230) y vale en todas sus
    pantallas. Desde Claude, `sonido_mensajes`. El sonido es propio (`scripts/sonido-mensaje.mjs`).
- Las menciones avisan siempre (también si el mensaje entró por la API con el token de alguien), y las respuestas avisan a
  quien escribió el mensaje respondido (si no lo mencionan en la respuesta).

Pruebas: `test/notificaciones.test.mjs`.

## Chat y actualizaciones, bien separados (13/11/2026)

- **Mensajes**: tarjetas blancas con borde (amarillas si te mencionan); la foto queda sobre el riel.
- **Actualizaciones** (cambios de etapa, artículos, bocetos, logos, remitos, notas y tareas): corren por un **riel** a la
  izquierda, una línea que pasa por el centro de las fotos, con un nodo chico (azul para bocetos, artículos y logos; verde
  para lo aprobado) y el texto en gris.
- **Agrupadas**: 3 o más actualizaciones seguidas (del mismo día, sin mensajes en el medio) se juntan en una fila con el
  resumen («5 actualizaciones · Etapa: En producción · 1 boceto subido · 1 aprobado»), quiénes y el horario; un clic las
  despliega. «Mensajes» sigue mostrando solo el chat.
- **Logos**: subir un logo desde un producto del pedido o negocio (o elegir otro) aparece en su conversación con la
  miniatura y si está en curvas; la miniatura abre el archivo. `logos.record_id` (migración 0053) guarda desde dónde se subió.

## GIFs y stickers (01/12/2026)

- En el cuadro de escribir, el botón **GIF** (al lado del clip) abre el selector con dos pestañas: **GIFs** y **Stickers**.
  Arranca con los más usados del momento y busca a medida que se escribe (con atajos: gracias, genial, ok, jaja…). Tocar
  uno lo manda enseguida (respondiendo, si se estaba respondiendo). Anda en la conversación de pedidos y negocios y en los
  comentarios de las tareas.
- Vienen de **GIPHY** (gratis; tiene GIFs y stickers con la misma API). Hace falta su API key como secreto del Worker:
  `npx wrangler secret put GIPHY_API_KEY` (se saca gratis en developers.giphy.com → Create an App → API). Sin la clave, el
  selector avisa que falta cargarla. La clave no sale del Worker: el navegador busca en `/api/gifs?tipo=gif|sticker&q=…&pos=…`
  (`src/worker/gifs.ts`) y el Worker le pregunta a GIPHY (clasificación «pg», en español).
- El mensaje es solo la marca `[gif:300x200](https://media.giphy.com/…)` (o `[sticker:…]`): no hace falta tocar la base, y en
  la bandeja, la campanita, las citas y el mail se lee «🎞️ GIF» o «✨ Sticker». Solo se muestran como imagen las de GIPHY.
  Un GIF no se edita (se borra).
- Prueba: `test/gifs.test.mjs` (GIPHY simulado en el puerto 8797).

## Chat interno del pedido (pedido de Producción, Rodrigo 10/12/2026)

Producción y Logística hablan de un pedido sin que lo vean los comerciales («a veces son problemas que se solucionan y
no quieren preocupar de más»). Admin ve todo. Back office **no** lo ve (decidido por Rodrigo el 10/12/2026).

- **Pantalla**: en la conversación del pedido, a quien es del equipo le aparecen dos pestañas, **Todos** e
  **🔒 Interno**. La interna tiene fondo ámbar rayado, un aviso fijo («Solo Producción, Logística y administradores. El
  comercial y Back office no lo ven»), el cuadro de escribir en ámbar y solo sus mensajes (sin la actividad). Cada
  pestaña se lee aparte y muestra cuántos le faltan leer a la otra. Una mención interna (campanita o mail) abre esa
  pestaña. Al comercial y a Back office la pestaña no les aparece.
- **Candado** en las tarjetas y filas de Producción y en las tarjetas del Cronograma (`ChipInterno`): lleno en ámbar si
  hay mensajes internos sin leer (con el número), con borde si tiene chat interno ya leído. Solo para el equipo.
- **Quién**: `equipoInterno` (alcance.ts y web/src/lib.tsx): administradores y quien tiene Producción o Logística, también
  si además tiene un perfil comercial. Solo en pedidos (no en negocios ni contactos).
  Desde el 15/12/2026 también el perfil Depósito, pero solo desde su pantalla y solo lo interno ([DEPOSITO.md](DEPOSITO.md#chat-interno-rodrigo-15122026-únicamente-para-hablar-con-producción-y-logística)).
- **Base** (migración 0145): `mensajes.interno` y `conversacion_participantes.leido_interno_hasta`. Todo lo que lee
  mensajes filtra lo interno para quien no es del equipo: la conversación, sus archivos y reacciones, la bandeja y el
  globito, la campanita, el mail de avisos, «Última actividad» (lo interno no la mueve) y el contador de la tarjeta de
  Pedidos. Editar, borrar o reaccionar a un mensaje interno, para los demás, da «No existe el mensaje».
- **Reglas al escribir**: en lo interno solo se menciona a quien es del equipo (si no, error con el nombre); una respuesta
  queda del mismo lado que el mensaje al que responde; el propietario del pedido (el comercial) no entra a seguirla por lo
  interno. Las notas de una no conformidad van siempre en la de todos.
- **API**: `POST /records/order/:id/conversacion` con `interno: true`; `POST …/conversacion/leido` con `interno: true`;
  `GET /conversaciones/internos?ids=1,2` (el candado). La bandeja (`GET /conversaciones`) suma `internos_no_leidos`.
- **Conector**: `escribir_en_ficha` (`interno`), `marcar_conversacion` (`interno`), `conversacion_ficha` (trae los
  internos solo al equipo) y `chat_interno_pedidos`.
- Prueba: `test/chat-interno.test.mjs`.
