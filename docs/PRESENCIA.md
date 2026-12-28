# Quién está usando el Hub ahora

Pedido de Rodrigo del 24/12/2026: ver arriba a la derecha, al lado del tema, qué personas están usando el Hub, casi en vivo, y
distinguir a quien lo usa a través de Claude. Está en beta ([BETA.md](BETA.md)).

| Cómo lo usa | Qué se ve | Al pasar el mouse |
|---|---|---|
| A mano | Su foto, con un puntito verde | «Usándolo ahora» |
| Abierto, sin tocar hace 5 minutos o más | Su foto apagada, con un aro ámbar | «Ausente» |
| Con Claude | La carita de un agente, con su foto chiquita abajo y sin puntito | «Con Claude, hace 2 min» |
| Las dos cosas | Su foto con el puntito, y la carita chiquita abajo a la izquierda | «Usándolo ahora · Con Claude, hace 2 min» |

El puntito (pedido de Rodrigo del 28/12/2026) dice si la persona está en la pantalla, como en los chats de trabajo: lleno, la está usando;
aro, ausente. Cambia la forma además del color, y en la lista va escrito. Quien solo usa Claude no lo lleva, porque puede no estar ahí.

Una persona sale una sola vez, aunque tenga varias pestañas o la compu y el celular. Si son muchas, tres fotos y «+N». Desde el celular
y la pantalla del Depósito se cuenta a la persona, pero no se muestran las fotos.

**No se guarda ni se muestra** en qué pantalla está cada uno, qué le pidió a Claude, ni un historial de horarios.

## Quién

Todo el equipo, cualquier perfil (también «Solo mira»), ve lo mismo. Los invitados de afuera de Formas no ven ni aparecen. Mirando con
«Ver como», quien aparece es el superadmin, no la persona que mira. Desde Claude: `quien_esta_en_el_hub`, con el mismo permiso.

## Cómo funciona, y por qué no carga la base

- La lista vive en un Durable Object de Cloudflare (`Presencia`, `src/worker/presencia.ts`), no en D1. Cada pantalla abierta mantiene un
  WebSocket con él (`web/src/presencia.ts`).
- Para conectarse alcanza un pase firmado que ya viene en `/meta`: conectar, latir y cambiar de estado no leen ni escriben D1. El
  pase dura 4 horas; renovarlo lee al usuario una vez (así, a quien se da de baja se lo deja de ver y deja de ver).
- La pantalla late una vez por minuto; lo contesta Cloudflare sin despertar al objeto. Quien cierra sale en unos 5 segundos; una compu que
  se duerme o se queda sin internet, en 3 a 5 minutos.
- Cada herramienta usada por el conector es una señal (`senalClaude`), como mucho una por minuto por persona, que se apaga a los 5 a 7
  minutos. Va aparte: la llamada no espera y no falla por esto. La última señal se guarda en el objeto, no en D1, y se borra al apagarse.
- Por la misma conexión llega, en el momento, que a la persona le escribieron ([sonido](CONVERSACION.md)): solo el número del mensaje y
  dónde está, y solo a quien le llega.
- Si el servicio no responde, no se ve nada y el Hub sigue igual. La pantalla reintenta a los 10 s, 20 s, 40 s… y deja a los 8 intentos.

**Lo que no se puede distinguir.** Las tareas programadas y los hilos de Claude de una persona entran con la misma conexión que cuando
chatea: se ven «con Claude» aunque no esté sentada ahí. Los tokens hechos a mano (el agente de facturación, Darwin, los
workflows) no cuentan.

Al conectarse, la pantalla dice también su versión. No se les manda a las demás: la usa `quien_esta_en_el_hub` para marcar `version_vieja`
([VERSION.md](VERSION.md)).

## Costo

Entra en Workers Paid, que ya se usa (incluye por mes 1 millón de pedidos y 400.000 GB-s de Durable Objects para toda la cuenta).
Estimado con 20 personas y dos pestañas cada una: unos 2.000 pedidos por día, y 12.000 si todas usaran Claude sin parar. Aunque el objeto no
descansara nunca, serían unos 330.000 GB-s por mes.

## Apagarlo y volver atrás

- **Apagarlo:** un PR que saque `durable_objects` de los dos `wrangler*.jsonc` y deje `exports` y la clase. Sin ese enlace no se ve nada
  y lo demás sigue igual.
- **Ojo con «Volver a la versión anterior»** ([SALUD.md](SALUD.md)): Cloudflare no deja volver a una versión de antes de que exista un
  Durable Object. Se estrenó el 24/12/2026 (#588, versión 2702c88a), junto con otros dos cambios: no se puede volver a antes de esa. Desde
  la siguiente, volver atrás anda como siempre.
