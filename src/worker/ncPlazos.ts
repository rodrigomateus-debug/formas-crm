import type { Ctx, Env } from './env';
import { HttpError, now } from './env';
import { ncAvisosConfig } from './ncAvisos';

// No conformidades, parte 5 (pedido de Rodrigo del 09/12/2026; doc de mejoras del 02/11, P4 y P5; docs/NO-CONFORMIDADES.md).
//
// P4 · Un plazo para cada paso, en días hábiles (sin sábados, domingos ni los feriados del cronograma), así un reclamo del
// viernes no nace atrasado:
//   - tomarla: 1 día hábil desde que se cargó (sin responsable);
//   - proponer qué hacemos con el pedido: 3 días hábiles desde que se cargó (sin «Qué hicimos con este pedido»);
//   - resolverla para el cliente: los días de su severidad (Leve 10, Moderada 8, Grave 5, Crítica 2) desde el reclamo, o la
//     fecha comprometida de solución si la pusieron;
//   - verificar la eficacia: la fecha para revisarla («En verificación», parte 4).
// P5 · Cada mañana hábil (desde las 9), un aviso a cada responsable con lo que vence hoy o ya venció; si nadie la tomó, al
// área. Una Grave o Crítica atrasada sube a Dirección (los de «Graves» en No conformidades → Avisos); una Leve o Moderada
// atrasada más de 5 días hábiles, a quien recibe los avisos del área. El escalamiento sale una vez por etapa.

export type Etapa = 'tomar' | 'proponer' | 'resolver' | 'verificar';
export const ETAPAS: Record<Etapa, string> = { tomar: 'tomarla', proponer: 'decidir qué hacemos con el pedido', resolver: 'resolverla para el cliente', verificar: 'revisar si la acción funcionó' };
export const SLA: Record<string, number> = { Leve: 10, Moderada: 8, Grave: 5, Crítica: 2 };
const GRAVES = ['Grave', 'Crítica'];
const ATRASO_ESCALA = 5;

// Los feriados (tabla del cronograma), una vez por hora por instancia.
let cache: { at: number; dias: Set<string> } | null = null;
export async function feriados(db: D1Database) {
  if (cache && Date.now() - cache.at < 3600_000) return cache.dias;
  const { results } = await db.prepare('SELECT fecha FROM feriados').all<{ fecha: string }>();
  cache = { at: Date.now(), dias: new Set(results.map((r) => r.fecha)) };
  return cache.dias;
}
export const hoyBA = (d = new Date()) => new Date(d.getTime() - 3 * 3600_000).toISOString().slice(0, 10);
const diaDe = (iso: string) => (iso.length > 10 ? hoyBA(new Date(iso)) : iso);
export const esHabil = (dia: string, fer: Set<string>) => { const w = new Date(`${dia}T12:00:00Z`).getUTCDay(); return w !== 0 && w !== 6 && !fer.has(dia); };
// El día hábil que queda `n` días hábiles después de `dia`.
export function sumarHabiles(dia: string, n: number, fer: Set<string>) {
  let d = Date.parse(`${dia}T12:00:00Z`);
  for (let i = 0, k = 0; k < n && i < 400; i++) {
    d += 86_400_000;
    if (esHabil(new Date(d).toISOString().slice(0, 10), fer)) k++;
  }
  return new Date(d).toISOString().slice(0, 10);
}
// Días hábiles entre dos días (de `desde` exclusive a `hasta` inclusive); 0 si `hasta` no es posterior.
export function habilesEntre(desde: string, hasta: string, fer: Set<string>) {
  let n = 0;
  for (let d = Date.parse(`${desde}T12:00:00Z`) + 86_400_000, fin = Date.parse(`${hasta}T12:00:00Z`), i = 0; d <= fin && i < 2000; d += 86_400_000, i++) {
    if (esHabil(new Date(d).toISOString().slice(0, 10), fer)) n++;
  }
  return n;
}

interface Base {
  numero: number; estado: string; severidad: string | null; fecha_reclamo: string; fecha_solucion: string | null; created_at: string;
  responsable_id: number | null; responsable_nombre?: string | null; accion: string | null; verif_fecha?: string | null;
}
// En qué paso está, hasta cuándo tiene y si se pasó. `vence_cliente`: el plazo para resolverla (el de la tarea de «La tomo»).
export function plazos(n: Base, fer: Set<string>, hoy = hoyBA()) {
  const vence_cliente = n.fecha_solucion ?? (n.severidad && SLA[n.severidad] ? sumarHabiles(n.fecha_reclamo, SLA[n.severidad], fer) : null);
  let etapa: Etapa | null = null, vence: string | null = null;
  const cargada = diaDe(n.created_at);
  if (n.estado === 'Cerrada') etapa = null;
  else if (n.estado === 'En verificación') { etapa = 'verificar'; vence = n.verif_fecha ?? null; }
  else if (!n.responsable_id && !n.responsable_nombre) { etapa = 'tomar'; vence = sumarHabiles(cargada, 1, fer); }
  else if (!String(n.accion ?? '').trim()) { etapa = 'proponer'; vence = sumarHabiles(cargada, 3, fer); }
  else { etapa = 'resolver'; vence = vence_cliente; }
  return { etapa, etapa_texto: etapa ? ETAPAS[etapa] : null, vence, vencida: !!vence && vence < hoy, vence_cliente, atraso: vence && vence < hoy ? habilesEntre(vence, hoy, fer) : 0 };
}

