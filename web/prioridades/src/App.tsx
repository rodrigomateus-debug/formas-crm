import { createPortal } from 'react-dom';
import { useCallback, useEffect, useRef, useState } from 'react';
import { http, type Accion, type Bandeja, type Item, type Montos, type Plata, type Semaforo } from './api';

// Prioridades (docs/PRIORIDADES.md): los pendientes de quien entra, por semáforo, con la acción recomendada como botón
// principal. Si la tarea es escribirle a un cliente, Claude deja el mail escrito y sale al tocar «Mandar». Los avisos los
// carga el Claude de cada uno desde su Calendar y sus mails (bandeja_cargar).

const SEMAFORO: Record<Semaforo, { texto: string; clase: string }> = {
  rojo: { texto: 'Urgente', clase: 'bad' },
  amarillo: { texto: 'Esta semana', clase: 'warn' },
  verde: { texto: 'Puede esperar', clase: 'ok' },
};

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
type Pestana = 'decisiones' | 'tareas' | 'plata';
const PESTANAS: Array<{ id: Pestana; texto: string }> = [{ id: 'decisiones', texto: 'Decisiones' }, { id: 'tareas', texto: 'Tareas' }, { id: 'plata', texto: 'Plata' }];
const GUARDADA = 'prioridades-pestana';
const pesos = (n: number) => `$\u00a0${Math.round(n).toLocaleString('es-AR')}`;

