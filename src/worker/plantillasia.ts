import Anthropic from '@anthropic-ai/sdk';
import type { Ctx, Env } from './env';
import { HttpError } from './env';
import { MODELO } from './remitos';
import { palabrasDeRiesgo, RIESGO } from './antispam';
import { asegurarEditar, validar, type Bloque, type Fila, type Seccion } from './plantillas';

// Email marketing, parte 4.4 (docs/EMAIL-MARKETING.md): la IA del editor de mails.
//
// Cuatro pedidos, todos con la API de Claude que el Hub ya usa (Darwin, destinos, remitos):
// - «asunto»: 3 asuntos con su preheader para el mail que se está armando.
// - «texto»: escribir, acortar, alargar, cambiar el tono, corregir o pasar a voseo el texto de un bloque (3 versiones).
// - «seccion»: una sección armada con nuestros bloques a partir de un pedido («una vidriera de 3 productos»), 2 opciones.
// - «plantilla»: el mail entero a partir de un brief, 2 propuestas distintas.
//
// Lo que devuelve es siempre un borrador: nada se guarda ni se manda solo. Cada sugerencia pasa por los mismos controles
// del editor (variables, links, revisión antispam): se descarta la que tiene errores de texto y se avisa la que suena a
// spam. Las imágenes no las genera: deja el bloque de imagen vacío, con la descripción de qué foto va, para subirla.
//
// Tope: 50 pedidos por persona por día (hora de Buenos Aires); cada uno queda en mk_ia_usos con los tokens usados.
// Quién: Admin y Marketing (los que editan plantillas). También por la API, con los mismos permisos.

export const TOPE_DIARIO = 50;
const ACCIONES = ['asunto', 'texto', 'seccion', 'plantilla'] as const;
type Accion = typeof ACCIONES[number];
const MODOS: Record<string, string> = {
  escribir: 'Escribí el texto desde cero según el pedido.',
  acortar: 'Acortalo a más o menos la mitad, sin perder lo importante.',
  alargar: 'Alargalo un poco (hasta el doble) con detalle útil, sin relleno.',
  cercano: 'Cambiá el tono a uno más cercano y cálido, como un comercial que conoce al cliente.',
  formal: 'Cambiá el tono a uno más formal y profesional (seguí usando voseo, sin «usted»).',
  entusiasta: 'Cambiá el tono a uno más entusiasta, con energía pero sin exagerar ni gritar.',
  corregir: 'Corregí ortografía, tildes, puntuación y gramática. No cambies el contenido ni el tono.',
  voseo: 'Pasalo a voseo rioplatense («vos tenés», «pedí», «mirá») sin cambiar nada más.',
};
const TIPOS_TEXTO = ['titulo', 'texto', 'boton', 'destacado'];
const TIPOS_IA = ['titulo', 'texto', 'boton', 'destacado', 'imagen', 'catalogo', 'tabla', 'separador', 'espaciador', 'firma'] as const;

const hoy = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
async function usadosHoy(db: D1Database, userId: number) {
  return (await db.prepare('SELECT COUNT(*) AS n FROM mk_ia_usos WHERE user_id = ? AND dia = ?').bind(userId, hoy()).first<{ n: number }>())?.n ?? 0;
}
export async function cupoIA(db: D1Database, ctx: Ctx) {
  asegurarEditar(ctx.user);
  const usados = await usadosHoy(db, ctx.user.id);
  return { tope: TOPE_DIARIO, usados, quedan: Math.max(0, TOPE_DIARIO - usados) };
}

// ---------- Lo que sabe Claude ----------

