# Producción en el CRM

Pedido de Rodrigo del 12/11/2026. Producción (Ceci y Sole) trabaja en ClickUp con la vista «Estado PDV CECI» de la
lista PEC: cada PDV con sus artículos abiertos abajo. Cada artículo tiene su estado, quién lo tiene asignado,
proveedor, impresor y las fechas de ingreso y retiro. La pestaña **Producción** del CRM (`/produccion`) es esa vista, y
se edita desde ahí.

## Cómo se trabaja: de a poco, con ClickUp como fuente de verdad

> **Desde el 10/12/2026 la réplica a ClickUp está apagada** y el Hub es la fuente de Producción. El 18/12/2026 se sacó
> el botón «Qué se edita acá» (pedido de Rodrigo: ya no se usa ClickUp): la réplica no se vuelve a prender ni desde la
> pantalla ni desde el conector (`PUT /produccion/config` con `replica_clickup: true` da 409; solo en local, para las
> pruebas). El código de ClickUp sigue estando. Lo que sigue en esta sección es cómo era antes.

- **Arranca con Formas Shop.** Ceci trabaja los PDV del Shop desde el CRM; si anda bien, se suma Corporate. Las
  unidades que se editan desde el CRM las elige un administrador («Qué se edita acá», arriba a la derecha de la
  pantalla; settings `produccion`, por defecto `["FORMAS SHOP"]`). Las otras se ven igual, pero se siguen editando en
  ClickUp (desde el CRM rebota con un aviso).
- **ClickUp sigue siendo la verdad.** Lo que se cambia en el CRM se escribe en ClickUp en el momento. Si ClickUp no lo
  acepta, en el CRM no cambia nada y sale el error. Lo que cambian en ClickUp llega con la sincronización de cada 10
  minutos. Así se puede trabajar en los dos lados a la vez, y si algo falla se vuelve a ClickUp sin perder nada.
- **Quién edita:** las usuarias con perfil **Producción** y los administradores. Las vendedoras ven la pantalla, sin
  editar.

## Qué se ve y qué se edita

| Columna | Campo de ClickUp | Se edita |
|---|---|---|
| Estado | Estado de la tarea (los de la lista PEC, con su color) | Sí (en el tablero, también arrastrando la tarjeta) |
| Asignado | Asignados de la tarea (con la foto de su usuario del CRM, o la de ClickUp) | Sí, en el artículo y en el PDV, en todas las unidades (ver «Reasignar») |
| Cantidad | CANTIDAD | No |
| Pactada | La fecha de entrega del pedido de venta en Finnegans (la que puso el comercial) | No: se cambia en Finnegans |
| Real | ENTREGAS (FECHA REAL), la de producción | Sí, en cada artículo. La del PDV se calcula sola (ver «Entrega real del PDV») |
| OC | La orden de compra al proveedor en Finnegans, con link a la OC en Finnegans GO (ver «Órdenes de compra») | No |
| Proveedor | PROVEEDOR | Sí |
| Impresor | IMPRESOR | Sí |
| Ingreso prov. | INGRESO (PROVEEDOR): llega del proveedor | Sí |
| Retiro prov. | RETIROS (PROVEEDOR): se retira del proveedor | Sí |
| Egreso imp. | EGRESO (IMPRESOR): va al impresor | Sí |
| Retiro imp. | RETIRO (IMPRESOR): se retira del impresor | Sí |
| Ingreso imp. | INGRESO (IMPRESOR): lo trae el impresor al depósito, en vez de ir a retirarlo (pedido de Producción del 19/11/2026) | Sí |

**Reasignar** (pedido de Rodrigo del 17/11/2026). Cualquiera de Producción (o un administrador) reasigna cualquier PDV,
también los de otra persona y los de las unidades que se siguen trabajando en ClickUp (el resto de los campos de esas
unidades no). La lista ofrece a quienes tienen perfil **Producción** en el CRM y usuario en ClickUp (Ceci, Sole y quien
entre después: la gente del espacio de ClickUp se lee una vez por día, así aparece aunque todavía no tenga nada asignado),
más los que ya están asignados para poder sacarlos. Sumar a alguien sin perfil Producción rebota. Reasignar el **PDV**
(en la fila de la lista o en la tarjeta del tablero, que muestra a todos los que tienen algo del PDV) pasa también sus
artículos abiertos a las mismas personas (no los entregados, anulados ni servicios); después cada artículo se cambia
aparte. Se escribe en ClickUp en el momento; si ClickUp no acepta algún artículo, el PDV queda reasignado y se avisa
cuántos artículos quedaron como estaban (`reasignarArticulos` en `produccion.ts`).

**Costo del logo** (pedido de Rodrigo del 17/11/2026). Al lado del nombre de cada artículo (lista y tablero), «Logo $X/u»:
lo que se tomó para el logo en la cotización del STP, por unidad (costo del logo + setup prorrateado). Al pasar el mouse,
el detalle y el total por la cantidad. «Logo $0/u» (apagado) es que la cotización no tomó nada para el logo; sin la
pastilla, el producto no está en una cotización del STP (pedidos cargados directo en Finnegans) o todavía no se cruzó.

- Sale de dos exports del STP, cada hora con las fotos (`scripts/stp-costos-logo.mjs` en
  `.github/workflows/pedidos-totales.yml`): `cotizaciones_modo_costos` (LOGOS y SETUP que cargó la vendedora, desde
  septiembre de 2026) y, si el producto no está ahí con COSTO TOTAL, `pedidos_sku_formas` (COSTO EXTRA y SETUP
  PRORRATEADO). Es la misma regla del costo teórico del tablero de Formas (`formas-tablero`, `claude/comisiones.py`).
  Los pedidos cancelados no van. El setup ya viene prorrateado por unidad en el STP.
- **Al entrar un PDV nuevo** (aviso de Rodrigo del 01/12/2026, PDV 31889 sin costos de logo ni fotos de su cotización a
  la noche): el aviso de Finnegans de un pedido de venta creado o un PDV nuevo de ClickUp disparan el workflow en el
  momento (salvo que ya haya una corrida en cola que todavía no empezó), y el costo del logo y las fotos llegan a los
  pocos minutos. De respaldo, como el cron de GitHub saltea corridas (a fines de noviembre corría 1 a 3 veces por día), el
  Worker también lo dispara a los :20, de lunes a viernes de 9 a 20, si no corrió en los últimos 50 minutos
  (`src/worker/sincrostp.ts`). Necesita el
  secreto del Worker `GITHUB_DISPATCH_TOKEN`: un token *fine-grained* de GitHub solo para este repo, con permiso
  **Actions: Read and write** (`npx wrangler secret put GITHUB_DISPATCH_TOKEN`). Sin él, queda solo el cron de GitHub.
- Se cruza por el PDV de Finnegans del pedido y el SKU del artículo. Si el SKU se repite en el pedido (los genéricos
  `_GE_`, o el mismo producto con dos logos), el de la misma cantidad y, si no, el que más se parece por el nombre.
- Si el setup se cobró aparte como servicio («Setup Logo» en Finnegans) y no en la cotización, no está acá: se ve en los
  productos del pedido como servicio.

| Qué | Dónde |
|---|---|
| Tabla `stp_costos_logo` | `migrations/0071_costos_logo.sql` |
| Guardar y cruzar con los artículos | `src/worker/costoslogo.ts` (`POST /hooks/productos/costos-logo`, token de administrador) |
| Prueba de punta a punta | `test/produccion.test.mjs` |

**Entrega real del PDV** (desde el 22/12/2026, `src/worker/entregaPdv.ts`). No se carga a mano: es la más alta
de las fechas de sus artículos. Si uno se entrega el 17/1 y otro el 25/1, el PDV dice 25/1.

- Cuentan los artículos que faltan entregar; con todo entregado, queda la más alta. Los anulados, los servicios (envío,
  setup) y los que no tienen fecha no cuentan.
- Con un solo producto (o una prenda con sus talles) se puede cambiar también desde el PDV: va a ese producto. Con varios,
  en el PDV es solo texto (`entrega_editable: false`) y la API contesta 409. Un PDV sin artículos lleva la suya.
- En lote, elegir el PDV le pone la fecha a sus artículos. En el Cronograma se mueven artículos y el PDV los sigue; los que
  no se mueven y no tenían fecha propia se quedan en su día.
- Al entregar, anular o borrar un artículo se vuelve a calcular; si cambia, la «Fecha real de entrega» del pedido la sigue,
  en su historial y sin aviso (nadie movió la entrega).
