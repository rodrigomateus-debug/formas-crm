import { EMPRESA } from '../../../src/empresa';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSalidaMarketing } from './useSalidaMarketing';
import { Link, useNavigate } from 'react-router-dom';
import { DndContext, DragOverlay, PointerSensor, pointerWithin, type CollisionDetection, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent, type DragStartEvent } from '@dnd-kit/core';
import { http, Icon, Cargando, useMeta, useToast, useDebounced, achicarImagen } from '../lib';
import { Modal, RecordPicker } from '../components';
import { Select } from '../Select';

// Email marketing, parte 4.2 (docs/EMAIL-MARKETING.md): el editor de mails de arrastrar y soltar.
//
// Tres columnas: a la izquierda la paleta (bloques y secciones prearmadas), en el medio el mail como se va a ver, donde se
// arrastra y se suelta, y a la derecha el panel del elemento elegido (Contenido y Estilo) con la revisión del servidor.
// El lienzo es una aproximación para editar; la vista previa real (el HTML que sale) la arma el servidor y se abre con
// «Vista previa». El encabezado con el logo y el pie legal los pone el Hub: se ven, pero no se mueven ni se borran.
//
// El arrastre es de dnd-kit (@dnd-kit/core, MIT). Nada cambia mientras se arrastra: el movimiento se aplica al soltar, así
// deshacer lo vuelve atrás en un paso.

// ---------- Tipos (los mismos que src/worker/plantillas.ts) ----------

