// Perfil Depósito (pedido de Rodrigo del 15/12/2026; docs/DEPOSITO.md): los chicos de la mesa de producción y depósito
// (remanejo, picking, control de calidad, carga y descarga). Una sola pantalla, «Hoy en el depósito»: el Cronograma visto
// desde la mesa, con lo que sale y lo que entra, y nada de plata, vendedoras ni la parte comercial.
//
// Parte 1 (este archivo): la lista del día, solo para mirar. Se arma en el servidor a partir del Cronograma (vistaCronograma)
// y se recorta acá, así lo que no le toca al depósito nunca llega a la pantalla: ni el pago ni el saldo (el despacho), ni la
// dirección, ni el remito. De la comercial y de quién lo tiene en Producción, solo el nombre (Rodrigo, 16/12/2026). Las partes que siguen suman el control por producto (OK o problema) y los
// bultos; Logística los verifica.
//
// Chat interno (Rodrigo 15/12/2026: «que tengan acceso al chat INTERNO únicamente para hablar con Producción y Logística»): en
// cada tarjeta, el chat interno del pedido (el mismo de la pestaña «🔒 Interno» de la conversación, conversacion.ts). De la
// conversación ven y escriben solo esos mensajes: nada de lo que se habla con los comerciales, ni la actividad del pedido.
import { sinLogoDe } from './sinLogo';
import type { Ctx, Env, User } from './env';
import { HttpError, now } from './env';
import { adjunto, conversacion, escribir, marcarLeido, subirAdjunto } from './conversacion';
import { esDia, guardarBultos, hoyBsAs, marcarHecho, vistaCronograma, type Movimiento, type Tipo } from './cronograma';
import { estadoVisible } from './estadoVentas';
import { bultosDePdvs, type TotalBultos } from './produccion';
import { esDeposito, tienePerfil } from './alcance';
import { esNombreDeBoceto } from './bocetoRegla';
import type { Bultos } from '../../web/src/bultos';
import { bultosPara } from '../../web/src/porBulto';
import { conEntranAntes, recordarEntran, type EntranAntes } from './entran';

// Quién ve «Hoy en el depósito»: el perfil Depósito, y Logística, Producción y los administradores (para saber qué ve la
// mesa, y porque son quienes la arman). Ventas y Marketing, no.
export const veDeposito = (u: User) => esDeposito(u) || u.role === 'admin' || tienePerfil(u, 'logistica') || tienePerfil(u, 'produccion');

// Lo que sale del depósito (entregas, también las que retira el cliente en Formas, y lo que va al impresor) y lo que entra
// (lo que trae el proveedor o el impresor, y lo que se va a buscar).
const SALE: readonly Tipo[] = ['entrega', 'egreso'];
export const sentido = (t: Tipo): 'sale' | 'entra' => (SALE.includes(t) ? 'sale' : 'entra');
// Cómo se dice cada movimiento en la mesa.
const QUE: Record<Tipo, string> = {
  entrega: 'Entrega', egreso: 'Va al impresor', ingreso: 'Llega del proveedor', ingreso_impresor: 'Vuelve del impresor',
  retiro_proveedor: 'Lo trae nuestro chofer del proveedor', retiro_impresor: 'Lo trae nuestro chofer del impresor',
};
// Producción ya lo terminó (como LISTOS_DESP de cronograma.ts): en una entrega, el producto está listo para salir.
const LISTOS = ['listo para entergar', 'listo para entregar', 'parcial entregado', 'entregados'];

export interface ProductoDeposito {
  piezas?: string[];         // un artículo desglosado sale armado: qué lleva (kits.ts)
  sin_logo?: true;           // se entrega liso (sinLogo.ts)
  id: string;                // el movimiento («tarea:tipo» o «tarea:tipo@dir»), la clave de su control y sus bultos
  nombre: string;            // el producto, sin el talle
  cantidad: number | null;   // la que va (si se anotó una demasía, esa)
  talles: Array<{ id: string; talle: string; cantidad: number | null }> | null;   // una prenda en varios talles, en una sola fila
  ids: string[];             // los movimientos de la fila (uno, o uno por talle): el control se guarda en cada uno
  foto: string | null;
  listo: boolean | null;     // en lo que sale: si Producción ya lo terminó (null en lo que entra)
  hecho: boolean;
  control: ControlProducto | null;   // lo que marcó la mesa (parte 2) y lo que dijo Logística (parte 3)
  falta: string | null;      // en lo que sale y no está listo: por qué («No llegó del proveedor (Textil Oeste)», «En producción»)
  np: string | null;         // en lo que llega del proveedor o se le va a buscar: el NP del proveedor (npproveedor.ts)
  foto_real?: FotoReal | null;   // la foto que le sacó la mesa al salir o al entrar (opcional; deposito_foto)
  entran_antes?: EntranAntes[];   // cuántos entraron por bulto otras veces, por caja: para sugerirlo (entran.ts)
  bocetos?: BocetoDeposito[];    // los bocetos del pedido atados a este producto (Rodrigo 17/12/2026, para control)
}
// Un boceto del pedido, para que la mesa lo mire al controlar (Rodrigo 17/12/2026: «que aparezcan los BOCETOS siempre que
// estén cargados en el PDV… si están linkeados en un producto, en el producto; si no, como generales»). La última versión de
// cada producto, sea referencia o técnico, aprobada o no (se dice cuál). El archivo se ve por /deposito/bocetos/:id.
export interface BocetoDeposito {
  id: number; nombre: string; tipo: string; estado: string; version: number; mime: string | null;
  producto: string | null;   // el producto al que está atado, como se cargó en el pedido (null: general)
  url: string;
  // 'conversacion': un adjunto de la conversación del pedido con «boceto» en el nombre, que nadie cargó en un producto
  // (Rodrigo 18/12/2026). Sale solo cuando a los productos les falta el boceto; ver bocetosDeLaConversacion.
  origen?: 'conversacion';
  enviado?: { quien: string | null; at: string } | null;
}
// La «Foto real» de un producto (Rodrigo 16/12/2026): un adjunto del chat interno del pedido.
export interface FotoReal { adjunto_id: number; quien: string | null; at: string }
// El control de la mesa sobre una fila de producto (deposito_control).
export interface ControlProducto {
  estado: 'ok' | 'problema';
  motivo: string | null;
  nota: string | null;
  recibido: Record<string, number> | null;   // en lo que entra: cuántos llegaron, por movimiento (por talle)
  quien: string | null;
  at: string;
  verificado: 'ok' | 'devuelto' | null;
  verif_motivo: string | null;
  verif_quien: string | null;
  verif_at: string | null;
}
export interface TarjetaDeposito {
  clave: string;             // fecha|tipo|pdv|lugar: la misma tarjeta que en el Cronograma (tarjetas() de Cronograma.tsx)
  pedido_id: number | null;  // el pedido, para abrir su chat interno (null en lo que no es de un pedido)
  chat: { total: number; sin_leer: number } | null;   // su chat interno: cuántos mensajes y cuántos sin leer
  sentido: 'sale' | 'entra';
  tipo: Tipo;
  que: string;               // «Entrega», «Va al impresor», «Vuelve del impresor»…
  fecha: string;
  hora: string | null;       // la hora fijada en la ruta del día («A las 12:00»)
  chofer: string | null;     // quién lo lleva o lo trae (el chofer del recorrido, o el expreso)
  retira_en_formas: boolean; // lo retira el cliente en Formas
  cliente: string | null;
  pdv: string | null;
  lugar: string | null;      // el proveedor o el impresor (en lo que no es una entrega)
  sitio: string | null;      // un pedido que va a varios lugares: cuál es este
  parte: string | null;      // una entrega dividida: «2 de 3»
  unidad: string | null;     // la unidad de negocio (Formas Shop, Corporate, NoEstrés)
  evento: boolean;
  beneficio: boolean;   // Beneficios al personal
  hecho: boolean;            // Logística (o el chofer) ya lo marcó hecho
  bultos: Bultos | null;     // los que se anotaron en la tarjeta (cronograma_bultos), por medida
  renglones: RenglonBultos[] | null;   // el detalle de la mesa: cantidad + medida + qué productos (deposito_bultos)
  notas: string[];           // las anotaciones de Logística de esta entrega y las de siempre de ese lugar (solo el texto)
  avisos: string[];          // los avisos del Cronograma («Se retira y se entrega el mismo día»…)
  comercial: string | null;  // de qué comercial es el pedido (Rodrigo 16/12/2026: «el depo también debería ver de qué comercial es»)
  responsables: string[];    // quién lo tiene en Producción (los asignados del PDV)
  // Las mismas personas con su foto (Rodrigo 18/12/2026: «la fotito a la comercial y la de producción»). La pantalla del
  // Depósito no recibe la lista de usuarios, así que la foto viaja acá. Sin foto, null: la pantalla pone las iniciales.
  comercial_foto: string | null;
  produccion: { nombre: string; foto: string | null }[];
  pdv_task: string;          // el PDV en Producción (para buscar sus responsables)
  productos: ProductoDeposito[];
  bocetos?: BocetoDeposito[];   // los bocetos generales del PDV: sin producto, o atados a uno que no se encuentra en Producción
}
// Un renglón de bultos (16/12/2026): «3 bultos de 30×40 con las botellas», «2 de 60×40 con mates y gorras».
// `productos`: ids de productos de la tarjeta; vacío = todo el pedido (general).
export interface RenglonBultos { cantidad: number; medida: '40x30' | '60x40' | 'otra'; detalle: string | null; productos: string[]; por_caja?: number; por_bulto?: number[] }
export interface DiaDeposito {
  hoy: string;
  // sale/entra: cuántas tarjetas hay; faltan: las que la mesa todavía no terminó (ni hechas ni con todo controlado);
  // problemas: las que tienen un problema sin resolver.
  dias: Array<{ fecha: string; nombre: 'atrasado' | 'hoy' | 'manana'; desde: string; hasta: string; sale: number; entra: number; pendientes: number; total: number; faltan: number; problemas: number }>;
  tarjetas: TarjetaDeposito[];
}

