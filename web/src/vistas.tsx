import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { http, useMeta, useToast, Icon } from './lib';
import { opcionMenu } from './botones';
import { Select, useFloating } from './Select';

// Vistas guardadas (tabla `views`, src/worker/api.ts): las pestañas de Contactos, Empresas, Negocios y Pedidos
// (pages/ObjectIndex.tsx) y las de Producción (pages/Produccion.tsx). Cada una guarda su configuración (filtros, modo…)
// y se comparte con nadie, con un equipo o con todos.
export interface VistaGuardada<C = unknown> { id: number; name: string; shared: number; team_id: number | null; user_id: number; config: C }

// Con quién se comparte una vista: solo yo, todos, o un equipo (Corporate, Formas Shop, NOESTRES).
export const shareBody = (v: string) => (v === 'all' ? { shared: true, team_id: null } : v === 'me' ? { shared: false, team_id: null } : { shared: false, team_id: Number(v) });
export const shareOf = (v: VistaGuardada) => (v.shared ? 'all' : v.team_id ? String(v.team_id) : 'me');
export function ShareSelect({ value, onChange, compacto }: { value: string; onChange: (v: string) => void; compacto?: boolean }) {
  const { meta } = useMeta();
  const opciones = <>
    <option value="me">{compacto ? 'La ve: solo yo' : 'Solo yo'}</option>
    <option value="all">{compacto ? 'La ve: todo el equipo' : 'Todo el equipo'}</option>
    {meta.teams.map((t) => <option key={t.id} value={t.id}>{compacto ? 'La ve: equipo ' : 'Equipo '}{t.name}</option>)}
  </>;
  if (compacto) return <Select className="input sm" style={{ width: 190 }} value={value} onChange={(e) => onChange(e.target.value)} aria-label="Quién la ve">{opciones}</Select>;
  return (
    <label className="field">Quién la ve
      <Select className="input" value={value} onChange={(e) => onChange(e.target.value)}>{opciones}</Select>
    </label>
  );
}

// Menú de la vista abierta (como ⚙ «Ver configuración» de HubSpot): renombrar y compartir (en la barra de abajo), copiar el link,
// abrirla por defecto (la pasa primera) y borrarla. Cambiar o borrar una vista ajena solo puede un administrador.
export function ViewMenu({ type, view, onDeleted, onRenombrar, onMover, puedeIzq, puedeDer, primera, onPrimera }: {
  type: string; view: VistaGuardada; onDeleted: () => void; onRenombrar: () => void; onMover?: (d: -1 | 1) => void; puedeIzq?: boolean; puedeDer?: boolean;
  primera: boolean; onPrimera: () => void;
}) {
  const { meta } = useMeta();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  // El menú flota por encima de la fila de pestañas (si no, la fila lo recorta y parece que el botón no hace nada).
  const { style: popStyle } = useFloating(btn, pop, open, () => setOpen(false), 300);
  const mine = view.user_id === meta.me.id || meta.me.role === 'admin';
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);
  return (
    <div className="view-menu" ref={ref}>
      <button ref={btn} className={`view-menu-btn${open ? ' on' : ''}`} aria-label={`Opciones de la vista ${view.name}`} aria-haspopup="menu" aria-expanded={open}
        title="Opciones de la vista: renombrar, compartir, abrir por defecto, borrar" onClick={() => setOpen(!open)}><Icon name="down" size={14} /></button>
      {open && (
        <div ref={pop} className="popover" role="menu" style={{ ...popStyle, minWidth: 220, maxWidth: 320 }}>
          {mine && <div className="opt" {...opcionMenu(() => { onRenombrar(); setOpen(false); })}>Renombrar o compartir…</div>}
          <div className="opt" {...opcionMenu(() => { setOpen(false); (navigator.clipboard?.writeText(window.location.href) ?? Promise.reject()).then(() => toast('Link copiado'), () => toast('El navegador no dejó copiar: copiá el link de la barra de direcciones.', true)); })}>Copiar link</div>
          <div className="opt" title="Se abre la primera pestaña al entrar" {...opcionMenu(() => { if (!primera) onPrimera(); setOpen(false); })}>{primera ? '✓ Se abre por defecto' : 'Abrir por defecto (pasarla primera)'}</div>
          {onMover && puedeIzq && <div className="opt" {...opcionMenu(() => { onMover(-1); setOpen(false); })}>Mover a la izquierda</div>}
          {onMover && puedeDer && <div className="opt" {...opcionMenu(() => { onMover(1); setOpen(false); })}>Mover a la derecha</div>}
          {mine && <div className="opt danger-text" {...opcionMenu(async () => {
            setOpen(false);
            if (!confirm(`¿Borrar la vista «${view.name}»? A quienes la ven compartida también les desaparece.`)) return;
            try { await http('DELETE', `/views/${type}/${view.id}`); toast('Vista borrada'); onDeleted(); } catch (e) { toast((e as Error).message, true); }
          })}>Borrar vista</div>}
        </div>
      )}
    </div>
  );
}

