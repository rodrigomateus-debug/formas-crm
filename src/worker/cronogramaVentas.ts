// El cronograma para el perfil Ventas (pedido de Rodrigo del 30/11/2026): «que las vendedoras puedan ver cuándo se
// entregan o se retiran sus cosas». Lo suyo (sus pedidos y sus encargos, y lo de las personas que ve o atiende como back
// office) va con todo el detalle; lo de los demás, en el mismo día pero en general: qué se hace (entrega, retiro, egreso,
// encargo), quién va y la zona, sin el cliente, el PDV, los productos, el pago ni las anotaciones. Es de solo mirar.
// Se arma en el servidor, así lo ajeno nunca llega a la pantalla. Ver docs/CRONOGRAMA.md.
import type { User } from './env';
import { duenosVistos } from './alcance';
import { direccionesDePedidos } from './direcciones';
import { llega, lugaresPorId, type DireccionParada, type EncargoDia, type Movimiento, type Tipo } from './cronograma';
import { nombreZona, zonaDe } from '../../web/src/zonas';

type VistaCr = {
  movimientos: Movimiento[]; encargos: EncargoDia[]; colgados: Movimiento[]; notas: unknown[];
  sin_fecha: Array<{ record_id: number | null }>; puede_editar: boolean;
} & Record<string, unknown>;

