import type { Ctx, Env } from './env';
import { HttpError, now } from './env';
import { canWrite, requireRole } from './auth';
import { AREAS, CANALES, CAUSAS, DESTINOS, ESTADOS, SEVERIDADES, VERIFICACIONES } from './noConformidades';

// No conformidades, parte 3 (pedido de Rodrigo del 09/12/2026; docs/NO-CONFORMIDADES.md): importar el registro de Formas
// Studio. Lo manda una sola vez el workflow «nc-al-hub» del repositorio de Studio, que lee su KV y le pega a estas rutas
// con un token de un administrador del Hub. Ningún dato de clientes pasa por este repositorio.
//   - Se puede repetir: una no conformidad ya importada (studio_id) no se duplica; se actualiza con lo último de Studio
//     mientras no se haya tocado en el Hub.
//   - Conservan su número (NC-0001). Si el Hub ya usó ese número para una nueva, la del Hub pasa al primer número libre
//     (queda en su historial).
//   - El pedido sale del PDV de ClickUp (Producción, pdv_task) o del número de PDV; los productos, de sus artículos.
//   - Quién la cargó, el responsable y la ejecutiva, por mail o por nombre; si no hay usuario, queda el nombre.
//   - No manda avisos: se marcan como ya avisadas.
//   - Los adjuntos van uno por uno (PUT …/adjuntos/<id>), a R2.

interface CasoStudio {
  id?: string; n?: number; fReclamo?: string; canal?: string; canalOtro?: string; usuario?: string; usuarioOtro?: string; pdv?: string; pdvId?: string;
  vendedorPdv?: string; unidad?: string; cliente?: string; destinatario?: string; productos?: Array<{ id?: string; nombre?: string; cantidad?: string | number; afectada?: number | null }>;
  productosTodos?: boolean; causaCat?: string; severidad?: string; evento?: boolean; fPreferida?: string; descripcion?: string; accion?: string; areaResp?: string;
  responsable?: string; fSolucion?: string; costo?: number | string; estado?: string; fCierre?: string; verificacion?: string; obs?: string;
  hist?: Array<{ de?: string; a?: string; f?: string; por?: string }>; creado?: string; creadoPor?: string; creadoPorMail?: string; updated?: string;
  fotos?: Array<{ id?: string; nombre?: string; tipo?: string; tam?: number }>;
}

const norm = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const txt = (v: unknown, max = 8000) => (v == null ? '' : String(v)).trim().slice(0, max);
const fecha = (v: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) ? String(v) : null);
const deLista = (v: unknown, lista: readonly string[]) => lista.find((x) => norm(x) === norm(v)) ?? null;