const MARCA = `Escribís mails de marketing para Formas Publicitarias, una empresa de Buenos Aires que vende productos promocionales y merchandising corporativo personalizado con el logo del cliente (termos, botellas, mochilas, cuadernos, kits de bienvenida, ropa, regalos de fin de año). Sus clientes son empresas (B2B): Recursos Humanos, Marketing y Compras. Cada cliente tiene un comercial de Formas asignado.

Cómo escribís:
- Castellano rioplatense con voseo («tenés», «pedí», «mirá»), claro, concreto y amable. Frases cortas. Nada de «usted».
- Decís cosas concretas (qué es, para quién, plazos, mínimos) en lugar de adjetivos vacíos.
- Para que no caiga en spam: nunca uses estas palabras o frases: ${RIESGO.map((r) => `«${r.dice}»`).join(', ')}. Tampoco todo en mayúsculas, ni signos repetidos (!!, ??), ni más de un emoji en el asunto (mejor ninguno). Los links dicen a dónde llevan.
- Variables que podés usar (respetá exactamente la sintaxis): {{nombre|Hola}} (el nombre del contacto, con lo que sale si no lo tiene: nombre y apellido SIEMPRE llevan valor por defecto después de la barra), {{empresa}} (la empresa del contacto), {{comercial}} (su comercial de Formas). No inventes otras variables ni uses llaves para otra cosa.
- Formato dentro de un texto: **negrita**, *cursiva*, [texto del link](https://…), listas con «- » al principio de la línea. Nada de HTML.
- No inventes precios, descuentos, plazos ni datos que no estén en el pedido: si hacen falta, poné un lugar para completar entre corchetes, por ejemplo [fecha] o [precio].`;

// Un bloque «plano» para la salida estructurada: todos los campos siempre, vacíos si no corresponden. Después se arma el
// bloque real con lo que le corresponde a cada tipo.
const BLOQUE_ESQ = {
  type: 'object', additionalProperties: false,
  required: ['tipo', 'texto', 'titulo', 'url', 'alt', 'codigo', 'documento_id', 'filas'],
  properties: {
    tipo: { type: 'string', enum: [...TIPOS_IA] },
    texto: { type: 'string' }, titulo: { type: 'string' }, url: { type: 'string' }, alt: { type: 'string' }, codigo: { type: 'string' },
    documento_id: { type: 'integer' },
    filas: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
  },
};
const FONDOS = ['#f2f3f7', '#eef6e4', '#e8e8ff', '#fff4d6'];   // los fondos claros de la marca
const SECCION_ESQ = {
  type: 'object', additionalProperties: false, required: ['fondo', 'columnas'],
  properties: {
    fondo: { type: 'string', enum: ['', ...FONDOS] },
    columnas: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['bloques'], properties: { bloques: { type: 'array', items: BLOQUE_ESQ } } } },
  },
};
const BLOQUES_AYUDA = `Bloques que podés usar (campos que no correspondan, vacíos; documento_id 0 si no es un catálogo):
- titulo: texto (una línea).
- texto: texto (párrafos, con el formato de arriba).
- boton: texto (2 a 4 palabras, dice a dónde lleva) y url (si el pedido no trae una, https://formas.ar).
- destacado: un recuadro llamativo. titulo, texto (opcional) y codigo (un código de descuento, solo si el pedido lo trae).
- imagen: no podés generar imágenes. Dejá url vacía y en alt describí la foto que hay que subir («Foto de los termos con logo sobre un escritorio»).
- catalogo: un catálogo de Documentos del Hub (con seguimiento de quién lo abre). documento_id de la lista de catálogos, titulo, texto. Solo en una sección de una columna.
- tabla: filas (la primera es el encabezado), de 2 a 4 columnas, hasta 8 filas.
- separador, espaciador, firma (la firma del comercial del contacto): sin campos.
Una sección tiene 1 a 3 columnas, cada una con sus bloques. fondo: vacío (blanco) o uno de los colores claros de la marca.`;

interface BloquePlano { tipo: string; texto: string; titulo: string; url: string; alt: string; codigo: string; documento_id: number; filas: string[][] }
interface SeccionPlana { fondo: string; columnas: Array<{ bloques: BloquePlano[] }> }