// De quién es cada pedido (su propietario).
async function duenosDe(db: D1Database, ids: Array<number | null>) {
  const l = [...new Set(ids.filter((x): x is number => !!x))];
  if (!l.length) return new Map<number, number | null>();
  const { results } = await db.prepare('SELECT id, owner_id FROM records WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(l)).all<{ id: number; owner_id: number | null }>();
  return new Map(results.map((r) => [r.id, r.owner_id]));
}

// Qué pedidos y qué encargos son «suyos» para la vendedora: los de ella y los de las personas cuyo trabajo ve (Qué ve) o
// atiende como back office. Null: ve todo (no es Ventas, o tiene «Lo de todos»).
export async function suyosDelCronograma(db: D1Database, user: User, recordIds: Array<number | null>) {
  const vistos = await duenosVistos(db, user);
  if (!vistos) return null;
  const duenos = await duenosDe(db, recordIds);
  return {
    pedido: (id: number | null | undefined) => { const o = id ? duenos.get(id) : null; return o != null && vistos.has(Number(o)); },
    encargo: (e: { user_id: number | null }) => e.user_id != null && vistos.has(Number(e.user_id)),
  };
}

// La zona de cada entrega ajena (por la dirección del pedido o la de la ficha de su empresa) y de cada retiro o egreso (la
// del proveedor o impresor), sin buscar nada afuera.
async function zonasDe(db: D1Database, movs: Movimiento[]) {
  const pedidos = [...new Set(movs.filter((m) => m.tipo === 'entrega' && m.record_id).map((m) => m.record_id!))];
  const dirs = await direccionesDePedidos(db, pedidos);
  const { results } = pedidos.length || movs.some((m) => m.company_id) ? await db.prepare(`SELECT r.id,
      COALESCE((SELECT c.props FROM associations s JOIN records c ON c.id = CASE WHEN s.from_id = r.id THEN s.to_id ELSE s.from_id END
        AND c.object_type = 'company' AND c.archived = 0 WHERE r.object_type = 'order' AND (s.from_id = r.id OR s.to_id = r.id) ORDER BY s.is_primary DESC LIMIT 1), r.props) AS props
    FROM records r WHERE r.id IN (SELECT value FROM json_each(?))`)
    .bind(JSON.stringify([...pedidos, ...movs.map((m) => m.company_id).filter((x): x is number => !!x)])).all<{ id: number; props: string | null }>() : { results: [] };
  const dirFicha = new Map<number, string>();
  for (const r of results) {
    try { const p = JSON.parse(r.props ?? '{}') as { address?: string; city?: string }; if (p.address || p.city) dirFicha.set(r.id, [p.address, p.city].filter(Boolean).join(', ')); } catch { /* sin dirección */ }
  }
  return (m: Movimiento) => {
    const d = m.tipo === 'entrega' ? (m.record_id ? (dirs.get(m.record_id) ?? []).find((x) => !x.retira)?.direccion : null) ?? dirFicha.get(m.record_id ?? -1) : dirFicha.get(m.company_id ?? -1);
    const z = d ? zonaDe({ direccion: d }) : null;
    return z ? nombreZona(z) : null;
  };
}

// Un movimiento ajeno, en general: una sola tarjeta por PDV, movimiento, día y lugar, sin nada del pedido. En los retiros y
// egresos queda el proveedor o el impresor (como en Recorridos); en las entregas, «Un cliente».
function ajenos(movs: Movimiento[], zona: (m: Movimiento) => string | null): Movimiento[] {
  const out = new Map<string, Movimiento>();
  const pdvs = new Map<string, string>();
  for (const m of movs) {
    if (llega(m.tipo)) continue;   // lo que trae el proveedor no es un viaje de nadie
    const k = `${m.fecha}|${m.tipo}|${m.pdv_task}|${m.lugar ?? ''}`;
    const prev = out.get(k);
    if (prev) { prev.hecho = prev.hecho && m.hecho; continue; }
    const pdv = pdvs.get(m.pdv_task) ?? `x${pdvs.size + 1}`;
    pdvs.set(m.pdv_task, pdv);
    const entrega = m.tipo === 'entrega';
    out.set(k, {
      id: `${pdv}:${m.tipo}:${out.size}`, tipo: m.tipo as Tipo, fecha: m.fecha, task_id: `${pdv}-${out.size}`, pdv_task: pdv, npdv: null, cliente: null, unidad: m.unidad,
      record_id: null, articulo: '', cantidad: null, estado: '', lugar: entrega ? null : m.lugar, company_id: null, hecho: m.hecho, hecho_por: null, evento: false,
      avisos: [], url: null, dominio: entrega ? null : m.dominio ?? null, expreso: m.expreso ? { nombre: m.expreso.nombre, guia: null } : null,
      chofer: m.chofer ?? null, hora: m.hora ?? null, retira_en: m.retira_en ?? null, ajeno: true, zona: zona(m),
    });
  }
  return [...out.values()];
}

// Un encargo de otra persona: quién lo pidió, quién va y la zona; no a dónde ni qué.
function encargoAjeno(e: EncargoDia, zona: string | null): EncargoDia {
  return {
    id: e.id, fecha: e.fecha, user_id: e.user_id, quien: e.quien, destino: '', direccion: null, lugar_id: null, company_id: null, record_id: null, llevar: [], retirar: [],
    desde: null, hacia: null, horario: null, contacto: null, notas: null, urgente: false, estado: e.estado, motivo: null, remito: null, hecho_chofer: null, hecho_por: null,
    origen: e.origen, created_at: e.created_at, chofer: e.chofer ?? null, hora: e.hora ?? null, ajeno: true, zona,
  };
}

export async function cronogramaVentas<T extends VistaCr>(db: D1Database, user: User, v: T): Promise<T & { solo_lo_suyo: boolean }> {
  const suyo = await suyosDelCronograma(db, user, [...v.movimientos, ...v.colgados, ...v.sin_fecha].map((m) => m.record_id));
  if (!suyo) return { ...v, solo_lo_suyo: false };
  const propios = v.movimientos.filter((m) => suyo.pedido(m.record_id));
  const otros = v.movimientos.filter((m) => !suyo.pedido(m.record_id));
  const zona = await zonasDe(db, otros);
  const encOtros = v.encargos.filter((e) => !suyo.encargo(e));
  const lugares = await lugaresPorId(db, encOtros.map((e) => e.lugar_id));
  const zonaEnc = (e: EncargoDia) => { const l = e.lugar_id ? lugares.get(e.lugar_id) : null; const z = zonaDe({ zona: l?.zona, localidad: l?.localidad, direccion: e.direccion ?? l?.direccion }); return z ? nombreZona(z) : null; };
  return {
    ...v,
    movimientos: [...propios, ...ajenos(otros, zona)],
    encargos: v.encargos.map((e) => (suyo.encargo(e) ? e : encargoAjeno(e, zonaEnc(e)))),
    // Colgados y «listos sin fecha»: solo lo suyo (lo de los demás no tiene día ni a dónde va nadie). Las notas sueltas del
    // día son texto libre de Logística: no van.
    colgados: v.colgados.filter((m) => suyo.pedido(m.record_id)),
    sin_fecha: v.sin_fecha.filter((s) => suyo.pedido(s.record_id)),
    notas: [],
    choferes: [], expresos: [],
    puede_editar: false,
    solo_lo_suyo: true,
  };
}

// Las direcciones de las paradas de la semana, para la vendedora: solo las de sus entregas.
export async function direccionesVentas(db: D1Database, user: User, r: { direcciones: Record<string, DireccionParada>; buscando: number }) {
  const ds = Object.values(r.direcciones);
  const suyo = await suyosDelCronograma(db, user, ds.flatMap((d) => d.record_ids));
  if (!suyo) return r;
  const out: Record<string, DireccionParada> = {};
  for (const [k, d] of Object.entries(r.direcciones)) if (d.record_ids.length && d.record_ids.every((id) => suyo.pedido(id))) out[k] = d;
  return { direcciones: out, buscando: 0 };
}
