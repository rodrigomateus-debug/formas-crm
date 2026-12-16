import { useEffect, useRef, useState } from 'react';
import { Icon } from './lib';
import { TEMAS, useTema, type Tema } from './theme';

// El tema, arriba a la derecha (pedido de Rodrigo del 16/12/2026): antes ocupaba cuatro renglones en el menú del usuario
// para algo que se toca poco. Ahora es un botón chico con el ícono del tema elegido (sol, luna, contraste o pantalla
// para «Automático») y, al tocarlo, un globito con las cuatro opciones. Es de cada navegador (theme.ts): no pasa por el
// servidor, así que lo ven todos los perfiles por igual.
const ICONO: Record<Tema, string> = { auto: 'pantalla', light: 'sol', dark: 'luna', contrast: 'theme' };

export function TemaBoton() {
  const { tema, elegir } = useTema();
  const [abierto, setAbierto] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!abierto) return;
    const fuera = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setAbierto(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setAbierto(false);
    document.addEventListener('mousedown', fuera);
    window.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', fuera); window.removeEventListener('keydown', esc); };
  }, [abierto]);
  const nombre = TEMAS.find(([k]) => k === tema)?.[1] ?? '';
  const usar = (k: Tema) => { elegir(k); setAbierto(false); };
  return (
    <div ref={ref} className="tema-boton">
      <button type="button" className="btn ghost icon tema-btn" onClick={() => setAbierto(!abierto)} aria-haspopup="menu" aria-expanded={abierto}
        aria-label={`Tema: ${nombre}`} title={`Tema: ${nombre}`}>
        <Icon name={ICONO[tema]} size={18} />
      </button>
      {abierto && (
        <div className="popover tema-pop" role="menu" aria-label="Tema">
          {TEMAS.map(([k, l]) => (
            <div key={k} className={`opt${tema === k ? ' on' : ''}`} role="menuitemradio" aria-checked={tema === k} tabIndex={0}
              onClick={() => usar(k)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); usar(k); } }}
              title={k === 'auto' ? 'Sigue al sistema de la compu' : undefined}>
              <Icon name={ICONO[k]} size={16} />{l}
              {tema === k && <span className="check"><Icon name="check" size={16} /></span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
