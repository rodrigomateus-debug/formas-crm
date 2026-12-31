// La ficha de la empresa dueña de este Hub: cómo se llama, desde qué dominios manda, sus colores y sus logos.
// El mismo código sirve para más de una empresa. Cada una se publica aparte (su Worker, su base, sus secretos) y acá está lo
// único que cambia entre una y otra. Ver docs/EMPRESAS.md.
//
// Se elige al compilar, con `__EMPRESA__` (en vite.*.config.ts sale de la variable EMPRESA; en el Worker, de `define` en su
// configuración de wrangler). Sin nada, es Formas. No se elige en cada pedido a propósito: un Hub nunca puede mandar con el
// nombre de otra empresa porque a alguien se le pasó un filtro.
//
// La usan el Worker, la pantalla y el visor de Documentos, que es público: acá no va nada interno. Los textos largos que
// usa solo el servidor están en src/worker/textosEmpresa.ts. Sin imports, para que también la lean las pruebas.

export type ClaveEmpresa = 'formas' | 'soutex';

// Las partes del Hub que una empresa puede no usar. Las del menú se llaman como en src/worker/menu.ts; «charla» es la charla
// semanal, «ideas» el buzón de Chispín, «celular» la versión para el teléfono de cada perfil (la completa también se adapta).
export const SECCIONES = ['contacts', 'companies', 'deals', 'orders', 'marketing', 'secuencias', 'documentos', 'produccion', 'proveedores', 'cronograma',
  'deposito', 'recorridos', 'entregas', 'facturacion', 'choferes', 'no-conformidades', 'productos', 'analiticas', 'eos', 'charla', 'ideas', 'celular'] as const;
export type ClaveSeccion = (typeof SECCIONES)[number];

export interface Empresa {
  clave: ClaveEmpresa;
  hub: string;                // cómo se llama este Hub: «Formas Hub»
  nombre: string;             // como la nombran los mails: «Ana de Formas», «el equipo de Formas»
  nombreCompleto: string;     // la firma y el visor de Documentos
  razonSocial: string;        // el pie legal, hasta que un administrador lo cambie en Plantillas
  sitio: string;              // a dónde va un botón que todavía no tiene link
  dominio: string;            // el que va en el identificador de los mails de Secuencias
  // Quién puede mandar con el nombre de esta empresa: Secuencias, pruebas de campaña y la casilla de respuestas.
  dominiosEnvian: string[];
  // Quién es de la casa: no recibe marketing, no cuenta como visita y puede ingresar. Son los de todas las empresas del grupo.
  dominiosInternos: string[];
  cabeceraEnvio: string;      // el encabezado con el que se reconocen los mails de Secuencias en Gmail
  utmSource: string;
  colores: { principal: string; acento: string; boton: string; suave: string };   // suave: el fondo claro de una sección
  logoHub: string;            // en el menú del Hub y en el ingreso; se sirve desde web/public
  simboloHub: string;         // el logo sin palabras y sin fondo, para el menú achicado a los íconos
  faviconHub: { ruta: string; tipo: string };
  iconos: string;             // carpeta de los íconos de la app instalada (hub-192.png…) y su manifiesto
  logoClaro: string;          // sobre el color principal; se sirve desde web/visor/public
  favicon: { ruta: string; tipo: string };
  secciones: readonly ClaveSeccion[];   // qué partes del Hub usa; lo demás no aparece ni corre
}

const DOMINIOS_GRUPO = ['formaspublicitarias.com', 'formas.ar', 'soutex.com.ar'];

export const EMPRESAS: Record<ClaveEmpresa, Empresa> = {
  formas: {
    clave: 'formas',
    hub: 'Formas Hub',
    nombre: 'Formas',
    nombreCompleto: 'Formas Publicitarias',
    razonSocial: 'Formas Publicitarias S.A.',
    sitio: 'https://formas.ar',
    dominio: 'formas.ar',
    dominiosEnvian: DOMINIOS_GRUPO,   // como hasta ahora: hay gente de Formas con casilla de Soutex
    dominiosInternos: DOMINIOS_GRUPO,
    cabeceraEnvio: 'X-Formas-Envio',
    utmSource: 'formas_hub',
    colores: { principal: '#000085', acento: '#8cc63f', boton: '#000085', suave: '#eef6e4' },
    logoHub: '/formas-logo-white.png',
    simboloHub: '/hub-simbolo.svg',
    faviconHub: { ruta: '/formas-favicon.svg', tipo: 'image/svg+xml' },
    iconos: '/',
    logoClaro: '/d/formas-logo-white.png',
    favicon: { ruta: '/d/formas-favicon.svg', tipo: 'image/svg+xml' },
    secciones: SECCIONES,
  },
  soutex: {
    clave: 'soutex',
    hub: 'Soutex Hub',
    nombre: 'Soutex',
    nombreCompleto: 'Soutex',
    razonSocial: 'Soutex S.A.',
    sitio: 'https://www.soutex.com.ar',
    dominio: 'soutex.com.ar',
    dominiosEnvian: ['soutex.com.ar'],
    dominiosInternos: DOMINIOS_GRUPO,
    cabeceraEnvio: 'X-Soutex-Envio',
    utmSource: 'soutex_hub',
    // Los del manual de marca. El celeste (#02a9f4) va de acento: con texto blanco encima se lee poco.
    colores: { principal: '#34485e', acento: '#02a9f4', boton: '#016b9c', suave: '#e6f6fe' },
    logoHub: '/soutex/logo.png',
    simboloHub: '/soutex/favicon.png',
    faviconHub: { ruta: '/soutex/favicon.png', tipo: 'image/png' },
    iconos: '/soutex/',
    logoClaro: '/d/soutex-logo.png',
    favicon: { ruta: '/d/soutex-favicon.png', tipo: 'image/png' },
    secciones: ['contacts', 'companies', 'marketing', 'documentos'],
  },
};

declare const __EMPRESA__: string | undefined;
const elegida = typeof __EMPRESA__ === 'undefined' || !__EMPRESA__ ? 'formas' : __EMPRESA__;
// Un nombre mal escrito frena acá: es preferible que no arranque a que salga como Formas.
if (!Object.hasOwn(EMPRESAS, elegida)) throw new Error(`No existe la empresa «${elegida}» (src/empresa.ts).`);
export const EMPRESA: Empresa = EMPRESAS[elegida as ClaveEmpresa];

export const tieneSeccion = (s: ClaveSeccion) => EMPRESA.secciones.includes(s);
// Producción, entregas, facturación y los sistemas que las alimentan (ClickUp, Finnegans): van todas juntas.
export const tieneOperaciones = tieneSeccion('produccion');
// Cómo se nombra a quienes tienen una casilla de la casa (dominiosInternos), para los mensajes: «Formas», o «Formas o Soutex».
export const NOMBRE_INTERNOS = EMPRESA.dominiosInternos.every((d) => EMPRESA.dominiosEnvian.includes(d)) ? EMPRESA.nombre
  : Object.values(EMPRESAS).map((e) => e.nombre).join(' o ');
