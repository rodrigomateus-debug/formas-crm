# Secuencias

Reemplazan las secuencias de HubSpot (pedido de Rodrigo del 22/12/2026): cada comercial le manda un mail personalizado, con su
catálogo, a muchos de sus contactos **desde su propia casilla**, y todo queda registrado en la ficha.

Se hace en 5 partes: 1 el envío, 2 la pantalla, 3 los resultados, 4 los interesados y 5 los varios pasos. **Arranca apagada**:
no sale nada hasta que un administrador la prende y habilita a cada persona.

## Cómo sale una tanda

1. Se arma en borrador: asunto, texto (`{{nombre}}`, `{{empresa}}`, `{{catalogo}}`), catálogo de Documentos y contactos (por id,
   los de otra secuencia o los de un filtro de Contactos).
2. La vista previa muestra el mail, a cuántos sale y a quiénes no. Programarla pide la versión que se revisó: si cambió, avisa.
3. Sale de a pocos cada 5 minutos (cron de campañas), en días hábiles y en horario, con un tope por día y por casilla.
4. Cada mail queda en la ficha del contacto y de su empresa. El enlace personal al catálogo no se guarda en la ficha, para que
   mirarlo desde el Hub no cuente como una visita del cliente.

Valores de arranque (`settings.secuencias`, los cambia un administrador): 20 mails cada 5 minutos, 400 por día, de 9:30 a 17:30.

## La pantalla

Marketing → **Secuencias** (`web/src/pages/Secuencias.tsx`). La lista muestra las propias y las de quienes se ven. Adentro:

- **El mail:** nombre, catálogo, asunto y texto, con botones para agregar el nombre, la empresa o el catálogo donde está el
  cursor. «Ver cómo llega» lo muestra con los datos del primer contacto. Toda acción guarda antes lo que esté escrito.
- **Escribir con Claude** (`secuenciasIa.ts`): lo escribe desde un pedido o cambia el que está. Es un borrador, y no recibe datos de
  ningún contacto. Usa el cupo de 50 pedidos por día y persona de Email marketing.
- **A quién:** todos mis contactos, una vista guardada de Contactos, los de otra secuencia o de a uno. También desde la lista de
  Contactos: se marcan y «Sumar a una secuencia». Muestra a cuántos les llega y por qué quedan afuera los demás.
- **Revisar y programar:** el mail final, a cuántos, cuánto tarda y cuándo empieza. Después se puede pausar, seguir o cancelar.
- **Copiar:** otra en borrador con el mismo mail y, si se quiere, los mismos contactos.
- **Configurar envíos** (administradores): la llave, quiénes mandan, el horario y los topes.

En el celular se abre en la versión completa.

## A quién no le sale

Se mira al revisar y otra vez justo antes de cada mail (`motivoSql`, la misma cuenta en los dos lados): bajas, rebotes y quejas
(la supresión de Email marketing), los que HubSpot traía dados de baja o rebotados, marketing en pausa, gente de Formas,
proveedores que no son también clientes, contactos que pasaron a otra persona o cambiaron de mail, y quien recibió otra
secuencia en los últimos 7 días (a estos se los puede sumar a propósito).

## Nunca dos veces

- Un renglón por casilla y tanda (clave única), reservado antes de salir. Una sola corrida a la vez.
- Si Gmail rechaza, queda en error. Si pide esperar, vuelve a la cola.
- Si Gmail **no confirma**, queda «dudoso», la casilla frena y se busca el mail en Enviados por el encabezado `X-Formas-Envio`. Si
  está, salió. Si a los 15 minutos no está, queda en error y no se reintenta solo.
- El mismo encabezado evita que la sincronización de Gmail lo cargue otra vez en la ficha.

## Los resultados

En la secuencia, apenas empieza a salir, y en la lista (`src/worker/secuenciasResultados.ts`). De lo más firme a lo más flojo:

- **Respondió:** cada 15 minutos se busca en la casilla de quien la mandó, por el hilo del mail, hasta 30 días después del último
  envío. Las respuestas automáticas (vacaciones) se cuentan aparte. Se lee solo el encabezado y se guarda que respondió, no qué
  dijo: el mail entra a la ficha con la sincronización de Gmail. «Ver respuesta» abre la conversación en Gmail y aparece solo a
  quien la mandó. Si contestan con un mail nuevo, sin responder el original, no se cuenta.
- **Miró el catálogo:** tuvo una página a la vista 2 segundos o más. Lo mide Documentos con el enlace personal: páginas y tiempo.
- **Abrió (estimado):** una imagen invisible en el mail. Hay correos que cargan las imágenes solos y otros que las bloquean; también
  cuenta si quien lo mandó lo abre desde sus Enviados. Quien respondió o miró el catálogo cuenta como que abrió. Se apaga en
  «Configurar envíos»; prendido, el mail lo avisa al pie.
- **Rebotó** y **pidió la baja**.

**Interesados** son los que respondieron o miraron el catálogo. «Por comercial» suma las secuencias de cada persona, de todas las
fechas o de un período. Los demás links del mail no se miden: habría que cambiarlos por uno del Hub, y en un mail personal eso
ayuda a que caiga en spam.

Lo que salió antes de esta parte no tiene aperturas; las respuestas y el catálogo sí se cuentan desde que se publica.

## Rebotes y bajas

- Se leen los avisos de rebote que llegan a la casilla. Si la casilla del cliente no existe, va a la supresión. Un bloqueo o una
  casilla llena se cuentan, pero no sacan a la persona. Con más del 5 % de rebotes (desde 40 enviados) la tanda se pausa sola.
- La baja (link y botón de Gmail) saca a la persona de las secuencias **y** de las campañas. Abrir el link no alcanza: hay que
  tocar el botón, porque los antivirus abren los links.

## Quién

| | Comercial y Back office | Marketing | Admin | Producción, Logística, Depósito, «Solo mira» |
|---|---|---|---|---|
| Ver | Las suyas y las de quienes ven | Todas | Todas | No |
| Armar y mandar | Desde su casilla, a los contactos que pueden editar | No | Desde su casilla | No |
| Pausar y cancelar | Las suyas | No | Todas | No |
| Reanudar | Las suyas | No | Las suyas | No |
| Prender, habilitar, topes | No | No | Sí | No |

Back office manda desde **su** casilla, no desde la de la persona que atiende.

## Desde Claude

`secuencias`, `secuencia_envios`, `secuencias_por_comercial`, `secuencia_guardar`, `secuencia_copiar`, `secuencia_borrar`, `secuencia_contactos`, `secuencia_vista_previa`,
`secuencia_prueba` (solo a la propia casilla), `secuencia_programar`, `secuencia_estado`, `secuencia_firma`, `secuencias_config` y
`secuencias_guardar_config` (administradores). Van por las rutas `/api/secuencias…`. «Escribir con Claude» no tiene herramienta: desde
el conector, el que escribe ya es Claude.

## Código

`src/worker/secuencias.ts` (todo), `secuenciasMail.ts` (armar el mail y leer rebotes, sin base), `secuenciasResultados.ts`, `secuenciasMcp.ts`, migraciones
`0214_secuencias_envio.sql` y `0215_secuencias_resultados.sql`, pruebas `test/secuencias.test.mjs` y `test/pantalla-secuencias*.test.mjs`. Usa los permisos de Gmail que el Hub ya tiene (mandar y leer).
