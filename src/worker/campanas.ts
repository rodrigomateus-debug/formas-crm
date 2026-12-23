import { EMPRESA, NOMBRE_INTERNOS } from '../empresa';
import type { Ctx, Env, User } from './env';
import { HttpError } from './env';
import { esMarketing } from './alcance';
import { normEmail, temasConfig } from './marketing';
import { consultaSegmento, contarSegmento } from './segmentos';
import { armar, catalogos, datosDeContactos, guardarPlantilla, leerMarca, leerPie, todosLosBloques, vistaPrevia, type Bloque } from './plantillas';
import { mandarPorGmail } from './avisos';
import { anotarFalla } from './errores';
import { conSeguimiento, leerSeguimiento } from './seguimiento';
import { cuentaSes, ErrorSes, FRENO, faltan, leerEnvio, linksDe, mandarSes, remitenteSes, tokenEnvio, type ConfigEnvio } from './envio';

// Email marketing, parte 5 (docs/EMAIL-MARKETING.md, CAM-01 a CAM-09 y CAM-11): campañas, en modo prueba.
//
// Una campaña es un mail copiado de una plantilla (así cambiar la plantilla no cambia lo que ya se aprobó; para traer los
// cambios se vuelve a copiar), a un segmento o lista, de un tema, con un remitente, aprobada por otra persona y con fecha.
// Cualquier cambio después de aprobada la devuelve a revisión (CAM-03). Todo lo que pasa queda en mk_campana_eventos.
//
// Al llegar la hora se arma la lista con la misma consulta del conteo (segmentos.ts) y se guarda un renglón por mail
// (mk_envios, único por campaña: nunca dos veces lo mismo a la misma casilla, CAM-05). Después, de a lotes, justo antes de
// «mandar» cada uno se vuelve a mirar la supresión, el permiso, el tema y el tope de la semana (CAM-06). En modo prueba (hasta
// la parte 6) el renglón queda «simulado»: se ve a quién le habría llegado y a quién se salteó y por qué, sin mandar nada.
// Lo único que sale de verdad son las pruebas (CAM-02), y solo a casillas de Formas, desde la casilla de quien la pide.
// Parte 6: con el envío real prendido (envio.ts), la campaña que se programa queda en modo «real» y cada mail sale por SES,
// a la tasa por segundo y con el tope por día de la configuración, cada uno con sus datos y su link de baja.
//
// Quién: ven Admin y Marketing (Solo mira, solo ve). Arman, piden revisión y mandan pruebas Admin y Marketing. Aprueba un
// administrador o alguien de Marketing que no sea quien la creó, quien la cambió por última vez ni quien pidió la revisión.

export const ESTADOS = ['borrador', 'en_revision', 'aprobada', 'programada', 'enviando', 'enviada', 'pausada', 'cancelada'] as const;
export type EstadoCampana = (typeof ESTADOS)[number];
const EDITABLE: EstadoCampana[] = ['borrador', 'en_revision', 'aprobada', 'programada'];
export const TOPE_DEFAULT = 2;
const LOTE = 500;
const MAX_PRUEBAS = 10;
const ZONA = 'America/Argentina/Buenos_Aires';

const puedeVer = (u: User) => u.role === 'admin' || esMarketing(u);
function asegurarVer(u: User) { if (!puedeVer(u)) throw new HttpError(403, 'Las campañas son de Marketing y los administradores.'); }
function asegurarArmar(u: User) {
  asegurarVer(u);
  if (u.role === 'viewer') throw new HttpError(403, 'Tu usuario es de solo lectura.');
}

interface FilaCampana {
  id: number; nombre: string; plantilla_id: number | null; asunto: string; preheader: string; bloques: string;
  segmento_id: number | null; tema: string | null; remitente_user_id: number | null; utm_campaign: string; modo: 'prueba' | 'real';
  estado: EstadoCampana; revision_por: number | null; revision_at: string | null; aprobada_por: number | null; aprobada_at: string | null;
  programada_para: string | null; programada_por: number | null; iniciada_at: string | null; terminada_at: string | null; resumen: string | null;
  user_id: number | null; updated_by: number | null; created_at: string; updated_at: string; archivado_at: string | null;
}
const parse = <T>(s: string | null | undefined, d: T): T => { try { return s ? JSON.parse(s) as T : d; } catch { return d; } };

// ---------- Hora de Argentina (CAM-04) ----------

// Cuánto le suma Argentina a UTC en ese instante, en minutos (hoy -180). Sale de la base de zonas horarias, así que si algún
// día vuelve el horario de verano se ajusta solo.
function desfase(ts: number) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: ZONA, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(ts)).map((x) => [x.type, x.value]));
  return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ts / 1000) * 1000) / 60000;
}
// «2026-12-10T09:30» en hora de Argentina → ISO en UTC.
export function deArgentina(local: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})$/.exec(String(local ?? '').trim());
  if (!m) throw new HttpError(400, 'La fecha va como día y hora (por ejemplo 2026-12-10 09:30).');
  const comoUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  let ts = comoUtc - desfase(comoUtc) * 60000;
  ts = comoUtc - desfase(ts) * 60000;
  return new Date(ts).toISOString();
}

// ---------- Configuración: el tope de la semana (CAM-06) ----------

