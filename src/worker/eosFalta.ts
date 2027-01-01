import type { Env } from './env';
import { now } from './env';
import { esHabil, feriados } from './ncPlazos';
import { PUEDE } from './eosCambios';
import { diaAr, DIAS, diaSemana, horaAr, proximaFecha, semanasCerradas, sumarDias } from '../eosReglas';

// Lo que le falta a cada uno para la próxima reunión de EOS (docs/EOS.md, «Lo de cada uno»): sus números de la semana que cerró, si
// no los carga el Hub, y sus to-dos e hitos que vencen hasta ese día. De acá salen el numerito de la pestaña del Inicio, el aviso
// de la campanita y el renglón del resumen de la mañana por mail. Se le avisa solo a esa persona, nunca a quien lidera el equipo.

export interface Proxima { id: number; nombre: string; hora: string; fecha: string; reunion_id: number | null }
// Cuándo se junta cada equipo la próxima vez: hoy, si la reunión está en curso o todavía no se hizo.
export async function proximas(db: D1Database, hoy: string, equipos?: number[]): Promise<Proxima[]> {
  const { results } = await db.prepare(`SELECT e.id, e.nombre, e.dia, e.hora, (SELECT r.id FROM eos_reuniones r WHERE r.equipo_id = e.id AND r.terminada_at IS NULL AND r.fecha = ?1) AS reunion_id,
      EXISTS (SELECT 1 FROM eos_reuniones r WHERE r.equipo_id = e.id AND r.terminada_at IS NOT NULL AND r.fecha = ?1) AS ya
    FROM eos_equipos e WHERE e.activo = 1 AND (?2 IS NULL OR e.id IN (SELECT value FROM json_each(?2)))`)
    .bind(hoy, equipos ? JSON.stringify(equipos) : null).all<{ id: number; nombre: string; dia: number; hora: string; reunion_id: number | null; ya: number }>();
  return results.map((e) => ({ id: e.id, nombre: e.nombre, hora: e.hora, reunion_id: e.reunion_id, fecha: e.reunion_id ? hoy : proximaFecha(hoy, e.dia, !!e.ya) }));
}
// Si ya cerró la semana que se mira en esa reunión: antes, el número todavía no se puede cargar.
export const semanaLista = (hoy: string, fecha: string) => semanasCerradas(fecha, 1)[0] === semanasCerradas(hoy, 1)[0];
export function habilAnterior(dia: string, fer: Set<string>) {
  let d = sumarDias(dia, -1);
  for (let i = 0; i < 15 && !esHabil(d, fer); i++) d = sumarDias(d, -1);
  return d;
}

export interface Falta { tipo: 'numero' | 'todo' | 'hito'; equipo_id: number; user_id: number; id: number; titulo: string; vence: string; tarea_id: number | null }
// `hasta`: qué to-dos e hitos cuentan (vacío, ninguno); `semana`: la del número (vacía, no se miran).
export interface Mira { equipo: number; hasta: string | null; semana: string | null }
const FALTA = `WITH q AS (SELECT value ->> 'equipo' AS e, value ->> 'hasta' AS h, value ->> 'semana' AS s FROM json_each(?1)),
  x AS (SELECT 'numero' AS tipo, n.equipo_id, n.duenio_id AS user_id, n.id, n.nombre AS titulo, '' AS vence, NULL AS tarea_id FROM q JOIN eos_numeros n ON n.equipo_id = q.e
      WHERE q.s IS NOT NULL AND n.archivado_at IS NULL AND n.fuente IS NULL AND NOT EXISTS (SELECT 1 FROM eos_valores v WHERE v.numero_id = n.id AND v.semana = q.s AND v.valor IS NOT NULL)
    UNION ALL SELECT 'todo', t.equipo_id, t.duenio_id, t.id, t.titulo, t.vence, t.tarea_id FROM q JOIN eos_todos t ON t.equipo_id = q.e WHERE t.archivado_at IS NULL AND t.hecho_at IS NULL AND t.vence <= q.h
    UNION ALL SELECT 'hito', r.equipo_id, r.duenio_id, h.id, h.titulo, h.vence, h.tarea_id FROM q JOIN eos_rocas r ON r.equipo_id = q.e AND r.estado = 'abierta' JOIN eos_hitos h ON h.roca_id = r.id WHERE h.hecho_at IS NULL AND h.vence <= q.h)
  SELECT x.* FROM x JOIN eos_miembros m ON m.equipo_id = x.equipo_id AND m.user_id = x.user_id JOIN users u ON u.id = m.user_id AND ${PUEDE}
  WHERE ?2 IS NULL OR x.user_id = ?2 ORDER BY x.user_id, x.equipo_id, x.vence, x.id`;
