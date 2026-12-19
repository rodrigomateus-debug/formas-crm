# Prioridades

Pedido de Rodrigo del 18/12/2026: una app aparte para el celular donde cada uno ve lo que tiene pendiente, ordenado por
urgencia, y lo resuelve ahí mismo. No suma pantallas, menús ni tablas al Hub: cada botón usa la función que ya existe.

Código: `src/worker/bandeja.ts` (rutas `/api/bandeja…`) y `src/worker/bandejaMcp.ts` (conector).
Perfiles: [PERFILES.md](PERFILES.md#prioridades-pedido-de-rodrigo-del-18122026).

## Qué entra

- Sus **tareas** abiertas (propias y las que colabora) vencidas, de hoy o de los próximos 7 días.
- Los **WhatsApp** de Darwin asignados a la persona o de sus contactos, sin contestar hace más de 24 horas
  (`pendientesDeRespuesta`). Salen solos cuando le contestan en Darwin.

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

## Avisos de tu Claude

Lo que el Hub no ve (tu Calendar, mails que no son de clientes, suscripciones, oportunidades) lo carga **el Claude de cada
uno** con `bandeja_cargar`, desde una tarea programada en su cuenta con sus conectores de Gmail y Calendar. Van a
`bandeja_avisos` (migración 0181) y son **privados**: solo los ve y los toca su dueño, ni los administradores. Se repiten por
`clave` (cargar de nuevo actualiza) y vencen a los 14 días. Semáforo por su fecha, como las tareas; sin fecha, «Esta semana».
Cada aviso puede traer `deduccion` (lo que Claude sacó en limpio), `recomendacion` (su sugerencia) y hasta 3 `opciones`
(la recomendada primero). Tocar una opción la anota (`/bandeja/elegir`, estado «decidido») y sale de la lista; el Claude de
la persona la ve en `decididos` de `/bandeja`, la hace en su próxima pasada y la cierra con `bandeja_resolver`. Además:
«Abrir» (el mail o el evento), «Listo» (sin opciones), «Posponer» y «No me interesa».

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
