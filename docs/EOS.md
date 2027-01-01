# EOS

Pedido de Dirección del 31/12/2026: la reunión semanal de EOS (la «L10») adentro del Hub, en lugar de una planilla. Cada equipo tiene
su tablero de números, sus rocas, sus asuntos y su reunión, y el Hub carga solo lo que ya sabe.

Está en **beta**: ya andan la reunión con sus cuatro roles, la grabación con el repaso de Claude, lo de cada uno en su Inicio y los vínculos
con el resto del Hub. Lo que falta está al final.

## Quién lo ve

**Solo quien participa de algún equipo.** Los demás no lo ven en el menú, ni entrando con el link, ni desde Claude. Tampoco los
administradores que no participan. Quien está en varios equipos cambia de uno a otro arriba, con un clic, y cada equipo tiene lo suyo.

Con «Ver como», quien mira también tiene que participar de ese equipo.

| Quién | Qué puede |
|---|---|
| Superadmins | Crear y cerrar equipos, elegir el líder y de quién depende (Configuración → EOS), y el logo. Si no participan de un equipo, ven solo cómo está armado |
| Líder del equipo | Todo lo de su equipo: quiénes participan, día y hora, minutos de cada parte, números, rocas de todos y rocas de la empresa |
| A quien le toca dirigir, ser policía o tomar nota | Conducir esa reunión y, desde que se sabe que le toca, cargar cualquier número |
| Cualquiera que participe | Asuntos, to-dos, uno a uno y titulares; su voto; sus números y sus rocas; empezar la reunión y conducir la que empezó |
| Administradores, y quienes tienen el Inicio de Dirección, si participan | Además, elegir los números que carga el Hub, porque muestran resultados de la empresa |
| Depósito y «Solo mira» | No participan |

Las **rocas de la empresa** se cargan en el equipo de Dirección y **las ven solo los que participan de esa reunión**, no todos los que
tienen EOS (regla de Dirección, 31/12/2026). En los demás equipos no aparecen, ni para quien está en los dos: así no quedan a la vista
cuando se comparte la pantalla. Entre equipos no se ve nada de lo que se carga.

Está todo en una sola función, `entrar` (`src/worker/eosEquipos.ts`): ninguna ruta lee nada de un equipo sin pasar por ahí. Cambiar
quién lo ve es cambiar esa función.

## Un equipo

Se arma en **Configuración → EOS**: nombre, líder, quiénes participan, día y hora, de qué
equipo depende y el link del Meet. Los minutos de cada parte vienen puestos (5, 5, 5, 5, 5, 55 y 10) y se pueden cambiar.

El equipo que no depende de ninguno es el de Dirección, el único que tiene rocas de la empresa. Si alguien sale de un equipo, sus números, rocas y to-dos quedan sin
responsable, para reasignarlos.

## Qué hay adentro

- **Tablero.** Hasta 15 números, con meta y responsable, y las últimas 13 semanas cerradas (de lunes a domingo). Los números se suman,
  se cambian y se ordenan desde «Configurar», sin tocar código. Los que carga el Hub (`FUENTES`, `src/worker/eosNumeros.ts`) son pedidos
  nuevos, ventas de la semana y del mes, venta probable a 30 días, negocios nuevos, pedidos entregados, entregas a tiempo y no
  conformidades abiertas; casi todos se pueden abrir por unidad. **Quedan fijos el lunes a las 9** y después no cambian, aunque se
  corrija un pedido más tarde. Los que son una foto del momento (venta probable, no conformidades) empiezan la semana en que se suman.
- **Rocas.** Con lo que significa terminarla, hitos con fecha o un número del tablero. **Nadie elige si va en camino**: sale de los
  hitos vencidos o de cuánto debería ir el número a esta altura (`estadoRoca`, `src/eosReglas.ts`). Avisar que está en riesgo pide el
  motivo y no pone en verde una que está fuera de camino.
- **Asuntos.** De la semana o del trimestre. Se votan y se tratan primero los más votados. Un número fuera de meta, una roca, un titular
  o el motivo de una nota pasan a asuntos con un botón, y no se anotan dos veces.
- **To-dos.** Vencen a los 7 días si no se dice otra cosa.
- **Uno a uno.** Lo que dos personas quedaron en hablar aparte. A las dos semanas sin resolverse, tarjeta amarilla. Se agenda desde ahí.
- **Titulares, buenas noticias y reconocimientos.** A quien reconocen le llega un aviso en la campanita.
- **Reuniones.** Los roles de la próxima, y las anteriores: a qué hora empezó, quiénes vinieron, quién tuvo cada rol, qué se resolvió y la
  nota.

