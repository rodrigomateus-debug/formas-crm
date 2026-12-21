import { useEffect, useRef, useState } from 'react';
import { http, qs, useDebounced, fmtMoney, fmtDate, Icon, useToast } from './lib';

// El N° de PDV de un negocio, elegido de los pedidos de venta que ya están en el Hub (pedido de Rodrigo del 17/12/2026: «que te
// busque en la base real de PDV así lo seleccionás exactamente y evitamos errores de tipeo»). Lo usa PropertyInput para
// `pdv_finnegans` de un negocio: al pasar a «Pasos operativos» (tablero y celular), en la ficha, en la tabla y en la edición
// en lote. Servidor: pdvNegocio.ts (ve los mismos pedidos que la lista de Pedidos de cada uno).
//   - Se busca por número (o su principio) o por cliente; sin escribir nada, los pedidos recientes de la empresa del negocio
//     que todavía no tienen negocio.
//   - Cada pedido muestra número, cliente, monto y fecha; si ya está en otro negocio o es de otra unidad, no se puede elegir.
//   - Si el número no está, se puede guardar igual (se asocia solo cuando llega) o traer los pedidos nuevos de Finnegans.

export interface PedidoPdv {
  id: number; pdv: number | null; nombre: string; cliente: string | null; monto: number | null; moneda: string | null;
  fecha: string | null; unidad: string | null; etapa: string | null; anulado: boolean;
  negocio: { id: number; name: string } | null; otra_unidad: boolean;
}
interface Respuesta { pedidos: PedidoPdv[]; sugeridos: boolean; exacto: PedidoPdv | null; puede_traer: boolean }

// Lo escrito, si es un número de PDV: sin espacios ni puntos de miles, con o sin «PDV» adelante («PDV - 30 867» → «30867»).
const soloNumero = (s: string) => {
  const m = s.replace(/\s+/g, '').replace(/(\d)\.(?=\d{3}(?!\d))/g, '$1').match(/^(?:pdv[-–]?)?(\d{1,8})$/i)?.[1];
  return m && Number(m) > 0 ? String(Number(m)) : null;
};

// Por qué no se puede elegir un pedido (null: se puede).
export function trabaPedido(p: PedidoPdv, negocioId?: number) {
  if (p.negocio && p.negocio.id !== negocioId) return `Ya está en el negocio «${p.negocio.name}». Un pedido va en un solo negocio.`;
  if (p.otra_unidad) return `Es de ${p.unidad}, otra unidad que la de este negocio: no se asociaría.`;
  return null;
}

