import { useState } from 'react';
import { http, useToast, useMeta, Icon, fmtRelative } from './lib';

// «Sincronizar ahora» (src/worker/sincroPedido.ts, pedido de Rodrigo del 09/12/2026): trae de Finnegans solo este pedido (si
// está pago, saldo, por facturar, facturas y remito) sin esperar la sincronización de cada hora. Un pedido, una vez cada
// 5 minutos: si se toca antes, el aviso dice cuánto falta. Va en la tarjeta del Cronograma y en la ficha del pedido.
export interface SincroResultado {
  pedido: string; pago: { v: 'ok' | 'no' | 'parcial' | 'pend'; texto: string }; antes: string; cambio: boolean;
  saldo: number | null; cobrado: number | null; por_facturar: number | null; total: number | null;
  facturas_nuevas: number; remito: string | null; at: string; proximo: string;
}

export function textoSincro(r: SincroResultado) {
  const extras = [r.facturas_nuevas ? `${r.facturas_nuevas} factura${r.facturas_nuevas === 1 ? '' : 's'} nueva${r.facturas_nuevas === 1 ? '' : 's'}` : null].filter(Boolean);
  return `${r.pago.texto}${r.cambio && r.antes ? ` (antes: ${r.antes.split(':')[0]})` : ' · sin cambios'}${extras.length ? ` · ${extras.join(' · ')}` : ''}`;
}

export function BotonSincronizar({ id, chico, onListo }: { id: number; chico?: boolean; onListo?: (r: SincroResultado) => void }) {
  const toast = useToast();
  const [ocupado, setOcupado] = useState(false);
  // Los usuarios de solo lectura («Solo mira») no lo ven: el servidor tampoco los deja.
  const soloLectura = useMeta().meta.me.role === 'viewer';
  async function sincronizar(e: React.MouseEvent) {
    e.stopPropagation();
    if (ocupado) return;
    setOcupado(true);
    try {
      const r = await http<SincroResultado>('POST', `/records/order/${id}/sincronizar`, {});
      toast(textoSincro(r));
      onListo?.(r);
    } catch (err) {
      toast((err as Error).message, true);
    } finally {
      setOcupado(false);
    }
  }
  if (soloLectura) return null;
  const titulo = 'Sincronizar ahora con Finnegans: si está pago, el saldo, las facturas y el remito de este pedido (una vez cada 5 minutos)';
  if (chico) return (
    <button type="button" className={`cr-sincro${ocupado ? ' girando' : ''}`} aria-label="Sincronizar ahora con Finnegans" title={ocupado ? 'Consultando Finnegans…' : titulo}
      disabled={ocupado} onClick={sincronizar}><Icon name="refresh" size={11} /></button>
  );
  return (
    <button type="button" className={`btn ghost sm sincro-btn${ocupado ? ' girando' : ''}`} title={titulo} disabled={ocupado} onClick={sincronizar}>
      <Icon name="refresh" size={14} />{ocupado ? 'Consultando Finnegans…' : 'Sincronizar ahora'}
    </button>
  );
}

// La última vez que alguien lo sincronizó a mano (o que se actualiza solo cada hora).
export function UltimaSincro({ at }: { at?: string | null }) {
  return <span className="small muted">{at ? `Sincronizado ${fmtRelative(at)}` : 'Se actualiza solo cada hora, de lunes a viernes de 9 a 20'}</span>;
}
