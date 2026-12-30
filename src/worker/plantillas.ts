import { EMPRESA } from '../empresa';
import type { Ctx, Env, User } from './env';
import { HttpError } from './env';
import { esMarketing } from './alcance';
import { BASES } from './marketing';
import { contraste, revisarSpam } from './antispam';

// Email marketing, parte 4 (docs/EMAIL-MARKETING.md, EDI-01 a EDI-07, LEG-01): plantillas de mail por bloques.
//
// Marketing arma el contenido con bloques fijos (título, texto, imagen, botón, productos, catálogo de Documentos, firma
// del comercial, separador) y el Hub lo pone dentro del marco de la marca, que nadie edita: encabezado con el logo, los
// colores y la tipografía de Formas, y el pie legal (razón social, domicilio, por qué le llega, cómo darse de baja y las dos
// normas transcriptas tal cual). El HTML es de tablas con estilos en línea, el que leen bien Outlook, Gmail y Apple Mail,
// en computadora y en celular, con modo oscuro. La versión en texto plano sale sola de los mismos bloques (EDI-04).
//
// Variables (EDI-06): {{nombre|valor por defecto}}. Nombre y apellido piden valor por defecto; empresa y comercial tienen
// uno de fábrica. Un mail nunca sale con «Hola ,» ni con una variable sin reemplazar: la plantilla no se guarda si no.
//
// Quién: ven, arman y editan las plantillas Admin y Marketing (Solo mira, solo ve). El pie legal lo cambia solo Admin.

// ---------- Permisos ----------

export const puedeVer = (u: User) => u.role === 'admin' || esMarketing(u);
export function asegurarVer(u: User) { if (!puedeVer(u)) throw new HttpError(403, 'Las plantillas son de Marketing y los administradores.'); }
export function asegurarEditar(u: User) {
  asegurarVer(u);
  if (u.role === 'viewer') throw new HttpError(403, 'Tu usuario es de solo lectura.');
}

// ---------- Bloques ----------

export interface Producto { src: string; alt?: string; nombre: string; detalle?: string; url: string }

// Estilo de cada bloque (parte 4.1, editor de arrastrar y soltar): alineación, color y tamaño de letra, y el color del
// botón. En el celular se puede cambiar solo el tamaño y la alineación, sin duplicar el bloque. «ver» lo muestra solo en
// computadora o solo en celular. Todo es opcional: sin nada, el bloque sale con el estilo de Formas, como en la parte 4.
export type Alinear = 'left' | 'center' | 'right';
export type Ver = 'todos' | 'pc' | 'movil';
export interface EstiloBloque { alinear?: Alinear; color?: string; tam?: number; fondo?: string }
export interface MovilBloque { alinear?: Alinear; tam?: number }
// Parte 4.6: mostrar un bloque o una sección solo a algunos contactos, según sus datos (si tiene empresa, la base del
// permiso…). Se decide al armar el mail de cada contacto; lo que no cumple no sale, ni en el HTML ni en el texto plano.
export type CampoSi = 'nombre' | 'empresa' | 'comercial' | 'base';
export interface Si { campo: CampoSi; op: 'tiene' | 'no_tiene' | 'es' | 'no_es'; valor?: string }
export const CAMPOS_SI: Record<CampoSi, string> = { nombre: 'Nombre', empresa: 'Empresa', comercial: 'Comercial', base: 'Base del permiso' };
interface Extra { estilo?: EstiloBloque; movil?: MovilBloque; ver?: Ver; si?: Si }
export type Bloque = Extra & (
  | { tipo: 'titulo'; texto: string }
  | { tipo: 'texto'; texto: string }
  | { tipo: 'imagen'; src: string; alt: string; url?: string }
  | { tipo: 'boton'; texto: string; url: string }
  | { tipo: 'productos'; items: Producto[] }
  | { tipo: 'catalogo'; documento_id: number; titulo: string; texto?: string; boton?: string }
  | { tipo: 'firma' }
  | { tipo: 'separador' }
  // Parte 4.2: bloques nuevos del editor de arrastrar y soltar.
  | { tipo: 'espaciador'; alto: number }
  | { tipo: 'redes'; links: Array<{ red: string; url: string }> }
  | { tipo: 'destacado'; titulo: string; texto?: string; codigo?: string }
  | { tipo: 'video'; src: string; alt: string; url: string }
  | { tipo: 'tabla'; filas: string[][]; encabezado?: boolean });
export const TIPOS = ['titulo', 'texto', 'imagen', 'boton', 'productos', 'catalogo', 'firma', 'separador',
  'espaciador', 'redes', 'destacado', 'video', 'tabla'] as const;
export const REDES: Record<string, string> = { instagram: 'Instagram', linkedin: 'LinkedIn', facebook: 'Facebook', whatsapp: 'WhatsApp', youtube: 'YouTube', web: 'Sitio web' };

// Secciones (parte 4.1): una fila del mail con 1 a 4 columnas, cada una con sus bloques. Puede tener fondo y espacio
// arriba y abajo; en el celular las columnas se apilan (en orden o invertidas) y se puede mostrar solo en un dispositivo.
// La plantilla sigue siendo una lista: un bloque suelto es una sección de una columna, así que las plantillas de la parte 4
// (y las campañas que las copiaron) se leen igual, sin convertir nada en la base.
export interface Columna { bloques: Bloque[] }
export interface Seccion { tipo: 'seccion'; columnas: Columna[]; anchos?: number[]; estilo?: { fondo?: string; espacio?: number };
  movil?: { invertir?: boolean }; ver?: Ver; si?: Si;
  // Parte 4.5: copia de una sección guardada del equipo «sincronizada» (secciones.ts). La versión es la que se copió:
  // si la del equipo cambia, el editor avisa y deja actualizar.
  guardada?: { id: number; version: number } }
export type Fila = Bloque | Seccion;
export const MAX_COLUMNAS = 4;
const SOLO_UNA_COLUMNA = ['productos', 'catalogo'];

export interface Plantilla { nombre?: string; asunto: string; preheader: string; bloques: Fila[] }

const esSeccion = (f: Fila | null | undefined): f is Seccion => !!f && (f as Seccion).tipo === 'seccion';
// Todas las filas como secciones (un bloque suelto pasa a ser una sección de una columna): lo que usa el editor nuevo.
export function aSecciones(filas: Fila[]): Seccion[] {
  return (filas ?? []).filter(Boolean).map((f) => (esSeccion(f) ? f : { tipo: 'seccion', columnas: [{ bloques: [f] }] }));
}
// Todos los bloques del mail, en orden (de arriba abajo y, en cada sección, de izquierda a derecha).
export function todosLosBloques(filas: Fila[]): Bloque[] {
  return (filas ?? []).flatMap((f) => (esSeccion(f) ? (Array.isArray(f.columnas) ? f.columnas : []).flatMap((c) => (Array.isArray(c?.bloques) ? c.bloques : [])) : f ? [f] : []));
}
// Anchos de las columnas en %, que suman 100 (por defecto, iguales).
export function anchosDe(s: Seccion): number[] {
  const n = Math.max(1, s.columnas?.length ?? 1);
  if (Array.isArray(s.anchos) && s.anchos.length === n) return s.anchos.map(Number);
  const base = Math.floor(100 / n);
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? 100 - base * (n - 1) : base));
}

// ---------- Variables ----------

export const VARIABLES: Record<string, { nombre: string; defecto: string | null }> = {
  nombre: { nombre: 'Nombre', defecto: null },
  apellido: { nombre: 'Apellido', defecto: null },
  empresa: { nombre: 'Empresa', defecto: 'tu empresa' },
  comercial: { nombre: 'Comercial', defecto: `el equipo de ${EMPRESA.nombre}` },
};
const VAR = /\{\{\s*([a-z_]+)\s*(?:\|([^}]*))?\}\}/gi;

export interface Datos { nombre?: string | null; apellido?: string | null; empresa?: string | null; comercial?: string | null;
  comercial_email?: string | null; comercial_whatsapp?: string | null; base?: string | null }

function reemplazar(texto: string, d: Datos) {
  return texto.replace(VAR, (_m, k: string, def?: string) => {
    const v = String((d as Record<string, unknown>)[k.toLowerCase()] ?? '').trim();
    return v || (def ?? '').trim() || VARIABLES[k.toLowerCase()]?.defecto || '';
  });
}

function revisarVariables(texto: string, donde: string, errores: string[]) {
  for (const m of texto.matchAll(VAR)) {
    const k = m[1].toLowerCase();
    const v = VARIABLES[k];
    if (!v) { errores.push(`${donde}: «{{${m[1]}}}» no es una variable. Se pueden usar ${Object.keys(VARIABLES).map((x) => `{{${x}}}`).join(', ')}.`); continue; }
    if (!v.defecto && !(m[2] ?? '').trim()) errores.push(`${donde}: {{${k}}} necesita un valor por defecto para quien no lo tiene cargado, por ejemplo {{${k}|Hola}}.`);
  }
  // Llaves sueltas que no son una variable bien escrita: saldrían tal cual.
  const sinVars = texto.replace(VAR, '');
  if (/\{\{|\}\}/.test(sinVars)) errores.push(`${donde}: hay llaves {{ }} que no forman una variable.`);
}

// ---------- Validar ----------

