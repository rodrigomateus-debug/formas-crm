import { useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent as Puntero, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Avatar, UserAvatar, userOption } from '../components';
import { Icon, useMeta, useToast } from '../lib';
import { Select } from '../Select';
import { acomodar, ALTO, ANCHO, debajo, hijas, lineaDepende, lineaFlecha, lugarTexto, medida, puedeDepender, raices, type Lugar, type Lugares } from '../../../src/eosDiagrama';
import { AREAS, enMeta } from '../../../src/eosReglas';
import { usePersonas, verValor, type Eos, type Fijo, type Flecha, type Funcion } from './datos';
import { ICONO } from './iconos';
import { Panel } from './partes';

// Responsables (docs/EOS.md): primero la función y después la persona. Se arma arrastrando: una función se mueve, o se suelta sobre
// otra para que dependa de ella; desde los puntitos sale una flecha hacia otra con la que trabaja, y las personas se sueltan sobre
// su función. Todo lo que se hace con el mouse también está en el panel, para el teclado y el celular, que lo ve como lista.
//
// Cada cambio es un solo pedido (`PUT …/responsables`), que entra entero o no entra. Se dibuja en el momento y «Deshacer» manda el
// pedido contrario. Dónde va cada función y por dónde pasan las líneas lo dice src/eosDiagrama.ts.

type Dibujo = Pick<Fijo, 'funciones' | 'flechas'>;
type CambioFuncion = Partial<Omit<Funcion, 'se_fue'>> & { archivada?: boolean };
interface Cambio { funciones?: CambioFuncion[]; flechas?: Array<{ de_id: number; a_id: number; texto?: string | null }>; sacar_flechas?: number[] }
type Elegido = { f: number } | { de: number; a: number } | null;
interface Vista { z: number; x: number; y: number }

// Lo mismo que hace el servidor, para no esperarlo.
function aplicar({ funciones, flechas }: Dibujo, d: Cambio): Dibujo {
  let fs = funciones.map((f) => ({ ...f })), ls = flechas.filter((l) => !d.sacar_flechas?.includes(l.id));
  const suelta = (id: number) => { for (const f of fs) if (f.id === id || debajo(fs, id).includes(f.id)) { f.x = null; f.y = null; } };
  for (const { id, archivada, ...c } of d.funciones ?? []) {
    const f = fs.find((x) => x.id === id);
    if (!f) continue;
    if (archivada) { for (const h of hijas(fs, f.id)) { suelta(h.id); h.padre_id = f.padre_id; } fs = fs.filter((x) => x !== f); ls = ls.filter((l) => l.de_id !== f.id && l.a_id !== f.id); continue; }
    if (c.padre_id !== undefined && c.padre_id !== f.padre_id) { suelta(f.id); f.padre_id = c.padre_id; }
    Object.assign(f, c, 'user_id' in c ? { se_fue: false } : {});
  }
  for (const l of d.flechas ?? []) {
    const ya = ls.findIndex((x) => x.de_id === l.de_id && x.a_id === l.a_id), nueva: Flecha = { id: ya < 0 ? -1 - ls.length : ls[ya].id, de_id: l.de_id, a_id: l.a_id, texto: l.texto || null };
    ls = ya < 0 ? [...ls, nueva] : ls.map((x, i) => (i === ya ? nueva : x));
  }
  return { funciones: fs, flechas: ls };
}
const entre = (z: number, a: number, b: number) => Math.max(a, Math.min(b, z));
// Todo a la vista, sin agrandarlo de más.
function cabe(p: Lugares, ls: Flecha[], [w, h]: [number, number]): Vista {
  const m = medida(p), lejos = ls.some((l) => Math.abs((p.get(l.de_id)?.[0] ?? 0) - (p.get(l.a_id)?.[0] ?? 0)) >= ANCHO * 2), z = entre(Math.min((w - 56) / m.w, (h - 56) / (m.h + (lejos ? 34 : 0))), 0.4, 1.15);
  return { z, x: (w - m.w * z) / 2 - m.x * z, y: Math.max(14, (h - 30 - m.h * z) / 2) - m.y * z };
}

export function useQuien() {
  const { nombre } = usePersonas();
  return (f: Pick<Funcion, 'user_id' | 'persona'>) => (f.user_id ? nombre(f.user_id) : f.persona);
}
const sinCubrir = (f: Funcion) => f.se_fue || (!f.user_id && !f.persona);
const Cara = ({ f }: { f: Funcion }) => (f.user_id ? <UserAvatar id={f.user_id} size="xs" /> : f.persona ? <Avatar name={f.persona} size="xs" /> : null);

