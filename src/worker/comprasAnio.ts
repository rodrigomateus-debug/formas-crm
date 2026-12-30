// Lo que compró cada empresa año por año (docs/CLIENTES.md). Lo calcula scripts/clientes.mjs cada mañana; acá se guarda y se lee.

export interface CompraAnio { anio: number; pedidos: number; usd: number }

// Lo que compró la empresa cada año (la más nueva primero). Los totales del grupo van aparte, en grupos.compras.
export async function comprasPorAnio(db: D1Database, companyId: number) {
  return (await db.prepare('SELECT anio, pedidos, usd FROM empresa_compras_anio WHERE company_id = ? ORDER BY anio DESC').bind(companyId).all<CompraAnio>()).results;
}

// Los años de varias empresas de una vez: escribe solo lo que cambió y saca los años que ya no están.
export async function guardarAnios(db: D1Database, empresas: Array<{ id: number; anios: CompraAnio[] }>) {
  if (!empresas.length) return;
  const filas = JSON.stringify(empresas.flatMap((e) => e.anios.map((a) => ({ c: e.id, a: a.anio, p: a.pedidos, u: a.usd }))));
  const campos = "json_extract(value, '$.c'), json_extract(value, '$.a')";
  await db.batch([
    db.prepare(`DELETE FROM empresa_compras_anio WHERE company_id IN (SELECT value FROM json_each(?)) AND (company_id, anio) NOT IN (SELECT ${campos} FROM json_each(?))`)
      .bind(JSON.stringify(empresas.map((e) => e.id)), filas),
    db.prepare(`INSERT INTO empresa_compras_anio (company_id, anio, pedidos, usd)
      SELECT ${campos}, json_extract(value, '$.p'), json_extract(value, '$.u') FROM json_each(?) WHERE json_extract(value, '$.c') IN (SELECT id FROM records)
      ON CONFLICT (company_id, anio) DO UPDATE SET pedidos = excluded.pedidos, usd = excluded.usd WHERE pedidos != excluded.pedidos OR usd != excluded.usd`).bind(filas),
  ]);
}
