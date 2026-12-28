import { VA_SIN_LOGO } from './bocetoRegla';
import { sinLogoDe } from './sinLogo';
import { revisarFotos } from './fotosMail';
import type { Env, User } from './env';
import { HttpError, now } from './env';
import { atiende } from './alcance';
import { firmar, leerFirmado } from './auth';
import { claveDireccion, claveParada, diaSemana, horasDelDia, hoyBsAs, movimientosSinExtras, rutaDelDia, sumarDias, type Movimiento } from './cronograma';
import { direccionesDePedidos } from './direcciones';
import { comercialesYBackoffice, diaLargo } from './entregaReal';
import { nombrarGenericos } from './genericos';
import { enLinea, type ItemCambio } from './itemsEntrega';
import { servirFotoPieza } from './produccion';
import { textoPactada } from '../../web/src/ruta';

// Avisos de las próximas entregas al comercial y su back office (docs/CRONOGRAMA.md, «Aviso de las próximas entregas»).
//
// 1. A las 16 de cada día hábil, lo que se entrega de sus pedidos dentro de dos días hábiles, con la dirección, quién
//    recibe y el horario de cada entrega; lo que no está cargado lo dice, así se carga a tiempo (avisarEntregasManana).
// 2. El recorrido se da por cerrado a esa hora, sin que nadie marque nada (pedido de Rodrigo del 21/12/2026). Si después
//    cambia algo de los días que ya se avisaron, le llega solo a quien le toca y solo lo que cambió (revisarCambiosEntregas).

// ---------- A dónde va cada entrega ----------

