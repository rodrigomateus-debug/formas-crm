# LinkedIn (Inbound Tools)

Pedido del 28/12/2026: ver en el Hub la actividad de LinkedIn de cada comercial, que hoy está en Inbound Tools. Va por partes:

1. **La conexión y el permiso de cada persona** (esta).
2. La actividad por comercial, en Analíticas → LinkedIn. Pendiente.
3. El resumen del día en la actividad del contacto y de la empresa, con el logo de LinkedIn, como el de [Darwin](DARWIN.md). Pendiente.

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

Además, para que se puedan leer sus conversaciones, cada una tiene que activar en Inbound Tools, en Inbox → engranaje, «Permitir que
los admins accedan a mis conversaciones».

Desde Claude: `linkedin_permiso` y `linkedin_estado`. Perfiles: [PERFILES.md](PERFILES.md#linkedin-28122026-linkedinmd).

Prueba: `test/linkedin.test.mjs`.
