import { useEffect, useId, useRef, type ReactNode } from 'react';
import { CINTA, Icon } from './lib';
import type { Victoria } from './victorias';
import './victorias.css';

export interface Cierre { victoria: Victoria; nombre: string; persona: string; importe: string }

const GRITOS: Partial<Record<Victoria['escena'], [string, string]>> = {
  baile: ['¡Se picó', 'la pista!'],
  disco: ['¡Que siga', 'el baile!'],
  vuelta: ['¡Vuelta', 'olímpica!'],
  tribuna: ['¡Cómo alienta', 'este equipo!'],
  estadio: ['¡Dale, dale,', 'campeón!'],
  record: ['¡Se rompió', 'el marcador!'],
};

// Mientras la escena tapa la ficha, el primer toque o Enter permite volver a ella.
export function AvisoVictoria({ cierre, enEscena, saltear }: { cierre: Cierre; enEscena: boolean; saltear: () => void }) {
  const { victoria, persona, nombre, importe } = cierre;
  const grito = enEscena && GRITOS[victoria.escena];
  const marcador = enEscena && victoria.escena === 'record' && importe.length <= 13;
  const boton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!enEscena) return;
    const anterior = document.activeElement;
    const salir = boton.current;
    salir?.focus({ preventScroll: true });
    return () => {
      if (anterior instanceof HTMLElement && anterior.isConnected &&
        (document.activeElement === salir || document.activeElement === document.body)) {
        anterior.focus({ preventScroll: true });
      }
    };
  }, [enEscena]);
  return <div className={`victoria-aviso${enEscena ? ' en-escena' : ''}`}>
    <div className="victoria-datos" role="status" aria-atomic="true">
      <span className="victoria-firma">
        <svg viewBox="78 221 544 258" fill="currentColor" aria-hidden="true"><path d={CINTA} /></svg>
        Cierre ganado
      </span>
      <strong className="victoria-grito">{grito ? <>{grito[0]} <em>{grito[1]}</em></> : victoria.titulo}</strong>
      <div className="victoria-negocio">
        {importe && <b>{marcador ? [...importe].map((c, i) => /\d/.test(c)
          ? <i key={i} style={{ animationDelay: `${400 + 58 * i}ms` }}>{c}</i> : c) : importe}</b>}
        <span title={nombre}>{nombre}</span>
        {persona && <span className="victoria-persona">¡Bien ahí, {persona}!</span>}
      </div>
    </div>
    <button ref={boton} className="btn sm victoria-saltear" type="button" onClick={saltear} title="Saltear el festejo (Esc)">
      Saltear <Icon name="x" size={14} />
    </button>
  </div>;
}

// La misma luz lateral recorre las asas, el cáliz y la corona. El sello es el moño oficial.
export function Insignia() {
  const id = useId().replace(/:/g, '');
  const metal = `url(#oro${id})`;
  const borde = `url(#borde${id})`;
  return <>
    <svg viewBox="0 0 80 90" className="chispin-premio victoria-copa">
      <defs>
        <linearGradient id={`oro${id}`}>
          <stop stopColor="#ab520b"/><stop offset=".13" stopColor="#ffbd31"/><stop offset=".25" stopColor="#fffac1"/>
          <stop offset=".43" stopColor="#ffdb59"/><stop offset=".7" stopColor="#f3920b"/>
          <stop offset=".88" stopColor="#cb5908"/><stop offset="1" stopColor="#ffe275"/>
        </linearGradient>
        <linearGradient id={`borde${id}`} x2=".1" y2="1">
          <stop stopColor="#fffce0"/><stop offset=".47" stopColor="#ffda50"/><stop offset="1" stopColor="#d96c0c"/>
        </linearGradient>
      </defs>
      <path d="M21 14H5Q6 44 29 44M59 14H75Q74 44 51 44" fill="none" stroke={borde} strokeWidth="7" strokeLinejoin="round"/>
      <path d="M35 50h10c0 11 0 16 11 20H24c11-4 11-9 11-20" fill={metal} />
      <rect x="29" y="51" width="22" height="6" rx="3" fill={borde} />
      <path d="M13 7H67C66 40 55 53 40 53S14 40 13 7" fill={metal} />
      <path d="M15 14Q46 18 65 10L66 6H14Z" fill="#873a0c" opacity=".42" />
      <rect x="10" y="3" width="60" height="8" rx="4" fill={borde} />
      <circle cx="40" cy="30" r="14" fill="var(--color-brand)" stroke={borde} strokeWidth="2.5"/>
      <path d={CINTA} transform="translate(26 16) scale(.04)" fill="var(--color-accent)"/>
      <rect x="20" y="68" width="40" height="7" rx="3.5" fill={borde}/>
      <rect x="16" y="73" width="48" height="13" rx="4" fill="var(--formas-ink)"/>
      <rect x="23" y="76" width="34" height="7" rx="1.5" fill={metal}/>
    </svg>
    <svg className="chispin-corona" viewBox="0 0 64 42">
      <path d="M10 29 4 8l18 9L32 4l11 13 17-9-6 21Z" fill="#a34c15" />
      <path d="M11 36 4 8Q21 28 32 4 43 28 60 8L53 36Z" fill={metal} stroke={borde} strokeWidth="2.5" strokeLinejoin="round"/>
      <rect x="8" y="30" width="48" height="9" rx="4" fill={borde}/>
      <path d="m32 14 5 7-5 6-5-6Z" fill="var(--formas-indigo)" stroke="#fff7ab" strokeWidth="1.5"/>
      <g fill={borde}><circle cx="4" cy="8" r="4"/><circle cx="32" cy="4" r="4"/><circle cx="60" cy="8" r="4"/></g>
    </svg>
    <span className="victoria-diadema"><i /><i /></span>
    <svg className="victoria-bandera" viewBox="0 0 120 34" preserveAspectRatio="none">
      <path d="M0 17C36 -6 73 37 119 15" fill="none" stroke="var(--formas-cyan)" strokeWidth="28"/>
      <path d="M0 17C36 -6 73 37 119 15" fill="none" stroke="white" strokeWidth="10"/>
      <circle cx="62" cy="16.5" r="4" fill="var(--formas-yellow)" />
    </svg>
  </>;
}

