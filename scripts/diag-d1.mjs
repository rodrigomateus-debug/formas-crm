// Temporal: métricas de D1 por la API GraphQL de Cloudflare (solo lectura; imprime cantidades y consultas parametrizadas).
const acc = process.env.CLOUDFLARE_ACCOUNT_ID, tok = process.env.CLOUDFLARE_API_TOKEN;
const H = { authorization: `Bearer ${tok}`, 'content-type': 'application/json' };
const dbs = await (await fetch(`https://api.cloudflare.com/client/v4/accounts/${acc}/d1/database?name=formas-crm`, { headers: H })).json();
const dbId = dbs.result?.[0]?.uuid;
console.log('db', !!dbId);
const gql = async (query, variables) => {
  const r = await (await fetch('https://api.cloudflare.com/client/v4/graphql', { method: 'POST', headers: H, body: JSON.stringify({ query, variables }) })).json();
  if (r.errors) console.log('ERR', JSON.stringify(r.errors).slice(0, 600));
  return r.data?.viewer?.accounts?.[0];
};
const desde = process.env.DESDE, hasta = process.env.HASTA, vdesde = process.env.VDESDE, vhasta = process.env.VHASTA;
const porMin = await gql(`query($a:String!,$d:String!,$g:Time!,$l:Time!){viewer{accounts(filter:{accountTag:$a}){d1AnalyticsAdaptiveGroups(limit:10000,filter:{databaseId:$d,datetimeMinute_geq:$g,datetimeMinute_leq:$l},orderBy:[datetimeMinute_ASC]){dimensions{datetimeMinute} sum{readQueries writeQueries rowsRead rowsWritten queryBatchResponseBytes}}}}}`, { a: acc, d: dbId, g: desde, l: hasta });
console.log('\n== Por minuto (UTC): lecturas, escrituras, filas leídas, ms de base ==');
const rows = porMin?.d1AnalyticsAdaptiveGroups ?? []; console.log('minutos', rows.length);
for (const r of rows) { const s = r.sum; if (s.rowsRead > 4e6) console.log('PESADO', r.dimensions.datetimeMinute.slice(0, 16), s.readQueries, s.writeQueries, s.rowsRead, s.rowsWritten); }
// Huecos de 2+ minutos sin ninguna consulta (la base no atendió) en horario de trabajo (12 a 23 UTC).
for (let i = 1; i < rows.length; i++) { const a = Date.parse(rows[i-1].dimensions.datetimeMinute), b = Date.parse(rows[i].dimensions.datetimeMinute); const h = new Date(a).getUTCHours(); if (b - a >= 180000 && h >= 12 && h <= 22) console.log('HUECO', rows[i-1].dimensions.datetimeMinute.slice(0,16), (b-a)/60000 - 1, 'min'); }
const top = async (g, l, t) => {
  const d = await gql(`query($a:String!,$d:String!,$g:Time!,$l:Time!){viewer{accounts(filter:{accountTag:$a}){d1QueriesAdaptiveGroups(limit:30,filter:{databaseId:$d,datetime_geq:$g,datetime_leq:$l},orderBy:[sum_queryDurationMs_DESC]){count dimensions{query} sum{queryDurationMs rowsRead rowsWritten} avg{queryDurationMs}}}}}`, { a: acc, d: dbId, g, l });
  console.log(`\n== ${t}: total ms | n | ms prom | filas leídas | escritas | consulta ==`);
  for (const r of d?.d1QueriesAdaptiveGroups ?? []) console.log(Math.round(r.sum.queryDurationMs), r.count, Math.round(r.avg.queryDurationMs), r.sum.rowsRead, r.sum.rowsWritten, String(r.dimensions.query).replace(/\s+/g, ' ').slice(0, 260));
};
// await top(vdesde, vhasta, `Ventana ${vdesde}–${vhasta}`);

// Por minuto, las consultas más pesadas de la ventana.
const pm = await gql(`query($a:String!,$d:String!,$g:Time!,$l:Time!){viewer{accounts(filter:{accountTag:$a}){d1QueriesAdaptiveGroups(limit:40,filter:{databaseId:$d,datetime_geq:$g,datetime_leq:$l},orderBy:[sum_queryDurationMs_DESC]){count dimensions{datetimeMinute query} sum{queryDurationMs rowsRead}}}}}`, { a: acc, d: dbId, g: vdesde, l: vhasta });
console.log('\n== Minuto y consulta más pesados de la ventana ==');
for (const r of pm?.d1QueriesAdaptiveGroups ?? []) console.log(r.dimensions.datetimeMinute.slice(11, 16), r.count, Math.round(r.sum.queryDurationMs), r.sum.rowsRead, String(r.dimensions.query).replace(/\s+/g, ' ').slice(0, 120));
// Errores del Worker (sobrecarga de D1) en la ventana, por los registros de Workers (solo hora, ruta y si es sobrecarga).
const tl = await (await fetch(`https://api.cloudflare.com/client/v4/accounts/${acc}/workers/observability/telemetry/query`, { method: 'POST', headers: H, body: JSON.stringify({
  queryId: 'diag-d1', view: 'events', limit: 100, timeframe: { from: Date.parse(vdesde), to: Date.parse(vhasta) },
  parameters: { datasets: ['cloudflare-workers'], filters: [{ key: '$workers.scriptName', operation: 'eq', type: 'string', value: 'formas-crm' }, { key: '$metadata.message', operation: 'includes', type: 'string', value: 'overloaded' }] },
}) })).json();
console.log('\n== Registros con «overloaded» ==', tl.success, JSON.stringify(tl.errors ?? []).slice(0, 300));
for (const e of tl.result?.events?.events ?? []) console.log(new Date(e.timestamp).toISOString().slice(11, 19), e.$workers?.event?.request?.path ?? e.$workers?.event?.request?.url?.replace(/^https?:\/\/[^/]+/, '').slice(0, 60) ?? e.$workers?.eventType ?? '', e.$workers?.event?.cron ?? '');
await top(desde, hasta, `Todo ${desde}–${hasta}`);
