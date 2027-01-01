import { Fragment, useState } from 'react';
import { Link } from 'react-router-dom';
import { http, useAsync, useMeta, useToast, recordUrl, fmtMoney, fmtDate, type CrmRecord } from '../lib';
import { RecordPicker, alEsc } from '../components';
import { Beta } from '../beta';

// Intermediarios de compra (pedido de Rodrigo del 07/12/2026; src/worker/intermediarios.ts, docs/INTERMEDIARIOS.md). Una
// agencia que compra a nombre de marcas: no es un grupo, su venta es de la marca. En el negocio y en el pedido se elige el
// «Cliente final»; en la ficha del intermediario se ven las marcas que compran por él y, en la de la marca, por quién compra.

type Empresa = { id: number; name: string; grupo: string | null };
type Suma = { negocios: number; ganados: number; monto_ganado: number; pedidos: number; importe: number; ultima: string | null };
interface VistaEmpresa { intermediario: boolean; marcas: Array<Empresa & Suma> | null; sin_marca: { negocios: number } | null; via: Array<Empresa & Suma> }
interface VistaCF { intermediario: (Empresa & { intermediario: boolean }) | null; cliente_final: Empresa | null; origen?: 'pedido' | 'negocio' | null;
  negocio?: { id: number; name: string } | null; pdv?: string }

export const esIntermediario = (v: unknown) => v === true || v === 'true' || v === 1 || v === '1';

const resumen = (s: Suma) => [
  s.pedidos ? `${s.pedidos} ${s.pedidos === 1 ? 'pedido' : 'pedidos'} · ${fmtMoney(s.importe)}` : null,
  s.negocios ? `${s.negocios} ${s.negocios === 1 ? 'negocio' : 'negocios'}${s.ganados ? ` (${s.ganados} ganado${s.ganados === 1 ? '' : 's'})` : ''}` : null,
  s.ultima ? `último ${fmtDate(s.ultima)}` : null,
].filter(Boolean).join(' · ');

// Ficha de la empresa: «Marcas que compran por acá» (intermediario) o «También compra vía …» (marca).
export function IntermediarioCard({ record }: { record: CrmRecord }) {
  const res = useAsync(() => http<VistaEmpresa>('GET', `/intermediarios/empresa/${record.id}`), [record.id, record.updated_at]);
  const d = res.data;
  if (!d) return null;
  if (d.intermediario) {
    const total = (d.marcas ?? []).reduce((a, m) => a + m.importe, 0);
    return (
      <div className="panel assoc-card">
        <div className="panel-head"><h3>Marcas que compran por acá<Beta de="intermediarios" /> <span className="muted small">({d.marcas?.length ?? 0})</span></h3><span className="tag info">Intermediario</span></div>
        <div className="panel-body small muted" style={{ paddingBottom: 6 }}>
          Compra a nombre de marcas: su venta se suma a cada cliente final (el de cada negocio y pedido), no a esta empresa.{total ? ` Pedidos con marca: ${fmtMoney(total)}.` : ''}
        </div>
        {(d.marcas ?? []).map((m) => (
          <div key={m.id} className="assoc-item"><div className="grow" style={{ minWidth: 0 }}>
            <Link to={recordUrl('company', m.id)} className="ellipsis">{m.name}</Link>{m.grupo && <span className="small muted"> · grupo {m.grupo}</span>}
            <div className="small muted">{resumen(m) || 'Sin negocios ni pedidos todavía'}</div>
          </div></div>
        ))}
        {!!d.sin_marca?.negocios && <div className="assoc-item"><div className="grow small"><span className="tag warn">Sin cliente final</span> {d.sin_marca.negocios} {d.sin_marca.negocios === 1 ? 'negocio' : 'negocios'}: elegí la marca en cada uno (tarjeta «Cliente final»).</div></div>}
      </div>
    );
  }
  if (!d.via.length) return null;
  return (
    <div className="panel assoc-card">
      <div className="panel-head"><h3>También compra vía {d.via.map((v, i) => <Fragment key={v.id}>{i ? ', ' : ''}{v.name}</Fragment>)}<Beta de="intermediarios" /></h3></div>
      {d.via.map((v) => (
        <div key={v.id} className="assoc-item"><div className="grow" style={{ minWidth: 0 }}>
          <Link to={recordUrl('company', v.id)}>{v.name}</Link> <span className="tag info sm">Intermediario</span>
          <div className="small muted">{resumen(v)}</div>
        </div></div>
      ))}
    </div>
  );
}

