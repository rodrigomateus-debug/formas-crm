// Patrones de LIKE que entran en D1. Cloudflare D1 corta la consulta con «LIKE or GLOB pattern too complex» cuando el
// patrón pasa de 50 bytes (https://developers.cloudflare.com/d1/platform/limits/): con pegar un texto largo en un
// buscador, la lista entera daba error 500. Acá se recorta el texto buscado para que el patrón entre: se busca por el
// principio del texto (o por el final, en likeTermina), que con 48 bytes ya es casi siempre igual de preciso.
// Todo patrón de LIKE que lleve texto escrito por alguien se arma con estas funciones (test/like-largo.test.mjs).

export const LIKE_MAX_BYTES = 50;
const enc = new TextEncoder();
const bytes = (s: string) => enc.encode(s).length;

// Lo más largo de `texto` que entra en `lugar` bytes, sin cortar una letra por la mitad. `desdeElFinal`: se queda
// con el final en vez del principio.
function recortar(texto: string, lugar: number, desdeElFinal = false): string {
  if (bytes(texto) <= lugar) return texto;
  const letras = [...texto];
  if (desdeElFinal) letras.reverse();
  let out: string[] = [];
  let n = 0;
  for (const l of letras) {
    const b = bytes(l);
    if (n + b > lugar) break;
    out.push(l);
    n += b;
  }
  if (desdeElFinal) out = out.reverse();
  return out.join('');
}

/** `%texto%`, recortado para que entre en D1. */
export const likeContiene = (texto: unknown) => `%${recortar(String(texto ?? ''), LIKE_MAX_BYTES - 2)}%`;
/** `texto%`, recortado para que entre en D1. */
export const likeEmpieza = (texto: unknown) => `${recortar(String(texto ?? ''), LIKE_MAX_BYTES - 1)}%`;
/** `%texto`, recortado (se queda con el final) para que entre en D1. */
export const likeTermina = (texto: unknown) => `%${recortar(String(texto ?? ''), LIKE_MAX_BYTES - 1, true)}`;

// Las letras con tilde del castellano (y las de nombres de afuera más comunes). lower() de SQLite solo baja las letras
// sin tilde: por eso van también las mayúsculas.
const TILDES: Record<string, string> = { a: 'áàäâãÁÀÄÂÃ', e: 'éèëêÉÈËÊ', i: 'íìïîÍÌÏÎ', o: 'óòöôõÓÒÖÔÕ', u: 'úùüûÚÙÜÛ', n: 'ñÑ', c: 'çÇ' };
/** La columna en minúsculas y sin tildes, para compararla con un texto pasado por `norm` (que las saca). Recorre la
 *  tabla: solo para tablas chicas, como la libreta de destinos; los registros tienen `records.busqueda`. */
export const sinTildesSql = (columna: string) => Object.entries(TILDES)
  .reduce((sql, [sin, letras]) => [...letras].reduce((s, l) => `replace(${s}, '${l}', '${sin}')`, sql), `lower(COALESCE(${columna}, ''))`);
