// Piezas de los clickeables del Hub, para que cada función se vea igual en todas las pantallas (docs/BOTONES.md).
// Los botones de acción siguen siendo <button className="btn …">: principal (primary), secundario (sin variante),
// liviano (ghost) y peligro (danger). Acá van los que tienen una regla que conviene no olvidar.
import type { ButtonHTMLAttributes, KeyboardEvent, ReactNode, SyntheticEvent } from 'react';
import { Icon } from './lib';

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'>;

// Botón de solo ícono: el texto es obligatorio, porque es el cartelito al pasar el mouse y el nombre para lectores de
// pantalla. Solo para íconos que todos reconocen (cerrar, más opciones, editar, actualizar, copiar, adjuntar).
export function BotonIcono({ icono, titulo, chico, className = '', type = 'button', ...resto }: Omit<Props, 'title'> & {
  icono: string; titulo: string; chico?: boolean;
}) {
  return (
    <button type={type} className={`btn ghost icon${chico ? ' sm' : ''} ${className}`.trim()} title={titulo} aria-label={titulo} {...resto}>
      <Icon name={icono} size={chico ? 14 : 16} />
    </button>
  );
}

// Cerrar un panel, un aviso o una ventana: siempre la X del juego de íconos, nunca «×» escrito.
export function BotonCerrar({ titulo = 'Cerrar', chico, ...resto }: Props & { titulo?: string; chico?: boolean }) {
  return <BotonIcono icono="x" titulo={titulo} chico={chico} {...resto} />;
}

// Más opciones: los tres puntos horizontales, uno por fila o tarjeta, siempre a la derecha.
export function BotonMas({ titulo = 'Más opciones', chico, abierto, ...resto }: Props & { titulo?: string; chico?: boolean; abierto?: boolean }) {
  return <BotonIcono icono="dots" titulo={titulo} chico={chico} aria-haspopup="menu" aria-expanded={abierto} {...resto} />;
}

// Filtro que se prende y apaga: un chip. Prendido = celeste con tilde. Nunca con forma de botón ni de casilla.
export function ChipFiltro({ on, children, className = '', type = 'button', ...resto }: Props & { on: boolean; children: ReactNode }) {
  return (
    <button type={type} className={`chip filtro${on ? ' on' : ''} ${className}`.trim()} aria-pressed={on} {...resto}>
      {on && <Icon name="check" size={13} />}{children}
    </button>
  );
}

// Mostrar y ocultar: la flecha apunta a la derecha cerrado y para abajo abierto, al lado de lo que despliega.
export function MostrarOcultar({ abierto, children, className = '', type = 'button', ...resto }: Props & { abierto: boolean; children: ReactNode }) {
  return (
    <button type={type} className={`btn ghost sm mostrar ${className}`.trim()} aria-expanded={abierto} {...resto}>
      <span className={`mostrar-flecha${abierto ? ' abierta' : ''}`}><Icon name="chevron" size={14} /></span>{children}
    </button>
  );
}

// Agregar dentro de una lista o tarjeta: liviano, con «+» de ícono y el texto «Agregar …» (o el nombre de lo que se suma).
export function BotonAgregar({ children, chico = true, className = '', type = 'button', ...resto }: Props & { children: ReactNode; chico?: boolean }) {
  return (
    <button type={type} className={`btn ghost${chico ? ' sm' : ''} agregar ${className}`.trim()} {...resto}>
      <Icon name="plus" size={chico ? 14 : 16} />{children}
    </button>
  );
}

// Fila de tabla que abre algo: se clickea, se llega con Tab y se abre con Enter (docs/BOTONES.md, «Fila clickeable»).
export function filaClic(abrir: () => void) {
  return {
    tabIndex: 0,
    onClick: abrir,
    onKeyDown: (e: KeyboardEvent) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); abrir(); } },
  };
}

// Opción de un menú hecho a mano: con teclado y rol de menú, como las de MenuMas.
export function opcionMenu(elegir: (e: SyntheticEvent) => void) {
  return {
    role: 'menuitem' as const,
    tabIndex: 0,
    onClick: elegir,
    onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); elegir(e); } },
  };
}
