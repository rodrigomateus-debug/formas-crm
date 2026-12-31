import { esBeneficio } from '../../web/src/beneficiosRegla';
import Anthropic from '@anthropic-ai/sdk';
import { conAdjuntos, type AdjuntoEnc } from './encargoAdjuntos';
import { hoyDePrueba } from './reloj';
import type { RenglonBultos } from './deposito';
import type { Ctx, Env, User } from './env';
import { HttpError, now } from './env';
import { Budget } from './budget';
import { norm } from './clickup';
import { despachos, juntarExpresos } from './despachos';
import { estadoVisible } from './estadoVentas';
import { CERRADOS, ESTADOS_PEC, bultosDePdvs, claveProveedor, editarProduccion, estadosPec, fotosConPropias, lista, refrescarPdv, type FilaDb, type TotalBultos } from './produccion';
import { finnegansPedidoVenta, finnegansToken } from './finnegans';
import { ORDER_ANTICIPO, updateRecord } from './records';
import { direccionDeEntrega } from '../../scripts/pedidos-totales.mjs';
import { clavesDeTareas, direccionDesdeRuta, direccionesDePedidos, lugar as lugarGoogle, productosDelPedido, type DireccionPedido } from './direcciones';
import { MODELO } from './remitos';
import { normalizarUbicacion } from '../../web/src/localidades';
import { destinoDeDireccion, leerDestinos, textoDestino, type DestinoExpreso } from '../../web/src/destinosExpreso';
import { empresaDePedidos, notasPara, type NotaLogistica } from './logistica';
import { npDeArticulos } from './npproveedor';
import { FECHAS_KIT, leerPiezas, PIEZAS_SQL, SIN_PIEZAS_SQL, type PiezaMov } from './kits';
import { compararTalles, nombreSinTalle, talleCanonico } from './talles';
import { vehiculos } from './vehiculos';
import { viajesHechos } from './muestras';
import { distanciaKm, dondeEntra as posicionNueva, optimizar, textoPactada, ventanaPactada, type Destino, type ModoHora, type Pactada, type Punto } from '../../web/src/ruta';
import { conPerfilSql, tienePerfil } from './alcance';
import { actualizarEntregaReal, comercialesYBackoffice, pedidosDeTareas, type CambioEntrega } from './entregaReal';
import { likeContiene, likeEmpieza, sinTildesSql } from './like';
import { compararItems, nombresCortos, type ItemCambio } from './itemsEntrega';
import { nombrarGenericos } from './genericos';
import { itemsAntesDe, itemsDePedidos } from './itemsPedido';

// Cronograma (pedido de Rodrigo del 12/11/2026): reemplaza la planilla «Cronograma Semanal» de Logística. La planilla
// repetía a mano lo que ya está en ClickUp, y las dos se desfasaban. Acá los movimientos no se cargan: salen de las
// fechas de cada artículo (tabla `produccion`, que llena la sincronización de ClickUp):
//
//   Entregas  ← ENTREGAS (FECHA REAL)          Retiros ← RETIROS (PROVEEDOR) y RETIRO (IMPRESOR)
//   Ingresos  ← INGRESO (PROVEEDOR) e          Egresos ← EGRESO (IMPRESOR)
//               INGRESO (IMPRESOR)
//
// Mover un movimiento a otro día escribe la fecha en ClickUp (o en el Hub, sin réplica) y, en las entregas, la fecha real
// de entrega del pedido, con su historial y el aviso al comercial (entregaReal.ts); marcarlo como hecho cambia el estado del artículo en
// ClickUp. Vale para todas las unidades, aunque producción todavía trabaje Corporate en ClickUp. Lo único propio son las
// notas sueltas, los feriados, lo que se marcó como hecho y los recorridos de cada día (docs/CRONOGRAMA.md).

export const TIPOS = {
  entrega: { col: 'entrega_real', rol: null, nombre: 'Entrega' },
  ingreso: { col: 'ingreso_proveedor', rol: 'proveedor', nombre: 'Ingreso' },
  retiro_proveedor: { col: 'retiro_proveedor', rol: 'proveedor', nombre: 'Retiro' },
  egreso: { col: 'egreso_impresor', rol: 'impresor', nombre: 'Egreso' },
  retiro_impresor: { col: 'retiro_impresor', rol: 'impresor', nombre: 'Retiro' },
  ingreso_impresor: { col: 'ingreso_impresor', rol: 'impresor', nombre: 'Ingreso' },
} as const;
export type Tipo = keyof typeof TIPOS;
const esTipo = (t: unknown): t is Tipo => typeof t === 'string' && t in TIPOS;
// Los que llegan solos al depósito (los trae el proveedor o el impresor): no son una parada de ningún recorrido.
export const llega = (t: Tipo) => t === 'ingreso' || t === 'ingreso_impresor';
export const esDia = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`));

// A qué estado pasa el artículo en ClickUp cuando se marca hecho cada movimiento. Se puede cambiar en la configuración
// del cronograma (settings `cronograma`).
const ESTADO_AL_HACER: Record<Tipo, string> = {
  ingreso: 'en control de depósito', retiro_proveedor: 'en control de depósito', egreso: 'en el impresor',
  retiro_impresor: 'en revision', ingreso_impresor: 'en revision', entrega: 'entregados',
};
// Con el artículo en estos estados, lo anterior a la entrega ya pasó: no se lo vuelve atrás.
const AVANZADOS = ['listo para entergar', 'listo para entregar', 'parcial entregado', 'entregados'];

export interface Base { id: string; nombre: string; direccion: string }
// `interior_km` (pedido de Rodrigo del 21/12/2026): una entrega a más de esos km en línea recta del depósito más cercano
// es al interior y se despacha en un expreso, no la lleva el chofer. 0 apaga la detección.
export interface CronogramaConfig { bases: Base[]; estados: Record<Tipo, string>; interior_km: number }
export const INTERIOR_KM = 70;
const BASES: Base[] = [
  { id: 'roca', nombre: 'Depósito Gral. Roca', direccion: 'General Roca 4250, Florida Oeste, Vicente López, Buenos Aires' },
  { id: 'matienzo', nombre: 'Oficina Matienzo', direccion: 'Matienzo 1308, Florida Oeste, Vicente López, Buenos Aires' },
];
export async function cronogramaConfig(db: D1Database): Promise<CronogramaConfig> {
  const r = await db.prepare("SELECT value FROM settings WHERE key = 'cronograma'").first<{ value: string }>();
  let c: Partial<CronogramaConfig> = {};
  try { c = r ? JSON.parse(r.value) : {}; } catch { /* rota: la de siempre */ }
  const bases = Array.isArray(c.bases) && c.bases.length ? c.bases.filter((b) => b && b.id && b.direccion) : BASES;
  const km = Number(c.interior_km);
  return { bases: bases.length ? bases : BASES, estados: { ...ESTADO_AL_HACER, ...(c.estados ?? {}) }, interior_km: Number.isFinite(km) && km >= 0 ? km : INTERIOR_KM };
}
export async function guardarCronogramaConfig(db: D1Database, cfg: Partial<CronogramaConfig>) {
  const actual = await cronogramaConfig(db);
  const bases = Array.isArray(cfg.bases) ? cfg.bases.map((b, i) => ({ id: String(b.id || `base${i + 1}`), nombre: String(b.nombre ?? '').trim() || `Base ${i + 1}`, direccion: String(b.direccion ?? '').trim() })).filter((b) => b.direccion) : actual.bases;
  const estados = { ...actual.estados };
  for (const [k, v] of Object.entries(cfg.estados ?? {})) if (esTipo(k) && typeof v === 'string' && v.trim()) estados[k] = v.toLowerCase().trim();
  const km = cfg.interior_km === undefined ? actual.interior_km : Number(cfg.interior_km);
  if (!Number.isFinite(km) || km < 0 || km > 2000) throw new HttpError(400, 'El límite del interior va en km, entre 0 (apagado) y 2000.');
  const nuevo = { bases: bases.length ? bases : actual.bases, estados, interior_km: Math.round(km) };
  await db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('cronograma', ?)").bind(JSON.stringify(nuevo)).run();
  return nuevo;
}

// Logística, Producción y los administradores editan; el resto mira.
export const puedeEditarCronograma = (u: User) => u.role !== 'viewer' && (u.role === 'admin' || tienePerfil(u, 'logistica') || tienePerfil(u, 'produccion'));
function exigir(ctx: Ctx) {
  if (!puedeEditarCronograma(ctx.user)) throw new HttpError(403, 'El cronograma lo editan Logística, Producción y los administradores.');
}

// ---------- Los movimientos ----------

export interface Movimiento {
  id: string; tipo: Tipo; fecha: string; task_id: string; pdv_task: string; npdv: string | null; cliente: string | null; unidad: string | null;
  record_id: number | null; articulo: string; cantidad: number | null; estado: string; lugar: string | null; company_id: number | null;
  hecho: boolean; hecho_por: number | null; evento: boolean; beneficio?: boolean; avisos: string[]; url: string | null;
  expreso?: { nombre: string; guia: string | null } | null;   // la entrega va por un expreso (entrega_expresos)
  dominio?: string | null;   // el dominio de la empresa de la tarjeta (el cliente en las entregas; si no, el proveedor o impresor), para su logo
  chofer?: string | null;    // en la semana: el chofer (o expreso) del recorrido del día en el que está su parada
  hora?: string | null;      // en la semana: la hora fijada a mano en su parada («A las 12:00»)
  parada?: string;           // en la semana: la clave de su parada en la ruta del día (para el remito de traslado de un egreso)
  retira_en?: string | null; // en la semana: lo retira el cliente en Formas (tarjeta «Entrega»), así que no es parada de nadie
  colgado?: { motivo: string; at: string; por: string | null; fecha: string } | null;   // en la columna «Colgados»: por qué, desde cuándo y quién
  // Un pedido que se entrega en varios lugares (direcciones.ts): la entrega de cada artículo es una por lugar, cada una con
  // su fecha, su cantidad y su «hecho». `dir`: la dirección del pedido; `dir_n`: su posición (la parada «p:…:2»); `sitio`:
  // cómo se llama el lugar; `repartida`: la cantidad es la de ese lugar, no la del artículo entero.
  dir?: number | null; dir_n?: number; sitio?: string | null; repartida?: boolean;
  // Una entrega dividida (dividirEntrega): es la `parte` de `partes` que van al mismo lugar, y por qué se dividió.
  parte?: number; partes?: number; motivo_division?: string | null;
  notas?: NotaLogistica[];   // las anotaciones de logística: las de este movimiento y las de siempre de ese lugar (logistica.ts)
  enviado?: { cantidad: number; motivo: string | null; por: string | null } | null;   // lo que realmente se mandó o llegó, si no es la cantidad del pedido (demasía)
  bultos_detallados?: true;  // se corrigen desde la mesa, no desde el total
  bultos?: Bultos | null;    // los bultos que anotó Logística (cronograma_bultos); la tarjeta muestra la suma de los suyos
  bultos_pdv?: TotalBultos;  // el total del PDV, sumado de todas sus tarjetas: lo que sale y lo que entra (produccion.ts, bultosDePdvs)
  foto?: string | null;      // la foto del producto, la misma que en el pedido y en Producción (fotosDeArticulos)
  despacho?: Despacho;       // si está listo para salir, qué falta y a quién le toca (ver «Estados de despacho» en docs/CRONOGRAMA.md)
  // Una prenda en varios talles es un producto (talles.ts): su talle, la clave que comparten los talles del producto (del
  // PDV) y el nombre del producto sin el talle. La tarjeta los muestra juntos: «30 Campera Stone (XS 3 · S 4 · M 8…)».
  talle?: string | null; grupo?: string | null; producto?: string | null;
  piezas?: string[];         // la entrega de un artículo desglosado (kits.ts): qué piezas lleva armadas
  // Para la vendedora (cronogramaVentas.ts), lo de un pedido que no es suyo: sin el detalle, con la zona a la que se va.
  ajeno?: boolean; zona?: string | null;
  owner_id?: number | null;  // el comercial: el dueño del pedido (filtro «Comercial», pedido de Rodrigo del 15/12/2026)
  np?: string | null;        // en lo que llega del proveedor o se le va a buscar: el NP del proveedor (npproveedor.ts)
}

// Los movimientos de una lista, con los talles de cada producto juntos (en el orden de los talles): para el remito de
// traslado y la app del chofer, que muestran texto. Van juntos los del mismo producto, tipo, PDV y lugar de entrega.
export function juntarTalles<T extends Pick<Movimiento, 'id' | 'tipo' | 'pdv_task' | 'articulo' | 'cantidad' | 'hecho' | 'talle' | 'grupo' | 'producto' | 'dir'> & { enviado?: { cantidad: number } | null }>(movs: T[]) {
  const out: Array<{ movs: T[]; cantidad: number | null; articulo: string; talles: string | null; hecho: boolean }> = [];
  const de = new Map<string, number>();
  for (const m of movs) {
    const k = m.grupo ? `${m.tipo}|${m.grupo}|${m.dir ?? ''}` : null;
    const i = k ? de.get(k) : undefined;
    if (k && i != null) out[i].movs.push(m);
    else { if (k) de.set(k, out.length); out.push({ movs: [m], cantidad: null, articulo: '', talles: null, hecho: true }); }
  }
  for (const x of out) {
    x.movs.sort((a, b) => compararTalles(talleCanonico(a.talle), talleCanonico(b.talle)));
    const cant = (m: T) => m.enviado?.cantidad ?? m.cantidad;
    const varios = x.movs.length > 1;
    x.cantidad = x.movs.some((m) => cant(m) != null) ? x.movs.reduce((n, m) => n + (cant(m) ?? 0), 0) : null;
    x.articulo = varios ? x.movs[0].producto || x.movs[0].articulo : x.movs[0].articulo;
    x.talles = varios ? x.movs.map((m) => `${m.talle}${cant(m) != null ? ` ${cant(m)!.toLocaleString('es-AR')}` : ''}`).join(' · ') : null;
    x.hecho = x.movs.every((m) => m.hecho);
  }
  return out;
}

// ---------- Estados de despacho ----------
// Pedido de Logística (Rodrigo, 19/11/2026): reemplaza los colores que Logística pintaba a mano en la planilla. El estado
// sale de los datos: los controles de cada movimiento (producción, depósito, pago, remito) y, en la pantalla, la dirección
// de la parada (que llega aparte, `direccionesSemana`). Si varios aplican, gana el que traba la entrega:
//   hecho > no pagó > falta información (la dirección, en la pantalla) > no llegó > en cola > remitido > listo
// `prog`: un ingreso que todavía no tenía que llegar.
export type EstadoDespacho = 'hecho' | 'nopago' | 'nollego' | 'cola' | 'remitido' | 'listo' | 'prog';
export type Control = 'prod' | 'dep' | 'pago' | 'remito';
export interface Despacho {
  estado: EstadoDespacho;
  checks: Array<{ k: Control; v: 'ok' | 'no' | 'pend' | 'parcial'; t?: string }>;   // t: el detalle; «parcial»: pagó una parte
  quien: 'produccion' | 'ventas' | 'proveedor' | 'logistica' | null;    // a quién le toca el próximo paso
  owner_id: number | null;   // la vendedora (el propietario del pedido), para «le toca a» cuando es de Ventas
  lugar: string | null;      // el proveedor o el impresor que no trajo (o al que se espera)
}
const POS = new Map(ESTADOS_PEC.map((e, i) => [e.status, i]));
const pos = (estado: string) => POS.get(estado) ?? -1;
// Ya pasó por el depósito; ya volvió del impresor.
const EN_DEPOSITO = pos('en control de depósito'), DE_VUELTA = pos('articulo con logo');
const LISTOS_DESP = ['listo para entergar', 'listo para entregar', 'parcial entregado', 'entregados'];
const plata = (n: number) => `$ ${Math.round(n).toLocaleString('es-AR')}`;
type FilaDesp = FilaDb & { etapa?: string | null; pdv_unidad?: string | null; saldo?: number | string | null; total?: number | string | null; cobrado?: number | string | null; remito_fin?: string | null; owner_id?: number | null; piezas?: PiezaMov[] };
type Check = Despacho['checks'][number];

// El pago de un pedido, como en Pedidos (cobroPedido): no pagó nada, pagó una parte (lo cobrado de sus facturas pasa el 1 % de lo
// cobrado más el saldo) o pagó. Todo sin IVA, de Finnegans. Mientras no llegó lo cobrado, el total del pedido menos el saldo.
// También lo usa «Sincronizar ahora» (sincroPedido.ts) para decir cómo quedó.
export function pagoDe(f: { etapa?: string | null; saldo?: number | string | null; total?: number | string | null; cobrado?: number | string | null }): Check {
  const saldo = Number(f.saldo) || 0;
  const cobrado = f.cobrado == null || f.cobrado === '' ? null : Number(f.cobrado) || 0;
  const total = cobrado != null ? cobrado + saldo : Number(f.total) || 0;
  const pagado = cobrado ?? total - saldo;
  return f.etapa === ORDER_ANTICIPO ? { k: 'pago', v: 'no', t: 'No pagó nada: pendiente de anticipo' }
    : saldo > 0.5 && total > 0 && pagado > total * 0.01 ? { k: 'pago', v: 'parcial', t: `Pagó una parte: falta ${plata(saldo)} de ${plata(total)} en Finnegans` }
    : saldo > 0.5 ? { k: 'pago', v: 'no', t: `No pagó nada: falta ${plata(saldo)} en Finnegans` } : { k: 'pago', v: 'ok', t: 'Pagó' };
}

export function despachoDe(f: FilaDesp, tipo: Tipo, fecha: string, hecho: boolean, hechos: Map<string, unknown>, hoy: string,
  extra: { lugar: (rol: 'proveedor' | 'impresor') => string | null; traslado: boolean }): Despacho {
  const owner_id = f.owner_id ?? null;
  if (hecho) return { estado: 'hecho', checks: [], quien: null, owner_id, lugar: null };
  const p = pos(f.estado);
  // Lo que tenía que llegar antes y no llegó: un ingreso o retiro del proveedor, o la vuelta del impresor, con fecha pasada,
  // sin marcar y con el artículo todavía antes de ese paso. Con un estado desconocido no se marca nada.
  // Un producto desglosado espera a cada una de sus piezas.
  const falta = (t: 'ingreso' | 'retiro_proveedor' | 'retiro_impresor' | 'ingreso_impresor', hasta: number) => {
    const col = TIPOS[t].col as 'ingreso_proveedor';
    return (f.piezas?.some((x) => x[col]) ? f.piezas : [f]).some((x) => { const d = x[col], q = pos(x.estado);
      return !!d && d < hoy && d <= fecha && !hechos.has(`${x.task_id}:${t}`) && q >= 0 && q < hasta; });
  };
  const noVinoProv = falta('ingreso', EN_DEPOSITO) || falta('retiro_proveedor', EN_DEPOSITO);
  const noVinoImp = falta('retiro_impresor', DE_VUELTA) || falta('ingreso_impresor', DE_VUELTA);
  if (tipo === 'ingreso' || tipo === 'ingreso_impresor') {
    return { estado: fecha < hoy ? 'nollego' : 'prog', checks: [], quien: 'proveedor', owner_id, lugar: extra.lugar(tipo === 'ingreso' ? 'proveedor' : 'impresor') };
  }
  if (tipo === 'retiro_proveedor' || tipo === 'retiro_impresor') return { estado: 'listo', checks: [], quien: 'logistica', owner_id, lugar: null };
  if (tipo === 'egreso') {
    const dep: Check = noVinoProv ? { k: 'dep', v: 'no', t: 'No llegó del proveedor' } : p >= EN_DEPOSITO ? { k: 'dep', v: 'ok' } : { k: 'dep', v: 'pend', t: 'Todavía no llegó al depósito' };
    const checks: Check[] = [dep, extra.traslado ? { k: 'remito', v: 'ok', t: 'Remito de traslado hecho' } : { k: 'remito', v: 'pend' }];
    if (dep.v === 'no') return { estado: 'nollego', checks, quien: 'proveedor', owner_id, lugar: extra.lugar('proveedor') };
    if (dep.v === 'pend') return { estado: 'cola', checks, quien: 'produccion', owner_id, lugar: null };
    return { estado: extra.traslado ? 'remitido' : 'listo', checks, quien: 'logistica', owner_id, lugar: null };
  }
  // Entrega.
  const pago = pagoDe(f);
  const listo = LISTOS_DESP.includes(f.estado);
  const noVino = !listo && (noVinoProv || noVinoImp);
  const checks: Check[] = [
    listo ? { k: 'prod', v: 'ok' } : { k: 'prod', v: 'no', t: estadoVisible(f.estado, f.etapa, f.pdv_unidad ?? f.unidad) },
    noVino ? { k: 'dep', v: 'no', t: noVinoProv ? 'No llegó del proveedor' : 'No volvió del impresor' } : { k: 'dep', v: 'ok' },
    pago,
    f.remito_fin ? { k: 'remito', v: 'ok', t: String(f.remito_fin) } : { k: 'remito', v: 'pend' },
  ];
  if (pago.v !== 'ok') return { estado: 'nopago', checks, quien: 'ventas', owner_id, lugar: null };
  if (noVino) return { estado: 'nollego', checks, quien: 'proveedor', owner_id, lugar: extra.lugar(noVinoProv ? 'proveedor' : 'impresor') };
  if (!listo) return { estado: 'cola', checks, quien: 'produccion', owner_id, lugar: null };
  return { estado: f.remito_fin ? 'remitido' : 'listo', checks, quien: 'logistica', owner_id, lugar: null };
}
// La parada de la ruta del día en la que cae un movimiento: la entrega, en la de su PDV; un retiro o un egreso, en la de
// esa empresa (tres retiros en el mismo impresor son una parada). No depende de la dirección. Un pedido que va a varias
// direcciones tiene además las paradas «:2», «:3»… (rutaDelDia).
export const claveParada = (m: Pick<Movimiento, 'tipo' | 'pdv_task' | 'company_id' | 'lugar' | 'dir_n'>) =>
  m.tipo === 'entrega' ? `p:${m.pdv_task}${m.dir_n ? `:${m.dir_n + 1}` : ''}` : m.company_id ? `e:${m.company_id}` : `o:${norm(m.lugar ?? 'Sin proveedor')}`;
export const esDeLaParada = (clave: string, base: string) => clave === base || clave.startsWith(`${base}:`);
type FilaMov = FilaDesp & { pdv_npdv: string | null; pdv_cliente: string | null; pdv_unidad: string | null; pdv_record: number | null; pdv_entrega: string | null; evento: string | null; pactada: string | null; piezas_json?: string | null; es_pieza?: number };
interface Opcion { campo: string; option_id: string; nombre: string; company_id: number | null; empresa: string | null }

export const sumarDias = (dia: string, n: number) => new Date(Date.parse(`${dia}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const diaSemana = (dia: string) => new Date(`${dia}T12:00:00Z`).getUTCDay();
export const hoyBsAs = () => hoyDePrueba() ?? new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);   // reloj.ts
// El nombre del artículo sin la coletilla que le pone ClickUp («Necessaire - Proveedor»).
const nombreArticulo = (s: string) => s.replace(/\s+-\s+(proveedor|impresor|stock)\s*$/i, '').trim();
// El talle de un artículo de Producción, la clave de su producto (del PDV) y el nombre sin el talle (talles.ts).
const talleDe = (f: FilaDb) => (f.es_pdv || !f.grupo_talle ? { talle: f.es_pdv ? null : f.talle ?? null, grupo: null, producto: null }
  : { talle: f.talle ?? null, grupo: `${f.pdv_task}|${f.grupo_talle}`, producto: nombreSinTalle(nombreArticulo(f.nombre)) });

const SELECT_MOV = `SELECT a.*, p.npdv AS pdv_npdv, p.cliente AS pdv_cliente, p.unidad AS pdv_unidad, p.record_id AS pdv_record, p.entrega_real AS pdv_entrega,
    ${PIEZAS_SQL('a')} AS piezas_json, NOT ${SIN_PIEZAS_SQL('a')} AS es_pieza,
    json_extract(r.props, '$.tipo_de_pedido') AS evento, json_extract(r.props, '$.fecha_de_entrega') AS pactada,
    json_extract(r.props, '$.hs_pipeline_stage') AS etapa, json_extract(r.props, '$.saldo_pendiente_de_pago_mxn') AS saldo, json_extract(r.props, '$.hs_total_price') AS total,
    json_extract(r.props, '$.importe_cobrado') AS cobrado,
    json_extract(r.props, '$.remito_finnegans') AS remito_fin, r.owner_id AS owner_id
  FROM produccion a JOIN produccion p ON p.task_id = a.pdv_task LEFT JOIN records r ON r.id = p.record_id AND r.archived = 0
  WHERE (a.es_pdv = 0 OR NOT EXISTS (SELECT 1 FROM produccion h WHERE h.pdv_task = a.task_id AND h.es_pdv = 0))
    AND a.estado NOT IN ('anulado', 'anulada', 'cancelado') AND p.estado NOT IN ('anulado', 'anulada', 'cancelado')`;

async function opciones(db: D1Database) {
  const { results } = await db.prepare(`SELECT o.campo, o.option_id, o.nombre, o.company_id, r.name AS empresa
    FROM produccion_opciones o LEFT JOIN records r ON r.id = o.company_id AND r.archived = 0`).all<Opcion>();
  return new Map(results.map((o) => [`${o.campo}:${o.option_id}`, o]));
}

function armar(filas: FilaMov[], ops: Map<string, Opcion>, hechos: Map<string, { user_id: number | null }>, feriados: Map<string, string>, desde: string, hasta: string,
  traslados: Set<string> = new Set()) {
  const out: Movimiento[] = [];
  const hoy = hoyBsAs();
  for (const f of filas) {
    // Un artículo desglosado (kits.ts): se entrega armado, así que la entrega es la del original; ingresos, egresos y retiros son
    // de cada pieza. Si ninguna tiene ese dato (se desglosó antes de este cambio), queda el del original.
    const piezas = f.piezas = leerPiezas(f.piezas_json);
    const fechas: Record<Tipo, string | null> = {
      entrega: f.entrega_real ?? f.pdv_entrega, ingreso: f.ingreso_proveedor, retiro_proveedor: f.retiro_proveedor,
      egreso: f.egreso_impresor, retiro_impresor: f.retiro_impresor, ingreso_impresor: f.ingreso_impresor,
    };
    const previos = [fechas.ingreso, fechas.retiro_proveedor, fechas.egreso, fechas.retiro_impresor, fechas.ingreso_impresor,
      ...piezas.flatMap((x) => FECHAS_KIT.map((c) => x[c]))].filter((x): x is string => !!x).sort();
    for (const tipo of Object.keys(TIPOS) as Tipo[]) {
      const fecha = fechas[tipo];
      if (!fecha || fecha < desde || fecha > hasta) continue;
      if (tipo === 'entrega' ? f.es_pieza : piezas.some((x) => x[TIPOS[tipo].col as 'ingreso_proveedor'])) continue;
      const rol = TIPOS[tipo].rol;
      const op = rol ? ops.get(`${rol}:${f[rol] ?? ''}`) : undefined;
      const marca = hechos.get(`${f.task_id}:${tipo}`);
      const implicito = f.estado === 'entregados' || (tipo !== 'entrega' && AVANZADOS.includes(f.estado));
      const avisos: string[] = [];
      if (feriados.has(fecha)) avisos.push(`Cae en feriado (${feriados.get(fecha)})`);
      else if ([0, 6].includes(diaSemana(fecha))) avisos.push('Cae en fin de semana');
      // La entrega real (la de producción) quedó para después de la pactada (la del comercial, en Finnegans).
      const pactada = String(f.pactada ?? '').slice(0, 10);
      if (tipo === 'entrega' && esDia(pactada) && fecha > pactada) avisos.push(`Pactada para el ${Number(pactada.slice(8))}/${Number(pactada.slice(5, 7))}`);
      if (tipo === 'entrega' && previos.length) {
        const ultimo = previos[previos.length - 1];
        if (ultimo > fecha) avisos.push('La entrega es anterior al último retiro o ingreso');
        else if (ultimo === fecha) avisos.push('Se retira y se entrega el mismo día');
      }
      if (tipo === 'retiro_impresor' && fechas.egreso && fechas.egreso > fecha) avisos.push('El retiro del impresor es anterior al egreso');
      if (tipo === 'ingreso_impresor' && fechas.egreso && fechas.egreso > fecha) avisos.push('El ingreso del impresor es anterior al egreso');
      // Lo trae el impresor o se lo va a buscar: es uno o el otro.
      if ((tipo === 'ingreso_impresor' || tipo === 'retiro_impresor') && fechas.ingreso_impresor && fechas.retiro_impresor) avisos.push('Tiene ingreso y retiro del impresor: es uno o el otro');
      const lugarDe = (r: 'proveedor' | 'impresor') => { const o = ops.get(`${r}:${f[r] ?? ''}`); return o?.empresa ?? o?.nombre ?? null; };
      const hecho = !!marca || implicito;
      const companyId = op?.company_id ?? null, lugarMov = rol ? op?.empresa ?? op?.nombre ?? null : null;
      const traslado = tipo === 'egreso' && traslados.has(`${fecha}|${claveParada({ tipo, pdv_task: f.pdv_task, company_id: companyId, lugar: lugarMov })}`);
      out.push({
        despacho: despachoDe(f, tipo, fecha, hecho, hechos, hoy, { lugar: lugarDe, traslado }),
        id: `${f.task_id}:${tipo}`, tipo, fecha, task_id: f.task_id, pdv_task: f.pdv_task, npdv: f.pdv_npdv ?? f.npdv, cliente: f.cliente ?? f.pdv_cliente,
        unidad: f.pdv_unidad ?? f.unidad, record_id: f.pdv_record ?? f.record_id, articulo: f.es_pdv ? '' : nombreArticulo(f.nombre), cantidad: f.cantidad,
        estado: f.estado, lugar: rol ? op?.empresa ?? op?.nombre ?? null : null, company_id: op?.company_id ?? null,
        hecho: !!marca || implicito, hecho_por: marca?.user_id ?? null, evento: String(f.evento ?? '').toUpperCase() === 'EVENTO', beneficio: esBeneficio(f.evento), avisos, url: f.url,
        owner_id: f.owner_id ?? null,
        ...talleDe(f), ...(tipo === 'entrega' && piezas.length ? { piezas: piezas.map((x) => nombreArticulo(x.nombre)) } : {}),
      });
    }
  }
  return out;
}

export async function movimientos(db: D1Database, desde: string, hasta: string) {
  const r = await movimientosSinExtras(db, desde, hasta);
  await ponerExtras(db, r.movs);
  return r;
}
// Lo mismo sin las fotos, los bultos ni las anotaciones: para quien solo mira qué va cada día (avisosEntrega.ts, cada 10 minutos).
export async function movimientosSinExtras(db: D1Database, desde: string, hasta: string) {
  // También los artículos de un pedido que tiene algún lugar de entrega con fecha propia en esos días (aunque la fecha del
  // artículo en ClickUp sea otra).
  const filas = (await db.prepare(`${SELECT_MOV} AND (COALESCE(a.entrega_real, p.entrega_real) BETWEEN ?1 AND ?2 OR a.ingreso_proveedor BETWEEN ?1 AND ?2
      OR a.retiro_proveedor BETWEEN ?1 AND ?2 OR a.egreso_impresor BETWEEN ?1 AND ?2 OR a.retiro_impresor BETWEEN ?1 AND ?2
      OR a.ingreso_impresor BETWEEN ?1 AND ?2
      OR (COALESCE(a.entrega_real, p.entrega_real) IS NOT NULL AND p.record_id IN (SELECT d.record_id FROM entrega_direcciones d WHERE d.fecha BETWEEN ?1 AND ?2)))`).bind(desde, hasta).all<FilaMov>()).results;
  const [ops, hechos, feriados] = await Promise.all([
    opciones(db),
    db.prepare(`SELECT h.task_id, h.tipo, h.user_id FROM cronograma_hechos h JOIN produccion a ON a.task_id = h.task_id`).all<{ task_id: string; tipo: string; user_id: number | null }>(),
    db.prepare('SELECT fecha, nombre FROM feriados WHERE fecha BETWEEN ? AND ?').bind(desde, hasta).all<{ fecha: string; nombre: string }>(),
  ]);
  const fer = new Map(feriados.results.map((x) => [x.fecha, x.nombre]));
  // Lo colgado no está en su día ni en la ruta: va en su columna (colgados).
  const colg = new Set((await db.prepare('SELECT task_id, tipo, dir FROM cronograma_colgados').all<{ task_id: string; tipo: string; dir: number }>()).results.map(claveColgado));
  // Los egresos con su remito de traslado ya armado (el de todo lo que va a ese impresor ese día).
  const tras = await db.prepare('SELECT fecha, clave FROM remitos_traslado WHERE fecha BETWEEN ? AND ?').bind(desde, hasta).all<{ fecha: string; clave: string }>();
  // Se arman sin mirar el día (las entregas por lugar pueden caer en otro) y después se dejan las de esos días.
  const todos = await repartirEntregas(db, armar(filas, ops, new Map(hechos.results.map((h) => [`${h.task_id}:${h.tipo}`, h])), fer, '0000-00-00', '9999-12-31',
    new Set(tras.results.map((t) => `${t.fecha}|${t.clave}`))), fer);
  const movs = todos.filter((m) => m.fecha >= desde && m.fecha <= hasta);
  const vistos = colg.size ? movs.filter((m) => !estaColgado(colg, m)) : movs;
  return { movs: vistos, feriados: fer };
}

