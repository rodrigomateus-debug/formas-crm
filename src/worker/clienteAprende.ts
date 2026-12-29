import type { Ctx, Env, User } from './env';
import { HttpError, now } from './env';
import { agregarPide, clienteDePedido, codigosDe, elPedido, empresa, ocDeRotulo, pideDe, ponerCodigos, puedeQuitarPide, quitarPide, type Cliente, type ConCodigo } from './clientePide';
import { claveLugar, mismoOperador, operadorDe, PREGUNTA_ACA, PREGUNTA_SIEMPRE, TIPOS_PIDE, vigentes, type Pide, type Pregunta, type Respuesta, type TipoPide } from '../../web/src/rotuloPide';

// El Hub aprende cómo trabaja cada cliente (pedido de Rodrigo del 29/12/2026; docs/CLIENTE-PIDE.md): pregunta corto, donde está quien
// lo sabe, y nunca arma una regla solo. Tres preguntas:
//   lugar   lo pide en otra dirección suya (o del mismo depósito que recibe) y de esta no se sabe
//   repite  se cargó a mano en varios pedidos, o hubo una no conformidad por el rótulo, y nadie anotó que lo pide
//   sigue   está anotado, pero se imprimió sin eso en varios pedidos
// Las sugerencias se calculan al leer; se guarda solo lo contestado (cliente_respuestas) y lo que pasó al imprimir (cliente_senales).

const VECES = 3;   // en cuántos pedidos distintos tiene que repetirse
const fecha = (at: string) => { const [, m, d] = at.slice(0, 10).split('-').map(Number); return `${d}/${m}`; };

interface FilaRespuesta { id: number; pregunta: Pregunta['pregunta']; tipo: TipoPide; company_id: number | null; clave: string | null; lugar: string | null; lugar_texto: string | null; regla: number | null; respuesta: 'si' | 'no' | 'no_se'; user_id: number | null; quien: string | null; at: string }
const DE = '(company_id = ?1 OR (company_id IS NULL AND clave = ?2))';

async function respuestasDe(db: D1Database, c: Cliente, conLugares: boolean) {
  return (await db.prepare(`SELECT r.*, u.name AS quien FROM cliente_respuestas r LEFT JOIN users u ON u.id = r.user_id
    WHERE r.borrada_at IS NULL AND (r.company_id = ?1 OR (r.company_id IS NULL AND r.clave = ?2) OR (?3 = 1 AND r.company_id IS NULL AND r.clave IS NULL)) ORDER BY r.id DESC`)
    .bind(c.company_id, c.clave, conLugares ? 1 : 0).all<FilaRespuesta>()).results;
}
// Las que dicen que no lo pide: se muestran para poder corregirlas. Un «sí» ya se ve como regla.
const noPide = (rs: FilaRespuesta[]): Respuesta[] => rs.filter((r) => r.respuesta === 'no' && r.pregunta !== 'sigue')
  .map((r) => ({ id: r.id, tipo: r.tipo, lugar: r.lugar, lugar_texto: r.lugar_texto, del_cliente: !!(r.company_id || r.clave), quien: r.quien, user_id: r.user_id, at: r.at }));

// Quién recibe en una dirección, según la libreta: «MARCA (DEPÓSITO)» es de «depósito».
async function operadores(db: D1Database, lugares: string[]) {
  const { results } = await db.prepare('SELECT nombre, direccion FROM lugares WHERE activo = 1 AND direccion IS NOT NULL').all<{ nombre: string; direccion: string }>();
  const out = new Map<string, string[]>();
  for (const l of results) { const k = claveLugar(l.direccion); if (lugares.includes(k)) out.set(k, [...(out.get(k) ?? []), operadorDe(l.nombre)]); }
  return out;
}

async function porLugar(db: D1Database, pide: Pide[], respuestas: FilaRespuesta[], calles: string[], user: User): Promise<Pregunta[]> {
  const out: Pregunta[] = [];
  let quienes: Map<string, string[]> | null = null;
  for (const calle of [...new Set(calles.filter((x) => /\d/.test(claveLugar(x))))]) {
    const lugar = claveLugar(calle), rigen = vigentes(pide, calle);
    for (const { id: tipo } of TIPOS_PIDE) {
      if (rigen.some((p) => p.tipo === tipo)) continue;
      const otras = pide.filter((p) => p.tipo === tipo && p.lugar && p.lugar !== lugar);
      let regla = otras.find((p) => p.cliente || p.company_id);
      if (!regla && otras.length) {
        // De todos los clientes que van ahí: solo si en las dos direcciones recibe el mismo.
        quienes ??= await operadores(db, [...new Set([...pide.map((p) => p.lugar).filter((x): x is string => !!x), ...calles.map(claveLugar)])]);
        const aca = quienes.get(lugar) ?? [];
        regla = otras.find((p) => (quienes!.get(p.lugar!) ?? []).some((a) => aca.some((b) => mismoOperador(a, b))));
      }
      if (!regla) continue;
      const delCliente = !!(regla.cliente || regla.company_id);
      if (respuestas.some((r) => r.pregunta === 'lugar' && r.tipo === tipo && r.lugar === lugar && !!(r.company_id || r.clave) === delCliente && (r.respuesta !== 'no_se' || r.user_id === user.id))) continue;
      out.push({ clave: `lugar:${tipo}:${delCliente ? 'cliente' : 'todos'}:${lugar}`, pregunta: 'lugar', tipo, lugar, lugar_texto: calle, texto: PREGUNTA_ACA[tipo],
        por: `${delCliente ? 'Este cliente lo pide' : 'Lo piden'} en ${regla.lugar_texto}.` });
    }
  }
  return out;
}

