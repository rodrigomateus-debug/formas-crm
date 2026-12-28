import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { http, Icon, qs, useAsync, useDebounced, useToast } from './lib';
import { alEsc } from './components';
import { useFloating } from './Select';
import { sinTildes } from './tablas';

// Los campos con ayuda de los rótulos (pedido de Rodrigo del 28/12/2026; docs/ROTULOS.md): la dirección con el buscador de Google,
// que completa la localidad y el código postal, y el expreso de la libreta, con la opción de cargar uno nuevo. Los usan el
// Rotulador (web/rotulador) y la ventana «Rótulos». En los dos se puede escribir a mano lo que haga falta.

interface Opcion { key: string; titulo: string; detalle?: string | null; icono?: string; elegir: () => void }
function CampoLista({ etiqueta, valor, onTexto, opciones, alAbrir, placeholder, nota, campo }: { etiqueta: string; valor: string; onTexto: (t: string) => void; opciones: Opcion[]; alAbrir?: () => void; placeholder?: string; nota?: ReactNode; campo?: string }) {
  const [abierto, setAbierto] = useState(false);
  const [activa, setActiva] = useState(-1);
  const caja = useRef<HTMLInputElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const id = useId();
  const mostrar = abierto && opciones.length > 0;
  const { style, place } = useFloating(caja, pop, mostrar, () => setAbierto(false), 320);
  const firma = opciones.map((o) => o.key).join('|');
  useEffect(() => { setActiva(-1); if (mostrar) place(); }, [firma]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (activa >= 0) pop.current?.children[activa]?.scrollIntoView({ block: 'nearest' }); }, [activa]);
  const elegir = (o: Opcion) => { setAbierto(false); o.elegir(); };
  const abrir = () => { setAbierto(true); alAbrir?.(); };
  return (
    <div className="field" data-campo={campo}>
      <label className="field">{etiqueta}
        <input ref={caja} className="input" value={valor} maxLength={200} placeholder={placeholder} autoComplete="off" role="combobox" aria-expanded={mostrar} aria-autocomplete="list" aria-controls={mostrar ? id : undefined}
          aria-activedescendant={mostrar && activa >= 0 ? `${id}-${activa}` : undefined}
          onChange={(e) => { onTexto(e.target.value); abrir(); }} onFocus={() => alAbrir && abrir()} onClick={() => alAbrir && abrir()} onBlur={() => setAbierto(false)}
          onKeyDown={(e) => {
            if (!mostrar) return;
            if (e.key === 'ArrowDown') { e.preventDefault(); setActiva((a) => Math.min(a + 1, opciones.length - 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setActiva((a) => Math.max(a - 1, 0)); }
            else if (e.key === 'Enter' && activa >= 0) { e.preventDefault(); elegir(opciones[activa]); }
            else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); e.nativeEvent.stopImmediatePropagation(); setAbierto(false); }
          }} /></label>
      {nota && <span className="rot-nota" role="status">{nota}</span>}
      {mostrar && createPortal(
        <div ref={pop} id={id} className="popover" role="listbox" aria-label={etiqueta} style={style}>
          {opciones.map((o, i) => (
            <div key={o.key} id={`${id}-${i}`} className={`opt${i === activa ? ' on' : ''}`} role="option" aria-selected={i === activa} onMouseDown={(e) => { e.preventDefault(); elegir(o); }}>
              {o.icono && <Icon name={o.icono} size={14} />}
              <div className="grow" style={{ minWidth: 0 }}><div className="ellipsis">{o.titulo}</div>{o.detalle && <div className="small muted ellipsis">{o.detalle}</div>}</div>
            </div>
          ))}
        </div>, document.body)}
    </div>
  );
}

const sesionNueva = () => (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2));
// El piso, depto u oficina que se escribió después de la coma: Google no lo sabe y no se tiene que perder al elegir.
const UNIDAD = /,\s*((?:piso|p\.?\s?b|depto|dto|dpto|departamento|oficina|of|local|nave|unidad|uf|lote|torre|timbre|puerta|galp[oó]n|\d+\s?°|\d+\s?º)(?![a-záéíóúñ]).*)$/i;
interface SugerenciaDir { place_id: string; texto: string; principal: string; secundario: string }
export interface DireccionElegida { calle: string; localidad: string; place_id: string; sesion: string }

