import { execFileSync } from 'node:child_process';
const run = (sql) => JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--remote', '--json', '--command', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 }))[0].results;
const rows = run(`WITH u AS (SELECT c.record_id, c.prop, c.new_value, c.changed_at, c.source, ROW_NUMBER() OVER (PARTITION BY c.record_id, c.prop ORDER BY c.changed_at DESC, c.id DESC) rn
    FROM changes c JOIN records r ON r.id = c.record_id WHERE c.source NOT IN ('hubspot','revertir') AND c.prop NOT IN ('association','archived','merged','owner_id') AND r.owner_id = 93736392 AND r.id < 900000000001 AND r.archived = 0)
  SELECT u.prop, u.source, u.changed_at, u.new_value v, CAST(json_extract(r.props, '$.' || u.prop) AS TEXT) actual,
   (SELECT MAX(changed_at) FROM changes h WHERE h.record_id = u.record_id AND h.prop = u.prop AND h.source = 'revertir') rev,
   (SELECT MAX(changed_at) FROM changes h WHERE h.record_id = u.record_id AND h.prop = u.prop AND h.source = 'hubspot') hs
  FROM u JOIN records r ON r.id = u.record_id WHERE u.rn = 1 AND COALESCE(CAST(json_extract(r.props, '$.' || u.prop) AS TEXT), '') != COALESCE(u.new_value, '')`);
const out = {};
for (const x of rows) {
  const numEq = x.v != null && x.actual != null && !isNaN(+x.v) && +x.v === +x.actual;
  const k = `${x.prop} | ${x.source} | ${numEq ? 'mismo numero' : x.rev ? 'revertido y despues cambio' : x.hs && x.hs > x.changed_at ? 'hubspot mas nuevo' : 'otro'} | despues_de_revertir=${x.changed_at > '2026-12-15T15:42:00Z'}`;
  out[k] = (out[k] ?? 0) + 1;
}
console.log('== detalle'); for (const [k, n] of Object.entries(out)) console.log(k, n);
