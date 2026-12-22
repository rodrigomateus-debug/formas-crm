// «Propietarios anteriores» de contactos y empresas (pedido de Rodrigo del 17/12/2026; cuentas en propietariosCalc.ts).
//
// Se guarda en la propiedad `propietarios_anteriores` (de solo lectura, ids separados por «;») para que la lista, el
// filtro propio, el orden, exportar y el conector la usen como cualquier otra. NO es el propietario: no entra en el filtro
// «Propietario», ni en «Míos», ni da permiso para ver o editar el registro (eso sigue siendo solo `owner_id`).
//
// Cuándo se calcula:
// - Al cambiar el propietario desde el Hub (updateRecord) o al combinar dos registros, en el momento.
// - Lo que cambia propietarios de a muchos (eliminar un usuario y pasarle sus registros a otro, la carga de HubSpot) anota
//   el registro en `propietarios_cola` y el cron lo calcula de a tandas (drenarCola), sin cargar la base de una vez.
// - Los registros que ya tenían cambios de propietario antes de esto los anotó la migración 0168 en la misma cola.
import { NATIVE_ID_START } from './records';
import { tramosPropietarios, valorPropiedad, type CambioPropietario } from './propietariosCalc';

export const PROP_ANTERIORES = 'propietarios_anteriores';
const TIPOS = ['contact', 'company'];

type Fila = { id: number; object_type: string; owner_id: number | null; created_at: string; props: string };

async function filas(db: D1Database, ids: number[]) {
  const { results } = await db.prepare(`SELECT r.id, r.object_type, r.owner_id, r.created_at, r.props
    FROM json_each(?) j CROSS JOIN records r ON r.id = j.value WHERE r.object_type IN ('contact', 'company')`).bind(JSON.stringify(ids)).all<Fila>();
  return results;
}

async function cambiosDe(db: D1Database, ids: number[]) {
  const { results } = await db.prepare(`SELECT c.record_id, c.old_value, c.new_value, c.changed_at
    FROM json_each(?) j CROSS JOIN changes c INDEXED BY idx_changes_record_prop_source ON c.record_id = j.value
    WHERE c.prop = 'owner_id' ORDER BY c.record_id, c.changed_at, c.id`)
    .bind(JSON.stringify(ids)).all<CambioPropietario & { record_id: number }>();
  const por = new Map<number, CambioPropietario[]>();
  for (const c of results) { const l = por.get(c.record_id) ?? []; l.push(c); por.set(c.record_id, l); }
  return por;
}

// Recalcula la propiedad de esos registros (los que no son contactos ni empresas se ignoran). Solo escribe si cambió, sin
// tocar «Última modificación» ni anotar un cambio en el historial (es un dato calculado, como el estado del cliente).
export async function recalcularPropietarios(db: D1Database, ids: number[]) {
  const unicos = [...new Set(ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  let cambiados = 0;
  for (let i = 0; i < unicos.length; i += 100) {
    const tanda = unicos.slice(i, i + 100);
    const [rows, cambios] = await Promise.all([filas(db, tanda), cambiosDe(db, tanda)]);
    const stmts: D1PreparedStatement[] = [];
    for (const r of rows) {
      const { anteriores } = tramosPropietarios(r.created_at, r.owner_id, cambios.get(r.id) ?? []);
      const valor = valorPropiedad(anteriores);
      let antes = '';
      try { antes = String((JSON.parse(r.props || '{}') as Record<string, unknown>)[PROP_ANTERIORES] ?? ''); } catch { /* props rotas: se reescribe */ }
      if (antes === valor) continue;
      stmts.push(valor
        ? db.prepare(`UPDATE records SET props = json_set(props, '$.${PROP_ANTERIORES}', ?) WHERE id = ?`).bind(valor, r.id)
        : db.prepare(`UPDATE records SET props = json_remove(props, '$.${PROP_ANTERIORES}') WHERE id = ?`).bind(r.id));
    }
    if (stmts.length) await db.batch(stmts);
    cambiados += stmts.length;
  }
  return cambiados;
}

// Anotar en la cola (para lo que cambia de a muchos): una sentencia que se suma al mismo batch del cambio.
export const encolarDondeOwner = (db: D1Database, ownerId: number) =>
  db.prepare(`INSERT OR IGNORE INTO propietarios_cola (record_id) SELECT id FROM records WHERE owner_id = ? AND object_type IN ('contact', 'company')`).bind(ownerId);
export const encolar = (db: D1Database, id: number) => db.prepare('INSERT OR IGNORE INTO propietarios_cola (record_id) VALUES (?)').bind(id);

// En el cron: hasta `max` registros de la cola. Cuando está vacía es una consulta a una tabla vacía.
export async function drenarCola(db: D1Database, max = 300) {
  const { results } = await db.prepare('SELECT record_id FROM propietarios_cola ORDER BY record_id LIMIT ?').bind(max).all<{ record_id: number }>();
  if (!results.length) return 0;
  const ids = results.map((r) => r.record_id);
  await recalcularPropietarios(db, ids);
  await db.prepare('DELETE FROM propietarios_cola WHERE record_id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids)).run();
  return ids.length;
}

// El detalle para la ficha y el conector: cada propietario anterior con cuánto tiempo lo tuvo y hasta cuándo, más los que
// lo tuvieron menos de un mes (`de_paso`, que no entran en la propiedad). Se calcula en el momento con el historial.
export async function detallePropietarios(db: D1Database, id: number) {
  const [r] = await filas(db, [id]);
  if (!r || !TIPOS.includes(r.object_type)) return { anteriores: [], de_paso: [], sin_historial_previo: false };
  const cambios = (await cambiosDe(db, [id])).get(id) ?? [];
  const { todos, anteriores } = tramosPropietarios(r.created_at, r.owner_id, cambios);
  const ids = todos.map((t) => t.user_id);
  const { results: us } = ids.length
    ? await db.prepare('SELECT id, name, active, deleted_at FROM users WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids)).all<{ id: number; name: string; active: number; deleted_at: string | null }>()
    : { results: [] as Array<{ id: number; name: string; active: number; deleted_at: string | null }> };
  const con = (t: (typeof todos)[number]) => {
    const u = us.find((x) => x.id === t.user_id);
    return { ...t, nombre: u?.name ?? null, sigue_en_formas: !!u && !!u.active && !u.deleted_at };
  };
  return {
    anteriores: anteriores.map(con),
    de_paso: todos.filter((t) => !anteriores.includes(t)).map(con),
    // Vino de HubSpot y el primer tramo se cuenta desde la creación (HubSpot no mandó el historial de propietarios).
    sin_historial_previo: r.id < NATIVE_ID_START && cambios.length > 0 && cambios[0].old_value != null,
  };
}
