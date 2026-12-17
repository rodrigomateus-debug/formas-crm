import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { http, qs, useAsync, fmtMoney, recordUrl } from '../lib';
import { plural } from './Periodo';

// «EOS - KPIs» (pedido de Rodrigo del 17/12/2026): una fila de tarjetas con números arriba de todo del Inicio. EosTarjetas es
// el bloque genérico (título, unidad y tarjetas); EosComercial, el del Inicio comercial de Formas Shop y NoEstres (eos.ts).

export interface Tarjeta { label: string; value: ReactNode; sub?: ReactNode; title?: string }

export function EosTarjetas({ unidad, tarjetas, pie, cargando }: { unidad?: string; tarjetas: Tarjeta[]; pie?: ReactNode; cargando?: boolean }) {
  return (
    <section className="eos" aria-label={`EOS - KPIs${unidad ? ` ${unidad}` : ''}`}>
      <div className="eos-head"><h2>EOS - KPIs</h2>{unidad && <span className="eos-unidad">{unidad}</span>}{cargando && <span className="small muted">cargando…</span>}</div>
      <div className="kpis eos-kpis">
        {tarjetas.map((t) => (
          <div key={t.label} className="panel kpi" title={t.title}>
            <div className="label">{t.label}</div><div className="value">{t.value}</div>{t.sub != null && <div className="small muted">{t.sub}</div>}
          </div>
        ))}
      </div>
      {pie}
    </section>
  );
}

interface Bloque {
  unidad: 'shop' | 'noestres'; nombre: string; desde: string; hasta: string;
  estimacion: {
    monto: number; negocios: number; abiertos: number; sin_historial: number;
    sin_monto: { n: number; aporte: number; ticket: number | null };
    atipicos: { n: number; monto: number; tope: number | null; negocios: Array<{ id: number; name: string; amount: number }> };
    negocios_top: Array<{ id: number; name: string; amount: number; monto_estimado: boolean; p7: number; esperado: number }>;
  };
  pedidos: { n: number; monto: number };
  semana_anterior: { n: number; monto: number; desde: string; hasta: string };
}

const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const plata = (n: number) => fmtMoney(n) || '$ 0';

// owner: «me», «all» o un id (como /dashboard/vendedora). unidades: filtro de unidades del Inicio (vacío: las de la persona).
// onBloques: cuántos bloques mostró (el Inicio de Ventas esconde su «Estimado próximos 7 días», que ya está acá).
export function EosComercial({ owner, unidades, onBloques }: { owner: string; unidades?: string; onBloques?: (n: number) => void }) {
  const res = useAsync(() => http<{ unidades: Bloque[] }>('GET', `/dashboard/eos${qs({ owner, unidades })}`).then((r) => { onBloques?.(r.unidades.length); return r; }), [owner, unidades]);
  const bloques = res.data?.unidades ?? [];
  if (res.error || (!res.loading && !bloques.length)) return null;
  return <>{bloques.map((b) => <EosBloque key={b.unidad} b={b} />)}</>;
}

function EosBloque({ b }: { b: Bloque }) {
  const e = b.estimacion, a = b.semana_anterior;
  const top = e.negocios_top.map((n) => `${n.name}: ${Math.round(n.p7 * 100)} % de ${plata(n.amount)}${n.monto_estimado ? ' (ticket típico)' : ''} = ${plata(n.esperado)}`).join('\n');
  return (
    <EosTarjetas unidad={b.nombre} tarjetas={[
      { label: 'Estimación de ventas próximos 7 días', value: plata(e.monto),
        sub: <>{plural(e.negocios, 'negocio', 'negocios')} con chance{e.atipicos.n ? <> · {plural(e.atipicos.n, 'atípico', 'atípicos')} afuera</> : null}</>,
        title: `Cada negocio abierto por la chance de ganarlo en 7 días: de los negocios del último año que estaban en la misma etapa y quietos el mismo tiempo, cuántos se ganaron en la semana siguiente.${e.sin_monto.n ? `\n${plural(e.sin_monto.n, 'negocio sin monto suma', 'negocios sin monto suman')} con el ticket típico (${plata(e.sin_monto.ticket ?? 0)}): ${plata(e.sin_monto.aporte)}.` : ''}${e.atipicos.n ? `\nNo entran ${plural(e.atipicos.n, 'negocio', 'negocios')} con monto atípico (más de ${plata(e.atipicos.tope ?? 0)}): ${plata(e.atipicos.monto)}.` : ''}${top ? `\n\nLo que más pesa:\n${top}` : ''}` },
      { label: 'Pedidos últimos 7 días', value: b.pedidos.n, sub: <>semana anterior: {a.n}</>,
        title: `Pedidos de ${b.nombre} del ${dm(b.desde)} al ${dm(b.hasta)} por la fecha del pedido en Finnegans, sin anulados. Semana anterior: del ${dm(a.desde)} al ${dm(a.hasta)}.` },
      { label: 'Ventas últimos 7 días', value: plata(b.pedidos.monto), sub: <>semana anterior: {plata(a.monto)}</>,
        title: `Total sin IVA de esos pedidos (${dm(b.desde)} al ${dm(b.hasta)}).` },
    ]} pie={e.atipicos.n > 0 ? (
      <details className="eos-pie small muted"><summary>{plural(e.atipicos.n, 'negocio', 'negocios')} con monto atípico fuera de la estimación ({plata(e.atipicos.monto)})</summary>
        {e.atipicos.negocios.map((n) => <div key={n.id}><Link to={recordUrl('deal', n.id)}>{n.name}</Link> · {plata(n.amount)}</div>)}
        <div>Atípico: más de {plata(e.atipicos.tope ?? 0)} (muy por encima de lo ganado en {b.nombre} el último año: regla de Tukey, tercer cuartil más 1,5 veces el rango intercuartil, en escala logarítmica).</div>
      </details>) : null} />
  );
}
