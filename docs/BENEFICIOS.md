# Beneficios al personal

Pedido del 29/12/2026: quienes trabajan en la empresa compran productos **sin logo** a precio diferenciado. Esos pedidos siguen el
proceso de siempre, pero no son ventas: van diferenciados, sin comercial y aparte. **Beta** ([BETA.md](BETA.md)).

## Qué es

Un pedido con el tipo «Beneficios al personal» (`tipo_de_pedido`, la constante `BENEFICIO` de `web/src/beneficiosRegla.ts`). Con eso:

- **No tiene comercial.** `updateRecord` no deja ponérselo (409) y ninguna automatización se lo asigna.
- **No cuenta** en EOS y KPIs, dirección, estimación, Prioridades, festejos, números de no conformidades, comparación con el año
  anterior ni `report` del conector (salvo que se agrupe o filtre por el tipo de pedido). No crea las tareas de fotos y reseña, no busca
  negocio y no hace «cliente» a nadie. **Toda cuenta nueva que sume pedidos lleva `sinBeneficiosSql()`.**
- **Sigue igual** en Producción, Cronograma, Depósito, entregas, facturación y cobranza, con la marca «Beneficio».
- Sus productos van **«Va sin logo»** ([LOGOS.md](LOGOS.md)), salvo los que tienen boceto, logo elegido o costo de logo en la tienda, o
  si el pedido dice `con_logo`. Se cambia producto por producto, como siempre.

## Cómo se reconoce

Al entrar de Finnegans (`pedidosfin.ts`), contra la lista de personas (`personal`): nombre, documento, cuándo entró y cuándo se fue.

| Qué coincide | Qué pasa |
|---|---|
| El documento, es de Formas Shop, sin comercial y dentro de las fechas | Queda en Beneficios solo |
| El documento, con algo raro (comercial, otra unidad, fuera de fechas) | Entra como siempre y pregunta |
| Solo el nombre, y falta un documento para comparar | Entra como siempre y pregunta |
| El nombre, con otro documento | Es otra persona: nada |

Lo que decide una persona no se vuelve a tocar. Cargar a alguien en la lista no cambia los pedidos que ya estaban.

## Dónde se ve

- **Pedidos**: no aparecen mezclados. El botón «Beneficios al personal» muestra solo esos; al buscar o filtrar por el tipo, aparecen.
- **Ficha**: la marca y, si hay dudas, «¿Es de Beneficios al personal?». En «⋯», ponerlo o sacarlo.
- **Producción**: «Con los demás», «Solo beneficios» o «Sin beneficios»; se guarda en la vista.
- **Configuración → Beneficios al personal**: lo que falta confirmar y la lista de personas.

**Volver atrás**: al ponerlo se guarda el comercial y el tipo que tenía (`beneficio_pedido.owner_antes`, `tipo_antes`); al sacarlo vuelve
así. Ninguna de las dos cosas mueve «Última modificación».

## Permisos y datos personales

Ponerlos, sacarlos y la lista: administradores y Back office; la pestaña de Configuración, solo administradores. El resto ve la marca y
nada más. La lista vive solo en la base: **ni nombres ni documentos van en el código, las pruebas o los PR**.

Conector: `beneficios_personal` (ver), `beneficios_pedidos` (poner y sacar), `beneficios_personas`; `produccion` acepta `beneficios`.

## Límites

La venta por vendedora que llega ya sumada de Finnegans (`ventas_vendedoras`) no se ajusta.