// Negocio o pedido: el cliente final. Aparece si el negocio (o el pedido) es de un intermediario o si ya tiene uno elegido.
export function ClienteFinalCard({ record, onChange }: { record: CrmRecord; onChange: () => void }) {
  const esPedido = record.type === 'order';
  const pdv = esPedido ? String(record.props.pdv_finnegans ?? '').replace(/\D+/g, '') : '';
  const ruta = esPedido ? `/intermediarios/pedido/${pdv}` : `/intermediarios/negocio/${record.id}`;
  const res = useAsync(() => (esPedido && !pdv ? Promise.resolve(null) : http<VistaCF>('GET', ruta)), [ruta, record.updated_at]);
  const toast = useToast();
  const yo = useMeta().meta.me;
  const [eligiendo, setEligiendo] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const d = res.data;
  if (!d || (!d.intermediario && !d.cliente_final)) return null;
  const guardar = async (id: number | null) => {
    setOcupado(true);
    try {
      await http('PUT', ruta, { cliente_final_id: id, ...(esPedido && d.intermediario ? { intermediario_id: d.intermediario.id } : {}) });
      toast(id ? 'Cliente final guardado: la venta se suma a esa marca' : 'Cliente final quitado');
      setEligiendo(false); res.reload(); onChange();
    } catch (e) { toast((e as Error).message, true); }
    setOcupado(false);
  };
  const puede = yo.role !== 'viewer';
  return (
    <div className="panel assoc-card">
      <div className="panel-head"><h3>Cliente final<Beta de="intermediarios" /></h3>{!d.cliente_final && <span className="tag warn">Falta</span>}</div>
      <div className="assoc-item"><div className="grow" style={{ minWidth: 0 }}>
        {d.cliente_final
          ? <><Link to={recordUrl('company', d.cliente_final.id)}>{d.cliente_final.name}</Link>{d.cliente_final.grupo && <span className="small muted"> · grupo {d.cliente_final.grupo}</span>}</>
          : <span className="muted">¿Para qué marca es?</span>}
        <div className="small muted">
          {d.intermediario ? <>Lo compra <Link to={recordUrl('company', d.intermediario.id)}>{d.intermediario.name}</Link>, intermediario de compra: la venta se suma a la marca.</> : 'La venta se suma a esta marca.'}
          {d.origen === 'negocio' && d.negocio && <> Lo toma de su negocio, <Link to={recordUrl('deal', d.negocio.id)}>{d.negocio.name}</Link>.</>}
        </div>
      </div></div>
      {puede && (
        <div className="panel-body stack" style={{ paddingTop: 0 }}>
          {!eligiendo
            ? <div className="row" style={{ gap: 6 }}>
              <button className="btn sm" disabled={ocupado} onClick={() => setEligiendo(true)}>{d.cliente_final ? 'Cambiar' : 'Elegir la marca'}</button>
              {d.cliente_final && (d.origen !== 'negocio') && <button className="btn sm ghost" disabled={ocupado} onClick={() => guardar(null)}>Quitar</button>}
            </div>
            : <div onKeyDown={alEsc(() => setEligiendo(false))}><RecordPicker type="company" placeholder="Buscar la marca (empresa)…" exclude={d.intermediario ? [d.intermediario.id] : []} onPick={(c) => guardar(c.id)} /></div>}
        </div>
      )}
    </div>
  );
}
