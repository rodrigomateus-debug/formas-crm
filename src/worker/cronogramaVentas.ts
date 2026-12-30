// El cronograma para el perfil Ventas (pedido de Rodrigo del 30/11/2026): «que las vendedoras puedan ver cuándo se
// entregan o se retiran sus cosas». Lo suyo (las entregas de sus pedidos y sus encargos, y las de las personas que ve o
// atiende como back office) va con todo el detalle; el resto (lo de los demás y los retiros y egresos de sus pedidos, desde
// el 1/12/2026), en el mismo día pero en general: qué se hace (entrega, retiro, egreso, encargo), quién va y la zona, sin
// el cliente, el PDV, los productos, el pago ni las anotaciones. Es de solo mirar.
// Se arma en el servidor, así lo ajeno nunca llega a la pantalla. Ver docs/CRONOGRAMA.md.
import type { User } from './env';
import { duenosVistos } from './alcance';
import { direccionesDePedidos } from './direcciones';
import { llega, lugaresPara, lugaresPorId, ultimasEntregas, unicoLugar, type DiaResumen, type DireccionParada, type EncargoDia, type Listo, type Movimiento, type Tipo } from './cronograma';
import { nombreZona, zonaDe, type Zona } from '../../web/src/zonas';

type VistaCr = {
  movimientos: Movimiento[]; encargos: EncargoDia[]; colgados: Movimiento[]; notas: unknown[];
  listos: Listo[]; sin_fecha: Array<{ record_id: number | null }>; puede_editar: boolean;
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

// La zona de cada tarjeta en general, sin buscar nada afuera (pedido de Rodrigo del 1/12/2026: «en todo lo que no ve,
// que vea la zona»). Una entrega, por la misma dirección que usa la Ruta del día en el orden en que la elige: la de la
// tarjeta «Entrega» del pedido, la cargada a mano, la de Finnegans ya guardada, la de la última entrega a ese cliente, la
// de la ficha de la empresa y, por último, la libreta de Logística. Un retiro o un egreso, por la libreta (con su columna
// «Zona») y si no por la ficha del proveedor o impresor. De cada una sale la zona con zonaDe.
async function zonasDe(db: D1Database, movs: Movimiento[]) {
  const pedidos = [...new Set(movs.filter((m) => m.tipo === 'entrega' && m.record_id).map((m) => m.record_id!))];
  const dirs = await direccionesDePedidos(db, pedidos);
  const { results: props } = pedidos.length ? await db.prepare(`SELECT r.id, json_extract(r.props, '$.direccion_entrega') AS manual,
      (SELECT COALESCE(f.direccion_google, f.direccion) FROM direcciones_finnegans f WHERE f.record_id = r.id) AS finnegans,
      (SELECT c.id FROM associations s JOIN records c ON c.id = CASE WHEN s.from_id = r.id THEN s.to_id ELSE s.from_id END AND c.object_type = 'company' AND c.archived = 0
        WHERE s.from_id = r.id OR s.to_id = r.id ORDER BY s.is_primary DESC LIMIT 1) AS company_id
    FROM records r WHERE r.id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(pedidos))
    .all<{ id: number; manual: string | null; finnegans: string | null; company_id: number | null }>() : { results: [] };
  const pedido = new Map(props.map((p) => [p.id, p]));
  const empresas = [...new Set([...props.map((p) => p.company_id), ...movs.map((m) => m.company_id)].filter((x): x is number => !!x))];
  const { results: fichas } = empresas.length ? await db.prepare(`SELECT id, json_extract(props, '$.address') AS address, json_extract(props, '$.city') AS city
    FROM records WHERE id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(empresas)).all<{ id: number; address: string | null; city: string | null }>() : { results: [] };
  const ficha = new Map(fichas.filter((f) => f.address || f.city).map((f) => [f.id, { direccion: [f.address, f.city].filter(Boolean).join(', '), localidad: f.city }]));
  const historial = await ultimasEntregas(db, [...new Set(movs.filter((m) => m.tipo === 'entrega' && m.cliente).map((m) => m.cliente!))]);
  const nombreDe = (m: Movimiento) => (m.tipo === 'entrega' ? m.cliente : m.lugar);
  const libreta = await lugaresPara(db, [...new Set(movs.map(nombreDe).filter((x): x is string => !!x))]);
  // De la libreta: el lugar único de ese nombre o, si tiene varios, la zona en la que coinciden todos.
  const deLibreta = (nombre: string | null | undefined): Zona | null => {
    const ls = nombre ? libreta.get(nombre)?.exactos ?? [] : [];
    const u = unicoLugar(ls);
    if (u) return zonaDe({ zona: u.zona, localidad: u.localidad, direccion: u.direccion });
    const zs = new Set(ls.map((l) => zonaDe({ zona: l.zona, localidad: l.localidad, direccion: l.direccion })));
    return zs.size === 1 ? [...zs][0] : null;
  };
  const deDir = (d: string | null | undefined, localidad?: string | null) => (d || localidad ? zonaDe({ direccion: d, localidad }) : null);
  return (m: Movimiento) => {
    let z: Zona | null = null;
    if (m.tipo === 'entrega') {
      const p = m.record_id ? pedido.get(m.record_id) : undefined;
      const enTarjeta = (m.record_id ? dirs.get(m.record_id) ?? [] : []).filter((x) => !x.retira);
      const suya = (m.dir != null ? enTarjeta.find((x) => x.id === m.dir) : null) ?? enTarjeta[0];
      const previa = (m.cliente ? historial.get(m.cliente) ?? [] : []).find((h) => h.record_id !== m.record_id);
      const f = p?.company_id ? ficha.get(p.company_id) : undefined;
      z = deDir(suya?.direccion) ?? deDir(p?.manual) ?? deDir(p?.finnegans) ?? deDir(previa?.direccion) ?? deDir(f?.direccion, f?.localidad) ?? deLibreta(m.cliente);
    } else {
      const f = m.company_id ? ficha.get(m.company_id) : undefined;
      z = deLibreta(m.lugar) ?? deDir(f?.direccion, f?.localidad);
    }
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
  const suyo = await suyosDelCronograma(db, user, [...v.movimientos, ...v.colgados, ...v.listos].map((m) => m.record_id));
  if (!suyo) return { ...v, solo_lo_suyo: false };
  // Con detalle, solo las entregas de sus pedidos (pedido de Rodrigo del 1/12/2026). Los retiros y egresos de sus pedidos
  // van en general, como los de los demás, y los ingresos (los trae el proveedor) no van.
  const conDetalle = (m: Pick<Movimiento, 'tipo' | 'record_id'>) => m.tipo === 'entrega' && suyo.pedido(m.record_id);
  const propios = v.movimientos.filter(conDetalle);
  const otros = v.movimientos.filter((m) => !conDetalle(m));
  const zona = await zonasDe(db, otros);
  const encOtros = v.encargos.filter((e) => !suyo.encargo(e));
  const lugares = await lugaresPorId(db, encOtros.map((e) => e.lugar_id));
  const zonaEnc = (e: EncargoDia) => { const l = e.lugar_id ? lugares.get(e.lugar_id) : null; const z = zonaDe({ zona: l?.zona, localidad: l?.localidad, direccion: e.direccion ?? l?.direccion }); return z ? nombreZona(z) : null; };
  return {
    ...v,
    movimientos: [...propios, ...ajenos(otros, zona)],
    encargos: v.encargos.map((e) => (suyo.encargo(e) ? e : encargoAjeno(e, zonaEnc(e)))),
    // Colgados y «Listos para entregar»: solo sus entregas (lo de los demás no tiene día ni a dónde va nadie). Las notas sueltas del
    // día son texto libre de Logística: no van.
    colgados: v.colgados.filter(conDetalle),
    listos: v.listos.filter((s) => suyo.pedido(s.record_id)),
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

// La barra de semanas de la vendedora (pedido de Rodrigo del 3/12/2026: «que en el recuadro de la semana le diga cuántas
// entregas de ella hay»): por día, solo las entregas de sus pedidos (una por PDV, aunque lleve varios productos) y sus
// encargos, con lo que falta y lo atrasado. Lo de los demás no cuenta. Null: ve todo, se cuenta todo.
export async function diasVentas(db: D1Database, user: User, movs: Movimiento[], encs: EncargoDia[], hoy: string) {
  const suyo = await suyosDelCronograma(db, user, movs.map((m) => m.record_id));
  if (!suyo) return null;
  const entregas = new Map<string, { fecha: string; hecho: boolean }>();
  for (const m of movs) {
    if (m.tipo !== 'entrega' || !suyo.pedido(m.record_id)) continue;
    const k = `${m.fecha}|${m.pdv_task}`;
    const e = entregas.get(k);
    if (e) e.hecho = e.hecho && m.hecho; else entregas.set(k, { fecha: m.fecha, hecho: m.hecho });
  }
  const dias: Record<string, DiaResumen> = {};
  const sumar = (fecha: string, hecho: boolean, que: 'entregas' | 'encargos') => {
    const d = (dias[fecha] ??= { total: 0, pendientes: 0, atrasados: 0, entregas: 0, encargos: 0 });
    d.total++; d[que] = (d[que] ?? 0) + 1;
    if (!hecho) { d.pendientes++; if (fecha < hoy) d.atrasados++; }
  };
  for (const e of entregas.values()) sumar(e.fecha, e.hecho, 'entregas');
  for (const e of encs) if (suyo.encargo(e) && e.estado !== 'cancelado') sumar(e.fecha, e.estado === 'hecho', 'encargos');
  return dias;
}