// ---------- Nombrar una vista en la pestaña misma ----------
// «+ Agregar vista», duplicar, guardar lo que ves como vista nueva y «Renombrar o compartir…» abren el nombre ahí mismo,
// en la fila de pestañas (como HubSpot o una planilla): aparece la pestaña «Nueva vista» con el nombre elegido para
// escribir encima. Enter la guarda, Esc la descarta; al hacer clic afuera se guarda si se escribió algo y si no se descarta.
// Antes esto pasaba en la barra de abajo y parecía que «Agregar vista» no hacía nada (pedido de Rodrigo del 19/11/2026).
export type CrearVista = '' | 'nueva' | 'duplicar' | 'renombrar';
export function PestanaNombre<C>({ tipo, crear, abierta, actual, onCerrar, onCreada, onRenombrada, ayuda }: {
  tipo: string; crear: Exclude<CrearVista, ''>; abierta?: VistaGuardada; actual: C; onCerrar: () => void;
  onCreada: (id: number) => void; onRenombrada: () => void; ayuda?: string;
}) {
  const toast = useToast();
  const base = crear !== 'nueva' ? abierta : undefined;
  const [inicial] = useState(() => ({
    nombre: !base ? 'Nueva vista' : crear === 'duplicar' ? `${base.name} (copia)` : base.name,
    share: base ? shareOf(base) : 'me',
  }));
  const [nombre, setNombre] = useState(inicial.nombre);
  const [share, setShare] = useState(inicial.share);
  const [yendo, setYendo] = useState(false);
  const ref = useRef<HTMLFormElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const tocado = nombre !== inicial.nombre || share !== inicial.share;
  // El nombre queda elegido, listo para escribir encima, y la pestaña a la vista aunque la fila esté desplazada.
  useEffect(() => { input.current?.select(); ref.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, []);
  // Al pasar a otra pestaña se descarta lo que se estaba nombrando de la anterior (renombrar o duplicar).
  const desde = useRef(abierta?.id);
  useEffect(() => { if (crear !== 'nueva' && abierta?.id !== desde.current) onCerrar(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [abierta?.id]);
  const guardar = async () => {
    const n = nombre.trim();
    if (!n || yendo) return;
    setYendo(true);
    try {
      if (crear === 'renombrar' && abierta) {
        if (tocado) {
          await http('PATCH', `/views/${tipo}/${abierta.id}`, { name: n, ...shareBody(share) });
          toast('Vista actualizada');
          onRenombrada();
        }
        onCerrar();
        return;
      }
      const v = await http<{ id: number }>('POST', `/views/${tipo}`, { name: n, ...shareBody(share), config: actual });
      toast(crear === 'duplicar' ? `Vista duplicada como «${n}»` : `Vista «${n}» guardada`);
      onCerrar();
      onCreada(v.id);
    } catch (e) { toast((e as Error).message, true); setYendo(false); }
  };
  // Clic afuera: se guarda si se escribió algo; si no, se descarta (no se crea una «Nueva vista» por tocar otra cosa).
  const alSalir = useRef(() => {});
  alSalir.current = () => { if (yendo) return; if (tocado && nombre.trim()) guardar(); else onCerrar(); };
  useEffect(() => {
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) alSalir.current(); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  const verbo = crear === 'duplicar' ? 'Duplicar' : crear === 'renombrar' ? 'Guardar' : 'Crear vista';
  return (
    <form ref={ref} className="tab-wrap on tab-nombre" onSubmit={(e) => { e.preventDefault(); guardar(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); onCerrar(); } }}>
      <span className="tab on">
        <input ref={input} className="tab-nombre-input" value={nombre} onChange={(e) => setNombre(e.target.value)} disabled={yendo}
          aria-label={crear === 'renombrar' ? 'Nuevo nombre de la vista' : 'Nombre de la vista'} maxLength={80}
          style={{ width: `${Math.min(Math.max(nombre.length, 10), 40) + 1}ch` }}
          title={ayuda ?? `Guarda filtros, propietario, columnas, orden, búsqueda y si se ve en tabla o tablero${tipo === 'deal' ? ', con el pipeline' : ''}. Enter para ${verbo.toLowerCase()}, Esc para cancelar.`} />
      </span>
      <ShareSelect value={share} onChange={setShare} compacto />
      <button type="submit" className="view-menu-btn" disabled={!nombre.trim() || yendo} aria-label={verbo} title={`${verbo} (Enter)`}><Icon name="check" size={14} /></button>
      <button type="button" className="view-menu-btn" onClick={onCerrar} aria-label="Cancelar" title="Cancelar (Esc)"><Icon name="x" size={14} /></button>
    </form>
  );
}

// ---------- «Todos» y «Míos» como los guardó cada uno ----------
// «Guardar» parado en «Todos» o «Míos» guarda lo que se ve (filtros, búsqueda, columnas, orden, tabla o tablero) como la
// forma en que esa pestaña se abre para quien guarda (pedido de Rodrigo del 10/12/2026). No crea una vista nueva ni se
// comparte. Viene en /meta (vistas_defecto); lo recién guardado vale enseguida, hasta recargar la página.
const defectoNuevo = new Map<string, unknown | null>();
export interface DefectosFijas<C> { leer: (k: string) => C | undefined; guardar: (k: string, config: C) => Promise<void>; borrar: (k: string) => Promise<void> }
export function useDefectoFijas<C>(tipo: string): DefectosFijas<C> {
  const { meta } = useMeta();
  const [, setTick] = useState(0);
  const leer = (k: string): C | undefined => {
    const clave = `${tipo}.${k}`;
    if (defectoNuevo.has(clave)) return (defectoNuevo.get(clave) ?? undefined) as C | undefined;
    return (meta.vistas_defecto?.[tipo] as Record<string, unknown> | undefined)?.[k] as C | undefined;
  };
  const guardar = async (k: string, config: C) => {
    await http('PUT', `/views/${tipo}/defecto/${k}`, { config });
    defectoNuevo.set(`${tipo}.${k}`, config);
    setTick((x) => x + 1);
  };
  const borrar = async (k: string) => {
    await http('DELETE', `/views/${tipo}/defecto/${k}`);
    defectoNuevo.set(`${tipo}.${k}`, null);
    setTick((x) => x + 1);
  };
  return { leer, guardar, borrar };
}
export const nombreFija = (k: string) => (k === 'all' ? 'Todos' : 'Míos');

// Menú de «Todos» y «Míos»: copiar el link, abrirla al entrar y, si se guardó cómo verla, volver a como viene.
export function MenuFija({ k, guardada, primera, onPrimera, onMover, puedeIzq, puedeDer, onRestablecer }: {
  k: string; guardada: boolean; primera: boolean; onPrimera: () => void; onMover?: (d: -1 | 1) => void; puedeIzq?: boolean; puedeDer?: boolean;
  onRestablecer: () => void;
}) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const { style: popStyle } = useFloating(btn, pop, open, () => setOpen(false), 300);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);
  return (
    <div className="view-menu" ref={ref}>
      <button ref={btn} className={`view-menu-btn${open ? ' on' : ''}`} aria-label={`Opciones de ${nombreFija(k)}`} aria-haspopup="menu" aria-expanded={open}
        title={`Opciones de «${nombreFija(k)}»`} onClick={() => setOpen(!open)}><Icon name="down" size={14} /></button>
      {open && (
        <div ref={pop} className="popover" role="menu" style={{ ...popStyle, minWidth: 220, maxWidth: 320 }}>
          <div className="opt muted small" style={{ cursor: 'default' }}>{guardada ? `Se abre como la guardaste (solo vos la ves así).` : 'Se abre como viene, sin filtros. «Guardar» la deja como la estás viendo.'}</div>
          <div className="opt" {...opcionMenu(() => { setOpen(false); (navigator.clipboard?.writeText(window.location.href) ?? Promise.reject()).then(() => toast('Link copiado'), () => toast('El navegador no dejó copiar: copiá el link de la barra de direcciones.', true)); })}>Copiar link</div>
          <div className="opt" title="Se abre la primera pestaña al entrar" {...opcionMenu(() => { if (!primera) onPrimera(); setOpen(false); })}>{primera ? '✓ Se abre por defecto' : 'Abrir por defecto (pasarla primera)'}</div>
          {onMover && puedeIzq && <div className="opt" {...opcionMenu(() => { onMover(-1); setOpen(false); })}>Mover a la izquierda</div>}
          {onMover && puedeDer && <div className="opt" {...opcionMenu(() => { onMover(1); setOpen(false); })}>Mover a la derecha</div>}
          {guardada && <div className="opt" {...opcionMenu(() => { setOpen(false); onRestablecer(); })}>Volver a como viene (sin filtros)</div>}
        </div>
      )}
    </div>
  );
}

// ---------- La barra de abajo de las vistas (como la de HubSpot) ----------
// Siempre a la vista al pie de la pantalla: cuántos hay, el paginado de la tabla, actualizar, exportar (a quien puede),
// descartar los cambios, guardar y guardar como vista nueva (pedido de Rodrigo del 17/11/2026).
// Rehecha el 10/12/2026 (pedido de Rodrigo): «Guardar» guarda la pestaña en la que estás parado, exactamente como la ves
// (filtros, búsqueda, columnas…). En una vista guardada, la vista; en «Todos» o «Míos», cómo se abre esa pestaña para
// vos. Solo se marca cuando hay cambios sin guardar, y al guardar avisa «Guardado». Crear una vista nueva va aparte, con
// «Guardar como vista nueva» (pide el nombre en la fila de pestañas, PestanaNombre). Se dibuja en el hueco que App deja al
// pie (#barra-vista).
export function BarraVista({ total, resumen, centro, nombre, cambiada, puedeGuardar, motivoNoPuede, onDescartar, onGuardar, crear, setCrear, onRecargar, onExportar }: {
  total?: ReactNode; resumen?: ReactNode; centro?: ReactNode;
  nombre: string;                 // la pestaña en la que se está parado («Todos», «Míos» o el nombre de la vista)
  cambiada: boolean;              // lo que se ve no es lo guardado
  puedeGuardar: boolean; motivoNoPuede?: string;
  onDescartar: () => void; onGuardar: () => Promise<void>;
  crear: CrearVista; setCrear: (c: CrearVista) => void; onRecargar?: () => void; onExportar?: () => void;
}) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => { setSlot(document.getElementById('barra-vista')); }, []);
  const toast = useToast();
  const [estado, setEstado] = useState<'' | 'guardando' | 'guardado'>('');
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  // Al volver a cambiar algo, el «Guardado» se va.
  useEffect(() => { if (cambiada && estado === 'guardado') setEstado(''); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [cambiada]);
  const guardar = async () => {
    if (!cambiada || !puedeGuardar || estado === 'guardando') return;
    setEstado('guardando');
    try {
      await onGuardar();
      setEstado('guardado');
      toast(`Guardado: «${nombre}» quedó como la ves`);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setEstado((e) => (e === 'guardado' ? '' : e)), 4000);
    } catch (e) { setEstado(''); toast((e as Error).message, true); }
  };
  const marcado = cambiada && puedeGuardar;
  const nombrando = crear && crear !== 'renombrar';
  const textoEstado = nombrando ? 'Poné el nombre de la vista nueva en la pestaña de arriba y tocá ✓ (o Enter)'
    : estado === 'guardado' && !cambiada ? <><Icon name="check" size={14} /> Guardado: <b>{nombre}</b> quedó como la ves</>
    : cambiada && !puedeGuardar ? <>Cambios sin guardar. {motivoNoPuede}</>
    : cambiada ? <>Cambios sin guardar en <b>{nombre}</b></> : '';
  const barra = (
    <div className={`barra-vista${marcado ? ' con-cambios' : ''}${estado === 'guardado' && !cambiada ? ' guardada' : ''}`} role="region" aria-label="Vista: guardar y exportar">
      {total != null && <span className="bv-total">{total}</span>}
      {/* El resto del resumen (activos, montos), al lado del total: toda la info en un solo lugar, no repetida arriba
          (pedido de Rodrigo del 10/12/2026). */}
      {resumen && <span className="bv-resumen">{resumen}</span>}
      {centro && <div className="bv-centro">{centro}</div>}
      <span className="bv-estado" aria-live="polite">{textoEstado}</span>
      <div className="bv-acciones">
        {onRecargar && <button type="button" className="btn sm icon" title="Actualizar" aria-label="Actualizar" onClick={onRecargar}><Icon name="refresh" size={15} /></button>}
        {onExportar && <button type="button" className="btn sm" onClick={onExportar} title="Descarga lo que ves (con estos filtros y columnas) en un CSV"><Icon name="download" size={15} />Exportar</button>}
        <button type="button" className="btn sm" onClick={() => setCrear('nueva')} disabled={!!nombrando}
          title={`Crea una vista nueva con lo que ves ahora (filtros, búsqueda, columnas…), con el nombre que elijas, y te lleva a ella. «${nombre}» queda como estaba guardada.`}>
          <Icon name="plus" size={15} />Guardar como nueva</button>
        <div className="btn-group bv-grupo" role="group" aria-label={`Guardar «${nombre}»`}>
          <button type="button" className="btn sm icon" disabled={!cambiada} onClick={onDescartar}
            title={cambiada ? `Descartar los cambios (vuelve a como estaba guardada «${nombre}»)` : 'No hay cambios para descartar'} aria-label="Descartar los cambios"><Icon name="undo" size={15} /></button>
          <button type="button" className={`btn sm${marcado ? ' primary' : ''}${estado === 'guardado' && !cambiada ? ' bv-ok' : ''}`} onClick={guardar}
            disabled={!marcado || estado === 'guardando'} aria-label={`Guardar «${nombre}»`}
            title={!cambiada ? `«${nombre}» está guardada como la ves` : !puedeGuardar ? motivoNoPuede : `Guardar «${nombre}» exactamente como la ves`}>
            {estado === 'guardando' ? 'Guardando…' : estado === 'guardado' && !cambiada ? <><Icon name="check" size={14} />Guardado</> : 'Guardar'}</button>
        </div>
      </div>
    </div>
  );
  return slot ? createPortal(barra, slot) : null;
}

