# Arquitectura: por qué Cloudflare Workers + D1, y hasta dónde llega

Evaluado el 30/10/2026 antes de publicar, con una prueba de carga sobre el volumen proyectado a 5 años.

## Volumen

| | Hoy en HubSpot | Ritmo actual | Proyección a 5 años (prueba) |
|---|---|---|---|
| Contactos | 10.450 | ~300 leads de LinkedIn + ~200 otros por mes | 60.000 |
| Empresas | 2.011 | ~100 por mes | 10.000 |
| Negocios | 9.686 | ~500 por mes | 40.000 |
| Actividades (mails, tareas, notas…) | ~53.000 | 4.000 a 6.000 por mes | 400.000 |

Es un volumen chico para una base SQLite: la prueba ocupó **385 MB** contra un límite de 10 GB por base de D1. Con
mails más largos que los de la prueba, del orden de 1 GB en 5 años.

## Tiempos medidos con el volumen de 5 años (servidor local, mediana de 5 pedidos)

| Pantalla o pedido | Tiempo |
|---|---|
| Ficha de empresa, línea de tiempo, listas sin filtro, negocios de una vendedora | 13 a 30 ms |
| Tablero de negocios (pipeline completo) | 128 ms (era 1.078 ms; se juntó en 2 consultas) |
| Tareas vencidas del equipo, API para los tableros | 140 ms |
| Búsqueda global | 260 ms (era 528 ms) |
| Filtros por propiedad y búsqueda de texto en 60.000 contactos | ~280 ms |
| Inicio con los números de todo el equipo | 286 ms |

## Decisión: quedarse en Cloudflare

- **Es el stack que ya usan.** Tablero de Formas Shop, Formas Studio y formas-tablero están en Cloudflare con el mismo
  Access: mismo ingreso, mismas credenciales, mismo despliegue por GitHub Actions.
- **Costo y mantenimiento.** Entra en el plan Workers Paid (US$5 por mes, que ya se usa). Sin servidores que actualizar.
- **Capacidad y concurrencia.** La prueba original confirmó que los datos entran en D1. Las solicitudes de
  pantalla y los procesos de fondo comparten la cola de esa base. Hay que medir los picos durante el uso
  diario para saber cuánto margen queda.
- **Portabilidad.** El respaldo de D1 contiene SQL de SQLite. Hay consultas en muchos módulos del Worker,
  desde Pedidos hasta las integraciones. Para migrar se necesitan conversiones y pruebas por módulo.

### Lo que se hizo por la latencia desde Argentina

D1 no tiene región en Sudamérica (la más cercana es la costa este de EE. UU.). Si el Worker corriera en Buenos
Aires, cada consulta cruzaría el continente. Por eso:
- **Smart Placement** (`placement` en `wrangler.jsonc`): el Worker corre al lado de la base; cada pantalla hace un
  solo viaje largo (navegador → Worker, ~130 ms) y las consultas son locales.
- **Pocas consultas por pantalla:** el tablero usa 2; las listas, 2 en un solo viaje (`db.batch`).

### Alternativas evaluadas

| Opción | A favor | En contra | Cuándo convendría |
|---|---|---|---|
| **Postgres administrado** (Supabase o Neon en São Paulo) + Workers | Base en la región, índices sobre JSON (GIN), búsqueda de texto completa, mejor para reportes pesados | Otro proveedor y otra cuenta, ~US$25/mes, conexión por Hyperdrive, migrar las consultas | Si el CRM pasa de ~1 millón de actividades o se necesitan reportes analíticos pesados dentro del CRM (hoy los hacen los tableros) |
| **CRM de código abierto** (Twenty, EspoCRM, Odoo CRM) en un servidor | Trae de fábrica sincronización de mails y calendario, workflows, permisos | Hay que mantener un servidor (Docker, actualizaciones, backups), personalizarlo para Darwin, los tableros y el MCP de Claude cuesta más que hacerlo propio, el diseño no es el de Formas | Si el objetivo fuera tener funciones genéricas de CRM sin desarrollar, no un CRM a medida integrado con Darwin y Claude |
| **Seguir en HubSpot** | Cero desarrollo | Costo por usuario, datos e integraciones atados a su API y sus límites | — |

## Cuándo revisar esta decisión (señales concretas)

