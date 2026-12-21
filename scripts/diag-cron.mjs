// Temporal: diagnóstico (solo lectura).
const acc = process.env.CLOUDFLARE_ACCOUNT_ID, tok = process.env.CLOUDFLARE_API_TOKEN;
const H = { authorization: `Bearer ${tok}`, 'content-type': 'application/json' };
const gql = async (query, variables) => { const r = await (await fetch('https://api.cloudflare.com/client/v4/graphql', { method: 'POST', headers: H, body: JSON.stringify({ query, variables }) })).json(); if (r.errors) console.log('ERR', JSON.stringify(r.errors).slice(0, 800)); return r.data; };
const t = await gql(`{__type(name:"AccountWorkersInvocationsScheduled"){fields{name}}}`);
console.log('campos', JSON.stringify(t?.__type?.fields?.map((f) => f.name)));
const dbs = await (await fetch(`https://api.cloudflare.com/client/v4/accounts/${acc}/d1/database?name=formas-crm`, { headers: H })).json();
const dbId = dbs.result?.[0]?.uuid;
// Todas las consultas de 13:02:46 a 13:04 y de 16:22:46 a 16:24 (dos corridas de campañas), por minuto.
for (const [g, l] of [['2026-12-21T13:02:40Z', '2026-12-21T13:04:30Z'], ['2026-12-21T16:22:40Z', '2026-12-21T16:24:30Z']]) {
  const d = await gql(`query($a:String!,$d:String!,$g:Time!,$l:Time!){viewer{accounts(filter:{accountTag:$a}){d1QueriesAdaptiveGroups(limit:200,filter:{databaseId:$d,datetime_geq:$g,datetime_leq:$l},orderBy:[datetimeMinute_ASC]){count dimensions{datetimeMinute query error} sum{queryDurationMs rowsRead rowsWritten}}}}}`, { a: acc, d: dbId, g, l });
  console.log(`\n== ${g} ==`);
  for (const r of d?.viewer?.accounts?.[0]?.d1QueriesAdaptiveGroups ?? []) console.log(r.dimensions.datetimeMinute.slice(11, 16), r.count, Math.round(r.sum.queryDurationMs), r.sum.rowsRead, r.dimensions.error || '-', String(r.dimensions.query).replace(/\s+/g, ' ').slice(0, 110));
}
