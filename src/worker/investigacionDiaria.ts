import type { Ctx, User } from './env';
import { HttpError, now } from './env';
import { atiende, conHistorialSql, esMarketing, esOperaciones } from './alcance';
import { diaHub as dia } from './investigacion';
import { esHabil, feriados, habilesEntre } from './ncPlazos';
import { reconocer, type Persona } from '../../web/src/beneficiosRegla';

// La búsqueda diaria (pedido de Rodrigo del 29/12/2026: «que le busque todos los días información relevante de sus empresas, con alguna
// lógica»; docs/INFORMACION-EMPRESAS.md). La corre una tarea programada en el Claude de cada ejecutiva, siempre igual: pregunta qué toca
// hoy, lo investiga y lo guarda. La lógica vive acá, así se cambia sin tocar la tarea de nadie. El Hub no llama a la IA.

export const POR_DIA = [3, 5, 10];
const DIAS_ENTRE = 30;             // cada cuánto se vuelve a mirar una empresa…
const DIAS_ENTRE_NEGOCIO = 14;     // …o antes, si tiene un negocio abierto
const DIAS_QUIETO = 7;             // un negocio abierto sin movimiento
const DIAS_PANEL = 7;              // lo que se encontró se muestra una semana en el Inicio
const CUBIERTA = 7;                // si a la dueña le corrió en estos días, su back office no repite sus empresas

export function exigirDiaria(user: User) {
  if (esOperaciones(user) || esMarketing(user)) throw new HttpError(403, 'La búsqueda diaria es para quien tiene empresas a cargo.');
}

export interface Candidata {
  id: number; nombre: string; grupo: number | null; estado: string | null; ultima_compra: string | null; cada: number | null; compra_12m: number; compra_total: number;
  investigada: string | null;                                        // AAAA-MM-DD de la última vez, de ella o de otra de su grupo
  negocio: { nombre: string; dias: number; monto: number } | null;   // el negocio abierto que más hace que no se mueve
}
const entre = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

// Por qué mirarla hoy: el primer motivo que le cabe, y cuánto pesa dentro de ese motivo.
function motivoDe(c: Candidata, hoy: string): { m: number; texto: string; peso: number } {
  if (c.negocio && c.negocio.dias >= DIAS_QUIETO) return { m: 0, texto: `Tiene abierto «${c.negocio.nombre}», sin movimiento hace ${c.negocio.dias} días`, peso: c.negocio.monto };
  const hace = c.ultima_compra ? entre(c.ultima_compra.slice(0, 10), hoy) : null;
  if (hace != null && c.cada && c.cada >= 15 && hace >= c.cada * 0.8 && hace <= c.cada * 1.5) return { m: 1, texto: `Suele comprar cada ${c.cada} días y pasaron ${hace}`, peso: c.compra_12m };
  if (hace != null && hace >= 300 && hace <= 365) return { m: 1, texto: 'El año pasado compró en esta época', peso: c.compra_total };
  if (['En riesgo', 'Dormido', 'Perdido'].includes(c.estado ?? '')) return { m: 2, texto: hace == null ? 'Dejó de comprar' : `No compra hace ${hace} días`, peso: c.compra_total };
  if (c.compra_12m > 0) return { m: 3, texto: 'Es de tus clientes que más compran', peso: c.compra_12m };
  return { m: 4, texto: c.investigada ? 'Hace rato que nadie la mira' : 'Todavía no la investigaron', peso: c.compra_total };
}

// Una de cada motivo por vuelta, así un día no es todo del mismo tipo. De un grupo entra una sola.
export function elegir(todas: Candidata[], cuantas: number, hoy: string) {
  const pilas: Array<Array<{ c: Candidata; texto: string; peso: number }>> = [[], [], [], [], []];
  for (const c of todas) {
    if (c.investigada && entre(c.investigada, hoy) < (c.negocio ? DIAS_ENTRE_NEGOCIO : DIAS_ENTRE)) continue;
    const { m, texto, peso } = motivoDe(c, hoy);
    pilas[m].push({ c, texto, peso });
  }
  for (const [i, p] of pilas.entries()) p.sort((a, b) => (i === 4 ? (a.c.investigada ?? '').localeCompare(b.c.investigada ?? '') : 0) || b.peso - a.peso || a.c.id - b.c.id);
  const salen: Array<{ id: number; nombre: string; motivo: string }> = [], grupos = new Set<number>();
  while (salen.length < cuantas && pilas.some((p) => p.length)) {
    for (const p of pilas) {
      let x = p.shift();
      while (x && x.c.grupo != null && grupos.has(x.c.grupo)) x = p.shift();
      if (!x || salen.length >= cuantas) continue;
      if (x.c.grupo != null) grupos.add(x.c.grupo);
      salen.push({ id: x.c.id, nombre: x.c.nombre, motivo: x.texto });
    }
  }
  return salen;
}

