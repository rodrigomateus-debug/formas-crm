import { execFileSync } from 'node:child_process';
const run = (sql) => JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--remote', '--json', '--command', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 }))[0].results;
const q = (t, s) => { try { console.log(`\n== ${t}`); for (const r of run(s)) console.log(JSON.stringify(r)); } catch (e) { console.log('ERROR', String(e.stderr || e.message).slice(0, 300)); } };
const SEIS = '1191693205,1843606702,1286986496,90890211,224301829,516929443';
const PROT = '93736392,93736324,1455466269,494686419,1';
const N = 900000000001;
q('usuarios', `SELECT id, hs_owner_id, active FROM users WHERE id IN (${SEIS},${PROT})`);
q('registros de las 6 en el Hub (HS / nativos)', `SELECT owner_id, object_type, SUM(id < ${N}) hs, SUM(id >= ${N}) nativos FROM records WHERE archived=0 AND owner_id IN (${SEIS}) GROUP BY 1,2`);
q('cambios del Hub en sus registros desde 15/12 16:00, por dueño/tipo/origen/quién', `SELECT r.owner_id, r.object_type, c.source, CASE WHEN c.user_id IS NULL THEN 'auto' WHEN c.user_id = r.owner_id THEN 'ella' ELSE 'otro' END quien, COUNT(*) n, COUNT(DISTINCT c.record_id) regs, SUM(r.id >= ${N}) en_nativos
  FROM changes c JOIN records r ON r.id = c.record_id WHERE r.owner_id IN (${SEIS}) AND c.changed_at >= '2026-12-15T16:00' AND c.source NOT IN ('hubspot','revertir') GROUP BY 1,2,3,4 ORDER BY 1, n DESC`);
q('cambios en sus registros que un 1 a 1 pisaría (props que trae HubSpot), por campo', `SELECT r.object_type, c.prop, c.source, COUNT(DISTINCT c.record_id) regs FROM changes c JOIN records r ON r.id = c.record_id
  WHERE r.owner_id IN (${SEIS}) AND r.id < ${N} AND c.changed_at >= '2026-12-15T16:00' AND c.source NOT IN ('hubspot','revertir','finnegans','clickup','remitos','pedidos') GROUP BY 1,2,3 ORDER BY regs DESC LIMIT 40`);
q('actividades suyas creadas en el Hub desde 15/12 (no de HubSpot), por tipo y origen', `SELECT owner_id, type, source, COUNT(*) n FROM activities WHERE owner_id IN (${SEIS}) AND source != 'hubspot' AND created_at >= '2026-12-15T16:00' GROUP BY 1,2,3`);
q('tareas de HubSpot suyas tocadas en el Hub después del 1 a 1 (updated_at)', `SELECT owner_id, COUNT(*) n FROM activities WHERE owner_id IN (${SEIS}) AND type='task' AND id < ${N} AND updated_at >= '2026-12-16T00:00' GROUP BY 1`);
q('registros de HubSpot de las 6 asociados a registros de protegidos (compartidos)', `SELECT f.owner_id, t.owner_id prot, f.object_type, t.object_type tt, COUNT(*) n FROM associations a JOIN records f ON f.id = a.from_id JOIN records t ON t.id = a.to_id
  WHERE f.owner_id IN (${SEIS}) AND t.owner_id IN (${PROT}) AND f.archived = 0 AND t.archived = 0 GROUP BY 1,2,3,4 ORDER BY n DESC LIMIT 40`);
q('nativos de las 6 que podrían combinarse con un gemelo de HubSpot (negocios Darwin)', `SELECT owner_id, COUNT(*) n FROM records WHERE owner_id IN (${SEIS}) AND id >= ${N} AND archived=0 AND object_type='deal' AND json_extract(props,'$.link_a_darwin') IS NOT NULL GROUP BY 1`);
