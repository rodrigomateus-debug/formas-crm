# Perfil Depósito: «Hoy en el depósito»

Pedido de Rodrigo del 15/12/2026: un perfil **muy simple** para los chicos de la mesa de producción y depósito (remanejo,
picking, control de calidad, carga y descarga). Antes lo manejaban en una planilla con colores. Ven solo el Cronograma,
recortado a lo que les sirve, y hablan con Producción y Logística por el chat interno de cada pedido. Propuesta completa
(investigación de WMS, control de calidad y pantallas para operarios) en el doc «Perfil Depósito: propuesta».

Se hace en partes. **Parte 1 (esta)**: el perfil, la entrada con código, la lista del día (solo mirar) y el chat interno.
**Parte 2**: «OK» o «Problema» por producto (con motivo y foto) y la carga grande de bultos. **Parte 3**: Logística lo
verifica o lo devuelve. Después, si hace falta: modo sin señal y etiquetas «Bulto 1 de N».

## Cómo entran

- **Con un código de 8 números**, como la app del chofer (elegido por Rodrigo el 15/12/2026). No necesitan mail de Formas.
- El alta, en **Configuración → Usuarios → Agregar**: perfil **Depósito** (va solo, como Admin y Marketing), nombre y,
  si tiene, mail. Sin mail, el Hub le pone uno que no existe (`…@deposito.invalid`) y que Google nunca acepta.
- En la fila del usuario, el botón de la **llave** da el código (y uno nuevo reemplaza al anterior), lo copia o lo manda por
  WhatsApp, y lo saca. En amarillo si todavía no tiene. Solo administradores, y solo a usuarios con el perfil Depósito.
- En `/login`, abajo: «¿Sos del depósito? Entrá con tu código». Abre la misma sesión de 30 días que Google.
- En la base queda solo la firma del código (HMAC con `SESSION_SECRET`), nunca el número. Si a alguien le cambian el
  perfil o lo desactivan, el código deja de servir. Diez intentos fallidos desde la misma IP (o 300 entre todos) en
  15 minutos frenan la entrada con código hasta que pasen.

## Qué ven

Una sola pantalla, **Hoy en el depósito** (`web/src/deposito/`), en la compu, la tablet y el celular:

- **Atrasado · Hoy · Mañana** (mañana es el próximo día hábil; atrasado, lo que quedó sin hacer en la última semana).
- **Sale / Entra**: lo que sale (entregas, lo que retira el cliente en Formas, lo que va al impresor) y lo que entra (lo
  que trae el proveedor o el impresor, lo que se va a buscar). Agrupado por chofer o expreso, por hora.
- Cada tarjeta es la misma del Cronograma (PDV, movimiento, día y lugar): cliente o proveedor, PDV, hora fijada, chofer,
  unidad, ★ evento, parte de una entrega dividida, anotaciones de Logística, bultos anotados y los productos con foto,
  cantidad, talles y si Producción ya los terminó. Estado con color, ícono y palabra (Para preparar, En producción, Por
  llegar, Salió, Llegó).
- **Sin** montos, pago ni saldo, vendedora, dirección, remitos ni nada comercial: se recorta en el servidor
  (`src/worker/deposito.ts`), así nunca llega a la pantalla.
- En la compu, lista y tarjeta lado a lado, con atajos: ↑ ↓ tarjeta, S sale, E entra, 1 2 3 día, / buscar, C chat.
  En el celular, la tarjeta abre a pantalla completa. Botones de 56 px o más. Los tres temas del Hub.
- Se actualiza sola cada 2 minutos y al volver a la pestaña.
- **App de la compu**: el botón «Instalar en la compu» de la barra azul la deja con ícono propio en la barra de tareas o el
  Dock ([ESCRITORIO.md](ESCRITORIO.md#perfiles)). En Safari de Mac, con los pasos de Archivo → Agregar al Dock.

## Chat interno (Rodrigo 15/12/2026: «únicamente para hablar con Producción y Logística»)

- En cada tarjeta de un pedido, el **chat interno** del pedido: el mismo de la pestaña «🔒 Interno» de la conversación
  ([CONVERSACION.md](CONVERSACION.md#chat-interno-del-pedido-pedido-de-producción-rodrigo-10122026)). Lo ven y escriben
  Depósito, Producción, Logística y administradores. Los comerciales y Back office, no.
- Desde la mesa ven y escriben **solo** esos mensajes: la conversación de todos (con los comerciales) y la actividad del
  pedido les quedan cerradas. Texto y fotos (la cámara, o arrastrar o pegar una imagen en la compu). Enter manda.
- Solo de pedidos que pasan por Producción. Solo pueden mencionar a gente del equipo. La lista marca con un globito los
  mensajes nuevos.

## Permisos

| Quién | Hoy en el depósito | Chat interno desde la mesa | Código de ingreso |
|---|---|---|---|
| Depósito | Ve (es lo único que ve) | Lee y escribe | Entra con el suyo |
| Logística, Producción | Ve | Lee y escribe | No |
| Admin | Ve | Lee y escribe | Da y saca códigos |
| Ventas, Back office, Marketing | No | No | No |

La API del perfil Depósito es una **lista blanca** (`DEPOSITO_PUEDE` en `api.ts`): `/me`, `/meta` (recortada),
`/deposito/dia` y las rutas del chat (`/deposito/chat/:pedido`, `…/leido`, `…/adjuntos`, `/deposito/adjuntos/:id`).
Todo lo demás, incluido lo que se agregue al Hub después, contesta 403.

## Desde Claude (conector Formas_Hub)

`depositoMcp.ts`: `deposito_dia` (el día, con `fecha` opcional), `deposito_chat` (leer el chat interno de un pedido,
`marcar_leido`) y `deposito_chat_escribir`. Pasan por las mismas rutas (`llamarApi`), con los mismos permisos. Al
perfil Depósito el conector le muestra solo estas tres (`mcp.ts`, `alcanza`).

## Pruebas

`test/deposito.test.mjs` (alta sin mail, lista blanca, quién ve el día, código de ingreso y freno de intentos, chat
interno y conector). Datos inventados: el repositorio es público.
