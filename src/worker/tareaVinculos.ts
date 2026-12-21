import type { Ctx, ObjectType, User } from './env';
import { HttpError } from './env';
import { getActivity, linkActivity, updateActivity } from './activities';
import { puedeVer } from './alcance';

// Vínculos de las tareas como en las fichas (pedido de Rodrigo del 17/12/2026): la tarea muestra sus contactos, empresas,
// negocios y pedidos con sus datos (teléfono y mail del contacto, etapa del negocio, PDV del pedido), deja sumar y sacar,
// sugiere los contactos de lo que tiene vinculado y elige a qué contacto se le escribe (tareaCliente.ts).

export const TIPOS_VINCULO = ['contact', 'company', 'deal', 'order'] as const;
interface Fila { id: number; object_type: ObjectType; name: string; props: string; email: string | null; phone: string | null; owner_id: number | null;
  amount: number | null; etapa: string | null }

const datos = (r: Fila, visible: boolean) => {
  const p = JSON.parse(r.props || '{}') as Record<string, unknown>;
  const s = (v: unknown) => (v == null || v === '' ? null : String(v));
  const base = { id: r.id, type: r.object_type, name: r.name, owner_id: r.owner_id, visible };
  if (!visible) return base;
  if (r.object_type === 'contact') {
    return { ...base, email: s(r.email ?? p.email), celular: s(p.mobilephone), telefono: s(p.phone ?? r.phone), cargo: s(p.jobtitle), empresa: s(p.company) };
  }
  if (r.object_type === 'company') return { ...base, dominio: s(p.domain), telefono: s(p.phone ?? r.phone), cuit: s(p.cuit) };
  if (r.object_type === 'deal') return { ...base, monto: r.amount, etapa: r.etapa };
  return { ...base, pdv: s(p.pdv_finnegans), monto: r.amount ?? (p.hs_total_price != null ? Number(p.hs_total_price) : null) };
};

const SELECT = `SELECT r.id, r.object_type, r.name, r.props, r.email, r.phone, r.owner_id, r.amount, s.label AS etapa
  FROM records r LEFT JOIN stages s ON s.id = r.stage_id`;

// Los contactos de lo que tiene vinculado la tarea (sus pedidos, negocios y empresas) que todavía no están en la tarea.
async function contactosSugeridos(db: D1Database, ids: number[], yaEstan: Set<number>) {
  if (!ids.length) return [] as Array<Fila & { de: number }>;
  const ph = ids.map(() => '?').join(',');
  const { results } = await db.prepare(`SELECT r.id, r.object_type, r.name, r.props, r.email, r.phone, r.owner_id, r.amount, NULL AS etapa,
      CASE WHEN a.from_id IN (${ph}) THEN a.from_id ELSE a.to_id END AS de
    FROM associations a JOIN records r ON r.id = CASE WHEN a.from_id IN (${ph}) THEN a.to_id ELSE a.from_id END
    WHERE ((a.from_id IN (${ph}) AND a.to_type = 'contact') OR (a.to_id IN (${ph}) AND a.from_type = 'contact')) AND r.archived = 0
    ORDER BY a.is_primary DESC, r.updated_at DESC LIMIT 30`).bind(...ids, ...ids, ...ids, ...ids).all<Fila & { de: number }>();
  const vistos = new Set<number>(yaEstan);
  return results.filter((r) => !vistos.has(r.id) && vistos.add(r.id));
}

// Los vínculos de la tarea, por tipo, con sus datos. Lo que el perfil no deja ver queda con el nombre solo.
export async function vinculosDeTarea(db: D1Database, user: User, id: number) {
  const t = await getActivity(db, id);
  const ids = t.links.map((l) => l.id);
  const filas = ids.length
    ? (await db.prepare(`${SELECT} WHERE r.id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all<Fila>()).results
    : [];
  const items: Array<ReturnType<typeof datos>> = [];
  for (const r of filas) items.push(datos(r, await puedeVer(db, user, r)));
  const porTipo = Object.fromEntries(TIPOS_VINCULO.map((k) => [k, items.filter((x) => x.type === k)]));
  const sugeridos: Array<ReturnType<typeof datos> & { de: string | null }> = [];
  for (const r of await contactosSugeridos(db, ids.filter((x) => filas.find((f) => f.id === x)?.object_type !== 'contact'), new Set(ids))) {
    if (await puedeVer(db, user, r)) sugeridos.push({ ...datos(r, true), de: filas.find((f) => f.id === r.de)?.name ?? null });
  }
  const escribirA = Number(t.meta?.escribir_a) || null;
  return { id, vinculos: porTipo, sugeridos, escribir_a: escribirA && ids.includes(escribirA) ? escribirA : null };
}

// Sumar un vínculo. Con `sumar_contacto`, si la tarea todavía no tiene contacto y se vincula un pedido, negocio o empresa,
// se suma también su contacto principal (el que tiene teléfono o mail), para que «Escribirle» tenga a quién.
export async function vincularTarea(db: D1Database, ctx: Ctx, id: number, recordId: number, sumarContacto = true) {
  const r = await db.prepare('SELECT id, object_type, archived FROM records WHERE id = ?').bind(recordId).first<{ id: number; object_type: string; archived: number }>();
  if (!r || r.archived) throw new HttpError(404, `No existe el registro ${recordId}.`);
  await linkActivity(db, id, [recordId]);
  let sumado: { id: number; name: string } | null = null;
  if (sumarContacto && r.object_type !== 'contact') sumado = await sumarContactoPrincipal(db, ctx.user, id);
  return { ...(await vinculosDeTarea(db, ctx.user, id)), contacto_sumado: sumado };
}

export async function sumarContactoPrincipal(db: D1Database, user: User, id: number) {
  const t = await getActivity(db, id);
  if (t.links.some((l) => l.type === 'contact')) return null;
  const otros = t.links.filter((l) => l.type !== 'contact').map((l) => l.id);
  const cand = (await contactosSugeridos(db, otros, new Set())).filter((c) => {
    const p = JSON.parse(c.props || '{}') as Record<string, unknown>;
    return c.email || c.phone || p.mobilephone || p.phone;
  });
  for (const c of cand) {
    if (!(await puedeVer(db, user, c))) continue;
    await linkActivity(db, id, [c.id]);
    return { id: c.id, name: c.name };
  }
  return null;
}

// A qué contacto vinculado se le escribe desde «Escribirle» (null: el que elija el Hub).
export async function escribirA(db: D1Database, ctx: Ctx, id: number, contactId: number | null) {
  const t = await getActivity(db, id);
  if (contactId != null && !t.links.some((l) => l.id === contactId && l.type === 'contact')) {
    throw new HttpError(400, 'Ese contacto no está vinculado a la tarea: vinculalo primero.');
  }
  await updateActivity(db, ctx, id, { meta: { ...t.meta, escribir_a: contactId } });
  return vinculosDeTarea(db, ctx.user, id);
}
