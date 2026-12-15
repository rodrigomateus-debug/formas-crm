// Perfil Depósito (pedido de Rodrigo del 15/12/2026; docs/DEPOSITO.md): los chicos de la mesa de producción y depósito
// (remanejo, picking, control de calidad, carga y descarga). Una sola pantalla, «Hoy en el depósito»: el Cronograma visto
// desde la mesa, con lo que sale y lo que entra, y nada de plata, vendedoras ni la parte comercial.
//
// Parte 1 (este archivo): la lista del día, solo para mirar. Se arma en el servidor a partir del Cronograma (vistaCronograma)
// y se recorta acá, así lo que no le toca al depósito nunca llega a la pantalla: ni el pago ni el saldo (el despacho), ni el
// la vendedora, ni la dirección, ni el remito. Las partes que siguen suman el control por producto (OK o problema) y los
// bultos; Logística los verifica.
//
// Chat interno (Rodrigo 15/12/2026: «que tengan acceso al chat INTERNO únicamente para hablar con Producción y Logística»): en
// cada tarjeta, el chat interno del pedido (el mismo de la pestaña «🔒 Interno» de la conversación, conversacion.ts). De la
// conversación ven y escriben solo esos mensajes: nada de lo que se habla con los comerciales, ni la actividad del pedido.
import type { Ctx, User } from './env';
import { HttpError } from './env';
import { adjunto, conversacion, escribir, marcarLeido, subirAdjunto } from './conversacion';
import { esDia, hoyBsAs, vistaCronograma, type Movimiento, type Tipo } from './cronograma';
import { esDeposito, tienePerfil } from './alcance';
import type { Bultos } from '../../web/src/bultos';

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
  retiro_proveedor: 'Se busca al proveedor', retiro_impresor: 'Se busca al impresor',
};
// Producción ya lo terminó (como LISTOS_DESP de cronograma.ts): en una entrega, el producto está listo para salir.
const LISTOS = ['listo para entergar', 'listo para entregar', 'parcial entregado', 'entregados'];

export interface ProductoDeposito {
  id: string;                // el movimiento («tarea:tipo» o «tarea:tipo@dir»), la clave de su control y sus bultos
  nombre: string;            // el producto, sin el talle
  cantidad: number | null;   // la que va (si se anotó una demasía, esa)
  talles: Array<{ talle: string; cantidad: number | null }> | null;   // una prenda en varios talles, en una sola fila
  foto: string | null;
  listo: boolean | null;     // en lo que sale: si Producción ya lo terminó (null en lo que entra)
  hecho: boolean;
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
  hecho: boolean;            // Logística (o el chofer) ya lo marcó hecho
  bultos: Bultos | null;     // los que se anotaron en la tarjeta (cronograma_bultos), por medida
  notas: string[];           // las anotaciones de Logística de esta entrega y las de siempre de ese lugar (solo el texto)
  productos: ProductoDeposito[];
}
export interface DiaDeposito {
  hoy: string;
  dias: Array<{ fecha: string; nombre: 'atrasado' | 'hoy' | 'manana'; desde: string; hasta: string; sale: number; entra: number; pendientes: number }>;
  tarjetas: TarjetaDeposito[];
}

const masDias = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

