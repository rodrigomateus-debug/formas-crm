import { execFileSync } from 'node:child_process';
const run = (sql) => JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--remote', '--json', '--command', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 }))[0].results;
const q = (t, s) => { try { console.log(`\n== ${t}`); for (const r of run(s)) console.log(JSON.stringify(r)); } catch (e) { console.log('ERROR', String(e.stderr || e.message).slice(0, 300)); } };
const ids = '60019237008,69142283176,58247481015,67728429695,69884575360,67929807901,65204471736,65204419440,66502751565,69404184750,68960782371,68392457803,69788556042,69882458390,69766412932,69788364611,69565753725,68036209972,69406622887';
q('negocios de Mili tocados en HubSpot después del 1 a 1', `SELECT id, stage_id, amount, substr(json_extract(props,'$.closedate'),1,10) cierre, owner_id, archived, updated_at FROM records WHERE id IN (${ids})`);
q('cambios en el Hub de esos negocios después del 1 a 1', `SELECT record_id, prop, source, changed_at FROM changes WHERE record_id IN (${ids}) AND changed_at >= '2026-12-16T17:50' ORDER BY changed_at`);
q('Mili en el Hub después del 1 a 1: cambios por tipo', `SELECT r.object_type, c.prop, COUNT(*) n FROM changes c JOIN records r ON r.id=c.record_id WHERE c.user_id=494686419 AND c.changed_at >= '2026-12-16T18:16' GROUP BY 1,2`);
