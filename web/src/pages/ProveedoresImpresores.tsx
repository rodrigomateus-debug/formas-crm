import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { http, useAsync, useMeta, useToast, useDebounced, Icon, Cargando, AvisoError, tienePerfil, recordUrl } from '../lib';
import { NombreProveedor, claveMarca, DatosEmpresa, buscarEmpresasElegibles, type EmpresaElegible } from '../proveedores';
import { useOrden, ThOrden, ariaSort } from '../tablas';
import { BarraPie } from '../vistas';

// Proveedores e impresores (pedido de Rodrigo del 17/12/2026: «el listado de impresores, ¿dónde está?»). Son los de los
// desplegables de Producción, cada uno atado a su empresa del CRM: la empresa es la única fuente (mail, dirección,
// contactos), y acá se ve la lista junta con en cuántos productos está cada uno. Producción y administradores agregan uno
// nuevo y combinan los repetidos (los productos pasan al que queda; el repetido sale de los desplegables, no se borra).
// La ven quienes tienen Producción (no Ventas ni Marketing). Lo mismo por Claude: produccion_opciones,
// produccion_agregar_opcion, produccion_combinar_opciones y produccion_mail_proveedor.
// Un solo nombre (17/12/2026): el de la empresa. Y el «Mail para Producción» de cada uno, a donde va el mail al impresor.

type Campo = 'proveedor' | 'impresor';
interface Opcion { campo: Campo; option_id: string; nombre: string; nombre_origen: string | null; company_id: number | null; empresa: string | null; mail_produccion: string | null; mail: string | null; usos: number; abiertos: number }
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
    return t ? delCampo.filter((o) => sinTildes(`${o.nombre} ${o.empresa ?? ''} ${o.nombre_origen ?? ''}`).includes(t) || claveMarca(o.nombre).includes(claveMarca(q))) : delCampo;
  }, [delCampo, q]);
  // Se ordena por cualquier columna (docs/TABLAS.md); el orden queda guardado en el navegador, uno para cada pestaña.
  const { filas, orden, setOrden } = useOrden(visibles, {
    nombre: (o) => o.empresa ?? o.nombre,
    mail: (o) => o.mail_produccion ?? o.mail,
    usos: (o) => o.usos,
    abiertos: (o) => o.abiertos,
  }, { col: 'nombre', dir: 'asc' }, `proveedores-${campo}`);
  const repetidos = (data?.repetidos ?? []).filter((g) => g.campo === campo);
  // Al escribir uno nuevo (pedido de Rodrigo del 17/12/2026: no duplicar): primero los que ya están en la lista y, solo si
  // no aparece ninguno, las empresas del Hub (también clientes) para elegir una.
  const tn = sinTildes(nuevo.trim());
  const yaEstan = tn.length >= 2 ? delCampo.filter((o) => sinTildes(`${o.nombre} ${o.empresa ?? ''} ${o.nombre_origen ?? ''}`).includes(tn) || (claveMarca(nuevo).length >= 2 && claveMarca(o.nombre).includes(claveMarca(nuevo)))) : [];
  const buscarEmp = useDebounced(puede && tn.length >= 2 && !yaEstan.length ? nuevo.trim() : '', 250);
  const [empresas, setEmpresas] = useState<{ q: string; lista: EmpresaElegible[] } | null>(null);
  useEffect(() => {
    if (!buscarEmp) { setEmpresas(null); return; }
    let vivo = true;
    buscarEmpresasElegibles(buscarEmp).then((lista) => { if (vivo) setEmpresas({ q: buscarEmp, lista }); }).catch(() => { if (vivo) setEmpresas({ q: buscarEmp, lista: [] }); });
    return () => { vivo = false; };
  }, [buscarEmp]);
  const sugeridas = empresas && empresas.q === buscarEmp && !yaEstan.length ? empresas.lista : [];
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
  const agregar = async (companyId?: number) => {
    if (nuevo.trim().length < 2) return;
    setOcupado(true);
    try {
      const r = await http<{ nueva: boolean; opcion: Opcion }>('POST', '/produccion/opciones', { campo, nombre: nuevo.trim(), company_id: companyId });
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
      <p className="muted small" style={{ marginTop: -8 }}>Los de los desplegables de Producción, cada uno con su empresa y su nombre. El mail es a donde va el mail al impresor; el resto de los datos (dirección, contactos) se cargan en la empresa.</p>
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
                <button className="btn" disabled={ocupado || nuevo.trim().length < 2}><Icon name="plus" size={16} />{sugeridas.length ? 'Agregar como nueva' : 'Agregar'}</button>
              </form>
            )}
          </div>
          {puede && yaEstan.length > 0 && (
            <div className="pi-sugerencias muted small">Ya {yaEstan.length === 1 ? 'está' : 'están'} en la lista: {yaEstan.slice(0, 6).map((o, i) => <span key={o.option_id}>{i ? ', ' : ''}<button type="button" className="link-celda" onClick={() => { setQ(nuevo.trim()); setNuevo(''); }}>{o.empresa ?? o.nombre}</button></span>)}{yaEstan.length > 6 ? '…' : ''}</div>
          )}
          {puede && sugeridas.length > 0 && (
            <div className="panel pi-sugerencias">
              <div className="panel-head"><h3>¿Es alguna de estas empresas del Hub? <span className="muted small">Elegila para no duplicarla</span></h3></div>
              <div className="stack" style={{ gap: 4, padding: '0 16px 12px' }}>
                {sugeridas.map((e) => (
                  <div key={e.id} className="row" style={{ gap: 8 }}>
                    <span className="grow stack" style={{ gap: 2 }}><span>{e.nombre}</span><span className="select-sub"><DatosEmpresa e={e} campo={campo} /></span></span>
                    <button type="button" className="btn sm" disabled={ocupado} onClick={() => void agregar(e.id)}>Elegir</button>
                  </div>
                ))}
              </div>
            </div>
          )}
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
          <div className="table-wrap tabla-alta">
          <table className="grid pi-tabla">
            <thead><tr>{puede && <th className="check nosort" aria-label="Elegir" />}
              <th aria-sort={ariaSort(orden, 'nombre')}><ThOrden col="nombre" orden={orden} onOrden={setOrden}>Nombre</ThOrden></th>
              <th aria-sort={ariaSort(orden, 'mail')}><ThOrden col="mail" orden={orden} onOrden={setOrden}>Mail para Producción</ThOrden></th>
              <th className="numcol" aria-sort={ariaSort(orden, 'usos')}><ThOrden col="usos" orden={orden} onOrden={setOrden}>En productos</ThOrden></th>
              <th className="numcol" aria-sort={ariaSort(orden, 'abiertos')}><ThOrden col="abiertos" orden={orden} onOrden={setOrden}>Sin entregar</ThOrden></th>
            </tr></thead>
            <tbody>
              {filas.map((o) => (
                <tr key={o.option_id} className={sel.has(o.option_id) ? 'sel' : ''}>
                  {puede && <td className="check"><input type="checkbox" aria-label={`Elegir ${o.nombre}`} checked={sel.has(o.option_id)} onChange={() => alternar(o.option_id)} /></td>}
                  <td>{o.company_id ? <><Link to={recordUrl('company', o.company_id)}><NombreProveedor>{o.empresa ?? o.nombre}</NombreProveedor></Link>
                    {o.nombre_origen && claveMarca(o.nombre_origen) !== claveMarca(o.empresa ?? o.nombre) && <span className="muted small" title="Cómo figuraba antes en Producción"> (antes «{o.nombre_origen}»)</span>}</>
                    : <><NombreProveedor>{o.nombre}</NombreProveedor> <span className="muted small">(sin empresa)</span></>}</td>
                  <td>{o.company_id ? <MailCelda o={o} puede={puede} onGuardado={res.reload} /> : <span className="muted">—</span>}</td>
                  <td className="numcell">{o.usos}</td>
                  <td className="numcell">{o.abiertos || <span className="muted">—</span>}</td>
                </tr>
              ))}
              {!visibles.length && <tr><td colSpan={puede ? 5 : 4} className="muted vacio-tabla">{q.trim() ? `Ningún ${campo} con «${q.trim()}».` : `Todavía no hay ${PLURAL[campo].toLowerCase()}.`}</td></tr>}
            </tbody>
          </table>
          </div>
          <BarraPie onRecargar={res.reload} total={`${visibles.length === delCampo.length ? delCampo.length : `${visibles.length} de ${delCampo.length}`} ${PLURAL[campo].toLowerCase()}`} />
        </div>
      )}
    </div>
  );
}

