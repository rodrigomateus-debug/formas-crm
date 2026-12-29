// Lo que pide cada cliente en el rótulo (pedido de Rodrigo del 29/12/2026; docs/CLIENTE-PIDE.md). Reglas que usan la ventana
// «Rótulos», el Rotulador y el servidor (clientePide.ts). No importa nada del Worker ni de React.

export const TIPOS_PIDE = [
  { id: 'rotulo_oc', nombre: 'Orden de compra en el rótulo' },
  { id: 'rotulo_codigo', nombre: 'Código del cliente en cada producto' },
  { id: 'rotulo_etiqueta', nombre: 'Pegar también su propia etiqueta en cada bulto' },
] as const;
export type TipoPide = (typeof TIPOS_PIDE)[number]['id'];
export const nombrePide = (t: string) => TIPOS_PIDE.find((x) => x.id === t)?.nombre ?? t;
export interface Pide { id: number; tipo: TipoPide; cliente: string | null; company_id: number | null; grupo: boolean; lugar: string | null; lugar_texto: string | null; detalle: string | null; quien: string | null; user_id: number | null; at: string }

const plano = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// La calle y la altura, sin piso, nave ni localidad: «Oficinas, Av. Inventada 1170 nave 3» y «avenida inventada 1170» son la misma.
export function claveLugar(calle: string | null | undefined) {
  const partes = plano(String(calle ?? '')).split(',').map((x) => x
    .replace(/\b(?:unidad|uf|piso|dto|depto|dpto|departamento|of|oficina|local|nave|galpon|porton|torre|lote|timbre|puerta)\b.*$/, ' ')
    .replace(/n[°º]|\bnro\b/g, ' ').replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(?:avenida|avda)\b/g, 'av').replace(/\bgeneral\b/g, 'gral').replace(/\s+/g, ' ').trim());
  return partes.find((x) => /[a-z].*\d/.test(x)) ?? partes.find(Boolean) ?? '';
}
// Las que valen para esta dirección. Lo del cliente ya lo filtró el servidor; la dirección se puede cambiar en la pantalla.
export const vigentes = (pide: Pide[], calle: string) => { const k = claveLugar(calle); return pide.filter((p, i) => (!p.lugar || p.lugar === k) && pide.findIndex((x) => x.tipo === p.tipo && (!x.lugar || x.lugar === k)) === i); };

export interface TieneRotulo { oc: string; productos: Array<{ nombre: string; codigo?: string }>; etiqueta: boolean }
export function faltaPide(p: Pick<Pide, 'tipo'>, x: TieneRotulo) {
  if (p.tipo === 'rotulo_oc') return x.oc.trim() ? '' : 'Falta la orden de compra.';
  if (p.tipo === 'rotulo_etiqueta') return x.etiqueta ? '' : 'Falta confirmar la etiqueta del cliente.';
  const sin = x.productos.filter((y) => y.nombre.trim() && !y.codigo?.trim());
  return !sin.length ? '' : sin.length === 1 ? `Falta el código del cliente de ${sin[0].nombre}.` : `Faltan ${sin.length} códigos del cliente.`;
}
export const faltantesPide = (pide: Array<Pick<Pide, 'tipo'>>, x: TieneRotulo) => pide.map((p) => faltaPide(p, x)).filter(Boolean);

// ---------- Lo que el Hub pregunta para aprender (clienteAprende.ts en el servidor) ----------
export interface Pregunta { clave: string; pregunta: 'lugar' | 'repite' | 'sigue'; tipo: TipoPide; texto: string; por: string; lugar: string | null; lugar_texto: string | null; regla?: number }
export interface Respuesta { id: number; tipo: TipoPide; lugar: string | null; lugar_texto: string | null; del_cliente: boolean; quien: string | null; user_id: number | null; at: string }
export const PREGUNTA_ACA: Record<TipoPide, string> = { rotulo_oc: '¿Acá también piden la orden de compra en el rótulo?', rotulo_codigo: '¿Acá también piden su código en cada producto?', rotulo_etiqueta: '¿Acá también piden pegar su propia etiqueta?' };
export const PREGUNTA_SIEMPRE: Record<TipoPide, string> = { rotulo_oc: '¿Este cliente pide siempre la orden de compra en el rótulo?', rotulo_codigo: '¿Este cliente pide siempre su código en cada producto?', rotulo_etiqueta: '¿Este cliente pide siempre pegar su propia etiqueta?' };
// La que corresponde a esta dirección: una sola por vez.
export const preguntaPara = (ps: Pregunta[], calle: string) => { const k = claveLugar(calle); return ps.find((p) => !p.lugar || p.lugar === k) ?? null; };
// Quién recibe en un lugar de la libreta: lo que está entre paréntesis («MARCA (DEPÓSITO NORTE)»), o el nombre entero.
export const operadorDe = (nombre: string) => plano(nombre.match(/\(([^)]+)\)/)?.[1] ?? nombre).replace(/[^a-z0-9]+/g, '');
const GENERICO = /^(?:depositos?|oficinas?|planta|central|sucursal|fabrica|retira?|entregas?)$/;
export const mismoOperador = (a: string, b: string) => { const [x, y] = a.length < b.length ? [a, b] : [b, a]; return x.length >= 5 && !GENERICO.test(x) && y.startsWith(x); };

