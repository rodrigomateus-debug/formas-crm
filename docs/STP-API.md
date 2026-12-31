# API para cargar las cotizaciones de formas.shop en Formas Hub

Guía para quien integra la tienda (STP). La idea: la comercial arma la cotización como siempre, elige de una lista a qué
negocio del Hub corresponde, y la tienda le manda al Hub la cotización con su
link y, cuando se genera, el PDF.

- Dirección: `https://hub.formas.ar/hooks/stp`
- Los pedidos salen **del servidor de la tienda**, nunca del navegador: la clave no tiene que llegar a la página.
- Clave: en la cabecera `Authorization: Bearer <clave>`. Hay dos y las entrega Formas por separado:
  - **de prueba** (`fstp_prueba_…`): contesta con negocios inventados, valida igual que la de verdad y no toca ningún
    negocio. Lo que se manda con ella queda 7 días a la vista de los administradores del Hub, para revisar juntos que llegue bien.
  - **de verdad** (`fstp_…`): solo para producción.
- Hasta 120 pedidos por minuto en total.

## 1. Los negocios de la comercial

```
GET /hooks/stp/negocios?comercial=ana@formas.ar&buscar=botellas
```

| Parámetro | |
|---|---|
| `comercial` | Obligatorio. El mail con el que entró a la tienda quien hace la cotización. |
| `buscar` | Opcional. Parte del nombre, del cliente o del número. Conviene mandarlo unos 300 ms después de la última tecla. |
| `pagina` | Opcional, desde 1. Vienen de a 20, primero los de actividad más reciente. |

```json
{
  "ok": true,
  "negocios": [
    { "numero": 900000001, "nombre": "Botellas para fin de año", "cliente": "Café del Puerto", "empresa": "Café del Puerto S.R.L.", "url": "https://hub.formas.ar/deals/900000001" },
    { "numero": 900000004, "nombre": "Cuadernos y lapiceras", "cliente": null, "empresa": null, "url": "https://hub.formas.ar/deals/900000004" }
  ],
  "pagina": 1,
  "hay_mas": false
}
```

Vienen solo los negocios abiertos de esa comercial. `url` abre el negocio en el Hub: es para mostrar «Ver negocio en el Hub». Si el mail no es de nadie del Hub: `404` con `comercial_desconocida`.

**Completar «Razón Social» con `empresa`.** Es la razón social de la empresa del negocio o, si el Hub no la tiene, su nombre. Viene
`null` si el negocio no tiene empresa. `cliente` es para mostrar en la lista: puede ser el nombre de una persona, no usarlo para
este campo. Al elegir un negocio:

| `empresa` | «Razón Social» en la cotización | Qué hacer |
|---|---|---|
| Tiene dato | Vacía | Completarla sola. |
| Tiene dato | Con otro texto | Preguntar si la reemplaza, mostrando las dos. Si dice que no, queda como estaba. |
| Tiene dato | Con el mismo texto | Nada. |
| `null` | Cualquiera | Nada: no borrar lo que haya. |

El campo sigue siendo de texto libre: después se puede editar. Lo que quede escrito es lo que va en `cliente` al mandar la
cotización.

**El selector no tiene que trabar la cotización.** Si el Hub no contesta en 5 segundos o da error, la comercial sigue sin
elegir y la cotización se manda con `negocio: null`: después elige el negocio en el Hub.

## 2. Mandar la cotización

Al generarla, y de nuevo cada vez que cambia. Siempre completa, con el mismo `id`.

```
POST /hooks/stp/cotizaciones
Content-Type: application/json
```

```json
{
  "id": "48213",
  "numero": "48213",
  "comercial": "ana@formas.ar",
  "negocio": 900000001,
  "cliente": "Café del Puerto",
  "link": "https://formas.shop/app/order-cotization/detail/48213",
  "moneda": "ARS",
  "estado": "vigente",
  "actualizada": "2026-12-23T15:04:05-03:00",
  "productos": [
    {
      "sku": "BOT-500",
      "nombre": "Botella térmica 500 ml",
      "opciones": [
        { "cantidad": 30, "precio_unitario": 9800 },
        { "cantidad": 100, "precio_unitario": 9100 }
      ]
    }
  ]
}
```

