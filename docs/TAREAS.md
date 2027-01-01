# Tareas en equipo

Pedido de Rodrigo del 18/11/2026: rearmar la parte visual de tareas inspirada en ClickUp y Asana, con tablero, tareas
relacionadas con pedidos, contactos, empresas y negocios, varias personas en una tarea (con un responsable principal) y
una conversación en cada tarea, sin perder la relación con el resto del Hub.

## Para el equipo

- **Menú → Tareas** abre el **Tablero** (o la **Lista**, la de siempre, con Vencidas / Para hoy / Esta semana…; cada uno
  queda con la última que eligió).
- El tablero se **agrupa por** Estado (Por hacer, En curso, En espera, Stand by, Hecha), Vencimiento (Vencidas, Hoy, Mañana, Esta
  semana, Más adelante, Hechas), Prioridad o Responsable. **Arrastrar** una tarjeta a otra columna le cambia eso (el estado,
  la fecha, la prioridad o el responsable). «Agregar tarea» arriba de cada columna la crea ahí mismo.
- **Stand by** (21/12/2026) es para cuando el cliente no contestó. «En espera» queda para algo nuestro o de un tercero.
  Al pasarla a Stand by, la tarea vence de nuevo **a los 7 días a las 9** (o en la fecha que se elija en el mismo cambio), no
  cuenta como vencida mientras tanto, y ese día vuelve sola a **Por hacer** para volver a intentar (la revisión de cada hora,
  `tareasAuto.ts` → `volverDeStandby`). El panel dice hasta cuándo y cuántas veces no contestó (`meta.standby`).
- **Mis tareas** son las que tengo de responsable y en las que colaboro. También: Todo el equipo, o una persona.
  «Relacionadas con»: pedidos, negocios, empresas, contactos o sin relacionar.
- La **tarjeta** muestra con qué está relacionada, el vencimiento (en rojo si venció), la prioridad, los pasos hechos, los
  comentarios (en rojo si hay sin leer) y el equipo (el responsable con aro, después los colaboradores).
- Un clic abre la **tarea** a la derecha: título, estado, responsable, **colaboradores** (+ Sumar), vence, prioridad, tipo,
  **relacionada con** (+ Relacionar: pedido, negocio, empresa o contacto), descripción, **pasos** (checklist) y la
  **conversación**: comentarios con `@` para mencionar, responder, editar y borrar los propios. El link `/tasks?tarea=<id>`
  abre la tarea directo (lo usan la campanita y los mails).
- **Nueva tarea** (arriba a la derecha) pide todo de una vez, incluidos colaboradores y relaciones.

## Lo que sigue igual (relación con el resto del Hub)

- Un to-do o un hito de EOS que alguien pasó a sus recordatorios es una tarea más, y va junto con EOS: tildar una tilda el otro
  ([EOS.md](EOS.md), «A mis recordatorios»).
- Una tarea sigue siendo una actividad (`activities`, type `task`) con su responsable en `owner_id`: el resumen de la
  mañana, «te asignaron una tarea», el inicio, la API compatible con HubSpot y Claude la ven como siempre.
- Las relaciones son las de siempre (`activity_links`): la tarea aparece en la actividad de cada pedido, negocio, empresa y
  contacto relacionado (y en la conversación del pedido). En la ficha, la tarea muestra «+N» colaboradores y sus
  comentarios, y **Abrir** la abre con el mismo panel. Al crear una tarea desde una ficha se pueden sumar colaboradores.
- Perfil Ventas: además de lo de siempre, ve las tareas en las que colabora.

## Quién se entera

- Sumar a alguien como colaborador: «te sumó a una tarea» (campanita y mail, como una asignación).
- Mencionar con `@` en la conversación de la tarea: campanita y mail.
- Cualquier comentario: a la campanita del responsable y los colaboradores (no por mail).
- Abrir la tarea marca leídos sus comentarios y esos avisos.

## Claude (MCP)

- `create_task` y `update_activity` aceptan `colaboradores` (desde Claude, como con el responsable, cada uno se suma solo
  a sí mismo); `create_task` acepta `status`.
- `list_tasks` devuelve colaboradores y cantidad de comentarios; `get_task` da la tarea con su conversación y
  `comment_task` escribe en ella.

## Cómo está hecho

- `migrations/0082_tareas_equipo.sql`: `tarea_colaboradores`, `tarea_comentarios`, `tarea_lecturas` y `avisos.comentario_id`.
- `src/worker/tareas.ts`: colaboradores, comentarios, leído y avisos (`tarea`, `tarea_mencion`, `tarea_comentario`).
- `src/worker/activities.ts`: `colaboradores` al crear y editar; `listTasks` con `participa`, `objeto` y `status=board`
  (abiertas y completadas en los últimos 14 días); la lista y la actividad de cada registro traen colaboradores,
  comentarios y sin leer.
