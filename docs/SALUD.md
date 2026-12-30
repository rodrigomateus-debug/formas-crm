# Salud del Hub

Pedido de Rodrigo del 17/12/2026: «¿hacemos un sistema de chequeo de bugs que se autosolucionen?». Varios errores los
encontraba él antes que nosotros. El sistema va en cinco partes, un PR cada una (la quinta, pedida el mismo día, en tres PRs):

1. **Registro de errores** (este documento, `src/worker/errores.ts`).
2. **Chequeos de datos** de madrugada (`src/worker/chequeos.ts`): archivados o combinados que siguen referenciados, duplicados, huérfanos.
3. **Prueba de humo** en producción después de cada deploy (`scripts/humo.mjs`, `.github/workflows/humo.yml`).
4. **Guardia de Claude**: una tarea programada (de lunes a viernes) que lee lo que juntan las partes 1 a 3, abre un PR con
   el arreglo y su prueba y le avisa a Rodrigo. **Nunca mergea**: lo que llega a main sigue necesitando su «pasalo a main». Los
   arreglos de datos los propone y espera su OK (decisión de Rodrigo del 17/12/2026).
5. **Solidez de la base** (`src/worker/saludBase.ts`, `scripts/base.mjs`): ver venir los problemas de escala de D1.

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
- Si D1 corta la respuesta de una lectura a la mitad («ReadableStream… disconnected prematurely»), se trata igual: 429 y la
  pantalla o el conector la vuelven a pedir solos. En un cambio (POST, PUT, PATCH, DELETE) sigue siendo un error anotado,
  porque no se sabe si llegó a guardarse.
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
| `pdv_repetido` | El mismo pedido con dos PDV del mismo número (lo del 31923) | «Arreglar» saca el que en ClickUp está archivado o borrado (si los dos siguen activos, no toca nada); archivar el que sobra en ClickUp primero |
| `cuit_repetido` | Empresas activas con el mismo CUIT (escrito con o sin guiones) | A mano (combinar) |
| `asociaciones_a_combinados` | Asociaciones que siguen apuntando al registro que se combinó | Pasarlas al que quedó, como al combinar |
| `logos_empresa_combinada` | Logos guardados en una empresa que se combinó en otra (no se ofrecen en la que quedó) | Pasarlos a la que quedó; si ya tiene principal, sigue ese |
| `produccion_de_pedido_combinado` | PDV o artículos de un pedido que se combinó en otro | A mano |
| `datos_de_combinados` | Muestras, no conformidades, encargos, notas, direcciones y demás que quedaron en un registro combinado en otro, con cuántos hay de cada tipo | Pasarlos al que quedó, igual que al combinar; si el que quedó ya tiene lo suyo, no se toca |

**Nada se arregla solo** (decisión de Rodrigo del 17/12/2026). Solo los chequeos con arreglo seguro muestran
«Arreglar», que pide confirmación, lo aprieta un administrador y queda quién, cuándo y cuántos. Qué pasa al combinar dos
registros está en una sola lista (`src/worker/combinar.ts`), que usan `mergeRecords` y `datos_de_combinados`:
`test/combinar-todo.test.mjs` falla si una tabla nueva apunta a un registro y no está ahí. Para sumar un chequeo,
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
3. Por cada uno: busca la causa en el código (primero en [BUGS.md](BUGS.md), por si ya pasó algo parecido), arma el arreglo
   con su prueba en `test/`, suma o completa su entrada en ese registro, corre las pruebas y abre **un PR por arreglo** (con «Qué más revisé», perfiles y conector, como cualquier PR). Le pone a Rodrigo de asignado y anota el PR
   en la nota del error (`salud_error_marcar` con `resuelto: false`), así al día siguiente no lo repite.