// ---------- P5: el recordatorio de cada mañana ----------

interface Fila extends Base {
  id: number; area: string | null; destino: string; vendedor_id: number | null; unidad: string | null; cliente: string | null; empresa: string | null; npdv: string | null;
  descripcion: string; escalada: string | null;
}
const codigo = (n: number) => `NC-${String(n).padStart(4, '0')}`;
const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

export async function recordatoriosNc(env: Env, ahora = new Date()) {
  const db = env.DB;
  const fer = await feriados(db);
  const hoy = hoyBA(ahora);
  const horaBA = new Date(ahora.getTime() - 3 * 3600_000).getUTCHours();
  if (!esHabil(hoy, fer) || horaBA < 9) return { skipped: 'Fuera de horario.' };
  const hecho = await db.prepare("SELECT value FROM settings WHERE key = 'nc_recordatorio'").first<{ value: string }>();
  if (hecho?.value === hoy) return { skipped: 'Ya salió hoy.' };
  await db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('nc_recordatorio', ?)").bind(hoy).run();
  return mandarRecordatorios(db, fer, hoy);
}

export async function mandarRecordatorios(db: D1Database, fer: Set<string>, hoy: string) {
  const cfg = await ncAvisosConfig(db);
  const { results } = await db.prepare(`SELECT n.*, co.name AS empresa FROM no_conformidades n LEFT JOIN records co ON co.id = n.company_id
    WHERE n.deleted_at IS NULL AND n.estado != 'Cerrada'`).all<Fila>();
  const deArea = (n: Fila) => {
    const area = n.area ?? n.destino;
    if (area === 'Administración') return cfg.administracion;
    if (area === 'Ventas') {
      const u = (n.unidad ?? '').toUpperCase();
      return [...(n.vendedor_id ? [n.vendedor_id] : []), ...(u.includes('SHOP') ? cfg.ventas_shop : u.includes('CORPORATE') ? cfg.ventas_corporate : [...cfg.ventas_shop, ...cfg.ventas_corporate])];
    }
    return cfg.produccion;
  };
  const filas: Array<{ user: number; nc: number; detalle: string }> = [];
  const escaladas: Array<{ id: number; etapa: string }> = [];
  let ncs = 0;
  for (const n of results) {
    const p = plazos(n, fer, hoy);
    if (!p.etapa || !p.vence || p.vence > hoy) continue;
    ncs++;
    const cli = n.empresa ?? n.cliente;
    const cuando = p.vence === hoy ? 'vence hoy' : `venció el ${ddmm(p.vence)}`;
    const base = `${codigo(n.numero)}${cli ? ` · ${cli}` : ''}${n.npdv ? ` · PDV ${n.npdv}` : ''}`;
    const quienes = new Set<number>(n.responsable_id ? [n.responsable_id] : deArea(n));
    for (const u of quienes) filas.push({ user: u, nc: n.id, detalle: `${base}: Recordatorio · ${p.etapa_texto}, ${cuando}${n.severidad ? ` · ${n.severidad}` : ''}` });
    // Escalamiento, una vez por etapa.
    const escala = p.vencida && n.escalada !== p.etapa
      ? (GRAVES.includes(n.severidad ?? '') ? cfg.grave : p.atraso > ATRASO_ESCALA ? deArea(n) : null) : null;
    if (escala?.length) {
      for (const u of escala) if (!quienes.has(u)) filas.push({ user: u, nc: n.id, detalle: `${base}: Atrasada · ${p.etapa_texto} ${cuando} (${p.atraso} ${p.atraso === 1 ? 'día hábil' : 'días hábiles'})${n.severidad ? ` · ${n.severidad}` : ''}` });
      escaladas.push({ id: n.id, etapa: p.etapa! });
    }
  }
  const activos = new Set((await db.prepare('SELECT id FROM users WHERE active = 1 AND deleted_at IS NULL').all<{ id: number }>()).results.map((u) => u.id));
  const stmts = [
    ...filas.filter((f) => activos.has(f.user)).map((f) => db.prepare("INSERT INTO avisos (user_id, kind, nc_id, by_user, detalle) VALUES (?, 'nc', ?, NULL, ?)").bind(f.user, f.nc, f.detalle.slice(0, 500))),
    ...escaladas.map((e) => db.prepare('UPDATE no_conformidades SET escalada = ? WHERE id = ?').bind(e.etapa, e.id)),
    ...escaladas.map((e) => db.prepare("INSERT INTO no_conformidad_historial (nc_id, campo, de, a, user_id, nombre, origen) VALUES (?, 'escalada', NULL, ?, NULL, 'Recordatorio diario', 'hub')").bind(e.id, ETAPAS[e.etapa as Etapa])),
  ];
  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
  return { ncs, avisos: filas.filter((f) => activos.has(f.user)).length, escaladas: escaladas.length, at: now() };
}

// Para probar a mano (administradores): la corrida de hoy, aunque ya haya salido.
export async function recordatoriosAhora(env: Env, ctx: Ctx) {
  if (ctx.user.role !== 'admin') throw new HttpError(403, 'Solo administradores.');
  return mandarRecordatorios(env.DB, await feriados(env.DB), hoyBA());
}
