import type { Ctx, Env } from './env';
import { HttpError } from './env';
import { esOperaciones } from './alcance';
import { crearEnlace, documento, filtroEnlaces, mapaDeCalor } from './documentos';
import { duracion } from './documentosDerivar';

// Documentos desde Claude (fase 3, pedido de Rodrigo del 01/12/2026; docs/DOCUMENTOS.md). Mismos permisos que la pantalla:
// Producción y Logística no lo tienen; cada uno ve las visitas de los enlaces suyos y de quienes ve («Qué ve», alcance.ts);
// «Solo mira» consulta pero no crea enlaces (mcp.ts corta las herramientas que no son de lectura).

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string) => Promise<unknown>;
}

const DOC = { description: 'El documento: su id o parte del nombre («catálogo 2027»).', anyOf: [{ type: 'integer' }, { type: 'string' }] };
const DIAS = { type: 'integer', description: 'Hasta cuántos días atrás (90 por defecto).' };

function soloComercial(ctx: Ctx) {
  if (esOperaciones(ctx.user)) throw new HttpError(403, 'Documentos es para el equipo comercial.');
}

async function resolverDocumento(db: D1Database, ref: unknown) {
  if (ref == null || ref === '') throw new HttpError(400, 'Falta el documento (id o nombre). Usá documentos para ver la biblioteca.');
  if (Number.isInteger(Number(ref))) return documento(db, Number(ref));
  const { results } = await db.prepare('SELECT id, nombre FROM documents WHERE archived_at IS NULL AND nombre LIKE ? ORDER BY COALESCE(updated_at, created_at) DESC LIMIT 6')
    .bind(`%${String(ref).trim()}%`).all<{ id: number; nombre: string }>();
  if (!results.length) throw new HttpError(404, `No hay ningún documento que se llame «${ref}».`);
  if (results.length > 1 && !results.some((d) => d.nombre.toLowerCase() === String(ref).trim().toLowerCase())) {
    throw new HttpError(400, `Hay varios: ${results.map((d) => `«${d.nombre}» (id ${d.id})`).join(', ')}. Decime cuál.`);
  }
  return documento(db, (results.find((d) => d.nombre.toLowerCase() === String(ref).trim().toLowerCase()) ?? results[0]).id);
}

const desde = (dias: unknown) => new Date(Date.now() - (Number(dias) > 0 ? Math.min(Number(dias), 730) : 90) * 86_400_000).toISOString();

// Las visitas que ve quien pregunta, con lo que hace falta para contarlas.
async function visitas(env: Env, ctx: Ctx, base: string, where: string, binds: unknown[], limite = 50) {
  const f = await filtroEnlaces(env.DB, ctx);
  const { results } = await env.DB.prepare(`SELECT s.id, s.document_id, d.nombre AS documento, d.paginas AS total_paginas, s.email, s.contact_id, c.name AS contacto,
      e.name AS empresa, s.inicio, s.ultima_pagina, s.pagina_max, s.pct_leido, s.tiempo_ms, s.descargo, s.fuerte, s.derivada, s.tarea_id, s.cerrada, s.reenviado,
      u.name AS comercial, l.nombre AS enlace
    FROM document_sessions s JOIN document_links l ON l.id = s.link_id JOIN documents d ON d.id = s.document_id
    LEFT JOIN records c ON c.id = s.contact_id LEFT JOIN records e ON e.id = s.company_id LEFT JOIN users u ON u.id = COALESCE(s.comercial_id, l.created_by)
    WHERE ${f} AND ${where} ORDER BY s.inicio DESC LIMIT ${limite}`).bind(...binds).all<Record<string, any>>();
  return results.map((v) => ({
    documento: v.documento, documento_id: v.document_id, quien: v.contacto ?? v.email ?? 'Sin identificar', email: v.email, contact_id: v.contact_id, empresa: v.empresa,
    cuando: v.inicio, tiempo: duracion(v.tiempo_ms), tiempo_ms: v.tiempo_ms, llego_a: v.pagina_max ? `pág. ${v.pagina_max}${v.total_paginas ? ` de ${v.total_paginas}` : ''}` : null,
    ultima_pagina: v.ultima_pagina, pct_leido: v.pct_leido, descargo: !!v.descargo, senal_fuerte: !!v.fuerte, leyendo_ahora: !v.cerrada,
    comercial: v.comercial, interna: v.derivada === 'interna', reenviado: !!v.reenviado,
    tarea_url: v.tarea_id ? `${base}/tasks?tarea=${v.tarea_id}` : null, url: `${base}/documentos?doc=${v.document_id}`,
  }));
}

