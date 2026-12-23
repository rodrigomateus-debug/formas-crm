import { EMPRESA, type ClaveEmpresa } from '../empresa';
import type { Tema } from './marketing';

// Los textos de cada empresa que usa solo el servidor: qué vende (para la IA y las plantillas de inicio) y sobre qué temas
// escribe. El nombre, los dominios y la marca están en src/empresa.ts.

export interface TextosEmpresa {
  paraIa: string;             // la primera línea de las instrucciones de la IA de plantillas
  temas: Tema[];              // los temas de fábrica; después se cambian en Marketing
  bienvenida: string;         // qué hace la empresa, en la plantilla «Bienvenida»
  temporada: { clave: string; nombre: string; descripcion: string; asunto: string; titulo: string; texto: string; aviso: string; boton: string };
}

const TEXTOS: Record<ClaveEmpresa, TextosEmpresa> = {
  formas: {
    paraIa: 'Escribís mails de marketing para Formas Publicitarias, una empresa de Buenos Aires que vende productos promocionales y merchandising corporativo personalizado con el logo del cliente (termos, botellas, mochilas, cuadernos, kits de bienvenida, ropa, regalos de fin de año). Sus clientes son empresas (B2B): Recursos Humanos, Marketing y Compras. Cada cliente tiene un comercial de Formas asignado.',
    temas: [
      { clave: 'catalogos', nombre: 'Catálogos y novedades' },
      { clave: 'eventos', nombre: 'Eventos' },
      { clave: 'ofertas_shop', nombre: 'Ofertas de formas.shop' },
    ],
    bienvenida: 'En Formas hacemos productos promocionales y regalos corporativos con el logo de {{empresa}}: desde el kit de bienvenida para el equipo hasta los regalos de fin de año.',
    temporada: {
      clave: 'fin-de-ano', nombre: 'Fin de año', descripcion: 'Los regalos corporativos de fin de año, con fecha límite.',
      asunto: '{{nombre|Hola}}, ¿ya pensaste los regalos de fin de año?',
      titulo: 'Los regalos de fin de año, resueltos',
      texto: '{{nombre|Hola}}, se acerca fin de año y queremos ayudarte a que {{empresa}} llegue con un regalo que se use todo el año.\n\nAlgunas ideas que están saliendo mucho:\n- Termos y botellas con el logo\n- Kits de escritorio\n- Mochilas y bolsos',
      aviso: 'Así llegamos a entregar antes de las fiestas.', boton: 'Armemos tu regalo',
    },
  },
  soutex: {
    paraIa: 'Escribís mails de marketing para Soutex, una empresa textil de Buenos Aires que diseña y fabrica uniformes e indumentaria de trabajo personalizada para empresas, con el logo del cliente bordado, estampado o sublimado. Sus clientes son empresas (B2B): Recursos Humanos, Seguridad e Higiene y Compras. Cada cliente tiene un comercial de Soutex asignado.',
    temas: [
      { clave: 'catalogos', nombre: 'Catálogos y novedades' },
      { clave: 'eventos', nombre: 'Eventos' },
    ],
    bienvenida: 'En Soutex hacemos los uniformes y la indumentaria de trabajo de {{empresa}}, desde el diseño hasta la entrega, con tu logo bordado, estampado o sublimado.',
    temporada: {
      clave: 'cambio-de-temporada', nombre: 'Cambio de temporada', descripcion: 'Renovar los uniformes antes de la próxima temporada, con fecha límite.',
      asunto: '{{nombre|Hola}}, ¿ya pensaste los uniformes de [temporada]?',
      titulo: 'Los uniformes de [temporada], resueltos',
      texto: '{{nombre|Hola}}, se acerca el cambio de temporada y queremos ayudarte a que el equipo de {{empresa}} esté vestido a tiempo.\n\nLo que más nos piden:\n- Camisas y chombas con el logo\n- Pantalones de trabajo\n- Camperas y abrigo',
      aviso: 'Así llegamos a entregar antes del cambio de temporada.', boton: 'Armemos tus uniformes',
    },
  },
};

export const TEXTOS_EMPRESA = TEXTOS[EMPRESA.clave];
