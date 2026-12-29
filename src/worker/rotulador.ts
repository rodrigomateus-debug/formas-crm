// El Rotulador (pedido de Rodrigo del 28/12/2026; docs/ROTULOS.md): una página aparte (web/rotulador, en /rotulador/) para
// hacer los rótulos eligiendo solo el PDV, tenga o no fecha de entrega. Acá se arma lo que viene cargado: cada entrega con
// su dirección, quién recibe, el expreso, los productos y los bultos, resueltos igual que en la ruta del día.
//
// Lo único que guarda es un expreso nuevo, en la libreta (nuevoExpreso). Lo que la persona divide o corrige queda en su navegador y no toca el pedido, el Cronograma ni los bultos.
import type { Ctx, Env, User } from './env';
import { HttpError } from './env';
import { SIN_PIEZAS_SQL } from './kits';
import { nombreParaImpresor } from './articuloCorto';
import { clienteParaRotular } from './clienteAprende';
import { clienteDePedido, codigosDe, exigirPide, ponerCodigos } from './clientePide';
import { entregasDePdv, expresosDeLibreta, hoyBsAs, rutaDelDia, SIN_FECHA, sumarDias } from './cronograma';
import { conRenglones, tarjetasDeposito, veDeposito } from './deposito';
import { lugar, mapsConfigurado, sugerencias } from './direcciones';
import { likeContiene, likeEmpieza, sinTildesSql } from './like';
import { guardarDestino } from './recorridos';
import { destinoDe, limpio, pdvRotulo, proveedoresDe, renglonesRotulo, sinParada, totalesDe, unidadRotulo, type DestinoRotulo } from './rotulos';
import { armarBultos, faltaReparto, faltaRotulo, htmlEntregas, MAX_ROTULOS, medidaRotulo, totalRenglones, type DatosRotulo, type ProductoRotulo, type RenglonRotulo, type Reparto } from '../../web/src/rotulo';
import { totalBultos } from '../../web/src/bultos';
import { bultosPara } from '../../web/src/porBulto';
import { conEntranAntes } from './entran';

const exigir = (user: User) => { if (!veDeposito(user)) throw new HttpError(403, 'Los rótulos son de los perfiles Depósito, Logística y Producción.'); };
const VIVO = "estado NOT IN ('anulado', 'anulada', 'cancelado')";

export interface PdvParaRotular { pdv: string; cliente: string; unidad: string; fecha: string | null; entregado: boolean }
interface FilaPdv { npdv: string; cliente: string | null; unidad: string | null; fecha: string | null; estado: string }
const aPdv = (f: FilaPdv): PdvParaRotular => ({ pdv: f.npdv, cliente: limpio(f.cliente), unidad: unidadRotulo(f.unidad), fecha: f.fecha?.slice(0, 10) ?? null, entregado: f.estado === 'entregados' });

// Los PDV para elegir. Sin texto, los que salen en estos días (desde lo atrasado de la última semana); con texto, por número
// o por cliente, los más nuevos primero.
export async function buscarParaRotular(db: D1Database, user: User, q: unknown): Promise<{ proximas: boolean; pdvs: PdvParaRotular[] }> {
  exigir(user);
  const texto = limpio(q, 80);
  if (!texto) {
    const hoy = hoyBsAs();
    const { results } = await db.prepare(`SELECT p.npdv, p.cliente, p.unidad, p.estado, MIN(COALESCE(a.entrega_real, p.entrega_real)) AS fecha
        FROM produccion p JOIN produccion a ON a.pdv_task = p.task_id
        WHERE p.es_pdv = 1 AND p.npdv IS NOT NULL AND p.${VIVO} AND p.estado <> 'entregados' AND a.${VIVO} AND a.estado <> 'entregados' AND ${SIN_PIEZAS_SQL('a')}
          AND COALESCE(a.entrega_real, p.entrega_real) BETWEEN ? AND ? AND NOT EXISTS (SELECT 1 FROM cronograma_hechos h WHERE h.task_id = a.task_id AND h.tipo = 'entrega')
        GROUP BY p.task_id ORDER BY fecha, p.npdv LIMIT 60`).bind(sumarDias(hoy, -7), `${sumarDias(hoy, 7)}~`).all<FilaPdv>();
    return { proximas: true, pdvs: results.map(aPdv) };
  }
  const numero = texto.replace(/^pdv\s*/i, '');
  const esNumero = /^\d+$/.test(numero);
  if (!esNumero && texto.length < 2) return { proximas: false, pdvs: [] };
  const nombre = texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const { results } = await db.prepare(`SELECT p.npdv, p.cliente, p.unidad, p.estado, COALESCE(p.entrega_real, (SELECT MIN(a.entrega_real) FROM produccion a WHERE a.pdv_task = p.task_id AND a.es_pdv = 0 AND ${SIN_PIEZAS_SQL('a')})) AS fecha
      FROM produccion p WHERE p.es_pdv = 1 AND p.npdv IS NOT NULL AND p.${VIVO} AND ${esNumero ? 'ltrim(p.npdv, \'0\') LIKE ?' : `${sinTildesSql('p.cliente')} LIKE ?`}
      ORDER BY CAST(p.npdv AS INTEGER) DESC LIMIT 30`).bind(esNumero ? likeEmpieza(numero.replace(/^0+/, '')) : likeContiene(nombre)).all<FilaPdv>();
  return { proximas: false, pdvs: results.map(aPdv) };
}