- La migración 0211 emparejó una vez los PDV abiertos que la tenían a mano. Pruebas: `test/entrega-pdv.test.mjs` y
  `test/pantalla-entrega-pdv.test.mjs`.

**Entrega pactada y entrega real** (pedido de Rodrigo del 13/11/2026). La pactada es la del comercial: la fecha de
entrega del pedido de venta en Finnegans. Es del PDV entero y puede cambiar después de creado: cada vez que el CRM relee
el pedido de Finnegans (al menos una vez por día mientras está activo), si la fecha es otra la actualiza en «Fecha de
entrega» del pedido, y queda en su historial. La real es la de producción, por artículo. Cuando la real queda para
después de la pactada, al lado dice cuántos días se corrió («+5 d»); «Pasadas de lo pactado» filtra esos PDV. En el
Cronograma la tarjeta de la entrega avisa «Pactada para el …». El nombre del campo en Finnegans no está documentado: se
toma el que habla de la fecha de entrega (`fechaEntregaDeFinnegans` en `finnegans.ts`); si un pedido no lo trae, queda la
fecha que tenía el PDV al crearse y el registro del Worker anota qué campos de fecha llegaron.

«INGRESO (IMPRESOR)» no se usa (Ceci lo tiene oculto en su vista); la API acepta además «CANTIDAD CONTROLADA».

- Las fechas se ven como «mié 18/11» (el día de la semana sirve para ver qué es de esta semana). Se guardan al
  mediodía de Buenos Aires, así no cambian de día por el huso. En rojo, las que ya pasaron y todavía no están listas.
- **Cada artículo con la foto de su producto**, a la izquierda del nombre: la misma que en los productos del pedido
  (cotización del STP, ficha de Finnegans o SKU, `fotosDeRenglones`). Va por el renglón del pedido atado a ese artículo
  y, si no quedó atado, por las palabras del nombre (`fotosDeArticulos` en `productos.ts`). Sin foto, el ícono. Al tocarla se abre grande, y desde ahí se cambia solo en ese
  pedido o se vuelve a la original (PEDIDOS.md, «Ver la foto grande y cambiarla»).
- **Un clic en un renglón o una tarjeta abre la vista previa del pedido**, la misma de Pedidos: datos, productos,
  comentarios y actividad de ese PDV (pedido de Rodrigo del 12/11/2026). Los clics en lo que se edita ahí mismo
  (estado, asignados, fechas, proveedor, impresor, links) no la abren. El PDV abierto queda marcado.
- **Estados como pastilla suave**, del color de ClickUp con su ícono, del ancho del texto y con mayúscula solo al
  principio, igual que la etapa del PDV. Las erratas de los nombres de ClickUp se corrigen solo a la vista
  («listo para entergar» se ve «Listo para entregar»; `nombreEstado` en `components.tsx`).
- **Lista o tablero.** La lista agrupa por PDV, como ClickUp, ordenada por fecha de creación (ver «Fecha de creación»). El tablero (pedido de
  Rodrigo del 12/11/2026) tiene **una tarjeta por PDV**, en la columna de su etapa general (la misma de la lista y de
  Pedidos: Esperando boceto o confirmación, En producción, Listo para entregar…), con sus productos adentro como
  hijos: foto, nombre, cantidad, proveedor e impresor, y su estado y asignado, que se cambian ahí mismo. Muestra
  hasta 4 productos y el resto con «+ N productos más». Las tres etapas de producción se ven siempre; las demás,
  solo si tienen algún PDV. Como el PDV cambia de etapa solo según sus artículos, no se arrastra: se cambia el
  estado de cada producto.
- **Filtros:** unidad de negocio, asignado (yo, cada persona, sin asignar), **vendedor** y **cliente** (pedido de
  Rodrigo del 12/11/2026; las opciones son las de los PDV que se ven), búsqueda por PDV, cliente o producto, y «Ver
  entregados (30 días)». Todo se puede guardar como vista (pestañas).
- **Quién vende, con su foto**, en el renglón del PDV y en la tarjeta: el propietario del pedido en el CRM y, si el PDV
  no tiene pedido, el VENDEDOR de ClickUp.
- Sin «Ver entregados» se muestran los PDV con algún artículo abierto, y en ellos los artículos que no están
  entregados ni anulados.

## Productos con talle

Pedido de Rodrigo del 20/11/2026: una prenda en varios talles (la Campera Stone en XS, S, M, L y XL) es **un solo
producto**: un renglón con el nombre sin el talle, los talles con su cantidad («XS 3 · S 4 · M 8 · L 12 · XL 3»), un logo y
un costo de logo (con el setup una sola vez), y la rama con cada talle. Desde el renglón del producto, un cambio va a todos
sus talles; desde la rama, a cada uno. Solo junta talles de prendas: otro color o material es otro producto. Ver
[TALLES.md](TALLES.md).

## Órdenes de compra (OC)

Pedido de Rodrigo del 17/11/2026: en Producción y en Pedidos, una columna **OC** con el número de la orden de compra al
proveedor de cada producto («OC 4321»); un clic la abre en Finnegans GO.

- **De dónde salen** (lo investigó una sesión en el entorno de Finnegans el 17/11/2026, con datos reales): las OC
  (categoría «Orden de Compra», subtipo `OC`, id 71) no son documentos destino del pedido de venta; cada renglón lleva el
  pedido en la dimensión `PEDVTA`. Un renglón puede repartirse entre varios pedidos y una OC puede juntar pedidos
  distintos.
- **Cómo se leen:** el cron del Hub (`src/worker/index.ts`, a los :30) pide una vez el informe
  `reports/ANALISISORDENESCOMPRA` con `Empresa=EMPRE01` y `dimension=PEDVTA`: un renglón por producto y por pedido, con el
  número interno de la OC (`DOCNROINT`, «OC - 11394»), la transacción, el proveedor, el código del producto y el pedido
  (`DIMENSIONVALOR`, por nombre: «PEDVTASTP - 31546»). Las filas sin código son IVA y conceptos; las OC anuladas no van.
  Las OC de ese rango se reemplazan cada vez; las más viejas quedan como estaban. Tabla `ordenes_compra` (migraciones
  `0072` y `0074`). También a mano: `POST /hooks/ordenes-compra/sincronizar?dias=…` (token de administrador).
- **Cuándo y cuánto consulta** (Finnegans cobra por consulta): una vez por hora de lunes a viernes de 9 a 20 (cuando se
  cargan OC) con los últimos 7 días, y de noche (3:30) los últimos 60; la primera vez, 120. Una consulta por corrida, más
  algún detalle de las OC del día (ver abajo): unas 13 por día hábil. Comparte el tope de consultas de la corrida con las
  facturas. La tarea de GitHub de cada hora (`scripts/pedidos-productos.mjs`) ya no consulta Finnegans por las OC: solo
  imprime cuántas hay y cómo salió la última lectura (`GET /hooks/ordenes-compra/estado`), con cuántas consultas usó.
- **Las OC del día:** el informe a veces todavía no tiene el pedido de una OC recién creada («Sin dimensión valor»). Para
  las de hoy y ayer con renglones sin pedido se lee el detalle (`ordenCompra/<id>`, la dimensión `PEDVTA` de cada
  renglón), como mucho 4 por corrida. Lo que dijo queda guardado (`ordenes_compra_detalles`, migración `0075`) y se reusa
  en cada corrida; se vuelve a pedir solo si no trajo ningún pedido, a las 3 horas, hasta 3 veces.
- **De qué producto:** cada OC queda en el pedido (cruzado por su número: «PEDVTASTP - 00031577» y «PEDVTASTP - 31577»
  son el mismo) con los códigos de sus renglones de ese pedido; el artículo se cruza por su SKU (el «Código:» de ClickUp o
  el del renglón atado). Una OC de un pedido que no se pudo atar a ningún producto se ve en la fila del PDV
  (`ocs_libres`; un anulado no cuenta, un entregado sí).
- **El link:** el visor de documentos de Finnegans GO con `pk` = la transacción de la OC y `docId=71` (confirmado con una
  OC real).
- Prueba en `test/produccion.test.mjs`.

### Vincular una OC a mano (24/12/2026)

Pedido de Rodrigo: la OC de un artículo genérico viene de Finnegans con otro código y quedaba solo en el PDV. En el producto
sin OC, en lugar del «—», va **«Elegir OC»** con las OC de ese pedido que no tiene ningún producto (`web/src/ocProducto.tsx`).