export type Tipo = 'titulo' | 'texto' | 'imagen' | 'boton' | 'productos' | 'catalogo' | 'firma' | 'separador' | 'espaciador' | 'redes' | 'destacado' | 'video' | 'tabla';
type Alinear = 'left' | 'center' | 'right';
type Ver = 'todos' | 'pc' | 'movil';
interface Producto { src: string; alt?: string; nombre: string; detalle?: string; url: string }
export interface Bloque {
  tipo: Tipo; texto?: string; src?: string; alt?: string; url?: string; items?: Producto[]; documento_id?: number; titulo?: string; boton?: string;
  alto?: number; links?: Array<{ red: string; url: string }>; codigo?: string; filas?: string[][]; encabezado?: boolean;
  estilo?: { alinear?: Alinear; color?: string; tam?: number; fondo?: string }; movil?: { alinear?: Alinear; tam?: number }; ver?: Ver; si?: Si;
}
// Parte 4.6: mostrar solo a algunos contactos según sus datos (plantillas.ts, cumple()).
export interface Si { campo: 'nombre' | 'empresa' | 'comercial' | 'base'; op: 'tiene' | 'no_tiene' | 'es' | 'no_es'; valor?: string }
const BASES_SI: Array<[string, string]> = [['cliente', 'es cliente'], ['suscripcion', 'se suscribió'], ['presupuesto', 'pidió presupuesto'], ['evento', 'vino de un evento o feria'], ['manual', 'fue dado de alta a mano']];
const OPCIONES_SI: Array<[string, string]> = [
  ['', 'A todos'],
  ['empresa:tiene', 'Solo si tiene empresa'], ['empresa:no_tiene', 'Solo si no tiene empresa'],
  ['nombre:tiene', 'Solo si tiene nombre'], ['nombre:no_tiene', 'Solo si no tiene nombre'],
  ['comercial:tiene', 'Solo si tiene comercial'], ['comercial:no_tiene', 'Solo si no tiene comercial'],
  ...BASES_SI.flatMap(([k, l]): Array<[string, string]> => [[`base:es:${k}`, `Solo si ${l}`], [`base:no_es:${k}`, `Solo si no ${l}`]]),
];
const claveSi = (si?: Si) => !si ? '' : [si.campo, si.op, si.valor].filter(Boolean).join(':');
export const textoSi = (si?: Si) => OPCIONES_SI.find(([k]) => k === claveSi(si))?.[1] ?? '';
function MostrarA({ value, onChange, disabled }: { value?: Si; onChange: (v: Si | undefined) => void; disabled?: boolean }) {
  return <Select className="input sm" disabled={disabled} value={claveSi(value)} aria-label="A quién se le muestra" onChange={(e) => {
    const [campo, op, valor] = e.target.value.split(':');
    onChange(campo ? { campo: campo as Si['campo'], op: op as Si['op'], ...(valor ? { valor } : {}) } : undefined);
  }}>{OPCIONES_SI.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>;
}
export interface Seccion { tipo: 'seccion'; columnas: Array<{ bloques: Bloque[] }>; anchos?: number[]; estilo?: { fondo?: string; espacio?: number }; movil?: { invertir?: boolean }; ver?: Ver; si?: Si;
  guardada?: { id: number; version: number } }
export interface Plantilla { id?: number; nombre: string; asunto: string; preheader: string; bloques: Array<Bloque | Seccion>; secciones?: Seccion[]; updated_at?: string; quien?: string | null }
interface Doc { nombre: string; asunto: string; preheader: string; secciones: Seccion[] }
interface Vista { asunto: string; preheader: string; html: string; texto: string; kb: number; max_kb?: number; errores: string[]; avisos: string[]; riesgo?: string[];
  ocultos?: number; condiciones?: Array<{ donde: string; condicion: string }>; datos?: Record<string, string | null> }

const MARCA = { navy: EMPRESA.colores.principal, verde: EMPRESA.colores.acento, texto: '#1f2333', suave: '#5b6070', fondo: '#f2f3f7', linea: '#e3e5ec' };
// Parte 4.5: la marca que carga Admin (src/worker/plantillas.ts). El lienzo la usa para parecerse al mail que sale.
export interface Marca { principal: string; acento: string; texto: string; fondo: string; boton: string; boton_texto: string; redondeo: number;
  encabezado: 'color' | 'blanco'; logo_claro: string; logo_color: string }
export const MARCA_DEFAULT: Marca = { principal: MARCA.navy, acento: MARCA.verde, texto: MARCA.texto, fondo: MARCA.fondo, boton: EMPRESA.colores.boton, boton_texto: '#ffffff', redondeo: 8,
  encabezado: 'color', logo_claro: '', logo_color: '' };
const MarcaCtx = createContext<Marca>(MARCA_DEFAULT);
// Las secciones guardadas del equipo (src/worker/secciones.ts).
export interface Guardada { id: number; nombre: string; seccion: Seccion; version: number; sincronizada: boolean; quien: string | null; updated_at: string; usos: number }
const sinRef = (s: Seccion) => { const { guardada: _g, ...r } = s; return JSON.stringify(r); };
const copiaDe = (g: Guardada): Seccion => ({ ...clon(g.seccion), ...(g.sincronizada ? { guardada: { id: g.id, version: g.version } } : {}) });
const PALETA = [EMPRESA.colores.principal, EMPRESA.colores.acento, '#1f2333', '#5b6070', '#f2f3f7', EMPRESA.colores.suave, '#e8e8ff', '#fff4d6', '#ffffff'];
const REDES: Record<string, string> = { instagram: 'Instagram', linkedin: 'LinkedIn', facebook: 'Facebook', whatsapp: 'WhatsApp', youtube: 'YouTube', web: 'Sitio web' };
const EJEMPLO: Record<string, string> = { nombre: 'Lucía', apellido: 'Pérez', empresa: 'Acme S.A.', comercial: 'Martina Gómez' };
const VARIABLES: Array<[string, string]> = [['{{nombre|Hola}}', 'Nombre'], ['{{apellido|}}', 'Apellido'], ['{{empresa}}', 'Empresa'], ['{{comercial}}', 'Comercial']];

export const BLOQUES: Array<[Tipo, string, string]> = [
  ['titulo', 'Título', 'edit'], ['texto', 'Texto', 'note'], ['imagen', 'Imagen', 'image'], ['boton', 'Botón', 'external'],
  ['destacado', 'Destacado', 'star'], ['productos', 'Productos', 'bag'], ['catalogo', 'Catálogo', 'boceto'], ['video', 'Video', 'eye'],
  ['tabla', 'Tabla', 'table'], ['redes', 'Redes', 'at'], ['firma', 'Firma', 'contact'], ['separador', 'Separador', 'menu'], ['espaciador', 'Espacio', 'updown'],
];
export const NOMBRE = Object.fromEntries(BLOQUES.map(([k, l]) => [k, l])) as Record<Tipo, string>;
const SOLO_UNA_COLUMNA: Tipo[] = ['productos', 'catalogo'];
const TAM: Partial<Record<Tipo, [number, number, number]>> = { titulo: [18, 40, 24], texto: [12, 22, 16] };

export const nuevo = (tipo: Tipo): Bloque => {
  switch (tipo) {
    case 'titulo': return { tipo, texto: 'Un título' };
    case 'texto': return { tipo, texto: 'Contá acá la novedad.' };
    case 'imagen': return { tipo, src: '', alt: '', url: '' };
    case 'boton': return { tipo, texto: 'Ver más', url: 'https://formas.ar' };
    case 'productos': return { tipo, items: [{ src: '', nombre: '', detalle: '', url: 'https://' }, { src: '', nombre: '', detalle: '', url: 'https://' }] };
    case 'catalogo': return { tipo, documento_id: 0, titulo: '', texto: '', boton: 'Ver el catálogo' };
    case 'espaciador': return { tipo, alto: 24 };
    case 'redes': return { tipo, links: [{ red: 'instagram', url: 'https://www.instagram.com/' }, { red: 'linkedin', url: 'https://www.linkedin.com/company/' }, { red: 'web', url: 'https://formas.ar' }] };
    case 'destacado': return { tipo, titulo: '10% en tu primer pedido', texto: 'Usá este código hasta el 31/12.', codigo: 'FORMAS10' };
    case 'video': return { tipo, src: '', alt: '', url: 'https://' };
    case 'tabla': return { tipo, encabezado: true, filas: [['Producto', 'Mínimo', 'Entrega'], ['Termo', '50', '15 días']] };
    default: return { tipo };
  }
};
const unaColumna = (b: Bloque[]): Seccion => ({ tipo: 'seccion', columnas: [{ bloques: b }] });
const seccionDe = (anchos: number[], bloques?: Bloque[][]): Seccion => ({ tipo: 'seccion', columnas: anchos.map((_, i) => ({ bloques: bloques?.[i] ?? [] })), ...(anchos.length > 1 ? { anchos } : {}) });
const PREARMADAS: Array<{ nombre: string; anchos: number[]; arma?: () => Seccion }> = [
  { nombre: '1 columna', anchos: [100] },
  { nombre: '2 columnas', anchos: [50, 50] },
  { nombre: '3 columnas', anchos: [33, 34, 33] },
  { nombre: '4 columnas', anchos: [25, 25, 25, 25] },
  { nombre: 'Imagen + texto', anchos: [40, 60], arma: () => ({ ...seccionDe([40, 60], [[nuevo('imagen')], [{ tipo: 'titulo', texto: 'Novedad', estilo: { tam: 20 } }, nuevo('texto'), nuevo('boton')]]), movil: {} }) },
  { nombre: 'Texto + imagen', anchos: [60, 40], arma: () => ({ ...seccionDe([60, 40], [[{ tipo: 'titulo', texto: 'Novedad', estilo: { tam: 20 } }, nuevo('texto'), nuevo('boton')], [nuevo('imagen')]]), movil: { invertir: true } }) },
  { nombre: 'Tres beneficios', anchos: [33, 34, 33], arma: () => seccionDe([33, 34, 33], [0, 1, 2].map(() => [{ tipo: 'titulo', texto: 'Beneficio', estilo: { tam: 18, alinear: 'center' } }, { tipo: 'texto', texto: 'Una línea que lo explique.', estilo: { tam: 14, alinear: 'center' } }])) },
  { nombre: 'Cupón', anchos: [100], arma: () => ({ ...unaColumna([nuevo('destacado')]), estilo: { espacio: 8 } }) },
];
const ANCHOS: Record<number, number[][]> = { 1: [[100]], 2: [[50, 50], [33, 67], [67, 33], [40, 60], [60, 40]], 3: [[33, 34, 33], [25, 50, 25], [50, 25, 25]], 4: [[25, 25, 25, 25]] };

// Lo que se manda al servidor: una sección de una columna sin nada propio vuelve a ser un bloque suelto, como en la parte 4.
function compactar(ss: Seccion[]): Array<Bloque | Seccion> {
  return ss.flatMap((s): Array<Bloque | Seccion> => {
    const simple = s.columnas.length === 1 && !s.guardada && !s.estilo?.fondo && s.estilo?.espacio === undefined && (!s.ver || s.ver === 'todos') && !s.movil?.invertir;
    return simple ? s.columnas[0].bloques : [s];
  });
}
const aDoc = (p: Plantilla): Doc => ({ nombre: p.nombre, asunto: p.asunto, preheader: p.preheader,
  secciones: p.secciones ?? p.bloques.map((f) => ((f as Seccion).tipo === 'seccion' ? (f as Seccion) : unaColumna([f as Bloque]))) });
const clon = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

// ---------- Historial (deshacer y rehacer) ----------

// Los cambios seguidos del mismo campo (tipear) se juntan en un solo paso.
function useHistorial<T>(inicial: T) {
  const [h, setH] = useState({ pasado: [] as T[], actual: inicial, futuro: [] as T[] });
  const ultimo = useRef({ clave: '', t: 0 });
  const set = useCallback((fn: (v: T) => T, clave = '') => {
    setH((x) => {
      const ahora = Date.now();
      const juntar = clave && clave === ultimo.current.clave && ahora - ultimo.current.t < 1000;
      ultimo.current = { clave, t: ahora };
      const nuevoActual = fn(x.actual);
      return { pasado: juntar ? x.pasado : [...x.pasado.slice(-80), x.actual], actual: nuevoActual, futuro: [] };
    });
  }, []);
  const deshacer = useCallback(() => setH((x) => (x.pasado.length ? { pasado: x.pasado.slice(0, -1), actual: x.pasado[x.pasado.length - 1], futuro: [x.actual, ...x.futuro] } : x)), []);
  const rehacer = useCallback(() => setH((x) => (x.futuro.length ? { pasado: [...x.pasado, x.actual], actual: x.futuro[0], futuro: x.futuro.slice(1) } : x)), []);
  return { v: h.actual, set, deshacer, rehacer, puedeDeshacer: h.pasado.length > 0, puedeRehacer: h.futuro.length > 0 };
}

// ---------- Selección ----------

type Sel = null | { s: number } | { s: number; c: number; k: number };
const esBloqueSel = (x: Sel): x is { s: number; c: number; k: number } => !!x && 'k' in x;

// El número de bloque que usa el servidor en sus mensajes («Bloque 3: …»): de arriba abajo e izquierda a derecha.
function ubicarBloque(ss: Seccion[], n: number): Sel {
  let i = 0;
  for (let s = 0; s < ss.length; s++) for (let c = 0; c < ss[s].columnas.length; c++) for (let k = 0; k < ss[s].columnas[c].bloques.length; k++) if (++i === n) return { s, c, k };
  return null;
}

// ---------- El editor ----------

export function EditorMail({ inicial }: { inicial: Plantilla }) {
  const { meta } = useMeta();
  const toast = useToast();
  const nav = useNavigate();
  const puede = meta.me.role !== 'viewer';
  const [id, setId] = useState(inicial.id);
  const doc = useHistorial<Doc>(aDoc(inicial));
  const d = doc.v;
  const [sel, setSel] = useState<Sel>(null);
  const [modo, setModo] = useState<'pc' | 'movil'>('pc');
  const [arrastrando, setArrastrando] = useState<string | null>(null);
  const [previa, setPrevia] = useState(false);
  const [historial, setHistorial] = useState(false);
  const [iaMail, setIaMail] = useState(() => !inicial.id && new URLSearchParams(window.location.search).has('ia'));
  const [guardado, setGuardado] = useState<{ json: string; at: Date | null }>({ json: JSON.stringify(aDoc(inicial)), at: null });
  const [guardando, setGuardando] = useState(false);
  const json = JSON.stringify(d);
  const cambio = json !== guardado.json;

  // La revisión del servidor (los mismos controles que al guardar).
  const pedido = useDebounced(JSON.stringify({ asunto: d.asunto, preheader: d.preheader, bloques: compactar(d.secciones) }), 600);
  const [vista, setVista] = useState<Vista | null>(null);
  useEffect(() => {
    let vivo = true;
    http<Vista>('POST', '/marketing/plantillas/vista-previa', JSON.parse(pedido)).then((v) => vivo && setVista(v), () => undefined);
    return () => { vivo = false; };
  }, [pedido]);

  const ctxIA: Contexto = useMemo(() => JSON.parse(pedido), [pedido]);

  // Parte 4.5: la marca (para el lienzo) y las secciones guardadas del equipo.
  const [marca, setMarca] = useState<Marca>(MARCA_DEFAULT);
  useEffect(() => { http<{ marca: Marca }>('GET', '/marketing/marca').then((r) => setMarca(r.marca), () => undefined); }, []);
  const [equipo, setEquipo] = useState<Guardada[]>([]);
  const cargarEquipo = useCallback(() => http<{ secciones: Guardada[] }>('GET', '/marketing/secciones').then((r) => setEquipo(r.secciones), () => undefined), []);
  useEffect(() => { cargarEquipo(); }, [cargarEquipo]);
  // Secciones sincronizadas con una versión nueva en el equipo: se avisan arriba del mail y en su panel.
  const viejas = d.secciones.map((x, i) => ({ x, i, g: x.guardada ? equipo.find((g) => g.id === x.guardada!.id) : undefined }))
    .filter(({ x, g }) => g && g.version > x.guardada!.version);
  const reRiesgo = useMemo(() => regexRiesgo(vista?.riesgo), [vista?.riesgo?.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps

  const cambiar = (fn: (x: Doc) => void, clave = '') => doc.set((x) => { const y = clon(x); fn(y); return y; }, clave);
  const setBloque = (s: number, c: number, k: number, fn: (b: Bloque) => void, clave = '') => cambiar((x) => fn(x.secciones[s].columnas[c].bloques[k]), clave);

  const guardar = useCallback(async (auto = false) => {
    if (!puede) return;
    const actual = JSON.parse(json) as Doc;
    if (!actual.nombre.trim()) { if (!auto) toast('Ponele un nombre a la plantilla.', true); return; }
    setGuardando(true);
    try {
      const body = { nombre: actual.nombre, asunto: actual.asunto, preheader: actual.preheader, bloques: compactar(actual.secciones) };
      const r = await http<Plantilla>(id ? 'PUT' : 'POST', id ? `/marketing/plantillas/${id}` : '/marketing/plantillas', body);
      setGuardado({ json, at: new Date() });
      if (!id) { setId(r.id); nav(`/marketing/plantillas/${r.id}`, { replace: true }); }
      if (!auto) toast('Plantilla guardada');
    } catch (e) { toast((e as Error).message, true); }
    setGuardando(false);
  }, [json, id, puede, nav, toast]);

  // Guardado automático: una plantilla ya creada se guarda sola a los 3 segundos de dejar de editar, si no tiene errores.
  const quieto = useDebounced(json, 3000);
  useEffect(() => {
    if (id && puede && !guardando && cambio && quieto === json && vista && !vista.errores.length && pedido === JSON.stringify({ asunto: d.asunto, preheader: d.preheader, bloques: compactar(d.secciones) })) guardar(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quieto, vista]);

  // Atajos: deshacer, rehacer y borrar lo elegido (fuera de los campos de texto, donde manda el navegador).
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); doc.deshacer(); }
      else if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) { e.preventDefault(); doc.rehacer(); }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && sel && puede) { e.preventDefault(); quitar(sel); }
      else if (e.key === 'Escape') setSel(null);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });
  useSalidaMarketing(cambio);

  function quitar(x: Sel) {
    if (!x) return;
    cambiar((y) => {
      if (esBloqueSel(x)) {
        const col = y.secciones[x.s].columnas[x.c];
        col.bloques.splice(x.k, 1);
        if (y.secciones[x.s].columnas.length === 1 && !col.bloques.length) y.secciones.splice(x.s, 1);
      } else y.secciones.splice(x.s, 1);
    });
    setSel(null);
  }
  function duplicar(x: Sel) {
    if (!x) return;
    cambiar((y) => {
      if (esBloqueSel(x)) { const bs = y.secciones[x.s].columnas[x.c].bloques; bs.splice(x.k + 1, 0, clon(bs[x.k])); }
      else y.secciones.splice(x.s + 1, 0, clon(y.secciones[x.s]));
    });
  }
  function moverSeccion(s: number, dir: number) {
    if (s + dir < 0 || s + dir >= d.secciones.length) return;
    cambiar((y) => { const [x] = y.secciones.splice(s, 1); y.secciones.splice(s + dir, 0, x); });
    setSel({ s: s + dir });
  }
  // Tocar un bloque de la paleta lo agrega: en la columna elegida, o al final del mail.
  function agregar(tipo: Tipo) {
    if (!puede) return;
    if (sel && esBloqueSel(sel)) {
      if (SOLO_UNA_COLUMNA.includes(tipo) && d.secciones[sel.s].columnas.length > 1) { toast(`${NOMBRE[tipo]} va en una sección de una sola columna.`, true); return; }
      cambiar((y) => { y.secciones[sel.s].columnas[sel.c].bloques.splice(sel.k + 1, 0, nuevo(tipo)); });
      setSel({ ...sel, k: sel.k + 1 });
    } else {
      cambiar((y) => { y.secciones.push(unaColumna([nuevo(tipo)])); });
      setSel({ s: d.secciones.length, c: 0, k: 0 });
    }
  }
  function agregarGuardada(g: Guardada) {
    if (!puede) return;
    const donde = sel ? sel.s + 1 : d.secciones.length;
    cambiar((y) => { y.secciones.splice(donde, 0, copiaDe(g)); });
    setSel({ s: donde });
  }
  // Traer la versión nueva de una sección del equipo (se ve antes en el panel; Ctrl+Z la deshace).
  function actualizarDesdeEquipo(idxs: number[]) {
    cambiar((y) => { for (const i of idxs) { const g = equipo.find((e) => e.id === y.secciones[i].guardada?.id); if (g) y.secciones[i] = copiaDe(g); } });
  }
  async function guardarEnEquipo(i: number, nombre: string, sincronizada: boolean) {
    try {
      const g = await http<Guardada>('POST', '/marketing/secciones', { nombre, sincronizada, seccion: d.secciones[i] });
      if (g.sincronizada) cambiar((y) => { y.secciones[i].guardada = { id: g.id, version: g.version }; });
      await cargarEquipo();
      toast(`«${g.nombre}» quedó en Secciones del equipo`);
    } catch (e) { toast((e as Error).message, true); }
  }
  async function subirCambiosAlEquipo(i: number) {
    const ref = d.secciones[i].guardada; if (!ref) return;
    try {
      const g = await http<Guardada>('PUT', `/marketing/secciones/${ref.id}`, { seccion: d.secciones[i] });
      cambiar((y) => { y.secciones[i].guardada = { id: g.id, version: g.version }; });
      await cargarEquipo();
      toast(g.usos > 1 ? `Listo: las otras ${g.usos - 1} plantillas que la usan van a ver el aviso para actualizarla` : 'Listo: la sección del equipo quedó actualizada');
    } catch (e) { toast((e as Error).message, true); }
  }

  // Parte 4.4: lo que arma la IA entra como cualquier otro cambio (Ctrl+Z lo deshace).
  function agregarSeccionIA(s: Seccion) {
    if (!puede) return;
    const donde = sel ? sel.s + 1 : d.secciones.length;
    cambiar((y) => { y.secciones.splice(donde, 0, clon(s)); });
    setSel({ s: donde });
  }
  function usarPropuesta(p: PropuestaIA) {
    cambiar((y) => { y.secciones = clon(p.secciones); y.asunto = p.asunto; y.preheader = p.preheader; if (!y.nombre.trim()) y.nombre = p.nombre; });
    setSel(null); setIaMail(false);
    toast('Listo: revisá el mail y completá lo que marca la revisión');
  }
  function agregarSeccion(i: number) {
    if (!puede) return;
    const p = PREARMADAS[i];
    cambiar((y) => { y.secciones.push(p.arma ? p.arma() : seccionDe(p.anchos)); });
    setSel({ s: d.secciones.length });
  }

  // ---------- Arrastrar y soltar ----------

  const sensores = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const alEmpezar = (e: DragStartEvent) => {
    const a = e.active.data.current as Origen;
    setArrastrando(a.origen === 'paleta' ? NOMBRE[a.tipo] : a.origen === 'prearmada' ? PREARMADAS[a.i].nombre : a.origen === 'guardada' ? (equipo.find((g) => g.id === a.id)?.nombre ?? 'Sección') : a.origen === 'seccion' ? 'Sección' : NOMBRE[d.secciones[a.s].columnas[a.c].bloques[a.k].tipo]);
  };
  const alSoltar = (e: DragEndEvent) => {
    setArrastrando(null);
    if (!e.over || !puede) return;
    const a = e.active.data.current as Origen;
    const z = e.over.data.current as Destino;
    const tipoQueVa = a.origen === 'paleta' ? a.tipo : a.origen === 'bloque' ? d.secciones[a.s].columnas[a.c].bloques[a.k].tipo : null;
    if (z.zona === 'col' && tipoQueVa && SOLO_UNA_COLUMNA.includes(tipoQueVa) && d.secciones[z.s].columnas.length > 1) {
      toast(`${NOMBRE[tipoQueVa]} va en una sección de una sola columna.`, true); return;
    }
    if (z.zona === 'col' && (a.origen === 'seccion' || a.origen === 'prearmada' || a.origen === 'guardada')) return;
    let nuevaSel: Sel = null;
    cambiar((y) => {
      // Se marca lo que se mueve con null, se inserta en el destino y después se limpian los null: así los índices del
      // destino siguen valiendo aunque el origen esté antes en la misma columna o sección.
      const ss = y.secciones as Array<Seccion | null>;
      let bloque: Bloque | null = null;
      let seccion: Seccion | null = null;
      const fuente = a.origen === 'bloque' ? ss[a.s] : null;
      if (a.origen === 'paleta') bloque = nuevo(a.tipo);
      else if (a.origen === 'prearmada') { const p = PREARMADAS[a.i]; seccion = p.arma ? p.arma() : seccionDe(p.anchos); }
      else if (a.origen === 'guardada') { const g = equipo.find((e) => e.id === a.id); if (!g) return; seccion = copiaDe(g); }
      else if (a.origen === 'bloque') {
        const bs = ss[a.s]!.columnas[a.c].bloques as Array<Bloque | null>;
        bloque = bs[a.k]; bs[a.k] = null;
      } else { seccion = ss[a.s]; ss[a.s] = null; }
      if (z.zona === 'entre') ss.splice(z.i, 0, seccion ?? unaColumna([bloque!]));
      else (ss[z.s]!.columnas[z.c].bloques as Array<Bloque | null>).splice(z.k, 0, bloque);
      // Limpiar: sacar los null y las secciones de una columna que quedaron vacías por el movimiento.
      const marca = seccion ?? bloque;
      const limpias: Seccion[] = [];
      for (const s of ss) {
        if (!s) continue;
        s.columnas.forEach((c) => { c.bloques = c.bloques.filter(Boolean); });
        if (s === fuente && s.columnas.length === 1 && !s.columnas[0].bloques.length) continue;
        limpias.push(s);
      }
      y.secciones = limpias;
      // Elegir lo que se soltó.
      limpias.forEach((s, si) => {
        if (s === marca) nuevaSel = { s: si };
        s.columnas.forEach((c, ci) => c.bloques.forEach((b, bi) => { if (b === marca) nuevaSel = { s: si, c: ci, k: bi }; }));
      });
    });
    setSel(nuevaSel);
  };

  const bloqueSel = esBloqueSel(sel) ? d.secciones[sel.s]?.columnas[sel.c]?.bloques[sel.k] : undefined;
  const seccionSel = sel && !esBloqueSel(sel) ? d.secciones[sel.s] : undefined;
  const estado = guardando ? 'Guardando…' : !id ? 'Sin guardar' : cambio ? (vista?.errores.length ? 'Con errores: no se guarda solo' : 'Cambios sin guardar') : guardado.at ? `Guardado ${guardado.at.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}` : 'Guardado';

  const irA = (msg: string) => {
    const b = /^Bloque (\d+)/.exec(msg);
    const s = /^Sección (\d+)/.exec(msg);
    if (b) { const x = ubicarBloque(d.secciones, Number(b[1])); if (x) setSel(x); }
    else if (s) setSel({ s: Number(s[1]) - 1 });
  };

  return (
    <MarcaCtx.Provider value={marca}>
    <div className="content mkc">
      <div className="page-head">
        <div><Link to="/marketing?t=plantillas" className="small muted">← Plantillas</Link>
          <h1>{id ? d.nombre || 'Plantilla' : 'Nueva plantilla'}</h1></div>
        <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
          <span className="small muted">{estado}</span>
          {id && <button className="btn ghost" onClick={() => setHistorial(true)} title="Versiones anteriores de la plantilla">Historial</button>}
          <button className="btn" onClick={() => setPrevia(true)}><Icon name="eye" size={14} />Vista previa</button>
          {id && puede && <button className="btn ghost danger" onClick={async () => {
            if (!confirm(`¿Borrar la plantilla «${d.nombre}»?`)) return;
            try { await http('DELETE', `/marketing/plantillas/${id}`); toast('Plantilla borrada'); nav('/marketing?t=plantillas'); } catch (e) { toast((e as Error).message, true); }
          }}><Icon name="trash" size={14} />Borrar</button>}
          {puede && <button className="btn primary" disabled={guardando || (!cambio && !!id)} onClick={() => guardar()}>Guardar</button>}
        </div>
      </div>
      <DndContext sensors={sensores} collisionDetection={colision} onDragStart={alEmpezar} onDragEnd={alSoltar} onDragCancel={() => setArrastrando(null)}>
        <div className={`mkc-grilla${arrastrando ? ' arrastrando' : ''}`}>
          {puede && <Paleta onBloque={agregar} onSeccion={agregarSeccion} equipo={equipo} onGuardada={agregarGuardada} ctx={ctxIA} onSeccionIA={agregarSeccionIA} onMailEntero={() => setIaMail(true)} />}
          <div className="mkc-centro">
            <div className="mkc-barra row" style={{ gap: 6 }}>
              <button type="button" className={`chip${modo === 'pc' ? ' on' : ''}`} onClick={() => setModo('pc')}>Computadora</button>
              <button type="button" className={`chip${modo === 'movil' ? ' on' : ''}`} onClick={() => setModo('movil')}>Celular</button>
              <span className="grow" />
              <button className="btn sm ghost icon" disabled={!doc.puedeDeshacer} onClick={doc.deshacer} title="Deshacer (Ctrl+Z)" aria-label="Deshacer"><Icon name="undo" size={15} /></button>
              <button className="btn sm ghost icon" disabled={!doc.puedeRehacer} onClick={doc.rehacer} title="Rehacer (Ctrl+Shift+Z)" aria-label="Rehacer"><span style={{ display: 'inline-flex', transform: 'scaleX(-1)' }}><Icon name="undo" size={15} /></span></button>
            </div>
            {viejas.length > 0 && <div className="mkc-aviso-equipo small">
              <span className="grow">{viejas.length === 1 ? `La sección del equipo «${viejas[0].g!.nombre}» tiene una versión nueva.` : `${viejas.length} secciones del equipo tienen una versión nueva.`}</span>
              <button type="button" className="btn sm ghost" onClick={() => setSel({ s: viejas[0].i })}>Revisar</button>
              {puede && <button type="button" className="btn sm" onClick={() => actualizarDesdeEquipo(viejas.map((v) => v.i))}>Actualizar {viejas.length > 1 ? 'todas' : ''}</button>}
            </div>}
            <RiesgoCtx.Provider value={reRiesgo}>
              <Lienzo d={d} sel={sel} setSel={setSel} modo={modo} puede={puede} arrastrando={!!arrastrando}
                acciones={{ quitar, duplicar, moverSeccion }} />
            </RiesgoCtx.Provider>
          </div>
          <div className="mkc-panel stack" style={{ gap: 12 }}>
            {bloqueSel && esBloqueSel(sel)
              ? <PanelBloque key={`${sel.s}-${sel.c}-${sel.k}`} b={bloqueSel} modo={modo} puede={puede} ctx={ctxIA} onCerrar={() => setSel(null)}
                  onChange={(fn, clave) => setBloque(sel.s, sel.c, sel.k, fn, clave)} />
              : seccionSel && sel
                ? <PanelSeccion key={sel.s} s={seccionSel} puede={puede} onCerrar={() => setSel(null)} onChange={(fn, clave) => cambiar((y) => fn(y.secciones[sel.s]), clave)}
                    equipo={equipo} onGuardar={(nombre, sinc) => guardarEnEquipo(sel.s, nombre, sinc)} onSubir={() => subirCambiosAlEquipo(sel.s)} onTraer={() => actualizarDesdeEquipo([sel.s])} />
                : <PanelMail d={d} puede={puede} vista={vista} ctx={ctxIA} onChange={(x, clave) => cambiar((y) => Object.assign(y, x), clave)} />}
            <Revision vista={vista} onIr={irA} />
          </div>
        </div>
        <DragOverlay dropAnimation={null}>{arrastrando ? <div className="mkc-fantasma">{arrastrando}</div> : null}</DragOverlay>
      </DndContext>
      {iaMail && puede && <MailConIA hayContenido={d.secciones.length > 0} onUsar={usarPropuesta} onCerrar={() => setIaMail(false)} />}
      {historial && id && <Modal title="Historial de versiones" wide onClose={() => setHistorial(false)}>
        <Historial id={id} puede={puede} onUsar={(v) => { cambiar((x) => { x.nombre = v.nombre; x.asunto = v.asunto; x.preheader = v.preheader; x.secciones = v.secciones; }); setSel(null); setHistorial(false);
          toast('Volviste a esa versión. Se guarda como una versión nueva; Ctrl+Z lo deshace.'); }} />
      </Modal>}
      {previa && <Modal title="Vista previa: así sale el mail" wide onClose={() => setPrevia(false)}><VistaPrevia bloques={compactar(d.secciones)} asunto={d.asunto} preheader={d.preheader} /></Modal>}
    </div>
    </MarcaCtx.Provider>
  );
}

