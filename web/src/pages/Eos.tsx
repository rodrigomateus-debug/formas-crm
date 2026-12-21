import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useState } from 'react';
import { http, qs, useAsync, useMeta, fmtMoney, recordUrl, ladoComercial, teamsOf } from '../lib';
import { Select } from '../Select';
import { plural } from './Periodo';

// «EOS - KPIs» (pedido de Rodrigo del 17/12/2026): una fila de tarjetas con números arriba de todo del Inicio. EosTarjetas es
// el bloque genérico (título, unidad y tarjetas); EosComercial, el del Inicio comercial de Formas Shop, NoEstres y Corporate (eos.ts).

export interface Tarjeta { label: string; value: ReactNode; sub?: ReactNode; title?: string }

export function EosTarjetas({ unidad, tarjetas, pie, cargando, accion, columnas }: { unidad?: string; tarjetas: Tarjeta[]; pie?: ReactNode; cargando?: boolean; accion?: ReactNode; columnas?: number }) {
  return (
    <section className="eos" aria-label={`EOS - KPIs${unidad ? ` ${unidad}` : ''}`}>
      <div className="eos-head"><h2>EOS - KPIs</h2>{unidad && <span className="eos-unidad">{unidad}</span>}{cargando && <span className="small muted">cargando…</span>}{accion && <span className="eos-accion">{accion}</span>}</div>
      <div className="kpis eos-kpis" style={columnas ? { gridTemplateColumns: `repeat(${columnas}, minmax(0, 1fr))` } : undefined}>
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
  unidad: 'shop' | 'noestres' | 'corporate'; nombre: string; desde: string; hasta: string;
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
// Gerencia (alcance.ts gerenciaDe, pedido de Rodrigo del 17/12/2026): quien tiene un equipo a cargo ve de entrada los números
// de todo su equipo y puede elegir los suyos o los de alguien del equipo. Dirección ya elige arriba (InicioDireccion.tsx).
export function EosComercial({ owner, unidades, onBloques }: { owner: string; unidades?: string; onBloques?: (n: number) => void }) {
  const { meta } = useMeta();
  const me = meta.me;
  const gerencia = ladoComercial(me) && !!me.gerencia_team && !me.direccion && owner === 'me' ? Number(me.gerencia_team) : null;
  const [quien, setQuien] = useState('equipo');
  const o = gerencia != null ? quien : owner;
  const res = useAsync(() => http<{ unidades: Bloque[] }>('GET', `/dashboard/eos${qs({ owner: o, unidades })}`).then((r) => { onBloques?.(r.unidades.length); return r; }), [o, unidades]);
  const bloques = res.data?.unidades ?? [];
  const equipo = gerencia == null ? [] : meta.users.filter((u) => u.id !== me.id && u.active !== 0 && ladoComercial(u) && teamsOf(u).includes(gerencia));
  const elegir = gerencia == null ? null : (
    <Select className="input" style={{ width: 200 }} value={quien} onChange={(e) => setQuien(e.target.value)} aria-label="KPIs de">
      <option value="equipo">Todo mi equipo</option>
      <option value="me">Los míos</option>
      {equipo.map((u) => <option key={u.id} value={u.id}>Los de {u.name}</option>)}
    </Select>);
  if (res.error || (!res.loading && !bloques.length && !elegir)) return null;
  if (!bloques.length && elegir) return <EosTarjetas tarjetas={[]} accion={elegir} cargando={res.loading} />;
  return <>{bloques.map((b, i) => <EosBloque key={b.unidad} b={b} accion={i === 0 ? elegir : null} />)}</>;
}

function EosBloque({ b, accion }: { b: Bloque; accion?: ReactNode }) {
  const e = b.estimacion, a = b.semana_anterior;
  const top = e.negocios_top.map((n) => `${n.name}: ${Math.round(n.p7 * 100)} % de ${plata(n.amount)}${n.monto_estimado ? ' (ticket típico)' : ''} = ${plata(n.esperado)}`).join('\n');
  return (
    <EosTarjetas unidad={b.nombre} accion={accion} tarjetas={[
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

// EOS - KPIs del Inicio de Producción (eosProduccion.ts): asignados a la persona, en producción por unidad, nuevos, con menos
// de 10 días hábiles y entregados. Administradores y Dirección eligen la persona.
interface Prod {
  persona: { id: number; nombre: string | null; en_produccion: boolean }; personas?: Array<{ id: number; name: string }>; desde: string; hasta: string;
  asignados: { pedidos: number; items: number };
  en_produccion: Array<{ unidad: string; nombre: string; total: number; mios: number }>;
  nuevos: { total: number; por_unidad: Record<string, number> };
  menos_de_10_habiles: { n: number; con_pactada: number; en_produccion: number };
  entregados: { total: number; por_unidad: Record<string, number> };
}
const NOMBRES: Record<string, string> = { shop: 'Shop', noestres: 'NoEstrés', corporate: 'Corporate' };
const porUnidad = (o: Record<string, number>) => Object.entries(o).filter(([, n]) => n).map(([k, n]) => `${NOMBRES[k] ?? k} ${n}`).join(' · ') || 'ninguno';

export function EosProduccion() {
  const { meta } = useMeta();
  const [persona, setPersona] = useState('me');
  const res = useAsync(() => http<Prod>('GET', `/dashboard/eos-produccion${qs({ persona })}`), [persona]);
  const d = res.data;
  if (res.error) return null;
  const yo = !d || d.persona.id === meta.me.id;
  const quien = yo ? 'a mí' : `a ${d?.persona.nombre?.split(' ')[0] ?? 'la persona'}`;
  const sinAsignar = d && !d.persona.en_produccion ? 'sin usuario en Asignado de Producción' : undefined;
  const t: Tarjeta[] = [
    { label: `Pedidos asignados ${quien}`, value: d?.asignados.pedidos ?? '–', sub: sinAsignar ?? 'en producción',
      title: 'Pedidos en producción en los que está en «Asignado» (en el PDV o en algún artículo en curso).' },
    { label: `Ítems asignados ${quien}`, value: d?.asignados.items ?? '–', sub: sinAsignar ?? 'artículos en curso',
      title: 'Artículos en curso (ni listos, ni entregados, ni anulados) con esa persona en «Asignado». Una prenda en varios talles cuenta una vez.' },
    ...(d?.en_produccion ?? [{ unidad: 'shop', nombre: 'Formas Shop', total: 0, mios: 0 }, { unidad: 'noestres', nombre: 'NoEstrés', total: 0, mios: 0 }, { unidad: 'corporate', nombre: 'Corporate', total: 0, mios: 0 }])
      .map((u) => ({ label: `En producción ${u.nombre}`, value: d ? u.total : '–', sub: d ? `${u.mios} asignados ${quien}` : undefined,
        title: `Pedidos de ${u.nombre} abiertos en Producción que todavía no están listos para entregar.` })),
    { label: 'Pedidos nuevos últimos 7 días', value: d?.nuevos.total ?? '–', sub: d ? porUnidad(d.nuevos.por_unidad) : undefined,
      title: d ? `Creados del ${dm(d.desde)} al ${dm(d.hasta)} (fecha del pedido en Finnegans), sin anulados.` : undefined },
    { label: 'Menos de 10 días hábiles', value: d?.menos_de_10_habiles.n ?? '–', sub: d ? `de ${d.menos_de_10_habiles.con_pactada} en producción con fecha pactada` : undefined,
      title: 'Pedidos en producción con menos de 10 días hábiles (lunes a viernes, sin feriados) entre la creación y la fecha de entrega que pactó el comercial.' },
    { label: 'Entregados última semana', value: d?.entregados.total ?? '–', sub: d ? porUnidad(d.entregados.por_unidad) : undefined,
      title: d ? `Pedidos entregados del ${dm(d.desde)} al ${dm(d.hasta)}.` : undefined },
  ];
  const selector = d?.personas ? (
    <Select className="input" style={{ width: 210 }} value={persona} onChange={(e) => setPersona(e.target.value)} aria-label="Asignados a">
      <option value="me">Asignados a mí</option>
      {d.personas.filter((p) => p.id !== meta.me.id).map((p) => <option key={p.id} value={String(p.id)}>Asignados a {p.name}</option>)}
    </Select>) : undefined;
  return <EosTarjetas tarjetas={t} cargando={res.loading} accion={selector} columnas={4} />;
}