interface Config { activa: number; por_dia: number; activada_at: string; ultima_at: string | null }
const configDe = (db: D1Database, id: number) => db.prepare('SELECT activa, por_dia, activada_at, ultima_at FROM investigacion_diaria WHERE user_id = ?').bind(id).first<Config>();

// Sus empresas y, si es back office, las de quienes atiende que no tienen la búsqueda andando.
async function duenas(db: D1Database, user: User) {
  const otras = atiende(user);
  if (!otras.length) return [user.id];
  const { results } = await db.prepare('SELECT user_id FROM investigacion_diaria WHERE activa = 1 AND ultima_at >= ? AND user_id IN (SELECT value FROM json_each(?))')
    .bind(new Date(Date.now() - CUBIERTA * 86_400_000).toISOString(), JSON.stringify(otras)).all<{ user_id: number }>();
  const cubiertas = new Set(results.map((r) => r.user_id));
  return [user.id, ...otras.filter((id) => !cubiertas.has(id))];
}

async function candidatas(db: D1Database, user: User, hoy: string): Promise<Candidata[]> {
  const de = JSON.stringify(await duenas(db, user));
  const p = (k: string) => `json_extract(r.props, '$.${k}')`;
  const [empresas, negocios, vueltas, grupos, tomadas, personal] = await db.batch<Record<string, any>>([
    db.prepare(`SELECT r.id, r.name, ${p('estado_cliente')} AS estado, ${p('fecha_ultima_compra')} AS ultima, ${p('cada_cuanto_compra')} AS cada, ${p('compra_12m_usd')} AS c12,
        ${p('compra_historica_usd')} AS total, ${p('cuit')} AS cuit FROM records r
      WHERE r.object_type = 'company' AND r.archived = 0 AND r.owner_id IN (SELECT value FROM json_each(?))
        AND (COALESCE(${p('tipo_de_relacion')}, '') = '' OR instr(${p('tipo_de_relacion')}, 'cliente') > 0)`).bind(de),
    db.prepare(`SELECT a.to_id AS id, d.name, COALESCE(d.amount, 0) AS monto, COALESCE(d.last_activity_at, d.stage_entered_at, d.created_at) AS mov
      FROM records d JOIN stages s ON s.id = d.stage_id AND s.is_closed = 0 JOIN associations a ON a.from_id = d.id AND a.to_type = 'company'
      WHERE d.object_type = 'deal' AND d.archived = 0 AND d.owner_id IN (SELECT value FROM json_each(?))`).bind(de),
    db.prepare('SELECT company_id AS id, MAX(terminada_at) AS at FROM empresa_investigaciones GROUP BY company_id'),
    db.prepare('SELECT company_id AS id, grupo_id AS grupo FROM grupo_empresas'),
    db.prepare('SELECT company_id AS id FROM investigacion_dia WHERE dia = ?').bind(hoy),
    db.prepare('SELECT id, nombre, doc, desde, hasta FROM personal WHERE borrada_at IS NULL'),
  ]);
  const grupoDe = new Map(grupos.results.map((g) => [g.id as number, g.grupo as number]));
  const clave = (id: number) => (grupoDe.has(id) ? `g${grupoDe.get(id)}` : String(id));
  const ultima = new Map<string, string>();
  for (const v of vueltas.results) if (v.at && (ultima.get(clave(v.id)) ?? '') < v.at) ultima.set(clave(v.id), v.at);
  const quieto = new Map<number, Candidata['negocio']>();
  for (const n of negocios.results) {
    const dias = Math.max(0, entre(String(n.mov).slice(0, 10), hoy));
    if (dias >= (quieto.get(n.id)?.dias ?? 0)) quieto.set(n.id, { nombre: n.name, dias, monto: Number(n.monto) || 0 });
  }
  const yaTomadas = new Set(tomadas.results.map((t) => clave(t.id)));
  // Quien trabaja acá no es un cliente (docs/BENEFICIOS.md): de una persona de la casa no se busca nada en internet.
  const gente = personal.results as unknown as Persona[], deLaCasa = (e: Record<string, any>) => !!reconocer(gente, { doc: e.cuit, nombre: e.name });
  return empresas.results.filter((e) => !yaTomadas.has(clave(e.id)) && !deLaCasa(e)).map((e) => ({
    id: e.id, nombre: e.name, grupo: grupoDe.get(e.id) ?? null, estado: e.estado ?? null, ultima_compra: e.ultima || null, cada: Number(e.cada) || null,
    compra_12m: Number(e.c12) || 0, compra_total: Number(e.total) || 0, investigada: ultima.get(clave(e.id))?.slice(0, 10) ?? null, negocio: quieto.get(e.id) ?? null,
  }));
}