export interface EntregaRotulador extends Omit<DestinoRotulo, 'nombre'> {
  nombre: string; propuesto?: string; fecha: string | null; hecha: boolean; bultos: number | null; renglones: RenglonRotulo[];
}

// Un PDV con todas sus entregas: una por día y por lugar. Las que no tienen fecha, también (`fecha: null`).
export async function pdvParaRotular(env: Env, user: User, q: unknown) {
  exigir(user);
  const db = env.DB;
  const pdv = String(q ?? '').replace(/\D/g, '');
  if (!pdv || pdv.length > 12) throw new HttpError(400, 'Escribí el número de PDV.');
  // Como en Depósito, con el número repetido vale el que se movió último.
  const cab = await db.prepare(`SELECT task_id, npdv, cliente, unidad, record_id FROM produccion WHERE es_pdv = 1 AND npdv IN (?1, ?2) AND ${VIVO} ORDER BY actualizado DESC LIMIT 1`)
    .bind(pdv, pdv.replace(/^0+/, '')).first<{ task_id: string; npdv: string; cliente: string | null; unidad: string | null; record_id: number | null }>();
  if (!cab) throw new HttpError(404, `No está el PDV ${pdv} en Producción.`);
  const movs = await entregasDePdv(db, cab.task_id);
  const [ruta, proveedores] = await Promise.all([rutaDelDia(env, user, hoyBsAs(), { buscar: false, movs }), proveedoresDe(db)]);
  const retira = new Set(ruta.retiran.filter((m) => !m.parcial).map((m) => m.id));
  const tarjetas = tarjetasDeposito(movs);
  const [totales] = await Promise.all([totalesDe(db, tarjetas), conRenglones(db, tarjetas), conEntranAntes(db, tarjetas.flatMap((t) => t.productos))]);
  const entregas: EntregaRotulador[] = [];
  for (const t of tarjetas) {
    const ids = new Set(t.productos.flatMap((p) => p.ids));
    const paradas = ruta.paradas.filter((p) => p.movimientos.some((m) => ids.has(m.id)));
    const destinos: Array<{ d: DestinoRotulo & { propuesto?: string }; hecha: boolean }> = paradas.map((p) => {
      const d = destinoDe(t, p, proveedores, totales);
      if (p.interior && !p.expreso) d.avisos.push(p.expreso_propuesto ? `Va al interior y no tiene expreso cargado. Puede ir por ${p.expreso_propuesto.nombre}.` : 'Va al interior y no tiene expreso cargado.');
      return { d: { ...d, propuesto: p.interior && !p.expreso ? p.expreso_propuesto?.nombre : undefined }, hecha: p.movimientos.filter((m) => ids.has(m.id)).every((m) => m.hecho) };
    });
    if (!destinos.length) destinos.push({ d: sinParada(t, t.productos.every((p) => p.ids.every((id) => retira.has(id))), proveedores, totales), hecha: t.hecho });
    // Con varios lugares el mismo día, los bultos anotados son de todos juntos: no se sabe cuántos van a cada uno.
    const uno = destinos.length === 1;
    const renglones = uno ? renglonesRotulo(t) : [];
    for (const { d, hecha } of destinos) entregas.push({ ...d, fecha: t.fecha === SIN_FECHA ? null : t.fecha, hecha, renglones, bultos: uno ? totalBultos(t.bultos) || totalRenglones(renglones) || null : null });
  }
  const unidad = unidadRotulo(cab.unidad);
  const del_cliente = await clienteParaRotular(env, user, cab.record_id, limpio(cab.cliente), entregas, unidad === 'Corporate');
  return { pdv: pdvRotulo(cab.npdv), cliente: limpio(cab.cliente), unidad, del_cliente, hoy: hoyBsAs(), entregas,
    expresos: [] as string[] };   // la página de antes del 28/12/2026 a la tarde lo lee; ahora la lista se pide aparte (expresosRotulador)
}

