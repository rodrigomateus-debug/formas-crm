-- Documentos: «Me gustó esto» en el visor (pedido de Rodrigo del 03/12/2026, documentos.ts).
-- Cada «me gustó» es una página de una visita: la imagen de esa página (R2) va en el enlace que el cliente le manda a su
-- comercial por WhatsApp o mail, y queda en el reporte del documento (qué páginas gustaron más y a quién).
CREATE TABLE document_likes (
  id TEXT PRIMARY KEY,                          -- va en el enlace que se comparte (/d/<token>/g/<id>)
  session_id TEXT NOT NULL REFERENCES document_sessions(id),
  link_id INTEGER NOT NULL REFERENCES document_links(id),
  document_id INTEGER NOT NULL REFERENCES documents(id),
  pagina INTEGER NOT NULL,
  imagen_key TEXT,                              -- la página como JPG, en R2 (DOCUMENTOS)
  canal TEXT,                                   -- por dónde lo mandó: 'whatsapp' | 'mail' | 'compartir'
  nota_id INTEGER,                              -- el evento en la ficha
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (session_id, pagina)
);
CREATE INDEX document_likes_documento ON document_likes(document_id, pagina);

-- El WhatsApp de cada usuario (Configuración → Usuarios): el botón del visor le escribe directo al comercial.
ALTER TABLE users ADD COLUMN whatsapp TEXT;