// El día siguiente que se trabaja (sin sábados ni domingos): el viernes, «mañana» es el lunes.
function proximoHabil(d: string) {
  let x = masDias(d, 1);
  while ([0, 6].includes(new Date(`${x}T12:00:00Z`).getUTCDay())) x = masDias(x, 1);
  return x;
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
        unidad: m.unidad ?? null, evento: false, hecho: true, bultos: null, notas: [], productos: [],
      };
      out.set(clave, t);
    }
    t.pedido_id ??= m.record_id ?? null;
    t.evento = t.evento || m.evento;
    t.hecho = t.hecho && m.hecho;
    // Los bultos quedan en la primera clave de la tarjeta (guardarBultos): se suman los que haya.
    if (m.bultos) t.bultos = t.bultos ? { c40: t.bultos.c40 + m.bultos.c40, c60: t.bultos.c60 + m.bultos.c60, otros: t.bultos.otros + m.bultos.otros } : { ...m.bultos };
    for (const n of m.notas ?? []) if (n.texto && !t.notas.includes(n.texto)) t.notas.push(n.texto);
    const cant = m.enviado?.cantidad ?? m.cantidad;
    const listo = t.sentido === 'sale' ? LISTOS.includes(m.estado) : null;
    // Los talles de una prenda, juntos en una fila (como juntarTalles).
    const g = m.grupo && m.talle ? `${clave}|${m.grupo}|${m.dir ?? ''}` : null;
    const previo = g ? grupos.get(g) : undefined;
    if (previo) {
      previo.talles!.push({ talle: m.talle!, cantidad: cant });
      previo.cantidad = (previo.cantidad ?? 0) + (cant ?? 0);
      previo.hecho = previo.hecho && m.hecho;
      if (previo.listo != null) previo.listo = previo.listo && !!listo;
      previo.foto ??= m.foto ?? null;
      continue;
    }
    const p: ProductoDeposito = {
      id: m.id, nombre: (g ? m.producto : null) || m.articulo || 'Producto', cantidad: cant, talles: g ? [{ talle: m.talle!, cantidad: cant }] : null,
      foto: m.foto ?? null, listo, hecho: m.hecho,
    };
    if (g) grupos.set(g, p);
    t.productos.push(p);
  }
  // Por día, después por hora fijada (sin hora, al final), por quién lo lleva y por cliente.
  return [...out.values()].sort((a, b) => a.fecha.localeCompare(b.fecha) || (a.hora ?? '~').localeCompare(b.hora ?? '~')
    || (a.chofer ?? '~').localeCompare(b.chofer ?? '~') || (a.cliente ?? a.lugar ?? '').localeCompare(b.cliente ?? b.lugar ?? ''));
}

// «Hoy en el depósito»: lo atrasado de la última semana (sin hacer), hoy y el próximo día hábil. `fecha` cambia cuál es «hoy»
// (para mirar otro día desde Claude); sin fecha, el de hoy en Buenos Aires.
export async function diaDeposito(db: D1Database, user: User, fecha?: string): Promise<DiaDeposito> {
  if (!veDeposito(user)) throw new HttpError(403, 'Hoy en el depósito es de los perfiles Depósito, Logística y Producción.');
  if (fecha != null && fecha !== '' && !esDia(fecha)) throw new HttpError(400, 'La fecha va como AAAA-MM-DD.');
  const hoy = fecha || hoyBsAs();
  const manana = proximoHabil(hoy);
  const desde = masDias(hoy, -7);
  const v = await vistaCronograma(db, user, { desde, hasta: manana });
  // Hoy y mañana, todo (lo hecho también, para que se vea qué salió); de los días anteriores, lo que quedó sin hacer.
  const tarjetas = tarjetasDeposito(v.movimientos.filter((m) => m.fecha === hoy || m.fecha === manana || (m.fecha < hoy && !m.hecho)));
  await conChat(db, user, tarjetas);
  const cuenta = (filtro: (t: TarjetaDeposito) => boolean) => {
    const ts = tarjetas.filter(filtro);
    return { sale: ts.filter((t) => t.sentido === 'sale').length, entra: ts.filter((t) => t.sentido === 'entra').length, pendientes: ts.filter((t) => !t.hecho).length };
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
export async function verAdjuntoDeposito(db: D1Database, ctx: Ctx, id: number) {
  const fila = await db.prepare(`SELECT a.record_id, a.mensaje_id, m.interno FROM mensaje_adjuntos a LEFT JOIN mensajes m ON m.id = a.mensaje_id WHERE a.id = ?`)
    .bind(Number(id) || 0).first<{ record_id: number; mensaje_id: number | null; interno: number | null }>();
  if (!fila || (fila.mensaje_id != null && !fila.interno)) throw new HttpError(404, 'No existe el archivo.');
  await pedidoDeLaMesa(db, ctx.user, fila.record_id);
  return adjunto(db, ctx, id);
}
