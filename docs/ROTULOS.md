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

## El Rotulador

Pedido de Rodrigo del 28/12/2026: una página aparte, solo para rótulos, para empezar a usarlos ya. Está en **`/rotulador/`** (y con
el PDV en el enlace, `/rotulador/?pdv=123`), con el mismo ingreso que el Hub: Google o el código del Depósito. En «Hoy en el
depósito» hay un enlace arriba. Los perfiles son los mismos que ven los rótulos.

- Se elige el PDV: por número, por cliente o de la lista de los que salen en estos días. **No hace falta que tenga fecha.**
- Viene todo cargado: una entrega por día y por lugar, con su dirección, quién recibe, el expreso, los productos y los bultos
  anotados. Las ya entregadas aparecen sin marcar, por si hay que volver a imprimir.
- **Dividir entrega** pide cuánto de cada producto va a la otra. Las dos quedan sin bultos, porque las cajas ya no son las mismas.
  **Si se borra una, lo que llevaba vuelve a la otra** (29/12/2026). Una entrega que ya venía separada del Hub solo se saca.
- Al lado de cada producto dice cuánto lleva **todo el PDV**, aunque la entrega lleve menos.
- Se puede cambiar todo, sacar o agregar productos y entregas, imprimir solo algunas o un solo bulto, y hacer un rótulo en blanco
  para un PDV que no está en el Hub. Cada entrega numera sus propias cajas.
- **La dirección se completa con Google** al elegirla de la lista: calle y altura, localidad, código postal y provincia. El piso o
  depto escrito después de la coma no se pierde. Si Google no trae la altura o el código postal, lo dice.
- **El expreso se elige de la libreta** (los destinos de tipo expreso), por nombre o localidad. Si no está, **Cargar como expreso
  nuevo** pide nombre y dirección y lo guarda ahí, «sin probar» (el Cronograma lo propone después de los conocidos). Si ya hay uno
  igual usa ese, y si hay uno parecido pregunta. Lo puede cargar cualquiera que ve los rótulos, también el Depósito; corregirlo o
  borrarlo sigue siendo de Logística. También se puede escribir uno a mano, solo para ese rótulo.
- **Imprimir está siempre a la vista**: arriba del rótulo en la compu y fijo abajo en la tablet y el celular, donde todo mide 44 px o
  más. Si algo falta, el mensaje lleva al campo. Una entrega nueva queda con el cursor donde hay que seguir.
- Si va al interior y el Hub propone un expreso, «Usar este» lo carga.
- La dirección y el expreso funcionan igual en la ventana «Rótulos» del Depósito y del Cronograma (`web/src/rotuloCampos.tsx`).
- **Nada de eso toca el pedido, el Cronograma ni los bultos anotados.** Los cambios se recuerdan 30 días en ese navegador, y
  «Volver a lo del Hub» los descarta. Si el pedido cambió después, lo avisa.

## De dónde sale cada dato

| En el rótulo | De dónde |
| --- | --- |
| Destinatario | el cliente y, si el pedido va a varios lugares, el nombre del lugar |
| Dirección | la misma que resuelve la ruta del día (`rutaDelDia`): la del pedido y, si no hay, la de Finnegans, la última entrega, la ficha de la empresa o la libreta. Si no es la del pedido, la ventana avisa que no está confirmada |
| Recibe | el contacto cargado en la entrega; si no, el de la libreta |
| Expreso | si va por expreso, su nombre en una franja negra; el destinatario y la dirección siguen siendo los del cliente |
| Contenido | los productos de esa entrega (en una dividida, los de esa parte), **sin el importador**: en Finnegans el nombre del artículo termina con él, y la caja la ve el cliente (`nombreParaImpresor`, `articuloCorto.ts`) |
| Bulto 1 de 3 | los bultos anotados. Los de un solo producto dicen ese producto; los combinados, el contenido de toda la entrega |
| PDV | el número de Finnegans, sin los ceros de adelante |

Sin destinatario, dirección o cantidad de bultos **no se imprime**. Si la entrega va a varios lugares desde la misma tarjeta,
se elige uno. La ventana, el Rotulador y el conector traen los bultos de los productos de ese destino si el detalle alcanza
para identificar las cajas y coincide con el total por medida. Al cambiar de destino cambia también la distribución por caja.
Si hay un total general, bultos combinados sin reparto o falta el detalle de un producto de ese destino, hay que confirmar
la cantidad de ese lugar. El número de unidades por sí solo no determina cuántas cajas lleva cada parada.
[Ver cómo quedan los rótulos al elegir un destino](capturas/rotulos-por-destino.png).

## La orden de compra y los códigos del cliente

Desde el 29/12/2026 el rótulo lleva la orden de compra del cliente y, si los usa, su código y su nombre para cada producto, con el
nuestro en chico. Si el cliente lo pide sí o sí y falta, no se imprime sin decir por qué: [CLIENTE-PIDE.md](CLIENTE-PIDE.md). Sin orden de
compra, en su lugar va la unidad. El PDV va siempre: es como el Depósito reconoce el pedido.

Los datos de entrega se muestran en texto, como salen en el rótulo; los campos aparecen con **Cambiar**, o solos si falta algo.

Con textos muy largos, primero ceden los productos («y 13 productos más (ver remito)») y nuestro nombre del producto; el destinatario es lo
último que se achica.

## Cuánto va en cada bulto

Pedido de Rodrigo del 29/12/2026. En la ventana de los rótulos y en el Rotulador, la cantidad **se reparte sola entre los bultos**: 1.200 en 4
bultos dice «**300** Taza (1.200 en los 4 bultos)». Se puede apagar, y entonces dice solo el total.

