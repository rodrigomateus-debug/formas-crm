# Alcance: qué usamos de HubSpot y qué cubre el CRM

Objetivo del proyecto: el CRM propio reemplaza al menos el 90 % de lo que hoy usamos de HubSpot. Este documento es
la lista de control: cada fila es algo que hoy se usa, con el dato que lo respalda y su estado.

## De dónde sale la lista (relevamiento del 30/10/2026, portal 47666798)

| Objeto | Registros | Uso actual |
|---|---|---|
| Contactos | 10.450 | Alta por integraciones (Zapier 948 —leads de LinkedIn— y Pipedream/Darwin 185 desde julio), extensión de Gmail (601), a mano (335), formularios (174), conector de Claude (51). |
| Empresas | 2.011 | Conector de Claude (532 desde julio), asociación automática por dominio (212), a mano. |
| Negocios | 9.686 | ~500 por mes. 8 pipelines. De los últimos 200: Pipedream/Darwin 109, Claude 34, a mano 55. |
| Mails registrados | 40.641 | 3.000 a 5.000 por mes, casi todos por la conexión de bandeja (`EMAIL`). |
| Tareas | 10.554 | 100 a 470 por mes; desde septiembre, la prospección diaria de Cowork («Prospectar …»). |
| Notas | 1.225 | ~35 por mes. |
| Reuniones | 337 | Links de agenda de cada vendedora. |
| Llamadas | 15 | Casi sin uso. |
| Tickets, cotizaciones, productos, líneas | 5 / 10 / 0 / 1 | Sin uso real. |
| Pedidos (Order) | 425 | Pipeline «Formas Shop - Pipeline de pedidos» (11 etapas). Los lee el tablero de Formas Shop (`pdv_finnegans`). |

Propiedades custom con datos: 37 en negocios, 31 en contactos, 13 en empresas (todas en `src/worker/seed.ts`; la
migración crea cualquier otra que aparezca). Equipos: Corporate (Grandes Cuentas), Formas Shop, NOESTRES. 22 propietarios.

## Lista de control

Estado: ✅ hecho y probado · 🔧 hecho, falta configurar o conectar · ⏳ pendiente · ➖ fuera de alcance (sin uso real).

### Registros y listas
| Función de HubSpot | Estado | Dónde |
|---|---|---|
| Listas de contactos, empresas, negocios, pedidos | ✅ | `/contacts`, `/companies`, `/deals`, `/orders` |
| Pedidos desde ClickUp (lista PEC): cada PDV crea su pedido y su estado general se mueve solo según los artículos; antes de producción lo mueven las vendedoras y el backoffice («Pedido confirmado», «$ Pendiente de Anticipo», «Pendiente Boceto Digital», «Listo para producción») | 🔧 | `docs/PEDIDOS.md`; falta cargar los secretos de ClickUp y Finnegans |
| Factura de Finnegans (cuando tiene CAE, con su PDF) y remito de ClickUp (al entregar), adjuntos solos en el pedido | 🔧 | Tarjeta «Factura y remito»; mismo pendiente |
| Búsqueda por nombre, mail, dominio, teléfono, id | ✅ | Lupa de arriba (Ctrl+K) y cada lista |
| Filtros avanzados (Y / O), por propietario, fechas relativas, por etiqueta y por datos del asociado («Empresa · Ciudad», «Contacto · Origen») | ✅ | «Filtros» |
| Etiquetas de color por regla (las 7 de HubSpot cargadas), en tarjetas, columna «Etiquetas», ficha, vista previa y filtro rápido | ✅ | Configuración → Etiquetas |
| Vistas guardadas propias y compartidas, «Todos» / «Míos», en la tabla y en el tablero (con sus filtros) | ✅ | Pestañas de cada lista |
| Guardar los cambios de una vista (filtros, propietario, columnas, orden, tabla o tablero, pipeline), guardarla como nueva o descartar | ✅ | «Cambios sin guardar» a la derecha de las pestañas; pisar una vista ajena solo puede un administrador |
| Vistas: compartir con solo yo, todos o un equipo; renombrar, copiar link, abrir por defecto (la pasa primera), borrar; ícono de tablero en la pestaña | ✅ | «⋯» de la vista abierta |
| Ordenar las pestañas (también «Todos» y «Míos») arrastrándolas, cada uno las suyas: la primera es la que se abre al entrar. A los comerciales (Comercial y Back office) les arranca primero «Míos» y después «Todos» (30/11/2026; migración `0108_mios_primero.sql` para los que ya tenían un orden). Al entrar desde el menú u otra pantalla la lista arranca limpia en esa pestaña; al volver de una ficha (o recargar), como se dejó | ✅ | Pestañas de cada lista |
| Elegir y ordenar columnas, ordenar por columna, paginado; menú ⋮ en cada encabezado (ordenar, filtrar por esa columna, mover, quitar); casilla y nombre fijos al desplazar | ✅ | «Columnas» y encabezados |
| Editar un campo desde la lista (propietario, mail, desplegables, fechas…), sin entrar a la ficha | ✅ | Lápiz al pasar el mouse por la celda (o doble clic); solo lectura no edita |
| Vista previa al costado: clic en una tarjeta del tablero o «Vista previa» en la tabla, con acciones rápidas, «Acerca de» editable, asociaciones (agregar existentes, crear nuevos ya asociados, quitar) y última actividad | ✅ | Botón «Ver registro» para la ficha completa |
| Cambiar el nombre rápido (contacto: nombre y apellido; empresa, negocio y pedido: el nombre) desde arriba de la ficha y de la vista previa | ✅ | Lápiz al lado del nombre (al pasar el mouse; en el celular, siempre); en la ficha también tocando el nombre o en los tres puntitos «Cambiar nombre». Se edita en el lugar, con la misma letra: Enter o un clic afuera guarda, Esc deja lo que estaba; solo lectura no edita |
| Acciones masivas: Asignar, Editar (la etapa pide de una vez lo obligatorio), Crear tareas, Borrar; «Seleccionar los N» de todas las páginas; informa cuáles no se pudieron y por qué | ✅ | Barra de selección en tabla y tablero (Ctrl/Cmd + clic o la casilla de la tarjeta) |
| Importar CSV con mapeo y dedupe (mail/teléfono, dominio/nombre) | ✅ | «Importar» |
| Exportar CSV con los filtros aplicados, legible (propietario, etapa, pipeline y opciones por nombre; empresa asociada) | ✅ | «Exportar» |
| Combinar duplicados (asociaciones, actividad y datos pasan al principal) | ✅ | Ficha → «Combinar» |
| Clonar un negocio (mismos datos y asociaciones, en la primera etapa), para repetir un pedido | ✅ | Ficha y vista previa → «Clonar» |
| Crear y asociar empresa por dominio del mail | ✅ | Automático en toda alta |
| Dedupe de contactos por mail y de empresas por dominio | ✅ | Alta, importación, integraciones |
| Tipo de relación (cliente, proveedor, equipo de Formas, otro): las listas muestran por defecto solo clientes y prospectos | ✅ | `docs/RELACION.md` |

