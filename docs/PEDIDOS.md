# Pedidos: ClickUp, factura y remito

Pedido de Rodrigo del 30/10/2026: que los pedidos vengan directo de ClickUp, con estados generales que les sirvan a las
comerciales para saber dónde están sus pedidos, y que se adjunten solos la factura de Finnegans (cuando está lista) y el
remito (cuando lo cargan en ClickUp al entregar). Las vendedoras y el backoffice solo mueven el pedido antes de
producción (de «Pedido confirmado» a «Listo para producción», pasando si hace falta por «$ Pendiente de Anticipo» y
«Pendiente Boceto Digital»); lo demás lo mueve ClickUp.

**Finnegans solo se lee. De ClickUp se lee todo y se escriben tres cosas, más lo que edita producción desde la pestaña Producción** ([PRODUCCION.md](PRODUCCION.md): estado, asignados, proveedor, impresor y fechas de cada artículo, en las unidades que se trabajan desde el CRM). La primera (pedido de Rodrigo del 4/11/2026): cuando la
vendedora pasa el pedido a «Listo para producción» desde «Pedido confirmado», «$ Pendiente de Anticipo» o «Pendiente Boceto
Digital» (en la pantalla, en masa o desde Claude), el PDV y
sus artículos que siguen en «ingreso de pedido» pasan a «pdv» en ClickUp (en las pantallas, «Listo para producción»: ver PRODUCCION.md). Lo que ya avanzó no se toca. El pedido queda en
la cola `clickup_salida` y sale enseguida; si ClickUp falla, se reintenta cada 10 minutos (hasta 6 veces). Con token de
administrador, `GET /hooks/clickup/salida` muestra lo último que se mandó y si hubo errores. Los cambios en ClickUp
quedan a nombre del dueño del token `CLICKUP_TOKEN`. La segunda (pedido de Rodrigo del 6/11/2026): el boceto aprobado de un producto se adjunta a la subtarea de ese
artículo en el PDV (ver «Bocetos de producción»); solo se adjunta, no se cambia ningún estado. La tercera (pedido de
Rodrigo del 20/11/2026): al anular el pedido a mano en el CRM, se anulan en ClickUp el PDV y sus artículos no entregados
(ver «Anulado a mano en el CRM», más abajo).

## Buscar por producto (28/12/2026)

Idea del Buzón de ideas. El buscador de Pedidos es el mismo de
siempre: además de PDV, nombre y cliente, trae los pedidos que llevan lo que se escribe. En el tablero, la lista y el celular.
`src/worker/pedidosProducto.ts`:

- Mira el nombre de cada producto (el de la ficha y el que le puso Producción), el SKU y la descripción del renglón de Finnegans, que en
  un genérico es el producto real. Sin tildes, mayúsculas ni plural. Con varias palabras, tienen que estar todas en el mismo
  producto, en cualquier orden. No cuentan los servicios (envío, setup de logo) ni los artículos anulados en Producción.
- Se ve por qué apareció cada pedido: el nombre resaltado o, si los productos están colapsados o coincidió el SKU o la
  descripción, un renglón «Lleva Mochila urbana y 1 más» (`web/src/productoBuscado.tsx`).
- Se suma a los filtros, los totales, «Seleccionar los N» y Exportar. Cada perfil ve solo los pedidos que ya veía.
- Un número solo, un mail o menos de 3 letras no buscan por producto.
- La API lo hace con `por_producto=1`. La lupa de arriba y los campos para elegir un pedido no lo mandan: ahí se busca uno
  puntual y salen 6 u 8. El conector (`search_records` de pedidos) lo hace siempre y dice cuál fue en `productos_que_coinciden`.
- Carga de la base: los productos se recorren una sola vez por búsqueda y los pedidos encontrados van como una lista a las demás consultas del
  tablero. Con unos 26.000 renglones y 7.300 pedidos inventados lee unas 52.000 filas, en unos 60 ms en local.

Pruebas: `test/pedidos-producto.test.mjs` y `test/pantalla-pedidos-producto.test.mjs`.

## Nadie crea pedidos a mano (18/12/2026)

Pedido de Rodrigo del 18/12/2026: «deshabilitemos la opción de crear pedidos a los usuarios, por ahora. Ni por API ni por el
uso normal. Que los puedan mover, editar, cambiar lo que quieran pero NO crear nuevos, ya que los pedidos vienen de una
integración de Finnegans». `src/worker/pedidosAMano.ts`, llamado desde `createRecord` para todo pedido que no sea `system`:

- Pantalla: sin «Crear pedido» en Pedidos, en el menú «Crear» de arriba, en el «+» de las columnas del tablero ni en «Crear
  pedido nuevo» de la tarjeta Pedidos de un negocio o empresa (se asocia uno que ya entró); sin «Importar» en Pedidos. En su
  lugar dice «Los pedidos vienen de Finnegans».
- API: `POST /records/order`, `/records/order/:id/clone`, `/import/order` y la API compatible con HubSpot contestan 403 con
  ese aviso. Claude: `create_record` de pedidos y `clonar_registro` de un pedido, igual.
- Vale para todos los perfiles, también administradores. Editar, mover de estado, asociar, anular y borrar siguen igual.
- Siguen creando pedidos (con `system: true`): «Traer pedidos nuevos» y la lectura de Finnegans (`pedidosfin.ts`) y la
  lectura de ClickUp (`clickup.ts`, si se vuelve a prender la réplica).
- Llave «Crear pedidos a mano» (Configuración → Integraciones → Pedidos, `GET/PUT /api/config/pedidos-a-mano`, solo
  administradores la cambian): apagada como viene; prendida, solo los administradores crean pedidos a mano.
- En local (`DEV_USER_EMAIL`), sin la llave guardada, se crean como antes, para que las pruebas armen sus pedidos.

Prueba: `test/pedidos-sin-crear.test.mjs` (y `test/produccion-traer.test.mjs` trae pedidos con la llave apagada).

## Control 1 a 1 contra Finnegans (23/12/2026)

Pedido de Rodrigo: «fijate que coincidan 1 a 1 los pedidos del Hub con los de Finnegans», y el número que vale es siempre el
de Finnegans. `src/worker/controlFin.ts`, solo administradores, por ahora sin pantalla (conector y API):

- **Ver** (`GET /api/pedidos/control?desde&hasta`, `pedidos_control_finnegans`): hasta 31 días por vez, 3 consultas a
  Finnegans. Dice cuántos coinciden, cuáles están en el Hub sin su pedido de Finnegans, cuáles faltan, cuáles tienen otro
  monto u otro CUIT, cuáles están anulados solo en el Hub y cuáles sobran. No cambia nada.
- **Enlazar y traer** (`POST /api/pedidos/control`, `pedidos_control_aplicar`): solo los que se eligen, hasta 40 por vez.
  - Enlazar pone el número, el total, la fecha y la razón social de Finnegans. No cambia la etapa ni la fecha de modificación.
    Si el pedido tiene negocio, el monto del negocio sigue al del pedido, como siempre (`montos.ts`).
  - Traer da de alta un pedido viejo que nunca entró, como «Entregado» y con su fecha: no arma PDV en Producción ni crea
    tareas o avisos. Se ata a un negocio solo si el negocio tiene cargado ese número. Los de los últimos 30 días no se
    traen por acá, porque entran solos. Sus productos los lee después la corrida de cada hora.
  - Corregir el cliente (`corregir_cliente`) le pone a un pedido ya enlazado la razón social y el CUIT de Finnegans. La empresa
    que tiene queda, y esa razón social pasa a ser una de las suyas (`razones.ts`). Los cambios nuevos entran solos y con aviso
    (`aplicarRazones`); esto es para los que cambiaron en Finnegans antes de que el Hub los mirara.

Los pedidos que maneja Soutex y factura Formas por un tema administrativo no son del Hub de Formas (Rodrigo, 23/12/2026): los
PEDVTAST y los del mismo cliente cargados con otro tipo de pedido (`esDeSoutex`, `scripts/pedidos-totales.mjs`). No entran
solos, ni por Finnegans ni por ClickUp, así que tampoco pasan por Producción ni por Facturación. Los que ya estaban siguen
igual hasta que se borren, y borrados no vuelven. El control los muestra aparte (`de_soutex`) y no se pueden traer.

Prueba: `test/control-finnegans.test.mjs`.

## De dónde sale cada cosa

