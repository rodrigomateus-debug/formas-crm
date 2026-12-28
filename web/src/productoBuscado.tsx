import type { ReactNode } from 'react';
import type { CrmRecord } from './lib';

// Pedidos: al buscar un producto, por qué apareció cada pedido (src/worker/pedidosProducto.ts manda en `coincide` qué producto fue).
// Con los productos a la vista se resalta el nombre ahí mismo; si no se ven (colapsados, o coincidió el SKU o la
// descripción), un renglón lo dice.

const plano = (s: string) => [...s].map((l) => l.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() || l);
const palabrasDe = (r: CrmRecord) => r.coincide?.palabras ?? [];
const tieneTodas = (texto: string, palabras: string[]) => { const t = plano(texto).join(''); return palabras.length > 0 && palabras.every((p) => t.includes(p)); };

/** El texto con lo buscado resaltado, si están todas las palabras. */
export function Resaltado({ texto, r }: { texto: string; r: CrmRecord }) {
  const palabras = palabrasDe(r);
  const letras = [...texto];
  const t = plano(texto);
  if (!tieneTodas(texto, palabras) || t.some((l) => l.length !== 1)) return <>{texto}</>;
  const junto = t.join('');
  const on = letras.map(() => false);
  for (const p of palabras) for (let i = junto.indexOf(p); i >= 0; i = junto.indexOf(p, i + p.length)) on.fill(true, i, i + p.length);
  const out: ReactNode[] = [];
  for (let i = 0; i < letras.length;) {
    let j = i;
    while (j < letras.length && on[j] === on[i]) j++;
    const s = letras.slice(i, j).join('');
    out.push(on[i] ? <mark key={i} className="busca-marca">{s}</mark> : s);
    i = j;
  }
  return <>{out}</>;
}

/** «Lleva Mochila urbana y 1 más». `aLaVista`: los nombres de productos que ya se ven; si alguno coincide, no hace falta. */
export function LlevaProducto({ r, aLaVista = [] }: { r: CrmRecord; aLaVista?: string[] }) {
  const ps = r.coincide?.productos ?? [];
  if (!ps.length || aLaVista.some((n) => tieneTodas(n, palabrasDe(r)))) return null;
  const [p] = ps;
  const todos = ps.map((x) => (x.detalle ? `${x.nombre} (${x.detalle})` : x.nombre)).join('\n');
  return (
    <div className="busca-lleva" title={todos}>
      <span className="ellipsis">Lleva <Resaltado texto={p.nombre} r={r} />{p.detalle && <> · {tieneTodas(p.detalle, palabrasDe(r)) ? <Resaltado texto={p.detalle} r={r} /> : p.detalle}</>}</span>
      {ps.length > 1 && <span className="busca-mas">y {ps.length - 1} más</span>}
    </div>
  );
}
