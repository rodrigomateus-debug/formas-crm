import type { ReactNode } from 'react';
import type { Victoria } from './victorias';
import './victorias.css';

function Boliche() {
  return <>
    <div className="victoria-bola"><i /><i /><i /></div>
    <div className="victoria-pista" />
    {[0, 1, 2, 3, 4, 5].map((n) => (
      <svg key={n} className="victoria-nota" viewBox="0 0 28 30"
        style={{ left: `${26 + n * 9}%`, animationDelay: `${.3 + n * .39}s` }}>
        <path fill="currentColor" d="M9 5 26 1v19c0 5-10 7-10 1 0-3 4-5 7-4V8l-11 3v13c0 5-11 7-11 1 0-3 4-5 8-4Z" />
      </svg>
    ))}
  </>;
}

// Un estallido completo usa una sola animación, con trazos radiales y puntos de luz.
function Estrella({ x, y, segundo }: { x: number; y: number; segundo: number }) {
  return <svg className="victoria-estrella" viewBox="-60 -60 120 120"
    style={{ left: `${x}%`, top: `${y}%`, animationDelay: `${segundo}s` }}>
    {Array.from({ length: 12 }, (_, i) => (
      <g key={i} transform={`rotate(${i * 30})`} fill="currentColor">
        <path d="M0 12Q-3 24 0 42Q3 24 0 12Z" />
        <circle cy="50" r="2.2" />
        <path d="m9 29 1 5 4 1-4 1-1 5-1-5-4-1 4-1Z" fill="white" />
      </g>
    ))}
  </svg>;
}

export function EscenaVictoria({ victoria, hincha }: { victoria: Victoria; hincha: ReactNode }) {
  const { escena } = victoria;
  const baile = escena === 'baile' || escena === 'disco';
  const estadio = escena === 'estadio' || escena === 'record';
  const record = escena === 'record';
  const cantidad = record ? 9 : estadio ? 7 : escena === 'tribuna' ? 5 : 0;
  return <div className="victoria-escena" aria-hidden="true">
    {(baile || estadio) && <div className="victoria-reflectores"><i /><i /><i /><i /></div>}
    {baile ? <Boliche /> : <>
      {estadio && <>
        <div className="victoria-tribuna" />
        <div className="victoria-grito">
          <span>{record ? '¡Se rompió' : '¡Dale, dale'}</span>
          <strong>{record ? 'el marcador!' : 'campeón!'}</strong>
        </div>
      </>}
      <Estrella x={18} y={32} segundo={.55} />
      <Estrella x={83} y={26} segundo={1.08} />
      {cantidad > 0 && <><Estrella x={11} y={12} segundo={1.6} /><Estrella x={84} y={44} segundo={2.2} /></>}
      {record && <><Estrella x={8} y={55} segundo={3.4} /><Estrella x={93} y={50} segundo={3.8} /></>}
      {cantidad > 0 && <div className="victoria-hinchada">
        {Array.from({ length: cantidad }, (_, i) => (
          <div key={i} className="victoria-hincha" style={{ animationDelay: `${.5 + i * .12}s` }}>{hincha}</div>
        ))}
      </div>}
    </>}
  </div>;
}
