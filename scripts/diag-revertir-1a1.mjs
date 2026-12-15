// Temporal, solo lectura: cuenta lo que el 1 a 1 del 15/12/2026 pisó. Imprime solo cantidades (el repo es público).
import { execFileSync } from 'node:child_process';
const T0 = '2026-12-15T14:06:00Z';
const OWN = '93736392, 93736324';
const q = (name, sql) => {
  try {
    const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--remote', '--json', '--command', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 });
    console.log(`\n== ${name}`);
    for (const r of JSON.parse(out)[0].results) console.log(JSON.stringify(r));
  } catch (e) { console.log(`\n== ${name}: ERROR ${String(e.stderr || e.message).slice(0, 300)}`); }
};
q('fuentes de changes desde 01/12', `SELECT source, COUNT(*) n FROM changes WHERE changed_at >= '2026-12-01' GROUP BY source ORDER BY n DESC`);
q('cambios hechos en el Hub (no hubspot) sobre registros de Lucía/Jorgelina, por dueño', `SELECT r.owner_id, COUNT(*) n, COUNT(DISTINCT c.record_id) regs FROM changes c JOIN records r ON r.id = c.record_id
  WHERE c.source != 'hubspot' AND r.owner_id IN (${OWN}) AND r.id < 900000000001 GROUP BY r.owner_id`);
const pis = (filtro) => `WITH u AS (SELECT c.record_id, c.prop, c.new_value, c.changed_at, ROW_NUMBER() OVER (PARTITION BY c.record_id, c.prop ORDER BY c.changed_at DESC, c.id DESC) rn
    FROM changes c JOIN records r ON r.id = c.record_id WHERE c.source != 'hubspot' AND c.prop NOT IN ('association', 'archived') AND r.id < 900000000001 AND ${filtro})
  SELECT u.prop, COUNT(*) n, SUM(u.changed_at < '${T0}') antes FROM u JOIN records r ON r.id = u.record_id
  WHERE u.rn = 1 AND COALESCE(CAST(json_extract(r.props, '$.' || u.prop) AS TEXT), '') != COALESCE(u.new_value, '') GROUP BY u.prop ORDER BY n DESC LIMIT 40`;
q('pisados: último valor puesto en el Hub distinto del actual (registros de Lucía/Jorgelina)', pis(`r.owner_id IN (${OWN})`));
q('pisados en registros de otros dueños, con cambios en el Hub desde 05/12', pis(`(r.owner_id NOT IN (${OWN}) OR r.owner_id IS NULL) AND c.changed_at >= '2026-12-05T06:00:00Z'`));
q('registros tocados hoy por hubspot (updated_at no sirve), etapas reescritas hoy', `SELECT COUNT(DISTINCT record_id) n FROM changes WHERE source = 'hubspot' AND changed_at >= '${T0}'`);
q('archivados por la sincronización hoy', `SELECT r.object_type, COUNT(*) n FROM changes c JOIN records r ON r.id = c.record_id WHERE c.prop = 'archived' AND c.source = 'hubspot' AND c.changed_at >= '${T0}' GROUP BY r.object_type`);
q('actividades archivadas hoy de origen hubspot', `SELECT type, COUNT(*) n FROM activities WHERE archived = 1 AND source = 'hubspot' AND updated_at >= '${T0}' GROUP BY type`);
q('asociaciones agregadas en el Hub (registros de Lucía/Jorgelina) que ya no están', `WITH u AS (SELECT c.record_id, c.new_value, c.changed_at FROM changes c JOIN records r ON r.id = c.record_id
    WHERE c.prop = 'association' AND c.source != 'hubspot' AND c.new_value IS NOT NULL AND r.owner_id IN (${OWN}))
  SELECT COUNT(*) n FROM u WHERE NOT EXISTS (SELECT 1 FROM associations a WHERE a.from_id = u.record_id AND a.to_id = CAST(substr(u.new_value, instr(u.new_value, ':') + 1) AS INTEGER))
    AND NOT EXISTS (SELECT 1 FROM changes d WHERE d.record_id = u.record_id AND d.prop = 'association' AND d.old_value = substr(u.new_value, instr(u.new_value, ':') + 1) AND d.changed_at > u.changed_at AND d.source != 'hubspot')`);
q('tareas de HubSpot de Lucía/Jorgelina por estado', `SELECT owner_id, COALESCE(status, '-') st, COUNT(*) n, SUM(updated_at >= '2026-11-19') tocadas_desde_19_11 FROM activities WHERE type = 'task' AND archived = 0 AND source = 'hubspot' AND owner_id IN (${OWN}) GROUP BY owner_id, st`);
q('tareas nativas del Hub de Lucía/Jorgelina por estado', `SELECT owner_id, COALESCE(status, '-') st, COUNT(*) n FROM activities WHERE type = 'task' AND archived = 0 AND source != 'hubspot' AND owner_id IN (${OWN}) GROUP BY owner_id, st`);
