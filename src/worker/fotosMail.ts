import type { Env } from './env';

// Las fotos de los mails. La dirección de una foto (tienda o proveedor) puede dejar de andar: la tienda cambia el archivo y el Hub
// queda con el link viejo (24/12/2026: el primer mail real al impresor llegó sin la foto). Por eso se prueban antes de usarlas y,
// en el mail al impresor, la imagen va adentro del mail: se ve aunque después la tienda la saque.

const ESPERA = 4000, CUANTAS = 40;
const IMAGEN = /^image\/(jpe?g|png|gif|webp)\b/i;
type Traer = typeof fetch;
const pedir = (url: string, traer: Traer) => traer(url, { signal: AbortSignal.timeout(ESPERA) });

// «no»: esa dirección ya no tiene una foto. «duda»: no se pudo saber (tardó, no contestó): no se descarta por eso.
export async function revisarFoto(url: string, traer: Traer = fetch): Promise<'va' | 'no' | 'duda'> {
  if (!/^https?:\/\//i.test(url)) return 'va';   // las propias del Hub no dependen de nadie
  try {
    const r = await pedir(url, traer);
    r.body?.cancel().catch(() => undefined);
    if (r.status === 404 || r.status === 410) return 'no';
    if (!r.ok) return 'duda';
    const tipo = r.headers.get('content-type') ?? '';
    return /^image\//i.test(tipo) ? 'va' : /^text\/html/i.test(tipo) ? 'no' : 'duda';
  } catch { return 'duda'; }
}

// Una vez cada dirección, todas a la par.
export async function revisarFotos(urls: Array<string | null | undefined>, traer: Traer = fetch) {
  const unicas = [...new Set(urls.filter((u): u is string => !!u))].slice(0, CUANTAS);
  return new Map(await Promise.all(unicas.map(async (u) => [u, await revisarFoto(u, traer)] as const)));
}

// La primera que anda, en el orden en que vienen. Si no se pudo saber de ninguna, la primera dudosa. null: ninguna anda.
export const elegirFoto = (urls: string[], como: Map<string, 'va' | 'no' | 'duda'>) =>
  urls.find((u) => como.get(u) === 'va') ?? urls.find((u) => como.get(u) !== 'no') ?? null;

export interface FotoMail { cid: string; mime: string; bytes: Uint8Array }
const MAX_FOTO = 400 * 1024, MAX_FOTOS = 1024 * 1024;   // todas juntas: con los adjuntos al tope, el mail tiene que entrar en Gmail

// Baja las fotos para mandarlas adentro del mail. La que pesa mucho, no se pudo bajar o no es una imagen común queda afuera.
export async function bajarFotos(env: Env, urls: Array<string | null | undefined>, traer: Traer = fetch): Promise<Map<string, FotoMail>> {
  const unicas = [...new Set(urls.filter((u): u is string => !!u))].slice(0, CUANTAS);
  const bajadas = await Promise.all(unicas.map(async (u) => {
    try {
      const propia = /^\/api\/produccion\/([^/?]+)\/foto\b/.exec(u);
      let mime = '', bytes: Uint8Array;
      if (propia) {
        const f = await env.DB.prepare('SELECT r2_key, mime FROM produccion_foto WHERE task_id = ?').bind(decodeURIComponent(propia[1])).first<{ r2_key: string; mime: string }>();
        const obj = f && IMAGEN.test(f.mime) ? await env.DOCUMENTOS?.get(f.r2_key) : null;
        if (!f || !obj || obj.size > MAX_FOTO) { await obj?.body.cancel(); return null; }
        mime = f.mime; bytes = new Uint8Array(await obj.arrayBuffer());
      } else {
        const r = await pedir(u, traer);
        mime = (r.headers.get('content-type') ?? '').split(';')[0].trim();
        if (!r.ok || !IMAGEN.test(mime) || Number(r.headers.get('content-length') ?? 0) > MAX_FOTO) { r.body?.cancel().catch(() => undefined); return null; }
        bytes = new Uint8Array(await r.arrayBuffer());
      }
      return bytes.length && bytes.length <= MAX_FOTO ? { mime, bytes } : null;
    } catch { return null; }
  }));
  const out = new Map<string, FotoMail>();
  let peso = 0;
  bajadas.forEach((f, i) => {
    if (!f || peso + f.bytes.length > MAX_FOTOS) return;
    peso += f.bytes.length;
    out.set(unicas[i], { ...f, cid: `foto${i + 1}.${crypto.randomUUID()}@hub` });
  });
  return out;
}
