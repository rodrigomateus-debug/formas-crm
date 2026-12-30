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
- Pasados 30 días, la ficha sugiere volver a investigar. Para no ir de a una está la búsqueda diaria.
- Mientras alguien investiga una empresa, a las demás se les avisa quién es. Se libera al terminar o a las 2 horas.

## La búsqueda diaria

En el Inicio, **Novedades de tus empresas** (en la compu y en el celular). El botón **Activar búsqueda diaria** abre su Claude con un mensaje que
crea una tarea programada, de lunes a viernes a las 7:30. La tarea es siempre igual: llama a `investigacion_hoy` y hace lo que dice. Qué empresas
tocan lo decide el Hub (`src/worker/investigacionDiaria.ts`), así se cambia sin tocar la tarea de nadie.

Cada día hábil salen 3, 5 o 10 empresas, según lo que elija (5 de entrada). Va una de cada motivo por vuelta:

1. Tiene un negocio abierto sin movimiento hace 7 días o más.
2. Le toca comprar: según cada cuánto compra, o porque el año pasado compró en esta época.
3. Se enfrió: está En riesgo, Dormido o Perdido.
4. Es de las que más compran.
5. El resto, primero las que nadie investigó.

- Una empresa no vuelve a salir hasta los 30 días, o 14 si tiene un negocio abierto. De un grupo sale una sola.
- Dos personas no investigan la misma el mismo día. Back office busca las de quienes atiende solo si a ellas no les está corriendo.
- La primera corrida después de activarla sale cualquier día. Las demás, solo días hábiles (feriados del cronograma).
- En el Inicio queda lo de los últimos 7 días hasta que toque **Crear tarea**, **Me sirvió** o **No me sirvió**. Su Claude mira esos votos antes de buscar.
- Si pasan 2 días hábiles sin correr, el Inicio lo avisa. El Hub no ve la tarea de Claude: sabe que corrió porque pregunta qué toca.
- Apagarla en el Hub hace que la tarea termine sin buscar. Para borrarla, hay que hacerlo en Claude.

## Quién

La búsqueda diaria es de cada uno: nadie prende la de otro. No la tienen Producción, Logística, Depósito ni Marketing, y «Solo mira» no la puede
activar. Los administradores ven desde Claude a quién le está corriendo (`investigacion_diaria`).


Lo ve quien ve la empresa, menos Producción, Logística y Depósito, y menos las comerciales en una empresa asignada a otra (PERFILES.md). Investiga, descarta y acepta marcas quien puede cambiar la empresa. Desde
Claude vale lo mismo: `investigacion_empezar`, `investigacion_guardar`, `investigacion_ver` e `investigacion_cambiar` usan las mismas rutas.

Pruebas: `test/informacion-empresas.test.mjs` y `test/busqueda-diaria.test.mjs`.