async function porRepeticion(db: D1Database, c: Cliente, pide: Pide[], respuestas: FilaRespuesta[], user: User, calles: string[] | null): Promise<Pregunta[]> {
  if (!c.company_id && !c.clave) return [];
  const reglas = calles ? pide.filter((p) => puedeQuitarPide(user, p)) : [];
  const [senales, sin, ncs] = await Promise.all([
    db.prepare(`SELECT senal, COUNT(*) AS n FROM cliente_senales WHERE ${DE} AND senal IN ('rotulo_oc', 'rotulo_codigo') GROUP BY senal`).bind(c.company_id, c.clave).all<{ senal: string; n: number }>(),
    reglas.length ? db.prepare('SELECT senal, motivo, at FROM cliente_senales WHERE senal IN (SELECT value FROM json_each(?)) ORDER BY at DESC LIMIT 500').bind(JSON.stringify(reglas.map((p) => `sin:${p.id}`))).all<{ senal: string; motivo: string | null; at: string }>() : { results: [] },
    c.company_id ? db.prepare("SELECT descripcion, fecha_reclamo FROM no_conformidades WHERE company_id = ? AND deleted_at IS NULL AND (descripcion LIKE '%tul%' OR descripcion LIKE '%etiquet%') ORDER BY fecha_reclamo DESC LIMIT 20").bind(c.company_id).all<{ descripcion: string; fecha_reclamo: string }>() : { results: [] },
  ]);
  const out: Pregunta[] = [];
  for (const p of reglas) {
    const desde = respuestas.find((r) => r.pregunta === 'sigue' && r.regla === p.id && (r.respuesta !== 'no_se' || r.user_id === user.id))?.at ?? '';
    const xs = sin.results.filter((x) => x.senal === `sin:${p.id}` && x.at > desde);
    if (xs.length >= VECES) out.push({ clave: `sigue:${p.id}`, pregunta: 'sigue', tipo: p.tipo, regla: p.id, lugar: p.lugar, lugar_texto: p.lugar_texto,
      texto: PREGUNTA_SIEMPRE[p.tipo].replace('¿Este cliente pide siempre', '¿Todavía piden'), por: `Se imprimió sin eso en ${xs.length} pedidos. El último: «${xs[0].motivo ?? ''}».` });
  }
  for (const { id: tipo } of TIPOS_PIDE) {
    // Si ya está anotado para el cliente, aunque sea en un lugar, lo de los otros se pregunta por lugar. Y si lo pide el lugar, alcanza con eso.
    if (pide.some((p) => p.tipo === tipo && (p.cliente || p.company_id)) || calles?.some((k) => vigentes(pide, k).some((p) => p.tipo === tipo))) continue;
    if (respuestas.some((r) => r.pregunta === 'repite' && r.tipo === tipo && (r.respuesta !== 'no_se' || r.user_id === user.id))) continue;
    const n = senales.results.find((x) => x.senal === tipo)?.n ?? 0, nc = ncs.results.find((x) => tipoDeNc(x.descripcion) === tipo);
    if (n < VECES && !nc) continue;
    // La no conformidad se nombra sin contar qué dice: no todos los que imprimen la pueden ver.
    out.push({ clave: `repite:${tipo}`, pregunta: 'repite', tipo, lugar: null, lugar_texto: null, texto: PREGUNTA_SIEMPRE[tipo],
      por: n >= VECES ? `Ya se cargó a mano en ${n} pedidos suyos.` : `Hubo una no conformidad por el rótulo el ${fecha(nc!.fecha_reclamo)}.` });
  }
  return out;
}
// De qué habla una no conformidad por el rótulo; si no está claro, de nada.
export function tipoDeNc(descripcion: string): TipoPide | null {
  const s = descripcion.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (!/\b(?:rotul|etiquet)/.test(s)) return null;
  if (/orden(?:es)? de compra|\boc\b/.test(s)) return 'rotulo_oc';
  if (/\bcodigos?\b/.test(s)) return 'rotulo_codigo';
  return /etiquetas? (?:del cliente|propias?|de ellos|que mand)/.test(s) ? 'rotulo_etiqueta' : null;
}

export async function aprender(db: D1Database, c: Cliente, pide: Pide[], calles: string[], user: User) {
  const respuestas = await respuestasDe(db, c, true);
  const [lugar, resto] = await Promise.all([porLugar(db, pide, respuestas, calles, user), porRepeticion(db, c, pide, respuestas, user, calles)]);
  return { preguntas: [...lugar, ...resto], no_pide: noPide(respuestas) };
}

