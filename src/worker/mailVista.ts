import type { Env, User } from './env';
import { HttpError } from './env';
import { assertActividadVisible } from './alcance';
import { getActivity } from './activities';
import { serviceToken } from './google';
import { addresses } from './gmail';

// El mail entero para verlo como en un cliente de correo (pedido de Rodrigo del 17/12/2026: «se ven muy solo texto»):
// remitente y destinatarios con nombre, el cuerpo con su formato (HTML limpio), lo citado plegado y los adjuntos.
// No se guarda nada nuevo: se lee de Gmail en el momento (con la misma cuenta de servicio que sincroniza, solo lectura),
// solo cuando alguien abre el mail, y solo si quien mira puede ver esa actividad (alcance.ts, `mailVisibleSql`).
// Los mails que no vinieron de Gmail (HubSpot viejo) devuelven lo guardado: texto y direcciones.

interface Part {
  partId?: string; mimeType?: string; filename?: string;
  body?: { data?: string; attachmentId?: string; size?: number };
  parts?: Part[]; headers?: Array<{ name: string; value: string }>;
}
interface GMessage { id: string; payload?: Part; error?: { message: string } }

export interface Persona { email: string; nombre: string }
export interface Adjunto { parte: string; nombre: string; tipo: string; tamano: number }
export interface MailCompleto {
  id: number;
  de: Persona | null; para: Persona[]; cc: Persona[];
  asunto: string; texto: string;
  html: string | null;
  adjuntos: Adjunto[];
  origen: 'gmail' | 'guardado';
  aviso?: string;
}

const MAX_HTML = 400_000;
const hdr = (p: Part, name: string) => p.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? '';

