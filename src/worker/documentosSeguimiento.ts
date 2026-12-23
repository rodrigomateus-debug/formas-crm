import type { Env } from './env';
import { createActivity, updateActivity } from './activities';
import { primaryCompanyId } from './associations';
import { emailDomain } from './records';
import { findCompany } from './upsert';
import { TEAMS } from './seed';
import { systemCtx } from './clickup';

// Aperturas de documentos: a quién le toca, qué es el interesado y el seguimiento de 48 h hábiles (pedido de Rodrigo del
// 02/12/2026, el agente de aperturas de catálogos pasado al Hub; docs/DOCUMENTOS.md). Lo usa documentosDerivar.ts al abrir y
// el cron (cerrarVisitas) cada 10 minutos.
// - Sin comercial (ni del contacto, ni de la empresa, ni de otro contacto de la misma empresa): va al jefe del equipo según
//   el tamaño de la empresa (500 empleados o más → Corporate; menos, mail personal o sin dato → Shop), con una tarea
//   «Asignar». Cuando el jefe le pone propietario al contacto o a la empresa, pasa a ese comercial y el plazo corre desde ahí.
//   Si en 24 h hábiles no lo asignó, un recordatorio (una vez).
// - Con comercial: 48 h hábiles para contactarlo. Cuenta como contactado si completa la tarea, si se registra una llamada,
//   mail, reunión, WhatsApp o nota en el contacto o su empresa, o si se crea o avanza un negocio. Si vence, se avisa una vez
//   al jefe de su equipo (si el comercial es el jefe, o no hay jefe, al administrador principal). A los 30 días se deja.

export const CORPORATE = 58079782;
export const SHOP = 57132078;
const CORPORATE_DESDE = 500;
const SEGUIR_DIAS = 30;

// Días hábiles: sin sábados, domingos ni feriados del cronograma (en Buenos Aires). Suma `dias` días hábiles a la misma hora.
export async function sumarHabiles(db: D1Database, desde: Date, dias: number) {
  const { results } = await db.prepare('SELECT fecha FROM feriados WHERE fecha >= ?').bind(new Date(desde.getTime() - 3 * 3600_000).toISOString().slice(0, 10)).all<{ fecha: string }>();
  const feriados = new Set(results.map((r) => r.fecha));
  const d = new Date(desde.getTime() - 3 * 3600_000);
  let n = 0;
  for (let i = 0; i < 40 && n < dias; i++) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6 && !feriados.has(d.toISOString().slice(0, 10))) n++;
  }
  return new Date(d.getTime() + 3 * 3600_000).toISOString();
}

const props = (p: string | null | undefined): Record<string, unknown> => { try { return JSON.parse(p || '{}'); } catch { return {}; } };
const miles = (n: number) => n.toLocaleString('es-AR');

// Tamaño: la cantidad de empleados del Hub; si no, el rango (se usa el piso). LinkedIn no está en el Hub.
export function tamano(p: Record<string, unknown>): { empleados: number | null; fuente: string | null } {
  for (const k of ['numberofemployees', 'cantidad_de_empleados_en_argentina']) {
    const n = Number(String(p[k] ?? '').replace(/[^\d]/g, '') || NaN);
    if (Number.isFinite(n) && n > 0) return { empleados: n, fuente: `${miles(n)} empleados` };
  }
  const rango = String(p.tamano___empresa ?? '');
  const piso = /hasta 50/.test(rango) ? 1 : /51 y 150/.test(rango) ? 51 : /\+150/.test(rango) ? 150 : null;
  return piso ? { empleados: piso, fuente: `rango «${rango}» (piso ${miles(piso)})` } : { empleados: null, fuente: null };
}

export interface Interesado {
  contactId: number | null; companyId: number | null; nombre: string; email: string; empresa: string | null; telefono: string | null;
  empleados: number | null; fuenteTamano: string | null; estado: string; ultimoContacto: string | null; personal: boolean;
}

