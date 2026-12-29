# Información de las empresas

Idea del buzón y pedido de Rodrigo del 29/12/2026: que cada ejecutiva sepa más de las empresas que atiende, sin gastar créditos de la API.
Investiga el Claude de cada una, con su propia suscripción. El Hub no llama a la IA: da la lista de lo que hay que buscar, controla lo que
llega y lo muestra. Está en beta (`informacion-empresas`).

## Cómo se usa

1. En la ficha de la empresa, pestaña **Información**, se toca **Investigar con mi Claude**. Si quiere, escribe antes algo puntual.
2. Se abre su Claude con el pedido escrito y ella lo manda. El Hub no puede arrancar solo el Claude de nadie.
3. Su Claude pide la lista (`investigacion_empezar`), busca en internet y guarda (`investigacion_guardar`).
4. Al volver a la pestaña, lo encontrado ya está. Un posible pedido se convierte en tarea o se descarta.

Si no tiene su Claude conectado con el Hub, el botón abre «Conectar con Claude».

## Qué se busca

| Qué | Cómo se controla |
| --- | --- |
| Posibles pedidos | Fecha, fuente con link y qué ofrecerle. Si vence, sale solo de la ficha al pasar el día |
| Novedades | De los últimos 90 días, con fecha y fuente. Después dejan de mostrarse |
| Datos de la empresa | A qué se dedica, tamaño, sedes, fechas y eventos, qué área compra. Uno de cada uno: el nuevo reemplaza al anterior |
| Marcas | Claude las propone y una persona las acepta. Recién ahí pasan al campo «Marcas», que también sirve para buscar |
| Otros datos | Lo que ella le pida aparte |

La lista y las reglas están en `src/worker/investigacion.ts` (`CHECKLIST` y `REGLAS`).

- **No se repite.** Claude recibe lo ya guardado y lo descartado. Además, el Hub rechaza el mismo link o el mismo título.
- **No se inventa.** Lo que no encontró se guarda como «no encontró».
- **No se pisa nada cargado a mano.**
- **No va nada de mails ni de Drive**: esto lo ve todo el que ve la empresa. Tampoco nada personal de los contactos.
- «Cómo te compra» lo calcula el Hub con sus pedidos y negocios, sin IA, y cuenta solo los que ve cada persona.
- Pasados 30 días, la ficha sugiere volver a investigar. No hay tareas programadas.
- Mientras alguien investiga una empresa, a las demás se les avisa quién es. Se libera al terminar o a las 2 horas.

## Quién

Lo ve quien ve la empresa, menos Producción, Logística y Depósito. Investiga, descarta y acepta marcas quien puede cambiar la empresa. Desde
Claude vale lo mismo: `investigacion_empezar`, `investigacion_guardar`, `investigacion_ver` e `investigacion_cambiar` usan las mismas rutas.

Prueba: `test/informacion-empresas.test.mjs`.