### Ficha de cada registro
| Función | Estado | Dónde |
|---|---|---|
| Propiedades por grupo, edición en línea, búsqueda de propiedad | ✅ | Columna izquierda |
| «Acerca de» elegido por objeto (contactos, empresas, pedidos) y por pipeline en negocios | ✅ | «Elegir datos» en la ficha (administradores) y Configuración → Pipelines |
| Historial de cada propiedad (quién, cuándo, desde dónde) | ✅ | «Historial» en cada propiedad |
| Asociaciones con empresa principal, agregar existente o crear nueva | ✅ | Columna derecha |
| Línea de tiempo con filtros por tipo, búsqueda de texto, responsable y actividades fijadas arriba; en empresa y negocio suma la de sus contactos | ✅ | Centro |
| Registrar nota, mail, llamada (con resultado), reunión, WhatsApp | ✅ | Botones de la ficha |
| Crear tareas con vencimiento, tipo, prioridad y responsable | ✅ | Botón «Tarea» |
| Última actividad, último contacto, próxima actividad | ✅ | Se recalculan solos |
| Atajos a WhatsApp, Gmail y chat de Darwin | ✅ | Cabecera de la ficha |
| Logo de la empresa (ícono de su dominio) y foto del contacto (Gravatar de su mail) en la lista, la ficha y las asociaciones | ✅ | Se trae una vez y queda guardado una semana; si no hay, las iniciales |
| Links viejos de HubSpot (`/contacts/47666798/record/0-3/…`) | ✅ | Redirigen a la ficha |