// Un campo que se guarda al salir o con Enter, no con cada letra.
function Campo({ label, valor, largo, renglones, foco, obligatorio, placeholder, onGuardar }: { label: string; valor: string; largo: number; renglones?: number; foco?: boolean; obligatorio?: boolean; placeholder?: string; onGuardar: (v: string) => void }) {
  const [v, setV] = useState(valor), ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  useEffect(() => setV(valor), [valor]);
  useEffect(() => { if (foco) { ref.current?.focus(); ref.current?.select(); } }, [foco]);
  const listo = () => { const x = v.trim(); if (obligatorio && !x) return setV(valor); if (x !== valor.trim()) onGuardar(x); };
  const comun = { ref, className: 'input', value: v, placeholder, onBlur: listo, onChange: (e: { target: { value: string } }) => setV(e.target.value) };
  return <label className="field">{label}{renglones ? <textarea {...comun} rows={renglones} /> : <input {...comun} maxLength={largo} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); listo(); } }} />}</label>;
}

export function Responsables({ t, inicial }: { t: Eos; inicial: number | null }) {
  const { pila, nombre, de } = usePersonas(), quien = useQuien(), toast = useToast();
  const [antes, setAntes] = useState<Dibujo | null>(null), enVuelo = useRef(0), { funciones: fs, flechas: ls } = antes ?? t.fijo;
  useEffect(() => { if (!enVuelo.current) setAntes(null); }, [t.fijo]);
  const [edita, setEdita] = useState(t.fijo.funciones.length < 2), [sel, setSel] = useState<Elegido>(inicial ? { f: inicial } : null), [nueva, setNueva] = useState<number | null>(null);
  const [capas, setCapas] = useState({ depende: true, trabaja: true }), [pasos, setPasos] = useState<Array<(d: Dibujo) => Cambio>>([]);

  // La recién agregada se abre, con el nombre para escribir, cuando ya está en el diagrama.
  const esperada = useRef<number | null>(null);
  useEffect(() => { const id = esperada.current; if (id && fs.some((f) => f.id === id)) { esperada.current = null; setSel({ f: id }); setNueva(id); } }, [fs]);

  const vivo = useRef({ fs, ls }); vivo.current = { fs, ls };
  // `volver`: el pedido contrario, que se arma recién al deshacer porque una flecha nueva todavía no tiene número.
  const mandar = async (d: Cambio, volver: ((d: Dibujo, r: { ids: number[] }) => Cambio) | null, dicho?: string) => {
    setAntes(aplicar({ funciones: vivo.current.fs, flechas: vivo.current.ls }, d)); enVuelo.current++;
    const r = await t.hacer('PUT', `/eos/equipos/${t.equipo.id}/responsables`, d, dicho) as { ids: number[] } | null;
    enVuelo.current--;
    if (!r) setAntes(null); else if (volver) setPasos((p) => [...p.slice(-39), (x) => volver(x, r)]);
    return r;
  };
  const deshacer = () => { const v = pasos[pasos.length - 1]; if (!v) return; setPasos(pasos.slice(0, -1)); setNueva(null); void mandar(v({ funciones: vivo.current.fs, flechas: vivo.current.ls }), null); };

  // ---------- Lo que se puede hacer ----------
  const fun = (id: number | null | undefined) => fs.find((f) => f.id === id), lugarDe = (ids: number[]) => ids.map((id) => ({ id, x: fun(id)!.x, y: fun(id)!.y }));
  const depender = (id: number, padre: number | null) => {
    const f = fun(id)!;
    if ((f.padre_id ?? null) === padre) return;
    if (!puedeDepender(fs, id, padre)) return toast('No puede depender de una función que está debajo.', true);
    const estaban = lugarDe(debajo(fs, id)), vuelve = { id, padre_id: f.padre_id, x: f.x, y: f.y };
    void mandar({ funciones: [{ id, padre_id: padre }] }, () => ({ funciones: [vuelve, ...estaban] }), padre ? `${f.nombre} ahora depende de ${fun(padre)!.nombre}.` : `${f.nombre} ya no depende de nadie.`);
  };
  const cubrir = (id: number, user_id: number | null, persona: string | null) => {
    const f = fun(id)!, era = { user_id: f.user_id, persona: f.persona }, tenia = sinCubrir(f) ? null : quien(f), va = user_id ? nombre(user_id) : persona;
    if (!f.se_fue && f.user_id === user_id && f.persona === persona) return;
    setSel({ f: id });
    void mandar({ funciones: [{ id, user_id, persona }] }, f.se_fue ? null : () => ({ funciones: [{ id, ...era }] }), va ? `${f.nombre} ahora es de ${va}.${tenia ? ` Antes, de ${tenia}.` : ''}` : `${f.nombre} quedó sin cubrir.`);
  };
  const cambiar = (f: Funcion, c: CambioFuncion, era: CambioFuncion) => void mandar({ funciones: [{ id: f.id, ...c }] }, () => ({ funciones: [{ id: f.id, ...era }] }));
  const conectar = (a: number, b: number) => {
    setSel({ de: a, a: b }); setCapas((c) => ({ ...c, trabaja: true }));
    if (ls.some((l) => l.de_id === a && l.a_id === b)) return;
    void mandar({ flechas: [{ de_id: a, a_id: b }] }, (d) => ({ sacar_flechas: d.flechas.filter((l) => l.de_id === a && l.a_id === b).map((l) => l.id) }));
  };
  const sacarFlecha = (l: Flecha) => { setSel({ f: l.de_id }); void mandar({ sacar_flechas: [l.id] }, () => ({ flechas: [{ de_id: l.de_id, a_id: l.a_id, texto: l.texto }] })); };
  const darVuelta = (l: Flecha) => {
    setSel({ de: l.a_id, a: l.de_id });
    void mandar({ sacar_flechas: [l.id], flechas: [{ de_id: l.a_id, a_id: l.de_id, texto: l.texto }] }, (d) => ({ sacar_flechas: d.flechas.filter((x) => x.de_id === l.a_id && x.a_id === l.de_id).map((x) => x.id), flechas: [{ de_id: l.de_id, a_id: l.a_id, texto: l.texto }] }));
  };
  const aDepende = (l: Flecha) => {
    const f = fun(l.de_id)!;
    if (!puedeDepender(fs, f.id, l.a_id)) return toast('No puede depender de una función que está debajo.', true);
    const estaban = lugarDe(debajo(fs, f.id)), vuelve = { id: f.id, padre_id: f.padre_id, x: f.x, y: f.y };
    setSel({ f: f.id });
    void mandar({ sacar_flechas: [l.id], funciones: [{ id: f.id, padre_id: l.a_id }] }, () => ({ funciones: [vuelve, ...estaban], flechas: [{ de_id: l.de_id, a_id: l.a_id, texto: l.texto }] }), `${f.nombre} ahora depende de ${fun(l.a_id)!.nombre}.`);
  };
  const sumar = async (padre_id: number | null, llamada = 'Función nueva') => {
    const r = await mandar({ funciones: [{ nombre: llamada, padre_id }] }, (_, x) => ({ funciones: [{ id: x.ids[0], archivada: true }] }));
    if (r) { setEdita(true); esperada.current = r.ids[0]; }
  };
  const quitar = (f: Funcion) => {
    const hs = hijas(fs, f.id), estaban = lugarDe([f.id, ...debajo(fs, f.id)]), padres = hs.map((h) => ({ id: h.id, padre_id: f.id }));
    setSel(f.padre_id ? { f: f.padre_id } : null);
    void mandar({ funciones: [{ id: f.id, archivada: true }] }, () => ({ funciones: [{ id: f.id, archivada: false }, ...padres, ...estaban] }), `Quitaste ${f.nombre}.${hs.length ? ` Lo que tenía debajo ${f.padre_id ? `pasó a ${fun(f.padre_id)!.nombre}` : 'quedó arriba de todo'}.` : ''}`);
  };
  const ordenar = () => { const con = fs.filter((f) => f.x != null); if (con.length) { const estaban = lugarDe(con.map((f) => f.id)); void mandar({ funciones: con.map((f) => ({ id: f.id, x: null, y: null })) }, () => ({ funciones: estaban })); } setManual(null); };

  // ---------- El lienzo ----------
  const lienzo = useRef<HTMLDivElement>(null), [tam, setTam] = useState<[number, number]>([0, 0]), [manual, setManual] = useState<Vista | null>(null);
  const lugares = useMemo(() => acomodar(fs), [fs]), vista = manual ?? cabe(lugares, capas.trabaja ? ls : [], tam), vistaViva = useRef(vista); vistaViva.current = vista;
  const [lleva, setLleva] = useState<{ que: 'nodo' | 'linea' | 'persona'; id: number; sub: number[]; p: Lugar; d: Lugar; sobre: number | null; x: number; y: number } | null>(null), noClic = useRef(false);
  const vacio = !fs.length;
  useEffect(() => {
    const el = lienzo.current;
    if (!el) return;
    const o = new ResizeObserver(() => { setTam([el.clientWidth, el.clientHeight]); setManual(null); });
    o.observe(el);
    // Con Ctrl (o ⌘) la rueda acerca y aleja; sola, sigue moviendo la página.
    const rueda = (e: WheelEvent) => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); const r = el.getBoundingClientRect(); acercar(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX - r.left, e.clientY - r.top); };
    el.addEventListener('wheel', rueda, { passive: false });
    return () => { o.disconnect(); el.removeEventListener('wheel', rueda); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vacio]);
  const acercar = (f: number, x = tam[0] / 2, y = tam[1] / 2) => { const v = vistaViva.current, z = entre(v.z * f, 0.35, 2); setManual({ z, x: x - ((x - v.x) * z) / v.z, y: y - ((y - v.y) * z) / v.z }); };
  const empezar = (e: Puntero, que: 'nodo' | 'linea' | 'persona' | 'lienzo', id = 0) => {
    const el = lienzo.current;
    if (e.button || !el) return;
    e.stopPropagation();
    if (que === 'linea' || que === 'persona') e.preventDefault();
    const r = el.getBoundingClientRect(), v = vistaViva.current, x0 = e.clientX, y0 = e.clientY, en = (x: number, y: number): Lugar => [(x - r.left - v.x) / v.z, (y - r.top - v.y) / v.z], p0 = en(x0, y0);
    const sub = que === 'nodo' ? [id, ...debajo(fs, id)] : que === 'linea' ? [id] : [];
    let hay = false, sobre: number | null = null, d: Lugar = [0, 0];
    const mover = (ev: PointerEvent) => {
      if (!hay && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      hay = true;
      if (que === 'lienzo') return setManual({ ...v, x: v.x + ev.clientX - x0, y: v.y + ev.clientY - y0 });
      const p = en(ev.clientX, ev.clientY), adentro = ev.clientX > r.left && ev.clientX < r.right && ev.clientY > r.top && ev.clientY < r.bottom;
      d = [p[0] - p0[0], p[1] - p0[1]];
      sobre = adentro ? [...lugares].find(([k, [a, b]]) => !sub.includes(k) && p[0] >= a && p[0] <= a + ANCHO && p[1] >= b && p[1] <= b + ALTO)?.[0] ?? null : null;
      setLleva({ que, id, sub, p, d, sobre, x: ev.clientX, y: ev.clientY });
    };
    const soltar = (ev: PointerEvent) => {
      removeEventListener('pointermove', mover); removeEventListener('pointerup', soltar); removeEventListener('pointercancel', soltar);
      setLleva(null);
      if (!hay) return;
      // El clic que sigue a un arrastre no elige nada.
      noClic.current = true; setTimeout(() => { noClic.current = false; }, 40);
      if (ev.type === 'pointercancel' || que === 'lienzo') return;
      if (que === 'nodo') {
        setSel({ f: id });
        if (sobre) return depender(id, sobre);
        const estaban = lugarDe(sub);
        setManual(v);
        void mandar({ funciones: sub.map((k) => { const [x, y] = lugares.get(k)!; return { id: k, x: Math.round((x + d[0]) / 10) * 10, y: Math.round((y + d[1]) / 10) * 10 }; }) }, () => ({ funciones: estaban }));
      } else if (sobre) { if (que === 'linea') conectar(id, sobre); else cubrir(sobre, id, null); }
    };
    addEventListener('pointermove', mover); addEventListener('pointerup', soltar); addEventListener('pointercancel', soltar);
  };
  const flecha = sel && 'de' in sel ? ls.find((l) => l.de_id === sel.de && l.a_id === sel.a) : undefined, f = flecha ? undefined : fun(sel && 'f' in sel ? sel.f : null) ?? raices(fs)[0];
  const teclas = useRef<(e: KeyboardEvent) => void>(() => {});
  teclas.current = (e) => {
    if (!edita || (e.target as HTMLElement).closest?.('input, textarea, select, [role=listbox]')) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && flecha) { e.preventDefault(); sacarFlecha(flecha); }
    if (e.key.toLowerCase() === 'z' && (e.ctrlKey || e.metaKey) && !e.shiftKey && pasos.length) { e.preventDefault(); deshacer(); }
  };
  useEffect(() => { const k = (e: KeyboardEvent) => teclas.current(e); addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, []);

  if (vacio) return <Primera sumar={(n) => sumar(null, n)} />;
  const p: Lugares = lleva?.que === 'nodo' ? new Map([...lugares].map(([k, [x, y]]) => [k, lleva.sub.includes(k) ? [x + lleva.d[0], y + lleva.d[1]] as Lugar : [x, y] as Lugar])) : lugares;
  const pista = !lleva ? (edita ? 'Arrastrá una función para moverla, o soltala sobre otra para que dependa de ella. Desde un puntito sacás una flecha.' : '')
    : lleva.que === 'linea' ? (lleva.sobre ? `Soltá para conectar ${fun(lleva.id)!.nombre} con ${fun(lleva.sobre)!.nombre}` : 'Llevá la flecha hasta otra función')
    : !lleva.sobre ? '' : lleva.que === 'persona' ? `Soltá y ${fun(lleva.sobre)!.nombre} queda a cargo de ${pila(lleva.id)}`
    : fun(lleva.id)!.padre_id === lleva.sobre ? `${fun(lleva.id)!.nombre} ya depende de ${fun(lleva.sobre)!.nombre}` : `Soltá y ${fun(lleva.id)!.nombre} pasa a depender de ${fun(lleva.sobre)!.nombre}`;
  const gente = [...new Set([...t.miembros, ...fs.flatMap((x) => (x.user_id && !x.se_fue ? [x.user_id] : []))])].filter((id) => de(id)), dice = flecha?.texto && capas.trabaja && !lleva ? lugarTexto(p, lineaFlecha(p, flecha.de_id, flecha.a_id), flecha.texto) : null;
  const renglon = (x: Funcion, nivel: number): ReactNode => (
    <div key={x.id}>
      <button type="button" className={`eq-it eq-rama${x.id === f?.id ? ' elegida' : ''}`} style={{ paddingLeft: 16 + nivel * 20 }} aria-pressed={x.id === f?.id} onClick={() => setSel({ f: x.id })}><Cara f={x} /><span className="grow">{x.nombre}</span><span className={`small ${sinCubrir(x) ? 'eq-mal' : 'muted'}`}>{sinCubrir(x) ? 'Sin cubrir' : quien(x)}</span></button>
      {hijas(fs, x.id).map((h) => renglon(h, nivel + 1))}
    </div>
  );
  return (
    <div className="eq-esquema">
      <section className="panel eq-panel eq-mapa" aria-label="Diagrama de responsables">
        <div className="eq-controles">
          <span className="eq-ancha">{([['depende', 'Depende de'], ['trabaja', 'Trabaja con']] as const).map(([k, n]) => <button key={k} type="button" className="btn sm eq-capa" aria-pressed={capas[k]} title={`${capas[k] ? 'Ocultar' : 'Mostrar'} «${n.toLowerCase()}»`} onClick={() => setCapas({ ...capas, [k]: !capas[k] })}><i className={k} />{n}</button>)}</span>
          <span className="grow" />
          {edita && <button type="button" className="btn sm" disabled={!pasos.length} onClick={deshacer}><Icon name="undo" size={14} />Deshacer</button>}
          <span className="eq-ancha">{edita && <button type="button" className="btn sm" title="Acomodar todo solo" onClick={ordenar}><Icon name={ICONO.responsables} size={14} />Ordenar</button>}
            <button type="button" className="btn sm icon" title="Alejar" aria-label="Alejar" onClick={() => acercar(1 / 1.2)}>−</button><button type="button" className="btn sm eq-num" title="Ver todo" onClick={() => setManual(null)}>{Math.round(vista.z * 100)} %</button><button type="button" className="btn sm icon" title="Acercar" aria-label="Acercar" onClick={() => acercar(1.2)}><Icon name="plus" size={14} /></button></span>
          <button type="button" className={`btn sm${edita ? ' primary' : ''}`} onClick={() => setEdita(!edita)}><Icon name={edita ? 'check' : 'edit'} size={14} />{edita ? 'Listo' : 'Editar'}</button>
        </div>
        <div className="eq-ramas">{raices(fs).map((x) => renglon(x, 0))}</div>
        <div ref={lienzo} className={`eq-lienzo${lleva ? ' llevando' : ''}`} onPointerDown={(e) => empezar(e, 'lienzo')} onClickCapture={(e) => { if (noClic.current) { noClic.current = false; e.stopPropagation(); e.preventDefault(); } }}>
          {tam[0] > 0 && <div className="eq-mundo" style={{ transform: `translate(${vista.x}px, ${vista.y}px) scale(${vista.z})` }}>
            <svg aria-hidden="true">
              <defs><marker id="eq-punta" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0 0L8 4L0 8z" /></marker></defs>
              {capas.depende && fs.map((x) => x.padre_id != null && <path key={x.id} d={lineaDepende(p.get(x.padre_id), p.get(x.id))} />)}
              {capas.trabaja && ls.map((l) => {
                const g = lineaFlecha(p, l.de_id, l.a_id), on = l === flecha, suya = !flecha && !!f && (l.de_id === f.id || l.a_id === f.id);
                return g && <g key={`${l.de_id}-${l.a_id}`}><path className={`con${on || suya ? ' on' : flecha ? ' lejos' : ''}`} d={g.d} markerEnd="url(#eq-punta)" /><path className="toca" d={g.d} onClick={() => setSel({ de: l.de_id, a: l.a_id })}><title>{`${fun(l.de_id)?.nombre} ${l.texto ?? 'trabaja con'} ${fun(l.a_id)?.nombre}`}</title></path></g>;
              })}
              {lleva?.que === 'linea' && (() => { const [x, y] = lugares.get(lleva.id)!; return <path className="nueva" d={`M${x + (lleva.p[0] < x + ANCHO / 2 ? 0 : ANCHO)} ${y + ALTO / 2}L${lleva.p[0]} ${lleva.p[1]}`} markerEnd="url(#eq-punta)" />; })()}
            </svg>
            {fs.map((x) => { const [left, top] = p.get(x.id) ?? [0, 0]; return (
              <div key={x.id} className={`eq-nodo${x.id === f?.id ? ' on' : ''}${sinCubrir(x) ? ' sin' : ''}${x.padre_id == null || hijas(fs, x.id).length ? ' arriba' : ''}${lleva?.sobre === x.id ? ' destino' : ''}${lleva?.que === 'nodo' && lleva.sub.includes(x.id) ? ' va' : ''}`} style={{ left, top, width: ANCHO, height: ALTO }} onPointerDown={edita ? (e) => empezar(e, 'nodo', x.id) : undefined}>
                <button type="button" aria-pressed={x.id === f?.id} title={x.nombre} onClick={() => setSel({ f: x.id })}><b>{x.nombre}</b><span>{x.se_fue ? `${quien(x)}, ya no está` : sinCubrir(x) ? 'Sin cubrir' : <><Cara f={x} /><em>{quien(x)}</em></>}</span></button>
                {edita && ['izq', 'der', 'aba'].map((h) => <i key={h} className={h} aria-hidden="true" title="Arrastrá hasta otra función para conectarlas" onPointerDown={(e) => empezar(e, 'linea', x.id)} />)}
              </div>); })}
            {dice && <span className="eq-dicho" style={{ left: dice[0], top: dice[1] }}>{flecha!.texto}</span>}
          </div>}
          <div className={`eq-pista${lleva ? ' on' : ''}`} aria-live="polite">{pista}</div>
        </div>
        {edita && <div className="eq-banda"><span className="small muted">Arrastrá a su función</span>{gente.map((id) => <span key={id} className="eq-ficha" title={nombre(id)} onPointerDown={(e) => empezar(e, 'persona', id)}><UserAvatar id={id} size="xs" />{pila(id)}</span>)}</div>}
        {lleva?.que === 'persona' && <span className="eq-ficha eq-sigue" style={{ left: lleva.x, top: lleva.y }}><UserAvatar id={lleva.id} size="xs" />{pila(lleva.id)}</span>}
      </section>
      {flecha ? <PanelFlecha key={`${flecha.de_id}-${flecha.a_id}`} l={flecha} a={fun(flecha.de_id)!.nombre} b={fun(flecha.a_id)!.nombre} edita={edita} guardar={(texto) => mandar({ flechas: [{ de_id: flecha.de_id, a_id: flecha.a_id, texto }] }, () => ({ flechas: [{ de_id: flecha.de_id, a_id: flecha.a_id, texto: flecha.texto }] }))} vuelta={() => darVuelta(flecha)} sacar={() => sacarFlecha(flecha)} depende={() => aDepende(flecha)} />
        : f && <PanelFuncion key={f.id} t={t} f={f} fs={fs} ls={ls} edita={edita} foco={nueva === f.id} elegir={setSel} cambiar={cambiar} cubrir={cubrir} depender={depender} conectar={conectar} sumar={() => sumar(f.id)} quitar={() => quitar(f)} />}
    </div>
  );
}

