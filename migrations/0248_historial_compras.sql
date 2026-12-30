-- Historial de compras de cada empresa (docs/CLIENTES.md): lo que compró año por año y cuánto se puede recuperar. Lo calcula cada
-- mañana scripts/clientes.mjs; las pantallas solo leen el resumen guardado.
CREATE TABLE empresa_compras_anio (
  company_id INTEGER NOT NULL REFERENCES records(id),
  anio INTEGER NOT NULL,
  pedidos INTEGER NOT NULL,
  usd INTEGER NOT NULL,      -- neto sin IVA, cada compra al dólar MEP de su día
  PRIMARY KEY (company_id, anio)
) WITHOUT ROWID;
INSERT OR IGNORE INTO properties (object_type, name, label, type, options, group_name, description, display_order, system, read_only, in_create_form, required)
  VALUES ('company', 'pedidos_12m', 'Pedidos en 12 meses', 'number', '[]', 'Compras', 'Pedidos de venta de los últimos 12 meses.', 905, 1, 1, 0, 0);
INSERT OR IGNORE INTO properties (object_type, name, label, type, options, group_name, description, display_order, system, read_only, in_create_form, required)
  VALUES ('company', 'mejor_ano_usd', 'Mejor año (US$)', 'currency', '[]', 'Compras', 'Lo que compró en el año en que más compró. Neto sin IVA, cada compra al dólar MEP de su día (así se comparan años distintos).', 905, 1, 1, 0, 0);
INSERT OR IGNORE INTO properties (object_type, name, label, type, options, group_name, description, display_order, system, read_only, in_create_form, required)
  VALUES ('company', 'por_recuperar_usd', 'Por recuperar (US$)', 'currency', '[]', 'Compras', 'Su mejor año menos lo que compró en los últimos 12 meses: ordenando de mayor a menor, primero los que compraban mucho y dejaron.', 905, 1, 1, 0, 0);
-- Nombres cortos, para que el encabezado no se corte en una notebook.
UPDATE properties SET label = 'Pedidos en total', description = 'Pedidos de venta desde 2017. Entre enero de 2020 y marzo de 2023 se cuentan facturas.' WHERE object_type = 'company' AND name = 'cantidad_de_compras';
UPDATE properties SET label = 'Compró en total (US$)', description = 'Todo lo que compró desde 2017. Neto sin IVA, cada compra al dólar MEP de su día (así se comparan años distintos).' WHERE object_type = 'company' AND name = 'compra_historica_usd';
UPDATE properties SET label = 'Compró en 12 meses (US$)', description = 'Los últimos 12 meses. Neto sin IVA, cada compra al dólar MEP de su día (así se comparan años distintos).' WHERE object_type = 'company' AND name = 'compra_12m_usd';
UPDATE properties SET label = 'Primera compra', description = 'Desde mayo de 2017: planilla de Corporate, facturas desde 2020 y pedidos de Finnegans desde abril de 2023.' WHERE object_type = 'company' AND name = 'fecha_primera_compra';

-- Quien guardó su «Todos» o «Míos» de Empresas con lo comprado en 12 meses ve al lado las dos columnas nuevas. Si las saca
-- y guarda, no vuelven. Las vistas con nombre quedan como las armó cada uno.
UPDATE view_defaults SET config = json_set(config, '$.columns', json(replace(json_extract(config, '$.columns'),
    '"compra_12m_usd"', '"compra_12m_usd","compra_historica_usd","por_recuperar_usd"')))
WHERE object_type = 'company' AND json_valid(config)
  AND EXISTS (SELECT 1 FROM json_each(view_defaults.config, '$.columns') WHERE value = 'compra_12m_usd')
  AND NOT EXISTS (SELECT 1 FROM json_each(view_defaults.config, '$.columns') WHERE value IN ('compra_historica_usd', 'por_recuperar_usd'));
