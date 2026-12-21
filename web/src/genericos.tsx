import type { CSSProperties } from 'react';

// Artículos genéricos de Finnegans (src/worker/genericos.ts, Rodrigo 21/12/2026): el tipo corto con su color
// («Producción simple», «Desarrollo», «Importación»; la regla y los colores están en el worker, así el conector dice lo mismo).
export interface TipoGenerico { sku: string | null; tipo: string; color: string }

export function ChipGenerico({ g, sinDetalle }: { g?: TipoGenerico | null; sinDetalle?: boolean }) {
  if (!g) return null;
  const t = sinDetalle
    ? `Genérico de Finnegans${g.sku ? ` (${g.sku})` : ''}: el renglón del pedido no dice qué producto es. Escribilo con «Cambiar nombre».`
    : `Genérico de Finnegans${g.sku ? ` (${g.sku})` : ''}: el nombre es lo que la vendedora escribió en el renglón del pedido.`;
  return <span className="tag-chips small chip-generico">
    <span className="tag-chip" style={{ '--tag': g.color } as CSSProperties} title={t} aria-label={`${g.tipo}. ${t}`}>{g.tipo}</span>
    {sinDetalle && <span className="chip-servicio chip-sin-detalle" title={t}>Sin detalle</span>}
  </span>;
}
