import { EMPRESA } from '../empresa';
import type { Ctx, Env } from './env';
import { createActivity } from './activities';
import { associate, primaryCompanyId } from './associations';
import { upsertContact } from './upsert';
import { emailDomain } from './records';
import { systemCtx } from './clickup';
import { visitaDeSecuencia } from './secuenciasSeguir';
import { comercialDeLaEmpresa, equipoPorTamano, ficha, interesado, jefeDe, sumarHabiles } from './documentosSeguimiento';

// Documentos, fase 2 (pedido de Rodrigo del 01/12/2026; docs/DOCUMENTOS.md): cada visita identificada termina en un comercial.
// - Al abrir: se busca el comercial (dueño del contacto, si no el de su empresa, si no el de otro contacto de la empresa).
//   Primera vez → tarea «Contactar: … abrió «…»» a 48 h hábiles y aviso (campanita y mail de avisos) con la ficha del
//   interesado. Sin comercial → tarea «Asignar» y aviso al jefe del equipo según el tamaño (documentosSeguimiento.ts).
//   Quien creó el enlace recibe siempre «Catálogo abierto: <mail> · <catálogo>» (si no es a quien le toca).
//   Vuelve a abrir → aviso «volvió a abrir», sin tarea nueva si la anterior sigue abierta.
// - Señal fuerte (más de 3 minutos, más del 50 % leído o la 3ª visita) → aviso y la tarea pasa a prioridad alta. Una vez por visita.
// - Al cerrarse la visita (30 min sin señales): el evento «Vio «…»» en la ficha del contacto, su empresa y sus negocios abiertos.
// Las visitas de gente de Formas (mails del dominio o usuarios del Hub) no se derivan.
// Reenviado (enlace personal que abrió otra persona): aviso «X se lo reenvió a Y» y, sin comercial propio, el del destinatario.

const FUERTE_MS = 3 * 60_000;
const FUERTE_PCT = 50;
const FUERTE_VISITAS = 3;
const DOMINIOS = (env: Env) => (env.LOGIN_DOMINIOS ?? EMPRESA.dominiosInternos.join(',')).split(',').map((d) => d.trim().toLowerCase()).filter(Boolean);

async function ctxDocumentos(env: Env): Promise<Ctx> {
  return { ...(await systemCtx(env)), source: 'documentos', sourceDetail: 'Documentos' };
}

