import type { Ctx } from './env';
import { now } from './env';

// El campo «marcas» de contactos y negocios: los nombres de sus marcas activas (marca_registros), para la columna, los filtros y el buscador.
// Va aparte de marcas.ts porque records.ts lo usa al combinar. No toca `updated_at`: ordenar cien negocios viejos no los trae arriba.
const TEXTO = `(SELECT group_concat(n, ', ') FROM (SELECT m.nombre AS n FROM marca_registros x JOIN marcas_cliente m ON m.id = x.marca_id AND m.estado = 'activa'
  WHERE x.record_id = r.id AND x.estado = 'si' ORDER BY m.nombre COLLATE NOCASE))`;
const TANDA = 200;

export async function escribirMarcasDe(db: D1Database, ctx: Ctx, ids: number[]) {
  const at = now();
  for (let i = 0; i < ids.length; i += TANDA) {
    const lista = JSON.stringify(ids.slice(i, i + TANDA));
    await db.batch([
      db.prepare(`INSERT INTO changes (record_id, prop, old_value, new_value, changed_at, user_id, source)
        SELECT r.id, 'marcas', json_extract(r.props, '$.marcas'), ${TEXTO}, ?2, ?3, ?4 FROM json_each(?1) j CROSS JOIN records r ON r.id = j.value
        WHERE r.object_type IN ('contact', 'deal') AND json_extract(r.props, '$.marcas') IS NOT ${TEXTO}`).bind(lista, at, ctx.user.id, ctx.source),
      db.prepare(`UPDATE records AS r SET props = CASE WHEN ${TEXTO} IS NULL THEN json_remove(r.props, '$.marcas') ELSE json_set(r.props, '$.marcas', ${TEXTO}) END
        WHERE r.id IN (SELECT value FROM json_each(?1)) AND r.object_type IN ('contact', 'deal') AND json_extract(r.props, '$.marcas') IS NOT ${TEXTO}`).bind(lista),
    ]);
  }
}

// Los contactos y negocios de esas marcas: cuando una cambia de nombre, se quita o se une a otra, se vuelve a escribir el campo.
export async function deEstasMarcas(db: D1Database, donde: string, ...binds: unknown[]) {
  const { results } = await db.prepare(`SELECT DISTINCT x.record_id AS id FROM marcas_cliente m JOIN marca_registros x ON x.marca_id = m.id AND x.estado = 'si' WHERE ${donde}`).bind(...binds).all<{ id: number }>();
  return results.map((r) => Number(r.id));
}
