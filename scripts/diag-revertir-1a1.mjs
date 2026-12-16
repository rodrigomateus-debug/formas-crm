import { execFileSync } from 'node:child_process';
const run = (sql) => JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--remote', '--json', '--command', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 }))[0].results;
const q = (t, s) => { try { console.log(`\n== ${t}`); for (const r of run(s)) console.log(JSON.stringify(r)); } catch (e) { console.log('ERROR', String(e.stderr || e.message).slice(0, 300)); } };
const M = 494686419, N = 900000000001;
q('Hub: negocios de Mili por embudo y etapa', `SELECT json_extract(props,'$.pipeline') pipe, stage_id, COUNT(*) n, SUM(id >= ${N}) nativos FROM records WHERE object_type='deal' AND archived=0 AND owner_id=${M} GROUP BY 1,2 ORDER BY 1,2`);
