-- Documentos con tracking (pedido de Rodrigo del 01/12/2026; fase 1 de docs/DOCUMENTOS.md): reemplaza Documentos de HubSpot.
-- El PDF vive en R2 (binding DOCUMENTOS); acá, la biblioteca, un enlace por destinatario, cada visita y el tiempo por página.
-- Ver src/worker/documentos.ts y el visor público en web/visor (/d/<token>).
CREATE TABLE documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre TEXT NOT NULL,
  categoria TEXT NOT NULL DEFAULT 'otro' CHECK (categoria IN ('catalogo', 'propuesta', 'otro')),
  r2_key TEXT NOT NULL,              -- el archivo en R2
  archivo TEXT NOT NULL,             -- nombre original del archivo
  size INTEGER,
  paginas INTEGER,                   -- lo cuenta la pantalla al subirlo (PDF.js) y lo corrige el visor si no coincide
  owner_id INTEGER,                  -- quién lo subió (propietario)
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT,
  archived_at TEXT                   -- quitado de la biblioteca (el archivo queda en R2 y sus enlaces dejan de andar)
);

-- Un enlace por destinatario: /d/<token>.
CREATE TABLE document_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token TEXT NOT NULL UNIQUE,
  document_id INTEGER NOT NULL REFERENCES documents(id),
  contact_id INTEGER,                -- el contacto del CRM, si se eligió o se encontró por el mail
  email TEXT COLLATE NOCASE,         -- mail del destinatario (puede no estar: un enlace general que pide el mail)
  nombre TEXT,                       -- para reconocerlo en la lista («Catálogo para Daniela»)
  created_by INTEGER,                -- el comercial: su nombre y contacto van en el encabezado del visor
  pide_email INTEGER NOT NULL DEFAULT 0,
  permite_descarga INTEGER NOT NULL DEFAULT 0,
  vence_el TEXT,                     -- fecha (AAAA-MM-DD) hasta la que anda; sin fecha, no vence
  revocado_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX document_links_doc ON document_links(document_id);

-- Cada visita: desde que abre el enlace hasta 30 minutos sin señales.
CREATE TABLE document_sessions (
  id TEXT PRIMARY KEY,               -- al azar: es lo que manda el visor en cada señal
  link_id INTEGER NOT NULL REFERENCES document_links(id),
  document_id INTEGER NOT NULL,
  email TEXT COLLATE NOCASE,         -- el que escribió en la entrada o el del enlace
  contact_id INTEGER,                -- el contacto del CRM con ese mail, si hay
  ip TEXT,
  user_agent TEXT,
  inicio TEXT NOT NULL,
  ultima_senal TEXT NOT NULL,
  ultima_pagina INTEGER,
  pagina_max INTEGER,
  paginas_vistas INTEGER NOT NULL DEFAULT 0,  -- páginas con 2 segundos o más a la vista
  pct_leido INTEGER NOT NULL DEFAULT 0,       -- paginas_vistas sobre el total, en %
  tiempo_ms INTEGER NOT NULL DEFAULT 0,
  descargo INTEGER NOT NULL DEFAULT 0,
  cerrada INTEGER NOT NULL DEFAULT 0          -- 30 minutos sin señales (el cron); si vuelve, es otra visita
);
CREATE INDEX document_sessions_doc ON document_sessions(document_id, inicio);
CREATE INDEX document_sessions_link ON document_sessions(link_id, inicio);
CREATE INDEX document_sessions_abiertas ON document_sessions(ultima_senal) WHERE cerrada = 0;

-- Tiempo a la vista de cada página en cada visita (con la pestaña activa).
CREATE TABLE document_page_views (
  session_id TEXT NOT NULL,
  pagina INTEGER NOT NULL,
  ms INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (session_id, pagina)
);
