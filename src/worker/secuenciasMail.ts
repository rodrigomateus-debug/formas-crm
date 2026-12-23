// Secuencias (secuencias.ts): cómo se arma el mail de cada persona y cómo se lee un aviso de rebote. Sin base ni red.

import { EMPRESA } from '../empresa.ts';

// Cada mail lleva su id también en este encabezado: Gmail puede cambiar el Message-ID al mandarlo, y con esto se lo
// reconoce igual en Enviados y en la sincronización de Gmail.
export const CABECERA_ENVIO = EMPRESA.cabeceraEnvio;
const ID = `<secuencia\\.\\d+\\.[a-z0-9]{12}@${EMPRESA.dominio.replace(/\./g, '\\.')}>`;
export const ID_ENVIO = new RegExp(`^${ID}$`);

export const VARIABLES_SECUENCIA = ['nombre', 'empresa', 'catalogo'];
const CATALOGO = /\{\{\s*catalogo\s*\}\}/gi;
const VAR = /( ?)\{\{\s*([a-z_]+)\s*\}\}/gi;

const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));
const conLinks = (html: string) => html.replace(/https?:\/\/(?:(?!&lt;|&gt;|&quot;)[^\s<])+/g, (u) => {
  const fin = u.match(/[.,;:!?)]+$/)?.[0] ?? '';
  const url = u.slice(0, u.length - fin.length);
  return `<a href="${url}">${url}</a>${fin}`;
});

// «MARÍA JOSÉ» o «maría» → «María José»; un nombre que ya viene con mayúsculas y minúsculas queda como está.
export function nombreDePila(v: string | null | undefined) {
  const n = String(v ?? '').replace(/\s+/g, ' ').trim();
  if (!n || (n !== n.toUpperCase() && n !== n.toLowerCase())) return n;
  return n.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_m, a: string, b: string) => a + b.toUpperCase());
}

// Las variables que no existen, para avisar antes de programar.
export const variablesDesconocidas = (s: string) => [...new Set([...s.matchAll(VAR)].map((m) => m[2].toLowerCase()).filter((v) => !VARIABLES_SECUENCIA.includes(v)))];

export interface PartesMail {
  asunto: string; texto: string; firma: string;
  datos: { nombre?: string | null; empresa?: string | null };
  catalogo: { nombre: string; url: string } | null;
  mide?: boolean;      // se miden las aperturas: el mail lo dice
  pixel?: string;      // la imagen invisible que las cuenta (no va en la vista previa ni en la prueba)
  bajaUrl: string;
}

export function armarSecuencia(p: PartesMail) {
  const datos: Record<string, string> = { nombre: nombreDePila(p.datos.nombre), empresa: String(p.datos.empresa ?? '').trim() || 'tu empresa' };
  // Sin nombre se va también el espacio de adelante: «Hola {{nombre}},» queda «Hola,».
  const poner = (s: string) => s.replace(VAR, (todo, esp: string, k: string) => {
    if (k.toLowerCase() === 'catalogo') return todo;
    const v = datos[k.toLowerCase()] ?? '';
    return v ? esp + v : '';
  });
  const asunto = poner(p.asunto).replace(CATALOGO, p.catalogo?.nombre ?? '').replace(/\s+/g, ' ').trim();
  let cuerpo = poner(p.texto).trim();
  // Con catálogo elegido y sin decir dónde va, al final del texto.
  if (p.catalogo && !cuerpo.match(CATALOGO)) cuerpo += '\n\n{{catalogo}}';
  if (p.firma.trim()) cuerpo += `\n\n${p.firma.trim()}`;
  const url = p.catalogo?.url ?? '';
  const enlace = p.catalogo ? `<a href="${esc(url)}">${esc(p.catalogo.nombre)}</a>` : '';
  const html = cuerpo.split(CATALOGO).map((t) => conLinks(esc(t)).replace(/\r?\n/g, '<br>')).join(enlace);
  const aviso = p.catalogo ? `El link al catálogo es personal: nos avisa cuando lo abrís${p.mide ? ', igual que este mail' : ''}. ` : p.mide ? 'Nos avisa cuando abrís este mail. ' : '';
  return {
    asunto,
    // Lo que queda en la ficha: sin el enlace personal, así mirarlo desde el Hub no cuenta como que el cliente lo abrió.
    ficha: cuerpo.replace(CATALOGO, () => (p.catalogo ? `[Catálogo: ${p.catalogo.nombre}]` : '')),
    texto: `${cuerpo.replace(CATALOGO, () => (p.catalogo ? `${p.catalogo.nombre}: ${url}` : ''))}\n\n--\n${aviso}Si preferís no recibir estos mails: ${p.bajaUrl}`,
    html: `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5">${html}</div>
<p style="font-family:Arial,sans-serif;font-size:11px;line-height:1.4;color:#8a8f98;margin-top:28px">${esc(aviso)}Si preferís no recibir estos mails, <a href="${esc(p.bajaUrl)}" style="color:#8a8f98">date de baja acá</a>.</p>${p.pixel ? `<img src="${esc(p.pixel)}" width="1" height="1" alt="">` : ''}`,
  };
}