// Todo junto, para los rótulos. Si lo que aprende falla, el rótulo sale igual.
export async function clienteParaRotular(env: Env, user: User, recordId: number | null, nombre: string | null, entregas: Array<{ calle: string; productos: ConCodigo[] }>, conFinnegans: boolean) {
  const c = await clienteDePedido(env.DB, recordId, nombre);
  const [pide, codigos] = await Promise.all([pideDe(env.DB, c), codigosDe(env.DB, c)]);
  const [oc, sabe] = await Promise.all([
    // Lo anotado para un lugar viene en todos los pedidos: solo cuenta si la entrega va ahí.
    ocDeRotulo(env, recordId, conFinnegans || entregas.some((e) => vigentes(pide, e.calle).some((p) => p.tipo === 'rotulo_oc'))),
    recordId ? aprender(env.DB, c, pide, entregas.map((e) => e.calle), user).catch((e) => { console.error('cliente-pide: preguntas', e); return null; }) : null,
  ]);
  ponerCodigos(entregas.flatMap((e) => e.productos), codigos, recordId);
  return { record_id: recordId, oc, pide, preguntas: sabe?.preguntas ?? [], no_pide: sabe?.no_pide ?? [] };
}

// ---------- Contestar ----------
async function contestar(db: D1Database, ctx: Ctx, c: Cliente, calle: string, b: Record<string, unknown>) {
  const respuesta = b.respuesta;
  if (respuesta !== 'si' && respuesta !== 'no' && respuesta !== 'no_se') throw new HttpError(400, 'La respuesta es si, no o no_se.');
  const pide = await pideDe(db, c), { preguntas } = await aprender(db, c, pide, [calle], ctx.user);
  const p = preguntas.find((x) => x.clave === b.clave);
  if (!p) throw new HttpError(409, 'Esa pregunta ya está contestada.');
  const deTodos = p.pregunta === 'lugar' && p.clave.startsWith(`lugar:${p.tipo}:todos:`);
  if (p.pregunta === 'sigue' && respuesta === 'no') await quitarPide(db, p.regla!);
  if (p.pregunta !== 'sigue' && respuesta === 'si') {
    await agregarPide(db, ctx, c, { tipo: p.tipo, alcance: p.pregunta === 'repite' ? 'cliente' : deTodos ? 'lugar' : 'cliente_lugar', lugar: p.lugar_texto, detalle: 'Se lo preguntó el Hub' });
  }
  await db.prepare('INSERT INTO cliente_respuestas (pregunta, tipo, company_id, clave, lugar, lugar_texto, regla, respuesta, user_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(p.pregunta, p.tipo, deTodos ? null : c.company_id, deTodos || c.company_id ? null : c.clave, p.lugar ?? null, p.lugar_texto ?? null, p.regla ?? null, respuesta, ctx.user.id, now()).run();
}
export async function contestarDeRotulo(db: D1Database, ctx: Ctx, b: Record<string, unknown>) {
  const c = await elPedido(db, Number(b.record_id)), calle = String(b.calle ?? '').slice(0, 200);
  await contestar(db, ctx, c, calle, b);
  return sabeDe(db, ctx.user, c, calle);
}
async function sabeDe(db: D1Database, user: User, c: Cliente, calle: string) {
  const pide = await pideDe(db, c);
  return { pide, ...await aprender(db, c, pide, [calle], user) };
}
export const sabeDePedido = async (db: D1Database, user: User, id: number, calle: string) => sabeDe(db, user, await elPedido(db, id), calle);

// ---------- Corregir lo contestado ----------
export async function filaRespuesta(db: D1Database, id: number) {
  const f = await db.prepare('SELECT *, NULL AS quien FROM cliente_respuestas WHERE id = ? AND borrada_at IS NULL').bind(id).first<FilaRespuesta>();
  if (!f) throw new HttpError(404, 'Esa respuesta ya no está.');
  return f;
}
export const quitarRespuesta = (db: D1Database, id: number) => db.prepare('UPDATE cliente_respuestas SET borrada_at = ? WHERE id = ?').bind(now(), id).run();

// ---------- La ficha de la empresa: lo que se repite y lo que se contestó que no ----------
export async function aprendeDeEmpresa(db: D1Database, user: User, id: number) {
  const c = await empresa(db, id), pide = await pideDe(db, c, false), respuestas = await respuestasDe(db, c, false);
  return { preguntas: await porRepeticion(db, c, pide, respuestas, user, null), no_pide: noPide(respuestas) };
}
export async function contestarDeEmpresa(db: D1Database, ctx: Ctx, id: number, b: Record<string, unknown>) {
  if (!String(b.clave ?? '').startsWith('repite:')) throw new HttpError(400, 'Eso se contesta al imprimir el rótulo.');
  await contestar(db, ctx, await empresa(db, id), '', b);
}
