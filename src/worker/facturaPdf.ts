import type { Env } from './env';
import { HttpError, now } from './env';
import { completarFacturaEmitida, EMPRESAS_PDF, FP_DEMO } from './finnegans';
import { dispararWorkflowCrm } from './sincrostp';

// El PDF de las facturas adjuntas a los pedidos: lo baja de Finnegans GO una tarea de GitHub (scripts/facturas-pdf.mjs).
// Acá, lo que se le dice a la persona mientras no está y el «Volver a buscar». Las de FP DEMO quedaban en «PDF en camino»
// para siempre, porque nadie las bajaba ni avisaba (21/12/2026): ahora, si no llega, el pedido lo dice con el motivo.

export interface ArchivoPdf { id: number; record_id: number; kind: string; source: string; source_ref: string; meta: string | null; created_at: string; has_data: number }
export interface EstadoPdf { estado: 'listo' | 'en_camino' | 'espera_cae' | 'no_llego'; motivo?: string }

export const NO_ESTA = 'Finnegans no encuentra la factura entre los documentos del pedido.';
const TOPE_MS = 3 * 86_400_000;   // la tarea no corre de noche ni los fines de semana: pasados 3 días ya no es demora
const ESPERA_MS = 5 * 60_000;

interface MetaPdf { empresa?: string; cae?: string | null; transaccion_id?: number; pdf_error?: string; pdf_pedido_at?: string }
// Una de Formas emitida sin CAE (Corporate): sin CAE no se baja, para no guardar un PDF incompleto. FP DEMO no lleva CAE.
const esperaCae = (m: MetaPdf) => (m.empresa ?? 'EMPRE01') !== FP_DEMO && !m.cae && !m.transaccion_id;

export function estadoPdf(f: { has_data: number; meta: string | null; created_at: string }, ahora = Date.now()): EstadoPdf {
  if (f.has_data) return { estado: 'listo' };
  const m = JSON.parse(f.meta || '{}') as MetaPdf;
  if (esperaCae(m)) return { estado: 'espera_cae', motivo: 'La factura todavía no tiene CAE: el PDF baja solo cuando lo tenga.' };
  if (m.pdf_error) return { estado: 'no_llego', motivo: m.pdf_error };
  // Recién se volvió a buscar: otra vez en camino, por un rato.
  if (m.pdf_pedido_at && ahora - Date.parse(m.pdf_pedido_at) < 2 * 3600_000) return { estado: 'en_camino' };
  if (ahora - Date.parse(f.created_at) > TOPE_MS) return { estado: 'no_llego', motivo: 'Pasaron más de 3 días y Finnegans todavía no lo dio.' };
  return { estado: 'en_camino' };
}

// Lo mismo, en SQL, para el chequeo de Salud del Hub (chequeos.ts).
export const PDF_NO_LLEGO_SQL = `f.kind = 'factura' AND f.source = 'finnegans' AND f.data IS NULL
  AND (json_extract(f.meta, '$.pdf_error') IS NOT NULL OR f.created_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-3 days'))
  AND NOT (COALESCE(json_extract(f.meta, '$.empresa'), 'EMPRE01') != '${FP_DEMO}' AND json_extract(f.meta, '$.cae') IS NULL AND json_extract(f.meta, '$.transaccion_id') IS NULL)`;

// El número interno de Finnegans, sin el que no se puede bajar el PDF. Devuelve el meta actualizado.
export async function completarId(env: Env, f: { id: number; record_id: number; source_ref: string; meta: string | null }) {
  const meta = JSON.parse(f.meta || '{}') as Record<string, unknown>;
  if (meta.transaccion_id || !f.source_ref) return meta;
  const rec = await env.DB.prepare("SELECT json_extract(props, '$.pedido_finnegans') AS pedido FROM records WHERE id = ?").bind(f.record_id).first<{ pedido: string | null }>();
  if (!rec?.pedido || await completarFacturaEmitida(env, f.record_id, rec.pedido, f.source_ref, String(meta.empresa ?? 'EMPRE01')) !== 'ok') return meta;
  const r = await env.DB.prepare('SELECT meta FROM files WHERE id = ?').bind(f.id).first<{ meta: string | null }>();
  return JSON.parse(r?.meta || '{}') as Record<string, unknown>;
}

export async function anotarErrorPdf(db: D1Database, id: number, motivo: string) {
  const r = await db.prepare(`UPDATE files SET meta = json_set(COALESCE(meta, '{}'), '$.pdf_error', ?, '$.pdf_error_at', ?)
    WHERE id = ? AND kind = 'factura' AND source = 'finnegans' AND data IS NULL`).bind(motivo.slice(0, 200), now(), id).run();
  return r.meta.changes > 0;
}

