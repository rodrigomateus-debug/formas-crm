import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { createPortal } from 'react-dom';
import { http, Icon, useMeta } from './lib';

// Menú lateral a gusto de cada uno (pedido de Rodrigo del 15/12/2026; servidor: src/worker/menu.ts).
// Al lado del nombre de cada grupo (CRM, Operaciones, Recursos, Reportes) hay un ícono: abre la lista de las secciones de ese
// grupo para ordenarlas (arrastrando o con las flechas) y ocultarlas o mostrarlas. Se guarda al toque, para ese usuario y
// en el servidor (lo ve igual en cualquier computadora). Solo aparecen las secciones que su perfil permite: esconder no da
// ni saca permisos. «Volver a como viene» borra lo de ese grupo.

export interface PrefGrupo { orden: string[]; ocultos: string[] }
export type PrefMenu = Record<string, PrefGrupo>;
export interface ItemMenu { clave: string; nombre: string; el: ReactNode }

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

export function GrupoMenu({ clave, nombre, items, pref, onGuardar, error }: {
  clave: string; nombre: string; items: ItemMenu[]; pref?: PrefGrupo; onGuardar: (grupo: string, p: PrefGrupo | null) => void; error?: string | null;
}) {
  const [abierto, setAbierto] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const { meta } = useMeta();
  const { pathname, key } = useLocation();
  const memoria = `crm.menu.${meta.me.id}.${clave}`;
  const [plegado, plegar] = useState(() => {
    try { return localStorage.getItem(memoria) === '1'; } catch { return false; }
  });
  // Solo se cuentan aperturas de secciones permitidas, sin guardar rutas de fichas ni búsquedas.
  const seccion = pathname.slice(1).split('/')[0];
  const activa = items.find((it) => it.clave === seccion)?.clave;
  const ultima = useRef('');
  useEffect(() => {
    if (!activa || ultima.current === key) return;
    ultima.current = key;
    plegar(false);
    if (pathname !== '/' + activa) return;
    const contador = `${memoria}.uso.${activa}`;
    try { localStorage.setItem(contador, String(1 + Number(localStorage.getItem(contador)))); } catch { /* sin memoria */ }
  }, [activa, pathname, key, memoria]);
  const usos = (it: ItemMenu) => {
    try { return Number(localStorage.getItem(`${memoria}.uso.${it.clave}`)); } catch { return 0; }
  };
  if (!items.length) return null;   // el perfil no ve nada de este grupo: ni el título
  const lista = ordenar(items, pref);
  const visibles = lista.filter((it) => !pref?.ocultos.includes(it.clave));
  return (
    <>
      <div className="nav-group nav-group-pers">
        <button type="button" className="nav-plegar" aria-expanded={!plegado} onClick={() => {
          plegar(!plegado);
          try { localStorage.setItem(memoria, plegado ? '0' : '1'); } catch { /* sin memoria */ }
        }}>{nombre}<Icon name="chevron" size={13} /></button>
        <button ref={btn} type="button" className={`nav-group-btn${abierto ? ' on' : ''}${pref ? ' pers' : ''}`} aria-haspopup="dialog" aria-expanded={abierto}
          title={`Ordenar, ocultar o mostrar las secciones de ${nombre}`} aria-label={`Personalizar ${nombre}`} onClick={() => setAbierto(!abierto)}>
          <Icon name="dots" size={16} />
        </button>
      </div>
      {!plegado && visibles.map((it) => <Fragment key={it.clave}>{it.el}</Fragment>)}
      {!plegado && !visibles.length && <div className="nav-vacio">Ocultaste todo. Tocá ⋯ para volver a mostrar.</div>}
      {abierto && <PanelGrupo usos={usos} ancla={btn} clave={clave} nombre={nombre} lista={lista} pref={pref} error={error} onGuardar={onGuardar} onCerrar={() => setAbierto(false)} />}
    </>
  );
}

function PanelGrupo({ usos, ancla, clave, nombre, lista, pref, onGuardar, onCerrar, error }: {
  usos: (it: ItemMenu) => number; ancla: React.RefObject<HTMLButtonElement>; clave: string; nombre: string; lista: ItemMenu[]; pref?: PrefGrupo;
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
        {lista.length > 1 && <button type="button" className="btn sm" disabled={!lista.some(usos)}
          title="Ordenar según las visitas desde este navegador"
          onClick={() => guardar([...lista].sort((a, b) => usos(b) - usos(a)).map((it) => it.clave), ocultos)}>Más usadas primero</button>}
        <button type="button" className="btn sm" disabled={!pref} onClick={() => onGuardar(clave, null)} title="El orden y las secciones de siempre">
          <Icon name="undo" size={14} />Volver a como viene
        </button>
      </div>
    </div>,
    document.body,
  );
}
