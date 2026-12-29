import { BENEFICIO } from '../../web/src/beneficiosRegla';
import { sincroPorPdvNuevo } from './sincrostp';
import type { Ctx, Env, User } from './env';
import { Meta } from './meta';
import { createRecord, updateRecord } from './records';
import { STAGE, usuarioPorNombre } from './clickup';
import { resolverEmpresa, soloNumeros } from './razones';
import { clavePedido } from './totales';
import { numeroPdv, vincularPedido, vincularPendientes } from './vinculos';
import { finnegansToken, type PedidoVenta } from './finnegans';
import { Budget } from './budget';
import { anularPedidos } from './anuladosFin';
import { anotarFalta } from './eliminadosFin';
import { esDeSoutex } from '../../scripts/pedidos-totales.mjs';
import { EMPRESA } from '../empresa';
import { anotarReconocido, reconocerExistente, reconocerPedido } from './beneficios';

// Pedidos desde Finnegans (pedido de Rodrigo del 13/11/2026). El pedido se carga desde el cotizador, queda en Finnegans y
// de ahí va a ClickUp; el CRM se enteraba recién cuando ClickUp creaba el PDV. Ahora el pedido se da de alta con lo que
// trae el informe de pedidos de venta de Finnegans, el mismo que ya se baja cada hora para los totales
// (scripts/pedidos-totales.mjs): no suma ninguna consulta a Finnegans, que cobra por cantidad.
//
// Mientras se siga usando ClickUp, el pedido llega por los dos lados y no se duplica: la llave es el pedido de Finnegans
// («PEDVTASTP - 31277») o, si no lo tiene, el número de PDV en la misma unidad. El que llega primero lo crea; el otro lo
// completa (la sincronización de ClickUp busca por número de PDV y le suma el link del PDV y el estado de producción).

// La unidad sale del tipo de documento. Mercado Libre, MarketShell y los objetivos de venta no son pedidos del CRM.
// PEDVTAST tampoco: son pedidos que maneja Soutex y factura Formas (Rodrigo, 23/12/2026); van al Hub de Soutex.
export const UNIDAD: Record<string, string> = { PEDVTASTP: 'FORMAS SHOP', PEDVTAFP: 'CORPORATE', PEDVTANE: 'NO ESTRÉS' };
// FP DEMO (la empresa '7' de Finnegans) es donde se factura lo que no lleva IVA: es el mismo negocio que Formas
// Publicitarias (Rodrigo, 20/11/2026: «fp demo y formas es lo mismo, solo cambia que en demo va lo que no lleva IVA»).
// Comparte la numeración de pedidos y de facturas: desde 2023 ningún número se repite entre las dos (revisado en
// Finnegans el 20/11/2026). Sus pedidos entran como los de Formas, con la unidad de su tipo de documento.
// Del 13 al 20/11/2026 entraron aparte, como si fueran de prueba (unidad «FP DEMO», «DEMO» en el nombre y el pedido de
// Finnegans como «DEMO PEDVTASTP - 31748»): esa forma se sigue reconociendo como el mismo pedido, así esos registros
// salen en la lista de repetidos para combinarlos con el suyo.
export const DEMO = 'FP DEMO';
const sinDemo = (pedido: unknown) => String(pedido ?? '').replace(/^\s*DEMO\s+/i, '');
// La llave de un pedido: «PEDVTASTP - 31277» (también para «DEMO PEDVTASTP - 31277»).
export function llavePedido(pedido: unknown) {
  return clavePedido(sinDemo(pedido));
}

// Un pedido que maneja Soutex y factura Formas: no va al Hub de Formas. En el Hub de Soutex, que usa este mismo código, sí.
export const vaAlHubDeSoutex = (p: { cliente?: unknown; soutex?: boolean }) => EMPRESA.clave === 'formas' && (!!p.soutex || esDeSoutex(p.cliente));

export interface PedidoFin { cliente?: string; cuit?: string; vendedor?: string; fecha?: string; entrega?: string; evento?: boolean; soutex?: boolean }
export interface PedidosEstado { recibidos: number; creados: number; completados: number; con_negocio: number; duplicados: number; at: string }

const fecha = (s: unknown) => { const m = String(s ?? '').match(/^(\d{4})-(\d{2})-(\d{2})/) ?? null; return m ? `${m[1]}-${m[2]}-${m[3]}` : null; };

