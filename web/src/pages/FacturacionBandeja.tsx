import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { http, useAsync, useToast, fmtMoney, fmtDate, Cargando, recordUrl, Icon } from '../lib';
import { FiltroPeriodo, isoDia, limitesPeriodo, type Periodo } from '../Fecha';
import { filaClic } from '../botones';
import { ThCol, useOrden, filtrarPorTexto, totalTexto } from '../tablas';
import { BarraPie } from '../vistas';

// Bandeja «Facturación» (src/worker/facturacion.ts → bandeja; pedido de Rodrigo del 15/12/2026: «no termino de entender si hay
// pendientes»). Todas las facturas en curso en una pantalla, cada una con quién tiene la pelota. Arriba, «Te toca»: lo que
// hace quien mira. Quien aprueba puede aprobar de una las que no tienen nada que frene; las demás, desde el pedido.
// «Emitidas» y «Todas» traen además todas las facturas ya emitidas (17/12/2026, Ro: «no veo todas las facturas que ya están
// aprobadas pasadas»), también las hechas directo en Finnegans, con filtro de fechas (arranca en todas, regla del 16/12).

type Grupo = 'me_toca' | 'aprobacion' | 'agente' | 'en_espera' | 'emitidas' | 'error';
interface ItemBandeja {
  id: number | string; record_id: number; pedido: string; grupo: Grupo; estado: string; pelota: string; letra: string | null; total: number | null;
  solicitada_por: string | null; desde: string; factura: string | null; directa: boolean; con_alertas: boolean; lote: { huella: string | null } | null;
  fecha?: string | null; origen?: 'hub' | 'finnegans';
}
interface Bandeja { cuantos: Record<Grupo, number>; me_toca: number; puede_aprobar: boolean; items: ItemBandeja[]; emitidas?: { total: number; mostradas: number } }
const PERIODOS = ['hoy', 'semana', 'mes', 'mes_pasado', 'ultimos30', 'ultimos90', 'anio', 'anio_pasado'];

const GRUPOS: Array<{ id: Grupo | 'todas'; label: string }> = [
  { id: 'me_toca', label: 'Te toca' },
  { id: 'aprobacion', label: 'Esperando aprobación' },
  { id: 'agente', label: 'Con el agente' },
  { id: 'en_espera', label: 'En espera' },
  { id: 'emitidas', label: 'Emitidas' },
  { id: 'error', label: 'Con error' },
  { id: 'todas', label: 'Todas' },
];
const COLOR: Record<Grupo, string> = {
  me_toca: 'var(--ui-warning-ink, #b45309)', aprobacion: 'var(--ui-muted-ink, #6b7280)', agente: 'var(--ui-info-ink, #2563eb)',
  en_espera: 'var(--ui-muted-ink, #6b7280)', emitidas: 'var(--ui-positive-ink, #15803d)', error: 'var(--ui-negative-ink, #b91c1c)',
};

// Emitidas que no vinieron (más de las que trae el servidor sin fechas).
const cortadasDe = (d: Bandeja) => (d.emitidas ? d.emitidas.total - d.emitidas.mostradas : 0);

// «hace 5 min», «hace 3 h», «hace 2 días»: cuánto lleva así.
function hace(iso: string) {
  const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  return h < 24 ? `hace ${h} h` : `hace ${Math.round(h / 24)} ${Math.round(h / 24) === 1 ? 'día' : 'días'}`;
}

