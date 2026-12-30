// Solidez de la base (Salud del Hub, parte 5; pedido de Rodrigo del 17/12/2026; docs/SALUD.md).
//
// Una vez por día mira la base D1 del Hub desde afuera, con la API de Cloudflare (solo lectura), y deja el resultado en
// el Hub (POST /api/salud/base). El Hub le suma lo que mide adentro (filas por tabla, plan de cada consulta pesada y las
// tareas programadas) y arma el semáforo que se ve en Configuración → Salud del Hub y que lee la guardia de Claude.
//
// Lo que junta acá (últimas 24 horas y los 7 días anteriores para comparar):
//   - el tamaño de la base y cuántas tablas tiene;
//   - por día: consultas de lectura y escritura, filas leídas y escritas;
//   - por minuto: los minutos de más trabajo (para ver si coinciden con una tarea programada o con el conector);
//   - las consultas que más tiempo de base se llevaron, con cuántas veces corrieron, cuántas filas leyeron y devolvieron.
//
// El repositorio es público: lo que se imprime en el registro de GitHub son solo cantidades y el comienzo de cada consulta
// (que es el código del Hub, con «?» en lugar de los valores). Los valores escritos dentro de una consulta se cambian por «?».
//
// Uso: CLOUDFLARE_API_TOKEN=… CLOUDFLARE_ACCOUNT_ID=… CRM_URL=https://hub.formas.ar CRM_TOKEN=fcrm_… node scripts/base.mjs
//      Sin CRM_URL/CRM_TOKEN (o con BASE_SOLO_MIRAR=1) solo imprime, no guarda nada en el Hub.
//      Opcional: BASE_CORRIDA (link a la corrida de GitHub), D1_NOMBRE (por defecto formas-crm).

import { fetchCrm } from './crm-reintentos.mjs';

const acc = process.env.CLOUDFLARE_ACCOUNT_ID;
const tok = process.env.CLOUDFLARE_API_TOKEN;
if (!acc || !tok) { console.error('Faltan CLOUDFLARE_ACCOUNT_ID y CLOUDFLARE_API_TOKEN.'); process.exit(2); }
const crm = (process.env.CRM_URL ?? '').replace(/\/$/, '');
const crmToken = process.env.CRM_TOKEN;
const soloMirar = process.env.BASE_SOLO_MIRAR === '1' || !crm || !crmToken;
const H = { authorization: `Bearer ${tok}`, 'content-type': 'application/json' };

const problemas = [];   // lo que no se pudo medir (no corta el resto)
const cf = async (ruta) => {
  const r = await fetch(`https://api.cloudflare.com/client/v4${ruta}`, { headers: H });
  const j = await r.json().catch(() => ({}));
  if (!j.success) throw new Error(`Cloudflare ${r.status}: ${JSON.stringify(j.errors ?? []).slice(0, 200)}`);
  return j.result;
};
const gql = async (nombre, query, variables) => {
  try {
    const r = await (await fetch('https://api.cloudflare.com/client/v4/graphql', { method: 'POST', headers: H, body: JSON.stringify({ query, variables }) })).json();
    if (r.errors?.length) throw new Error(r.errors.map((e) => e.message).join(' · ').slice(0, 300));
    return r.data?.viewer?.accounts?.[0] ?? null;
  } catch (e) {
    problemas.push(`${nombre}: ${e.message}`);
    console.log(`No se pudo medir ${nombre}: ${e.message}`);
    return null;
  }
};

// Los valores escritos dentro de la consulta (textos y números sueltos) se cambian por «?»; los espacios se juntan.
export const limpiarConsulta = (q) => String(q ?? '')
  .replace(/'(?:[^']|'')*'/g, '?')
  .replace(/\?\d+/g, '?')
  .replace(/\b\d+(?:\.\d+)?\b/g, (n, i, s) => (/[\w]$/.test(s.slice(0, i)) ? n : '?'))
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, 2000);

const ahora = new Date();
const hace = (h) => new Date(ahora.getTime() - h * 3600_000).toISOString();
const desde24 = hace(24), desde8d = hace(24 * 8);

// 1. La base: id, tamaño y tablas.
let db = null;
try {
  const lista = await cf(`/accounts/${acc}/d1/database?name=${encodeURIComponent(process.env.D1_NOMBRE ?? 'formas-crm')}`);
  const id = lista?.[0]?.uuid;
  if (!id) throw new Error('No encontré la base');
  const info = await cf(`/accounts/${acc}/d1/database/${id}`);
  db = { id, bytes: Number(info.file_size) || null, tablas: Number(info.num_tables) || null };
} catch (e) {
  console.error(`No se pudo leer la base: ${e.message}`);
  process.exit(1);
}
console.log(`Base: ${(db.bytes / 1e6).toFixed(1)} MB, ${db.tablas} tablas.`);