function Primera({ sumar }: { sumar: (nombre: string) => Promise<void> }) {
  const [n, setN] = useState(''), [va, setVa] = useState(false);
  const mandar = async (e: FormEvent) => { e.preventDefault(); if (!n.trim() || va) return; setVa(true); await sumar(n.trim()); setVa(false); };
  return (
    <Panel icono={ICONO.responsables} titulo="Responsables">
      <form className="eq-it eq-envuelve" onSubmit={mandar}><span className="grow">Primero la función, después quién la cubre. Empezá por la de arriba de todo.</span><input className="input eq-hace" value={n} maxLength={60} autoFocus onChange={(e) => setN(e.target.value)} placeholder="Por ejemplo, Dirección general" aria-label="Nombre de la función" /><button className="btn primary" disabled={!n.trim() || va}>Agregar</button></form>
    </Panel>
  );
}

function PanelFlecha({ l, a, b, edita, guardar, vuelta, sacar, depende }: { l: Flecha; a: string; b: string; edita: boolean; guardar: (texto: string) => void; vuelta: () => void; sacar: () => void; depende: () => void }) {
  return (
    <Panel icono={ICONO.flecha} titulo="Flecha">
      <div className="panel-body eq-form">
        <div>De <b>{a}</b> a <b>{b}</b></div>
        {!edita ? <p className="muted">{l.texto ?? 'Trabajan juntos.'}</p> : <>
          <Campo label="Qué le pasa o le pide" valor={l.texto ?? ''} largo={120} foco={!l.texto} placeholder="Por ejemplo, le avisa qué se entregó" onGuardar={guardar} />
          <div className="row wrap"><button type="button" className="btn sm" onClick={vuelta}><Icon name="updown" size={14} />Dar vuelta</button><button type="button" className="btn sm" onClick={sacar}><Icon name="trash" size={14} />Quitar</button></div>
          <div className="eq-aparte"><span className="small muted">¿No trabajan juntos, sino que uno depende del otro?</span><button type="button" className="btn sm eq-larga" onClick={depende}>{a} depende de {b}</button></div>
        </>}
      </div>
    </Panel>
  );
}

