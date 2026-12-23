import { useCallback, useEffect, useRef, useState } from 'react';
import { http, type Plata, type Accion, type Bandeja, type EnManos, type Hub, type Item, type Semaforo } from './api';
import { EstadoLectura, useLectura } from './useLectura';
import { PlataVista } from './Plata';
import { Icono, iconoDe } from './iconos';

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
// Si ve Plata (según su perfil): se guarda para no mostrar la pestaña antes de saberlo la próxima vez.
const VE_PLATA = 'prioridades-plata';

const fecha = (iso: string) => `${DIAS[new Date(`${iso}T12:00:00Z`).getUTCDay()]} ${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

export default function App() {
  const [posponiendo, setPosponiendo] = useState<Item | null>(null);
  const [escribiendo, setEscribiendo] = useState<Item | null>(null);
  const [contestando, setContestando] = useState<Item | null>(null);
  const [vePlata, setVePlata] = useState(() => localStorage.getItem(VE_PLATA) !== '0');
  const [pestana, setPestana] = useState<Pestana | null>(() => {
    const g = localStorage.getItem(GUARDADA) as Pestana | null;
    return g === 'plata' && localStorage.getItem(VE_PLATA) === '0' ? 'decisiones' : g;
  });
  const plata = useLectura<Plata>('/bandeja/plata', pestana === 'plata', 120_000);
  const bandeja = useLectura<Bandeja>('/bandeja', pestana !== 'plata');
  const { datos, setDatos, error, actualizar: cargar } = bandeja;
  // Plata es del lado comercial: a Producción, Logística, Depósito y Marketing no se les muestra. Si la tenían abierta
  // (o la ruta dice que no), caen en Decisiones.
  const noVePlata = useCallback(() => {
    localStorage.setItem(VE_PLATA, '0');
    setVePlata(false);
    setPestana((p) => (p === 'plata' ? 'decisiones' : p));
  }, []);
  useEffect(() => {
    if (datos?.puede == null) return;
    if (!datos.puede.plata) noVePlata();
    else { localStorage.setItem(VE_PLATA, '1'); setVePlata(true); }
  }, [datos?.puede, noVePlata]);
  useEffect(() => { if ((plata.error as { status?: number } | null)?.status === 403) noVePlata(); }, [plata.error, noVePlata]);
  // Sin su Claude pasando por Prioridades no se ofrece nada que quede para la próxima pasada.
  const conClaude = datos?.puede?.claude !== false;
  const [pendientes, setPendientes] = useState<string[]>([]);
  const [aviso, setAviso] = useState<{ texto: string; err?: boolean } | null>(null);
  // Lo que no se deshace (facturar, emitir): se pregunta una vez antes de pasárselo a Claude.
  const [confirmando, setConfirmando] = useState<{ it: Item; a: Accion } | null>(null);
  // Lo que se le acaba de pasar a Claude se queda en su lugar, como renglón con «Deshacer» (opción A elegida por Ro el
  // 21/12/2026), en vez de desaparecer. `vuela`: los primeros 700 ms, mientras corre la animación.
  const [pasados, setPasados] = useState<Array<{ it: Item; pos: number; aviso: string | null; eleccion?: string; vuela: boolean }>>([]);
  const reloj = useRef<number>();

  const avisar = useCallback((texto: string, err = false) => {
    setAviso({ texto, err });
    window.clearTimeout(reloj.current);
    reloj.current = window.setTimeout(() => setAviso(null), 3000);
  }, []);

  useEffect(() => {
    if (datos) setPestana((p) => p ?? (datos.items.some((i) => i.pestana === 'decisiones') ? 'decisiones' : 'tareas'));
  }, [datos]);

  // Cuando su Claude lo termina, el renglón se va: queda en «En manos de Claude» como listo.
  useEffect(() => {
    const listos = new Set((datos?.en_manos ?? []).filter((m) => m.estado === 'listo').map((m) => m.clave));
    if (listos.size) setPasados((ps) => (ps.some((p) => p.aviso && listos.has(p.aviso)) ? ps.filter((p) => !(p.aviso && listos.has(p.aviso))) : ps));
  }, [datos]);

  const sacar = (clave: string) => setDatos((d) => d && { ...d, items: d.items.filter((i) => i.clave !== clave) });

  // Ocultar la tarjeta solo mientras se guarda. Si falla el POST, vuelve aunque D1 siga
  // ocupada. Al confirmar sí se quita de la copia local y se renueva la bandeja una vez.
  const cambiar = async (it: Item, guardar: () => Promise<void>) => {
    setPendientes((p) => [...p, it.clave]);
    try {
      await guardar();
      sacar(it.clave);
      cargar();
    } catch (e) { avisar((e as Error).message, true); }
    finally { setPendientes((p) => p.filter((clave) => clave !== it.clave)); }
  };
  const resolver = (it: Item) => cambiar(it, async () => {
    await http('POST', '/bandeja/resolver', { clave: it.clave });
    avisar(it.tipo === 'aviso' ? 'Listo.' : 'Tarea hecha.');
  });

  const posponer = (it: Item, hasta: string) => cambiar(it, async () => {
    setPosponiendo(null);
    const r = await http<{ hasta: string }>('POST', '/bandeja/posponer', { clave: it.clave, hasta });
    avisar(`Pospuesta para el ${fecha(r.hasta)}.`);
  });

  const descartar = (it: Item) => cambiar(it, async () => {
    await http('POST', '/bandeja/descartar', { clave: it.clave });
  });

  const elegir = (it: Item, a: Accion) => {
    if (a.hace === 'claude' || a.hace == null) return pasarAClaude(it, () => http('POST', '/bandeja/elegir', { clave: it.clave, opcion: a.opcion }), a.etiqueta);
    return cambiar(it, async () => {
      const r = await http<{ hecho: boolean }>('POST', '/bandeja/elegir', { clave: it.clave, opcion: a.opcion });
      avisar(r.hecho ? `Listo: ${a.etiqueta}.` : `Anotado: ${a.etiqueta}. Tu Claude lo hace en su próxima pasada.`);
    });
  };

  // «Que lo haga Claude» (y las opciones de un aviso que hace su Claude): queda para su próxima pasada. La tarjeta no se
  // va: el destello sale del botón y queda un renglón en el mismo lugar que dice quién lo hace y cuándo, con «Deshacer».
  const pasarAClaude = async (it: Item, pedir: () => Promise<{ aviso?: string } | unknown>, eleccion?: string) => {
    const pos = visibles.findIndex((i) => i.clave === it.clave);
    setPasados((ps) => [...ps.filter((p) => p.it.clave !== it.clave), { it, pos: Math.max(0, pos), aviso: null, eleccion, vuela: true }]);
    window.setTimeout(() => setPasados((ps) => ps.map((p) => (p.it.clave === it.clave ? { ...p, vuela: false } : p))), 700);
    try {
      const r = (await pedir()) as { aviso?: string; clave?: string };
      cargar();
      const aviso = r?.aviso ?? (it.tipo === 'aviso' ? it.clave : null);
      setPasados((ps) => ps.map((p) => (p.it.clave === it.clave ? { ...p, aviso } : p)));
    } catch (e) {
      setPasados((ps) => ps.filter((p) => p.it.clave !== it.clave));
      avisar((e as Error).message, true);
    }
  };
  const delegar = (it: Item, a?: Accion) => pasarAClaude(it, () => http('POST', '/bandeja/delegar', { clave: it.clave }),
    a && a.etiqueta !== 'Que lo haga Claude' ? a.etiqueta : undefined);
  // «Otra cosa…»: lo que la persona escribe a mano en vez de lo que propone la tarjeta. Su Claude hace eso.
  const aMano = (it: Item, texto: string) => pasarAClaude(it, () => http('POST', '/bandeja/delegar', { clave: it.clave, texto }), `«${texto.replace(/[.\s]+$/, '')}»`);

  const deshacer = async (clave: string, delItem?: string) => {
    try {
      await http('POST', '/bandeja/deshacer', { clave });
      if (delItem) setPasados((ps) => ps.filter((p) => p.it.clave !== delItem));
      avisar('Listo, volvió a tu lista.');
      cargar();
    } catch (e) { avisar((e as Error).message, true); }
  };

  const mandado = (it: Item, para: string) => {
    setEscribiendo(null);
    sacar(it.clave);
    avisar(`Mail enviado a ${para} y tarea hecha.`);
    cargar();
  };

  const negocio = (it: Item, a: Accion) => cambiar(it, async () => {
    const r = await http<{ hecho: string }>('POST', '/bandeja/negocio', { clave: it.clave, accion: a.clave });
    avisar(`${r.hecho}.`);
  });

  const contestado = (it: Item, para: string) => {
    setContestando(null);
    sacar(it.clave);
    avisar(`WhatsApp enviado a ${para}.`);
    cargar();
  };

  const elegirPestana = (p: Pestana) => { setPestana(p); localStorage.setItem(GUARDADA, p); };

  const accion = (it: Item, a: Accion, confirmado = false) => {
    if (a.confirmar && !confirmado) { setAviso(null); return setConfirmando({ it, a }); }
    if (a.clave === 'whatsapp') { setAviso(null); return setContestando(it); }
    if (a.clave === 'seguimiento' || a.clave === 'cierre') return negocio(it, a);
    if (a.clave === 'mail') { setAviso(null); return setEscribiendo(it); }
    if (a.clave === 'claude') return delegar(it, a);
    if (a.clave === 'hecho') return resolver(it);
    if (a.clave === 'descartar') return descartar(it);
    if (a.clave === 'elegir') return elegir(it, a);
    if (a.clave === 'posponer') { setAviso(null); return setPosponiendo(it); }
    const link = a.link ?? it.link;
    if (link) window.open(link.startsWith('/') ? `${location.origin}${link}` : link, '_blank', 'noopener');
  };

  const [extra, setExtra] = useState<HTMLDivElement | null>(null);
  const dePestana = (i: Item) => (i.pestana ?? 'tareas') === pestana;
  const pasadosAca = pasados.filter((p) => dePestana(p.it));
  const visibles = (datos?.items ?? []).filter((i) => dePestana(i) && !pendientes.includes(i.clave) && !pasados.some((p) => p.it.clave === i.clave));
  // Las tarjetas y los renglones de lo recién pasado a Claude, cada uno donde estaba.
  const filas: Array<{ it: Item; pasado?: (typeof pasados)[number] }> = visibles.map((it) => ({ it }));
  for (const p of [...pasadosAca].sort((a, b) => a.pos - b.pos)) filas.splice(Math.min(p.pos, filas.length), 0, { it: p.it, pasado: p });
  const enManos = (datos?.en_manos ?? []).filter((m) => !pasados.some((p) => p.aviso === m.clave && m.estado === 'en_curso'));
  const cuando = cuandoPasa(datos?.pasada?.proxima ?? null);
  // «Activar» (pedido de Ro del 22/12/2026): a quien no tiene su Claude pasando, el Hub le hace las pasadas con un toque.
  const hub = datos?.hub;
  const ofrecerHub = !!hub?.disponible && !hub.activo && !conClaude;
  const cambiarHub = async (activo: boolean) => {
    try {
      const h = await http<Hub>('POST', '/bandeja/hub', { activo });
      setDatos((d) => (d ? { ...d, hub: h } : d));
      if (activo) {
        avisar('Listo. El Hub está mirando tu mail y tu agenda: en un minuto aparece acá lo que necesita algo tuyo.');
        // La primera pasada tarda lo que tarda Claude en leer: se vuelve a mirar a los 20 y a los 60 segundos.
        window.setTimeout(cargar, 20_000);
        window.setTimeout(cargar, 60_000);
      } else avisar('Apagado. El Hub deja de mirar tu mail.');
    } catch (e) { avisar((e as Error).message, true); }
  };

  return (
    <div className="app">
      <header className="barra">
        <h1>Prioridades</h1>
        {datos && <span className="fecha">{fecha(datos.hoy)}</span>}
        <nav className="pestanas" role="tablist">
          {PESTANAS.filter((p) => p.id !== 'plata' || vePlata).map((p) => {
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
      {pestana === 'plata' ? <PlataVista destino={extra} lectura={plata} /> : (
      <main className="lista">
        <EstadoLectura lectura={bandeja} />
        {datos && !error && ofrecerHub && <Activar vacio={!datos.items.length} onActivar={() => cambiarHub(true)} />}
        {datos && !error && filas.length === 0 && !(ofrecerHub && !datos.items.length) && <div className="estado">{enManos.some((m) => m.estado === 'en_curso') ? 'Nada más: lo demás lo tiene Claude.'
          : pestana === 'decisiones' ? 'Nada para decidir.' : 'Nada pendiente.'}{hub?.activo && hub.proxima ? ` El Hub vuelve a mirar tu mail a las ${hora(hub.proxima)}.` : ''}</div>}
        {filas.map(({ it, pasado }) => (pasado
          ? <PasadoAClaude key={it.clave} it={it} vuela={pasado.vuela} eleccion={pasado.eleccion} cuando={cuando}
              onDeshacer={pasado.aviso ? () => deshacer(pasado.aviso!, it.clave) : undefined} />
          : <Tarjeta key={it.clave} it={it} onAccion={(a) => accion(it, a)} onAMano={conClaude ? (t) => aMano(it, t) : undefined} />))}
        {datos && enManos.length > 0 && <EnManosDeClaude lista={enManos} cuando={cuando} onDeshacer={(m) => deshacer(m.clave)} />}
        {datos && !error && hub?.activo && <HubActivo hub={hub} onApagar={() => cambiarHub(false)} />}
      </main>
      )}
      {contestando && <WhatsApp it={contestando} onMandado={(para) => contestado(contestando, para)} onCerrar={() => setContestando(null)} />}
      {escribiendo && <Mail it={escribiendo} onMandado={(para) => mandado(escribiendo, para)} onCerrar={() => setEscribiendo(null)} />}
      {confirmando && <Confirmar a={confirmando.a} titulo={confirmando.it.titulo}
        onSi={() => { const c = confirmando; setConfirmando(null); accion(c.it, c.a, true); }} onCerrar={() => setConfirmando(null)} />}
      {posponiendo && <Posponer onElegir={(h) => posponer(posponiendo, h)} onCerrar={() => setPosponiendo(null)} />}
      {aviso && <div className={`toast${aviso.err ? ' err' : ''}`} role="status">{aviso.texto}</div>}
    </div>
  );
}

// La primera vez (o cuando no hay nada del Hub): qué hace «Activar», antes de tocarlo. Nada se prende sin su toque.
function Activar({ vacio, onActivar }: { vacio: boolean; onActivar: () => void }) {
  return (
    <section className="panel activar" aria-labelledby="activar-titulo">
      <h2 id="activar-titulo">Activá tus prioridades</h2>
      <p>{vacio ? 'Hoy no tenés nada pendiente en el Hub. ' : ''}Con un toque, el Hub mira tu mail y tu agenda cada hora y te trae acá lo que necesita una respuesta tuya.</p>
      <ul>
        <li><b>Mails que esperan tu respuesta</b><span>Claude te deja la respuesta escrita; sale desde tu mail solo si la aprobás.</span></li>
        <li><b>Reuniones de hoy y mañana</b><span>Las que tenés que preparar o todavía no respondiste.</span></li>
        <li><b>Facturas, vencimientos y avisos que llegan por mail</b><span>Lo que no es para vos lo descartás y no vuelve.</span></li>
      </ul>
      <button type="button" className="btn primary" onClick={onActivar}>Activar</button>
      <small>Solo lo ves vos. Lo apagás cuando quieras.</small>
    </section>
  );
}

function HubActivo({ hub, onApagar }: { hub: Hub; onApagar: () => void }) {
  return (
    <p className="hub-activo">
      {hub.error ? `El Hub no pudo leer tu mail en la última pasada: ${hub.error}` : hub.pasada_at ? `El Hub miró tu mail a las ${hora(hub.pasada_at)}.` : 'El Hub está mirando tu mail.'}
      {hub.proxima ? ` Vuelve a las ${hora(hub.proxima)}.` : ''}
      {' '}<button type="button" className="btn enlace" onClick={onApagar}>Apagar</button>
    </p>
  );
}

const hora = (iso: string) => new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'America/Argentina/Buenos_Aires' });
// «en su pasada de las 13:38» si se sabe cuándo vuelve su Claude (pasó hace menos de una hora); si no, «en su próxima pasada».
function cuandoPasa(proxima: string | null) { return proxima ? `en su pasada de las ${hora(proxima)}` : 'en su próxima pasada'; }

// El renglón que queda en lugar de la tarjeta. Mientras `vuela`, el destello sale del botón y la tarjeta se achica
// (con movimiento reducido, sin movimiento: aparece el renglón).
function PasadoAClaude({ it, vuela, eleccion, cuando, onDeshacer }: { it: Item; vuela: boolean; eleccion?: string; cuando: string; onDeshacer?: () => void }) {
  return (
    <article className={`panel pasado${vuela ? ' vuela' : ''}`} aria-label={it.titulo} aria-live="polite">
      <span className="chispa"><Icono nombre="claude" /></span>
      <div className="txt">
        <b>{it.titulo}</b>
        <small>{eleccion ? `${eleccion}. ` : ''}Claude lo hace {cuando}.</small>
      </div>
      {onDeshacer && <button type="button" className="btn ghost" onClick={onDeshacer}><Icono nombre="deshacer" />Deshacer</button>}
    </article>
  );
}

// Abajo de la lista: lo que tiene su Claude y lo que ya terminó hoy, con qué hizo.
function EnManosDeClaude({ lista, cuando, onDeshacer }: { lista: EnManos[]; cuando: string; onDeshacer: (m: EnManos) => void }) {
  const enCurso = lista.filter((m) => m.estado === 'en_curso').length;
  return (
    <section className="en-manos" aria-label="En manos de Claude">
      <div className="rotulo"><span>En manos de Claude</span><span>{enCurso ? `${enCurso} en curso` : 'todo listo'}</span></div>
      <div className="panel">
        {lista.map((m) => (
          <div key={m.clave} className={`renglon ${m.estado}`}>
            <span className="marca"><Icono nombre={m.estado === 'listo' ? 'check' : 'claude'} /></span>
            <div className="txt">
              {m.link ? <a href={m.link.startsWith('/') ? `${location.origin}${m.link}` : m.link} target="_blank" rel="noopener">{m.titulo}</a> : <span>{m.titulo}</span>}
              <small>{m.estado === 'listo'
                ? `Hecho a las ${hora(m.hecho_at ?? m.delegado_at)}${m.resultado ? ` · ${m.resultado}` : ''}`
                : `${m.eleccion ? `${m.eleccion}. ` : ''}Lo hace ${cuando}.`}</small>
            </div>
            {m.estado === 'en_curso'
              ? <button type="button" className="btn ghost" onClick={() => onDeshacer(m)}>Deshacer</button>
              : <span className="tag ok sin-punto">Listo</span>}
          </div>
        ))}
      </div>
    </section>
  );
}

// Dónde se puede escribir otra solución: en todo lo que su Claude puede hacer.
const conOtraCosa = (it: Item) => it.acciones.some((a) => a.clave === 'claude' || a.clave === 'elegir' || a.clave === 'mail') || it.tipo !== 'whatsapp';

function Tarjeta({ it, onAccion, onAMano }: { it: Item; onAccion: (a: Accion) => void; onAMano?: (texto: string) => void }) {
  const sem = SEMAFORO[it.semaforo];
  const [escribe, setEscribe] = useState(false);
  const [texto, setTexto] = useState('');
  const listo = texto.trim().length >= 3;
  const cerrar = () => { setEscribe(false); setTexto(''); };
  // Botones (rediseño del 22/12/2026, Ro: «quedó todo muy feo la tipografía, alineación, división»). Tres niveles, siempre
  // en el mismo orden y separados del texto por una línea:
  // 1. Lo recomendado, a todo el ancho y en el color de la marca. En Decisiones, las opciones van una abajo de la otra a todo
  //    el ancho, con el texto a la izquierda (son frases), y la recomendada primera y en color.
  // 2. Las otras acciones de la tarjeta, de a dos y del mismo ancho (Ya la hice, Posponer…).
  // 3. Enlaces livianos en un renglón: Otra cosa…, Abrir y, a la derecha, No me interesa. En Decisiones, Posponer va acá,
  //    para que no compita con las opciones.
  const esPrincipal = (a: Accion) => a.clave === it.recomendada && (a.clave !== 'elegir' || a.opcion === 0);
  const principal = it.acciones.find(esPrincipal) ?? it.acciones.find((a) => a.clave !== 'abrir' && a.clave !== 'descartar' && a.clave !== 'posponer');
  const opciones = it.acciones.filter((a) => a.clave === 'elegir');
  const decision = opciones.length > 0;
  const secundarias = it.acciones.filter((a) => a !== principal && a.clave !== 'elegir' && a.clave !== 'abrir' && a.clave !== 'descartar');
  const abrir = it.acciones.find((a) => a.clave === 'abrir');
  const descartar = it.acciones.find((a) => a.clave === 'descartar');
  const etiqueta = (a: Accion) => (a.clave === 'mail' && it.para ? `${a.etiqueta === 'Contestarle' ? 'Contestarle' : 'Escribirle'} a ${it.para.nombre.split(' ')[0]}` : a.etiqueta);
  const boton = (a: Accion, clase: string) => (
    <button key={`${a.clave}${a.opcion ?? ''}`} type="button" className={`btn ${clase}`} onClick={() => onAccion(a)}>
      <Icono nombre={iconoDe(a)} /><span>{etiqueta(a)}</span>
    </button>
  );
  const conOtra = !!onAMano && conOtraCosa(it);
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
      {escribe ? (
        <form className="acciones otra-cosa" onSubmit={(e) => { e.preventDefault(); if (listo) onAMano?.(texto.trim()); }}>
          <label htmlFor={`otra-${it.clave}`}>¿Qué querés que haga Claude?</label>
          <textarea id={`otra-${it.clave}`} rows={2} maxLength={500} autoFocus value={texto} placeholder="Por ejemplo: escribile a Adaly y preguntale si ya se pagó"
            onChange={(e) => setTexto(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') cerrar(); }} />
          <div className="secundarias angosta">
            <button type="button" className="btn suave" onClick={cerrar}><span>Cancelar</span></button>
            <button type="submit" className="btn primary" disabled={!listo}><Icono nombre="claude" /><span>Que lo haga Claude</span></button>
          </div>
        </form>
      ) : (
        <div className="acciones">
          {decision
            ? <div className="opciones">{[...opciones].sort((a, b) => Number(esPrincipal(b)) - Number(esPrincipal(a))).map((a) => boton(a, `opcion ${esPrincipal(a) ? 'primary' : 'suave'}`))}</div>
            : principal && <div className="principal">{boton(principal, 'primary')}</div>}
          {!decision && secundarias.length > 0 && <div className="secundarias">{secundarias.map((a) => boton(a, 'suave'))}</div>}
          {(conOtra || abrir || descartar || (decision && secundarias.length > 0)) && (
            <div className="terciarias">
              {decision && secundarias.map((a) => boton(a, 'enlace'))}
              {conOtra && <button type="button" className="btn enlace" onClick={() => setEscribe(true)}><Icono nombre="lapiz" /><span>Otra cosa…</span></button>}
              {abrir && boton(abrir, 'enlace')}
              {descartar && boton(descartar, 'enlace aparte')}
            </div>
          )}
        </div>
      )}
    </article>
  );
}

function Confirmar({ a, titulo, onSi, onCerrar }: { a: Accion; titulo: string; onSi: () => void; onCerrar: () => void }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onCerrar(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onCerrar]);
  return (
    <div className="velo" onClick={onCerrar}>
      <div className="hoja" role="dialog" aria-modal="true" aria-labelledby="confirmar-titulo" onClick={(e) => e.stopPropagation()}>
        <h2 id="confirmar-titulo">{a.etiqueta}</h2>
        <p className="confirmar-detalle">{titulo}</p>
        <p className="confirmar-aviso">{a.confirmar}</p>
        <div className="fila">
          <button type="button" className="btn suave" onClick={onCerrar}>Cancelar</button>
          <button type="button" className="btn primary" onClick={onSi}><Icono nombre="claude" />Sí, que lo haga</button>
        </div>
      </div>
    </div>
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
          <button type="button" className="btn suave" onClick={() => onElegir('manana')}><Icono nombre="reloj" />Mañana</button>
          <button type="button" className="btn suave" onClick={() => onElegir('lunes')}><Icono nombre="calendar" />El lunes</button>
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
            <Icono nombre="send" />{mandando ? 'Mandando…' : 'Mandar'}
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
            <Icono nombre="whatsapp" />{mandando ? 'Mandando…' : 'Mandar por WhatsApp'}
          </button>
        </div>
      </div>
    </div>
  );
}
