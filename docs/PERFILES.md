# Perfiles: qué ve cada uno

Cada usuario tiene uno o más **perfiles** (su área; el primero es el principal) y un **permiso** (qué puede hacer con lo que
ve). Se eligen en Configuración → Usuarios.

| Perfil | Qué ve |
|---|---|
| Admin | Todo, incluida Configuración. Va solo. |
| Comercial (Ventas) | Lo suyo; se puede ampliar a todo o a personas elegidas con [Qué ve](#qué-ve-back-office-y-varios-perfiles-pedidos-de-rodrigo-del-20112026) (solo para ver). |
| Back office | Lo mismo, y lo de las personas que atiende lo ve **y lo edita**: les asigna, carga a su nombre y pide encargos por ellas. |
| Producción | Lo suyo: pedidos, Producción, Entregas y Cronograma (ver abajo). Edita Producción. |
| Logística | Producción, Entregas, Recorridos y Cronograma (ver abajo; sin la pantalla Pedidos desde el 10/12/2026). Revisa remitos y cierra entregas. |
| Depósito | Solo «Hoy en el depósito» (lo que sale y entra, sin montos) y el chat interno de esos pedidos con Producción y Logística. Al imprimir completa la orden de compra y los códigos del cliente, anota lo que pide siempre, contesta lo que pregunta el Hub y busca los códigos en la orden adjunta y los mails, sin ver los mails ([CLIENTE-PIDE.md](CLIENTE-PIDE.md)). Imprime los rótulos de las cajas de las entregas, que llevan la dirección, también desde el Rotulador (`/rotulador/`), donde elige cualquier PDV y puede sumar un expreso a la libreta ([ROTULOS.md](ROTULOS.md)). Entra con código de 8 números ([DEPOSITO.md](DEPOSITO.md)). Va solo. |
| Marketing | Contactos, empresas y negocios de todos, Documentos y Consultas por WhatsApp; sin pedidos ni operaciones ([ver abajo](#perfil-marketing-pedido-de-rodrigo-del-01122026)). Va solo. |

Permisos (para los que no son Admin): **Edita** crea y edita, y borra los negocios y pedidos que creó él mismo
([ver abajo](#borrar-lo-que-uno-creó-pedido-de-rodrigo-del-18122026)); **Edita y borra** además borra y restaura cualquier
registro; **Solo mira** no cambia nada. Un mail de afuera de Formas (un invitado) solo puede tener **Solo mira**
([LOGIN.md](LOGIN.md#quién-entra)).

**Solo para mirar en la pantalla:** con el permiso «Solo mira», o cuando un superadmin usa «Ver como», el servidor rechaza
cualquier cambio. La pantalla lo esconde en vez de dejarlo tocar:
- la barra de selección queda en «Solo para mirar»;
- no hay edición en la celda de las listas;
- en la ficha no aparecen «Cambiar nombre», «Combinar», «Clonar», «Borrar» ni «Restaurar»;
- Producción queda en solo lectura.

(`soloMira` en `web/src/lib.tsx`.)

**Secuencias** (22/12/2026, [SECUENCIAS.md](SECUENCIAS.md#quién)): Comercial, Back office y Admin mandan desde su propia casilla a
los contactos que pueden editar; Marketing las mira. Están en el menú, en Marketing → Secuencias. Cada uno ve los resultados de las secuencias que puede ver. El mail de seguimiento a los interesados lo manda solo quien mandó la secuencia. Las prende y habilita a cada persona un administrador.

## De quién es cada empresa (pedido del 30/12/2026)

En Empresas, todos los usuarios de Formas ven **siempre el listado completo y quién tiene asignada cada una** («Sin asignar» si nadie), para saber
enseguida a quién le corresponde una consulta. Vale en la lista, el tablero, el buscador de arriba, el celular y Claude.

- **Las que no son de su perfil van en resumen**: nombre, dominio, razón social, marcas, CUIT, rubro, ubicación, grupo, unidad, relación, estado del cliente,
  última compra y de quién es (`src/empresaResumen.ts`). Ni montos ni cuántos pedidos hizo, ni saldos, ni teléfonos o mails, ni actividad. El servidor no manda el resto; en
  la lista esas columnas llevan un candado, y filtrar por ellas no trae empresas en resumen. No se seleccionan ni se editan.
- **Actividad e historial**: entre las comerciales, los ve enteros solo quien la tiene asignada. Si una comercial tiene un negocio o un contacto propio en
  la empresa de otra, abre la ficha y ve lo que hizo ella y lo de sus registros; no los cambios, la conversación ni «Información».
- **Sin asignar**: la ven entera todas las comerciales, para poder tomarla. Ser del mismo grupo o haberla tenido antes no da permiso.
- **Igual que siempre**: administradores, gerencia, Marketing, Back office (lo de quienes atiende) y «Qué ve». Producción y Logística siguen viendo enteros
  a los proveedores e impresores.
- **Quedan afuera**: Depósito (no tiene Empresas), los invitados de otro dominio y el Hub de Soutex.
- La lista sigue abriendo en «Míos»; avisa que hay más y lleva a «Todos», que trae todas las relaciones. Al buscar en una vista con filtros, dice cuántas
  coinciden afuera.
- Elegir una empresa para asociarla, exportar, los reportes y los cambios en lote siguen con la regla de cada perfil.
- **Claude**: `empresa_de_quien`; `search_records` y `get_record` dicen `asignada_a` y marcan `solo_resumen`.

Reglas en `src/worker/alcance.ts` (`veListadoEmpresas`, `sinHistorial`). Pruebas: `test/empresas-de-quien.test.mjs` y
`test/pantalla-empresas-de-quien.test.mjs`.

## Perfil Ventas (pedido de Rodrigo del 12/11/2026)

Una vendedora (perfil Comercial que no es administradora) ve:

- **Contactos, empresas, negocios y pedidos**:
  - lo suyo (es la propietaria);
  - lo que no tiene propietario, para poder tomarlo (leads de Darwin, LinkedIn, formularios); al ponerse como
    propietaria, queda suyo;
  - lo asociado a lo suyo: la empresa y los contactos de sus negocios, los contactos de sus empresas, los pedidos de sus
    negocios.
  - Un negocio de otra vendedora **no** se ve nunca, aunque sea de una empresa que ella ve: en la ficha de esa empresa
    aparecen solo sus negocios.
  - Encima de esto siguen valiendo los pipelines por equipo (Configuración → Pipelines → Quién lo ve).
  - **Propietarios anteriores** (17/12/2026, [PROPIETARIOS_ANTERIORES.md](PROPIETARIOS_ANTERIORES.md)): haber tenido un
    contacto o empresa antes no da permiso para verlo; la propiedad se ve en lo que ya ve y nadie la edita.
- **Tareas, actividad y conversaciones**: las suyas y las de los registros que ve (aunque las haya cargado otra persona), menos el
  historial de las empresas asignadas a otra ([De quién es cada empresa](#de-quién-es-cada-empresa-pedido-del-30122026)).
  En la ficha de una empresa no se suma la actividad de los negocios que no son suyos. Los **mails**, no: ver
  [Mails según permisos](#mails-según-permisos-pedido-de-rodrigo-del-09122026).
- **Saldo y deuda del cliente** (Finnegans), en la empresa y en el pedido.
- **Remitos de sus pedidos**: la tarjeta «Entrega» del pedido (qué se entregó y qué falta) y cada remito para ver o
  descargar, para mandárselo al cliente si tiene una duda. Cargarlos, revisarlos, asignarlos y cerrar la entrega es de
  Logística.
- **Inicio**: sus números; no el ranking «Ganado por vendedora» ni los números de otras.
- **Listas** (pedido de Rodrigo del 30/11/2026): en Negocios, Pedidos, Contactos y Empresas la primera pestaña es **«Míos»**
  y la segunda **«Todos»**; después, sus vistas guardadas, que agrega con los filtros que quiera y ordena arrastrándolas
  como siempre. Vale para todo el lado comercial (Comercial y Back office). A quien ya tenía un orden guardado con «Todos»
  antes se le intercambiaron las dos (migración `0108_mios_primero.sql`); sus vistas quedaron donde estaban.
- **Guardar una vista** (pedido de Rodrigo del 10/12/2026, todos los perfiles en las listas que tienen): «Guardar» guarda
  la pestaña en la que se está parado. En «Todos» o «Míos», cada uno guarda cómo se le abren a él (no se comparte ni crea
  una vista; tabla `view_defaults`); en una vista guardada, la cambia quien la creó o un administrador. Crear una vista
  nueva es «Guardar como nueva» o «+ Agregar vista». Lo mismo por Claude (`vistas`, `vista_guardar`).
- **Cronograma** (pedido de Rodrigo del 30/11/2026, [CRONOGRAMA.md](CRONOGRAMA.md#las-vendedoras-perfil-ventas)): lo mira.
  Sus entregas y sus encargos (y los de las personas que ve o atiende como back office) con todo el detalle; lo de los demás
  dice solo qué se hace, quién va y la zona. Sin la Ruta del día; no edita.
- **Recorridos** ([RECORRIDOS.md](RECORRIDOS.md)): carga sus encargos y ve los suyos. En los próximos días ve a qué
  proveedores e impresores va el recorrido; lo de clientes que no son suyos dice solo «Un cliente» y la localidad.
- **Charla semanal con la IA** (08/12/2026, [CHARLAS.md](CHARLAS.md)): hace la suya y aprueba o descarta lo que propone la
  IA; el back office ve y revisa también las de quienes atiende. La configuración y «Las de todas», los administradores.
  Quien está en «Resumen por mail» de una unidad (cualquier perfil) recibe el resumen de cada charla y puede abrirla para
  mirarla, sin aprobar nada (17/12/2026).

No ve ni hace:

- La pantalla **Producción** ni la pantalla **Entregas** (la bandeja de Logística). De sus pedidos sí ve quién los tiene en
  Producción, el estado de cada producto y la fecha real, en la lista de Pedidos y en la ficha (pedido de Rodrigo del
  17/11/2026, [PEDIDOS.md](PEDIDOS.md#los-productos-de-cada-pedido-en-la-lista)).
- **Importar** ni **exportar** listas (cuida la base de clientes; si necesita una lista, se la baja un administrador).
- Abrir lo de otra vendedora. Las empresas, en resumen ([De quién es cada empresa](#de-quién-es-cada-empresa-pedido-del-30122026)). Si busca un
  **contacto** que ya existe, el buscador le muestra
  «Ya existe · es de Fulana» (solo el nombre y de quién es) para que no los cargue de nuevo; abrirlos le dice de quién es y
  que se lo pida a un administrador. Si intenta crear uno con el mismo mail o dominio, el aviso también dice de quién es.

Lo que crea queda a su nombre (también si lo crea con Claude).

## Qué ve, Back office y varios perfiles (pedidos de Rodrigo del 20/11/2026)

Primero: «que se pueda elegir qué ve cada usuario: solo lo suyo, lo de todos o elegir de qué usuarios; Carmen debería
poder ver lo suyo, lo de Mili y lo de Sonia». Después: «lo que quiero es que Carmen pueda ver y editar lo suyo, lo de Mili
y lo de Sonia, y asignarles ventas o pedir en nombre de ellas, ya que es su back office. Hacer un perfil de back office y
poder tener más de un perfil: Carmen tendría back office y ventas. Y elegir lo de quiénes puede ver además de lo suyo,
por usuario».

Cómo lo resuelven los CRM grandes, y qué tomamos:

- **HubSpot**: ver y editar por separado (todo, lo del equipo o lo suyo). Acá: «Qué ve» y «Qué edita» en la misma ventana.
- **Salesforce y Zoho**: la base es lo suyo y las **reglas para compartir** suman acceso, de solo lectura o editable («lo de
  tal persona lo ve también tal otra»). Acá, por usuario: sin Back office es de solo lectura; con Back office, editable.
- **Pipedrive / Salesforce**: un usuario con varios roles o grupos. Acá, varios perfiles.

### Varios perfiles

En la columna **Perfiles**, una lista como la de Equipos: el primero es el **principal** (con ese arranca el Hub y elige la
versión celular). Admin va solo (elegirlo saca los demás). Los perfiles son de dos lados: **comercial** (Comercial y Back
office) y **operaciones** (Producción y Logística). Comercial + Back office (Carmen) es lo de siempre de Ventas más lo de
las personas que atiende. Quien tiene perfiles de los dos lados (por ejemplo, Comercial y Producción) tiene las pantallas de
los dos y ve la suma: todos los pedidos (por Producción) y sus negocios (por Comercial); los negocios de otras, no.

Columna `users.perfiles` (JSON, el primero el principal). `profile` queda por compatibilidad y por su CHECK de la base, que
no conoce Back office: guarda el principal, con Back office como `comercial` (su mismo lado). En el código, `perfilesDe`,
`tienePerfil`, `ladoComercial` y `ladoOperaciones` (`alcance.ts`) y `conPerfilSql` para las consultas. Las reglas que
cierran pantallas (`esVentas`, `esOperaciones`) valen para quien tiene un solo lado.

### Qué ve (ventana «Qué ve y edita», perfiles Comercial y Back office)

| Opción | Qué ve |
|---|---|
| **Lo suyo** (lo de siempre) | Lo que tiene a su nombre, lo sin propietario y lo asociado a eso. |
| **Lo de todos** | Todos los contactos, empresas, negocios y pedidos, con sus tareas (lo de los demás, sin editarlo). |
| **Personas elegidas** (de a una) | Suma lo de esas personas: sus registros, lo asociado a ellos y sus tareas. |

Sin el perfil Back office, lo de las personas elegidas es **solo para ver**: la ficha dice «Solo para ver · es de Fulana» y
cambiarlo rebota. Ya no está la opción «Lo de su equipo» de la primera versión: se elige por usuario.

### Back office

Con el perfil **Back office**, las personas elegidas son las que atiende (en la ventana: «Back office de estas personas»).
Lo de ellas lo trata como suyo:

- **Ve y edita** sus contactos, empresas, negocios y pedidos (la ficha no dice «Solo para ver»).
- **Asigna**: como propietario puede ponerse a ella o a cualquiera de las personas que atiende (el desplegable de
  propietario solo ofrece esas); pasárselo a otra persona sigue siendo de un administrador.
- **Carga a su nombre**: crea empresas, contactos, negocios y pedidos con una de ellas de propietaria. Una vendedora sin
  back office crea solo a su nombre (antes la API no lo controlaba al crear).
- **Pide en su nombre** en Recorridos: «Lo pide» al cargar un encargo. Queda como si lo hubiera pedido ella (lo ve en sus
  encargos y le llega el aviso); el back office lo ve y lo cambia. Logística puede cargar a nombre de cualquiera.
- **Inicio**: elige «Mis números» o «Los de Mili», etc.
- **Claude**: lo mismo (`list_users` dice a quiénes atiende).

Carmen Donoso arranca con Comercial + Back office de Mili Formosa y Sonia Andersen (migración `0106_que_ve.sql`).

### Con el equipo

- **Gerencia** (en la misma ventana): la gerenta de un equipo ve y edita todo lo del equipo y lo asigna a cualquiera del
  equipo. Las personas del equipo que gerencia aparecen marcadas «Por la gerencia».
- **Pipelines que ve** siguen encima: un negocio de un pipeline que no ve no aparece aunque vea (o atienda) a su dueña. Si
  elegís a alguien que trabaja en un pipeline que ella no ve, la ventana avisa y ofrece **Sumar esos pipelines** al guardar.

Se controla en el servidor (`src/worker/alcance.ts`: `vistos` para ver, `propios` para editar y asignar, `atiende`,
`esSuyo`, `esDeSuEquipo`), así vale igual para la pantalla, la API y Claude. Columnas `users.ve` ('suyo' o 'todos'),
`users.ve_usuarios` (JSON con ids) y `users.perfiles`. Prueba: `test/que-ve.test.mjs`.

### Pendiente

- En la versión celular de Recorridos todavía no está «Lo pide» (sí en la de escritorio).

### La tabla de Usuarios (misma fecha: «quedó raro, desfasado»)

La tabla desbordaba la pantalla y se corría toda la página de costado (el título quedaba «…guración»), y la columna de
pipelines tenía dos renglones, así que los desplegables de una fila no quedaban a la misma altura. Ahora: el usuario lleva
nombre y mail juntos y queda fijo a la izquierda; las columnas tienen ancho fijo (los textos largos se cortan con «…» y se
leen enteros al pasar el mouse) y entran en una pantalla de notebook; si no entran, se desplaza solo la tabla. Los
desplegables de varias opciones (`MultiPick`) flotan como los del DS, así no los corta la tabla. «Según sus equipos» y
«volver a según sus equipos» de los pipelines están dentro de su desplegable («· a mano» cuando están elegidos a mano), y
para Producción y Logística dice «No ven negocios». La Gerencia pasó a la ventana «Qué ve y edita». La columna Perfiles admite
varios («Comercial + Back office»).

**Qué puede cambiar** (revisión de la versión celular, 18/11/2026; `soloLoSuyoVentas` en `api.ts`): solo lo suyo o lo que no
tiene propietario (para tomarlo), y como propietario se pone solo a sí misma (o lo deja sin); el back office, también lo de
las personas que atiende, y se lo puede asignar a ellas. Que vea una empresa ajena
porque está asociada a lo suyo no la habilita a editarla ni a quedársela. Un contacto nuevo con el mail de una empresa de
otra vendedora queda sin empresa (antes se asociaba solo y la empresa le quedaba a la vista y a mano). Es la misma regla
que ya tenía Claude para todos. Prueba: `test/ventas-lo-suyo.test.mjs`.

## Cotizaciones de formas.shop (23/12/2026, [STP-API.md](STP-API.md))

| Quién | Qué ve | Qué puede hacer |
|---|---|---|
| Admin | Las de cualquier negocio, las sin negocio de todos y la conexión con la tienda | Ponerlas en un negocio o crearlo, sacarlas, descartarlas, elegir qué opciones son el monto, crear y apagar claves, ver los envíos de prueba, decir de quién es un mail |
| Comercial y Back office | Las de los negocios que ve; sin negocio, las suyas y las de quienes atiende | Ponerlas en un negocio suyo o crearlo, sacarlas, descartarlas o elegir qué opciones son el monto |
| Marketing y «Solo mira» | Las de los negocios que ve | Mirar |
| Producción, Logística y Depósito | No | No |

Las sin negocio están en el Inicio y en Negocios. De una empresa ajena que se llama igual, al crear el negocio se ve solo el nombre y
de quién es, como en el listado de Empresas.

Los productos cotizados se ven con el negocio (tarjeta, ficha, vista previa y celular), con los mismos permisos. Si se vendieron o
no cuando el pedido no alcanza para saberlo, lo contestan un administrador y la comercial (o quien la atiende) en un negocio suyo.

El PDF lo abre quien ve el negocio; sin negocio, su comercial y los administradores. En la tienda, cada comercial elige entre
sus propios negocios: ni la gerencia ni el back office ven ahí los de otros (en el Hub, sí).

## LinkedIn (28/12/2026, [LINKEDIN.md](LINKEDIN.md))

| Quién | Qué ve | Qué puede hacer |
|---|---|---|
| Admin | La actividad de quienes lo permiten, qué contestó cada comercial y la conexión con Inbound Tools | Conectar, probar y desconectar; leer lo que falta; decir quién es cada persona; permitir lo propio |
| Comercial y Back office | Su propia actividad, su permiso y sus conversaciones sin vincular | Permitir o no que el Hub lea lo suyo; confirmar si una persona es un contacto suyo |
| Los demás perfiles | No | No |

El permiso lo da cada persona. Ni un administrador lo cambia por otra. El resumen del día y la tarjeta de LinkedIn los ve quien ve el contacto.

## Mails según permisos (pedido de Rodrigo del 09/12/2026)

«Cada uno debería ver los mails según su permiso: si Martín le manda un mail a un cliente de Andrea, Andrea no debería poder
ver en la actividad ese mail, a menos que Andrea tenga permisos para ver cosas de Martín».

Un mail (los que trae la sincronización de Gmail, los importados de HubSpot y los cargados a mano) no se ve por estar en un
registro que se ve. Se ve si:

- es **suyo**: lo trajo su casilla o lo cargó ella;
- ella **está en el mail**: lo manda, está en Para o en Copia, o el mismo mail llegó también a su casilla (copia oculta, una
  lista del equipo: la sincronización lo anota en `meta.casillas`);
- es de una persona **cuyo trabajo ve**: «Qué ve» → personas elegidas (también solo para ver), Back office o Gerencia del
  equipo; o un mail en el que esa persona está.

| Quién | Qué mails ve |
|---|---|
| Admin, y Comercial con «Lo de todos» | Todos |
| Comercial y Back office | Los suyos, los que la incluyen y los de las personas que ve, atiende o gerencia |
| Producción, Logística y Marketing | Los suyos y los que los incluyen |

- **Sin dueño** (un mail viejo de HubSpot sin propietario): como antes, lo ve quien ve el registro. No es de nadie del
  equipo, así que no hay de quién esconderlo.
- Vale en la actividad de las fichas (y en la cuenta de la pestaña Mails), la conversación del registro, el detalle de la
  actividad (`GET /api/activities/:id`, que también impide editarla o borrarla) y en Claude (`get_record`,
  `preparar_reunion`, `get_activity`, `get_task` y `resumen_reunion`, que antes no controlaban nada de esto).
- Las fechas de «Último contacto» de las listas siguen contando todos los mails (son una fecha, no el mail).
- Se controla en `src/worker/alcance.ts` (`mailVisibleSql`, encima de `actividadVisibleSql`). Prueba: `test/mails-permisos.test.mjs`.

## Perfil Producción (pedido de Rodrigo del 13/11/2026)

Producción trabaja con los pedidos, no con la parte comercial:

- **Pedidos**: todos. **Producción**, **Entregas** y **Cronograma**, como siempre.
- **Negocios**: ninguno (no los ve, no los busca, no los crea).
- **Empresas** (desde el 17/12/2026): está en el menú. Ve todas con quién las tiene, en resumen ([De quién es cada empresa](#de-quién-es-cada-empresa-pedido-del-30122026)); enteras, y en los reportes, solo
  los **proveedores e impresores**: «Relación» con Proveedor o Impresor, aunque la empresa también
  sea cliente. No crea ni importa empresas desde ahí (un proveedor o impresor nuevo se agrega en
  Producción con «+ Agregar»). El cliente de un pedido lo sigue abriendo desde el pedido.
- **Contactos**: no tiene su lista en el menú. Abre los de los proveedores e impresores y los que están **en algún
  pedido** (el cliente y sus contactos). En la ficha del cliente no aparecen sus negocios.
- **Inicio**: sus tareas, sin los números de ventas. **Crear**: solo pedidos.
- **Tareas, actividad y conversaciones**: las suyas y las de lo que ve.
- **Boceto de cada producto** (23/12/2026): lo marcan Producción y los administradores. Logística lo ve en Producción sin
  cambiarlo, y Ventas en los productos de sus pedidos, cuando falta o está para aprobar.
- **«Va sin logo»** (28/12/2026): lo ve quien ve el pedido, Producción o Depósito. Lo marca y lo saca quien puede cambiar el logo de ese
  pedido; desde la pantalla de Producción, el perfil Producción y los administradores. «Solo mira» y Depósito, no. Desde Claude, igual.
- **Beneficios al personal** (29/12/2026, [BENEFICIOS.md](BENEFICIOS.md)): la marca la ve quien ve el pedido, Producción o Depósito. Lo ponen y lo
  sacan, y manejan la lista de personas, los administradores y Back office; la pestaña de Configuración es de administradores.
- **Tipo de cliente** (31/12/2026, [TIPO-DE-CLIENTE.md](TIPO-DE-CLIENTE.md)): lo ve quien ve el pedido. Lo corrige quien lo puede cambiar (la
  comercial, su Back office y los administradores); Producción, Logística, Depósito, Marketing y «Solo mira», no. Desde Claude, igual.
- **Iconito de bocetos** (28/12/2026): lo ven en Producción los que ya la ven (Producción, Logística y administradores). Asignar un boceto desde ahí
  usa los permisos de siempre: quien puede cambiar los bocetos del pedido; «Solo mira» no.
- **OC vinculada a mano a un producto** (24/12/2026): la eligen y la sacan Producción y los administradores. La ven los mismos que ya
  ven las OC en Producción, en Pedidos y en el pedido.

Se controla en el mismo lugar que Ventas (`src/worker/alcance.ts`, `esProduccion`), también con Claude.

### Dónde se controla

Todo en el servidor, en `src/worker/alcance.ts`, así vale igual para la pantalla, la API, **Claude por MCP** y lo que
venga después:

- las búsquedas, listas, tableros y «Seleccionar los N» (`buildWhere` en `records.ts`);
- cualquier ruta de un registro (`/api/records/<tipo>/<id>/…`: ficha, historial, actividad, conversación, archivos,
  bocetos, productos, datos para facturar, cambios, clonar, combinar, restaurar), las asociaciones, las acciones masivas y
  las actividades (`api.ts`);
- la bandeja de conversaciones, la cola de tareas y la línea de tiempo;
- con Claude: las herramientas reciben solo ids que la vendedora ve; el alta inteligente (`upsert_bundle`) no está, porque
  completa registros existentes de cualquiera (se busca con `search_records` y se crea con `create_record`);
- la API compatible con HubSpot (la de los tableros) no acepta tokens de una vendedora.

La pantalla solo esconde lo que no va a poder abrir (menú, botones, tarjetas). Para revisar cómo lo ve una vendedora, un
superadmin usa «Ver como» (Configuración → Usuarios, el ojito).

Pruebas: `test/ventas.test.mjs`.

## Perfil Logística (pedido de Rodrigo del 16/11/2026)

Logística trabaja con lo de operaciones: **Producción**, **Entregas**, **Recorridos** y **Cronograma** (los pedidos, desde ahí). Para
el resto vale lo mismo que en el perfil Producción: pedidos, todos; negocios, ninguno; Empresas en el menú, enteras solo los proveedores
e impresores (las demás, en resumen); contactos, sin su lista, y solo los de proveedores e impresores y los que están en algún pedido; Inicio con sus tareas, sin los
números de ventas; crear, solo pedidos. Lo que edita no cambia: revisa los remitos y cierra las entregas, arma el
cronograma y la ruta del día y organiza los encargos de Recorridos. La pantalla Producción la mira (la edita Producción).
En la barra lateral tiene además **Choferes** (el código de cada chofer para su app; pedido de Rodrigo del 16/11/2026),
que solo aparece en el perfil Logística: los administradores lo tienen en Entregas → Choferes.

Se controla en el mismo lugar (`src/worker/alcance.ts`, `esOperaciones`: Producción o Logística), también con Claude.
Prueba: `test/ventas.test.mjs`.

**Sin la pantalla Pedidos** (pedido de Rodrigo del 10/12/2026: «no necesitan ver pedidos si ya ven producción»;
`soloLogistica` en `alcance.ts` y `lib.tsx`). Quien tiene Logística sin Producción no ve **Pedidos** en el menú (ni en el
menú del celular) y `/orders` lo lleva al Cronograma. En la API y con Claude no tiene la lista: `GET /records/order` y
`search_records` de pedidos solo buscan uno puntual (hasta 10 resultados, sin filtros ni páginas) o los de una empresa
(`associated_with`); sin vistas, seleccionar todos, editar en lote, exportar, importar ni `report` de pedidos. Sigue igual
lo que usan Cronograma, Entregas, Recorridos y Producción: la ficha y la vista previa de cada pedido (con «← Cronograma»
para volver), el buscador de arriba, el de Entregas, el PDV de un encargo y la app. Con Producción además, tiene Pedidos.
Tampoco **crea ni clona pedidos** (en «Crear» le queda el encargo; `POST /records/order` y `create_record` de pedidos
contestan 403) ni tiene la pantalla **Productos** (`/productos/vendidos` y `/productos/notas`, también `notas_de_producto`
sin `sku`); la ficha de un producto con sus notas (`/productos/sku/…`) la sigue abriendo desde el pedido y Producción.
Prueba: `test/logistica-sin-pedidos.test.mjs`. Desde el 18/12/2026 nadie crea pedidos a mano (vienen de Finnegans; ver
[PEDIDOS.md](PEDIDOS.md#nadie-crea-pedidos-a-mano-18122026)), salvo administradores con la llave de Configuración.

## Perfil Marketing (pedido de Rodrigo del 01/12/2026)

«Armemos un perfil para marketing y dáselo a Eros». Marketing trabaja con la base comercial para campañas, no con los pedidos
ni con operaciones:

| Módulo | Ve | Puede hacer |
|---|---|---|
| Contactos y empresas | Todos | Crear e importar, a su nombre o al de cualquier comercial; editar y asignar los suyos y los sin propietario (leads). Los de una vendedora, «Solo para ver». Exportar no (desde el 03/12/2026, requisito PER-03 de Email marketing: solo Admin). |
| Negocios | Todos, de todos los pipelines | Crear, a su nombre o al de cualquier comercial que vea ese pipeline; editar, asignar, clonar y asociar los suyos y los sin propietario; borrar los que creó mientras no sean de otra persona. Los de una vendedora, «Solo para ver». No los importa ni les pone N° de PDV |
| Pedidos | No (ni en la ficha de la empresa) | No |
| Documentos | Toda la biblioteca y el tracking de todos los enlaces | Subir y crear enlaces |
| Analíticas | Consultas por WhatsApp, todas | Mirar |
| Notas de productos | Sí | Mirar |
| Email marketing (menú y ficha) | Estado de marketing de cualquier contacto y la lista de supresión ([EMAIL-MARKETING.md](EMAIL-MARKETING.md)) | Cambiar permiso, temas y estado (con motivo), también en lote desde Contactos o desde los «sin permiso» de un segmento (dar o sacar); no carga la supresión desde un archivo. Solo mira: no. El permiso por defecto (clientes y quienes hablaron con un comercial) lo ve y no lo cambia: lo prende o apaga Admin |
| Segmentos y listas (menú Email marketing) | Todos los segmentos y listas, con su conteo, y los segmentos sugeridos | Armarlos (también desde un sugerido), cargar listas fijas (también desde Contactos, «Agregar a una lista») y borrarlos. Solo mira: los ve. Comercial, Back office y Operaciones: no los ven |
| Plantillas de mail (menú Email marketing) | Todas, con su vista previa, y el pie legal | Armarlas, subir imágenes y borrarlas; el pie legal lo cambia solo Admin. Solo mira: las ve. Comercial, Back office y Operaciones: no |
| Campañas de mail (menú Email marketing) | Todas, con su simulación e historial | Armarlas, mandar pruebas a casillas de Formas, pedir revisión, programar, pausar y cancelar; aprueba Admin u otra persona de Marketing (no quien la armó o la cambió, salvo quien tenga «Aprueba sus propias campañas», que da un administrador). Solo mira: las ve. Comercial, Back office y Operaciones: no |
| Envío real por Amazon SES (Email marketing → Envío) | La configuración, lo mandado, rebotes y quejas, y cómo está la cuenta de SES | Nada: la configura y prende o apaga solo Admin. Programar una campaña con el envío real prendido pide confirmar que sale de verdad. Solo mira: lo ve. Comercial, Back office y Operaciones: no |
| Producción, Cronograma, Recorridos, Entregas, Configuración | No | No |
| Tareas, actividad y conversaciones | Las suyas y las de lo que ve | Lo de siempre; también desde Claude, tareas para cualquier comercial, aunque el contacto ya sea de ella |
| Inicio | Los números de negocios de todo el equipo (o de una persona) y sus tareas; sin la estimación ni los pedidos | |

**Leads (pedido de Rodrigo del 23/12/2026: «es el gerente de marketing, así que creación de leads y demás debería poder manejar
sin problema»).** Carga el lead completo (contacto, empresa, negocio y tarea) y se lo asigna a cualquier comercial activo; sin
elegir, queda a su nombre. No a administradores, Back office, Operaciones, «Solo mira» ni al usuario del agente de facturación.
Desde que es de una comercial ya no lo cambia, reasigna ni borra. Si el contacto o la empresa ya existe, el aviso dice de quién
es, y le puede dejar una tarea a esa persona. A la comercial le llega el aviso de siempre.

Al importar, la empresa nueva de un contacto queda del mismo propietario; lo que ya existe y es
de otra persona no lo completa: sale como error de esa fila. **Va solo**, como Admin: elegirlo en Configuración → Usuarios saca
los demás perfiles. En la base, `perfiles = ["marketing"]` y `profile = 'comercial'` (el CHECK de `profile` no lo conoce).

Implicancia: ve los datos de contacto y los montos de los negocios de todas las vendedoras, pero no los puede cambiar.

Eros Presa pasó de Admin a Marketing con permiso «Edita» (migración `0111_marketing.sql`). Se controla en el servidor
(`src/worker/alcance.ts`: `esMarketing`, `marketingPuedeCambiar`, `marketingPuedeAsignar`; las rutas cerradas en `api.ts`,
`SIN_MARKETING` y `MARKETING_NEGOCIOS`), así vale igual para la pantalla, la API y Claude (`create_record`, `update_record`,
`create_task`). Prueba: `test/marketing.test.mjs`.

## Facturar pedidos (pedido de Rodrigo del 02/12/2026)

El botón **Facturar** del pedido deja una solicitud que trabaja un agente; la factura se emite recién cuando alguien con
**Aprueba facturas** la aprueba ([FACTURACION.md](FACTURACION.md#permisos)). Pedirla: administradores, back office (en
los pedidos que edita como suyos) y vendedoras (de sus propios pedidos, desde el 07/12/2026). Ver el estado: quien ve el pedido (las vendedoras, el de los suyos; Producción,
Logística y «Solo mira», solo lectura). Aprobar: solo con la marca «Aprueba facturas» (Configuración → Facturación, la dan
los superadmins; el administrador principal aprueba siempre), desde la pantalla y nunca con un token o «Ver como».
Marketing no ve pedidos. Se controla en `src/worker/facturacion.ts`. Prueba: `test/facturacion.test.mjs`.

Sin aprobación (10/12/2026): los casos normales se emiten solos al tocar «Facturar» (quién pide no cambia). La llave y el
tope de Configuración → Facturación los cambian los superadmins. Las **trabas conocidas** las ven el agente, los
administradores y quienes aprueban facturas; las cargan, editan y desactivan solo quienes tienen «Aprueba facturas»
(pantalla, «Resolver así la próxima vez» al aprobar, o `facturacion_trabas` del conector). Prueba: `test/facturacion-directa.test.mjs`.

## No conformidades (pedido de Rodrigo del 09/12/2026)

Los reclamos de clientes, que estaban en Formas Studio, en la entrada **No conformidades** del menú (Operaciones) y en la
ficha de cada pedido ([NO-CONFORMIDADES.md](NO-CONFORMIDADES.md)). Como en Studio, cada uno ve lo suyo o lo que su permiso deja:

| Perfil | Ve | Carga | Cambia el reclamo | Cambia el tratamiento | Borra |
| --- | --- | --- | --- | --- | --- |
| Admin | todas | sí | sí | sí | sí |
| Producción | todas | sí | sí | sí | sí |
| Back office | todas | en los pedidos que ve | las que ve | las de su responsabilidad y las del área Administración | no |
| Comercial (Ventas) | las que cargó, las de sus cuentas y las de quienes ve («Qué ve»); con «Lo de todos», todas | en los pedidos que ve | las que ve | las de su responsabilidad y las del área Ventas de sus cuentas | no |
| Logística | las que cargó, las de su responsabilidad, las del área Logística y, solo para mirar, las que lleva Producción | en los pedidos que ve | las que ve, menos las que solo mira | las de su responsabilidad y las del área Logística | no |
| Marketing | no tiene la entrada ni la API | | | | |
| «Solo mira» | según su perfil | no | no | no | no |

El reclamo es fecha, canal, destino, causa, severidad, descripción, productos y archivos; el tratamiento es acción, área,
responsable, estado, cierre, verificación y costo. Una que no ve responde que no tiene permiso (403), sin datos de la no conformidad. «Las que lleva Producción» (Ro, 23/12/2026) son
las del área Producción y las que van a Producción y todavía no tienen área; si pasan a otra área, Logística deja de verlas. En esas no
cambia nada, no suma archivos ni notas y no la toma. La que le avisaron (`ncAvisos.ts`), la ve. «La tomo»: quien la
gestiona, el área a la que le toca o quien recibió el aviso. Quién recibe los avisos: administradores (No conformidades → Avisos). Importar lo de Studio: solo administradores (`ncImportar.ts`). Los números (Analíticas, Inicio, `no_conformidades_numeros`) son de las que cada uno ve. Las notas de la bitácora las escribe quien ve la NC (Logística no, en las que solo mira); ponerle el pedido a una que no tiene, quien gestiona. Lo hablado con el cliente (oferta, si aceptó, satisfacción) lo cargan la ejecutiva de la cuenta, quien la cargó y quien la trata; el reclamo al proveedor, quien la trata. Las parecidas son entre las que cada uno ve; las alertas por producto (cuentas sin clientes ni pedidos, en Producción y Productos) las ve todo el que entra a No conformidades, no Marketing. Los archivos los saca
quien los subió o quien gestiona. Juan y Lara, que en Studio veían todas o las de otras personas, pasan a administradores
(Configuración → Usuarios). Se controla en `src/worker/noConformidades.ts` (`veTodas`, `gestiona`, `ncVisibleSql`,
`tocaTratamiento`), así vale igual para la pantalla y para Claude. Prueba: `test/no-conformidades.test.mjs`.

## Boceteador adentro del Hub (Ro, 21/12/2026)

«Nuevo boceto», «Repetir con cambios» y «Modificar» un boceto (`Boceteador.tsx`, `boceteador.ts`). Son los mismos permisos que
subir un boceto: lo ve y lo usa quien ve ese pedido o negocio y puede escribir. **No**: «Solo mira», ni viendo el Hub como otro.
Para repetir solo se ofrecen bocetos de pedidos y negocios que la persona ve. Los datos de un boceto (`/bocetos/:id/datos`) los
ve quien ve el pedido. Desde Claude, `boceto_preparar`, igual.

**Bocetos desde Claude** (23/12/2026): buscarlos, verlos y bajarlos, quien los ve en la pantalla (Comercial y Back office, los de sus
pedidos y negocios; Producción y Logística, los de los pedidos; administradores, todos; «Solo mira», según su perfil). Mandarlos por
mail o a la conversación: los mismos, menos «Solo mira». Depósito, solo ver y bajar los de la mesa. Marketing, nada. Lo del chat
interno de un pedido no se manda por mail.

**Bocetos al cliente** (24/12/2026): los mandan y anotan qué contestó las comerciales y su back office, en lo suyo, y los administradores.
Producción y Logística ven cómo está cada uno, sin mandarlos. «Solo mira», Marketing y Depósito, no. Desde Claude, igual.

## Orden de compra del cliente en el pedido (28/12/2026)

La ve quien ve el pedido. La carga, le cambia el número, la reemplaza o la quita quien puede cambiar ese pedido: Ventas, los
suyos; Marketing y «Solo mira», no. Vale igual en la ficha, la vista previa, la conversación y el conector
(`pedido_oc_cliente`). Cómo funciona: [PEDIDOS.md](PEDIDOS.md).

## NP del proveedor (pedido de Rodrigo del 16/12/2026)

El número de pedido o de retiro que da el proveedor (`npproveedor.ts`, `NpProveedor.tsx`). Se carga en los productos del
pedido con «NP proveedor», junto a la orden de compra. Se puede indicar un número para todo el pedido y uno distinto
por producto. El número del producto tiene prioridad sobre el general.

- **Lo ve** quien ve el pedido, y además: Producción en la tabla y el tablero (cada producto y la fila del PDV),
  Logística y Producción en el Cronograma (en lo que llega del proveedor o se le va a buscar) y Depósito en «Hoy en el
  depósito» (en lo que entra). En las tarjetas ajenas del Cronograma de una vendedora no aparece.
- **Lo carga, cambia o saca** quien puede escribir en el pedido: administradores, Ventas, Back office, Producción y
  Logística. **No**: Marketing, Depósito ni «Solo mira».
- Desde Claude: `pedido_np_proveedor` y `pedido_detalle` (parte `np_proveedor`), con los mismos permisos.

## Chat interno de los pedidos (pedido de Producción, Rodrigo 10/12/2026)

| Perfil | Ve la pestaña «🔒 Interno» y el candado | Escribe | Lo mencionan ahí |
|---|---|---|---|
| Admin | Sí | Sí | Sí |
| Producción | Sí | Sí | Sí |
| Logística | Sí | Sí | Sí |
| Back office | No (decidido por Rodrigo) | No | No |
| Comercial | No | No | No |
| Marketing | No | No | No |

Con varios perfiles, cuenta Producción o Logística (Comercial + Producción lo ve). «Solo mira» del equipo lee y no escribe.
Cada uno edita y borra solo lo suyo (admin borra cualquiera), como en la conversación de todos. Se controla en la API
(`equipoInterno`, conversacion.ts), no solo en la pantalla, y el conector pasa por las mismas rutas. Ver [CONVERSACION.md](CONVERSACION.md).

## Barra lateral y pantalla de inicio (pedido de Rodrigo del 16/11/2026)

La barra lateral va en grupos, cada uno con una línea sutil arriba (`App.tsx`):

- arriba, sin título: Inicio, Tareas y Conversaciones;
- **CRM**: Contactos, Empresas, Negocios y Pedidos (Producción ve solo Pedidos; Logística, ninguna desde el 10/12/2026);
- **Marketing** (desde el 21/12/2026): Email marketing (perfil Marketing y administradores) y Documentos (todos menos
  Producción y Logística; Ventas y Back office ven el grupo solo con Documentos);
- **Operaciones**, en el orden del trabajo: Producción, Cronograma, Recorridos y Entregas, Choferes en el perfil
  Logística y, al final, Notas de productos. El perfil Ventas ve Cronograma (para mirar), Recorridos y Notas de productos.

Al abrir el Hub, el perfil **Producción** arranca en **Producción** y el perfil **Logística** en el **Cronograma**
(`PANTALLA_INICIAL`); los demás, en Inicio. Es solo al abrirlo: «Inicio» sigue llevando a Inicio, y el link a su parte de EOS (`/?eos=1`) también.

### Cada uno ordena y oculta lo suyo (pedido de Rodrigo del 15/12/2026)

Al lado del nombre de cada grupo (CRM, Marketing, Operaciones, Recursos, Reportes) hay un ícono ⋯ que abre la lista de sus
secciones: se ordenan arrastrando o con las flechas, se ocultan o muestran con la tilde, y «Volver a como viene» deja el
grupo como siempre (`MenuLateral.tsx`, `src/worker/menu.ts`, tabla `menu_usuario`).

- **Quién**: todos los perfiles y roles (también «Solo mira»: no toca datos), cada uno solo su menú. Se guarda en el
  servidor, así que se ve igual en cualquier computadora.
- **Qué secciones**: solo las que su perfil ya ve (el catálogo de `menu.ts` repite las reglas de `App.tsx`). Si intenta
  ordenar u ocultar una que no ve, la API contesta 400. Esconder no da ni saca permisos: la pantalla y la API siguen
  cerrando lo mismo, y una sección oculta se puede abrir por su link.
- **Si una sección cambia de grupo** (`MUDADAS` en `menu.ts`), lo que cada uno había ocultado sigue oculto en el grupo nuevo.
- **Arriba, sin grupo** (Inicio, Tareas, Conversaciones, Charla semanal) no se personaliza.
- **Claude**: `menu_lateral` y `menu_lateral_guardar` (con `volver_a_como_viene`), por las mismas rutas.
- La versión celular tiene su propio menú y no cambia.

### La barra achicada a solo los íconos (31/12/2026)

La flechita del encabezado del menú lateral deja solo los íconos; la misma flechita vuelve a mostrar los nombres. Al pasar el mouse por un ícono se
ve su nombre, y los números de lo pendiente siguen a la vista. El orden, lo oculto y el ⋯ de cada grupo andan igual.

- **Quién**: todos los perfiles y roles (también «Solo mira»), cada uno solo su barra. Se guarda en el servidor, en la misma fila de
  `menu_usuario` (`PUT /api/menu`, `solo_iconos`), aparte de los grupos: «Volver a como viene» no la agranda. Mirando «Ver como», cambia
  en pantalla y no se guarda.
- **Claude**: `menu_lateral` lo dice y `menu_lateral_guardar` lo cambia (`solo_iconos`); «Solo mira» lo cambia solo desde la pantalla.
- En la versión celular y en ventanas angostas (hasta 860 px) el menú se abre encima y no cambia.

### Escribirle al cliente desde las tareas de reseñas y fotos (17/12/2026)

- **Quién lo ve**: quien ve la tarea (los mismos permisos de siempre de Tareas). Los datos del cliente (celular, mail) salen
  solo de contactos que su perfil deja ver; si no ve ninguno, no aparecen WhatsApp ni mail.
- **No manda nada**: los botones abren Darwin, WhatsApp o el mail con el texto, y la persona lo manda.
- **El link de la reseña**: lo cambian los administradores (Configuración, pantalla y `mensajes_cliente_config`); verlo, todos.
- **Claude**: `tarea_contactar_cliente` por la misma ruta que la pantalla (`docs/TAREAS.md`).

### Tarea «Pedir fotos y reseña» al entregar (21/12/2026)

- **La recibe** la persona configurada (por defecto Lara, posventa); la ve y la trabaja como cualquier tarea suya.
- **La configuran** solo los administradores (Configuración → Integraciones y Claude, y `fotos_resena_config`): prender,
  a quién va, días y unidades. Nadie más ve esa configuración.

### Vínculos de las tareas (17/12/2026)

- **Quién**: quien ve la tarea ve y cambia sus vínculos; solo vincula lo que su perfil deja ver (403 si no). Lo vinculado que
  su perfil no ve aparece con el nombre solo, sin datos. Los contactos sugeridos y el que se suma solo, también según perfil.
- **Claude**: `tarea_vinculos` y `tarea_vincular` por las mismas rutas.

### Apodo (17/12/2026)

- Con qué saluda el Hub a cada uno («Hola, …» del Inicio de todos los perfiles, la celular, Chispin, los mails de avisos y la
  charla semanal). Sin apodo, el primer nombre. En fichas, listas e historial sigue el nombre.
- **Cada uno el suyo**, cualquier perfil (también «Solo mira»): menú del usuario → «Cómo te saludamos» (y en la celular, el
  menú del avatar). `PUT /api/me/apodo`. Mirando «Ver como» no se puede.
- **El de otros**: solo administradores, columna «Apodo» de Configuración → Usuarios (`PATCH /api/users/:id`).
- Hasta 30 letras, sin `< > { }`. Los apodos son datos de cada persona: se cargan desde el Hub o el conector, nunca en una migración.
- **Claude**: `apodo_guardar` (sin `user_id`, el propio) y `list_users` trae `apodo`.

### Sonido con cada mensaje (28/12/2026)

- Todos los perfiles con campanita, en la compu y en el celular; prendido de entrada ([CONVERSACION.md](CONVERSACION.md)). El Depósito no: su
  pantalla no tiene campanita y la usan varios.
- **Cada uno el suyo**, también «Solo mira» (`PUT /api/me/sonido`). Nadie cambia el de otro. Mirando «Ver como» no suena ni se puede cambiar.
- **Claude**: `sonido_mensajes`, con esa misma regla (con «Solo mira», desde la pantalla).

### Cambiar de empresa (23/12/2026)

- Pasar de Formas Hub a Soutex Hub y volver, desde el menú del usuario ([EMPRESAS.md](EMPRESAS.md)). Lo ven solo quienes tienen la
  marca «Empresas», de cualquier perfil. Arrancan con ella Rodrigo Mateus y Eros Presa.
- La da y la saca un administrador: Configuración → Usuarios (la columna sale a quien también la tiene) o `usuario_cambia_empresa`.
- No da permisos: en el otro Hub cada uno entra con su usuario y su perfil de allá.

### Mail de ingreso (23/12/2026)

- Con qué mail entra cada uno («Ingresar con Google»). El ingreso busca el mail exacto: `@formas.ar` y `@formaspublicitarias.com`
  no son lo mismo aunque sean de la misma persona.
- **Lo cambian los administradores**, tocando el mail en Configuración → Usuarios (`PATCH /api/users/:id` con `email`). Es el
  mismo usuario: conserva permisos, registros e historial. Con el anterior deja de entrar.
- **No se puede**: el propio, el del administrador principal (`ADMIN_EMAIL`), uno que ya usa otra persona (tampoco una eliminada) ni
  uno de afuera de Formas sin «Solo mira». El de un superadmin, de quien aprueba facturas o del agente de facturación, solo un superadmin.
- Gmail y el calendario pasan a leerse de la casilla nueva (si se leen de una lista, se cambia ahí también).
- Los mails de otra casilla donde figuraba solo con la dirección anterior dejan de contarse como «suyos» (`mailVisibleSql`); los de
  su propia casilla los sigue viendo.
- **Claude**: `usuario_mail_cambiar`.

### Pendiente / a revisar

- Si alguien menciona a una vendedora en la conversación de un pedido que no es suyo, ella no lo ve (ni en la bandeja).

## Menú del usuario (pedido de Rodrigo del 10/12/2026)

Tocando el nombre, abajo en el menú lateral, se abre el menú del usuario. Ya no van sueltos en el menú lateral.

| Opción | Quién la ve |
|---|---|
| Configuración | Solo administradores (igual que antes; la pantalla y la API siguen pidiendo administrador). |
| Claude conectado / Conectar con Claude | Todos. Cada uno ve y desconecta solo sus conexiones. Punto verde si está conectado. |
| Tema (Automático, Claro, Oscuro, Alto contraste) | Todos. |
| Ver como… | Solo superadmin. |
| Cerrar sesión | Todos. |

En la versión celular (Ventas, Producción y Logística), el menú del avatar suma «Claude conectado». Configuración no
aparece ahí porque los administradores usan siempre la versión completa.

## Proveedores e impresores (pedido de Rodrigo del 17/12/2026)

Pantalla en Operaciones (`ProveedoresImpresores.tsx`; en el menú lateral dice solo «Proveedores», para que entre en un
renglón, 18/12/2026): los proveedores e impresores de los desplegables de Producción,
cada uno con su empresa del CRM (la empresa es la única fuente de mail, dirección y contactos), en cuántos productos está
y los que parecen repetidos.
- La ven quienes tienen Producción: administradores, Producción, Logística y Depósito con Producción. Ventas y Marketing no.
- Agregan uno nuevo y combinan repetidos solo Producción y administradores (los productos pasan al que queda; el repetido
  sale de los desplegables y no se borra).
- El nombre es el de la empresa (uno solo). El **«Mail para Producción»** (a donde va el mail al impresor) lo cambian ahí
  Producción y administradores, aunque la empresa no sea suya. Los demás lo ven; en la ficha de la empresa vale el permiso
  de siempre.
- El **mail al impresor** (Producción, el sobre del artículo) lo arman y lo mandan solo Producción y administradores, cada una
  desde su casilla (23/12/2026). Desde ahí también cargan el boceto o el logo que le falta a un producto.
- **Agregar eligiendo una empresa del Hub.** Al escribir uno nuevo (en Producción, el celular o esta pantalla), primero
  aparecen los de la lista; si no hay ninguno, las empresas del Hub con ese nombre o CUIT, también clientes, para elegir
  una y no duplicarla. La empresa suma la marca Proveedor o Impresor y sigue siendo cliente. Producción y administradores
  ven de esas empresas solo nombre, CUIT y relación (`GET /api/produccion/opciones/empresas`); no abren la ficha de un
  cliente. Ventas y Marketing no usan este buscador.
- Desde Claude: `produccion_opciones`, `produccion_buscar_empresa`, `produccion_agregar_opcion` (con `company_id`),
  `produccion_combinar_opciones` y `produccion_mail_proveedor`, con los mismos permisos.

## Subartículos de Producción (pedido de Rodrigo del 17/12/2026)

Lo que Producción crea desde otro artículo («+ Agregar pieza», por ejemplo las piezas de un kit) se ve siempre debajo de
ese artículo, un escalón más adentro y plegable. A la derecha de su nombre, al pasar el mouse,
tiene «Editar»: foto, nombre y, al final, borrar.
- Lo ven todos los que ven Producción (administradores, Producción, Logística y Depósito con Producción).
- Renombrar, poner o sacar la foto y borrar: solo Producción y administradores, y en las unidades que se editan desde el
  Hub. A los artículos que vienen del pedido de Finnegans solo se les cambia la foto (abajo).
- Desde Claude: `produccion_subarticulo` (renombrar, foto, sacar_foto, borrar), con los mismos permisos.

## La foto de un producto (28/12/2026)

- **Verla grande**: todos los que ven el producto, en cualquier pantalla.
- **Cambiarla desde el pedido** (ficha, vista previa y celular): los mismos que le cargan el logo o el boceto, o sea quien ve ese
  pedido y no es de solo lectura.
- **Cambiarla desde Producción**: Producción y administradores, en las unidades que se editan desde el Hub.
- Marketing, Depósito y «Solo mira» no la cambian. Ventas y Depósito, que no ven Producción, abren la foto cargada solo con la
  dirección que les da el Hub en sus pantallas.
- Desde Claude: `producto_foto`, con los mismos permisos que desde el pedido.

## Productos sacados o sumados en Finnegans (pedido de Rodrigo del 18/12/2026)

Cuando el pedido de venta se cambia en Finnegans después de armado el PDV, el Hub lo ve al releer los renglones (cada 6
horas, «Sincronizar ahora» o al abrir la ficha del pedido) y no borra nada:
- Producto sacado que no había arrancado (en «ingreso de pedido» o «pdv») y sin proveedor, impresor, OC ni NP: se anula
  solo, con la marca «Quitado en Finnegans».
- Producto sacado con algo avanzado: queda marcado «Quitado en Finnegans» con «Anular» y «Mantener» al lado.
- Producto sumado: entra como artículo nuevo del mismo PDV, con quien tiene el PDV.
- Aviso (campanita y mail) a quienes tienen el PDV o esos artículos en Producción (si nadie, a todo el perfil Producción)
  y al comercial del pedido.
- La marca la ven todos los que ven Producción y, en la ficha del pedido, todos los que ven el pedido. «Anular» y
  «Mantener»: solo Producción y administradores (`POST /api/produccion/:task/quitado-finnegans`). En el celular se ve la
  marca y se anula eligiendo «Anulado».
- Cantidad cambiada (mismo producto, otra cantidad): si el artículo no arrancó, toma la nueva solo; si ya arrancó, sigue
  con la de antes y al lado dice «En Finnegans: N» con «Usar N» y «Mantener» (Producción y administradores,
  `POST /api/produccion/:task/cantidad-finnegans`, conector `produccion_cantidad_finnegans`). En el celular se ve el aviso.

## Pedidos eliminados en Finnegans (28/12/2026)

Un pedido eliminado en Finnegans se anula solo; si lo cargaron de nuevo con otro número, una persona dice qué hacer
([PEDIDOS.md](PEDIDOS.md#negocio-pedido-y-finnegans)).
- **Ven** el cartel en la ficha: todos los que ven el pedido. Aviso (`pdv_recarga_fin`): el comercial, quien lo tiene en Producción
  y, si tiene entrega, Logística.
- **Deciden** («Pasar todo al nuevo» o «Son distintos») y ven la lista (`GET /api/pedidos-eliminados`): Producción y administradores.
  Lo controla `resolverEliminado` (`src/worker/eliminadosFin.ts`). Nadie crea ni borra estas marcas a mano.

## Razón social cambiada en Finnegans (pedido de Rodrigo del 18/12/2026)

La corrida de cada hora trae cliente y CUIT de los pedidos de los últimos 120 días. Si cambiaron en Finnegans, el pedido
toma la razón social y el CUIT nuevos (queda en su historial, origen Finnegans) y se revisa su empresa. Nadie lo hace a
mano: la razón social del pedido sigue siendo de solo lectura. Aviso (campanita y mail) al comercial del pedido; si ya
tiene factura o una facturación en curso, también a quienes aprueban facturas y a quien la pidió. La factura emitida no se
toca: el aviso dice que puede hacer falta una nota de crédito.
- Desde Claude: `produccion_quitado_finnegans` (anular, mantener), con los mismos permisos; `produccion` y `pedido_detalle`
  traen `quitado_fin`.

## EOS - KPIs del Inicio comercial (pedido de Rodrigo del 17/12/2026)

Arriba de todo del Inicio, un bloque «EOS - KPIs» por unidad (Formas Shop, NoEstrés y, desde el 17/12, Corporate) con
tres números: estimación de ventas de los próximos 7 días, pedidos de los últimos 7 días y ventas en $ de los últimos 7 días
(`eos.ts`, `Eos.tsx`).
- Ventas (Comercial): los suyos, uno por cada unidad de sus equipos (principal y extras). Quien está en varias ve varios.
  El back office, además, los de las personas que atiende.
- Gerencia (Configuración → Usuarios → «Gerencia de»): de entrada, los de todo su equipo (la unidad que gerencia: los
  negocios de sus pipelines y los pedidos de la unidad, lo mismo que ve y edita como suyo); elige también «Los míos» o los
  de alguien de su equipo. No los de otro equipo ni los de todos.
- Administradores y Dirección: de todo el equipo (todas las unidades) o de la vendedora que elijan; respetan el filtro
  «Unidad de negocio».
- Marketing, Producción y Logística: no (no ven pedidos ni ventas).
- Solo se miran, no se editan. Desde Claude: `kpis_eos`, con los mismos permisos.

## EOS - KPIs del Inicio de Producción (pedido de Rodrigo del 17/12/2026)

Arriba de todo del Inicio de Producción, tarjetas con números (`eosProduccion.ts`): pedidos e ítems en producción asignados
a la persona (el «Asignado» de Producción), pedidos en producción de Formas Shop, NoEstrés y Corporate (total y, en
chiquito, los asignados a la persona), pedidos nuevos de los últimos 7 días, pedidos en producción con menos de 10 días
hábiles entre la creación y la fecha pactada, y entregados de los últimos 7 días.
- Lo ven quienes ven el Inicio de Producción: Producción, Logística (y Depósito si lo tiene), administradores y Dirección
  (pestaña «Producción y entregas»). Ventas y Marketing no.
- «Asignados a mí» es de cada uno; administradores y Dirección eligen la persona.
- Solo se miran. Desde Claude: `kpis_eos_produccion`, con los mismos permisos.

## Salud del Hub (pedido de Rodrigo del 17/12/2026)

Registro de errores del Hub ([SALUD.md](SALUD.md)). La lista (Configuración → Salud del Hub) la ven y marcan solo los
administradores; desde Claude, `salud_errores` y `salud_error_marcar`, también solo administradores. Todos los perfiles
(también «Solo mira», Depósito y «Ver como») avisan los errores de su pantalla sin ver la lista: no cambia datos.
Los chequeos de datos (misma pantalla; `salud_chequeos` y `salud_chequeo_arreglar`) también son solo de administradores, igual que la prueba de humo (`salud_humo`) y la solidez de la base (`salud_base`; el informe lo manda el workflow con el token de un administrador).

## Etiqueta «Beta» (pedido de Rodrigo del 23/12/2026)

La ve cada perfil en las pantallas que ya ve; no cambia permisos. Qué le falta a cada función (Configuración → Salud del Hub), solo
administradores; sacarla de beta, solo superadmins ([BETA.md](BETA.md)). Desde Claude, `funciones_beta` y `beta_cambiar`, igual.

## Quién está usando el Hub (pedido de Rodrigo del 24/12/2026)

Las fotos de arriba a la derecha las ven todos los perfiles, igual, en la versión de escritorio: solo quién está y si lo usa a mano o
con Claude ([PRESENCIA.md](PRESENCIA.md)). Los invitados de afuera («Solo mira» con otro dominio) no las ven ni aparecen. Nadie crea, edita
ni borra nada. Desde Claude, `quien_esta_en_el_hub`, con el mismo permiso.

## N° de PDV de un negocio elegido de la lista (pedido de Rodrigo del 17/12/2026)

El campo «N° de PDV» de un negocio (al pasar a «Pasos operativos» o, en Corporate, a «Cierre ganado», y en la ficha, la tabla,
la celular y la edición en lote) busca en los pedidos de venta del Hub y se elige uno: número, cliente, monto y fecha
(`web/src/PdvPicker.tsx`, `src/worker/pdvNegocio.ts`, conector `negocio_pdv_pedidos`).
- **Qué pedidos aparecen:** los mismos que la lista de Pedidos de cada uno. Una vendedora, los suyos y los de sus clientes;
  Marketing, ninguno (puede escribir el número igual).
- **No se puede elegir** un pedido que ya está en otro negocio ni uno de otra unidad (no se asociaría; FP DEMO sí).
- **Si el número no está:** se puede guardar igual (el pedido se asocia solo cuando llega) o tocar «Traer pedidos nuevos».
  Desde este campo lo pueden tocar también Comercial y Back office (además de admin y Producción); Marketing y «Solo mira»
  no. Es el mismo turno para todos: una vez cada 2 minutos y hasta 15 por hora.

## Borrar lo que uno creó (pedido de Rodrigo del 18/12/2026)

Borrar es archivar: sale de las listas y se restaura desde la ficha.

- **Admin y «Edita y borra»**: borran y restauran cualquier registro, como siempre.
- **El resto con «Edita»** (cualquier perfil): borra los **negocios y pedidos que creó él** (quien lo cargó en el Hub,
  no el propietario de hoy), desde la ficha («⋯ → Borrar»), la selección de la lista, la celular o Claude
  (`archivar_registro`). También los restaura, para deshacer.
- No se puede si el pedido ya está en marcha afuera del Hub: **tiene factura** (número de factura o una solicitud de
  factura que no se canceló), **tiene el PDV en Producción** o **tiene datos de Finnegans** (pedido, remito o cobro). Un
  negocio se frena igual si alguno de sus pedidos (no anulados) está en ese caso. El aviso dice por qué y qué hacer: si
  es un duplicado, combinarlo con el otro («Combinar con otro…», que tiene todo el que edita) o pedírselo a un admin.
- Contactos y empresas siguen siendo solo de Admin y «Edita y borra».
- **Solo mira** y «Ver como» no borran nada.

(`src/worker/borrarPropios.ts`; `puedeIntentarBorrar` en `web/src/lib.tsx`; prueba en `test/borrar-propios.test.mjs`.)

## Prioridades (pedido de Rodrigo del 18/12/2026)

Los pendientes de cada uno, para la app /prioridades y para Claude ([PRIORIDADES.md](PRIORIDADES.md)).

- **Quién**: todos los perfiles menos Depósito (`api.ts` le corta `/bandeja`; la mesa sigue con «Hoy en el depósito»).
- **Ver**: cada uno, solo lo suyo: sus tareas (también las que colabora) y los WhatsApp de sus clientes o asignados a él.
- **Cambiar**: «Ya la hice» y «Posponer» en una tarea son lo mismo que tildarla o moverle el vencimiento en Tareas, con los
  mismos controles (`assertActividadVisible` + `updateActivity`). Un WhatsApp se resuelve contestándolo en Darwin.
  «Solo mira» ve pero no cambia nada.
- **Mails**: el mail que escribe Claude sale desde la casilla de quien toca «Mandar» y solo al contacto de la tarea, si su perfil
  lo deja ver; lo que lee Claude para escribirlo es lo que esa persona ve en la ficha.
- **Avisos de tu Claude** (Calendar, mails, suscripciones, oportunidades): privados, solo los ve y los toca quien los cargó,
  también frente a los administradores. Cualquier perfil con bandeja (incluso «Solo mira») carga los suyos.
- **WhatsApp**: la respuesta que escribe Claude sale por Darwin solo a una conversación que espera respuesta de esa persona (la
  misma lista), al tocar «Mandar por WhatsApp» y dentro de las 24 horas.
- **Negocios frenados**: solo los propios (propietario); «Seguimiento» y «Cierre» pasan por las rutas de la pantalla.
- **Mover un negocio desde un aviso**: el cambio de etapa pasa por la ruta de la pantalla con el usuario que toca el botón: si no
  puede cambiar ese negocio (otro comercial, «Solo mira»), no se mueve.
- **Plata**: Ventas, back office, gerencia, Dirección y administradores; Marketing, Producción, Logística y Depósito no (403).
  Por unidad (Formas Shop primero, Corporate, NoEstrés y el total). Dirección y quien no es de Ventas ven las unidades enteras,
  con objetivo, venta por vendedora (Shop) y total; la gerencia, su unidad entera; una vendedora, lo suyo y de quienes atiende
  en sus unidades, sin objetivo (es de la unidad) ni vendedoras ni total. Solo lectura: nadie crea, edita ni borra.
- **Claude**: `bandeja`, `bandeja_cargar`, `bandeja_descartar`, `bandeja_borrador`, `bandeja_mandar`, `bandeja_posponer`,
  `bandeja_resolver`, `bandeja_negocio`, `bandeja_whatsapp_borrador`, `bandeja_whatsapp_mandar` y `bandeja_plata`, por las mismas rutas.

## Información de las empresas (pedido de Rodrigo del 29/12/2026)

Las marcas del cliente ([MARCAS.md](MARCAS.md)): las ve quien ve la empresa; las crea, confirma y cambia quien la tiene asignada, su back office y
los administradores. No dan ningún permiso nuevo.

La pestaña «Información» de la empresa ([INFORMACION-EMPRESAS.md](INFORMACION-EMPRESAS.md)): la ve quien ve la empresa, menos Producción,
Logística y Depósito, y menos las comerciales en una empresa asignada a otra. Investigar, descartar, crear la tarea y aceptar una marca son de quien puede cambiar esa empresa (la propietaria, su back
office, su gerenta y los administradores; si no tiene propietario, cualquiera del lado comercial). «Solo mira» no cambia nada. Desde Claude, lo mismo.

«Novedades de tus empresas» en el Inicio, con la búsqueda diaria: los perfiles comerciales y los administradores, cada uno la suya. Producción,
Logística, Depósito y Marketing no la tienen, y «Solo mira» no la puede activar. Los administradores ven, desde Claude, a quién le está corriendo.

## EOS (pedido de Dirección del 31/12/2026)

La reunión semanal de cada equipo ([EOS.md](EOS.md)). **No depende del perfil sino de participar**: lo ve solo quien está en algún equipo de EOS, y
ve solo los suyos. No lo ven los administradores que no participan, ni por el menú, ni con el link, ni desde Claude.

- **Crear y cerrar equipos, elegir el líder y cargar el logo**: superadmins (Configuración → EOS). De un equipo en el que no participan ven solo cómo está armado.
- **Cambiar el armado, los números y las rocas de todos**: el líder del equipo. Las **rocas de la empresa** van en el equipo de Dirección y las ven solo
  los que participan de esa reunión.
- **Elegir un número que carga el Hub**: administradores que participan y quienes tienen el Inicio de Dirección, porque muestra resultados de la empresa.
- **Asuntos, to-dos, uno a uno y titulares**: cualquiera que participe. Cada uno carga sus números y maneja sus rocas.
- **Conducir la reunión**: el líder, a quienes les tocó dirigir, ser policía o tomar nota esa semana, y quien la empezó, que puede ser cualquiera que
  participe. **Cambiar los roles**: los de la próxima, el líder; los de la reunión en curso, quien conduce.
- **La nota de la reunión**: quienes estuvieron. Nadie ve la de otro hasta que cargaron todos.
- **Grabar la reunión**: quien la conduce; pausar, cualquiera que participe. **El repaso de Claude y lo que se habló** lo ven solo quienes estuvieron.
- **La pestaña EOS del Inicio**: quien participa, con lo suyo y nada más. Lo que le falta a cada uno le avisa a esa persona, no a quien lidera; en «Antes
  de empezar» el equipo ve quién llegó con su parte lista. **A mis recordatorios**, cada uno lo suyo. **Agendar un uno a uno**, solo esas dos personas.
- **Vínculos**: los suma y los saca cualquiera que participe (los de una roca, su responsable o el líder), y solo de fichas y documentos que su perfil le deja ver. De
  una ficha fuera de su perfil se ve nada más que el nombre. Los archivos, solo quien participa. **«Llevar a la reunión»** y lo que hay en EOS sobre una ficha aparecen
  en ella solo a quien participa, y solo con lo de sus equipos.
- **Responsables, Personas, la Visión y The Formas Way**: los ve solo quien participa de ese equipo, y los cambia cualquiera de ellos; un proceso, su
  responsable o el líder. En Personas, cada uno ve los equipos en los que está; los superadmins, todos. La función de alguien cambia qué números ve
  primero en su Inicio, no sus permisos.
- **El trimestre**: el informe y las rocas los ve solo quien participa de ese equipo. Una roca la cierra su responsable o el líder; cómo sigue una de la empresa, solo el
  líder de Dirección. De las notas va el promedio, nunca la de cada uno.
- **Depósito y «Solo mira»** no participan. Los perfiles con versión de celular ven lo suyo y ponen la nota desde el teléfono, y el resto en la versión completa.
- **«Ver como»**: hace falta que quien mira también participe de ese equipo.
