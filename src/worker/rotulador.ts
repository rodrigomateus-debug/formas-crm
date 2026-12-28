// El Rotulador (pedido de Rodrigo del 28/12/2026; docs/ROTULOS.md): una página aparte (web/rotulador, en /rotulador/) para
// hacer los rótulos eligiendo solo el PDV, tenga o no fecha de entrega. Acá se arma lo que viene cargado: cada entrega con
// su dirección, quién recibe, el expreso, los productos y los bultos, resueltos igual que en la ruta del día.
//
// No guarda nada: lo que la persona divide o corrige queda en su navegador y no toca el pedido, el Cronograma ni los bultos.
import type { Env, User } from './env';
import { HttpError } from './env';
import { entregasDePdv, expresosDeLibreta, hoyBsAs, rutaDelDia, SIN_FECHA, sumarDias } from './cronograma';
import { conRenglones, tarjetasDeposito, veDeposito } from './deposito';
import { likeContiene, likeEmpieza, sinTildesSql } from './like';
import { destinoDe, limpio, pdvRotulo, sinParada, unidadRotulo, type DestinoRotulo } from './rotulos';
import { armarBultos, faltaRotulo, htmlEntregas, MAX_ROTULOS, medidaRotulo, totalRenglones, type DatosRotulo, type ProductoRotulo, type RenglonRotulo } from '../../web/src/rotulo';
import { totalBultos } from '../../web/src/bultos';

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
        WHERE p.es_pdv = 1 AND p.npdv IS NOT NULL AND p.${VIVO} AND p.estado <> 'entregados' AND a.${VIVO} AND a.estado <> 'entregados'
          AND COALESCE(a.entrega_real, p.entrega_real) BETWEEN ? AND ? AND NOT EXISTS (SELECT 1 FROM cronograma_hechos h WHERE h.task_id = a.task_id AND h.tipo = 'entrega')
        GROUP BY p.task_id ORDER BY fecha, p.npdv LIMIT 60`).bind(sumarDias(hoy, -7), `${sumarDias(hoy, 7)}~`).all<FilaPdv>();
    return { proximas: true, pdvs: results.map(aPdv) };
  }
  const numero = texto.replace(/^pdv\s*/i, '');
  const esNumero = /^\d+$/.test(numero);
  if (!esNumero && texto.length < 2) return { proximas: false, pdvs: [] };
  const nombre = texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const { results } = await db.prepare(`SELECT p.npdv, p.cliente, p.unidad, p.estado, COALESCE(p.entrega_real, (SELECT MIN(a.entrega_real) FROM produccion a WHERE a.pdv_task = p.task_id AND a.es_pdv = 0)) AS fecha
      FROM produccion p WHERE p.es_pdv = 1 AND p.npdv IS NOT NULL AND p.${VIVO} AND ${esNumero ? 'ltrim(p.npdv, \'0\') LIKE ?' : `${sinTildesSql('p.cliente')} LIKE ?`}
      ORDER BY CAST(p.npdv AS INTEGER) DESC LIMIT 30`).bind(esNumero ? likeEmpieza(numero.replace(/^0+/, '')) : likeContiene(nombre)).all<FilaPdv>();
  return { proximas: false, pdvs: results.map(aPdv) };
}

export interface EntregaRotulador extends Omit<DestinoRotulo, 'nombre'> {
  nombre: string; fecha: string | null; hecha: boolean; bultos: number | null; renglones: RenglonRotulo[];
}

// Un PDV con todas sus entregas: una por día y por lugar. Las que no tienen fecha, también (`fecha: null`).
export async function pdvParaRotular(env: Env, user: User, q: unknown) {
  exigir(user);
  const db = env.DB;
  const pdv = String(q ?? '').replace(/\D/g, '');
  if (!pdv || pdv.length > 12) throw new HttpError(400, 'Escribí el número de PDV.');
  // Como en Depósito, con el número repetido vale el que se movió último.
  const cab = await db.prepare(`SELECT task_id, npdv, cliente, unidad FROM produccion WHERE es_pdv = 1 AND npdv IN (?1, ?2) AND ${VIVO} ORDER BY actualizado DESC LIMIT 1`)
    .bind(pdv, pdv.replace(/^0+/, '')).first<{ task_id: string; npdv: string; cliente: string | null; unidad: string | null }>();
  if (!cab) throw new HttpError(404, `No está el PDV ${pdv} en Producción.`);
  const movs = await entregasDePdv(db, cab.task_id);
  const [ruta, expresos] = await Promise.all([rutaDelDia(env, user, hoyBsAs(), { buscar: false, movs }), expresosDeLibreta(db)]);
  const retira = new Set(ruta.retiran.filter((m) => !m.parcial).map((m) => m.id));
  const tarjetas = tarjetasDeposito(movs);
  await conRenglones(db, tarjetas);
  const entregas: EntregaRotulador[] = [];
  for (const t of tarjetas) {
    const ids = new Set(t.productos.flatMap((p) => p.ids));
    const paradas = ruta.paradas.filter((p) => p.movimientos.some((m) => ids.has(m.id)));
    const destinos = paradas.map((p) => {
      const d = destinoDe(t, p);
      if (p.interior && !p.expreso) d.avisos.push(p.expreso_propuesto ? `Va al interior y no tiene expreso cargado. Puede ir por ${p.expreso_propuesto.nombre}.` : 'Va al interior y no tiene expreso cargado.');
      return { d, hecha: p.movimientos.filter((m) => ids.has(m.id)).every((m) => m.hecho) };
    });
    if (!destinos.length) destinos.push({ d: sinParada(t, t.productos.every((p) => p.ids.every((id) => retira.has(id)))), hecha: t.hecho });
    // Con varios lugares el mismo día, los bultos anotados son de todos juntos: no se sabe cuántos van a cada uno.
    const uno = destinos.length === 1;
    const renglones = uno ? (t.renglones ?? []).map((r) => ({ cantidad: r.cantidad, productos: r.productos })) : [];
    for (const { d, hecha } of destinos) entregas.push({ ...d, fecha: t.fecha === SIN_FECHA ? null : t.fecha, hecha, renglones, bultos: uno ? totalBultos(t.bultos) || totalRenglones(renglones) || null : null });
  }
  return { pdv: pdvRotulo(cab.npdv), cliente: limpio(cab.cliente), unidad: unidadRotulo(cab.unidad), hoy: hoyBsAs(), entregas, expresos: expresos.map((e) => e.nombre) };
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
  const hojas = pedidas.map((x: Record<string, unknown> | null, i) => {
    const de = x?.de == null ? null : r.entregas[Number(x.de)];
    if (x?.de != null && !de) throw new HttpError(400, `La entrega ${String(x.de)} no existe: el PDV tiene ${r.entregas.length}.`);
    const campo = (k: typeof CAMPOS[number]) => (x?.[k] == null ? de?.[k] ?? '' : limpio(x[k]));
    const d: DatosRotulo = { destinatario: campo('destinatario'), contacto: campo('contacto'), calle: campo('calle'), localidad: campo('localidad'), expreso: campo('expreso'), pdv: r.pdv, unidad: r.unidad, fragil: x?.fragil === true };
    const propios = Array.isArray(x?.productos);
    const productos: ProductoRotulo[] = propios ? (x!.productos as Array<Record<string, unknown> | null>).slice(0, 200).map((p, j) => ({ id: String(j), nombre: limpio(p?.nombre), cantidad: p?.cantidad == null || !Number.isFinite(Number(p.cantidad)) ? null : Number(p.cantidad) })).filter((p) => p.nombre) : de?.productos ?? [];
    const n = x?.bultos == null ? de?.bultos ?? 0 : Number(x.bultos);
    const falta = faltaRotulo(d, n);
    if (falta) throw new HttpError(400, pedidas.length > 1 ? `Entrega ${i + 1}: ${falta}` : falta);
    total += n;
    return { d, bultos: armarBultos(productos, propios ? [] : de?.renglones ?? [], n) };
  });
  if (total > MAX_ROTULOS) throw new HttpError(400, `Son hasta ${MAX_ROTULOS} rótulos por vez.`);
  return htmlEntregas(hojas, medidaRotulo(q.medida).id, { barra: true });
}