// Manda la punta del mouse (o del dedo): se suelta donde está el puntero, no donde cae la ficha que se arrastra.
// Si el puntero no está justo sobre una franja, vale la más cercana arriba o abajo (hasta 60 px) en esa misma vertical.
const colision: CollisionDetection = (args) => {
  const p = pointerWithin(args);
  if (p.length || !args.pointerCoordinates) return p;
  const { x, y } = args.pointerCoordinates;
  let mejor: { id: string | number; d: number } | null = null;
  for (const c of args.droppableContainers) {
    const r = args.droppableRects.get(c.id);
    if (!r || x < r.left || x > r.left + r.width) continue;
    const d = Math.min(Math.abs(y - r.top), Math.abs(y - (r.top + r.height)));
    if (d <= 60 && (!mejor || d < mejor.d)) mejor = { id: c.id, d };
  }
  return mejor ? [{ id: mejor.id, data: { droppableContainer: args.droppableContainers.find((c) => c.id === mejor!.id), value: mejor.d } }] : [];
};

type Origen = { origen: 'paleta'; tipo: Tipo } | { origen: 'prearmada'; i: number } | { origen: 'guardada'; id: number } | { origen: 'bloque'; s: number; c: number; k: number } | { origen: 'seccion'; s: number };
type Destino = { zona: 'entre'; i: number } | { zona: 'col'; s: number; c: number; k: number };

// ---------- Paleta ----------

function Arrastrable({ id, data, children, className, onClick, title }: { id: string; data: Origen; children: ReactNode; className?: string; onClick?: () => void; title?: string }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id, data });
  return <button type="button" ref={setNodeRef} {...listeners} {...attributes} className={className} onClick={onClick} title={title} style={{ opacity: isDragging ? 0.4 : 1 }}>{children}</button>;
}

function Paleta({ onBloque, onSeccion, equipo, onGuardada, ctx, onSeccionIA, onMailEntero }: { onBloque: (t: Tipo) => void; onSeccion: (i: number) => void; equipo: Guardada[]; onGuardada: (g: Guardada) => void;
  ctx: Contexto; onSeccionIA: (s: Seccion) => void; onMailEntero: () => void }) {
  const [tab, setTab] = useState<'bloques' | 'secciones' | 'ia'>('bloques');
  return (
    <div className="mkc-paleta">
      <div className="tabs" style={{ marginBottom: 8 }}>
        <button className={`tab${tab === 'bloques' ? ' on' : ''}`} onClick={() => setTab('bloques')}>Bloques</button>
        <button className={`tab${tab === 'secciones' ? ' on' : ''}`} onClick={() => setTab('secciones')}>Secciones</button>
        <button className={`tab${tab === 'ia' ? ' on' : ''}`} onClick={() => setTab('ia')}>✨ IA</button>
      </div>
      {tab === 'ia' ? <PaletaIA ctx={ctx} onSeccion={onSeccionIA} onMailEntero={onMailEntero} /> : tab === 'bloques'
        ? <div className="mkc-fichas">{BLOQUES.map(([t, l, ic]) => (
            <Arrastrable key={t} id={`pal-${t}`} data={{ origen: 'paleta', tipo: t }} className="mkc-ficha" onClick={() => onBloque(t)} title="Arrastralo al mail, o tocalo para agregarlo">
              <Icon name={ic} size={18} /><span>{l}</span>
            </Arrastrable>))}</div>
        : <>
          <div className="mkc-fichas una">{PREARMADAS.map((p, i) => (
            <Arrastrable key={p.nombre} id={`pre-${i}`} data={{ origen: 'prearmada', i }} className="mkc-ficha ancha" onClick={() => onSeccion(i)} title="Arrastrala al mail, o tocala para agregarla al final">
              <span className="mkc-mini">{p.anchos.map((a, j) => <i key={j} style={{ flex: a }} />)}</span><span>{p.nombre}</span>
            </Arrastrable>))}</div>
          <div className="small muted" style={{ margin: '12px 2px 6px', fontWeight: 600 }}>Del equipo</div>
          {equipo.length ? <div className="mkc-fichas una">{equipo.map((g) => (
            <Arrastrable key={g.id} id={`eq-${g.id}`} data={{ origen: 'guardada', id: g.id }} className="mkc-ficha ancha" onClick={() => onGuardada(g)}
              title={`${g.sincronizada ? 'Sincronizada: si alguien la cambia, avisa en las plantillas que la usan' : 'Se copia: cada plantilla la cambia por su lado'}${g.quien ? `. Última vez: ${g.quien}` : ''}`}>
              <span className="mkc-mini">{g.seccion.columnas.map((_, j) => <i key={j} style={{ flex: g.seccion.anchos?.[j] ?? 1 }} />)}</span>
              <span className="grow" style={{ textAlign: 'left' }}>{g.nombre}</span>{g.sincronizada && <span title="Sincronizada">⟳</span>}
            </Arrastrable>))}</div>
            : <p className="small muted" style={{ margin: '0 2px' }}>Elegí una sección del mail y tocá «Guardar para el equipo» para reusarla en otras plantillas.</p>}
        </>}
      {tab !== 'ia' && <p className="small muted" style={{ margin: '10px 2px 0' }}>Arrastrá al mail o tocá para agregar. Ctrl+Z deshace.</p>}
    </div>
  );
}

// ---------- Lienzo ----------

function Soltar({ id, data, vacia, children }: { id: string; data: Destino; vacia?: boolean; children?: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id, data });
  return <div ref={setNodeRef} className={`mkc-soltar${vacia ? ' vacia' : ''}${isOver ? ' sobre' : ''}`}>{children}</div>;
}

interface Acciones { quitar: (x: Sel) => void; duplicar: (x: Sel) => void; moverSeccion: (s: number, d: number) => void }