// ---------- Respuestas ----------

// Qué es un mail que llegó en el hilo de una secuencia: lo escribió una persona, lo contestó solo un programa (vacaciones,
// fuera de la oficina, «recibimos tu mail») o es un aviso de rebote. `cab` lee un encabezado.
export function tipoRespuesta(de: string, cab: (nombre: string) => string): 'persona' | 'automatica' | 'rebote' {
  if (/^(mailer-daemon|postmaster)@/i.test(de)) return 'rebote';
  const auto = cab('Auto-Submitted').trim().toLowerCase();
  if ((auto && auto !== 'no') || cab('X-Autoreply') || cab('X-Autorespond')) return 'automatica';
  if (/^(auto_reply|bulk|junk|list)$/i.test(cab('Precedence').trim())) return 'automatica';
  if (/^\s*(respuesta autom[aá]tica|autom[aá]tico:|fuera de (la )?oficina|automatic reply|auto(matic)?[ -]?(reply|response)|out of (the )?office|resposta autom[aá]tica)/i.test(cab('Subject'))) return 'automatica';
  return 'persona';
}

// ---------- Avisos de rebote ----------

export interface AvisoRebote { demora: boolean; message_id: string | null; destinatarios: string[]; codigo: string | null; duro: boolean; de_google: boolean }

// Duro: la casilla o el dominio no existen. Un bloqueo por contenido o una casilla llena no lo son: no sacan a la persona.
const DURO = /^5\.(?:1\.(?:1|2|3|6|10)|2\.1|4\.4)$/;

// El aviso («Delivery Status Notification», RFC 3464) tal como llegó. Trae el estado y, casi siempre, el mail original.
export function leerRebote(crudo: string): AvisoRebote {
  const s = crudo.replace(/\r\n[ \t]+/g, ' ');
  const accion = s.match(/^Action:\s*([a-z]+)/im)?.[1]?.toLowerCase() ?? null;
  const codigo = s.match(/^Status:\s*(\d\.\d{1,3}\.\d{1,3})/im)?.[1] ?? null;
  const asunto = s.match(/^Subject:\s*(.*)$/im)?.[1] ?? '';
  const mails = [...s.matchAll(/^(?:X-Failed-Recipients:|(?:Final|Original)-Recipient:\s*rfc822;)\s*(.+)$/gim)]
    .flatMap((m) => m[1].split(',')).map((x) => x.trim().replace(/^<|>$/g, '').toLowerCase()).filter((x) => x.includes('@'));
  const de = s.match(/^From:.*$/im)?.[0] ?? '';
  return {
    demora: accion ? accion === 'delayed' : /\(delay\)/i.test(asunto),
    message_id: s.match(new RegExp(ID))?.[0] ?? null,
    destinatarios: [...new Set(mails)], codigo, duro: !!codigo && DURO.test(codigo),
    de_google: /mailer-daemon@(?:googlemail|google)\.com\b/i.test(de),
  };
}