// {"PEDVTASTP - 31277": {cliente, cuit, vendedor, fecha, entrega, evento}, …}: los pedidos recientes y no anulados de
// Formas Publicitarias y de FP DEMO. Crea los que no están y completa el pedido de Finnegans y la unidad de los que sí.
export async function aplicarPedidos(env: Env, pedidos: Record<string, PedidoFin>): Promise<PedidosEstado> {
  const db = env.DB;
  const sys = await db.prepare("SELECT * FROM users WHERE role = 'admin' AND active = 1 ORDER BY (email = ?) DESC, id LIMIT 1").bind(env.ADMIN_EMAIL ?? '').first<User>();
  const ctx: Ctx = { user: sys!, source: 'finnegans', sourceDetail: 'Pedidos de venta' };
  const out: PedidosEstado = { recibidos: 0, creados: 0, completados: 0, con_negocio: 0, duplicados: 0, at: new Date().toISOString() };
  const entradas = Object.entries(pedidos ?? {}).map(([k, p]) => ({ clave: llavePedido(k), p }))
    .filter((x): x is { clave: string; p: PedidoFin } => !!x.clave && !!UNIDAD[x.clave.split(' - ')[0]]);
  out.recibidos = entradas.length;
  if (entradas.length) {
    const existentes = (await db.prepare(`SELECT id, json_extract(props, '$.pedido_finnegans') AS pedido, json_extract(props, '$.pdv_finnegans') AS pdv,
        json_extract(props, '$.unidad_de_negocio') AS unidad, COALESCE(json_extract(props, '$.razon_social'), '') != '' AS con_razon,
        json_extract(props, '$.hs_order_name') AS nombre
        FROM records WHERE object_type = 'order' AND archived = 0`)
      .all<{ id: number; pedido: string | null; pdv: string | number | null; unidad: string | null; con_razon: number; nombre: string | null }>()).results;
    const conRazon = new Set(existentes.filter((e) => e.con_razon).map((e) => e.id));
    // La razón social y el CUIT con que se factura (razones.ts): a los pedidos que ya estaban (los de ClickUp) se les suma
    // la primera vez, y con eso se resuelve su empresa.
    const facturacion = (pf: PedidoFin) => { const c = soloNumeros(pf.cuit); const rz = String(pf.cliente ?? '').trim(); return { ...(rz ? { razon_social: rz } : {}), ...(c.length === 11 ? { cuit: c } : {}) }; };
    const completarRazon = async (id: number, pf: PedidoFin, mas: Record<string, unknown> = {}) => {
      const datos = { ...mas, ...(conRazon.has(id) ? {} : facturacion(pf)) };
      if (!Object.keys(datos).length) return;
      await updateRecord(db, ctx, 'order', id, datos, { system: true, strict: false });
      conRazon.add(id);
      await resolverEmpresa(db, ctx, id).catch(() => undefined);
      await reconocerExistente(db, ctx, id, { doc: pf.cuit, nombre: pf.cliente, fecha: fecha(pf.fecha) }).catch((e) => console.error('beneficios', id, (e as Error).message));
    };
    const porClave = new Map<string, number>();
    const porNumero = new Map<number, typeof existentes>();
    for (const e of existentes) {
      const c = llavePedido(e.pedido);
      // Si el pedido todavía tiene su registro viejo de FP DEMO además del suyo, vale el suyo.
      if (c && (!porClave.has(c) || e.unidad?.toUpperCase() !== DEMO)) porClave.set(c, e.id);
      const n = numeroPdv(e.pdv);
      if (n) porNumero.set(n, [...(porNumero.get(n) ?? []), e]);
    }
    const users = (await db.prepare('SELECT id, name, email FROM users WHERE active = 1').all<{ id: number; name: string; email: string }>()).results;
    const pipeline = (await new Meta(db).property('order', 'hs_pipeline'))?.options[0]?.value;
    for (const { clave, p } of entradas) {
      const [tipo, num] = clave.split(' - ');
      const n = Number(num);
      const unidad = UNIDAD[tipo];
      const pedidoFin = `${tipo} - ${n}`;
      if (porClave.has(clave)) {
        // Uno de los que entraron aparte como FP DEMO, y sin otro registro del mismo pedido: pasa a ser un pedido normal de
        // su unidad (si tiene otro, vale ese y este sale en la lista de repetidos para combinarlos).
        const viejo = existentes.find((e) => e.id === porClave.get(clave));
        const normal = viejo && /^\s*DEMO\s+/i.test(viejo.pedido ?? '')
          ? { pedido_finnegans: pedidoFin, unidad_de_negocio: unidad, ...(viejo.nombre ? { hs_order_name: viejo.nombre.replace(/\s+·\s+DEMO(?=\s+·|$)/, '') } : {}) } : {};
        await completarRazon(porClave.get(clave)!, p, normal);
        continue;
      }
      // El mismo número de PDV en la misma unidad, todavía sin su pedido de Finnegans (cargado a mano o traído de ClickUp sin
      // el dato): es este. El mismo número en otra unidad es otro pedido (cada unidad tiene su numeración).
      const mismo = (porNumero.get(n) ?? []).find((e) => !llavePedido(e.pedido) && (!e.unidad || e.unidad.toUpperCase() === unidad));
      if (mismo) {
        await completarRazon(mismo.id, p, { pedido_finnegans: pedidoFin, ...(mismo.unidad ? {} : { unidad_de_negocio: unidad }) });
        porClave.set(clave, mismo.id);
        out.completados++;
        continue;
      }
      const cliente = String(p.cliente ?? '').trim();
      // Los de Soutex no entran (los que ya estaban se siguen completando como siempre).
      if (vaAlHubDeSoutex(p)) continue;
      // El vendedor viene como nombre (informe) o como mail (el pedido de Finnegans de la tienda).
      const comercial = usuarioPorNombre(users, /@/.test(p.vendedor ?? '') ? '' : String(p.vendedor ?? ''), /@/.test(p.vendedor ?? '') ? String(p.vendedor) : '') ?? null;
      // ¿Lo compró alguien de la casa? (beneficios.ts). Lo que no es seguro entra como siempre y queda para confirmar.
      const casa = await reconocerPedido(db, { doc: p.cuit, nombre: cliente, fecha: fecha(p.fecha), unidad, comercial: comercial != null }).catch(() => null);
      const row = await createRecord(db, ctx, 'order', {
        hs_order_name: `PDV ${n}${cliente ? ` · ${cliente}` : ''}`, pdv_finnegans: String(n), pedido_finnegans: pedidoFin, unidad_de_negocio: unidad,
        cliente_clickup: cliente || null, ...facturacion(p), hs_pipeline_stage: STAGE.confirmado, hs_pipeline: pipeline ?? null, tipo_de_pedido: casa?.seguro ? BENEFICIO : p.evento ? 'EVENTO' : 'PEDIDO NORMAL',
        fecha_de_entrega: fecha(p.entrega), fecha_pedido: fecha(p.fecha),
        owner_id: comercial,
      }, { system: true, strict: false, createdAt: fecha(p.fecha) ? `${fecha(p.fecha)}T12:00:00.000Z` : undefined });
      if (casa) await anotarReconocido(db, row.id, casa);
      porClave.set(clave, row.id);
      porNumero.set(n, [...(porNumero.get(n) ?? []), { id: row.id, pedido: pedidoFin, pdv: String(n), unidad, con_razon: 1, nombre: null }]);
      conRazon.add(row.id);
      out.creados++;
      // Su empresa, por el CUIT (razones.ts); con ella se busca su negocio (vinculos.ts), y si el negocio ya tenía otra
      // empresa, queda esa.
      await resolverEmpresa(db, ctx, row.id).catch(() => undefined);
      if (!casa?.seguro && await vincularPedido(db, ctx, row.id).catch(() => null)) out.con_negocio++;
    }
  }
  // Los que siguen sin negocio (el número se cargó después en el negocio, o entraron por ClickUp).
  out.con_negocio += (await vincularPendientes(db, ctx)).asociados;
  out.duplicados = (await pedidosDuplicados(db)).length;
  await db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('pedidos_finnegans', ?)").bind(JSON.stringify(out)).run();
  return out;
}

