# Facturar pedidos desde el Hub con un agente

Pedido de Rodrigo del 02/12/2026; plan aprobado el 03/12/2026. En un pedido aparece **Facturar**. El botón no emite nada:
deja una solicitud que toma un agente (Claude con el skill `facturar-en-finnegans`), que revisa el pedido y al cliente,
pregunta en el pedido lo que es de criterio y propone la tabla de validación con el body exacto que va a mandar a Finnegans.
La factura se graba y se pide el CAE **recién cuando una persona con «Aprueba facturas» toca «Aprobar y emitir»** sobre esa
propuesta. Si algo cambia, vuelve a aprobación.

Código: `src/worker/facturacion.ts` (lógica y permisos), `src/worker/mcp.ts` (herramientas del agente),
`web/src/pages/Facturacion.tsx` (recuadro del pedido), Configuración → Facturación. Tablas: `facturaciones` y
`facturacion_eventos` (migración 0121). Prueba: `test/facturacion.test.mjs`.

## Etapas

1. **PR 1 (este):** la cola, los estados, el recuadro del pedido, la aprobación con huella, los permisos, las
   herramientas del MCP y el interruptor. Sin disparo automático: un agente (o un administrador desde su Claude conectado
   al Hub) toma las solicitudes a mano con `facturacion_pendientes`.
2. **PR 2:** el disparo. Una tarea programada de Claude sin horario, en la cuenta de alguien de facturación, que el Worker
   dispara cuando hay algo para hacer (alternativa: GitHub Actions).
3. **El skill:** sección «Desde el Hub» en `facturar-en-finnegans`.
4. **Piloto:** FP DEMO primero, después Formas Shop.

## Estados

| Estado | Qué pasa | Quién sigue |
|---|---|---|
| `solicitada` | Pedida (o contestada, o con cambios pedidos) | El agente |
| `en_revision` | El agente la está revisando (la toma 30 minutos) | El agente |
| `con_preguntas` | El agente preguntó algo de criterio | Quien la pidió o quien aprueba |
| `para_aprobar` | Tabla de validación y body propuestos, con su huella | Quien aprueba |
| `aprobada` | Aprobada (vence a las 24 horas) | El agente |
| `emitiendo` | El agente anotó la identificación y está grabando | El agente (si se corta, retoma por el GET, nunca repite el POST) |
| `emitida` / `cancelada` / `error` | Cerrada | — |

Una sola solicitud abierta por pedido. Se cancela en cualquier estado antes de `emitiendo`.

## Permisos

| Perfil | Ve el estado | Pide | Contesta y pide cambios | Aprueba |
|---|---|---|---|---|
| Administradores | Sí | Sí | Sí | Solo con «Aprueba facturas» |
| Back office | De los pedidos que ve | De los pedidos que edita como suyos | Sí | Solo con «Aprueba facturas» |
| Comercial | De sus pedidos | No | No | No |
| Producción y Logística | Sí, solo lectura | No | No | No |
| Marketing | No (no ve pedidos) | No | No | No |
| Solo mira | Sí, solo lectura | No | No | No |

- **Aprueba facturas** (Configuración → Facturación, lo dan los superadmins): el administrador principal (`ADMIN_EMAIL`)
  aprueba siempre. Se aprueba solo desde la pantalla con la sesión de la persona: con un token (ni el de Claude) o
  «Ver como», no.
- **El agente**: el usuario marcado como agente de facturación (su token del MCP). Solo trabaja solicitudes y nunca
  aprueba. Los administradores también pueden usar las herramientas del agente, para probar.
- **Interruptor** (Configuración → Facturación, superadmins): apagado, el botón no aparece, no se aprueba y el agente no
  toma ni graba nada. Arranca apagado.

## La huella

`facturacion_proponer` guarda el body y devuelve su huella: SHA-256 del JSON canónico (claves ordenadas, sin espacios).
La aprobación guarda esa huella. Antes del POST, el agente rearma el body con los datos de ese momento y llama a
`facturacion_emitiendo` con su huella: si no es la aprobada o la aprobación venció, el Hub lo frena.

## Herramientas del MCP (solo el agente)

`facturacion_pendientes`, `facturacion_tomar`, `facturacion_mensaje`, `facturacion_preguntar`, `facturacion_proponer`,
`facturacion_emitiendo` y `facturacion_resultado`. Al emitir, la factura queda enseguida en el pedido (tabla `files`, con
la misma identificación que usa el sincronizador de `finnegans.ts`, que no la duplica) y, si tiene CAE, en «Número de
factura». El PDF lo sigue bajando el workflow «Facturas de pedidos (PDF)».

## Avisos

Por la campanita (`avisos.kind = 'facturacion'`): a quienes aprueban cuando se pide, cuando hay una propuesta y cuando
vence una aprobación; a quien la pidió y a quienes aprueban cuando el agente pregunta, cuando se emite y cuando hay un
error. En la línea de tiempo del pedido quedan una nota al pedirla y otra al emitirla.
