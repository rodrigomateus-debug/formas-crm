import type { Ctx, Env, User } from './env';
import { HttpError, now } from './env';
import { duenosPropios, duenosVistos, esBackoffice, esMarketing, ladoComercial, puedeVer, restringido, tienePerfil, veTodo } from './alcance';
import { Budget } from './budget';
import { fin, finnegansToken } from './finnegans';
import { UNIDADES, ownersOfUnitsSql } from './records';
import { esProveedorSql } from './relacion';
import { likeContiene } from './like';

// Muestras (pedido de Rodrigo del 09/12/2026, «migrar lo de MUESTRAS de Formas Studio al Hub… tiene sinergia con lo de
// cronograma y recorrido»; docs/MUESTRAS.md). Reemplaza la pestaña «Muestras» de Formas Studio (repo formas-shop-tablero,
// muestras.py y muestras_api.js, desde el 22/10/2026). Vive como pestaña de Recorridos, no como módulo aparte.
//
// Qué es una muestra:
//   - una orden de compra ACTIVA de Finnegans (Formas Publicitarias y FP DEMO) que dice «muestra» en la descripción, en el
//     artículo (el genérico «MUESTRAS 21%») o en un renglón, y que no tiene un pedido de venta (un N° de PDV escrito la saca,
//     igual que «personal»: compras personales). Las trae sola la tarea de cada hora (`sincronizarMuestras`), con las mismas
//     reglas que Studio;
//   - o una cargada a mano (de stock, del showroom: pedido de Rodrigo, «SI, SE PUEDEN CARGAR MUESTRAS A MANO»).
// De quién es (la vendedora dueña), en este orden: la sigla o el nombre en la descripción de la OC («MUESTRA MF - BOSCH»), la
// columna VENDEDOR y quien la cargó, si es usuario del Hub. Compras no es dueña de nada: lo que carga sin sigla queda sin
// dueña, y la asignan los administradores y Back office. Una dueña elegida a mano no la cambia la lectura de Finnegans.
// Estados (a mano, como en Studio): pedida, en Formas, en el cliente, devuelta, regalada; y «Terminó en pedido», que se
// pone solo cuando el negocio atado a la muestra tiene un pedido (también si el negocio se ata después y ya tenía el pedido:
// `marcarPedidos`, que corre al ver la lista, al atar un negocio y cada hora).
//
// Quién ve y edita (se controla acá, así vale igual para la pantalla y el conector):
//   - Administradores, Back office y quien tiene «Qué ve: Lo de todos»: todas (Rodrigo: Carmen y Michela, como Lara, ven
//     todas, cada una a nombre de su dueña, con filtro por unidad de negocio y por vendedora).
//   - Ventas: las suyas, las de las personas que ve («Qué ve») y las que cargó.
//   - Producción y Logística: las que cargaron y las que tienen un viaje en Recorridos (un encargo).
//   - Marketing: no (Recorridos no está en su perfil).
//   Editan (estado, nota, cliente, negocio): administradores y Back office, todas; los demás, las suyas (y las de quienes
//   atiende como back office) y las que cargaron. Asignar la dueña: administradores y Back office. «Solo mira»: nada.

export const ESTADOS_MUESTRA = ['pedida', 'en_formas', 'en_cliente', 'devuelta', 'regalada', 'pedido'] as const;
export type EstadoMuestra = typeof ESTADOS_MUESTRA[number];
export const NOMBRE_ESTADO: Record<EstadoMuestra, string> = {
  pedida: 'Pedida', en_formas: 'En Formas', en_cliente: 'En el cliente', devuelta: 'Devuelta', regalada: 'Regalada', pedido: 'Terminó en pedido',
};
const LOTE = 300;          // muestras que se mueven de una vez
const DIAS_CLIENTE = 30;   // más de esto «En el cliente»: hay que pedirla de vuelta

export const veTodasMuestras = (u: User) => !restringido(u) || esBackoffice(u) || veTodo(u);
const editaTodas = (u: User) => u.role !== 'viewer' && (!restringido(u) || esBackoffice(u));
export const asignaDuena = editaTodas;
const origenDe = (ctx: Ctx) => (ctx.source === 'mcp' ? 'mcp' : 'crm');

export interface MuestraFila {
  id: number; oc_id: string | null; oc: string | null; oc_tx: number | null; fecha: string; proveedor: string | null; descripcion: string; items: string;
  costo: number | null; owner_id: number | null; duena_nombre: string | null; owner_manual: number; cargo_id: number | null; cargo_nombre: string | null;
  company_id: number | null; deal_id: number | null; order_id: number | null; estado: EstadoMuestra; desde: string; nota: string | null; origen: string;
  anulada: number; created_by: number | null; created_at: string; updated_by: number | null; updated_at: string;
}

// ---------- Quién ve qué ----------

function soloRecorridos(user: User) {
  if (esMarketing(user)) throw new HttpError(403, 'Recorridos no está en el perfil Marketing.');
}
// Condición SQL de las muestras que ve (alias `m`).
async function visiblesSql(db: D1Database, user: User) {
  soloRecorridos(user);
  if (veTodasMuestras(user)) return '1';
  const id = Number(user.id);
  const conds = [`m.created_by = ${id}`, `m.cargo_id = ${id}`];
  if (organizaRecorridos(user)) conds.push('EXISTS (SELECT 1 FROM encargos e WHERE e.muestra_id = m.id)');
  if (ladoComercial(user)) {
    const vistos = [...((await duenosVistos(db, user)) ?? new Set([id]))].filter(Number.isInteger);
    conds.push(`m.owner_id IN (${[id, ...vistos].join(', ')})`);
  }
  return `(${conds.join(' OR ')})`;
}
// Quien organiza el recorrido (Logística, Producción y los administradores; puedeEditarCronograma de cronograma.ts, repetido
// acá para no importar el cronograma).
const organizaRecorridos = (u: User) => u.role !== 'viewer' && (u.role === 'admin' || tienePerfil(u, 'logistica') || tienePerfil(u, 'produccion'));
async function puedeEditar(db: D1Database, user: User, m: Pick<MuestraFila, 'owner_id' | 'created_by' | 'cargo_id'>, propios?: Set<number> | null) {
  if (user.role === 'viewer') return false;
  if (editaTodas(user)) return true;
  if (m.created_by === user.id || m.cargo_id === user.id) return true;
  if (m.owner_id == null) return false;
  if (m.owner_id === user.id) return true;
  const p = propios === undefined ? await duenosPropios(db, user) : propios;
  return !!p?.has(Number(m.owner_id));
}

// ---------- Leer ----------

const DIA = 86_400_000;
const hoyBA = (dias = 0) => new Date(Date.now() - 3 * 3600_000 - dias * DIA).toISOString().slice(0, 10);