// Quién es: contacto (o el que tenga ese mail), su empresa (o la del dominio), tamaño, teléfono, último contacto y si es cliente.
export async function interesado(db: D1Database, email: string, contactId: number | null, companyId: number | null): Promise<Interesado> {
  type R = { id: number; name: string; props: string; phone: string | null; owner_id: number | null; last_contacted_at: string | null; last_activity_at: string | null };
  const sel = 'SELECT id, name, props, phone, owner_id, last_contacted_at, last_activity_at FROM records ';
  const c = contactId ? await db.prepare(sel + 'WHERE id = ?').bind(contactId).first<R>()
    : await db.prepare(sel + "INDEXED BY records_contacto_email WHERE object_type = 'contact' AND archived = 0 AND email = ? COLLATE NOCASE ORDER BY updated_at DESC LIMIT 1").bind(email).first<R>();
  let compId = companyId ?? (c ? await primaryCompanyId(db, c.id) : null);
  const dom = emailDomain(email);
  if (!compId && dom) compId = (await findCompany(db, { domain: dom }))?.id ?? null;
  const e = compId ? await db.prepare(sel + 'WHERE id = ?').bind(compId).first<R>() : null;
  const pe = props(e?.props), pc = props(c?.props);
  const t = tamano(pe);
  // Si es cliente: la empresa en «Activo ventas» o con pedidos → Cliente; en «Se te cayó ventas» → Ex cliente; el contacto en
  // un negocio abierto (o en «Activo cotización») → Oportunidad; cualquier otra etapa → Lead; sin registro → No está en Hub.
  let estado = 'No está en Hub';
  if (e && (pe.lifecyclestage === 'customer' || await db.prepare("SELECT 1 FROM associations WHERE from_type = 'order' AND to_id = ? LIMIT 1").bind(e.id).first())) estado = 'Cliente';
  else if (e && pe.lifecyclestage === 'other') estado = 'Ex cliente';
  else if (c && (pc.lifecyclestage === 'opportunity' || await db.prepare(`SELECT 1 FROM associations a JOIN records r ON r.id = a.from_id AND r.archived = 0
      LEFT JOIN stages st ON st.id = r.stage_id WHERE a.from_type = 'deal' AND a.to_id = ? AND COALESCE(st.is_closed, 0) = 0 LIMIT 1`).bind(c.id).first())) estado = 'Oportunidad';
  else if (c || e) estado = 'Lead';
  return {
    contactId: c?.id ?? null, companyId: e?.id ?? null, nombre: c?.name?.trim() || email, email, empresa: e?.name ?? null,
    telefono: c?.phone || e?.phone || null, empleados: t.empleados, fuenteTamano: t.fuente, estado,
    ultimoContacto: c?.last_contacted_at ?? e?.last_contacted_at ?? null, personal: !dom,
  };
}

const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
// La ficha del interesado en una línea, para el aviso y la tarea.
export const ficha = (i: Interesado) => [
  i.empresa ? `${i.empresa}${i.empleados ? ` (${i.fuenteTamano})` : ''}` : null, i.email, i.telefono, i.estado,
  i.ultimoContacto ? `último contacto ${ddmm(i.ultimoContacto)}` : 'sin contactos registrados',
].filter(Boolean).join(' · ');

// Equipo por tamaño, con el motivo.
export function equipoPorTamano(i: Interesado): { equipo: 'Corporate' | 'Shop'; team: number; motivo: string } {
  if (i.empleados != null && i.empleados >= CORPORATE_DESDE) return { equipo: 'Corporate', team: CORPORATE, motivo: `${i.fuenteTamano}: 500 o más → Corporate` };
  const motivo = i.personal ? 'mail personal → Shop' : i.empleados == null ? 'sin dato de empleados → Shop' : `${i.fuenteTamano}: menos de 500 → Shop`;
  return { equipo: 'Shop', team: SHOP, motivo };
}

// El administrador principal (ADMIN_EMAIL): a quien va lo que no tiene jefe.
export async function adminPrincipal(env: Env) {
  if (!env.ADMIN_EMAIL) return null;
  return (await env.DB.prepare('SELECT id FROM users WHERE email = ? COLLATE NOCASE AND active = 1 AND deleted_at IS NULL').bind(env.ADMIN_EMAIL).first<{ id: number }>())?.id ?? null;
}
// El jefe de un equipo: quien tiene su gerencia (Configuración → Usuarios → Gerencia de); si nadie, el administrador principal.
export async function jefeDe(env: Env, team: number | null) {
  const g = team ? await env.DB.prepare('SELECT id FROM users WHERE gerencia_team = ? AND active = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1').bind(team).first<{ id: number }>() : null;
  return g?.id ?? (await adminPrincipal(env));
}
export const nombreEquipo = (team: number) => TEAMS.find(([id]) => id === team)?.[1] ?? 'el equipo';