| Qué | Fuente | Cada cuánto | Código |
|---|---|---|---|
| El pedido y su estado | ClickUp, lista **PEC** (`901326159292`): una tarea por PDV y una subtarea por artículo | Cada 10 minutos, salvo a las :00 y las :30 (cron del Worker) | `src/worker/clickup.ts` |
| La empresa del pedido | Finnegans: `pedidoVenta/<pedido>` → `cliente/<código>` → CUIT, y se busca la empresa por CUIT; si no, por razón social | Al crear el pedido | `clickup.ts` (`companyFor`) |
| La factura | Finnegans: `reports/ApiGetDocumentosDestinoByIdentificacionExternaDeals` (facturas del pedido, también las que pasan por un remito, como en Corporate) y `facturaVenta/<id>` (número y CAE) | A las :00 y a las :30 | `src/worker/finnegans.ts` |
| El PDF de la factura | Finnegans GO (`/BSA/Sr2`, el mismo PDF que «Previsualizar»), con sesión iniciada. Formas, con «FACTURA DE VENTA FP»; FP DEMO, siempre con «FP DEMO Proforma». Si no llega, el pedido dice «El PDF no llegó» con «Volver a buscar» (`facturaPdf.ts`, conector `factura_pdf`) | Al emitir desde el Hub y, si queda alguna para bajar, a los :00 y :30 (el Hub llama a la tarea, `dispararPdfPendientes`). De respaldo, el cron de GitHub, que saltea muchas corridas | `scripts/facturas-pdf.mjs`, workflow «Facturas de pedidos (PDF)» |
| Los productos | Finnegans: los renglones de `pedidoVenta/<pedido>` (cantidad, precio, descuentos) y `producto/<código>` (nombre, descripción y foto) | Al abrir el pedido; se guardan y se vuelven a leer cada 6 horas (la ficha del producto, cada 30 días) | `src/worker/productos.ts`, tabla `line_items` y `products` |
| El remito | ClickUp: la foto del remito firmado que suben al entregar («PDV 31167.jpeg»), en la tarea del PDV o (lo más común) en la del artículo | Con el estado (si está en el PDV) o al abrir el pedido entregado (si está en el artículo) | `clickup.ts`; se abre por `GET /api/files/<id>` |

## Estados del pedido

El estado sale de los **artículos**, no del PDV (regla de Rodrigo: el del PDV no es certero).

| Estado en el CRM | Cuándo | Lo mueve |
|---|---|---|
| Pedido confirmado | Al crearse desde ClickUp | — |
| $ Pendiente de Anticipo | Falta que el cliente pague el anticipo. Solo Formas Shop y No Estrés | **La vendedora o el backoffice**; cuando Finnegans registra el pago, pasa solo a «Pendiente Boceto Digital» (o a «Listo para producción», si todo va sin logo) |
| Pendiente Boceto Digital | Falta que el cliente apruebe el boceto digital. Formas Shop, No Estrés y Corporate | **La vendedora o el backoffice** |
| Listo para producción | La vendedora confirmó que puede arrancar | **La vendedora o el backoffice** |
| Esperando boceto o confirmación | Algún artículo en `boceto pendiente` o `en espera de confirmación` | ClickUp |
| En producción | Algún artículo en producción (`pedido al proveedor`, `en el impresor`, `articulo con logo`, `en revision`…) | ClickUp |
| Listo para entregar | Todos los artículos en `listo para entergar` | ClickUp |
| Entregado parcial | Algunos artículos entregados (`entregados` o `parcial entregado`) | ClickUp |
| Entregado | Todos los artículos entregados | ClickUp |
| Anulado | Todos los artículos (o el PDV) anulados | ClickUp |

- Mientras los artículos están en `ingreso de pedido`, `pdv` o `personales`, la producción no arrancó: queda lo que puso la vendedora.
- Las dos etapas previas (pedido de Rodrigo del 10/11/2026, migración `0030_pedidos_etapas_previas.sql`) son para que las
  vendedoras y el backoffice sigan de su lado la parte previa a la producción. ClickUp no las mueve: las cuatro etapas antes
  de producción se mueven a mano, en cualquier orden y también para atrás. «Pendiente Boceto Digital» es antes de producción;
  «Esperando boceto o confirmación» es cuando producción espera un boceto en ClickUp, y esa la sigue moviendo ClickUp.
- «$ Pendiente de Anticipo» es solo para Formas Shop y No Estrés: un pedido de Corporate rebota con un aviso (también para
  los administradores). Los pedidos sin unidad de negocio pueden ir.
- En el historial del pedido, lo que mueve ClickUp queda a nombre de quien tiene asignado el PDV en ClickUp (si el PDV no
  tiene, el primero asignado de sus artículos), no del usuario de la sincronización (pedido de Rodrigo del 10/11/2026). Si
  esa persona tiene usuario en el CRM (por mail o por nombre), con su usuario; si no, con su nombre de ClickUp. Lo que ya
  estaba a nombre de la sincronización pasa a esa persona la próxima vez que se lee el PDV (columna `changes.actor`,
  migración `0032`).
- Los administradores pueden poner cualquier estado. Las vendedoras y el backoffice solo mueven las cuatro etapas antes de producción; cualquier otro cambio a mano rebota con un aviso.
- Los estados de HubSpot se traducen (`ORDER_STAGE_ALIAS` en `seed.ts` y `0008_pedidos_clickup.sql`): «$ Pendiente de Anticipo» y «Boceto Digital» van a sus etapas (desde la 0030 conservan sus ids de HubSpot); «Producción en revisión» → En producción; «$ Pendiente de Saldo» y «Listo para retirar» → Listo para entregar; «Pedido Completo» → Entregado; «Pedido Cancelado» → Anulado.

## Qué trae cada pedido

`pdv_finnegans` (el número, la llave con ClickUp y Finnegans), `pedido_finnegans` («PEDVTASTP - 31277»), unidad de negocio
(Formas Shop, Corporate o NoEstres; Mercado Libre no tiene vendedora y no crea pedidos), cliente de ClickUp, vendedora
(por el VENDEDOR de ClickUp, con los apodos de `CLICKUP_ALIAS` del tablero; la vendedora tiene que ser usuaria del CRM con el mismo nombre), tipo (evento o normal), fecha de entrega
prometida, fecha real de entrega, detalle de producción («3 en el impresor · 2 listo para entergar»), link al PDV y
número de factura. Cada cambio de estado y la factura quedan en la línea de tiempo del pedido.

Si el pedido entra antes que su empresa o su vendedora (por ejemplo, antes de migrar HubSpot o de dar de alta a la
vendedora), queda sin ellas y se completa la próxima vez que se revisa el PDV. Para completarlos todos de una vez:
Configuración → Integraciones → «Revisar todo» (o `POST /hooks/pedidos/revisar` con un token de administrador). La
vendedora se completa ya al releer la lista, en las primeras corridas; la empresa, a medida que se revisa cada PDV.

## Total sin IVA y el pie de las columnas

Pedido de Rodrigo del 4/11/2026: en el tablero de pedidos, como en el de negocios, abajo de cada columna el monto de esa
etapa, sin IVA. El «Total sin IVA» de cada pedido es el neto de su pedido de venta en Finnegans (la suma de sus renglones,
en pesos). Lo trae `scripts/pedidos-totales.mjs` (`.github/workflows/pedidos-totales.yml`, solo lectura de Finnegans) del
informe de pedidos de venta por producto: cada hora de 9 a 20, de lunes a viernes, con los pedidos de los últimos 120 días,
y a las 7 todos desde 2023. Cruza por el número interno del pedido («PEDVTASTP - 31277», con o sin ceros adelante);
primero Formas Publicitarias y, si no está, FP DEMO. No cuentan los renglones anulados ni los objetivos de venta.

El CRM lo guarda con `POST /hooks/pedidos/totales` (token de administrador; `GET` da el resumen de la última corrida): solo
los que cambiaron, en el historial de la propiedad, sin tocar la fecha de modificación del pedido (así el tablero no se
reordena). Los anulados no están en el informe y quedan sin monto; el pie de la columna dice cuántos pedidos no tienen.

## Saldo pendiente de cada pedido

Pedido de Rodrigo del 6/11/2026: el «Saldo pendiente de pago» del pedido sale de Finnegans, ya no de HubSpot ni a mano.
`scripts/pedidos-totales.mjs`, cada hora, baja el informe de composición de saldos (`COMPOSICIONSALDOSCLIENTES`, las
dos empresas; el mismo que usa el saldo de cada empresa) y manda a `POST /hooks/pedidos/saldos` una fila por comprobante
con saldo: lo que falta cobrar, que Finnegans da con IVA. Todo se muestra **sin IVA** (Rodrigo, 7/11/2026: «trabajamos con
números sin IVA»): el saldo de cada factura se divide por la proporción total/neto de su pedido (o por 1,21 si no se
sabe). El CRM cruza cada fila con su pedido (`aplicarSaldos` en `totales.ts`):

