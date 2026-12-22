-- Email marketing (pedido de Rodrigo del 17/12/2026): «Eros tiene completa libertad para aprobar sus propias campañas ya
-- que es el gerente de marketing». Hasta ahora una campaña la aprobaba siempre otra persona (campanas.ts, puedeAprobar).
-- Pasa a ser un permiso por usuario, «Aprueba sus propias campañas», que da un administrador (Marketing → Campañas, o el
-- conector con marketing_aprueba_propias). Solo cuenta para Marketing y administradores, que son los que aprueban.
ALTER TABLE users ADD COLUMN aprueba_propias_campanas INTEGER NOT NULL DEFAULT 0;

-- Hoy el único usuario con el perfil Marketing es el gerente de marketing: arranca con el permiso.
UPDATE users SET aprueba_propias_campanas = 1
  WHERE deleted_at IS NULL AND perfiles LIKE '%"marketing"%';