// «Volver a buscar»: completa el número interno si falta y dispara la bajada ya. Una vez cada 5 minutos por factura.
export async function pedirPdf(env: Env, recordId: number, fileId?: number) {
  const { results } = await env.DB.prepare(`SELECT id, record_id, kind, source, source_ref, meta, created_at, data IS NOT NULL AS has_data FROM files
    WHERE record_id = ? AND kind = 'factura' AND source = 'finnegans' AND (?2 IS NULL OR id = ?2) ORDER BY id`).bind(recordId, fileId ?? null).all<ArchivoPdf>();
  if (!results.length) throw new HttpError(404, 'El pedido no tiene una factura de Finnegans adjunta.');
  const faltan = results.filter((f) => !f.has_data);
  if (!faltan.length) return { ok: true, estado: 'listo', texto: 'El PDF ya está en el pedido.' };
  const antes = new Date(Date.now() - ESPERA_MS).toISOString();
  let tomadas = 0, listas = 0;
  for (const f of faltan) {
    const empresa = String((JSON.parse(f.meta || '{}') as { empresa?: string }).empresa ?? 'EMPRE01');
    if (!EMPRESAS_PDF.includes(empresa)) throw new HttpError(400, `El Hub no baja los PDF de la empresa ${empresa} de Finnegans: abrilo desde Finnegans.`);
    // Se toma el turno antes de consultar: dos toques seguidos no consultan dos veces.
    const t = await env.DB.prepare(`UPDATE files SET meta = json_remove(json_set(COALESCE(meta, '{}'), '$.pdf_pedido_at', ?1), '$.pdf_error', '$.pdf_error_at')
      WHERE id = ?2 AND data IS NULL AND COALESCE(json_extract(meta, '$.pdf_pedido_at'), '') < ?3`).bind(now(), f.id, antes).run();
    if (!t.meta.changes) continue;
    tomadas++;
    const meta = await completarId(env, f);
    if (!meta.transaccion_id) {
      if (!esperaCae(meta as MetaPdf)) await anotarErrorPdf(env.DB, f.id, NO_ESTA);
      continue;
    }
    listas++;
  }
  if (!tomadas) throw new HttpError(429, 'Ya se pidió hace menos de 5 minutos: se está buscando.');
  if (!listas) throw new HttpError(409, `${NO_ESTA} Fijate si todavía no tiene CAE, o si la anularon o la rehicieron.`);
  const d = await dispararWorkflowCrm(env, 'facturas-pdf.yml');
  return { ok: true, estado: 'en_camino', texto: d === 'disparado' ? 'Se está buscando en Finnegans: tarda unos 3 minutos.' : 'Queda para la próxima pasada de la tarea que baja los PDF.' };
}

// El cron de GitHub de facturas-pdf.yml tendría que correr cada media hora, pero GitHub saltea casi todas: corría de 1 a 3 veces
// por día y un PDF tardaba horas (22/12/2026). Acá el cron del Worker, que sí es puntual, la dispara cuando hay alguna para
// bajar: con su número interno, o de FP DEMO (se lo completa la misma tarea). Las que ya dieron error quedan para el cron de
// GitHub o «Volver a buscar», así una que Finnegans no da no la dispara todo el día. Como mucho una vez cada 20 minutos.
const CADA_MS = 20 * 60_000;
export async function dispararPdfPendientes(env: Env, ahora = Date.now()): Promise<'nada' | 'reciente' | 'sin_token' | 'disparado'> {
  const hay = await env.DB.prepare(`SELECT 1 AS x FROM files WHERE kind = 'factura' AND source = 'finnegans' AND data IS NULL AND json_extract(meta, '$.pdf_error') IS NULL
    AND ((json_extract(meta, '$.transaccion_id') IS NOT NULL AND COALESCE(json_extract(meta, '$.empresa'), 'EMPRE01') IN (SELECT value FROM json_each(?1)))
      OR json_extract(meta, '$.empresa') = ?2) LIMIT 1`).bind(JSON.stringify(EMPRESAS_PDF), FP_DEMO).first();
  if (!hay) return 'nada';
  const ultimo = await env.DB.prepare("SELECT value FROM settings WHERE key = 'facturas_pdf_disparo'").first<{ value: string }>();
  if (ultimo && ahora - Date.parse(ultimo.value) < CADA_MS) return 'reciente';
  const r = await dispararWorkflowCrm(env, 'facturas-pdf.yml');
  if (r === 'disparado') await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('facturas_pdf_disparo', ?)").bind(new Date(ahora).toISOString()).run();
  return r;
}
