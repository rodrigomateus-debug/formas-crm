-- Apodo de cada usuario (pedido de Rodrigo del 17/12/2026): con el que lo saluda el Hub («Hola, …» del Inicio, los mails de
-- avisos y la charla semanal). Lo cargan los administradores en Configuración → Usuarios y cada uno desde su menú. Sin apodo,
-- el saludo usa el primer nombre. Los apodos son datos de cada persona: se cargan desde el Hub o el conector, no acá.
ALTER TABLE users ADD COLUMN apodo TEXT;
