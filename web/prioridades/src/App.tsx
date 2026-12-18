import { useCallback, useEffect, useRef, useState } from 'react';
import { http, type Accion, type Bandeja, type Item, type Semaforo, type Yo } from './api';

// «Prioridades»: la app aparte para el celular (pedido de Ro del 18/12/2026, docs/PRIORIDADES.md). Muestra lo que le toca
// a quien entra, ordenado por un semáforo con texto (no solo color), y cada ítem trae la acción recomendada como botón
// grande. Los botones resuelven en el Hub mismo: «Ya la hice» completa la tarea en Tareas y «Posponer» le mueve la fecha.
// No hay nada guardado aparte. Las pestañas salen del servidor, así las que se suman (Decisiones, Números) aparecen solas.

const SEMAFORO: Record<Semaforo, { texto: string; clase: string }> = {
  rojo: { texto: 'Hoy', clase: 'rojo' },
  amarillo: { texto: 'Esta semana', clase: 'amarillo' },
  verde: { texto: 'Puede esperar', clase: 'verde' },
};
const TIPO: Record<string, string> = { tarea: 'Tarea', whatsapp: 'WhatsApp' };

function fechaLarga(iso: string) {
  const d = new Date(`${iso}T12:00:00Z`);
  const t = new Intl.DateTimeFormat('es-AR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(d);
  return t.charAt(0).toUpperCase() + t.slice(1);
}
function primerNombre(yo: Yo | null) {
  if (!yo) return '';
  return yo.apodo || (yo.name || yo.nombre || '').split(' ')[0] || '';
}
function linkDeHub(link: string) {
  return link.startsWith('/') ? `${window.location.origin}${link}` : link;
}

export default function App() {
  const [yo, setYo] = useState<Yo | null>(null);
  const [datos, setDatos] = useState<Bandeja | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pestana, setPestana] = useState<string | null>(null);
  const [posponiendo, setPosponiendo] = useState<Item | null>(null);
  const [aviso, setAviso] = useState<{ texto: string; mal?: boolean } | null>(null);
  const reloj = useRef<number>();

  const avisar = useCallback((texto: string, mal = false) => {
    setAviso({ texto, mal });
    window.clearTimeout(reloj.current);
    reloj.current = window.setTimeout(() => setAviso(null), 3200);
  }, []);

  const cargar = useCallback(async () => {
    try {
      const d = await http<Bandeja>('GET', '/bandeja');
      setDatos(d);
      setError(null);
    } catch (e) { setError((e as Error).message); }
  }, []);

  useEffect(() => {
    http<Yo>('GET', '/me').then(setYo).catch(() => { /* el saludo es opcional */ });
    cargar();
    // Al volver a la app (desde Darwin, el mail o el Hub) se trae de nuevo: lo resuelto en otro lado sale solo.
    const alVolver = () => { if (document.visibilityState === 'visible') cargar(); };
    document.addEventListener('visibilitychange', alVolver);
    return () => document.removeEventListener('visibilitychange', alVolver);
  }, [cargar]);

  const actual = pestana ?? datos?.pestanas[0]?.clave ?? 'tareas';
  const items = (datos?.items ?? []).filter((i) => (i.pestana ?? 'tareas') === actual);

  const sacar = (clave: string) => setDatos((d) => d && { ...d, items: d.items.filter((i) => i.clave !== clave) });

  const resolver = async (it: Item) => {
    sacar(it.clave);
    try {
      await http('POST', '/bandeja/resolver', { clave: it.clave });
      avisar(it.tipo === 'tarea' ? 'Listo: la tarea quedó hecha en el Hub.' : 'Listo.');
    } catch (e) { avisar((e as Error).message, true); }
    cargar();
  };

  const posponer = async (it: Item, hasta: string) => {
    setPosponiendo(null);
    sacar(it.clave);
    try {
      const r = await http<{ hasta: string }>('POST', '/bandeja/posponer', { clave: it.clave, hasta });
      avisar(`Pospuesta para el ${fechaLarga(r.hasta.slice(0, 10)).toLowerCase()}.`);
    } catch (e) { avisar((e as Error).message, true); }
    cargar();
  };

  const accion = (it: Item, a: Accion) => {
    if (a.clave === 'hecho') return resolver(it);
    if (a.clave === 'posponer') { setAviso(null); return setPosponiendo(it); }
    const link = a.link ?? it.link;
    if (link) window.open(linkDeHub(link), '_blank', 'noopener');
  };

  const nombre = primerNombre(yo);
  return (
    <div className="app">
      <header className="cabecera">
        <p className="fecha">{datos ? fechaLarga(datos.hoy) : '\u00a0'}</p>
        <h1>{nombre ? `Hola, ${nombre}` : 'Prioridades'}</h1>
        {datos && (
          <p className="resumen" aria-live="polite">
            {datos.items.length === 0 ? 'Estás al día.' : (
              <>
                {datos.semaforo.rojo > 0 && <span className="punto rojo">{datos.semaforo.rojo} para hoy</span>}
                {datos.semaforo.amarillo > 0 && <span className="punto amarillo">{datos.semaforo.amarillo} esta semana</span>}
                {datos.semaforo.verde > 0 && <span className="punto verde">{datos.semaforo.verde} pueden esperar</span>}
              </>
            )}
          </p>
        )}
        {datos && datos.pestanas.length > 0 && (
          <nav className="pestanas" role="tablist" aria-label="Qué mirar">
            {datos.pestanas.map((p) => (
              <button key={p.clave} role="tab" type="button" aria-selected={actual === p.clave} className={actual === p.clave ? 'on' : ''} onClick={() => setPestana(p.clave)}>
                {p.nombre}
                {p.total > 0 && <span className={`cuenta${p.rojos ? ' urgente' : ''}`}>{p.total}</span>}
              </button>
            ))}
          </nav>
        )}
      </header>

      <main className="lista">
        {error && (
          <div className="vacio">
            <b>No se pudo traer lo que te toca.</b>
            <span>{error}</span>
            <button type="button" className="btn grande" onClick={cargar}>Probar de nuevo</button>
          </div>
        )}
        {!datos && !error && <div className="cargando" aria-label="Cargando"><span /><span /><span /></div>}
        {datos && items.length === 0 && !error && (
          <div className="vacio">
            <b>Nada pendiente acá.</b>
            <span>No tenés tareas vencidas ni para esta semana, y ningún cliente esperando respuesta.</span>
          </div>
        )}
        {items.map((it, i) => <Tarjeta key={it.clave} it={it} foco={i === 0} onAccion={(a) => accion(it, a)} />)}
      </main>

      {posponiendo && <Posponer it={posponiendo} onElegir={(h) => posponer(posponiendo, h)} onCerrar={() => setPosponiendo(null)} />}
      {aviso && <div className={`aviso${aviso.mal ? ' mal' : ''}`} role="status">{aviso.texto}</div>}
    </div>
  );
}