## Los cuatro roles

Pedido de Dirección del 31/12/2026: cada reunión tiene cuatro roles, y **se sortean solos todas las semanas**.

| Rol | Qué hace | Conduce en pantalla |
|---|---|---|
| Dirige | Lleva la reunión de parte en parte | Sí |
| Policía | Cuida el tiempo y corta los desvíos | Sí |
| Toma nota | Carga asuntos, to-dos y lo que se decide | Sí |
| Housekeeping | Deja lista la sala: agua, pantalla y Meet | No |

El sorteo (`sortearRoles`, `src/eosReglas.ts`) es al azar con estas reglas, en este orden: nadie carga con más que los demás, **nadie
repite el rol de la última reunión**, nadie vuelve a uno antes de haber pasado por los cuatro y, si sobra gente, descansa quien más viene
haciendo. En un equipo de menos de cuatro, alguien lleva dos.

- **Cuándo.** Apenas termina una reunión quedan los de la próxima, así cada uno sabe toda la semana qué le toca. Se ven arriba en EOS,
  antes de empezar, al costado durante la reunión y en el historial.
- **Quien no vino.** Al empezar, su rol se sortea entre los que están; los demás no se mueven. Lo mismo si alguien se va en el medio,
  salvo en el cierre. Quien llega tarde no cambia nada.
- **Si entra o sale gente del equipo**, se sortea solo lo que hace falta.
- **A mano.** Los de la próxima los cambia quien lidera; los de la reunión en curso, quien conduce, y solo entre los que están. Se elige a
  una persona o se sortea de nuevo ese rol. Si con el cambio alguien quedara con dos y otro con ninguno, se los cambian entre ellos.
- Cancelar una reunión empezada por error devuelve los roles como estaban.

Se guardan en `eos_roles` (`src/worker/eosRoles.ts`); los de la próxima, sin reunión. Las columnas `anota_id` y `tiempo_id` de
`eos_equipos` quedaron sin uso.

## La reunión

1. **Empezar.** Se elige «Estamos todos acá» o «Hay alguien a distancia» (con el botón para abrir el Meet), se toma asistencia y se
   puede cambiar la hora de inicio. El atraso contra la hora prevista queda registrado. Se elige si termina a la hora de siempre o si
   se corre.
2. **Pasa sola de parte en parte**, con el título en grande y un sonido. Se puede pausar, sumar minutos, volver o pasar a mano. El
   tiempo de más o de menos sale de Asuntos, así el cierre termina a la hora prevista.
3. **Cierre.** Repaso de los to-dos nuevos, qué se le cuenta a los otros equipos (les aparece en sus titulares) y la nota.

**El reloj lo lleva el servidor**: cada parte tiene guardada su hora de fin y todas las pantallas cuentan lo mismo. La que conduce pide
pasar a la siguiente diciendo en cuál está, así dos pantallas abiertas no se saltan una. Las pantallas preguntan cada pocos segundos
por la `version` del equipo y solo si cambió vuelven a leer todo.

## Grabación y repaso

Pedido de Dirección del 31/12/2026: grabar la reunión y que al final Claude repase lo que se habló, lo compare con lo que se cargó y
proponga lo que quedó sin definir.

**Al empezar** se elige si se graba. La pantalla prueba el micrófono ahí mismo: si no llega sonido, lo dice antes de arrancar.

- **Graba el Hub, desde una sola compu**, con «Estamos todos acá» y con «Hay alguien a distancia». En ese caso se le suma el sonido de
  la pestaña del Meet (Chrome o Edge). Claude no entra al Meet: así no hay dos grabaciones de la misma reunión.
- **Que se está grabando se ve siempre**, en la pantalla de todos, y cualquiera lo pausa. Con la reunión en pausa tampoco graba, y en el
  cierre deja de grabar solo. Si el micrófono deja de tomar sonido, avisa a los 30 segundos.
- Otra compu puede seguir si la primera no manda nada hace un minuto. Si se corta internet, lo grabado queda en el navegador y se manda
  cuando vuelve; si se cierra la pestaña antes, eso se pierde, y el navegador avisa.

