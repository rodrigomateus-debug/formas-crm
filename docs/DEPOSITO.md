# Perfil Depósito: «Hoy en el depósito»

Pedido de Rodrigo del 15/12/2026: un perfil **muy simple** para los chicos de la mesa de producción y depósito (remanejo,
picking, control de calidad, carga y descarga). Antes lo manejaban en una planilla con colores. Ven solo el Cronograma,
recortado a lo que les sirve, y hablan con Producción y Logística por el chat interno de cada pedido. Propuesta completa
(investigación de WMS, control de calidad y pantallas para operarios) en el doc «Perfil Depósito: propuesta».

Se hace en partes. **Parte 1 (esta)**: el perfil, la entrada con código, la lista del día (solo mirar) y el chat interno.
**Parte 2**: «OK» o «Problema» por producto (con motivo y foto) y la carga grande de bultos. **Parte 3**: Logística lo
verifica o lo devuelve. Después, si hace falta: modo sin señal y etiquetas «Bulto 1 de N».

## Cómo entran

- **Con un código de 8 números**, como la app del chofer (elegido por Rodrigo el 15/12/2026). No necesitan mail de Formas.
- El alta, en **Configuración → Usuarios → Agregar**: perfil **Depósito** (va solo, como Admin y Marketing), nombre y,
  si tiene, mail. Sin mail, el Hub le pone uno que no existe (`…@deposito.invalid`) y que Google nunca acepta.
- En la fila del usuario, el botón de la **llave** da el código (y uno nuevo reemplaza al anterior), lo copia o lo manda por
  WhatsApp, y lo saca. En amarillo si todavía no tiene. Solo administradores, y solo a usuarios con el perfil Depósito.
- En `/login`, abajo: «¿Sos del depósito? Entrá con tu código». Abre la misma sesión de 30 días que Google.
- En la base queda solo la firma del código (HMAC con `SESSION_SECRET`), nunca el número. Si a alguien le cambian el
  perfil o lo desactivan, el código deja de servir. Diez intentos fallidos desde la misma IP (o 300 entre todos) en
  15 minutos frenan la entrada con código hasta que pasen.

## Rótulos de las cajas

En una entrega, «Imprimir rótulos»: uno por bulto, para la Zebra ([ROTULOS.md](ROTULOS.md)). Si el cliente pide su orden de compra, sus códigos o su etiqueta, avisa
ahí mismo qué falta ([CLIENTE-PIDE.md](CLIENTE-PIDE.md)).

## Qué ven

Una sola pantalla, **Hoy en el depósito** (`web/src/deposito/`), en la compu, la tablet y el celular:

- **Atrasado · Hoy · Mañana** (mañana es el próximo día hábil; atrasado, lo que quedó sin hacer en la última semana).
- **Sale / Entra**: lo que sale (entregas, lo que retira el cliente en Formas, lo que va al impresor) y lo que entra (lo
  que trae el proveedor o el impresor, lo que se va a buscar). Agrupado por chofer o expreso, por hora.
- **En bloques que no se mezclan** (Rodrigo 29/12/2026: una entrega se confundía con un envío al impresor). En Sale,
  «Entregas al cliente» y después «Van al impresor»; en Entra, «Lo traen al depósito» y «Lo va a buscar nuestro chofer».
  Adentro, por chofer. El título queda fijo al bajar, con el color de ese movimiento en el Cronograma, su ícono y cuántas hay.
  Donde no hay bloques (Terminadas, «Para verificar», buscar un PDV) y en la tarjeta abierta, una etiqueta lo dice. Las palabras,
  los íconos y los colores salen de `web/src/movimientos.ts`, que también usa la app del chofer. Prueba:
  `test/pantalla-tipos-movimiento.test.mjs`.
- Cada tarjeta es la misma del Cronograma (PDV, movimiento, día y lugar): cliente o proveedor, PDV, hora fijada, chofer,
  unidad (con su logo, `UnidadBadge`), ★ evento, parte de una entrega dividida, anotaciones de Logística, bultos anotados y los productos con foto,
  cantidad, talles y si Producción ya los terminó. Estado con color, ícono y palabra (Para preparar, En producción, Por
  llegar, Salió, Llegó).
