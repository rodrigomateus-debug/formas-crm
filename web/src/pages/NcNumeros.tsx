import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { http, qs, useAsync, Cargando } from '../lib';

// No conformidades, parte 5 (P6; src/worker/ncNumeros.ts): los números, en la pestaña «Números», en Analíticas y en el
// Inicio. Cada persona ve los de las no conformidades que ve.

export interface NumerosNc {
  periodo: { desde: string; hasta: string }; nuevas: number; costo: number; cerradas: number; resueltas: number; dias_para_resolver: number | null;
  pedidos: number; cada_100_pedidos: number | null; abiertas: number; en_verificacion: number; vencidas: number;
  por_severidad: Cuenta[]; por_causa: Cuenta[]; por_origen: Cuenta[]; por_area: Cuenta[]; se_repiten: Cuenta[]; por_etapa: Cuenta[];
  graves_atrasadas: Atrasada[]; mias_atrasadas: Atrasada[];
}
type Cuenta = { nombre: string; n: number };
type Atrasada = { id: number; codigo: string; cliente: string | null; severidad: string | null; etapa: string | null; vence: string | null; atraso: number; responsable: string | null };

const hoyBA = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const restarDias = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const pesos = (x: number) => `$ ${x.toLocaleString('es-AR', { maximumFractionDigits: 0 })}`;
const ddmm = (d: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '');
const PERIODOS: Array<{ k: string; l: string; rango: () => [string, string] }> = [
  { k: 'mes', l: 'Este mes', rango: () => [`${hoyBA().slice(0, 7)}-01`, hoyBA()] },
  { k: 'pasado', l: 'El mes pasado', rango: () => { const p = restarDias(`${hoyBA().slice(0, 7)}-01`, 1); return [`${p.slice(0, 7)}-01`, p]; } },
  { k: '90', l: 'Últimos 90 días', rango: () => [restarDias(hoyBA(), 89), hoyBA()] },
  { k: 'anio', l: 'Este año', rango: () => [`${hoyBA().slice(0, 4)}-01-01`, hoyBA()] },
];

function Barras({ titulo, filas }: { titulo: string; filas: Cuenta[] }) {
  const max = Math.max(1, ...filas.map((f) => f.n));
  return (
    <div className="panel">
      <div className="panel-head"><h2>{titulo}</h2></div>
      {filas.length ? filas.slice(0, 8).map((f) => (
        <div key={f.nombre} className="nc-barra"><span className="ellipsis">{f.nombre}</span><span className="nc-barra-fondo"><span style={{ width: `${(f.n / max) * 100}%` }} /></span><b>{f.n}</b></div>
      )) : <div className="empty">Nada en el período.</div>}
    </div>
  );
}

export function ListaAtrasadas({ items, vacio }: { items: Atrasada[]; vacio: string }) {
  return items.length ? <>{items.map((a) => (
    <Link key={a.id} to={`/no-conformidades?nc=${a.id}`} className="assoc-item">
      <div className="grow"><div className="ellipsis"><b>{a.codigo}</b>{a.cliente ? ` · ${a.cliente}` : ''}</div>
        <div className="small muted">{a.etapa ? `Para ${a.etapa}` : ''}{a.responsable ? ` · ${a.responsable}` : ' · sin responsable'}</div></div>
      <span className="small bad-text" title={`Venció el ${ddmm(a.vence)}`}>{a.severidad ? `${a.severidad} · ` : ''}{a.atraso} {a.atraso === 1 ? 'día' : 'días'}</span>
    </Link>
  ))}</> : <div className="empty">{vacio}</div>;
}

export function NcNumerosPanel() {
  const [per, setPer] = useState('mes');
  const [desde, hasta] = useMemo(() => (PERIODOS.find((p) => p.k === per) ?? PERIODOS[0]).rango(), [per]);
  const res = useAsync(() => http<NumerosNc>('GET', `/no-conformidades/numeros${qs({ desde, hasta })}`), [desde, hasta]);
  const d = res.data;
  return (
    <div className="stack">
      <div className="row wrap">{PERIODOS.map((p) => <button key={p.k} type="button" className={`chip${per === p.k ? ' on' : ''}`} onClick={() => setPer(p.k)}>{p.l}</button>)}
        <span className="small muted">{ddmm(desde)} al {ddmm(hasta)}</span></div>
      {res.error && <p className="bad-text">{res.error}</p>}
      {!d && !res.error && <Cargando />}
      {d && <>
        <div className="kpis">
          <div className="panel kpi"><div className="label">Nuevas</div><div className="value">{d.nuevas}</div>
            <div className="small muted">{d.cada_100_pedidos != null ? `${d.cada_100_pedidos.toLocaleString('es-AR')} cada 100 pedidos` : 'sin pedidos en el período'}</div></div>
          <div className="panel kpi"><div className="label">Costo</div><div className="value">{pesos(d.costo)}</div><div className="small muted">de las cargadas en el período</div></div>
          <div className="panel kpi"><div className="label">Resueltas</div><div className="value">{d.resueltas}</div>
            <div className="small muted">{d.dias_para_resolver != null ? `en ${d.dias_para_resolver.toLocaleString('es-AR')} días hábiles promedio` : ''}</div></div>
          <div className="panel kpi"><div className="label">Abiertas hoy</div><div className="value">{d.abiertas}</div><div className="small muted">{d.en_verificacion} en verificación</div></div>
          <div className="panel kpi"><div className="label">Vencidas hoy</div><div className={`value${d.vencidas ? ' overdue' : ''}`}>{d.vencidas}</div>
            <Link className="small" to="/no-conformidades">Ver la lista</Link></div>
        </div>
        <div className="grid-2">
          <div className="panel"><div className="panel-head"><h2>Graves y críticas atrasadas</h2></div><ListaAtrasadas items={d.graves_atrasadas} vacio="Ninguna atrasada." /></div>
          <Barras titulo="Causas que se repiten" filas={d.se_repiten} />
          <Barras titulo="Por causa" filas={d.por_causa} />
          <Barras titulo="Dónde se originaron" filas={d.por_origen} />
          <Barras titulo="Por severidad" filas={d.por_severidad} />
          <Barras titulo="Abiertas, por paso" filas={d.por_etapa} />
        </div>
      </>}
    </div>
  );
}

// Para el Inicio: las atrasadas de la persona (o, en Dirección, las graves y críticas atrasadas). Sin nada, no se muestra.
export function NcInicio({ direccion = false }: { direccion?: boolean }) {
  const res = useAsync(() => http<NumerosNc>('GET', '/no-conformidades/numeros').catch(() => null), []);
  const d = res.data;
  const items = d ? (direccion ? d.graves_atrasadas : d.mias_atrasadas) : [];
  if (!d || !items.length) return null;
  return (
    <div className="panel">
      <div className="panel-head"><h2>{direccion ? 'No conformidades graves atrasadas' : 'Tus no conformidades atrasadas'}</h2><Link to="/no-conformidades" className="small">Todas</Link></div>
      <ListaAtrasadas items={items.slice(0, 6)} vacio="" />
    </div>
  );
}
