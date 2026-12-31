import type { Ctx, User } from './env';
import { teamsOf, visiblePipelineIds } from './pipelines';
import { nombresDe } from './empresasListado';
import { Meta } from './meta';
import { searchRecords, sinTildes } from './records';
import { claveNombre } from './talles';
import type { ProductoCot } from './cotizacionesCalc';

// Para una cotización de formas.shop que no quedó en ningún negocio (cotizaciones.ts): con qué se crearía el negocio (nombre,
// pipeline de la comercial, empresa si es una sola) y qué hay ya cargado que podría ser lo mismo. Solo sugiere: elige una persona.

export interface Sugerencias {
  nombre: string; pipeline: string | null;
  empresa: { id: number; nombre: string; dominio: string | null } | null;            // la única que se llama igual y se puede asociar
  empresas: Array<{ id: number; nombre: string; igual: boolean; asignada_a: string; asociable: boolean }>;
  negocios: Array<{ id: number; nombre: string; etapa: string; por: 'empresa' | 'cliente' | 'productos' }>;   // abiertos, de la misma comercial
}

const SOCIEDAD = /[\s,.]+(s\.?\s?r\.?\s?l|s\.?\s?a\.?\s?s|s\.?\s?a\.?\s?i\.?\s?c|s\.?\s?a|s\.?\s?h|ltda)\.?$/i;
const sinSociedad = (s: string) => s.trim().replace(SOCIEDAD, '').trim();
const mismo = (s: string | null | undefined) => claveNombre(sinSociedad(s ?? ''));
const claves = (ps: ProductoCot[]) => new Set(ps.map((p) => p.sku?.trim().toUpperCase() || claveNombre(p.nombre)));

// Dos cotizaciones que parecen la misma venta: casi todos los productos iguales. Un solo producto en común no dice nada.
export function mismosProductos(a: ProductoCot[], b: ProductoCot[]) {
  const ka = claves(a), kb = claves(b), juntos = [...ka].filter((k) => kb.has(k)).length;
  return juntos >= 2 && juntos / Math.max(ka.size, kb.size) >= 0.6;
}

export function nombreSugerido(cliente: string | null, ps: ProductoCot[]) {
  const mas = ps.length - 1;
  return [cliente?.trim(), ps[0] && `${ps[0].nombre}${mas > 0 ? ` y ${mas} más` : ''}`].filter(Boolean).join(' - ');
}

async function pipelineDe(meta: Meta, u: User) {
  const ven = await visiblePipelineIds(meta, u);
  const todos = (await meta.pipelines()).filter((p) => !ven || ven.includes(p.id));
  for (const t of teamsOf(u)) { const p = todos.find((x) => Number(x.team_id) === t); if (p) return p.id; }
  return todos[0]?.id ?? null;
}

export async function sugerencias(db: D1Database, ctx: Ctx, cot: { id: number; owner_id: number | null; cliente: string | null; productos: string }): Promise<Sugerencias> {
  const ps = JSON.parse(cot.productos) as ProductoCot[], cliente = mismo(cot.cliente), meta = new Meta(db);
  const duenia = cot.owner_id == null ? null : await db.prepare('SELECT * FROM users WHERE id = ?').bind(cot.owner_id).first<User>();
  const conNombre = cliente.length >= 3;

  // Empresas: las ajenas salen solo con el nombre y de quién son, como en el listado de Empresas.
  const halladas = conNombre ? (await searchRecords(db, ctx, 'company', { q: sinSociedad(cot.cliente!), listado: true, limit: 20, sort: 'name', dir: 'asc', noCount: true }, meta)).results : [];
  const duenias = await nombresDe(db, halladas.map((e) => e.props.owner_id));
  const empresas = halladas.map((e) => ({
    id: e.id, nombre: e.name, igual: [e.name, e.props.razon_social as string | null].some((x) => mismo(x) === cliente), dominio: (e.props.domain as string | null) ?? null,
    asignada_a: e.props.owner_id == null || e.props.owner_id === '' ? 'Sin asignar' : duenias.get(Number(e.props.owner_id)) ?? 'Otra persona', asociable: !e.ajeno,
  })).sort((a, b) => Number(b.igual) - Number(a.igual));
  const iguales = empresas.filter((e) => e.igual);

  const negocios: Sugerencias['negocios'] = [];
  if (duenia) {
    const abierto = "JOIN stages s ON s.id = r.stage_id AND s.is_closed = 0 WHERE r.object_type = 'deal' AND r.archived = 0 AND r.owner_id = ?1";
    const [porEmpresa, porNombre, porCot] = await db.batch([
      db.prepare(`SELECT DISTINCT r.id, r.name, s.label FROM associations a CROSS JOIN records r ON r.id = a.to_id ${abierto}
        AND a.to_type = 'deal' AND a.from_id IN (SELECT value FROM json_each(?2)) ORDER BY r.id DESC LIMIT 5`).bind(duenia.id, JSON.stringify(iguales.map((e) => e.id))),
      db.prepare(`SELECT r.id, r.name, s.label FROM records r ${abierto} AND ?2 != '' AND instr(COALESCE(r.busqueda, ''), ?2) > 0 ORDER BY r.id DESC LIMIT 5`)
        .bind(duenia.id, conNombre ? sinTildes(sinSociedad(cot.cliente!)) : ''),
      db.prepare(`SELECT r.id, r.name, s.label, c.cliente, c.productos FROM cotizaciones c CROSS JOIN records r ON r.id = c.deal_id ${abierto}
        AND c.owner_id = ?1 AND c.estado = 'vigente' AND c.id != ?2 ORDER BY c.id DESC LIMIT 100`).bind(duenia.id, cot.id),
    ]);
    type N = { id: number; name: string; label: string; cliente?: string | null; productos?: string };
    const sumar = (x: N, por: Sugerencias['negocios'][number]['por']) => { if (!negocios.some((y) => y.id === x.id)) negocios.push({ id: x.id, nombre: x.name, etapa: x.label, por }); };
    for (const x of porEmpresa.results as N[]) sumar(x, 'empresa');
    for (const x of porCot.results as N[]) {
      const otro = mismo(x.cliente);
      if (conNombre && otro === cliente) sumar(x, 'cliente');
      else if ((!conNombre || !otro) && mismosProductos(ps, JSON.parse(x.productos!))) sumar(x, 'productos');
    }
    for (const x of porNombre.results as N[]) sumar(x, 'cliente');
  }
  const una = iguales.length === 1 && iguales[0].asociable ? iguales[0] : null;
  return {
    nombre: nombreSugerido(una?.nombre ?? cot.cliente, ps), pipeline: duenia ? await pipelineDe(meta, duenia) : null,
    empresa: una && { id: una.id, nombre: una.nombre, dominio: una.dominio },
    empresas: empresas.slice(0, 5).map(({ dominio: _, ...e }) => e), negocios: negocios.slice(0, 5),
  };
}