// La misma barra de abajo para una pantalla sin vistas guardadas (Cronograma): cuántos hay a la izquierda y actualizar a la
// derecha, sin guardar ni duplicar.
export function BarraPie({ total, onRecargar }: { total: ReactNode; onRecargar?: () => void }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => { setSlot(document.getElementById('barra-vista')); }, []);
  const barra = (
    <div className="barra-vista" role="region" aria-label="Totales">
      <span className="bv-total">{total}</span>
      <span className="bv-estado" />
      {onRecargar && <div className="bv-acciones"><button type="button" className="btn sm icon" title="Actualizar" aria-label="Actualizar" onClick={onRecargar}><Icon name="refresh" size={15} /></button></div>}
    </div>
  );
  return slot ? createPortal(barra, slot) : null;
}

// ---------- Pestañas de vistas (Producción; la lista de Pedidos y los demás objetos tienen las suyas en ObjectIndex) ----------

// Pestañas: «all» (Todos), «mine» (Míos) y el id de cada vista guardada, en el orden de cada uno (se arrastran; la
// primera es la que se abre al entrar). El orden recién cambiado vale hasta recargar la página (que lo trae en /meta).
const FIJAS = ['all', 'mine'];
export const esFija = (k: string) => FIJAS.includes(k);
const ordenNuevo = new Map<string, string[]>();
export function ordenDePestanas(guardado: string[] | null, vistas: VistaGuardada[] | undefined) {
  const existe = (k: string) => esFija(k) || !vistas || vistas.some((v) => String(v.id) === k);
  const o = (guardado ?? []).filter((k, i, a) => existe(k) && a.indexOf(k) === i);
  for (const k of FIJAS) if (!o.includes(k)) o.push(k);
  for (const v of vistas ?? []) if (!o.includes(String(v.id))) o.push(String(v.id));
  return o;
}
// El orden de las pestañas de un tipo, como lo dejó cada uno.
export function useOrdenPestanas(tipo: string, vistas: VistaGuardada[] | undefined) {
  const { meta } = useMeta();
  const toast = useToast();
  const [guardado, setGuardado] = useState<string[] | null>(() => ordenNuevo.get(tipo)
    ?? ((meta.orden_vistas as Record<string, Array<number | string>> | undefined)?.[tipo]?.map(String) ?? null));
  const pestanas = ordenDePestanas(guardado, vistas);
  const guardar = async (ids: string[]) => {
    const antes = guardado;
    setGuardado(ids);
    ordenNuevo.set(tipo, ids);
    try { await http('PUT', `/views/${tipo}/orden`, { ids: ids.map((k) => (esFija(k) ? k : Number(k))) }); }
    catch (e) { toast((e as Error).message, true); setGuardado(antes); if (antes) ordenNuevo.set(tipo, antes); else ordenNuevo.delete(tipo); }
  };
  return { pestanas, guardar };
}

