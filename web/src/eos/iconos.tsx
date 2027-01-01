import { Icon } from '../lib';
import type { PARTES, Rol } from '../../../src/eosReglas';

// Un ícono para cada parte de EOS, siempre el mismo en todas las pantallas (docs/EOS.md, «Íconos»): pestañas, títulos, agenda de
// la reunión, nota y configuración salen de acá. Una parte nueva suma el suyo en esta lista, no suelto en la pantalla.
export const ICONO = {
  noticias: 'smile', tablero: 'chart', rocas: 'roca', titulares: 'diario', todos: 'task', uno: 'duo', asuntos: 'pieza', cierre: 'bandera',
  reconocimientos: 'medalla', cascada: 'megafono', nota: 'star', reuniones: 'meeting', trimestre: 'cuarto', configurar: 'settings',
  equipo: 'equipo', empresa: 'company', meta: 'diana', hitos: 'route', riesgo: 'alert', hora: 'timer', distancia: 'video', lugar: 'pin',
  avanza: 'avanza', sonido: 'sound', silencio: 'silencio', solo: 'refresh', mano: 'mano', empezar: 'seguir', grabar: 'mic', repaso: 'spark', roles: 'brujula', recordar: 'despertador', agendar: 'calendar', pregunta: 'pregunta', vincular: 'vinculo', detras: 'eye',
  responsables: 'organigrama', personas: 'credencial', vision: 'horizonte', procesos: 'escalera', valores: 'corazon', flecha: 'sale',
} as const;
// Los cuatro roles de la reunión.
export const ICONO_ROL: Record<Rol, string> = { dirige: 'brujula', policia: 'escudo', anota: 'edit', housekeeping: 'taza' };
// Las siete partes de la reunión, en el orden de PARTES.
type UnoPorParte<T extends readonly unknown[]> = { [K in keyof T]: string };
export const ICONO_PARTE: UnoPorParte<typeof PARTES> = [ICONO.noticias, ICONO.tablero, ICONO.rocas, ICONO.titulares, ICONO.todos, ICONO.asuntos, ICONO.cierre];

// Un ícono que reemplaza a un texto: lo que dice queda en el cartelito y para lectores de pantalla.
export const Ico = ({ name, dice, size = 14, className = '' }: { name: string; dice: string; size?: number; className?: string }) => <span className={`eq-ico ${className}`.trim()} role="img" aria-label={dice} title={dice}><Icon name={name} size={size} /></span>;
