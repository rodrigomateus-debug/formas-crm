# No conformidades

Pedido de Rodrigo del 09/12/2026: pasar el registro de No conformidades de Formas Studio al Hub, «de la manera más orgánica».
Al importar lo de Studio, Studio deja de cargar y el Hub pasa a ser el sistema principal.

## Qué es

Un reclamo de un cliente (faltaron unidades, mal impreso, otro color, fuera de fecha…) atado a su **pedido**. Del pedido
salen solos el PDV, el cliente (la empresa), la unidad de negocio, la ejecutiva de la cuenta y los **productos afectados**:
los artículos de Producción con su proveedor e impresor o, si el pedido todavía no tiene Producción, sus renglones de Finnegans.

## Dónde está

- **No conformidades** en el menú (Operaciones): lista o tablero por estado, con búsqueda (número, PDV, cliente, producto o
  texto), «Solo abiertas», «Las mías», severidad y área. «Cargar no conformidad» pide primero el pedido (por número de PDV
  o cliente) y después los productos afectados.
- **Ficha del pedido**: el recuadro «No conformidades» con las del pedido y «Reportar un problema».
- **Producción**: en cada artículo, el botón de alerta carga la no conformidad con el pedido y ese artículo ya elegidos.
- **Claude** (conector del Hub): `no_conformidades`, `no_conformidad`, `no_conformidad_articulos`, `no_conformidad_cargar`
  y `no_conformidad_editar` ([CLAUDE.md](CLAUDE.md)).

## Datos

| Parte | Campos |
| --- | --- |
| El reclamo | fecha, por dónde llegó (Cliente, Vendedor, Producción, Administración, Logística, Otros), a quién va (Administración o Producción), causa, severidad, si era para un evento, para cuándo lo necesita, qué pasó, productos afectados (con unidades afectadas) y archivos |
| El tratamiento | estado (Pendiente de aprobación, En proceso, En verificación, Cerrada, Reabierta), área responsable (Administración, Producción, Ventas, Logística, Compras), responsable (un usuario del Hub), acción, fecha de solución, costo, fecha de cierre, verificación (Pendiente, Eficaz, No eficaz, No aplica) y observaciones |

- Número **NC-0001** correlativo. El plazo es la fecha del reclamo más los días de su severidad (Leve 10, Moderada 8,
  Grave 5, Crítica 2, corridos, como en Studio) o la fecha de solución si la pusieron; la lista marca las vencidas.
- Cada cambio queda en el historial (quién, cuándo, de qué a qué, y si fue desde Claude).
- Si otra persona la cambió mientras estaba abierta, el Hub avisa en vez de pisar el cambio.
- Archivos: fotos, videos, audios, PDF, Word, Excel y PowerPoint, hasta 25 MB cada uno y 30 por no conformidad, en R2
  (binding `DOCUMENTOS`, bajo `nc/`). Se sirven solo a quien ve la no conformidad.
- Tablas: `no_conformidades`, `no_conformidad_items`, `no_conformidad_adjuntos`, `no_conformidad_historial`
  (`migrations/0134_no_conformidades.sql`).

## Avisos (parte 2)

Las reglas de Formas Studio (`shop.NC_AVISOS`), en `src/worker/ncAvisos.ts`. Llegan en la campanita y por mail (la corrida
de avisos de cada 10 minutos); el mail sale aunque la persona no tenga prendido «Avisos por mail», como en Studio.

- Al cargarla, al cambiar de área y al pasar a Grave o Crítica: al área (sin área, a la que va: Administración o Producción).
  Ventas: la ejecutiva de la cuenta más quien atiende la unidad (Corporate o Formas Shop; si no se sabe, las dos).
  Administración y Producción: las personas configuradas. Logística y Compras: nadie. Grave o Crítica: además, Dirección.
- Al cerrarse: a quien la cargó y a la ejecutiva de la cuenta (uno solo si son la misma). Si se reabre y se vuelve a
  cerrar, avisa de nuevo.
- Quien hace el cambio no se avisa a sí mismo. Cada aviso queda en el historial, con a quién y qué faltó configurar.
- Quién es quién se elige en **No conformidades → Avisos** (administradores) o con `no_conformidades_avisos`: el
  repositorio es público y no lleva nombres.
- Quien recibió el aviso puede abrir esa no conformidad aunque no vea el pedido.