1. La base pasa de 5 GB (hoy D1 permite 10 GB): primero archivar mails viejos fuera de la base; si no alcanza, Postgres.
2. Los filtros por propiedad o la búsqueda pasan de 1 segundo: agregar índices sobre las propiedades más filtradas
   (SQLite permite índices sobre `json_extract`) y búsqueda FTS5 (D1 la soporta). Es un cambio chico, sin migrar.
3. Los avisos de sobrecarga persisten mientras las consultas ya usan índices y el mantenimiento deja libres
   los horarios de mayor demanda. Unas pocas consultas costosas pueden demorar a todos los usuarios.

## Revisión del 22/12/2026

**Decisión provisional.** Mantener D1 como única base operativa y separar el
[mantenimiento](SALUD.md#trabajo-que-se-puede-postergar). Después de la publicación comparar al menos
dos días hábiles completos de actividad similar, con las mismas rutas y horarios. Descartar el día
del cambio porque el informe mezcla versiones. En Salud del Hub o `salud_base` mirar juntos los
intentos, los motivos de sobrecarga, las consultas más costosas de cada pico y las tareas postergadas.

| Señal | Decisión |
|---|---|
| Menos de 0,1 % de intentos de pantalla con D1 ocupada, 95 % de lecturas exitosas en menos de 1 s y 95 % de acciones exitosas en menos de 500 ms | Seguir en D1 y revisar periódicamente el crecimiento y las postergaciones. |
| Falla un objetivo y hay una consulta o proceso dominante | Corregir ese acceso y repetir la medición. Separar las esperas de servicios externos del tiempo en la base. |
| Persisten rechazos de D1 con consultas cortas e indexadas, especialmente al coincidir lecturas y escrituras | Probar PostgreSQL administrado con Hyperdrive en un entorno aislado. Reproducir el volumen, la concurrencia y la distribución de rutas con datos sintéticos. |

### Ensayo local de Pedidos

Desde la raíz con Node 24, ejecutar `node scripts/ensayo-pedidos.mjs`. Genera 20.000 pedidos
sintéticos con 60.000 renglones y 44.000 filas de Producción. Mide en SQLite la selección anterior
al azar y el SQL del Worker con el índice 0209, incluido el avance por 30 tandas de dos candidatos.
Se mide solo la selección. La latencia de D1, el cálculo de los vínculos y la carga de una pantalla
requieren mediciones aparte.

Para verificar el mismo conjunto y orden de candidatos en PostgreSQL, usar una instancia local de
pruebas con acceso por socket Unix a la base `postgres`. Ajustar la ruta del socket y el usuario local.
El cliente opcional queda fuera del proyecto.

```sh
deps=$(mktemp -d)
npm install --prefix "$deps" --no-save --ignore-scripts pg@8
PGHOST=/var/run/postgresql NODE_PATH="$deps/node_modules" node scripts/ensayo-pedidos.mjs --postgres-local
```

En PostgreSQL 17.12 coincidieron los 2.000 candidatos y su orden. El plan utilizó el índice parcial de
renglones y el de Producción por pedido. El ensayo usa tablas temporales con las columnas necesarias
y revierte la transacción. Verifica portabilidad de esta consulta. En una segunda prueba local, ocho lectores hicieron 1.000 lecturas de los renglones y artículos de
pedidos mientras otra conexión actualizaba estados en 80 tandas y una décima recorría 30 tramos de
mantenimiento. Se verificaron los recuentos de todas las lecturas. Queda medir la latencia desde el
Worker y la carga de las rutas completas con una distribución de tráfico representativa.

### Qué implica migrar

- Inventariar las consultas y los lotes de D1 por módulo. Convertir parámetros, índices forzados,
  JSON, fechas, disparadores y reemplazos de filas. Preservar la atomicidad de cada `db.batch`
  con transacciones, incluyendo los cambios simultáneos y los reintentos.
- Empezar con lecturas de Pedidos sobre una copia aislada. Comparar IDs, permisos, orden y contadores
  por perfil con las respuestas actuales. Probar también las rutas del conector y de Prioridades.
- Antes de habilitar escrituras, ensayar una restauración, reconciliar cambios pendientes y probar
  la vuelta atrás. Mantener un solo origen de escrituras. Volver a D1 después de aceptar cambios en
  PostgreSQL exigiría trasladar y verificar primero esos cambios.