- **Sin** montos, pago ni saldo, vendedora, dirección, remitos ni nada comercial: se recorta en el servidor
  (`src/worker/deposito.ts`), así nunca llega a la pantalla.
- En la compu, lista y tarjeta lado a lado, con atajos: ↑ ↓ tarjeta, S sale, E entra, 1 2 3 día, / buscar, C chat.
  En el celular, la tarjeta abre a pantalla completa. Botones de 56 px o más. Los tres temas del Hub.
- Se actualiza sola cada 2 minutos y al volver a la pestaña.
- **App de la compu**: el botón «Instalar en la compu» de la barra azul la deja con ícono propio en la barra de tareas o el
  Dock ([ESCRITORIO.md](ESCRITORIO.md#perfiles)). En Safari de Mac, con los pasos de Archivo → Agregar al Dock.

## Chat interno (Rodrigo 15/12/2026: «únicamente para hablar con Producción y Logística»)

En la compu con pantalla ancha (desde 1280 px; 1500 px dentro del Hub, por el menú lateral) el chat va en una columna a la
derecha, de todo el alto, con el campo para escribir abajo (Rodrigo 16/12/2026). En pantallas más angostas y en el celular,
sigue abajo de la tarjeta.

- En cada tarjeta de un pedido, el **chat interno** del pedido: el mismo de la pestaña «🔒 Interno» de la conversación
  ([CONVERSACION.md](CONVERSACION.md#chat-interno-del-pedido-pedido-de-producción-rodrigo-10122026)). Lo ven y escriben
  Depósito, Producción, Logística y administradores. Los comerciales y Back office, no.
- Desde la mesa ven y escriben **solo** esos mensajes: la conversación de todos (con los comerciales) y la actividad del
  pedido les quedan cerradas. Texto y fotos (la cámara, o arrastrar o pegar una imagen en la compu). Enter manda.
- Solo de pedidos que pasan por Producción. Solo pueden mencionar a gente del equipo. La lista marca con un globito los
  mensajes nuevos.

## Control por producto y bultos (parte 2, 16/12/2026)

Lo que antes era la planilla con colores. En cada producto de la tarjeta, dos botones grandes: **Todo OK** o **Problema**.

- **Lo que entra** (proveedor, impresor): primero «¿Cuántos llegaron?», con − y + grandes (por talle si tiene talles),
  lleno con lo esperado. Si no coincide, el botón verde pasa a «Llegaron menos» o «Llegaron de más» y queda como
  problema con ese motivo (Rodrigo 16/12: «es importante también que marquen cuántas llegaron»).
- **Problema**: qué pasó (Llegaron menos, Llegaron de más, Vino dañado, Mal impreso o bordado, Talle o color equivocado,
  Producto equivocado, Otro), una nota y **foto obligatoria**, salvo en las diferencias de cantidad. «Otro» pide la nota.
  Se avisa solo en el chat interno del pedido, con la foto.
- **Bultos**: tres contadores (40×30, 60×40, Otros) y «Guardar bultos». Es lo mismo que se carga en el Cronograma
  (`cronograma_bultos`), así que el chofer y Logística lo ven igual.
- **Conteo a ciegas** (crítica del 16/12): «¿Cuántos llegaron?» arranca vacío (con «?»), y «Todo OK» queda apagado
  («Contá primero») hasta que se cuenta todo. Recién ahí compara: «Contaste 116 de 120 · faltan 4», y el botón pasa a
  «Anotar que faltan 4». Lo que se va contando no se pierde al cambiar de tarjeta (mientras la pantalla siga abierta).
- Después de marcar, el aviso trae **«Deshacer»** unos segundos. «Deshacer el control» pide confirmación.
- Los **bultos se guardan solos** un segundo después del último + o − («✓ Guardado»), también si se cambia de tarjeta.
- Un problema que Logística ya vio queda en la lista como **«Problema visto»**, en naranja: nunca en verde.
- El control **no traba** «Listo para despachar» (decidido el 15/12); solo informa.
- Tabla `deposito_control` (migración 0152), una fila por producto (o talle) del movimiento.

## Qué falta hoy (crítica del 16/12/2026)

- **Contadores de arriba:** dicen cuánto le **falta** a la mesa («6 · faltan de 8 · 2 con problema»), no cuánto hay.
  Una tarjeta está terminada cuando se hizo o cuando todos sus productos están controlados. Las terminadas van plegadas
  al final de la lista («Terminadas»).
- **El «Todo OK» en lo que entra lo marca como llegado en el Cronograma** (decidido por Rodrigo el 16/12): el artículo
  pasa al estado de «ingreso» como si Logística tocara «Hecho». Un problema no lo marca. Deshacer el control lo vuelve a
  «por llegar». Si falla (por ejemplo, ClickUp), el control queda y Logística lo marca a mano.
- **En lo que entra, el título es el cliente** y abajo de dónde viene («Lo trae nuestro chofer del impresor · Win»).
- **Grupos sin repetir:** el servidor ordena por grupo y la pantalla los pone adentro de su bloque. En lo que sale, por chofer
  («Sin chofer asignado» y «Lo retira el cliente en Formas» al final).
- **Por qué falta cada producto** en lo que sale: «Falta que llegue de Textil Oeste» o «En producción» (del estado de
  despacho del Cronograma, sin lo de la plata). Arriba, «Llegó todo: se puede armar» o «Faltan 1 de 2 productos».
- **Comercial y responsable de Producción** de cada pedido (Rodrigo 16/12: «el depo también debería ver de qué comercial es
  el pedido y quién es la responsable de Producción»). Solo el nombre.
- Los avisos del Cronograma («Se retira y se entrega el mismo día»), y un ícono de nota en la lista cuando hay notas.
- Lo atrasado que no llegó dice «No llegó · hace N días».

## Bultos por producto y total (pedido del depósito y de Rodrigo, 16/12/2026)

«100 botellas vienen en 3 bultos de 30x40 y los 50 mates en 2 bultos, o a veces vienen combinados». Rodrigo, al verlo:
«en cada producto la opción de agregar bultos, y los totales abajo: la suma de los productos o se pone ahí».
- Cada producto tiene la carga **siempre a la vista** (Rodrigo 29/12/2026: «tocás agregar bultos y se arrastra todo para abajo»): la caja (40×30,
  60×40 u otra escrita a mano), y **un solo dato, el que se elige en «Cargar por»**. Al cargar no se corre nada. Antes era un «+ Bultos» que se abría.
- **Un dato manda y el otro se lee** (Rodrigo 29/12/2026; antes eran dos campos que se pisaban, [BUGS.md #25](BUGS.md#25-los-bultos-parpadeaban-al-escribir-y-borrar)).
  «Entran»: los bultos se calculan y abajo dice «16 bultos de 300 y 1 de 200». «Bultos»: se reparte parejo, y **«Corregir cada bulto»** deja decir
  cuántos van en cada uno (hasta 100 bultos); arriba dice cuánto falta o sobra, y no se guarda hasta que suma. Cambiar de una a otra no cambia
  nada hasta que se escribe.
- **Recuerda cuántos entraron otras veces** (Rodrigo 29/12/2026): en el próximo pedido del mismo producto propone la caja más usada y dice
  «Otras veces entraron 300», con «Usar 300». No se carga solo y se puede poner otro número. Es por producto (el nombre, sin el importador) y
  por caja. Para no aprender un número raro: solo cuenta si se llenó al menos una caja y siguió otra, y de las últimas 5 entregas vale el
  que más se repite. Un genérico sin describir no se recuerda. Si se sacan los bultos, eso se olvida (`deposito_entran`, migración 0238; `entran.ts`).
- Si va en dos medidas, «Otra medida» suma un renglón: en el primero se dicen los dos datos, y el otro lleva lo que falta. Si algo no
  cierra, lo dice («Faltan 2.000…»), pero igual se guarda.
- Abajo, **«Bultos totales»**: la suma de los productos. Si van combinados (un bulto con varios productos), «Poner el total
  a mano»: ese es el total, y «Volver a la suma de los productos» lo saca.
- **Dos destinos el mismo día.** Cada fila identifica su lugar. Por ejemplo, 60 remeras para Norte en 4 cajas y 40 para Sur en 2.
  La tarjeta suma 6 y muestra el reparto. Cada parada y sus rótulos reciben sus propias cajas. Cambiar Norte a 5 deja Sur en 2.
  [Ver la carga de los dos destinos](capturas/bultos-por-destino.png).
- El detalle (`deposito_bultos`) y los totales por medida (`cronograma_bultos`) se guardan juntos. En entregas con direcciones,
  cada renglón de un producto queda en su movimiento `tarea:entrega@dir`. Los totales generales y combinados siguen siendo de la tarjeta entera.
- **Para corregir un conteo con detalle**, abrí «Hoy en el depósito» y cambiá la fila correspondiente. En la tarjeta del Cronograma,
  «Se edita en Depósito» lleva directo a esa entrega, aunque sea de otro día.
  Por el conector, leé `deposito_dia` y pasá la lista completa a `deposito_bultos`. Una lista vacía quita los bultos de la tarjeta.
  Con detalle, un total suelto idéntico se ignora y uno distinto se rechaza sin tocar los datos.
- Los totales anteriores sin detalle se conservan. Si había una carga vieja agrupada, revisá el reparto en la mesa y guardá los renglones
  para que las paradas reflejen el conteo. El Hub no reconstruye lo que se borró antes.

## El total de bultos del PDV (Rodrigo 16/12/2026)

Un PDV puede tener varias tarjetas (un ingreso por proveedor, la entrega). `bultosDePdvs` (produccion.ts) suma las de
cada PDV: lo que **sale** al cliente (entregas) y lo que **entra** (ingresos y retiros); lo que va al impresor no cuenta.
Se ve en la búsqueda por PDV («Total del PDV»), en Producción (fila y tarjeta del PDV) y al pie de cada tarjeta del
Cronograma («PDV: Salen 3 bultos · Entran 5 bultos», cuando dice algo más que la tarjeta sola).

## Buscar un PDV en toda la base (Rodrigo 16/12/2026: «esto es para control»)

En el buscador, un número de PDV (4 a 8 cifras, con o sin «pdv») busca **en toda la base**, no solo en el día: aparece
«PDV N en todos los días» con cada entrega, retiro e ingreso de ese PDV, su fecha pactada (o «Sin fecha todavía») y su
estado (hecho, no llegó, OK de la mesa, problema). Toca una tarjeta y abre el mismo detalle que en el día. Mira hasta 200
días para atrás. Ruta `GET /deposito/buscar?pdv=N` (mismos perfiles que el día; Ventas no).

## Logística verifica (parte 3, 16/12/2026)

Logística y los administradores tienen **Operaciones → Depósito** (la misma pantalla dentro del Hub, también para
Producción, que solo mira). Con «Para verificar» ven las tarjetas con controles sin verificar; en cada producto,
**Verificar** o **Devolver** (con motivo, que se avisa en el chat interno y deja el producto en «Revisar» para la mesa),
y «Verificar todo» por tarjeta. Si la mesa cambia el control, la verificación se borra.

## Logística y terminación (crítica del 16/12/2026, PR C)

- **Devolver** abre un panel como el de «Problema»: motivo («Contar de nuevo», «Revisar la calidad», «Falta la foto o no se
  ve», «Otro»), nota y foto opcional, que van al chat interno. **Verificar** deja «Deshacer» unos segundos.
- Logística **no marca** el control (no pisa lo que contó la mesa): ve solo Verificar o Devolver (`puedeControlar`, también
  en el servidor y en el conector). Lo que la mesa no controló dice «Todavía no lo controló la mesa».
- **Para verificar** mira toda la semana y Sale y Entra juntos, agrupado por día. El día trae también lo hecho de días
  anteriores con controles sin verificar (para la mesa ya está terminado).
- Terminación: texto sobre verde y rojo con los colores del Hub (se lee en el tema oscuro), con 1 a 3 productos uno por
  renglón a todo el ancho, botones de Logística y «Cambiar» de 48 px, «Deshacer el control» separado de «Cancelar», nada
  importante en menos de 14 px, foto que no carga → ícono gris, «Evento» como pastilla amarilla, y atajos **O** (todo OK),
  **P** (problema) y **B** (bultos) con la ayuda detrás de «? Atajos del teclado».

## Foto real de cada producto (Rodrigo 16/12/2026: «por cada producto una foto», por ahora opcional)

En cada producto, abajo de los bultos, el botón **Foto real** abre la cámara. Hay una por producto al salir y otra al entrar
(son movimientos distintos). Se guarda en `deposito_foto` (migración 0155, en el primer movimiento del producto) y deja un
aviso «📷 Foto real de … al salir/al entrar» con la foto en el chat interno del pedido: así la ve la ficha del pedido
(pestaña 🔒 Interno). En Producción, cada PDV con fotos muestra «📷 N», que se abre con las fotos. Logística la ve en el
producto al verificar. Se puede cambiar o sacar (sacarla no borra el aviso del chat). No traba nada: es opcional.

## Cómo se arma cada producto en la tarjeta (Rodrigo 17/12/2026: «está todo descuajeringado»)

Cada producto es una grilla fija, igual en todas las variantes (por llegar, a entregar, controlado, con problema):

1. Foto, cantidad, nombre, NP, talles y estado.
2. Un renglón propio con los **bultos**, siempre a la vista (caja, cuántos entran, bultos y cómo quedan), y abajo **Foto real**. En una columna
   angosta la caja ocupa todo el ancho y los dos números van abajo. El alto del renglón que dice cómo quedan está reservado.
3. El control: lo marcado, «¿Cuántos llegaron?», «Todo OK»/«Problema», o lo que marcó la mesa.

Con pocos productos y lugar (la lista de productos de 760 px o más, medido con una consulta de contenedor) el control va
en una columna a la derecha, arrancando a la altura de la foto; si no, abajo. Todas las columnas van con `minmax(0, …)`:
antes, abrir los bultos ensanchaba la columna, el «+» pisaba «Contá primero» y en el celular la tarjeta se salía de la
pantalla. Lo cuida `test/pantalla-deposito.test.mjs` (celular, compu y compu ancha, con los bultos cargados).

## Bocetos del pedido (Rodrigo 17/12/2026: «para control del depo»)

El producto que se entrega liso lleva la marca «Va sin logo» (28/12/2026; [LOGOS.md](LOGOS.md)): no le falta el boceto.

Si el pedido tiene bocetos cargados (bocetos.ts), la tarjeta los muestra para que la mesa controle contra ellos:

- **Atado a un producto**: en ese producto, entre el nombre y los bultos. Se busca como en el mail al impresor: por el código
  del artículo en Producción o porque su nombre empieza con el del producto del pedido.
- **Generales**: arriba de los productos, «Bocetos del PDV». Son los que no tienen producto y los atados a uno que no se
  encuentra en Producción (para que no se pierdan). Uno atado a un artículo que se mueve otro día queda en esa tarjeta.
- De cada producto, solo la **última versión**, con su miniatura (la imagen o la primera hoja del PDF). No dice si está
  aprobado (Rodrigo: «simplemente que le aparezca el boceto»). Al tocarlo se abre el visor encima de la pantalla con el
  boceto entero: todas las hojas del PDF (pdf.js, `VistaPdf` de pages/Bocetos.tsx) o la imagen; se cierra con la X, tocando
  afuera o con Esc, y «Abrir aparte» lo abre en otra pestaña.
- El archivo sale de Drive por `GET /api/deposito/bocetos/:id` (la mesa no tiene acceso a la unidad de Drive), solo para
  pedidos que pasan por el depósito y para los perfiles que ven «Hoy en el depósito». Claude los ve en `deposito_dia` y
  `deposito_buscar_pdv` (campo `bocetos` del producto y de la tarjeta) y, el archivo, `deposito_boceto`. Prueba: `test/deposito-bocetos.test.mjs`.

### Bocetos mandados por la conversación (Rodrigo 18/12/2026)

«A veces las chicas simplemente los mandan por la conversación y por la dinámica del día no los relacionan a los
productos.» Si a algún producto de la tarjeta le falta el boceto y no hay bocetos generales, «Bocetos del PDV» muestra los
adjuntos de la conversación del pedido con la palabra «boceto» en el nombre (sin importar mayúsculas ni tildes), con la
nota «Los mandaron por la conversación del pedido y no están cargados en un producto» y quién lo mandó.

- Cuentan la conversación de todos y el chat interno. No cuentan los de mensajes borrados (el archivo se borra con el
  mensaje) ni los que todavía no se mandaron. Se saltea el que ya se cargó en un producto (mismo nombre de archivo).
  Los más nuevos primero, hasta 6.
- El archivo se ve por `GET /api/deposito/adjuntos/:id`: de la conversación de todos, la mesa solo puede abrir los que
  tienen «boceto» en el nombre; el resto sigue cerrado. Mismos perfiles que la pantalla (Depósito, Logística, Producción,
  admin).
- Conector: `deposito_dia` y `deposito_buscar_pdv` los traen en `bocetos` de la tarjeta con `origen: 'conversacion'`.
  Prueba: `test/deposito-bocetos-conversacion.test.mjs`.

## Permisos

| Quién | Hoy en el depósito | Chat interno desde la mesa | Control OK/Problema, bultos y foto real | Verificar o devolver | Código de ingreso |
|---|---|---|---|---|---|
| Depósito | Ve y busca PDV en toda la base (es lo único que ve) | Lee y escribe | Marca, cambia y deshace | No | Entra con el suyo |
| Logística | Ve (Operaciones → Depósito) | Lee y escribe | No: solo verifica o devuelve (anota bultos) | Sí | No |
| Producción | Ve (Operaciones → Depósito) | Lee y escribe | Marca, cambia y deshace | No | No |
| Admin | Ve | Lee y escribe | Marca, cambia y deshace | Sí | Da y saca códigos |
| Ventas, Back office, Marketing | No | No | No | No | No |

La API del perfil Depósito es una **lista blanca** (`DEPOSITO_PUEDE` en `api.ts`): `/me`, `/meta` (recortada),
`/deposito/dia`, `/deposito/buscar`, `/deposito/control`, `/deposito/bultos`, `/deposito/foto` y las rutas del chat (`/deposito/chat/:pedido`, `…/leido`, `…/adjuntos`, `/deposito/adjuntos/:id`).
Todo lo demás, incluido lo que se agregue al Hub después, contesta 403.

## Desde Claude (conector Formas_Hub)

`depositoMcp.ts`: `deposito_dia` (el día, con `fecha` opcional), `deposito_buscar_pdv` (un PDV en toda la base), `deposito_chat` (leer el chat interno de un pedido,
`marcar_leido`), `deposito_chat_escribir`, `deposito_controlar` (OK o problema por producto, con `recibido`),
`deposito_bultos` (con `renglones`: cantidad, medida, detalle, productos y `por_caja`, cuántos entran, o `por_bulto`, cuánto va en cada uno), `deposito_foto_real` (poner o sacar la foto real de un producto, con una imagen ya subida), y para Logística y admin `deposito_para_verificar` y `deposito_verificar`. Pasan por las mismas rutas (`llamarApi`), con los mismos permisos. Al
perfil Depósito el conector le muestra solo las `deposito_*` que le tocan (`mcp.ts`, `alcanza`).

## Pruebas

`test/deposito.test.mjs` (alta sin mail, lista blanca, quién ve el día, código de ingreso y freno de intentos, chat
interno y conector). Datos inventados: el repositorio es público.
