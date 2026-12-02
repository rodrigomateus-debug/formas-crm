import type { Ctx, Env } from './env';
import { createActivity } from './activities';
import { associate, primaryCompanyId } from './associations';
import { upsertContact } from './upsert';
import { emailDomain } from './records';
import { systemCtx } from './clickup';

// Documentos, fase 2 (pedido de Rodrigo del 01/12/2026; docs/DOCUMENTOS.md): cada visita identificada termina en un comercial.
// - Al abrir: se busca el comercial (dueño del contacto, si no el de su empresa, si no quien mandó el enlace).
//   Primera vez → tarea «Seguimiento: … abrió «…»» para el próximo día hábil y aviso (campanita y mail de avisos).
//   Vuelve a abrir → aviso «volvió a abrir», sin tarea nueva si la anterior sigue abierta.
// - Señal fuerte (más de 3 minutos, más del 50 % leído o la 3ª visita) → aviso y la tarea pasa a prioridad alta. Una vez por visita.
// - Al cerrarse la visita (30 min sin señales): el evento «Vio «…»» en la ficha del contacto, su empresa y sus negocios abiertos.
// Las visitas de gente de Formas (mails del dominio o usuarios del Hub) no se derivan.
// Reenviado (enlace personal que abrió otra persona): aviso «X se lo reenvió a Y» y, sin comercial propio, el del destinatario.

const FUERTE_MS = 3 * 60_000;
const FUERTE_PCT = 50;
const FUERTE_VISITAS = 3;
const DOMINIOS = (env: Env) => (env.LOGIN_DOMINIOS ?? 'formas.ar,formaspublicitarias.com,soutex.com.ar').split(',').map((d) => d.trim().toLowerCase()).filter(Boolean);

async function ctxDocumentos(env: Env): Promise<Ctx> {
  return { ...(await systemCtx(env)), source: 'documentos', sourceDetail: 'Documentos' };
}

