import { useState } from 'react';
import { Link } from 'react-router-dom';
import { fmtDate, fmtFechaCorta, http, propOf, recordUrl, useAsync, useMeta, useToast, type CrmRecord, type Filter } from '../lib';
import { Beta } from '../beta';
import { ChipFiltro } from '../botones';
import { EstadoCliente, Modal, RecordPicker } from '../components';
import { tieneSeccion } from '../../../src/empresa';
import { Pop } from './QuickFilters';

// Tipo de cliente de cada pedido (docs/TIPO-DE-CLIENTE.md, src/worker/tipoCliente.ts): el recuadro de la ficha con «Corregir», las celdas de
// la lista y sus dos filtros. Lo calcula el servidor.

const TIPOS = ['Nuevo', 'Recuperado', 'Ya activo'], TODOS = [...TIPOS, 'No se sabe'];
interface Respuesta {
  tipo: string | null; automatico: string; desde: string; vino_de_darwin: boolean; puede: boolean;
  anterior: { fecha: string; dias: number; pedido: string | null; pedido_id: number | null; empresa: string; empresa_id: number | null; otra: boolean; vendedor: string | null; unidad: string | null } | null;
  a_mano: { motivo: string; empresa: string | null; quien: string | null; at: string } | null;
}

// «12 días antes», «5 meses antes», «1 año y 8 meses antes».
export function antes(dias: number) {
  const s = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;
  if (dias < 60) return `${s(dias, 'día', 'días')} antes`;
  const meses = Math.round(dias / 30.44), a = Math.floor(meses / 12), m = meses % 12;
  return `${[a ? s(a, 'año', 'años') : '', m ? s(m, 'mes', 'meses') : ''].filter(Boolean).join(' y ')} antes`;
}

function porQue(d: Respuesta) {
  const quien = d.anterior?.otra ? d.anterior.empresa : 'La empresa';
  return d.automatico === 'Ya activo' ? `${quien} compró en los 12 meses anteriores`
    : d.automatico === 'Recuperado' ? `${quien} llevaba más de 12 meses sin comprar`
      : d.automatico === 'Nuevo' ? 'Ni la empresa ni su grupo habían comprado' : 'El pedido no dice de qué empresa es';
}

export function TipoClienteCard({ record, onChange }: { record: CrmRecord; onChange?: () => void }) {
  const res = useAsync(() => http<Respuesta>('GET', `/records/order/${record.id}/tipo-cliente`), [record.id, record.props.tipo_de_cliente, record.props.compra_anterior, record.updated_at]);
  const [corrige, setCorrige] = useState(false);
  const d = res.data;
  if (!d?.tipo) return null;
  const a = d.anterior, fila = (label: string, value: React.ReactNode) => <div className="compras-row"><span className="muted">{label}</span><span>{value}</span></div>;
  const nombre = a && `${a.pedido ? `PDV ${a.pedido}` : 'Factura'}${a.otra && d.a_mano ? ` · ${a.empresa}` : ''}`;
  return (
    <div className="panel tipo-cliente">
      <div className="panel-head"><h3>Tipo de cliente <Beta de="tipo-cliente" /></h3><EstadoCliente value={d.tipo} /></div>
      <div className="panel-body compras">
        {fila('Por qué', d.a_mano ? d.a_mano.motivo : porQue(d))}
        {d.a_mano && fila('Lo corrigió', `${d.a_mano.quien ?? 'Alguien'} · ${fmtFechaCorta(d.a_mano.at)}`)}
        {a && fila('Compra anterior', <>{a.pedido_id ? <Link to={recordUrl('order', a.pedido_id)}>{nombre}</Link> : nombre}<span className="muted"> · {fmtFechaCorta(a.fecha)}</span></>)}
        {a && (a.vendedor || a.unidad) && fila('Lo atendía', [a.vendedor, a.unidad].filter(Boolean).join(' · '))}
        {d.vino_de_darwin && fila('Vino de Darwin', `Consultó el ${fmtFechaCorta(d.desde)}`)}
        {d.puede && <button type="button" className="btn sm" style={{ justifySelf: 'start', marginTop: 4 }} onClick={() => setCorrige(true)}>Corregir</button>}
      </div>
      {corrige && <Corregir id={record.id} d={d} onClose={() => setCorrige(false)} onListo={() => { setCorrige(false); res.reload(); onChange?.(); }} />}
    </div>
  );
}