const AYUDA_ORDEN = 'Arrastrala para cambiar el orden: la primera es la que se abre al entrar.';

// La fila de pestañas, «+ Agregar vista» y la barra de abajo (BarraVista), igual que en Pedidos. Quien la usa dice qué hay
// ahora (`actual`), cómo comparar dos configuraciones, cómo se ven «Todos» y «Míos» sin nada guardado (`limpiaFija`) y
// cómo los guardó cada uno (`defectos`, useDefectoFijas). Elegir una pestaña la abre como está guardada.
export function PestanasVistas<C>({ tipo, vistas, pestanas, guardarOrden, activa, onElegir, recargar, actual, igual, limpiaFija, defectos, ayudaGuardar, total, onActualizar }: {
  tipo: string; vistas: Array<VistaGuardada<C>> | undefined; pestanas: string[]; guardarOrden: (ids: string[]) => void;
  activa: string; onElegir: (key: string) => void; recargar: () => void;
  actual: C; igual: (a: C, b: C) => boolean; limpiaFija: (k: string) => C; defectos: DefectosFijas<C>; ayudaGuardar?: string;
  total?: ReactNode; onActualizar?: () => void;
}) {
  const { meta } = useMeta();
  const toast = useToast();
  const [crear, setCrear] = useState<CrearVista>('');
  const [recien, setRecien] = useState<Record<number, C>>({});
  const [arrastrando, setArrastrando] = useState<string | null>(null);
  const [marca, setMarca] = useState<{ k: string; lado: 'antes' | 'despues' } | null>(null);
  const vistaDe = (k: string) => vistas?.find((v) => String(v.id) === k);
  const visibles = pestanas.filter((k) => esFija(k) || vistaDe(k));
  const abierta = vistaDe(activa);
  const fija = esFija(activa);
  // Contra qué se compara lo que se ve: la vista como está guardada o «Todos»/«Míos» como los guardó cada uno (o como vienen).
  const referencia = abierta ? recien[abierta.id] ?? abierta.config : fija ? defectos.leer(activa) ?? limpiaFija(activa) : undefined;
  const cambiada = referencia !== undefined && !igual(actual, referencia);
  const puedeGuardar = fija || (!!abierta && (abierta.user_id === meta.me.id || meta.me.role === 'admin'));
  const soltar = (k: string, destino: string, lado: 'antes' | 'despues') => {
    if (k === destino) return;
    const ids = pestanas.filter((x) => x !== k);
    ids.splice(ids.indexOf(destino) + (lado === 'despues' ? 1 : 0), 0, k);
    guardarOrden(ids);
  };
  const mover = (k: string, d: -1 | 1) => { const i = visibles.indexOf(k); const otra = visibles[i + d]; if (otra) soltar(k, otra, d < 0 ? 'antes' : 'despues'); };
  const arrastre = (k: string) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => { setArrastrando(k); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', k); },
    onDragEnd: () => { setArrastrando(null); setMarca(null); },
    onDragOver: (e: React.DragEvent<HTMLElement>) => {
      if (arrastrando == null || arrastrando === k) return;
      e.preventDefault();
      const r = e.currentTarget.getBoundingClientRect();
      const lado = e.clientX < r.left + r.width / 2 ? 'antes' : 'despues';
      if (marca?.k !== k || marca.lado !== lado) setMarca({ k, lado });
    },
    onDragLeave: (e: React.DragEvent<HTMLElement>) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setMarca((m) => (m?.k === k ? null : m)); },
    onDrop: (e: React.DragEvent) => { e.preventDefault(); if (arrastrando != null && marca) soltar(arrastrando, k, marca.lado); setArrastrando(null); setMarca(null); },
  });
  const clase = (k: string) => `tab-wrap${activa === k ? ' on' : ''}${arrastrando === k ? ' arrastrando' : ''}${marca?.k === k ? ` marca-${marca.lado}` : ''}`;
  // Guardar la pestaña en la que se está parado, como se ve (los errores los muestra la barra).
  const guardar = async () => {
    if (fija) { await defectos.guardar(activa, actual); return; }
    if (!abierta) return;
    await http('PATCH', `/views/${tipo}/${abierta.id}`, { config: actual });
    setRecien((m) => ({ ...m, [abierta.id]: actual }));
    recargar();
  };
  const restablecer = async (k: string) => {
    try { await defectos.borrar(k); toast(`«${nombreFija(k)}» vuelve a abrirse como viene`); onElegir(k); } catch (e) { toast((e as Error).message, true); }
  };
  const nombrar = { tipo, abierta, actual, ayuda: ayudaGuardar, onCerrar: () => setCrear(''), onCreada: (id: number) => { recargar(); onElegir(String(id)); }, onRenombrada: recargar };
  return (
    <>
      <div className="tabs">
        {visibles.map((k, i) => {
          const v = vistaDe(k);
          if (v && activa === k && crear === 'renombrar') return <PestanaNombre key={k} {...nombrar} crear="renombrar" />;
          return (
            <div key={k} className={clase(k)} {...arrastre(k)}>
              <button className={`tab ${activa === k ? 'on' : ''}`} onClick={() => onElegir(k)}
                title={v ? `${v.shared ? 'Compartida con todos' : v.team_id ? `Compartida con ${meta.teams.find((t) => t.id === v.team_id)?.name ?? 'un equipo'}` : 'Solo vos'}. ${AYUDA_ORDEN}` : AYUDA_ORDEN}>
                {v ? v.name : k === 'all' ? 'Todos' : 'Míos'}
              </button>
              {v && activa === k && <ViewMenu type={tipo} view={v} onRenombrar={() => setCrear('renombrar')}
                onDeleted={() => { recargar(); onElegir(visibles.find((x) => x !== k) ?? 'all'); }}
                onMover={(d) => mover(k, d)} puedeIzq={i > 0} puedeDer={i < visibles.length - 1}
                primera={i === 0} onPrimera={() => { guardarOrden([k, ...pestanas.filter((x) => x !== k)]); toast(`«${v.name}» quedó primera: se abre al entrar`); }} />}
              {!v && activa === k && <MenuFija k={k} guardada={defectos.leer(k) !== undefined} onRestablecer={() => restablecer(k)}
                onMover={(d) => mover(k, d)} puedeIzq={i > 0} puedeDer={i < visibles.length - 1}
                primera={i === 0} onPrimera={() => { guardarOrden([k, ...pestanas.filter((x) => x !== k)]); toast(`«${nombreFija(k)}» quedó primera: se abre al entrar`); }} />}
            </div>
          );
        })}
        {crear === 'nueva' || crear === 'duplicar' ? <PestanaNombre key={crear} {...nombrar} crear={crear} />
          : <button className="tab add" onClick={() => setCrear('nueva')}>+ Agregar vista</button>}
      </div>
      <BarraVista total={total} nombre={abierta ? abierta.name : nombreFija(activa)} cambiada={cambiada} puedeGuardar={puedeGuardar}
        motivoNoPuede={abierta ? `«${abierta.name}» es de ${meta.users.find((u) => u.id === abierta.user_id)?.name ?? 'otra persona'}: solo quien la creó (o un administrador) la cambia. Guardala como vista nueva.` : undefined}
        onDescartar={() => onElegir(activa)} onGuardar={guardar} crear={crear} setCrear={setCrear} onRecargar={onActualizar} />
    </>
  );
}
