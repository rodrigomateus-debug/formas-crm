-- Documentos: el % leído quedaba con decimales (33.333…) cuando las páginas no dividían justo; ahora se guarda entero.
UPDATE document_sessions SET pct_leido = CAST(pct_leido AS INTEGER) WHERE pct_leido != CAST(pct_leido AS INTEGER);
