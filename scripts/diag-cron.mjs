// Temporal: diagnóstico (solo lectura): duración de las corridas programadas (salud_corridas), sin datos de clientes.
const acc = process.env.CLOUDFLARE_ACCOUNT_ID, tok = process.env.CLOUDFLARE_API_TOKEN;
const H = { authorization: `Bearer ${tok}`, 'content-type': 'application/json' };
const dbs = await (await fetch(`https://api.cloudflare.com/client/v4/accounts/${acc}/d1/database?name=formas-crm`, { headers: H })).json();
const dbId = dbs.result?.[0]?.uuid;
const q = async (sql) => { const r = await (await fetch(`https://api.cloudflare.com/client/v4/accounts/${acc}/d1/database/${dbId}/query`, { method: 'POST', headers: H, body: JSON.stringify({ sql }) })).json(); if (!r.success) console.log('ERR', JSON.stringify(r.errors).slice(0, 400)); return r.result?.[0]?.results ?? []; };
console.log('== Corridas por cron y hora (UTC) desde el 20/12 12:00: hora | cron | n | ms max | ms prom ==');
for (const r of await q(`SELECT substr(inicio,1,13) AS h, cron, COUNT(*) n, MAX(ms) mx, CAST(AVG(ms) AS INT) pr FROM salud_corridas WHERE inicio >= '2026-12-20T12:00' GROUP BY h, cron ORDER BY h, cron`)) console.log(r.h, r.cron, r.n, r.mx, r.pr);
console.log('\n== Últimas corridas de 2-59/5 ==');
for (const r of await q(`SELECT inicio, ms, pasos FROM salud_corridas WHERE cron = '2-59/5 * * * *' ORDER BY inicio DESC LIMIT 15`)) console.log(r.inicio, r.ms, r.pasos);
console.log('\n== Corridas de más de 25 s (7 días) por cron ==');
for (const r of await q(`SELECT cron, COUNT(*) n, MAX(ms) mx FROM salud_corridas WHERE ms > 25000 GROUP BY cron`)) console.log(r.cron, r.n, r.mx);
