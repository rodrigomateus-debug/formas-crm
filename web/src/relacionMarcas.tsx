import { EMPRESA } from '../../src/empresa';
import type { CSSProperties } from 'react';

// Marcas de color de la relación con una empresa o un contacto (pedido de Rodrigo del 17/12/2026: «ponele colores a los
// tags de cliente, impresor y proveedor así también visualmente se identifican»). Una empresa puede ser varias cosas a la
// vez: salen de «Relación» (tipo_de_relacion, de varias opciones; vacío = cliente). Lo mismo decide src/worker/relacion.ts.

export type Marca = 'cliente' | 'proveedor' | 'impresor' | 'equipo' | 'otro';

export const MARCAS: Record<Marca, { nombre: string; color: string }> = {
  cliente: { nombre: 'Cliente', color: '#2563eb' },
  proveedor: { nombre: 'Proveedor', color: '#d97706' },
  impresor: { nombre: 'Impresor', color: '#9333ea' },
  equipo: { nombre: `Equipo ${EMPRESA.nombre}`, color: '#0d9488' },
  otro: { nombre: 'Otro', color: '#64748b' },
};

export function marcasDe(props: Record<string, unknown>): Marca[] {
  const rels = String(props.tipo_de_relacion ?? '').split(';').map((x) => x.trim()).filter(Boolean);
  if (!rels.length) return ['cliente'];
  return (Object.keys(MARCAS) as Marca[]).filter((m) => rels.includes(m));
}

// `sinSoloCliente`: en las listas, un cliente que es solo cliente no lleva marca (sería la misma en todas las filas);
// si además es proveedor o impresor, se ven todas.
export function MarcasRelacion({ props, small, sinSoloCliente }: { props: Record<string, unknown>; small?: boolean; sinSoloCliente?: boolean }) {
  const ms = marcasDe(props);
  if (!ms.length || (sinSoloCliente && ms.length === 1 && ms[0] === 'cliente')) return null;
  return (
    <span className={`tag-chips marcas-relacion${small ? ' small' : ''}`}>
      {ms.map((m) => <span key={m} className="tag-chip" style={{ '--tag': MARCAS[m].color } as CSSProperties}>{MARCAS[m].nombre}</span>)}
    </span>
  );
}

// Proveedor o impresor (para mostrar lo de Producción en su ficha).
export const esProveedor = (props: Record<string, unknown>) => marcasDe(props).some((m) => m === 'proveedor' || m === 'impresor');
