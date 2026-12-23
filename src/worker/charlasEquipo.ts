import type { Ctx, Env } from './env';
import { HttpError } from './env';
import { asegurarCharla, charlasConfig, semanaDe } from './charlas';

// «Las de todas» (rediseño del 21/12/2026, docs/CHARLAS.md): una semana por vez, con quien la hizo y quien no, y el recordatorio
// a las que faltan. Solo administradores. Faltan las participantes de la configuración: quien no participa puede hacerla igual y
// aparece si la hizo, pero no se le reclama.

const SEMANA = /^\d{4}-\d{2}-\d{2}$/;
const HECHA = ['procesando', 'para_revisar', 'revisada'];
const ULTIMAS = 3;
const HORAS_ENTRE_RECORDATORIOS = 20;   // uno por día

export interface FilaEquipo {
  user_id: number; vendedora: string; id: number | null; estado: string; participa: boolean; falta: boolean; hechas: number; duracion_seg: number | null;
  pendientes: number; aprobadas: number; recordada_at: string | null;
}

const soloAdmin = (ctx: Ctx) => { if (ctx.user.role !== 'admin') throw new HttpError(403, 'Las charlas de todas las ven los administradores.'); };
const restar = (semana: string, n: number) => new Date(Date.parse(semana) - n * 7 * 86_400_000).toISOString().slice(0, 10);

export async function charlasDelEquipo(db: D1Database, ctx: Ctx, pedida?: string) {
  soloAdmin(ctx);
  const actual = semanaDe();
  if (pedida && (!SEMANA.test(pedida) || semanaDe(Date.parse(`${pedida}T12:00:00Z`)) !== pedida)) throw new HttpError(400, 'La semana es un lunes, AAAA-MM-DD.');
  const semana = pedida || actual;
  const cfg = await charlasConfig(db);
  const [sem, us, ch] = await db.batch([
    db.prepare('SELECT DISTINCT semana FROM charlas ORDER BY semana DESC LIMIT 60'),
    db.prepare('SELECT id, name FROM users WHERE id IN (SELECT value FROM json_each(?)) AND active = 1 AND deleted_at IS NULL').bind(JSON.stringify(cfg.participantes)),
    db.prepare(`SELECT c.id, c.user_id, u.name AS vendedora, c.semana, c.estado, c.duracion_seg, c.recordada_at,
        (SELECT COUNT(*) FROM charla_propuestas p WHERE p.charla_id = c.id AND p.estado IN ('pendiente', 'error')) AS pendientes,
        (SELECT COUNT(*) FROM charla_propuestas p WHERE p.charla_id = c.id AND p.estado = 'aprobada') AS aprobadas
      FROM charlas c JOIN users u ON u.id = c.user_id WHERE c.semana BETWEEN ? AND ?`).bind(restar(semana, ULTIMAS - 1), semana),
  ]);
  const guardadas = (sem.results as Array<{ semana: string }>).map((s) => s.semana);
  const semanas = [...new Set([actual, ...guardadas])].sort().reverse();
  // Las primeras semanas se cuentan sobre las que hubo.
  const primera = semanas[semanas.length - 1];
  const de = Array.from({ length: ULTIMAS }, (_, i) => restar(semana, i)).filter((s) => s >= primera).length || 1;

  type C = { id: number; user_id: number; vendedora: string; semana: string; estado: string; duracion_seg: number | null; recordada_at: string | null; pendientes: number; aprobadas: number };
  const charlas = ch.results as unknown as C[];
  const hechas = new Map<number, number>();
  for (const c of charlas) if (HECHA.includes(c.estado)) hechas.set(c.user_id, (hechas.get(c.user_id) ?? 0) + 1);
  const participan = new Map((us.results as Array<{ id: number; name: string }>).map((u) => [u.id, u.name]));
  const esta = new Map(charlas.filter((c) => c.semana === semana).map((c) => [c.user_id, c]));
  const filas: FilaEquipo[] = [];
  for (const uid of new Set([...participan.keys(), ...esta.keys()])) {
    const c = esta.get(uid), participa = participan.has(uid);
    const estado = c?.estado ?? 'pendiente';
    // Quien no participa y solo abrió la pantalla (se arma sola) no cuenta.
    if (!participa && estado === 'pendiente') continue;
    filas.push({
      user_id: uid, vendedora: c?.vendedora ?? participan.get(uid)!, id: c?.id ?? null, estado, participa, falta: participa && ['pendiente', 'sin_datos'].includes(estado),
      hechas: hechas.get(uid) ?? 0, duracion_seg: c?.duracion_seg ?? null, pendientes: c?.pendientes ?? 0, aprobadas: c?.aprobadas ?? 0, recordada_at: c?.recordada_at ?? null,
    });
  }
  filas.sort((a, b) => a.vendedora.localeCompare(b.vendedora, 'es'));
  return { semana, semana_actual: actual, semanas, de, filas };
}

// El recordatorio: un aviso en la campanita (y por mail, a quien los tiene por mail) a las que faltan esta semana, o solo a las de
// `user_ids`. A cada una, como mucho uno por día.
export async function recordarCharla(env: Env, ctx: Ctx, b: { user_ids?: unknown } = {}) {
  soloAdmin(ctx);
  if (b.user_ids !== undefined && !(Array.isArray(b.user_ids) && b.user_ids.length && b.user_ids.every((x) => Number.isInteger(x)))) throw new HttpError(400, 'user_ids es una lista de usuarios.');
  const cfg = await charlasConfig(env.DB);
  if (!cfg.agent_id) throw new HttpError(409, 'Todavía no se puede hacer la charla: falta el agente de voz en Configuración.');
  const { filas, semana } = await charlasDelEquipo(env.DB, ctx);
  const elegidas = b.user_ids as number[] | undefined;
  const avisadas: string[] = [], ya: string[] = [];
  const corte = new Date(Date.now() - HORAS_ENTRE_RECORDATORIOS * 3600_000).toISOString();
  for (const f of filas.filter((x) => x.falta && (!elegidas || elegidas.includes(x.user_id)))) {
    const { c } = await asegurarCharla(env.DB, f.user_id, semana);
    // Primero se toma y después se avisa: dos clics seguidos no mandan dos.
    const r = await env.DB.prepare("UPDATE charlas SET recordada_at = ? WHERE id = ? AND estado IN ('pendiente', 'sin_datos') AND (recordada_at IS NULL OR recordada_at < ?)")
      .bind(new Date().toISOString(), c.id, corte).run();
    if (!r.meta.changes) { ya.push(f.vendedora); continue; }
    const temas = (JSON.parse(c.agenda) as unknown[]).length;
    await env.DB.prepare("INSERT INTO avisos (user_id, kind, detalle) VALUES (?, 'charla', ?)")
      .bind(f.user_id, `Te falta la charla de esta semana: son unos ${Math.max(3, temas + 2)} minutos`).run();
    avisadas.push(f.vendedora);
  }
  return { avisadas, ya_avisadas: ya };
}
