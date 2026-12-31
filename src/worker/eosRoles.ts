import { now } from './env';
import { otraPersona, ROLES, rolesQueQuedan, sortearRoles, type Reparto, type Rol } from '../eosReglas';

// Los cuatro roles de cada reunión de EOS (docs/EOS.md): quién dirige, policía, quién toma nota y housekeeping. Los sortea el Hub,
// con las reglas de src/eosReglas.ts: apenas termina una reunión quedan los de la próxima, así cada uno sabe qué le toca.
// Acá está solo cómo se guardan; quién los ve y quién los cambia, en eosEquipos.ts y eosReunion.ts.

export interface FilaRol { rol: Rol; user_id: number; a_mano: number }
// Los de la reunión abierta o, si no hay, los de la próxima (`IS`: sin reunión abierta compara contra vacío).
export const ROLES_DE_AHORA = `SELECT rol, user_id, a_mano FROM eos_roles WHERE equipo_id = ?1
  AND reunion_id IS (SELECT id FROM eos_reuniones WHERE equipo_id = ?1 AND terminada_at IS NULL)`;
export const comoReparto = (filas: Array<Pick<FilaRol, 'rol' | 'user_id'>>): Reparto => Object.fromEntries(filas.map((f) => [f.rol, f.user_id]));
export const aMano = (filas: FilaRol[]) => filas.filter((f) => f.a_mano).map((f) => f.rol);
// Quién maneja la reunión en pantalla por su rol. Housekeeping no: lo suyo es la sala.
export const manejaPorRol = (filas: Array<Pick<FilaRol, 'rol' | 'user_id'>>, yo: number) => filas.some((f) => f.user_id === yo && f.rol !== 'housekeeping');

// Cómo se repartieron las últimas reuniones (un año), la más nueva primero. `menos`: la que está en curso, cuando es la que se sortea.
export async function repartosDeAntes(db: D1Database, equipoId: number, menos: number | null = null): Promise<Array<{ id: number; fecha: string; roles: Reparto }>> {
  const { results } = await db.prepare(`SELECT m.id, m.fecha, r.rol, r.user_id FROM eos_roles r JOIN eos_reuniones m ON m.id = r.reunion_id
    WHERE r.equipo_id = ? AND r.reunion_id IS NOT ? ORDER BY m.inicio DESC, m.id DESC LIMIT ${52 * ROLES.length}`).bind(equipoId, menos).all<{ id: number; fecha: string; rol: Rol; user_id: number }>();
  const van = new Map<number, { id: number; fecha: string; roles: Reparto }>();
  for (const f of results) { if (!van.has(f.id)) van.set(f.id, { id: f.id, fecha: f.fecha, roles: {} }); van.get(f.id)!.roles[f.rol] = f.user_id; }
  return [...van.values()];
}
const antes = async (db: D1Database, equipoId: number, menos: number | null = null) => (await repartosDeAntes(db, equipoId, menos)).map((x) => x.roles);

// Deja los de esa reunión (o de la próxima) como dice `r`.
export function ponerRoles(db: D1Database, equipoId: number, reunionId: number | null, r: Reparto, manos: Rol[] = []): D1PreparedStatement[] {
  const filas = ROLES.filter((x) => r[x] != null).map((rol) => ({ rol, u: r[rol], m: manos.includes(rol) ? 1 : 0 }));
  return [db.prepare('DELETE FROM eos_roles WHERE equipo_id = ? AND reunion_id IS ?').bind(equipoId, reunionId),
    db.prepare("INSERT INTO eos_roles (equipo_id, reunion_id, rol, user_id, a_mano, created_at) SELECT ?1, ?2, value ->> 'rol', value ->> 'u', value ->> 'm', ?3 FROM json_each(?4)").bind(equipoId, reunionId, now(), JSON.stringify(filas))];
}

// Al terminar una reunión: el sorteo de la que viene, entre todos los que participan.
export const sortearProxima = async (db: D1Database, equipoId: number, miembros: number[]) => ponerRoles(db, equipoId, null, sortearRoles(miembros, await antes(db, equipoId)));

// Los de la próxima, completos: la primera vez, y cuando entró o salió gente. Cambia solo lo necesario. Dos pantallas que entran
// juntas ven lo mismo: vale lo que guardó la primera.
export async function completarProxima(db: D1Database, equipoId: number, miembros: number[], filas: FilaRol[]): Promise<FilaRol[]> {
  const queda = rolesQueQuedan(miembros, comoReparto(filas), aMano(filas));
  if (!miembros.length || ROLES.every((r) => queda[r] != null)) return filas;
  const van = sortearRoles(miembros, await antes(db, equipoId), queda), faltan = ROLES.filter((r) => queda[r] == null);
  const res = await db.batch<FilaRol>([
    ...filas.filter((f) => faltan.includes(f.rol)).map((f) => db.prepare('DELETE FROM eos_roles WHERE equipo_id = ? AND reunion_id IS NULL AND rol = ? AND user_id = ?').bind(equipoId, f.rol, f.user_id)),
    ...faltan.map((r) => db.prepare(`INSERT OR IGNORE INTO eos_roles (equipo_id, reunion_id, rol, user_id, a_mano, created_at)
      SELECT ?1, NULL, ?2, ?3, 0, ?4 WHERE NOT EXISTS (SELECT 1 FROM eos_reuniones WHERE equipo_id = ?1 AND terminada_at IS NULL)`).bind(equipoId, r, van[r]!, now())),
    db.prepare(ROLES_DE_AHORA).bind(equipoId),
  ]);
  return res[res.length - 1].results;
}

// Los roles de una reunión entre los que están: lo de quien falta o se fue se sortea de nuevo, y el resto no se mueve.
// `menos`: la reunión en curso (al empezar todavía no existe).
export async function repartirEnSala(db: D1Database, equipoId: number, menos: number | null, filas: FilaRol[], presentes: number[]) {
  const queda = filas.filter((f) => presentes.includes(f.user_id));
  if (queda.length === ROLES.length || !presentes.length) return { roles: comoReparto(filas), manos: aMano(filas), pasan: [] as Rol[] };
  const roles = sortearRoles(presentes, await antes(db, equipoId, menos), comoReparto(queda));
  return { roles, manos: aMano(queda), pasan: ROLES.filter((r) => !queda.some((f) => f.rol === r)) };
}

export const sortearOtra = async (db: D1Database, equipoId: number, menos: number | null, puestos: Reparto, rol: Rol, gente: number[]) => otraPersona(puestos, rol, gente, (await antes(db, equipoId, menos))[0]);
