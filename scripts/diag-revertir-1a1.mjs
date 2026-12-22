import { execFileSync } from 'node:child_process';
const run = (sql) => JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--remote', '--json', '--command', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 }))[0].results;
const q = (t, s) => { try { console.log(`\n== ${t}`); for (const r of run(s)) console.log(JSON.stringify(r)); } catch (e) { console.log('ERROR', String(e.stderr || e.message).slice(0, 300)); } };
const LISTA = '[1,93736324,93736392,494686419,1455466269,1191693205,1843606702,1286986496,90890211,224301829,516929443]';
q('usuarios de la lista', `SELECT COUNT(*) n FROM users WHERE id IN (SELECT value FROM json_each('${LISTA}'))`);
q('guardar lista solo Hub', `UPDATE settings SET value = '${LISTA}' WHERE key = 'hubspot_solo_hub' AND (SELECT COUNT(*) FROM users WHERE id IN (SELECT value FROM json_each('${LISTA}'))) = 11`);
q('lista solo Hub', `SELECT value FROM settings WHERE key = 'hubspot_solo_hub'`);
