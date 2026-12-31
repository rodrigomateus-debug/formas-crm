import { avisarAsignacion, avisarVendedoresPdv } from './avisos';
import { deEstasMarcas, escribirMarcasDe } from './marcasTexto';
import { conSteamboat, esGanada } from '../../web/src/cierres';
import { nombresDeEmpresa, replicaClickup } from './produccion';
import { controlAlGanar } from './facturar';
import { agradecerReferido } from './referidos';
import type { Ctx, ObjectType } from './env';
import { HttpError, now } from './env';
import { Meta, type Property, type Tag } from './meta';
import { emitDealEvent } from './events';
import { assertBuscarPedidos, EMPRESA_RESUMEN, empresaEnteraSql, esMarketing, esOperaciones, ladoComercial, restringido, veListadoEmpresas, visibleSql } from './alcance';
import { checkCreate, checkMove, requireCompany, stageAutomation, visiblePipelineIds } from './pipelines';
import { RELACIONES, esProveedorSql, propagarRelacion, relacionSola, tieneRelacionSql } from './relacion';
import { PROP_ANTERIORES, recalcularPropietarios } from './propietarios';
import { likeContiene } from './like';
import { esBeneficio } from '../../web/src/beneficiosRegla';
import { pedidosConProducto, type Coincidencia } from './pedidosProducto';
import { assertCrearPedido } from './pedidosAMano';
import { FACTURACION_ABIERTA, pasarSql } from './combinar';
import { grupoAEmpresa } from './grupos';
import { clienteFinalAEmpresa } from './intermediarios';

// Los registros nuevos arrancan en este id para no chocar con los ids de HubSpot que trae la migración
// (los migrados conservan su id de HubSpot, así los links y los tableros siguen andando).
export const NATIVE_ID_START = 900_000_000_001;

export type Props = Record<string, unknown>;

export interface RecordRow {
  id: number;
  object_type: ObjectType;
  name: string;
  props: string;
  owner_id: number | null;
  email: string | null;
  domain: string | null;
  phone: string | null;
  pipeline_id: string | null;
  stage_id: string | null;
  amount: number | null;
  close_date: string | null;
  stage_entered_at: string | null;
  last_activity_at: string | null;
  last_contacted_at: string | null;
  next_activity_at: string | null;
  created_at: string;
  updated_at: string;
  source: string;
  source_detail: string | null;
  created_by?: number | null;
  archived: number;
}

export interface CrmRecord {
  id: number;
  type: ObjectType;
  name: string;
  props: Props;
  created_at: string;
  updated_at: string;
  archived: boolean;
  created_by?: number | null;   // quien lo creó (borrarPropios.ts: puede borrar sus negocios y pedidos)
}

export const FREE_MAIL = new Set([
  'gmail.com', 'hotmail.com', 'hotmail.com.ar', 'yahoo.com', 'yahoo.com.ar', 'outlook.com', 'outlook.com.ar', 'live.com',
  'live.com.ar', 'icloud.com', 'me.com', 'aol.com', 'protonmail.com', 'fibertel.com.ar', 'speedy.com.ar', 'arnet.com.ar',
  'msn.com', 'gmx.com', 'mail.com',
]);

export function normDomain(v: unknown): string | null {
  if (!v) return null;
  let s = String(v).trim().toLowerCase();
  s = s.replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0].split('?')[0];
  return s || null;
}

export function emailDomain(email: unknown): string | null {
  const m = String(email ?? '').toLowerCase().match(/@([^@\s>]+)$/);
  if (!m || FREE_MAIL.has(m[1])) return null;
  return m[1];
}

// Teléfonos: se guardan los 10 dígitos del número nacional (característica + número, sin 0 ni 15) para cruzar con
// WhatsApp (549…) y con cargas a mano. «+54 9 11 5555-1234», «011 15 5555-1234» y «11 5555-1234» quedan «1155551234»;
// «0351 15 555-1234», «3515551234». Un celular sin característica («15 5555-1234») queda con sus 8 dígitos. Lo que no
// parece argentino queda como antes: los últimos 10 dígitos.
// Las características de 3 dígitos (la de 2 es solo 11; el resto son de 4): saber dónde termina la característica
// es lo que permite sacar el 15 que va después.
const CARACTERISTICAS_3 = new Set(['220', '221', '223', '230', '236', '237', '249', '260', '261', '263', '264', '266', '280', '291', '294', '297',
  '298', '299', '336', '341', '342', '343', '345', '348', '351', '353', '358', '362', '364', '370', '376', '379', '380', '381', '383', '385', '387', '388']);
export function normPhone(v: unknown): string | null {
  let d = String(v ?? '').replace(/\D/g, '');
  if (d.length < 8) return null;
  if (d.startsWith('00')) d = d.slice(2);   // salida internacional (0054…)
  if (d.startsWith('54') && d.length >= 12) {
    d = d.slice(2);
    if (d.startsWith('9') && (d.length === 11 || d.length === 13)) d = d.slice(1);   // el 9 de los celulares
  }
  d = d.replace(/^0+/, '');   // el 0 de la característica
  if (d.length === 12 && /^(11|[23])/.test(d)) {
    const largo = d.startsWith('11') ? 2 : CARACTERISTICAS_3.has(d.slice(0, 3)) ? 3 : 4;
    if (d.slice(largo, largo + 2) === '15') d = d.slice(0, largo) + d.slice(largo + 2);
  }
  if (d.length === 10 && d.startsWith('15')) d = d.slice(2);   // ninguna característica empieza con 15
  if (d.length < 8) return null;
  return d.slice(-10);
}

// Todos los teléfonos del registro (teléfono, celular, WhatsApp, los de facturación y cualquier otro campo de teléfono),
// normalizados y entre espacios (« 1155551234 3515551234 »), para que el buscador encuentre al cliente por cualquiera.
// Si cambian las reglas se sube TELEFONOS_V y el cron los vuelve a calcular (completarTelefonos).
export const TELEFONOS_V = 1;
const CAMPO_TELEFONO = /phone|tel[eé]fono|celular|whatsapp|movil|móvil/i;
export function telefonosDe(p: Props): string | null {
  const set = new Set<string>();
  for (const [k, v] of Object.entries(p)) {
    if ((typeof v !== 'string' && typeof v !== 'number') || !CAMPO_TELEFONO.test(k)) continue;
    // Un campo puede traer más de un número («11 5555-1234 / 11 4444-5678»): se separa solo si es más largo que uno.
    const s = String(v);
    const partes = s.replace(/\D/g, '').length > 15 ? s.split(/[/,;|]|\s+[-–]\s+|\s+y\s+|\s+o\s+/i) : [s];
    for (const parte of partes) {
      const n = normPhone(parte);
      if (n) set.add(n);
    }
  }
  return set.size ? ` ${[...set].join(' ')} ` : null;
}

// Lo que se busca en los teléfonos cuando en el buscador se escribe un número (6 dígitos o más). Un número completo
// (10 dígitos normalizados) también encuentra los cargados sin característica (sus últimos 8).
export function telefonoBuscado(q: string): { sql: string; binds: string[] } | null {
  const digitos = q.replace(/\D/g, '');
  if (digitos.length < 6) return null;
  const col = "COALESCE(r.telefonos, ' ' || r.phone || ' ')";
  const n = digitos.length >= 8 ? normPhone(digitos) ?? digitos : digitos;
  if (n.length === 10) return { sql: `(${col} LIKE ? OR ${col} LIKE ?)`, binds: [likeContiene(n), `% ${n.slice(-8)} %`] };
  return { sql: `${col} LIKE ?`, binds: [likeContiene(n)] };
}

