import type { Ctx } from './env';
import { HttpError } from './env';
import { asegurarVer, type Bloque, type Fila, type Seccion } from './plantillas';

// Email marketing, parte 4.5 (docs/EMAIL-MARKETING.md): la galería de plantillas de inicio de Formas.
//
// Al crear una plantilla se elige una de estas (o en blanco, o con IA) y se abre en el editor como una plantilla nueva:
// cambiarla no toca la de inicio. Usan solo bloques que no necesitan nada externo (sin fotos ni catálogos), así se ven
// completas; lo que hay que completar va entre corchetes ([fecha], [producto]). Pasan la revisión antispam.

export interface Inicio { clave: string; nombre: string; descripcion: string; asunto: string; preheader: string; bloques: Fila[] }

const t = (texto: string, estilo?: Bloque['estilo']): Bloque => ({ tipo: 'titulo', texto, ...(estilo ? { estilo } : {}) });
const p = (texto: string, estilo?: Bloque['estilo']): Bloque => ({ tipo: 'texto', texto, ...(estilo ? { estilo } : {}) });
const btn = (texto: string, alinear?: 'center'): Bloque => ({ tipo: 'boton', texto, url: 'https://formas.ar', ...(alinear ? { estilo: { alinear } } : {}) });
const firma: Bloque = { tipo: 'firma' };
const sep: Bloque = { tipo: 'separador' };
const tres = (items: Array<[string, string]>, fondo?: string): Seccion => ({
  tipo: 'seccion', anchos: [33, 34, 33], ...(fondo ? { estilo: { fondo } } : {}),
  columnas: items.map(([titulo, texto]) => ({ bloques: [t(titulo, { tam: 18, alinear: 'center' }), p(texto, { tam: 14, alinear: 'center' })] })),
});
const caja = (bloques: Bloque[], fondo = '#f2f3f7'): Seccion => ({ tipo: 'seccion', columnas: [{ bloques }], estilo: { fondo } });

