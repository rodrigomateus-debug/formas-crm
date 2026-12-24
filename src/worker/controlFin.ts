import type { Ctx, Env } from './env';
import { HttpError } from './env';
import { Budget } from './budget';
import { STAGE, usuarioPorNombre } from './clickup';
import { hoyBsAs, sumarDias } from './cronograma';
import { finnegansToken } from './finnegans';
import { Meta } from './meta';
import { montosDesdePedidos } from './montos';
import { llavePedido, UNIDAD, vaAlHubDeSoutex, type PedidoFin } from './pedidosfin';
import { resolverEmpresa, soloNumeros } from './razones';
import { createRecord, updateRecord } from './records';
import { porTramos } from './sincroPedido';
import { numeroPdv, vincularPedido } from './vinculos';
import { pedidosNuevos, totalesPorPedido, vendedoresPorPedido } from '../../scripts/pedidos-totales.mjs';

// Control 1 a 1 de los pedidos del Hub contra los de Finnegans (pedido del 23/12/2026: «fijate que coincidan 1 a 1»). Lee el
// informe de pedidos de venta de Formas Publicitarias y FP DEMO de un período corto y dice qué pedidos coinciden, cuáles
// están en el Hub sin su pedido de Finnegans, cuáles faltan y cuáles sobran. Solo administradores.
//
// Con el control a la vista se puede, y nada de esto pasa solo:
// - Enlazar: a un pedido del Hub sin pedido de Finnegans se le pone el suyo. El número, el total, la fecha y la razón social
//   que valen son los de Finnegans. No cambia la etapa, ni el lugar del pedido en las listas (la fecha de modificación).
// - Traer: dar de alta un pedido viejo que nunca entró. Entra «Entregado», con la fecha del pedido de Finnegans, así que no
//   arma PDV en Producción ni crea tareas, avisos ni festejos. Los de los últimos 30 días no se traen por acá: entran solos.
// - Corregir el cliente: a un pedido ya enlazado se le pone la razón social y el CUIT de Finnegans. Los cambios de ahora entran
//   solos (cambiosFinnegans.ts, aplicarRazones); esto es para los que cambiaron allá antes de que el Hub los mirara.
//
// Finnegans cobra por consulta: cada control son 3 (el token y un informe por empresa).

const EMPRESAS = ['EMPRE01', '7'];
const MAX_DIAS = 31;
export const DIAS_RECIENTES = 30;
const MAX_POR_VEZ = 40;

interface DelHub { id: number; name: string; pedido: string | null; pdv: string | number | null; unidad: string | null; total: number | null; etapa: string | null; fecha: string | null; updated_at: string; razon: string | null; cuit: string | null }
interface DeFinnegans { pedido: string; cliente: string; fecha: string; total: number | null; vendedor: string | null }
export interface Control {
  desde: string; hasta: string; en_finnegans: number; enlazados: number;
  sin_enlace: Array<DeFinnegans & { id: number; nombre: string; total_hub: number | null; monto_distinto: boolean }>;
  faltan: Array<DeFinnegans & { reciente: boolean }>;
  monto_distinto: Array<DeFinnegans & { id: number; total_hub: number | null }>;
  // Enlazados con un CUIT que no es el del pedido en Finnegans (con los dos cargados).
  cliente_distinto: Array<DeFinnegans & { id: number; cuit: string; cliente_hub: string | null; cuit_hub: string }>;
  anulados_solo_en_hub: Array<DeFinnegans & { id: number; nombre: string }>;
  sobran: Array<{ id: number; nombre: string; pedido: string; fecha: string | null }>;
  // Los que maneja Soutex: no cuentan en lo demás. Con `id`, los que están en el Hub (no deberían).
  de_soutex: Array<DeFinnegans & { id: number | null }>;
}

const DIA = /^\d{4}-\d{2}-\d{2}$/;
function periodo(desde: unknown, hasta: unknown) {
  const d = String(desde ?? ''), h = String(hasta ?? '');
  const valido = (x: string) => DIA.test(x) && !Number.isNaN(Date.parse(`${x}T12:00:00Z`));
  if (!valido(d) || !valido(h) || d > h) throw new HttpError(400, 'Elegí el período: desde y hasta, como AAAA-MM-DD.');
  if (sumarDias(d, MAX_DIAS - 1) < h) throw new HttpError(400, `El período puede ser de hasta ${MAX_DIAS} días.`);
  return { desde: d, hasta: h };
}

