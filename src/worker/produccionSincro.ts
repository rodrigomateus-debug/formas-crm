import type { Ctx, Env, User } from './env';
import { HttpError } from './env';
import { Budget } from './budget';
import { puedeEditarProduccion } from './produccion';
import { esMarketing, ladoComercial } from './alcance';
import { finnegansToken } from './finnegans';
import { revisarAnulados } from './anuladosFin';
import { aplicarAnulados, aplicarPedidos } from './pedidosfin';
import { crearPdvsDelHub } from './produccionhub';
import { porTramos } from './sincroPedido';
import { sincroPorPdvNuevo } from './sincrostp';
import { hoyBsAs, sumarDias } from './cronograma';
import { entregasPorPedido, pedidosAnulados, pedidosNuevos } from '../../scripts/pedidos-totales.mjs';
import { aplicarEntregas, ubicarEntregas } from './entregasFin';

// «Traer pedidos nuevos» de Producción (pedido de Rodrigo del 15/12/2026): un botón que trae ya de Finnegans los pedidos de
// venta nuevos y les arma el PDV, sin esperar la corrida de cada hora (scripts/pedidos-totales.mjs, que da de alta los pedidos)
// ni la de cada 10 minutos (syncClickup → crearPdvsDelHub, que arma los PDV).
//
// Hace lo mismo que esas dos corridas, con las mismas funciones:
//   1. el informe de pedidos de venta de los últimos 15 días, de Formas Publicitarias y de FP DEMO (dos consultas, más el
//      token): da de alta los que el Hub no tiene y pasa a «Anulado» los anulados (pedidosfin.ts);
//   2. el PDV de cada pedido nuevo con sus productos (produccionhub.ts), con el tope de consultas de la corrida: si quedan,
//      siguen en la próxima (la de cada 10 minutos o el próximo toque).
// Finnegans cobra por consulta y la base del Hub se cuida (d1-sobrecarga): el botón es de todos y se puede tocar una vez cada
// 2 minutos y hasta 15 veces por hora. Mientras corre una importación de HubSpot, arma menos PDV por toque.
//
// Lo ven y lo tocan los que editan Producción: administradores y perfil Producción (también con otro perfil además). No: Ventas,
// Back office y Marketing (no tienen la pantalla Producción), Logística sola (la mira, no la edita) y los de solo lectura.

const CADA_MS = 2 * 60_000;
const POR_HORA = 15;
const DIAS = 15;
const PDVS_POR_TOQUE = 20;
const PDVS_CON_HUBSPOT = 5;
// Si una corrida quedó marcada «en curso» más de esto (se cortó el Worker), se libera.
const COLGADA_MS = 5 * 60_000;
const CLAVE = 'produccion_sincro';
const EMPRESAS = ['EMPRE01', '7'];

// Los mismos que editan Producción (produccion.ts): administradores y perfil Producción, no los de solo lectura.
export const puedeTraerPedidos = (u: User) => puedeEditarProduccion(u);
// Desde el campo «N° de PDV» de un negocio (pdvNegocio.ts), cuando el número todavía no está en el Hub: también el lado
// comercial (Comercial y Back office), con el mismo turno de 2 minutos para todos. No Marketing ni los de solo lectura.
export const puedeTraerDesdeNegocio = (u: User) => u.role !== 'viewer' && (puedeTraerPedidos(u) || (ladoComercial(u) && !esMarketing(u)));

export interface TraerResultado {
  pedidos_nuevos: number; completados: number; anulados: number;
  pdvs_armados: number; sin_productos: number; quedan: boolean;
  replica_clickup: boolean; hubspot_en_curso: boolean;
  at: string; por: string; proximo: string; consultas: number;
}
interface Estado { at?: string; por?: string; en_curso?: boolean; ultimas?: string[]; resultado?: TraerResultado | null; error?: string | null }

async function leerEstado(db: D1Database) {
  const r = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(CLAVE).first<{ value: string }>();
  let e: Estado = {};
  try { e = r ? JSON.parse(r.value) as Estado : {}; } catch { /* vacío */ }
  return { crudo: r?.value ?? null, e };
}

