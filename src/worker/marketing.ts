import type { Ctx, User } from './env';
import { HttpError } from './env';
import { esMarketing, esOperaciones } from './alcance';
import type { RecordRow } from './records';

// Email marketing, parte 1 (pedido de Rodrigo del 03/12/2026, sobre los requisitos de Eros; docs/EMAIL-MARKETING.md):
// el estado de marketing de cada contacto, la base de su permiso con evidencia, sus temas, la lista de supresión y un
// historial que no se borra. Todavía no se manda nada: esto es lo que después decide a quién sí y a quién no.
//
// Quién (todo se controla acá):
//   - Admin y Marketing: ven y cambian el estado, el permiso y los temas de cualquier contacto que ven, con motivo.
//   - Comercial y Back office: ven el estado de los contactos que ven (para no mandarle mails masivos desde Gmail a quien se
//     dio de baja) y pueden registrar una baja que les pidan. Nunca dan de alta.
//   - Producción y Logística: nada de esto.
//   - La lista de supresión: la ven Admin y Marketing; cargarla desde un CSV (bajas y rebotes de HubSpot, DataCrush), solo Admin.

export const ESTADOS = ['puede_recibir', 'sin_permiso', 'pausa'] as const;
export type EstadoGuardado = (typeof ESTADOS)[number];
export const MOTIVOS_SUPRESION = ['baja', 'rebote_duro', 'queja'] as const;
export type MotivoSupresion = (typeof MOTIVOS_SUPRESION)[number];
// El estado que vale: la supresión manda sobre lo guardado.
export type Estado = EstadoGuardado | 'baja' | 'rebotado' | 'queja';
const ESTADO_DE_SUPRESION: Record<MotivoSupresion, Estado> = { baja: 'baja', rebote_duro: 'rebotado', queja: 'queja' };

// Base del permiso (CON-03). Qué cuenta como «pedido o consentido» lo define el abogado (LEG-02).
export const BASES: Record<string, string> = {
  suscripcion: 'Se suscribió',
  cliente: 'Es cliente',
  presupuesto: 'Pidió presupuesto',
  evento: 'Evento o feria',
  manual: 'Alta manual con motivo',
};

export interface Tema { clave: string; nombre: string }
export const TEMAS_DEFAULT: Tema[] = [
  { clave: 'catalogos', nombre: 'Catálogos y novedades' },
  { clave: 'eventos', nombre: 'Eventos' },
  { clave: 'ofertas_shop', nombre: 'Ofertas de formas.shop' },
];
export async function temasConfig(db: D1Database): Promise<Tema[]> {
  const row = await db.prepare("SELECT value FROM settings WHERE key = 'mk_temas'").first<{ value: string }>();
  try { const t = row ? JSON.parse(row.value) : null; if (Array.isArray(t) && t.length) return t as Tema[]; } catch { /* default */ }
  return TEMAS_DEFAULT;
}

// ---------- El email ----------

