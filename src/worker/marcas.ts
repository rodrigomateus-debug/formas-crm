import type { Ctx, Env, User } from './env';
import { HttpError, now } from './env';
import { suyoSql } from './alcance';
import { bajarArchivo } from './drive';
import { escribirMarcas } from './records';
import { deEstasMarcas, escribirMarcasDe } from './marcasTexto';
import { candidatas, claveMarca, type EmpresaParaProponer, type TextoDeEmpresa } from './marcasPropuestas';

// Marcas del cliente (docs/MARCAS.md): las unidades de negocio de una misma empresa, con sus logos y su imagen. Se ven en todas las empresas
// del grupo que «se mide junto» (grupos.ts). El campo «marcas» de la empresa se arma solo con las activas, para el buscador y los filtros.
// Los permisos (ver la empresa, poder cambiarla) los revisa la ruta, en api.ts.

export interface Marca { id: number; company_id: number; empresa: string; nombre: string; clave: string; imagen: string | null; logos: number }
interface Fila { id: number; company_id: number; nombre: string; clave: string; estado: 'activa' | 'propuesta' | 'descartada'; origen: string | null; imagen_key: string | null; imagen_mime: string | null; imagen_at: string | null }
export interface Propuesta { nombre: string; origen: string | null }

const MAX_MARCAS = 60, MAX_IMAGEN = 2 * 1024 * 1024;
const nombreDe = (v: unknown) => {
  const n = String(v ?? '').replace(/\s+/g, ' ').trim();
  if (!claveMarca(n)) throw new HttpError(400, 'Falta el nombre de la marca.');
  if (n.length > 80) throw new HttpError(400, 'El nombre de la marca es muy largo (hasta 80 letras).');
  if (/[,;]/.test(n)) throw new HttpError(400, 'Una marca por vez, sin comas.');
  return n;
};
const urlImagen = (m: { id: number; imagen_at: string | null }) => (m.imagen_at ? `/api/marcas/${m.id}/imagen?v=${encodeURIComponent(m.imagen_at)}` : null);

// La empresa y las que se miden junto con ella.
export const JUNTAS = `SELECT ?1 UNION SELECT g2.company_id FROM grupo_empresas g1 JOIN grupo_empresas g2 ON g2.grupo_id = g1.grupo_id WHERE g1.company_id = ?1`;
export async function juntas(db: D1Database, companyId: number) {
  return (await db.prepare(JUNTAS).bind(companyId).all<Record<string, number>>()).results.map((r) => Number(Object.values(r)[0]));
}

export async function marcasDe(db: D1Database, companyId: number): Promise<Marca[]> {
  const { results } = await db.prepare(`SELECT m.id, m.company_id, r.name AS empresa, m.nombre, m.clave, m.imagen_at,
      (SELECT COUNT(*) FROM logos l WHERE l.marca_id = m.id AND l.archived = 0) AS logos
    FROM marcas_cliente m JOIN records r ON r.id = m.company_id AND r.archived = 0
    WHERE m.company_id IN (${JUNTAS}) AND m.estado = 'activa' ORDER BY m.company_id != ?1, m.nombre COLLATE NOCASE`).bind(companyId).all<Omit<Marca, 'imagen'> & { imagen_at: string | null }>();
  return results.map(({ imagen_at, ...m }) => ({ ...m, imagen: urlImagen({ id: m.id, imagen_at }) }));
}

export async function marcaPorId(db: D1Database, id: number) {
  const m = await db.prepare("SELECT * FROM marcas_cliente WHERE id = ? AND estado = 'activa'").bind(id).first<Fila>();
  if (!m) throw new HttpError(404, 'No existe la marca.');
  return m;
}

// La marca que se le puede poner a un logo de esa empresa: una suya o de su grupo.
export async function marcaPara(db: D1Database, companyId: number, marcaId: number) {
  const m = await marcaPorId(db, marcaId);
  if (!(await juntas(db, companyId)).includes(m.company_id)) throw new HttpError(400, 'Esa marca es de otra empresa.');
  return m;
}

