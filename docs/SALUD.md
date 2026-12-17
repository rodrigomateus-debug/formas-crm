# Salud del Hub

Pedido de Rodrigo del 17/12/2026: «¿hacemos un sistema de chequeo de bugs que se autosolucionen?». Varios errores los
encontraba él antes que nosotros. El sistema va en cuatro partes, un PR cada una:

1. **Registro de errores** (este documento, `src/worker/errores.ts`).
2. Chequeos de datos de madrugada (huérfanos, archivados que siguen referenciados, duplicados).
3. Prueba de humo en producción después de cada deploy.
4. Una tarea programada de Claude (de lunes a viernes) que lee lo que juntan las partes 1 a 3, abre un PR con el arreglo
   y su prueba y le avisa a Rodrigo. **Nunca mergea**: lo que llega a main sigue necesitando su «pasalo a main». Los
   arreglos de datos los propone y espera su OK (decisión de Rodrigo del 17/12/2026).

## Parte 1: registro de errores

Cada error queda en la tabla `hub_errores`, agrupado por **firma**: origen + ruta + mensaje, sin las palabras que tienen
números (ids, números de pedido o de PDV, fechas). Así «Pedido 31923 no encontrado» y «Pedido 32087 no encontrado»
son uno solo, con cuántas veces pasó, la primera y la última vez, quiénes lo tuvieron (hasta 20) y el último detalle (stack).

| Origen | De dónde sale |
| --- | --- |
| Servidor | Una ruta que contestó 500 (`app.onError` en `index.ts`). Los 400/403/404 son respuestas, no errores. |
| Pantalla | Algo que se rompió en el navegador: `web/src/errores.ts` (errores y promesas sin atrapar) y `ErrorPantalla.tsx` (una pantalla que no se pudo dibujar, que ahora muestra «Algo falló en esta pantalla» con «Recargar» en vez de quedar en blanco). |
| Tarea programada | Lo que falla en el cron (`safe` en `index.ts`), con la corrida en que pasó. |
| Claude | Una herramienta del conector que falló por algo que no es un permiso o una validación (`mcp.ts`). |

Para no sumar ruido ni carga:

- Con la base sobrecargada no se anota nada (los 429 de «mucha carga» no son errores del código, y escribir sería
  sumarle carga). Anotar nunca rompe lo que se estaba haciendo.
- En cada instancia del Worker, el mismo error se escribe como mucho una vez cada 15 segundos; las veces que no se
  escribieron se suman en la próxima.
- La pantalla avisa el mismo error una sola vez por página abierta, como mucho 10, y no avisa lo que no es del Hub
  (extensiones, «Script error.», el aviso del ResizeObserver, «Sin conexión»). Los errores de la API no los avisa la
  pantalla: si fueron del servidor, ya los anotó él.
- Lo que va después de «?» en la ruta no se guarda (puede tener datos).
- Una vez por día (4:10 de Buenos Aires) se borran los resueltos de hace más de 60 días y los que no pasan hace 90.

Marcar **Resuelto** (con una nota, por ejemplo el PR) lo saca de «Abiertos». Si vuelve a pasar, se reabre solo y dice
«Volvió a pasar».

### Quién lo ve

- **Configuración → Salud del Hub**: solo administradores (como toda Configuración). Ven y marcan resuelto o reabren.
- **Avisar un error de la pantalla** (`POST /api/errores`): cualquier usuario con sesión, también «Solo mira», Depósito
  y quien está en «Ver como» (se anota a la persona de verdad). No cambia datos.
- **Claude** (`saludMcp.ts`): `salud_errores` (la lista, con `estado` y `origen`) y `salud_error_marcar` (resuelto o
  reabrir, con nota). Solo administradores, por las mismas rutas que la pantalla.

Prueba: `test/salud-errores.test.mjs` (usa `GET /api/salud/probar-error`, que solo existe en desarrollo).