// Las entregas de un PDV entero, también las que todavía no tienen fecha (van con SIN_FECHA) y las ya hechas: para armar los
// rótulos sin depender del día (rotulos.ts). Con lo que va a cada lugar y los bultos anotados.
export const SIN_FECHA = '9999-12-30';
export async function entregasDePdv(db: D1Database, pdvTask: string) {
  const filas = (await db.prepare(`${SELECT_MOV} AND a.pdv_task = ?`).bind(pdvTask).all<FilaMov>()).results
    .map((f) => (f.entrega_real || f.pdv_entrega ? f : { ...f, entrega_real: SIN_FECHA }));
  const hechos = (await db.prepare(`SELECT h.task_id, h.tipo, h.user_id FROM cronograma_hechos h JOIN produccion a ON a.task_id = h.task_id WHERE a.pdv_task = ?`)
    .bind(pdvTask).all<{ task_id: string; tipo: string; user_id: number | null }>()).results;
  const movs = (await repartirEntregas(db, armar(filas, new Map(), new Map(hechos.map((h) => [`${h.task_id}:${h.tipo}`, h])), new Map(), '0000-00-00', '9999-12-31')
    .filter((m) => m.tipo === 'entrega'), new Map()));
  const bultos = await bultosDe(db, movs.map((m) => m.id));
  for (const m of movs) { const b = bultos.get(m.id); if (b) Object.assign(m, b); }
  return movs;
}

// Lo colgado: el movimiento entero («tarea:tipo») o, en un pedido que va a varios lugares, la entrega en uno («tarea:tipo@dir»).
const claveColgado = (c: { task_id: string; tipo: string; dir?: number | null }) => `${c.task_id}:${c.tipo}${c.dir ? `@${c.dir}` : ''}`;
const estaColgado = (colg: Set<string>, m: Movimiento) => colg.has(m.id) || (m.dir != null && colg.has(`${m.task_id}:${m.tipo}`));

// Un pedido que se entrega en varios lugares (dos o más direcciones que no son «retira en Formas»): la entrega de cada
// artículo se abre en una por lugar. Cada una va el día de ese lugar (si no tiene, el del artículo), con lo que va ahí
// según el reparto (si a ese lugar no va nada de ese artículo, no hay entrega) y con su propio «hecho». La producción no
// cambia: sigue siendo un artículo, con un estado.
async function repartirEntregas(db: D1Database, movs: Movimiento[], feriados: Map<string, string>): Promise<Movimiento[]> {
  const pedidos = [...new Set(movs.filter((m) => m.tipo === 'entrega' && m.record_id).map((m) => m.record_id!))];
  if (!pedidos.length) return movs;
  const lugares = new Map([...(await direccionesDePedidos(db, pedidos))].map(([id, ds]) => [id, ds.filter((d) => !d.retira)] as const).filter(([, ds]) => ds.length > 1));
  if (!lugares.size) return movs;
  const claves = await clavesDeTareas(db, [...lugares.keys()]);
  const out: Movimiento[] = [];
  for (const m of movs) {
    const ds = m.tipo === 'entrega' ? lugares.get(m.record_id ?? -1) : undefined;
    if (!ds) { out.push(m); continue; }
    const k = claves.get(m.task_id);
    const repartido = !!k && ds.some((d) => (d.cantidades.get(k) ?? 0) > 0);
    // Las entregas al mismo lugar (una entrega dividida): cuál es cada una, por día.
    const mismoLugar = (d: DireccionPedido) => ds.filter((x) => x.direccion.toLowerCase() === d.direccion.toLowerCase() && (x.detalle ?? '') === (d.detalle ?? ''))
      .sort((a, b) => (a.fecha ?? m.fecha).localeCompare(b.fecha ?? m.fecha) || a.id - b.id);
    ds.forEach((d, i) => {
      const q = repartido ? d.cantidades.get(k!) ?? 0 : null;
      if (q !== null && q <= 0) return;
      const fecha = d.fecha ?? m.fecha;
      const avisos = fecha === m.fecha ? m.avisos : [
        ...(feriados.has(fecha) ? [`Cae en feriado (${feriados.get(fecha)})`] : [0, 6].includes(diaSemana(fecha)) ? ['Cae en fin de semana'] : []),
        ...m.avisos.filter((a) => !a.startsWith('Cae en ') && !a.startsWith('Pactada ') && !a.includes('retir')),
      ];
      const juntas = mismoLugar(d);
      const parte = juntas.length > 1 ? { parte: juntas.indexOf(d) + 1, partes: juntas.length, motivo_division: d.motivo ?? null } : {};
      out.push({ ...m, ...parte, id: `${m.id}@${d.id}`, dir: d.id, dir_n: i, sitio: d.nombre ?? null, fecha, cantidad: q ?? m.cantidad, repartida: q !== null,
        hecho: m.hecho || !!d.hecho_at, hecho_por: d.hecho_at && !m.hecho ? d.hecho_por : m.hecho_por, avisos });
    });
  }
  return out;
}

// Lo que cada movimiento tiene anotado: las anotaciones de logística (logistica.ts), la cantidad que realmente se mandó o
// llegó cuando no es la del pedido (la demasía) y los bultos; y la foto de su producto.
const DEL_PROVEEDOR: readonly Tipo[] = ['ingreso', 'retiro_proveedor'];
async function ponerExtras(db: D1Database, movs: Movimiento[]) {
  if (!movs.length) return;
  const deEntregas = await empresaDePedidos(db, [...new Set(movs.filter((m) => m.tipo === 'entrega' && m.record_id).map((m) => m.record_id!))]);
  // A dónde va cada uno: en las entregas, la empresa del pedido y el cliente del PDV; en lo demás, el proveedor o el impresor.
  const destino = (m: Movimiento) => (m.tipo === 'entrega' ? { company_id: deEntregas.get(m.record_id ?? -1)?.id ?? null, nombre: m.cliente } : { company_id: m.company_id, nombre: m.lugar });
  // La foto, una vez por artículo (un artículo tiene varios movimientos: el ingreso, el egreso, la entrega…).
  const arts = [...new Map(movs.filter((m) => m.record_id).map((m) => [m.task_id, { task_id: m.task_id, record_id: m.record_id, nombre: m.articulo, cantidad: m.cantidad }])).values()];
  const [notas, env, bul, fotos, porPdv] = await Promise.all([
    notasPara(db, movs.map((m) => ({ record_id: m.record_id, tipo: m.tipo, destino: destino(m) }))),
    db.prepare(`SELECT e.task_id, e.tipo, e.cantidad, e.motivo, u.name AS por FROM cronograma_enviados e LEFT JOIN users u ON u.id = e.user_id`)
      .all<{ task_id: string; tipo: string; cantidad: number; motivo: string | null; por: string | null }>(),
    bultosDe(db, movs.map((m) => m.id)),
    fotosConPropias(db, arts).catch((e) => { console.error('cronograma: fotos', (e as Error).message); return new Map<string, string>(); }),
    bultosDePdvs(db, [...new Set(movs.map((m) => m.pdv_task).filter(Boolean))]),
  ]);
  // El NP del proveedor, en lo que llega del proveedor o se le va a buscar: el número de pedido que hay que pedir allá.
  const delProveedor = movs.filter((m) => DEL_PROVEEDOR.includes(m.tipo));
  const nps = delProveedor.length ? await npDeArticulos(db, arts.filter((a) => delProveedor.some((m) => m.task_id === a.task_id)))
    .catch((e) => { console.error('cronograma: np', (e as Error).message); return new Map<string, string>(); }) : new Map<string, string>();
  const enviados = new Map(env.results.map((e) => [`${e.task_id}:${e.tipo}`, e]));
  movs.forEach((m, i) => {
    if (notas[i].length) m.notas = notas[i];
    const e = enviados.get(m.id);
    if (e) m.enviado = { cantidad: e.cantidad, motivo: e.motivo, por: e.por };
    const b = bul.get(m.id);
    if (b) Object.assign(m, b);
    const t = porPdv.get(m.pdv_task);
    if (t) m.bultos_pdv = t;
    const f = fotos.get(m.task_id);
    if (f) m.foto = f;
    const np = DEL_PROVEEDOR.includes(m.tipo) ? nps.get(m.task_id) : undefined;
    if (np) m.np = np;
  });
}

// ---------- Bultos ----------
// Cuántos bultos lleva cada tarjeta (pedido de Rodrigo del 20/11/2026). Por ahora a mano, los anota Logística, en
// cualquier tarjeta: entregas, ingresos, retiros, egresos y encargos. Por medida: las cajas que más se usan (40x30 y
// 60x40), con las que se calcula si la carga entra en la camioneta (cargaDeRecorrido), y las de otra medida. Se guarda
// por movimiento («task_id:tipo», o «task_id:tipo@dir») o por encargo («enc:id»): lo de una tarjeta queda en su primer
// movimiento salvo que Depósito haya contado por producto y destino. Cada parada lleva sus propios movimientos.
// Al cambiar de día los bultos los siguen y, si se juntan tarjetas, se suman.
export interface Bultos { c40: number; c60: number; otros: number }
export const sumarBultos = (a: Bultos, b?: Bultos | null): Bultos => (b ? { c40: a.c40 + b.c40, c60: a.c60 + b.c60, otros: a.otros + b.otros } : a);
const CLAVE_BULTOS = /^(?:([^:@\s]{1,40}):(entrega|ingreso|retiro_proveedor|egreso|retiro_impresor|ingreso_impresor)(?:@(\d{1,12}))?|enc:(\d{1,12}))$/;
async function bultosDe(db: D1Database, claves: string[]) {
  const ks = [...new Set(claves)];
  const mapa = new Map<string, { bultos: Bultos; bultos_detallados?: true }>();
  if (!ks.length) return mapa;
  const { results } = await db.prepare(`SELECT b.clave, b.c40, b.c60, b.otros, d.clave AS detalle
      FROM cronograma_bultos b LEFT JOIN deposito_bultos d ON d.clave = b.clave
      WHERE b.clave IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ks))
    .all<Bultos & { clave: string; detalle: string | null }>();
  for (const { clave, c40, c60, otros, detalle } of results) {
    mapa.set(clave, { bultos: { c40, c60, otros }, ...(detalle ? { bultos_detallados: true } : {}) });
  }
  return mapa;
}
// Guarda los bultos de una tarjeta: `claves` son las de sus movimientos (o la de su encargo); `c40`, `c60` y `otros`, cuántas
// cajas de cada medida. Todo en 0 (o vacío), se sacan.
// `mesa` solo lo arma deposito.ts después de validar la tarjeta, los permisos y cada producto. Nunca sale del cuerpo de la API.
export async function guardarBultos(env: Env, ctx: Ctx, b: { claves?: unknown; c40?: unknown; c60?: unknown; otros?: unknown }, mesa?: { renglones?: RenglonBultos[] }) {
  if (!mesa) exigir(ctx);
  const claves = Array.isArray(b.claves) ? [...new Set(b.claves.map(String))] : [];
  if (!claves.length || claves.length > 200) throw new HttpError(400, 'Faltan los movimientos de la tarjeta.');
  const partes = claves.map((k) => CLAVE_BULTOS.exec(k));
  if (partes.some((x) => !x)) throw new HttpError(400, 'Esa tarjeta no se reconoce.');
  const cant = (v: unknown) => {
    if (v == null || v === '') return 0;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 9999) throw new HttpError(400, 'Los bultos son números enteros (de 0 a 9999).');
    return n;
  };
  const rs = mesa?.renglones;
  const nuevo = rs ? sumaRenglones(rs) : { c40: cant(b.c40), c60: cant(b.c60), otros: cant(b.otros) };
  if (nuevo.c40 > 9999 || nuevo.c60 > 9999 || nuevo.otros > 9999) throw new HttpError(400, 'Son demasiados bultos: revisá las cantidades.');
  const db = env.DB;
  // Que existan: los artículos en producción y los encargos.
  const tareas = [...new Set(partes.map((x) => x![1]).filter(Boolean))], encargos = [...new Set(partes.map((x) => x![4]).filter(Boolean).map(Number))];
  const [ts, es] = await Promise.all([
    tareas.length ? db.prepare('SELECT COUNT(*) AS n FROM produccion WHERE task_id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(tareas)).first<{ n: number }>() : { n: 0 },
    encargos.length ? db.prepare('SELECT COUNT(*) AS n FROM encargos WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(encargos)).first<{ n: number }>() : { n: 0 },
  ]);
  if ((ts?.n ?? 0) !== tareas.length || (es?.n ?? 0) !== encargos.length) throw new HttpError(404, 'No está esa tarjeta (puede que la hayan cambiado): actualizá la pantalla.');
  const vacio = !nuevo.c40 && !nuevo.c60 && !nuevo.otros;
  const primera = [...claves].sort()[0], ids = JSON.stringify(claves), at = now();
  if (rs) {
    // Una entrega a varios lugares tiene un movimiento por producto y dirección (tarea:entrega@dir).
    // Los totales a mano son de toda la tarjeta: no se pueden repartir por porcentajes.
    const porProducto = partes.every((p) => p![2] === 'entrega' && p![3]) && rs.every((r) => r.productos.length === 1);
    const grupos = new Map<string, RenglonBultos[]>();
    for (const r of rs) {
      const k = porProducto ? r.productos[0] : primera;
      if (!grupos.has(k)) grupos.set(k, []);
      grupos.get(k)!.push(r);
    }
    const filas = JSON.stringify([...grupos].map(([clave, renglones]) => ({ clave, renglones, ...sumaRenglones(renglones) })));
    // El detalle y sus totales cambian juntos, incluso al vaciar la tarjeta. Una sola tanda, sin consultas por producto.
    await db.batch([
      db.prepare('DELETE FROM cronograma_bultos WHERE clave IN (SELECT value FROM json_each(?))').bind(ids),
      db.prepare('DELETE FROM deposito_bultos WHERE clave IN (SELECT value FROM json_each(?))').bind(ids),
      db.prepare(`INSERT INTO cronograma_bultos (clave, c40, c60, otros, user_id, at)
        SELECT value->>'$.clave', value->>'$.c40', value->>'$.c60', value->>'$.otros', ?, ? FROM json_each(?)`).bind(ctx.user.id, at, filas),
      db.prepare(`INSERT INTO deposito_bultos (clave, renglones, user_id, at)
        SELECT value->>'$.clave', value->>'$.renglones', ?, ? FROM json_each(?)`).bind(ctx.user.id, at, filas),
    ]);
  } else {
    // No alcanza con consultar antes de guardar: entre la lectura y el DELETE podría escribir la mesa.
    // Dentro del mismo batch, si hay detalle, las dos escrituras quedan sin filas. Repetir el mismo total es inocuo.
    const hayDetalle = 'EXISTS (SELECT 1 FROM deposito_bultos WHERE clave IN (SELECT value FROM json_each(?)))';
    const [antes] = await db.batch<Bultos & { detalle: number }>([
      db.prepare(`SELECT ${hayDetalle} AS detalle, sum(c40) AS c40, sum(c60) AS c60, sum(otros) AS otros
        FROM cronograma_bultos WHERE clave IN (SELECT value FROM json_each(?))`).bind(ids, ids),
      db.prepare(`DELETE FROM cronograma_bultos WHERE clave IN (SELECT value FROM json_each(?)) AND NOT ${hayDetalle}`).bind(ids, ids),
      ...(vacio ? [] : [db.prepare(`INSERT INTO cronograma_bultos (clave, c40, c60, otros, user_id, at)
        SELECT ?, ?, ?, ?, ?, ? WHERE NOT ${hayDetalle}`).bind(primera, nuevo.c40, nuevo.c60, nuevo.otros, ctx.user.id, at, ids)]),
    ]);
    const previo = antes.results[0];
    if (previo.detalle) {
      if (previo.c40 !== nuevo.c40 || previo.c60 !== nuevo.c60 || previo.otros !== nuevo.otros) {
        throw new HttpError(409, 'Depósito ya detalló estos bultos. Corregilos en «Hoy en el depósito» para conservar el detalle.');
      }
      return { bultos: nuevo, clave: primera, conDetalle: true };
    }
  }
  return { bultos: vacio ? null : nuevo, clave: vacio ? null : primera };
}

// Si hay bultos combinados o un total a mano, esos renglones mandan. Los de cada producto quedan como detalle.
export function sumaRenglones(rs: RenglonBultos[]): Bultos {
  const manual = rs.filter((r) => r.productos.length !== 1);
  const suma = { c40: 0, c60: 0, otros: 0 };
  for (const r of manual.length ? manual : rs) suma[r.medida === '40x30' ? 'c40' : r.medida === '60x40' ? 'c60' : 'otros'] += r.cantidad;
  return suma;
}

// La cantidad que realmente se mandó (o llegó) en un egreso, un ingreso o un retiro (pedido de Producción del 19/11/2026):
// a veces van unos de más por si alguno sale fallado o para pruebas. Queda anotado con quién y por qué; la cantidad del
// PDV no cambia. Sin cantidad (o la misma del pedido), se saca.
export async function guardarEnviado(env: Env, ctx: Ctx, b: { id?: unknown; tipo?: unknown; cantidad?: unknown; motivo?: unknown }) {
  exigir(ctx);
  if (!esTipo(b.tipo) || b.tipo === 'entrega') throw new HttpError(400, 'La cantidad enviada se anota en ingresos, retiros y egresos (no en las entregas al cliente).');
  const db = env.DB;
  const [f] = await filasDe(db, [b.id]);
  const vacio = b.cantidad == null || b.cantidad === '';
  const cantidad = Number(b.cantidad);
  if (!vacio && (!Number.isFinite(cantidad) || cantidad < 0 || cantidad > 10_000_000)) throw new HttpError(400, 'La cantidad no es un número.');
  if (vacio || cantidad === f.cantidad) {
    await db.prepare('DELETE FROM cronograma_enviados WHERE task_id = ? AND tipo = ?').bind(f.task_id, b.tipo).run();
    return { enviado: null };
  }
  const motivo = String(b.motivo ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) || null;
  await db.prepare('INSERT OR REPLACE INTO cronograma_enviados (task_id, tipo, cantidad, motivo, user_id, at) VALUES (?, ?, ?, ?, ?, ?)').bind(f.task_id, b.tipo, cantidad, motivo, ctx.user.id, now()).run();
  return { enviado: { cantidad, motivo, por: ctx.user.name } };
}

// ---------- Colgados (pedido de Rodrigo del 19/11/2026) ----------
// Lo que no se pudo hacer y queda pendiente por algún motivo: una columna que está en todas las semanas. Un movimiento
// colgado sale de su día (y de la ruta de ese día) hasta que se pasa a un día (moverMovimiento) o se marca hecho. La fecha
// de ClickUp no se toca al colgarlo. Al responsable del pedido le llega el aviso (campanita y mail) con el motivo.
export async function colgados(db: D1Database): Promise<Movimiento[]> {
  const { results: filasC } = await db.prepare(`SELECT c.task_id, c.tipo, c.dir, c.motivo, c.fecha, c.at, u.name AS por FROM cronograma_colgados c LEFT JOIN users u ON u.id = c.user_id ORDER BY c.at`)
    .all<{ task_id: string; tipo: string; dir: number; motivo: string; fecha: string; at: string; por: string | null }>();
  if (!filasC.length) return [];
  const porId = new Map(filasC.map((c) => [claveColgado(c), c]));
  // El que cuelga a cada movimiento: el suyo o, en una entrega por lugar, el del artículo entero.
  const deMov = (m: Movimiento) => porId.get(m.id) ?? (m.dir != null ? porId.get(`${m.task_id}:${m.tipo}`) : undefined);
  const [filas, ops, hechos] = await Promise.all([
    db.prepare(`${SELECT_MOV} AND a.task_id IN (SELECT task_id FROM cronograma_colgados)`).all<FilaMov>(),
    opciones(db),
    db.prepare('SELECT h.task_id, h.tipo, h.user_id FROM cronograma_hechos h WHERE h.task_id IN (SELECT task_id FROM cronograma_colgados)').all<{ task_id: string; tipo: string; user_id: number | null }>(),
  ]);
  const movs = (await repartirEntregas(db, armar(filas.results, ops, new Map(hechos.results.map((h) => [`${h.task_id}:${h.tipo}`, h])), new Map(), '0000-00-00', '9999-12-31'), new Map()))
    .filter((m) => deMov(m) && !m.hecho);
  // Lo que ya se hizo, se anuló o se quedó sin fecha en ClickUp deja de estar colgado.
  const vivos = new Set(movs.map((m) => claveColgado(deMov(m)!)));
  const viejos = filasC.filter((c) => !vivos.has(claveColgado(c)));
  if (viejos.length) await db.batch(viejos.slice(0, 50).map((c) => db.prepare('DELETE FROM cronograma_colgados WHERE task_id = ? AND tipo = ? AND dir = ?').bind(c.task_id, c.tipo, c.dir)));
  for (const m of movs) { const c = deMov(m)!; m.colgado = { motivo: c.motivo, at: c.at, por: c.por, fecha: c.fecha }; m.avisos = []; }
  await ponerExtras(db, movs);
  return movs;
}

// ---------- Listos para entregar que no están a la vista (pedido de Rodrigo del 29/12/2026) ----------
// Lo que ya se puede entregar, todavía no se entregó y no está en la semana que se mira: lo que no tiene fecha y lo que tiene
// una de antes o de después. Primero lo que no tiene fecha y después por fecha, de la más vieja a la más lejana. De un pedido
// que va en partes (o a varios lugares), solo las que faltan, cada una con su día. No va lo que ya se ve en otro lado: los
// días de la semana (`aLaVista`) ni Colgados. El texto es el del índice parcial produccion_listos (migración 0245).
const LISTOS_SQL = "a.estado IN ('listo para entergar', 'listo para entregar', 'parcial entregado')";
// `ya_a_la_vista`: el pedido tiene otra entrega en esos días o en Colgados. La pantalla no lo repite: lo anota en esa tarjeta.
export type Listo = Omit<Movimiento, 'fecha'> & { fecha: string | null; ya_a_la_vista: boolean };
async function listosFuera(db: D1Database, aLaVista: Set<string>): Promise<Movimiento[]> {
  const { results } = await db.prepare(`${SELECT_MOV} AND ${LISTOS_SQL} AND (p.record_id IS NULL OR r.id IS NOT NULL)`).all<FilaMov>();
  if (!results.length) return [];
  const filas = results.map((f) => (f.entrega_real || f.pdv_entrega ? f : { ...f, entrega_real: SIN_FECHA }));
  const { results: hechos } = await db.prepare("SELECT task_id, tipo, user_id FROM cronograma_hechos WHERE tipo = 'entrega' AND task_id IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(filas.map((f) => f.task_id))).all<{ task_id: string; tipo: string; user_id: number | null }>();
  const entregas = armar(filas, new Map(), new Map(hechos.map((h) => [`${h.task_id}:${h.tipo}`, h])), new Map(), '0000-00-00', '9999-12-31').filter((m) => m.tipo === 'entrega');
  // SIN_FECHA es posterior a cualquier día: para ordenar, lo que no tiene fecha va primero.
  const orden = (m: Movimiento) => (m.fecha === SIN_FECHA ? '' : m.fecha);
  return (await repartirEntregas(db, entregas, new Map())).filter((m) => !m.hecho && !aLaVista.has(m.id)).map((m) => ({ ...m, avisos: [] }))
    .sort((a, b) => orden(a).localeCompare(orden(b)) || String(a.npdv ?? '').localeCompare(String(b.npdv ?? '')) || a.id.localeCompare(b.id));
}

// Que los colgados no se olviden (estados de despacho, etapa 3; pedido de Logística del 19/11/2026). Corre cada hora:
// - Si se destrabó lo que lo colgó (todos sus movimientos quedan listos o remitidos: entró el pago, llegó la mercadería),
//   a Logística le llega «ya se puede reprogramar». Una vez; si se vuelve a trabar y se destraba, de nuevo.
// - Las ENTREGAS colgadas (pedido de Rodrigo del 17/12/2026): mientras sigan colgadas, cada 3 días hábiles (saltea fines
//   de semana y feriados; a partir de las 9) a los comerciales del pedido y su back office les llega «sigue colgada hace N
//   días», en la campanita y por mail a todos (ENTREGAS_SIEMPRE, avisos.ts). `reavisado_at`: el último recordatorio.
// - Lo demás colgado (retiros, ingresos, egresos): si pasó una semana, al responsable del pedido le llega otra vez el aviso. Una vez.
const SEMANA_MS = 7 * 86_400_000;
export const HABILES_RECORDATORIO_COLGADA = 3;
export const HORA_RECORDATORIO_COLGADA = 9;
const diaAR = (iso: string) => new Date(Date.parse(iso) - 3 * 3600_000).toISOString().slice(0, 10);
export async function revisarColgados(env: Env, opts: { now?: Date } = {}) {
  const db = env.DB;
  const ahora = opts.now ?? new Date();
  const movs = await colgados(db);
  const out = { listos: 0, reavisos: 0, recordatorios: 0 };
  if (!movs.length) return out;
  const { results: filas } = await db.prepare('SELECT task_id, tipo, dir, motivo, fecha, at, listo_avisado_at, reavisado_at FROM cronograma_colgados')
    .all<{ task_id: string; tipo: string; dir: number; motivo: string; fecha: string; at: string; listo_avisado_at: string | null; reavisado_at: string | null }>();
  const porId = new Map(filas.map((c) => [claveColgado(c), c]));
  const grupos = new Map<string, Movimiento[]>();
  for (const m of movs) {
    const c = porId.get(m.id) ?? (m.dir != null ? porId.get(`${m.task_id}:${m.tipo}`) : undefined);
    if (c) grupos.set(claveColgado(c), [...(grupos.get(claveColgado(c)) ?? []), m]);
  }
  const logistica = (await db.prepare(`SELECT id FROM users WHERE active = 1 AND ${conPerfilSql('logistica')}`).all<{ id: number }>()).results.map((u) => u.id);
  const duenios = new Map((await db.prepare('SELECT id, owner_id FROM records WHERE id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify([...new Set(movs.map((m) => m.record_id).filter((x): x is number => !!x))])).all<{ id: number; owner_id: number | null }>()).results.map((r) => [r.id, r.owner_id]));
  // Los días hábiles (sin fines de semana ni feriados) que pasaron desde el último aviso de cada entrega colgada.
  const hoy = diaAR(ahora.toISOString());
  const desdeFer = filas.map((c) => diaAR(c.reavisado_at ?? c.at)).sort()[0] ?? hoy;
  const feriados = new Set((await db.prepare('SELECT fecha FROM feriados WHERE fecha > ? AND fecha <= ?').bind(desdeFer, hoy).all<{ fecha: string }>()).results.map((f) => f.fecha));
  const habil = (d: string) => ![0, 6].includes(diaSemana(d)) && !feriados.has(d);
  const habilesDesde = (d: string) => { let n = 0; for (let x = sumarDias(d, 1); x <= hoy; x = sumarDias(x, 1)) if (habil(x)) n++; return n; };
  const horaRecordatorio = habil(hoy) && new Date(ahora.getTime() - 3 * 3600_000).getUTCHours() >= HORA_RECORDATORIO_COLGADA;
  const destinatarios = new Map<number, number[]>();
  const itemsColg = new Map<number, ItemCambio[]>();   // qué está colgado del pedido y cómo está lo demás
  const ts = now();
  const avisos = new Map<string, D1PreparedStatement>();   // uno por persona, pedido y tipo de aviso, aunque cuelguen varios artículos
  const marcas: D1PreparedStatement[] = [];
  for (const [k, ms] of grupos) {
    const c = porId.get(k)!, m = ms[0];
    const que = `${TIPOS[m.tipo].nombre} del PDV ${m.npdv ?? '—'}${m.tipo === 'entrega' ? '' : ` (${m.lugar ?? 'sin lugar'})`}`;
    const listo = ms.every((x) => x.despacho && ['listo', 'remitido'].includes(x.despacho.estado));
    if (listo && !c.listo_avisado_at) {
      for (const u of logistica) avisos.set(`${u}|${m.record_id}|listo`, db.prepare("INSERT INTO avisos (user_id, kind, record_id, detalle, datos) VALUES (?, 'colgado_listo', ?, ?, ?)")
        .bind(u, m.record_id, `${que}: ya se puede reprogramar. Estaba colgado por «${c.motivo}».`, parteColgada(ms, 'Lo que se destrabó')));
      marcas.push(db.prepare('UPDATE cronograma_colgados SET listo_avisado_at = ? WHERE task_id = ? AND tipo = ? AND dir = ?').bind(ts, c.task_id, c.tipo, c.dir));
      out.listos++;
    } else if (!listo && c.listo_avisado_at) {
      marcas.push(db.prepare('UPDATE cronograma_colgados SET listo_avisado_at = NULL WHERE task_id = ? AND tipo = ? AND dir = ?').bind(c.task_id, c.tipo, c.dir));
    }
    const dias = Math.floor((ahora.getTime() - Date.parse(c.at)) / 86_400_000);
    if (m.tipo === 'entrega') {
      // Entregas: a los comerciales y su back office, cada 3 días hábiles, aunque ya se pueda reprogramar (sigue sin día).
      if (!m.record_id || !horaRecordatorio || habilesDesde(diaAR(c.reavisado_at ?? c.at)) < HABILES_RECORDATORIO_COLGADA) continue;
      if (!destinatarios.has(m.record_id)) destinatarios.set(m.record_id, (await comercialesYBackoffice(db, m.record_id)).todos);
      const habiles = habilesDesde(diaAR(c.at));
      if (!itemsColg.has(m.record_id)) { const xs = (await itemsDePedidos(db, [m.record_id])).get(m.record_id) ?? []; itemsColg.set(m.record_id, compararItems(xs, xs)); }
      const xs = itemsColg.get(m.record_id)!;
      const cuales = xs.some((x) => !x.entregado && !x.colgado) ? nombresCortos(xs.filter((x) => x.colgado && !x.entregado)) : '';
      const detalle = `La entrega ${cuales ? `de ${cuales} ` : ''}del ${diaLargoCron(c.fecha)} sigue colgada hace ${dias === 1 ? '1 día' : `${dias} días`} (${habiles} hábiles): «${c.motivo}»`
        + `${listo ? ' · ya se puede reprogramar' : ''} · PDV ${m.npdv ?? '—'}${m.cliente ? ` · ${m.cliente}` : ''}`;
      const datos = JSON.stringify({ tipo: 'sigue', fecha: c.fecha, motivo: c.motivo, desde: c.at, dias, habiles, listo, npdv: m.npdv ?? null, cliente: m.cliente ?? null, items: itemsColg.get(m.record_id) });
      for (const u of destinatarios.get(m.record_id)!) avisos.set(`${u}|${m.record_id}|sigue`, db.prepare("INSERT INTO avisos (user_id, kind, record_id, detalle, datos) VALUES (?, 'entrega_colgada_sigue', ?, ?, ?)")
        .bind(u, m.record_id, detalle.slice(0, 300), datos));
      marcas.push(db.prepare('UPDATE cronograma_colgados SET reavisado_at = ? WHERE task_id = ? AND tipo = ? AND dir = ?').bind(ahora.toISOString(), c.task_id, c.tipo, c.dir));
      out.recordatorios++;
      continue;
    }
    const owner = m.record_id ? duenios.get(m.record_id) : null;
    if (!c.reavisado_at && ahora.getTime() - Date.parse(c.at) > SEMANA_MS && !listo) {
      if (owner) avisos.set(`${owner}|${m.record_id}|reaviso`, db.prepare("INSERT INTO avisos (user_id, kind, record_id, detalle, datos) VALUES (?, 'colgado_reaviso', ?, ?, ?)")
        .bind(owner, m.record_id, `${que} sigue colgado hace ${dias} días: «${c.motivo}».`, parteColgada(ms, 'Lo que sigue colgado')));
      marcas.push(db.prepare('UPDATE cronograma_colgados SET reavisado_at = ? WHERE task_id = ? AND tipo = ? AND dir = ?').bind(ts, c.task_id, c.tipo, c.dir));
      out.reavisos++;
    }
  }
  const stmts = [...avisos.values(), ...marcas];
  if (stmts.length) await db.batch(stmts);
  return out;
}

// Qué artículos del pedido quedaron colgados, para el mail (pdvMail.ts, ParteDePdv): no es el pedido entero.
const parteColgada = (ms: Array<{ articulo: string; cantidad: number | null }>, que: string) =>
  JSON.stringify({ parte: { que, productos: ms.map((m) => ({ nombre: nombreArticulo(m.articulo), cantidad: m.cantidad })) } });
const diaMes = (d: string) => `${Number(d.slice(8))}/${Number(d.slice(5, 7))}`;
// «jueves 17/12»: el día de la semana entero, para que el aviso no deje dudas.
const diaLargoCron = (d: string) => `${['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'][diaSemana(d.slice(0, 10))]} ${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}`;
// `dirs` (en paralelo con `ids`): en un pedido que va a varios lugares, de cuál es cada entrega (la dirección del pedido).
const dirsDe = (b: { ids?: unknown; dirs?: unknown }) => {
  const ids = Array.isArray(b.ids) ? b.ids.map(String) : [], ds = Array.isArray(b.dirs) ? b.dirs : [];
  const m = new Map<string, number[]>();
  ids.forEach((id, i) => { const d = Number(ds[i]) || 0; if (d > 0) m.set(id, [...(m.get(id) ?? []), d]); });
  return m;
};
export async function colgarMovimiento(env: Env, ctx: Ctx, b: { ids?: unknown; dirs?: unknown; tipo?: unknown; motivo?: unknown }) {
  exigir(ctx);
  if (!esTipo(b.tipo)) throw new HttpError(400, 'Falta el tipo de movimiento.');
  const tipo = b.tipo;
  const motivo = String(b.motivo ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
  if (motivo.length < 3) throw new HttpError(400, 'Falta el motivo: por qué queda pendiente.');
  const db = env.DB;
  const filas = await filasDe(db, b.ids);
  const pdvs = new Map((await db.prepare('SELECT task_id, npdv, record_id, entrega_real FROM produccion WHERE task_id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify([...new Set(filas.map((f) => f.pdv_task))])).all<{ task_id: string; npdv: string | null; record_id: number | null; entrega_real: string | null }>()).results.map((p) => [p.task_id, p]));
  const col = TIPOS[tipo].col;
  // En un pedido que va a varios lugares se cuelga la entrega de cada lugar (con el día que tenía ese lugar).
  const porLugar = tipo === 'entrega' ? dirsDe(b) : new Map<string, number[]>();
  const fechasLugar = new Map(porLugar.size ? (await db.prepare('SELECT id, fecha FROM entrega_direcciones WHERE id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify([...porLugar.values()].flat())).all<{ id: number; fecha: string | null }>()).results.map((d) => [d.id, d.fecha]) : []);
  const conFecha = filas.flatMap((f) => {
    const fecha = ((f as unknown as Record<string, string | null>)[col] ?? (tipo === 'entrega' ? pdvs.get(f.pdv_task)?.entrega_real : null)) ?? null;
    const ds = porLugar.get(f.task_id);
    return ds?.length ? ds.map((dir) => ({ f, dir, fecha: fechasLugar.get(dir) ?? fecha })) : [{ f, dir: 0, fecha }];
  }).filter((x): x is { f: FilaDb; dir: number; fecha: string } => !!x.fecha);
  if (!conFecha.length) throw new HttpError(400, 'Eso no tiene fecha en el cronograma: no hay qué dejar pendiente.');
  const ts = now();
  await db.batch(conFecha.map(({ f, dir, fecha }) => db.prepare('INSERT OR REPLACE INTO cronograma_colgados (task_id, tipo, dir, motivo, fecha, user_id, at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(f.task_id, tipo, dir, motivo, fecha, ctx.user.id, ts)));
  // El aviso, con el motivo. Las ENTREGAS (pedido de Rodrigo del 17/12/2026): a los comerciales del pedido y su back
  // office, en la campanita y por mail a todos (`entrega_colgada`, ENTREGAS_SIEMPRE en avisos.ts), como un cambio de fecha.
  // Lo demás (retiros, ingresos, egresos): al responsable del pedido, en la campanita y por mail a quien tiene «Avisos por mail».
  const pedidos = [...new Set(conFecha.map(({ f }) => f.record_id ?? pdvs.get(f.pdv_task)?.record_id).filter((x): x is number => !!x))];
  const avisados: string[] = [];
  if (pedidos.length) {
    const { results } = await db.prepare(`SELECT r.id, r.owner_id, u.name, r.props FROM records r LEFT JOIN users u ON u.id = r.owner_id AND u.active = 1 AND u.deleted_at IS NULL
      WHERE r.archived = 0 AND r.id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(pedidos)).all<{ id: number; owner_id: number | null; name: string | null; props: string }>();
    const fecha = conFecha[0].fecha;
    const by = ctx.actor ? ctx.actor.userId : ctx.user.id;
    if (tipo === 'entrega') {
      const stmts: D1PreparedStatement[] = [];
      const ids = new Set<number>();
      const items = await itemsDePedidos(db, results.map((r) => r.id));
      const estas = new Set(conFecha.map(({ f }) => f.task_id));
      for (const r of results) {
        const suyos = items.get(r.id) ?? [], quedan = suyos.some((x) => !x.entregado && !x.colgado);
        const cuales = quedan ? nombresCortos(compararItems(suyos, suyos).filter((x) => x.colgado && estas.has(x.task))) : '';
        const para = (await comercialesYBackoffice(db, r.id)).todos.filter((u) => u !== Number(ctx.user.id) || !!ctx.actor);
        const pdv = [...pdvs.values()].find((p) => p.record_id === r.id);
        const cli = await db.prepare('SELECT cliente FROM produccion WHERE es_pdv = 1 AND record_id = ? LIMIT 1').bind(r.id).first<{ cliente: string | null }>();
        let pactada: string | null = null;
        try { const p = JSON.parse(r.props) as Record<string, unknown>; pactada = typeof p.fecha_de_entrega === 'string' ? p.fecha_de_entrega.slice(0, 10) : null; } catch { /* sin props */ }
        const detalle = `La entrega ${cuales ? `de ${cuales} ` : ''}del ${diaLargoCron(fecha)} quedó colgada (sin día en el Cronograma): ${motivo}${pdv?.npdv ? ` · PDV ${pdv.npdv}` : ''}${cli?.cliente ? ` · ${cli.cliente}` : ''}`;
        const datos = JSON.stringify({ tipo: 'colgada', fecha, motivo, pactada, npdv: pdv?.npdv ?? null, cliente: cli?.cliente ?? null, items: compararItems(suyos, suyos) });
        for (const u of para) { ids.add(u); stmts.push(db.prepare("INSERT INTO avisos (user_id, kind, record_id, by_user, detalle, datos) VALUES (?, 'entrega_colgada', ?, ?, ?, ?)").bind(u, r.id, by ?? null, detalle.slice(0, 300), datos)); }
      }
      if (stmts.length) await db.batch(stmts);
      if (ids.size) avisados.push(...(await db.prepare('SELECT name FROM users WHERE id IN (SELECT value FROM json_each(?)) ORDER BY name').bind(JSON.stringify([...ids])).all<{ name: string }>()).results.map((u) => u.name));
    } else {
      const detalle = `${TIPOS[tipo].nombre} del ${diaMes(fecha)}: ${motivo}`.slice(0, 300);
      const movs = conFecha.map(({ f }) => ({ record_id: f.record_id ?? pdvs.get(f.pdv_task)?.record_id ?? null, task_id: f.task_id, articulo: f.nombre, cantidad: f.cantidad }));
      await nombrarGenericos(db, movs);
      const para = results.filter((r): r is typeof r & { owner_id: number; name: string } => !!r.owner_id && !!r.name && r.owner_id !== ctx.user.id);
      if (para.length) await db.batch(para.map((r) => db.prepare("INSERT INTO avisos (user_id, kind, record_id, by_user, detalle, datos) VALUES (?, 'colgado', ?, ?, ?, ?)").bind(r.owner_id, r.id, ctx.user.id, detalle,
        parteColgada(movs.filter((x) => x.record_id === r.id), 'Lo que quedó colgado'))));
      avisados.push(...new Set(para.map((r) => r.name)));
    }
  }
  return { colgados: conFecha.length, avisados };
}

