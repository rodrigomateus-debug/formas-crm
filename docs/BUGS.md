# Registro de bugs: qué se rompió, por qué y qué cuidar

Para leer **antes de tocar código**, sea quien sea (Claude, Codex o una persona). No es la lista de todos los arreglos:
son las **causas que se pueden repetir**, con el PR que las arregló y la prueba que las cuida. El detalle de cada módulo
sigue en su documento; acá va el link.

**Cómo se usa**

1. Antes de cambiar algo, leé las reglas cortas de abajo y las entradas de lo que vas a tocar.
2. Si arreglás un bug, el **mismo PR** suma su entrada. Si la causa ya está, se completa esa entrada (y se revisa por qué
   la prueba no lo agarró), no se escribe otra.
3. Si una entrada deja de valer porque el código cambió, se corrige o se saca en ese PR.

**El repositorio es público**: sin nombres de clientes, personas ni números de pedidos reales. Una falla de seguridad que
todavía no está arreglada en producción no se escribe acá, ni en un PR, ni en un issue.

## Reglas cortas

| Si vas a… | Cuidá que… | Entrada |
| --- | --- | --- |
| Escribir o cambiar una consulta | Vaya por índice (`EXPLAIN QUERY PLAN`), sin `OR` dentro de una subconsulta por fila | [1](#1-una-consulta-lenta-frena-todo-el-hub) |
| Buscar por texto | Uses `like.ts` y la columna `busqueda` | [2](#2-buscar-texto-tildes-y-patrones-largos) |
| Pasar una lista de valores a una consulta | Vaya entera en un parámetro, con `json_each(?)` | [15](#15-d1-acepta-hasta-100-parámetros-por-consulta) |
| Hacer algo en varios pasos en una tarea programada | Se pueda cortar en cualquier paso sin quedar a medias ni en silencio | [3](#3-una-tarea-se-corta-a-la-mitad-y-no-queda-rastro) |
| Reintentar algo | Las lecturas se repitan solas; los cambios, solo con clave única | [4](#4-base-ocupada-qué-se-reintenta-y-qué-no) |
| Sincronizar o recalcular | Toques solo lo que cambió, de a poco y sin superponerte | [5](#5-recalcular-o-sincronizar-de-más) |
| Leer algo de Finnegans | No supongas: «no vino» no es «se anuló», la hora no es real y hay más de una empresa | [6](#6-finnegans-lo-que-parece-y-no-es) |
| Copiar datos de un lado a otro | Haya una sola fuente y la copia se entere de los cambios | [7](#7-la-copia-que-quedó-vieja) |
| Traer datos de otro sistema | No pises lo que alguien ya cambió en el Hub | [8](#8-sincronizar-pisó-lo-que-se-cargó-en-el-hub) |
| Agregar una tabla atada a una ficha | Esté en `src/worker/combinar.ts`, para que al combinar pase al que queda | [9](#9-combinar-registros-deja-cosas-atadas-al-archivado) |
| Filtrar o cortar una lista | Lo que queda afuera se vea en algún lado y el orden sea estable | [10](#10-registros-que-desaparecen-de-una-lista) |
| Apagar una tarea o una integración | Lo que colgaba de ella y sigue haciendo falta pase a otro lado | [17](#17-apagar-una-integración-apagó-otra-cosa) |
| Usar los filtros de una vista guardada | Los saques con `gruposDeVista`, que entiende las vistas viejas | [19](#19-una-vista-guardada-antes-de-un-cambio-pierde-un-filtro) |
| Agregar un campo de monto | Uses `InputNumero`, no `type="number"` | [11](#11-montos-el-punto-de-miles) |
| Mostrar algo que llega del servidor | Una respuesta vieja no pise a la nueva y el error se pueda reintentar | [12](#12-la-pantalla-muestra-algo-viejo-o-pierde-lo-escrito) |
| Agregar un calendario, menú o modal | Flote arriba de los modales y entre en el celular | [13](#13-flotantes-tapados-y-pantallas-corridas) |
| Bajar una parte de la pantalla aparte (`lazy`) | Uses `importarConRecarga` | [14](#14-publicar-pantallas-abiertas-y-migraciones) |
| Sumar una migración | Sea compatible con el código anterior y no repita número con otro PR abierto | [14](#14-publicar-pantallas-abiertas-y-migraciones) |
| Contar lo que hace la gente desde afuera | Descartes a los programas por cómo actúan, no solo por cómo se presentan | [18](#18-un-robot-que-parece-una-persona) |
| Agregar un aviso de Salud del Hub | Compares contra la hora en que se midió y sepas cada cuánto tiene que pasar | [20](#20-un-aviso-que-suena-todos-los-días) |
| Dibujar una marca, un ícono o un color | Salga de la empresa (`src/empresa.ts`, `web/temas/`, `LogoCarga.tsx`), no fijo en la pantalla | [21](#21-un-hub-con-la-marca-del-otro) |
| Escribir una prueba | Los números de PDV salgan de un rango que no use otra; las fechas «hace N horas» valgan a cualquier hora; el SQL vaya por `test/enLaBase.mjs` | [16](#16-pruebas-que-fallan-al-azar) |
| Imprimir algo en un papel que no es A4 | Haya una prueba para medir: el papel lo decide el driver, no la página | [23](#23-el-rótulo-salía-achicado-o-cortado) |
| Dividir algo que después se puede borrar | Lo que llevaba la parte borrada vuelva a la otra: la suma no puede cambiar | [24](#24-al-borrar-una-entrega-dividida-se-perdía-la-cantidad) |
| Guardar solo mientras se escribe | Una respuesta vieja no pise lo escrito y los guardados vayan de a uno | [25](#25-los-bultos-parpadeaban-al-escribir-y-borrar) |
| Sumar o listar artículos de Producción | Un artículo desglosado y sus piezas no se cuenten los dos (`src/worker/kits.ts`) | [26](#26-el-artículo-desglosado-se-contaba-dos-veces) |
| Armar una redirección con algo que mandó el usuario | Sea una ruta interna: no alcanza con que empiece con barra, validá el destino | [22](#22-la-vuelta-del-login-tiene-que-ser-una-ruta-interna) |
| Usar un modelo de IA | Sea `MODELO` o `MODELO_RESUMEN`, que se controlan todos los días | [27](#27-un-modelo-de-ia-que-el-proveedor-dio-de-baja) |
| Usar lo que pide un cliente en el rótulo | Pase por `vigentes`, que mira la dirección de la entrega | [28](#28-lo-que-pide-un-lugar-se-tomaba-en-todos-los-pedidos) |
| Sumar números por día de otro sistema | No cuenten personas: la misma aparece en varios días. Pedí el período entero | [29](#29-personas-contadas-una-vez-por-día) |
| Mostrar un dato que puede faltar | La lista sirva sin él: lo que no lo tiene va aparte o resumido, no como «Sin dato» repetido | [30](#30-nueve-renglones-de-lo-recomendó-sin-dato) |
| Reconocer algo por cómo empieza su id | Los id al azar no puedan empezar igual | [31](#31-una-entrega-nueva-del-rotulador-aparecía-cerrada) |
| Traer opciones de otro sistema | La etiqueta diga lo mismo que el valor guardado, y qué campos se copian solos | [32](#32-clientes-de-la-ejecutiva-contados-como-referidos) |
| Cambiar bultos | Un total suelto no reemplace el detalle ni se use para rotular dos destinos | [33](#33-el-total-borraba-el-detalle-de-bultos-y-se-perdía-el-reparto) |
| Calcular algo sobre todos los pedidos | Valga para los que no tienen empresa ni CUIT: «no encontré nada» no es «no hay» | [34](#34-clientes-de-siempre-marcados-como-nuevos) |

## Base de datos (D1)

### 1. Una consulta lenta frena todo el Hub

- **Qué pasó.** Una pantalla tardaba 20 o 30 segundos, y mientras tanto fallaban **otras** que no tenían nada que ver.
- **Por qué.** D1 atiende una consulta por vez. Las que más frenaron tenían una de estas dos formas:
  - Un `OR` dentro de una subconsulta que corre por cada fila: SQLite deja el índice y recorre la tabla entera cada vez
    (mail de cada proveedor, «con negocio abierto» en los segmentos).
  - Un índice poco selectivo que le gana al bueno: buscaba los artículos de un pedido o de un PDV por `es_pdv`, que es
    igual en casi todos.
  - Un `JOIN` que arranca por la tabla grande: para llegar a los pocos mensajes internos o a los negocios de una empresa,
    recorría miles de fichas (o todas las tareas del Hub, para la próxima actividad de las tarjetas del tablero). O una comparación que el índice no cubre (`COLLATE NOCASE`, `LIKE 'algo:%'`).
- **Cómo se arregló.** El `OR` pasó a ser dos búsquedas (`UNION ALL` o dos `EXISTS`), cada una por su índice, con
  `CROSS JOIN` cuando hace falta fijar el orden. Para Producción, índices que empiezan por lo que se busca
  (`(pdv_task, es_pdv, estado)`, `(record_id, es_pdv)`). PRs #436, #443, #461, #468, #477, #504 y #506.
  Con `email = ?` y tipo de ficha en el mismo filtro, SQLite elige el índice por tipo y lee todos los contactos: hay que
  nombrar el bueno (`INDEXED BY records_email`). Y una fecha dentro de `COALESCE(CASE …)` no usa el índice de esa fecha:
  si el tipo ya se sabe, va la columna sola (`src/worker/actividadColumnas.ts`).
  Tampoco usa el índice del mail una comparación con `lower(trim(email))`: necesita uno sobre esa misma expresión (0229).
  Lo mismo con una lista de ids: `id IN (SELECT value FROM json_each(?)) AND object_type = 'order'` va por el índice del tipo y
  lee todos los pedidos para revisar cinco. Se escribe `+object_type = 'order'`, o se arranca por la lista
  (`FROM json_each(?) j CROSS JOIN records r ON r.id = j.value`), sobre todo si después va `visibleSql` (30/12/2026).
  Una columna calculada con una subconsulta (los vínculos de cada actividad) se arma también para filas que el `LIMIT` deja
  afuera: primero se eligen los ids con el orden y el límite, y después se lee el resto (`paginaSql`, `activities.ts`). Y
  «mías `OR` en las que colaboro» recorría todas las tareas: van como `UNION` de ids, cada parte por su índice (31/12/2026).
- **Qué cuidar.**
  - Mirá el plan de cada consulta nueva sobre tablas que crecen. Que ande rápido en local no dice nada: la base local está vacía.
  - La pantalla que da el error puede ser la víctima. Buscá qué corría antes o a la par
    ([SALUD.md](SALUD.md#cómo-investigar-un-aviso-que-aparece-en-varias-pantallas)).
  - Un índice nuevo puede empeorar otras consultas: uno por tipo, archivado y fecha le ganaba al del comercial y al del mail. Compará el
    plan de las demás consultas antes y después; que sea parcial (`WHERE archived = 0`) suele alcanzar.
  - `indices-regla` no ve las consultas armadas con `${}` ni un índice mal elegido: esas necesitan su propia prueba.
- **Pruebas.** `test/indices-regla.test.mjs`, `test/proveedores-mail-consulta.test.mjs`, `test/segmento-negocio-abierto.test.mjs` (que el
  resultado no cambie), `test/tareas-auto-consulta.test.mjs`, `test/opciones-indice.test.mjs`, `test/produccion-indice-pdv.test.mjs`, `test/produccion-indice-pedido.test.mjs`,
  `test/consultas-guardia-indice.test.mjs`, `test/actividades-pagina.test.mjs`.

### 2. Buscar texto: tildes y patrones largos

- **Qué pasó.** «Falta en el Hub» una empresa que sí estaba, y el buscador daba error al pegar un texto largo.
- **Por qué.** `LIKE` en SQLite ignora mayúsculas pero no tildes. Y D1 rechaza patrones de `LIKE` o `GLOB` de más de 50 bytes.
- **Cómo se arregló.** Columna `records.busqueda` (nombre, empresa y razón social, sin tildes) mantenida por triggers
  (#300), y `src/worker/like.ts`, que recorta el patrón (#434). El 24/12/2026 pasó de nuevo en la libreta de destinos: el
  texto buscado perdía la tilde y el nombre guardado no, así que «Unión» no aparecía de ninguna forma. Se compara con
  `sinTildesSql` (`like.ts`).
- **Qué cuidar.** Nunca armar un `%${texto}%` a mano. Si el texto pasa por `norm`, la columna también tiene que ir sin
  tildes: `records.busqueda`, o `sinTildesSql` en una tabla chica. Antes de dar por perdido un registro, buscarlo por otro dato.
- **Pruebas.** `test/buscar-sin-tildes.test.mjs`, `test/like-largo.test.mjs`, `test/recorridos.test.mjs` (destinos).

### 3. Una tarea se corta a la mitad y no queda rastro

- **Qué pasó.** Una campaña programada no salió: seguía «programada», sin ningún error. Después salió, pero quedó como
  «dudosa», porque la corrida se cortó entre mandar y anotar.
- **Por qué.** El primer paso era tan pesado que D1 frenaba la base. Los pasos siguientes no corrían, y tampoco se podía
  guardar el error, porque se escribía en la misma base ocupada.
- **Cómo se arregló.** Todo el arranque en un solo `db.batch` y un aviso si una campaña está atrasada (#465), la consulta
  más liviana (#477) y el resultado de los envíos anotado por tanda (#467).
- **Qué cuidar.**
  - Lo que tiene que pasar junto va en un solo `db.batch`. Los conteos y resúmenes van después y aparte.
  - Que no haya error no prueba que haya corrido: una tarea importante necesita un aviso de «esto debería haber pasado».
  - Lo que sale para afuera y quedó en duda **no se reenvía solo**.
  - Si no entra en un solo `db.batch`, que se pueda repetir entero y corrija lo que quedó, sin depender de saber cómo
    estaba antes (`aplicar` en `src/worker/cotizaciones.ts`), y que lo largo vaya en tandas que digan cuánto queda.
  - Más: [EMAIL-MARKETING.md](EMAIL-MARKETING.md).
- **Pruebas.** `test/campana-arranque.test.mjs`, `test/marketing-protecciones.test.mjs`, `test/stp-cotizaciones.test.mjs`.

### 4. Base ocupada: qué se reintenta y qué no

- **Qué pasó.** Se perdían leads que mandaba otro sistema, las pantallas mostraban un error que se iba solo y lo que
  alguien guardaba no quedaba.
- **Por qué.** «D1 overloaded» es pasajero, pero se contestaba 500, y con 500 quien llama no reintenta.
- **Cómo se arregló.** 429 con `reintentar` (`src/worker/sobrecarga.ts`). Las lecturas se repiten solas (#177, #242, #503); los
  cambios esperan en una fila del navegador con clave única, y el servidor no hace dos veces la misma (#408). Los scripts
  de GitHub Actions (totales, productos, clientes, fotos) no hacían caso al 429 y cortaban la corrida: ahora esperan
  (`scripts/crm-reintentos.mjs`). El 29/12/2026 se sumó el respaldo diario: mientras D1 exporta la base rechaza todo lo demás
  («Currently processing a long-running export»), eso contestaba 500 y no quedaba anotado, porque anotarlo también necesita la base.
- **Qué cuidar.**
  - Un cambio que se cortó pudo haberse guardado: repetirlo sin clave lo duplica.
  - Todo webhook que da de alta algo tiene que aguantar que le llegue dos veces lo mismo.
  - Un script nuevo que mande algo al CRM usa `fetchCrm`, no `fetch`.
  - Un mensaje pasajero nuevo de D1 se suma en `sobrecarga.ts`, no en cada pantalla.
  - El respaldo frena el Hub mientras exporta: no dispararlo a mano en horario de trabajo.
- **Pruebas.** `test/d1-respuesta-cortada.test.mjs`, `test/guardar-base-ocupada.test.mjs`, `test/pantalla-guardar-ocupada.test.mjs`, `test/scripts-base-ocupada.test.mjs`, `test/sobrecarga-cuenta.test.mjs`.

### 5. Recalcular o sincronizar de más

- **Qué pasó.** El Hub se ponía lento a cada rato, sin que nadie estuviera haciendo nada raro.
- **Por qué.** La sincronización de mails y reuniones recalculaba la «Última actividad» de todos sus registros aunque no
  hubiera nada nuevo; una importación escribía sin pausa, y el mantenimiento corría a la par de las sincronizaciones.
- **Cómo se arregló.** Recalcular solo lo que tiene un vínculo nuevo (#179), pausa entre escrituras (#195), tandas chicas
  que siguen donde quedaron (#487) y el mantenimiento en su propio turno (#510).
- **Qué cuidar.** Una tarea nueva tiene que tener tope por corrida, guardar por dónde iba, cortar si la base está ocupada y
  no caer en el mismo minuto que otra. Ver [SALUD.md](SALUD.md#trabajo-que-se-puede-postergar).
- **Pruebas.** `test/sincronizaciones-carga.test.mjs`, `test/infraestructura.test.mjs`.

### 15. D1 acepta hasta 100 parámetros por consulta

- **Qué pasó.** Una búsqueda desde Claude con una lista larga de valores («es alguno de» con más de 90) contestaba
  «too many SQL variables».
- **Por qué.** Cada valor de la lista iba en su propio `?`, y D1 corta a los 100 por consulta.
- **Cómo se arregló.** En los filtros, una lista de más de 10 valores va entera en un solo parámetro:
  `IN (SELECT value FROM json_each(?))`.
- **Qué cuidar.** Si la lista la arma una persona, Claude o los datos, no usar `vs.map(() => '?')`: `json_each` o tandas.
- **Pruebas.** `test/filtro-lista-larga.test.mjs`.

## Datos que vienen de otros sistemas

### 6. Finnegans: lo que parece y no es

- **El nombre del producto.** Un producto sin ficha se carga con un SKU genérico y el nombre real va en la **descripción
  del renglón**. El Hub usaba el nombre de la ficha, y Producción no sabía qué era. Usar siempre `src/worker/genericos.ts` (#476,
  [PRODUCCION.md](PRODUCCION.md#artículos-genéricos-de-finnegans-21122026)). Prueba: `test/genericos-descripcion.test.mjs`.
- **El SKU genérico no identifica un producto.** Un PDV puede tener dos productos con el mismo SKU genérico y la misma
  cantidad. Al releer el pedido, los renglones se borran y se reescriben: no se podían distinguir y quedaron sin su
  artículo. La corrección de los nombres viejos (#476) seguía ese vínculo, así que los salteó. Lo que ate o corrija
  artículos desde el pedido tiene que andar con dos renglones iguales, conservar el vínculo al releer y no pisar un
  nombre puesto a mano (#522). Pruebas: `test/genericos-nombre-finnegans.test.mjs`, `test/atar-renglones.test.mjs`.
  También en una lista para elegir: el Boceteador tomaba siempre el primero de los dos y sumaba sus cantidades (`opcionesDeBoceto`,
  `test/talles.test.mjs`). Y en lo que ya está cargado: el boceto de uno figuraba en los dos (`bocetosPorProducto`,
  `test/cargar-en-producto.test.mjs`).
- **Los anulados.** Un pedido anulado **no sale** en los informes, ni siquiera con estado «Anulada». Al pedirlo suelto
  vuelve con su número, pero sin renglones ni conceptos. Un 404, un error o que no venga en un informe **no prueban** que se
  haya anulado (#493). Prueba: `test/anulados-finnegans.test.mjs`.
- **Los eliminados.** Eliminar no es anular: el documento desaparece (404) y sus OC quedan sin pedido. El control tomaba todo 404
  como «no anulado», no lo volvía a mirar en un día y el pedido seguía vivo, a veces junto al que cargaron en su lugar. Un
  404 no prueba nada solo, pero tampoco se descarta: se anota y se confirma con otra lectura y con el informe
  (`src/worker/eliminadosFin.ts`). Prueba: `test/anulados-finnegans.test.mjs`.
- **La hora.** Los pedidos llegan con la fecha a las 12:00 UTC, que no es la hora real. Comparar contra una hora exacta
  dejó afuera los de un día entero: se compara por día (#439). La fecha de creación que se muestra es `fecha_pedido`, no
  el alta en el Hub (#444). Prueba: `test/produccion-hub.test.mjs`, `test/pantalla-fecha-creacion.test.mjs`.
- **Dos empresas.** Formas Publicitarias y FP DEMO son el mismo negocio. FP DEMO factura sin IVA y sin CAE, así que lo que
  espera un CAE o conoce una sola empresa la saltea: los PDF quedaron «en camino» para siempre y la tarea terminaba en
  verde (#157, #492). Lo que se saltea tiene que avisar. Prueba: `test/factura-pdf.test.mjs`.
- **Lo pagado.** No es el total del pedido menos el saldo: esa resta toma como pago cualquier diferencia de precio o de
  IVA. Sale de lo cobrado en cada comprobante, y total y neto se redondean al centavo antes de dividir (#157,
  [PEDIDOS.md](PEDIDOS.md#saldo-pendiente-de-cada-pedido)). Prueba: `test/totales.test.mjs`.

### 7. La copia que quedó vieja

- **Qué pasó.** Se sacaba un producto del pedido en Finnegans y seguía en Producción. Un pedido anulado revivía cuando
  Producción movía un artículo. La ficha del pedido decía un estado y Producción, otro.
- **Por qué.** El dato se copiaba una sola vez, al armar el PDV, o se leía de un sistema que ya no se usa (ClickUp).
- **Cómo se arregló.** Al releer los renglones se comparan con los de antes (#446), anular alcanza al pedido, al PDV y a
  los artículos (#493), y el estado sale siempre de la tabla `produccion` (#407).
- **Qué cuidar.**
  - Al guardar una copia, definí qué pasa cuando el original cambia, se saca o se anula.
  - El estado del pedido desde «Listo para producción» sale de sus artículos: no se escribe por otro lado (#400).
  - Con la réplica apagada, ClickUp no es fuente de nada.
- **También con un link (24/12/2026).** El primer mail real al impresor llegó sin la foto: la tienda había sacado ese archivo y el
  Hub guardaba la dirección vieja. En las pruebas no se veía porque nadie abría la imagen. Ahora las fotos de los mails se prueban
  antes, se busca otra del mismo producto y van adentro del mail (`src/worker/fotosMail.ts`). Un link de afuera puede morir en
  cualquier momento: lo que sale del Hub no puede depender de él.
- **Pruebas.** `test/fotos-mail.test.mjs`, `test/mail-impresor.test.mjs`, `test/productos-quitados-finnegans.test.mjs`, `test/cambios-razon-cantidad-finnegans.test.mjs`, `test/productos-entregados.test.mjs`, `test/estado-pedido-perfiles.test.mjs`.

### 8. Sincronizar pisó lo que se cargó en el Hub

- **Qué pasó.** Negocios cerrados en el Hub volvieron a aparecer abiertos después de traer datos de HubSpot.
- **Por qué.** La importación completa de una persona da por bueno lo de HubSpot y pisa lo cambiado en el Hub. Además,
  cuando encuentra el mismo negocio de los dos lados, los combina y queda la etapa de HubSpot.
- **Cómo se arregló.** La importación ya no toca nada de quien trabaja solo en el Hub (`src/worker/soloHub.ts`), y el
  negocio combinado queda con la etapa del Hub (#529). Los datos pisados se devolvieron con el historial (`changes`).
  El 23/12/2026 se vio, antes de que pasara, que la carga también revivía un pedido borrado en el Hub y que el pedido que
  quedó de una combinación se iba a combinar con el archivado y desaparecer de la lista: ahora saltea lo que se borró o se
  combinó en el Hub (`src/worker/migrate.ts`). Lo que archivó HubSpot sí puede volver.
- **También pasó con lo combinado.** HubSpot no sabe qué se combinó en el Hub y mandaba las asociaciones con el id viejo: el
  negocio perdía la empresa que quedó y volvía a la archivada. Ahora todo id que llega pasa por `destinosDe`
  (`src/worker/combinados.ts`), que sigue la cadena hasta el que quedó, y la migración 0224 corrigió lo que había.
- **Qué cuidar.** No correr ni reactivar «Sincronizar desde HubSpot» sin el OK explícito del dueño del proyecto. Una importación nueva no
  puede pisar un campo que alguien cambió en el Hub, y tiene que dejar el valor anterior en `changes`.
- **Pruebas.** `test/migrate-solo-hub.test.mjs`, `test/migrate.test.mjs`, `test/control-finnegans.test.mjs`,
  `test/asociaciones-combinados.test.mjs`.

### 9. Combinar registros deja cosas atadas al archivado

- **Qué pasó.** Al combinar se «perdieron», una por vez, la conversación, el PDV en Producción, los datos de Finnegans y
  los logos.
- **Por qué.** `mergeRecords` (`src/worker/records.ts`) pasaba tabla por tabla. La que no estaba en la lista quedaba
  apuntando al registro archivado, sin ningún error.
- **Cómo se arregló.** Primero se sumaron de a una (#115, #119, #121, #491). Ahora hay una sola lista,
  `src/worker/combinar.ts`, con lo que pasa y lo que no (con el motivo), y una prueba que falla si falta una tabla (#525).
- **Qué cuidar.**
  - Una tabla nueva con `record_id`, `company_id`, `contact_id` o similar se suma a `PASA` en `combinar.ts` en el mismo PR.
  - La prueba mira las columnas que terminan en `_id`. Si el número del registro va adentro de un texto, como la parada
    `e:<empresa>` de la Ruta del día, hay que sumarlo a mano.
  - Lo que quedó suelto de combinaciones anteriores lo cuenta Salud del Hub (`datos_de_combinados`); no se corrige solo.
  - Un arreglo de datos va en consultas por tabla, no de a un registro: con cientos se pasa del tope de consultas de cada pedido.
- **Pruebas.** `test/combinar-todo.test.mjs`, `test/combinar-registros.test.mjs`, `test/logos.test.mjs`, `test/conversacion.test.mjs`, `test/totales.test.mjs`, `test/salud-chequeos.test.mjs`.

### 10. Registros que desaparecen de una lista

- **Qué pasó.** Pedidos listos para producir no aparecían en Producción con ningún filtro, y había tareas repetidas o
  salteadas al pasar de página.
- **Por qué.** La tarea revisaba siempre los mismos 10 pedidos más nuevos y, si no se podían armar, tapaban a los demás. Y
  el orden no desempataba, así que dos filas iguales cambiaban de página.
- **Cómo se arregló.** Primero los que se pueden armar, más un chequeo de Salud del Hub que dice cuáles faltan y por qué
  (#442). Todo orden paginado termina en `id` (#329).
- **Qué cuidar.** Si una cola tiene tope, lo que no se puede procesar no puede quedar siempre primero. Si una regla deja
  algo afuera, tiene que verse en algún lado: «Usados antes» sacaba los bocetos del mismo pedido y decía que no había ninguno
  (24/12/2026).
- **Pruebas.** `test/produccion-hub.test.mjs`, `test/tareas.test.mjs`, `test/usados-antes.test.mjs`.

## Pantalla

### 11. Montos: el punto de miles

- **Qué pasó.** Se escribía `125.500` y quedaba guardado 125,5.
- **Por qué.** `<input type="number">` toma siempre el punto como decimal, sin avisar. `Number("125.500")` hace lo mismo.
- **Cómo se arregló.** `InputNumero` y `leerNumero` (`web/src/numeros.ts`), que también usan la API y el conector (#486).
- **Qué cuidar.** `type="number"` solo para cantidades enteras chicas.
- **Prueba.** `test/montos-punto-de-miles.test.mjs`.

### 12. La pantalla muestra algo viejo o pierde lo escrito

- **Qué pasó.** Un cambio «saltaba para atrás», la lista mostraba el resultado de la búsqueda anterior, un tablero quedaba
  cargando para siempre y un Escape borraba un formulario a medio llenar.
- **Por qué.** Las respuestas no llegan en el orden en que se pidieron, y los errores de carga no se mostraban.
- **Cómo se arregló.** Cambios de un mismo PDV en orden (`web/src/edicionProduccion.ts`, #339), respuestas viejas
  descartadas y aviso con «Reintentar» (#331), y pregunta antes de descartar lo escrito (#340).
- **Qué cuidar.** Al fallar un cambio, volver a leer del servidor en vez de restaurar la pantalla entera: eso deshace
  otros cambios. Mientras carga, dejar lo de antes atenuado para que no titile (#98).
- **Guardar antes de que llegue.** En el Boceteador, guardar enseguida de elegir el logo podía dejar el boceto sin el logo, porque su
  archivo todavía se estaba bajando. Ahora guardar lo espera y, si no se pudo bajar, avisa una
  vez y el segundo intento guarda sin logo (que un fallo no trabe el guardado). Lo que se manda en segundo
  plano se espera antes de guardar. Prueba: `test/pantalla-boceteador.test.mjs`.
- **Pruebas.** La del Boceteador, arriba. El resto no tiene una propia: se probó a mano.

### 13. Flotantes tapados y pantallas corridas

- **Qué pasó.** El calendario se abría detrás del modal, y en el iPhone la página se corría de costado.
- **Por qué.** El flotante tenía menos `z-index` que el modal o quedaba cortado por su scroll. En el celular, un botón con
  texto largo no bajaba de renglón y ensanchaba la página.
- **Cómo se arregló.** Los `.popover` van en `document.body` con `z-index: 200` (#449); los botones cortan renglón (#462).
- **Una clase con el mismo nombre en dos pantallas.** Hay una sola hoja de estilos: una clase nueva que ya se usaba en otro lado (la
  casilla de Producción) le cambia el alto a sus filas. Antes de inventar un nombre, buscarlo en `web/src` (#570). Prueba:
  `test/pantalla-produccion-acciones.test.mjs`.
- **El pie de las columnas no se alcanzaba.** En una notebook Full HD con Windows al 150 % (1280 × 600) los filtros ocupaban el alto, el
  tablero tiene un mínimo y la página no se desplazaba (`overflow: hidden`): el total de cada etapa y la barra para correrlo quedaban
  afuera. Los filtros ocupan menos y, si igual no entra, la página se desplaza (`web/src/pantallaChica.css`).
- **Depósito se corría 6 px de costado en el celular (29/12/2026).** Una columna `1fr` no baja del ancho de lo que tiene adentro: «Sale» y
  «Entra» la ensanchaban. Va `minmax(0, 1fr)`. Prueba: `test/pantalla-tipos-movimiento.test.mjs`.
- **Achicar una foto le ponía fondo negro (28/12/2026).** Un PNG transparente pasado a JPEG quedaba en negro: `achicarImagen` pinta
  primero de blanco (#608). Todavía no tiene prueba.
- **Qué cuidar.** Usar `useFloating` para lo que flota. Probar con textos largos, ancho de celular y poco alto (1280 × 600).
- **Pruebas.** `test/pantalla-lote-fechas.test.mjs`, `test/pantalla-prioridades.test.mjs`, `test/pantalla-chica.test.mjs`.

### 19. Una vista guardada antes de un cambio pierde un filtro

- **Qué pasó.** Una vista de antes, con un solo propietario (`owner`), se podía abrir sin ese filtro y mostrar los registros de
  todos. Al sumar esa vista a una secuencia, también. Se encontró revisando, sin que nadie lo reportara.
- **Por qué.** La traducción de `owner` a `owners` miraba si `owners` faltaba, pero al abrir la vista ya venía como lista vacía.
  Secuencias, además, leía la configuración guardada sin traducirla.
- **Cómo se arregló.** `gruposDeVista` (`web/src/pages/ObjectIndex.tsx`) traduce siempre, y una lista vacía cuenta como que falta.
- **Qué cuidar.** Los filtros de una vista guardada salen de `gruposDeVista`, no de leer `config` a mano. Probar con una vista
  que tenga el formato de antes: un filtro que se pierde no da error, muestra de más.
- **Prueba.** `test/pantalla-secuencias.test.mjs`.

### 21. Un Hub con la marca del otro

- **Qué pasó.** Soutex Hub mostraba el logo animado de Formas en todas las esperas, y su ícono en la página para conectar Claude.
- **Por qué.** Son dibujos escritos dentro del código, sin la palabra «Formas». Al separar la marca por empresa se buscaron los
  textos y los archivos de imagen, y esos dos no aparecieron.
- **Cómo se arregló.** Cada empresa tiene el suyo en `web/src/LogoCarga.tsx` y la página usa el ícono de `src/empresa.ts`.
- **Qué cuidar.** Lo nuevo con marca sale de la ficha de la empresa. Antes de publicar, mirar la pantalla en los dos Hubs, también
  mientras carga: buscar un texto no encuentra un dibujo.
- **Prueba.** `test/empresas.test.mjs`.

## Publicar

### 14. Publicar: pantallas abiertas y migraciones

- **Pantallas abiertas desde antes.** Cada publicación borra los archivos viejos, y una pestaña abierta los pedía: «Algo
  falló en esta pantalla». `importarConRecarga` (`web/src/recargaVersion.ts`) recarga una sola vez (#435). Ojo: cuando Vite
  avisa y se cancela el aviso, el `import()` no falla, devuelve `undefined` (#460). Prueba: `test/recarga-version.test.mjs`.
- **Pestañas que no necesitan ningún archivo nuevo.** Lo de arriba recarga recién cuando falta un archivo. Casi todo el escritorio
  viene en uno solo, así que una pestaña podía seguir días con la versión vieja sin que nada fallara. Ahora cada pestaña compara
  su versión y se actualiza o lo pide ([VERSION.md](VERSION.md)). Qué cuidar: un envío que no pase por `http()` va con `contarEnvio`, y
  lo que se completa sin escribir ni abrir una ventana lleva `data-sin-guardar`. Prueba: `test/pantalla-version-nueva.test.mjs`.
- **Una recarga encima de otra.** Si la página nueva tardaba más de 15 segundos en llegar, la vieja, que seguía viva, volvía a
  recargar y cortaba la que estaba en camino. En las pruebas, con el reloj simulado, se veía como una falla al azar. Ahora cada página
  se recarga sola una única vez. Prueba: la de la conexión lenta, en el mismo archivo.
- **Dos publicaciones juntas.** Chocaron en Cloudflare (error 10013), con la base ya migrada y el código viejo andando.
  Ahora salen de a una y con reintentos; no mergear dos PRs seguidos sin esperar la publicación
  ([SALUD.md](SALUD.md#publicaciones-seguras-plan-unificado-pr-d)). Prueba: `test/migraciones-seguras.test.mjs`.
- **PRs que andan solos y fallan juntos.** Dos PRs abiertos eligieron el mismo número de migración, y otros dos definían la
  misma función: Git no marca conflicto. Antes de mergear, traer `main`, revisar los números de los PRs abiertos y volver
  a correr `npm run typecheck` y las pruebas.
- **Importaciones cruzadas.** `produccionhub.ts` y `produccion.ts` se importan entre sí: una constante importada y usada al
  cargar el archivo llega `undefined`, y el Worker no arranca. Lo compartido va en un archivo sin imports, como
  `src/worker/pedidosSinPdv.ts` (#442).

### 16. Pruebas que fallan al azar

- **Qué pasó.** Cuatro pruebas de Producción fallaron al publicar y frenaron el deploy, con un código que había pasado entero
  en su PR.
- **Por qué.** Todas las pruebas comparten la base. Dos archivos sorteaban sus números de PDV en el mismo rango (70000 a
  89999) y uno ocupa varios seguidos. Si coinciden, el Hub no arma un segundo PDV con el mismo número (es lo correcto) y la
  prueba no encuentra el suyo. El registro de esa corrida no guarda los números: se confirmó repitiendo el choque a propósito.
- **Cómo se arregló.** Rango propio para cada una: `test/produccion-asignar.test.mjs` (300000 a 389999, #498) y
  `test/produccion-hub.test.mjs` (500000 a 589999, #533).
- **Volvió a armarse (24/12/2026).** Más de 40 archivos compartían rango, y una prueba nueva había elegido el que ya usaba
  `test/produccion-hub.test.mjs`. Ahora cada archivo tiene el suyo. Tres pruebas además sorteaban un número por pedido y podían
  repetirlo solas: sortean uno y siguen de a uno.
- **Qué cuidar.** Si la prueba necesita varios números, sortear uno solo y sumarle 1, 2, 3 (los de
  no conformidades de a 100: el Hub usa el siguiente al más alto). Si dos archivos eligen el mismo
  rango, `test/pruebas-por-partes.test.mjs` falla y dice cuál es el próximo libre.
- **También por un número adentro de otro (31/12/2026).** `test/pedidos.test.mjs` usaba un PDV de 5 cifras y la búsqueda de
  pedidos encuentra también los números que lo contienen: con el PDV 74311 aparecía el 1374311 de otra prueba, y caían cuatro
  pruebas juntas. Se confirmó cargando ese pedido a propósito. Ahora sortea uno de 7 cifras, y si falla dice qué pedido
  encontró. Para un rango nuevo, usar 7 cifras.
- **También por la hora (23/12/2026).** `test/darwin.test.mjs` fallaba siempre entre las 5 y las 6 de la mañana de Buenos
  Aires: usa mensajes de hace 30 y 29 horas y espera un solo resumen del día, pero en esa franja caen a los dos lados de la
  medianoche (son dos días y dos resúmenes, que es lo correcto). Ahora los corre para que sean del mismo día (#537). Si una
  prueba usa «hace N horas» y el Hub agrupa por día, tienen que caer en el mismo día de Buenos Aires a cualquier hora.
- **También por la base ocupada (24/12/2026).** Una prueba se cortó con «database is locked: SQLITE_BUSY» y frenó una
  publicación. Para preparar datos, 88 archivos abrían la base con otro proceso (`wrangler d1 execute`) mientras el servidor de
  prueba la estaba usando: si los dos escribían a la vez, uno fallaba. Reintentar lo tapaba, y el choque también podía hacer
  fallar al servidor. Ahora todo ese SQL va por `test/enLaBase.mjs`, que se lo pide al mismo servidor: un solo dueño de la base.
- **También por esperar un tiempo fijo (28/12/2026).** `test/pantalla-ultima-compra.test.mjs` ordenaba la lista y la leía 800 ms después:
  si la respuesta tardaba más, leía el orden de antes. Ahora espera a ver el orden (#608). Esperar lo que se busca, no un tiempo.
- **Pruebas.** `test/pruebas-por-partes.test.mjs` no deja volver a abrir la base con otro proceso ni compartir rango. Falta una
  que corra las pruebas a distintas horas.

- **También por el reloj simulado y las esperas fijas (28/12/2026).** `test/pantalla-version-nueva.test.mjs` adelantaba de a 30 segundos: si la
  página decidía recargarse al principio del salto, en el mismo salto pasaban los 15 que se da para reintentar y recargaba dos veces.
  Ahora avanza de a 5 y para al recargar. `test/pantalla-fecha-creacion.test.mjs` esperaba 800 ms a que se ordenara la tabla: espera el orden.

### 17. Apagar una integración apagó otra cosa

- **Qué pasó.** El proveedor que sale del SKU dejó de cargarse solo en Producción. Nadie se enteró hasta que lo avisaron,
  dos semanas después.
- **Por qué.** Lo completaba un paso de la sincronización con ClickUp, que además escribía primero allá. Al apagar la
  réplica, `syncClickup` vuelve antes de llegar a ese paso, sin error.
- **Cómo se arregló.** `completarProveedoresHub` (`src/worker/produccion.ts`) lo hace en el Hub: al armar el PDV, al sumarse un
  producto y cada 10 minutos. Un chequeo de Salud del Hub (`sku_sin_proveedor`) cuenta los que queden vacíos.
  Por la misma causa, pasar un renglón a servicio ya no recalculaba el estado del pedido (`recalcularPorServicios`) y a quien
  entraba a Producción no se le podía asignar nada (`sumarPersonasProduccion`): ahora también los hace el Hub.
- **Qué cuidar.**
  - Antes de apagar o cortar una tarea, listar todo lo que hace más abajo y decidir paso por paso.
  - Un dato que completa el Hub no prueba que alguien haya trabajado: si otra regla lo usa como señal («con proveedor» =
    ya arrancó), hay que distinguir quién lo puso.
- **Pruebas.** `test/proveedor-sku-hub.test.mjs`, `test/cambios-razon-cantidad-finnegans.test.mjs`,
  `test/servicios-personas-hub.test.mjs`.

## Medir

### 18. Un robot que parece una persona

- **Qué pasó.** La primera campaña medida dio 64,5 % de personas con clic y 485 clics en 200 mails. Ninguno era de una persona.
- **Por qué.** Los filtros de correo de las empresas abren el mail y prueban todos los links ni bien llega, con un navegador
  común. El Hub los descartaba por el nombre del programa, si el clic era en los primeros 10 segundos o si tocaban tres
  links distintos; el mail tenía dos. Y cuando los descubría, los clics de antes ya habían contado.
- **Cómo se arregló.** No cuenta nada de los primeros 2 minutos desde la entrega ni dos links distintos en menos de 10 segundos, y se corrige también lo ya anotado (`revisarAutomaticos` en
  `src/worker/seguimiento.ts`). La migración 0222 aplicó la regla a lo guardado. Quedaron 4 clics de entre 135 y 167 segundos,
  casi seguro también automáticos: los de 2 a 10 minutos con otra señal van aparte, «Por confirmar» (migración 0223).
- **Qué cuidar.** Un número demasiado bueno se revisa antes de mostrarlo: mirá cuánto tardó cada clic desde que salió el mail.
  El tiempo solo no alcanza: un filtro que vuelve horas después y toca un solo link todavía pasaría.
- **Prueba.** `test/seguimiento-campanas.test.mjs`.

### 20. Un aviso que suena todos los días

- **Qué pasó.** Salud del Hub avisaba cada mañana que el último respaldo tenía 44 horas y que Finnegans no se leía hacía 9. El
  respaldo de cada día había salido bien y no había ninguna factura nueva para leer.
- **Por qué.** El respaldo se medía contra la hora de ahora con datos del informe del día anterior, que sale antes que el
  respaldo. Y Finnegans se lee cuando hay una factura nueva o a la noche: no leer durante horas es lo normal.
- **Cómo se arregló.** El respaldo se mide contra la hora del informe. Finnegans avisa si hay facturas en la cola sin leer o si
  tampoco corrió la lectura de la noche (`avisoFinnegans` en `src/worker/saludBaseCalc.ts`).
- **Qué cuidar.** Un dato guardado se compara contra la hora en que se midió. Y antes de avisar «hace mucho que no pasa», ver
  cada cuánto tiene que pasar. Un aviso que suena siempre tapa al que importa.
- **Prueba.** `test/salud-base-calc.test.mjs`.

### 22. La vuelta del login tiene que ser una ruta interna

- **Qué pasó.** El parámetro `volver` de `/login` (a dónde ir después de entrar) podía, en un caso borde, terminar en una
  página de afuera.
- **Por qué.** El control de «solo rutas internas» no cubría todas las formas en que una dirección puede resolverse a otro
  origen en el navegador.
- **Cómo se arregló.** `volverSeguro` (`src/worker/login.ts`) acepta solo rutas internas, con un control más estricto de lo
  que sigue a la primera barra; sigue sin permitir `/auth/…` ni `/login`.
- **Qué cuidar.** Una redirección armada con algo que mandó el usuario tiene que quedarse en una ruta interna: no alcanza con
  que empiece con barra, validá el destino. Las vueltas de OAuth (`src/worker/conectar.ts`) van contra la lista que registró
  Claude.
- **Prueba.** `test/login.test.mjs` (el bucle «No se vuelve a otro sitio»).

### 23. El rótulo salía achicado o cortado

- **Qué pasó.** En la primera prueba en la Zebra (29/12/2026) el rótulo salió a la mitad del tamaño, o entero pero cortado a la derecha.
- **Por qué.** El driver tenía cargado un papel de unos 50 mm de ancho en un rollo de 100. La hoja pide su tamaño (`@page`), pero el
  navegador la acomoda al papel del driver. Con un papel de 2 × 4 pulgadas se repite el mismo dibujo achicado.
- **Cómo se arregló.** Se configura en cada computadora. La pantalla suma los pasos y una etiqueta de prueba para medir con regla.
  De paso, «Depósito , Calle» dejaba la coma colgada al empezar el renglón: se acomoda al dibujar.
- **Qué cuidar.** Un PDF correcto no prueba que la impresora esté bien: medir la etiqueta impresa.
- **Prueba.** `test/rotulos.test.mjs` («una hoja por etiqueta», «una coma suelta»).

### 24. Al borrar una entrega dividida se perdía la cantidad

- **Qué pasó.** En el Rotulador, al dividir una entrega y borrar una de las dos, el PDV quedaba con menos productos que los del pedido (29/12/2026).
- **Por qué.** Borrar sacaba la entrega de la lista sin mirar que lo que llevaba había salido de otra.
- **Cómo se arregló.** Cada entrega recuerda de cuál salió (`grupo`) y al borrarla lo suyo vuelve a otra del mismo grupo. PR #633.
- **Qué cuidar.** Lo guardado en el navegador antes del cambio no trae `grupo`: se deduce al leerlo. Una entrega que ya vino separada del Hub solo se saca.
- **Pruebas.** `test/rotulador.test.mjs`.

### 25. Los bultos parpadeaban al escribir y borrar

- **Qué pasó.** En Depósito, al escribir y borrar «Entran por bulto» o «Bultos», los campos se vaciaban y volvían a llenarse solos (29/12/2026).
- **Por qué.** Cada guardado volvía a pedir el día. Si mientras tanto se seguía escribiendo, esa respuesta traía lo de antes y pisaba lo escrito, hasta
  que llegaba la siguiente. Además, dos guardados podían viajar juntos y llegar al revés.
- **Cómo se arregló.** Se guarda de a uno y en orden, y una respuesta pedida antes de terminar de guardar no toca lo escrito
  (`web/src/deposito/guardarBultos.ts`). Si no se pudo guardar, lo escrito queda en la pantalla y se vuelve a mandar con el próximo cambio.
- **Después (01/01/2027).** Si la conexión se cortaba justo en el último guardado, quedaba «Sin guardar…» hasta que alguien tocara otra cosa. Ahora un
  corte se reintenta solo unos cuatro minutos; lo que el servidor rechaza, no. Un guardado solo tiene que poder terminar sin que la persona vuelva a escribir.
- **Qué cuidar.** Un campo con guardado solo no se llena con cualquier respuesta: hay que saber cuándo se pidió. Probarlo con conexión lenta; en local,
  con todo rápido, no se ve. Y dos campos no se escriben uno al otro: uno manda y el otro se muestra como resultado.
- **De paso.** Al recordar cuántos entran, una tarjeta con todos los productos genéricos mandaba un `batch` vacío y D1 contestaba «No SQL
  statements detected»: antes de `db.batch(lista)`, mirar que la lista tenga algo. Se vio al juntar los PRs, antes de publicar.
- **Pruebas.** `test/pantalla-bultos.test.mjs` y `test/deposito.test.mjs` («recuerda cuántos entran»).

### 26. El artículo desglosado se contaba dos veces

- **Qué pasó.** Con un producto desglosado en piezas, el Cronograma, el Depósito y los rótulos mostraban en la entrega el original y
  también cada pieza: 100 unidades en 3 piezas salían como 400. Y había que cargar las mismas fechas en el original y en cada pieza.
- **Por qué.** El original y sus piezas son filas iguales de `produccion`; cada consulta tenía que acordarse de separarlas y casi
  ninguna lo hacía.
- **Cómo se arregló.** El original es el resumen de sus piezas (`src/worker/kits.ts`): en una entrega va solo él y en lo demás, solo las piezas.
- **Qué cuidar.** Una consulta nueva sobre `produccion` que sume o liste artículos usa `SIN_PIEZAS_SQL` (el producto) o
  `SIN_DESGLOSAR_SQL` (lo que se trabaja), nunca los dos juntos.
- **Pruebas.** `test/kits-resumen.test.mjs`.

### 27. Un modelo de IA que el proveedor dio de baja

- **Qué pasó.** La IA del Boceteador contestaba «The model `gpt-5-mini` has been deprecated» y nadie podía modificar logos ni fotos (29/12/2026).
- **Por qué.** El modelo estaba escrito fijo en el código. OpenAI había avisado la baja seis meses antes y nada la miraba.
- **Cómo se arregló.** El Boceteador usa el modelo más nuevo vigente y, si uno cae, prueba el siguiente. Salud del Hub controla todos los días que
  los modelos del Hub y del Boceteador existan y si ya tienen fecha de baja (`src/worker/modelosIa.ts`).
- **Qué cuidar.** Un modelo nuevo en el Hub usa `MODELO` (remitos.ts) o `MODELO_RESUMEN` (darwin.ts), que son los que se controlan. Reintentar con
  otro modelo solo si el error es del modelo: por saldo, límite o contenido se gasta dos veces. El error del proveedor nunca va a la pantalla.
- **Pruebas.** `test/modelos-ia.test.mjs`.

### 28. Lo que pide un lugar se tomaba en todos los pedidos

- **Qué pasó.** Con un lugar de entrega que pide la orden de compra, el Hub le preguntaba a Finnegans por el rótulo de cualquier pedido, fuera
  donde fuera (29/12/2026). No frenaba ninguna impresión, pero sumaba consultas y hasta 4 segundos de espera.
- **Por qué.** Las reglas de los lugares vienen en todos los pedidos y ese paso miraba si había alguna, sin mirar la dirección.
- **Cómo se arregló.** Se filtra con `vigentes` por la calle de cada entrega, y el conector dice en `vale_aca` cuáles rigen.
- **Qué cuidar.** Nada usa `pide` sin pasar por `vigentes` (`web/src/rotuloPide.ts`).
- **Pruebas.** `test/cliente-pide.test.mjs`.

### 29. Personas contadas una vez por día

- **Qué pasó.** En Analíticas → LinkedIn, «Contactadas» y «Respuestas» daban más del doble que en Inbound Tools (30/12/2026).
- **Por qué.** El Hub guarda un renglón por día y sumaba. Inbound Tools cuenta personas distintas: a quien se le escribió tres días, tres veces.
  Invitaciones, comentarios y reacciones sí se pueden sumar.
- **Cómo se arregló.** Contactadas y respuestas se piden para el período entero (`linkedin_periodos`). Si no se pueden leer, va «—».
- **Qué cuidar.** Un número que cuenta personas distintas no se suma entre días, meses ni períodos. Compararlo con la fuente en más de un
  período antes de publicarlo.
- **Pruebas.** `test/linkedin.test.mjs`.

### 30. Nueve renglones de «Lo recomendó Sin dato»

- **Qué pasó.** La tarjeta «Referidos» de una empresa repetía «Lo recomendó Sin dato · negocio» por cada negocio, sin decir cuál (30/12/2026).
- **Por qué.** Se pensó para la ficha de un negocio, donde hay uno solo, y en una empresa trae todos los que tienen origen «Referido».
  Casi todos los que vinieron de HubSpot tienen ese origen y no dicen quién recomendó. «Sin dato» no está guardado: lo escribía la pantalla.
- **Cómo se arregló.** El servidor los manda aparte (`sin_dato`) y la tarjeta los resume en un renglón que se abre, con el nombre de cada negocio.
- **Qué cuidar.** Probar las tarjetas con una ficha con muchos registros viejos, no solo con uno cargado en el Hub.
- **Pruebas.** `test/referidos.test.mjs` y `test/pantalla-referidos.test.mjs`.

### 31. Una entrega nueva del Rotulador aparecía cerrada

- **Qué pasó.** Al dividir una entrega, a veces la nueva no mostraba los campos para cambiar la dirección. Lo encontró una prueba que fallaba cada tanto (30/12/2026).
- **Por qué.** Las entregas que vienen del Hub se reconocen porque su id empieza con «h», y el de las nuevas era al azar: 1 de cada 36 también empezaba así.
- **Cómo se arregló.** Los id nuevos empiezan siempre con «n» (`web/rotulador/src/entregas.ts`).
- **Qué cuidar.** Una prueba que falla cada tanto puede estar mostrando un error real: buscar la causa antes de volver a correrla.
- **Pruebas.** `test/rotulador.test.mjs`, que ahora fuerza ese caso.

### 32. Clientes de la ejecutiva contados como referidos

- **Qué pasó.** Los reportes por origen contaban como «Referido» cientos de negocios que nadie había recomendado (30/12/2026).
- **Por qué.** El valor `Ejecutiva de cuentas` tenía la etiqueta «Referido», traída así de HubSpot. En los que se revisaron, nadie lo
  había elegido en el negocio: HubSpot lo copiaba del contacto.
- **Cómo se arregló.** Son dos opciones: la etiqueta de ese valor pasó a ser «Ejecutiva de cuentas» y `Referido` es un valor propio
  (`migrations/0249_referido_y_ejecutiva.sql`). Solo cambiaron de valor los que tenían otra señal de ser referidos.
- **Qué cuidar.** Si el valor guardado y la etiqueta de una opción no dicen lo mismo, averiguar por qué antes de usarla para contar.
- **Pruebas.** `test/referido-ejecutiva.test.mjs` y `test/referidos.test.mjs`.

### 33. El total borraba el detalle de bultos y se perdía el reparto

- **Qué pasó.** Se reprodujo con un pedido ficticio. Depósito anotó 4 cajas para un lugar y 2 para otro el mismo día.
  La Ruta cargaba 6 en el primer movimiento y los dos rótulos volvían a pedir la cantidad. Guardar un total por fuera de la mesa borraba los renglones.
- **Por qué.** La tarjeta juntaba las entregas del día. El guardado siempre concentraba el total en una clave y borraba el detalle.
  La mesa lo reponía en una segunda operación. Una prueba anterior incluso esperaba ese borrado.
- **Cómo se arregló.** El conteo por producto se guarda con su movimiento y destino en la misma transacción que el detalle.
  Cronograma deja la corrección de los renglones a Depósito. Las dos vistas de impresión usan el mismo reparto.
- **Qué cuidar.** Una caja combinada o un total viejo sin reparto no dicen a qué lugar van. No inferirlo por el porcentaje de unidades.
  Probar también dos medidas, un cambio de día y la edición del total desde una pantalla que quedó abierta o desde el conector.
- **Pruebas.** `test/deposito.test.mjs`, `test/rotulador.test.mjs`, `test/rotulos.test.mjs` y `test/pantalla-bultos.test.mjs`.

### 34. Clientes de siempre marcados como nuevos

- **Qué pasó.** El 31/12/2026, al publicar el tipo de cliente de los pedidos, 666 pedidos sin CUIT salieron «Nuevo», también los de
  clientes que compran todos los meses.
- **Por qué.** Esos pedidos entraron por ClickUp sin empresa ni CUIT, solo con el nombre, y las compras de Finnegans que sí tienen CUIT no
  se buscaban por nombre. Las pruebas solo tenían pedidos con empresa.
- **Cómo se arregló.** El pedido sin CUIT toma el de su propia compra en Finnegans y, si no está, el del nombre cuando es uno solo.
  Faltaba un paso, visto el mismo día: esos pedidos no llegaban al grupo de su empresa. Ahora, con el CUIT, llegan a la empresa y al grupo.
- **Qué cuidar.** «No encontré nada» no es «no hay»: antes de publicar un cálculo sobre pedidos, mirar también los que no tienen empresa.
- **Pruebas.** `test/tipo-cliente.test.mjs`.

## Para sumar una entrada

```md
### N. La causa en pocas palabras

- **Qué pasó.** Lo que vio la persona.
- **Por qué.** La causa de fondo, no el síntoma. Si es una suposición, decirlo.
- **Cómo se arregló.** Qué cambió y el PR.
- **Qué cuidar.** Qué tiene que mirar el próximo que toque algo parecido.
- **Pruebas.** La que falla si vuelve a pasar. Si no hay, decirlo.
```

Y su renglón en «Reglas cortas». `test/bugs-registro.test.mjs` falla si una entrada nombra una prueba, un archivo o un
link que no existe.