function Lienzo({ d, sel, setSel, modo, puede, arrastrando, acciones }: { d: Doc; sel: Sel; setSel: (x: Sel) => void; modo: 'pc' | 'movil'; puede: boolean; arrastrando: boolean; acciones: Acciones }) {
  const m = useContext(MarcaCtx);
  const blanca = m.encabezado === 'blanco' && !!m.logo_color;
  return (
    <div className="mkc-fondo" onClick={() => setSel(null)}>
      <div className={`mkc-mail${modo === 'movil' ? ' movil' : ''}`}>
        <div className="mkc-cabecera" style={{ background: blanca ? '#ffffff' : m.principal }}><img src={blanca ? m.logo_color : m.logo_claro || EMPRESA.logoClaro} alt={EMPRESA.nombre} /></div>
        <div className="mkc-franja" style={{ background: m.acento }} />
        <div style={{ height: 20 }} />
        {puede && <Soltar id="entre-0" data={{ zona: 'entre', i: 0 }} />}
        {d.secciones.map((s, i) => (
          <div key={i}>
            <SeccionVista s={s} i={i} sel={sel} setSel={setSel} modo={modo} puede={puede} arrastrando={arrastrando} acciones={acciones} total={d.secciones.length} />
            {puede && <Soltar id={`entre-${i + 1}`} data={{ zona: 'entre', i: i + 1 }} />}
          </div>
        ))}
        {!d.secciones.length && <div className="mkc-vacio">Arrastrá acá un bloque o una sección de la izquierda.</div>}
        <div className="mkc-pie">
          <b>Pie legal</b> · lo pone el Hub en todos los mails: quién escribe, por qué le llega, «Darme de baja» y las normas. No se edita acá.
        </div>
      </div>
    </div>
  );
}

function SeccionVista({ s, i, sel, setSel, modo, puede, arrastrando, acciones, total }: { s: Seccion; i: number; sel: Sel; setSel: (x: Sel) => void; modo: 'pc' | 'movil'; puede: boolean; arrastrando: boolean; acciones: Acciones; total: number }) {
  const elegida = !!sel && !esBloqueSel(sel) && sel.s === i;
  const drag = useDraggable({ id: `sec-${i}`, data: { origen: 'seccion', s: i } satisfies Origen, disabled: !puede });
  const anchos = s.anchos && s.anchos.length === s.columnas.length ? s.anchos : s.columnas.map(() => 100 / s.columnas.length);
  const multi = s.columnas.length > 1;
  const cols = s.columnas.map((c, ci) => ({ c, ci }));
  const orden = modo === 'movil' && s.movil?.invertir ? [...cols].reverse() : cols;
  const oculta = (modo === 'pc' && s.ver === 'movil') || (modo === 'movil' && s.ver === 'pc');
  return (
    <div ref={drag.setNodeRef} className={`mkc-seccion${elegida ? ' elegida' : ''}${oculta ? ' oculta' : ''}`} style={{ background: s.estilo?.fondo || undefined, paddingTop: s.estilo?.espacio ?? (s.estilo?.fondo ? 24 : 0), paddingBottom: s.estilo?.espacio ?? (s.estilo?.fondo ? 6 : 0), opacity: drag.isDragging ? 0.35 : undefined }}
      onClick={(e) => { e.stopPropagation(); setSel({ s: i }); }}>
      {(multi || s.estilo?.fondo || elegida || s.guardada || s.si) && <span className="mkc-etiqueta">{s.guardada ? 'Sección del equipo' : 'Sección'}{multi ? ` · ${s.columnas.length} columnas` : ''}{oculta ? ` · solo ${s.ver === 'pc' ? 'computadora' : 'celular'}` : ''}{s.si ? ` · ${textoSi(s.si).toLowerCase()}` : ''}</span>}
      {puede && <div className="mkc-herr seccion">
        <button type="button" className="mkc-asa" {...drag.listeners} {...drag.attributes} title="Arrastrar la sección" aria-label="Arrastrar la sección" onClick={(e) => e.stopPropagation()}>⠿</button>
        <button type="button" disabled={i === 0} onClick={(e) => { e.stopPropagation(); acciones.moverSeccion(i, -1); }} aria-label="Subir">↑</button>
        <button type="button" disabled={i === total - 1} onClick={(e) => { e.stopPropagation(); acciones.moverSeccion(i, 1); }} aria-label="Bajar">↓</button>
        <button type="button" onClick={(e) => { e.stopPropagation(); acciones.duplicar({ s: i }); }} title="Duplicar" aria-label="Duplicar">⧉</button>
        <button type="button" onClick={(e) => { e.stopPropagation(); acciones.quitar({ s: i }); }} title="Quitar" aria-label="Quitar"><Icon name="x" size={12} /></button>
      </div>}
      <div className={`mkc-columnas${modo === 'movil' ? ' apiladas' : ''}`} style={{ padding: multi ? '0 24px' : '0 32px' }}>
        {orden.map(({ c, ci }) => (
          <div key={ci} className={`mkc-columna${multi ? ' borde' : ''}`} style={{ flex: modo === 'movil' ? undefined : `${anchos[ci]} 1 0`, padding: multi ? '0 8px' : 0 }}>
            {c.bloques.map((b, k) => (
              <div key={k}>
                {puede && <Soltar id={`col-${i}-${ci}-${k}`} data={{ zona: 'col', s: i, c: ci, k }} />}
                <BloqueVista b={b} pos={{ s: i, c: ci, k }} sel={sel} setSel={setSel} modo={modo} puede={puede} acciones={acciones} ancho={multi ? 552 * (anchos[ci] / 100) - 16 : 536} />
              </div>
            ))}
            {puede && <Soltar id={`col-${i}-${ci}-${c.bloques.length}`} data={{ zona: 'col', s: i, c: ci, k: c.bloques.length }} vacia={!c.bloques.length}>
              {!c.bloques.length ? (arrastrando ? 'Soltá acá' : 'Columna vacía: arrastrá un bloque') : null}
            </Soltar>}
          </div>
        ))}
      </div>
    </div>
  );
}

// Parte 4.3: las palabras de riesgo que encontró la revisión se marcan en el lienzo (subrayado amarillo).
const RiesgoCtx = createContext<RegExp | null>(null);
const VOCALES: Record<string, string> = { a: '[aá]', e: '[eé]', i: '[ií]', o: '[oó]', u: '[uú]' };
function regexRiesgo(palabras: string[] | undefined) {
  const ps = (palabras ?? []).filter((w) => !w.includes('…')).map((w) => w.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[aeiou]/g, (v) => VOCALES[v]));
  return ps.length ? new RegExp(`(${ps.join('|')})`, 'gi') : null;
}
function marcarRiesgo(html: string, re: RegExp | null) {
  if (!re) return html;
  return html.split(/(<[^>]+>)/).map((x) => (x.startsWith('<') ? x : x.replace(re, '<mark class="mkc-riesgo" title="Suena a spam: mirá la revisión">$1</mark>'))).join('');
}

// Texto con **negrita**, *cursiva*, [links](https://…), listas y variables con su valor de ejemplo, para el lienzo.
const escHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function conVariablesBase(s: string) {
  return s.replace(/\{\{\s*([a-z_]+)\s*(?:\|([^}]*))?\}\}/gi, (_m, k: string, def?: string) => `<span class="mkc-var" title="{{${k}}}">${escHtml(EJEMPLO[k.toLowerCase()] ?? def ?? k)}</span>`);
}
function enLineaBase(s: string) {
  return conVariablesBase(escHtml(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, '<a>$1</a>'));
}
export function textoAHtmlBase(t: string) {
  return (t ?? '').trim().split(/\n\s*\n/).map((par) => (par.split('\n').every((l) => /^\s*[-•]\s+/.test(l))
    ? `<ul>${par.split('\n').map((l) => `<li>${enLineaBase(l.replace(/^\s*[-•]\s+/, ''))}</li>`).join('')}</ul>`
    : `<p>${enLineaBase(par).replace(/\n/g, '<br>')}</p>`)).join('');
}

function BloqueVista({ b, pos, sel, setSel, modo, puede, acciones, ancho }: { b: Bloque; pos: { s: number; c: number; k: number }; sel: Sel; setSel: (x: Sel) => void; modo: 'pc' | 'movil'; puede: boolean; acciones: Acciones; ancho: number }) {
  const elegido = esBloqueSel(sel) && sel.s === pos.s && sel.c === pos.c && sel.k === pos.k;
  const drag = useDraggable({ id: `blk-${pos.s}-${pos.c}-${pos.k}`, data: { origen: 'bloque', ...pos } satisfies Origen, disabled: !puede });
  const e = b.estilo ?? {};
  const m = modo === 'movil' ? b.movil ?? {} : {};
  const al = m.alinear ?? e.alinear;
  const tam = m.tam ?? e.tam;
  const oculto = (modo === 'pc' && b.ver === 'movil') || (modo === 'movil' && b.ver === 'pc');
  return (
    <div ref={drag.setNodeRef} {...drag.listeners} {...drag.attributes} role="button" tabIndex={0}
      className={`mkc-bloque${elegido ? ' elegido' : ''}${oculto ? ' oculto' : ''}`} style={{ textAlign: al, opacity: drag.isDragging ? 0.35 : undefined }}
      onClick={(ev) => { ev.stopPropagation(); setSel(pos); }}>
      {(oculto || b.si) && <span className="mkc-etiqueta">{[oculto ? `Solo ${b.ver === 'pc' ? 'computadora' : 'celular'}` : '', b.si ? textoSi(b.si) : ''].filter(Boolean).join(' · ')}</span>}
      {elegido && puede && <div className="mkc-herr">
        <button type="button" onClick={(ev) => { ev.stopPropagation(); acciones.duplicar(pos); }} title="Duplicar" aria-label="Duplicar">⧉</button>
        <button type="button" onClick={(ev) => { ev.stopPropagation(); acciones.quitar(pos); }} title="Quitar" aria-label="Quitar"><Icon name="x" size={12} /></button>
      </div>}
      <Contenido b={b} al={al} tam={tam} ancho={ancho} />
    </div>
  );
}

function Hueco({ texto, alto = 120 }: { texto: string; alto?: number }) {
  return <div className="mkc-hueco" style={{ height: alto }}><Icon name="image" size={20} />{texto}</div>;
}

function Contenido({ b, al, tam, ancho }: { b: Bloque; al?: Alinear; tam?: number; ancho: number }) {
  const e = b.estilo ?? {};
  const re = useContext(RiesgoCtx);
  const m = useContext(MarcaCtx);
  const conVariables = (x: string) => marcarRiesgo(conVariablesBase(x), re);
  const textoAHtml = (x: string) => marcarRiesgo(textoAHtmlBase(x), re);
  const enLinea = (x: string) => marcarRiesgo(enLineaBase(x), re);
  switch (b.tipo) {
    case 'titulo': return <h1 className="mkc-h1" style={{ fontSize: tam ?? 24, color: e.color || m.principal }} dangerouslySetInnerHTML={{ __html: conVariables(escHtml(b.texto || 'Título')) }} />;
    case 'texto': return <div className="mkc-texto" style={{ fontSize: tam ?? 16, color: e.color || m.texto }} dangerouslySetInnerHTML={{ __html: textoAHtml(b.texto || 'Texto') }} />;
    case 'imagen': return b.src ? <img src={b.src} alt={b.alt} className="mkc-img" style={{ maxWidth: ancho, marginLeft: al === 'center' || al === 'right' ? 'auto' : undefined, marginRight: al === 'center' ? 'auto' : undefined }} /> : <Hueco texto="Imagen: elegila en el panel" />;
    case 'boton': return <div style={{ textAlign: al ?? 'left' }}><span className="mkc-boton" style={{ background: e.fondo || m.boton, color: e.fondo ? '#ffffff' : m.boton_texto, borderRadius: m.redondeo }} dangerouslySetInnerHTML={{ __html: conVariables(escHtml(b.texto || 'Botón')) }} /></div>;
    case 'productos': return <div className="mkc-productos">{(b.items ?? []).map((it, i) => (
      <div key={i}>{it.src ? <img src={it.src} alt={it.alt || it.nombre} /> : <Hueco texto="Foto" alto={100} />}<b>{it.nombre || 'Producto'}</b>{it.detalle && <span>{it.detalle}</span>}</div>))}</div>;
    case 'catalogo': return <div className="mkc-caja row" style={{ gap: 14 }}><Hueco texto="Tapa" alto={110} /><div><b className="mkc-cajat">{b.titulo || 'Catálogo'}</b>{b.texto && <div className="mkc-texto" dangerouslySetInnerHTML={{ __html: textoAHtml(b.texto) }} />}<span className="mkc-boton">{b.boton || 'Ver el catálogo'}</span></div></div>;
    case 'firma': return <p className="mkc-firma"><b>Martina Gómez</b><br />{EMPRESA.nombreCompleto}<br /><u>martina@{EMPRESA.dominio}</u><br />WhatsApp +54 9 11 5555-0000<br /><span className="small muted">(el comercial de cada contacto)</span></p>;
    case 'separador': return <hr className="mkc-hr" />;
    case 'espaciador': return <div className="mkc-espacio" style={{ height: b.alto ?? 24 }} />;
    case 'redes': return <div style={{ textAlign: al ?? 'center' }}>{(b.links ?? []).map((l, i) => <span key={i} className="mkc-red">{REDES[l.red] ?? 'Red'}</span>)}</div>;
    case 'destacado': return <div className="mkc-caja" style={{ background: e.fondo || m.fondo, textAlign: al ?? 'center' }}>
      <b className="mkc-cajat" style={{ color: e.color || m.principal }} dangerouslySetInnerHTML={{ __html: conVariables(escHtml(b.titulo || 'Destacado')) }} />
      {b.texto && <div className="mkc-texto" style={{ fontSize: 15 }} dangerouslySetInnerHTML={{ __html: textoAHtml(b.texto) }} />}
      {b.codigo && <span className="mkc-codigo">{b.codigo}</span>}</div>;
    case 'video': return <div>{b.src ? <img src={b.src} alt={b.alt} className="mkc-img" /> : <Hueco texto="Miniatura del video" />}<p className="mkc-texto" style={{ textAlign: al ?? 'left', fontWeight: 600, color: m.principal, margin: '8px 0 0' }}>▶ Ver el video</p></div>;
    case 'tabla': return <table className="mkc-tabla" data-sin-orden="tabla que va adentro del mail, tal como la arma Marketing"><tbody>{(b.filas ?? []).map((f, i) => <tr key={i}>{f.map((c, j) => <td key={j} style={{ fontWeight: b.encabezado && i === 0 ? 700 : undefined, textAlign: al }} dangerouslySetInnerHTML={{ __html: enLinea(c) }} />)}</tr>)}</tbody></table>;
  }
  return null;
}

