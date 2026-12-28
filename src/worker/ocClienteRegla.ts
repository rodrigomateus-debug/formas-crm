// Reglas de la orden de compra del cliente que usan el servidor y la pantalla (ocCliente.ts). No importa nada del Worker.

// «OC_4500123.pdf», «Orden de compra 88.pdf», «PO-7781.pdf»: el nombre con separadores comunes y sin tildes ni extensión.
const limpio = (nombre: string) => nombre.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[_\s]+/g, ' ').trim();
const ES_OC = /(?:^|[^a-z0-9])(?:o\.? ?c\.?(?=$|[^a-z])|ord(?:en(?:es)?)?\.?[ -]*(?:de[ -]*)?compra|purchase[ -]*order|p\.?o\.?[ -]*(?:n[°ºro.]*[ -]*)?(?=\d))/i;

// ¿El nombre del archivo parece el de una orden de compra? Solo para sugerirlo: lo marca una persona.
export const pareceOc = (nombre: string) => ES_OC.test(limpio(nombre));

// El número que trae el nombre después de «OC», «Orden de compra» o «PO», si lo hay.
export function numeroDeNombre(nombre: string): string | null {
  const s = limpio(nombre);
  const m = ES_OC.exec(s);
  if (!m) return null;
  const n = /^[\s.:#-]*(?:n(?:ro|um(?:ero)?|[°ºo])?\.?[\s.:#-]*)?([a-z]{0,4}-?\d[\da-z]*(?:[-/]\d+)*)/i.exec(s.slice(m.index + m[0].length))?.[1];
  return n && n.length <= 40 ? n : null;
}
