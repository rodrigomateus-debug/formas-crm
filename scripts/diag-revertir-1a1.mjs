import { execFileSync } from 'node:child_process';
const run = (sql) => JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--remote', '--json', '--command', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 }))[0].results;
const q = (t, s) => { try { console.log(`\n== ${t}`); for (const r of run(s)) console.log(JSON.stringify(r)); } catch (e) { console.log('ERROR', String(e.stderr || e.message).slice(0, 300)); } };
const M = 494686419, N = 900000000001;
q('Hub: negocios de Mili por etapa (no archivados), HS vs nativos', `SELECT stage_id, SUM(id < ${N}) hs, SUM(id >= ${N}) nativos FROM records WHERE object_type='deal' AND archived=0 AND owner_id=${M} GROUP BY stage_id`);
q('Hub: negocios de Mili archivados (HS ids)', `SELECT COUNT(*) n, SUM(merged_into IS NOT NULL) combinados FROM records WHERE object_type='deal' AND archived=1 AND owner_id=${M} AND id < ${N}`);
q('Hub: cambios hechos en el Hub sobre registros de Mili desde 18/11, por prop y origen', `SELECT r.object_type, c.prop, c.source, COUNT(*) n, COUNT(DISTINCT c.record_id) regs FROM changes c JOIN records r ON r.id=c.record_id
  WHERE r.owner_id=${M} AND c.changed_at >= '2026-11-18' AND c.source NOT IN ('hubspot','revertir') GROUP BY 1,2,3 ORDER BY n DESC LIMIT 40`);
q('Hub: quién hizo esos cambios', `SELECT c.user_id, COUNT(*) n FROM changes c JOIN records r ON r.id=c.record_id WHERE r.owner_id=${M} AND c.changed_at >= '2026-11-18' AND c.source NOT IN ('hubspot','revertir') GROUP BY 1`);
q('Hub: nativos de Mili (creados en el Hub) por tipo', `SELECT object_type, COUNT(*) n FROM records WHERE owner_id=${M} AND id >= ${N} AND archived=0 GROUP BY 1`);
