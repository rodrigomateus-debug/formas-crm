// Prepara de una vez la base local para las pruebas de CI: las mismas migraciones, en el mismo orden y con el mismo registro
// (`d1_migrations`) que `npm run db:local`, pero en un solo arranque de wrangler en vez de uno por migración (unos 10 s en vez
// de 90 con 226 migraciones). Al final corre `wrangler d1 migrations apply --local`, que tiene que contestar que no falta
// ninguna. En producción se aplican siempre de a una con wrangler (deploy.yml). Solo para una base local vacía.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

if (existsSync('.wrangler/state/v3/d1')) {
  console.error('Ya hay una base local: usá `npm run db:local`, que aplica solo las que faltan.');
  process.exit(1);
}
const DIR = new URL('../migrations/', import.meta.url).pathname;
const migraciones = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
const sql = [
  'CREATE TABLE IF NOT EXISTS "d1_migrations"(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL);',
  ...migraciones.map((f) => `${readFileSync(DIR + f, 'utf8')}\n;INSERT INTO "d1_migrations" (name) VALUES ('${f}');`),
].join('\n');
const carpeta = mkdtempSync(join(tmpdir(), 'base-de-prueba-'));
const wrangler = (...a) => execFileSync('npx', ['wrangler', 'd1', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1 << 28 });
try {
  const archivo = join(carpeta, 'migraciones.sql');
  writeFileSync(archivo, sql);
  wrangler('execute', 'formas-crm', '--local', '--file', archivo);
  const falta = wrangler('migrations', 'apply', 'formas-crm', '--local');
  if (!/No migrations to apply/.test(falta)) throw new Error(`Quedaron migraciones sin aplicar:\n${falta}`);
  console.log(`Base de prueba lista: ${migraciones.length} migraciones.`);
} finally { rmSync(carpeta, { recursive: true, force: true }); }