export async function leerTope(db: D1Database) {
  const r = await db.prepare("SELECT value FROM settings WHERE key = 'mk_tope'").first<{ value: string }>();
  const n = Number(parse<{ por_semana?: number }>(r?.value, {}).por_semana);
  return Number.isInteger(n) && n >= 1 ? n : TOPE_DEFAULT;
}
export async function guardarTope(db: D1Database, ctx: Ctx, body: { por_semana?: unknown }) {
  if (ctx.user.role !== 'admin') throw new HttpError(403, 'El tope lo cambia un administrador.');
  const n = Number(body.por_semana);
  if (!Number.isInteger(n) || n < 1 || n > 7) throw new HttpError(400, 'El tope va de 1 a 7 mails por semana.');
  const antes = await leerTope(db);
  if (n !== antes) {
    await db.batch([
      db.prepare("INSERT INTO settings (key, value) VALUES ('mk_tope', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(JSON.stringify({ por_semana: n })),
      db.prepare("INSERT INTO mk_config_cambios (clave, antes, despues, user_id) VALUES ('mk_tope', ?, ?, ?)").bind(String(antes), String(n), ctx.user.id),
    ]);
  }
  return { por_semana: n };
}

// ---------- Leer ----------

async function fila(db: D1Database, id: number) {
  const r = await db.prepare('SELECT * FROM mk_campanas WHERE id = ? AND archivado_at IS NULL').bind(id).first<FilaCampana>();
  if (!r) throw new HttpError(404, 'Esa campaña no existe.');
  return r;
}

const evento = (db: D1Database, id: number, accion: string, user: number | null, detalle?: unknown, siCambio = false) =>
  db.prepare(`INSERT INTO mk_campana_eventos (campana_id, accion, detalle, user_id) SELECT ?, ?, ?, ? ${siCambio ? 'WHERE changes() = 1' : ''}`)
    .bind(id, accion, detalle == null ? null : typeof detalle === 'string' ? detalle : JSON.stringify(detalle), user);

function exigirVersion(c: FilaCampana, version?: string) {
  if (version !== undefined && version !== c.updated_at) throw new HttpError(409, 'La campaña cambió. Actualizá la pantalla y revisala de nuevo.');
}

// El contenido podría cambiar mientras se valida la audiencia. El evento depende del UPDATE
// anterior dentro del mismo batch. Una acción sobre una versión vieja no deja un evento falso.
async function transicion(db: D1Database, c: FilaCampana, ctx: Ctx, sets: string, args: unknown[], accion: string, detalle: unknown, vuelve = false) {
  const [r] = await db.batch([
    db.prepare(`UPDATE mk_campanas SET ${sets} WHERE id = ? AND estado = ? AND updated_at = ? AND archivado_at IS NULL`)
      .bind(...args, c.id, c.estado, c.updated_at),
    evento(db, c.id, accion, ctx.user.id, detalle, true),
    ...(vuelve ? [evento(db, c.id, 'volvio_a_revision', ctx.user.id, 'Se cambió después de aprobada', true)] : []),
    ...(accion === 'cancelada' ? [db.prepare(`UPDATE mk_envios SET estado = 'cancelado', procesado_at = ?
      WHERE campana_id = ? AND estado = 'pendiente' AND changes() = 1`).bind(new Date().toISOString(), c.id)] : []),
  ]);
  if (!r.meta.changes) throw new HttpError(409, 'La campaña cambió durante la operación. Volvé a revisarla.');
}

async function remitente(db: D1Database, userId: number | null) {
  if (!userId) return EMPRESA.nombre;
  const u = await db.prepare('SELECT name FROM users WHERE id = ?').bind(userId).first<{ name: string }>();
  const nombre = (u?.name ?? '').trim().split(/\s+/)[0];
  return nombre ? `${nombre} de ${EMPRESA.nombre}` : EMPRESA.nombre;
}

// Quién puede aprobar: Admin o Marketing (no Solo mira), y no quien la creó, la cambió por última vez o pidió la revisión,
// salvo que tenga «Aprueba sus propias campañas» (pedido de Rodrigo del 17/12/2026 para el gerente de marketing; lo da un
// administrador). Los controles de aprobar (supresión, antispam, segmento) corren igual.
const esPropia = (u: User, c: FilaCampana) => [c.user_id, c.updated_by, c.revision_por].includes(u.id);
function puedeAprobar(u: User, c: FilaCampana) {
  if (u.role === 'viewer' || !puedeVer(u)) return false;
  return !esPropia(u, c) || !!u.aprueba_propias_campanas;
}

async function envios(db: D1Database, id: number) {
  const { results } = await db.prepare('SELECT estado, motivo, COUNT(*) AS n FROM mk_envios WHERE campana_id = ? GROUP BY estado, motivo').bind(id)
    .all<{ estado: string; motivo: string | null; n: number }>();
  const out = { pendiente: 0, enviando: 0, simulado: 0, enviado: 0, salteado: 0, cancelado: 0, error: 0, dudoso: 0, salteados: {} as Record<string, number>,
    entregados: 0, rebotes: 0, quejas: 0 };
  for (const r of results) {
    (out as unknown as Record<string, number>)[r.estado] = ((out as unknown as Record<string, number>)[r.estado] ?? 0) + r.n;
    if (r.estado === 'salteado' && r.motivo) out.salteados[r.motivo] = (out.salteados[r.motivo] ?? 0) + r.n;
  }
  const m = await db.prepare(`SELECT COUNT(entregado_at) AS entregados, SUM(rebote = 'Permanent') AS rebotes, COUNT(queja_at) AS quejas
    FROM mk_envios WHERE campana_id = ? AND estado = 'enviado'`).bind(id).first<{ entregados: number; rebotes: number | null; quejas: number }>();
  out.entregados = m?.entregados ?? 0; out.rebotes = m?.rebotes ?? 0; out.quejas = m?.quejas ?? 0;
  return out;
}

const NOMBRES = `p.nombre AS plantilla, s.nombre AS segmento, s.tipo AS segmento_tipo, uc.name AS creo, ua.name AS aprobo, ur.name AS pidio`;
const JOINS = `LEFT JOIN mk_plantillas p ON p.id = c.plantilla_id LEFT JOIN mk_segmentos s ON s.id = c.segmento_id
  LEFT JOIN users uc ON uc.id = c.user_id LEFT JOIN users ua ON ua.id = c.aprobada_por LEFT JOIN users ur ON ur.id = c.revision_por`;

export async function listarCampanas(db: D1Database, ctx: Ctx) {
  asegurarVer(ctx.user);
  const { results } = await db.prepare(`SELECT c.id, c.nombre, c.asunto, c.estado, c.modo, c.tema, c.programada_para, c.iniciada_at, c.terminada_at, c.updated_at, ${NOMBRES},
      (SELECT COUNT(*) FROM mk_envios v WHERE v.campana_id = c.id AND v.estado IN ('simulado', 'enviado')) AS llegaron,
      (SELECT COUNT(*) FROM mk_envios v WHERE v.campana_id = c.id AND v.estado = 'salteado') AS salteados,
      (SELECT COUNT(*) FROM mk_envios v WHERE v.campana_id = c.id AND v.estado = 'pendiente') AS pendientes
    FROM mk_campanas c ${JOINS} WHERE c.archivado_at IS NULL
    ORDER BY CASE c.estado WHEN 'enviando' THEN 0 WHEN 'pausada' THEN 1 WHEN 'programada' THEN 2 WHEN 'en_revision' THEN 3 WHEN 'aprobada' THEN 4 WHEN 'borrador' THEN 5 ELSE 6 END,
      COALESCE(c.programada_para, c.updated_at) DESC`).all();
  return { campanas: results, tope: await leerTope(db), temas: await temasConfig(db), envio_real: (await leerEnvio(db)).activo,
    aprueban_propias: await apruebanPropias(db) };
}

// Quiénes tienen «Aprueba sus propias campañas» (activos). Se muestra en la lista de campañas; lo cambia un administrador.
export async function apruebanPropias(db: D1Database) {
  const { results } = await db.prepare('SELECT id, name FROM users WHERE aprueba_propias_campanas = 1 AND active = 1 AND deleted_at IS NULL ORDER BY name')
    .all<{ id: number; name: string }>();
  return results;
}

export async function verCampana(db: D1Database, ctx: Ctx, id: number) {
  asegurarVer(ctx.user);
  const c = await db.prepare(`SELECT c.*, ${NOMBRES} FROM mk_campanas c ${JOINS} WHERE c.id = ? AND c.archivado_at IS NULL`).bind(id)
    .first<FilaCampana & Record<string, unknown>>();
  if (!c) throw new HttpError(404, 'Esa campaña no existe.');
  const { results: eventos } = await db.prepare(`SELECT e.accion, e.detalle, e.created_at, u.name AS quien FROM mk_campana_eventos e LEFT JOIN users u ON u.id = e.user_id
    WHERE e.campana_id = ? ORDER BY e.created_at DESC, e.id DESC LIMIT 100`).bind(id).all<{ accion: string; detalle: string | null; created_at: string; quien: string | null }>();
  const armar = ctx.user.role !== 'viewer';
  return {
    ...c, bloques: parse<Bloque[]>(c.bloques, []), resumen: parse(c.resumen, null), remitente: await remitente(db, c.remitente_user_id),
    eventos: eventos.map((e) => ({ ...e, detalle: parse(e.detalle, e.detalle) })), envios: await envios(db, id), tope: await leerTope(db),
    // Parte 6: si el envío real está prendido, lo que se programe desde ahora sale de verdad.
    envio_real: (await leerEnvio(db)).activo,
    puede: {
      editar: armar && EDITABLE.includes(c.estado),
      pedir_revision: armar && c.estado === 'borrador',
      aprobar: c.estado === 'en_revision' && puedeAprobar(ctx.user, c),
      devolver: armar && c.estado === 'en_revision',
      programar: armar && c.estado === 'aprobada',
      desprogramar: armar && c.estado === 'programada',
      pausar: armar && c.estado === 'enviando',
      reanudar: armar && c.estado === 'pausada',
      cancelar: armar && ['borrador', 'en_revision', 'aprobada', 'programada', 'enviando', 'pausada'].includes(c.estado),
      borrar: armar && ['borrador', 'en_revision', 'aprobada', 'cancelada'].includes(c.estado),
      probar: armar,
    },
    // Por qué no puede aprobar, si es de los que aprueban pero la armó o la cambió.
    aprueba_otro: c.estado === 'en_revision' && armar && !puedeAprobar(ctx.user, c),
    // La puede aprobar aunque la armó o la cambió, porque tiene «Aprueba sus propias campañas».
    aprueba_propia: c.estado === 'en_revision' && puedeAprobar(ctx.user, c) && esPropia(ctx.user, c),
  };
}

// ---------- Crear y cambiar ----------

const slug = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

async function validarDatos(db: D1Database, b: { segmento_id?: unknown; tema?: unknown; remitente_user_id?: unknown }) {
  const out: { segmento_id?: number | null; tema?: string | null; remitente_user_id?: number | null } = {};
  if (b.segmento_id !== undefined) {
    const sid = b.segmento_id === null || b.segmento_id === '' ? null : Number(b.segmento_id);
    if (sid && !(await db.prepare('SELECT 1 FROM mk_segmentos WHERE id = ? AND archivado_at IS NULL').bind(sid).first())) throw new HttpError(400, 'Ese segmento o lista no existe.');
    out.segmento_id = sid || null;
  }
  if (b.tema !== undefined) {
    const t = b.tema ? String(b.tema) : null;
    if (t && !(await temasConfig(db)).some((x) => x.clave === t)) throw new HttpError(400, 'Ese tema no existe.');
    out.tema = t;
  }
  if (b.remitente_user_id !== undefined) {
    const u = b.remitente_user_id ? Number(b.remitente_user_id) : null;
    if (u && !(await db.prepare('SELECT 1 FROM users WHERE id = ? AND active = 1 AND deleted_at IS NULL').bind(u).first())) throw new HttpError(400, 'Esa persona no está en el Hub.');
    out.remitente_user_id = u;
  }
  return out;
}

async function contenidoDePlantilla(db: D1Database, plantillaId: unknown) {
  const p = await db.prepare('SELECT id, asunto, preheader, bloques FROM mk_plantillas WHERE id = ? AND archivado_at IS NULL').bind(Number(plantillaId))
    .first<{ id: number; asunto: string; preheader: string; bloques: string }>();
  if (!p) throw new HttpError(400, 'Elegí una plantilla que exista.');
  return p;
}

export interface CuerpoCampana { version?: string; nombre?: string; plantilla_id?: unknown; segmento_id?: unknown; tema?: unknown; remitente_user_id?: unknown;
  asunto?: string; preheader?: string; recargar_plantilla?: boolean }

export async function crearCampana(db: D1Database, ctx: Ctx, body: CuerpoCampana) {
  asegurarArmar(ctx.user);
  const nombre = String(body.nombre ?? '').trim().slice(0, 200);
  if (!nombre) throw new HttpError(400, 'Ponele un nombre a la campaña.');
  const p = await contenidoDePlantilla(db, body.plantilla_id);
  const d = await validarDatos(db, body);
  const ts = new Date().toISOString();
  const r = await db.prepare(`INSERT INTO mk_campanas (nombre, plantilla_id, asunto, preheader, bloques, segmento_id, tema, remitente_user_id, user_id, updated_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`)
    .bind(nombre, p.id, p.asunto, p.preheader, p.bloques, d.segmento_id ?? null, d.tema ?? null, d.remitente_user_id ?? null, ctx.user.id, ctx.user.id, ts, ts)
    .first<{ id: number }>();
  const id = r!.id;
  await db.batch([
    db.prepare('UPDATE mk_campanas SET utm_campaign = ? WHERE id = ?').bind(`${slug(nombre) || 'campana'}-${id}`, id),
    evento(db, id, 'creada', ctx.user.id, { plantilla_id: p.id }),
  ]);
  return verCampana(db, ctx, id);
}

// Duplicar (CAM-11): el contenido, el segmento y la configuración, en borrador y sin aprobación.
export async function duplicarCampana(db: D1Database, ctx: Ctx, id: number) {
  asegurarArmar(ctx.user);
  const c = await fila(db, id);
  const ts = new Date().toISOString();
  const r = await db.prepare(`INSERT INTO mk_campanas (nombre, plantilla_id, asunto, preheader, bloques, segmento_id, tema, remitente_user_id, user_id, updated_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`)
    .bind(`${c.nombre} (copia)`.slice(0, 200), c.plantilla_id, c.asunto, c.preheader, c.bloques, c.segmento_id, c.tema, c.remitente_user_id, ctx.user.id, ctx.user.id, ts, ts)
    .first<{ id: number }>();
  await db.batch([
    db.prepare('UPDATE mk_campanas SET utm_campaign = ? WHERE id = ?').bind(`${slug(c.nombre) || 'campana'}-${r!.id}`, r!.id),
    evento(db, r!.id, 'creada', ctx.user.id, { copia_de: id }),
  ]);
  return verCampana(db, ctx, r!.id);
}

export async function cambiarCampana(db: D1Database, ctx: Ctx, id: number, body: CuerpoCampana) {
  asegurarArmar(ctx.user);
  const c = await fila(db, id);
  exigirVersion(c, body.version);
  if (!EDITABLE.includes(c.estado)) throw new HttpError(409, 'Una campaña que ya arrancó no se cambia: se puede pausar, cancelar o duplicar.');
  const cambios: Record<string, unknown> = {};
  if (body.nombre !== undefined) {
    const n = String(body.nombre).trim().slice(0, 200);
    if (!n) throw new HttpError(400, 'Ponele un nombre a la campaña.');
    if (n !== c.nombre) cambios.nombre = n;
  }
  for (const k of ['asunto', 'preheader'] as const) {
    if (body[k] !== undefined && String(body[k]).trim() !== c[k]) cambios[k] = String(body[k]).trim();
  }
  if (body.recargar_plantilla || (body.plantilla_id !== undefined && Number(body.plantilla_id) !== c.plantilla_id)) {
    const p = await contenidoDePlantilla(db, body.plantilla_id ?? c.plantilla_id);
    Object.assign(cambios, { plantilla_id: p.id, asunto: p.asunto, preheader: p.preheader, bloques: p.bloques });
  }
  const d = await validarDatos(db, body);
  for (const [k, v] of Object.entries(d)) if (v !== (c as unknown as Record<string, unknown>)[k]) cambios[k] = v;
  if (!Object.keys(cambios).length) return verCampana(db, ctx, id);
  // Cualquier cambio que no sea el nombre, con la campaña aprobada o programada, la devuelve a revisión (CAM-03).
  const vuelve = ['aprobada', 'programada'].includes(c.estado) && Object.keys(cambios).some((k) => k !== 'nombre');
  const sets = Object.keys(cambios).map((k) => `${k} = ?`);
  const vals = Object.values(cambios);
  if (vuelve) sets.push("estado = 'en_revision'", 'aprobada_por = NULL', 'aprobada_at = NULL', 'programada_para = NULL', 'programada_por = NULL');
  const ts = new Date().toISOString();
  const detalle = Object.fromEntries(Object.keys(cambios).map((k) => [k, k === 'bloques' ? 'contenido de la plantilla' : cambios[k]]));
  await transicion(db, c, ctx, `${sets.join(', ')}, updated_by = ?, updated_at = ?`, [...vals, ctx.user.id, ts], 'cambiada', detalle, vuelve);
  return verCampana(db, ctx, id);
}

export async function borrarCampana(db: D1Database, ctx: Ctx, id: number) {
  asegurarArmar(ctx.user);
  const c = await fila(db, id);
  if (!['borrador', 'en_revision', 'aprobada', 'cancelada'].includes(c.estado)) throw new HttpError(409, 'Primero desprogramala o cancelala.');
  await db.batch([
    db.prepare('UPDATE mk_campanas SET archivado_at = ? WHERE id = ?').bind(new Date().toISOString(), id),
    evento(db, id, 'borrada', ctx.user.id),
  ]);
  return { ok: true };
}

// ---------- El mail como sale (vista previa, controles, pruebas) ----------

// UTM en todos los links (CAM-09): de qué campaña y de qué link vino cada visita. Los que ya traen UTM quedan como están.
// `salvo`: los links propios del mail (baja, preferencias, catálogo) no llevan UTM.
export function conUtm(html: string, texto: string, campana: string, salvo?: string) {
  const vistos = new Map<string, string>();
  const out = html.replace(/href="(https:\/\/[^"]+)"/g, (m, crudo: string) => {
    const raw = crudo.replace(/&amp;/g, '&');
    if (/[?&]utm_[a-z]+=/i.test(raw) || (salvo && raw.startsWith(salvo))) return m;
    let u: URL;
    try { u = new URL(raw); } catch { return m; }
    if (!vistos.has(raw)) {
      u.searchParams.set('utm_source', EMPRESA.utmSource);
      u.searchParams.set('utm_medium', 'email');
      u.searchParams.set('utm_campaign', campana);
      u.searchParams.set('utm_content', `link-${vistos.size + 1}`);
      vistos.set(raw, u.toString());
    }
    return `href="${vistos.get(raw)!.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`;
  });
  let txt = texto;
  // Los más largos primero, para no reemplazar un link adentro de otro.
  for (const [raw, nuevo] of [...vistos].sort((a, b) => b[0].length - a[0].length)) txt = txt.split(raw).join(nuevo);
  return { html: out, texto: txt };
}

