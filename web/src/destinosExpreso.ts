// A qué provincias y localidades lleva cada expreso de la libreta (pedido de Rodrigo del 22/12/2026: «a qué ciudades va
// cada uno… deberían poder elegirlo, por provincia y localidad»). Se elige del listado oficial de Georef (localidades.ts):
// una provincia entera o localidades puntuales. Se guarda en `lugares.destinos` como JSON; lo que se había escrito a mano
// antes («Córdoba, Río Cuarto») se lee igual y se pasa al listado. Lo usan el formulario de Destinos, el servidor (al
// guardar y para el expreso propuesto del Cronograma) y el conector.
import { localidadesDe, PROVINCIAS, provinciaCanonica } from './localidades';

/** Una provincia entera (`localidad` null) o una localidad de esa provincia. `provincia` null: un texto viejo que no está
 *  en el listado (queda a la vista para corregirlo; se compara igual contra la dirección). */
export interface DestinoExpreso { provincia: string | null; localidad: string | null }

const clave = (s: string | null | undefined) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[.,;:()'"/-]/g, ' ').replace(/\s+/g, ' ').trim();

// Una localidad escrita a mano, en el listado: primero en la provincia dada; si no, la primera provincia que la tenga.
function buscarLocalidad(texto: string, provincia?: string | null, primero: string[] = []): DestinoExpreso | null {
  const k = clave(texto);
  if (!k) return null;
  for (const p of provincia ? [provincia] : [...primero, ...PROVINCIAS]) {
    const l = localidadesDe(p).find((x) => clave(x) === k);
    if (l) return { provincia: p, localidad: l };
  }
  return null;
}

/** Lo guardado en `lugares.destinos`: el JSON nuevo o el texto de antes («Córdoba, Río Cuarto, Villa María»). */
export function leerDestinos(s: string | null | undefined): DestinoExpreso[] {
  const t = String(s ?? '').trim();
  if (!t) return [];
  if (t.startsWith('[')) {
    try {
      const v = JSON.parse(t) as unknown;
      if (Array.isArray(v)) return v.filter((x): x is DestinoExpreso => !!x && typeof x === 'object')
        .map((x) => ({ provincia: typeof x.provincia === 'string' ? x.provincia : null, localidad: typeof x.localidad === 'string' ? x.localidad : null }))
        .filter((x) => x.provincia || x.localidad);
    } catch { /* texto suelto */ }
  }
  // Una localidad con nombre repetido (hay Villa María en Córdoba y en Buenos Aires) se busca primero en las provincias
  // que se nombraron en el mismo texto.
  const partes = t.split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean);
  const nombradas = partes.map((x) => provinciaCanonica(x)).filter((p): p is string => !!p);
  return limpiar(partes.map((x) => {
    const p = provinciaCanonica(x);
    return p ? { provincia: p, localidad: null } : buscarLocalidad(x, null, nombradas) ?? { provincia: null, localidad: x.slice(0, 80) };
  }));
}

/** Sin repetidos, y sin las localidades de una provincia que ya va entera. */
export function limpiar(xs: DestinoExpreso[]): DestinoExpreso[] {
  const enteras = new Set(xs.filter((x) => x.provincia && !x.localidad).map((x) => x.provincia));
  const vistos = new Set<string>();
  return xs.filter((x) => {
    if (x.localidad && x.provincia && enteras.has(x.provincia)) return false;
    const k = `${clave(x.provincia)}|${clave(x.localidad)}`;
    return !vistos.has(k) && (vistos.add(k), true);
  });
}

/** Lo que llega del formulario o del conector: una lista de {provincia, localidad} del listado (o el texto de antes).
 *  Devuelve el JSON para guardar, o un error que dice qué no está en el listado. */
export function validarDestinos(v: unknown): { ok: true; json: string | null; destinos: DestinoExpreso[] } | { ok: false; error: string } {
  if (v == null || v === '' || (Array.isArray(v) && !v.length)) return { ok: true, json: null, destinos: [] };
  const crudos: Array<{ provincia?: unknown; localidad?: unknown }> = typeof v === 'string' ? leerDestinos(v) : Array.isArray(v) ? v : [];
  if (!Array.isArray(v) && typeof v !== 'string') return { ok: false, error: 'Los destinos van como una lista de {provincia, localidad}.' };
  if (crudos.length > 300) return { ok: false, error: 'Son demasiados destinos: elegí provincias enteras.' };
  const out: DestinoExpreso[] = [], malos: string[] = [];
  for (const x of crudos) {
    const loc = typeof x?.localidad === 'string' && x.localidad.trim() ? x.localidad.trim() : null;
    const p = provinciaCanonica(typeof x?.provincia === 'string' ? x.provincia : null);
    if (!p) { malos.push(loc ?? String(x?.provincia ?? '')); continue; }
    if (!loc) { out.push({ provincia: p, localidad: null }); continue; }
    const l = buscarLocalidad(loc, p);
    if (l) out.push(l); else malos.push(`${loc} (${p})`);
  }
  if (malos.length) return { ok: false, error: `No están en el listado de provincias y localidades: ${malos.join(', ')}. Elegilas de la lista.` };
  const destinos = limpiar(out);
  return { ok: true, json: destinos.length ? JSON.stringify(destinos) : null, destinos };
}

/** «Río Cuarto (Córdoba)» o «toda la provincia de Córdoba». */
export const textoDestino = (d: DestinoExpreso) => (d.localidad ? (d.provincia ? `${d.localidad} (${d.provincia})` : d.localidad) : `toda la provincia de ${d.provincia}`);

/** El destino del expreso en el que cae una dirección: una localidad nombrada en la dirección (palabra entera) gana a
 *  una provincia entera; entre dos, la de nombre más largo. Una localidad de otra provincia que la que dice la dirección
 *  no cuenta. Devuelve el destino y qué tan específico es (para elegir entre expresos). */
export function destinoDeDireccion(direccion: string, destinos: DestinoExpreso[]): { destino: DestinoExpreso; puntaje: number } | null {
  const t = ` ${clave(direccion)} `;
  const tiene = (s: string) => { const k = clave(s); return k.length >= 3 && t.includes(` ${k} `); };
  // La provincia es la última que nombra la dirección: «Santa Fe 200, Villa María, Córdoba» es Córdoba, no Santa Fe.
  const fin = (p: string) => t.lastIndexOf(` ${clave(p)} `);
  const provDir = PROVINCIAS.filter((p) => tiene(p)).sort((a, b) => fin(b) - fin(a) || b.length - a.length)[0] ?? null;
  let mejor: { destino: DestinoExpreso; puntaje: number } | null = null;
  for (const d of destinos) {
    let puntaje = 0;
    if (d.localidad) { if (tiene(d.localidad) && (!provDir || !d.provincia || provDir === d.provincia)) puntaje = 1000 + d.localidad.length; }
    else if (d.provincia && d.provincia === provDir) puntaje = d.provincia.length;
    if (puntaje && (!mejor || puntaje > mejor.puntaje)) mejor = { destino: d, puntaje };
  }
  return mejor;
}
