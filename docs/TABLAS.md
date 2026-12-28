# Tablas del Hub

Regla del 17/12/2026. Pedido de Rodrigo, mirando «Proveedores e impresores»: «que se pueda ordenar por columna. De hecho
tenemos que hacer una regla para las tablas, que este tipo de cosas obvias como ordenar por columnas no se nos pasen».

Toda lista en tabla del Hub cumple lo de abajo. Lo que es obvio en una planilla (ordenar, buscar, ver el encabezado al
bajar, saber cuántos hay) tiene que estar siempre, sin que nadie lo pida. Va junto con [BOTONES.md](BOTONES.md).

## Lo que tiene toda tabla

| # | Qué | Cómo se hace |
| --- | --- | --- |
| 1 | **Ordenar por cualquier columna** con un clic en el encabezado; el segundo clic da vuelta el orden | `useOrden` + `ThOrden` de `web/src/tablas.tsx` (abajo). La prueba `test/tablas-regla.test.mjs` falla si una tabla nueva no se puede ordenar |
| 2 | **Buscador** arriba a la derecha ([DISENO.md](DISENO.md#listas-y-filtros)), que no distingue tildes ni mayúsculas | `input.input` con `placeholder="Buscar …"`. Si la lista viene del servidor, la búsqueda va por la columna `busqueda` (ver buscador-sin-tildes) |
| 3 | **Encabezado fijo** al bajar | `table.grid` dentro de `div.table-wrap` con alto: `list-fixed` en las listas grandes, `tabla-alta` en las demás |
| 4 | **Total en la barra de abajo**, no en el título | `BarraPie` (o `BarraVista` si tiene vistas) de `web/src/vistas.tsx`: «53 impresores», y «4 de 53» cuando se busca o filtra |
| 5 | **Vacío con mensaje** que dice por qué no hay nada | Una fila `td.vacio-tabla`: «Ningún impresor con "xx".» si es por la búsqueda o un filtro; «Todavía no hay …» si no hay nada |
| 6 | **Columnas y vistas guardables**, donde aplique | En las listas grandes (Contactos, Empresas, Negocios, Pedidos, Producción): vistas con `BarraVista` (ver guardar-vistas). En las chicas alcanza con que el orden quede guardado (`useOrden` con `guardar`) |
| 7 | **Celular** | La tabla se desplaza para el costado dentro de `table-wrap`; la primera columna (el nombre) queda fija si hay muchas columnas. Si la pantalla se usa mucho en la calle, tiene su versión en `web/src/movil` (ver MOVIL.md) |
| 8 | **Desde Claude** | La herramienta del conector devuelve la misma lista; si la lista es grande (paginada), acepta el mismo orden que la pantalla |

## Ordenar: cómo se usa

```tsx
import { useOrden, ThOrden, ariaSort } from '../tablas';

const { filas, orden, setOrden } = useOrden(visibles, {
  nombre: (o) => o.nombre,
  usos: (o) => o.usos,
}, { col: 'nombre', dir: 'asc' }, 'proveedores-impresor');   // el último: nombre para guardar el orden en el navegador

<th aria-sort={ariaSort(orden, 'nombre')}><ThOrden col="nombre" orden={orden} onOrden={setOrden}>Nombre</ThOrden></th>
<th className="numcol" aria-sort={ariaSort(orden, 'usos')}><ThOrden col="usos" orden={orden} onOrden={setOrden}>En productos</ThOrden></th>
{filas.map(…)}
```

- Primer clic: textos y fechas de la A a la Z (o más viejo primero); **números de mayor a menor**, que es lo que se busca
  casi siempre. El segundo clic da vuelta.
- Lo vacío queda **siempre al final**, en los dos sentidos.
- Los textos se comparan como en castellano: sin mayúsculas ni tildes, y «Pedido 9» antes que «Pedido 10».
- El valor de cada columna es el que se lee, no el interno: si la celda muestra el nombre de la empresa, se ordena por
  ese nombre.
- La flecha gris «↕» aparece al pasar el mouse (y siempre en el celular); la azul ▲/▼ dice por dónde está ordenado.
- El encabezado es un botón: se llega con Tab y se ordena con Enter.
- Las listas que traen las filas de a páginas ordenan en el servidor: ObjectIndex y Producción (el orden viaja en la vista),
  Tareas, Consultas y la supresión de Email marketing (`useOrdenServidor`, con `orden` y `dir` también en el conector).

## Cuándo una tabla no se ordena

Solo si no es una lista: el detalle de una factura, una tabla dentro de un mail, las etapas en el orden del embudo, un
cuadro de pocos números fijos. Se marca en el `<table>` con `data-sin-orden="motivo"`, con el motivo escrito. Cualquier
otra tabla sin orden hace fallar `test/tablas-regla.test.mjs`.

Las tablas que existían el 17/12/2026 se arreglaron en tres tandas (#402, #409 y la tanda 3), y `PENDIENTES` de esa prueba
quedó vacía. Una tabla nueva nunca entra ahí: se ordena o lleva `data-sin-orden` con su motivo.

Los tableros (Inicio de Dirección y de Producción, Rendimiento) ordenan sus rankings como cualquier lista, sin buscador ni
total abajo: el total ya está en la fila «Total» o en los números de arriba.