const ACORTADORES = ['bit.ly', 'tinyurl.com', 'goo.gl', 't.co', 'ow.ly', 'is.gd', 'buff.ly', 'cutt.ly', 'rebrand.ly', 'shorturl.at', 'tiny.cc', 'rb.gy'];
function revisarLink(url: string, donde: string, errores: string[], opcional = false) {
  const u = (url ?? '').trim();
  if (!u) { if (!opcional) errores.push(`${donde}: falta el link.`); return; }
  let p: URL;
  try { p = new URL(u); } catch { errores.push(`${donde}: «${u}» no es un link.`); return; }
  if (p.protocol !== 'https:') errores.push(`${donde}: el link tiene que empezar con https://.`);
  if (ACORTADORES.includes(p.hostname.replace(/^www\./, ''))) errores.push(`${donde}: nada de acortadores (${p.hostname}); poné el link completo.`);
}
function revisarImagen(src: string, alt: string | undefined, donde: string, errores: string[]) {
  if (!(src ?? '').trim()) errores.push(`${donde}: falta subir la imagen.`);
  else revisarLink(src, `${donde} (imagen)`, errores);
  if (!(alt ?? '').trim()) errores.push(`${donde}: falta el texto alternativo de la imagen (lo que se lee si no se ve).`);
}
const LINKS_TEXTO = /\[([^\]]+)\]\(([^)\s]+)\)/g;

export const MAX_KB = 80;
export const AVISO_KB = 60;

const HEX = /^#[0-9a-f]{6}$/i;
const ALINEAR = ['left', 'center', 'right'];
const VER = ['todos', 'pc', 'movil'];
const rango = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
function revisarColor(c: unknown, donde: string, errores: string[]) {
  if (c !== undefined && c !== '' && !(typeof c === 'string' && HEX.test(c))) errores.push(`${donde}: el color tiene que ser del tipo #1A2B3C.`);
}
function revisarSi(si: unknown, donde: string, errores: string[]) {
  if (si === undefined || si === null) return;
  const x = si as Partial<Si>;
  if (typeof si !== 'object' || !x.campo || !(x.campo in CAMPOS_SI)) { errores.push(`${donde}: la condición para mostrarlo está mal (campo).`); return; }
  if (x.campo === 'base') {
    if (x.op !== 'es' && x.op !== 'no_es') errores.push(`${donde}: con la base del permiso, la condición es «es» o «no es».`);
    else if (!x.valor || !BASES[x.valor]) errores.push(`${donde}: la base del permiso de la condición no existe.`);
  } else if (x.op !== 'tiene' && x.op !== 'no_tiene') errores.push(`${donde}: con ${CAMPOS_SI[x.campo].toLowerCase()}, la condición es «tiene» o «no tiene».`);
}
// ¿Este contacto ve el bloque? Sin condición, sí.
export function cumple(si: Si | undefined, d: Datos) {
  if (!si) return true;
  const v = String((d as Record<string, unknown>)[si.campo] ?? '').trim();
  switch (si.op) {
    case 'tiene': return !!v;
    case 'no_tiene': return !v;
    case 'es': return v === si.valor;
    case 'no_es': return v !== si.valor;
    default: return true;
  }
}
// Cómo se lee una condición («Solo si tiene empresa»), para el editor, la vista previa y Claude.
export function textoSi(si: Si) {
  const c = CAMPOS_SI[si.campo]?.toLowerCase() ?? si.campo;
  if (si.campo === 'base') return `Solo si la base del permiso ${si.op === 'es' ? 'es' : 'no es'} «${BASES[si.valor ?? ''] ?? si.valor}»`;
  return `Solo si ${si.op === 'tiene' ? 'tiene' : 'no tiene'} ${c}`;
}
function revisarVer(v: unknown, donde: string, errores: string[]) {
  if (v !== undefined && !VER.includes(String(v))) errores.push(`${donde}: «mostrar en» tiene que ser todos, computadora o celular.`);
}
// Tamaños de letra permitidos: debajo de 12 px no se lee (y los filtros desconfían del texto chiquito).
const TAM: Record<string, [number, number]> = { titulo: [18, 40], texto: [12, 22] };
function revisarEstilo(b: Bloque, donde: string, errores: string[]) {
  const e = b.estilo ?? {};
  const m = b.movil ?? {};
  for (const al of [e.alinear, m.alinear]) if (al !== undefined && !ALINEAR.includes(String(al))) errores.push(`${donde}: la alineación tiene que ser izquierda, centro o derecha.`);
  revisarColor(e.color, `${donde} (color del texto)`, errores);
  revisarColor(e.fondo, `${donde} (color del botón)`, errores);
  const t = TAM[b.tipo];
  for (const tam of [e.tam, m.tam]) {
    if (tam === undefined) continue;
    if (!t) errores.push(`${donde}: este bloque no tiene tamaño de letra.`);
    else if (!rango(tam, t[0], t[1])) errores.push(`${donde}: el tamaño de letra va de ${t[0]} a ${t[1]} px.`);
  }
  revisarVer(b.ver, donde, errores);
  revisarSi(b.si, donde, errores);
}

