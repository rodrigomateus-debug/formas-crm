import { HttpError } from './env';

// Apodo de cada usuario (pedido de Rodrigo del 17/12/2026): «Hola, Ce» en lugar de «Hola, Cecilia». Sin apodo, el primer nombre.
// Se usa en los saludos a la propia persona (Inicio, celular, Chispin, mails de avisos y la charla semanal); en el resto del Hub
// (fichas, listas, historial) cada uno sigue figurando con su nombre.

export const APODO_MAX = 30;

export const primerNombre = (nombre?: string | null) => (nombre ?? '').trim().split(/\s+/)[0] ?? '';

// Con qué se saluda a la persona: su apodo o, si no tiene, su primer nombre.
export const saludoDe = (u: { name?: string | null; apodo?: string | null }) => (u.apodo ?? '').trim() || primerNombre(u.name);

// Lo que se guarda: sin espacios de más; vacío = sin apodo (vuelve al primer nombre).
export function limpiarApodo(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v !== 'string') throw new HttpError(400, 'El apodo va como texto.');
  const s = v.replace(/\s+/g, ' ').trim();
  if (!s) return null;
  if (s.length > APODO_MAX) throw new HttpError(400, `El apodo es muy largo: hasta ${APODO_MAX} letras.`);
  if (/[<>{}]/.test(s)) throw new HttpError(400, 'El apodo no puede llevar < > { }.');
  return s;
}
