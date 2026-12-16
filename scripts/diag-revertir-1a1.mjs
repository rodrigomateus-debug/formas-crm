import { execFileSync } from 'node:child_process';
const run = (sql) => JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--remote', '--json', '--command', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 }))[0].results;
const q = (n, s) => { try { console.log(`\n== ${n}`); for (const r of run(s)) console.log(JSON.stringify(r)); } catch (e) { console.log('ERROR', String(e.stderr || e.message).slice(0, 300)); } };
const L = 93736392;
q('cambios hechos por Lucía desde 17/11, por campo: cuántos siguen como los dejó', `WITH u AS (SELECT c.record_id, c.prop, c.new_value, ROW_NUMBER() OVER (PARTITION BY c.record_id, c.prop ORDER BY c.changed_at DESC, c.id DESC) rn
  FROM changes c WHERE c.user_id = ${L} AND c.changed_at >= '2026-11-17' AND c.prop NOT IN ('association'))
  SELECT u.prop, COUNT(*) n, SUM(COALESCE(CAST(json_extract(r.props, '$.' || u.prop) AS TEXT), '') = COALESCE(u.new_value, '')) igual,
    SUM(r.archived) archivados, SUM(r.owner_id = ${L}) suyos FROM u JOIN records r ON r.id = u.record_id WHERE u.rn = 1 GROUP BY u.prop ORDER BY n DESC LIMIT 30`);
q('cambios de Lucía por día', `SELECT substr(changed_at, 1, 10) d, source, COUNT(*) n FROM changes WHERE user_id = ${L} AND changed_at >= '2026-11-25' GROUP BY d, source ORDER BY d`);
q('tareas de Lucía por estado y origen', `SELECT source, COALESCE(status, '-') st, COUNT(*) n, SUM(updated_at >= '2026-12-16') hoy, SUM(updated_at >= '2026-12-15T15:42') desde_ayer FROM activities WHERE type = 'task' AND archived = 0 AND owner_id = ${L} GROUP BY source, st`);
q('actividades creadas por Lucía en el Hub (nativas) por tipo', `SELECT type, COUNT(*) n, SUM(archived) archivadas FROM activities WHERE created_by = ${L} GROUP BY type`);
q('registros de Lucía: cuántos tocó la sincronización general (updated_at en la ventana 00:01-00:12)', `SELECT object_type, COUNT(*) n FROM records WHERE owner_id = ${L} AND updated_at BETWEEN '2026-12-16T00:01' AND '2026-12-16T00:13' GROUP BY object_type`);
