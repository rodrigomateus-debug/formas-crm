import { execFileSync } from 'node:child_process';
const run = (sql) => JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--remote', '--json', '--command', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 }))[0].results;
const q = (n, s) => { try { console.log(`\n== ${n}`); for (const r of run(s)) console.log(JSON.stringify(r)); } catch (e) { console.log('ERROR', String(e.stderr || e.message).slice(0, 300)); } };
const L = 93736392;
q('borrados en el Hub (archived true, no hubspot) que hoy están vivos, por dueño y tipo', `WITH u AS (SELECT c.record_id, c.new_value, c.source, c.user_id, c.changed_at, ROW_NUMBER() OVER (PARTITION BY c.record_id ORDER BY c.changed_at DESC, c.id DESC) rn
  FROM changes c WHERE c.prop = 'archived' AND c.source NOT IN ('hubspot', 'revertir'))
  SELECT r.owner_id, r.object_type, u.source, COUNT(*) n, MIN(u.changed_at) desde, MAX(u.changed_at) hasta FROM u JOIN records r ON r.id = u.record_id
  WHERE u.rn = 1 AND u.new_value = 'true' AND r.archived = 0 AND r.merged_into IS NULL GROUP BY r.owner_id, r.object_type, u.source ORDER BY n DESC LIMIT 30`);
q('negocios de Lucía por estado de etapa', `SELECT s.is_closed, s.is_won, COUNT(*) n, SUM(r.created_at >= '2026-11-18') creados_desde_18_11, SUM(EXISTS (SELECT 1 FROM changes c WHERE c.record_id = r.id AND c.source NOT IN ('hubspot','revertir'))) tocados_en_hub
  FROM records r LEFT JOIN stages s ON s.id = r.stage_id WHERE r.owner_id = ${L} AND r.object_type = 'deal' AND r.archived = 0 GROUP BY s.is_closed, s.is_won`);
q('columnas de stages', `SELECT name FROM pragma_table_info('stages')`);
