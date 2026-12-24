// La suite repartida en partes que corren a la vez en GitHub Actions (.github/workflows/deploy.yml), cada una en su máquina,
// con su base y su servidor. Entre todas corren todos los archivos de test/, cada uno una sola vez
// (test/pruebas-por-partes.test.mjs). En la máquina de cada uno, `npm test` sigue corriendo todo junto.
//
//   node scripts/pruebas-por-partes.mjs 2 6     corre la parte 2 de 6
//   node scripts/pruebas-por-partes.mjs 2 6 --ver   solo dice qué archivos le tocan
//
// Para que las partes terminen casi juntas se reparte por lo que tarda cada archivo (scripts/pruebas-tiempos.json, segundos
// medidos en CI). No hace falta tocarlo al sumar una prueba: la que no está cuenta como una común. Si un día una parte tarda
// mucho más que las otras, se vuelve a medir.
import { readdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const RAIZ = new URL('../', import.meta.url);
export const archivosDePrueba = () => readdirSync(new URL('test/', RAIZ)).filter((f) => f.endsWith('.test.mjs')).sort();
const TIEMPOS = JSON.parse(readFileSync(new URL('scripts/pruebas-tiempos.json', RAIZ), 'utf8'));
const COMUN = 6;

/** Los archivos de cada parte: los más largos primero, siempre a la parte que viene más liviana. */
export function repartir(archivos, partes, tiempos = TIEMPOS) {
  const seg = (f) => tiempos[f] ?? COMUN;
  const grupos = Array.from({ length: partes }, () => ({ total: 0, archivos: [] }));
  for (const f of [...archivos].sort((a, b) => seg(b) - seg(a) || (a < b ? -1 : 1))) {
    const g = grupos.reduce((m, x) => (x.total < m.total ? x : m));
    g.archivos.push(f);
    g.total += seg(f) + 0.3; // lo que tarda node en arrancar cada archivo
  }
  return grupos.map((g) => g.archivos.sort());
}

function main() {
  const [parte, partes] = process.argv.slice(2, 4).map(Number);
  if (!Number.isInteger(parte) || !Number.isInteger(partes) || parte < 1 || parte > partes) {
    console.error('Uso: node scripts/pruebas-por-partes.mjs <parte> <partes> [--ver]');
    return 2;
  }
  const mios = repartir(archivosDePrueba(), partes)[parte - 1];
  console.log(`Parte ${parte} de ${partes}: ${mios.length} archivos\n${mios.join('\n')}`);
  if (!mios.length) return 1; // sin archivos, `node --test` correría lo que encuentre: que se note
  if (process.argv.includes('--ver')) return 0;
  const r = spawnSync(process.execPath, ['--test', '--test-concurrency=1', ...mios.map((f) => `test/${f}`)], { cwd: RAIZ, stdio: 'inherit' });
  return r.status ?? 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main());