4. **Chequeos de datos con algo** (pedido de Rodrigo del 17/12/2026: «que el chequeo de madrugada tenga un PR listo con
   las correcciones»): arma **un PR por día** con una migración de corrección genérica (sin nombrar registros; para los
   chequeos con arreglo, el mismo SQL de `chequeos.ts`) y, si encuentra por qué pasó, el arreglo del código con su prueba.
   Los datos se corrigen recién cuando Rodrigo publica ese PR. Lo que necesita criterio (mismo CUIT, PDV repetido,
   empresa archivada con opciones) no lo corrige: lo lista para revisar a mano.
   Además mira `beta` en `salud_resumen`: si una función ya cumplió todo (`lista`), le propone a Rodrigo sacarla de beta y espera su OK;
   si lleva más de 60 días en prueba, le dice qué le falta ([BETA.md](BETA.md)).
5. **No mergea nunca** y **no cambia datos directamente**: cada PR espera el «pasalo a main» de Rodrigo.
6. Le deja un resumen corto en el hilo «Proponer sistema de detección de bugs» y un aviso al celular. Si está todo bien,
   lo dice en una línea.

La tarea se cambia o se apaga desde la lista de tareas programadas de Claude. Cuesta una sesión de Claude por día hábil,
de la suscripción de Rodrigo.

## Parte 5: solidez de la base

Pedido de Rodrigo del 17/12/2026: «agreguemos al control de bugs un control de la robustez y solidez de la base de TODO el
hub, para evitar con tiempo problemas estructurales de escalabilidad». Ese día hubo 429 («La base del CRM está con mucha
carga») por una carga masiva del conector. Eligió hacerlo en tres PRs:

1. **Informe diario** (este): el workflow «Solidez de la base» (`.github/workflows/solidez-base.yml`, 4:40 de Buenos Aires y a
   mano) lee con la API de Cloudflare (solo lectura) el tamaño de la base, los totales por día, los minutos de más carga y
   las 25 consultas que más tiempo de base se llevaron en 24 horas, y lo manda a `POST /api/salud/base`. El Hub le suma lo
   que solo se ve desde adentro: filas por tabla (`max(rowid)`, instantáneo, no descuenta lo borrado) y el plan de cada
   consulta (`EXPLAIN QUERY PLAN`, que no la corre; solo una sentencia de datos, con los valores en NULL). Además, cada
   corrida de las tareas programadas deja cuánto tardó y sus 5 pasos más lentos en `salud_corridas` (7 días).
2. **«Base ocupada», Worker y tareas paradas** (PR A del plan unificado). Cada 429 por D1 se cuenta en Analytics Engine
   (`sobrecargaCuenta.ts`, dataset `formas_hub_sobrecargas`, no en D1) con su origen (pantalla, token, conector, tarea,
   integración), dónde, quién y el motivo de D1 (cola, CPU, reinicio, conexión, respaldo u otro problema). Las del respaldo diario se
   ven en los motivos y no suman al total ni al aviso de la vigía: mientras exporta, D1 rechaza todo lo demás, todos los días. El límite de uso del
   conector queda fuera del conteo. El informe diario lee los datos con la API SQL de Cloudflare. También lee del Worker los pedidos por
   estado (cortados por CPU o memoria, excepciones) y el CPU p50/p99, y el Hub avisa si las tareas programadas no
   corren hace 25 minutos.
3. **Integraciones y lo que se ve desde afuera** (PR B): el Hub prueba una vez por día cada conexión con la llamada más
   barata que confirma la clave, sin cambiar nada (`saludIntegraciones.ts`): Finnegans (y si la última lectura falló),
   Google (cuenta de servicio y si Gmail se lee), Darwin (que la suscripción siga apuntando al Hub), Amazon SES (estado
   de la cuenta y cuota del día), Claude (la clave y que sus modelos sigan vigentes), la IA del Boceteador, ElevenLabs (caracteres del mes), ClickUp y los tokens de GitHub (y cuándo
   vencen). El workflow mira desde afuera que `hub.formas.ar/health` conteste, el certificado, el vencimiento del token
   de Cloudflare y las últimas corridas de «Probar y publicar», «Respaldo de la base» y «Prueba de humo».
   - **Modelos de IA** (29/12/2026, `modelosIa.ts`): se mira que los modelos del Hub (Claude) y del Boceteador (OpenAI)
     existan y si el proveedor ya publicó la fecha de baja, que suele avisar con meses. También avisa cuando el Boceteador
     pasó solo a un modelo más nuevo. Si la IA del Boceteador falla en uso, el aviso entra por `POST /hooks/boceteador-ia`
     al registro de errores (tipo de falla y modelo, sin texto libre ni datos del pedido).