// Pedidos anulados en Finnegans (pedido de Rodrigo del 13/11/2026): el pedido pasa a «Anulado» en el CRM. ClickUp también
// lo anula por su lado (tiene su integración con Finnegans), así que los dos llegan a lo mismo. `pedidos`: como las llaves
// de aplicarPedidos («PEDVTASTP - 31277»).
export async function aplicarAnulados(env: Env, pedidos: string[]) {
  const llaves = new Set(pedidos.map(llavePedido).filter((x): x is string => !!x));
  if (!llaves.size) return { anulados: 0 };
  const db = env.DB;
  const { results } = await db.prepare(`SELECT id, json_extract(props, '$.pedido_finnegans') AS pedido FROM records WHERE object_type = 'order' AND archived = 0
    AND json_extract(props, '$.pedido_finnegans') IS NOT NULL AND COALESCE(json_extract(props, '$.hs_pipeline_stage'), '') != ?`).bind(STAGE.anulado).all<{ id: number; pedido: string }>();
  const ids = results.filter((r) => llaves.has(llavePedido(r.pedido) ?? '')).map((r) => r.id);
  if (!ids.length) return { anulados: 0 };
  // El pedido, su PDV y sus artículos, con el aviso a cada uno (anuladosFin.ts).
  await anularPedidos(env, ids);
  return { anulados: ids.length };
}

