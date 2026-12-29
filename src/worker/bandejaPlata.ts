import { sinBeneficiosSql } from '../../web/src/beneficiosRegla';
import type { Ctx } from './env';
import { HttpError } from './env';
import { duenosVistos, esDeposito, esMarketing, esOperaciones, gerenciaDe, ladoComercial } from './alcance';
import { esDireccion } from './direccion';
import { kpisEos, unidadesEosDe, UNIDADES_EOS, type UnidadEos } from './eos';
import { UNIDADES } from './records';
import { hoyBA, feriados, habilesEntre } from './ncPlazos';
import { objetivoDelAnio, objetivosDelMes, objetivosDeVendedoras } from './objetivos';
import { beneficiosPorDia, compararConAnioAnterior, leerVentasVendedoras, type Comparacion } from './ventasComparar';
import { usuarioPorNombre } from './clickup';
import type { ItemBandeja } from './bandeja';

// Prioridades, pestañas «Decisiones» (negocios frenados) y «Plata» (docs/PRIORIDADES.md). Solo lee: las acciones de los
// negocios pasan por las rutas de la pantalla (bandeja.ts, llamarApi).

const ANULADO = '3c85a297-e9ce-400b-b42e-9f16853d69d6';   // etapa «Anulado» de pedidos (montos.ts)
const FRENADO_ETAPA = 21;      // días en la misma etapa
const FRENADO_ACTIVIDAD = 14;  // días sin actividad
const DIA = 86_400_000;

// Negocios propios abiertos que no se mueven: 21 días en la misma etapa, 14 sin actividad y sin una tarea abierta.
export async function negociosFrenados(db: D1Database, ctx: Ctx): Promise<Array<ItemBandeja & { orden: number }>> {
  const ahora = Date.now();
  // Por cada negocio partir de sus vínculos (activity_links_record). Si SQLite arranca por activities,
  // recorre todas las tareas por cada negocio candidato, incluso con LIMIT 15.
  const { results } = await db.prepare(`SELECT r.id, r.name, COALESCE(r.amount, 0) AS amount, r.close_date, s.label AS etapa,
      COALESCE(r.stage_entered_at, r.created_at) AS entro, COALESCE(r.last_activity_at, r.created_at) AS actividad
    FROM records r JOIN stages s ON s.id = r.stage_id
    WHERE r.object_type = 'deal' AND r.archived = 0 AND s.is_closed = 0 AND r.owner_id = ?
      AND COALESCE(r.stage_entered_at, r.created_at) < ? AND COALESCE(r.last_activity_at, r.created_at) < ?
      AND NOT EXISTS (SELECT 1 FROM activity_links l CROSS JOIN activities a ON a.id = l.activity_id
        WHERE l.record_id = r.id AND a.type = 'task' AND COALESCE(a.status, '') != 'COMPLETED')
    ORDER BY r.amount DESC LIMIT 15`)
    .bind(ctx.user.id, new Date(ahora - FRENADO_ETAPA * DIA).toISOString(), new Date(ahora - FRENADO_ACTIVIDAD * DIA).toISOString())
    .all<{ id: number; name: string; amount: number; close_date: string | null; etapa: string; entro: string; actividad: string }>();
  const hoy = hoyBA();
  const fer = await feriados(db);
  return results.map((d) => {
    const dias = Math.floor((ahora - Date.parse(d.entro)) / DIA);
    const sinTocar = Math.floor((ahora - Date.parse(d.actividad)) / DIA);
    const cierre = d.close_date ? d.close_date.slice(0, 10) : null;
    const vencido = cierre != null && cierre < hoy;
    const monto = d.amount > 0 ? ` · ${pesos(d.amount)}` : '';
    return {
      clave: `negocio:${d.id}`, tipo: 'negocio' as const, pestana: 'decisiones' as const,
      semaforo: vencido ? 'rojo' as const : 'amarillo' as const,
      titulo: d.name,
      detalle: `${dias} días en ${d.etapa}${monto}`,
      deduccion: vencido
        ? `El cierre era el ${cierre!.slice(8, 10)}/${cierre!.slice(5, 7)} (hace ${habilesEntre(cierre!, hoy, fer)} días hábiles) y no tiene nada pendiente.`
        : `Nadie lo tocó en ${sinTocar} días y no tiene ninguna tarea abierta.`,
      vence_at: cierre, link: `/deals/${d.id}`,
      registro: { id: d.id, type: 'deal', name: d.name },
      // Lo recomendado es que lo haga su Claude (pedido de Ro del 21/12/2026): le escribe al contacto y te deja el borrador para
      // aprobar, o lo mueve de etapa, según lo que vea en el negocio y sus mails.
      acciones: [
        { clave: 'claude' as const, etiqueta: 'Que lo haga Claude' },
        { clave: 'seguimiento' as const, etiqueta: 'Seguimiento mañana' },
        { clave: 'cierre' as const, etiqueta: 'Cierre en 2 semanas' },
        { clave: 'abrir' as const, etiqueta: 'Abrir', link: `/deals/${d.id}` },
      ],
      recomendada: 'claude' as const,
      recomendacion: 'Tu Claude le escribe al contacto (te deja el borrador para aprobar) o lo mueve de etapa, según lo que vea',
      orden: Date.parse(d.actividad),
    };
  });
}

