import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { CINTA, Icon } from './lib';
import { type Cierre } from './EscenaVictoria';
import { conEscenario } from './victorias';
import { TRAVESIAS } from './travesias';
import { Avion, Cubierta, Paisaje } from './PaisajeSteamboat';
import './steamboat.css';

const TIRON = 7719; // Al terminar el primer WebP contestan los silbatos (4150 ms).
const sonido = '/festejos/steamboat-silbido.m4a';
async function rollo(nombre: string) {
  const r = await fetch('/festejos/steamboat-' + nombre + '.webp?v=2');
  if (!r.ok) throw new Error('No se pudo cargar el festejo');
  return r.blob();
}

// Los WebP se reproducen una sola vez. Cada función usa nuevas URL locales para
// arrancar en el cuadro cero, incluso cuando se guardan dos ventas seguidas.
let copias: Promise<Blob[]> | undefined;
export function precargarSteamboat() {
  copias ??= Promise.all([rollo('mickey'), rollo('silbatos')]).catch(() => {
    copias = undefined;
    return [];
  });
  return copias;
}

interface Tanda {
  numero: number;
  total: number;
  reducir: boolean;
  salir: () => void;
  mudo: boolean;
  silenciar: (valor: boolean) => void;
}

export function Steamboat({ cierre, saltear, tanda }: { cierre: Cierre; saltear: () => void; tanda?: Tanda }) {
  const { victoria, importe, nombre, persona } = cierre;
  const { escena, titulo, ms } = TRAVESIAS[victoria.escena];
  const grande = conEscenario(victoria);
  const conSilbatos = victoria.desde >= 14_650_000;
  const [rollos, setRollos] = useState<string[]>();
  const [silbatos, setSilbatos] = useState(false);
  const [sinSonido, setSinSonido] = useState(false);
  const mudo = tanda?.mudo ?? sinSonido;
  const [sinAudio, setSinAudio] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  const boton = useRef<HTMLButtonElement>(null);
  const controles = useRef<HTMLDivElement>(null);
  const empieza = !!rollos?.length;
  const enCola = !!tanda;
  const reducir = tanda?.reducir;
  const salir = tanda?.salir ?? saltear;

  useEffect(() => {
    let activo = true;
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const anterior = document.activeElement;
    const botones = controles.current;
    if (grande || enCola) boton.current?.focus({ preventScroll: true });
    media.addEventListener('change', salir);
    let urls: string[] = [];
    const limite = reducir ? undefined : setTimeout(() => { activo = false; setRollos([]); }, 1500);
    if (!reducir) void precargarSteamboat().then(async (archivos) => {
      if (!activo) return;
      urls = archivos.map((b) => URL.createObjectURL(b));
      try {
        if (urls.length) {
          const imagen = new Image();
          imagen.src = urls[0];
          await imagen.decode();
        }
        if (activo) setRollos(urls);
      } catch { if (activo) setRollos([]); }
      clearTimeout(limite);
    });
    return () => {
      activo = false;
      clearTimeout(limite);
      urls.forEach((url) => URL.revokeObjectURL(url));
      media.removeEventListener('change', salir);
      if (anterior instanceof HTMLElement && anterior.isConnected &&
        (botones?.contains(document.activeElement) || document.activeElement === document.body)) {
        anterior.focus({ preventScroll: true });
      }
    };
  }, [grande, salir, enCola, reducir]);

  useEffect(() => {
    // Si no se pudo reproducir, el cartel queda hasta que la persona decida avanzar o volver más tarde.
    if (!rollos || (enCola && !empieza)) return;
    const pista = audio.current;
    const fin = setTimeout(saltear, empieza ? ms : 3200);
    const respuesta = empieza && conSilbatos ? setTimeout(() => setSilbatos(true), TIRON) : undefined;
    if (empieza && pista) {
      pista.volume = .55;
      void pista.play().catch(() => setSinAudio(true));
    }
    return () => { pista?.pause(); clearTimeout(fin); clearTimeout(respuesta); };
  }, [rollos, empieza, conSilbatos, ms, saltear, enCola]);

  return <div className={`chispin-steamboat ${grande && empieza ? 'sb-sala' : 'sb-mini'}`}
    data-travesia={escena} style={{ '--sb-ms': ms + 'ms' } as CSSProperties} onClick={salir}>
    {!reducir && <audio ref={audio} src={sonido} preload="auto" muted={mudo} />}
    <div className="sb-pelicula">
      {empieza && <div className="sb-plano" aria-hidden="true">
        <div className="sb-iris">
          <Paisaje escena={escena} />
          <div className="sb-barco">
            <Cubierta larga={conSilbatos} coro={silbatos} />
            {silbatos
              ? <img key="coro" className="sb-coro" src={rollos[1]} alt="" draggable={false} onError={salir} />
              : <img key="timon" className="sb-timon" src={rollos[0]} alt="" draggable={false} onError={salir} />}
          </div>
          {escena === 'avion' && <Avion />}
        </div>
      </div>}
      <div className="sb-cartel" role="status" aria-atomic="true">
        <span className="sb-firma"><svg viewBox="78 221 544 258" fill="currentColor" aria-hidden="true"><path d={CINTA} /></svg>
          Cierre ganado{tanda && tanda.total > 1 && ` · ${tanda.numero} de ${tanda.total}`}</span>
        <strong>{titulo}</strong>
        <div className="sb-venta">{importe && <b>{importe}</b>}<span title={nombre}>{nombre}</span></div>
        <em>¡Bien ahí, {persona}!</em>
      </div>
      <div className="sb-controles" ref={controles}>
        {empieza && !sinAudio && <button type="button" onClick={(e) => { e.stopPropagation(); (tanda?.silenciar ?? setSinSonido)(!mudo); }}
          aria-label={mudo ? 'Activar sonido' : 'Silenciar'} title={mudo ? 'Activar sonido' : 'Silenciar'}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 9h4l5-4v14l-5-4H3Z" />
            <path d={mudo ? 'M16 10l5 5m0-5-5 5' : 'M16 9q3 3 0 6m3-9q6 6 0 12'} />
          </svg>
        </button>}
        {tanda && <button type="button" title="Guardar para después (Esc)" onClick={(e) => { e.stopPropagation(); salir(); }}>Después</button>}
        <button type="button" ref={boton} title={tanda ? 'Marcar como visto' : 'Saltear el festejo (Esc)'}
          onClick={(e) => { e.stopPropagation(); saltear(); }}>
          {tanda ? (tanda.numero < tanda.total ? 'Siguiente' : 'Listo') : <>Saltear <Icon name="x" size={15} /></>}
        </button>
      </div>
    </div>
  </div>;
}