function PanelFuncion({ t, f, fs, ls, edita, foco, elegir, cambiar, cubrir, depender, conectar, sumar, quitar }: {
  t: Eos; f: Funcion; fs: Funcion[]; ls: Flecha[]; edita: boolean; foco: boolean; elegir: (x: Elegido) => void; cambiar: (f: Funcion, c: CambioFuncion, era: CambioFuncion) => void;
  cubrir: (id: number, user_id: number | null, persona: string | null) => void; depender: (id: number, padre: number | null) => void; conectar: (a: number, b: number) => void; sumar: () => Promise<void>; quitar: () => void;
}) {
  const { meta } = useMeta(), quien = useQuien(), nom = (id: number) => fs.find((x) => x.id === id)?.nombre ?? '', no = [f.id, ...debajo(fs, f.id)];
  const numeros = f.user_id ? t.numeros.filter((n) => n.duenio_id === f.user_id) : [], rocas = f.user_id ? t.rocas.filter((r) => r.duenio_id === f.user_id && r.estado === 'abierta') : [], suyas = ls.filter((l) => l.de_id === f.id || l.a_id === f.id);
  const [suma, setSuma] = useState(false), otras = f.user_id ? fs.filter((x) => x.user_id === f.user_id && x.id !== f.id) : [], sin = sinCubrir(f);
  return (
    <Panel icono={ICONO.responsables} titulo={f.nombre} nota={otras.length ? `también cubre ${otras.map((x) => x.nombre).join(' y ')}` : undefined}>
      {edita ? <div className="panel-body eq-form">
        <Campo label="Función" valor={f.nombre} largo={60} foco={foco} obligatorio onGuardar={(nombre) => cambiar(f, { nombre }, { nombre: f.nombre })} />
        <div className="field">Persona<Select className="input" aria-label="Persona" value={f.user_id && !f.se_fue ? f.user_id : f.persona ? 'otra' : ''} crearLabel="Sin cuenta en el Hub:" onCrear={(x) => cubrir(f.id, null, x)} onChange={(e) => { if (e.target.value !== 'otra') cubrir(f.id, Number(e.target.value) || null, null); }}>
          <option value="">Sin cubrir</option>{f.persona && <option value="otra"><Avatar name={f.persona} size="xs" />{f.persona}</option>}{meta.users.filter((u) => u.active && !u.deleted_at).map((u) => <option key={u.id} value={u.id}>{userOption(u)}</option>)}</Select>{f.se_fue && <span className="small eq-mal">{quien(f)} ya no usa el Hub. Pasásela a otra persona.</span>}</div>
        <div className="field">Depende de<Select className="input" aria-label="Depende de" value={f.padre_id ?? ''} onChange={(e) => depender(f.id, Number(e.target.value) || null)}><option value="">Nadie</option>{fs.filter((x) => !no.includes(x.id)).map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}</Select></div>
        <Campo label="Responde por, uno por renglón" valor={f.hace.join('\n')} largo={1600} renglones={3} onGuardar={(x) => cambiar(f, { hace: x.split('\n').map((y) => y.trim()).filter(Boolean) }, { hace: f.hace })} />
        <div className="field" title="Qué números ve primero en su Inicio">Área<Select className="input" aria-label="Área" value={f.area ?? ''} onChange={(e) => cambiar(f, { area: (e.target.value || null) as Funcion['area'] }, { area: f.area })}><option value="">La de su perfil</option>{AREAS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</Select></div>
      </div> : <>
        <div className="eq-it">{sin ? <span className="eq-mal">{f.se_fue ? `${quien(f)} ya no usa el Hub` : 'Sin cubrir'}</span> : <><Cara f={f} /><span className="grow">{quien(f)}{f.padre_id != null && nom(f.padre_id) && <div className="small muted">Depende de {nom(f.padre_id)}</div>}</span></>}</div>
        {!!f.hace.length && <div className="eq-bl"><h3><Icon name="check" size={15} />Responde por</h3><ul className="eq-lista">{f.hace.map((x) => <li key={x}>{x}</li>)}</ul></div>}
      </>}
      {!!numeros.length && <div className="eq-bl"><h3><Icon name={ICONO.tablero} size={15} />Sus números</h3>{numeros.map((n) => <div className="row eq-hito" key={n.id}><Link className="eq-lk grow" to={`/eos?e=${t.equipo.id}&n=${n.id}`}>{n.nombre}</Link><span className={`eq-num${enMeta(n.valores[0], n.meta, n.regla) === false ? ' eq-mal' : ''}`}>{n.valores[0] == null ? '–' : verValor(n.valores[0], n.unidad)}</span></div>)}</div>}
      {!!rocas.length && <div className="eq-bl"><h3><Icon name={ICONO.rocas} size={15} />Sus rocas</h3>{rocas.map((r) => <div className="eq-hito" key={r.id}><Link className="eq-lk" to={`/eos?e=${t.equipo.id}&t=rocas&n=${r.id}`}>{r.titulo}</Link></div>)}</div>}
      {(!!suyas.length || edita) && <div className="eq-bl"><h3><Icon name={ICONO.flecha} size={15} />Con quién trabaja</h3>
        {suyas.map((l) => <button type="button" className="eq-lk eq-conex" key={`${l.de_id}-${l.a_id}`} onClick={() => elegir({ de: l.de_id, a: l.a_id })}>{l.de_id === f.id ? <>{l.texto ?? 'Trabaja con'} <b>{nom(l.a_id)}</b></> : <><b>{nom(l.de_id)}</b> {l.texto ?? 'trabaja con'}</>}</button>)}
        {edita && fs.length > 1 && <Select className="input" aria-label="Conectar con" placeholder="Conectar con…" value="" onChange={(e) => { const x = Number(e.target.value); if (x) conectar(f.id, x); }}>{fs.filter((x) => x.id !== f.id && !ls.some((l) => l.de_id === f.id && l.a_id === x.id)).map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}</Select>}</div>}
      {edita && <div className="eq-it eq-envuelve"><button type="button" className="btn sm" disabled={suma} onClick={() => { setSuma(true); void sumar().then(() => setSuma(false)); }}><Icon name="plus" size={14} />Función debajo</button><span className="grow" /><button type="button" className="btn ghost sm danger" onClick={quitar}><Icon name="trash" size={14} />Quitar</button></div>}
    </Panel>
  );
}
