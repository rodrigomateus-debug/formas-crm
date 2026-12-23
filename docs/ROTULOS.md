# Rótulos de las cajas

Pedido de Rodrigo del 23/12/2026: rehacer el rótulo que se pega en las cajas de las entregas a clientes e imprimirlo desde el
Hub en la Zebra, a un color. Sale **un rótulo por bulto**, de 100 × 100 mm (también hay de 100 × 150).

## Dónde se imprimen

- **Depósito**: en la tarjeta de una entrega, abajo de «Bultos totales», **Imprimir rótulos**.
- **Cronograma**: en la tarjeta de una entrega, el botón de la impresora al pie (en una ya hecha, después de abrirla).
- Los dos abren la misma ventana (`web/src/Rotulos.tsx`), con todo cargado y la vista previa de lo que va a salir. Se puede
  corregir cualquier dato, marcar **Frágil** e imprimir uno solo (si se rompió). **Lo que se cambia ahí vale solo para esa
  impresión**: no toca el pedido ni los bultos anotados.
- Los ven Depósito, Logística, Producción y los administradores. Ventas, Marketing y «Solo mira», no.
- El Depósito no ve la dirección en su pantalla; en los rótulos sí, porque va impresa en la caja.

## De dónde sale cada dato

| En el rótulo | De dónde |
| --- | --- |
| Destinatario | el cliente y, si el pedido va a varios lugares, el nombre del lugar |
| Dirección | la misma que resuelve la ruta del día (`rutaDelDia`): la del pedido y, si no hay, la de Finnegans, la última entrega, la ficha de la empresa o la libreta. Si no es la del pedido, la ventana avisa que no está confirmada |
| Recibe | el contacto cargado en la entrega; si no, el de la libreta |
| Expreso | si va por expreso, su nombre en una franja negra; el destinatario y la dirección siguen siendo los del cliente |
| Contenido | los productos de esa entrega (en una dividida, los de esa parte) |
| Bulto 1 de 3 | los bultos anotados. Los de un solo producto dicen ese producto; los combinados, el contenido de toda la entrega |
| PDV | el número de Finnegans, sin los ceros de adelante |

Sin destinatario, dirección o cantidad de bultos **no se imprime**. Si la entrega va a varios lugares desde la misma tarjeta,
se elige uno y se dice cuántos bultos van ahí.

## El dibujo

`web/src/rotulo.ts` arma la hoja (la ventana y el servidor usan la misma) y `web/src/rotuloMarca.ts` tiene el logo y el QR.

- Negro puro: sin grises ni tramas, letra de 7 pt para arriba.
- El QR abre https://formas.shop. Cada módulo mide 0,75 mm, 6 puntos justos en una Zebra de 203 dpi.
- Lo largo se achica hasta que entra; nunca se corta un nombre ni una dirección. Si los productos no entran, dice «y 3
  productos más (ver remito)». Si ni así entra, no imprime y lo dice.
- En la impresora: papel del tamaño del rollo, escala 100 % y sin márgenes.

## Qué se usa en Argentina

- El [art. 1296 del Código Civil y Comercial](https://codigocivilonline.com.ar/articulo-1296/) pide que quien manda una carga
  por un transporte identifique los bultos por fuera e indique destino y destinatario. No se encontró una norma que fije el
  diseño ni la medida.
- Los transportes piden remitente, destinatario, dirección con localidad, código postal y provincia, teléfono de quien recibe
  y el número de cada bulto ([Aguilar](https://transporteaguilar.com.ar/como-enviar/),
  [El Pampero](https://transporteelpampero.com.ar/centro-ayuda.html)). Se pega en un costado, no sobre el cierre.

## Por dentro

- `src/worker/rotulos.ts`: `GET /api/deposito/rotulos?tarjeta=` (los datos y los avisos) y `/api/deposito/rotulos/hoja` (la hoja
  para imprimir). `tarjeta` es la `clave` de la tarjeta. No guarda nada: no tiene tablas.
- Conector: `deposito_rotulos`, con los mismos perfiles; devuelve los datos, los avisos y el enlace a la hoja.
- Prueba: `test/rotulos.test.mjs`.