// Una banda de luces con perspectiva. El patrón se repite en la grada, sin un nodo por espectador.
function Estadio() {
  const id = useId().replace(/:/g, '');
  return <svg className="victoria-estadio" viewBox="0 0 1200 420" preserveAspectRatio="none">
    <defs>
      <pattern id={`grada${id}`} width="82" height="36" patternUnits="userSpaceOnUse">
        {Array.from({ length: 32 }, (_, i) => <circle key={i} cx={i * 23 % 82} cy={i * i * 3.8 % 36}
          r={i % 3 === 0 ? 1.7 : .95} fill={i % 7 ? 'white' : 'var(--color-accent)'} opacity={.15 + (i % 5) * .11} />)}
      </pattern>
      <linearGradient id={`pasto${id}`} x2="0" y2="1">
        <stop stopColor="var(--formas-blurple)" /><stop offset="1" stopColor="var(--formas-ink)" />
      </linearGradient>
    </defs>
    <path d="M0 230Q850 450 1200 110V420H0Z" fill="var(--color-brand)" />
    <path d="M0 230Q850 450 1200 110V420H0Z" fill={`url(#grada${id})`} />
    <g stroke="var(--formas-cyan)" fill="none">
      <path d="M0 230Q850 450 1200 110" strokeWidth="5" className="victoria-borde"/>
      <path d="M0 236Q850 456 1200 119" strokeWidth="2" strokeDasharray="10 4"/>
      <path d="M0 281Q850 461 1200 215" strokeWidth="5" opacity=".46"/>
      <path d="M0 286Q850 466 1200 220" strokeWidth="2" strokeDasharray="4 2"/>
    </g>
    <path d="M0 372Q840 420 1200 343V420H0Z" fill={`url(#pasto${id})`} stroke="var(--formas-cyan)" strokeWidth="2"/>
  </svg>;
}

function Boliche() {
  return <>
    <div className="victoria-pista" />
    <div className="victoria-onda">
      {Array.from({ length: 45 }, (_, i) => <i key={i} style={{
        height: `${12 + (i * 29 % 69)}%`, animationDelay: `${-(i * 17 % 12) * .08}s`,
      }} />)}
    </div>
    <div className="victoria-bola"><i /><i /><i /></div>
  </>;
}

// La línea se dibuja desde el centro, se abre y deja una estela al caer.
function Fuego({ x, y, inicio }: { x: number; y: number; inicio: number }) {
  return <svg className="victoria-fuego" viewBox="-66 -66 132 132" style={{ left: `${x}%`, top: `${y}%`, animationDelay: `${inicio}s` }}>
    <g fill="none" stroke="currentColor" strokeLinecap="round" style={{ animationDelay: 'inherit' }}>
      {Array.from({ length: 18 }, (_, i) => (
        <path key={i} transform={`rotate(${i * 20})`} pathLength="1" strokeWidth={i % 2 ? 1.5 : 2.5}
          d={i % 2 ? 'M0 2Q3 26 0 44' : 'M0 4Q-3 28 0 59'}/>
      ))}
    </g>
    {Array.from({ length: 12 }, (_, i) => (
      <circle key={i} transform={`rotate(${i * 30})`} cy={i % 2 ? 35 : 53} r="1.6" fill="white" />
    ))}
  </svg>;
}

// Las cintas caen dentro de la ilustración para dejar el nombre y el importe despejados.
function Cintas({ cantidad }: { cantidad: number }) {
  return <div className="victoria-cintas">
    {Array.from({ length: cantidad }, (_, i) => (
      <i key={i} style={{
        left: `${(i * 37) % 100}%`, color: `var(--formas-bow-${1 + i % 6})`,
        animationDelay: `${(i * 17 % 47) * .04}s`,
        animationDuration: `${1.9 + (i * 11 % 9) * .1}s`,
      }} />
    ))}
  </div>;
}

export function EscenaVictoria({ victoria, hincha, saltear }: { victoria: Victoria; hincha: ReactNode; saltear: () => void }) {
  const { escena } = victoria;
  const baile = escena === 'baile' || escena === 'disco';
  const cantidad = escena === 'record' ? 9 : escena === 'estadio' ? 7 : escena === 'tribuna' ? 5 : 0;
  return <div className="victoria-escena" aria-hidden="true" onClick={saltear}>
    {baile ? <Boliche /> : <Estadio />}
    <div className="victoria-reflectores"><i /><i /><i /><i /></div>
    <div className="victoria-arte">
      <Cintas cantidad={victoria.papelitos} />
      {!baile && <>
        <Fuego x={78} y={18} inicio={.52} />
        <Fuego x={15} y={33} inicio={1.1} />
        {cantidad > 0 && <Fuego x={83} y={55} inicio={2.06} />}
        {escena === 'record' && <>
          <Fuego x={32} y={9} inicio={2.7} />
          <Fuego x={90} y={28} inicio={4.4} />
        </>}
      </>}
      <div className="victoria-podio"><i /></div>
      {cantidad > 0 && <div className="victoria-hinchada">
        {Array.from({ length: cantidad }, (_, i) => (
          <div key={i} className="victoria-hincha" style={{ animationDelay: `${.6 + i * .105}s` }}>{hincha}</div>
        ))}
      </div>}
    </div>
  </div>;
}