**El repaso** arranca solo al llegar al cierre. El audio se pasa a texto (ElevenLabs, separando las voces) y Claude trabaja sobre ese
texto y lo que está cargado. Muestra tres cosas: lo que **se habló y no quedó definido**, lo que **no coincide** con lo cargado y lo que
**quedó como se habló**, cada una con lo que se dijo.

- **Claude solo propone.** Nada se carga hasta que alguien toca «Agregar», y antes se puede cambiar qué es, de quién y para cuándo. Se
  carga por la misma ruta que si se escribiera a mano, con sus permisos, y se puede deshacer.
- `revisar` (`src/worker/eosRepaso.ts`) descarta lo que no sirve: gente que no es del equipo, cosas que no existen, fechas pasadas y
  cualquier propuesta que no señale un renglón de lo que se dijo. La cita sale del texto, no de Claude. Un número que carga el Hub no se
  propone corregir.
- Con un solo micrófono puede confundir quién habló: a una voz que no reconoce no le pone nombre.
- Si vuelven para atrás y siguen hablando, el repaso se hace de nuevo. Lo ya decidido queda y no se repite.

**Qué se guarda** (decisión de Dirección, 31/12/2026):

| Qué | Cuánto | Quién lo ve |
|---|---|---|
| El audio | Se borra apenas pasa a texto. Si no se pudo pasar, a los 3 días | Nadie: no se puede escuchar |
| Lo que se habló, en texto | 90 días | Quienes estuvieron en esa reunión |
| Las propuestas que no se agregaron, con lo que explicó Claude | 90 días | Quienes estuvieron |
| Lo que se agregó | Como cualquier to-do o asunto | Todo el equipo |

- El audio y el texto van al depósito privado de archivos (`eos/` en R2), que no entra en el respaldo diario. En ElevenLabs se pide
  borrar la copia apenas llega el texto. Las propuestas están en la base, así que las copias de respaldo las conservan lo que dure cada
  copia.
- Quien conduce puede **borrar todo antes**, desde la reunión o desde «Reuniones». Cancelar una reunión también lo borra.
- Usa la misma clave de ElevenLabs que la charla semanal, que además necesita el permiso «Speech to Text». Si falta, el repaso lo dice y
  se puede probar de nuevo sin perder lo grabado.
- Si la reunión se cierra antes de que termine, lo sigue la tarea de cada 10 minutos (`correrRepasos`).

## La nota

Cada reunión tiene su link (`/nota/<clave>`) para compartir en el grupo. Se abre en el teléfono, con la cuenta del Hub.

- Del 1 al 10. **Si no es un 10, hay que contar por qué.**
- **Nadie ve la de otro hasta que cargaron todos los que estuvieron** y la reunión llegó al cierre: ni en la pantalla, ni en la
  respuesta del servidor, ni desde Claude. Recién ahí aparece el resultado, con una animación que cambia según el promedio.
- Desde que se ven, no se cambian más.
- Quien se fue antes o no vino no traba el resultado. Si alguien no puede cargarla, quien conduce corrige su asistencia.
- El link solo no alcanza: hay que participar de ese equipo.

## Vínculos

Pedido de Dirección del 31/12/2026: traer a EOS los negocios, pedidos, empresas, contactos y documentos de los que se habla. Van en asuntos,
to-dos, uno a uno, titulares, buenas noticias, reconocimientos y rocas, hasta 10 en cada uno.

| Qué | Cómo | Qué se ve |
|---|---|---|
| Una ficha del Hub | «/» y unas letras mientras se escribe, o pegando su link | Sus datos de ahora: etapa y monto del negocio, PDV del pedido, teléfono del contacto |
| Un documento de la sección Documentos | También con «/» | Su nombre, y abre el documento |
| Un link (`https://`) | Pegándolo | El tipo de página (Planilla de Google, Página de Claude). El título no se puede leer sin la cuenta de cada uno, así que el nombre se cambia a mano |
| Un archivo o una foto, hasta 20 MB | Con el clip, pegando o arrastrando | En la reunión, la foto en grande |

A algo ya anotado se le suma o se le saca con el ícono del eslabón.

- **El vínculo viaja.** Un titular, un uno a uno o una roca que pasa a asunto se lo lleva, y el asunto se lo da a sus to-dos. También va escrito en la tarea de
  «A mis recordatorios», en la invitación de un uno a uno y en el mail con el resumen.
- **Cada uno ve lo que su perfil le deja.** De una ficha que no puede ver aparece solo el nombre, igual que en Tareas. Un link no comparte el documento: si alguien
  no tiene acceso en Google, no lo abre. En una pantalla compartida, todos ven lo que ve quien proyecta.
