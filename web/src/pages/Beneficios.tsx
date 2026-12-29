import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Cargando, fmtDate, fmtMoney, http, Icon, useAsync, useToast, type CrmRecord } from '../lib';
import { Beta } from '../beta';
import { BotonAgregar, BotonIcono } from '../botones';
import { ChipBeneficio, Modal } from '../components';
import { ariaSort, filtrarPorTexto, ThOrden, totalTexto, useOrden } from '../tablas';
import { BarraPie } from '../vistas';
import { esBeneficio, type Persona } from '../beneficiosRegla';

// Beneficios al personal (docs/BENEFICIOS.md): la marca del pedido en su ficha y, en Configuración, lo que falta confirmar y la
// lista de quienes trabajan acá, con la que el Hub reconoce solo sus pedidos.
export interface Beneficio { beneficio: boolean; puede: boolean; a_confirmar?: boolean; automatico?: boolean; motivo?: string | null; con_logo?: boolean; quien?: string | null; at?: string | null; comercial_antes?: string | null }

export function BeneficioDelPedido({ record, b, onCambio }: { record: CrmRecord; b?: Beneficio; onCambio: (si: boolean) => Promise<void> }) {
  const [yendo, setYendo] = useState(false);
  const elegir = async (si: boolean) => { setYendo(true); await onCambio(si); setYendo(false); };
  if (esBeneficio(record.props.tipo_de_pedido)) {
    const detalle = b?.puede ? [b.automatico ? 'Lo reconoció el Hub' : b.quien ? `Lo marcó ${b.quien}` : '', b.comercial_antes ? `antes era de ${b.comercial_antes}` : ''].filter(Boolean).join(', ') : '';
    return <div className="beneficio-aviso small"><ChipBeneficio /><Beta de="beneficios" />{detalle && <span className="muted">{detalle}</span>}</div>;
  }
  if (!b?.a_confirmar) return null;
  return (
    <div className="beneficio-aviso small" role="group" aria-label="Beneficios al personal">
      <p>¿Es de Beneficios al personal? <span className="muted">{b.motivo}.</span></p>
      <button className="btn sm" disabled={yendo} onClick={() => void elegir(true)}>Sí, es de beneficios</button>
      <button className="btn ghost sm" disabled={yendo} onClick={() => void elegir(false)}>No</button>
    </div>
  );
}

