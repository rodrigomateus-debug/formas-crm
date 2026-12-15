import { llavePedido } from './pedidosfin';

// La dirección de entrega que trae Finnegans de cada pedido (pedido de Rodrigo del 15/12/2026: «la mayoría de los pedidos
// vienen sin dirección de entrega»). La saca del informe de pedidos de venta scripts/pedidos-totales.mjs
// (entregasPorPedido: el campo «Dirección de entrega» o, si está vacío, las «Observaciones de entrega», donde muchas veces la
// escriben; en los pedidos de la tienda llega sola). Acá queda en direcciones_finnegans, que ya usan la tarjeta «Entrega»
// (la dirección sugerida, direcciones.ts), la ruta del día y la semana del Cronograma (cronograma.ts, cronogramaVentas.ts).
// No pisa nada cargado a mano: lo cargado en «Entrega» o en «Dirección de entrega» siempre manda.
//
// Solo se escribe lo que cambió (la base del Hub se cuida: d1-sobrecarga). `null`: Finnegans no tiene una dirección para ese
// pedido; queda anotado, así el Cronograma no vuelve a consultar Finnegans por él.
export async function aplicarEntregas(db: D1Database, entregas: Record<string, string | null> | undefined | null, opts: { solo?: number[] } = {}) {
  const out = { pedidos: 0, con_direccion: 0, cambiadas: 0 };
  if (!entregas || typeof entregas !== 'object' || Array.isArray(entregas)) return out;
  const porClave = new Map<string, string | null>();
  for (const [k, v] of Object.entries(entregas)) {
    const c = llavePedido(k);
    if (c) porClave.set(c, typeof v === 'string' && v.trim() ? v.trim().slice(0, 300) : null);
  }
  if (!porClave.size) return out;
  const { results } = await db.prepare(`SELECT r.id, json_extract(r.props, '$.pedido_finnegans') AS pedido, f.record_id AS ya, f.direccion
      FROM records r LEFT JOIN direcciones_finnegans f ON f.record_id = r.id
      WHERE r.object_type = 'order' AND r.archived = 0 AND json_extract(r.props, '$.pedido_finnegans') IS NOT NULL
        AND (?1 IS NULL OR r.id IN (SELECT value FROM json_each(?1)))`)
    .bind(opts.solo ? JSON.stringify(opts.solo) : null).all<{ id: number; pedido: string; ya: number | null; direccion: string | null }>();
  const stmts: D1PreparedStatement[] = [];
  const at = new Date().toISOString();
  for (const r of results) {
    const c = llavePedido(r.pedido);
    if (!c || !porClave.has(c)) continue;
    const nueva = porClave.get(c)!;
    out.pedidos++;
    if (nueva) out.con_direccion++;
    // Un pedido que ya tenía dirección no la pierde si en una lectura no aparece (el informe solo trae los últimos días).
    if (r.ya != null && (r.direccion === nueva || (!nueva && r.direccion))) continue;
    stmts.push(db.prepare('INSERT OR REPLACE INTO direcciones_finnegans (record_id, direccion, at) VALUES (?, ?, ?)').bind(r.id, nueva, at));
    if (nueva) out.cambiadas++;
  }
  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
  return out;
}
