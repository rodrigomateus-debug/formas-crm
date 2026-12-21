# Charla semanal con la IA

Pedido de Rodrigo del 08/12/2026: «que una vez por semana una IA haga un meet con cada una de las vendedoras y le haga una
pequeña entrevista hablada donde le hace consultas de pedidos y de cosas que tiene que seguir, para que responda y la IA
complete».

De las tres formas que se evaluaron (link a un agente de voz, llamada al celular, bot que entra a un Meet), se eligió la
primera: un agente de voz de **ElevenLabs** que se abre desde el Hub. Para la vendedora es lo mismo que una reunión corta,
sin depender de que un bot entre a la llamada.

Desde el 17/12/2026 (pedido de Rodrigo: «la idea de la charla es un poco actuar de gerente comercial. El enfoque es ventas»)
la charla no repasa lo trabado sino que hace de **gerente comercial**: lo que prometió la semana anterior, los próximos
cierres, los negocios en riesgo, los clientes que dejaron de comprar, una cuenta para crecer, oportunidades nuevas y en qué
la ayudamos. Al terminar, el resumen en bullets le llega por mail a quien sigue su unidad.

## Cómo es para la vendedora

1. El día y la hora configurados (por defecto, lunes a las 9) le llega el aviso «Tu charla de la semana está lista» en la
   campanita (y por mail, si tiene los avisos por mail).
2. Entra a **Charla semanal** (barra lateral; en el celular, en el menú del avatar). Ve los temas agrupados (lo que prometió, próximos
   cierres, en riesgo…), cada grupo con su total y cada negocio con su monto. Al costado, siempre a la vista, el estado con
   **Empezar la charla** (en el celular, fijo abajo) y **lo que quedó de la anterior**: lo que se guardó, con lo que se
   cumplió y lo que no (un cierre que ya venció con el negocio abierto, una tarea vencida sin hacer).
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
   que lo justifica. Los corrige si hace falta y toca **Guardar**, o los descarta. Con **Hacer todos los cambios recomendados** los guarda todos de una: cada uno pasa
   por las mismas reglas que la pantalla, y lo que no se puede (por ejemplo, una etapa que pide un dato que no dijo) queda
   «con error» diciendo qué falta, para completarlo y guardarlo a mano.
   Si la etapa nueva pide datos obligatorios (Cierre perdido pide el **motivo**), la propuesta los muestra para elegir,
   con las opciones del Hub, y ya cargados si la vendedora los dijo en la charla.
5. Quedan el resumen y la transcripción de la charla.

Si la charla se corta o no hubo respuestas de verdad (ElevenLabs anota «...» cuando no le llega el micrófono: eso no cuenta),
queda «Sin datos» y la puede volver a hacer. También puede volver a hacerla si quedó «Lista» sin ningún cambio propuesto. Si no está entre las participantes,
igual puede entrar y hacerla cuando quiera.

## La agenda (`armarAgenda`, `src/worker/charlas.ts`)

Lo que ella tiene de propietaria, en este orden (hasta 8 temas con datos, más las dos preguntas abiertas: unos 10 minutos):

1. **Lo que prometió** (hasta 2): en una charla de las últimas 5 semanas aprobó una fecha de cierre que ya llegó y el
   negocio sigue abierto. «La semana pasada me dijiste que X se cerraba el jueves. ¿Firmó?».
2. **Próximos cierres** (hasta 4): negocios abiertos con fecha de cierre en los próximos 30 días, lo de más plata primero.
3. **Negocios en riesgo** (hasta 2): con la fecha de cierre vencida, sin actividad hace 14 días o más o 21 días o más en la
   etapa. Lo de más plata primero.
   Un **prospecto** quieto no es un tema: sin monto y antes de la cotización (etapa con menos de 35 % de probabilidad). Van
   todos juntos en «Prospectos quietos», que se despliega, y la IA no pregunta por ellos (21/12/2026: ocupaban casi la mitad de
   la charla). Se calculan al abrir la pantalla mientras la charla no empezó (`prospectosQuietos`), no se guardan en la agenda.
4. **Clientes que dejaron de comprar** (hasta 2): empresas con 2 pedidos o más suyos en los últimos dos años que no piden
   hace 90 días o más y el doble de lo que tardaban entre pedidos, sin un negocio abierto. Las que más compraron primero.
5. **Cuenta para crecer** (1): de sus mejores clientes del año que compró en los últimos 6 meses.
6. **Oportunidades nuevas** y 7. **En qué te ayudamos**: siempre, al final.

Si de algo hay menos, el lugar lo ocupa lo que sobra (más cierres, riesgos y cuentas). Los montos en dólares se pasan a
pesos para ordenar con el **dólar** de la configuración. Las tareas vencidas ya no son un tema aparte: van con su negocio
(«tiene una tarea vencida») y se pueden dar por hechas. Los pedidos sin facturar salieron de la charla. La agenda se arma
de nuevo al tocar «Empezar» y con «Actualizar» mientras la charla no empezó. Las charlas anteriores al 17/12/2026 guardan
su agenda vieja (negocios, pedidos y tareas) y se siguen viendo igual.

## El resumen por mail

Al terminar de procesarse, a quien esté en **Configuración → Resumen por mail** para la unidad de la vendedora (equipo
principal y extras: Corporate, NoEstrés, Formas Shop) le llega un mail con lo que se habló **en bullets**, en qué pidió
ayuda, a qué se comprometió (fechas de cierre, próximos pasos y tareas propuestas) y el link a la charla (`/charla?ver=N`).
Quien recibe el resumen puede abrir esa charla para mirarla, aunque no sea de su equipo ni administrador; aprobar sigue
siendo de la vendedora, su back office y los administradores. Sale una vez por charla (si se rehace, otra vez). La charla
muestra a quién salió.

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

