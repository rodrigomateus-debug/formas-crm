import { Hono } from 'hono';
import { CRON_CAMPANAS } from './turnosMantenimiento';
import type { Ctx, Env } from './env';
import { esSobrecargaD1, Sobrecarga } from './sobrecarga';
import { now } from './env';
import { funcionesBeta } from './beta';
import { requireRole } from './auth';
import { resumirTiempos } from './tiemposApi';
import { probarIntegraciones } from './saludIntegraciones';
import { lista as listaChequeos } from './chequeos';
import { LIMITE_BYTES, evaluarBase, pisadas, consultaParaPlan, tablasRecorridas, type Consulta, type Corrida, type Historia, type Informe, type Sobrecargas, type Externo, alertasOtras, riesgo, frenteDe, FRENTES, type Frente, type OtrasPartes } from './saludBaseCalc';

export { LIMITE_BYTES };
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const corto = (v: unknown, n: number) => String(v ?? '').slice(0, n);
const CLAVE = 'salud_base';
const DIAS_HISTORIA = 60;
const MIN_FILAS_HISTORIA = 1000;    // en la historia solo las tablas con al menos tantas filas

// Salud del Hub, parte 5: solidez de la base (pedido de Rodrigo del 17/12/2026: «agreguemos al control de bugs un control de
// la robustez y solidez de la base de TODO el Hub, para evitar con tiempo problemas estructurales de escalabilidad»;
// docs/SALUD.md). La idea es ver venir los problemas de D1 (consultas que leen tablas enteras, tablas que crecen rápido, la
// base que se acerca al límite, minutos en que la base está ocupada, tareas programadas que se pisan) antes de que
// aparezca el «La base del CRM está con mucha carga».
//
// Dos fuentes:
//   - Desde afuera, una vez por día (scripts/base.mjs, workflow «Solidez de la base», 4:40 de Buenos Aires): con la API
//     de Cloudflare, el tamaño de la base, los totales por día, los minutos de más carga y las consultas más pesadas. Lo
//     manda a POST /api/salud/base y acá se le suma lo que solo se ve desde adentro: filas por tabla y el plan de cada
//     consulta pesada (EXPLAIN QUERY PLAN, que no corre la consulta).
//   - Desde adentro, siempre: cuánto tarda cada corrida de las tareas programadas (salud_corridas, index.ts).
// Con todo eso arma el semáforo y los avisos (evaluarBase), que se ven en Configuración → Salud del Hub y lee la guardia de
// Claude con salud_base para proponer el arreglo (un índice, una consulta) en un PR. Nada se cambia solo.

// ---------- Corridas de las tareas programadas ----------

