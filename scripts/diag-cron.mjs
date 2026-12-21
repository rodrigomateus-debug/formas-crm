// Temporal: corridas programadas del Worker y consultas de D1 a mk_* (solo lectura; cantidades y consultas parametrizadas).
const acc = process.env.CLOUDFLARE_ACCOUNT_ID, tok = process.env.CLOUDFLARE_API_TOKEN;
const H = { authorization: `Bearer ${tok}`, 'content-type': 'application/json' };
const gql = async (query, variables) => {
  const r = await (await fetch('https://api.cloudflare.com/client/v4/graphql', { method: 'POST', headers: H, body: JSON.stringify({ query, variables }) })).json();
  if (r.errors) console.log('ERR', JSON.stringify(r.errors).slice(0, 800));
  return r.data?.viewer?.accounts?.[0];
};
const dbs = await (await fetch(`https://api.cloudflare.com/client/v4/accounts/${acc}/d1/database?name=formas-crm`, { headers: H })).json();
const dbId = dbs.result?.[0]?.uuid;
const g = process.env.DESDE, l = process.env.HASTA;
const inv = await gql(`query($a:String!,$g:Time!,$l:Time!){viewer{accounts(filter:{accountTag:$a}){workersInvocationsAdaptive(limit:2000,filter:{scriptName:"formas-crm",datetime_geq:$g,datetime_leq:$l,},orderBy:[datetimeMinute_ASC]){dimensions{datetimeMinute status scriptVersion usageModel} sum{requests errors subrequests} quantiles{cpuTimeP50 cpuTimeP99 wallTimeP99}}}}}`, { a: acc, g, l });
console.log('== Corridas programadas por minuto: minuto | estado | n | errores | cpu p99 us | wall p99 us | version ==');
for (const r of inv?.workersInvocationsAdaptive ?? []) if (r.dimensions.status !== 'success' || r.quantiles.wallTimeP99 > 20e6) console.log(r.dimensions.datetimeMinute.slice(0, 16), r.dimensions.status, r.sum.requests, r.sum.errors, Math.round(r.quantiles.cpuTimeP99), Math.round(r.quantiles.wallTimeP99), (r.dimensions.scriptVersion || '').slice(0, 8));

const cr = await gql(`query($a:String!,$g:Time!,$l:Time!){viewer{accounts(filter:{accountTag:$a}){workersInvocationsScheduled(limit:200,filter:{scriptName:"formas-crm",datetime_geq:$g,datetime_leq:$l}){datetime cron status cpuTimeUs scheduledDatetime}}}}`, { a: acc, g, l });
console.log('\n== Cron (Past Events): hora | cron | estado | cpu us ==');
for (const r of cr?.workersInvocationsScheduled ?? []) console.log(r.datetime, r.cron, r.status, r.cpuTimeUs);