| Campo | |
|---|---|
| `id` | Obligatorio. El identificador de la cotización en la tienda. No cambia nunca: es lo que evita duplicarla. |
| `numero` | El que ve la comercial. Si no viene, se usa el `id`. |
| `comercial` | Obligatorio. El mismo mail del pedido anterior. |
| `negocio` | El `numero` que eligió, o `null`. |
| `cliente` | La «Razón Social» de la cotización, como quedó escrita, o `null` si está vacía. |
| `link` | Obligatorio. El que abre directo **esa** cotización en la tienda, también si primero hay que iniciar sesión. `https`, de formas.shop, noestres.com.ar o stpo.com.ar (también sus subdominios). Con la clave de prueba se aceptan también los links de DEV, con o sin `https`. |
| `moneda` | `ARS` (si no viene) o `USD`. |
| `estado` | `vigente` (si no viene) o `anulada`. |
| `actualizada` | Cuándo se cambió, con zona horaria. Si llega una más vieja que la guardada, no la pisa. |
| `productos` | Obligatorio, de 1 a 100. Todas las alternativas que se cotizaron, sin sumarlas ni elegir una. Cada uno con `nombre` y de 1 a 10 `opciones`: la cantidad y su precio unitario final **sin IVA**, con el logo incluido. Números, no textos. `sku` es opcional. |

```json
{ "ok": true, "resultado": "creada", "version": 1, "vinculada": true, "negocio": 900000001, "negocio_url": "https://hub.formas.ar/deals/900000001" }
```

- `resultado`: `creada`, `actualizada` (cambió algo: es una versión nueva de la misma), `sin_cambios` (ya estaba igual) o
  `mas_vieja` (ya había una más nueva).
- `vinculada: false`: se recibió bien, pero sin negocio. No hay que volver a mandarla: la comercial lo elige en el Hub.
- Un negocio puede tener muchas cotizaciones: cada una con su `id`.
- Mandar dos veces lo mismo no hace daño. Ante la duda, volver a mandar.

## 3. Mandar el PDF

Cuando la comercial toca «Generar PDF», después de mandar la cotización. El cuerpo es el archivo, tal cual: ni JSON, ni
base64, ni formulario.

```
POST /hooks/stp/cotizaciones/48213/pdf
Content-Type: application/pdf
```

```json
{ "ok": true, "resultado": "guardado", "version": 1, "negocio": 900000001, "negocio_url": "https://hub.formas.ar/deals/900000001" }
```

- `48213` es el `id` de la cotización. Si el Hub todavía no la tiene, contesta `404` con `cotizacion_desconocida`: primero la
  cotización y después su PDF.
- Hasta 15 MB por archivo y 500 por día.
- Si se genera otra vez, mandarlo otra vez: queda el último (`reemplazado`). Si la cotización cambió, el PDF anterior queda
  guardado con la versión anterior.
- Se acepta también sin negocio elegido. Generar el PDF en la tienda no tiene que esperar la respuesta del Hub.

## 4. El link al negocio

`negocio_url` viene en las respuestas de 2 y 3. Como la comercial puede elegir o cambiar el negocio en el Hub, al abrir la
cotización en la tienda conviene preguntar cuál es:

```
GET /hooks/stp/cotizaciones/48213
```

```json
{ "ok": true, "vinculada": true, "negocio": 900000001, "negocio_url": "https://hub.formas.ar/deals/900000001", "pdf": true }
```

Con `negocio_url`, mostrar «Ver negocio en el Hub» en una pestaña nueva. Si viene `null`, no mostrar nada.

## Errores

Siempre con `{ "ok": false, "codigo": "…", "error": "…" }`.

| Código | `codigo` | Qué hacer |
|---|---|---|
| 400 | `dato_invalido` | Corregir el campo que dice `campo`. Mandarlo igual vuelve a fallar. |
| 401 | `clave_invalida` | Falta la clave, no es correcta o está apagada. |
| 404 | `comercial_desconocida` | Seguir sin elegir negocio. |
| 404 | `cotizacion_desconocida` | Mandar primero la cotización. |
| 413 | `muy_grande` | La cotización pasa de 200 KB o el PDF de 15 MB. |
| 409, 429, 500 o sin respuesta | | Reintentar solo: al minuto, a los 5, a los 30 y después cada hora, hasta un día. Si viene `Retry-After`, esperar eso. |

## Para probar

Con la clave de prueba, los negocios inventados van del 900000001 al 900000004 y el mail `desconocida@formas.ar` contesta
como uno que no existe.

