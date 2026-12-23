// Los mails de campaña en la línea de tiempo del contacto (pedido de Rodrigo del 21/12/2026: que se vean, con un color y una
// etiqueta que digan que son automáticos y de qué campaña).
//
// Se leen de mk_envios al armar la línea de tiempo y NO se guardan como actividades, a propósito: un envío automático no es
// un contacto de la comercial. Así no mueven «Última actividad» ni «Último contacto», no cuentan en los KPIs ni en los avisos
// de contactos sin contactar, y los que ya salieron aparecen solos. Van aparte (`campanas`), sin mezclarse con `activities`.
import { esOperaciones, visibleSql } from './alcance';
import type { User } from './env';

interface FilaEnvio {
  id: number; campana_id: number; contact_id: number; email: string; estado: string; enviado_at: string;
  entregado_at: string | null; rebote: string | null; queja_at: string | null;
  abierto_at?: string | null; clic_at?: string | null;   // las suma el seguimiento de campañas (parte 7)
  campana: string; asunto: string; archivado_at: string | null; contacto: string;
}

type Tono = 'ok' | 'warn' | 'bad' | 'info';
export interface EnvioCampana { contact_id: number; contacto: string; email: string; enviado_at: string; resultado: string; tono: Tono; cuando: string | null }
export interface CampanaEnActividad { campana_id: number; campana: string; asunto: string; borrada: boolean; occurred_at: string; envios: EnvioCampana[] }

// Lo más importante que se sabe de ese mail, en palabras.
function resultado(v: FilaEnvio): Pick<EnvioCampana, 'resultado' | 'tono' | 'cuando'> {
  if (v.queja_at) return { resultado: 'Lo marcó como spam', tono: 'bad', cuando: v.queja_at };
  if (v.rebote === 'Permanent') return { resultado: 'Rebotó, no le llegó', tono: 'bad', cuando: null };
  if (v.clic_at) return { resultado: 'Hizo clic', tono: 'ok', cuando: v.clic_at };
  // Estimado: Apple Mail baja las imágenes solo.
  if (v.abierto_at) return { resultado: 'Lo abrió (estimado)', tono: 'ok', cuando: v.abierto_at };
  if (v.entregado_at) return { resultado: 'Entregado', tono: 'ok', cuando: v.entregado_at };
  if (v.rebote) return { resultado: 'Rebote temporal', tono: 'warn', cuando: null };
  if (v.estado === 'dudoso') return { resultado: 'No se sabe si llegó', tono: 'warn', cuando: null };
  return { resultado: 'Enviado', tono: 'info', cuando: null };
}

// Las campañas que recibió un contacto o, con `rollup`, los contactos de una empresa, negocio o pedido: una por campaña, con
// a quiénes les llegó. Solo lo que salió de verdad: ni las simuladas, ni los salteados, ni los que SES rechazó.
// Lo ve quien ve el contacto, salvo Producción, Logística y Depósito, que tampoco ven la tarjeta de Marketing.
export async function campanasEnActividad(db: D1Database, recordId: number, tipo: string, opts: { rollup: boolean; user?: User }): Promise<CampanaEnActividad[]> {
  if (opts.user && esOperaciones(opts.user)) return [];
  if (tipo !== 'contact' && !opts.rollup) return [];
  const contactos = tipo === 'contact' ? 'v.contact_id = ?1'
    : `v.contact_id IN (SELECT a.to_id FROM associations a JOIN records x ON x.id = a.to_id WHERE a.from_id = ?1 AND a.to_type = 'contact'
        AND ${opts.user ? visibleSql('x', opts.user) : '1'})`;
  const { results } = await db.prepare(`SELECT v.*, c.nombre AS campana, c.asunto, c.archivado_at, r.name AS contacto
    FROM mk_envios v INDEXED BY mk_envios_contacto JOIN mk_campanas c ON c.id = v.campana_id JOIN records r ON r.id = v.contact_id
    WHERE ${contactos} AND v.enviado_at IS NOT NULL AND v.estado IN ('enviado', 'dudoso')
    ORDER BY v.enviado_at DESC LIMIT 300`).bind(recordId).all<FilaEnvio>();
  const por = new Map<number, CampanaEnActividad>();
  for (const v of results) {
    const c = por.get(v.campana_id) ?? { campana_id: v.campana_id, campana: v.campana, asunto: v.asunto, borrada: !!v.archivado_at, occurred_at: v.enviado_at, envios: [] };
    c.envios.push({ contact_id: v.contact_id, contacto: v.contacto, email: v.email, enviado_at: v.enviado_at, ...resultado(v) });
    por.set(v.campana_id, c);
  }
  return [...por.values()];
}

const plano = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export const campanaCoincide = (c: CampanaEnActividad, q: string) => plano(`${c.campana} ${c.asunto}`).includes(plano(q));

// Para el conector: un renglón por campaña, que diga solo que es automático.
export const campanasParaClaude = (lista: CampanaEnActividad[]) => lista.map((c) => ({
  automatico: true, campana_id: c.campana_id, campana: c.campana, asunto: c.asunto, when: c.occurred_at,
  envios: c.envios.slice(0, 20).map((e) => ({ contact_id: e.contact_id, contacto: e.contacto, email: e.email, resultado: e.resultado })),
  ...(c.envios.length > 20 ? { envios_total: c.envios.length } : {}),
}));