// El nombre de un paso sale del código de la función (() => syncAll(env, b) → «syncAll»).
export const nombrePaso = (fn: () => unknown) =>
  /([A-Za-z_$][\w$]*)\s*\(/.exec(String(fn).replace(/^[^=]*=>\s*/, ''))?.[1]?.replace(/\d+$/, '') ?? 'paso';

// Para index.ts: mide cada paso de una corrida y al final deja un renglón. Si la base está ocupada no pasa nada (se pierde
// ese renglón): medir nunca rompe la tarea.
export function medirCorrida(cron: string, programada: number) {
  const inicio = Date.now();
  let ocupada = false;
  let postergada: number | null = null;
  const pasos: Array<{ paso: string; ms: number }> = [];
  return {
    mantenimiento: (postergar: boolean) => { postergada = Number(postergar); },
    get ocupada() { return ocupada; },
    paso: async <T>(fn: () => Promise<T>) => {
      const t = Date.now();
      try { return await fn(); }
      catch (e) {
        if (e instanceof Sobrecarga || esSobrecargaD1(e)) ocupada = true;
        throw e;
      } finally { pasos.push({ paso: nombrePaso(fn), ms: Date.now() - t }); }
    },
    terminar: async (db: D1Database) => {
      const fin = Date.now();
      const top = pasos.filter((p) => p.ms >= 50).sort((a, b) => b.ms - a.ms).slice(0, 5);
      await db.prepare('INSERT INTO salud_corridas (cron, inicio, fin, ms, pasos, programada, ocupada, postergada) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(cron, new Date(inicio).toISOString(), new Date(fin).toISOString(), fin - inicio, JSON.stringify(top), programada, Number(ocupada), postergada).run().catch(() => undefined);
    },
  };
}

export async function limpiarCorridas(db: D1Database) {
  await db.prepare('DELETE FROM salud_corridas WHERE inicio < ?').bind(new Date(Date.now() - 7 * 86_400_000).toISOString()).run();
}

// ---------- Lo que se mide desde adentro ----------

const TABLA = /^[A-Za-z_][\w]*$/;
async function filasPorTabla(db: D1Database) {
  const { results } = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%'").all<{ name: string }>();
  const filas: Record<string, number> = {};
  // max(rowid) es instantáneo (va al final del árbol) y alcanza para ver el tamaño y cuánto crece; no descuenta lo borrado.
  for (const { name } of results) {
    if (!TABLA.test(name)) continue;
    const r = await db.prepare(`SELECT max(rowid) AS n FROM "${name}"`).first<{ n: number | null }>().catch(() => null);
    if (r) filas[name] = r.n ?? 0;
  }
  return filas;
}

async function planes(db: D1Database, consultas: Consulta[], filas: Record<string, number>) {
  for (const c of consultas) {
    const q = consultaParaPlan(c.consulta);
    if (!q || q.params > 100) continue;
    try {
      const { results } = await db.prepare(q.sql).bind(...Array(q.params).fill(null)).all<{ detail: string }>();
      c.plan = results.map((r) => r.detail).slice(0, 20);
      c.recorre = tablasRecorridas(c.plan, filas);
    } catch { /* tablas o columnas que ya no existen: sin plan */ }
  }
}

async function leer(db: D1Database) {
  const r = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(CLAVE).first<{ value: string }>();
  const v = r ? JSON.parse(r.value) as { ultimo: Informe | null; historia: Historia[] } : null;
  return { ultimo: v?.ultimo ?? null, historia: v?.historia ?? [] };
}
async function corridas24(db: D1Database) {
  const { results } = await db.prepare('SELECT cron, inicio, fin, ms, pasos, postergada FROM salud_corridas WHERE inicio >= ? ORDER BY inicio')
    .bind(new Date(Date.now() - 86_400_000).toISOString()).all<Omit<Corrida, 'pasos'> & { pasos: string }>();
  return results.map((r) => ({ ...r, pasos: JSON.parse(r.pasos || '[]') as Corrida['pasos'] }));
}

// Resumen por tarea programada de las últimas 24 horas, para la pantalla.
function resumenCorridas(cs: Corrida[]) {
  const por = new Map<string, { cron: string; corridas: number; postergadas: number; msMax: number; msTotal: number; pasos: Map<string, number> }>();
  for (const c of cs) {
    const x = por.get(c.cron) ?? { cron: c.cron, corridas: 0, postergadas: 0, msMax: 0, msTotal: 0, pasos: new Map() };
    if (c.postergada) x.postergadas++;
    x.corridas++; x.msMax = Math.max(x.msMax, c.ms); x.msTotal += c.ms;
    for (const p of c.pasos) x.pasos.set(p.paso, (x.pasos.get(p.paso) ?? 0) + p.ms);
    por.set(c.cron, x);
  }
  return [...por.values()].map((x) => ({
    cron: x.cron, corridas: x.corridas, postergadas: x.postergadas, msMax: x.msMax, msProm: Math.round(x.msTotal / x.corridas),
    pasos: [...x.pasos.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([paso, ms]) => ({ paso, ms })),
  }));
}

function externoDe(x: any): Externo | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const fecha = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
  return {
    health: x.health ? { status: typeof x.health.status === 'number' ? x.health.status : corto(x.health.status, 80), ms: num(x.health.ms) } : null,
    certVence: fecha(x.certVence), cfTokenVence: fecha(x.cfTokenVence),
    workflows: (Array.isArray(x.workflows) ? x.workflows : []).slice(0, 10).map((w: any) => ({
      nombre: corto(w?.nombre, 60), at: fecha(w?.at), conclusion: w?.conclusion ? corto(w.conclusion, 30) : null, ultimoBien: fecha(w?.ultimoBien),
    })),
  };
}

function sobrecargasDe(x: any): Sobrecargas {
  const arr = (v: unknown) => (Array.isArray(v) ? v : []);
  return {
    motivos: arr(x?.motivos).slice(0, 10).map((d: any) => ({ motivo: corto(d?.motivo, 40), n: num(d?.n) })),
    porDia: arr(x?.porDia).slice(0, 60).map((d: any) => ({ dia: corto(d?.dia, 10), origen: corto(d?.origen, 20), n: num(d?.n) })),
    donde: arr(x?.donde).slice(0, 20).map((d: any) => ({ origen: corto(d?.origen, 20), donde: corto(d?.donde, 140), usuario: d?.usuario ? num(d.usuario) : null, n: num(d?.n) })),
    minutos: arr(x?.minutos).slice(0, 5).map((d: any) => ({ minuto: corto(d?.minuto, 16), n: num(d?.n),
      ...(d?.principal ? { principal: corto(d.principal, 300), principalVeces: num(d.principalVeces), principalMs: num(d.principalMs) } : {}),
    })),
    total24: num(x?.total24), medido: !!x?.medido,
  };
}

// ---------- API (montada en api.ts como /api/salud/base) ----------

type App = { Bindings: Env; Variables: { ctx: Ctx } };
export const saludBaseApi = new Hono<App>();

async function respuesta(env: Env) {
  const { ultimo, historia } = await leer(env.DB);
  const cs = await corridas24(env.DB);
  const ult = await env.DB.prepare('SELECT max(fin) AS fin FROM salud_corridas').first<{ fin: string | null }>();
  const ev = evaluarBase(ultimo, historia, cs, CRON_CAMPANAS, Date.now(), ult?.fin ?? null);
  // Las tablas más grandes y cuánto eran hace una semana (de la historia).
  const semana = historia.filter((h) => h.dia <= new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10)).pop();
  const tablas = Object.entries(ultimo?.filas ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 30)
    .map(([tabla, filas]) => ({ tabla, filas, haceUnaSemana: semana?.filas[tabla] ?? null }));
  return {
    ...ev, informe: ultimo, limiteBytes: LIMITE_BYTES, tablas,
    historia: historia.map((h) => ({ dia: h.dia, bytes: h.bytes, filasLeidas: h.filasLeidas, minutosOcupados: h.minutosOcupados, ocupada: h.ocupada ?? null })),
    corridas: resumenCorridas(cs), pisadas: pisadas(cs, CRON_CAMPANAS).slice(0, 20).map((p) => ({ a: { cron: p.a.cron, inicio: p.a.inicio, ms: p.a.ms }, b: { cron: p.b.cron, inicio: p.b.inicio, ms: p.b.ms }, mismo: p.mismo })),
  };
}