// Control: pedidos repetidos (el mismo pedido de Finnegans, o el mismo número de PDV en la misma unidad). No debería haber:
// si aparece alguno, se combinan desde la lista de pedidos.
export async function pedidosDuplicados(db: D1Database) {
  const { results } = await db.prepare(`SELECT id, name, json_extract(props, '$.pedido_finnegans') AS pedido, json_extract(props, '$.pdv_finnegans') AS pdv,
      json_extract(props, '$.unidad_de_negocio') AS unidad, created_at FROM records WHERE object_type = 'order' AND archived = 0
      AND (json_extract(props, '$.pdv_finnegans') IS NOT NULL OR json_extract(props, '$.pedido_finnegans') IS NOT NULL)`)
    .all<{ id: number; name: string; pedido: string | null; pdv: string | number | null; unidad: string | null; created_at: string }>();
  const grupos = new Map<string, typeof results>();
  for (const r of results) {
    const c = llavePedido(r.pedido);
    const n = numeroPdv(r.pdv);
    // Con pedido de Finnegans, por él; si no, por número y unidad. Un pedido sin el dato se compara con los dos.
    const llaves = c ? [`p|${c}`] : n ? [`n|${n}|${(r.unidad ?? '').toUpperCase()}`] : [];
    if (c && n) llaves.push(`n|${n}|${(r.unidad ?? '').toUpperCase()}`);
    for (const k of llaves) grupos.set(k, [...(grupos.get(k) ?? []), r]);
  }
  const vistos = new Set<string>();
  const out: Array<{ pdv: string; pedidos: Array<{ id: number; name: string; created_at: string }> }> = [];
  for (const [k, g] of grupos) {
    if (g.length < 2) continue;
    // En la llave por número, dos pedidos con distinto pedido de Finnegans no son el mismo.
    const distintos = k.startsWith('n|') && new Set(g.map((r) => llavePedido(r.pedido)).filter(Boolean)).size === g.length;
    const firma = g.map((r) => r.id).sort().join(',');
    if (distintos || vistos.has(firma)) continue;
    vistos.add(firma);
    out.push({ pdv: k.split('|')[1], pedidos: g.map((r) => ({ id: r.id, name: r.name, created_at: r.created_at })) });
  }
  return out;
}

