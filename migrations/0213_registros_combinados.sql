-- Los registros combinados en otro (merged_into), para que los chequeos de Salud del Hub los encuentren sin recorrer todos
-- los contactos, empresas, negocios y pedidos. Es parcial: solo ocupa por los combinados y no pesa al guardar el resto.
CREATE INDEX IF NOT EXISTS records_combinados ON records(merged_into) WHERE merged_into IS NOT NULL;