- Rutas: `GET /api/tasks/:id`, `PUT /api/tasks/:id/colaboradores`, `GET|POST /api/tasks/:id/comentarios`,
  `POST /api/tasks/:id/leido`, `PATCH|DELETE /api/tarea-comentarios/:id`.
- Pantalla: `web/src/pages/Tasks.tsx` (tablero y lista) y `web/src/TareaPanel.tsx` (panel, nueva tarea, conversación;
  reusa el cuadro con @menciones de la conversación de los pedidos).
- Prueba: `test/tareas.test.mjs`.

## Tareas viejas de HubSpot

Las tareas que vinieron de HubSpot (sus workflows y las cargadas allá) y vencieron hace tiempo se archivan, no se borran
(`src/worker/tareasViejas.ts`): salen de las listas y de la próxima actividad, y cada tanda se puede deshacer con su lote
(`meta.archivada_lote`). Solo administradores.

- `POST /api/tareas-viejas` con `dias` (vencidas hace más de; default 30, mínimo 7), `owner_id` y `texto` opcionales: sin
  `archivar` cuenta (total, por título y por persona); con `archivar: true` archiva de a `limite` (default 300) y dice cuántas quedan.
- `POST /api/tareas-viejas/deshacer` con el `lote`.
- Conector: `tareas_viejas_hubspot` y `tareas_viejas_deshacer`. Prueba: `test/tareas-viejas.test.mjs`.

## Tareas automáticas

Lo que el Hub crea solo (`src/worker/tareasAuto.ts` las cuenta y cierra las resueltas; relevamiento del 16/12/2026):

