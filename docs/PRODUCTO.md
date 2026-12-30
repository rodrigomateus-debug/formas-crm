# Producto: cómo se decide qué hace el Hub

Leerlo antes de sumar o cambiar una función. Cómo se ve está en [DISENO.md](DISENO.md); quién ve y hace cada cosa, en
[PERFILES.md](PERFILES.md).

## Menos trabajo para el comercial

- **Precargar todo lo que el Hub ya sabe** y pedir solo lo que falta. Un boceto nuevo, por ejemplo, trae del pedido el producto, su foto
  y la cantidad.
- Si el Hub o Claude pueden hacer algo, lo dejan listo y la persona lo aprueba. No se la manda a hacerlo a mano.
- Una propuesta siempre deja decir que no, elegir otra cosa o posponerla. Lo que ya se resolvió no vuelve a aparecer.
- Antes de sumar una pantalla, ver si alcanza con una que ya existe.
- Los botones conservan su nombre y su lugar. Las vistas y el orden que guardó cada uno se respetan.
- En el Cronograma, un pedido listo para entregar no se repite: lo que le falta se anota en la tarjeta que ya está a la vista ([CRONOGRAMA.md](CRONOGRAMA.md)).

## Sugerir, no decidir

- **Los logos y los bocetos de antes se sugieren**; los aplica una persona ([LOGOS.md](LOGOS.md)).
- El monto y la etapa de un negocio no cambian solos: los cambia el comercial.
- Un mail a un cliente se muestra antes de mandarlo, y el destinatario no se supone.
- Que falte un archivo no quiere decir que no haga falta: «Va sin logo» lo marca una persona ([LOGOS.md](LOGOS.md)).
- Si un dato es dudoso, se pregunta («¿Boceto?») en vez de darlo por bueno.
- Lo que no se puede deshacer pide confirmación. Borrar es archivar.

## De dónde sale cada dato

- **El pedido de Finnegans manda.** Número, productos y anulaciones vienen de ahí, y nadie crea pedidos a mano
  ([PEDIDOS.md](PEDIDOS.md)).
- Desde que un pedido pasa a Producción, su estado sale del de sus productos ([PRODUCCION.md](PRODUCCION.md)).
- Una sincronización no pisa lo que alguien cambió en el Hub.

## Toda función nueva

- **Se maneja también desde Claude**, con los mismos permisos y validaciones que la pantalla, en el mismo PR
  ([CLAUDE.md](CLAUDE.md#todo-el-hub-desde-claude-regla-del-04122026)).
- Dice qué perfiles la ven, crean, editan y borran. El permiso se controla en el servidor, y la pantalla no ofrece lo que el servidor va
  a rechazar.
- Si sale sin terminar o sin uso real, lleva «Beta» ([BETA.md](BETA.md)).
- **No carga la base**: pocas consultas, por índice, y ninguna por cada fila de una lista ([SALUD.md](SALUD.md)).
- Se prueba también con datos guardados antes del cambio.

## Avisos

- Uno por tema, corto y solo a quien le toca.
- Si el tema se resuelve, el aviso o la tarea se cierran solos.
