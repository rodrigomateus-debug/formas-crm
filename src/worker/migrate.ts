import { Hono } from 'hono';
import type { Ctx, Env, ObjectType, User } from './env';
import { HttpError, now } from './env';
import { requireRole } from './auth';
import { Meta, type Property } from './meta';
import { displayName, emailDomain, mergeRecords, normDomain, normPhone, splitName, ultimaActividadSql, updateRecord, NATIVE_ID_START, type Props } from './records';
import { ORDER_STAGE_ALIAS } from './seed';
import { encolar } from './propietarios';
import { destinosDe } from './combinados';
import { soloHubIds } from './soloHub';

// Carga masiva desde HubSpot (la usa scripts/migrate-hubspot.mjs). Conserva los ids de HubSpot en registros,
// actividades y (si el usuario no existía) propietarios, así los links y los tableros siguen valiendo.
// Es repetible: un registro que ya se editó en el CRM (updated_at más nuevo) no se pisa.

type App = { Bindings: Env; Variables: { ctx: Ctx } };
export const migrate = new Hono<App>();

migrate.use('*', async (c, next) => { requireRole(c.get('ctx'), 'admin'); await next(); });

const HS_TYPES: Record<string, ObjectType> = { contacts: 'contact', companies: 'company', deals: 'deal', orders: 'order' };
const PROP_TYPE: Record<string, string> = { number: 'number', date: 'date', datetime: 'datetime', bool: 'bool', booleancheckbox: 'bool' };

async function ownerIds(db: D1Database) {
  const { results } = await db.prepare('SELECT id, hs_owner_id FROM users WHERE hs_owner_id IS NOT NULL').all<{ id: number; hs_owner_id: string }>();
  return new Map(results.map((u) => [u.hs_owner_id, u.id]));
}

// Valor de HubSpot → valor del CRM según el tipo de la propiedad. Lo que no encaja se guarda como texto.
function convert(p: Property | undefined, v: unknown, owners: Map<string, number>): unknown {
  if (v == null || v === '') return null;
  const s = String(v);
  if (!p) return s;
  switch (p.type) {
    case 'owner': return owners.get(s) ?? null;
    case 'number': case 'currency': { const n = Number(s); return Number.isFinite(n) ? n : s; }
    case 'date': return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : /^\d{12,}$/.test(s) ? new Date(Number(s)).toISOString().slice(0, 10) : s;
    case 'datetime': return /^\d{12,}$/.test(s) ? new Date(Number(s)).toISOString() : s;
    default: return s;
  }
}

// Desplegables cuyas opciones son las del CRM: la sincronización con HubSpot no les suma las suyas.
const LISTAS_PROPIAS = new Set(['order:hs_pipeline_stage', 'deal:motivo_de_cierre_perdido']);

// Propiedades que llena el CRM (Finnegans, ClickUp, sus reglas): HubSpot no las pisa aunque también las tenga.
const CRM_PROPIAS = new Set([
  'company:cada_cuanto_compra', 'company:cantidad_de_compras', 'company:compra_12m_usd', 'company:compra_historica_usd', 'company:pedidos_12m', 'company:mejor_ano_usd', 'company:por_recuperar_usd', 'company:estado_cliente',
  'company:fecha_primera_compra', 'company:fecha_ultima_compra', 'company:saldo_pendiente', 'company:saldo_vencido', 'company:ticket_promedio_usd',
  'company:tipo_de_relacion', 'company:unidad_finnegans', 'company:unidades_de_negocio', 'company:vendedora_finnegans', 'company:proveedor_de',
  'contact:tipo_de_relacion', 'deal:monto_a_mano',
]);

// Lo que manda ClickUp en un pedido (ver clickup.ts): en un pedido migrado vale más que lo que traía HubSpot.
const CLICKUP_PROPS = ['hs_pipeline_stage', 'unidad_de_negocio', 'cliente_clickup', 'pedido_finnegans', 'url_clickup', 'detalle_produccion', 'entregado_el', 'factura_numero'];
const clickupOrders: Array<{ id: number; pdv: string }> = [];
// Contactos y empresas que el CRM ya creó solo (Gmail, Darwin, formularios) antes de migrar: se combinan en el de HubSpot.
// Lo que ya puede estar en el CRM creado por otra vía (Gmail, Darwin): contacto por mail o teléfono, empresa por dominio y
// negocio por el link a la conversación de Darwin.
const sameKey: Array<{ id: number; type: 'contact' | 'company' | 'deal'; by: 'email' | 'phone' | 'domain' | 'darwin'; key: string }> = [];

