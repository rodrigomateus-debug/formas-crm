# Intermediarios de compra

Pedido de Rodrigo del 07/12/2026: hay agencias que le compran a Formas **a nombre de marcas**. Factura la agencia, pero el
producto es para la marca, y la misma agencia puede comprar para marcas de distintas vendedoras. **No son un grupo
económico**: juntarlas con las marcas mezclaría clientes distintos. Su venta es de la marca.

## Qué se ve

- **Empresa**: «Intermediario de compra» (sí/no, en «Información de la empresa»). Se ve como etiqueta en la ficha y al lado
  del nombre en la lista de empresas, y se puede usar como columna o filtro.
- **Ficha del intermediario**: tarjeta «Marcas que compran por acá», cada marca (con su grupo) con sus negocios, los ganados,
  sus pedidos con marca y cuánta plata suman. Abajo, cuántos negocios todavía no tienen cliente final.
- **Ficha de la marca**: tarjeta «También compra vía …», con lo que compró por cada intermediario.
- **Negocio y pedido de un intermediario**: tarjeta «Cliente final», con «Elegir la marca» o «Cambiar». En el pedido, si no
  tiene uno propio, toma el de su negocio. El cliente final no puede ser otro intermediario.
- La vendedora no cambia: es la del pedido en Finnegans.

## Cómo se guarda

- Empresa: propiedad `intermediario` (bool).
- Negocio: `cliente_final` (nombre) y `cliente_final_id` (la empresa), de solo lectura en el formulario: se cambian desde la
  tarjeta, que valida que la empresa exista, se vea y no sea un intermediario.
- Pedido: tabla `pedidos_cliente_final`, **por N° de PDV** (solo el número), con el intermediario, el importe neto y la
  fecha. Va por número porque la historia de pedidos de Finnegans no está entera en el Hub: así se puede anotar también un
  pedido viejo (indicando de qué intermediario es). Migración `0135_intermediarios.sql`.
- Al **combinar** dos empresas, la que queda toma el lugar de la otra como cliente final o intermediario.

## Quién puede

- Cliente final de un negocio: quien puede cambiar el negocio (Ventas, lo suyo; [PERFILES.md](PERFILES.md)).
- Cliente final de un pedido que está en el Hub: quien puede cambiar el pedido. De un pedido viejo (no está en el Hub): quien
  puede cambiar la empresa del intermediario.
- Ver: quien ve el registro. Marcar una empresa como intermediario: quien puede editar la empresa.

## El tablero

`GET /api/intermediarios/lista`: cada intermediario (con sus razones sociales) y cada pedido con cliente final (los de la
tabla y los pedidos de negocios con cliente final), con la empresa, el grupo y las razones sociales de la marca. El tablero
(formas-tablero, `claude/intermediarios_hub.py`) la baja cada noche y suma esa venta a la marca y a su grupo con la etiqueta
«vía …», con una tarjeta aparte por intermediario. Los objetivos por empresa del intermediario siguen contando todo lo que
compró por él.

## API y Claude

- `GET /api/intermediarios/empresa/:id` (ficha), `GET`/`PUT /api/intermediarios/negocio/:id` (`{cliente_final_id}` o `null`),
  `GET`/`PUT /api/intermediarios/pedido/:pdv` (`{cliente_final_id, intermediario_id?, importe?, fecha?, nota?}`),
  `GET /api/intermediarios/lista`.
- Claude (`src/worker/intermediariosMcp.ts`): `intermediarios`, `cliente_final_negocio` y `cliente_final_pedido`, por las
  mismas rutas y con los mismos permisos.
- Prueba: `test/intermediarios.test.mjs`.
