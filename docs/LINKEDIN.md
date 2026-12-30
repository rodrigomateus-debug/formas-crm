# LinkedIn (Inbound Tools)

Pedido del 28/12/2026: ver en el Hub la actividad de LinkedIn de cada comercial, que hoy está en Inbound Tools. Va por partes:

1. **La conexión y el permiso de cada persona.**
2. **La actividad por comercial**, en Analíticas → LinkedIn.
3. **El resumen del día** en la actividad del contacto y de la empresa, con el logo de LinkedIn, como el de [Darwin](DARWIN.md).

## La conexión

En Configuración → Integraciones un administrador toca **Conectar**, inicia sesión en Inbound Tools y vuelve. Es OAuth con su MCP
(`src/worker/inbound.ts`); el Hub ve lo que ve esa cuenta.

- El permiso de Inbound Tools es uno solo y también deja mandar mensajes y tocar campañas. El Hub llama únicamente a las
  herramientas de `LECTURAS`, y `leerInbound` es el único lugar que lee datos. `get_contact_profile` queda afuera: al leer un perfil
  lo vincula con su empresa allá.
- Los tokens se guardan cifrados (AES-GCM) con una clave que sale de `SESSION_SECRET`. Si esa clave cambia, hay que volver a conectar.
- En los errores nunca va el cuerpo de la respuesta, que puede traer datos de clientes.
- **Probar la conexión** pregunta qué herramientas hay; no lee datos de nadie.
- **Desconectar** borra los tokens y le avisa a Inbound Tools.

## El permiso de cada persona

En Analíticas → LinkedIn cada comercial elige si el Hub puede leer lo suyo. Sin contestar vale como no. Ni un administrador lo cambia
por otra persona; ve quién contestó qué.

Además, para que se puedan leer sus conversaciones, cada una tiene que activar en Inbound Tools, en Bandeja de entrada →
engranaje que está al lado de las pestañas (no la Configuración del menú), «Permitir que los admins accedan a mis conversaciones».

Si deja de permitirlo, sus números y la lista de sus conversaciones se borran. Los resúmenes ya escritos quedan en cada contacto.

## La actividad por comercial

`src/worker/linkedin.ts`. Invitaciones enviadas y aceptadas, personas contactadas, respuestas, comentarios, reacciones y visitas, un
renglón por comercial y día (`linkedin_dias`). Los administradores ven a todos; cada comercial, lo suyo.

- De 0 a 6 de la mañana se lee ayer, y los 30 días anteriores de quien recién lo permitió, de a 15 por corrida. «Leer lo que falta» lo hace en el
  momento, de a 20. Cada día se lee otra vez dos días después: las respuestas pueden entrar más tarde.
- Se pide de a una persona, solo de quienes lo permiten. La única lectura con todo el equipo es la que trae los nombres para vincular, y
  de esa no se guarda ningún número.
- Inbound Tools no manda el mail. Si el nombre es el mismo, se vincula sola; si no, la elige un administrador abajo de la tabla.
- Las tasas las calcula el Hub.
- «Contactadas» y «Respuestas» no se suman por día: Inbound Tools cuenta a cada persona una vez por período. Al mirar un período se le
  pide entero, de a una persona, y queda en `linkedin_periodos` (vale por el día, o para siempre si se leyó dos días después de
  terminado). Va del primer al último día leído dentro de lo elegido, para no pedir nada anterior a los 30 días permitidos. Si no
  contesta en 8 segundos va «—», nunca la suma.
- El scoring no viene en lo que se lee.

## El resumen del día

`src/worker/linkedinResumen.ts`, de 0 a 6 de la mañana, después de los números.

- Por cada persona que lo permite (acá y en Inbound Tools: tiene que estar en `accessibleUsers`), se listan las conversaciones que se
  movieron desde ayer. En la tabla, «sin conversaciones» marca a quien le falta activarlo allá.
- Si la persona es un contacto del Hub, por su perfil de LinkedIn (`linkedin_url`), se leen los mensajes, Claude arma el resumen y queda como
  nota con `meta.linkedin` en el contacto y su empresa. Sin nada relevante, no se escribe. De quien no es contacto **no se leen los mensajes**.
- Si hay un contacto con el mismo nombre, se sugiere en Analíticas → LinkedIn y una persona confirma. Al confirmar, el perfil queda en el contacto.
- El texto de los mensajes no se guarda. En `linkedin_chats` quedan nombre, titular, perfil, de quién fue el último mensaje y qué día.
- Se reintenta hasta 3 veces. Si pasa un día entero sin poder leer, ese día no se recupera.
- El formato de los mensajes se comprobó con la cuenta real el 28/12/2026 (`isSender` viene 0 o 1; `dateFrom` va en UTC con «Z»). No está
  documentado: si cambia, el error (`linkedin_resumenes.detalle`) dice qué campos vinieron, nunca el contenido.

Desde Claude: `linkedin_contacto`, `linkedin_sugeridas`, `linkedin_permiso`, `linkedin_estado`, `linkedin_actividad`, `linkedin_vincular` y `linkedin_actualizar`. Perfiles: [PERFILES.md](PERFILES.md#linkedin-28122026-linkedinmd).

Prueba: `test/linkedin.test.mjs`.
