import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation } from 'react-router-dom';
import { ACEPTA, pesoLindo, useSoltarArchivos } from '../adjuntosEncargo';
import { BotonIcono } from '../botones';
import { achicarImagen, Cargando, http, Icon, useToast, type ObjectType } from '../lib';
import { useFloating } from '../Select';
import { buscando, linkSano, MAX_VINCULOS, nombreDeLink, registroDeLink, type CosaEos } from '../../../src/eosLinks';
import { ICONO } from './iconos';
import type { Hacer } from './datos';

// Los vínculos de EOS (docs/EOS.md, «Vínculos»): con «/» se busca un pedido, un negocio, una empresa, un contacto o un documento
// mientras se escribe; un link pegado y un archivo quedan al lado de lo que se anota. Es el mismo campo en todas las pantallas.

export interface Vinculo { id: number; tipo: 'registro' | 'documento' | 'link' | 'archivo'; nombre: string; url: string | null; objeto?: ObjectType; registro?: number; documento?: number; detalle?: string | null; mime?: string; size?: number; imagen?: boolean }
type Encontrado = { tipo: 'registro' | 'documento'; registro?: number; documento?: number; objeto?: ObjectType; nombre: string; detalle: string | null };
// Lo que todavía no se guardó: se elige antes de anotar.
export interface Pendiente { clave: string; tipo: Vinculo['tipo']; nombre: string; objeto?: ObjectType; registro?: number; documento?: number; url?: string; archivo?: File }
const MAX_MB = 20, iconoDe = (v: { tipo: Vinculo['tipo']; objeto?: ObjectType }) => (v.tipo === 'registro' ? v.objeto ?? 'order' : v.tipo === 'documento' ? 'documento' : v.tipo === 'archivo' ? 'clip' : 'vinculo');
export const paraMandar = (ps: Pendiente[]) => ps.filter((p) => !p.archivo).map(({ registro, documento, url, nombre }) => (registro ? { registro } : documento ? { documento } : { url, nombre }));

// Los archivos se suben cuando lo que se anotó ya existe. Las fotos, achicadas. Los que no entran se dicen por su nombre.
export async function subir(ps: Pendiente[], cosa: CosaEos, id: number, hacer: Hacer) {
  for (const { archivo } of ps) {
    if (!archivo) continue;
    const f = await achicarImagen(archivo), d = new FormData();
    d.append('archivo', f, f.name || archivo.name); d.append('cosa', cosa); d.append('id', String(id));
    await hacer('POST', '/eos/vinculos/archivo', d);
  }
}

// ---------- Escribir con «/», pegar y arrastrar ----------

