// Los links que se pegan en EOS (docs/EOS.md, «Vínculos»): cuáles valen, con qué nombre quedan y cuáles son de una ficha de este Hub.
// Los usan igual el servidor y la pantalla. Sin imports, para probarlos solos.

export const MAX_VINCULOS = 10;
export const COSAS = ['asunto', 'todo', 'uno', 'titular', 'roca'] as const;
export type CosaEos = (typeof COSAS)[number];

const aUrl = (v: string) => { try { return new URL(v.trim()); } catch { return null; } };

// Solo https, sin usuario ni clave adentro.
export function linkSano(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 2000 || /[\s"'<>]/.test(v.trim())) return null;
  const u = aUrl(v);
  return u && u.protocol === 'https:' && !u.username && !u.password && u.hostname.includes('.') ? u.href : null;
}

// El título de verdad no se puede leer sin la sesión de cada uno: queda el tipo de página, y se puede cambiar.
export function nombreDeLink(v: string): string {
  const u = aUrl(v);
  if (!u) return 'Link';
  const h = u.hostname.replace(/^www\./, ''), p = u.pathname;
  if (h === 'docs.google.com') {
    return p.startsWith('/document') ? 'Documento de Google' : p.startsWith('/spreadsheets') ? 'Planilla de Google' : p.startsWith('/presentation') ? 'Presentación de Google' : p.startsWith('/forms') ? 'Formulario de Google' : 'Archivo de Google';
  }
  if (h === 'drive.google.com') return p.includes('/folders/') ? 'Carpeta de Drive' : 'Archivo de Drive';
  if (h === 'claude.ai' || h === 'claude.site') return 'Página de Claude';
  return h;
}

// El link de una ficha de este Hub es esa ficha, no un link suelto: así muestra sus datos y respeta los permisos.
export function registroDeLink(v: string, origenes: string[]): number | null {
  const u = aUrl(v), m = u && /^\/(?:contacts|companies|deals|orders)\/(\d+)\/?$/.exec(u.pathname);
  return u && m && origenes.some((o) => aUrl(o)?.host === u.host) ? Number(m[1]) : null;
}

// «/algo» justo antes de donde se está escribiendo: lo que se busca y desde dónde se reemplaza.
export function buscando(texto: string, cursor = texto.length): { q: string; desde: number } | null {
  const m = /(?:^|\s)\/([^\s/][^/\n]{0,60})?$/.exec(texto.slice(0, cursor));
  return m ? { q: (m[1] ?? '').trim(), desde: cursor - (m[1] ?? '').length - 1 } : null;
}