// El workflow de GitHub manda lo que midió con la API de Cloudflare (scripts/base.mjs). Solo administradores (el token del repo).
saludBaseApi.post('/salud/base', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const b = await c.req.json<any>().catch(() => ({}));
  const db = c.env.DB;
  const filas = await filasPorTabla(db);
  const consultas: Consulta[] = (Array.isArray(b.consultas) ? b.consultas : []).slice(0, 30).map((x: any) => ({
    consulta: corto(x?.consulta, 2000), veces: num(x?.veces), ms: num(x?.ms), msProm: num(x?.msProm),
    filasLeidas: num(x?.filasLeidas), filasEscritas: num(x?.filasEscritas), filasDevueltas: x?.filasDevueltas == null ? null : num(x.filasDevueltas),
  }));
  await planes(db, consultas, filas);
  const informe: Informe = {
    tiemposApi: resumirTiempos(b.tiemposApi),
    at: now(),
    base: { bytes: b.base?.bytes == null ? null : num(b.base.bytes), tablas: b.base?.tablas == null ? null : num(b.base.tablas) },
    dias: (Array.isArray(b.dias) ? b.dias : []).slice(0, 10).map((d: any) => ({ dia: corto(d?.dia, 10), lecturas: num(d?.lecturas), escrituras: num(d?.escrituras), filasLeidas: num(d?.filasLeidas), filasEscritas: num(d?.filasEscritas) })),
    picos: (Array.isArray(b.picos) ? b.picos : []).slice(0, 15).map((p: any) => ({
      minuto: corto(p?.minuto, 16), consultas: num(p?.consultas), ms: num(p?.ms), filasLeidas: num(p?.filasLeidas), filasEscritas: num(p?.filasEscritas),
      ...(p?.principal ? { principal: corto(p.principal, 300), principalVeces: num(p.principalVeces), principalMs: num(p.principalMs) } : {}),
    })),
    minutosOcupados: num(b.minutosOcupados), minutosMedidos: num(b.minutosMedidos), consultas,
    problemas: (Array.isArray(b.problemas) ? b.problemas : []).slice(0, 10).map((p: unknown) => corto(p, 300)),
    corrida: b.corrida ? corto(b.corrida, 300) : null, filas,
    sobrecargas: sobrecargasDe(b.sobrecargas),
    integraciones: await probarIntegraciones(c.env).catch(() => []),
    externo: externoDe(b.externo),
    worker: {
      medido: !!b.worker?.medido, cpuP50: num(b.worker?.cpuP50), cpuP99: num(b.worker?.cpuP99),
      porEstado: (Array.isArray(b.worker?.porEstado) ? b.worker.porEstado : []).slice(0, 20)
        .map((r: any) => ({ estado: corto(r?.estado, 40), pedidos: num(r?.pedidos), errores: num(r?.errores), subpedidos: num(r?.subpedidos) })),
    },
  };
  // A quién le tocó: el nombre de cada usuario (en el registro de GitHub solo van cantidades).
  const ids = [...new Set(informe.sobrecargas!.donde.map((d) => d.usuario).filter((x): x is number => !!x))].slice(0, 20);
  if (ids.length) {
    const { results } = await db.prepare(`SELECT id, name FROM users WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all<{ id: number; name: string }>();
    const nombre = new Map(results.map((u) => [u.id, u.name]));
    for (const d of informe.sobrecargas!.donde) d.nombre = d.usuario ? nombre.get(d.usuario) ?? null : null;
  }
  const { historia } = await leer(db);
  const dia = informe.at.slice(0, 10);
  const ayer = informe.dias.at(-2);
  const nueva = [...historia.filter((h) => h.dia !== dia), {
    dia, bytes: informe.base.bytes, minutosOcupados: informe.minutosOcupados, ocupada: informe.sobrecargas!.medido ? informe.sobrecargas!.total24 : null, filasLeidas: ayer?.filasLeidas ?? null,
    filas: Object.fromEntries(Object.entries(filas).filter(([, n]) => n >= MIN_FILAS_HISTORIA)),
  }].slice(-DIAS_HISTORIA);
  await db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(CLAVE, JSON.stringify({ ultimo: informe, historia: nueva })).run();
  const r = await respuesta(c.env);
  const porcentaje = await anotarRiesgo(c.env);
  return c.json({ ok: true, semaforo: r.semaforo, alertas: r.alertas, riesgo: porcentaje });
});

// ---------- El resumen único (PR C): las cinco partes juntas y el riesgo de falla en 7 días ----------

async function otrasPartes(db: D1Database): Promise<OtrasPartes> {
  const h = await db.prepare("SELECT value FROM settings WHERE key = 'salud_humo'").first<{ value: string }>();
  const e = await db.prepare(`SELECT SUM(resuelto_at IS NULL) AS abiertos, SUM(resuelto_at IS NULL AND ultima >= ?1) AS ultimas_24h,
      SUM(reabierto_at IS NOT NULL AND resuelto_at IS NULL) AS reaparecidos FROM hub_errores`).bind(new Date(Date.now() - 86_400_000).toISOString())
    .first<{ abiertos: number | null; ultimas_24h: number | null; reaparecidos: number | null }>();
  const ch = await listaChequeos(db);
  return {
    humo: h ? JSON.parse(h.value) : null,
    errores: { abiertos: e?.abiertos ?? 0, ultimas_24h: e?.ultimas_24h ?? 0, reaparecidos: e?.reaparecidos ?? 0 },
    chequeos: ch.map((x) => ({ clave: x.clave, titulo: x.titulo, cantidad: x.cantidad })),
  };
}

export async function resumenSalud(env: Env) {
  const base = await respuesta(env);
  const otras = await otrasPartes(env.DB);
  const alertas = [...base.alertas, ...alertasOtras(otras)].sort((a, b) => (a.nivel === b.nivel ? 0 : a.nivel === 'rojo' ? -1 : 1));
  const r = riesgo(alertas);
  const frentes = (Object.keys(FRENTES) as Frente[]).map((f) => {
    const av = alertas.filter((a) => frenteDe(a.clave) === f);
    return { clave: f, nombre: FRENTES[f], estado: av.some((a) => a.nivel === 'rojo') ? 'rojo' : av.length ? 'amarillo' : 'verde', avisos: av.length };
  });
  const { historia } = await leer(env.DB);
  const ayer = [...historia].reverse().find((h) => h.dia < new Date().toISOString().slice(0, 10) && h.riesgo != null);
  return {
    riesgo: r.porcentaje, riesgoAyer: ayer?.riesgo ?? null, motivos: r.motivos, frentes, alertas,
    semaforo: alertas.some((a) => a.nivel === 'rojo') ? 'rojo' : alertas.length ? 'amarillo' : 'verde',
    informeAt: base.informe?.at ?? null, humo: otras.humo ? { ok: otras.humo.ok, at: otras.humo.at } : null, errores: otras.errores,
    historia: historia.filter((h) => h.riesgo != null).map((h) => ({ dia: h.dia, riesgo: h.riesgo })),
  };
}

// Deja el riesgo del día en la historia (una vez por día, al llegar el informe).
async function anotarRiesgo(env: Env) {
  const { porcentaje } = riesgo((await resumenSalud(env)).alertas);
  const v = await leer(env.DB);
  const dia = new Date().toISOString().slice(0, 10);
  const h = v.historia.find((x) => x.dia === dia);
  if (!h) return porcentaje;
  h.riesgo = porcentaje;
  await env.DB.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(CLAVE, JSON.stringify(v)).run();
  return porcentaje;
}

saludBaseApi.get('/salud/resumen', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const beta = (await funcionesBeta(c.env.DB)).filter((f) => f.en_beta);
  return c.json({
    ...await resumenSalud(c.env),
    // Lo que está en beta y qué le falta (beta.ts): la guardia propone sacar lo que ya cumplió todo.
    beta: beta.map((f) => ({ clave: f.clave, nombre: f.nombre, desde: f.desde, lista: f.lista, falta: f.criterios.filter((x) => !x.ok).map((x) => `${x.texto}: ${x.valor}`) })),
  });
});

saludBaseApi.get('/salud/base', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  return c.json(await respuesta(c.env));
});
