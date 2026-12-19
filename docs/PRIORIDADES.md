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

Rutas: `GET /api/bandeja`, `POST /api/bandeja/borrador` (`clave`), `POST /api/bandeja/mandar` (`clave`, `asunto`, `texto`),
`POST /api/bandeja/posponer` (`clave`, `hasta`) y `POST /api/bandeja/resolver` (`clave`).

## La app

`web/prioridades`, compilada con `vite.prioridades.config.ts` a `dist/prioridades` y servida en **hub.formas.ar/prioridades**.
Se instala en el celular (manifest y service worker propios; el service worker no guarda nada). Mismo login que el Hub: sin
sesión va a «Ingresar con Google» y vuelve. Al volver a la app se trae todo de nuevo, así lo resuelto en otro lado sale solo.
Prueba de pantalla: `test/pantalla-prioridades.test.mjs`.
