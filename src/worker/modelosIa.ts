// Los modelos de IA que se dan de baja (pedido de Rodrigo del 29/12/2026: OpenAI dio de baja el modelo del Boceteador y la IA
// quedó cortada; «arreglalo para que no vuelva a pasar»). Una vez por día, con las demás conexiones (saludIntegraciones.ts), se
// mira si los modelos que usan el Hub y el Boceteador siguen vigentes y si el proveedor ya publicó la fecha de baja, que
// suele avisar con meses. Sin gastar: son listas y páginas públicas.

export const BAJAS_CLAUDE = 'https://platform.claude.com/docs/en/about-claude/model-deprecations.md';
export const BAJAS_OPENAI = 'https://developers.openai.com/api/docs/deprecations.md';
const BOCETEADOR_MODELOS = 'https://formas-bocetos-con-logo.pages.dev/api/ia-modelos';

export interface Baja { modelo: string; fecha: string }

// Las dos páginas publican tablas con la fecha en la primera columna y los modelos que se van en la segunda. El reemplazo va
// en otra columna: aparecer ahí no es una baja.
export function bajasAnunciadas(md: string, modelos: string[]): Baja[] {
  const res: Baja[] = [];
  for (const linea of md.split('\n')) {
    if (!linea.startsWith('|')) continue;
    const [fecha, afectados] = linea.split('|').slice(1, 3).map((x) => x.trim());
    const ms = Date.parse(`${(fecha ?? '').replace(/\*/g, '')} UTC`);
    if (!Number.isFinite(ms) || !afectados) continue;
    for (const m of modelos) if (afectados.includes(`\`${m}\``)) res.push({ modelo: m, fecha: new Date(ms).toISOString().slice(0, 10) });
  }
  return res;
}

const dia = (iso: string) => iso.split('-').reverse().join('/');
export const textoBajas = (b: Baja[]) => b.map((x) => `«${x.modelo}» se da de baja el ${dia(x.fecha)}`).join('; ');

// Si la página no contesta o cambió, no es una falla del Hub: ese día no se controla la fecha.
export async function leerBajas(url: string, modelos: string[]): Promise<Baja[]> {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(6000) });
    return r.ok ? bajasAnunciadas(await r.text(), modelos) : [];
  } catch { return []; }
}

export interface EstadoBoceteador { leida: boolean; en_uso: string; caidos: string[]; modelos: string[] }

export async function modelosBoceteador(): Promise<EstadoBoceteador> {
  const r = await fetch(BOCETEADOR_MODELOS, { signal: AbortSignal.timeout(8000) });
  if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) throw new Error(`El Boceteador contestó ${r.status} al preguntar por sus modelos`);
  return await r.json() as EstadoBoceteador;
}

// Qué decir del Boceteador. `antes`: el modelo que usaba en el control anterior.
export function evaluarBoceteador(e: EstadoBoceteador, bajas: Baja[], antes: string | null): { ok?: boolean; detalle?: string; aviso?: string } {
  if (!e.leida) return { ok: false, detalle: 'OpenAI no contestó la lista de modelos: revisar la clave (OPENAI_API_KEY en Cloudflare Pages) y el saldo.' };
  const avisos = [
    bajas.length ? `${textoBajas(bajas)}. El Boceteador pasa solo al siguiente; conviene actualizar la lista de functions/_modelos.js.` : '',
    e.caidos.length ? `Ya no figuran en OpenAI: ${e.caidos.join(', ')}.` : '',
    antes && antes !== e.en_uso ? `Cambió el modelo principal: de «${antes}» a «${e.en_uso}». Mirar que las imágenes salgan bien.` : '',
  ].filter(Boolean);
  return avisos.length ? { aviso: avisos.join(' ') } : { detalle: `Anda. Usa «${e.en_uso}».` };
}

// Lo que avisa el Boceteador cuando falla la IA (POST /hooks/boceteador-ia). Es una entrada sin clave, así que solo pasan
// tipos conocidos y nombres de modelo: nada de texto libre.
const TIPOS: Record<string, string> = {
  modelo: 'un modelo se dio de baja o no está disponible', parametro: 'un modelo no aceptó el pedido', saldo: 'OpenAI sin saldo',
  clave: 'OpenAI rechazó la clave', otro: 'OpenAI contestó un error',
};
export function fallaBoceteador(b: { tipo?: unknown; modelo?: unknown; estado?: unknown } | null): string | null {
  const texto = Object.hasOwn(TIPOS, String(b?.tipo)) ? TIPOS[String(b?.tipo)] : null;
  if (!texto) return null;
  const modelo = String(b?.modelo ?? '');
  const estado = Number(b?.estado);
  return `IA del Boceteador: ${texto}`
    + (/^(gpt|o\d)[a-z0-9.+-]{0,70}$/.test(modelo) ? ` (${modelo})` : '')
    + (Number.isInteger(estado) && estado >= 400 && estado < 600 ? `, error ${estado}` : '');
}