export const normEmail = (v: unknown) => String(v ?? '').trim().toLowerCase();
const EMAIL_OK = /^[^\s@<>(),;:"]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;
export const emailValido = (e: string) => EMAIL_OK.test(e);

// Casillas personales (CON-06): las de reglas más estrictas en Gmail, Yahoo y Microsoft.
const PERSONALES = new Set([
  'gmail.com', 'googlemail.com', 'hotmail.com', 'hotmail.com.ar', 'hotmail.es', 'outlook.com', 'outlook.com.ar', 'outlook.es', 'live.com',
  'live.com.ar', 'msn.com', 'yahoo.com', 'yahoo.com.ar', 'yahoo.es', 'ymail.com', 'icloud.com', 'me.com', 'mac.com', 'aol.com',
  'protonmail.com', 'proton.me', 'gmx.com', 'fibertel.com.ar', 'speedy.com.ar', 'arnet.com.ar', 'ciudad.com.ar', 'yandex.com',
]);
// Casillas de rol (CON-09): las lee un sector, no una persona; se avisan y no se usan para calentar el dominio.
const ROLES = new Set(['info', 'ventas', 'compras', 'contacto', 'administracion', 'admin', 'rrhh', 'marketing', 'hola', 'consultas',
  'facturacion', 'pagos', 'proveedores', 'recepcion', 'comercial', 'atencion', 'soporte', 'office', 'sales', 'contact', 'hello',
  'noreply', 'no-reply', 'webmaster', 'postmaster']);
// Dominios descartables (mails temporales): se avisan.
const DESCARTABLES = new Set(['mailinator.com', 'yopmail.com', 'guerrillamail.com', '10minutemail.com', 'tempmail.com', 'temp-mail.org',
  'trashmail.com', 'sharklasers.com', 'dispostable.com', 'getnada.com', 'maildrop.cc']);

export function casilla(email: string) {
  const e = normEmail(email);
  const [local = '', dominio = ''] = e.split('@');
  return {
    tipo: !dominio ? null : PERSONALES.has(dominio) ? 'personal' as const : 'laboral' as const,
    rol: ROLES.has(local.replace(/[._-]?\d+$/, '')),
    descartable: DESCARTABLES.has(dominio),
  };
}

// ---------- Permisos ----------

const puedeVerMarketing = (u: User) => !esOperaciones(u);
export const puedeCambiarMarketing = (u: User) => u.role === 'admin' || esMarketing(u);
function asegurarVer(u: User) { if (!puedeVerMarketing(u)) throw new HttpError(403, 'El estado de marketing no está en tu perfil.'); }
function asegurarEscribir(u: User) { if (u.role === 'viewer') throw new HttpError(403, 'Tu usuario es de solo lectura.'); }
function asegurarCambiar(u: User) {
  asegurarEscribir(u);
  if (!puedeCambiarMarketing(u)) throw new HttpError(403, 'El permiso y los temas de marketing los cambian Marketing y los administradores.');
}

// ---------- Lectura ----------

interface FilaEstado { estado: EstadoGuardado; base: string | null; evidencia: string | null; base_at: string | null; temas: string; user_id: number | null; updated_at: string; quien: string | null }
interface FilaSupresion { email: string; motivo: MotivoSupresion; fuente: string; detalle: string | null; ocurrio_at: string | null; created_at: string; quien: string | null }

export async function supresionDe(db: D1Database, email: string) {
  const e = normEmail(email);
  if (!e) return null;
  return db.prepare('SELECT s.*, u.name AS quien FROM mk_supresion s LEFT JOIN users u ON u.id = s.user_id WHERE s.email = ?').bind(e).first<FilaSupresion>();
}

export async function marketingDe(db: D1Database, ctx: Ctx, rec: RecordRow) {
  asegurarVer(ctx.user);
  if (rec.object_type !== 'contact') throw new HttpError(400, 'El estado de marketing es de los contactos.');
  const email = normEmail(rec.email);
  const [fila, sup, hist, temas] = await Promise.all([
    db.prepare('SELECT m.*, u.name AS quien FROM mk_estado m LEFT JOIN users u ON u.id = m.user_id WHERE m.contact_id = ?').bind(rec.id).first<FilaEstado>(),
    supresionDe(db, email),
    db.prepare(`SELECT h.id, h.campo, h.antes, h.despues, h.motivo, h.origen, h.created_at, u.name AS quien FROM mk_historial h LEFT JOIN users u ON u.id = h.user_id
      WHERE h.contact_id = ?1 OR (?2 != '' AND h.email = ?2) ORDER BY h.created_at DESC, h.id DESC LIMIT 50`).bind(rec.id, email).all(),
    temasConfig(db),
  ]);
  const guardado: EstadoGuardado = fila?.estado ?? 'sin_permiso';
  return {
    email: email || null,
    estado: (sup ? ESTADO_DE_SUPRESION[sup.motivo] : guardado) as Estado,
    estado_guardado: guardado,
    puede_recibir: !sup && guardado === 'puede_recibir' && !!email,
    base: fila?.base ?? null,
    evidencia: fila?.evidencia ? JSON.parse(fila.evidencia) as Record<string, unknown> : null,
    base_at: fila?.base_at ?? null,
    temas: fila ? JSON.parse(fila.temas) as string[] : [],
    actualizado: fila ? { at: fila.updated_at, quien: fila.quien } : null,
    supresion: sup ? { motivo: sup.motivo, fuente: sup.fuente, detalle: sup.detalle, at: sup.ocurrio_at ?? sup.created_at, quien: sup.quien } : null,
    casilla: email ? casilla(email) : null,
    historial: hist.results,
    // Lo que la pantalla necesita para armar el formulario.
    opciones: { bases: BASES, temas },
    puede_cambiar: puedeCambiarMarketing(ctx.user) && ctx.user.role !== 'viewer',
    puede_dar_baja: ctx.user.role !== 'viewer' && !!email && !sup,
  };
}

// ---------- Cambios ----------

const hist = (db: D1Database, ctx: Ctx, r: { email: string | null; contactId: number | null; campo: string; antes: unknown; despues: unknown; motivo?: string | null; origen?: string }) =>
  db.prepare('INSERT INTO mk_historial (email, contact_id, campo, antes, despues, motivo, origen, user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(r.email || null, r.contactId, r.campo, r.antes == null ? null : String(r.antes), r.despues == null ? null : String(r.despues), r.motivo ?? null,
      r.origen ?? ctx.source, ctx.user.id);

export interface CambioMarketing { estado?: string; base?: string | null; evidencia?: Record<string, unknown> | null; base_at?: string | null; temas?: string[]; motivo?: string }

export async function cambiarMarketing(db: D1Database, ctx: Ctx, rec: RecordRow, body: CambioMarketing) {
  asegurarCambiar(ctx.user);
  if (rec.object_type !== 'contact') throw new HttpError(400, 'El estado de marketing es de los contactos.');
  const email = normEmail(rec.email);
  const motivo = String(body.motivo ?? '').trim();
  if (!motivo) throw new HttpError(400, 'Contá por qué lo cambiás: queda en el historial.');
  const antes = await db.prepare('SELECT * FROM mk_estado WHERE contact_id = ?').bind(rec.id).first<FilaEstado>();
  const estado = (body.estado ?? antes?.estado ?? 'sin_permiso') as EstadoGuardado;
  if (!ESTADOS.includes(estado)) throw new HttpError(400, 'Estado inválido: puede recibir, sin permiso o en pausa. Las bajas, rebotes y quejas van por la supresión.');
  const base = body.base === undefined ? antes?.base ?? null : body.base || null;
  if (base && !BASES[base]) throw new HttpError(400, 'Base del permiso inválida.');
  const temasValidos = new Set((await temasConfig(db)).map((t) => t.clave));
  const temas = body.temas === undefined ? (antes ? JSON.parse(antes.temas) as string[] : []) : [...new Set(body.temas.map(String))];
  const malos = temas.filter((t) => !temasValidos.has(t));
  if (malos.length) throw new HttpError(400, `Tema desconocido: ${malos.join(', ')}.`);
  if (estado === 'puede_recibir') {
    if (!email) throw new HttpError(400, 'El contacto no tiene email.');
    if (!emailValido(email)) throw new HttpError(400, `El email ${email} no parece válido.`);
    const sup = await supresionDe(db, email);
    if (sup) throw new HttpError(409, `${email} está en la lista de supresión (${sup.motivo === 'baja' ? 'se dio de baja' : sup.motivo === 'queja' ? 'marcó spam' : 'rebotó'}): solo vuelve si la persona se suscribe de nuevo y lo confirma desde su casilla.`);
    if (!base) throw new HttpError(400, 'Para que pueda recibir, elegí la base del permiso (cómo lo dio).');
    if (!temas.length) throw new HttpError(400, 'Elegí al menos un tema.');
  }
  // La evidencia: la que venga (formulario, archivo, texto aceptado) más quién y cuándo, y el motivo si es a mano.
  const cambiaBase = base !== (antes?.base ?? null) || body.evidencia !== undefined;
  const evidencia = cambiaBase
    ? (base ? JSON.stringify({ ...(body.evidencia ?? {}), detalle: (body.evidencia?.detalle as string | undefined) ?? motivo, cargado_por: ctx.user.name, origen: ctx.source }) : null)
    : antes?.evidencia ?? null;
  const baseAt = cambiaBase ? (base ? body.base_at || new Date().toISOString() : null) : antes?.base_at ?? null;
  const stmts: D1PreparedStatement[] = [
    db.prepare(`INSERT INTO mk_estado (contact_id, estado, base, evidencia, base_at, temas, user_id, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      ON CONFLICT(contact_id) DO UPDATE SET estado = ?2, base = ?3, evidencia = ?4, base_at = ?5, temas = ?6, user_id = ?7, updated_at = excluded.updated_at`)
      .bind(rec.id, estado, base, evidencia, baseAt, JSON.stringify(temas), ctx.user.id),
  ];
  const r = { email, contactId: rec.id, motivo };
  if (estado !== (antes?.estado ?? 'sin_permiso')) stmts.push(hist(db, ctx, { ...r, campo: 'estado', antes: antes?.estado ?? 'sin_permiso', despues: estado }));
  if (cambiaBase) stmts.push(hist(db, ctx, { ...r, campo: 'base', antes: antes?.base ?? null, despues: base }));
  const temasAntes = antes ? JSON.parse(antes.temas) as string[] : [];
  if ([...temasAntes].sort().join(',') !== [...temas].sort().join(',')) stmts.push(hist(db, ctx, { ...r, campo: 'temas', antes: temasAntes.join(', '), despues: temas.join(', ') }));
  await db.batch(stmts);
  return marketingDe(db, ctx, rec);
}

// Baja a pedido de la persona (por teléfono, por mail a su comercial): de todo el marketing y al instante (BAJ-03).
export async function darDeBaja(db: D1Database, ctx: Ctx, rec: RecordRow, motivo: string) {
  asegurarVer(ctx.user);
  asegurarEscribir(ctx.user);
  const email = normEmail(rec.email);
  if (!email) throw new HttpError(400, 'El contacto no tiene email.');
  const detalle = String(motivo ?? '').trim();
  if (!detalle) throw new HttpError(400, 'Contá cómo lo pidió (queda en el historial).');
  const ya = await supresionDe(db, email);
  if (ya) return marketingDe(db, ctx, rec);
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO mk_supresion (email, motivo, fuente, detalle, ocurrio_at, user_id) VALUES (?, 'baja', 'crm', ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), ?)")
      .bind(email, detalle, ctx.user.id),
    hist(db, ctx, { email, contactId: rec.id, campo: 'supresion', antes: null, despues: 'baja', motivo: detalle }),
  ]);
  return marketingDe(db, ctx, rec);
}

