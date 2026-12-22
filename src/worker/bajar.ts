import { HttpError } from './env';

// Baja una URL pública de forma segura, para las subidas por dirección (foto de Producción, adjunto de encargo, imagen de
// marketing). Acepta solo https a un host público y corta los pedidos a direcciones internas o privadas (localhost, rangos
// privados, link-local). Sigue las redirecciones a mano y revisa cada salto, así una dirección pública legítima que redirige
// (un CDN, un enlace de WhatsApp/Drive) funciona igual, pero una redirección hacia adentro no pasa.
function esInterno(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h === 'metadata.google.internal') return true;
  const m4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m4) {
    const [a, b] = m4.slice(1).map(Number);
    if (a === 0 || a === 10 || a === 127) return true;         // este host, privado, loopback
    if (a === 169 && b === 254) return true;                   // link-local / metadatos de la nube
    if (a === 172 && b >= 16 && b <= 31) return true;          // privado
    if (a === 192 && b === 168) return true;                   // privado
    if (a === 100 && b >= 64 && b <= 127) return true;         // CGNAT
    if (a >= 224) return true;                                 // multicast / reservado
  }
  // IPv6 interno (loopback, único local, link-local, IPv4 mapeada)
  if (h === '::' || h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe8') || h.startsWith('fe9') || h.startsWith('fea') || h.startsWith('feb') || h.startsWith('::ffff:')) return true;
  return false;
}

function revisar(url: string, base?: string | URL): URL {
  let u: URL;
  try { u = base ? new URL(url, base) : new URL(url); } catch { throw new HttpError(400, 'La dirección no es válida.'); }
  if (u.protocol !== 'https:') throw new HttpError(400, 'La dirección tiene que ser https pública.');
  if (esInterno(u.hostname)) throw new HttpError(400, 'Esa dirección no se puede bajar: parece interna o privada. Mandá una dirección pública o el archivo en base64.');
  return u;
}

// Baja la URL (revisada) y devuelve la respuesta. Lanza HttpError si la dirección es interna, no es https o no se pudo bajar.
export async function bajarUrl(url: string, opts: { maxRedirects?: number } = {}): Promise<Response> {
  let actual = revisar(url);
  const tope = opts.maxRedirects ?? 3;
  for (let i = 0; i <= tope; i++) {
    const res = await fetch(actual.toString(), { redirect: 'manual' }).catch(() => null);
    if (!res) throw new HttpError(400, 'No pude bajar el archivo de esa dirección.');
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) return res;
      actual = revisar(loc, actual);
      continue;
    }
    return res;
  }
  throw new HttpError(400, 'La dirección redirige demasiadas veces.');
}
