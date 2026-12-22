import type { Env } from './env';
import { HttpError, now } from './env';
import { marcarPedidos, usuarioPorNombre, NOMBRE_ESTADO, ESTADOS_MUESTRA, type EstadoMuestra } from './muestras';

// Importar las muestras de Formas Studio (parte 2 de Muestras, docs/MUESTRAS.md#importar-lo-de-formas-studio). Una sola vez
// (se puede repetir sin duplicar): el workflow `importar-muestras-studio.yml` lee del KV de Studio la lista
// (`muestras:v1:lista`) y el seguimiento de cada dueña (`muestras:v1:produccion:estado:<clave>`), y los manda acá de a
// tandas. Ningún dato pasa por el repo (que es público) ni por los registros del workflow: solo cantidades.
//
// Por cada muestra (el id de Studio, «EMPRE01:12345», es el mismo `oc_id` que usa el Hub):
//   - si no está, se crea con lo de Studio;
//   - si ya está (la trajo la lectura de Finnegans del Hub) y nadie la tocó en el Hub, toma el estado, la nota y la dueña de
//     Studio; si ya la tocaron en el Hub, gana el Hub (solo se suma el historial);
//   - el historial de Studio (los últimos 30 cambios) queda con origen «studio», una sola vez.
// La dueña: la clave de PERSONAS de Studio se pasa al nombre de la vendedora (CLAVES) y de ahí al usuario del Hub.

// Las claves de PERSONAS de Studio que pueden ser dueñas, con el nombre completo de la vendedora (como figura en el Hub o en
// Finnegans). Solo nombres del equipo, nunca de clientes.
const CLAVES: Record<string, string> = {
  emilia: 'Mili Formosa', carmen: 'Carmen Donoso', sonia: 'Sonia Andersen', alejandra: 'Alejandra Alvarez Noms', andrea: 'Andrea Antelo',
  valeria: 'Valeria Andrade', michela: 'Michela Mendoza', eli: 'Elizabeth Reynoso', jorgelina: 'Jorgelina Carrasco', lucia: 'Lucia Senini',
  ciro: 'Ciro Sverdlik', rodrigo: 'Rodrigo Mateus', rodrigo2: 'Rodrigo Mateus', adriana: 'Adriana Dal Maso', romina: 'Romina Levin',
  wanda: 'Wanda Seidl', alejandra_salas: 'Alejandra Salas Vetre', alejandra_mansilla: 'Alejandra Mansilla', melina: 'Melina Ubiria', lara: 'Lara Orcellet',
};
const ID = /^(EMPRE01|7):(\d{1,15})$/;
const TANDA = 200;

interface Seguimiento { estado?: string; nota?: string; desde?: number; ts?: number; por?: string; hist?: Array<{ de?: string; a?: string; por?: string; ts?: number }> }
interface MuestraStudio {
  id: string; oc?: string; fecha?: string; proveedor?: string; descripcion?: string; items?: Array<{ nombre?: string; cantidad?: number | null }>; costo?: number | null;
  duena?: string | null; duena_nombre?: string | null; cargo?: string | null; cargo_nombre?: string | null; seguimiento?: Seguimiento | null;
}