- **Los archivos** los ve solo quien participa del equipo. Van al depósito privado (`eos/` en R2) y se borran cuando se saca el último vínculo que los usa.
- **En la ficha no queda rastro para quien no participa.** Por eso en la tarea del recordatorio lo vinculado va escrito y no como vínculo de la tarea: si no, el to-do
  aparecería en el pedido o el negocio a la vista de todos.

**«Llevar a la reunión»**, arriba en la ficha de un negocio, un pedido, una empresa o un contacto, lo anota como asunto de uno de sus equipos. Debajo se ve qué hay
abierto en EOS sobre esa ficha. El botón y la lista aparecen solo a quien participa de algún equipo, y solo con lo de los suyos.

**Qué hay detrás de un número.** Al tocar un número que carga el Hub se ven los pedidos, los negocios o las no conformidades de esa semana, con los que llegaron
tarde primero. Lo que no está en el perfil de quien mira se cuenta sin decir qué es. El número quedó fijo el lunes y la lista se arma en el momento, así que puede
no dar justo: la pantalla lo aclara. La venta probable no tiene lista, porque sale de todos los negocios abiertos.

## Lo de cada uno

Pedido de Dirección del 31/12/2026: una pestaña **EOS en el Inicio**, con lo de cada persona y de todos sus equipos juntos. La ve solo quien
participa de alguno. El Inicio abre como siempre; la pestaña va en la dirección (`/?eos=1`) y no queda recordada. En el celular está en el
menú de la foto («EOS, lo tuyo»).

- **Tu parte para la reunión**: el número de la semana que cerró, si no lo carga el Hub, y los to-dos e hitos propios que vencen hasta ese
  día. Se resuelve ahí mismo. Los to-dos que vencen después están abajo, sin contar.
- **Sus números, rocas y uno a uno**, cada uno con el link a su equipo, y cómo viene cada equipo en total. De los demás no se ve nada más.
- **Anotar algo**: un asunto, un titular o un reconocimiento, sin esperar a la reunión.
- **La pregunta de la semana**, si quien lidera puso una en «Configurar». Es opcional, y la respuesta queda en Asuntos. Vuelve a aparecer
  después de cada reunión.

**El numerito** de la pestaña cuenta lo vencido y lo que vence hoy y, desde el día hábil anterior a la reunión, todo lo que falta para ella.
En «Antes de empezar» se ve quién llegó con su parte lista.

### A mis recordatorios

Nada de EOS pasa solo a las Tareas: cada uno elige con el reloj despertador qué to-dos e hitos **suyos** se lleva. Queda una tarea con su
fecha y van juntos: tildar uno tilda el otro, y si en EOS cambia el título o el día, cambia en la tarea. Si pasa a otra persona o se cierra
la roca, la tarea sale de la lista. La tarea no nombra la roca, porque las de la empresa las ve solo Dirección.

### Agendar un uno a uno

Lo usan solo las dos personas que tienen que hablar. Busca en los calendarios de Google de las dos hasta cuatro ratos libres en los próximos
cinco días hábiles, de 9 a 18. **Nada se agenda solo**: al elegir uno, se crea en el calendario de quien lo eligió, con la otra persona
invitada y el Meet. De la agenda del otro se ve nada más que cuándo pueden los dos. Si ya estaba agendado y no pasó, se mueve el mismo. Si los
calendarios no se pueden leer, queda el link para hacerlo desde Google Calendar.

### Avisos

Siempre a cada persona lo suyo. **A quien lidera no le llega lo que le falta a otro.**

| Qué | Cuándo | Por dónde |
|---|---|---|
| Lo que te falta para la reunión | El día hábil anterior y, si sigue sin cargar un número, ese día | La campanita, desde las 8, y un renglón en el resumen de la mañana que ya manda el Hub. No sale otro mail |
| El resumen de la reunión | 15 minutos después de terminar | Un mail a cada uno, con sus to-dos primero, lo que se resolvió y su rol de la próxima |

La nota va en el mail solo si ya cargaron todos; a quien le falta le llega el link. Lo que se habló y las propuestas de Claude no van por
mail. Si los avisos por mail del Hub están apagados, tampoco sale ninguno de estos.

## Íconos