// ---------- Paneles ----------

function Cabecera({ titulo, onCerrar }: { titulo: string; onCerrar?: () => void }) {
  return <div className="row" style={{ alignItems: 'center' }}><h3 className="grow" style={{ margin: 0 }}>{titulo}</h3>
    {onCerrar && <button className="btn sm ghost icon" onClick={onCerrar} aria-label="Cerrar"><Icon name="x" size={14} /></button>}</div>;
}

function MenuVariables({ onElegir }: { onElegir: (v: string) => void }) {
  return <Select className="input sm" value="" onChange={(e) => { if (e.target.value) onElegir(e.target.value); }} aria-label="Insertar variable" style={{ width: 'auto' }}>
    <option value="">+ Variable</option>{VARIABLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
  </Select>;
}

// Un campo de una línea con el menú de variables al lado.
function CampoLinea({ value, onChange, placeholder, disabled }: { value: string; onChange: (v: string) => void; placeholder?: string; disabled?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const insertar = (v: string) => {
    const el = ref.current; const a = el?.selectionStart ?? value.length; const z = el?.selectionEnd ?? value.length;
    onChange(value.slice(0, a) + v + value.slice(z));
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(a + v.length, a + v.length); });
  };
  return <div className="row" style={{ gap: 6 }}><input ref={ref} className="input grow" disabled={disabled} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />{!disabled && <MenuVariables onElegir={insertar} />}</div>;
}

// Texto con barra: negrita, cursiva, link, lista y variables. Se guarda como **negrita**, *cursiva*, [texto](https://…) y «- ».
function TextoConBarra({ value, onChange, disabled, filas = 6 }: { value: string; onChange: (v: string) => void; disabled?: boolean; filas?: number }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const envolver = (antes: string, despues = antes, vacio = 'texto') => {
    const el = ref.current; if (!el) return;
    const a = el.selectionStart; const z = el.selectionEnd;
    const medio = value.slice(a, z) || vacio;
    onChange(value.slice(0, a) + antes + medio + despues + value.slice(z));
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(a + antes.length, a + antes.length + medio.length); });
  };
  const lista = () => {
    const el = ref.current; if (!el) return;
    const a = value.lastIndexOf('\n', el.selectionStart - 1) + 1;
    const zz = value.indexOf('\n', el.selectionEnd); const z = zz < 0 ? value.length : zz;
    const lineas = value.slice(a, z).split('\n').map((l) => (/^\s*-\s+/.test(l) ? l.replace(/^\s*-\s+/, '') : `- ${l}`));
    onChange(value.slice(0, a) + lineas.join('\n') + value.slice(z));
  };
  const link = () => {
    const url = prompt('Link (https://…)', 'https://');
    if (url) envolver('[', `](${url.trim()})`, 'texto del link');
  };
  return (
    <div className="mkc-rico">
      {!disabled && <div className="row" style={{ gap: 2 }}>
        <button type="button" className="btn sm ghost" onClick={() => envolver('**')} title="Negrita"><b>N</b></button>
        <button type="button" className="btn sm ghost" onClick={() => envolver('*')} title="Cursiva"><i>C</i></button>
        <button type="button" className="btn sm ghost" onClick={link} title="Link">Link</button>
        <button type="button" className="btn sm ghost" onClick={lista} title="Lista">• Lista</button>
        <span className="grow" />
        <MenuVariables onElegir={(v) => {
          const el = ref.current; const a = el?.selectionStart ?? value.length; const z = el?.selectionEnd ?? value.length;
          onChange(value.slice(0, a) + v + value.slice(z));
          requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(a + v.length, a + v.length); });
        }} />
      </div>}
      <textarea ref={ref} className="input" rows={filas} disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function PanelMail({ d, puede, vista, ctx, onChange }: { d: Doc; puede: boolean; vista: Vista | null; ctx: Contexto; onChange: (x: Partial<Doc>, clave: string) => void }) {
  return (
    <div className="panel panel-body stack" style={{ gap: 10 }}>
      <Cabecera titulo="El mail" />
      <label className="field">Nombre de la plantilla<input className="input" disabled={!puede} value={d.nombre} onChange={(e) => onChange({ nombre: e.target.value }, 'nombre')} placeholder="Ej.: Newsletter de diciembre" /></label>
      <div className="field">Asunto<CampoLinea disabled={!puede} value={d.asunto} onChange={(v) => onChange({ asunto: v }, 'asunto')} placeholder="Ej.: {{nombre|Hola}}, llegó el catálogo de fin de año" /></div>
      <div className="field">Preheader (lo que se ve al lado del asunto)<CampoLinea disabled={!puede} value={d.preheader} onChange={(v) => onChange({ preheader: v }, 'preheader')} /></div>
      {puede && <IAAsunto ctx={ctx} onUsar={(asunto, preheader) => onChange({ asunto, preheader }, '')} />}
      <AyudaAsunto asunto={d.asunto} preheader={d.preheader} vista={vista} />
      <p className="small muted" style={{ margin: 0 }}>Tocá un bloque o una sección del mail para cambiarlo. Las variables llevan después de la barra lo que sale si el contacto no tiene el dato.</p>
    </div>
  );
}

