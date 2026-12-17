# Salud del Hub

Pedido de Rodrigo del 17/12/2026: «¿hacemos un sistema de chequeo de bugs que se autosolucionen?». Varios errores los
encontraba él antes que nosotros. El sistema va en cuatro partes, un PR cada una:

1. **Registro de errores** (este documento, `src/worker/errores.ts`).
2. **Chequeos de datos** de madrugada (`src/worker/chequeos.ts`): archivados o combinados que siguen referenciados, duplicados, huérfanos.
3. **Prueba de humo** en producción después de cada deploy (`scripts/humo.mjs`, `.github/workflows/humo.yml`).
4. **Guardia de Claude**: una tarea programada (de lunes a viernes) que lee lo que juntan las partes 1 a 3, abre un PR con
   el arreglo y su prueba y le avisa a Rodrigo. **Nunca mergea**: lo que llega a main sigue necesitando su «pasalo a main». Los
   arreglos de datos los propone y espera su OK (decisión de Rodrigo del 17/12/2026).

## Parte 1: registro de errores

Cada error queda en la tabla `hub_errores`, agrupado por **firma**: origen + ruta + mensaje, sin las palabras que tienen
números (ids, números de pedido o de PDV, fechas). Así «Pedido 31923 no encontrado» y «Pedido 32087 no encontrado»
son uno solo, con cuántas veces pasó, la primera y la última vez, quiénes lo tuvieron (hasta 20) y el último detalle (stack).

| Origen | De dónde sale |
| --- | --- |
| Servidor | Una ruta que contestó 500 (`app.onError` en `index.ts`). Los 400/403/404 son respuestas, no errores. |
| Pantalla | Algo que se rompió en el navegador: `web/src/errores.ts` (errores y promesas sin atrapar) y `ErrorPantalla.tsx` (una pantalla que no se pudo dibujar, que ahora muestra «Algo falló en esta pantalla» con «Recargar» en vez de quedar en blanco). |
| Tarea programada | Lo que falla en el cron (`safe` en `index.ts`), con la corrida en que pasó. |
| Claude | Una herramienta del conector que falló por algo que no es un permiso o una validación (`mcp.ts`). |

Para no sumar ruido ni carga:

- Con la base sobrecargada no se anota nada (los 429 de «mucha carga» no son errores del código, y escribir sería
  sumarle carga). Anotar nunca rompe lo que se estaba haciendo.
- En cada instancia del Worker, el mismo error se escribe como mucho una vez cada 15 segundos; las veces que no se
  escribieron se suman en la próxima.
- La pantalla avisa el mismo error una sola vez por página abierta, como mucho 10, y no avisa lo que no es del Hub
  (extensiones, «Script error.», el aviso del ResizeObserver, «Sin conexión»). Los errores de la API no los avisa la
  pantalla: si fueron del servidor, ya los anotó él.
- Lo que va después de «?» en la ruta no se guarda (puede tener datos).
- Una vez por día (4:10 de Buenos Aires) se borran los resueltos de hace más de 60 días y los que no pasan hace 90.

Marcar **Resuelto** (con una nota, por ejemplo el PR) lo saca de «Abiertos». Si vuelve a pasar, se reabre solo y dice
«Volvió a pasar».

### Quién lo ve

- **Configuración → Salud del Hub**: solo administradores (como toda Configuración). Ven y marcan resuelto o reabren.
- **Avisar un error de la pantalla** (`POST /api/errores`): cualquier usuario con sesión, también «Solo mira», Depósito
  y quien está en «Ver como» (se anota a la persona de verdad). No cambia datos.
- **Claude** (`saludMcp.ts`): `salud_errores` (la lista, con `estado` y `origen`) y `salud_error_marcar` (resuelto o
  reabrir, con nota). Solo administradores, por las mismas rutas que la pantalla.

Prueba: `test/salud-errores.test.mjs` (usa `GET /api/salud/probar-error`, que solo existe en desarrollo).

## Parte 2: chequeos de datos

Todos los días a las 4:20 de Buenos Aires (cron de `index.ts`) corre cada chequeo, uno por vez: un conteo y hasta 10
ejemplos con su link. El resultado queda en `salud_chequeos` y se ve arriba de los errores en Configuración → Salud del
Hub («Bien» o cuántos y desde cuándo). «Correr ahora» los vuelve a correr (como mucho una vez por minuto).

| Chequeo | Qué busca | Arreglo |
| --- | --- | --- |
| `opciones_empresa_combinada` | Proveedor o impresor de Producción atado a una empresa que se combinó | Pasarlo a la empresa que quedó |
| `opciones_empresa_archivada` | Proveedor o impresor atado a una empresa archivada (sin combinar) | A mano |
| `subarticulos_sin_articulo` | Pieza de kit cuyo artículo ya no está en Producción | A mano |
| `pdv_repetido` | El mismo pedido con dos PDV del mismo número (lo del 31923) | A mano |
| `cuit_repetido` | Empresas activas con el mismo CUIT (escrito con o sin guiones) | A mano (combinar) |
| `asociaciones_a_combinados` | Asociaciones que siguen apuntando al registro que se combinó | Pasarlas al que quedó, como al combinar |
| `produccion_de_pedido_combinado` | PDV o artículos de un pedido que se combinó en otro | A mano |

**Nada se arregla solo** (decisión de Rodrigo del 17/12/2026). Solo los chequeos con arreglo seguro muestran
«Arreglar», que pide confirmación, lo aprieta un administrador y queda quién, cuándo y cuántos. Para sumar un chequeo,
se agrega a `CHEQUEOS` en `chequeos.ts` con su prueba en `test/salud-chequeos.test.mjs`. Si un chequeo falla, los demás
siguen y el error queda en Salud del Hub como tarea programada.

