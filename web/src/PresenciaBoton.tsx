import { useEffect, useRef, useState } from 'react';
import { Beta } from './beta';
import { UserAvatar } from './components';
import { Icon, useMeta, userName } from './lib';
import { usePersonas, type Persona } from './presencia';

// Las fotos de quienes están usando el Hub ahora, arriba a la derecha al lado del tema (pedido de Rodrigo del 24/12/2026;
// docs/PRESENCIA.md). Al pasar el mouse o tocar, quiénes son. Tres casos, una sola entrada por persona:
// - A mano: su foto. Apagada, si hace unos minutos que no lo toca.
// - Con Claude: la carita de un agente con su foto chiquita abajo.
// - Las dos cosas: su foto con el agente chiquito abajo.
// Y el puntito de estado de siempre, abajo a la derecha (28/12/2026): verde lleno, lo está usando; aro ámbar, ausente (cambia también la
// forma, para no depender del color). Lo lleva quien tiene el Hub abierto; quien solo usa Claude no, porque puede no estar ahí.
const FOTOS = 4;

function Foto({ p }: { p: Persona }) {
  const punto = p.abierto && <span className={`presencia-punto${p.activo ? '' : ' ausente'}`} aria-hidden="true" />;
  const agente = <span className="avatar presencia-agente"><Icon name="agente" /></span>;
  const foto = <UserAvatar id={p.id} />;
  if (!p.claude) return <span className={`presencia-foto${p.activo ? '' : ' quieto'}`}>{foto}{punto}</span>;
  return <span className={`presencia-foto ${p.activo ? 'ambos' : 'claude'}`}>{p.activo ? foto : agente}<span className="chiquita">{p.activo ? agente : foto}</span>{punto}</span>;
}

function comoLoUsa(p: Persona) {
  const min = p.claude ? Math.max(0, Math.floor((Date.now() - p.claude) / 60_000)) : 0;
  const claude = p.claude ? `Con Claude, ${min ? `hace ${min} min` : 'recién'}` : '';
  const enPantalla = p.activo ? 'Usándolo ahora' : p.abierto ? 'Ausente' : '';
  return [enPantalla, claude].filter(Boolean).join(' · ');
}

export function PresenciaBoton() {
  const { meta } = useMeta();
  const personas = usePersonas();
  const [abierto, setAbierto] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const espera = useRef(0);
  useEffect(() => () => clearTimeout(espera.current), []);
  useEffect(() => {
    if (!abierto) return;
    const fuera = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setAbierto(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setAbierto(false);
    document.addEventListener('mousedown', fuera);
    window.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', fuera); window.removeEventListener('keydown', esc); };
  }, [abierto]);
  if (!meta.presencia?.ve || !personas?.length) return null;
  const yo = meta.presencia.yo;
  const usando = (p: Persona) => p.activo || !!p.claude;
  // Primero quienes lo están usando, por nombre; uno mismo, al final.
  const orden = personas.map((p) => ({ ...p, nombre: userName(meta, p.id) }))
    .sort((a, b) => Number(a.id === yo) - Number(b.id === yo) || Number(usando(b)) - Number(usando(a)) || a.nombre.localeCompare(b.nombre, 'es'));
  const fotos = orden.length > FOTOS ? orden.slice(0, FOTOS - 1) : orden;
  const titulo = orden.length === 1 ? (orden[0].id === yo ? 'Solo vos en el Hub' : '1 persona en el Hub') : `${orden.length} personas en el Hub`;
  const mouse = (abrir: boolean) => (e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    clearTimeout(espera.current);
    espera.current = window.setTimeout(() => setAbierto(abrir), abrir ? 120 : 250);
  };
  return (
    <div ref={ref} className="presencia" onPointerEnter={mouse(true)} onPointerLeave={mouse(false)}>
      <button type="button" className="presencia-btn" aria-expanded={abierto} aria-label={`${titulo}: ver quiénes`}
        onClick={() => { clearTimeout(espera.current); setAbierto(true); }}>
        {fotos.map((p) => <Foto key={p.id} p={p} />)}
        {orden.length > fotos.length && <span className="avatar presencia-mas">+{orden.length - fotos.length}</span>}
      </button>
      {abierto && (
        <div className="popover presencia-pop" role="group" aria-label={titulo}>
          <div className="presencia-titulo">{titulo}<Beta de="presencia" /></div>
          {orden.map((p) => (
            <div key={p.id} className={`presencia-fila${usando(p) ? '' : ' quieta'}`}>
              <Foto p={p} />
              <span><b>{p.nombre}{p.id === yo && ' (vos)'}</b><span className="small muted">{comoLoUsa(p)}</span></span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
