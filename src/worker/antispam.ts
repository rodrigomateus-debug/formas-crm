import { EMPRESA } from '../empresa';
import type { Bloque, Fila, Seccion } from './plantillas';

// Email marketing, parte 4.3 (docs/EMAIL-MARKETING.md): la revisión antispam de una plantilla.
//
// Son nuestros propios controles, no un «puntaje de spam» de afuera: lo que los filtros de Gmail, Outlook y Yahoo miran en
// el contenido y que se puede revisar sin mandar el mail. Casi todo es aviso (deja guardar); es error solo el texto que no
// se ve (mismo color que el fondo), el truco clásico de spam. El servidor lo corre en cada vista previa y al guardar, así
// el editor lo muestra mientras se arma el mail.

// ---------- Palabras de riesgo ----------

// Frases que los filtros castigan o que suenan a spam, con una alternativa. Se buscan sin distinguir mayúsculas ni tildes.
export const RIESGO: Array<{ re: RegExp; dice: string; mejor: string }> = [
  { re: /\bgratis\b/, dice: 'gratis', mejor: '«sin cargo», «de regalo» o «incluido»' },
  { re: /\bgratuit[oa]s?\b/, dice: 'gratuito', mejor: '«sin cargo» o «incluido»' },
  { re: /\b100\s?%/, dice: '100%', mejor: 'decir el dato concreto' },
  { re: /\bgarantizad[oa]s?\b/, dice: 'garantizado', mejor: 'contar la garantía concreta («cambio sin cargo por 30 días»)' },
  { re: /\bganaste\b|\bganador(a|es)?\b/, dice: 'ganaste', mejor: '«te elegimos» o «tenés un beneficio»' },
  { re: /\bpremio\b/, dice: 'premio', mejor: '«beneficio» o «regalo»' },
  { re: /\burgente\b/, dice: 'urgente', mejor: 'una fecha concreta («hasta el viernes»)' },
  { re: /\b(actua|actue|compra|compre|pedi|pida|llama|llame) ya\b/, dice: '… ya', mejor: 'una fecha concreta o «cuando quieras»' },
  { re: /\b(hace|haga|hac[eé]) (click|clic) (aca|aqui)\b|\b(click|clic) (aca|aqui)\b/, dice: 'hacé clic acá', mejor: 'un link que diga a dónde lleva («ver el catálogo»)' },
  { re: /\bultima oportunidad\b/, dice: 'última oportunidad', mejor: '«hasta el [fecha]»' },
  { re: /\btiempo limitado\b/, dice: 'tiempo limitado', mejor: '«hasta el [fecha]»' },
  { re: /\boferta exclusiva\b/, dice: 'oferta exclusiva', mejor: 'decir qué es y para quién' },
  { re: /\bsin riesgo\b/, dice: 'sin riesgo', mejor: 'contar la condición concreta' },
  { re: /\bdinero (facil|rapido)\b|\bganar dinero\b/, dice: 'dinero fácil', mejor: 'sacarlo' },
  { re: /\bmejor precio\b/, dice: 'mejor precio', mejor: 'el precio o el ahorro concreto' },
  { re: /\bdescuento increible\b|\bprecio increible\b/, dice: 'increíble', mejor: 'el número del descuento' },
  { re: /\bno es spam\b/, dice: 'no es spam', mejor: 'sacarlo (decirlo lo hace parecer)' },
  { re: /\bfree\b/, dice: 'free', mejor: '«sin cargo»' },
  { re: /\bclick here\b/, dice: 'click here', mejor: 'un link que diga a dónde lleva' },
  { re: /\$\$+|€€+/, dice: '$$', mejor: 'el precio escrito' },
];
const sinTildes = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
export function palabrasDeRiesgo(texto: string): Array<{ dice: string; mejor: string }> {
  const t = sinTildes(texto);
  return RIESGO.filter((r) => r.re.test(t)).map(({ dice, mejor }) => ({ dice, mejor }));
}

// ---------- Colores ----------

function luz(hex: string) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return 1;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
// Contraste WCAG entre dos colores: 1 (iguales) a 21 (negro sobre blanco). Debajo de 3 cuesta leer; debajo de 1,3 no se ve.
export function contraste(a: string, b: string) {
  const [x, y] = [luz(a), luz(b)].sort((p, q) => q - p);
  return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100;
}

// ---------- La revisión ----------

const DEFECTO_COLOR: Partial<Record<string, string>> = { titulo: EMPRESA.colores.principal, texto: '#1f2333', destacado: EMPRESA.colores.principal };
const LINKS_TEXTO = /\[([^\]]+)\]\(([^)\s]+)\)/g;
const BOTON_EN_IMAGEN = /\b(comprar|compra|ver mas|ver el|hace clic|click|clic|pedi|pedir|consulta|descarga|descargar|registrate|inscribite|reserva)\b/;
const EMOJI = /\p{Extended_Pictographic}/gu;

function recorrer(filas: Fila[], cb: (b: Bloque, n: number, s: Seccion | null) => void) {
  let n = 0;
  for (const f of filas ?? []) {
    if (!f) continue;
    if ((f as Seccion).tipo === 'seccion') {
      const s = f as Seccion;
      for (const c of Array.isArray(s.columnas) ? s.columnas : []) for (const b of Array.isArray(c?.bloques) ? c.bloques : []) cb(b, ++n, s);
    } else cb(f as Bloque, ++n, null);
  }
}

