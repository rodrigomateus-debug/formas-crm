import type { Ctx, Env, User } from './env';
import { tienePerfil } from './alcance';
import { HttpError, now } from './env';
import { companyKey } from './clickup';
import { claveProducto } from './entran';
import { finnegansPedidoVenta, finnegansToken } from './finnegans';
import { grupoIdDe } from './grupos';
import { destinoDePedido } from './logistica';
import { claveLugar, faltantesPide, numeroOc, ocDeFinnegans, TIPOS_PIDE, vigentes, type Pide, type TipoPide } from '../../web/src/rotuloPide';

// Cómo trabaja cada cliente (pedido de Rodrigo del 29/12/2026: «que los avisos sean específicos por cliente»; docs/CLIENTE-PIDE.md).
// Tres cosas: lo que pide sí o sí (cliente_pide), el nombre y el código que usa para cada producto (cliente_codigos) y el número de
// su orden de compra para el rótulo (rotulo_oc). Todo lo confirma una persona: el Hub no arma reglas solo.
// No es una anotación de Logística (logistica.ts), que es texto libre para el que entrega: esto el Hub lo controla.

const texto = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
export interface Cliente { company_id: number | null; nombre: string | null; clave: string | null }
const claveDe = (nombre: string | null | undefined) => { const k = companyKey(String(nombre ?? '')); return k.length >= 3 ? k : null; };

export async function clienteDePedido(db: D1Database, recordId: number | null, nombre?: string | null): Promise<Cliente> {
  const d = recordId ? await destinoDePedido(db, recordId) : null;
  const n = d?.company_id ? d.nombre ?? null : nombre || d?.nombre || null;
  return { company_id: d?.company_id ?? null, nombre: n, clave: claveDe(n) };
}
export async function empresa(db: D1Database, id: number): Promise<Cliente> {
  const r = await db.prepare("SELECT name FROM records WHERE id = ? AND object_type = 'company' AND archived = 0").bind(id).first<{ name: string }>();
  if (!r) throw new HttpError(404, 'Esa empresa no está.');
  return { company_id: id, nombre: r.name, clave: claveDe(r.name) };
}

interface FilaPide { id: number; tipo: TipoPide; company_id: number | null; nombre: string | null; grupo: number; lugar: string | null; lugar_texto: string | null; detalle: string | null; user_id: number | null; quien: string | null; created_at: string }
const aPide = (f: FilaPide): Pide => ({ id: f.id, tipo: f.tipo, cliente: f.nombre, company_id: f.company_id, grupo: !!f.grupo, lugar: f.lugar, lugar_texto: f.lugar_texto, detalle: f.detalle, quien: f.quien, user_id: f.user_id, at: f.created_at });

// Lo de este cliente, lo de su grupo si se dijo que vale para todas, y lo de cada lugar de entrega (sin cliente). En la ficha de la
// empresa, los lugares no van: son de todos.
export async function pideDe(db: D1Database, c: Cliente, conLugares = true): Promise<Pide[]> {
  const { results } = await db.prepare(`SELECT p.*, u.name AS quien FROM cliente_pide p LEFT JOIN users u ON u.id = p.user_id
    WHERE p.borrada_at IS NULL AND (p.company_id = ?1 OR (p.company_id IS NULL AND p.clave = ?2) OR (?3 = 1 AND p.company_id IS NULL AND p.clave IS NULL)
      OR (p.grupo = 1 AND p.company_id IN (SELECT o.company_id FROM grupo_empresas g JOIN grupo_empresas o ON o.grupo_id = g.grupo_id WHERE g.company_id = ?1)))
    ORDER BY p.id`).bind(c.company_id, c.clave, conLugares ? 1 : 0).all<FilaPide>();
  return results.map(aPide);
}

