import { EMPRESA } from '../../src/empresa';
import { Icon, useMeta } from './lib';

// Cambiar de empresa, en el menú del usuario (pedido de Rodrigo del 23/12/2026, docs/EMPRESAS.md). Son dos sitios, cada uno con
// su base: es un link, no un filtro. Sale solo si el servidor manda los otros (src/worker/otrosHubs.ts): hoy, quienes tienen
// la marca «Cambia de empresa».
export function CambiarHub() {
  const otros = useMeta().meta.otros_hubs ?? [];
  if (!otros.length) return null;
  return <>
    <div className="grp">Empresa</div>
    <div className="opt empresa actual" role="menuitem" aria-current="true"><img src={EMPRESA.faviconHub.ruta} alt="" />{EMPRESA.nombre}<span className="check"><Icon name="check" size={16} /></span></div>
    {otros.map((h) => (
      <a key={h.clave} className="opt empresa" role="menuitem" href={h.url} title={`Ir a ${h.nombre}`}><img src={h.icono} alt="" />{h.empresa}</a>
    ))}
    <div className="sep" role="separator" />
  </>;
}