// ---------- Lista de supresión ----------

export async function listaSupresion(db: D1Database, ctx: Ctx, q: { buscar?: string; motivo?: string; limite?: number; desde?: number }) {
  if (!puedeCambiarMarketing(ctx.user)) throw new HttpError(403, 'La lista de supresión la ven Marketing y los administradores.');
  const where: string[] = [];
  const binds: unknown[] = [];
  if (q.buscar) { where.push('s.email LIKE ?'); binds.push(`%${normEmail(q.buscar)}%`); }
  if (q.motivo && (MOTIVOS_SUPRESION as readonly string[]).includes(q.motivo)) { where.push('s.motivo = ?'); binds.push(q.motivo); }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const limite = Math.min(Math.max(Number(q.limite) || 100, 1), 500);
  const desde = Math.max(Number(q.desde) || 0, 0);
  const [filas, totales] = await db.batch([
    db.prepare(`SELECT s.email, s.motivo, s.fuente, s.detalle, COALESCE(s.ocurrio_at, s.created_at) AS at, u.name AS quien,
        (SELECT r.id FROM records r WHERE r.object_type = 'contact' AND r.email = s.email AND r.archived = 0 LIMIT 1) AS contact_id
      FROM mk_supresion s LEFT JOIN users u ON u.id = s.user_id ${w} ORDER BY COALESCE(s.ocurrio_at, s.created_at) DESC LIMIT ${limite} OFFSET ${desde}`).bind(...binds),
    db.prepare('SELECT motivo, COUNT(*) AS n FROM mk_supresion GROUP BY motivo'),
  ]);
  const cuenta = Object.fromEntries(MOTIVOS_SUPRESION.map((m) => [m, 0])) as Record<MotivoSupresion, number>;
  for (const t of totales.results as Array<{ motivo: MotivoSupresion; n: number }>) cuenta[t.motivo] = t.n;
  return { filas: filas.results, totales: cuenta, total: Object.values(cuenta).reduce((a, b) => a + b, 0) };
}