- **Quién**: solo administradores (pantalla y API).
- **Claude**: `salud_chequeos` (con `correr: true` para correrlos antes) y `salud_chequeo_arreglar` (solo los que tienen
  arreglo y solo si el usuario lo pide), por las mismas rutas.

## Parte 3: prueba de humo

Después de cada publicación (cuando «Probar y publicar» termina bien en main), cada mañana hábil a las 7:30 y a mano
(GitHub → Actions → «Prueba de humo»), un navegador abre las pantallas principales de producción con el token de un
administrador (`CRM_TOKEN`, el mismo de los otros workflows) **solo para mirar**: no aprieta nada. En cada una revisa que
se dibuje (que no quede cargando ni muestre «Algo falló en esta pantalla»), que no haya errores de JavaScript y que la
API no conteste 500. El token va solo en las llamadas a `/api` del Hub, nunca a otros sitios.

El resultado queda arriba de todo en Configuración → Salud del Hub (cuándo, cuántas pantallas, qué falló, la versión y el
link a la corrida) y cada problema en los errores, con origen «Prueba de humo». Si algo falla, el workflow queda en rojo
y GitHub avisa. No vuelve atrás la publicación: eso lo decide una persona.

- Las pantallas están en `PANTALLAS` de `scripts/humo.mjs`. Una pantalla nueva de todos los días se suma ahí.
- Cuesta unos 3 minutos de GitHub Actions por corrida.
- **Quién**: guardar el resultado y anotar errores como «humo», solo administradores. **Claude**: `salud_humo`.

## Parte 4: guardia de Claude

Una tarea programada de Claude (en el proyecto «Formas Hub» de Rodrigo) corre **de lunes a viernes a las 8:17 de Buenos
Aires** con el conector Formas_Hub (token de administrador) y acceso a este repositorio:

1. Lee la última prueba de humo (`salud_humo`), los chequeos de datos (`salud_chequeos`), los errores abiertos
   (`salud_errores`) y las corridas de GitHub Actions que fallaron en main en las últimas 24 horas.
2. Elige hasta 3 errores para arreglar (los que más se repiten, a más personas o que volvieron a pasar), salteando los que ya
   tienen un PR abierto en su nota.
3. Por cada uno: busca la causa en el código, arma el arreglo con su prueba en `test/`, corre esas pruebas y abre **un PR
   por arreglo** (con «Qué más revisé», perfiles y conector, como cualquier PR). Le pone a Rodrigo de asignado y anota el PR
   en la nota del error (`salud_error_marcar` con `resuelto: false`), así al día siguiente no lo repite.
4. **Chequeos de datos con algo** (pedido de Rodrigo del 17/12/2026: «que el chequeo de madrugada tenga un PR listo con
   las correcciones»): arma **un PR por día** con una migración de corrección genérica (sin nombrar registros; para los
   chequeos con arreglo, el mismo SQL de `chequeos.ts`) y, si encuentra por qué pasó, el arreglo del código con su prueba.
   Los datos se corrigen recién cuando Rodrigo publica ese PR. Lo que necesita criterio (mismo CUIT, PDV repetido,
   empresa archivada con opciones) no lo corrige: lo lista para revisar a mano.
5. **No mergea nunca** y **no cambia datos directamente**: cada PR espera el «pasalo a main» de Rodrigo.
6. Le deja un resumen corto en el hilo «Proponer sistema de detección de bugs» y un aviso al celular. Si está todo bien,
   lo dice en una línea.

La tarea se cambia o se apaga desde la lista de tareas programadas de Claude. Cuesta una sesión de Claude por día hábil,
de la suscripción de Rodrigo.

## Freno del conector y prueba de índices (plan unificado, PR E)

Pedido de Rodrigo del 17/12/2026: controlar la solidez de la base de todo el Hub «para evitar con tiempo problemas
estructurales de escalabilidad», y que el Hub «nunca debería dejar de funcionar».

**Freno de escrituras del conector** (`src/worker/frenoConector.ts`). El 17/12 a las 19:45 UTC un hilo hizo ~470
llamadas del conector en 2 minutos y la base quedó ocupada para todos. Ahora las herramientas que escriben aceptan hasta
60 cambios por minuto por persona (límite de pedidos de Cloudflare, binding `FRENO_CONECTOR` en `wrangler.jsonc`). Si
alguien se pasa, la llamada espera hasta ~12 s a que se libere el cupo; si sigue pasado, contesta «Andá más despacio…»
sin tocar la base y sugiere usar una herramienta en lote. Las herramientas de solo lectura no se frenan. Sin el binding,
o si el freno mismo falla, el conector sigue andando.

**Prueba de índices** (`test/indices-regla.test.mjs`, corre con `npm test` antes de cada publicación). Arma una base
vacía con todas las migraciones y pide el plan de cada consulta escrita tal cual en `src/worker`. Falla si una consulta
nueva recorre entera (SCAN) una tabla que crece con el uso (lista `GRANDES`): hay que agregarle un índice en una
migración. Los 17 recorridos que ya estaban el 17/12 están en `PENDIENTES` (por archivo y tabla), que solo puede
achicarse. Un recorrido a propósito (una limpieza que lee todo) se marca con `-- recorre: motivo` dentro de la consulta.
No ve las consultas armadas con `${}`; esas las mira el informe diario (consultas más pesadas en producción).
