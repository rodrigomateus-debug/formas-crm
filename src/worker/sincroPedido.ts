import type { Ctx, Env } from './env';
import { HttpError } from './env';
import { Budget } from './budget';
import { API, adjuntarFacturas, buscarRemito, finnegansPedidoVenta, finnegansToken, SACAR_DE_LA_COLA } from './finnegans';
import { getRow, ORDER_ANULADO } from './records';
import { anularPedidos, desanuladoPorAdmin, documentoVacio } from './anuladosFin';
import { anotarFalta, estabaEnFinnegans } from './eliminadosFin';
import { aplicarSaldos, aplicarTotales } from './totales';
import { hoyBsAs, pagoDe, sumarDias } from './cronograma';
import {
  anticiposDe, asignarFacturas, claveDoc, clavePedido, cobradoDe, docsDeFacturas, facturasParaCrm, factoresDe, filasDeSaldo, netoFacturado,
  origenesDe, pendientePorRemitos, porFacturarDe, remitosPendientes, resumenPedidos, totalesPorPedido,
} from '../../scripts/pedidos-totales.mjs';

// «Sincronizar ahora» de un pedido (09/12/2026): el pago, el saldo, lo que falta facturar, lo cobrado, el
// total, las facturas y el remito de UN pedido, leídos de Finnegans en el momento, sin esperar la corrida de cada hora
// (scripts/pedidos-totales.mjs, GitHub Actions). Lo esencial es corroborar si el pedido está pago.
//
// Hace la misma cuenta que la corrida de cada hora, con las mismas funciones (las importa del script), pero leyendo solo la
// empresa del pedido (Formas Publicitarias o FP DEMO) y desde 15 días antes del pedido (como mucho 120 días, como la de cada
// hora). Unas 15 a 30 consultas a Finnegans, que cobra por consulta: por eso un pedido se puede sincronizar una vez cada
// 5 minutos y, entre todos, hasta 30 por hora. Lo que cambia queda en el historial del pedido con origen «finnegans».

const CADA_MS = 5 * 60_000;
const POR_HORA = 30;
const EMPRESAS = ['EMPRE01', '7'];
const DIAS_ATRAS = 120;

export interface SincroResultado {
  pedido: string;
  pago: { v: 'ok' | 'no' | 'parcial' | 'pend'; texto: string };
  antes: string;
  cambio: boolean;
  saldo: number | null; cobrado: number | null; por_facturar: number | null; total: number | null;
  facturas_nuevas: number; remito: string | null;
  at: string; proximo: string; consultas: number;
}

