// Etapas del pedido según la unidad de negocio (pedido de Rodrigo del 17/12/2026).
//
// Los pedidos tienen una sola lista de etapas para todas las unidades (seed.ts, ORDER_STAGES), así «Todos» se ve junto y
// Producción, los avisos, el Cronograma y los reportes no cambian. Lo que cambia por unidad es lo que se muestra:
// - «$ Pendiente de Anticipo» es solo de Formas Shop y No Estrés: Corporate no trabaja con anticipo (records.ts ya no deja
//   pasar un pedido de Corporate ahí). No se ofrece en un pedido de Corporate ni aparece donde solo hay Corporate.
// - «Pendiente Boceto Digital» es el mismo paso para todos (se espera algo del cliente antes de producir), pero en
//   Corporate se espera el boceto, la orden de compra o las dos cosas: ahí se llama «Pendiente de boceto u OC». Donde se
//   mezclan unidades, «Pendiente boceto / OC».
// La misma regla está en web/src/etapasPedido.ts (la pantalla no importa del worker): si cambia una, cambia la otra.

// Los mismos ids que records.ts (ORDER_ANTICIPO, ORDER_BOCETO_DIGITAL), copiados para no importar records.ts desde acá.
export const ETAPA_ANTICIPO = '937ea84d-0a4f-4dcf-9028-3f9c2aafbf03';
export const ETAPA_BOCETO = 'aa99e8d0-c1d5-4071-b915-d240bbb1aed9';
export const BOCETO_CORPORATE = 'Pendiente de boceto u OC';
export const BOCETO_MEZCLA = 'Pendiente boceto / OC';
// Las unidades que piden anticipo (records.ts, ANTICIPO_UNIDADES).
const CON_ANTICIPO = ['FORMAS SHOP', 'NO ESTRÉS', 'NO ESTRES', 'NOESTRES'];

const norm = (u: unknown) => String(u ?? '').trim().toUpperCase();
// Las unidades que cuentan: las que tienen valor (un pedido sin unidad no dice nada).
const conocidas = (unidades: unknown[]) => [...new Set(unidades.map(norm).filter(Boolean))];

// El nombre de la etapa para estas unidades (las de un pedido, o las de los pedidos que se ven juntos). Sin unidades,
// el nombre de siempre.
export function nombreEtapaPedido(value: unknown, base: string, unidades: unknown[]): string {
  if (String(value ?? '') !== ETAPA_BOCETO) return base;
  const us = conocidas(unidades);
  const corp = us.includes('CORPORATE');
  if (!corp) return base;
  return us.length === 1 ? BOCETO_CORPORATE : BOCETO_MEZCLA;
}

// ¿Esa etapa la usan estas unidades? Solo el anticipo depende de la unidad. Sin unidades conocidas, sí (no se esconde nada).
export function etapaUsada(value: unknown, unidades: unknown[]): boolean {
  if (String(value ?? '') !== ETAPA_ANTICIPO) return true;
  const us = conocidas(unidades);
  return !us.length || us.some((u) => CON_ANTICIPO.includes(u));
}

// Las opciones de la etapa del pedido para estas unidades: sin las que no usan y con el nombre que les corresponde.
export function opcionesEtapaPedido<T extends { value: string; label: string }>(options: T[], unidades: unknown[]): T[] {
  return options.filter((o) => etapaUsada(o.value, unidades)).map((o) => ({ ...o, label: nombreEtapaPedido(o.value, o.label, unidades) }));
}

// Lo mismo, explicado para el conector (list_properties): qué etapas usa cada unidad y con qué nombre.
export function etapasPorUnidad(options: Array<{ value: string; label: string }>) {
  const de = (u: string) => opcionesEtapaPedido(options, [u]).map((o) => ({ value: o.value, label: o.label }));
  return { 'FORMAS SHOP': de('FORMAS SHOP'), CORPORATE: de('CORPORATE'), 'NO ESTRÉS': de('NO ESTRÉS') };
}

// Las unidades de los pedidos de un usuario según sus equipos (principal y extra), con los equipos de `UNIDADES`
// (records.ts). Una comercial de Corporate: ['CORPORATE'].
export function unidadesDeUsuario(u: { team_id?: number | null; extra_teams?: string | null }, unidades: Record<string, { team: number; pedido: string[] }>): string[] {
  let extra: number[] = [];
  try { extra = JSON.parse(u.extra_teams ?? '[]').map(Number); } catch { /* sin equipos extra */ }
  const teams = [u.team_id, ...extra].filter((t) => t != null).map(Number);
  return Object.values(unidades).filter((x) => teams.includes(x.team)).map((x) => x.pedido[0]);
}
