import { createPortal } from 'react-dom';
import { useState, type KeyboardEvent } from 'react';
import { EstadoLectura, type Lectura } from './useLectura';
import { type Comparar, type Medida, type Montos, type Plata } from './api';

// Pestaña «Plata» (docs/PRIORIDADES.md). Forma elegida por Ro el 20/12/2026 (opción A, «barra de ritmo»): la venta de hoy
// arriba, el mes con una barra contra el objetivo y la marca de dónde tendría que ir hoy, la comparación con el año anterior
// (en pesos ajustados por IPC o en dólar MEP), 7 días, cobrar y facturar, y las vendedoras. Los números van abreviados
// ($ 114,6 M, $ 1.790 M, $ 950 mil); tocándolos se ve la cifra exacta.

type Moneda = 'ars' | 'usd';
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MESES_CORTOS = ['ene.', 'feb.', 'mar.', 'abr.', 'may.', 'jun.', 'jul.', 'ago.', 'sep.', 'oct.', 'nov.', 'dic.'];
const DIAS_CORTOS = ['dom.', 'lun.', 'mar.', 'mié.', 'jue.', 'vie.', 'sáb.'];
const pct = (a: number, b: number) => Math.round((a / b) * 100);
const ESTADO_TAG = { verde: 'ok', amarillo: 'warn', rojo: 'bad' } as const;
const GUARDADA_UNIDAD = 'prioridades-plata';
const GUARDADA_MONEDA = 'prioridades-plata-moneda';

const signo = (m: Moneda) => (m === 'usd' ? 'US$' : '$');
// Abreviado, en castellano: «$ 114,6 M», «$ 1.790 M» (nunca «B» ni «mil M»), «$ 950 mil», «US$ 8,4 mil».
export function abreviar(n: number, m: Moneda = 'ars') {
  const a = Math.abs(n), s = n < 0 ? '−' : '';
  const coma = (x: number, dec: number) => x.toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: dec });
  let t: string;
  if (a >= 1e9) t = `${coma(Math.round(a / 1e6), 0)} M`;
  else if (a >= 1e6) t = `${coma(Math.round(a / 1e5) / 10, 1)} M`;
  else if (a >= 1e5) t = `${coma(Math.round(a / 1e3), 0)} mil`;
  else if (a >= 1e3) t = `${coma(Math.round(a / 1e2) / 10, 1)} mil`;
  else t = coma(Math.round(a), 0);
  return `${s}${signo(m)}\u00a0${t}`;
}
const exacto = (n: number, m: Moneda) => `${n < 0 ? '−' : ''}${signo(m)}\u00a0${Math.round(Math.abs(n)).toLocaleString('es-AR')}`;

// Un monto abreviado; al tocarlo muestra la cifra exacta (y al volver a tocarlo, abreviada otra vez).
function Num({ v, m, className }: { v: number; m: Moneda; className?: string }) {
  const [entero, setEntero] = useState(false);
  return (
    <button type="button" className={`num ${className ?? ''}`} aria-label={exacto(v, m)} title={exacto(v, m)} onClick={(e) => { e.stopPropagation(); setEntero((x) => !x); }}>
      {entero ? exacto(v, m) : abreviar(v, m)}
    </button>
  );
}

// «▲ 18 %» o «▼ 7 %», con color y flecha (el color nunca va solo).
function Delta({ ahora, antes, texto }: { ahora: number; antes: number; texto?: string }) {
  if (!antes) return null;
  const d = pct(ahora - antes, antes);
  return <span className={`tag ${d >= 0 ? 'ok' : 'bad'} sin-punto`}>{d >= 0 ? '▲' : '▼'} {Math.abs(d)} %{texto ? ` ${texto}` : ''}</span>;
}