const masDias = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

// El día siguiente que se trabaja (sin sábados ni domingos): el viernes, «mañana» es el lunes.
function proximoHabil(d: string) {
  let x = masDias(d, 1);
  while ([0, 6].includes(new Date(`${x}T12:00:00Z`).getUTCDay())) x = masDias(x, 1);
  return x;
}

// Por qué algo que sale todavía no está listo, con lo que ya sabe el Cronograma (despachoDe): no llegó del proveedor o no
// volvió del impresor (y de dónde), o sigue en producción. Lo de la plata (no pagó) no se muestra en la mesa.
function faltaDe(m: Movimiento, listo: boolean | null): string | null {
  if (listo !== false || m.hecho) return null;
  const d = m.despacho;
  if (d?.estado === 'nollego') return d.lugar ? `Falta que llegue de ${d.lugar}` : 'Falta que llegue del proveedor o del impresor';
  return 'En producción';
}

// Las tarjetas de una lista de movimientos, recortadas para el depósito. Pura (sin base), para poder probarla aparte.
export function tarjetasDeposito(movs: Movimiento[]): TarjetaDeposito[] {
  const out = new Map<string, TarjetaDeposito>();
  const grupos = new Map<string, ProductoDeposito>();
  for (const m of movs) {
    const clave = `${m.fecha}|${m.tipo}|${m.pdv_task}|${m.lugar ?? ''}`;
    let t = out.get(clave);
    if (!t) {
      t = {
        clave, pedido_id: m.record_id ?? null, chat: null, sentido: sentido(m.tipo), tipo: m.tipo, que: m.retira_en ? 'Lo retira el cliente' : QUE[m.tipo], fecha: m.fecha, hora: m.hora ?? null,
        chofer: m.expreso?.nombre ?? m.chofer ?? null, retira_en_formas: !!m.retira_en, cliente: m.cliente ?? null, pdv: m.npdv ?? null,
        lugar: m.tipo === 'entrega' ? null : m.lugar ?? null, sitio: m.sitio ?? null, parte: m.parte && m.partes ? `${m.parte} de ${m.partes}` : null,
        unidad: m.unidad ?? null, evento: false, beneficio: !!m.beneficio, hecho: true, bultos: null, renglones: null, notas: [], avisos: [], comercial: null, comercial_foto: null, responsables: [], produccion: [], pdv_task: m.pdv_task, productos: [],
      };
      out.set(clave, t);
    }
    t.pedido_id ??= m.record_id ?? null;
    t.evento = t.evento || m.evento;
    t.hecho = t.hecho && m.hecho;
    // Los bultos quedan en la primera clave de la tarjeta (guardarBultos): se suman los que haya.
    if (m.bultos) t.bultos = t.bultos ? { c40: t.bultos.c40 + m.bultos.c40, c60: t.bultos.c60 + m.bultos.c60, otros: t.bultos.otros + m.bultos.otros } : { ...m.bultos };
    for (const n of m.notas ?? []) if (n.texto && !t.notas.includes(n.texto)) t.notas.push(n.texto);
    for (const a of m.avisos ?? []) if (a && !t.avisos.includes(a)) t.avisos.push(a);
    const cant = m.enviado?.cantidad ?? m.cantidad;
    const listo = t.sentido === 'sale' ? LISTOS.includes(m.estado) : null;
    const falta = faltaDe(m, listo);
    // Los talles de una prenda, juntos en una fila (como juntarTalles).
    const g = m.grupo && m.talle ? `${clave}|${m.grupo}|${m.dir ?? ''}` : null;
    const previo = g ? grupos.get(g) : undefined;
    if (previo) {
      previo.talles!.push({ id: m.id, talle: m.talle!, cantidad: cant });
      previo.ids.push(m.id);
      previo.cantidad = (previo.cantidad ?? 0) + (cant ?? 0);
      previo.hecho = previo.hecho && m.hecho;
      if (previo.listo != null) previo.listo = previo.listo && !!listo;
      previo.falta ??= falta;
      previo.foto ??= m.foto ?? null;
      previo.np ??= m.np ?? null;
      continue;
    }
    const p: ProductoDeposito = {
      id: m.id, nombre: (g ? m.producto : null) || m.articulo || 'Producto', cantidad: cant, talles: g ? [{ id: m.id, talle: m.talle!, cantidad: cant }] : null, ids: [m.id], control: null,
      foto: m.foto ?? null, listo, hecho: m.hecho, falta, np: m.np ?? null, ...(m.piezas ? { piezas: m.piezas } : {}),
    };
    if (g) grupos.set(g, p);
    t.productos.push(p);
  }
  // Por día, después por el grupo en el que se muestra (el mismo de la pantalla: así cada grupo sale una sola vez), por hora
  // fijada (sin hora, al final) y por lo que dice el título.
  return [...out.values()].sort((a, b) => a.fecha.localeCompare(b.fecha) || grupoDe(a).localeCompare(grupoDe(b))
    || (a.hora ?? '~').localeCompare(b.hora ?? '~') || (a.cliente ?? a.lugar ?? '').localeCompare(b.cliente ?? b.lugar ?? ''));
}
// El grupo de la lista (Deposito.tsx los titula): en lo que sale, por chofer (sin chofer y lo que retira el cliente, al
// final); en lo que entra, lo que traen al depósito y lo que va a buscar nuestro chofer.
export function grupoDe(t: Pick<TarjetaDeposito, 'sentido' | 'tipo' | 'retira_en_formas' | 'chofer'>) {
  if (t.sentido === 'entra') return t.tipo === 'ingreso' || t.tipo === 'ingreso_impresor' ? '1 Lo traen al depósito' : '2 Lo va a buscar nuestro chofer';
  if (t.retira_en_formas) return '3 Lo retira el cliente en Formas';
  return t.chofer ? `1 ${t.chofer}` : '2 Sin chofer asignado';
}