const delDia = async (db: D1Database, userId: number, hoy: string) => (await db.prepare(`SELECT d.company_id AS id, r.name AS nombre, d.motivo, d.hecha_at FROM investigacion_dia d
  JOIN records r ON r.id = d.company_id AND r.archived = 0 WHERE d.user_id = ? AND d.dia = ? ORDER BY d.orden`).bind(userId, hoy).all<{ id: number; nombre: string; motivo: string; hecha_at: string | null }>()).results;

const PASOS = [
  'Andá de a una empresa, en este orden: investigacion_empezar con su id, buscá en internet y guardá con investigacion_guardar y `terminada: true` antes de pasar a la siguiente. Así, si se corta, no se pierde nada.',
  'Si investigacion_empezar dice que otra persona la está investigando, salteala.',
  'Es una pasada corta: unas pocas búsquedas por empresa. Que no haya nada nuevo es lo más común y está bien.',
  'Mirá `le_sirvio` y `no_le_sirvio`: buscá más de lo primero y no traigas cosas como lo segundo.',
  'Al terminar, si encontraste algo útil, escribí un resumen corto: empresa, qué pasó, por qué importa y qué ofrecerle. Si no, escribí solo «Sin novedades hoy».',
];

// Lo que pide la tarea programada cada mañana. Llamarla de nuevo el mismo día devuelve lo que falta, no empresas nuevas.
export async function queTocaHoy(db: D1Database, ctx: Ctx) {
  const c = await configDe(db, ctx.user.id), hoy = dia();
  if (!c?.activa) return { activa: false, empresas: [], que_hacer: ['La búsqueda diaria está apagada en el Hub. Terminá sin buscar nada.'] };
  await db.prepare('UPDATE investigacion_diaria SET ultima_at = ? WHERE user_id = ?').bind(now(), ctx.user.id).run();
  let lista = await delDia(db, ctx.user.id, hoy);
  // La primera después de activarla corre cualquier día, así ve cómo queda.
  const primera = !c.ultima_at || c.ultima_at < c.activada_at;
  if (!lista.length && !primera && !esHabil(hoy, await feriados(db))) return { activa: true, empresas: [], que_hacer: ['Hoy no es día hábil. Terminá sin buscar nada.'] };
  if (!lista.length) {
    const salen = elegir(await candidatas(db, ctx.user, hoy), c.por_dia, hoy);
    if (salen.length) {
      await db.batch(salen.map((s, i) => db.prepare('INSERT OR IGNORE INTO investigacion_dia (dia, company_id, user_id, motivo, orden) VALUES (?, ?, ?, ?, ?)').bind(hoy, s.id, ctx.user.id, s.motivo, i)));
      lista = await delDia(db, ctx.user.id, hoy);
    }
  }
  const faltan = lista.filter((x) => !x.hecha_at);
  if (!faltan.length) return { activa: true, empresas: [], que_hacer: [lista.length ? 'Las de hoy ya están. Terminá sin buscar nada.' : 'Hoy no hay ninguna empresa para mirar. Terminá sin buscar nada.'] };
  const { results } = await db.prepare(`SELECT titulo, voto FROM empresa_info WHERE user_id = ? AND voto IS NOT NULL ORDER BY created_at DESC LIMIT 30`).bind(ctx.user.id).all<{ titulo: string; voto: number }>();
  return {
    activa: true, empresas: faltan.map(({ id, nombre, motivo }) => ({ id, nombre, motivo })), que_hacer: PASOS,
    le_sirvio: results.filter((r) => r.voto > 0).slice(0, 10).map((r) => r.titulo), no_le_sirvio: results.filter((r) => r.voto < 0).slice(0, 10).map((r) => r.titulo),
  };
}

