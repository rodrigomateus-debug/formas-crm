# Botones y clickeables del Hub

Regla del 16/12/2026: todo lo que se clickea tiene una sola forma según **lo que hace**, no según la pantalla donde
está. Así se entiende qué hace un botón antes de tocarlo, en la compu, en el celular y en Depósito. El color sigue
siendo solo para estados: el azul lleno marca «lo principal de esta pantalla» y el rojo marca «esto borra».

Basado en las guías públicas de [IBM Carbon](https://carbondesignsystem.com/components/button/usage),
[Red Hat](https://ux.redhat.com/elements/button/guidelines) y
[Apple](https://developer.apple.com/design/human-interface-guidelines/disclosure-controls).

## Los 14 tipos

| Tipo | Para qué | Cómo se escribe |
| --- | --- | --- |
| 1. Acción principal | Lo que más se hace en esa pantalla: crear, guardar, enviar, confirmar | `btn primary` (con `Icon plus` si crea). **Una sola** por pantalla, ventana o panel |
| 2. Acción secundaria | Otras acciones con texto | `btn` (blanco con borde) |
| 3. Acción liviana | Utilidades que no son el foco (Actualizar, Traer pedidos, Sincronizar) | `btn ghost`, con ícono y texto |
| 4. Peligro | Borrar, quitar, anular, descartar | `btn danger` o `btn ghost danger`; rojo lleno solo en el «Sí, borrar» de la confirmación. Siempre con texto |
| 5. Cancelar | Salir sin guardar | `btn`, a la izquierda de la principal, siempre «Cancelar» |
| 6. Botón de ícono | Acciones que todos reconocen | `BotonIcono` (botones.tsx): el texto del cartelito es obligatorio |
| 7. Cerrar | Cerrar panel, aviso o ventana | `BotonCerrar`: la X del juego de íconos, nunca «×» escrito |
| 8. Más opciones | Abrir un menú | `BotonMas`: tres puntos horizontales, a la derecha; nunca «⋮» |
| 9. Agregar en el lugar | Sumar un renglón o ítem dentro de una lista o tarjeta | `BotonAgregar`: liviano, «+» de ícono y «Agregar …» |
| 10. Filtro on/off | Mostrar solo una parte | `ChipFiltro`: chip, prendido = celeste con tilde; nunca botón ni casilla |
| 11. Desplegable de filtro | Elegir un valor | `Select`/`MultiPick`: dice «Campo: valor», mismo peso de letra en todos |
| 12. Cambiar de vista | Ver lo mismo de otra forma | `seg` (Tabla/Tablero, Semana/Día); la elegida en blanco, nunca azul lleno |
| 13. Pestañas | Pasar a otra parte de la sección | `tabs` con raya abajo; no para filtros |
| 14. Mostrar y ocultar | Desplegar detalle | `MostrarOcultar`: flecha a la derecha cerrado, para abajo abierto, con texto «Mostrar …»/«Ocultar …» |

## Reglas que cruzan a todos

- **Ir a otra pantalla es un enlace** (`Link` o `<a>`), nunca un botón. Lo que se clickea es siempre un botón o un
  enlace de verdad (no un `div` con `onClick`), así se llega con el teclado.
- **Filas que abren algo**: `className="fila-clic"` con `{...filaClic(abrir)}` (se resalta al pasar el mouse, se llega
  con Tab y abre con Enter). Si abre otra pantalla, el nombre de la fila es además un `Link` (se puede abrir en otra pestaña).
- **Opciones de menús hechos a mano**: `{...opcionMenu(elegir)}` para que tengan rol de menú y anden con el teclado.
- **Orden**: en la página, la acción principal arriba a la derecha; en ventanas, abajo a la derecha con «Cancelar» a
  su izquierda; lo que borra queda apartado a la izquierda.
- **Textos** de 2 o 3 palabras, con verbo y sin punto: «Crear negocio», «Guardar», «Subir PDF».
- **Tamaños**: normal (36 px), `sm` en tablas y tarjetas (28 px), celular y Depósito 44 px o más para el dedo.
- **Desactivado**: gris con cursor de «no se puede». **Ocupado**: el texto dice qué hace («Guardando…») y el botón
  lleva `aria-busy`.
- El **«Crear» de la barra de arriba** va con borde (secundario): el azul queda para la acción principal de cada
  pantalla (decisión del 16/12/2026).

## Expandir y colapsar todo

El botón de la fila de vista es uno solo, `BotonColapsar` (`vistaControles.tsx`), y **dice lo que va a hacer** (pedido de
Rodrigo del 24/12/2026): «Colapsar productos» cuando están abiertos, «Expandir productos» cuando están cerrados. El texto lo
arma el componente a partir de `abierto`; las pantallas no lo escriben. No se pinta de celeste: no es un filtro.

- **Unos abiertos y otros cerrados**: si queda alguno abierto a la vista, dice «Colapsar» y cierra todos; recién con todos
  cerrados dice «Expandir» (`hayAbiertos`). Vale igual para la flecha del encabezado de la tabla de Producción.
- **Pedidos entregados y anulados**: «Expandir» los deja cerrados, como siempre, salvo que sean los únicos a la vista.
- **Columnas vacías**: «Colapsar vacías» y «Expandir vacías» siguen lo elegido en la vista, no una columna abierta a mano.
- **Lo que se abre de a uno** (un pedido, un PDV, un grupo, los talles, una columna, las direcciones de una empresa) dice lo
  mismo al pasar el mouse, con `verboColapsar`. Lo que muestra un detalle con texto sigue con `MostrarOcultar`.

Prueba: `test/pantalla-colapsar.test.mjs`.

## Depósito

El Depósito usa la misma lógica con botones más grandes para el dedo (48 px los de acción, 44 px los livianos). Dos
diferencias a propósito: el botón grande va primero y «Cancelar» después (se usa con el pulgar, de arriba a abajo), y el
verde marca «está bien» («Todo OK», «Verificar») porque ahí el color es el estado del producto.

## Celular

Mismos tipos con 44 px o más. El selector de vista es `m-seg`, los filtros son `chip` (celestes cuando están
prendidos), lo que despliega lleva la flecha (derecha cerrado, abajo abierto) y lo que lleva a otra pantalla lleva «›» al final.
