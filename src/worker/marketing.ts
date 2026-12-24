import { EMPRESA } from '../empresa';
import { TEXTOS_EMPRESA } from './textosEmpresa';
import type { Ctx, User } from './env';
import { HttpError } from './env';
import { esMarketing, esOperaciones } from './alcance';
import type { RecordRow } from './records';
import { DOMINIOS_FORMAS, tieneRelacionSql } from './relacion';
import { likeContiene } from './like';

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
  conversacion: 'Habló con un comercial',
};

export interface Tema { clave: string; nombre: string }
export const TEMAS_DEFAULT: Tema[] = TEXTOS_EMPRESA.temas;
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
export const PERSONALES = new Set([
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

const hist = (db: D1Database, ctx: Ctx, r: { email: string | null; contactId: number | null; campo: string; antes: unknown; despues: unknown; motivo?: string | null; origen?: string; siCambio?: boolean }) =>
  db.prepare(`INSERT INTO mk_historial (email, contact_id, campo, antes, despues, motivo, origen, user_id)
    SELECT ?, ?, ?, ?, ?, ?, ?, ? ${r.siCambio ? 'WHERE changes() = 1' : ''}`)
    .bind(r.email || null, r.contactId, r.campo, r.antes == null ? null : String(r.antes), r.despues == null ? null : String(r.despues), r.motivo ?? null,
      r.origen ?? ctx.source, ctx.user.id);

export interface CambioMarketing { email?: string | null; estado?: string; base?: string | null; evidencia?: Record<string, unknown> | null; base_at?: string | null; temas?: string[]; motivo?: string }

export async function cambiarMarketing(db: D1Database, ctx: Ctx, rec: RecordRow, body: CambioMarketing) {
  asegurarCambiar(ctx.user);
  if (rec.object_type !== 'contact') throw new HttpError(400, 'El estado de marketing es de los contactos.');
  const email = normEmail(rec.email);
  const correoCambio = 'Cambió la dirección de correo. Actualizá la ficha antes de cambiar el permiso.';
  if (body.email !== undefined && normEmail(body.email) !== email) throw new HttpError(409, correoCambio);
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
    db.prepare(`INSERT INTO mk_estado (contact_id, estado, base, evidencia, base_at, temas, user_id, updated_at)
      SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      FROM records WHERE id = ?1 AND archived = 0 AND lower(trim(coalesce(email, ''))) = ?8
      ON CONFLICT(contact_id) DO UPDATE SET estado = ?2, base = ?3, evidencia = ?4, base_at = ?5, temas = ?6, user_id = ?7, updated_at = excluded.updated_at`)
      .bind(rec.id, estado, base, evidencia, baseAt, JSON.stringify(temas), ctx.user.id, email),
  ];
  const r = { email, contactId: rec.id, motivo, siCambio: true };
  if (estado !== (antes?.estado ?? 'sin_permiso')) stmts.push(hist(db, ctx, { ...r, campo: 'estado', antes: antes?.estado ?? 'sin_permiso', despues: estado }));
  if (cambiaBase) stmts.push(hist(db, ctx, { ...r, campo: 'base', antes: antes?.base ?? null, despues: base }));
  const temasAntes = antes ? JSON.parse(antes.temas) as string[] : [];
  if ([...temasAntes].sort().join(',') !== [...temas].sort().join(',')) stmts.push(hist(db, ctx, { ...r, campo: 'temas', antes: temasAntes.join(', '), despues: temas.join(', ') }));
  const [guardado] = await db.batch(stmts);
  if (!guardado.meta.changes) throw new HttpError(409, correoCambio);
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

// Columnas por las que se puede ordenar la lista (pantalla y conector). Los vacíos van siempre al final.
export const ORDEN_SUPRESION: Record<string, string> = {
  email: 's.email COLLATE NOCASE',
  motivo: "CASE s.motivo WHEN 'baja' THEN 1 WHEN 'rebote_duro' THEN 2 WHEN 'queja' THEN 3 END",
  cuando: 'COALESCE(s.ocurrio_at, s.created_at)',
  fuente: 's.fuente COLLATE NOCASE',
  quien: 'u.name COLLATE NOCASE',
  detalle: "NULLIF(s.detalle, '') COLLATE NOCASE",
};
function ordenSupresion(orden: string | undefined, dir: string | undefined) {
  const expr = orden ? ORDEN_SUPRESION[orden] : undefined;
  if (!expr) return 'COALESCE(s.ocurrio_at, s.created_at) DESC, s.email';
  const valor = expr.replace(/ COLLATE NOCASE$/, '');
  return `(${valor}) IS NULL, ${expr} ${dir === 'desc' ? 'DESC' : 'ASC'}, s.email`;
}

export async function listaSupresion(db: D1Database, ctx: Ctx, q: { buscar?: string; motivo?: string; limite?: number; desde?: number; orden?: string; dir?: string }) {
  if (!puedeCambiarMarketing(ctx.user)) throw new HttpError(403, 'La lista de supresión la ven Marketing y los administradores.');
  const where: string[] = [];
  const binds: unknown[] = [];
  if (q.buscar) { where.push('s.email LIKE ?'); binds.push(likeContiene(normEmail(q.buscar))); }
  if (q.motivo && (MOTIVOS_SUPRESION as readonly string[]).includes(q.motivo)) { where.push('s.motivo = ?'); binds.push(q.motivo); }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const limite = Math.min(Math.max(Number(q.limite) || 100, 1), 500);
  const desde = Math.max(Number(q.desde) || 0, 0);
  const [filas, totales] = await db.batch([
    db.prepare(`SELECT s.email, s.motivo, s.fuente, s.detalle, COALESCE(s.ocurrio_at, s.created_at) AS at, u.name AS quien,
        (SELECT r.id FROM records r INDEXED BY records_email WHERE r.object_type = 'contact' AND r.email = s.email AND r.archived = 0
          ORDER BY r.updated_at DESC LIMIT 1) AS contact_id
      FROM mk_supresion s LEFT JOIN users u ON u.id = s.user_id ${w} ORDER BY ${ordenSupresion(q.orden, q.dir)} LIMIT ${limite} OFFSET ${desde}`).bind(...binds),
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

// ---------- Importar con permiso (parte 2: IMP-02, IMP-03, IMP-04, IMP-07) ----------

// Errores de tipeo comunes en los dominios de las casillas personales (IMP-04): se sugiere la corrección.
const TIPEOS: Record<string, string> = {
  'gmial.com': 'gmail.com', 'gmai.com': 'gmail.com', 'gmal.com': 'gmail.com', 'gamil.com': 'gmail.com', 'gnail.com': 'gmail.com', 'gmaill.com': 'gmail.com',
  'gmail.co': 'gmail.com', 'gmail.cm': 'gmail.com', 'gmail.om': 'gmail.com', 'gmail.comm': 'gmail.com', 'gmail.com.ar': 'gmail.com', 'gmeil.com': 'gmail.com',
  'hotmal.com': 'hotmail.com', 'hotmial.com': 'hotmail.com', 'hotmai.com': 'hotmail.com', 'hotmil.com': 'hotmail.com', 'hotamil.com': 'hotmail.com',
  'homail.com': 'hotmail.com', 'hormail.com': 'hotmail.com', 'hotmail.co': 'hotmail.com', 'hotmail.cm': 'hotmail.com', 'hotmaill.com': 'hotmail.com',
  'hotmail.com.arg': 'hotmail.com.ar', 'hotmal.com.ar': 'hotmail.com.ar', 'hotmial.com.ar': 'hotmail.com.ar',
  'yaho.com': 'yahoo.com', 'yahooo.com': 'yahoo.com', 'yahoo.co': 'yahoo.com', 'yaho.com.ar': 'yahoo.com.ar',
  'outlok.com': 'outlook.com', 'outllok.com': 'outlook.com', 'outlook.co': 'outlook.com', 'otlook.com': 'outlook.com',
  'icloud.co': 'icloud.com', 'iclod.com': 'icloud.com', 'live.co': 'live.com',
};
export function sugerenciaTipeo(email: string): string | null {
  const [local, dominio = ''] = normEmail(email).split('@');
  if (!local || !dominio) return null;
  let d = TIPEOS[dominio];
  if (!d && /\.(con|cpm|cmo|vom|xom)(\.ar)?$/.test(dominio)) d = dominio.replace(/\.(con|cpm|cmo|vom|xom)(\.ar)?$/, '.com$2');
  if (!d && /\.com\.ra$/.test(dominio)) d = dominio.replace(/\.com\.ra$/, '.com.ar');
  return d && d !== dominio ? `${local}@${d}` : null;
}

// ¿El dominio recibe mails? Se pregunta por DNS sobre HTTPS (MX y, si no hay, A). Si la consulta falla, no se sabe: null.
async function recibeCorreo(dns: string, dominio: string): Promise<boolean | null> {
  const q = async (tipo: 'MX' | 'A') => {
    const r = await fetch(`${dns}?name=${encodeURIComponent(dominio)}&type=${tipo}`, { headers: { accept: 'application/dns-json' } });
    if (!r.ok) throw new Error(String(r.status));
    return r.json<{ Status: number; Answer?: Array<{ type: number }> }>();
  };
  try {
    const mx = await q('MX');
    if (mx.Status === 3) return false;   // NXDOMAIN: el dominio no existe
    if (mx.Answer?.some((a) => a.type === 15)) return true;
    const a = await q('A');
    return !!a.Answer?.some((x) => x.type === 1);
  } catch { return null; }
}

export type ProblemaEmail = 'invalido' | 'tipeo' | 'sin_correo' | 'suprimido' | 'duplicado';
export interface RevisionEmail { fila: number; email: string; problema: ProblemaEmail | null; sugerencia?: string; rol?: boolean; descartable?: boolean; motivo_supresion?: string }

// Revisa los mails de un archivo antes de importarlo: mal escritos, errores de tipeo, dominios que no reciben mails,
// repetidos en el archivo y los que están en la supresión. Lo usan Marketing y los administradores.
export async function revisarEmails(db: D1Database, ctx: Ctx, emails: unknown[], dnsUrl?: string) {
  if (!puedeCambiarMarketing(ctx.user)) throw new HttpError(403, 'Revisar mails para marketing es de Marketing y los administradores.');
  if (!Array.isArray(emails)) throw new HttpError(400, 'Faltan los mails.');
  if (emails.length > 5000) throw new HttpError(400, 'Hasta 5.000 mails por vez.');
  const lista = emails.map((e, i) => ({ fila: i + 1, email: normEmail(e) })).filter((x) => x.email);
  const vistos = new Set<string>();
  const out: RevisionEmail[] = [];
  const validos: RevisionEmail[] = [];
  for (const { fila, email } of lista) {
    const c = casilla(email);
    const r: RevisionEmail = { fila, email, problema: null, ...(c.rol ? { rol: true } : {}), ...(c.descartable ? { descartable: true } : {}) };
    const sug = sugerenciaTipeo(email);
    if (!emailValido(email)) r.problema = 'invalido';
    else if (sug) { r.problema = 'tipeo'; r.sugerencia = sug; }
    else if (vistos.has(email)) r.problema = 'duplicado';
    vistos.add(email);
    out.push(r);
    if (!r.problema) validos.push(r);
  }
  // Supresión, de a 100.
  const unicos = [...new Set(validos.map((v) => v.email))];
  const sup = new Map<string, string>();
  for (let i = 0; i < unicos.length; i += 100) {
    const t = unicos.slice(i, i + 100);
    for (const s of (await db.prepare(`SELECT email, motivo FROM mk_supresion WHERE email IN (${t.map(() => '?').join(',')})`).bind(...t).all<{ email: string; motivo: string }>()).results) sup.set(s.email, s.motivo);
  }
  // Dominios: los personales conocidos reciben seguro; el resto se pregunta (hasta 150 dominios por revisión).
  const dominios = [...new Set(validos.map((v) => v.email.split('@')[1]))].filter((d) => !PERSONALES.has(d)).slice(0, 150);
  const recibe = new Map<string, boolean | null>();
  const dns = (dnsUrl || 'https://cloudflare-dns.com/dns-query').replace(/\/$/, '');
  for (let i = 0; i < dominios.length; i += 15) {
    const t = dominios.slice(i, i + 15);
    (await Promise.all(t.map((d) => recibeCorreo(dns, d)))).forEach((ok, j) => recibe.set(t[j], ok));
  }
  for (const v of validos) {
    if (sup.has(v.email)) { v.problema = 'suprimido'; v.motivo_supresion = sup.get(v.email); }
    else if (recibe.get(v.email.split('@')[1]) === false) v.problema = 'sin_correo';
  }
  const cuenta = (p: ProblemaEmail) => out.filter((r) => r.problema === p).length;
  return {
    total: out.length,
    ok: out.filter((r) => !r.problema).length,
    invalidos: cuenta('invalido'), tipeos: cuenta('tipeo'), sin_correo: cuenta('sin_correo'), suprimidos: cuenta('suprimido'), duplicados: cuenta('duplicado'),
    de_sector: out.filter((r) => r.rol).length, descartables: out.filter((r) => r.descartable).length,
    dominios_sin_revisar: [...new Set(validos.map((v) => v.email.split('@')[1]))].filter((d) => !PERSONALES.has(d) && recibe.get(d) == null).length,
    problemas: out.filter((r) => r.problema || r.rol || r.descartable),
  };
}

// El permiso de marketing que se elige al importar (IMP-02): se aplica a cada contacto con email del archivo.
export interface PermisoImportacion { base: string; temas: string[]; detalle: string; confirmo: boolean; archivo?: string; origen?: 'importacion' | 'lote' }
export async function validarPermisoImportacion(db: D1Database, ctx: Ctx, mk: PermisoImportacion) {
  if (!puedeCambiarMarketing(ctx.user)) throw new HttpError(403, 'El permiso de marketing al importar lo eligen Marketing y los administradores.');
  if (!BASES[mk.base]) throw new HttpError(400, 'Base del permiso inválida.');
  const validos = new Set((await temasConfig(db)).map((t) => t.clave));
  if (!Array.isArray(mk.temas) || !mk.temas.length || mk.temas.some((t) => !validos.has(t))) throw new HttpError(400, 'Elegí al menos un tema válido.');
  if (!String(mk.detalle ?? '').trim()) throw new HttpError(400, 'Contá de dónde sale el archivo y cómo dieron el permiso (queda como evidencia).');
  // IMP-07: quien importa confirma que son clientes o dieron permiso; queda registrado con su usuario.
  if (mk.confirmo !== true) throw new HttpError(400, 'Falta confirmar que estos contactos son clientes o dieron su permiso.');
}

export const TEXTO_CONFIRMACION = `Confirmo que estos contactos son clientes de ${EMPRESA.nombre} o dieron su permiso para recibir mails, y que no es una base comprada ni armada a mano.`;

// Misma autorización para el CSV y la selección de la pantalla. Una transacción por tanda,
// con la casilla, la pausa y la supresión verificadas al escribir. El historial lee el estado anterior.
export async function darPermisos(db: D1Database, ctx: Ctx, contactos: { id: number; email: string | null }[], mk: PermisoImportacion, fila?: number) {
  const origen = fila === undefined ? 'lote' : 'importacion';
  const salida = { con_permiso: 0, ya_tenia: 0, suprimido: 0, sin_email: 0, en_pausa: 0 };
  const datos = contactos.map((c) => [c.id, normEmail(c.email)] as const).filter(([, email]) => emailValido(email));
  if (!datos.length) return { ...salida, sin_email: contactos.length };
  const lista = JSON.stringify(datos);
  const evidencia = JSON.stringify({ detalle: String(mk.detalle).trim(), archivo: mk.archivo ?? null, fila: fila ?? null, confirmacion: TEXTO_CONFIRMACION,
    confirmado_por: ctx.user.name, cargado_por: ctx.user.name, origen });
  const temas = [...new Set(mk.temas)];
  const motivo = (origen === 'lote' ? `En lote: ${String(mk.detalle).trim()}` : `Importación${mk.archivo ? ` de ${mk.archivo}` : ''}: ${String(mk.detalle).trim()}`).slice(0, 500);
  const desde = (extra = '') => `FROM json_each(?1) j JOIN records r ON r.id = json_extract(j.value, '$[0]')
    LEFT JOIN mk_estado e ON e.contact_id = r.id LEFT JOIN mk_supresion s ON s.email = lower(trim(r.email))
    ${extra} WHERE r.archived = 0 AND r.object_type = 'contact' AND lower(trim(r.email)) = json_extract(j.value, '$[1]')`;
  const habilitados = (extra = '') => `${desde(extra)} AND s.email IS NULL AND coalesce(e.estado, 'sin_permiso') = 'sin_permiso'`;
  const [resumen] = await db.batch([
    db.prepare(`SELECT CASE WHEN s.email IS NOT NULL THEN 'suprimido' WHEN e.estado = 'pausa' THEN 'en_pausa'
      WHEN e.estado = 'puede_recibir' THEN 'ya_tenia' ELSE 'con_permiso' END AS tipo, COUNT(*) AS n ${desde()} GROUP BY tipo`).bind(lista),
    db.prepare(`INSERT INTO mk_historial (email, contact_id, campo, antes, despues, motivo, origen, user_id)
      SELECT lower(trim(r.email)), r.id, campo,
        CASE campo WHEN 'estado' THEN 'sin_permiso' WHEN 'base' THEN e.base ELSE coalesce((SELECT group_concat(value, ', ') FROM json_each(e.temas)), '') END,
        CASE campo WHEN 'estado' THEN 'puede_recibir' WHEN 'base' THEN ?2 ELSE ?3 END, ?4, ?5, ?6
      ${habilitados("CROSS JOIN (SELECT 'estado' AS campo UNION ALL SELECT 'base' UNION ALL SELECT 'temas')")}`)
      .bind(lista, mk.base, temas.join(', '), motivo, origen, ctx.user.id),
    db.prepare(`INSERT INTO mk_estado (contact_id, estado, base, evidencia, base_at, temas, user_id, updated_at)
      SELECT r.id, 'puede_recibir', ?2, ?3, ?4, ?5, ?6, ?4 ${habilitados()}
      ON CONFLICT(contact_id) DO UPDATE SET estado = excluded.estado, base = excluded.base, evidencia = excluded.evidencia,
        base_at = excluded.base_at, temas = excluded.temas, user_id = excluded.user_id, updated_at = excluded.updated_at`)
      .bind(lista, mk.base, evidencia, new Date().toISOString(), JSON.stringify(temas), ctx.user.id),
  ]);
  for (const { tipo, n } of resumen.results as { tipo: keyof typeof salida; n: number }[]) salida[tipo] = n;
  salida.sin_email = contactos.length - salida.con_permiso - salida.ya_tenia - salida.suprimido - salida.en_pausa;
  return salida;
}

export async function quitarPermisos(db: D1Database, ctx: Ctx, contactos: { id: number }[], motivo: string) {
  if (!contactos.length) return 0;
  const ids = JSON.stringify(contactos.map((c) => c.id));
  const filtro = "estado = 'puede_recibir' AND contact_id IN (SELECT value FROM json_each(?1))";
  const [, cambios] = await db.batch([
    db.prepare(`INSERT INTO mk_historial (email, contact_id, campo, antes, despues, motivo, origen, user_id)
      SELECT lower(trim(r.email)), e.contact_id, 'estado', 'puede_recibir', 'sin_permiso', ?2, ?3, ?4
      FROM mk_estado e JOIN records r ON r.id = e.contact_id WHERE ${filtro}`).bind(ids, `En lote: ${motivo}`.slice(0, 500), ctx.source, ctx.user.id),
    db.prepare(`UPDATE mk_estado SET estado = 'sin_permiso', user_id = ?2, updated_at = ?3 WHERE ${filtro}`).bind(ids, ctx.user.id, new Date().toISOString()),
  ]);
  return cambios.meta.changes;
}

// ---------- Permiso por defecto (decisión de Rodrigo del 04/12/2026) ----------

// Arrancan con permiso, solos, los contactos con mail de empresas que compraron (base «cliente») y los que hablaron con un
// comercial: una llamada, una reunión, un WhatsApp o un mail que respondieron (base «conversacion»). Un mail que solo
// mandamos nosotros no cuenta: eso es prospección. Nunca toca a quien ya tiene estado guardado (así, a quien le sacaron el
// permiso, lo pausaron o ya lo tenía, no se le vuelve a dar), ni a la supresión, ni a los de Formas.
// El cron empieza una vuelta por hora y puede continuarla en la siguiente pasada de Marketing.
export const PERMISO_AUTO_DETALLE = {
  cliente: `Permiso por defecto: la empresa compró en ${EMPRESA.nombre}.`,
  conversacion: `Permiso por defecto: habló con un comercial de ${EMPRESA.nombre} (llamada, reunión, WhatsApp o mail respondido).`,
};
type Candidato = { id: number; email: string; compro: number };
type AvancePermisos = { hora: number; desde: number; vistos: number; fin: boolean };

type PasoPermisos = { antes: string | null; despues: string };
const confirmarAvance = (db: D1Database, paso: PasoPermisos) =>
  db.prepare(`INSERT INTO settings (key, value) VALUES ('mk_permiso_avance', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE settings.value = ?
    RETURNING key`).bind(paso.despues, paso.antes);

// Hasta 50 contactos en una transacción. Revalidar la dirección, las bajas y el estado al escribir.
// El historial va primero para que ambas sentencias vean los mismos contactos sin estado.
// Si falla cualquiera, D1 revierte la tanda entera.
async function darPermisosAutomaticos(db: D1Database, filas: Candidato[], temas: string[], paso?: PasoPermisos) {
  const datos = filas.map(({ id, email, compro }) => {
    const base = compro ? 'cliente' : 'conversacion';
    return { id, email, base: emailValido(email) ? base : null, detalle: PERMISO_AUTO_DETALLE[base] };
  });
  const aptos = `WITH aptos AS (
    SELECT r.id, lower(trim(r.email)) AS email, json_extract(j.value, '$.base') AS base, json_extract(j.value, '$.detalle') AS detalle
    FROM json_each(?1) j CROSS JOIN records r ON r.id = json_extract(j.value, '$.id')
    WHERE r.object_type = 'contact' AND r.archived = 0 AND lower(trim(r.email)) = json_extract(j.value, '$.email')
      AND NOT ${tieneRelacionSql('r', 'equipo')}
      AND NOT EXISTS (SELECT 1 FROM mk_estado e WHERE e.contact_id = r.id)
      AND NOT EXISTS (SELECT 1 FROM mk_supresion s WHERE s.email = lower(trim(r.email)))
      AND NOT EXISTS (SELECT 1 FROM settings WHERE key = 'mk_permiso_auto' AND value = '0')
      ${paso ? "AND (SELECT value FROM settings WHERE key = 'mk_permiso_avance') IS ?3" : ''}
  )`;
  const lote = JSON.stringify(datos);
  const control = paso ? [paso.antes] : [];
  const [, altas, avance] = await db.batch<{ estado: string }>([
    db.prepare(`${aptos}
      INSERT INTO mk_historial (email, contact_id, campo, antes, despues, motivo, origen)
      SELECT email, id, campo, CASE campo WHEN 'estado' THEN 'sin_permiso' WHEN 'temas' THEN '' END,
        CASE campo WHEN 'estado' THEN 'puede_recibir' WHEN 'base' THEN base ELSE ?2 END, detalle, 'automatico'
      FROM aptos CROSS JOIN (SELECT 'estado' AS campo UNION ALL SELECT 'base' UNION ALL SELECT 'temas')
      WHERE base IS NOT NULL`).bind(lote, temas.join(', '), ...control),
    db.prepare(`${aptos}
      INSERT INTO mk_estado (contact_id, estado, base, evidencia, base_at, temas, updated_at)
      SELECT id, CASE WHEN base IS NULL THEN 'sin_permiso' ELSE 'puede_recibir' END, base,
        CASE WHEN base IS NOT NULL THEN json_object('detalle', detalle, 'origen', 'automatico') END,
        CASE WHEN base IS NOT NULL THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now') END,
        CASE WHEN base IS NULL THEN '[]' ELSE ?2 END, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      FROM aptos RETURNING estado`).bind(lote, JSON.stringify(temas), ...control),
    ...(paso ? [confirmarAvance(db, paso)] : []),
  ]);
  return { total: altas.results.filter((r) => r.estado === 'puede_recibir').length, otraCorrida: avance?.results.length === 0 };
}

export async function permisoPorDefecto(db: D1Database, opts: { tanda?: number; maximo?: number; programada?: number } = {}) {
  const automatico = opts.programada != null;
  const hora = Math.floor((opts.programada ?? Date.now()) / 3_600_000);
  const config = await db.prepare(`SELECT key, value FROM settings WHERE key IN ('mk_permiso_auto', 'mk_permiso_avance')`)
    .all<{ key: string; value: string }>();
  const valores = Object.fromEntries(config.results.map((r) => [r.key, r.value]));
  if (valores.mk_permiso_auto === '0') return { con_permiso: 0, apagado: true };
  let guardado: string | null = automatico ? valores.mk_permiso_avance ?? null : null;
  const previo: AvancePermisos | null = guardado ? JSON.parse(guardado) : null;
  if (previo && (previo.hora > hora || (previo.hora === hora && previo.fin))) return { con_permiso: 0, apagado: false };
  const avance: AvancePermisos = { hora, desde: previo?.desde ?? 0, vistos: previo?.hora === hora ? previo.vistos : 0, fin: false };
  const tanda = Math.min(opts.tanda ?? 50, 50);
  const maximo = opts.maximo ?? 300;
  const temas = (await temasConfig(db)).map((t) => t.clave);
  let total = 0;
  const inicio = Date.now();
  for (let paginas = 1; avance.vistos < maximo; paginas++) {
    // El límite es sobre contactos a revisar, incluso cuando NINGUNO cumple los criterios.
    // El índice parcial permite saltar directamente al siguiente tramo sin releer el anterior.
    const inicioPagina = Date.now();
    const limite = Math.min(tanda, maximo - avance.vistos);
    const { results } = await db.prepare(`WITH tramo AS MATERIALIZED (
      SELECT id FROM records INDEXED BY records_permiso_auto
      WHERE object_type = 'contact' AND archived = 0 AND email IS NOT NULL AND TRIM(email) != ''
        AND id > ? ORDER BY id LIMIT 1000
    ), candidatos AS (
      SELECT r.id, LOWER(TRIM(r.email)) AS email,
        EXISTS (SELECT 1 FROM associations a JOIN records c ON c.id = a.to_id AND c.archived = 0
          WHERE a.from_id = r.id AND a.to_type = 'company' AND json_extract(c.props, '$.fecha_ultima_compra') IS NOT NULL) AS compro
      FROM tramo t CROSS JOIN records r ON r.id = t.id
      WHERE NOT EXISTS (SELECT 1 FROM mk_estado e WHERE e.contact_id = r.id)
        AND NOT EXISTS (SELECT 1 FROM mk_supresion s WHERE s.email = LOWER(TRIM(r.email)))
        AND SUBSTR(LOWER(TRIM(r.email)), INSTR(TRIM(r.email), '@') + 1) NOT IN (${DOMINIOS_FORMAS.map(() => '?').join(', ')})
        AND NOT ${tieneRelacionSql('r', 'equipo')}
        AND (compro OR EXISTS (SELECT 1 FROM activity_links l JOIN activities x ON x.id = l.activity_id AND x.archived = 0
              WHERE l.record_id = r.id AND (x.type IN ('call', 'meeting', 'whatsapp') OR (x.type = 'email' AND x.direction = 'in'))))
      ORDER BY t.id LIMIT ?
    )
    SELECT extremo.hasta, c.id, c.email, c.compro
    FROM (SELECT CASE WHEN count(*) = 1000 THEN max(id) ELSE 0 END AS hasta FROM tramo) extremo
    LEFT JOIN candidatos c ON 1 ORDER BY c.id`)
      .bind(avance.desde, ...DOMINIOS_FORMAS, limite).all<{ hasta: number } & (Candidato | { id: null })>();
    // El LEFT JOIN devuelve el extremo aun si no hay nadie elegible en esta página.
    const candidatos = results.filter((r): r is Candidato & { hasta: number } => r.id != null);
    avance.vistos += candidatos.length;
    avance.desde = candidatos.length === limite ? candidatos[candidatos.length - 1].id : results[0].hasta;
    avance.fin = !avance.desde || avance.vistos >= maximo;
    if (candidatos.length) {
      // Estado, historial y cupo de la hora cambian juntos. Si otra pasada avanzó primero,
      // la comparación dentro de la misma transacción evita conceder otros 300 permisos.
      const paso = automatico ? { antes: guardado, despues: JSON.stringify(avance) } : undefined;
      const r = await darPermisosAutomaticos(db, candidatos, temas, paso);
      if (r.otraCorrida) return { con_permiso: total, apagado: false };
      total += r.total;
      if (paso) guardado = paso.despues;
    }
    if (avance.fin) break;
    if (automatico && (paginas >= 12 || Date.now() - inicioPagina >= 400 || Date.now() - inicio >= 2000)) break;
  }
  // Las páginas vacías solo necesitan una escritura al final de la pasada.
  const despues = JSON.stringify(avance);
  if (automatico && guardado !== despues) await confirmarAvance(db, { antes: guardado, despues }).run();
  return { con_permiso: total, apagado: false };
}

// Lo ven Marketing y Admin (Email marketing → Supresión y permisos); prender, apagar o correrlo ya: solo Admin.
export async function verPermisoPorDefecto(db: D1Database, ctx: Ctx) {
  asegurarVer(ctx.user);
  if (!puedeCambiarMarketing(ctx.user)) throw new HttpError(403, 'El permiso por defecto lo ven Marketing y los administradores.');
  const [cfg, n] = await db.batch([
    db.prepare("SELECT value FROM settings WHERE key = 'mk_permiso_auto'"),
    db.prepare(`SELECT COUNT(*) AS total, SUM(created_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day')) AS ultimas_24h
      FROM mk_historial WHERE origen = 'automatico' AND campo = 'estado' AND despues = 'puede_recibir'`),
  ]);
  const fila = n.results[0] as { total: number; ultimas_24h: number | null };
  return {
    activo: (cfg.results[0] as { value: string } | undefined)?.value !== '0',
    criterio: [PERMISO_AUTO_DETALLE.cliente, PERMISO_AUTO_DETALLE.conversacion],
    no_toca: `A quien ya tiene un estado guardado (le sacaron el permiso, está en pausa o ya lo tenía), la supresión y los de ${EMPRESA.nombre}.`,
    dados: { total: fila.total ?? 0, ultimas_24h: fila.ultimas_24h ?? 0 },
    puede_cambiar: ctx.user.role === 'admin',
  };
}
export async function cambiarPermisoPorDefecto(db: D1Database, ctx: Ctx, activo: unknown) {
  if (ctx.user.role !== 'admin') throw new HttpError(403, 'Lo prende o apaga un administrador.');
  if (typeof activo !== 'boolean') throw new HttpError(400, 'Falta activo (true o false).');
  const antes = (await verPermisoPorDefecto(db, ctx)).activo;
  await db.batch([
    db.prepare("INSERT INTO settings (key, value) VALUES ('mk_permiso_auto', ?1) ON CONFLICT(key) DO UPDATE SET value = ?1").bind(activo ? '1' : '0'),
    db.prepare("INSERT INTO mk_config_cambios (clave, antes, despues, user_id) VALUES ('mk_permiso_auto', ?, ?, ?)").bind(String(antes), String(activo), ctx.user.id),
  ]);
  return verPermisoPorDefecto(db, ctx);
}
