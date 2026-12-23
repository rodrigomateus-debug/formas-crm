# Secuencias

Reemplazan las secuencias de HubSpot (pedido de Rodrigo del 22/12/2026): cada comercial le manda un mail personalizado, con su
catálogo, a muchos de sus contactos **desde su propia casilla**, y todo queda registrado en la ficha.

Se hace en 5 partes. **Esta es la 1, el envío**: se maneja desde Claude (conector); la pantalla es la parte 2, los resultados
la 3, los interesados la 4 y los varios pasos la 5. **Arranca apagada**: no sale nada hasta que un administrador la prende y
habilita a cada persona.

## Cómo sale una tanda

1. Se arma en borrador: asunto, texto (`{{nombre}}`, `{{empresa}}`, `{{catalogo}}`), catálogo de Documentos y contactos (por id,
   los de otra secuencia o los de un filtro de Contactos).
2. La vista previa muestra el mail, a cuántos sale y a quiénes no. Programarla pide la versión que se revisó: si cambió, avisa.
3. Sale de a pocos cada 5 minutos (cron de campañas), en días hábiles y en horario, con un tope por día y por casilla.
4. Cada mail queda en la ficha del contacto y de su empresa. El enlace personal al catálogo no se guarda en la ficha, para que
   mirarlo desde el Hub no cuente como una visita del cliente.

Valores de arranque (`settings.secuencias`, los cambia un administrador): 20 mails cada 5 minutos, 400 por día, de 9:30 a 17:30.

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

`secuencias`, `secuencia_envios`, `secuencia_guardar`, `secuencia_borrar`, `secuencia_contactos`, `secuencia_vista_previa`,
`secuencia_prueba` (solo a la propia casilla), `secuencia_programar`, `secuencia_estado`, `secuencia_firma`, `secuencias_config` y
`secuencias_guardar_config` (administradores). Van por las rutas `/api/secuencias…`.

## Código

`src/worker/secuencias.ts` (todo), `secuenciasMail.ts` (armar el mail y leer rebotes, sin base), `secuenciasMcp.ts`, migración
`0214_secuencias_envio.sql`, prueba `test/secuencias.test.mjs`. Usa los permisos de Gmail que el Hub ya tiene (mandar y leer).