export const INICIOS: Inicio[] = [
  {
    clave: 'bienvenida', nombre: 'Bienvenida', descripcion: 'Para un contacto o cliente nuevo: quiénes somos y cómo seguimos.',
    asunto: '{{nombre|Hola}}, te damos la bienvenida a Formas', preheader: 'Tu comercial y lo que podemos hacer por {{empresa}}',
    bloques: [
      t('{{nombre|Hola}}, te damos la bienvenida'),
      p('Gracias por sumarte. En Formas hacemos productos promocionales y regalos corporativos con el logo de {{empresa}}: desde el kit de bienvenida para el equipo hasta los regalos de fin de año.\n\nTu comercial es {{comercial}}, que te va a acompañar en cada pedido.'),
      tres([['Asesoramiento', 'Te ayudamos a elegir según tu presupuesto y tu público.'], ['Muestras', 'Ves y tocás el producto antes de decidir.'], ['Entrega', 'Coordinamos la entrega en tus oficinas.']], '#eef6e4'),
      btn('Ver lo que hacemos', 'center'),
      firma,
    ],
  },
  {
    clave: 'lanzamiento', nombre: 'Lanzamiento de producto', descripcion: 'Presentar un producto nuevo y que pidan una muestra.',
    asunto: 'Llegó [producto], con el logo de {{empresa}}', preheader: 'Lo podés ver en una muestra antes de decidir',
    bloques: [
      t('Llegó [producto]'),
      p('{{nombre|Hola}}, te cuento la novedad: ya tenemos [producto], listo para personalizar con el logo de {{empresa}}.\n\n- [Característica 1]\n- [Característica 2]\n- [Característica 3]'),
      { tipo: 'tabla', encabezado: true, filas: [['Modelo', 'Mínimo', 'Entrega'], ['[Modelo]', '[50]', '[15 días]']] },
      caja([{ tipo: 'destacado', titulo: 'Pedí una muestra', texto: 'Te la llevamos para que la veas con tu equipo.' }, btn('Quiero una muestra', 'center')]),
      firma,
    ],
  },
  {
    clave: 'fin-de-ano', nombre: 'Fin de año', descripcion: 'Los regalos corporativos de fin de año, con fecha límite.',
    asunto: '{{nombre|Hola}}, ¿ya pensaste los regalos de fin de año?', preheader: 'Para llegar a tiempo, los pedidos se cierran el [fecha]',
    bloques: [
      t('Los regalos de fin de año, resueltos'),
      p('{{nombre|Hola}}, se acerca fin de año y queremos ayudarte a que {{empresa}} llegue con un regalo que se use todo el año.\n\nAlgunas ideas que están saliendo mucho:\n- Termos y botellas con el logo\n- Kits de escritorio\n- Mochilas y bolsos'),
      caja([{ tipo: 'destacado', titulo: 'Pedidos hasta el [fecha]', texto: 'Así llegamos a entregar antes de las fiestas.' }], '#fff4d6'),
      btn('Armemos tu regalo', 'center'),
      firma,
    ],
  },
  {
    clave: 'catalogo', nombre: 'Catálogo', descripcion: 'Mandar un catálogo y saber quién lo abre (sumale el bloque Catálogo).',
    asunto: 'El catálogo de [temporada] para {{empresa}}', preheader: 'Las novedades de la temporada en un solo lugar',
    bloques: [
      t('El catálogo de [temporada]'),
      p('{{nombre|Hola}}, te comparto el catálogo con todas las novedades de la temporada. Si algo te interesa, respondé este mail y te armo una propuesta.'),
      btn('Ver el catálogo'),
      sep,
      p('**¿Necesitás algo puntual?** Contame para qué es, cuántas unidades y para cuándo, y te propongo opciones.'),
      firma,
    ],
  },
  {
    clave: 'reactivacion', nombre: 'Reactivación', descripcion: 'Para un cliente que hace tiempo no compra.',
    asunto: '{{nombre|Hola}}, ¿seguimos en contacto?', preheader: 'Te cuento lo nuevo desde tu último pedido',
    bloques: [
      t('Hace un tiempo que no hablamos'),
      p('{{nombre|Hola}}, quería saber cómo están en {{empresa}} y contarte lo nuevo desde tu último pedido.'),
      tres([['Productos nuevos', 'Sumamos [cantidad] productos esta temporada.'], ['Mejores plazos', 'Entregamos en [días] días hábiles.'], ['Tu comercial', '{{comercial}} te arma una propuesta a medida.']]),
      btn('Contame qué necesitás', 'center'),
      firma,
    ],
  },
  {
    clave: 'newsletter', nombre: 'Novedades del mes', descripcion: 'Un resumen con varias novedades en columnas.',
    asunto: 'Las novedades de Formas de [mes]', preheader: 'Productos nuevos, ideas y fechas para tener en cuenta',
    bloques: [
      t('Novedades de [mes]'),
      p('{{nombre|Hola}}, te dejamos lo más importante del mes.'),
      { tipo: 'seccion', anchos: [50, 50], columnas: [
        { bloques: [t('[Novedad 1]', { tam: 18 }), p('[Una o dos líneas que la cuenten.]', { tam: 15 })] },
        { bloques: [t('[Novedad 2]', { tam: 18 }), p('[Una o dos líneas que la cuenten.]', { tam: 15 })] },
      ] },
      sep,
      t('Fechas para tener en cuenta', { tam: 18 }),
      { tipo: 'tabla', encabezado: true, filas: [['Fecha', 'Qué'], ['[fecha]', '[Día del Padre, cierre de pedidos]']] },
      btn('Ver todo'),
      firma,
    ],
  },
  {
    clave: 'evento', nombre: 'Evento o feria', descripcion: 'Invitar a una feria o un evento y que agenden la visita.',
    asunto: '{{nombre|Hola}}, te esperamos en [evento]', preheader: 'Estamos en el stand [número], el [fecha]',
    bloques: [
      t('Te esperamos en [evento]'),
      p('{{nombre|Hola}}, vamos a estar en [evento] mostrando las novedades. Nos encantaría verte y que conozcas los productos en persona.'),
      { tipo: 'tabla', encabezado: false, filas: [['Fecha', '[fecha]'], ['Lugar', '[lugar]'], ['Stand', '[número]']] },
      btn('Agendá tu visita', 'center'),
      firma,
    ],
  },
];

export function listarInicios(ctx: Ctx) {
  asegurarVer(ctx.user);
  return { inicios: INICIOS };
}
export function verInicio(ctx: Ctx, clave: string) {
  asegurarVer(ctx.user);
  const i = INICIOS.find((x) => x.clave === clave);
  if (!i) throw new HttpError(404, 'Esa plantilla de inicio no existe.');
  return i;
}
