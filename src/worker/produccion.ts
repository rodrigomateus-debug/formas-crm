import { esBeneficio } from '../../web/src/beneficiosRegla';
import { EMPRESA } from '../empresa';
import { npDeArticulos, npsDistintos } from './npproveedor';
import { logosDeArticulos } from './logos';
import type { Ctx, Env, User } from './env';
import { HttpError, now } from './env';
import { Budget, OutOfBudget } from './budget';
import { createRecord, updateRecord, ORDER_ANULADO, ORDER_READY } from './records';
import { anuladoComoPedido } from './anuladosFin';
import { API, cu, generalStage, leerArticulo, LIST, norm, STAGE, upsertPdv, usuarioPorNombre, type CuTask } from './clickup';
import { fotosDeArticulos, urlFotoPropia } from './productos';
import { pedirRelectura, TAREAS_SERVICIO_SQL, tareasServicio } from './servicios';
import { admiteNotas, resumenNotas, skusDeArticulos, type ResumenNotas } from './notasproducto';
import { costosLogoDeArticulos, type CostoLogo } from './costoslogo';
import { ocsDeProducto, ocsDePedidos, sinCodigos, type OcRef } from './ordenescompra';
import { conPerfilSql, equipoInterno, tienePerfil, visibleSql } from './alcance';
import { recalcularTallesPdvs } from './tallesdb';
import { etapaDesdeProduccion, tareaDelHub, type TareaNueva } from './produccionhub';
import { ESPERAN_VENTAS, esperaVentas, estadosVisibles, estadoVisible, LISTO_PRODUCCION as VENTAS_LISTO, SIN_ARRANCAR } from './estadoVentas';
import { cargarFichasGenericas, tipoDeArticulo, type TipoGenerico } from './genericos';
import { compararTalles, costoLogoDeGrupo, esGenerico, nombreSinTalle, raizTalle, talleCanonico, TALLES_VERSION, type CostoLogoTalles } from './talles';
import { relacionesDe } from './relacion';
import { likeContiene } from './like';
import { CAMPOS_KIT, esCampoKit, pasarMarcas, piezasQueVan, resumenDePiezas, resumirKit, SIN_DESGLOSAR_SQL } from './kits';
import { NOMBRE_DATO_KIT, pisaPiezas } from './kitsRegla';
import { calcularEntregaPdv, ENTREGA_PDV_CALCULADA, fijarSinFecha, paraEntregaPdv } from './entregaPdv';
import { actualizarEntregaReal } from './entregaReal';
import { anotarBoceto, bocetosDePdvs, controlarBoceto, leerBocetos, leerMarca, type BocetoArticulo } from './bocetoProduccion';
import type { Boceto, BocetosSueltos, MarcaBoceto } from './bocetoRegla';

// Producción en el CRM (pedido de Rodrigo del 12/11/2026). Producción (Ceci y Sole) trabaja en ClickUp con la vista «Estado
// PDV CECI»: cada PDV con sus artículos abiertos abajo, y en cada artículo su estado, proveedor, impresor y las fechas de
// ingreso y retiro. Esto la trae al CRM y la deja editar:
//
// - ClickUp sigue siendo la fuente de verdad. Lo que se edita en el CRM se escribe en ClickUp en el momento (si ClickUp no
//   lo acepta, no cambia nada); lo que cambian en ClickUp llega con la sincronización de cada 10 minutos (clickup.ts lee
//   la lista y guarda cada tarea acá, sin consultas de más).
// - Es un camino de a poco: arranca con Formas Shop. Las unidades que se editan desde el CRM se eligen (settings
//   `produccion`); las otras se ven pero se siguen trabajando en ClickUp.
// - El estado del PDV sale de la combinación de sus artículos (generalStage, la misma regla que el estado del pedido).
// - Los desplegables PROVEEDOR e IMPRESOR de ClickUp quedan atados a empresas del CRM con tipo de relación «Proveedor»,
//   con las opciones repetidas («FYR SA» y «FYRSA») en la misma empresa.
// - El proveedor que falta sale del SKU del artículo (completarProveedoresHub): ZEC Zecat, IMP Promoproductos…

// Los campos de la lista PEC que se ven y se editan (id del campo personalizado en ClickUp).
export const CAMPOS = {
  entrega_real: { id: '10e3d8d0-bbd5-47af-946b-504ef9804428', nombre: 'ENTREGAS (FECHA REAL)', tipo: 'date' },
  ingreso_proveedor: { id: '98df51eb-1142-4ff5-b80c-9fd239ea3aac', nombre: 'INGRESO (PROVEEDOR)', tipo: 'date' },
  retiro_proveedor: { id: '7fd568b7-9cfd-45fc-9f05-22864a0b9e9a', nombre: 'RETIROS (PROVEEDOR)', tipo: 'date' },
  egreso_impresor: { id: 'c278fabb-b558-4a28-a6f6-f6b26a8e29eb', nombre: 'EGRESO (IMPRESOR)', tipo: 'date' },
  retiro_impresor: { id: '3146d848-4952-4ac8-aac4-971e1361609b', nombre: 'RETIRO (IMPRESOR)', tipo: 'date' },
  // El impresor trae lo que hizo al depósito, en vez de ir a retirarlo (pedido de Producción del 19/11/2026). Pasa poco.
  ingreso_impresor: { id: '3806fa77-1c1c-46d3-b631-0168b139de9d', nombre: 'INGRESO (IMPRESOR)', tipo: 'date' },
  proveedor: { id: 'fd7010e7-cece-4d06-850a-ce5e948c1f83', nombre: 'PROVEEDOR', tipo: 'drop_down' },
  impresor: { id: '555918b9-e727-4f89-aa67-b97a94dd6136', nombre: 'IMPRESOR', tipo: 'drop_down' },
  cantidad: { id: 'eb9f3a13-3f31-4a2f-b924-3cfaec8d376f', nombre: 'CANTIDAD', tipo: 'number' },
  cantidad_controlada: { id: '20709bfe-0f0b-465c-8ac6-95407a254f50', nombre: 'CANTIDAD CONTROLADA', tipo: 'number' },
  cliente: { id: '55db0f4f-7ab0-4b56-8bde-417e31f44c88', nombre: 'CLIENTE', tipo: 'short_text' },
  vendedor: { id: '5e014e79-3d11-4106-aa55-91eb0aec9f32', nombre: '🧑‍💻 VENDEDOR', tipo: 'short_text' },
  unidad: { id: '8dcf7531-1dad-45f5-aff3-bb9e45895c98', nombre: 'UNIDAD DE NEGOCIO', tipo: 'drop_down' },
  npdv: { id: 'c0ead31a-5a3e-4a89-b666-f2d282a6f921', nombre: 'N° PDV', tipo: 'short_text' },
} as const;
type Campo = keyof typeof CAMPOS;
const FECHAS = ['entrega_real', 'ingreso_proveedor', 'retiro_proveedor', 'egreso_impresor', 'retiro_impresor', 'ingreso_impresor'] as const;
// Lo que se puede editar desde el CRM.
export const EDITABLES = ['estado', 'asignados', ...FECHAS, 'proveedor', 'impresor', 'cantidad_controlada'] as const;
type Editable = (typeof EDITABLES)[number];

// Los estados de la lista PEC, en orden, con su color de ClickUp. La sincronización los vuelve a leer una vez por día
// (por si suman uno); estos son los de noviembre de 2026.
export const ESTADOS_PEC: Array<{ status: string; color: string; type: string }> = [
  { status: 'ingreso de pedido', color: '#d33d44', type: 'open' },
  { status: 'pdv', color: '#a18072', type: 'unstarted' },
  { status: 'en espera de confirmación', color: '#f76808', type: 'custom' },
  { status: 'personales', color: '#646464', type: 'custom' },
  { status: 'boceto pendiente', color: '#e5484d', type: 'custom' },
  { status: 'pedido al proveedor', color: '#1090e0', type: 'custom' },
  { status: 'ingreso proveedor/ stock', color: '#ab4aba', type: 'custom' },
  { status: 'en control de depósito', color: '#1090e0', type: 'custom' },
  { status: 'en el impresor', color: '#ffc53d', type: 'custom' },
  { status: 'impresión aprobada', color: '#f708b4', type: 'custom' },
  { status: 'articulo con logo', color: '#1090e0', type: 'custom' },
  { status: 'en revision', color: '#0f9d9f', type: 'custom' },
  { status: 'parcial entregado', color: '#30a46c', type: 'custom' },
  { status: 'listo para entergar', color: '#008844', type: 'custom' },
  { status: 'anulado', color: '#8d8d8d', type: 'done' },
  { status: 'entregados', color: '#008844', type: 'closed' },
];
// En las pantallas y el conector, lo que Producción todavía no movió («ingreso de pedido» o «pdv») se ve con el estado del
// pedido en ventas (estadoVentas.ts).
export const CERRADOS = ['entregados', 'anulado', 'anulada', 'cancelado'];
const LISTOS = ['listo para entergar', 'listo para entregar', 'entregados'];

// ---------- Lectura de las tareas de ClickUp ----------

interface Fila {
  task_id: string; pdv_task: string; es_pdv: number; nombre: string; npdv: string | null; estado: string;
  unidad: string | null; cliente: string | null; vendedor: string | null; cantidad: number | null; cantidad_controlada: number | null;
  proveedor: string | null; impresor: string | null; entrega_real: string | null; ingreso_proveedor: string | null; retiro_proveedor: string | null;
  egreso_impresor: string | null; retiro_impresor: string | null; ingreso_impresor: string | null; vence: string | null; asignados: string; etiquetas: string;
  orden: number; url: string | null; actualizado: number; codigo: string | null;
  creado: string | null;   // alta de la tarea en ClickUp (date_created), AAAA-MM-DD
  kit_task: string | null;  // la pieza de un kit desglosado: el artículo del kit, del que cuelga en ClickUp (kitsDesglosados)
  quitado_fin?: string | null;  // cuándo se vio que su renglón ya no está en el pedido de Finnegans (cambiosFinnegans.ts)
  cantidad_fin?: number | null;  // la cantidad nueva del renglón en Finnegans, si el artículo ya había arrancado (cambiosFinnegans.ts)
}

// Una fecha de ClickUp (ms) → AAAA-MM-DD en Buenos Aires.
const diaDe = (v: unknown) => {
  const n = Number(v);
  if (!v || !Number.isFinite(n)) return null;
  return new Date(n - 3 * 3600_000).toISOString().slice(0, 10);
};
// AAAA-MM-DD → ms para ClickUp: el mediodía de Buenos Aires, para que no cambie de día con el huso.
export const msDe = (dia: string) => { const [y, m, d] = dia.split('-').map(Number); return Date.UTC(y, m - 1, d, 15); };