export const duracion = (ms: number) => {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min${s % 60 ? ` ${s % 60} s` : ''}` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

// Próximo día hábil (sin sábados, domingos ni feriados del cronograma), a las 12 de Buenos Aires.
async function proximoHabil(db: D1Database, desde = new Date()) {
  const { results } = await db.prepare('SELECT fecha FROM feriados WHERE fecha >= ?').bind(desde.toISOString().slice(0, 10)).all<{ fecha: string }>();
  const feriados = new Set(results.map((r) => r.fecha));
  const d = new Date(desde.getTime() - 3 * 3600_000);   // fecha en Buenos Aires
  for (let i = 0; i < 15; i++) {
    d.setUTCDate(d.getUTCDate() + 1);
    const f = d.toISOString().slice(0, 10);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6 && !feriados.has(f)) return `${f}T15:00:00.000Z`;
  }
  return new Date(desde.getTime() + 86_400_000).toISOString();
}

interface Visita {
  id: string; link_id: number; document_id: number; email: string | null; contact_id: number | null; company_id: number | null; comercial_id: number | null;
  derivada: string | null; tarea_id: number | null; fuerte: number; inicio: string; tiempo_ms: number; pct_leido: number; pagina_max: number | null;
  ultima_pagina: number | null; descargo: number; created_by: number | null; doc_nombre: string; paginas: number | null;
  contacto: string | null; empresa: string | null;
  reenviado: number; link_contact_id: number | null; link_email: string | null; link_contacto: string | null;
}
const VISITA = `SELECT s.*, l.created_by, d.nombre AS doc_nombre, d.paginas, c.name AS contacto, e.name AS empresa,
    l.contact_id AS link_contact_id, l.email AS link_email, lc.name AS link_contacto
  FROM document_sessions s JOIN document_links l ON l.id = s.link_id JOIN documents d ON d.id = s.document_id
  LEFT JOIN records c ON c.id = s.contact_id LEFT JOIN records e ON e.id = s.company_id LEFT JOIN records lc ON lc.id = l.contact_id WHERE s.id = ?`;

const quienEs = (v: Pick<Visita, 'contacto' | 'email' | 'empresa'>) => `${v.contacto?.trim() || v.email || 'Alguien'}${v.empresa ? ` (${v.empresa})` : ''}`;
// Un enlace personal que abrió otra persona: quién se lo reenvió (el destinatario del enlace).
const reenvioDe = (v: Visita) => (v.reenviado ? v.link_contacto?.trim() || v.link_email || 'el destinatario' : null);

async function avisar(db: D1Database, v: Visita, kind: string, detalle: string) {
  if (!v.comercial_id) return;
  await db.prepare('INSERT INTO avisos (user_id, kind, record_id, activity_id, document_id, detalle) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(v.comercial_id, kind, v.contact_id ?? v.company_id, v.tarea_id, v.document_id, detalle.slice(0, 500)).run();
}

// Al empezar una visita (documentos.ts, POST /d/<token>/visita).
export async function derivarVisita(env: Env, visitaId: string) {
  const db = env.DB;
  let v = await db.prepare(VISITA).bind(visitaId).first<Visita>();
  if (!v || v.derivada) return;
  const email = v.email?.toLowerCase() ?? null;
  const marcar = (derivada: string, extra = '') => db.prepare(`UPDATE document_sessions SET derivada = ?${extra} WHERE id = ?`).bind(derivada, v!.id).run();
  if (!email) { await marcar('sin_comercial', ', nota_id = -1'); return; }
  const interno = DOMINIOS(env).includes(email.split('@')[1] ?? '')
    || !!(await db.prepare('SELECT 1 FROM users WHERE email = ? COLLATE NOCASE AND deleted_at IS NULL').bind(email).first());
  if (interno) { await marcar('interna', ', nota_id = -1'); return; }

  // Contacto → empresa → comercial.
  let companyId = v.contact_id ? await primaryCompanyId(db, v.contact_id) : null;
  // Reenviado: si quien lo abrió no tiene comercial, va al del destinatario original (y su empresa).
  const linkCompany = v.reenviado && v.link_contact_id ? await primaryCompanyId(db, v.link_contact_id) : null;
  const duenos = await db.prepare('SELECT id, owner_id FROM records WHERE id IN (?, ?, ?, ?)')
    .bind(v.contact_id ?? 0, companyId ?? 0, v.reenviado ? v.link_contact_id ?? 0 : 0, linkCompany ?? 0).all<{ id: number; owner_id: number | null }>();
  const dueno = (id: number | null) => (id == null ? null : duenos.results.find((r) => r.id === id)?.owner_id ?? null);
  const candidatos = [dueno(v.contact_id), dueno(companyId), v.reenviado ? dueno(v.link_contact_id) : null, dueno(linkCompany), v.created_by]
    .filter((x): x is number => x != null);
  let comercial: number | null = null;
  for (const u of candidatos) {
    if (await db.prepare('SELECT 1 FROM users WHERE id = ? AND active = 1 AND deleted_at IS NULL').bind(u).first()) { comercial = u; break; }
  }
  if (!comercial) { await marcar('sin_comercial', ', company_id = ' + (companyId ?? 'NULL') + ', nota_id = -1'); return; }

  // Reenviado a alguien que no está en el CRM (decisión de Rodrigo del 02/12/2026): se crea el contacto a nombre del
  // comercial y, si el mail es del mismo dominio que el destinatario original, en su empresa. Así la tarea, el aviso y la
  // nota quedan en su ficha.
  if (v.reenviado && !v.contact_id) {
    const ctx = await ctxDocumentos(env);
    const local = email.split('@')[0].replace(/[._-]+/g, ' ').trim();
    const { row } = await upsertContact(db, ctx, {
      email, firstname: local ? local.charAt(0).toUpperCase() + local.slice(1) : email, owner_id: comercial, origen_del_contacto: 'Contacto por email',
    }, { autoCompany: false });
    const mismaEmpresa = linkCompany && v.link_email && emailDomain(v.link_email) && emailDomain(v.link_email) === emailDomain(email) ? linkCompany : null;
    if (mismaEmpresa) await associate(db, ctx, row.id, mismaEmpresa, { primary: true });
    v.contact_id = row.id;
    companyId = mismaEmpresa ?? (await primaryCompanyId(db, row.id));
    await db.prepare('UPDATE document_sessions SET contact_id = ? WHERE id = ?').bind(row.id, v.id).run();
  }

  // ¿Ya lo había abierto? (mismo documento, mismo mail o mismo contacto). ¿Sigue abierta la tarea de antes?
  const mismo = (al: string) => `${al}document_id = ?1 AND ${al}id != ?2 AND (${al}email = ?3 COLLATE NOCASE OR (${al}contact_id IS NOT NULL AND ${al}contact_id = ?4))`;
  const antes = await db.prepare(`SELECT COUNT(*) AS n FROM document_sessions WHERE ${mismo('')}`).bind(v.document_id, v.id, email, v.contact_id ?? -1).first<{ n: number }>();
  const n = (antes?.n ?? 0) + 1;
  const abierta = await db.prepare(`SELECT s.tarea_id FROM document_sessions s JOIN activities a ON a.id = s.tarea_id
      WHERE ${mismo('s.')} AND a.status != 'COMPLETED' AND a.archived = 0 ORDER BY s.inicio DESC LIMIT 1`)
    .bind(v.document_id, v.id, email, v.contact_id ?? -1).first<{ tarea_id: number }>();
  const fuerte = n >= FUERTE_VISITAS;
  await db.prepare('UPDATE document_sessions SET company_id = ?, comercial_id = ?, derivada = ? WHERE id = ?').bind(companyId, comercial, n === 1 ? 'primera' : 'volvio', v.id).run();
  v = (await db.prepare(VISITA).bind(visitaId).first<Visita>())!;
  const quien = quienEs(v);
  const vez = n === 1 ? '' : ` (${n}ª vez)`;
  const de = reenvioDe(v);
  const reenvio = de ? ` (se lo reenvió ${de})` : '';

  let tarea = abierta?.tarea_id ?? null;
  if (tarea) {
    if (fuerte) await db.prepare("UPDATE activities SET priority = 'high', updated_at = ? WHERE id = ? AND status != 'COMPLETED'").bind(new Date().toISOString(), tarea).run();
  } else {
    const ctx = await ctxDocumentos(env);
    const url = `${(env.APP_URL ?? '').replace(/\/$/, '')}/documentos?doc=${v.document_id}`;
    const t = await createActivity(db, ctx, {
      type: 'task', subject: `Seguimiento: ${quien} abrió «${v.doc_nombre}»${reenvio}`.slice(0, 200),
      body: `${quien} abrió «${v.doc_nombre}»${reenvio}${vez}. El detalle de la visita (hasta qué página llegó y cuánto tiempo estuvo en cada una) está en Documentos: ${url}`,
      owner_id: comercial, due_at: await proximoHabil(db), priority: fuerte ? 'high' : 'medium',
      links: [v.contact_id ?? companyId].filter((x): x is number => x != null),
    });
    tarea = t.id;
  }
  await db.prepare('UPDATE document_sessions SET tarea_id = ?, fuerte = ? WHERE id = ?').bind(tarea, fuerte ? 1 : 0, v.id).run();
  v.tarea_id = tarea;
  if (fuerte) await avisar(db, v, 'documento_fuerte', `${quien} abrió «${v.doc_nombre}» por ${n}ª vez${reenvio}: señal fuerte.`);
  else if (de && n === 1) await avisar(db, v, 'documento_reenviado', `${de} se lo reenvió a ${quien}: abrió «${v.doc_nombre}».`);
  else await avisar(db, v, n === 1 ? 'documento' : 'documento_volvio', n === 1 ? `${quien} abrió «${v.doc_nombre}».` : `${quien} volvió a abrir «${v.doc_nombre}»${vez}.`);
}

// Después de cada señal (documentos.ts): si la visita ya es una lectura larga, se avisa una vez y la tarea pasa a prioridad alta.
export async function revisarFuerte(env: Env, visitaId: string) {
  const db = env.DB;
  const v = await db.prepare(VISITA).bind(visitaId).first<Visita>();
  if (!v || v.fuerte || (v.derivada !== 'primera' && v.derivada !== 'volvio')) return;
  if (v.tiempo_ms < FUERTE_MS && v.pct_leido <= FUERTE_PCT) return;
  const r = await db.prepare('UPDATE document_sessions SET fuerte = 1 WHERE id = ? AND fuerte = 0').bind(v.id).run();
  if (!r.meta.changes) return;
  if (v.tarea_id) await db.prepare("UPDATE activities SET priority = 'high', updated_at = ? WHERE id = ? AND status != 'COMPLETED'").bind(new Date().toISOString(), v.tarea_id).run();
  await avisar(db, v, 'documento_fuerte', `${quienEs(v)} está leyendo «${v.doc_nombre}»: ${await resumen(db, v)}.`);
}

// «lleva 4 min, llegó a la pág. 21 de 31 (45 % leído) y donde más se detuvo fue la pág. 7 (1 min 20 s)».
async function resumen(db: D1Database, v: Visita) {
  const top = await db.prepare('SELECT pagina, ms FROM document_page_views WHERE session_id = ? ORDER BY ms DESC LIMIT 1').bind(v.id).first<{ pagina: number; ms: number }>();
  const partes = [`${duracion(v.tiempo_ms)} de lectura`];
  if (v.pagina_max) partes.push(`llegó a la pág. ${v.pagina_max}${v.paginas ? ` de ${v.paginas}` : ''} (${v.pct_leido} % leído)`);
  if (top && top.ms >= 5_000) partes.push(`donde más se detuvo fue la pág. ${top.pagina} (${duracion(top.ms)})`);
  if (v.descargo) partes.push('lo descargó');
  return partes.join(', ');
}

// Cron (con cerrarVisitas): el evento «Vio «…»» en la ficha de las visitas que terminaron, de a 25 por corrida.
export async function notasDeVisitas(env: Env) {
  const db = env.DB;
  const { results } = await db.prepare(`SELECT id FROM document_sessions WHERE cerrada = 1 AND nota_id IS NULL AND derivada IN ('primera', 'volvio')
    ORDER BY inicio LIMIT 25`).all<{ id: string }>();
  if (!results.length) return 0;
  const ctx = await ctxDocumentos(env);
  let n = 0;
  for (const { id } of results) {
    const v = await db.prepare(VISITA).bind(id).first<Visita>();
    const registro = v?.contact_id ?? v?.company_id;
    if (!v || !registro) { await db.prepare('UPDATE document_sessions SET nota_id = -1 WHERE id = ?').bind(id).run(); continue; }
    // También en los negocios abiertos del contacto o de su empresa (hasta 5).
    const { results: negocios } = await db.prepare(`SELECT DISTINCT a.from_id AS id FROM associations a JOIN records r ON r.id = a.from_id AND r.archived = 0
        LEFT JOIN stages st ON st.id = r.stage_id
      WHERE a.from_type = 'deal' AND a.to_id IN (?, ?) AND COALESCE(st.is_closed, 0) = 0 LIMIT 5`).bind(v.contact_id ?? 0, v.company_id ?? 0).all<{ id: number }>();
    const url = `${(env.APP_URL ?? '').replace(/\/$/, '')}/documentos?doc=${v.document_id}`;
    const nota = await createActivity(db, ctx, {
      type: 'note', subject: `Vio «${v.doc_nombre}»`.slice(0, 200), occurred_at: v.inicio, owner_id: v.comercial_id,
      body: `${quienEs(v)} vio «${v.doc_nombre}»${reenvioDe(v) ? ` (se lo reenvió ${reenvioDe(v)})` : ''}${v.derivada === 'volvio' ? ' otra vez' : ''}: ${await resumen(db, v)}.\n\nDetalle por página: ${url}`,
      meta: { documento_id: v.document_id, visita: v.id }, links: [registro, ...negocios.map((d) => d.id)],
    });
    await db.prepare('UPDATE document_sessions SET nota_id = ? WHERE id = ?').bind(nota.id, id).run();
    n++;
  }
  return n;
}