type Estado = 'apagada' | 'esperando' | 'andando' | 'parada';
async function estadoDe(db: D1Database, c: Config | null): Promise<Estado> {
  if (!c?.activa) return 'apagada';
  // Dos días hábiles enteros sin preguntar: la tarea no se creó o dejó de correr.
  const parada = habilesEntre(dia(0, c.ultima_at && c.ultima_at > c.activada_at ? c.ultima_at : c.activada_at), dia(), await feriados(db)) >= 2;
  return parada ? 'parada' : c.ultima_at && c.ultima_at >= c.activada_at ? 'andando' : 'esperando';
}

// Lo del Inicio: cómo viene la búsqueda y lo que encontró en la última semana, hasta que diga si le sirvió.
export async function diariaDe(db: D1Database, ctx: Ctx) {
  const user = ctx.user, c = await configDe(db, user.id), desde = dia(DIAS_PANEL);
  const [estado, hoy, encontrado, equipo] = await Promise.all([
    estadoDe(db, c), delDia(db, user.id, dia()),
    db.prepare(`SELECT i.id, i.tipo, i.titulo, i.detalle, i.ofrecer, i.fecha, i.fuente, i.url, i.estado, d.motivo, r.id AS empresa_id, r.name AS empresa
      FROM investigacion_dia d JOIN empresa_info i ON i.company_id = d.company_id AND i.user_id = d.user_id AND i.created_at >= d.dia JOIN records r ON r.id = d.company_id AND r.archived = 0
      WHERE d.user_id = ?1 AND d.dia >= ?2 AND i.tipo IN ('disparador', 'novedad') AND i.estado = 'activo' AND i.voto IS NULL AND ${conHistorialSql('r', user)}
      GROUP BY i.id ORDER BY i.tipo = 'disparador' DESC, i.id DESC LIMIT 30`).bind(user.id, desde).all<Record<string, unknown>>(),
    user.role === 'admin' ? db.prepare(`SELECT u.name AS persona, c.activa, c.por_dia, c.activada_at, c.ultima_at FROM investigacion_diaria c JOIN users u ON u.id = c.user_id AND u.active = 1
      ORDER BY u.name`).all<Config & { persona: string }>() : null,
  ]);
  return {
    estado, por_dia: c?.por_dia ?? 5, ultima_at: c?.ultima_at ?? null, hoy: { total: hoy.length, hechas: hoy.filter((h) => h.hecha_at).length }, novedades: encontrado.results,
    ...(equipo ? { equipo: await Promise.all(equipo.results.map(async (e) => ({ persona: e.persona, estado: await estadoDe(db, e), por_dia: e.por_dia, ultima_at: e.ultima_at }))) } : {}),
  };
}

export async function cambiarDiaria(db: D1Database, ctx: Ctx, b: Record<string, unknown>) {
  const c = await configDe(db, ctx.user.id);
  const por_dia = b.por_dia === undefined ? c?.por_dia ?? 5 : Number(b.por_dia);
  if (!POR_DIA.includes(por_dia)) throw new HttpError(400, `Cuántas por día: ${POR_DIA.join(', ')}.`);
  const activa = b.activa === undefined ? !!c?.activa : b.activa === true;
  // `activada_at` se mueve cada vez que la prende: desde ahí se cuenta si la tarea corre.
  await db.prepare(`INSERT INTO investigacion_diaria (user_id, activa, por_dia, activada_at) VALUES (?1, ?2, ?3, ?4)
    ON CONFLICT (user_id) DO UPDATE SET activa = ?2, por_dia = ?3, activada_at = CASE WHEN ?5 = 1 THEN ?4 ELSE activada_at END`)
    .bind(ctx.user.id, activa ? 1 : 0, por_dia, now(), b.activa === true ? 1 : 0).run();
}
