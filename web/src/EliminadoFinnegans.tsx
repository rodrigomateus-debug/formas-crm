import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { http, useToast } from './lib';

// Un pedido que eliminaron en Finnegans, o el que cargaron en su lugar (src/worker/eliminadosFin.ts), arriba de la ficha.
// Producción y administradores deciden; los demás solo lo leen.
export interface PedidoEliminado {
  rol: 'eliminado' | 'recarga'; desde: string; resuelto: 'anulado' | 'pasado' | null;
  otro: { id: number; nombre: string | null; pdv: string | null } | null; puede: boolean;
}

export function AvisoEliminado({ id, e, onListo }: { id: number; e: PedidoEliminado; onListo: () => void }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [ocupado, setOcupado] = useState<'pasar' | 'anular' | null>(null);
  if (!e.otro || e.resuelto) return e.rol === 'eliminado' ? <div className="aviso warn eliminado-fin">Este pedido se eliminó en Finnegans y quedó anulado en el Hub.</div> : null;
  const otro = <Link to={`/orders/${e.otro.id}`}>PDV {e.otro.pdv}</Link>;
  const viejo = e.rol === 'eliminado' ? id : e.otro.id, nuevo = e.rol === 'eliminado' ? e.otro.id : id;
  async function resolver(accion: 'pasar' | 'anular') {
    if (accion === 'pasar' && !window.confirm('¿Pasar todo al pedido nuevo?\n\nEl trabajo de Producción, la conversación, los archivos y el negocio del pedido eliminado pasan al nuevo, y queda uno solo. No se puede deshacer.')) return;
    if (accion === 'anular' && !window.confirm('¿Son pedidos distintos?\n\nEl que eliminaron en Finnegans queda anulado, con sus productos. El otro no cambia.')) return;
    setOcupado(accion);
    try {
      const r = await http<{ ocs: string[] }>('POST', `/records/order/${viejo}/eliminado`, { accion });
      toast(accion === 'anular' ? 'Quedó anulado' : r.ocs.length ? `Listo. En Finnegans falta cargarle el pedido nuevo a ${r.ocs.join(', ')}` : 'Listo: quedó todo en el pedido nuevo');
      if (accion === 'pasar' && nuevo !== id) navigate(`/orders/${nuevo}`, { replace: true }); else onListo();
    } catch (err) { toast((err as Error).message, true); } finally { setOcupado(null); }
  }
  return (
    <div className="aviso warn eliminado-fin">
      <div>{e.rol === 'eliminado'
        ? <><b>Este pedido se eliminó en Finnegans.</b> Parece que lo cargaron de nuevo como {otro}: mismo cliente y mismo importe.</>
        : <><b>Este pedido parece reemplazar al {otro}</b>, que se eliminó en Finnegans: mismo cliente y mismo importe.</>}
      {!e.puede && ' Lo resuelve Producción.'}</div>
      {e.puede && <div className="eliminado-fin-botones">
        <button type="button" className="btn sm" disabled={!!ocupado} aria-busy={ocupado === 'anular'} onClick={() => resolver('anular')}>{ocupado === 'anular' ? 'Anulando…' : 'Son distintos'}</button>
        <button type="button" className="btn primary sm" disabled={!!ocupado} aria-busy={ocupado === 'pasar'} onClick={() => resolver('pasar')}>{ocupado === 'pasar' ? 'Pasando…' : 'Pasar todo al nuevo'}</button>
      </div>}
    </div>
  );
}
