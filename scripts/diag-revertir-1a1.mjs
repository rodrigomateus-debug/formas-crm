import { execFileSync } from 'node:child_process';
const run = (sql) => JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--remote', '--json', '--command', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 }))[0].results;
const q = (t, s) => { try { console.log(`\n== ${t}`); for (const r of run(s)) console.log(JSON.stringify(r)); } catch (e) { console.log('ERROR', String(e.stderr || e.message).slice(0, 300)); } };
q('negocios abiertos que absorbieron un nativo cerrado (15-16/12), por dueño', `SELECT w.owner_id, sn.is_won ganado, COUNT(DISTINCT w.id) cant FROM records w JOIN stages s ON s.id = w.stage_id
  JOIN records x ON x.merged_into = w.id AND x.id >= 900000000001 JOIN stages sn ON sn.id = x.stage_id
  WHERE w.object_type = 'deal' AND w.archived = 0 AND s.is_closed = 0 AND sn.is_closed = 1 AND x.updated_at >= '2026-12-15' GROUP BY w.owner_id, sn.is_won`);
q('negocios con nativo combinado 15-16/12 con etapa distinta (cualquier estado), por dueño', `SELECT w.owner_id, COUNT(DISTINCT w.id) cant FROM records w JOIN records x ON x.merged_into = w.id AND x.id >= 900000000001
  WHERE w.object_type = 'deal' AND w.archived = 0 AND x.updated_at >= '2026-12-15' AND COALESCE(x.stage_id, '') != COALESCE(w.stage_id, '') GROUP BY w.owner_id`);
