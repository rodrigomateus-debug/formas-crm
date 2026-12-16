import { execFileSync } from 'node:child_process';
const run = (sql) => JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--remote', '--json', '--command', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 }))[0].results;
const q = (n, s) => { try { console.log(`\n== ${n}`); for (const r of run(s)) console.log(JSON.stringify(r)); } catch (e) { console.log('ERROR', String(e.stderr || e.message).slice(0, 300)); } };
const L = 93736392;
q('negocios abiertos de Lucía: con un nativo combinado adentro y etapa del nativo', `SELECT COALESCE(sn.is_closed, -1) nativo_cerrado, sn.is_won nativo_ganado, COUNT(DISTINCT r.id) n, MIN(n.updated_at) combinado_desde, MAX(n.updated_at) combinado_hasta
  FROM records r JOIN stages s ON s.id = r.stage_id JOIN records n ON n.merged_into = r.id AND n.id >= 900000000001 LEFT JOIN stages sn ON sn.id = n.stage_id
  WHERE r.owner_id = ${L} AND r.object_type = 'deal' AND r.archived = 0 AND s.is_closed = 0 GROUP BY 1, 2`);
q('negocios abiertos de Lucía sin nativo combinado: creados antes/después del 18/11 y si estaban en el Hub antes del 15/12', `SELECT r.created_at >= '2026-11-18' nuevo_en_hs, EXISTS (SELECT 1 FROM records n WHERE n.merged_into = r.id) con_comb,
  EXISTS (SELECT 1 FROM changes c WHERE c.record_id = r.id AND c.changed_at < '2026-12-15T14:06') con_historia_previa, COUNT(*) n
  FROM records r JOIN stages s ON s.id = r.stage_id WHERE r.owner_id = ${L} AND r.object_type = 'deal' AND r.archived = 0 AND s.is_closed = 0 GROUP BY 1, 2, 3`);
q('combinados de hoy y ayer por dueño del que quedó, solo negocios, nativo cerrado y ganador abierto', `SELECT r.owner_id, COUNT(*) n FROM records r JOIN stages s ON s.id = r.stage_id JOIN records n ON n.merged_into = r.id AND n.id >= 900000000001 JOIN stages sn ON sn.id = n.stage_id
  WHERE r.object_type = 'deal' AND r.archived = 0 AND s.is_closed = 0 AND sn.is_closed = 1 AND n.updated_at >= '2026-12-15' GROUP BY r.owner_id`);
