// Cómo se muestra el cuerpo de un mail sincronizado de Gmail en la actividad (pedido de Rodrigo del 01/12/2026: «se ve
// mal»). Gmail manda el texto plano con marcadores de las imágenes («[image: formas]»), cada link repetido entre <…> y
// la firma entera, con links de seguimiento larguísimos (hs-sales-engage y parecidos). Lo guardado no se toca: esto es
// solo para mostrar.

export type Trozo = string | { url: string; texto: string };

const IMAGEN = /\[image:[^\]]*\]/gi;
// El link que Gmail pone entre <…> después del texto que lo lleva (o solo, en su línea).
const ENTRE_FLECHAS = /[ \t]*<(?:https?:\/\/|mailto:)[^>\s]*>/gi;
const URL = /https?:\/\/[^\s<>"]+/gi;

// Separa lo que escribió la persona de la firma (y de lo que venga después). La firma empieza en la línea «--» o en la
// primera imagen (en el texto plano, las imágenes son casi siempre el logo y la foto de la firma), siempre que antes
// haya algo escrito.
export function limpiarMail(body: string): { texto: string; firma: string } {
  const lineas = (body ?? '').replace(/\r/g, '').split('\n');
  let corte = lineas.findIndex((l, i) => i > 0 && (/^--\s*$/.test(l) || /\[image:/i.test(l)) && lineas.slice(0, i).some((x) => x.trim()));
  if (corte < 0) corte = lineas.length;
  const ordenar = (ls: string[]) => ls.join('\n')
    // Primero las líneas que son solo imágenes o links, enteras (que no dejen un renglón vacío).
    .replace(/^(?:[ \t]*(?:\[image:[^\]]*\]|<(?:https?:\/\/|mailto:)[^>\s]*>))+[ \t]*(?:\n|$)/gim, '')
    .replace(IMAGEN, '')
    .replace(ENTRE_FLECHAS, '')
    .replace(/^--\s*$/m, '')
    .split('\n').map((l) => l.trimEnd()).join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { texto: ordenar(lineas.slice(0, corte)), firma: ordenar(lineas.slice(corte)) };
}

// El texto en pedazos, con los links acortados a su dominio (y la ruta, si es corta) para que no ocupen media pantalla.
export function trozosMail(texto: string): Trozo[] {
  const out: Trozo[] = [];
  let desde = 0;
  for (const m of texto.matchAll(URL)) {
    let url = m[0];
    const sobra = url.match(/[.,;:!?)\]]+$/);
    if (sobra) url = url.slice(0, -sobra[0].length);
    if (m.index! > desde) out.push(texto.slice(desde, m.index));
    out.push({ url, texto: textoLink(url) });
    desde = m.index! + url.length;
  }
  if (desde < texto.length) out.push(texto.slice(desde));
  return out;
}

function textoLink(url: string) {
  try {
    const u = new globalThis.URL(url);
    const host = u.hostname.replace(/^www\./, '');
    const ruta = u.pathname === '/' ? '' : u.pathname;
    return !u.search && (host + ruta).length <= 40 ? host + ruta : host;
  } catch {
    return 'enlace';
  }
}

// Separa lo que escribió la persona del mail anterior que viene citado abajo (pedido de Rodrigo del 17/12/2026: se veía
// la respuesta citada con «>»). La cita empieza en «El … escribió:» / «On … wrote:» (aunque venga en dos renglones), en
// «-----Original Message-----», en «De: …» seguido de «Enviado:»/«Fecha:» (Outlook) o en dos renglones seguidos que
// empiezan con «>». Siempre que antes haya algo escrito.
export function separarCita(body: string): { propio: string; citado: string } {
  const lineas = (body ?? '').replace(/\r/g, '').split('\n');
  const esInicio = (i: number) => {
    const l = lineas[i].trim();
    const dos = `${l} ${(lineas[i + 1] ?? '').trim()}`;
    if (/^(El|On) .{5,160}(escribió|wrote):$/i.test(l) || (/^(El|On) /i.test(l) && /(escribió|wrote):$/i.test(dos) && dos.length < 220)) return true;
    if (/^-{3,}\s*(Original Message|Mensaje original|Forwarded message|Mensaje reenviado)\s*-{3,}$/i.test(l)) return true;
    if (/^(De|From):\s/.test(l) && lineas.slice(i + 1, i + 4).some((x) => /^(Enviado|Fecha|Sent|Date):\s/.test(x.trim()))) return true;
    return /^>/.test(l) && /^>/.test((lineas[i + 1] ?? '').trim());
  };
  const corte = lineas.findIndex((_, i) => i > 0 && lineas.slice(0, i).some((x) => x.trim()) && esInicio(i));
  if (corte < 0) return { propio: (body ?? '').trim(), citado: '' };
  const citado = lineas.slice(corte).map((l) => l.replace(/^(> ?)+/, '')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return { propio: lineas.slice(0, corte).join('\n').trim(), citado };
}

// Cómo se muestra una dirección: el nombre si lo hay; si no, la parte de antes de la @ («compras@x.com» → «compras»).
export function nombreCorto(p: { email: string; nombre?: string }) {
  return (p.nombre || '').trim() || p.email.split('@')[0];
}

// «120 KB», «2,3 MB».
export function tamanoArchivo(b: number) {
  if (!b) return '';
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${Math.round(b / 1024)} KB`;
  return `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}