async function leerFinnegans(env: Env, desde: string, hasta: string) {
  const b = Budget.of(env);
  try {
    const token = await finnegansToken(env, b);
    if (!token) throw new HttpError(503, 'Falta conectar Finnegans (FINNEGANS_CLIENT_ID y FINNEGANS_CLIENT_SECRET).');
    const filas: Array<Array<Record<string, any>>> = [];
    for (const emp of EMPRESAS) filas.push(await porTramos(env, token, b, 'AnalisisdePedidosdeVentaPorProducto', { PARAMWEBREPORT_Empresa: emp }, desde, hasta));
    // Si un número estuviera en las dos empresas, vale el de Formas (como en la corrida de cada hora).
    const pedidos: Record<string, PedidoFin> = { ...pedidosNuevos(filas[1], desde), ...pedidosNuevos(filas[0], desde) };
    return { pedidos, totales: totalesPorPedido(filas) as Record<string, number>, vendedores: vendedoresPorPedido(filas) as Record<string, string> };
  } catch (e) {
    if (e instanceof HttpError) throw e;
    const msg = (e as Error).message;
    throw new HttpError(502, `No se pudo leer Finnegans: ${/network connection lost|fetch failed|connect/i.test(msg) ? 'no contestó' : msg}. Probá de nuevo en un minuto.`);
  }
}
type Leido = Awaited<ReturnType<typeof leerFinnegans>>;

const delHub = async (db: D1Database) => (await db.prepare(`SELECT id, name, updated_at, json_extract(props, '$.pedido_finnegans') AS pedido, json_extract(props, '$.pdv_finnegans') AS pdv,
    json_extract(props, '$.unidad_de_negocio') AS unidad, json_extract(props, '$.hs_total_price') AS total, json_extract(props, '$.hs_pipeline_stage') AS etapa,
    json_extract(props, '$.fecha_pedido') AS fecha, json_extract(props, '$.razon_social') AS razon, json_extract(props, '$.cuit') AS cuit FROM records WHERE object_type = 'order' AND archived = 0`).all<DelHub>()).results;

const distinto = (a: number | null, b: number | null) => a != null && b != null && Math.abs(Number(a) - Number(b)) > Math.max(5, Math.abs(Number(b)) * 0.01);
const unidadDe = (clave: string) => UNIDAD[clave.split(' - ')[0]];

function comparar(hub: DelHub[], leido: Leido, desde: string, hasta: string): Control {
  const { pedidos, totales, vendedores } = leido;
  const porClave = new Map<string, DelHub>();
  const sueltos = new Map<number, DelHub[]>();
  for (const r of hub) {
    const c = llavePedido(r.pedido);
    if (c) { porClave.set(c, r); continue; }
    const n = numeroPdv(r.pdv);
    if (n) sueltos.set(n, [...(sueltos.get(n) ?? []), r]);
  }
  const reciente = sumarDias(hoyBsAs(), -DIAS_RECIENTES);
  const out: Control = { desde, hasta, en_finnegans: 0, enlazados: 0, sin_enlace: [], faltan: [], monto_distinto: [], cliente_distinto: [], anulados_solo_en_hub: [], sobran: [], de_soutex: [] };
  for (const [clave, p] of Object.entries(pedidos)) {
    const f: DeFinnegans = { pedido: clave, cliente: p.cliente ?? '', fecha: p.fecha ?? '', total: totales[clave] ?? null, vendedor: vendedores[clave] ?? (p.vendedor || null) };
    const ya = porClave.get(clave);
    if (vaAlHubDeSoutex(p)) { out.de_soutex.push({ ...f, id: ya?.id ?? null }); continue; }
    out.en_finnegans++;
    if (ya) {
      out.enlazados++;
      if (ya.etapa === STAGE.anulado) out.anulados_solo_en_hub.push({ ...f, id: ya.id, nombre: ya.name });
      else if (distinto(ya.total, f.total)) out.monto_distinto.push({ ...f, id: ya.id, total_hub: ya.total });
      const cuit = soloNumeros(p.cuit), cuitHub = soloNumeros(ya.cuit);
      if (cuit.length === 11 && cuitHub && cuit !== cuitHub) out.cliente_distinto.push({ ...f, id: ya.id, cuit, cliente_hub: ya.razon, cuit_hub: cuitHub });
      continue;
    }
    // El mismo número, todavía sin su pedido de Finnegans y de la misma unidad (o sin unidad). Cada unidad tiene su numeración.
    const iguales = (sueltos.get(Number(clave.split(' - ')[1])) ?? []).filter((r) => !r.unidad || r.unidad.toUpperCase() === unidadDe(clave));
    if (iguales.length) for (const r of iguales) out.sin_enlace.push({ ...f, id: r.id, nombre: r.name, total_hub: r.total, monto_distinto: distinto(r.total, f.total) });
    else out.faltan.push({ ...f, reciente: f.fecha > reciente });
  }
  for (const [clave, r] of porClave) {
    if (!pedidos[clave] && r.etapa !== STAGE.anulado && r.fecha && r.fecha >= desde && r.fecha <= hasta) out.sobran.push({ id: r.id, nombre: r.name, pedido: clave, fecha: r.fecha });
  }
  return out;
}