const txt = (v: unknown, n: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const iso = (ms: unknown) => (Number.isFinite(Number(ms)) && Number(ms) > 0 ? new Date(Number(ms)).toISOString() : null);
const estadoOk = (e: unknown): EstadoMuestra => ((ESTADOS_MUESTRA as readonly string[]).includes(String(e)) && e !== 'pedido' ? e as EstadoMuestra : 'pedida');

export async function importarMuestrasStudio(env: Env, b: { muestras?: unknown }) {
  const db = env.DB;
  const lista = Array.isArray(b.muestras) ? (b.muestras as MuestraStudio[]) : null;
  if (!lista || lista.length > TANDA) throw new HttpError(400, `Mandá entre 1 y ${TANDA} muestras por tanda.`);
  const validas = lista.filter((m) => m && typeof m.id === 'string' && ID.test(m.id) && /^\d{4}-\d{2}-\d{2}$/.test(String(m.fecha ?? '')));
  const { results: users } = await db.prepare('SELECT id, name FROM users WHERE deleted_at IS NULL').all<{ id: number; name: string }>();
  const ya = new Map((validas.length ? (await db.prepare(`SELECT id, oc_id, updated_by, (SELECT COUNT(*) FROM muestras_historial h WHERE h.muestra_id = m.id AND h.origen = 'studio') AS de_studio
      FROM muestras m WHERE oc_id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(validas.map((m) => m.id))).all<{ id: number; oc_id: string; updated_by: number | null; de_studio: number }>()).results : [])
    .map((r) => [r.oc_id, r]));
  const at = now(), stmts: D1PreparedStatement[] = [];
  const cuenta = { recibidas: lista.length, invalidas: lista.length - validas.length, nuevas: 0, actualizadas: 0, tocadas_en_el_hub: 0, con_estado: 0, sin_duena: 0, historial: 0 };
  for (const m of validas) {
    const nombreDuena = (m.duena && CLAVES[m.duena]) || txt(m.duena_nombre, 80);
    const owner = nombreDuena ? usuarioPorNombre(nombreDuena, users) : null;
    if (!owner) cuenta.sin_duena++;
    const cargo = txt(m.cargo_nombre, 80);
    const cargoId = (m.cargo && CLAVES[m.cargo] ? usuarioPorNombre(CLAVES[m.cargo], users) : null)?.id ?? (cargo ? usuarioPorNombre(cargo, users)?.id ?? null : null);
    const s = m.seguimiento ?? {};
    const estado = estadoOk(s.estado);
    if (s.estado) cuenta.con_estado++;
    const desde = iso(s.desde) ?? `${m.fecha}T12:00:00.000Z`;
    const items = (Array.isArray(m.items) ? m.items : []).slice(0, 30).map((i) => ({ nombre: txt(i?.nombre, 160), cantidad: Number.isFinite(Number(i?.cantidad)) && i?.cantidad != null ? Number(i.cantidad) : null })).filter((i) => i.nombre);
    const tx = Number(ID.exec(m.id)![2]);
    const previo = ya.get(m.id);
    const tocada = !!previo?.updated_by;
    if (!previo) cuenta.nuevas++; else if (tocada) cuenta.tocadas_en_el_hub++; else cuenta.actualizadas++;
    const datos = [txt(m.oc, 40) || null, tx, m.fecha, txt(m.proveedor, 120) || null, txt(m.descripcion, 300), JSON.stringify(items), Number.isFinite(Number(m.costo)) && m.costo != null ? Number(m.costo) : null];
    if (!previo) {
      stmts.push(db.prepare(`INSERT INTO muestras (oc_id, oc, oc_tx, fecha, proveedor, descripcion, items, costo, owner_id, duena_nombre, owner_manual, cargo_id, cargo_nombre,
          estado, desde, nota, origen, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, 'studio', ?, ?)`)
        .bind(m.id, ...datos, owner?.id ?? null, owner ? null : nombreDuena || null, cargoId, cargo || null, estado, desde, txt(s.nota, 600) || null, at, iso(s.ts) ?? at));
    } else if (!tocada) {
      // La trajo la lectura del Hub y nadie la movió: lo que la gente movió en Studio vale. La dueña de Studio también (allá
      // pudo haberse corregido a mano), salvo que no se encuentre su usuario.
      stmts.push(db.prepare(`UPDATE muestras SET estado = ?, desde = ?, nota = COALESCE(?, nota), owner_id = COALESCE(?, owner_id),
          duena_nombre = CASE WHEN ? IS NULL THEN duena_nombre ELSE NULL END, origen = 'studio', updated_at = ? WHERE id = ?`)
        .bind(estado, desde, txt(s.nota, 600) || null, owner?.id ?? null, owner?.id ?? null, iso(s.ts) ?? at, previo.id));
    }
    // El historial de Studio, una sola vez por muestra.
    if (!previo?.de_studio) {
      const ref = previo ? '?' : '(SELECT id FROM muestras WHERE oc_id = ?)';
      const val = previo ? previo.id : m.id;
      const hist = [{ que: 'Venía de Formas Studio', de: null as string | null, a: NOMBRE_ESTADO[estado], por: null as string | null, at }];
      for (const h of (Array.isArray(s.hist) ? s.hist : []).slice(-30)) {
        const a = iso(h?.ts);
        if (!a) continue;
        hist.push({ que: 'Cambió el estado (en Studio)', de: NOMBRE_ESTADO[estadoOk(h.de)], a: NOMBRE_ESTADO[estadoOk(h.a)], por: txt(h.por, 80) || null, at: a });
      }
      for (const h of hist) {
        stmts.push(db.prepare(`INSERT INTO muestras_historial (muestra_id, at, por, origen, que, de, a) VALUES (${ref}, ?, ?, 'studio', ?, ?, ?)`)
          .bind(val, h.at, h.por, h.que, h.de, h.a));
        cuenta.historial++;
      }
    }
  }
  for (let i = 0; i < stmts.length; i += 90) await db.batch(stmts.slice(i, i + 90));
  await marcarPedidos(db);
  return cuenta;
}

// Para el registro del workflow: cuántas vinieron de Studio, en total y por estado (sin datos).
export async function estadoImportacion(db: D1Database) {
  const { results } = await db.prepare("SELECT estado, COUNT(*) AS n FROM muestras WHERE origen = 'studio' GROUP BY estado").all<{ estado: string; n: number }>();
  return { de_studio: results.reduce((a, r) => a + r.n, 0), por_estado: Object.fromEntries(results.map((r) => [r.estado, r.n])) };
}
