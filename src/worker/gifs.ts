import type { Env } from './env';
import { HttpError } from './env';

// GIFs y stickers en los chats (pedido de Rodrigo del 01/12/2026): la conversación de cada pedido o negocio y los
// comentarios de las tareas. Vienen de GIPHY (gratis, con su API key: GIPHY_API_KEY, que se carga como secreto del Worker).
// GIPHY tiene GIFs y stickers (animados con fondo transparente) con la misma API, así que alcanza con una sola librería.
// La clave no sale del Worker: el navegador le pide la búsqueda al CRM y el CRM a GIPHY.
//
// Un GIF o un sticker se manda como un mensaje cuyo texto es solo la marca `[gif:200x150](https://media.giphy.com/…)`
// (o `[sticker:…]`): así no hace falta tocar la base, se ve igual en los pedidos y en las tareas, y en el mail, la
// campanita y la bandeja se lee «GIF» o «Sticker» (textoPlano en conversacion.ts).

export type TipoGif = 'gif' | 'sticker';
export interface Gif { id: string; url: string; preview: string; ancho: number; alto: number; titulo: string }

const POR_PAGINA = 24;
// Solo imágenes de GIPHY se muestran como GIF (cualquier otra cosa queda como texto).
export const HOST_GIF = /^https:\/\/(media\d?\.giphy\.com|i\.giphy\.com)\//;

interface Rendition { url?: string; width?: string; height?: string; webp?: string }
interface GiphyItem { id: string; title?: string; images?: Record<string, Rendition> }

// Sin la query (cid, rid…): es la misma imagen y el link queda corto.
const limpia = (u: string | undefined) => (u ? u.split('?')[0] : '');

export async function buscarGifs(env: Env, input: { tipo?: string | null; q?: string | null; pos?: string | null }) {
  const tipo: TipoGif = input.tipo === 'sticker' ? 'sticker' : 'gif';
  if (!env.GIPHY_API_KEY) return { configurado: false, tipo, items: [] as Gif[], siguiente: null };
  const q = String(input.q ?? '').trim().slice(0, 50);
  const pos = Math.max(0, Math.min(4999, Number(input.pos) || 0));
  const base = env.GIPHY_API_URL ?? 'https://api.giphy.com';
  const ruta = `${tipo === 'sticker' ? 'stickers' : 'gifs'}/${q ? 'search' : 'trending'}`;
  const params = new URLSearchParams({ api_key: env.GIPHY_API_KEY, limit: String(POR_PAGINA), offset: String(pos), rating: 'pg', bundle: 'messaging_non_clips' });
  if (q) { params.set('q', q); params.set('lang', 'es'); }
  const res = await fetch(`${base}/v1/${ruta}?${params}`, { cf: { cacheTtl: 300, cacheEverything: true } } as RequestInit);
  if (!res.ok) throw new HttpError(502, res.status === 401 || res.status === 403 ? 'La clave de GIPHY no anda: revisá GIPHY_API_KEY.' : `GIPHY no respondió (${res.status}).`);
  const data = await res.json() as { data?: GiphyItem[]; pagination?: { total_count?: number; count?: number; offset?: number } };
  const items: Gif[] = [];
  for (const g of data.data ?? []) {
    const img = g.images ?? {};
    const grande = img.fixed_height ?? img.downsized ?? img.original;
    const chica = img.fixed_width_small ?? img.fixed_height_small ?? grande;
    const url = limpia(grande?.url);
    if (!url || !HOST_GIF.test(url)) continue;
    items.push({ id: g.id, url, preview: limpia(chica?.webp || chica?.url) || url, ancho: Number(grande?.width) || 200, alto: Number(grande?.height) || 200,
      titulo: (g.title ?? '').replace(/\s+GIF(\s+by\s+.*)?$/i, '').trim() });
  }
  const p = data.pagination ?? {};
  const fin = (p.offset ?? pos) + (p.count ?? items.length);
  return { configurado: true, tipo, items, siguiente: items.length && fin < Math.min(p.total_count ?? 0, 4999) ? String(fin) : null };
}