1. Por la factura que el CRM ya tiene enganchada al pedido (tabla `files`).
2. Si no, por la identificación de la factura («FC PEDVTASTP-00031277 1»).
3. Si no, por el número de PDV con que empieza la descripción («31089», «2407 / OC N°…», «PDV:36 NOESTRES»), que también
   tienen las facturas que salen de un remito («FC FPREMVTA-1979 1»).

Las notas de crédito restan en el pedido de la factura que corrigen; las cobranzas sin aplicar no son de ningún pedido.

**Lo que falta facturar también es saldo** (Rodrigo, 7/11/2026: «si están sin facturar, el 100% es saldo pendiente»;
«saber exactamente cuánto falta que nos paguen, casi al centavo»). Va en «Por facturar» (`importe_por_facturar`) y se
suma: **saldo pendiente = lo facturado que falta cobrar + lo que falta facturar**, todo sin IVA.

Por facturar es el menor de dos cálculos, porque cada uno corrige el error del otro:

1. **Lo pendiente según Finnegans.** En Formas Shop y No Estrés el pedido pasa directo a la factura: su pendiente es lo
   que falta facturar. En Corporate pasa al remito y el remito a la factura: falta lo que el pedido no remitió más lo que
   sus remitos no facturaron (análisis de remitos, `analisisDespachoVenta`, que trae solo los que tienen algo sin
   facturar; el remito dice «pdv 31089»). Los remitos de Formas Shop son de la entrega y nunca se facturan: no cuentan.
   Menos los **anticipos**: la factura de anticipo («ANTICIPO FINANCIERO», con el PDV en la descripción) no sale del
   pedido, y la factura final lo descuenta con un renglón en negativo; lo anticipado que todavía no se descontó ya está
   facturado.
2. **El neto del pedido menos todo lo que se le facturó** (análisis de facturas, `analisisFacturaVenta`): facturas,
   anticipos, la final que los descuenta y notas de crédito y débito.

El (1) no ve una factura que se hizo sin enlazarla al pedido o al remito; el (2) toma como pendiente un descuento por
nota de crédito o un precio que se ajustó al facturar. En los pedidos de los últimos 4 meses (7/11/2026) los dos
coincidían salvo en 5.

Cada factura se engancha a su pedido: por el pedido o remito del que sale (informe de facturas, `ApiFacturasDeVenta`),
por su identificación («FC PEDVTASTP-00031277 1»), por el PDV de la descripción («31089», «PDV:36 NOESTRES», «PDV N° 31512
/ OC…»), por los remitos del pedido si el remito no dice el PDV, y una nota que anula otra («NC ANULA FC 2583») va con
esa. **Lo facturado que falta cobrar** sale del informe de saldos, factura por factura, y se pasa a sin IVA con el
neto/total exacto de esa factura (cambia de 1,21 a 1,27 según las percepciones); si la factura es anterior a lo leído,
con el de su pedido, y si no, 1,21.

Los anulados no tienen saldo. Facturado y cobrado queda en 0 («Cobrado» en la vista previa). Los objetivos de venta y
Mercado Libre no cuentan. Cada hora se recalculan los pedidos de los últimos 120 días; a las 7, todos desde 2023. Las
cobranzas sin aplicar (un pago que todavía no se imputó a ninguna factura) son del cliente, no de un pedido. Si un
informe falla, no se manda nada. Es solo lectura: en Finnegans no se escribe.

**Total o parcial** (pedido de Rodrigo del 13/11/2026: que el saldo aclare si ya pagó algo, el anticipo). Lo pagado es lo
**cobrado de sus facturas** («Cobrado», `importe_cobrado`): de cada comprobante del pedido, su neto menos lo que falta
cobrar de él (el saldo del informe, pasado a sin IVA con el total/neto de ese comprobante); las notas de crédito restan.
Lo calcula `scripts/pedidos-totales.mjs` (`cobradoDe`) con los mismos comprobantes y saldos, y el CRM lo guarda como el
por facturar: los pedidos que no vienen en la corrida conservan el último. El porcentaje es sobre lo cobrado más el saldo,
todo sin IVA (`cobroPedido` en `web/src/lib.tsx`; el cronograma usa lo mismo). En la tarjeta del tablero: «Saldo
pendiente $ 3,5 M · total» en rojo si no pagó nada, «· parcial» en ámbar si ya pagó algo (al pasar el mouse, cuánto y qué
porcentaje), «Pagado» en verde si no queda nada. En la vista previa: «$ 1,8 M · parcial: ya pagó $ 1,7 M (49 %)». Menos
del 1 % cuenta como que no pagó nada (redondeos, percepciones). Un pago que todavía no se imputó a ninguna factura
(cobranza sin aplicar) no es de ningún comprobante, así que hasta que se aplica el pedido sigue diciendo «total».

Antes lo pagado era el total del pedido menos el saldo, y si la factura no coincidía con el pedido la diferencia parecía un
pago (aviso de Rodrigo del 20/11/2026: el PDV 31748, de $ 432.361,80, figuraba con «ya pagó $ 75.038 (17 %)» cuando su
factura de FP DEMO, sin IVA, se debía entera: el CRM le había sacado un IVA que no tenía, $ 432.361,80 / 1,21 =
$ 357.323,80). Esa resta queda solo para los pedidos a los que
todavía no les llegó lo cobrado; sin eso ni total del pedido, se muestra solo el saldo.

## Cuando entra el anticipo

Desde el 22/12/2026 (pedido de Ro: el pago tiene que venir de Finnegans). Cuando la lectura de cada hora o «Sincronizar
ahora» traen un cobro, el pedido que está en «$ Pendiente de Anticipo» pasa solo a «Pendiente Boceto Digital»
(`aplicarSaldos` en `src/worker/totales.ts`), con origen «finnegans» en el historial. La comercial lo sigue pasando a «Listo
para producción».

- **Si todos sus productos van sin logo** (Ro, 28/12/2026; [LOGOS.md](LOGOS.md)), no hay boceto que esperar: pasa derecho a «Listo para
  producción» y entra a Producción como si lo hubiera pasado la vendedora. Los servicios no cuentan. Marcarlos después de que pasó a
  «Pendiente Boceto Digital» no lo mueve.
- **Solo si sigue en «$ Pendiente de Anticipo».** En cualquier otra etapa no hace nada: ni avanza ni retrocede.
- Cuenta como pago lo mismo que se ve como «Pagó una parte» o «Pagó»: más del 1 % del total.
- Se mueve cuando lo cobrado **sube**. Si la comercial vuelve el pedido a «$ Pendiente de Anticipo» porque falta más plata,
  queda ahí hasta que entre otro pago.
- Una cobranza sin aplicar a la factura no cuenta, porque Finnegans no dice de qué pedido es.
- Los productos no se escriben: Producción los sigue manejando.

## La orden de compra del cliente (28/12/2026)

El archivo que manda el cliente para confirmar la compra (`src/worker/ocCliente.ts`, tabla `oc_cliente`). No es la OC a
proveedores de cada producto: en pantalla dice siempre «del cliente».

- **Ficha del pedido**: recuadro «Orden de compra del cliente», después de Pago. Se adjunta, se arrastra o se pega; muestra
  número, archivo, quién y cuándo, y en «⋯» se cambia el número, se reemplaza, se descarga o se quita. También en el celular.
- **Vista previa**: renglón «OC del cliente», con lo mismo en chico.
- **Conversación**: cada archivo tiene «Es la orden de compra del cliente». Si por el nombre lo parece y el pedido todavía no
  tiene ninguna, se pregunta debajo del archivo; nunca se marca sola. El marcado lleva la marca verde «Orden de compra».
- El número sale del nombre del archivo si lo trae («OC 4500123.pdf»); se puede corregir (`ocClienteRegla.ts`).
- Un pedido puede tener varias (hasta 10). Se guarda una copia en R2: borrar el mensaje no borra la orden. Quitarla la archiva.
- Un archivo del chat interno no se puede marcar: lo verían todos los que ven el pedido.
- Desde Claude: `pedido_oc_cliente` y `pedido_detalle` (parte `oc_cliente`). Permisos en [PERFILES.md](PERFILES.md).

## Tipo de cliente

Si el cliente era nuevo, recuperado o ya activo cuando compró: [TIPO-DE-CLIENTE.md](TIPO-DE-CLIENTE.md).

## «Sincronizar ahora» un pedido

