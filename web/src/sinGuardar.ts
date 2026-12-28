// Si hay algo que se perdería al recargar la página (pedido del 28/12/2026; lo usa versionNueva.ts, docs/VERSION.md).
// Ante la duda dice que sí: equivocarse para ese lado cuesta un toque de más; para el otro, el trabajo de alguien.

// ---------- Lo que se está mandando ----------

let envios = 0;
/** Todo lo que cambia algo en el Hub (POST, PUT, PATCH, DELETE) y no pasa por http() va envuelto acá, para no recargar en el medio. */
export function contarEnvio<T>(p: Promise<T>): Promise<T> {
  envios++;
  const listo = () => { envios--; };
  p.then(listo, listo);
  return p;
}

// ---------- Lo que se escribió ----------

type Campo = HTMLInputElement | HTMLTextAreaElement | HTMLElement;
const valor = (c: Campo) => ('value' in c ? String(c.value) : c.textContent ?? '');
// Un buscador o un filtro no es trabajo que se pierda; las casillas y los botones no se escriben.
const NO_CUENTA = 'input[type=search], input[type=checkbox], input[type=radio], input[type=range], input[type=button], input[type=submit], .search input, [data-no-se-pierde], [data-no-se-pierde] *';
function campoDe(e: Event): Campo | null {
  const t = e.target;
  if (!(t instanceof HTMLElement) || t.matches(NO_CUENTA) || /^(buscar|filtrar)/i.test(t.getAttribute('placeholder') ?? '')) return null;
  return t.matches('input, textarea') ? t : t.closest<HTMLElement>('[contenteditable]:not([contenteditable=false])');
}

const antes = new WeakMap<Campo, string>();   // cómo estaba al entrar
const tocados = new Set<Campo>();
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const anotar = (e: Event) => { const c = campoDe(e); if (c && !antes.has(c)) antes.set(c, valor(c)); };
  window.addEventListener('focusin', anotar, true);
  window.addEventListener('beforeinput', anotar, true);
  window.addEventListener('input', (e) => { const c = campoDe(e); if (c) tocados.add(c); }, true);
}
// Sigue en la pantalla y no quedó como estaba: al mandar un mensaje el campo se vacía; al guardar un formulario, desaparece.
function hayEscrito() {
  for (const c of tocados) {
    if (!c.isConnected) { tocados.delete(c); continue; }
    if (valor(c).trim() !== (antes.get(c) ?? '').trim()) return true;
  }
  return false;
}

// Los formularios que ya saben si cambiaron (useCierreAlta, components.tsx): cuenta también lo que se eligió sin escribir.
const formularios = new Set<object>();
export const marcarFormulario = (quien: object, cambiado: boolean) => { if (cambiado) formularios.add(quien); else formularios.delete(quien); };

// Las pantallas que ya preguntan antes de cerrar la pestaña (Marketing, la charla) contestan lo mismo acá, sin mostrar nada.
const pideNoCerrar = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

/** «ocupado»: algo está saliendo o hay una charla en curso, no se interrumpe. «algo»: puede haber algo sin guardar. */
export function loQueHay(): 'ocupado' | 'algo' | null {
  if (envios > 0 || document.querySelector('[data-no-interrumpir]')) return 'ocupado';
  // Una ventana abierta (.modal) cuenta aunque no se haya escrito: hay formularios que se completan con el mouse.
  return formularios.size || hayEscrito() || document.querySelector('[data-sin-guardar], .modal, [role=dialog][aria-modal=true]') || pideNoCerrar() ? 'algo' : null;
}
