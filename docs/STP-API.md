# API para cargar las cotizaciones de formas.shop en Formas Hub

Guía para quien integra la tienda (STP). La idea: la comercial arma la cotización como siempre, elige de una lista a qué
negocio del Hub corresponde, y la tienda le manda la cotización con su link al Hub. Son dos pedidos.

- Dirección: `https://hub.formas.ar/hooks/stp`
- Los pedidos salen **del servidor de la tienda**, nunca del navegador: la clave no tiene que llegar a la página.
- Clave: en la cabecera `Authorization: Bearer <clave>`. Hay dos y las entrega Formas por separado:
  - **de prueba** (`fstp_prueba_…`): contesta con negocios inventados, valida igual que la de verdad y no guarda nada.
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
    { "numero": 900000001, "nombre": "Botellas para fin de año", "cliente": "Café del Puerto" },
    { "numero": 900000004, "nombre": "Cuadernos y lapiceras", "cliente": null }
  ],
  "pagina": 1,
  "hay_mas": false
}
```

Vienen solo los negocios abiertos que son suyos. Si el mail no es de nadie del Hub: `404` con `comercial_desconocida`.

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
  "link_pdf": "https://formas.shop/app/order-cotization/print/48213?pdfTemplate=cotizationDocumentV2Final",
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
| `cliente` | El nombre del cliente en la cotización. |
| `link` | Obligatorio. `https`, de formas.shop o stpo.com.ar. |
| `link_pdf` | Opcional, con las mismas reglas. |
| `moneda` | `ARS` (si no viene) o `USD`. |
| `estado` | `vigente` (si no viene) o `anulada`. |
| `actualizada` | Cuándo se cambió, con zona horaria. Si llega una más vieja que la guardada, no la pisa. |
| `productos` | Obligatorio, de 1 a 100. Cada uno con `nombre` y de 1 a 10 `opciones`: la cantidad y su precio unitario final **sin IVA**, con el logo incluido. Números, no textos. `sku` es opcional. |

```json
{ "ok": true, "resultado": "creada", "version": 1, "vinculada": true, "negocio": 900000001 }
```

- `resultado`: `creada`, `actualizada` (cambió algo: es una versión nueva de la misma), `sin_cambios` (ya estaba igual) o
  `mas_vieja` (ya había una más nueva).
- `vinculada: false`: se recibió bien, pero sin negocio. No hay que volver a mandarla: la comercial lo elige en el Hub.
- Mandar dos veces lo mismo no hace daño. Ante la duda, volver a mandar.

## Errores

Siempre con `{ "ok": false, "codigo": "…", "error": "…" }`.

| Código | `codigo` | Qué hacer |
|---|---|---|
| 400 | `dato_invalido` | Corregir el campo que dice `campo`. Mandarlo igual vuelve a fallar. |
| 401 | `clave_invalida` | Falta la clave, no es correcta o está apagada. |
| 404 | `comercial_desconocida` | Seguir sin elegir negocio. |
| 413 | `muy_grande` | Pasa de 200 KB. |
| 409, 429, 500 o sin respuesta | | Reintentar solo: al minuto, a los 5, a los 30 y después cada hora, hasta un día. Si viene `Retry-After`, esperar eso. |

## Para probar

Con la clave de prueba, los negocios inventados van del 900000001 al 900000004 y el mail `desconocida@formas.ar` contesta
como uno que no existe.

```bash
curl -H "Authorization: Bearer $CLAVE" "https://hub.formas.ar/hooks/stp/negocios?comercial=ana@formas.ar&buscar=mochilas"
curl -X POST -H "Authorization: Bearer $CLAVE" -H "Content-Type: application/json" -d @cotizacion.json https://hub.formas.ar/hooks/stp/cotizaciones
```

## Qué hace el Hub con cada cotización

(Para el equipo; `src/worker/cotizaciones.ts` y `stp.ts`.)

- En el negocio queda la tarjeta «Cotizaciones de formas.shop» con el link, los productos y las versiones, una nota en la
  actividad y «Cotización adjuntada al negocio» en Sí.
- El monto se carga solo si estaba vacío o si era el de una versión anterior de esa misma cotización, en pesos, con el
  negocio abierto y sin pedidos. Con varias cantidades, vale la más chica de cada producto («desde»).
- La etapa no se mueve sola: hay un botón para pasar a «Envío de cotización».
- Sin negocio, o con uno que no es de esa comercial, le llega un aviso y la ubica en Negocios → «Cotizaciones sin negocio».
- El mail se reconoce si es el del Hub o el mismo en otro dominio de Formas. Si no, un administrador elige de quién es en
  Configuración → Integraciones.
- Claves: se crean, apagan y prenden en Configuración → Integraciones. Cada una se muestra una sola vez.