async function mailDe(db: D1Database, ctx: Ctx, origin: string, c: FilaCampana, o: { contact_id?: number; ver?: string; oscuro?: boolean } = {}) {
  const v = await vistaPrevia(db, ctx, origin, { asunto: c.asunto, preheader: c.preheader, bloques: parse<Bloque[]>(c.bloques, []),
    contact_id: o.contact_id, ver: o.ver, oscuro: o.oscuro });
  return { ...v, ...conUtm(v.html, v.texto, c.utm_campaign), remitente: await remitente(db, c.remitente_user_id) };
}

// Lo que tiene que estar bien para pedir revisión, aprobar y arrancar: el mail se puede mandar (sin errores, con el
// domicilio en el pie), tiene segmento y tema, y le llega a alguien.
async function controles(db: D1Database, ctx: Ctx, origin: string, c: FilaCampana) {
  const m = await mailDe(db, ctx, origin, c);
  const errores = [...m.errores];
  const avisos = m.avisos.filter((a) => !a.startsWith('Falta el domicilio'));
  if (m.avisos.length !== avisos.length) errores.push('Falta el domicilio legal en el pie (lo carga un administrador en Plantillas → Pie legal).');
  if (!c.asunto.trim()) errores.push('Falta el asunto.');
  if (!c.segmento_id) errores.push('Elegí a qué segmento o lista va.');
  if (!c.tema) errores.push('Elegí el tema del envío: solo les llega a los que aceptaron ese tema.');
  let conteo: Awaited<ReturnType<typeof contarSegmento>> | null = null;
  if (c.segmento_id && c.tema) {
    try {
      conteo = await contarSegmento(db, ctx, { segmento_id: c.segmento_id, tema: c.tema, limite: 1 });
      if (!conteo.entran) errores.push('Con ese segmento y ese tema no le llega a nadie.');
    } catch (e) { errores.push((e as Error).message); }
  }
  return { errores, avisos, conteo, kb: m.kb };
}

