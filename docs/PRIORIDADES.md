# Prioridades

Pedido de Rodrigo del 18/12/2026: una app aparte para el celular donde cada uno ve lo que tiene pendiente, ordenado por
urgencia, y lo resuelve ahí mismo. No suma pantallas, menús ni tablas al Hub: cada botón usa la función que ya existe.

Código: `src/worker/bandeja.ts` (rutas `/api/bandeja…`) y `src/worker/bandejaMcp.ts` (conector).
Perfiles: [PERFILES.md](PERFILES.md#prioridades-pedido-de-rodrigo-del-18122026).

## Qué entra

- Sus **tareas** abiertas (propias y las que colabora) vencidas, de hoy o de los próximos 7 días.
- Los **WhatsApp** de Darwin asignados a la persona o de sus contactos, sin contestar hace más de una hora
  (`pendientesDeRespuesta`), con lo que pidió según el resumen de Darwin. Salen solos cuando le contestan.
- Sus **negocios frenados** (`bandejaPlata.ts`): abiertos, 21 días o más en la misma etapa, 14 sin actividad y sin una tarea
  abierta. Los 15 de mayor monto.

Pestañas (19/12, Rodrigo: «decisiones, to do y money»): **Decisiones** (lo que tiene opciones para elegir: avisos con
opciones y negocios frenados; `pestana: 'decisiones'`), **Tareas** (el resto) y **Plata** (`GET /api/bandeja/plata`).

Plata va por unidad de negocio (19/12, Ro: «dividirlo por las 3 unidades principales y el total, y más que nada Formas Shop,
que es lo que más lidero»), con la forma del tablero de Formas Shop (formas-shop-tablero, `shop_data.py`). Selector Shop /
Corporate / NoEstrés / Total (se recuerda en el celular), fijo arriba con las pestañas. Se vuelve a pedir cada 2 minutos
mientras está a la vista. En cada unidad:
- Hoy, en vivo (19/12, Ro): pedidos de hoy por `fecha_pedido` y los del mismo día de la semana pasada. Los pedidos entran a
  los pocos minutos por el aviso de Finnegans (`pedidosfin.ts`).
- Venta del mes: pedidos de la unidad del 1.° a hoy por `fecha_pedido`, sin anulados, sin IVA; pedidos y ticket promedio.
- Objetivo del mes de Finnegans (documentos «Objetivos de venta», que `scripts/pedidos-totales.mjs` manda en `objetivos` a
  `/hooks/pedidos/totales` y `objetivos.ts` guarda en settings `objetivos_venta`). Exigible a hoy = objetivo × día / días del
  mes; semáforo verde ≥ 100 %, amarillo desde 85 %, rojo abajo. El objetivo es de la unidad entera: solo lo ve quien ve la
  unidad entera. Corporate no tiene objetivo cargado hoy y se dice.
- A este ritmo: venta / días hábiles pasados × días hábiles del mes (feriados de la tabla), desde el 5.° hábil.
- Últimos 7 días contra los 7 anteriores y la estimación de los próximos 7 (KPIs EOS, `eos.ts`).
- Por cobrar y por facturar (Finnegans: `saldo_pendiente_de_pago_mxn`, `importe_por_facturar`), con los pedidos más grandes.
- Solo Formas Shop: venta del mes por vendedora (a quien ve la unidad entera).
Total: la suma de las tres; el objetivo, la suma de los cargados, diciendo cuáles faltan.
Quién ve qué: Dirección y quien no es de Ventas, las unidades enteras y el total; la gerencia, su unidad entera; una vendedora,
lo suyo y lo de quienes atiende (`duenosVistos`) en sus unidades.

No se guarda nada aparte: los ítems se arman al pedirlos.

## Semáforo

Regla fija, con texto y no solo color: **Urgente** (rojo) = vencida, vence hoy o cliente esperando; **Esta semana**
(amarillo) = vence en 1 a 3 días hábiles; **Puede esperar** (verde) = después. Días hábiles con los feriados del cronograma
(`ncPlazos.ts`). Dentro de cada color, lo más viejo primero (las de prioridad alta cuentan un día antes).

## Acciones

Cada ítem trae sus `acciones` y la `recomendada`. «Ya la hice» completa la tarea y «Posponer» le mueve el vencimiento
(próximo día hábil, el lunes o una fecha, a las 9), las dos con `updateActivity` como en Tareas. «Abrir» lleva a la tarea
en el Hub o a la conversación en Darwin.

**Mails que escribe Claude** (`bandejaMail.ts`): entre las primeras 25 tareas, las que piden escribirle a alguien (cotización,
seguimiento, contactar, confirmar, reseña…) y tienen un contacto con mail que la persona puede ver vienen con la acción `mail`
recomendada («Escribirle a Laura»). Al tocarla, Claude escribe el mail con la tarea y lo último que se habló con ese contacto
(solo lo que la persona ve); las de reseña y fotos usan el mensaje de siempre. La persona lo puede cambiar y toca «Mandar»:
sale desde su casilla (delegación de Gmail) al mail del contacto, queda en la ficha con el mismo Message-ID que trae la
sincronización, y la tarea queda hecha. «No, gracias» cierra sin mandar nada.

**WhatsApp que escribe Claude** (`bandejaWhatsapp.ts`): mientras WhatsApp deja escribir libre (24 horas desde el último mensaje
del cliente), la acción recomendada es «Contestarle a Ana». Claude escribe la respuesta con el resumen de Darwin, los datos que
juntó la IA y los mensajes cargados; la persona la cambia si quiere y toca «Mandar por WhatsApp»: sale por Darwin
(`POST /v1/thread/{número}/messages/outbound`, con el canal de la conversación, que es el número antes del guion en su id),
queda en la ficha del contacto y la conversación deja de esperar. Pasadas las 24 horas solo queda «Abrir en Darwin» (WhatsApp
pide una plantilla). Ojo: los mensajes del día los carga Claude a la noche; lo de hoy llega por el resumen de Darwin.

**Negocio frenado**: «Seguimiento mañana» crea una tarea de llamada para el próximo día hábil vinculada al negocio y su contacto
(`POST /activities`); «Cierre en 2 semanas» le corre la fecha de cierre (`PATCH /records/deal/:id`). Las dos por las rutas de
la pantalla (`llamarApi`), con sus permisos.

## Avisos de tu Claude

Lo que el Hub no ve (tu Calendar, mails que no son de clientes, suscripciones, oportunidades) lo carga **el Claude de cada
uno** con `bandeja_cargar`, desde una tarea programada en su cuenta con sus conectores de Gmail y Calendar. Van a
`bandeja_avisos` (migración 0181) y son **privados**: solo los ve y los toca su dueño, ni los administradores. Se repiten por
`clave` (cargar de nuevo actualiza) y vencen a los 14 días. Semáforo por su fecha, como las tareas; sin fecha, «Esta semana».
Cada aviso puede traer `deduccion` (lo que Claude sacó en limpio), `recomendacion` (su sugerencia) y hasta 3 `opciones`
(la recomendada primero). Tocar una opción la anota (`/bandeja/elegir`, estado «decidido») y sale de la lista; el Claude de
la persona la ve en `decididos` de `/bandeja`, la hace en su próxima pasada y la cierra con `bandeja_resolver`. Además:
«Abrir» (el mail o el evento), «Listo» (sin opciones), «Posponer» y «No me interesa».

**Negocios que avanzaron o se cayeron** (19/12, Rodrigo: «sugerencias de pasar negocios en decisiones según lo que leas en mail o
WhatsApp»): el Claude de la persona carga un aviso `origen: 'negocio'` con una opción que mueve el negocio
(`{ texto: 'Pasar a Envío de cotización', negocio: id, etapa: id }`). Esa opción no espera a la próxima pasada: al tocarla el Hub
cambia la etapa en el momento por `PATCH /records/deal/:id` (`llamarApi`, mismos permisos y campos obligatorios que la pantalla;
si falta un dato, el error sale en la app y el aviso queda) y el aviso queda hecho.

Texto para la tarea programada (cada mañana, en el Claude de cada uno):

> Revisá mi Gmail de los últimos 2 días y mi Calendar de hoy y mañana. Con `bandeja` del conector Formas Hub fijate qué ya
> tengo. Cargá con `bandeja_cargar` lo que pide que haga algo y no está: reuniones para preparar o confirmar, mails que esperan
> mi respuesta y no son de clientes del Hub, suscripciones que vencen o cobran, y oportunidades de venta. Nada de publicidad.
> En cada uno poné lo que deduzcas, tu sugerencia y, si hay que decidir, hasta 3 opciones que puedas hacer vos. Antes, hacé lo
> que elegí en `decididos` y cerralo con `bandeja_resolver`.

Rutas: `GET /api/bandeja`, `POST /api/bandeja/cargar` (`items`), `POST /api/bandeja/elegir` (`clave`, `opcion`), `POST /api/bandeja/descartar` (`clave`), `POST /api/bandeja/borrador` (`clave`), `POST /api/bandeja/mandar` (`clave`, `asunto`, `texto`),
`POST /api/bandeja/posponer` (`clave`, `hasta`) y `POST /api/bandeja/resolver` (`clave`).

## La app

`web/prioridades`, compilada con `vite.prioridades.config.ts` a `dist/prioridades` y servida en **hub.formas.ar/prioridades**.
Se instala en el celular (manifest y service worker propios; el service worker no guarda nada). Mismo login que el Hub: sin
sesión va a «Ingresar con Google» y vuelve. Al volver a la app se trae todo de nuevo, así lo resuelto en otro lado sale solo.
Prueba de pantalla: `test/pantalla-prioridades.test.mjs`.