// Lo que falta confirmar: lo que propuso el Hub (o Claude) y las marcas que encontró «Información». Lo que ya es marca en el grupo no se propone.
export async function propuestasDe(db: D1Database, companyId: number): Promise<Propuesta[]> {
  const [suyas, info, estan] = await db.batch([
    db.prepare("SELECT nombre, clave, origen, estado FROM marcas_cliente WHERE company_id = ? AND estado != 'activa' ORDER BY id").bind(companyId),
    db.prepare("SELECT titulo AS nombre, fuente FROM empresa_info WHERE company_id = ? AND tipo = 'marca' AND estado = 'activo' ORDER BY id").bind(companyId),
    db.prepare(`SELECT clave FROM marcas_cliente WHERE company_id IN (${JUNTAS}) AND estado = 'activa'`).bind(companyId),
  ]);
  return juntarPropuestas(suyas.results as unknown as Fila[], info.results as Array<{ nombre: string; fuente: string | null }>, (estan.results as Array<{ clave: string }>).map((x) => x.clave));
}
function juntarPropuestas(suyas: Array<Pick<Fila, 'nombre' | 'clave' | 'origen' | 'estado'>>, info: Array<{ nombre: string; fuente: string | null }>, estan: string[]) {
  const vistas = new Set([...estan, ...suyas.filter((s) => s.estado === 'descartada').map((s) => s.clave)]);
  const out: Propuesta[] = [];
  for (const p of [...suyas.filter((s) => s.estado === 'propuesta'), ...info.map((i) => ({ nombre: i.nombre, clave: claveMarca(i.nombre), origen: i.fuente ? `En internet: ${i.fuente}` : 'En «Información»' }))]) {
    if (vistas.has(p.clave)) continue;
    vistas.add(p.clave); out.push({ nombre: p.nombre, origen: p.origen });
  }
  return out;
}

const infoSql = (db: D1Database, ctx: Ctx, companyId: number, ids: number[], estado: string, voto: number) =>
  db.prepare('UPDATE empresa_info SET estado = ?, voto = ?, estado_por = ?, estado_at = ? WHERE company_id = ? AND id IN (SELECT value FROM json_each(?))')
    .bind(estado, voto, ctx.user.id, now(), companyId, JSON.stringify(ids));

// Agregar (o confirmar), descartar y proponer, todo de una vez. Lo que ya está no se repite; una marca activa no se descarta por acá.
export async function cambiarMarcas(db: D1Database, ctx: Ctx, companyId: number, b: { agregar?: unknown; descartar?: unknown; proponer?: unknown; origen?: unknown }) {
  const lista = (v: unknown, que: string) => {
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v)) throw new HttpError(400, `«${que}» es una lista de nombres.`);
    return [...new Map(v.map(nombreDe).map((n) => [claveMarca(n), n])).values()];
  };
  const agregar = lista(b.agregar, 'agregar'), descartar = lista(b.descartar, 'descartar'), proponer = lista(b.proponer, 'proponer');
  if (!agregar.length && !descartar.length && !proponer.length) throw new HttpError(400, 'No hay nada para cambiar.');
  const [filas, info, grupo] = await db.batch([
    db.prepare('SELECT id, clave, estado FROM marcas_cliente WHERE company_id = ?').bind(companyId),
    db.prepare("SELECT id, titulo FROM empresa_info WHERE company_id = ? AND tipo = 'marca'").bind(companyId),
    db.prepare(`SELECT clave FROM marcas_cliente WHERE company_id IN (${JUNTAS}) AND company_id != ?1 AND estado = 'activa'`).bind(companyId),
  ]);
  const suyas = filas.results as Array<Pick<Fila, 'id' | 'clave' | 'estado'>>, delGrupo = new Set((grupo.results as Array<{ clave: string }>).map((x) => x.clave));
  const activas = suyas.filter((x) => x.estado === 'activa').length;
  if (activas + agregar.length > MAX_MARCAS || proponer.length > MAX_MARCAS) throw new HttpError(400, `Hasta ${MAX_MARCAS} marcas por empresa.`);
  const deInfo = (nombres: string[]) => { const ks = new Set(nombres.map(claveMarca)); return (info.results as Array<{ id: number; titulo: string }>).filter((i) => ks.has(claveMarca(i.titulo))).map((i) => i.id); };
  const at = now(), stmts: D1PreparedStatement[] = [];
  const alta = (n: string, estado: string, origen: string | null, conflicto: string) => db.prepare(`INSERT INTO marcas_cliente (company_id, nombre, clave, estado, origen, user_id, created_at, updated_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7) ON CONFLICT(company_id, clave) ${conflicto}`).bind(companyId, n, claveMarca(n), estado, origen, ctx.user.id, at);
  // Si ya es una marca del grupo, se usa esa: no se repite en cada razón social.
  for (const n of agregar) if (!delGrupo.has(claveMarca(n))) stmts.push(alta(n, 'activa', null, "DO UPDATE SET estado = 'activa', nombre = excluded.nombre, updated_at = excluded.updated_at WHERE estado != 'activa'"));
  for (const n of descartar) stmts.push(alta(n, 'descartada', null, "DO UPDATE SET estado = 'descartada', updated_at = excluded.updated_at WHERE estado = 'propuesta'"));
  const origen = String(b.origen ?? '').trim().slice(0, 160) || 'La propuso Claude';
  for (const n of proponer) if (!delGrupo.has(claveMarca(n))) stmts.push(alta(n, 'propuesta', origen, 'DO NOTHING'));
  const si = deInfo(agregar), no = deInfo(descartar);
  if (si.length) stmts.push(infoSql(db, ctx, companyId, si, 'agregado', 1));
  if (no.length) stmts.push(infoSql(db, ctx, companyId, no, 'descartado', -1));
  if (stmts.length) await db.batch(stmts);
  if (agregar.length) {
    await escribirMarcas(db, ctx, companyId);
    // Una marca que se había quitado vuelve con sus contactos y negocios.
    await escribirMarcasDe(db, ctx, await deEstasMarcas(db, 'm.company_id = ? AND m.clave IN (SELECT value FROM json_each(?))', companyId, JSON.stringify(agregar.map(claveMarca))));
  }
}