function Tarjeta({ it, foco, onAccion }: { it: Item; foco: boolean; onAccion: (a: Accion) => void }) {
  const sem = SEMAFORO[it.semaforo];
  const rec = it.acciones.find((a) => a.clave === it.recomendada);
  const otras = it.acciones.filter((a) => a !== rec);
  return (
    <article className={`tarjeta ${sem.clase}${foco ? ' foco' : ''}`} aria-label={it.titulo}>
      {foco && <p className="ahora">Ahora</p>}
      <div className="meta">
        <span className={`semaforo ${sem.clase}`}>{sem.texto}</span>
        <span className="tipo">{TIPO[it.tipo] ?? it.tipo}</span>
      </div>
      <h2>{it.titulo}</h2>
      <p className="detalle">{it.detalle}</p>
      {it.por_que && <p className="porque">{it.por_que}</p>}
      <div className="botones">
        {rec && (
          <button type="button" className="btn principal" onClick={() => onAccion(rec)}>
            {rec.etiqueta}
            <small>Te lo recomendamos</small>
          </button>
        )}
        {otras.map((a) => (
          <button key={a.clave} type="button" className="btn" onClick={() => onAccion(a)}>
            {a.clave === 'abrir' && a.link?.startsWith('/') ? 'Abrir en el Hub' : a.etiqueta}
          </button>
        ))}
      </div>
    </article>
  );
}

function Posponer({ it, onElegir, onCerrar }: { it: Item; onElegir: (hasta: string) => void; onCerrar: () => void }) {
  const [fecha, setFecha] = useState('');
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onCerrar(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onCerrar]);
  return (
    <div className="velo" onClick={onCerrar}>
      <div className="hoja" role="dialog" aria-modal="true" aria-label="Posponer hasta" onClick={(e) => e.stopPropagation()}>
        <p className="hoja-titulo">¿Hasta cuándo la posponés?</p>
        <p className="hoja-sub">{it.titulo}</p>
        <button type="button" className="btn grande" onClick={() => onElegir('manana')}>Mañana</button>
        <button type="button" className="btn grande" onClick={() => onElegir('lunes')}>El lunes</button>
        <div className="otra-fecha">
          <input type="date" aria-label="Otra fecha" value={fecha} onChange={(e) => setFecha(e.target.value)} />
          <button type="button" className="btn" disabled={!fecha} onClick={() => onElegir(fecha)}>Posponer</button>
        </div>
        <button type="button" className="btn fantasma" onClick={onCerrar}>Cancelar</button>
      </div>
    </div>
  );
}
