-- Cambiar de empresa desde el menú del usuario (pedido de Rodrigo del 23/12/2026; src/worker/otrosHubs.ts, docs/EMPRESAS.md): los
-- usuarios con esta marca ven el pase al Hub de la otra empresa del grupo. Se da en Configuración → Usuarios.
-- Arrancan con la marca Rodrigo Mateus y Eros Presa (en una base nueva, el primer administrador: auth.ts).
ALTER TABLE users ADD COLUMN cambia_empresa INTEGER NOT NULL DEFAULT 0;
UPDATE users SET cambia_empresa = 1 WHERE id IN (1, 84378462);
