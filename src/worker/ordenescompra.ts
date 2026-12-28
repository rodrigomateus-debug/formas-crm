import type { Env } from './env';
import { Budget, OutOfBudget } from './budget';
import { fin, finnegansToken } from './finnegans';
import { lista } from './produccion';
import { clavePedido } from './totales';
import { sacarOcAnuladas } from './anuladosFin';

// Órdenes de compra a proveedores (pedido de Rodrigo del 17/11/2026): en Producción y en Pedidos, cada producto con el
// número de su OC de Finnegans, con link a la OC en Finnegans GO.
//
// Cómo están en Finnegans (lo investigó una sesión en el entorno de Finnegans el 17/11/2026, con datos reales):
// - Las OC (categoría «Orden de Compra», subtipo `OC`, id 71) NO son documentos destino del pedido de venta. Cada renglón
//   lleva el pedido en la dimensión `PEDVTA` (un renglón puede repartirse entre varios pedidos y una OC puede juntar
//   pedidos distintos).
// - `reports/ANALISISORDENESCOMPRA` (rango de fechas, `Empresa=EMPRE01`, `dimension=PEDVTA`) trae en una sola consulta un
//   renglón por producto y por pedido: TRANSACCIONID, IDENTIFICACIONEXTERNA, DOCNROINT («OC - 11394»), PROVEEDOR (nombre),
//   CODIGOPROD, DIMENSIONVALOR (el pedido por nombre, «PEDVTASTP - 31546»), ESTADO. Las filas sin CODIGOPROD son IVA y
//   conceptos. «Sin dimensión valor» / «Sin distribuir»: el renglón no tiene pedido.
// - Las OC del mismo día a veces salen en el informe sin pedido aunque lo tengan: para esas se lee el detalle
//   (`ordenCompra/<id>`, `Items[].DimensionDistribucion[dimensionCodigo=PEDVTA].distribucionItems[].codigo`, con la
//   identificación externa del pedido, «PEDVTASTP - 00031577»).
// - El link: el visor de Finnegans GO con `pk` = TRANSACCIONID y `docId=71`.
//
// La tarea de cada hora (scripts/pedidos-productos.mjs → POST /hooks/ordenes-compra/sincronizar) lee los últimos 30 días
// (la primera vez, 120) y reemplaza las OC de ese rango. El pedido se cruza por su número (clavePedido: «PEDVTASTP -
// 00031577» y «PEDVTASTP - 31577» son el mismo). Una consulta por corrida, más una por cada OC del día que salió sin pedido.

export const urlOc = (transaccion: number | null) => (transaccion
  ? `https://go.finneg.com/mas/vista?fafViewCode=DF_VIEWER&pk=${transaccion}&docId=71&claseVO=OperacionVO&appitemID=50255&customXsl=mainPageNoFrame.xsl&modoF4=1`
  : null);

// «OC - 11744» → «OC 11744» (el número interno de la OC; las automáticas de Formas Shop se identifican «OC - 00031651 -
// P01435», pero su número interno es el de siempre).
export const numeroOc = (nombre: string | null) => {
  const n = String(nombre ?? '').match(/OC\D*?(\d+)/i)?.[1] ?? String(nombre ?? '').match(/(\d+)/)?.[1];
  return n ? `OC ${Number(n)}` : String(nombre ?? 'OC');
};

interface FilaAnalisis {
  TRANSACCIONID?: number; IDENTIFICACIONEXTERNA?: string; DOCNROINT?: string | null; FECHA?: string | null; PROVEEDOR?: string | null;
  CODIGOPROD?: string | null; DIMENSIONVALOR?: string | null; ESTADO?: string | null;
}
interface DetalleOc {
  Items?: Array<{ ProductoCodigo?: string; DimensionDistribucion?: Array<{ dimensionCodigo?: string; distribucionItems?: Array<{ codigo?: string }> }> }>;
}
interface Oc { ie: string; nombre: string; tx: number | null; proveedor: string | null; fecha: string | null; anulada: boolean; sinPedido: boolean; porPedido: Map<string, Set<string>> }

// «17-11-2026» → «2026-11-17».
const isoDe = (f: string | null | undefined) => { const m = String(f ?? '').match(/^(\d{1,2})-(\d{1,2})-(\d{4})/); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : (String(f ?? '').slice(0, 10) || null); };
const hoyBA = (dias = 0) => new Date(Date.now() - 3 * 3600_000 - dias * 86_400_000).toISOString().slice(0, 10);

