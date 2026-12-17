# Muestras

Pedido de Rodrigo del 09/12/2026: pasar al Hub la pestaña «Muestras» de Formas Studio (repo formas-shop-tablero,
`muestras.py` y `muestras_api.js`, desde el 22/10/2026), integrada con Recorridos y el Cronograma, no como módulo aparte.
Es la pestaña **Muestras** de **Recorridos** (`/recorridos?tab=muestras`). Se hizo en 4 partes: registro, pantalla, carga a
mano, negocio y «Terminó en pedido» (#266); importar lo de Studio (#267, #276; 496 muestras el 10/12/2026); viajes al chofer
(#270); y la tarjeta en la empresa y el negocio, el aviso de los 30 días e Inicio (parte 4). `?muestra=<id>` abre una.

## Qué es una muestra

- Una **orden de compra activa de Finnegans** (Formas Publicitarias y FP DEMO) que dice «muestra» en la descripción, en el
  artículo (el genérico «MUESTRAS 21%», donde lo comprado va en el renglón) o en un renglón, y que **no tiene pedido de
  venta**: un N° de PDV escrito en la OC («PDV 1872», «PEDVTASTP - 31205») la saca, igual que «personal» (compras
  personales). Las mismas reglas que Studio.
- O una **cargada a mano** («Nueva muestra»): de stock, del showroom. Solo hace falta decir qué es y para quién.

La tarea de cada hora del Hub (`index.ts`, a los :30, junto con las OC, de lunes a viernes de 9 a 20) lee el informe
`ANALISISORDENESCOMPRA` de las dos empresas de los últimos 7 días (la primera vez 30; de noche, 45): una consulta más a
Finnegans por corrida. Suma las nuevas y actualiza lo que viene de Finnegans sin tocar estado, nota, empresa, negocio ni
una dueña elegida a mano. Una OC que se anula o a la que le escriben un PDV, si nadie la movió, deja de verse.
`POST /hooks/muestras/sincronizar?dias=N` (token de administrador) la corre a mano; `GET /hooks/muestras/estado` dice cómo
salió (solo cantidades).

## De quién es

En este orden (como Studio): la **sigla o el nombre** de la vendedora en la descripción («MUESTRA MF - BOSCH»: MF, CD, SA,
AN/NOMS/ALE, AA/ANDREA, VA/VALERIA, ADRI, RODRIGO; las siglas de dos letras solo pegadas a «muestra» o al principio o al
final), la columna **VENDEDOR** y **quien la cargó**, si es usuario del Hub. Compras no es dueña de nada: lo que carga sin
sigla queda **sin dueña**, y lo asignan los administradores y Back office (en la ficha, o de a varias en la lista). El
nombre se cruza con el usuario del Hub por nombre y apellido; si no es usuaria, queda el nombre como figura.

## Estados

| Estado | Qué significa |
| --- | --- |
| Pedida | Comprada al proveedor; todavía no llegó. Toda muestra nueva de Finnegans. |
| En Formas | Llegó y está en Formas. Por defecto, las cargadas a mano. |
| En el cliente | La tiene el cliente y tiene que volver. A los 30 días se marca «Pedirla». |
| Devuelta | Volvió a Formas. |
| Regalada | Se la quedó el cliente. |
| Terminó en pedido | Su negocio tiene un pedido. **Se pone solo** (no a mano). |

**Terminó en pedido** (pedido de Rodrigo: «si ese negocio termina en pedido, automáticamente se marca… si post cargar la
muestra le relacionan un negocio y ese negocio ya tiene un pedido cargado, también que lo tome»): `marcarPedidos` mira las
muestras atadas a un negocio que tiene un pedido asociado y les anota el pedido. Corre al ver la lista o una muestra, al
atar un negocio y después de cada lectura de Finnegans, así toma tanto el pedido que llega después como el que ya estaba.
Pasa una sola vez: si después alguien la mueve a otro estado, queda como la dejó y el pedido sigue anotado.

## La pantalla

- Arriba, la cuenta por estado: tocar uno deja solo ese.
- Filtros: buscar (cliente, producto, OC, proveedor, nota, sin acentos), unidad de negocio (la de la dueña: Formas Shop,
  Corporate, NoEstres; para quien ve todas), vendedora (con «Sin dueña») y «Más de 30 días en el cliente».
- **Tablero**: una columna por estado; la tarjeta se arrastra a otra columna o se abre.
- **Lista**: cada fila con su selector de estado y casillas para mover de a varias («Pasarlas a…») o asignarlas
  («Asignarlas a…», administradores y Back office). Si una no se puede, no se cambia ninguna.
- **La muestra**: productos, proveedor, OC con link a Finnegans GO, costo, quién la cargó, dueña, empresa, negocio (al
  atarlo, si no tiene empresa, toma la del negocio), pedido, estado y desde cuándo, nota e historial (quién, cuándo, desde
  dónde: pantalla, Claude o el Hub solo). Si otra persona la cambió en el medio, avisa y no pisa.

## Perfiles: quién ve y quién edita

Se controla en el servidor (`muestras.ts`), así vale igual para la pantalla y el conector.

| Perfil | Ve | Mueve, anota, ata empresa y negocio | Asigna la dueña |
| --- | --- | --- | --- |
| Admin | Todas | Todas | Sí |
| Back office | Todas | Todas | Sí |
| Ventas con «Qué ve: Lo de todos» | Todas | Las suyas y las que cargó | No |
| Ventas | Las suyas, las de quienes ve y las que cargó | Las suyas (y las de quienes atiende) y las que cargó | No |
| Producción y Logística | Las que cargaron y las que tienen un viaje en Recorridos | Las que cargaron; piden el viaje de las que ven | No |
| Marketing | No (Recorridos no está en su perfil) | No | No |
| «Solo mira» | Lo que su perfil deja ver | No | No |

Las cargadas a mano quedan a nombre de quien las carga (Back office y administradores eligen la dueña). Borrar no hay:
una muestra que no va se marca devuelta o regalada.

## Viajes: el chofer la busca o la lleva

En la muestra hay tres botones: **Retirar del proveedor**, **Llevar al cliente** y **Retirar del cliente**. Cada uno abre el
formulario de siempre de Recorridos ya armado: el renglón de la muestra (marcado como muestra, con el N° de la OC), el
negocio y el destino. Para retirar del proveedor, el destino es la empresa del CRM marcada como proveedor que se llama como
el proveedor de la OC; para el cliente, la empresa de la muestra. Si no hay, se elige a mano. Se cambia lo que haga falta
(día, horario, contacto) y se carga como un encargo común: Logística lo ve en el cronograma y el chofer en su app, con el
renglón marcado como muestra.

Cuando el encargo queda hecho (lo marca el chofer en su app o Logística en el Hub), la muestra cambia de estado sola:

| Viaje | Queda |
| --- | --- |
| Retirar del proveedor | En Formas |
| Llevar al cliente | En el cliente |
| Retirar del cliente | Devuelta |

No se toca si terminó en pedido, si se regaló o si alguien la movió a mano después de pedir el viaje. En la muestra se ven
sus viajes con el estado de cada uno, y el historial dice quién pidió el viaje y cuándo se hizo.

**Desde Recorridos** (pedido de Rodrigo del 10/12/2026): un encargo común (pantalla, app del chofer o conector) con un
renglón marcado «muestra» también queda en Muestras (`muestraDeEncargo`). Si el renglón trae el N° de la OC, se ata a esa
muestra; si no, se crea una a mano a nombre de quien pidió el encargo, con el destino como cliente si es una empresa. El
viaje sale del renglón: llevar es «Llevar al cliente»; retirar de un proveedor (o de un lugar que no es una empresa del CRM)
es «Retirar del proveedor»; retirar de un cliente, «Retirar del cliente». Una muestra por encargo (la del primer renglón).

Piden el viaje quienes pueden cambiar la muestra (su dueña, Back office, administradores, quien la cargó) y Logística y
Producción, que además ven las muestras que tienen un viaje. «Solo mira», no.

## En la empresa, el negocio e Inicio

- **Tarjeta «Muestras»** en la ficha de la empresa y del negocio: las atadas a ese registro que la persona ve, con su estado
  (las que hace más de 30 días tiene el cliente, marcadas). Si no hay ninguna, no aparece. Marketing no la tiene.
- **Aviso de los 30 días**: a las 9:30 de los días hábiles, a la dueña de cada muestra que hace más de 30 días está en el
  cliente le llega un aviso en la campanita («Pedila de vuelta»), una sola vez por cada vez que va al cliente
  (`avisarVueltas`, `muestras.avisada_desde`). No sale por mail. A mano: `POST /hooks/muestras/avisar` (token de admin).
- **Inicio**: «Muestras para pedir de vuelta», las propias (o todas, para quien ve todas) con más de 30 días en el cliente.
  Si no hay, no aparece.

## Importar lo de Formas Studio

Una sola vez, después de publicar (se puede repetir sin duplicar): **Actions → «Importar muestras de Studio» → Run
workflow** (con «Solo contar» primero, si se quiere ver cuántas hay). El workflow (`importar-muestras-studio.yml`,
`scripts/importar-muestras-studio.mjs`) lee del KV de Studio (proyecto de Pages `kits-formas`, namespace `KIT_HISTORY`) la
lista (`muestras:v1:lista`, desde el 1/1/2025) y el seguimiento de cada dueña (`muestras:v1:produccion:estado:<clave>`), y
lo manda a `POST /hooks/muestras/importar-studio` de a tandas. Necesita `CRM_URL`, `CRM_TOKEN` (de un administrador) y un
token de Cloudflare que lea ese KV: `STUDIO_CLOUDFLARE_API_TOKEN` o, si no está, `CLOUDFLARE_API_TOKEN` (con «Workers KV
Storage: Read» y lectura de Pages; o la variable `STUDIO_KV_NAMESPACE` con el id). Imprime solo cantidades.

Por cada muestra (el id de Studio, «EMPRE01:12345», es el mismo de la OC en el Hub):

- si no estaba, se crea con lo de Studio (origen «studio»);
- si ya la había traído la lectura del Hub y **nadie la movió en el Hub**, toma el estado, desde cuándo, la nota y la dueña
  de Studio; si ya la movieron en el Hub, gana el Hub;
- el historial de Studio (sus últimos 30 cambios, con quién) se suma una sola vez, con origen «studio».

La dueña de Studio (la clave de su PERSONAS) se pasa al nombre de la vendedora y de ahí al usuario del Hub
(`muestrasStudio.ts`, `CLAVES`). Las de quien no es usuaria del Hub quedan con su nombre, para asignarlas.

Después de importar, la pestaña de Studio queda en solo lectura con un enlace al Hub (PR en formas-shop-tablero) y deja de
moverse: **el Hub pasa a ser el principal**.

## Conector de Claude

`muestras`, `muestra`, `muestra_editar`, `muestra_cargar` y `muestra_viaje` (`muestrasMcp.ts`), por las mismas rutas de la
pantalla (`/api/recorridos/muestras…`), con los mismos permisos. `muestra_viaje` sin fecha devuelve la propuesta del
encargo; con fecha, lo carga.

## Dónde está

| Qué | Dónde |
| --- | --- |
| Tablas `muestras` y `muestras_historial` | `migrations/0136_muestras.sql` |
| Viaje atado al encargo (`encargos.muestra_id`, `muestra_viaje`) | `migrations/0140_muestras_viajes.sql` |
| Aviso de los 30 días (`avisos.muestra_id`, `muestras.avisada_desde`) | `migrations/0142_muestras_avisos.sql` |
| Tarjeta de la ficha e Inicio | `MuestrasCard` y `MuestrasInicio` en `web/src/pages/RecorridosMuestras.tsx` |
| Lectura de Finnegans, permisos, «Terminó en pedido» | `src/worker/muestras.ts` |
| Rutas | `src/worker/api.ts` (`/recorridos/muestras`, `/recorridos/muestras/:id/viaje`), `src/worker/hooks.ts` (`/hooks/muestras/…`) |
| Encargo hecho → estado de la muestra | `viajesHechos` en `muestras.ts`, llamado desde `recorridos.ts` (Logística) y `cronograma.ts` (chofer) |
| Conector | `src/worker/muestrasMcp.ts` |
| Pantalla | `web/src/pages/RecorridosMuestras.tsx` |
| Importar lo de Studio | `src/worker/muestrasStudio.ts`, `scripts/importar-muestras-studio.mjs`, `.github/workflows/importar-muestras-studio.yml` |
| Pruebas | `test/muestras.test.mjs` |