export async function renombrarMarca(db: D1Database, ctx: Ctx, m: Fila, nombre: unknown) {
  const n = nombreDe(nombre), clave = claveMarca(n);
  const otra = await db.prepare('SELECT id, estado FROM marcas_cliente WHERE company_id = ? AND clave = ? AND id != ?').bind(m.company_id, clave, m.id).first<{ id: number; estado: string }>();
  if (otra?.estado === 'activa') throw new HttpError(409, `Ya hay una marca «${n}».`);
  await db.batch([
    ...(otra ? [db.prepare('DELETE FROM marcas_cliente WHERE id = ?').bind(otra.id)] : []),
    db.prepare('UPDATE marcas_cliente SET nombre = ?, clave = ?, updated_at = ? WHERE id = ?').bind(n, clave, now(), m.id),
  ]);
  await escribirMarcas(db, ctx, m.company_id);
  await escribirMarcasDe(db, ctx, await deEstasMarcas(db, 'm.id = ?', m.id));
}

// Un principal por empresa y por marca. Si quedó más de uno, el más viejo; si no quedó ninguno, el logo más nuevo.
export const unPrincipalSql = (donde: string) => [
  `UPDATE logos SET principal = 0 WHERE principal = 1 AND ${donde} AND EXISTS (SELECT 1 FROM logos q WHERE q.company_id = logos.company_id AND q.marca_id IS logos.marca_id
    AND q.principal = 1 AND q.archived = 0 AND q.id < logos.id)`,
  `UPDATE logos SET principal = 1 WHERE archived = 0 AND ${donde} AND NOT EXISTS (SELECT 1 FROM logos q WHERE q.company_id = logos.company_id AND q.marca_id IS logos.marca_id
    AND q.archived = 0 AND (q.principal = 1 OR q.created_at > logos.created_at OR (q.created_at = logos.created_at AND q.id > logos.id)))`,
];

// Quitar una marca: deja de ofrecerse y sus logos vuelven a los generales de su empresa. Agregarla de nuevo la recupera con su imagen y sus
// contactos y negocios.
export async function quitarMarca(db: D1Database, ctx: Ctx, m: Fila) {
  const { results } = await db.prepare('SELECT DISTINCT company_id FROM logos WHERE marca_id = ?').bind(m.id).all<{ company_id: number }>();
  const ids = results.map((x) => Number(x.company_id)).join(',');
  await db.batch([
    db.prepare("UPDATE marcas_cliente SET estado = 'descartada', updated_at = ? WHERE id = ?").bind(now(), m.id),
    db.prepare('UPDATE logos SET marca_id = NULL, principal = 0 WHERE marca_id = ?').bind(m.id),
    ...(ids ? unPrincipalSql(`company_id IN (${ids}) AND marca_id IS NULL`).map((q) => db.prepare(q)) : []),
  ]);
  await escribirMarcas(db, ctx, m.company_id);
  await escribirMarcasDe(db, ctx, await deEstasMarcas(db, 'm.id = ?', m.id));
}

// ---------- La imagen (Ro, 30/12/2026: «que se le pueda subir un logo a la marca en png y que se muestre en vez del nombre») ----------