// `alcance`: cliente (todas sus entregas), cliente_lugar (las suyas a esa dirección) o lugar (todo lo que va ahí, de quien sea).
export async function agregarPide(db: D1Database, ctx: Ctx, c: Cliente, b: Record<string, unknown>) {
  const tipo = TIPOS_PIDE.find((t) => t.id === b.tipo)?.id;
  if (!tipo) throw new HttpError(400, `Elegí qué pide: ${TIPOS_PIDE.map((t) => t.id).join(', ')}.`);
  const alcance = b.alcance === 'lugar' || b.alcance === 'cliente_lugar' ? b.alcance : 'cliente';
  const direccion = texto(b.lugar, 200), lugar = alcance === 'cliente' ? null : claveLugar(direccion);
  if (alcance !== 'cliente' && !/\d/.test(lugar ?? '')) throw new HttpError(400, 'Falta la dirección con su altura.');
  const de = alcance === 'lugar' ? null : c;
  if (de && !de.company_id && !de.clave) throw new HttpError(400, 'No se sabe de qué cliente es.');
  const grupo = de?.company_id && b.grupo === true && await grupoIdDe(db, de.company_id) ? 1 : 0;
  const ya = await db.prepare(`SELECT id FROM cliente_pide WHERE borrada_at IS NULL AND tipo = ? AND company_id IS ? AND clave IS ? AND lugar IS ?`)
    .bind(tipo, de?.company_id ?? null, de && !de.company_id ? de.clave : null, lugar).first<{ id: number }>();
  if (ya) throw new HttpError(409, 'Eso ya está anotado.');
  await db.prepare('INSERT INTO cliente_pide (tipo, company_id, clave, nombre, grupo, lugar, lugar_texto, detalle, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(tipo, de?.company_id ?? null, de && !de.company_id ? de.clave : null, de?.nombre ?? null, grupo, lugar, lugar ? direccion : null, texto(b.detalle, 300) || null, ctx.user.id, now()).run();
}

export const elPedido = async (db: D1Database, id: number) => {
  if (!id || !(await db.prepare("SELECT 1 FROM records WHERE id = ? AND object_type = 'order' AND archived = 0").bind(id).first())) throw new HttpError(404, 'Ese pedido no está en el Hub.');
  return clienteDePedido(db, id, (await db.prepare('SELECT cliente FROM produccion WHERE record_id = ? AND es_pdv = 1 LIMIT 1').bind(id).first<{ cliente: string | null }>())?.cliente);
};
export async function agregarDesdeRotulo(db: D1Database, ctx: Ctx, b: Record<string, unknown>) {
  const c = await elPedido(db, Number(b.record_id));
  await agregarPide(db, ctx, c, b);
  return pideDe(db, c);
}
// También vale para una respuesta (clienteAprende.ts).
export const puedeQuitarPide = (u: User, f: { user_id: number | null }) => f.user_id === u.id || u.role === 'admin' || tienePerfil(u, 'logistica') || tienePerfil(u, 'produccion');
export async function filaPide(db: D1Database, id: number) {
  const f = await db.prepare('SELECT *, NULL AS quien FROM cliente_pide WHERE id = ? AND borrada_at IS NULL').bind(id).first<FilaPide>();
  if (!f) throw new HttpError(404, 'Eso ya no está anotado.');
  return f;
}
export const quitarPide = (db: D1Database, id: number) => db.prepare('UPDATE cliente_pide SET borrada_at = ? WHERE id = ?').bind(now(), id).run();

// ---------- El nombre y el código que usa el cliente ----------
export interface CodigoCliente { id: number; producto: string; nuestro: string; nombre: string | null; codigo: string | null; record_id: number | null; at: string }
const plano = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
// Un genérico sin describir no dice qué producto es: lo suyo vale solo en ese pedido.
const claveCodigo = (nombre: string, recordId: number | null) => claveProducto(nombre) ?? (recordId ? `${recordId}: ${plano(nombre)}` : null);
const DEL_CLIENTE = '(company_id = ? OR (company_id IS NULL AND clave = ?))';

export async function codigosDe(db: D1Database, c: Cliente): Promise<CodigoCliente[]> {
  if (!c.company_id && !c.clave) return [];
  return (await db.prepare(`SELECT id, producto, nuestro, nombre, codigo, record_id, at FROM cliente_codigos WHERE ${DEL_CLIENTE} ORDER BY at DESC, id DESC LIMIT 1000`).bind(c.company_id, c.clave).all<CodigoCliente>()).results;
}
export interface ConCodigo { nombre: string; base?: string; codigo?: string; en_cliente?: string; recordado?: string }
// `recordado`: viene de otro pedido, y cuándo se usó. Hay clientes que dan un código nuevo en cada compra: hay que mirarlo.
export function ponerCodigos(productos: ConCodigo[], codigos: CodigoCliente[], recordId: number | null) {
  for (const p of productos) {
    const k = claveCodigo(p.base ?? p.nombre, recordId), x = k && codigos.find((y) => y.producto === k);
    if (x) Object.assign(p, { codigo: x.codigo ?? '', en_cliente: x.nombre ?? '' }, x.record_id === recordId ? {} : { recordado: x.at.slice(0, 10) });
  }
}

// ---------- La orden de compra para el rótulo ----------
export interface OcRotulo { numero: string | null; origen: 'mano' | 'archivo' | 'finnegans' | null }
const FRESCO_MS = 12 * 3600_000;
// Primero lo que se escribió para el rótulo; después, la que está adjunta en el pedido; si no, la que cargaron en Finnegans, que se
// pregunta solo si hace falta (Corporate, o un cliente que la pide) y como mucho cada 12 horas (cobra por consulta). Si Finnegans no contesta, el rótulo sale igual.
export async function ocDeRotulo(env: Env, recordId: number | null, conFinnegans: boolean): Promise<OcRotulo> {
  if (!recordId) return { numero: null, origen: null };
  const db = env.DB;
  const [guardada, archivos, pedido] = await Promise.all([
    db.prepare('SELECT numero, origen, at FROM rotulo_oc WHERE record_id = ?').bind(recordId).first<{ numero: string | null; origen: 'mano' | 'finnegans'; at: string }>(),
    db.prepare('SELECT numero FROM oc_cliente WHERE record_id = ? AND archived_at IS NULL AND numero IS NOT NULL ORDER BY id').bind(recordId).all<{ numero: string }>(),
    db.prepare("SELECT json_extract(props, '$.pedido_finnegans') AS pedido FROM records WHERE id = ? AND object_type = 'order'").bind(recordId).first<{ pedido: string | null }>(),
  ]);
  if (guardada?.origen === 'mano' && guardada.numero) return { numero: guardada.numero, origen: 'mano' };
  if (archivos.results.length) return { numero: [...new Set(archivos.results.map((x) => x.numero))].join(' / ').slice(0, 60), origen: 'archivo' };
  const vieja: OcRotulo = guardada?.origen === 'finnegans' && guardada.numero ? { numero: guardada.numero, origen: 'finnegans' } : { numero: null, origen: null };
  if (!conFinnegans || !pedido?.pedido || (guardada?.origen === 'finnegans' && Date.now() - Date.parse(guardada.at) < FRESCO_MS)) return vieja;
  const leer = async (): Promise<OcRotulo> => {
    const token = await finnegansToken(env);
    if (!token) return vieja;
    const numero = ocDeFinnegans(await finnegansPedidoVenta(env, token, pedido.pedido!));
    await db.prepare(`INSERT INTO rotulo_oc (record_id, numero, origen, at) VALUES (?, ?, 'finnegans', ?)
      ON CONFLICT(record_id) DO UPDATE SET numero = excluded.numero, origen = excluded.origen, user_id = NULL, at = excluded.at WHERE rotulo_oc.origen <> 'mano'`).bind(recordId, numero, now()).run();
    return { numero, origen: numero ? 'finnegans' : null };
  };
  let reloj: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([leer(), new Promise<OcRotulo>((r) => { reloj = setTimeout(() => r(vieja), 4000); })]); } catch { return vieja; } finally { clearTimeout(reloj); }
}
// La hoja que abre Claude no sale si falta algo que el cliente pide, salvo que hoy se haya dicho por qué se imprime igual (guardarDeRotulo).
export async function exigirPide(db: D1Database, c: { record_id: number | null; oc: OcRotulo; pide: Pide[] }, entregas: Array<{ calle: string; productos: ConCodigo[] }>, etiqueta: boolean) {
  const falta = [...new Set(entregas.flatMap((e) => faltantesPide(vigentes(c.pide, e.calle), { oc: c.oc.numero ?? '', productos: e.productos, etiqueta })))];
  if (!falta.length) return;
  const desde = new Date(Date.now() - 12 * 3600_000).toISOString();
  if (c.record_id && await db.prepare('SELECT 1 FROM rotulo_igual WHERE record_id = ? AND at > ?').bind(c.record_id, desde).first()) return;
  throw new HttpError(400, `Este cliente lo pide sí o sí. ${falta.join(' ')} Completalo o decí por qué se imprime igual.`);
}