**La tomo**: quien la gestiona, el área a la que le toca o quien recibió el aviso queda de responsable, con una tarea
«Resolver NC-0001» que vence en el plazo y está en el pedido. Si la toma quien gestiona (administradores y Producción) y
estaba pendiente, pasa a «En proceso». Al cerrarse la no conformidad, la tarea queda hecha. Una que ya tiene responsable
solo la reasigna quien gestiona.

## Importar lo de Formas Studio (parte 3)

Una sola vez, al pasar. Lo hace el workflow «NC al Hub» del repositorio de Studio (`nc_al_hub.py`): lee el registro y los
archivos de su KV y se los manda al Hub con el token de un administrador. Ningún dato de clientes pasa por este repositorio.
Al terminar bien, Studio queda solo para mirar, con un aviso que lleva a esta pantalla: desde ahí rige el Hub.

- `POST /api/no-conformidades/importar` `{casos, probar}`: solo administradores. Con `probar` cuenta sin guardar. Devuelve
  cuántas entraron, las que no encontraron pedido, las renumeradas y la lista de archivos para subir.
- `PUT /api/no-conformidades/importar/NC-0001/adjuntos/<id>`: un archivo (el cuerpo, con su tipo y el nombre en `x-nombre`), a R2.
- Se puede repetir: una ya importada (`studio_id`) se actualiza, salvo que alguien la haya tocado en el Hub; un archivo ya
  subido no se sube de nuevo.
- Conservan su número. Si una nueva del Hub ya lo usaba, la del Hub pasa al primer número libre (queda en su historial).
- El pedido sale del PDV de ClickUp (Producción) o del número de PDV; los productos, de sus artículos. Quién la cargó, por
  mail; el responsable y la ejecutiva, por nombre. Si no hay usuario, queda el nombre.
- No manda avisos: entran como ya avisadas.
- No tiene herramienta en el conector de Claude: es una carga única de administrador, con archivos grandes, que hace el
  workflow; después todo se maneja con las herramientas `no_conformidad*`.

## El tratamiento (parte 4)

Como lo piden ISO 9001 10.2 y el 8D (doc de mejoras del 02/11: P7, P8, P10, P1 y P12):

- **Tres cosas separadas** (P7): qué frenamos ya (`contencion`), qué hicimos con este pedido (`accion`) y qué cambiamos
  para que no vuelva a pasar (`correctiva`), o por qué no hace falta (`correctiva_motivo`).
- **Por qué pasó** (P8): dónde se originó (`origen_falla`: Ventas o arte, Compras o proveedor, Producción, Logística, El
  cliente), hasta cinco «¿por qué?» (`porques`) y por qué no lo vimos antes de entregar (`no_detectado`).
- **Resuelta y verificada** (P10): resuelta para el cliente pasa a «En verificación» con un criterio (`verif_criterio`) y
  una fecha para revisarla (`verif_fecha`, 90 días si no la ponen); el aviso a quien la cargó y a la ejecutiva sale ahí
  y la tarea «Resolver NC-…» queda hecha. Se cierra con la verificación «Eficaz»; «No eficaz» no cierra. Sin acción
  correctiva, la verificación queda «No aplica».
- Para pasar a «En verificación» o «Cerrada» hace falta lo que hicimos con el pedido, el origen y la acción correctiva (o
  el motivo); si es Grave o Crítica, además tres «¿por qué?» y por qué no lo vimos. Solo al pasar: lo que ya estaba
  cerrado no se toca. Si falta algo, el error dice qué.
- **Bitácora** (P1): notas con fecha y autor (`POST /api/no-conformidades/:id/notas`). Son mensajes de la conversación
  del pedido marcados con la NC (`mensajes.nc_id`): se ven en los dos lugares y nombrar a alguien le avisa como siempre.
  Una que vino de Studio sin pedido: quien gestiona le pone el pedido (`record_id`) y desde ahí lleva notas.
- **Costo desglosado** (P12): reposición, flete, descuento o nota de crédito, horas y otros, menos lo recuperado del
  proveedor; `costo` es el total.

## Plazos, recordatorio y números (parte 5)