export function CampoDireccion({ etiqueta, valor, onTexto, onElegir, placeholder, campo }: { etiqueta: string; valor: string; onTexto: (t: string) => void; onElegir: (d: DireccionElegida) => void; placeholder?: string; campo?: string }) {
  const sesion = useRef(sesionNueva());
  const [escribio, setEscribio] = useState(false);   // solo se le pregunta a Google por lo que la persona escribe
  const [lista, setLista] = useState<SugerenciaDir[]>([]);
  const [nota, setNota] = useState('');
  const pedido = useRef(0);
  // La respuesta llega después: tiene que entrar sobre lo último que se cambió, no sobre lo que había al elegir.
  const alElegir = useRef(onElegir);
  alElegir.current = onElegir;
  useEffect(() => () => { pedido.current++; }, []);
  const dq = useDebounced(valor, 300);
  useEffect(() => {
    const texto = dq.replace(UNIDAD, '').trim();
    if (!escribio || texto.length < 4) { setLista([]); return; }
    let vivo = true;
    http<{ sugerencias: SugerenciaDir[] }>('GET', `/deposito/rotulador/direcciones${qs({ q: texto, sesion: sesion.current })}`)
      .then((r) => { if (vivo) setLista(r.sugerencias); }, () => { if (vivo) { setLista([]); setNota('Google no responde: escribila a mano.'); } });
    return () => { vivo = false; };
  }, [dq, escribio]);
  const elegir = async (s: SugerenciaDir) => {
    const unidad = valor.match(UNIDAD)?.[1].trim(), usada = sesion.current, mio = ++pedido.current;
    setEscribio(false); setLista([]); setNota('Completando la dirección…');
    try {
      const d = await http<{ calle: string; localidad: string; precisa: boolean; cp: boolean }>('GET', `/deposito/rotulador/direccion${qs({ place_id: s.place_id, sesion: usada })}`);
      if (mio !== pedido.current) return;   // mientras tanto se siguió escribiendo o se eligió otra
      // Si Google no ubicó la altura, no se pierde la que se había escrito.
      const calle = d.precisa && d.calle ? d.calle : /\d/.test(s.principal) || !/\d/.test(valor) ? s.principal : valor.replace(UNIDAD, '').trim();
      alElegir.current({ calle: [calle, unidad].filter(Boolean).join(', '), localidad: d.localidad, place_id: s.place_id, sesion: usada });
      setNota(!d.precisa ? 'Google no ubicó la altura: revisala.' : !d.cp ? 'Google no trajo el código postal: completalo.' : '');
    } catch { if (mio === pedido.current) setNota('Google no responde: completala a mano.'); }
    sesion.current = sesionNueva();   // cada elección cierra la sesión que cobra Google
  };
  return <CampoLista etiqueta={etiqueta} valor={valor} placeholder={placeholder} nota={nota} campo={campo} onTexto={(t) => { pedido.current++; setEscribio(true); setNota(''); onTexto(t); }}
    opciones={lista.map((s) => ({ key: s.place_id, titulo: s.principal, detalle: s.secundario, icono: 'pin', elegir: () => void elegir(s) }))} />;
}

interface Expreso { id: number; nombre: string; direccion: string | null }
const plano = (s: string) => sinTildes(s).replace(/[^a-z0-9]+/g, ' ').trim();

