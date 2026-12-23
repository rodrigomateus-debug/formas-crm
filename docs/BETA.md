# Beta: lo que está en prueba

Pedido de Rodrigo del 23/12/2026: que se vea claro qué está en prueba y que la etiqueta salga «inteligentemente».

**Una sola lista, `src/worker/betaLista.ts`.** De ahí salen la etiqueta «Beta», el panel «En beta» de Salud del Hub, el aviso y lo
que ve Claude. Cada función tiene su nombre, desde cuándo está en prueba y qué tiene que pasar para darla por terminada.

## La regla

- **Entra** lo nuevo que se publica sin terminar o que todavía no se probó con uso real: algo apagado, con partes pendientes o que
  escribe afuera (mails, Finnegans) y nadie usó de verdad.
- **No entra** un arreglo, un cambio chico ni algo terminado. Si todo dice «Beta», no dice nada: ante la duda, se le pregunta a Rodrigo.
- **Sale** cuando lo decide un superadmin. Nada sale solo, tampoco si ya cumplió todo.

## Poner algo en beta

En el mismo PR que lo publica:

1. Sumarlo a `BETA` con sus criterios. Lo que se puede medir va con `sql` (uso real, resultado, errores); lo que falta construir, con
   `hecho: false`, y el PR que lo completa lo pasa a `true`. Consultas livianas, por índice.
2. Poner `<Beta de="clave" />` (`web/src/beta.tsx`) en el menú, en el título y en la celular si está ahí. Si no
   tiene pantalla propia, va sin `ruta` y con la etiqueta en el título de su ventana (`tag` de `Modal`).

`test/beta.test.mjs` falla si una función de la lista no tiene etiqueta en ninguna pantalla o no tiene criterios.

## Cómo sale

1. Todas las madrugadas (4:20) el Hub mide los criterios. La primera vez que una función cumple todo, les avisa a los superadmins en la
   campanita. La guardia de Claude lo lee en `salud_resumen` (`beta`) y también lo propone.
2. Un superadmin toca **Sacar de beta** en Configuración → Salud del Hub. La etiqueta desaparece para todos la próxima vez que abran o
   recarguen el Hub, sin publicar nada. Si todavía falta algo, lo dice y pide confirmar. «Volver a beta» lo deshace.
3. Cuando ya no hay dudas, un PR cualquiera borra la función de la lista; los `<Beta>` que queden no muestran nada y se sacan al pasar.

Lo que se guarda (settings `beta`) vale para ese `desde`: si una función vuelve a entrar en beta, se le pone una fecha nueva.

## Quién

| | Ve la etiqueta | Ve qué le falta | Saca o vuelve a poner |
|---|---|---|---|
| Todos los perfiles | En las pantallas que su perfil ya ve | No | No |
| Administradores | Sí | Sí | No |
| Superadmins | Sí | Sí | Sí |

Desde Claude: `funciones_beta` (todos; los criterios, administradores) y `beta_cambiar` (superadmins, solo si lo piden).