- Al elegirla queda en el producto y sale de la fila del PDV. Un producto puede llevar varias (la mercadería y el logo); una OC
  va a un solo producto. Se saca con la flechita de al lado. La elegida a mano lleva un subrayado punteado y dice quién la eligió.
- La automática no se edita, y a un producto que ya la tiene no se le suman otras. Sin OC sueltas queda el «—».
- En una prenda vale para todos sus talles; la pieza de un kit va con la OC del kit; a un anulado no se le vincula y, si se anula
  después, su OC vuelve a quedar suelta.
- Se guarda por artículo en `produccion_oc` (migración `0227`), aparte de `ordenes_compra`, que cada lectura borra y reescribe. Si
  la OC se anula deja de verse; si Finnegans la ata sola al mismo producto, sale una vez y es la automática (`ocsDeProducto`).
- **Qué cambia y qué no.** Cuenta como OC del producto si se lo saca del pedido en Finnegans: no se anula solo, se pregunta. No
  toca el costo del logo (sale de la cotización del STP, no de la OC), el proveedor, el estado ni nada en Finnegans.
- Se ve también en Pedidos, en «Productos» del pedido y en la conversación. Lo hacen Producción y administradores
  (`POST /api/produccion/oc`; desde Claude, `produccion_oc`). Prueba: `test/produccion-oc.test.mjs`.

## El estado del PDV sale de sus artículos

Es la misma regla que el estado del pedido (`generalStage` en `clickup.ts`, ver [PEDIDOS.md](PEDIDOS.md)):

| Si los artículos… | El PDV queda en |
|---|---|
| siguen en ingreso de pedido, pdv o personales | lo que puso la vendedora (las etapas antes de producción) |
| alguno en boceto pendiente o en espera de confirmación | Esperando boceto o confirmación |
| alguno en proveedor, depósito, impresor, revisión… | En producción |
| todos listos para entregar | Listo para entregar |
| algunos entregados / todos entregados | Entregado parcial / Entregado |
| todos anulados (o el PDV anulado) | Anulado |

**El estado de ventas en lo que no arrancó** (pedido de Ro del 22/12/2026: «¿por qué arrancan en PDV los ítems?»;
`src/worker/estadoVentas.ts`). Mientras Producción no mueve un producto, se ve con el mismo nombre que el pedido en ventas:

| El pedido está en | El producto se ve | Color |
|---|---|---|
| Pedido confirmado | Pedido confirmado | gris: espera a ventas |
| $ Pendiente de Anticipo | $ Pendiente de Anticipo | gris |
| Pendiente Boceto Digital | Pendiente Boceto Digital (Corporate: Pendiente de boceto u OC) | gris |
| Listo para producción | Listo para producción | violeta, con la bandera: lo que Producción tiene que tomar |
| En producción o después (otros productos ya arrancaron, o este se movió y volvió atrás) | Listo para producción | violeta |

- **Solo cambia lo que se muestra.** En la tabla `produccion` siguen guardados «ingreso de pedido» y «pdv»: de eso dependen
  «Para avanzar», los avisos, la asignación automática, el pronóstico, el Cronograma y los cambios de Finnegans.
- **No se eligen** los tres que esperan a ventas (`de_ventas` en la lista de estados): los cambia ventas en el pedido.
  «Listo para producción» sí, para volver atrás un producto que se movió (se guarda como «pdv»), salvo que el pedido
  todavía espere a ventas. Vale para el desplegable, el lote, el arrastre en el tablero, el celular y el conector.
- **Lista, filtro y tablero por estado del producto:** primero los de ventas, después los de Producción. Las vistas
  guardadas con los nombres viejos se leen con los nuevos (`alDia` en `ProduccionFiltros.tsx`).
- También se ve así en los productos del pedido, la ficha del proveedor, Depósito, el Cronograma y las no conformidades.
- Lo ven los mismos perfiles que ya veían cada pantalla. Prueba: `test/pantalla-estado-ventas.test.mjs`.

Al lado, cuántos artículos están listos («2/3»; los anulados no cuentan). Cuando producción cambia el estado de un
artículo desde el CRM, el CRM relee el PDV y el pedido cambia de etapa en el momento, sin esperar la sincronización.
En el historial del pedido el cambio queda a nombre de quien lo hizo.

## El boceto va aparte del estado (pedido de Producción del 23/12/2026)

Un producto puede avanzar sin boceto (por ejemplo, ir al impresor y esperar ahí hasta que se imprima). El **estado** dice
solo dónde está; el **boceto** es una marca aparte que lo acompaña en cualquier estado. «Boceto pendiente» queda para lo que
está frenado esperando el boceto. No hay estados nuevos, y el estado del PDV y la etapa del pedido salen de los artículos
como siempre.

La marca (`src/worker/bocetoRegla.ts`, la misma regla en el servidor y en la pantalla):

| Marca | Cuándo |
| --- | --- |
| Falta boceto | Está en «boceto pendiente», salió de ahí sin boceto o Producción lo marcó |
| Boceto para aprobar | El último cargado en el pedido está mal: Producción lo pasó a «para aprobar» |
| Esperando al cliente | El último se le mandó al cliente para que lo apruebe y todavía no contestó, o hay una versión corregida que falta mandarle |
| Boceto aprobado | Hay uno cargado (todos arrancan aprobados), o Producción marcó que lo está aunque no esté en el Hub |
| No lleva boceto | Producción lo marcó: puede llevar logo |
| **Va sin logo** | Se entrega liso (ver «Va sin logo» en [LOGOS.md](LOGOS.md)). Se ve en cualquier estado, en lugar de las otras |
| ¿Boceto? | Está en el impresor y no hay ningún dato: se pregunta, no se afirma que falta |
| (nada) | Todavía no hace falta saberlo |

- **Todo boceto que se carga arranca aprobado** (Ro, 23/12/2026). Si Producción ve que está mal, toca la marca y lo pasa a «Para
  aprobar»; al cargar el corregido, vuelve a aprobado solo.
- **Si se le mandó al cliente para aprobar** (Ro, 24/12/2026; ver «Mandar los bocetos al cliente» en `docs/PEDIDOS.md`), queda «Esperando al
  cliente» hasta que la comercial anote qué contestó. Al aprobar la impresión pregunta, sin bloquear. Marcarlo aprobado acá también vale.
- Con bocetos cargados manda **el último**, no «alguno aprobado»: si no, uno viejo taparía que el nuevo está mal. Solo un «no lleva»
  marcado después le gana a uno para aprobar.
- **Al salir de «boceto pendiente»** pregunta si ya está. Desde el conector, sin contestar, queda «Falta boceto».
- **Al aprobar la impresión** (o pasar directo a un estado de después) sin boceto aprobado, avisa y pide decir: está
  aprobado, pasarlo igual o no lleva. Es un aviso, no un bloqueo. El servidor contesta 409 con `falta_boceto` si no se dijo.
- Los talles van juntos y en un kit el boceto es de cada pieza. En lote se pregunta una sola vez, y la respuesta no toca a los
  que ya lo tenían resuelto.
- Marcar «está aprobado» un producto con un boceto cargado sin aprobar aprueba ese archivo.
- Volver a «boceto pendiente» borra el «aprobado» o «no lleva» que se había marcado a mano.
- **Sin boceto (N)**, arriba de la tabla, deja solo los que faltan, están para aprobar, esperan al cliente o no se sabe. Se guarda con la vista.
- **Aviso de boceto mal** (tipo `pdv_boceto_mal`): cuando Producción o un administrador pasa un boceto de un pedido a «para aprobar»,
  a la comercial y su back office, en el momento. Si lo vuelve a aprobar antes de que salga el mail, el aviso se saca.
- **Aviso a la comercial** y a su back office (campanita y mail, tipo `pdv_sin_boceto`): cuando un producto marcado «falta»
  está en el impresor, unos 10 minutos después de marcarlo, una vez por producto y juntos por pedido. Los que ya estaban en
  el impresor cuando se publicó esto no avisan: nadie dijo que les falte.

### El iconito de bocetos (28/12/2026)

Un redondel chico delante de la marca. Dice si a ese producto **le falta la información del boceto**. Desde el 29/12/2026 aparece
siempre que haya algo que decir: antes, sin ningún boceto no se veía nada.