// 2. Por día, los últimos 8 días.
const dias = (await gql('los totales por día', `query($a:String!,$d:String!,$g:Date!){viewer{accounts(filter:{accountTag:$a}){
  d1AnalyticsAdaptiveGroups(limit:20,filter:{databaseId:$d,date_geq:$g},orderBy:[date_ASC]){dimensions{date} sum{readQueries writeQueries rowsRead rowsWritten}}}}}`,
{ a: acc, d: db.id, g: desde8d.slice(0, 10) }))?.d1AnalyticsAdaptiveGroups?.map((r) => ({
  dia: r.dimensions.date, lecturas: r.sum.readQueries, escrituras: r.sum.writeQueries, filasLeidas: r.sum.rowsRead, filasEscritas: r.sum.rowsWritten,
})) ?? [];
console.log('\nPor día (lecturas, escrituras, filas leídas, filas escritas):');
for (const d of dias) console.log(d.dia, d.lecturas, d.escrituras, d.filasLeidas, d.filasEscritas);

// 3. Por minuto, las últimas 24 horas: los minutos de más tiempo de base. El tiempo sale de las consultas agrupadas por minuto.
const porMinuto = (await gql('los minutos de más carga', `query($a:String!,$d:String!,$g:Time!,$l:Time!){viewer{accounts(filter:{accountTag:$a}){
  d1QueriesAdaptiveGroups(limit:10000,filter:{databaseId:$d,datetime_geq:$g,datetime_leq:$l},orderBy:[sum_queryDurationMs_DESC]){count dimensions{datetimeMinute} sum{queryDurationMs rowsRead rowsWritten}}}}}`,
{ a: acc, d: db.id, g: desde24, l: ahora.toISOString() }))?.d1QueriesAdaptiveGroups ?? [];
const minutos = new Map();
for (const r of porMinuto) {
  const m = r.dimensions.datetimeMinute.slice(0, 16);
  const x = minutos.get(m) ?? { minuto: m, consultas: 0, ms: 0, filasLeidas: 0, filasEscritas: 0 };
  x.consultas += r.count; x.ms += r.sum.queryDurationMs; x.filasLeidas += r.sum.rowsRead; x.filasEscritas += r.sum.rowsWritten;
  minutos.set(m, x);
}
const picos = [...minutos.values()].sort((a, b) => b.ms - a.ms).slice(0, 15).map((m) => ({ ...m, ms: Math.round(m.ms) }));
// De esos minutos, la consulta que más tiempo se llevó (para saber qué fue).
async function agregarPrincipal(p) {
  if (!Number.isFinite(Date.parse(`${p.minuto}:00Z`))) return;
  const fin = new Date(Date.parse(`${p.minuto}:00Z`) + 59_999).toISOString();
  const top = (await gql(`la consulta del minuto ${p.minuto}`, `query($a:String!,$d:String!,$g:Time!,$l:Time!){viewer{accounts(filter:{accountTag:$a}){
    d1QueriesAdaptiveGroups(limit:1,filter:{databaseId:$d,datetime_geq:$g,datetime_leq:$l},orderBy:[sum_queryDurationMs_DESC]){count dimensions{query} sum{queryDurationMs}}}}}`,
  { a: acc, d: db.id, g: `${p.minuto}:00Z`, l: fin }))?.d1QueriesAdaptiveGroups?.[0];
  if (top) Object.assign(p, { principal: limpiarConsulta(top.dimensions.query).slice(0, 300), principalVeces: top.count, principalMs: Math.round(top.sum.queryDurationMs) });
}
for (const p of picos.slice(0, 8)) await agregarPrincipal(p);
console.log('\nMinutos de más carga (UTC; consultas, segundos de base, filas leídas, filas escritas):');
for (const p of picos) console.log(p.minuto.slice(5).replace('T', ' '), p.consultas, (p.ms / 1000).toFixed(1), p.filasLeidas, p.filasEscritas);
const minutosOcupados = [...minutos.values()].filter((m) => m.ms >= 30_000).length;   // más de medio minuto de base en un minuto
console.log(`Minutos con más de 30 s de base: ${minutosOcupados} de ${minutos.size}.`);

