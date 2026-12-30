-- LinkedIn (src/worker/linkedin.ts, docs/LINKEDIN.md): personas contactadas y respuestas de un período entero, como las cuenta Inbound
-- Tools. No salen de sumar linkedin_dias: a quien se le escribió dos días contaría dos veces.
CREATE TABLE linkedin_periodos (
  user_id INTEGER NOT NULL REFERENCES users(id),
  desde TEXT NOT NULL,
  hasta TEXT NOT NULL,
  contactadas INTEGER NOT NULL,
  respuestas INTEGER NOT NULL,
  leido_at TEXT NOT NULL,
  PRIMARY KEY (user_id, desde, hasta)
) WITHOUT ROWID;