export async function vistaPreviaCampana(db: D1Database, ctx: Ctx, origin: string, id: number, body: { contact_id?: number; ver?: string; oscuro?: boolean }) {
  asegurarVer(ctx.user);
  const c = await fila(db, id);
  const m = await mailDe(db, ctx, origin, c, body);
  const ctl = await controles(db, ctx, origin, c);
  return { asunto: m.asunto, preheader: m.preheader, html: m.html, texto: m.texto, kb: m.kb, remitente: m.remitente, errores: ctl.errores, avisos: ctl.avisos, conteo: ctl.conteo };
}

// Prueba (CAM-02): el mail tal cual, a casillas de Formas, con los datos de un contacto real si se elige uno.
// Sale por Gmail desde la casilla de quien la pide. Si no se puede (el Hub no tiene Gmail, o esa casilla es de otra empresa del
// grupo: Eros entra a Soutex Hub con la de Formas), sale por SES desde la dirección de los newsletters, aunque el envío real esté
// apagado: solo llega a casillas de la casa.
export function viaPrueba(env: Pick<Env, 'GOOGLE_SA_JSON' | 'AWS_SES_ACCESS_KEY_ID' | 'AWS_SES_SECRET_ACCESS_KEY'>, email: string, cfg: Pick<ConfigEnvio, 'desde' | 'responder_a'>): 'gmail' | 'ses' {
  const propia = EMPRESA.dominiosEnvian.includes(normEmail(email).split('@')[1] ?? '');
  if (propia && env.GOOGLE_SA_JSON) return 'gmail';
  if (env.AWS_SES_ACCESS_KEY_ID && env.AWS_SES_SECRET_ACCESS_KEY && cfg.desde && cfg.responder_a) return 'ses';
  if (!propia) throw new HttpError(400, `Con una casilla que no es de ${EMPRESA.nombre}, la prueba sale desde la dirección de los newsletters: falta configurarla en Email marketing → Envío.`);
  throw new HttpError(400, 'Gmail no está conectado al Hub, así que no se pueden mandar pruebas.');
}
export async function mandarPrueba(env: Env, ctx: Ctx, origin: string, id: number, body: { version?: string; emails?: unknown[]; contact_id?: number }) {
  asegurarArmar(ctx.user);
  const db = env.DB;
  const c = await fila(db, id);
  exigirVersion(c, body.version);
  const emails = [...new Set((body.emails?.length ? body.emails : [ctx.user.email]).map(normEmail).filter(Boolean))];
  if (emails.length > MAX_PRUEBAS) throw new HttpError(400, `Hasta ${MAX_PRUEBAS} casillas por prueba.`);
  const afuera = emails.filter((e) => !EMPRESA.dominiosInternos.includes(e.split('@')[1] ?? ''));
  if (afuera.length) throw new HttpError(400, `Las pruebas van solo a casillas de ${NOMBRE_INTERNOS}: ${afuera.join(', ')}.`);
  const cfg = await leerEnvio(db);
  const via = viaPrueba(env, ctx.user.email, cfg);
  const m = await mailDe(db, ctx, origin, c, { contact_id: body.contact_id ? Number(body.contact_id) : undefined });
  if (m.errores.length) throw new HttpError(400, m.errores.join(' '));
  if (via === 'ses') {
    const rem = await remitenteReal(db, c, cfg);
    for (const para of emails) {
      try {
        await mandarSes(env, cfg, { para, de: rem.de, responder_a: rem.responder_a, asunto: `[Prueba] ${m.asunto}`, html: m.html, texto: m.texto, encabezados: [], etiquetas: [{ Name: 'campana', Value: String(id) }] });
      } catch (e) { throw new HttpError(502, `No se pudo mandar la prueba a ${para}. Amazon SES contestó: ${(e as Error).message}`); }
    }
  } else for (const to of emails) await mandarPorGmail(env, ctx.user.email, to, `[Prueba] ${m.asunto}`, m.texto, m.html, m.remitente);
  await evento(db, id, 'prueba', ctx.user.id, { emails, contact_id: body.contact_id ?? null }).run();
  return { enviados: emails };
}

export async function comoPlantilla(db: D1Database, ctx: Ctx, origin: string, id: number, body: { nombre?: string }) {
  const c = await fila(db, id);
  return guardarPlantilla(db, ctx, origin, null, { nombre: String(body.nombre ?? '').trim() || `${c.nombre} (de la campaña)`, asunto: c.asunto,
    preheader: c.preheader, bloques: parse<Bloque[]>(c.bloques, []) });
}

// ---------- Aprobación y programación (CAM-01, CAM-03, CAM-04, CAM-07) ----------

function exigir(c: FilaCampana, ...estados: EstadoCampana[]) {
  if (!estados.includes(c.estado)) throw new HttpError(409, `La campaña está ${c.estado.replace('_', ' ')}.`);
}

export async function pedirRevision(db: D1Database, ctx: Ctx, origin: string, id: number, version?: string) {
  asegurarArmar(ctx.user);
  const c = await fila(db, id);
  exigirVersion(c, version);
  exigir(c, 'borrador');
  const ctl = await controles(db, ctx, origin, c);
  if (ctl.errores.length) throw new HttpError(400, ctl.errores.join(' '));
  const ts = new Date().toISOString();
  await transicion(db, c, ctx, "estado = 'en_revision', revision_por = ?, revision_at = ?, updated_at = ?", [ctx.user.id, ts, ts],
    'pidio_revision', { entran: ctl.conteo?.entran ?? 0 });
  return verCampana(db, ctx, id);
}

export async function aprobar(db: D1Database, ctx: Ctx, origin: string, id: number, version?: string) {
  asegurarArmar(ctx.user);
  const c = await fila(db, id);
  exigirVersion(c, version);
  exigir(c, 'en_revision');
  if (!puedeAprobar(ctx.user, c)) throw new HttpError(403, 'La aprueba otra persona: no quien la armó, la cambió o pidió la revisión (salvo quien tenga «Aprueba sus propias campañas»).');
  const ctl = await controles(db, ctx, origin, c);
  if (ctl.errores.length) throw new HttpError(400, ctl.errores.join(' '));
  const ts = new Date().toISOString();
  await transicion(db, c, ctx, "estado = 'aprobada', aprobada_por = ?, aprobada_at = ?, updated_at = ?", [ctx.user.id, ts, ts],
    'aprobada', { entran: ctl.conteo?.entran ?? 0, ...(esPropia(ctx.user, c) ? { propia: true } : {}) });
  return verCampana(db, ctx, id);
}

export async function devolver(db: D1Database, ctx: Ctx, id: number, body: { motivo?: string }) {
  asegurarArmar(ctx.user);
  const c = await fila(db, id);
  exigir(c, 'en_revision');
  const motivo = String(body.motivo ?? '').trim().slice(0, 500);
  if (!motivo) throw new HttpError(400, 'Contá qué hay que cambiar.');
  const ts = new Date().toISOString();
  await transicion(db, c, ctx, "estado = 'borrador', revision_por = NULL, revision_at = NULL, updated_at = ?", [ts],
    'devuelta', motivo);
  return verCampana(db, ctx, id);
}

