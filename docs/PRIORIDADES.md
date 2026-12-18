# Prioridades: lo que le toca a cada uno

Pedido de Rodrigo del 18/12/2026: una app aparte, para el celular y sin distracciones, donde cada uno entra y va resolviendo
lo que le toca, ordenado por urgencia con un semáforo y una acción recomendada en cada ítem, y **que se resuelva en todos
lados**: en las tareas del Hub, en el pedido, en el mail que se manda. «Ya tenemos tareas… no es para hacer cosas nuevas en el
Hub que sumen quilombo»: no hay pantallas, menús ni tablas nuevas en el Hub. Cada botón usa la función que ya existe.

Código: `src/worker/bandeja.ts` (rutas `/api/bandeja…`) y `src/worker/bandejaMcp.ts` (conector). La app va en un PR aparte.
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

## Lo que sigue (plan aprobado el 18/12/2026)

2. **App «Prioridades»** aparte en `/prioridades`, instalable en el celular, con el mismo login: Decisiones, Tareas y Números.
3. **Decisiones que se resuelven de verdad**: negocio frenado (seguimiento, mover el cierre, darlo por perdido), factura que
   te toca (aprobarla, con confirmación), no conformidad (tomarla), con las rutas de siempre.
4. **Contestar mails** desde la app: respuesta sugerida que sale desde la casilla de cada uno y queda en la ficha.
5. **Lo que trae el Claude de cada uno** (mails internos, agenda, lo personal), privado para su dueño.