interface Dudoso { id: number; name: string; fecha: string | null; monto: number | null; motivo: string | null; persona: string | null; comercial: string | null }
export function BeneficiosConfig() {
  const toast = useToast();
  const res = useAsync(() => http<{ personas: Persona[]; a_confirmar: Dudoso[]; pedidos: number }>('GET', '/beneficios'), []);
  const [q, setQ] = useState('');
  const [editar, setEditar] = useState<Partial<Persona> | null>(null);
  const [yendo, setYendo] = useState(0);
  const todas = res.data?.personas ?? [];
  const { filas, orden, setOrden } = useOrden(filtrarPorTexto(todas, q, (p) => [p.nombre, p.doc]), { nombre: (p) => p.nombre, doc: (p) => p.doc, desde: (p) => p.desde, hasta: (p) => p.hasta }, { col: 'nombre', dir: 'asc' }, 'beneficios-personas');
  const dudas = useOrden(res.data?.a_confirmar ?? [], { pedido: (d) => d.name, fecha: (d) => d.fecha, monto: (d) => d.monto, motivo: (d) => d.motivo }, { col: 'fecha', dir: 'desc' }, 'beneficios-confirmar');
  const decidir = async (d: Dudoso, si: boolean) => {
    setYendo(d.id);
    try { await http('PUT', `/records/order/${d.id}/beneficio`, { beneficio: si }); toast(si ? 'Pasó a Beneficios al personal' : 'Queda como un pedido común'); res.reload(); } catch (e) { toast((e as Error).message, true); }
    setYendo(0);
  };
  const quitar = async (p: Persona) => {
    if (!confirm(`¿Quitar a ${p.nombre}? Sus pedidos nuevos dejan de reconocerse; los que ya están no cambian. Si se fue, conviene cargarle la fecha de salida.`)) return;
    try { await http('DELETE', `/beneficios/personas/${p.id}`); res.reload(); } catch (e) { toast((e as Error).message, true); }
  };
  if (!res.data) return res.error ? <div className="empty plain" role="alert">{res.error}</div> : <Cargando />;
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="panel">
        <div className="panel-head"><h3>Beneficios al personal <Beta de="beneficios" /></h3></div>
        <div className="panel-body">
          <p className="small muted" style={{ margin: 0 }}>Los pedidos de quienes trabajan acá siguen el proceso de siempre, sin comercial y fuera de las ventas. El Hub los reconoce al entrar por el documento.
            Hay {res.data.pedidos.toLocaleString('es-AR')} {res.data.pedidos === 1 ? 'pedido separado' : 'pedidos separados'}: se ven en Pedidos, con el botón «Beneficios al personal».</p>
        </div>
      </div>
      {!!dudas.filas.length && <div className="panel">
        <div className="panel-head"><h3>Para confirmar</h3></div>
        <div className="table-wrap"><table className="grid">
          <thead><tr>
            <th aria-sort={ariaSort(dudas.orden, 'pedido')}><ThOrden col="pedido" orden={dudas.orden} onOrden={dudas.setOrden}>Pedido</ThOrden></th>
            <th aria-sort={ariaSort(dudas.orden, 'fecha')}><ThOrden col="fecha" orden={dudas.orden} onOrden={dudas.setOrden}>Fecha</ThOrden></th>
            <th className="numcol" aria-sort={ariaSort(dudas.orden, 'monto')}><ThOrden col="monto" orden={dudas.orden} onOrden={dudas.setOrden}>Total sin IVA</ThOrden></th>
            <th aria-sort={ariaSort(dudas.orden, 'motivo')}><ThOrden col="motivo" orden={dudas.orden} onOrden={dudas.setOrden}>Por qué</ThOrden></th><th className="nosort" aria-label="Decidir" /></tr></thead>
          <tbody>{dudas.filas.map((d) => <tr key={d.id}><td><Link to={`/orders/${d.id}`}>{d.name}</Link></td><td>{d.fecha ? fmtDate(d.fecha) : '—'}</td><td className="numcell num">{fmtMoney(d.monto) || '—'}</td>
            <td>{d.motivo}{d.comercial ? ` (${d.comercial})` : ''}</td>
            <td><span className="row" style={{ gap: 6, justifyContent: 'flex-end' }}><button className="btn sm" disabled={yendo === d.id} onClick={() => void decidir(d, true)}>Es de beneficios</button>
              <button className="btn ghost sm" disabled={yendo === d.id} onClick={() => void decidir(d, false)}>No</button></span></td></tr>)}</tbody>
        </table></div>
      </div>}
      <div className="panel">
        <div className="panel-head"><span className="row" style={{ gap: 8 }}><h3>Quiénes trabajan acá</h3><BotonAgregar onClick={() => setEditar({})}>Agregar</BotonAgregar></span>
          <div className="search a-la-derecha"><Icon name="search" /><input className="input" placeholder="Buscar nombre o documento…" aria-label="Buscar persona" value={q} onChange={(e) => setQ(e.target.value)} /></div></div>
        <div className="table-wrap tabla-alta"><table className="grid">
          <thead><tr>
            <th aria-sort={ariaSort(orden, 'nombre')}><ThOrden col="nombre" orden={orden} onOrden={setOrden}>Nombre</ThOrden></th>
            <th aria-sort={ariaSort(orden, 'doc')}><ThOrden col="doc" orden={orden} onOrden={setOrden}>Documento</ThOrden></th>
            <th aria-sort={ariaSort(orden, 'desde')}><ThOrden col="desde" orden={orden} onOrden={setOrden}>Entró</ThOrden></th>
            <th aria-sort={ariaSort(orden, 'hasta')}><ThOrden col="hasta" orden={orden} onOrden={setOrden}>Se fue</ThOrden></th><th className="nosort" aria-label="Acciones" /></tr></thead>
          <tbody>
            {filas.map((p) => <tr key={p.id}><td>{p.nombre}</td><td className="num">{p.doc ?? <span className="muted">Falta</span>}</td><td>{p.desde ? fmtDate(p.desde) : '—'}</td><td>{p.hasta ? fmtDate(p.hasta) : '—'}</td>
              <td><span className="row" style={{ gap: 2, justifyContent: 'flex-end' }}><BotonIcono icono="edit" chico titulo={`Editar a ${p.nombre}`} onClick={() => setEditar(p)} /><BotonIcono icono="x" chico titulo={`Quitar a ${p.nombre}`} onClick={() => void quitar(p)} /></span></td></tr>)}
            {!filas.length && <tr><td colSpan={5} className="vacio-tabla">{q ? `Nadie con «${q}».` : 'Todavía no hay nadie: sin esta lista, el Hub no reconoce los pedidos nuevos.'}</td></tr>}
          </tbody></table></div>
      </div>
      <BarraPie total={totalTexto(filas.length, todas.length, 'persona', 'personas')} onRecargar={res.reload} />
      {editar && <EditarPersona p={editar} onClose={() => setEditar(null)} onListo={() => { setEditar(null); res.reload(); }} />}
    </div>
  );
}

function EditarPersona({ p, onClose, onListo }: { p: Partial<Persona>; onClose: () => void; onListo: () => void }) {
  const toast = useToast();
  const [v, setV] = useState({ nombre: p.nombre ?? '', doc: p.doc ?? '', desde: p.desde ?? '', hasta: p.hasta ?? '' });
  const [yendo, setYendo] = useState(false);
  const guardar = async () => {
    setYendo(true);
    try { await http('POST', '/beneficios/personas', { personas: [{ ...(p.id ? { id: p.id } : {}), ...v }] }); onListo(); } catch (e) { toast((e as Error).message, true); setYendo(false); }
  };
  const campo = (k: keyof typeof v, etiqueta: string, extra = {}) => <label className="field">{etiqueta}<input className="input" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} {...extra} /></label>;
  return (
    <Modal title={p.id ? 'Editar persona' : 'Agregar persona'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button>
      <button className="btn primary" disabled={yendo || !v.nombre.trim()} onClick={() => void guardar()}>Guardar</button></>}>
      <div className="stack" style={{ gap: 12 }}>
        {campo('nombre', 'Nombre y apellido', { autoFocus: true, maxLength: 120 })}
        {campo('doc', 'DNI o CUIL', { inputMode: 'numeric', maxLength: 14 })}
        {campo('desde', 'Entró (opcional)', { type: 'date' })}
        {campo('hasta', 'Se fue (si ya no trabaja acá)', { type: 'date' })}
      </div>
    </Modal>
  );
}