4. **Riesgo de falla en 7 días y resumen único** (PR C): ver «El riesgo» más abajo.
5. **Freno del conector y prueba de índices** (pendiente, PR E del plan unificado).

El 17/12/2026 Rodrigo amplió el pedido: «al ser un sistema integral para toda la empresa nunca debería dejar de funcionar…
ponerle un porcentaje de probabilidad de crasheo». El plan unificado (PRs A a F) suma integraciones y vencimientos (B),
el porcentaje de riesgo y un resumen único para la guardia (C), publicaciones seguras (D), el freno del conector (E) y
un aviso inmediato cada 10 minutos (F).

### Cómo investigar un aviso que aparece en varias pantallas

Todas las pantallas, integraciones y tareas automáticas comparten D1. La ruta que recibió el error puede haber
estado esperando a otra consulta. En **Solidez del Hub → Mostrar detalle** se ven los motivos y los cinco minutos
con más avisos en las últimas 24 horas del informe. Para cada uno, el informe diario busca en las métricas de
Cloudflare qué consulta acumuló más tiempo en ese minuto, aunque el minuto no figure entre los picos diarios.
La coincidencia ayuda a orientar la revisión. Conviene revisar el plan, los volúmenes y las tareas que corrían
en ese momento antes de atribuir la causa. Los informes anteriores siguen funcionando sin el desglose nuevo.

Cada pestaña del Hub comparte las lecturas idénticas en curso, limita la concurrencia y hace un solo reintento
por vez mientras la base sigue ocupada. Los contadores y las notificaciones esperan al siguiente turno
después de la pausa que pide el servidor. Los cambios mantienen su propia fila. Prioridades agrupa los
regresos rápidos y conserva la última lectura en memoria al recibir el 429 transitorio de D1.

### El semáforo

`evaluarBase` (`src/worker/saludBaseCalc.ts`, con su prueba en `test/salud-base-calc.test.mjs`) arma los avisos:

| Aviso | Amarillo | Rojo |
| --- | --- | --- |
| Tamaño contra el límite de D1 (10 GB) | desde 50 % | desde 80 % |
| Días hasta el límite al ritmo del último mes | menos de 180 | menos de 60 |
| Tabla de más de 20.000 filas que crece | más de 25 % en 7 días | — |
| Consulta pesada (tiempo total o cada una) | 2 min por día o 500 ms cada una | 15 min por día o 2 s cada una |
| Consulta que lee de más | 5 millones de filas y 1.000 leídas por cada una que devuelve | igual que pesada |
| Consulta sin índice | recorre entera una tabla de 5.000 filas o más y lee 1 millón por día | igual que pesada |
| Minutos con más de 30 s de base | 5 en 24 h | 20 |
| Minuto con escrituras masivas | 5.000 filas escritas | — |
| Corrida de tarea programada larga | 8 min (campañas: 6) | — |
| Corridas que se pisan | de tareas distintas (las campañas no cuentan) | la misma tarea dos veces |
| «Base ocupada» (429) en 24 h | 20 | 200 |
| Pedidos cortados por CPU o memoria | alguno | 20 |
| Pedidos con error sin atrapar | 0,5 % | 2 % |
| CPU del 1 % más pesado | 1 s | 10 s |
| Tareas programadas sin correr | — | 25 minutos |
| Conexión que no anda | si no frena el trabajo | Finnegans, Google, Darwin o el agente de facturación |
| Clave por vencer | menos de 14 días | menos de 3 |
| hub.formas.ar no contesta 200 / tarda más de 3 s | lento | no contesta |
| Certificado o token de Cloudflare por vencer | menos de 14 días | menos de 3 |
| Última publicación fallida | — | sí |
| Último respaldo bueno, contado desde el informe | más de 36 h | más de 72 h |
| Informe viejo o algo que no se pudo medir | sí | — |