// Perfil de LinkedIn → "linkedin.com/in/<slug>" (sin protocolo, www, parámetros ni barra final; acentos decodificados).
export function normLinkedin(v: unknown): string | null {
  let s = String(v ?? '').trim();
  if (!s) return null;
  try { s = decodeURIComponent(s); } catch { /* queda como vino */ }
  const m = s.toLowerCase().match(/linkedin\.com\/(in|company)\/([^/?#\s]+)/);
  return m ? `linkedin.com/${m[1]}/${m[2]}` : null;
}

// "Maria Valentina Di Lorenzo" + "Di Lorenzo" → nombre "Maria Valentina", apellido "Di Lorenzo".
export function splitName(first?: unknown, last?: unknown, full?: unknown) {
  let f = String(first ?? '').trim();
  let l = String(last ?? '').trim();
  if (!f && !l && full) {
    const parts = String(full).trim().split(/\s+/);
    f = parts.slice(0, Math.max(1, parts.length - 1)).join(' ');
    l = parts.length > 1 ? parts[parts.length - 1] : '';
  }
  if (l && f.toLowerCase().endsWith(` ${l.toLowerCase()}`)) f = f.slice(0, -(l.length + 1)).trim();
  return { firstname: f || undefined, lastname: l || undefined };
}

export function displayName(type: ObjectType, p: Props): string {
  const s = (k: string) => (p[k] == null ? '' : String(p[k]).trim());
  switch (type) {
    case 'contact':
      return [s('firstname'), s('lastname')].filter(Boolean).join(' ') || s('email') || s('phone') || s('mobilephone') || 'Sin nombre';
    case 'company':
      return s('name') || s('domain') || 'Empresa sin nombre';
    case 'deal':
      return s('dealname') || 'Negocio sin nombre';
    case 'order':
      return s('hs_order_name') || s('pdv_finnegans') || 'Pedido';
  }
}

// Propiedad → expresión SQL (sobre el alias r). Las que no están acá salen del JSON.
const COLUMNS: Record<string, string> = {
  hs_object_id: 'r.id',
  name: 'r.name',
  dealname: 'r.name',
  hs_order_name: 'r.name',
  owner_id: 'r.owner_id',
  pipeline: 'r.pipeline_id',
  dealstage: 'r.stage_id',
  amount: 'r.amount',
  closedate: 'r.close_date',
  createdate: 'r.created_at',
  hs_lastmodifieddate: 'r.updated_at',
  notes_last_updated: 'COALESCE(r.last_activity_at, r.created_at)',
  notes_last_contacted: 'r.last_contacted_at',
  notes_next_activity_date: 'r.next_activity_at',
  hs_v2_date_entered_current_stage: 'r.stage_entered_at',
  source: 'r.source',
};

const COMPUTED_SQL: Record<string, string> = {
  num_associated_deals: "(SELECT COUNT(*) FROM associations a JOIN records d ON d.id = a.to_id AND d.archived = 0 WHERE a.from_id = r.id AND a.to_type = 'deal')",
  num_associated_contacts: "(SELECT COUNT(*) FROM associations a JOIN records d ON d.id = a.to_id AND d.archived = 0 WHERE a.from_id = r.id AND a.to_type = 'contact')",
  total_revenue: `(SELECT COALESCE(SUM(d.amount), 0) FROM associations a JOIN records d ON d.id = a.to_id AND d.archived = 0
    JOIN stages s ON s.id = d.stage_id AND s.is_won = 1 WHERE a.from_id = r.id AND a.to_type = 'deal')`,
};

const NUMERIC = new Set(['number', 'currency']);
const ANTERIORES_SQL = `COALESCE(CAST(json_extract(r.props, '$.${PROP_ANTERIORES}') AS TEXT), '')`;
const ANTERIOR_RECIENTE_SQL = `(SELECT u.name FROM users u WHERE u.id = CAST(substr(${ANTERIORES_SQL}, 1, instr(${ANTERIORES_SQL} || ';', ';') - 1) AS INTEGER))`;

export async function sqlFor(meta: Meta, type: ObjectType, prop: string): Promise<{ expr: string; numeric: boolean }> {
  if (COLUMNS[prop]) return { expr: COLUMNS[prop], numeric: ['amount', 'hs_object_id', 'owner_id'].includes(prop) };
  if (type === 'contact' && prop === 'email') return { expr: 'r.email', numeric: false };
  if (type === 'company' && prop === 'domain') return { expr: 'r.domain', numeric: false };
  if (COMPUTED_SQL[prop]) return { expr: COMPUTED_SQL[prop], numeric: true };
  // «Propietarios anteriores» (propietarios.ts): se ordena por el nombre del más reciente.
  if ((type === 'contact' || type === 'company') && prop === PROP_ANTERIORES) return { expr: ANTERIOR_RECIENTE_SQL, numeric: false };
  // «Proveedor de» es parte de «Relación» desde el 17/12/2026 (migración 0159): una vista guardada que ordena o agrupa por
  // ella sigue andando.
  if (type === 'company' && prop === 'proveedor_de') prop = 'tipo_de_relacion';
  const p = await meta.property(type, prop);
  if (!p) throw new HttpError(400, `La propiedad "${prop}" no existe en ${type}.`);
  const json = `json_extract(r.props, '$."${prop.replace(/"/g, '')}"')`;
  return { expr: NUMERIC.has(p.type) ? `CAST(${json} AS REAL)` : json, numeric: NUMERIC.has(p.type) };
}

export function rowToRecord(row: RecordRow): CrmRecord {
  const props = JSON.parse(row.props) as Props;
  return {
    id: row.id,
    type: row.object_type,
    name: row.name,
    props: {
      ...props,
      hs_object_id: row.id,
      createdate: row.created_at,
      hs_lastmodifieddate: row.updated_at,
      notes_last_updated: row.last_activity_at ?? row.created_at,
      notes_last_contacted: row.last_contacted_at,
      notes_next_activity_date: row.next_activity_at,
      ...(row.object_type === 'deal' ? { hs_v2_date_entered_current_stage: row.stage_entered_at } : {}),
      source: row.source_detail ? `${row.source} · ${row.source_detail}` : row.source,
    },
    created_at: row.created_at,
    updated_at: row.updated_at,
    archived: !!row.archived,
    created_by: row.created_by ?? null,
  };
}

// ---------- Validación ----------

// «PDV 31584», «31584», « 31 584 », «PEDVTASTP - 00031584», «PDV - 31584», «30.867» → 31584 / 30867. Se sacan los espacios (y
// los puntos de miles) y vale el último número. Lo usan el N° de PDV de los negocios y la asociación con su pedido (vinculos.ts).
export function numeroPdv(v: unknown): number | null {
  const t = String(v ?? '').replace(/\s+/g, '').replace(/(\d)\.(?=\d{3}(?!\d))/g, '$1');
  const m = t.match(/(\d{1,8})$/) ?? t.match(/(\d{1,8})/);
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

function coerce(p: Property, raw: unknown): unknown {
  if (raw === null || raw === undefined || raw === '') return null;
  const s = typeof raw === 'string' ? raw.trim() : raw;
  switch (p.type) {
    case 'number':
    case 'currency': {
      const n = typeof s === 'number' ? s : Number(String(s).replace(/[^\d.,-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
      if (!Number.isFinite(n)) throw new HttpError(400, `"${p.label}" tiene que ser un número (llegó "${raw}").`);
      return n;
    }
    case 'bool': {
      const v = String(s).toLowerCase();
      if (['true', 'sí', 'si', '1', 'yes'].includes(v)) return 'true';
      if (['false', 'no', '0'].includes(v)) return 'false';
      throw new HttpError(400, `"${p.label}" es sí/no (llegó "${raw}").`);
    }
    case 'date': {
      const d = new Date(String(s));
      if (Number.isNaN(d.getTime())) throw new HttpError(400, `"${p.label}" no es una fecha válida (llegó "${raw}").`);
      return /^\d{4}-\d{2}-\d{2}$/.test(String(s)) ? String(s) : d.toISOString().slice(0, 10);
    }
    case 'datetime': {
      const d = new Date(typeof s === 'number' ? s : String(s));
      if (Number.isNaN(d.getTime())) throw new HttpError(400, `"${p.label}" no es una fecha válida (llegó "${raw}").`);
      return d.toISOString();
    }
    case 'enum': {
      if (!p.options.length) return String(s);
      const hit = p.options.find((o) => o.value === String(s)) ?? p.options.find((o) => o.label.toLowerCase() === String(s).toLowerCase());
      if (!hit) throw new HttpError(400, `"${p.label}" no acepta "${raw}". Opciones: ${p.options.map((o) => o.value).join(' | ')}`);
      return hit.value;
    }
    case 'multienum': {
      const parts = (Array.isArray(s) ? s : String(s).split(';')).map((x) => String(x).trim()).filter(Boolean);
      const out = parts.map((x) => {
        const hit = p.options.find((o) => o.value === x) ?? p.options.find((o) => o.label.toLowerCase() === x.toLowerCase());
        if (!hit && p.options.length) throw new HttpError(400, `"${p.label}" no acepta "${x}".`);
        return hit ? hit.value : x;
      });
      return out.join(';') || null;
    }
    case 'owner': {
      const n = Number(s);
      if (!Number.isFinite(n)) throw new HttpError(400, `"${p.label}" tiene que ser el id de un usuario.`);
      return n;
    }
    case 'email':
      return String(s).toLowerCase();
    default:
      return String(s);
  }
}

// `system`: lo escribe una sincronización (ClickUp, Finnegans), que sí puede completar las propiedades de solo lectura.
export async function validateProps(meta: Meta, type: ObjectType, input: Props, opts: { strict?: boolean; system?: boolean } = {}) {
  const out: Props = {};
  const ignored: string[] = [];
  for (const [k, v] of Object.entries(input)) {
    const name = k === 'hubspot_owner_id' ? 'owner_id' : k;
    const p = await meta.property(type, name);
    if (!p) {
      if (opts.strict !== false) throw new HttpError(400, `La propiedad "${k}" no existe en ${type}. Usá list_properties para ver las disponibles.`);
      ignored.push(k);
      continue;
    }
    if (p.read_only && !opts.system) continue;
    out[name] = coerce(p, v);
    // El dominio de una empresa se guarda limpio, venga de donde venga (pantalla, importación, Claude): sin «https://», sin
    // «www.» y sin lo que sigue a la barra («https://go.illumin.com/» → «go.illumin.com»).
    if (type === 'company' && name === 'domain' && typeof out[name] === 'string') out[name] = normDomain(out[name]);
    // El N° de PDV de un negocio se guarda solo como número (pedido de Rodrigo del 17/12/2026: «trimea espacios, basate en el
    // número»), venga de la pantalla, la edición en lote, la charla o Claude: « PDV - 30 867 » → «30867». Así el pedido que llega
    // después lo reconoce (vinculos.ts). Si no tiene número, queda vacío.
    if (type === 'deal' && name === 'pdv_finnegans' && out[name] != null) { const n = numeroPdv(out[name]); out[name] = n ? String(n) : null; }
  }
  return { props: out, ignored };
}

// ---------- Escritura ----------

interface Promoted {
  name: string;
  owner_id: number | null;
  email: string | null;
  domain: string | null;
  phone: string | null;
  telefonos: string | null;
  pipeline_id: string | null;
  stage_id: string | null;
  amount: number | null;
  close_date: string | null;
}

function promote(type: ObjectType, p: Props): Promoted {
  const num = (v: unknown) => (v == null || v === '' ? null : Number(v));
  return {
    name: displayName(type, p),
    owner_id: num(p.owner_id),
    email: type === 'contact' ? ((p.email as string) || null) : type === 'order' ? ((p.hs_billing_address_email as string) || null) : null,
    domain: type === 'company' ? normDomain(p.domain || p.website) : type === 'contact' ? emailDomain(p.email) : null,
    phone: normPhone(p.phone || p.mobilephone || p.hs_customer_phone || p.hs_billing_address_phone),
    telefonos: telefonosDe(p),
    pipeline_id: type === 'deal' ? ((p.pipeline as string) || null) : null,
    stage_id: type === 'deal' ? ((p.dealstage as string) || null) : null,
    amount: type === 'deal' ? num(p.amount) : type === 'order' ? num(p.hs_total_price) : null,
    close_date: type === 'deal' ? ((p.closedate as string) || null) : null,
  };
}

async function checkDealStage(meta: Meta, props: Props, current?: Props) {
  const pipelines = await meta.pipelines();
  const pipelineId = (props.pipeline ?? current?.pipeline ?? 'default') as string;
  const pipeline = pipelines.find((p) => p.id === pipelineId || p.label.toLowerCase() === String(pipelineId).toLowerCase());
  if (!pipeline) throw new HttpError(400, `El pipeline "${pipelineId}" no existe. Opciones: ${pipelines.map((p) => `${p.id} (${p.label})`).join(', ')}`);
  props.pipeline = pipeline.id;
  const stageId = (props.dealstage ?? (props.pipeline !== current?.pipeline ? undefined : current?.dealstage)) as string | undefined;
  if (!stageId) {
    props.dealstage = pipeline.stages[0].id;
  } else {
    const st = pipeline.stages.find((s) => s.id === stageId || s.label.toLowerCase() === String(stageId).toLowerCase());
    if (!st) throw new HttpError(400, `La etapa "${stageId}" no es del pipeline ${pipeline.label}. Opciones: ${pipeline.stages.map((s) => `${s.id} (${s.label})`).join(', ')}`);
    props.dealstage = st.id;
  }
}

export async function getRow(db: D1Database, id: number, type?: ObjectType) {
  const row = await db.prepare('SELECT * FROM records WHERE id = ?').bind(id).first<RecordRow>();
  if (!row || (type && row.object_type !== type)) throw new HttpError(404, `No existe el registro ${id}${type ? ` (${type})` : ''}.`);
  return row;
}

const TRACK_ON_CREATE = ['dealstage', 'pipeline', 'owner_id', 'lifecyclestage', 'amount', 'hs_lead_status'];
// A nombre de quién queda un cambio en el historial: quien lo hizo afuera (ctx.actor, por ejemplo el asignado del PDV en
// ClickUp) o, si no, el usuario que lo hizo en el CRM.
const quien = (ctx: Ctx) => (ctx.actor ? ctx.actor.userId : ctx.user.id);
// Y con qué origen: por dónde lo hizo quien lo hizo afuera, si lo dice (el chofer, desde su app); si no, el del cambio.
const origen = (ctx: Ctx) => ctx.actor?.via ?? ctx.source;

// Estado del pedido. A mano, las vendedoras y el backoffice lo mueven en la parte previa a la producción: «Pedido
// confirmado», «$ Pendiente de Anticipo», «Pendiente Boceto Digital» (en Corporate, «Pendiente de boceto u OC») y «Listo
// para producción», en cualquier orden (también para atrás, si se equivocaron). Producción también, desde Pedidos, por si
// la vendedora se cuelga (pedido de Rodrigo del 17/12/2026). De ahí en adelante no se mueve a mano: sale
// de los estados de los productos en Producción (produccionhub.ts, etapaDesdeProduccion; criterio de Rodrigo del
// 17/12/2026, para que no se desfase). Anular o desanular, solo administración. Los administradores y las
// sincronizaciones lo pueden poner en cualquiera. Las dos etapas del medio (pedido de Rodrigo del 10/11/2026) conservan los ids que tenían en HubSpot.
export const ORDER_CONFIRMED = '4b27b500-f031-4927-9811-68a0b525cbae';
export const ORDER_ANTICIPO = '937ea84d-0a4f-4dcf-9028-3f9c2aafbf03';
export const ORDER_BOCETO_DIGITAL = 'aa99e8d0-c1d5-4071-b915-d240bbb1aed9';
export const ORDER_READY = '3725360f-519b-4b18-a593-494d60a29c9f';
export const ORDER_ANULADO = '3c85a297-e9ce-400b-b42e-9f16853d69d6';
export const ORDER_LISTO_ENTREGAR = '1237498996';
export const ORDER_ENTREGADO = '1237498998';
// Antes de producción: de cualquiera de estas, pasar a «Listo para producción» mueve el PDV en ClickUp.
export const ORDER_PREVIAS = [ORDER_CONFIRMED, ORDER_ANTICIPO, ORDER_BOCETO_DIGITAL];
const ORDER_MANUAL = [...ORDER_PREVIAS, ORDER_READY];
// El anticipo se pide solo en Formas Shop y No Estrés (Corporate no trabaja con anticipo).
export const ANTICIPO_UNIDADES = ['FORMAS SHOP', 'NO ESTRÉS'];
function checkOrderStage(ctx: Ctx, opts: { system?: boolean }, from: unknown, to: unknown, unidad: unknown) {
  if (opts.system || ['clickup', 'hubspot'].includes(ctx.source)) return;
  // Vale también para los administradores: es una regla del negocio, no un permiso.
  if (String(to) === ORDER_ANTICIPO && unidad && !ANTICIPO_UNIDADES.includes(String(unidad))) {
    throw new HttpError(400, `«$ Pendiente de Anticipo» es solo para Formas Shop y No Estrés (este pedido es de ${unidad}).`);
  }
  if (ctx.user.role === 'admin') return;
  if (String(to) === ORDER_ANULADO || String(from) === ORDER_ANULADO) throw new HttpError(403, 'Solo administración anula o desanula pedidos.');
  if (ORDER_MANUAL.includes(String(from ?? ORDER_CONFIRMED)) && ORDER_MANUAL.includes(String(to))) return;
  throw new HttpError(403, 'Desde «Listo para producción» el estado del pedido sale de los estados de sus productos: cambialos en Producción y el pedido se acomoda solo. A mano (Ventas, Back office y Producción) se mueve solo antes de producción: «Pedido confirmado», «$ Pendiente de Anticipo» (Shop y No Estrés), «Pendiente Boceto Digital» (en Corporate, «Pendiente de boceto u OC») y «Listo para producción».');
}

export async function createRecord(db: D1Database, ctx: Ctx, type: ObjectType, input: Props, opts: { strict?: boolean; system?: boolean; skipDedupe?: boolean; id?: number; createdAt?: string } = {}) {
  const meta = new Meta(db);
  // Los pedidos vienen de Finnegans (pedidosAMano.ts, 18/12/2026): a mano no se crean —pantalla, API, Claude, clonar ni
  // importar—; los procesos automáticos (traer pedidos, lectura de Finnegans y de ClickUp) entran con `system`.
  if (type === 'order' && !opts.system) await assertCrearPedido(db, ctx);
  const { props } = await validateProps(meta, type, input, opts);
  if (type === 'order' && props.hs_pipeline_stage != null) checkOrderStage(ctx, opts, ORDER_CONFIRMED, props.hs_pipeline_stage, props.unidad_de_negocio);
  // Obligatorias: las del sistema (nombre, pipeline, etapa…) siempre; las que se marcan en Configuración (como el «Canal de
  // contacto» del contacto, migración 0070) solo al cargar a mano —pantalla y Claude—, más abajo: las entradas solas (Gmail,
  // Darwin, LinkedIn, importación, tableros, strict: false) no siempre las traen y no se tienen que cortar.
  const faltan = (await meta.properties(type)).filter((p) => p.required && (props[p.name] == null || props[p.name] === '')
    && !(type === 'deal' && ['pipeline', 'dealstage'].includes(p.name)));
  const delSistema = faltan.find((p) => p.system);
  if (delSistema) throw new HttpError(400, `Falta "${delSistema.label}".`);
  if (type === 'deal') {
    await checkDealStage(meta, props);
    const stage = (await meta.stage(props.dealstage as string))!;
    await checkCreate(meta, ctx, (await meta.pipelineOf(stage.id))!, stage, props);
  }
  if (type === 'company' && !props.domain && props.website) props.domain = normDomain(props.website);
  // Lo que crea una vendedora queda a su nombre también si lo crea con Claude: si no, quedaría sin propietario, a la vista de todas.
  if (props.owner_id == null && (ctx.source === 'crm' || (ctx.source === 'mcp' && (ladoComercial(ctx.user) || esMarketing(ctx.user)))) && ctx.user.role !== 'viewer') props.owner_id = ctx.user.id;
  if (type === 'contact' && props.email && !opts.skipDedupe) {
    const dup = await db.prepare("SELECT r.id, u.name AS duenio FROM records r INDEXED BY records_email LEFT JOIN users u ON u.id = r.owner_id WHERE r.object_type = 'contact' AND r.email = ? AND r.archived = 0 ORDER BY r.updated_at DESC LIMIT 1").bind(props.email).first<{ id: number; duenio: string | null }>();
    if (dup) throw new HttpError(409, `Ya existe un contacto con ${props.email} (id ${dup.id}${dup.duenio ? `, de ${dup.duenio}` : ''}).`);
  }
  if (type === 'company' && props.domain && !opts.skipDedupe) {
    const dup = await db.prepare("SELECT r.id, u.name AS duenio FROM records r LEFT JOIN users u ON u.id = r.owner_id WHERE r.object_type = 'company' AND r.domain = ? AND r.archived = 0").bind(normDomain(props.domain)).first<{ id: number; duenio: string | null }>();
    if (dup) throw new HttpError(409, `Ya existe una empresa con el dominio ${props.domain} (id ${dup.id}${dup.duenio ? `, de ${dup.duenio}` : ''}).`);
  }
  // Después de los duplicados: si el contacto ya existe, se avisa eso y no que falta un dato.
  if (opts.strict !== false && faltan.length) throw new HttpError(400, `Falta ${faltan.map((p) => `"${p.label}"`).join(', ')}.`);
  // Contacto o empresa de Formas (por el mail o el dominio): «Equipo Formas» solo, si no se eligió otro tipo (relacion.ts).
  if ((type === 'contact' || type === 'company') && (props.tipo_de_relacion == null || props.tipo_de_relacion === '')) {
    const auto = await relacionSola(db, type, props);
    if (auto) props.tipo_de_relacion = auto;
  }
  // Beneficios al personal (beneficios.ts): no lleva comercial, venga de donde venga.
  if (type === 'order' && esBeneficio(props.tipo_de_pedido)) delete props.owner_id;
  const c = promote(type, props);
  const ts = opts.createdAt ?? now();
  const row = await db.prepare(
    `INSERT INTO records (id, object_type, name, props, owner_id, email, domain, phone, telefonos, telefonos_v, pipeline_id, stage_id, amount, close_date,
      stage_entered_at, created_at, updated_at, created_by, source, source_detail)
     VALUES (COALESCE(?, (SELECT MAX(COALESCE(MAX(id) + 1, 0), ${NATIVE_ID_START}) FROM records)), ?, ?, ?, ?, ?, ?, ?, ?, ${TELEFONOS_V}, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     RETURNING *`,
  ).bind(opts.id ?? null, type, c.name, JSON.stringify(props), c.owner_id, c.email, c.domain, c.phone, c.telefonos, c.pipeline_id, c.stage_id, c.amount,
    c.close_date, c.stage_id ? ts : null, ts, ts, ctx.user.id, ctx.source, ctx.sourceDetail ?? null).first<RecordRow>();
  const changes = TRACK_ON_CREATE.filter((k) => props[k] != null).map((k) =>
    db.prepare('INSERT INTO changes (record_id, prop, old_value, new_value, changed_at, user_id, source, actor) VALUES (?, ?, NULL, ?, ?, ?, ?, ?)')
      .bind(row!.id, k, String(props[k]), ts, quien(ctx), origen(ctx), ctx.actor?.name ?? null));
  if (changes.length) await db.batch(changes);
  await avisarAsignacion(db, ctx, c.owner_id, { recordId: row!.id });
  if (type === 'deal') await stageAutomation(db, ctx, row!.id, (await meta.stage(c.stage_id!))!, c.owner_id, c.name);
  return row!;
}

export async function updateRecord(db: D1Database, ctx: Ctx, type: ObjectType, id: number, input: Props, opts: { strict?: boolean; system?: boolean } = {}) {
  const meta = new Meta(db);
  const row = await getRow(db, id, type);
  const current = JSON.parse(row.props) as Props;
  const { props } = await validateProps(meta, type, input, opts);
  if (type === 'order' && 'hs_pipeline_stage' in props && props.hs_pipeline_stage !== current.hs_pipeline_stage) {
    checkOrderStage(ctx, opts, current.hs_pipeline_stage, props.hs_pipeline_stage, 'unidad_de_negocio' in props ? props.unidad_de_negocio : current.unidad_de_negocio);
  }
  const next: Props = { ...current, ...props };
  // Beneficios al personal (beneficios.ts): se pone y se saca desde su botón, que guarda cómo estaba, y mientras tanto no lleva comercial.
  if (type === 'order' && (esBeneficio(next.tipo_de_pedido) || esBeneficio(current.tipo_de_pedido))) {
    if (!opts.system && esBeneficio(next.tipo_de_pedido) !== esBeneficio(current.tipo_de_pedido)) {
      throw new HttpError(400, '«Beneficios al personal» se pone y se saca desde el menú «⋯» del pedido (administradores y Back office).');
    }
    if (esBeneficio(next.tipo_de_pedido)) {
      if (!opts.system && props.owner_id != null) throw new HttpError(409, 'Es un pedido de Beneficios al personal: no lleva comercial.');
      next.owner_id = null;
    }
  }
  if (type === 'deal' && ('pipeline' in props || 'dealstage' in props)) {
    const stagePart: Props = { pipeline: props.pipeline ?? current.pipeline, dealstage: props.dealstage };
    await checkDealStage(meta, stagePart, current);
    next.pipeline = stagePart.pipeline;
    next.dealstage = stagePart.dealstage;
    if (next.dealstage !== current.dealstage) {
      const to = (await meta.stage(next.dealstage as string))!;
      const pipeline = (await meta.pipelineOf(to.id))!;
      await checkMove(meta, ctx, pipeline, await meta.stage(current.dealstage as string), to, next);
      if (next.pipeline !== current.pipeline) {
        const { results } = await db.prepare("SELECT to_id FROM associations WHERE from_id = ? AND to_type = 'company'").bind(id).all();
        requireCompany(ctx, pipeline, results.length);
      }
    }
  }
  for (const k of Object.keys(next)) if (next[k] === null) delete next[k];
  if ((type === 'contact' || type === 'company') && ('email' in props || 'domain' in props) && !next.tipo_de_relacion) {
    const auto = await relacionSola(db, type, next);
    if (auto) next.tipo_de_relacion = auto;
  }
  const changed = Object.keys({ ...current, ...next }).filter((k) => String(current[k] ?? '') !== String(next[k] ?? ''));
  if (!changed.length) return row;
  const c = promote(type, next);
  const ts = now();
  const stageMoved = changed.includes('dealstage');
  const stmts = [
    db.prepare(`UPDATE records SET name = ?, props = ?, owner_id = ?, email = ?, domain = ?, phone = ?, telefonos = ?, telefonos_v = ${TELEFONOS_V},
      pipeline_id = ?, stage_id = ?, amount = ?, close_date = ?, stage_entered_at = CASE WHEN ? THEN ? ELSE stage_entered_at END, updated_at = ? WHERE id = ?`)
      .bind(c.name, JSON.stringify(next), c.owner_id, c.email, c.domain, c.phone, c.telefonos, c.pipeline_id, c.stage_id, c.amount, c.close_date,
        stageMoved ? 1 : 0, ts, ts, id),
    ...changed.map((k) => db.prepare('INSERT INTO changes (record_id, prop, old_value, new_value, changed_at, user_id, source, actor) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, k, current[k] == null ? null : String(current[k]), next[k] == null ? null : String(next[k]), ts, quien(ctx), origen(ctx), ctx.actor?.name ?? null)),
  ];
  // Si el negocio pasa a una etapa cerrada sin fecha de cierre, se completa con hoy (igual que HubSpot).
  if (type === 'deal' && stageMoved) {
    const st = await meta.stage(next.dealstage as string);
    if (st?.is_closed && !props.closedate) {
      next.closedate = ts.slice(0, 10);
      stmts[0] = db.prepare(`UPDATE records SET name = ?, props = ?, owner_id = ?, pipeline_id = ?, stage_id = ?, amount = ?, close_date = ?,
        stage_entered_at = ?, updated_at = ? WHERE id = ?`)
        .bind(c.name, JSON.stringify(next), c.owner_id, c.pipeline_id, c.stage_id, c.amount, next.closedate, ts, ts, id);
    }
    if ((ctx.desdeConector || ctx.source === 'mcp') && !ctx.realUser && !ctx.actor && !opts.system &&
        conSteamboat(ctx.user.email) && (c.owner_id == null || c.owner_id === ctx.user.id) &&
        esGanada(st) && !esGanada(await meta.stage(current.dealstage as string))) {
      // Antes del UPDATE en el mismo batch. Dos cierres simultáneos solo encuentran una vez la etapa anterior.
      stmts.unshift(db.prepare(`INSERT INTO festejos_cierres (user_id, record_id, nombre, monto, moneda)
        SELECT ?, id, ?, ?, ? FROM records WHERE id = ? AND stage_id IS ? AND archived = 0`)
        .bind(ctx.user.id, c.name, c.amount, String(next.deal_currency_code ?? 'ARS'), id, row.stage_id));
    }
  }
  // Mover de etapa un negocio o un pedido cuenta como actividad.
  if (stageMoved || changed.includes('hs_pipeline_stage')) stmts.push(tocarActividad(db, id, ts));
  await db.batch(stmts);
  if (changed.includes('owner_id')) await avisarAsignacion(db, ctx, c.owner_id, { recordId: id });
  // Cambió el propietario de un contacto o empresa: quien lo tenía puede pasar a «Propietarios anteriores» (propietarios.ts).
  if (changed.includes('owner_id') && (type === 'contact' || type === 'company')) await recalcularPropietarios(db, [id]);
  // La empresa cambió de tipo de relación: sus contactos lo siguen (relacion.ts).
  if (type === 'company' && changed.includes('tipo_de_relacion')) await propagarRelacion(db, ctx, id, current.tipo_de_relacion, next.tipo_de_relacion);
  // Un solo nombre: el proveedor o impresor de Producción atado a esta empresa se llama como ella (produccion.ts).
  if (type === 'company' && changed.includes('name')) await nombresDeEmpresa(db);
  // La vendedora pasó el pedido a «Listo para producción» (desde «Pedido confirmado», «$ Pendiente de Anticipo» o
  // «Pendiente Boceto Digital»): en ClickUp, el PDV pasa de «ingreso de pedido» a «pdv».
  // Producción sin ClickUp (produccionhub.ts): a cada vendedor del pedido, «artículos completos» cuando todo está listo para
  // entregar y «entrega completada» cuando se entregó entero (lo que mandaba ClickUp; con la réplica prendida, lo sigue
  // mandando ClickUp).
  if (type === 'order' && changed.includes('hs_pipeline_stage') && (next.hs_pipeline_stage === ORDER_LISTO_ENTREGAR || next.hs_pipeline_stage === ORDER_ENTREGADO)
    && !(await replicaClickup(db))) {
    const entregado = next.hs_pipeline_stage === ORDER_ENTREGADO;
    const dia = typeof next.entregado_el === 'string' ? next.entregado_el.slice(0, 10).split('-').reverse().slice(0, 2).join('/') : '';
    await avisarVendedoresPdv(db, id, entregado ? 'pdv_entregado' : 'pdv_completo',
      entregado ? `Se entregó completo${dia ? ` el ${dia}` : ''}.` : 'Todos los artículos están listos para entregar.')
      .catch((e) => console.error('avisos de producción', id, (e as Error).message));
  }
  if (type === 'order' && changed.includes('hs_pipeline_stage') && ORDER_PREVIAS.includes(String(current.hs_pipeline_stage ?? ORDER_CONFIRMED))
    && next.hs_pipeline_stage === ORDER_READY && !opts.system && ['crm', 'mcp', 'api'].includes(ctx.source)) {
    await db.prepare("INSERT INTO clickup_salida (record_id, action, user_id) VALUES (?, 'pasar_a_pdv', ?)").bind(id, ctx.user.id).run();
  }
  // Anulado a mano (pedido de Rodrigo del 20/11/2026): en ClickUp se anulan el PDV y sus artículos no entregados
  // (clickup.ts, anularEnClickup). Desanularlo los vuelve a dejar como estaban; si la anulación todavía no había salido,
  // simplemente no sale.
  if (type === 'order' && changed.includes('hs_pipeline_stage') && !opts.system && ['crm', 'mcp', 'api'].includes(ctx.source)
    && (next.url_clickup || await db.prepare('SELECT 1 FROM produccion WHERE record_id = ? AND es_pdv = 1 LIMIT 1').bind(id).first())
    && (next.hs_pipeline_stage === ORDER_ANULADO) !== (current.hs_pipeline_stage === ORDER_ANULADO)) {
    const anula = next.hs_pipeline_stage === ORDER_ANULADO;
    const pendiente = await db.prepare("SELECT id FROM clickup_salida WHERE record_id = ? AND action = ? AND done_at IS NULL ORDER BY id DESC LIMIT 1")
      .bind(id, anula ? 'desanular' : 'anular').first<{ id: number }>();
    if (pendiente) await db.prepare("UPDATE clickup_salida SET done_at = ?, result = '{\"cancelado\":true}' WHERE id = ?").bind(now(), pendiente.id).run();
    else await db.prepare('INSERT INTO clickup_salida (record_id, action, user_id) VALUES (?, ?, ?)').bind(id, anula ? 'anular' : 'desanular', ctx.user.id).run();
  }
  if (type === 'deal' && stageMoved) {
    const st = (await meta.stage(next.dealstage as string))!;
    await stageAutomation(db, ctx, id, st, c.owner_id, c.name);
    await emitDealEvent(db, st.is_won ? ['deal.stage_changed', 'deal.won'] : ['deal.stage_changed'], id);
    if (st.is_won) await controlAlGanar(db, ctx, id, c.owner_id).catch((e) => console.error('datos para facturar', id, (e as Error).message));
    // El negocio era de un referido: la vendedora le agradece al cliente que lo recomendó (referidos.ts).
    if (st.is_won) await agradecerReferido(db, ctx, id, c.owner_id).catch((e) => console.error('agradecer referido', id, (e as Error).message));
  }
  return getRow(db, id);
}

export async function archiveRecords(db: D1Database, ctx: Ctx, ids: number[]) {
  if (!ids.length) return 0;
  const ts = now();
  await db.batch(ids.flatMap((id) => [
    db.prepare('UPDATE records SET archived = 1, updated_at = ? WHERE id = ?').bind(ts, id),
    db.prepare("INSERT INTO changes (record_id, prop, old_value, new_value, changed_at, user_id, source) VALUES (?, 'archived', 'false', 'true', ?, ?, ?)")
      .bind(id, ts, ctx.user.id, ctx.source),
  ]));
  return ids.length;
}

export async function restoreRecord(db: D1Database, ctx: Ctx, id: number) {
  const ts = now();
  await db.batch([
    db.prepare('UPDATE records SET archived = 0, updated_at = ? WHERE id = ?').bind(ts, id),
    db.prepare("INSERT INTO changes (record_id, prop, old_value, new_value, changed_at, user_id, source) VALUES (?, 'archived', 'true', 'false', ?, ?, ?)")
      .bind(id, ts, ctx.user.id, ctx.source),
  ]);
}

// Las marcas de `de` pasan a `a`. Las que se llaman igual quedan en una sola, con los logos de las dos.
function marcasAEmpresaSql(db: D1Database, de: number, a: number) {
  const par = 'JOIN marcas_cliente q ON q.company_id = ?2 AND q.clave = m.clave WHERE m.company_id = ?1';
  return [
    `UPDATE logos SET principal = 0, marca_id = (SELECT q.id FROM marcas_cliente m JOIN marcas_cliente q ON q.company_id = ?2 AND q.clave = m.clave WHERE m.id = logos.marca_id)
      WHERE marca_id IN (SELECT m.id FROM marcas_cliente m ${par})`,
    `UPDATE OR IGNORE marca_registros SET marca_id = (SELECT q.id FROM marcas_cliente m JOIN marcas_cliente q ON q.company_id = ?2 AND q.clave = m.clave WHERE m.id = marca_registros.marca_id)
      WHERE marca_id IN (SELECT m.id FROM marcas_cliente m ${par})`,
    `DELETE FROM marca_registros WHERE marca_id IN (SELECT m.id FROM marcas_cliente m ${par})`,
    `UPDATE marcas_cliente AS x SET estado = 'activa' WHERE x.company_id = ?2 AND EXISTS (SELECT 1 FROM marcas_cliente m WHERE m.company_id = ?1 AND m.clave = x.clave AND m.estado = 'activa')`,
    `UPDATE marcas_cliente AS x SET (imagen_key, imagen_mime, imagen_at) = (SELECT m.imagen_key, m.imagen_mime, m.imagen_at FROM marcas_cliente m WHERE m.company_id = ?1 AND m.clave = x.clave)
      WHERE x.company_id = ?2 AND x.imagen_key IS NULL AND EXISTS (SELECT 1 FROM marcas_cliente m WHERE m.company_id = ?1 AND m.clave = x.clave AND m.imagen_key IS NOT NULL)`,
    `DELETE FROM marcas_cliente WHERE id IN (SELECT m.id FROM marcas_cliente m ${par})`,
    'UPDATE marcas_cliente SET company_id = ?2 WHERE company_id = ?1',
  ].map((q) => db.prepare(q).bind(de, a));
}

// El campo «marcas» de la empresa, con las activas propias.
export async function escribirMarcas(db: D1Database, ctx: Ctx, companyId: number) {
  const { results } = await db.prepare("SELECT nombre FROM marcas_cliente WHERE company_id = ? AND estado = 'activa' ORDER BY id").bind(companyId).all<{ nombre: string }>();
  await updateRecord(db, ctx, 'company', companyId, { marcas: results.map((x) => x.nombre).join(', ') || null }, { system: true, strict: false });
}

// Los logos de la empresa `de` pasan a `a`. Si `a` ya tiene un principal (en general o en esa marca), sigue siendo ese; si no, queda el que
// traía la otra. Va después de unir las marcas (marcas.ts), que son de cada empresa.
function logosAEmpresaSql(db: D1Database, de: number, a: number) {
  return [
    db.prepare(`UPDATE logos SET principal = 0 WHERE company_id = ?1 AND principal = 1
      AND EXISTS (SELECT 1 FROM logos q WHERE q.company_id = ?2 AND q.marca_id IS logos.marca_id AND q.principal = 1 AND q.archived = 0)`).bind(de, a),
    db.prepare('UPDATE logos SET company_id = ? WHERE company_id = ?').bind(a, de),
  ];
}

// Un pedido tiene una sola facturación abierta. Si los dos tienen una, hay que cerrar la que sobra antes de combinarlos.
async function assertUnaFacturacionAbierta(db: D1Database, a: number, b: number) {
  const { results } = await db.prepare(`SELECT DISTINCT record_id FROM facturaciones WHERE record_id IN (?, ?) AND ${FACTURACION_ABIERTA}`).bind(a, b).all();
  if (results.length > 1) throw new HttpError(409, 'Los dos pedidos tienen una facturación en curso. Cancelá la que sobra en Facturación y volvé a combinarlos.');
}

// Combinar: el registro `loserId` se archiva y todo lo suyo (asociaciones, actividades, propiedades vacías) pasa al primario.
export async function mergeRecords(db: D1Database, ctx: Ctx, type: ObjectType, primaryId: number, loserId: number) {
  if (primaryId === loserId) throw new HttpError(400, 'No se puede combinar un registro consigo mismo.');
  const primary = await getRow(db, primaryId, type);
  const loser = await getRow(db, loserId, type);
  const pp = JSON.parse(primary.props) as Props;
  const lp = JSON.parse(loser.props) as Props;
  const fill: Props = {};
  for (const [k, v] of Object.entries(lp)) if ((pp[k] == null || pp[k] === '') && v != null && v !== '') fill[k] = v;
  // «Propietarios anteriores» se calcula con el historial del que queda (abajo), no se copia del duplicado.
  delete fill[PROP_ANTERIORES];
  if (type === 'contact' && lp.email && pp.email && lp.email !== pp.email) {
    fill.hs_additional_emails = [pp.hs_additional_emails, lp.email].filter(Boolean).join(';');
  }
  // Un pedido con PDV de ClickUp que se combina en uno que no lo tiene (el que vino de HubSpot): la etapa y el detalle de
  // producción son los de ClickUp, no los que tenía el otro (quedaba, por ejemplo, «Entregado» con el artículo en el impresor).
  if (type === 'order' && lp.url_clickup && !pp.url_clickup) {
    for (const k of ['hs_pipeline_stage', 'detalle_produccion', 'entregado_el']) if (lp[k] != null && lp[k] !== '') fill[k] = lp[k];
  }
  if (type === 'order') await assertUnaFacturacionAbierta(db, primaryId, loserId);
  const ts = now();
  await db.batch([
    db.prepare(`INSERT OR IGNORE INTO associations (from_type, from_id, to_type, to_id, label, is_primary, created_at)
      SELECT ?, ?, to_type, to_id, label, 0, created_at FROM associations WHERE from_id = ? AND to_id != ?`).bind(type, primaryId, loserId, primaryId),
    db.prepare(`INSERT OR IGNORE INTO associations (from_type, from_id, to_type, to_id, label, is_primary, created_at)
      SELECT from_type, from_id, ?, ?, label, 0, created_at FROM associations WHERE to_id = ? AND from_id != ?`).bind(type, primaryId, loserId, primaryId),
    db.prepare('DELETE FROM associations WHERE from_id = ? OR to_id = ?').bind(loserId, loserId),
    db.prepare('INSERT OR IGNORE INTO activity_links (activity_id, record_id, object_type) SELECT activity_id, ?, object_type FROM activity_links WHERE record_id = ?').bind(primaryId, loserId),
    db.prepare('DELETE FROM activity_links WHERE record_id = ?').bind(loserId),
    // Todo lo demás que apunta al registro, tabla por tabla (combinar.ts): conversación, producción, entrega, muestras…
    ...pasarSql(type, loserId, primaryId).map((q) => db.prepare(q.sql).bind(...q.binds)),
    // Los logos guardados en la empresa que se va: si no, dejaban de ofrecerse en la que queda y en sus pedidos (21/12/2026).
    ...(type === 'company' ? [...marcasAEmpresaSql(db, loserId, primaryId), ...logosAEmpresaSql(db, loserId, primaryId)] : []),
    // Al combinar contactos solo se puede trasladar un permiso a la misma casilla.
    db.prepare(`UPDATE OR IGNORE mk_estado SET contact_id = ?1 WHERE contact_id = ?2 AND
      (SELECT lower(trim(email)) FROM records WHERE id = ?1) = (SELECT lower(trim(email)) FROM records WHERE id = ?2)`).bind(primaryId, loserId),
    // Los productos (de Finnegans) se vuelven a leer en el registro que queda.
    db.prepare('DELETE FROM line_items WHERE record_id = ?').bind(loserId),
    db.prepare('DELETE FROM line_item_sync WHERE record_id IN (?, ?)').bind(loserId, primaryId),
    db.prepare('UPDATE records SET archived = 1, merged_into = ?, updated_at = ? WHERE id = ?').bind(primaryId, ts, loserId),
    db.prepare("INSERT INTO changes (record_id, prop, old_value, new_value, changed_at, user_id, source) VALUES (?, 'merged', ?, ?, ?, ?, ?)")
      .bind(primaryId, String(loserId), loser.name, ts, ctx.user.id, ctx.source),
  ]);
  if (Object.keys(fill).length) {
    const meta = new Meta(db);
    const known: Props = {};
    for (const [k, v] of Object.entries(fill)) if (await meta.property(type, k)) known[k] = v;
    // `system`: también las de solo lectura (pedido de Finnegans, razón social, CUIT, link de ClickUp…), que el duplicado ya
    // tenía; sin eso, al combinar un pedido de HubSpot con su PDV de Finnegans se perdían y Finnegans no lo reconocía más.
    if (Object.keys(known).length) await updateRecord(db, ctx, type, primaryId, known, { strict: false, system: true });
  }
  if (type === 'company') {
    // Sus opciones de proveedor o impresor ya pasaron: se llaman como la empresa que queda (produccion.ts). Y toma el lugar
    // de la otra en su grupo (grupos.ts).
    await nombresDeEmpresa(db);
    await grupoAEmpresa(db, ctx, loserId, primaryId);
    // Y los negocios que la tenían de cliente final (intermediarios.ts).
    await clienteFinalAEmpresa(db, ctx, loserId, primaryId);
    if (lp.marcas) {
      await escribirMarcas(db, ctx, primaryId);
      await escribirMarcasDe(db, ctx, await deEstasMarcas(db, 'm.company_id = ?', primaryId));
    }
  }
  if (lp.marcas && (type === 'contact' || type === 'deal')) await escribirMarcasDe(db, ctx, [primaryId]);
  await refreshActivityDates(db, [primaryId]);
  if (type === 'contact' || type === 'company') await recalcularPropietarios(db, [primaryId]);
  return getRow(db, primaryId);
}

// ---------- Búsqueda ----------

export interface Filter {
  prop: string;
  op: 'eq' | 'neq' | 'contains' | 'not_contains' | 'in' | 'not_in' | 'gt' | 'gte' | 'lt' | 'lte' | 'between' | 'known' | 'unknown' | 'within_last' | 'within_next' | 'before_days_ago';
  value?: unknown;
  values?: unknown[];
  high?: unknown;
}

export interface SearchParams {
  q?: string;
  filters?: Filter[];
  // Grupos OR de filtros AND (como los filterGroups de HubSpot). Si viene, reemplaza a `filters`.
  groups?: Filter[][];
  associatedWith?: number;
  sort?: string;
  dir?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
  includeArchived?: boolean;
  listado?: boolean;   // empresas: todas, con quién las tiene; las que no son de su perfil, en resumen (alcance.ts)
  porProducto?: boolean;   // pedidos: `q` también busca en los productos de cada uno (pedidosProducto.ts)
}

const ASSOC_PREFIX: Record<string, ObjectType> = { company: 'company', contact: 'contact', deal: 'deal' };

// Condición de una etiqueta (sus pipelines y sus grupos de filtros), sobre el registro `r`.
export async function tagSql(meta: Meta, ctx: Ctx, tag: Tag, binds: unknown[]): Promise<string> {
  const parts: string[] = [];
  if (tag.rule.pipelines?.length) { parts.push('r.pipeline_id IN (SELECT value FROM json_each(?))'); binds.push(JSON.stringify(tag.rule.pipelines)); }
  const groups = (tag.rule.groups ?? []).map((g) => g.filter((f) => f.prop !== '__tag')).filter((g) => g.length) as Filter[][];
  const g = await groupsSql(meta, ctx, tag.object_type as ObjectType, groups, binds);
  if (!g) return '0';
  parts.push(g);
  return `(${parts.join(' AND ')})`;
}

// `entera`: en el listado completo de empresas, la condición de las que ve enteras. Un filtro por un dato que no está en el
// resumen vale solo para esas: si no, filtrando por el saldo se sabría el de una empresa ajena.
const FILTROS_RESUMEN = new Set<string>([...EMPRESA_RESUMEN, '__relacion', '__unidad', 'proveedor_de']);
async function groupsSql(meta: Meta, ctx: Ctx, type: ObjectType, groups: Filter[][], binds: unknown[], entera?: string | null) {
  const ors: string[] = [];
  for (const g of groups) {
    const ands: string[] = [];
    for (const f of g) {
      const cond = await filterSql(meta, ctx, type, f, binds, !!entera);
      ands.push(entera && !FILTROS_RESUMEN.has(f.prop) ? `(${entera} AND ${cond})` : cond);
    }
    if (ands.length) ors.push(`(${ands.join(' AND ')})`);
  }
  return ors.length ? `(${ors.join(' OR ')})` : null;
}

// Evaluar varias etiquetas al recorrer una vez los ids de la página. Cada bit de «marcas»
// corresponde a una regla del grupo, en el orden de presentación. Los valores van por bind.
export async function tagsFor(db: D1Database, ctx: Ctx, type: ObjectType, ids: number[], meta = new Meta(db)) {
  const out = new Map<number, number[]>();
  if (!ids.length) return out;
  const grupos: number[][] = [];
  const stmts: D1PreparedStatement[] = [];
  const lista = JSON.stringify(ids);
  let etiquetas: number[] = [], binds: unknown[] = [], reglas: string[] = [];
  let longitud = 0;
  function cerrarGrupo() {
    if (!reglas.length) return;
    stmts.push(db.prepare(`SELECT r.id, ${reglas.join(' | ')} AS marcas
      FROM records r WHERE r.id IN (SELECT value FROM json_each(?))`).bind(...binds, lista));
    grupos.push(etiquetas);
    etiquetas = []; binds = []; reglas = []; longitud = 0;
  }
  for (const t of await meta.tags(type)) {
    const args: unknown[] = [];
    const cond = await tagSql(meta, ctx, t, args);
    if (cond === '0') continue;
    // D1 admite 100 parámetros (uno para la lista) y 100 KB por sentencia. Dejar margen para UTF-8.
    if (reglas.length >= 16 || binds.length + args.length > 99 || longitud + cond.length > 24_000) cerrarGrupo();
    reglas.push(`CASE WHEN ${cond} THEN ${1 << reglas.length} ELSE 0 END`);
    longitud += cond.length;
    etiquetas.push(t.id);
    binds.push(...args);
  }
  cerrarGrupo();
  if (!stmts.length) return out;
  const res = await db.batch<{ id: number; marcas: number }>(stmts);
  res.forEach(({ results }, i) => {
    for (const { id, marcas } of results) {
      if (!marcas) continue;
      const tags = out.get(id) ?? [];
      grupos[i].forEach((tag, bit) => { if (marcas & (1 << bit)) tags.push(tag); });
      out.set(id, tags);
    }
  });
  return out;
}

// Unidades de negocio (Formas Shop, Corporate, NoEstres): el negocio, por el equipo de su pipeline; el pedido, por la unidad
// que trae ClickUp; la empresa, por la suya (unidadEmpresaSql); el contacto, por la de su empresa; las tareas, por el equipo
// de su propietario (el principal o uno de los extra).
export const UNIDADES: Record<string, { team: number; pedido: string[] }> = {
  shop: { team: 57132078, pedido: ['FORMAS SHOP'] },
  corporate: { team: 58079782, pedido: ['CORPORATE'] },
  noestres: { team: 57393663, pedido: ['NO ESTRÉS', 'NO ESTRES', 'NOESTRES'] },
};

// Con `principal`, solo el equipo principal del usuario (team_id): la unidad de una empresa o un contacto que sale del
// propietario es una sola aunque el propietario esté en varios equipos (pedido de Rodrigo del 15/12/2026).
export function ownersOfUnitsSql(keys: string[], binds: unknown[], col = 'r.owner_id', principal = false) {
  const teams = keys.map((k) => UNIDADES[k].team);
  const ph = teams.map(() => '?').join(', ');
  if (principal) {
    binds.push(...teams);
    return `${col} IN (SELECT u.id FROM users u WHERE u.team_id IN (${ph}))`;
  }
  binds.push(...teams, ...teams);
  return `${col} IN (SELECT u.id FROM users u WHERE u.team_id IN (${ph}) OR EXISTS (SELECT 1 FROM json_each(COALESCE(u.extra_teams, '[]')) j WHERE j.value IN (${ph})))`;
}

function unidadSql(type: ObjectType, keys: string[], binds: unknown[]) {
  if (!keys.length) return '0';
  if (type === 'deal') {
    const teams = keys.map((k) => UNIDADES[k].team);
    binds.push(...teams);
    return `r.pipeline_id IN (SELECT id FROM pipelines WHERE team_id IN (${teams.map(() => '?').join(', ')}))`;
  }
  if (type === 'order') {
    const vals = keys.flatMap((k) => UNIDADES[k].pedido);
    binds.push(...vals);
    return `UPPER(COALESCE(json_extract(r.props, '$.unidad_de_negocio'), '')) IN (${vals.map(() => '?').join(', ')})`;
  }
  if (type === 'company') return `COALESCE(${unidadEmpresaSql(keys, binds, 'r')}, 0)`;
  if (type === 'contact') {
    // La de su empresa principal; sin empresa (o si la empresa no tiene ni unidad ni propietario), la de su propietario.
    const emp = unidadEmpresaSql(keys, binds, 'x');
    const own = ownersOfUnitsSql(keys, binds, 'r.owner_id', true);
    return `COALESCE((SELECT ${emp} FROM records x WHERE x.id = ${EMPRESA_PRINCIPAL_SQL}), ${own}, 0)`;
  }
  return ownersOfUnitsSql(keys, binds);
}

// Unidad de la empresa (pedido de Rodrigo del 16/11/2026), en este orden: la que se carga a mano («Unidades de negocio»,
// unidades_de_negocio, varias separadas por «;»); si no tiene, la de sus compras en Finnegans (unidad_finnegans, la del
// script de clientes); si tampoco, la del equipo principal de su propietario (una sola). Los contactos heredan la de su empresa principal.
// La misma cuenta en SQL (filtro) y en JS (unidadDeEmpresa, para la columna de los contactos).
export const UNIDAD_FINNEGANS: Record<string, string> = { 'formas shop': 'shop', corporate: 'corporate', noestres: 'noestres' };
export const EMPRESA_PRINCIPAL_SQL = `(SELECT a.to_id FROM associations a JOIN records y ON y.id = a.to_id AND y.archived = 0
  WHERE a.from_id = r.id AND a.to_type = 'company' ORDER BY a.is_primary DESC, a.created_at LIMIT 1)`;

// 1 o 0 si la empresa (alias x) es de alguna de esas unidades; NULL si no tiene unidad a mano, ni compras, ni propietario.
function unidadEmpresaSql(keys: string[], binds: unknown[], x: string) {
  const manual = `COALESCE(json_extract(${x}.props, '$.unidades_de_negocio'), '')`;
  const finn = `LOWER(COALESCE(json_extract(${x}.props, '$.unidad_finnegans'), ''))`;
  const todas = Object.keys(UNIDAD_FINNEGANS);
  const quiere = todas.filter((f) => keys.includes(UNIDAD_FINNEGANS[f]));
  binds.push(...keys.map((k) => `%;${k};%`));
  const aMano = keys.map(() => `(';' || ${manual} || ';') LIKE ?`).join(' OR ');
  binds.push(...todas);
  const porCompras = `${finn} IN (${todas.map(() => '?').join(', ')})`;
  binds.push(...quiere);
  const deCompras = quiere.length ? `${finn} IN (${quiere.map(() => '?').join(', ')})` : '0';
  const porDueno = ownersOfUnitsSql(keys, binds, `${x}.owner_id`, true);
  return `(CASE WHEN ${manual} != '' THEN (${aMano}) WHEN ${porCompras} THEN ${deCompras} ELSE ${porDueno} END)`;
}

export type UnidadOrigen = 'manual' | 'compras' | 'propietario';
export interface UnidadCalculada { keys: string[]; origen: UnidadOrigen | null }
// Equipos del propietario que cuentan para la unidad: solo el principal (el primero).
export type EquiposDe = (owner: number | null | undefined) => number[];

// La unidad de una empresa con sus datos; origen null si no tiene de dónde sacarla (sin unidad, compras ni propietario).
export function unidadDeEmpresa(props: Record<string, unknown>, owner: number | null | undefined, equipos: EquiposDe): UnidadCalculada {
  const manual = String(props.unidades_de_negocio ?? '').split(';').map((k) => k.trim()).filter((k) => UNIDADES[k]);
  if (String(props.unidades_de_negocio ?? '').trim()) return { keys: manual, origen: 'manual' };
  const finn = UNIDAD_FINNEGANS[String(props.unidad_finnegans ?? '').trim().toLowerCase()];
  if (finn) return { keys: [finn], origen: 'compras' };
  if (owner == null) return { keys: [], origen: null };
  const principal = equipos(owner)[0];
  return { keys: Object.keys(UNIDADES).filter((k) => UNIDADES[k].team === principal), origen: 'propietario' };
}

// La columna «Unidad de negocio» de los contactos: la de su empresa principal (o la de su propietario si no tiene).
export async function unidadesDeContactos(db: D1Database, rows: Array<{ id: number; props: Record<string, unknown> }>) {
  const out = new Map<number, UnidadCalculada & { empresa: boolean }>();
  if (!rows.length) return out;
  const [emp, users] = await db.batch([
    db.prepare(`SELECT r.id, x.props, x.owner_id FROM records r JOIN records x ON x.id = ${EMPRESA_PRINCIPAL_SQL}
      WHERE r.id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(rows.map((r) => r.id))),
    db.prepare('SELECT id, team_id, extra_teams FROM users'),
  ]);
  const teams = new Map<number, number[]>();
  for (const u of users.results as Array<{ id: number; team_id: number | null; extra_teams: string | null }>) {
    let extra: number[] = [];
    try { extra = JSON.parse(u.extra_teams ?? '[]').map(Number); } catch { /* sin equipos extra */ }
    teams.set(u.id, [u.team_id, ...extra].filter((t): t is number => t != null));
  }
  const equipos: EquiposDe = (o) => (o == null ? [] : teams.get(Number(o)) ?? []);
  const deEmpresa = new Map<number, UnidadCalculada>();
  for (const e of emp.results as Array<{ id: number; props: string; owner_id: number | null }>) {
    let props: Record<string, unknown> = {};
    try { props = JSON.parse(e.props ?? '{}'); } catch { /* sin datos */ }
    deEmpresa.set(e.id, unidadDeEmpresa(props, e.owner_id, equipos));
  }
  for (const r of rows) {
    const e = deEmpresa.get(r.id);
    if (e?.origen) { out.set(r.id, { ...e, empresa: true }); continue; }
    const owner = r.props.owner_id == null || r.props.owner_id === '' ? null : Number(r.props.owner_id);
    const principal = equipos(owner)[0];
    const ks = Object.keys(UNIDADES).filter((k) => UNIDADES[k].team === principal);
    out.set(r.id, { keys: ks, origen: owner == null ? null : 'propietario', empresa: false });
  }
  return out;
}

// Hasta cuántos valores de un filtro «es alguno de» van cada uno en su parámetro.
const LISTA_MAX = 10;

async function filterSql(meta: Meta, ctx: Ctx, type: ObjectType, f: Filter, binds: unknown[], listado = false): Promise<string> {
  // Tipo de relación de contactos y empresas: vacío cuenta como «cliente» (relacion.ts).
  if (f.prop === '__relacion') {
    // Producción y Logística, fuera del listado completo, ven solo proveedores e impresores (buildWhere): el filtro no aplica.
    if (type === 'company' && esOperaciones(ctx.user) && !listado) return '1';
    const want = (f.values ?? String(f.value ?? '').split(';')).map(String).filter((v) => (RELACIONES as readonly string[]).includes(v));
    if (!want.length) return '1';
    // Una empresa puede tener varias relaciones (relacion.ts): entra si tiene alguna de las elegidas.
    const cond = `(${want.map((v) => tieneRelacionSql('r', v as (typeof RELACIONES)[number])).join(' OR ')})`;
    return ['neq', 'not_in'].includes(f.op) ? `NOT ${cond}` : cond;
  }
  // «Proveedor de» es parte de «Relación» desde el 17/12/2026 (migración 0159): las vistas guardadas y el conector que la
  // filtran siguen andando (artículos = Proveedor, impresión = Impresor).
  if (type === 'company' && f.prop === 'proveedor_de') {
    if (f.op === 'known') return esProveedorSql('r');
    if (f.op === 'unknown') return `NOT ${esProveedorSql('r')}`;
    const mapa: Record<string, string> = { articulos: 'proveedor', impresion: 'impresor' };
    const vs = (f.values ?? String(f.value ?? '').split(';')).map((v) => mapa[String(v)] ?? String(v));
    return filterSql(meta, ctx, type, { ...f, prop: 'tipo_de_relacion', values: vs, value: undefined }, binds);
  }
  // «Relación» es de varias opciones («cliente;impresor»): igual, distinto, contiene o está en = tiene alguna de esas.
  if ((type === 'company' || type === 'contact') && f.prop === 'tipo_de_relacion' && ['eq', 'neq', 'in', 'not_in', 'contains', 'not_contains'].includes(f.op)) {
    const want = (f.values ?? String(f.value ?? '').split(';')).map(String).filter((v) => (RELACIONES as readonly string[]).includes(v));
    const no = ['neq', 'not_in', 'not_contains'].includes(f.op);
    if (!want.length) return no ? '1' : '0';
    const cond = `(${want.map((v) => tieneRelacionSql('r', v as (typeof RELACIONES)[number])).join(' OR ')})`;
    return no ? `NOT ${cond}` : cond;
  }
  // «Propietarios anteriores» (pedido de Rodrigo del 17/12/2026): su propio filtro, aparte de «Propietario». Es alguno de =
  // alguno de esos lo tuvo antes; no es ninguno de = ninguno de esos. «Yo» vale como en «Propietario».
  if ((type === 'contact' || type === 'company') && f.prop === PROP_ANTERIORES) {
    if (f.op === 'known') return `${ANTERIORES_SQL} != ''`;
    if (f.op === 'unknown') return `${ANTERIORES_SQL} = ''`;
    const want = (f.values ?? String(f.value ?? '').split(';')).map((v) => (v === 'me' ? ctx.user.id : Number(v))).filter((n) => Number.isInteger(n) && n > 0);
    const no = ['neq', 'not_in', 'not_contains'].includes(f.op);
    if (!want.length) return no ? '1' : '0';
    const cond = `(${want.map((n) => { binds.push(`;${n};`); return `instr(';' || ${ANTERIORES_SQL} || ';', ?) > 0`; }).join(' OR ')})`;
    return no ? `NOT ${cond}` : cond;
  }
  if (f.prop === '__unidad') {
    const want = (f.values ?? String(f.value ?? '').split(';')).map(String).filter((k) => UNIDADES[k]);
    const cond = `(${unidadSql(type, want, binds)})`;
    return ['neq', 'not_in'].includes(f.op) ? `NOT ${cond}` : cond;
  }
  // Por etiqueta: «tiene la etiqueta X» es cumplir su regla.
  if (f.prop === '__tag') {
    const all = await meta.tags(type);
    const want = f.op === 'known' || f.op === 'unknown' ? all.map((t) => String(t.id)) : (f.values ?? String(f.value ?? '').split(';')).map(String);
    const conds: string[] = [];
    for (const t of all.filter((x) => want.includes(String(x.id)))) conds.push(await tagSql(meta, ctx, t, binds));
    const any = conds.length ? `(${conds.join(' OR ')})` : '0';
    return ['neq', 'not_in', 'unknown'].includes(f.op) ? `NOT ${any}` : any;
  }
  // Por un dato del registro asociado («empresa.tipo_de_empresa_cotizacion»): alguno de sus asociados de ese tipo lo cumple.
  const dot = f.prop.indexOf('.');
  if (dot > 0 && ASSOC_PREFIX[f.prop.slice(0, dot)]) {
    const other = ASSOC_PREFIX[f.prop.slice(0, dot)];
    const inner: unknown[] = [];
    const cond = (await filterSql(meta, ctx, other, { ...f, prop: f.prop.slice(dot + 1) }, inner)).replace(/\br\./g, 'x.');
    binds.push(other, ...inner);
    return `EXISTS (SELECT 1 FROM associations ax JOIN records x ON x.id = ax.to_id AND x.archived = 0 WHERE ax.from_id = r.id AND ax.to_type = ? AND ${cond})`;
  }
  const { expr, numeric } = await sqlFor(meta, type, f.prop);
  const val = (v: unknown) => {
    if (v === 'me') return ctx.user.id;
    if (numeric && v !== null && v !== '' && !Number.isNaN(Number(v))) return Number(v);
    return v;
  };
  const day = 86_400_000;
  switch (f.op) {
    case 'eq': binds.push(val(f.value)); return `${expr} = ?`;
    case 'neq': binds.push(val(f.value)); return `(${expr} IS NULL OR ${expr} != ?)`;
    case 'contains': binds.push(likeContiene(f.value)); return `${expr} LIKE ?`;
    case 'not_contains': binds.push(likeContiene(f.value)); return `(${expr} IS NULL OR ${expr} NOT LIKE ?)`;
    case 'in':
    case 'not_in': {
      const raw = f.values ?? String(f.value ?? '').split(';');
      // Propietario: «none» es «Sin asignar» y se puede elegir junto con otros (filtro rápido de varios propietarios).
      const withNull = f.op === 'in' && f.prop === 'owner_id' && raw.includes('none');
      const vs = raw.filter((v) => !(withNull && v === 'none')).map(val);
      const empty = `(${expr} IS NULL OR ${expr} = '')`;
      if (!vs.length) return f.op === 'in' ? (withNull ? empty : '0') : '1';
      // D1 acepta hasta 100 parámetros por consulta: una lista larga va entera en uno solo (guardia del 23/12/2026).
      const larga = vs.length > LISTA_MAX;
      binds.push(...(larga ? [JSON.stringify(vs)] : vs));
      const list = larga ? 'SELECT value FROM json_each(?)' : vs.map(() => '?').join(', ');
      return f.op === 'in' ? (withNull ? `(${expr} IN (${list}) OR ${empty})` : `${expr} IN (${list})`) : `(${expr} IS NULL OR ${expr} NOT IN (${list}))`;
    }
    case 'gt': binds.push(val(f.value)); return `${expr} > ?`;
    case 'gte': binds.push(val(f.value)); return `${expr} >= ?`;
    case 'lt': binds.push(val(f.value)); return `${expr} < ?`;
    case 'lte': binds.push(val(f.value)); return `${expr} <= ?`;
    case 'between': binds.push(val(f.value), val(f.high)); return `${expr} BETWEEN ? AND ?`;
    case 'known': return `(${expr} IS NOT NULL AND ${expr} != '')`;
    case 'unknown': return `(${expr} IS NULL OR ${expr} = '')`;
    case 'within_last': binds.push(new Date(Date.now() - Number(f.value) * day).toISOString(), now()); return `${expr} BETWEEN ? AND ?`;
    case 'within_next': binds.push(now(), new Date(Date.now() + Number(f.value) * day).toISOString()); return `${expr} BETWEEN ? AND ?`;
    case 'before_days_ago': binds.push(new Date(Date.now() - Number(f.value) * day).toISOString()); return `(${expr} IS NULL OR ${expr} < ?)`;
    default: throw new HttpError(400, `Operador desconocido: ${(f as Filter).op}`);
  }
}

// Arma el WHERE de una búsqueda (texto, asociación y filtros Y/O). Lo usan la búsqueda y el tablero.
export async function buildWhere(meta: Meta, ctx: Ctx, type: ObjectType, params: SearchParams) {
  const binds: unknown[] = [type];
  const where = ['r.object_type = ?'];
  let coincide: Map<number, Coincidencia> | null = null;
  if (type === 'deal') {
    const visible = await visiblePipelineIds(meta, ctx.user);
    if (visible) { where.push('r.pipeline_id IN (SELECT value FROM json_each(?))'); binds.push(JSON.stringify(visible)); }
  }
  // Perfiles Ventas y Producción: lo que ve cada uno (alcance.ts).
  // Empresas, listado completo: todas, sin recortar (las ajenas salen en resumen, searchRecords).
  const entera = type === 'company' && params.listado && !params.associatedWith && veListadoEmpresas(ctx.user) ? empresaEnteraSql('r', ctx.user) : null;
  if (restringido(ctx.user) && !entera) where.push(visibleSql('r', ctx.user));
  // Producción y Logística (sin perfil comercial), en Empresas: solo proveedores e impresores (pedido de Rodrigo del
  // 17/12/2026). Vale para la lista, el buscador, los reportes, exportar y el conector. El cliente de un pedido lo siguen
  // viendo desde el pedido.
  if (type === 'company' && esOperaciones(ctx.user) && !entera) where.push(esProveedorSql('r'));
  if (!params.includeArchived) where.push('r.archived = 0');
  if (params.q?.trim()) {
    const q = params.q.trim();
    // `busqueda`: nombre, empresa del contacto y razón social sin tildes (migración 0146), así «jose gomez» encuentra
    // «José Gómez» y una empresa aparece por su razón social de Finnegans. El nombre y la empresa también van tal cual
    // para los registros que el cron todavía no completó (completarBusqueda).
    const parts = ['r.busqueda LIKE ?', 'r.name LIKE ?', 'r.email LIKE ?', 'r.domain LIKE ?', "json_extract(r.props, '$.company') LIKE ?"];
    binds.push(likeContiene(sinTildes(q)), likeContiene(q), likeContiene(q), likeContiene(q), likeContiene(q));
    const tel = telefonoBuscado(q);
    if (tel) { parts.push(tel.sql); binds.push(...tel.binds); }
    if (/^\d+$/.test(q)) { parts.push('r.id = ?'); binds.push(Number(q)); }
    // Empresas: por CUIT, con o sin guiones (para saber de quién es la que se contacta).
    const cuit = type === 'company' ? q.replace(/[\s.-]/g, '') : '';
    if (/^\d{7,11}$/.test(cuit)) { parts.push("replace(COALESCE(json_extract(r.props, '$.cuit'), ''), '-', '') LIKE ?"); binds.push(likeContiene(cuit)); }
    // Pedidos: también por el número de PDV («31644» o «PDV 31644»), aunque no esté en el nombre (los que vienen de
    // HubSpot se llaman como el negocio).
    const pdv = type === 'order' ? q.match(/^(?:pdv\s*)?(\d{3,})$/i)?.[1] : null;
    if (pdv) { parts.push("CAST(json_extract(r.props, '$.pdv_finnegans') AS TEXT) LIKE ?"); binds.push(likeContiene(pdv)); }
    // Y por lo que llevan, si quien busca lo pide: los ids ya resueltos, en un solo parámetro.
    if (type === 'order' && params.porProducto) coincide = await pedidosConProducto(meta.db, q);
    if (coincide?.size) { parts.push('r.id IN (SELECT value FROM json_each(?))'); binds.push(JSON.stringify([...coincide.keys()])); }
    where.push(`(${parts.join(' OR ')})`);
  }
  if (params.associatedWith) {
    where.push('r.id IN (SELECT to_id FROM associations WHERE from_id = ?)');
    binds.push(params.associatedWith);
  }
  const groups = params.groups?.length ? params.groups : params.filters?.length ? [params.filters] : [];
  const g = await groupsSql(meta, ctx, type, groups, binds, entera);
  if (g) where.push(g);
  return { whereSql: where.join(' AND '), binds, coincide, entera };
}

// Qué producto hizo aparecer a cada pedido, para mostrarlo en la lista, la tarjeta y el conector.
export const conCoincidencia = <T extends { id: number }>(r: T, coincide: Map<number, Coincidencia> | null): T & { coincide?: Coincidencia } => {
  const c = coincide?.get(r.id);
  return c ? { ...r, coincide: c } : r;
};

// Una empresa que no es de su perfil, en el listado completo: solo el resumen y de quién es.
export function resumenDeEmpresa(r: RecordRow): CrmRecord & { ajeno: true } {
  const rec = rowToRecord(r);
  return { ...rec, props: Object.fromEntries(EMPRESA_RESUMEN.filter((k) => rec.props[k] != null).map((k) => [k, rec.props[k]])) as CrmRecord['props'], ajeno: true };
}

export async function searchRecords(db: D1Database, ctx: Ctx, type: ObjectType, params: SearchParams & { noCount?: boolean }, meta = new Meta(db)) {
  // Solo Logística: buscar un pedido puntual sí, la lista no (alcance.ts, soloLogistica). Vale para la API y para Claude.
  if (type === 'order') assertBuscarPedidos(ctx.user, params);
  const { whereSql, binds, coincide, entera } = await buildWhere(meta, ctx, type, params);
  const fila = (r: RecordRow & { entera?: number }): CrmRecord & { ajeno?: true; coincide?: Coincidencia } => {
    if (entera && !r.entera) return resumenDeEmpresa(r);
    return conCoincidencia(rowToRecord(r), coincide);
  };
  const sortProp = params.sort || 'hs_lastmodifieddate';
  const sortBase = (await sqlFor(meta, type, sortProp)).expr;
  // Ordenar por un dato que no está en el resumen: las ajenas van al final, sin decir cuánto tienen.
  const sortExpr = entera && !FILTROS_RESUMEN.has(sortProp) ? `CASE WHEN ${entera} THEN ${sortBase} END` : sortBase;
  const dir = params.dir === 'asc' ? 'ASC' : 'DESC';
  const limit = Math.min(Math.max(Number(params.limit) || 50, 1), 500);
  const offset = Math.max(Number(params.offset) || 0, 0);
  const listSql = db.prepare(`SELECT r.*${entera ? `, ${entera} AS entera` : ''} FROM records r WHERE ${whereSql} ORDER BY ${sortExpr} IS NULL, ${sortExpr} ${dir}, r.id DESC LIMIT ${limit} OFFSET ${offset}`).bind(...binds);
  if (params.noCount) {
    const { results } = await listSql.all<RecordRow>();
    return { results: results.map(fila), total: results.length, offset, limit };
  }
  const [list, count] = await db.batch([listSql, db.prepare(`SELECT COUNT(*) AS n FROM records r WHERE ${whereSql}`).bind(...binds)]);
  const rows = list.results as unknown as RecordRow[];
  return { results: rows.map(fila), total: (count.results[0] as { n: number }).n, offset, limit };
}

// ---------- Fechas de actividad (Última actividad / Último contacto / Próxima actividad) ----------

// «Última actividad» (pedido de Rodrigo del 16/11/2026): lo último que pasó con el registro, nunca vacía, porque cargarlo
// ya es actividad. Cuenta el alta, las notas, mails, llamadas, reuniones y WhatsApp, las tareas completadas, los mensajes
// de la conversación, los cambios de etapa (de negocios y pedidos) y los bocetos y logos que se suben. Va sobre la fila
// de `records` que se actualiza; `ts` es el parámetro con la hora de ahora (las reuniones por venir no cuentan).
// INDEXED BY activities_fechas (migración 0129): las fechas salen del índice sin leer el cuerpo de cada mail; sin él, una
// empresa con miles de mails frenaba la base varios segundos (07/12/2026).
export const ultimaActividadSql = (ts: string) => `MAX(records.created_at, COALESCE(records.stage_entered_at, ''),
    COALESCE((SELECT MAX(CASE WHEN a.type = 'task' THEN a.completed_at ELSE a.occurred_at END) FROM activities a INDEXED BY activities_fechas JOIN activity_links l ON l.activity_id = a.id
      WHERE l.record_id = records.id AND a.archived = 0 AND (a.type != 'task' OR a.status = 'COMPLETED') AND a.occurred_at <= ${ts}), ''),
    COALESCE((SELECT MAX(m.created_at) FROM mensajes m WHERE m.record_id = records.id AND m.borrado_at IS NULL AND m.interno = 0), ''),
    COALESCE((SELECT MAX(c.changed_at) FROM changes c WHERE c.record_id = records.id AND c.prop IN ('dealstage', 'hs_pipeline_stage')), ''),
    COALESCE((SELECT MAX(b.created_at) FROM bocetos b WHERE b.record_id = records.id), ''),
    COALESCE((SELECT MAX(g.created_at) FROM logos g WHERE g.company_id = records.id), ''),
    COALESCE((SELECT MAX(g.created_at) FROM logos g WHERE g.record_id = records.id), ''))`;

// Algo que cuenta como actividad acaba de pasar (cambio de etapa, boceto, logo): la «Última actividad» pasa a ser ahora.
export const tocarActividad = (db: D1Database, recordId: number, ts = now()) =>
  db.prepare("UPDATE records SET last_activity_at = MAX(COALESCE(last_activity_at, ''), ?) WHERE id = ?").bind(ts, recordId);

export async function refreshActivityDates(db: D1Database, recordIds: number[]) {
  const ids = [...new Set(recordIds)].filter(Boolean);
  if (!ids.length) return;
  const ts = now();
  const stmts = ids.map((id) => db.prepare(`UPDATE records SET
    last_activity_at = ${ultimaActividadSql('?2')},
    last_contacted_at = (SELECT MAX(a.occurred_at) FROM activities a INDEXED BY activities_fechas JOIN activity_links l ON l.activity_id = a.id
      WHERE l.record_id = ?1 AND a.archived = 0 AND a.type IN ('email', 'call', 'meeting', 'whatsapp') AND a.occurred_at <= ?2
      AND (a.type != 'email' OR a.direction = 'out')),
    next_activity_at = (SELECT MIN(COALESCE(a.due_at, a.occurred_at)) FROM activities a INDEXED BY activities_fechas JOIN activity_links l ON l.activity_id = a.id
      WHERE l.record_id = ?1 AND a.archived = 0 AND ((a.type = 'task' AND a.status != 'COMPLETED') OR (a.type = 'meeting' AND a.occurred_at > ?2)))
    WHERE id = ?1`).bind(id, ts));
  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
}

// Texto del buscador como queda en `busqueda`: minúsculas y sin tildes («Peñaló» → «penalo»).
export const sinTildes = (q: string) => q.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// En el cron: los registros que todavía no tienen `busqueda` (los que estaban antes de la migración 0146), de a tandas.
// Tocar el nombre dispara el trigger que la calcula; no cambia nada más (ni updated_at). Cuando no queda ninguno es una
// consulta por un índice vacío.
export async function completarBusqueda(db: D1Database, max = 1000) {
  const r = await db.prepare('UPDATE records SET name = name WHERE id IN (SELECT id FROM records WHERE busqueda IS NULL LIMIT ?)').bind(max).run();
  return r.meta.changes ?? 0;
}

// En el cron: los contactos y empresas con los teléfonos calculados con otra versión de las reglas (o nunca: los que ya
// estaban, los que llegan de la carga de HubSpot), de a tandas. Recalcula también `phone` (el principal), que con las
// reglas nuevas puede cambiar (los cargados con 0 y 15). Cuando no queda ninguno es una consulta que no devuelve nada.
export async function completarTelefonos(db: D1Database, max = 1000) {
  const { results } = await db.prepare(`SELECT id, props, updated_at FROM records INDEXED BY records_telefonos_v WHERE telefonos_v < ? AND object_type IN ('contact', 'company', 'order') LIMIT ?`)
    .bind(TELEFONOS_V, max).all<{ id: number; props: string; updated_at: string }>();
  if (!results.length) return 0;
  const stmts = results.map((r) => {
    let p: Props = {};
    try { p = JSON.parse(r.props) as Props; } catch { /* queda sin teléfonos */ }
    // Si alguien editó el registro mientras se preparaba esta tanda, no pisar su cálculo nuevo.
    return db.prepare('UPDATE records SET phone = ?, telefonos = ?, telefonos_v = ? WHERE id = ? AND telefonos_v < ? AND updated_at = ?')
      .bind(normPhone(p.phone || p.mobilephone || p.hs_customer_phone || p.hs_billing_address_phone), telefonosDe(p), TELEFONOS_V, r.id, TELEFONOS_V, r.updated_at);
  });
  for (let i = 0; i < stmts.length; i += 100) await db.batch(stmts.slice(i, i + 100));
  return results.length;
}