// 4. Las consultas más pesadas de las últimas 24 horas (por tiempo total de base).
const consultasQ = (conDevueltas) => `query($a:String!,$d:String!,$g:Time!,$l:Time!){viewer{accounts(filter:{accountTag:$a}){
  d1QueriesAdaptiveGroups(limit:25,filter:{databaseId:$d,datetime_geq:$g,datetime_leq:$l},orderBy:[sum_queryDurationMs_DESC]){count dimensions{query} sum{queryDurationMs rowsRead rowsWritten${conDevueltas ? ' rowsReturned' : ''}}}}}}`;
let pesadas = (await gql('las consultas más pesadas', consultasQ(true), { a: acc, d: db.id, g: desde24, l: ahora.toISOString() }))?.d1QueriesAdaptiveGroups;
if (!pesadas) pesadas = (await gql('las consultas más pesadas (sin filas devueltas)', consultasQ(false), { a: acc, d: db.id, g: desde24, l: ahora.toISOString() }))?.d1QueriesAdaptiveGroups;
const consultas = (pesadas ?? []).map((r) => ({
  consulta: limpiarConsulta(r.dimensions.query), veces: r.count, ms: Math.round(r.sum.queryDurationMs), msProm: r.count ? Math.round(r.sum.queryDurationMs / r.count) : 0,
  filasLeidas: r.sum.rowsRead, filasEscritas: r.sum.rowsWritten, filasDevueltas: r.sum.rowsReturned ?? null,
}));
console.log('\nConsultas más pesadas (segundos de base, veces, ms promedio, filas leídas, devueltas, comienzo):');
for (const c of consultas) console.log((c.ms / 1000).toFixed(1), c.veces, c.msProm, c.filasLeidas, c.filasDevueltas ?? '-', c.consulta.slice(0, 80));