// ---------- Aviso de Finnegans (webhook) ----------
// Finnegans llama a una dirección cuando se crea, cambia o anula un documento (un «proceso» de tipo Transacción en modo
// Webhook; el de Formas es FORMAS_HUB_PEDIDOS, para los pedidos de venta de Shop, Corporate y No Estrés). Con eso el
// pedido entra al CRM en el momento, sin esperar el informe de cada hora. Avisa también cuando el pedido se carga por
// API, como hace el cotizador (probado el 13/11/2026). Lo que manda:
//   POST …?access_token=<token de Finnegans>&async=1
//   {"eventID": 318950, "webhook": "FORMAS_HUB_PEDIDOS", "webhookType": "Documento", "user": "…", "timeStamp": "…",
//    "object": {"type": "PEDVTASTP", "category": "PDV", "code": "<IdentificacionExterna>", "event": "create"}, "sucursal": "7"}
// `object.code` es la identificación externa del pedido: con ella se lee el pedido de Finnegans (tres consultas: token,
// pedido y cliente). Al crearse, si es de Formas Publicitarias o de FP DEMO y el CRM no lo tiene, se da de alta; al
// anularse, el pedido pasa a «Anulado». Los demás eventos solo quedan en el registro de entradas.
const FIN_API = (env: Env) => env.FINNEGANS_API_URL ?? 'https://api.finneg.com/api';
interface AvisoFin { object?: { type?: string; category?: string; code?: string; event?: string } }
export async function avisoDeFinnegans(env: Env, cuerpo: string) {
  let aviso: AvisoFin = {};
  try { aviso = JSON.parse(cuerpo) as AvisoFin; } catch { /* no es JSON: solo queda registrado */ }
  const o = aviso.object ?? {};
  const tipo = String(o.type ?? '').toUpperCase();
  const ie = String(o.code ?? '').trim();
  if (!UNIDAD[tipo] || !ie) return { evento: o.event ?? null, pedido: null, hecho: 'no es un pedido de venta del CRM' };
  const evento = String(o.event ?? '');
  const anulacion = /nul/i.test(evento);   // «nullify» (o «anular»)
  const eliminacion = /delet|elimin|remov/i.test(evento);   // sin confirmar que Finnegans lo mande
  if (evento !== 'create' && !anulacion && !eliminacion) return { evento, pedido: ie, hecho: 'solo registrado' };
  const b = Budget.of(env);
  const token = await finnegansToken(env, b);
  if (!token) return { evento, pedido: ie, hecho: 'falta conectar Finnegans' };
  const leer = async <T>(path: string) => { b.take(); const r = await fetch(`${FIN_API(env)}/${path}?ACCESS_TOKEN=${encodeURIComponent(token)}`); return r.ok ? (await r.json()) as T : null; };
  const p = await leer<PedidoVenta & { EmpresaCodigo?: string; NumeroInterno?: number }>(`pedidoVenta/${encodeURIComponent(ie)}`);
  // Eliminado: queda anotado que falta, y el control de cada hora lo confirma (eliminadosFin.ts).
  if (eliminacion) {
    const suyo = p ? null : await env.DB.prepare("SELECT id FROM records WHERE object_type = 'order' AND archived = 0 AND json_extract(props, '$.pedido_finnegans') = ?").bind(clavePedido(ie)).first<{ id: number }>();
    if (suyo) await anotarFalta(env.DB, suyo.id);
    return { evento, pedido: ie, hecho: p ? 'solo registrado: el pedido sigue estando' : suyo ? 'eliminado: se confirma en el control de cada hora' : 'eliminado: no está en el Hub' };
  }
  if (!p?.NumeroInterno) return { evento, pedido: ie, hecho: 'Finnegans no devolvió el pedido' };
  // Formas Publicitarias y FP DEMO (lo que no lleva IVA; el mismo negocio y la misma numeración). Soutex usa los mismos
  // tipos de documento: no entra.
  if (p.EmpresaCodigo !== 'EMPRE01' && p.EmpresaCodigo !== '7') return { evento, pedido: ie, hecho: `de otra empresa (${p.EmpresaCodigo ?? 'sin empresa'}): no se carga` };
  const clave = `${tipo} - ${p.NumeroInterno}`;
  if (anulacion) return { evento, pedido: clave, hecho: 'anulado', ...(await aplicarAnulados(env, [clave])) };
  if (!p.Cliente) return { evento, pedido: clave, hecho: 'Finnegans no devolvió el cliente' };
  const cli = await leer<{ IdentificacionTributariaNumero?: string; RazonSocial?: string }>(`cliente/${encodeURIComponent(p.Cliente)}`);
  const nuevos = await aplicarPedidos(env, { [clave]: { cliente: cli?.RazonSocial ?? '', cuit: cli?.IdentificacionTributariaNumero ?? '', vendedor: p.VendedorCodigo ?? '',
    fecha: p.Fecha, entrega: p.USR_FechaEntrega, evento: !!p.USR_EsEvento } });
  // Un pedido nuevo en Finnegans: que lleguen ya el costo del logo y las fotos de su cotización del STP (sincrostp.ts).
  const sincro = await sincroPorPdvNuevo(env, clave);
  return { evento, pedido: clave, hecho: nuevos.creados ? 'dado de alta' : nuevos.completados ? 'completado' : 'ya estaba', nuevos, sincro_stp: sincro };
}
