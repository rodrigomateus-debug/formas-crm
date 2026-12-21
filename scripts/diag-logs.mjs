// Temporal: lee los logs de Workers (telemetry) y muestra solo cantidades y nombres de campos.
// El repo es público: no se imprime ningún mensaje ni dato de clientes.
const acc = process.env.CLOUDFLARE_ACCOUNT_ID, tok = process.env.CLOUDFLARE_API_TOKEN;
const desde = Date.parse(process.env.DESDE), hasta = Date.parse(process.env.HASTA || new Date().toISOString());
const url = `https://api.cloudflare.com/client/v4/accounts/${acc}/workers/observability/telemetry/query`;
async function q(body) {
  const r = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.success) { console.log('HTTP', r.status, JSON.stringify(j.errors ?? j).slice(0, 300)); return null; }
  return j.result;
}
const base = { queryId: 'diag', timeframe: { from: desde, to: hasta }, parameters: { datasets: ['cloudflare-workers'] } };
const res = await q({ ...base, view: 'events', limit: 2000, parameters: { ...base.parameters, filters: [{ key: '$workers.eventType', operation: 'eq', type: 'string', value: 'scheduled' }] } });
if (!res) process.exit(0);
const ev = res.events?.events ?? [];
console.log('eventos', ev.length, 'claves resultado', Object.keys(res));
const claves = new Set(); const plano = (o, p = '') => { for (const [k, v] of Object.entries(o ?? {})) { if (v && typeof v === 'object' && !Array.isArray(v)) plano(v, p + k + '.'); else claves.add(p + k); } };
ev.slice(0, 20).forEach(e => plano(e));
console.log('campos:', [...claves].filter(k => !/message|body|email|text/i.test(k)).join(', '));
const cnt = {};
for (const e of ev) {
  const w = e.$workers ?? {}; const m = e.$metadata ?? {};
  const k = [w.event?.cron ?? '-', w.outcome ?? m.outcome ?? '-', m.error ? 'conError' : '', w.wallTimeMs > 25000 ? 'wall>25s' : ''].join(' ');
  cnt[k] = (cnt[k] ?? 0) + 1;
}
console.log(cnt);
// Invocaciones que no terminaron bien: hora, cron, outcome, tiempos, nombre de la excepción (sin mensaje).
for (const e of ev) {
  const w = e.$workers ?? {}; const m = e.$metadata ?? {};
  if ((w.outcome && w.outcome !== 'ok') || m.error || w.wallTimeMs > 25000)
    console.log(new Date(e.timestamp ?? m.startTime ?? 0).toISOString(), w.event?.cron, w.outcome, 'wall', w.wallTimeMs, 'cpu', w.cpuTimeMs, 'tipo', m.type, 'err', String(m.error ?? '').slice(0, 60).replace(/[\w.+-]+@[\w.-]+/g, '<mail>'));
}

const ts = ev.map(e => e.timestamp).filter(Boolean).sort((a,b)=>a-b);
console.log('rango', new Date(ts[0]).toISOString(), new Date(ts.at(-1)).toISOString());
const msgs = {};
for (const e of ev) { const er = String(e.$metadata?.error ?? ''); if (/D1_ERROR/.test(er)) { const k = er.replace(/^.*?(D1_ERROR)/, '$1').replace(/[\w.+-]+@[\w.-]+/g,'<mail>').slice(0, 220); msgs[k] = (msgs[k] ?? 0) + 1; } }
console.log(msgs);
const porHora = {};
for (const e of ev) if (/D1_ERROR/.test(String(e.$metadata?.error ?? ''))) { const h = new Date(e.timestamp).toISOString().slice(0, 15) + '0'; porHora[h] = (porHora[h] ?? 0) + 1; }
console.log(porHora);
