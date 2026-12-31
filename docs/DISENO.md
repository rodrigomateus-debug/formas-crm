# Diseño del Hub

Cómo se ve y se comporta una pantalla del Hub. Leerlo antes de tocar cualquier pantalla, mail o ventana. Lo que ya tiene su
propio documento no se repite acá: [botones](BOTONES.md), [tablas](TABLAS.md), [celular](MOVIL.md). Las reglas de producto están en
[PRODUCTO.md](PRODUCTO.md).

## Sobrio

- **Sin adornos.** Nada de franja o borde de color al costado de tarjetas, paneles o mails, ni encabezados gigantes, íconos
  adentro de un círculo, sombras de más, contornos resaltados o texto de relleno. La jerarquía la dan la letra, el
  espacio y líneas divisorias finas.
- **El color dice algo.** Marca un estado o un dato, no decora. Azul, para links y para el botón principal. Rojo, para lo que falta, lo
  vencido y lo que borra. Nunca va solo: el estado también se lee en palabras.
- **Un solo color de fondo** por pantalla o ventana.
- **Cada dato, una vez.** Si la columna ya dice «PDV», la fila lleva solo el número. Un segundo renglón que repite el título,
  una fila vacía o una barra en 0 % se sacan.

## Alineado

- Anchos parejos y bordes que coinciden, sin márgenes ni espacios vacíos de más. Los montos, en columna, para compararlos de un vistazo.
- **El dato clave no se corta nunca.** El número de PDV se ve entero; si falta lugar, se acorta el nombre del cliente o del comercial.
- Las listas largas adentro de una celda o tarjeta muestran las primeras y el resto en «+N» (`MasGlobo`). En la tabla de Producción, dos
  renglones por fila como máximo.
- Las acciones no tapan texto ni otros botones: van en el menú «⋯» o al pie de la tarjeta. En la tabla de Producción aparecen al
  pasar el mouse, a la derecha del nombre, y con el dedo se ven siempre.

## Notebooks de 14 pulgadas o menos

- El navegador no sabe de pulgadas: se mira el lugar que queda. **Angosta**, de 861 a 1439 px de ancho; **baja**, 820 px de alto o menos.
  Todo lo propio de esas pantallas va en `web/src/pantallaChica.css`, adentro de una de las dos; los monitores grandes y el celular no cambian.
- El lugar se gana en barras, filtros y márgenes. No se achica con zoom, no se esconden filtros ni botones y ningún dato pasa a verse solo con el mouse.
- En una angosta el menú va compacto, con el nombre siempre a la vista debajo del ícono, y ☰ lo agranda (`web/src/pantallaChica.ts`,
  por navegador). Un nombre nuevo tiene que entrar en 92 px.
- **Solo los íconos**: en cualquier pantalla de escritorio, la flechita del encabezado del menú (sin texto, a la derecha de «Hub») lo deja en 60 px y el nombre sale al pasar el mouse
  (`web/src/menuIconos.css`). Lo elige cada uno, nunca viene así. Una sección nueva lleva un ícono que no use otra:
  `test/pantalla-menu-iconos.test.mjs` falla si se repite.
- Se prueba a 1280 × 600 (Full HD con Windows al 150 %), 1366 × 650 y 1536 × 730: `test/pantalla-chica.test.mjs`.

## Listas y filtros

- **Buscador a la derecha**, último en la fila de la vista (`.search.a-la-derecha`). Sin esa fila, al final de la de filtros.
- **Los totales van solo en la barra de abajo**, nunca en el título ni arriba de la lista.
- **Toda lista abre con todas las fechas**, y el filtro lo dice: «todas». Los filtros de fecha usan el calendario del Hub
  (`web/src/Fecha.tsx`), con «El año pasado» y rango, no el del navegador.
- El orden de pestañas, filtros y vista es el mismo en todos los módulos: está al principio de `web/src/styles.css`.
- «Expandir todo» y «Colapsar todo» es un solo botón, que dice lo que va a hacer (`BotonColapsar`).

## Ventanas, carga y errores

- Evitar abrir una ventana adentro de otra. Si algo necesita lugar, usa todo el espacio de la ventana que ya está abierta.
- Calendarios, listas y menús se abren por encima de la ventana, nunca detrás (`useFloating`).
- Una sola animación de carga: `Cargando`, de `web/src/lib.tsx`, con el logo de cada empresa (`web/src/LogoCarga.tsx`). `test/cargando-regla.test.mjs` falla si aparece otra.
- Si algo no cargó, se dice y se ofrece reintentar (`AvisoError`).
- Una foto se abre grande encima de donde se está (`AmpliarFoto` y `FotoProducto` en `web/src/FotoProducto.tsx`), no en otra pestaña.

## Cómo se arma

- Colores, bordes y letra salen de los tokens de `web/src/styles.css`. No se escribe un color a mano en un componente.
- Se prueba en claro, oscuro y contraste, y en el celular: el texto baja de renglón y no se corta. Con movimiento reducido, nada se anima.
- Antes de crear una pieza, buscar si ya existe en `web/src/botones.tsx`, `web/src/vistaControles.tsx`, `web/src/components.tsx`,
  `web/src/lib.tsx` o `web/src/Fecha.tsx`.
- La hoja de estilos es una sola: antes de crear una clase, buscar el nombre en `web/src`, que puede ser de otra pantalla.
- Fechas y montos, con las funciones de `web/src/lib.tsx`. El mes va en letras («03 dic 2026»), así no se confunde con el día.

## Mails

- Texto simple, sin tarjetas, bordes ni fondos de color. Azul solo en los links y rojo solo en el dato que falta.
- Un aviso de cambio nombra qué cambió y dice cómo quedó el resto.
- **Todo mail automático que habla de un PDV lleva el link «Ver el PDV N» y sus productos con cantidad**: los primeros cinco y
  «y N productos más». Si el aviso es de una parte del pedido, los productos son los de esa parte y lo dice. Con más de seis PDV
  en un mail, van en un renglón corrido por PDV. A quien no ve el pedido no se le muestran. Se arma con
  `src/worker/pdvMail.ts`, sin contar dos veces las piezas de un kit ni lo anulado o sacado del pedido.
  `test/avisos-pdv-productos.test.mjs` falla si un aviso nuevo no los trae.
- Las partes comunes están en `src/worker/avisos.ts`.

## Antes de publicar

Todo cambio que se ve lleva una captura, con datos inventados, para que un superadmin la mire antes de publicarlo.