export async function importarNc(env: Env, ctx: Ctx, body: { casos?: unknown; probar?: boolean }) {
  requireRole(ctx, 'admin');
  canWrite(ctx);
  const db = env.DB;
  const casos = Array.isArray(body?.casos) ? (body.casos as CasoStudio[]) : null;
  if (!casos) throw new HttpError(400, 'Faltan los casos de Studio (casos: […]).');
  if (casos.length > 5000) throw new HttpError(400, 'Son demasiados casos para una sola vez (hasta 5000).');
  const { results: usuarios } = await db.prepare('SELECT id, name, email FROM users WHERE deleted_at IS NULL').all<{ id: number; name: string; email: string }>();
  const porMail = new Map(usuarios.map((u) => [u.email.toLowerCase(), u.id]));
  // Por nombre: completo o, si no se repite, el primer nombre («Sole» → Soledad no; «Ceci» tampoco: esos quedan como nombre).
  const porNombre = (nombre: unknown) => {
    const n = norm(nombre);
    if (!n) return null;
    const exacto = usuarios.filter((u) => norm(u.name) === n);
    if (exacto.length === 1) return exacto[0].id;
    const primero = usuarios.filter((u) => norm(u.name).split(' ')[0] === n || norm(u.name).startsWith(`${n} `));
    return primero.length === 1 ? primero[0].id : null;
  };
  const resumen = { importadas: 0, actualizadas: 0, sin_cambios: 0, tocadas_en_el_hub: 0, sin_pedido: [] as string[], renumeradas: [] as string[], adjuntos: [] as Array<{ studio_id: string; foto_id: string; nombre: string; tipo: string }> };
  for (const c of casos) {
    const sid = txt(c.id, 20);
    const n = Number(c.n);
    if (!/^NC-\d+$/.test(sid) || !Number.isInteger(n) || n <= 0) throw new HttpError(400, `Un caso no tiene número válido (${sid || 'sin id'}).`);
    // El pedido: por el PDV de ClickUp y, si no, por el número de PDV.
    let pedido = c.pdvId ? await db.prepare('SELECT record_id, task_id, npdv FROM produccion WHERE task_id = ? AND es_pdv = 1 AND record_id IS NOT NULL').bind(c.pdvId)
      .first<{ record_id: number; task_id: string; npdv: string | null }>() : null;
    const npdv = String(c.pdv ?? '').match(/\d{3,}/)?.[0] ?? null;
    if (!pedido && npdv) {
      const r = await db.prepare(`SELECT id FROM records WHERE object_type = 'order' AND archived = 0 AND CAST(json_extract(props, '$.pdv_finnegans') AS TEXT) = ? LIMIT 1`).bind(npdv).first<{ id: number }>();
      if (r) pedido = { record_id: r.id, task_id: (await db.prepare('SELECT task_id FROM produccion WHERE record_id = ? AND es_pdv = 1 LIMIT 1').bind(r.id).first<{ task_id: string }>())?.task_id ?? '', npdv };
    }
    if (!pedido) resumen.sin_pedido.push(sid);
    const rec = pedido ? await db.prepare("SELECT owner_id, json_extract(props, '$.unidad_de_negocio') AS unidad FROM records WHERE id = ?").bind(pedido.record_id).first<{ owner_id: number | null; unidad: string | null }>() : null;
    const emp = pedido ? await db.prepare(`SELECT r.id FROM associations a JOIN records r ON r.id = a.to_id AND r.archived = 0 WHERE a.from_id = ? AND a.to_type = 'company'
      ORDER BY a.is_primary DESC, a.created_at LIMIT 1`).bind(pedido.record_id).first<{ id: number }>() : null;
    const cargo = c.usuario === 'Otros' ? c.usuarioOtro : c.usuario;
    const createdBy = (c.creadoPorMail && porMail.get(c.creadoPorMail.toLowerCase())) || porNombre(cargo) || porNombre(c.creadoPor);
    const respId = porNombre(c.responsable);
    const estado = deLista(c.estado, ESTADOS) ?? ESTADOS[0];
    const area = deLista(c.areaResp, AREAS);
    const sev = deLista(c.severidad, SEVERIDADES);
    const costo = c.costo === '' || c.costo == null ? null : Number(c.costo);
    const fila = {
      record_id: pedido?.record_id ?? null, company_id: emp?.id ?? null, pdv_task: pedido?.task_id || null, npdv: pedido?.npdv ?? npdv, cliente: txt(c.cliente, 300) || null,
      unidad: rec?.unidad ?? (txt(c.unidad, 80) || null), vendedor_id: rec?.owner_id ?? porNombre(c.vendedorPdv), fecha_reclamo: fecha(c.fReclamo) ?? (c.creado ?? now()).slice(0, 10),
      canal: deLista(c.canal, CANALES) ?? 'Otros', canal_otro: txt(c.canalOtro, 200) || null, destino: deLista(c.destinatario, DESTINOS) ?? 'Producción',
      causa: deLista(c.causaCat, CAUSAS) ?? (c.causaCat ? 'Otros' : null), severidad: sev, evento: c.evento ? 1 : 0, fecha_preferida: fecha(c.fPreferida),
      descripcion: txt(c.descripcion) || '(sin descripción en Studio)', accion: txt(c.accion) || null, area, responsable_id: respId,
      responsable_nombre: respId ? null : (txt(c.responsable, 120) || null), fecha_solucion: fecha(c.fSolucion), costo: Number.isFinite(costo) ? costo : null, estado,
      fecha_cierre: fecha(c.fCierre), verificacion: deLista(c.verificacion, VERIFICACIONES), obs: txt(c.obs) || null, todos_productos: c.productosTodos ? 1 : 0,
      created_by: createdBy ?? null, cargo_nombre: createdBy ? null : (txt(cargo || c.creadoPor, 120) || null),
      // Ya avisadas en Studio: el Hub no vuelve a mandar nada al importarlas.
      avisado_area: area ?? deLista(c.destinatario, DESTINOS), avisado_grave: sev === 'Grave' || sev === 'Crítica' ? 1 : 0, avisado_cierre: estado === 'Cerrada' || estado === 'En verificación' ? now() : null,
    };
    const items = (Array.isArray(c.productos) ? c.productos : []).filter((p) => txt(p?.nombre)).slice(0, 100);
    const ya = await db.prepare('SELECT id, numero, origen, updated_by, created_at, updated_at FROM no_conformidades WHERE studio_id = ?').bind(sid)
      .first<{ id: number; numero: number; updated_by: number | null; created_at: string; updated_at: string }>();
    if (ya && ya.updated_at !== ya.created_at && ya.updated_by != null) { resumen.tocadas_en_el_hub++; continue; }
    if (body.probar) { if (ya) resumen.actualizadas++; else resumen.importadas++; continue; }
    // El número de Studio; si lo usa una nueva del Hub, la del Hub se corre al primer libre.
    if (!ya) {
      const ocupa = await db.prepare('SELECT id, numero FROM no_conformidades WHERE numero = ? AND studio_id IS NULL').bind(n).first<{ id: number; numero: number }>();
      if (ocupa) {
        const libre = Math.max(n, ...casos.map((x) => Number(x.n) || 0)) + 1;
        const nuevo = (await db.prepare('SELECT MAX(numero, ?) + 1 AS n FROM (SELECT COALESCE(MAX(numero), 0) AS numero FROM no_conformidades)').bind(libre - 1).first<{ n: number }>())!.n;
        await db.batch([
          db.prepare('UPDATE no_conformidades SET numero = ? WHERE id = ?').bind(nuevo, ocupa.id),
          db.prepare("INSERT INTO no_conformidad_historial (nc_id, campo, de, a, user_id, nombre, origen) VALUES (?, 'número', ?, ?, ?, ?, 'import')")
            .bind(ocupa.id, `NC-${String(n).padStart(4, '0')}`, `NC-${String(nuevo).padStart(4, '0')}`, ctx.user.id, 'Importación de Formas Studio'),
        ]);
        resumen.renumeradas.push(`NC-${String(n).padStart(4, '0')} → NC-${String(nuevo).padStart(4, '0')}`);
      }
    }
    const cols = Object.keys(fila) as Array<keyof typeof fila>;
    const creado = c.creado && !Number.isNaN(Date.parse(c.creado)) ? c.creado : now();
    let id: number;
    if (ya) {
      id = ya.id;
      await db.prepare(`UPDATE no_conformidades SET ${cols.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).bind(...cols.map((k) => fila[k]), id).run();
      resumen.actualizadas++;
    } else {
      // created_at = updated_at y updated_by vacío: así se sabe que nadie la tocó en el Hub (y se puede volver a importar).
      id = (await db.prepare(`INSERT INTO no_conformidades (numero, studio_id, origen, ${cols.join(', ')}, created_at, updated_at) VALUES (?, ?, 'studio', ${cols.map(() => '?').join(', ')}, ?, ?) RETURNING id`)
        .bind(n, sid, ...cols.map((k) => fila[k]), creado, creado).first<{ id: number }>())!.id;
      resumen.importadas++;
    }
    // Productos e historial: se rehacen con lo de Studio.
    const arts = pedido ? (await db.prepare(`SELECT a.task_id, op.nombre AS proveedor, oi.nombre AS impresor, a.codigo FROM produccion a
        LEFT JOIN produccion_opciones op ON op.campo = 'proveedor' AND op.option_id = a.proveedor LEFT JOIN produccion_opciones oi ON oi.campo = 'impresor' AND oi.option_id = a.impresor
        WHERE a.record_id = ?`).bind(pedido.record_id).all<{ task_id: string; proveedor: string | null; impresor: string | null; codigo: string | null }>()).results : [];
    const hist = (Array.isArray(c.hist) ? c.hist : []).filter((h) => h && h.a);
    await db.batch([
      db.prepare('DELETE FROM no_conformidad_items WHERE nc_id = ?').bind(id),
      db.prepare("DELETE FROM no_conformidad_historial WHERE nc_id = ? AND origen = 'studio'").bind(id),
      ...items.map((p) => {
        const a = arts.find((x) => x.task_id === p.id);
        const cant = Number(String(p.cantidad ?? '').replace(/[^\d.,]/g, '').replace(',', '.'));
        return db.prepare('INSERT INTO no_conformidad_items (nc_id, task_id, codigo, nombre, cantidad, afectada, proveedor, impresor) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(id, a ? a.task_id : null, a?.codigo ?? null, txt(p.nombre, 300), Number.isFinite(cant) && String(p.cantidad ?? '').trim() ? cant : null,
            Number.isInteger(p.afectada) ? p.afectada : null, a?.proveedor ?? null, a?.impresor ?? null);
      }),
      ...hist.map((h) => db.prepare("INSERT INTO no_conformidad_historial (nc_id, campo, de, a, user_id, nombre, origen, created_at) VALUES (?, 'estado', ?, ?, NULL, ?, 'studio', ?)")
        .bind(id, txt(h.de, 60) || null, txt(h.a, 60), txt(h.por, 120) || null, h.f && !Number.isNaN(Date.parse(h.f)) ? h.f : creado)),
    ]);
    for (const f of Array.isArray(c.fotos) ? c.fotos : []) {
      if (f?.id && /^[\w-]{8,64}$/.test(f.id)) resumen.adjuntos.push({ studio_id: sid, foto_id: f.id, nombre: txt(f.nombre, 200) || 'adjunto', tipo: txt(f.tipo, 120) });
    }
  }
  return resumen;
}

// Un adjunto de Studio, al R2 del Hub. Si ya está (mismo id de Studio), no se sube de nuevo.
export async function importarAdjuntoNc(env: Env, ctx: Ctx, studioId: string, fotoId: string, nombre: string, tipo: string, datos: ArrayBuffer) {
  requireRole(ctx, 'admin');
  canWrite(ctx);
  if (!/^NC-\d+$/.test(studioId) || !/^[\w-]{8,64}$/.test(fotoId)) throw new HttpError(400, 'Adjunto inválido.');
  if (!env.DOCUMENTOS) throw new HttpError(503, 'Falta el almacenamiento de archivos (R2, binding DOCUMENTOS).');
  const nc = await env.DB.prepare('SELECT id FROM no_conformidades WHERE studio_id = ?').bind(studioId).first<{ id: number }>();
  if (!nc) throw new HttpError(404, `${studioId} todavía no está importada.`);
  const key = `nc/${nc.id}/studio-${fotoId}`;
  if (await env.DB.prepare('SELECT 1 FROM no_conformidad_adjuntos WHERE r2_key = ?').bind(key).first()) return { ya_estaba: true };
  if (!datos.byteLength) throw new HttpError(400, 'El adjunto está vacío.');
  const mime = /^[\w.+-]+\/[\w.+-]+$/.test(tipo) ? tipo : 'application/octet-stream';
  await env.DOCUMENTOS.put(key, datos, { httpMetadata: { contentType: mime } });
  await env.DB.prepare('INSERT INTO no_conformidad_adjuntos (nc_id, r2_key, nombre, mime, size, user_id) VALUES (?, ?, ?, ?, ?, NULL)')
    .bind(nc.id, key, (nombre || 'adjunto').replace(/[\r\n]/g, ' ').slice(0, 200), mime, datos.byteLength).run();
  return { ok: true };
}