// Revisa un bloque; devuelve si aporta texto (un mail que es solo imágenes no se puede guardar).
function revisarBloque(b: Bloque, donde: string, errores: string[], columnas: number): boolean {
  if (!b || !(TIPOS as readonly string[]).includes(b.tipo)) { errores.push(`${donde}: tipo de bloque desconocido.`); return false; }
  if (columnas > 1 && SOLO_UNA_COLUMNA.includes(b.tipo)) errores.push(`${donde}: ${b.tipo === 'productos' ? 'los productos' : 'el catálogo'} van en una sección de una sola columna.`);
  revisarEstilo(b, donde, errores);
  switch (b.tipo) {
    case 'titulo':
    case 'texto':
      revisarVariables(b.texto ?? '', donde, errores);
      for (const m of (b.texto ?? '').matchAll(LINKS_TEXTO)) revisarLink(m[2], donde, errores);
      if (!(b.texto ?? '').trim()) { errores.push(`${donde}: está vacío.`); return false; }
      return true;
    case 'imagen': revisarImagen(b.src, b.alt, donde, errores); revisarLink(b.url ?? '', donde, errores, true); return false;
    case 'boton':
      if (!(b.texto ?? '').trim()) errores.push(`${donde}: el botón no tiene texto.`);
      revisarVariables(b.texto ?? '', donde, errores);
      revisarLink(b.url, donde, errores);
      return false;
    case 'productos':
      if (!Array.isArray(b.items) || !b.items.length) { errores.push(`${donde}: agregá al menos un producto.`); return false; }
      if (b.items.length > 6) errores.push(`${donde}: hasta 6 productos.`);
      b.items.forEach((it, j) => {
        const d = `${donde}, producto ${j + 1}`;
        if (!(it.nombre ?? '').trim()) errores.push(`${d}: falta el nombre.`);
        revisarImagen(it.src, it.alt || it.nombre, d, errores);
        revisarLink(it.url, d, errores);
      });
      return true;
    case 'catalogo':
      if (!Number(b.documento_id)) errores.push(`${donde}: elegí el catálogo de Documentos.`);
      if (!(b.titulo ?? '').trim()) errores.push(`${donde}: falta el título.`);
      revisarVariables(`${b.titulo ?? ''} ${b.texto ?? ''}`, donde, errores);
      return true;
    case 'firma': return true;
    case 'separador': return false;
    case 'espaciador':
      if (!rango(b.alto, 8, 96)) errores.push(`${donde}: el espacio va de 8 a 96 px.`);
      return false;
    case 'redes': {
      const ls = Array.isArray(b.links) ? b.links : [];
      if (!ls.length) errores.push(`${donde}: agregá al menos una red.`);
      if (ls.length > 6) errores.push(`${donde}: hasta 6 redes.`);
      ls.forEach((l, j) => {
        if (!REDES[l?.red]) errores.push(`${donde}, red ${j + 1}: elegí cuál es.`);
        if (l?.red === 'whatsapp' && /^https:\/\/(wa\.me|api\.whatsapp\.com)\//.test(l.url ?? '')) return;
        revisarLink(l?.url, `${donde}, ${REDES[l?.red] ?? `red ${j + 1}`}`, errores);
      });
      return false;
    }
    case 'destacado':
      if (!(b.titulo ?? '').trim()) errores.push(`${donde}: falta el título.`);
      if ((b.codigo ?? '').length > 40) errores.push(`${donde}: el código es muy largo (hasta 40 caracteres).`);
      revisarVariables(`${b.titulo ?? ''} ${b.texto ?? ''}`, donde, errores);
      for (const m of (b.texto ?? '').matchAll(LINKS_TEXTO)) revisarLink(m[2], donde, errores);
      return !!(b.titulo ?? '').trim();
    case 'video':
      revisarImagen(b.src, b.alt, `${donde} (miniatura)`, errores);
      revisarLink(b.url, donde, errores);
      return false;
    case 'tabla': {
      const fs = Array.isArray(b.filas) ? b.filas : [];
      if (!fs.length || fs.every((f) => !Array.isArray(f) || f.every((c) => !String(c ?? '').trim()))) { errores.push(`${donde}: la tabla está vacía.`); return false; }
      if (fs.length > 20) errores.push(`${donde}: hasta 20 filas.`);
      const n = Array.isArray(fs[0]) ? fs[0].length : 0;
      if (n < 1 || n > 4 || fs.some((f) => !Array.isArray(f) || f.length !== n)) errores.push(`${donde}: todas las filas tienen que tener las mismas columnas (de 1 a 4).`);
      revisarVariables(fs.flat().join(' '), donde, errores);
      return true;
    }
  }
  return false;
}

export function validar(p: Plantilla) {
  const errores: string[] = [];
  const avisos: string[] = [];
  const asunto = (p.asunto ?? '').trim();
  if (!asunto) errores.push('Falta el asunto.');
  if (asunto.length > 120) errores.push('El asunto es muy largo (hasta 120 caracteres; mejor menos de 60).');
  else if (asunto.length > 60) avisos.push('El asunto pasa los 60 caracteres: en el celular se corta.');
  const letras = asunto.replace(/[^a-záéíóúñü]/gi, '');
  if (letras.length >= 8 && letras === letras.toUpperCase()) avisos.push('El asunto está todo en mayúsculas: los filtros de spam lo castigan.');
  if (/[!?¡¿]{2,}|\$\$|%{2,}/.test(asunto)) avisos.push('El asunto tiene signos de más (!!, ??, $$).');
  revisarVariables(asunto, 'Asunto', errores);
  const pre = (p.preheader ?? '').trim();
  if (!pre) avisos.push('Sin preheader: la bandeja va a mostrar el principio del mail al lado del asunto.');
  if (pre.length > 150) errores.push('El preheader es muy largo (hasta 150 caracteres).');
  revisarVariables(pre, 'Preheader', errores);
  if (!Array.isArray(p.bloques) || !p.bloques.length) errores.push('El mail no tiene contenido.');
  let hayTexto = false;
  let n = 0;
  (Array.isArray(p.bloques) ? p.bloques : []).forEach((f, i) => {
    if (!esSeccion(f)) { n++; if (revisarBloque(f, `Bloque ${n}`, errores, 1)) hayTexto = true; return; }
    const donde = `Sección ${i + 1}`;
    const cols = Array.isArray(f.columnas) ? f.columnas : [];
    if (!cols.length || cols.length > MAX_COLUMNAS) { errores.push(`${donde}: tiene que tener de 1 a ${MAX_COLUMNAS} columnas.`); return; }
    if (f.anchos !== undefined) {
      const an = Array.isArray(f.anchos) ? f.anchos.map(Number) : [];
      if (an.length !== cols.length || an.some((x) => !Number.isInteger(x) || x < 15) || an.reduce((x, y) => x + y, 0) !== 100) {
        errores.push(`${donde}: los anchos de las columnas tienen que sumar 100% y ninguna puede tener menos de 15%.`);
      }
    }
    revisarColor(f.estilo?.fondo, `${donde} (fondo)`, errores);
    if (f.estilo?.espacio !== undefined && !rango(f.estilo.espacio, 0, 64)) errores.push(`${donde}: el espacio arriba y abajo va de 0 a 64 px.`);
    revisarVer(f.ver, donde, errores);
    revisarSi(f.si, donde, errores);
    if (f.guardada !== undefined && !(Number.isInteger(f.guardada?.id) && f.guardada.id > 0 && Number.isInteger(f.guardada?.version) && f.guardada.version > 0)) {
      errores.push(`${donde}: la referencia a la sección del equipo está mal.`);
    }
    cols.forEach((c, j) => {
      const bs = Array.isArray(c?.bloques) ? c.bloques : [];
      if (!bs.length) avisos.push(`${donde}${cols.length > 1 ? `, columna ${j + 1}` : ''}: está vacía.`);
      for (const bl of bs) { n++; if (revisarBloque(bl, `Bloque ${n}`, errores, cols.length)) hayTexto = true; }
    });
  });
  if (n > 120) errores.push('El mail tiene demasiados bloques (hasta 120).');
  if ((p.bloques ?? []).length && !hayTexto) errores.push('El mail no puede ser solo imágenes: sumá un título o un texto (los filtros de spam desconfían de un mail que es una imagen).');
  // Parte 4.3: la revisión antispam (antispam.ts).
  const spam = revisarSpam({ asunto: p.asunto ?? '', preheader: p.preheader ?? '', bloques: Array.isArray(p.bloques) ? p.bloques : [] });
  return { errores: [...errores, ...spam.errores], avisos: [...avisos, ...spam.avisos], riesgo: spam.riesgo };
}

// ---------- Pie legal (LEG-01) ----------

export interface Pie { razon_social: string; domicilio: string; motivos: Record<string, string>; sin_base: string }
export const PIE_DEFAULT: Pie = {
  razon_social: EMPRESA.razonSocial,
  domicilio: '',
  motivos: {
    suscripcion: 'te suscribiste a nuestras novedades',
    cliente: `sos cliente de ${EMPRESA.nombre}`,
    presupuesto: 'nos pediste un presupuesto',
    evento: 'nos dejaste tus datos en un evento o feria',
    manual: 'nos diste tu permiso para recibir novedades',
    conversacion: 'estuviste en contacto con nuestro equipo comercial',
  },
  sin_base: `tenés relación con ${EMPRESA.nombre}`,
};
// Las dos normas, transcriptas tal cual (copiadas del texto oficial el 03/12/2026). No se editan.
export const NORMAS = [
  'Ley 25.326, art. 27, inc. 3: «El titular podrá en cualquier momento solicitar el retiro o bloqueo de su nombre de los bancos de datos a los que se refiere el presente artículo.»',
  'Decreto 1558/2001, Anexo I, art. 27, párrafo tercero: «En toda comunicación con fines de publicidad que se realice por correo, teléfono, correo electrónico, Internet u otro medio a distancia a conocer, se deberá indicar, en forma expresa y destacada, la posibilidad del titular del dato de solicitar el retiro o bloqueo, total o parcial, de su nombre de la base de datos. A pedido del interesado, se deberá informar el nombre del responsable o usuario del banco de datos que proveyó la información.»',
];

export async function leerPie(db: D1Database): Promise<Pie> {
  const r = await db.prepare("SELECT value FROM settings WHERE key = 'mk_pie'").first<{ value: string }>();
  let g: Partial<Pie> = {};
  try { g = r ? JSON.parse(r.value) : {}; } catch { /* default */ }
  return { ...PIE_DEFAULT, ...g, motivos: { ...PIE_DEFAULT.motivos, ...(g.motivos ?? {}) } };
}

export async function verPie(db: D1Database, ctx: Ctx) {
  asegurarVer(ctx.user);
  const { results } = await db.prepare(`SELECT c.antes, c.despues, c.created_at, u.name AS quien FROM mk_config_cambios c LEFT JOIN users u ON u.id = c.user_id
    WHERE c.clave = 'mk_pie' ORDER BY c.created_at DESC LIMIT 30`).all();
  return { pie: await leerPie(db), normas: NORMAS, bases: BASES, puede_cambiar: ctx.user.role === 'admin', cambios: results };
}

export async function guardarPie(db: D1Database, ctx: Ctx, body: Partial<Pie>) {
  if (ctx.user.role !== 'admin') throw new HttpError(403, 'El pie legal lo cambia un administrador.');
  const antes = await leerPie(db);
  const txt = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
  const nuevo: Pie = {
    razon_social: txt(body.razon_social ?? antes.razon_social, 200),
    domicilio: txt(body.domicilio ?? antes.domicilio, 300),
    sin_base: txt(body.sin_base ?? antes.sin_base, 200),
    motivos: Object.fromEntries(Object.keys(BASES).map((k) => [k, txt(body.motivos?.[k] ?? antes.motivos[k], 200)])),
  };
  if (!nuevo.razon_social) throw new HttpError(400, 'Falta la razón social.');
  if (!nuevo.sin_base || Object.values(nuevo.motivos).some((m) => !m)) throw new HttpError(400, 'Cada base del permiso necesita su «por qué le llega».');
  if (JSON.stringify(nuevo) === JSON.stringify(antes)) return verPie(db, ctx);
  await db.batch([
    db.prepare("INSERT INTO settings (key, value) VALUES ('mk_pie', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(nuevo)),
    db.prepare("INSERT INTO mk_config_cambios (clave, antes, despues, user_id) VALUES ('mk_pie', ?, ?, ?)").bind(JSON.stringify(antes), JSON.stringify(nuevo), ctx.user.id),
  ]);
  return verPie(db, ctx);
}

// ---------- La marca (parte 4.5) ----------
//
// Los colores, el botón y el logo del marco de todos los mails. La cambia solo Admin y cada cambio queda registrado; Marketing
// la ve. Vale para todas las plantillas (también las que ya existen) desde la próxima vista previa o envío. Los colores
// tienen que leerse: el servidor no deja guardar un texto o un botón con poco contraste.

export interface Marca {
  principal: string;     // títulos, links y fondo del encabezado
  acento: string;        // la línea de abajo del encabezado
  texto: string;         // el texto de los párrafos
  fondo: string;         // el fondo alrededor del mail y de los destacados
  boton: string; boton_texto: string; redondeo: number;   // el botón por defecto
  encabezado: 'color' | 'blanco';   // el encabezado con el color principal (y el logo claro) o blanco (y el logo a color)
  logo_claro: string;    // logo blanco o claro, para el encabezado de color (vacío: el de la empresa)
  logo_color: string;    // logo a color, para el encabezado blanco
}
export const MARCA_DEFAULT: Marca = { principal: EMPRESA.colores.principal, acento: EMPRESA.colores.acento, texto: '#1f2333', fondo: '#f2f3f7', boton: EMPRESA.colores.boton, boton_texto: '#ffffff', redondeo: 8,
  encabezado: 'color', logo_claro: '', logo_color: '' };

export async function leerMarca(db: D1Database): Promise<Marca> {
  const r = await db.prepare("SELECT value FROM settings WHERE key = 'mk_marca'").first<{ value: string }>();
  let g: Partial<Marca> = {};
  try { g = r ? JSON.parse(r.value) : {}; } catch { /* default */ }
  return { ...MARCA_DEFAULT, ...g };
}
export async function verMarca(db: D1Database, ctx: Ctx) {
  asegurarVer(ctx.user);
  const { results } = await db.prepare(`SELECT c.created_at, u.name AS quien FROM mk_config_cambios c LEFT JOIN users u ON u.id = c.user_id
    WHERE c.clave = 'mk_marca' ORDER BY c.created_at DESC LIMIT 30`).all();
  return { marca: await leerMarca(db), defecto: MARCA_DEFAULT, puede_cambiar: ctx.user.role === 'admin', cambios: results };
}
export async function guardarMarca(db: D1Database, ctx: Ctx, body: Partial<Marca>) {
  if (ctx.user.role !== 'admin') throw new HttpError(403, 'La marca la cambia un administrador.');
  const antes = await leerMarca(db);
  const m: Marca = { ...antes };
  const errores: string[] = [];
  const colores: Array<[keyof Marca, string]> = [['principal', 'El color principal'], ['acento', 'El color de acento'], ['texto', 'El color del texto'], ['fondo', 'El color de fondo'],
    ['boton', 'El color del botón'], ['boton_texto', 'El color del texto del botón']];
  for (const [k, nombre] of colores) {
    if (body[k] === undefined) continue;
    const v = String(body[k]).trim().toLowerCase();
    if (!HEX.test(v)) errores.push(`${nombre} tiene que ser del tipo #1A2B3C.`);
    else (m as unknown as Record<string, unknown>)[k] = v;
  }
  if (body.redondeo !== undefined) { if (!rango(body.redondeo, 0, 24)) errores.push('El redondeo del botón va de 0 a 24 px.'); else m.redondeo = Math.round(body.redondeo); }
  if (body.encabezado !== undefined) { if (!['color', 'blanco'].includes(body.encabezado)) errores.push('El encabezado es «color» o «blanco».'); else m.encabezado = body.encabezado; }
  for (const k of ['logo_claro', 'logo_color'] as const) {
    if (body[k] === undefined) continue;
    const v = String(body[k] ?? '').trim();
    if (v && !/^https:\/\/\S+$/.test(v)) errores.push('El logo tiene que ser un link https:// (subilo con el botón).');
    else m[k] = v.slice(0, 500);
  }
  if (errores.length) throw new HttpError(400, errores.join(' '));
  // Que se lea: el texto y los títulos sobre el blanco del mail, y el texto del botón sobre el botón.
  if (contraste(m.texto, '#ffffff') < 4.5) errores.push('El color del texto se lee poco sobre el blanco del mail: elegí uno más oscuro.');
  if (contraste(m.principal, '#ffffff') < 3) errores.push('El color principal (títulos y links) se lee poco sobre el blanco: elegí uno más oscuro.');
  if (contraste(m.boton_texto, m.boton) < 3) errores.push('El texto del botón se lee poco sobre el color del botón.');
  if (m.encabezado === 'blanco' && !m.logo_color) errores.push('Para el encabezado blanco falta el logo a color.');
  if (errores.length) throw new HttpError(400, errores.join(' '));
  if (JSON.stringify(m) === JSON.stringify(antes)) return verMarca(db, ctx);
  await db.batch([
    db.prepare("INSERT INTO settings (key, value) VALUES ('mk_marca', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(m)),
    db.prepare("INSERT INTO mk_config_cambios (clave, antes, despues, user_id) VALUES ('mk_marca', ?, ?, ?)").bind(JSON.stringify(antes), JSON.stringify(m), ctx.user.id),
  ]);
  return verMarca(db, ctx);
}

// ---------- Armar el mail ----------

// Los colores con que se arma el mail. Son los de la marca: armar() los pone al empezar y los vuelve a los de fábrica al
// terminar (es sincrónica, así que no se mezclan dos mails).
const C_BASE = { navy: EMPRESA.colores.principal, verde: EMPRESA.colores.acento, texto: '#1f2333', suave: '#5b6070', fondo: '#f2f3f7', papel: '#ffffff', linea: '#e3e5ec' };
let C = C_BASE;
const BTN_BASE = { fondo: EMPRESA.colores.boton, texto: '#ffffff', radio: 8 };
let BTN = BTN_BASE;
const FUENTE = "'Poppins', 'Segoe UI', Helvetica, Arial, sans-serif";
const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Texto con **negrita** y [links](https://…), en párrafos (línea en blanco) y saltos de línea.
// Parte 4.2: además, *cursiva* y listas (un párrafo con todas sus líneas empezando con «- »).
const enLinea = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>')
  .replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, (_m, txt, url) => `<a href="${url}" style="color:${C.navy};text-decoration:underline">${txt}</a>`);
const esLista = (par: string) => par.split('\n').every((l) => /^\s*[-•]\s+/.test(l));
function textoHtml(t: string, color = C.texto, tam = 16) {
  const estilo = `font-family:${FUENTE};font-size:${tam}px;line-height:1.55;color:${color}`;
  return t.trim().split(/\n\s*\n/).map((par) => {
    if (esLista(par)) {
      return `<ul class="mk-t" style="margin:0 0 14px;padding-left:22px;${estilo}">${par.split('\n').map((l) => `<li style="margin:0 0 4px">${enLinea(l.replace(/^\s*[-•]\s+/, ''))}</li>`).join('')}</ul>`;
    }
    return `<p class="mk-t" style="margin:0 0 14px;${estilo}">${enLinea(par).replace(/\n/g, '<br>')}</p>`;
  }).join('');
}
function textoPlano(t: string) {
  return t.trim().replace(/\*\*(.+?)\*\*/g, '$1').replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1$2')
    .replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, '$1 ($2)').replace(/^\s*•\s+/gm, '- ');
}
const boton = (texto: string, url: string, fondo: string = BTN.fondo, alinear: Alinear = 'left') => `<table role="presentation" cellpadding="0" cellspacing="0" border="0"${alinear !== 'left' ? ` align="${alinear}"` : ''} style="margin:6px ${alinear === 'center' ? 'auto' : '0'} 18px"><tr>
  <td class="mk-btn" bgcolor="${fondo}" style="border-radius:${BTN.radio}px"><a href="${esc(url)}" style="display:inline-block;padding:13px 26px;font-family:${FUENTE};font-size:16px;font-weight:600;color:${fondo === BTN.fondo ? BTN.texto : '#ffffff'};text-decoration:none;border-radius:${BTN.radio}px">${esc(texto)}</a></td>
</tr></table>`;
const fila = (inner: string, pad = '0 32px') => `<tr><td class="mk-pad" style="padding:${pad}">${inner}</td></tr>`;

// Parte 7 (seguimiento.ts): con la medición de aperturas y clics prendida, el pie lo dice (ley 25.326: la persona sabe qué
// se registra de ella).
export const AVISO_SEGUIMIENTO = 'Para mejorar lo que te mandamos, registramos si abrís este mail y qué links tocás.';

export interface Opciones { origin: string; datos: Datos; pie: Pie; marca?: Marca; catalogos: Map<number, { nombre: string; tapa: boolean }>; oscuro?: boolean;
  /** Parte 7: si el mail mide aperturas y clics, el pie lo avisa (seguimiento.ts). */
  seguimiento?: boolean;
  bajaUrl?: string; preferenciasUrl?: string; catalogoUrl?: (docId: number) => string }

// Ancho útil del mail (600 px menos 32 de margen de cada lado) y, en una sección con columnas, el de cada columna.
const ANCHO = 536;
const ANCHO_COLUMNAS = 552; // 600 menos 24 de cada lado; cada columna tiene 8 px de cada lado
const anchoColumna = (pct: number) => Math.floor((ANCHO_COLUMNAS * pct) / 100) - 16;

// El HTML de un bloque, sin la fila que lo contiene, para el ancho disponible.
function bloqueHtml(b: Bloque, ancho: number, o: Opciones, r: (s: string | undefined) => string): { html: string; texto: string[]; pad?: string } {
  const d = o.datos;
  const e = b.estilo ?? {};
  const al = e.alinear;
  switch (b.tipo) {
    case 'titulo':
      return { html: `<h1 class="mk-t" style="margin:0 0 14px;font-family:${FUENTE};font-size:${e.tam ?? 24}px;line-height:1.3;font-weight:700;color:${e.color || C.navy}${al ? `;text-align:${al}` : ''}">${esc(r(b.texto))}</h1>`,
        texto: [r(b.texto).toUpperCase(), ''] };
    case 'texto': {
      const h = textoHtml(r(b.texto), e.color || C.texto, e.tam ?? 16);
      return { html: al ? `<div style="text-align:${al}">${h}</div>` : h, texto: [textoPlano(r(b.texto)), ''] };
    }
    case 'imagen': {
      const margen = al === 'center' ? '0 auto 18px' : al === 'right' ? '0 0 18px auto' : '0 0 18px';
      const img = `<img src="${esc(b.src)}" alt="${esc(b.alt)}" width="${ancho}" style="display:block;width:100%;max-width:${ancho}px;height:auto;border:0;border-radius:8px;margin:${margen}">`;
      return { html: b.url ? `<a href="${esc(b.url)}">${img}</a>` : img, texto: [`[${b.alt}]${b.url ? ` ${b.url}` : ''}`, ''] };
    }
    case 'boton': return { html: boton(r(b.texto), b.url, e.fondo || BTN.fondo, al ?? 'left'), texto: [`${r(b.texto)}: ${b.url}`, ''] };
    case 'productos': {
      const items = (b.items ?? []).slice(0, 6);
      const celdas = items.map((it) => `<td class="mk-col" width="50%" valign="top" style="padding:0 8px 18px;width:50%">
          <a href="${esc(it.url)}" style="text-decoration:none"><img src="${esc(it.src)}" alt="${esc(it.alt || it.nombre)}" width="252" style="display:block;width:100%;max-width:252px;height:auto;border:0;border-radius:8px;background:${C.fondo}"></a>
          <p class="mk-t" style="margin:10px 0 2px;font-family:${FUENTE};font-size:15px;font-weight:600;color:${C.texto}"><a href="${esc(it.url)}" style="color:${C.texto};text-decoration:none">${esc(it.nombre)}</a></p>
          ${it.detalle ? `<p class="mk-s" style="margin:0;font-family:${FUENTE};font-size:14px;color:${C.suave}">${esc(it.detalle)}</p>` : ''}</td>`);
      const filas: string[] = [];
      for (let i = 0; i < celdas.length; i += 2) filas.push(`<tr>${celdas[i]}${celdas[i + 1] ?? '<td class="mk-col" width="50%" style="width:50%"></td>'}</tr>`);
      return { html: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 -8px">${filas.join('')}</table>`,
        texto: [...items.map((it) => `- ${it.nombre}${it.detalle ? ` (${it.detalle})` : ''}: ${it.url}`), ''], pad: '0 24px' };
    }
    case 'catalogo': {
      const doc = o.catalogos.get(Number(b.documento_id));
      const url = o.catalogoUrl ? o.catalogoUrl(Number(b.documento_id)) : '#';
      const tapa = doc?.tapa ? `<a href="${esc(url)}"><img src="${o.origin}/d/mk/tapa/${Number(b.documento_id)}" alt="${esc(r(b.titulo))}" width="180" style="display:block;width:180px;max-width:100%;height:auto;border:0;border-radius:6px;box-shadow:0 6px 18px rgba(0,0,0,.12)"></a>` : '';
      return { html: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="mk-caja" style="background:${C.fondo};border-radius:12px;margin:0 0 18px"><tr>
          ${tapa ? `<td class="mk-col" width="200" valign="top" style="padding:20px 0 20px 20px;width:200px">${tapa}</td>` : ''}
          <td class="mk-col" valign="middle" style="padding:20px">
            <p class="mk-t" style="margin:0 0 8px;font-family:${FUENTE};font-size:19px;font-weight:700;color:${C.navy}">${esc(r(b.titulo))}</p>
            ${b.texto ? textoHtml(r(b.texto)) : ''}${boton(r(b.boton) || 'Ver el catálogo', url)}
          </td></tr></table>`,
        texto: [r(b.titulo), ...(b.texto ? [textoPlano(r(b.texto))] : []), `${r(b.boton) || 'Ver el catálogo'}: ${url}`, ''] };
    }
    case 'firma': {
      const nombre = (d.comercial ?? '').trim();
      const lineas = nombre
        ? [`<strong>${esc(nombre)}</strong>`, EMPRESA.nombreCompleto, d.comercial_email ? `<a href="mailto:${esc(d.comercial_email)}" style="color:${C.navy}">${esc(d.comercial_email)}</a>` : '',
          d.comercial_whatsapp ? `WhatsApp ${esc(d.comercial_whatsapp)}` : ''].filter(Boolean)
        : [`<strong>El equipo de ${EMPRESA.nombre}</strong>`, EMPRESA.nombreCompleto];
      return { html: `<p class="mk-t" style="margin:4px 0 18px;font-family:${FUENTE};font-size:15px;line-height:1.5;color:${C.texto}${al ? `;text-align:${al}` : ''}">${lineas.join('<br>')}</p>`,
        texto: [...(nombre ? [nombre, EMPRESA.nombreCompleto, d.comercial_email ?? '', d.comercial_whatsapp ? `WhatsApp ${d.comercial_whatsapp}` : ''].filter(Boolean) : [`El equipo de ${EMPRESA.nombre}`, EMPRESA.nombreCompleto]), ''] };
    }
    case 'separador':
      return { html: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="mk-linea" style="border-top:1px solid ${C.linea};font-size:0;line-height:0;height:1px;padding:0">&nbsp;</td></tr></table>`,
        texto: ['—', ''], pad: '4px 32px 20px' };
    case 'espaciador': {
      const h = Math.round(Number(b.alto) || 24);
      return { html: `<div style="height:${h}px;line-height:${h}px;font-size:1px">&nbsp;</div>`, texto: [] };
    }
    case 'redes': {
      const ls = (b.links ?? []).filter((l) => REDES[l.red]);
      const pills = ls.map((l) => `<a href="${esc(l.url)}" style="display:inline-block;margin:0 4px 8px;padding:7px 14px;border:1px solid ${C.linea};border-radius:999px;font-family:${FUENTE};font-size:14px;font-weight:600;color:${C.navy};text-decoration:none">${REDES[l.red]}</a>`);
      return { html: `<div class="mk-t" style="text-align:${al ?? 'center'};margin:0 0 10px">${pills.join('')}</div>`,
        texto: [ls.map((l) => `${REDES[l.red]}: ${l.url}`).join('\n'), ''] };
    }
    case 'destacado': {
      const fondo = e.fondo || C.fondo;
      const codigo = (b.codigo ?? '').trim();
      return { html: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="mk-caja" bgcolor="${fondo}" style="background:${fondo};border-radius:12px;margin:0 0 18px"><tr>
          <td style="padding:22px;text-align:${al ?? 'center'}">
            <p class="mk-t" style="margin:0 0 8px;font-family:${FUENTE};font-size:20px;font-weight:700;color:${e.color || C.navy}">${esc(r(b.titulo))}</p>
            ${b.texto ? textoHtml(r(b.texto), C.texto, 15) : ''}
            ${codigo ? `<p class="mk-t" style="margin:4px 0 0;font-family:'Courier New',monospace;font-size:20px;font-weight:700;letter-spacing:2px;color:${C.texto}"><span style="display:inline-block;padding:8px 16px;border:2px dashed ${C.navy};border-radius:8px">${esc(codigo)}</span></p>` : ''}
          </td></tr></table>`,
        texto: [r(b.titulo), ...(b.texto ? [textoPlano(r(b.texto))] : []), ...(codigo ? [`Código: ${codigo}`] : []), ''] };
    }
    case 'video': {
      const img = `<img src="${esc(b.src)}" alt="${esc(b.alt)}" width="${ancho}" style="display:block;width:100%;max-width:${ancho}px;height:auto;border:0;border-radius:8px">`;
      return { html: `<a href="${esc(b.url)}" style="text-decoration:none">${img}</a>
          <p class="mk-t" style="margin:8px 0 18px;font-family:${FUENTE};font-size:15px;font-weight:600;text-align:${al ?? 'left'}"><a href="${esc(b.url)}" style="color:${C.navy};text-decoration:none">&#9654; Ver el video</a></p>`,
        texto: [`Video: ${b.alt} ${b.url}`, ''] };
    }
    case 'tabla': {
      const fs = (b.filas ?? []).slice(0, 20);
      const filas = fs.map((f, i) => {
        const cab = !!b.encabezado && i === 0;
        return `<tr>${f.map((c) => `<td class="mk-t mk-linea" style="padding:9px 10px;border-bottom:1px solid ${C.linea};font-family:${FUENTE};font-size:15px;color:${C.texto};${cab ? 'font-weight:700;' : ''}text-align:${al ?? 'left'}">${enLinea(r(String(c ?? '')))}</td>`).join('')}</tr>`;
      });
      return { html: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px;border-collapse:collapse">${filas.join('')}</table>`,
        texto: [fs.map((f) => f.map((c) => textoPlano(r(String(c ?? '')))).join(' | ')).join('\n'), ''] };
    }
  }
  return { html: '', texto: [] };
}

// Mostrar solo en un dispositivo: lo de celular se esconde en computadora (también en Outlook) y se muestra con la media
// query; lo de computadora se esconde con la media query.
const OCULTO_PC = 'display:none;max-height:0;overflow:hidden;mso-hide:all';
function envolverVer(html: string, ver: Ver | undefined, clase = '') {
  const cls = [clase, ver === 'pc' ? 'mk-solo-pc' : ver === 'movil' ? 'mk-solo-movil' : ''].filter(Boolean).join(' ');
  if (!cls) return html;
  return `<div class="${cls}"${ver === 'movil' ? ` style="${OCULTO_PC}"` : ''}>${html}</div>`;
}

export function armar(p: Plantilla, o: Opciones) {
  const m = o.marca ?? MARCA_DEFAULT;
  C = { ...C_BASE, navy: m.principal, verde: m.acento, texto: m.texto, fondo: m.fondo };
  BTN = { fondo: m.boton, texto: m.boton_texto, radio: m.redondeo };
  try { return armarConMarca(p, o, m); } finally { C = C_BASE; BTN = BTN_BASE; }
}
function armarConMarca(p: Plantilla, o: Opciones, m: Marca) {
  const d = o.datos;
  const r = (s: string | undefined) => reemplazar(s ?? '', d);
  const html: string[] = [];
  const texto: string[] = [];
  const movilCss: string[] = [];
  let k = 0;
  // Cada bloque con algo propio para el celular lleva una clase mk-bN, y la media query le cambia tamaño o alineación.
  const bloque = (b: Bloque, ancho: number) => {
    const x = bloqueHtml(b, ancho, o, r);
    // El texto plano es uno solo: va la versión de computadora (lo que es solo de celular no se repite).
    if (b.ver !== 'movil') texto.push(...x.texto);
    k++;
    const m = b.movil ?? {};
    let clase = '';
    if (m.tam !== undefined || m.alinear) {
      clase = `mk-b${k}`;
      const reglas = [m.tam !== undefined ? `font-size:${Number(m.tam)}px!important` : '', m.alinear ? `text-align:${m.alinear}!important` : ''].filter(Boolean).join(';');
      movilCss.push(`.${clase},.${clase} .mk-t{${reglas}}`);
      if (m.alinear && b.tipo === 'imagen') movilCss.push(`.${clase} img{margin-left:${m.alinear === 'left' ? '0' : 'auto'}!important;margin-right:${m.alinear === 'right' ? '0' : 'auto'}!important}`);
    }
    return { html: envolverVer(x.html, b.ver, clase), pad: x.pad };
  };
  let ocultos = 0;
  const ve = (x: { si?: Si }) => { if (cumple(x.si, d)) return true; ocultos++; return false; };
  for (const f of p.bloques ?? []) {
    if (!f) continue;
    if (!ve(f)) continue;
    if (!esSeccion(f)) { const x = bloque(f, ANCHO); html.push(fila(x.html, x.pad)); continue; }
    const cols = (f.columnas ?? []).slice(0, MAX_COLUMNAS).map((c) => ({ ...c, bloques: (c.bloques ?? []).filter(ve) }));
    const fondo = f.estilo?.fondo;
    const esp = f.estilo?.espacio;
    let filas: string;
    if (cols.length <= 1) {
      filas = (cols[0]?.bloques ?? []).map((b) => { const x = bloque(b, ANCHO); return fila(x.html, x.pad); }).join('\n');
    } else {
      const anchos = anchosDe(f);
      const celdas = cols.map((c, j) => `<td class="mk-col" width="${anchos[j]}%" valign="top" dir="ltr" style="padding:0 8px;width:${anchos[j]}%">
          ${(c.bloques ?? []).map((b) => bloque(b, anchoColumna(anchos[j])).html).join('\n')}</td>`);
      // Invertir en el celular: las columnas van al revés en el HTML y dir="rtl" las vuelve a poner en orden en la
      // computadora; en el celular se apilan en el orden del HTML, o sea invertidas.
      const inv = !!f.movil?.invertir;
      filas = fila(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"${inv ? ' dir="rtl"' : ''}><tr>${(inv ? [...celdas].reverse() : celdas).join('')}</tr></table>`, '0 24px');
    }
    if (!fondo && esp === undefined && (!f.ver || f.ver === 'todos')) { html.push(filas); continue; }
    const caja = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${filas}</table>`;
    html.push(`<tr><td${fondo ? ` class="mk-secf" bgcolor="${fondo}"` : ''} style="${fondo ? `background:${fondo};` : ''}padding:${esp ?? (fondo ? 24 : 0)}px 0${fondo && esp === undefined ? ' 6px' : ''}">${envolverVer(caja, f.ver)}</td></tr>`);
  }

  // Pie legal: lo arma el Hub, no la plantilla.
  const pie = o.pie;
  const motivo = (d.base && pie.motivos[d.base]) || pie.sin_base;
  const baja = o.bajaUrl ?? '#';
  const pref = o.preferenciasUrl ?? '#';
  const quien = `${pie.razon_social}${pie.domicilio ? `, ${pie.domicilio}` : ''}`;
  const pieHtml = `<p class="mk-s" style="margin:0 0 10px;font-family:${FUENTE};font-size:13px;line-height:1.5;color:${C.suave}">
      Te escribe ${esc(quien)}, porque ${esc(motivo)}. <strong>Podés pedir en cualquier momento que retiremos o bloqueemos tus datos de esta base, en forma total o parcial:</strong>
      <a href="${esc(baja)}" style="color:${C.navy};font-weight:600">Darme de baja</a> · <a href="${esc(pref)}" style="color:${C.navy}">Elegir qué recibir</a></p>
    ${o.seguimiento ? `<p class="mk-s" style="margin:0 0 8px;font-family:${FUENTE};font-size:11px;line-height:1.45;color:${C.suave}">${esc(AVISO_SEGUIMIENTO)}</p>` : ''}
    ${NORMAS.map((n) => `<p class="mk-s" style="margin:0 0 8px;font-family:${FUENTE};font-size:11px;line-height:1.45;color:${C.suave}">${esc(n)}</p>`).join('')}`;
  texto.push('—', `Te escribe ${quien}, porque ${motivo}. Podés pedir en cualquier momento que retiremos o bloqueemos tus datos de esta base, en forma total o parcial.`,
    `Darme de baja: ${baja}`, `Elegir qué recibir: ${pref}`, ...(o.seguimiento ? [AVISO_SEGUIMIENTO] : []), '', ...NORMAS);

  const oscuroCss = `.mk-fondo{background:#121212!important}.mk-papel{background:#1e1f24!important}.mk-t,.mk-t a{color:#f1f1f4!important}
    .mk-s{color:#b8bcc8!important}.mk-s a{color:#a9b0ff!important}.mk-caja{background:#2a2b31!important}.mk-linea{border-color:#3a3b42!important}.mk-pie{background:#17181c!important}.mk-secf{background:#2a2b31!important}`;
  // El encabezado: con el color principal y el logo claro, o blanco con el logo a color (en modo oscuro pasa al claro).
  const logoClaro = esc(m.logo_claro || `${o.origin}${EMPRESA.logoClaro}`);
  const logo = (src: string, extra = '', clase = '') => `<img${clase ? ` class="${clase}"` : ''} src="${src}" alt="${EMPRESA.nombre}" width="110" style="display:block;width:110px;height:auto;border:0${extra}">`;
  const cabecera = m.encabezado === 'blanco' && m.logo_color
    ? `<tr><td class="mk-cab mk-pad" bgcolor="#ffffff" style="background:#ffffff;padding:22px 32px">${logo(esc(m.logo_color), '', 'mk-logo-c')}<!--[if !mso]><!-->${logo(logoClaro, ';display:none;max-height:0;overflow:hidden', 'mk-logo-o')}<!--<![endif]--></td></tr>`
    : `<tr><td bgcolor="${C.navy}" style="background:${C.navy};padding:22px 32px" class="mk-pad">${logo(logoClaro)}</td></tr>`;
  const oscuroMarca = `${oscuroCss}.mk-cab{background:#1e1f24!important}.mk-logo-c{display:none!important}.mk-logo-o{display:block!important;max-height:none!important}`;
  const preheader = r(p.preheader).trim();
  const asunto = r(p.asunto).trim();
  const doc = `<!DOCTYPE html>
<html lang="es" xmlns="http://www.w3.org/1999/xhtml"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${esc(asunto)}</title>
<!--[if mso]><style>table,td,p,a,h1{font-family:Arial,sans-serif!important}</style><![endif]-->
<style>
  body{margin:0;padding:0;width:100%!important;-webkit-text-size-adjust:100%}
  @media only screen and (max-width:620px){.mk-papel{width:100%!important;border-radius:0!important}.mk-pad{padding-left:20px!important;padding-right:20px!important}
    .mk-col{display:block!important;width:100%!important;padding-left:0!important;padding-right:0!important}
    .mk-solo-pc{display:none!important}.mk-solo-movil{display:block!important;max-height:none!important;overflow:visible!important}
    ${movilCss.join('')}}
  @media (prefers-color-scheme:dark){${oscuroMarca}}
  ${o.oscuro ? oscuroMarca : ''}
</style></head>
<body class="mk-fondo" style="margin:0;padding:0;background:${C.fondo}">
${preheader ? `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:${C.fondo}">${esc(preheader)}${'&#8199;&#65279;&#847; '.repeat(40)}</div>` : ''}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="mk-fondo" bgcolor="${C.fondo}" style="background:${C.fondo}"><tr><td align="center" style="padding:24px 0">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" class="mk-papel" bgcolor="${C.papel}" style="width:600px;max-width:600px;background:${C.papel};border-radius:14px;overflow:hidden">
${cabecera}
<tr><td style="height:6px;background:${C.verde};font-size:0;line-height:0">&nbsp;</td></tr>
<tr><td style="height:28px;font-size:0;line-height:0">&nbsp;</td></tr>
${html.join('\n')}
<tr><td class="mk-pie mk-pad" bgcolor="#f7f8fb" style="background:#f7f8fb;padding:22px 32px 26px;border-top:1px solid ${C.linea}">${pieHtml}</td></tr>
</table></td></tr></table></body></html>`;
  return { asunto, preheader, html: doc, texto: texto.join('\n').replace(/\n{3,}/g, '\n\n').trim(), ocultos };
}

// ---------- Datos para la vista previa ----------

export const EJEMPLO: Datos = { nombre: 'Lucía', apellido: 'Pérez', empresa: 'Acme S.A.', comercial: 'Martina Gómez',
  comercial_email: `martina@${EMPRESA.dominio}`, comercial_whatsapp: '+54 9 11 5555-0000', base: 'cliente' };

// Los datos de un contacto para las variables (o de muchos, para el envío de una campaña: una consulta por lote).
const SQL_DATOS = `SELECT r.id, r.name, r.props, u.name AS comercial, u.email AS comercial_email, u.whatsapp AS comercial_whatsapp, e.base,
      (SELECT y.name FROM associations a JOIN records y ON y.id = a.to_id AND y.archived = 0 WHERE a.from_id = r.id AND a.to_type = 'company'
        ORDER BY a.is_primary DESC, a.created_at LIMIT 1) AS empresa
    FROM records r LEFT JOIN users u ON u.id = r.owner_id LEFT JOIN mk_estado e ON e.contact_id = r.id
    WHERE +r.object_type = 'contact' AND r.id IN (SELECT value FROM json_each(?))`;
type FilaDatos = { id: number; name: string; props: string; comercial: string | null; comercial_email: string | null; comercial_whatsapp: string | null; base: string | null; empresa: string | null };
function aDatos(r: FilaDatos): Datos {
  let props: Record<string, unknown> = {};
  try { props = JSON.parse(r.props); } catch { /* sin datos */ }
  return { nombre: String(props.firstname ?? '').trim() || null, apellido: String(props.lastname ?? '').trim() || null,
    empresa: r.empresa ?? (String(props.company ?? '').trim() || null), comercial: r.comercial, comercial_email: r.comercial_email,
    comercial_whatsapp: r.comercial_whatsapp, base: r.base };
}
export async function datosDeContactos(db: D1Database, ids: number[]) {
  const out = new Map<number, Datos>();
  if (!ids.length) return out;
  const { results } = await db.prepare(SQL_DATOS).bind(JSON.stringify([...new Set(ids)])).all<FilaDatos>();
  for (const r of results) out.set(r.id, aDatos(r));
  return out;
}
export async function datosDeContacto(db: D1Database, contactId: number): Promise<Datos> {
  const d = (await datosDeContactos(db, [contactId])).get(contactId);
  if (!d) throw new HttpError(404, 'Ese contacto no existe.');
  return d;
}

export async function catalogos(db: D1Database, bloques: Bloque[]) {
  const ids = bloques.filter((b) => b.tipo === 'catalogo').map((b) => Number((b as { documento_id: number }).documento_id)).filter(Boolean);
  const out = new Map<number, { nombre: string; tapa: boolean }>();
  if (!ids.length) return out;
  const { results } = await db.prepare("SELECT id, nombre, tapa_key IS NOT NULL AS tapa FROM documents WHERE categoria = 'catalogo' AND archived_at IS NULL AND id IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(ids)).all<{ id: number; nombre: string; tapa: number }>();
  for (const d of results) out.set(d.id, { nombre: d.nombre, tapa: !!d.tapa });
  return out;
}

function limpiar(body: Partial<Plantilla>): Plantilla {
  return {
    nombre: String(body.nombre ?? '').trim().slice(0, 200),
    asunto: String(body.asunto ?? '').trim(),
    preheader: String(body.preheader ?? '').trim(),
    bloques: Array.isArray(body.bloques) ? body.bloques.slice(0, 60) : [],
  };
}

// La vista previa (EDI-07): el mail como sale, con datos de ejemplo, sin datos (los valores por defecto) o de un contacto.
export async function vistaPrevia(db: D1Database, ctx: Ctx, origin: string, body: Partial<Plantilla> & { oscuro?: boolean; ver?: string; contact_id?: number; catalogos_marcados?: boolean }) {
  asegurarVer(ctx.user);
  const p = limpiar(body);
  const { errores, avisos, riesgo } = validar(p);
  const datos = body.contact_id ? await datosDeContacto(db, Number(body.contact_id)) : body.ver === 'vacio' ? {} : EJEMPLO;
  // Parte 4.6: lo que se muestra según los datos. Con «ejemplo», todo lo condicional se ve (para revisarlo);
  // con un contacto real o sin datos, solo lo que le llega a ese contacto.
  const condiciones = conCondicion(p.bloques);
  const [pie, marca, seg] = await Promise.all([leerPie(db), leerMarca(db),
    db.prepare("SELECT value FROM settings WHERE key = 'mk_seguimiento'").first<{ value: string }>()]);
  const todos = todosLosBloques(p.bloques);
  const cats = await catalogos(db, todos);
  for (const b of todos) {
    if (b.tipo === 'catalogo' && b.documento_id && !cats.has(Number(b.documento_id))) errores.push('Uno de los catálogos ya no está en Documentos.');
  }
  if (!pie.domicilio) avisos.push('Falta el domicilio legal en el pie (lo carga un administrador en «Pie legal»). Sin eso no se puede mandar.');
  const m = armar(body.contact_id || body.ver === 'vacio' ? p : { ...p, bloques: sinCondiciones(p.bloques) }, { origin, datos, pie, marca, catalogos: cats, oscuro: !!body.oscuro, seguimiento: seg?.value !== '0',
    // Mapa de calor (seguimiento.ts): los catálogos con un link que se pueda ubicar.
    ...(body.catalogos_marcados ? { catalogoUrl: (doc: number) => `${origin}/d/mk/c/-/${doc}` } : {}) });
  const kb = Math.round(new TextEncoder().encode(m.html).length / 102.4) / 10;
  if (kb > MAX_KB) errores.push(`El mail pesa ${kb} KB: Gmail corta los de más de 100 KB y esconde el pie y la baja. Sacá contenido hasta quedar debajo de ${MAX_KB} KB.`);
  else if (kb > AVISO_KB) avisos.push(`El mail pesa ${kb} KB: se acerca al límite (${MAX_KB} KB). Gmail corta los de más de 100 KB y esconde el pie y la baja.`);
  return { ...m, kb, max_kb: MAX_KB, errores, avisos, riesgo, condiciones, datos: body.contact_id ? datos : undefined };
}

// Los bloques y secciones con condición, en orden, con cómo se leen (para la vista previa y Claude).
function conCondicion(filas: Fila[]) {
  const out: Array<{ donde: string; condicion: string }> = [];
  let n = 0;
  filas.forEach((f, i) => {
    if (!f) return;
    if (!esSeccion(f)) { n++; if (f.si) out.push({ donde: `Bloque ${n}`, condicion: textoSi(f.si) }); return; }
    if (f.si) out.push({ donde: `Sección ${i + 1}`, condicion: textoSi(f.si) });
    for (const c of f.columnas ?? []) for (const b of c.bloques ?? []) { n++; if (b?.si) out.push({ donde: `Bloque ${n}`, condicion: textoSi(b.si) }); }
  });
  return out;
}
function sinCondiciones(filas: Fila[]): Fila[] {
  const fuera = <T extends { si?: Si }>(x: T): T => { const { si: _si, ...r } = x; return r as T; };
  return filas.map((f) => !f ? f : esSeccion(f) ? { ...fuera(f), columnas: (f.columnas ?? []).map((c) => ({ ...c, bloques: (c.bloques ?? []).map(fuera) })) } : fuera(f));
}

// ---------- Guardar ----------

interface FilaPlantilla { id: number; nombre: string; asunto: string; preheader: string; bloques: string; user_id: number | null; updated_by: number | null;
  created_at: string; updated_at: string; archivado_at: string | null }
const aPlantilla = (r: FilaPlantilla & { quien?: string | null }) => {
  let bloques: Fila[] = [];
  try { bloques = JSON.parse(r.bloques); } catch { /* vacía */ }
  // «secciones»: la misma plantilla con cada bloque suelto como sección de una columna, para el editor nuevo.
  return { ...r, bloques, secciones: aSecciones(Array.isArray(bloques) ? bloques : []) };
};

export async function listarPlantillas(db: D1Database, ctx: Ctx) {
  asegurarVer(ctx.user);
  const { results } = await db.prepare(`SELECT p.*, u.name AS quien FROM mk_plantillas p LEFT JOIN users u ON u.id = COALESCE(p.updated_by, p.user_id)
    WHERE p.archivado_at IS NULL ORDER BY p.updated_at DESC`).all<FilaPlantilla & { quien: string | null }>();
  return { plantillas: results.map(aPlantilla), variables: VARIABLES, max_kb: MAX_KB };
}

async function fila1(db: D1Database, id: number) {
  const r = await db.prepare('SELECT * FROM mk_plantillas WHERE id = ? AND archivado_at IS NULL').bind(id).first<FilaPlantilla>();
  if (!r) throw new HttpError(404, 'Esa plantilla no existe.');
  return r;
}
export async function verPlantilla(db: D1Database, ctx: Ctx, id: number) { asegurarVer(ctx.user); return aPlantilla(await fila1(db, id)); }

export async function guardarPlantilla(db: D1Database, ctx: Ctx, origin: string, id: number | null, body: Partial<Plantilla>, nota?: string) {
  asegurarEditar(ctx.user);
  if (id) await fila1(db, id);
  const p = limpiar(body);
  if (!p.nombre) throw new HttpError(400, 'Ponele un nombre a la plantilla.');
  // Se guarda solo si se puede mandar como está: sin variables sin valor por defecto, links rotos ni de más de 80 KB.
  const v = await vistaPrevia(db, ctx, origin, p);
  if (v.errores.length) throw new HttpError(400, v.errores.join(' '));
  const ts = new Date().toISOString();
  if (id) {
    await db.prepare('UPDATE mk_plantillas SET nombre = ?, asunto = ?, preheader = ?, bloques = ?, updated_by = ?, updated_at = ? WHERE id = ?')
      .bind(p.nombre, p.asunto, p.preheader, JSON.stringify(p.bloques), ctx.user.id, ts, id).run();
    await guardarVersion(db, ctx, id, p, ts, nota);
    return verPlantilla(db, ctx, id);
  }
  const r = await db.prepare('INSERT INTO mk_plantillas (nombre, asunto, preheader, bloques, user_id, updated_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id')
    .bind(p.nombre, p.asunto, p.preheader, JSON.stringify(p.bloques), ctx.user.id, ctx.user.id, ts, ts).first<{ id: number }>();
  await guardarVersion(db, ctx, r!.id, p, ts, nota);
  return verPlantilla(db, ctx, r!.id);
}

// ---------- Historial de versiones (parte 4.6) ----------

// Cada guardado deja una versión (si cambió algo respecto de la última). Se guardan las últimas MAX_VERSIONES.
export const MAX_VERSIONES = 100;
async function guardarVersion(db: D1Database, ctx: Ctx, id: number, p: Plantilla, ts: string, nota?: string) {
  const ult = await db.prepare('SELECT nombre, asunto, preheader, bloques FROM mk_plantilla_versiones WHERE plantilla_id = ? ORDER BY id DESC LIMIT 1').bind(id)
    .first<{ nombre: string; asunto: string; preheader: string; bloques: string }>();
  const bloques = JSON.stringify(p.bloques);
  if (ult && ult.nombre === p.nombre && ult.asunto === p.asunto && ult.preheader === p.preheader && ult.bloques === bloques) return;
  await db.batch([
    db.prepare('INSERT INTO mk_plantilla_versiones (plantilla_id, nombre, asunto, preheader, bloques, user_id, nota, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, p.nombre ?? '', p.asunto, p.preheader, bloques, ctx.user.id, nota ?? null, ts),
    db.prepare(`DELETE FROM mk_plantilla_versiones WHERE plantilla_id = ? AND id NOT IN
      (SELECT id FROM mk_plantilla_versiones WHERE plantilla_id = ? ORDER BY id DESC LIMIT ${MAX_VERSIONES})`).bind(id, id),
  ]);
}

interface FilaVersion { id: number; plantilla_id: number; nombre: string; asunto: string; preheader: string; bloques: string; user_id: number | null; nota: string | null;
  created_at: string; quien: string | null }
// Qué cambió entre una versión y la anterior, en palabras («asunto, 2 bloques»).
function cambiosEntre(a: FilaVersion, b: FilaVersion | undefined) {
  if (!b) return 'Primera versión';
  const c: string[] = [];
  if (a.nombre !== b.nombre) c.push('nombre');
  if (a.asunto !== b.asunto) c.push('asunto');
  if (a.preheader !== b.preheader) c.push('preheader');
  if (a.bloques !== b.bloques) {
    let fa: Fila[] = []; let fb: Fila[] = [];
    try { fa = JSON.parse(a.bloques); fb = JSON.parse(b.bloques); } catch { /* sin detalle */ }
    const ja = fa.map((x) => JSON.stringify(x)); const jb = fb.map((x) => JSON.stringify(x));
    const dif = Math.max(ja.length, jb.length) - ja.filter((x, i) => x === jb[i]).length;
    c.push(ja.length !== jb.length ? `contenido (${ja.length > jb.length ? 'sumó' : 'sacó'} ${Math.abs(ja.length - jb.length)} ${Math.abs(ja.length - jb.length) === 1 ? 'fila' : 'filas'})`
      : `contenido (${dif} ${dif === 1 ? 'fila' : 'filas'})`);
  }
  return c.length ? `Cambió ${c.join(', ')}` : 'Sin cambios';
}
export async function listarVersiones(db: D1Database, ctx: Ctx, id: number) {
  asegurarVer(ctx.user);
  await fila1(db, id);
  const { results } = await db.prepare(`SELECT v.*, u.name AS quien FROM mk_plantilla_versiones v LEFT JOIN users u ON u.id = v.user_id
    WHERE v.plantilla_id = ? ORDER BY v.id DESC`).bind(id).all<FilaVersion>();
  return {
    versiones: results.map((v, i) => ({ id: v.id, numero: results.length - i, actual: i === 0, nombre: v.nombre, asunto: v.asunto, quien: v.quien, nota: v.nota,
      created_at: v.created_at, cambios: cambiosEntre(v, results[i + 1]) })),
    max: MAX_VERSIONES,
  };
}
export async function verVersion(db: D1Database, ctx: Ctx, id: number, vid: number) {
  asegurarVer(ctx.user);
  await fila1(db, id);
  const v = await db.prepare('SELECT v.*, u.name AS quien FROM mk_plantilla_versiones v LEFT JOIN users u ON u.id = v.user_id WHERE v.id = ? AND v.plantilla_id = ?')
    .bind(vid, id).first<FilaVersion>();
  if (!v) throw new HttpError(404, 'Esa versión no existe.');
  let bloques: Fila[] = [];
  try { bloques = JSON.parse(v.bloques); } catch { /* vacía */ }
  return { id: v.id, nombre: v.nombre, asunto: v.asunto, preheader: v.preheader, bloques, secciones: aSecciones(bloques), quien: v.quien, nota: v.nota, created_at: v.created_at };
}
// Volver a una versión: se guarda como una versión nueva (no se borra nada), con la misma revisión que al guardar.
export async function restaurarVersion(db: D1Database, ctx: Ctx, origin: string, id: number, vid: number) {
  asegurarEditar(ctx.user);
  const v = await verVersion(db, ctx, id, vid);
  const fecha = new Date(v.created_at).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  return guardarPlantilla(db, ctx, origin, id, { nombre: v.nombre, asunto: v.asunto, preheader: v.preheader, bloques: v.bloques }, `Vuelta a la versión del ${fecha}`);
}

export async function borrarPlantilla(db: D1Database, ctx: Ctx, id: number) {
  asegurarEditar(ctx.user);
  await fila1(db, id);
  await db.prepare('UPDATE mk_plantillas SET archivado_at = ? WHERE id = ?').bind(new Date().toISOString(), id).run();
  return { ok: true };
}

// ---------- Imágenes ----------

// Las imágenes de los mails van a R2 (el mismo almacenamiento de Documentos, bajo mk/img/) y se sirven en /d/mk/img/…,
// que no pide login (en Cloudflare Access, /d/* ya va sin Access), porque las ven los destinatarios.
const IMG_MAX = 1024 * 1024;
const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' };
export async function subirImagen(env: Env, ctx: Ctx, origin: string, archivo: unknown) {
  asegurarEditar(ctx.user);
  if (!env.DOCUMENTOS) throw new HttpError(503, 'Falta el almacenamiento de imágenes (R2, binding DOCUMENTOS).');
  if (!(archivo instanceof File)) throw new HttpError(400, 'Falta la imagen.');
  const ext = EXT[archivo.type];
  if (!ext) throw new HttpError(400, 'La imagen tiene que ser JPG, PNG, GIF o WebP.');
  if (archivo.size > IMG_MAX) throw new HttpError(400, 'La imagen pesa más de 1 MB: achicala (para un mail alcanza con 1200 px de ancho).');
  const key = `${crypto.randomUUID().replace(/-/g, '')}.${ext}`;
  await env.DOCUMENTOS.put(`mk/img/${key}`, archivo.stream(), { httpMetadata: { contentType: archivo.type, cacheControl: 'public, max-age=31536000, immutable' } });
  return { url: `${origin}/d/mk/img/${key}` };
}

export async function servirImagen(env: Env, key: string) {
  if (!/^[a-f0-9]{32}\.(jpg|png|gif|webp)$/.test(key) || !env.DOCUMENTOS) return new Response('No existe', { status: 404 });
  const obj = await env.DOCUMENTOS.get(`mk/img/${key}`);
  if (!obj) return new Response('No existe', { status: 404 });
  return new Response(obj.body, { headers: { 'content-type': obj.httpMetadata?.contentType ?? 'application/octet-stream', 'cache-control': 'public, max-age=31536000, immutable' } });
}

// La tapa de un catálogo de Documentos, para el bloque «Catálogo» (solo los de categoría catálogo y no archivados).
export async function servirTapa(env: Env, id: number) {
  const d = await env.DB.prepare("SELECT tapa_key FROM documents WHERE id = ? AND categoria = 'catalogo' AND archived_at IS NULL").bind(id).first<{ tapa_key: string | null }>();
  if (!d?.tapa_key || !env.DOCUMENTOS) return new Response('No existe', { status: 404 });
  const obj = await env.DOCUMENTOS.get(d.tapa_key);
  if (!obj) return new Response('No existe', { status: 404 });
  return new Response(obj.body, { headers: { 'content-type': obj.httpMetadata?.contentType ?? 'image/jpeg', 'cache-control': 'public, max-age=3600' } });
}

// Los catálogos que se pueden poner en un mail.
export async function catalogosParaMail(db: D1Database, ctx: Ctx) {
  asegurarVer(ctx.user);
  const { results } = await db.prepare("SELECT id, nombre, tapa_key IS NOT NULL AS tapa FROM documents WHERE categoria = 'catalogo' AND archived_at IS NULL ORDER BY nombre COLLATE NOCASE").all();
  return { catalogos: results };
}
