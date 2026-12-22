// Etapas del pedido según la unidad de negocio (pedido de Rodrigo del 17/12/2026). La misma regla que
// src/worker/etapasPedido.ts (la explicación completa está ahí): si cambia una, cambia la otra.
// - «$ Pendiente de Anticipo»: solo Formas Shop y No Estrés; en Corporate no se ofrece.
// - «Pendiente Boceto Digital»: en Corporate se llama «Pendiente de boceto u OC»; si se mezclan unidades, «Pendiente boceto / OC».

export const ETAPA_ANTICIPO = '937ea84d-0a4f-4dcf-9028-3f9c2aafbf03';
export const ETAPA_BOCETO = 'aa99e8d0-c1d5-4071-b915-d240bbb1aed9';
export const BOCETO_CORPORATE = 'Pendiente de boceto u OC';
export const BOCETO_MEZCLA = 'Pendiente boceto / OC';
const CON_ANTICIPO = ['FORMAS SHOP', 'NO ESTRÉS', 'NO ESTRES', 'NOESTRES'];

const norm = (u: unknown) => String(u ?? '').trim().toUpperCase();
const conocidas = (unidades: unknown[]) => [...new Set(unidades.map(norm).filter(Boolean))];

export function nombreEtapaPedido(value: unknown, base: string, unidades: unknown[]): string {
  if (String(value ?? '') !== ETAPA_BOCETO) return base;
  const us = conocidas(unidades);
  if (!us.includes('CORPORATE')) return base;
  return us.length === 1 ? BOCETO_CORPORATE : BOCETO_MEZCLA;
}

export function etapaUsada(value: unknown, unidades: unknown[]): boolean {
  if (String(value ?? '') !== ETAPA_ANTICIPO) return true;
  const us = conocidas(unidades);
  return !us.length || us.some((u) => CON_ANTICIPO.includes(u));
}

export const esCorporate = (unidad: unknown) => norm(unidad) === 'CORPORATE';
