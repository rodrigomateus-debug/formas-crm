import type { Ctx, Env } from './env';
import { updateActivity } from './activities';
import { systemCtx } from './clickup';
import { cuerpoFacturar, datosParaFacturar } from './facturar';

// Tareas automáticas que se cierran solas (relevamiento del 16/12/2026: de 119 «Post-entrega» se habían cerrado 8, y de 40
// «Completar datos para facturar» seguían abiertas 37, aunque muchas ya estaban resueltas). Corre una vez por hora (index.ts)
// y se puede correr a mano desde el conector (tareas_automaticas_revisar).

// Lo que cuenta como «ya habló con el cliente»: una llamada, un WhatsApp, una reunión, una nota o un mail que mandó la misma
// persona de la tarea, en el pedido o en la empresa, después de que se creó la tarea. No cuentan los resúmenes de Darwin (los
// escribe la IA con lo que dijo el cliente), las notas automáticas de Documentos ni nada que haya cargado una automatización.
const CONTACTO = `a.archived = 0 AND a.id != t.id AND a.owner_id = t.owner_id AND a.occurred_at > t.created_at
  AND a.type IN ('call', 'whatsapp', 'meeting', 'note', 'email') AND (a.type != 'email' OR a.direction = 'out')
  AND json_extract(a.meta, '$.darwin') IS NULL AND json_extract(a.meta, '$.documento_id') IS NULL
  AND COALESCE(a.source, '') != 'automatización'`;

// Salud del Hub (21/12/2026): con LIKE y JOIN libres SQLite arrancaba por todas las llamadas, notas y mails posteriores a
// cada tarea (activities_type_time) y recién después miraba si eran del mismo pedido: 3,5 s y ~650.000 filas leídas cada
// vez, la consulta más pesada del Hub. Ahora el orden es fijo (CROSS JOIN): las tareas post-entrega abiertas por su
// external_id (índice activities_external, con rango en vez de LIKE), sus pedidos/empresas, las actividades de esos
// registros y cada una por su id.
export const SQL_CERRAR_POST_ENTREGA = `UPDATE activities SET status = 'COMPLETED', completed_at = ?1, updated_at = ?1,
      meta = json_set(COALESCE(meta, '{}'), '$.cerrada_sola', 'Se registró el contacto con el cliente después de la entrega.')
    WHERE id IN (SELECT DISTINCT t.id FROM activities t CROSS JOIN activity_links tl ON tl.activity_id = t.id
      CROSS JOIN activity_links al ON al.record_id = tl.record_id CROSS JOIN activities a ON a.id = al.activity_id
      WHERE t.type = 'task' AND t.external_id >= 'postentrega:' AND t.external_id < 'postentrega;'
        AND t.archived = 0 AND t.status != 'COMPLETED' AND ${CONTACTO})`;

export async function cerrarPostEntregaContactadas(db: D1Database, ahora = new Date()) {
  const r = await db.prepare(SQL_CERRAR_POST_ENTREGA).bind(ahora.toISOString()).run();
  return r.meta.changes ?? 0;
}

// «Stand by» (21/12/2026): las tareas que quedaron así porque el cliente no contestó vuelven a «Por hacer» el día que
// vencen (activities.ts, STANDBY_DIAS), para volver a intentar. Usa el índice activities_tasks (type, status, …).
export const SQL_VOLVER_STANDBY = `UPDATE activities SET status = 'NOT_STARTED', updated_at = ?1,
      meta = json_set(COALESCE(meta, '{}'), '$.standby.volvio', ?1)
    WHERE type = 'task' AND status = 'STANDBY' AND archived = 0 AND due_at <= ?1`;

export async function volverDeStandby(db: D1Database, ahora = new Date()) {
  const r = await db.prepare(SQL_VOLVER_STANDBY).bind(ahora.toISOString()).run();
  return r.meta.changes ?? 0;
}

// «Completar datos para facturar»: se vuelve a mirar el negocio. Si ya no falta nada, la tarea queda hecha; si falta menos
// que antes, la tarea dice solo lo que falta.
export async function revisarDatosFacturar(db: D1Database, ctx: Ctx) {
  // «facturar;» es lo que sigue a «facturar:»: el rango va por el índice; con LIKE se leían todas las tareas.
  const { results } = await db.prepare(`SELECT id, body, external_id FROM activities INDEXED BY activities_external
    WHERE type = 'task' AND archived = 0 AND status != 'COMPLETED' AND external_id >= 'facturar:' AND external_id < 'facturar;' ORDER BY id LIMIT 300`)
    .all<{ id: number; body: string; external_id: string }>();
  const out = { cerradas: 0, actualizadas: 0 };
  for (const t of results) {
    const dealId = Number(t.external_id.slice('facturar:'.length));
    if (!dealId) continue;
    const c = await datosParaFacturar(db, dealId);
    if (!c.faltan.length) {
      await updateActivity(db, ctx, t.id, { status: 'COMPLETED', meta: { cerrada_sola: 'Ya están los datos para facturar.' } });
      out.cerradas++;
      continue;
    }
    const body = cuerpoFacturar(c.faltan, c.avisos);
    if (body !== t.body) { await updateActivity(db, ctx, t.id, { body }); out.actualizadas++; }
  }
  return out;
}

