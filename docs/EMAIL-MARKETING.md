# Email marketing

Pedido de Rodrigo del 03/12/2026, sobre el documento «Módulo de Email Marketing — Requisitos» de Eros (los ID de abajo,
como CON-02, son los de ese documento). El objetivo: armar, aprobar, mandar y medir mails de marketing a los contactos del
Hub sin caer en spam y cumpliendo la ley 25.326, sin una segunda base de contactos y reusando lo que el Hub ya tiene.

Se hace en partes, cada una en su PR. La fase 1 del documento son 7:

| Parte | Qué | Estado |
|---|---|---|
| 1 | Estado de marketing en el contacto, permiso con evidencia, temas, supresión e historial | Publicado (PR #201) |
| 2 | Importador con base del permiso obligatoria y validación de mails | Publicado (PR #204) |
| 3 | Segmentos y listas (sobre los filtros y etiquetas de siempre), con conteo y exclusiones | Publicado (PR #206) |
| 4 | Plantillas de marca y editor por bloques, con pie legal | Publicado (PR #210) |
| 5 | Campañas: prueba, aprobación por otra persona, programación (solo en modo prueba) | Abajo |
| 6 | Envío real por Amazon SES (elegido el 04/12/2026), bajas en un clic, frenos y calentamiento | Abajo |
| 7 | Métricas por campaña y tablero de salud en Analíticas | Pendiente |

Para prender el envío real (parte 6) hacen falta cosas que no son código: la cuenta de AWS y su salida del sandbox, el
subdominio y su DNS, la casilla de respuestas, la revisión del abogado, la inscripción de la base y las bajas y rebotes de
DataCrush (ver [Puesta en marcha](#puesta-en-marcha-lo-que-no-es-código)).

## Parte 1: estado de marketing y supresión (`src/worker/marketing.ts`, migración 0120)

**En la ficha del contacto**, la tarjeta «Email marketing» (`web/src/pages/EmailMarketing.tsx`, `MarketingCard`) muestra:

- El estado: *Puede recibir*, *Sin permiso* (lo que tienen todos al principio), *En pausa*, y los que vienen de la supresión:
  *Se dio de baja*, *Rebotado*, *Marcó spam*. La supresión manda sobre lo guardado (CON-02).
- La base del permiso y su evidencia: cómo lo dio (se suscribió, es cliente, pidió presupuesto, evento, alta manual), cuándo,
  quién lo cargó y el motivo (CON-03, LEG-03). Para que pueda recibir hacen falta base, al menos un tema y un motivo.
- Los temas a los que está suscripto (CON-04). Por defecto: Catálogos y novedades, Eventos, Ofertas de formas.shop
  (`settings.mk_temas`; todavía sin pantalla para cambiarlos).
- Si la casilla es personal o laboral, de un sector (info@, ventas@…) o descartable (CON-06, CON-09). Se calcula del mail.
- El historial: cada cambio de estado, permiso, temas o supresión, con quién, cuándo, desde dónde y por qué. No se borra
  (CON-05) y va por email, así sigue aunque el contacto se borre o se vuelva a cargar.

**La lista de supresión** (Marketing → Email marketing → Supresión) guarda bajas, rebotes duros y quejas por email, no por
contacto: un mail ahí no vuelve a poder recibir aunque se reimporte o lo cargue un comercial (IMP-03). Nadie lo saca a mano,
ni un administrador: vuelve solo si la persona se suscribe de nuevo y lo confirma desde su casilla (BAJ-09, en una parte
posterior). Se carga:

- desde la ficha, con «Dar de baja», cuando alguien lo pide por teléfono o por mail (BAJ-03, BAJ-06);
- desde un CSV (solo Admin): las 14 bajas y los 260 rebotes de HubSpot y lo que conserve DataCrush (IMP-05, IMP-06). Toma
  las columnas email, motivo (baja, rebote, queja y sus nombres en inglés), fecha y detalle; lo que ya estaba queda como
  estaba.

## Parte 2: importar contactos con permiso (`marketing.ts`, `Import.tsx`)

Al importar contactos, Marketing y los administradores ven, antes de importar:

- **Cómo vienen los mails** (IMP-04): mal escritos, errores de tipeo con la corrección sugerida (gmial.com → gmail.com,
  .con → .com…), dominios que no reciben mails (se pregunta por DNS: MX o A; hasta 150 dominios por archivo), repetidos en
  el archivo, los que ya están en la supresión, de un sector (info@, ventas@) y descartables. Se puede corregir los tipeos y
  saltear las filas con el mail mal escrito o sin correo.
- **El permiso de marketing de todo el archivo** (IMP-02): por defecto «Sin permiso». Para que puedan recibir, se elige la base,
  los temas y de dónde sale el archivo, y se confirma que son clientes o dieron su permiso y que no es una base comprada ni
  armada a mano (IMP-07). La confirmación, el archivo, la fila y quién importó quedan como evidencia en cada contacto y en
  el historial (origen «importacion»).
- La supresión manda (IMP-03): un dado de baja o rebotado se importa igual pero sigue sin recibir. Quien ya podía recibir queda
  como estaba (no se le pisa la evidencia). El resumen cuenta aparte los contactos en pausa. Si la fila coincide por
  teléfono con una ficha de otra dirección, se informa el conflicto y se omite el permiso.

La migración 0189 controla los cambios de correo en la ficha y las sincronizaciones. Si cambia la dirección después
de quitar espacios y normalizar mayúsculas, se limpian la base, la evidencia y los temas. La ficha queda sin permiso
o mantiene la pausa. La supresión y los enlaces de preferencias siguen asociados a la casilla original. El historial
se conserva. Conviene revisar los cambios de dirección anteriores a la migración porque esta regla actúa hacia adelante.

API: `POST /api/marketing/revisar-emails` (Marketing y Admin), `GET /api/marketing/opciones` y el campo `marketing` de
`POST /api/import/contact`. El DNS se consulta en `DNS_API_URL` (por defecto `https://cloudflare-dns.com/dns-query`).

### Permiso en lote (pedido de Rodrigo del 04/12/2026)

Para los contactos que ya están en el Hub, sin volver a importarlos: en **Contactos**, con varios elegidos, «Permiso de
marketing»; y en un segmento, al ver los «sin permiso», «Darles permiso a los N». Se puede:

- **Dar el permiso**: con las mismas reglas que el importador (base, temas, de dónde sale y la confirmación). La supresión
  manda, quien está en pausa sigue en pausa y quien ya podía recibir queda como estaba. Queda en el historial de cada
  contacto como «En lote: …» (origen `lote`), con quién lo hizo.
- **Sacar el permiso**: con motivo obligatorio; pasan a «sin permiso» (no es una baja: no van a la supresión).

Marketing y Admin, sobre los contactos que ven; «Solo mira» no. Hasta 500 por vez (la pantalla y Claude los mandan de a
500). API: `POST /api/marketing/permiso-lote` (`accion` dar o quitar, `ids`, `base`, `temas`, `detalle`, `confirmo`) y
`POST /api/marketing/segmentos/ids` (los contactos de un segmento, con `motivo: 'sin_permiso'` solo esos). Prueba:
`test/permiso-lote.test.mjs`. Para seguir después de los primeros 5.000 contactos se pasa `siguiente` como `despues`
hasta que sea nulo. Cada tanda vuelve a verificar las direcciones y los estados al escribir los permisos y su historial.

### Permiso por defecto (decisión de Rodrigo del 04/12/2026)

Rodrigo pidió que los contactos arranquen con permiso y que se les saque cuando haga falta. Se eligió hacerlo con los que
tienen relación con Formas, para cuidar la ley 25.326 y la cuenta de SES (lo que más rebota y genera quejas es mandarle a
quien nunca nos dio el mail):

- **Base «cliente»**: contactos de empresas que compraron (con «Última compra» de Finnegans).
- **Base «conversacion»** («Habló con un comercial»): contactos con una llamada, una reunión, un WhatsApp o un mail que
  respondieron. Un mail que solo mandamos nosotros no cuenta (es prospección).
- Con todos los temas. En el historial, origen `automatico` y sin persona.
- **No toca** a quien ya tiene un estado guardado: a quien le sacaron el permiso, lo pausaron o ya lo tenía, no se le vuelve
  a dar. Tampoco a la supresión ni a los de Formas. Un mail mal escrito queda «sin permiso».
- Una vez por hora empieza la revisión automática de hasta 300 contactos candidatos. Cada paso examina como máximo
  1.000 contactos con correo, en orden de id, aunque ninguno cumpla las condiciones. Cada tanda guarda hasta 50 estados,
  sus historiales y el avance en una transacción. Vuelve a comprobar el mail, las bajas y los permisos al guardar.
- Después de los envíos, el cron de Marketing continúa donde quedó. Hace una pausa si D1 está ocupada, si un paso tarda
  400 ms, si ya pasaron 2 segundos o si completó 12 pasos. Puede seguir cinco minutos después. Al agotar el cupo sigue
  la hora siguiente. Al terminar la vuelta vuelve a revisar desde el principio en la próxima hora para detectar compras
  y conversaciones nuevas de contactos viejos. El avance queda en `settings.mk_permiso_avance`.
- Un administrador puede correr la revisión en el momento desde la pantalla o el conector (hasta 1.000 candidatos).
  Esa acción recorre desde el principio sin modificar el avance automático.
- Se ve arriba de Email marketing → Supresión. Lo prende o apaga un administrador (`settings.mk_permiso_auto`, queda en
  `mk_config_cambios`); apagado, los que ya tienen permiso lo conservan.
- El pie legal suma el «por qué le llega» de la base nueva: «estuviste en contacto con nuestro equipo comercial».

API: `GET /api/marketing/permiso-por-defecto` (Marketing y Admin), `PUT` con `activo` y `POST …/correr` (Admin). Prueba:
`test/permiso-defecto.test.mjs` y `test/sincronizaciones-carga.test.mjs`.

## Parte 3: segmentos y listas (`src/worker/segmentos.ts`, `Segmentos.tsx`, migración 0122)

Marketing → Email marketing → **Segmentos y listas**. No hay una base aparte: todo sale de los contactos del Hub.

- **Segmento** (SEG-01, SEG-02): una regla con los mismos filtros Y/O de las listas del CRM, sobre el contacto, su empresa
  (empresa · rubro, estado del cliente, última compra…), sus etiquetas, la unidad de negocio y el tipo de relación. Se
  recalcula cada vez, así que un contacto nuevo que cumple la regla entra solo. Los filtros por actividad de email (abrió,
  hizo clic) llegan con las métricas (parte 7).
- **Lista fija** (SEG-01): los que se cargan a mano. Desde Contactos, seleccionando y «Agregar a una lista» (también con
  «Seleccionar los N» de un filtro), o pegando mails en la lista. Estar en una lista no da permiso. En la ficha del
  contacto, la tarjeta Email marketing muestra en qué listas está.
- **Exclusiones que no se pueden sacar** (SEG-03): sin email, en la supresión, en pausa, sin permiso y, cuando se elige
  el tema del envío, sin ese tema.
- **Exclusiones a elección** de cada segmento (SEG-04): internos de Formas (mails de formas.ar, formaspublicitarias.com,
  soutex.com.ar o tipo de relación «Equipo»), los que tienen un negocio abierto (ellos o su empresa) y los que están en
  otro segmento o lista (la competencia, por ejemplo, se carga en una lista y se excluye). «Recibió un mail en los últimos
  N días» llega con el envío real (parte 6); mientras tanto lo cubre el tope de la semana de las campañas.
- **Conteo en vivo** (SEG-05): mientras se arma, cuántos entran, de cuántos, y cuántos quedan afuera por cada motivo; se
  puede ver quiénes son en cada caso. Si dos contactos tienen el mismo mail, cuenta uno (le llega uno solo).
- **Activos** (SEG-06) viene armado y no se borra: contactos de empresas que compraron en el último año y los que
  hablaron con un comercial en los últimos 90 días. Los clics de DataCrush se suman cuando llegue ese export.

Al combinar dos contactos, el historial y las listas pasan al que queda. Solo se traslada un permiso si coincide
la dirección de correo y la ficha que queda todavía no tiene estado guardado.

La lista pide los totales de hasta seis segmentos por vez en `POST /api/marketing/segmentos/conteos`. Actualizar
renueva los números. Salir de la pantalla cancela el pedido y un error de sobrecarga detiene los siguientes.
Los conteos, las vistas previas y la consulta de identificadores quedan fuera de la cola de guardados.

API: `GET`/`POST /api/marketing/segmentos`, `GET`/`PUT`/`DELETE /api/marketing/segmentos/:id`,
`POST /api/marketing/segmentos/contar`, `POST /api/marketing/segmentos/:id/contactos` y `.../quitar`.

### Segmentos sugeridos (pedido de Rodrigo del 04/12/2026)

En la pestaña, el botón **Sugeridos** (abierto de entrada mientras haya menos de 3 segmentos propios) muestra segmentos de
partida con criterio de email marketing B2B, armados solo con datos que el Hub ya tiene (`SUGERIDOS` en `segmentos.ts`):
clientes del último año, mejores clientes (3 compras o más), en riesgo, para reactivar (compraron pero no en el último
año), prospectos en conversación (sin compras y con contacto en 6 meses), contactos nuevos (bienvenida), conocidos en
eventos, por unidad de negocio y por provincia. Cada uno dice para qué sirve, un consejo, el tema sugerido y qué ajustar.
«Usar» abre el editor ya cargado; no se guarda nada hasta que se toca Guardar. Son dinámicos: suman solos a los contactos
nuevos que cumplen la regla. Abajo, una lista corta de buenas prácticas. Lo que dependa de aperturas y clics («no abrió en
90 días») llega con las métricas (parte 7).

La pantalla deja explícita la diferencia: un segmento **se actualiza solo** (entran los que cumplen la regla cada vez que
se cuenta o sale una campaña, también los nuevos); una lista fija **se carga a mano** y no suma a nadie sola.

API: `GET /api/marketing/segmentos/sugeridos`. Conector: `marketing_segmentos_sugeridos` (Marketing y Admin), y para
guardarlo, `marketing_guardar_segmento`.

## Parte 4: plantillas y editor por bloques (`src/worker/plantillas.ts`, `Plantillas.tsx`, migración 0123)

Marketing → Email marketing → **Plantillas**. Una plantilla es el contenido: asunto, preheader (EDI-05) y bloques. El marco lo pone el
Hub y nadie lo edita (EDI-02): encabezado azul con el logo y la franja verde, la tipografía y los colores de Formas, y el
pie legal.

- **Bloques** (EDI-01, EDI-03): título, texto (con `**negrita**` y `[links](https://…)`), imagen, botón, productos (hasta
  6, en grilla de dos que en el celular pasa a una), catálogo (uno de Documentos, con su tapa; al mandarlo, cada contacto
  recibe su propio enlace para ver quién lo leyó), firma del comercial de cada contacto y separador. Se suben, bajan,
  duplican y quitan. Sin arrastrar y soltar: bloques fijos que siempre se ven bien.
- **HTML de mail**: tablas con estilos en línea, 600 px, que pasa a una columna en el celular, con modo oscuro y con la
  versión en **texto plano** armada sola de los mismos bloques (EDI-04).
- **Variables** (EDI-06): `{{nombre|Hola}}`, `{{apellido|…}}`, `{{empresa}}` (por defecto «tu empresa»),
  `{{comercial}}` (por defecto «el equipo de Formas»). Nombre y apellido piden su valor por defecto. Una variable que no
  existe, sin valor por defecto o mal escrita no deja guardar.
- **Vista previa** (EDI-07): la del servidor, la misma que va a salir. En computadora o celular, claro u oscuro, diseño o
  texto plano, con datos de ejemplo o sin datos (para ver los valores por defecto).
- **Controles** (lo que no deja guardar): falta el asunto o el contenido, links que no son https o son acortadores,
  imágenes sin texto alternativo, un mail que es solo imágenes y más de 80 KB (Gmail corta los de 102 KB y esconde el
  pie). Avisa además el asunto largo (más de 60 caracteres), en mayúsculas o con signos de más, y la falta de preheader.
- **Imágenes**: se suben (JPG, PNG, GIF o WebP, hasta 1 MB) a R2, al lado de Documentos (`mk/img/`), y se sirven en
  `/d/mk/img/…`, sin login, porque las ven los destinatarios. Las tapas de los catálogos, en `/d/mk/tapa/<id>`. Como
  `/d/*` ya va sin Cloudflare Access, no hay que tocar nada.
- **Pie legal** (LEG-01), en «Pie legal»: «Te escribe [razón social], [domicilio], porque [motivo según la base del
  permiso]. Podés pedir en cualquier momento que retiremos o bloqueemos tus datos…: Darme de baja · Elegir qué recibir»,
  y debajo las dos normas transcriptas tal cual (no se editan). La razón social, el domicilio y los motivos los cambia
  solo un administrador y cada cambio queda registrado (`mk_config_cambios`). Mientras falte el domicilio, la vista
  previa lo avisa: sin eso no se va a poder mandar. El texto lo tiene que revisar el abogado antes del primer envío.
  Los links de baja y de preferencias se activan con el envío real (parte 6).

### Parte 4.1: secciones y columnas (base del editor de arrastrar y soltar)

Primera de seis entregas del editor de arrastrar y soltar (propuesta aprobada por Rodrigo el 04/12/2026: editor propio
sobre dnd-kit, reusando este armado de HTML). Esta parte no cambia la pantalla: prepara el formato y el HTML.

- **Secciones**: además de bloques sueltos, la lista `bloques` de una plantilla acepta
  `{ tipo: 'seccion', columnas: [{ bloques: [...] }], anchos?: [40, 60], estilo?: { fondo, espacio }, movil?: { invertir }, ver? }`,
  de 1 a 4 columnas. Los anchos suman 100 y ninguno baja de 15%. Los productos y el catálogo van solo en secciones de una
  columna. En el celular las columnas se apilan; con `invertir`, al revés (la de la derecha arriba).
- **Estilo del bloque** (`estilo`): alineación, color del texto, tamaño de letra (título de 18 a 40 px, texto de 12 a 22) y
  color del botón. **Celular** (`movil`): tamaño y alineación propios sin duplicar el bloque. **Mostrar en** (`ver`):
  todos, solo computadora o solo celular (el texto plano lleva la versión de computadora).
- **Compatibilidad**: un bloque suelto es una sección de una columna, así que las plantillas de la parte 4 y las campañas
  que las copiaron salen igual que antes, sin convertir nada en la base. `GET /api/marketing/plantillas/:id` devuelve
  además `secciones`, la misma plantilla con todo como secciones, para el editor nuevo.
- Los bloques se numeran de arriba abajo y, en cada sección, de izquierda a derecha («Bloque 3: …»).
- Prueba: `test/plantillas-secciones.test.mjs`.

### Parte 4.2: el editor de arrastrar y soltar (`web/src/pages/EditorMail.tsx`)

Marketing → Email marketing → Plantillas → una plantilla. Reemplaza al editor de bloques en fila de la parte 4.

- **Tres columnas**: a la izquierda la **paleta** (pestañas Bloques y Secciones), en el medio el **mail como se va a ver**
  (con el encabezado de Formas y el pie legal, que se ven pero no se tocan) y a la derecha el **panel** del elemento
  elegido, con **Contenido** y **Estilo**, y debajo la **Revisión**.
- **Arrastrar y soltar** con dnd-kit (`@dnd-kit/core`, MIT): bloques y secciones desde la paleta o dentro del mail, entre
  secciones o adentro de una columna. Manda la posición del puntero; si no está justo sobre una franja, vale la más
  cercana (hasta 60 px) en esa vertical. Tocar una ficha de la paleta la agrega (después del bloque elegido, o al final).
  Los productos y el catálogo no se pueden soltar en una sección con columnas.
- **Secciones prearmadas**: 1 a 4 columnas, imagen + texto, texto + imagen (invertida en el celular), tres beneficios y
  cupón. El panel de la sección cambia columnas (lo de una columna que se saca pasa a la anterior, no se pierde nada),
  anchos, fondo, espacio, orden en el celular y en qué dispositivo se ve.
- **Bloques nuevos**: espacio, redes (Instagram, LinkedIn, Facebook, WhatsApp, YouTube, sitio web, como botones de texto),
  destacado (título, texto y código de descuento), video (miniatura con «▶ Ver el video»: los mails no reproducen video) y
  tabla (hasta 20 filas y 4 columnas). El texto suma *cursiva* y listas («- » al principio de cada línea), con una barra
  de negrita, cursiva, link, lista y variables. Las variables se insertan desde un menú y en el lienzo se ven con el valor
  de ejemplo resaltado.
- **Celular**: el botón «Celular» angosta el mail y apila las columnas como en el teléfono. En Estilo, «En el celular,
  igual que en la computadora» se puede destildar para darle tamaño y alineación propios sin duplicar el bloque.
- **Deshacer y rehacer** (Ctrl+Z, Ctrl+Shift+Z; tipear seguido cuenta como un paso), Supr borra lo elegido, Esc suelta.
- **Guardado automático**: una plantilla ya creada se guarda sola a los 3 segundos de dejar de editar, si la revisión no
  tiene errores. Arriba dice «Guardado hh:mm», «Cambios sin guardar» o «Con errores: no se guarda solo». Avisa si se cierra
  la pestaña con cambios sin guardar.
- **Revisión**: los mismos controles del servidor, con contador de errores y avisos y el peso. Tocar un mensaje elige el
  bloque o la sección de la que habla. «Vista previa» abre el HTML real del servidor (computadora o celular, claro u
  oscuro, diseño o texto plano).
- Al guardar, una sección de una columna sin nada propio vuelve a ser un bloque suelto, así lo guardado sigue siendo
  compatible con la parte 4.
- Prueba: `test/plantillas-secciones.test.mjs` (bloques nuevos, cursiva, listas y sus errores).

### Parte 4.3: revisión antispam en vivo (`src/worker/antispam.ts`)

Son nuestros propios controles, no un «puntaje de spam» de afuera. Corren en cada vista previa (el editor la pide sola
mientras se edita) y al guardar. Casi todo es **aviso** (deja guardar); es **error** solo el texto que no se ve.

- **Palabras de riesgo** (sin importar mayúsculas ni tildes), en el asunto, el preheader y cada bloque, con una
  alternativa: gratis, gratuito, 100%, garantizado, ganaste, premio, urgente, «… ya», hacé clic acá, última oportunidad,
  tiempo limitado, oferta exclusiva, sin riesgo, dinero fácil, mejor precio, increíble, «no es spam», free, click here, $$.
  En el lienzo se marcan con un subrayado amarillo.
- **Texto invisible**: el color del texto igual (contraste menor a 1,3) al fondo de su sección o del destacado es error.
  Con contraste menor a 3 avisa que se lee poco; también el texto blanco de un botón de color claro.
- **Texto e imagen**: avisa si hay menos de unas 120 letras por imagen (las imágenes de productos y la miniatura de un
  video cuentan). Sigue siendo error un mail que es solo imágenes.
- **Imagen que hace de botón** (una imagen con link cuyo texto alternativo dice comprar, ver más, clic, pedí, etc.).
- **Links**: más de 15, o a más de 5 sitios distintos.
- **Asunto**: más de un emoji (además de lo de la parte 4: largo, mayúsculas, signos de más).
- **Peso**: aviso desde 60 KB (sigue siendo error desde 80 KB).
- La vista previa devuelve además `riesgo` (las palabras encontradas) y `max_kb`.

En el editor: la **Revisión antispam** tiene semáforo (verde, amarillo, rojo), contador y una **barra de peso** con marcas
en 60 y 80 KB; tocar un mensaje lleva al bloque. El panel «El mail» suma el **ayudante de asunto**: cómo se ve en la bandeja
del celular (con datos de ejemplo) y la lista de lo que cumple. Las **imágenes se achican al subirlas** (hasta 1200 px de
ancho y unos 300 KB, en el navegador; los GIF no se tocan).

Prueba: `test/plantillas-secciones.test.mjs` (revisión antispam).

### Parte 4.4: IA en el editor (`src/worker/plantillasia.ts`, migración 0125)

Usa la API de Claude que el Hub ya tiene (la misma de Darwin, destinos y remitos). Lo que devuelve es siempre un
**borrador**: se ve, se elige y entra como cualquier cambio del mail (Ctrl+Z lo deshace). Nada se guarda ni se manda solo.

- **Asunto y preheader** (panel «El mail», «✨ Sugerir asunto»): 3 opciones para el mail que se está armando, y «Otras».
- **Texto de un bloque** (título, texto, botón, destacado: «✨ Escribir o mejorar con IA»): escribir a partir de un pedido,
  acortar, alargar, más cercano, más formal, más entusiasta (3 versiones), corregir o pasar a voseo (1 versión).
- **Una sección** (pestaña «✨ IA» de la paleta): a partir de un pedido («una vidriera de 3 productos»), 2 opciones armadas
  con nuestros bloques; se agrega abajo de la sección elegida o al final.
- **El mail entero** («✨ Armar el mail entero», o «✨ Nueva con IA» en la lista): desde un brief, 2 propuestas con la vista
  previa real de cada una; usar una reemplaza el contenido (pide confirmar si ya había) y completa nombre, asunto y
  preheader.

Cómo se cuida: Claude escribe en voseo, para Formas (B2B), con la lista de palabras de riesgo de la 4.3 prohibida, las
variables bien escritas y sin inventar precios ni plazos (deja `[fecha]`, `[precio]` para completar). Lo que vuelve pasa por
`validar`: se **descarta** la opción con errores (una variable sin valor por defecto, un link sin https) y se **avisa** la
que suena a spam (`riesgo`). No genera imágenes: deja el bloque de imagen vacío con la descripción de la foto, que la
revisión marca como «falta subir la imagen». Los catálogos que propone son solo los de Documentos; los fondos, los claros
de la marca. Si Claude no quiere contestar algo, la misma llamada lo reintenta con otro modelo (`fallbacks: "default"`).

Tope: **50 pedidos por persona por día** (hora de Buenos Aires). Cada pedido queda en `mk_ia_usos` con los tokens de
entrada y salida; un pedido que falla no cuenta. Al llegar al tope contesta 429.

Quién: Admin y Marketing (los que editan plantillas). Solo mira y el resto de los perfiles, no (403), tampoco por la API.

API: `POST /api/marketing/plantillas/ia` con `accion` (`asunto`, `texto`, `seccion`, `plantilla`), `pedido`, y para
`texto` `modo` (`escribir`, `acortar`, `alargar`, `cercano`, `formal`, `entusiasta`, `corregir`, `voseo`), `tipo` y `texto`;
opcionales `asunto`, `preheader` y `bloques` del mail que se está armando, de contexto. Devuelve `{ accion, opciones,
quedan }`. `GET /api/marketing/plantillas/ia/cupo` → `{ tope, usados, quedan }`.

Prueba: `test/plantillas-ia.test.mjs` (Claude simulado).

API: `GET`/`POST /api/marketing/plantillas`, `GET`/`PUT`/`DELETE /api/marketing/plantillas/:id`,
`POST /api/marketing/plantillas/vista-previa`, `GET`/`PUT /api/marketing/pie`, `POST /api/marketing/imagenes`,
`GET /api/marketing/catalogos`.

### Parte 4.5: marca, secciones del equipo y galería de inicio (`secciones.ts`, `inicios.ts`, migración 0126)

**Marca** (Plantillas → Marca; `GET`/`PUT /api/marketing/marca`, setting `mk_marca`): colores principal (títulos, links,
encabezado), acento (la línea del encabezado), texto, fondo, botón y texto del botón, redondeo del botón (0 a 24 px),
encabezado de color con el logo claro o blanco con el logo a color (en modo oscuro pasa al claro), y los dos logos (https).
Se aplica a todas las plantillas al armar el mail (`armar` con `marca`). La ve Marketing; la cambia solo Admin y queda en
`mk_config_cambios`. Se rechaza si el texto se lee poco sobre blanco (menos de 4,5:1), el principal o el botón no
contrastan (menos de 3:1) o el encabezado es blanco sin logo a color. «Volver a la de Formas» restaura la de fábrica.

**Secciones del equipo** (tabla `mk_secciones`; `GET`/`POST /api/marketing/secciones`, `PUT`/`DELETE …/:id`): desde el
panel de una sección, «Guardar en el equipo» como copia suelta o **sincronizada**. La sincronizada queda en la plantilla
con `guardada: {id, version}`; cambiar el contenido de la sección del equipo sube la versión (el nombre no), y las
plantillas que la usan **no cambian solas**: el editor avisa «tiene una versión nueva» con Revisar (muestra cómo queda) y
Actualizar, o Desvincular para quedarse con la copia. «Subir mis cambios al equipo» actualiza la del equipo desde la
plantilla. Se ve en Paleta → Secciones → Del equipo, con en cuántas plantillas se usa. Borrar archiva; las plantillas
se quedan con su copia. Pasan la misma revisión que el editor (sin exigir texto, porque es un pedazo de mail).

**Galería de inicio** (`GET /api/marketing/plantillas/inicios`, `…/:clave`): «Nueva plantilla» abre En blanco, Con IA y
7 de Formas (bienvenida, lanzamiento, fin de año, catálogo, reactivación, novedades del mes, evento), con miniatura.
Sin fotos, lo que hay que completar va entre corchetes y las variables llevan valor por defecto. Pasan la revisión
antispam sin avisos. Se abre como plantilla nueva (`?inicio=clave`).

Desde Claude: `marketing_marca`, `marketing_guardar_marca` (Admin), `marketing_secciones`, `marketing_guardar_seccion`,
`marketing_borrar_seccion`, `marketing_inicios`, todas por `llamarApi`. Prueba: `test/plantillas-marca.test.mjs`.

### Parte 4.6: ver como contacto, mostrar según los datos e historial (`plantillas.ts`, migración 0127)

**Mostrar a quién** (panel del bloque, pestaña Estilo, o de la sección → «A quién»): un bloque o una sección puede salir
solo a algunos contactos, según sus datos: `si: {campo, op, valor?}` con `nombre`, `empresa` o `comercial` (`tiene` /
`no_tiene`) o `base` del permiso (`es` / `no_es` cliente, suscripción, presupuesto, evento, manual). Se decide al armar el
mail de cada contacto (`cumple()` en `armar`): lo que no cumple no sale, ni en el HTML ni en el texto plano. En el lienzo
lleva la etiqueta «Solo si …». Una condición mal armada no deja guardar.

**Ver como un contacto real** (Vista previa → «Como le llega a un contacto real»): se busca el contacto y se ve el mail
con sus datos (nombre, empresa, comercial y firma, base del permiso) y solo lo que le llega; arriba dice cuántos bloques no
le salen. «Con datos de ejemplo» muestra todo, también lo condicional, para revisarlo; «Sin datos» muestra lo que le
llega a un contacto sin datos. La vista previa devuelve `condiciones` (qué tiene condición y cuál), `ocultos` y `datos`.

**Historial de versiones** (botón Historial del editor; tabla `mk_plantilla_versiones`): cada guardado (también el
automático) deja una versión si cambió algo, con quién, cuándo y qué cambió («Cambió asunto», «contenido (sumó 1 fila)»);
se guardan las últimas 100. Las plantillas que ya existían arrancan con su estado como primera versión. Se ve cada
versión con la vista previa completa y «Volver a esta versión» la carga en el editor (Ctrl+Z lo deshace) y se guarda como
una versión nueva: nunca se borra nada. API: `GET /api/marketing/plantillas/:id/versiones`, `GET …/versiones/:vid`,
`POST …/versiones/:vid/restaurar` (la usa Claude; guarda con la nota «Vuelta a la versión del…» y la misma revisión que al
guardar). Ven el historial Marketing, Admin y «Solo mira» de Marketing; vuelven a una versión Marketing y Admin.

Desde Claude: `marketing_versiones`, `marketing_restaurar_version` (por `llamarApi`); las condiciones van en los bloques de
`marketing_guardar_plantilla` y `marketing_vista_previa` con `contact_id` muestra cómo le llega a ese contacto.
Prueba: `test/plantillas-versiones.test.mjs`.

## Parte 5: campañas en modo prueba (`src/worker/campanas.ts`, `Campanas.tsx`, migración 0124)

En **Marketing → Email marketing → Campañas**. Una campaña es un mail copiado de una plantilla (cambiar la plantilla no cambia lo
aprobado; «Traer de nuevo la plantilla» vuelve a copiarla), a un segmento o lista, de un tema, con su remitente.

- La pantalla pide guardar o descartar los cambios antes de probar, pedir revisión, aprobar o programar. Envía
  `updated_at` como `version` y el servidor responde 409 si otra persona cambió la campaña. Al seguir un enlace del
  Hub con cambios pendientes en una campaña o plantilla, el editor pide confirmar la salida.
- Una lista que se usa como audiencia o exclusión en revisión, aprobada o programada queda protegida contra el
  archivo. Si al arrancar falta una lista anterior, la campaña vuelve a borrador y se registra el motivo.
- Cuando Eros Presa crea o duplica una campaña, un arquero le tira una flecha a «Mandar prueba». Al subir un
  PDF apunta a «Crear enlace». El gesto es decorativo y se omite con movimiento reducido o «Ver como».
- **Estados** (CAM-01): borrador, en revisión, aprobada, programada, mandándose, enviada, pausada y cancelada.
- **Aprobación por otra persona** (CAM-03): la aprueba un administrador o alguien de Marketing que no sea quien la creó,
  quien la cambió por última vez ni quien pidió la revisión (Solo mira no aprueba). Se puede devolver con comentarios.
  Excepción (pedido de Rodrigo del 17/12/2026, para el gerente de marketing): quien tiene **«Aprueba sus propias
  campañas»** (`users.aprueba_propias_campanas`, migración 0165) aprueba también las suyas. Lo da o lo saca un
  administrador en Email marketing → Campañas («Aprueban sus propias campañas: … · Cambiar») o con `marketing_aprueba_propias`;
  solo cuenta para Marketing y administradores, nunca Solo mira. Los controles corren igual y el historial dice
  «aprobó la suya». La migración se lo dio a quien tenía el perfil Marketing.
  Cualquier cambio después de aprobada (salvo el nombre) la vuelve a revisión y la desprograma.
- **Controles** antes de pedir revisión, aprobar y programar: el mail sin errores (los de la plantilla, EDI-08), asunto,
  segmento, tema, domicilio legal en el pie y que le llegue a alguien.
- **Programación en hora de Argentina** (CAM-04): se pasa a UTC con la zona horaria, así que si vuelve el horario de
  verano se ajusta solo. También «Mandar ahora». Se puede desprogramar, pausar, reanudar y cancelar: lo que no salió, no
  sale (CAM-07).
- **El envío** (cron de marketing, cada 5 minutos): al llegar la hora se arma la lista con la misma consulta del conteo y se guarda un
  renglón por casilla (`mk_envios`, único por campaña: nunca dos veces lo mismo a la misma casilla aunque esté en dos
  listas o se corte y se reintente, CAM-05). Después, de a lotes, justo antes de cada mail se vuelve a mirar la
  supresión, el permiso, el tema y el **tope de la semana** (CAM-06: 2 mails de marketing por contacto en 7 días; lo cambia
  Admin). El que no pasa queda «salteado» con su motivo.
- **Modo prueba**: hasta la parte 6 no sale ningún mail; cada renglón queda «simulado». La campaña muestra a quién le
  habría llegado, a quién se salteó y por qué. En modo prueba el tope cuenta las otras simulaciones; el envío real va a
  contar solo lo enviado.
- **Pruebas** (CAM-02): el mail tal cual, con «[Prueba]» en el asunto y los datos de un contacto real si se elige, solo a
  casillas de Formas (hasta 10), desde la casilla de quien la pide (Gmail del Hub). Si el Hub no puede usar esa casilla (no tiene
  Gmail, o es de otra empresa del grupo, como en Soutex Hub), sale por SES desde la dirección de los newsletters.
- **Remitente** (CAM-08): «Formas» o «Nombre de Formas». La dirección y la casilla de respuestas llegan con la parte 6.
- **UTM** (CAM-09): todos los links salen con `utm_source=formas_hub`, `utm_medium=email`, `utm_campaign` (nombre de la
  campaña y su número) y `utm_content` (link-1, link-2…). Los que ya traen UTM quedan como están.
- **Duplicar y guardar como plantilla** (CAM-11). Todo lo que pasa queda en el historial de la campaña
  (`mk_campana_eventos`, PER-02).

API: `GET`/`POST /api/marketing/campanas`, `GET`/`PUT`/`DELETE /api/marketing/campanas/:id`, y `POST` a
`/:id/vista-previa`, `/prueba`, `/revision`, `/aprobar`, `/devolver`, `/programar`, `/desprogramar`, `/pausar`,
`/reanudar`, `/cancelar`, `/duplicar`, `/como-plantilla`; `GET /:id/envios`; `GET`/`PUT /api/marketing/campanas/tope`;
`POST /api/marketing/campanas/correr` (Admin: corre ya lo que hace el cron).

## Parte 6: envío real por Amazon SES (`src/worker/envio.ts`, `Envio.tsx`, migración 0128)

Rodrigo eligió Amazon SES el 04/12/2026 (análisis de proveedores en el doc «Proveedor de envío para Email marketing»).
En **Marketing → Email marketing → Envío**, la configuración y cómo está la cuenta. La ven Marketing y Admin; la cambia solo Admin y
cada cambio queda en `mk_config_cambios`.

- **La llave «envío real»**: apagada, todo sigue en modo prueba. Prendida, la campaña que se programa queda en modo
  «real» y sale de verdad. Programarla pide confirmar que sale de verdad (`confirmo_real`, en la pantalla con el número
  de contactos de hoy). No se prende si falta algo: claves de AWS, clave de los links, dirección de envío, casilla de
  respuestas, configuration set o el domicilio del pie. Apagarla deja esperando las campañas que se estaban mandando.
- **Cómo sale**: el cron de marketing (`2-59/5 * * * *`, su propia corrida para no quitarle tiempo ni consultas al
  resto) manda hasta 4 minutos por corrida, de a lotes de 100, a la **tasa por segundo** configurada (y nunca más de lo
  que permite la cuenta de SES), hasta el **tope por día** (24 horas corridas; también se respeta el cupo de SES). Una
  sola corrida manda a la vez. Cada mail se arma con los datos de su contacto (variables, bloques condicionales, firma)
  y antes de reservar cada tanda de un segundo se comprueban la campaña, el interruptor global, la dirección actual,
  la supresión, el permiso, el tema y el tope de la semana. Pausar, cancelar o apagar frena las tandas siguientes.
  Los mensajes ya despachados a SES pueden llegar igualmente.
- **Remitente**: «Formas» o «Nombre de Formas» desde la dirección configurada (el subdominio verificado en SES). Las
  respuestas van a quien firma, si es de Formas, o a la casilla de respuestas.
- **Baja y preferencias** (LEG-01, BAJ-01): cada mail lleva links firmados (`/d/mk/p/<envío>.<firma>`, nadie da de baja a
  otro cambiando el número; clave `MK_SECRET`). «Darme de baja» y «Elegir qué recibir» abren una página sin login donde
  la persona elige temas o se da de baja de todo. Además va `List-Unsubscribe` + `List-Unsubscribe-Post` para el botón
  de baja en un clic de Gmail y Yahoo (RFC 8058: un POST a `/d/mk/baja/<token>`). La baja es al instante, por mail, y
  queda en el historial con origen «contacto». Sacar todos los temas es darse de baja.
- **Catálogos**: el botón de un bloque catálogo lleva a `/d/mk/c/<token>/<documento>`, que crea (la primera vez) el
  enlace de Documentos propio de ese contacto, así se ve quién lo leyó.
- **Lo que avisa SES** (por SNS a `/hooks/ses/<clave>`; la dirección con su clave la ve solo Admin, en la pantalla):
  rebote duro → supresión «rebote_duro»; queja → supresión «queja» (si el proveedor tapó la dirección, vale la del
  envío); entrega, rechazo y lo demás quedan en `mk_ses_eventos` para las métricas (parte 7). La suscripción de SNS se
  confirma sola.
- **Reintentos y errores**. Si SES pide esperar explícitamente por tasa o cupo, la próxima corrida lo intenta
  de nuevo. Un rechazo queda en «error», aunque llegue antes que la respuesta de envío. Si se corta la conexión,
  vence el tiempo, SES devuelve un 5xx o falta el identificador, el correo queda «dudoso». Cuenta para los topes y
  no se reintenta automáticamente. Un aviso posterior de SES puede confirmar el resultado. Revisá esos mensajes
  con el proveedor antes de volver a mandar.
- **Frenos**: la campaña se pausa sola con 4% o más de rebotes duros (desde 100 enviados) o 0,1% o más de quejas (desde 2
  quejas). AWS revisa la cuenta con 5% de rebotes o 0,1% de quejas y puede pausarla con 10% o 0,5%. Si AWS pausó la
  cuenta o las claves no andan, se pausan las campañas que se estaban mandando. Se reanudan a mano.
- **Números**: en Envío, lo mandado en 24 horas contra el tope, y en 30 días enviados, rebotes y quejas. En la campaña,
  entregados, rebotes, quejas, rechazados y dudosos, con la lista de cada uno. El detalle muestra 200 por página.
  En `marketing_campana_envios`, pasá `siguiente` como `despues` para avanzar con el mismo filtro.

Secretos del Worker: `AWS_SES_ACCESS_KEY_ID`, `AWS_SES_SECRET_ACCESS_KEY` y `MK_SECRET` (si falta, se usa
`SESSION_SECRET`). La firma de AWS (Signature Version 4) está hecha a mano con WebCrypto (`firmaV4`, probada con el
ejemplo de la documentación de AWS).

API: `GET /api/marketing/envio` (`?probar=1` consulta la cuenta de SES), `PUT /api/marketing/envio` (Admin);
`/d/mk/p/:t` (GET y POST), `/d/mk/baja/:t` (POST, un clic), `/d/mk/c/:t/:doc`, `POST /hooks/ses/:clave`. Prueba:
`test/envio-real.test.mjs` (SES simulado).

### Puesta en marcha: lo que no es código

En este orden (el DNS y AWS los hace quien administre el dominio y la cuenta de AWS):

1. **Cuenta de AWS y SES** en una región (por ejemplo us-east-1).
2. **Subdominio de envío** (por ejemplo `novedades.formas.ar`, sin mezclar con el dominio de los mails del equipo): en
   SES → Identities, crearlo como dominio con Easy DKIM y cargar en el DNS los 3 registros CNAME que da. Configurar un
   MAIL FROM propio (MX y TXT de SPF que da SES) y un DMARC para el subdominio (para empezar, `p=none` con un mail que
   reciba los reportes).
3. **Configuration set** (por ejemplo `hub-marketing`) con un destino de eventos a **SNS** con rebotes, quejas, entregas y
   rechazos. En SNS, suscribir por HTTPS la dirección que muestra Email marketing → Envío (se confirma sola).
4. **Usuario de AWS** solo con permiso para mandar y consultar la cuenta (`ses:SendEmail` y `ses:GetAccount`), y sus
   claves como secretos del Worker en Cloudflare: `AWS_SES_ACCESS_KEY_ID` y `AWS_SES_SECRET_ACCESS_KEY`. Además
   `MK_SECRET`, cualquier texto largo al azar.
5. **Casilla de respuestas** (por ejemplo un grupo de Google) para las campañas que firma «Formas».
6. **Salir del sandbox**: en SES → «Request production access», tipo Marketing, contando que la base es de clientes y
   personas que dieron permiso, que cada mail tiene baja en un clic y que rebotes y quejas van solos a la supresión.
   Mientras tanto se puede probar de punta a punta mandando solo a casillas verificadas en SES (hasta 200 por día).
7. **Abogado**: revisar el pie legal y la página de baja y preferencias. **Inscripción de la base** y cargar las bajas y
   rebotes de DataCrush en la supresión (Supresión → Cargar desde CSV) antes del primer envío.
8. En **Email marketing → Envío**: cargar dirección, casilla, región y configuration set, «Consultar la cuenta de SES», y
   «Prender el envío real». Para calentar el subdominio, empezar con un tope por día bajo, con los contactos más
   comprometidos, y subirlo de a poco mientras no haya rebotes ni quejas.

## Parte 7: aperturas y clics (`src/worker/seguimiento.ts`, migración 0197)

Rodrigo eligió el 21/12/2026 medir con el propio Hub (no con el seguimiento de SES, que pasa los links por un dominio de
Amazon y no separa a los antivirus). En SES siguen apagados Opens y Clicks.

- **Cómo**: cada mail real (no las pruebas ni la vista previa) lleva un píxel de 1×1 (`/d/mk/o/<token>.gif`) y cada link
  pasa por `/d/mk/l/<token>/<n>/<firma>?u=<destino>` y de ahí al destino, con sus UTM. La firma (HMAC con `MK_SECRET`)
  ata el destino a ese mail: nadie puede usar el Hub para redirigir a otro lado. La baja y las preferencias no pasan
  por el contador. La redirección y el píxel contestan siempre: anotar va aparte (`waitUntil`).
- **Qué cuenta** (`mk_interacciones`, y lo primero en `mk_envios.abierto_at`/`clic_at`): de cada apertura o clic se guarda
  si fue una «persona», «apple» (Apple Mail baja las imágenes de todos los mails solo: la apertura es estimada) o
  «escaner» (antivirus, vistas previas y programas: no cuentan). Es escáner: HEAD, programas conocidos por el navegador,
  todo lo de los primeros 2 minutos desde la entrega o dos links distintos del mismo mail con menos de 10 segundos (los dos
  clics, también el primero: `revisarAutomaticos`; [BUGS.md](BUGS.md#18-un-robot-que-parece-una-persona)). También se guarda de qué red vino (`asn`, migración 0222), para afinar. Un clic
  cuenta también como apertura. Una apertura por minuto y por mail.
- **«Por confirmar»** (Rodrigo, 23/12/2026; origen «dudoso», `mk_envios.clic_dudoso_at`, migración 0223): un clic entre los 2 y
  los 10 minutos de la entrega con otra señal de antivirus. Señales: no había una apertura antes; vino de una red que ya actuó
  como antivirus en 3 o más mails de la campaña; o alguien más del mismo dominio (no Gmail y similares) tocó un link con menos de
  2 minutos de diferencia. No suma en aperturas, clics, CTR, «Qué tocaron» ni «Qué salió», pero se ve cuántos y quiénes son
  (`por_confirmar` en `/metricas` y `que=por_confirmar` en `/quienes`). Si la persona vuelve a tocar un link más tarde, cuenta.
  Por qué no alcanza con el tiempo: hay antivirus que revisan de nuevo horas o días después, y personas que tocan enseguida.
- **La llave** «Medir aperturas y clics» (Email marketing → Envío): prendida de entrada; la cambia Admin (`mk_config_cambios`).
  Prendida, el pie del mail dice «Para mejorar lo que te mandamos, registramos si abrís este mail y qué links tocás.»
  (ley 25.326: la persona sabe qué se registra).
- **Métricas**: `GET /api/marketing/campanas/:id/metricas` (enviados, entregados, abrieron, abrieron_solo_apple,
  clickearon, clics, tasa de apertura, CTR sobre entregados, CTOR, rebotes, quejas, bajas, clics por link y por hora) y
  `GET /api/marketing/campanas/:id/quienes?que=clic|apertura|sin_abrir`. Las ven Marketing y Admin. Llave:
  `GET`/`PUT /api/marketing/seguimiento`. Conector: `marketing_campana_metricas`, `marketing_campana_quienes` y
  `marketing_seguimiento` (por `llamarApi`). Prueba: `test/seguimiento-campanas.test.mjs`.
- **En la ficha** (`CampanaMetricas.tsx`, campañas reales que ya salieron): tablero de resultados, «Cómo fue llegando»
  (aperturas y clics por hora), «Qué tocaron» (clics por link; WhatsApp se muestra con el texto que deja escrito) y
  «Quiénes» (clickearon, abrieron, no abrieron) con link al contacto, su comercial, orden por columna y buscador.
- **Por estado del cliente** (Rodrigo, 23/12/2026: «aprovechar el CRM»): enviados, abrieron, clickearon y bajas según el
  `estado_cliente` ([CLIENTES.md](CLIENTES.md#estado-del-cliente)) de la empresa principal de cada contacto. Es el estado de
  **hoy** (no se guarda el del día del envío) y la pantalla lo dice; sin empresa o sin compras va a «Sin estado». Cada número,
  también los del tablero, abre «Quiénes» con esa gente (contacto, empresa, estado, comercial, links a las fichas) y
  «Crear tarea» la deja armada para su comercial. En la API, `por_estado` en `/metricas` y, en `/quienes`, `estado` y
  `que` = clic, apertura, sin_abrir, enviados, rebotes o bajas: los dos cuentan con la misma regla (`CUENTA`). Igual por Claude.
- **Mapa de calor** («Qué tocaron»): el mail como en la vista previa con datos de ejemplo (`GET
  /api/marketing/campanas/:id/mapa`, catálogos con su link marcado) y, encima, cada link pintado del verde al rojo según
  sus clics o sus personas, con el número y el %. Los clics se cruzan por destino (`claveLink`: sin UTM; los catálogos
  por documento), así que un mismo link en dos lugares se pinta igual. Si un link ya no está en el mail, se avisa.
- **Qué salió de la campaña** (`GET /api/marketing/campanas/:id/que-salio`, conector `marketing_campana_que_salio`): de
  quienes clickearon, cuántos escribieron por WhatsApp (conversación de Darwin con respuesta del cliente en los 7 días
  después del clic) y los negocios y pedidos nuevos del contacto o de su empresa en los 30 días, con montos y links. Es lo
  que pasó después, no prueba que haya sido por el mail. Los pedidos los ve solo Admin (Marketing no ve pedidos ni ventas).
  Prueba: `test/pantalla-campana-metricas.test.mjs`.

## Desde Claude (`src/worker/marketingMcp.ts`)

Pedido de Rodrigo del 04/12/2026: que Marketing pueda manejar todo el módulo pidiéndoselo a su Claude, por el conector
«Formas Hub» ([CLAUDE.md](CLAUDE.md)). Cada herramienta llama a la misma función que la pantalla, así que los permisos y
las validaciones son los mismos (pie legal fijo, supresión, antispam, aprobación por otra persona, tope, modo prueba). Las
que no le corresponden a alguien no le aparecen en Claude (campo `ver` de la herramienta en `mcp.ts`) y, si las llama
igual, dan error.

| Herramientas | Quién las ve |
|---|---|
| `marketing_contacto` (estado, permiso, temas, historial), `marketing_baja` | Todos menos Producción y Logística (lo que ve cada uno) |
| `marketing_opciones` (incluye el modo de envío activo), `marketing_supresion`, `marketing_revisar_emails`, `marketing_importar_contactos`, `marketing_cambiar_contacto`, `marketing_permiso_lote` (por contactos o segmento, da a quienes están sin permiso y quita a quienes entran), `marketing_permiso_por_defecto` (ver; prender, apagar o correr solo Admin) | Marketing y Admin |
| `marketing_segmentos`, `marketing_contar_segmento`, `marketing_guardar_segmento`, `marketing_borrar_segmento`, `marketing_lista` | Marketing y Admin |
| `marketing_plantillas`, `marketing_vista_previa` (con la revisión antispam), `marketing_guardar_plantilla` (secciones, columnas y estilos), `marketing_borrar_plantilla`, `marketing_ia` (asunto, texto, sección o mail entero; por la misma ruta que la pantalla, con su tope diario), `marketing_subir_imagen` (url o base64), `marketing_catalogos`, `marketing_pie`, `marketing_marca`, `marketing_secciones`, `marketing_guardar_seccion`, `marketing_borrar_seccion`, `marketing_inicios` (parte 4.5), `marketing_versiones`, `marketing_restaurar_version` (parte 4.6) | Marketing y Admin |
| `marketing_campanas`, `marketing_guardar_campana`, `marketing_campana_copiar`, `marketing_borrar_campana`, `marketing_campana_vista_previa`, `marketing_campana_prueba`, `marketing_campana_estado` (revisión, aprobar, devolver, programar, pausar, cancelar…), `marketing_campana_envios`, `marketing_aprueba_propias` (quiénes aprueban sus propias campañas; darlo o sacarlo, solo Admin) | Marketing y Admin |
| `marketing_envio` (parte 6: configuración, lo que falta, números y, con `probar`, la cuenta de SES) | Marketing y Admin |
| `marketing_guardar_pie`, `marketing_guardar_marca`, `marketing_tope`, `marketing_importar_supresion`, `marketing_correr_campanas`, `marketing_guardar_envio` (prender o apagar el envío real, dirección, tasa, tope por día) | Solo Admin |

«Solo mira» con perfil Marketing ve las de lectura; las que cambian algo le dan error, como en la pantalla. Importar desde
Claude exige `confirmo: true`, que Claude solo puede mandar si la persona confirmó en la conversación el texto de
confirmación; queda registrado con su usuario. La importación de la pantalla y la de Claude usan el mismo código
(`src/worker/importar.ts`).

Estas herramientas llaman directo a las funciones del módulo: las rutas `/marketing/*` no tienen reglas en el middleware de
`api.ts`, los permisos están dentro de cada función y la ficha se revisa con `assertVisible`. La IA (`marketing_ia`) y lo de la parte 4.5
(marca, secciones del equipo, galería) ya van por `llamarApi`. El envío real (parte 6) suma `marketing_envio` y
`marketing_guardar_envio` por `llamarApi`; programar con el envío real prendido pide `confirmo_real: true`, que Claude
solo manda si la persona lo confirmó. La dirección de SNS (lleva una clave) y las claves de AWS no salen por Claude.
Prueba: `test/marketing-mcp.test.mjs`.

## Los mails de campaña en la línea de tiempo (`campanasActividad.ts`, `CampanaActividad.tsx`, migración 0207)

Pedido de Rodrigo del 21/12/2026. En la ficha del contacto, cada mail de campaña que salió de verdad aparece en su fecha, con
la etiqueta violeta «Automático · Campaña X» donde iría quien lo mandó, y con lo que se sabe: entregado, rebotó, spam, sin confirmar y, con el seguimiento de
campañas, si lo abrió o hizo clic. En la empresa, el negocio y el pedido sale una tarjeta por campaña, con sus contactos. La
pestaña «Campañas» aparece solo si recibió alguna.

- Se leen de `mk_envios` al abrir la ficha y **no se guardan como actividades**: no mueven «Última actividad» ni «Último
  contacto», ni cuentan en KPIs, avisos o segmentos. En la respuesta de `/timeline` van en `campanas`, no en `activities`.
- Las ve quien ve el contacto, salvo Producción, Logística y Depósito (tampoco ven la tarjeta de Marketing). «Ver campaña»
  es solo de Marketing y administradores.
- Desde Claude: `campanas_recibidas` en `get_record` y `preparar_reunion`.

## Quién puede qué

| Perfil | Ficha → Email marketing | Marketing → Email marketing (menú) |
|---|---|---|
| Admin | Ve y cambia; da de baja | Arma segmentos, listas, plantillas y campañas; aprueba campañas de otros (y las suyas, con «Aprueba sus propias campañas»); da o saca «Aprueba sus propias campañas»; cambia el pie legal y el tope semanal; ve la supresión y la carga desde un CSV; configura el envío real y lo prende o apaga |
| Marketing | Ve y cambia el permiso, los temas y el estado de cualquier contacto que ve; da de baja | Arma segmentos, listas, plantillas y campañas; manda pruebas; aprueba campañas que no armó ni cambió (y las suyas, si un administrador le dio «Aprueba sus propias campañas»); programa campañas reales (confirmando); ve el pie legal, la supresión y el envío, no los cambia |
| Comercial y Back office | Ve el estado de lo que ve (para no mandar masivos desde Gmail a quien se dio de baja); puede dar de baja, nunca dar de alta | No |
| Producción y Logística | No | No |
| Solo mira | Ve, no cambia | Según su perfil |

Además, desde esta parte **exportar contactos y empresas queda solo para Admin** (PER-03): Marketing ya no exporta.

API: `GET`/`PATCH /api/records/contact/:id/marketing`, `POST /api/records/contact/:id/marketing/baja`,
`GET /api/marketing/supresion`, `POST /api/marketing/supresion/importar`. Prueba: `test/email-marketing.test.mjs`.
