import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { Cargando, fmtDate, fmtMoney, http, recordUrl, stageOf, useAsync, useMeta, useToast } from '../lib';
import { Modal } from '../components';
import { MostrarOcultar } from '../botones';
import { nombreEstado, type Boceto } from './Bocetos';
import { MarcaNombre, type Marca } from './MarcaNombre';

// Lo de cada marca en la ficha de la empresa (docs/MARCAS.md): sus contactos, negocios y bocetos, y «Ordenar lo anterior».
export type Que = 'contactos' | 'negocios' | 'bocetos';
interface Registro { id: number; nombre: string; email: string | null; cargo: string | null; etapa: string | null; monto: number | null; moneda: string | null; fecha: string; de: string | null }
type BocetoMarca = Pick<Boceto, 'id' | 'nombre' | 'producto_nombre' | 'version' | 'estado' | 'cliente'> & { fecha: string; de: { id: number; type: 'deal' | 'order'; nombre: string } };
const VACIO: Record<Que, string> = {
  contactos: 'Ningún contacto con esta marca. Se elige en la ficha del contacto.', negocios: 'Ningún negocio con esta marca. Se elige en la ficha del negocio.',
  bocetos: 'Ningún boceto de esta marca. Se reconocen por el logo elegido, el nombre del archivo o el negocio.',
};

export function DeLaMarca({ marca, que, version }: { marca: Marca; que: Que; version: number }) {
  const { meta } = useMeta();
  const [todos, setTodos] = useState(false);
  const res = useAsync(() => http<{ contactos?: Registro[]; negocios?: Registro[]; bocetos?: BocetoMarca[] }>('GET', `/marcas/${marca.id}/registros?que=${que}`), [marca.id, que, version]);
  if (res.error) return <p className="small" role="alert">{res.error} <button type="button" className="btn sm" onClick={res.reload}>Reintentar</button></p>;
  if (!res.data?.[que]) return <Cargando chico />;
  const filas = que === 'bocetos' ? res.data.bocetos!.map((b) => ({
    id: b.id, a: recordUrl(b.de.type, b.de.id), nombre: b.producto_nombre || b.nombre, detalle: [nombreEstado(b), b.de.nombre, fmtDate(b.fecha)],
  })) : (res.data[que] as Registro[]).map((r) => ({
    id: r.id, a: recordUrl(que === 'contactos' ? 'contact' : 'deal', r.id), nombre: r.nombre,
    detalle: que === 'contactos' ? [r.cargo, r.email, r.de] : [r.monto ? fmtMoney(r.monto, r.moneda ?? undefined) : null, stageOf(meta, r.etapa ?? undefined)?.stage.label, r.de, fmtDate(r.fecha)],
  }));
  if (!filas.length) return <p className="small muted">{VACIO[que]}</p>;
  return (
    <ul className="marca-filas">
      {(todos ? filas : filas.slice(0, 8)).map((f) => <li key={f.id}><Link to={f.a}>{f.nombre}</Link><span className="small muted">{f.detalle.filter(Boolean).join(' · ')}</span></li>)}
      {filas.length > 8 && <li><MostrarOcultar abierto={todos} onClick={() => setTodos(!todos)}>{todos ? 'Ver menos' : `Ver los ${filas.length}`}</MostrarOcultar></li>}
    </ul>
  );
}

// ---------- Ordenar lo anterior ----------

interface PorOrdenar { registros: Array<{ id: number; tipo: 'contact' | 'deal'; nombre: string; fecha: string; marcas: Array<Pick<Marca, 'id' | 'nombre' | 'imagen'>>; motivo: string }>; sin_pista: number }
export function OrdenarAnterior({ empresaId, version, onListo }: { empresaId: number; version: number; onListo: () => void }) {
  const toast = useToast();
  const ruta = `/records/company/${empresaId}/marcas/ordenar`;
  const res = useAsync(() => http<PorOrdenar>('GET', ruta), [empresaId, version]);
  const [abierto, setAbierto] = useState(false);
  const [no, setNo] = useState<Set<number>>(new Set());
  const [ocupado, setOcupado] = useState(false);
  const lista = res.data?.registros ?? [];
  if (!lista.length && !abierto) return null;
  const grupos = new Map<string, typeof lista>();
  for (const r of lista) { const k = r.marcas.map((m) => m.id).join(','); grupos.set(k, [...(grupos.get(k) ?? []), r]); }
  const marcar = (ids: number[], si: boolean) => setNo((s) => { const n = new Set(s); for (const i of ids) if (si) n.delete(i); else n.add(i); return n; });
  const si = lista.filter((r) => !no.has(r.id));
  const guardar = async () => {
    const par = (r: (typeof lista)[number]) => ({ id: r.id, marcas: r.marcas.map((m) => m.id) });
    setOcupado(true);
    try {
      await http('POST', ruta, { asignar: si.map(par), descartar: lista.filter((r) => no.has(r.id)).map(par) });
      toast(si.length ? `${si.length} con su marca` : 'Listo'); setNo(new Set()); setAbierto(false); onListo();
    } catch (e) { toast((e as Error).message, true); } finally { setOcupado(false); }
  };
  const uno = lista.length === 1;
  return (
    <>
      <div className="marcas-aviso"><span>{uno ? 'Hay 1 contacto o negocio de antes que parece ser de una marca.' : `Hay ${lista.length} contactos y negocios de antes que parecen ser de una marca.`}</span>
        <button type="button" className="btn sm" onClick={() => setAbierto(true)}>{uno ? 'Revisarlo' : 'Revisarlos'}</button></div>
      {abierto && createPortal(<Modal wide title="Ordenar lo anterior" onClose={() => !ocupado && setAbierto(false)} footer={<>
        <button type="button" className="btn" disabled={ocupado} onClick={() => setAbierto(false)}>Cancelar</button>
        <button type="button" className="btn primary" disabled={ocupado || !lista.length} onClick={() => void guardar()}>{si.length ? si.length === 1 ? 'Confirmar 1' : `Confirmar los ${si.length}` : 'Ninguno va'}</button></>}>
        <p className="muted" style={{ margin: 0 }}>Destildá los que no van: no se vuelven a sugerir.{res.data?.sin_pista ? ` ${res.data.sin_pista === 1 ? 'Hay 1 más' : `Hay ${res.data.sin_pista} más`} sin ninguna pista: la marca se elige en su ficha.` : ''}</p>
        {[...grupos].map(([k, rs]) => {
          const ids = rs.map((r) => r.id), van = ids.filter((i) => !no.has(i)).length;
          return <section key={k} className="marcas-grupo" aria-label={rs[0].marcas.map((m) => m.nombre).join(' y ')}>
            <label className="marcas-grupo-cab"><input type="checkbox" checked={van === ids.length} ref={(el) => { if (el) el.indeterminate = van > 0 && van < ids.length; }} onChange={(e) => marcar(ids, e.target.checked)}
              aria-label={`Todos los de ${rs[0].marcas.map((m) => m.nombre).join(' y ')}`} />
              {rs[0].marcas.map((m) => <MarcaNombre key={m.id} marca={m} />)}<span className="small muted">{van} de {ids.length}</span></label>
            <div className="marcas-lista">{rs.map((r) => <label key={r.id}><input type="checkbox" checked={!no.has(r.id)} onChange={(e) => marcar([r.id], e.target.checked)} />
              <span><b>{r.nombre}</b><span className="small muted">{r.tipo === 'contact' ? 'Contacto' : 'Negocio'} · {r.motivo} · {fmtDate(r.fecha)}</span></span></label>)}</div>
          </section>;
        })}
      </Modal>, document.body)}
    </>
  );
}
