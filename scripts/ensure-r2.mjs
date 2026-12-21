// Usado por el workflow de publicación: si el bucket de R2 de Documentos (src/worker/documentos.ts) no existe, lo crea.
// Con un nombre de argumento, el de ese bucket (el respaldo diario usa «formas-hub-respaldos», respaldo.yml).
// Necesita R2 activado en la cuenta de Cloudflare y el permiso «Workers R2 Storage → Edit» en el token (docs/DOCUMENTOS.md).
import { execFileSync } from 'node:child_process';

const BUCKET = process.argv[2] || 'formas-hub-documentos';
const wrangler = (...a) => execFileSync('npx', ['wrangler', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
try {
  wrangler('r2', 'bucket', 'create', BUCKET);
  console.log(`Bucket R2 ${BUCKET}: creado.`);
} catch (e) {
  const err = `${e.stdout ?? ''}${e.stderr ?? ''}${e.message ?? ''}`;
  if (/already exists|10004/i.test(err)) {
    console.log(`Bucket R2 ${BUCKET}: ya existe.`);
  } else {
    console.error(`No se pudo crear el bucket R2 ${BUCKET}: ${err.trim()}`);
    console.error('Revisar que R2 esté activado en Cloudflare (R2 → Overview) y que el token del repo tenga «Workers R2 Storage → Edit».');
    process.exit(1);
  }
}