// Cuándo se puede de nuevo (null: ya) y por qué no.
function turno(e: Estado, ahora: number): { proximo: string | null; motivo: string | null } {
  if (e.en_curso && e.at && ahora - Date.parse(e.at) < COLGADA_MS) return { proximo: new Date(Date.parse(e.at) + CADA_MS).toISOString(), motivo: `${e.por ?? 'Alguien'} ya está trayendo los pedidos nuevos. Esperá un momento.` };
  if (e.at && ahora - Date.parse(e.at) < CADA_MS) {
    const prox = Date.parse(e.at) + CADA_MS;
    const min = Math.max(1, Math.ceil((prox - ahora) / 60_000));
    return { proximo: new Date(prox).toISOString(), motivo: `Se trajeron hace un momento (${e.por ?? 'alguien'}). Se puede de nuevo en ${min} minuto${min === 1 ? '' : 's'}.` };
  }
  const enLaHora = (e.ultimas ?? []).filter((t) => ahora - Date.parse(t) < 3600_000).sort();
  if (enLaHora.length >= POR_HORA) {
    const prox = Date.parse(enLaHora[0]) + 3600_000;
    const min = Math.max(1, Math.ceil((prox - ahora) / 60_000));
    return { proximo: new Date(prox).toISOString(), motivo: `Ya se trajeron ${POR_HORA} veces en la última hora (Finnegans cobra por consulta). Se puede de nuevo en ${min} minuto${min === 1 ? '' : 's'}; igual entran solos cada hora.` };
  }
  return { proximo: null, motivo: null };
}

// Para el botón: la última vez y cuándo se puede de nuevo.
export async function estadoTraerPedidos(db: D1Database, user: User) {
  const { e } = await leerEstado(db);
  const t = turno(e, Date.now());
  return { puede: puedeTraerPedidos(user), en_curso: !!(e.en_curso && t.motivo), ultima: e.at ? { at: e.at, por: e.por ?? null, resultado: e.resultado ?? null, error: e.error ?? null } : null,
    proximo: t.proximo };
}

// ¿Está corriendo una importación de HubSpot (workflow «Sincronizar desde HubSpot»)? Sin el token de GitHub o si GitHub no
// contesta, se toma que no.
async function hubspotEnCurso(env: Env, b: Budget) {
  const token = env.GITHUB_DISPATCH_TOKEN;
  if (!token || b.left() < 10) return false;
  try {
    b.take();
    const res = await fetch(`${env.GITHUB_API_URL ?? 'https://api.github.com'}/repos/${env.GITHUB_REPO ?? 'rodrigomateus-debug/formas-crm'}/actions/workflows/sincronizar-hubspot.yml/runs?status=in_progress&per_page=1`, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'formas-crm', 'x-github-api-version': '2022-11-28' },
    });
    if (!res.ok) return false;
    return ((await res.json<{ total_count?: number }>()).total_count ?? 0) > 0;
  } catch { return false; }
}

