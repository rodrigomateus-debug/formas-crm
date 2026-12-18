// «Propietarios anteriores» de contactos y empresas (pedido de Rodrigo del 17/12/2026): quiénes tuvieron el registro antes
// que el propietario de hoy, para saber a quién preguntar. Sale del historial de «Propietario» (tabla `changes`, prop
// owner_id). Solo entra quien lo tuvo, sumando todas sus veces, al menos un mes (MIN_DIAS): así un error de tipeo o un
// cambio por equivocación que se corrige enseguida no ensucia la lista.
//
// Cuentas puras (sin base): las prueba test/propietarios-anteriores.test.mjs sin el CRM corriendo.
//
// Datos viejos: lo que vino de HubSpot no trae el historial de propietarios, solo el propietario del momento en que se
// cargó. Para ese primer tramo se cuenta desde la fecha de creación del registro (la de HubSpot) hasta el primer cambio
// hecho en el Hub: quien lo tenía cuando se cargó figura como anterior si pasó más de un mes. Si en HubSpot hubo otros
// propietarios antes, no se sabe (ver docs/PROPIETARIOS_ANTERIORES.md).

export const MIN_DIAS = 30;
const DIA = 86_400_000;

export interface CambioPropietario { old_value: string | null; new_value: string | null; changed_at: string }
export interface Tramo { user_id: number; dias: number; desde: string; hasta: string; veces: number }

const idDe = (v: string | number | null | undefined) => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

// Todos los que lo tuvieron (sin el propietario de hoy), con el tiempo sumado, del más reciente al más viejo. `anteriores`:
// los que llegan a MIN_DIAS, que es lo que muestra la propiedad.
export function tramosPropietarios(creado: string, actual: number | string | null, cambios: CambioPropietario[]) {
  const orden = [...cambios].filter((c) => c.changed_at).sort((a, b) => (a.changed_at < b.changed_at ? -1 : a.changed_at > b.changed_at ? 1 : 0));
  const porUsuario = new Map<number, Tramo>();
  let desde = creado;
  for (const c of orden) {
    // Quien lo tenía hasta este cambio es el valor anterior que quedó anotado (aunque algo de afuera lo haya cambiado sin
    // dejar rastro en el medio). El alta (sin valor anterior) no suma a nadie.
    const quien = idDe(c.old_value);
    if (quien != null) {
      const ms = Math.max(0, Date.parse(c.changed_at) - Date.parse(desde));
      const t = porUsuario.get(quien);
      if (t) { t.dias += ms / DIA; t.hasta = c.changed_at; t.veces += 1; if (desde < t.desde) t.desde = desde; }
      else porUsuario.set(quien, { user_id: quien, dias: ms / DIA, desde, hasta: c.changed_at, veces: 1 });
    }
    desde = c.changed_at;
  }
  const hoy = idDe(actual);
  const todos = [...porUsuario.values()].filter((t) => t.user_id !== hoy)
    .map((t) => ({ ...t, dias: Math.floor(t.dias) }))
    .sort((a, b) => (a.hasta < b.hasta ? 1 : a.hasta > b.hasta ? -1 : 0));
  return { todos, anteriores: todos.filter((t) => t.dias >= MIN_DIAS) };
}

// Cómo se guarda en la propiedad: los ids separados por «;» (como la selección múltiple), del más reciente al más viejo.
export const valorPropiedad = (anteriores: Tramo[]) => anteriores.map((t) => t.user_id).join(';');