function aBloque(b: BloquePlano, catalogos: Set<number>): Bloque | null {
  const s = (x: unknown, n = 2000) => String(x ?? '').trim().slice(0, n);
  const url = /^https:\/\//.test(s(b.url)) ? s(b.url, 500) : 'https://formas.ar';
  switch (b.tipo) {
    case 'titulo': return s(b.texto) ? { tipo: 'titulo', texto: s(b.texto, 200) } : null;
    case 'texto': return s(b.texto) ? { tipo: 'texto', texto: s(b.texto) } : null;
    case 'boton': return { tipo: 'boton', texto: s(b.texto, 60) || 'Ver más', url };
    case 'destacado': return s(b.titulo) ? { tipo: 'destacado', titulo: s(b.titulo, 200), ...(s(b.texto) ? { texto: s(b.texto, 600) } : {}), ...(s(b.codigo) ? { codigo: s(b.codigo, 40) } : {}) } : null;
    case 'imagen': return { tipo: 'imagen', src: '', alt: s(b.alt, 200) || 'Imagen', url: '' };
    case 'catalogo': return catalogos.has(Number(b.documento_id)) ? { tipo: 'catalogo', documento_id: Number(b.documento_id), titulo: s(b.titulo, 200) || 'Nuestro catálogo', texto: s(b.texto, 600), boton: 'Ver el catálogo' } : null;
    case 'tabla': {
      const fs = (Array.isArray(b.filas) ? b.filas : []).filter(Array.isArray).slice(0, 8).map((f) => f.slice(0, 4).map((c) => s(c, 80)));
      const n = Math.max(0, ...fs.map((f) => f.length));
      return n >= 1 && fs.length ? { tipo: 'tabla', encabezado: true, filas: fs.map((f) => Array.from({ length: n }, (_, i) => f[i] ?? '')) } : null;
    }
    case 'separador': return { tipo: 'separador' };
    case 'espaciador': return { tipo: 'espaciador', alto: 24 };
    case 'firma': return { tipo: 'firma' };
    default: return null;
  }
}
function aSeccion(x: SeccionPlana, catalogos: Set<number>): Seccion | null {
  let cols = (Array.isArray(x.columnas) ? x.columnas : []).slice(0, 3).map((c) => ({ bloques: (Array.isArray(c?.bloques) ? c.bloques : []).slice(0, 8).map((b) => aBloque(b, catalogos)).filter((b): b is Bloque => !!b) }))
    .filter((c) => c.bloques.length);
  if (!cols.length) return null;
  // Catálogo y productos van en una sección de una columna: si vino en varias, se juntan en una.
  if (cols.length > 1 && cols.some((c) => c.bloques.some((b) => b.tipo === 'catalogo'))) cols = [{ bloques: cols.flatMap((c) => c.bloques) }];
  const fondo = FONDOS.includes(String(x.fondo ?? '').toLowerCase()) ? String(x.fondo).toLowerCase() : '';
  return { tipo: 'seccion', columnas: cols, ...(fondo ? { estilo: { fondo } } : {}) };
}

// ---------- Llamar a Claude ----------

async function preguntar(env: Env, accion: Accion, schema: Record<string, unknown>, pedido: string, effort: 'low' | 'medium') {
  const res = await new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, baseURL: env.ANTHROPIC_BASE_URL || undefined, maxRetries: 1, timeout: 90_000 }).beta.messages.create({
    model: MODELO, max_tokens: accion === 'plantilla' ? 12000 : 4000,
    // Si Claude no quiere contestar un pedido, lo vuelve a intentar otro modelo en la misma llamada.
    betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
    output_config: { effort, format: { type: 'json_schema', schema } },
    system: MARCA,
    messages: [{ role: 'user', content: pedido }],
  });
  if (res.stop_reason === 'refusal') throw new HttpError(422, 'La IA no pudo armar eso. Probá contándolo de otra forma.');
  const texto = res.content.map((x) => (x.type === 'text' ? x.text : '')).join('').trim();
  let json: unknown;
  try { json = JSON.parse(texto); } catch { throw new HttpError(502, 'La IA devolvió algo que no se pudo leer. Probá de nuevo.'); }
  return { json, tokens_in: res.usage?.input_tokens ?? 0, tokens_out: res.usage?.output_tokens ?? 0 };
}