export async function programar(env: Env, ctx: Ctx, origin: string, id: number, body: { version?: string; fecha?: string; ahora?: boolean; confirmo_real?: boolean }) {
  asegurarArmar(ctx.user);
  const db = env.DB;
  const c = await fila(db, id);
  exigirVersion(c, body.version);
  exigir(c, 'aprobada');
  // Parte 6: con el envío real prendido, la campaña sale de verdad. Se pide confirmarlo (en la pantalla y en Claude).
  const cfg = await leerEnvio(db);
  const modo = cfg.activo ? 'real' : 'prueba';
  if (modo === 'real') {
    const f = await faltan(env, cfg);
    if (f.length) throw new HttpError(400, `El envío real está prendido pero falta: ${f.join(' ')}`);
    if (body.confirmo_real !== true) throw new HttpError(400, 'Esta campaña sale de verdad (el envío real está prendido): confirmalo para programarla.');
  }
  const ahora = Date.now();
  const cuando = body.ahora ? new Date(ahora).toISOString() : deArgentina(String(body.fecha ?? ''));
  if (Date.parse(cuando) < ahora - 60_000) throw new HttpError(400, 'Esa hora ya pasó.');
  if (Date.parse(cuando) > ahora + 90 * 86400_000) throw new HttpError(400, 'Se programa hasta 90 días para adelante.');
  const ctl = await controles(db, ctx, origin, c);
  if (ctl.errores.length) throw new HttpError(400, ctl.errores.join(' '));
  await transicion(db, c, ctx, "estado = 'programada', modo = ?, programada_para = ?, programada_por = ?, updated_at = ?",
    [modo, cuando, ctx.user.id, new Date().toISOString()], 'programada', { para: cuando, modo });
  // «Ahora» en modo prueba: arranca en el momento (es solo la base de datos); lo que no entre en este lote sigue en el cron.
  // En modo real lo arranca el cron de marketing (cada 5 minutos), que es el que respeta la tasa y el tope del día.
  if (body.ahora && modo === 'prueba') await correrCampanas(env, { id });
  return verCampana(db, ctx, id);
}

async function pasar(db: D1Database, ctx: Ctx, id: number, de: EstadoCampana[], a: EstadoCampana, accion: string, extra: string[] = []) {
  asegurarArmar(ctx.user);
  const c = await fila(db, id);
  exigir(c, ...de);
  const ts = new Date().toISOString();
  await transicion(db, c, ctx, `estado = ?, ${[...extra, 'updated_at = ?'].join(', ')}`, [a, ts], accion, null);
  return verCampana(db, ctx, id);
}
export const desprogramar = (db: D1Database, ctx: Ctx, id: number) => pasar(db, ctx, id, ['programada'], 'aprobada', 'desprogramada', ['programada_para = NULL', 'programada_por = NULL']);
export const pausar = (db: D1Database, ctx: Ctx, id: number) => pasar(db, ctx, id, ['enviando'], 'pausada', 'pausada');
export const reanudar = (db: D1Database, ctx: Ctx, id: number) => pasar(db, ctx, id, ['pausada'], 'enviando', 'reanudada');
export const cancelar = (db: D1Database, ctx: Ctx, id: number) =>
  pasar(db, ctx, id, ['borrador', 'en_revision', 'aprobada', 'programada', 'enviando', 'pausada'], 'cancelada', 'cancelada');

// ---------- El envío (en modo prueba, simulado) ----------

async function ctxDe(db: D1Database, userId: number | null): Promise<Ctx> {
  // Con el usuario que la programó (si ya no está, un administrador): la lista sale de los contactos que esa persona ve.
  const u = await db.prepare(`SELECT * FROM users WHERE active = 1 AND deleted_at IS NULL AND (id = ? OR role = 'admin') ORDER BY id = ? DESC, id LIMIT 1`)
    .bind(userId ?? 0, userId ?? 0).first<User>();
  if (!u) throw new Error('No hay un usuario activo para correr la campaña.');
  return { user: u, source: 'marketing' };
}

// Arrancar: la lista congelada en mk_envios, una vez por casilla (CAM-05). INSERT OR IGNORE: si se corta y se reintenta,
// los que ya estaban quedan como estaban.
// 21/12/2026 (la campaña 1 de Eros no salió a las 10): la lista y el paso a «enviando» van en UN solo batch de D1 (una
// transacción, un solo pedido a la base). Antes eran dos pedidos y la corrida se cortaba justo después de la lista, que es
// pesada: la lista quedaba guardada pero la campaña seguía «programada» y se volvía a intentar cada 5 minutos sin error.
// Ahora, si la base recibe el pedido, arranca entera aunque la corrida se corte. El conteo del resumen (cuántos había en
// el segmento y por qué no entró el resto) va después y aparte: es solo para mostrar y no puede trabar el arranque.
async function iniciar(db: D1Database, c: FilaCampana) {
  const ctx = await ctxDe(db, c.programada_por);
  const pedido = { segmento_id: c.segmento_id!, tema: c.tema ?? undefined };
  const { base, binds } = await consultaSegmento(db, ctx, pedido);
  const ts = new Date().toISOString();
  await db.batch(sqlArranque(db, c, ts, base, binds));
  try {
    const conteo = await contarSegmento(db, ctx, { ...pedido, limite: 1 });
    const resumen = { total: conteo.total, entran: conteo.entran, repetidos: conteo.repetidos, excluidos: conteo.excluidos };
    await db.prepare('UPDATE mk_campanas SET resumen = ? WHERE id = ? AND iniciada_at = ? AND resumen IS NULL').bind(JSON.stringify(resumen), c.id, ts).run();
  } catch (e) {
    console.error(`Campaña ${c.id}: el resumen no se pudo contar (${(e as Error).message}); la campaña ya arrancó.`);
  }
}

// Las sentencias del arranque, en orden, para un solo db.batch: limpiar una lista vieja que no salió, la lista nueva, el
// estado y el evento «arranco» (con cuántos entraron, contados de la lista recién guardada). El evento se anota solo si
// esta corrida fue la que la arrancó.
export function sqlArranque(db: D1Database, c: Pick<FilaCampana, 'id' | 'modo' | 'updated_at'>, ts: string, base: string, binds: unknown[]) {
  return [
    // Si quedó una lista de un arranque que no terminó (o de antes de desprogramarla), se arma de nuevo con el segmento de
    // ahora: una campaña que sigue «programada» nunca mandó nada, así que esos pendientes no salieron a nadie.
    db.prepare(`DELETE FROM mk_envios WHERE campana_id = ? AND estado = 'pendiente' AND procesado_at IS NULL
      AND EXISTS (SELECT 1 FROM mk_campanas WHERE id = ? AND estado = 'programada' AND updated_at = ?)`).bind(c.id, c.id, c.updated_at),
    db.prepare(`INSERT OR IGNORE INTO mk_envios (campana_id, email, contact_id, created_at)
      SELECT ?, em, MIN(id), ? FROM (${base}) WHERE motivo = 'entra'
        AND EXISTS (SELECT 1 FROM mk_campanas WHERE id = ? AND estado = 'programada' AND updated_at = ?)
      GROUP BY em`).bind(c.id, ts, ...binds, c.id, c.updated_at),
    db.prepare("UPDATE mk_campanas SET estado = 'enviando', iniciada_at = ?, updated_at = ? WHERE id = ? AND estado = 'programada' AND updated_at = ?")
      .bind(ts, ts, c.id, c.updated_at),
    db.prepare(`INSERT INTO mk_campana_eventos (campana_id, accion, detalle, user_id)
      SELECT ?, 'arranco', json_object('entran', (SELECT COUNT(*) FROM mk_envios WHERE campana_id = ?), 'modo', ?), NULL
      WHERE changes() = 1`).bind(c.id, c.id, c.modo),
  ];
}