export const DOCUMENTOS_TOOLS: Tool[] = [
  {
    name: 'documentos',
    description: 'La biblioteca de Documentos (catálogos, propuestas en PDF que se mandan con enlace y seguimiento de lectura): cada uno con sus páginas, '
      + 'enlaces, visitas y última visita (de los enlaces que ve el usuario). `buscar` filtra por nombre.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { buscar: { type: 'string' } } },
    run: async (a, ctx, env, base) => {
      soloComercial(ctx);
      const f = await filtroEnlaces(env.DB, ctx);
      const { results } = await env.DB.prepare(`SELECT d.id, d.nombre, d.categoria, d.paginas, d.created_at,
          (SELECT COUNT(*) FROM document_links l WHERE l.document_id = d.id AND ${f}) AS enlaces,
          (SELECT COUNT(*) FROM document_sessions s JOIN document_links l ON l.id = s.link_id WHERE s.document_id = d.id AND ${f}) AS visitas,
          (SELECT MAX(s.inicio) FROM document_sessions s JOIN document_links l ON l.id = s.link_id WHERE s.document_id = d.id AND ${f}) AS ultima_visita
        FROM documents d WHERE d.archived_at IS NULL AND d.nombre LIKE ? ORDER BY COALESCE(d.updated_at, d.created_at) DESC LIMIT 100`)
        .bind(`%${String(a.buscar ?? '').trim()}%`).all<Record<string, unknown>>();
      return results.map((d) => ({ ...d, url: `${base}/documentos?doc=${d.id}` }));
    },
  },
  {
    name: 'crear_enlace_documento',
    description: 'Crea el enlace de un documento para una persona (uno por destinatario, así se sabe quién lo abrió) y devuelve la dirección para mandarle. '
      + 'Con `email` o `contact_id` la visita queda atada a ese contacto; sin ninguno, el enlace pide el mail antes de abrir. '
      + '`permite_descarga` (no por defecto) y `vence_el` (AAAA-MM-DD; sin fecha no vence) son opcionales.',
    inputSchema: {
      type: 'object', required: ['documento'],
      properties: { documento: DOC, email: { type: 'string' }, contact_id: { type: 'integer' }, nombre: { type: 'string', description: 'Una etiqueta para el enlace, opcional.' },
        permite_descarga: { type: 'boolean' }, vence_el: { type: 'string' } },
    },
    run: async (a, ctx, env, base) => {
      soloComercial(ctx);
      const d = await resolverDocumento(env.DB, a.documento);
      const l = await crearEnlace(env, ctx, d.id, { email: a.email, contact_id: a.contact_id, nombre: a.nombre, permite_descarga: !!a.permite_descarga, vence_el: a.vence_el }, base);
      return { url: l.url, documento: l.documento, para: l.email ?? 'cualquiera (pide el mail)', contact_id: l.contact_id, pide_email: !!l.pide_email,
        permite_descarga: !!l.permite_descarga, vence_el: l.vence_el };
    },
  },
  {
    name: 'quien_vio',
    description: 'Qué documentos abrió una persona o una empresa y cómo los leyó (cuándo, cuánto tiempo, hasta qué página, si lo descargó, señal fuerte). '
      + 'Pasá `contact_id`, `email` o `company_id` (todos los contactos de la empresa).',
    readOnly: true,
    inputSchema: { type: 'object', properties: { contact_id: { type: 'integer' }, email: { type: 'string' }, company_id: { type: 'integer' }, dias: DIAS } },
    run: async (a, ctx, env, base) => {
      soloComercial(ctx);
      const conds: string[] = []; const binds: unknown[] = [];
      if (a.contact_id) { conds.push('s.contact_id = ?'); binds.push(Number(a.contact_id)); }
      if (a.email) { conds.push('s.email = ? COLLATE NOCASE'); binds.push(String(a.email).trim()); }
      if (a.company_id) {
        conds.push("(s.company_id = ? OR s.contact_id IN (SELECT from_id FROM associations WHERE to_id = ? AND from_type = 'contact'))");
        binds.push(Number(a.company_id), Number(a.company_id));
      }
      if (!conds.length) throw new HttpError(400, 'Decime de quién: contact_id, email o company_id.');
      const lista = await visitas(env, ctx, base, `(${conds.join(' OR ')}) AND s.inicio >= ?`, [...binds, desde(a.dias)]);
      return { visitas: lista.length, documentos: [...new Set(lista.map((v) => v.documento))], detalle: lista };
    },
  },
  {
    name: 'documento_vistas',
    description: 'Cómo se leyó un documento: visitas, visitantes, tiempo total, el mapa de calor por página (tiempo sumado y qué parte de las visitas vio cada página), '
      + 'las páginas donde más se detienen y las últimas visitas con quién, cuánto y hasta dónde.',
    readOnly: true,
    inputSchema: { type: 'object', required: ['documento'], properties: { documento: DOC, dias: DIAS } },
    run: async (a, ctx, env, base) => {
      soloComercial(ctx);
      const d = await resolverDocumento(env.DB, a.documento);
      const lista = await visitas(env, ctx, base, 's.document_id = ? AND s.inicio >= ?', [d.id, desde(a.dias)], 300);
      const externas = lista.filter((v) => !v.interna);
      const porPagina: Record<string, Record<number, number>> = {};
      const ids = (await env.DB.prepare(`SELECT s.id FROM document_sessions s JOIN document_links l ON l.id = s.link_id
        WHERE s.document_id = ? AND s.inicio >= ? AND ${await filtroEnlaces(env.DB, ctx)} AND COALESCE(s.derivada, '') != 'interna' LIMIT 300`)
        .bind(d.id, desde(a.dias)).all<{ id: string }>()).results.map((r) => r.id);
      for (let i = 0; i < ids.length; i += 90) {
        const parte = ids.slice(i, i + 90);
        const { results } = await env.DB.prepare(`SELECT session_id, pagina, ms FROM document_page_views WHERE session_id IN (${parte.map(() => '?').join(', ')})`)
          .bind(...parte).all<{ session_id: string; pagina: number; ms: number }>();
        for (const p of results) (porPagina[p.session_id] ??= {})[p.pagina] = p.ms;
      }
      const mapa = mapaDeCalor(ids.map((id) => ({ paginas: porPagina[id] ?? {} })), d.paginas);
      return {
        documento: d.nombre, id: d.id, paginas: d.paginas, url: `${base}/documentos?doc=${d.id}`,
        visitas: externas.length, visitantes: new Set(externas.map((v) => v.email ?? v.quien)).size,
        tiempo_total: duracion(externas.reduce((s, v) => s + v.tiempo_ms, 0)),
        mas_leidas: [...mapa].filter((p) => p.ms > 0).sort((x, y) => y.ms - x.ms).slice(0, 5).map((p) => ({ pagina: p.pagina, tiempo: duracion(p.ms), pct_visitas: p.pct })),
        mapa_de_calor: mapa.map((p) => ({ pagina: p.pagina, tiempo: duracion(p.ms), pct_visitas: p.pct })),
        ultimas: externas.slice(0, 20), internas: lista.length - externas.length,
      };
    },
  },
  {
    name: 'vistas_sin_comercial',
    description: 'Visitas a documentos sin comercial: sin mail, o el contacto, su empresa y los otros contactos de la empresa no tienen un comercial '
      + 'activo. Las que tienen mail le llegan al jefe del equipo (Corporate o Shop, por el tamaño de la empresa) para que las asigne. Para repartirlas.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { dias: { type: 'integer', description: 'Hasta cuántos días atrás (14 por defecto).' } } },
    run: async (a, ctx, env, base) => {
      soloComercial(ctx);
      return visitas(env, ctx, base, "(s.derivada = 'sin_comercial' OR (s.derivada IN ('primera', 'volvio') AND s.comercial_id IS NULL)) AND s.inicio >= ?", [desde(a.dias ?? 14)], 100);
    },
  },
];
