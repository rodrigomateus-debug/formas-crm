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

export interface Empresa {
  clave: ClaveEmpresa;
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
  logoClaro: string;          // sobre el color principal; se sirve desde web/visor/public
  favicon: { ruta: string; tipo: string };
}

const DOMINIOS_GRUPO = ['formaspublicitarias.com', 'formas.ar', 'soutex.com.ar'];

export const EMPRESAS: Record<ClaveEmpresa, Empresa> = {
  formas: {
    clave: 'formas',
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
    logoClaro: '/d/formas-logo-white.png',
    favicon: { ruta: '/d/formas-favicon.svg', tipo: 'image/svg+xml' },
  },
  soutex: {
    clave: 'soutex',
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
    logoClaro: '/d/soutex-logo.png',
    favicon: { ruta: '/d/soutex-favicon.png', tipo: 'image/png' },
  },
};

declare const __EMPRESA__: string | undefined;
const elegida = typeof __EMPRESA__ === 'undefined' || !__EMPRESA__ ? 'formas' : __EMPRESA__;
// Un nombre mal escrito frena acá: es preferible que no arranque a que salga como Formas.
if (!Object.hasOwn(EMPRESAS, elegida)) throw new Error(`No existe la empresa «${elegida}» (src/empresa.ts).`);
export const EMPRESA: Empresa = EMPRESAS[elegida as ClaveEmpresa];
