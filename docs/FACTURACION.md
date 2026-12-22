# Facturar pedidos desde el Hub con un agente

Pedido de Rodrigo del 02/12/2026; plan aprobado el 03/12/2026. En un pedido aparece **Facturar**. El botón no emite nada:
deja una solicitud que toma un agente (Claude con el skill `facturar-en-finnegans`), que revisa el pedido y al cliente,
pregunta en el pedido lo que es de criterio y propone la tabla de validación con el body exacto que va a mandar a Finnegans.
La factura se graba y se pide el CAE **recién cuando una persona con «Aprueba facturas» toca «Aprobar y emitir»** sobre esa
propuesta. Si algo cambia, vuelve a aprobación.

Dónde aparece (07/12/2026): el recuadro **Facturación** está en la ficha del pedido y en su vista previa (el panel que se
abre al tocar un pedido), el mismo componente con los mismos permisos. Mientras el pedido no tenga la factura adjunta (el PDF
que baja de Finnegans), va primero: arriba de la columna derecha de la ficha y arriba de «Acerca de este pedido» en la vista
previa. Con la factura adjunta vuelve a su lugar, abajo de los productos.
Ya facturado (factura adjunta y `importe_por_facturar` en cero o vacío): el botón **Facturar** no aparece y la API (y el
conector) rechazan pedir otra con 409. Si Finnegans dice que falta facturar una parte, se puede pedir la siguiente.

Tag **Sin facturar** en Pedidos (07/12/2026): en la tarjeta del tablero y al lado del nombre en la tabla, con el botón
«Sin facturar» entre los filtros. Sale de lo que Finnegans dice que falta facturar (`importe_por_facturar`, que calcula
`scripts/pedidos-totales.mjs` cada hora y desde 2023 una vez por día): rojo «Sin facturar» si falta el pedido entero, ámbar
«Facturado en parte» si ya tiene alguna factura y queda algo. Sin ese dato (sin PDV de Finnegans o que todavía no cruzó) o
anulado, no se marca. Regla en `src/worker/facturado.ts` (y la misma en `web/src/lib.tsx`); el conector la devuelve como
`facturacion` en cada pedido de `search_records`. Prueba: `test/sin-facturar.test.mjs`.

Estado y próxima tanda (07/12/2026): arriba del recuadro dice en qué está la factura (en cola, en proceso, esperando una
respuesta, esperando la autorización y de quién, autorizada, emitiendo, facturado o con error) y cuándo la toma el agente
(«Próxima facturación: hoy a las 12:00»). El horario sale de Configuración → Facturación (cada hora a los N minutos, de tal a
tal hora, qué días; por defecto lunes a viernes de 9 a 19, hora de Argentina); lo cambian los superadmins y tiene que
coincidir con la tarea programada de Claude (cambiarlo en el Hub no cambia la tarea). Con la facturación apagada, el
recuadro lo dice. Facturado y con la factura adjunta, el recuadro muestra solo la factura («Ver detalle» abre el resto).
Ya emitida, el texto largo del agente sobre el mail no se repite en la tarjeta: si salió, dice «Mail enviado»; si no salió,
queda la marca «Mail sin enviar» con «Ya salió» para confirmarlo (quien la pidió, quien aprueba facturas o quien puede pedirla
en ese pedido; desde Claude, `facturar_pedido` con `accion: mail_enviado`). El texto completo está en «Ver detalle», que se
cierra con «Ocultar detalle» (16/12/2026).
La vista del pedido (`GET /records/order/:id/facturacion`, y `pedido_detalle` → facturacion en el conector) trae `agente`
(`activa`, `proxima`, `horario`) y `aprobadores`; el horario se ve en el conector con `configuracion` → facturacion.

Código: `src/worker/facturacion.ts` (lógica y permisos), `src/worker/mcp.ts` (herramientas del agente),
`web/src/pages/Facturacion.tsx` (recuadro del pedido), Configuración → Facturación. Tablas: `facturaciones` y
`facturacion_eventos` (migración 0121). Prueba: `test/facturacion.test.mjs`.

## Etapas