// Un lote: justo antes de «mandar» cada uno se vuelve a mirar si puede recibir (CAM-05) y el tope de la semana (CAM-06),
// sumando lo que le llegó de otras campañas. En modo prueba cuentan también las otras simulaciones (para ver el tope
// funcionando); el envío real cuenta solo lo enviado de verdad.
async function procesar(db: D1Database, c: FilaCampana, tope: number) {
  const { results } = await db.prepare("SELECT id FROM mk_envios WHERE campana_id = ? AND estado = 'pendiente' ORDER BY id LIMIT ?").bind(c.id, LOTE).all<{ id: number }>();
  if (!results.length) return 0;
  const ids = JSON.stringify(results.map((r) => r.id));
  const ts = new Date().toISOString();
  const hace7 = new Date(Date.now() - 7 * 86400_000).toISOString();
  const contados = c.modo === 'real' ? "('enviado', 'enviando')" : "('enviado', 'simulado')";
  await db.batch([
    db.prepare(`UPDATE mk_envios AS v SET procesado_at = ?, motivo = CASE
        WHEN NOT EXISTS (SELECT 1 FROM records r WHERE r.id = v.contact_id AND r.archived = 0 AND lower(trim(r.email)) = v.email) THEN 'sin_permiso'
        WHEN EXISTS (SELECT 1 FROM mk_supresion s WHERE s.email = v.email) THEN 'suprimido'
        WHEN (SELECT e.estado FROM mk_estado e WHERE e.contact_id = v.contact_id) = 'pausa' THEN 'pausa'
        WHEN COALESCE((SELECT e.estado FROM mk_estado e WHERE e.contact_id = v.contact_id), 'sin_permiso') != 'puede_recibir' THEN 'sin_permiso'
        WHEN ? IS NOT NULL AND NOT EXISTS (SELECT 1 FROM mk_estado e, json_each(COALESCE(e.temas, '[]')) j WHERE e.contact_id = v.contact_id AND j.value = ?) THEN 'sin_tema'
        WHEN (SELECT COUNT(*) FROM mk_envios w WHERE w.email = v.email AND w.campana_id != v.campana_id AND w.estado IN ${contados} AND w.procesado_at >= ?) >= ? THEN 'tope'
        ELSE NULL END
      WHERE v.id IN (SELECT value FROM json_each(?)) AND v.estado = 'pendiente'`).bind(ts, c.tema, c.tema, hace7, tope, ids),
    db.prepare(`UPDATE mk_envios SET estado = CASE WHEN motivo IS NULL THEN ? ELSE 'salteado' END
      WHERE id IN (SELECT value FROM json_each(?)) AND estado = 'pendiente' AND procesado_at = ?`).bind(c.modo === 'real' ? 'enviado' : 'simulado', ids, ts),
  ]);
  return results.length;
}

async function terminarSiListo(db: D1Database, id: number) {
  const queda = await db.prepare("SELECT 1 FROM mk_envios WHERE campana_id = ? AND estado IN ('pendiente', 'enviando') LIMIT 1").bind(id).first();
  if (queda) return false;
  const ts = new Date().toISOString();
  const e = await envios(db, id);
  const [fin] = await db.batch([
    db.prepare("UPDATE mk_campanas SET estado = 'enviada', terminada_at = ?, updated_at = ? WHERE id = ? AND estado = 'enviando'").bind(ts, ts, id),
    db.prepare(`INSERT INTO mk_campana_eventos (campana_id, accion, detalle)
      SELECT ?, 'terminada', ? WHERE changes() = 1`).bind(id, JSON.stringify({ llegaron: e.simulado + e.enviado, salteados: e.salteados })),
  ]);
  return !!fin.meta.changes;
}

// ---------- El envío real (parte 6) ----------

const LOTE_REAL = 100;
const DUDOSO_MIN = 15;
// Una corrida del cron de marketing (cada 5 minutos) manda durante hasta 4 minutos, así no se pisa con la siguiente.
export const CORRIDA_MS = 4 * 60_000;

interface Plan { cfg: ConfigEnvio; app: string; porSegundo: number; quedan: number; hasta: number; parar: string | null; frena: boolean }

// Cuánto se puede mandar en esta corrida: la tasa y el tope del día de la configuración, y lo que permite la cuenta de SES.
async function planDeEnvio(env: Env, hasta: number): Promise<Plan> {
  const db = env.DB;
  const cfg = await leerEnvio(db);
  const plan: Plan = { cfg, app: (env.APP_URL ?? '').replace(/\/$/, ''), porSegundo: cfg.por_segundo, quedan: 0, hasta, parar: null, frena: false };
  if (!cfg.activo) { plan.parar = 'El envío real está apagado (Email marketing → Envío): espera a que lo prendan.'; return plan; }
  const f = await faltan(env, cfg);
  if (!plan.app) f.push('La dirección pública del Hub (APP_URL).');
  if (f.length) { plan.parar = `Falta: ${f.join(' ')}`; return plan; }
  const hace24 = new Date(Date.now() - 86400_000).toISOString();
  const r = await db.prepare("SELECT COUNT(*) AS n FROM mk_envios WHERE estado IN ('enviado', 'enviando', 'dudoso') AND enviado_at >= ?").bind(hace24).first<{ n: number }>();
  plan.quedan = cfg.por_dia - (r?.n ?? 0);
  try {
    const a = await cuentaSes(env, cfg.region);
    if (!a.enviando || a.estado === 'SHUTDOWN') { plan.parar = 'SES tiene pausados los envíos de la cuenta.'; plan.frena = true; return plan; }
    if (a.por_segundo_max && a.por_segundo_max > 0) plan.porSegundo = Math.max(1, Math.min(plan.porSegundo, Math.floor(a.por_segundo_max)));
    if (a.max_24h != null && a.max_24h > 0 && a.enviados_24h != null) plan.quedan = Math.min(plan.quedan, Math.floor(a.max_24h - a.enviados_24h));
  } catch (e) {
    plan.parar = `No se pudo consultar la cuenta de SES: ${(e as Error).message}`;
    plan.frena = e instanceof ErrorSes && e.frenaTodo;
  }
  return plan;
}

// Un evento por motivo: si la campaña ya está esperando por lo mismo, no se repite cada 5 minutos.
async function eventoUnaVez(db: D1Database, id: number, accion: string, detalle: string) {
  const u = await db.prepare('SELECT accion, detalle FROM mk_campana_eventos WHERE campana_id = ? ORDER BY id DESC LIMIT 1').bind(id).first<{ accion: string; detalle: string | null }>();
  if (u?.accion === accion && u.detalle === detalle) return;
  await evento(db, id, accion, null, detalle).run();
}

async function frenar(db: D1Database, id: number, motivo: string) {
  const ts = new Date().toISOString();
  await db.batch([
    db.prepare("UPDATE mk_campanas SET estado = 'pausada', updated_at = ? WHERE id = ? AND estado = 'enviando'").bind(ts, id),
    evento(db, id, 'frenada', null, motivo, true),
  ]);
}

// Los frenos de la campaña (envio.ts, FRENO): muchos rebotes o quejas la pausan. Se reanuda a mano, después de revisar.
async function revisarFrenos(db: D1Database, id: number) {
  const r = await db.prepare(`SELECT COUNT(*) AS enviados, SUM(rebote = 'Permanent') AS rebotes, COUNT(queja_at) AS quejas
    FROM mk_envios WHERE campana_id = ? AND estado = 'enviado'`).bind(id).first<{ enviados: number; rebotes: number | null; quejas: number }>();
  const n = r?.enviados ?? 0;
  const reb = r?.rebotes ?? 0;
  const qj = r?.quejas ?? 0;
  const pct = (x: number) => `${(Math.round((x / n) * 1000) / 10).toLocaleString('es-AR')}%`;
  if (n >= FRENO.rebotes_min && reb / n >= FRENO.rebotes) {
    await frenar(db, id, `Rebotó el ${pct(reb)} (${reb} de ${n}): se pausó sola para no dañar la reputación del dominio. Revisá la lista antes de reanudar.`);
    return true;
  }
  if (qj >= FRENO.quejas_min && qj / n >= FRENO.quejas) {
    await frenar(db, id, `${qj} personas marcaron el mail como spam (${pct(qj)}): se pausó sola. Revisá el segmento y el contenido antes de reanudar.`);
    return true;
  }
  return false;
}