// Parte 4.3: ayudante de asunto. Cómo se ve en la bandeja del celular y qué cumple (lo de las palabras sale de la revisión
// del servidor, que es la misma lista que usa para avisar).
const conEjemplo = (s: string) => s.replace(/\{\{\s*([a-z_]+)\s*(?:\|([^}]*))?\}\}/gi, (_m, k: string, def?: string) => EJEMPLO[k.toLowerCase()] ?? def ?? '');
function AyudaAsunto({ asunto, preheader, vista }: { asunto: string; preheader: string; vista: Vista | null }) {
  const a = conEjemplo(asunto).trim();
  const letras = a.replace(/[^a-záéíóúñü]/gi, '');
  const emojis = a.match(/\p{Extended_Pictographic}/gu)?.length ?? 0;
  const palabras = (vista?.avisos ?? []).some((x) => /^Asunto: «/.test(x));
  const mayus = letras.length >= 8 && letras === letras.toUpperCase();
  const signos = /[!?¡¿]{2,}|\$\$|%{2,}/.test(a);
  const checks: Array<[boolean, string]> = [
    [!!a && a.length <= 60, a.length > 60 ? `Largo: ${a.length} caracteres, en el celular se corta en 40-60` : `Largo: ${a.length} caracteres`],
    [!mayus, mayus ? 'Está todo en mayúsculas' : 'Sin todo en mayúsculas'],
    [!signos, signos ? 'Tiene signos de más (!!, ??, $$)' : 'Sin signos de más'],
    [emojis <= 1, emojis ? `${emojis} emoji${emojis > 1 ? 's (con uno alcanza)' : ''}` : 'Sin emojis (uno está bien)'],
    [!palabras, palabras ? 'Tiene palabras que suenan a spam' : 'Sin palabras de riesgo'],
    [/\{\{/.test(asunto), /\{\{/.test(asunto) ? 'Personalizado con una variable' : 'Sin personalizar (probá con {{nombre|…}} o {{empresa}})'],
    [!!preheader.trim(), preheader.trim() ? 'Con preheader' : 'Falta el preheader'],
  ];
  return (
    <div className="mkc-asunto">
      <div className="mkc-bandeja">
        <span className="mkc-avatar">F</span>
        <div style={{ minWidth: 0 }}>
          <div className="row" style={{ gap: 6 }}><b className="grow">{EMPRESA.nombre}</b><span className="muted">10:24</span></div>
          <div className="mkc-cortar"><b>{a || 'Sin asunto'}</b></div>
          <div className="mkc-cortar muted">{conEjemplo(preheader).trim() || 'El principio del mail…'}</div>
        </div>
      </div>
      <ul className="mkc-checks">{checks.map(([ok, t]) => <li key={t} className={ok ? 'ok' : 'no'}>{ok ? '✓' : '•'} {t}</li>)}</ul>
    </div>
  );
}

function Colores({ value, onChange, disabled, vacio = 'De la marca' }: { value?: string; onChange: (v: string | undefined) => void; disabled?: boolean; vacio?: string }) {
  return (
    <div className="row wrap" style={{ gap: 4, alignItems: 'center' }}>
      <button type="button" disabled={disabled} className={`mkc-color nada${!value ? ' on' : ''}`} onClick={() => onChange(undefined)} title={vacio}>×</button>
      {PALETA.map((c) => <button key={c} type="button" disabled={disabled} className={`mkc-color${value?.toLowerCase() === c ? ' on' : ''}`} style={{ background: c }} onClick={() => onChange(c)} title={c} aria-label={c} />)}
      <input type="color" disabled={disabled} value={value || EMPRESA.colores.principal} onChange={(e) => onChange(e.target.value)} title="Otro color" style={{ width: 30, height: 26, padding: 0, border: 0, background: 'none' }} />
    </div>
  );
}

function Alineacion({ value, onChange, disabled }: { value?: Alinear; onChange: (v: Alinear) => void; disabled?: boolean }) {
  return <div className="row" style={{ gap: 4 }}>{([['left', 'Izquierda'], ['center', 'Centro'], ['right', 'Derecha']] as Array<[Alinear, string]>).map(([k, l]) =>
    <button key={k} type="button" disabled={disabled} className={`chip${value === k ? ' on' : ''}`} onClick={() => onChange(k)}>{l}</button>)}</div>;
}

function MostrarEn({ value, onChange, disabled }: { value?: Ver; onChange: (v: Ver) => void; disabled?: boolean }) {
  return <div className="row" style={{ gap: 4 }}>{([['todos', 'Siempre'], ['pc', 'Solo computadora'], ['movil', 'Solo celular']] as Array<[Ver, string]>).map(([k, l]) =>
    <button key={k} type="button" disabled={disabled} className={`chip${(value ?? 'todos') === k ? ' on' : ''}`} onClick={() => onChange(k)}>{l}</button>)}</div>;
}

function PanelSeccion({ s, puede, onChange, onCerrar, equipo, onGuardar, onSubir, onTraer }: { s: Seccion; puede: boolean; onChange: (fn: (s: Seccion) => void, clave?: string) => void; onCerrar: () => void;
  equipo: Guardada[]; onGuardar: (nombre: string, sincronizada: boolean) => void; onSubir: () => void; onTraer: () => void }) {
  const n = s.columnas.length;
  const anchos = s.anchos ?? ANCHOS[n][0];
  const columnas = (m: number) => onChange((x) => {
    if (m < x.columnas.length) {
      // Lo de las columnas que se sacan pasa a la última que queda: no se pierde nada.
      const sobran = x.columnas.splice(m);
      x.columnas[m - 1].bloques.push(...sobran.flatMap((c) => c.bloques));
    } else while (x.columnas.length < m) x.columnas.push({ bloques: [] });
    if (m > 1) x.anchos = ANCHOS[m][0]; else delete x.anchos;
  });
  return (
    <div className="panel panel-body stack" style={{ gap: 12 }}>
      <Cabecera titulo="Sección" onCerrar={onCerrar} />
      <div className="field">Columnas
        <div className="row" style={{ gap: 4 }}>{[1, 2, 3, 4].map((m) => <button key={m} type="button" disabled={!puede} className={`chip${n === m ? ' on' : ''}`} onClick={() => columnas(m)}>{m}</button>)}</div>
      </div>
      {n > 1 && <div className="field">Anchos
        <div className="row wrap" style={{ gap: 4 }}>{ANCHOS[n].map((a) => (
          <button key={a.join('-')} type="button" disabled={!puede} className={`chip${a.join() === anchos.join() ? ' on' : ''}`} onClick={() => onChange((x) => { x.anchos = a; })}>
            <span className="mkc-mini chico">{a.map((w, j) => <i key={j} style={{ flex: w }} />)}</span>{a.join(' / ')}
          </button>))}</div>
      </div>}
      <div className="field">Fondo<Colores disabled={!puede} value={s.estilo?.fondo} vacio="Sin fondo" onChange={(v) => onChange((x) => { x.estilo = { ...x.estilo, fondo: v }; if (!v) delete x.estilo.fondo; })} /></div>
      <label className="field">Espacio arriba y abajo: {s.estilo?.espacio ?? 'automático'}{s.estilo?.espacio !== undefined ? ' px' : ''}
        <input type="range" min={0} max={64} step={4} disabled={!puede} value={s.estilo?.espacio ?? (s.estilo?.fondo ? 24 : 0)} onChange={(e) => onChange((x) => { x.estilo = { ...x.estilo, espacio: Number(e.target.value) }; }, 'espacio')} />
      </label>
      <div className="field">En el celular
        {n > 1 && <label className="row small" style={{ gap: 6, alignItems: 'center' }}><input type="checkbox" disabled={!puede} checked={!!s.movil?.invertir} onChange={(e) => onChange((x) => { x.movil = { ...x.movil, invertir: e.target.checked }; })} />
          Invertir el orden al apilar (la columna de la derecha queda arriba)</label>}
        <MostrarEn disabled={!puede} value={s.ver} onChange={(v) => onChange((x) => { if (v === 'todos') delete x.ver; else x.ver = v; })} />
      </div>
      <div className="field">A quién<MostrarA disabled={!puede} value={s.si} onChange={(v) => onChange((x) => { if (v) x.si = v; else delete x.si; })} />
        {s.si && <span className="small muted">Mirá cómo le llega a cada uno en Vista previa → Un contacto real.</span>}</div>
      <DelEquipo s={s} puede={puede} equipo={equipo} onGuardar={onGuardar} onSubir={onSubir} onTraer={onTraer} onDesvincular={() => onChange((x) => { delete x.guardada; })} />
    </div>
  );
}

// Parte 4.5: guardar la sección para el equipo, o (si es una sincronizada) traer la versión nueva o subir los cambios.
function DelEquipo({ s, puede, equipo, onGuardar, onSubir, onTraer, onDesvincular }: { s: Seccion; puede: boolean; equipo: Guardada[];
  onGuardar: (nombre: string, sincronizada: boolean) => void; onSubir: () => void; onTraer: () => void; onDesvincular: () => void }) {
  const [abierto, setAbierto] = useState(false);
  const [nombre, setNombre] = useState('');
  const [sinc, setSinc] = useState(true);
  const g = s.guardada ? equipo.find((e) => e.id === s.guardada!.id) : undefined;
  if (s.guardada) {
    return (
      <div className="mkc-equipo stack small" style={{ gap: 6 }}>
        <b>Sección del equipo{g ? `: ${g.nombre}` : ''}</b>
        {!g && <span className="muted">Ya no está en Secciones del equipo. Esta plantilla se queda con su copia.</span>}
        {g && g.version > s.guardada.version && <>
          <span>Hay una versión nueva{g.quien ? ` (la cambió ${g.quien})` : ''}. Así queda:</span>
          <MiniSeccion s={g.seccion} />
          {puede && <button type="button" className="btn sm primary" onClick={onTraer}>Actualizar esta sección</button>}
        </>}
        {g && g.version === s.guardada.version && sinRef(s) !== sinRef(g.seccion) && <>
          <span className="muted">La cambiaste en esta plantilla. {g.usos > 1 ? `Se usa en ${g.usos} plantillas: si subís los cambios, las otras van a ver el aviso para actualizarla.` : ''}</span>
          {puede && <button type="button" className="btn sm" onClick={onSubir}>Guardar los cambios para el equipo</button>}
        </>}
        {g && g.version === s.guardada.version && sinRef(s) === sinRef(g.seccion) && <span className="muted">Está igual a la del equipo{g.usos > 1 ? ` (se usa en ${g.usos} plantillas)` : ''}.</span>}
        {puede && <button type="button" className="btn sm ghost" style={{ justifySelf: 'start' }} onClick={onDesvincular}>Desvincular (que quede como copia)</button>}
      </div>
    );
  }
  if (!puede) return null;
  if (!abierto) return <button type="button" className="btn sm ghost" style={{ justifySelf: 'start' }} onClick={() => setAbierto(true)}><Icon name="plus" size={13} />Guardar para el equipo</button>;
  return (
    <div className="mkc-equipo stack small" style={{ gap: 6 }}>
      <b>Guardar para el equipo</b>
      <input className="input" autoFocus placeholder="Nombre (ej.: Cierre con datos de contacto)" value={nombre} onChange={(e) => setNombre(e.target.value)} />
      <label className="row" style={{ gap: 6, alignItems: 'flex-start' }}><input type="checkbox" checked={sinc} onChange={(e) => setSinc(e.target.checked)} />
        <span>Sincronizada: si alguien la cambia, las plantillas que la usan muestran un aviso para revisarla y actualizarla. Sin esto, se copia y cada plantilla la cambia por su lado.</span></label>
      <div className="row" style={{ gap: 6 }}>
        <button type="button" className="btn sm" onClick={() => setAbierto(false)}>Cancelar</button>
        <button type="button" className="btn sm primary" disabled={!nombre.trim()} onClick={() => { onGuardar(nombre.trim(), sinc); setAbierto(false); setNombre(''); }}>Guardar</button>
      </div>
    </div>
  );
}

function PanelBloque({ b, modo, puede, ctx, onChange, onCerrar }: { b: Bloque; modo: 'pc' | 'movil'; puede: boolean; ctx: Contexto; onChange: (fn: (b: Bloque) => void, clave?: string) => void; onCerrar: () => void }) {
  const [tab, setTab] = useState<'contenido' | 'estilo'>('contenido');
  return (
    <div className="panel panel-body stack" style={{ gap: 10 }}>
      <Cabecera titulo={NOMBRE[b.tipo]} onCerrar={onCerrar} />
      <div className="tabs" style={{ marginBottom: 0 }}>
        <button className={`tab${tab === 'contenido' ? ' on' : ''}`} onClick={() => setTab('contenido')}>Contenido</button>
        <button className={`tab${tab === 'estilo' ? ' on' : ''}`} onClick={() => setTab('estilo')}>Estilo</button>
      </div>
      {tab === 'contenido' ? <CamposBloque b={b} puede={puede} onChange={onChange} /> : <EstiloBloque b={b} modo={modo} puede={puede} onChange={onChange} />}
      {tab === 'contenido' && puede && ['titulo', 'texto', 'boton', 'destacado'].includes(b.tipo) &&
        <IATexto b={b} ctx={ctx} onUsar={(t) => onChange((x) => { if (x.tipo === 'destacado') x.titulo = t; else x.texto = t; })} />}
    </div>
  );
}

function EstiloBloque({ b, modo, puede, onChange }: { b: Bloque; modo: 'pc' | 'movil'; puede: boolean; onChange: (fn: (b: Bloque) => void, clave?: string) => void }) {
  const e = b.estilo ?? {};
  const t = TAM[b.tipo];
  const conColor = ['titulo', 'texto', 'destacado'].includes(b.tipo);
  const conFondo = ['boton', 'destacado'].includes(b.tipo);
  const conAlinear = !['separador', 'espaciador', 'productos', 'catalogo'].includes(b.tipo);
  const propioMovil = !!b.movil && (b.movil.tam !== undefined || !!b.movil.alinear);
  const est = (fn: (x: NonNullable<Bloque['estilo']>) => void, clave?: string) => onChange((x) => { x.estilo = { ...x.estilo }; fn(x.estilo); }, clave);
  return (
    <div className="stack" style={{ gap: 12 }}>
      {conAlinear && <div className="field">Alineación<Alineacion disabled={!puede} value={e.alinear} onChange={(v) => est((x) => { x.alinear = v; })} /></div>}
      {t && <label className="field">Tamaño de letra: {e.tam ?? t[2]} px
        <input type="range" min={t[0]} max={t[1]} disabled={!puede} value={e.tam ?? t[2]} onChange={(ev) => est((x) => { x.tam = Number(ev.target.value); }, 'tam')} /></label>}
      {conColor && <div className="field">Color del texto<Colores disabled={!puede} value={e.color} onChange={(v) => est((x) => { if (v) x.color = v; else delete x.color; })} /></div>}
      {conFondo && <div className="field">{b.tipo === 'boton' ? 'Color del botón' : 'Fondo'}<Colores disabled={!puede} value={e.fondo} onChange={(v) => est((x) => { if (v) x.fondo = v; else delete x.fondo; })} /></div>}
      {b.tipo === 'espaciador' && <label className="field">Alto: {b.alto ?? 24} px<input type="range" min={8} max={96} step={4} disabled={!puede} value={b.alto ?? 24} onChange={(ev) => onChange((x) => { x.alto = Number(ev.target.value); }, 'alto')} /></label>}
      <div className="field">Mostrar<MostrarEn disabled={!puede} value={b.ver} onChange={(v) => onChange((x) => { if (v === 'todos') delete x.ver; else x.ver = v; })} /></div>
      <div className="field">A quién<MostrarA disabled={!puede} value={b.si} onChange={(v) => onChange((x) => { if (v) x.si = v; else delete x.si; })} /></div>
      {(t || conAlinear) && <div className="field mkc-celu">
        <label className="row small" style={{ gap: 6, alignItems: 'center' }}>
          <input type="checkbox" disabled={!puede} checked={!propioMovil} onChange={(ev) => onChange((x) => { if (ev.target.checked) delete x.movil; else x.movil = { tam: t ? Math.max(t[0], Math.round((x.estilo?.tam ?? t[2]) * 0.85)) : undefined, alinear: x.estilo?.alinear ?? 'left' }; })} />
          En el celular, igual que en la computadora</label>
        {propioMovil && <>
          {modo !== 'movil' && <span className="small muted">Pasá a «Celular» arriba del mail para verlo.</span>}
          {t && <label className="field">Tamaño en el celular: {b.movil?.tam ?? e.tam ?? t[2]} px
            <input type="range" min={t[0]} max={t[1]} disabled={!puede} value={b.movil?.tam ?? e.tam ?? t[2]} onChange={(ev) => onChange((x) => { x.movil = { ...x.movil, tam: Number(ev.target.value) }; }, 'mtam')} /></label>}
          {conAlinear && <div className="field">Alineación en el celular<Alineacion disabled={!puede} value={b.movil?.alinear} onChange={(v) => onChange((x) => { x.movil = { ...x.movil, alinear: v }; })} /></div>}
        </>}
      </div>}
    </div>
  );
}

function CamposBloque({ b, puede, onChange }: { b: Bloque; puede: boolean; onChange: (fn: (b: Bloque) => void, clave?: string) => void }) {
  const cat = useCatalogos(b.tipo === 'catalogo');
  const f = (k: 'texto' | 'alt' | 'url' | 'titulo' | 'boton' | 'codigo') => ({ disabled: !puede, value: String(b[k] ?? ''), onChange: (e: { target: { value: string } }) => onChange((x) => { x[k] = e.target.value; }, k) });
  const set = (k: 'texto' | 'titulo' | 'boton') => (v: string) => onChange((x) => { x[k] = v; }, k);
  switch (b.tipo) {
    case 'titulo': return <CampoLinea disabled={!puede} value={b.texto ?? ''} onChange={set('texto')} placeholder="El título" />;
    case 'texto': return <TextoConBarra disabled={!puede} value={b.texto ?? ''} onChange={set('texto')} />;
    case 'imagen': return <>
      <CampoImagen src={b.src ?? ''} puede={puede} onChange={(src) => onChange((x) => { x.src = src; })} />
      <input className="input" placeholder="Texto alternativo (qué muestra la imagen)" {...f('alt')} />
      <input className="input" placeholder="Link al tocarla (opcional, https://…)" {...f('url')} />
    </>;
    case 'video': return <>
      <span className="small muted">Los mails no reproducen video: va una imagen con «▶ Ver el video» que lleva al link.</span>
      <input className="input" placeholder="Link del video (https://youtube.com/…)" {...f('url')} />
      <CampoImagen src={b.src ?? ''} puede={puede} onChange={(src) => onChange((x) => { x.src = src; })} />
      <input className="input" placeholder="Texto alternativo de la miniatura" {...f('alt')} />
    </>;
    case 'boton': return <>
      <CampoLinea disabled={!puede} value={b.texto ?? ''} onChange={set('texto')} placeholder="Texto del botón" />
      <input className="input" placeholder="https://…" {...f('url')} />
    </>;
    case 'destacado': return <>
      <CampoLinea disabled={!puede} value={b.titulo ?? ''} onChange={set('titulo')} placeholder="Título" />
      <TextoConBarra disabled={!puede} value={b.texto ?? ''} onChange={set('texto')} filas={3} />
      <input className="input" placeholder="Código de descuento (opcional)" {...f('codigo')} />
    </>;
    case 'redes': {
      const ls = b.links ?? [];
      return <>
        {ls.map((l, i) => (
          <div key={i} className="row" style={{ gap: 6 }}>
            <Select className="input" disabled={!puede} value={l.red} onChange={(e) => onChange((x) => { x.links![i].red = e.target.value; })} style={{ width: 130, flex: 'none' }}>
              {Object.entries(REDES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
            <input className="input grow" disabled={!puede} value={l.url} placeholder="https://…" onChange={(e) => onChange((x) => { x.links![i].url = e.target.value; }, `red${i}`)} />
            {puede && <button className="btn sm ghost icon" onClick={() => onChange((x) => { x.links!.splice(i, 1); })} aria-label="Quitar"><Icon name="x" size={14} /></button>}
          </div>))}
        {puede && ls.length < 6 && <button className="btn ghost sm agregar" style={{ alignSelf: 'flex-start' }} onClick={() => onChange((x) => { x.links = [...(x.links ?? []), { red: 'web', url: 'https://' }]; })}><Icon name="plus" size={14} />Red</button>}
      </>;
    }
    case 'tabla': {
      const fs = b.filas ?? [];
      const n = fs[0]?.length ?? 2;
      return <>
        <div className="mkc-editabla">{fs.map((fila, i) => (
          <div key={i} className="row" style={{ gap: 4 }}>
            {fila.map((c, j) => <input key={j} className="input" disabled={!puede} value={c} style={{ fontWeight: b.encabezado && i === 0 ? 700 : undefined }} onChange={(e) => onChange((x) => { x.filas![i][j] = e.target.value; }, `t${i}-${j}`)} />)}
            {puede && <button className="btn sm ghost icon" onClick={() => onChange((x) => { x.filas!.splice(i, 1); })} aria-label="Quitar fila"><Icon name="x" size={12} /></button>}
          </div>))}</div>
        {puede && <div className="row wrap" style={{ gap: 6 }}>
          <button className="btn ghost sm agregar" disabled={fs.length >= 20} onClick={() => onChange((x) => { x.filas = [...(x.filas ?? []), Array(n).fill('')]; })}><Icon name="plus" size={14} />Fila</button>
          <button className="btn ghost sm agregar" disabled={n >= 4} onClick={() => onChange((x) => { x.filas = (x.filas ?? []).map((r) => [...r, '']); })}><Icon name="plus" size={14} />Columna</button>
          <button className="btn sm" disabled={n <= 1} onClick={() => onChange((x) => { x.filas = (x.filas ?? []).map((r) => r.slice(0, -1)); })}>− Columna</button>
          <label className="row small" style={{ gap: 6, alignItems: 'center' }}><input type="checkbox" checked={!!b.encabezado} onChange={(e) => onChange((x) => { x.encabezado = e.target.checked; })} />Primera fila en negrita</label>
        </div>}
      </>;
    }
    case 'productos': {
      const items = b.items ?? [];
      const setItem = (i: number, k: keyof Producto, v: string) => onChange((x) => { (x.items![i] as unknown as Record<string, string>)[k] = v; }, `p${i}${k}`);
      return <>
        {items.map((it, i) => (
          <div key={i} className="stack" style={{ gap: 6, paddingBottom: 8, borderBottom: '1px solid var(--ui-line)' }}>
            <div className="row" style={{ gap: 8 }}><b className="small grow">Producto {i + 1}</b>
              {puede && <button className="btn sm ghost icon" onClick={() => onChange((x) => { x.items!.splice(i, 1); })} aria-label="Quitar producto"><Icon name="x" size={14} /></button>}</div>
            <CampoImagen src={it.src} puede={puede} onChange={(src) => setItem(i, 'src', src)} />
            <input className="input" disabled={!puede} placeholder="Nombre" value={it.nombre} onChange={(e) => setItem(i, 'nombre', e.target.value)} />
            <input className="input" disabled={!puede} placeholder="Detalle o precio (opcional)" value={it.detalle ?? ''} onChange={(e) => setItem(i, 'detalle', e.target.value)} />
            <input className="input" disabled={!puede} placeholder="Link (https://formas.shop/…)" value={it.url} onChange={(e) => setItem(i, 'url', e.target.value)} />
          </div>
        ))}
        {puede && items.length < 6 && <button className="btn ghost sm agregar" style={{ alignSelf: 'flex-start' }} onClick={() => onChange((x) => { x.items = [...(x.items ?? []), { src: '', nombre: '', detalle: '', url: 'https://' }]; })}><Icon name="plus" size={14} />Producto</button>}
      </>;
    }
    case 'catalogo': return <>
      <Select className="input" disabled={!puede} value={String(b.documento_id || '')} onChange={(e) => {
        const doc = cat?.find((x) => String(x.id) === e.target.value);
        onChange((x) => { x.documento_id = Number(e.target.value); x.titulo = x.titulo || doc?.nombre || ''; });
      }}>
        <option value="">Elegir un catálogo de Documentos…</option>
        {(cat ?? []).map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
      </Select>
      <CampoLinea disabled={!puede} value={b.titulo ?? ''} onChange={set('titulo')} placeholder="Título" />
      <TextoConBarra disabled={!puede} value={b.texto ?? ''} onChange={set('texto')} filas={2} />
      <input className="input" placeholder="Texto del botón" {...f('boton')} />
      <span className="small muted">Al mandarlo, cada contacto recibe su propio enlace de Documentos, así se ve quién lo leyó.</span>
    </>;
    case 'firma': return <span className="small muted">El nombre, el mail y el WhatsApp del comercial de cada contacto. Sin comercial, firma «El equipo de {EMPRESA.nombre}».</span>;
    case 'espaciador': return <span className="small muted">Un espacio en blanco. El alto se cambia en Estilo.</span>;
    default: return <span className="small muted">Una línea para separar.</span>;
  }
}

let catalogosCache: Promise<Array<{ id: number; nombre: string }>> | null = null;
function useCatalogos(activo: boolean) {
  const [c, setC] = useState<Array<{ id: number; nombre: string }> | null>(null);
  useEffect(() => {
    if (!activo) return;
    catalogosCache ??= http<{ catalogos: Array<{ id: number; nombre: string }> }>('GET', '/marketing/catalogos').then((r) => r.catalogos);
    catalogosCache.then(setC, () => setC([]));
  }, [activo]);
  return c;
}

export function CampoImagen({ src, puede, onChange }: { src: string; puede: boolean; onChange: (src: string) => void }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [subiendo, setSubiendo] = useState(false);
  return (
    <div className="row" style={{ gap: 8, alignItems: 'center' }}>
      {src && /^https:\/\//.test(src) && <img src={src} alt="" style={{ width: 40, height: 40, objectFit: 'cover', borderRadius: 6, flex: 'none' }} />}
      <input className="input grow" disabled={!puede} placeholder="Link de la imagen (https://…) o subila" value={src} onChange={(e) => onChange(e.target.value)} />
      {puede && <>
        <input ref={input} type="file" accept="image/jpeg,image/png,image/gif,image/webp" hidden onChange={async (e) => {
          const file = e.target.files?.[0]; e.target.value = '';
          if (!file) return;
          setSubiendo(true);
          try { const chica = await achicarImagen(file, 1200, 300_000); const fd = new FormData(); fd.append('imagen', chica); onChange((await http<{ url: string }>('POST', '/marketing/imagenes', fd)).url); } catch (err) { toast((err as Error).message, true); }
          setSubiendo(false);
        }} />
        <button className="btn sm" disabled={subiendo} onClick={() => input.current?.click()}><Icon name="upload" size={14} />{subiendo ? 'Subiendo…' : 'Subir'}</button>
      </>}
    </div>
  );
}

// ---------- Revisión ----------

function Revision({ vista, onIr }: { vista: Vista | null; onIr: (msg: string) => void }) {
  if (!vista) return <div className="panel panel-body"><Cargando chico /></div>;
  const max = vista.max_kb ?? 80;
  const color = vista.errores.length ? 'rojo' : vista.avisos.length ? 'amarillo' : 'verde';
  const pct = Math.min(100, (vista.kb / 102) * 100);
  return (
    <div className="panel panel-body stack small" style={{ gap: 6 }}>
      <div className="row" style={{ alignItems: 'center', gap: 8 }}>
        <span className={`mkc-semaforo ${color}`} aria-hidden="true" />
        <b className="grow">Revisión antispam</b>
        {vista.errores.length > 0 && <span className="mkc-cuenta error">{vista.errores.length} {vista.errores.length === 1 ? 'error' : 'errores'}</span>}
        {vista.avisos.length > 0 && <span className="mkc-cuenta aviso">{vista.avisos.length} {vista.avisos.length === 1 ? 'aviso' : 'avisos'}</span>}
      </div>
      <div title="Gmail corta los mails de más de 102 KB y esconde el pie con la baja">
        <div className="row small" style={{ gap: 6 }}><span className="grow muted">Peso</span><b>{vista.kb.toLocaleString('es-AR')} KB</b><span className="muted">de {max} KB</span></div>
        <div className="mkc-peso"><i className={vista.kb > max ? 'rojo' : vista.kb > 60 ? 'amarillo' : 'verde'} style={{ width: `${pct}%` }} /><span style={{ left: `${(60 / 102) * 100}%` }} /><span style={{ left: `${(max / 102) * 100}%` }} /></div>
      </div>
      {color === 'verde' && <span className="mkc-ok">✓ Todo en orden: no encontramos nada que lo mande a spam.</span>}
      {vista.errores.map((e) => <button key={e} type="button" className="mkc-item error" onClick={() => onIr(e)}>{e}</button>)}
      {vista.avisos.map((e) => <button key={e} type="button" className="mkc-item aviso" onClick={() => onIr(e)}>{e}</button>)}
      {vista.errores.length > 0 && <span className="muted">Los errores no dejan guardar. Los avisos sí: son recomendaciones. Tocá uno para ir al bloque.</span>}
      {!vista.errores.length && vista.avisos.length > 0 && <span className="muted">Los avisos dejan guardar: son recomendaciones. Tocá uno para ir al bloque.</span>}
    </div>
  );
}

// ---------- Vista previa real (la del servidor) ----------

const BASE_TXT: Record<string, string> = { cliente: 'cliente', suscripcion: 'se suscribió', presupuesto: 'pidió presupuesto', evento: 'evento o feria', manual: 'alta manual' };
export function VistaPrevia({ bloques, asunto, preheader }: { bloques: Array<Bloque | Seccion>; asunto: string; preheader: string }) {
  const [celu, setCelu] = useState(false);
  const [oscuro, setOscuro] = useState(false);
  const [ver, setVer] = useState('ejemplo');
  const [plano, setPlano] = useState(false);
  // Parte 4.6: ver el mail como le llega a un contacto real (sus datos y lo que se le muestra según las condiciones).
  const [contacto, setContacto] = useState<{ id: number; name: string } | null>(null);
  const pedido = useMemo(() => JSON.stringify({ asunto, preheader, bloques, oscuro, ver: ver === 'contacto' ? undefined : ver, contact_id: ver === 'contacto' ? contacto?.id : undefined }),
    [asunto, preheader, bloques, oscuro, ver, contacto]);
  const [v, setV] = useState<{ data?: Vista; error?: string }>({});
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    let vivo = true;
    http<Vista>('POST', '/marketing/plantillas/vista-previa', JSON.parse(pedido)).then((data) => vivo && setV({ data }), (e) => vivo && setV({ error: (e as Error).message }));
    return () => { vivo = false; };
  }, [pedido]);
  const alto = () => { const d = frame.current?.contentDocument; if (d && frame.current) frame.current.style.height = `${d.documentElement.scrollHeight + 4}px`; };
  const d = v.data;
  const chip = (on: boolean, t: string, fn: () => void) => <button type="button" className={`chip${on ? ' on' : ''}`} onClick={fn}>{t}</button>;
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="row wrap" style={{ gap: 6 }}>
        {chip(!celu, 'Computadora', () => setCelu(false))}{chip(celu, 'Celular', () => setCelu(true))}
        <span style={{ width: 8 }} />
        {chip(!oscuro, 'Claro', () => setOscuro(false))}{chip(oscuro, 'Oscuro', () => setOscuro(true))}
        <span style={{ width: 8 }} />
        {chip(!plano, 'Diseño', () => setPlano(false))}{chip(plano, 'Texto plano', () => setPlano(true))}
        <span className="grow" />
        <Select className="input sm" value={ver} onChange={(e) => setVer(e.target.value)} aria-label="Datos de la vista previa">
          <option value="ejemplo">Con datos de ejemplo</option>
          <option value="vacio">Sin datos (valores por defecto)</option>
          <option value="contacto">Como le llega a un contacto real</option>
        </Select>
      </div>
      {ver === 'contacto' && (contacto
        ? <div className="mkc-como row wrap small" style={{ gap: 6 }}>
            <span>Como le llega a <b>{contacto.name}</b></span>
            {d?.datos && <span className="muted">· {[d.datos.nombre ? `nombre ${d.datos.nombre}` : 'sin nombre', d.datos.empresa ? `empresa ${d.datos.empresa}` : 'sin empresa',
              d.datos.comercial ? `comercial ${d.datos.comercial}` : 'sin comercial', d.datos.base ? `base: ${BASE_TXT[d.datos.base] ?? d.datos.base}` : 'sin base del permiso'].join(' · ')}</span>}
            <span className="grow" />
            <button type="button" className="btn sm ghost" onClick={() => setContacto(null)}>Elegir otro</button>
          </div>
        : <div style={{ maxWidth: 420 }}><RecordPicker type="contact" placeholder="Buscar el contacto…" onPick={(r) => setContacto({ id: r.id, name: r.name })} /></div>)}
      {d && !!d.condiciones?.length && <div className="small muted">
        {ver === 'ejemplo' ? `Con datos de ejemplo se ve todo, también lo que tiene condición (${d.condiciones.length}). Elegí un contacto real para ver qué le llega a cada uno.`
          : d.ocultos ? `A ${ver === 'contacto' ? 'este contacto' : 'un contacto sin datos'} no le salen ${d.ocultos === 1 ? '1 bloque o sección' : `${d.ocultos} bloques o secciones`} por su condición.`
          : `${ver === 'contacto' ? 'Este contacto' : 'Un contacto sin datos'} ve todo lo que tiene condición.`}
      </div>}
      {v.error && <div className="panel panel-body muted">{v.error}</div>}
      {d && <>
        <div className="panel panel-body small" style={{ padding: '8px 12px' }}>
          <div><span className="muted">Asunto:</span> <b>{d.asunto || '—'}</b></div>
          {d.preheader && <div className="muted">{d.preheader}</div>}
        </div>
        {plano
          ? <pre className="panel panel-body small" style={{ whiteSpace: 'pre-wrap', margin: 0, fontFamily: 'inherit' }}>{d.texto}</pre>
          : <div className="mk-marco" style={{ width: celu ? 390 : '100%', maxWidth: '100%' }}>
              <iframe ref={frame} title="Vista previa del mail" srcDoc={d.html} onLoad={alto} sandbox="allow-same-origin" style={{ colorScheme: oscuro ? 'dark' : 'light', width: '100%', border: 0, minHeight: 400, display: 'block', borderRadius: 8 }} />
            </div>}
      </>}
      {!d && !v.error && (ver !== 'contacto' || contacto) && <Cargando />}
    </div>
  );
}

// ---------- Historial de versiones (parte 4.6) ----------

interface VersionFila { id: number; numero: number; actual: boolean; nombre: string; asunto: string; quien: string | null; nota: string | null; created_at: string; cambios: string }
function Historial({ id, puede, onUsar }: { id: number; puede: boolean; onUsar: (v: { nombre: string; asunto: string; preheader: string; secciones: Seccion[] }) => void }) {
  const [lista, setLista] = useState<VersionFila[] | null>(null);
  const [error, setError] = useState('');
  const [elegida, setElegida] = useState<number | null>(null);
  const [v, setV] = useState<{ nombre: string; asunto: string; preheader: string; bloques: Array<Bloque | Seccion>; secciones: Seccion[] } | null>(null);
  useEffect(() => { http<{ versiones: VersionFila[] }>('GET', `/marketing/plantillas/${id}/versiones`).then((r) => { setLista(r.versiones); setElegida(r.versiones[1]?.id ?? r.versiones[0]?.id ?? null); }, (e) => setError((e as Error).message)); }, [id]);
  useEffect(() => { setV(null); if (elegida) http<typeof v>('GET', `/marketing/plantillas/${id}/versiones/${elegida}`).then(setV, (e) => setError((e as Error).message)); }, [id, elegida]);
  if (error) return <div className="muted">{error}</div>;
  if (!lista) return <Cargando />;
  const fecha = (t: string) => new Date(t).toLocaleString('es-AR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  const fila = lista.find((x) => x.id === elegida);
  return (
    <div className="mkc-historial">
      <div className="mkc-versiones">
        {lista.map((x) => (
          <button key={x.id} type="button" className={`mkc-version${x.id === elegida ? ' on' : ''}`} onClick={() => setElegida(x.id)}>
            <span className="row" style={{ gap: 6 }}><b>{fecha(x.created_at)}</b>{x.actual && <span className="chip on sm">Actual</span>}</span>
            <span className="small">{x.quien ?? 'Alguien'} · {x.nota ?? x.cambios}</span>
          </button>))}
        {lista.length === 1 && <p className="small muted">Todavía hay una sola versión. Cada vez que se guarda queda una nueva.</p>}
      </div>
      <div className="stack" style={{ gap: 8, minWidth: 0 }}>
        {fila && <div className="row wrap" style={{ gap: 8 }}>
          <span className="small muted">Versión {fila.numero} · {fila.asunto}</span>
          <span className="grow" />
          {puede && !fila.actual && v && <button type="button" className="btn primary sm" onClick={() => onUsar(v)}>Volver a esta versión</button>}
        </div>}
        {v ? <VistaPrevia bloques={v.bloques} asunto={v.asunto} preheader={v.preheader} /> : <Cargando />}
      </div>
    </div>
  );
}

// ---------- IA (parte 4.4) ----------
//
// Todo lo que devuelve la IA es un borrador: se ve antes y se elige. Usarlo es un cambio más del mail (Ctrl+Z lo deshace).

const MODOS_TEXTO: Array<[string, string]> = [['acortar', 'Acortar'], ['alargar', 'Alargar'], ['cercano', 'Más cercano'], ['formal', 'Más formal'],
  ['entusiasta', 'Más entusiasta'], ['corregir', 'Corregir'], ['voseo', 'Pasar a voseo']];
interface Contexto { asunto: string; preheader: string; bloques: Array<Bloque | Seccion> }
interface PropuestaIA { nombre: string; asunto: string; preheader: string; secciones: Seccion[]; pendientes: number }

function useIA<T>() {
  const [estado, setEstado] = useState<{ cargando: boolean; opciones: T[] | null; error?: string; quedan?: number }>({ cargando: false, opciones: null });
  const pedir = useCallback(async (body: Record<string, unknown>) => {
    setEstado((e) => ({ ...e, cargando: true, error: undefined }));
    try {
      const r = await http<{ opciones: T[]; quedan: number }>('POST', '/marketing/plantillas/ia', body);
      setEstado({ cargando: false, opciones: r.opciones, quedan: r.quedan, error: r.opciones.length ? undefined : 'La IA no trajo opciones que pasen la revisión. Probá de nuevo o contalo de otra forma.' });
    } catch (e) { setEstado((x) => ({ ...x, cargando: false, error: (e as Error).message })); }
  }, []);
  const limpiar = useCallback(() => setEstado({ cargando: false, opciones: null }), []);
  return { ...estado, pedir, limpiar };
}
function PieIA({ cargando, error, quedan }: { cargando: boolean; error?: string; quedan?: number }) {
  return <>
    {cargando && <span className="small muted mkc-ia-pensando">✨ Pensando…</span>}
    {error && <span className="small mkc-ia-error">{error}</span>}
    {quedan !== undefined && quedan <= 10 && <span className="small muted">Te quedan {quedan} pedidos de IA hoy.</span>}
  </>;
}
const Riesgo = ({ r }: { r?: string[] }) => (r?.length ? <span className="small mkc-ia-riesgo">Suena a spam: {r.map((x) => `«${x}»`).join(', ')}</span> : null);

// Asunto y preheader: 3 opciones (ya pasadas por la revisión antispam).
function IAAsunto({ ctx, onUsar }: { ctx: Contexto; onUsar: (asunto: string, preheader: string) => void }) {
  const ia = useIA<{ asunto: string; preheader: string; riesgo: string[] }>();
  const [pedido, setPedido] = useState('');
  return (
    <div className="mkc-ia">
      <div className="row" style={{ gap: 6 }}>
        <input className="input grow" value={pedido} onChange={(e) => setPedido(e.target.value)} placeholder="Opcional: qué querés destacar" />
        <button type="button" className="btn sm" disabled={ia.cargando} onClick={() => ia.pedir({ accion: 'asunto', pedido, ...ctx })}>✨ {ia.opciones ? 'Otras' : 'Sugerir asunto'}</button>
      </div>
      <PieIA {...ia} />
      {ia.opciones?.map((o, i) => (
        <div key={i} className="mkc-ia-op">
          <div className="grow" style={{ minWidth: 0 }}><b>{o.asunto}</b><div className="small muted">{o.preheader}</div><Riesgo r={o.riesgo} /></div>
          <button type="button" className="btn sm" onClick={() => onUsar(o.asunto, o.preheader)}>Usar</button>
        </div>))}
    </div>
  );
}

// El texto de un bloque: escribirlo o cambiarlo (acortar, tono, corregir…). 3 versiones (1 al corregir o pasar a voseo).
export function IATexto({ b, ctx, onUsar }: { b: Bloque; ctx: Contexto; onUsar: (t: string) => void }) {
  const ia = useIA<{ texto: string; riesgo: string[] }>();
  const [pedido, setPedido] = useState('');
  const [abierto, setAbierto] = useState(false);
  const actual = String((b.tipo === 'destacado' ? b.titulo : b.texto) ?? '');
  const pedir = (modo: string) => ia.pedir({ accion: 'texto', modo, tipo: b.tipo, texto: actual, pedido, ...ctx });
  if (!abierto) return <button type="button" className="btn sm ghost mkc-ia-abrir" onClick={() => setAbierto(true)}>✨ Escribir o mejorar con IA</button>;
  return (
    <div className="mkc-ia">
      <div className="row" style={{ alignItems: 'center' }}><b className="grow small">✨ IA</b>
        <button type="button" className="btn sm ghost icon" onClick={() => { setAbierto(false); ia.limpiar(); }} aria-label="Cerrar"><Icon name="x" size={13} /></button></div>
      <div className="row" style={{ gap: 6 }}>
        <input className="input grow" value={pedido} onChange={(e) => setPedido(e.target.value)} placeholder={b.tipo === 'boton' ? 'Ej.: que pidan una muestra' : 'Ej.: contá que llegaron los termos nuevos'}
          onKeyDown={(e) => { if (e.key === 'Enter' && pedido.trim()) pedir('escribir'); }} />
        <button type="button" className="btn sm" disabled={ia.cargando || (!pedido.trim() && !actual.trim())} onClick={() => pedir('escribir')}>Escribir</button>
      </div>
      {actual.trim() && <div className="row wrap" style={{ gap: 4 }}>
        {MODOS_TEXTO.filter(([m]) => b.tipo === 'texto' || !['alargar'].includes(m)).map(([m, l]) => <button key={m} type="button" className="chip" disabled={ia.cargando} onClick={() => pedir(m)}>{l}</button>)}
      </div>}
      <PieIA {...ia} />
      {ia.opciones?.map((o, i) => (
        <div key={i} className="mkc-ia-op">
          <div className="grow" style={{ minWidth: 0, whiteSpace: 'pre-wrap' }}>{o.texto}<Riesgo r={o.riesgo} /></div>
          <button type="button" className="btn sm" onClick={() => onUsar(o.texto)}>Usar</button>
        </div>))}
    </div>
  );
}

// Lo que tiene una sección, en una línea por columna («Título · Texto · Botón»), para elegir entre opciones.
function resumenSeccion(s: Seccion) {
  return s.columnas.map((c) => c.bloques.map((b) => {
    const t = String((b.tipo === 'destacado' || b.tipo === 'catalogo' ? b.titulo : b.tipo === 'imagen' ? b.alt : b.texto) ?? '');
    return `${NOMBRE[b.tipo]}${t ? `: ${t.replace(/[*[\]]/g, '').slice(0, 60)}${t.length > 60 ? '…' : ''}` : ''}`;
  }));
}
function MiniSeccion({ s }: { s: Seccion }) {
  return <div className="mkc-ia-mini" style={{ background: s.estilo?.fondo }}>
    {resumenSeccion(s).map((col, i) => <div key={i} className="grow" style={{ minWidth: 0 }}>{col.map((x, j) => <div key={j} className="mkc-cortar">{x}</div>)}</div>)}
  </div>;
}

// Pestaña IA de la paleta: una sección a pedido y el mail entero desde un brief.
function PaletaIA({ ctx, onSeccion, onMailEntero }: { ctx: Contexto; onSeccion: (s: Seccion) => void; onMailEntero: () => void }) {
  const ia = useIA<Seccion>();
  const [pedido, setPedido] = useState('');
  return (
    <div className="stack" style={{ gap: 8 }}>
      <button type="button" className="btn primary sm" onClick={onMailEntero}>✨ Armar el mail entero</button>
      <div className="field small">Una sección
        <textarea className="input" rows={3} value={pedido} onChange={(e) => setPedido(e.target.value)} placeholder="Ej.: una vidriera de 3 productos para fin de año, o un bloque de evento con fecha y botón" />
      </div>
      <button type="button" className="btn sm" disabled={ia.cargando || !pedido.trim()} onClick={() => ia.pedir({ accion: 'seccion', pedido, ...ctx })}>✨ Armar la sección</button>
      <PieIA {...ia} />
      {ia.opciones?.map((s, i) => (
        <div key={i} className="stack" style={{ gap: 4 }}>
          <MiniSeccion s={s} />
          <button type="button" className="btn sm" onClick={() => onSeccion(s)}>Agregar al mail</button>
        </div>))}
      <p className="small muted" style={{ margin: 0 }}>Las fotos no las inventa: deja el lugar con lo que hay que subir.</p>
    </div>
  );
}

// El mail entero desde un brief: 2 propuestas, con la vista previa real de cada una.
function MailConIA({ hayContenido, onUsar, onCerrar }: { hayContenido: boolean; onUsar: (p: PropuestaIA) => void; onCerrar: () => void }) {
  const ia = useIA<PropuestaIA>();
  const [brief, setBrief] = useState('');
  const [cual, setCual] = useState(0);
  const p = ia.opciones?.[cual];
  return (
    <Modal title="Armar el mail con IA" wide onClose={onCerrar}>
      <div className="stack" style={{ gap: 10 }}>
        <label className="field">De qué es el mail, para quién y qué tienen que hacer
          <textarea className="input" rows={3} autoFocus value={brief} onChange={(e) => setBrief(e.target.value)}
            placeholder="Ej.: Lanzamiento de termos personalizados para fin de año, para empresas medianas. Que pidan una muestra sin cargo." /></label>
        <div className="row" style={{ gap: 8, alignItems: 'center' }}>
          <button type="button" className="btn primary" disabled={ia.cargando || brief.trim().length < 10} onClick={() => { setCual(0); ia.pedir({ accion: 'plantilla', pedido: brief }); }}>✨ {ia.opciones ? 'Armar otras' : 'Armar 2 propuestas'}</button>
          <PieIA {...ia} />
        </div>
        {ia.cargando && !ia.opciones && <Cargando />}
        {p && <>
          <div className="row wrap" style={{ gap: 6, alignItems: 'center' }}>
            {ia.opciones!.map((o, i) => <button key={i} type="button" className={`chip${i === cual ? ' on' : ''}`} onClick={() => setCual(i)}>Propuesta {i + 1}: {o.nombre}</button>)}
            <span className="grow" />
            <button type="button" className="btn primary" onClick={() => {
              if (hayContenido && !confirm('Reemplaza el contenido del mail por esta propuesta. Se puede volver atrás con Deshacer. ¿Seguimos?')) return;
              onUsar(p);
            }}>Usar esta propuesta</button>
          </div>
          {p.pendientes > 0 && <span className="small muted">Tiene {p.pendientes} {p.pendientes === 1 ? 'cosa' : 'cosas'} para completar (fotos para subir, datos entre corchetes): se ven en la revisión del editor.</span>}
          <VistaPrevia key={cual} bloques={compactar(p.secciones)} asunto={p.asunto} preheader={p.preheader} />
        </>}
      </div>
    </Modal>
  );
}
