-- Perfil Marketing (pedido de Rodrigo del 01/12/2026: «armemos un perfil para marketing y dáselo a Eros»). Qué ve y qué hace,
-- en src/worker/alcance.ts (esMarketing) y docs/PERFILES.md. No hace falta cambiar la tabla: la lista `perfiles` lo guarda y
-- `profile` queda como comercial (su CHECK no conoce Marketing; como con Back office).
-- Eros Presa deja de ser administrador y pasa a Marketing, con permiso «Edita».
UPDATE users SET role = 'member', profile = 'comercial', perfiles = '["marketing"]' WHERE id = 84378462 AND role = 'admin';
