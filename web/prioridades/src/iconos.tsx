// Íconos de los botones de Prioridades (pedido de Ro del 21/12/2026: «ponele iconitos para identificar las distintas
// acciones; si lo hace Claude, el iconito de Claude»). Son los mismos trazos del juego de íconos del Hub (web/src/lib.tsx,
// `Icon`), copiados acá para no sumarle todo el Hub a la app; si cambian allá, copiarlos de nuevo. «claude» es el destello
// de Claude: lo hace su Claude en la próxima pasada (o escribe el borrador que la persona manda).
import type { Accion } from './api';

const TRAZOS: Record<string, string> = {
  claude: 'M12 2.5v6M12 15.5v6M2.5 12h6M15.5 12h6M5.3 5.3l4.2 4.2M14.5 14.5l4.2 4.2M18.7 5.3l-4.2 4.2M9.5 14.5l-4.2 4.2M8.4 3.3l1.6 3.9M14 16.8l1.6 3.9M3.3 15.6l3.9-1.6M16.8 10l3.9-1.6',
  check: 'M5 12l5 5 9-10',
  reloj: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  external: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
  x: 'M6 6l12 12M18 6L6 18',
  email: 'M3 5h18v14H3zM3 6l9 7 9-7',
  whatsapp: 'M4 20l1.3-3.9A8 8 0 1 1 8 19zM9 9c0 3 2 6 6 6l1-1.5-2-1-1 1c-1-.5-2-1.5-2.5-2.5l1-1-1-2z',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M8 14h2M14 14h2M8 17h2',
  deal: 'M3 7h18v12H3zM8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 12h18',
  flag: 'M5 21V4M5 4h11l-2 4 2 4H5',
  send: 'M4 12l16-8-6 16-2.5-6.5z',
  pausa: 'M9 5v14M15 5v14',
  deshacer: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  lapiz: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
};

export function Icono({ nombre }: { nombre: keyof typeof TRAZOS }) {
  return (
    <svg className="icono" data-icono={nombre} viewBox="0 0 24 24" width={18} height={18} fill="none" stroke="currentColor" strokeWidth={1.8}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={TRAZOS[nombre]} />
    </svg>
  );
}

// Qué ícono lleva cada acción: el de Claude cuando lo hace Claude; si no, lo que hace el botón.
export function iconoDe(a: Accion): keyof typeof TRAZOS {
  switch (a.clave) {
    case 'claude': return 'claude';
    case 'elegir': return a.hace === 'hub' ? 'deal' : a.hace === 'nada' ? 'pausa' : 'claude';
    case 'mail': return 'email';
    case 'whatsapp': return 'whatsapp';
    case 'hecho': return 'check';
    case 'posponer': return 'reloj';
    case 'seguimiento': return 'calendar';
    case 'cierre': return 'flag';
    case 'abrir': return 'external';
    case 'descartar': return 'x';
    default: return 'check';
  }
}
