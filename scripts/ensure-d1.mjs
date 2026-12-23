// Usado por el workflow de publicación: si la base D1 de la configuración no existe la crea, y escribe su id en esa
// configuración (solo en la copia de CI). Así la primera publicación no necesita pasos a mano.
// Sin argumento, wrangler.jsonc («formas-crm»); para otra empresa, la suya: node scripts/ensure-d1.mjs wrangler.soutex.jsonc
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const ARCHIVO = process.argv[2] || 'wrangler.jsonc';
const texto = readFileSync(ARCHIVO, 'utf8');
const NOMBRE = /"database_name": "([^"]+)"/.exec(texto)?.[1];
if (!NOMBRE) throw new Error(`${ARCHIVO} no tiene "database_name".`);
const wrangler = (...a) => execFileSync('npx', ['wrangler', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
const buscar = () => JSON.parse(wrangler('d1', 'list', '--json')).find((d) => d.name === NOMBRE);
let db = buscar();
if (!db) {
  console.log(`Creando la base D1 ${NOMBRE}…`);
  wrangler('d1', 'create', NOMBRE);
  db = buscar();
}
const id = db.uuid ?? db.database_id ?? db.id;
writeFileSync(ARCHIVO, texto.replace(/"database_id": "[^"]*"/, `"database_id": "${id}"`));
console.log(`Base D1 ${NOMBRE}: ${id}`);
