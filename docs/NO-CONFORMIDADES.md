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

## Permisos

En [PERFILES.md](PERFILES.md#no-conformidades-pedido-de-rodrigo-del-09122026). Se controlan en `src/worker/noConformidades.ts`.

## Plan

1. Base (este paso): tabla, permisos, lista, carga desde la lista, el pedido y Producción, archivos y conector.
2. Avisos por mail y en la campanita con las reglas de Studio, y «La tomo» (hecho).
3. Importar lo de Studio (un workflow que lee su KV; ningún dato de clientes entra al repositorio) y apagar la carga en Studio (hecho).
4. Contención, corrección y acción correctiva por separado; origen y porqués; verificación con criterio; la bitácora en la
   conversación del pedido; costos desglosados.
5. Plazos en días hábiles con feriados, recordatorio diario y escalamiento; números en Inicio, Dirección y Analíticas.
6. Oferta y satisfacción del cliente, reclamo al impresor y ranking de proveedores, casos repetidos y alertas en Productos y Producción.

Pruebas: `test/no-conformidades.test.mjs`, `test/nc-avisos.test.mjs` y `test/nc-importar.test.mjs`.