export default function FacturacionBandejaPage() {
  // Fecha de las emitidas (de la factura): va al servidor; las en curso no se filtran por fecha.
  const [periodo, setPeriodo] = useState<Periodo>(null);
  const lim = limitesPeriodo(periodo, isoDia(new Date()));
  const qs = lim ? `?desde=${lim.desde}&hasta=${lim.hasta}` : '';
  const res = useAsync(() => http<Bandeja>('GET', `/facturacion/bandeja${qs}`), [qs]);
  const nav = useNavigate();
  const toast = useToast();
  const d = res.data;
  // Arranca en «Te toca» si hay algo; si no, en todas.
  const [grupo, setGrupo] = useState<Grupo | 'todas' | null>(null);
  const actual = grupo ?? (d && d.me_toca ? 'me_toca' : 'todas');
  const delGrupo = (d?.items ?? []).filter((i) => actual === 'todas' || i.grupo === actual);
  // Tabla (docs/TABLAS.md): buscador, orden por columna (guardado) y el total en la barra de abajo.
  const [q, setQ] = useState('');
  const visibles = filtrarPorTexto(delGrupo, q, (i) => [i.pedido, i.pelota, i.factura, i.letra, i.solicitada_por]);
  const { filas: items, orden, setOrden } = useOrden(visibles, {
    pedido: (i) => i.pedido, estado: (i) => i.pelota, factura: (i) => i.factura ?? i.letra, total: (i) => i.total, pidio: (i) => i.solicitada_por,
    desde: (i) => i.fecha ?? i.desde,
  }, null, 'facturacion-bandeja');
  const enLote = items.filter((i) => i.lote);
  const [marcadas, setMarcadas] = useState<Set<number | string>>(new Set());
  const [ocupado, setOcupado] = useState(false);
  const elegidas = enLote.filter((i) => marcadas.has(i.id));

  const conFecha = actual === 'emitidas' || actual === 'todas';
  const cortadas = d ? cortadasDe(d) : 0;

  async function aprobarLote() {
    setOcupado(true);
    try {
      const r = await http<{ aprobadas: number; resultados: Array<{ id: number; ok: boolean; error?: string }> }>('POST', '/facturacion/aprobar-lote',
        { items: elegidas.map((i) => ({ id: i.id, huella: i.lote!.huella })) });
      const mal = r.resultados.filter((x) => !x.ok);
      toast(mal.length ? `Aprobadas ${r.aprobadas}. ${mal.length} no: ${mal[0].error}` : `Aprobadas ${r.aprobadas}: el agente las emite ahora.`, mal.length > 0);
      setMarcadas(new Set());
      res.reload();
    } catch (e) { toast((e as Error).message, true); } finally { setOcupado(false); }
  }

  return (
    <div className="content">
      <div className="page-head"><h1>Facturación</h1></div>
      <div className="tabs" role="tablist">
        {GRUPOS.map((g) => {
          const n = g.id === 'todas' ? (d ? d.items.length + cortadasDe(d) : 0) : d?.cuantos[g.id];
          return (
            <button key={g.id} role="tab" aria-selected={actual === g.id} className={`tab${actual === g.id ? ' on' : ''}`} onClick={() => setGrupo(g.id)}>
              {g.label}{n ? <span className={`count${g.id === 'me_toca' ? ' badge' : ''}`} style={{ marginLeft: 6 }}>{n}</span> : null}
            </button>
          );
        })}
      </div>
      {res.error && <div className="aviso warn small" style={{ marginTop: 12 }}>{res.error} <button className="btn small" onClick={() => res.reload()}>Reintentar</button></div>}
      {!d && !res.error && <Cargando />}
      {d && d.puede_aprobar && enLote.length > 0 && (
        <div className="row" style={{ gap: 8, marginTop: 12, alignItems: 'center' }}>
          <span className="small muted">{enLote.length === 1 ? '1 propuesta sin nada para mirar' : `${enLote.length} propuestas sin nada para mirar`}: se pueden aprobar de una.</span>
          <button className="btn small" onClick={() => setMarcadas(elegidas.length === enLote.length ? new Set() : new Set(enLote.map((i) => i.id)))}>
            {elegidas.length === enLote.length ? 'Ninguna' : 'Marcar todas'}</button>
          <button className="btn primary small" disabled={!elegidas.length || ocupado} onClick={aprobarLote}>
            {ocupado ? 'Aprobando…' : `Aprobar y emitir${elegidas.length ? ` (${elegidas.length})` : ''}`}</button>
        </div>
      )}
      {d && (delGrupo.length > 0 || conFecha) && (
        <div className="toolbar" style={{ marginTop: 12, gap: 8 }}>
          {conFecha && <FiltroPeriodo label="Fecha de factura" cualquiera claves={PERIODOS} valor={periodo} onChange={setPeriodo} />}
          {delGrupo.length > 0 && <div className="search"><Icon name="search" /><input className="input" placeholder="Buscar pedido, factura o quién pidió…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar en facturación" /></div>}
        </div>
      )}
      {d && conFecha && cortadas > 0 && <div className="aviso small" style={{ marginTop: 8 }}>Se ven las {d.emitidas!.mostradas} facturas más nuevas de {d.emitidas!.total}: elegí fechas para ver las anteriores.</div>}
      {d && !items.length && <div className="empty plain" style={{ marginTop: 12 }}>{q.trim() && delGrupo.length ? `Nada con «${q.trim()}».` : actual === 'me_toca' ? 'No tenés nada pendiente de facturación.' : actual === 'emitidas' && periodo ? 'No hay facturas emitidas en esas fechas.' : 'Nada por acá.'}</div>}
      {items.length > 0 && (
        <div className="table-wrap tabla-alta" style={{ marginTop: 12 }}>
          <table className="grid">
            <thead><tr>
              {d?.puede_aprobar && enLote.length > 0 && <th className="nosort" style={{ width: 28 }} />}
              <ThCol col="pedido" orden={orden} onOrden={setOrden}>Pedido</ThCol><ThCol col="estado" orden={orden} onOrden={setOrden}>En qué está</ThCol>
              <ThCol col="factura" orden={orden} onOrden={setOrden}>Factura</ThCol><ThCol col="total" orden={orden} onOrden={setOrden} num>Total</ThCol>
              <ThCol col="pidio" orden={orden} onOrden={setOrden}>Pidió</ThCol><ThCol col="desde" orden={orden} onOrden={setOrden} titulo="Ordenar por fecha (las emitidas, por la fecha de la factura)">{actual === 'emitidas' ? 'Fecha' : 'Desde'}</ThCol>
            </tr></thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.id} className="fila-clic" {...filaClic(() => nav(recordUrl('order', i.record_id)))}>
                  {d?.puede_aprobar && enLote.length > 0 && (
                    <td onClick={(e) => e.stopPropagation()}>
                      {i.lote && <input type="checkbox" aria-label={`Aprobar ${i.pedido}`} checked={marcadas.has(i.id)}
                        onChange={(e) => { const s = new Set(marcadas); if (e.target.checked) s.add(i.id); else s.delete(i.id); setMarcadas(s); }} />}
                    </td>
                  )}
                  <td><b>{i.pedido}</b></td>
                  <td><span style={{ color: COLOR[i.grupo], fontWeight: i.grupo === 'me_toca' ? 600 : undefined }}>{i.pelota}</span>
                    {i.con_alertas && i.grupo === 'me_toca' && <div className="small muted">Tiene algo para mirar: abrilo.</div>}</td>
                  <td className="small">{i.factura ?? i.letra ?? ''}{i.directa && <div className="muted">sin aprobación</div>}</td>
                  <td className="numcell">{i.total ? fmtMoney(i.total) : ''}</td>
                  <td className="small">{i.solicitada_por ?? ''}</td>
                  <td className="small muted">{i.grupo === 'emitidas' ? fmtDate(i.fecha ?? i.desde) : hace(i.desde)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {d && <BarraPie onRecargar={res.reload} total={totalTexto(visibles.length, delGrupo.length, 'factura', 'facturas')} />}
    </div>
  );
}