// El dominio de la empresa de cada movimiento, para mostrar su logo: en las entregas, la empresa del pedido; en lo demás,
// el proveedor o el impresor. Dos consultas para toda la semana.
async function ponerDominios(db: D1Database, movs: Movimiento[]) {
  const pedidos = [...new Set(movs.filter((m) => m.tipo === 'entrega' && m.record_id).map((m) => m.record_id!))];
  const empresas = [...new Set(movs.filter((m) => m.tipo !== 'entrega' && m.company_id).map((m) => m.company_id!))];
  const [dePedido, deEmpresa] = await Promise.all([
    pedidos.length ? db.prepare(`SELECT r.id, (SELECT json_extract(c.props, '$.domain') FROM associations s
          JOIN records c ON c.id = CASE WHEN s.from_id = r.id THEN s.to_id ELSE s.from_id END AND c.object_type = 'company' AND c.archived = 0
        WHERE s.from_id = r.id OR s.to_id = r.id ORDER BY s.is_primary DESC LIMIT 1) AS dominio
      FROM records r WHERE r.id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(pedidos)).all<{ id: number; dominio: string | null }>() : { results: [] },
    empresas.length ? db.prepare("SELECT id, json_extract(props, '$.domain') AS dominio FROM records WHERE id IN (SELECT value FROM json_each(?))")
      .bind(JSON.stringify(empresas)).all<{ id: number; dominio: string | null }>() : { results: [] },
  ]);
  const a = new Map(dePedido.results.map((x) => [x.id, x.dominio])), b = new Map(deEmpresa.results.map((x) => [x.id, x.dominio]));
  for (const m of movs) m.dominio = (m.tipo === 'entrega' ? a.get(m.record_id ?? -1) : b.get(m.company_id ?? -1)) || null;
  // Las entregas que van por expreso, con su guía.
  const exp = await expresosDe(db, movs.filter((m) => m.tipo === 'entrega').map((m) => `p:${m.pdv_task}`));
  for (const m of movs) if (m.tipo === 'entrega') { const e = exp.get(`p:${m.pdv_task}`); m.expreso = e ? { nombre: e.expreso, guia: e.guia } : null; }
}

// La semana que se mira (`desde`–`hasta`) y, para la barra de semanas, cuánto hay y cuánto falta en cada día de un rango
// más ancho (`rd`–`rh`).
// `contar`: otra manera de contar la barra de semanas (la vendedora cuenta solo sus entregas, cronogramaVentas.ts); si
// devuelve null, se cuenta todo.
// `sinListos`: sin «Listos para entregar» (el Depósito, que no los muestra: una consulta menos).
export type DiaResumen = { total: number; pendientes: number; atrasados: number; entregas?: number; encargos?: number };
export async function vistaCronograma(db: D1Database, user: User, q: { desde: string; hasta: string; rd?: string; rh?: string; sinListos?: boolean },
  contar?: (movs: Movimiento[], encs: EncargoDia[], hoy: string) => Promise<Record<string, DiaResumen> | null>) {
  if (!esDia(q.desde) || !esDia(q.hasta) || q.hasta < q.desde) throw new HttpError(400, 'Faltan las fechas (desde y hasta, AAAA-MM-DD).');
  const rd = esDia(q.rd) && q.rd < q.desde ? q.rd : q.desde;
  const rh = esDia(q.rh) && q.rh > q.hasta ? q.rh : q.hasta;
  if (Date.parse(rh) - Date.parse(rd) > 200 * 86_400_000) throw new HttpError(400, 'El rango es demasiado largo.');
  const [{ movs, feriados }, encs, colg] = await Promise.all([movimientos(db, rd, rh), encargosEntre(db, rd, rh), colgados(db)]);
  const hoy = hoyBsAs();
  const propios = contar ? await contar(movs, encs, hoy) : null;
  const dias: Record<string, DiaResumen> = propios ?? {};
  // Los encargos (Recorridos) cuentan igual que un movimiento; uno que no se pudo hacer sigue pendiente hasta que Logística
  // lo pase a otro día o lo cancele.
  if (!propios) for (const m of [...movs, ...encs.map((e) => ({ fecha: e.fecha, hecho: e.estado === 'hecho' }))]) {
    const d = (dias[m.fecha] ??= { total: 0, pendientes: 0, atrasados: 0 });
    d.total++;
    if (!m.hecho) { d.pendientes++; if (m.fecha < hoy) d.atrasados++; }
  }
  const deLaSemana = movs.filter((m) => m.fecha >= q.desde && m.fecha <= q.hasta);
  const [notas, fuera] = await Promise.all([
    db.prepare('SELECT id, fecha, texto, hecho, user_id FROM cronograma_notas WHERE fecha BETWEEN ? AND ? ORDER BY id').bind(rd, rh).all<{ id: number; fecha: string; texto: string; hecho: number; user_id: number | null }>(),
    q.sinListos ? [] : listosFuera(db, new Set([...deLaSemana, ...colg].map((m) => m.id))),
  ]);
  if (!propios) for (const n of notas.results) { const d = (dias[n.fecha] ??= { total: 0, pendientes: 0, atrasados: 0 }); d.total++; if (!n.hecho) { d.pendientes++; if (n.fecha < hoy) d.atrasados++; } }
  const encargos = encs.filter((e) => e.fecha >= q.desde && e.fecha <= q.hasta);
  const [, , quienes, horas] = await Promise.all([ponerDominios(db, [...deLaSemana, ...fuera]), ponerChoferes(db, deLaSemana, encargos, q.desde, q.hasta), choferesYExpresos(db),
    horasDelDia(db, q.desde, q.hasta), ponerDominios(db, colg)]);
  for (const m of deLaSemana) if (!llega(m.tipo)) m.parada = claveParada(m);
  // La hora fijada en la ruta del día, en la tarjeta de su parada (un pedido que va a varias direcciones: la primera).
  if (horas.size) {
    const texto = (fecha: string, clave: string | undefined) => { const h = clave ? horas.get(`${fecha}|${clave}`) : null; return h ? textoPactada(h) : null; };
    for (const m of deLaSemana) if (!llega(m.tipo)) m.hora = texto(m.fecha, claveParada(m));
    for (const e of encargos) e.hora = texto(e.fecha, e.parada);
  }
  const pdvDe = (m: Movimiento) => String(m.npdv ?? '').trim() || m.pdv_task;
  const vistos = new Set([...deLaSemana, ...colg].filter((m) => m.tipo === 'entrega').map(pdvDe));
  const listos: Listo[] = fuera.map((m) => ({ ...m, fecha: m.fecha === SIN_FECHA ? null : m.fecha, ya_a_la_vista: vistos.has(pdvDe(m)) }));
  return {
    hoy, desde: q.desde, hasta: q.hasta,
    movimientos: deLaSemana, encargos, colgados: colg,
    notas: notas.results.filter((n) => n.fecha >= q.desde && n.fecha <= q.hasta),
    feriados: Object.fromEntries(feriados), dias, listos,
    // Lo mismo que `listos`, solo lo que no tiene fecha: para las pantallas que quedaron abiertas de antes.
    sin_fecha: listos.filter((m) => !m.fecha).map((m) => ({ task_id: m.task_id, pdv_task: m.pdv_task, npdv: m.npdv, cliente: m.cliente, unidad: m.unidad,
      record_id: m.record_id, articulo: m.articulo, cantidad: m.cantidad, owner_id: m.owner_id ?? null, talle: m.talle, grupo: m.grupo, producto: m.producto })),
    choferes: quienes.choferes, expresos: quienes.expresos.map((x) => x.nombre),
    puede_editar: puedeEditarCronograma(user),
  };
}

// El filtro «Comercial» (pedido de Rodrigo del 15/12/2026): solo lo de los pedidos de esas personas (`comercial`: ids
// separados por coma; «sin», los pedidos sin comercial). Los encargos, los que pidió esa persona en Recorridos. Se aplica
// después de lo que ve cada perfil: lo de los demás que la vendedora ve en general no tiene comercial y no pasa, así que
// nunca le muestra más que lo suyo.
export function filtrarPorComercial<V extends { movimientos: Movimiento[]; colgados: Movimiento[]; encargos: EncargoDia[]; listos: Listo[]; sin_fecha: Array<{ owner_id?: number | null }> }>(v: V, comercial: string | undefined): V {
  const claves = String(comercial ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  if (!claves.length) return v;
  const ids = new Set(claves.map(Number).filter((n) => Number.isInteger(n) && n > 0)), sin = claves.includes('sin');
  const pasa = (m: { owner_id?: number | null; ajeno?: boolean }) => !m.ajeno && (m.owner_id ? ids.has(Number(m.owner_id)) : sin);
  return {
    ...v,
    movimientos: v.movimientos.filter(pasa), colgados: v.colgados.filter(pasa), listos: v.listos.filter(pasa), sin_fecha: v.sin_fecha.filter(pasa),
    encargos: v.encargos.filter((e) => !e.ajeno && e.user_id != null && ids.has(Number(e.user_id))),
  };
}

// En la semana, quién hace cada movimiento: el chofer (o el expreso) del recorrido de ese día que tiene su parada. Lo que no
// está en ningún recorrido va al primero, igual que en la ruta del día; un día sin recorridos guardados no tiene chofer
// todavía. Las entregas que retira el cliente en Formas no son parada de nadie.
async function ponerChoferes(db: D1Database, movs: Movimiento[], encs: EncargoDia[], desde: string, hasta: string) {
  const pedidos = [...new Set(movs.filter((m) => m.tipo === 'entrega' && m.record_id).map((m) => m.record_id!))];
  const [cfg, dirs, guardadas] = await Promise.all([
    cronogramaConfig(db),
    direccionesDePedidos(db, pedidos),
    db.prepare('SELECT fecha, chofer, orden FROM cronograma_rutas WHERE fecha BETWEEN ? AND ? ORDER BY fecha, n').bind(desde, hasta)
      .all<{ fecha: string; chofer: string | null; orden: string }>(),
  ]);
  const porDia = new Map<string, Array<{ chofer: string | null; orden: string[] }>>();
  for (const r of guardadas.results) porDia.set(r.fecha, [...(porDia.get(r.fecha) ?? []), { chofer: r.chofer, orden: lista(r.orden).map(String) }]);
  for (const m of movs) {
    if (llega(m.tipo)) continue;
    const todas = m.tipo === 'entrega' && m.record_id ? dirs.get(m.record_id) ?? [] : [];
    if (todas.length && todas.every((d) => d.retira)) {
      m.retira_en = [...new Set(todas.map((d) => cfg.bases.find((x) => x.id === d.retira)?.nombre ?? d.direccion))].join(' y ');
      continue;
    }
    const rutas = porDia.get(m.fecha), base = claveParada(m);
    m.chofer = rutas?.length ? (rutas.find((r) => r.orden.some((c) => esDeLaParada(c, base))) ?? rutas[0]).chofer : null;
  }
  // Un encargo va con el chofer de la parada en la que cae: la del mismo lugar si ese día ya se va ahí, o la suya. Como
  // en la ruta del día: la entrega con la empresa del pedido y su dirección, el retiro o egreso con la dirección de la
  // empresa (sin lo que se busca afuera, Finnegans o el mapa).
  if (!encs.length) return;
  const viajes = movs.filter((m) => !llega(m.tipo) && !m.retira_en);
  const { empresaDePedido, dirEmpresa } = await empresasDe(db, [...new Set(viajes.filter((m) => m.tipo === 'entrega' && m.record_id).map((m) => m.record_id!))],
    [...new Set(viajes.map((m) => m.company_id).filter((x): x is number => !!x))]);
  const sitios = new Map<string, Sitio[]>();
  for (const m of viajes) {
    const company = m.tipo === 'entrega' ? empresaDePedido.get(m.record_id ?? -1) ?? null : m.company_id;
    const dir = m.tipo === 'entrega' ? (m.record_id ? (dirs.get(m.record_id) ?? []).find((d) => !d.retira)?.direccion ?? null : null) ?? dirEmpresa.get(company ?? -1) ?? null
      : dirEmpresa.get(company ?? -1) ?? null;
    sitios.set(m.fecha, [...(sitios.get(m.fecha) ?? []), { clave: claveParada(m), nombre: (m.tipo === 'entrega' ? m.cliente : m.lugar) ?? '', company_id: company, direccion: dir }]);
  }
  for (const e of encs) {
    const del = sitios.get(e.fecha) ?? [];
    const base = anfitrion(e, del);
    if (!del.some((x) => x.clave === base)) sitios.set(e.fecha, [...del, { clave: base, nombre: e.destino, company_id: e.company_id, lugar_id: e.lugar_id, direccion: e.direccion }]);
    const rutas = porDia.get(e.fecha);
    e.parada = base;
    e.chofer = rutas?.length ? (rutas.find((r) => r.orden.some((c) => esDeLaParada(c, base))) ?? rutas[0]).chofer : null;
  }
}

// La empresa de cada pedido y la dirección de cada empresa (la de su ficha), en dos consultas.
async function empresasDe(db: D1Database, pedidos: number[], empresas: number[]) {
  const empresaDePedido = new Map<number, number>();
  if (pedidos.length) {
    const { results } = await db.prepare(`SELECT r.id, (SELECT c.id FROM associations s JOIN records c ON c.id = CASE WHEN s.from_id = r.id THEN s.to_id ELSE s.from_id END
        AND c.object_type = 'company' AND c.archived = 0 WHERE s.from_id = r.id OR s.to_id = r.id ORDER BY s.is_primary DESC LIMIT 1) AS company_id
      FROM records r WHERE r.id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(pedidos)).all<{ id: number; company_id: number | null }>();
    for (const r of results) if (r.company_id) empresaDePedido.set(r.id, r.company_id);
  }
  const ids = [...new Set([...empresas, ...empresaDePedido.values()])];
  const dirEmpresa = new Map<number, string>();
  if (ids.length) {
    const { results } = await db.prepare(`SELECT id, json_extract(props, '$.address') AS address, json_extract(props, '$.city') AS city FROM records WHERE id IN (SELECT value FROM json_each(?))`)
      .bind(JSON.stringify(ids)).all<{ id: number; address: string | null; city: string | null }>();
    for (const e of results) if (e.address) dirEmpresa.set(e.id, [e.address, e.city].filter(Boolean).join(', '));
  }
  return { empresaDePedido, dirEmpresa };
}

// Los del desplegable «Chofer»: los choferes de la lista y los que tienen link de la app (Entregas → Choferes), sin
// repetir, y los expresos.
export async function choferesYExpresos(db: D1Database, lista_?: Transportista[]) {
  const ts = lista_ ?? await listarTransportistas(db);
  const conLink = (await db.prepare("SELECT name FROM api_tokens WHERE source = 'chofer' AND revoked = 0 ORDER BY name").all<{ name: string }>()).results.map((c) => c.name);
  const choferes = [...new Map([...ts.filter((x) => x.tipo === 'chofer').map((x) => x.nombre), ...conLink].map((n) => [norm(n), n])).values()].sort((a, b) => a.localeCompare(b));
  return { choferes, con_link: conLink, expresos: ts.filter((x) => x.tipo === 'expreso').map((x) => ({ id: x.id, nombre: x.nombre, direccion: x.direccion })) };
}

// ---------- Mover y marcar: se escribe en ClickUp ----------

const MAX_POR_VEZ = 25;
async function filasDe(db: D1Database, ids: unknown) {
  const l = [...new Set((Array.isArray(ids) ? ids : []).map(String))].slice(0, MAX_POR_VEZ + 1);
  if (!l.length) throw new HttpError(400, 'Falta qué movimiento.');
  if (l.length > MAX_POR_VEZ) throw new HttpError(400, `De a ${MAX_POR_VEZ} artículos por vez.`);
  const { results } = await db.prepare('SELECT * FROM produccion WHERE task_id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(l)).all<FilaDb>();
  if (!results.length) throw new HttpError(404, 'Esos artículos ya no están en producción (puede que los hayan borrado en ClickUp).');
  return results;
}
async function refrescar(env: Env, ctx: Ctx, pdvs: Iterable<string>) {
  for (const p of new Set(pdvs)) await refrescarPdv(env, ctx, p).catch((e) => console.error('cronograma: refrescar', p, (e as Error).message));
}

// Pasa un movimiento a otro día (o le saca la fecha, con `fecha` vacía): la fecha de cada artículo en ClickUp. En las
// entregas, la del PDV se calcula sola de sus artículos (entregaPdv.ts).
// `dirs` (en paralelo con `ids`): la entrega de un lugar de un pedido que va a varios. Ese lugar pasa a ese día; los demás
// quedan donde estaban. En ClickUp, que tiene una sola fecha por artículo, queda la de la última entrega que falta.
// `interno`: es la fecha que el propio CRM le pone al artículo por esa regla (no mueve los lugares).
export async function moverMovimiento(env: Env, ctx: Ctx, b: { ids?: unknown; dirs?: unknown; tipo?: unknown; fecha?: unknown }, interno = false): Promise<{ escritos: number; entrega_real?: CambioEntrega[] }> {
  if (!interno) exigir(ctx);
  const tareas = Array.isArray(b.ids) ? b.ids.map(String) : [];
  const previos = interno || b.tipo !== 'entrega' ? undefined : await itemsAntesDe(env.DB, await pedidosDeTareas(env.DB, tareas));
  const r = await moverSinAvisar(env, ctx, b, interno);
  // Una entrega que cambió de día: la fecha real de entrega del pedido, su historial y el aviso al comercial (entregaReal.ts).
  if (interno || b.tipo !== 'entrega') return r;
  return { ...r, entrega_real: await actualizarEntregaReal(env, ctx, await pedidosDeTareas(env.DB, tareas), 'en el Cronograma', { previos }) };
}
async function moverSinAvisar(env: Env, ctx: Ctx, b: { ids?: unknown; dirs?: unknown; tipo?: unknown; fecha?: unknown }, interno: boolean): Promise<{ escritos: number }> {
  if (!esTipo(b.tipo)) throw new HttpError(400, 'Falta el tipo de movimiento.');
  const fecha = b.fecha == null || b.fecha === '' ? null : b.fecha;
  if (fecha !== null && !esDia(fecha)) throw new HttpError(400, 'La fecha tiene que ser AAAA-MM-DD.');
  const filas = await filasDe(env.DB, b.ids);
  const porLugar = b.tipo === 'entrega' && !interno ? dirsDe(b) : new Map<string, number[]>();
  if (porLugar.size) {
    if (!fecha) throw new HttpError(400, 'Falta el día al que pasa esa entrega.');
    const db = env.DB;
    const pdvs = new Map((await db.prepare('SELECT task_id, record_id, entrega_real FROM produccion WHERE task_id IN (SELECT value FROM json_each(?))')
      .bind(JSON.stringify([...new Set(filas.map((f) => f.pdv_task))])).all<{ task_id: string; record_id: number | null; entrega_real: string | null }>()).results.map((p) => [p.task_id, p]));
    const pedidos = new Map<number, string>();   // el pedido y el día que tenía (el del artículo), para los lugares que todavía no tenían el suyo
    const stmts: D1PreparedStatement[] = [];
    for (const f of filas) {
      const ds = porLugar.get(f.task_id);
      const p = pdvs.get(f.pdv_task);
      if (!ds?.length || !p?.record_id) continue;
      const actual = f.entrega_real ?? p.entrega_real;
      if (actual && !pedidos.has(p.record_id)) pedidos.set(p.record_id, actual);
      for (const dir of ds) {
        // Cambió de día: lo que estaba marcado hecho o colgado en ese lugar vuelve a pendiente.
        stmts.push(db.prepare('UPDATE entrega_direcciones SET fecha = ?, hecho_at = NULL, hecho_por = NULL, hecho_chofer = NULL WHERE id = ? AND record_id = ?').bind(fecha, dir, p.record_id));
        stmts.push(db.prepare("DELETE FROM cronograma_colgados WHERE task_id = ? AND tipo = 'entrega' AND dir IN (0, ?)").bind(f.task_id, dir));
      }
    }
    // Antes, cada lugar que no tenía día propio queda con el que tenía el artículo: así mover uno no arrastra a los demás.
    const antes = [...pedidos].map(([id, dia]) => db.prepare('UPDATE entrega_direcciones SET fecha = ? WHERE record_id = ? AND fecha IS NULL AND retira IS NULL').bind(dia, id));
    if (!antes.length && !stmts.length) return { escritos: 0 };
    // Cómo estaban los lugares de esos pedidos: si ClickUp no acepta la fecha, vuelven a como estaban (no queda a medias).
    const foto = (await db.prepare('SELECT id, fecha, hecho_at, hecho_por, hecho_chofer FROM entrega_direcciones WHERE record_id IN (SELECT value FROM json_each(?))')
      .bind(JSON.stringify([...pedidos.keys()])).all<{ id: number; fecha: string | null; hecho_at: string | null; hecho_por: number | null; hecho_chofer: string | null }>()).results;
    await db.batch([...antes, ...stmts]);
    try {
      return { escritos: stmts.length / 2 + await fechaEnClickup(env, ctx, [...pedidos.keys()]) };
    } catch (e) {
      await db.batch(foto.map((d) => db.prepare('UPDATE entrega_direcciones SET fecha = ?, hecho_at = ?, hecho_por = ?, hecho_chofer = ? WHERE id = ?').bind(d.fecha, d.hecho_at, d.hecho_por, d.hecho_chofer, d.id)));
      throw e;
    }
  }
  const col = TIPOS[b.tipo].col;
  let escritos = 0;
  const pdvsTocados: string[] = [];
  if (b.tipo === 'entrega') {
    // Cada artículo queda con su propia fecha y la del PDV se calcula sola (la más alta). Los que no se mueven y no tenían
    // fecha propia se quedan en el día en que estaban (`cadaUno`): pasar uno a otro día no arrastra a los demás.
    const pdvIds = [...new Set(filas.map((f) => f.pdv_task))];
    const todos = (await env.DB.prepare('SELECT * FROM produccion WHERE pdv_task IN (SELECT value FROM json_each(?))').bind(JSON.stringify(pdvIds)).all<FilaDb>()).results;
    const pedidos = new Set(filas.map((f) => f.task_id));
    for (const id of pdvIds) {
      const p = todos.find((x) => x.task_id === id);
      // Las piezas de un artículo desglosado se mueven con él.
      const arts = todos.filter((x) => x.pdv_task === id && !x.es_pdv && !['anulado', 'anulada', 'cancelado'].includes(x.estado) && !todos.some((k) => k.task_id === x.kit_task));
      // El PDV entero (o uno todavía sin artículos): van todos los que faltan entregar.
      const entero = pedidos.has(id);
      const mueve = arts.filter((f) => pedidos.has(f.task_id) || (entero && f.estado !== 'entregados'));
      const juntos = mueve.map((f) => f.task_id);
      let toco = false;
      for (const f of mueve) if (f.entrega_real !== fecha) { await editarProduccion(env, ctx, f.task_id, col, fecha, { libre: true, sinRefrescar: true, sinVista: true, juntos, cadaUno: true }); escritos++; toco = true; }
      if (p && entero && !arts.length && p.entrega_real !== fecha) { await editarProduccion(env, ctx, id, col, fecha, { libre: true, sinRefrescar: true, sinVista: true }); escritos++; toco = true; }
      if (toco) pdvsTocados.push(id);
    }
  } else {
    for (const f of filas) if ((f as unknown as Record<string, string | null>)[col] !== fecha) { await editarProduccion(env, ctx, f.task_id, col, fecha, { libre: true, sinRefrescar: true }); escritos++; }
  }
  if (!interno) {
    // Lo que estaba marcado hecho deja de estarlo: cambió de día, hay que hacerlo de nuevo.
    await env.DB.prepare('DELETE FROM cronograma_hechos WHERE tipo = ? AND task_id IN (SELECT value FROM json_each(?))').bind(b.tipo, JSON.stringify(filas.map((f) => f.task_id))).run();
    // Y lo que estaba colgado vuelve al cronograma, en ese día (aunque sea el mismo que tenía).
    await env.DB.prepare('DELETE FROM cronograma_colgados WHERE tipo = ? AND task_id IN (SELECT value FROM json_each(?))').bind(b.tipo, JSON.stringify(filas.map((f) => f.task_id))).run();
    // Se movió la entrega entera de un pedido que va a varios lugares (por ejemplo desde «listos sin fecha»): los lugares
    // que tenían día propio y todavía no se entregaron pasan todos a ese día.
    if (b.tipo === 'entrega' && fecha) {
      await env.DB.prepare(`UPDATE entrega_direcciones SET fecha = ? WHERE fecha IS NOT NULL AND hecho_at IS NULL
        AND record_id IN (SELECT p.record_id FROM produccion p WHERE p.task_id IN (SELECT value FROM json_each(?)))`).bind(fecha, JSON.stringify([...new Set(filas.map((f) => f.pdv_task))])).run();
    }
  }
  await refrescar(env, ctx, pdvsTocados);
  return { escritos };
}

// Marca (o desmarca) como hecho: queda quién y cuándo, y el artículo cambia de estado en ClickUp. Si el artículo ya está
// más adelante, el estado no se toca. Al desmarcar vuelve al estado que tenía, si nadie lo cambió después.
// `enFondo`: dónde dejar lo que puede terminar después de contestar (releer los PDV de ClickUp); sin él, se espera.
// `dirs` (en paralelo con `ids`): la entrega en un lugar de un pedido que va a varios. Queda hecha en ese lugar; el artículo
// pasa a «parcial entregado» mientras falte algún lugar y a «entregados» (lo de siempre) cuando se hicieron todos.
// `desdeDeposito`: el «Todo OK» de la mesa en lo que entra (deposito.ts; decidido por Rodrigo el 16/12/2026): lo marca la
// persona del depósito aunque no edite el Cronograma; el permiso ya lo controló el depósito.
export async function marcarHecho(env: Env, ctx: Ctx, b: { ids?: unknown; dirs?: unknown; tipo?: unknown; hecho?: unknown }, opts: { chofer?: string; enFondo?: (p: Promise<unknown>) => void; desdeDeposito?: boolean } = {}): Promise<{ cambiados: number; estado: string | null; marcados: string[] }> {
  if (!opts.chofer && !opts.desdeDeposito) exigir(ctx);
  if (!esTipo(b.tipo)) throw new HttpError(400, 'Falta el tipo de movimiento.');
  const tipo = b.tipo, hecho = b.hecho !== false;
  const db = env.DB;
  const porLugar = tipo === 'entrega' ? dirsDe(b) : new Map<string, number[]>();
  if (porLugar.size) return hechoPorLugar(env, ctx, porLugar, hecho, opts);
  // Lo que marca el chofer queda a su nombre (en la conversación del pedido y en el historial), no al de quien creó su link.
  const c2: Ctx = opts.chofer ? { ...ctx, actor: { name: opts.chofer, userId: null, via: 'chofer' } } : ctx;
  const filas = await filasDe(db, b.ids);
  const destino = (await cronogramaConfig(db)).estados[tipo];
  const orden = (await estadosPec(db)).map((e) => e.status);
  const existe = orden.includes(destino);
  // Solo hacia adelante: si el artículo ya pasó ese estado (según el orden de la lista de ClickUp), no se lo vuelve atrás.
  const adelante = (actual: string) => { const a = orden.indexOf(actual); return a < 0 || a < orden.indexOf(destino); };
  const marcas = new Map((await db.prepare('SELECT task_id, estado_antes FROM cronograma_hechos WHERE tipo = ? AND task_id IN (SELECT value FROM json_each(?))')
    .bind(tipo, JSON.stringify(filas.map((f) => f.task_id))).all<{ task_id: string; estado_antes: string | null }>()).results.map((m) => [m.task_id, m]));
  let cambiados = 0;
  const pdvs: string[] = [], marcados: string[] = [];
  // Cada artículo: su estado en ClickUp y la marca. Van de a varios a la vez: de a uno, una parada con muchos artículos
  // hacía esperar varios segundos al chofer (o a Logística) cada vez que tocaba «Listo».
  await deAVarios(filas, async (f) => {
    if (hecho) {
      if (marcas.has(f.task_id)) return;
      const cambia = existe && f.estado !== destino && !CERRADOS.includes(f.estado) && adelante(f.estado) && !(tipo !== 'entrega' && AVANZADOS.includes(f.estado));
      if (cambia) { await editarProduccion(env, c2, f.task_id, 'estado', destino, { libre: true, sinRefrescar: true }); cambiados++; pdvs.push(f.pdv_task); }
      // OR IGNORE: si otro pedido la marcó recién, no se pierde el estado que tenía antes.
      await db.prepare('INSERT OR IGNORE INTO cronograma_hechos (task_id, tipo, estado_antes, user_id, chofer, at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(f.task_id, tipo, cambia ? f.estado : null, opts.chofer ? null : ctx.user.id, opts.chofer ?? null, now()).run();
      marcados.push(f.task_id);
      // Hecho: ya no está colgado.
      await db.prepare('DELETE FROM cronograma_colgados WHERE task_id = ? AND tipo = ?').bind(f.task_id, tipo).run();
    } else {
      const m = marcas.get(f.task_id);
      if (m?.estado_antes && f.estado === destino) { await editarProduccion(env, c2, f.task_id, 'estado', m.estado_antes, { libre: true, sinRefrescar: true }); cambiados++; pdvs.push(f.pdv_task); }
      await db.prepare('DELETE FROM cronograma_hechos WHERE task_id = ? AND tipo = ?').bind(f.task_id, tipo).run();
    }
  });
  // Releer los PDV (el estado del pedido) no hace falta para contestar: el estado de cada artículo ya quedó guardado.
  if (opts.enFondo) opts.enFondo(refrescar(env, c2, pdvs)); else await refrescar(env, c2, pdvs);
  return { cambiados, estado: existe ? destino : null, marcados };
}
// Los lugares de entrega de cada pedido de esos PDV (los que no son «retira en Formas»), y qué artículo va a cuál.
async function lugaresDe(db: D1Database, pdvTasks: string[]) {
  const pdvs = (await db.prepare('SELECT task_id, record_id FROM produccion WHERE es_pdv = 1 AND record_id IS NOT NULL AND task_id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(pdvTasks)).all<{ task_id: string; record_id: number }>()).results;
  const ids = [...new Set(pdvs.map((p) => p.record_id))];
  const [dirs, claves] = await Promise.all([direccionesDePedidos(db, ids), clavesDeTareas(db, ids)]);
  const pedidoDe = new Map(pdvs.map((p) => [p.task_id, p.record_id]));
  // A qué lugares va un artículo: con reparto, a los que tienen algo de ese producto; si no, a todos.
  const lugares = (f: { task_id: string; pdv_task: string }) => {
    const ds = (dirs.get(pedidoDe.get(f.pdv_task) ?? -1) ?? []).filter((d) => !d.retira);
    const k = claves.get(f.task_id);
    return k && ds.some((d) => (d.cantidades.get(k) ?? 0) > 0) ? ds.filter((d) => (d.cantidades.get(k) ?? 0) > 0) : ds;
  };
  return { pedidoDe, lugares };
}

// La fecha de entrega en ClickUp de los artículos de un pedido que va a varios lugares: una sola por artículo, la de la
// última entrega que falta (así no figura como terminado antes de tiempo); si ya se hicieron todas, la de la última.
async function fechaEnClickup(env: Env, ctx: Ctx, pedidos: number[]) {
  if (!pedidos.length) return 0;
  const db = env.DB;
  const arts = (await db.prepare(`SELECT a.* FROM produccion a JOIN produccion p ON p.task_id = a.pdv_task WHERE p.record_id IN (SELECT value FROM json_each(?))
    AND a.es_pdv = 0 AND a.estado NOT IN ('anulado', 'anulada', 'cancelado') AND ${SIN_PIEZAS_SQL('a')}`).bind(JSON.stringify(pedidos)).all<FilaDb>()).results;
  if (!arts.length) return 0;
  const { lugares } = await lugaresDe(db, [...new Set(arts.map((a) => a.pdv_task))]);
  const porDia = new Map<string, string[]>();
  for (const a of arts) {
    const ds = lugares(a).filter((d) => d.fecha);
    if (!ds.length) continue;
    const faltan = ds.filter((d) => !d.hecho_at);
    const dia = (faltan.length ? faltan : ds).map((d) => d.fecha!).sort().pop()!;
    if (a.entrega_real !== dia) porDia.set(dia, [...(porDia.get(dia) ?? []), a.task_id]);
  }
  let n = 0;
  for (const [dia, ids] of porDia) for (let i = 0; i < ids.length; i += MAX_POR_VEZ) n += (await moverMovimiento(env, ctx, { ids: ids.slice(i, i + MAX_POR_VEZ), tipo: 'entrega', fecha: dia }, true)).escritos;
  return n;
}

// Marca (o desmarca) la entrega en un lugar de un pedido que va a varios.
async function hechoPorLugar(env: Env, ctx: Ctx, porLugar: Map<string, number[]>, hecho: boolean, opts: { chofer?: string; enFondo?: (p: Promise<unknown>) => void }) {
  const db = env.DB;
  const c2: Ctx = opts.chofer ? { ...ctx, actor: { name: opts.chofer, userId: null, via: 'chofer' } } : ctx;
  const filas = await filasDe(db, [...porLugar.keys()]);
  const ts = now();
  const dirs = [...new Set([...porLugar.values()].flat())];
  await db.batch([
    hecho ? db.prepare('UPDATE entrega_direcciones SET hecho_at = COALESCE(hecho_at, ?), hecho_por = ?, hecho_chofer = ? WHERE id IN (SELECT value FROM json_each(?)) AND hecho_at IS NULL')
        .bind(ts, opts.chofer ? null : ctx.user.id, opts.chofer ?? null, JSON.stringify(dirs))
      : db.prepare('UPDATE entrega_direcciones SET hecho_at = NULL, hecho_por = NULL, hecho_chofer = NULL WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(dirs)),
    ...(hecho ? filas.flatMap((f) => (porLugar.get(f.task_id) ?? []).map((d) => db.prepare("DELETE FROM cronograma_colgados WHERE task_id = ? AND tipo = 'entrega' AND dir = ?").bind(f.task_id, d))) : []),
  ]);
  // Cómo queda cada artículo: entregado en todos sus lugares, en algunos o en ninguno.
  const { pedidoDe, lugares } = await lugaresDe(db, [...new Set(filas.map((f) => f.pdv_task))]);
  const orden = (await estadosPec(db)).map((e) => e.status);
  const PARCIAL = 'parcial entregado';
  const completos: string[] = [], parciales: string[] = [], vacios: string[] = [];
  for (const f of filas) {
    const ds = lugares(f);
    const hechos = ds.filter((d) => d.hecho_at).length;
    (ds.length && hechos === ds.length ? completos : hechos ? parciales : vacios).push(f.task_id);
  }
  let cambiados = 0, estado: string | null = null;
  const pdvs: string[] = [];
  const base = { tipo: 'entrega' as const };
  // Todos los lugares: el artículo se marca entregado, como siempre.
  if (completos.length) { const r = await marcarHecho(env, ctx, { ...base, ids: completos, hecho: true }, opts); cambiados += r.cambiados; estado = r.estado; }
  // Faltan lugares: si estaba marcado entregado, se desmarca; y queda «parcial entregado» (o, sin ninguno, como estaba antes).
  const noCompletos = [...parciales, ...vacios];
  if (noCompletos.length) {
    const marcados = new Set((await db.prepare("SELECT task_id FROM cronograma_hechos WHERE tipo = 'entrega' AND task_id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(noCompletos)).all<{ task_id: string }>()).results.map((x) => x.task_id));
    if (marcados.size) cambiados += (await marcarHecho(env, ctx, { ...base, ids: [...marcados], hecho: false }, opts)).cambiados;
  }
  if (parciales.length && orden.includes(PARCIAL)) {
    const actuales = await filasDe(db, parciales);
    await deAVarios(actuales, async (f) => {
      if (f.estado === PARCIAL || CERRADOS.includes(f.estado)) return;
      await editarProduccion(env, c2, f.task_id, 'estado', PARCIAL, { libre: true, sinRefrescar: true });
      cambiados++; pdvs.push(f.pdv_task); estado = PARCIAL;
    });
  }
  if (opts.enFondo) opts.enFondo(refrescar(env, c2, pdvs)); else await refrescar(env, c2, pdvs);
  // La fecha del artículo en ClickUp sigue a la última entrega que falta.
  const pedidos = [...new Set(filas.map((f) => pedidoDe.get(f.pdv_task)).filter((x): x is number => !!x))];
  const mover = fechaEnClickup(env, { ...ctx, user: ctx.user }, pedidos).catch((e) => { console.error('cronograma: fecha por lugar', (e as Error).message); return 0; });
  if (opts.enFondo) opts.enFondo(mover); else await mover;
  // Salió una parte y falta otra: el comercial y su back office se enteran (el chofer lo marca a su nombre).
  if (hecho) await avisarPartesHechas(env, c2, pedidos, dirs);
  return { cambiados, estado, marcados: filas.map((f) => f.task_id) };
}

// ---------- Avisos de una entrega en partes ----------
// Rodrigo aprobó (10/12/2026) que el comercial del pedido y su back office se enteren de cada entrega cuando el pedido sale
// en partes: cuando Logística divide la entrega (qué sale y qué pasa a otro día, y por qué) y cada vez que sale una parte
// y todavía falta otra (qué salió y qué falta). Cuando sale la última, el aviso es el de siempre («Entrega completada»).
// Va como notificación en el Hub (kind `entrega_parte`) y por mail (avisos.ts: desde el 15/12/2026 a todos, aunque no
// tengan prendido «Avisos por mail»), con qué sale o salió, qué falta y cuándo va el resto.
const DIAS_CORTOS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const diaCortoAviso = (d: string) => `${DIAS_CORTOS[new Date(`${d}T12:00:00Z`).getUTCDay()]} ${diaMes(d)}`;
interface EntregaDelPedido { id: number; nombre: string; fecha: string | null; hecho_at: string | null; items: string; productos: Array<{ nombre: string; cantidad: number }> }
// Las entregas del pedido que no retira el cliente, cada una con cómo se llama («la entrega 1 de 2», el lugar o la
// dirección) y lo que lleva («30 Mochila, 20 Gorra»).
async function entregasDelPedido(db: D1Database, recordId: number): Promise<EntregaDelPedido[]> {
  const [ds, productos] = await Promise.all([direccionesDePedidos(db, [recordId]), productosDelPedido(db, recordId)]);
  const envio = (ds.get(recordId) ?? []).filter((d) => !d.retira);
  const nombreDe = new Map(productos.map((p) => [p.clave, p.nombre]));
  const mismo = (a: DireccionPedido, b: DireccionPedido) => a.direccion.toLowerCase() === b.direccion.toLowerCase() && (a.detalle ?? '') === (b.detalle ?? '');
  return envio.map((d) => {
    const juntas = envio.filter((x) => mismo(x, d)).sort((a, b) => (a.fecha ?? '').localeCompare(b.fecha ?? '') || a.id - b.id);
    const nombre = juntas.length > 1 ? `la entrega ${juntas.indexOf(d) + 1} de ${juntas.length}${d.nombre ? ` (${d.nombre})` : ''}` : d.nombre || d.direccion;
    const lleva = [...d.cantidades].filter(([, q]) => q > 0).map(([k, q]) => ({ nombre: nombreArticulo(nombreDe.get(k) ?? k), cantidad: q }));
    return { id: d.id, nombre, fecha: d.fecha, hecho_at: d.hecho_at, items: lleva.map((x) => `${cantTexto(x.cantidad)} ${x.nombre}`).join(', '), productos: lleva };
  });
}
// `datos`: lo mismo por partes para el mail (avisos.ts, mailEntregas): «dividida» con las dos partes y el motivo, o «salio»
// con lo que salió y lo que falta, cada cosa con su día.
type ParteAviso = { nombre: string; items: string; fecha: string | null; productos?: Array<{ nombre: string; cantidad: number }> };
type DatosParte = { tipo: 'dividida'; partes: ParteAviso[]; motivo: string } | { tipo: 'salio'; salieron: ParteAviso[]; faltan: ParteAviso[] };
async function avisarEntregaParte(env: Env, ctx: Ctx, recordId: number, detalle: string, datos: DatosParte) {
  const db = env.DB;
  const { todos } = await comercialesYBackoffice(db, recordId);
  // A quien lo hizo no se le avisa lo que hizo (lo que marca el chofer sí: no es un usuario).
  const para = todos.filter((u) => u !== Number(ctx.user.id) || !!ctx.actor);
  if (!para.length) return 0;
  const pdv = await db.prepare('SELECT npdv, cliente FROM produccion WHERE es_pdv = 1 AND record_id = ? ORDER BY npdv LIMIT 1').bind(recordId).first<{ npdv: string | null; cliente: string | null }>();
  const texto = `${detalle}${pdv?.npdv ? ` · PDV ${pdv.npdv}` : ''}`.slice(0, 300);
  const json = JSON.stringify({ ...datos, npdv: pdv?.npdv ?? null, cliente: pdv?.cliente ?? null });
  const by = ctx.actor ? ctx.actor.userId : ctx.user.id;
  await db.batch(para.map((u) => db.prepare("INSERT INTO avisos (user_id, kind, record_id, by_user, detalle, datos) VALUES (?, 'entrega_parte', ?, ?, ?, ?)").bind(u, recordId, by ?? null, texto, json)));
  return para.length;
}
// Salió una parte y todavía falta otra: qué salió y qué falta (con su día).
async function avisarPartesHechas(env: Env, ctx: Ctx, recordIds: number[], hechas: number[]) {
  for (const id of new Set(recordIds)) {
    try {
      const es = await entregasDelPedido(env.DB, id);
      const salieron = es.filter((e) => hechas.includes(e.id) && e.hecho_at);
      const faltan = es.filter((e) => !e.hecho_at);
      if (!salieron.length || !faltan.length) continue;
      const que = salieron.map((e) => `Salió ${e.nombre}${e.items ? `: ${e.items}` : ''}`).join(' · ');
      const falta = faltan.map((e) => `${e.items || e.nombre}${e.fecha ? ` (${diaCortoAviso(e.fecha)})` : ''}`).join(' · ');
      const parte = (e: EntregaDelPedido): ParteAviso => ({ nombre: e.nombre, items: e.items, fecha: e.fecha, productos: e.productos });
      await avisarEntregaParte(env, ctx, id, `${que}. Falta: ${falta}`, { tipo: 'salio', salieron: salieron.map(parte), faltan: faltan.map(parte) });
    } catch (e) { console.error('cronograma: aviso de entrega en partes', id, (e as Error).message); }
  }
}

// ---------- Dividir una entrega ----------
// Pedido de Logística (Rodrigo, 10/12/2026): un pedido de varios productos a veces sale en varias entregas al mismo lugar
// (falta un producto del proveedor, el cliente no tiene lugar para todo junto…). Desde la tarjeta de la entrega se elige
// cuánto de cada artículo pasa a otro día: eso queda como otra entrega del pedido, con la misma dirección (una fila más
// de entrega_direcciones con `dividida_de`), su día, su «hecho», su parada (y con ella el chofer de ese día) y lo que lleva
// de cada producto. Lo que queda sigue en el día que tenía. Es lo mismo que un pedido que va a varios lugares
// (repartirEntregas, hechoPorLugar): el artículo pasa a «parcial entregado» mientras falte alguna entrega y el pedido a
// «Entregado parcial»; la fecha del artículo es la de la última entrega que falta y la «Fecha real de entrega» del
// pedido se actualiza (con su aviso al comercial).
//
// `ids`: los artículos de la tarjeta (todos de un pedido). `dir`: la entrega que se divide, si el pedido ya tiene varias.
// `desde`: el día de la tarjeta. `fecha`: el día al que pasa lo que se separa. `cantidades`: [{id (artículo), cantidad}],
// cuánto de cada artículo pasa a ese día (el resto queda).
export interface DividirInput { ids?: unknown; dir?: unknown; desde?: unknown; fecha?: unknown; motivo?: unknown; cantidades?: unknown }
const ANULADOS_ART = ['anulado', 'anulada', 'cancelado'];
export async function dividirEntrega(env: Env, ctx: Ctx, b: DividirInput) {
  exigir(ctx);
  const db = env.DB;
  if (!esDia(b.desde)) throw new HttpError(400, 'Falta el día de la entrega que se divide (AAAA-MM-DD).');
  if (!esDia(b.fecha)) throw new HttpError(400, 'Falta el día al que pasa la otra parte (AAAA-MM-DD).');
  const desde = b.desde, fecha = b.fecha;
  if (fecha === desde) throw new HttpError(400, 'La otra parte tiene que ir otro día.');
  const motivo = String(b.motivo ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
  if (motivo.length < 3) throw new HttpError(400, 'Falta el motivo: por qué se divide la entrega.');
  const filas = await filasDe(db, b.ids);
  const pedidos = await pedidosDeTareas(db, filas.map((f) => f.task_id));
  if (pedidos.length !== 1) throw new HttpError(400, pedidos.length ? 'Se divide la entrega de un pedido por vez.' : 'Esa entrega no tiene pedido en el Hub.');
  const recordId = pedidos[0];
  // Cuánto de cada artículo pasa al otro día (solo los de la tarjeta).
  const pasan = new Map<string, number>();
  for (const c of Array.isArray(b.cantidades) ? b.cantidades as Array<{ id?: unknown; cantidad?: unknown }> : []) {
    const id = String(c?.id ?? ''), q = Math.round(Number(c?.cantidad) * 1000) / 1000;
    if (!filas.some((f) => f.task_id === id)) throw new HttpError(400, 'Ese artículo no está en la entrega.');
    if (!Number.isFinite(q) || q < 0) throw new HttpError(400, 'Las cantidades tienen que ser números positivos.');
    if (q > 0) pasan.set(id, (pasan.get(id) ?? 0) + q);
  }
  if (!pasan.size) throw new HttpError(400, 'Elegí cuánto de cada producto pasa al otro día.');
  // Lo que ya se entregó no se divide.
  const hechos = (await db.prepare("SELECT task_id FROM cronograma_hechos WHERE tipo = 'entrega' AND task_id IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify([...pasan.keys()])).all<{ task_id: string }>()).results;
  const yaEntregados = filas.filter((f) => pasan.has(f.task_id) && (f.estado === 'entregados' || hechos.some((h) => h.task_id === f.task_id)));
  if (yaEntregados.length) throw new HttpError(409, `«${nombreArticulo(yaEntregados[0].nombre)}» ya está entregado: no se puede dividir.`);

  // Las entregas del pedido (las direcciones de la tarjeta «Entrega»): la que se divide es la elegida o, si hay una sola
  // (o ninguna cargada todavía), esa.
  type Fila = { id: number; position: number; direccion: string; detalle: string | null; observaciones: string | null; place_id: string | null; lat: number | null; lng: number | null;
    precisa: number; localidad: string | null; provincia: string | null; codigo_postal: string | null; retira: string | null; nombre: string | null; obs_user_id: number | null; obs_at: string | null;
    contacto: string | null; horario: string | null; fecha: string | null; hecho_at: string | null };
  const [dirsRes, cantsRes] = await db.batch([
    db.prepare('SELECT * FROM entrega_direcciones WHERE record_id = ? ORDER BY position, id').bind(recordId),
    db.prepare('SELECT c.direccion_id, c.clave, c.cantidad FROM entrega_cantidades c JOIN entrega_direcciones d ON d.id = c.direccion_id WHERE d.record_id = ?').bind(recordId),
  ]);
  const todas = dirsRes.results as unknown as Fila[];
  const cants = cantsRes.results as Array<{ direccion_id: number; clave: string; cantidad: number }>;
  const envio = todas.filter((d) => !d.retira);
  let origen: Fila | null = null;
  const dir = Number(b.dir) || 0;
  if (dir) {
    origen = envio.find((d) => d.id === dir) ?? null;
    if (!origen) throw new HttpError(404, 'Esa entrega ya no está en el pedido.');
  } else if (envio.length > 1) throw new HttpError(400, 'El pedido tiene varias entregas: elegí cuál se divide.');
  else if (envio.length === 1) origen = envio[0];
  else if (todas.length) throw new HttpError(409, 'Esta entrega la retira el cliente en Formas: dividila desde la tarjeta «Entrega» del pedido.');
  if (origen?.hecho_at) throw new HttpError(409, 'Esa entrega ya se hizo: no se puede dividir.');

  // Qué producto del pedido es cada artículo. Si alguno no está atado a su renglón, no se sabría a qué entrega va (iría
  // entero a todas): se ata antes desde la ficha del pedido.
  const [productos, claves] = await Promise.all([productosDelPedido(db, recordId), clavesDeTareas(db, [recordId])]);
  const arts = (await db.prepare(`SELECT a.task_id, a.nombre, a.estado FROM produccion a JOIN produccion p ON p.task_id = a.pdv_task AND p.es_pdv = 1
    WHERE p.record_id = ? AND a.es_pdv = 0 AND ${SIN_PIEZAS_SQL('a')}`).bind(recordId).all<{ task_id: string; nombre: string; estado: string }>()).results.filter((a) => !ANULADOS_ART.includes(a.estado));
  const sinRenglon = arts.find((a) => !claves.get(a.task_id) || !productos.some((p) => p.clave === claves.get(a.task_id)));
  if (sinRenglon) throw new HttpError(409, `«${nombreArticulo(sinRenglon.nombre)}» no está atado a su renglón del pedido, así que no se sabe a qué entrega va. Atalo en la ficha del pedido (Productos) y volvé a dividir.`);

  // Cuánto de cada producto lleva la entrega que se divide: con una sola entrega, todo el pedido; con varias, su reparto.
  const repartido = (clave: string) => cants.some((c) => c.clave === clave && c.cantidad > 0);
  const base = (clave: string, total: number | null) => {
    if (todas.length <= 1) return total;
    if (!repartido(clave)) return null;
    return cants.find((c) => c.direccion_id === origen!.id && c.clave === clave)?.cantidad ?? 0;
  };
  const movidas = new Map<string, number>();
  for (const [taskId, q] of pasan) { const k = claves.get(taskId)!; movidas.set(k, (movidas.get(k) ?? 0) + q); }
  const quedan: Array<{ clave: string; cantidad: number }> = [], van: Array<{ clave: string; cantidad: number }> = [];
  for (const p of productos) {
    const hay = base(p.clave, p.total);
    const q = movidas.get(p.clave) ?? 0;
    if (hay == null) {
      if (q > 0 || todas.length <= 1) throw new HttpError(409, `De «${p.nombre}» no se sabe cuánto lleva esta entrega${p.total == null ? ' (el pedido no dice la cantidad)' : ''}: cargá el reparto en la tarjeta «Entrega» del pedido.`);
      continue;
    }
    if (q > hay + 1e-9) throw new HttpError(400, `De «${p.nombre}» esta entrega lleva ${cantTexto(hay)}: no pueden pasar ${cantTexto(q)}.`, { clave: p.clave });
    if (hay - q > 1e-9) quedan.push({ clave: p.clave, cantidad: Math.round((hay - q) * 1000) / 1000 });
    if (q > 0) van.push({ clave: p.clave, cantidad: q });
  }
  if (!quedan.length) throw new HttpError(400, 'Pasaría todo al otro día: para eso usá «Pasar a otro día».');

  // La dirección de la entrega que se divide. Si el pedido todavía no tenía ninguna cargada, la que usa la ruta: la escrita
  // en el pedido, la de Finnegans o la de la empresa.
  const ts = now();
  const stmts: D1PreparedStatement[] = [];
  const max = (await db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM entrega_direcciones').first<{ m: number }>())!.m;
  let origenId: number;
  let datos: Omit<Fila, 'id' | 'position' | 'fecha' | 'hecho_at'>;
  if (origen) {
    origenId = origen.id;
    datos = origen;
  } else {
    const direccion = await direccionActual(db, recordId);
    if (!direccion) throw new HttpError(409, 'El pedido no tiene dirección de entrega: cargala en la tarjeta «Entrega» del pedido y volvé a dividir.');
    origenId = max + 1;
    datos = { direccion, detalle: null, observaciones: null, place_id: null, lat: null, lng: null, precisa: 0, localidad: null, provincia: null, codigo_postal: null, retira: null, nombre: null, obs_user_id: null, obs_at: null, contacto: null, horario: null };
    stmts.push(db.prepare(`INSERT INTO entrega_direcciones (id, record_id, position, direccion, precisa, user_id, updated_at, fecha) VALUES (?, ?, 0, ?, 0, ?, ?, ?)`)
      .bind(origenId, recordId, direccion, ctx.user.id, ts, desde));
  }
  const nuevaId = Math.max(max, origenId) + 1;
  const posicion = Math.max(-1, ...todas.map((d) => d.position)) + 1;
  // Las entregas sin día propio quedan en el que tenían (el de la tarjeta): así la nueva no arrastra a las demás.
  stmts.push(db.prepare('UPDATE entrega_direcciones SET fecha = ? WHERE record_id = ? AND fecha IS NULL AND retira IS NULL').bind(desde, recordId));
  stmts.push(db.prepare(`INSERT INTO entrega_direcciones (id, record_id, position, direccion, detalle, observaciones, place_id, lat, lng, precisa, localidad, provincia, codigo_postal, retira,
      user_id, updated_at, nombre, obs_user_id, obs_at, fecha, dividida_de, motivo, dividida_por, dividida_at, contacto, horario)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(nuevaId, recordId, posicion, datos.direccion, datos.detalle, datos.observaciones, datos.place_id,
    datos.lat, datos.lng, datos.precisa, datos.localidad, datos.provincia, datos.codigo_postal, ctx.user.id, ts, datos.nombre, datos.obs_user_id, datos.obs_at, fecha,
    origenId, motivo, ctx.user.id, ts, datos.contacto, datos.horario));
  // Lo que lleva cada una: la que se divide, lo que queda; la nueva, lo que pasa. Las demás entregas del pedido no cambian.
  stmts.push(db.prepare('DELETE FROM entrega_cantidades WHERE direccion_id = ?').bind(origenId));
  for (const c of quedan) stmts.push(db.prepare('INSERT INTO entrega_cantidades (direccion_id, clave, cantidad) VALUES (?, ?, ?)').bind(origenId, c.clave, c.cantidad));
  for (const c of van) stmts.push(db.prepare('INSERT INTO entrega_cantidades (direccion_id, clave, cantidad) VALUES (?, ?, ?)').bind(nuevaId, c.clave, c.cantidad));
  await db.batch(stmts);
  // La fecha de cada artículo (ClickUp o el Hub) sigue a la última entrega que le falta; y la «Fecha real de entrega» del
  // pedido, con su historial y el aviso al comercial (entregaReal.ts). Si ClickUp no la acepta, la entrega vuelve a como
  // estaba (no queda dividida a medias).
  try {
    await fechaEnClickup(env, ctx, [recordId]);
  } catch (e) {
    await db.batch([
      db.prepare('DELETE FROM entrega_cantidades WHERE direccion_id IN (?, ?)').bind(nuevaId, origenId),
      db.prepare('DELETE FROM entrega_direcciones WHERE id = ?').bind(nuevaId),
      ...(origen ? cants.filter((c) => c.direccion_id === origenId).map((c) => db.prepare('INSERT INTO entrega_cantidades (direccion_id, clave, cantidad) VALUES (?, ?, ?)').bind(c.direccion_id, c.clave, c.cantidad))
        : [db.prepare('DELETE FROM entrega_direcciones WHERE id = ?').bind(origenId)]),
      ...todas.map((d) => db.prepare('UPDATE entrega_direcciones SET fecha = ? WHERE id = ?').bind(d.fecha, d.id)),
    ]);
    throw e;
  }
  const entregaReal = await actualizarEntregaReal(env, ctx, [recordId], 'al dividir la entrega en el Cronograma', { avisar: false });
  // Al comercial y su back office: qué sale ese día, qué pasa al otro y por qué (y con eso, la fecha real nueva).
  try {
    const es = await entregasDelPedido(db, recordId);
    const sale = es.find((e) => e.id === origenId), pasa = es.find((e) => e.id === nuevaId);
    await avisarEntregaParte(env, ctx, recordId, `Se divide en dos entregas: ${sale?.items ?? ''} el ${diaCortoAviso(desde)} y ${pasa?.items ?? ''} el ${diaCortoAviso(fecha)} · ${motivo}`,
      { tipo: 'dividida', motivo, partes: [{ nombre: sale?.nombre ?? '', items: sale?.items ?? '', fecha: desde, productos: sale?.productos }, { nombre: pasa?.nombre ?? '', items: pasa?.items ?? '', fecha, productos: pasa?.productos }] });
  } catch (e) { console.error('cronograma: aviso al dividir', recordId, (e as Error).message); }
  return { record_id: recordId, dividida: origenId, nueva: nuevaId, fecha, quedan, pasan: van, entrega_real: entregaReal };
}

// La dirección a la que va hoy la entrega de un pedido que no tiene ninguna cargada en la tarjeta «Entrega»: la escrita en
// el pedido, la del pedido de venta de Finnegans o la de la ficha de su empresa (como la ruta del día, sin buscar afuera).
async function direccionActual(db: D1Database, recordId: number) {
  const r = await db.prepare(`SELECT json_extract(r.props, '$.direccion_entrega') AS manual, json_extract(r.props, '$.direccion_entrega_finnegans') AS fin_prop,
      (SELECT COALESCE(direccion_google, direccion) FROM direcciones_finnegans WHERE record_id = r.id) AS fin,
      (SELECT TRIM(COALESCE(json_extract(c.props, '$.address'), '') || CASE WHEN json_extract(c.props, '$.city') IS NOT NULL THEN ', ' || json_extract(c.props, '$.city') ELSE '' END)
        FROM associations s JOIN records c ON c.id = CASE WHEN s.from_id = r.id THEN s.to_id ELSE s.from_id END AND c.object_type = 'company' AND c.archived = 0
        WHERE (s.from_id = r.id OR s.to_id = r.id) AND json_extract(c.props, '$.address') IS NOT NULL ORDER BY s.is_primary DESC LIMIT 1) AS empresa
    FROM records r WHERE r.id = ?`).bind(recordId).first<{ manual: string | null; fin_prop: string | null; fin: string | null; empresa: string | null }>();
  return [r?.manual, r?.fin, r?.fin_prop, r?.empresa].map((x) => (typeof x === 'string' ? x.trim() : '')).find((x) => x.length >= 5) ?? null;
}

// Hace `fn` con todos, de a `n` a la vez. Si alguno falla, espera a que terminen los demás (lo hecho queda hecho) y avisa
// el primer error.
async function deAVarios<T>(items: T[], fn: (x: T) => Promise<void>, n = 4) {
  let i = 0, error: unknown = null;
  const uno = async () => { while (i < items.length) { const x = items[i++]; try { await fn(x); } catch (e) { error ??= e; } } };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, uno));
  if (error) throw error;
}

// ---------- Notas y feriados ----------

export async function guardarNota(db: D1Database, ctx: Ctx, id: number | null, b: { fecha?: unknown; texto?: unknown; hecho?: unknown }) {
  exigir(ctx);
  if (id == null) {
    const texto = String(b.texto ?? '').trim();
    if (!esDia(b.fecha) || !texto) throw new HttpError(400, 'La nota necesita el día y el texto.');
    const r = await db.prepare('INSERT INTO cronograma_notas (fecha, texto, user_id) VALUES (?, ?, ?) RETURNING id').bind(b.fecha, texto.slice(0, 500), ctx.user.id).first<{ id: number }>();
    return { id: r!.id };
  }
  const n = await db.prepare('SELECT id FROM cronograma_notas WHERE id = ?').bind(id).first();
  if (!n) throw new HttpError(404, 'Esa nota ya no está.');
  if (b.texto !== undefined) { const t = String(b.texto).trim(); if (!t) throw new HttpError(400, 'La nota no puede quedar vacía.'); await db.prepare('UPDATE cronograma_notas SET texto = ? WHERE id = ?').bind(t.slice(0, 500), id).run(); }
  if (b.fecha !== undefined) { if (!esDia(b.fecha)) throw new HttpError(400, 'La fecha tiene que ser AAAA-MM-DD.'); await db.prepare('UPDATE cronograma_notas SET fecha = ? WHERE id = ?').bind(b.fecha, id).run(); }
  if (b.hecho !== undefined) await db.prepare('UPDATE cronograma_notas SET hecho = ?, hecho_por = ?, hecho_at = ? WHERE id = ?').bind(b.hecho ? 1 : 0, b.hecho ? ctx.user.id : null, b.hecho ? now() : null, id).run();
  return { id };
}
export async function borrarNota(db: D1Database, ctx: Ctx, id: number) {
  exigir(ctx);
  await db.prepare('DELETE FROM cronograma_notas WHERE id = ?').bind(id).run();
  return { ok: true };
}
export async function guardarFeriado(db: D1Database, ctx: Ctx, b: { fecha?: unknown; nombre?: unknown }) {
  exigir(ctx);
  if (!esDia(b.fecha)) throw new HttpError(400, 'Falta el día.');
  const nombre = String(b.nombre ?? '').trim();
  if (nombre) await db.prepare('INSERT OR REPLACE INTO feriados (fecha, nombre) VALUES (?, ?)').bind(b.fecha, nombre.slice(0, 80)).run();
  else await db.prepare('DELETE FROM feriados WHERE fecha = ?').bind(b.fecha).run();
  return { ok: true };
}

// ---------- Direcciones ----------

// Para comparar y para buscar en el mapa: sin la unidad, el piso ni el departamento.
export function limpiarDireccion(s: string) {
  return s.replace(/\s+/g, ' ').replace(/[,;]?\s*\b(unidad|uf|piso|dto\.?|depto\.?|dpto\.?|departamento|of\.?|oficina|local|nave|galp[oó]n)\s*[:.]?\s*[\w°º-]+/gi, '').replace(/\s+,/g, ',').trim().replace(/[,;.\s]+$/, '');
}
export const claveDireccion = (s: string) => norm(limpiarDireccion(s)).replace(/[.,;]/g, ' ').replace(/\b(avenida|avda|av)\b/g, 'av').replace(/\b(general|gral)\b/g, 'gral')
  .replace(/\b(argentina|provincia de|pcia de|pcia|prov)\b/g, ' ').replace(/\s+/g, ' ').trim();

// «9 a 13», «09:00-13:30», «de 8 a 12 hs» → minutos desde las 0:00.
export function horarioDe(s: unknown): [number, number] | null {
  const m = String(s ?? '').match(/(\d{1,2})(?:[:.](\d{2}))?\s*(?:hs?\.?)?\s*(?:a|-|–|hasta)\s*(?:las\s*)?(\d{1,2})(?:[:.](\d{2}))?/i);
  if (!m) return null;
  const d = Number(m[1]) * 60 + Number(m[2] ?? 0), h = Number(m[3]) * 60 + Number(m[4] ?? 0);
  return d < h && h <= 24 * 60 ? [d, h] : null;
}

// La dirección de entrega del pedido de venta de Finnegans. Sin los campos de Formas (USR_…), se toma el
// primero que hable de la entrega (o del domicilio), sea un texto o un objeto con calle, número y localidad.
export function direccionDeFinnegans(p: unknown): string | null {
  if (!p || typeof p !== 'object') return null;
  // El pedido de venta de la API trae USR_DireccionEntrega como un número (no el texto) y USR_ObservacionesEntrega, donde
  // muchas veces escriben la dirección (15/12/2026): con esos dos, la misma regla que el informe (scripts/pedidos-totales.mjs).
  const pv = p as Record<string, unknown>;
  if ('USR_DireccionEntrega' in pv || 'USR_ObservacionesEntrega' in pv) return direccionDeEntrega(pv.USR_DireccionEntrega, pv.USR_ObservacionesEntrega);
  const texto = (v: unknown): string | null => {
    if (typeof v === 'string') return v.trim().length > 4 ? v.trim() : null;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const partes = Object.entries(v as Record<string, unknown>).filter(([k, x]) => typeof x === 'string' && x.trim() && /calle|direcc|domic|numero|altura|localidad|ciudad|partido|provincia|nombre|descrip/i.test(k)).map(([, x]) => String(x).trim());
      return partes.length ? [...new Set(partes)].join(', ') : null;
    }
    return null;
  };
  const entradas = Object.entries(p as Record<string, unknown>);
  for (const re of [/(direcc|domic|lugar).*entrega|entrega.*(direcc|domic|lugar)/i, /^(direccion|domicilio)(entrega)?$/i, /direcc|domic/i]) {
    for (const [k, v] of entradas) { if (re.test(k) && !/factur|fiscal|legal|mail/i.test(k)) { const t = texto(v); if (t) return t; } }
  }
  return null;
}

async function direccionesFinnegans(env: Env, pedidos: Array<{ id: number; pedido: string | null }>, b: Budget, buscar: boolean) {
  const db = env.DB;
  // Si Google Maps ya la ubicó (entregasFin.ts), va como la escribe Google (y su punto ya está en geocodigos), con el piso o
  // depto que traía el texto.
  const filas = (await db.prepare('SELECT record_id, COALESCE(direccion_google, direccion) AS direccion, detalle FROM direcciones_finnegans WHERE record_id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(pedidos.map((p) => p.id))).all<{ record_id: number; direccion: string | null; detalle: string | null }>()).results;
  const ya = new Map(filas.map((r) => [r.record_id, r.direccion]));
  const detalles = new Map(filas.filter((r) => r.detalle).map((r) => [r.record_id, r.detalle!]));
  const faltan = pedidos.filter((p) => p.pedido && !ya.has(p.id)).slice(0, 6);
  if (buscar && faltan.length && env.FINNEGANS_CLIENT_ID) {
    try {
      const token = await finnegansToken(env, b);
      for (const p of faltan) {
        if (!token || b.left() < 3) break;
        const dir = direccionDeFinnegans(await finnegansPedidoVenta(env, token, p.pedido!, b));
        await db.prepare('INSERT OR REPLACE INTO direcciones_finnegans (record_id, direccion, at) VALUES (?, ?, ?)').bind(p.id, dir, now()).run();
        ya.set(p.id, dir);
      }
    } catch (e) { console.error('cronograma: Finnegans', (e as Error).message); }
  }
  return { direcciones: ya, detalles, pendientes: buscar && env.FINNEGANS_CLIENT_ID ? pedidos.filter((p) => p.pedido && !ya.has(p.id)).length : 0 };
}

// Dónde fueron las últimas entregas a cada cliente: la dirección de sus remitos leídos, la más reciente primero.
export async function ultimasEntregas(db: D1Database, clientes: string[]) {
  const out = new Map<string, Array<{ direccion: string; fecha: string | null; record_id: number }>>();
  if (!clientes.length) return out;
  const { results } = await db.prepare(`SELECT p.cliente, rm.record_id, rm.fecha, json_extract(rm.lectura, '$.direccion_entrega') AS direccion
    FROM remitos rm JOIN produccion p ON p.record_id = rm.record_id AND p.es_pdv = 1
    WHERE rm.estado = 'ok' AND p.cliente IN (SELECT value FROM json_each(?)) AND json_extract(rm.lectura, '$.direccion_entrega') IS NOT NULL
    ORDER BY COALESCE(rm.fecha, rm.created_at) DESC LIMIT 400`).bind(JSON.stringify(clientes)).all<{ cliente: string; record_id: number; fecha: string | null; direccion: string }>();
  for (const r of results) {
    if (String(r.direccion).trim().length < 5) continue;
    const l = out.get(r.cliente) ?? [];
    if (l.length < 5) { l.push({ direccion: String(r.direccion).trim(), fecha: r.fecha, record_id: r.record_id }); out.set(r.cliente, l); }
  }
  return out;
}

const ESQUEMA_DIR = {
  type: 'object', additionalProperties: false, required: ['mismo_lugar', 'direccion_sugerida', 'motivo'],
  properties: { mismo_lugar: { type: 'boolean' }, direccion_sugerida: { type: 'string' }, motivo: { type: 'string' } },
};
const INSTRUCCIONES_DIR = `Sos parte del CRM de Formas Publicitarias (Buenos Aires). Te paso la dirección de entrega que figura en un pedido y las direcciones de las últimas entregas reales al mismo cliente (de los remitos firmados).
Decidí si la dirección del pedido es el mismo lugar que el de las últimas entregas. Es el mismo lugar aunque esté escrita distinto (abreviaturas, mayúsculas, con o sin localidad, piso u oficina, errores de tipeo). Es otro lugar si cambia la calle, la altura o la localidad.
- mismo_lugar: true si coincide con el lugar habitual de las últimas entregas (o si no hay un lugar habitual claro: las últimas entregas fueron a lugares distintos entre sí).
- direccion_sugerida: si mismo_lugar es false, la dirección de las últimas entregas, escrita completa y prolija; si es true, cadena vacía.
- motivo: una frase corta en castellano rioplatense para Logística («Las últimas 3 entregas fueron a Av. Libertador 1234, Vicente López»).`;

// Revisa la dirección del pedido contra las últimas entregas. Solo consulta a Claude si a simple vista no son iguales, y
// una vez por combinación (direcciones_revisadas). Devuelve la sugerencia si son lugares distintos y nadie la resolvió.
async function revisarDireccion(env: Env, recordId: number, actual: string, historial: string[], puedeConsultar: () => boolean) {
  const db = env.DB;
  const firma = [claveDireccion(actual), ...historial.map(claveDireccion)].join('|');
  const ya = await db.prepare('SELECT firma, distinta, sugerida, motivo, resuelta FROM direcciones_revisadas WHERE record_id = ?').bind(recordId)
    .first<{ firma: string; distinta: number; sugerida: string | null; motivo: string | null; resuelta: number }>();
  if (ya && ya.firma === firma) return ya.distinta && !ya.resuelta ? { sugerida: ya.sugerida!, motivo: ya.motivo ?? '' } : null;
  const guardar = (distinta: boolean, sugerida: string | null, motivo: string | null) => db.prepare(`INSERT OR REPLACE INTO direcciones_revisadas
    (record_id, firma, distinta, sugerida, motivo, resuelta, at) VALUES (?, ?, ?, ?, ?, 0, ?)`).bind(recordId, firma, distinta ? 1 : 0, sugerida, motivo, now()).run();
  const a = claveDireccion(actual);
  if (!a) return null;
  if (historial.some((h) => claveDireccion(h) === a)) { await guardar(false, null, null); return null; }
  if (!env.ANTHROPIC_API_KEY || !puedeConsultar()) return null;
  try {
    const res = await new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, baseURL: env.ANTHROPIC_BASE_URL || undefined, maxRetries: 1, timeout: 25_000 }).beta.messages.create({
      model: MODELO, max_tokens: 2000,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: ESQUEMA_DIR } },
      system: INSTRUCCIONES_DIR,
      messages: [{ role: 'user', content: `Dirección del pedido: ${actual}\n\nÚltimas entregas al cliente (la más reciente primero):\n${historial.map((h, i) => `${i + 1}. ${h}`).join('\n')}` }],
    });
    const r = JSON.parse(res.content.map((x) => (x.type === 'text' ? x.text : '')).join('').trim()) as { mismo_lugar: boolean; direccion_sugerida: string; motivo: string };
    const distinta = r.mismo_lugar === false && String(r.direccion_sugerida ?? '').trim().length > 4;
    await guardar(distinta, distinta ? r.direccion_sugerida.trim().slice(0, 200) : null, distinta ? String(r.motivo ?? '').trim().slice(0, 300) : null);
    return distinta ? { sugerida: r.direccion_sugerida.trim().slice(0, 200), motivo: String(r.motivo ?? '').trim().slice(0, 300) } : null;
  } catch (e) { console.error('cronograma: revisar dirección', recordId, (e as Error).message); return null; }
}

// Aceptar la sugerencia (queda como dirección de entrega del pedido) o descartarla.
export async function resolverSugerencia(env: Env, ctx: Ctx, recordId: number, aceptar: boolean) {
  exigir(ctx);
  const s = await env.DB.prepare('SELECT sugerida FROM direcciones_revisadas WHERE record_id = ? AND distinta = 1').bind(recordId).first<{ sugerida: string | null }>();
  if (!s) throw new HttpError(404, 'No hay una sugerencia para ese pedido.');
  if (aceptar && s.sugerida) await direccionDesdeRuta(env, ctx, recordId, s.sugerida);
  await env.DB.prepare('UPDATE direcciones_revisadas SET resuelta = 1 WHERE record_id = ?').bind(recordId).run();
  return { ok: true };
}

// Corregir una dirección desde la ruta: la de entrega del pedido, o la de la empresa (proveedor o impresor).
// Con `place_id` (la eligió de las sugerencias de Google Maps, como en Uber): en el pedido queda validada; en la empresa se
// guarda como la escribe Google y su punto queda fijo en el mapa (no se vuelve a buscar).
// `detalle` (piso, depto, puerta, unidad) y `observaciones` (de entrega): en el pedido, de su dirección; en la empresa, de su ficha.
export async function guardarDireccion(env: Env, ctx: Ctx, b: { record_id?: unknown; company_id?: unknown; direccion?: unknown; horario?: unknown; place_id?: unknown; sesion?: unknown;
  detalle?: unknown; observaciones?: unknown }) {
  exigir(ctx);
  let direccion = b.direccion === undefined ? undefined : String(b.direccion ?? '').trim();
  const placeId = typeof b.place_id === 'string' && b.place_id ? b.place_id : null;
  const sesion = typeof b.sesion === 'string' ? b.sesion : undefined;
  const texto = (x: unknown, max: number) => (x === undefined ? undefined : String(x ?? '').trim().slice(0, max) || null);
  const detalle = texto(b.detalle, 200), observaciones = texto(b.observaciones, 500);
  if (b.record_id) {
    if (direccion === undefined && !placeId) throw new HttpError(400, 'Falta la dirección.');
    // La dirección del pedido vive en su tarjeta «Entrega» (direcciones.ts): se cambia por ahí, así queda una sola.
    await direccionDesdeRuta(env, ctx, Number(b.record_id), direccion || null, placeId, sesion, { detalle, observaciones });
  } else if (b.company_id) {
    const cambios: Record<string, unknown> = {};
    if (detalle !== undefined) cambios.direccion_detalle = detalle;
    if (observaciones !== undefined) cambios.observaciones_entrega = observaciones;
    if (placeId) {
      const l = await lugarGoogle(env, placeId, sesion);
      if (!l.direccion) throw new HttpError(400, 'Google Maps no encontró esa dirección.');
      direccion = l.direccion;
      if (l.lat != null && l.lng != null) await env.DB.prepare('INSERT OR REPLACE INTO geocodigos (clave, direccion, lat, lng, ok, manual, at) VALUES (?, ?, ?, ?, 1, 1, ?)')
        .bind(claveDireccion(l.direccion), l.direccion, l.lat, l.lng, now()).run();
      cambios.address = l.direccion; cambios.city = null;
    } else if (direccion !== undefined) {
      // La pantalla muestra «dirección, ciudad»: si lo que se guarda termina con la ciudad de la ficha, la ciudad queda
      // en su campo; si no, la dirección nueva manda entera.
      const e = await env.DB.prepare("SELECT json_extract(props, '$.city') AS city FROM records WHERE id = ?").bind(Number(b.company_id)).first<{ city: string | null }>();
      const ciudad = String(e?.city ?? '').trim();
      if (ciudad && norm(direccion).endsWith(norm(ciudad))) cambios.address = direccion.slice(0, direccion.length - ciudad.length).replace(/[,\s]+$/, '') || null;
      else { cambios.address = direccion || null; cambios.city = null; }
    }
    if (b.horario !== undefined) {
      const h = String(b.horario ?? '').trim();
      if (h && !horarioDe(h)) throw new HttpError(400, 'El horario va como «9 a 13».');
      cambios.horario_recepcion = h || null;
    }
    await updateRecord(env.DB, ctx, 'company', Number(b.company_id), cambios, { strict: false });
  } else throw new HttpError(400, 'Falta de qué pedido o empresa es la dirección.');
  return { ok: true };
}

// ---------- Horas fijadas a mano ----------

const MODOS: ModoHora[] = ['a_las', 'antes', 'desde', 'entre'];
export async function horasDelDia(db: D1Database, desde: string, hasta: string) {
  const { results } = await db.prepare('SELECT fecha, clave, modo, minutos, hasta FROM cronograma_horas WHERE fecha BETWEEN ? AND ?').bind(desde, hasta)
    .all<{ fecha: string; clave: string; modo: ModoHora; minutos: number; hasta: number | null }>();
  return new Map(results.map((h) => [`${h.fecha}|${h.clave}`, { modo: h.modo, min: h.minutos, hasta: h.hasta } as Pactada]));
}
// Fijar (o sacar, sin `modo`) la hora de una parada ese día. El recorrido que la tiene vuelve a ordenarse solo, para
// cumplirla junto con las demás horas fijadas: deja de estar «ordenado a mano».
export async function guardarHora(db: D1Database, ctx: Ctx, b: { fecha?: unknown; clave?: unknown; modo?: unknown; hora?: unknown; hasta?: unknown }) {
  exigir(ctx);
  if (!esDia(b.fecha)) throw new HttpError(400, 'Falta el día.');
  const clave = String(b.clave ?? '');
  if (!/^[a-z]+:.{1,200}$/i.test(clave)) throw new HttpError(400, 'Falta la parada.');
  if (b.modo == null || b.modo === '') {
    await db.prepare('DELETE FROM cronograma_horas WHERE fecha = ? AND clave = ?').bind(b.fecha, clave).run();
  } else {
    if (!MODOS.includes(b.modo as ModoHora)) throw new HttpError(400, 'La hora es «a las», «antes de las», «desde las» o «entre las… y las…».');
    const minutos = (x: unknown) => { const m = String(x ?? '').match(/^(\d{1,2})(?::(\d{2}))?$/); return m && Number(m[1]) <= 23 && Number(m[2] ?? 0) <= 59 ? Number(m[1]) * 60 + Number(m[2] ?? 0) : null; };
    const min = minutos(b.hora);
    if (min == null) throw new HttpError(400, 'La hora va como 12:00.');
    // Un rango («entre las 10 y las 13», pedido de Producción del 19/11/2026): las dos horas, la segunda después.
    const hasta = b.modo === 'entre' ? minutos(b.hasta) : null;
    if (b.modo === 'entre' && (hasta == null || hasta <= min)) throw new HttpError(400, 'El rango va de una hora a otra más tarde, por ejemplo de 10:00 a 13:00.');
    await db.prepare('INSERT OR REPLACE INTO cronograma_horas (fecha, clave, modo, minutos, hasta, user_id, at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(b.fecha, clave, b.modo, min, hasta, ctx.user.id, now()).run();
  }
  // El recorrido que tiene esa parada (o, si no está en ninguno, el primero, que es donde cae) se ordena solo otra vez.
  const r = await db.prepare(`UPDATE cronograma_rutas SET a_mano = 0, updated_by = ?, updated_at = ? WHERE fecha = ? AND EXISTS (SELECT 1 FROM json_each(orden) WHERE value = ?)`)
    .bind(ctx.user.id, now(), b.fecha, clave).run();
  if (!r.meta.changes) await db.prepare('UPDATE cronograma_rutas SET a_mano = 0 WHERE fecha = ? AND n = (SELECT MIN(n) FROM cronograma_rutas WHERE fecha = ?)').bind(b.fecha, b.fecha).run();
  return { ok: true };
}

// Un horario escrito a mano, como viene en los encargos y en la libreta: «9 a 13», «antes de las 14 hs», «después de las
// 15», «luego del mediodía», «a las 12», «por la mañana». En minutos desde las 0:00.
export function ventanaDe(s: unknown): [number, number] | null {
  const r = horarioDe(s);
  if (r) return r;
  const t = norm(String(s ?? ''));
  const hora = (h: string, m?: string) => Number(h) * 60 + Number(m ?? 0);
  let x = t.match(/antes de(?: las?)? (\d{1,2})(?:[:.](\d{2}))?/);
  if (x && Number(x[1]) <= 23) return [0, hora(x[1], x[2])];
  x = t.match(/(?:despues|luego|desde|a partir) de(?:l| las?)? (\d{1,2})(?:[:.](\d{2}))?/);
  if (x && Number(x[1]) <= 23) return [hora(x[1], x[2]), 24 * 60 - 1];
  if (/(despues|luego|pasado) del mediodia|por la tarde|a la tarde/.test(t)) return [13 * 60, 24 * 60 - 1];
  if (/por la manana|a la manana|antes del mediodia/.test(t)) return [0, 12 * 60];
  x = t.match(/(?:^|a las? )(\d{1,2})(?:[:.](\d{2}))?\s*(?:hs?\.?)?\s*$/);
  if (x && Number(x[1]) <= 23) return ventanaPactada({ modo: 'a_las', min: hora(x[1], x[2]) });
  return null;
}

// ---------- El mapa: dónde queda cada dirección ----------

interface Geo { lat: number; lng: number; manual: boolean }
const GEOCODER = (env: Env) => env.GEOCODER_URL ?? 'https://nominatim.openstreetmap.org/search';
// El servicio pide a lo sumo una consulta por segundo: pocas por vez y la pantalla vuelve a pedir lo que falta.
const GEO_POR_VEZ = 4;

export async function ubicar(env: Env, direcciones: string[], buscar: boolean) {
  const db = env.DB;
  const claves = [...new Set(direcciones.map(claveDireccion).filter(Boolean))];
  const out = new Map<string, Geo | null>();
  if (!claves.length) return { geo: out, pendientes: 0 };
  const { results } = await db.prepare('SELECT clave, lat, lng, ok, manual FROM geocodigos WHERE clave IN (SELECT value FROM json_each(?))').bind(JSON.stringify(claves))
    .all<{ clave: string; lat: number | null; lng: number | null; ok: number; manual: number }>();
  for (const r of results) out.set(r.clave, r.ok && r.lat != null && r.lng != null ? { lat: r.lat, lng: r.lng, manual: !!r.manual } : null);
  const faltan = buscar ? claves.filter((k) => !out.has(k)) : [];
  let hechas = 0;
  for (const k of faltan) {
    if (hechas >= GEO_POR_VEZ) break;
    const original = direcciones.find((d) => claveDireccion(d) === k)!;
    if (hechas) await new Promise((r) => setTimeout(r, 1100));
    hechas++;
    let punto: { lat: number; lng: number } | null = null;
    try {
      const url = new URL(GEOCODER(env));
      const q = limpiarDireccion(original);
      url.searchParams.set('q', /argentina/i.test(q) ? q : `${q}, Argentina`);
      url.searchParams.set('format', 'jsonv2'); url.searchParams.set('limit', '1'); url.searchParams.set('countrycodes', 'ar');
      url.searchParams.set('viewbox', '-59.4,-34.1,-57.7,-35.2');   // primero el área metropolitana, sin excluir el resto
      const res = await fetch(url, { headers: { 'user-agent': 'formas-crm/1.0 (cronograma de entregas)', 'accept-language': 'es' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = (await res.json()) as Array<{ lat?: string; lon?: string }>;
      if (j[0]?.lat && j[0]?.lon && Number.isFinite(Number(j[0].lat))) punto = { lat: Number(j[0].lat), lng: Number(j[0].lon) };
    } catch (e) { console.error('cronograma: ubicar', (e as Error).message); continue; }   // falló el servicio: se intenta la próxima
    await db.prepare('INSERT OR REPLACE INTO geocodigos (clave, direccion, lat, lng, ok, manual, at) VALUES (?, ?, ?, ?, ?, 0, ?)')
      .bind(k, original, punto?.lat ?? null, punto?.lng ?? null, punto ? 1 : 0, now()).run();
    out.set(k, punto ? { ...punto, manual: false } : null);
  }
  return { geo: out, pendientes: buscar ? claves.filter((k) => !out.has(k)).length : 0 };
}

// Alguien corrió el punto en el mapa: queda ahí y no se vuelve a buscar.
export async function fijarPunto(db: D1Database, ctx: Ctx, b: { direccion?: unknown; lat?: unknown; lng?: unknown }) {
  exigir(ctx);
  const direccion = String(b.direccion ?? '').trim(), lat = Number(b.lat), lng = Number(b.lng);
  const clave = claveDireccion(direccion);
  if (!clave || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) throw new HttpError(400, 'Falta la dirección o el punto.');
  await db.prepare('INSERT OR REPLACE INTO geocodigos (clave, direccion, lat, lng, ok, manual, at) VALUES (?, ?, ?, ?, 1, 1, ?)').bind(clave, direccion, lat, lng, now()).run();
  return { ok: true };
}

// Sacar la corrección a mano de un punto: la dirección se vuelve a buscar en el mapa la próxima vez que se abra la ruta.
export async function soltarPunto(db: D1Database, ctx: Ctx, direccion: string) {
  exigir(ctx);
  const clave = claveDireccion(String(direccion ?? ''));
  if (!clave) throw new HttpError(400, 'Falta la dirección.');
  await db.prepare('DELETE FROM geocodigos WHERE clave = ?').bind(clave).run();
  return { ok: true };
}

// ---------- La ruta del día ----------

export interface Parada {
  clave: string; nombre: string; direccion: string | null; origen: 'pedido' | 'finnegans' | 'ultima_entrega' | 'empresa' | 'libreta' | 'expreso' | 'encargo' | null;
  lat: number | null; lng: number | null; punto_manual: boolean; horario: [number, number] | null; horario_texto: string | null;
  company_id: number | null; record_id: number | null; movimientos: Movimiento[];
  encargos: EncargoDia[];   // lo que pidió alguien para ese día en ese lugar (Recorridos)
  sugerencia: { record_id: number; sugerida: string; motivo: string } | null;
  visita?: Visita | null;   // lo que marcó el chofer en la app
  recibe?: { contacto: string | null; horario: string | null } | null;   // quién recibe y en qué horario, cargado en la tarjeta «Entrega»
  destino?: string | null;  // si va por expreso: la dirección final, la del cliente (`direccion` es la del expreso)
  expreso?: { nombre: string; guia: string | null; cliente: string } | null;   // no va directo: se lleva a este expreso
  // Una entrega al interior (más lejos que `interior_km` del depósito): no entra en ningún recorrido, va en «Van por
  // expreso» hasta que se elige el expreso (pedido de Rodrigo del 21/12/2026). `km`: en línea recta del depósito más cercano.
  interior?: { km: number } | null;
  // El expreso que conviene para una entrega al interior: el último que se usó con esa empresa o uno de la agenda que
  // lleva a esa ciudad (proponerExpresos). Es solo una propuesta: se elige con un toque.
  // `sin_probar`: todavía no se usó nunca (lugares.sin_probar). Con uno conocido propuesto, el mejor sin probar va aparte.
  expreso_propuesto?: ExpresoPropuesto | null;
  expreso_sin_probar?: ExpresoPropuesto | null;
  lleva_chofer?: boolean;   // es al interior, pero alguien dijo «Lo lleva el chofer»: va en el recorrido como siempre
  lugar?: LugarInfo | null; // lo que dice la libreta de direcciones de ese lugar
  pactada?: (Pactada & { texto: string }) | null;   // la hora fijada a mano en la ruta del día; `horario` ya es esa ventana
  fotos?: number;           // las fotos del remito que mandó el chofer de esta parada ese día (obligatoria en todas)
  remito?: number | null;   // el número del remito de traslado del egreso, si ya se imprimió (se numera la primera vez)
  estricto?: boolean;
  espera_hasta?: number | null;   // con una hora fijada «a las 12:00», se espera hasta esa hora (ruta.ts)
  detalle?: string | null;         // piso, depto, puerta, unidad (de la dirección del pedido o de la ficha de la empresa)
  observaciones?: string | null;   // la anotación de ese lugar (de esa dirección del pedido): lo que tiene que saber el chofer al llegar
  observaciones_por?: string | null;   // quién la escribió
  sitio?: string | null;           // en un pedido que va a varias direcciones, cómo se llama este lugar («Central», «Sucursal Santa Fe»)
  repartida?: boolean;             // sus cantidades son las de esta dirección (el reparto del pedido), no las del pedido entero
  // Una parada que es solo de encargos y que puede ser el mismo lugar que otra de ese día (la misma empresa o el mismo
  // nombre, con otra dirección): se ofrece «Juntar» (`parecidas`).
  juntar?: SitioJuntar[];
}
export interface SitioJuntar { clave: string; nombre: string; direccion: string | null }
export interface LugarInfo { nombre: string; horario: string | null; telefono: string | null; contacto: string | null; observaciones: string | null; coordinacion: string | null }
export interface Visita { resultado: 'hecho' | 'no_se_pudo' | 'salteada'; motivo: string | null; nota: string | null; chofer: string | null; at: string }
// `a_mano`: alguien ordenó sus paradas en la Ruta del día. Si no, se ordena solo por el recorrido más corto.
// `fin`: dónde termina (pedido de Rodrigo del 13/11/2026): 'igual' (vuelve a donde salió), el id de un depósito, 'ultima'
// (en la última parada, sin volver) u 'otro' (`fin_otro`).
export type LugarRuta = { nombre: string; direccion: string; lat: number | null; lng: number | null };
export interface RutaGuardada { n: number; chofer: string | null; base: string; salida: number; orden: string[]; base_otro?: LugarRuta | null; a_mano?: boolean; fin?: string; fin_otro?: LugarRuta | null }
export type BaseGeo = Base & { lat: number | null; lng: number | null };
const puntoDe = (p: { lat: number | null; lng: number | null } | null | undefined): Punto | null => (p && p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng } : null);
// De dónde sale un recorrido: un depósito de Formas o el otro lugar que se eligió.
export const lugarSalida = (r: RutaGuardada, bases: BaseGeo[]): LugarRuta => (r.base === 'otro' && r.base_otro ? r.base_otro : bases.find((b) => b.id === r.base) ?? bases[0]);
const salidaDe = (r: RutaGuardada, bases: BaseGeo[]) => puntoDe(lugarSalida(r, bases));
// Dónde termina: el lugar (null si termina en la última parada), y en el mapa.
export const lugarFin = (r: RutaGuardada, bases: BaseGeo[]): LugarRuta | null =>
  r.fin === 'ultima' ? null : r.fin === 'otro' && r.fin_otro ? r.fin_otro : bases.find((b) => b.id === r.fin) ?? lugarSalida(r, bases);
const destinoDe = (r: RutaGuardada, bases: BaseGeo[]): Destino => { const l = lugarFin(r, bases); return l ? puntoDe(l) : 'ultima'; };

// `movs`: en vez de lo de ese día, las paradas de esos movimientos (los rótulos de un PDV, rotulos.ts), sin los encargos.
export async function rutaDelDia(env: Env, user: User, fecha: string, opts: { buscar?: boolean; movs?: Movimiento[] } = {}) {
  const buscar = !!opts.buscar;
  if (!esDia(fecha)) throw new HttpError(400, 'Falta el día (AAAA-MM-DD).');
  const db = env.DB;
  const b = Budget.of(env);
  const cfg = await cronogramaConfig(db);
  const movs = opts.movs ?? (await movimientos(db, fecha, fecha)).movs;
  const llegan = movs.filter((m) => llega(m.tipo));
  const viajes = movs.filter((m) => !llega(m.tipo));

  // Las empresas (proveedores, impresores y clientes de los pedidos) con su dirección y su horario.
  const pedidosIds = [...new Set(viajes.filter((m) => m.tipo === 'entrega' && m.record_id).map((m) => m.record_id!))];
  const pedidos = pedidosIds.length ? (await db.prepare(`SELECT r.id, json_extract(r.props, '$.direccion_entrega') AS manual, json_extract(r.props, '$.pedido_finnegans') AS pedido,
      (SELECT c.id FROM associations s JOIN records c ON c.id = CASE WHEN s.from_id = r.id THEN s.to_id ELSE s.from_id END AND c.object_type = 'company' AND c.archived = 0
        WHERE s.from_id = r.id OR s.to_id = r.id ORDER BY s.is_primary DESC LIMIT 1) AS company_id
    FROM records r WHERE r.id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(pedidosIds))
    .all<{ id: number; manual: string | null; pedido: string | null; company_id: number | null }>()).results : [];
  const pedidoDe = new Map(pedidos.map((p) => [p.id, p]));
  const empresasIds = [...new Set([...viajes.map((m) => m.company_id), ...pedidos.map((p) => p.company_id)].filter((x): x is number => !!x))];
  const empresas = new Map(empresasIds.length ? (await db.prepare(`SELECT id, name, json_extract(props, '$.address') AS address, json_extract(props, '$.city') AS city,
      json_extract(props, '$.horario_recepcion') AS horario,
      json_extract(props, '$.direccion_detalle') AS detalle, json_extract(props, '$.observaciones_entrega') AS observaciones FROM records WHERE id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(empresasIds))
    .all<{ id: number; name: string; address: string | null; city: string | null; horario: string | null; detalle: string | null; observaciones: string | null }>()).results.map((e) => [e.id, e]) : []);
  const dirEmpresa = (id: number | null) => { const e = id ? empresas.get(id) : null; return e?.address ? [e.address, e.city].filter(Boolean).join(', ') : null; };

  // Las direcciones cargadas en la tarjeta «Entrega» de cada pedido (direcciones.ts): con varias, una parada por dirección.
  const cargadas = await direccionesDePedidos(db, pedidosIds);
  const fin = await direccionesFinnegans(env, pedidos.filter((p) => !p.manual && !cargadas.has(p.id)), b, buscar);
  const historial = await ultimasEntregas(db, [...new Set(viajes.filter((m) => m.tipo === 'entrega' && m.cliente).map((m) => m.cliente!))]);
  let consultas = 0;
  const puedeConsultar = () => buscar && consultas++ < 3;
  const revisadas = new Map<number, Parada['sugerencia']>();   // una vez por pedido, no por artículo

  await actualizarLugares(env, buscar);
  const libreta = await lugaresPara(db, [...new Set(viajes.map((m) => (m.tipo === 'entrega' ? m.cliente : m.lugar)).filter((x): x is string => !!x))]);

  const paradas = new Map<string, Parada>();
  const puntoGoogle = new Map<string, { lat: number; lng: number }>();
  // Las entregas que retira el cliente en Formas (tarjeta «Entrega» del pedido): no son paradas del chofer, van aparte.
  // `parcial`: el pedido además tiene direcciones a donde se envía (esas sí son paradas).
  const retiran: Array<Movimiento & { retira_en: string; parcial: boolean }> = [];
  for (const m of viajes) {
    let direccion: string | null = null, origen: Parada['origen'] = null, nombre = m.lugar ?? 'Sin proveedor', companyId = m.company_id, recordId: number | null = null;
    let sugerencia: Parada['sugerencia'] = null;
    // Un pedido que va a varias direcciones: una parada por cada una (con el mismo movimiento).
    let otras: string[] = [];
    // El piso, depto, puerta o unidad y las observaciones de entrega de cada dirección (en el orden de `[direccion, ...otras]`).
    let extras: Array<Pick<DireccionPedido, 'detalle' | 'observaciones'> & Partial<DireccionPedido>> = [];
    if (m.tipo === 'entrega') {
      const p = m.record_id ? pedidoDe.get(m.record_id) : undefined;
      nombre = m.cliente ?? `PDV ${m.npdv ?? ''}`; companyId = p?.company_id ?? null; recordId = m.record_id;
      const previas = (m.cliente ? historial.get(m.cliente) ?? [] : []).filter((h) => h.record_id !== m.record_id);
      const deFinnegans = p ? fin.direcciones.get(p.id) ?? null : null;
      const todas = p ? cargadas.get(p.id) ?? [] : [];
      const retiros = todas.filter((d) => d.retira);
      const enTarjeta = todas.filter((d) => !d.retira);
      if (retiros.length) {
        const donde = [...new Set(retiros.map((d) => cfg.bases.find((x) => x.id === d.retira)?.nombre ?? d.direccion))].join(' y ');
        // Una vez por artículo (con varios lugares, la entrega viene abierta en una por lugar).
        if (!retiran.some((x) => x.task_id === m.task_id && x.tipo === m.tipo)) retiran.push({ ...m, retira_en: donde, parcial: enTarjeta.length > 0 });
        // Solo lo retira el cliente: no hay viaje (ni hay que buscarle otra dirección).
        if (!enTarjeta.length) continue;
      }
      for (const d of enTarjeta) if (d.validada && d.lat != null && d.lng != null) puntoGoogle.set(claveDireccion(d.direccion), { lat: d.lat, lng: d.lng });
      if (enTarjeta.length) { direccion = enTarjeta[0].direccion; origen = 'pedido'; otras = enTarjeta.slice(1).map((d) => d.direccion); extras = enTarjeta; }
      else if (p?.manual) { direccion = p.manual; origen = 'pedido'; }
      else if (deFinnegans) {
        direccion = deFinnegans; origen = 'finnegans';
        if (fin.detalles.get(p!.id)) extras = [{ detalle: fin.detalles.get(p!.id)!, observaciones: null }];
        if (previas.length && m.record_id) {
          if (!revisadas.has(m.record_id)) {
            const s = await revisarDireccion(env, m.record_id, deFinnegans, previas.slice(0, 3).map((h) => h.direccion), puedeConsultar);
            revisadas.set(m.record_id, s ? { record_id: m.record_id, ...s } : null);
          }
          sugerencia = revisadas.get(m.record_id) ?? null;
        }
      } else if (previas.length) { direccion = previas[0].direccion; origen = 'ultima_entrega'; }
      else if (dirEmpresa(companyId)) { direccion = dirEmpresa(companyId); origen = 'empresa'; }
    } else if (dirEmpresa(companyId)) { direccion = dirEmpresa(companyId); origen = 'empresa'; }
    if (origen === 'empresa' && companyId) { const e = empresas.get(companyId); extras = [{ detalle: e?.detalle ?? null, observaciones: e?.observaciones ?? null }]; }
    // Sin dirección: la de la libreta, si ese nombre tiene un solo lugar (o todos sus lugares son la misma dirección).
    let delLugar: Lugar | null = null;
    if (!direccion) { delLugar = unicoLugar(libreta.get(nombre)?.exactos ?? []); if (delLugar) { direccion = direccionLugar(delLugar); origen = 'libreta'; } }
    // La clave no depende de la dirección: corregirla no saca la parada del recorrido guardado ni pierde lo que marcó el
    // chofer. Una entrega es la de su PDV; un retiro o un egreso, el de esa empresa. Un pedido que va a varias direcciones
    // (tarjeta «Entrega») tiene una parada por dirección: la primera con la clave del PDV y las otras con su número (:2, :3…).
    const base = m.tipo === 'entrega' ? `p:${m.pdv_task}` : claveParada(m);
    const horarioTexto = companyId ? empresas.get(companyId)?.horario ?? null : null;
    // Con varias direcciones y el reparto cargado, a cada una va lo suyo: la cantidad de ese artículo para esa dirección
    // (y si a esa no va nada de este artículo, no es parada de este movimiento). Sin reparto, o si el artículo no se pudo
    // atar a su renglón, va el movimiento entero a todas.
    // La entrega de un pedido que va a varios lugares ya viene abierta en una por lugar (repartirEntregas), con su cantidad:
    // va solo a la parada de su lugar.
    const suLugar = m.dir != null ? extras.findIndex((d) => d.id === m.dir) : -1;
    for (const [i, dir] of [direccion, ...otras].entries()) {
      const clave = i ? `${base}:${i + 1}` : base;
      if (suLugar >= 0 && i !== suLugar) continue;
      // El horario cargado en el pedido le gana al de la ficha de la empresa.
      const recibe = extras[i]?.contacto || extras[i]?.horario ? { contacto: extras[i].contacto || null, horario: extras[i].horario || null } : null;
      const hTexto = recibe?.horario || horarioTexto;
      const par = paradas.get(clave) ?? { clave, nombre, direccion: dir, origen, lat: null, lng: null, punto_manual: false, horario: ventanaDe(hTexto), horario_texto: hTexto, recibe,
        company_id: companyId, record_id: recordId, movimientos: [], encargos: [], sugerencia: null, lugar: delLugar ? infoLugar(delLugar) : null,
        detalle: extras[i]?.detalle || null, observaciones: extras[i]?.observaciones || null,
        // Un pedido que va a varias direcciones: cómo se llama este lugar y de quién es su anotación.
        sitio: otras.length ? extras[i]?.nombre || null : null, observaciones_por: extras[i]?.observaciones ? extras[i]?.observaciones_por ?? null : null };
      par.movimientos.push(m);
      if (m.repartida) par.repartida = true;
      if (sugerencia && !par.sugerencia) par.sugerencia = sugerencia;
      if (!par.horario && !par.recibe?.horario && horarioDe(horarioTexto)) { par.horario = horarioDe(horarioTexto); par.horario_texto = horarioTexto; }
      paradas.set(clave, par);
    }
  }

  const lista_ = [...paradas.values()];
  // Las entregas que van por expreso: la parada es el expreso (con su dirección, o la de la libreta si se llama igual), no
  // el cliente.
  const transportistas = await listarTransportistas(db);
  const porExpreso = await expresosDe(db, lista_.map((p) => p.clave));
  for (const p of lista_) {
    const e = porExpreso.get(p.clave);
    if (!e) continue;
    const t = transportistas.find((x) => x.tipo === 'expreso' && norm(x.nombre) === norm(e.expreso));
    const deLibreta = t?.direccion ? null : unicoLugar((await lugaresPara(db, [e.expreso])).get(e.expreso)?.exactos ?? []);
    p.expreso = { nombre: e.expreso, guia: e.guia, cliente: p.nombre };
    p.destino = p.direccion;
    p.nombre = e.expreso; p.direccion = t?.direccion || (deLibreta ? direccionLugar(deLibreta) : null); p.origen = p.direccion ? 'expreso' : null;
    p.sugerencia = null; p.lugar = deLibreta ? infoLugar(deLibreta) : null; p.horario = null; p.horario_texto = null; p.company_id = null; p.detalle = null; p.observaciones = null;
  }
  // Los encargos del día (Recorridos): van en la parada del mismo lugar si ese día ya se va ahí (un retiro de ClickUp en el
  // mismo impresor, la entrega a ese cliente, otro encargo); si no, son una parada propia. Los cancelados no.
  const encs = opts.movs ? [] : await encargosEntre(db, fecha, fecha);
  const lugaresEnc = await lugaresPorId(db, encs.map((e) => e.lugar_id));
  for (const e of encs) {
    const clave = anfitrion(e, lista_);
    let p = lista_.find((x) => x.clave === clave);
    if (!p) {
      const l = e.lugar_id ? lugaresEnc.get(e.lugar_id) ?? null : null;
      p = { clave, nombre: e.destino, direccion: e.direccion || (l?.direccion ? direccionLugar(l) : null), origen: 'encargo', lat: null, lng: null, punto_manual: false,
        horario: null, horario_texto: null, company_id: e.company_id, record_id: null, movimientos: [], encargos: [], sugerencia: null, lugar: l ? infoLugar(l) : null };
      lista_.push(p); paradas.set(clave, p);
    }
    p.encargos.push(e);
    if (!p.horario && ventanaDe(e.horario)) { p.horario = ventanaDe(e.horario); p.horario_texto = e.horario; }
  }
  // Las paradas que son solo de encargos (que nadie juntó ni separó a mano) y pueden ser el mismo lugar que otra: «Juntar».
  for (const p of lista_) {
    if (p.movimientos.length || p.expreso || !p.encargos.length || p.encargos.some((e) => e.junto_a)) continue;
    // Entre dos paradas solo de encargos pregunta una: la que tiene menos (con los mismos, la de clave mayor).
    const otras = parecidas(p, lista_.filter((x) => !x.expreso && (x.movimientos.length > 0 || x.encargos.length > p.encargos.length
      || (x.encargos.length === p.encargos.length && x.clave < p.clave))));
    if (otras.length) p.juntar = otras.slice(0, 3).map((x) => ({ clave: x.clave, nombre: x.nombre, direccion: x.direccion }));
  }
  // Lo que dice la libreta del lugar al que se va (horario, contacto, observaciones), reconocido por calle y altura.
  const porDir = await lugaresPorDireccion(db, lista_.filter((p) => p.direccion && !p.lugar).map((p) => p.direccion!));
  for (const p of lista_) {
    if (!p.lugar && p.direccion) { const l = porDir.get(claveCalle(p.direccion)); if (l) p.lugar = infoLugar(l); }
    if (p.lugar && !p.horario && !p.recibe?.horario && ventanaDe(p.lugar.horario)) { p.horario = ventanaDe(p.lugar.horario); p.horario_texto = p.lugar.horario; }
    if (p.lugar && !buscar) p.lugar.coordinacion = null;
    // Quién recibe y el horario cargados en el pedido le ganan a los de la libreta: los ven Logística en la ruta y el chofer.
    if (p.recibe && !p.expreso) {
      const l = p.lugar ?? { nombre: p.nombre, horario: null, telefono: null, contacto: null, observaciones: null, coordinacion: null };
      p.lugar = { ...l, horario: p.recibe.horario ?? l.horario, ...(p.recibe.contacto ? { contacto: p.recibe.contacto, telefono: null } : {}) };
    }
  }
  // Las horas fijadas a mano (pedido de Rodrigo del 16/11/2026): la parada tiene que estar en ese horario. Si además tiene
  // horario de recepción, el que cumple los dos; si no hay, manda la hora fijada.
  const horas = await horasDelDia(db, fecha, fecha);
  for (const p of lista_) {
    const h = horas.get(`${fecha}|${p.clave}`);
    if (!h) continue;
    const v = ventanaPactada(h), r = p.horario;
    p.pactada = { ...h, texto: textoPactada(h) };
    p.espera_hasta = h.modo === 'a_las' ? h.min : null;
    p.horario = r && Math.max(r[0], v[0]) < Math.min(r[1], v[1]) ? [Math.max(r[0], v[0]), Math.min(r[1], v[1])] : v;
    p.estricto = true;
  }
  const guardadas = (await db.prepare('SELECT n, chofer, base, base_nombre, base_direccion, salida, orden, a_mano, fin, fin_nombre, fin_direccion FROM cronograma_rutas WHERE fecha = ? ORDER BY n').bind(fecha)
    .all<{ n: number; chofer: string | null; base: string | null; base_nombre: string | null; base_direccion: string | null; salida: number; orden: string; a_mano: number;
      fin: string | null; fin_nombre: string | null; fin_direccion: string | null }>()).results;
  const { geo, pendientes } = await ubicar(env, [...cfg.bases.map((x) => x.direccion), ...guardadas.filter((r) => r.base === 'otro' && r.base_direccion).map((r) => r.base_direccion!),
    ...guardadas.filter((r) => r.fin === 'otro' && r.fin_direccion).map((r) => r.fin_direccion!),
    ...lista_.map((p) => p.direccion).filter((d): d is string => !!d)], buscar);
  for (const p of lista_) {
    const g = p.direccion ? geo.get(claveDireccion(p.direccion)) : null;
    if (g) { p.lat = g.lat; p.lng = g.lng; p.punto_manual = g.manual; }
    // Validada con Google Maps en la tarjeta del pedido: el punto de Google, aunque el buscador del mapa no la haya buscado.
    else { const pg = p.direccion ? puntoGoogle.get(claveDireccion(p.direccion)) : undefined; if (pg) { p.lat = pg.lat; p.lng = pg.lng; } }
  }
  await marcarInterior(db, lista_, cfg, geo);
  // La agenda de expresos (libreta, tipo expreso) y el expreso propuesto de cada entrega al interior.
  const libretaExpresos = lista_.some((p) => p.interior || p.lleva_chofer) ? await expresosDeLibreta(db) : [];
  await proponerExpresos(db, lista_.filter((p) => p.interior), libretaExpresos);

  const visitas = new Map((await db.prepare('SELECT clave, resultado, motivo, nota, chofer, at FROM cronograma_visitas WHERE fecha = ?').bind(fecha)
    .all<Visita & { clave: string }>()).results.map((x) => [x.clave, x]));
  for (const p of lista_) { const x = visitas.get(p.clave); p.visita = x ? { resultado: x.resultado, motivo: x.motivo, nota: x.nota, chofer: x.chofer, at: x.at } : null; }
  // Las fotos del remito de cada parada (pedido de Rodrigo del 16/11/2026): las que el chofer sacó desde esa parada y, en
  // una entrega, también las que mandó ese día con el botón general y se ataron a su pedido.
  const fotos = (await db.prepare(`SELECT id, parada, record_id FROM remitos WHERE estado != 'descartado'
      AND (fecha_parada = ?1 OR (origen = 'chofer' AND substr(datetime(created_at, '-3 hours'), 1, 10) = ?1))`).bind(fecha)
    .all<{ id: number; parada: string | null; record_id: number | null }>()).results;
  for (const p of lista_) {
    const pedidos = new Set(p.movimientos.filter((m) => m.tipo === 'entrega' && m.record_id).map((m) => m.record_id!));
    p.fotos = new Set(fotos.filter((f) => f.parada === p.clave || (/^p:/.test(p.clave) && !f.parada && f.record_id && pedidos.has(f.record_id))).map((f) => f.id)).size;
  }
  // El remito de traslado de los egresos que ya se imprimió: la tarjeta muestra su número (y que imprimirlo de nuevo no
  // gasta otro).
  const remitos = new Map((await db.prepare('SELECT clave, numero FROM remitos_traslado WHERE fecha = ?').bind(fecha).all<{ clave: string; numero: number }>()).results.map((x) => [x.clave, x.numero]));
  for (const p of lista_) p.remito = remitos.get(p.clave) ?? null;

  // «Sale de» y «Termina en»: un depósito de Formas o, con «otro», el lugar que se eligió (con su punto en el mapa).
  const rutas: RutaGuardada[] = guardadas.length
    ? guardadas.map((r) => {
      const otro = r.base === 'otro' && r.base_direccion ? r.base_direccion : null;
      const g = otro ? geo.get(claveDireccion(otro)) : null;
      const finOtro = r.fin === 'otro' && r.fin_direccion ? r.fin_direccion : null;
      const gf = finOtro ? geo.get(claveDireccion(finOtro)) : null;
      return { n: r.n, chofer: r.chofer, salida: r.salida, orden: lista(r.orden).map(String), a_mano: !!r.a_mano,
        base: otro ? 'otro' : cfg.bases.some((x) => x.id === r.base) ? r.base! : cfg.bases[0].id,
        base_otro: otro ? { nombre: r.base_nombre || otro, direccion: otro, lat: g?.lat ?? null, lng: g?.lng ?? null } : null,
        fin: finOtro ? 'otro' : r.fin === 'ultima' ? 'ultima' : r.fin && cfg.bases.some((x) => x.id === r.fin) ? r.fin : 'igual',
        fin_otro: finOtro ? { nombre: r.fin_nombre || finOtro, direccion: finOtro, lat: gf?.lat ?? null, lng: gf?.lng ?? null } : null };
    })
    : [{ n: 1, chofer: null, base: cfg.bases[0].id, salida: 510, orden: [], a_mano: false, fin: 'igual', fin_otro: null }];
  // Las paradas que no están en ningún recorrido (un movimiento que se pasó a este día después de armarlo) van al primero,
  // también para el chofer; las que ya no existen se sacan.
  // Las entregas al interior no son de ningún recorrido: van en «Van por expreso» (marcarInterior).
  const existen = new Set(lista_.filter((p) => !p.interior).map((p) => p.clave)), vistas = new Set<string>();
  for (const r of rutas) r.orden = r.orden.filter((c) => existen.has(c) && !vistas.has(c) && (vistas.add(c), true));
  rutas[0].orden.push(...[...existen].filter((c) => !vistas.has(c)));
  const bases = cfg.bases.map((x) => { const g = geo.get(claveDireccion(x.direccion)); return { ...x, lat: g?.lat ?? null, lng: g?.lng ?? null }; });
  // Los recorridos que nadie ordenó a mano (los armaron las tarjetas de la semana, o todavía nadie los tocó) van por el
  // más corto, también en la app del chofer; se vuelven a ordenar a medida que se ubican las direcciones.
  const porClave = new Map(lista_.map((p) => [p.clave, p]));
  for (const r of rutas) {
    if (r.a_mano || r.orden.length < 2) continue;
    r.orden = optimizar(salidaDe(r, bases), r.orden.map((c) => porClave.get(c)!), r.salida, destinoDe(r, bases)).map((p) => p.clave);
  }
  // Las entregas que van al mismo expreso, una detrás de otra: para el chofer son una sola parada (rutaDelChofer).
  for (const r of rutas) r.orden = juntarExpresos(r.orden, porClave);
  const { choferes, con_link, expresos } = await choferesYExpresos(db, transportistas);
  return {
    fecha, paradas: lista_, llegan, retiran, rutas, guardada: guardadas.length > 0, choferes, con_link, expresos, bases,
    // Para «Elegir expreso»: los expresos de la libreta de direcciones (tipo expreso), además de los de la lista.
    interior_km: cfg.interior_km, expresos_libreta: libretaExpresos,
    buscando: pendientes + fin.pendientes, puede_editar: puedeEditarCronograma(user),
    // La camioneta de cada chofer (vehiculos.ts): con los bultos, la pantalla avisa si la carga de un recorrido no entra.
    vehiculos: await vehiculos(db),
  };
}

// La dirección de cada parada de la semana, para la tarjeta (pedido de Rodrigo del 18/11/2026): la misma que usa la Ruta
// del día (pedido, Finnegans, última entrega, ficha, libreta, expreso) y si está ubicada en el mapa. Va aparte de la vista
// de la semana para no demorarla. Sale de lo guardado; para quien edita, además se buscan en el mapa unas pocas
// direcciones que todavía no se buscaron (`buscando` dice cuántas faltan, y la pantalla vuelve a pedir).
// `estado`: 'ok' (ubicada), 'no_encontrada' (se buscó y no está en el mapa), 'buscando' (todavía no se buscó) o
// 'sin_direccion'.
export interface DireccionParada {
  direccion: string | null; origen: Parada['origen']; estado: 'ok' | 'no_encontrada' | 'buscando' | 'sin_direccion';
  nombre: string; record_ids: number[]; company_id: number | null; horario: string | null; expreso: boolean; otras: number;
  detalle: string | null; observaciones: string | null;
  interior?: boolean;   // es al interior y todavía no tiene expreso: va en «Van por expreso», no en un recorrido
  sitios?: string[];   // solo en un pedido que va a varias direcciones: cada lugar con lo que va ahí («Central: 250»)
}
const cantTexto = (n: number) => n.toLocaleString('es-AR', { maximumFractionDigits: 2 });
export async function direccionesSemana(env: Env, user: User, q: { desde?: string; hasta?: string }, buscar: boolean) {
  if (!esDia(q.desde) || !esDia(q.hasta) || q.hasta < q.desde) throw new HttpError(400, 'Faltan las fechas (desde y hasta, AAAA-MM-DD).');
  if (Date.parse(q.hasta) - Date.parse(q.desde) > 14 * 86_400_000) throw new HttpError(400, 'El rango es demasiado largo.');
  const out: Record<string, DireccionParada> = {};
  const todas: string[] = [];
  const paradas: Array<{ k: string; p: Parada }> = [];
  for (let d = q.desde; d <= q.hasta; d = sumarDias(d, 1)) {
    const r = await rutaDelDia(env, user, d, { buscar: false });
    for (const p of r.paradas) { paradas.push({ k: `${d}|${p.clave}`, p }); if (p.direccion && p.lat == null) todas.push(p.direccion); }
  }
  // Las que no tienen punto: si ya se buscaron y no se encontraron, o si todavía no se buscaron (y, para quien edita, se
  // buscan unas pocas ahora).
  const { geo, pendientes } = await ubicar(env, todas, buscar);
  for (const { k, p } of paradas) {
    const clave = p.direccion ? claveDireccion(p.direccion) : '';
    const g = clave ? geo.get(clave) : undefined;
    const estado: DireccionParada['estado'] = !p.direccion ? 'sin_direccion' : p.lat != null || g ? 'ok' : geo.has(clave) ? 'no_encontrada' : 'buscando';
    // Un pedido que va a varias direcciones («p:…:2»): la tarjeta muestra la primera y cuántas más hay.
    const otra = /^(.*):\d+$/.exec(k);
    // Cada lugar con lo que va ahí («Central: 250»), para verlo en la tarjeta.
    const sitio = p.clave.startsWith('p:') && (p.sitio || otra) ? `${p.sitio ?? limpiarDireccion(p.direccion ?? '').split(',')[0]}${p.repartida ? `: ${cantTexto(p.movimientos.reduce((s, m) => s + (m.cantidad ?? 0), 0))}` : ''}` : null;
    if (otra && out[otra[1]]) { out[otra[1]].otras++; if (sitio) (out[otra[1]].sitios ??= []).push(sitio); continue; }
    out[k] = {
      ...(sitio ? { sitios: [sitio] } : {}),
      direccion: p.direccion, origen: p.origen, estado, nombre: p.nombre, company_id: p.company_id, horario: p.horario_texto, expreso: !!p.expreso, otras: 0,
      ...(p.interior ? { interior: true } : {}),
      detalle: p.detalle ?? null, observaciones: p.observaciones ?? null,
      record_ids: [...new Set(p.movimientos.filter((m) => m.tipo === 'entrega' && m.record_id).map((m) => m.record_id!))],
    };
  }
  return { direcciones: out, buscando: pendientes };
}

// Desde la Ruta del día. Cada recorrido dice si alguien ordenó sus paradas a mano (`a_mano`); si no lo dice (la pantalla de
// antes), cuenta como ordenado a mano, como hasta ahora.
export async function guardarRutas(db: D1Database, ctx: Ctx, b: { fecha?: unknown; rutas?: unknown }) {
  exigir(ctx);
  if (!esDia(b.fecha)) throw new HttpError(400, 'Falta el día.');
  const rutas = (Array.isArray(b.rutas) ? b.rutas : []).slice(0, 8) as Array<Partial<RutaGuardada>>;
  if (!rutas.length) throw new HttpError(400, 'Falta el recorrido.');
  await escribirRutas(db, ctx, b.fecha, rutas);
  return { ok: true };
}
async function escribirRutas(db: D1Database, ctx: Ctx, fecha: string, rutas: Array<Partial<RutaGuardada>>) {
  const ts = now();
  await db.batch([
    db.prepare('DELETE FROM cronograma_rutas WHERE fecha = ?').bind(fecha),
    ...rutas.map((r, i) => {
      // Dónde termina: NULL vuelve a donde salió.
      const fin = r.fin === 'ultima' ? 'ultima' : r.fin === 'otro' ? (r.fin_otro?.direccion ? 'otro' : null) : r.fin && r.fin !== 'igual' ? String(r.fin).slice(0, 40) : null;
      return db.prepare(`INSERT INTO cronograma_rutas (fecha, n, chofer, base, base_nombre, base_direccion, salida, orden, a_mano, fin, fin_nombre, fin_direccion, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(fecha, i + 1, r.chofer ? String(r.chofer).slice(0, 80) : null, r.base ? String(r.base).slice(0, 40) : null,
          r.base === 'otro' && r.base_otro?.direccion ? String(r.base_otro.nombre ?? '').trim().slice(0, 120) || null : null,
          r.base === 'otro' && r.base_otro?.direccion ? String(r.base_otro.direccion).trim().slice(0, 300) : null,
          Math.min(1439, Math.max(0, Math.round(Number(r.salida) || 510))), JSON.stringify((Array.isArray(r.orden) ? r.orden : []).map(String)),
          r.a_mano === false ? 0 : 1, fin,
          fin === 'otro' ? String(r.fin_otro!.nombre ?? '').trim().slice(0, 120) || null : null,
          fin === 'otro' ? String(r.fin_otro!.direccion).trim().slice(0, 300) : null, ctx.user.id, ts);
    }),
  ]);
}

// El chofer de una tarjeta de la semana (pedido de Rodrigo del 13/11/2026): su parada pasa al recorrido de ese día que
// tiene ese chofer o expreso; si no hay, se arma uno nuevo que sale del mismo lugar y a la misma hora que el primero. Pasa
// la parada entera: tres retiros en el mismo impresor son una sola, y un pedido que va a varias direcciones pasa con
// todas. En un recorrido ordenado a mano entra donde menos lo alarga; en uno que se ordena solo, lo ordena rutaDelDia.
// Sin chofer va a un recorrido sin chofer. Un recorrido sin chofer que queda vacío se saca.
export async function asignarChofer(env: Env, ctx: Ctx, b: { fecha?: unknown; ids?: unknown; chofer?: unknown }) {
  exigir(ctx);
  if (!esDia(b.fecha)) throw new HttpError(400, 'Falta el día.');
  const fecha = b.fecha;
  const ids = new Set((Array.isArray(b.ids) ? b.ids : []).map(String).filter(Boolean));
  if (!ids.size) throw new HttpError(400, 'Falta qué movimiento.');
  const r = await rutaDelDia(env, ctx.user, fecha);
  const pedido = String(b.chofer ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  // Con el nombre como está en la lista.
  const chofer = pedido ? [...r.choferes, ...r.expresos.map((x) => x.nombre)].find((n) => norm(n) === norm(pedido)) ?? pedido : null;
  const paradas = r.paradas.filter((p) => p.movimientos.some((m) => ids.has(m.id)) || p.encargos.some((e) => ids.has(`enc:${e.id}`)));
  if (!paradas.length) throw new HttpError(400, 'Eso no es una parada de la ruta de ese día: lo retira el cliente en Formas, es un ingreso al depósito o el encargo ya no es de ese día.');
  // Una entrega al interior a la que se le elige chofer desde la semana: si es un expreso, va por ese expreso; si es un
  // chofer, lo lleva el chofer (deja de estar en «Van por expreso»).
  const esExpreso = !!chofer && r.expresos.some((x) => norm(x.nombre) === norm(chofer));
  for (const p of paradas.filter((x) => x.interior)) {
    if (esExpreso) await db_expreso(env.DB, ctx, p, chofer!);
    else if (chofer) await env.DB.prepare('INSERT OR REPLACE INTO entrega_directo (clave, user_id, at) VALUES (?, ?, ?)').bind(p.clave, ctx.user.id, now()).run();
  }
  const fuera = new Set(paradas.filter((x) => x.interior && !chofer).map((x) => x.clave));
  if (fuera.size === paradas.length) throw new HttpError(400, 'Es una entrega al interior: va por expreso. Elegí el expreso (o el chofer, si lo lleva él).');
  const claves = new Set(paradas.filter((x) => !fuera.has(x.clave)).map((p) => p.clave));
  const rutas: RutaGuardada[] = r.rutas.map((x) => ({ ...x, orden: x.orden.filter((c) => !claves.has(c)) }));
  let destino = rutas.find((x) => (chofer ? !!x.chofer && norm(x.chofer) === norm(chofer) : !x.chofer));
  if (!destino) {
    if (rutas.length >= 8) throw new HttpError(400, 'Ese día ya tiene 8 recorridos: pasá la parada desde la Ruta del día.');
    destino = { n: rutas.length + 1, chofer, base: rutas[0].base, base_otro: rutas[0].base_otro ?? null, salida: rutas[0].salida, orden: [], a_mano: false, fin: 'igual', fin_otro: null };
    rutas.push(destino);
  }
  if (destino.a_mano) {
    const porClave = new Map(r.paradas.map((p) => [p.clave, p]));
    for (const p of paradas.filter((x) => claves.has(x.clave))) destino.orden = dondeEntra(salidaDe(destino, r.bases), destinoDe(destino, r.bases), destino.orden, p, porClave, destino.salida);
  } else destino.orden.push(...claves);
  const quedan = rutas.filter((x) => x === destino || x.chofer || x.orden.length);
  await escribirRutas(env.DB, ctx, fecha, quedan);
  return { ok: true, chofer: destino.chofer, recorrido: quedan.indexOf(destino) + 1, paradas: paradas.length, movimientos: paradas.reduce((n, p) => n + p.movimientos.length + p.encargos.length, 0) };
}
// Dónde entra una parada en un recorrido que alguien ordenó: en el lugar que menos lo alarga (ruta.ts). Sin ubicar, al final.
function dondeEntra(salida: Punto | null, fin: Destino, orden: string[], p: Parada, porClave: Map<string, Parada>, hora: number) {
  const actual = orden.map((c) => porClave.get(c)).filter((x): x is Parada => !!x);
  if (actual.length !== orden.length) return [...orden, p.clave];
  const i = posicionNueva(salida, fin, actual, p, hora);
  return [...orden.slice(0, i), p.clave, ...orden.slice(i)];
}

// El chofer escribe (o corrige) el número de guía de un envío de su recorrido de hoy, por si la foto no se leyó bien.
export async function guiaDelChofer(env: Env, user: User, chofer: string, b: { clave?: unknown; guia?: unknown }) {
  const clave = String(b.clave ?? '');
  const guia = String(b.guia ?? '').replace(/\s+/g, '').slice(0, 40);
  if (!/^p:[\w-]+(:\d+)?$/.test(clave)) throw new HttpError(400, 'Ese envío no es una entrega.');
  if (guia && !/^[\w-]{3,40}$/.test(guia)) throw new HttpError(400, 'El número de guía tiene letras, números o guiones.');
  const r = await rutaDelDia(env, user, hoyBsAs());
  const nombre = norm(chofer);
  const suya = r.guardada && r.rutas.some((x) => x.chofer && norm(x.chofer) === nombre && x.orden.includes(clave));
  if (!suya || !r.paradas.find((p) => p.clave === clave)?.expreso) throw new HttpError(404, 'Ese envío no está en tu recorrido de hoy.');
  await env.DB.prepare('UPDATE entrega_expresos SET guia = ? WHERE clave = ?').bind(guia || null, clave).run();
  return { ok: true, guia: guia || null };
}

// El recorrido de un chofer para la app de los remitos (/hooks/chofer): las paradas en el orden que armó Logística, con
// la dirección y lo que hay que retirar o entregar en cada una. Es el recorrido de hoy que tiene su nombre (el del link;
// no puede haber dos links activos con el mismo nombre). Solo el de hoy: el link del chofer no sirve para otros días.
// Desde acá no se busca nada afuera (Finnegans, el mapa, Claude): eso lo dispara Logística al armar la ruta.
export async function rutaDelChofer(env: Env, user: User, chofer: string) {
  const dia = hoyBsAs();
  const r = await rutaDelDia(env, user, dia);
  const nombre = norm(chofer);
  const suyas = r.guardada ? r.rutas.filter((x) => x.chofer && norm(x.chofer) === nombre) : [];
  const porClave = new Map(r.paradas.map((p) => [p.clave, p]));
  return {
    fecha: dia,
    recorridos: suyas.map((x) => {
      const base = lugarSalida(x, r.bases), fin = lugarFin(x, r.bases);
      return {
        n: x.n, salida: x.salida, base: { nombre: base.nombre, direccion: base.direccion, lat: base.lat, lng: base.lng },
        // Dónde termina: null si termina en la última parada; `vuelve`: es el mismo lugar de donde sale.
        fin: fin ? { nombre: fin.nombre, direccion: fin.direccion, lat: fin.lat, lng: fin.lng } : null, vuelve: !!fin && fin.direccion === base.direccion,
        paradas: despachos(x.orden.map((c) => porClave.get(c)).filter((p): p is Parada => !!p).map((p) => ({
          clave: p.clave, nombre: p.sitio ? `${p.nombre} · ${p.sitio}` : p.nombre, direccion: p.direccion, detalle: p.detalle ?? null,
          observaciones: p.observaciones ? `${p.observaciones}${p.observaciones_por ? ` · ${p.observaciones_por.split(' ')[0]}` : ''}` : null, lat: p.lat, lng: p.lng, horario: p.horario, pactada: p.pactada?.texto ?? null, espera_hasta: p.espera_hasta ?? null, fotos: p.fotos ?? 0,
          expreso: p.expreso ? { guia: p.expreso.guia, cliente: p.expreso.cliente } : null,
          visita: p.visita ? { resultado: p.visita.resultado, motivo: p.visita.motivo, nota: p.visita.nota } : null,
          lugar: p.lugar ? { horario: p.lugar.horario, telefono: p.lugar.telefono, contacto: p.lugar.contacto, observaciones: p.lugar.observaciones } : null,
          // Las anotaciones de logística de lo que se hace en la parada (logistica.ts), sin repetir, y la cantidad que
          // realmente va si se anotó una demasía.
          notas: [...new Map([...p.movimientos.flatMap((m) => m.notas ?? []), ...p.encargos.flatMap((e) => e.anotaciones ?? [])].map((n) => [n.id, { texto: n.texto, por: n.por, siempre: n.alcance === 'siempre' }])).values()],
          // Los talles de una prenda, en un renglón: «30 Campera Stone» con «XS 3 · S 4 · M 8…» (talles.ts).
          movimientos: juntarTalles(p.movimientos).map((x) => ({ id: x.movs[0].id, tipo: x.movs[0].tipo, npdv: x.movs[0].npdv, cliente: x.movs[0].tipo === 'entrega' ? null : x.movs[0].cliente,
            articulo: x.articulo, cantidad: x.cantidad, talles: x.talles, hecho: x.hecho })),
          // Los adjuntos van sin la url del Hub: la app los pide a /hooks/chofer/api/encargos/adjuntos/:id con su link.
          encargos: p.encargos.map((e) => ({ id: e.id, llevar: e.llevar, retirar: e.retirar, desde: nombreBase(e.desde, r.bases), hacia: nombreBase(e.hacia, r.bases),
            horario: e.horario, contacto: e.contacto, notas: e.notas, urgente: e.urgente, quien: e.quien, quien_foto: e.quien_foto ?? null, estado: e.estado,
            adjuntos: (e.adjuntos ?? []).map((a) => ({ id: a.id, nombre: a.nombre, mime: a.mime, size: a.size, imagen: a.imagen })) })),
          // Lo que se despacha en un expreso: cada cliente con su guía (despachos junta los del mismo expreso).
          envios: p.expreso ? [{ clave: p.clave, cliente: p.expreso.cliente, pdvs: [...new Set(p.movimientos.map((m) => m.npdv).filter((n): n is string => !!n))],
            guia: p.expreso.guia, fotos: p.fotos ?? 0 }] : undefined,
        }))),
      };
    }),
  };
}

// Los pedidos de una parada de ese día (sus movimientos y sus encargos): a ellos queda atado el remito interno que el
// chofer saca ahí (un retiro en un impresor puede ser de varios PDV).
export async function pedidosDeParada(env: Env, user: User, fecha: string, clave: string) {
  const r = await rutaDelDia(env, user, fecha);
  const p = r.paradas.find((x) => x.clave === clave);
  if (!p) return [];
  const ids = [...new Set([...p.movimientos.map((m) => m.record_id), ...p.encargos.map((e) => e.record_id)].filter((x): x is number => !!x))];
  if (!ids.length) return [];
  const { results } = await env.DB.prepare("SELECT id FROM records WHERE +object_type = 'order' AND id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(ids)).all<{ id: number }>();
  const pedidos = new Set(results.map((x) => x.id));
  return ids.filter((id) => pedidos.has(id));
}

// Por qué no se pudo hacer una parada. Son los motivos que usan las apps de reparto (nadie para recibir, cerrado,
// dirección incorrecta, rechazo), más «no estaba listo» para los retiros en proveedores e impresores.
export const MOTIVOS: Record<string, string> = {
  nadie: 'No había nadie', cerrado: 'Estaba cerrado', direccion: 'No encontré la dirección', rechazo: 'No lo quisieron recibir',
  no_listo: 'No estaba listo', otro: 'Otro motivo',
};

// El chofer marca una parada de su recorrido de hoy: la hizo (los artículos cambian de estado en ClickUp, a su nombre),
// no se pudo (con el motivo) o la deja para más tarde. `resultado` vacío borra lo marcado. Al deshacer un «hecho» se
// vuelve atrás solo lo que marcó él en esa parada, no lo que había marcado Logística. Repetir lo mismo no hace nada.
export async function marcarParada(env: Env, ctx: Ctx, chofer: string, b: { clave?: unknown; resultado?: unknown; motivo?: unknown; nota?: unknown }, enFondo?: (p: Promise<unknown>) => void) {
  const fecha = hoyBsAs();
  const clave = String(b.clave ?? '');
  // Un despacho en un expreso (varias entregas, una parada para el chofer): se marca cada una.
  if (clave.startsWith('v:')) {
    const claves = clave.slice(2).split('|').filter(Boolean);
    if (!claves.length || claves.length > 30) throw new HttpError(400, 'Parada desconocida.');
    for (const c of claves) await marcarParada(env, ctx, chofer, { ...b, clave: c }, enFondo);
    return { ok: true, entrega: true };
  }
  const resultado = b.resultado == null || b.resultado === '' ? null : String(b.resultado);
  if (resultado && !['hecho', 'no_se_pudo', 'salteada'].includes(resultado)) throw new HttpError(400, 'Resultado desconocido.');
  const motivo = resultado === 'no_se_pudo' ? String(b.motivo ?? '') : null;
  if (resultado === 'no_se_pudo' && !(motivo! in MOTIVOS)) throw new HttpError(400, 'Falta el motivo.');
  const nota = String(b.nota ?? '').trim().slice(0, 300) || null;
  const r = await rutaDelDia(env, ctx.user, fecha);
  const nombre = norm(chofer);
  const suya = r.guardada && r.rutas.some((x) => x.chofer && norm(x.chofer) === nombre && x.orden.includes(clave));
  const parada = r.paradas.find((p) => p.clave === clave);
  if (!suya || !parada) throw new HttpError(404, 'Esa parada no está en tu recorrido de hoy. Puede que Logística lo haya cambiado: actualizá la pantalla.');
  const db = env.DB;
  const entrega = parada.movimientos.some((m) => m.tipo === 'entrega');
  const antes = await db.prepare('SELECT resultado, motivo, nota, marcados FROM cronograma_visitas WHERE fecha = ? AND clave = ?').bind(fecha, clave)
    .first<{ resultado: string; motivo: string | null; nota: string | null; marcados: string }>();
  if ((antes?.resultado ?? null) === resultado && (antes?.motivo ?? null) === motivo && (antes?.nota ?? null) === (resultado ? nota : null)) return { ok: true, entrega };
  let marcados = (lista(antes?.marcados) as Array<{ id: string; tipo: Tipo; dir?: number | null }>).filter((x) => x && esTipo(x.tipo));
  const encPrevios = (lista(antes?.marcados) as Array<{ id: string; tipo: string; antes?: string }>).filter((x) => x && x.tipo === 'encargo');
  // Con su lugar (`dir`), si la entrega es la de un lugar de un pedido que va a varios.
  type Marca = { id: string; tipo: Tipo; dir?: number | null };
  const porTipo = (xs: Marca[]) => { const m = new Map<Tipo, Marca[]>(); for (const x of xs) m.set(x.tipo, [...(m.get(x.tipo) ?? []), x]); return m; };
  const deATandas = async (xs: Marca[], tipo: Tipo, hecho: boolean) => {
    const hechos: Marca[] = [];
    for (let i = 0; i < xs.length; i += MAX_POR_VEZ) {
      const t = xs.slice(i, i + MAX_POR_VEZ);
      const ok = new Set((await marcarHecho(env, ctx, { ids: t.map((x) => x.id), dirs: t.map((x) => x.dir ?? null), tipo, hecho }, { chofer, enFondo })).marcados);
      hechos.push(...t.filter((x) => ok.has(x.id)));
    }
    return hechos;
  };
  if (resultado === 'hecho' && antes?.resultado !== 'hecho') {
    // Primero los artículos (si ClickUp falla, la parada no queda como hecha) y después la visita.
    marcados = [];
    for (const [tipo, xs] of porTipo(parada.movimientos.filter((m) => !m.hecho).map((m) => ({ id: m.task_id, tipo: m.tipo, dir: m.dir ?? null })))) {
      marcados.push(...(await deATandas(xs, tipo, true)));
    }
  } else if (resultado !== 'hecho' && antes?.resultado === 'hecho') {
    for (const [tipo, xs] of [...porTipo(marcados)].reverse()) await deATandas(xs, tipo, false);
    marcados = [];
  }
  // Los encargos de la parada quedan como los dejó el chofer (hecho o no se pudo, y se le avisa a quien lo pidió); al
  // deshacer o dejarla para después vuelven a como estaban.
  const encMarcados = await encargosDelChofer(db, chofer, parada.encargos, encPrevios, resultado, resultado === 'no_se_pudo' ? `${MOTIVOS[motivo!]}${nota ? `: ${nota}` : ''}` : null);
  if (resultado) {
    await db.prepare('INSERT OR REPLACE INTO cronograma_visitas (fecha, clave, resultado, motivo, nota, chofer, token_id, marcados, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(fecha, clave, resultado, motivo, nota, chofer, ctx.tokenId ?? null, JSON.stringify([...marcados, ...encMarcados]), now()).run();
  } else await db.prepare('DELETE FROM cronograma_visitas WHERE fecha = ? AND clave = ?').bind(fecha, clave).run();
  return { ok: true, entrega };
}

// ---------- Encargos (Recorridos, recorridos.ts) en el cronograma ----------

// Lo que alguien le pidió al recorrido de un día: a dónde, qué se deja y qué se retira. Acá solo lo que necesitan el
// cronograma, la ruta del día y la app del chofer; cargarlos, editarlos y lo demás está en recorridos.ts.
// muestra: es una muestra (no mercadería de un pedido). codigo: el número con que el proveedor o el impresor entrega
// (su pedido, su código de retiro): el chofer lo pide al retirar.
export interface ItemEnc { cant: number | null; que: string; pdv: string | null; muestra?: boolean; codigo?: string | null }
export type EstadoEnc = 'pendiente' | 'hecho' | 'no_se_pudo' | 'cancelado';
export interface EncargoDia {
  id: number; fecha: string; user_id: number | null; quien: string | null; destino: string; direccion: string | null; lugar_id: number | null; company_id: number | null;
  record_id: number | null; llevar: ItemEnc[]; retirar: ItemEnc[]; desde: string | null; hacia: string | null; horario: string | null; contacto: string | null;
  notas: string | null; urgente: boolean; estado: EstadoEnc; motivo: string | null; remito: number | null; hecho_chofer: string | null; hecho_por: number | null;
  origen: string; created_at: string;
  // A mano (Logística): la clave de la parada con la que va ese día, o «aparte» (su propia parada aunque el Hub la
  // juntaría). Sin nada, lo decide el Hub (`anfitrion`). Migración 0104.
  junto_a?: string | null;
  quien_foto?: string | null;   // la foto de Google de quien lo pidió: para la app del chofer, que no tiene la lista de usuarios
  chofer?: string | null;   // en la semana: el chofer del recorrido en el que cae su parada
  parada?: string;          // en la semana: la parada en la que cae
  hora?: string | null;     // en la semana: la hora fijada a mano en esa parada
  anotaciones?: NotaLogistica[];   // las anotaciones de logística de siempre de ese destino (logistica.ts)
  bultos?: Bultos | null;   // los bultos que anotó Logística (cronograma_bultos, «enc:id»)
  ajeno?: boolean; zona?: string | null;   // para la vendedora, el encargo de otra persona (cronogramaVentas.ts)
  registro?: { id: number; tipo: 'deal' | 'order'; nombre: string } | null;   // el pedido o negocio al que va atado (record_id)
  adjuntos?: AdjuntoEnc[];  // fotos y archivos (encargoAdjuntos.ts); sin el campo, no tiene
}
export interface EncargoFila {
  id: number; fecha: string; user_id: number | null; pedido_por: string | null; quien: string | null; quien_foto?: string | null; destino: string; direccion: string | null; lugar_id: number | null;
  company_id: number | null; record_id: number | null; llevar: string; retirar: string; desde: string | null; hacia: string | null; horario: string | null; contacto: string | null;
  notas: string | null; urgente: number; estado: EstadoEnc; motivo: string | null; remito: number | null; hecho_chofer: string | null; hecho_por: number | null; origen: string; created_at: string;
  junto_a?: string | null;
  registro_nombre?: string | null; registro_tipo?: string | null;
}
// Con el pedido o negocio al que va atado (record_id): su nombre y su tipo, para mostrarlo y abrirlo (17/12/2026).
export const SELECT_ENC = `SELECT e.*, COALESCE(u.name, e.pedido_por) AS quien, u.photo_url AS quien_foto, rg.name AS registro_nombre, rg.object_type AS registro_tipo
  FROM encargos e LEFT JOIN users u ON u.id = e.user_id LEFT JOIN records rg ON rg.id = e.record_id AND rg.archived = 0`;
const itemsDe = (s: string): ItemEnc[] => (lista(s) as ItemEnc[]).filter((x) => x && typeof x.que === 'string');
export const aEncargo = (r: EncargoFila): EncargoDia => ({
  id: r.id, fecha: r.fecha, user_id: r.user_id, quien: r.quien, destino: r.destino, direccion: r.direccion, lugar_id: r.lugar_id, company_id: r.company_id, record_id: r.record_id,
  llevar: itemsDe(r.llevar), retirar: itemsDe(r.retirar), desde: r.desde, hacia: r.hacia, horario: r.horario, contacto: r.contacto, notas: r.notas, urgente: !!r.urgente,
  estado: r.estado, motivo: r.motivo, remito: r.remito, hecho_chofer: r.hecho_chofer, hecho_por: r.hecho_por, origen: r.origen, created_at: r.created_at,
  quien_foto: r.quien_foto ?? null, junto_a: r.junto_a ?? null,
  registro: r.record_id && r.registro_nombre ? { id: r.record_id, tipo: r.registro_tipo === 'deal' ? 'deal' : 'order', nombre: r.registro_nombre } : null,
});
// Los de esos días, sin los cancelados ni el historial de la planilla.
export async function encargosEntre(db: D1Database, desde: string, hasta: string) {
  // El historial que se trajo de la planilla vieja (origen «planilla») no va: lo de esos días ya está en ClickUp.
  // Los que se juntaron a mano con otra parada, al final: cuando se los ubica, esa parada ya tiene que estar (puede ser la
  // de otro encargo).
  const { results } = await db.prepare(`${SELECT_ENC} WHERE e.fecha BETWEEN ? AND ? AND e.estado <> 'cancelado' AND e.origen = 'hub'
    ORDER BY (COALESCE(e.junto_a, '${APARTE}') <> '${APARTE}'), e.id`).bind(desde, hasta).all<EncargoFila>();
  const encs = results.map(aEncargo);
  // Las anotaciones de logística de siempre del lugar al que va cada encargo (por su empresa, su lugar de la libreta o su nombre).
  const notas = await notasPara(db, encs.map((e) => ({ destino: { company_id: e.company_id, lugar_id: e.lugar_id, nombre: e.destino } })));
  const bultos = await bultosDe(db, encs.map((e) => `enc:${e.id}`));
  encs.forEach((e, i) => { if (notas[i].length) e.anotaciones = notas[i]; const b = bultos.get(`enc:${e.id}`); if (b) e.bultos = b.bultos; });
  return conAdjuntos(db, encs);
}
export async function lugaresPorId(db: D1Database, ids: Array<number | null>) {
  const l = [...new Set(ids.filter((x): x is number => !!x))];
  if (!l.length) return new Map<number, Lugar>();
  const { results } = await db.prepare('SELECT * FROM lugares WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(l)).all<Lugar>();
  return new Map(results.map((x) => [x.id, x]));
}
const nombreBase = (id: string | null, bases: Base[]) => (id ? bases.find((b) => b.id === id)?.nombre ?? null : null);

// Un lugar al que se va, para saber si dos cosas van al mismo lado: la parada de un movimiento, un encargo, un destino.
export interface Sitio { clave?: string; nombre: string; company_id?: number | null; lugar_id?: number | null; direccion?: string | null }
// La localidad de una dirección («Av. Libertador 1855, Vicente López» → «vicente lopez»), sin la provincia ni el país.
function localidad(d: string | null | undefined) {
  const p = String(d ?? '').split(',').slice(1).map((x) => norm(x).replace(/\b(provincia de|pcia\.? de|argentina|buenos aires|bs\.? as\.?)\b/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const l = p[0] ?? '';
  return /^(caba|c a b a|capital federal|ciudad autonoma.*)$/.test(l) ? 'caba' : l;
}
const localidadesCompatibles = (a: string | null | undefined, b: string | null | undefined) => {
  const la = localidad(a), lb = localidad(b);
  return !la || !lb || la === lb || la.includes(lb) || lb.includes(la);
};
const nombresIguales = (a: string, b: string) => { const kb = new Set(clavesDeNombre(b)); return clavesDeNombre(a).some((k) => kb.has(k)); };
// La misma empresa del CRM o el mismo nombre («IMPREFAS» de la libreta es el impresor IMPREFAS de ClickUp), sin mirar la
// dirección.
const mismoDueno = (a: Sitio, b: Sitio) => !!(a.company_id && a.company_id === b.company_id) || nombresIguales(a.nombre, b.nombre);

// Para reconocer la misma dirección escrita distinto: la calle (sus palabras, sin «Av.», «Calle», títulos ni artículos) y
// la altura (sin el punto de los miles, el «N°» ni el cero adelante). «Av. del Libertador 1.234», «Libertador N° 1234» y
// «Avda. Libertador 1234 piso 3» son calle «libertador», altura «1234». Null si no tiene altura.
const TIPO_CALLE = new Set(['av', 'avenida', 'avda', 'calle', 'boulevard', 'bulevar', 'blvd', 'bv', 'bvd', 'pasaje', 'pje', 'psje']);
const SOBRAN = new Set(['del', 'de', 'la', 'las', 'los', 'el', 'presidente', 'pres', 'pte', 'general', 'gral', 'ingeniero', 'ing', 'doctor', 'dr', 'coronel', 'cnel',
  'teniente', 'tte', 'gobernador', 'gdor', 'almirante', 'alte', 'comandante', 'cmdte', 'capitan', 'cap', 'sargento', 'sgto', 'intendente', 'padre', 'pbro']);
export function calleYAltura(direccion: string): { calle: string[]; altura: string } | null {
  const t = norm(limpiarDireccion(direccion.split(',')[0]))
    .replace(/(\d)\.(\d{3})(?!\d)/g, '$1$2')
    .replace(/\b(n|nro|num|numero)\s*[°º.:]*\s*(?=\d)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  // La altura es el primer número que viene después de alguna palabra y que no es parte del nombre («Calle 25 de Mayo
  // 1234», «9 de Julio 300»: 1234 y 300).
  const i = t.findIndex((x, k) => /^\d{1,6}$/.test(x) && t[k + 1] !== 'de' && t.slice(0, k).some((y) => /[a-z]/.test(y)));
  if (i < 0) return null;
  const todas = t.slice(0, i).map((x) => (x === 'sta' ? 'santa' : x === 'sto' ? 'santo' : x));
  const calle = todas.filter((x) => !TIPO_CALLE.has(x) && !SOBRAN.has(x));
  return { calle: calle.length ? calle : todas, altura: String(Number(t[i])) };
}
// La misma calle y altura aunque estén escritas distinto: la misma altura y la calle igual, que termina igual («Juan B.
// Justo» y «Justo», «Pte. Juan D. Perón» y «Perón») o que una está entera en la otra. «San Martín» y «Martín García» no.
export function mismaCalle(a: string, b: string) {
  const x = calleYAltura(a), y = calleYAltura(b);
  if (!x || !y || x.altura !== y.altura) return false;
  if (x.calle.join(' ') === y.calle.join(' ')) return true;
  const ux = x.calle[x.calle.length - 1], uy = y.calle[y.calle.length - 1];
  if (ux === uy && ux.length >= 4 && /[a-z]/.test(ux)) return true;
  const [corta, larga] = x.calle.length <= y.calle.length ? [x.calle, y.calle] : [y.calle, x.calle];
  return corta.some((w) => w.length >= 4 && /[a-z]/.test(w)) && corta.every((w) => larga.includes(w));
}

// Son el mismo lugar si son el mismo destino de la libreta; si las dos tienen calle y altura, manda la dirección (dos
// lugares de Nestlé son distintos, dos empresas en el mismo edificio son la misma parada), y la misma calle y altura en
// dos localidades distintas son dos lugares; si no, la misma empresa o el mismo nombre («IMPREFAS» de la libreta es el
// impresor IMPREFAS de ClickUp).
// La dirección escrita distinto («Av. del Libertador 1.234» y «Libertador 1234», pedido de Rodrigo del 20/11/2026: un
// encargo a BigSur quedaba aparte de la entrega a BS Energy) cuenta como la misma si además es la misma empresa o el mismo
// nombre, o las dos dicen la misma localidad: sin eso, «Mitre 500» puede ser otra calle Mitre.
export function mismoSitio(a: Sitio, b: Sitio) {
  if (a.lugar_id && a.lugar_id === b.lugar_id) return true;
  const ca = a.direccion ? claveCalle(a.direccion) : '', cb = b.direccion ? claveCalle(b.direccion) : '';
  if (ca && cb) {
    if (!localidadesCompatibles(a.direccion, b.direccion)) return false;
    if (ca === cb) return true;
    const la = localidad(a.direccion);
    return mismaCalle(a.direccion!, b.direccion!) && (mismoDueno(a, b) || (!!la && la === localidad(b.direccion)));
  }
  return mismoDueno(a, b);
}
// Las paradas de ese día que pueden ser el mismo lugar que `yo` aunque la dirección no coincida: la misma empresa o el
// mismo nombre, sin localidades distintas. Para ofrecer «Juntar» (Ruta del día, Próximos días): el Hub no las junta solo
// porque pueden ser dos sucursales.
export function parecidas<T extends Sitio>(yo: Sitio, sitios: T[]): T[] {
  return sitios.filter((s) => s.clave && s.clave !== yo.clave && !mismoSitio(yo, s) && mismoDueno(yo, s) && localidadesCompatibles(yo.direccion, s.direccion));
}
// La parada propia de un encargo: la de su lugar de la libreta, la de su empresa (la misma que la de un retiro o un egreso
// en ese proveedor o impresor) o la de su dirección.
export const claveEncargo = (e: Pick<EncargoDia, 'company_id' | 'lugar_id' | 'direccion' | 'destino'>) => {
  if (e.lugar_id) return `l:${e.lugar_id}`;
  if (e.company_id) return `e:${e.company_id}`;
  const calle = e.direccion ? claveCalle(e.direccion) : '';
  return calle ? `d:${calle}${localidad(e.direccion) ? `|${localidad(e.direccion)}` : ''}` : `d:${claveProveedor(e.destino) || 'sin-destino'}`;
};
// «Separado a mano»: el encargo va en su propia parada aunque el Hub lo juntaría con otra (`junto_a`).
export const APARTE = 'aparte';
// En qué parada cae un encargo. Lo que decidió Logística a mano (`junto_a`): aparte, o con la parada que eligió si ese día
// está. Si no, la del mismo lugar, si ese día ya se va ahí; si no, la suya. Una parada con la misma clave pero en otra
// dirección (otra sucursal de la misma empresa) no es la misma: el encargo va aparte.
export function anfitrion(e: EncargoDia, sitios: Sitio[]) {
  if (e.junto_a === APARTE) return `x:${e.id}`;
  if (e.junto_a && sitios.some((s) => s.clave === e.junto_a)) return e.junto_a;
  const propia = claveEncargo(e);
  const yo: Sitio = { nombre: e.destino, company_id: e.company_id, lugar_id: e.lugar_id, direccion: e.direccion };
  const misma = sitios.find((s) => s.clave === propia);
  if (misma && mismoSitio(yo, misma)) return propia;
  const otro = sitios.find((s) => s.clave && mismoSitio(yo, s));
  if (otro) return otro.clave!;
  return misma ? `x:${e.id}` : propia;
}

// Un aviso de la campanita sobre un encargo, a quien lo pidió (o a quienes se diga). No sale por mail.
export async function avisarEncargo(db: D1Database, para: Array<number | null | undefined>, encargoId: number, detalle: string, byUser: number | null) {
  const a = [...new Set(para.filter((x): x is number => !!x && x !== byUser))];
  if (!a.length) return;
  const ts = now();
  await db.batch(a.map((u) => db.prepare("INSERT INTO avisos (user_id, kind, encargo_id, detalle, by_user, sent_at, error) VALUES (?, 'encargo', ?, ?, ?, ?, 'solo en el Hub')")
    .bind(u, encargoId, detalle.slice(0, 300), byUser, ts)));
}

// Lo que marca el chofer en una parada, en sus encargos: «hecho» o «no se pudo» (los pendientes, o los que antes no se
// pudieron); al deshacerlo, o si la deja para después, vuelven a como estaban. Lo que marcó Logística no se toca.
// Devuelve lo que quedó marcado por el chofer (para poder deshacerlo).
async function encargosDelChofer(db: D1Database, chofer: string, encs: EncargoDia[], previos: Array<{ id: string; antes?: string }>, resultado: string | null, porQue: string | null) {
  const nuevo: EstadoEnc | null = resultado === 'hecho' ? 'hecho' : resultado === 'no_se_pudo' ? 'no_se_pudo' : null;
  const prev = new Map(previos.map((x) => [Number(String(x.id).replace(/^enc:/, '')), (x.antes ?? 'pendiente') as EstadoEnc]));
  const ts = now(), stmts: D1PreparedStatement[] = [], out: Array<{ id: string; tipo: 'encargo'; antes: EstadoEnc }> = [];
  const avisos: Array<[EncargoDia, string]> = [];
  for (const e of encs) {
    const antes = prev.get(e.id) ?? e.estado;
    if (nuevo && (antes === 'pendiente' || antes === 'no_se_pudo')) {
      if (e.estado !== nuevo || e.motivo !== porQue) {
        stmts.push(db.prepare('UPDATE encargos SET estado = ?, motivo = ?, hecho_chofer = ?, hecho_por = NULL, hecho_at = ?, updated_at = ? WHERE id = ?').bind(nuevo, porQue, chofer, ts, ts, e.id));
        avisos.push([e, nuevo === 'hecho' ? `${chofer} lo marcó hecho.` : `No se pudo (${chofer}): ${porQue ?? ''}`.trim()]);
      }
      e.estado = nuevo; e.motivo = porQue;
      out.push({ id: `enc:${e.id}`, tipo: 'encargo', antes });
    } else if (prev.has(e.id) && e.estado !== antes && e.hecho_chofer === chofer) {
      // Si Logística lo cambió después (hecho_chofer queda vacío), queda como lo dejó Logística.
      stmts.push(db.prepare('UPDATE encargos SET estado = ?, motivo = NULL, hecho_chofer = NULL, hecho_at = NULL, updated_at = ? WHERE id = ?').bind(antes, ts, e.id));
      e.estado = antes; e.motivo = null;
    }
  }
  if (stmts.length) await db.batch(stmts);
  // Las muestras con el viaje hecho cambian de estado (muestras.ts, «Viajes»).
  if (nuevo === 'hecho') await viajesHechos(db, avisos.map(([e]) => e.id), chofer);
  for (const [e, detalle] of avisos) await avisarEncargo(db, [e.user_id], e.id, detalle, null);
  return out;
}

// ---------- Choferes y expresos ----------

export interface Transportista { id: number; nombre: string; tipo: 'chofer' | 'expreso'; direccion: string | null }
export async function listarTransportistas(db: D1Database) {
  return (await db.prepare('SELECT id, nombre, tipo, direccion FROM transportistas WHERE activo = 1 ORDER BY nombre').all<Transportista>()).results;
}
// Agrega un chofer o un expreso a la lista (o, si ya estaba, le cambia el tipo o la dirección y lo vuelve a activar).
export async function guardarTransportista(db: D1Database, ctx: Ctx, b: { nombre?: unknown; tipo?: unknown; direccion?: unknown }) {
  exigir(ctx);
  const nombre = String(b.nombre ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const tipo = b.tipo === 'expreso' ? 'expreso' : 'chofer';
  const direccion = tipo === 'expreso' ? String(b.direccion ?? '').replace(/\s+/g, ' ').trim().slice(0, 300) || null : null;
  if (nombre.length < 2) throw new HttpError(400, 'Escribí el nombre.');
  const todos = (await db.prepare('SELECT id, nombre FROM transportistas').all<{ id: number; nombre: string }>()).results;
  const ya = todos.find((x) => norm(x.nombre) === norm(nombre));
  if (ya) { await db.prepare('UPDATE transportistas SET nombre = ?, tipo = ?, direccion = COALESCE(?, direccion), activo = 1 WHERE id = ?').bind(nombre, tipo, direccion, ya.id).run(); return { id: ya.id, nombre, tipo }; }
  const r = await db.prepare('INSERT INTO transportistas (nombre, tipo, direccion, created_by) VALUES (?, ?, ?, ?) RETURNING id').bind(nombre, tipo, direccion, ctx.user.id).first<{ id: number }>();
  return { id: r!.id, nombre, tipo };
}
export async function quitarTransportista(db: D1Database, ctx: Ctx, id: number) {
  exigir(ctx);
  await db.prepare('UPDATE transportistas SET activo = 0 WHERE id = ?').bind(id).run();
  return { ok: true };
}

async function expresosDe(db: D1Database, claves: string[]) {
  const out = new Map<string, { expreso: string; guia: string | null }>();
  const unicas = [...new Set(claves)];
  if (!unicas.length) return out;
  const { results } = await db.prepare('SELECT clave, expreso, guia FROM entrega_expresos WHERE clave IN (SELECT value FROM json_each(?))').bind(JSON.stringify(unicas))
    .all<{ clave: string; expreso: string; guia: string | null }>();
  for (const r of results) out.set(r.clave, { expreso: r.expreso, guia: r.guia });
  return out;
}
// Una entrega va por expreso (o vuelve a ir directo, con `expreso` vacío). El número de guía se puede cargar después.
export async function guardarExpreso(db: D1Database, ctx: Ctx, b: { clave?: unknown; record_id?: unknown; expreso?: unknown; guia?: unknown }) {
  exigir(ctx);
  const clave = String(b.clave ?? '');
  if (!/^p:[\w-]+(:\d+)?$/.test(clave)) throw new HttpError(400, 'Solo una entrega puede ir por expreso.');
  const expreso = String(b.expreso ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!expreso) { await db.prepare('DELETE FROM entrega_expresos WHERE clave = ?').bind(clave).run(); return { ok: true }; }
  await db.prepare('INSERT OR REPLACE INTO entrega_expresos (clave, record_id, expreso, guia, user_id, at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(clave, Number(b.record_id) || null, expreso, String(b.guia ?? '').trim().slice(0, 80) || null, ctx.user.id, now()).run();
  return { ok: true };
}

// Una entrega al interior con el expreso elegido desde la semana (la misma fila que «Mandar por expreso»).
async function db_expreso(db: D1Database, ctx: Ctx, p: Parada, expreso: string) {
  await db.prepare('INSERT OR REPLACE INTO entrega_expresos (clave, record_id, expreso, guia, user_id, at) VALUES (?, ?, ?, (SELECT guia FROM entrega_expresos WHERE clave = ?), ?, ?)')
    .bind(p.clave, p.record_id, expreso, p.clave, ctx.user.id, now()).run();
}

// «Lo lleva el chofer» (`directo` true) o «Va por expreso» (false) en una entrega al interior (pedido de Rodrigo del
// 21/12/2026). Con true entra en el recorrido como cualquier parada; con false vuelve a «Van por expreso».
export async function guardarInterior(db: D1Database, ctx: Ctx, b: { clave?: unknown; directo?: unknown }) {
  exigir(ctx);
  const clave = String(b.clave ?? '').trim();
  if (!/^p:[\w-]+(:\d+)?$/.test(clave)) throw new HttpError(400, 'Solo una entrega puede ir al interior.');
  if (b.directo === true) await db.prepare('INSERT OR REPLACE INTO entrega_directo (clave, user_id, at) VALUES (?, ?, ?)').bind(clave, ctx.user.id, now()).run();
  else if (b.directo === false) await db.prepare('DELETE FROM entrega_directo WHERE clave = ?').bind(clave).run();
  else throw new HttpError(400, 'Falta directo: true (lo lleva el chofer) o false (va por expreso).');
  return { ok: true };
}

// Las entregas al interior (pedido de Rodrigo del 21/12/2026): las que no van por expreso y quedan más lejos que
// `interior_km` (en línea recta) del depósito más cercano. Sin «Lo lleva el chofer», salen de los recorridos.
async function marcarInterior(db: D1Database, paradas: Parada[], cfg: CronogramaConfig, geo: Map<string, { lat: number; lng: number } | null>) {
  if (!cfg.interior_km) return;
  const depositos = cfg.bases.map((x) => geo.get(claveDireccion(x.direccion))).filter((g): g is { lat: number; lng: number } => !!g);
  if (!depositos.length) return;
  const lejos = paradas.filter((p) => /^p:/.test(p.clave) && !p.expreso && p.lat != null && p.lng != null && p.movimientos.some((m) => m.tipo === 'entrega'));
  if (!lejos.length) return;
  const directos = new Set((await db.prepare('SELECT clave FROM entrega_directo WHERE clave IN (SELECT value FROM json_each(?))').bind(JSON.stringify(lejos.map((p) => p.clave)))
    .all<{ clave: string }>()).results.map((x) => x.clave));
  for (const p of lejos) {
    const km = Math.min(...depositos.map((d) => distanciaKm(d, { lat: p.lat!, lng: p.lng! })));
    if (km <= cfg.interior_km) continue;
    if (directos.has(p.clave)) p.lleva_chofer = true;
    else p.interior = { km: Math.round(km) };
  }
}

// Los expresos de la libreta de direcciones (lugares de tipo expreso), con su dirección: se pueden elegir en «Elegir
// expreso» aunque no estén en la lista de choferes y expresos. Al elegirlo, la parada va a esa dirección (rutaDelDia la
// busca en la libreta por el nombre). Van todos: con un tope de 80, los últimos por orden alfabético no se podían elegir
// ni proponer (visto el 22/12/2026 con la libreta real). El 1000 es solo una red.
export async function expresosDeLibreta(db: D1Database): Promise<ExpresoLibreta[]> {
  const { results } = await db.prepare("SELECT id, nombre, direccion, localidad, zona, provincia, horario, destinos, sin_probar FROM lugares WHERE activo = 1 AND tipo = 'expreso' ORDER BY nombre LIMIT 1000")
    .all<{ id: number; nombre: string; direccion: string | null; localidad: string | null; zona: string | null; provincia: string | null; horario: string | null; destinos: string | null; sin_probar: number }>();
  return results.map((l) => ({ id: l.id, nombre: l.nombre, sin_probar: !!l.sin_probar, direccion: l.direccion ? direccionLugar(l) : null, horario: l.horario, destinos: leerDestinos(l.destinos) }));
}
export interface ExpresoLibreta { id: number; nombre: string; direccion: string | null; horario: string | null; destinos: DestinoExpreso[]; sin_probar: boolean }
export interface ExpresoPropuesto { nombre: string; motivo: string; horario: string | null; sin_probar: boolean }

// El expreso propuesto de cada entrega al interior (pedido de Rodrigo del 21/12/2026): primero el último expreso con el
// que se le mandó a esa empresa (entrega_expresos de otro pedido suyo); si no hay, el de la agenda que lleva a esa ciudad
// o provincia (el destino más específico gana: «Río Cuarto» antes que «Córdoba»). Los «sin probar» van después de todos
// los conocidos, aunque nombren la localidad (pedido del 24/12/2026): si hay uno conocido, el mejor sin probar queda en
// `expreso_sin_probar`, como segunda opción; si no hay, es el propuesto, con la marca.
async function proponerExpresos(db: D1Database, paradas: Parada[], libreta: ExpresoLibreta[]) {
  if (!paradas.length) return;
  const empresas = [...new Set(paradas.map((p) => p.company_id).filter((x): x is number => !!x))];
  const ultimo = new Map<number, { expreso: string; at: string }>();
  if (empresas.length) {
    const { results } = await db.prepare(`SELECT x.expreso, x.at, x.company_id FROM (SELECT e.expreso, e.at, (SELECT c.id FROM associations s
        JOIN records c ON c.id = CASE WHEN s.from_id = e.record_id THEN s.to_id ELSE s.from_id END AND c.object_type = 'company' AND c.archived = 0
        WHERE s.from_id = e.record_id OR s.to_id = e.record_id ORDER BY s.is_primary DESC LIMIT 1) AS company_id
      FROM entrega_expresos e WHERE e.record_id IS NOT NULL AND e.clave NOT IN (SELECT value FROM json_each(?2))) x
      WHERE x.company_id IN (SELECT value FROM json_each(?1)) ORDER BY x.at DESC`)
      .bind(JSON.stringify(empresas), JSON.stringify(paradas.map((p) => p.clave))).all<{ expreso: string; at: string; company_id: number }>();
    for (const r of results) if (!ultimo.has(r.company_id)) ultimo.set(r.company_id, r);
  }
  const deLibreta = (nombre: string) => libreta.find((l) => norm(l.nombre) === norm(nombre));
  const agenda = libreta.filter((l) => l.destinos.length);
  for (const p of paradas) {
    const u = p.company_id ? ultimo.get(p.company_id) : undefined;
    if (u) {
      const l = deLibreta(u.expreso);
      p.expreso_propuesto = { nombre: u.expreso, motivo: `El último envío a esta empresa fue por ${u.expreso} (${fechaCorta(u.at)}).`, horario: l?.horario ?? null, sin_probar: !!l?.sin_probar };
    }
    if (!p.direccion) continue;
    const dir = p.direccion;
    // El destino más específico gana: una localidad antes que una provincia entera.
    const mejorDe = (ls: ExpresoLibreta[]): ExpresoPropuesto | null => {
      let mejor: { l: ExpresoLibreta; destino: DestinoExpreso; puntaje: number } | null = null;
      for (const l of ls) { const d = destinoDeDireccion(dir, l.destinos); if (d && (!mejor || d.puntaje > mejor.puntaje)) mejor = { l, ...d }; }
      return mejor && { nombre: mejor.l.nombre, motivo: `Según la agenda, lleva a ${textoDestino(mejor.destino)}.`, horario: mejor.l.horario, sin_probar: mejor.l.sin_probar };
    };
    p.expreso_propuesto ??= mejorDe(agenda.filter((l) => !l.sin_probar));
    const nuevo = mejorDe(agenda.filter((l) => l.sin_probar));
    if (!nuevo) continue;
    if (!p.expreso_propuesto) p.expreso_propuesto = nuevo;
    else if (norm(p.expreso_propuesto.nombre) !== norm(nuevo.nombre)) p.expreso_sin_probar = nuevo;
  }
}
const fechaCorta = (iso: string) => { const [, m, d] = iso.slice(0, 10).split('-'); return `${Number(d)}/${Number(m)}`; };

// ---------- La libreta de direcciones ----------

export interface Lugar { id: number; nombre: string; direccion: string | null; localidad: string | null; provincia?: string | null; zona: string | null; horario: string | null; telefono: string | null; contacto: string | null; observaciones: string | null; coordinacion: string | null }
export const infoLugar = (l: Lugar): LugarInfo => ({ nombre: l.nombre, horario: l.horario, telefono: l.telefono, contacto: l.contacto, observaciones: l.observaciones, coordinacion: l.coordinacion });

// La dirección completa de un lugar: la calle, la localidad y, si es del conurbano, la provincia.
// La provincia, si la tiene (la completa la IA o se carga a mano), va al final; si no, se deduce de la zona.
export function direccionLugar(l: { direccion: string | null; localidad: string | null; zona: string | null; provincia?: string | null }) {
  const dir = String(l.direccion ?? '').replace(/\s+/g, ' ').trim();
  const loc = String(l.localidad ?? '').replace(/\s+/g, ' ').trim(), zona = norm(String(l.zona ?? ''));
  const prov = String(l.provincia ?? '').replace(/\s+/g, ' ').trim();
  const partes = [dir];
  if (loc && !norm(dir).includes(norm(loc))) partes.push(loc);
  const caba = zona === 'caba' || norm(loc) === 'caba' || /ciudad autonoma|^caba$|capital federal/.test(norm(prov));
  if (caba && !/\bcaba\b/i.test(partes.join(' '))) partes.push('CABA');
  else if (!caba && prov && !norm(partes.join(' ')).includes(norm(prov))) partes.push(prov);
  else if (!caba && !prov && ['norte', 'oeste', 'sur', 'noroeste'].includes(zona)) partes.push('Buenos Aires');
  return partes.filter(Boolean).join(', ');
}
// Calle y altura, para reconocer la misma dirección escrita distinto: sin localidad, artículos, piso ni puntuación
// («Av. Del Libertador 1855, Vicente López» y «AV LIBERTADOR 1855» dan lo mismo). Vacío si no tiene altura.
export function claveCalle(direccion: string) {
  const k = claveDireccion(direccion.split(',')[0]).replace(/\b(del|de|la|las|los|el|cp)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const m = k.match(/^(.*?\D)\s*(\d{1,6})\b/);
  return m && m[1].trim().length > 2 ? `${m[1].trim()} ${m[2]}` : '';
}
// Los nombres con los que se reconoce un lugar o una empresa: entero, sin lo que está entre paréntesis o después de un
// guion, cada parte de «A / B», y la primera palabra si es larga («NESTLE ARGENTINA S.A.» también es «nestle»). La
// primera palabra va además con «~» adelante: así se guarda en la libreta («NESTLE FLORENCIA» es «~nestle») sin que
// cuente como llamarse igual.
export function clavesDeNombre(nombre: string, conPrimera = false) {
  const out = new Set<string>();
  const base = nombre.replace(/\(.*?\)|\(.*$/g, ' ').split(/\s+-\s+/)[0];
  for (const parte of [nombre, base, ...base.split('/')]) { const k = claveProveedor(parte); if (k.length > 2) out.add(k); }
  if (conPrimera) { const p = norm(base).split(/[^a-z0-9]+/).filter(Boolean)[0] ?? ''; if (p.length >= 5) { out.add(p); out.add(`~${p}`); } }
  return [...out];
}
// De varios lugares con el mismo nombre, el que se usa solo: si hay uno, ese; si todos son la misma dirección, el primero;
// si uno solo es el depósito, ese. Si no, ninguno (se elige a mano en la parada).
export function unicoLugar(ls: Lugar[]): Lugar | null {
  const con = ls.filter((l) => l.direccion && claveCalle(l.direccion));
  if (!con.length) return null;
  if (new Set(con.map((l) => claveCalle(l.direccion!))).size === 1) return con[0];
  const depo = con.filter((l) => /dep[oó]sito/i.test(l.nombre));
  return depo.length === 1 ? depo[0] : null;
}
// Los lugares de la libreta para cada nombre. `exactos`: se llaman igual (sirven para usar la dirección sola).
// `parecidos`: además los que empiezan con la misma palabra («NESTLE ARGENTINA S.A.» → todos los «NESTLE…»): solo se
// ofrecen para elegir, nunca se usan solos.
export async function lugaresPara(db: D1Database, nombres: string[]) {
  const out = new Map<string, { exactos: Lugar[]; parecidos: Lugar[] }>();
  const claves = new Map(nombres.map((n) => [n, { exactas: clavesDeNombre(n), todas: clavesDeNombre(n, true) }]));
  const todas = [...new Set([...claves.values()].flatMap((c) => c.todas))];
  if (!todas.length) return out;
  const { results } = await db.prepare(`SELECT c.clave, l.* FROM lugares_claves c JOIN lugares l ON l.id = c.lugar_id WHERE c.clave IN (SELECT value FROM json_each(?))`)
    .bind(JSON.stringify(todas)).all<Lugar & { clave: string }>();
  const sinRepetir = (ls: Lugar[]) => [...new Map(ls.map((r) => [r.id, r])).values()];
  for (const [n, k] of claves) out.set(n, { exactos: sinRepetir(results.filter((r) => k.exactas.includes(r.clave))), parecidos: sinRepetir(results.filter((r) => k.todas.includes(r.clave))) });
  return out;
}
export async function lugaresPorDireccion(db: D1Database, direcciones: string[]) {
  const claves = [...new Set(direcciones.map(claveCalle).filter(Boolean))];
  const out = new Map<string, Lugar>();
  if (!claves.length) return out;
  const { results } = await db.prepare('SELECT * FROM lugares WHERE activo = 1 AND clave_dir IN (SELECT value FROM json_each(?)) ORDER BY (horario IS NOT NULL) + (observaciones IS NOT NULL) DESC')
    .bind(JSON.stringify(claves)).all<Lugar & { clave_dir: string }>();
  for (const l of results) if (!out.has(l.clave_dir)) out.set(l.clave_dir, l);
  return out;
}

// Buscar en la libreta, para elegir la dirección de una parada. Primero los lugares de ese cliente o proveedor.
export async function buscarLugares(db: D1Database, q: string, de = '') {
  const texto = norm(q).replace(/[%_]/g, ' ').trim();
  const sugeridos = de ? (await lugaresPara(db, [de])).get(de)?.parecidos ?? [] : [];
  const encontrados = texto.length >= 2 ? (await db.prepare(`SELECT * FROM lugares WHERE activo = 1 AND direccion IS NOT NULL AND (${sinTildesSql('nombre')} LIKE ?1 OR ${sinTildesSql('direccion')} LIKE ?1 OR ${sinTildesSql('localidad')} LIKE ?1)
      ORDER BY (${sinTildesSql('nombre')} LIKE ?2) DESC, nombre LIMIT 25`).bind(likeContiene(texto), likeEmpieza(texto)).all<Lugar>()).results : [];
  const vistos = new Set<number>();
  return { lugares: [...(texto ? [] : sugeridos), ...encontrados, ...(texto ? sugeridos : [])].filter((l) => l.direccion && !vistos.has(l.id) && (vistos.add(l.id), true)).slice(0, 25)
    .map((l) => ({ id: l.id, nombre: l.nombre, direccion: direccionLugar(l), horario: l.horario, contacto: l.contacto, observaciones: l.observaciones })) };
}

// CSV con comillas, comas y saltos de línea dentro de una celda.
export function leerCsv(texto: string): string[][] {
  const filas: string[][] = [];
  let fila: string[] = [], celda = '', comillas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (comillas) {
      if (c === '"' && texto[i + 1] === '"') { celda += '"'; i++; } else if (c === '"') comillas = false; else celda += c;
    } else if (c === '"') comillas = true;
    else if (c === ',') { fila.push(celda); celda = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && texto[i + 1] === '\n') i++; fila.push(celda); celda = ''; filas.push(fila); fila = []; }
    else celda += c;
  }
  if (celda || fila.length) { fila.push(celda); filas.push(fila); }
  return filas;
}

interface LugaresConfig { url: string; at: number; filas: number; error?: string | null; intento?: number }
export async function lugaresConfig(db: D1Database): Promise<LugaresConfig> {
  const r = await db.prepare("SELECT value FROM settings WHERE key = 'lugares'").first<{ value: string }>();
  try { const c = r ? JSON.parse(r.value) : {}; return { url: String(c.url ?? ''), at: Number(c.at) || 0, filas: Number(c.filas) || 0, error: c.error ?? null, intento: Number(c.intento) || 0 }; } catch { return { url: '', at: 0, filas: 0 }; }
}
// La planilla tiene que ser una hoja de Google publicada como CSV.
const urlValida = (env: Env, url: string) => /^https:\/\/docs\.google\.com\/spreadsheets\/.+output=csv/.test(url) || (!!env.LUGARES_CSV_URL && url === env.LUGARES_CSV_URL);

// Copia la planilla a la libreta. Desde Recorridos (pedido de Rodrigo del 13/11/2026) la libreta es del Hub: cada lugar
// tiene su id para siempre (los encargos lo nombran), así que la copia ya no la borra entera. Suma los lugares nuevos y
// actualiza los que ya estaban (los reconoce por nombre y dirección); lo que se creó en el Hub queda, lo que se corrigió en
// el Hub la planilla ya no lo pisa, y lo que la planilla sacó queda inactivo. `forzar`: ahora; si no, una vez por día, y
// solo cuando la usa alguien que edita (o cuando todavía no se copió nunca). Si la planilla no se puede leer o viene
// vacía, queda la copia anterior.
export const clavePlanilla = (nombre: string, direccion: string | null) => `${norm(nombre).replace(/\s+/g, ' ')}|${claveDireccion(direccion ?? '')}`;
export async function actualizarLugares(env: Env, puede: boolean, forzar = false) {
  const db = env.DB;
  const cfg = await lugaresConfig(db);
  const url = env.LUGARES_CSV_URL || cfg.url;
  // Nunca se copió (por ejemplo, recién migrada): la copia la dispara cualquiera, pero si falló se reintenta en una hora.
  const nunca = !cfg.filas && Date.now() - (cfg.intento ?? 0) > 3_600_000;
  if (!url || (!forzar && !nunca && (!puede || Date.now() - cfg.at < 86_400_000))) return cfg;
  const guardar = (c: LugaresConfig) => db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('lugares', ?)").bind(JSON.stringify(c)).run().then(() => c);
  try {
    if (!urlValida(env, url)) throw new Error('La dirección tiene que ser la de una hoja de Google publicada como CSV.');
    const res = await fetch(url, { redirect: 'follow' });
    if (!res.ok) throw new Error(`La planilla contestó HTTP ${res.status}.`);
    const filas = leerCsv(await res.text());
    const cab = (filas.shift() ?? []).map((h) => norm(h));
    const col = (re: RegExp) => cab.findIndex((h) => re.test(h));
    const I = { nombre: col(/proveedor|nombre|lugar|cliente/), direccion: col(/direcc/), horario: col(/atencion|horario/), telefono: col(/telefono/), localidad: col(/localidad/), zona: col(/zona/),
      c1: col(/contacto 1|^contacto/), c2: col(/contacto 2/), obs: col(/observ/), coord: col(/coordinac/) };
    if (I.nombre < 0 || I.direccion < 0) throw new Error('La planilla no tiene las columnas PROVEEDOR y DIRECCION.');
    const t = (f: string[], i: number, max = 600) => (i < 0 ? null : String(f[i] ?? '').replace(/\s+/g, ' ').trim().slice(0, max) || null);
    const vistos = new Set<string>();
    const lugares = filas.map((f) => ({ nombre: t(f, I.nombre, 160), direccion: t(f, I.direccion, 300), localidad: t(f, I.localidad, 80), zona: t(f, I.zona, 40), horario: t(f, I.horario, 160),
      telefono: t(f, I.telefono, 60), contacto: [t(f, I.c1, 80), t(f, I.c2, 80)].filter(Boolean).join(' / ') || null, observaciones: t(f, I.obs), coordinacion: t(f, I.coord, 1200) }))
      .filter((l): l is typeof l & { nombre: string } => !!l.nombre)
      // Dos filas con el mismo nombre y la misma dirección son el mismo lugar: vale la primera.
      // La localidad como en el listado de Georef, y la provincia que sale de ella o de la zona (normalizarUbicacion).
      .map((l) => ({ ...l, ...normalizarUbicacion(l), clave: clavePlanilla(l.nombre, l.direccion), clave_dir: l.direccion ? claveCalle(l.direccion) || null : null }))
      .filter((l) => !vistos.has(l.clave) && (vistos.add(l.clave), true));
    if (lugares.length < 1) throw new Error('La planilla vino vacía.');
    const copia = Date.now();
    // De a muchas filas por consulta (un JSON con todas): son miles de lugares. Lo corregido en el Hub no se pisa.
    const stmts: D1PreparedStatement[] = [];
    for (let i = 0; i < lugares.length; i += 400) {
      stmts.push(db.prepare(`INSERT INTO lugares (nombre, direccion, localidad, provincia, zona, horario, telefono, contacto, observaciones, coordinacion, clave_dir, clave_planilla, origen, activo, visto, updated_at)
        SELECT json_extract(value, '$.nombre'), json_extract(value, '$.direccion'), json_extract(value, '$.localidad'), json_extract(value, '$.provincia'), json_extract(value, '$.zona'), json_extract(value, '$.horario'),
          json_extract(value, '$.telefono'), json_extract(value, '$.contacto'), json_extract(value, '$.observaciones'), json_extract(value, '$.coordinacion'), json_extract(value, '$.clave_dir'),
          json_extract(value, '$.clave'), 'planilla', 1, ?2, ?3
        FROM json_each(?1) WHERE true
        ON CONFLICT(clave_planilla) DO UPDATE SET visto = excluded.visto, activo = CASE WHEN lugares.editado = 1 THEN lugares.activo ELSE 1 END,
          nombre = CASE WHEN lugares.editado = 1 THEN lugares.nombre ELSE excluded.nombre END,
          direccion = CASE WHEN lugares.editado = 1 THEN lugares.direccion ELSE excluded.direccion END,
          localidad = CASE WHEN lugares.editado = 1 THEN lugares.localidad ELSE excluded.localidad END,
          provincia = CASE WHEN lugares.editado = 1 THEN lugares.provincia ELSE COALESCE(excluded.provincia, lugares.provincia) END,
          zona = CASE WHEN lugares.editado = 1 THEN lugares.zona ELSE excluded.zona END,
          horario = CASE WHEN lugares.editado = 1 THEN lugares.horario ELSE excluded.horario END,
          telefono = CASE WHEN lugares.editado = 1 THEN lugares.telefono ELSE excluded.telefono END,
          contacto = CASE WHEN lugares.editado = 1 THEN lugares.contacto ELSE excluded.contacto END,
          observaciones = CASE WHEN lugares.editado = 1 THEN lugares.observaciones ELSE excluded.observaciones END,
          coordinacion = CASE WHEN lugares.editado = 1 THEN lugares.coordinacion ELSE excluded.coordinacion END,
          clave_dir = CASE WHEN lugares.editado = 1 THEN lugares.clave_dir ELSE excluded.clave_dir END`)
        .bind(JSON.stringify(lugares.slice(i, i + 400)), copia, now()));
    }
    // Lo que la planilla ya no tiene (y nadie corrigió en el Hub) deja de ofrecerse.
    stmts.push(db.prepare("UPDATE lugares SET activo = 0 WHERE origen = 'planilla' AND editado = 0 AND (visto IS NULL OR visto <> ?)").bind(copia));
    // Todo junto: si algo falla, queda la libreta como estaba.
    await db.batch(stmts);
    await reindexarLugares(db);
    return await guardar({ url: cfg.url, at: Date.now(), filas: lugares.length, error: null });
  } catch (e) {
    console.error('cronograma: libreta', (e as Error).message);
    // Se anota el intento: no se reintenta en cada apertura de la ruta, sino en una hora.
    return await guardar({ ...cfg, at: forzar ? cfg.at : Date.now() - 82_800_000, intento: Date.now(), error: (e as Error).message.slice(0, 200) });
  }
}
// Los nombres con los que se reconoce cada lugar activo (lugares_claves), de nuevo. Con `ids`, solo esos (un lugar que se
// creó o se corrigió en el Hub).
export async function reindexarLugares(db: D1Database, ids?: number[]) {
  const ls = ids
    ? (await db.prepare('SELECT id, nombre, activo FROM lugares WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids)).all<{ id: number; nombre: string; activo: number }>()).results
    : (await db.prepare('SELECT id, nombre, activo FROM lugares WHERE activo = 1').all<{ id: number; nombre: string; activo: number }>()).results;
  const pares = ls.filter((l) => l.activo).flatMap((l) => [...new Set([...clavesDeNombre(l.nombre), ...clavesDeNombre(l.nombre, true).filter((x) => x.startsWith('~'))])].map((k) => [k, l.id]));
  const stmts: D1PreparedStatement[] = [ids
    ? db.prepare('DELETE FROM lugares_claves WHERE lugar_id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids))
    : db.prepare('DELETE FROM lugares_claves')];
  for (let i = 0; i < pares.length; i += 2000) {
    stmts.push(db.prepare(`INSERT OR IGNORE INTO lugares_claves (clave, lugar_id) SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?)`)
      .bind(JSON.stringify(pares.slice(i, i + 2000))));
  }
  await db.batch(stmts);
}
export async function guardarLugaresConfig(env: Env, b: { url?: unknown }) {
  const url = String(b.url ?? '').trim();
  if (!urlValida(env, url)) throw new HttpError(400, 'Pegá el link de la hoja de Google publicada como CSV (Archivo → Compartir → Publicar en la web → CSV).');
  const cfg = await lugaresConfig(env.DB);
  await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('lugares', ?)").bind(JSON.stringify({ ...cfg, url })).run();
  return actualizarLugares(env, true, true);
}