```bash
curl -H "Authorization: Bearer $CLAVE" "https://hub.formas.ar/hooks/stp/negocios?comercial=ana@formas.ar&buscar=mochilas"
curl -X POST -H "Authorization: Bearer $CLAVE" -H "Content-Type: application/json" -d @cotizacion.json https://hub.formas.ar/hooks/stp/cotizaciones
curl -X POST -H "Authorization: Bearer $CLAVE" -H "Content-Type: application/pdf" --data-binary @cotizacion.pdf https://hub.formas.ar/hooks/stp/cotizaciones/48213/pdf
```

## Qué hace el Hub con cada cotización

(Para el equipo; `src/worker/cotizaciones.ts` y `stp.ts`.)

- Con la clave de prueba: Configuración → Integraciones, «Últimos envíos de prueba» (o `stp_pruebas` en el conector), muestra el JSON que llegó y
  lo que se contestó. Se guardan los últimos 100, hasta 7 días. Con la de verdad, el cuerpo no se guarda.
- Con la clave de verdad, ahí mismo «Rechazadas en los últimos 30 días» (o `stp_rechazos`): qué cotización o PDF no se aceptó, por qué y si
  después entró. No guarda lo que traía. No aparece lo que se corta antes: una clave mala o apagada (401) y el freno de pedidos por
  minuto; ni, a veces, un rechazo por base ocupada, porque tampoco se lo pudo anotar.

- En el negocio queda la tarjeta «Cotizaciones de formas.shop» con el link, el PDF, los productos y las versiones, una nota en la
  actividad y «Cotización adjuntada al negocio» en Sí.
- **Productos cotizados** (29/12/2026, `cotizados.ts` y `cotizadosCalc.ts`): la tarjeta, la ficha, la vista previa y el celular muestran
  qué se cotizó, sin repetir. Se calcula al leer, de la última versión de cada cotización vigente: una versión nueva reemplaza sus
  productos sola y varias cotizaciones se suman. Cada producto se reconoce por su SKU; sin SKU o con uno genérico, por el nombre;
  una prenda en varios talles es un producto. La foto sale por SKU (`stp_imagenes` y la ficha), la tienda no la manda.
- Con pedido: **vendido** si está en alguno de los pedidos del negocio que no estén anulados (mismo SKU, otro talle de la misma prenda
  o, si a uno le falta el SKU, el mismo nombre). **Confirmar** si queda en el pedido algo parecido: lo contesta la comercial
  (`cotizado_resultados`). **No vendido** lo demás, y todo si el negocio se perdió. Si falta que lleguen los productos de un pedido, no se da
  nada por perdido. Un servicio no cuenta. Lo que está en el pedido y no se cotizó se lista abajo.
- El monto no se carga solo: las opciones no se suman. La comercial marca una cantidad de cada producto que va y esa suma es
  el monto; con varias cotizaciones, vale la última que marcó. Con pedidos, el monto sale de los pedidos.
- Si la misma cantidad viene con dos precios (uno y dos logos), son dos opciones distintas. Si cambian los productos, la moneda o
  el negocio, lo elegido se borra y hay que volver a marcar; el monto del negocio no se toca.
- Con el negocio archivado, a la tienda se le contesta sin negocio y la cotización vuelve a «Cotizaciones sin negocio».
- Asignar un mail pasa sus cotizaciones de a 20 por pedido; la pantalla sigue sola hasta terminar.
- Los PDF van a R2 (`cotizaciones/…`), uno por versión.
- La etapa no se mueve sola: hay un botón para pasar a «Envío de cotización».
- Sin negocio, o con uno que no es de esa comercial, le llega un aviso en la campanita (uno por cotización, sin mail) y queda en
  «Cotizaciones sin negocio», en su Inicio y en Negocios, en compu y celular. Cada una ve las suyas y las de quienes atiende; los
  administradores, las de todos. Al resolverla, el aviso queda leído solo; sin ninguna, no se muestra nada.
- «Crear negocio» abre el alta con el nombre, la comercial, su pipeline y la empresa (si hay una sola que se llama igual). Antes
  avisa si hay un negocio abierto que puede ser el mismo (misma empresa, mismo cliente o casi los mismos productos) o si la empresa
  es de otra persona (`src/worker/cotizacionesSugerencias.ts`). El monto queda vacío hasta que ella marque lo más probable.
- Una convertida en pedido sigue `vigente`; si después la borran en la tienda, STP no manda nada y el Hub queda como está.
- El mail se reconoce si es el del Hub o el mismo en otro dominio de Formas. Si no, un administrador elige de quién es en
  Configuración → Integraciones.
- Claves: se crean, apagan y prenden en Configuración → Integraciones. Cada una se muestra una sola vez.