// El número de la orden de compra que escribieron en Finnegans. A veces dice «Adjunta», «En proceso» o trae una aclaración: vale
// lo que tiene forma de número. Con dos, van los dos.
export function numeroOc(v: unknown): string | null {
  const s = String(v ?? '').replace(/\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?(?!\d)/g, (m) => (/^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(m) ? ' ' : m));
  const xs = [...new Set((s.match(/[a-z0-9][a-z0-9.-]*/gi) ?? []).map((x) => x.replace(/^(?:oc|po)[.:-]*(?=\d)/i, '').replace(/[.-]+$/, '')).filter((x) => (x.match(/\d/g) ?? []).length >= 3))];
  return xs.length ? xs.slice(0, 4).join(' / ').slice(0, 60) : null;
}

// ---------- Pegar varios códigos juntos, desde el mail o la planilla ----------
export interface FilaPegada { codigo: string; nombre: string; cantidad: number | null }
const cantidadDe = (s: string) => { const t = s.trim(); return /^\d{1,3}(?:[.,]\d{3})+$/.test(t) ? Number(t.replace(/[.,]/g, '')) : /^\d{1,7}$/.test(t) ? Number(t) : null; };
// Un código tiene números y al menos 4 signos; un año o una medida sueltos no alcanzan si hay otra cosa mejor en el renglón.
const pareceCodigo = (s: string) => /^[a-z0-9][a-z0-9./_-]{3,29}$/i.test(s) && /\d{2}/.test(s);
export function leerPegado(texto: string): FilaPegada[] {
  return texto.split(/\r?\n/).flatMap((linea): FilaPegada[] => {
    const conColumnas = /\t|;| {2,}|\|/.test(linea.trim());
    const cel = linea.trim().split(conColumnas ? /\t|;| {2,}|\|/ : /\s+/).map((x) => x.trim()).filter(Boolean);
    if (cel.length < 2) return [];
    // La cantidad es la última celda con forma de cantidad; el código, el primero de lo que queda.
    let q = -1;
    cel.forEach((x, i) => { if (i > 0 && cantidadDe(x) != null) q = i; });
    const cod = cel.findIndex((x, i) => i !== q && pareceCodigo(x));
    const c = cod >= 0 ? cod : pareceCodigo(cel[0]) ? 0 : -1;
    if (c < 0) return [];
    const nombre = conColumnas ? cel.filter((x, i) => i !== c && i !== q && /[a-z]{3}/i.test(x)).sort((a, b) => b.length - a.length)[0] ?? '' : cel.filter((_, i) => i !== c && i !== q).join(' ');
    return nombre || q >= 0 ? [{ codigo: cel[c], nombre, cantidad: q >= 0 && q !== c ? cantidadDe(cel[q]) : null }] : [];
  }).slice(0, 200);
}
// Cuál de los renglones pegados es cada producto: por las palabras en común y la cantidad. Es una propuesta; la persona la confirma.
export function emparejar(productos: Array<{ id: string; nombre: string; cantidad: number | null }>, filas: FilaPegada[]): Record<string, number | null> {
  const palabras = (s: string) => new Set(plano(s).split(/[^a-z0-9]+/).filter((x) => x.length > 2).map((x) => x.replace(/e?s$/, '')));
  const pares = productos.flatMap((p) => { const a = palabras(p.nombre); return filas.map((f, i) => {
    const comunes = [...palabras(f.nombre)].filter((x) => a.has(x)).length;
    return { id: p.id, i, puntos: comunes * 2 + (p.cantidad != null && p.cantidad === f.cantidad ? 3 : 0) };
  }); }).filter((x) => x.puntos >= 2).sort((a, b) => b.puntos - a.puntos);
  const out: Record<string, number | null> = Object.fromEntries(productos.map((p) => [p.id, null])), usados = new Set<number>();
  for (const x of pares) {
    if (out[x.id] != null || usados.has(x.i)) continue;
    // Si otro renglón o producto empata, no se adivina.
    if (pares.some((y) => y !== x && y.puntos === x.puntos && ((y.id === x.id && !usados.has(y.i)) || (y.i === x.i && out[y.id] == null)))) continue;
    out[x.id] = x.i; usados.add(x.i);
  }
  return out;
}

// El campo es de Formas («USRNUMOC» en el informe); en el pedido puede venir escrito de otra forma, como USR_FechaEntrega.
export function ocDeFinnegans(pv: unknown) {
  if (!pv || typeof pv !== 'object') return null;
  const e = Object.entries(pv as Record<string, unknown>).find(([k]) => /^usr_?(?:num(?:ero)?|nro)_?(?:de_?)?(?:oc|orden_?(?:de_?)?compra)$/i.test(k));
  return e ? numeroOc(e[1]) : null;
}
