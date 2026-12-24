// SQL directo a la base de prueba, para lo que las pruebas preparan o miran sin pasar por la API.
//
// Va por el mismo `wrangler dev` que atiende al Hub (su explorador local, /cdn-cgi/local/explorer), no con otro proceso
// `wrangler d1 execute` sobre el mismo archivo. Eso último arrancaba un wrangler entero por consulta (unos 2 segundos) y,
// si el servidor estaba escribiendo justo, se cortaba con «database is locked: SQLITE_BUSY» (docs/BUGS.md). Así hay un solo
// dueño de la base y no puede estar ocupada por otro. Un error de SQL sigue haciendo fallar la prueba: acá no se reintenta nada.
//
// Devuelve lo mismo que imprimía `wrangler d1 execute --json`: un texto con `[{ results: [...], success, meta }]`. Es
// sincrónica, como antes, para no tener que cambiar cada prueba: por eso el pedido lo hace curl.
import { execFileSync } from 'node:child_process';

const EXPLORADOR = 'http://localhost:8787/cdn-cgi/local/explorer/api/d1/database';
const BASE = '00000000-0000-0000-0000-000000000000'; // database_id de wrangler.jsonc

export function enLaBase(sql) {
  const r = JSON.parse(execFileSync('curl', ['-sS', '--max-time', '30', '--noproxy', '*', '-X', 'POST', '-H', 'content-type: application/json', '--data-binary', '@-',
    `${EXPLORADOR}/${BASE}/raw`], { input: JSON.stringify({ sql }), stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 1 << 28 }).toString());
  if (!r.success) throw new Error(`${r.errors?.map((e) => e.message).join('; ')}\n${sql.slice(0, 500)}`);
  return JSON.stringify(r.result.map(({ results, ...x }) => ({
    ...x, results: results.rows.map((f) => Object.fromEntries(results.columns.map((c, i) => [c, f[i]]))),
  })));
}

/** El Hub guarda por un día los estados de la lista de ClickUp. La prueba que simula una lista corta los olvida al empezar y
 *  al terminar: si no, la que corre después en la misma base se queda sin los estados que faltan. */
export const olvidarEstadosClickup = () => enLaBase("DELETE FROM settings WHERE key = 'clickup_estados'");