const MOTIVO_TEXTO: Record<string, MotivoSupresion> = {
  baja: 'baja', 'dado de baja': 'baja', unsubscribed: 'baja', unsubscribe: 'baja', optout: 'baja', 'opt-out': 'baja',
  rebote: 'rebote_duro', rebote_duro: 'rebote_duro', 'rebote duro': 'rebote_duro', rebotado: 'rebote_duro', bounce: 'rebote_duro', 'hard bounce': 'rebote_duro', hard_bounce: 'rebote_duro',
  queja: 'queja', spam: 'queja', complaint: 'queja',
};

// Cargar bajas, rebotes y quejas de otro sistema (HubSpot, DataCrush): solo Admin. Lo que ya estaba queda como estaba.
export async function importarSupresion(db: D1Database, ctx: Ctx, filas: Array<Record<string, unknown>>, fuenteDefault: string) {
  if (ctx.user.role !== 'admin') throw new HttpError(403, 'La lista de supresión se carga desde un archivo solo con un usuario administrador.');
  if (!Array.isArray(filas) || !filas.length) throw new HttpError(400, 'El archivo no tiene filas.');
  if (filas.length > 2000) throw new HttpError(400, 'Hasta 2.000 filas por vez.');
  const fuenteBase = String(fuenteDefault || 'importacion').trim().toLowerCase().slice(0, 40);
  const res = { agregados: 0, ya_estaban: 0, errores: [] as Array<{ fila: number; error: string }> };
  const vistos = new Set<string>();
  const validas: Array<{ email: string; motivo: MotivoSupresion; fuente: string; fecha: string | null; detalle: string | null }> = [];
  filas.forEach((f, i) => {
    const email = normEmail(f.email);
    const motivo = MOTIVO_TEXTO[String(f.motivo ?? '').trim().toLowerCase()];
    if (!emailValido(email)) { res.errores.push({ fila: i + 1, error: `Email inválido: «${String(f.email ?? '')}»` }); return; }
    if (!motivo) { res.errores.push({ fila: i + 1, error: `Motivo desconocido: «${String(f.motivo ?? '')}» (baja, rebote o queja)` }); return; }
    if (vistos.has(email)) return;
    vistos.add(email);
    const fecha = f.fecha ? new Date(String(f.fecha)) : null;
    validas.push({ email, motivo, fuente: String(f.fuente || fuenteBase).trim().toLowerCase().slice(0, 40),
      fecha: fecha && !isNaN(fecha.getTime()) ? fecha.toISOString() : null, detalle: f.detalle ? String(f.detalle).slice(0, 300) : null });
  });
  // De a 50 por tanda: D1 escribe en serie y no queremos tapar la base (sobrecarga.ts).
  for (let i = 0; i < validas.length; i += 50) {
    const tanda = validas.slice(i, i + 50);
    const ph = tanda.map(() => '?').join(',');
    const ya = new Set((await db.prepare(`SELECT email FROM mk_supresion WHERE email IN (${ph})`).bind(...tanda.map((t) => t.email)).all<{ email: string }>()).results.map((r) => r.email));
    const nuevas = tanda.filter((t) => !ya.has(t.email));
    res.ya_estaban += tanda.length - nuevas.length;
    if (!nuevas.length) continue;
    const contactos = new Map((await db.prepare(`SELECT email, id FROM records WHERE object_type = 'contact' AND archived = 0 AND email IN (${nuevas.map(() => '?').join(',')})`)
      .bind(...nuevas.map((t) => t.email)).all<{ email: string; id: number }>()).results.map((r) => [r.email, r.id]));
    await db.batch(nuevas.flatMap((t) => [
      db.prepare('INSERT OR IGNORE INTO mk_supresion (email, motivo, fuente, detalle, ocurrio_at, user_id) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(t.email, t.motivo, t.fuente, t.detalle, t.fecha, ctx.user.id),
      hist(db, ctx, { email: t.email, contactId: contactos.get(t.email) ?? null, campo: 'supresion', antes: null, despues: t.motivo, motivo: t.detalle ?? `Cargado desde ${t.fuente}`, origen: t.fuente }),
    ]));
    res.agregados += nuevas.length;
  }
  return res;
}