// «Hoy en el depósito»: lo atrasado de la última semana (sin hacer), hoy y el próximo día hábil. `fecha` cambia cuál es «hoy»
// (para mirar otro día desde Claude); sin fecha, el de hoy en Buenos Aires.
export async function diaDeposito(db: D1Database, user: User, fecha?: string): Promise<DiaDeposito> {
  if (!veDeposito(user)) throw new HttpError(403, 'Hoy en el depósito es de los perfiles Depósito, Logística y Producción.');
  if (fecha != null && fecha !== '' && !esDia(fecha)) throw new HttpError(400, 'La fecha va como AAAA-MM-DD.');
  const hoy = fecha || hoyBsAs();
  const manana = proximoHabil(hoy);
  const desde = masDias(hoy, -7);
  const v = await vistaCronograma(db, user, { desde, hasta: manana, sinListos: true });
  // Hoy y mañana, todo (lo hecho también, para que se vea qué salió); de los días anteriores, lo que quedó sin hacer.
  // De los anteriores también lo hecho que Logística todavía no verificó: «Para verificar» mira toda la semana (crítica del
  // 16/12/2026, punto 13). Para la mesa eso ya está terminado.
  const todas = tarjetasDeposito(v.movimientos.filter((m) => m.fecha === hoy || m.fecha === manana || m.fecha < hoy));
  await conControl(db, todas);
  const tarjetas = todas.filter((t) => t.fecha >= hoy || !t.hecho || t.productos.some((p) => p.control && !p.control.verificado));
  await Promise.all([conChat(db, user, tarjetas), conPersonas(db, tarjetas), conRenglones(db, tarjetas), conBocetos(db, tarjetas), conEntranAntes(db, tarjetas.flatMap((t) => t.productos))]);
  const cuenta = (filtro: (t: TarjetaDeposito) => boolean) => {
    const ts = tarjetas.filter(filtro);
    return { sale: ts.filter((t) => t.sentido === 'sale').length, entra: ts.filter((t) => t.sentido === 'entra').length, pendientes: ts.filter((t) => !t.hecho).length,
      total: ts.length, faltan: ts.filter((t) => !terminada(t)).length, problemas: ts.filter((t) => !t.hecho && t.productos.some((p) => p.control?.estado === 'problema')).length };
  };
  return {
    hoy,
    dias: [
      { fecha: masDias(hoy, -1), nombre: 'atrasado', desde, hasta: masDias(hoy, -1), ...cuenta((t) => t.fecha < hoy) },
      { fecha: hoy, nombre: 'hoy', desde: hoy, hasta: hoy, ...cuenta((t) => t.fecha === hoy) },
      { fecha: manana, nombre: 'manana', desde: manana, hasta: manana, ...cuenta((t) => t.fecha === manana) },
    ],
    tarjetas,
  };
}

// Buscar un PDV en toda la base, no solo en lo de hoy (Rodrigo 16/12/2026: «que puedan buscar por número de PDV y que les
// muestre exactamente cuándo está pactada la entrega, o si ya se entregó… aunque no esté en el día de hoy; esto es para
// control»). Trae todas sus tarjetas (entregas, retiros, ingresos, idas al impresor), pasadas y futuras, con su fecha y su
// estado, y lo que todavía no tiene fecha. Si sus fechas abarcan más de 200 días, las de los últimos 200.
export interface BusquedaPdv {
  pdv: string;
  encontrado: boolean;
  cliente: string | null;
  estado: string | null;     // el estado del PDV en Producción
  hoy: string;
  tarjetas: TarjetaDeposito[];
  bultos: TotalBultos | null;   // el total del PDV: lo que sale y lo que entra, sumado de todas sus tarjetas
  sin_fecha: Array<{ nombre: string; cantidad: number | null; estado: string }>;   // artículos todavía sin ninguna fecha
}
export async function buscarPdv(db: D1Database, user: User, q: unknown): Promise<BusquedaPdv> {
  if (!veDeposito(user)) throw new HttpError(403, 'Hoy en el depósito es de los perfiles Depósito, Logística y Producción.');
  const pdv = String(q ?? '').replace(/\D/g, '');
  if (pdv.length < 3 || pdv.length > 8) throw new HttpError(400, 'Escribí el número de PDV.');
  const hoy = hoyBsAs();
  const cab = await db.prepare(`SELECT p.task_id, p.cliente, p.estado, p.unidad, json_extract(r.props, '$.hs_pipeline_stage') AS etapa
      FROM produccion p LEFT JOIN records r ON r.id = p.record_id WHERE p.es_pdv = 1 AND p.npdv = ? ORDER BY p.actualizado DESC LIMIT 1`).bind(pdv)
    .first<{ task_id: string; cliente: string | null; estado: string; unidad: string | null; etapa: string | null }>();
  if (!cab) return { pdv, encontrado: false, cliente: null, estado: null, hoy, tarjetas: [], bultos: null, sin_fecha: [] };
  const filas = (await db.prepare(`SELECT task_id, kit_task, nombre, cantidad, estado, entrega_real, ingreso_proveedor, retiro_proveedor, egreso_impresor, retiro_impresor, ingreso_impresor
      FROM produccion WHERE pdv_task = ? AND es_pdv = 0 AND estado NOT IN ('anulado', 'anulada', 'cancelado')`).bind(cab.task_id)
    .all<{ task_id: string; kit_task: string | null; nombre: string; cantidad: number | null; estado: string } & Record<'entrega_real' | 'ingreso_proveedor' | 'retiro_proveedor' | 'egreso_impresor' | 'retiro_impresor' | 'ingreso_impresor', string | null>>()).results;
  // La entrega del PDV puede estar en el PDV y no en el artículo (COALESCE(a.entrega_real, p.entrega_real) del Cronograma).
  const pdvEntrega = (await db.prepare('SELECT entrega_real FROM produccion WHERE task_id = ?').bind(cab.task_id).first<{ entrega_real: string | null }>())?.entrega_real ?? null;
  const fechasDe = (f: typeof filas[number]) => [f.entrega_real ?? pdvEntrega, f.ingreso_proveedor, f.retiro_proveedor, f.egreso_impresor, f.retiro_impresor, f.ingreso_impresor]
    .map((x) => (x ?? '').slice(0, 10)).filter(esDia);
  const fechas = filas.flatMap(fechasDe).sort();
  // Las piezas de un artículo desglosado van con él.
  const sin_fecha = filas.filter((f) => !fechasDe(f).length && !filas.some((k) => k.task_id === f.kit_task)).map((f) => ({ nombre: f.nombre, cantidad: f.cantidad, estado: estadoVisible(f.estado, cab.etapa, cab.unidad) }));
  let tarjetas: TarjetaDeposito[] = [];
  if (fechas.length) {
    const hasta = fechas.at(-1)!;
    const desde = fechas[0] < masDias(hasta, -199) ? masDias(hasta, -199) : fechas[0];
    const v = await vistaCronograma(db, user, { desde, hasta, sinListos: true });
    tarjetas = tarjetasDeposito(v.movimientos.filter((m) => m.pdv_task === cab.task_id));
    await Promise.all([conChat(db, user, tarjetas), conControl(db, tarjetas), conPersonas(db, tarjetas), conRenglones(db, tarjetas), conBocetos(db, tarjetas), conEntranAntes(db, tarjetas.flatMap((t) => t.productos))]);
  }
  const bultos = (await bultosDePdvs(db, [cab.task_id])).get(cab.task_id) ?? null;
  return { pdv, encontrado: true, cliente: cab.cliente, estado: estadoVisible(cab.estado, cab.etapa, cab.unidad), hoy, tarjetas, bultos, sin_fecha };
}

// Lo que la mesa ya terminó: hecho, o con todos sus productos controlados.
export const terminada = (t: TarjetaDeposito) => t.hecho || (t.productos.length > 0 && t.productos.every((p) => p.control));