function Corregir({ id, d, onClose, onListo }: { id: number; d: Respuesta; onClose: () => void; onListo: () => void }) {
  const toast = useToast();
  const [tipo, setTipo] = useState(TIPOS.includes(d.tipo!) ? d.tipo! : '');
  const [motivo, setMotivo] = useState(d.a_mano?.motivo ?? '');
  const [empresa, setEmpresa] = useState<{ id: number; name: string } | null>(null);
  const [yendo, setYendo] = useState(false);
  const mandar = async (body: Record<string, unknown>, aviso: string) => {
    setYendo(true);
    try { await http('PUT', `/records/order/${id}/tipo-cliente`, body); toast(aviso); onListo(); } catch (e) { toast((e as Error).message, true); setYendo(false); }
  };
  return (
    <Modal title="Corregir el tipo de cliente" onClose={onClose} footer={<>
      {d.a_mano && <button type="button" className="btn" disabled={yendo} onClick={() => void mandar({ automatico: true }, 'Vuelve a calcularlo el Hub')}>Volver al automático</button>}
      <button type="button" className="btn primary" disabled={yendo || !tipo || !motivo.trim()} onClick={() => void mandar({ tipo, motivo, empresa_id: tipo === 'Nuevo' ? undefined : empresa?.id }, 'Tipo de cliente corregido')}>Guardar</button>
    </>}>
      <div className="stack" style={{ gap: 14 }}>
        <div className="seg" role="group" aria-label="Tipo de cliente">
          {TIPOS.map((t) => <button key={t} type="button" className={tipo === t ? 'on' : ''} aria-pressed={tipo === t} onClick={() => setTipo(t)}>{t}</button>)}
        </div>
        <label className="stack" style={{ gap: 4 }}><span className="small muted">Por qué (obligatorio)</span>
          <input className="input" value={motivo} maxLength={300} placeholder="Ej. es una empresa del mismo grupo" onChange={(e) => setMotivo(e.target.value)} /></label>
        {tipo !== 'Nuevo' && (
          <div className="stack" style={{ gap: 4 }}><span className="small muted">Empresa que ya compraba (opcional)</span>
            {empresa ? <div className="row" style={{ gap: 8 }}><span>{empresa.name}</span><button type="button" className="btn sm ghost" onClick={() => setEmpresa(null)}>Cambiar</button></div>
              : <ElegirEmpresa actual={d.a_mano?.empresa ?? null} onPick={setEmpresa} />}
          </div>
        )}
      </div>
    </Modal>
  );
}
function ElegirEmpresa({ actual, onPick }: { actual: string | null; onPick: (e: { id: number; name: string }) => void }) {
  const [abierto, setAbierto] = useState(false);
  if (!abierto) return <div className="row" style={{ gap: 8 }}>{actual && <span className="muted">Estaba {actual}</span>}<button type="button" className="btn sm" onClick={() => setAbierto(true)}>Elegir la empresa</button></div>;
  // También las de otra comercial: es el caso típico. Solo se ve el nombre (alcance.ts).
  return <RecordPicker type="company" todas placeholder="Buscar la empresa…" onPick={(r) => onPick({ id: r.id, name: r.name })} />;
}

// ---------- La lista de Pedidos ----------

export function CeldaTipoCliente({ r }: { r: CrmRecord }) {
  const p = r.props;
  if (!p.tipo_de_cliente) return <td><span className="muted">—</span></td>;
  return <td title={p.compra_anterior ? `Compra anterior: ${fmtDate(p.compra_anterior)}${p.compra_anterior_de ? `, por ${p.compra_anterior_de}` : ''}${p.lo_atendia ? `. Lo atendía ${p.lo_atendia}` : ''}` : undefined}>
    <span className="row" style={{ gap: 6, flexWrap: 'nowrap' }}><EstadoCliente value={String(p.tipo_de_cliente)} />{p.tipo_de_cliente_a_mano === 'true' && <span className="small muted">a mano</span>}</span></td>;
}
export function CeldaCompraAnterior({ r }: { r: CrmRecord }) {
  const p = r.props, f = String(p.compra_anterior ?? ''), del = String(p.fecha_pedido ?? '').slice(0, 10);
  if (!f) return <td><span className="muted">—</span></td>;
  const dias = del ? Math.round((Date.parse(del) - Date.parse(f)) / 86_400_000) : null;
  return <td title={fmtDate(f)}>{dias != null && dias > 0 ? antes(dias) : fmtFechaCorta(f)}{p.compra_anterior_de && <span className="muted">, por {String(p.compra_anterior_de)}</span>}</td>;
}

// Van como un filtro más de la vista, así se guardan y se combinan con los otros.
const esTipo = (f: Filter) => f.prop === 'tipo_de_cliente' && f.op === 'in';
const esDarwin = (f: Filter) => f.prop === 'vino_de_darwin' && f.op === 'eq' && f.value === 'true';
const con = (groups: Filter[][], es: (f: Filter) => boolean, f: Filter | null) => {
  const sin = groups.map((g) => g.filter((x) => !es(x))).filter((g) => g.length);
  return !f ? sin : sin.length ? sin.map((g) => [...g, f]) : [[f]];
};
export function FiltrosTipoCliente({ groups, onChange }: { groups: Filter[][]; onChange: (g: Filter[][]) => void }) {
  const { meta } = useMeta();
  if (!tieneSeccion('deals') || !propOf(meta, 'order', 'tipo_de_cliente')) return null;   // en Soutex no se calcula
  const v = (groups.flat().find(esTipo)?.values ?? []) as string[], darwin = groups.flat().some(esDarwin);
  const poner = (l: string[]) => onChange(con(groups, esTipo, l.length ? { prop: 'tipo_de_cliente', op: 'in', values: l } : null));
  return <>
    <Pop label={<>{v.length ? `Tipo de cliente: ${v.join(', ')}` : 'Tipo de cliente'}<Beta de="tipo-cliente" /></>} on={v.length > 0}>
      {() => (
        <div className="stack" style={{ gap: 0 }}>
          {TODOS.map((t) => <label key={t} className="opt"><input type="checkbox" checked={v.includes(t)} onChange={() => poner(TODOS.filter((x) => (x === t ? !v.includes(t) : v.includes(x))))} /><EstadoCliente value={t} /></label>)}
          <div className="small muted" style={{ padding: '4px 10px', maxWidth: 260 }}>Según lo que la empresa y su grupo compraron antes. Ya activo: en los 12 meses anteriores.</div>
          {v.length > 0 && <button type="button" className="btn sm ghost" style={{ alignSelf: 'flex-start', marginTop: 4 }} onClick={() => poner([])}>Cualquiera</button>}
        </div>
      )}
    </Pop>
    <div className="qf"><ChipFiltro on={darwin} onClick={() => onChange(con(groups, esDarwin, darwin ? null : { prop: 'vino_de_darwin', op: 'eq', value: 'true' }))}
      title="Pedidos de un negocio que empezó con una conversación en Darwin">Vino de Darwin</ChipFiltro></div>
  </>;
}
