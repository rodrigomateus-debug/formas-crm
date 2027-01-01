# Grupos de empresas

Pedido de Rodrigo del 30/11/2026: «DeltaPatagonia es una razón social de Gulf; me dice que Gulf está en riesgo pero
DeltaPatagonia está activa». Están separadas porque tienen dominios distintos y DeltaPatagonia no necesariamente va a
ser solo Gulf en el futuro. Por eso hay dos maneras de relacionar empresas: una que **mide junto** y otra que **mide aparte**.
También se elige el **nombre principal** del grupo, que es el que se muestra.

## Las tres maneras de juntar empresas

| Tipo | Cuándo | Fichas | Estado y compras |
|---|---|---|---|
| **Mismo grupo · se mide junto** | El mismo cliente en la práctica, aunque con otro dominio o razón social (Gulf + DeltaPatagonia) | Cada una con la suya: dominio, contactos, negocios, pedidos y propietaria | **Del grupo**: con las compras de todas |
| **Relacionada · se mide aparte** | Comparten algo pero son clientes distintos | Cada una con la suya | Cada una con lo suyo; queda solo el vínculo |
| **Combinar** | La misma empresa cargada dos veces | Queda una sola, con sus razones sociales | Una sola |

El tipo se cambia cuando se quiera: si un día DeltaPatagonia deja de ser solo Gulf, se pasa a «Relacionada» y cada una
vuelve a medirse sola (al día siguiente, con la corrida de compras). No se pierde nada, porque las fichas nunca se juntaron.

## En la ficha de la empresa

- **Empresas del grupo** (antes «Empresas relacionadas»): cada empresa con su tipo, que se cambia ahí mismo. «+ Agregar»
  pide primero el tipo y después la empresa. Arriba, el **nombre principal del grupo** con «Cambiar nombre»: se escribe o se
  elige el de una de sus empresas. Una empresa que entró al grupo por otra se ve igual, con «por otra empresa del grupo».
  La × quita la relación (y la saca del grupo).
- **Compras**: en un grupo, arriba el estado y los números **del grupo** («Compras · grupo Gulf») y abajo los de **esta
  empresa sola**, con su estado propio, para saber cuánto factura cada una.
- **Negocios y Pedidos**: «Esta empresa» o «Del grupo Gulf», con los de todas las empresas del grupo y de cuál es cada uno
  (solo para ver; se cargan en la empresa que corresponde).

## En la lista de empresas

- **Estado del cliente** es el del grupo: Gulf deja de figurar «En riesgo» mientras el grupo compra.
- Columnas **Grupo** (el nombre principal) y **Estado propio (sin el grupo)**, para filtrar por cualquiera de las dos.

## Cómo se calcula

`scripts/clientes.mjs`, cada mañana ([CLIENTES.md](CLIENTES.md)):

1. Cada empresa suma **todas sus razones sociales** (tabla `razones_sociales`): antes contaba un solo CUIT. Eso es su
   «estado propio» y sus números.
2. Las empresas de un grupo que se mide junto suman las compras de todos los clientes de todas: ese es el **estado del
   cliente** de cada una y los totales del grupo (`grupos.compras`). Una empresa del grupo sin compras propias toma el
   estado del grupo y queda sin números propios.

Hasta la corrida siguiente, un grupo recién armado muestra el estado de antes. El tipo de cliente de sus pedidos, en cambio, se recalcula
en el momento ([TIPO-DE-CLIENTE.md](TIPO-DE-CLIENTE.md)).

## Quién puede

Relacionar o separar dos empresas cambia el estado de las dos: lo puede hacer quien puede cambiar las dos (para Ventas, las
suyas o las de quienes atiende; [PERFILES.md](PERFILES.md)). El nombre del grupo, quien puede cambiar alguna de sus empresas.
Al combinar dos empresas, la que queda toma el lugar de la otra en su grupo (si las dos tenían grupos distintos, se unen).

## Cómo está hecho

- `src/worker/grupos.ts`; tablas `grupos` (nombre y totales) y `grupo_empresas` (cada empresa en un solo grupo), migración
  `0109_grupos.sql`, que además arma el grupo **Gulf** (GULF OIL ARGENTINA S.A. + DeltaPatagonia).
- API: `GET /api/grupos/empresa/:id`, `PUT` y `DELETE` en la misma dirección (`{con, modo}`), `PATCH /api/grupos/:id`
  (`{nombre}`) y `GET /api/grupos/empresa/:id/registros?tipo=deal|order`.
- Propiedades `grupo` y `estado_propio` (de solo lectura). Claude las ve en las compras de la empresa.
- Pruebas: `test/grupos.test.mjs` y la de razones sociales y grupos en `test/clientes.test.mjs`.

## El tablero (una sola lista)

Pedido de Rodrigo del 07/12/2026: «unifiquemos el criterio y la lista de grupos de ambos; el Hub y el tablero van a estar muy
conectados». La lista de grupos es **la del Hub**; el tablero (formas-tablero) ya no tiene una propia.

- **Qué es un grupo para el tablero**: la empresa del Hub (que junta sus razones sociales por CUIT) o, si está en un grupo
  «se mide junto», el grupo. Las relacionadas «se mide aparte» no se suman.
- `GET /api/grupos/lista`: cada razón social que conoce el Hub (las anotadas, el CUIT cargado en cada empresa, la razón social
  o el nombre de las empresas sin CUIT, y cada forma en
  que vino escrita en los pedidos de Finnegans), con su empresa y su grupo; y cada grupo con sus empresas. El tablero la baja
  cada noche antes de armarse. Solo las empresas que ve quien pide (el token del tablero ve todo).
- `POST /api/grupos/razon` (`{razon, op: 'asignar', grupo}` o `{razon, op: 'sacar'}`): el botón «cambiar grupo» del tablero.
  Busca la empresa de esa razón social (sin mayúsculas, tildes, espacios ni puntuación: «S.A.» = «SA») y la junta con el grupo, o la empresa, de ese
  nombre; o la saca de su grupo (queda relacionada). Mismos permisos que en la ficha. Si la razón social no está en el Hub, o
  hay dos empresas que coinciden, no adivina: contesta qué falta.
- Claude: `grupos_lista` y `grupo_razon_social`.
- **Intermediario de compra**: compra a nombre de marcas y no es un grupo. Su venta va al «Cliente final» de cada negocio y
  pedido ([INTERMEDIARIOS.md](INTERMEDIARIOS.md)).
