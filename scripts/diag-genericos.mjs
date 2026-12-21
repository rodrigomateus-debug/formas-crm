// Diagnóstico temporal: las fichas de los SKU genéricos (códigos y nombres de catálogo, sin clientes).
import { execFileSync } from 'node:child_process';
const r = JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--remote', '--json', '--command',
  "SELECT code, name FROM products WHERE instr(UPPER(code), '_GE_') > 0 OR substr(UPPER(TRIM(code)), -3) = '_GE' ORDER BY code"], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))[0].results;
for (const x of r) console.log('FICHA', x.code, '|', x.name);