// El mail que se está armando, resumido, para que lo sugerido tenga que ver.
function resumen(asunto: string, bloques: Fila[]) {
  const textos: string[] = [];
  const ver = (b: Bloque) => {
    if (b.tipo === 'titulo' || b.tipo === 'texto') textos.push(b.texto);
    else if (b.tipo === 'destacado') textos.push(`${b.titulo} ${b.texto ?? ''}`);
    else if (b.tipo === 'boton') textos.push(`[Botón: ${b.texto}]`);
    else if (b.tipo === 'catalogo') textos.push(`[Catálogo: ${b.titulo}]`);
  };
  for (const f of Array.isArray(bloques) ? bloques : []) {
    if (f && (f as Seccion).tipo === 'seccion') for (const c of (f as Seccion).columnas ?? []) for (const b of c?.bloques ?? []) { if (b) ver(b); }
    else if (f) ver(f as Bloque);
  }
  const t = textos.join('\n').slice(0, 3000);
  return `${asunto ? `Asunto actual: ${asunto}\n` : ''}${t ? `Contenido del mail:\n${t}` : 'El mail todavía no tiene contenido.'}`;
}
const conRiesgo = (t: string) => palabrasDeRiesgo(t).map((x) => x.dice);

async function catalogosDelHub(db: D1Database) {
  const { results } = await db.prepare("SELECT id, nombre FROM documents WHERE categoria = 'catalogo' AND archived_at IS NULL ORDER BY updated_at DESC LIMIT 40").all<{ id: number; nombre: string }>();
  return results;
}

// ---------- El pedido ----------

export interface PedidoIA {
  accion?: string;
  pedido?: string;         // lo que pide la persona (texto, sección, brief)
  modo?: string;           // texto: escribir, acortar, alargar, cercano, formal, entusiasta, corregir, voseo
  tipo?: string;           // texto: el tipo de bloque (titulo, texto, boton, destacado)
  texto?: string;          // texto: el texto actual del bloque
  asunto?: string; preheader?: string; bloques?: Fila[];   // el mail que se está armando, de contexto
}