1. **PR 1 (este):** la cola, los estados, el recuadro del pedido, la aprobación con huella, los permisos, las
   herramientas del MCP y el interruptor. Sin disparo automático: un agente (o un administrador desde su Claude conectado
   al Hub) toma las solicitudes a mano con `facturacion_pendientes`.
2. **PR 2 y 3:** que el agente corra solo (abajo, «El agente»): una tarea programada de Claude cada hora y, para lo
   urgente, un botón que lo corre en GitHub Actions.
3. **El skill:** sección «Desde el Hub» en `facturar-en-finnegans`.
4. **Piloto:** FP DEMO primero, después Formas Shop.

## Sin aprobación cuando no hay dudas (10/12/2026)

Pedido de Rodrigo: «que todo lo que sea normal y no tenga dudas directamente se facture con ese botón», y que solo frene ante
una traba **nueva**. Criterio acordado ese día:

**Caso normal** (lo decide el agente, skill `facturar-en-finnegans`, sección «Emisión directa»): el cliente ya tiene facturas
con CAE en esa empresa y va la misma letra y subtipo que la última; se factura el pedido entero o el saldo exacto, con
productos, cantidades y precios iguales al pedido; la percepción es la del padrón del mes y no hay que tocar la ficha; fecha
de hoy (en los primeros 5 días del mes, si el pedido se entregó el mes anterior, pregunta); sin preguntas abiertas, sin avisos
y sin indicaciones especiales en la nota de quien la pidió. Corporate sigue sin CAE.

Entonces el agente manda `facturacion_proponer` con `directa: true` y `controles` (qué controló). **El Hub controla por su
cuenta** (`motivoNoDirecta`): llave prendida, sin traba nueva, sin avisos ni cambios de ficha, con controles, neto en la tabla,
total debajo del tope (si hay), pedido no anulado ni facturado, y que el neto no supere lo que falta facturar: lo que dice
Finnegans (`importe_por_facturar`) y el total menos lo emitido desde el Hub, el menor. Sin el saldo de Finnegans no puede
controlarlo y va a aprobación. **FP DEMO** (body con `EmpresaCodigo` `7`: sin IVA y nunca con CAE) va directo aunque no haya
saldo y sin tope (Rodrigo, 10/12/2026: «se hacen sin IVA y se facturan de una»); si el saldo está, igual se controla. Si todo cierra, la solicitud pasa a `aprobada` sola (`directa = 1`, sin
`aprobada_por`, con la huella de la propuesta) y el agente sigue en la misma corrida con `facturacion_emitiendo` como siempre.
Si no, queda `para_aprobar` con el motivo («No se emitió sola: …») arriba del recuadro y de la tabla.

**Trabas conocidas** (tabla `facturacion_trabas`, migración 0143): lo que ya se encontró y cómo se resuelve. El agente las
recibe en `facturacion_tomar` (`trabas_conocidas`, junto con `emision_directa`). Con algo que no está ni ahí ni en el skill,
propone con `traba_nueva {titulo, detalle}`: el recuadro dice «Traba nueva para revisar» y a quien aprueba le llega el aviso.
Al aprobarla se puede tildar **«Resolver así la próxima vez»** (con el texto de cómo se resuelve) y pasa a la lista. La lista se
ve y se edita en Configuración → Facturación, y desde el conector con `facturacion_trabas` (listar, crear, editar).

Llave **«Emitir sin aprobación los casos normales»** y **tope** (total con IVA a partir del cual siempre se aprueba) en
Configuración → Facturación, solo superadmins (`directa`, `tope_directa` en `settings.facturacion`; prendida y sin tope por
defecto). Siempre queda el rastro: evento «la dio por caso normal y la emite sin aprobación» con los controles, la nota del
pedido «sin aprobación (caso normal, sin dudas)» y el aviso de la factura emitida a quien la pidió y a quienes aprueban.
El aviso «Ya está facturado» y el bloqueo de facturas repetidas siguen igual. Prueba: `test/facturacion-directa.test.mjs`.

**Más casos directos (15/12/2026).** Antes cualquier aviso o cambio de ficha mandaba a aprobación, aunque fuera un dato para
saber. Ahora el agente marca cada uno:

- Aviso `{nivel: "info", texto}`: algo para saber que no cambia la factura (otra dirección de entrega en la descripción, la
  ficha dice CLIFCE pero no corresponde). **No frena.** Un texto suelto o `{nivel: "frena"}` sí frena (posible duplicado,
  total distinto del de Finnegans, padrón sin el cliente…).
- Cambio de ficha `{tipo: "arca", texto}`: alinear la ficha de un cliente nuevo del Shop/STP con lo que dice ARCA (razón
  social, domicilio, categoría de IVA). **No frena.** Cualquier otro cambio de ficha sí.

Se guardan aparte (`notas` y `cambios_arca` en la propuesta) y el recuadro los muestra en gris. Con eso salen solos: el
cliente nuevo del Shop verificado en ARCA (no FCE), la FCE con regla fija (figura en el listado de grandes de ARCA y supera el
mínimo), el cliente del exterior en FP DEMO (B exenta sin CAE) y una solicitud en la que quien aprueba ya contestó la
pregunta. Las reglas van en el skill del agente; el Hub sigue controlando todo lo de arriba.

## Estados

| Estado | Qué pasa | Quién sigue |
|---|---|---|
| `solicitada` | Pedida (o contestada, o con cambios pedidos) | El agente |
| `en_revision` | El agente la está revisando (la toma 30 minutos) | El agente |
| `con_preguntas` | El agente preguntó algo de criterio | Quien la pidió o quien aprueba |
| `para_aprobar` | Tabla de validación y body propuestos, con su huella | Quien aprueba |
| `aprobada` | Aprobada por una persona, o sola si es un caso normal (`directa`). No vence: vale mientras lo aprobado no cambie y sea el mismo mes | El agente |
| `emitiendo` | El agente anotó la identificación y está grabando | El agente (si se corta, retoma por el GET, nunca repite el POST) |
| `emitida` / `cancelada` / `error` | Cerrada | — |

Una sola solicitud abierta por pedido. Se cancela en cualquier estado antes de `emitiendo`.

## Permisos

| Perfil | Ve el estado | Pide | Contesta y pide cambios | Aprueba |
|---|---|---|---|---|
| Administradores | Sí | Sí | Sí | Solo con «Aprueba facturas» |
| Back office | De los pedidos que ve | De los pedidos que edita como suyos | Sí | Solo con «Aprueba facturas» |
| Comercial | De sus pedidos | De sus pedidos (o los de su equipo si lo gerencia; no los sin propietario) | De las que puede pedir | No |
| Producción y Logística | Sí, solo lectura | No | No | No |
| Marketing | No (no ve pedidos) | No | No | No |
| Solo mira | Sí, solo lectura | No | No | No |

- **Aprueba facturas** (Configuración → Facturación, lo dan los superadmins): el administrador principal (`ADMIN_EMAIL`)
  aprueba siempre. Se aprueba desde la pantalla con la sesión de la persona o, desde el 15/12/2026 (pedido de Rodrigo),
  desde su propio Claude: `facturar_pedido` con `accion: aprobar`, la `huella` de la propuesta vigente y `enviar_mail`; queda a
  nombre del usuario del token. Con una integración (Darwin, Zapier, formularios), con «Ver como» o con el usuario del agente, no.
- **El agente**: el usuario marcado como agente de facturación (su token del MCP). Solo trabaja solicitudes y nunca
  aprueba. Los administradores también pueden usar las herramientas del agente, para probar.
- **Interruptor** (Configuración → Facturación, superadmins): apagado, el botón no aparece, no se aprueba y el agente no
  toma ni graba nada. Arranca apagado.

## La huella

`facturacion_proponer` guarda el body y devuelve su huella: SHA-256 del JSON canónico (claves ordenadas, sin espacios).
La aprobación guarda esa huella. Antes del POST, el agente rearma el body con los datos de ese momento y llama a
`facturacion_emitiendo` con ese body: si no es lo aprobado, el Hub lo frena.