// 5. «Base ocupada» (429): las cuenta el Hub en Analytics Engine (src/worker/sobrecargaCuenta.ts). Por día y origen, de los
// últimos 8 días, y de las últimas 24 horas dónde y a quién (esto último solo va al Hub, no al registro).
const ae = async (nombre, sql) => {
  try {
    const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${acc}/analytics_engine/sql`, { method: 'POST', headers: { authorization: `Bearer ${tok}` }, body: sql });
    const t = await r.text();
    if (!r.ok) throw new Error(`${r.status}: ${t.slice(0, 200)}`);
    return JSON.parse(t).data ?? [];
  } catch (e) {
    // Si todavía no hay ninguna (el dataset se crea con la primera), no es un problema.
    if (/unknown table|does not exist|not found/i.test(e.message)) return [];
    problemas.push(`${nombre}: ${e.message}`);
    console.log(`No se pudo medir ${nombre}: ${e.message}`);
    return null;
  }
};
// Duración en el servidor, sumas ponderadas por el muestreo de Analytics Engine.
// Guardar solo los agregados en el informe privado del Hub.
const tiemposApi = await ae('los tiempos de la API', `SELECT blob1 AS grupo, blob2 AS ruta,
  SUM(_sample_interval) AS n, SUM(_sample_interval * double1) AS ms, SUM(_sample_interval * double2) AS ok,
  SUM(_sample_interval * double3) AS rapidas, SUM(_sample_interval * double4) AS ocupada,
  SUM(_sample_interval * double5) AS aciertos, SUM(_sample_interval * double6) AS cargas
  FROM formas_hub_tiempos_api WHERE timestamp > NOW() - INTERVAL '1' DAY GROUP BY grupo, ruta LIMIT 5000`);
const T = 'formas_hub_sobrecargas';
// Las del respaldo diario van solo en los motivos: pasan todos los días y no son carga del Hub (docs/BUGS.md, entrada 4).
const SIN_RESPALDO = "AND blob4 != 'Respaldo de la base'";
const ocPorDia = await ae('las «base ocupada» por día', `SELECT toDate(timestamp) AS dia, blob1 AS origen, SUM(_sample_interval * double1) AS n FROM ${T}
  WHERE timestamp > NOW() - INTERVAL '8' DAY ${SIN_RESPALDO} GROUP BY dia, origen ORDER BY dia`);
const ocDonde = await ae('dónde fueron las «base ocupada»', `SELECT blob1 AS origen, blob2 AS donde, blob3 AS usuario, SUM(_sample_interval * double1) AS n FROM ${T}
  WHERE timestamp > NOW() - INTERVAL '1' DAY ${SIN_RESPALDO} GROUP BY origen, donde, usuario ORDER BY n DESC LIMIT 20`);
const ocTotal = await ae('el total de «base ocupada»', `SELECT SUM(_sample_interval * double1) AS n FROM ${T} WHERE timestamp > NOW() - INTERVAL '1' DAY ${SIN_RESPALDO}`);
const ocMotivos = await ae('el motivo de los avisos de D1', `SELECT blob4 AS motivo, SUM(_sample_interval * double1) AS n FROM ${T}
  WHERE timestamp > NOW() - INTERVAL '1' DAY GROUP BY motivo ORDER BY n DESC`);
const ocMinutos = await ae('los minutos con más «base ocupada»', `SELECT toStartOfInterval(timestamp, INTERVAL '1' MINUTE) AS minuto, SUM(_sample_interval * double1) AS n FROM ${T}
  WHERE timestamp > NOW() - INTERVAL '1' DAY ${SIN_RESPALDO} GROUP BY minuto ORDER BY n DESC LIMIT 5`);
const sobrecargas = {
  motivos: (ocMotivos ?? []).map((r) => ({ motivo: String(r.motivo || 'Sin clasificar'), n: Math.round(Number(r.n)) })),
  porDia: (ocPorDia ?? []).map((r) => ({ dia: String(r.dia).slice(0, 10), origen: String(r.origen), n: Math.round(Number(r.n)) })),
  donde: (ocDonde ?? []).map((r) => ({ origen: String(r.origen), donde: String(r.donde), usuario: r.usuario ? Number(r.usuario) : null, n: Math.round(Number(r.n)) })),
  minutos: (ocMinutos ?? []).map((r) => ({ minuto: String(r.minuto).replace(' ', 'T').slice(0, 16), n: Math.round(Number(r.n)) })),
  total24: Math.round(Number(ocTotal?.[0]?.n ?? 0)),
  medido: ocPorDia != null,
};
// El minuto de más avisos no siempre está entre los de mayor tiempo acumulado.
// Buscar la consulta que coincidió con cada pico de avisos, sin repetir las llamadas de arriba.
for (const m of sobrecargas.minutos) {
  const pico = picos.slice(0, 8).find((p) => p.minuto === m.minuto);
  if (!pico) await agregarPrincipal(m);
  else if (pico.principal) Object.assign(m, { principal: pico.principal, principalVeces: pico.principalVeces, principalMs: pico.principalMs });
}
console.log(`\n«Base ocupada» en las últimas 24 h: ${sobrecargas.total24}.`);
console.log('\n«Base ocupada» por día y origen:');
for (const r of sobrecargas.porDia) console.log(r.dia, r.origen, r.n);
if (!sobrecargas.porDia.length) console.log('ninguna');

// 6. El Worker: pedidos y errores por estado (excepción, límite de CPU o memoria) de las últimas 24 horas, y el tiempo de
// CPU (p50 y p99, en microsegundos). Un «exceededResources» es una pantalla o tarea que Cloudflare cortó.
const wk = (await gql('los errores del Worker', `query($a:String!,$s:String!,$g:Time!,$l:Time!){viewer{accounts(filter:{accountTag:$a}){
  workersInvocationsAdaptive(limit:100,filter:{scriptName:$s,datetime_geq:$g,datetime_leq:$l}){dimensions{status} sum{requests errors subrequests} quantiles{cpuTimeP50 cpuTimeP99}}}}}`,
{ a: acc, s: process.env.WORKER_NOMBRE ?? 'formas-crm', g: desde24, l: ahora.toISOString() }))?.workersInvocationsAdaptive;
const worker = wk ? {
  medido: true,
  porEstado: wk.map((r) => ({ estado: r.dimensions.status, pedidos: r.sum.requests, errores: r.sum.errors, subpedidos: r.sum.subrequests })),
  cpuP50: Math.max(0, ...wk.map((r) => r.quantiles?.cpuTimeP50 ?? 0)), cpuP99: Math.max(0, ...wk.map((r) => r.quantiles?.cpuTimeP99 ?? 0)),
} : { medido: false, porEstado: [], cpuP50: 0, cpuP99: 0 };
console.log('\nWorker en 24 h (estado, pedidos, errores):');
for (const r of worker.porEstado) console.log(r.estado, r.pedidos, r.errores);
console.log(`CPU p50 ${(worker.cpuP50 / 1000).toFixed(1)} ms, p99 ${(worker.cpuP99 / 1000).toFixed(1)} ms.`);

// 7. Desde afuera: que hub.formas.ar conteste, cuándo vence su certificado y el token de Cloudflare del repo, y cómo
// terminaron las últimas corridas de los workflows que sostienen el Hub (publicar, respaldo, prueba de humo).
const externo = { health: null, certVence: null, cfTokenVence: null, workflows: [] };
if (crm) {
  const t0 = Date.now();
  const st = await fetch(`${crm}/health`).then((r) => r.status).catch((e) => e.message);
  externo.health = { status: st, ms: Date.now() - t0 };
  try {
    const { connect } = await import('node:tls');
    const host = new URL(crm).hostname;
    externo.certVence = await new Promise((ok, no) => {
      const s = connect({ host, port: 443, servername: host, timeout: 10_000 }, () => { const c = s.getPeerCertificate(); s.end(); ok(c?.valid_to ? new Date(c.valid_to).toISOString() : null); });
      s.on('error', no); s.on('timeout', () => { s.destroy(); no(new Error('timeout')); });
    });
  } catch (e) { problemas.push(`el certificado: ${e.message}`); }
}
try {
  const v = await cf('/user/tokens/verify');
  externo.cfTokenVence = v?.expires_on ?? null;
} catch (e) { problemas.push(`el token de Cloudflare: ${e.message}`); }
const repo = process.env.GITHUB_REPOSITORY;
if (repo) {
  for (const [archivo, nombre] of [['deploy.yml', 'Probar y publicar'], ['respaldo.yml', 'Respaldo de la base'], ['humo.yml', 'Prueba de humo']]) {
    try {
      const gh = (q) => fetch(`https://api.github.com/repos/${repo}/actions/workflows/${archivo}/runs?branch=main&status=completed&per_page=1${q}`,
        { headers: { accept: 'application/vnd.github+json', ...(process.env.GH_TOKEN ? { authorization: `Bearer ${process.env.GH_TOKEN}` } : {}) } }).then((r) => r.json());
      const [ult, bien] = await Promise.all([gh(''), gh('&conclusion=success')]);
      const u = ult.workflow_runs?.[0], b = bien.workflow_runs?.[0];
      externo.workflows.push({ nombre, at: u?.updated_at ?? null, conclusion: u?.conclusion ?? null, ultimoBien: b?.updated_at ?? null });
    } catch (e) { problemas.push(`el workflow ${nombre}: ${e.message}`); }
  }
}
console.log(`\nDesde afuera: /health ${externo.health?.status ?? '-'} en ${externo.health?.ms ?? '-'} ms, certificado hasta ${externo.certVence?.slice(0, 10) ?? '?'}, token de Cloudflare ${externo.cfTokenVence ? `hasta ${externo.cfTokenVence.slice(0, 10)}` : "sin vencimiento"}.`);
for (const w of externo.workflows) console.log(`${w.nombre}: ${w.conclusion ?? '?'} (${w.at?.slice(0, 16) ?? '-'}), último bien ${w.ultimoBien?.slice(0, 16) ?? '-'}`);