const pesos = (n: number) => `$ ${Math.round(n).toLocaleString('es-AR')}`;

// Plata, por unidad de negocio (pedido de Ro del 19/12/2026: «dividirlo por las 3 unidades principales y el total, y más que
// nada Formas Shop, que es lo que más lidero»). Sigue la forma del tablero de Formas Shop (formas-shop-tablero, shop_data.py):
// - Venta del mes: pedidos de la unidad del 1.° a hoy, por la fecha del pedido en Finnegans, sin anulados, total sin IVA.
// - Objetivo del mes: el de Finnegans (documentos «Objetivos de venta», scripts/pedidos-totales.mjs → objetivos.ts). Es de
//   la unidad entera, así que solo se muestra a quien ve la unidad entera. Exigible a hoy = objetivo × día / días del mes
//   (regla de Ro en el tablero: si no, medio mes se compara con el objetivo entero). Semáforo: verde si llega a lo exigible,
//   amarillo del 85 % al 100 %, rojo por debajo; sin objetivo cargado, sin semáforo.
// - A este ritmo: lo vendido por día hábil × días hábiles del mes, desde el 5.° hábil (antes es ruido, igual que el tablero).
// - Últimos 7 días contra los 7 anteriores y la estimación de los próximos 7 (los KPIs EOS del Inicio, eos.ts).
// - Por cobrar y por facturar (Finnegans, sin IVA).
// Formas Shop va primero y con más detalle: la venta del mes por vendedora y los pedidos más grandes por cobrar.
// Quién ve qué: lo mismo que antes. Dirección y quien no es de Ventas, todas las unidades enteras y el total; la gerencia, su
// unidad entera; una vendedora, lo suyo (y lo de quienes atiende) en sus unidades.
const ORDEN_UNIDADES: UnidadEos[] = ['shop', 'corporate', 'noestres'];
const PROYECCION_MIN_HABILES = 5;
type Pedido = { id: number; name: string; monto: number; fecha: string | null; owner_id: number | null };
type Montos = { total: number; n: number; pedidos: Array<{ id: number; nombre: string; monto: number; fecha: string | null; link: string }> };
interface BloquePlata {
  unidad: UnidadEos; nombre: string;
  hoy: { monto: number; n: number }; semana_pasada_dia: { monto: number; n: number };
  mes: { venta: number; pedidos: number; ticket: number | null; objetivo: number | null; exigible: number | null; estado: 'verde' | 'amarillo' | 'rojo' | null; ritmo: number | null };
  semana: { n: number; monto: number }; semana_anterior: { n: number; monto: number }; estimacion: number;
  // El año a hoy con la misma forma que el mes (pedido de Ro del 22/12/2026): lo vendido desde el 1.° de enero, el objetivo
  // del año (la suma de los meses cargados) y lo exigible a hoy, con su semáforo.
  anio?: { venta: number; pedidos: number; objetivo: number | null; exigible: number | null; estado: 'verde' | 'amarillo' | 'rojo' | null; meses_con_objetivo: number };
  // A las vendedoras de Corporate no se les muestra lo que falta cobrar sino lo que tienen por cerrar (pedido de Ro del
  // 22/12/2026): sus negocios abiertos de la unidad.
  cobrar?: Montos; facturar: Montos;
  por_cerrar?: { total: number; n: number; negocios: Array<{ id: number; nombre: string; monto: number; etapa: string | null; link: string }> };
  vendedoras?: Array<{ id: number | null; nombre: string; venta: number; pedidos: number; objetivo?: number | null; exigible?: number | null; estado?: 'verde' | 'amarillo' | 'rojo' | null }>;
  // Contra el año anterior (ventasComparar.ts), solo a quien ve la unidad entera.
  comparar?: { mes: Comparacion; anio: Comparacion };
}