## «Las de todas» (21/12/2026)

Los administradores ven **una semana por vez** (`src/worker/charlasEquipo.ts`): cada participante con su estado aunque no haya
entrado nunca, cuántas hizo de las últimas tres semanas, y los filtros «Sin hacer» y «Con cambios para revisar». Quien no participa
aparece solo si la hizo. **Recordarles a las que faltan** les manda un aviso (campanita, y mail a quien tiene los avisos por mail):
solo de la semana actual, solo cuando alguien lo toca y como mucho uno por día a cada una (`charlas.recordada_at`).

## Con validación o automático (21/12/2026)

Al lado de «Empezar la charla» (y en la prueba del micrófono) cada uno elige cómo termina la suya. Queda el último que eligió
(`users.charla_modo`); el de cada charla se anota al empezar (`charlas.modo`).

- **Con validación** (por defecto): al final ve los cambios y los mails, y los aprueba todos juntos o de a uno.
- **Automático**: al terminar se guarda todo sin pedir OK, a su nombre y por las mismas rutas que la pantalla
  (`aplicarAutomatico`), y le llega un aviso con cuántos se hicieron. Lo que no quedó claro (`datos.revisar`) y lo que el Hub no
  deja guardar (un dato obligatorio que no dijo) espera su revisión.

## Qué se puede hacer con cada tema sin esperar a la charla (21/12/2026)

`src/worker/charlaTemas.ts`, `web/src/CharlaAcciones.tsx`. Solo en la charla propia (nadie actúa sobre la de otra persona):

- **Que le escriba Claude**: arma el mail con lo último del negocio o la empresa y sus contactos. Se lee, se corrige y sale desde
  su casilla recién al tocar «Mandar desde mi casilla». Queda en la ficha y el tema dice cuándo le escribió.
- **Que lo haga Claude**: pasa el negocio a su Claude por Prioridades (`/bandeja/delegar`). Aparece solo si su Claude ya pasó por
  Prioridades alguna vez; si no, nadie lo haría. Se puede deshacer hasta que lo haga. En «Prospectos quietos» se pasan de a 20.
- **No hablarlo esta semana**, **Agregar un tema** (con sus palabras, de un negocio, una empresa o de nada en particular) y volver
  a poner lo que sacó. Se guardan en `charlas.ajustes` y se respetan al actualizar la agenda. Solo antes de empezar la charla.

## Mails que se piden en la charla (21/12/2026)

Si le pide a la asistente que mande un mail (de lo que sea), Claude lo escribe con lo que dijo y sale **desde la casilla de quien
hizo la charla**; queda en la ficha del contacto y del negocio (`mandarDesdeSuCasilla`, el mismo envío que Prioridades).

- El destinatario sale de los contactos con mail de los negocios y empresas de la agenda (los que ella ve) o del equipo. A Claude
  le llegan los nombres, no las direcciones. Si no está claro cuál es, se busca por el nombre pero **no sale solo**: hay que
  elegirlo. Igual si dictó la dirección o si falta algo (no se adjuntan archivos).
- Lo manda solo esa persona: ni un administrador ni el back office pueden mandar desde su casilla.
- Cada propuesta la toma uno solo (estado `aplicando`): un doble clic no manda dos mails. Si se corta a la mitad queda con error
  y no se repite sola.

## Configuración (administradores)

En **Charla semanal → Configuración**: si se arma sola cada semana, qué día (lunes a viernes) y a qué hora de Buenos Aires,
quiénes participan, a quién le llega el **resumen por mail** de cada unidad, el **dólar** para ordenar (pesos por dólar,
1.600 por defecto) y el **agente de ElevenLabs** (`agent_…`). Se guarda en `settings` (clave `charlas`).

El prompt del agente en ElevenLabs lee la variable `{{agenda}}`, que ahora empieza con la guía de gerente comercial y trae
cada tema con su sección y la pregunta: conviene que el prompt diga «seguí la agenda en orden» y no hable de «lo trabado».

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
- Pruebas: `test/charlas.test.mjs` (ElevenLabs y Claude simulados), `test/charla-modo-mails.test.mjs`
  (el modo y los mails) y `test/pantalla-charla.test.mjs` (la pantalla, compu y celular).

## Desde Claude (`src/worker/charlasMcp.ts`)

`charlas` (la lista), `charla` (una, o la de esta semana), `charla_rearmar_agenda`, `charla_propuesta` (aprobar, con
correcciones, o descartar), `charla_aprobar_todas`, `charla_modo` (con validación o automático, cada uno el suyo), `charla_temas` (sacar,
agregar o volver a poner temas), `charla_mail` (el borrador de un tema; manda solo con `mandar`) `charlas_equipo`
y `charla_recordar` (administradores: la semana de todo el equipo y el recordatorio) y `charlas_config` (administradores: ver y cambiar). Pasan por las
rutas de la pantalla, con los mismos permisos. La charla de voz en sí queda en la pantalla: necesita el micrófono de la
persona.

## Costo

ElevenLabs cobra los agentes por minuto de charla (en diciembre de 2026, unos US$ 0,08 por minuto más el modelo de lenguaje
del agente). Con 10 vendedoras, 10 minutos por semana: unos 430 minutos por mes, del orden de US$ 40 a 60, más el plan de
ElevenLabs. Claude, una consulta por charla.

## Privacidad

El audio y la transcripción quedan en ElevenLabs (se puede limitar cuánto tiempo los guarda en la configuración del agente)
y la transcripción, en el Hub. Al agente le llegan los nombres de negocios, empresas, montos y tareas de la agenda.
