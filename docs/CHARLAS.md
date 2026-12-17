# Charla semanal con la IA

Pedido de Rodrigo del 08/12/2026: «que una vez por semana una IA haga un meet con cada una de las vendedoras y le haga una
pequeña entrevista hablada donde le hace consultas de pedidos y de cosas que tiene que seguir, para que responda y la IA
complete».

De las tres formas que se evaluaron (link a un agente de voz, llamada al celular, bot que entra a un Meet), se eligió la
primera: un agente de voz de **ElevenLabs** que se abre desde el Hub. Para la vendedora es lo mismo que una reunión corta,
sin depender de que un bot entre a la llamada.

## Cómo es para la vendedora

1. El día y la hora configurados (por defecto, lunes a las 9) le llega el aviso «Tu charla de la semana está lista» en la
   campanita (y por mail, si tiene los avisos por mail).
2. Entra a **Charla semanal** (barra lateral; en el celular, en el menú del avatar). Ve los temas: lo suyo que está trabado.
3. Toca **Empezar la charla** y se abre una **ventana grande** (`web/src/CharlaLlamada.tsx`) con la asistente (una chica
   animada con vincha, en `web/public/asistente/`: dos videos cortos en loop, uno en reposo que parpadea y otro que habla
   mientras habla la IA; un aro verde late cuando la escucha), los temas que va a preguntar y lo
   que se va hablando. Con **Achicar** (o Esc) queda una cajita en la esquina y puede seguir usando el Hub mientras habla:
   cambiar de pantalla no corta la charla. Ahí mismo da permiso al micrófono, **elige el micrófono y lo prueba** (una barra muestra si le llega la
   voz; el elegido queda guardado en el navegador) y habla 5 a 10 minutos. Durante la charla también ve la barra, un aviso si
   hace 12 segundos que no llega voz, y puede cambiar de micrófono sin cortar. Con **Pausa** apaga el micrófono y el
   parlante para buscar algo: la IA espera sin apurarla (se le avisa y el Hub le manda «sigue ahí» cada 2 segundos) hasta que
   toca **Seguir**. El agente le pregunta tema por tema y, al
   final, si hay algo nuevo (un cliente, un negocio). Durante la charla **no se guarda nada**.
4. Al cortar, en un minuto aparecen los **cambios para guardar en el Hub**: mover la etapa de un negocio, la fecha de
   cierre, el monto, el próximo paso, crear una tarea, marcar hecha una tarea vencida o dejar una nota. Cada uno con la frase
   que lo justifica. Los corrige si hace falta y toca **Guardar** (o **Guardar todos**), o los descarta.
   Si la etapa nueva pide datos obligatorios (Cierre perdido pide el **motivo**), la propuesta los muestra para elegir,
   con las opciones del Hub, y ya cargados si la vendedora los dijo en la charla.
5. Quedan el resumen y la transcripción de la charla.

Si la charla se corta o no hubo respuestas de verdad (ElevenLabs anota «...» cuando no le llega el micrófono: eso no cuenta),
queda «Sin datos» y la puede volver a hacer. También puede volver a hacerla si quedó «Lista» sin ningún cambio propuesto. Si no está entre las participantes,
igual puede entrar y hacerla cuando quiera.

## La agenda (`armarAgenda`, `src/worker/charlas.ts`)

Hasta 8 temas (unos 8 a 10 minutos), de lo que tiene ella de propietaria:

- **Negocios abiertos** con la fecha de cierre vencida, o sin actividad hace 14 días o más, o 21 días o más en la misma
  etapa. Primero los de más plata (hasta 4).
- **Pedidos entregados (o entregados en parte) que falta facturar** según Finnegans (`importe_por_facturar`; hasta 2).
- **Tareas vencidas** (hasta 2; primero las de prioridad alta y, entre ellas, las que vencieron más cerca; la tarea trae
  el negocio o pedido al que está asociada).

Si de algo hay menos, el lugar lo ocupa lo que sobra de lo otro. La agenda se arma de nuevo al tocar «Empezar» (por si se
puso al día) y con «Actualizar» mientras la charla no empezó.

## Qué propone y qué se guarda

Después de la charla, el Hub baja la transcripción de ElevenLabs y **Claude** (`ANTHROPIC_API_KEY`, el mismo modelo que el
resumen de Darwin) arma un resumen y las propuestas. Antes de guardarlas como propuestas, el Hub descarta lo que no cierra:
registros o tareas que no están en la agenda, etapas que no son del pipeline del negocio, fechas pasadas, montos de negocios
que tienen pedidos (ahí el monto sigue al total de los pedidos) y repetidos.