// 8. Al Hub.
const informe = {
  base: { bytes: db.bytes, tablas: db.tablas }, dias, picos, minutosOcupados, minutosMedidos: minutos.size, consultas, problemas, sobrecargas, tiemposApi, worker, externo,
  corrida: process.env.BASE_CORRIDA || null,
};
if (soloMirar) {
  console.log('\nSolo mirar: no se guardó nada en el Hub.');
  process.exit(0);
}
// Con la base ocupada (el respaldo sale casi a la misma hora) espera y lo vuelve a mandar: el del día se reemplaza entero.
const r = await fetchCrm(`${crm}/api/salud/base`, { method: 'POST', headers: { authorization: `Bearer ${crmToken}`, 'content-type': 'application/json' }, body: JSON.stringify(informe) });
const j = await r.json().catch(() => ({}));
if (r.status !== 200) { console.log(`No se pudo guardar el informe en el Hub (${r.status}).`); process.exit(1); }
console.log(`\nSemáforo: ${j.semaforo ?? '?'} (${(j.alertas ?? []).length} avisos). Riesgo de falla en 7 días: ${j.riesgo ?? '?'} %.`);
// Solo la cantidad de avisos por color: los títulos pueden nombrar personas (el registro es público).
console.log(`Rojos: ${(j.alertas ?? []).filter((a) => a.nivel === 'rojo').length}, amarillos: ${(j.alertas ?? []).filter((a) => a.nivel === 'amarillo').length}.`);
process.exit(0);