export const loQueLesFalta = async (db: D1Database, miran: Mira[], user: number | null = null) => (miran.length ? (await db.prepare(FALTA).bind(JSON.stringify(miran), user).all<Falta>()).results : []);

// El numerito de la pestaña: lo que ya venció o vence hoy y, desde el día hábil anterior a la reunión, todo lo que vence hasta ella.
export async function cuantoMeFalta(db: D1Database, user: number, equipos: number[], ahora = Date.now()) {
  if (!equipos.length) return 0;
  const hoy = diaAr(ahora), [prox, fer] = await Promise.all([proximas(db, hoy, equipos), feriados(db)]);
  return (await loQueLesFalta(db, prox.map((p) => ({ equipo: p.id, hasta: hoy >= habilAnterior(p.fecha, fer) ? p.fecha : hoy, semana: semanaLista(hoy, p.fecha) ? semanasCerradas(hoy, 1)[0] : null })), user)).length;
}

// A quién se le avisa hoy y de qué: el día hábil anterior, los to-dos y los hitos (y el número, si la semana ya cerró); el día de la
// reunión, los números que siguen vacíos.
export async function paraAvisarHoy(db: D1Database, ahora: number): Promise<Array<{ user_id: number; equipo: Proxima; filas: Falta[] }>> {
  const hoy = diaAr(ahora), [prox, fer] = await Promise.all([proximas(db, hoy), feriados(db)]);
  if (!esHabil(hoy, fer)) return [];
  const hoySon = prox.filter((p) => !p.reunion_id && (p.fecha === hoy || habilAnterior(p.fecha, fer) === hoy));
  const filas = await loQueLesFalta(db, hoySon.map((p) => ({ equipo: p.id, hasta: p.fecha === hoy ? null : p.fecha, semana: semanaLista(hoy, p.fecha) ? semanasCerradas(hoy, 1)[0] : null })));
  const van = new Map<string, { user_id: number; equipo: Proxima; filas: Falta[] }>();
  for (const f of filas) {
    const k = `${f.user_id}|${f.equipo_id}`;
    if (!van.has(k)) van.set(k, { user_id: f.user_id, equipo: hoySon.find((p) => p.id === f.equipo_id)!, filas: [] });
    van.get(k)!.filas.push(f);
  }
  return [...van.values()];
}
const NOMBRES = { numero: ['número', 'números'], todo: ['to-do', 'to-dos'], hito: ['hito', 'hitos'] } as const;
export const enPalabras = (filas: Array<Pick<Falta, 'tipo'>>) => {
  const p = (['numero', 'todo', 'hito'] as const).flatMap((t) => { const n = filas.filter((f) => f.tipo === t).length; return n ? [`${n} ${NOMBRES[t][n === 1 ? 0 : 1]}`] : []; });
  return p.length > 1 ? `${p.slice(0, -1).join(', ')} y ${p[p.length - 1]}` : p[0] ?? '';
};
export const diaCorto = (dia: string) => `${DIAS[diaSemana(dia)]} ${Number(dia.slice(8))}/${Number(dia.slice(5, 7))}`;

// La campanita: una vez por persona, equipo y reunión en cada uno de esos dos días, desde las 8.
export async function avisarLoQueFalta(env: Env, ahora = Date.now()) {
  const db = env.DB, hoy = diaAr(ahora);
  if (horaAr(ahora) < '08:00' || await db.prepare("SELECT 1 FROM settings WHERE key = 'eos_falta' AND value = ?").bind(hoy).first()) return 0;
  const van = await paraAvisarHoy(db, ahora), at = now();
  await db.batch([...van.map((v) => db.prepare("INSERT INTO avisos (user_id, kind, detalle, datos, created_at, sent_at, error) VALUES (?, 'eos_falta', ?, ?, ?, ?, 'solo en el Hub')")
    .bind(v.user_id, `${v.equipo.nombre}, ${v.equipo.fecha === hoy ? 'hoy' : `el ${diaCorto(v.equipo.fecha)}`} a las ${v.equipo.hora}: ${enPalabras(v.filas)}.`, JSON.stringify({ equipo_id: v.equipo.id, fecha: v.equipo.fecha }), at, at)),
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('eos_falta', ?)").bind(hoy)]);
  return van.length;
}
