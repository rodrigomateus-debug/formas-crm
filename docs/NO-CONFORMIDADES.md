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

## Permisos

En [PERFILES.md](PERFILES.md#no-conformidades-pedido-de-rodrigo-del-09122026). Se controlan en `src/worker/noConformidades.ts`.

## Plan

1. Base (este paso): tabla, permisos, lista, carga desde la lista, el pedido y Producción, archivos y conector.
2. Avisos por mail y en la campanita con las reglas de Studio, y «La tomo».
3. Importar lo de Studio (un workflow que lee su KV; ningún dato de clientes entra al repositorio) y apagar la carga en Studio.
4. Contención, corrección y acción correctiva por separado; origen y porqués; verificación con criterio; la bitácora en la
   conversación del pedido; costos desglosados.
5. Plazos en días hábiles con feriados, recordatorio diario y escalamiento; números en Inicio, Dirección y Analíticas.
6. Oferta y satisfacción del cliente, reclamo al impresor y ranking de proveedores, casos repetidos y alertas en Productos y Producción.

Prueba: `test/no-conformidades.test.mjs`.
