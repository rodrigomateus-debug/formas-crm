// A dónde fue a parar un registro combinado (records.merged_into). Una combinación se puede encadenar (A en B y después B en
// C, y A sigue apuntando a B): vale el último, no el primero. Este archivo no importa nada del Worker, para que la prueba lo use
// tal cual (test/asociaciones-combinados.test.mjs).

// CTE «queda(id, ult)»: cada combinado con el registro que quedó. UNION corta un círculo; esos no salen en `queda`.
export const QUEDA_SQL = `WITH RECURSIVE camino(id, ult) AS (
    SELECT id, merged_into FROM records WHERE merged_into IS NOT NULL
    UNION SELECT c.id, r.merged_into FROM camino c JOIN records r ON r.id = c.ult WHERE r.merged_into IS NOT NULL
  ), queda(id, ult) AS MATERIALIZED (SELECT c.id, c.ult FROM camino c JOIN records r ON r.id = c.ult WHERE r.merged_into IS NULL)`;

// La principal sigue siéndolo en el que quedó, salvo que ese ya tenga otra del mismo tipo (sin contar las que se van a sacar).
const principal = (desde: string) => `a.is_primary AND NOT EXISTS (SELECT 1 FROM associations z WHERE z.from_id = ${desde}
    AND z.to_type = a.to_type AND z.is_primary = 1 AND z.to_id NOT IN (SELECT id FROM queda))`;

// Las asociaciones que siguen en un combinado pasan al que quedó, en los dos sentidos, y se sacan las viejas. La usan
// «Arreglar» de Salud del Hub y la migración 0224, que tiene el mismo texto.
export const asociacionesAlQueQuedoSql = () => [
  ...(['from', 'to'] as const).map((lado) => {
    const otro = lado === 'from' ? 'to' : 'from';
    const este = 'q.ult';
    const aquel = `COALESCE((SELECT o.ult FROM queda o WHERE o.id = a.${otro}_id), a.${otro}_id)`;
    return `${QUEDA_SQL}
  INSERT OR IGNORE INTO associations (from_type, from_id, to_type, to_id, label, is_primary, created_at)
  SELECT a.from_type, ${lado === 'from' ? este : aquel}, a.to_type, ${lado === 'from' ? aquel : este}, a.label, ${principal(lado === 'from' ? este : aquel)}, a.created_at
  FROM queda q CROSS JOIN associations a ON a.${lado}_id = q.id WHERE ${este} != ${aquel}`;
  }),
  `${QUEDA_SQL}
  DELETE FROM associations WHERE from_id IN (SELECT id FROM queda) OR to_id IN (SELECT id FROM queda)`,
];

// Para la carga desde HubSpot: de los ids que manda, cuáles se combinaron acá y en cuál.
export async function destinosDe(db: D1Database, ids: Array<number | string>): Promise<(id: number | string) => number> {
  const pedidos = [...new Set(ids.map(Number).filter(Number.isFinite))];
  const mapa = new Map<number, number>();
  if (pedidos.length) {
    const { results } = await db.prepare(`WITH RECURSIVE camino(id, ult) AS (
        SELECT r.id, r.merged_into FROM json_each(?) j CROSS JOIN records r ON r.id = j.value WHERE r.merged_into IS NOT NULL
        UNION SELECT c.id, r.merged_into FROM camino c CROSS JOIN records r ON r.id = c.ult WHERE r.merged_into IS NOT NULL
      ) SELECT c.id, c.ult FROM camino c CROSS JOIN records r ON r.id = c.ult WHERE r.merged_into IS NULL`)
      .bind(JSON.stringify(pedidos)).all<{ id: number; ult: number }>();
    for (const r of results) mapa.set(r.id, r.ult);
  }
  return (id) => mapa.get(Number(id)) ?? Number(id);
}