function bytesDe(data: string) {
  const bin = atob(data.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

// El texto de una parte en su juego de caracteres (los mails viejos de Outlook vienen en latin1 / windows-1252).
function textoDe(p: Part) {
  const charset = hdr(p, 'Content-Type').match(/charset="?([\w-]+)"?/i)?.[1] ?? 'utf-8';
  try { return new TextDecoder(charset).decode(bytesDe(p.body!.data!)); } catch { return new TextDecoder().decode(bytesDe(p.body!.data!)); }
}

function partes(p: Part, out: Part[] = []) {
  out.push(p);
  for (const c of p.parts ?? []) partes(c, out);
  return out;
}

const personas = (v: string): Persona[] => addresses(v).map((a) => ({ email: a.email, nombre: limpiarNombre(a.name, a.email) }));
// «'Juan Pérez'» o «juan@x.com» como nombre no suman: queda vacío y la pantalla usa el mail.
function limpiarNombre(n: string, email: string) {
  const x = n.replace(/^['"\s]+|['"\s]+$/g, '').trim();
  return !x || x.toLowerCase() === email ? '' : x;
}
const deMeta = (v: unknown): Persona[] => String(v ?? '').split(/[;,]/).map((e) => e.trim().toLowerCase()).filter(Boolean).map((email) => ({ email, nombre: '' }));

async function leerGmail(env: Env, mailbox: string, gmailId: string): Promise<GMessage> {
  const api = env.GMAIL_API_URL ?? 'https://gmail.googleapis.com';
  const token = await serviceToken(env, mailbox);
  const res = await fetch(`${api}/gmail/v1/users/me/messages/${encodeURIComponent(gmailId)}?format=full`, { headers: { authorization: `Bearer ${token}` } });
  const m = (await res.json()) as GMessage;
  if (!res.ok || m.error || !m.payload) throw new Error(m.error?.message ?? `Gmail respondió ${res.status}`);
  return m;
}

async function actividadMail(env: Env, user: User, id: number) {
  await assertActividadVisible(env.DB, user, id);
  const a = await getActivity(env.DB, id);
  if (a.type !== 'email') throw new HttpError(400, 'Esa actividad no es un mail.');
  return a;
}

export async function mailCompleto(env: Env, user: User, id: number, base = ''): Promise<MailCompleto> {
  const a = await actividadMail(env, user, id);
  const meta = (a.meta ?? {}) as Record<string, unknown>;
  const nombres = (meta.nombres ?? {}) as Record<string, string>;
  const conNombre = (p: Persona) => ({ ...p, nombre: p.nombre || nombres[p.email] || '' });
  const guardado: MailCompleto = {
    id, asunto: a.subject ?? '', texto: a.body ?? '', html: null, origen: 'guardado',
    de: deMeta(meta.from).map(conNombre)[0] ?? null, para: deMeta(meta.to).map(conNombre), cc: deMeta(meta.cc).map(conNombre),
    adjuntos: Array.isArray(meta.adjuntos) ? meta.adjuntos as Adjunto[] : [],
  };
  if (!meta.gmail_id || !meta.mailbox || !env.GOOGLE_SA_JSON) return guardado;
  let m: GMessage;
  try { m = await leerGmail(env, String(meta.mailbox), String(meta.gmail_id)); } catch (e) {
    return { ...guardado, aviso: `No se pudo traer el mail de Gmail (${(e as Error).message}): se muestra lo guardado.` };
  }
  const p = m.payload!;
  const todas = partes(p);
  const htmlPart = todas.find((x) => x.mimeType === 'text/html' && x.body?.data && !x.filename);
  const conArchivo = todas.filter((x) => x.filename && x.body?.attachmentId && x.partId);
  // Las imágenes pegadas en el cuerpo (cid:) se piden a la ruta del adjunto; esas no van en la lista de adjuntos.
  const cids = new Map<string, string>();
  for (const x of conArchivo) {
    const cid = hdr(x, 'Content-ID').replace(/^<|>$/g, '');
    if (cid) cids.set(cid, `${base}/api/activities/${id}/adjuntos/${encodeURIComponent(x.partId!)}`);
  }
  let html: string | null = null;
  const usados = new Set<string>();
  if (htmlPart) {
    const crudo = textoDe(htmlPart);
    if (crudo.length <= MAX_HTML * 2) {
      html = await limpiarHtml(crudo, cids, usados);
      if (html.length > MAX_HTML) html = null;
    }
  }
  const adjuntos = conArchivo
    .filter((x) => !usados.has(hdr(x, 'Content-ID').replace(/^<|>$/g, '')))
    .map((x) => ({ parte: x.partId!, nombre: x.filename!, tipo: x.mimeType ?? 'application/octet-stream', tamano: x.body?.size ?? 0 }));
  return {
    ...guardado, origen: 'gmail', html, adjuntos,
    de: personas(hdr(p, 'From'))[0] ?? guardado.de, para: personas(hdr(p, 'To')), cc: personas(hdr(p, 'Cc')),
  };
}

// ---------- HTML seguro ----------
// Se limpia acá (HTMLRewriter de Cloudflare) y, además, la pantalla lo muestra en un iframe aislado sin scripts y con una
// política que solo deja cargar imágenes y estilos. Afuera: scripts, formularios, marcos, objetos, metas y links a
// `javascript:`; los atributos `on…`; los píxeles de seguimiento (para que abrir en el Hub un mail que mandamos con
// seguimiento no cuente como que el cliente lo abrió). Los links abren en otra pestaña. Lo citado (Gmail, Outlook, Apple
// Mail, Yahoo, Thunderbird) queda plegado detrás de «Mostrar mensaje anterior».

const AFUERA = ['script', 'noscript', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'form', 'input', 'button', 'select', 'textarea', 'link', 'meta', 'base', 'title', 'svg', 'math', 'template', 'audio', 'video', 'portal'];
const CITA = ['[class*="gmail_quote"]', 'div#divRplyFwdMsg', 'div#appendonsend', 'div#mail-editor-reference-message-container', 'div.yahoo_quoted', 'blockquote[type="cite"]', 'div.moz-cite-prefix', 'div.OutlookMessageHeader'];
const URL_ATTR = ['href', 'src', 'background', 'poster', 'action', 'xlink:href', 'srcset', 'lowsrc', 'dynsrc'];
const PELIGROSO = /^\s*(javascript|vbscript|data:(?!image\/(png|jpe?g|gif|webp)))/i;
const SEGUIMIENTO = /sidekickopen|hs-sales-engage|hubspotlinks|hubspotemail|\/e2t\/|\/track(ing)?\/|\/open\.(gif|png)|mailtrack|pixel|beacon|list-manage\.com\/track/i;

export async function limpiarHtml(html: string, cids: Map<string, string> = new Map(), usados: Set<string> = new Set()) {
  let citado = false;
  const rw = new HTMLRewriter()
    .on(AFUERA.join(','), { element: (el) => { el.remove(); } })
    .on('html, head, body', { element: (el) => { el.removeAndKeepContent(); } })
    .on('*', {
      element: (el) => {
        for (const at of [...el.attributes] as unknown as Array<[string, string]>) {
          const [n, v] = at;
          const k = n.toLowerCase();
          if (k.startsWith('on') || k === 'srcdoc' || k === 'formaction' || k === 'http-equiv' || k === 'target') el.removeAttribute(n);
          else if (URL_ATTR.includes(k) && PELIGROSO.test(v)) el.removeAttribute(n);
          else if (k === 'style' && /expression\s*\(|javascript:|behavior\s*:|-moz-binding/i.test(v)) el.removeAttribute(n);
        }
      },
    })
    .on('a', { element: (el) => { el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noopener noreferrer'); } })
    .on('img', {
      element: (el) => {
        const src = el.getAttribute('src') ?? '';
        const w = el.getAttribute('width');
        const h = el.getAttribute('height');
        const estilo = el.getAttribute('style') ?? '';
        const diminuta = (w != null && Number(w) <= 1) || (h != null && Number(h) <= 1) || /(width|height)\s*:\s*[01]px/i.test(estilo) || /display\s*:\s*none/i.test(estilo);
        if (src.toLowerCase().startsWith('cid:')) {
          const cid = src.slice(4);
          const url = cids.get(cid);
          if (url) { el.setAttribute('src', url); usados.add(cid); } else el.remove();
        } else if (diminuta || SEGUIMIENTO.test(src)) el.remove();
        el.removeAttribute('srcset');
      },
    })
    .on(CITA.join(','), {
      element: (el) => {
        if (citado) return;
        citado = true;
        el.before('<details class="hub-cita"><summary>Mostrar mensaje anterior</summary>', { html: true });
      },
    })
    .onDocument({ end: (end) => { if (citado) end.append('</details>', { html: true }); } });
  return rw.transform(new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } })).text();
}

// ---------- Adjuntos ----------
// Se bajan de Gmail en el momento, por el número de parte (el id de adjunto de Gmail cambia en cada lectura). Imágenes y
// PDF se abren en el navegador; el resto se descarga. Nunca se sirve como página (HTML, SVG): siempre aislado.
const SE_VE = /^(image\/(png|jpe?g|gif|webp)|application\/pdf)$/i;

export async function adjuntoMail(env: Env, user: User, id: number, parte: string): Promise<Response> {
  const a = await actividadMail(env, user, id);
  const meta = (a.meta ?? {}) as Record<string, unknown>;
  if (!meta.gmail_id || !meta.mailbox || !env.GOOGLE_SA_JSON) throw new HttpError(404, 'Este mail no vino de Gmail: sus adjuntos no están en el Hub.');
  const m = await leerGmail(env, String(meta.mailbox), String(meta.gmail_id)).catch((e) => { throw new HttpError(502, `No se pudo traer el mail de Gmail: ${(e as Error).message}`); });
  const p = partes(m.payload!).find((x) => x.partId === parte && x.filename && x.body?.attachmentId);
  if (!p) throw new HttpError(404, 'Ese adjunto ya no está en el mail.');
  const api = env.GMAIL_API_URL ?? 'https://gmail.googleapis.com';
  const token = await serviceToken(env, String(meta.mailbox));
  const res = await fetch(`${api}/gmail/v1/users/me/messages/${encodeURIComponent(String(meta.gmail_id))}/attachments/${encodeURIComponent(p.body!.attachmentId!)}`, { headers: { authorization: `Bearer ${token}` } });
  const data = (await res.json()) as { data?: string; error?: { message: string } };
  if (!res.ok || !data.data) throw new HttpError(502, `Gmail no dio el adjunto: ${data.error?.message ?? res.status}`);
  const tipo = (p.mimeType ?? '').toLowerCase();
  const ve = SE_VE.test(tipo);
  const nombre = p.filename!.replace(/[\r\n"]/g, '');
  return new Response(bytesDe(data.data), {
    headers: {
      'content-type': ve ? tipo : 'application/octet-stream',
      'content-disposition': `${ve ? 'inline' : 'attachment'}; filename="${nombre.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(nombre)}`,
      'x-content-type-options': 'nosniff',
      'content-security-policy': "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; object-src 'self'",
      'cache-control': 'private, max-age=3600',
    },
  });
}
