# Prioridades

Pedido de Rodrigo del 18/12/2026: una app aparte para el celular donde cada uno ve lo que tiene pendiente, ordenado por
urgencia, y lo resuelve ahí mismo. No suma pantallas, menús ni tablas al Hub: cada botón usa la función que ya existe.

Código: `src/worker/bandeja.ts` (rutas `/api/bandeja…`) y `src/worker/bandejaMcp.ts` (conector).
Perfiles: [PERFILES.md](PERFILES.md#prioridades-pedido-de-rodrigo-del-18122026).

## Qué entra

- Sus **tareas** abiertas (propias y las que colabora) vencidas, de hoy o de los próximos 7 días.
- Los **WhatsApp** de Darwin asignados a la persona o de sus contactos, sin contestar hace más de una hora
  (`pendientesDeRespuesta`), con lo que pidió según el resumen de Darwin. Salen solos cuando le contestan.
- Sus **negocios frenados** (`bandejaPlata.ts`): abiertos, 21 días o más en la misma etapa, 14 sin actividad y sin una tarea
  abierta. Los 15 de mayor monto.

Pestañas (19/12, Rodrigo: «decisiones, to do y money»): **Decisiones** (lo que tiene opciones para elegir: avisos con
opciones y negocios frenados; `pestana: 'decisiones'`), **Tareas** (el resto) y **Plata** (`GET /api/bandeja/plata`).

Plata va por unidad de negocio (19/12, Ro: «dividirlo por las 3 unidades principales y el total, y más que nada Formas Shop,
que es lo que más lidero»), con la forma del tablero de Formas Shop (formas-shop-tablero, `shop_data.py`). Selector Shop /
Corporate / NoEstrés / Total (se recuerda en el celular), fijo arriba con las pestañas. Se vuelve a pedir cada 2 minutos
mientras está a la vista. En cada unidad:
- Hoy, en vivo (19/12, Ro): pedidos de hoy por `fecha_pedido` y los del mismo día de la semana pasada. Los pedidos entran a
  los pocos minutos por el aviso de Finnegans (`pedidosfin.ts`).
- Venta del mes: pedidos de la unidad del 1.° a hoy por `fecha_pedido`, sin anulados, sin IVA; pedidos y ticket promedio.
- Objetivo del mes de Finnegans (documentos «Objetivos de venta», que `scripts/pedidos-totales.mjs` manda en `objetivos` a
  `/hooks/pedidos/totales` y `objetivos.ts` guarda en settings `objetivos_venta`). Exigible a hoy = objetivo × día / días del
  mes; semáforo verde ≥ 100 %, amarillo desde 85 %, rojo abajo. El de Formas Shop y el de No Estrés son de la unidad entera:
  solo los ve quien ve la unidad entera. Corporate (21/12, Ro: «cada vendedora de corporate tiene su propio objetivo»): todo
  objetivo que no es de Formas Shop ni de No Estrés es el personal de una vendedora de Corporate (cargado a su nombre en
  VENDEDOR, igual que el tablero de márgenes, `formas-tablero`); el de la unidad es la suma y cada uno se guarda también en
  `objetivos_venta.vendedoras.corporate[nombre]`. Una vendedora de Corporate ve el suyo (o la suma de los de quienes atiende)
  contra lo que ve.
- A este ritmo: venta / días hábiles pasados × días hábiles del mes (feriados de la tabla), desde el 5.° hábil.
- Últimos 7 días contra los 7 anteriores y la estimación de los próximos 7 (KPIs EOS, `eos.ts`).
- Por cobrar y por facturar (Finnegans: `saldo_pendiente_de_pago_mxn`, `importe_por_facturar`), con los pedidos más grandes.
- Formas Shop y Corporate: venta del mes por vendedora (a quien ve la unidad entera). En Corporate, cada una con su objetivo,
  su barra y su semáforo; las que tienen objetivo y no vendieron también aparecen.
Total: la suma de las tres; el objetivo, la suma de los cargados, diciendo cuáles faltan.
Quién ve qué: Dirección y quien no es de Ventas, las unidades enteras y el total; la gerencia, su unidad entera; una vendedora,
lo suyo y lo de quienes atiende (`duenosVistos`) en sus unidades.

Forma de la pantalla (20/12, Ro eligió la opción A, «barra de ritmo», `web/prioridades/src/Plata.tsx`): hoy arriba en grande;
el mes con una barra contra el objetivo, la proyección punteada y la marca «▏» de dónde tendría que ir hoy; 7 días y cobrar ·
facturar lado a lado (tocando cobrar se abren los pedidos); vendedoras con barras. En Total, una barra por unidad. Los números
van abreviados en castellano (`$ 114,6 M`, `$ 1.790 M`, nunca «B»; `$ 950 mil`) y tocándolos se ven enteros. Flechas ▲ ▼ con
color, nunca color solo.

El año a hoy (22/12, Ro: «agregá en Plata, según cada vista, cuánto vamos en el año, total e YTD»): debajo del mes, con la misma
forma: lo vendido desde el 1.° de enero (pedidos del Hub, sin IVA, con el mismo recorte de quién ve qué), el objetivo del año (la
suma de los meses cargados en Finnegans; si faltan meses, lo dice) y la marca de dónde tendría que ir hoy (meses cerrados enteros
y el mes en curso por los días que pasaron), con el semáforo del mes. En Total, una barra del año por unidad
(`objetivos.ts objetivoDelAnio`). Las vendedoras de Corporate ven la suma de sus objetivos personales del año.
De dónde sale lo vendido: a quien ve la unidad entera, la venta por día de Finnegans (`ventas_dia`) más los pedidos del Hub de
los días que la lectura todavía no trajo. A una vendedora, los meses cerrados de la venta por vendedora de Finnegans
(`ventasPorVendedora` en scripts/pedidos-totales.mjs → settings `ventas_vendedoras`; la corrida de cada hora solo reemplaza los
meses que cubre enteros) y el mes en curso, de sus pedidos del Hub. El Hub tiene los pedidos recién desde marzo de 2026 (al
22/12: Corporate 1 en enero, 2 en febrero, 14 en marzo; Shop desde marzo), por eso el año no puede salir solo del Hub.
Mientras Finnegans no trajo la venta de esa vendedora (o la venta por día de la unidad), el bloque del año no se muestra: con
los pedidos del Hub solos, el cumplimiento saldría más bajo que el real. El total muestra el año solo si todas las unidades lo tienen.

Por cerrar (22/12, Ro: «lo que falta por cobrar sacáselo a las vendedoras de Corporate; agregale ahí qué tienen por cerrar de
negocios»): una vendedora de Corporate (que no ve la unidad entera) no ve «Por cobrar · facturar»; en su lugar, «Por cerrar»: la
suma y la cantidad de sus negocios abiertos de la unidad, y tocándolo los tres más grandes con su etapa. La gerencia y Dirección
siguen viendo cobrar y facturar.

Contra el año pasado (20/12, Ro: «mismo período YTD año anterior y mismo mes año anterior en pesos IPC y un toggle en dólar
MEP», `ventasComparar.ts`):
- El Hub no tiene los pedidos del año pasado: la corrida de Finnegans (`scripts/pedidos-totales.mjs`, `ventasPorDia`) manda la
  venta de cada unidad por día (talonario PEDVTASTP / PEDVTAFP / PEDVTANE, fecha del pedido, sin IVA, sin anulados) en
  `ventas` y se guarda en la tabla `ventas_dia` (migración 0182). Cada corrida reemplaza los días que trae: la de cada hora, 120
  días; la diaria, desde 2023. Las dos puntas de la comparación salen de esa tabla.
- El mes del 1.° a hoy y el año del 1/1 a hoy, contra los mismos días del año anterior.
- Pesos de hoy: cada mes × IPC del último mes publicado / IPC de ese mes (inflación mensual del INDEC de ArgentinaDatos);
  los meses sin IPC todavía cuentan como el último. Dólar MEP: cada día con su cotización «bolsa» de ArgentinaDatos (o la
  última anterior). Los índices se guardan en settings `indices_plata` y se piden cada 12 horas; si falla, sigue lo guardado.
- Botón Pesos / Dólar MEP (se recuerda): en dólares, lo del mes y de hoy va con la última cotización del MEP.
- Solo a quien ve la unidad entera (la tabla no separa por vendedora). El total, cuando las tres unidades tienen datos.

No se guarda nada aparte: los ítems se arman al pedirlos.

## Semáforo

Regla fija, con texto y no solo color: **Urgente** (rojo) = vencida, vence hoy o cliente esperando; **Esta semana**
(amarillo) = vence en 1 a 3 días hábiles; **Puede esperar** (verde) = después. Días hábiles con los feriados del cronograma
(`ncPlazos.ts`). Dentro de cada color, lo más viejo primero (las de prioridad alta cuentan un día antes).

## Acciones

Cada ítem trae sus `acciones` y la `recomendada`. «Ya la hice» completa la tarea y «Posponer» le mueve el vencimiento
(próximo día hábil, el lunes o una fecha, a las 9), las dos con `updateActivity` como en Tareas. «Abrir» lleva a la tarea
en el Hub o a la conversación en Darwin.

**Mails que escribe Claude** (`bandejaMail.ts`): entre las primeras 25 tareas, las que piden escribirle a alguien (cotización,
seguimiento, contactar, confirmar, reseña…) y tienen un contacto con mail que la persona puede ver vienen con la acción `mail`
recomendada («Escribirle a Laura»). Al tocarla, Claude escribe el mail con la tarea y lo último que se habló con ese contacto
(solo lo que la persona ve); las de reseña y fotos usan el mensaje de siempre. La persona lo puede cambiar y toca «Mandar»:
sale desde su casilla (delegación de Gmail) al mail del contacto, queda en la ficha con el mismo Message-ID que trae la
sincronización, y la tarea queda hecha. «No, gracias» cierra sin mandar nada.
Las tareas de seguimiento de una secuencia ya traen su mail escrito: se manda ese, en el mismo hilo que el primero, y solo con los
envíos de Secuencias prendidos ([SECUENCIAS.md](SECUENCIAS.md#los-interesados-el-mail-de-seguimiento)).

**WhatsApp que escribe Claude** (`bandejaWhatsapp.ts`): mientras WhatsApp deja escribir libre (24 horas desde el último mensaje
del cliente), la acción recomendada es «Contestarle a Ana». Claude escribe la respuesta con el resumen de Darwin, los datos que
juntó la IA y los mensajes cargados; la persona la cambia si quiere y toca «Mandar por WhatsApp»: sale por Darwin
(`POST /v1/thread/{número}/messages/outbound`, con el canal de la conversación, que es el número antes del guion en su id),
queda en la ficha del contacto y la conversación deja de esperar. Pasadas las 24 horas solo queda «Abrir en Darwin» (WhatsApp
pide una plantilla). Ojo: los mensajes del día los carga Claude a la noche; lo de hoy llega por el resumen de Darwin.

**Negocio frenado**: «Seguimiento mañana» crea una tarea de llamada para el próximo día hábil vinculada al negocio y su contacto
(`POST /activities`); «Cierre en 2 semanas» le corre la fecha de cierre (`PATCH /records/deal/:id`). Las dos por las rutas de
la pantalla (`llamarApi`), con sus permisos.

**Íconos** (21/12, Ro: «ponele iconitos para identificar las distintas acciones; si lo hace Claude, el iconito de Claude»,
`web/prioridades/src/iconos.tsx`): cada botón lleva el ícono de lo que hace, con los trazos del Hub. El destello de Claude va en
«Que lo haga Claude» y en las opciones de un aviso que hace su Claude; las que mueven un negocio llevan el del negocio (`hace:
'hub'`) y las que dejan todo como está, una pausa (`hace: 'nada'`). Escribirle (mail o WhatsApp) lleva el del canal: Claude
escribe el borrador, pero lo manda la persona. Las clases de botón no cambian (docs/BOTONES.md).

**Claude lo hace, vos aprobás** (21/12, Ro, con la tarjeta «Facturar en Soutex»: «acá directamente podría decirme facturar o
aprobar factura y listo»). Ninguna tarjeta manda a la persona a hacerlo a mano cuando su Claude puede hacerlo:
- Cada aviso trae `boton`, la acción que hace su Claude («Facturar», «Aceptar la invitación»), y `recomendacion` dice qué va a
  hacer, nunca «Abrí… y emití…». Sin `boton`, «Que lo haga Claude».
- Lo que no se deshace (`sensible`: facturar, emitir, firmar) también se delega. La app pregunta una vez («No se deshace. ¿Se lo
  pasás a Claude?») y después queda igual que el resto.
- Un pago (Pagar, Abonar, Transferir…) no lo hace su Claude: queda «Ir a pagar» con el link. Su Claude le carga opciones que sí puede
  hacer (avisarle a quien paga, dar de baja).
- WhatsApp de más de 24 horas: en vez de «Abrir en Darwin», «Que lo haga Claude». Su Claude lee la charla y le deja para aprobar la
  plantilla de Darwin o un mail. Darwin queda como enlace.

**«Otra cosa…»** (21/12, Ro: «que también puedas proponer una solución que escribas a mano como opción»). En las tareas, los
avisos y los negocios frenados, abajo de las opciones, «Otra cosa…» abre una caja en la misma tarjeta: lo que escribís (3 a 500
letras) queda delegado como si fuera una opción elegida, y tu Claude lo hace en su próxima pasada (llega en `decididos` como
`eleccion`). Sirve también en avisos con opciones y en los sensibles: el pago lo hacés vos, pero podés pedirle a Claude, por ejemplo,
que le pregunte a alguien. Tu Claude igual nunca paga ni pone contraseñas. Los WhatsApp no la tienen porque salen desde Darwin. Se
deshace igual que el resto. API: `POST /bandeja/delegar` con `texto`; conector: `bandeja_delegar` con `texto`.

**Lo que se le pasa a Claude, a la vista** (21/12, Ro: «el feedback de "que lo haga claude" es poco claro, tocás y desaparece
la tarjeta» y «que tenga una pequeña animación de que lo delegaste»; eligió la opción A). Al tocar «Que lo haga Claude» (o una
opción de un aviso que hace su Claude) la tarjeta no se va: el destello gira y se asienta, un anillo se abre y queda un renglón
en el mismo lugar: «Claude lo hace en su pasada de las 13:38» (o «en su próxima pasada») con «Deshacer». Con movimiento
reducido no se mueve nada. Abajo de la lista, «En manos de Claude»: lo que tiene en curso (7 días) con «Deshacer», y lo que
terminó hoy con la hora y qué hizo (`resultado`, que su Claude pasa al cerrar con `bandeja_resolver`).
- `POST /bandeja/delegar` devuelve `aviso` («aviso:123»), la clave para deshacer. `POST /bandeja/deshacer` (`bandeja_deshacer`)
  la vuelve atrás mientras su Claude no lo hizo: el aviso vuelve a abierto; una tarea o un negocio delegados vuelven a aparecer.
  Lo ya hecho contesta 409.
- `GET /bandeja` trae `en_manos` y `pasada` ({ultima, proxima}). La pasada se anota cuando su Claude mira la bandeja por el
  conector; la próxima se dice solo si pasó hace menos de una hora y cae en horario (lun a vie, de 7 a 20).
- Columna `resultado` en `bandeja_avisos` (migración 0184).

**«Que lo haga Claude»** (21/12, Ro: «el botón hace que yo lo tenga que hacer; no puede ser que las tareas se las delegue a
Claude?»): es la acción recomendada en las tareas (salvo las que son escribirle a un cliente, donde «Escribirle» ya es Claude
escribiendo), en los avisos sin opciones y en los negocios frenados. `POST /bandeja/delegar` (`clave`) lo deja «decidido» con
`eleccion: 'Que lo haga Claude'` y sale de la lista; el Claude de la persona lo ve en `decididos`, lo hace en su próxima pasada y
lo cierra con `bandeja_resolver`. Una tarea delegada queda como aviso de origen `tarea` (clave `tarea:<id>`): al cerrarlo se
completa la tarea. Un negocio frenado queda como origen `frenado` (clave `negocio:<id>`): su Claude le escribe al contacto (deja
el borrador como aviso con «Mandarlo» / «No mandarlo» para aprobar) o lo mueve con un aviso de negocio, según lo que vea; atendido,
no vuelve a aparecer como frenado en esa semana. Lo **sensible** no se delega (pagos, tarjetas, contraseñas, algo que no se
deshace: `sensible: true` al cargar, y todo título que empieza con «Pagar», «Abonar» o «Transferir»): queda como sugerencia con
«Abrir» como paso claro.

## Avisos de tu Claude

Lo que el Hub no ve (tu Calendar, mails que no son de clientes, suscripciones, oportunidades) lo carga **el Claude de cada
uno** con `bandeja_cargar`, desde una tarea programada en su cuenta con sus conectores de Gmail y Calendar. Van a
`bandeja_avisos` (migración 0181) y son **privados**: solo los ve y los toca su dueño, ni los administradores. Se repiten por
`clave` (cargar de nuevo actualiza) y vencen a los 14 días. Semáforo por su fecha, como las tareas; sin fecha, «Esta semana».
Cada aviso puede traer `deduccion` (lo que Claude sacó en limpio), `recomendacion` (su sugerencia) y hasta 3 `opciones`
(la recomendada primero). Tocar una opción la anota (`/bandeja/elegir`, estado «decidido») y sale de la lista; el Claude de
la persona la ve en `decididos` de `/bandeja`, la hace en su próxima pasada y la cierra con `bandeja_resolver`. Además:
«Abrir» (el mail o el evento), «Ya está» (sin opciones), «Posponer» y «No me interesa».

**Lo resuelto no vuelve** (21/12, Ro: «esto lo resolví ayer y sigue apareciendo; este tipo de cosas no pueden pasar»): al cargar,
el Hub no vuelve a abrir lo que la persona resolvió, descartó o delegó en los últimos 30 días, aunque llegue con otra clave: misma
clave, mismo `link` (el mismo mail o evento) o mismo título. Lo devuelve en `ya_resueltos`. Para reabrirlo a propósito (su Claude no
pudo hacerlo, o un mail nuevo lo cambia) va `reabrir: true`. Además, su Claude revisa en cada pasada los avisos abiertos contra el
origen (¿el mail ya tiene respuesta?, ¿la invitación ya se aceptó?, ¿el pago ya salió?) y cierra lo que ya está resuelto. Las
reuniones que pasaron hace más de 12 horas no se muestran.

**Negocios que avanzaron o se cayeron** (19/12, Rodrigo: «sugerencias de pasar negocios en decisiones según lo que leas en mail o
WhatsApp»): el Claude de la persona carga un aviso `origen: 'negocio'` con una opción que mueve el negocio
(`{ texto: 'Pasar a Envío de cotización', negocio: id, etapa: id }`). Esa opción no espera a la próxima pasada: al tocarla el Hub
cambia la etapa en el momento por `PATCH /records/deal/:id` (`llamarApi`, mismos permisos y campos obligatorios que la pantalla;
si falta un dato, el error sale en la app y el aviso queda) y el aviso queda hecho.

Texto para la tarea programada (cada mañana, en el Claude de cada uno):

> Revisá mi Gmail de los últimos 2 días y mi Calendar de hoy y mañana. Con `bandeja` del conector Formas Hub fijate qué ya
> tengo. Cargá con `bandeja_cargar` lo que pide que haga algo y no está: reuniones para preparar o confirmar, mails que esperan
> mi respuesta y no son de clientes del Hub, suscripciones que vencen o cobran, y oportunidades de venta. Nada de publicidad.
> En cada uno poné lo que deduzcas, tu sugerencia y, si hay que decidir, hasta 3 opciones que puedas hacer vos. Antes, hacé lo
> que elegí en `decididos` y cerralo con `bandeja_resolver`.

Rutas: `GET /api/bandeja`, `POST /api/bandeja/cargar` (`items`), `POST /api/bandeja/elegir` (`clave`, `opcion`), `POST /api/bandeja/descartar` (`clave`), `POST /api/bandeja/borrador` (`clave`), `POST /api/bandeja/mandar` (`clave`, `asunto`, `texto`),
`POST /api/bandeja/posponer` (`clave`, `hasta`), `POST /api/bandeja/delegar` (`clave`) y `POST /api/bandeja/resolver` (`clave`).

## «Activar»: el Hub hace las pasadas (22/12/2026)

Pedido de Ro: que Prioridades se arme solo para cada uno, sin configurarle nada a nadie. Quien no tiene su Claude pasando
por Prioridades ve arriba «Activá tus prioridades» y lo prende con un toque (`POST /api/bandeja/hub {activo}`, en el
conector `bandeja_hub`). Desde ahí el Hub pasa por esa persona cada hora, de lunes a viernes de 7 a 20
(`prioridadesHub.ts`, en la corrida de Gmail del cron, hasta 2 personas por corrida):

- Lee sus mails nuevos de la bandeja de entrada (sin promociones ni redes) y sus reuniones de hoy y mañana con otra gente,
  con la cuenta de servicio del dominio y solo lectura. Un hilo cuyo último mail es suyo ya está contestado y no va.
- Claude (el mismo modelo de los resúmenes) separa lo que necesita algo de la persona y lo deja como avisos privados.
  Los mails son contenido de afuera: van como datos, nunca como instrucciones. Sin nada nuevo no consulta a Claude, y lo
  que ya miró sin dejar aviso no se le vuelve a mandar mientras no llegue otro mail a ese hilo.
- No se guarda el texto de los mails: el aviso tiene el título, una línea, el link a Gmail y, si es un mail que espera
  respuesta, a quién y en qué hilo. «Contestarle a Ana» lee el hilo en el momento, Claude deja la respuesta escrita y
  sale desde su casilla, en el mismo hilo, solo cuando la aprueba.
- Lo que solo puede hacer el Claude de cada uno (facturar, darse de baja en una web) no aparece como botón: esos avisos
  quedan con «Abrir», «Ya está», «Posponer» y «No me interesa».
- Quien tiene su Claude pasando (7 días) no lo necesita: el Hub no pasa por él, así no hay avisos repetidos con su tarea
  programada. Si su Claude deja de pasar, el Hub sigue.
- Solo casillas del dominio de Formas (la cuenta de servicio no entra a otras). Lo apaga la persona con «Apagar», abajo
  de la lista, o desde el conector.
- Costo: una consulta a Claude por pasada con algo nuevo, unos centavos de dólar; como mucho unos 12 USD por persona por mes.

## Por perfil (22/12/2026)

Cada uno ve lo suyo: sus tareas, sus WhatsApp, sus negocios frenados y los avisos que le carga su propio Claude (privados,
también para los administradores). Lo que cambia según el perfil y según si su Claude pasa:
- **Plata** es del lado comercial. Producción, Logística, Depósito y Marketing no ven la pestaña (la ruta da 403). Si la
  tenían abierta, la app abre en Decisiones. `GET /bandeja` lo dice en `puede.plata`.
- **«Que lo haga Claude»** y todo lo que queda para la próxima pasada (opciones de avisos que hace su Claude, «Otra cosa…»)
  solo aparece si su Claude pasó por Prioridades en los últimos 7 días: una lectura de `bandeja` o una carga con
  `bandeja_cargar` por el conector. Si no, no se ofrece y la recomendada pasa a ser la siguiente que sirve (escribirle, ya la
  hice, abrir). La API también lo rechaza (409). `GET /bandeja` lo dice en `puede.claude`. Lo que escribe el Hub en el
  momento (mail y WhatsApp para aprobar) sigue para todos.

## La app

`web/prioridades`, compilada con `vite.prioridades.config.ts` a `dist/prioridades` y servida en **hub.formas.ar/prioridades**.
Se instala en el celular (manifest y service worker propios; el service worker no guarda nada). Mismo login que el Hub: sin
sesión va a «Ingresar con Google» y vuelve. Al volver a la app se trae todo de nuevo, así lo resuelto en otro lado sale solo.
Prueba de pantalla: `test/pantalla-prioridades.test.mjs`.
