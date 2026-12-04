# Formas Hub (formas-crm)

- El repositorio es público: nunca subir datos de clientes (ni en código, ni en pruebas, ni en docs).
- **Todo lo nuevo tiene que poder manejarse desde el conector de Claude del Hub** (`src/worker/mcp.ts`), con los mismos
  permisos de perfil y validaciones que la pantalla. Cada PR de una función nueva suma sus herramientas (usando
  `llamarApi` de `src/worker/mcpPuente.ts`, que pasa por las rutas de `api.ts`) o explica por qué no aplica. Ver
  [docs/CLAUDE.md](docs/CLAUDE.md#todo-el-hub-desde-claude-regla-del-04122026).
- Cada PR dice en qué perfiles aparece lo nuevo y quién puede ver, crear, editar o borrar ([docs/PERFILES.md](docs/PERFILES.md)).
- Pruebas de punta a punta: `npm run dev` y, en otra terminal, `npm test` (ver README).
