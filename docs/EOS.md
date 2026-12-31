# EOS

Pedido de Dirección del 31/12/2026: la reunión semanal de EOS (la «L10») adentro del Hub, en lugar de una planilla. Cada equipo tiene
su tablero de números, sus rocas, sus asuntos y su reunión, y el Hub carga solo lo que ya sabe.

Está en **beta**. Esto es la primera parte, la reunión. Lo que falta está al final.

## Quién lo ve

**Solo quien participa de algún equipo.** Los demás no lo ven en el menú, ni entrando con el link, ni desde Claude. Tampoco los
administradores que no participan. Quien está en varios equipos cambia de uno a otro arriba, con un clic, y cada equipo tiene lo suyo.

Con «Ver como», quien mira también tiene que participar de ese equipo.

| Quién | Qué puede |
|---|---|
| Superadmins | Crear y cerrar equipos, elegir el líder y de quién depende (Configuración → EOS), y el logo. Si no participan de un equipo, ven solo cómo está armado |
| Líder del equipo | Todo lo de su equipo: quiénes participan, día y hora, minutos de cada parte, números, rocas de todos y rocas de la empresa |
| Quien toma nota o cuida el tiempo | Conducir la reunión y cargar cualquier número |
| Cualquiera que participe | Asuntos, to-dos, uno a uno y titulares; su voto; sus números y sus rocas; empezar la reunión y conducir la que empezó |
| Administradores, y quienes tienen el Inicio de Dirección, si participan | Además, elegir los números que carga el Hub, porque muestran resultados de la empresa |
| Depósito y «Solo mira» | No participan |

Las **rocas de la empresa** se cargan en el equipo de Dirección y **las ven solo los que participan de esa reunión**, no todos los que
tienen EOS (regla de Dirección, 31/12/2026). En los demás equipos no aparecen, ni para quien está en los dos: así no quedan a la vista
cuando se comparte la pantalla. Entre equipos no se ve nada de lo que se carga.

Está todo en una sola función, `entrar` (`src/worker/eosEquipos.ts`): ninguna ruta lee nada de un equipo sin pasar por ahí. Cambiar
quién lo ve es cambiar esa función.

## Un equipo

Se arma en **Configuración → EOS**: nombre, líder, quiénes participan, quién toma nota, quién cuida el tiempo, día y hora, de qué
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
- **Uno a uno.** Lo que dos personas quedaron en hablar aparte. A las dos semanas sin resolverse, tarjeta amarilla.
- **Titulares, buenas noticias y reconocimientos.** A quien reconocen le llega un aviso en la campanita.
- **Reuniones.** Las anteriores: a qué hora empezó, quiénes vinieron, qué se resolvió y la nota.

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

**Por ahora no graba nada**, ni con todos presentes ni a distancia.

## La nota

Cada reunión tiene su link (`/nota/<clave>`) para compartir en el grupo. Se abre en el teléfono, con la cuenta del Hub.

- Del 1 al 10. **Si no es un 10, hay que contar por qué.**
- **Nadie ve la de otro hasta que cargaron todos los que estuvieron** y la reunión llegó al cierre: ni en la pantalla, ni en la
  respuesta del servidor, ni desde Claude. Recién ahí aparece el resultado, con una animación que cambia según el promedio.
- Desde que se ven, no se cambian más.
- Quien se fue antes o no vino no traba el resultado. Si alguien no puede cargarla, quien conduce corrige su asistencia.
- El link solo no alcanza: hay que participar de ese equipo.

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
| `src/eosReglas.ts` | Las reglas que usan igual el servidor y la pantalla: reloj, semanas, metas, rocas y nota |
| `src/worker/eosEquipos.ts` | Equipos, permisos, tablero, rocas, asuntos, to-dos, uno a uno y titulares |
| `src/worker/eosReunion.ts` | La reunión, la asistencia y la nota |
| `src/worker/eosNumeros.ts` | Los números que se cargan solos |
| `web/src/eos/` | Las pantallas (`iconos.tsx`, el ícono de cada parte) |

No tiene que ver con «EOS - KPIs», el bloque del Inicio (`src/worker/eos.ts`), que sigue igual.

Cada cambio queda en `eos_cambios` con quién, cuándo, desde dónde y en qué reunión. De una nota queda que se cargó, no cuánto fue.

Pruebas: `test/eos-reglas.test.mjs`, `test/eos-equipos.test.mjs` y `test/pantalla-eos.test.mjs`.

## Lo que falta

1. El repaso de Claude al terminar: qué se habló y no quedó anotado.
2. EOS en el Inicio de cada uno, avisos y resumen por mail.
3. Vincular negocios, pedidos, empresas, contactos y documentos.
4. Responsables, Visión y procesos clave.
5. El cierre del trimestre.