// La hoja de una o varias entregas de un PDV, para abrir e imprimir (la que da Claude). `entregas` es un JSON: cada una dice de
// cuál de las del Hub sale (`de`, desde 0) y lo que cambia; dividir una es ponerla dos veces, con otros productos y bultos.
const CAMPOS = ['destinatario', 'contacto', 'calle', 'localidad', 'expreso'] as const;
export async function hojaRotulador(env: Env, user: User, q: Record<string, string>) {
  const r = await pdvParaRotular(env, user, q.pdv);
  let pedidas: unknown;
  try { pedidas = q.entregas ? JSON.parse(q.entregas) : r.entregas.map((_, de) => ({ de })).filter((_, i) => !r.entregas[i].hecha); } catch { throw new HttpError(400, 'Las entregas no se entienden.'); }
  if (!Array.isArray(pedidas) || !pedidas.length || pedidas.length > 30) throw new HttpError(400, 'Decí qué entregas van (hasta 30).');
  let total = 0;
  const cliente = r.del_cliente, conPropios = pedidas.some((x: Record<string, unknown> | null) => Array.isArray(x?.productos));
  const codigos = conPropios ? await codigosDe(env.DB, await clienteDePedido(env.DB, cliente.record_id, r.cliente)) : [];
  const hojas = pedidas.map((x: Record<string, unknown> | null, i) => {
    const de = x?.de == null ? null : r.entregas[Number(x.de)];
    if (x?.de != null && !de) throw new HttpError(400, `La entrega ${String(x.de)} no existe: el PDV tiene ${r.entregas.length}.`);
    const campo = (k: typeof CAMPOS[number]) => (x?.[k] == null ? de?.[k] ?? '' : limpio(x[k]));
    const d: DatosRotulo = { destinatario: campo('destinatario'), contacto: campo('contacto'), calle: campo('calle'), localidad: campo('localidad'), expreso: campo('expreso'), pdv: r.pdv, unidad: r.unidad, fragil: x?.fragil === true, oc: cliente.oc.numero ?? '' };
    const propios = Array.isArray(x?.productos);
    // `por_bulto`: cuánto va en cada bulto, dicho a mano. Si uno lo trae, lo tienen que traer todos los que tienen cantidad.
    // `entran`: cuántos entran por bulto; con eso, los bultos se calculan (porBulto.ts).
    const manual: Reparto = {}, entran: Array<number | null> = [];
    const productos: ProductoRotulo[] = propios ? (x!.productos as Array<Record<string, unknown> | null>).slice(0, 200).map((p, j) => {
      const nombre = nombreParaImpresor(limpio(p?.nombre)), cantidad = p?.cantidad == null || !Number.isFinite(Number(p.cantidad)) ? null : Number(p.cantidad);
      entran.push(p?.entran == null ? null : Number(p.entran));
      if (Array.isArray(p?.por_bulto)) manual[j] = p.por_bulto.map(Number);
      return { id: String(j), nombre, cantidad, total: de?.productos.find((y) => y.nombre === nombre)?.total ?? null };
    }).filter((p) => p.nombre) : de?.productos ?? [];
    if (propios) ponerCodigos(productos, codigos, cliente.record_id);
    const aMano = Object.keys(manual).length > 0;
    const calculados = entran.some((k) => k != null) ? productos.map((p): RenglonRotulo => {
      const k = entran[Number(p.id)];
      if (k == null || !(k > 0) || !p.cantidad) throw new HttpError(400, `Falta decir la cantidad y cuántos entran por bulto de ${p.nombre}.`);
      return { cantidad: bultosPara(p.cantidad, k), productos: [p.id], por_caja: k };
    }) : null;
    if (calculados && (x?.bultos != null && Number(x.bultos) !== totalRenglones(calculados))) throw new HttpError(400, `Con lo que entra por bulto son ${totalRenglones(calculados)} bultos, no ${String(x.bultos)}.`);
    const n = calculados ? totalRenglones(calculados) : x?.bultos == null ? de?.bultos ?? 0 : Number(x.bultos);
    const sin = aMano ? productos.find((p) => p.cantidad != null && !manual[p.id]) : undefined;
    const falta = faltaRotulo(d, n) || (sin ? `Falta decir cuánto de ${sin.nombre} va en cada bulto.` : aMano ? faltaReparto(productos, n, manual) : '');
    if (falta) throw new HttpError(400, pedidas.length > 1 ? `Entrega ${i + 1}: ${falta}` : falta);
    total += n;
    return { d, productos, bultos: armarBultos(productos, calculados ?? (propios ? [] : de?.renglones ?? []), n, { repartir: x?.repartir !== false, manual: aMano ? manual : null }) };
  });
  if (total > MAX_ROTULOS) throw new HttpError(400, `Son hasta ${MAX_ROTULOS} rótulos por vez.`);
  await exigirPide(env.DB, cliente, hojas.map((h) => ({ calle: h.d.calle, productos: h.productos })), q.etiqueta === '1');
  return htmlEntregas(hojas, medidaRotulo(q.medida).id, { barra: true });
}