**Qué no forma parte de lo aprobado (15/12/2026).** La huella deja afuera `NumeroComprobante`, `IdentificacionExterna`,
`Fecha` y `FechaComprobante`, y suma solo el **mes** de la fecha. Así una propuesta del 14/12 que se emite el 15/12 sigue
aprobada (esa mañana se perdieron tres aprobaciones solo por el cambio de fecha). Si cambia el mes, o cualquier otra cosa
(cliente, letra, renglones, importes, percepción, condición de pago), hay que volver a aprobar. `facturacion_emitiendo`
además frena una fecha posterior a hoy. La aprobación **ya no vence a las 24 horas**: vale mientras lo aprobado no cambie.
Si el agente vuelve a proponer lo mismo (por ejemplo, después de contestar una pregunta estando aprobada, o porque cambió
solo la fecha), la solicitud sigue aprobada (`sigue_aprobada`) y la emite en esa corrida; preguntar ya no borra la
aprobación. Siguen valiendo las huellas de antes (sin número, y con número) para las aprobadas antes de cada cambio.

## Herramientas del MCP (solo el agente)

`facturacion_pendientes`, `facturacion_tomar`, `facturacion_mensaje`, `facturacion_preguntar`, `facturacion_proponer`,
`facturacion_emitiendo` y `facturacion_resultado`. Las trabas conocidas: `facturacion_trabas` (también para quienes aprueban). Al emitir, la factura queda enseguida en el pedido (tabla `files`, con
la misma identificación que usa el sincronizador de `finnegans.ts`, que no la duplica) y, si tiene CAE, en «Número de
factura». El PDF lo baja el workflow «Facturas de pedidos (PDF)», también en FP DEMO (sin CAE y siempre con «FP DEMO
Proforma»). Si no llega, el pedido dice «El PDF no llegó», con el motivo y «Volver a buscar» (`facturaPdf.ts`).

## En espera y errores sin grabar (15/12/2026)

**En espera.** Cuando algo de afuera frena una o varias facturas (el caso del 15/12/2026: la A-00006-00010213 de Corporate
sin CAE frenaba todas las Factura A de Formas, porque ARCA rechaza una factura si la anterior del talonario no tiene CAE), el
agente no cierra con error: llama a `facturacion_esperar` con el bloqueo (título, clave para no duplicarlo, quién lo
resuelve). La solicitud queda «En espera» con su aprobación (`facturaciones.bloqueo_id`, tabla `facturacion_bloqueos`,
migración 0148), no aparece en `facturacion_pendientes` ni despierta al agente, y el recuadro dice qué falta y quién lo
resuelve. Avisa una vez a quien aprueba (por bloqueo) y a quien pidió cada factura.

Se resuelve con «Ya se resolvió» en el recuadro (quienes aprueban), con `facturacion_bloqueos` (`resolver`) desde Claude
(quienes aprueban, administradores y el agente) o con `POST /facturacion/bloqueos/:id/resolver`. Al resolverse, las
solicitudes que lo esperaban siguen solas: las aprobadas se emiten sin volver a aprobar. El agente revisa los bloqueos
abiertos en cada corrida (`facturacion_pendientes` los trae con `accion: revisar_bloqueo`) y los marca resueltos cuando
comprueba que ya no frenan.

**Error sin grabar.** Si `facturacion_resultado` llega con error y no se grabó nada en Finnegans (antes de
`facturacion_emitiendo`, o después con `grabado: false`), la solicitud no se cierra: queda con el motivo y el botón «Ya está
resuelto: reintentá» (una pregunta con `error: true`), con la aprobación guardada. Si se pudo haber grabado algo, se cierra
con error como antes, para que una persona lo revise.

## Bandeja «Facturación» (15/12/2026)

Menú **Facturación** (en Operaciones, después de Entregas), con el número de lo que te toca. Todas las facturas en curso, cada una con quién tiene
la pelota, en pestañas: **Te toca** (aprobar, contestar una pregunta o un error sin grabar), **Esperando aprobación** (la pediste
y la tiene que aprobar otro: dice quién), **Con el agente** (en cola, revisando, aprobada o emitiendo), **En espera** (un
bloqueo, y quién lo resuelve), **Emitidas** y **Con error** (últimos 7 días, solo si es la última solicitud del pedido: si después se pidió de nuevo,
o el pedido ya se facturó —tiene factura adjunta o Finnegans dice que no queda nada por facturar—, no aparece). Tocando la fila se abre el pedido.

