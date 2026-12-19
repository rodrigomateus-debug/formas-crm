import { useCallback, useEffect, useRef, useState } from 'react';
import { http, type Accion, type Bandeja, type Item, type Semaforo } from './api';

// Prioridades (docs/PRIORIDADES.md): los pendientes de quien entra, por semáforo, con la acción recomendada como botón
// principal. Los botones llaman a /api/bandeja, que cambia la tarea en Tareas.

const SEMAFORO: Record<Semaforo, { texto: string; clase: string }> = {
  rojo: { texto: 'Urgente', clase: 'bad' },
  amarillo: { texto: 'Esta semana', clase: 'warn' },
  verde: { texto: 'Puede esperar', clase: 'ok' },
};

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const fecha = (iso: string) => `${DIAS[new Date(`${iso}T12:00:00Z`).getUTCDay()]} ${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

export default function App() {
  const [datos, setDatos] = useState<Bandeja | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [posponiendo, setPosponiendo] = useState<Item | null>(null);
  const [aviso, setAviso] = useState<{ texto: string; err?: boolean } | null>(null);
  const reloj = useRef<number>();

  const avisar = useCallback((texto: string, err = false) => {
    setAviso({ texto, err });
    window.clearTimeout(reloj.current);
    reloj.current = window.setTimeout(() => setAviso(null), 3000);
  }, []);

  const cargar = useCallback(async () => {
    try {
      setDatos(await http<Bandeja>('GET', '/bandeja'));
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
      avisar('Tarea hecha.');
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

  const accion = (it: Item, a: Accion) => {
    if (a.clave === 'hecho') return resolver(it);
    if (a.clave === 'posponer') { setAviso(null); return setPosponiendo(it); }
    const link = a.link ?? it.link;
    if (link) window.open(link.startsWith('/') ? `${location.origin}${link}` : link, '_blank', 'noopener');
  };

  return (
    <div className="app">
      <header className="barra">
        <h1>Prioridades</h1>
        {datos && <span className="fecha">{fecha(datos.hoy)}</span>}
      </header>
      <main className="lista">
        {error && (
          <div className="estado">
            <span>{error}</span>
            <button type="button" className="btn" onClick={cargar}>Probar de nuevo</button>
          </div>
        )}
        {!datos && !error && <div className="estado">Cargando…</div>}
        {datos && !error && datos.items.length === 0 && <div className="estado">Nada pendiente.</div>}
        {datos?.items.map((it) => <Tarjeta key={it.clave} it={it} onAccion={(a) => accion(it, a)} />)}
      </main>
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
        {it.tipo === 'whatsapp' && <span className="tipo">WhatsApp</span>}
      </div>
      <h2>{it.titulo}</h2>
      <p className="detalle">{it.detalle}</p>
      <div className="acciones">
        {it.acciones.map((a) => {
          const clase = a.clave === it.recomendada ? ' primary' : a.clave === 'abrir' ? ' ghost' : ' suave';
          return (
            <button key={a.clave} type="button" className={`btn${clase}`} onClick={() => onAccion(a)}>{a.etiqueta}</button>
          );
        })}
      </div>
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