const fecha = (iso: string) => `${DIAS[new Date(`${iso}T12:00:00Z`).getUTCDay()]} ${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

export default function App() {
  const [datos, setDatos] = useState<Bandeja | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [posponiendo, setPosponiendo] = useState<Item | null>(null);
  const [escribiendo, setEscribiendo] = useState<Item | null>(null);
  const [contestando, setContestando] = useState<Item | null>(null);
  const [pestana, setPestana] = useState<Pestana | null>(() => (localStorage.getItem(GUARDADA) as Pestana | null));
  const [aviso, setAviso] = useState<{ texto: string; err?: boolean } | null>(null);
  const reloj = useRef<number>();

  const avisar = useCallback((texto: string, err = false) => {
    setAviso({ texto, err });
    window.clearTimeout(reloj.current);
    reloj.current = window.setTimeout(() => setAviso(null), 3000);
  }, []);

  const cargar = useCallback(async () => {
    try {
      const d = await http<Bandeja>('GET', '/bandeja');
      setDatos(d);
      // La primera vez abre en Decisiones si hay algo para decidir; después, en la última que eligió.
      setPestana((p) => p ?? (d.items.some((i) => i.pestana === 'decisiones') ? 'decisiones' : 'tareas'));
      setError(null);
    } catch (e) { setError((e as Error).message); }
  }, []);

  useEffect(() => {
    cargar();
    // Al volver a la app se trae de nuevo: lo resuelto en el Hub o en Darwin sale solo.
    const alVolver = () => { if (document.visibilityState === 'visible') cargar(); };
    document.addEventListener('visibilitychange', alVolver);
    return () => document.removeEventListener('visibilitychange', alVolver);
  }, [cargar]);

  const sacar = (clave: string) => setDatos((d) => d && { ...d, items: d.items.filter((i) => i.clave !== clave) });

  const resolver = async (it: Item) => {
    sacar(it.clave);
    try {
      await http('POST', '/bandeja/resolver', { clave: it.clave });
      avisar(it.tipo === 'aviso' ? 'Listo.' : 'Tarea hecha.');
    } catch (e) { avisar((e as Error).message, true); }
    cargar();
  };

  const posponer = async (it: Item, hasta: string) => {
    setPosponiendo(null);
    sacar(it.clave);
    try {
      const r = await http<{ hasta: string }>('POST', '/bandeja/posponer', { clave: it.clave, hasta });
      avisar(`Pospuesta para el ${fecha(r.hasta)}.`);
    } catch (e) { avisar((e as Error).message, true); }
    cargar();
  };

  const descartar = async (it: Item) => {
    sacar(it.clave);
    try { await http('POST', '/bandeja/descartar', { clave: it.clave }); } catch (e) { avisar((e as Error).message, true); }
    cargar();
  };

  const elegir = async (it: Item, a: Accion) => {
    sacar(it.clave);
    try {
      const r = await http<{ hecho: boolean }>('POST', '/bandeja/elegir', { clave: it.clave, opcion: a.opcion });
      avisar(r.hecho ? `Listo: ${a.etiqueta}.` : `Anotado: ${a.etiqueta}. Tu Claude lo hace en su próxima pasada.`);
    } catch (e) { avisar((e as Error).message, true); }
    cargar();
  };

  const mandado = (it: Item, para: string) => {
    setEscribiendo(null);
    sacar(it.clave);
    avisar(`Mail enviado a ${para} y tarea hecha.`);
    cargar();
  };

  const negocio = async (it: Item, a: Accion) => {
    sacar(it.clave);
    try {
      const r = await http<{ hecho: string }>('POST', '/bandeja/negocio', { clave: it.clave, accion: a.clave });
      avisar(`${r.hecho}.`);
    } catch (e) { avisar((e as Error).message, true); }
    cargar();
  };

  const contestado = (it: Item, para: string) => {
    setContestando(null);
    sacar(it.clave);
    avisar(`WhatsApp enviado a ${para}.`);
    cargar();
  };

  const elegirPestana = (p: Pestana) => { setPestana(p); localStorage.setItem(GUARDADA, p); };

  const accion = (it: Item, a: Accion) => {
    if (a.clave === 'whatsapp') { setAviso(null); return setContestando(it); }
    if (a.clave === 'seguimiento' || a.clave === 'cierre') return negocio(it, a);
    if (a.clave === 'mail') { setAviso(null); return setEscribiendo(it); }
    if (a.clave === 'hecho') return resolver(it);
    if (a.clave === 'descartar') return descartar(it);
    if (a.clave === 'elegir') return elegir(it, a);
    if (a.clave === 'posponer') { setAviso(null); return setPosponiendo(it); }
    const link = a.link ?? it.link;
    if (link) window.open(link.startsWith('/') ? `${location.origin}${link}` : link, '_blank', 'noopener');
  };

  const [extra, setExtra] = useState<HTMLDivElement | null>(null);
  const visibles = (datos?.items ?? []).filter((i) => (i.pestana ?? 'tareas') === pestana);

  return (
    <div className="app">
      <header className="barra">
        <h1>Prioridades</h1>
        {datos && <span className="fecha">{fecha(datos.hoy)}</span>}
        <nav className="pestanas" role="tablist">
          {PESTANAS.map((p) => {
            const n = p.id === 'plata' ? null : datos?.items.filter((i) => (i.pestana ?? 'tareas') === p.id).length;
            return (
              <button key={p.id} type="button" role="tab" aria-selected={pestana === p.id} className={pestana === p.id ? 'activa' : ''} onClick={() => elegirPestana(p.id)}>
                {p.texto}{n ? <span className="cuenta">{n}</span> : null}
              </button>
            );
          })}
        </nav>
        {/* El selector de unidades de Plata va acá, fijo arriba con las pestañas (PlataVista lo pone con un portal). */}
        <div id="barra-extra" className="barra-extra" ref={setExtra} />
      </header>
      {pestana === 'plata' ? <PlataVista destino={extra} /> : (
      <main className="lista">
        {error && (
          <div className="estado">
            <span>{error}</span>
            <button type="button" className="btn" onClick={cargar}>Probar de nuevo</button>
          </div>
        )}
        {!datos && !error && <div className="estado">Cargando…</div>}
        {datos && !error && visibles.length === 0 && <div className="estado">{pestana === 'decisiones' ? 'Nada para decidir.' : 'Nada pendiente.'}</div>}
        {visibles.map((it) => <Tarjeta key={it.clave} it={it} onAccion={(a) => accion(it, a)} />)}
      </main>
      )}
      {contestando && <WhatsApp it={contestando} onMandado={(para) => contestado(contestando, para)} onCerrar={() => setContestando(null)} />}
      {escribiendo && <Mail it={escribiendo} onMandado={(para) => mandado(escribiendo, para)} onCerrar={() => setEscribiendo(null)} />}
      {posponiendo && <Posponer onElegir={(h) => posponer(posponiendo, h)} onCerrar={() => setPosponiendo(null)} />}
      {aviso && <div className={`toast${aviso.err ? ' err' : ''}`} role="status">{aviso.texto}</div>}
    </div>
  );
}

function Tarjeta({ it, onAccion }: { it: Item; onAccion: (a: Accion) => void }) {
  const sem = SEMAFORO[it.semaforo];
  return (
    <article className="panel item" aria-label={it.titulo}>
      <div className="meta">
        <span className={`tag ${sem.clase}`}>{sem.texto}</span>
        {it.tipo !== 'tarea' && <span className="tipo">{it.origen ?? (it.tipo === 'negocio' ? 'Negocio' : 'WhatsApp')}</span>}
      </div>
      <h2>{it.titulo}</h2>
      {it.detalle && <p className="detalle">{it.detalle}</p>}
      {it.deduccion && <p className="deduccion">{it.deduccion}</p>}
      {it.recomendacion && <p className="sugerencia">{it.recomendacion}</p>}
      {(() => {
        const boton = (a: Accion) => {
          const recomendada = a.clave === it.recomendada && (a.clave !== 'elegir' || a.opcion === 0);
          const etiqueta = a.clave === 'mail' && it.para ? `Escribirle a ${it.para.nombre.split(' ')[0]}` : a.etiqueta;
          const clase = recomendada ? ' primary' : a.clave === 'abrir' || a.clave === 'descartar' ? ' ghost' : ' suave';
          return <button key={`${a.clave}${a.opcion ?? ''}`} type="button" className={`btn${clase}`} onClick={() => onAccion(a)}>{etiqueta}</button>;
        };
        const esPrincipal = (a: Accion) => a.clave === it.recomendada && (a.clave !== 'elegir' || a.opcion === 0);
        // La recomendada sola arriba; abajo las demás, y «Abrir» y «No me interesa» como enlaces livianos al final.
        const principal = it.acciones.filter(esPrincipal);
        const resto = it.acciones.filter((a) => !esPrincipal(a) && a.clave !== 'abrir' && a.clave !== 'descartar');
        const livianas = it.acciones.filter((a) => !esPrincipal(a) && (a.clave === 'abrir' || a.clave === 'descartar'));
        const sola = principal.length && resto.length + livianas.length >= 2;
        return (
          <>
            <div className="acciones">
              {sola ? principal.map(boton) : [...principal, ...resto, ...livianas].map(boton)}
            </div>
            {sola && <div className="acciones">{resto.map(boton)}</div>}
            {sola && livianas.length > 0 && <div className="livianas">{livianas.map(boton)}</div>}
          </>
        );
      })()}
    </article>
  );
}

function Posponer({ onElegir, onCerrar }: { onElegir: (hasta: string) => void; onCerrar: () => void }) {
  const [otra, setOtra] = useState('');
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onCerrar(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onCerrar]);
  return (
    <div className="velo" onClick={onCerrar}>
      <div className="hoja" role="dialog" aria-modal="true" aria-labelledby="posponer-titulo" onClick={(e) => e.stopPropagation()}>
        <h2 id="posponer-titulo">Posponer hasta</h2>
        <div className="fila">
          <button type="button" className="btn suave" onClick={() => onElegir('manana')}>Mañana</button>
          <button type="button" className="btn suave" onClick={() => onElegir('lunes')}>El lunes</button>
        </div>
        <div className="fila">
          <input type="date" lang="es-AR" aria-label="Otra fecha" value={otra} onChange={(e) => setOtra(e.target.value)} />
          <button type="button" className="btn primary" disabled={!otra} onClick={() => onElegir(otra)}>Listo</button>
        </div>
        <button type="button" className="btn ghost" onClick={onCerrar}>Cancelar</button>
      </div>
    </div>
  );
}

function Mail({ it, onMandado, onCerrar }: { it: Item; onMandado: (para: string) => void; onCerrar: () => void }) {
  const [mail, setMail] = useState<{ asunto: string; texto: string; para: { nombre: string; email: string } } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mandando, setMandando] = useState(false);
  useEffect(() => {
    http<{ asunto: string; texto: string; para: { nombre: string; email: string } }>('POST', '/bandeja/borrador', { clave: it.clave })
      .then(setMail).catch((e) => setError((e as Error).message));
  }, [it.clave]);
  const mandar = async () => {
    if (!mail) return;
    setMandando(true);
    try {
      await http('POST', '/bandeja/mandar', { clave: it.clave, asunto: mail.asunto, texto: mail.texto });
      onMandado(mail.para.nombre);
    } catch (e) { setError((e as Error).message); setMandando(false); }
  };
  return (
    <div className="velo" onClick={mandando ? undefined : onCerrar}>
      <div className="hoja" role="dialog" aria-modal="true" aria-labelledby="mail-titulo" onClick={(e) => e.stopPropagation()}>
        <h2 id="mail-titulo">Mail a {it.para?.nombre ?? 'el cliente'}</h2>
        {it.para && <p className="detalle">{it.para.email}</p>}
        {!mail && !error && <p className="detalle">Claude lo está escribiendo…</p>}
        {error && <p className="error" role="alert">{error}</p>}
        {mail && (
          <>
            <input aria-label="Asunto" value={mail.asunto} onChange={(e) => setMail({ ...mail, asunto: e.target.value })} />
            <textarea aria-label="Texto" rows={9} value={mail.texto} onChange={(e) => setMail({ ...mail, texto: e.target.value })} />
          </>
        )}
        <div className="fila">
          <button type="button" className="btn ghost" disabled={mandando} onClick={onCerrar}>No, gracias</button>
          <button type="button" className="btn primary" disabled={!mail || mandando || !mail.asunto.trim() || !mail.texto.trim()} onClick={mandar}>
            {mandando ? 'Mandando…' : 'Mandar'}
          </button>
        </div>
      </div>
    </div>
  );
}

function WhatsApp({ it, onMandado, onCerrar }: { it: Item; onMandado: (para: string) => void; onCerrar: () => void }) {
  const [msj, setMsj] = useState<{ texto: string; para: string; resumen: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mandando, setMandando] = useState(false);
  useEffect(() => {
    http<{ texto: string; para: string; resumen: string | null }>('POST', '/bandeja/whatsapp/borrador', { clave: it.clave })
      .then(setMsj).catch((e) => setError((e as Error).message));
  }, [it.clave]);
  const mandar = async () => {
    if (!msj) return;
    setMandando(true);
    try {
      const r = await http<{ para: string }>('POST', '/bandeja/whatsapp/mandar', { clave: it.clave, texto: msj.texto });
      onMandado(r.para);
    } catch (e) { setError((e as Error).message); setMandando(false); }
  };
  return (
    <div className="velo" onClick={mandando ? undefined : onCerrar}>
      <div className="hoja" role="dialog" aria-modal="true" aria-labelledby="wa-titulo" onClick={(e) => e.stopPropagation()}>
        <h2 id="wa-titulo">WhatsApp a {it.titulo.replace(/ espera respuesta$/, '')}</h2>
        {msj?.resumen && <p className="detalle">{msj.resumen}</p>}
        {!msj && !error && <p className="detalle">Claude lo está escribiendo…</p>}
        {error && <p className="error" role="alert">{error}</p>}
        {msj && <textarea aria-label="Mensaje" rows={6} value={msj.texto} onChange={(e) => setMsj({ ...msj, texto: e.target.value })} />}
        <div className="fila">
          <button type="button" className="btn ghost" disabled={mandando} onClick={onCerrar}>No, gracias</button>
          <button type="button" className="btn primary" disabled={!msj || mandando || !msj.texto.trim()} onClick={mandar}>
            {mandando ? 'Mandando…' : 'Mandar por WhatsApp'}
          </button>
        </div>
      </div>
    </div>
  );
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const pct = (a: number, b: number) => Math.round((a / b) * 100);
const versus = (ahora: number, antes: number) => {
  if (!antes) return null;
  const d = pct(ahora - antes, antes);
  return `${d >= 0 ? '+' : '−'}${Math.abs(d)} %`;
};
const ESTADO_TAG = { verde: 'ok', amarillo: 'warn', rojo: 'bad' } as const;

function PlataVista({ destino }: { destino: HTMLDivElement | null }) {
  const [p, setP] = useState<Plata | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cual, setCual] = useState<string>(() => localStorage.getItem('prioridades-plata') ?? 'shop');
  // Se vuelve a pedir cada 2 minutos mientras está a la vista, y al volver a la app: así la venta de hoy va en vivo.
  useEffect(() => {
    const traer = () => { if (document.visibilityState === 'visible') http<Plata>('GET', '/bandeja/plata').then((x) => { setP(x); setError(null); }).catch((e) => setError((e as Error).message)); };
    traer();
    const t = window.setInterval(traer, 120_000);
    document.addEventListener('visibilitychange', traer);
    return () => { window.clearInterval(t); document.removeEventListener('visibilitychange', traer); };
  }, []);
  if (error && !p) return <main className="lista"><div className="estado">{error}</div></main>;
  if (!p) return <main className="lista"><div className="estado">Cargando…</div></main>;
  if (!p.unidades.length) return <main className="lista"><div className="estado">No tenés unidades de negocio asignadas.</div></main>;
  const opciones = [...p.unidades.map((u) => ({ id: u.unidad as string, texto: u.unidad === 'shop' ? 'Shop' : u.nombre })), ...(p.total ? [{ id: 'total', texto: 'Total' }] : [])];
  const elegida = opciones.some((o) => o.id === cual) ? cual : opciones[0].id;
  const elegir = (id: string) => { setCual(id); localStorage.setItem('prioridades-plata', id); };
  const abrir = (link: string) => window.open(`${location.origin}${link}`, '_blank', 'noopener');
  const mesTxt = `${MESES[Number(p.mes.slice(5, 7)) - 1]}`;
  const lista = (titulo: string, b: Montos, vacio: string) => (
    <section className="panel item" aria-label={titulo}>
      <div className="meta"><span className="tipo">{titulo}</span></div>
      <h2>{b.n ? pesos(b.total) : vacio}</h2>
      {b.n > 0 && <p className="detalle">{b.n === 1 ? '1 pedido' : `${b.n} pedidos`}{b.n > b.pedidos.length ? `; los ${b.pedidos.length} más grandes:` : ':'}</p>}
      {b.pedidos.length > 0 && (
        <ul className="montos">
          {b.pedidos.map((x) => (
            <li key={x.id}><button type="button" className="fila-monto" onClick={() => abrir(x.link)}><span>{x.nombre}</span><b>{pesos(x.monto)}</b></button></li>
          ))}
        </ul>
      )}
    </section>
  );
  const semana = (s: { n: number; monto: number }, antes: { n: number; monto: number }, estimacion: number) => {
    const v = versus(s.monto, antes.monto);
    return (
      <section className="panel item" aria-label="Últimos 7 días">
        <div className="meta"><span className="tipo">Últimos 7 días</span>{v && <span className={`tag ${s.monto >= antes.monto ? 'ok' : 'bad'}`}>{v}</span>}</div>
        <h2>{pesos(s.monto)}</h2>
        <p className="detalle">{s.n === 1 ? '1 pedido' : `${s.n} pedidos`}; la semana anterior, {pesos(antes.monto)}.</p>
        {estimacion > 0 && <p className="sugerencia">En los próximos 7 días se estima que entren {pesos(estimacion)} de los negocios abiertos.</p>}
      </section>
    );
  };
  const hora = new Date(p.al).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Argentina/Buenos_Aires' });
  const diaSemana = new Date(Date.now() - 3 * 3600_000).toLocaleDateString('es-AR', { weekday: 'long', timeZone: 'UTC' });
  const hoyPanel = (h: { monto: number; n: number }, antes: { monto: number; n: number }) => (
    <section className="panel item" aria-label="Venta de hoy">
      <div className="meta"><span className="tipo">Hoy, en vivo</span><span className="tipo">a las {hora}</span></div>
      <h2>{pesos(h.monto)}</h2>
      <p className="detalle">{h.n === 0 ? 'Todavía ningún pedido hoy' : h.n === 1 ? '1 pedido' : `${h.n} pedidos`}; el {diaSemana} pasado, {pesos(antes.monto)}{antes.n ? ` en ${antes.n === 1 ? '1 pedido' : `${antes.n} pedidos`}` : ''}.</p>
    </section>
  );
  const ritmo = (r: number | null, objetivo: number | null) => r == null
    ? <p className="detalle">Para proyectar el cierre hacen falta 5 días hábiles de venta.</p>
    : <p className="detalle">A este ritmo cerraría {mesTxt} en <b>{pesos(r)}</b>{objetivo ? `, el ${pct(r, objetivo)} % del objetivo` : ''}.</p>;

  let cuerpo;
  if (elegida === 'total' && p.total) {
    const t = p.total;
    cuerpo = (
      <>
        {hoyPanel(t.hoy, t.semana_pasada_dia)}
        <section className="panel item" aria-label="Venta del mes, total">
          <div className="meta"><span className="tipo">Venta de {mesTxt}</span></div>
          <h2>{pesos(t.mes.venta)}</h2>
          <p className="detalle">{t.mes.pedidos === 1 ? '1 pedido' : `${t.mes.pedidos} pedidos`} entre las {p.unidades.length} unidades.</p>
          {t.mes.objetivo != null && t.mes.exigible != null && (
            <p className="detalle">
              Con objetivo cargado ({p.unidades.filter((u) => u.mes.objetivo).map((u) => u.nombre).join(' y ')}): {pesos(t.mes.venta_con_objetivo)} contra {pesos(t.mes.exigible)} al día de hoy, de {pesos(t.mes.objetivo)} del mes.
            </p>
          )}
          {t.mes.sin_objetivo.length > 0 && <p className="detalle">Sin objetivo en Finnegans: {t.mes.sin_objetivo.join(', ')}.</p>}
          {ritmo(t.mes.ritmo, null)}
          <ul className="montos">
            {p.unidades.map((u) => (
              <li key={u.unidad}><button type="button" className="fila-monto" onClick={() => elegir(u.unidad)}><span>{u.nombre}</span><b>{pesos(u.mes.venta)}</b></button></li>
            ))}
          </ul>
        </section>
        {semana(t.semana, t.semana_anterior, t.estimacion)}
        {(['cobrar', 'facturar'] as const).map((k) => (
          <section key={k} className="panel item" aria-label={k === 'cobrar' ? 'Por cobrar' : 'Por facturar'}>
            <div className="meta"><span className="tipo">{k === 'cobrar' ? 'Por cobrar' : 'Por facturar'}</span></div>
            <h2>{pesos(t[k].total)}</h2>
            <ul className="montos">
              {p.unidades.map((u) => (
                <li key={u.unidad}><button type="button" className="fila-monto" onClick={() => elegir(u.unidad)}><span>{u.nombre}</span><b>{pesos(u[k].total)}</b></button></li>
              ))}
            </ul>
          </section>
        ))}
      </>
    );
  } else {
    const u = p.unidades.find((x) => x.unidad === elegida) ?? p.unidades[0];
    const m = u.mes;
    cuerpo = (
      <>
        {hoyPanel(u.hoy, u.semana_pasada_dia)}
        <section className="panel item" aria-label={`Venta del mes, ${u.nombre}`}>
          <div className="meta">
            <span className="tipo">Venta de {mesTxt}</span>
            {m.estado && m.exigible != null && <span className={`tag ${ESTADO_TAG[m.estado]}`}>{pct(m.venta, m.exigible)} % de lo exigible</span>}
          </div>
          <h2>{pesos(m.venta)}</h2>
          {m.objetivo != null && m.exigible != null
            ? <p className="detalle">Al {p.dia} de {mesTxt} tendría que ir en {pesos(m.exigible)}; el objetivo del mes es {pesos(m.objetivo)}.</p>
            : p.de.startsWith('tod') ? <p className="detalle">Sin objetivo cargado en Finnegans para {mesTxt}.</p> : null}
          {ritmo(m.ritmo, m.objetivo)}
          <p className="detalle">{m.pedidos === 1 ? '1 pedido' : `${m.pedidos} pedidos`}{m.ticket ? `; ticket promedio ${pesos(m.ticket)}` : ''}.</p>
        </section>
        {semana(u.semana, u.semana_anterior, u.estimacion)}
        {u.vendedoras && u.vendedoras.length > 0 && (
          <section className="panel item" aria-label="Venta del mes por vendedora">
            <div className="meta"><span className="tipo">Por vendedora en {mesTxt}</span></div>
            <ul className="montos">
              {u.vendedoras.map((v) => (
                <li key={v.id ?? 'sin'}><div className="fila-monto"><span>{v.nombre} <small>· {v.pedidos === 1 ? '1 pedido' : `${v.pedidos} pedidos`}</small></span><b>{pesos(v.venta)}</b></div></li>
              ))}
            </ul>
          </section>
        )}
        {lista('Por cobrar', u.cobrar, 'Nada por cobrar')}
        {lista('Por facturar', u.facturar, 'Nada por facturar')}
      </>
    );
  }
  return (
    <main className="lista">
      {opciones.length > 1 && destino && createPortal(
        <div className="pestanas unidades" role="tablist" aria-label="Unidad de negocio">
          {opciones.map((o) => (
            <button key={o.id} type="button" role="tab" aria-selected={o.id === elegida} className={o.id === elegida ? 'activa' : ''} onClick={() => elegir(o.id)}>{o.texto}</button>
          ))}
        </div>, destino)}
      {cuerpo}
      <p className="pie">{p.de === 'todas las unidades' ? 'Las unidades enteras' : p.de === 'toda la unidad' ? 'La unidad entera' : p.de === 'tuyos' ? 'Tus pedidos' : 'Tus pedidos y los de quienes atendés'}, sin IVA, con los datos de Finnegans.</p>
    </main>
  );
}
