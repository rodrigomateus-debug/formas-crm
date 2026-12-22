// Dimensiones fijas. Nunca incluir la URL real, parámetros, nombres, textos de error ni usuarios.
export const GRUPOS_API = ['lecturas', 'acciones', 'token', 'integracion', 'conector'] as const;
export type GrupoApi = typeof GRUPOS_API[number];

export function grupoApi(path: string, metodo: string, token: boolean): GrupoApi | null {
  if (metodo === 'OPTIONS' || /^\/api\/(avatar|favicon)\//.test(path)) return null;
  if (/^\/mcp(?:\/|$)/.test(path)) return 'conector';
  if (/^\/(hooks|hubspot|crm)\//.test(path)) return 'integracion';
  if (!path.startsWith('/api/')) return null;
  if (token) return 'token';
  return metodo === 'GET' || metodo === 'HEAD' ? 'lecturas' : 'acciones';
}

export function rutaApi(metodo: string, plantilla: string, path: string) {
  // Separar las cuatro listas sin copiar nunca un id o un tipo arbitrario.
  const tipo = /^\/api\/records\/(contact|company|deal|order)(?:\/|$)/.exec(path)?.[1];
  const ruta = tipo ? plantilla.replace('/records/:type', '/records/' + tipo) : plantilla;
  return (metodo + ' ' + ruta).slice(0, 120);
}

// Un punto por respuesta HTTP. El porcentaje de respuestas rápidas se calcula entre las
// exitosas. Para el porcentaje de D1 ocupada se cuentan todos los intentos, incluidos los fallidos.
export function medirRespuesta(dataset: AnalyticsEngineDataset, grupo: GrupoApi, ruta: string, ms: number,
    estado: number, ocupada: boolean, cache: string | null) {
  const ok = (estado >= 200 && estado < 300) || estado === 304;
  const meta = grupo === 'lecturas' ? 1000 : grupo === 'acciones' ? 500 : null;
  const hit = cache === 'catalogo;desc="hit"';
  const miss = cache === 'catalogo;desc="miss"';
  dataset.writeDataPoint({
    indexes: [grupo], blobs: [grupo, ruta],
    doubles: [Math.max(0, ms), Number(ok), Number(ok && meta != null && ms < meta), Number(ocupada), Number(hit), Number(hit || miss)],
  });
}

export interface TotalesApi {
  grupo: GrupoApi; n: number; ms: number; ok: number; rapidas: number; ocupada: number; aciertos: number; cargas: number;
}
export interface TiemposApi { grupos: TotalesApi[]; rutas: (TotalesApi & { ruta: string })[] }

const cantidad = (n: unknown) => Number.isFinite(Number(n)) ? Math.max(0, Math.round(Number(n))) : 0;

// El informe diario recibe las sumas ponderadas de Analytics Engine. Conservar solo los
// totales y las ocho rutas que acumularon más tiempo de respuesta en las últimas 24 h.
export function resumirTiempos(filas: unknown): TiemposApi | undefined {
  if (!Array.isArray(filas)) return;
  const grupos = new Map<GrupoApi, TotalesApi>();
  const rutas: TiemposApi['rutas'] = [];
  for (const f of filas) {
    if (!GRUPOS_API.includes(f?.grupo) || !cantidad(f.n) || typeof f.ruta !== 'string') continue;
    const grupo = f.grupo as GrupoApi;
    const total = grupos.get(grupo) ?? { grupo, n: 0, ms: 0, ok: 0, rapidas: 0, ocupada: 0, aciertos: 0, cargas: 0 };
    const fila = { grupo, ruta: f.ruta.slice(0, 120), n: cantidad(f.n), ms: cantidad(f.ms), ok: cantidad(f.ok),
      rapidas: cantidad(f.rapidas), ocupada: cantidad(f.ocupada), aciertos: cantidad(f.aciertos), cargas: cantidad(f.cargas) };
    for (const k of ['n', 'ms', 'ok', 'rapidas', 'ocupada', 'aciertos', 'cargas'] as const) total[k] += fila[k];
    grupos.set(grupo, total);
    rutas.push(fila);
  }
  if (!grupos.size) return;
  return { grupos: [...grupos.values()], rutas: rutas.sort((a, b) => b.ms - a.ms).slice(0, 8) };
}