// Quién ve la pestaña Plata (la app la esconde a los demás; la ruta igual da 403).
export const veoPlata = (u: Ctx['user']) => !(esMarketing(u) || esOperaciones(u) || esDeposito(u));

export async function plata(db: D1Database, ctx: Ctx) {
  const u = ctx.user;
  if (!veoPlata(u)) throw new HttpError(403, 'La plata es del lado comercial: no está en tu perfil.');
  const gt = gerenciaDe(u);
  let enteras = false;
  let unidades: UnidadEos[];
  if (esDireccion(u) || !ladoComercial(u)) { enteras = true; unidades = [...UNIDADES_EOS]; }
  else if (gt != null) { enteras = true; unidades = UNIDADES_EOS.filter((k) => UNIDADES[k].team === gt); }
  else unidades = unidadesEosDe(u);
  unidades = ORDEN_UNIDADES.filter((k) => unidades.includes(k));
  const duenos = enteras ? null : await duenosVistos(db, u);
  const ob = duenos == null ? [] : [...duenos];
  const ow = duenos == null ? '' : ob.length ? ` AND r.owner_id IN (${ob.map(() => '?').join(', ')})` : ' AND 0';
  const owners = duenos == null ? null : ob;

  const fer = await feriados(db);
  const hoy = hoyBA();
  const mes = hoy.slice(0, 7), desdeMes = `${mes}-01`;
  const [a, m] = mes.split('-').map(Number);
  const diasMes = new Date(Date.UTC(a, m, 0)).getUTCDate();
  const finMes = `${mes}-${String(diasMes).padStart(2, '0')}`;
  const haceUnaSemana = new Date(Date.parse(`${hoy}T12:00:00Z`) - 7 * DIA).toISOString().slice(0, 10);
  const antesDelMes = new Date(Date.parse(`${desdeMes}T12:00:00Z`) - DIA).toISOString().slice(0, 10);
  const habilesPasados = habilesEntre(antesDelMes, hoy, fer);
  const habilesMes = habilesEntre(antesDelMes, finMes, fer);
  const objetivos = await objetivosDelMes(db, mes);

  const n = (campo: string) => `CAST(json_extract(r.props, '$.${campo}') AS REAL)`;
  const fechaPedido = `COALESCE(json_extract(r.props, '$.fecha_pedido'), CASE WHEN COALESCE(r.source, '') NOT LIKE 'clickup%' THEN substr(datetime(r.created_at, '-3 hours'), 1, 10) END)`;
  const deUnidad = (k: UnidadEos) => `UPPER(COALESCE(json_extract(r.props, '$.unidad_de_negocio'), '')) IN (${UNIDADES[k].pedido.map(() => '?').join(', ')})`;
  const vivos = `r.object_type = 'order' AND r.archived = 0 AND COALESCE(json_extract(r.props, '$.hs_pipeline_stage'), '') != ?`;
  const lista = (rs: Pedido[], tope: number) => rs.slice(0, tope).map((f) => ({ id: f.id, nombre: f.name, monto: Math.round(f.monto), fecha: f.fecha, link: `/orders/${f.id}` }));
  const resumen = (rs: Pedido[], tope: number) => ({ total: Math.round(rs.reduce((s, f) => s + f.monto, 0)), n: rs.length, pedidos: lista(rs, tope) });
  const nombres = new Map((await db.prepare('SELECT id, name FROM users').all<{ id: number; name: string }>()).results.map((x) => [x.id, x.name]));

  const bloques: BloquePlata[] = [];
  for (const k of unidades) {
    const ped = UNIDADES[k].pedido;
    const [venta, cobrar, facturar, delDia, abiertos] = await db.batch([
      db.prepare(`SELECT r.owner_id, COUNT(*) AS n, COALESCE(SUM(r.amount), 0) AS monto FROM records r
        WHERE ${vivos} AND ${sinBeneficiosSql()} AND ${deUnidad(k)}${ow} AND ${fechaPedido} BETWEEN ? AND ? GROUP BY r.owner_id`).bind(ANULADO, ...ped, ...ob, desdeMes, hoy),
      db.prepare(`SELECT r.id, r.name, ${n('saldo_pendiente_de_pago_mxn')} AS monto, r.owner_id, json_extract(r.props, '$.fecha_pedido') AS fecha
        FROM records r WHERE ${vivos} AND ${deUnidad(k)} AND ${n('saldo_pendiente_de_pago_mxn')} > 1${ow} ORDER BY monto DESC`).bind(ANULADO, ...ped, ...ob),
      db.prepare(`SELECT r.id, r.name, ${n('importe_por_facturar')} AS monto, r.owner_id, json_extract(r.props, '$.fecha_pedido') AS fecha
        FROM records r WHERE ${vivos} AND ${deUnidad(k)} AND ${n('importe_por_facturar')} > 1${ow} ORDER BY monto DESC`).bind(ANULADO, ...ped, ...ob),
      // La venta de hoy (pedido de Ro del 19/12: «que diga en vivo cuánto se vendió hoy») y la del mismo día de la semana
      // pasada, para comparar. Los pedidos entran a los pocos minutos por el aviso de Finnegans (pedidosfin.ts).
      db.prepare(`SELECT ${fechaPedido} AS dia, COUNT(*) AS n, COALESCE(SUM(r.amount), 0) AS monto FROM records r
        WHERE ${vivos} AND ${sinBeneficiosSql()} AND ${deUnidad(k)}${ow} AND ${fechaPedido} IN (?, ?) GROUP BY dia`).bind(ANULADO, ...ped, ...ob, hoy, haceUnaSemana),
      db.prepare(`SELECT r.id, r.name, COALESCE(r.amount, 0) AS monto, s.label AS etapa FROM records r JOIN stages s ON s.id = r.stage_id
        WHERE r.object_type = 'deal' AND r.archived = 0 AND s.is_closed = 0
          AND r.pipeline_id IN (SELECT id FROM pipelines WHERE team_id = ?)${ow} ORDER BY monto DESC`).bind(UNIDADES[k].team, ...ob),
    ]);
    const deDia = (d: string) => { const x = (delDia.results as Array<{ dia: string; n: number; monto: number }>).find((y) => y.dia === d); return { monto: Math.round(Number(x?.monto ?? 0)), n: Number(x?.n ?? 0) }; };
    const porVendedora = venta.results as Array<{ owner_id: number | null; n: number; monto: number }>;
    const real = porVendedora.reduce((s, x) => s + Number(x.monto), 0);
    const pedidos = porVendedora.reduce((s, x) => s + Number(x.n), 0);
    // Corporate: además del de la unidad, cada vendedora tiene el suyo (pedido de Ro del 21/12/2026). Quien no ve la unidad
    // entera ve la suma de los objetivos de las que ve (la suya, o la de quienes atiende), contra lo que ve.
    const personales = await objetivosDeVendedoras(db, mes, k);
    const objetivo = enteras ? objetivos[k] ?? null
      : personales.filter((x) => x.user_id != null && ob.includes(x.user_id)).reduce((t, x) => t + x.objetivo, 0) || null;
    const aHoy = (o: number) => Math.round((o * Number(hoy.slice(8, 10))) / diasMes);
    const semaforo = (v: number, ex: number | null) => (ex ? (v >= ex ? 'verde' as const : v >= ex * 0.85 ? 'amarillo' as const : 'rojo' as const) : null);
    const exigible = objetivo ? aHoy(objetivo) : null;
    const eos = await kpisEos(db, owners, k);
    const principal = k === 'shop';
    // El año, de Finnegans (pedido de Ro del 22/12: «sacalo de Finnegans o del Dashboard general»): a quien ve la unidad entera,
    // la venta por día que trae la lectura diaria (ventas_dia, la misma de «Contra el año pasado») y, de los días que esa
    // lectura todavía no trajo (hoy, casi siempre), los pedidos del Hub, que llegan de Finnegans a los pocos minutos. La tabla no
    // separa por vendedora: a una vendedora, sus pedidos del Hub.
    // Sin la venta de Finnegans no se muestra el año: con los pedidos del Hub solos (que empiezan en marzo de 2026) el
    // cumplimiento saldría más bajo que el real.
    let va: { n: number; monto: number } | null = null;
    if (enteras) {
      const fin = await db.prepare('SELECT MAX(dia) AS hasta, COALESCE(SUM(monto), 0) AS monto, COALESCE(SUM(pedidos), 0) AS n FROM ventas_dia WHERE unidad = ? AND dia BETWEEN ? AND ?')
        .bind(k, `${hoy.slice(0, 4)}-01-01`, hoy).first<{ hasta: string | null; monto: number; n: number }>();
      if (fin?.hasta) {
        const resto = await db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(r.amount), 0) AS monto FROM records r
          WHERE ${vivos} AND ${sinBeneficiosSql()} AND ${deUnidad(k)} AND ${fechaPedido} > ? AND ${fechaPedido} <= ?`).bind(ANULADO, ...ped, fin.hasta, hoy).first<{ n: number; monto: number }>();
        // La lectura de Finnegans no sabe cuáles son Beneficios al personal: se restan acá, y el resto del Hub se suma sin ellos.
        const casa = (await beneficiosPorDia(db, `${hoy.slice(0, 4)}-01-01`, fin.hasta)).filter((x) => x.unidad === k);
        const menos = casa.reduce((t, x) => ({ n: t.n + x.pedidos, monto: t.monto + x.monto }), { n: 0, monto: 0 });
        va = { n: Number(fin.n) + Number(resto?.n ?? 0) - menos.n, monto: Number(fin.monto) + Number(resto?.monto ?? 0) - menos.monto };
      }
    } else {
      // A una vendedora: los meses cerrados del año, de Finnegans por vendedora (el Hub tiene los pedidos recién desde marzo de
      // 2026), y el mes en curso, de sus pedidos del Hub (los mismos de la tarjeta del mes). Si Finnegans todavía no trajo la
      // venta por vendedora, sus pedidos del Hub del año.
      const fin = await ventasDeVendedoras(db, k, ob, `${hoy.slice(0, 4)}-01`, mes);
      if (fin || mes.endsWith('-01')) va = { n: (fin?.pedidos ?? 0) + pedidos, monto: (fin?.monto ?? 0) + real };
    }
    const ventaAnio = va ? Math.round(va.monto) : 0;
    const objAnio = await objetivoDelAnio(db, hoy, k, enteras ? null : ob);
    const porCerrar = !enteras && k === 'corporate';
    const negocios = abiertos.results as Array<{ id: number; name: string; monto: number; etapa: string | null }>;
    bloques.push({
      unidad: k, nombre: eos.nombre, hoy: deDia(hoy), semana_pasada_dia: deDia(haceUnaSemana),
      mes: {
        venta: Math.round(real), pedidos, ticket: pedidos ? Math.round(real / pedidos) : null,
        objetivo: objetivo ? Math.round(objetivo) : null, exigible,
        estado: semaforo(real, exigible),
        ritmo: habilesPasados >= PROYECCION_MIN_HABILES ? Math.round((real / habilesPasados) * habilesMes) : null,
      },
      semana: eos.pedidos, semana_anterior: eos.semana_anterior, estimacion: eos.estimacion.monto,
      ...(va ? { anio: { venta: ventaAnio, pedidos: va.n, objetivo: objAnio?.total ?? null, exigible: objAnio?.a_hoy ?? null,
        estado: semaforo(ventaAnio, objAnio?.a_hoy ?? null), meses_con_objetivo: objAnio?.meses ?? 0 } } : {}),
      ...(porCerrar
        ? { por_cerrar: { total: Math.round(negocios.reduce((t, d) => t + Number(d.monto), 0)), n: negocios.length,
            negocios: negocios.slice(0, 3).map((d) => ({ id: d.id, nombre: d.name, monto: Math.round(Number(d.monto)), etapa: d.etapa, link: `/deals/${d.id}` })) } }
        : { cobrar: resumen(cobrar.results as Pedido[], principal ? 5 : 3) }),
      facturar: resumen(facturar.results as Pedido[], principal ? 5 : 3),
      // A quien ve la unidad entera, cuánto vendió cada una en el mes: en Formas Shop (el objetivo es del equipo) y en
      // Corporate, con el objetivo de cada una. Las que tienen objetivo y todavía no vendieron también van.
      ...((principal || personales.length) && enteras ? { vendedoras: (() => {
        const filas = porVendedora.filter((x) => x.monto > 0).map((x) => ({ id: x.owner_id, venta: Math.round(x.monto), pedidos: Number(x.n) }));
        for (const p of personales) if (p.user_id != null && !filas.some((f) => f.id === p.user_id)) filas.push({ id: p.user_id, venta: 0, pedidos: 0 });
        return filas.map((f) => {
          const pers = personales.filter((p) => p.user_id != null && p.user_id === f.id).reduce((t, p) => t + p.objetivo, 0) || null;
          const ex = pers ? aHoy(pers) : null;
          return { id: f.id, nombre: f.id == null ? 'Sin vendedora' : nombres.get(f.id) ?? 'Sin vendedora', venta: f.venta, pedidos: f.pedidos,
            ...(personales.length ? { objetivo: pers ? Math.round(pers) : null, exigible: ex, estado: semaforo(f.venta, ex) } : {}) };
        }).sort((x, y) => (y.objetivo ?? 0) - (x.objetivo ?? 0) || y.venta - x.venta);
      })() } : {}),
    });
  }
  // El mes y el año a hoy contra los mismos días del año anterior, en pesos, en pesos de hoy (IPC) y en dólar MEP.
  const comp = enteras ? await compararConAnioAnterior(db, bloques.map((b) => b.unidad), hoy) : null;
  for (const b of bloques) { const c = comp?.por_unidad[b.unidad]; if (c) b.comparar = c; }
  const suma = (f: (b: BloquePlata) => number | null) => bloques.reduce((s, b) => s + (f(b) ?? 0), 0);
  const conObjetivo = bloques.filter((b) => b.mes.objetivo);
  const total = bloques.length > 1 ? {
    mes: { venta: suma((b) => b.mes.venta), pedidos: suma((b) => b.mes.pedidos),
      // El objetivo total es la suma de los que están cargados; se dice cuáles faltan para no comparar peras con manzanas.
      objetivo: conObjetivo.length ? suma((b) => b.mes.objetivo) : null, exigible: conObjetivo.length ? suma((b) => b.mes.exigible) : null,
      venta_con_objetivo: conObjetivo.reduce((s, b) => s + b.mes.venta, 0),
      sin_objetivo: bloques.filter((b) => !b.mes.objetivo).map((b) => b.nombre),
      ritmo: bloques.every((b) => b.mes.ritmo != null) ? suma((b) => b.mes.ritmo) : null },
    hoy: { monto: suma((b) => b.hoy.monto), n: suma((b) => b.hoy.n) },
    semana_pasada_dia: { monto: suma((b) => b.semana_pasada_dia.monto), n: suma((b) => b.semana_pasada_dia.n) },
    semana: { n: suma((b) => b.semana.n), monto: suma((b) => b.semana.monto) },
    semana_anterior: { n: suma((b) => b.semana_anterior.n), monto: suma((b) => b.semana_anterior.monto) },
    estimacion: suma((b) => b.estimacion),
    // El año del total, solo si todas las unidades lo tienen (si no, sumaría peras con manzanas).
    ...(bloques.every((b) => b.anio) ? { anio: { venta: suma((b) => b.anio!.venta), pedidos: suma((b) => b.anio!.pedidos),
      objetivo: bloques.some((b) => b.anio!.objetivo) ? suma((b) => b.anio!.objetivo) : null,
      exigible: bloques.some((b) => b.anio!.exigible) ? suma((b) => b.anio!.exigible) : null,
      venta_con_objetivo: bloques.filter((b) => b.anio!.objetivo).reduce((t, b) => t + b.anio!.venta, 0),
      sin_objetivo: bloques.filter((b) => !b.anio!.objetivo).map((b) => b.nombre) } } : {}),
    cobrar: { total: suma((b) => b.cobrar?.total ?? 0), n: suma((b) => b.cobrar?.n ?? 0) },
    facturar: { total: suma((b) => b.facturar.total), n: suma((b) => b.facturar.n) },
    ...(bloques.every((b) => b.comparar) && bloques.length ? { comparar: sumarComparaciones(bloques.map((b) => b.comparar!)) } : {}),
  } : null;
  return {
    de: enteras ? (unidades.length > 1 ? 'todas las unidades' : 'toda la unidad') : ob.length > 1 ? 'tuyos y de quienes atendés' : 'tuyos',
    al: new Date().toISOString(), mes, dia: Number(hoy.slice(8, 10)), dias_mes: diasMes, habiles: { pasados: habilesPasados, mes: habilesMes },
    unidades: bloques, total,
    // El último IPC publicado (los pesos «de hoy» son de ese mes) y la última cotización del MEP (para pasar todo a dólares).
    indices: comp ? { ipc_hasta: comp.ipc_hasta, mep: comp.mep } : null,
  };
}

function sumarComparaciones(cs: Array<{ mes: Comparacion; anio: Comparacion }>) {
  const sumar = (xs: Comparacion[]): Comparacion => {
    const m = (f: (c: Comparacion) => Comparacion['actual']) => ({
      ars: xs.reduce((s, c) => s + f(c).ars, 0), pedidos: xs.reduce((s, c) => s + f(c).pedidos, 0),
      ipc: xs.some((c) => f(c).ipc == null) ? null : xs.reduce((s, c) => s + f(c).ipc!, 0),
      usd: xs.some((c) => f(c).usd == null) ? null : xs.reduce((s, c) => s + f(c).usd!, 0),
    });
    return { ...xs[0], actual: m((c) => c.actual), anterior: m((c) => c.anterior) };
  };
  return { mes: sumar(cs.map((c) => c.mes)), anio: sumar(cs.map((c) => c.anio)) };
}

// La venta de Finnegans de esas vendedoras (por su nombre en Finnegans, como el propietario de los pedidos) en los meses
// [desde, hasta), o null si Finnegans no trajo la venta por vendedora de ninguna de ellas.
async function ventasDeVendedoras(db: D1Database, unidad: UnidadEos, ids: number[], desde: string, hasta: string) {
  const porNombre = (await leerVentasVendedoras(db))[unidad];
  if (!porNombre || !ids.length) return null;
  const users = (await db.prepare('SELECT id, name, email FROM users WHERE deleted_at IS NULL').all<{ id: number; name: string; email: string }>()).results;
  let monto = 0, pedidos = 0, alguna = false;
  for (const [nombre, meses] of Object.entries(porNombre)) {
    const id = usuarioPorNombre(users, nombre);
    if (id == null || !ids.includes(id)) continue;
    alguna = true;
    for (const [m, v] of Object.entries(meses)) if (m >= desde && m < hasta) { monto += v.monto; pedidos += v.pedidos; }
  }
  return alguna ? { monto, pedidos } : null;
}