// `solo`: el campo es nada más para vincular, y entonces busca sin la barra. `onElegir` recibe lo elegido, lo pegado o el archivo.
export function CampoVinculos({ texto, onTexto, onElegir, que, dice = que, solo, foco, max = 200 }: { texto: string; onTexto: (t: string) => void; onElegir: (p: Pendiente) => void; que: string; dice?: string; solo?: boolean; foco?: boolean; max?: number }) {
  const input = useRef<HTMLInputElement>(null), pop = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState(0), [cerrado, setCerrado] = useState(false), [i, setI] = useState(0), [hay, setHay] = useState<{ q: string; lista: Encontrado[] } | null>(null);
  const b = solo ? { q: texto.trim(), desde: 0 } : buscando(texto, cursor), q = b?.q ?? '', abierto = !!b && !cerrado && (solo ? q.length >= 2 : true);
  const { style, place } = useFloating(input, pop, abierto, () => setCerrado(true), 300);
  useEffect(() => {
    if (!abierto || q.length < 2) { setHay(null); return; }
    let vale = true;
    const t = setTimeout(() => http<{ encontrados: Encontrado[] }>('GET', `/eos/buscar?q=${encodeURIComponent(q)}`).then((r) => { if (vale) { setHay({ q, lista: r.encontrados }); setI(0); } }, () => { if (vale) setHay({ q, lista: [] }); }), 220);
    return () => { vale = false; clearTimeout(t); };
  }, [q, abierto]);
  useEffect(() => { if (abierto) place(); }, [hay, abierto]);   // eslint-disable-line react-hooks/exhaustive-deps
  const lista = hay?.lista ?? [];
  const elegir = (x: Encontrado) => {
    if (!b) return;
    onElegir({ clave: `${x.tipo}-${x.registro ?? x.documento}`, tipo: x.tipo, nombre: x.nombre, objeto: x.objeto, registro: x.registro, documento: x.documento });
    const antes = solo ? '' : texto.slice(0, b.desde) + x.nombre;
    onTexto(solo ? '' : (antes + texto.slice(cursor)).slice(0, max)); setHay(null);
    requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(antes.length, antes.length); setCursor(antes.length); });
  };
  const tecla = (e: KeyboardEvent) => {
    if (!abierto) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setCerrado(true); }
    else if (lista.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); setI((i + (e.key === 'ArrowDown' ? 1 : lista.length - 1)) % lista.length); }
    else if (e.key === 'Enter' && q.length >= 2 && (!hay || hay.q !== q || lista[i])) { e.preventDefault(); if (hay?.q === q && lista[i]) elegir(lista[i]); }   // mientras busca, Enter no anota a medias
  };
  const pegar = (e: ClipboardEvent) => {
    if (e.clipboardData.files.length) return;   // lo toma la zona de archivos
    const url = linkSano(e.clipboardData.getData('text/plain'));
    if (!url) return;
    e.preventDefault();
    const ficha = registroDeLink(url, [window.location.origin]);
    onElegir({ clave: url, tipo: ficha ? 'registro' : 'link', objeto: ficha ? ({ contacts: 'contact', companies: 'company', deals: 'deal', orders: 'order' } as const)[new URL(url).pathname.split('/')[1]] : undefined, nombre: ficha ? 'Ficha del Hub' : nombreDeLink(url), url });
  };
  const mover = () => setCursor(input.current?.selectionStart ?? 0), idLista = useRef(`eq-b${Math.random().toString(36).slice(2, 8)}`).current;
  return (
    <>
      <input ref={input} className="input grow" value={texto} placeholder={que} title={dice === que ? undefined : dice} aria-label={dice} maxLength={max} autoFocus={foco} autoComplete="off" role="combobox" aria-expanded={abierto} aria-controls={idLista} aria-activedescendant={abierto && lista[i] ? `${idLista}-${i}` : undefined}
        onChange={(e) => { onTexto(e.target.value); setCursor(e.target.selectionStart ?? e.target.value.length); setCerrado(false); }} onKeyUp={mover} onClick={mover} onKeyDown={tecla} onPaste={pegar} onBlur={() => setCerrado(true)} onFocus={() => setCerrado(false)} />
      {abierto && createPortal(
        <div ref={pop} id={idLista} role="listbox" aria-label="Qué vincular" className="popover eq-buscar" style={style} onMouseDown={(e) => e.preventDefault()}>
          {lista.map((x, j) => <button key={`${x.tipo}${x.registro ?? x.documento}`} id={`${idLista}-${j}`} type="button" role="option" aria-selected={j === i} className={`opt${j === i ? ' on' : ''}`} tabIndex={-1} onMouseEnter={() => setI(j)} onClick={() => elegir(x)}><Icon name={iconoDe(x)} size={15} /><span className="grow ellipsis">{x.nombre}</span>{x.detalle && <span className="small muted ellipsis">{x.detalle}</span>}</button>)}
          {!lista.length && (q.length < 2 || hay?.q === q ? <div className="small muted">{q.length < 2 ? 'Escribí el nombre de un pedido, negocio, empresa, contacto o documento' : `No hay nada con «${q}»`}</div> : <Cargando chico texto="Buscando…" />)}
        </div>, document.body)}
    </>
  );
}