export async function pedirIA(env: Env, ctx: Ctx, body: PedidoIA) {
  asegurarEditar(ctx.user);
  const accion = String(body.accion ?? '') as Accion;
  if (!ACCIONES.includes(accion)) throw new HttpError(400, `accion tiene que ser ${ACCIONES.join(', ')}.`);
  if (!env.ANTHROPIC_API_KEY) throw new HttpError(503, 'Falta conectar Claude (ANTHROPIC_API_KEY).');
  const pedido = String(body.pedido ?? '').trim().slice(0, 1500);
  const contexto = resumen(String(body.asunto ?? '').slice(0, 200), Array.isArray(body.bloques) ? body.bloques.slice(0, 60) : []);
  const db = env.DB;

  // Lo que se le pide a Claude, según la acción (y validar lo que manda la persona antes de gastar un pedido).
  let schema: Record<string, unknown>; let mensaje: string; let effort: 'low' | 'medium' = 'low';
  let catalogos: Array<{ id: number; nombre: string }> = [];
  const modo = String(body.modo ?? 'escribir');
  const tipo = String(body.tipo ?? 'texto');
  const texto = String(body.texto ?? '').slice(0, 4000);
  switch (accion) {
    case 'asunto':
      schema = { type: 'object', additionalProperties: false, required: ['opciones'], properties: { opciones: { type: 'array', items: {
        type: 'object', additionalProperties: false, required: ['asunto', 'preheader'], properties: { asunto: { type: 'string' }, preheader: { type: 'string' } } } } } };
      mensaje = `${contexto}\n\n${pedido ? `Lo que pide: ${pedido}\n\n` : ''}Proponé 3 asuntos distintos entre sí (uno directo, uno con una pregunta o curiosidad, uno personalizado con {{nombre|…}} o {{empresa}}), cada uno de hasta 50 caracteres, con su preheader (hasta 90 caracteres) que complementa al asunto sin repetirlo.`;
      break;
    case 'texto':
      if (!MODOS[modo]) throw new HttpError(400, `modo tiene que ser ${Object.keys(MODOS).join(', ')}.`);
      if (!TIPOS_TEXTO.includes(tipo)) throw new HttpError(400, `tipo tiene que ser ${TIPOS_TEXTO.join(', ')}.`);
      if (modo === 'escribir' && !pedido && !texto.trim()) throw new HttpError(400, 'Contá qué querés que diga.');
      if (modo !== 'escribir' && !texto.trim()) throw new HttpError(400, 'El bloque no tiene texto para cambiar.');
      schema = { type: 'object', additionalProperties: false, required: ['opciones'], properties: { opciones: { type: 'array', items: { type: 'string' } } } };
      mensaje = `${contexto}\n\nEs un bloque de tipo «${{ titulo: 'título (una línea, hasta 70 caracteres)', texto: 'texto (uno a tres párrafos cortos)', boton: 'botón (2 a 4 palabras, sin signos)', destacado: 'recuadro destacado (una o dos frases)' }[tipo]}».\n${texto.trim() ? `Texto actual:\n${texto}\n\n` : ''}${pedido ? `Lo que pide: ${pedido}\n\n` : ''}${MODOS[modo]} Devolvé ${modo === 'corregir' || modo === 'voseo' ? '1 versión' : '3 versiones distintas entre sí'}, solo el texto de cada una.`;
      break;
    case 'seccion':
      if (!pedido) throw new HttpError(400, 'Contá qué sección querés («una vidriera de 3 productos», «un bloque de evento»).');
      catalogos = await catalogosDelHub(db);
      schema = { type: 'object', additionalProperties: false, required: ['opciones'], properties: { opciones: { type: 'array', items: SECCION_ESQ } } };
      mensaje = `${contexto}\n\n${BLOQUES_AYUDA}\n\nCatálogos del Hub: ${catalogos.length ? catalogos.map((c) => `${c.id}: ${c.nombre}`).join('; ') : 'ninguno'}.\n\nLo que pide: ${pedido}\n\nArmá 2 opciones distintas de UNA sección para sumar a este mail.`;
      break;
    case 'plantilla':
      if (pedido.length < 10) throw new HttpError(400, 'Contá en una o dos frases de qué es el mail, para quién y qué tienen que hacer («Lanzamiento de termos para fin de año, empresas medianas, que pidan muestra»).');
      catalogos = await catalogosDelHub(db);
      effort = 'medium';
      schema = { type: 'object', additionalProperties: false, required: ['opciones'], properties: { opciones: { type: 'array', items: {
        type: 'object', additionalProperties: false, required: ['nombre', 'asunto', 'preheader', 'secciones'],
        properties: { nombre: { type: 'string' }, asunto: { type: 'string' }, preheader: { type: 'string' }, secciones: { type: 'array', items: SECCION_ESQ } } } } } };
      mensaje = `${BLOQUES_AYUDA}\n\nCatálogos del Hub: ${catalogos.length ? catalogos.map((c) => `${c.id}: ${c.nombre}`).join('; ') : 'ninguno'}.\n\nBrief: ${pedido}\n\nArmá 2 propuestas distintas de mail completo (distinto enfoque y distinta estructura). Cada una: nombre de la plantilla (corto), asunto (hasta 50 caracteres), preheader (hasta 90) y de 4 a 8 secciones: un título que engancha, el texto principal con lo concreto, al menos un botón con la acción que pide el brief, y al final la firma del comercial. El encabezado con el logo y el pie legal los pone el Hub: no los armes.`;
      break;
  }

  // El tope del día (se cuenta antes de llamar, para no pasarse con pedidos en paralelo).
  const usados = await usadosHoy(db, ctx.user.id);
  if (usados >= TOPE_DIARIO) throw new HttpError(429, `Llegaste a los ${TOPE_DIARIO} pedidos de IA de hoy. Mañana se renueva.`);
  const uso = await db.prepare('INSERT INTO mk_ia_usos (user_id, accion, dia) VALUES (?, ?, ?) RETURNING id').bind(ctx.user.id, accion, hoy()).first<{ id: number }>();

  let r: Awaited<ReturnType<typeof preguntar>>;
  try { r = await preguntar(env, accion, schema, mensaje, effort); }
  catch (e) {
    await db.prepare('DELETE FROM mk_ia_usos WHERE id = ?').bind(uso!.id).run();   // un error no gasta el cupo
    if (e instanceof HttpError) throw e;
    throw new HttpError(502, `La IA no pudo contestar: ${(e as Error).message}`.slice(0, 300));
  }
  await db.prepare('UPDATE mk_ia_usos SET tokens_in = ?, tokens_out = ? WHERE id = ?').bind(r.tokens_in, r.tokens_out, uso!.id).run();
  const quedan = Math.max(0, TOPE_DIARIO - usados - 1);
  const json = r.json as { opciones?: unknown[] };
  const opciones = Array.isArray(json?.opciones) ? json.opciones : [];
  const cats = new Set(catalogos.map((c) => c.id));

  switch (accion) {
    case 'asunto': {
      // Pasan por la misma revisión que el editor: se descartan las que tienen errores; arriba, las que no suenan a spam.
      const out = (opciones as Array<{ asunto: string; preheader: string }>).map((o) => ({ asunto: String(o?.asunto ?? '').trim().slice(0, 120), preheader: String(o?.preheader ?? '').trim().slice(0, 150) }))
        .filter((o) => o.asunto)
        .map((o) => {
          const v = validar({ asunto: o.asunto, preheader: o.preheader, bloques: [{ tipo: 'texto', texto: 'x'.repeat(200) }] });
          return { ...o, errores: v.errores, riesgo: v.riesgo };
        })
        .filter((o) => !o.errores.length)
        .sort((a, b) => a.riesgo.length - b.riesgo.length)
        .map(({ errores: _e, ...o }) => o);
      return { accion, opciones: out, quedan };
    }
    case 'texto': {
      const out = (opciones as string[]).map((t) => String(t ?? '').trim()).filter(Boolean).slice(0, 3)
        .map((t) => (tipo === 'titulo' || tipo === 'boton' ? t.replace(/\n+/g, ' ').slice(0, tipo === 'boton' ? 60 : 200) : t.slice(0, 2000)))
        .filter((t) => {
          const b: Bloque = tipo === 'boton' ? { tipo: 'boton', texto: t, url: 'https://formas.ar' } : tipo === 'destacado' ? { tipo: 'destacado', titulo: t } : { tipo: tipo as 'texto', texto: t };
          return !validar({ asunto: 'x', preheader: 'x', bloques: [b] }).errores.length;
        })
        .map((t) => ({ texto: t, riesgo: conRiesgo(t) }));
      return { accion, opciones: out, quedan };
    }
    case 'seccion': {
      const out = (opciones as SeccionPlana[]).map((x) => aSeccion(x, cats)).filter((x): x is Seccion => !!x).slice(0, 2);
      return { accion, opciones: out, quedan };
    }
    case 'plantilla': {
      const out = (opciones as Array<{ nombre: string; asunto: string; preheader: string; secciones: SeccionPlana[] }>).map((o) => {
        const secciones = (Array.isArray(o?.secciones) ? o.secciones : []).slice(0, 12).map((x) => aSeccion(x, cats)).filter((x): x is Seccion => !!x);
        const p = { nombre: String(o?.nombre ?? '').trim().slice(0, 200) || 'Mail armado con IA', asunto: String(o?.asunto ?? '').trim().slice(0, 120), preheader: String(o?.preheader ?? '').trim().slice(0, 150), bloques: secciones };
        const v = validar(p);
        // Lo que falta completar (las fotos a subir, los [datos] entre corchetes) se ve en la revisión del editor.
        return { ...p, secciones, pendientes: v.errores.length };
      }).filter((o) => o.secciones.length).slice(0, 2);
      return { accion, opciones: out, quedan };
    }
  }
}
