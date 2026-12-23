// Quiénes ya trabajan solo en el Hub (16/12/2026): la carga desde HubSpot (migrate.ts) no toca sus registros, sus
// actividades ni las asociaciones con ellos, aunque vengan como «asociados» del 1 a 1 de otra vendedora. Se guarda en
// settings como lista de ids de usuario del Hub. Se ve y se cambia desde Configuración por API y desde el conector.

const CLAVE = 'hubspot_solo_hub';

export async function soloHubIds(db: D1Database): Promise<Set<number>> {
  const r = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(CLAVE).first<{ value: string }>();
  try {
    const v = JSON.parse(r?.value ?? '[]');
    return new Set((Array.isArray(v) ? v : []).map(Number).filter((n) => Number.isFinite(n) && n > 0));
  } catch { return new Set(); }
}

export async function guardarSoloHub(db: D1Database, ids: number[]) {
  const limpio = [...new Set(ids.map(Number).filter((n) => Number.isFinite(n) && n > 0))].sort((a, b) => a - b);
  await db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(CLAVE, JSON.stringify(limpio)).run();
  return limpio;
}

export async function soloHubConNombres(db: D1Database) {
  const ids = [...(await soloHubIds(db))];
  if (!ids.length) return { usuarios: [] };
  const { results } = await db.prepare('SELECT id, name, email, hs_owner_id FROM users WHERE id IN (SELECT value FROM json_each(?)) ORDER BY name')
    .bind(JSON.stringify(ids)).all<{ id: number; name: string; email: string; hs_owner_id: string | null }>();
  return { usuarios: results };
}