Desde el 09/12/2026. El saldo, lo cobrado y lo por facturar llegan una vez por hora (lunes a viernes de 9 a 20,
y a las 7 todos los días), así que un pedido que se pagó hace un rato puede seguir diciendo «No pagó nada» en el Cronograma.
El botón **Sincronizar ahora** (la flechita al lado del estado de cada entrega del Cronograma, el recuadro **Pago** de la ficha
del pedido y la fila «Saldo pendiente» de la vista previa) trae de Finnegans **solo ese pedido** en el momento:
`POST /api/records/order/:id/sincronizar` (`src/worker/sincroPedido.ts`). Hace la misma cuenta que la corrida de cada hora,
con las mismas funciones de `scripts/pedidos-totales.mjs`, pero solo con la empresa del pedido y desde 15 días antes del pedido
(como mucho 120 días): saldo, cobrado, por facturar y total sin IVA; además adjunta las facturas con CAE que falten y busca el
remito. Unas 15 a 30 consultas a Finnegans, que cobra por consulta: **un pedido, una vez cada 5 minutos**, y entre todos
**hasta 30 por hora** (tabla `pedido_sincro`, migración 0133). Lo que cambia queda en el historial con origen «finnegans».

- Lo puede tocar cualquiera que vea el pedido y no sea de solo lectura («Solo mira» no lo ve). Ventas, en sus pedidos.
- Si el pedido está en «$ Pendiente de Anticipo» y entró el pago, lo pasa a «Pendiente Boceto Digital» (abajo). No cambia
  nada si la cobranza quedó en Finnegans sin aplicar a la factura.
- En el conector de Claude: `pedido_sincronizar` (con `solo_ver: true`, la última sincronización sin consultar Finnegans).

## Los productos de cada pedido en la lista

Pedido de Rodrigo del 17/11/2026: la lista y el tablero de Pedidos son el pantallazo de la vendedora. Se parecen a
Producción, pero simplificados: lo que ella necesita para saber cómo vienen sus pedidos, qué le toca y qué decirle al
cliente, sin el detalle interno (proveedor, impresor, fechas de ingreso y retiro, quién no tiene nada asignado).

- **Cada producto** con su foto, el nombre con que se vendió (el del renglón del pedido atado al artículo, el mismo de los
  productos del pedido; si no está atado, el de ClickUp), la cantidad, su **estado en palabras de la vendedora** (la
  pastilla de la etapa del pedido que tendría si fuera el único producto: Esperando boceto o confirmación, En producción,
  Listo para entregar, Entregado; «Sin arrancar» si Producción todavía no lo empezó) y **quién lo tiene en Producción**
  (foto y nombre; sin asignar no se dice). No se ven los servicios ni los anulados.
- **La entrega**, como se la dice al cliente: «Pactada vie 20/11» (la de Finnegans) o, si Producción propuso otra,
  «Pactada vie 20/11 → mar 24/11 +4 d». El «+4 d» en ámbar es para avisarle al cliente; en rojo, lo que ya pasó y no
  está listo. La fecha de Producción del pedido es la más lejana entre la del PDV y la de sus productos que faltan. Un
  producto muestra su fecha solo si es otra que la del pedido.
- **Lo que le toca a ella**: en «$ Pendiente de Anticipo», «Te toca: el anticipo»; en «Pendiente Boceto Digital», «Te
  toca: el boceto».
- **Lista**: cada dato en su columna (pedido de Rodrigo del 17/11/2026: «así no se entiende nada»): el estado de cada
  producto en «Etapa del pedido», quién lo tiene en **«Responsable»**, su OC en **«OC»** y su fecha, si es otra que la del
  pedido, en «Producción». La columna «Producción» del pedido junta lo que le toca a la vendedora, cuántos productos
  están listos («1/3 listos») y la entrega. Con los productos abiertos, «Etapa del pedido», «Responsable» y «OC» se ven
  siempre, aunque la vista guardada no las tenga, para que nada se amontone al lado del nombre del producto. «Producción»,
  «Responsable» y «OC» se suman solas una vez en «Todos» y «Míos» de cada navegador; en las vistas guardadas se agregan
  desde «Columnas».
- **Tablero**, como el de Producción: cada tarjeta con sus productos adentro (hasta 4 y «+ N productos más»), con su
  estado y quién lo tiene; arriba, quién tiene el pedido, cuántos están listos, lo que le toca y, si Producción propuso
  otra fecha, «Nueva fecha mar 24/11 +4 d» (la pactada ya está en la tarjeta). Los productos van **al final de la tarjeta**,
  en un solo bloque (pedido del 24/12/2026): «6 productos» con sus fotos (hasta 3 y «+3») y, al expandir, el
  detalle en ese mismo lugar. Con los productos a la vista no van las fotos ni el resumen de ClickUp («2 en el impresor…»).