- Si no da exacta, los primeros llevan uno más: 1.000 en 3 son 334, 333 y 333. Siempre suma el total.
- Si la entrega lleva una parte del PDV, también lo dice: «(800 en los 4 bultos, 1.200 en el PDV)».
- **Cuántos entran por bulto** (29/12/2026): se dice cuántos entran y los bultos se calculan; el último lleva lo que sobra (5.000 de a 300: 16 de
  300 y 1 de 200). En el Rotulador, al lado de cada producto: hay que decirlo de todos, porque cada producto va en sus propias cajas. Si se
  escriben otros bultos, valen esos. En Depósito se guarda con los bultos y llega a los rótulos ya dicho. La cuenta es una sola
  (`web/src/porBulto.ts`). Si no cierra porque cambió la cantidad del pedido, el rótulo dice el total y no cuánto va en cada uno.
- **Lo que entró otras veces** (29/12/2026): si Depósito ya cargó ese producto, el Rotulador ofrece «Otras veces: 300» debajo de «entran por bulto», y con un toque lo pone. Lo que
  se escribe en el Rotulador no se recuerda: no toca nada del Hub.
- **Varios productos**: si la mesa anotó en qué bultos va cada uno, se reparte entre los suyos. Si no se sabe, el rótulo dice el contenido de
  toda la entrega y «Decir qué va en cada bulto» deja cargarlo. No se inventa: una caja con el contenido equivocado es peor que una que
  dice el total.
- Se puede cambiar bulto por bulto. Si no suma lo que lleva la entrega, o un bulto queda vacío, no imprime y dice cuál. Si cambian los
  bultos o las cantidades, se vuelve a repartir solo.
- Con menos unidades que bultos no se reparte. Si el nombre es tan largo que no entra, se deja afuera lo que va entre paréntesis.
- Conector: `repartir: false` lo apaga; a mano, `reparto` en `deposito_rotulos` y `por_bulto` o `entran` en `deposito_rotulador`.

## El dibujo

`web/src/rotulo.ts` arma la hoja (la ventana y el servidor usan la misma) y `web/src/rotuloMarca.ts` tiene el logo y el QR.

- Negro puro: sin grises ni tramas, letra de 7 pt para arriba.
- El QR abre https://formas.shop. Cada módulo mide 0,75 mm, 6 puntos justos en una Zebra de 203 dpi.
- Lo largo se achica hasta que entra; nunca se corta un nombre ni una dirección. Si los productos no entran, dice «y 3
  productos más (ver remito)». Si ni así entra, no imprime y lo dice.
- En la impresora: papel del tamaño del rollo, escala 100 % y sin márgenes (abajo, «Si sale achicado o cortado»).
- Una coma suelta en la dirección («Depósito , Calle 123») se acomoda al dibujar.

## Si sale achicado o cortado

El 29/12/2026, en la primera prueba real, el rótulo salió a la mitad del tamaño, o entero pero cortado a la derecha. La hoja pide el
tamaño justo (`@page`, sin márgenes), pero **manda el papel que tiene cargado el driver de la impresora**: si dice otro más angosto,
el navegador achica o corta, y desde la página no se puede cambiar. Se arregla una vez en cada computadora: medida del rollo en
las preferencias de la impresora y calibrar.

«¿Sale achicado o cortado?», en la ventana de los rótulos y en el Rotulador, tiene los pasos y una **etiqueta de prueba**
(`htmlPrueba`): un marco a 3 mm del borde y una línea de 80 mm para medir con regla.

## Qué se usa en Argentina

- El [art. 1296 del Código Civil y Comercial](https://codigocivilonline.com.ar/articulo-1296/) pide que quien manda una carga
  por un transporte identifique los bultos por fuera e indique destino y destinatario. No se encontró una norma que fije el
  diseño ni la medida.
- Los transportes piden remitente, destinatario, dirección con localidad, código postal y provincia, teléfono de quien recibe
  y el número de cada bulto ([Aguilar](https://transporteaguilar.com.ar/como-enviar/),
  [El Pampero](https://transporteelpampero.com.ar/centro-ayuda.html)). Se pega en un costado, no sobre el cierre.

## Por dentro

- `src/worker/rotulos.ts`: `GET /api/deposito/rotulos?tarjeta=` (los datos y los avisos) y `/api/deposito/rotulos/hoja` (la hoja
  para imprimir). `tarjeta` es la `clave` de la tarjeta. No guarda nada: no tiene tablas (un expreso nuevo va a `lugares`).
- Conector: `deposito_rotulos`, con los mismos perfiles; devuelve los datos, los avisos y el enlace a la hoja.
- El Rotulador: `web/rotulador` (app aparte, `vite.rotulador.config.ts`, en `dist/rotulador`) y `src/worker/rotulador.ts`:
  `GET /api/deposito/rotulador?q=` (los PDV), `/pdv?pdv=` (sus entregas) y `/hoja` (la hoja de una o varias). Las direcciones salen de
  `rutaDelDia` con las entregas del PDV (`entregasDePdv`) en vez de las de un día. Conector: `deposito_rotulador`.
- `/api/deposito/rotulador/direcciones`, `/direccion` y `/expresos` (GET y POST): Google y la libreta para los dos lugares, porque el
  Depósito no tiene `/maps` ni `/recorridos`. Conector: `deposito_direccion` y `deposito_expresos`.
- Pruebas: `test/rotulos.test.mjs` y `test/rotulador.test.mjs`.
