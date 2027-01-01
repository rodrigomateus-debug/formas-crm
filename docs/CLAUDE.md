# Conectar con Claude

Pedido de Rodrigo del 12/11/2026: que cada uno conecte su Claude con el CRM como se conectan HubSpot o ClickUp, y que
desde Claude cada uno pueda editar solo lo suyo.

## Para el equipo

Tocando el nombre, abajo a la izquierda (en el celular, el avatar de arriba): **Conectar con Claude**. La ventana explica los tres pasos:

1. Abrir Claude → Configuración → Conectores.
2. Tocar **Conectar** en «Formas Hub» (o, si no está, «Agregar conector personalizado» con nombre `Formas Hub` y la
   dirección `https://<crm>/mcp`).
3. Claude lleva al CRM: tocar **Permitir**. Listo (claude.ai, Claude Desktop y Cowork).

En ese menú se ve «Claude conectado» con un punto verde y, en la ventana, desde cuándo y cuándo se usó por última vez, con **Desconectar**.

## Qué puede hacer Claude

- **Ver**: lo mismo que ve la persona en el CRM (incluido el perfil Ventas, `alcance.ts`).
- **Cambiar** (`mcp.ts`, `soloLoSuyo`): los administradores, todo. Los demás, solo lo suyo: registros de los que son
  propietarios o sin propietario (para tomarlos), sus tareas y actividades; asignarse cosas solo a sí mismos. El back
  office, también lo de las personas que atiende, y se lo puede asignar a ellas ([PERFILES.md](PERFILES.md#back-office)). Combinar
  registros y el alta inteligente (`upsert_bundle`, que completa registros existentes sean de quien sean) quedan para los
  administradores. Todo queda en el historial a nombre de la persona, con origen «Claude».
  Marketing (23/12/2026) crea leads (`create_record`: contacto, empresa, negocio) y tareas (`create_task`) a nombre de cualquier
  comercial, y le asigna lo suyo o lo sin propietario; lo que ya es de una comercial no lo cambia
  ([PERFILES.md](PERFILES.md#perfil-marketing-pedido-de-rodrigo-del-01122026)).
- **Documentos** (`documentosMcp.ts`): ver la biblioteca, crear enlaces y preguntar quién leyó qué, con los mismos
  permisos que la pantalla ([DOCUMENTOS.md](DOCUMENTOS.md#desde-claude-y-mapa-de-calor-fase-3-documentosmcpts)).
- **Email marketing** (`marketingMcp.ts`): todo el módulo (estado y supresión, importar con permiso, segmentos, plantillas,
  campañas) para Marketing y los administradores, con los mismos permisos y validaciones que la pantalla
  ([EMAIL-MARKETING.md](EMAIL-MARKETING.md#desde-claude-srcworkermarketingmcpts)). Las herramientas que no le
  corresponden a alguien no le aparecen en Claude.
- **Notificaciones** (`notificacionesMcp.ts`): la campanita propia; verla (con `productos`, también qué lleva cada PDV) y marcarla leída. `sonido_mensajes`: si el Hub le suena cuando le
  llega un mensaje.
- **Tableros** (`analiticasMcp.ts`): `tablero` (Inicio, Inicio de la vendedora, Dirección, Inicio de Producción y
  Rendimiento), con los mismos números que cada uno ve en su pantalla: Ventas lo suyo, Dirección solo con esa marca,
  Rendimiento Logística y admin.
- **EOS - KPIs** (`analiticasMcp.ts`, `eos.ts`): `kpis_eos`, el bloque de Formas Shop, NoEstrés y Corporate del Inicio comercial (la gerencia, con `owner: "equipo"` por defecto)
  (estimación de 7 días, pedidos y ventas de los últimos 7 días), con los permisos de `/dashboard/eos`; y
  `kpis_eos_produccion` (`eosProduccion.ts`), el del Inicio de Producción, con los de `/dashboard/eos-produccion`.
- **Recorridos y choferes** (`recorridosMcp.ts`): `recorridos_agenda`, `recorridos_encargos`, `recorridos_pedir`,
  `recorridos_editar` (estado, juntar paradas), `recorridos_adjuntar` (fotos y archivos del encargo), `recorridos_remito`, `recorridos_destinos`, `recorridos_guardar_destino`,
  `choferes` y `chofer_camioneta`. Cada uno pide y ve lo suyo (Ventas, también lo de quien atiende); Logística organiza
  todo y carga las camionetas. Los links y códigos de la app de los choferes y la configuración de remitos quedan solo en
  pantalla (son credenciales y configuración).
- **Muestras** (`muestrasMcp.ts`, [MUESTRAS.md](MUESTRAS.md)): `muestras` (lista con filtros y cuentas), `muestra`,
  `muestra_editar` (una, o varias de una vez), `muestra_cargar` (a mano) y `muestra_viaje` (el encargo al chofer para
  retirarla o llevarla; hecho, la muestra cambia de estado). Administradores y Back office, todas; Ventas, las
  suyas; asignar la dueña, administradores y Back office; Marketing no.
- **Calendario y Darwin** (`calendarioMcp.ts`): `agendar_reunion` (como el botón de la ficha, en el calendario propio;
  no «Solo mira»), `darwin_estado` y `darwin_resumir` (administradores). Conectar Darwin y configurar el calendario
  quedan en Configuración.
- **Ficha extendida** (`fichaMcp.ts`): `compras_empresa` (cuánto compró y cuántos pedidos por año, [CLIENTES.md](CLIENTES.md)), `propietarios_anteriores` ([PROPIETARIOS_ANTERIORES.md](PROPIETARIOS_ANTERIORES.md)), `referidos`, `cargar_referido`, `grupo_empresas`, `grupo_empresas_cambiar`, `grupos_lista`,
  `grupo_razon_social`,
  `bocetos`, `boceto_preparar` (el link para hacer o repetir uno), `boceto_cambiar`, `logos`, `logo_cambiar` (también «Va sin logo»), `productos_logo_boceto`, `producto_foto` (cambiar la foto de un producto en un pedido, o volver a la original), `notas_de_producto`, `nota_de_producto`, `clonar_registro`,
  `editar_en_lote` y `archivar_registro` (administradores y managers). Intermediarios de compra (`intermediariosMcp.ts`): `intermediarios`,
  `cliente_final_negocio` y `cliente_final_pedido` ([INTERMEDIARIOS.md](INTERMEDIARIOS.md)). Subir archivos (bocetos, logos, fotos), quitar
  bocetos y logos y borrar notas quedan en pantalla.
- **Bocetos desde Claude** (`bocetosClaude.ts`, 23/12/2026): `bocetos_buscar` (por cliente, PDV, producto o archivo, entre lo que cada
  uno ve), `boceto_archivo` (vista previa y link para bajar el original; también logos y adjuntos), `boceto_mandar` (mail desde la
  casilla de quien lo pide, con el archivo adjunto) y `deposito_boceto` (la mesa). A la conversación: `usar_de_antes`.
  Un conector propio no puede dejarle un PDF adentro del chat a Claude (solo los del directorio de Claude), por eso el link: va
  firmado (`/mcp/archivo/…`), vence a las 2 horas, abre solo ese archivo y vuelve a mirar los permisos de quien lo pidió. Quien
  lo tenga mientras vale puede bajarlo. `boceto_mandar` sin `mandar: true` devuelve el borrador y no manda nada; el mismo mail no sale
  dos veces en 3 días, y queda en la actividad del pedido o negocio. Prueba: `test/bocetos-claude.test.mjs`.
- **Bocetos al cliente** (`bocetosCliente.ts`, 24/12/2026): `bocetos_cliente` (qué se puede mandar, a quién y qué contestó),
  `bocetos_cliente_mandar` (sin `mandar: true`, solo el borrador), `bocetos_cliente_respuesta` (qué dijo de cada producto) y
  `bocetos_esperando` (lo que espera respuesta). Si no hay un contacto propuesto, Claude pregunta: no lo supone.
- **Documentos completo** (`documentosMcp.ts`): además de la biblioteca, enlaces y visitas, `documento_visitantes`,
  `convertir_visitante`, `documento_editar` (nombre, categoría o quitarlo: quien lo subió o admin), `documento_enlaces` y
  `desactivar_enlace_documento` (quien lo creó o admin). Subir el PDF y la tapa quedan en pantalla.
- **Escribirle al cliente** (`tareaClienteMcp.ts`): `tarea_contactar_cliente` (en las tareas de reseñas y fotos, los links
  de Darwin, WhatsApp y mail con el mensaje sugerido, como los botones de la tarea) y `mensajes_cliente_config` (el link de
  la reseña en Google; cambiarlo, administradores). `fotos_resena_config` (`tareasAutoMcp.ts`, administradores): la tarea
  «Pedir fotos y reseña» al entregar pedidos de Formas Shop (a quién va, días, unidades, prender/apagar).
- **Vínculos de las tareas** (`tareaClienteMcp.ts`): `tarea_vinculos` (por tipo con datos, sugeridos y a quién se le escribe)
  y `tarea_vincular` (`agregar`, `quitar`, `escribir_a`). `create_task` suma el contacto del pedido salvo `sumar_contacto: false`.
- **Menú lateral** (`menuMcp.ts`): `menu_lateral` (cómo lo ve el usuario: grupos, orden y ocultas) y `menu_lateral_guardar`
  (orden u ocultos de un grupo, `volver_a_como_viene`, o `solo_iconos` para achicar la barra a los íconos). Cada uno solo el suyo y solo secciones de su perfil.
- **Prioridades** (`bandejaMcp.ts`, [PRIORIDADES.md](PRIORIDADES.md)): `bandeja` (los pendientes de cada uno por semáforo,
  con la acción recomendada), `bandeja_posponer` (mueve el vencimiento de la tarea: `manana`, `lunes` o una fecha),
  `bandeja_resolver` (completa la tarea), `bandeja_borrador` (Claude escribe el mail al cliente) y `bandeja_mandar` (lo manda desde la
  casilla de la persona, solo con su OK), `bandeja_cargar` (avisos privados que trae el Claude de cada uno de su Calendar y sus
  mails), `bandeja_descartar`, `bandeja_negocio` (seguimiento o cierre de un negocio frenado), `bandeja_whatsapp_borrador` y
  `bandeja_whatsapp_mandar` (Claude contesta el WhatsApp y sale por Darwin con su OK) y `bandeja_plata` (por cobrar, por facturar
  y pedidos de la semana). Cada uno lo suyo.
- **Apodo** (`mcp.ts`): `apodo_guardar` (el propio, como «Cómo te saludamos»; el de otro, solo administradores, como
  Configuración → Usuarios). `list_users` trae el `apodo` de cada uno.
- **Mail de ingreso** (`mcp.ts`): `usuario_mail_cambiar`, como tocar el mail en Configuración → Usuarios. Solo administradores.
- **Cambiar de empresa** (`mcp.ts`): `usuario_cambia_empresa`, la columna «Empresas» de Configuración → Usuarios. Solo administradores.
  `list_users` trae `cambia_empresa`.
- **Salud del Hub** (`saludMcp.ts`, [SALUD.md](SALUD.md)): `salud_errores` (errores del servidor, la pantalla, las tareas
  y el conector, agrupados), `salud_error_marcar` (resuelto o reabrir, con nota), `salud_chequeos` (chequeos de datos) y
  `salud_chequeo_arreglar` (solo los de arreglo seguro y solo si el usuario lo pide), `salud_humo` (la última prueba de
  humo) y `salud_base` (solidez de la base: semáforo, consultas pesadas o sin índice, tablas que crecen, tamaño y tareas
  programadas que se pisan). Solo administradores.
- **LinkedIn** (`inboundMcp.ts`, [LINKEDIN.md](LINKEDIN.md)): `linkedin_permiso` (si la persona permite que el Hub lea lo suyo; solo lo propio) y
  `linkedin_estado` (administradores: la conexión y qué contestó cada comercial).
  `linkedin_actividad`: los números por comercial. `linkedin_contacto`: cómo está la conversación con un contacto. `linkedin_sugeridas`: confirmar
  quién es cada persona. `linkedin_vincular` y `linkedin_actualizar`: administradores. Conectar Inbound Tools, solo en la pantalla.
- **Beta** (`betaMcp.ts`, [BETA.md](BETA.md)): `funciones_beta` (qué está en prueba; a los administradores, qué le falta a cada una) y
  `beta_cambiar` (sacarla o volver a ponerla: superadmins y solo si el usuario lo pide).
- **Quién está en el Hub** (`presenciaMcp.ts`, [PRESENCIA.md](PRESENCIA.md)): `quien_esta_en_el_hub`, lo mismo que las fotos de arriba a la
  derecha. Todo el equipo; los invitados de afuera, no.
- **Configuración** (`configuracionMcp.ts`): `configuracion`, solo para mirar y solo administradores (integraciones,
  Gmail, calendario, agente de facturación, remitos de Recorridos, usuarios y cuánto tiene cada uno). Cambiarla, los
  tokens, los avisos a otros sistemas (tienen secretos) e importar o exportar quedan en pantalla.
  `hubspot_solo_hub` (ver y cambiar quiénes trabajan solo en el Hub: la carga desde HubSpot no toca lo suyo), solo administradores.
- **Producción** (`produccionMcp.ts`): `produccion` (el tablero, con filtros; los listos para avanzar primero y `para_avanzar`), `produccion_editar` (estado, asignados,
  proveedor, impresor, fechas, cantidad controlada; un artículo o todos sus talles; sale a ClickUp),
  `produccion_editar_lote` (editar en lote: el mismo cambio en varios artículos o PDV, como la barra de selección de la
  tabla; asignados con sumar o sacar; devuelve cuáles no y por qué),
  `produccion_boceto` (cómo está el boceto de uno o varios artículos, aparte del estado: falta, aprobado, no lleva o va sin logo; al aprobar la
  impresión, `produccion_editar` y `produccion_editar_lote` lo piden en `boceto`; `produccion` filtra con `sin_boceto` y, los que tienen bocetos del PDV sin asignar, con `bocetos_sin_asignar`, y los PDV sin ninguno (iconito rojo), con `sin_ningun_boceto`; uno de la conversación se asigna con `cargar_usado_antes`),
  `produccion_oc` (vincular a mano una OC suelta del pedido a un producto, o sacarla),
  `produccion_avisos_boceto` (administradores: manda ya los avisos de «falta el boceto» a las comerciales),
  `produccion_avisos_nuevos` (administradores: manda ya el aviso a Producción de los pedidos listos para avanzar y el recordatorio),
  `produccion_asignar` y `produccion_asignar_guardar` (responsable automático por unidad al pasar a Listo: Producción y admin) y
  `produccion_asignar_completar` (asignar los PDV de antes que siguen sin nadie: administradores),
  `produccion_agregar_pieza` (kits desglosados), `produccion_subarticulo` (renombrar, foto o borrar un subartículo que creó Producción), `produccion_quitado_finnegans` (anular o mantener un artículo cuyo producto se sacó del pedido en Finnegans), `produccion_cantidad_finnegans` (usar o mantener la cantidad que cambió en Finnegans), `produccion_agregar_opcion` (un proveedor o impresor nuevo para la lista,
  con la réplica apagada), `produccion_opciones` (la lista de proveedores e impresores con su empresa, su uso y los que
  parecen repetidos), `produccion_combinar_opciones` (juntar repetidos en uno: Producción y admin), `produccion_de_empresa` (lo que está en un proveedor o impresor) y
  `produccion_config` (unidades y réplica a ClickUp, solo para mirar: desde el 18/12/2026 no se cambia) y `produccion_mail_impresor`
  (el mail al impresor armado, con lo que falta y el boceto y el logo de cada producto), `produccion_mail_impresor_archivo` (carga en un producto el que le falta), `produccion_mail_impresor_mandar` (lo manda desde la
  casilla del usuario, con su OK) y `produccion_traer_pedidos` (el botón «Traer pedidos nuevos»: los
  pedidos de venta nuevos de Finnegans y sus PDV, ya; una vez cada 2 minutos para todos). La editan Producción y admin,
  solo en las unidades que ya se trabajan en el CRM (todas, con la réplica apagada); Logística la mira; Ventas y
  Marketing no la tienen.
- **Cronograma y Entregas** (`cronogramaMcp.ts`): `cronograma_semana`, `cronograma_ruta`, `cronograma_accion` (mover,
  hecho, colgar, enviado, bultos, chofer, hora, expreso, nota del día, sugerencia), `notas_logistica`, `remitos_pedido`,
  `remitos_para_revisar`, `entrega_accion` (revisar remito, asignar renglón, finalizar o reabrir la entrega) y
  `entregas_proximas_avisar` (admin: manda ya el aviso de las entregas de dentro de dos días hábiles; con `solo_ver`, lo muestra sin
  avisar), `entregas_cambios_avisar` (admin: avisa ya lo que cambió en las entregas ya avisadas) y
  `entregas_colgadas_avisar` (admin, 17/12/2026: revisa ya lo colgado y manda los recordatorios que tocan). Editan
  Logística, Producción y admin; Ventas mira la semana, anota en la entrega de sus pedidos y ve sus remitos de entrega;
  Marketing no lo tiene.
- **Marcas del cliente** ([MARCAS.md](MARCAS.md), beta): `marcas_ver` (las de una empresa o lo que falta confirmar), `marcas_cambiar` (agregar, confirmar, descartar, proponer,
  renombrar o quitar), `marcas_imagen` y `logo_cambiar` con `marca_id`. La de un contacto o negocio: `marca_de_registro`; muchos juntos, `marcas_ordenar`; todo lo de una
  marca, `marcas_ver` con `marca_id` y `que`. `bocetos_buscar` y `usados_antes` dicen de qué marca es cada uno.
- **Información de las empresas** ([INFORMACION-EMPRESAS.md](INFORMACION-EMPRESAS.md), beta): `investigacion_empezar` (qué buscar y qué ya se sabe), `investigacion_guardar`, `investigacion_ver` e
  `investigacion_cambiar` (descartar, me sirvió, restaurar, aceptar una marca, anotar la tarea). La búsqueda diaria: `investigacion_hoy` (la llama la tarea
  programada de cada uno), `investigacion_diaria` (cómo viene) e `investigacion_diaria_cambiar` (prender, apagar, cuántas por día); Marketing no. Los perfiles comerciales y los administradores; cambia quien puede cambiar la empresa.
- **Hoy en el depósito** (`depositoMcp.ts`, perfil Depósito, 15/12/2026): `deposito_dia`, `deposito_chat`,
  `deposito_chat_escribir` (solo el chat interno), `deposito_controlar` y `deposito_bultos` (16/12). Depósito, Logística,
  Producción y admin. `deposito_rotulos`: los rótulos de las cajas de una entrega ([ROTULOS.md](ROTULOS.md)). `deposito_rotulador`: los de un PDV entero, con o sin fecha, y con la entrega dividida. `deposito_rotulo_cliente`: la orden de compra, los códigos y lo que pide el cliente en el rótulo, y contestar lo que pregunta el Hub ([CLIENTE-PIDE.md](CLIENTE-PIDE.md)). `deposito_rotulo_leer`: busca esos códigos en la orden adjunta y los mails, y los propone. `deposito_direccion`: completar una dirección con Google. `deposito_expresos`: los expresos de la libreta, y cargar uno nuevo. `deposito_para_verificar` y `deposito_verificar`: Logística y admin. Al Claude de alguien de
  Depósito el conector le muestra solo las suyas ([DEPOSITO.md](DEPOSITO.md)).
- **Conversación de las fichas y tareas** (`conversacionMcp.ts`): `conversacion_ficha`, `escribir_en_ficha` (con
  @menciones), `mensaje_ficha` (editar, borrar o reaccionar; solo los propios), `conversaciones` (la bandeja),
  `marcar_conversacion` (leída, no leída, seguir), `comentario_tarea` (editar o borrar los propios) y `tarea_leida`.
  Todos los perfiles, en las fichas que ven; «Solo mira» lee pero no escribe.
  Chat interno de los pedidos: `escribir_en_ficha` y `marcar_conversacion` con `interno`, y `chat_interno_pedidos`
  (los pedidos con chat interno y cuántos sin leer). Solo Producción, Logística, Depósito (por `deposito_chat`) y admin: al Claude de un comercial o de
  Back office no le llega nada de eso (las mismas rutas lo filtran).
- **De quién es una empresa**: `empresa_de_quien` busca entre todas (nombre, razón social, dominio, mail, teléfono, CUIT) y dice quién la tiene asignada. Las que no son del
  perfil de quien pregunta vienen en resumen ([PERFILES.md](PERFILES.md#de-quién-es-cada-empresa-pedido-del-30122026)).
- **Pedidos por producto**: `search_records` de pedidos con `query` «mochila» o un SKU trae los que lo llevan, con el producto en
  `productos_que_coinciden` ([PEDIDOS.md](PEDIDOS.md#buscar-por-producto-28122026)).
- **Pedidos y Facturación** (`pedidosMcp.ts`): `pedido_detalle` (productos, razón social, direcciones, archivos y el
  recuadro Facturación), `negocio_datos_para_facturar`, `facturar_pedido` (pedir, responder al agente, pedir cambios,
  urgente, aprobar, cancelar), `razon_social_pedido`, `direcciones_pedido`,
  `pedido_producto_tipo` (pasar un renglón a servicio o a producto; solo administradores),
  `pedido_tipo_cliente` (si el cliente era nuevo, recuperado o ya activo, y corregirlo: [TIPO-DE-CLIENTE.md](TIPO-DE-CLIENTE.md)),
  `pedido_np_proveedor` (el NP del proveedor: uno general y uno por producto, que le gana al general; Marketing y Depósito no lo cargan; se ve con
  `pedido_detalle` partes `np_proveedor` y en `produccion`, `cronograma_semana` y `deposito_dia`) y
  `pedido_sincronizar` («Sincronizar ahora» con Finnegans: si está pago, saldo, facturas y remito; mismo límite de 5 minutos) y
  `factura_pdf` (vuelve a buscar en Finnegans el PDF de la factura cuando no llegó). `pedidos_control_finnegans` (control
  1 a 1 contra Finnegans, solo mira) y `pedidos_control_aplicar` (enlazar o traer los elegidos), solo administradores.
  `pedidos_eliminados` y `pedido_eliminado_resolver` (los que se eliminaron en Finnegans), Producción y administradores. Mismos
  permisos que la ficha del pedido: pide facturas quien puede pedirlas en la pantalla; Marketing solo mira.
- **Secuencias** (`secuenciasMcp.ts`, 22/12/2026, [SECUENCIAS.md](SECUENCIAS.md)): `secuencias`, `secuencia_envios`, `secuencias_por_comercial`,
  `secuencia_guardar`, `secuencia_copiar`, `secuencia_borrar`, `secuencia_contactos`, `secuencia_vista_previa`, `secuencia_prueba`,
  `secuencia_programar` (mails reales a clientes: pide la versión de la vista previa aprobada), `secuencia_estado`,
  `secuencia_seguimientos`, `secuencia_seguimiento_escribir`, `secuencia_seguimiento_mandar` (mail real: mostrarlo antes),
  `secuencia_firma`, `secuencias_config` y `secuencias_guardar_config` (administradores). Comercial, Back office y admin desde
  su propia casilla; Marketing solo mira.
- **Cotizaciones de formas.shop** (`cotizacionesMcp.ts`, 23/12/2026, [STP-API.md](STP-API.md)): `cotizaciones_shop` (las de un
  negocio, o las que esperan uno), `cotizacion_shop_vincular` (ponerla en un negocio, sacarla o descartarla), `cotizacion_shop_sugerencias` (qué empresa y qué negocios
  abiertos pueden ser los suyos), `cotizacion_shop_crear_negocio` (si hay uno parecido, no crea: lo muestra),
  `cotizacion_shop_monto` (qué opciones son el monto del negocio), `negocio_productos_cotizados` (qué se cotizó y qué se vendió),
  `negocio_producto_vendido` (contestarlo cuando el pedido no alcanza) y, para
  administradores, `stp_config`, `stp_pruebas` (lo que mandó la tienda con la clave de prueba), `stp_rechazos` (lo que no se aceptó con la de verdad y por qué), `stp_clave_activa` y `stp_mail_persona`. Crear una clave se hace solo en la pantalla, porque
  se muestra una única vez.
- **Charla semanal con la IA** (`charlasMcp.ts`, [CHARLAS.md](CHARLAS.md)): `charlas`, `charla` (agenda, transcripción,
  resumen y propuestas), `charla_rearmar_agenda`, `charla_propuesta` (aprobar con correcciones o descartar),
  `charla_aprobar_todas`, `charla_modo` (con validación o automático), `charla_temas` (sacar o agregar temas),
  `charla_mail` (borrador de un tema; manda solo con `mandar`) `charlas_equipo` y
  `charla_recordar` (administradores: quién la hizo y recordatorio) y `charlas_config` (administradores). Cada una lo suyo; el back office, también lo de quienes
  atiende. La charla de voz en sí queda en la pantalla (necesita el micrófono).
- **EOS** (`eosMcp.ts`, 31/12/2026, [EOS.md](EOS.md)): `eos` (los equipos en los que participás, o todo lo de uno), `eos_reuniones`,
  `eos_roles` (los cuatro roles de la reunión, quién hizo qué hasta ahora) y `eos_rol_cambiar` (a mano o sorteando de nuevo),
  `eos_numero_guardar`, `eos_numeros_automaticos`, `eos_valor_cargar`, `eos_roca_guardar`, `eos_hito_marcar`, `eos_asunto_guardar`,
  `eos_todo_guardar`, `eos_uno_a_uno_guardar`, `eos_titular_guardar`, `eos_reunion_manejar` (empezar, pasar de parte, pausar, asistencia,
  terminar), `eos_repaso` (lo que propone Claude y, si se pide, lo que se habló), `eos_repaso_decidir`, `eos_grabacion_manejar` (pausar,
  repasar de nuevo, borrar), `eos_nota_poner` y, para superadmins, `eos_equipos`, `eos_equipo_guardar` y `eos_logo_guardar`. Lo ve y lo maneja solo quien
  participa del equipo, sea administrador o no; las notas de una reunión no salen hasta que cargaron todos, y el repaso lo ven
  los que estuvieron. Empezar a grabar queda en la pantalla (usa el micrófono de esa compu). Lo de cada uno: `eos_mio` (qué le falta para la
  próxima reunión, sus to-dos, rocas, números y uno a uno), `eos_recordatorio` (pasar un to-do o un hito propio a sus Tareas, o sacarlo),
  `eos_uno_horarios` (ratos libres de los dos) y `eos_uno_agendar` (manda la invitación, solo con el horario elegido por la persona).
  Vínculos: las de guardar reciben `vinculos` al anotar; `eos_vincular` (a algo ya anotado: una ficha, un documento, un link o un archivo),
  `eos_vinculo_cambiar` (renombrar o sacar), `eos_de_una_ficha` (qué hay abierto en EOS sobre un registro) y `eos_numero_detalle` (qué hay detrás
  de un número del tablero). De una ficha fuera del perfil sale solo el nombre. Lo que cambia poco: `eos_fijo` (Responsables, la Visión y The
  Formas Way de un equipo), `eos_responsables_guardar` (funciones, personas y flechas, todo junto), `eos_vision_guardar`, `eos_meta_guardar` (el plan
  del año), `eos_proceso_guardar` y `eos_inicio_numeros` (qué números ve cada uno en su Inicio). El trimestre: `eos_trimestre` (el informe, las rocas a
  cerrar y las que siguen) y `eos_roca_cerrar` (hecha o no, y si pasa, se achica o se baja).
- **No conformidades** (`noConformidadesMcp.ts`, [NO-CONFORMIDADES.md](NO-CONFORMIDADES.md)): `no_conformidades` (la lista,
  con filtros), `no_conformidad` (completa, con productos, archivos e historial), `no_conformidad_articulos` (los productos
  del pedido para elegir los afectados), `no_conformidad_cargar`, `no_conformidad_editar`, `no_conformidad_tomar` («La tomo»), `no_conformidad_nota` (bitácora), `no_conformidad_parecidas`, `no_conformidades_alertas` (por producto), `no_conformidades_numeros` y `no_conformidades_avisos` (quién
  recibe los avisos; administradores). Los mismos permisos que la
  pantalla (docs/PERFILES.md); Marketing no las tiene. Los archivos (fotos, videos) se suben desde la pantalla: el conector
  no recibe archivos.
- **Vistas de las listas** (`vistasMcp.ts`, pedido de Rodrigo del 10/12/2026): `vistas` (las pestañas de Contactos,
  Empresas, Negocios, Pedidos o Producción: «Todos», «Míos» y las vistas guardadas, con su configuración y link) y
  `vista_guardar`, con el mismo modelo que «Guardar» en la pantalla: en una vista guardada la cambia (quien la creó o un
  administrador); en «Todos» o «Míos» guarda cómo se abre esa pestaña para quien guarda (o la vuelve a como viene); sin
  `vista` y con `nombre`, crea una vista nueva. Mismos perfiles que la pantalla. Borrar una vista queda en la pantalla.

## Todo el Hub desde Claude (regla del 04/12/2026)

Pedido de Rodrigo: todo lo que se hace en el Hub tiene que poder hacerse también desde Claude, con los mismos permisos de
perfil y las mismas validaciones que la pantalla. **Cada PR de una función nueva suma sus herramientas al conector, o
explica en el PR por qué no aplica.** Quedan solo en la pantalla, a propósito: importar y exportar
listas, borrar (desde Claude se archiva), y tokens, conexiones y credenciales de integraciones.

Cómo se suma una herramienta (`src/worker/mcpPuente.ts`):

- El MCP **no** pasa por los middlewares de `api.ts` (Ventas sin Producción ni Entregas, Marketing sin operaciones, la
  ficha solo si el registro es visible, «Ver como»). Una herramienta que llama directo a las funciones tiene que repetir
  esos controles a mano.
- Por eso, lo nuevo usa `llamarApi(env, ctx, exec, 'GET', '/ruta', { query, body })`: llama a la **misma ruta** que la
  pantalla, como el usuario del token (con origen «mcp»), y hereda todos los controles. Los errores salen con el mismo
  texto que en el Hub.
- Cada módulo va en su archivo (`notificacionesMcp.ts`, `produccionMcp.ts`, `documentosMcp.ts`…) y se suma con una
  línea en `TOOLS` de `mcp.ts`. Las que no cambian nada llevan `readOnly: true` («Solo mira» puede usarlas).
- En lo comercial (contactos, empresas, negocios, pedidos, tareas) sigue valiendo `soloLoSuyo`: desde Claude cada uno
  cambia lo suyo.
- `create_record`, `update_record` y `associate_records` también pasan por las rutas de la pantalla (04/12/2026), así
  replican lo mismo: el estado del pedido sale a ClickUp, el total y el estado del pedido mueven el monto del negocio,
  el N° de PDV vincula negocio y pedido, un pedido va en un solo negocio y la empresa del negocio queda en sus pedidos.
- Prueba: `test/conector.test.mjs` (un perfil sin permiso recibe el mismo «no» que en la pantalla).
- Plan de lo que falta, módulo por módulo: Producción, Entregas y Cronograma, Recorridos, Analíticas, la conversación
  de las fichas, el lado de las personas en Facturación, Documentos completo y Configuración (solo mirar).

## Una sola vez, el administrador

1. **En Claude** (plan de equipo): Configuración de la organización → Conectores → agregar «Formas Hub» con
   `https://<crm>/mcp`. Así a cada uno le aparece y solo toca «Conectar».
2. **En Cloudflare Access** (mientras siga delante del CRM): sumar `/.well-known/*` a las rutas **sin** Access (Bypass),
   junto con `/mcp*`, que ya está. Claude lee ahí cómo pedir permiso. `/conectar/*` **sigue con Access** (es la página
   de «Permitir», donde la persona tiene que estar con su sesión).

## Cómo está hecho (`src/worker/conectar.ts`)

OAuth 2.1 como lo piden los conectores remotos de Claude:

- `/mcp` sin token (o con uno vencido) contesta 401 con `WWW-Authenticate: Bearer resource_metadata=…`.
- `/.well-known/oauth-protected-resource` (RFC 9728) y `/.well-known/oauth-authorization-server` (RFC 8414).
- `/mcp/oauth/register` (RFC 7591): Claude se registra solo. Solo se aceptan direcciones de vuelta de Claude
  (`claude.ai`, `claude.com`) o de la propia computadora (Claude Desktop y Claude Code).
- `/conectar/autorizar`: la página «Permitir» (pide el login de siempre). Entrega un código de 10 minutos, de un solo
  uso, con PKCE S256.
- `/mcp/oauth/token`: el código por un token del CRM (`api_tokens`, tipo `mcp`, 30 días) y uno para renovarlo (180 días,
  se renuevan los dos cada vez). `/mcp/oauth/revoke` para revocar.
- Desconectar desde el CRM: `DELETE /api/claude/conexiones/:id` (solo las propias).
- Tablas: `oauth_clientes`, `oauth_codigos` y columnas nuevas en `api_tokens` (migración 0046).
- `wrangler.jsonc`: `/conectar/*` y `/.well-known/*` van primero al Worker (si no, se sirve la pantalla del CRM).
- Los links con token (`/mcp/fcrm_…`, Configuración → Integraciones) siguen andando para Cowork y scripts.
- Prueba: `test/claude.test.mjs`.
