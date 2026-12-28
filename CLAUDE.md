# Formas Hub (formas-crm)

- El repositorio es público: nunca subir datos de clientes (ni en código, ni en pruebas, ni en docs).
- **Antes de tocar código, leer [docs/BUGS.md](docs/BUGS.md)**: los bugs que ya pasaron, por qué y qué cuidar para que no
  vuelvan. Si el PR arregla un bug, suma o completa su entrada ahí (causa, arreglo, qué cuidar y la prueba que lo cuida).
- **Antes de sumar o cambiar una función o una pantalla, leer [docs/PRODUCTO.md](docs/PRODUCTO.md) y [docs/DISENO.md](docs/DISENO.md)**:
  las reglas de producto y de diseño, cortas. Si aparece una regla nueva, el mismo PR la suma ahí.
- **Todo lo nuevo tiene que poder manejarse desde el conector de Claude del Hub** (`src/worker/mcp.ts`), con los mismos
  permisos de perfil y validaciones que la pantalla. Cada PR de una función nueva suma sus herramientas (usando
  `llamarApi` de `src/worker/mcpPuente.ts`, que pasa por las rutas de `api.ts`) o explica por qué no aplica. Ver
  [docs/CLAUDE.md](docs/CLAUDE.md#todo-el-hub-desde-claude-regla-del-04122026).
- Cada PR dice en qué perfiles aparece lo nuevo y quién puede ver, crear, editar o borrar ([docs/PERFILES.md](docs/PERFILES.md)).
- **Beta** (regla del 23/12/2026, [docs/BETA.md](docs/BETA.md)): una función nueva que se publica sin terminar o sin probar con uso real se
  suma a `src/worker/betaLista.ts`, con lo que tiene que pasar para darla por terminada, y lleva `<Beta de="clave" />` en el menú y
  el título. No va en arreglos ni cambios chicos. El PR que completa algo pendiente lo marca `hecho: true`. Sacarla lo decide solo Rodrigo.
- Pruebas de punta a punta: `npm run dev` y, en otra terminal, `npm test` (ver README).
- **Antes de abrir un PR, revisar todo lo que afecta** (pedido de Rodrigo del 17/12/2026: «que no sea que me tengo que
  dar cuenta yo»). Buscar con grep todos los lugares que usan lo que se toca, no solo la pantalla pedida: las listas
  (`ObjectIndex.tsx`: Contactos, Empresas, Negocios y Pedidos; `Produccion.tsx`), la celular, el conector, los perfiles.
  Probar también con datos guardados antes del cambio (vistas, registros o configuraciones a las que les faltan campos
  nuevos). Sumar una prueba del caso cuando se pueda; si es de pantalla, en `test/pantalla-*.test.mjs` (Playwright, corre en CI). El PR lleva una sección «Qué más revisé» con lo controlado y lo
  que no se pudo probar.
- **Tablas** (regla del 17/12/2026, [docs/TABLAS.md](docs/TABLAS.md)): toda lista en tabla se ordena por cualquier columna
  (`useOrden` + `ThOrden` de `web/src/tablas.tsx`), tiene buscador, encabezado fijo, el total en la barra de abajo,
  mensaje cuando está vacía, vistas o al menos el orden guardado, y anda en el celular. `test/tablas-regla.test.mjs`
  falla si una tabla nueva no se puede ordenar. Botones: [docs/BOTONES.md](docs/BOTONES.md).