export function PlataVista({ destino, lectura }: { destino: HTMLDivElement | null; lectura: Lectura<Plata> }) {
  const p = lectura.datos;
  const [cual, setCual] = useState<string>(() => localStorage.getItem(GUARDADA_UNIDAD) ?? 'shop');
  const [moneda, setMoneda] = useState<Moneda>(() => (localStorage.getItem(GUARDADA_MONEDA) === 'usd' ? 'usd' : 'ars'));
  const [abierto, setAbierto] = useState(false);
  if (!p || !p.unidades.length) return <main className="lista">
    <EstadoLectura lectura={lectura} />
    {p && <div className="estado">No tenés unidades de negocio asignadas.</div>}
  </main>;

  const opciones = [...p.unidades.map((u) => ({ id: u.unidad as string, texto: u.unidad === 'shop' ? 'Shop' : u.nombre })), ...(p.total ? [{ id: 'total', texto: 'Total' }] : [])];
  const elegida = opciones.some((o) => o.id === cual) ? cual : opciones[0].id;
  const elegir = (id: string) => { setCual(id); setAbierto(false); localStorage.setItem(GUARDADA_UNIDAD, id); };
  const mep = p.indices?.mep ?? null;
  const m: Moneda = moneda === 'usd' && mep ? 'usd' : 'ars';
  const cambiarMoneda = (x: Moneda) => { setMoneda(x); localStorage.setItem(GUARDADA_MONEDA, x); };
  // Los montos de hoy y del mes, a dólar con la última cotización del MEP; las comparaciones ya vienen con el MEP de cada día.
  const $ = (n: number) => (m === 'usd' && mep ? n / mep.valor : n);
  const N = (n: number, className?: string) => <Num v={$(n)} m={m} className={className} />;
  const abrir = (link: string) => window.open(`${location.origin}${link}`, '_blank', 'noopener');
  const mesTxt = MESES[Number(p.mes.slice(5, 7)) - 1];
  const mesNombre = mesTxt[0].toUpperCase() + mesTxt.slice(1);
  const hora = new Date(p.al).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Argentina/Buenos_Aires' });
  const diaCorto = DIAS_CORTOS[new Date(`${p.mes}-${String(p.dia).padStart(2, '0')}T12:00:00Z`).getUTCDay()];
  const pedidos = (n: number) => (n === 1 ? '1 pedido' : `${n} pedidos`);

  const hoyCard = (h: { monto: number; n: number }, antes: { monto: number; n: number }, extra = '') => (
    <section className="panel item" aria-label="Venta de hoy">
      <div className="fila"><span className="rotulo">Hoy · {hora}</span><Delta ahora={h.monto} antes={antes.monto} texto={`vs ${diaCorto} pasado`} /></div>
      {N(h.monto, 'grande')}
      <p className="detalle">{h.n === 0 ? 'Todavía ningún pedido' : pedidos(h.n)}{extra}</p>
    </section>
  );

  // La barra: lo vendido, la proyección del cierre (punteada) y la marca de dónde tendría que ir hoy.
  const barra = (venta: number, objetivo: number, exigible: number, ritmo: number | null, alto?: boolean) => (
    <div className={`bullet${alto ? '' : ' fina'}`} role="img" aria-label={`Vendido ${exacto($(venta), m)} de ${exacto($(objetivo), m)}; hoy tendría que ir en ${exacto($(exigible), m)}`}>
      {ritmo != null && <u style={{ width: `${Math.min(100, (ritmo / objetivo) * 100)}%` }} />}
      <i style={{ width: `${Math.min(100, (venta / objetivo) * 100)}%` }} />
      <em style={{ left: `${Math.min(100, (exigible / objetivo) * 100)}%` }} />
    </div>
  );

  // Contra el año anterior: el mes y el año a hoy, en pesos de hoy (IPC) o en dólar MEP de cada día.
  const comparar = (c: Comparar) => {
    const valor = (x: Medida) => (m === 'usd' ? x.usd : x.ipc ?? x.ars);
    const fila = (titulo: string, cc: Comparar['mes'], antesTxt: string) => {
      const a = valor(cc.actual), b = valor(cc.anterior);
      if (a == null || b == null) return null;
      return (
        <div className="comparar">
          <div className="fila"><span>{titulo}</span><span className="fila-der"><Num v={a} m={m} /><Delta ahora={a} antes={b} /></span></div>
          <p className="detalle">{antesTxt}: <Num v={b} m={m} className="chico" />{b ? '' : ' (sin ventas)'}</p>
        </div>
      );
    };
    const d = (iso: string) => `${Number(iso.slice(8, 10))}/${Number(iso.slice(5, 7))}`;
    const anioAnt = c.anio.desde_anterior.slice(0, 4);
    const nota = m === 'usd' ? 'En dólar MEP de cada día.'
      : p.indices?.ipc_hasta ? `En pesos de ${MESES_CORTOS[Number(p.indices.ipc_hasta.slice(5, 7)) - 1]} ${p.indices.ipc_hasta.slice(0, 4)}, ajustado por IPC (INDEC).` : 'En pesos corrientes: todavía no se pudo traer el IPC.';
    return (
      <section className="panel item" aria-label="Contra el año pasado">
        <div className="fila"><span className="rotulo">Contra el año pasado</span></div>
        {fila(`${mesNombre} al ${p.dia}`, c.mes, `${mesNombre} ${anioAnt} al ${p.dia}`)}
        {fila(`${p.mes.slice(0, 4)} al ${d(c.anio.hasta)}`, c.anio, `${anioAnt} al ${d(c.anio.hasta_anterior)}`)}
        <p className="nota">{nota} Con los pedidos de Finnegans de la última lectura.</p>
      </section>
    );
  };

  const semanaCard = (s: { n: number; monto: number }, antes: { n: number; monto: number }) => (
    <section className="panel item" aria-label="Últimos 7 días">
      <span className="rotulo">Últimos 7 días</span>
      {N(s.monto, 'mediano')}
      <p className="detalle"><Delta ahora={s.monto} antes={antes.monto} texto="vs 7 ant." /></p>
    </section>
  );
  const cobrarCard = (cobrar: number, facturar: number, puedeAbrir: boolean) => (
    <section className={`panel item${puedeAbrir ? ' tocable' : ''}`} aria-label="Por cobrar y por facturar"
      {...(puedeAbrir ? { role: 'button', tabIndex: 0, 'aria-expanded': abierto, onClick: () => setAbierto((x) => !x), onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setAbierto((x) => !x); } } } : {})}>
      <span className="rotulo">Por cobrar · facturar</span>
      {N(cobrar, 'mediano')}
      <p className="detalle">+ {N(facturar, 'chico')} por facturar</p>
    </section>
  );
  const lista = (titulo: string, b: Montos) => (
    <section className="panel item" aria-label={titulo}>
      <div className="fila"><span className="rotulo">{titulo}</span><span className="rotulo">{pedidos(b.n)}</span></div>
      {b.pedidos.length ? (
        <ul className="montos">
          {b.pedidos.map((x) => (
            <li key={x.id}><button type="button" className="fila-monto" onClick={() => abrir(x.link)}><span>{x.nombre}</span><b>{abreviar($(x.monto), m)}</b></button></li>
          ))}
        </ul>
      ) : <p className="detalle">Nada.</p>}
    </section>
  );

  // El año a hoy con la misma forma que el mes (pedido de Ro del 22/12/2026): lo vendido desde el 1.° de enero contra el
  // objetivo del año (la suma de los meses cargados en Finnegans), con la marca de dónde tendría que ir hoy.
  const anioTxt = p.mes.slice(0, 4);
  const anioCard = (a: { venta: number; pedidos: number; objetivo: number | null; exigible: number | null }, estado: 'verde' | 'amarillo' | 'rojo' | null, meses?: number) => (
    <section className="panel item" aria-label={`Venta de ${anioTxt}`}>
      <div className="fila">
        <span className="rotulo">{anioTxt} a hoy</span>
        {estado && a.exigible ? <span className={`tag ${ESTADO_TAG[estado]} sin-punto`}>{a.venta >= a.exigible ? '▲' : '▼'} {pct(a.venta, a.exigible)} % del ritmo</span> : null}
      </div>
      <div className="fila base">{N(a.venta, 'grande')}{a.objetivo ? <span className="detalle">de {abreviar($(a.objetivo), m)}</span> : null}</div>
      {a.objetivo && a.exigible != null ? (
        <>
          {barra(a.venta, a.objetivo, a.exigible, null, true)}
          <div className="fila detalle"><span>▏hoy deberías ir {abreviar($(a.exigible), m)}</span><span>{pct(a.venta, a.objetivo)} % del año</span></div>
          {meses != null && meses < 12 && <p className="nota">Objetivo con {meses} {meses === 1 ? 'mes cargado' : 'meses cargados'} en Finnegans.</p>}
        </>
      ) : <p className="detalle">{p.de.startsWith('tod') ? 'Sin objetivo del año cargado en Finnegans.' : 'Sin objetivo del año cargado.'}</p>}
      <p className="detalle">{pedidos(a.pedidos)}</p>
    </section>
  );
  // Vendedoras de Corporate: en lugar de lo que falta cobrar, sus negocios abiertos (pedido de Ro del 22/12/2026).
  const negociosTxt = (n: number) => (n === 1 ? '1 negocio' : `${n} negocios`);
  const porCerrarCard = (pc: NonNullable<Plata['unidades'][number]['por_cerrar']>) => (
    <section className={`panel item${pc.n ? ' tocable' : ''}`} aria-label="Por cerrar"
      {...(pc.n ? { role: 'button', tabIndex: 0, 'aria-expanded': abierto, onClick: () => setAbierto((x) => !x), onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setAbierto((x) => !x); } } } : {})}>
      <span className="rotulo">Por cerrar</span>
      {N(pc.total, 'mediano')}
      <p className="detalle">{pc.n ? `${negociosTxt(pc.n)} abiertos` : 'Ningún negocio abierto'}</p>
    </section>
  );

  let cuerpo;
  if (elegida === 'total' && p.total) {
    const t = p.total;
    cuerpo = (
      <>
        {hoyCard(t.hoy, t.semana_pasada_dia, ` entre las ${p.unidades.length}`)}
        <section className="panel item" aria-label={`${mesNombre} por unidad`}>
          <div className="fila"><span className="rotulo">{mesNombre} por unidad</span><span className="rotulo">▏ dónde tendría que ir hoy</span></div>
          {p.unidades.map((u) => (
            <button key={u.unidad} type="button" className="unidad-fila" onClick={() => elegir(u.unidad)}>
              <span className="fila"><span>{u.nombre}</span><span className="fila-der"><b className="num">{abreviar($(u.mes.venta), m)}</b>{u.mes.objetivo && u.mes.exigible != null ? <small>· {pct(u.mes.venta, u.mes.objetivo)} %</small> : null}</span></span>
              {u.mes.objetivo && u.mes.exigible != null
                ? barra(u.mes.venta, u.mes.objetivo, u.mes.exigible, null)
                : <small className="detalle">sin objetivo cargado</small>}
            </button>
          ))}
          <div className="fila total-fila"><span>Total</span>{N(t.mes.venta)}</div>
          {t.mes.ritmo != null && <p className="detalle">A este ritmo, el mes cierra en ≈ {N(t.mes.ritmo, 'chico')}.</p>}
        </section>
        {t.anio && <section className="panel item" aria-label={`${anioTxt} por unidad`}>
          <div className="fila"><span className="rotulo">{anioTxt} a hoy por unidad</span><span className="rotulo">▏ dónde tendría que ir hoy</span></div>
          {p.unidades.map((u) => u.anio && (
            <button key={u.unidad} type="button" className="unidad-fila" onClick={() => elegir(u.unidad)}>
              <span className="fila"><span>{u.nombre}</span><span className="fila-der"><b className="num">{abreviar($(u.anio.venta), m)}</b>{u.anio.objetivo && u.anio.exigible != null ? <small>· {pct(u.anio.venta, u.anio.objetivo)} %</small> : null}</span></span>
              {u.anio.objetivo && u.anio.exigible != null
                ? barra(u.anio.venta, u.anio.objetivo, u.anio.exigible, null)
                : <small className="detalle">sin objetivo del año cargado</small>}
            </button>
          ))}
          <div className="fila total-fila"><span>Total</span>{N(t.anio.venta)}</div>
          {t.anio.objetivo ? <p className="detalle">Objetivo del año {abreviar($(t.anio.objetivo), m)}{t.anio.sin_objetivo.length ? ` (sin ${t.anio.sin_objetivo.join(' ni ')})` : ''}.</p> : null}
        </section>}
        {t.comparar && comparar(t.comparar)}
        <div className="grid2">
          {semanaCard(t.semana, t.semana_anterior)}
          {cobrarCard(t.cobrar.total, t.facturar.total, false)}
        </div>
      </>
    );
  } else {
    const u = p.unidades.find((x) => x.unidad === elegida) ?? p.unidades[0];
    const me = u.mes;
    const tope = Math.max(0, ...(u.vendedoras ?? []).map((v) => v.venta));
    cuerpo = (
      <>
        {hoyCard(u.hoy, u.semana_pasada_dia)}
        <section className="panel item" aria-label={`Venta de ${mesTxt}, ${u.nombre}`}>
          <div className="fila">
            <span className="rotulo">{mesNombre}</span>
            {me.estado && me.exigible ? <span className={`tag ${ESTADO_TAG[me.estado]} sin-punto`}>{me.venta >= me.exigible ? '▲' : '▼'} {pct(me.venta, me.exigible)} % del ritmo</span> : null}
          </div>
          <div className="fila base">{N(me.venta, 'grande')}{me.objetivo ? <span className="detalle">de {abreviar($(me.objetivo), m)}</span> : null}</div>
          {me.objetivo && me.exigible != null ? (
            <>
              {barra(me.venta, me.objetivo, me.exigible, me.ritmo, true)}
              <div className="fila detalle"><span>▏hoy deberías ir {abreviar($(me.exigible), m)}</span>{me.ritmo != null && <span>cierre ≈ {abreviar($(me.ritmo), m)} ({pct(me.ritmo, me.objetivo)} %)</span>}</div>
            </>
          ) : (
            <p className="detalle">{p.de.startsWith('tod') ? 'Sin objetivo cargado en Finnegans. ' : ''}{me.ritmo != null ? <>A este ritmo, cierre ≈ {abreviar($(me.ritmo), m)}.</> : 'El cierre se proyecta desde el 5.° día hábil.'}</p>
          )}
          <p className="detalle">{pedidos(me.pedidos)}{me.ticket ? ` · ticket ${abreviar($(me.ticket), m)}` : ''}</p>
        </section>
        {u.anio && anioCard(u.anio, u.anio.estado, u.anio.meses_con_objetivo)}
        {u.comparar && comparar(u.comparar)}
        <div className="grid2">
          {semanaCard(u.semana, u.semana_anterior)}
          {u.por_cerrar ? porCerrarCard(u.por_cerrar) : u.cobrar && cobrarCard(u.cobrar.total, u.facturar.total, u.cobrar.n + u.facturar.n > 0)}
        </div>
        {abierto && u.por_cerrar && (
          <section className="panel item" aria-label="Negocios por cerrar">
            <div className="fila"><span className="rotulo">Los más grandes por cerrar</span><span className="rotulo">{negociosTxt(u.por_cerrar.n)}</span></div>
            <ul className="montos">
              {u.por_cerrar.negocios.map((x) => (
                <li key={x.id}><button type="button" className="fila-monto" onClick={() => abrir(x.link)}><span>{x.nombre}{x.etapa ? <small className="detalle"> · {x.etapa}</small> : null}</span><b>{abreviar($(x.monto), m)}</b></button></li>
              ))}
            </ul>
          </section>
        )}
        {abierto && u.cobrar && <>{lista('Por cobrar', u.cobrar)}{lista('Por facturar', u.facturar)}</>}
        {u.vendedoras && u.vendedoras.length > 0 && (
          <section className="panel item" aria-label={`Vendedoras en ${mesTxt}`}>
            <span className="rotulo">Vendedoras en {mesTxt}</span>
            {u.vendedoras.map((v) => (
              <div key={v.id ?? 'sin'} className="vendedora">
                <div className="fila"><span>{v.nombre}</span><b className="num">{abreviar($(v.venta), m)}</b></div>
                {v.objetivo && v.exigible ? (
                  // Corporate: cada una contra su objetivo, con la misma barra y el mismo semáforo que la unidad.
                  <>
                    {barra(v.venta, v.objetivo, v.exigible, null)}
                    <div className="fila detalle">
                      <span>de {abreviar($(v.objetivo), m)}</span>
                      {v.estado && <span className={`tag ${ESTADO_TAG[v.estado]} sin-punto`}>{pct(v.venta, v.exigible)} % del ritmo</span>}
                    </div>
                  </>
                ) : v.objetivo === null ? (
                  <><div className="mini"><i style={{ width: `${tope ? Math.max(2, (v.venta / tope) * 100) : 0}%` }} /></div><p className="detalle">Sin objetivo propio</p></>
                ) : <div className="mini"><i style={{ width: `${tope ? Math.max(2, (v.venta / tope) * 100) : 0}%` }} /></div>}
              </div>
            ))}
          </section>
        )}
      </>
    );
  }
  return (
    <main className="lista plata">
      <EstadoLectura lectura={lectura} />
      {opciones.length > 1 && destino && createPortal(
        <div className="pestanas unidades" role="tablist" aria-label="Unidad de negocio">
          {opciones.map((o) => (
            <button key={o.id} type="button" role="tab" aria-selected={o.id === elegida} className={o.id === elegida ? 'activa' : ''} onClick={() => elegir(o.id)}>{o.texto}</button>
          ))}
        </div>, destino)}
      {mep && (
        <div className="moneda">
          <div className="segmento" role="group" aria-label="Moneda">
            <button type="button" aria-pressed={m === 'ars'} onClick={() => cambiarMoneda('ars')}>Pesos</button>
            <button type="button" aria-pressed={m === 'usd'} onClick={() => cambiarMoneda('usd')}>Dólar MEP</button>
          </div>
          {m === 'usd' && <span className="detalle">MEP {exacto(mep.valor, 'ars')} al {Number(mep.fecha.slice(8, 10))}/{Number(mep.fecha.slice(5, 7))}</span>}
        </div>
      )}
      {cuerpo}
      <p className="pie">{p.de === 'todas las unidades' ? 'Las unidades enteras' : p.de === 'toda la unidad' ? 'La unidad entera' : p.de === 'tuyos' ? 'Tus pedidos' : 'Tus pedidos y los de quienes atendés'}, sin IVA, con los datos de Finnegans. Tocá un número para verlo entero.</p>
    </main>
  );
}