export async function controlPedidos(env: Env, q: { desde?: unknown; hasta?: unknown }): Promise<Control> {
  const { desde, hasta } = periodo(q.desde, q.hasta);
  const leido = await leerFinnegans(env, desde, hasta);
  return comparar(await delHub(env.DB), leido, desde, hasta);
}

export interface Aplicar { desde?: unknown; hasta?: unknown; enlazar?: Array<{ id?: number; pedido?: string }>; traer?: string[]; corregir_cliente?: string[] }
export interface Aplicado { enlazados: Array<{ id: number; pedido: string }>; traidos: Array<{ id: number; pedido: string; negocio: number | null }>;
  clientes: Array<{ id: number; pedido: string; antes: string | null; cuit_antes: string | null; ahora: string; cuit: string }>; no: Array<{ id?: number; pedido: string; motivo: string }> }

export async function aplicarControl(env: Env, ctx: Ctx, body: Aplicar): Promise<Aplicado> {
  const { desde, hasta } = periodo(body.desde, body.hasta);
  const enlazar = Array.isArray(body.enlazar) ? body.enlazar : [];
  const traer = Array.isArray(body.traer) ? body.traer : [];
  const corregir = Array.isArray(body.corregir_cliente) ? body.corregir_cliente : [];
  if (!enlazar.length && !traer.length && !corregir.length) throw new HttpError(400, 'Decí qué pedidos enlazar (enlazar: [{id, pedido}]), traer (traer: ["PEDVTAFP - 123"]) o corregir (corregir_cliente: ["PEDVTAFP - 123"]).');
  if (enlazar.length + traer.length + corregir.length > MAX_POR_VEZ) throw new HttpError(400, `Hasta ${MAX_POR_VEZ} pedidos por vez.`);
  const db = env.DB;
  const { pedidos, totales, vendedores } = await leerFinnegans(env, desde, hasta);
  const fin: Ctx = { ...ctx, source: 'finnegans', sourceDetail: 'Control 1 a 1' };
  const out: Aplicado = { enlazados: [], traidos: [], clientes: [], no: [] };
  // Lo que dice Finnegans del pedido: es lo que vale.
  const datos = (clave: string): Record<string, unknown> => {
    const p = pedidos[clave];
    const cuit = soloNumeros(p.cuit);
    const razon = String(p.cliente ?? '').trim();
    return {
      pedido_finnegans: clave, pdv_finnegans: clave.split(' - ')[1], unidad_de_negocio: unidadDe(clave), fecha_pedido: p.fecha,
      ...(totales[clave] != null ? { hs_total_price: totales[clave], hs_currency_code: 'ARS' } : {}),
      ...(razon ? { razon_social: razon } : {}), ...(cuit.length === 11 ? { cuit } : {}),
    };
  };

  for (const e of enlazar) {
    const id = Number(e?.id);
    const clave = llavePedido(e?.pedido) ?? '';
    const no = (motivo: string) => out.no.push({ id, pedido: clave || String(e?.pedido ?? ''), motivo });
    // Se vuelve a leer en cada uno: lo que se acaba de enlazar ya cuenta.
    const hub = await delHub(db);
    const r = hub.find((x) => x.id === id);
    if (!pedidos[clave]) { no('Finnegans no tiene ese pedido en el período.'); continue; }
    if (!r) { no('No es un pedido del Hub, o está borrado.'); continue; }
    if (llavePedido(r.pedido)) { no(`Ya está enlazado con ${llavePedido(r.pedido)}.`); continue; }
    const otro = hub.find((x) => llavePedido(x.pedido) === clave);
    if (otro) { no(`Ese pedido de Finnegans ya está en el Hub (${otro.name}): son repetidos, hay que combinarlos.`); continue; }
    if (r.unidad && r.unidad.toUpperCase() !== unidadDe(clave)) { no(`Es de otra unidad (${r.unidad}).`); continue; }
    await updateRecord(db, fin, 'order', id, datos(clave), { system: true, strict: false });
    // No es un cambio de hoy: el pedido queda en su lugar en las listas y no entra en los barridos de facturas recientes.
    await db.prepare('UPDATE records SET updated_at = ? WHERE id = ?').bind(r.updated_at, id).run();
    await completar(db, fin, id);
    out.enlazados.push({ id, pedido: clave });
  }

  for (const t of corregir) {
    const clave = llavePedido(t) ?? '';
    const no = (motivo: string, id?: number) => out.no.push({ ...(id ? { id } : {}), pedido: clave || String(t), motivo });
    const p = pedidos[clave];
    if (!p) { no('Finnegans no tiene ese pedido en el período.'); continue; }
    const r = (await delHub(db)).find((x) => llavePedido(x.pedido) === clave);
    if (!r) { no('No está enlazado en el Hub.'); continue; }
    const razon = String(p.cliente ?? '').trim(), cuit = soloNumeros(p.cuit);
    if (!razon || cuit.length !== 11) { no('Finnegans no manda la razón social y el CUIT de ese pedido.', r.id); continue; }
    if (soloNumeros(r.cuit) === cuit) { no('Ya tiene el CUIT de Finnegans.', r.id); continue; }
    await updateRecord(db, fin, 'order', r.id, { razon_social: razon, cuit }, { system: true, strict: false });
    // Su empresa, con las reglas de siempre: la que ya tiene queda.
    await resolverEmpresa(db, fin, r.id).catch(() => undefined);
    await db.prepare('UPDATE records SET updated_at = ? WHERE id = ?').bind(r.updated_at, r.id).run();
    out.clientes.push({ id: r.id, pedido: clave, antes: r.razon, cuit_antes: soloNumeros(r.cuit) || null, ahora: razon, cuit });
  }

  const reciente = sumarDias(hoyBsAs(), -DIAS_RECIENTES);
  const users = traer.length ? (await db.prepare('SELECT id, name, email FROM users WHERE active = 1').all<{ id: number; name: string; email: string }>()).results : [];
  const pipeline = traer.length ? (await new Meta(db).property('order', 'hs_pipeline'))?.options[0]?.value : null;
  for (const t of traer) {
    const clave = llavePedido(t) ?? '';
    const no = (motivo: string, id?: number) => out.no.push({ ...(id ? { id } : {}), pedido: clave || String(t), motivo });
    const p = pedidos[clave];
    if (!p) { no('Finnegans no tiene ese pedido en el período.'); continue; }
    if (String(p.fecha) > reciente) { no(`Es de los últimos ${DIAS_RECIENTES} días: esos entran solos, con su producción.`); continue; }
    const c = comparar(await delHub(db), { pedidos: { [clave]: p }, totales, vendedores }, desde, hasta);
    if (c.de_soutex.length) { no('Es de Soutex: no va al Hub de Formas.'); continue; }
    if (c.enlazados) { no('Ya está en el Hub.'); continue; }
    if (c.sin_enlace.length) { no('Está en el Hub sin enlace: hay que enlazarlo, no traerlo.', c.sin_enlace[0].id); continue; }
    const cliente = String(p.cliente ?? '').trim();
    const row = await createRecord(db, fin, 'order', {
      ...datos(clave), hs_order_name: `PDV ${clave.split(' - ')[1]}${cliente ? ` · ${cliente}` : ''}`, cliente_clickup: cliente || null,
      hs_pipeline_stage: STAGE.entregado, hs_pipeline: pipeline ?? null, tipo_de_pedido: p.evento ? 'EVENTO' : 'PEDIDO NORMAL', fecha_de_entrega: p.entrega ?? null,
      owner_id: usuarioPorNombre(users, vendedores[clave] ?? p.vendedor ?? '') ?? null,
    }, { system: true, strict: false, createdAt: `${p.fecha}T12:00:00.000Z` });
    out.traidos.push({ id: row.id, pedido: clave, negocio: await completar(db, fin, row.id) });
  }
  return out;
}

// La empresa (por el CUIT) y el negocio, solo si el negocio tiene cargado ese número de PDV: la otra regla de vinculos.ts («el
// único negocio de la empresa que espera pedido») es para pedidos nuevos, y acá ataría un negocio de hoy a una venta vieja.
async function completar(db: D1Database, ctx: Ctx, id: number) {
  await resolverEmpresa(db, ctx, id).catch(() => undefined);
  const negocio = await vincularPedido(db, ctx, id, { soloNumero: true }).catch(() => null);
  // Si ya tenía su negocio, el monto del negocio sigue al del pedido, como siempre (montos.ts).
  if (!negocio) await montosDesdePedidos(db, [id], ctx).catch(() => undefined);
  return negocio;
}