// De qué comercial es cada pedido (el dueño) y quién lo tiene en Producción (los asignados del PDV que tienen usuario o
// nombre en ClickUp). Solo el nombre: nada más de la parte comercial.
async function conPersonas(db: D1Database, tarjetas: TarjetaDeposito[]) {
  const pedidos = [...new Set(tarjetas.map((t) => t.pedido_id).filter((x): x is number => !!x))];
  const pdvs = [...new Set(tarjetas.map((t) => t.pdv_task).filter(Boolean))];
  const [duenios, asignados] = await Promise.all([
    pedidos.length ? db.prepare(`SELECT r.id, u.name, u.photo_url AS foto FROM records r JOIN users u ON u.id = r.owner_id WHERE r.id IN (SELECT value FROM json_each(?))`)
      .bind(JSON.stringify(pedidos)).all<{ id: number; name: string; foto: string | null }>() : null,
    pdvs.length ? db.prepare(`SELECT p.task_id, COALESCE(u.name, cp.nombre) AS name, COALESCE(u.photo_url, cp.foto) AS foto
        FROM produccion p, json_each(COALESCE(p.asignados, '[]')) a
        JOIN clickup_personas cp ON cp.clickup_id = a.value LEFT JOIN users u ON u.id = cp.user_id AND u.deleted_at IS NULL
        WHERE p.task_id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(pdvs)).all<{ task_id: string; name: string; foto: string | null }>() : null,
  ]);
  const comercial = new Map((duenios?.results ?? []).map((r) => [r.id, r]));
  const resp = new Map<string, { nombre: string; foto: string | null }[]>();
  for (const r of asignados?.results ?? []) {
    const l = resp.get(r.task_id) ?? [];
    if (r.name && !l.some((x) => x.nombre === r.name)) l.push({ nombre: r.name, foto: r.foto || null });
    resp.set(r.task_id, l);
  }
  for (const t of tarjetas) {
    const c = t.pedido_id ? comercial.get(t.pedido_id) : undefined;
    t.comercial = c?.name ?? null;
    t.comercial_foto = c?.foto || null;
    t.produccion = resp.get(t.pdv_task) ?? [];
    t.responsables = t.produccion.map((p) => p.nombre);
  }
}

// ---------- Bocetos del pedido, para control de la mesa ----------

const normNombre = (s: string | null | undefined) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
// Si un boceto es de un artículo de Producción: por código, o porque el nombre del artículo empieza con el del producto del
// pedido (la misma regla que el mail al impresor, produccionhub.ts).
const esDelArticulo = (b: { producto: string | null; producto_nombre: string | null }, a: { codigo: string | null; nombre: string }) =>
  (!!a.codigo && b.producto === a.codigo) || (!!b.producto_nombre && normNombre(a.nombre).startsWith(normNombre(b.producto_nombre)));

// Los bocetos de cada pedido de la lista: la última versión de cada producto. Los atados a un producto de la tarjeta van en
// ese producto; los generales (sin producto, o de un producto que no aparece en Producción, para que no se pierdan), en la
// tarjeta. Uno atado a un artículo que se mueve en otra tarjeta queda en la suya.
async function conBocetos(db: D1Database, tarjetas: TarjetaDeposito[]) {
  const pedidos = [...new Set(tarjetas.map((t) => t.pedido_id).filter((x): x is number => !!x))];
  if (!pedidos.length) return;
  const [sinLogo, bocs, arts] = await Promise.all([
    sinLogoDe(db, pedidos),
    db.prepare(`SELECT id, record_id, producto, producto_nombre, tipo, CASE WHEN cliente IN ('espera', 'mandar') THEN 'para_aprobar' ELSE estado END AS estado, version, nombre, mime FROM bocetos
        WHERE archived = 0 AND record_id IN (SELECT value FROM json_each(?)) ORDER BY version DESC, id DESC`).bind(JSON.stringify(pedidos))
      .all<{ id: number; record_id: number; producto: string | null; producto_nombre: string | null; tipo: string; estado: string; version: number; nombre: string; mime: string | null }>(),
    db.prepare(`SELECT p.task_id, p.codigo, p.nombre, COALESCE(p.record_id, d.record_id) AS record_id FROM produccion p LEFT JOIN produccion d ON d.task_id = p.pdv_task
        WHERE p.es_pdv = 0 AND COALESCE(p.record_id, d.record_id) IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(pedidos))
      .all<{ task_id: string; codigo: string | null; nombre: string; record_id: number }>(),
  ]);
  // La última versión de cada producto (o la última general).
  const ultimos = new Map<number, typeof bocs.results>();
  const vistos = new Set<string>();
  for (const b of bocs.results) {
    const k = `${b.record_id}|${b.producto ?? ''}`;
    if (vistos.has(k)) continue;
    vistos.add(k);
    ultimos.set(b.record_id, [...(ultimos.get(b.record_id) ?? []), b]);
  }
  const artsDe = new Map<number, typeof arts.results>();
  for (const a of arts.results) artsDe.set(a.record_id, [...(artsDe.get(a.record_id) ?? []), a]);
  const tarea = (id: string) => id.split(':')[0];
  for (const t of tarjetas) {
    const lista = t.pedido_id ? ultimos.get(t.pedido_id) ?? [] : [];
    const delPedido = t.pedido_id ? artsDe.get(t.pedido_id) ?? [] : [];
    const generales: BocetoDeposito[] = [];
    for (const p of t.productos) p.bocetos = [];
    for (const b of lista) {
      const item: BocetoDeposito = { id: b.id, nombre: b.nombre, tipo: b.tipo, estado: b.estado, version: b.version, mime: b.mime,
        producto: b.producto ? b.producto_nombre ?? b.producto : null, url: `/api/deposito/bocetos/${b.id}` };
      if (!b.producto) { generales.push(item); continue; }
      const enTarjeta = t.productos.filter((p) => p.ids.some((id) => { const a = delPedido.find((x) => x.task_id === tarea(id)); return a ? esDelArticulo(b, a) : false; }));
      if (enTarjeta.length) { for (const p of enTarjeta) p.bocetos!.push(item); continue; }
      if (!delPedido.some((a) => esDelArticulo(b, a))) generales.push(item);
    }
    t.bocetos = generales;
    // Lo que va sin logo (sinLogo.ts): que la mesa no le busque el boceto.
    for (const p of t.productos) if (p.ids.some((id) => sinLogo.tareas.has(tarea(id)))) p.sin_logo = true;
  }
  await conBocetosDeLaConversacion(db, tarjetas, bocs.results);
}

// Rodrigo 18/12/2026: «a veces las chicas simplemente los mandan por la conversación y por la dinámica del día no los
// relacionan a los productos». Si a algún producto de la tarjeta le falta el boceto y no hay bocetos generales, van como
// generales los adjuntos de la conversación del pedido (la de los comerciales y la interna) con la palabra «boceto» en el
// nombre, sin importar mayúsculas ni tildes. No cuentan los de mensajes borrados (se borran con el mensaje) ni los que
// todavía no se mandaron, y se saltea el que ya se cargó en un producto (mismo nombre). Los más nuevos primero, hasta 6.
const MAX_BOCETOS_CONVERSACION = 6;
async function conBocetosDeLaConversacion(db: D1Database, tarjetas: TarjetaDeposito[], cargados: Array<{ record_id: number; nombre: string }>) {
  const faltan = tarjetas.filter((t) => t.pedido_id && !(t.bocetos ?? []).length && (!t.productos.length || t.productos.some((p) => !p.sin_logo && !(p.bocetos ?? []).length)));
  const pedidos = [...new Set(faltan.map((t) => t.pedido_id!))];
  if (!pedidos.length) return;
  // «boc_to» deja pasar «bocéto» (LIKE no distingue mayúsculas en ASCII); el filtro fino es esNombreDeBoceto.
  const { results } = await db.prepare(`SELECT a.id, a.record_id, a.nombre, a.mime, m.created_at, u.name AS quien FROM mensaje_adjuntos a
      JOIN mensajes m ON m.id = a.mensaje_id LEFT JOIN users u ON u.id = m.user_id
      WHERE m.borrado_at IS NULL AND a.record_id IN (SELECT value FROM json_each(?)) AND a.nombre LIKE '%boc_to%' ORDER BY a.id DESC`)
    .bind(JSON.stringify(pedidos)).all<{ id: number; record_id: number; nombre: string; mime: string; created_at: string; quien: string | null }>();
  const por = new Map<number, BocetoDeposito[]>();
  for (const a of results) {
    if (!esNombreDeBoceto(a.nombre)) continue;
    if (cargados.some((b) => b.record_id === a.record_id && normNombre(b.nombre) === normNombre(a.nombre))) continue;
    const l = por.get(a.record_id) ?? [];
    if (l.length >= MAX_BOCETOS_CONVERSACION) continue;
    l.push({ id: a.id, nombre: a.nombre, tipo: 'conversacion', estado: '', version: 0, mime: a.mime, producto: null,
      url: `/api/deposito/adjuntos/${a.id}`, origen: 'conversacion', enviado: { quien: a.quien, at: a.created_at } });
    por.set(a.record_id, l);
  }
  for (const t of faltan) { const l = por.get(t.pedido_id!); if (l?.length) t.bocetos = l; }
}