**Emitidas** (17/12/2026; antes «Emitidas hoy»): todas las facturas ya emitidas, de cualquier fecha, sacadas de las facturas
adjuntas a los pedidos: las que emitió el agente («Emitida desde el Hub») y las que se hicieron directo en Finnegans y trajo el
sincronizador («Emitida directo en Finnegans»). **Todas** suma las en curso y las emitidas. Filtro «Fecha de factura» (arranca
en todas las fechas; `desde`/`hasta` en la ruta y el conector); sin fechas vienen las 1000 más nuevas y un aviso dice cuántas
hay. Ojo: las de FP DEMO hechas por fuera del Hub no aparecen, porque el sincronizador solo adjunta facturas con CAE.

Quién ve qué: quienes aprueban y los administradores, todas; el resto (Comercial, Back office), las que pidieron y las de sus
pedidos, con el mismo alcance de «Qué ve». Producción, Logística y Marketing no tienen el menú.

**Aprobar en lote**: quien aprueba puede tildar las propuestas sin nada que frene (sin avisos, sin cambios de ficha, sin traba
nueva) y aprobarlas de una; cada una se aprueba con su huella, igual que en el pedido, y una que falle no frena a las demás.
Las que tienen algo para mirar se aprueban desde el pedido. Rutas: `GET /facturacion/bandeja`, `GET /facturacion/bandeja/cuantos`,
`POST /facturacion/aprobar-lote`. Conector: `facturacion_bandeja` (con `grupo` para filtrar); desde Claude se aprueba de a una
con `facturar_pedido` (`accion: aprobar`), mirando antes la propuesta. Prueba: `test/facturacion-bandeja.test.mjs`.

## Tarjeta corta en el pedido (15/12/2026)

El recuadro «Facturación» del pedido dice primero, en una línea, quién tiene la pelota («Te toca aprobarla», «Esperando
autorización: la autoriza …», «En espera», «Esperando una respuesta»), después un solo botón según el caso, y en hasta 3
renglones por qué no salió sola (traba nueva, cambios de ficha, avisos que frenan o el control del Hub). Si el agente vuelve a
proponer, la propuesta trae `que_cambio` (comprobante, cliente, CUIT, fecha, condición, importes y productos: «Total: $ 1.210 →
$ 2.420») y es el primer renglón. La historia, la sesión del agente, «Urgente» y «Cancelar facturación» quedan plegados en
«Historia y opciones». Prueba: `test/facturacion-tarjeta.test.mjs`.

## Avisos

Por la campanita (`avisos.kind = 'facturacion'`), con las reglas del 15/12/2026 (pedido de Rodrigo: muchas notificaciones,
explicaciones largas y sin saber qué quedaba pendiente):

- **Uno solo por pedido y persona.** Cada aviso nuevo reemplaza a los anteriores de ese pedido: la campanita muestra el
  estado de hoy; la historia queda en el recuadro del pedido.
- **Solo a quien le toca hacer algo.** Pedir no avisa. A quienes aprueban: «Lista para aprobar · FC A · $ …», «Cambió la
  propuesta: aprobala de nuevo», «Traba nueva: …», las preguntas y los errores. A quien la pidió: las preguntas, los
  errores, «Emitida A-… · $ …» y, si el mail no salió, «Emitida A-…, pero el mail no salió: mandala vos».
- **Una línea** (hasta 80 caracteres). El agente manda `titulo` en `facturacion_preguntar` y `resumen` en
  `facturacion_resultado` (error); si no, el Hub toma la pregunta («¿…?») o la primera oración.
- **Se resuelven solos.** Aprobar, contestar, pedir cambios, cancelar o emitir marcan leídos los avisos de facturación del
  pedido para todos (y no salen por mail si todavía no salieron).
- Arriba de la campanita, una línea: «Facturación: 2 para aprobar · 1 pregunta».

En la línea de tiempo del pedido quedan una nota al pedirla y otra al emitirla.

## El agente