// Propiedades que el CRM ya conoce: el script trae de HubSpot solo esas. Va acá y no en /api/meta porque /api pide el
// login de Cloudflare Access y el script entra por /hooks/migrate.
migrate.get('/properties', async (c) => {
  const props = await new Meta(c.env.DB).properties();
  return c.json({ properties: props.map((p) => ({ object_type: p.object_type, name: p.name })) });
});

migrate.post('/', async (c) => {
  const db = c.env.DB;
  const body = await c.req.json<{ kind: string; items?: any[]; offset?: number; limit?: number; force?: boolean; replace?: Array<number | string>; replace_links?: boolean; ids?: Array<number | string>; owner_hs?: string }>();
  const items = body.items ?? [];
  const stmts: D1PreparedStatement[] = [];
  const meta = new Meta(db);
  // Quienes ya trabajan solo en el Hub (soloHub.ts): nada de lo que traiga HubSpot toca lo suyo.
  const soloHub = await soloHubIds(db);
  const soloHubJ = JSON.stringify([...soloHub]);
  let salteados = 0;

  switch (body.kind) {
    case 'users': {
      for (const u of items) {
        const extra = JSON.stringify((u.team_hs_ids ?? []).filter((t: unknown) => String(t) !== String(u.team_hs_id ?? '')).map(Number));
        const hs = String(u.hs_owner_id);
        // Quien ya está ligado a ese propietario de HubSpot conserva su usuario aunque en HubSpot tenga otro mail
        // (ej. entra con el de formas.ar y en HubSpot figura el de formaspublicitarias.com): no se crea otro.
        // Uno eliminado en el CRM sigue eliminado: no se lo reactiva ni se lo vuelve a crear.
        stmts.push(db.prepare(`UPDATE users SET team_id = COALESCE(team_id, (SELECT id FROM teams WHERE hs_id = ?)),
            extra_teams = CASE WHEN extra_teams = '[]' THEN (SELECT json_group_array(id) FROM teams WHERE id IN (SELECT value FROM json_each(?))) ELSE extra_teams END,
            active = CASE WHEN role = 'admin' THEN active ELSE ? END
          WHERE hs_owner_id = ? AND deleted_at IS NULL`).bind(u.team_hs_id ?? null, extra, u.active ? 1 : 0, hs));
        stmts.push(db.prepare(`INSERT INTO users (id, email, name, role, team_id, extra_teams, active, hs_owner_id)
          SELECT ?, ?, ?, 'member', (SELECT id FROM teams WHERE hs_id = ?), (SELECT json_group_array(id) FROM teams WHERE id IN (SELECT value FROM json_each(?))), ?, ?
          WHERE NOT EXISTS (SELECT 1 FROM users WHERE hs_owner_id = ?)
          ON CONFLICT (email) DO UPDATE SET hs_owner_id = excluded.hs_owner_id, team_id = COALESCE(users.team_id, excluded.team_id),
            extra_teams = CASE WHEN users.extra_teams = '[]' THEN excluded.extra_teams ELSE users.extra_teams END,
            active = CASE WHEN users.role = 'admin' OR users.deleted_at IS NOT NULL THEN users.active ELSE excluded.active END`)
          .bind(Number(u.hs_owner_id), String(u.email).toLowerCase(), u.name || u.email, u.team_hs_id ?? null, extra, u.active ? 1 : 0, hs, hs));
      }
      break;
    }
    case 'pipelines': {
      for (const p of items) {
        stmts.push(db.prepare("INSERT OR IGNORE INTO pipelines (id, object_type, label, display_order) VALUES (?, 'deal', ?, ?)").bind(p.id, p.label, p.display_order ?? 99));
        for (const s of p.stages ?? []) {
          stmts.push(db.prepare('INSERT OR IGNORE INTO stages (id, pipeline_id, label, display_order, probability, is_closed, is_won) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .bind(s.id, p.id, s.label, s.display_order ?? 0, Number(s.probability ?? 0), s.is_closed ? 1 : 0, s.is_won ? 1 : 0));
        }
      }
      break;
    }
    case 'properties': {
      // Crea las propiedades custom que falten y suma opciones nuevas a los desplegables existentes.
      const existing = await meta.properties();
      for (const p of items) {
        const type = HS_TYPES[p.object_type] ?? p.object_type;
        const name = p.name === 'hubspot_owner_id' ? 'owner_id' : p.name;
        const cur = existing.find((x) => x.object_type === type && x.name === name);
        const options = (p.options ?? []).map((o: { value: string; label: string }) => ({ value: o.value, label: o.label }));
        if (cur) {
          // Listas que se definen en el CRM y no se suman las de HubSpot: el estado del pedido (sus estados generales; los de
          // HubSpot se traducen en ORDER_STAGE_ALIAS) y el motivo de cierre perdido (solo los 7 motivos que eligió Rodrigo
          // el 10/11/2026, migración 0035).
          if (LISTAS_PROPIAS.has(`${type}:${name}`)) continue;
          if (['enum', 'multienum'].includes(cur.type) && options.length) {
            const merged = [...cur.options, ...options.filter((o: { value: string }) => !cur.options.some((x) => x.value === o.value))];
            if (merged.length !== cur.options.length) {
              stmts.push(db.prepare('UPDATE properties SET options = ? WHERE object_type = ? AND name = ?').bind(JSON.stringify(merged), type, name));
            }
          }
          continue;
        }
        const t = p.type === 'enumeration' ? (p.fieldType === 'checkbox' ? 'multienum' : p.fieldType === 'booleancheckbox' ? 'bool' : 'enum')
          : PROP_TYPE[p.type] ?? (p.fieldType === 'textarea' ? 'text' : 'string');
        stmts.push(db.prepare(`INSERT OR IGNORE INTO properties (object_type, name, label, type, options, group_name, description, display_order)
          VALUES (?, ?, ?, ?, ?, 'Traídas de HubSpot', ?, 500)`).bind(type, name, p.label, t, JSON.stringify(options), p.description ?? ''));
      }
      break;
    }
    case 'records': {
      const owners = await ownerIds(db);
      clickupOrders.length = 0;
      sameKey.length = 0;
      // Lo que ya está en el CRM: las propiedades de HubSpot se aplican encima (no se reemplaza el JSON entero), así no se
      // pierde lo que es solo del CRM (tipo de relación, compras de Finnegans, lo de ClickUp…).
      const prev = new Map<number, Props>();
      const prevOwner = new Map<number, number | null>();
      const sacados = new Set<number>();
      const ids = items.map((r) => Number(r.hs_id));
      if (ids.length) {
        const { results } = await db.prepare(`SELECT id, props, owner_id, (merged_into IS NOT NULL OR (archived = 1 AND COALESCE((SELECT c.source FROM changes c
            WHERE c.record_id = records.id AND c.prop = 'archived' ORDER BY c.changed_at DESC, c.id DESC LIMIT 1), 'hubspot') != 'hubspot')) AS sacado
          FROM records WHERE id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids)).all<{ id: number; props: string; owner_id: number | null; sacado: number }>();
        // Lo que se borró o se combinó en el Hub no vuelve con la carga (23/12/2026): si no, un pedido borrado reaparecía, y el
        // que quedó de una combinación se combinaba con el archivado y desaparecía de la lista.
        for (const row of results) if (row.sacado) sacados.add(row.id);
        for (const row of results) { prev.set(row.id, JSON.parse(row.props || '{}')); prevOwner.set(row.id, row.owner_id); }
      }
      const guard = body.force ? '' : 'WHERE records.updated_at <= excluded.updated_at';
      for (const r of items) {
        if (sacados.has(Number(r.hs_id))) { salteados++; continue; }
        const type = HS_TYPES[r.type] ?? r.type as ObjectType;
        const defs = await meta.properties(type);
        const props: Props = {};
        const vaciadas: string[] = [];
        for (const [k, raw] of Object.entries(r.props ?? {})) {
          const name = k === 'hubspot_owner_id' ? 'owner_id' : k;
          const def = defs.find((d) => d.name === name);
          if (!def || def.read_only || CRM_PROPIAS.has(`${type}:${name}`)) continue;
          const v = convert(def, raw, owners);
          if (v != null) props[name] = v;
          else vaciadas.push(name);
        }
        // De alguien que trabaja solo en el Hub (en el Hub o según HubSpot): no se crea ni se pisa. Lo que hace en el Hub manda.
        const ownerHub = prevOwner.get(Number(r.hs_id));
        if ((ownerHub != null && soloHub.has(ownerHub)) || (props.owner_id != null && soloHub.has(Number(props.owner_id)))) { salteados++; continue; }
        if (type === 'contact' && props.firstname && props.lastname) Object.assign(props, splitName(props.firstname, props.lastname));
        if (type === 'order' && props.hs_pipeline_stage) props.hs_pipeline_stage = ORDER_STAGE_ALIAS[String(props.hs_pipeline_stage)] ?? props.hs_pipeline_stage;
        if (type === 'order' && props.pdv_finnegans) clickupOrders.push({ id: Number(r.hs_id), pdv: String(props.pdv_finnegans).replace(/\D/g, '') });
        // El workflow de Darwin inventaba mails (incompleto<teléfono>@gmail.com) para no duplicar: acá el contacto se busca por teléfono.
        if (type === 'contact' && /^incompleto[^@]*@gmail\.com$/i.test(String(props.email ?? ''))) delete props.email;
        const id = Number(r.hs_id);
        // Encima de lo que ya tenía: lo que se vació en HubSpot se vacía (salvo en pedidos, que completan ClickUp y
        // Finnegans) y lo que manda ClickUp en un pedido no lo pisa HubSpot.
        const antes = prev.get(id);
        if (antes) {
          const merged: Props = { ...antes, ...props };
          if (type !== 'order') for (const k of vaciadas) delete merged[k];
          if (type === 'order') for (const k of CLICKUP_PROPS) if (antes[k] != null && antes[k] !== '') merged[k] = antes[k];
          for (const k of Object.keys(props)) delete props[k];
          Object.assign(props, merged);
        }
        // Contacto o empresa que HubSpot pasó a otro propietario: queda en el historial (antes se pisaba sin rastro) y quien lo
        // tenía puede entrar en «Propietarios anteriores» (propietarios.ts; el cron lo recalcula). Con la misma condición que
        // la actualización de abajo, así no se anota un cambio que no se aplica.
        if (antes && (type === 'contact' || type === 'company') && String(antes.owner_id ?? '') !== String(props.owner_id ?? '')) {
          const at = r.updated_at ?? r.created_at ?? now();
          stmts.push(db.prepare(`INSERT INTO changes (record_id, prop, old_value, new_value, changed_at, source)
            SELECT id, 'owner_id', CAST(owner_id AS TEXT), ?, ?, 'hubspot' FROM records WHERE id = ? AND owner_id IS NOT ? ${body.force ? '' : 'AND updated_at <= ?'}`)
            .bind(props.owner_id == null ? null : String(props.owner_id), at, id, (props.owner_id as number) ?? null, ...(body.force ? [] : [at])));
          stmts.push(encolar(db, id));
        }
        if (!r.archived && type === 'contact' && props.email) sameKey.push({ id, type, by: 'email', key: String(props.email).trim().toLowerCase() });
        const tel = type === 'contact' ? normPhone(props.phone || props.mobilephone) : null;
        if (!r.archived && tel) sameKey.push({ id, type: 'contact', by: 'phone', key: tel });
        if (!r.archived && type === 'company' && normDomain(props.domain || props.website)) sameKey.push({ id, type, by: 'domain', key: normDomain(props.domain || props.website)! });
        // Mientras convivan los dos workflows de Darwin (HubSpot y CRM), el mismo cliente entra por los dos.
        if (!r.archived && type === 'deal' && props.link_a_darwin) sameKey.push({ id, type, by: 'darwin', key: String(props.link_a_darwin).trim() });
        const created = r.created_at ?? now();
        const updated = r.updated_at ?? created;
        const stageEntered = r.stage_entered_at ?? null;
        stmts.push(db.prepare(`INSERT INTO records (id, object_type, name, props, owner_id, email, domain, phone, pipeline_id, stage_id, amount, close_date,
            stage_entered_at, created_at, updated_at, source, source_detail, hs_id, archived)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'hubspot', ?, ?, ?)
          ON CONFLICT (id) DO UPDATE SET name = excluded.name, props = excluded.props, owner_id = excluded.owner_id, email = excluded.email,
            domain = excluded.domain, phone = excluded.phone, telefonos_v = CASE WHEN excluded.object_type = 'deal' THEN records.telefonos_v ELSE 0 END, pipeline_id = excluded.pipeline_id, stage_id = excluded.stage_id, amount = excluded.amount,
            close_date = excluded.close_date, stage_entered_at = excluded.stage_entered_at, updated_at = MAX(records.updated_at, excluded.updated_at),
            archived = CASE WHEN records.merged_into IS NOT NULL THEN 1 ELSE excluded.archived END
          ${guard}`)
          .bind(id, type, displayName(type, props), JSON.stringify(props), (props.owner_id as number) ?? null,
            type === 'contact' ? (props.email as string) ?? null : type === 'order' ? (props.hs_billing_address_email as string) ?? null : null,
            type === 'company' ? normDomain(props.domain || props.website) : type === 'contact' ? emailDomain(props.email) : null,
            normPhone(props.phone || props.mobilephone || props.hs_customer_phone || props.hs_billing_address_phone),
            type === 'deal' ? (props.pipeline as string) ?? null : null, type === 'deal' ? (props.dealstage as string) ?? null : null,
            type === 'deal' ? (props.amount as number) ?? null : type === 'order' ? (props.hs_total_price as number) ?? null : null,
            type === 'deal' ? (props.closedate as string) ?? null : null, stageEntered, created, updated,
            [r.source_label, r.source_detail].filter(Boolean).join(' · ') || null, String(r.hs_id), r.archived ? 1 : 0));
        // Historia de etapas (hs_v2_date_entered_<etapa>) para los tableros y la línea de tiempo.
        if (r.stage_history && Object.keys(r.stage_history).length) {
          stmts.push(db.prepare("DELETE FROM changes WHERE record_id = ? AND prop = 'dealstage' AND source = 'hubspot'").bind(id));
          for (const [stage, at] of Object.entries(r.stage_history as Record<string, string>)) {
            stmts.push(db.prepare("INSERT INTO changes (record_id, prop, new_value, changed_at, source) VALUES (?, 'dealstage', ?, ?, 'hubspot')").bind(id, stage, at));
          }
        }
      }
      break;
    }
    case 'associations': {
      // Con `replace`, las asociaciones de esos registros con otros de HubSpot quedan exactamente como las manda (sin las
      // que se sacaron allá). Las que tienen con registros propios del CRM (pedidos de ClickUp/Finnegans…) no se tocan.
      const scope = (body.replace ?? []).map(Number);
      // HubSpot no sabe qué se combinó en el Hub y sigue mandando el id viejo: va al que quedó (guardia del 23/12/2026).
      const destino = await destinosDe(db, items.flatMap((a) => [a.from, a.to]));
      if (scope.length) {
        // El que absorbió a otro tiene, además de lo suyo, lo del que se combinó: HubSpot no lo sabe, así que no se le saca nada.
        const { results: absorben } = await db.prepare('SELECT DISTINCT merged_into AS id FROM records WHERE merged_into IN (SELECT value FROM json_each(?))')
          .bind(JSON.stringify(scope)).all<{ id: number }>();
        const j = JSON.stringify(scope.filter((id) => !absorben.some((r) => r.id === id)));
        // Las que tienen con registros de quien trabaja solo en el Hub tampoco: esas las maneja esa persona.
        stmts.push(db.prepare(`DELETE FROM associations WHERE ((from_id IN (SELECT value FROM json_each(?1)) AND to_id < ?2)
          OR (to_id IN (SELECT value FROM json_each(?1)) AND from_id < ?2))
          AND NOT EXISTS (SELECT 1 FROM records x WHERE x.id IN (associations.from_id, associations.to_id) AND x.owner_id IN (SELECT value FROM json_each(?3)))`).bind(j, NATIVE_ID_START, soloHubJ));
      }
      const cambia = (a: { from: string; to: string }) => destino(a.from) !== Number(a.from) || destino(a.to) !== Number(a.to);
      // Los que cambian de destino van al final: si el que quedó ya venía asociado, sigue siendo el principal si lo era.
      for (const a of [...items.filter((x) => !cambia(x)), ...items.filter(cambia)]) {
        const from = destino(a.from), to = destino(a.to);
        if (from === to) continue;
        const sql = `INSERT INTO associations (from_type, from_id, to_type, to_id, label, is_primary)
          SELECT f.object_type, f.id, t.object_type, t.id, ?, ? FROM records f, records t WHERE f.id = ? AND t.id = ?
            AND COALESCE(f.owner_id, 0) NOT IN (SELECT value FROM json_each(?)) AND COALESCE(t.owner_id, 0) NOT IN (SELECT value FROM json_each(?))
          ON CONFLICT (from_id, to_id) DO UPDATE SET is_primary = ${scope.length && !cambia(a) ? 'excluded.is_primary' : 'MAX(is_primary, excluded.is_primary)'}`;
        stmts.push(db.prepare(sql).bind(a.label ?? null, a.primary ? 1 : 0, from, to, soloHubJ, soloHubJ));
        stmts.push(db.prepare(sql).bind(a.label ?? null, a.primary ? 1 : 0, to, from, soloHubJ, soloHubJ));
      }
      break;
    }
    case 'activities': {
      const owners = await ownerIds(db);
      const guard = body.force ? '' : 'WHERE activities.updated_at <= excluded.updated_at';
      const actIds = items.map((a) => Number(a.hs_id));
      const actOwner = new Map<number, number | null>();
      const destino = await destinosDe(db, items.flatMap((a) => a.links ?? []));   // lo combinado en el Hub, al que quedó
      if (actIds.length) {
        const { results } = await db.prepare('SELECT id, owner_id FROM activities WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(actIds)).all<{ id: number; owner_id: number | null }>();
        for (const row of results) actOwner.set(row.id, row.owner_id);
      }
      for (const a of items) {
        const id = Number(a.hs_id);
        // De quien trabaja solo en el Hub (en el Hub o según HubSpot): no se crea ni se pisa (su tarea cerrada no se reabre).
        const ownerHub = actOwner.get(id) ?? null;
        const ownerHs = owners.get(String(a.owner_hs)) ?? null;
        if ((ownerHub != null && soloHub.has(ownerHub)) || (ownerHs != null && soloHub.has(ownerHs))) { salteados++; continue; }
        // Con `replace_links`, la actividad queda asociada solo a lo que dice HubSpot (entre registros de HubSpot).
        if (body.replace_links) stmts.push(db.prepare(`DELETE FROM activity_links WHERE activity_id = ? AND record_id < ?
          AND NOT EXISTS (SELECT 1 FROM records x WHERE x.id = activity_links.record_id AND x.owner_id IN (SELECT value FROM json_each(?)))`).bind(id, NATIVE_ID_START, soloHubJ));
        stmts.push(db.prepare(`INSERT INTO activities (id, type, occurred_at, owner_id, subject, body, direction, status, outcome, due_at, completed_at,
            priority, task_type, meta, thread_id, created_at, updated_at, source, hs_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'hubspot', ?)
          ON CONFLICT (id) DO UPDATE SET occurred_at = excluded.occurred_at, owner_id = excluded.owner_id, subject = excluded.subject, body = excluded.body,
            status = excluded.status, outcome = excluded.outcome, due_at = excluded.due_at, completed_at = excluded.completed_at, priority = excluded.priority,
            direction = excluded.direction, task_type = excluded.task_type, thread_id = excluded.thread_id,
            meta = excluded.meta, updated_at = MAX(activities.updated_at, excluded.updated_at), archived = 0 ${guard}`)
          .bind(id, a.type, a.occurred_at ?? a.created_at ?? now(), owners.get(String(a.owner_hs)) ?? null, (a.subject ?? '').slice(0, 500),
            (a.body ?? '').slice(0, 30000), a.direction ?? null, a.status ?? null, a.outcome ?? null, a.due_at ?? null, a.completed_at ?? null,
            a.priority ?? null, a.task_type ?? null, JSON.stringify(a.meta ?? {}), a.thread_id ?? null, a.created_at ?? now(), a.updated_at ?? a.created_at ?? now(), String(a.hs_id)));
        for (const rid of a.links ?? []) {
          stmts.push(db.prepare(`INSERT OR IGNORE INTO activity_links (activity_id, record_id, object_type) SELECT ?, id, object_type FROM records WHERE id = ?
            AND COALESCE(owner_id, 0) NOT IN (SELECT value FROM json_each(?))`).bind(id, destino(rid), soloHubJ));
        }
      }
      break;
    }
    case 'finalize': {
      // Recalcula Última actividad / Último contacto / Próxima actividad por tramos de ids (o solo los `ids` que se tocaron).
      const limit = Math.min(body.limit ?? 500, 1000);
      const results = body.ids ? body.ids.slice(0, 1000).map((id) => ({ id: Number(id) }))
        : (await db.prepare('SELECT id FROM records ORDER BY id LIMIT ? OFFSET ?').bind(limit, body.offset ?? 0).all<{ id: number }>()).results;
      if (!results.length) return c.json({ done: true });
      const ts = now();
      // De a 5 registros por consulta, una después de otra: D1 atiende una consulta por vez, y un UPDATE con 50 empresas
      // llenas de mails la tenía ocupada ~8 segundos (semana del 30/11/2026: lo que más cargó la base). Entre una tanda
      // chica y la siguiente pasan las consultas de las pantallas.
      const ids = results.map((r) => r.id);
      for (let i = 0; i < ids.length; i += 5) await db.prepare(`UPDATE records SET
        last_activity_at = ${ultimaActividadSql('?1')},
        last_contacted_at = (SELECT MAX(a.occurred_at) FROM activities a INDEXED BY activities_fechas JOIN activity_links l ON l.activity_id = a.id
          WHERE l.record_id = records.id AND a.archived = 0 AND a.type IN ('email', 'call', 'meeting', 'whatsapp') AND a.occurred_at <= ?1 AND (a.type != 'email' OR a.direction = 'out')),
        next_activity_at = (SELECT MIN(COALESCE(a.due_at, a.occurred_at)) FROM activities a INDEXED BY activities_fechas JOIN activity_links l ON l.activity_id = a.id
          WHERE l.record_id = records.id AND a.archived = 0 AND ((a.type = 'task' AND a.status != 'COMPLETED') OR (a.type = 'meeting' AND a.occurred_at > ?1)))
        WHERE id IN (SELECT value FROM json_each(?2))`).bind(ts, JSON.stringify(ids.slice(i, i + 5))).run();
      return c.json({ done: !!body.ids || results.length < limit, next: (body.offset ?? 0) + results.length });
    }
    case 'owned': {
      // Lo que el CRM tiene de un propietario de HubSpot (para reconciliar 1 a 1 con su HubSpot): sus registros traídos de
      // HubSpot y las actividades de HubSpot que son suyas o cuelgan de esos registros. Con los totales para el control.
      const hs = String(body.owner_hs ?? '');
      const user = await db.prepare('SELECT id FROM users WHERE hs_owner_id = ?').bind(hs).first<{ id: number }>();
      if (!user) throw new HttpError(404, `No hay usuario del CRM para el propietario ${hs}`);
      if (soloHub.has(user.id)) throw new HttpError(409, `El propietario ${hs} trabaja solo en el Hub: no se le corre el 1 a 1 con HubSpot.`);
      const [recs, acts] = await db.batch([
        db.prepare('SELECT id, object_type FROM records WHERE owner_id = ? AND archived = 0 AND id < ?').bind(user.id, NATIVE_ID_START),
        db.prepare(`SELECT id, type FROM activities WHERE owner_id = ?1 AND archived = 0 AND id < ?2
          UNION SELECT a.id, a.type FROM records r JOIN activity_links l ON l.record_id = r.id JOIN activities a ON a.id = l.activity_id
          WHERE r.owner_id = ?1 AND r.archived = 0 AND a.archived = 0 AND a.id < ?2`).bind(user.id, NATIVE_ID_START),
      ]);
      return c.json({ user_id: user.id, records: recs.results, activities: acts.results });
    }
    case 'archive': {
      // Lo que ya no está en HubSpot (borrado o combinado allá): se archiva, como «Eliminar» en el CRM, con su historial.
      const ts = now();
      for (const it of items) {
        const id = Number(it.id);
        if (!(id < NATIVE_ID_START)) continue;
        // Lo de quien trabaja solo en el Hub no se archiva aunque HubSpot ya no lo tenga.
        if (it.kind === 'activity') {
          stmts.push(db.prepare('UPDATE activities SET archived = 1, updated_at = ? WHERE id = ? AND COALESCE(owner_id, 0) NOT IN (SELECT value FROM json_each(?))').bind(ts, id, soloHubJ));
          continue;
        }
        stmts.push(db.prepare(`INSERT INTO changes (record_id, prop, old_value, new_value, changed_at, source)
          SELECT id, 'archived', 'false', 'true', ?, 'hubspot' FROM records WHERE id = ? AND archived = 0 AND COALESCE(owner_id, 0) NOT IN (SELECT value FROM json_each(?))`).bind(ts, id, soloHubJ));
        stmts.push(db.prepare('UPDATE records SET archived = 1, updated_at = ? WHERE id = ? AND COALESCE(owner_id, 0) NOT IN (SELECT value FROM json_each(?))').bind(ts, id, soloHubJ));
      }
      break;
    }
    case 'stats': {
      const [r, a, u] = await db.batch([
        db.prepare('SELECT object_type, COUNT(*) AS n FROM records GROUP BY object_type'),
        db.prepare('SELECT type, COUNT(*) AS n FROM activities GROUP BY type'),
        db.prepare('SELECT COUNT(*) AS n FROM users'),
      ]);
      return c.json({ records: r.results, activities: a.results, users: u.results[0] });
    }
    default:
      throw new HttpError(400, `Tipo de lote desconocido: ${body.kind}`);
  }
  for (let i = 0; i < stmts.length; i += 400) await db.batch(stmts.slice(i, i + 400));
  // Pedidos que ClickUp ya había creado en el CRM antes de migrar: se queda el de HubSpot (por sus asociaciones) con lo
  // que sabe ClickUp (estado, detalle, factura, remito) y el creado por ClickUp se combina en él.
  let merged = 0;
  const ctx = { user: (await db.prepare("SELECT * FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").first<User>())!, source: 'hubspot' };
  // Contactos (por mail o teléfono), empresas (por dominio) y negocios de Darwin (por el link a la conversación) creados en
  // el CRM antes de migrar: queda el de HubSpot, con sus asociaciones y actividades más las del creado acá.
  if (body.kind === 'records') {
    const COL = { email: 'lower(email)', phone: 'phone', domain: 'domain', darwin: "CAST(json_extract(props, '$.link_a_darwin') AS TEXT)" };
    for (const k of sameKey) {
      // El creado en el Hub por quien trabaja solo en el Hub no se combina (quedaría archivado dentro del de HubSpot).
      const dup = await db.prepare(`SELECT id FROM records WHERE object_type = ? AND archived = 0 AND id >= ? AND id != ? AND ${COL[k.by]} = ?
          AND COALESCE(owner_id, 0) NOT IN (SELECT value FROM json_each(?))`)
        .bind(k.type, NATIVE_ID_START, k.id, k.key, soloHubJ).first<{ id: number }>();
      if (!dup) continue;
      // Negocio creado en el Hub (Darwin) con su gemelo de HubSpot: queda el de HubSpot, pero con la etapa y el cierre del
      // Hub, que es donde se trabajó (15/12/2026: los cerrados en el Hub volvían a abrirse con la etapa de HubSpot).
      const hub = k.type === 'deal'
        ? await db.prepare('SELECT props, pipeline_id, stage_id, stage_entered_at, amount, close_date FROM records WHERE id = ?').bind(dup.id)
          .first<{ props: string; pipeline_id: string | null; stage_id: string | null; stage_entered_at: string | null; amount: number | null; close_date: string | null }>()
        : null;
      await mergeRecords(db, ctx, k.type, k.id, dup.id);
      if (hub?.stage_id) await etapaDelHub(db, k.id, hub);
      merged++;
    }
  }
  if (body.kind === 'records' && clickupOrders.length) {
    for (const o of clickupOrders) {
      if (!o.pdv) continue;
      const dup = await db.prepare(`SELECT id, props FROM records WHERE object_type = 'order' AND archived = 0 AND id >= ? AND id != ?
        AND CAST(json_extract(props, '$.pdv_finnegans') AS TEXT) = ? AND COALESCE(owner_id, 0) NOT IN (SELECT value FROM json_each(?))`)
        .bind(NATIVE_ID_START, o.id, o.pdv, soloHubJ).first<{ id: number; props: string }>();
      if (!dup) continue;
      const p = JSON.parse(dup.props) as Props;
      // Si no se pueden combinar (los dos con una facturación en curso), quedan los dos y sigue con el resto.
      try { await mergeRecords(db, ctx, 'order', o.id, dup.id); } catch (e) { if (e instanceof HttpError && e.status === 409) continue; throw e; }
      const keep = Object.fromEntries(CLICKUP_PROPS.filter((k) => p[k] != null && p[k] !== '').map((k) => [k, p[k]]));
      if (Object.keys(keep).length) await updateRecord(db, ctx, 'order', o.id, keep, { system: true, strict: false });
      merged++;
    }
  }
  return c.json({ ok: true, statements: stmts.length, merged, salteados });
});

// Lo que se trabajó en el Hub en un negocio combinado: etapa, embudo, motivo de pérdida, monto y fecha de cierre.
const ETAPA_HUB = ['pipeline', 'dealstage', 'motivo_de_cierre_perdido', 'closed_lost_reason', 'amount', 'closedate'];
async function etapaDelHub(db: D1Database, id: number, hub: { props: string; pipeline_id: string | null; stage_id: string | null; stage_entered_at: string | null; amount: number | null; close_date: string | null }) {
  const row = await db.prepare('SELECT props, stage_id FROM records WHERE id = ?').bind(id).first<{ props: string; stage_id: string | null }>();
  if (!row || row.stage_id === hub.stage_id) return;
  const hp = JSON.parse(hub.props || '{}') as Props;
  const p = JSON.parse(row.props || '{}') as Props;
  for (const k of ETAPA_HUB) { if (hp[k] != null && hp[k] !== '') p[k] = hp[k]; else if (k !== 'pipeline' && k !== 'dealstage') delete p[k]; }
  const ts = now();
  await db.batch([
    db.prepare(`UPDATE records SET props = ?, pipeline_id = ?, stage_id = ?, stage_entered_at = ?, amount = ?, close_date = ?, updated_at = ? WHERE id = ?`)
      .bind(JSON.stringify(p), hub.pipeline_id, hub.stage_id, hub.stage_entered_at ?? ts, hub.amount, hub.close_date, ts, id),
    db.prepare("INSERT INTO changes (record_id, prop, old_value, new_value, changed_at, source) VALUES (?, 'dealstage', ?, ?, ?, 'crm')")
      .bind(id, row.stage_id, hub.stage_id, hub.stage_entered_at ?? ts),
  ]);
}