// El archivo de un boceto, para verlo desde la mesa (la gente del depósito no tiene acceso a la unidad de Drive): solo de un
// pedido que pasa por el depósito.
export async function bocetoDeLaMesa(db: D1Database, user: User, id: number) {
  const b = await db.prepare('SELECT id, record_id, nombre, mime, drive_id FROM bocetos WHERE id = ? AND archived = 0').bind(Number(id) || 0)
    .first<{ id: number; record_id: number; nombre: string; mime: string | null; drive_id: string }>();
  if (!b) throw new HttpError(404, 'No existe el boceto.');
  await pedidoDeLaMesa(db, user, b.record_id);
  return b;
}

// ---------- Chat interno del pedido, desde la mesa ----------

// Cuántos mensajes internos tiene cada pedido de la lista y cuántos no leyó quien mira (los de otros después de lo último que
// leyó en esa pestaña, lo siga o no: en la mesa no se «sigue» una conversación).
async function conChat(db: D1Database, user: User, tarjetas: TarjetaDeposito[]) {
  const ids = [...new Set(tarjetas.map((t) => t.pedido_id).filter((x): x is number => !!x))];
  if (!ids.length) return;
  const { results } = await db.prepare(`SELECT m.record_id, COUNT(*) AS total,
      SUM(CASE WHEN m.id > COALESCE(p.leido_interno_hasta, 0) AND COALESCE(m.user_id, 0) != ?1 THEN 1 ELSE 0 END) AS sin_leer
    FROM mensajes m LEFT JOIN conversacion_participantes p ON p.record_id = m.record_id AND p.user_id = ?1
    WHERE m.interno = 1 AND m.borrado_at IS NULL AND m.record_id IN (SELECT value FROM json_each(?2)) GROUP BY m.record_id`)
    .bind(user.id, JSON.stringify(ids)).all<{ record_id: number; total: number; sin_leer: number }>();
  const por = new Map(results.map((r) => [r.record_id, { total: r.total, sin_leer: r.sin_leer }]));
  for (const t of tarjetas) if (t.pedido_id) t.chat = por.get(t.pedido_id) ?? { total: 0, sin_leer: 0 };
}

// Un pedido cuyo chat se puede abrir desde la mesa: un pedido que está (o estuvo) en Producción, o sea, que pasa por el depósito.
async function pedidoDeLaMesa(db: D1Database, user: User, id: number) {
  if (!veDeposito(user)) throw new HttpError(403, 'Hoy en el depósito es de los perfiles Depósito, Logística y Producción.');
  const r = await db.prepare(`SELECT r.id, r.name FROM records r WHERE r.id = ? AND r.object_type = 'order' AND r.archived = 0
      AND EXISTS (SELECT 1 FROM produccion p WHERE p.record_id = r.id)`).bind(Number(id) || 0).first<{ id: number; name: string }>();
  if (!r) throw new HttpError(404, 'No existe ese pedido en el depósito.');
  return r;
}

export interface MensajeDeposito {
  id: number; user_id: number | null; body: string; created_at: string; editado_at: string | null; borrado: boolean;
  responde_a: number | null; adjuntos: Array<{ id: number; nombre: string; mime: string; ancho: number | null; alto: number | null }>;
}