export const duracion = (ms: number) => {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min${s % 60 ? ` ${s % 60} s` : ''}` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

interface Visita {
  id: string; link_id: number; document_id: number; email: string | null; contact_id: number | null; company_id: number | null; comercial_id: number | null;
  derivada: string | null; tarea_id: number | null; fuerte: number; jefe_id: number | null; categoria: string | null; inicio: string; tiempo_ms: number; pct_leido: number; pagina_max: number | null;
  ultima_pagina: number | null; descargo: number; created_by: number | null; doc_nombre: string; paginas: number | null;
  contacto: string | null; empresa: string | null;
  reenviado: number; link_contact_id: number | null; link_email: string | null; link_contacto: string | null;
}
const VISITA = `SELECT s.*, l.created_by, d.nombre AS doc_nombre, d.categoria, d.paginas, c.name AS contacto, e.name AS empresa,
    l.contact_id AS link_contact_id, l.email AS link_email, lc.name AS link_contacto
  FROM document_sessions s JOIN document_links l ON l.id = s.link_id JOIN documents d ON d.id = s.document_id
  LEFT JOIN records c ON c.id = s.contact_id LEFT JOIN records e ON e.id = s.company_id LEFT JOIN records lc ON lc.id = l.contact_id WHERE s.id = ?`;

const quienEs = (v: Pick<Visita, 'contacto' | 'email' | 'empresa'>) => `${v.contacto?.trim() || v.email || 'Alguien'}${v.empresa ? ` (${v.empresa})` : ''}`;
// Un enlace personal que abrió otra persona: quién se lo reenvió (el destinatario del enlace).
const reenvioDe = (v: Visita) => (v.reenviado ? v.link_contacto?.trim() || v.link_email || 'el destinatario' : null);

// Al comercial o, si todavía no tiene, al jefe que lo tiene que asignar.
async function avisar(db: D1Database, v: Visita, kind: string, detalle: string) {
  const a = v.comercial_id ?? v.jefe_id;
  if (!a) return;
  await db.prepare('INSERT INTO avisos (user_id, kind, record_id, activity_id, document_id, detalle) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(a, kind, v.contact_id ?? v.company_id, v.tarea_id, v.document_id, detalle.slice(0, 500)).run();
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

  // Contacto → empresa → comercial (pedido de Rodrigo del 02/12/2026): el del contacto, el de su empresa (o la del dominio del
  // mail), el del destinatario original si se lo reenviaron y, si no, el de otro contacto de la misma empresa.
  let companyId = v.contact_id ? await primaryCompanyId(db, v.contact_id) : null;
  const info = await interesado(db, email, v.contact_id, companyId);
  companyId = companyId ?? info.companyId;
  // Reenviado: si quien lo abrió no tiene comercial, va al del destinatario original (y su empresa).
  const linkCompany = v.reenviado && v.link_contact_id ? await primaryCompanyId(db, v.link_contact_id) : null;
  const duenos = await db.prepare('SELECT id, owner_id FROM records WHERE id IN (?, ?, ?, ?)')
    .bind(v.contact_id ?? 0, companyId ?? 0, v.reenviado ? v.link_contact_id ?? 0 : 0, linkCompany ?? 0).all<{ id: number; owner_id: number | null }>();
  const dueno = (id: number | null) => (id == null ? null : duenos.results.find((r) => r.id === id)?.owner_id ?? null);
  let comercial: number | null = null;
  for (const u of [dueno(v.contact_id), dueno(companyId), v.reenviado ? dueno(v.link_contact_id) : null, dueno(linkCompany)]) {
    if (u != null && await db.prepare('SELECT 1 FROM users WHERE id = ? AND active = 1 AND deleted_at IS NULL').bind(u).first()) { comercial = u; break; }
  }
  if (!comercial && companyId) comercial = await comercialDeLaEmpresa(db, companyId, v.contact_id);
  // Sin comercial: al jefe del equipo según el tamaño de la empresa, para que lo asigne.
  const eq = comercial ? null : equipoPorTamano(info);
  const jefe = eq ? await jefeDe(env, eq.team) : null;
  const avisarCreador = async (a: number | null) => {
    if (!v!.created_by || v!.created_by === a) return;
    if (!(await db.prepare('SELECT 1 FROM users WHERE id = ? AND active = 1 AND deleted_at IS NULL').bind(v!.created_by).first())) return;
    // Sin registro: lleva al documento (quien creó el enlace ve sus visitas), aunque el contacto sea de otro comercial.
    await db.prepare('INSERT INTO avisos (user_id, kind, document_id, detalle) VALUES (?, ?, ?, ?)')
      .bind(v!.created_by, 'documento_abierto', v!.document_id,
        `${v!.categoria === 'catalogo' ? 'Catálogo' : 'Documento'} abierto: ${email} · ${v!.doc_nombre}`.slice(0, 500)).run();
  };
  if (!comercial && !jefe) { await marcar('sin_comercial', ', company_id = ' + (companyId ?? 'NULL') + ', nota_id = -1'); await avisarCreador(null); return; }

  // Reenviado a alguien que no está en el CRM (decisión de Rodrigo del 02/12/2026): se crea el contacto a nombre del
  // comercial y, si el mail es del mismo dominio que el destinatario original, en su empresa. Así la tarea, el aviso y la
  // nota quedan en su ficha.
  if (comercial && v.reenviado && !v.contact_id) {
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
  await db.prepare('UPDATE document_sessions SET company_id = ?, comercial_id = ?, jefe_id = ?, derivada = ? WHERE id = ?')
    .bind(companyId, comercial, jefe, n === 1 ? 'primera' : 'volvio', v.id).run();
  v = (await db.prepare(VISITA).bind(visitaId).first<Visita>())!;
  const quien = quienEs(v);
  const vez = n === 1 ? '' : ` (${n}ª vez)`;
  const de = reenvioDe(v);
  const reenvio = de ? ` (se lo reenvió ${de})` : '';
  const fichaTxt = ficha(info);

  // El catálogo de una secuencia: a la comercial le llega el seguimiento al día siguiente, con el mail escrito
  // (secuenciasSeguir.ts). Al momento, solo se le avisa si la señal es fuerte.
  const secuencia = comercial && !v.reenviado ? await visitaDeSecuencia(db, v.link_id) : null;
  let tarea = abierta?.tarea_id ?? secuencia?.tarea ?? null;
  if (tarea) {
    if (fuerte) await db.prepare("UPDATE activities SET priority = 'high', updated_at = ? WHERE id = ? AND status != 'COMPLETED'").bind(new Date().toISOString(), tarea).run();
  } else if (!secuencia) {
    const ctx = await ctxDocumentos(env);
    const ahora = new Date();
    const url = `${(env.APP_URL ?? '').replace(/\/$/, '')}/documentos?doc=${v.document_id}`;
    // Con comercial: «Contactar», 48 h hábiles. Sin comercial: «Asignar» para el jefe, 24 h hábiles.
    const vence = await sumarHabiles(db, ahora, comercial ? 2 : 1);
    const t = await createActivity(db, ctx, comercial ? {
      type: 'task', subject: `Contactar: ${quien} abrió «${v.doc_nombre}»${reenvio}`.slice(0, 200),
      body: `${quien} abrió «${v.doc_nombre}»${reenvio}${vez}. ${fichaTxt}.\n\nTenés 48 h hábiles para contactarlo; registralo en el Hub. El detalle de la visita (hasta qué página llegó y cuánto tiempo estuvo en cada una) está en Documentos: ${url}`,
      owner_id: comercial, due_at: vence, priority: fuerte ? 'high' : 'medium',
      links: [v.contact_id ?? companyId].filter((x): x is number => x != null),
    } : {
      type: 'task', subject: `Asignar (${eq!.equipo}): ${quien} abrió «${v.doc_nombre}»`.slice(0, 200),
      body: `${quien} abrió «${v.doc_nombre}»${reenvio} y no tiene comercial. Es de ${eq!.equipo} porque ${eq!.motivo}. ${fichaTxt}.\n\nAsignalo poniéndole propietario al contacto o a la empresa${v.contact_id || companyId ? '' : ' (no está en el Hub: convertilo desde Documentos → Visitantes)'}; el comercial recibe la tarea de contactarlo. Detalle de la visita: ${url}`,
      owner_id: jefe, due_at: vence, priority: 'medium',
      links: [v.contact_id ?? companyId].filter((x): x is number => x != null),
    });
    tarea = t.id;
    await db.prepare('UPDATE document_sessions SET seguimiento = ?, seg_desde = ?, vence_at = ?, equipo = ? WHERE id = ?')
      .bind(comercial ? 'pendiente' : 'para_asignar', ahora.toISOString(), comercial ? vence : null, eq?.equipo ?? null, v.id).run();
  }
  await db.prepare('UPDATE document_sessions SET tarea_id = ?, fuerte = ? WHERE id = ?').bind(tarea, fuerte ? 1 : 0, v.id).run();
  v.tarea_id = tarea;
  if (!comercial && n === 1) await avisar(db, v, 'documento_asignar', `Para asignar (${eq!.equipo}): ${quien} abrió «${v.doc_nombre}». Motivo: ${eq!.motivo}. ${fichaTxt}.`);
  else if (fuerte) await avisar(db, v, 'documento_fuerte', `${quien} abrió «${v.doc_nombre}» por ${n}ª vez${reenvio}: señal fuerte.`);
  else if (secuencia) return;
  else if (de && n === 1) await avisar(db, v, 'documento_reenviado', `${de} se lo reenvió a ${quien}: abrió «${v.doc_nombre}». ${fichaTxt}. Registralo en el Hub.`);
  else await avisar(db, v, n === 1 ? 'documento' : 'documento_volvio', n === 1 ? `${quien} abrió «${v.doc_nombre}». ${fichaTxt}. Registralo en el Hub.` : `${quien} volvió a abrir «${v.doc_nombre}»${vez}.`);
  await avisarCreador(comercial ?? jefe);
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

// «Me gustó esto» (pedido de Rodrigo del 03/12/2026; documentos.ts, POST /d/<token>/megusta): el cliente marcó una página.
// Es la señal más clara que puede dar el visor, así que: aviso al comercial (o al jefe que lo tiene que asignar, o a quien
// creó el enlace), la tarea de seguimiento pasa a prioridad alta y queda el evento «Le gustó la pág. N de «…»» en la ficha
// del contacto (o de su empresa) y sus negocios abiertos. Las visitas de gente de Formas no avisan ni dejan evento.
export async function derivarMeGusta(env: Env, likeId: string) {
  const db = env.DB;
  const g = await db.prepare('SELECT id, session_id, pagina, nota_id FROM document_likes WHERE id = ?').bind(likeId)
    .first<{ id: string; session_id: string; pagina: number; nota_id: number | null }>();
  if (!g || g.nota_id != null) return;
  // La visita se deriva al abrirla; si el clic llega antes de que termine, se espera un poco.
  let v = await db.prepare(VISITA).bind(g.session_id).first<Visita>();
  for (let i = 0; i < 5 && v && !v.derivada; i++) {
    await new Promise((r) => setTimeout(r, 400));
    v = await db.prepare(VISITA).bind(g.session_id).first<Visita>();
  }
  if (!v) return;
  const marcar = (nota: number) => db.prepare('UPDATE document_likes SET nota_id = ? WHERE id = ?').bind(nota, g.id).run();
  if (v.derivada === 'interna') { await marcar(-1); return; }
  const quien = quienEs(v);
  const pag = `la pág. ${g.pagina}${v.paginas ? ` de ${v.paginas}` : ''}`;
  const texto = `❤️ A ${quien} le gustó ${pag} de «${v.doc_nombre}». Te lo puede estar mandando por WhatsApp o mail.`;
  if (v.tarea_id) await db.prepare("UPDATE activities SET priority = 'high', updated_at = ? WHERE id = ? AND status != 'COMPLETED'").bind(new Date().toISOString(), v.tarea_id).run();
  // Al comercial (o al jefe que lo tiene que asignar) y, si es otra persona, también a quien creó el enlace.
  for (const a of new Set([v.comercial_id ?? v.jefe_id ?? v.created_by, v.created_by])) {
    if (!a || !(await db.prepare('SELECT 1 FROM users WHERE id = ? AND active = 1 AND deleted_at IS NULL').bind(a).first())) continue;
    await db.prepare('INSERT INTO avisos (user_id, kind, record_id, activity_id, document_id, detalle) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(a, 'documento_megusta', v.contact_id ?? v.company_id, v.tarea_id, v.document_id, texto.slice(0, 500)).run();
  }
  const registro = v.contact_id ?? v.company_id;
  if (!registro) { await marcar(-1); return; }
  const { results: negocios } = await db.prepare(`SELECT DISTINCT a.from_id AS id FROM associations a JOIN records r ON r.id = a.from_id AND r.archived = 0
      LEFT JOIN stages st ON st.id = r.stage_id
    WHERE a.from_type = 'deal' AND a.to_id IN (?, ?) AND COALESCE(st.is_closed, 0) = 0 LIMIT 5`).bind(v.contact_id ?? 0, v.company_id ?? 0).all<{ id: number }>();
  const url = `${(env.APP_URL ?? '').replace(/\/$/, '')}/documentos?doc=${v.document_id}`;
  const nota = await createActivity(db, await ctxDocumentos(env), {
    type: 'note', subject: `Le gustó la pág. ${g.pagina} de «${v.doc_nombre}»`.slice(0, 200), owner_id: v.comercial_id,
    body: `${quien} tocó «Me gustó esto» en ${pag} de «${v.doc_nombre}».\n\nLo que les gustó, por página: ${url}`,
    meta: { documento_id: v.document_id, visita: v.id, me_gusto: g.id, pagina: g.pagina }, links: [registro, ...negocios.map((d) => d.id)],
  });
  await marcar(nota.id);
}