// Un producto de la entrega, como va en el mail: `foto`, la misma que en el Cronograma (un link de la tienda o del proveedor,
// o la propia del Hub, que pide sesión y se firma al armar el mail: fotosParaMail).
export interface ProductoEntrega { nombre: string; cantidad: number | null; foto: string | null; nota?: string }   // nota: su día, en los cambios
export interface DatosEntrega {
  productos?: ProductoEntrega[];   // sin el campo: un aviso de antes del 22/12/2026
  soloProductos?: boolean;         // un día que todavía no se avisó: el mail de un cambio muestra solo qué va
  fecha: string; items: string[]; sitio: string | null;
  direccion: string | null; origen: string | null;   // `origen`: de dónde salió la dirección, si no está cargada en el pedido
  contacto: string | null; horario: string | null; aclaraciones: string | null; hora: string | null;
  retira: string | null;                             // lo retira el cliente en Formas: no hace falta contacto ni horario
  expreso: string | null;                            // se despacha en este expreso (`direccion` es la del cliente)
}
const ORIGENES: Record<string, string> = {
  finnegans: 'la del pedido en Finnegans', ultima_entrega: 'la de la última entrega a este cliente', empresa: 'la de la ficha de la empresa', libreta: 'la de la libreta de direcciones',
};
// Lo que falta cargar de una entrega. El horario no hace falta si va por expreso: el que recibe ahí es el expreso.
export function faltaDe(e: DatosEntrega): string[] {
  if (e.retira) return [];
  return [!e.direccion && 'dirección', !e.contacto && 'contacto', !e.horario && !e.expreso && 'horario'].filter((x): x is string => !!x);
}
export const enLista = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}` : xs[0] ?? '');

const itemDe = (m: Pick<Movimiento, 'cantidad' | 'articulo' | 'talle'>) => [m.cantidad, m.articulo, m.talle].filter(Boolean).join(' ');
// Los productos de una entrega, uno por renglón: el mismo artículo dos veces suma.
// `lisos`: las tareas que van sin logo (sinLogo.ts); se dice al lado de la cantidad.
function productosDe(movs: Movimiento[], lisos: Set<string>): ProductoEntrega[] {
  const out = new Map<string, ProductoEntrega>();
  for (const m of movs) {
    const nombre = [m.articulo, m.talle].filter(Boolean).join(' ') || 'Producto', liso = lisos.has(m.task_id), k = `${nombre}|${m.foto ?? ''}|${liso}`;
    const x = out.get(k);
    if (x) x.cantidad = x.cantidad == null && m.cantidad == null ? null : (x.cantidad ?? 0) + (m.cantidad ?? 0);
    else out.set(k, { nombre, cantidad: m.cantidad, foto: m.foto ?? null, ...(liso ? { nota: VA_SIN_LOGO.toLowerCase() } : {}) });
  }
  return [...out.values()];
}
const MIRA = { role: 'viewer' } as User;   // la ruta se lee sin permiso para editar: no busca ni guarda nada

// Las entregas pendientes de un día, por pedido, con los datos que usa la ruta de ese día (los mismos que ve el chofer).
export async function entregasDelDia(env: Env, fecha: string): Promise<Map<number, DatosEntrega[]>> {
  const r = await rutaDelDia(env, MIRA, fecha);
  await nombrarGenericos(env.DB, [...r.paradas.flatMap((p) => p.movimientos), ...r.retiran].filter((m) => m.tipo === 'entrega' && !m.hecho));
  // La pieza de un kit que sale junto con el kit no se cuenta aparte; lo que se quitó del pedido en Finnegans, tampoco.
  const { results: piezas } = await env.DB.prepare(`SELECT task_id, kit_task, quitado_fin FROM produccion
    WHERE task_id IN (SELECT value FROM json_each(?)) AND (kit_task IS NOT NULL OR quitado_fin IS NOT NULL)`)
    .bind(JSON.stringify([...r.paradas.flatMap((p) => p.movimientos), ...r.retiran].filter((m) => m.tipo === 'entrega' && !m.hecho).map((m) => m.task_id)))
    .all<{ task_id: string; kit_task: string | null; quitado_fin: string | null }>();
  const pieza = new Map(piezas.map((x) => [x.task_id, x]));
  const paraContar = (ms: Movimiento[]) => {
    const hay = new Set(ms.map((m) => m.task_id));
    const van = ms.filter((m) => { const x = pieza.get(m.task_id); return !x || (!x.quitado_fin && !(x.kit_task && hay.has(x.kit_task))); });
    return van.length ? van : ms;
  };
  const { tareas: lisos } = await sinLogoDe(env.DB, [...r.paradas.flatMap((p) => p.movimientos), ...r.retiran].filter((m) => m.tipo === 'entrega' && !m.hecho).map((m) => m.record_id));
  const out = new Map<number, DatosEntrega[]>();
  const sumar = (id: number, d: DatosEntrega) => out.set(id, [...(out.get(id) ?? []), d]);
  const limpio = (xs: Array<string | null | undefined>) => [...new Set(xs.map((x) => String(x ?? '').trim()).filter(Boolean))].join(' · ') || null;
  for (const p of r.paradas) {
    const movs = p.movimientos.filter((m) => m.tipo === 'entrega' && !m.hecho && m.record_id);
    if (!movs.length) continue;
    sumar(movs[0].record_id!, {
      fecha, items: paraContar(movs).map(itemDe).filter(Boolean), productos: productosDe(paraContar(movs), lisos), sitio: p.sitio ?? movs[0].sitio ?? null,
      direccion: (p.expreso ? p.destino : p.direccion) ?? null, origen: p.expreso ? null : ORIGENES[p.origen ?? ''] ?? null,
      contacto: p.recibe?.contacto ?? (p.expreso ? null : limpio([p.lugar?.contacto, p.lugar?.telefono])),
      horario: p.recibe?.horario ?? (p.expreso ? null : p.horario_texto || p.lugar?.horario || null),
      aclaraciones: limpio([p.detalle, p.observaciones]), hora: p.pactada?.texto ?? null, retira: null, expreso: p.expreso?.nombre ?? null,
    });
  }
  const retiran = new Map<number, typeof r.retiran>();
  for (const m of r.retiran) if (!m.hecho && m.record_id) retiran.set(m.record_id, [...(retiran.get(m.record_id) ?? []), m]);
  for (const [id, ms] of retiran) {
    sumar(id, { fecha, items: paraContar(ms).map(itemDe).filter(Boolean), productos: productosDe(paraContar(ms), lisos), sitio: null, direccion: null, origen: null, contacto: null, horario: null, aclaraciones: null, hora: null, retira: ms[0].retira_en, expreso: null });
  }
  return out;
}

// Los pedidos a los que ya se les entregó una parte: lo que sale ahora es lo que había faltado.
async function conParteEntregada(db: D1Database, ids: number[]): Promise<Set<number>> {
  if (!ids.length) return new Set();
  const { results } = await db.prepare(`SELECT DISTINCT p.record_id AS id FROM produccion p JOIN produccion a ON a.pdv_task = p.task_id AND a.es_pdv = 0 AND a.estado IN ('entregados', 'parcial entregado')
      WHERE p.es_pdv = 1 AND p.record_id IN (SELECT value FROM json_each(?1))
    UNION SELECT d.record_id FROM entrega_direcciones d WHERE d.hecho_at IS NOT NULL AND d.record_id IN (SELECT value FROM json_each(?1))`).bind(JSON.stringify(ids)).all<{ id: number }>();
  return new Set(results.map((r) => r.id));
}

// ---------- El aviso de las 16 ----------

export const HORA_ENTREGAS_MANANA = 16;
export const HABILES_ANTES_ENTREGA = 2;

// Los días hábiles que siguen a uno (sin fines de semana ni feriados), y si ese día lo es.
async function calendario(db: D1Database, desde: string) {
  const feriados = new Set((await db.prepare('SELECT fecha FROM feriados WHERE fecha >= ? AND fecha <= ?').bind(desde, sumarDias(desde, 20)).all<{ fecha: string }>()).results.map((f) => f.fecha));
  const habil = (d: string) => ![0, 6].includes(diaSemana(d)) && !feriados.has(d);
  const mas = (d: string, n: number) => { let x = d; for (let k = 0; k < n;) { x = sumarDias(x, 1); if (habil(x)) k++; } return x; };
  return { habil, mas };
}
const horaLocal = (d: Date) => { const l = new Date(d.getTime() - 3 * 3600_000); return { hoy: l.toISOString().slice(0, 10), hora: l.getUTCHours() }; };

// `force`: sin mirar la hora ni si ya salió hoy (a mano, un administrador). `ver`: devuelve lo que avisaría, sin avisar.
// `cerrar: false`: no toca lo que ya se dio por cerrado (al forzarlo haciendo de cuenta que es otro día).
export async function avisarEntregasManana(env: Env, opts: { now?: Date; force?: boolean; ver?: boolean; cerrar?: boolean } = {}) {
  const db = env.DB;
  const { hoy, hora } = horaLocal(opts.now ?? new Date());
  const forzado = opts.force || opts.ver;
  if (!forzado && hora < HORA_ENTREGAS_MANANA) return { avisos: 0 };
  const estado = await db.prepare("SELECT value FROM settings WHERE key = 'avisos_entregas_manana'").first<{ value: string }>();
  if (!forzado && estado?.value === hoy) return { avisos: 0 };
  const cal = await calendario(db, hoy);
  if (!forzado && !cal.habil(hoy)) return { avisos: 0 };   // un feriado no repite lo del día anterior
  // Hasta el día que queda a dos días hábiles. Si en el medio hay un fin de semana o un feriado con entregas, también esas:
  // si no, nadie las avisaría.
  const dia = cal.mas(hoy, HABILES_ANTES_ENTREGA), desde = sumarDias(cal.mas(hoy, HABILES_ANTES_ENTREGA - 1), 1);
  const movs = (await movimientosSinExtras(db, desde, dia)).movs.filter((m) => m.tipo === 'entrega' && !m.hecho && m.record_id);
  await nombrarGenericos(db, movs);
  const grupos = new Map<string, Movimiento[]>();   // por día y pedido
  for (const m of movs) { const k = `${m.fecha}|${m.record_id}`; grupos.set(k, [...(grupos.get(k) ?? []), m]); }
  const pedidos = [...new Set(movs.map((m) => m.record_id!))];
  const duenios = new Map((await db.prepare('SELECT id, owner_id FROM records WHERE id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(pedidos)).all<{ id: number; owner_id: number | null }>()).results.map((r) => [r.id, r.owner_id]));
  const { results: users } = await db.prepare('SELECT * FROM users WHERE active = 1 AND deleted_at IS NULL').all<User>();
  const nombre = new Map(users.map((u) => [Number(u.id), u.name.split(' ')[0]]));
  const porDia = new Map<string, Map<number, DatosEntrega[]>>();
  for (const f of new Set(movs.map((m) => m.fecha))) porDia.set(f, await entregasDelDia(env, f));
  const faltaba = await conParteEntregada(db, pedidos);
  const stmts: D1PreparedStatement[] = [];
  const lista: Array<{ record_id: number; fecha: string; texto: string; entregas: DatosEntrega[] }> = [];
  for (const [k, ms] of [...grupos].sort(([a], [b]) => a.localeCompare(b))) {
    const fecha = k.slice(0, 10), rec = ms[0].record_id!;
    const entregas = porDia.get(fecha)?.get(rec) ?? [];
    const arts = [...new Set(ms.map((m) => [itemDe(m), m.sitio && `(${m.sitio})`].filter(Boolean).join(' ')).filter(Boolean))];
    const falta = [...new Set(entregas.flatMap(faltaDe))];
    const que = `Se entrega el ${diaLargo(fecha)}${fecha === dia ? ` (en ${HABILES_ANTES_ENTREGA} días hábiles)` : ''} · ${ms[0].cliente ?? 'Sin cliente'} · PDV ${ms[0].npdv ?? '—'}`
      + `${arts.length ? ` · ${arts.slice(0, 8).join(', ')}${arts.length > 8 ? ` y ${arts.length - 8} más` : ''}` : ''}${faltaba.has(rec) ? ' · es lo que había faltado del pedido' : ''}`
      + `${falta.length ? ` · Falta cargar: ${enLista(falta)}` : ''}`;
    lista.push({ record_id: rec, fecha, texto: que, entregas });
    const owner = duenios.get(rec);
    if (!owner || !nombre.has(owner)) continue;
    const datos = { fecha, npdv: ms[0].npdv, cliente: ms[0].cliente, faltaba: faltaba.has(rec), entregas };
    const aviso = (u: number, texto: string, de: string | null) => stmts.push(db.prepare("INSERT INTO avisos (user_id, kind, record_id, detalle, datos) VALUES (?, 'entrega_manana', ?, ?, ?)")
      .bind(u, rec, texto, JSON.stringify({ ...datos, de })));
    aviso(owner, que, null);
    for (const u of users) if (Number(u.id) !== owner && atiende(u).includes(owner)) aviso(Number(u.id), `${que} · de ${nombre.get(owner)}`, nombre.get(owner)!);
  }
  if (opts.ver) return { dia, avisos: 0, entregas: lista };
  const avisos = stmts.length;
  stmts.push(db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('avisos_entregas_manana', ?)").bind(hoy));
  await db.batch(stmts);
  if (opts.cerrar !== false) await cerrarHasta(env, hoy, dia);
  return { dia, avisos };
}

// ---------- Lo que cambia después de las 16 ----------

// Cómo está un día de un pedido: qué sale (por artículo: nombre, cantidad y si ya se hizo), a dónde (solo lo cargado en el
// pedido: lo que la ruta adivina puede cambiar solo), en qué expreso y la hora que fijó Logística.
interface Dia { arts: Record<string, [string, number | null, 0 | 1]>; dirs: string[]; expreso: string[]; hora: string[] }
interface Estado { npdv: string | null; cliente: string | null; dias: Record<string, Dia> }
interface Ventana { hasta: string; at: string; aviso: number }   // hasta qué día está cerrado y cuándo se revisó por última vez

const CLAVE_VENTANA = 'avisos_entregas_ventana';
async function leerVentana(db: D1Database): Promise<Ventana | null> {
  const r = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(CLAVE_VENTANA).first<{ value: string }>();
  try { return r ? JSON.parse(r.value) as Ventana : null; } catch { return null; }
}
const guardarVentana = (db: D1Database, v: Ventana) => db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(CLAVE_VENTANA, JSON.stringify(v));
const ultimoAviso = async (db: D1Database) => (await db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM avisos').first<{ n: number }>())!.n;

async function estados(db: D1Database, desde: string, hasta: string): Promise<Map<number, Estado>> {
  const movs = (await movimientosSinExtras(db, desde, hasta)).movs.filter((m) => m.tipo === 'entrega' && m.record_id);
  const out = new Map<number, Estado>();
  if (!movs.length) return out;
  await nombrarGenericos(db, movs);
  const [dirs, horas, exp] = await Promise.all([
    direccionesDePedidos(db, [...new Set(movs.map((m) => m.record_id!))]), horasDelDia(db, desde, hasta),
    db.prepare('SELECT clave, expreso FROM entrega_expresos WHERE clave IN (SELECT value FROM json_each(?))').bind(JSON.stringify([...new Set(movs.map(claveParada))])).all<{ clave: string; expreso: string }>(),
  ]);
  const expresos = new Map(exp.results.map((e) => [e.clave, e.expreso]));
  const sumar = (xs: string[], x: string | null | undefined) => { if (x && !xs.includes(x)) { xs.push(x); xs.sort(); } };
  for (const m of [...movs].sort((a, b) => a.id.localeCompare(b.id))) {
    const e = out.get(m.record_id!) ?? { npdv: m.npdv, cliente: m.cliente, dias: {} };
    out.set(m.record_id!, e);
    const d = (e.dias[m.fecha] ??= { arts: {}, dirs: [], expreso: [], hora: [] });
    // Un artículo repartido entre varios lugares: la suma de lo que va ese día. Sin reparto, cada lugar trae el total.
    const antes = d.arts[m.task_id];
    d.arts[m.task_id] = [[m.articulo, m.talle].filter(Boolean).join(' '), antes && m.repartida ? (antes[1] ?? 0) + (m.cantidad ?? 0) : m.cantidad, m.hecho && (!antes || antes[2]) ? 1 : 0];
    const suyas = (dirs.get(m.record_id!) ?? []).filter((x) => (m.dir != null ? x.id === m.dir : true));
    for (const x of suyas) sumar(d.dirs, x.retira ? 'retira' : x.direccion);
    const clave = claveParada(m), h = horas.get(`${m.fecha}|${clave}`);
    sumar(d.expreso, expresos.get(clave));
    sumar(d.hora, h ? textoPactada(h) : null);
  }
  return out;
}

const fila = (db: D1Database, id: number, e: Estado, at: string, aviso: number) =>
  db.prepare('INSERT OR REPLACE INTO entregas_avisadas (record_id, estado, desde, aviso_id, pendiente) VALUES (?, ?, ?, ?, NULL)').bind(id, JSON.stringify(e), at, aviso);
const enTandas = async (db: D1Database, stmts: D1PreparedStatement[]) => { for (let i = 0; i < stmts.length; i += 80) await db.batch(stmts.slice(i, i + 80)); };
interface Guardado { record_id: number; estado: string; desde: string; aviso_id: number; pendiente: string | null }
const leerGuardados = async (db: D1Database) => new Map((await db.prepare('SELECT * FROM entregas_avisadas').all<Guardado>()).results.map((g) => [g.record_id, { ...g, estado: JSON.parse(g.estado) as Estado }]));

// Se cierra un día más: se anota cómo está. Los días que ya estaban cerrados quedan como se avisaron, así un cambio de hace
// un rato todavía sale.
async function cerrarHasta(env: Env, hoy: string, dia: string) {
  const db = env.DB;
  const v = await leerVentana(db);
  const vigente = v && v.hasta >= hoy ? v : null;
  if (vigente && vigente.hasta >= dia) return;
  const [actual, guardados, aviso] = [await estados(db, hoy, dia), await leerGuardados(db), await ultimoAviso(db)];
  const at = now(), stmts: D1PreparedStatement[] = [];
  if (!vigente) stmts.push(db.prepare('DELETE FROM entregas_avisadas'));
  for (const [id, e] of actual) {
    const g = vigente ? guardados.get(id) : undefined;
    const nuevos = Object.fromEntries(Object.entries(e.dias).filter(([f]) => !vigente || f > vigente.hasta));
    if (vigente && !Object.keys(nuevos).length) continue;
    if (g) stmts.push(db.prepare('UPDATE entregas_avisadas SET estado = ? WHERE record_id = ?').bind(JSON.stringify({ ...g.estado, dias: { ...g.estado.dias, ...nuevos } }), id));
    else stmts.push(fila(db, id, { ...e, dias: nuevos }, vigente?.at ?? at, vigente?.aviso ?? aviso));
  }
  stmts.push(guardarVentana(db, { hasta: dia, at: vigente?.at ?? at, aviso: vigente?.aviso ?? aviso }));
  await enTandas(db, stmts);
}

export interface LineaCambio { que: 'dia' | 'suma' | 'saca' | 'cantidad' | 'direccion' | 'expreso' | 'hora'; de?: string | null; a?: string | null; fecha?: string; items?: string[]; tareas?: string[]; antes?: string; ahora?: string }

// Qué cambió entre lo avisado y lo de ahora. Lo que ya se entregó no es un cambio.
export function compararEntregas(antes: Estado, ahora: Estado): LineaCambio[] {
  const out: LineaCambio[] = [];
  const dias = new Map<string, LineaCambio>();   // los artículos que hicieron lo mismo, juntos
  const anotar = (l: LineaCambio, item: string, t: string) => { const k = `${l.que}|${l.de ?? ''}|${l.a ?? ''}`; const x = dias.get(k); if (x) { x.items!.push(item); x.tareas!.push(t); } else dias.set(k, { ...l, items: [item], tareas: [t] }); };
  const fechasDe = (e: Estado, t: string) => Object.keys(e.dias).filter((f) => e.dias[f].arts[t]).sort();
  for (const t of new Set([...Object.values(antes.dias), ...Object.values(ahora.dias)].flatMap((d) => Object.keys(d.arts)))) {
    const va = fechasDe(antes, t), vb = fechasDe(ahora, t);
    if (vb.length && vb.every((f) => ahora.dias[f].arts[t][2])) continue;
    const salen = va.filter((f) => !vb.includes(f) && !antes.dias[f].arts[t][2]), entran = vb.filter((f) => !va.includes(f) && !ahora.dias[f].arts[t][2]);
    const item = (e: Estado, f: string) => itemDe({ cantidad: e.dias[f].arts[t][1], articulo: e.dias[f].arts[t][0], talle: null }) || 'el pedido';
    while (salen.length && entran.length) { const a = entran.shift()!; anotar({ que: 'dia', de: salen.shift()!, a }, item(ahora, a), t); }
    for (const f of salen) anotar({ que: 'saca', de: f, a: null }, item(antes, f), t);
    for (const f of entran) anotar({ que: 'suma', de: null, a: f }, item(ahora, f), t);
    for (const f of vb) {
      const x = antes.dias[f]?.arts[t], y = ahora.dias[f].arts[t];
      if (x && !y[2] && x[1] !== y[1]) out.push({ que: 'cantidad', fecha: f, items: [y[0]], antes: String(x[1] ?? '—'), ahora: String(y[1] ?? '—') });
    }
  }
  const donde = (d: Dia) => d.dirs.map((x) => (x === 'retira' ? 'lo retira el cliente en Formas' : x)).join(' · ');
  for (const [f, y] of Object.entries(ahora.dias)) {
    const x = antes.dias[f];
    if (!x || Object.values(y.arts).every((a) => a[2])) continue;
    const claves = (d: Dia) => d.dirs.map(claveDireccion).sort().join('|');
    // Cargar la que faltaba no es un cambio: es lo que se le pidió al comercial.
    if (x.dirs.length && y.dirs.length && claves(x) !== claves(y)) out.push({ que: 'direccion', fecha: f, antes: donde(x), ahora: donde(y) });
    if (x.expreso.join() !== y.expreso.join()) out.push({ que: 'expreso', fecha: f, antes: x.expreso.join(', '), ahora: y.expreso.join(', ') });
    if (x.hora.join() !== y.hora.join()) out.push({ que: 'hora', fecha: f, antes: x.hora.join(', '), ahora: y.hora.join(', ') });
  }
  return [...dias.values(), ...out];
}

export function textoCambio(l: LineaCambio): string {
  const items = enLinea(l.items ?? []);
  switch (l.que) {
    case 'dia': return `Pasó del ${diaLargo(l.de!)} al ${diaLargo(l.a!)}: ${items}`;
    case 'suma': return `Se sumó a la entrega del ${diaLargo(l.a!)}: ${items}`;
    case 'saca': return l.a ? `Pasó del ${diaLargo(l.de!)} al ${diaLargo(l.a)}: ${items}` : `Ya no sale el ${diaLargo(l.de!)}: ${items}`;
    case 'cantidad': return `${items}: ahora van ${l.ahora} (eran ${l.antes})`;
    case 'direccion': return `Cambió la dirección: ahora ${l.ahora} (antes ${l.antes})`;
    case 'expreso': return l.ahora ? `Ahora va por expreso: ${l.ahora}${l.antes ? ` (antes ${l.antes})` : ''}` : `Ya no va por expreso (iba por ${l.antes})`;
    case 'hora': return l.ahora ? `Hora de entrega: ${l.ahora}${l.antes ? ` (antes ${l.antes})` : ''}` : `Ya no tiene hora fijada (era ${l.antes})`;
  }
}

// Lo que ya contó otro aviso desde la última vez no se repite: el cambio de la fecha del pedido (`entrega_fecha`), la
// entrega dividida, la colgada y el pedido anulado salen en el momento.
async function sinRepetir(db: D1Database, id: number, desde: string, avisoId: number, ls: LineaCambio[]) {
  const [kinds, fechas, contados] = await db.batch([
    db.prepare("SELECT DISTINCT kind, json_extract(datos, '$.tipo') AS tipo FROM avisos WHERE id > ? AND record_id = ? AND kind IN ('entrega_parte', 'entrega_colgada', 'pdv_anulado_fin')").bind(avisoId, id),
    db.prepare("SELECT old_value AS de, new_value AS a FROM changes WHERE record_id = ? AND prop = 'fecha_entrega_real' AND changed_at >= ? ORDER BY id").bind(id, desde),
    db.prepare("SELECT kind, json_extract(datos, '$.items') AS items FROM avisos WHERE id > ? AND record_id = ? AND kind IN ('entrega_fecha', 'entrega_colgada') AND json_extract(datos, '$.items') IS NOT NULL ORDER BY id").bind(avisoId, id),
  ]);
  const ks = kinds.results as Array<{ kind: string; tipo: string | null }>;
  const cs = (fechas.results as Array<{ de: string | null; a: string | null }>).map((c) => ({ de: c.de?.slice(0, 10) || null, a: c.a?.slice(0, 10) || null }));
  // Los avisos de fecha y de colgada dicen qué artículos (itemsEntrega.ts): se saca solo lo que ya contaron, y lo demás sale.
  const fecha = new Map<string, { antes: string | null; ahora: string | null }>(), colgados = new Set<string>();
  for (const r of contados.results as Array<{ kind: string; items: string }>) for (const x of JSON.parse(r.items) as ItemCambio[]) {
    if (r.kind === 'entrega_colgada') { if (x.colgado) colgados.add(x.task); } else if (x.antes !== x.ahora) fecha.set(x.task, { antes: fecha.get(x.task)?.antes ?? x.antes, ahora: x.ahora });
  }
  const contado = (l: LineaCambio, t: string) => {
    if (l.que === 'cantidad') return false;
    if (l.que === 'saca' && colgados.has(t)) return true;
    const f = fecha.get(t);
    return !!f && (f.ahora === (l.a ?? null) || (l.que === 'saca' && !l.a && f.antes === l.de));
  };
  if (fecha.size || colgados.size) ls = ls.flatMap((l) => {
    const van = (l.tareas ?? []).flatMap((t, i) => (contado(l, t) ? [] : [i]));
    return !l.tareas || van.length === l.tareas.length ? [l] : van.length ? [{ ...l, items: van.map((i) => l.items![i]), tareas: van.map((i) => l.tareas![i]) }] : [];
  });
  const dividida = ks.some((k) => k.kind === 'entrega_parte' && k.tipo === 'dividida'), fuera = ks.some((k) => k.kind === 'pdv_anulado_fin' || (k.kind === 'entrega_colgada' && !colgados.size));
  const de = cs[0]?.de ?? null, a = cs[cs.length - 1]?.a ?? null;
  return ls.filter((l) => {
    if (!['dia', 'suma', 'saca', 'cantidad'].includes(l.que)) return true;
    if (dividida) return false;
    if (fecha.size && l.que !== 'cantidad') return l.que !== 'saca' || !fuera;
    if (l.que === 'saca') return !fuera && !(cs.length && de === l.de && a === (l.a ?? null));
    if (l.que === 'dia') return !(cs.length && de === l.de && a === l.a);
    if (l.que === 'suma') return !(cs.length && a === l.a);
    return true;
  });
}

export const HORAS_CAMBIOS = [7, 21];   // de noche no se avisa: sale a la mañana

// Cada 10 minutos: lo cerrado contra lo de ahora. Un cambio sale cuando se ve igual en dos revisiones seguidas, así varios
// cambios juntos son un solo aviso y algo que se corrigió enseguida no avisa. `force`: ya, sin esperar la segunda.
export async function revisarCambiosEntregas(env: Env, opts: { now?: Date; force?: boolean } = {}) {
  const db = env.DB;
  const reloj = opts.now ?? new Date();
  const { hora } = horaLocal(reloj), hoy = opts.now ? horaLocal(reloj).hoy : hoyBsAs();
  if (!opts.force && (hora < HORAS_CAMBIOS[0] || hora >= HORAS_CAMBIOS[1])) return { avisos: 0, pendientes: 0 };
  const v = await leerVentana(db);
  if (!v || v.hasta < hoy) {
    // La primera vez (o si estuvo parado): se anota cómo está, sin avisar. Hasta donde ya avisó el último aviso de las 16.
    const cal = await calendario(db, sumarDias(hoy, -10));
    let ultimo = hoy;
    if (!cal.habil(hoy) || hora < HORA_ENTREGAS_MANANA) do ultimo = sumarDias(ultimo, -1); while (!cal.habil(ultimo));
    const dia = cal.mas(ultimo, HABILES_ANTES_ENTREGA);
    if (dia >= hoy) await cerrarHasta(env, hoy, dia);
    return { avisos: 0, pendientes: 0, hasta: dia };
  }
  const [actual, guardados] = [await estados(db, hoy, v.hasta), await leerGuardados(db)];
  const at = now(), aviso = await ultimoAviso(db);
  const stmts: D1PreparedStatement[] = [];
  let avisos = 0, pendientes = 0, vigentes: Set<number> | null = null;
  for (const id of new Set([...guardados.keys(), ...actual.keys()])) {
    const g = guardados.get(id);
    const antes: Estado = { npdv: null, cliente: null, ...g?.estado, dias: Object.fromEntries(Object.entries(g?.estado.dias ?? {}).filter(([f]) => f >= hoy)) };
    const ahora = actual.get(id) ?? { npdv: antes.npdv, cliente: antes.cliente, dias: {} };
    const guardar = () => stmts.push(Object.keys(ahora.dias).length ? fila(db, id, ahora, at, aviso) : db.prepare('DELETE FROM entregas_avisadas WHERE record_id = ?').bind(id));
    const cambios = compararEntregas(antes, ahora);
    if (!cambios.length) {
      if (!g || g.pendiente || JSON.stringify(g.estado) !== JSON.stringify(ahora)) guardar();
      continue;
    }
    const firma = JSON.stringify(cambios);
    if (!opts.force && g?.pendiente !== firma) {
      stmts.push(g ? db.prepare('UPDATE entregas_avisadas SET pendiente = ? WHERE record_id = ?').bind(firma, id)
        : db.prepare('INSERT INTO entregas_avisadas (record_id, estado, desde, aviso_id, pendiente) VALUES (?, ?, ?, ?, ?)').bind(id, JSON.stringify(antes), v.at, v.aviso, firma));
      pendientes++;
      continue;
    }
    // Lo que salió de los días cerrados: a qué día pasó, si pasó a alguno.
    const saca = cambios.filter((c) => c.que === 'saca');
    if (saca.length) {
      const luego = (await movimientosSinExtras(db, sumarDias(v.hasta, 1), sumarDias(hoy, 120))).movs.filter((m) => m.tipo === 'entrega' && m.record_id === id);
      for (const c of saca) { const f = [...new Set(luego.filter((m) => c.items!.some((i) => i.includes(m.articulo))).map((m) => m.fecha))]; if (f.length === 1) c.a = f[0]; }
    }
    const quedan = await sinRepetir(db, id, g?.desde ?? v.at, g?.aviso_id ?? v.aviso, cambios);
    guardar();
    if (!quedan.length) continue;
    vigentes ??= new Set((await db.prepare('SELECT id FROM records WHERE archived = 0 AND id IN (SELECT value FROM json_each(?))').bind(JSON.stringify([...guardados.keys(), ...actual.keys()])).all<{ id: number }>()).results.map((r) => r.id));
    if (!vigentes.has(id)) continue;
    // Si lo único que cambió es la dirección, se sabe quién la cambió: a esa persona no se le avisa lo que hizo.
    const autor = quedan.every((c) => c.que === 'direccion')
      ? (await db.prepare('SELECT user_id FROM entrega_direcciones WHERE record_id = ? ORDER BY updated_at DESC LIMIT 1').bind(id).first<{ user_id: number | null }>())?.user_id ?? null : null;
    const para = (await comercialesYBackoffice(db, id)).todos.filter((u) => u !== autor);
    const faltaba = quedan.some((c) => c.que === 'suma') && (await conParteEntregada(db, [id])).has(id);
    const npdv = ahora.npdv ?? antes.npdv, cliente = ahora.cliente ?? antes.cliente;
    const texto = [...quedan.map(textoCambio), faltaba ? 'es lo que había faltado del pedido' : null, npdv ? `PDV ${npdv}` : null, cliente].filter(Boolean).join(' · ');
    const datos = JSON.stringify({ cambios: quedan, npdv, cliente, faltaba });
    for (const u of para) stmts.push(db.prepare("INSERT INTO avisos (user_id, kind, record_id, by_user, detalle, datos) VALUES (?, 'entrega_cambio', ?, ?, ?, ?)").bind(u, id, autor, texto.slice(0, 500), datos));
    avisos += para.length;
  }
  stmts.push(guardarVentana(db, { ...v, at, aviso }));
  await enTandas(db, stmts);
  return { avisos, pendientes, hasta: v.hasta };
}

// ---------- Para el mail de un cambio ----------

// Los días a los que quedó la entrega en un aviso de cambio. Con ellos, el mail muestra qué va y, si ese día ya se avisó (nadie
// más se lo va a recordar), la dirección, el contacto y el horario.
export function diasDelCambio(kind: string, datos: string | null): string[] {
  let d: Record<string, any> | null = null;
  try { d = datos ? JSON.parse(datos) : null; } catch { /* sin datos */ }
  if (!d) return [];
  const partes = (ps: unknown) => ((ps ?? []) as Array<{ fecha?: string | null }>).map((p) => p.fecha);
  const fs: Array<string | null | undefined> = kind === 'entrega_fecha' ? [d.despues] : kind === 'entrega_parte' ? partes(d.tipo === 'dividida' ? d.partes : d.faltan)
    : kind === 'entrega_cambio' ? ((d.cambios ?? []) as LineaCambio[]).map((c) => c.a ?? c.fecha) : [];
  return [...new Set(fs.filter((x): x is string => !!x).map((x) => x.slice(0, 10)))].sort();
}
const DIAS_POR_CORRIDA = 12;   // cada día arma su ruta: un tope, para no cargar la base si cambian muchos juntos
export async function entregasParaMail(env: Env, rows: Array<{ kind: string; record_id: number | null; datos: string | null }>, cache: Map<string, Map<number, DatosEntrega[]>>) {
  const v = await leerVentana(env.DB);
  const hoy = hoyBsAs();
  const out: DatosEntrega[][] = [];
  for (const r of rows) {
    const es: DatosEntrega[] = [];
    for (const f of r.record_id ? diasDelCambio(r.kind, r.datos) : []) {
      if (f < hoy || (!cache.has(f) && cache.size >= DIAS_POR_CORRIDA)) continue;
      if (!cache.has(f)) cache.set(f, await entregasDelDia(env, f));
      const suyas = cache.get(f)!.get(r.record_id!) ?? [];
      es.push(...(v && f <= v.hasta ? suyas : suyas.map((e) => ({ ...e, soloProductos: true }))));
    }
    out.push(es);
  }
  return out;
}

// Las fotos tienen que verse en el correo, que no tiene la sesión del Hub. Las de la tienda y los proveedores ya son públicas.
// Las propias (subartículos, en R2) siguen privadas: van con un link firmado que muestra esa foto y ninguna otra cosa, y deja de
// andar a los 180 días o si la foto se cambia. La clave de la firma es otra que la de la sesión, así un link no sirve para entrar.
const claveFotos = (env: Env) => `foto-mail:${env.SESSION_SECRET}`;
const DIAS_FOTO = 180;
export async function fotosParaMail(env: Env, fotos: Array<string | null | undefined>): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const como = await revisarFotos(fotos);   // una foto que la tienda ya sacó no va: en el correo se vería rota
  for (const f of new Set(fotos)) {
    if (!f || out.has(f) || como.get(f) === 'no') continue;
    if (/^https?:\/\//i.test(f)) { out.set(f, f.replace(/^http:/i, 'https:')); continue; }
    const m = /^\/api\/produccion\/([^/?]+)\/foto\?v=(.+)$/.exec(f);
    if (!m || !env.SESSION_SECRET || !env.APP_URL) continue;
    const task = decodeURIComponent(m[1]);
    const fila = await env.DB.prepare('SELECT mime FROM produccion_foto WHERE task_id = ?').bind(task).first<{ mime: string }>();
    if (!fila || /hei[cf]/i.test(fila.mime)) continue;   // las HEIC no se ven en el correo
    out.set(f, `${env.APP_URL.replace(/\/$/, '')}/hooks/foto-producto/${await firmar(claveFotos(env), { task, v: decodeURIComponent(m[2]), exp: Date.now() + DIAS_FOTO * 86_400_000 })}`);
  }
  return out;
}
export async function servirFotoFirmada(env: Env, valor: string) {
  const x = env.SESSION_SECRET ? await leerFirmado<{ task: string; v: string; exp: number }>(claveFotos(env), valor) : null;
  const vigente = x ? await env.DB.prepare('SELECT 1 AS n FROM produccion_foto WHERE task_id = ? AND at = ?').bind(x.task, x.v).first() : null;
  if (!x || !vigente) throw new HttpError(404, 'Esa foto no está.');
  return servirFotoPieza(env, x.task);
}