// Remitente: «Formas» o «<Nombre> de Formas», desde la dirección configurada. Las respuestas van a la persona que firma
// (si es de Formas) o a la casilla de respuestas.
async function remitenteReal(db: D1Database, c: FilaCampana, cfg: ConfigEnvio) {
  const nombre = await remitente(db, c.remitente_user_id);
  const u = c.remitente_user_id ? await db.prepare('SELECT email FROM users WHERE id = ? AND active = 1').bind(c.remitente_user_id).first<{ email: string }>() : null;
  const suyo = normEmail(u?.email);
  const deFormas = !!suyo && EMPRESA.dominiosEnvian.includes(suyo.split('@')[1] ?? '');
  return { de: remitenteSes(nombre, cfg.desde), responder_a: [deFormas ? suyo : cfg.responder_a] };
}

const espera = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

// Un lote real: los mismos controles que en modo prueba justo antes de mandar; los que pasan quedan «enviando» (tomados por
// esta corrida) y salen de a `porSegundo` por segundo. Devuelve cuántos tomó (0 = no queda nada para esta campaña).
async function procesarReal(env: Env, c: FilaCampana, tope: number, plan: Plan, mail: Awaited<ReturnType<typeof prepararReal>>) {
  const db = env.DB;
  const n = Math.min(LOTE_REAL, plan.quedan);
  if (n <= 0 || Date.now() >= plan.hasta) return 0;
  const { results } = await db.prepare("SELECT id, contact_id FROM mk_envios WHERE campana_id = ? AND estado = 'pendiente' ORDER BY id LIMIT ?")
    .bind(c.id, n).all<{ id: number; contact_id: number }>();
  if (!results.length) return 0;
  const datos = await datosDeContactos(db, results.map((v) => v.contact_id).filter(Boolean));
  let tomados = 0;
  for (let i = 0; i < results.length && !plan.parar && Date.now() < plan.hasta; i += plan.porSegundo) {
    const inicio = Date.now();
    const ids = JSON.stringify(results.slice(i, i + plan.porSegundo).map((r) => r.id));
    const ts = new Date(inicio).toISOString();
    const hace7 = new Date(inicio - 7 * 86400_000).toISOString();
    // Solo reservar los que salen ahora. La pausa, el apagado, la baja y el permiso
    // se leen en la misma transacción que los toma, después de la espera de tasa.
    const [reserva, enviadosAhora] = await db.batch([
      db.prepare(`UPDATE mk_envios AS v SET procesado_at = ?, motivo = CASE
          WHEN NOT EXISTS (SELECT 1 FROM records r WHERE r.id = v.contact_id AND r.archived = 0 AND lower(trim(r.email)) = v.email) THEN 'sin_permiso'
          WHEN EXISTS (SELECT 1 FROM mk_supresion s WHERE s.email = v.email) THEN 'suprimido'
          WHEN (SELECT e.estado FROM mk_estado e WHERE e.contact_id = v.contact_id) = 'pausa' THEN 'pausa'
          WHEN COALESCE((SELECT e.estado FROM mk_estado e WHERE e.contact_id = v.contact_id), 'sin_permiso') != 'puede_recibir' THEN 'sin_permiso'
          WHEN ? IS NOT NULL AND NOT EXISTS (SELECT 1 FROM mk_estado e, json_each(COALESCE(e.temas, '[]')) j WHERE e.contact_id = v.contact_id AND j.value = ?) THEN 'sin_tema'
          WHEN (SELECT COUNT(*) FROM mk_envios w WHERE w.email = v.email AND w.campana_id != v.campana_id AND w.estado IN ('enviado', 'enviando', 'dudoso') AND w.procesado_at >= ?) >= ? THEN 'tope'
          ELSE NULL END
        WHERE v.id IN (SELECT value FROM json_each(?)) AND v.estado = 'pendiente'
          AND EXISTS (SELECT 1 FROM mk_campanas WHERE id = ? AND estado = 'enviando' AND archivado_at IS NULL)
          AND EXISTS (SELECT 1 FROM settings WHERE key = 'mk_envio' AND json_extract(value, '$.activo') = 1)`)
        .bind(ts, c.tema, c.tema, hace7, tope, ids, c.id),
      db.prepare(`UPDATE mk_envios SET estado = CASE WHEN motivo IS NULL THEN 'enviando' ELSE 'salteado' END, enviado_at = CASE WHEN motivo IS NULL THEN ? END
        WHERE id IN (SELECT value FROM json_each(?)) AND estado = 'pendiente' AND procesado_at = ?
        RETURNING id, email, contact_id, estado`).bind(ts, ids, ts),
    ]);
    if (!reserva.meta.changes) break;
    tomados += reserva.meta.changes;
    const tanda = (enviadosAhora.results as Array<{ id: number; email: string; contact_id: number; estado: string }>)
      .filter((r) => r.estado === 'enviando');
    if (!tanda.length) continue;
    const guardar = await Promise.all(tanda.map(async (t) => {
      plan.quedan--;
      // Un rechazo o una entrega de SNS puede haberse registrado mientras SES respondía.
      const actual = "WHERE id = ? AND estado = 'enviando' AND procesado_at = ?";
      try {
        const m = await mail.para(t.id, t.email, datos.get(t.contact_id) ?? {});
        const mensaje = await mandarSes(env, plan.cfg, m);
        return db.prepare(`UPDATE mk_envios SET estado = 'enviado', mensaje_id = ? ${actual}`).bind(mensaje, t.id, ts);
      } catch (e) {
        const mensaje = (e as Error).message.slice(0, 500);
        if (e instanceof ErrorSes && e.incierto) {
          plan.parar ??= 'Sin confirmación de SES. Revisá los envíos dudosos antes de volver a mandar.';
          return db.prepare(`UPDATE mk_envios SET estado = 'dudoso', error = ? ${actual}`).bind(mensaje, t.id, ts);
        }
        plan.quedan++;
        if (e instanceof ErrorSes && (e.reintentar || e.frenaTodo)) {
          if (e.frenaTodo) { plan.parar = `SES no deja mandar: ${e.message}`; plan.frena = true; }
          else plan.parar ??= `SES pidió esperar: ${e.message}`;
          return db.prepare(`UPDATE mk_envios SET estado = CASE WHEN EXISTS (
            SELECT 1 FROM mk_campanas WHERE id = campana_id AND estado = 'cancelada'
          ) THEN 'cancelado' ELSE 'pendiente' END, procesado_at = NULL, enviado_at = NULL ${actual}`).bind(t.id, ts);
        }
        return db.prepare(`UPDATE mk_envios SET estado = 'error', error = ?, enviado_at = NULL ${actual}`).bind(mensaje, t.id, ts);
      }
    }));
    await db.batch(guardar);
    await espera(1000 - (Date.now() - inicio));
  }
  return tomados;
}

