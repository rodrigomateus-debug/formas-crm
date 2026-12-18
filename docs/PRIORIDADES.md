# Prioridades: lo que le toca a cada uno

Pedido de Rodrigo del 18/12/2026: una app aparte, para el celular y sin distracciones, donde cada uno entra y va resolviendo
lo que le toca, ordenado por urgencia con un semáforo y una acción recomendada en cada ítem, y **que se resuelva en todos
lados**: en las tareas del Hub, en el pedido, en el mail que se manda. «Ya tenemos tareas… no es para hacer cosas nuevas en el
Hub que sumen quilombo»: no hay pantallas, menús ni tablas nuevas en el Hub. Cada botón usa la función que ya existe.

Código: `src/worker/bandeja.ts` (rutas `/api/bandeja…`) y `src/worker/bandejaMcp.ts` (conector). La app: `web/prioridades` (se compila con `vite.prioridades.config.ts` a `dist/prioridades`).
Perfiles: [PERFILES.md](PERFILES.md#prioridades-pedido-de-rodrigo-del-18122026).

## Cómo funciona

- **No copia nada.** Los ítems se arman al pedirlos desde lo que ya está en el Hub.
- **Semáforo** (regla fija, con texto y no solo color): **Hoy** (rojo) = vencido, vence hoy o un cliente esperando respuesta;
  **Esta semana** (amarillo) = vence en 1 a 3 días hábiles; **Puede esperar** (verde) = más adelante. Días hábiles con los
  feriados del cronograma (`ncPlazos.ts`). Dentro de cada color, lo más viejo primero (las de prioridad alta, un día antes).
- **Recomendado**: cada ítem trae la acción que conviene (`recomendada`), dicha en palabras (`recomendacion`) y por qué.

## Parte 1: Tareas

- Sus **tareas** abiertas (las propias y las que colabora) vencidas, de hoy o de los próximos 7 días. «Ya la hice» la
  completa y «Posponer» le mueve el vencimiento (mañana hábil, el lunes o una fecha, a las 9): las dos quedan en Tareas.
- Los **WhatsApp** de Darwin donde un cliente suyo (o una conversación asignada a él) espera respuesta hace más de 24 horas
  (`pendientesDeRespuesta`). Recomendado: contestar en Darwin; sale solo cuando le contestan.
- `GET /api/bandeja`, `GET /api/bandeja/cuantos` (los rojos, para el número del ícono), `POST /api/bandeja/posponer`
  (`clave`, `hasta`) y `POST /api/bandeja/resolver` (`clave`).

## Parte 2: la app

- **hub.formas.ar/prioridades**, aparte del Hub: sin menú ni nada más, solo lo que te toca. Se instala en el celular
  («Agregar a la pantalla de inicio» en Safari, «Instalar app» en Chrome) con su ícono y el nombre «Prioridades».
- **Mismo login** que el Hub (la cookie de sesión vale para todo el dominio). Sin sesión, va a «Ingresar con Google» y vuelve.
- Arriba: el saludo (con el apodo), la fecha, cuántas hay de cada color y las pestañas, que salen de `/api/bandeja` (las que
  se sumen aparecen solas). La primera tarjeta es «Ahora», con la recomendada como botón grande («Te lo recomendamos»).
- «Ya la hice» y «Posponer» (Mañana, El lunes u otra fecha) llaman a las mismas rutas que Claude; «Abrir en el Hub» abre
  la tarea en el Hub y «Contestar en Darwin» abre la conversación. Al volver a la app se trae todo de nuevo, así lo resuelto
  en otro lado sale solo.
- `public/sw.js` no guarda nada (solo avisa si no hay conexión); el del Hub no se mete en `/prioridades/`.
- Prueba de pantalla: `test/pantalla-prioridades.test.mjs`.

## Lo que sigue (plan aprobado el 18/12/2026)

3. **Decisiones que se resuelven de verdad**: negocio frenado (seguimiento, mover el cierre, darlo por perdido), factura que
   te toca (aprobarla, con confirmación), no conformidad (tomarla), con las rutas de siempre.
4. **Contestar mails** desde la app: respuesta sugerida que sale desde la casilla de cada uno y queda en la ficha.
5. **Lo que trae el Claude de cada uno** (mails internos, agenda, lo personal), privado para su dueño.
