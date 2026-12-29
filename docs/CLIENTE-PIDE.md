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
- **Lo confirma una persona.** El Hub pregunta y sugiere, pero no arma reglas solo. Siempre se ve quién lo anotó, cuándo y, si lo escribió, de dónde salió.
- No es una anotación de Logística, que es texto libre para el que entrega: esto el Hub lo controla.

## Cómo aprende el Hub

Rodrigo, 29/12/2026: «acordate que lo estamos armando para que eso se aprenda en el Hub». Lo que no se sabe se le pregunta a quien está
por imprimir, que es quien lo puede saber. **Una sola pregunta por vez**, no frena la impresión y al contestar no se corre nada.

| Pregunta | Cuándo aparece | Con «Sí» |
| --- | --- | --- |
| ¿Acá también piden…? | El cliente lo pide en otra dirección suya, o lo pide otro lugar donde recibe el mismo depósito (en la libreta, el nombre entre paréntesis) | Queda la regla para esta dirección, con el mismo alcance |
| ¿Este cliente pide siempre…? | Se cargó a mano la orden de compra o los códigos en 3 pedidos suyos, o hubo una no conformidad que habla del rótulo | Queda la regla para el cliente |
| ¿Todavía piden…? | Se imprimió sin eso en 3 pedidos. Solo la ve quien puede quitar la regla | Vuelve a contar de cero; con «No», la regla se quita |

- Queda quién contestó y cuándo. **Sí** y **No** no se vuelven a preguntar; **No sé** no se le repite a esa persona, pero sí a otra.
- Los «No» se ven, y se corrigen, en «Lo que pide siempre este cliente» al imprimir y en la ficha: al quitarlos, se vuelve a preguntar.
- De una no conformidad se dice solo que hubo una y la fecha: no todos los que imprimen la pueden ver.
- Si calcular las preguntas falla, el rótulo sale igual.

## Buscar los códigos en la orden de compra y los mails

El botón **Buscar códigos en la orden y los mails** le pide a Claude que lea la orden adjunta en el pedido (PDF o foto, hasta 3) y los mails
recibidos en los últimos 60 días del pedido, del cliente y de la empresa que recibe, si la libreta la tiene. Van solo los que hablan de códigos.

- **Propone**: muestra cada código con su producto y de dónde salió, y se usa lo que la persona deja marcado. No guarda ningún código solo.
- Un código o una orden que dice salir de un mail tiene que estar escrito en ese mail; si no, se descarta. En un PDF o una foto no se puede comprobar.
- **El Depósito no ve los mails**: ve el código, el nombre, el número de la orden y la fecha del mail.
- Corre solo al tocar el botón, porque cada lectura se cobra. Si nada cambió, repite la anterior sin volver a leer.
- **Tope de gasto**: 20 lecturas por día en todo el Hub y 3 por pedido (`TOPE_LECTURAS` y `TOPE_PEDIDO` en `clienteLee.ts`), y no lee una
  orden de más de unos 60.000 tokens. Una lectura común cuesta alrededor de US$ 0,10 y la más grande posible, unos US$ 0,40 (estimado con los
  precios de Claude Opus 5.5 de diciembre de 2026, sin medir). Lo que gastó cada una queda en `cliente_lecturas_usos`.

## Si falta algo, frena con salida

Elegido por Rodrigo el 29/12/2026. No se imprime hasta completarlo o tocar **Imprimir igual y decir por qué**. Queda guardado quién,
cuándo, qué faltaba y el motivo, y vale 12 horas para ese pedido. Al cliente que no pidió nada no se le frena nada.

Lo mismo controla la hoja que arma el servidor (`exigirPide`), así desde el conector tampoco se saltea.

Lo anotado para un lugar viaja en todos los pedidos, porque la dirección se puede cambiar en la pantalla, y rige solo si la entrega va a esa
calle y altura (`vigentes`). En el conector, `vale_aca` dice cuáles rigen. Quien use `pide` en el servidor tiene que filtrar igual.

## La orden de compra

En este orden: la que se escribió a mano en el rótulo, la del archivo que cargó el comercial en el pedido y la de Finnegans.

- A Finnegans se le pregunta solo por pedidos Corporate o cuando la piden en esa entrega (el cliente o el lugar), una vez cada 12 horas por pedido, y nunca demora la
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
- **Contestar y buscar códigos**: los mismos. Corrige una respuesta quien la dio, Logística, Producción o un administrador.
- **En la ficha de la empresa**, «Cómo trabaja este cliente»: la ve quien ve la empresa (menos Marketing) y la cambia quien puede editarla.
- **Desde Claude**: `deposito_rotulo_cliente` (ver, completar, anotar, quitar, contestar una pregunta u olvidar una respuesta), `deposito_rotulo_leer` (busca los códigos y propone) y `etiqueta` en las dos de rótulos, con los mismos permisos.

## Por dentro

`web/src/rotuloPide.ts` (las reglas, sin pantalla), `src/worker/clientePide.ts`, `web/src/rotuloCliente.tsx` (los campos, compartidos por
las dos pantallas) y `web/src/pages/ComoTrabaja.tsx`. Tablas `cliente_pide`, `cliente_codigos`, `rotulo_oc` y `rotulo_igual` (migración
0239). Lo que aprende: `src/worker/clienteAprende.ts`, tablas `cliente_respuestas` y `cliente_senales`; la lectura: `src/worker/clienteLee.ts`,
tabla `cliente_lecturas` (migración 0240). Pruebas: `test/cliente-pide.test.mjs`.

Para sumar otro pedido (horario, remito firmado, facturación) se agrega a `TIPOS_PIDE`, con dónde se controla.
