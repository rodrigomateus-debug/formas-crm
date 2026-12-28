// ¿Este árbol de código exacto ya pasó la suite entera? Lo usa «Probar y publicar» (.github/workflows/deploy.yml) para no
// correr dos veces lo mismo: una en el PR y otra en main después de mergear.
//
// Git le pone a cada foto completa del código un número propio (el «árbol»): si cambia una letra de cualquier archivo, cambia
// el número. El PR se prueba ya combinado con main; si main no se movió en el medio, al mergear queda el mismo árbol. Cuando la
// suite termina bien, la corrida deja una marca (un artifact) con el número del árbol. Main busca esa marca y vale solo si:
//   - es de una rama de este repositorio (el repo es público: un fork puede correr su propio workflow y dejar marcas falsas);
//   - la dejó «Probar y publicar», y esa corrida terminó entera en verde;
//   - no venció (las marcas duran 3 días).
// Ante cualquier duda (no hay marca, GitHub no contesta) la respuesta es no, y main corre la suite entera, como siempre.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const nombreMarca = (arbol) => `suite-verde-${arbol}`;

/** ¿La marca sirve para candidatear? Lo que se sabe sin pedir la corrida. */
export const marcaPropia = (a, arbol) => a?.name === nombreMarca(arbol) && a.expired === false && !!a.workflow_run?.id
  && !!a.workflow_run.repository_id && a.workflow_run.head_repository_id === a.workflow_run.repository_id;

/** ¿La corrida que la dejó es «Probar y publicar» de este repo, terminada en verde? */
export const corridaBuena = (r, repo) => r?.status === 'completed' && r.conclusion === 'success'
  && String(r.path ?? '').split('@')[0] === '.github/workflows/deploy.yml'
  && r.repository?.full_name === repo && r.head_repository?.full_name === repo;

/** La corrida que ya probó este árbol, o null. `api(ruta)` devuelve el JSON de GitHub. */
export async function buscarProbado(arbol, repo, api) {
  const { artifacts = [] } = await api(`repos/${repo}/actions/artifacts?name=${nombreMarca(arbol)}&per_page=30`);
  for (const a of artifacts.filter((x) => marcaPropia(x, arbol))) {
    const r = await api(`repos/${repo}/actions/runs/${a.workflow_run.id}`);
    if (corridaBuena(r, repo)) return r;
  }
  return null;
}

async function main() {
  const repo = process.env.GITHUB_REPOSITORY;
  const arbol = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { encoding: 'utf8' }).trim();
  const api = async (ruta) => {
    const r = await fetch(`https://api.github.com/${ruta}`, { signal: AbortSignal.timeout(20_000),
      headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${process.env.GH_TOKEN}` } });
    if (!r.ok) throw new Error(`GitHub contestó ${r.status}`);
    return r.json();
  };
  let r = null;
  try { r = await buscarProbado(arbol, repo, api); } catch (e) { console.log(`No se pudo averiguar (${e.message}).`); }
  const texto = r ? `El árbol ${arbol} ya pasó la suite entera en ${r.html_url}: no se repite.` : `El árbol ${arbol} todavía no pasó la suite: se corre entera.`;
  console.log(texto);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `probado=${r ? 'si' : 'no'}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${texto}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
