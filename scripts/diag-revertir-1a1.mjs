import { execFileSync } from 'node:child_process';
const run = (sql) => JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--remote', '--json', '--command', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 }))[0].results;
const q = (t, s) => { try { console.log(`\n== ${t}`); for (const r of run(s)) console.log(JSON.stringify(r)); } catch (e) { console.log('ERROR', String(e.stderr || e.message).slice(0, 300)); } };
const M = 494686419, N = 900000000001;
q('Cambios hechos por Mili en el Hub, por tipo y campo', `SELECT r.object_type, c.prop, c.source, COUNT(*) n, COUNT(DISTINCT c.record_id) regs, SUM(r.id < ${N}) en_hs, MIN(c.changed_at) desde, MAX(c.changed_at) hasta FROM changes c JOIN records r ON r.id=c.record_id
  WHERE c.user_id=${M} AND c.source NOT IN ('hubspot','revertir') GROUP BY 1,2,3 ORDER BY n DESC`);
q('Último cambio de HubSpot traído para Mili (negocios)', `SELECT MAX(updated_at) m FROM records WHERE owner_id=${M} AND object_type='deal' AND id < ${N}`);