### Negocios y pipelines
| Función | Estado | Dónde |
|---|---|---|
| 8 pipelines con las mismas etapas, ids y probabilidades | ✅ | `src/worker/seed.ts` |
| Tablero con arrastrar y soltar (en cualquier parte de la columna), total y monto ponderado por columna, contador de negocios | ✅ | Negocios → «Tablero» |
| Tablero: «Cargar más» por columna, achicar columnas, «Ordenar por» cualquier propiedad (se guarda en la vista) | ✅ | Todos los tableros |
| Datos de las tarjetas: por pipeline en negocios; elegidos en el tablero (y guardados en la vista) en empresas, contactos y pedidos | ✅ | Configuración → Pipelines / «Tarjeta» en el tablero |
| Tarjeta de negocio: contacto y empresa, próxima actividad (vencida en rojo, «Sin próximas actividades»), propietario, días en la etapa, atajos de nota y tarea, link a Darwin | ✅ | Negocios → «Tablero» |
| Filtros rápidos: varios propietarios (con «Sin asignar»), fecha de creación, última actividad y fecha de cierre con rangos listos, «Borrar todo»; se guardan en la vista | ✅ | Tabla y tablero de las cuatro listas |
| Selector de pipeline grande arriba de Negocios (tabla y tablero), «Todos los pipelines» en la tabla, recordado y en el link | ✅ | Negocios |
| Tablero de empresas y contactos por etapa del ciclo de vida (o por cualquier desplegable o propietario), arrastrando para cambiar | ✅ | Empresas / Contactos → «Tablero» |
| Motivo de cierre perdido obligatorio al perder | ✅ | Tablero y barra de etapas |
| Fecha de cierre automática al cerrar | ✅ | |
| Fecha de entrada a cada etapa (`hs_v2_date_entered_*`) | ✅ | Historial y API compatible |
| Crear pipelines (en blanco o copiando otro con sus etapas y reglas), borrar pipelines sin negocios | ✅ | Configuración → Pipelines |
| Etapas: agregar, ordenar, renombrar, probabilidad, tipo (abierta, ganada, perdida); borrar moviendo sus negocios | ✅ | Configuración → Pipelines |
| Propiedades obligatorias por etapa (como las «propiedades condicionales» de HubSpot): se piden al mover en el tablero o la ficha | ✅ | Por defecto: el motivo al perder en los pipelines de venta |
| Tarea automática al entrar a una etapa, para el propietario del negocio | ✅ | Configuración → Pipelines → Etapas (días hábiles; se cierra sola si el negocio pasa a otra etapa; conector `pipeline_tarea_etapa`) |
| Reglas por pipeline: no saltear etapas, no volver atrás, empresa obligatoria, etapas donde se crean negocios | ✅ | Corporate pide empresa (pendiente del runbook de márgenes) |
| Cada equipo arranca en su pipeline (tablero y alta) | ✅ | Equipo del pipeline |
| Datos de las tarjetas del tablero y de «Acerca de este negocio» por pipeline | ✅ | Configuración → Pipelines → General |

### Tareas
| Función | Estado | Dónde |
|---|---|---|
| Cola por vencidas, hoy, semana, próximas, completadas; de todo el equipo | ✅ | `/tasks` |
| Completar, reabrir, posponer (+1 día / +1 semana), editar | ✅ | |
| Aviso por mail de tareas que vencen y de registros asignados | 🔧 | Resumen de la mañana y asignaciones (`src/worker/avisos.ts`); falta sumar el permiso gmail.send a la cuenta de servicio |

### Integraciones
| Función | Estado | Dónde |
|---|---|---|
| Claude / Cowork leen y actualizan el CRM | 🔧 | MCP en `/mcp/<token>`; falta cargar el conector en claude.ai y repuntar la prospección diaria |
| Darwin crea contacto + negocio desde WhatsApp | 🔧 | `/hooks/darwin` recibe el evento nativo de Darwin: sin Pipedream, sin mail inventado, sin negocios repetidos. Falta reemplazar los 3 pasos de HubSpot del workflow por un `http-request` ([DARWIN.md](DARWIN.md)) |
| Venta ganada → Darwin (estado de la venta e ingreso para marketing) | 🔧 | Aviso «Negocio ganado» del CRM; falta el workflow de Darwin con disparador webhook. Hoy esos workflows leen HubSpot y fallan en ~60 % de las corridas |
| Leads de prospección por LinkedIn (hoy por Zapier: 4.712 en total, ~300 por mes) | 🔧 | `/hooks/linkedin` directo, sin Zapier; deduplica por perfil y separa bien nombre y apellido. Falta apuntar la herramienta de LinkedIn y dar de baja el Zap |
| Formularios web (ruleta de eventos, descarga de catálogos) | 🔧 | `/hooks/form/<nombre>`; falta cambiar el formulario de la web |
| Registro automático de mails de la bandeja | 🔧 | Gmail cada 10 min; falta la delegación de la cuenta de servicio |
| Tableros que leen HubSpot (formas-tablero, formas-shop-tablero) | 🔧 | API compatible en la misma ruta; ver `docs/CAMBIO-TABLEROS.md` |
| Referidos del tablero que crean contacto y negocio | ✅ | `/hooks/referidos` (17/11/2026): contacto, negocio en Lead, nota en las dos puntas, tarea y agradecimiento al ganar; tarjeta «Referidos» en la ficha ([REFERIDOS.md](REFERIDOS.md)) |
| Migración de todo lo histórico | 🔧 | `scripts/migrate-hubspot.mjs` probado contra un HubSpot simulado; falta correrlo con el token real |

