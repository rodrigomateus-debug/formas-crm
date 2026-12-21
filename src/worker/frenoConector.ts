// Freno de escrituras del conector (Salud del Hub, plan unificado, PR E; docs/SALUD.md).
//
// El 17/12/2026 19:45 UTC un hilo cargó fechas de una planilla con ~470 llamadas del conector en 2 minutos y la base
// quedó ocupada para todos. Este freno limita las herramientas que ESCRIBEN (las de solo lectura no pasan por acá) a
// FRENO_POR_MINUTO por usuario. Si alguien se pasa, la llamada espera unos segundos a que se libere el cupo; si sigue
// lleno, mcp.ts contesta «andá más despacio» sin tocar la base, así quien llama (Claude) baja el ritmo o usa una
// herramienta en lote.
//
// Usa el límite de pedidos de Cloudflare (binding FRENO_CONECTOR en wrangler.jsonc). Sin el binding (desarrollo sin
// configurar), no frena. Este archivo no importa nada del Worker para que la prueba lo pueda cargar directo.
export const FRENO_POR_MINUTO = 60;
const ESPERA_MS = 3000;
const INTENTOS = 5; // hasta ~12 s de espera antes de rendirse

export interface Freno { limit(o: { key: string }): Promise<{ success: boolean }> }

export const MENSAJE_FRENO = `Andá más despacio: el conector acepta hasta ${FRENO_POR_MINUTO} cambios por minuto por persona, para no ocupar `
  + 'la base de todos. Esperá un minuto, o usá una herramienta en lote (editar_en_lote, produccion_editar_lote) si son muchos cambios.';

// true si hay cupo (esperando un poco si hace falta); false si la persona sigue pasada después de esperar.
export async function hayCupo(freno: Freno | undefined, usuarioId: number | string,
  dormir = (ms: number) => new Promise((r) => setTimeout(r, ms))): Promise<boolean> {
  if (!freno) return true;
  const key = `u:${usuarioId}`;
  for (let i = 0; i < INTENTOS; i++) {
    let ok: boolean;
    try { ok = (await freno.limit({ key })).success; } catch { return true; } // si el freno mismo falla, no se traba el conector
    if (ok) return true;
    if (i < INTENTOS - 1) await dormir(ESPERA_MS);
  }
  return false;
}