// El texto que se lee de un bloque (para palabras de riesgo y para la proporción texto/imagen).
function textoDe(b: Bloque): string {
  switch (b.tipo) {
    case 'titulo': case 'texto': return b.texto ?? '';
    case 'boton': return b.texto ?? '';
    case 'destacado': return `${b.titulo ?? ''} ${b.texto ?? ''}`;
    case 'catalogo': return `${b.titulo ?? ''} ${b.texto ?? ''} ${b.boton ?? ''}`;
    case 'productos': return (b.items ?? []).map((i) => `${i.nombre ?? ''} ${i.detalle ?? ''}`).join(' ');
    case 'tabla': return (b.filas ?? []).flat().join(' ');
    default: return '';
  }
}
function linksDe(b: Bloque): string[] {
  const out: string[] = [];
  const texto = textoDe(b);
  for (const m of texto.matchAll(LINKS_TEXTO)) out.push(m[2]);
  switch (b.tipo) {
    case 'boton': out.push(b.url); break;
    case 'imagen': if (b.url) out.push(b.url); break;
    case 'video': out.push(b.url); break;
    case 'productos': for (const i of b.items ?? []) out.push(i.url); break;
    case 'redes': for (const l of b.links ?? []) out.push(l.url); break;
  }
  return out.filter((u) => typeof u === 'string' && u.trim());
}
const imagenesDe = (b: Bloque) => (b.tipo === 'imagen' || b.tipo === 'video' ? 1 : b.tipo === 'productos' ? (b.items ?? []).length : 0);

export interface Revision { errores: string[]; avisos: string[]; riesgo: string[] }

export function revisarSpam(p: { asunto: string; preheader: string; bloques: Fila[] }): Revision {
  const errores: string[] = [];
  const avisos: string[] = [];
  const riesgo = new Set<string>();
  const palabras = (texto: string, donde: string) => {
    const ps = palabrasDeRiesgo(texto);
    if (!ps.length) return;
    ps.forEach((x) => riesgo.add(x.dice));
    avisos.push(`${donde}: ${ps.map((x) => `«${x.dice}»`).join(', ')} ${ps.length > 1 ? 'suenan' : 'suena'} a spam. Mejor: ${ps.map((x) => x.mejor).join('; ')}.`);
  };

  // Asunto y preheader.
  const asunto = (p.asunto ?? '').trim();
  palabras(asunto, 'Asunto');
  const emojis = asunto.match(EMOJI)?.length ?? 0;
  if (emojis > 1) avisos.push(`Asunto: tiene ${emojis} emojis. Con uno alcanza (varios se ven como publicidad y algunos filtros los castigan).`);
  palabras(p.preheader ?? '', 'Preheader');

  // El contenido, bloque por bloque.
  let caracteres = 0;
  let imagenes = 0;
  const links: string[] = [];
  recorrer(p.bloques, (b, n, s) => {
    if (!b || typeof b !== 'object') return;
    const donde = `Bloque ${n}`;
    const texto = textoDe(b);
    if (b.tipo !== 'boton') caracteres += texto.replace(/\{\{[^}]*\}\}/g, 'xxxxx').replace(/[*[\]()]/g, '').length;
    imagenes += imagenesDe(b);
    links.push(...linksDe(b));
    if (texto) palabras(texto, donde);

    // Texto que no se ve o que cuesta leer contra su fondo.
    const fondo = (b.tipo === 'destacado' ? b.estilo?.fondo : undefined) || s?.estilo?.fondo || (b.tipo === 'destacado' ? '#f2f3f7' : '#ffffff');
    const color = b.estilo?.color || DEFECTO_COLOR[b.tipo];
    if (color && texto.trim()) {
      const c = contraste(color, fondo);
      if (c < 1.3) errores.push(`${donde}: el texto es del mismo color que el fondo y no se ve. Los filtros castigan el texto escondido.`);
      else if (c < 3) avisos.push(`${donde}: el texto se lee poco contra el fondo (contraste ${String(c).replace('.', ',')}); elegí un color más oscuro o un fondo más claro.`);
    }
    if (b.tipo === 'boton' && b.estilo?.fondo && contraste('#ffffff', b.estilo.fondo) < 3) {
      avisos.push(`${donde}: el texto blanco del botón se lee poco sobre ese color; elegí uno más oscuro.`);
    }
    // Una imagen que hace de botón: si no carga (muchos clientes no muestran imágenes de entrada), no hay botón.
    if (b.tipo === 'imagen' && b.url && BOTON_EN_IMAGEN.test(sinTildes(b.alt ?? ''))) {
      avisos.push(`${donde}: parece un botón hecho con una imagen. Usá el bloque Botón, que se ve aunque las imágenes estén apagadas.`);
    }
  });

  // Proporción de texto e imagen: un mail con mucha imagen y poco texto es lo que más desconfían los filtros.
  if (imagenes && caracteres < 120 * imagenes) {
    avisos.push(`Hay ${imagenes} ${imagenes === 1 ? 'imagen' : 'imágenes'} y poco texto (${caracteres} letras). Sumá texto: como guía, unas 120 letras por imagen como mínimo.`);
  }
  // Links: muchos, o a muchos sitios distintos, se parecen a los mails de phishing.
  if (links.length > 15) avisos.push(`El mail tiene ${links.length} links. Con más de 15 se parece a publicidad masiva; dejá los importantes.`);
  const dominios = new Set(links.map((u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } }).filter(Boolean));
  if (dominios.size > 5) avisos.push(`Los links van a ${dominios.size} sitios distintos (${[...dominios].slice(0, 6).join(', ')}…). Los filtros desconfían; mejor que la mayoría vaya a sitios de ${EMPRESA.nombre}.`);
  return { errores, avisos, riesgo: [...riesgo] };
}