export async function revisarTareasAutomaticas(env: Env, ahora = new Date()) {
  const ctx = { ...(await systemCtx(env)), source: 'automatización', sourceDetail: 'Tareas automáticas' };
  const post_entrega_cerradas = await cerrarPostEntregaContactadas(env.DB, ahora);
  const facturar = await revisarDatosFacturar(env.DB, ctx);
  const standby_vueltas = await volverDeStandby(env.DB, ahora);
  return { post_entrega_cerradas, standby_vueltas, facturar_cerradas: facturar.cerradas, facturar_actualizadas: facturar.actualizadas };
}

// Cuántas tareas dejó cada automatización: total, abiertas, vencidas, hechas y las que se cerraron solas. Las que vinieron de
// HubSpot (sus workflows: «Enviar correo de seguimiento», «Contactar: abrió el catálogo…») van aparte.
const TIPO = `CASE
  WHEN a.source = 'hubspot' THEN 'hubspot'
  WHEN a.external_id LIKE 'postentrega:%' THEN 'post_entrega'
  WHEN a.external_id LIKE 'fotosresena:%' THEN 'fotos_resena'
  WHEN a.external_id LIKE 'facturar:%' THEN 'datos_para_facturar'
  WHEN a.external_id LIKE 'secuencia:%' THEN 'secuencias'
  WHEN a.source = 'documentos' THEN 'documentos'
  WHEN a.id IN (SELECT tarea_id FROM referidos WHERE tarea_id IS NOT NULL UNION SELECT agradecer_tarea_id FROM referidos WHERE agradecer_tarea_id IS NOT NULL) THEN 'referidos'
  WHEN a.id IN (SELECT tarea_id FROM no_conformidades WHERE tarea_id IS NOT NULL) THEN 'no_conformidad'
  WHEN a.body LIKE 'Tarea automática al entrar a%' THEN 'etapa'
END`;

export const TIPOS_AUTOMATICOS: Record<string, string> = {
  post_entrega: 'Post-entrega: al pasar un pedido a Entregado, para su comercial, a los 3 días. Se cierra sola cuando registra el contacto con el cliente.',
  fotos_resena: 'Pedir fotos y reseña: al pasar a Entregado un pedido de las unidades configuradas (Formas Shop), para posventa (Lara), a los 7 días. Se completa a mano; si el cliente no contesta, va a «Stand by».',
  datos_para_facturar: 'Completar datos para facturar: al ganar un negocio sin empresa, CUIT o razón social, para su comercial, al día hábil siguiente. Se cierra sola al completarlos.',
  secuencias: 'Seguimiento de secuencias: al día hábil siguiente, para quien mandó la secuencia, cuando alguien miró el catálogo o abrió varias veces y no contestó. Trae el mail escrito. Se cierra sola si contesta o ya hablaron.',
  documentos: 'Documentos: cuando alguien abre un PDF con seguimiento («Contactar» para el comercial o «Asignar» para el jefe del equipo).',
  referidos: 'Referidos: «Contactar a…» al cargar un referido y «Agradecerle a…» al ganar su negocio.',
  no_conformidad: 'No conformidad: «Resolver NC-…» para quien la toma. Se cierra sola al cerrar la no conformidad.',
  etapa: 'Etapas del pipeline: la tarea configurada en la etapa, para el propietario del negocio al entrar.',
  hubspot: 'Tareas traídas de HubSpot (sus workflows y las cargadas allá).',
};

export async function resumenTareasAutomaticas(db: D1Database, ahora = new Date()) {
  const { results } = await db.prepare(`SELECT ${TIPO} AS tipo, COUNT(*) AS total,
      SUM(a.status != 'COMPLETED') AS abiertas, SUM(a.status != 'COMPLETED' AND a.due_at < ?1) AS vencidas,
      SUM(a.status = 'COMPLETED') AS hechas, SUM(json_extract(a.meta, '$.cerrada_sola') IS NOT NULL) AS cerradas_solas,
      MAX(a.created_at) AS ultima
    FROM activities a WHERE a.type = 'task' AND a.archived = 0 GROUP BY 1 HAVING tipo IS NOT NULL ORDER BY total DESC`)
    .bind(ahora.toISOString()).all<{ tipo: string; total: number; abiertas: number; vencidas: number; hechas: number; cerradas_solas: number; ultima: string }>();
  return { tipos: results.map((r) => ({ ...r, que_es: TIPOS_AUTOMATICOS[r.tipo] ?? '' })) };
}