Cada aviso trae un `arreglo` sugerido. Se ve en Configuración → Salud del Hub → «Solidez de la base» (con el detalle de
consultas, tablas y tareas programadas) y desde Claude con `salud_base`. Nada se cambia solo.

### El riesgo (resumen único)

Arriba de todo en Configuración → Salud del Hub, y en el conector con `salud_resumen`, va **un solo número**: la
probabilidad de que el Hub, o algo que frena el trabajo, falle en los próximos 7 días. Junta los avisos de las cinco
partes: los de la base y el sistema (`evaluarBase`), y los de errores, chequeos y prueba de humo (`alertasOtras`). Cada
aviso suma una probabilidad `p` (`pesoDe` en `saludBaseCalc.ts`): amarillo 4 % (2 % si es «no se pudo medir»), rojo 20 %,
y más para lo que ya es una falla en curso (el Hub que no contesta 90 %, tareas paradas 60 %, publicación o prueba de
humo rotas 35 %, ráfagas de «base ocupada» 30 %). Se combinan como sucesos independientes: `1 − Π(1 − p)`. Muestra los 3
motivos que más pesan y los 7 frentes (base de datos, servidor, publicaciones, acceso, conexiones, tareas programadas,
datos y código) con su color. El riesgo de cada día queda en la historia, para ver si sube o baja.

Los pesos son una **estimación inicial**. Para calibrarlos hay que anotar cada incidente real (el Hub caído, una ráfaga de
«base ocupada» que se notó) y una vez por mes ver si los días con riesgo alto fueron los que tuvieron incidentes.

### La guardia

A las 8:17, además de lo de la parte 4, **empieza por `salud_resumen`** (el riesgo, los motivos y todas las alertas) y
le manda a Rodrigo el porcentaje, cuánto cambió desde ayer y qué lo empuja. Después lee `salud_base` para el detalle. Para los avisos de consulta sin índice o que lee de más busca la
consulta en el código, arma la migración con el índice (o el cambio de la consulta), lo confirma con `EXPLAIN QUERY PLAN`
en la base local y abre un PR con su prueba. Los de tamaño, crecimiento o tareas que se pisan solo los cuenta en el resumen,
con la propuesta. Como siempre, no mergea.

- **Quién**: solo administradores (pantalla, API y conector). El workflow usa el token de administrador del repo (`CRM_TOKEN`).
- El registro de GitHub es público: muestra solo cantidades y el comienzo de cada consulta, con «?» en los valores.
- Con `BASE_SOLO_MIRAR=1` el script solo imprime (para probar sin guardar).

## Publicaciones seguras (plan unificado, PR D)

Pedido de Rodrigo del 17/12/2026: el Hub «nunca debería dejar de funcionar». Una publicación es el momento en que más
fácil se rompe, así que:

- **Migraciones compatibles con el código anterior.** Al publicar se migra la base y después se sube el código. Si subir
  falla, queda el código viejo con la base nueva. `test/migraciones-seguras.test.mjs` falla si una migración nueva borra
  o renombra una tabla o columna. Se hace en dos publicaciones (primero el código deja de usarla, después se borra) y la
  segunda lleva `-- seguro: <motivo>`. También falla si una migración nueva repite número.
- **De a una publicación por vez y con reintentos.** «Probar y publicar» no corre dos publicaciones juntas (lo del 10013
  del 15/12) y, si subir el código falla por algo pasajero, reintenta 2 veces.