Regla del 31/12/2026: cada parte de EOS tiene **un ícono, siempre el mismo**, en las pestañas, los títulos, la agenda de la reunión, el
cartel de cada parte, el origen de un asunto, la nota y la configuración. Salen todos de `web/src/eos/iconos.tsx`, con el mismo trazo que
los demás del Hub (`Icon`, en `web/src/lib.tsx`). Una parte nueva suma el suyo ahí.

- El ícono acompaña al nombre en lo que se elige o titula. Va **solo** cuando el dato se entiende igual (la hora de fin, la asistencia,
  el sonido, si un número se carga solo) y siempre con su texto al pasar el mouse y para lectores de pantalla (`Ico`).
- Las aclaraciones de un título van en `ayuda` (al pasar el mouse), no escritas al lado. Lo que ya dice la foto o el lugar no se repite.
- Color gris, el del texto: el color sigue siendo solo para estados.

## El logo

Es una marca registrada y este repositorio es público, así que **no está en el código**: se carga en Configuración → EOS (PNG, WebP o
SVG con fondo transparente, hasta 100 KB) y se muestra en un solo color. Sin logo, el menú dice «EOS».

## Desde Claude

Herramientas `eos*` (`src/worker/eosMcp.ts`, ver [CLAUDE.md](CLAUDE.md)), por las mismas rutas de la pantalla y con los mismos permisos.

## Cómo está hecho

| Archivo | Qué |
|---|---|
| `migrations/0253_eos.sql` | Las tablas `eos_*` |
| `src/eosReglas.ts` | Las reglas que usan igual el servidor y la pantalla: reloj, semanas, metas, rocas, nota y el sorteo de los roles |
| `src/worker/eosEquipos.ts` | Equipos, permisos, tablero, rocas, asuntos, to-dos, uno a uno y titulares |
| `src/worker/eosReunion.ts` | La reunión, la asistencia y la nota |
| `migrations/0254_eos_repaso.sql`, `src/worker/eosRepaso.ts` | La grabación, el paso a texto y el repaso de Claude |
| `migrations/0255_eos_roles.sql`, `src/worker/eosRoles.ts` | Los cuatro roles: cómo se guardan y cuándo se sortean |
| `src/worker/eosNumeros.ts` | Los números que se cargan solos |
| `migrations/0256_eos_mio.sql`, `src/worker/eosMio.ts`, `web/src/eos/InicioEos.tsx` | Lo de cada uno en el Inicio |
| `src/worker/eosTareas.ts` | «A mis recordatorios»: la tarea y lo de EOS, juntos |
| `src/worker/eosFalta.ts` | Qué le falta a cada uno, el numerito y los avisos |
| `src/worker/eosAgendar.ts` | Horarios libres de los dos y la reunión en Google Calendar |
| `src/worker/eosMail.ts` | El resumen de la reunión por mail |
| `migrations/0257_eos_vinculos.sql`, `src/worker/eosVinculos.ts`, `src/worker/eosVinculosApi.ts`, `src/eosLinks.ts` | Los vínculos: quién ve qué, buscar, archivos, y qué links valen |
| `src/worker/eosDetras.ts` | Qué hay detrás de un número |
| `src/worker/eosCambios.ts` | Guardar un cambio y dejar quién lo hizo |
| `web/src/eos/` | Las pantallas (`iconos.tsx`, el ícono de cada parte; `grabar.ts`, el micrófono y lo que falta mandar; `Repaso.tsx`; `Roles.tsx`; `vinculos.tsx`; `Ficha.tsx`, «Llevar a la reunión»; `Detras.tsx`, un número por dentro) |

No tiene que ver con «EOS - KPIs», el bloque del Inicio (`src/worker/eos.ts`), que sigue igual.

Cada cambio queda en `eos_cambios` con quién, cuándo, desde dónde y en qué reunión. De una nota queda que se cargó, no cuánto fue.

Pruebas: `test/eos-reglas.test.mjs`, `test/eos-equipos.test.mjs`, `test/eos-repaso.test.mjs` (con ElevenLabs y Claude simulados),
`test/eos-mio.test.mjs` (con Google simulado), `test/eos-links.test.mjs`, `test/eos-vinculos.test.mjs`, `test/pantalla-eos.test.mjs`,
`test/pantalla-eos-inicio.test.mjs` y `test/pantalla-eos-vinculos.test.mjs`. Para probar los avisos a
cualquier hora: `POST /hooks/eos/avisos?ahora=<fecha y hora>`, con una clave de administrador.

## Lo que falta

1. Responsables, con el Inicio según la función de cada uno, Visión y procesos clave.
2. El cierre del trimestre.