// Lo que se arma una vez por campaña (pie, marca, catálogos, remitente) y, con eso, el mail de cada persona.
async function prepararReal(env: Env, c: FilaCampana, plan: Plan) {
  const db = env.DB;
  const bloques = parse<Bloque[]>(c.bloques, []);
  const [pie, marca, cats, rem, seguimiento] = await Promise.all([leerPie(db), leerMarca(db), catalogos(db, todosLosBloques(bloques)), remitenteReal(db, c, plan.cfg), leerSeguimiento(db)]);
  const propios = `${plan.app}/d/mk/`;
  return {
    async para(envioId: number, email: string, datos: Parameters<typeof armar>[1]['datos']) {
      const token = await tokenEnvio(env, envioId);
      const l = linksDe(plan.app, token);
      const m = armar({ asunto: c.asunto, preheader: c.preheader, bloques }, {
        origin: plan.app, datos, pie, marca, catalogos: cats, bajaUrl: `${l.preferencias}?baja=1`, preferenciasUrl: l.preferencias, catalogoUrl: l.catalogo, seguimiento,
      });
      const u = conUtm(m.html, m.texto, c.utm_campaign, propios);
      // Parte 7: aperturas y clics (seguimiento.ts). La baja y las preferencias no pasan por el contador.
      if (seguimiento) u.html = await conSeguimiento(env, plan.app, envioId, token, u.html, [`${plan.app}/d/mk/p/`, `${plan.app}/d/mk/baja/`]);
      return {
        para: email, de: rem.de, responder_a: rem.responder_a, asunto: m.asunto, html: u.html, texto: u.texto,
        // Baja en un clic (RFC 8058): Gmail y Yahoo muestran «Darse de baja» y hacen un POST a esta dirección.
        encabezados: [{ Name: 'List-Unsubscribe', Value: `<${l.baja}>` }, { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' }],
        etiquetas: [{ Name: 'campana', Value: String(c.id) }, { Name: 'envio', Value: String(envioId) }],
      };
    },
  };
}

// Que dos corridas no manden a la vez (duplicarían la tasa por segundo): una sola tiene la llave hasta que termina o vence.
async function tomarLlave(db: D1Database, hasta: number) {
  const ahora = new Date().toISOString();
  const r = await db.prepare(`INSERT INTO settings (key, value) VALUES ('mk_envio_llave', ?1) ON CONFLICT (key) DO UPDATE SET value = ?1 WHERE settings.value < ?2`)
    .bind(new Date(hasta + 30_000).toISOString(), ahora).run();
  return (r.meta.changes ?? 0) > 0;
}
const soltarLlave = (db: D1Database) => db.prepare("UPDATE settings SET value = '' WHERE key = 'mk_envio_llave'").run();

// Del cron de marketing (cada 5 minutos) o de «Mandar ahora» (modo prueba): arranca las programadas que ya llegaron a su
// hora y avanza las que se están mandando, de a lotes. Una pausada o cancelada no avanza (CAM-07). `hasta`: hasta cuándo
// puede mandar mails reales esta corrida (desde un botón, unos segundos).
export async function correrCampanas(env: Env, o: { id?: number; lotes?: number; hasta?: number } = {}) {
  const db = env.DB;
  const ahora = new Date().toISOString();
  const filtro = o.id ? 'AND id = ?' : '';
  const binds = o.id ? [o.id] : [];
  const { results: listas } = await db.prepare(`SELECT * FROM mk_campanas WHERE archivado_at IS NULL AND estado = 'programada' AND programada_para <= ? ${filtro} ORDER BY programada_para`)
    .bind(ahora, ...binds).all<FilaCampana>();
  // Primero, por si el arranque se corta: la que debía arrancar hace más de 15 minutos y sigue «programada» (21/12/2026:
  // se trabó sin dejar error) queda anotada en Salud del Hub y en el historial de la campaña, una vez, para que no pase en silencio.
  await avisarAtrasadas(db, filtro, binds);
  for (const c of listas) {
    try { await iniciar(db, c); }
    catch (e) {
      console.error(`Campaña ${c.id}: ${(e as Error).message}`);
      // Una lista archivada o una exclusión inválida no se arreglan con otro intento del cron.
      if (e instanceof HttpError && [400, 403, 404, 409].includes(e.status)) {
        await db.prepare(`UPDATE mk_campanas SET estado = 'borrador', programada_para = NULL, programada_por = NULL,
          aprobada_por = NULL, aprobada_at = NULL, revision_por = NULL, revision_at = NULL, updated_at = ?
          WHERE id = ? AND estado = 'programada' AND updated_at = ?`).bind(ahora, c.id, c.updated_at).run();
      }
      await eventoUnaVez(db, c.id, 'error', (e as Error).message);
      await anotarFalla(db, e, { origen: 'tarea', ruta: `campaña ${c.id}: arrancar` }).catch(() => undefined);
    }
  }
  // Los que una corrida tomó y no terminó (se cortó en el medio): no se sabe si salieron, así que no se reintentan.
  await db.prepare(`UPDATE mk_envios SET estado = 'dudoso', error = 'La corrida se cortó mientras salía: no se sabe si llegó y no se reintenta, para no mandarlo dos veces.'
    WHERE estado = 'enviando' AND procesado_at < ?`).bind(new Date(Date.now() - DUDOSO_MIN * 60_000).toISOString()).run();
  const tope = await leerTope(db);
  let lotes = o.lotes ?? 10;
  const { results: activas } = await db.prepare(`SELECT * FROM mk_campanas WHERE archivado_at IS NULL AND estado = 'enviando' ${filtro} ORDER BY iniciada_at`)
    .bind(...binds).all<FilaCampana>();
  let plan: Plan | null = null;
  let llave = false;
  const sigue = async (id: number) => !!(await db.prepare("SELECT 1 FROM mk_campanas WHERE id = ? AND estado = 'enviando'").bind(id).first());
  try {
    for (const c of activas) {
      if (c.modo === 'real') {
        const hasta = o.hasta ?? Date.now() + CORRIDA_MS;
        if (!plan) {
          llave = await tomarLlave(db, hasta);
          plan = llave ? await planDeEnvio(env, hasta) : null;
        }
        if (!plan) continue;   // otra corrida está mandando
        if (plan.parar) {
          if (plan.frena) await frenar(db, c.id, plan.parar);
          else await eventoUnaVez(db, c.id, 'en_espera', plan.parar);
          continue;
        }
        if (await revisarFrenos(db, c.id)) continue;
        if (plan.quedan <= 0) { await eventoUnaVez(db, c.id, 'en_espera', 'Se llegó al tope de mails del día: sigue cuando haya cupo.'); continue; }
        const mail = await prepararReal(env, c, plan);
        while (await sigue(c.id)) {
          if (!(await procesarReal(env, c, tope, plan, mail))) break;
          if (plan.parar) break;
          if (await revisarFrenos(db, c.id)) break;
        }
        if (plan.parar) {
          if (plan.frena) await frenar(db, c.id, plan.parar);
          else await eventoUnaVez(db, c.id, 'en_espera', plan.parar);
        }
      } else {
        while (lotes > 0) {
          // Si la pausaron o cancelaron en el medio, para acá.
          if (!(await sigue(c.id))) break;
          lotes--;
          if (!(await procesar(db, c, tope))) break;
        }
        if (lotes <= 0) { await terminarSiListo(db, c.id); break; }
      }
      await terminarSiListo(db, c.id);
    }
  } finally {
    if (llave) await soltarLlave(db);
  }
  return { arrancadas: listas.length, activas: activas.length };
}

export const ATRASADA_MIN = 15;

async function avisarAtrasadas(db: D1Database, filtro: string, binds: unknown[]) {
  const limite = new Date(Date.now() - ATRASADA_MIN * 60_000).toISOString();
  const { results } = await db.prepare(`SELECT id, programada_para FROM mk_campanas WHERE archivado_at IS NULL AND estado = 'programada' AND programada_para <= ? ${filtro}`)
    .bind(limite, ...binds).all<{ id: number; programada_para: string }>();
  for (const c of results) {
    const hora = new Date(c.programada_para).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    const detalle = `Tenía que arrancar el ${hora} y sigue programada: el Hub la vuelve a intentar cada 5 minutos.`;
    const ya = await db.prepare("SELECT 1 FROM mk_campana_eventos WHERE campana_id = ? AND accion = 'atrasada' AND detalle = ?").bind(c.id, detalle).first();
    if (ya) continue;
    await evento(db, c.id, 'atrasada', null, detalle).run();
    await anotarFalla(db, new Error(`Campaña ${c.id} atrasada: no arrancó a la hora programada.`), { origen: 'tarea', ruta: `campaña ${c.id}: arrancar` }).catch(() => undefined);
  }
}

// A quiénes les llegó (o se saltearon) en una campaña: para revisar la simulación.
export async function enviosDeCampana(db: D1Database, ctx: Ctx, id: number, q: { estado?: string; motivo?: string; limite?: number; despues?: number }) {
  asegurarVer(ctx.user);
  await fila(db, id);
  const limite = Math.min(Math.max(Math.trunc(Number(q.limite)) || 100, 1), 500);
  const w = ['v.campana_id = ?'];
  const b: unknown[] = [id];
  if (q.despues) { w.push('v.id > ?'); b.push(q.despues); }
  if (q.estado === 'entregado') w.push("v.estado = 'enviado' AND v.entregado_at IS NOT NULL");
  else if (q.estado === 'rebote') w.push("v.estado = 'enviado' AND v.rebote = 'Permanent'");
  else if (q.estado === 'queja') w.push("v.estado = 'enviado' AND v.queja_at IS NOT NULL");
  else if (q.estado) { w.push('v.estado = ?'); b.push(q.estado); }
  if (q.motivo) { w.push('v.motivo = ?'); b.push(q.motivo); }
  const { results } = await db.prepare(`SELECT v.id, v.email, v.contact_id, v.estado, v.motivo, v.procesado_at, v.enviado_at, v.entregado_at, v.rebote, v.queja_at, v.error, r.name FROM mk_envios v LEFT JOIN records r ON r.id = v.contact_id
    WHERE ${w.join(' AND ')} ORDER BY v.id LIMIT ${limite + 1}`).bind(...b).all<{ id: number } & Record<string, unknown>>();
  return { envios: results.slice(0, limite), siguiente: results.length > limite ? results[limite - 1].id : null };
}
