# Documentos con tracking

Pedido de Rodrigo del 01/12/2026: reemplazar Documentos de HubSpot dentro del Hub, sabiendo **quién** abrió cada catálogo o
propuesta, **hasta dónde leyó** y, más adelante, **derivárselo al comercial** con una tarea y un aviso. El diseño completo
está en el doc «Formas Hub — Módulo de Documentos con tracking». Esta es la **fase 1**.

## Para el equipo

Menú **Marketing → Documentos**:

1. **Subir PDF**: nombre y tipo (catálogo, propuesta, otro).
2. Abrir el documento → **Crear enlace**: uno por persona. Con el mail de un contacto del Hub, la visita queda atada a ese
   contacto. Sin mail, el enlace le pide el mail a quien lo abra. Opciones: pedir el mail, permitir la descarga y una fecha
   de vencimiento (si no se pone, no vence). El enlace se copia solo para pegarlo en el mail o en WhatsApp.
3. En el mismo documento, **Visitas**: quién, cuándo, última página, hasta qué página llegó, % leído y tiempo total. Un clic
   en la fila muestra el tiempo en cada página. «Leyendo» = la visita sigue abierta.

### Perfiles y permisos

| Quién | Ve Documentos | Biblioteca | Sube PDFs y crea enlaces | Enlaces y visitas que ve | Quitar documento / desactivar enlace |
|---|---|---|---|---|---|
| Administrador | Sí | Toda | Sí | Todos | Cualquiera |
| Comercial y Back office | Sí | Toda | Sí | Los suyos y los de quienes ve («Qué ve», `alcance.ts`) | Lo que subió / creó |
| «Solo mira» (del lado comercial) | Sí | Toda | No | Según su «Qué ve» | No |
| Producción y Logística | No (ni menú ni API) | — | — | — | — |

Implicancias: la biblioteca es compartida (un catálogo lo usan todas), pero quién abrió qué queda para el comercial que
mandó el enlace y quienes ven su trabajo. El visor público no tiene perfiles: lo abre cualquiera con el enlace, y por eso
cada enlace se puede desactivar o hacer vencer.

## Qué ve el cliente

`https://<hub>/d/<token>`: un visor propio con la marca de Formas y el nombre y mail del comercial arriba (nunca un PDF
suelto). Se ve bien en el celular.

Cuando el visor pide el mail (o pregunta «¿Sos vos?»), atrás se ve la tapa del documento grande y desenfocada, para que
quien lo abre vea que es genuino (pedido de Rodrigo del 02/12/2026). No es la tapa ni el PDF: es una miniatura de 40 px
de ancho (`/d/<token>/fondo`, hasta 8 KB, migración 0116) que se agranda y se desenfoca, así que no se puede leer. El
PDF sigue saliendo solo después del mail. El Hub dibuja la miniatura al subir el PDF y completa sola la de los
documentos que ya estaban la primera vez que alguien con permiso de escritura abre Documentos.

## Cómo se mide

- Página actual: la que ocupa más lugar en la pantalla, si cubre más de la mitad de la pantalla o de sí misma.
- Solo cuenta con la pestaña visible y alguien del otro lado (se pausa a los 3 minutos sin mover nada).
- El visor manda lo acumulado cada 5 s y, al ocultar o cerrar la pestaña, un último envío con `sendBeacon`.
- Una página cuenta como **vista** con 2 s o más. **% leído** = páginas vistas / total.
- La visita termina a los 30 minutos sin señales (el cron la cierra); si vuelve a abrir, es otra visita.
- La descarga queda registrada; lo que pase con el archivo descargado ya no se puede medir.

## Enlaces reenviados

Un enlace personal (creado para alguien) que se abre por primera vez en un equipo pregunta «Este documento se compartió con
d•••@empresa.com»: **Soy yo** (no pide nada más y no se vuelve a preguntar en ese equipo) o **Me lo reenviaron** (pide el
mail). Si se lo reenviaron:

- La visita queda a nombre de quien lo abrió, marcada «Reenviado».
- Si su mail no está en el CRM, se crea el contacto a nombre del comercial (canal «Email») y, si el mail es del mismo
  dominio que el destinatario original, en su empresa (decisión de Rodrigo del 02/12/2026).
- Si no tiene comercial propio, va al del destinatario original. Aviso «X se lo reenvió a Y» y la tarea de seguimiento.

El enlace general (sin destinatario) siempre pide el mail; ahí no hay reenvío que detectar.

## Visitantes

Quien abre un documento con un mail que no está en el CRM (casi siempre por el enlace general, que pide el mail) **no**
se carga como contacto solo (decisión de Rodrigo del 02/12/2026). Queda en **Documentos → Visitantes**: mail, empresa (si
el dominio es de una empresa del CRM), qué abrió, visitas, % leído, tiempo y de quién era el enlace. **Convertir en
contacto** lo crea a nombre de quien lo convierte, en la empresa del dominio si existe (con el perfil Ventas, solo si la
empresa es suya), y le pasa sus visitas: el cron deja el evento «Vio …» en la ficha. En la ficha de una empresa, la tarjeta
**Vieron documentos** muestra los visitantes de su dominio con el mismo botón.

Permisos: cada uno ve los visitantes de sus enlaces y de quienes ve («Qué ve»); los administradores, todos. «Solo mira»
los ve pero no convierte. Producción y Logística no tienen Documentos. Las visitas de gente de Formas no aparecen.
(Los reenvíos de un enlace personal sí crean el contacto solos: ver arriba.)

## Cada visita va a un comercial (fase 2, `documentosDerivar.ts`)

- **Quién** (desde el 02/12/2026, el agente de aperturas de catálogos pasado al Hub): el dueño del contacto que abrió; si
  no tiene, el de su empresa (la del contacto o, si no está en el Hub, la del dominio del mail); si no, el de otro contacto
  de la misma empresa (el asignado más recientemente). Sin ninguno, va al jefe del equipo para que lo asigne (abajo).
- **Primera vez**: tarea «Contactar: <quién> abrió «<documento>»» a 48 h hábiles (sin feriados), prioridad media, ligada
  al contacto, y aviso en la campanita y en el mail de avisos con la ficha: empresa y tamaño, mail, teléfono, si es
  cliente y el último contacto. Cierra con «Registralo en el Hub».