### Usuarios y permisos
| Función | Estado | Dónde |
|---|---|---|
| Ingreso con el mail de Formas (Cloudflare Access); quién entra lo decide Configuración → Usuarios | 🔧 | La aplicación de Access ya está; falta la política «Mails de Formas (CRM)» (a mano o con el workflow «Login de Cloudflare», que necesita el permiso de Access en el token) |
| Usuarios, equipos, perfiles (Admin, Comercial, Producción, Logística) y permisos (edita, edita y borra, solo mira) | ✅ | Configuración → Usuarios. Producción ve pedidos y proveedores, sin la parte comercial; Logística por ahora ve todo |
| Qué pipelines ve cada uno: por pipeline, «Todos» o «Solo estos equipos»; equipos extra por usuario; los administradores ven todo | ✅ | Configuración → Pipelines (Quién lo ve) y Usuarios (Otros equipos, Pipelines que ve). En HubSpot esto es del plan Enterprise |
| Perfil Ventas (Comercial): cada vendedora ve lo suyo, lo sin propietario y lo asociado a lo suyo; sin Producción, la bandeja de Entregas (los remitos de sus pedidos sí los ve y descarga), ranking del equipo, importar ni exportar | ✅ | `src/worker/alcance.ts`, también por Claude (MCP); detalle en [PERFILES.md](PERFILES.md) |

### Lo que falta para pasar el 90 %
| Función | Estado | Por qué importa |
|---|---|---|
| Links de agenda de reuniones (meetings link) | ⏳ | 337 reuniones; se puede reemplazar con las «páginas de reserva» de Google Calendar y registrar el evento por Gmail/Calendar |
| Seguimiento de aperturas de mails | ⏳ | Lo da la extensión de HubSpot; hoy no lo usan los tableros (solo cuentan aperturas en formas-tablero) |
| Workflows de HubSpot | ⏳ | No se pueden leer por el conector: hay que listar cuáles están activos (Automatización → Workflows). Hay al menos uno: completa el origen de los negocios de Darwin (eso ya lo hace el CRM) |
| Avisos por mail (tareas, asignaciones) | 🔧 | Ver «Tareas» |

### Relevamiento de pantallas en el HubSpot de Formas (30/10/2026)
Recorrido con el navegador (solo lectura) más documentación de HubSpot. Lo que define cómo replicar:
- **Etiquetas de negocio (7):** las 6 de Corporate salen 1 a 1 del «Tipo de producto» (Producción simple 940, Productos importados 820, Mix de categorías 322, Desarrollos especiales 111, Importación especial 53); NETWORKING es «Origen manual = Networking» (36 negocios); «Oportunidad Tier 3» (142) no coincide exacto con «Tier de negocio» y la pone un workflow (hay que ver cuál).
- **Tarjeta de Formas Shop (Inbound):** Valor, Fecha de creación, Link a Darwin, Fecha pospuesta, Propietario, contacto y empresa, píldora de actividad; acciones rápidas Vista previa, Resumen (IA), Correo, Nota. «Acerca de»: Link a Darwin, Producto, Cantidad, Eventos especiales, Último contacto, Origen manual. Cargado así en el CRM (`0006_relevamiento.sql`).
- **Pedidos:** los crea el workflow «Formas Shop – Pedido confirmado a Operaciones» en «Pedido Confirmado» y los mueve Elizabeth Reynoso a mano (412 de 425). Tarjeta: propietario, PDV, Tipo de pedido, Fecha de entrega. Hecho en el CRM.
- **Adjuntos:** casi no se usa el objeto Cotización (3); se marca «Cotización adjuntada al negocio» (Sí 2.590) y el PDF va como archivo. ⏳ Adjuntos en la ficha (necesita un bucket R2).
- **LinkedIn:** las vistas «Reply Heyreach» confirman que la herramienta es HeyReach.
- **Secuencias:** al final sí, desde el 22/12/2026 ([SECUENCIAS.md](SECUENCIAS.md)).
- **Deal Score (IA)**, segmentos, marcador automático y «Rellenar propiedades inteligentes»: no se replican.

### Fuera de alcance (sin uso real)
Tickets (5), cotizaciones de HubSpot (10, se cotiza en formas.shop), productos y líneas de pedido, marketing
(mails masivos, landing pages, blog, campañas, AEO), chat del sitio, app móvil (el CRM se usa desde el
celular en el navegador).

## Criterio de «terminado»

1. La migración completa corrió y los números de `stats` coinciden con HubSpot.
2. Darwin, Zapier, los formularios y Cowork escriben en el CRM (en `Configuración → Registro de entradas` se ve que llegan).
3. Gmail registra los mails del equipo.
4. Los dos tableros leen del CRM sin errores en su corrida nocturna.
5. Una semana con el equipo trabajando solo en el CRM sin volver a HubSpot para nada de la lista de arriba.
