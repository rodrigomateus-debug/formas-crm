# Prioridades: la bandeja de cada uno

Pedido de Rodrigo del 18/12/2026: una bandeja donde cada uno vea lo que le toca, ordenado por urgencia, con un semáforo y una
acción recomendada en cada ítem, y botones simples para resolver, posponer o delegar. Con el tiempo suma lo que el Claude de
cada uno trae de sus mails y su agenda. Inspirado en asistentes de «decisiones y pendientes», con el diseño del Hub.

Código: `src/worker/bandeja.ts` (rutas `/api/bandeja…`), `src/worker/bandejaMcp.ts` (conector), `web/src/pages/Prioridades.tsx`,
migración `0180_bandeja.sql`. Perfiles: [PERFILES.md](PERFILES.md#prioridades-pedido-de-rodrigo-del-18122026).

## Cómo funciona

- **No copia nada.** Al abrirla, arma los ítems desde lo que ya está en el Hub. Cada botón hace lo mismo que la pantalla de
  origen: no hay una lista paralela que se desactualice.
- **Semáforo** (regla fija, con texto y no solo color): **Hoy** (rojo) = vencido, vence hoy o un cliente esperando respuesta;
  **Esta semana** (amarillo) = vence en 1 a 3 días hábiles; **Puede esperar** (verde) = más adelante. Días hábiles con los
  feriados del cronograma (`ncPlazos.ts`). Dentro de cada color, lo más viejo primero (las de prioridad alta, un día antes).
- **Recomendado**: cada ítem trae la acción que conviene y por qué. La primera tarjeta está en foco y su botón recomendado es
  el principal; en las demás dice «· recomendado».
- **Posponer**: «Mañana» (el próximo día hábil), «El lunes» o una fecha, a las 9. Se cuenta cuántas veces se pospuso: desde
  la segunda se ve en la tarjeta y a la tercera la recomendación lo dice.
- **Lo que eligió cada uno** (`bandeja_elecciones`): solo para lo que no es una tarea (posponer, «ya está resuelto») y las
  veces que se pospuso. Con una `huella` del estado de la fuente: si el cliente vuelve a escribir, el WhatsApp reaparece.

## Parte 1: pestaña Tareas

- Sus **tareas** abiertas (las propias y las que colabora) vencidas, de hoy o de los próximos 7 días. «Ya la hice» la
  completa, «Posponer» le mueve el vencimiento, «Abrir» abre la tarea ahí mismo.
- Los **WhatsApp** de Darwin donde un cliente suyo (o una conversación asignada a él) espera respuesta hace más de 24 horas
  (`pendientesDeRespuesta`). Recomendado: contestar en Darwin. «Ya está resuelto» la saca hasta que el cliente escriba de nuevo.
- En la barra lateral, «Prioridades» con el número de rojos (se actualiza al abrir y cada 5 minutos, no en cada pantalla).

## Lo que sigue (plan elegido el 18/12/2026)

2. **Decisiones** del Hub con reglas: entregas con traba de pago, colgadas, no conformidades, negocios quietos, documentos
   con señal fuerte, campañas para aprobar, preguntas de facturación. «Resolver» solo con acciones que se pueden deshacer.
3. **Delegar** a quien pueda ver el registro, y la bandeja del equipo para administradores, gerencia y back office.
4. **Números** de cada perfil, que abren su pantalla.
5. **Lo que trae el Claude de cada uno** (mails, agenda, lo personal): `bandeja_cargar` desde una tarea programada en Claude,
   con título, resumen corto y link (nunca el mail entero), privado para su dueño y con vencimiento.