// El «Mail para Producción» de la empresa. Si no tiene, se ve en gris a dónde va igual (su contacto o el mail de la empresa).
function MailCelda({ o, puede, onGuardado }: { o: Opcion; puede: boolean; onGuardado: () => void }) {
  const toast = useToast();
  const [editando, setEditando] = useState(false);
  const [valor, setValor] = useState('');
  const [guardando, setGuardando] = useState(false);
  const abrir = () => { setValor(o.mail_produccion ?? ''); setEditando(true); };
  const guardar = async (e?: FormEvent) => {
    e?.preventDefault();
    if (valor.trim() === (o.mail_produccion ?? '')) { setEditando(false); return; }
    setGuardando(true);
    try {
      await http('PUT', '/produccion/opciones/mail', { company_id: o.company_id, mail: valor.trim() });
      toast(valor.trim() ? `Listo: a ${o.empresa ?? o.nombre} le llega a ${valor.trim().toLowerCase()}` : `Sacado: va al contacto de ${o.empresa ?? o.nombre}`);
      setEditando(false); onGuardado();
    } catch (err) { toast((err as Error).message, true); }
    setGuardando(false);
  };
  if (editando) {
    return (
      <form className="row" style={{ gap: 4 }} onSubmit={guardar}>
        <input className="input sm" type="email" autoFocus value={valor} placeholder="mail@proveedor.com" aria-label={`Mail para Producción de ${o.empresa ?? o.nombre}`}
          onChange={(e) => setValor(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setEditando(false); }} disabled={guardando} />
        <button className="btn sm primary" disabled={guardando} aria-label="Guardar"><Icon name="check" size={14} /></button>
        <button type="button" className="btn sm ghost" onClick={() => setEditando(false)} aria-label="Cancelar"><Icon name="x" size={14} /></button>
      </form>
    );
  }
  const texto = o.mail_produccion
    ? <span>{o.mail_produccion}</span>
    : o.mail ? <span className="muted" title="No tiene «Mail para Producción»: va al de su contacto o al de la empresa">{o.mail} <span className="small">(contacto)</span></span>
      : <span className="muted">Sin mail</span>;
  return puede
    ? <button type="button" className="link-celda" onClick={abrir} title="Cambiar el mail para Producción">{texto}{!o.mail_produccion && <span className="small"> · Poner</span>}</button>
    : texto;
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
            <input type="radio" name={`q-${g.opciones.join()}`} checked={queda === id} onChange={() => setQueda(id)} />{o.nombre}{o.nombre_origen && o.nombre_origen !== o.nombre ? ` («${o.nombre_origen}»)` : ''} <span className="muted">({o.usos})</span>
          </label>
        ) : null;
      })}
      <button className="btn sm" disabled={ocupado} onClick={() => onCombinar(g.opciones, queda)}>Combinar</button>
    </div>
  );
}
