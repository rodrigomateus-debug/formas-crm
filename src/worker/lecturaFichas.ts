import type { Env } from './env';

// Registro liviano de quién abre cada ficha (contacto, empresa, negocio, pedido).
//
// Por qué: hasta ahora las LECTURAS de fichas no quedaban registradas en ningún lado (solo las escrituras, en el
// historial). Cuando se encontró y cerró una falla de acceso en la lectura de fichas, no había forma de saber si alguien
// la había usado. Este registro deja un rastro mínimo de cada apertura de ficha, para poder auditar después.
//
// Dónde se guarda: en Workers Analytics Engine de Cloudflare, NO en la base (D1). Anotar cada lectura en D1 le sumaría
// carga justo a lo que más se usa; Analytics Engine está hecho para muchísimas escrituras baratas y no toca la base.
// Igual que el conteo de «base ocupada» (sobrecargaCuenta.ts), se consulta por fuera (panel de Cloudflare o la API SQL de
// Cloudflare, con un token que solo tiene un administrador). Analytics Engine guarda los datos unos 90 días.
//
// Qué se anota (sin datos personales: ni nombres, ni emails, ni montos): el tipo de ficha, su número, el id del usuario,
// su perfil y de dónde vino (pantalla, token, conector). Con eso se puede ver «quién abrió la ficha N» o «qué fichas
// abrió la persona X», sin exponer nada del contenido.

export type OrigenLectura = 'pantalla' | 'token' | 'conector' | 'integracion';

export function anotarLectura(
  env: Env,
  tipo: 'contact' | 'company' | 'deal' | 'order',
  id: number,
  usuarioId: number | null,
  perfil: string,
  origen: OrigenLectura,
) {
  try {
    env.LECTURAS_FICHAS?.writeDataPoint({
      blobs: [tipo, String(id), usuarioId ? String(usuarioId) : '', perfil.slice(0, 40), origen],
      doubles: [1],
      indexes: [usuarioId ? String(usuarioId) : 'sin-usuario'],
    });
  } catch { /* registrar nunca puede romper la respuesta */ }
}
