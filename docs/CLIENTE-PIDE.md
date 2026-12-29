# Cómo trabaja cada cliente

Pedido de Rodrigo del 29/12/2026, a partir de lo que pidió el Depósito para los rótulos: hay clientes que no reciben la caja sin su
orden de compra o sin sus propios códigos. El Hub lo recuerda por cliente y avisa donde se puede resolver. Por ahora vale para los
rótulos ([ROTULOS.md](ROTULOS.md)); está en beta (`cliente-pide`).

## Qué se anota

| Qué pide | Qué controla el Hub al imprimir |
| --- | --- |
| Orden de compra en el rótulo | Que esté el número |
| Código del cliente en cada producto | Que cada producto de la entrega tenga el suyo |
| Su propia etiqueta en cada bulto | Que se marque que ya está pegada (nuestro rótulo no la reemplaza) |

- Puede valer para el **cliente** (y su grupo, si se marca) o para un **lugar de entrega**: hay depósitos que reciben para varias marcas
  y lo piden a todos los que entregan ahí. Con el lugar, se compara la calle y la altura; el piso o la nave no cambian nada.
- **Lo anota una persona.** El Hub no arma reglas solo. Siempre se ve quién lo anotó, cuándo y, si lo escribió, de dónde salió.
- No es una anotación de Logística, que es texto libre para el que entrega: esto el Hub lo controla.

## Si falta algo, frena con salida

Elegido por Rodrigo el 29/12/2026. No se imprime hasta completarlo o tocar **Imprimir igual y decir por qué**. Queda guardado quién,
cuándo, qué faltaba y el motivo, y vale 12 horas para ese pedido. Al cliente que no pidió nada no se le frena nada.

Lo mismo controla la hoja que arma el servidor (`exigirPide`), así desde el conector tampoco se saltea.

## La orden de compra

En este orden: la que se escribió a mano en el rótulo, la del archivo que cargó el comercial en el pedido y la de Finnegans.

- A Finnegans se le pregunta solo por pedidos Corporate o de clientes que la piden, una vez cada 12 horas por pedido, y nunca demora la
  pantalla más de 4 segundos. «Adjunta» o «En proceso» no son un número: queda vacía.
- Si el campo no viene en la respuesta de Finnegans, no se adivina: se escribe a mano y queda para ese pedido.

## Los códigos y nombres del cliente

- Se cargan al lado de cada producto, o todos juntos con **Pegar códigos del mail o la planilla**: el Hub los empareja por nombre y
  cantidad, y lo que no está claro lo deja sin elegir.
- Quedan **para ese cliente** y vienen solos en el próximo pedido, con la fecha de donde salieron, porque algunos dan un código nuevo en
  cada compra. Los talles de un producto comparten código.
- Si un pedido trae dos productos con el mismo nombre y códigos distintos, salen impresos como se escribieron pero no se recuerda
  ninguno: mejor pedirlos de nuevo que poner el de otro.

## Dónde se ve y quién puede

- **Al imprimir** (Depósito, Cronograma y Rotulador): Depósito, Logística, Producción y administradores completan y anotan. Quita una
  regla quien la anotó, Logística, Producción o un administrador.
- **En la ficha de la empresa**, «Cómo trabaja este cliente»: la ve quien ve la empresa (menos Marketing) y la cambia quien puede editarla.
- **Desde Claude**: `deposito_rotulo_cliente` (ver, completar, anotar, quitar) y `etiqueta` en las dos de rótulos, con los mismos permisos.

## Por dentro

`web/src/rotuloPide.ts` (las reglas, sin pantalla), `src/worker/clientePide.ts`, `web/src/rotuloCliente.tsx` (los campos, compartidos por
las dos pantallas) y `web/src/pages/ComoTrabaja.tsx`. Tablas `cliente_pide`, `cliente_codigos`, `rotulo_oc` y `rotulo_igual` (migración
0239). Pruebas: `test/cliente-pide.test.mjs`.

Para sumar otro pedido (horario, remito firmado, facturación) se agrega a `TIPOS_PIDE`, con dónde se controla.