- **Abrir y cerrar**: la flecha de cada pedido (en la tarjeta, «3 productos» o sus fotos), o «Colapsar productos» / «Expandir
  productos» para todos ([cómo se decide qué dice](BOTONES.md#expandir-y-colapsar-todo)): el tablero queda compacto, sin el detalle por producto, o con el detalle. Por defecto,
  abiertos, salvo los entregados y anulados. Un clic en un producto abre la vista previa del pedido.
- **Dónde queda «expandir o colapsar todos»** (pedido de Rodrigo del 17/11/2026): en una **vista guardada**, es parte de
  la vista, como los filtros o las columnas. Al cambiarlo se prende «Guardar» («Cambios sin guardar en …»), «Descartar»
  lo vuelve atrás y, una vez guardado, la vista lo recuerda en cualquier dispositivo (`productos` en la configuración de
  la vista: `abiertos` o `cerrados`). En **«Todos» y «Míos»** queda en el navegador, como antes; la lista y el tablero,
  cada uno por su lado. Una vista guardada antes de este cambio (sin el dato) sigue a lo del navegador hasta que se la
  guarda. En una vista compartida por otro que no lo tiene guardado, también queda en el navegador. La flecha de cada
  pedido suelto no se guarda: dura mientras se está en la pantalla. Está en `useProductosAbiertos`
  (`PedidosProductos.tsx`), que la lista maneja desde `ObjectIndex.tsx`.
- **Lo entregado de cada producto** según los remitos, en los pedidos con entregas a medias (Entregado parcial, o los
  remitos dicen que falta algo o hay diferencias): «60 de 150 entregadas», «Sin entregar» o «Entregadas ✓», al lado del
  estado. Es la misma cuenta de la tarjeta «Entrega» del pedido (`calcularEntrega` en `remitos.ts`), por el renglón del
  pedido atado a cada artículo; se calcula para hasta 40 pedidos por consulta.
- **Columna «Cobro y papeles»** en la lista: el saldo («Pagado», «Debe $ 1,5 M · parcial»; de Finnegans, sin IVA) y los
  iconitos de factura, remito, bocetos y conversación de la tarjeta del tablero (`adjuntosSql`, con `&adjuntos=1`).
- **Columnas por defecto del perfil Ventas**: Etapa del pedido, Producción, Cobro y papeles, Total y Fecha de creación
  (sin «PDV Finnegans», que ya está en el nombre, ni «Unidad de negocio» ni «Propietario»). Las vendedoras que ya tenían
  sus columnas pasan una sola vez a estas en «Todos» y «Míos» (sin las dos que sobran y con «Cobro y papeles»); lo que
  cambien después queda. Los demás perfiles siguen con las de siempre y suman las nuevas desde «Columnas».
- **Columna «OC»**: en el pedido, todas sus órdenes de compra a proveedores de Finnegans; en cada producto, la suya.
  Un clic abre la OC en Finnegans GO. Se suma sola una vez, después de «Producción», en «Todos» y «Míos». Cómo se leen:
  [PRODUCCION.md](PRODUCCION.md#órdenes-de-compra-oc).
- Un pedido sin PDV en ClickUp muestra sus productos (los renglones del pedido, sin servicios) sin estado.
- Sale de la tabla `produccion` (la sincronización de ClickUp de cada 10 minutos), en una sola consulta para la página o
  el tablero: `GET /api/pedidos/articulos?ids=…` (hasta 500; `src/worker/pedidosprod.ts`, pantalla en
  `web/src/pages/PedidosProductos.tsx`, usada en `ObjectIndex.tsx` y `PropBoard.tsx`). Devuelve solo los pedidos que quien
  pregunta puede ver, así que la vendedora la usa para los suyos. Prueba en `test/produccion.test.mjs`.

## Cada producto del pedido con su artículo de ClickUp

Al leer los productos del pedido de Finnegans, cada renglón se ata a su artículo (subtarea) del PDV en ClickUp: de ahí
salen su estado y quién lo tiene, la subtarea donde va su boceto y, para Producción, su SKU (costo del logo, proveedor por
el SKU, OC). Se ata solo cuando no hay dudas, de lo más seguro a lo menos (`articulosDeRenglones` en `productos.ts`):

1. el código: el «Código:» del artículo o, como la consulta liviana de ClickUp no trae la descripción, el que ya guardó
   Producción (tabla `produccion`);
2. el nombre: la descripción del renglón, o el nombre de la ficha del producto en Finnegans, contra el nombre del artículo
   (aviso de Rodrigo del 17/11/2026, PDV 31544: en los pedidos de Formas Shop el renglón viene sin descripción y no se
   ataba nada, así que el producto no mostraba su OC, el costo del logo ni el proveedor, aunque la foto sí, porque la
   foto se busca por el nombre);
3. la cantidad, si un solo artículo de los que quedan la tiene;
4. si queda un renglón y un artículo, esos.

En cada paso se ata un renglón solo si tiene un único candidato y ese artículo no le sirve a otro renglón (dos con la misma
cantidad, por ejemplo, no se atan por la cantidad).

Los renglones que quedaron sin atar no esperan la relectura de Finnegans (cada 6 horas): se vuelven a atar con lo que ya
está guardado, los artículos que guardó Producción (tabla `produccion`) y las fichas, sin consultar Finnegans ni ClickUp
(`reatarRenglones`; aviso de Rodrigo del 17/11/2026, «siguen con problema»). Pasa al abrir el pedido y en el [mantenimiento](SALUD.md#trabajo-que-se-puede-postergar).
Cada tanda de `reatarPendientes` examina hasta 100 pedidos con renglones sin atar, en orden de ID, e intenta vincular
hasta dos que tengan artículos de Producción disponibles. El máximo es de diez candidatos por turno de diez minutos.
La posición se guarda en `settings.reatar_cursor`. Al terminar la vuelta se vuelve al principio para detectar artículos
que llegaron más tarde. Los casos ambiguos quedan pendientes y dejan avanzar al resto. Si D1 se satura, la tanda se
retoma desde la última posición guardada, respetando los vínculos ya hechos.

### Panel de productos

La ficha, la vista previa y la versión celular comparten el panel de `web/src/pages/ProductosPedido.tsx`.
El primer producto pendiente se abre al entrar. Tocá el nombre para desplegar o plegar cada artículo
por separado. Plegado siguen a la vista el estado, el último boceto, la orden de compra y el aviso de las notas
de Producción. Los entregados siguen al final y muestran la orden de compra y las notas al abrirlos. El total incluye todos los renglones del pedido, incluso
los plegados. Cuando el único subtotal coincide con el total, el importe se muestra una sola vez al pie.

### La OC de cada producto

En «Productos» del pedido, cada producto (no los servicios) muestra su orden de compra de Finnegans como un botón
(«OC 11582 ↗») que abre la OC en Finnegans GO, o «Sin OC» si ninguna OC del pedido tiene ese producto. Se busca por el
código del producto entre los de las OC del pedido (`ordenes_compra`, `ocsDeProducto`), más las que Producción vinculó a mano
([PRODUCCION.md](PRODUCCION.md#vincular-una-oc-a-mano-24122026)), así que no depende de que el
renglón esté atado a su artículo de ClickUp. Pedido de Rodrigo del 17/11/2026. Prueba en `test/produccion.test.mjs`.

## Miniaturas de los productos en la tarjeta

Pedido de Rodrigo del 4/11/2026: en el tablero de pedidos, la tarjeta muestra hasta 3 fotos de los productos del pedido,
una al lado de la otra, y «+X» si tiene más productos; un clic abre la vista previa con la lista. Solo aparece si algún
producto tiene foto (la de su ficha en Finnegans). Los productos de cada pedido se leen de Finnegans (o de los artículos
del PDV de ClickUp) y quedan guardados; `scripts/pedidos-productos.mjs`, en el mismo workflow que los totales, lee de a
tandas (`POST /hooks/productos/pendientes`) los que todavía no se leyeron y, una vez por día, los de los pedidos activos.

### Factura, remito y bocetos en la tarjeta

Pedido de Rodrigo del 6/11/2026: abajo de la tarjeta de cada pedido, tres iconitos que se pintan cuando están: la
factura (de Finnegans), el remito firmado (de ClickUp) y los bocetos, con cuántos de sus productos tienen al menos uno
(«1/5»; en verde cuando están todos, en azul si faltan). Salen de las tablas `files` y `bocetos` en la misma consulta del
tablero (`adjuntosSql` en `productos.ts`).

Como el remito casi siempre lo suben al artículo y no al PDV, el CRM lo buscaba recién al abrir el pedido. Ahora
`scripts/pedidos-productos.mjs` también recorre de fondo los pedidos entregados sin remito (`POST
/hooks/pedidos/remitos/pendientes`, `remitosPendientes` en `clickup.ts`), dentro del tope de consultas a ClickUp; cada
pedido se vuelve a revisar como mucho una vez por semana. Es solo lectura: no escribe nada en ClickUp.

**Qué es remito y qué no** (aviso de Rodrigo del 6/11/2026: algunos «remitos» eran fotos del producto). En ClickUp, además
del remito firmado, suben fotos del producto, capturas y bocetos. El remito se sube con el número del PDV como nombre
(«PDV 31167.jpeg», «PDV 31224 - 1.jpg», «PDV NE 36.jpg», «pdv28888.PNG»; los más viejos, «28924.JPG»), así que solo se
toma como remito el adjunto cuyo nombre es el número de ese PDV (`esRemito` en `clickup.ts`). Lo demás («image.png»,
«Captura de pantalla…», «chomba.jpg», «BOCETO….pdf», los bocetos que adjunta el CRM, o el remito de otro PDV) no se
guarda. `POST /hooks/pedidos/remitos/limpiar` borra del CRM los que se habían guardado antes de esta regla.

### Fotos del registro de cotizaciones del STP

Pedido de Rodrigo del 6/11/2026: las fotos salen también del registro de cotizaciones del STP (`registro_cotizaciones`,
todas las cotizaciones, confirmadas o no, el export que pasó Franco), que trae la imagen que eligió la vendedora para cada
producto. `scripts/stp-imagenes.mjs`, en el mismo workflow, lo baja con el secreto `STPO_TOKEN` (sin él, se saltea) y
manda a `POST /hooks/productos/imagenes` (tabla `stp_imagenes`):

- **Por pedido**: el PDV de Finnegans de la cotización y el SKU → la foto de ese pedido (la variante que se cotizó).
- **Por SKU**: la foto que más se repite en todas las cotizaciones, sin las personalizadas con el logo de un cliente
  (Zecat y Zakeke), para los pedidos que no tienen cotización en el STP.
- **Los productos de la cotización de cada pedido** (`NOMBRE DEL PRODUCTO`, sus `CANTIDAD` y la foto; tabla `stp_items`).
  Aviso de Rodrigo del 7/11/2026: en la tarjeta se veían las fotos y en el panel de la derecha no, porque muchos pedidos
  se cargan en Finnegans con un código genérico («PICPS_GE_6000», con «Vasos», «Naipes»… en la descripción) que no es el
  SKU de la cotización.

Para cada producto del pedido (`fotosDeRenglones` en `productos.ts`): la de su SKU en la cotización (si el SKU es genérico,
solo si la cotización tiene un único producto con él); si no, la de su ficha en Finnegans (no para los genéricos); si no, la
del producto de la cotización con el mismo nombre (las palabras de la descripción, sin colores ni materiales, en singular);
si no, la del único producto de la cotización con su misma cantidad; si no, la del SKU en otras cotizaciones (nunca para los
genéricos, que en cada cotización son otra cosa). Cada producto de la cotización se usa una sola vez; las fotos que no
quedaron en ningún renglón se muestran abajo en el panel, como «fotos de la cotización», si a algún producto le falta foto.
La tarjeta muestra las mismas fotos que el panel (`armarFotos`, con la misma `fotosDeRenglones`): las de sus productos y,
solo si a alguno le falta foto, las de la cotización que no quedaron en ningún producto; si los productos todavía no se
leyeron, las de la cotización. Antes sumaba siempre todas las de la cotización, y en los pedidos donde se cotizaron varias
opciones (aviso de Rodrigo del 7/11/2026: un cuaderno negro y uno gris, y el cliente pidió uno) la tarjeta mostraba más
fotos que productos. Los pedidos de NoEstres no pasan por el STP. Una fila sin foto
borra la que había; `GET /hooks/productos/imagenes` dice qué llegó la última vez.

### Ver la foto grande y cambiarla (28/12/2026)

Tocar la foto de un producto la abre grande encima de la pantalla (`web/src/FotoProducto.tsx`): se cierra con la cruz, Escape o un
clic afuera, y lo de atrás queda como estaba. Quien puede cargarle el logo o el boceto tiene ahí «Cambiar foto» (o «Agregar foto» si
no tiene).

- La foto cargada vale **solo para ese producto en ese pedido**, y se ve igual en el pedido, Producción, Cronograma, Depósito y los
  mails. Le gana a todas las de arriba, que se siguen actualizando abajo sin pisarla. «Volver a la original» borra la cargada.
- Se guarda por artículo de Producción (`produccion_foto`, `guardarFoto` en `produccion.ts`), así dos genéricos con el mismo SKU
  tienen cada uno la suya. Una prenda con talles tiene una sola, en todos sus talles. Si el pedido todavía no tiene PDV, la foto se
  ve grande pero no se cambia.
- Cambiarla no le mueve la foto a los demás productos: `fotosDeRenglones` reparte las de siempre y recién al final pone las cargadas.
- API: `POST` (multipart `foto`, o `base64` con `tipo`, o `url`) y `DELETE /api/records/order/:id/productos/:task/foto`. Desde Claude:
  `producto_foto`. Pruebas en `test/pantalla-foto-producto.test.mjs`.

## Bocetos de producción

Pedido de Rodrigo del 6/11/2026: los bocetos (PDF, o una foto de referencia) que producción le manda a los impresores.
Cada boceto es de un producto del pedido. En una primera etapa producción sigue trabajando en ClickUp.

- En **Productos**, el menú **+ Boceto** permite crear uno nuevo o subir archivos. También se pueden soltar
  sobre el panel. El CRM lee cada PDF y propone el producto a partir del nombre.
- **«Logo» y «Boceto» de cada producto** (23/12/2026) son dos casilleros iguales, siempre a la vista, también con la fila plegada
  o con un solo producto (los entregados, al abrirlos; los servicios no llevan). Punteado con «+» si falta; con la miniatura, un
  check y el estado escrito si ya está («En curvas», «Aprobado»); en ámbar y con un aviso si hay que revisarlo («Para aprobar»,
  «Sin curvas», «No vectorial»). Todo lo que se puede hacer va en el menú del casillero, no en botones sueltos al lado. El de
  «Boceto» trae cada versión (el visor deja aprobarla, cambiarla o quitarla), **Modificar boceto** (abre la última en el Boceteador y guarda
  una versión nueva; solo técnicos en PDF, no fotos ni referencias), descargar la última, **Nuevo boceto**, que abre el
  Boceteador con ese producto ya elegido, y subir otro. «Solo mira» ve lo que hay, sin agregar. La marca al lado del estado no
  repite lo que dice el casillero. Las miniaturas de PDF se bajan recién cuando están por verse (`web/src/miniatura.ts`).
  Si dos productos comparten un SKU genérico, el boceto es del que tiene ese nombre (`bocetosPorProducto`, `bocetoRegla.ts`).
- **Mientras sube** (aviso de Rodrigo del 13/11/2026: parecía que no hacía nada hasta el «subido»): arriba del recuadro y en
  el renglón del producto se ve qué está haciendo, con una barrita: «Leyendo…» (el PDF, para proponer el producto),
  «Subiendo… 45 %» y «Guardando en Drive…» (lo que más tarda); con varios, «1 de 3». **Al terminar se abre solo el visor**
  con el boceto recién subido para revisar que esté bien; si fueron varios, se pasa de uno a otro con ‹ ›.
  Escape cierra el visor y deja abierta la vista previa del pedido.
- **El «3/5» de la tarjeta del tablero** se actualiza en cuanto se sube, aprueba, cambia o quita un boceto desde la vista
  previa (antes quedaba el número viejo hasta recargar la página).
- **Referencia o técnico**: una foto o un boceto rápido para avanzar, o el técnico final con medidas. Cada producto puede
  tener varias versiones (v1, v2…).
- **Todo boceto que se carga arranca aprobado** (Ro, 23/12/2026: «siempre el boceto arranca aprobado»), venga de donde venga. Si está
  mal, se pasa a **«Para aprobar»**: Producción desde la marca del boceto en su tabla, o cualquiera que edite el pedido desde el
  visor. Para el producto vale el último cargado: al subir el corregido, vuelve a aprobado solo.
- **Al cargar uno en un pedido** (o volver a aprobarlo), con la réplica a ClickUp prendida, el CRM lo adjunta en ClickUp a la subtarea del artículo de ese producto (por código del
  producto o, si no, por nombre; si el PDV no tiene ese artículo, al PDV). Si el PDV todavía no existe, se adjunta cuando
  aparece. Corre con la cola de salida a ClickUp (`clickup_salida`, acción `adjuntar_boceto`).
- **En el negocio**, antes de que exista el pedido: recuadro «Bocetos» con el nombre del producto (lo propone leyendo el PDF).
  Cuando llega el pedido de la misma empresa, en sus productos aparecen «Bocetos de negocios de esta empresa» para usarlos.
- **Dónde se guardan**: en una unidad compartida de Google Drive de Formas (Configuración → Integraciones → Bocetos en Drive),
  con una carpeta por empresa y, adentro, una por pedido («PDV 31277») o negocio. Entra la cuenta de servicio como el
  usuario elegido; necesita el permiso `https://www.googleapis.com/auth/drive` en la delegación de todo el dominio. En el CRM
  se ven aunque no se tenga acceso a la unidad (el CRM los trae de Drive). Quitar un boceto lo saca del CRM; el archivo queda
  en Drive.

### Mandar los bocetos al cliente (Ro, 24/12/2026)

«Pensemos en mandarle los bocetos adjuntos en un mail, también a los clientes». `src/worker/bocetosCliente.ts`,
`web/src/pages/BocetosCliente.tsx`; en Beta (`bocetos-cliente`).

- **«Mandar al cliente»**, arriba de los productos del pedido y de los bocetos del negocio (y en el menú de cada boceto): abre el mail
  con todo cargado. Va la última versión de cada producto, adjunta y con su imagen, desde la casilla de quien lo manda. Nada sale solo.
- **A quién**: se propone el último al que se le mandó o el contacto del pedido o de su negocio. Los demás de la empresa se ofrecen, sin
  elegir ninguno. Al salir, la persona queda en el pedido; si es nueva, como contacto de la empresa. Avisa si el mail no es del dominio.
- **Mientras no contesta**, el boceto figura «Esperando al cliente» en el pedido y en Producción, que pregunta antes de imprimir y no
  bloquea. Lo que no se manda, o se manda sin «Necesito que los apruebe», sigue aprobado.
- **«Qué contestó»**: el cliente contesta el mail. La ventana muestra lo que escribió (lo trae Gmail, por el hilo) y la comercial marca cada
  producto: aprobado, pide cambios (con cuáles) o no contestó. Queda qué versión, quién lo anotó y cuándo.
- **Con cambios**, pasa a «Para aprobar». La versión corregida de algo que ya se mandó no nace aprobada: dice «Falta mandarlo».
- El mismo mail no sale dos veces. Si Gmail no confirma, lo avisa y no insiste. A una casilla de Formas sale como prueba y no cambia nada.
- Tablas `boceto_envios` y `boceto_envio_items`, y `bocetos.cliente` (migración 0226). Conector: `bocetos_cliente`,
  `bocetos_cliente_mandar`, `bocetos_cliente_respuesta` y `bocetos_esperando`. Pruebas: `test/bocetos-cliente.test.mjs` y
  `test/pantalla-bocetos-cliente.test.mjs`.

### El Boceteador adentro del Hub (Ro, 21/12/2026)

- **«Nuevo boceto»** (en «Productos» del pedido y en «Bocetos» del negocio) abre el Boceteador con el PDV, el cliente, el
  ejecutivo, el producto y la cantidad ya puestos. Al guardar, el PDF queda en el pedido, aprobado.
- **Qué se carga solo en uno nuevo** (Ro, 23/12/2026). Al elegir el «Producto del pedido» (con uno solo ya viene elegido) se trae de
  formas.shop por su código exacto: nombre, color, material, medidas, todas las fotos de ese color y, si el proveedor las tiene, el área de
  impresión y una técnica sugerida. Del pedido: PDV, cliente, ejecutivo, cantidad y fecha. El logo elegido para ese producto entra
  solo; los demás de la empresa se ofrecen en «Logo del cliente», sin aplicarse (la regla de `docs/LOGOS.md`). A mano: la
  posición, los colores de impresión y las observaciones del logo, y confirmar técnica, lugar y tamaño.
- **Si el código no está en formas.shop** (un genérico, uno muy nuevo): van el nombre y la foto del pedido, lo dice, y ofrece los del
  mismo modelo sin elegir ninguno. Se puede cambiar por otro con el buscador. Lo escrito a mano no se pisa al cambiar de producto.
- **Dos renglones con el mismo código** y distinto nombre (genéricos) son dos opciones, cada una con su cantidad (`opcionesDeBoceto`).
- **El editor** («Creá el boceto» o «Editar el boceto») ocupa el cuadro entero, que crece a toda la pantalla. «Volver a la ficha» o Escape
  no pierden lo hecho; si no se aplicó a la ficha, lo avisa ahí y al guardar.
- **«Repetir con cambios»** (en «Usados antes» de la conversación, al elegir un boceto en PDF): el logo, la medida y el boceto
  quedan igual. El PDV sale del pedido y se cambian la cantidad y las observaciones del producto y del logo, viendo la ficha al
  lado. Si cambió otra cosa, «abrir el Boceteador» sigue ahí con lo ya escrito.
- **«Modificar»**, en el visor de un boceto técnico y en el menú del casillero «Boceto» de cada producto del pedido, lo abre entero en el Boceteador. Queda una versión nueva.
- **Las fotos al modificar** (Ro, 24/12/2026): al modificar o repetir con el Boceteador entero, el editor vuelve a traer todas las fotos del
  producto en formas.shop (por su código), con la que tiene el boceto marcada. No cambia nada solo; al tocar otra, el logo sigue con su
  medida. Si el código no está en el catálogo del Boceteador, el boceto sigue con su foto y lo dice (mensaje `hub-fotos`).
- **La nota**: el repetido dice de cuál sale y qué cambió («Repite el de PDV 90210. Cambia: cantidad 100 → 250…»), para quien lo
  mira. Queda aprobado, como todos.
- **Bocetos de antes**: los que se hicieron acá guardan sus datos en un `.json` al lado del PDF en Drive (`bocetos.datos_drive_id`,
  migración 0204). Los subidos se leen de su PDF; uno en curvas, con dos medidas en una hoja, con lista de nombres o con otro
  diseño no se puede leer: lo dice y se usa tal cual o se hace una vez con «Nuevo boceto». Las imágenes no se repiten.
- **Cómo está hecho**: el Boceteador es otra página (repo `boceteador-de-logos`, se publica sola) dentro de un iframe, y se
  hablan con mensajes (`web/src/pages/Boceteador.tsx`; el protocolo está comentado en `generador-bocetos.html`). El PDF se arma en
  el navegador. `src/worker/boceteador.ts` da los datos con que se abre.
- **Desde Claude**: `boceto_preparar` devuelve el link que abre esta pantalla cargada (`/orders/12?boceteador=1&repetir=boceto:34`).
  No lo guarda: el PDF lo dibuja el navegador y alguien lo tiene que mirar.

API: `GET /records/:type/:id/boceteador`, `GET /bocetos/:id/datos`, `POST /records/:type/:id/bocetos` con `datos`, `nota` y `repite`.
Pruebas: `test/boceteador.test.mjs` y `test/pantalla-boceteador.test.mjs`.

## Migración desde HubSpot

Si ClickUp creó un pedido antes de la migración, al migrar se combina con el de HubSpot por número de PDV: queda el de
HubSpot (por sus asociaciones) con lo que sabe ClickUp (estado, detalle, factura y remito).

## Configuración

En GitHub, repositorio `formas-crm` → Settings → Secrets and variables → Actions:

| Secreto o variable | Para qué | De dónde |
|---|---|---|
| `CLICKUP_TOKEN` (secreto) | Leer la lista PEC | El mismo del tablero de Formas Shop |
| `FINNEGANS_CLIENT_ID`, `FINNEGANS_CLIENT_SECRET` (secretos; también sirven con los nombres `FIN_CLIENT_ID` y `FIN_SECRET`) | Leer facturas y clientes | Los mismos del tablero de Formas Shop |
| `CRM_TOKEN` (secreto) | Que la tarea de los PDF suba al CRM | Un token de un administrador (Configuración → Integraciones → Tokens, tipo «API») |
| `FINNEGANS_GO_USUARIO`, `FINNEGANS_GO_PASSWORD`, `FINNEGANS_GO_ESPACIO_DE_TRABAJO` (secretos) | Bajar el PDF de Finnegans GO | El usuario de GO que ya usa la facturación |
| `CRM_URL` (variable) | Dónde está el CRM | `https://formas-crm.rodrigo-mateus.workers.dev` |

Los tres primeros los carga en el CRM el despliegue («Probar y publicar»): después de agregarlos, correrlo de nuevo
(Actions → Probar y publicar → Run workflow). El estado de cada conexión, la última corrida y los errores se ven en
Configuración → Integraciones → «Pedidos: ClickUp y Finnegans», con botones para correrlas en el momento.

## Límites conocidos

- **Tope de consultas por corrida.** En el plan gratuito de Cloudflare, cada corrida puede hacer como mucho 50 consultas a
  otros servicios; si se pasa, Cloudflare la corta («Too many subrequests»). Por eso ClickUp y Finnegans van en turnos
  distintos y cada corrida frena a las 45 consultas (`src/worker/budget.ts`): los PDV que faltan quedan anotados y siguen
  en la próxima. La primera carga (unos cientos de PDV) tarda algunas horas en completarse; después, cada corrida trae
  solo lo que cambió. Con el plan pago de Workers el tope es mucho más alto: se puede subir con la variable `SUBREQUESTS`
  en `wrangler.jsonc`. Si se activa la sincronización de Gmail, también consume de ese tope.

- Las facturas de FP DEMO (algunos pedidos de NoEstres) no tienen CAE, así que no se adjuntan.
- Los remitos se traen de ClickUp cada vez que se abren (son fotos de hasta 3 MB y ClickUp da links que vencen).
- El PDF de la factura depende de la sesión de Finnegans GO: si cambia la pantalla de inicio de sesión o la dirección de
  Teamplace, el workflow falla y avisa por mail de GitHub; la factura sigue en el pedido con su número y CAE.

## Negocio, pedido y Finnegans

Pedido de Rodrigo del 13/11/2026. El circuito: la oportunidad se trabaja en el negocio; cuando se confirma, el pedido se
carga desde el cotizador, queda en Finnegans y de Finnegans va a ClickUp. Finnegans se mantiene; ClickUp, en algún
momento, se saca. El objetivo: que el negocio quede relacionado con su pedido y que el pedido sea lo que se cargó en
Finnegans.

### El pedido entra desde Finnegans, sin esperar a ClickUp

- El informe de pedidos de venta por producto que ya se baja cada hora para los totales (`scripts/pedidos-totales.mjs`)
  trae los pedidos nuevos. Con los de los últimos 15 días de Formas Publicitarias (sin anulados, Mercado Libre,
  MarketShell ni objetivos de venta) el CRM da de alta los que no tiene: nombre, N° de PDV, pedido de Finnegans, unidad
  de negocio (por el tipo de documento: `PEDVTASTP` Formas Shop, `PEDVTAFP` Corporate, `PEDVTANE` No Estrés), fecha de
  entrega, si es evento, vendedora, razón social y CUIT. **No suma ninguna consulta a Finnegans**
  (`src/worker/pedidosfin.ts`, `aplicarPedidos`; llega por `POST /hooks/pedidos/totales` en `pedidos`).
- **No se duplica con ClickUp.** La llave es el pedido de Finnegans («PEDVTASTP - 31277») o, si el pedido todavía no lo
  tiene, el número de PDV en la misma unidad. El que llega primero lo crea; el otro lo completa: la sincronización de
  ClickUp busca por número de PDV y le suma el link del PDV y el estado de producción; el informe de Finnegans le suma el
  pedido de Finnegans, la unidad y la razón social. El mismo número en otra unidad es otro pedido.
- **Control de repetidos:** `GET /api/integrations/pedidos` trae en `finnegans.duplicados` los pedidos con el mismo
  pedido de Finnegans o el mismo número en la misma unidad (no debería haber; si aparece alguno, se combinan). El script
  informa cuántos hay en cada corrida.
- **Aviso de Finnegans (webhook).** En Finnegans hay un proceso de tipo Transacción en modo Webhook,
  `FORMAS_HUB_PEDIDOS`, para los pedidos de venta de Shop, Corporate y No Estrés (`PEDVTASTP`, `PEDVTAFP`, `PEDVTANE`),
  que llama al CRM cuando se crea o se anula uno; avisa también cuando el pedido se carga por API, como hace el cotizador
  (probado el 13/11/2026). `POST /api/integrations/finnegans/webhook` (administrador) da la dirección, con su llave:
  `/hooks/finnegans/<llave>`. El aviso trae el tipo de documento, la identificación externa del pedido y el evento; con
  eso el CRM lee el pedido de Finnegans (tres consultas) y, si es de Formas Publicitarias o de FP DEMO y no lo tiene, lo da de alta
  en el momento. Si el pedido se anula, pasa a «Anulado». El registro de entradas guarda cada aviso sin los tokens que
  manda Finnegans. Se prende y se apaga en Finnegans (`PATCH custom/BProc/FORMAS_HUB_PEDIDOS/config`
  con `{"activo": true}`).
- **Anulados** (`src/worker/anuladosFin.ts`, pedido de Rodrigo del 21/12/2026). Un pedido que se anula en Finnegans se anula
  en el Hub en el momento, con el aviso de Finnegans: el pedido, su PDV y sus artículos no entregados, como cuando lo anula un
  administrador a mano. Se avisa (`pdv_anulado_fin`, campanita y mail) al comercial, a quien lo tiene en Producción y, si
  tenía entrega, a Logística, con la OC para frenar al proveedor. Producción no lo revive: con el pedido anulado no se cambia
  el estado de sus artículos. Un administrador lo desanula cambiando la etapa del pedido, y sus artículos vuelven a como estaban.
  - *Respaldo.* Los anulados **no salen en los informes** de Finnegans (no salen como «Anulada»: no están). La corrida de cada
    hora, «Traer pedidos nuevos» y «Sincronizar ahora» consultan los del Hub sin entregar que no vinieron en el informe (hasta 8
    por corrida, cada uno una vez por día) y anulan solo si Finnegans devuelve el documento con su número y sin renglones ni conceptos.
    Un error no anula nada (un 404, solo con los controles de abajo), y si faltan más de 40 de golpe se toma como un informe cortado. Lo que un administrador
    desanuló en el Hub no se vuelve a anular solo.
  - *Eliminados* (`src/worker/eliminadosFin.ts`, 28/12/2026). Eliminar no es anular: Finnegans **borra** el pedido, contesta 404 y no
    lo informa más. Como hay pedidos activos que también dan 404, se anula solo si: Finnegans lo había informado antes y ahora no
    está en el informe; da 404 con las dos formas de su número en dos corridas separadas por 30 minutos o más; la mayoría de los
    pedidos de sus mismos días sí está en el informe; y no son más de 3 a la vez. Tarda entre una y dos horas en horario de
    trabajo. Lo que no se pudo confirmar en un día sale en Salud del Hub (`pedido_eliminado`). Se guarda en `pedidos_eliminados`.
  - *Eliminado y cargado de nuevo.* Si hay otro pedido del mismo CUIT, unidad e importe, con número mayor y sin arrancar en
    Producción, no se anula solo: se avisa (`pdv_recarga_fin`, a los mismos que una anulación) y la ficha de los dos muestra el
    cartel. **Pasar todo al nuevo** lleva Producción, OC, conversación, archivos y negocio al nuevo, que conserva su número, fechas,
    importes y productos de Finnegans; es una combinación y no se deshace. **Son distintos** anula solo el eliminado. Si lo cargan
    hasta 30 días después de anulado, se ofrece igual. Con factura o facturación en curso no se pasa: se revisa a mano.
  - Al eliminar un pedido, Finnegans deja sus OC **sin pedido**. El Hub las conserva, y dice a cuáles hay que cargarles allá el nuevo.
  - Lo resuelven Producción y administradores; los demás perfiles que ven el pedido, solo leen el cartel. En el conector:
    `pedidos_eliminados` y `pedido_eliminado_resolver`.
  - Las OC anuladas tampoco salen en su informe: se controlan igual y dejan de verse en el pedido.
  - Prueba: `test/anulados-finnegans.test.mjs`.
- **Anulado a mano en el CRM** (pedido de Rodrigo del 20/11/2026; solo administración puede). Antes de anular, la
  pantalla pide confirmación con lo que va a pasar («En ClickUp también se anula el PDV y 4 artículos…»): el servidor
  contesta 409 con `confirmar: 'anular'` y la pantalla (`http` en `web/src/lib.tsx`) pregunta y repite con
  `x-confirmar: anular`, en la ficha, el tablero, la lista y las acciones masivas; Claude y la API no preguntan. Con eso
  queda en la cola (`clickup_salida`, acción `anular`) y en ClickUp se anulan los artículos que no se entregaron (ni en
  parte) y el PDV (`anularEnClickup` en `clickup.ts`); queda en la conversación del pedido a nombre de quien anuló.
  Volver el pedido a otra etapa (`desanular`) deja cada tarea como estaba, si nadie la movió después. Mientras la
  anulación está por salir, la sincronización no le cambia la etapa al pedido. **En Finnegans hay que anularlo a mano**:
  la API de Finnegans no tiene «anular» para el pedido de venta (solo `DELETE pedidoVenta/{codigo}`, «Elimina la
  entidad», sin probar). Prueba: `test/pedidos.test.mjs`.
- **FP DEMO.** Es la empresa de Finnegans (código `7`) donde se factura lo que no lleva IVA: el mismo negocio que Formas
  Publicitarias (Rodrigo, 20/11/2026: «fp demo y formas es lo mismo, solo cambia que en demo va lo que no lleva IVA»).
  Comparte la numeración de pedidos y de facturas: desde 2023 ningún número se repite entre las dos (revisado en
  Finnegans el 20/11/2026: 3.449 pedidos de Formas, 332 de FP DEMO, 0 en las dos). Sus pedidos entran como los de Formas,
  con la unidad de su tipo de documento, y sus totales, facturas, saldos y cobros van al mismo pedido. Sus facturas van
  sin IVA (el saldo no se divide por 1,21) y no tienen CAE, así que no se adjuntan.
  Del 13 al 20/11/2026 entraron aparte, como si fueran de prueba (unidad «FP DEMO», «DEMO» en el nombre y el pedido de
  Finnegans como «DEMO PEDVTASTP - 31748»). Esa forma se sigue reconociendo como el mismo pedido (`llavePedido` en
  `pedidosfin.ts`): si el pedido ya tiene su registro de ClickUp, los dos salen en la lista de repetidos para combinarlos;
  si no, cuando llega del informe de cada hora pasa a ser un pedido normal de su unidad. Prueba:
  `test/negocio-pedido.test.mjs`.

### El N° de PDV en el negocio

- Al pasar un negocio a **«Pasos operativos»** (Formas Shop, No Estrés) o a **«Cierre Ganado»** (Corporate), el CRM
  pregunta el **N° de PDV**. Es opcional: se puede seguir sin cargarlo. Es una pregunta de etapa (`stages.config.ask_props`),
  que se elige en Configuración → Pipelines, columna «Pregunta (opcional)».
- Con el número, el pedido queda asociado al negocio: en el momento si ya está en el CRM, o cuando llega. El monto del
  negocio pasa a ser el total de sus pedidos (`montos.ts`). Si ese PDV ya está en otro negocio, rebota sin cambiar nada.
- **Sin número**, un pedido nuevo se asocia solo cuando no hay dudas: su empresa tiene un único negocio de esa unidad
  esperando pedido (en una etapa que pregunta el PDV, o ganado), sin pedidos y movido en los últimos 90 días. Si no, queda
  con el filtro «Sin negocio» de la lista de pedidos. Cada hora se vuelve a intentar con los pedidos de los últimos 30 días.
- `src/worker/vinculos.ts`.

### Razón social y empresa

Una empresa del CRM puede facturar con varias razones sociales (cada una con su CUIT); cada CUIT es de una sola empresa
(tabla `razones_sociales`; las empresas con CUIT cargado arrancan con esa). El pedido guarda la razón social y el CUIT
que trae de Finnegans, y su empresa se decide así (`src/worker/razones.ts`):

1. **Si el negocio ya tiene una empresa, queda esa**, aunque el pedido venga con otra razón social: esa razón social pasa
   a ser una de las de esa empresa.
2. Si no, la empresa que el pedido ya tiene o la que ya tiene ese CUIT; queda también en el negocio.
3. **Si nadie tiene ese CUIT, no se adivina:** el pedido y su negocio muestran la razón social como empresa sugerida
   («Sin empresa»), para crear la empresa con ese nombre, asignarla a una que ya está (la razón social se suma a las
   suyas) o crear una empresa con otro nombre, la marca, que factura con esa razón social. La empresa queda en el pedido
   y en el negocio.

La ficha de la empresa muestra sus razones sociales. Al combinar dos empresas, pasan a la que queda.

### Cuánto se consulta a Finnegans

Finnegans cobra por cantidad de consultas (paquete mensual por escala, todo el espacio de trabajo junto).

- **Facturas.** Antes el CRM recorría los pedidos abiertos cada media hora, una consulta por pedido (40 por corrida, unas
  58.000 por mes). Ahora el informe de cada hora avisa qué pedidos tienen una factura nueva con CAE (tabla
  `facturas_pendientes`) y se consultan solo esos: una o dos consultas por factura. El recorrido completo queda de 3 a 4
  de la mañana, como red, y en el botón «Sincronizar» de Configuración.
- **El script de cada hora** informa al final cuántas consultas hizo («Consultas a Finnegans en esta corrida»).