interface Nombres { users: Map<number, { name: string; team_id: number | null; extra_teams: string | null }>; records: Map<number, { name: string; object_type: string }> }
async function nombres(db: D1Database, filas: MuestraFila[]): Promise<Nombres> {
  const uids = [...new Set(filas.flatMap((m) => [m.owner_id, m.cargo_id, m.created_by, m.updated_by]).filter((x): x is number => x != null))];
  const rids = [...new Set(filas.flatMap((m) => [m.company_id, m.deal_id, m.order_id]).filter((x): x is number => x != null))];
  const [u, r] = await Promise.all([
    uids.length ? db.prepare('SELECT id, name, team_id, extra_teams FROM users WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(uids))
      .all<{ id: number; name: string; team_id: number | null; extra_teams: string | null }>() : { results: [] },
    rids.length ? db.prepare('SELECT id, name, object_type FROM records WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(rids))
      .all<{ id: number; name: string; object_type: string }>() : { results: [] },
  ]);
  return { users: new Map(u.results.map((x) => [x.id, x])), records: new Map(r.results.map((x) => [x.id, x])) };
}
// La unidad de negocio de la dueña (su equipo): shop, corporate o noestres.
function unidadDe(u: { team_id: number | null; extra_teams: string | null } | undefined) {
  if (!u) return null;
  let extra: number[] = [];
  try { extra = JSON.parse(u.extra_teams || '[]'); } catch { /* sin extra */ }
  for (const [k, v] of Object.entries(UNIDADES)) if (Number(u.team_id) === v.team) return k;
  for (const [k, v] of Object.entries(UNIDADES)) if (extra.map(Number).includes(v.team)) return k;
  return null;
}
export const urlOcMuestra = (tx: number | null) => (tx
  ? `https://go.finneg.com/mas/vista?fafViewCode=DF_VIEWER&pk=${tx}&docId=71&claseVO=OperacionVO&appitemID=50255&customXsl=mainPageNoFrame.xsl&modoF4=1`
  : null);

function aMuestra(m: MuestraFila, n: Nombres, editable: boolean) {
  let items: Array<{ nombre: string; cantidad: number | null }> = [];
  try { items = JSON.parse(m.items || '[]'); } catch { /* vacío */ }
  const dias = Math.floor((Date.now() - Date.parse(m.desde)) / DIA);
  const rec = (id: number | null) => (id != null && n.records.has(id) ? { id, nombre: n.records.get(id)!.name } : null);
  const owner = m.owner_id != null ? n.users.get(m.owner_id) : undefined;
  return {
    id: m.id, oc: m.oc, oc_url: urlOcMuestra(m.oc_tx), fecha: m.fecha, proveedor: m.proveedor, descripcion: m.descripcion, items, costo: m.costo,
    owner_id: m.owner_id, duena: owner?.name ?? m.duena_nombre ?? null, unidad: unidadDe(owner),
    cargo: (m.cargo_id != null ? n.users.get(m.cargo_id)?.name : null) ?? m.cargo_nombre ?? (m.created_by != null ? n.users.get(m.created_by)?.name : null) ?? null,
    empresa: rec(m.company_id), negocio: rec(m.deal_id), pedido: rec(m.order_id),
    estado: m.estado, estado_nombre: NOMBRE_ESTADO[m.estado], desde: m.desde, dias_en_estado: dias,
    pedir_de_vuelta: m.estado === 'en_cliente' && dias > DIAS_CLIENTE,
    nota: m.nota, origen: m.origen, actualizada: m.updated_at, editable,
  };
}

export async function listarMuestras(env: Env, user: User, q: Record<string, string | undefined>) {
  const db = env.DB;
  const vis = await visiblesSql(db, user);
  await marcarPedidos(db);
  const binds: unknown[] = [];
  const w = [`m.anulada = 0`, vis];
  if (q.estado && (ESTADOS_MUESTRA as readonly string[]).includes(q.estado)) { w.push('m.estado = ?'); binds.push(q.estado); }
  if (q.duena === 'sin') w.push('m.owner_id IS NULL');
  else if (q.duena) { w.push('m.owner_id = ?'); binds.push(Number(q.duena)); }
  if (q.unidad) {
    const ks = q.unidad.split(',').filter((k) => k in UNIDADES);
    if (ks.length) w.push(ownersOfUnitsSql(ks, binds, 'm.owner_id'));
  }
  if (q.empresa) { w.push('m.company_id = ?'); binds.push(Number(q.empresa)); }
  if (q.negocio) { w.push('m.deal_id = ?'); binds.push(Number(q.negocio)); }
  if (q.desde && /^\d{4}-\d{2}-\d{2}$/.test(q.desde)) { w.push('m.fecha >= ?'); binds.push(q.desde); }
  if (q.hasta && /^\d{4}-\d{2}-\d{2}$/.test(q.hasta)) { w.push('m.fecha <= ?'); binds.push(q.hasta); }
  if (q.vuelta) { w.push("m.estado = 'en_cliente' AND m.desde < ?"); binds.push(new Date(Date.now() - DIAS_CLIENTE * DIA).toISOString()); }
  const { results } = await db.prepare(`SELECT m.* FROM muestras m WHERE ${w.join(' AND ')} ORDER BY m.fecha DESC, m.id DESC LIMIT 3000`).bind(...binds).all<MuestraFila>();
  const n = await nombres(db, results);
  const propios = editaTodas(user) ? null : await duenosPropios(db, user);
  let lista = await Promise.all(results.map(async (m) => aMuestra(m, n, await puedeEditar(db, user, m, propios))));
  // La búsqueda, sin acentos: cliente, producto, OC, proveedor, nota, dueña.
  const buscar = sinAcentos(q.q ?? '').trim();
  if (buscar) {
    lista = lista.filter((m) => sinAcentos([m.descripcion, m.oc, m.proveedor, m.nota, m.duena, m.empresa?.nombre, m.negocio?.nombre, ...m.items.map((i) => i.nombre)].join(' ')).includes(buscar));
  }
  const conteo = Object.fromEntries(ESTADOS_MUESTRA.map((e) => [e, lista.filter((m) => m.estado === e).length]));
  // Las dueñas que aparecen (para el filtro), con cuántas tiene cada una.
  const duenas = new Map<string, { id: number | null; nombre: string; unidad: string | null; n: number }>();
  for (const m of lista) {
    const k = String(m.owner_id ?? 'sin');
    const d = duenas.get(k) ?? { id: m.owner_id, nombre: m.owner_id == null ? 'Sin dueña' : m.duena ?? '?', unidad: m.unidad, n: 0 };
    d.n++;
    duenas.set(k, d);
  }
  const sync = await db.prepare("SELECT value FROM settings WHERE key = 'muestras_sync'").first<{ value: string }>();
  return {
    muestras: lista, conteo, estados: ESTADOS_MUESTRA.map((e) => ({ id: e, nombre: NOMBRE_ESTADO[e] })),
    duenas: [...duenas.values()].sort((a, b) => (a.id == null ? 1 : b.id == null ? -1 : a.nombre.localeCompare(b.nombre))),
    puede: { cargar: user.role !== 'viewer', asignar: asignaDuena(user), ve_todas: veTodasMuestras(user) },
    leido: sync ? (JSON.parse(sync.value) as { at?: string }).at ?? null : null,
  };
}
const sinAcentos = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

async function filaVisible(db: D1Database, user: User, id: number) {
  const vis = await visiblesSql(db, user);
  const m = await db.prepare(`SELECT m.* FROM muestras m WHERE m.id = ? AND ${vis}`).bind(id).first<MuestraFila>();
  if (!m) throw new HttpError(404, 'Esa muestra no está o no la ves.');
  return m;
}

export async function verMuestra(env: Env, user: User, id: number) {
  const db = env.DB;
  let m = await filaVisible(db, user, id);
  if (m.deal_id && !m.order_id && (await marcarPedidos(db, id))) m = await filaVisible(db, user, id);
  const n = await nombres(db, [m]);
  const { results: hist } = await db.prepare('SELECT at, por, origen, que, de, a FROM muestras_historial WHERE muestra_id = ? ORDER BY at DESC, id DESC LIMIT 100')
    .bind(id).all<{ at: string; por: string | null; origen: string; que: string; de: string | null; a: string | null }>();
  const editable = await puedeEditar(db, user, m);
  const { results: viajes } = await db.prepare(`SELECT e.id, e.fecha, e.muestra_viaje AS viaje, e.estado, e.destino, e.motivo, COALESCE(e.hecho_chofer, u.name) AS hecho_por
      FROM encargos e LEFT JOIN users u ON u.id = e.hecho_por WHERE e.muestra_id = ? ORDER BY e.fecha DESC, e.id DESC LIMIT 20`)
    .bind(id).all<{ id: number; fecha: string; viaje: Viaje; estado: string; destino: string; motivo: string | null; hecho_por: string | null }>();
  return {
    ...aMuestra(m, n, editable), historial: hist, puede_viaje: !m.anulada && (editable || organizaRecorridos(user)),
    viajes: viajes.map((v) => ({ ...v, viaje_nombre: VIAJES[v.viaje]?.nombre ?? v.viaje })),
  };
}

// ---------- Cambiar ----------

const texto = (v: unknown, max: number) => (v == null ? null : String(v).replace(/\s+/g, ' ').trim().slice(0, max) || null);

// Empresa y negocio: tienen que existir y verse (como en cualquier registro del Hub).
async function registro(db: D1Database, user: User, id: unknown, tipo: 'company' | 'deal') {
  if (id == null || id === '') return null;
  const rid = Number(id);
  const r = Number.isInteger(rid) ? await db.prepare('SELECT id, object_type, owner_id, name FROM records WHERE id = ? AND archived = 0').bind(rid).first<{ id: number; object_type: 'company' | 'deal'; owner_id: number | null; name: string }>() : null;
  if (!r || r.object_type !== tipo) throw new HttpError(400, tipo === 'company' ? 'Esa empresa no está.' : 'Ese negocio no está.');
  if (!(await puedeVer(db, user, r))) throw new HttpError(403, tipo === 'company' ? 'Esa empresa no la ves.' : 'Ese negocio no lo ves.');
  return r;
}
async function usuarioActivo(db: D1Database, id: unknown) {
  if (id == null || id === '') return null;
  const u = await db.prepare('SELECT id, name FROM users WHERE id = ? AND active = 1 AND deleted_at IS NULL').bind(Number(id)).first<{ id: number; name: string }>();
  if (!u) throw new HttpError(400, 'Esa persona no es usuaria activa del Hub.');
  return u;
}
// La empresa del negocio (la primera asociada), para completarla si no se eligió.
async function empresaDelNegocio(db: D1Database, dealId: number) {
  return (await db.prepare("SELECT to_id FROM associations WHERE from_id = ? AND to_type = 'company' ORDER BY is_primary DESC LIMIT 1").bind(dealId).first<{ to_id: number }>())?.to_id ?? null;
}

const quien = (ctx: Ctx) => ctx.actor?.name ?? ctx.user.name;
function hist(db: D1Database, ctx: Ctx | null, id: number, que: string, de?: string | null, a?: string | null, at = now()) {
  return db.prepare('INSERT INTO muestras_historial (muestra_id, at, user_id, por, origen, que, de, a) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, at, ctx?.user.id ?? null, ctx ? quien(ctx) : null, ctx ? origenDe(ctx) : 'auto', que, de ?? null, a ?? null);
}

// Cargar una a mano. `descripcion` (qué es, para quién) es lo único obligatorio.
export async function crearMuestra(env: Env, ctx: Ctx, b: Record<string, unknown>) {
  const db = env.DB, user = ctx.user;
  soloRecorridos(user);
  if (user.role === 'viewer') throw new HttpError(403, 'Con permiso «Solo mira» no se cargan muestras.');
  const descripcion = texto(b.descripcion, 300);
  if (!descripcion) throw new HttpError(400, 'Contá qué muestra es (y para quién).');
  const items = limpiarItems(b.items);
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(String(b.fecha ?? '')) ? String(b.fecha) : hoyBA();
  const estado = (ESTADOS_MUESTRA as readonly string[]).includes(String(b.estado)) ? String(b.estado) as EstadoMuestra : 'en_formas';
  if (estado === 'pedido') throw new HttpError(400, '«Terminó en pedido» se pone solo, cuando el negocio de la muestra tiene un pedido.');
  const costo = b.costo == null || b.costo === '' ? null : Number(b.costo);
  if (costo != null && (!Number.isFinite(costo) || costo < 0)) throw new HttpError(400, 'El costo tiene que ser un número.');
  // La dueña: ella misma, salvo que la elija quien puede asignar (o el back office, a quien atiende).
  let owner: number | null = user.id;
  if (b.owner_id !== undefined) {
    const u = b.owner_id === null || b.owner_id === '' ? null : await usuarioActivo(db, b.owner_id);
    const propios = await duenosPropios(db, user);
    if (!asignaDuena(user) && (u == null || (u.id !== user.id && !propios?.has(u.id)))) throw new HttpError(403, 'La dueña de una muestra la asignan los administradores y Back office.');
    owner = u?.id ?? null;
  }
  const deal = await registro(db, user, b.deal_id, 'deal');
  const company = (await registro(db, user, b.company_id, 'company')) ?? (deal ? { id: await empresaDelNegocio(db, deal.id) } : null);
  const at = now();
  const r = await db.prepare(`INSERT INTO muestras (fecha, proveedor, descripcion, items, costo, owner_id, owner_manual, company_id, deal_id, estado, desde, nota, origen, created_by, created_at, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, 'manual', ?, ?, ?, ?) RETURNING id`)
    .bind(fecha, texto(b.proveedor, 120), descripcion, JSON.stringify(items), costo, owner, company?.id ?? null, deal?.id ?? null, estado, at, texto(b.nota, 600), user.id, at, user.id, at)
    .first<{ id: number }>();
  const id = r!.id;
  await hist(db, ctx, id, 'La cargó a mano', null, NOMBRE_ESTADO[estado], at).run();
  if (deal) await marcarPedidos(db, id);
  return verMuestra(env, user, id);
}
function limpiarItems(v: unknown) {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 30).map((x) => {
    const o = (x ?? {}) as Record<string, unknown>;
    const c = Number(o.cantidad);
    return { nombre: texto(o.nombre, 160) ?? '', cantidad: Number.isFinite(c) && c > 0 ? c : null };
  }).filter((i) => i.nombre);
}

// Cambiar una: estado, nota, empresa, negocio, dueña y, en las cargadas a mano, qué es. `antes`: la fecha de la última
// versión que vio la pantalla; si otra persona la cambió en el medio, 409 con lo vigente.
export async function editarMuestra(env: Env, ctx: Ctx, id: number, b: Record<string, unknown>) {
  const db = env.DB, user = ctx.user;
  const m = await filaVisible(db, user, id);
  if (!(await puedeEditar(db, user, m))) throw new HttpError(403, user.role === 'viewer' ? 'Con permiso «Solo mira» no se cambian muestras.' : 'Esta muestra es de otra vendedora: la cambian ella, Back office y los administradores.');
  if (b.antes !== undefined && b.antes !== m.updated_at) {
    throw new HttpError(409, 'Otra persona cambió esta muestra recién. Mirá cómo quedó y volvé a intentar.', { vigente: await verMuestra(env, user, id) });
  }
  const at = now();
  const sets: string[] = [], vals: unknown[] = [], h: D1PreparedStatement[] = [];
  const set = (c: string, v: unknown) => { sets.push(`${c} = ?`); vals.push(v); };
  if (b.estado !== undefined && b.estado !== m.estado) {
    if (!(ESTADOS_MUESTRA as readonly string[]).includes(String(b.estado))) throw new HttpError(400, 'Estado inválido.');
    if (b.estado === 'pedido' && !m.order_id) throw new HttpError(400, '«Terminó en pedido» se pone solo: atale a la muestra el negocio que terminó en pedido.');
    set('estado', b.estado); set('desde', at);
    h.push(hist(db, ctx, id, 'Cambió el estado', NOMBRE_ESTADO[m.estado], NOMBRE_ESTADO[b.estado as EstadoMuestra], at));
  }
  if (b.nota !== undefined) {
    const nota = texto(b.nota, 600);
    if (nota !== m.nota) { set('nota', nota); h.push(hist(db, ctx, id, 'Cambió la nota', m.nota, nota, at)); }
  }
  if (b.owner_id !== undefined && (b.owner_id === '' ? null : b.owner_id) !== m.owner_id) {
    if (!asignaDuena(user)) throw new HttpError(403, 'La dueña de una muestra la asignan los administradores y Back office.');
    const u = b.owner_id === null || b.owner_id === '' ? null : await usuarioActivo(db, b.owner_id);
    if ((u?.id ?? null) !== m.owner_id) {
      const n = await nombres(db, [m]);
      set('owner_id', u?.id ?? null); set('owner_manual', 1);
      h.push(hist(db, ctx, id, 'Cambió la dueña', (m.owner_id != null ? n.users.get(m.owner_id)?.name : null) ?? m.duena_nombre ?? 'Sin dueña', u?.name ?? 'Sin dueña', at));
    }
  }
  let atoNegocio = false;
  if (b.deal_id !== undefined) {
    const d = await registro(db, user, b.deal_id, 'deal');
    if ((d?.id ?? null) !== m.deal_id) {
      set('deal_id', d?.id ?? null); atoNegocio = !!d;
      h.push(hist(db, ctx, id, d ? 'La ató al negocio' : 'La desató del negocio', null, d?.name ?? null, at));
      // Sin empresa elegida, la del negocio.
      if (d && b.company_id === undefined && m.company_id == null) {
        const c = await empresaDelNegocio(db, d.id);
        if (c) { set('company_id', c); h.push(hist(db, ctx, id, 'La ató a la empresa del negocio', null, (await db.prepare('SELECT name FROM records WHERE id = ?').bind(c).first<{ name: string }>())?.name ?? null, at)); }
      }
    }
  }
  if (b.company_id !== undefined) {
    const c = await registro(db, user, b.company_id, 'company');
    if ((c?.id ?? null) !== m.company_id) { set('company_id', c?.id ?? null); h.push(hist(db, ctx, id, c ? 'La ató a la empresa' : 'La desató de la empresa', null, c?.name ?? null, at)); }
  }
  // En las cargadas a mano se corrige qué es.
  if (m.origen === 'manual') {
    if (b.descripcion !== undefined) { const d = texto(b.descripcion, 300); if (!d) throw new HttpError(400, 'Contá qué muestra es.'); if (d !== m.descripcion) set('descripcion', d); }
    if (b.items !== undefined) set('items', JSON.stringify(limpiarItems(b.items)));
    if (b.proveedor !== undefined) set('proveedor', texto(b.proveedor, 120));
    if (b.costo !== undefined) { const c = b.costo == null || b.costo === '' ? null : Number(b.costo); if (c != null && (!Number.isFinite(c) || c < 0)) throw new HttpError(400, 'El costo tiene que ser un número.'); set('costo', c); }
  }
  if (sets.length) {
    set('updated_by', user.id); set('updated_at', at);
    await db.batch([db.prepare(`UPDATE muestras SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, id), ...h]);
  }
  if (atoNegocio) await marcarPedidos(db, id);
  return verMuestra(env, user, id);
}

// Mover o asignar varias de una vez (la lista, «Pasarlas a…»): hasta 300. Primero se controla todo; si una no se puede, no se
// cambia ninguna.
export async function moverMuestras(env: Env, ctx: Ctx, b: Record<string, unknown>) {
  const db = env.DB, user = ctx.user;
  const ids = Array.isArray(b.ids) ? [...new Set(b.ids.map(Number))] : [];
  if (!ids.length || ids.length > LOTE || !ids.every(Number.isInteger)) throw new HttpError(400, `Elegí entre 1 y ${LOTE} muestras.`);
  const cambiaEstado = b.estado !== undefined, cambiaDuena = b.owner_id !== undefined;
  if (!cambiaEstado && !cambiaDuena) throw new HttpError(400, 'Nada para cambiar: decí el estado o la dueña.');
  if (cambiaEstado && (!(ESTADOS_MUESTRA as readonly string[]).includes(String(b.estado)) || b.estado === 'pedido')) throw new HttpError(400, 'Estado inválido («Terminó en pedido» se pone solo).');
  if (cambiaDuena && !asignaDuena(user)) throw new HttpError(403, 'La dueña de una muestra la asignan los administradores y Back office.');
  const u = cambiaDuena && b.owner_id !== null && b.owner_id !== '' ? await usuarioActivo(db, b.owner_id) : null;
  const vis = await visiblesSql(db, user);
  const { results } = await db.prepare(`SELECT m.* FROM muestras m WHERE m.id IN (SELECT value FROM json_each(?)) AND ${vis}`).bind(JSON.stringify(ids)).all<MuestraFila>();
  if (results.length !== ids.length) throw new HttpError(404, 'Alguna de esas muestras no está o no la ves.');
  const propios = editaTodas(user) ? null : await duenosPropios(db, user);
  for (const m of results) if (!(await puedeEditar(db, user, m, propios))) throw new HttpError(403, `La muestra ${m.oc ?? m.descripcion} es de otra vendedora: no se cambió ninguna.`);
  const antes = (b.antes && typeof b.antes === 'object' ? b.antes : {}) as Record<string, string>;
  const vigentes = results.filter((m) => antes[m.id] !== undefined && antes[m.id] !== m.updated_at);
  if (vigentes.length) throw new HttpError(409, 'Otra persona movió alguna de estas muestras recién. Mirá cómo quedaron y volvé a intentar.', { vigentes: vigentes.map((m) => m.id) });
  const at = now(), stmts: D1PreparedStatement[] = [];
  const n = cambiaDuena ? await nombres(db, results) : null;
  let cambiadas = 0;
  for (const m of results) {
    const sets: string[] = [], vals: unknown[] = [];
    if (cambiaEstado && b.estado !== m.estado) {
      sets.push('estado = ?', 'desde = ?'); vals.push(b.estado, at);
      stmts.push(hist(db, ctx, m.id, 'Cambió el estado', NOMBRE_ESTADO[m.estado], NOMBRE_ESTADO[b.estado as EstadoMuestra], at));
    }
    if (cambiaDuena && (u?.id ?? null) !== m.owner_id) {
      sets.push('owner_id = ?', 'owner_manual = 1'); vals.push(u?.id ?? null);
      stmts.push(hist(db, ctx, m.id, 'Cambió la dueña', (m.owner_id != null ? n!.users.get(m.owner_id)?.name : null) ?? m.duena_nombre ?? 'Sin dueña', u?.name ?? 'Sin dueña', at));
    }
    if (!sets.length) continue;
    cambiadas++;
    stmts.push(db.prepare(`UPDATE muestras SET ${sets.join(', ')}, updated_by = ?, updated_at = ? WHERE id = ?`).bind(...vals, user.id, at, m.id));
  }
  for (let i = 0; i < stmts.length; i += 90) await db.batch(stmts.slice(i, i + 90));
  return { ok: true, cambiadas };
}

// ---------- Terminó en pedido ----------

// Las muestras atadas a un negocio que ya tiene un pedido pasan solas a «Terminó en pedido», con el pedido (pedido de
// Rodrigo: «si post cargar la muestra le relacionan un negocio y ese negocio ya tiene un pedido cargado, también que lo
// tome»). Una sola vez por muestra: si después alguien la mueve a otro estado, queda como la dejó (el pedido sigue anotado).
export async function marcarPedidos(db: D1Database, soloId?: number) {
  const { results } = await db.prepare(`SELECT m.id, m.estado, p.id AS pedido, p.name AS nombre FROM muestras m
      JOIN associations a ON a.from_id = m.deal_id AND a.to_type = 'order'
      JOIN records p ON p.id = a.to_id AND p.object_type = 'order' AND p.archived = 0
    WHERE m.deal_id IS NOT NULL AND m.order_id IS NULL AND m.anulada = 0${soloId ? ' AND m.id = ?' : ''}
    GROUP BY m.id`).bind(...(soloId ? [soloId] : [])).all<{ id: number; estado: EstadoMuestra; pedido: number; nombre: string }>();
  if (!results.length) return 0;
  const at = now();
  const stmts = results.flatMap((r) => [
    db.prepare("UPDATE muestras SET order_id = ?, estado = 'pedido', desde = ?, updated_at = ? WHERE id = ? AND order_id IS NULL").bind(r.pedido, at, at, r.id),
    hist(db, null, r.id, `Su negocio terminó en pedido: ${r.nombre}`, NOMBRE_ESTADO[r.estado], NOMBRE_ESTADO.pedido, at),
  ]);
  for (let i = 0; i < stmts.length; i += 90) await db.batch(stmts.slice(i, i + 90));
  return results.length;
}

// ---------- Viajes (Recorridos) ----------

// Los tres viajes de una muestra, con el estado en que queda cuando el encargo se hace: retirarla del proveedor (queda «En
// Formas»), llevarla al cliente («En el cliente») y retirarla del cliente («Devuelta»). El encargo es uno común de Recorridos
// (Logística lo ve en el cronograma y el chofer en su app, con el renglón marcado como muestra y el N° de la OC); además queda
// atado a la muestra (`encargos.muestra_id`). Se pide desde la muestra («Retirar del proveedor»…) o con `muestra_viaje`.
export type Viaje = 'retirar_proveedor' | 'llevar_cliente' | 'retirar_cliente';
export const VIAJES: Record<Viaje, { nombre: string; lleva: boolean; queda: EstadoMuestra }> = {
  retirar_proveedor: { nombre: 'Retirar del proveedor', lleva: false, queda: 'en_formas' },
  llevar_cliente: { nombre: 'Llevar al cliente', lleva: true, queda: 'en_cliente' },
  retirar_cliente: { nombre: 'Retirar del cliente', lleva: false, queda: 'devuelta' },
};
export const esViaje = (v: unknown): v is Viaje => typeof v === 'string' && v in VIAJES;

// La muestra para un viaje: la tiene que poder cambiar quien lo pide (la dueña, Back office, los administradores, quien la
// cargó), salvo quien organiza el recorrido, que puede pedir el viaje de cualquiera que vea.
export async function muestraParaViaje(db: D1Database, user: User, id: unknown, viaje: unknown) {
  if (!esViaje(viaje)) throw new HttpError(400, 'El viaje es retirar_proveedor, llevar_cliente o retirar_cliente.');
  const m = await filaVisible(db, user, Number(id));
  if (m.anulada) throw new HttpError(400, 'Esa muestra ya no está activa en Finnegans.');
  if (!organizaRecorridos(user) && !(await puedeEditar(db, user, m))) throw new HttpError(403, 'El viaje de esta muestra lo piden su dueña, Back office o Logística.');
  return m;
}

// Lo que se propone para el encargo: el renglón (qué es, marcado como muestra, con el N° de OC), el destino (para retirar del
// proveedor, la empresa del CRM que se llama como el proveedor; para el cliente, la empresa de la muestra) y el negocio.
export async function propuestaViaje(env: Env, user: User, id: number, viaje: unknown) {
  const db = env.DB;
  const m = await muestraParaViaje(db, user, id, viaje);
  const v = VIAJES[viaje as Viaje];
  let items: Array<{ nombre: string; cantidad: number | null }> = [];
  try { items = JSON.parse(m.items || '[]'); } catch { /* vacío */ }
  const cant = items.length === 1 ? items[0].cantidad : null;
  const que = [items.length === 1 ? items[0].nombre : null, m.descripcion].filter(Boolean).join(' · ').slice(0, 200);
  const renglon = { cant, que, pdv: null, muestra: true, ...(m.oc ? { codigo: `OC ${m.oc}`.slice(0, 60) } : {}) };
  let destino: { tipo: 'empresa'; key: string; nombre: string; direccion: string | null; detalle: string | null; lugar_id: null; company_id: number } | null = null;
  const empresa = viaje === 'retirar_proveedor' ? await proveedorEnCrm(db, m.proveedor) : m.company_id;
  if (empresa) {
    const c = await db.prepare(`SELECT id, name, json_extract(props, '$.address') AS address, json_extract(props, '$.city') AS city FROM records WHERE id = ? AND archived = 0`)
      .bind(empresa).first<{ id: number; name: string; address: string | null; city: string | null }>();
    if (c) destino = { tipo: 'empresa', key: `c:${c.id}`, nombre: c.name, direccion: [c.address, c.city].filter(Boolean).join(', ') || null, detalle: viaje === 'retirar_proveedor' ? 'Proveedor' : 'Cliente', lugar_id: null, company_id: c.id };
  }
  // El negocio, si quien lo pide lo ve (Logística puede no verlo): el encargo queda atado a él.
  const deal = m.deal_id ? await db.prepare('SELECT id, object_type, owner_id FROM records WHERE id = ? AND archived = 0').bind(m.deal_id).first<{ id: number; object_type: 'deal'; owner_id: number | null }>() : null;
  const recordId = deal && (await puedeVer(db, user, deal).catch(() => false)) ? deal.id : null;
  return {
    viaje, viaje_nombre: v.nombre, queda: v.queda, queda_nombre: NOMBRE_ESTADO[v.queda],
    llevar: v.lleva ? [renglon] : [], retirar: v.lleva ? [] : [renglon],
    destino, record_id: recordId, notas: `Muestra${m.oc ? ` de la OC ${m.oc}` : ''}${m.proveedor && viaje === 'retirar_proveedor' ? ` (${m.proveedor})` : ''}.`,
  };
}
// El proveedor de la OC en el CRM: una empresa marcada como proveedor con ese nombre (sin «S.A.», acentos ni mayúsculas).
async function proveedorEnCrm(db: D1Database, proveedor: string | null) {
  const limpio = (x: string) => normNombre(x.replace(/\./g, '')).replace(/\b(sa|srl|sas|saic|sacif|sociedad anonima)\b/g, '').replace(/\s+/g, ' ').trim();
  const n = limpio(proveedor ?? '');
  if (n.length < 3) return null;
  const { results } = await db.prepare(`SELECT id, name FROM records WHERE object_type = 'company' AND archived = 0 AND ${esProveedorSql('records')}
    AND name LIKE ? LIMIT 50`).bind(likeContiene(n.split(' ').join('%'))).all<{ id: number; name: string }>();
  return results.find((r) => limpio(r.name) === n)?.id ?? (results.length === 1 ? results[0].id : null);
}

// Al cargar el encargo: queda atado a la muestra y se anota en su historial.
export async function anotarViaje(db: D1Database, ctx: Ctx, muestraId: number, viaje: Viaje, encargo: { id: number; fecha: string; destino: string }) {
  await db.batch([
    db.prepare('UPDATE encargos SET muestra_id = ?, muestra_viaje = ? WHERE id = ?').bind(muestraId, viaje, encargo.id),
    hist(db, ctx, muestraId, `Pidió el viaje «${VIAJES[viaje].nombre}» a ${encargo.destino} para el ${encargo.fecha.split('-').reverse().slice(0, 2).join('/')}`),
  ]);
}

// Un encargo cargado en Recorridos (o desde la app del chofer o el conector) con un renglón marcado «muestra», sin pasar por la
// muestra (pedido de Rodrigo del 10/12/2026: «cuando cargas una nueva muestra en recorridos, automaticamente aparece en
// muestras?»). Se ata a la muestra de la OC si el renglón trae su número (N° 12345, «OC 12345»); si no, se crea una a mano a
// nombre de quien pidió el encargo. El viaje sale del renglón: llevar → «Llevar al cliente»; retirar de un proveedor (o de
// un lugar que no es una empresa del CRM) → «Retirar del proveedor»; retirar de un cliente → «Retirar del cliente». Una
// muestra por encargo: la del primer renglón marcado.
export async function muestraDeEncargo(db: D1Database, ctx: Ctx, e: {
  id: number; fecha: string; destino: string; user_id: number; company_id: number | null; record_id: number | null;
  llevar: Array<{ que: string; cant: number | null; muestra?: boolean; codigo?: string | null }>; retirar: Array<{ que: string; cant: number | null; muestra?: boolean; codigo?: string | null }>;
}) {
  const lleva = e.llevar.find((i) => i.muestra), retira = e.retirar.find((i) => i.muestra);
  const r = lleva ?? retira;
  if (!r) return null;
  let viaje: Viaje = 'llevar_cliente';
  if (!lleva) {
    const prov = e.company_id ? await db.prepare(`SELECT ${esProveedorSql('records')} AS t FROM records WHERE id = ?`).bind(e.company_id).first<{ t: number }>() : null;
    viaje = !e.company_id || prov?.t ? 'retirar_proveedor' : 'retirar_cliente';
  }
  // La muestra de la OC, si el renglón trae el número.
  const num = String(r.codigo ?? '').match(/\d{2,}/)?.[0];
  let id = num ? (await db.prepare("SELECT id FROM muestras WHERE oc = ? AND anulada = 0 ORDER BY fecha DESC, id DESC LIMIT 1").bind(`OC ${Number(num)}`).first<{ id: number }>())?.id ?? null : null;
  if (!id) {
    // Una nueva, cargada a mano: dónde está ahora (antes del viaje) y de quién es.
    const estado: EstadoMuestra = viaje === 'retirar_proveedor' ? 'pedida' : viaje === 'retirar_cliente' ? 'en_cliente' : 'en_formas';
    const cliente = viaje !== 'retirar_proveedor' && e.company_id ? e.company_id : null;
    const deal = e.record_id ? await db.prepare("SELECT id FROM records WHERE id = ? AND object_type = 'deal'").bind(e.record_id).first<{ id: number }>() : null;
    // Desde cuándo está así: lo de antes del encargo (si no, el viaje hecho no la movería: viajesHechos).
    const at = (await db.prepare('SELECT created_at FROM encargos WHERE id = ?').bind(e.id).first<{ created_at: string }>())?.created_at ?? now();
    const fila = await db.prepare(`INSERT INTO muestras (fecha, proveedor, descripcion, items, owner_id, owner_manual, company_id, deal_id, estado, desde, nota, origen, created_by, created_at, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, 'manual', ?, ?, ?, ?) RETURNING id`)
      .bind(at.slice(0, 10), viaje === 'retirar_proveedor' ? e.destino.slice(0, 120) : null, (r.que || 'Muestra').slice(0, 300), JSON.stringify(r.que ? [{ nombre: r.que.slice(0, 160), cantidad: r.cant }] : []),
        e.user_id, cliente, deal?.id ?? null, estado, at, r.codigo ? `N° ${r.codigo}`.slice(0, 600) : null, ctx.user.id, at, ctx.user.id, at).first<{ id: number }>();
    id = fila!.id;
    await hist(db, ctx, id, 'La cargó desde un encargo de Recorridos', null, NOMBRE_ESTADO[estado], at).run();
    if (deal) await marcarPedidos(db, id);
  }
  await anotarViaje(db, ctx, id, viaje, e);
  return { id, viaje };
}

// Encargos de muestras que quedaron hechos (los marca Logística en el Hub o el chofer en su app): la muestra pasa al estado del
// viaje. No se toca si terminó en pedido, si se regaló o si ya está en ese estado; si el encargo es más viejo que el último
// cambio de estado de la muestra (alguien la movió a mano después), tampoco.
export async function viajesHechos(db: D1Database, encargoIds: number[], por: string | null) {
  if (!encargoIds.length) return 0;
  const { results } = await db.prepare(`SELECT e.id, e.muestra_id, e.muestra_viaje, e.destino, m.estado FROM encargos e JOIN muestras m ON m.id = e.muestra_id
    WHERE e.id IN (SELECT value FROM json_each(?)) AND e.estado = 'hecho' AND e.muestra_viaje IS NOT NULL AND m.anulada = 0 AND e.created_at >= m.desde`)
    .bind(JSON.stringify(encargoIds)).all<{ id: number; muestra_id: number; muestra_viaje: Viaje; destino: string; estado: EstadoMuestra }>();
  const at = now(), stmts: D1PreparedStatement[] = [];
  for (const r of results) {
    const v = VIAJES[r.muestra_viaje];
    if (!v || ['pedido', 'regalada', v.queda].includes(r.estado)) continue;
    stmts.push(db.prepare('UPDATE muestras SET estado = ?, desde = ?, updated_at = ? WHERE id = ?').bind(v.queda, at, at, r.muestra_id));
    stmts.push(db.prepare("INSERT INTO muestras_historial (muestra_id, at, por, origen, que, de, a) VALUES (?, ?, ?, 'auto', ?, ?, ?)")
      .bind(r.muestra_id, at, por, `Se hizo el viaje «${v.nombre}» (${r.destino})`, NOMBRE_ESTADO[r.estado], NOMBRE_ESTADO[v.queda]));
  }
  if (stmts.length) await db.batch(stmts);
  return stmts.length / 2;
}

// ---------- Aviso de los 30 días ----------

// Las muestras que llevan más de 30 días en el cliente: un aviso en la campanita a su dueña («pedila de vuelta»), una sola vez
// por cada vez que la muestra va al cliente (`avisada_desde`). No sale por mail. Corre a las 9:30 de los días hábiles.
export async function avisarVueltas(db: D1Database) {
  const limite = new Date(Date.now() - DIAS_CLIENTE * DIA).toISOString();
  const { results } = await db.prepare(`SELECT m.id, m.owner_id, m.descripcion, m.desde, c.name AS empresa FROM muestras m LEFT JOIN records c ON c.id = m.company_id
    WHERE m.estado = 'en_cliente' AND m.anulada = 0 AND m.owner_id IS NOT NULL AND m.desde < ? AND (m.avisada_desde IS NULL OR m.avisada_desde <> m.desde)
      AND EXISTS (SELECT 1 FROM users u WHERE u.id = m.owner_id AND u.active = 1 AND u.deleted_at IS NULL) LIMIT 200`)
    .bind(limite).all<{ id: number; owner_id: number; descripcion: string; desde: string; empresa: string | null }>();
  if (!results.length) return 0;
  const at = now();
  const stmts = results.flatMap((m) => {
    const dias = Math.floor((Date.now() - Date.parse(m.desde)) / DIA);
    const detalle = `${m.descripcion.slice(0, 160)}${m.empresa ? ` (${m.empresa})` : ''}: hace ${dias} días que la tiene el cliente. Pedila de vuelta.`;
    return [
      db.prepare("INSERT INTO avisos (user_id, kind, muestra_id, detalle, sent_at, error) VALUES (?, 'muestra_vuelta', ?, ?, ?, 'solo en el Hub')").bind(m.owner_id, m.id, detalle.slice(0, 300), at),
      db.prepare('UPDATE muestras SET avisada_desde = desde WHERE id = ?').bind(m.id),
    ];
  });
  for (let i = 0; i < stmts.length; i += 90) await db.batch(stmts.slice(i, i + 90));
  return results.length;
}

// ---------- Lectura de Finnegans ----------

// Las siglas y nombres con que Carmen, Michela y Compras marcan de quién es la muestra en la descripción de la OC (las de
// Formas Studio, relevadas el 22/10/2026), con el nombre de la vendedora. Las siglas de dos letras cuentan solo pegadas a
// «muestra(s)» o al principio o al final de la descripción; los nombres, en cualquier lugar. Los de dos palabras primero.
const SIGLAS: Record<string, string> = {
  MF: 'Mili Formosa', MILI: 'Mili Formosa', EMILIA: 'Mili Formosa',
  CD: 'Carmen Donoso', CARMEN: 'Carmen Donoso',
  SA: 'Sonia Andersen', SONIA: 'Sonia Andersen',
  AN: 'Alejandra Alvarez Noms', NOMS: 'Alejandra Alvarez Noms', ALE: 'Alejandra Alvarez Noms',
  'ALE SALAS': 'Alejandra Salas Vetre', 'ALE MANSILLA': 'Alejandra Mansilla',
  AA: 'Andrea Antelo', ANDRE: 'Andrea Antelo', ANDREA: 'Andrea Antelo',
  VA: 'Valeria Andrade', VALE: 'Valeria Andrade', VALERIA: 'Valeria Andrade',
  ADRI: 'Adriana Dal Maso', ADRIANA: 'Adriana Dal Maso',
  RODRIGO: 'Rodrigo Mateus',
};
const EMPRESAS: Record<string, string> = { FORMASPUBLICITARIASSA: 'EMPRE01', FPDEMO: '7' };
const MUESTRA = /muestr/i;
const PEDIDO = /\b(PEDVTA[A-Z]*\s*-?\s*\d{3,6}|PDV\s*-?\s*\d{3,6})/i;
const PERSONAL = /\bpersonal(es)?\b/i;
const TEXTOS = ['DESCRIPCION', 'DESCITEM', 'PRODUCTO', 'COMPROBANTEADICIONAL', 'IDENTIFICACIONEXTERNA'] as const;

export const normNombre = (s: unknown) => String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const normCodigo = (s: unknown) => String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const limpio = (v: unknown, n = 300) => String(v ?? '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim().slice(0, n);

export function sigla(desc: string) {
  const tokens = normNombre(desc).toUpperCase().split(' ').filter(Boolean);
  const esMuestra = tokens.map((t) => t.startsWith('MUESTR') || t === 'MUSTRA');
  for (let i = 0; i < tokens.length; i++) {
    const par = tokens.slice(i, i + 2).join(' ');
    if (SIGLAS[par]) return SIGLAS[par];
    const t = tokens[i];
    if (!SIGLAS[t]) continue;
    if (t.length > 2 || i === 0 || i === tokens.length - 1 || [i - 1, i + 1].some((j) => j >= 0 && j < tokens.length && esMuestra[j])) return SIGLAS[t];
  }
  return '';
}
// Un nombre de Finnegans → un usuario del Hub: el nombre igual o, si no, nombre y apellido (primera y última palabra) en el
// nombre del usuario.
export function usuarioPorNombre(nombre: string, users: Array<{ id: number; name: string }>) {
  const n = normNombre(nombre);
  if (!n) return null;
  const igual = users.find((u) => normNombre(u.name) === n);
  if (igual) return igual;
  const t = n.split(' ');
  if (t.length < 2) return null;
  const [pri, ult] = [t[0], t[t.length - 1]];
  const cand = users.filter((u) => { const w = normNombre(u.name).split(' '); return w.includes(pri) && w.includes(ult); });
  return cand.length === 1 ? cand[0] : null;
}
// De quién es: [usuario o null, nombre como figura]. La sigla y el VENDEDOR valen aunque no sean usuarios del Hub (quedan
// con su nombre); quien la cargó, solo si es usuario (Compras no es dueña de nada).
export function duenaDe(desc: string, vendedor: unknown, cargo: unknown, users: Array<{ id: number; name: string }>): [{ id: number; name: string } | null, string] {
  for (const [nombre, siempre] of [[sigla(desc), true], [limpio(vendedor, 80), true], [limpio(cargo, 80), false]] as const) {
    if (!nombre) continue;
    const u = usuarioPorNombre(nombre, users);
    if (u || siempre) return [u, nombre];
  }
  return [null, ''];
}
function itemDe(r: Record<string, unknown>) {
  const producto = limpio(r.PRODUCTO, 120), detalle = limpio(r.DESCITEM, 160);
  const resto = detalle.replace(/\bmuestr\w*|\bsimple\b|[^\p{L}\p{N}]+/giu, ' ').trim();
  if (MUESTRA.test(producto)) return detalle && resto ? detalle : producto || 'Sin detalle';
  return (producto + (resto && !normNombre(producto).includes(normNombre(detalle)) ? ` · ${detalle}` : '')) || 'Sin detalle';
}
const fechaDe = (f: unknown) => { const m = String(f ?? '').match(/^(\d{1,2})-(\d{1,2})-(\d{4})/); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null; };
const numero = (v: unknown) => { const n = Number(v); return v == null || v === '' || !Number.isFinite(n) ? null : n; };
const proveedorLindo = (p: unknown) => {
  const t = limpio(p, 60);
  if (t !== t.toUpperCase()) return t;
  const soc = new Set(['S', 'R', 'L', 'H', 'SA', 'SRL', 'SAS', 'SH', 'SAU']);
  return t.split(' ').map((w) => (w.includes('.') || soc.has(w) ? w : w.charAt(0) + w.slice(1).toLowerCase())).join(' ');
};

export interface MuestraOc { oc_id: string; oc: string; oc_tx: number | null; fecha: string; proveedor: string; descripcion: string; items: Array<{ nombre: string; cantidad: number | null }>; costo: number | null; owner_id: number | null; duena_nombre: string; cargo_id: number | null; cargo_nombre: string }
// Las filas del informe → las muestras (una por OC), y las OC que estaban y ya no son muestra (anuladas o con pedido).
export function armarMuestras(filas: Array<Record<string, unknown>>, users: Array<{ id: number; name: string }>) {
  const ocs = new Map<string, Array<Record<string, unknown>>>();
  for (const r of filas) {
    const emp = EMPRESAS[normCodigo(r.EMPRESA)];
    if (!emp || r.TRANSACCIONID == null || r.TRANSACCIONID === '' || !fechaDe(r.FECHA)) continue;
    const k = `${emp}:${r.TRANSACCIONID}`;
    (ocs.get(k) ?? ocs.set(k, []).get(k)!).push(r);
  }
  const muestras: MuestraOc[] = [], noSon: string[] = [];
  for (const [oc_id, fs] of ocs) {
    const textos = fs.flatMap((f) => TEXTOS.map((c) => limpio(f[c])));
    if (!textos.some((t) => MUESTRA.test(t))) continue;
    const r0 = fs[0];
    if (normCodigo(r0.ESTADO) !== 'ACTIVA' || textos.some((t) => PEDIDO.test(t) || PERSONAL.test(t))) { noSon.push(oc_id); continue; }
    const desc = limpio(r0.DESCRIPCION, 200);
    const [duena, nombre] = duenaDe(desc, r0.VENDEDOR, r0.NOMBREUSUARIOALTA, users);
    const cargo = limpio(r0.NOMBREUSUARIOALTA, 80);
    const costos = fs.map((f) => numero(f.IMPORTEMONPRINCIPAL)).filter((c): c is number => c != null);
    const num = limpio(r0.DOCNROINT, 40).match(/(\d+)/)?.[1];
    muestras.push({
      oc_id, oc: num ? `OC ${Number(num)}` : limpio(r0.IDENTIFICACIONEXTERNA, 40) || oc_id, oc_tx: numero(r0.TRANSACCIONID), fecha: fechaDe(r0.FECHA)!,
      proveedor: proveedorLindo(r0.PROVEEDOR), descripcion: desc, items: fs.map((f) => ({ nombre: itemDe(f), cantidad: numero(f.CANTIDAD) })),
      costo: costos.length ? Math.round(costos.reduce((a, b) => a + b, 0) * 100) / 100 : null,
      owner_id: duena?.id ?? null, duena_nombre: duena ? '' : nombre, cargo_id: usuarioPorNombre(cargo, users)?.id ?? null, cargo_nombre: cargo,
    });
  }
  return { muestras, noSon };
}

// La tarea de cada hora (index.ts, a los :30 con las OC, en horario de trabajo): el informe ANALISISORDENESCOMPRA de las dos
// empresas de los últimos días (7; la primera vez 30; de noche 45), en tramos de 31 días, una consulta por tramo. Suma las
// muestras nuevas y actualiza lo que viene de Finnegans (sin tocar estado, nota, cliente ni una dueña elegida a mano). Las
// más viejas las trae la importación de Formas Studio. Devuelve solo cantidades (el repo es público).
export async function sincronizarMuestras(env: Env, opts: { dias?: number; budget?: Budget } = {}) {
  const db = env.DB;
  const b = opts.budget ?? Budget.of(env);
  const antes = await db.prepare("SELECT value FROM settings WHERE key = 'muestras_sync'").first<{ value: string }>();
  const dias = Math.min(Math.max(opts.dias ?? (antes ? 7 : 30), 1), 400);
  const token = await finnegansToken(env, b);
  if (!token) return { error: 'Faltan FINNEGANS_CLIENT_ID y FINNEGANS_CLIENT_SECRET.' };
  const filas: Array<Record<string, unknown>> = [];
  for (let d = dias; d >= 0; d -= 31) {
    const desde = hoyBA(d), hasta = hoyBA(Math.max(d - 30, 0));
    const r = await fin<Array<Record<string, unknown>>>(env, token, 'reports/ANALISISORDENESCOMPRA', {
      PARAMWEBREPORT_Empresa: `[${Object.values(EMPRESAS).join(',')}]`, PARAMWEBREPORT_FechaDesde: desde, PARAMWEBREPORT_FechaHasta: hasta,
      PARAMWEBREPORT_IncluirConceptosCalculados: 'false',
    }, b);
    if (Array.isArray(r)) filas.push(...r.filter((f) => { const x = fechaDe(f?.FECHA); return x && x >= desde && x <= hasta; }));
  }
  const { results: users } = await db.prepare('SELECT id, name FROM users WHERE deleted_at IS NULL').all<{ id: number; name: string }>();
  const { muestras, noSon } = armarMuestras(filas, users);
  const existentes = new Set(muestras.length ? (await db.prepare('SELECT oc_id FROM muestras WHERE oc_id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(muestras.map((m) => m.oc_id))).all<{ oc_id: string }>()).results.map((r) => r.oc_id) : []);
  const at = now(), stmts: D1PreparedStatement[] = [];
  for (const m of muestras) {
    stmts.push(db.prepare(`INSERT INTO muestras (oc_id, oc, oc_tx, fecha, proveedor, descripcion, items, costo, owner_id, duena_nombre, cargo_id, cargo_nombre, estado, desde, origen, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pedida', ?, 'finnegans', ?, ?)
      ON CONFLICT(oc_id) DO UPDATE SET oc = excluded.oc, oc_tx = excluded.oc_tx, fecha = excluded.fecha, proveedor = excluded.proveedor,
        descripcion = excluded.descripcion, items = excluded.items, costo = excluded.costo, cargo_id = excluded.cargo_id, cargo_nombre = excluded.cargo_nombre, anulada = 0,
        owner_id = CASE WHEN owner_manual = 1 THEN owner_id ELSE excluded.owner_id END,
        duena_nombre = CASE WHEN owner_manual = 1 THEN duena_nombre ELSE excluded.duena_nombre END`)
      .bind(m.oc_id, m.oc, m.oc_tx, m.fecha, m.proveedor, m.descripcion, JSON.stringify(m.items), m.costo, m.owner_id, m.duena_nombre || null, m.cargo_id, m.cargo_nombre || null, `${m.fecha}T12:00:00.000Z`, at, at));
    if (!existentes.has(m.oc_id)) {
      stmts.push(db.prepare(`INSERT INTO muestras_historial (muestra_id, at, origen, que, a) SELECT id, ?, 'auto', ?, 'Pedida' FROM muestras WHERE oc_id = ?`)
        .bind(at, `Llegó de Finnegans (${m.oc})`, m.oc_id));
    }
  }
  // Las que dejaron de ser muestra (anulada, o con un PDV escrito después) y nadie movió: se esconden.
  if (noSon.length) stmts.push(db.prepare("UPDATE muestras SET anulada = 1 WHERE oc_id IN (SELECT value FROM json_each(?)) AND estado = 'pedida' AND updated_by IS NULL").bind(JSON.stringify(noSon)));
  const nuevas = muestras.filter((m) => !existentes.has(m.oc_id)).length;
  const estado = { at, dias, consultas: b.used, filas: filas.length, muestras: muestras.length, nuevas, sin_duena: muestras.filter((m) => m.owner_id == null).length, no_son: noSon.length };
  stmts.push(db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('muestras_sync', ?)").bind(JSON.stringify(estado)));
  for (let i = 0; i < stmts.length; i += 90) await db.batch(stmts.slice(i, i + 90));
  await marcarPedidos(db);
  return estado;
}

// Cuántas hay y cómo salió la última lectura (solo cantidades).
export async function estadoMuestras(db: D1Database) {
  const [n, s] = await Promise.all([
    db.prepare('SELECT estado, COUNT(*) AS n FROM muestras WHERE anulada = 0 GROUP BY estado').all<{ estado: string; n: number }>(),
    db.prepare("SELECT value FROM settings WHERE key = 'muestras_sync'").first<{ value: string }>(),
  ]);
  return { por_estado: Object.fromEntries(n.results.map((r) => [r.estado, r.n])), total: n.results.reduce((a, r) => a + r.n, 0), ultima: s ? JSON.parse(s.value) : null };
}