// ---------- Completar la dirección con Google y elegir el expreso (pedido de Rodrigo del 28/12/2026) ----------

// Lo que sugiere Google mientras se escribe la dirección. Aparte de /maps/sugerencias, que el perfil Depósito no tiene.
export async function direccionesRotulador(env: Env, user: User, q: unknown, sesion?: string) {
  exigir(user);
  if (!mapsConfigurado(env)) return { maps: false, sugerencias: [] };
  return { maps: true, sugerencias: await sugerencias(env, limpio(q), sesion) };
}

// La dirección elegida, en los dos renglones del rótulo. `precisa`: Google ubicó la altura; `cp`: trajo el código postal.
export async function direccionRotulador(env: Env, user: User, placeId: unknown, sesion?: string) {
  exigir(user);
  const l = await lugar(env, String(placeId ?? ''), sesion);
  const provincia = limpio(l.provincia).replace(/^provincia de(?:l)? /i, '');
  const caba = /^(?:ciudad|cdad\.?) aut/i.test(provincia) || /^caba$/i.test(provincia);
  const localidad = caba ? 'CABA' : [...new Set([limpio(l.localidad), provincia].filter(Boolean))].join(', ');
  return { calle: l.calle ?? '', localidad: [l.codigo_postal, localidad].filter(Boolean).join(' '), precisa: l.precisa, cp: !!l.codigo_postal };
}

const plano = (s: string) => limpio(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// Lo que distingue a un expreso de otro: «Expreso Sur SRL» y «Transportes Sur» se parecen.
const propio = (s: string) => plano(s).replace(/\b(?:expresos?|transportes?|transp|cargas?|encomiendas?|logistica|s ?r ?l|s ?a|de|del|la|el)\b/g, ' ').replace(/\s+/g, ' ').trim();

export async function expresosRotulador(db: D1Database, user: User, q?: unknown) {
  exigir(user);
  const palabras = plano(String(q ?? '')).split(' ').filter(Boolean);
  const todos = (await expresosDeLibreta(db)).map((e) => ({ id: e.id, nombre: e.nombre, direccion: e.direccion }));
  return { expresos: todos.filter((e) => { const t = plano(`${e.nombre} ${e.direccion ?? ''}`); return palabras.every((p) => t.includes(p)); }) };
}

// Un expreso que no está en la libreta. Queda «sin probar»: el Cronograma lo propone después de los conocidos. Si ya hay uno con
// ese nombre, es ese; si hay uno parecido, no lo carga hasta que digan que es otro (`es_otro`).
export async function nuevoExpreso(env: Env, ctx: Ctx, b: Record<string, unknown>) {
  exigir(ctx.user);
  const nombre = limpio(b.nombre, 80);
  if (nombre.length < 2) throw new HttpError(400, 'Escribí el nombre del expreso.');
  const libreta = await expresosDeLibreta(env.DB);
  const ya = libreta.find((e) => plano(e.nombre) === plano(nombre));
  if (ya) return { id: ya.id, nombre: ya.nombre, ya_estaba: true };
  const clave = propio(nombre);
  const parecido = b.es_otro === true || !clave ? undefined : libreta.find((e) => propio(e.nombre) === clave);
  if (parecido) return { parecido: { id: parecido.id, nombre: parecido.nombre, direccion: parecido.direccion } };
  if (!limpio(b.direccion) && !b.place_id) throw new HttpError(400, 'Falta la dirección del expreso.');
  const { id } = await guardarDestino(env, ctx, null, { nombre, direccion: b.direccion, place_id: b.place_id, sesion: b.sesion, telefono: b.telefono, tipo: 'expreso', sin_probar: true });
  return { id, nombre, ya_estaba: false };
}