export async function sincronizarOrdenesCompra(env: Env, opts: { dias?: number; budget?: Budget } = {}) {
  const db = env.DB;
  const b = opts.budget ?? Budget.of(env);
  const antes = await db.prepare("SELECT value FROM settings WHERE key = 'ordenes_compra_sync'").first<{ value: string }>();
  const dias = Math.min(Math.max(opts.dias ?? (antes ? 7 : 120), 1), 180);
  const token = await finnegansToken(env, b);
  if (!token) return { error: 'Faltan FINNEGANS_CLIENT_ID y FINNEGANS_CLIENT_SECRET.' };
  const filas = (await fin<FilaAnalisis[]>(env, token, 'reports/ANALISISORDENESCOMPRA', {
    PARAMWEBREPORT_FechaDesde: hoyBA(dias), PARAMWEBREPORT_FechaHasta: hoyBA(), PARAMWEBREPORT_Empresa: 'EMPRE01', PARAMWEBREPORT_dimension: 'PEDVTA',
  }, b)) ?? [];
  // Cada OC con sus productos por pedido.
  const ocs = new Map<string, Oc>();
  for (const f of Array.isArray(filas) ? filas : []) {
    const ie = String(f.IDENTIFICACIONEXTERNA ?? '').trim();
    if (!ie) continue;
    let o = ocs.get(ie);
    if (!o) {
      o = { ie, nombre: String(f.DOCNROINT ?? '').trim() || ie, tx: Number(f.TRANSACCIONID) || null, proveedor: f.PROVEEDOR?.trim() || null, fecha: isoDe(f.FECHA),
        anulada: false, sinPedido: false, porPedido: new Map() };
      ocs.set(ie, o);
    }
    if (/anul/i.test(f.ESTADO ?? '')) o.anulada = true;
    const codigo = String(f.CODIGOPROD ?? '').trim().toUpperCase();
    if (!codigo) continue;   // IVA y otros conceptos
    const pedido = clavePedido(f.DIMENSIONVALOR);
    if (!pedido) { o.sinPedido = true; continue; }
    const s = o.porPedido.get(pedido) ?? new Set<string>();
    s.add(codigo);
    o.porPedido.set(pedido, s);
  }
  // Las OC de hoy y ayer con renglones sin pedido: el informe puede no tenerlo todavía; el detalle sí. Lo que dijo el
  // detalle queda guardado y se reusa en cada corrida; se vuelve a pedir solo si no trajo ningún pedido, a las 3 horas,
  // hasta 3 veces. Como mucho 4 detalles por corrida (Finnegans cobra por consulta).
  const sinPedido = [...ocs.values()].filter((x) => x.sinPedido && !x.anulada && (x.fecha ?? '') >= hoyBA(1));
  const guardados = new Map(sinPedido.length ? (await db.prepare('SELECT ie, pedidos, leido_at, intentos FROM ordenes_compra_detalles WHERE ie IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(sinPedido.map((o) => o.ie))).all<{ ie: string; pedidos: string; leido_at: string; intentos: number }>()).results.map((r) => [r.ie, r]) : []);
  const sumar = (o: Oc, pedidos: Record<string, string[]>) => {
    for (const [pedido, codigos] of Object.entries(pedidos)) {
      const s = o.porPedido.get(pedido) ?? new Set<string>();
      for (const c of codigos) s.add(c);
      o.porPedido.set(pedido, s);
    }
  };
  let detalles = 0;
  const hace3h = new Date(Date.now() - 3 * 3600_000).toISOString();
  const leidos: D1PreparedStatement[] = [];
  for (const o of sinPedido) {
    const g = guardados.get(o.ie);
    const previo = g ? (JSON.parse(g.pedidos) as Record<string, string[]>) : null;
    if (previo) sumar(o, previo);
    const releer = !g || (!Object.keys(previo ?? {}).length && g.leido_at < hace3h && g.intentos < 3);
    if (!releer || detalles >= 4 || b.left() < 3) continue;
    let det: DetalleOc | null = null;
    try { det = await fin<DetalleOc>(env, token, `ordenCompra/${encodeURIComponent(o.ie)}`, {}, b); } catch (e) { if (e instanceof OutOfBudget) break; continue; }
    detalles++;
    const pedidos: Record<string, string[]> = {};
    for (const it of det?.Items ?? []) {
      const codigo = String(it.ProductoCodigo ?? '').trim().toUpperCase();
      if (!codigo) continue;
      for (const d of (it.DimensionDistribucion ?? []).filter((x) => x.dimensionCodigo === 'PEDVTA')) {
        for (const di of d.distribucionItems ?? []) {
          const pedido = clavePedido(di.codigo);
          if (pedido && !(pedidos[pedido] ??= []).includes(codigo)) pedidos[pedido].push(codigo);
        }
      }
    }
    sumar(o, pedidos);
    leidos.push(db.prepare(`INSERT INTO ordenes_compra_detalles (ie, pedidos, leido_at, intentos) VALUES (?, ?, ?, 1)
      ON CONFLICT(ie) DO UPDATE SET pedidos = excluded.pedidos, leido_at = excluded.leido_at, intentos = ordenes_compra_detalles.intentos + 1`)
      .bind(o.ie, JSON.stringify(pedidos), new Date().toISOString()));
  }
  // Las anuladas no salen en el informe: las que el Hub tiene de esos días y no vinieron (anuladosFin.ts).
  const sacadas = await sacarOcAnuladas(env, token, new Set(ocs.keys()), hoyBA(dias), b);
  // Los pedidos del CRM, por su número de Finnegans.
  const { results } = await db.prepare(`SELECT id, json_extract(props, '$.pedido_finnegans') AS pedido FROM records
      WHERE object_type = 'order' AND archived = 0 AND json_extract(props, '$.pedido_finnegans') IS NOT NULL`).all<{ id: number; pedido: string }>();
  const porPedido = new Map<string, number>();
  for (const r of results) { const k = clavePedido(r.pedido); if (k && !porPedido.has(k)) porPedido.set(k, r.id); }
  const at = new Date().toISOString();
  const filasOc: unknown[] = [];
  let cruzadas = 0;
  for (const o of ocs.values()) {
    if (o.anulada) continue;
    for (const [pedido, codigos] of o.porPedido) {
      const rid = porPedido.get(pedido);
      if (!rid) continue;
      cruzadas++;
      filasOc.push([rid, o.ie, o.nombre, o.tx, o.proveedor, o.fecha, JSON.stringify([...codigos]), at]);
    }
  }
  // Las OC del rango se reemplazan (las anuladas o que cambiaron de pedido dejan de estar); las más viejas quedan.
  const stmts: D1PreparedStatement[] = [];
  // Al eliminar un pedido, Finnegans deja sus OC sin pedido: se conservan en el Hub hasta que allá les carguen el nuevo (eliminadosFin.ts).
  const ies = [...ocs.values()].filter((o) => o.porPedido.size || o.anulada).map((o) => o.ie);
  const huerfanas = [...ocs.values()].filter((o) => !o.porPedido.size && !o.anulada).map((o) => o.ie);
  for (let i = 0; i < ies.length; i += 500) stmts.push(db.prepare('DELETE FROM ordenes_compra WHERE ie IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ies.slice(i, i + 500))));
  for (let i = 0; i < huerfanas.length; i += 500) stmts.push(db.prepare(`DELETE FROM ordenes_compra WHERE ie IN (SELECT value FROM json_each(?))
    AND record_id NOT IN (SELECT record_id FROM pedidos_eliminados UNION SELECT recarga_id FROM pedidos_eliminados WHERE resuelto = 'pasado' AND recarga_id IS NOT NULL)`).bind(JSON.stringify(huerfanas.slice(i, i + 500))));
  for (let i = 0; i < filasOc.length; i += 500) {
    stmts.push(db.prepare(`INSERT OR REPLACE INTO ordenes_compra (record_id, ie, nombre, transaccion_id, proveedor, fecha, codigos, leido_at)
      SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'), json_extract(value, '$[4]'),
        json_extract(value, '$[5]'), json_extract(value, '$[6]'), json_extract(value, '$[7]') FROM json_each(?)`).bind(JSON.stringify(filasOc.slice(i, i + 500))));
  }
  // Los detalles guardados de más de una semana ya no sirven (el informe ya tiene el pedido).
  stmts.push(...leidos, db.prepare('DELETE FROM ordenes_compra_detalles WHERE leido_at < ?').bind(new Date(Date.now() - 7 * 86_400_000).toISOString()));
  const estado = { at, dias, consultas: b.used, filas: Array.isArray(filas) ? filas.length : 0, ocs: ocs.size, anuladas: [...ocs.values()].filter((o) => o.anulada).length + sacadas,
    sin_pedido: [...ocs.values()].filter((o) => !o.porPedido.size).length, cruzadas, detalles };
  stmts.push(db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('ordenes_compra_sync', ?)").bind(JSON.stringify(estado)));
  await db.batch(stmts);
  return estado;
}

// Cuántas OC hay y cómo salió la última lectura (solo cantidades, sin datos de clientes ni proveedores): lo imprime la
// tarea de cada hora (scripts/pedidos-productos.mjs), que corre en un repo público.
export async function estadoOrdenesCompra(db: D1Database) {
  const [n, s] = await db.batch([
    db.prepare("SELECT COUNT(DISTINCT ie) AS total, COUNT(DISTINCT record_id) AS pedidos FROM ordenes_compra"),
    db.prepare("SELECT value FROM settings WHERE key = 'ordenes_compra_sync'"),
  ]);
  const c = (n.results[0] ?? {}) as { total: number; pedidos: number };
  const v = (s.results[0] as { value?: string } | undefined)?.value;
  return { total: c.total ?? 0, pedidos: c.pedidos ?? 0, ultima: v ? JSON.parse(v) : null };
}

// Para la pantalla: las OC de cada pedido y, por código de producto o porque se eligieron a mano, las de cada producto.
// `manual`: la vinculó una persona en Producción (ocManual.ts); sin eso, salió sola por el código del producto.
export interface OcRef { ie: string; numero: string; nombre: string | null; url: string | null; proveedor: string | null; manual?: { quien: string | null; at: string } }
export type OcPedido = OcRef & { codigos: string[] | null; aMano: Map<string, { quien: string | null; at: string }> };   // aMano: por artículo (task_id)
export async function ocsDePedidos(db: D1Database, recordIds: Array<number | null | undefined>) {
  const ids = [...new Set(recordIds.filter((x): x is number => x != null))];
  const porPedido = new Map<number, OcPedido[]>();
  if (!ids.length) return porPedido;
  const [ocs, manuales] = await db.batch([
    db.prepare(`SELECT record_id, ie, nombre, transaccion_id, proveedor, codigos FROM ordenes_compra WHERE record_id IN (SELECT value FROM json_each(?))
      ORDER BY record_id, nombre`).bind(JSON.stringify(ids)),
    db.prepare(`SELECT m.record_id, m.ie, m.task_id, m.at, u.name AS quien FROM produccion_oc m LEFT JOIN users u ON u.id = m.user_id
      WHERE m.record_id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids)),
  ]);
  const elegidas = new Map<string, OcPedido['aMano']>();
  for (const m of manuales.results as Array<{ record_id: number; ie: string; task_id: string; at: string; quien: string | null }>) {
    const k = `${m.record_id}|${m.ie}`;
    elegidas.set(k, (elegidas.get(k) ?? new Map()).set(m.task_id, { quien: m.quien, at: m.at }));
  }
  for (const r of ocs.results as Array<{ record_id: number; ie: string; nombre: string | null; transaccion_id: number | null; proveedor: string | null; codigos: string | null }>) {
    const l = porPedido.get(r.record_id) ?? [];
    l.push({ ie: r.ie, numero: numeroOc(r.nombre), nombre: r.nombre, url: urlOc(r.transaccion_id), proveedor: r.proveedor, codigos: r.codigos == null ? null : lista(r.codigos).map(String),
      aMano: elegidas.get(`${r.record_id}|${r.ie}`) ?? new Map() });
    porPedido.set(r.record_id, l);
  }
  return porPedido;
}
// Las OC de un producto del pedido: por su código y las elegidas a mano para su artículo de Producción (`task`). Si una está
// de las dos formas, es la automática: sale una sola vez y no se edita.
// El código se compara sin espacios de más ni las barras que ClickUp les pone a los guiones bajos («MYA\_123»).
const normCodigo = (c: unknown) => String(c ?? '').trim().toUpperCase().replace(/\\/g, '').replace(/\s+/g, ' ');
const sinInterno = ({ codigos: _c, aMano: _m, ...o }: OcPedido): OcRef => o;
export const ocsDeProducto = (ocs: OcPedido[] | undefined, codigo: string | null | undefined, task?: string | null): OcRef[] => {
  const c = normCodigo(codigo);
  return (ocs ?? []).flatMap((o): OcRef[] => {
    if (c && o.codigos?.some((x) => normCodigo(x) === c)) return [sinInterno(o)];
    const manual = task ? o.aMano.get(task) : undefined;
    return manual ? [{ ...sinInterno(o), manual }] : [];
  });
};
export const sinCodigos = (ocs: OcPedido[] | undefined): OcRef[] => (ocs ?? []).map(sinInterno);
