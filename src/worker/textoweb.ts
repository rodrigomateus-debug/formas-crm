// Descripciones de productos que vienen de la web (pedido de Rodrigo del 07/12/2026): algunas fichas de Finnegans se
// cargaron copiando la descripción de WordPress y traen los shortcodes del armador de páginas (WPBakery: «[vc_row]
// [vc_column] [vc_column_text]…») o HTML. Se sacan esas marcas y queda el texto de adentro. Se limpia al guardar la
// ficha y también al mostrarla (las ya guardadas se vuelven a leer de Finnegans recién a los 30 días).
// Sin dependencias: lo prueba test/textoweb.test.mjs importándolo directo.

// Prefijos de los armadores de páginas de WordPress (WPBakery, Divi, Avada, Cornerstone, Enfold): siempre son marcas.
const PREFIJOS = /^(vc_|et_pb_|fusion_|cs_|av_)/i;
const ENTIDADES: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", hellip: '…', ndash: '–', mdash: '—', laquo: '«', raquo: '»' };

export function limpiarTextoWeb(s: string | null | undefined): string | null {
  if (s == null) return null;
  let t = String(s);
  if (!/[[<&]/.test(t)) return t.trim() || null;
  // Los que cierran en el mismo texto ([caption]…[/caption]) son shortcodes aunque no sean de un armador conocido.
  const cerrados = new Set([...t.matchAll(/\[\/([a-zA-Z_][\w-]*)\]/g)].map((m) => m[1].toLowerCase()));
  // Un shortcode: «[nombre», «[nombre atributo="x"]» o «[/nombre]». Un corchete con texto común («[Negro]») queda.
  t = t.replace(/\[\/?([a-zA-Z_][\w-]*)((?:\s[^\]]*)?)\/?\]/g, (todo, nombre: string, attrs: string) =>
    PREFIJOS.test(nombre) || cerrados.has(nombre.toLowerCase()) || /=/.test(attrs) ? ' ' : todo);
  // HTML: los saltos de línea quedan como espacio, las etiquetas se van.
  t = t.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ' ').replace(/<\/?[a-zA-Z][^>]*>/g, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
  t = t.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (todo, e: string) => {
    if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : todo; }
    return ENTIDADES[e.toLowerCase()] ?? todo;
  });
  return t.replace(/[ \t ]+/g, ' ').replace(/\s*\n\s*/g, '\n').replace(/\n{2,}/g, '\n').trim() || null;
}