// Lo que se completó al imprimir: queda para la próxima. Vacío un código, se olvida. `igual`: se imprimió sin algo que el cliente pide.
export async function guardarDeRotulo(db: D1Database, ctx: Ctx, b: Record<string, unknown>) {
  const recordId = Number(b.record_id) || null;
  const c = await elPedido(db, recordId ?? 0);
  const at = now(), user = ctx.user.id, stmts: D1PreparedStatement[] = [];
  // Lo que pasó en este pedido, para notar lo que se repite (clienteAprende.ts). Una vez por pedido.
  const senal = (cual: string, motivo: string | null = null) => stmts.push(db.prepare(`INSERT INTO cliente_senales (record_id, senal, company_id, clave, motivo, at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(record_id, senal) DO UPDATE SET motivo = excluded.motivo, at = excluded.at`).bind(recordId, cual, c.company_id, c.company_id ? null : c.clave, motivo, at));
  if (b.oc !== undefined) {
    const numero = texto(b.oc, 60);
    stmts.push(numero ? db.prepare(`INSERT INTO rotulo_oc (record_id, numero, origen, user_id, at) VALUES (?, ?, 'mano', ?, ?)
      ON CONFLICT(record_id) DO UPDATE SET numero = excluded.numero, origen = excluded.origen, user_id = excluded.user_id, at = excluded.at`).bind(recordId, numero, user, at)
      : db.prepare('DELETE FROM rotulo_oc WHERE record_id = ?').bind(recordId));
    if (numero) senal('rotulo_oc');
  }
  if (Array.isArray(b.codigos) && b.codigos.length) {
    if (!c.company_id && !c.clave) throw new HttpError(400, 'No se sabe de qué cliente es este pedido.');
    const porProducto = new Map<string, Array<{ nuestro: string; nombre: string; codigo: string }>>();
    for (const x of b.codigos.slice(0, 200) as Array<Record<string, unknown> | null>) {
      const nuestro = texto(x?.producto, 200), k = nuestro ? claveCodigo(nuestro, recordId) : null;
      if (!k) throw new HttpError(400, 'Falta de qué producto es el código.');
      porProducto.set(k, [...(porProducto.get(k) ?? []), { nuestro, nombre: texto(x?.nombre, 120), codigo: texto(x?.codigo, 40) }]);
    }
    if ([...porProducto.values()].flat().some((x) => x.codigo)) senal('rotulo_codigo');
    for (const [k, xs] of porProducto) {
      // Dos productos con el mismo nombre y códigos distintos (dos genéricos sin describir): no se sabe cuál es cuál y no se recuerda ninguno.
      const distintos = new Set(xs.map((x) => x.codigo).filter(Boolean)).size > 1;
      const { nuestro, nombre, codigo } = distintos ? { ...xs[0], nombre: '', codigo: '' } : xs.find((x) => x.codigo && x.nombre) ?? xs.find((x) => x.codigo) ?? xs.find((x) => x.nombre) ?? xs[0];
      stmts.push(db.prepare(`DELETE FROM cliente_codigos WHERE ${DEL_CLIENTE} AND producto = ?`).bind(c.company_id, c.clave, k));
      if (nombre || codigo) stmts.push(db.prepare('INSERT INTO cliente_codigos (company_id, clave, producto, nuestro, nombre, codigo, record_id, user_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(c.company_id, c.company_id ? null : c.clave, k, nuestro, nombre || null, codigo || null, recordId, user, at));
    }
  }
  const igual = b.igual as { falta?: unknown; motivo?: unknown; reglas?: unknown } | undefined;
  if (igual) {
    const motivo = texto(igual.motivo, 300);
    if (motivo.length < 3) throw new HttpError(400, 'Decí por qué se imprime igual.');
    stmts.push(db.prepare('INSERT INTO rotulo_igual (record_id, falta, motivo, user_id, at) VALUES (?, ?, ?, ?, ?)').bind(recordId, texto(igual.falta, 300) || 'algo que pide el cliente', motivo, user, at));
    // Qué reglas no se cumplieron, de las que valen para este cliente.
    const reglas = Array.isArray(igual.reglas) ? igual.reglas.map(Number) : [];
    if (reglas.length) for (const p of await pideDe(db, c)) if (reglas.includes(p.id)) senal(`sin:${p.id}`, motivo);
  }
  if (stmts.length) await db.batch(stmts);
  return { ok: true };
}

// ---------- La ficha de la empresa ----------
export async function pideDeEmpresa(db: D1Database, id: number) {
  const c = await empresa(db, id);
  const [pide, codigos, grupo] = await Promise.all([pideDe(db, c, false), codigosDe(db, c), grupoIdDe(db, id)]);
  return { pide, codigos: codigos.map(({ id: i, nuestro, nombre, codigo, at }) => ({ id: i, nuestro, nombre, codigo, at })), con_grupo: !!grupo };
}
export const agregarAEmpresa = async (db: D1Database, ctx: Ctx, id: number, b: Record<string, unknown>) => agregarPide(db, ctx, await empresa(db, id), { ...b, alcance: texto(b.lugar, 200) ? 'cliente_lugar' : 'cliente' });
export async function olvidarCodigo(db: D1Database, companyId: number, id: number) {
  const c = await empresa(db, companyId);
  const r = await db.prepare(`DELETE FROM cliente_codigos WHERE id = ? AND ${DEL_CLIENTE}`).bind(id, c.company_id, c.clave).run();
  if (!r.meta.changes) throw new HttpError(404, 'Ese código ya no está.');
}