export function CampoExpreso({ etiqueta, valor, onCambia }: { etiqueta: string; valor: string; onCambia: (nombre: string) => void }) {
  const [pedir, setPedir] = useState(false);
  const [vuelta, setVuelta] = useState(0);
  const { data } = useAsync(() => (pedir ? http<{ expresos: Expreso[] }>('GET', '/deposito/rotulador/expresos') : Promise.resolve(null)), [pedir, vuelta]);
  const [nuevo, setNuevo] = useState<string | null>(null);
  const todos = data?.expresos ?? [];
  const q = plano(valor), igual = todos.some((x) => plano(x.nombre) === q);
  // Con uno ya elegido se ven todos, para poder cambiarlo.
  const ven = !q || igual ? todos : todos.filter((x) => { const t = plano(`${x.nombre} ${x.direccion ?? ''}`); return q.split(' ').every((p) => t.includes(p)); });
  const opciones: Opcion[] = ven.map((x) => ({ key: String(x.id), titulo: x.nombre, detalle: x.direccion, elegir: () => onCambia(x.nombre) }));
  if (data && !igual) opciones.push({ key: 'nuevo', titulo: q ? `Cargar «${valor.trim()}» como expreso nuevo` : 'Cargar un expreso nuevo', icono: 'plus', elegir: () => setNuevo(valor.trim()) });
  return <>
    <CampoLista etiqueta={etiqueta} valor={valor} onTexto={onCambia} opciones={opciones} alAbrir={() => setPedir(true)} placeholder="Elegí uno de la lista" />
    {nuevo != null && <ExpresoNuevo inicial={nuevo} onCerrar={() => setNuevo(null)} onListo={(n) => { setNuevo(null); setVuelta((v) => v + 1); onCambia(n); }} />}
  </>;
}

function ExpresoNuevo({ inicial, onCerrar, onListo }: { inicial: string; onCerrar: () => void; onListo: (nombre: string) => void }) {
  const toast = useToast();
  const [nombre, setNombre] = useState(inicial);
  const [direccion, setDireccion] = useState('');
  const [lugar, setLugar] = useState<{ place_id: string; sesion: string } | null>(null);
  const [telefono, setTelefono] = useState('');
  const [parecido, setParecido] = useState<Omit<Expreso, 'id'> | null>(null);
  const [guardando, setGuardando] = useState(false);
  const alListo = useRef(onListo);   // como en CampoDireccion: sobre lo último que se cambió
  alListo.current = onListo;
  const guardar = async (es_otro = false) => {
    setGuardando(true);
    try {
      const r = await http<{ nombre?: string; ya_estaba?: boolean; parecido?: Expreso }>('POST', '/deposito/rotulador/expresos', { nombre, direccion, telefono, es_otro, ...lugar });
      if (r.parecido) { setParecido(r.parecido); setGuardando(false); return; }
      toast(r.ya_estaba ? `${r.nombre} ya estaba en la lista.` : `${r.nombre} quedó en la lista de expresos.`);
      alListo.current(r.nombre!);
    } catch (e) { toast((e as Error).message, true); setGuardando(false); }
  };
  return (
    <div className="rot-nuevo" role="group" aria-label="Expreso nuevo" onKeyDown={alEsc(onCerrar)}>
      <b>Expreso nuevo</b>
      <label className="field">Nombre del expreso<input className="input" autoFocus={!inicial} value={nombre} maxLength={80} onChange={(e) => { setNombre(e.target.value); setParecido(null); }} /></label>
      <CampoDireccion etiqueta="Dirección del expreso" valor={direccion} placeholder="Donde se deja la carga" onTexto={(t) => { setDireccion(t); setLugar(null); }}
        onElegir={(d) => { setDireccion([d.calle, d.localidad].filter(Boolean).join(', ')); setLugar({ place_id: d.place_id, sesion: d.sesion }); }} />
      <label className="field">Teléfono (opcional)<input className="input" value={telefono} maxLength={60} onChange={(e) => setTelefono(e.target.value)} /></label>
      {parecido && <p className="rot-parecido" role="alert">Ya hay uno parecido: <b>{parecido.nombre}</b>{parecido.direccion ? `, ${parecido.direccion}` : ''}. ¿Es ese?</p>}
      <div className="rot-nuevo-botones">
        <button type="button" className="btn" onClick={onCerrar}>Cancelar</button>
        {parecido ? <>
          <button type="button" className="btn" disabled={guardando} onClick={() => void guardar(true)}>No, cargar el nuevo</button>
          <button type="button" className="btn primary" onClick={() => onListo(parecido.nombre)}>Sí, usar ese</button>
        </> : <button type="button" className="btn primary" disabled={guardando || nombre.trim().length < 2 || !direccion.trim()} onClick={() => void guardar()}>Guardar expreso</button>}
      </div>
    </div>
  );
}
