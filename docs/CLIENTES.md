# Compras de cada cliente (Finnegans → empresas)

Pedido de Rodrigo del 3/11/2026: que la lista de empresas muestre sola el estado del cliente según la lógica del tablero,
la última compra, la compra histórica en dólares MEP y el ticket promedio.

## Qué se ve

En las empresas, en el grupo **Compras** (de solo lectura): estado del cliente, última y primera compra, cantidad de
compras, compra de los últimos 12 meses, compra histórica y ticket promedio (en US$ MEP), cada cuántos días compra, saldo
pendiente y vencido (en pesos, con IVA), la vendedora y la unidad de negocio de sus compras. En la lista de empresas, el
estado sale como etiqueta de color y por defecto están las columnas de estado, última compra, lo comprado en 12 meses y en
total, por recuperar y vencido. En la ficha y en la vista previa, la tarjeta «Compras».

## Historial y potencial (30/12/2026)

Todo sin IVA y en US$ MEP del día de cada compra, para poder comparar años (en pesos no se puede).

| Dato | Qué es |
|---|---|
| Compró en 12 meses · N ped. | Los últimos 12 meses contados desde hoy (`compra_12m_usd`, `pedidos_12m`) |
| Compró en total · N ped. | Todo desde mayo de 2017 (`compra_historica_usd`, `cantidad_de_compras`) |
| Mejor año | El año calendario en que más compró (`mejor_ano_usd`) |
| Por recuperar | Mejor año menos los últimos 12 meses; nunca menos de 0 (`por_recuperar_usd`). Ordenando por esta columna salen primero los que compraban mucho y dejaron de comprar. No es una proyección |

La ficha suma el detalle **por año** (pedidos y US$), también para un grupo que se mide junto. Son propiedades comunes: se
ordenan, se filtran y se exportan como las demás. Los años están en `empresa_compras_anio`, que se lee solo al abrir una
ficha; la lista usa el resumen que ya está en cada empresa, así que no le suma consultas a la base.

**Permisos:** los importes y la cantidad de pedidos de la empresa de otra comercial no viajan en la lista ni en la ficha, y no
se puede deducirlos ordenando o filtrando ([PERFILES.md](PERFILES.md)). Lo mismo en el conector: `compras_empresa` y
`preparar_reunion`.

**Límites:** de 2020 a marzo de 2023 se cuentan facturas, no pedidos. De 2017 a 2019 solo hay ventas de Corporate, tomadas de
la planilla comercial, que no tiene CUIT: se les pone por la razón social o el grupo, y lo que no se puede asignar con
seguridad no se carga.

## De dónde sale

`scripts/clientes.mjs`, todos los días a las 6:41 (GitHub Actions, `.github/workflows/clientes.yml`). Solo lee Finnegans.

- **Compras:** pedidos de venta de Finnegans (`AnalisisdePedidosdeVentaPorProducto`, Formas y FP DEMO) desde 2023, neto sin
  IVA. Como en el tablero, no cuentan los objetivos de venta, los pedidos anulados, los beneficios al personal, Trafigura
  en Formas Shop, las ventas a Formas (salvo antiestrés) ni Mercado Libre y MarketShell (no tienen cliente). Tampoco
  Soutex como cliente.
- **Antes de abril de 2023:** la tabla `compras_historicas` del CRM: la planilla comercial de 2017 a 2019 y las facturas
  del libro de IVA de enero de 2020 a marzo de 2023 (las dos, del tablero de márgenes). Las notas de crédito restan plata
  pero no son compras. Se cargan una vez con `PUT /hooks/clientes/historico`, que reemplaza todo. El primer pedido de
  Finnegans es de marzo de 2023: hasta el 31/3/2023 valen las facturas y desde abril, los pedidos.
- **Dólar:** cada compra al dólar MEP (venta) de su día, de argentinadatos.com. El tablero usa el promedio del mes del dólar
  oficial; acá se pidió MEP. La serie
  empieza el 29/10/2018; para atrás, un valor por mes que está en el script.
- **Saldo:** la composición de saldos de clientes de hoy (`COMPOSICIONSALDOSCLIENTES`), cuenta «Deudores en Cta. Cte.»;
  vencido es lo que pasó su fecha de vencimiento. Los recibos sin aplicar no se descuentan (igual que en el tablero).
- **Cliente:** se agrupa por CUIT (el de los pedidos); sin CUIT, por nombre.
- **Varias razones sociales y grupos** (30/11/2026): una empresa suma las compras de todas sus razones sociales; las de un
  grupo que se mide junto toman el estado del grupo, con las compras de todas ([GRUPOS.md](GRUPOS.md)).

## Estado del cliente

Con los umbrales del tablero de márgenes, pero contados hacia atrás desde hoy (el tablero cuenta el año calendario, que el
1 de enero dejaría a casi todos como perdidos):

| Estado | Regla |
|---|---|
| Dormido | más de 2 años sin comprar |
| Perdido | más de 12 meses sin comprar |
| En riesgo | compró en los últimos 12 meses, tiene 3 compras o más desde 2024 y lleva más de 90 días y más de 2,5 veces su ritmo (mediana de días entre compras) sin comprar |
| Nuevo | su primera compra fue en los últimos 12 meses |
| Recuperado | en los últimos 12 meses volvió a comprar después de más de 12 meses sin comprar |
| Activo | el resto de los que compraron en los últimos 12 meses |

Diferencias con el tablero: no usa los grupos económicos del tablero (los grupos se arman en el Hub, [GRUPOS.md](GRUPOS.md)) ni las marcas manuales de `clientes_meta.csv` (cerrados,
reasignados), y la historia arranca en mayo de 2017 (un cliente de antes que volvió figura como nuevo).

## Cruce con las empresas del CRM

En este orden: código de Finnegans de la empresa (con el CUIT del saldo o de la ficha del cliente en Finnegans), CUIT, y
nombre o razón social (sin la forma societaria) solo si corresponde a un único cliente. Si la empresa no tiene CUIT,
código o razón social, se completan (nunca se pisan). Las empresas que tenían compras y ya no cruzan se limpian.

## Tipo de cliente de los pedidos

La misma corrida carga cada compra, sin importes, y marca cada pedido como nuevo, recuperado o ya activo: [TIPO-DE-CLIENTE.md](TIPO-DE-CLIENTE.md).

## Hooks (token de administrador)

- `GET /hooks/clientes/empresas`: las empresas para cruzar.
- `GET` y `PUT /hooks/clientes/historico`: el histórico de facturas (`{"rows": [{fecha, cuit, cliente, tipo, neto}]}`).
- `POST /hooks/clientes/aplicar`: `{updates: [{id, props, completar}], limpiar: [ids], resumen}`.
- `GET /hooks/clientes/estado`: el resumen de la última corrida (solo cantidades).

`DRY_RUN=1 node scripts/clientes.mjs` calcula y muestra el resumen sin aplicar nada. En GitHub, «Run workflow» con `probar`.