**De todos los días: una tarea programada de Claude** en la cuenta de facturación, que corre **cada hora, de lunes a viernes
de 9 a 19**, con la suscripción de esa cuenta. Empieza por `facturacion_pendientes`: si no hay nada, termina enseguida. Así
una factura pedida tarda hasta una hora en revisarse (y lo mismo después de aprobarla). En claude.ai, «Run now» la corre ya.

**Al instante: «Facturar», contestar, pedir cambios y «Aprobar» despiertan al agente en el momento** (pedido de Rodrigo del
07/12/2026: que al aprobar se facture enseguida, todo desde el Hub). Sin la tarea con disparador por API (`FACT_AGENTE_URL`,
que claude.ai no deja crear), el Hub dispara el mismo workflow de GitHub Actions de «Urgente» (abajo) con la cola sin tomar
(`despertarPorGithub` en `facturacionDisparo.ts`). No espera entre avisos: el workflow corre de a uno y GitHub deja uno solo en
espera, que repasa la cola entera. Tope: 20 por hora; el cron reintenta cada 30 minutos si quedó algo sin tomar. Cada disparo
queda en la solicitud («Agente arrancó a trabajarla») y el recuadro dice «El agente ya arrancó: la emite en unos minutos».
Aprobar deja la solicitud «sin tomar» (`tomada_at` en blanco) para que se despierte aunque el agente la haya revisado hace
un rato. La emisión sigue igual: el agente rearma el body y lo graba solo si la huella coincide con la aprobada. La tarea de
cada hora queda de respaldo. Tarda lo que tarda el workflow en arrancar e instalar (unos minutos).

**El mail y las repetidas (07/12/2026).** Después de emitir, el agente informa con `facturacion_mail` si salió el mail
de la factura y a quién (o por qué no): el recuadro dice «Mail enviado: …», queda una nota en el pedido y, si no salió, avisa
a quien la pidió y a quien aprueba. Y mientras el «por facturar» de Finnegans no se actualiza, un pedido cuyo neto ya está
cubierto por facturas emitidas desde el Hub cuenta como facturado (no deja pedir otra; `netoFacturadoHub`). Con el pedido
facturado, el recuadro muestra la factura emitida aunque después haya quedado una solicitud cancelada o con error.

**El número no se aprueba (07/12/2026).** La huella de la aprobación es la del body **sin `NumeroComprobante`**: el número es
correlativo y lo toma el agente al emitir (última con CAE + 1). Si otra factura se gana el de la propuesta, usa el siguiente sin
volver a pedir aprobación. Al emitir, el agente le pasa el body a `facturacion_emitiendo` y el Hub compara (también acepta la
huella con número de las aprobadas antes del cambio). Cualquier otro cambio sí vuelve a pedir aprobación, y el recuadro dice
«Hay que volver a autorizarla» con el motivo (el primer aviso de la propuesta nueva).

**Para lo urgente: «Urgente: revisarla ya»** en el recuadro del pedido (`src/worker/facturacionDisparo.ts`, `pedirUrgente`).
Dispara el workflow `agente.yml` del repo **privado** `formas-facturacion-agente` (privado porque sus registros muestran
clientes e importes), que corre Claude Code con el mismo skill y el mismo usuario del Hub, y trabaja toda la cola. Lo pueden
tocar quien pidió la factura, quien puede pedirla y quien aprueba, mientras hay algo para el agente (no con una pregunta
abierta ni esperando aprobación); una vez cada 10 minutos por solicitud y 6 por hora en total. Si la tarea de cada hora y la
urgente coinciden, el Hub no deja que dos tomen la misma solicitud (409).

- Secretos del Worker: `FACT_GH_TOKEN` (token «fine-grained» de GitHub con permiso Actions: lectura y escritura, solo sobre ese
  repo) y, si el repo es otro, `FACT_GH_REPO`. Sin el token, el botón no aparece.
- Secretos del repo del agente: `CLAUDE_CODE_OAUTH_TOKEN` (de `claude setup-token` en la cuenta de facturación; o
  `ANTHROPIC_API_KEY`, que se paga por uso), `HUB_MCP_URL` (el link del MCP del usuario «Agente de facturación»),
  `FIN_CLIENT_ID`, `FIN_SECRET`, `FINNEGANS_GO_USUARIO`, `FINNEGANS_GO_PASSWORD` y `FINNEGANS_GO_ESPACIO_DE_TRABAJO`.