| Tarea | Cuándo | Para quién | Vence | Se cierra sola |
|---|---|---|---|---|
| Post-entrega | el pedido pasa a Entregado | comercial del pedido | 3 días después de recibido | cuando registra el contacto con el cliente (abajo) |
| Pedir fotos y reseña (21/12/2026) | un pedido de Formas Shop pasa a Entregado | posventa (Lara) | 7 días después de recibido, a las 9 | no: la completa quien la tiene (si no contesta, «Stand by») |
| Completar datos para facturar | se gana un negocio sin empresa, CUIT válido o razón social | comercial del negocio | día hábil siguiente | cuando ya no falta nada |
| Documentos («Contactar» / «Asignar») | alguien abre un PDF con seguimiento | comercial o jefe del equipo | 48 / 24 h hábiles | no (el seguimiento de Documentos mira si lo contactaron) |
| Seguimiento de una secuencia (24/12/2026) | miró el catálogo o abrió dos veces el mail, y no contestó | quien la mandó | el mismo día, a las 18 | cuando contesta, se habla con esa persona, pide la baja o cambia de comercial ([SECUENCIAS.md](SECUENCIAS.md#los-interesados-el-mail-de-seguimiento)) |
| Referidos («Contactar a…», «Agradecerle a…») | se carga un referido / se gana su negocio | comercial | día hábil siguiente | no |
| Resolver NC-… | alguien toma una no conformidad | quien la tomó | plazo de la NC | al cerrar la NC |
| La de la etapa | el negocio entra a una etapa con tarea configurada | propietario del negocio | los días de la etapa | no |

«Registró el contacto»: una llamada, un WhatsApp, una reunión, una nota o un mail enviado, de la misma persona de la tarea,
en el pedido o la empresa, después de crearse la tarea. No cuentan los resúmenes de Darwin, las notas de Documentos ni lo
que carga una automatización. La revisión corre a los :40 de cada hora y se puede correr a mano.

- Rutas (administradores): `GET /api/tareas-automaticas` (cuántas de cada una: total, abiertas, vencidas, hechas, cerradas
  solas; las de HubSpot aparte) y `POST /api/tareas-automaticas/revisar`.
- Conector: `tareas_automaticas`, `tareas_automaticas_revisar` y `fotos_resena_config` (`src/worker/tareasAutoMcp.ts`), solo administradores.
- La tarea cerrada sola guarda el motivo en `meta.cerrada_sola`.

### Pedir fotos y reseña al entregar (21/12/2026)

Pedido de Rodrigo: cuando un pedido de Formas Shop pasa a Entregado, posventa recibe «Pedir fotos y reseña: cliente (PDV …)»
para pedirle al cliente fotos de los productos en uso y la reseña en Google (`src/worker/fotosResena.ts`).

- Sale en el mismo momento que la post-entrega (`tareasAlEntregar` en `postentrega.ts`, desde Producción del Hub y desde la
  lectura de ClickUp), con las mismas exclusiones: clientes internos, vendedor «STP» y entregas de hace más de 10 días.
- Vence a los 7 días de recibido, a las 9. Un cliente con varios pedidos recibidos en la misma semana lleva una sola tarea.
  Si el pedido ya tiene una «Pedir fotos…» abierta (cargada a mano), no se crea otra.
- Trae los botones de Darwin, WhatsApp y mail (abajo). Si el cliente no contesta, se pasa a «Stand by».
- Donde está prendida, la post-entrega de la vendedora ya no tiene el paso «pedile la reseña».
- Configuración → Integraciones y Claude → «Tarea de fotos y reseña al entregar» (administradores): prender/apagar, a quién
  va (sin nadie elegido, la primera persona activa que se llame Lara), a los cuántos días (1 a 30) y de qué unidades.
  Solo cambia las próximas. Rutas `GET/PUT /api/tareas-automaticas/fotos-resena`; conector `fotos_resena_config`.

## Escribirle al cliente: reseñas y fotos (17/12/2026)

Pedido de Rodrigo: las tareas que piden reseña o fotos al cliente («Post-entrega: …», «Pedir fotos y reseña: …», «Pedir
reseña…», «Pedir fotos…») traen botones para escribirle sin buscar la conversación a mano: **Darwin**, **WhatsApp** y
**Mail**, con el mensaje sugerido ya escrito (pide la reseña, las fotos o las dos, según la tarea; firma quien lo manda).
Solo aparecen los que tienen datos.

- Dónde: en la tarea abierta (con «Ver el mensaje sugerido»), en la lista de Tareas (tabla y tablero), en el Inicio y en
  el celular. En las listas es un botón «Escribirle» que trae los datos al tocarlo (así la lista no pregunta por cada tarea).
- Darwin: el «Link a Darwin» del negocio del pedido (o del pedido); si no, la conversación de Darwin del contacto (por
  contacto o teléfono). Darwin no deja precargar el mensaje: al tocarlo se copia para pegarlo.
- WhatsApp: el celular del contacto (o el teléfono de su conversación de Darwin), con el mensaje en el link.
- Mail: Gmail con asunto y mensaje en la compu; la app de correo (mailto) en el celular.
- El contacto: el relacionado con la tarea; si no, el de sus pedidos o negocios; si no, el de su empresa. Solo contactos
  que el perfil deja ver; la tarea, con los permisos de siempre.
- El link de Google para la reseña: Configuración → Integraciones y Claude → «Mensajes al cliente: reseñas y fotos» (administradores). Sin link, el
  mensaje pide la reseña igual.
- Rutas: `GET /api/tasks/:id/contactar-cliente`, `GET/PUT /api/mensajes-cliente`. Código: `src/worker/tareaCliente.ts`,
  `web/src/ContactarCliente.tsx`. Conector: `tarea_contactar_cliente` y `mensajes_cliente_config` (`tareaClienteMcp.ts`).

## Vínculos como en las fichas (17/12/2026)

Pedido de Rodrigo: las tareas se vinculan como los demás objetos, para que de ahí salgan los datos del cliente.

- En la tarea abierta (compu y celular), «Vínculos»: una tarjeta por Contactos, Empresas, Negocios y Pedidos con «+ Agregar»,
  los datos (celular que abre WhatsApp y mail del contacto; monto y etapa del negocio; PDV y monto del pedido) y «Quitar».
- «Contactos de lo vinculado»: los contactos de sus pedidos, negocios y empresas que no están en la tarea, para sumarlos con
  un toque.
- Sumar el contacto solo: al vincular un pedido, negocio o empresa a una tarea sin contacto, se suma su contacto principal
  (el que tiene celular o mail). También al crear la tarea (alta, celular desde una ficha y `create_task` de Claude, salvo
  `sumar_contacto: false`). Las tareas que crea el Hub solo no cambian.
- Con más de un contacto, ★ elige a quién se le escribe desde «Escribirle» (`meta.escribir_a`).
- Rutas: `GET/POST /api/tasks/:id/vinculos`, `DELETE /api/tasks/:id/vinculos/:record`, `PUT /api/tasks/:id/escribir-a`.
  Código: `src/worker/tareaVinculos.ts`, `web/src/VinculosTarea.tsx`. Conector: `tarea_vinculos` y `tarea_vincular`.

## Lo que falta (ideas)

- Adjuntar archivos en los comentarios de la tarea (hoy solo texto).
- Subtareas con responsable propio (hoy los pasos son un checklist).
- Reordenar a mano dentro de una columna (hoy van por vencimiento).