type CampoCu = NonNullable<CuTask['custom_fields']>[number];
const campoDe = (t: CuTask, c: Campo): CampoCu | undefined => {
  const def = CAMPOS[c];
  return t.custom_fields?.find((f) => f.id === def.id) ?? t.custom_fields?.find((f) => (f.name ?? '').trim() === def.nombre.trim());
};
// El id de la opción elegida de un desplegable (ClickUp da el id, o el orderindex en los desplegables viejos).
function opcionDe(f: CampoCu | undefined): string | null {
  const v = f?.value as unknown;
  if (v == null || v === '') return null;
  const ops = f!.type_config?.options ?? [];
  if (typeof v === 'object') {
    const o = v as { id?: string; name?: string };
    return o.id ?? ops.find((x) => x.name === o.name)?.id ?? o.name ?? null;
  }
  return ops.find((x) => x.id === v || x.orderindex === Number(v))?.id ?? String(v);
}
function nombreOpcion(f: CampoCu | undefined): string | null {
  const id = opcionDe(f);
  if (!id) return null;
  const v = f!.value as { name?: string } | unknown;
  return f!.type_config?.options?.find((x) => x.id === id)?.name ?? (typeof v === 'object' ? (v as { name?: string }).name ?? null : null) ?? id;
}
const texto = (f: CampoCu | undefined) => (f?.value == null || f.value === '' ? null : String(f.value).trim() || null);
const numero = (f: CampoCu | undefined) => {
  if (f?.value == null || f.value === '') return null;
  const n = Number(String(f.value).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

// Una tarea → su fila. `campos: false` cuando ClickUp no mandó los campos personalizados (las subtareas que vienen
// dentro de la tarea del PDV): esa vez no se pisan.
function filaDe(t: CuTask, pdvTask: string): Fila & { campos: boolean } {
  const es_pdv = t.id === pdvTask ? 1 : 0;
  const kit_task = !es_pdv && t.parent && t.parent !== pdvTask ? t.parent : null;
  const nombre = (t.name ?? '').split(/\r?\n/)[0].trim();
  return {
    task_id: t.id, pdv_task: pdvTask, es_pdv, kit_task, nombre, campos: Array.isArray(t.custom_fields),
    npdv: (texto(campoDe(t, 'npdv')) ?? (es_pdv ? nombre : ''))?.match(/(\d+)/)?.[1] ?? null,
    estado: (t.status?.status ?? '').toLowerCase().trim(),
    unidad: nombreOpcion(campoDe(t, 'unidad'))?.trim().toUpperCase() ?? null,
    cliente: texto(campoDe(t, 'cliente')), vendedor: texto(campoDe(t, 'vendedor')),
    cantidad: numero(campoDe(t, 'cantidad')), cantidad_controlada: numero(campoDe(t, 'cantidad_controlada')),
    proveedor: opcionDe(campoDe(t, 'proveedor')), impresor: opcionDe(campoDe(t, 'impresor')),
    entrega_real: diaDe(campoDe(t, 'entrega_real')?.value), ingreso_proveedor: diaDe(campoDe(t, 'ingreso_proveedor')?.value),
    retiro_proveedor: diaDe(campoDe(t, 'retiro_proveedor')?.value), egreso_impresor: diaDe(campoDe(t, 'egreso_impresor')?.value),
    retiro_impresor: diaDe(campoDe(t, 'retiro_impresor')?.value), ingreso_impresor: diaDe(campoDe(t, 'ingreso_impresor')?.value), vence: diaDe(t.due_date),
    asignados: JSON.stringify((t.assignees ?? []).map((a) => a.id).filter((x) => x != null)),
    etiquetas: JSON.stringify((t.tags ?? []).map((x) => x.name).filter(Boolean)),
    orden: Number(t.orderindex ?? 0) || 0, url: t.url ?? null, actualizado: Number(t.date_updated ?? 0) || 0, creado: diaDe(t.date_created),
    // El SKU: la línea «Código:» de la descripción del artículo (si la tarea no trajo la descripción, queda el que estaba).
    codigo: es_pdv || !(t.text_content || t.description) ? null : leerArticulo(t).code?.trim() || null,
  };
}

const COLS = ['task_id', 'pdv_task', 'es_pdv', 'nombre', 'npdv', 'estado', 'unidad', 'cliente', 'vendedor', 'cantidad', 'cantidad_controlada', 'proveedor',
  'impresor', 'entrega_real', 'ingreso_proveedor', 'retiro_proveedor', 'egreso_impresor', 'retiro_impresor', 'ingreso_impresor', 'vence', 'asignados', 'etiquetas', 'orden', 'url', 'actualizado',
  'codigo', 'creado'] as const;
// Sin los campos personalizados se actualiza solo lo que trae siempre la tarea (y el código, si vino la descripción).
const SIEMPRE = ['nombre', 'estado', 'vence', 'asignados', 'etiquetas', 'orden', 'url', 'actualizado', 'codigo', 'creado'];

// Guarda las tareas que trajo ClickUp: los PDV (tareas de la lista con «PDV» en el nombre) y sus artículos (subtareas).
// Lo más viejo no pisa lo más nuevo. También guarda la gente asignada y las opciones de PROVEEDOR e IMPRESOR.
export async function guardarTareas(db: D1Database, tasks: CuTask[]) {
  const filas: Array<Fila & { campos: boolean }> = [];
  // El PDV de una pieza de kit (cuelga del artículo del kit): el de más arriba (top_level_parent) o, si ClickUp no lo
  // mandó, el del artículo del kit, en lo que llegó junto o en lo guardado.
  const sinTope = tasks.filter((t) => t.parent && !t.top_level_parent).map((t) => t.parent!);
  const pdvDe = new Map<string, string>(sinTope.length ? (await db.prepare('SELECT task_id, pdv_task FROM produccion WHERE es_pdv = 0 AND task_id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify([...new Set(sinTope)])).all<{ task_id: string; pdv_task: string }>()).results.map((r) => [r.task_id, r.pdv_task]) : []);
  // Dos vueltas: el artículo del kit puede venir después de su pieza.
  for (let i = 0; i < 2; i++) for (const t of tasks) if (t.parent) pdvDe.set(t.id, t.top_level_parent || pdvDe.get(t.parent) || t.parent);
  for (const t of tasks) {
    if (t.parent) filas.push(filaDe(t, pdvDe.get(t.id)!));
    else if (/PDV/i.test(t.name ?? '')) filas.push(filaDe(t, t.id));
  }
  if (!filas.length) return 0;
  // Cómo estaban antes, para anotar los cambios de estado en la conversación del pedido (conversacion.ts).
  const antes = new Map((await db.prepare('SELECT task_id, estado, actualizado, record_id FROM produccion WHERE task_id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(filas.map((f) => f.task_id))).all<{ task_id: string; estado: string; actualizado: number; record_id: number | null }>()).results.map((r) => [r.task_id, r]));
  const stmts: D1PreparedStatement[] = [];
  for (const f of filas) {
    const set = (f.campos ? COLS.filter((c) => c !== 'task_id' && c !== 'pdv_task' && c !== 'es_pdv') : SIEMPRE)
      .map((c) => (c === 'codigo' || c === 'creado' ? `${c} = COALESCE(excluded.${c}, produccion.${c})` : `${c} = excluded.${c}`));
    stmts.push(db.prepare(`INSERT INTO produccion (${COLS.join(', ')}, record_id, leido_at, kit_task) VALUES (${COLS.map(() => '?').join(', ')},
        (SELECT record_id FROM produccion WHERE task_id = ?), ?, ?)
      ON CONFLICT(task_id) DO UPDATE SET ${set.join(', ')}, pdv_task = excluded.pdv_task, kit_task = excluded.kit_task, leido_at = excluded.leido_at
      WHERE excluded.actualizado >= produccion.actualizado`).bind(...COLS.map((c) => f[c] ?? null), f.pdv_task, now(), f.kit_task));
  }
  await db.batch(stmts);
  await guardarPersonas(db, tasks);
  await guardarOpciones(db, tasks);
  await enlazarPedidos(db, [...new Set(filas.map((f) => f.pdv_task))]);
  // El talle de cada artículo y los talles que van juntos (talles.ts): con los nombres y códigos que acaban de llegar.
  await recalcularTallesPdvs(db, [...new Set(filas.map((f) => f.pdv_task))]);
  const cambios = filas.filter((f) => { const a = antes.get(f.task_id); return a && a.record_id && f.estado && a.estado !== f.estado && f.actualizado >= a.actualizado; });
  if (cambios.length) await anotarCambiosDeEstado(db, cambios.map((f) => ({ ...f, record_id: antes.get(f.task_id)!.record_id!, antes: antes.get(f.task_id)!.estado })));
  return filas.length;
}

// Los cambios de estado que vinieron de ClickUp, a nombre de quien tiene asignada la tarea (como el historial del pedido).
async function anotarCambiosDeEstado(db: D1Database, cambios: Array<Fila & { record_id: number; antes: string }>) {
  const ids = [...new Set(cambios.flatMap((c) => lista(c.asignados).map(Number)))];
  const personas = new Map(ids.length ? (await db.prepare('SELECT clickup_id, nombre, user_id FROM clickup_personas WHERE clickup_id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(ids)).all<{ clickup_id: number; nombre: string; user_id: number | null }>()).results.map((p) => [p.clickup_id, p]) : []);
  const ts = now();
  await db.batch(cambios.map((c) => {
    const quien = lista(c.asignados).map((x) => personas.get(Number(x))).find(Boolean);
    return db.prepare(`INSERT INTO produccion_cambios (record_id, task_id, articulo, es_pdv, campo, antes, despues, user_id, actor, source, at)
      VALUES (?, ?, ?, ?, 'estado', ?, ?, ?, ?, 'clickup', ?)`).bind(c.record_id, c.task_id, c.nombre, c.es_pdv, c.antes, c.estado,
      quien?.user_id ?? null, quien && !quien.user_id ? quien.nombre : null, ts);
  }));
}

// Cada PDV con su pedido del CRM (por el link de ClickUp del pedido), y sus artículos también.
async function enlazarPedidos(db: D1Database, pdvs: string[]) {
  const sin = (await db.prepare(`SELECT task_id, url FROM produccion WHERE es_pdv = 1 AND record_id IS NULL AND task_id IN (SELECT value FROM json_each(?))`)
    .bind(JSON.stringify(pdvs)).all<{ task_id: string; url: string | null }>()).results;
  const urls = sin.map((s) => s.url ?? `https://app.clickup.com/t/${s.task_id}`);
  const pedidos = urls.length ? (await db.prepare(`SELECT id, json_extract(props, '$.url_clickup') AS url FROM records
      WHERE object_type = 'order' AND archived = 0 AND json_extract(props, '$.url_clickup') IN (SELECT value FROM json_each(?))`)
    .bind(JSON.stringify(urls)).all<{ id: number; url: string }>()).results : [];
  const porUrl = new Map(pedidos.map((p) => [p.url, p.id]));
  const stmts = sin.map((s) => [s.task_id, porUrl.get(s.url ?? `https://app.clickup.com/t/${s.task_id}`)] as const).filter(([, id]) => id)
    .map(([task, id]) => db.prepare('UPDATE produccion SET record_id = ? WHERE pdv_task = ?').bind(id, task));
  // Los artículos que llegaron antes que su PDV tenga pedido, o que llegaron después.
  stmts.push(db.prepare(`UPDATE produccion SET record_id = (SELECT p.record_id FROM produccion p WHERE p.task_id = produccion.pdv_task)
    WHERE es_pdv = 0 AND record_id IS NULL AND pdv_task IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(pdvs)));
  await db.batch(stmts);
}
// Cuando la sincronización crea el pedido de un PDV, lo engancha con su fila.
export async function enlazarPedido(db: D1Database, pdvTask: string, recordId: number) {
  await db.prepare('UPDATE produccion SET record_id = ? WHERE pdv_task = ? AND (record_id IS NULL OR record_id != ?)').bind(recordId, pdvTask, recordId).run();
}

// Un PDV que se volvió a crear en ClickUp (aviso de Rodrigo del 03/12/2026, PDV 31923): la tarea del PDV se borró y se
// cargó otra con el mismo número. El pedido del CRM pasa a la tarea nueva, pero la vieja seguía en la tabla (las tareas
// borradas no aparecen entre las que cambiaron) y el PDV salía dos veces en Producción, el viejo con su estado de antes.
// Al leer un PDV, los otros PDV del mismo pedido con el mismo número se buscan en ClickUp: si ya no existen (404), se sacan
// con sus artículos. Si siguen ahí (un PDV cargado dos veces en ClickUp), quedan: eso se arregla en ClickUp. Un pedido
// combinado tiene PDV con otros números y no se toca. Devuelve cuántos sacó.
export async function podarPdvsReemplazados(env: Env, pdvTask: string, npdv: string, recordId: number, b?: Budget) {
  const db = env.DB;
  const otros = (await db.prepare('SELECT task_id FROM produccion WHERE es_pdv = 1 AND record_id = ? AND npdv = ? AND task_id != ?')
    .bind(recordId, npdv, pdvTask).all<{ task_id: string }>()).results;
  let sacados = 0;
  for (const o of otros) {
    if (b && b.left() < 1) break;
    try { await cu(env, `/task/${encodeURIComponent(o.task_id)}`, {}, b); continue; } catch (e) {
      if (!/HTTP 404/.test((e as Error).message)) { if (e instanceof OutOfBudget) throw e; console.error('produccion: PDV repetido', o.task_id, (e as Error).message); continue; }
    }
    await db.prepare('DELETE FROM produccion WHERE task_id = ?1 OR pdv_task = ?1').bind(o.task_id).run();
    sacados++;
  }
  return sacados;
}

// Saca los artículos que ya no están en el PDV (los borraron o los movieron a otro PDV). `ids`: el PDV y sus subtareas.
export async function podarArticulos(db: D1Database, pdvTask: string, ids: string[]) {
  const r = await db.prepare('DELETE FROM produccion WHERE pdv_task = ? AND task_id NOT IN (SELECT value FROM json_each(?))').bind(pdvTask, JSON.stringify(ids)).run();
  // Sin ese artículo, los talles que quedan pueden dejar de ser un grupo.
  if (r.meta?.changes) await recalcularTallesPdvs(db, [pdvTask]);
}

// Los artículos de un PDV leído de ClickUp, con las piezas de los kits (subtareas dentro de un artículo), cada uno con su
// padre y con el PDV arriba de todo. Si ClickUp no mandó las piezas de un kit que ya se conocía, se leen de ese artículo
// (una consulta por kit; son pocos), así no se las saca del PDV como si las hubieran borrado.
export async function articulosDePdv(env: Env, t: CuTask, b: Budget): Promise<CuTask[]> {
  const subs = (t.subtasks ?? []).map((s) => ({ ...s, parent: s.parent ?? t.id, top_level_parent: t.id }));
  const ids = new Set(subs.map((s) => s.id));
  const conPiezas = new Set(subs.map((s) => s.parent));
  const kits = (await env.DB.prepare('SELECT DISTINCT kit_task FROM produccion WHERE pdv_task = ? AND kit_task IS NOT NULL').bind(t.id).all<{ kit_task: string }>()).results
    .map((r) => r.kit_task).filter((k) => ids.has(k) && !conPiezas.has(k));
  for (const k of kits.slice(0, 10)) {
    const kt = await cu<CuTask>(env, `/task/${encodeURIComponent(k)}`, { include_subtasks: 'true' }, b);
    for (const s of kt.subtasks ?? []) if (!ids.has(s.id)) { ids.add(s.id); subs.push({ ...s, parent: s.parent ?? k, top_level_parent: t.id }); }
  }
  return subs;
}

async function guardarPersonas(db: D1Database, tasks: CuTask[]) {
  const vistas = new Map<number, NonNullable<CuTask['assignees']>[number]>();
  for (const t of tasks) for (const a of t.assignees ?? []) if (a.id != null && (a.username || a.email)) vistas.set(Number(a.id), a);
  if (!vistas.size) return;
  const users = (await db.prepare('SELECT id, name, email FROM users WHERE deleted_at IS NULL').all<{ id: number; name: string; email: string }>()).results;
  await db.batch([...vistas.values()].map((a) => {
    const nombre = a.username || String(a.email ?? '').split('@')[0];
    const user = usuarioPorNombre(users, nombre, a.email ?? '');
    return db.prepare(`INSERT INTO clickup_personas (clickup_id, nombre, email, foto, iniciales, color, user_id) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(clickup_id) DO UPDATE SET nombre = excluded.nombre, email = excluded.email, foto = excluded.foto, iniciales = excluded.iniciales,
        color = excluded.color, user_id = excluded.user_id`)
      .bind(Number(a.id), nombre, a.email ?? null, a.profilePicture ?? null, a.initials ?? null, a.color ?? null, user);
  }));
}

// Las opciones de PROVEEDOR e IMPRESOR (vienen en cada tarea): solo se escriben si cambiaron.
async function guardarOpciones(db: D1Database, tasks: CuTask[]) {
  for (const campo of ['proveedor', 'impresor'] as const) {
    const ops = tasks.map((t) => campoDe(t, campo)?.type_config?.options).find((o) => o?.length);
    if (!ops) continue;
    const firma = `${ops.length}:${ops.map((o) => `${o.id}=${o.name}`).join('|')}`;
    const clave = `produccion_opciones:${campo}`;
    const antes = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(clave).first<{ value: string }>();
    if (antes?.value === firma) continue;
    await db.batch([
      ...ops.map((o, i) => db.prepare(`INSERT INTO produccion_opciones (campo, option_id, nombre, nombre_origen, color, orden) VALUES (?1, ?2, ?3, ?3, ?4, ?5)
        ON CONFLICT(campo, option_id) DO UPDATE SET color = excluded.color, orden = excluded.orden, nombre_origen = excluded.nombre_origen,
          nombre = CASE WHEN produccion_opciones.company_id IS NOT NULL THEN produccion_opciones.nombre ELSE excluded.nombre END,
          vinculada = CASE WHEN produccion_opciones.company_id IS NOT NULL OR produccion_opciones.nombre = excluded.nombre THEN produccion_opciones.vinculada ELSE 0 END`)
        .bind(campo, o.id, String(o.name ?? '').trim(), (o as { color?: string }).color ?? null, o.orderindex ?? i)),
      db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(clave, firma),
    ]);
  }
}

// ---------- Proveedores e impresores: empresas del CRM ----------

// Las opciones que no son una empresa.
const NO_EMPRESA = ['stock', 'sinlogo', 'impresoradefinir', 'adefinir'];
// Repetidas con otro nombre (las que se ve que son la misma; las dudosas quedan separadas y se juntan combinando las
// empresas en el CRM).
const MISMA: Record<string, string> = { fyr: 'fyrsa', alemansilla: 'alejandramansilla', toallaseas: 'toallasseas', publios: 'publio' };
// Para comparar nombres: sin forma societaria, sin signos ni espacios («Articulos Promocionales S.A.» = «ARTICULOS PROMOCIONALES»).
export function claveProveedor(nombre: string) {
  const k = norm(nombre).replace(/[.,]/g, '').replace(/(\s(s ?r ?l|s ?a ?s|s ?a ?u|s ?a ?i ?c|s ?a ?c ?i ?f|s ?a|s ?h))+$/, '').replace(/[^a-z0-9]+/g, '');
  return MISMA[k] ?? k;
}
// El nombre de la empresa nueva: como está en ClickUp, sin espacios de más.
const nombreEmpresa = (s: string) => s.replace(/\s+/g, ' ').trim();

// Ata cada opción nueva a su empresa: la de otra opción con el mismo nombre, una empresa proveedora que ya está en el CRM
// o, si no, una nueva (tipo de relación «Proveedor»). Pocas por vez para no pasarse de consultas; sigue en la próxima.
// `solo`: únicamente esa opción (la que se acaba de agregar desde el Hub, agregarOpcion).
export async function vincularOpciones(db: D1Database, ctx: Ctx, max = 10, solo?: { campo: string; option_id: string }) {
  const pendientes = (await (solo
    ? db.prepare('SELECT campo, option_id, nombre FROM produccion_opciones WHERE vinculada = 0 AND campo = ? AND option_id = ?').bind(solo.campo, solo.option_id)
    : db.prepare('SELECT campo, option_id, nombre FROM produccion_opciones WHERE vinculada = 0 ORDER BY orden LIMIT ?').bind(max * 3))
    .all<{ campo: 'proveedor' | 'impresor'; option_id: string; nombre: string }>()).results;
  if (!pendientes.length) return { vinculadas: 0, creadas: 0 };
  const yaAtadas = (await db.prepare('SELECT nombre, nombre_origen, company_id FROM produccion_opciones WHERE company_id IS NOT NULL')
    .all<{ nombre: string; nombre_origen: string | null; company_id: number }>()).results;
  // Todas las empresas (17/12/2026: una empresa puede ser cliente y también proveedor o impresor). Primero las proveedoras
  // y las de Formas; si no hay, un cliente con ese mismo nombre (uno solo: si hay dos iguales no se adivina y se crea una
  // nueva). Al cliente se le suma la relación «Proveedor» o «Impresor», así sigue siendo cliente.
  const empresas = (await db.prepare(`SELECT id, name, COALESCE(json_extract(props, '$.tipo_de_relacion'), '') AS rel
      FROM records WHERE object_type = 'company' AND archived = 0`).all<{ id: number; name: string; rel: string }>()).results;
  const porClave = new Map<string, number>();
  const clientes = new Map<string, number | null>();
  for (const e of empresas) {
    const k = claveProveedor(e.name ?? '');
    if (!k) continue;
    if (['proveedor', 'impresor', 'equipo'].some((r) => relacionesDe(e.rel).includes(r))) porClave.set(k, e.id);
    else clientes.set(k, clientes.has(k) ? null : e.id);
  }
  // También por el nombre que tenía antes de tomar el de su empresa («Dimilito» → «Mad Serigrafía (Dimilito)»).
  for (const o of yaAtadas) for (const n of [o.nombre, o.nombre_origen]) if (n && claveProveedor(n)) porClave.set(claveProveedor(n), o.company_id);
  for (const [k, id] of clientes) if (id && !porClave.has(k)) porClave.set(k, id);
  const rels = new Map(empresas.map((e) => [e.id, relacionesDe(e.rel)]));
  let creadas = 0, vinculadas = 0;
  const stmts: D1PreparedStatement[] = [];
  for (const o of pendientes) {
    const k = claveProveedor(o.nombre);
    let company: number | null = null;
    if (k && !NO_EMPRESA.includes(k)) {
      company = porClave.get(k) ?? null;
      if (!company) {
        if (creadas >= max) continue;
        const row = await createRecord(db, ctx, 'company', { name: nombreEmpresa(o.nombre), tipo_de_relacion: o.campo },
          { system: true, strict: false, skipDedupe: true });
        company = row.id;
        porClave.set(k, company);
        rels.set(company, [o.campo]);
        creadas++;
      } else {
        // Vacío era «cliente»: al sumarle proveedor o impresor queda escrito, para que siga siendo cliente.
        const tiene = rels.get(company)?.length ? rels.get(company)! : ['cliente'];
        if (!tiene.includes(o.campo)) {
          const nuevo = [...tiene, o.campo];
          await updateRecord(db, ctx, 'company', company, { tipo_de_relacion: nuevo.join(';') }, { system: true, strict: false }).catch(() => undefined);
          rels.set(company, nuevo);
        }
      }
    }
    stmts.push(db.prepare('UPDATE produccion_opciones SET company_id = ?, vinculada = 1 WHERE campo = ? AND option_id = ?').bind(company, o.campo, o.option_id));
    vinculadas++;
  }
  if (stmts.length) await db.batch(stmts);
  await nombresDeEmpresa(db, pendientes.map((o) => o.option_id));
  return { vinculadas, creadas };
}

// Un proveedor o impresor nuevo, escrito en el Hub (pedido de Producción del 10/12/2026: en ClickUp se escribía uno nuevo
// en el desplegable y quedaba; con la réplica apagada las opciones ya no llegan de ClickUp). Queda como opción para todos
// (id «hub-…») y atado a su empresa del CRM, como las de ClickUp: la proveedora que ya está o una nueva. Si ya hay una
// opción con ese nombre (o la de su empresa), devuelve esa en lugar de repetirla. Lo agregan Producción y administradores.
export async function agregarOpcion(db: D1Database, ctx: Ctx, campo: unknown, nombre: unknown, companyId?: unknown) {
  if (!puedeEditarProduccion(ctx.user)) throw new HttpError(403, 'Los proveedores e impresores los agregan las usuarias con perfil Producción y los administradores.');
  if (campo !== 'proveedor' && campo !== 'impresor') throw new HttpError(400, 'El campo tiene que ser proveedor o impresor.');
  if (companyId != null && companyId !== '') return agregarDesdeEmpresa(db, ctx, campo, Number(companyId), nombre);
  const n = nombreEmpresa(String(nombre ?? ''));
  if (n.length < 2) throw new HttpError(400, `Escribí el nombre del ${campo}.`);
  if (n.length > 80) throw new HttpError(400, 'El nombre es demasiado largo.');
  if (await replicaClickup(db)) throw new HttpError(409, `Con la réplica a ClickUp prendida, el ${campo} nuevo se agrega en el desplegable ${CAMPOS[campo].nombre} de ClickUp.`);
  const k = claveProveedor(n);
  const ops = (await db.prepare(`SELECT o.option_id, o.nombre, o.nombre_origen, r.name AS empresa FROM produccion_opciones o
      LEFT JOIN records r ON r.id = o.company_id AND r.archived = 0 WHERE o.campo = ? AND o.combinada_en IS NULL ORDER BY o.orden`).bind(campo)
    .all<{ option_id: string; nombre: string; nombre_origen: string | null; empresa: string | null }>()).results;
  const ya = ops.find((o) => claveProveedor(o.nombre) === k) ?? ops.find((o) => o.empresa && claveProveedor(o.empresa) === k)
    ?? ops.find((o) => o.nombre_origen && claveProveedor(o.nombre_origen) === k);
  let optionId = ya?.option_id;
  if (!optionId) {
    optionId = `hub-${crypto.randomUUID()}`;
    const orden = (await db.prepare('SELECT COALESCE(MAX(orden), 0) + 1 AS o FROM produccion_opciones WHERE campo = ?').bind(campo).first<{ o: number }>())?.o ?? 0;
    await db.prepare('INSERT INTO produccion_opciones (campo, option_id, nombre, nombre_origen, color, orden) VALUES (?1, ?2, ?3, ?3, NULL, ?4)').bind(campo, optionId, n, orden).run();
    await vincularOpciones(db, ctx, 1, { campo, option_id: optionId });
  }
  await nombresDeEmpresa(db, [optionId]);
  const opcion = await db.prepare(`SELECT o.campo, o.option_id, o.nombre, o.color, o.orden, o.company_id, r.name AS empresa
      FROM produccion_opciones o LEFT JOIN records r ON r.id = o.company_id AND r.archived = 0 WHERE o.campo = ? AND o.option_id = ?`).bind(campo, optionId).first();
  return { opcion, nueva: !ya, opciones: (await referencias(db)).opciones };
}

// Agregar eligiendo una empresa que ya está en el CRM, aunque sea cliente (pedido de Rodrigo del 17/12/2026: «que busque
// entre las empresas ya cargadas, aunque sean clientes, para que no se dupliquen»). Si esa empresa ya es un proveedor (o
// impresor) de la lista, devuelve ese. Si no, la opción nueva queda atada a ella con su nombre, y la empresa suma la
// marca «Proveedor» o «Impresor» sin dejar de ser cliente.
async function agregarDesdeEmpresa(db: D1Database, ctx: Ctx, campo: 'proveedor' | 'impresor', id: number, escrito: unknown) {
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'company_id tiene que ser el id de una empresa.');
  if (await replicaClickup(db)) throw new HttpError(409, `Con la réplica a ClickUp prendida, el ${campo} nuevo se agrega en el desplegable ${CAMPOS[campo].nombre} de ClickUp.`);
  const emp = await db.prepare(`SELECT id, name, COALESCE(json_extract(props, '$.tipo_de_relacion'), '') AS rel FROM records
      WHERE id = ? AND object_type = 'company' AND archived = 0`).bind(id).first<{ id: number; name: string; rel: string }>();
  if (!emp) throw new HttpError(404, 'No está esa empresa (o está archivada).');
  const ya = await db.prepare(`SELECT option_id FROM produccion_opciones WHERE campo = ? AND company_id = ? AND combinada_en IS NULL ORDER BY orden LIMIT 1`)
    .bind(campo, id).first<{ option_id: string }>();
  let optionId = ya?.option_id;
  if (!optionId) {
    optionId = `hub-${crypto.randomUUID()}`;
    const origen = nombreEmpresa(String(escrito ?? '')).slice(0, 80) || emp.name;
    const orden = (await db.prepare('SELECT COALESCE(MAX(orden), 0) + 1 AS o FROM produccion_opciones WHERE campo = ?').bind(campo).first<{ o: number }>())?.o ?? 0;
    await db.prepare('INSERT INTO produccion_opciones (campo, option_id, nombre, nombre_origen, color, orden, company_id, vinculada) VALUES (?1, ?2, ?3, ?4, NULL, ?5, ?6, 1)')
      .bind(campo, optionId, emp.name, origen, orden, id).run();
  }
  // Vacío era «cliente»: al sumarle proveedor o impresor queda escrito, para que siga siendo cliente.
  const tiene = relacionesDe(emp.rel).length ? relacionesDe(emp.rel) : ['cliente'];
  if (!tiene.includes(campo)) await updateRecord(db, ctx, 'company', id, { tipo_de_relacion: [...tiene, campo].join(';') }, { system: true, strict: false });
  await nombresDeEmpresa(db, [optionId]);
  const opcion = await db.prepare(`SELECT o.campo, o.option_id, o.nombre, o.color, o.orden, o.company_id, r.name AS empresa
      FROM produccion_opciones o LEFT JOIN records r ON r.id = o.company_id AND r.archived = 0 WHERE o.campo = ? AND o.option_id = ?`).bind(campo, optionId).first();
  return { opcion, nueva: !ya, opciones: (await referencias(db)).opciones };
}

// Buscar empresas para elegir al agregar un proveedor o impresor: todas, también los clientes, pero solo nombre, CUIT y
// relación (Producción ve en Empresas solo proveedores e impresores; esto no abre la ficha de un cliente). Busca por
// palabras sin tildes ni forma societaria («Soutex SA» encuentra «SOUTEX S.A.») y por CUIT. Primero las que ya son de
// Producción y las que se llaman igual. Solo Producción y administradores.
export async function buscarEmpresasParaOpcion(db: D1Database, ctx: Ctx, q: unknown) {
  if (!puedeEditarProduccion(ctx.user)) throw new HttpError(403, 'Las empresas para elegir proveedor o impresor las buscan las usuarias con perfil Producción y los administradores.');
  const texto = String(q ?? '').trim().slice(0, 80);
  const palabras = norm(texto).replace(/[.,]/g, '').split(/[^a-z0-9]+/).filter((w) => w.length >= 2 && !['sa', 'srl', 'sas', 'sau', 'saic', 'sh', 'de', 'la', 'el', 'y'].includes(w)).slice(0, 5);
  const digitos = texto.replace(/\D/g, '');
  if (!palabras.length && digitos.length < 5) return { empresas: [] };
  const conds: string[] = [], args: unknown[] = [];
  if (palabras.length) { conds.push(`(${palabras.map(() => "COALESCE(r.busqueda, LOWER(r.name)) LIKE ?").join(' AND ')})`); args.push(...palabras.map((w) => likeContiene(w))); }
  if (digitos.length >= 5) { conds.push("REPLACE(REPLACE(COALESCE(json_extract(r.props, '$.cuit'), ''), '-', ''), ' ', '') LIKE ?"); args.push(likeContiene(digitos)); }
  const filas = (await db.prepare(`SELECT r.id, r.name, NULLIF(TRIM(json_extract(r.props, '$.cuit')), '') AS cuit, COALESCE(json_extract(r.props, '$.tipo_de_relacion'), '') AS rel,
      (SELECT GROUP_CONCAT(o.campo) FROM produccion_opciones o WHERE o.company_id = r.id AND o.combinada_en IS NULL) AS en
    FROM records r WHERE r.object_type = 'company' AND r.archived = 0 AND (${conds.join(' OR ')}) ORDER BY r.name LIMIT 60`).bind(...args)
    .all<{ id: number; name: string; cuit: string | null; rel: string; en: string | null }>()).results;
  const k = claveProveedor(texto);
  const empresas = filas.map((f) => ({
    id: f.id, nombre: f.name, cuit: f.cuit,
    relacion: relacionesDe(f.rel).length ? relacionesDe(f.rel) : ['cliente'],
    en_produccion: [...new Set((f.en ?? '').split(',').filter(Boolean))],
    igual: !!k && claveProveedor(f.name) === k,
  }));
  const peso = (e: typeof empresas[number]) => (e.igual ? 0 : 2) + (e.en_produccion.length || e.relacion.some((r) => r === 'proveedor' || r === 'impresor') ? 0 : 1);
  empresas.sort((a, b) => peso(a) - peso(b) || a.nombre.localeCompare(b.nombre, 'es'));
  return { empresas: empresas.slice(0, 12) };
}

// ---------- Lista de proveedores e impresores y combinar repetidos ----------

interface OpcionLista { campo: 'proveedor' | 'impresor'; option_id: string; nombre: string; nombre_origen: string | null; company_id: number | null; empresa: string | null; mail_produccion: string | null; mail: string | null; usos: number; abiertos: number }

// Los proveedores e impresores de los desplegables con su empresa, en cuántos productos están (todos y abiertos) y los
// grupos que parecen repetidos: misma empresa del CRM o mismo nombre sin forma societaria ni signos (claveProveedor).
// Los combinados no salen. La ven quienes tienen Producción (Ventas y Marketing no: api.ts).
// Los usos se cuentan con una subconsulta por campo (no con «proveedor = … OR impresor = …»), así cada una va por su
// índice (migración 0170) en vez de recorrer Producción entera por cada opción: tardaba 13 s (Salud del Hub, 18/12).
export async function listaOpciones(db: D1Database) {
  const ops = (await db.prepare(`SELECT o.campo, o.option_id, o.nombre, o.nombre_origen, o.company_id, r.name AS empresa,
      NULLIF(TRIM(json_extract(r.props, '$.mail_produccion')), '') AS mail_produccion, CASE WHEN r.id IS NULL THEN NULL ELSE ${mailDeEmpresaSql('r')} END AS mail,
      CASE o.campo WHEN 'proveedor' THEN (SELECT COUNT(*) FROM produccion a WHERE a.proveedor = o.option_id AND a.es_pdv = 0)
        ELSE (SELECT COUNT(*) FROM produccion a WHERE a.impresor = o.option_id AND a.es_pdv = 0) END AS usos,
      CASE o.campo WHEN 'proveedor' THEN (SELECT COUNT(*) FROM produccion a WHERE a.proveedor = o.option_id AND a.es_pdv = 0
          AND a.estado NOT IN ('entregados', 'anulado', 'anulada', 'cancelado'))
        ELSE (SELECT COUNT(*) FROM produccion a WHERE a.impresor = o.option_id AND a.es_pdv = 0
          AND a.estado NOT IN ('entregados', 'anulado', 'anulada', 'cancelado')) END AS abiertos
    FROM produccion_opciones o LEFT JOIN records r ON r.id = o.company_id AND r.archived = 0
    WHERE o.combinada_en IS NULL ORDER BY o.campo, o.orden`).all<OpcionLista>()).results;
  const repetidos: Array<{ campo: string; motivo: 'misma_empresa' | 'mismo_nombre'; opciones: string[] }> = [];
  for (const campo of ['proveedor', 'impresor'] as const) {
    const delCampo = ops.filter((o) => o.campo === campo);
    const visto = new Set<string>();
    const grupos = new Map<string, OpcionLista[]>();
    for (const o of delCampo) if (o.company_id) grupos.set(`e${o.company_id}`, [...(grupos.get(`e${o.company_id}`) ?? []), o]);
    for (const [, g] of grupos) if (g.length > 1) { repetidos.push({ campo, motivo: 'misma_empresa', opciones: g.map((o) => o.option_id) }); g.forEach((o) => visto.add(o.option_id)); }
    const porNombre = new Map<string, OpcionLista[]>();
    for (const o of delCampo) {
      if (visto.has(o.option_id)) continue;
      const k = claveProveedor(o.nombre);
      if (k && !NO_EMPRESA.includes(k)) porNombre.set(k, [...(porNombre.get(k) ?? []), o]);
    }
    for (const [, g] of porNombre) if (g.length > 1) repetidos.push({ campo, motivo: 'mismo_nombre', opciones: g.map((o) => o.option_id) });
  }
  return { opciones: ops, repetidos };
}

// Combina proveedores o impresores repetidos en uno (`a`): los productos que tenían los otros (`de`) pasan a `a`, y los
// otros salen de los desplegables pero no se borran (combinada_en, para ver qué se juntó). Sus empresas del CRM no se
// tocan: si son dos empresas distintas, se combinan aparte en Empresas (y sus opciones siguen a la que queda). Solo
// Producción y administradores, con la réplica a ClickUp apagada (con la réplica prendida, la lista es la de ClickUp).
export async function combinarOpciones(db: D1Database, ctx: Ctx, campo: unknown, de: unknown, a: unknown) {
  if (!puedeEditarProduccion(ctx.user)) throw new HttpError(403, 'Los proveedores e impresores los combinan las usuarias con perfil Producción y los administradores.');
  if (campo !== 'proveedor' && campo !== 'impresor') throw new HttpError(400, 'El campo tiene que ser proveedor o impresor.');
  const ids = [...new Set((Array.isArray(de) ? de : [de]).map((x) => String(x ?? '').trim()).filter(Boolean))];
  const destino = String(a ?? '').trim();
  if (!destino) throw new HttpError(400, `Elegí el ${campo} que queda.`);
  if (!ids.length) throw new HttpError(400, `Elegí los ${campo === 'proveedor' ? 'proveedores' : 'impresores'} a combinar en ese.`);
  if (ids.includes(destino)) throw new HttpError(400, `El ${campo} que queda no puede estar entre los que se combinan.`);
  if (ids.length > 20) throw new HttpError(400, 'Hasta 20 por vez.');
  if (await replicaClickup(db)) throw new HttpError(409, `Con la réplica a ClickUp prendida, la lista de ${campo === 'proveedor' ? 'proveedores' : 'impresores'} es la de ClickUp.`);
  const todas = (await db.prepare(`SELECT option_id, nombre, combinada_en FROM produccion_opciones WHERE campo = ? AND option_id IN (SELECT value FROM json_each(?))`)
    .bind(campo, JSON.stringify([...ids, destino])).all<{ option_id: string; nombre: string; combinada_en: string | null }>()).results;
  const dest = todas.find((o) => o.option_id === destino);
  if (!dest || dest.combinada_en) throw new HttpError(404, `No está el ${campo} que queda (o ya se combinó en otro).`);
  const faltan = ids.filter((id) => !todas.some((o) => o.option_id === id && !o.combinada_en));
  if (faltan.length) throw new HttpError(404, `No están (o ya se combinaron): ${faltan.join(', ')}.`);
  const col = campo === 'proveedor' ? 'proveedor' : 'impresor';
  const j = JSON.stringify(ids);
  const movidos = (await db.prepare(`SELECT COUNT(*) AS n FROM produccion WHERE ${col} IN (SELECT value FROM json_each(?))`).bind(j).first<{ n: number }>())?.n ?? 0;
  const ts = now();
  await db.batch([
    // El que puso el Hub por el SKU lo sigue siendo con la opción que queda.
    db.prepare(`UPDATE produccion SET ${campo === 'proveedor' ? 'proveedor_auto = CASE WHEN proveedor_auto = proveedor THEN ?1 ELSE proveedor_auto END, ' : ''}${col} = ?1
      WHERE ${col} IN (SELECT value FROM json_each(?2))`).bind(destino, j),
    db.prepare(`UPDATE produccion_opciones SET combinada_en = ?, combinada_at = ?, combinada_por = ? WHERE campo = ? AND option_id IN (SELECT value FROM json_each(?))`)
      .bind(destino, ts, ctx.user.id, campo, j),
    // Las que ya se habían combinado en alguna de estas pasan directo a la que queda.
    db.prepare(`UPDATE produccion_opciones SET combinada_en = ? WHERE campo = ? AND combinada_en IN (SELECT value FROM json_each(?))`).bind(destino, campo, j),
  ]);
  return {
    queda: { option_id: dest.option_id, nombre: dest.nombre },
    combinadas: todas.filter((o) => ids.includes(o.option_id)).map((o) => ({ option_id: o.option_id, nombre: o.nombre })),
    productos_movidos: movidos, ...(await listaOpciones(db)),
  };
}

// Un solo nombre (pedido de Rodrigo del 17/12/2026: «el nombre en producción debería ser el mismo que la empresa, no
// hagamos que haya doble»): la opción atada a una empresa se llama como la empresa. Corre al atarla, al combinar empresas
// y al cambiarle el nombre a la empresa (records.ts). `opciones`: solo esas (option_id); sin nada, todas.
export async function nombresDeEmpresa(db: D1Database, opciones?: string[]) {
  await db.prepare(`UPDATE produccion_opciones SET nombre = (SELECT r.name FROM records r WHERE r.id = produccion_opciones.company_id)
    WHERE company_id IS NOT NULL ${opciones ? 'AND option_id IN (SELECT value FROM json_each(?1))' : ''}
      AND EXISTS (SELECT 1 FROM records r WHERE r.id = produccion_opciones.company_id AND r.archived = 0
        AND TRIM(COALESCE(r.name, '')) != '' AND r.name != produccion_opciones.nombre)`).bind(...(opciones ? [JSON.stringify(opciones)] : [])).run();
}

// El mail para mandarle el pedido al proveedor o impresor (Rodrigo 17/12/2026: «agreguemos un mail de contacto para que el
// mail automático vaya dirigido a ese proveedor o impresor»): «Mail para Producción» de la empresa y, si no tiene, el
// primer contacto con mail (el principal primero) y después el mail de la empresa. `al`: el alias de la empresa.
//
// Salud del Hub (21/12/2026): con el OR entre las dos direcciones de la asociación, SQLite recorría TODOS los contactos por
// cada proveedor (y leía el mail de cada uno): la lista de Proveedores tardaba 20-30 s y dejaba al Hub entero sin contestar
// mientras tanto (la prueba de humo fallaba en Recorridos, la pantalla siguiente). Ahora arranca por las asociaciones de la
// empresa, de un lado y del otro (índices associations_from y associations_to), y busca cada contacto por su id.
export const mailDeEmpresaSql = (al: string) => `COALESCE(NULLIF(TRIM(json_extract(${al}.props, '$.mail_produccion')), ''),
  (SELECT m.email FROM (
      SELECT json_extract(c.props, '$.email') AS email, x.is_primary AS principal, x.created_at AS desde
        FROM associations x CROSS JOIN records c ON c.id = x.to_id
        WHERE x.from_id = ${al}.id AND x.to_type = 'contact' AND c.archived = 0 AND c.object_type = 'contact'
          AND COALESCE(json_extract(c.props, '$.email'), '') != ''
      UNION ALL
      SELECT json_extract(c.props, '$.email'), x.is_primary, x.created_at
        FROM associations x CROSS JOIN records c ON c.id = x.from_id
        WHERE x.to_id = ${al}.id AND x.from_type = 'contact' AND c.archived = 0 AND c.object_type = 'contact'
          AND COALESCE(json_extract(c.props, '$.email'), '') != '') m
    ORDER BY m.principal DESC, m.desde LIMIT 1),
  NULLIF(TRIM(json_extract(${al}.props, '$.email')), ''))`;

const MAIL_OK = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Cambia el «Mail para Producción» de la empresa de un proveedor o impresor (vacío lo saca). Desde la pantalla
// «Proveedores e impresores» y el conector: Producción y administradores, aunque la empresa no sea suya (en la ficha
// de la empresa vale el permiso de siempre).
export async function guardarMailProduccion(db: D1Database, ctx: Ctx, companyId: unknown, mail: unknown) {
  if (!puedeEditarProduccion(ctx.user)) throw new HttpError(403, 'El mail de los proveedores e impresores lo cambian las usuarias con perfil Producción y los administradores.');
  const id = Number(companyId);
  if (!Number.isFinite(id) || !(await db.prepare('SELECT 1 FROM produccion_opciones WHERE company_id = ? AND combinada_en IS NULL LIMIT 1').bind(id).first())) {
    throw new HttpError(404, 'Esa empresa no es un proveedor ni un impresor de Producción.');
  }
  const m = String(mail ?? '').trim().toLowerCase();
  if (m && !MAIL_OK.test(m)) throw new HttpError(400, `«${m}» no parece un mail.`);
  await updateRecord(db, ctx, 'company', id, { mail_produccion: m || null }, { system: true, strict: false });
  return (await listaOpciones(db)).opciones.filter((o) => o.company_id === id);
}

// ---------- El proveedor por el SKU ----------

// Pedido de Rodrigo del 13/11/2026: si un artículo no tiene PROVEEDOR y su SKU empieza con el prefijo de un
// importador, se le pone ese. `claves`: cómo puede llamarse en el desplegable de ClickUp o su empresa en el CRM, como las
// compara claveProveedor (los mismos nombres que web/src/proveedores.tsx).
export const PROVEEDOR_POR_SKU: Record<string, { nombre: string; claves: string[] }> = {
  ZEC: { nombre: 'Zecat', claves: ['zecat', 'articulospromocionales'] },
  IMP: { nombre: 'Promoproductos', claves: ['promoproductos', 'improm'] },
  CDO: { nombre: 'Stocksur', claves: ['stocksur', 'cdo', 'cdostocksur', 'stocksurcdo'] },
  ZOM: { nombre: 'Irion', claves: ['irion', 'zom', 'irionzom'] },
  NFM: { nombre: 'Nuevas Formas', claves: ['nuevasformas', 'eneformas'] },
  XTR: { nombre: 'X-Trade', claves: ['xtrade', 'xtradeonline'] },
  MYA: { nombre: 'Maya', claves: ['maya'] },
};
export const prefijoSku = (sku: string | null | undefined) => {
  const s = String(sku ?? '').trim().toUpperCase();
  return Object.keys(PROVEEDOR_POR_SKU).find((p) => s.startsWith(p)) ?? null;
};
// La opción del desplegable PROVEEDOR de cada prefijo: la primera con ese nombre o, si no, la primera atada a esa empresa.
// Igual o, si la clave es larga, que empiece así («STOCKSUR SOCIEDAD ANONIMA», «XTRADEONLINE»).
async function opcionesPorPrefijo(db: D1Database) {
  const ops = (await db.prepare(`SELECT o.option_id, o.nombre, r.name AS empresa FROM produccion_opciones o
      LEFT JOIN records r ON r.id = o.company_id AND r.archived = 0 WHERE o.campo = 'proveedor' AND o.combinada_en IS NULL ORDER BY o.orden`)
    .all<{ option_id: string; nombre: string; empresa: string | null }>()).results;
  const out = new Map<string, string>();
  for (const [pre, m] of Object.entries(PROVEEDOR_POR_SKU)) {
    const es = (n: string | null) => {
      const k = n ? claveProveedor(n) : '';
      return !!k && m.claves.some((c) => k === c || (c.length >= 5 && k.startsWith(c)));
    };
    const o = ops.find((x) => es(x.nombre)) ?? ops.find((x) => es(x.empresa));
    if (o) out.set(pre, o.option_id);
  }
  return out;
}

// Los artículos abiertos sin proveedor que el Hub todavía no completó, de los importadores que tienen opción en el
// desplegable. El SKU es el del artículo («Código:») o, si no lo tiene, el del renglón del pedido atado a ese artículo. Una
// sola vez por artículo: `proveedor_auto` guarda la opción que puso el Hub, 'persona' si el proveedor lo eligió o lo vació
// alguien (editarProduccion) o 'error' si ClickUp no lo aceptó. Con los dos primeros no se vuelve a poner; el error de
// ClickUp solo cuenta con la réplica prendida (?4 = 0).
export const SIN_PROVEEDOR_SQL = `SELECT task_id, sku, nombre, npdv, record_id FROM (
      SELECT a.task_id, a.actualizado, a.nombre, COALESCE(a.npdv, p.npdv) AS npdv, a.record_id, COALESCE(a.codigo,
          (SELECT TRIM(li.code) FROM line_items li WHERE li.clickup_task = a.task_id AND TRIM(COALESCE(li.code, '')) != '' LIMIT 1)) AS sku
        FROM produccion a LEFT JOIN produccion p ON p.task_id = a.pdv_task
        WHERE a.es_pdv = 0 AND a.proveedor IS NULL AND (a.proveedor_auto IS NULL OR (?4 = 1 AND a.proveedor_auto = 'error'))
          AND a.estado NOT IN (SELECT value FROM json_each(?1))
          AND COALESCE(p.estado, '') NOT IN (SELECT value FROM json_each(?1))
          AND COALESCE(p.unidad, a.unidad, '') IN (SELECT value FROM json_each(?2)))
      WHERE UPPER(SUBSTR(sku, 1, 3)) IN (SELECT value FROM json_each(?3)) ORDER BY actualizado DESC`;
const sinProveedorDe = async (db: D1Database, cfg: ProduccionConfig, prefijos: string[], tope: string) => (await db.prepare(SIN_PROVEEDOR_SQL + tope)
  .bind(JSON.stringify(CERRADOS), JSON.stringify(cfg.unidades), JSON.stringify(prefijos), cfg.replica_clickup ? 0 : 1)
  .all<{ task_id: string; sku: string; nombre: string; npdv: string | null; record_id: number | null }>()).results;
// Solo los prefijos con opción: si no, los de un importador sin opción llenarían el tope y taparían a los demás.
async function sinProveedor(db: D1Database, cfg: ProduccionConfig) {
  const porPrefijo = await opcionesPorPrefijo(db);
  if (!porPrefijo.size) return [];
  return (await sinProveedorDe(db, cfg, [...porPrefijo.keys()], ' LIMIT 100')).map((c) => ({ task_id: c.task_id, op: porPrefijo.get(prefijoSku(c.sku)!)! }));
}
// Los que siguen sin proveedor teniendo el SKU de un importador conocido, para Salud del Hub (chequeos.ts). Los que alguien
// vació a propósito no cuentan. Tendría que dar cero: si no, falta la opción en el desplegable o la tarea no está corriendo.
export async function quedaronSinProveedor(db: D1Database) {
  const porPrefijo = await opcionesPorPrefijo(db);
  const filas = await sinProveedorDe(db, await produccionConfig(db), Object.keys(PROVEEDOR_POR_SKU), '');
  return { n: filas.length, muestra: filas.slice(0, 10).map((f) => {
    const pre = prefijoSku(f.sku)!, nombre = PROVEEDOR_POR_SKU[pre].nombre;
    return { texto: `PDV ${f.npdv ?? '?'} · ${f.nombre} (${f.sku}) — ${porPrefijo.has(pre) ? `falta poner ${nombre}` : `${nombre} no está en la lista de proveedores`}`,
      ...(f.record_id ? { link: `/orders/${f.record_id}` } : {}) };
  }) };
}

// Sin réplica a ClickUp (desde el 10/12/2026): se escribe solo en el Hub. Corre al armar el PDV (crearPdvsDelHub), al
// sumarse un producto (cambiosFinnegans.ts) y cada 10 minutos (syncClickup), por si el SKU llegó después. No cambia el
// estado ni las fechas, y no avisa a nadie. Las piezas de un kit no tienen SKU: llevan el del artículo del kit.
export async function completarProveedoresHub(db: D1Database) {
  const cfg = await produccionConfig(db);
  if (cfg.replica_clickup) return { completados: 0 };
  const porOpcion = new Map<string, string[]>();
  for (const c of await sinProveedor(db, cfg)) porOpcion.set(c.op, [...(porOpcion.get(c.op) ?? []), c.task_id]);
  if (!porOpcion.size) return { completados: 0 };
  const poner = (col: 'task_id' | 'kit_task') => [...porOpcion].map(([op, ids]) => db.prepare(`UPDATE produccion SET proveedor = ?1, proveedor_auto = ?1, leido_at = ?2
      WHERE ${col} IN (SELECT value FROM json_each(?3)) AND proveedor IS NULL AND (proveedor_auto IS NULL OR proveedor_auto = 'error')`).bind(op, now(), JSON.stringify(ids)));
  const rs = await db.batch(poner('task_id'));
  // Si el SKU llegó después de desglosarlo, también a sus piezas: el original toma los datos de ellas (kits.ts).
  await db.batch(poner('kit_task'));
  return { completados: rs.reduce((n, r) => n + (r.meta.changes ?? 0), 0) };
}

// Con la réplica prendida: en cada sincronización, de a pocos (cada uno es una escritura en ClickUp), así se ve igual en los
// dos lados. `reserva`: consultas que deja libres.
export async function completarProveedores(env: Env, b: Budget, opts: { max?: number; reserva?: number } = {}) {
  const db = env.DB;
  const max = opts.max ?? 5, reserva = opts.reserva ?? 0;
  if (!env.CLICKUP_TOKEN || b.left() <= reserva) return { completados: 0 };
  const cfg = await produccionConfig(db);
  let completados = 0, intentos = 0;
  for (const c of await sinProveedor(db, cfg)) {
    if (intentos >= max || b.left() <= reserva) break;
    intentos++;
    b.take();
    try {
      await escribir(env, 'POST', `/task/${encodeURIComponent(c.task_id)}/field/${CAMPOS.proveedor.id}`, { value: c.op });
    } catch (e) {
      const msg = (e as Error).message;
      console.error('proveedor por SKU', c.task_id, msg);
      // Si ClickUp no lo acepta (la tarea ya no está, la opción tampoco), no se insiste; si fue un corte o el límite de
      // ClickUp, se reintenta en la próxima.
      if (/HTTP 4\d\d/.test(msg) && !/HTTP 429/.test(msg)) await db.prepare("UPDATE produccion SET proveedor_auto = 'error' WHERE task_id = ?").bind(c.task_id).run();
      continue;
    }
    await db.prepare('UPDATE produccion SET proveedor = COALESCE(proveedor, ?1), proveedor_auto = ?1 WHERE task_id = ?2').bind(c.op, c.task_id).run();
    completados++;
  }
  return { completados };
}

// ---------- Configuración: qué unidades se trabajan desde el CRM ----------

// `replica_clickup`: si el Hub le escribe a ClickUp y lee de ClickUp (como hasta diciembre de 2026). Apagada, el Hub es la
// fuente de Producción (produccionhub.ts): los cambios quedan solo acá, los PDV nuevos los arma el Hub con los productos
// del pedido de Finnegans y la sincronización con ClickUp no corre. `hub_desde`: cuándo se apagó (los pedidos creados
// desde entonces arman su PDV en el Hub; los anteriores ya tienen el suyo, el que vino de ClickUp).
export interface ProduccionConfig { unidades: string[]; replica_clickup: boolean; hub_desde: string | null }
export const UNIDADES_PEC = ['FORMAS SHOP', 'CORPORATE', 'NO ESTRÉS', 'MERCADO LIBRE'];
// Lo que se ve en Producción sin elegir unidades (las pestañas «Todos» y «Míos», y el conector): Formas Shop, Corporate y
// NoEstres, las que trabaja Producción en el Hub (pedido de Rodrigo del 10/12/2026). No depende de qué se edita ni de la
// réplica: con la réplica apagada se editan todas, pero Mercado Libre se ve solo si se elige.
export const UNIDADES_POR_DEFECTO = ['FORMAS SHOP', 'CORPORATE', 'NO ESTRÉS'];
export async function produccionConfig(db: D1Database): Promise<ProduccionConfig> {
  const r = await db.prepare("SELECT value FROM settings WHERE key = 'produccion'").first<{ value: string }>();
  try {
    const c = r ? JSON.parse(r.value) : null;
    // Sin réplica, todas las unidades se trabajan en el Hub (en ClickUp ya no se lee nada).
    if (c && Array.isArray(c.unidades)) {
      const replica_clickup = c.replica_clickup !== false;
      return { unidades: replica_clickup ? c.unidades : [...UNIDADES_PEC], replica_clickup, hub_desde: c.hub_desde ?? null };
    }
  } catch { /* rota: la de siempre */ }
  return { unidades: ['FORMAS SHOP'], replica_clickup: true, hub_desde: null };
}
// ¿El Hub sigue escribiéndole a ClickUp (y leyendo de ahí)?
export const replicaClickup = async (db: D1Database) => (await produccionConfig(db)).replica_clickup;
export async function guardarProduccionConfig(db: D1Database, cfg: Partial<ProduccionConfig>) {
  const antes = await produccionConfig(db);
  // Las unidades guardadas (no las de la réplica apagada, que son todas).
  const guardadas = await db.prepare("SELECT json_extract(value, '$.unidades') AS u FROM settings WHERE key = 'produccion'").first<{ u: string | null }>();
  const unidades = cfg.unidades === undefined ? (guardadas ? (lista(guardadas.u) as string[]).filter((u) => UNIDADES_PEC.includes(u)) : ['FORMAS SHOP'])
    : (cfg.unidades ?? []).map((u) => String(u).trim().toUpperCase()).filter((u) => UNIDADES_PEC.includes(u));
  const replica_clickup = typeof cfg.replica_clickup === 'boolean' ? cfg.replica_clickup : antes.replica_clickup;
  // Al apagarla queda la fecha (desde ahí el Hub arma los PDV nuevos); al volver a prenderla se borra.
  const hub_desde = replica_clickup ? null : antes.replica_clickup ? now() : antes.hub_desde ?? now();
  const out: ProduccionConfig = { unidades, replica_clickup, hub_desde };
  await db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('produccion', ?)").bind(JSON.stringify(out)).run();
  return produccionConfig(db);
}
// Producción (el perfil) y los administradores editan; los de «Solo mira», no.
export const puedeEditarProduccion = (u: User) => u.role !== 'viewer' && (u.role === 'admin' || tienePerfil(u, 'produccion'));

// El color de un estado como lo pinta ClickUp: hex, o uno de sus colores con nombre («var(--cu-status-red)», como
// «ingreso de pedido»). Si no se reconoce, el que tenía ese estado en la lista de noviembre de 2026.
const CU_COLORES: Record<string, string> = {
  red: '#d33d44', orange: '#f76808', yellow: '#ffc53d', green: '#008844', teal: '#0f9d9f', blue: '#1090e0', purple: '#7b68ee',
  pink: '#f708b4', gray: '#87909e', grey: '#87909e', black: '#2a2e34',
};
export function colorCu(color: string | null | undefined, status = '') {
  const c = String(color ?? '').trim();
  if (/^#[0-9a-f]{3,8}$/i.test(c)) return c;
  const nombre = c.match(/--cu-(?:status-)?([a-z]+)/i)?.[1]?.toLowerCase();
  return (nombre && CU_COLORES[nombre]) || ESTADOS_PEC.find((e) => e.status === status.toLowerCase())?.color || '#87909e';
}

export async function estadosPec(db: D1Database) {
  const r = await db.prepare("SELECT value FROM settings WHERE key = 'clickup_estados'").first<{ value: string }>();
  try { const e = r ? JSON.parse(r.value).estados : null; if (Array.isArray(e) && e.length) return e as typeof ESTADOS_PEC; } catch { /* los de siempre */ }
  return ESTADOS_PEC;
}
// Una vez por día, los estados de la lista (una consulta).
export async function leerEstados(env: Env, b: Budget) {
  const db = env.DB;
  const r = await db.prepare("SELECT value FROM settings WHERE key = 'clickup_estados'").first<{ value: string }>();
  const at = r ? Number(JSON.parse(r.value).at) || 0 : 0;
  if (Date.now() - at < 86_400_000 || b.left() < 25) return;
  const l = await cu<{ statuses?: Array<{ status: string; color: string; type: string; orderindex?: number }> }>(env, `/list/${LIST}`, {}, b);
  const estados = (l.statuses ?? []).map((s) => ({ status: s.status.toLowerCase(), color: colorCu(s.color, s.status), type: s.type }));
  await db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('clickup_estados', ?)").bind(JSON.stringify({ at: Date.now(), estados: estados.length ? estados : ESTADOS_PEC })).run();
  // La gente del espacio de ClickUp (una consulta): así quien entra a Producción se puede asignar aunque todavía no
  // tenga nada asignado en ClickUp.
  if (b.left() < 25) return;
  try {
    const t = await cu<{ teams?: Array<{ members?: Array<{ user?: NonNullable<CuTask['assignees']>[number] }> }> }>(env, '/team', {}, b);
    const gente = (t.teams ?? []).flatMap((x) => x.members ?? []).map((m) => m.user).filter((u): u is NonNullable<typeof u> => !!u);
    await guardarPersonas(db, [{ assignees: gente } as CuTask]);
  } catch (e) {
    if (e instanceof OutOfBudget) throw e;
    console.error('produccion: gente de ClickUp', (e as Error).message);
  }
}

// ---------- La vista de Producción ----------

export type FilaDb = Fila & { record_id: number | null; proveedor_auto?: string | null;
  talle?: string | null; grupo_talle?: string | null; talles_v?: number };   // talles.ts (migración 0105)
export interface MailMandado { at: string; para: string; confirmado: boolean }
export interface ArticuloVista {
  task_id: string; nombre: string; estado: string; cantidad: number | null; cantidad_controlada: number | null; cliente: string | null;
  proveedor: string | null; impresor: string | null; entrega_real: string | null; ingreso_proveedor: string | null; retiro_proveedor: string | null;
  egreso_impresor: string | null; retiro_impresor: string | null; ingreso_impresor: string | null; vence: string | null; asignados: number[]; etiquetas: string[]; url: string | null;
  foto?: string | null;   // la foto del producto, la misma que en el pedido (fotosDeArticulos en productos.ts), o la propia del subartículo
  de?: string;            // subartículo (pieza de un kit): el task_id del artículo del que cuelga
  // Artículo genérico de Finnegans (genericos.ts): el SKU genérico. Su nombre sale de la descripción del renglón y se puede
  // cambiar en el Hub; `sin_detalle` si sigue con el nombre genérico (el renglón no decía qué producto es).
  generico?: TipoGenerico; sin_detalle?: true;
  logo?: string | null;   // cómo está el logo del producto: ok, textos, no_vectorial, sin_verificar o falta (logos.ts)
  boceto?: Boceto | null;   // falta, para_aprobar, aprobado, no_lleva o sin_dato, aparte del estado (bocetoRegla.ts); null: no hay nada que decir
  sin_logo?: true;         // se entrega liso (sinLogo.ts), en cualquier estado: no lleva logo ni boceto
  boceto_archivo?: true;   // sale de un boceto cargado en el pedido: si está mal, se pasa a «para aprobar»
  boceto_id?: number;      // el último boceto cargado del producto, en cualquier estado: el iconito verde (iconoBoceto de bocetoRegla.ts)
  boceto_por?: { quien: string | null; at: string };   // si lo marcó alguien en Producción: quién y cuándo
  proveedor_sku: string | null;   // el SKU, si el proveedor lo puso el CRM por el SKU y sigue ese (completarProveedores)
  sku?: string | null;             // el SKU del artículo, si puede llevar notas de producto (no los genéricos)
  notas?: ResumenNotas | null;     // las notas vigentes de ese SKU (notasproducto.ts)
  costo_logo?: CostoLogo | null;   // lo que se tomó para el logo en la cotización del STP, por unidad (costoslogo.ts)
  oc?: OcRef[];                    // sus órdenes de compra de Finnegans (ordenescompra.ts)
  talle?: string | null;           // su talle, si es una prenda con talles (talles.ts)
  grupo?: string | null;           // los talles del mismo producto comparten esta clave (vienen juntos, en el orden de los talles)
  varios?: string[];      // en un artículo con piezas: los datos en los que sus piezas no coinciden («Varios»; kits.ts)
  kit?: { task_id: string; nombre: string } | null;   // si es una pieza de un kit desglosado: el artículo del kit (kitsDesglosados)
  piezas?: number;   // si es un kit con piezas: cuántas; su estado sale de ellas (estadoDeKit) y no se cambia a mano
  np?: string | null;   // el NP del proveedor: el del producto o el general del pedido (npproveedor.ts)
  // Se sacó del pedido en Finnegans (cambiosFinnegans.ts): desde cuándo. Producción lo anula con un clic o lo mantiene.
  quitado_fin?: string | null;
  mail_impresor?: MailMandado;   // el último mail que salió a su impresor con este artículo (mailImpresor.ts)
  // Cambió la cantidad en Finnegans con el artículo ya arrancado (cambiosFinnegans.ts): la nueva. Producción la usa o mantiene.
  cantidad_fin?: number | null;
  estado_desde?: string | null;   // desde cuándo está en su estado, si se pidió (fechasDeEstado)
}
// Un producto con talles: el nombre sin el talle y lo que se tomó para el logo del producto entero (con el setup una sola
// vez, aunque el STP lo prorratee en cada talle).
export interface GrupoVista { nombre: string; costo_logo: CostoLogoTalles | null }
export interface PdvVista extends ArticuloVista {
  npdv: string | null; unidad: string | null; vendedor: string | null; record_id: number | null; pedido: string | null; owner_id: number | null;
  entrega_prometida: string | null; etapa: string | null; etapa_auto: boolean; listos: number; total: number; editable: boolean;
  asignados_todos: number[]; articulos: ArticuloVista[];
  // La «Entrega real» del PDV sale de sus artículos (entregaPdv.ts). Con un solo producto se puede cambiar también desde el
  // PDV (va a ese producto); con varios, no: se cambia en cada uno.
  entrega_editable: boolean;
  ocs?: OcRef[];   // todas las órdenes de compra del pedido (también las que no se pudieron atar a un producto)
  ocs_libres?: OcRef[];   // las que no tiene ningún producto: las de la fila del PDV y las que se pueden vincular a mano
  creado: string | null;   // fecha de creación del PDV, AAAA-MM-DD (SELECT_PDV)
  beneficio: boolean;   // lo compró alguien de la casa (Beneficios al personal, docs/BENEFICIOS.md)
  evento: boolean;   // el pedido es un evento (tipo_de_pedido EVENTO, el mismo dato del «★ Evento» del Cronograma)
  // Listo para avanzar (pedido de Rodrigo del 16/12/2026): el comercial pasó el pedido a «Listo para producción» y Producción
  // todavía no movió ningún producto (todos siguen en «pdv» o «ingreso de pedido»). Deja de serlo cuando un producto pasa
  // a otro estado; asignarse el PDV no alcanza. `listo_desde`: cuándo pasó a «Listo para producción» (o, si nació así, su
  // alta), para el «hace 2 días» de la pantalla.
  para_avanzar: boolean; listo_desde: string | null;
  // El total de bultos del PDV (Rodrigo 16/12/2026: «que el PDV diga el total de bultos, sumado de todos los productos»):
  // lo que sale al cliente (sus entregas) y lo que entra (ingresos y retiros), de cronograma_bultos. Sin nada, null.
  bultos?: TotalBultos | null;
  fotos_reales?: FotoRealPdv[];   // las «Foto real» que sacó el depósito a sus productos al salir o al entrar (deposito_foto)
  bocetos_sin_asignar?: BocetosSueltos | null;   // los del pedido que no son de ningún producto: el iconito naranja; sin ninguno, null
  mensajes?: MensajesPdv | null;   // cuántos mensajes tiene el pedido (mensajesDePedidos); sin ninguno, null
  grupos: Record<string, GrupoVista>;   // los productos con talles de sus artículos, por la clave del grupo
  entregado_el?: string | null;   // «Entregado el» del pedido, si se pidió (fechasDeEstado)
  nps?: string[];   // los NP del proveedor de sus artículos, sin repetir (npproveedor.ts)
}

export const lista = (s: string | null | undefined) => { try { const v = JSON.parse(s ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const articulo = (f: FilaDb): ArticuloVista => ({
  task_id: f.task_id, nombre: f.nombre, estado: f.estado, cantidad: f.cantidad, cantidad_controlada: f.cantidad_controlada, cliente: f.cliente,
  proveedor: f.proveedor, impresor: f.impresor, entrega_real: f.entrega_real, ingreso_proveedor: f.ingreso_proveedor, retiro_proveedor: f.retiro_proveedor,
  egreso_impresor: f.egreso_impresor, retiro_impresor: f.retiro_impresor, ingreso_impresor: f.ingreso_impresor, vence: f.vence, asignados: lista(f.asignados).map(Number), etiquetas: lista(f.etiquetas).map(String),
  url: f.url, proveedor_sku: f.proveedor && f.proveedor === f.proveedor_auto ? f.codigo : null, talle: f.talle ?? null, grupo: f.grupo_talle ?? null,
  ...(articuloGenerico(f) ? { generico: tipoDeArticulo(f.codigo, f.nombre), ...(/GENERIC/i.test(f.nombre) ? { sin_detalle: true as const } : {}) } : {}),
  ...(f.quitado_fin ? { quitado_fin: f.quitado_fin } : {}),
  ...(f.cantidad_fin != null ? { cantidad_fin: f.cantidad_fin } : {}),
});

// Cuántos productos tiene y cuántos están listos: un producto con talles es uno solo, listo cuando lo están todos sus talles.
export function contarProductos(arts: Array<{ task_id: string; pdv_task?: string; grupo_talle?: string | null; estado: string }>) {
  const productos = new Map<string, boolean>();
  for (const a of arts) {
    const k = a.grupo_talle ? `${a.pdv_task ?? ''}|${a.grupo_talle}` : a.task_id;
    productos.set(k, (productos.get(k) ?? true) && LISTOS.includes(a.estado));
  }
  return { total: productos.size, listos: [...productos.values()].filter(Boolean).length };
}

// Los artículos en el orden del PDV, con los talles de cada producto juntos (donde va el primero) y en el orden de los
// talles (XS S M L XL…).
//
// Los subartículos (piezas de un kit, kit_task) van siempre justo debajo de su artículo, en el orden en que se crearon.
// Antes se ubicaban con «el orden del kit + 0,5»: los artículos que nacen en el Hub tienen todos orden 0, así que las piezas
// caían después de todos los artículos del PDV y parecían colgar del último (PDV 32074, Rodrigo 17/12/2026).
export function ordenarArticulos<T extends Pick<FilaDb, 'task_id' | 'orden' | 'nombre' | 'grupo_talle' | 'talle' | 'kit_task'> & { creado?: string | null }>(arts: T[]) {
  const ids = new Set(arts.map((a) => a.task_id));
  const esPieza = (a: T) => !!a.kit_task && ids.has(a.kit_task);
  const pos = new Map<string, number>();
  for (const a of arts) if (a.grupo_talle) pos.set(a.grupo_talle, Math.min(pos.get(a.grupo_talle) ?? Infinity, a.orden));
  const p = (a: T): number => (a.grupo_talle ? pos.get(a.grupo_talle)! : a.orden);
  const arriba = arts.filter((a) => !esPieza(a)).sort((a, b) => p(a) - p(b) || (a.grupo_talle ?? '').localeCompare(b.grupo_talle ?? '')
    || compararTalles(talleCanonico(a.talle), talleCanonico(b.talle)) || a.orden - b.orden || a.nombre.localeCompare(b.nombre));
  const piezas = new Map<string, T[]>();
  for (const a of arts) if (esPieza(a)) piezas.set(a.kit_task!, [...(piezas.get(a.kit_task!) ?? []), a]);
  for (const l of piezas.values()) l.sort((a, b) => a.orden - b.orden || (a.creado ?? '').localeCompare(b.creado ?? '')
    || a.nombre.localeCompare(b.nombre, 'es', { numeric: true }) || a.task_id.localeCompare(b.task_id));
  return arriba.flatMap((a) => [a, ...(piezas.get(a.task_id) ?? [])]);
}

// El estado del PDV: el de la combinación de sus artículos (como el estado del pedido). Si la producción todavía no
// arrancó, el que tiene el pedido (lo que puso la vendedora).
export function etapaPdv(pdvEstado: string, estados: string[], etapaPedido: string | null) {
  const auto = CERRADOS.slice(1).includes(pdvEstado) ? STAGE.anulado : generalStage(estados.length ? estados : [pdvEstado]);
  return { etapa: auto ?? etapaPedido ?? null, auto: !!auto };
}

// Listo para avanzar: el pedido está en «Listo para producción» y todos sus productos abiertos siguen sin arrancar.
export function esParaAvanzar(etapaPedido: string | null, estadosVivos: string[]) {
  return etapaPedido === ORDER_READY && estadosVivos.length > 0 && estadosVivos.every((e) => SIN_ARRANCAR.includes(e));
}

type FilaPdv = FilaDb & { pedido: string | null; owner_id: number | null; etapa_pedido: string | null; entrega_prometida: string | null; creado_pdv: string | null; tipo_pedido: string | null; listo_desde: string | null };
function armarPdv(p: FilaPdv, arts: FilaDb[], editables: string[], verCerrados: boolean,
  fotos: Map<string, string>, logos: Map<string, string> = new Map(), servicios: Set<string> = new Set(), notas: NotasArt = { skus: new Map(), resumen: new Map() },
  costos: Map<string, CostoLogo> = new Map(), ocs: Awaited<ReturnType<typeof ocsDePedidos>> = new Map(), orden: string[] = ESTADOS_PEC.map((e) => e.status)): PdvVista {
  // Los artículos que son un servicio (envío, setup, un adicional: servicios.ts) no se producen: no se listan, no cuentan
  // y no pesan en el estado del PDV.
  arts = arts.filter((a) => !servicios.has(a.task_id));
  // El kit con piezas: su estado sale de ellas (estadoDeKit) y no cuenta como un artículo más (cuentan las piezas).
  const piezas = piezasPorKit(arts);
  // El resto de sus datos, también (kits.ts); la entrega real ya está guardada en él.
  const varios = new Map<string, string[]>();
  arts = arts.map((a) => {
    const ps = piezas.get(a.task_id);
    if (!ps) return a;
    const { varios: vs, ...datos } = resumenDePiezas(a, ps);
    varios.set(a.task_id, vs);
    return { ...a, ...datos, estado: estadoDeKit(ps.map((x) => x.estado), orden) ?? a.estado };
  });
  const vivos = arts.filter((a) => !CERRADOS.slice(1).includes(a.estado));
  const { etapa, auto } = etapaPdv(p.estado, arts.map((a) => a.estado), p.etapa_pedido);
  const visibles = verCerrados ? arts : arts.filter((a) => !CERRADOS.includes(a.estado));
  // Lo que Producción no movió se ve con el estado del pedido en ventas (estadoVentas.ts).
  const ver = (e: string) => estadoVisible(e, etapa, p.unidad);
  const todos = new Set<number>(lista(p.asignados).map(Number));
  for (const a of vivos) for (const x of lista(a.asignados)) todos.add(Number(x));
  const { listos, total } = contarProductos(vivos.filter((a) => !piezas.has(a.task_id)));
  const sinTomar = esParaAvanzar(p.etapa_pedido, vivos.map((a) => a.estado));
  // Cada producto con talles: su nombre sin el talle y el costo del logo del producto entero.
  const grupos: Record<string, GrupoVista> = {};
  for (const a of ordenarArticulos(arts)) {
    if (!a.grupo_talle || grupos[a.grupo_talle]) continue;
    const suyos = arts.filter((x) => x.grupo_talle === a.grupo_talle);
    grupos[a.grupo_talle] = { nombre: nombreSinTalle(a.nombre), costo_logo: costoLogoDeGrupo(suyos.map((x) => costos.get(x.task_id)), suyos.map((x) => x.cantidad)) };
  }
  const kits = kitsDesglosados(arts, notas.skus);
  // La pieza de un kit no tiene producto propio en el pedido: va con la OC del kit.
  const suyas = ocs.get(p.record_id ?? -1);
  const ocDe = (a: FilaDb) => { const k = kits.get(a.task_id)?.task_id ?? a.task_id; return ocsDeProducto(suyas, notas.skus.get(k), k); };
  // Las que no tiene ningún producto (también cuentan los entregados que no se ven; los anulados, no): se ven en el PDV y se
  // pueden vincular a mano (ocManual.ts).
  const conProducto = new Set(vivos.flatMap((a) => ocDe(a).map((o) => o.ie)));
  return {
    ...articulo(p), estado: ver(p.estado), npdv: p.npdv, unidad: p.unidad, vendedor: p.vendedor, record_id: p.record_id, pedido: p.pedido, owner_id: p.owner_id,
    entrega_prometida: p.entrega_prometida, creado: p.creado_pdv, evento: String(p.tipo_pedido ?? '').toUpperCase() === 'EVENTO', beneficio: esBeneficio(p.tipo_pedido),
    para_avanzar: sinTomar, listo_desde: sinTomar ? p.listo_desde ?? p.creado_pdv : null, etapa, etapa_auto: auto, editable: editables.includes(p.unidad ?? ''),
    listos, total, asignados_todos: [...todos], grupos, entrega_editable: paraEntregaPdv(arts).productos <= 1,
    articulos: ordenarArticulos(visibles).map((a) => ({ ...articulo(a), estado: ver(a.estado), foto: fotos.get(a.task_id) ?? null,
      // El aviso del logo, solo mientras falta producirlo (ya listo, entregado o anulado no importa).
      logo: LISTOS.includes(a.estado) || CERRADOS.includes(a.estado) ? null : logos.get(a.task_id) ?? null, ...notasDe(notas, a.task_id),
      costo_logo: costos.get(a.task_id) ?? null, ...(piezas.has(a.task_id) ? { piezas: piezas.get(a.task_id)!.length, varios: varios.get(a.task_id) ?? [] } : {}),
      // Subartículo creado desde otro artículo (pieza de un kit): se puede renombrar, borrar y ponerle foto (renombrarPieza…).
      ...(a.kit_task && arts.some((x) => x.task_id === a.kit_task) ? { de: a.kit_task } : {}),
      ...(kits.has(a.task_id) ? { kit: kits.get(a.task_id) } : {}), oc: ocDe(a) })),
    ocs: sinCodigos(suyas), ocs_libres: sinCodigos(suyas?.filter((o) => !conProducto.has(o.ie))),
  };
}

// Kits desglosados (pedido de Rodrigo del 02/12/2026): hay productos que se le compran al importador como kit (un set de
// cuaderno y bolígrafo, por ejemplo), con un solo renglón en el pedido de venta y en la OC, pero que Producción separa en
// una subtarea por pieza en ClickUp para personalizar cada una (PDV 31879: «Set Midnight Negro» → CUADERNOS y BOLÍGRAFOS).
// La subtarea que agregan a mano no trae código de producto. Si el PDV tiene un solo producto con código, las piezas sin
// código son de ese kit: se ven como parte del kit y con su OC. Con más de un producto con código no se sabe de cuál son,
// y quedan como están. Los talles (que tampoco son un producto aparte) no cuentan.
//
// La forma segura es crear la pieza dentro del artículo del kit («Agregar pieza» en Producción, o una subtarea del artículo
// en ClickUp): `kit_task` dice de qué kit es, aunque el PDV tenga varios productos. Lo de un solo producto con código queda
// para las piezas que se crearon directo en el PDV.
export function kitsDesglosados(arts: Array<{ task_id: string; nombre: string; grupo_talle?: string | null; kit_task?: string | null }>, skus: Map<string, string>) {
  const out = new Map<string, { task_id: string; nombre: string }>();
  const porId = new Map(arts.map((a) => [a.task_id, a]));
  for (const a of arts) {
    const kit = a.kit_task ? porId.get(a.kit_task) : undefined;
    if (kit) out.set(a.task_id, { task_id: kit.task_id, nombre: kit.nombre });
  }
  const conCodigo = arts.filter((a) => skus.get(a.task_id));
  if (conCodigo.length !== 1) return out;
  const kit = conCodigo[0];
  for (const a of arts) if (a !== kit && !out.has(a.task_id) && !a.kit_task && !skus.get(a.task_id) && !a.grupo_talle) out.set(a.task_id, { task_id: kit.task_id, nombre: kit.nombre });
  return out;
}

// El estado de un kit con piezas (pedido de Rodrigo del 02/12/2026): no se elige, sale de sus piezas. Con una sola pieza,
// el de esa pieza. Con varias: el de la más atrasada (por el orden de la lista de ClickUp); si alguna ya se entregó y otras
// no, «parcial entregado»; todas entregadas, «entregados»; todas anuladas, anulado. Las anuladas no cuentan.
export function estadoDeKit(estados: string[], orden: string[]): string | null {
  if (!estados.length) return null;
  const vivos = estados.filter((e) => !CERRADOS.slice(1).includes(e));
  if (!vivos.length) return estados[0];
  const abiertos = vivos.filter((e) => e !== 'entregados');
  if (!abiertos.length) return 'entregados';
  if (abiertos.length < vivos.length && orden.includes('parcial entregado')) return 'parcial entregado';
  const pos = (e: string) => orden.indexOf(e);
  return [...abiertos].sort((a, b) => pos(a) - pos(b))[0];
}
// Las piezas de cada kit (las que cuelgan de él en ClickUp: kit_task), por el id del kit.
export function piezasPorKit<T extends { kit_task?: string | null }>(arts: T[]) {
  const out = new Map<string, T[]>();
  for (const a of arts) if (a.kit_task) out.set(a.kit_task, [...(out.get(a.kit_task) ?? []), a]);
  return out;
}
// Deja el estado del kit en ClickUp (y acá) como sale de sus piezas. Si ClickUp no lo acepta, queda para la próxima.
export async function sincronizarKit(env: Env, kitTask: string) {
  const db = env.DB;
  const kit = await db.prepare('SELECT task_id, estado FROM produccion WHERE task_id = ?').bind(kitTask).first<{ task_id: string; estado: string }>();
  if (!kit) return;
  // La entrega real es la de las piezas que faltan: si se entregó o se anuló una, puede ser otra.
  await resumirKit(db, kitTask, ['entrega_real'], true).run();
  const piezas = (await db.prepare('SELECT estado FROM produccion WHERE kit_task = ?').bind(kitTask).all<{ estado: string }>()).results;
  const e = estadoDeKit(piezas.map((p) => p.estado), (await estadosPec(db)).map((x) => x.status));
  if (!e || e === kit.estado) return;
  try {
    await escribir(env, 'PUT', `/task/${encodeURIComponent(kitTask)}`, { status: e });
    await db.prepare('UPDATE produccion SET estado = ?, leido_at = ? WHERE task_id = ?').bind(e, now(), kitTask).run();
  } catch (err) { console.error('produccion: estado del kit', kitTask, (err as Error).message); }
}
// Después de cambiar varias piezas a la vez: cada una dejó el estado del kit como estaban las demás en ese momento.
const sincronizarKits = async (env: Env, filas: Array<{ kit_task: string | null }>) => {
  for (const k of new Set(filas.map((f) => f.kit_task))) if (k) await sincronizarKit(env, k);
};
// Los kits de un PDV, a como salen de sus piezas (después de leerlo de ClickUp, por si cambiaron una pieza allá).
export async function sincronizarKitsDePdv(env: Env, pdvTask: string) {
  const kits = (await env.DB.prepare('SELECT DISTINCT kit_task FROM produccion WHERE pdv_task = ? AND kit_task IS NOT NULL').bind(pdvTask).all<{ kit_task: string }>()).results;
  for (const k of kits) await sincronizarKit(env, k.kit_task);
}

// El SKU de cada artículo y las notas de producto de esos SKU (notasproducto.ts).
interface NotasArt { skus: Map<string, string>; resumen: Map<string, ResumenNotas> }
// El costo del logo de cada artículo, con el SKU que ya se buscó para las notas.
const costosDe = (db: D1Database, arts: Array<FilaDb & { record_id: number | null }>, n: NotasArt) => costosLogoDeArticulos(db, arts, n.skus);
async function notasDeArticulos(db: D1Database, arts: FilaDb[]): Promise<NotasArt> {
  const skus = await skusDeArticulos(db, arts);
  // Con la raíz de cada talle (talles.ts): las notas de una prenda valen para todos sus talles.
  return { skus, resumen: await resumenNotas(db, arts.map((a) => ({ sku: skus.get(a.task_id), raiz: raizTalle(skus.get(a.task_id), a.talle, a.grupo_talle) }))) };
}
function notasDe(n: NotasArt, taskId: string) {
  const sku = n.skus.get(taskId);
  return admiteNotas(sku) ? { sku, notas: n.resumen.get(sku!) ?? null } : { sku: null, notas: null };
}

// La fecha de creación del PDV: la del pedido de venta en Finnegans (fecha_pedido, la misma de Inicio de Producción); si
// todavía no la tiene, el alta de la tarea en ClickUp y, si el pedido no vino de ClickUp (que se dieron de alta todos
// juntos el 2/11/2026), su alta en el CRM.
const CREADO_PDV = `COALESCE(json_extract(r.props, '$.fecha_pedido'), p.creado, CASE WHEN r.source NOT LIKE 'clickup%' THEN substr(r.created_at, 1, 10) END)`;
// «Listo para producción» (ORDER_READY de records.ts), escrito acá porque records.ts importa este archivo y la consulta
// se arma al cargar el módulo.
const LISTO_PRODUCCION = '3725360f-519b-4b18-a593-494d60a29c9f';
const SELECT_PDV = `SELECT p.*, r.name AS pedido, r.owner_id, json_extract(r.props, '$.hs_pipeline_stage') AS etapa_pedido,
    json_extract(r.props, '$.fecha_de_entrega') AS entrega_prometida, json_extract(r.props, '$.tipo_de_pedido') AS tipo_pedido,
    ${CREADO_PDV} AS creado_pdv,
    CASE WHEN json_extract(r.props, '$.hs_pipeline_stage') = '${LISTO_PRODUCCION}' THEN (SELECT MAX(c.changed_at) FROM changes c
      WHERE c.record_id = r.id AND c.prop = 'hs_pipeline_stage' AND c.new_value = '${LISTO_PRODUCCION}') END AS listo_desde
  FROM produccion p LEFT JOIN records r ON r.id = p.record_id AND r.archived = 0`;
const DIA = /^\d{4}-\d{2}-\d{2}$/;

// Desde cuándo está cada artículo en su estado (`estado_desde`) y cuándo se entregó el pedido (`entregado_el`), para el
// tablero de Formas (formas-tablero): los días en «boceto pendiente» y las entregas de la semana. Solo si se pide
// (`fechas_estado=1`): la pantalla no lo usa. Es el último paso a ese estado en produccion_cambios; los que no cambiaron
// de estado desde que hay historial (noviembre de 2026) van con null.
async function fechasDeEstado(db: D1Database, pdvs: FilaPdv[], arts: FilaDb[]) {
  const pedidos = JSON.stringify([...new Set(pdvs.map((p) => p.record_id).filter((x) => x != null))]);
  const [cambios, entregas] = await db.batch([
    db.prepare(`SELECT task_id, despues, MAX(at) AS at FROM produccion_cambios
      WHERE campo = 'estado' AND record_id IN (SELECT value FROM json_each(?)) GROUP BY task_id, despues`).bind(pedidos),
    db.prepare(`SELECT id, substr(json_extract(props, '$.entregado_el'), 1, 10) AS dia FROM records WHERE id IN (SELECT value FROM json_each(?))`).bind(pedidos),
  ]);
  const at = new Map((cambios.results as Array<{ task_id: string; despues: string; at: string }>).map((c) => [`${c.task_id}|${c.despues}`, c.at]));
  const dia = new Map((entregas.results as Array<{ id: number; dia: string | null }>).map((r) => [r.id, r.dia]));
  // Con el estado guardado, no con el que se muestra (el de ventas o el de un kit salen de otro lado).
  const guardado = new Map(arts.map((a) => [a.task_id, a.estado]));
  return (p: PdvVista): PdvVista => ({ ...p, entregado_el: (p.record_id != null && dia.get(p.record_id)) || null,
    articulos: p.articulos.map((a) => ({ ...a, estado_desde: at.get(`${a.task_id}|${guardado.get(a.task_id)}`) ?? null })) });
}

export async function vistaProduccion(db: D1Database, user: User, q: { unidades?: string[]; cerrados?: boolean; creado_desde?: string; creado_hasta?: string; fechas_estado?: boolean }) {
  const unidades = q.unidades?.length ? q.unidades.map((u) => u.toUpperCase()) : UNIDADES_POR_DEFECTO;
  const desde = q.creado_desde && DIA.test(q.creado_desde) ? q.creado_desde : null;
  const hasta = q.creado_hasta && DIA.test(q.creado_hasta) ? q.creado_hasta : null;
  // Los PDV abiertos (con algún artículo que no está entregado ni anulado); con «ver entregados», también los cerrados
  // creados entre `creado_desde` y `creado_hasta` (sin límites, todos), con la misma fecha de creación que se ve en la
  // pantalla (pedido de Rodrigo del 10/12/2026; antes eran los tocados en los últimos 30 días). La pantalla filtra los
  // abiertos por la creación. Si el pedido del CRM se borró, el PDV no se ve (aunque la tarea siga en ClickUp); si se restaura, vuelve.
  // Lo que no depende de los PDV (configuración, estados, personas y opciones) se lee a la par de la lista: antes iba
  // todo en fila, una consulta detrás de otra, y la tabla tardaba la suma (Rodrigo 18/12/2026: «a veces tarda mucho»).
  const fijos = Promise.all([produccionConfig(db), estadosPec(db), referencias(db)]);
  fijos.catch(() => undefined);   // si la lista falla, el error es ese (no un rechazo suelto de estas)
  const pdvs = (await db.prepare(`${SELECT_PDV} WHERE p.es_pdv = 1 AND COALESCE(p.unidad, '') IN (SELECT value FROM json_each(?1))
      AND NOT EXISTS (SELECT 1 FROM records x WHERE x.id = p.record_id AND x.archived = 1)
      AND (EXISTS (SELECT 1 FROM produccion a WHERE a.pdv_task = p.task_id AND a.es_pdv = 0 AND a.estado NOT IN ('entregados', 'anulado'))
        OR (NOT EXISTS (SELECT 1 FROM produccion a WHERE a.pdv_task = p.task_id AND a.es_pdv = 0) AND p.estado NOT IN ('entregados', 'anulado'))
        OR (?2 = 1 AND (?3 IS NULL OR ${CREADO_PDV} >= ?3) AND (?4 IS NULL OR ${CREADO_PDV} <= ?4)))`)
    .bind(JSON.stringify(unidades), q.cerrados ? 1 : 0, desde, hasta).all<FilaPdv>()).results;
  // Los PDV que todavía no tienen los talles calculados (o con reglas viejas): antes de mostrarlos (tallesdb.ts).
  const viejos = pdvs.filter((p) => (p.talles_v ?? 0) < TALLES_VERSION).map((p) => p.task_id);
  if (viejos.length) await recalcularTallesPdvs(db, viejos);
  const arts = pdvs.length ? (await db.prepare('SELECT * FROM produccion WHERE es_pdv = 0 AND pdv_task IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(pdvs.map((p) => p.task_id))).all<FilaDb>()).results : [];
  const dePdv = new Map<string, FilaDb[]>();
  for (const a of arts) { const l = dePdv.get(a.pdv_task) ?? []; l.push(a); dePdv.set(a.pdv_task, l); }
  const pedidoDe = new Map(pdvs.map((p) => [p.task_id, p.record_id]));
  const conPedido = arts.map((a) => ({ ...a, record_id: a.record_id ?? pedidoDe.get(a.pdv_task) ?? null }));
  const tareas = pdvs.map((p) => p.task_id), pedidos = pdvs.map((p) => p.record_id);
  // Todo lo que cuelga de los PDV y sus artículos, a la par (los costos esperan solo a las notas, que traen los SKU).
  const notasP = notasDeArticulos(db, arts);
  await cargarFichasGenericas(db, arts.map((a) => a.codigo));   // el tipo corto de los genéricos (genericos.ts)
  const [fotos, logos, servicios, notas, costos, ocs, nps, totales, fotosReales, charlas, mails, bocetos, [cfg, estados, refs]] = await Promise.all([
    fotosConPropias(db, conPedido), logosDeArticulos(db, conPedido), tareasServicio(db, pedidos), notasP,
    notasP.then((n) => costosDe(db, conPedido, n)), ocsDePedidos(db, pedidos), npsDe(db, conPedido), bultosDePdvs(db, tareas),
    fotosRealesDePdvs(db, tareas), mensajesDePedidos(db, user, pedidos), mailsDe(db, arts), bocetosDe(db, conPedido, user), fijos]);
  // Un PDV al que solo le queda abierto un servicio (o que es todo servicios) no tiene nada para producir: no se ve.
  const conTrabajo = (p: FilaDb) => {
    const suyos = dePdv.get(p.task_id) ?? [];
    if (q.cerrados || !suyos.some((a) => servicios.has(a.task_id))) return true;
    return suyos.some((a) => !servicios.has(a.task_id) && !CERRADOS.includes(a.estado));
  };
  const orden = estados.map((e) => e.status);
  const desdeCuando = q.fechas_estado ? await fechasDeEstado(db, pdvs, arts) : null;
  const out = pdvs.filter(conTrabajo).map((p) => ({ ...conBoceto(conMails(conNp(armarPdv(p, dePdv.get(p.task_id) ?? [], cfg.unidades, !!q.cerrados, fotos, logos, servicios, notas, costos, ocs, orden), nps), mails), bocetos.articulos), bultos: totales.get(p.task_id) ?? null, fotos_reales: fotosReales.get(p.task_id) ?? [],
    bocetos_sin_asignar: (p.record_id && bocetos.sueltos.get(p.record_id)) || null, mensajes: (p.record_id && charlas.get(p.record_id)) || null }))
    .map((p) => (desdeCuando ? desdeCuando(p) : p))
    .sort((a, b) => (a.entrega_real ?? a.entrega_prometida ?? '9999').localeCompare(b.entrega_real ?? b.entrega_prometida ?? '9999') || Number(a.npdv) - Number(b.npdv));
  return { pdvs: out, ...refs, config: cfg, unidades, puede_editar: puedeEditarProduccion(user) };
}

// A quién se le asigna en Producción (pedido de Rodrigo del 17/11/2026): a las usuarias con perfil Producción que
// tienen usuario en ClickUp (Ceci, Sole y quien entre después). Sobre `u`, el usuario del CRM de la persona de ClickUp.
const ES_PRODUCCION_SQL = `u.id IS NOT NULL AND u.active = 1 AND u.role != 'viewer' AND ${conPerfilSql('produccion', 'u')}`;
// El «Asignado» sale de clickup_personas, que se llenaba al leer las tareas de ClickUp (guardarPersonas): sin la réplica, a
// quien entraba a Producción no se le podía asignar nada. Acá se suma, con el Hub como fuente, a cada usuario activo con
// perfil Producción que todavía no está: si ya figuraba sin usuario (mismo mail o mismo nombre), se ata; si no, entra con el
// id de su usuario en negativo, que no choca con los de ClickUp. Al crear o editar un usuario y en la corrida de cada 10
// minutos. No saca a nadie: quien deja el perfil deja de poder elegirse solo (ES_PRODUCCION_SQL).
export async function sumarPersonasProduccion(db: D1Database) {
  if (await replicaClickup(db)) return 0;
  const faltan = (await db.prepare(`SELECT u.id, u.name, u.email FROM users u WHERE u.deleted_at IS NULL AND ${ES_PRODUCCION_SQL}
      AND NOT EXISTS (SELECT 1 FROM clickup_personas cp WHERE cp.user_id = u.id)`).all<{ id: number; name: string; email: string }>()).results;
  if (!faltan.length) return 0;
  const sueltas = (await db.prepare('SELECT clickup_id, nombre, email FROM clickup_personas WHERE user_id IS NULL').all<{ clickup_id: number; nombre: string; email: string | null }>()).results;
  const plano = (x: string | null) => String(x ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  await db.batch(faltan.map((u) => {
    const i = sueltas.findIndex((p) => (p.email ? plano(p.email) === plano(u.email) : plano(p.nombre) === plano(u.name)));
    if (i >= 0) return db.prepare('UPDATE clickup_personas SET user_id = ? WHERE clickup_id = ? AND user_id IS NULL').bind(u.id, sueltas.splice(i, 1)[0].clickup_id);
    const iniciales = u.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
    return db.prepare('INSERT OR IGNORE INTO clickup_personas (clickup_id, nombre, email, iniciales, user_id) VALUES (?, ?, ?, ?, ?)').bind(-u.id, u.name, u.email, iniciales, u.id);
  }));
  return faltan.length;
}

async function personasProduccion(db: D1Database) {
  const { results } = await db.prepare(`SELECT cp.clickup_id FROM clickup_personas cp JOIN users u ON u.id = cp.user_id AND u.deleted_at IS NULL WHERE ${ES_PRODUCCION_SQL}`)
    .all<{ clickup_id: number }>();
  return new Set(results.map((r) => r.clickup_id));
}

// Lo que necesita la pantalla para mostrar las filas: la gente de ClickUp, las opciones de los desplegables (con su
// empresa) y los estados.
export async function referencias(db: D1Database) {
  const [personas, opciones] = await db.batch([
    db.prepare(`SELECT cp.clickup_id, COALESCE(u.name, cp.nombre) AS nombre, cp.user_id, COALESCE(u.photo_url, cp.foto) AS foto, cp.iniciales, cp.color,
        CASE WHEN ${ES_PRODUCCION_SQL} THEN 1 ELSE 0 END AS produccion
      FROM clickup_personas cp LEFT JOIN users u ON u.id = cp.user_id AND u.deleted_at IS NULL ORDER BY nombre`),
    db.prepare(`SELECT o.campo, o.option_id, o.nombre, o.color, o.orden, o.company_id, r.name AS empresa
      FROM produccion_opciones o LEFT JOIN records r ON r.id = o.company_id AND r.archived = 0 WHERE o.combinada_en IS NULL ORDER BY o.campo, o.orden`),
  ]);
  return { personas: personas.results, opciones: opciones.results, estados: estadosVisibles(await estadosPec(db)) };
}

export async function pdvVista(db: D1Database, pdvTask: string) {
  const cfg = await produccionConfig(db);
  const p = await db.prepare(`${SELECT_PDV} WHERE p.task_id = ?`).bind(pdvTask)
    .first<FilaPdv>();
  if (!p) return null;
  if ((p.talles_v ?? 0) < TALLES_VERSION) await recalcularTallesPdvs(db, [pdvTask]);
  const arts = (await db.prepare('SELECT * FROM produccion WHERE es_pdv = 0 AND pdv_task = ?').bind(pdvTask).all<FilaDb>()).results;
  const conPedido = arts.map((a) => ({ ...a, record_id: a.record_id ?? p.record_id }));
  const [fotos, logos, servicios, notas] = await Promise.all([fotosConPropias(db, conPedido), logosDeArticulos(db, conPedido), tareasServicio(db, [p.record_id]),
    notasDeArticulos(db, arts), cargarFichasGenericas(db, arts.map((a) => a.codigo))]);
  return conBoceto(conMails(conNp(armarPdv(p, arts, cfg.unidades, false, fotos, logos, servicios, notas, await costosDe(db, conPedido, notas), await ocsDePedidos(db, [p.record_id]),
    (await estadosPec(db)).map((e) => e.status)), await npsDe(db, conPedido)), await mailsDe(db, arts)), (await bocetosDe(db, conPedido)).articulos);
}

// El boceto de cada artículo (bocetoProduccion.ts), mientras falta producirlo: ya listo, entregado o anulado no importa.
const bocetosDe = (db: D1Database, arts: Array<FilaDb & { record_id: number | null }>, user?: User) =>
  leerBocetos(db, arts, user).catch((e): Awaited<ReturnType<typeof leerBocetos>> => { console.error('produccion: bocetos', (e as Error).message); return { articulos: new Map(), sueltos: new Map() }; });
function conBoceto(p: PdvVista, bocetos: Map<string, BocetoArticulo>): PdvVista {
  return { ...p, articulos: p.articulos.map((a) => {
    const b = LISTOS.includes(a.estado) || CERRADOS.includes(a.estado) ? undefined : bocetos.get(a.task_id);
    const id = bocetos.get(a.task_id)?.archivos[0]?.id;   // el iconito queda aunque ya esté producido
    return { ...a, ...(bocetos.get(a.task_id)?.sin_logo ? { sin_logo: true as const, logo: null } : {}), boceto: b?.boceto ?? null, ...(id ? { boceto_id: id } : {}), ...(b?.archivos.length ? { boceto_archivo: true as const } : {}), ...(b?.por ? { boceto_por: b.por } : {}) };
  }) };
}

// El NP del proveedor de cada artículo (npproveedor.ts); en el PDV, los distintos de sus artículos.
const npsDe = (db: D1Database, arts: Array<FilaDb & { record_id: number | null }>) =>
  npDeArticulos(db, arts).catch((e) => { console.error('produccion: np', (e as Error).message); return new Map<string, string>(); });
// Si ya salió el mail al impresor que tiene ahora: cada artículo con el último que lo incluyó. Con otro impresor, no cuenta.
// Un mail a una casilla de la casa es una prueba: el impresor no lo recibió, así que no cuenta como enviado.
export const esPruebaDeMail = (para: string) => EMPRESA.dominiosInternos.includes(para.split('@')[1] ?? '');
async function mailsDeArticulos(db: D1Database, arts: FilaDb[]) {
  const out = new Map<string, MailMandado>();
  const pdvs = [...new Set(arts.filter((a) => a.impresor).map((a) => a.pdv_task))];
  if (!pdvs.length) return out;
  const { results } = await db.prepare('SELECT impresor, tareas, para, estado, at FROM produccion_mails WHERE pdv_task IN (SELECT value FROM json_each(?)) ORDER BY at')
    .bind(JSON.stringify(pdvs)).all<{ impresor: string; tareas: string; para: string; estado: string; at: string }>();
  const impresor = new Map(arts.map((a) => [a.task_id, a.impresor]));
  for (const m of results) if (!esPruebaDeMail(m.para)) for (const t of JSON.parse(m.tareas) as string[]) if (impresor.get(t) === m.impresor) out.set(t, { at: m.at, para: m.para, confirmado: m.estado === 'enviado' });
  return out;
}
const mailsDe = (db: D1Database, arts: FilaDb[]) => mailsDeArticulos(db, arts).catch((e) => { console.error('produccion: mails', (e as Error).message); return new Map<string, MailMandado>(); });
const conMails = (p: PdvVista, mails: Map<string, MailMandado>): PdvVista => (mails.size ? { ...p, articulos: p.articulos.map((a) => (mails.has(a.task_id) ? { ...a, mail_impresor: mails.get(a.task_id) } : a)) } : p);
function conNp(p: PdvVista, nps: Map<string, string>): PdvVista {
  const articulos = p.articulos.map((a) => ({ ...a, np: nps.get(a.task_id) ?? null }));
  return { ...p, articulos, nps: npsDistintos(articulos.map((a) => a.np)) };
}

// ---------- Editar: se escribe en ClickUp y después en el CRM ----------

// Con la réplica a ClickUp apagada (el Hub es la fuente), no se escribe nada allá: el cambio queda solo en el Hub.
// Lo que nació en el Hub (id «hub-…») no está en ClickUp: tampoco se escribe.
async function escribir(env: Env, method: string, path: string, body?: unknown) {
  if (path.startsWith('/task/hub-') || !(await replicaClickup(env.DB))) return;
  if (!env.CLICKUP_TOKEN) throw new HttpError(503, 'Falta conectar ClickUp (CLICKUP_TOKEN).');
  const res = await fetch(API(env) + path, {
    method, headers: { Authorization: env.CLICKUP_TOKEN, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const det = ((await res.json().catch(() => null)) as { err?: string } | null)?.err;
    throw new HttpError(502, `ClickUp no aceptó el cambio (HTTP ${res.status}${det ? `: ${det}` : ''}). No se cambió nada.`);
  }
}

// `libre`: desde el cronograma (cronograma.ts), que ya controló quién puede y vale para todas las unidades: Logística
// mueve fechas y marca lo hecho también en los PDV que producción sigue trabajando en ClickUp. `sinRefrescar`: quien
// llama relee el PDV una sola vez al final.
// `sinVista` (editar en lote): no relee el PDV para devolverlo; `sinArticulos`: reasignar el PDV no pasa sus artículos a las
// mismas personas (en lote, cada artículo elegido se cambia aparte). `juntos`: los artículos que cambian de fecha en la
// misma tanda (entregaPdv.ts, fijarSinFecha); `cadaUno`: desde el Cronograma, los que no cambian se quedan en su día.
// `boceto` (solo al cambiar el estado): cómo está el boceto, si hace falta decirlo (bocetoProduccion.ts, controlarBoceto);
// `bocetos`: los del PDV ya leídos, para no buscarlos en cada artículo de un lote.
export async function editarProduccion(env: Env, ctx: Ctx, taskId: string, campo: string, valor: unknown, opts: { libre?: boolean; sinRefrescar?: boolean; sinVista?: boolean; sinArticulos?: boolean; juntos?: string[]; cadaUno?: boolean; boceto?: unknown; bocetos?: Map<string, BocetoArticulo> } = {}) {
  const db = env.DB;
  if (!opts.libre && !puedeEditarProduccion(ctx.user)) throw new HttpError(403, 'Producción la editan las usuarias con perfil Producción y los administradores.');
  if (!(EDITABLES as readonly string[]).includes(campo)) throw new HttpError(400, `No se puede editar «${campo}» desde el CRM.`);
  const fila = await db.prepare('SELECT * FROM produccion WHERE task_id = ?').bind(taskId).first<FilaDb>();
  if (!fila) throw new HttpError(404, 'No está esa tarea de producción (puede que la hayan borrado en ClickUp).');
  const pdv = fila.es_pdv ? fila : await db.prepare('SELECT * FROM produccion WHERE task_id = ?').bind(fila.pdv_task).first<FilaDb>();
  const cfg = await produccionConfig(db);
  // Reasignar se puede en todas las unidades (pedido de Rodrigo del 17/11/2026); el resto, solo en las que se editan acá.
  if (!opts.libre && campo !== 'asignados' && !cfg.unidades.includes(pdv?.unidad ?? fila.unidad ?? '')) {
    throw new HttpError(409, `Los PDV de ${pdv?.unidad ?? fila.unidad ?? 'esta unidad'} todavía se trabajan en ClickUp. Desde el CRM se editan: ${cfg.unidades.join(', ') || 'ninguna unidad'}.`);
  }
  const c = campo as Editable;
  // Con el pedido anulado (en Finnegans o por administración), sus artículos no vuelven a arrancar desde Producción.
  if (!opts.libre && c === 'estado' && pdv?.record_id && !['anulado', 'anulada', 'cancelado'].includes(String(valor ?? '').toLowerCase().trim())) {
    const etapa = await db.prepare("SELECT json_extract(props, '$.hs_pipeline_stage') AS e FROM records WHERE id = ?").bind(pdv.record_id).first<{ e: string | null }>();
    if (etapa?.e === ORDER_ANULADO && await anuladoComoPedido(db, pdv.record_id)) {
      throw new HttpError(409, 'Este pedido está anulado: no se le puede cambiar el estado a sus productos. Si no tenía que anularse, un administrador lo desanula desde el pedido.');
    }
  }
  const path = `/task/${encodeURIComponent(taskId)}`;
  let local: Record<string, unknown> = {};
  let control: Awaited<ReturnType<typeof controlarBoceto>> = null, dice: MarcaBoceto | undefined;
  // Un artículo desglosado es el resumen de sus piezas (kits.ts): lo que se le pone va a todas las que faltan entregar.
  const piezas = c !== 'cantidad_controlada' && !fila.es_pdv ? (await db.prepare('SELECT task_id, estado, nombre FROM produccion WHERE kit_task = ? ORDER BY orden, task_id')
    .bind(taskId).all<{ task_id: string; estado: string; nombre: string }>()).results : [];
  if (piezas.length) {
    const van = piezasQueVan(piezas);
    const juntos = [taskId, ...van.map((x) => x.task_id), ...(opts.juntos ?? [])];
    const fallas: Array<{ nombre: string; error: unknown }> = [];
    for (const x of van) {
      try { await editarProduccion(env, ctx, x.task_id, campo, valor, { ...opts, juntos, sinRefrescar: true, sinVista: true }); } catch (error) { fallas.push({ nombre: x.nombre, error }); }
    }
    if (fallas.length === van.length) throw fallas[0].error;
    if (!opts.sinRefrescar && (c === 'estado' || c === 'entrega_real')) await refrescarPdv(env, ctx, fila.pdv_task).catch((e) => console.error('produccion: refrescar', fila.pdv_task, (e as Error).message));
    // Alguna no se pudo (el boceto, por ejemplo): las demás quedaron, y se dice cuál no y por qué.
    if (fallas.length) throw new HttpError(fallas[0].error instanceof HttpError ? fallas[0].error.status : 502, `Las demás piezas cambiaron, pero ${fallas.map((f) => `«${f.nombre}»`).join(', ')} no: ${(fallas[0].error as Error).message}`,
      fallas[0].error instanceof HttpError ? fallas[0].error.extra : undefined);
    return opts.sinVista ? null : pdvVista(db, fila.pdv_task);
  }
  // La entrega real del PDV se calcula de sus artículos: ponérsela al PDV es ponérsela a su único producto (con sus talles).
  if (c === 'entrega_real' && fila.es_pdv) {
    const servicios = await tareasServicio(db, [fila.record_id]);
    const { van, productos } = paraEntregaPdv((await db.prepare('SELECT task_id, estado, grupo_talle, kit_task FROM produccion WHERE es_pdv = 0 AND pdv_task = ?').bind(taskId)
      .all<Pick<FilaDb, 'task_id' | 'estado' | 'grupo_talle' | 'kit_task'>>()).results.filter((a) => !servicios.has(a.task_id)));
    if (productos > 1) throw new HttpError(409, ENTREGA_PDV_CALCULADA);
    if (van.length) {
      const juntos = van.map((a) => a.task_id);
      for (const id of juntos) await editarProduccion(env, ctx, id, campo, valor, { ...opts, juntos, sinRefrescar: true, sinVista: true });
      if (!opts.sinRefrescar) await refrescarPdv(env, ctx, taskId).catch((e) => console.error('produccion: refrescar', taskId, (e as Error).message));
      return opts.sinVista ? null : pdvVista(db, taskId);
    }
  }
  if (c === 'estado') {
    let v = String(valor ?? '').toLowerCase().trim();
    if (ESPERAN_VENTAS.includes(v)) throw new HttpError(400, 'Ese estado no se elige en Producción: es el del pedido y lo cambia ventas.');
    // «Listo para producción» es «pdv»: así Producción vuelve atrás lo que movió. Si ventas todavía no lo pasó, no se elige.
    if (v === VENTAS_LISTO) {
      const etapa = SIN_ARRANCAR.includes(fila.estado) && pdv?.record_id
        ? await db.prepare("SELECT json_extract(props, '$.hs_pipeline_stage') AS e FROM records WHERE id = ?").bind(pdv.record_id).first<{ e: string | null }>() : null;
      if (esperaVentas(etapa?.e)) throw new HttpError(409, `${fila.nombre} todavía espera a ventas: a «Listo para producción» lo pasa ventas, en el pedido.`);
      v = 'pdv';
    }
    const estados = await estadosPec(db);
    if (!estados.some((e) => e.status === v)) throw new HttpError(400, `«${valor}» no es un estado de la lista de producción.`);
    if (!fila.es_pdv) { dice = leerMarca(opts.boceto); control = await controlarBoceto(db, fila, v, dice, opts); }
    await escribir(env, 'PUT', path, { status: v });
    local = { estado: v };
  } else if (c === 'asignados') {
    const nuevos = [...new Set((Array.isArray(valor) ? valor : []).map(Number).filter(Number.isFinite))];
    const conocidos = new Set((await db.prepare('SELECT clickup_id FROM clickup_personas').all<{ clickup_id: number }>()).results.map((p) => p.clickup_id));
    const raro = nuevos.find((n) => !conocidos.has(n));
    if (raro != null) throw new HttpError(400, 'Esa persona no está en la lista del «Asignado» de Producción.');
    const antes = lista(fila.asignados).map(Number);
    // Se suma solo a quien tiene perfil Producción (los que ya estaban se pueden dejar o sacar). Si todavía no hay nadie
    // de Producción con usuario de ClickUp, vale cualquiera de ClickUp, como antes.
    const prod = await personasProduccion(db);
    if (prod.size && nuevos.some((n) => !antes.includes(n) && !prod.has(n))) {
      throw new HttpError(400, 'Los pedidos se asignan a quienes tienen perfil Producción.');
    }
    const add = nuevos.filter((n) => !antes.includes(n));
    const rem = antes.filter((n) => !nuevos.includes(n));
    if (add.length || rem.length) await escribir(env, 'PUT', path, { assignees: { add, rem } });
    local = { asignados: JSON.stringify(nuevos) };
    // Reasignar el PDV pasa también sus artículos abiertos a las mismas personas (sin los servicios, que no se producen).
    // Cada artículo se puede cambiar aparte después.
    if (fila.es_pdv && !opts.sinArticulos) await reasignarArticulos(env, fila, nuevos);
  } else if ((FECHAS as readonly string[]).includes(c)) {
    const v = valor == null ? '' : String(valor).slice(0, 10);
    if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new HttpError(400, 'La fecha tiene que ser AAAA-MM-DD.');
    const campoCu = CAMPOS[c as (typeof FECHAS)[number]].id;
    if (v) await escribir(env, 'POST', `${path}/field/${campoCu}`, { value: msDe(v), value_options: { time: false } });
    else await escribir(env, 'DELETE', `${path}/field/${campoCu}`);
    local = { [c]: v || null };
  } else if (c === 'proveedor' || c === 'impresor') {
    const v = valor == null ? '' : String(valor);
    if (v && !(await db.prepare('SELECT 1 FROM produccion_opciones WHERE campo = ? AND option_id = ? AND combinada_en IS NULL').bind(c, v).first())) {
      throw new HttpError(400, `Esa opción no está en la lista de ${c === 'proveedor' ? 'proveedores' : 'impresores'}.`);
    }
    // Una opción agregada en el Hub no existe en el desplegable de ClickUp: con la réplica prendida no se puede mandar allá.
    if (v.startsWith('hub-') && !path.startsWith('/task/hub-') && (await replicaClickup(db))) {
      throw new HttpError(409, `Ese ${c} se agregó en el Hub y no está en ClickUp: con la réplica prendida, elegí uno del desplegable de ClickUp.`);
    }
    if (v) await escribir(env, 'POST', `${path}/field/${CAMPOS[c].id}`, { value: v });
    else await escribir(env, 'DELETE', `${path}/field/${CAMPOS[c].id}`);
    local = { [c]: v || null };
    // Lo eligió (o lo vació) una persona: el Hub no lo vuelve a completar por el SKU (completarProveedoresHub).
    if (c === 'proveedor') local.proveedor_auto = 'persona';
  } else if (c === 'cantidad_controlada') {
    const v = valor == null || valor === '' ? null : Number(valor);
    if (v != null && !Number.isFinite(v)) throw new HttpError(400, 'La cantidad tiene que ser un número.');
    if (v != null) await escribir(env, 'POST', `${path}/field/${CAMPOS.cantidad_controlada.id}`, { value: v });
    else await escribir(env, 'DELETE', `${path}/field/${CAMPOS.cantidad_controlada.id}`);
    local = { cantidad_controlada: v };
  }
  const cols = Object.keys(local);
  const cambio = db.prepare(`UPDATE produccion SET ${cols.map((k) => `${k} = ?`).join(', ')}, leido_at = ? WHERE task_id = ?`).bind(...cols.map((k) => local[k] ?? null), now(), taskId);
  // Con la fecha del artículo cambia, en la misma tanda, la de su PDV.
  if (c === 'entrega_real' && !fila.es_pdv) {
    await db.batch([fijarSinFecha(db, fila.pdv_task, [taskId, ...(opts.juntos ?? [])], !!opts.cadaUno), cambio,
      ...(fila.kit_task ? [resumirKit(db, fila.kit_task, ['entrega_real'])] : []), calcularEntregaPdv(db, fila.pdv_task)]);
  } else if (fila.kit_task && esCampoKit(c)) {
    // El original sigue a sus piezas. El proveedor lo eligió una persona: tampoco ahí lo completa el SKU.
    await db.batch([cambio, resumirKit(db, fila.kit_task, [c]), ...(c === 'proveedor' ? [db.prepare("UPDATE produccion SET proveedor_auto = 'persona' WHERE task_id = ?").bind(fila.kit_task)] : [])]);
  } else await cambio.run();
  if (c === 'estado' && !fila.es_pdv) await anotarBoceto(db, ctx, taskId, String(local.estado), control, dice);
  // El cambio de estado, en la conversación del pedido, a nombre de quien lo hizo.
  if (c === 'estado' && fila.record_id && local.estado !== fila.estado) {
    // Si lo hizo otro por el usuario (el chofer, desde su app: ctx.actor), queda a nombre de quien lo hizo y con su origen
    // («chofer»: en la conversación se lee «Gabriel (app del chofer)»).
    await db.prepare(`INSERT INTO produccion_cambios (record_id, task_id, articulo, es_pdv, campo, antes, despues, user_id, actor, source) VALUES (?, ?, ?, ?, 'estado', ?, ?, ?, ?, ?)`)
      .bind(fila.record_id, taskId, fila.nombre, fila.es_pdv, fila.estado, local.estado, ctx.actor ? ctx.actor.userId : ctx.user.id, ctx.actor && !ctx.actor.userId ? ctx.actor.name : null,
        ctx.actor?.via ?? 'crm').run();
  }
  // La pieza de un kit cambió de estado: el kit también (estadoDeKit), en ClickUp y acá.
  if (c === 'estado' && fila.kit_task) {
    // Anular una pieza (o volverla atrás) cambia cuáles cuentan para los datos del original.
    if (CERRADOS.slice(1).includes(fila.estado) !== CERRADOS.slice(1).includes(String(local.estado))) await resumirKit(db, fila.kit_task, CAMPOS_KIT, true).run();
    await sincronizarKit(env, fila.kit_task);
  }
  // El estado (o la fecha real de entrega) del PDV cambia el pedido: se relee el PDV y se actualiza ya, sin esperar la
  // sincronización. Si falla, queda para la próxima corrida.
  if (!opts.sinRefrescar && (c === 'estado' || c === 'entrega_real')) {
    await refrescarPdv(env, ctx, fila.pdv_task).catch((e) => console.error('produccion: refrescar', fila.pdv_task, (e as Error).message));
  }
  return opts.sinVista ? null : pdvVista(db, fila.pdv_task);
}

// Lo que se elige en un artículo desglosado va a todas sus piezas: si tienen datos distintos, se pide confirmar (409 con
// `confirmar`) y se dice cuál tiene cada una. La pantalla pregunta antes con su ventana; esto cuida el conector y lo demás.
export async function confirmarPiezas(env: Env, ctx: Ctx, taskId: string, campo: string, valor: unknown) {
  if (!esCampoKit(campo) || !puedeEditarProduccion(ctx.user)) return;
  const piezas = piezasQueVan((await env.DB.prepare(`SELECT nombre, estado, ${campo} AS valor FROM produccion WHERE kit_task = ? ORDER BY orden, task_id`)
    .bind(taskId).all<{ nombre: string; estado: string; valor: string | null }>()).results);
  if (piezas.length < 2) return;
  const nuevo = valor == null ? '' : String(valor);
  const opcion = campo === 'proveedor' || campo === 'impresor';
  let texto = (x: string) => (x ? `${x.slice(8, 10)}/${x.slice(5, 7)}` : '');
  if (opcion) {
    // Dos opciones de la misma empresa son la misma, como en la pantalla.
    const ops = new Map((await env.DB.prepare(`SELECT o.option_id, COALESCE(r.name, o.nombre) AS nombre FROM produccion_opciones o LEFT JOIN records r ON r.id = o.company_id
      WHERE o.campo = ? AND o.option_id IN (SELECT value FROM json_each(?))`).bind(campo, JSON.stringify([nuevo, ...piezas.map((p) => p.valor ?? '')])).all<{ option_id: string; nombre: string }>()).results.map((o) => [o.option_id, o.nombre]));
    texto = (x) => (x ? ops.get(x) ?? x : '');
  }
  const hoy = piezas.map((p) => texto(p.valor ?? ''));
  if (!(opcion ? pisaPiezas(hoy, texto(nuevo)) : pisaPiezas(piezas.map((p) => (p.valor ?? '').slice(0, 10)), nuevo.slice(0, 10)))) return;
  throw new HttpError(409, `Las piezas tienen datos distintos en ${NOMBRE_DATO_KIT[campo]} (${piezas.map((p, i) => `${p.nombre}: ${hoy[i] || 'sin dato'}`).join('; ')}). ${nuevo ? `¿Poner «${texto(nuevo)}» en todas?` : '¿Borrarlo de todas?'}`, { confirmar: 'piezas' });
}

// Un producto con talles (talles.ts) se edita entero, desde su renglón: el mismo cambio en cada talle (cada uno es su
// subtarea en ClickUp, se escriben a la vez). Si ClickUp no acepta alguno, los otros quedan cambiados y se avisa cuántos
// no; la pantalla muestra cómo quedó. Después, cada talle se puede cambiar aparte desde la rama.
export async function editarProduccionGrupo(env: Env, ctx: Ctx, tareas: unknown, campo: string, valor: unknown, boceto?: unknown) {
  const db = env.DB;
  const ids = [...new Set((Array.isArray(tareas) ? tareas : []).map((t) => String(t ?? '').trim()).filter(Boolean))];
  if (!ids.length) throw new HttpError(400, 'Faltan los talles del producto.');
  if (ids.length > 40) throw new HttpError(400, 'Son demasiados artículos juntos.');
  const filas = (await db.prepare('SELECT task_id, pdv_task, es_pdv, kit_task FROM produccion WHERE task_id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids))
    .all<{ task_id: string; pdv_task: string; es_pdv: number; kit_task: string | null }>()).results;
  if (filas.length !== ids.length) throw new HttpError(404, 'Algún talle ya no está en ClickUp: actualizá la pantalla.');
  const pdvTask = filas[0].pdv_task;
  if (filas.some((f) => f.es_pdv || f.pdv_task !== pdvTask)) throw new HttpError(400, 'Los talles tienen que ser artículos del mismo PDV.');
  const bocetos = campo === 'estado' ? await bocetosDePdvs(db, [pdvTask]) : undefined;
  const res = await Promise.allSettled(ids.map((id) => editarProduccion(env, ctx, id, campo, valor, { sinRefrescar: true, juntos: ids, boceto, bocetos })));
  const fallas = res.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
  // Si no se pudo ninguno (sin permiso, otra unidad, un valor que no va), el mismo error que con uno solo.
  if (fallas.length === ids.length) throw fallas[0].reason;
  if (campo === 'estado') await sincronizarKits(env, filas);
  if (campo === 'estado' || campo === 'entrega_real') await refrescarPdv(env, ctx, pdvTask).catch((e) => console.error('produccion: refrescar', pdvTask, (e as Error).message));
  const error = fallas.length
    ? `${fallas.length === 1 ? 'Un talle quedó' : `${fallas.length} talles quedaron`} como estaba${fallas.length === 1 ? '' : 'n'}: ${(fallas[0].reason as Error).message}`
    : null;
  return { pdv: await pdvVista(db, pdvTask), error };
}

// Editar en lote (pedido de Producción del 16/12/2026, como la barra «Selección: N tareas» de ClickUp): el mismo cambio
// en varios artículos, de uno o de varios PDV. Cada uno pasa por editarProduccion, con los mismos permisos, validaciones e
// historial que de a uno; los que no se pueden (otra unidad, un kit cuyo estado sale de sus piezas…) se informan con el
// motivo y el resto queda cambiado.
// `tareas`: artículos y/o PDV. Un PDV, en asignados (y en entrega real si no tiene artículos), se cambia él también; con
// `con_articulos` (por defecto sí; la pantalla manda los artículos que se ven y pone false) suma sus artículos abiertos.
// `modo` (solo asignados): 'reemplazar' (default) deja a esas personas; 'sumar' las agrega y 'sacar' las quita, a cada
// uno sobre los que ya tiene.
export const LOTE_MAX = 300;
const DEL_PDV: readonly string[] = ['asignados', 'entrega_real'];
export async function editarProduccionLote(env: Env, ctx: Ctx, b: { tareas?: unknown; campo?: unknown; valor?: unknown; modo?: unknown; con_articulos?: unknown; boceto?: unknown }) {
  const db = env.DB;
  if (!puedeEditarProduccion(ctx.user)) throw new HttpError(403, 'Producción la editan las usuarias con perfil Producción y los administradores.');
  const campo = String(b.campo ?? '');
  if (!(EDITABLES as readonly string[]).includes(campo) || campo === 'cantidad_controlada') throw new HttpError(400, `No se puede cambiar «${campo}» en lote.`);
  const modo = b.modo == null || b.modo === '' ? 'reemplazar' : String(b.modo);
  if (!['reemplazar', 'sumar', 'sacar'].includes(modo) || (modo !== 'reemplazar' && campo !== 'asignados')) throw new HttpError(400, '`modo` (sumar o sacar) es solo para asignados.');
  const ids = [...new Set((Array.isArray(b.tareas) ? b.tareas : []).map((t) => String(t ?? '').trim()).filter(Boolean))];
  if (!ids.length) throw new HttpError(400, 'Elegí al menos un artículo o un PDV.');
  if (ids.length > LOTE_MAX) throw new HttpError(400, `Son demasiados juntos: hasta ${LOTE_MAX} por vez.`);
  type F = { task_id: string; pdv_task: string; es_pdv: number; nombre: string; estado: string; asignados: string | null; kit_task: string | null };
  const sel = (sql: string, v: string[]) => db.prepare(`SELECT task_id, pdv_task, es_pdv, nombre, estado, asignados, kit_task FROM produccion WHERE ${sql} IN (SELECT value FROM json_each(?))`)
    .bind(JSON.stringify(v)).all<F>().then((r) => r.results);
  const elegidas = await sel('task_id', ids);
  const fallas: Array<{ task_id: string; nombre: string | null; error: string }> = ids.filter((id) => !elegidas.some((f) => f.task_id === id))
    .map((id) => ({ task_id: id, nombre: null, error: 'Ya no está en Producción: actualizá la pantalla.' }));
  const pdvs = elegidas.filter((f) => f.es_pdv);
  let arts = elegidas.filter((f) => !f.es_pdv);
  if (pdvs.length && b.con_articulos !== false) {
    const suyos = (await sel('pdv_task', pdvs.map((p) => p.task_id))).filter((f) => !f.es_pdv && !CERRADOS.includes(f.estado));
    arts = [...arts, ...suyos.filter((f) => !arts.some((a) => a.task_id === f.task_id))];
  }
  // Un artículo desglosado es el resumen de sus piezas (kits.ts): elegirlo es elegir todas las que faltan entregar.
  const elegidos = arts.map((a) => a.task_id);
  const porKit = piezasPorKit(arts.length ? await sel('kit_task', elegidos) : []);
  if (porKit.size) {
    const suyas = [...porKit.values()].flatMap((ps) => piezasQueVan(ps)).filter((f) => !elegidos.includes(f.task_id));
    arts = [...arts.filter((a) => !porKit.has(a.task_id)), ...suyas];
  }
  let objetivo = [...(DEL_PDV.includes(campo) ? pdvs : []), ...arts];
  // La entrega real de un PDV con artículos sale de ellos: si alguno está elegido, el PDV se calcula solo; si no, se avisa.
  if (campo === 'entrega_real' && pdvs.length) {
    const conArts = new Set((await sel('pdv_task', pdvs.map((p) => p.task_id))).filter((f) => !f.es_pdv && !CERRADOS.slice(1).includes(f.estado)).map((f) => f.pdv_task));
    for (const p of pdvs) {
      if (conArts.has(p.task_id) && !arts.some((a) => a.pdv_task === p.task_id)) fallas.push({ task_id: p.task_id, nombre: p.nombre, error: ENTREGA_PDV_CALCULADA });
    }
    objetivo = objetivo.filter((f) => !f.es_pdv || !conArts.has(f.task_id));
  }
  if (!objetivo.length && !fallas.length) throw new HttpError(400, pdvs.length ? 'Esos PDV no tienen artículos abiertos para cambiar.' : 'No hay nada para cambiar.');
  const valorDe = (f: F) => {
    if (campo !== 'asignados' || modo === 'reemplazar') return b.valor ?? null;
    const quien = (Array.isArray(b.valor) ? b.valor : [b.valor]).map(Number).filter(Number.isFinite);
    const antes = lista(f.asignados).map(Number);
    return modo === 'sumar' ? [...new Set([...antes, ...quien])] : antes.filter((n) => !quien.includes(n));
  };
  const juntos = campo === 'entrega_real' ? objetivo.map((f) => f.task_id) : undefined;
  const bocetos = campo === 'estado' ? await bocetosDePdvs(db, [...new Set(objetivo.map((f) => f.pdv_task))]) : undefined;
  // De a pocos a la vez (con la réplica prendida, cada uno escribe en ClickUp).
  let cambiados = 0;
  const errores: unknown[] = [];
  for (let i = 0; i < objetivo.length; i += 6) {
    const tanda = objetivo.slice(i, i + 6);
    const res = await Promise.allSettled(tanda.map((f) => editarProduccion(env, ctx, f.task_id, campo, valorDe(f), { sinRefrescar: true, sinVista: true, sinArticulos: true, juntos, boceto: b.boceto, bocetos })));
    res.forEach((r, j) => {
      if (r.status === 'fulfilled') { cambiados++; return; }
      errores.push(r.reason);
      fallas.push({ task_id: tanda[j].task_id, nombre: tanda[j].nombre, error: (r.reason as Error)?.message ?? String(r.reason) });
    });
  }
  // Si no se pudo ninguno y todos por lo mismo (otra unidad, un valor que no va), el mismo error que con uno solo.
  if (!cambiados && errores.length && errores.length === objetivo.length && fallas.every((f) => f.error === fallas[0].error)) throw errores[0];
  if (campo === 'estado') await sincronizarKits(env, objetivo);
  const tocados = [...new Set(objetivo.map((f) => f.pdv_task))];
  if (cambiados && (campo === 'estado' || campo === 'entrega_real')) {
    for (const t of tocados) await refrescarPdv(env, ctx, t).catch((e) => console.error('produccion: refrescar', t, (e as Error).message));
  }
  const vistas = cambiados ? (await Promise.all(tocados.slice(0, 60).map((t) => pdvVista(db, t)))).filter(Boolean) : [];
  return { cambiados, fallas, pdvs: vistas, cambiadas: objetivo.filter((f) => !fallas.some((x) => x.task_id === f.task_id)).map((f) => f.task_id) };
}

// «Agregar pieza» (kits desglosados, pedido de Rodrigo del 02/12/2026): Producción separa un kit que se compra entero en
// sus piezas para personalizar cada una. La pieza se crea en ClickUp como subtarea del artículo del kit, con el estado, la
// gente, la cantidad y los datos del PDV del kit; así queda atada a ese kit (kit_task) y va con su OC. Desde el 29/12/2026
// hereda también lo ya cargado (fechas, proveedor, impresor) y, la primera vez, se cargan todas las piezas juntas: con una
// sola, el original pasaría a hacer de la otra.
export const PIEZAS_MAX = 20;
export async function agregarPiezas(env: Env, ctx: Ctx, kitTask: string, nombres: unknown) {
  const db = env.DB;
  if (!puedeEditarProduccion(ctx.user)) throw new HttpError(403, 'Producción la editan las usuarias con perfil Producción y los administradores.');
  const ns = (Array.isArray(nombres) ? nombres : [nombres]).map((x) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, 120)).filter(Boolean);
  if (!ns.length) throw new HttpError(400, 'Falta el nombre de la pieza.');
  if (ns.length > PIEZAS_MAX) throw new HttpError(400, `Son demasiadas piezas juntas: hasta ${PIEZAS_MAX}.`);
  if (new Set(ns.map((x) => x.toLowerCase())).size < ns.length) throw new HttpError(400, 'Hay dos piezas con el mismo nombre.');
  const kit = await db.prepare('SELECT * FROM produccion WHERE task_id = ?').bind(kitTask).first<FilaDb>();
  if (!kit) throw new HttpError(404, 'No está ese artículo (puede que lo hayan borrado en ClickUp).');
  if (kit.es_pdv) throw new HttpError(400, 'La pieza se agrega en el artículo del kit, no en el PDV.');
  if (kit.kit_task) throw new HttpError(400, 'Eso ya es una pieza de un kit: agregá la pieza en el artículo del kit.');
  const pdv = await db.prepare('SELECT * FROM produccion WHERE task_id = ?').bind(kit.pdv_task).first<FilaDb>();
  const cfg = await produccionConfig(db);
  if (!cfg.unidades.includes(pdv?.unidad ?? kit.unidad ?? '')) {
    throw new HttpError(409, `Los PDV de ${pdv?.unidad ?? kit.unidad ?? 'esta unidad'} todavía se trabajan en ClickUp. Desde el CRM se editan: ${cfg.unidades.join(', ') || 'ninguna unidad'}.`);
  }
  const antes = (await db.prepare('SELECT COUNT(*) AS n FROM produccion WHERE kit_task = ?').bind(kitTask).first<{ n: number }>())?.n ?? 0;
  if (!antes && ns.length < 2) throw new HttpError(400, 'Un artículo se separa en dos piezas o más: escribilas todas juntas. El original queda como el resumen de ellas.');
  const campos: Array<{ id: string; value: unknown }> = [];
  if (pdv?.npdv) campos.push({ id: CAMPOS.npdv.id, value: `PDV - ${pdv.npdv}` });
  if (kit.cliente ?? pdv?.cliente) campos.push({ id: CAMPOS.cliente.id, value: kit.cliente ?? pdv?.cliente });
  if (kit.vendedor ?? pdv?.vendedor) campos.push({ id: CAMPOS.vendedor.id, value: kit.vendedor ?? pdv?.vendedor });
  if (kit.cantidad != null) campos.push({ id: CAMPOS.cantidad.id, value: kit.cantidad });
  for (const c of FECHAS) if (kit[c]) campos.push({ id: CAMPOS[c].id, value: msDe(kit[c]!) });
  for (const c of ['proveedor', 'impresor'] as const) if (kit[c] && !kit[c]!.startsWith('hub-')) campos.push({ id: CAMPOS[c].id, value: kit[c] });
  const body = (n: string) => ({
    name: n, parent: kitTask, status: kit.estado || undefined, assignees: lista(kit.asignados).map(Number),
    due_date: kit.vence ? msDe(kit.vence) : undefined, due_date_time: false, custom_fields: campos,
    description: `Pieza del kit «${kit.nombre}»${pdv?.npdv ? ` del PDV ${pdv.npdv}` : ''}: se compra con el kit y se personaliza aparte (agregada desde el CRM por ${ctx.user.name}).`,
  });
  const nuevas: CuTask[] = [];
  for (const n of ns) nuevas.push(await crear(env, `/list/${LIST}/task`, body(n)));
  await guardarTareas(db, nuevas.map((t) => ({ ...t, parent: kitTask, top_level_parent: kit.pdv_task })));
  // Todo lo cargado en el original, tal cual, y el orden en que se escribieron.
  const ids = nuevas.map((t) => t.id);
  await db.batch([
    ...ids.map((id, i) => db.prepare(`UPDATE produccion SET (${CAMPOS_KIT.join(', ')}, proveedor_auto) = (SELECT ${CAMPOS_KIT.join(', ')}, proveedor_auto FROM produccion WHERE task_id = ?1), orden = ?3 WHERE task_id = ?2`)
      .bind(kitTask, id, antes + i + 1)),
    ...(antes ? [] : pasarMarcas(db, kitTask, ids)),
    resumirKit(db, kitTask, CAMPOS_KIT, true),
  ]);
  await sincronizarKit(env, kitTask);
  return { pdv: await pdvVista(db, kit.pdv_task) };
}
// ---------- Subartículos (Rodrigo 17/12/2026) ----------
// Lo que Producción crea desde otro artículo («Agregar pieza»: kit_task) es suyo: se puede renombrar, borrar y ponerle
// foto, desde el botón «Editar» debajo del nombre o desde Claude (produccionMcp.ts). Solo Producción y administradores,
// y en las unidades que se editan desde el Hub. Los artículos que vienen del pedido no se tocan así.
async function subarticulo(env: Env, ctx: Ctx, taskId: string, o: { generico?: boolean; cualquiera?: boolean } = {}) {
  if (!puedeEditarProduccion(ctx.user)) throw new HttpError(403, 'Los subartículos los editan las usuarias con perfil Producción y los administradores.');
  const f = await env.DB.prepare('SELECT * FROM produccion WHERE task_id = ?').bind(taskId).first<FilaDb>();
  if (!f) throw new HttpError(404, 'No está ese subartículo (puede que ya lo hayan borrado).');
  if (f.es_pdv || (!f.kit_task && !o.cualquiera && !(o.generico && articuloGenerico(f)))) {
    throw new HttpError(400, o.generico ? 'Así se renombran los subartículos y los artículos genéricos. Los demás artículos del pedido toman el nombre de Finnegans.'
      : 'Así se cambian solo los subartículos creados desde otro artículo. Los artículos del pedido vienen de Finnegans.');
  }
  const pdv = await env.DB.prepare('SELECT unidad FROM produccion WHERE task_id = ?').bind(f.pdv_task).first<{ unidad: string | null }>();
  const cfg = await produccionConfig(env.DB);
  if (!cfg.unidades.includes(pdv?.unidad ?? f.unidad ?? '')) {
    throw new HttpError(409, `Los PDV de ${pdv?.unidad ?? f.unidad ?? 'esta unidad'} todavía se trabajan en ClickUp. Desde el Hub se editan: ${cfg.unidades.join(', ') || 'ninguna unidad'}.`);
  }
  return f;
}

// Un artículo genérico (SKU «_GE_» o todavía con el nombre de la ficha genérica): su nombre se puede cambiar en el Hub
// (Rodrigo 21/12/2026), como en ClickUp, porque la ficha no dice qué producto es. Los subartículos no son genéricos.
export const articuloGenerico = (f: Pick<FilaDb, 'es_pdv' | 'kit_task' | 'codigo' | 'nombre'>) => !f.es_pdv && !f.kit_task && (esGenerico(f.codigo) || /GENERIC/i.test(f.nombre));

// Renombrar: un subartículo, o un artículo genérico del pedido (el nombre de Finnegans no sirve). Mismos permisos.
export async function renombrarPieza(env: Env, ctx: Ctx, taskId: string, nombre: unknown) {
  const f = await subarticulo(env, ctx, taskId, { generico: true });
  const n = String(nombre ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!n) throw new HttpError(400, 'Falta el nombre del subartículo.');
  if (n !== f.nombre) {
    await escribir(env, 'PUT', `/task/${encodeURIComponent(taskId)}`, { name: n });
    await env.DB.prepare('UPDATE produccion SET nombre = ?, leido_at = ? WHERE task_id = ?').bind(n, now(), taskId).run();
  }
  return { pdv: await pdvVista(env.DB, f.pdv_task) };
}

export async function borrarPieza(env: Env, ctx: Ctx, taskId: string) {
  const f = await subarticulo(env, ctx, taskId);
  await escribir(env, 'DELETE', `/task/${encodeURIComponent(taskId)}`);
  const foto = await env.DB.prepare('SELECT r2_key FROM produccion_foto WHERE task_id = ?').bind(taskId).first<{ r2_key: string }>();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM produccion_foto WHERE task_id = ?').bind(taskId),
    env.DB.prepare('DELETE FROM produccion_boceto WHERE task_id = ?').bind(taskId),
    env.DB.prepare('DELETE FROM produccion WHERE task_id = ?').bind(taskId),
  ]);
  if (foto) await borrarArchivosFoto(env, f.pdv_task, [foto.r2_key]);
  const quedan = (await env.DB.prepare('SELECT COUNT(*) AS n FROM produccion WHERE kit_task = ?').bind(f.kit_task).first<{ n: number }>())?.n ?? 0;
  if (quedan) await resumirKit(env.DB, f.kit_task!, CAMPOS_KIT, true).run();
  // Era la última: el original se vuelve a editar, con los datos que ya tenía de ella, su gente y sus marcas del Cronograma.
  else await env.DB.batch([env.DB.prepare('UPDATE produccion SET asignados = ? WHERE task_id = ?').bind(f.asignados, f.kit_task), ...pasarMarcas(env.DB, taskId, [f.kit_task!])]);
  await sincronizarKit(env, f.kit_task!);
  await recalcularEntregaPdv(env, ctx, f.pdv_task);
  return { pdv: await pdvVista(env.DB, f.pdv_task), borrado: f.nombre };
}

const FOTO_MAX = 5 * 1024 * 1024;
const FOTO_TIPOS = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif'];
// La foto que se le pone a un artículo en el Hub (una; otra la reemplaza). Sin archivo, la saca: un artículo del pedido vuelve a
// la de siempre (cotización, ficha o SKU; productos.ts) y un subartículo queda sin foto. Vale solo para ese producto de ese
// pedido, en todas las pantallas. Desde Producción, artículos y subartículos; desde el pedido, fotoDeProducto.
export async function fotoPieza(env: Env, ctx: Ctx, taskId: string, archivo: File | null) {
  const f = await subarticulo(env, ctx, taskId, { cualquiera: true });
  await guardarFoto(env, ctx, f, archivo);
  return { pdv: await pdvVista(env.DB, f.pdv_task) };
}

// Lo mismo desde los productos del pedido, para quien puede cargarle el logo o el boceto (quien ve el pedido y no es de solo
// lectura; la ruta ya lo controló). El artículo tiene que ser de ese pedido.
export async function fotoDeProducto(env: Env, ctx: Ctx, recordId: number, taskId: string, archivo: File | null) {
  const f = await env.DB.prepare(`SELECT a.* FROM produccion a LEFT JOIN produccion p ON p.task_id = a.pdv_task
      WHERE a.task_id = ?1 AND a.es_pdv = 0 AND (a.record_id = ?2 OR p.record_id = ?2
        OR EXISTS (SELECT 1 FROM line_items li WHERE li.record_id = ?2 AND li.clickup_task = ?1))`).bind(taskId, recordId).first<FilaDb>();
  if (!f) throw new HttpError(404, 'Ese producto no está en Producción en este pedido: la foto se cambia cuando el pedido tiene su PDV.');
  const at = await guardarFoto(env, ctx, f, archivo);
  return { foto: at ? urlFotoPropia(taskId, at) : null };
}

async function guardarFoto(env: Env, ctx: Ctx, f: FilaDb, archivo: File | null): Promise<string | null> {
  const db = env.DB;
  if (!env.DOCUMENTOS) throw new HttpError(503, 'Falta el almacenamiento de archivos (R2, binding DOCUMENTOS).');
  const tipo = (archivo?.type || '').toLowerCase();
  if (archivo) {
    if (!FOTO_TIPOS.includes(tipo)) throw new HttpError(400, 'La foto va como imagen (JPG, PNG, WebP, GIF o HEIC).');
    if (archivo.size > FOTO_MAX) throw new HttpError(400, 'La foto pesa más de 5 MB: achicala y probá de nuevo.');
    if (!archivo.size) throw new HttpError(400, 'La foto está vacía.');
  }
  // Una prenda con talles es un solo producto (talles.ts): la foto va a todos sus talles del PDV, con un solo archivo.
  const tareas = f.grupo_talle && !f.kit_task ? (await db.prepare('SELECT task_id FROM produccion WHERE pdv_task = ? AND es_pdv = 0 AND grupo_talle = ?')
    .bind(f.pdv_task, f.grupo_talle).all<{ task_id: string }>()).results.map((x) => x.task_id) : [f.task_id];
  const antes = (await db.prepare('SELECT DISTINCT r2_key FROM produccion_foto WHERE task_id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(tareas))
    .all<{ r2_key: string }>()).results.map((x) => x.r2_key);
  const at = archivo ? now() : null;
  if (archivo) {
    const key = `produccion/fotos/${f.task_id}/${crypto.randomUUID()}`;
    await env.DOCUMENTOS.put(key, await archivo.arrayBuffer(), { httpMetadata: { contentType: tipo } });
    await db.prepare(`INSERT INTO produccion_foto (task_id, r2_key, mime, user_id, at) SELECT value, ?2, ?3, ?4, ?5 FROM json_each(?1) WHERE true
        ON CONFLICT(task_id) DO UPDATE SET r2_key = excluded.r2_key, mime = excluded.mime, user_id = excluded.user_id, at = excluded.at`)
      .bind(JSON.stringify(tareas), key, tipo, ctx.user.id, at).run();
  } else {
    await db.prepare('DELETE FROM produccion_foto WHERE task_id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(tareas)).run();
  }
  await borrarArchivosFoto(env, f.pdv_task, antes);
  return at;
}

// Los archivos que ya no usa ningún artículo del PDV (los talles de una prenda comparten el suyo).
async function borrarArchivosFoto(env: Env, pdvTask: string, keys: string[]) {
  if (!keys.length || !env.DOCUMENTOS) return;
  const enUso = new Set((await env.DB.prepare('SELECT pf.r2_key FROM produccion a JOIN produccion_foto pf ON pf.task_id = a.task_id WHERE a.pdv_task = ?')
    .bind(pdvTask).all<{ r2_key: string }>()).results.map((x) => x.r2_key));
  for (const k of keys) if (!enUso.has(k)) await env.DOCUMENTOS.delete(k).catch(() => undefined);
}

// La foto. Con `v` (la dirección que arma el Hub: cuándo se cargó), solo si es la de ahora: así la abren también Ventas y
// Depósito, que no ven Producción, desde las pantallas que les muestran ese producto.
export async function servirFotoPieza(env: Env, taskId: string, v?: string) {
  const f = await env.DB.prepare('SELECT r2_key, mime, at FROM produccion_foto WHERE task_id = ?').bind(taskId).first<{ r2_key: string; mime: string; at: string }>();
  const obj = f && (v === undefined || v === f.at) && env.DOCUMENTOS ? await env.DOCUMENTOS.get(f.r2_key) : null;
  if (!f || !obj) throw new HttpError(404, 'Ese producto no tiene esa foto.');
  return new Response(obj.body, { headers: { 'content-type': f.mime, 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff' } });
}

// Las fotos de los artículos: la del producto del pedido y, si tiene una cargada en el Hub, esa (también en el Cronograma y en
// los avisos). Acá entran además los subartículos y los que no quedaron atados a un renglón.
export async function fotosConPropias(db: D1Database, arts: Parameters<typeof fotosDeArticulos>[1]) {
  const [fotos, propias] = await Promise.all([fotosDeArticulos(db, arts), arts.length
    ? db.prepare('SELECT task_id, at FROM produccion_foto WHERE task_id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(arts.map((a) => a.task_id)))
      .all<{ task_id: string; at: string }>().then((r) => r.results).catch(() => [])
    : Promise.resolve([])]);
  for (const f of propias) fotos.set(f.task_id, urlFotoPropia(f.task_id, f.at));
  return fotos;
}

async function crear(env: Env, path: string, body: unknown): Promise<CuTask> {
  // Sin réplica a ClickUp, la pieza nace en el Hub, con su id propio y los mismos datos.
  if (!(await replicaClickup(env.DB))) return tareaDelHub(body as TareaNueva);
  if (!env.CLICKUP_TOKEN) throw new HttpError(503, 'Falta conectar ClickUp (CLICKUP_TOKEN).');
  const res = await fetch(API(env) + path, { method: 'POST', headers: { Authorization: env.CLICKUP_TOKEN, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = (await res.json().catch(() => null)) as (CuTask & { err?: string }) | null;
  if (!res.ok || !j?.id) throw new HttpError(502, `ClickUp no creó la pieza (HTTP ${res.status}${j?.err ? `: ${j.err}` : ''}). No se cambió nada.`);
  return j;
}

// Los artículos abiertos del PDV, a las mismas personas que el PDV. Se escriben en ClickUp de a varios a la vez; los que
// ClickUp acepta quedan cambiados y, si alguno no, se avisa cuántos quedaron como estaban.
async function reasignarArticulos(env: Env, pdv: FilaDb, nuevos: number[]) {
  const db = env.DB;
  const arts = (await db.prepare('SELECT task_id, estado, asignados FROM produccion WHERE es_pdv = 0 AND pdv_task = ?').bind(pdv.task_id)
    .all<{ task_id: string; estado: string; asignados: string }>()).results;
  const servicios = await tareasServicio(db, [pdv.record_id]);
  const cambiar = arts.filter((a) => !CERRADOS.includes(a.estado) && !servicios.has(a.task_id)).map((a) => {
    const antes = lista(a.asignados).map(Number);
    return { task_id: a.task_id, add: nuevos.filter((n) => !antes.includes(n)), rem: antes.filter((n) => !nuevos.includes(n)) };
  }).filter((a) => a.add.length || a.rem.length);
  const res = await Promise.allSettled(cambiar.map((a) => escribir(env, 'PUT', `/task/${encodeURIComponent(a.task_id)}`, { assignees: { add: a.add, rem: a.rem } })));
  const ok = cambiar.filter((_, i) => res[i].status === 'fulfilled');
  if (ok.length) {
    await db.batch(ok.map((a) => db.prepare('UPDATE produccion SET asignados = ?, leido_at = ? WHERE task_id = ?').bind(JSON.stringify(nuevos), now(), a.task_id)));
  }
  const fallaron = cambiar.length - ok.length;
  if (fallaron) {
    // El PDV ya quedó reasignado: se guarda antes de avisar.
    await db.prepare('UPDATE produccion SET asignados = ?, leido_at = ? WHERE task_id = ?').bind(JSON.stringify(nuevos), now(), pdv.task_id).run();
    throw new HttpError(502, `El PDV quedó reasignado, pero ClickUp no aceptó el cambio en ${fallaron === 1 ? '1 artículo' : `${fallaron} artículos`}. Probá de nuevo o cambialos uno por uno.`);
  }
}

// Cambió algo que no es una fecha (se entregó, se anuló o se borró un artículo): la entrega real del PDV puede ser otra. La
// «Fecha real de entrega» del pedido la sigue, en su historial y sin aviso: nadie movió la entrega.
async function recalcularEntregaPdv(env: Env, ctx: Ctx, pdvTask: string) {
  const r = await calcularEntregaPdv(env.DB, pdvTask, true).run();
  if (!r.meta.changes) return;
  const pdv = await env.DB.prepare('SELECT record_id FROM produccion WHERE task_id = ?').bind(pdvTask).first<{ record_id: number | null }>();
  await actualizarEntregaReal(env, ctx, [pdv?.record_id], 'en Producción', { avisar: false });
}

export async function refrescarPdv(env: Env, ctx: Ctx, pdvTask: string) {
  await recalcularEntregaPdv(env, ctx, pdvTask);
  // El Hub es la fuente: la etapa del pedido sale de lo que ya está acá, sin leer ClickUp (produccionhub.ts).
  if (!(await replicaClickup(env.DB))) { await etapaDesdeProduccion(env, ctx, pdvTask); return; }
  const b = Budget.of(env);
  const t = await cu<CuTask>(env, `/task/${encodeURIComponent(pdvTask)}`, { include_subtasks: 'true' }, b);
  await guardarTareas(env.DB, [t, ...(await articulosDePdv(env, t, b))]);
  await sincronizarKitsDePdv(env, t.id);
  await upsertPdv(env, { ...ctx, source: 'clickup', sourceDetail: 'Producción (CRM)' }, t, null, b, ctx.actor ?? { name: ctx.user.name, userId: ctx.user.id });
}

// Cambió qué renglones del pedido son un servicio (servicios.ts), y los servicios no pesan en su estado: se vuelve a calcular
// con lo que hay en Producción. Con la réplica prendida, se anota para que la sincronización relea el PDV.
export async function recalcularPorServicios(env: Env, ctx: Ctx, recordId: number, tareaClickup?: string | null) {
  if (await replicaClickup(env.DB)) { await pedirRelectura(env.DB, tareaClickup); return; }
  const { results } = await env.DB.prepare('SELECT task_id FROM produccion WHERE es_pdv = 1 AND record_id = ?').bind(recordId).all<{ task_id: string }>();
  for (const p of results) await refrescarPdv(env, ctx, p.task_id);
}

// ---------- En otras pantallas ----------

// Lo que está en producción con un proveedor o impresor (la ficha de su empresa).
export async function produccionDeEmpresa(db: D1Database, companyId: number) {
  // Con el talle y la clave del producto (talles.ts): la ficha muestra una prenda en varios talles en un renglón.
  const { results } = await db.prepare(`SELECT a.task_id, a.nombre, a.estado, a.cantidad, a.proveedor, a.impresor, a.ingreso_proveedor, a.retiro_proveedor,
      a.talle, CASE WHEN a.grupo_talle IS NOT NULL THEN a.pdv_task || '|' || a.grupo_talle END AS grupo,
      a.egreso_impresor, a.retiro_impresor, a.ingreso_impresor, a.url, p.npdv, COALESCE(a.cliente, p.cliente) AS cliente, p.record_id, p.entrega_real, p.unidad AS pdv_unidad,
      (SELECT json_extract(r.props, '$.hs_pipeline_stage') FROM records r WHERE r.id = p.record_id) AS pdv_etapa,
      CASE WHEN op.company_id = ?1 THEN 'proveedor' ELSE 'impresor' END AS rol
    FROM produccion a JOIN produccion p ON p.task_id = a.pdv_task
      LEFT JOIN produccion_opciones op ON op.campo = 'proveedor' AND op.option_id = a.proveedor
      LEFT JOIN produccion_opciones oi ON oi.campo = 'impresor' AND oi.option_id = a.impresor
    WHERE a.es_pdv = 0 AND a.estado NOT IN ('entregados', 'anulado') AND (op.company_id = ?1 OR oi.company_id = ?1) AND ${SIN_DESGLOSAR_SQL('a')}
    ORDER BY COALESCE(p.entrega_real, '9999'), p.npdv LIMIT 200`).bind(companyId).all<{ nombre: string; estado: string; grupo: string | null; pdv_unidad: string | null; pdv_etapa: string | null }>();
  return { articulos: results.map(({ pdv_unidad, pdv_etapa, ...a }) => ({ ...a, estado: estadoVisible(a.estado, pdv_etapa, pdv_unidad), producto: a.grupo ? nombreSinTalle(a.nombre) : null })),
    estados: estadosVisibles(await estadosPec(db)) };
}

// Quién tiene asignado cada artículo del pedido y el PDV entero (los productos del pedido, en su ficha).
export interface Persona { id: number; nombre: string; user_id: number | null; foto: string | null }
export async function produccionDePedido(db: D1Database, recordId: number) {
  // Sin los artículos que son un servicio (servicios.ts): no cuentan en «2/3 listos».
  const { results } = await db.prepare(`SELECT p.task_id, p.pdv_task, p.es_pdv, p.estado, p.asignados, p.grupo_talle FROM produccion p WHERE p.record_id = ?1
      AND p.task_id NOT IN ${TAREAS_SERVICIO_SQL('?1')}`).bind(recordId)
    .all<{ task_id: string; pdv_task: string; es_pdv: number; estado: string; asignados: string; grupo_talle: string | null }>();
  if (!results.length) return null;
  const ids = [...new Set(results.flatMap((r) => lista(r.asignados).map(Number)))];
  const personas = ids.length ? (await db.prepare(`SELECT cp.clickup_id AS id, COALESCE(u.name, cp.nombre) AS nombre, cp.user_id, COALESCE(u.photo_url, cp.foto) AS foto
      FROM clickup_personas cp LEFT JOIN users u ON u.id = cp.user_id WHERE cp.clickup_id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids)).all<Persona>()).results : [];
  const de = (s: string) => lista(s).map((x) => personas.find((p) => p.id === Number(x))).filter((p): p is Persona => !!p);
  const pdv = results.find((r) => r.es_pdv);
  // Un kit con piezas no cuenta como un artículo más: cuentan sus piezas.
  const kits = new Set((await db.prepare('SELECT DISTINCT kit_task FROM produccion WHERE record_id = ? AND kit_task IS NOT NULL').bind(recordId).all<{ kit_task: string }>()).results.map((r) => r.kit_task));
  const arts = results.filter((r) => !r.es_pdv && !kits.has(r.task_id));
  const vivos = arts.filter((a) => !CERRADOS.slice(1).includes(a.estado));
  const todos = new Map<number, Persona>();
  for (const r of [...(pdv ? [pdv] : []), ...vivos.filter((a) => !CERRADOS.includes(a.estado))]) for (const p of de(r.asignados)) todos.set(p.id, p);
  // Un producto con talles cuenta una vez (talles.ts).
  return {
    asignados: [...todos.values()], ...contarProductos(vivos),
    porTarea: new Map(arts.map((a) => [a.task_id, de(a.asignados)])),
  };
}

// Un producto de Producción: el artículo o, si es un talle de una prenda, la prenda entera (talles.ts). Listo, si están
// listos todos sus talles.
export const PRODUCTO_SQL = (a: string) => `COALESCE(${a}.pdv_task || '|' || ${a}.grupo_talle, ${a}.task_id)`;
// Para la tarjeta del tablero de pedidos (productos.ts, adjuntosSql): quién lo tiene asignado en producción (el PDV y
// sus artículos abiertos) y cuántos artículos están listos. Los artículos que son un servicio no cuentan.
// Un kit con piezas no se cuenta (cuentan sus piezas).
const NO_KIT = (a: string) => `NOT EXISTS (SELECT 1 FROM produccion pk WHERE pk.kit_task = ${a}.task_id)`;
export const PRODUCCION_TARJETA_SQL = `,
      (SELECT json_group_array(json_object('id', cp.clickup_id, 'nombre', COALESCE(u.name, cp.nombre), 'user_id', cp.user_id, 'foto', COALESCE(u.photo_url, cp.foto)))
        FROM clickup_personas cp LEFT JOIN users u ON u.id = cp.user_id
        WHERE cp.clickup_id IN (SELECT j.value FROM produccion pr, json_each(pr.asignados) j
          WHERE pr.record_id = r.id AND (pr.es_pdv = 1 OR pr.estado NOT IN ('entregados', 'anulado')) AND pr.task_id NOT IN ${TAREAS_SERVICIO_SQL('r.id')})) AS prod_asignados,
      (SELECT COUNT(DISTINCT ${PRODUCTO_SQL('pr')}) FROM produccion pr WHERE pr.record_id = r.id AND pr.es_pdv = 0 AND pr.estado NOT IN ('anulado', 'anulada', 'cancelado')
        AND pr.task_id NOT IN ${TAREAS_SERVICIO_SQL('r.id')} AND ${NO_KIT('pr')}) AS prod_total,
      (SELECT COUNT(DISTINCT ${PRODUCTO_SQL('pr')}) FROM produccion pr WHERE pr.record_id = r.id AND pr.es_pdv = 0 AND pr.estado NOT IN ('anulado', 'anulada', 'cancelado')
        AND pr.task_id NOT IN ${TAREAS_SERVICIO_SQL('r.id')} AND ${NO_KIT('pr')})
      - (SELECT COUNT(DISTINCT ${PRODUCTO_SQL('pr')}) FROM produccion pr WHERE pr.record_id = r.id AND pr.es_pdv = 0 AND pr.estado NOT IN ('anulado', 'anulada', 'cancelado')
        AND pr.estado NOT IN ('listo para entergar', 'listo para entregar', 'entregados') AND pr.task_id NOT IN ${TAREAS_SERVICIO_SQL('r.id')} AND ${NO_KIT('pr')}) AS prod_listos`;

// ---------- Cuántos mensajes tiene cada pedido (Rodrigo 17/12/2026: «el iconito con la cantidad, como ClickUp») ----------
// Para ver de un vistazo los PDV con más discusión. Cuenta los mensajes que escribió la gente en el pedido, sin los borrados:
// los de su conversación (la pestaña «Todos») y, solo para el equipo interno (Producción, Logística, Depósito y admin), los
// del chat «🔒 Interno». A quien no es del equipo no se le cuentan los internos (ni se le dice que hay), y la conversación
// solo se cuenta en los pedidos que puede ver (visibleSql), como al abrirlos. Los cambios de estado y los avisos
// automáticos no son mensajes: no suman.
export interface MensajesPdv { total: number; conversacion: number; interno: number; ultimo: string }
export async function mensajesDePedidos(db: D1Database, user: User, ids: Array<number | null>): Promise<Map<number, MensajesPdv>> {
  const out = new Map<number, MensajesPdv>();
  const lista = [...new Set(ids.filter((n): n is number => Number.isInteger(n) && (n as number) > 0))];
  if (!lista.length) return out;
  const eq = equipoInterno(user);
  const { results } = await db.prepare(`SELECT m.record_id, SUM(CASE WHEN COALESCE(m.interno, 0) = 0 THEN 1 ELSE 0 END) AS conversacion,
      SUM(CASE WHEN m.interno = 1 THEN 1 ELSE 0 END) AS interno, MAX(m.created_at) AS ultimo
    FROM mensajes m JOIN records r ON r.id = m.record_id AND r.archived = 0
    WHERE m.record_id IN (SELECT value FROM json_each(?1)) AND m.borrado_at IS NULL ${eq ? '' : 'AND COALESCE(m.interno, 0) = 0'} AND ${visibleSql('r', user)}
    GROUP BY m.record_id`).bind(JSON.stringify(lista)).all<{ record_id: number; conversacion: number; interno: number; ultimo: string }>();
  for (const r of results) {
    const total = (r.conversacion ?? 0) + (r.interno ?? 0);
    if (total) out.set(r.record_id, { total, conversacion: r.conversacion ?? 0, interno: r.interno ?? 0, ultimo: r.ultimo });
  }
  return out;
}

// ---------- Las «Foto real» del depósito de cada PDV (Rodrigo 16/12/2026) ----------
// Una por producto al salir y al entrar (deposito_foto, en el movimiento «tarea:tipo»). La imagen se ve por /deposito/adjuntos.
export interface FotoRealPdv { adjunto_id: number; producto: string; sentido: 'sale' | 'entra'; at: string }
export async function fotosRealesDePdvs(db: D1Database, pdvTasks: string[]): Promise<Map<string, FotoRealPdv[]>> {
  const out = new Map<string, FotoRealPdv[]>();
  if (!pdvTasks.length) return out;
  const { results } = await db.prepare(`SELECT p.pdv_task, p.nombre, f.mov_id, f.adjunto_id, f.at FROM deposito_foto f
      JOIN produccion p ON p.task_id = substr(f.mov_id, 1, instr(f.mov_id, ':') - 1)
      WHERE p.pdv_task IN (SELECT value FROM json_each(?)) ORDER BY f.at`).bind(JSON.stringify(pdvTasks))
    .all<{ pdv_task: string; nombre: string; mov_id: string; adjunto_id: number; at: string }>();
  for (const r of results) {
    const tipo = r.mov_id.split(':')[1]?.split('@')[0] ?? '';
    const l = out.get(r.pdv_task) ?? [];
    l.push({ adjunto_id: r.adjunto_id, producto: r.nombre, sentido: tipo === 'entrega' || tipo === 'egreso' ? 'sale' : 'entra', at: r.at });
    out.set(r.pdv_task, l);
  }
  return out;
}

// ---------- El total de bultos de cada PDV ----------
// Los bultos se anotan por tarjeta del Cronograma (cronograma_bultos, en el primer movimiento de la tarjeta: «tarea:tipo»).
// Por PDV se suman: lo que sale (entregas al cliente) y lo que entra (ingresos y retiros, de proveedores e impresores).
// Lo que va al impresor (egreso) no cuenta: vuelve después.
export interface TotalBultos { sale: { c40: number; c60: number; otros: number } | null; entra: { c40: number; c60: number; otros: number } | null }
export async function bultosDePdvs(db: D1Database, pdvTasks: string[]): Promise<Map<string, TotalBultos>> {
  const out = new Map<string, TotalBultos>();
  if (!pdvTasks.length) return out;
  const { results } = await db.prepare(`SELECT p.pdv_task, b.clave, b.c40, b.c60, b.otros FROM cronograma_bultos b
      JOIN produccion p ON p.task_id = substr(b.clave, 1, instr(b.clave, ':') - 1)
      WHERE b.clave NOT LIKE 'enc:%' AND p.pdv_task IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(pdvTasks))
    .all<{ pdv_task: string; clave: string; c40: number; c60: number; otros: number }>();
  for (const r of results) {
    const tipo = r.clave.split(':')[1]?.split('@')[0] ?? '';
    const lado = tipo === 'entrega' ? 'sale' : tipo === 'egreso' ? null : 'entra';
    if (!lado) continue;
    const t = out.get(r.pdv_task) ?? { sale: null, entra: null };
    const a = t[lado] ?? { c40: 0, c60: 0, otros: 0 };
    t[lado] = { c40: a.c40 + r.c40, c60: a.c60 + r.c60, otros: a.otros + r.otros };
    out.set(r.pdv_task, t);
  }
  return out;
}
