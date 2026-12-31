# Tipo de cliente de cada pedido (31/12/2026)

Pedido de Ro: distinguir las ventas a clientes **nuevos**, a clientes **recuperados** y a clientes que **ya estaban activos** y esta vez
pidieron por otro lado (por ejemplo, por el Shop). Se mira el grupo entero: una subempresa de un cliente que ya se atendía no es nueva.
Vale para todos los pedidos, no solo los de Darwin. No confundir con el **estado del cliente** ([CLIENTES.md](CLIENTES.md)), que es de la
empresa y cambia con el tiempo: el tipo de cliente es de cada pedido y dice cómo estaba el cliente **cuando compró**.

## La regla

| Tipo | Cuándo |
|---|---|
| Ya activo | La empresa o su grupo compró en los 12 meses anteriores (365 días) |
| Recuperado | Compró, pero hace más de 12 meses |
| Nuevo | Ni la empresa ni su grupo habían comprado |
| No se sabe | El pedido no dice de qué empresa es |

- **Desde cuándo se cuenta**: la fecha del pedido. Si el pedido tiene un negocio que empezó en Darwin (`link_a_darwin`), el día en que
  consultó: todo lo que compre por ese negocio lleva el mismo tipo. Un pedido posterior por otro negocio ya sale «Ya activo».
- **Qué compras se miran**: las de cada empresa del pedido y de su negocio, las de su grupo ([GRUPOS.md](GRUPOS.md)), con todas sus
  razones sociales, y las del CUIT y la razón social del propio pedido. En todas las unidades. Si el pedido no tiene CUIT en el Hub, vale el de su compra en
  Finnegans; si tampoco, o si es la empresa la que no lo tiene, el de las compras con ese nombre cuando es uno solo. El pedido sin
  empresa asociada llega por ese CUIT a la empresa que lo tiene, y a su grupo.
- Las del mismo día no cuentan (es la misma compra en dos pedidos). Los pedidos anulados y los de Beneficios al personal no cuentan ni
  llevan tipo.

## Cuándo se calcula

- Al entrar el pedido desde Finnegans y cada vez que cambia su empresa o su negocio.
- Al juntar o separar empresas de un grupo: se recalculan los pedidos de todas (hasta 1.500, los últimos; el resto, a la mañana).
- Todas las mañanas, todos (`scripts/clientes.mjs`): primero se cargan las compras de Finnegans en `compras_cliente` (sin importes), por
  período, y después se recalculan los pedidos de a 300. Escribe solo lo que cambió y no toca «Última modificación».
- **Hasta la primera carga completa no se marca nada**: sin las compras, todos parecerían nuevos.
- Si de un período faltan más de un 20 % de las compras (y más de 10), no se saca ninguna: es una respuesta incompleta, no anulaciones.

## En pantalla

- **Lista de Pedidos**: columna «Tipo de cliente» (con «a mano» si alguien la corrigió), y para agregar desde Columnas, «Compra anterior»,
  «Lo atendía» y «Vino de Darwin». Filtros «Tipo de cliente» y «Vino de Darwin», que se guardan con la vista.
- **Ficha del pedido**, también en el celular: por qué, la compra anterior, quién lo atendía y si vino de Darwin.
- **Corregir**: el tipo, por qué (obligatorio) y, si se sabe, la empresa que ya compraba. Gana sobre lo que calcula el Hub hasta que se
  toque «Volver al automático». Si dos empresas son del mismo grupo conviene juntarlas: arregla todos sus pedidos.
- Los cambios de tipo quedan en el historial del pedido.
- Está en beta (`tipo-cliente` en `betaLista.ts`).

## Quién puede

Lo ve quien ve el pedido. Lo corrige quien puede cambiar ese pedido (la comercial los suyos, su Back office y los administradores).
Producción, Logística, Depósito, Marketing y «Solo mira», no. La empresa que ya compraba puede ser de otra comercial: se ve solo el nombre.
El link al pedido anterior aparece solo si esa persona lo puede abrir.

## Desde Claude

`pedido_tipo_cliente` lo muestra y lo corrige, con los mismos permisos. Para listar o contar, `search_records` y `report` de pedidos con
`tipo_de_cliente`, `tipo_de_cliente_a_mano`, `compra_anterior`, `lo_atendia` y `vino_de_darwin`.

## Límites

- Al armar un grupo, los pedidos sin empresa asociada se recalculan a la mañana siguiente, no en el momento.
- Si dos empresas son del mismo dueño y nadie las juntó en un grupo, el Hub no puede saberlo.
- Hasta marzo de 2023 la historia son facturas y no dice quién vendió; de 2017 a 2019 hay ventas de Corporate sin CUIT que no están.
- El Hub de Soutex usa el mismo código y no carga compras: ahí no aparece nada.

## Cómo está hecho

`src/worker/tipoCliente.ts`, migración `0252_tipo_de_cliente.sql` (tablas `compras_cliente` y `pedido_tipo_cliente`),
`web/src/pages/TipoCliente.tsx`. API: `GET` y `PUT /api/records/order/:id/tipo-cliente`. Hooks con token de administrador:
`PUT /hooks/clientes/compras` (`{desde, hasta, compras, fin}`) y `POST /hooks/clientes/tipos` (`{despues}`).
Pruebas: `test/tipo-cliente.test.mjs` y `test/pantalla-tipo-cliente.test.mjs`.
