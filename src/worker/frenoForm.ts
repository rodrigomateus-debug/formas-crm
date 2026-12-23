// Freno del formulario web público (/form/:slug de hooks.ts): evita que un bot inunde de contactos la base.
//
// El formulario es público (lo ponen en una landing) y hoy solo tiene el campo trampa «_gotcha». Un script que no
// cae en la trampa puede mandar cientos de envíos y llenar la base de contactos/negocios falsos. Este freno limita los
// envíos POR DIRECCIÓN DE INTERNET (IP), con holgura para que una oficina entera detrás de una misma IP mande varios
// formularios de verdad sin que la corten. Usa el límite de pedidos de Cloudflare (no toca la base, así un bot no la
// ocupa). A diferencia del freno del conector, NO espera: contesta al toque para no sostener un pedido público abierto.
//
// Este archivo no importa nada del Worker para que la prueba lo pueda cargar directo.
export const FORM_POR_MINUTO = 20; // por IP: una oficina compartida manda muchos menos; un bot, muchos más.

export interface Freno { limit(o: { key: string }): Promise<{ success: boolean }> }

export const MENSAJE_FRENO_FORM = 'Recibimos muchos envíos seguidos desde tu conexión. Esperá un minuto y volvé a intentar.';

// true si se puede seguir; false si esa IP ya se pasó del límite. Si no hay binding o el freno falla, deja pasar
// (no queremos perder un contacto de verdad por un problema del freno).
export async function formPermitido(freno: Freno | undefined, ip: string): Promise<boolean> {
  if (!freno) return true;
  try {
    return (await freno.limit({ key: `form:${ip}` })).success;
  } catch {
    return true;
  }
}
