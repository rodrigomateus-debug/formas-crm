import { useMeta } from './lib';

// La etiqueta «Beta» de lo que está en prueba (docs/BETA.md). Qué la lleva lo dice una sola lista, src/worker/betaLista.ts, que
// llega en /meta: cuando algo sale de beta, desaparece de todos lados sin tocar las pantallas.
export function Beta({ de }: { de: string }) {
  const { meta } = useMeta();
  if (!meta.beta?.includes(de)) return null;
  return <span className="beta" title="En prueba: todavía puede cambiar o fallar. Si algo no anda, contalo en el buzón de ideas.">Beta</span>;
}