- **La suite no se corre dos veces sobre el mismo código.** El PR se prueba ya combinado con main. Si main no se movió en el
  medio, al mergear queda el mismo árbol de git (el mismo código, letra por letra) y «Probar y publicar» publica directo.
  Si el árbol es otro, la marca venció (3 días), viene de un fork o GitHub no contesta, main corre la suite entera antes de
  publicar. Para que sirva: mergear de a un PR y sin que main se mueva después de la última corrida del PR; si se movió,
  actualizar la rama y esperar el verde. Lo decide `scripts/arbol-probado.mjs`. Relanzada a mano, la suite corre siempre.
- **La suite corre repartida en 6 partes a la vez**, cada una en su máquina, con su base y su servidor
  (`scripts/pruebas-por-partes.mjs`). Entre todas corren todos los archivos de `test/`, y si falla una no se publica. Por eso
  cada archivo de pruebas tiene que andar solo: lo que necesita lo crea él, no el archivo anterior. En la máquina de cada uno,
  `npm test` corre todo junto como siempre.
- **Volver a la versión anterior** (`.github/workflows/volver-atras.yml`): GitHub → Actions → «Volver a la versión
  anterior» → Run workflow, con el motivo (y, si se quiere, el id de una versión). En segundos vuelve el Worker anterior;
  la base no se toca. Después se arregla en un PR y la próxima publicación pone el código nuevo. Cloudflare no deja volver a
  una versión anterior a la que estrenó, renombró o borró un Durable Object (`exports` en `wrangler.jsonc`, [PRESENCIA.md](PRESENCIA.md)):
  esos cambios se publican solos.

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

## Vigía del Hub: aviso inmediato cada 10 minutos (plan unificado, PR F)

Pedido de Rodrigo del 17/12/2026: el Hub «nunca debería dejar de funcionar, sea como sea». El análisis diario mide el
riesgo; el vigía (`.github/workflows/vigia.yml`, `scripts/vigia.mjs`) mira cada 10 minutos, desde afuera de Cloudflare,
lo que no puede esperar a mañana:

- Que el Hub conteste `/health`: 3 intentos separados 20 s (un corte de un segundo no avisa).
- Que la base no esté ocupada en ráfaga: 30 o más avisos «base ocupada» en 15 minutos (Analytics Engine, parte A).

Si hay un problema, el workflow termina en rojo y GitHub manda un mail a quien programó el workflow (Configuración de
GitHub → Notifications → Actions, «Only notify for failed workflows», viene prendido). El resumen de la corrida dice qué
pasó y qué mirar (la última publicación, «Volver a la versión anterior», el panel «Base ocupada»). Para no llenar la
casilla, si ya hubo un aviso en la última hora no repite el mail: deja el detalle en el registro. El registro es
público: muestra solo códigos y cantidades.

## Tiempos de respuesta y mantenimiento

En **Configuración → Salud del Hub → Solidez del Hub**, el informe diario cubre las últimas 24 horas.
La herramienta `salud_base` del conector entrega el mismo resumen a administradores en `informe.tiemposApi`.
Si no hay mediciones, se omite el resumen. Los informes anteriores siguen siendo válidos.

- El tiempo empieza antes de autenticar y termina cuando el Worker prepara la respuesta. Excluye el traslado
  por la red y el trabajo del navegador. Una pantalla puede hacer varios pedidos.
- Para lecturas desde la pantalla (GET y HEAD) se propone que el 95 % de las respuestas exitosas demore menos
  de un segundo. Para acciones desde la pantalla, incluidas consultas por POST, el objetivo es el 95 % por
  debajo de 500 ms. El porcentaje usa solo las respuestas exitosas. También se muestra cuántas lo fueron.
- Para D1 ocupada, se busca menos del 0,1 % de todos los intentos de pantalla. Se cuentan también los
  reintentos que terminaron bien. Los límites de negocio con HTTP 429 quedan fuera del numerador.
