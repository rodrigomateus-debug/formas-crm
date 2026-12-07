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
const porMin = await gql(`query($a:String!,$d:String!,$g:Time!,$l:Time!){viewer{accounts(filter:{accountTag:$a}){d1AnalyticsAdaptiveGroups(limit:2000,filter:{databaseId:$d,datetimeMinute_geq:$g,datetimeMinute_leq:$l},orderBy:[datetimeMinute_ASC]){dimensions{datetimeMinute} sum{readQueries writeQueries rowsRead rowsWritten queryBatchTimeMs}}}}}`, { a: acc, d: dbId, g: desde, l: hasta });
console.log('\n== Por minuto (UTC): lecturas, escrituras, filas leídas, ms de base ==');
for (const r of porMin?.d1AnalyticsAdaptiveGroups ?? []) { const s = r.sum; console.log(r.dimensions.datetimeMinute.slice(11, 16), s.readQueries, s.writeQueries, s.rowsRead, s.rowsWritten, Math.round(s.queryBatchTimeMs)); }
const top = async (g, l, t) => {
  const d = await gql(`query($a:String!,$d:String!,$g:Time!,$l:Time!){viewer{accounts(filter:{accountTag:$a}){d1QueriesAdaptiveGroups(limit:30,filter:{databaseId:$d,datetime_geq:$g,datetime_leq:$l},orderBy:[sum_queryDurationMs_DESC]){count dimensions{query} sum{queryDurationMs rowsRead rowsWritten} avg{queryDurationMs}}}}}`, { a: acc, d: dbId, g, l });
  console.log(`\n== ${t}: total ms | n | ms prom | filas leídas | escritas | consulta ==`);
  for (const r of d?.d1QueriesAdaptiveGroups ?? []) console.log(Math.round(r.sum.queryDurationMs), r.count, Math.round(r.avg.queryDurationMs), r.sum.rowsRead, r.sum.rowsWritten, String(r.dimensions.query).replace(/\s+/g, ' ').slice(0, 260));
};
await top(vdesde, vhasta, `Ventana ${vdesde}–${vhasta}`);
await top(desde, hasta, `Todo ${desde}–${hasta}`);
