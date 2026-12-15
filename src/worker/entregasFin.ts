import type { Env } from './env';
import { now } from './env';
import { llavePedido } from './pedidosfin';
import { claveDireccion } from './cronograma';
import { partesDireccion } from '../../scripts/pedidos-totales.mjs';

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

// ---------- Ubicarla en Google Maps ----------

// La dirección de Finnegans, buscada en Google Maps (pedido de Rodrigo del 15/12/2026: que la de las observaciones quede
// bien de entrada y se ubique en el mapa sin editarla). Se limpia (partesDireccion: calle y altura, localidad, provincia y
// código postal, sin piso, teléfonos ni horarios) y se busca. Queda solo si Google la ubica en esa misma altura y, si el
// texto trae código postal, en ese código postal; si no, la búsqueda se repite con calle y código postal. Lo que no cierra
// queda como texto (como antes): en «Entrega» se elige de la lista de Google, y el Cronograma la ubica a su manera.
// Medido el 15/12/2026 con los pedidos de 30 días: Google ubica bien ~73 % (Shop 67 %, Corporate 75-80 %).
//
// Pocas por vez (`limite`): cada una son 1 o 2 consultas a Google. El punto también va a geocodigos (el mapa de la ruta del
// día), sin pisar un punto que alguien corrió a mano.
const PLACES_URL = (env: Env) => env.GOOGLE_PLACES_API_URL ?? 'https://places.googleapis.com/v1';
interface PlaceTexto { id?: string; formattedAddress?: string; location?: { latitude: number; longitude: number }; addressComponents?: Array<{ longText?: string; types?: string[] }> }

async function buscarEnGoogle(env: Env, q: string, out: { consultas: number }): Promise<PlaceTexto | null> {
  out.consultas++;
  const res = await fetch(`${PLACES_URL(env)}/places:searchText`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GOOGLE_MAPS_API_KEY!, 'x-goog-fieldmask': 'places.id,places.formattedAddress,places.location,places.addressComponents' },
    body: JSON.stringify({ textQuery: q, languageCode: 'es', regionCode: 'ar', pageSize: 1 }),
  });
  if (!res.ok) throw new Error(`Google Maps ${res.status}`);
  return ((await res.json()) as { places?: PlaceTexto[] }).places?.[0] ?? null;
}

// Google la ubicó donde dice el texto: en esa altura y, si los dos traen código postal, en el mismo.
export function cierraConGoogle(p: { altura: string | null; cp: string | null }, g: PlaceTexto | null) {
  if (!g?.id || !g.location || !p.altura) return false;
  const comp = (t: string) => (g.addressComponents ?? []).filter((c) => c.types?.includes(t)).map((c) => c.longText ?? '');
  if (!comp('street_number').includes(p.altura)) return false;
  const cpG = comp('postal_code')[0]?.match(/\d{4}/)?.[0];
  return !p.cp || !cpG || cpG === p.cp;
}

export async function ubicarEntregas(env: Env, limite = 10) {
  const out = { buscadas: 0, ubicadas: 0, quedan: 0, consultas: 0 };
  if (!env.GOOGLE_MAPS_API_KEY) return out;
  const db = env.DB;
  const { results } = await db.prepare(`SELECT record_id, direccion FROM direcciones_finnegans WHERE direccion IS NOT NULL AND geo_at IS NULL ORDER BY at DESC LIMIT ?`)
    .bind(limite + 1).all<{ record_id: number; direccion: string }>();
  out.quedan = Math.max(0, results.length - limite);
  for (const r of results.slice(0, limite)) {
    const p = partesDireccion(r.direccion);
    let g: PlaceTexto | null = null;
    try {
      if (p.consulta) {
        g = await buscarEnGoogle(env, `${p.consulta}, Argentina`, out);
        if (!cierraConGoogle(p, g) && p.cp) g = await buscarEnGoogle(env, `${p.calle}, ${p.cp}, Argentina`, out);
      }
    } catch (e) { console.error('entregas: Google Maps', (e as Error).message); break; }   // se intenta la próxima vez
    out.buscadas++;
    const ok = cierraConGoogle(p, g);
    const at = now();
    // Solo si sigue siendo el mismo texto (pudo cambiar mientras se buscaba).
    const stmts = [db.prepare(`UPDATE direcciones_finnegans SET place_id = ?, direccion_google = ?, lat = ?, lng = ?, detalle = ?, geo_at = ? WHERE record_id = ? AND direccion = ?`)
      .bind(ok ? g!.id! : null, ok ? g!.formattedAddress ?? null : null, ok ? g!.location!.latitude : null, ok ? g!.location!.longitude : null, p.detalle, at, r.record_id, r.direccion)];
    if (ok && g!.formattedAddress) {
      stmts.push(db.prepare(`INSERT INTO geocodigos (clave, direccion, lat, lng, ok, manual, at) VALUES (?, ?, ?, ?, 1, 0, ?)
        ON CONFLICT (clave) DO UPDATE SET lat = excluded.lat, lng = excluded.lng, ok = 1, at = excluded.at WHERE geocodigos.manual = 0`)
        .bind(claveDireccion(g!.formattedAddress), g!.formattedAddress, g!.location!.latitude, g!.location!.longitude, at));
      out.ubicadas++;
    }
    await db.batch(stmts);
  }
  return out;
}