function tipoDeImagen(b: Uint8Array) {
  const es = (...x: number[]) => x.every((v, i) => b[i] === v);
  if (es(0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (es(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (es(0x52, 0x49, 0x46, 0x46) && String.fromCharCode(...b.slice(8, 12)) === 'WEBP') return 'image/webp';
  throw new HttpError(400, 'La imagen de la marca va en PNG (también sirven JPG y WebP).');
}
export async function ponerImagen(env: Env, m: Fila, datos: ArrayBuffer | null) {
  if (!env.DOCUMENTOS) throw new HttpError(503, 'Falta configurar el almacenamiento de archivos del Hub.');
  let key: string | null = null, mime: string | null = null;
  if (datos) {
    if (datos.byteLength > MAX_IMAGEN) throw new HttpError(400, 'La imagen pesa más de 2 MB: achicala y probá de nuevo.');
    mime = tipoDeImagen(new Uint8Array(datos));
    key = `marcas/${m.id}/${crypto.randomUUID()}`;
    await env.DOCUMENTOS.put(key, datos, { httpMetadata: { contentType: mime } });
  }
  await env.DB.prepare('UPDATE marcas_cliente SET imagen_key = ?, imagen_mime = ?, imagen_at = ?, updated_at = ? WHERE id = ?').bind(key, mime, key ? now() : null, now(), m.id).run();
  if (m.imagen_key) await env.DOCUMENTOS.delete(m.imagen_key).catch(() => undefined);
}
// Una copia de uno de los logos ya cargados, si es una imagen.
export async function imagenDeLogo(env: Env, m: Fila, l: { company_id: number; drive_id: string; vista: string | null; size: number | null }) {
  if (!(await juntas(env.DB, m.company_id)).includes(l.company_id)) throw new HttpError(400, 'Ese logo es de otra empresa.');
  if (l.vista !== 'imagen') throw new HttpError(400, 'Para mostrarlo en lugar del nombre tiene que ser un PNG (o JPG): exportalo y subilo como imagen de la marca.');
  if ((l.size ?? 0) > MAX_IMAGEN) throw new HttpError(400, 'La imagen pesa más de 2 MB: achicala y probá de nuevo.');
  await ponerImagen(env, m, await (await bajarArchivo(env, l.drive_id)).arrayBuffer());
}
export async function servirImagen(env: Env, m: Fila) {
  const o = m.imagen_key && env.DOCUMENTOS ? await env.DOCUMENTOS.get(m.imagen_key) : null;
  if (!o) throw new HttpError(404, 'La marca no tiene imagen.');
  return new Response(o.body, { headers: { 'content-type': m.imagen_mime ?? 'image/png', 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff' } });
}

// ---------- La lista para confirmar de una vez ----------

export async function pendientesDe(db: D1Database, user: User, todas = false) {
  const suyas = todas && user.role === 'admin' ? '1' : `r.owner_id IS NOT NULL AND ${user.role === 'admin' ? `r.owner_id = ${Number(user.id)}` : suyoSql('r', user)}`;
  // Se arranca por las propuestas, que son pocas, y no por las empresas.
  const { results } = await db.prepare(`SELECT r.id, r.name, u.name AS de FROM (SELECT company_id FROM marcas_cliente WHERE estado = 'propuesta'
      UNION SELECT company_id FROM empresa_info WHERE tipo = 'marca' AND estado = 'activo') p
    CROSS JOIN records r ON r.id = p.company_id AND r.archived = 0 LEFT JOIN users u ON u.id = r.owner_id WHERE ${suyas} ORDER BY r.name COLLATE NOCASE LIMIT 300`).all<{ id: number; name: string; de: string | null }>();
  if (!results.length) return { empresas: [] };
  const ids = JSON.stringify(results.map((r) => r.id)), EN = 'company_id IN (SELECT value FROM json_each(?))';
  const [m, i] = await db.batch([
    db.prepare(`SELECT company_id, nombre, clave, origen, estado FROM marcas_cliente WHERE ${EN} ORDER BY id`).bind(ids),
    db.prepare(`SELECT company_id, titulo AS nombre, fuente FROM empresa_info WHERE ${EN} AND tipo = 'marca' AND estado = 'activo' ORDER BY id`).bind(ids),
  ]);
  const de = <T extends { company_id: number }>(l: unknown[], id: number) => (l as T[]).filter((x) => x.company_id === id);
  return { empresas: results.map((r) => {
    const suyasM = de<Fila>(m.results, r.id);
    return { id: r.id, nombre: r.name, de: r.de, propuestas: juntarPropuestas(suyasM, de<{ company_id: number; nombre: string; fuente: string | null }>(i.results, r.id), suyasM.filter((x) => x.estado === 'activa').map((x) => x.clave)) };
  }).filter((r) => r.propuestas.length) };
}

// Una vez por semana, de noche: qué marcas se repiten en los negocios, los logos y los cargos de cada cliente. Cuatro lecturas, por páginas,
// y una escritura; no toca nada de lo ya confirmado o descartado.
const CADA_DIAS = 7, PAGINA = 5000, ULTIMA = 'marcas_propuestas_at';
export async function proponerMarcas(db: D1Database, ahora = false) {
  const antes = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(ULTIMA).first<{ value: string }>();
  if (!ahora && antes && Date.parse(antes.value) > Date.now() - (CADA_DIAS - 0.5) * 86_400_000) return { propuestas: 0 };
  const paginas = async <T extends { id: number }>(sql: string) => {
    const out: T[] = [];
    for (let desde = 0; ;) {
      const { results } = await db.prepare(`${sql} LIMIT ${PAGINA}`).bind(desde).all<T>();
      out.push(...results);
      if (results.length < PAGINA) return out;
      desde = results[results.length - 1].id;
    }
  };
  const EMP = `(SELECT a.to_id FROM associations a WHERE a.from_id = r.id AND a.to_type = 'company' ORDER BY a.is_primary DESC, a.created_at LIMIT 1)`;
  const empresas = await paginas<{ id: number; name: string; rel: string | null; razon: string | null; grupo: number | null }>(`SELECT r.id, r.name, json_extract(r.props, '$.tipo_de_relacion') AS rel,
    json_extract(r.props, '$.razon_social') AS razon, g.grupo_id AS grupo FROM records r LEFT JOIN grupo_empresas g ON g.company_id = r.id WHERE r.object_type = 'company' AND r.archived = 0 AND r.id > ? ORDER BY r.id`);
  const negocios = await paginas<{ id: number; name: string; emp: number | null }>(`SELECT r.id, r.name, ${EMP} AS emp FROM records r WHERE r.object_type = 'deal' AND r.archived = 0 AND r.id > ? ORDER BY r.id`);
  const contactos = await paginas<{ id: number; name: string; cargo: string | null; emp: number | null }>(`SELECT r.id, r.name, json_extract(r.props, '$.jobtitle') AS cargo, ${EMP} AS emp
    FROM records r WHERE r.object_type = 'contact' AND r.archived = 0 AND r.id > ? ORDER BY r.id`);
  const logos = await paginas<{ id: number; texto: string; emp: number }>("SELECT id, COALESCE(etiqueta, '') || ' | ' || nombre AS texto, company_id AS emp FROM logos WHERE archived = 0 AND id > ? ORDER BY id");
  const estan = await paginas<{ id: number; company_id: number; clave: string }>('SELECT id, company_id, clave FROM marcas_cliente WHERE id > ? ORDER BY id');
  const personas = new Map<number, string[]>();
  for (const c of contactos) if (c.emp) personas.set(c.emp, [...(personas.get(c.emp) ?? []), c.name]);
  const ya = new Map<number, Set<string>>();
  for (const m of estan) ya.set(m.company_id, (ya.get(m.company_id) ?? new Set()).add(m.clave));
  const clientes: EmpresaParaProponer[] = empresas.filter((e) => !e.rel || String(e.rel).includes('cliente'))
    .map((e) => ({ id: e.id, nombre: `${e.name} ${e.razon ?? ''}`, grupo: e.grupo, personas: personas.get(e.id) ?? [] }));
  const textos: TextoDeEmpresa[] = [
    ...negocios.flatMap((n) => (n.emp ? [{ company_id: n.emp, texto: n.name, de: 'negocio' as const }] : [])),
    ...logos.map((l) => ({ company_id: l.emp, texto: l.texto.replace(/\.[a-z0-9]{1,5}$/i, ''), de: 'logo' as const })),
    ...contactos.flatMap((c) => (c.emp && c.cargo ? [{ company_id: c.emp, texto: String(c.cargo), de: 'cargo' as const }] : [])),
  ];
  const salen = candidatas(clientes, textos, ya).map((c) => ({ ...c, clave: claveMarca(c.nombre) }));
  const at = now();
  for (let i = 0; i < salen.length; i += 500) {
    await db.prepare(`INSERT OR IGNORE INTO marcas_cliente (company_id, nombre, clave, estado, origen, created_at, updated_at)
      SELECT json_extract(value, '$.company_id'), json_extract(value, '$.nombre'), json_extract(value, '$.clave'), 'propuesta', json_extract(value, '$.origen'), ?2, ?2 FROM json_each(?1)`)
      .bind(JSON.stringify(salen.slice(i, i + 500)), at).run();
  }
  await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(ULTIMA, at).run();
  return { propuestas: salen.length };
}