// El chat interno de un pedido: solo los mensajes internos (ni la conversación con los comerciales, ni la actividad), quién
// escribió (nombre y foto, del equipo) y hasta dónde leyó quien mira.
export async function chatDeposito(db: D1Database, ctx: Ctx, pedido: number) {
  const r = await pedidoDeLaMesa(db, ctx.user, pedido);
  const c = await conversacion(db, ctx, r.id, { limite: 200 });
  type M = { kind: string; interno?: boolean; id: number; user_id: number | null; body: string; created_at: string; editado_at?: string | null; borrado_at?: string | null;
    responde_a?: number | null; adjuntos?: Array<{ id: number; nombre: string; mime: string; ancho?: number | null; alto?: number | null }> };
  const mensajes: MensajeDeposito[] = (c.items as unknown as M[]).filter((i) => i.kind === 'mensaje' && i.interno).map((m) => ({
    id: m.id, user_id: m.user_id, body: m.body, created_at: m.created_at, editado_at: m.editado_at ?? null, borrado: !!m.borrado_at, responde_a: m.responde_a ?? null,
    adjuntos: (m.adjuntos ?? []).map((a) => ({ id: a.id, nombre: a.nombre, mime: a.mime, ancho: a.ancho ?? null, alto: a.alto ?? null })),
  }));
  const ids = [...new Set(mensajes.map((m) => m.user_id).filter((x): x is number => !!x))];
  const { results: personas } = ids.length ? await db.prepare('SELECT id, name, photo_url FROM users WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids))
    .all<{ id: number; name: string; photo_url: string | null }>() : { results: [] };
  return { pedido: r.id, nombre: r.name, mensajes, personas, leido_hasta: c.leido_interno_hasta ?? 0 };
}

// Escribir en el chat interno (siempre interno: desde la mesa no se escribe en la conversación de todos).
export async function escribirDeposito(db: D1Database, ctx: Ctx, pedido: number, input: { body?: unknown; responde_a?: unknown; adjuntos?: unknown }) {
  const r = await pedidoDeLaMesa(db, ctx.user, pedido);
  const m = await escribir(db, ctx, r.id, { body: input.body, responde_a: input.responde_a == null ? null : Number(input.responde_a), adjuntos: input.adjuntos, interno: true });
  return { id: (m as { id: number }).id };
}
export async function leidoDeposito(db: D1Database, ctx: Ctx, pedido: number, hasta: unknown) {
  const r = await pedidoDeLaMesa(db, ctx.user, pedido);
  return marcarLeido(db, ctx, r.id, Number(hasta), true);
}
// Una foto o un archivo para el próximo mensaje (el que muestra un problema, por ejemplo).
export async function adjuntoDeposito(db: D1Database, ctx: Ctx, pedido: number, archivo: File, medidas: { ancho?: unknown; alto?: unknown }) {
  const r = await pedidoDeLaMesa(db, ctx.user, pedido);
  return subirAdjunto(db, ctx, r.id, archivo, medidas);
}
// Ver un archivo del chat: solo de un mensaje interno (o uno propio que todavía no se mandó).
export async function verAdjuntoDeposito(env: Env, ctx: Ctx, id: number) {
  const db = env.DB;
  const fila = await db.prepare(`SELECT a.record_id, a.mensaje_id, a.nombre, m.interno FROM mensaje_adjuntos a LEFT JOIN mensajes m ON m.id = a.mensaje_id WHERE a.id = ?`)
    .bind(Number(id) || 0).first<{ record_id: number; mensaje_id: number | null; nombre: string; interno: number | null }>();
  // De la conversación con los comerciales, solo los bocetos (los que la mesa ve en la tarjeta; conBocetosDeLaConversacion).
  if (!fila || (fila.mensaje_id != null && !fila.interno && !esNombreDeBoceto(fila.nombre))) throw new HttpError(404, 'No existe el archivo.');
  await pedidoDeLaMesa(db, ctx.user, fila.record_id);
  return adjunto(env, ctx, id);
}

// ---------- Parte 2: el control de la mesa (OK o Problema por producto, cuántos llegaron y los bultos) ----------
// Parte 3: Logística lo verifica o lo devuelve. Rodrigo 16/12/2026: «es importante también que marquen cuántas llegaron».

// Los motivos de un problema. Las diferencias de cantidad no piden foto; lo demás, sí (para que Producción y Logística lo vean).
export const MOTIVOS = ['Llegaron menos', 'Llegaron de más', 'Vino dañado', 'Mal impreso o bordado', 'Talle o color equivocado', 'Producto equivocado', 'Otro'] as const;
const SIN_FOTO = new Set<string>(['Llegaron menos', 'Llegaron de más']);
// Quién verifica lo que controló la mesa: Logística (maneja entregas e ingresos) y los administradores.
export const puedeVerificar = (u: User) => u.role === 'admin' || (tienePerfil(u, 'logistica') && !esDeposito(u));
// Quién marca el control de la mesa (OK, problema, cuántos llegaron): Depósito, Producción y admin. Logística solo verifica o
// devuelve, para no pisar lo que contó la mesa (crítica del 16/12/2026, punto 12).
export const puedeControlar = (u: User) => veDeposito(u) && (u.role === 'admin' || esDeposito(u) || tienePerfil(u, 'produccion'));

interface FilaControl { mov_id: string; estado: 'ok' | 'problema'; motivo: string | null; nota: string | null; recibido: number | null; at: string; quien: string | null;
  verificado: 'ok' | 'devuelto' | null; verif_motivo: string | null; verif_at: string | null; verif_quien: string | null }
async function controlesDe(db: D1Database, ids: string[]) {
  if (!ids.length) return new Map<string, FilaControl>();
  const { results } = await db.prepare(`SELECT d.mov_id, d.estado, d.motivo, d.nota, d.recibido, d.at, u.name AS quien, d.verificado, d.verif_motivo, d.verif_at, v.name AS verif_quien
      FROM deposito_control d LEFT JOIN users u ON u.id = d.user_id LEFT JOIN users v ON v.id = d.verif_user WHERE d.mov_id IN (SELECT value FROM json_each(?))`)
    .bind(JSON.stringify(ids)).all<FilaControl>();
  return new Map(results.map((r) => [r.mov_id, r]));
}
// El control de una fila: el de su primer movimiento (todos se guardan juntos), con lo recibido de cada talle.
function controlDeFila(p: ProductoDeposito, por: Map<string, FilaControl>): ControlProducto | null {
  const f = p.ids.map((id) => por.get(id)).find(Boolean);
  if (!f) return null;
  const recibido: Record<string, number> = {};
  for (const id of p.ids) { const r = por.get(id)?.recibido; if (r != null) recibido[id] = r; }
  return { estado: f.estado, motivo: f.motivo, nota: f.nota, recibido: Object.keys(recibido).length ? recibido : null, quien: f.quien, at: f.at,
    verificado: f.verificado, verif_motivo: f.verif_motivo, verif_quien: f.verif_quien, verif_at: f.verif_at };
}
async function conControl(db: D1Database, tarjetas: TarjetaDeposito[]) {
  const ids = tarjetas.flatMap((t) => t.productos.flatMap((p) => p.ids));
  const [por, fotos] = await Promise.all([controlesDe(db, ids), fotosDe(db, ids)]);
  for (const t of tarjetas) for (const p of t.productos) { p.control = controlDeFila(p, por); p.foto_real = fotos.get(p.id) ?? null; }
}
async function fotosDe(db: D1Database, ids: string[]) {
  if (!ids.length) return new Map<string, FotoReal>();
  const { results } = await db.prepare(`SELECT f.mov_id, f.adjunto_id, f.at, u.name AS quien FROM deposito_foto f LEFT JOIN users u ON u.id = f.user_id
      WHERE f.mov_id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids)).all<FotoReal & { mov_id: string }>();
  return new Map(results.map((r) => [r.mov_id, { adjunto_id: r.adjunto_id, quien: r.quien, at: r.at }]));
}

// La tarjeta como está ahora (para validar lo que se marca): la del día de su clave.
async function tarjetaActual(db: D1Database, user: User, clave: unknown) {
  if (!veDeposito(user)) throw new HttpError(403, 'Hoy en el depósito es de los perfiles Depósito, Logística y Producción.');
  const fecha = String(clave ?? '').split('|')[0];
  if (!esDia(fecha)) throw new HttpError(400, 'Esa tarjeta no se reconoce.');
  const v = await vistaCronograma(db, user, { desde: fecha, hasta: fecha, sinListos: true });
  const t = tarjetasDeposito(v.movimientos.filter((m) => m.fecha === fecha)).find((x) => x.clave === clave);
  if (!t) throw new HttpError(404, 'No está esa tarjeta (puede que la hayan cambiado): actualizá la pantalla.');
  return t;
}
// La tarjeta con el detalle de sus bultos, para los rótulos de las cajas (rotulos.ts).
export async function tarjetaConBultos(db: D1Database, user: User, clave: unknown) {
  const t = await tarjetaActual(db, user, clave);
  await conRenglones(db, [t]);
  return t;
}
function filaDe(t: TarjetaDeposito, producto: unknown) {
  const p = t.productos.find((x) => x.id === producto || x.ids.includes(String(producto)));
  if (!p) throw new HttpError(404, 'Ese producto no está en la tarjeta: actualizá la pantalla.');
  return p;
}
const cantidadDe = (p: ProductoDeposito, id: string) => (p.talles ? p.talles.find((x) => x.id === id)?.cantidad : p.cantidad) ?? null;
const texto = (v: unknown, max: number) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max); return s || null; };

// Marcar un producto: OK, Problema (motivo, y foto salvo en las diferencias de cantidad) o deshacer (estado null).
// En lo que entra, `recibido` es cuántos llegaron (por talle: { id del movimiento: cantidad }; sin talles, un número).
// Si lo que llegó no es lo esperado, va como Problema («Llegaron menos» o «Llegaron de más»). Un problema deja un aviso en el
// chat interno del pedido, con las fotos, para Producción y Logística. Volver a marcar borra la verificación de Logística.
export async function controlar(env: Env, ctx: Ctx, input: { tarjeta?: unknown; producto?: unknown; estado?: unknown; motivo?: unknown; nota?: unknown; recibido?: unknown; adjuntos?: unknown }) {
  if (!puedeControlar(ctx.user)) throw new HttpError(403, 'El control lo marca la mesa del depósito: Logística lo verifica o lo devuelve.');
  const db = env.DB;
  const t = await tarjetaActual(db, ctx.user, input.tarjeta);
  const p = filaDe(t, input.producto);
  if (input.estado == null || input.estado === '') {
    const antes = await controlesDe(db, p.ids);
    await db.prepare('DELETE FROM deposito_control WHERE mov_id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(p.ids)).run();
    // Si el «Todo OK» de la mesa lo había marcado como llegado, deshacer el control lo vuelve a «por llegar».
    if (t.sentido === 'entra' && p.hecho && [...antes.values()].some((c) => c.estado === 'ok')) await llegado(env, ctx, t, p, false);
    return { control: null };
  }
  if (input.estado !== 'ok' && input.estado !== 'problema') throw new HttpError(400, 'El control es «ok» o «problema».');
  let estado: 'ok' | 'problema' = input.estado;
  // Cuántos llegaron: solo en lo que entra, y ahí siempre.
  const recibido = new Map<string, number>();
  if (t.sentido === 'entra') {
    const r = input.recibido;
    const cant = (v: unknown) => { const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > 999999) throw new HttpError(400, 'Cuántos llegaron va en números enteros.'); return n; };
    if (p.talles) {
      if (!r || typeof r !== 'object') throw new HttpError(400, 'Falta cuántos llegaron de cada talle.');
      for (const x of p.talles) { const v = (r as Record<string, unknown>)[x.id]; if (v == null || v === '') throw new HttpError(400, `Falta cuántos llegaron del talle ${x.talle}.`); recibido.set(x.id, cant(v)); }
    } else {
      if (r == null || r === '') throw new HttpError(400, 'Falta cuántos llegaron.');
      recibido.set(p.ids[0], cant(typeof r === 'object' ? (r as Record<string, unknown>)[p.ids[0]] : r));
    }
  } else if (input.recibido != null && input.recibido !== '') throw new HttpError(400, 'Cuántos llegaron se anota en lo que entra.');
  const llegaron = [...recibido.values()].reduce((a, b) => a + b, 0);
  const esperado = p.cantidad;
  const diferencia = t.sentido === 'entra' && esperado != null && llegaron !== esperado;
  let motivo = texto(input.motivo, 60);
  if (diferencia && estado === 'ok') { estado = 'problema'; motivo ??= llegaron < esperado! ? 'Llegaron menos' : 'Llegaron de más'; }
  if (estado === 'problema') {
    if (!motivo) throw new HttpError(400, 'Elegí qué pasó.');
    if (!(MOTIVOS as readonly string[]).includes(motivo)) throw new HttpError(400, `El motivo es uno de: ${MOTIVOS.join(', ')}.`);
  } else motivo = null;
  const nota = texto(input.nota, 500);
  const adjuntos = Array.isArray(input.adjuntos) ? input.adjuntos.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 6) : [];
  if (estado === 'problema' && !SIN_FOTO.has(motivo!) && !adjuntos.length) throw new HttpError(400, 'Sacale una foto al problema: es lo que ven Producción y Logística.');
  if (estado === 'problema' && motivo === 'Otro' && !nota) throw new HttpError(400, 'Contá en una línea qué pasó.');
  // El aviso en el chat interno del pedido (con las fotos).
  let mensaje: number | null = null;
  if (estado === 'problema' && t.pedido_id) {
    const cuanto = t.sentido === 'entra' && esperado != null ? ` Llegaron ${llegaron} de ${esperado}.` : '';
    const donde = t.sentido === 'entra' ? `${t.que.toLowerCase()}${t.lugar ? ` (${t.lugar})` : ''}` : t.que.toLowerCase();
    const body = `⚠️ Problema en «${p.nombre}»${t.pdv ? ` (PDV ${t.pdv})` : ''}, ${donde}: ${motivo}.${cuanto}${nota ? ` ${nota}` : ''}`;
    const m = await escribir(db, ctx, t.pedido_id, { body, adjuntos, interno: true });
    mensaje = (m as { id: number }).id;
  } else if (adjuntos.length) throw new HttpError(400, 'Las fotos van con un problema.');
  const at = now();
  await db.batch(p.ids.map((id) => db.prepare(`INSERT INTO deposito_control (mov_id, pedido_id, estado, motivo, nota, recibido, esperado, mensaje_id, user_id, at)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
      ON CONFLICT(mov_id) DO UPDATE SET pedido_id = ?2, estado = ?3, motivo = ?4, nota = ?5, recibido = ?6, esperado = ?7, mensaje_id = ?8, user_id = ?9, at = ?10,
        verificado = NULL, verif_motivo = NULL, verif_user = NULL, verif_at = NULL`)
    .bind(id, t.pedido_id, estado, motivo, nota, recibido.has(id) ? recibido.get(id)! : null, cantidadDe(p, id), mensaje, ctx.user.id, at)));
  // El «Todo OK» en lo que entra lo marca como llegado en el Cronograma (decidido por Rodrigo el 16/12/2026). Un problema
  // (llegaron menos, vino dañado…) no: eso lo resuelve Logística.
  let marcado = false;
  if (t.sentido === 'entra' && estado === 'ok' && !p.hecho) marcado = await llegado(env, ctx, t, p, true);
  return { control: controlDeFila(p, await controlesDe(db, p.ids)), marcado_llegado: marcado };
}
// La «Foto real» de un producto, al salir o al entrar (Rodrigo 16/12/2026: «por cada producto una foto», por ahora
// opcional). `adjunto` es una foto ya subida al chat del pedido (POST /deposito/chat/:pedido/adjuntos) y todavía sin mandar;
// null la saca. Deja un aviso con la foto en el chat interno, así la ven Producción, Logística y la ficha del pedido.
// La marcan los mismos que el control (la mesa, Producción y admin).
export async function fotoReal(env: Env, ctx: Ctx, input: { tarjeta?: unknown; producto?: unknown; adjunto?: unknown }) {
  if (!puedeControlar(ctx.user)) throw new HttpError(403, 'La foto real la saca la mesa del depósito.');
  const db = env.DB;
  const t = await tarjetaActual(db, ctx.user, input.tarjeta);
  const p = filaDe(t, input.producto);
  if (!t.pedido_id) throw new HttpError(400, 'Esa tarjeta no tiene pedido: la foto va en el chat interno del pedido.');
  if (input.adjunto == null || input.adjunto === '') {
    await db.prepare('DELETE FROM deposito_foto WHERE mov_id = ?').bind(p.id).run();
    return { foto_real: null };
  }
  const id = Number(input.adjunto);
  const a = Number.isInteger(id) && id > 0 ? await db.prepare('SELECT record_id, mensaje_id, mime FROM mensaje_adjuntos WHERE id = ?').bind(id)
    .first<{ record_id: number; mensaje_id: number | null; mime: string }>() : null;
  if (!a || a.record_id !== t.pedido_id || a.mensaje_id != null) throw new HttpError(400, 'Esa foto no está: volvé a sacarla.');
  if (!String(a.mime).startsWith('image/')) throw new HttpError(400, 'La foto real va como imagen.');
  const cuando = t.sentido === 'sale' ? 'al salir' : 'al entrar';
  const body = `📷 Foto real de «${p.nombre}»${t.pdv ? ` (PDV ${t.pdv})` : ''}, ${cuando}${t.sentido === 'entra' && t.lugar ? ` (${t.lugar})` : ''}.`;
  const m = await escribir(db, ctx, t.pedido_id, { body, adjuntos: [id], interno: true }) as { id: number };
  await db.prepare(`INSERT INTO deposito_foto (mov_id, pedido_id, adjunto_id, mensaje_id, user_id, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
      ON CONFLICT(mov_id) DO UPDATE SET pedido_id = ?2, adjunto_id = ?3, mensaje_id = ?4, user_id = ?5, at = ?6`)
    .bind(p.id, t.pedido_id, id, m.id, ctx.user.id, now()).run();
  return { foto_real: (await fotosDe(db, [p.id])).get(p.id) ?? null };
}

// Marca (o desmarca) como hecho en el Cronograma los artículos de una fila de lo que entra. Si falla (ClickUp, por ejemplo),
// el control queda igual: Logística lo puede marcar a mano.
async function llegado(env: Env, ctx: Ctx, t: TarjetaDeposito, p: ProductoDeposito, hecho: boolean) {
  try {
    await marcarHecho(env, ctx, { ids: [...new Set(p.ids.map((id) => id.split(':')[0]))], tipo: t.tipo, hecho }, { desdeDeposito: true });
    return true;
  } catch (e) { console.warn('deposito: no se pudo marcar llegado', (e as Error).message); return false; }
}

// Los bultos de la tarjeta, desde la mesa (en la misma tabla que la Ruta y el Cronograma: cronograma_bultos).
// Con `renglones` (16/12/2026), el detalle: cada uno cantidad + medida + a qué productos va; el total por medida sale de
// sumarlos (40×30 y 60×40 van a la cuenta de la camioneta, el resto a «otros»). Sin renglones, c40/c60/otros como antes.
export async function bultosDeposito(env: Env, ctx: Ctx, input: { tarjeta?: unknown; c40?: unknown; c60?: unknown; otros?: unknown; renglones?: unknown }) {
  const t = await tarjetaActual(env.DB, ctx.user, input.tarjeta);
  const claves = t.productos.flatMap((p) => p.ids);
  if (input.renglones === undefined) return { ...(await guardarBultos(env, ctx, { claves, c40: input.c40, c60: input.c60, otros: input.otros }, true)), renglones: null };
  const renglones = leerRenglones(t, input.renglones);
  // El total: si hay renglones a mano (sin producto, o con varios: bultos combinados), son esos; si no, la suma de los de
  // cada producto (Rodrigo 16/12/2026: «bultos totales abajo, que es la suma de los productos o se pone ahí»).
  const manual = renglones.filter((r) => r.productos.length !== 1);
  const suma = { c40: 0, c60: 0, otros: 0 };
  for (const r of manual.length ? manual : renglones) suma[r.medida === '40x30' ? 'c40' : r.medida === '60x40' ? 'c60' : 'otros'] += r.cantidad;
  if (suma.c40 > 9999 || suma.c60 > 9999 || suma.otros > 9999) throw new HttpError(400, 'Son demasiados bultos: revisá las cantidades.');
  const res = await guardarBultos(env, ctx, { claves, ...suma }, true);
  if (res.clave && renglones.length) {
    await env.DB.prepare('INSERT OR REPLACE INTO deposito_bultos (clave, renglones, user_id, at) VALUES (?, ?, ?, ?)')
      .bind(res.clave, JSON.stringify(renglones), ctx.user.id, now()).run();
  }
  // Vacío si no hay nada que recordar (todo genérico): la base rechaza un lote sin sentencias.
  const recuerdo = recordarEntran(env.DB, ctx.user.id, t.productos, renglones);
  if (recuerdo.length) await env.DB.batch(recuerdo);
  return { ...res, renglones: renglones.length ? renglones : null };
}
const MEDIDA_RENGLON: Record<string, RenglonBultos['medida']> = { '40x30': '40x30', '30x40': '40x30', '60x40': '60x40', '40x60': '60x40', otra: 'otra' };
function leerRenglones(t: TarjetaDeposito, v: unknown): RenglonBultos[] {
  if (!Array.isArray(v)) throw new HttpError(400, 'Los renglones van en una lista.');
  if (v.length > 200) throw new HttpError(400, 'Son demasiados renglones (hasta 200).');
  const ids = new Set(t.productos.map((p) => p.id));
  return v.flatMap((x): RenglonBultos[] => {
    const r = (x ?? {}) as Record<string, unknown>;
    const productos = Array.isArray(r.productos) ? [...new Set(r.productos.map((p) => filaDe(t, p).id))].filter((p) => ids.has(p)) : [];
    // Cuántos entran por bulto (29/12/2026): solo en los de un producto. Sin `cantidad`, los bultos se calculan.
    const por = r.por_caja == null ? null : Number(r.por_caja);
    if (por != null && !(por > 0 && por <= 999999)) throw new HttpError(400, 'Cuántos entran por bulto es un número mayor que 0.');
    if (por != null && productos.length !== 1) throw new HttpError(400, 'Cuántos entran por bulto se dice de un solo producto.');
    const lleva = por == null ? null : t.productos.find((p) => p.id === productos[0])?.cantidad ?? null;
    if (por != null && r.cantidad == null && !lleva) throw new HttpError(400, 'Ese producto no tiene cantidad: decí cuántos bultos son.');
    const cantidad = r.cantidad == null && por != null ? bultosPara(lleva!, por) : Number(r.cantidad ?? 0);
    if (!Number.isInteger(cantidad) || cantidad < 0 || cantidad > 9999) throw new HttpError(400, 'La cantidad de bultos es un número entero (de 0 a 9999).');
    if (!cantidad) return [];   // un renglón en 0 no cuenta
    // Cuánto va en cada bulto, corregido a mano (29/12/2026): tiene que sumar bien al imprimir; acá, uno por bulto.
    const cada = r.por_bulto == null ? null : Array.isArray(r.por_bulto) ? r.por_bulto.map(Number) : [];
    if (cada && (cada.length !== cantidad || cada.length > 200 || cada.some((n) => !(n > 0 && n <= 999999)))) throw new HttpError(400, '`por_bulto` lleva un número mayor que 0 por cada bulto (hasta 200).');
    if (cada && (por != null || productos.length !== 1)) throw new HttpError(400, 'Cuánto va en cada bulto se dice de un solo producto, y sin cuántos entran.');
    const medida = MEDIDA_RENGLON[String(r.medida ?? '').toLowerCase().replace(/[×\s]/g, 'x').replace(/x+/g, 'x')];
    if (!medida) throw new HttpError(400, 'La medida es «40x30», «60x40» u «otra».');
    const detalle = medida === 'otra' ? texto(r.detalle, 30) : null;
    return [{ cantidad, medida, detalle, productos, ...(por != null ? { por_caja: por } : {}), ...(cada ? { por_bulto: cada } : {}) }];
  });
}
// El detalle en renglones de cada tarjeta (deposito_bultos), si el total sigue siendo el de cronograma_bultos.
export async function conRenglones(db: D1Database, tarjetas: TarjetaDeposito[]) {
  const ids = tarjetas.flatMap((t) => t.productos.flatMap((p) => p.ids));
  if (!ids.length) return;
  const { results } = await db.prepare('SELECT clave, renglones FROM deposito_bultos WHERE clave IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids)).all<{ clave: string; renglones: string }>();
  const por = new Map(results.map((r) => [r.clave, JSON.parse(r.renglones) as RenglonBultos[]]));
  for (const t of tarjetas) {
    const rs = t.productos.flatMap((p) => p.ids).flatMap((id) => por.get(id) ?? []);
    const vivos = new Set(t.productos.map((p) => p.id));
    t.renglones = rs.length ? rs.map((r) => ({ ...r, productos: r.productos.filter((p) => vivos.has(p)) })) : null;
  }
}

// Parte 3: Logística verifica lo que controló la mesa («ok») o lo devuelve con un motivo («devolver»; vuelve a la mesa y avisa
// en el chat interno), o deshace su verificación («deshacer»). Sin `producto`, todos los controlados de la tarjeta.
export async function verificar(env: Env, ctx: Ctx, input: { tarjeta?: unknown; producto?: unknown; accion?: unknown; motivo?: unknown; adjuntos?: unknown }) {
  if (!puedeVerificar(ctx.user)) throw new HttpError(403, 'Lo que controla el depósito lo verifican Logística y los administradores.');
  const db = env.DB;
  const t = await tarjetaActual(db, ctx.user, input.tarjeta);
  const filas = input.producto != null && input.producto !== '' ? [filaDe(t, input.producto)] : t.productos;
  const por = await controlesDe(db, filas.flatMap((p) => p.ids));
  const controladas = filas.filter((p) => p.ids.some((id) => por.has(id)));
  if (!controladas.length) throw new HttpError(400, 'Todavía no hay nada controlado por el depósito en esa tarjeta.');
  const ids = controladas.flatMap((p) => p.ids).filter((id) => por.has(id));
  const accion = input.accion;
  if (accion === 'deshacer') {
    await db.prepare('UPDATE deposito_control SET verificado = NULL, verif_motivo = NULL, verif_user = NULL, verif_at = NULL WHERE mov_id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids)).run();
  } else if (accion === 'ok' || accion === 'devolver') {
    const motivo = accion === 'devolver' ? texto(input.motivo, 300) : null;
    if (accion === 'devolver' && !motivo) throw new HttpError(400, 'Contale al depósito qué hay que revisar.');
    await db.prepare(`UPDATE deposito_control SET verificado = ?, verif_motivo = ?, verif_user = ?, verif_at = ? WHERE mov_id IN (SELECT value FROM json_each(?))`)
      .bind(accion === 'ok' ? 'ok' : 'devuelto', motivo, ctx.user.id, now(), JSON.stringify(ids)).run();
    if (accion === 'devolver' && t.pedido_id) {
      const que = controladas.length === 1 ? `«${controladas[0].nombre}»` : `${controladas.length} productos`;
      // Con fotos, si Logística sacó (crítica del 16/12/2026: el panel de «Devolver» como el de «Problema»).
      const adjuntos = Array.isArray(input.adjuntos) ? input.adjuntos.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 6) : [];
      await escribir(db, ctx, t.pedido_id, { body: `↩️ Logística devolvió el control de ${que}${t.pdv ? ` (PDV ${t.pdv})` : ''}: ${motivo}`, adjuntos, interno: true });
    }
  } else throw new HttpError(400, 'La acción es «ok», «devolver» o «deshacer».');
  const nuevos = await controlesDe(db, ids);
  return { productos: controladas.map((p) => ({ id: p.id, control: controlDeFila(p, nuevos) })) };
}

// Para Logística: lo que la mesa controló y todavía nadie verificó (o lo devuelto que la mesa volvió a marcar), de los días
// de «Hoy en el depósito». Es el filtro «Para verificar» de la pantalla y la herramienta del conector.
export function paraVerificar(d: DiaDeposito) {
  return d.tarjetas.filter((t) => t.productos.some((p) => p.control && !p.control.verificado));
}