- Se separan los pedidos con token, de integraciones y del conector. Se excluyen avatares, favicons, archivos
  estáticos y solicitudes OPTIONS. El tiempo de las rutas incluye servicios externos cuando los hay.
  Las ocho rutas que acumulan más tiempo sirven para decidir dónde medir en detalle.
- El Worker manda a Analytics Engine (`formas_hub_tiempos_api`) un punto por respuesta medida con grupo,
  ruta registrada y contadores. Las cuatro listas principales se distinguen por tipo de registro.
  No se mandan datos de usuarios, cuerpos ni URLs reales. El workflow diario pondera por el muestreo
  de Cloudflare. No hay una consulta a D1 por medición.

### Configuración de inicio

Cada instancia del Worker conserva en memoria un catálogo común de propiedades, pipelines, etapas,
equipos y etiquetas. La migración 0198 cambia su versión en cada alta, edición o baja de esas tablas.
En cada apertura se lee la versión junto con las preferencias actuales. Los permisos, el usuario,
el menú, las vistas y las opciones por unidad se resuelven en cada solicitud. Si el Worker se reinicia,
vuelve a cargar el catálogo. En `GET /api/meta`, la cabecera `Server-Timing` indica si se reutilizó
la copia. El perfil Depósito sigue recibiendo su respuesta reducida.

### Trabajo que se puede postergar

El mantenimiento tiene su propia tarea a los minutos 04, 14, 24, 34, 44 y 54. Para empezar necesita
que ya hayan terminado ClickUp o Finnegans y el turno de Marketing de dos minutos después. La reserva
lee los registros de fin de `salud_corridas` y actualiza `settings.turno_mantenimiento` en una sola
sentencia. Una segunda entrega del mismo turno no lo vuelve a ejecutar. Las mediciones anteriores a
la migración 0209 se siguen mostrando y no habilitan un turno nuevo.

Se posterga si falta un registro, otra tarea programada informó D1 ocupada en los últimos diez minutos,
la entrega se atrasó 30 segundos o la propia reserva tardó 400 ms. Salud del Hub y `salud_base` incluyen
el total de intentos postergados en las últimas 24 horas. Después de 12 seguidos se enciende el aviso
amarillo. Revisar la duración de las sincronizaciones, las campañas activas, los avisos de D1 y los
horarios de `wrangler.jsonc`. Si una tarea solo comprobó que tenía que esperar, no cuenta como
superposición. La condición de base ocupada se toma de las corridas que lograron dejar una medición.
Las solicitudes de usuarios se miden por separado en Analytics Engine.

Cada vuelta procesa hasta 50 teléfonos, 50 textos de búsqueda, 30 propietarios anteriores, 15 pedidos o
PDV por tipo para talles y 2 pedidos con productos sin vincular. La primera cola rota entre turnos.
De lunes a viernes de 9 a 21 de Buenos Aires se dejan de iniciar tandas al cumplir 1,5 segundos.
En otros horarios se permiten 8 segundos. Si una tanda tarda 400 ms o D1 responde ocupada, se deja el
resto para la próxima corrida. Una escritura en curso termina normalmente. Los pendientes siguen
registrados en sus tablas de origen. Los avisos con horario y las sincronizaciones mantienen sus turnos.

### Verificación local y próximos pasos

Con `wrangler dev` y datos de prueba, ejecutar `node scripts/carga-local.mjs` (por defecto en el puerto
8787, o con `CRM_URL` local). Compara 100 lecturas en serie y 100 con diez en paralelo. El p95 incluye
la respuesta completa y su lectura por Node. Esta prueba no permite extrapolar por sí sola la capacidad de
producción. En producción conviene comparar días de actividad similar, revisar los motivos de sobrecarga
y separar las rutas lentas por volumen. Antes de evaluar otra base, comprobar qué parte del tiempo se va
en D1, en servicios externos o en el navegador.