// Lo elegido que todavía no se guardó. A un link se le cambia el nombre ahí mismo: el título de verdad no se puede leer.
export function usePendientes(yaHay = 0) {
  const [ps, setPs] = useState<Pendiente[]>([]), toast = useToast(), lugar = useRef(0);
  lugar.current = MAX_VINCULOS - yaHay - ps.length;
  const sumar = (p: Pendiente) => { if (ps.some((x) => x.clave === p.clave)) return; if (lugar.current <= 0) return toast(`Se vinculan hasta ${MAX_VINCULOS} cosas.`, true); setPs((a) => [...a, p]); };
  const archivos = (fs: File[]) => {
    const pesados = fs.filter((f) => f.size > MAX_MB * 1024 * 1024), sirven = fs.filter((f) => f.size && !pesados.includes(f));
    if (pesados.length) toast(`${pesados.map((f) => `«${f.name}»`).join(', ')}: pesa más de ${MAX_MB} MB. Pegá el link de Drive.`, true);
    else if (sirven.length > lugar.current) toast(`Se vinculan hasta ${MAX_VINCULOS} cosas.`, true);
    setPs((a) => [...a, ...sirven.slice(0, Math.max(0, lugar.current)).map((f) => ({ clave: `${f.name}-${f.size}-${f.lastModified}`, tipo: 'archivo' as const, nombre: f.name || 'Foto', archivo: f })).filter((p) => !a.some((x) => x.clave === p.clave))]);
  };
  const chips = !!ps.length && (
    <div className="eq-vs">{ps.map((p) => (
      <span key={p.clave} className="eq-v"><Icon name={iconoDe(p)} size={13} />
        {p.tipo === 'link' ? <input value={p.nombre} aria-label="Nombre del link" title="Cambiale el nombre" maxLength={120} size={Math.max(8, Math.min(34, p.nombre.length + 1))} onChange={(e) => setPs(ps.map((x) => (x === p ? { ...x, nombre: e.target.value } : x)))} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} />
          : <span className="ellipsis">{p.nombre}</span>}{p.archivo && <span className="muted">{pesoLindo(p.archivo.size)}</span>}
        <button type="button" title="Sacar" aria-label={`Sacar ${p.nombre}`} onClick={() => setPs(ps.filter((x) => x !== p))}><Icon name="x" size={12} /></button></span>))}</div>
  );
  return { ps, sumar, archivos, chips, vaciar: () => setPs([]) };
}
export function BotonArchivo({ onArchivos }: { onArchivos: (fs: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return <><BotonIcono icono="clip" titulo="Adjuntar una foto o un archivo" className="eq-clip" onClick={() => input.current?.click()} /><input ref={input} type="file" multiple hidden accept={ACEPTA} onChange={(e) => { onArchivos([...(e.target.files ?? [])]); e.target.value = ''; }} /></>;
}
export { useSoltarArchivos };

// ---------- Lo vinculado ----------

// Un vínculo. Si el texto ya nombra la ficha, muestra sus datos de hoy en vez de repetir el nombre. En la reunión se abre aparte.
function Chip({ v, texto = '', children }: { v: Vinculo; texto?: string; children?: ReactNode }) {
  const enReunion = new URLSearchParams(useLocation().search).get('t') === 'reunion', dice = v.detalle && texto.includes(v.nombre) ? v.detalle : v.nombre;
  const cont = <><Icon name={iconoDe(v)} size={13} /><span className="ellipsis">{dice}</span></>, titulo = [v.nombre, v.detalle, v.size ? pesoLindo(v.size) : ''].filter(Boolean).join(' · ');
  if (!v.url) return <span className="eq-v no" title={`${v.nombre}: no está en tu perfil`}>{cont}{children}</span>;
  if (v.tipo === 'registro' && !enReunion) return <span className="eq-v"><Link to={v.url} title={titulo}>{cont}</Link>{children}</span>;
  return <span className="eq-v"><a href={v.url} target="_blank" rel="noreferrer" title={titulo}>{cont}</a>{children}</span>;
}
// Los que no están ya en `otros`: el to-do que sale de un asunto trae los mismos, y debajo del asunto no se repiten.
const igual = (a: Vinculo, b: Vinculo) => a.tipo === b.tipo && (a.registro ? a.registro === b.registro : a.documento ? a.documento === b.documento : a.tipo === 'archivo' ? a.nombre === b.nombre && a.size === b.size : a.url === b.url);
export const sinRepetir = (vs: Vinculo[] | undefined, otros: Vinculo[] | undefined) => (otros?.length ? vs?.filter((v) => !otros.some((o) => igual(v, o))) : vs);
export const Chips = ({ vs, texto }: { vs: Vinculo[] | undefined; texto?: string }) => (vs?.length ? <div className="eq-vs">{vs.map((v) => <Chip key={v.id} v={v} texto={texto} />)}</div> : null);

// En grande, para tratarlo en la reunión: cada ficha con sus datos y las fotos a la vista.
export function VinculosGrandes({ vs }: { vs: Vinculo[] }) {
  const fotos = vs.filter((v) => v.imagen && v.url), resto = vs.filter((v) => !fotos.includes(v));
  if (!vs.length) return null;
  return (
    <>
      {resto.map((v) => <div className="eq-it eq-ficha" key={v.id}><Icon name={iconoDe(v)} size={17} /><div className="grow">{v.url ? <a className="eq-lk" href={v.url} target="_blank" rel="noreferrer">{v.nombre}</a> : <span title="No está en tu perfil">{v.nombre}</span>}{v.detalle && <div className="small muted">{v.detalle}</div>}</div></div>)}
      {!!fotos.length && <div className="eq-it eq-fotos">{fotos.map((v) => <a key={v.id} href={v.url!} target="_blank" rel="noreferrer" title={v.nombre}><img src={v.url!} alt={v.nombre} loading="lazy" /></a>)}</div>}
    </>
  );
}

// Sumar o sacar vínculos de algo que ya está anotado. Da las tres piezas para que cada renglón las ponga en su lugar.
export function useVinculos({ cosa, id, vs, texto, hacer, puede = true, arriba }: { cosa: CosaEos; id: number; vs: Vinculo[] | undefined; texto: string; hacer: Hacer; puede?: boolean; arriba?: Vinculo[] }) {
  const [abierto, setAbierto] = useState(false);
  return {
    chips: !abierto && <Chips vs={sinRepetir(vs, arriba)} texto={texto} />,
    boton: puede && <BotonIcono icono={ICONO.vincular} titulo="Vincular" chico aria-expanded={abierto} className="eq-vincular" onClick={() => setAbierto(!abierto)} />,
    edicion: puede && abierto && <Editar cosa={cosa} id={id} vs={vs ?? []} hacer={hacer} cerrar={() => setAbierto(false)} />,
  };
}
export function Editar({ cosa, id, vs, hacer, cerrar }: { cosa: CosaEos; id: number; vs: Vinculo[]; hacer: Hacer; cerrar?: () => void }) {
  const [texto, setTexto] = useState(''), [va, setVa] = useState(false);
  const correr = async (f: () => Promise<unknown>) => { setVa(true); await f(); setVa(false); };
  const sumar = (p: Pendiente) => void correr(() => hacer('POST', '/eos/vinculos', { cosa, id, vinculos: paraMandar([p]) }));
  const archivos = (fs: File[]) => void correr(() => subir(fs.map((f) => ({ clave: f.name, tipo: 'archivo', nombre: f.name, archivo: f })), cosa, id, hacer));
  const { encima, props } = useSoltarArchivos(archivos);
  return (
    <div className={`eq-it eq-envuelve eq-editar${encima ? ' encima' : ''}`} {...props} aria-busy={va}>
      <CampoVinculos solo foco que="Buscá o pegá un link" dice="Buscá un pedido, negocio, empresa, contacto o documento, o pegá un link" texto={texto} onTexto={setTexto} onElegir={(p) => { setTexto(''); sumar(p); }} />
      <BotonArchivo onArchivos={archivos} />{cerrar && <button type="button" className="btn sm" onClick={cerrar}>Listo</button>}
      {!!vs.length && <div className="eq-vs eq-todo">{vs.map((v) => <Chip key={v.id} v={v}>{v.tipo === 'link' && <Renombrar v={v} hacer={hacer} />}<button type="button" title="Sacar" aria-label={`Sacar ${v.nombre}`} disabled={va} onClick={() => void correr(() => hacer('DELETE', `/eos/vinculos/${v.id}`))}><Icon name="x" size={12} /></button></Chip>)}</div>}
    </div>
  );
}
const Renombrar = ({ v, hacer }: { v: Vinculo; hacer: Hacer }) => <button type="button" title="Cambiar el nombre" aria-label={`Cambiar el nombre de ${v.nombre}`} onClick={() => { const nombre = window.prompt('Nombre del link', v.nombre)?.trim(); if (nombre && nombre !== v.nombre) void hacer('PATCH', `/eos/vinculos/${v.id}`, { nombre }); }}><Icon name="edit" size={12} /></button>;
