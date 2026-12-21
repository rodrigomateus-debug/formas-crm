import { HttpError } from './env';

// Una imagen que llega como JSON (desde Claude, que no sube archivos): { base64, tipo } (acepta «data:image/png;base64,…»)
// o { url } https pública. Devuelve el File para la misma función que usa la pantalla, que revisa tipo y tamaño.
export async function imagenDeJson(a: Record<string, unknown>, max = 5 * 1024 * 1024): Promise<File> {
  let tipo = a.tipo == null ? '' : String(a.tipo);
  const nombre = a.nombre ? String(a.nombre) : 'foto';
  if (a.base64) {
    const limpio = String(a.base64).replace(/^data:([^;]+);base64,/, (_m, t: string) => { tipo ||= t; return ''; }).replace(/\s/g, '');
    if (limpio.length > max * 1.4) throw new HttpError(400, `La imagen pesa más de ${Math.round(max / 1024 / 1024)} MB: achicala.`);
    let bytes: Uint8Array<ArrayBuffer>;
    try { bytes = Uint8Array.from(atob(limpio), (ch) => ch.charCodeAt(0)); } catch { throw new HttpError(400, 'El base64 de la imagen no es válido.'); }
    return new File([bytes], nombre, { type: tipo });
  }
  const url = String(a.url ?? '').trim();
  if (!/^https:\/\//i.test(url)) throw new HttpError(400, 'Mandá url (https) o base64 con tipo.');
  const res = await fetch(url, { redirect: 'follow' }).catch(() => null);
  if (!res?.ok) throw new HttpError(400, `No pude bajar la imagen (${res ? res.status : 'sin respuesta'}).`);
  if (Number(res.headers.get('content-length') ?? 0) > max) throw new HttpError(400, `La imagen pesa más de ${Math.round(max / 1024 / 1024)} MB: achicala.`);
  const buf = await res.arrayBuffer();
  return new File([buf], url.split('/').pop() || nombre, { type: (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase() });
}