// El comercial de otro contacto de la misma empresa: el asignado más recientemente.
export async function comercialDeLaEmpresa(db: D1Database, companyId: number, sin: number | null) {
  const r = await db.prepare(`SELECT c.owner_id FROM associations a JOIN records c ON c.id = a.from_id AND c.object_type = 'contact' AND c.archived = 0
      JOIN users u ON u.id = c.owner_id AND u.active = 1 AND u.deleted_at IS NULL
    WHERE a.to_id = ? AND a.from_type = 'contact' AND c.id != ?
    ORDER BY COALESCE((SELECT MAX(ch.changed_at) FROM changes ch WHERE ch.record_id = c.id AND ch.prop = 'owner_id'), c.created_at) DESC LIMIT 1`)
    .bind(companyId, sin ?? 0).first<{ owner_id: number }>();
  return r?.owner_id ?? null;
}

const activo = async (db: D1Database, u: number | null) => (u ? !!(await db.prepare('SELECT 1 FROM users WHERE id = ? AND active = 1 AND deleted_at IS NULL').bind(u).first()) : false);

async function aviso(db: D1Database, userId: number, kind: string, s: Seg, detalle: string) {
  await db.prepare('INSERT INTO avisos (user_id, kind, record_id, activity_id, document_id, detalle) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(userId, kind, s.contact_id ?? s.company_id, s.tarea_id, s.document_id, detalle.slice(0, 500)).run();
}

interface Seg {
  id: string; document_id: number; email: string | null; contact_id: number | null; company_id: number | null; comercial_id: number | null; tarea_id: number | null;
  seguimiento: string; seg_desde: string; vence_at: string | null; equipo: string | null; jefe_id: number | null; recordatorio_at: string | null;
  doc_nombre: string; comercial: string | null; comercial_team: number | null;
}

// ¿Lo contactaron desde `desde`? Tarea hecha, una actividad registrada (no las notas automáticas de Documentos) o un negocio
// creado o que cambió de etapa, en el contacto o su empresa.
async function contactado(db: D1Database, s: Seg) {
  if (s.tarea_id && await db.prepare("SELECT 1 FROM activities WHERE id = ? AND status = 'COMPLETED'").bind(s.tarea_id).first()) return true;
  const ids = [s.contact_id ?? 0, s.company_id ?? 0];
  if (await db.prepare(`SELECT 1 FROM activity_links al JOIN activities a ON a.id = al.activity_id AND a.archived = 0
      WHERE al.record_id IN (?, ?) AND a.type IN ('call', 'email', 'meeting', 'whatsapp', 'note') AND a.occurred_at > ?
        AND json_extract(a.meta, '$.documento_id') IS NULL LIMIT 1`).bind(...ids, s.seg_desde).first()) return true;
  return !!(await db.prepare(`SELECT 1 FROM associations a JOIN records d ON d.id = a.from_id AND d.archived = 0
      WHERE a.from_type = 'deal' AND a.to_id IN (?, ?) AND (d.created_at > ? OR d.stage_entered_at > ?) LIMIT 1`)
    .bind(...ids, s.seg_desde, s.seg_desde).first());
}

// Cron: asignaciones del jefe, contactados, vencidos y recordatorios (los 200 más nuevos; a los 30 días se dejan).
// `solo`: una visita (la ruta de desarrollo que usan las pruebas).
export async function revisarSeguimientos(env: Env, ahora = new Date(), solo?: string) {
  const db = env.DB;
  const viejo = new Date(ahora.getTime() - SEGUIR_DIAS * 86_400_000).toISOString();
  const cerrados = await db.prepare("UPDATE document_sessions SET seguimiento = 'cerrado' WHERE seguimiento IN ('para_asignar', 'pendiente', 'vencido') AND seg_desde < ?").bind(viejo).run();
  const { results } = await db.prepare(`SELECT s.id, s.document_id, s.email, s.contact_id, s.company_id, s.comercial_id, s.tarea_id, s.seguimiento, s.seg_desde,
      s.vence_at, s.equipo, s.jefe_id, s.recordatorio_at, d.nombre AS doc_nombre, u.name AS comercial, u.team_id AS comercial_team
    FROM document_sessions s JOIN documents d ON d.id = s.document_id LEFT JOIN users u ON u.id = s.comercial_id
    WHERE s.seguimiento IN ('para_asignar', 'pendiente', 'vencido') AND (?1 IS NULL OR s.id = ?1) ORDER BY s.seg_desde DESC LIMIT 200`).bind(solo ?? null).all<Seg>();
  const ctx = await ctxSistema(env);
  const out = { asignados: 0, contactados: 0, vencidos: 0, recordatorios: 0, cerrados: cerrados.meta.changes ?? 0 };
  const set = (id: string, cols: string, ...vals: unknown[]) => db.prepare(`UPDATE document_sessions SET ${cols} WHERE id = ?`).bind(...vals, id).run();
  for (const s of results) {
    if (s.seguimiento === 'para_asignar') {
      // ¿Ya tiene comercial? (el jefe le puso propietario al contacto o a la empresa, o lo convirtió desde Visitantes).
      const i = await interesado(db, s.email ?? '', s.contact_id, s.company_id);
      const duenos = await db.prepare('SELECT id, owner_id FROM records WHERE id IN (?, ?)').bind(i.contactId ?? 0, i.companyId ?? 0).all<{ id: number; owner_id: number | null }>();
      const dueno = (id: number | null) => duenos.results.find((r) => r.id === id)?.owner_id ?? null;
      let comercial: number | null = null;
      for (const u of [dueno(i.contactId), dueno(i.companyId)]) if (await activo(db, u)) { comercial = u; break; }
      if (comercial) {
        if (s.tarea_id) await updateActivity(db, ctx, s.tarea_id, { status: 'COMPLETED' }).catch(() => null);
        const vence = await sumarHabiles(db, ahora, 2);
        const t = await createActivity(db, ctx, {
          type: 'task', subject: `Contactar: ${i.nombre}${i.empresa ? ` (${i.empresa})` : ''} abrió «${s.doc_nombre}»`.slice(0, 200),
          body: `${i.nombre} abrió «${s.doc_nombre}». ${ficha(i)}.\n\nTe lo asignaron: tenés 48 h hábiles para contactarlo. Registralo en el Hub.`,
          owner_id: comercial, due_at: vence, priority: 'medium', links: [i.contactId ?? i.companyId].filter((x): x is number => x != null),
        });
        await set(s.id, "seguimiento = 'pendiente', comercial_id = ?, contact_id = COALESCE(contact_id, ?), company_id = COALESCE(company_id, ?), tarea_id = ?, seg_desde = ?, vence_at = ?",
          comercial, i.contactId, i.companyId, t.id, ahora.toISOString(), vence);
        await aviso(db, comercial, 'documento', { ...s, contact_id: i.contactId, company_id: i.companyId, tarea_id: t.id },
          `${i.nombre} abrió «${s.doc_nombre}». ${ficha(i)}. Registralo en el Hub.`);
        out.asignados++;
      } else if (!s.recordatorio_at && s.jefe_id && ahora.toISOString() >= await sumarHabiles(db, new Date(s.seg_desde), 1)) {
        await aviso(db, s.jefe_id, 'documento_recordatorio', s, `Sigue para asignar (${s.equipo ?? 'sin equipo'}): ${i.nombre} abrió «${s.doc_nombre}» y todavía no tiene comercial.`);
        await set(s.id, 'recordatorio_at = ?', ahora.toISOString());
        out.recordatorios++;
      }
      continue;
    }
    if (await contactado(db, s)) { await set(s.id, "seguimiento = 'contactado', contactado_at = ?", ahora.toISOString()); out.contactados++; continue; }
    if (s.seguimiento === 'pendiente' && s.vence_at && ahora.toISOString() >= s.vence_at) {
      // Venció: una vez al jefe del equipo del comercial; si el comercial es el jefe (o no hay jefe), al administrador principal.
      const admin = await adminPrincipal(env);
      let jefe = await jefeDe(env, s.comercial_team);
      if (jefe === s.comercial_id) jefe = admin;
      const i = await interesado(db, s.email ?? '', s.contact_id, s.company_id);
      if (jefe && jefe !== s.comercial_id) {
        await aviso(db, jefe, 'documento_vencido', s, `Sin contacto en 48 h hábiles: ${i.nombre} abrió «${s.doc_nombre}» y ${s.comercial ?? 'el comercial'} no lo contactó. Para reasignar.`);
      }
      await set(s.id, "seguimiento = 'vencido', jefe_avisado_at = ?", ahora.toISOString());
      out.vencidos++;
    }
  }
  return out;
}

async function ctxSistema(env: Env) {
  return { ...(await systemCtx(env)), source: 'documentos', sourceDetail: 'Documentos' };
}