| Iconito | Cuándo |
| --- | --- |
| Verde | No le falta: tiene un boceto asignado (en una prenda, vale para sus talles; las piezas toman el del kit), «Va sin logo», «No lleva boceto» o aprobado a mano. Queda aunque ya esté listo |
| Naranja | Le falta, y el PDV tiene alguno **sin asignar** |
| Rojo | Le falta, y no hay ninguno cargado |
| (nada) | Está anulado, o ya se produjo o entregó (también en parte) sin boceto: no hay nada que hacer |

En la **fila del PDV** (tabla, tablero y celular), con la cuenta de todo el PDV aunque un filtro muestre algunos productos:

| Iconito | Cuándo |
| --- | --- |
| Verde | A ninguno le falta. Queda verde aunque sobre alguno sin asignar: ya no lo espera ningún producto |
| Naranja con «2/3» | A alguno le falta; los que van sin logo cuentan como resueltos. Lo mismo si además hay sin asignar: lo dice el texto al pasar el mouse |
| Naranja sin cuenta | Les falta a todos, y hay sin asignar |
| Rojo | Les falta a todos, y no hay ninguno |
| (nada) | Ningún producto cuenta |

No cuentan los anulados ni los que ya se produjeron sin uno. Los talles de una prenda son un solo producto. En un artículo
**desglosado**, el iconito del original resume a sus piezas con la misma regla, y en el PDV cuentan las piezas, no el original.

- **Sin asignar:** los cargados en el pedido sin producto (o de un producto que ya no está), y los mandados por la conversación o el chat
  interno con «boceto» en el nombre, como en Depósito. No cuentan los de mensajes borrados ni los que ya se cargaron (mismo nombre).
- **Al tocarlo:** el verde abre el boceto; el naranja y el rojo, una ventana para resolverlo ahí: asignar uno de los que están sin
  asignar, subir el boceto o marcar «Va sin logo» (`web/src/pages/BocetosSinAsignar.tsx`). El del PDV muestra todos sus productos. En el
  celular solo se ve.
- La regla está en `iconoBoceto` e `iconoBocetoPdv` (`src/worker/bocetoRegla.ts`). Lo ve quien ve Producción; sube y asigna quien ya puede
  cambiar bocetos, y «Va sin logo» lo marcan Producción y los administradores. En el conector, `produccion` con `sin_ningun_boceto`.
  Prueba: `test/pantalla-icono-bocetos.test.mjs`.

Marca Producción y los administradores. La comercial lo ve en los productos de su pedido, cuando falta o está para aprobar.
Lo guardado va en `produccion_boceto` (migración 0220), por artículo y con quién y cuándo. Pruebas:
`test/boceto-produccion.test.mjs` y `test/pantalla-boceto-produccion.test.mjs`.

## Servicios: los renglones que no se producen

Pedido de Rodrigo del 13/11/2026. Un pedido puede traer cobros que no son productos: el envío, el setup de logo, un
servicio de arte o un adicional cargado como «Artículos varios». Venían como un producto más: pedían logo y boceto,
contaban como artículo y dejaban el PDV en «Entregado parcial» por un adicional que nadie produce ni entrega.

- **Vienen marcados como servicio** por su código de Finnegans: los de rubro Servicios de Arte, Servicios de Logística u
  Otros servicios (`ProductoRubroCodigo` `SDA`, `SDL`, `OS`: Setup Logo, Tulogo en 24 hs, bordado, tampografía, DTF…) y
  los códigos de cobro que no tienen rubro: `1161` Artículos varios, `1113` Costo de Envío, `1170` Costo de Envío al
  Interior, `ML_SHIPPING`, `2008` Mercaderías servicios y `1218` Financiación. Son los que se usaron en los pedidos de
  Finnegans desde 2024. La lista está en `src/worker/servicios.ts` (`CODIGOS_SERVICIO`).
- **Un servicio** se ve en los productos del pedido con la marca «Servicio», sin estado de producción, logo ni boceto.
  Suma en el total y se factura igual. No aparece en Producción, no cuenta en «2/3 listos» ni en los bocetos de la
  tarjeta, y no pesa en el estado del pedido: con los productos entregados, el pedido queda Entregado aunque el
  adicional siga en «ingreso de pedido» en ClickUp. Un PDV al que solo le quedan servicios abiertos no se ve en
  Producción (sí con «Ver entregados»).
- **Solo un administrador cambia el tipo**, desde el menú «⋯» de cada producto del pedido («Pasar a producto» / «Pasar a
  servicio»; el «⋯» solo lo ven los administradores y es donde van las acciones del producto que se sumen), o desde
  Claude con `pedido_producto_tipo`.
  Vale para ese código en ese pedido (tabla `line_item_tipos`): «Artículos varios» casi siempre es un adicional, pero a
  veces es mercadería, y cambiarlo en un pedido no lo cambia en los demás.
- **El estado del pedido** se calcula sin sus artículos de servicio (por el renglón del pedido atado al artículo o por su
  código). Si se sabe que un renglón es un servicio después (al leer los productos de Finnegans, o porque lo cambió un
  administrador), el Hub lo vuelve a calcular en el momento (`recalcularPorServicios`). Si todavía no arrancó ningún
  producto, la etapa del pedido no se toca.

| Qué | Dónde |
|---|---|
| Tipo de cada código (`products.tipo` y `rubro`) y excepciones por pedido (`line_item_tipos`) | `migrations/0056_servicios.sql` |
| Reglas y cambio de tipo | `src/worker/servicios.ts` |
| API: `PUT /api/records/order/:id/products/tipo` con `{ code, tipo }` (administrador) | `src/worker/api.ts` |
| Prueba de punta a punta | `test/servicios.test.mjs` |

## Lo que ven las vendedoras