**Nada se guarda en el Hub hasta que alguien lo aprueba.** Al aprobar, el cambio pasa por las mismas rutas que la pantalla
(`mcpPuente.ts`): mismos permisos y validaciones (por ejemplo, las reglas del pipeline al mover de etapa), y queda en el
historial a nombre de quien lo aprobó. Si una ruta lo rechaza, la propuesta queda «con error» y dice por qué.

## Quién ve y hace qué (perfiles)

| | Ve | Hace la charla | Aprueba o descarta | Configura |
|---|---|---|---|---|
| Vendedora (Comercial) | las suyas | la suya | las suyas | no |
| Back office | las suyas y las de quienes atiende | la suya | esas mismas | no |
| Administradores | todas («Las de todas») | la suya | todas | sí |
| Producción, Logística, Marketing | no tienen la pantalla | | | |

La pantalla aparece para el lado comercial y los administradores. Nadie puede hacer la charla de otra (es su voz).

## Configuración (administradores)

En **Charla semanal → Configuración**: si se arma sola cada semana, qué día (lunes a viernes) y a qué hora de Buenos Aires,
quiénes participan y el **agente de ElevenLabs** (`agent_…`). Se guarda en `settings` (clave `charlas`).

Una sola vez:

1. **Clave de ElevenLabs**: en ElevenLabs → Developers → API keys, una clave con permiso de **ElevenAgents** (leer y
   escribir). Cargarla como secreto del repo `ELEVENLABS_API_KEY` (el workflow de publicación la pasa al Worker) o con
   `npx wrangler secret put ELEVENLABS_API_KEY`. Nunca va en la base ni en el código.
2. **El agente**: está creado en ElevenLabs («Formas · Charla semanal»), con autenticación obligatoria (solo se entra con la
   dirección firmada que da el Hub, que dura 15 minutos y sirve una vez). Su prompt usa las variables `{{nombre}}`,
   `{{fecha}}`, `{{temas}}` y `{{agenda}}` que manda el Hub al empezar, y `{{charla_id}}`, con la que el Hub comprueba que
   la conversación es de esa charla.
3. Pegar el id del agente en la configuración, elegir a las participantes y activarla.

## Cómo está hecho

- `migrations/0132_charlas.sql`: `charlas` (una por vendedora y semana: agenda, estado, conversación de ElevenLabs,
  transcripción, resumen) y `charla_propuestas`.
- `src/worker/charlas.ts`: agenda, conexión firmada (`GET /v1/convai/conversation/get-signed-url`), transcripción
  (`GET /v1/convai/conversations/{id}`), Claude, validación y aplicar. Rutas en `api.ts` (`/api/charlas…`).
- Estados: `pendiente` → `en_curso` (empezó) → `procesando` (terminó; esperando a ElevenLabs y Claude) → `para_revisar` →
  `revisada`. `sin_datos` (muy corta, fallida o cortada sin terminar: se puede volver a hacer) y `error` (después de unos 8
  intentos, o si la conversación no es de esa charla).
- La pantalla, mientras espera, pregunta cada 5 segundos y el Hub vuelve a probar como mucho cada 15; además, la corrida de
  cada 10 minutos (`index.ts`) procesa lo que haya quedado y, el día y la hora configurados, arma las charlas de la semana
  y avisa (`avisos`, tipo `charla`). Una charla «en curso» hace más de una hora sin terminar pasa a `sin_datos`.
- `web/src/pages/Charla.tsx`: «Mi charla», «Las de todas» y la configuración. La voz usa `@elevenlabs/client` (se carga
  solo al empezar la charla).
- Pruebas: `test/charlas.test.mjs` (ElevenLabs y Claude simulados).

## Desde Claude (`src/worker/charlasMcp.ts`)

`charlas` (la lista), `charla` (una, o la de esta semana), `charla_rearmar_agenda`, `charla_propuesta` (aprobar, con
correcciones, o descartar), `charla_aprobar_todas` y `charlas_config` (administradores: ver y cambiar). Pasan por las
rutas de la pantalla, con los mismos permisos. La charla de voz en sí queda en la pantalla: necesita el micrófono de la
persona.

## Costo

ElevenLabs cobra los agentes por minuto de charla (en diciembre de 2026, unos US$ 0,08 por minuto más el modelo de lenguaje
del agente). Con 10 vendedoras, 10 minutos por semana: unos 430 minutos por mes, del orden de US$ 40 a 60, más el plan de
ElevenLabs. Claude, una consulta por charla.

## Privacidad

El audio y la transcripción quedan en ElevenLabs (se puede limitar cuánto tiempo los guarda en la configuración del agente)
y la transcripción, en el Hub. Al agente le llegan los nombres de negocios, empresas, montos y tareas de la agenda.