- El mail de la factura sale desde Finnegans («Enviar por Mail», con el PDF), como dice el skill: no hace falta Gmail.
- **Imprimible:** toda factura de **FP DEMO** se imprime y se manda con el imprimible **«FP DEMO Proforma»**, nunca otro
  (regla de Rodrigo, 17/12/2026). Las de Formas Publicitarias SA siguen con los de siempre («FACTURA DE VENTA FP»,
  «Factura A - Monotributista») y nunca con ese. `facturacion_tomar` devuelve `imprimible` para FP DEMO, las instrucciones
  de emitir lo recuerdan y `facturacion_mail` pide `imprimible`: en FP DEMO, si falta o es otro, responde 400; en Formas,
  rechaza «FP DEMO Proforma». El imprimible queda en el evento del mail del pedido.
- Las solicitudes «en revisión» que una corrida dejó tomadas más de 30 minutos vuelven a `facturacion_pendientes`.
- Prueba: `test/facturacion-disparo.test.mjs` (GitHub simulado en el puerto 8791).

El Hub también sabe despertar una tarea de Claude por su disparador API (`FACT_AGENTE_URL` y `FACT_AGENTE_TOKEN`: al pedir,
contestar, pedir cambios y aprobar, con reintento en el cron), pero el 03/12/2026 claude.ai rechazó crear ese token en la
cuenta de facturación (está en vista previa). Si se habilita, se carga y queda instantáneo sin cambiar código.

### Armarlo (una vez)

En el Hub (un superadmin):
1. Configuración → Usuarios: crear «Agente de facturación» (perfil Comercial, permiso Edita). Configuración → Facturación:
   tildar «Es el agente».
2. Un link del MCP a nombre de ese usuario (`POST /api/tokens` con `source: "mcp"` y su `user_id`; la pantalla de Tokens lo
   crea a nombre de quien la usa).

En la cuenta de Claude de facturación (la guía para hacerlo con Claude en Chrome está en los archivos del proyecto):
3. Conector personalizado «Formas Hub» con ese link, y el skill `facturar-en-finnegans` (con su sección «Desde el Hub»).
4. Un entorno en la nube con `FIN_CLIENT_ID`, `FIN_SECRET` y los tres `FINNEGANS_GO_*`, y red para los dominios de Finnegans,
   ARCA y AGIP.
5. Tarea programada cada hora (lunes a viernes, 9 a 19) en ese entorno, con el conector del Hub. Instrucciones:

   > Sos el agente de facturación de Formas y corrés cada hora. Lo primero: llamá a facturacion_pendientes del conector
   > Formas Hub. Si no hay nada, terminá enseguida sin hacer nada más. Si hay, usá el skill facturar-en-finnegans, sección
   > «Desde el Hub», y trabajá cada solicitud según lo que te devuelve facturacion_tomar. Nunca grabes en Finnegans algo que
   > no esté aprobado en el Hub con su huella.

Para lo urgente:
6. En una computadora con Claude Code logueado en la cuenta de facturación: `claude setup-token`, y cargar la clave como
   secreto `CLAUDE_CODE_OAUTH_TOKEN` del repo del agente, junto con los demás de arriba.
7. Un token «fine-grained» de GitHub (Actions: lectura y escritura, solo sobre el repo del agente) como secreto
   `FACT_GH_TOKEN` del Worker.
8. Configuración → Facturación: prender. Probar con un pedido de FP DEMO.

Ojo: Finnegans graba como el usuario dueño del client id (hoy, Rodrigo, que está en «FP ADM Solicitantes») y el mail sale
del usuario de Finnegans GO.

## Por qué no aparece «Facturar» (07/12/2026)

Si quien mira podría pedir la factura pero el pedido todavía no la deja pedir, el recuadro lo dice en vez de desaparecer
(`motivo_no_pide`): sin pedido de Finnegans (PEDVTA…), anulado, ya facturado o mirando el Hub «como» otra persona. Con
una solicitud abierta se ve la solicitud.