export async function traerPedidosNuevos(env: Env, ctx: Ctx, opts: { desdeNegocio?: boolean } = {}): Promise<TraerResultado> {
  const db = env.DB;
  if (!(opts.desdeNegocio ? puedeTraerDesdeNegocio(ctx.user) : puedeTraerPedidos(ctx.user))) throw new HttpError(403, 'Traer los pedidos nuevos de Finnegans es de Producción y los administradores.');
  const ahora = Date.now();
  const at = new Date(ahora).toISOString();
  // Se toma el turno antes de consultar (compara y cambia): dos toques a la vez no consultan dos veces.
  await db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES (?, '{}')").bind(CLAVE).run();
  const { crudo, e } = await leerEstado(db);
  const t = turno(e, ahora);
  if (t.motivo) throw new HttpError(429, t.motivo, { proximo: t.proximo });
  const ultimas = [...(e.ultimas ?? []).filter((x) => ahora - Date.parse(x) < 3600_000), at];
  const tomado = await db.prepare('UPDATE settings SET value = ? WHERE key = ? AND value = ?')
    .bind(JSON.stringify({ ...e, at, por: ctx.user.name, en_curso: true, ultimas, error: null }), CLAVE, crudo ?? '{}').run();
  if (!tomado.meta.changes) throw new HttpError(429, 'Alguien ya está trayendo los pedidos nuevos. Esperá un momento.');

  const b = Budget.of(env);
  try {
    const token = await finnegansToken(env, b);
    if (!token) throw new HttpError(503, 'Falta conectar Finnegans (FINNEGANS_CLIENT_ID y FINNEGANS_CLIENT_SECRET).');
    const hoy = hoyBsAs();
    const desde = sumarDias(hoy, -DIAS);
    const filas: Array<Array<Record<string, any>>> = [];
    for (const emp of EMPRESAS) filas.push(await porTramos(env, token, b, 'AnalisisdePedidosdeVentaPorProducto', { PARAMWEBREPORT_Empresa: emp }, desde, hoy));
    // Como la corrida de cada hora: si un número estuviera en las dos empresas, vale el de Formas (va último).
    const nuevos = await aplicarPedidos(env, { ...pedidosNuevos(filas[1], desde), ...pedidosNuevos(filas[0], desde) });
    const anul = await aplicarAnulados(env, [...pedidosAnulados(filas[0]), ...pedidosAnulados(filas[1])]);
    // Los anulados no salen en el informe: los del Hub de esos días que no vinieron se consultan (anuladosFin.ts).
    if (b.left() > 20) anul.anulados += (await revisarAnulados(env, filas.flat().map((f) => String(f.DOCNROINT ?? '')), desde, hoy, b)).anulados;
    // Y la dirección de entrega de cada uno (dirección u observaciones de entrega; entregasFin.ts).
    await aplicarEntregas(db, entregasPorPedido(filas));
    // Las de los pedidos nuevos, ya ubicadas en Google Maps (hasta 3: 1 o 2 consultas cada una).
    if (b.left() > 12) { const g = await ubicarEntregas(env, 3); for (let i = 0; i < g.consultas; i++) b.take(); }
    // Un pedido nuevo: que lleguen ya el costo del logo y las fotos de su cotización del STP (sincrostp.ts; no frena si falla).
    if (nuevos.creados && b.left() > 5) { b.take(); b.take(); await sincroPorPdvNuevo(env, 'Producción: traer pedidos nuevos'); }
    const hubspot = await hubspotEnCurso(env, b);
    const hub = await crearPdvsDelHub(env, hubspot ? PDVS_CON_HUBSPOT : PDVS_POR_TOQUE, b);
    const replica = 'skipped' in hub;
    const out: TraerResultado = {
      pedidos_nuevos: nuevos.creados, completados: nuevos.completados, anulados: anul.anulados,
      pdvs_armados: replica ? 0 : hub.creados, sin_productos: replica ? 0 : hub.sin_productos, quedan: replica ? false : hub.quedan,
      replica_clickup: replica, hubspot_en_curso: hubspot,
      at, por: ctx.user.name, proximo: new Date(ahora + CADA_MS).toISOString(), consultas: b.used,
    };
    await db.prepare('UPDATE settings SET value = ? WHERE key = ?').bind(JSON.stringify({ at, por: ctx.user.name, en_curso: false, ultimas, resultado: out, error: null }), CLAVE).run();
    return out;
  } catch (err) {
    // Si Finnegans falló, se puede reintentar en un minuto (no en dos) y el intento no cuenta para la hora.
    const reintento = new Date(ahora - CADA_MS + 60_000).toISOString();
    await db.prepare('UPDATE settings SET value = ? WHERE key = ?')
      .bind(JSON.stringify({ at: reintento, por: ctx.user.name, en_curso: false, ultimas: ultimas.slice(0, -1), resultado: e.resultado ?? null, error: (err as Error).message }), CLAVE).run();
    if (err instanceof HttpError || /\bD1\b|D1_/.test((err as Error).message)) throw err;
    // Un corte de red con Finnegans trae el mismo texto que una base sobrecargada: se dice con otras palabras (como sincroPedido.ts).
    const msg = (err as Error).message;
    throw new HttpError(502, `No se pudo leer Finnegans: ${/network connection lost|fetch failed|connect/i.test(msg) ? 'no contestó' : msg}. Probá de nuevo en un minuto.`);
  }
}

// El texto corto del resultado (botón y conector).
export function textoTraer(r: TraerResultado) {
  const n = (k: number, uno: string, varios: string) => `${k} ${k === 1 ? uno : varios}`;
  const partes = [r.pedidos_nuevos ? n(r.pedidos_nuevos, 'pedido nuevo', 'pedidos nuevos') : 'Sin pedidos nuevos en Finnegans'];
  if (!r.replica_clickup && r.pdvs_armados) partes.push(n(r.pdvs_armados, 'PDV armado', 'PDV armados'));
  if (r.anulados) partes.push(n(r.anulados, 'anulado', 'anulados'));
  if (r.sin_productos) partes.push(`${n(r.sin_productos, 'pedido', 'pedidos')} sin productos todavía`);
  if (r.quedan) partes.push('quedan más: siguen solos en unos minutos');
  if (r.replica_clickup) partes.push('los PDV los arma ClickUp (réplica prendida)');
  return partes.join(' · ');
}