- **Lista de Pedidos** (pedido de Rodrigo del 17/11/2026): cada pedido con sus productos abajo, como acá pero
  simplificado: foto, estado (la etapa del pedido: esperando boceto, en producción, listo para entregar, entregado),
  quién lo tiene y la fecha real que propuso Producción. Ver [PEDIDOS.md](PEDIDOS.md#los-productos-de-cada-pedido-en-la-lista).
- **Cabecera de la ficha y de la vista previa del pedido** (pedido de Rodrigo del 12/11/2026): la etapa y
  «Producción:» con quién lo tiene (foto y nombre) y cuántos artículos están listos, lo mismo que la tarjeta del tablero
  de pedidos. Lo trae `GET /api/records/order/:id` (`produccion`, con `produccionDePedido`). La vista previa que se
  abre desde Producción es la misma de Pedidos, con la conversación del pedido.

- **Tarjeta del tablero de pedidos:** mientras se produce, quién lo tiene en producción (foto y nombre) y cuántos
  artículos están listos (`adjuntosSql` en `productos.ts`, con `PRODUCCION_TARJETA_SQL`).
- **Productos del pedido** (ficha y vista previa): en cada producto su estado (la misma pastilla que en Producción y en
  la conversación) y quién tiene ese artículo.

## Proveedores e impresores: empresas del CRM

**Un solo nombre y mail para Producción (17/12/2026, pedido de Rodrigo).** La opción atada a una empresa se llama como
la empresa (migración 0163 y `nombresDeEmpresa` en `produccion.ts`). Se actualiza al atarla, al combinar empresas y al
cambiarle el nombre a la empresa. El nombre que tenía antes queda en `nombre_origen`, así si alguien lo vuelve a escribir
(«Dimilito») se reconoce como el mismo. La empresa tiene **«Mail para Producción»** (`mail_produccion`): el mail al
impresor va ahí y, si no tiene, al primer contacto con mail y después al mail de la empresa (`mailDeEmpresaSql`). Se
cambia en la ficha o en la pantalla «Proveedores e impresores» (Producción y admin, `PUT /api/produccion/opciones/mail`,
conector `produccion_mail_proveedor`).

**Agregar eligiendo una empresa (17/12/2026, pedido de Rodrigo).** Si lo escrito no encuentra ningún proveedor o
impresor de la lista, el desplegable (`sugerir` de `Select.tsx`), el celular y la pantalla ofrecen las empresas del Hub
(`buscarEmpresasParaOpcion`: por palabras sin tildes ni forma societaria y por CUIT; primero las que se llaman igual y las
que ya son de Producción). Elegir una manda `company_id` a `POST /api/produccion/opciones` (`agregarDesdeEmpresa`): si
esa empresa ya tiene opción en ese campo devuelve esa; si no, crea la opción atada a ella y le suma la relación.

Las opciones de los desplegables PROVEEDOR e IMPRESOR de ClickUp quedan atadas a empresas con «Relación» Proveedor,
Impresor o las dos (antes del 17/12/2026 era la propiedad «Proveedor de»; migración 0159). Están en la tabla
`produccion_opciones` y se arman con `vincularOpciones` en cada sincronización, de a pocas por vez:

1. Las repetidas van a la misma empresa: mismo nombre sin forma societaria, signos ni espacios («FYR SA» y «FYRSA»,
   «STOCK SUR» de proveedor y «STOCKSUR» de impresor). Más un par de equivalencias que se ven claras (`MISMA`). Las
   dudosas («Dimilito» y «MAD/ DIMILITO», «ADRIA» y «ADRIANA») quedan separadas: si son la misma, se combinan las dos
   empresas en el CRM y sus opciones pasan a la que queda.
2. Si ya hay una empresa proveedora (o del equipo) con ese nombre, esa. Las de clientes no se tocan.
3. Si no, se crea la empresa.
4. «STOCK», «SIN LOGO» e «IMPRESOR A DEFINIR» no son empresas: quedan como opción suelta.

En la pantalla, cada empresa aparece una sola vez en el desplegable; al elegirla se escribe en ClickUp su primera
opción. Los importadores VIP (Zecat, Promoproductos, Nuevas Formas, Stocksur/CDO, X-Trade, Irion y Bello) se ven con su
logo y su color, como en el seguimiento de importados del tablero de Formas Shop, en el desplegable, en la celda y en
la tarjeta del tablero (pedido de Rodrigo del 12/11/2026). Se reconocen por el nombre, también con su razón social
(«IMPROM S.A.» es Promoproductos, «ENE FORMAS» es Nuevas Formas); la lista y los colores están en
`web/src/proveedores.tsx` y los isotipos, recortados de los de `formas-shop-tablero/assets/proveedores`, en
`web/public/proveedores/`. Si un importador aparece con otro nombre, se agrega en `alias`. La ficha de cada proveedor muestra **«En producción»**: los artículos abiertos que tiene, con sus fechas.

### El proveedor que falta sale del SKU

Pedido de Rodrigo del 13/11/2026. Si un artículo no tiene proveedor y su SKU empieza con el prefijo de un importador,
el Hub le pone ese proveedor:

| Prefijo | Proveedor |
|---|---|
| ZEC | Zecat |
| IMP | Promoproductos |
| CDO | Stocksur |
| ZOM | Irion |
| NFM | Nuevas Formas |
| XTR | X-Trade |
| MYA | Maya |

- **El SKU** es la línea «Código:» de la subtarea del artículo en ClickUp (columna `codigo`) o, si no la tiene, el
  código del renglón del pedido atado a ese artículo.
- **Cuándo:** al armar el PDV, al sumarse un producto en Finnegans y cada 10 minutos, por si el SKU o la opción llegaron
  después (`completarProveedoresHub`). Solo artículos abiertos, de un PDV abierto. No cambia estados ni fechas y no avisa
  a nadie. Con la réplica a ClickUp prendida, en cambio, se escribe allá de a 5 por corrida (`completarProveedores`).
- **No pisa nada:** solo se completa si está vacío, y una sola vez por artículo. `proveedor_auto` guarda la opción que puso
  el Hub, o `persona` si alguien eligió o vació el proveedor: desde ahí el Hub no lo toca más.
- **No cuenta como arrancado:** si el producto se saca o cambia de cantidad en Finnegans, un proveedor que puso el Hub no
  frena el cambio automático (`cambiosFinnegans.ts`); uno que eligió una persona, sí.
- **Los subartículos** no tienen SKU: el proveedor del artículo del kit pasa a sus piezas. Cada talle tiene el suyo.
- **La opción:** la del desplegable con ese nombre o, si no, la atada a esa empresa del CRM (`PROVEEDOR_POR_SKU` en
  `produccion.ts`). Si no hay, no se hace nada hasta que se agregue. Las combinadas en otra no se usan.
- **Si algo falla:** el chequeo `sku_sin_proveedor` de Salud del Hub cuenta los que siguen vacíos.
- En la lista, al pasar por la celda del proveedor se ve «Por el SKU ZEC-…» mientras siga el que puso el Hub.
- Migración `0058_proveedor_por_sku.sql`; pruebas en `test/proveedor-sku-hub.test.mjs` y, con réplica, `test/produccion.test.mjs`.

### Notas de producto

Pedido de Rodrigo del 16/11/2026. Producción documenta lo que pasa con un producto de importador («la serigrafía se sale»,
«el bordado tapa el bolsillo», «la tinta se borra», «es de mala calidad») y la nota queda atada al **SKU**, no al pedido:
cada vez que ese producto se vuelve a vender, aparece sola.

- **Dónde se carga:** en Producción, el ícono de nota a la derecha del nombre (aparece al pasar el mouse); también en los productos
  del pedido y en la pantalla **Notas de productos** («Abrir un SKU»). Cada nota tiene un **tipo** (serigrafía, bordado,
  grabado láser, tampografía, sublimación, calidad del producto, durabilidad de la impresión, otro), una **gravedad**
  (Dato útil, Ojo, No recomendado), una foto opcional (en Drive: `Notas de productos/<SKU>`) y queda con el pedido y el
  artículo donde pasó.
- **Todos los colores:** si el SKU termina en una variante corta («IMP_P18.030**.03**», «ZEC-1234**-AZ**»), se puede
  marcar «Vale para todos los colores» y la nota se ve en todos los SKU de ese modelo (`modeloDe`). Si no se puede
  separar el color con seguridad, la nota es solo de ese SKU.
- **Los SKU genéricos** (`_GE_`, como `PS_GE_2000`) no llevan notas: el mismo código es vasos, naipes y paletas.
- **Dónde se ve:** en Producción y en los productos del pedido, un aviso al lado del producto («Ojo», «Evitar», «2 notas»,
  con el color de la más grave). Un clic abre la **ficha del SKU**: sus notas (las vigentes primero, las más graves
  arriba), cargar otra, y **dónde se vendió** (los pedidos con ese SKU que quien mira puede ver).
- **Aviso:** cuando se leen los productos de un pedido abierto (al entrar o al abrirlo) y un SKU tiene una nota vigente
  «Ojo» o «No recomendado» escrita en otro pedido, llega a la campanita de la vendedora del pedido y de Producción. Uno
  solo por persona, pedido y SKU; solo en el CRM, no por mail.
- **Quién:** escriben Producción y los administradores; ven todos (también Ventas). Cambiar o borrar una nota: quien la
  escribió o un administrador. Si el problema ya no pasa (el importador cambió el producto o el lote), cualquiera de
  Producción la marca **«Ya no aplica»**: deja de avisar y queda en el historial.
- Código: `src/worker/notasproducto.ts`, `web/src/notasProducto.tsx`, `web/src/pages/NotasProductos.tsx`. API:
  `GET /api/productos/notas`, `GET /api/productos/sku/:sku`, `POST /api/productos/sku/:sku/notas` (JSON o formulario con
  `foto` repetido, una vez por foto), `PATCH`/`DELETE /api/productos/notas/:id`, `POST /api/productos/notas/:id/fotos`,
  `GET`/`DELETE /api/productos/notas/fotos/:fotoId` y `GET /api/productos/notas/:id/foto` (la primera). Migraciones
  `0067_notas_producto.sql` y `0096_notas_producto_fotos.sql`; pruebas en `test/notas-producto.test.mjs` y
  `test/notas-producto-fotos.test.mjs`.
- **Fotos:** cada nota lleva hasta 10 (JPG, PNG, WEBP o GIF, hasta 15 MB cada una), en Drive (`Notas de productos/<SKU>`).
  Se eligen varias a la vez o se pegan en el texto (Ctrl+V). Después, quien escribió la nota o un administrador agrega o
  saca fotos desde «Editar» (se guarda en el momento; la sacada queda en Drive).

## Aviso a Producción de los pedidos listos para avanzar (pedido de Rodrigo del 16/12/2026)

Hasta el 16/12/2026, cuando un comercial pasaba un pedido a «Listo para producción», a Producción no le llegaba nada.
Ahora (`src/worker/produccionAvisos.ts`):

- **«Pedido nuevo para producción»** (`pdv_nuevo`): a todas las personas con perfil Producción, en la campanita y por mail
  a quien tiene «Avisos por mail». Dice PDV, cliente, comercial, entrega pactada y cuántos productos. Sale enseguida cuando
  el comercial cambia la etapa (también desde Claude) y, para los pedidos que nacen ya listos o cuyo PDV se arma después,
  en la corrida de cada 10 minutos. Una sola vez por pedido. Lo que ya esperaba cuando se publicó no se avisa como nuevo
  (`settings.produccion_aviso_nuevo_desde`).
- **«Sigue sin avanzar»** (`pdv_sin_avanzar`): una vez por día hábil desde las 9 (sin feriados), los que están listos
  para producción desde antes de hoy y todavía no tienen ningún producto movido de «pdv». Una sola vez por pedido.
- Mismo criterio que «Listos para avanzar» en la pantalla: pedido en «Listo para producción» y todos sus productos
  abiertos en «pdv» o «ingreso de pedido». Asignarse no alcanza; mover un producto, sí.
- **Quién**: solo el perfil Producción (no Logística, comerciales ni administradores, salvo que tengan perfil Producción).
- **Conector**: `produccion_avisos_nuevos` (administradores) los manda ya; lo que llegó se ve con `notificaciones`.

## Responsable automático al entrar el PDV (18/12 y 21/12/2026)

Pedido de Rodrigo: que ningún pedido listo para producción quede sin responsable (`src/worker/produccionAsignar.ts`).

- Apenas el PDV de un pedido entra a Producción («Ingreso de pedido», en cualquier etapa del pedido; hasta el 21/12/2026
  era recién al pasar a «Listo para producción»), el PDV y sus productos abiertos sin nadie (sin los servicios) quedan
  asignados a la persona de Producción de su unidad. De entrada: Formas Shop, NoEstres y Mercado Libre a Cecilia;
  Corporate a Soledad (`settings.produccion_asignar`, migración 0171).
- **Una vez por PDV** (tabla `produccion_auto_asignado`): si después lo reasignan o le sacan la asignación, no se vuelve a
  pisar, ni si el pedido vuelve a una etapa anterior y otra vez a Listo. Si el PDV ya tenía a alguien, no se toca.
- Sale enseguida cuando el Hub arma el PDV (`crearPdvsDelHub`, también «Traer pedidos nuevos»), al pasar a Listo y en
  la corrida de cada 10 minutos. Vale para cualquier etapa del pedido, sin anulados ni entregados.
- Lo que ya estaba abierto antes del 18/12 no se toca solo: Configuración → Integraciones →
  «Producción: responsable automático» lo lista y «Completar los que faltan» (administradores) lo asigna.
- **Quién**: ver y cambiar a quién va cada unidad, Producción y administradores (en la pantalla, solo administradores
  porque Configuración es de ellos; Producción por Claude). Completar los de antes, solo administradores. El
  responsable tiene que tener perfil Producción y estar en la lista del «Asignado».
- **La lista del «Asignado»** suma sola a cada usuario activo con perfil Producción: al crearlo, al cambiarle el perfil y en
  la corrida de cada 10 minutos (`sumarPersonasProduccion`). Quien deja el perfil deja de poder elegirse, y lo que ya
  tenía asignado queda como estaba.
- **Conector**: `produccion_asignar` (mirar), `produccion_asignar_guardar` y `produccion_asignar_completar` (administradores).

## Cómo está hecho

| Qué | Dónde |
|---|---|
| Tablas `produccion` (una fila por PDV y por artículo), `produccion_opciones` y `clickup_personas`; propiedad `proveedor_de` | `migrations/0040_produccion.sql` |
| Lectura, vista, edición, proveedores | `src/worker/produccion.ts` |
| Se llena con la sincronización de ClickUp: la lista ya trae cada artículo con sus campos y asignados, así que no hay consultas de más. Al releer un PDV se sacan los artículos que ya no están. La primera vez hace una lectura completa de la lista (`clickup_state.produccion`). Los estados de la lista se releen una vez por día. | `src/worker/clickup.ts` (`syncClickup`) |
| API: `GET /api/produccion?unidades=…&cerrados=1` (con `fechas_estado=1` suma `estado_desde` en cada artículo y `entregado_el` en el PDV: lo lee el tablero de Formas, formas-tablero; en el conector, `fechas_estado` de `produccion`), `PATCH /api/produccion/:tarea` con `{ campo, valor }`, `GET`/`PUT /api/produccion/config`, `GET /api/records/company/:id/produccion` | `src/worker/api.ts` |
| Pantalla | `web/src/pages/Produccion.tsx` |
| Prueba de punta a punta con ClickUp simulado | `test/produccion.test.mjs` |

Los ids de los campos de ClickUp están en `CAMPOS` (`produccion.ts`). Si se recrea un campo en ClickUp, cambia su id y
hay que actualizarlo ahí. Para leer, también se reconoce por el nombre.

## Lo que sigue

- El calendario ya está: es la pestaña Cronograma ([CRONOGRAMA.md](CRONOGRAMA.md)).

## Vistas, filtros por columna y fechas

- **Pestañas de vistas** como en Pedidos (`web/src/vistas.tsx`): «Todos», «Míos» (lo asignado a mí en producción o mis
  pedidos) y las guardadas. Guardan búsqueda, unidades, asignado, vendedor, cliente, filtros por columna, entregados y
  lista o tablero.
- **Filtros por columna** (`web/src/pages/ProduccionFiltros.tsx`): el embudo de cada encabezado de la lista o «+ Filtro»
  (también en el tablero). Estado (varios), cantidad (desde/hasta), proveedor e impresor (varios, o «sin»; las opciones
  repetidas de ClickUp juntas) y cada fecha (ya pasó, hoy, esta semana, próximos 7 días, con o sin fecha, o entre dos
  fechas). Filtran **productos**: de cada PDV quedan los que cumplen y los PDV sin ninguno no se ven.
- **Familia y subfamilia** (pedido de Rodrigo del 23/11/2026): en «Filtros → Familia» y «Filtros → Subfamilia» (varias de
  cada una, con cuántos productos hay de cada una). Salen del **nombre del producto**, con la misma clasificación que las
  consultas de Darwin y Chispín (`web/src/iconosProducto.ts`, `subcategoriaDe`): Drinkware → Botella, Termo, Taza…;
  Textil → Remera, Buzo / Campera, Gorra…; Marroquinería → Mochila, Bolso…; lo que no se reconoce queda en «Otro». Con una
  familia elegida, la subfamilia ofrece solo las de esa familia (y elegir familias saca las subfamilias que ya no son de
  ninguna). Como los otros filtros de productos, de cada PDV quedan los productos de esa familia, y se guardan en las
  vistas. Para que un producto se reconozca mejor, se suman sus palabras a la subfamilia en `iconosProducto.ts`.
- **Agrupar por familia o subfamilia** (mismo pedido): en «Agrupar por», en la tabla (un nivel más del árbol) y en el
  tablero (una columna por familia o subfamilia). Un PDV con productos de varias familias aparece en cada una, con los
  productos de esa familia; un PDV sin productos va al final, en «Sin productos». Se guarda en las vistas.
- **Fechas**: el calendario del CRM (`web/src/Fecha.tsx`) en lugar del campo del navegador; elegir un día lo guarda.

## Fecha de creación del PDV

Pedido de Rodrigo del 19/11/2026: los PDV vienen ordenados por fecha de creación, con su columna y su filtro.

- **Qué fecha es**: la del pedido de venta en Finnegans (`fecha_pedido`, la misma de Inicio de Producción). Si el pedido
  todavía no la tiene (recién cargado, antes de la corrida de totales de la mañana), el alta de la tarea del PDV en
  ClickUp (`date_created`, columna `produccion.creado`, migración `0095`, que llena la sincronización) y, si el pedido no
  vino de ClickUp, su alta en el CRM (`SELECT_PDV` en `src/worker/produccion.ts`).
- **Orden**: por defecto, los más nuevos primero (sin fecha, al final). Un clic en el encabezado **Creado** lo da vuelta;
  en **Real**, por fecha de entrega (la real o, si no tiene, la pactada), como era antes. El orden se guarda en las vistas
  y también ordena las tarjetas del tablero.
- **Columna**: «Creado» en el renglón del PDV; se saca o se agrega desde **Columnas** (queda en ese navegador). En la
  tarjeta del tablero se ve «Creado …» junto a la pactada.
- **Filtro**: el embudo de «Creado» o «Filtros → Creado»: hoy, esta semana, últimos 7 días, últimos 30 días, este mes,
  sin fecha o entre dos fechas. A diferencia de los otros filtros por columna, filtra **el PDV entero** (no sus
  productos).


## Agrupar por estado del producto (pedido de Rodrigo del 04/12/2026)

«Agrupar por: Estado del producto», en el tablero y en la tabla. Cada producto va en la columna de su estado, aunque los
del mismo PDV estén en estados distintos (un producto con talles es una sola tarjeta, como siempre).

- **Tablero**: una tarjeta por producto. Arriba dice de qué PDV es: la unidad y «PDV 31901», como en el
  tablero por PDV, el cliente y «2 de 3» (cuál de los productos del PDV es). Sin colores por PDV: el color queda para
  el estado. Al pasar el mouse se marcan los demás productos del mismo PDV en las otras columnas, como una selección.
- **Clic en una tarjeta** deja elegido su PDV: sus productos quedan marcados en todas las columnas y los demás se apagan.
  Arriba aparece un resumen («PDV 31901 · 3 productos en 2 estados») con los estados (clic en uno lleva a la tarjeta) y
  «Ver pedido». Otro clic en la tarjeta, la ✕ o Esc lo sueltan. El pedido se abre con «Ver pedido» o el «PDV n» de la
  tarjeta. 
- **Juntos por empresa**: en «pedido al proveedor» e «ingreso proveedor/ stock», los del mismo proveedor; en «en control
  de depósito», «en el impresor» e «impresión aprobada», los del mismo impresor (lo que hay que mandar, retirar o
  reclamar a cada uno). Los que no tienen la empresa cargada, al final («Sin proveedor», «Sin impresor»). En los demás
  estados, por PDV.
- **Arrastrar** una tarjeta a otra columna le cambia el estado, como elegirlo en el desplegable (quien puede editar
  Producción). Un artículo desglosado (se arrastran sus piezas) y lo que espera el anticipo no se arrastran.
- **Tabla**: un grupo por estado y empresa, con los PDV y solo sus productos en ese estado.
- Se ven todas las columnas de estados, también las vacías («Colapsar vacías» las achica); entregados y anulados, solo
  si hay (con «Ver entregados»).
- **Perfiles**: los mismos de la pantalla Producción (la editan Producción y administradores; Logística la mira).
- **Conector**: la herramienta `produccion` con `agrupar: "estado_producto"` devuelve `grupos` (estado, si junta por
  proveedor o impresor, la empresa y sus productos con PDV, cliente y «2 de 3»). Las listas de estados que juntan por
  empresa están en `Produccion.tsx` (`juntarPor`) y en `produccionMcp.ts`: si se cambian, cambiarlas en los dos.

## Listos para avanzar (pedido de Rodrigo del 16/12/2026)

Producción arranca los pedidos cuando el comercial los pasa a «Listo para producción» (antes de eso el PDV puede estar en
otras etapas: pedido confirmado, pendiente de anticipo, de boceto…). Hasta que Producción los avanza, se tienen que ver:

- **Qué es «listo para avanzar»** (`esParaAvanzar` en `src/worker/produccion.ts`): el pedido está en «Listo para
  producción» y todos sus productos abiertos siguen en «pdv» (o «ingreso de pedido»). Deja de serlo apenas **un producto
  pasa a otro estado**. Asignarse el PDV no alcanza (Rodrigo eligió así: hay PDV asignados que siguen días sin arrancar).
- **En la pantalla**: «Para avanzar · hace 2 días» al lado del número de PDV, en la tabla, el tablero, el resumen fijo y
  la tarjeta por producto (`ChipAvanzar` en `web/src/components.tsx`); celeste, y rojo pasado un día hábil (sábados y
  domingos no cuentan). Van **primero** en la tabla y en cada columna del tablero, los que esperan hace más antes. El
  botón **«Listos para avanzar (N)»** muestra solo esos (aparece si hay alguno; se guarda en las vistas).
- **Desde cuándo** (`listo_desde`): el último paso del pedido a «Listo para producción» en el historial (`changes`); si
  nació así, la fecha de creación del PDV.
- **Quién lo ve**: todos los que entran a Producción (administradores, Producción y Logística, también con «Solo mira»).
  Las vendedoras y Back office no tienen la pantalla; Depósito tampoco.
- **Conector**: `produccion` trae `para_avanzar` y `listo_desde` en cada PDV, `para_avanzar` (cuántos) arriba, los listos
  para avanzar primero y el filtro `para_avanzar: true`.

## Artículos genéricos de Finnegans (21/12/2026)

Cuando un producto no tiene ficha, en Finnegans se carga un SKU genérico (`PICPS_GE_6000` = «PRODUCCION SIMPLE HOGAR &
TIEMPO LIBRE GENERICO») y el producto real va en la **descripción del renglón**. `src/worker/genericos.ts`:

- El artículo de Producción, el pedido y «Falta entregar» usan esa descripción como nombre (`NOMBRE_RENGLON_SQL`,
  `nombreDeRenglon`). Si viene vacía o sin sentido («.», «-»), queda el nombre de la ficha y el artículo dice «Sin detalle».
- El tipo va corto y con color (`TIPOS_GENERICO`): `PICPS_` Producción simple, `PICD_` Desarrollo, `PICI_` Importación. Un
  tipo nuevo cae solo: la primera palabra de la ficha, en gris. Para darle color, sumarlo a la lista.
- Producción y administradores le cambian el nombre a un genérico con el lápiz («Cambiar nombre») o con el conector
  (`produccion_subarticulo`, `accion: "renombrar"`). Borrar sigue siendo solo de subartículos.
- La migración 0191 renombró los artículos que ya tenían el nombre genérico y cuyo renglón decía el producto.

### Qué pasó el 22/12/2026 y cómo se evita

Un PDV con cuatro genéricos seguía con «PRODUCCION SIMPLE … GENERICO» aunque el pedido ya decía qué eran. Se había armado
antes del arreglo del 21/12, y la migración 0191 no lo encontró. Dos causas juntas:

1. Al releer el pedido (una vez por día, al abrirlo o con «Sincronizar ahora»), los renglones se borran y se escriben de
   nuevo, y su artículo se volvía a buscar por código, nombre o cantidad. Había **dos productos con el mismo SKU genérico y
   la misma cantidad**, con el mismo nombre genérico en Producción: imposible distinguirlos, así que quedaban sin atar.
2. La 0191 corregía el nombre siguiendo ese vínculo. Sin vínculo, no había qué corregir, y nada lo volvía a intentar: el
   nombre se tomaba una sola vez, al armar el PDV.

Ahora:

- Cada renglón **conserva su artículo** al releer (`conservarAtados`, `src/worker/atarRenglones.ts`). Los que ya lo habían
  perdido se atan en el orden del pedido, solo si los artículos son iguales entre sí y hay uno por renglón (`atarPorOrden`).
- El nombre **sigue al renglón** en cada relectura (`cambiosFinnegans.ts`): si el artículo tiene el nombre genérico o el de la
  descripción de antes, toma la de ahora, aunque ya haya arrancado. **Uno puesto a mano no se pisa**, y si borran la
  descripción no se vuelve al genérico. Si cambia un nombre que ya decía el producto, avisa (`pdv_cambio_fin`).
- Salud del Hub tiene el chequeo `generico_sin_nombre`: artículos abiertos con nombre genérico cuyo pedido ya dice qué son.

Para tener en cuenta: **el SKU no identifica un producto genérico**. Lo que corrija artículos a partir del pedido tiene que
andar con dos renglones del mismo SKU y la misma cantidad (`test/genericos-nombre-finnegans.test.mjs`).

## Acciones de cada artículo, al pasar el mouse (22/12/2026)

En la tabla, todo lo que se acciona en un artículo va junto, a la derecha del nombre, y se ve solo al pasar el mouse por la
fila o al llegar con el teclado (`AccionesArticulo` en `Produccion.tsx`, `.prod-art-acc` en `styles.css`): editar, agregar un
subartículo, agregar una nota, mail al impresor, reportar un problema y abrir en ClickUp. Una acción nueva va ahí.

- Lo que informa queda siempre a la vista, debajo del nombre: notas ya cargadas, no conformidades, logo, kit, talles, NP y lo
  que hay que decidir por un cambio en Finnegans.
- Van sobre la celda vacía de «Creado». Con la tabla corrida al costado, o sin esa columna, van sobre el final del nombre.
  La fila no cambia de alto.
- Sin mouse (tablet, celular) están siempre a la vista, en el renglón de los avisos.
- No cambia quién puede hacer cada cosa: cada perfil ve las mismas acciones que antes.
- El estado del PDV (la etapa del pedido, que es más para ventas) va en gris y negrita, igual para todos: el color queda
  para los estados de los productos. También en el tablero y en el celular; en Pedidos y el resto del Hub sigue con color.
- La unidad de negocio del PDV se ve solo con su ícono; los artículos van más adentro que el PDV (`--sg`) y los subartículos,
  talles y piezas, más adentro que el artículo (`--sub`).

## Dos renglones por fila, como máximo (22/12/2026)

Ninguna fila de la tabla pasa de dos renglones: arriba el nombre y abajo lo que informa. En un producto con talles, abajo va
primero el valor del logo, después los avisos y al final los talles (`TallesEnLinea` en `Produccion.tsx`).

- Si los talles no entran en el ancho de la columna, se ven los que entran y un «+N». Al pasar el mouse o tocarlo se abre la
  lista con todos, su cantidad y su estado (`MasGlobo` en `components.tsx`, el mismo de las órdenes de compra).
- Un producto sin valor de logo muestra los talles directamente.
- En las tarjetas del tablero los talles siguen bajando de renglón: ahí el alto no es fijo.

## Artículos desglosados en piezas (29/12/2026)

Un artículo que se compra entero y se trabaja por partes (un bolígrafo con su caja) se desglosa en piezas. Desde ahí el
original es el resumen de ellas, como el PDV lo es de sus artículos (`src/worker/kits.ts`): se ve en gris y no lleva datos propios.

| Dato del original | De dónde sale |
| --- | --- |
| Estado | El de la pieza más atrasada (`estadoDeKit`) |
| Entrega real | La más alta de sus piezas |
| Proveedor, impresor y las demás fechas | El de las piezas si coinciden; si no, «Varios» (`varios` en la API) |
| Asignados | Todos los de sus piezas |
| Cantidad | La del pedido |

- **Lo que se cambia en el original va a todas las piezas** que faltan entregar, en la tabla, en lote, en el celular y desde
  Claude. Si una no se puede cambiar, las demás quedan cambiadas y el aviso dice cuál no.
- **Se avisa antes** (29/12/2026): al abrir un dato del original dice «Cambia las N piezas». En proveedor, impresor y fechas, si
  las piezas tienen datos distintos y alguna perdería el suyo, una ventana muestra cuál tiene cada una y pide confirmar
  (`src/worker/kitsRegla.ts`). Si todas tienen el mismo o solo se completa la que faltaba, no pregunta. La API contesta 409
  (`confirmar: 'piezas'`) si no se le manda `pisar_piezas: true`; desde Claude es igual. En lote no se pregunta: se eligió a propósito.
- **Desglosar** pide todas las piezas juntas, dos como mínimo, también la principal: el original no es una pieza más. Cada una
  arranca con lo que ya tenía cargado, también lo marcado en el Cronograma. Sumar otra después toma lo que las demás tienen en común.
- **Si ninguna pieza tiene un dato** y el original sí (lo desglosado antes de este cambio), se sigue viendo el del original.
- **Al borrar la última pieza** el original se vuelve a editar, con lo último que tenían.
- **El mail al impresor** sale desde cada pieza, no desde el original.
- **Los totales de artículos** cuentan el producto una vez. «Listos» sigue contando las piezas, que son lo que se trabaja.
- **Entregas:** el producto sale armado, así que en el Cronograma, el Depósito y los rótulos la entrega es la del original; los
  ingresos, egresos y retiros son de las piezas ([CRONOGRAMA.md](CRONOGRAMA.md)).
- **Quién:** ven y editan los mismos de siempre (Producción y administradores editan; Logística mira). Desde Claude:
  `produccion_agregar_pieza` (con `nombres`), `produccion_editar` y `produccion_editar_lote`.
- **Pruebas:** `test/kits.test.mjs`, `test/kits-resumen.test.mjs` y `test/pantalla-kits.test.mjs`.

## Mail al impresor (23/12/2026)

El sobre de cada artículo con impresor abre el mail ya armado (`src/worker/mailImpresor.ts`, `web/src/mailImpresor.tsx`), con el
texto que pidió Producción, sin firma ni frases extra. Se revisa, cada producto con su boceto y su logo, y sale con «Enviar mail» desde la
casilla de quien lo manda (queda en sus Enviados). Nada sale solo. «Abrir en Gmail sin fotos» sigue como otra forma: un link de Gmail no
lleva fotos ni adjuntos.

- **Qué va**: los artículos abiertos del PDV que van a ese impresor, menos los que ya volvieron (listo para entregar, parcial
  entregado). Un subartículo tiene su propio mail. Otro impresor, otro mail.
- **El artículo** (`articuloCorto.ts`): en el asunto y el texto, qué es y cuántos («55 Gorros»), sumando los del mismo tipo. Lo que
  no se reconoce va con su nombre corto. Abajo, la lista con foto, nombre completo (sin el proveedor), cantidad y talles.
- **Fotos** (`fotosMail.ts`): van adentro del mail, no como link. Si la guardada ya no está en la tienda, va otra del mismo producto (la
  cotización, la ficha o el mismo SKU en otras cotizaciones); si no hay, va sin foto y la ventana lo avisa. Los mails de entregas
  también se saltean la que ya no está.
- **Fechas**: DD/MM/AAAA. Egreso = «Egreso imp.»; retiro = «Retiro imp.» o, si lo trae el impresor, «Ingreso imp.». Sin egreso no
  dice cuándo se lo enviamos. Con fechas distintas va un renglón por fecha. Sin retiro, con el retiro antes del egreso, sin
  cantidad o con el nombre genérico de Finnegans **no se arma**: dice qué falta. Las fechas se cargan ahí mismo y quedan en Producción.
- **Boceto y logo de cada producto** (Ro, 23/12/2026): los que tiene cargados van adjuntos solos. El boceto, el último que se
  eligió para el mail (`bocetos.elegido_at`) o, si no hay, el último cargado; dice si está sin aprobar y, si se cargó otro después
  de elegirlo, lo ofrece. Al pasar uno a «Para aprobar» deja de ser el elegido. Si le falta alguno, la ventana pregunta si va **con o sin**, y sin contestar no
  se puede enviar. «Con» deja subirlo o elegirlo entre los bocetos del pedido, los logos de la empresa y los archivos de su
  conversación. Lo elegido **queda cargado en el producto en el momento** (el boceto, aprobado como todos; el logo, en la empresa y elegido),
  aunque el mail no salga. Se puede usar el mismo en los otros que se marquen, «Cambiar» el que ya tiene o «No mandar» uno.
- **Tope**: 17 MB en total (Gmail acepta 25 ya codificados). El mismo archivo en varios productos se adjunta una vez.
- **El texto** nombra solo lo que se adjunta: sin ningún logo, «Comparto bocetos para…»; sin nada, «Les encargamos la aplicación en…».
- **Genéricos**: si el pedido tiene dos productos con el mismo SKU genérico, el boceto y el logo se atan por el nombre. La ficha del
  pedido sigue buscando por el SKU, así que ahí ese logo no se ve elegido.
- **Qué lleva cada uno**: si los bocetos o los logos no son los mismos para todos, la lista del mail dice cuál es de cada producto.
- **La ventana** se ordenó probándola con pedidos inventados de 1, 3 y 9 productos (23/12/2026): productos antes que el texto, lo que falta al
  lado de «Enviar» con «Ir», «Se adjunta» para controlar y, al elegir, primero lo más probable y al final lo del chat interno. Lo
  escrito a mano queda si se cierra sin enviar (en esa pestaña del navegador).
- **En la tabla**, el artículo que ya salió dice «Enviado» y el día. Si cambia de impresor, se va. Un mail a una casilla de la
  casa (`dominiosInternos`) es una prueba y no lo marca.
- **Una sola vez**: cada mail se anota antes de salir (`produccion_mails`, migración 0219) y la ventana avisa si ya se mandó. Si
  Gmail no confirma, no se repite solo: hay que mirar Enviados.

Producción y administradores, en la pantalla y en el conector (`produccion_mail_impresor`, `produccion_mail_impresor_archivo`,
`produccion_mail_impresor_mandar`).
Pruebas: `test/mail-impresor.test.mjs` y `test/articulo-corto.test.mjs`.