const aIso = (s: unknown) => {
  const t = String(s ?? '');
  const m = t.match(/^(\d{2})[-/](\d{2})[-/](\d{4})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : t.match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? null;
};
const num = (v: unknown) => (v == null || v === '' ? null : Number(v));

// Un informe de Finnegans, como lo lee el script (se reintenta una vez: la API a veces corta la respuesta).
async function informe(env: Env, token: string, b: Budget, nombre: string, params: Record<string, string>, crudo = ''): Promise<Array<Record<string, any>>> {
  let error = '';
  for (let i = 0; i < 2; i++) {
    b.take();
    const res = await fetch(`${API(env)}/reports/${nombre}?${new URLSearchParams({ ...params, ACCESS_TOKEN: token })}${crudo}`);
    const txt = await res.text();
    if (!res.ok) { error = `HTTP ${res.status}`; continue; }
    try { const j = JSON.parse(txt); return Array.isArray(j) ? j : []; } catch { error = 'respuesta cortada'; }
  }
  throw new Error(`Finnegans ${nombre}: ${error}`);
}
// Los informes por fecha van de a 31 días, como en el script.
export async function porTramos(env: Env, token: string, b: Budget, nombre: string, params: Record<string, string>, desde: string, hasta: string) {
  const filas: Array<Record<string, any>> = [];
  for (let d = desde; d <= hasta; d = sumarDias(d, 31)) {
    const h = sumarDias(d, 30) < hasta ? sumarDias(d, 30) : hasta;
    filas.push(...await informe(env, token, b, nombre, { PARAMWEBREPORT_FechaDesde: d, PARAMWEBREPORT_FechaHasta: h, ...params }));
  }
  return filas;
}

// Cuándo se puede volver a sincronizar un pedido (null: ya se puede).
export async function proximaSincro(db: D1Database, id: number) {
  const r = await db.prepare('SELECT at FROM pedido_sincro WHERE record_id = ?').bind(id).first<{ at: string }>();
  if (!r) return null;
  const prox = new Date(Date.parse(r.at) + CADA_MS);
  return prox.getTime() > Date.now() ? prox.toISOString() : null;
}

export async function sincronizarPedido(env: Env, ctx: Ctx, id: number): Promise<SincroResultado> {
  const db = env.DB;
  const rec = await getRow(db, id);
  if (rec.object_type !== 'order') throw new HttpError(404, 'No es un pedido.');
  const props = JSON.parse(rec.props) as Record<string, any>;
  const pedido = String(props.pedido_finnegans ?? '').trim();
  const clave = clavePedido(pedido);
  if (!pedido || !clave) throw new HttpError(400, 'Este pedido no tiene su pedido de Finnegans cargado: no hay qué sincronizar.');

  // El límite: un pedido, una vez cada 5 minutos; todos juntos, hasta 30 por hora. Se toma el turno antes de consultar, así
  // dos toques seguidos no consultan dos veces.
  const ahora = new Date();
  const prox = await proximaSincro(db, id);
  if (prox) {
    const min = Math.max(1, Math.ceil((Date.parse(prox) - ahora.getTime()) / 60_000));
    throw new HttpError(429, `Este pedido se sincronizó hace un rato. Se puede de nuevo en ${min} minuto${min === 1 ? '' : 's'}.`, { proximo: prox });
  }
  const enLaHora = await db.prepare('SELECT COUNT(*) AS n FROM pedido_sincro WHERE at > ?').bind(new Date(ahora.getTime() - 3600_000).toISOString()).first<{ n: number }>();
  if ((enLaHora?.n ?? 0) >= POR_HORA) throw new HttpError(429, `Ya se sincronizaron ${POR_HORA} pedidos en la última hora (Finnegans cobra por consulta). Probá en unos minutos; igual se actualizan solos cada hora.`);
  const at = ahora.toISOString();
  const turno = await db.prepare(`INSERT INTO pedido_sincro (record_id, at, user_id, resultado) VALUES (?1, ?2, ?3, NULL)
    ON CONFLICT(record_id) DO UPDATE SET at = excluded.at, user_id = excluded.user_id, resultado = NULL WHERE pedido_sincro.at <= ?4`)
    .bind(id, at, ctx.user.id, new Date(ahora.getTime() - CADA_MS).toISOString()).run();
  if (!turno.meta.changes) throw new HttpError(429, 'Este pedido se está sincronizando ahora mismo.');

  const antes = pagoDe({ etapa: props.hs_pipeline_stage, saldo: props.saldo_pendiente_de_pago_mxn, total: props.hs_total_price, cobrado: props.importe_cobrado });
  const b = Budget.of(env);
  try {
    const token = await finnegansToken(env, b);
    if (!token) throw new HttpError(503, 'Falta conectar Finnegans (FINNEGANS_CLIENT_ID y FINNEGANS_CLIENT_SECRET).');
    const pv = await finnegansPedidoVenta(env, token, pedido, b) as (Awaited<ReturnType<typeof finnegansPedidoVenta>> & { EmpresaCodigo?: string }) | null;
    if (!pv) {
      // No existe: si antes estaba, puede que lo hayan eliminado. Lo confirma el control de cada hora (eliminadosFin.ts).
      if (props.hs_pipeline_stage !== ORDER_ANULADO && await estabaEnFinnegans(db, id)) {
        await anotarFalta(db, id);
        throw new HttpError(404, `Finnegans ya no encuentra el pedido ${pedido}. Si lo eliminaron, el Hub lo confirma en la próxima actualización y lo anula.`);
      }
      throw new HttpError(404, `Finnegans no devolvió el pedido ${pedido}.`);
    }
    // Anulado en Finnegans (vuelve sin renglones): se anula también acá, con sus productos (anuladosFin.ts).
    if (documentoVacio(pv)) {
      if (props.hs_pipeline_stage === ORDER_ANULADO) throw new HttpError(409, `El pedido ${pedido} está anulado en Finnegans y en el Hub.`);
      if (await desanuladoPorAdmin(db, id)) throw new HttpError(409, `El pedido ${pedido} está anulado en Finnegans. En el Hub lo desanuló un administrador: queda como está.`);
      await anularPedidos(env, [id]);
      throw new HttpError(409, `El pedido ${pedido} está anulado en Finnegans: quedó anulado también en el Hub, con sus productos.`);
    }
    const emp = pv.EmpresaCodigo === '7' ? '7' : 'EMPRE01';
    const hoy = hoyBsAs();
    const fechaPed = aIso(pv.Fecha) ?? aIso(props.fecha_pedido) ?? String(rec.created_at ?? hoy).slice(0, 10);
    const tope = sumarDias(hoy, -DIAS_ATRAS);
    const desde = sumarDias(fechaPed, -15) > tope ? sumarDias(fechaPed, -15) : tope;

    // Los pedidos del período (para cruzar las facturas como la corrida de cada hora) y, si el pedido es anterior, su día.
    const filasPed = await porTramos(env, token, b, 'AnalisisdePedidosdeVentaPorProducto', { PARAMWEBREPORT_Empresa: emp }, desde, hoy);
    if (fechaPed < desde) filasPed.push(...await porTramos(env, token, b, 'AnalisisdePedidosdeVentaPorProducto', { PARAMWEBREPORT_Empresa: emp }, fechaPed, fechaPed));
    const resumen = resumenPedidos([filasPed]);
    if (!resumen.has(clave)) throw new HttpError(404, `Finnegans no devolvió los renglones del pedido ${pedido}.`);
    // Lo que falta cobrar: el informe de saldos de las dos empresas juntas (con la coma y los corchetes sin escapar).
    const filasSaldo = filasDeSaldo(await informe(env, token, b, 'COMPOSICIONSALDOSCLIENTES', { PARAMWEBREPORT_fecha: hoy }, `&PARAMWEBREPORT_Empresa=[${EMPRESAS.join(',')}]`));
    const docs = docsDeFacturas([{ emp, filas: await porTramos(env, token, b, 'analisisFacturaVenta', { PARAMWEBREPORT_Empresa: emp }, desde, hoy) }]);
    const orig = origenesDe([{ emp, filas: await porTramos(env, token, b, 'ApiFacturasDeVenta', { PARAMWEBREPORT_EmpresaCodigo: emp }, desde, hoy) }]);
    const remitos = remitosPendientes([{ emp, filas: await porTramos(env, token, b, 'analisisDespachoVenta', { PARAMWEBREPORT_Empresa: emp }, desde, hoy) }]);
    let asignadas = asignarFacturas(docs, orig, resumen);
    let pend = pendientePorRemitos(remitos, resumen);
    // Corporate: un remito con algo sin facturar que no dice el PDV puede ser de este pedido; se buscan sus remitos (una consulta).
    const r0 = resumen.get(clave)!;
    if (/^PEDVTAFP/.test(clave) && !r0.anulado && r0.pendiente < 0.01 && pend.sinPedido.some((r) => r.pdv == null)
      && ![...asignadas.values()].includes(clave) && !pend.porPedido.has(clave)) {
      const remitoAPedido = new Map<string, string>();
      const [tipo, n] = clave.split(' - ');
      for (const x of await informe(env, token, b, 'ApiGetDocumentosDestinoByIdentificacionExternaDeals', { PARAMWEBREPORT_IdentificacionExternaOrigen: `${tipo} - ${n.padStart(8, '0')}` })) {
        const rem = /^FPREMVTA/.test(String(x.TIPODOCUMENTO ?? '')) ? claveDoc(x.DESTINOIDENTIFICACIONEXTERNA ?? x.DESTINONOMBRE) : null;
        if (rem) remitoAPedido.set(rem, clave);
      }
      asignadas = asignarFacturas(docs, orig, resumen, remitoAPedido);
      pend = pendientePorRemitos(remitos, resumen, remitoAPedido);
    }
    const solo = new Map([[clave, r0]]);
    const porFacturar = porFacturarDe(solo, pend.porPedido, anticiposDe(docs, asignadas), netoFacturado(docs, asignadas))[clave];
    const cobrado = cobradoDe(solo, docs, asignadas, filasSaldo)[clave];
    const facturas = Object.fromEntries(Object.entries(facturasParaCrm(docs, asignadas, orig)).filter(([, f]) => f.pedido === clave));
    // Las filas de saldo de este pedido: sus facturas (y notas) y, si alguna es anterior a lo leído, la que lo nombra («FC PEDVTAFP-00002413 1»).
    const [tipo, n] = clave.split(' - ');
    const suIe = new RegExp(`^FC ${tipo}-0*${n}(\\s|$)`, 'i');
    const filas = filasSaldo.filter((f) => {
      const k = `${f.emp || 'EMPRE01'}|${claveDoc(f.doc)}`;
      return docs.has(k) ? asignadas.get(k) === clave : suIe.test(String(f.ie ?? '').trim());
    });
    const total = totalesPorPedido([filasPed.filter((r) => clavePedido(r.DOCNROINT) === clave)])[clave];
    if (total != null) await aplicarTotales(env, { totales: { [clave]: total } }, { solo: id });
    await aplicarSaldos(env, { filas, porFacturar: { [clave]: porFacturar }, cobrado: { [clave]: cobrado }, factores: factoresDe(solo), facturas }, { solo: id });

    // Las facturas con CAE que falten adjuntar y el remito, si todavía no lo tiene. Lo que se escribe va con origen Finnegans.
    const ctxFin: Ctx = { ...ctx, source: 'finnegans', sourceDetail: 'Sincronizar ahora' };
    const nuevas = await adjuntarFacturas(env, token, ctxFin, id, pedido, b);
    await db.prepare(SACAR_DE_LA_COLA).bind(id).run();
    const remito = props.remito_finnegans ? String(props.remito_finnegans) : await buscarRemito(env, token, ctxFin, id, pedido, b);

    const p2 = JSON.parse((await getRow(db, id)).props) as Record<string, any>;
    const pago = pagoDe({ etapa: p2.hs_pipeline_stage, saldo: p2.saldo_pendiente_de_pago_mxn, total: p2.hs_total_price, cobrado: p2.importe_cobrado });
    const out: SincroResultado = {
      pedido, pago: { v: pago.v, texto: pago.t ?? '' }, antes: antes.t ?? '', cambio: (antes.t ?? '') !== (pago.t ?? ''),
      saldo: num(p2.saldo_pendiente_de_pago_mxn), cobrado: num(p2.importe_cobrado), por_facturar: num(p2.importe_por_facturar), total: num(p2.hs_total_price),
      facturas_nuevas: nuevas, remito: remito ?? null, at, proximo: new Date(ahora.getTime() + CADA_MS).toISOString(), consultas: b.used,
    };
    await db.prepare('UPDATE pedido_sincro SET resultado = ? WHERE record_id = ?').bind(JSON.stringify(out), id).run();
    return out;
  } catch (e) {
    // Si Finnegans falló, se puede reintentar en un minuto (no en cinco).
    await db.prepare('UPDATE pedido_sincro SET at = ?, resultado = ? WHERE record_id = ?')
      .bind(new Date(ahora.getTime() - CADA_MS + 60_000).toISOString(), JSON.stringify({ error: (e as Error).message }), id).run();
    if (e instanceof HttpError || /\bD1\b|D1_/.test((e as Error).message)) throw e;
    // Un corte de red con Finnegans trae el mismo texto que una base sobrecargada («Network connection lost»): se dice con otras
    // palabras, así el aviso no habla de la base del CRM.
    const msg = (e as Error).message;
    throw new HttpError(502, `No se pudo leer Finnegans: ${/network connection lost|fetch failed|connect/i.test(msg) ? 'no contestó' : msg}. Probá de nuevo en un minuto.`);
  }
}