- **Quien creó el enlace** recibe siempre «Catálogo abierto: <mail> · <catálogo>» (salvo que sea a quien le toca).
- **Enlaces de una secuencia:** no crean «Contactar» ni avisan la primera ni la segunda apertura; los sigue la tarea con el mail
  escrito ([SECUENCIAS.md](SECUENCIAS.md#los-interesados-el-mail-de-seguimiento)). Si lo abre otra persona, sí. La señal fuerte avisa igual.
- **Vuelve a abrirlo**: aviso «volvió a abrir», sin tarea nueva mientras la anterior siga abierta.
- **Señal fuerte** (🔥): más de 3 minutos de lectura, más del 50 % leído o la 3ª visita. Un aviso por visita con el
  resumen (hasta qué página llegó, dónde se detuvo más, si descargó) y la tarea pasa a prioridad alta.
- **En la ficha**: al terminar la visita, una nota «Vio «<documento>»» con el resumen, a nombre del comercial, en el
  contacto, su empresa y hasta 5 negocios abiertos.
- **No se derivan**: las visitas de gente de Formas (mails `formas.ar`, `formaspublicitarias.com`, `soutex.com.ar` o
  usuarios del Hub) ni las que no tienen mail ni comercial. En la tabla de visitas se ven como «Interna».

### Sin comercial y seguimiento (`documentosSeguimiento.ts`)

- **Equipo por tamaño**: la cantidad de empleados de la empresa; si no, el rango (se usa el piso). 500 o más → Corporate;
  menos, mail personal o sin dato → Shop. El **jefe** es quien tiene la Gerencia de ese equipo (Configuración → Usuarios);
  si nadie, el administrador principal (`ADMIN_EMAIL`).
- El jefe recibe «Para asignar (Corporate/Shop): …» con el motivo y la ficha, y una tarea «Asignar». Asigna poniéndole
  propietario al contacto o a la empresa (si no está en el Hub, convirtiéndolo desde Visitantes). En la próxima corrida
  (cada 10 minutos) su tarea queda hecha y el comercial recibe «Contactar», con el plazo desde ahí. Si en 24 h hábiles no
  lo asignó, un recordatorio, una vez.
- **Si es cliente**: la empresa en «Activo ventas» o con pedidos → Cliente; en «Se te cayó ventas» → Ex cliente; el
  contacto en un negocio abierto (o en «Activo cotización») → Oportunidad; otra etapa → Lead; sin registro → No está en Hub.
- **48 h hábiles**: cuenta como contactado si se completa la tarea, si se registra una llamada, mail, reunión, WhatsApp o
  nota en el contacto o su empresa, o si se crea o avanza un negocio. Si vence, se avisa una vez al jefe del equipo del
  comercial («Sin contactar en 48 h»); si el comercial es el jefe, al administrador principal. A los 30 días se deja.
- En la tabla de visitas: «Para asignar (Corporate)», «Contactado» o «Sin contactar».
- Quedan afuera (por ahora): leer las respuestas a los mails, el resumen semanal y el tablero de puntaje de comerciales.

Permisos: la tarea, el aviso y la nota son del comercial derivado y se ven con las reglas de siempre (tareas propias,
«Qué ve», `alcance.ts`). Otro comercial no ve esas visitas ni sus avisos. Producción y Logística no reciben nada.

## Cómo está hecho

| Pieza | Qué es |
|---|---|
| `migrations/0110_documentos.sql` | `documents`, `document_links`, `document_sessions` (cada visita) y `document_page_views` (ms por página). |
| `src/worker/documentos.ts` | `/api/documentos` (con sesión) y el visor público `/d/<token>` (`/info`, `/fondo`, `/visita`, `/senal`, `/pdf`). `cerrarVisitas` en el cron. |
| `src/worker/documentosMcp.ts` | Fase 3: las herramientas para Claude (se suman en `mcp.ts`). |
| `src/worker/documentosDerivar.ts` | Fase 2: comercial, tarea, avisos (`documento`, `documento_volvio`, `documento_fuerte`) y la nota en la ficha (migración 0112). |
| `src/worker/documentosSeguimiento.ts` | Sin comercial (jefe por tamaño), si es cliente y el seguimiento de 48 h hábiles; avisos `documento_abierto`, `documento_asignar`, `documento_recordatorio`, `documento_vencido` (migración 0118). |
| `web/visor/` | El visor: PDF.js sin React, compilado aparte a `dist/d/` (`vite.visor.config.ts`). |
| `web/src/pages/Documentos.tsx` | La biblioteca en el Hub. |
| R2 `formas-hub-documentos` | Los PDFs (binding `DOCUMENTOS`). El workflow de publicación lo crea si no existe (`scripts/ensure-r2.mjs`). |
| `test/documentos.test.mjs` | Prueba de punta a punta. |

## Una sola vez (antes de publicar)

1. **R2 activado** en la cuenta de Cloudflare (Cloudflare → R2 → la primera vez pide aceptar; el plan gratis alcanza).
2. **Token del repo** (`CLOUDFLARE_API_TOKEN`) con el permiso **Workers R2 Storage → Edit**, para que la publicación cree el
   bucket. Sin eso, la publicación falla en el paso «Bucket R2 de Documentos».
3. **Cloudflare Access** (mientras siga delante del Hub): sumar `/d/*` a las rutas **sin** Access (Bypass), como `/hooks/*`.
   Si no, el cliente ve la pantalla de login de Formas en lugar del documento.

## Desde Claude y mapa de calor (fase 3, `documentosMcp.ts`)

Con el conector «Formas Hub» (ver [CLAUDE.md](CLAUDE.md)):

| Herramienta | Qué hace |
| --- | --- |
| `documentos` | La biblioteca, con enlaces, visitas y última visita. |
| `crear_enlace_documento` | El enlace para una persona (por mail o contacto), con descarga y vencimiento opcionales. Devuelve la dirección. |
| `quien_vio` | Qué documentos abrió un contacto, un mail o una empresa, y cómo los leyó. |
| `documento_vistas` | Visitas, visitantes, tiempo total, páginas donde más se detienen y el mapa de calor. |
| `vistas_sin_comercial` | Visitas que no se pudieron derivar a nadie (para repartirlas a mano). |

Permisos: los mismos que en la pantalla. Producción y Logística no tienen estas herramientas; cada uno ve solo las visitas
de sus enlaces y de quienes ve («Qué ve»); «Solo mira» consulta pero no crea enlaces; con el perfil Ventas, `quien_vio` y
`crear_enlace_documento` solo aceptan contactos y empresas que la persona ve.

**Mapa de calor** (detalle del documento en el Hub): un cuadro por página, más oscuro cuanto más tiempo sumaron todas las
visitas, con el % de visitas que la vio (2 s o más). Muestra dónde se enganchan y dónde abandonan.

## Lo que viene

- Ideas: comparar dos versiones de un catálogo con el mapa de calor; avisar cuando un enlace lleva una semana sin abrirse.

## «Me gustó esto» (pedido de Rodrigo del 03/12/2026)

En el visor, cada página tiene un botón **Me gustó esto**. Al tocarlo:

1. La página queda marcada («Te gustó») y el visor manda esa página como imagen (JPG de hasta 900 px, la que ya dibujó).
2. Se abre una hoja para **mandársela al comercial**: **WhatsApp** directo a su número (`wa.me`), **Mail** a su casilla y,
   en el celular, **Más opciones** (compartir del sistema, con la imagen adjunta). El mensaje lleva un enlace corto
   `/d/<token>/g/<id>` que muestra esa página grande (y es la vista previa de WhatsApp) con un botón para abrir el catálogo
   en esa página (`/d/<token>#pagina-N`).
3. A quién: al comercial al que se derivó la visita (el dueño del contacto o de su empresa) o, si todavía no tiene, a quien
   creó el enlace. Su WhatsApp se carga en **Configuración → Usuarios → WhatsApp** (se guarda como lo pide wa.me: un celular
   argentino `11 1234-5678` queda `5491112345678`). Sin número, WhatsApp se abre para que el cliente elija a quién.
4. En el Hub: aviso «❤️ A X le gustó la pág. N de «…»» (campanita y mail de avisos) al comercial y a quien creó el enlace,
   la tarea de seguimiento pasa a prioridad alta, la persona queda «Caliente», y el evento «Le gustó la pág. N de «…»» va a
   la ficha del contacto (o de su empresa) y sus negocios abiertos. Las visitas de gente de Formas no avisan.
5. En el reporte del documento: «Lo que más gustó» en el resumen, el panel **Lo que les gustó** (por página, de la que más
   gustó a la que menos, con la imagen y quiénes), la marca ❤️ en la fila de cada persona y, en «Para la llamada», qué le
   gustó y por dónde lo mandó.

Una vez por página y visita (volver a tocarlo abre la misma hoja con el mismo enlace). Tabla `document_likes` (migración 0119).

### Perfiles y permisos

| Quién | Qué ve o hace |
|---|---|
| Cliente (visor, sin login) | Toca «Me gustó esto» y lo manda. El enlace corto lo abre cualquiera que lo tenga, como el del catálogo; deja de andar si el enlace se desactiva o vence. |
| Administrador | Todos los «me gustó» en el reporte; carga el WhatsApp de cada usuario. |
| Comercial y Back office | Los «me gustó» de los enlaces que ve (el mismo filtro que las visitas); recibe el aviso si el cliente es suyo. |
| «Solo mira» (lado comercial) | Los ve en el reporte, según su «Qué ve». |
| Producción y Logística | Nada (no ven Documentos). |