- **Un plazo por paso, en días hábiles** (P4; `ncPlazos.ts`): sin sábados, domingos ni los feriados del cronograma.
  Tomarla, 1 día hábil desde la carga; decidir qué hacemos con el pedido, 3; resolverla para el cliente, los días de su
  severidad (Leve 10, Moderada 8, Grave 5, Crítica 2) desde el reclamo o la fecha comprometida; revisar la eficacia, la
  fecha de «En verificación». Cada NC trae `etapa`, `vence` (el del paso), `vencida`, `atraso` y `vence_cliente` (el de la
  tarea de «La tomo»). Cambiar una fecha comprometida que ya estaba pide el motivo (`motivo_fecha`), que queda en el historial.
- **Recordatorio de cada mañana** (P5): los días hábiles desde las 9, una vez. A cada responsable, lo que vence hoy o ya
  venció; si nadie la tomó, a quienes reciben los avisos del área. Una Grave o Crítica atrasada sube a «Graves»; una Leve
  o Moderada con más de 5 días hábiles de atraso, a los del área. El escalamiento sale una vez por paso (`escalada`).
  Para probarlo: `POST /api/no-conformidades/recordatorios` (administradores).
- **Números** (P6; `ncNumeros.ts`, `GET /api/no-conformidades/numeros`): la pestaña «Números», Analíticas → No
  conformidades y el Inicio (las atrasadas de cada uno; en Dirección, las graves atrasadas). Cada uno ve los de lo que ve.
  Conector: `no_conformidades_numeros`.

## El cliente, el proveedor, las parecidas y las alertas (parte 6)

- **Con el cliente** (P3): cuándo se le habló, qué se le ofreció, si aceptó (Sí, No, Lo está pensando) y cómo quedó, de 1 a 5.
  Si dijo que no, la NC no se puede dar por resuelta. Lo cargan la ejecutiva de la cuenta, quien la cargó y quien la trata.
  Los botones arman el mensaje (la propuesta, la pregunta de satisfacción) y abren WhatsApp o el mail de quien lo usa: el
  Hub no le manda nada solo al cliente.
- **Reclamo al proveedor** (P11): a quién (si no se pone, se sugiere el de los productos afectados cuando es uno solo),
  cuándo y qué respondió; lo que devuelva va en «Recuperado del proveedor». Es parte del tratamiento. Los números suman
  `por_proveedor`, `recuperado` y la `satisfaccion` promedio.
- **Parecidas** (P9; `ncRelacion.ts`, `GET /api/no-conformidades/:id/parecidas`): las de los últimos 12 meses, entre las
  que ve cada uno, con el mismo producto, proveedor o impresor, o la misma causa y cliente. Si una cerrada como «Eficaz»
  tiene la misma causa y el mismo producto o proveedor, se ofrece «Marcar como no eficaz y reabrir».
- **Alertas por producto** (P13; `GET /api/no-conformidades/alertas`): cuántos reclamos tuvo cada producto en 6 meses y
  por qué, sin clientes ni pedidos. Se ven como «NC ×n» en Producción (por nombre) y en Productos (por SKU o nombre), y
  llevan a la lista filtrada. Las ve todo el que entra a No conformidades.
- Conector: `no_conformidad_parecidas`, `no_conformidades_alertas` y los campos nuevos en `no_conformidad_cargar` y
  `no_conformidad_editar`.

## Permisos

En [PERFILES.md](PERFILES.md#no-conformidades-pedido-de-rodrigo-del-09122026). Se controlan en `src/worker/noConformidades.ts`.

## Plan

1. Base (este paso): tabla, permisos, lista, carga desde la lista, el pedido y Producción, archivos y conector.
2. Avisos por mail y en la campanita con las reglas de Studio, y «La tomo» (hecho).
3. Importar lo de Studio (un workflow que lee su KV; ningún dato de clientes entra al repositorio) y apagar la carga en Studio (hecho).
4. Contención, corrección y acción correctiva por separado; origen y porqués; verificación con criterio; la bitácora en la
   conversación del pedido; costos desglosados (hecho).
5. Plazos en días hábiles con feriados, recordatorio diario y escalamiento; números en Inicio, Dirección y Analíticas (hecho).
6. Oferta y satisfacción del cliente, reclamo al proveedor y números por proveedor, parecidas con reabrir y alertas en Productos y Producción (hecho).

Pruebas: `test/no-conformidades.test.mjs`, `test/nc-avisos.test.mjs`, `test/nc-importar.test.mjs`, `test/nc-tratamiento.test.mjs`, `test/nc-plazos.test.mjs` y `test/nc-cliente-proveedor.test.mjs`.
