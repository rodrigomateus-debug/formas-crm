import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { http, leerContador, versionCambios, Icon, useMeta, useToast } from './lib';

// Menú lateral a gusto de cada uno (pedido de Rodrigo del 15/12/2026; servidor: src/worker/menu.ts).
// Al lado del nombre de cada grupo (CRM, Marketing, Operaciones, Recursos, Reportes) hay un ícono: abre la lista de las secciones de ese
// grupo para ordenarlas (arrastrando o con las flechas) y ocultarlas o mostrarlas. Se guarda al toque, para ese usuario y
// en el servidor (lo ve igual en cualquier computadora). Solo aparecen las secciones que su perfil permite: esconder no da
// ni saca permisos. «Volver a como viene» borra lo de ese grupo.

export interface PrefGrupo { orden: string[]; ocultos: string[] }
export type PrefMenu = Record<string, PrefGrupo>;
export interface ItemMenu { clave: string; nombre: string; el: ReactNode }

// Cada contador se monta solo si el perfil y las preferencias lo muestran. Su respuesta
// redibuja el número, sin volver a dibujar la lista o el tablero que está abierto.
const CONTADORES = {
  tareas: '/tasks?due=today&limit=0',
  entregas: '/remitos/revisar/cuantos',
  facturacion: '/facturacion/bandeja/cuantos',
};
export function ContadorMenu({ tipo }: { tipo: keyof typeof CONTADORES }) {
  const { pathname } = useLocation();
  const { meta } = useMeta();
  const [n, setN] = useState(0);
  const ultima = useRef<{ usuario: number; cambio: number; hora: number }>();
  useEffect(() => {
    // Dar prioridad a la pantalla y no acumular lecturas al recorrer varias secciones seguidas.
    const timer = window.setTimeout(() => {
      const anterior = ultima.current;
      const consulta = { usuario: meta.me.id, cambio: versionCambios(), hora: Date.now() };
      if (anterior && anterior.usuario === consulta.usuario && anterior.cambio === consulta.cambio
        && consulta.hora - anterior.hora < 30_000) return;
      ultima.current = consulta;
      leerContador(CONTADORES[tipo]).then((valor) => {
        if (ultima.current === consulta) setN(valor);
      }).catch(() => { /* conservar el último número si la base está ocupada */ });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [pathname, tipo, meta.me.id]);
  if (!n) return null;
  return tipo === 'facturacion'
    ? <span className="count badge" title={`${n} te toca${n === 1 ? '' : 'n'}`}>{n}</span>
    : <span className="count">{n}</span>;
}

// Las secciones en el orden de cada uno: las que no ordenó (nuevas), al final, como vienen.
export function ordenar<T extends { clave: string }>(items: T[], pref?: PrefGrupo): T[] {
  const orden = pref?.orden ?? [];
  const pos = (k: string) => { const i = orden.indexOf(k); return i < 0 ? Number.MAX_SAFE_INTEGER : i; };
  return items.map((it, i) => ({ it, i })).sort((a, b) => pos(a.it.clave) - pos(b.it.clave) || a.i - b.i).map(({ it }) => it);
}

// La preferencia del menú: arranca con la que vino en /meta y se cambia al toque (el servidor confirma por atrás).
export function usePrefMenu() {
  const { meta } = useMeta();
  const [pref, setPref] = useState<PrefMenu>(meta.menu ?? {});
  const [error, setError] = useState<string | null>(null);
  const guardar = async (grupo: string, p: PrefGrupo | null) => {
    const antes = pref;
    const nuevo = { ...pref };
    if (p) nuevo[grupo] = p; else delete nuevo[grupo];
    setPref(nuevo);
    setError(null);
    try {
      const r = p ? await http<{ menu: PrefMenu }>('PUT', `/menu/${grupo}`, p) : await http<{ menu: PrefMenu }>('DELETE', `/menu/${grupo}`);
      setPref(r.menu);
    } catch (e) { setPref(antes); setError((e as Error).message); }
  };
  return { pref, guardar, error };
}

// La barra achicada a solo los íconos (31/12/2026): la elige cada uno y queda guardada en el servidor, como el orden.
export function useSoloIconos() {
  const { meta } = useMeta();
  const toast = useToast();
  const [soloIconos, setSoloIconos] = useState(!!meta.menu_solo_iconos);
  const cambiar = () => {
    const nuevo = !soloIconos;
    setSoloIconos(nuevo);
    if (meta.real_user) return;   // «Ver como»: cambia acá, sin tocarle el menú a esa persona
    http('PUT', '/menu', { solo_iconos: nuevo }).catch((e: Error) => toast(`El menú cambió en esta pantalla, pero no quedó guardado: ${e.message}`, true));
  };
  return { soloIconos, cambiar };
}

// Con la barra achicada, el nombre de cada sección al lado del ícono: al pasar el mouse o al llegar con el teclado. Es uno solo
// para toda la barra y lee lo que ya dice cada link (nombre, número y Beta), así una sección nueva lo tiene sin hacer nada.
export function NombreAlPasar({ barra }: { barra: React.RefObject<HTMLElement> }) {
  const { pathname } = useLocation();
  const [de, setDe] = useState<{ nombre: string; detalle: string; x: number; y: number } | null>(null);
  useEffect(() => setDe(null), [pathname]);
  useEffect(() => {
    const el = barra.current;
    if (!el) return;
    let actual: Element | null = null;
    const irse = () => { actual = null; setDe(null); };
    const ver = (e: Event) => {
      const a = (e.target as Element).closest?.('a');
      if (!a || (e.type === 'focusin' && !a.matches(':focus-visible'))) return irse();
      actual = a;
      const suelto = [...a.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join('').trim();
      const numero = a.querySelector<HTMLElement>('.count');
      const r = a.getBoundingClientRect();
      setDe({ nombre: suelto || a.querySelector('[aria-label]')?.getAttribute('aria-label') || '', x: r.right + 12, y: r.top + r.height / 2,
        detalle: [numero && (numero.title || numero.textContent), a.querySelector('.beta')?.textContent].filter(Boolean).join(' · ') });
    };
    // Al llegar con el teclado a una sección que no se veía, la barra se corre: el cartelito la sigue.
    const seguir = () => {
      const r = actual?.getBoundingClientRect();
      if (r) setDe((v) => v && { ...v, y: r.top + r.height / 2 });
    };
    el.addEventListener('scroll', seguir);
    el.addEventListener('mouseover', ver);
    el.addEventListener('focusin', ver);
    for (const t of ['mouseleave', 'focusout', 'click']) el.addEventListener(t, irse);
    return () => {
      el.removeEventListener('mouseover', ver);
      el.removeEventListener('focusin', ver);
      el.removeEventListener('scroll', seguir);
      for (const t of ['mouseleave', 'focusout', 'click']) el.removeEventListener(t, irse);
    };
  }, [barra]);
  if (!de?.nombre) return null;
  // Para el lector de pantalla el nombre ya está en el link.
  return createPortal(<div className="menu-nombre" aria-hidden="true" style={{ left: de.x, top: de.y }}>{de.nombre}{de.detalle && <span>{de.detalle}</span>}</div>, document.body);
}

export function GrupoMenu({ clave, nombre, items, pref, onGuardar, error }: {
  clave: string; nombre: string; items: ItemMenu[]; pref?: PrefGrupo; onGuardar: (grupo: string, p: PrefGrupo | null) => void; error?: string | null;
}) {
  const [abierto, setAbierto] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  if (!items.length) return null;   // el perfil no ve nada de este grupo: ni el título
  const lista = ordenar(items, pref);
  const visibles = lista.filter((it) => !pref?.ocultos.includes(it.clave));
  return (
    <>
      <div className="nav-group nav-group-pers">
        <span>{nombre}</span>
        <button ref={btn} type="button" className={`nav-group-btn${abierto ? ' on' : ''}${pref ? ' pers' : ''}`} aria-haspopup="dialog" aria-expanded={abierto}
          title={`Ordenar, ocultar o mostrar las secciones de ${nombre}`} aria-label={`Personalizar ${nombre}`} onClick={() => setAbierto(!abierto)}>
          <Icon name="dots" size={16} />
        </button>
      </div>
      {visibles.map((it) => <Fragment key={it.clave}>{it.el}</Fragment>)}
      {!visibles.length && <div className="nav-vacio">Ocultaste todo. Tocá ⋯ para volver a mostrar.</div>}
      {abierto && <PanelGrupo ancla={btn} clave={clave} nombre={nombre} lista={lista} pref={pref} error={error} onGuardar={onGuardar} onCerrar={() => setAbierto(false)} />}
    </>
  );
}

function PanelGrupo({ ancla, clave, nombre, lista, pref, onGuardar, onCerrar, error }: {
  ancla: React.RefObject<HTMLButtonElement>; clave: string; nombre: string; lista: ItemMenu[]; pref?: PrefGrupo;
  onGuardar: (grupo: string, p: PrefGrupo | null) => void; onCerrar: () => void; error?: string | null;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const [arrastrando, setArrastrando] = useState<string | null>(null);
  const ocultos = pref?.ocultos ?? [];
  useLayoutEffect(() => {
    const r = ancla.current?.getBoundingClientRect();
    if (!r) return;
    const ancho = 280;
    // Al lado del menú; si no entra (pantalla angosta, menú desplegado), debajo del ícono.
    const left = r.right + 12 + ancho <= window.innerWidth ? r.right + 12 : Math.max(8, window.innerWidth - ancho - 8);
    const alto = panel.current?.offsetHeight ?? 320;
    setPos({ left, top: Math.max(8, Math.min(r.top - 8, window.innerHeight - alto - 8)) });
  }, [ancla, lista.length]);
  useEffect(() => {
    const fuera = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !ancla.current?.contains(t)) onCerrar();
    };
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') { onCerrar(); ancla.current?.focus(); } };
    document.addEventListener('mousedown', fuera);
    document.addEventListener('keydown', tecla);
    return () => { document.removeEventListener('mousedown', fuera); document.removeEventListener('keydown', tecla); };
  }, [ancla, onCerrar]);

  const guardar = (orden: string[], oc: string[]) => onGuardar(clave, { orden, ocultos: oc });
  const claves = lista.map((it) => it.clave);
  const mover = (k: string, a: number) => {
    const o = claves.filter((x) => x !== k);
    o.splice(Math.max(0, Math.min(o.length, a)), 0, k);
    guardar(o, ocultos);
  };
  const alternar = (k: string) => guardar(claves, ocultos.includes(k) ? ocultos.filter((x) => x !== k) : [...ocultos, k]);

  return createPortal(
    <div ref={panel} className="popover menu-pers" role="dialog" aria-label={`Secciones de ${nombre}`} style={{ position: 'fixed', top: pos.top, left: pos.left }}>
      <div className="menu-pers-tit">
        <b>{nombre}</b>
        <span className="muted">Arrastrá para ordenar. Destildá lo que no quieras ver.</span>
      </div>
      <ul className="menu-pers-lista">
        {lista.map((it, i) => {
          const visible = !ocultos.includes(it.clave);
          return (
            <li key={it.clave} className={`menu-pers-fila${arrastrando === it.clave ? ' arrastrando' : ''}${visible ? '' : ' oculta'}`}
              draggable onDragStart={(e) => { setArrastrando(it.clave); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', it.clave); }}
              onDragEnd={() => setArrastrando(null)} onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }}
              onDrop={(e) => { e.preventDefault(); const k = e.dataTransfer.getData('text/plain'); setArrastrando(null); if (k && k !== it.clave) mover(k, i); }}>
              <span className="menu-pers-asa" aria-hidden="true">⋮⋮</span>
              <label>
                <input type="checkbox" checked={visible} onChange={() => alternar(it.clave)} />
                <span>{it.nombre}</span>
              </label>
              <span className="menu-pers-flechas">
                <button type="button" className="btn ghost icon sm" disabled={i === 0} onClick={() => mover(it.clave, i - 1)} aria-label={`Subir ${it.nombre}`} title="Subir">↑</button>
                <button type="button" className="btn ghost icon sm" disabled={i === lista.length - 1} onClick={() => mover(it.clave, i + 1)} aria-label={`Bajar ${it.nombre}`} title="Bajar">↓</button>
              </span>
            </li>
          );
        })}
      </ul>
      {error && <div className="menu-pers-error">{error}</div>}
      <div className="menu-pers-pie">
        <button type="button" className="btn sm" disabled={!pref} onClick={() => onGuardar(clave, null)} title="El orden y las secciones de siempre">
          <Icon name="undo" size={14} />Volver a como viene
        </button>
      </div>
    </div>,
    document.body,
  );
}
