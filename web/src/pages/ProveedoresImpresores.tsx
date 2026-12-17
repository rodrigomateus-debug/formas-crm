import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { http, useAsync, useMeta, useToast, Icon, Cargando, AvisoError, tienePerfil, recordUrl } from '../lib';
import { NombreProveedor, claveMarca } from '../proveedores';

// Proveedores e impresores (pedido de Rodrigo del 17/12/2026: «el listado de impresores, ¿dónde está?»). Son los de los
// desplegables de Producción, cada uno atado a su empresa del CRM: la empresa es la única fuente (mail, dirección,
// contactos), y acá se ve la lista junta con en cuántos productos está cada uno. Producción y administradores agregan uno
// nuevo y combinan los repetidos (los productos pasan al que queda; el repetido sale de los desplegables, no se borra).
// La ven quienes tienen Producción (no Ventas ni Marketing). Lo mismo por Claude: produccion_opciones,
// produccion_agregar_opcion y produccion_combinar_opciones.

type Campo = 'proveedor' | 'impresor';
interface Opcion { campo: Campo; option_id: string; nombre: string; company_id: number | null; empresa: string | null; usos: number; abiertos: number }
interface Lista { opciones: Opcion[]; repetidos: Array<{ campo: Campo; motivo: 'misma_empresa' | 'mismo_nombre'; opciones: string[] }> }
const PLURAL: Record<Campo, string> = { proveedor: 'Proveedores', impresor: 'Impresores' };
const MOTIVO = { misma_empresa: 'Atados a la misma empresa', mismo_nombre: 'Mismo nombre' };
const sinTildes = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export default function ProveedoresImpresoresPage() {
  const { meta } = useMeta();
  const toast = useToast();
  const puede = meta.me.role !== 'viewer' && (meta.me.role === 'admin' || tienePerfil(meta.me, 'produccion'));
  const res = useAsync(() => http<Lista>('GET', '/produccion/opciones'), []);
  const [campo, setCampo] = useState<Campo>('impresor');
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [destino, setDestino] = useState('');
  const [nuevo, setNuevo] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const data = res.data;
  const delCampo = useMemo(() => (data?.opciones ?? []).filter((o) => o.campo === campo), [data, campo]);
  const visibles = useMemo(() => {
    const t = sinTildes(q.trim());
    return t ? delCampo.filter((o) => sinTildes(`${o.nombre} ${o.empresa ?? ''}`).includes(t) || claveMarca(o.nombre).includes(claveMarca(q))) : delCampo;
  }, [delCampo, q]);
  const repetidos = (data?.repetidos ?? []).filter((g) => g.campo === campo);
  const porId = new Map((data?.opciones ?? []).map((o) => [o.option_id, o]));
  const cambiarCampo = (c: Campo) => { setCampo(c); setSel(new Set()); setDestino(''); };
  const alternar = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const combinar = async (ids: string[], a: string) => {
    const queda = porId.get(a), van = ids.filter((id) => id !== a).map((id) => porId.get(id)).filter(Boolean) as Opcion[];
    if (!queda || !van.length) return;
    const productos = van.reduce((n, o) => n + o.usos, 0);
    if (!confirm(`¿Combinar ${van.map((o) => `«${o.nombre}»`).join(', ')} en «${queda.nombre}»?\n\n${productos} producto${productos === 1 ? '' : 's'} pasa${productos === 1 ? '' : 'n'} a «${queda.nombre}» y ${van.length === 1 ? 'el otro sale' : 'los otros salen'} de los desplegables (no se borra${van.length === 1 ? '' : 'n'}). Si son empresas distintas, combinalas aparte en Empresas.`)) return;
    setOcupado(true);
    try {
      const r = await http<{ productos_movidos: number }>('POST', '/produccion/opciones/combinar', { campo, de: van.map((o) => o.option_id), a });
      toast(`Listo: quedó «${queda.nombre}» (${r.productos_movidos} producto${r.productos_movidos === 1 ? '' : 's'} movido${r.productos_movidos === 1 ? '' : 's'}).`);
      setSel(new Set()); setDestino(''); res.reload();
    } catch (err) { toast((err as Error).message, true); }
    setOcupado(false);
  };
  const agregar = async () => {
    if (nuevo.trim().length < 2) return;
    setOcupado(true);
    try {
      const r = await http<{ nueva: boolean; opcion: Opcion }>('POST', '/produccion/opciones', { campo, nombre: nuevo.trim() });
      toast(r.nueva ? `Agregado: ${r.opcion.nombre}` : `Ya estaba: ${r.opcion.nombre}`);
      setNuevo(''); res.reload();
    } catch (err) { toast((err as Error).message, true); }
    setOcupado(false);
  };
  // El que queda, por defecto: el que está en más productos.
  const masUsado = (ids: string[]) => ids.map((id) => porId.get(id)).filter(Boolean).sort((a, b) => b!.usos - a!.usos)[0]?.option_id ?? ids[0];

  return (
    <div className="content pi-page">
      <div className="page-head"><h1>Proveedores e impresores</h1></div>
      <p className="muted small" style={{ marginTop: -8 }}>Los de los desplegables de Producción, cada uno con su empresa. Los datos (mail, dirección, contactos) se cargan en la empresa.</p>
      <div className="tabs" role="tablist">
        {(['impresor', 'proveedor'] as Campo[]).map((c) => (
          <button key={c} type="button" role="tab" aria-selected={campo === c} className={`tab${campo === c ? ' on' : ''}`} onClick={() => cambiarCampo(c)}>
            {PLURAL[c]} <span className="muted small">{(data?.opciones ?? []).filter((o) => o.campo === c).length}</span>
          </button>
        ))}
      </div>
      {res.error ? <AvisoError mensaje={res.error} reintentar={res.reload} /> : !data ? <Cargando /> : (
        <div className="stack">
          {puede && repetidos.length > 0 && (
            <div className="panel pi-repetidos">
              <div className="panel-head"><h3>Parecen repetidos <span className="muted small">({repetidos.length})</span></h3></div>
              <div className="stack" style={{ gap: 8, padding: '0 16px 12px' }}>
                {repetidos.map((g) => <Repetido key={g.opciones.join()} g={g} porId={porId} inicial={masUsado(g.opciones)} ocupado={ocupado} onCombinar={combinar} />)}
              </div>
            </div>
          )}
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <input className="input" style={{ maxWidth: 320 }} placeholder={`Buscar ${campo}…`} value={q} onChange={(e) => setQ(e.target.value)} aria-label={`Buscar ${campo}`} />
            <span className="grow" />
            {puede && (
              <form className="row" style={{ gap: 6 }} onSubmit={(e) => { e.preventDefault(); void agregar(); }}>
                <input className="input" placeholder={`Nombre del ${campo} nuevo`} value={nuevo} onChange={(e) => setNuevo(e.target.value)} aria-label={`Nombre del ${campo} nuevo`} />
                <button className="btn" disabled={ocupado || nuevo.trim().length < 2}><Icon name="plus" size={16} />Agregar</button>
              </form>
            )}
          </div>
          {puede && sel.size > 1 && (
            <div className="row pi-barra" style={{ gap: 8 }}>
              <span>{sel.size} elegidos. Queda:</span>
              <select className="input" style={{ maxWidth: 280 }} value={destino || masUsado([...sel])} onChange={(e) => setDestino(e.target.value)} aria-label="El que queda">
                {[...sel].map((id) => <option key={id} value={id}>{porId.get(id)?.nombre}</option>)}
              </select>
              <button className="btn primary" disabled={ocupado} onClick={() => combinar([...sel], destino || masUsado([...sel]))}>Combinar</button>
              <button className="btn ghost" onClick={() => setSel(new Set())}>Cancelar</button>
            </div>
          )}
          <table className="grid pi-tabla">
            <thead><tr>{puede && <th className="check" aria-label="Elegir" />}<th>Nombre en Producción</th><th>Empresa</th><th className="num">En productos</th><th className="num">Sin entregar</th></tr></thead>
            <tbody>
              {visibles.map((o) => (
                <tr key={o.option_id} className={sel.has(o.option_id) ? 'sel' : ''}>
                  {puede && <td className="check"><input type="checkbox" aria-label={`Elegir ${o.nombre}`} checked={sel.has(o.option_id)} onChange={() => alternar(o.option_id)} /></td>}
                  <td><NombreProveedor>{o.nombre}</NombreProveedor></td>
                  <td>{o.company_id ? <Link to={recordUrl('company', o.company_id)}>{o.empresa ?? 'Empresa'}</Link> : <span className="muted">Sin empresa</span>}</td>
                  <td className="num">{o.usos}</td>
                  <td className="num">{o.abiertos || <span className="muted">—</span>}</td>
                </tr>
              ))}
              {!visibles.length && <tr><td colSpan={puede ? 5 : 4} className="muted">Ninguno con «{q}».</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Repetido({ g, porId, inicial, ocupado, onCombinar }: {
  g: Lista['repetidos'][number]; porId: Map<string, Opcion>; inicial: string; ocupado: boolean; onCombinar: (ids: string[], a: string) => void;
}) {
  const [queda, setQueda] = useState(inicial);
  return (
    <div className="row pi-grupo" style={{ gap: 10, flexWrap: 'wrap' }}>
      <span className="muted small" style={{ minWidth: 160 }}>{MOTIVO[g.motivo]}</span>
      {g.opciones.map((id) => {
        const o = porId.get(id);
        return o ? (
          <label key={id} className="row small" style={{ gap: 4 }} title="El que queda">
            <input type="radio" name={`q-${g.opciones.join()}`} checked={queda === id} onChange={() => setQueda(id)} />{o.nombre} <span className="muted">({o.usos})</span>
          </label>
        ) : null;
      })}
      <button className="btn sm" disabled={ocupado} onClick={() => onCombinar(g.opciones, queda)}>Combinar</button>
    </div>
  );
}
