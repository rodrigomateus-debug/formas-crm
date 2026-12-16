import { useEffect, useRef } from 'react';
import { CINTA, Icon } from './lib';
import { conEscenario, type Victoria } from './victorias';
import './victorias.css';
import { Paisaje } from './ViajesChispin';

export interface Cierre { victoria: Victoria; nombre: string; persona: string; importe: string }

// Mientras la escena tapa la ficha, el primer toque o Enter permite volver a ella.
export function AvisoVictoria({ cierre, enEscena, saltear }: { cierre: Cierre; enEscena: boolean; saltear: () => void }) {
  const { victoria, persona, nombre, importe } = cierre;
  const grito = enEscena && conEscenario(victoria) && victoria.grito;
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
        {importe && <b>{importe}</b>}
        <span title={nombre}>{nombre}</span>
        {persona && <span className="victoria-persona">¡Bien ahí, {persona}!</span>}
      </div>
    </div>
    <button ref={boton} className="btn sm victoria-saltear" type="button" onClick={saltear} title="Saltear el festejo (Esc)">
      Saltear <Icon name="x" size={14} />
    </button>
  </div>;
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

export function EscenaVictoria({ victoria, saltear }: { victoria: Victoria; saltear: () => void }) {
  const { escena } = victoria;
  const baile = escena === 'baile' || escena === 'disco';
  return <div className="victoria-escena" aria-hidden="true" onClick={saltear}>
    {baile ? <>
      <Boliche />
      <div className="victoria-reflectores"><i /><i /><i /><i /></div>
      <div className="victoria-arte">
        <Cintas cantidad={victoria.papelitos} />
        <div className="victoria-podio"><i /></div>
      </div>
    </> : <>
      <Paisaje escena={escena} />
      {escena === 'regalo' && <div className="victoria-arte"><Cintas cantidad={victoria.papelitos} /></div>}
    </>}
  </div>;
}
