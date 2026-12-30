import type { Env } from './env';

// Salud del Hub, parte 5 (pedido de Rodrigo del 17/12/2026; saludBase.ts, docs/SALUD.md): cuántas veces por día la base
// contestó «ocupada» (429) y a quién. Va a Analytics Engine de Cloudflare y no a D1: anotarlo en la base sería sumarle
// carga justo cuando le sobra. Lo lee una vez por día el workflow «Solidez de la base» (scripts/base.mjs) con la API SQL
// de Cloudflare y lo manda al Hub con el resto del informe.
//
// Cada punto: blob1 = origen, blob2 = dónde (ruta sin lo que va después de «?», herramienta del conector o tarea),
// blob3 = id del usuario (vacío si no hay), blob4 = motivo de D1, double1 = 1. Contar nunca rompe nada.

export type OrigenSobrecarga = 'pantalla' | 'token' | 'conector' | 'tarea' | 'integracion';

// No enviar el texto del error, consultas ni parámetros a Analytics Engine.
export function motivoD1(error: unknown) {
  const mensaje = String((error as Error)?.message ?? error);
  // El respaldo del día (scripts/base.mjs y vigia.mjs lo cuentan aparte: pasa todos los días y no es carga del Hub).
  if (/long-running (export|import)/i.test(mensaje)) return 'Respaldo de la base';
  if (/exceeded its CPU time limit/i.test(mensaje)) return 'Límite de CPU';
  if (/overloaded|too many requests queued/i.test(mensaje)) return 'Cola saturada';
  if (/was reset|object to be reset/i.test(mensaje)) return 'Reinicio';
  if (/network connection lost|cannot resolve D1 DB|disconnected prematurely/i.test(mensaje)) return 'Conexión';
  if (/storage operation exceeded timeout/i.test(mensaje)) return 'Tiempo de espera';
  return 'Otro error de D1';
}

export function contarSobrecarga(env: Env, origen: OrigenSobrecarga, donde: string, usuarioId: number | null, error: unknown) {
  try {
    env.SOBRECARGAS?.writeDataPoint({
      blobs: [origen, String(donde ?? '').split('?')[0].replace(/\/\d+(?=\/|$)/g, '/:id').slice(0, 120), usuarioId ? String(usuarioId) : '', motivoD1(error)],
      doubles: [1],
      indexes: [origen],
    });
  } catch { /* contar no puede romper la respuesta */ }
}

// De dónde vino un pedido a la API, por su ruta y cómo se identificó.
export function origenDePedido(ruta: string, autorizacion: string | undefined): OrigenSobrecarga {
  if (/^\/(hooks|hubspot)\b/.test(ruta)) return 'integracion';
  if (/^\/mcp\b/.test(ruta)) return 'conector';
  if (/^bearer\s/i.test(autorizacion ?? '')) return 'token';
  return 'pantalla';
}