export function PdvPicker({ value, onChange, negocioId, autoFocus }: { value: unknown; onChange: (v: string) => void; negocioId?: number; autoFocus?: boolean }) {
  const toast = useToast();
  const [texto, setTexto] = useState(() => (value == null ? '' : String(value)));
  const [res, setRes] = useState<Respuesta | null>(null);
  const [buscando, setBuscando] = useState(false);
  const [abierta, setAbierta] = useState(!!autoFocus);
  const [activo, setActivo] = useState(0);
  const [elegido, setElegido] = useState<PedidoPdv | null>(null);
  const [trayendo, setTrayendo] = useState(false);
  const [vuelta, setVuelta] = useState(0);   // para volver a buscar después de traer pedidos
  const dq = useDebounced(texto, 250);
  const caja = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let vivo = true;
    setBuscando(true);
    http<Respuesta>('GET', `/negocios/pdv-pedidos${qs({ q: dq.trim() || undefined, deal: negocioId || undefined })}`)
      .then((r) => {
        if (!vivo) return;
        setRes(r); setActivo(0);
        // El número escrito (o el que ya tenía el negocio) es un pedido del Hub: queda elegido.
        const n = soloNumero(dq);
        setElegido((e) => (n && r.exacto && String(r.exacto.pdv) === n ? r.exacto : e && n && String(e.pdv) === n ? e : null));
      })
      .catch(() => vivo && setRes(null))
      .finally(() => vivo && setBuscando(false));
    return () => { vivo = false; };
  }, [dq, negocioId, vuelta]);

  // Cerrar la lista al tocar afuera.
  useEffect(() => {
    if (!abierta) return;
    const fuera = (e: MouseEvent) => { if (caja.current && !caja.current.contains(e.target as Node)) setAbierta(false); };
    document.addEventListener('mousedown', fuera);
    return () => document.removeEventListener('mousedown', fuera);
  }, [abierta]);

  const escribir = (t: string) => {
    setTexto(t); setAbierta(true); setElegido(null);
    // Lo que se guarda es solo un número; un nombre de cliente sirve para buscar, no se guarda.
    onChange(soloNumero(t) ?? '');
  };
  const elegir = (p: PedidoPdv) => {
    if (trabaPedido(p, negocioId) || p.pdv == null) return;
    setTexto(String(p.pdv)); setElegido(p); setAbierta(false);
    onChange(String(p.pdv));
  };
  async function traer() {
    setTrayendo(true);
    try {
      const r = await http<{ texto: string }>('POST', '/negocios/pdv-pedidos/traer', {});
      toast(r.texto);
      setVuelta((x) => x + 1); setAbierta(true);
    } catch (e) { toast((e as Error).message, true); }
    finally { setTrayendo(false); }
  }

  const lista = res?.pedidos ?? [];
  const n = soloNumero(texto);
  const esperando = buscando || dq !== texto;
  // Ningún pedido empieza con ese número: no está en el Hub. Si hay, pero ninguno es justo ese, que elija de la lista.
  const noEsta = !!n && !esperando && !elegido && !lista.length;
  const elegirDeLista = !!n && !esperando && !elegido && lista.length > 0 && !lista.some((p) => String(p.pdv) === n);
  const verLista = abierta && !elegido && lista.length > 0;

  return (
    <div className="pdv-picker" ref={caja}>
      <div className="search">
        <Icon name="search" />
        <input className="input" value={texto} autoFocus={autoFocus} inputMode="search" autoComplete="off"
          placeholder="Buscá por número o cliente…" aria-label="N° de PDV" aria-expanded={verLista} role="combobox" aria-autocomplete="list"
          onChange={(e) => escribir(e.target.value)} onFocus={() => setAbierta(true)}
          onKeyDown={(e) => {
            if (!verLista) return;
            if (e.key === 'ArrowDown') { e.preventDefault(); setActivo((i) => Math.min(lista.length - 1, i + 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setActivo((i) => Math.max(0, i - 1)); }
            else if (e.key === 'Enter') { e.preventDefault(); elegir(lista[activo]); }
            else if (e.key === 'Escape') { e.stopPropagation(); setAbierta(false); }
          }} />
      </div>
      {verLista && (
        <div className="pdv-lista" role="listbox">
          {res?.sugeridos && <div className="small muted pdv-lista-titulo">Pedidos recientes de la empresa, todavía sin negocio</div>}
          {lista.map((p, i) => {
            const traba = trabaPedido(p, negocioId);
            return (
              <button key={p.id} type="button" role="option" aria-selected={i === activo} disabled={!!traba} title={traba ?? p.nombre}
                className={`btn ghost picker-opt pdv-opt${i === activo ? ' activo' : ''}`} onMouseEnter={() => setActivo(i)} onClick={() => elegir(p)}>
                <span className="pdv-num">{p.pdv ?? '—'}</span>
                <span className="picker-txt">
                  <span className="ellipsis">{p.cliente || p.nombre}</span>
                  <span className="small muted ellipsis">
                    {[p.monto != null ? fmtMoney(p.monto, p.moneda ?? undefined) : null, fmtDate(p.fecha), p.unidad].filter(Boolean).join(' · ')}
                  </span>
                  {(traba || p.anulado) && <span className="small bad-text ellipsis">{p.anulado ? 'Anulado. ' : ''}{traba ?? ''}</span>}
                </span>
              </button>
            );
          })}
        </div>
      )}
      {elegido && (
        <div className="aviso info pdv-elegido">
          <Icon name="check" size={14} /> <b>PDV {elegido.pdv}</b> · {elegido.cliente || elegido.nombre}
          {elegido.monto != null && <> · {fmtMoney(elegido.monto, elegido.moneda ?? undefined)}</>}{elegido.fecha && <> · {fmtDate(elegido.fecha)}</>}
          {elegido.anulado && <span className="bad-text"> · Anulado</span>}
        </div>
      )}
      {noEsta && (
        <div className="aviso warn pdv-no-esta">
          El PDV {n} no está en el Hub todavía. Revisá el número: si lo guardás igual, el pedido se asocia solo cuando llegue de Finnegans (entran cada hora).
          {res?.puede_traer && (
            <div style={{ marginTop: 6 }}>
              <button type="button" className="btn sm" disabled={trayendo} onClick={traer}><Icon name="refresh" size={13} /> {trayendo ? 'Trayendo…' : 'Traer pedidos nuevos'}</button>
            </div>
          )}
        </div>
      )}
      {elegirDeLista && <div className="small muted">Elegí el pedido de la lista. Si es otro número, que todavía no está en el Hub, escribilo completo.</div>}
      {!n && texto.trim().length >= 2 && !esperando && !lista.length && <div className="small muted">Ningún pedido coincide. Buscá por número de PDV o por cliente.</div>}
    </div>
  );
}
