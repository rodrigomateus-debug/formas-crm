import { Icon, useMeta } from './lib';

// Pasar al Hub de otra empresa del grupo (docs/EMPRESAS.md). Son dos sitios, cada uno con su base: es un link, no un filtro.
// Sale solo si el servidor manda los otros (la variable OTROS_HUBS; ver src/worker/otrosHubs.ts).
export function CambiarHub() {
  const otros = useMeta().meta.otros_hubs ?? [];
  return <>{otros.map((h) => (
    <a key={h.clave} className="cambiar-hub" href={h.url} title={`Ir a ${h.nombre}`}><Icon name="external" size={14} />Ir a {h.nombre}</a>
  ))}</>;
}
