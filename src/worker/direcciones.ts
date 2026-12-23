import type { Ctx, Env } from './env';
import { HttpError, now } from './env';
import { getRow, updateRecord } from './records';
import { claveDireccion, cronogramaConfig, type Base } from './cronograma';
import { nombreSinTalle } from './talles';

// Direcciones de entrega del pedido (pedido de Rodrigo del 12/11/2026), en la tarjeta «Entrega».
//
// - Por defecto, una sola dirección y todo el pedido va ahí.
// - Con varias, cada una dice cuánto de cada producto lleva. Lo que se reparte se va descontando del total de cada producto:
//   la suma entre todas las direcciones no puede pasar de lo que tiene el pedido (lo que falta repartir queda a la vista).
// - La dirección se valida con Google Maps (Places API): se elige de lo que sugiere Google y el servidor vuelve a pedirle a
//   Google los datos del lugar (dirección, coordenadas, localidad), así lo validado no lo puede inventar la pantalla. Sin la
//   clave de Google Maps (GOOGLE_MAPS_API_KEY), o si se carga a mano, queda «sin validar».
//
// Los productos son los renglones del pedido (Finnegans, o los artículos de ClickUp), los mismos de «Entrega».
//
// - **Retira en Formas** (pedido de Rodrigo del 13/11/2026): en lugar de una dirección del cliente, una de las direcciones de
//   Formas (las bases del cronograma: Depósito Gral. Roca u Oficina Matienzo), columna `retira` con el id de la base. Es una
//   dirección más: con varias, parte puede retirarla el cliente y parte enviarse.
//
// El cronograma (cronograma.ts) arma la ruta del día con estas direcciones: una parada por dirección, y las validadas van al
// mapa con el punto de Google; las que retira el cliente no son parada (van en «Retiran en Formas»). Cambiar la dirección
// desde la parada también pasa por acá (direccionDesdeRuta).

const PLACES = (env: Env) => env.GOOGLE_PLACES_API_URL ?? 'https://places.googleapis.com/v1';
export const mapsConfigurado = (env: Env) => !!env.GOOGLE_MAPS_API_KEY;

export interface Sugerencia { place_id: string; texto: string; principal: string; secundario: string }
export interface Lugar { place_id: string; direccion: string; calle: string | null; lat: number | null; lng: number | null; precisa: boolean; localidad: string | null; provincia: string | null; codigo_postal: string | null }

async function google<T>(env: Env, path: string, init: RequestInit & { campos?: string } = {}): Promise<T> {
  if (!env.GOOGLE_MAPS_API_KEY) throw new HttpError(503, 'Falta conectar Google Maps (GOOGLE_MAPS_API_KEY): la dirección se puede cargar a mano, sin validar.');
  const res = await fetch(`${PLACES(env)}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GOOGLE_MAPS_API_KEY, ...(init.campos ? { 'x-goog-fieldmask': init.campos } : {}) },
  });
  if (!res.ok) {
    const detalle = await res.text().catch(() => '');
    throw new HttpError(502, `Google Maps no respondió bien (${res.status}). ${detalle.slice(0, 200)}`.trim());
  }
  return res.json() as Promise<T>;
}

// Lo que sugiere Google mientras se escribe (direcciones de la Argentina).
export async function sugerencias(env: Env, texto: string, sesion?: string): Promise<Sugerencia[]> {
  const q = texto.trim();
  if (q.length < 3) return [];
  const r = await google<{ suggestions?: Array<{ placePrediction?: { placeId: string; text?: { text: string }; structuredFormat?: { mainText?: { text: string }; secondaryText?: { text: string } } } }> }>(
    env, '/places:autocomplete', { method: 'POST', body: JSON.stringify({ input: q.slice(0, 200), languageCode: 'es', includedRegionCodes: ['ar'], ...(sesion ? { sessionToken: sesion } : {}) }) });
  return (r.suggestions ?? []).map((s) => s.placePrediction).filter((p): p is NonNullable<typeof p> => !!p?.placeId).slice(0, 6).map((p) => ({
    place_id: p.placeId, texto: p.text?.text ?? '', principal: p.structuredFormat?.mainText?.text ?? p.text?.text ?? '', secundario: p.structuredFormat?.secondaryText?.text ?? '',
  }));
}

// Los datos de un lugar de Google: la dirección como la escribe Google, coordenadas, localidad y si tiene altura.
export async function lugar(env: Env, placeId: string, sesion?: string): Promise<Lugar> {
  if (!/^[A-Za-z0-9_-]{10,300}$/.test(placeId)) throw new HttpError(400, 'Lugar de Google Maps inválido.');
  const r = await google<{ id?: string; formattedAddress?: string; location?: { latitude: number; longitude: number }; types?: string[];
    addressComponents?: Array<{ longText?: string; shortText?: string; types?: string[] }> }>(
    env, `/places/${encodeURIComponent(placeId)}?languageCode=es${sesion ? `&sessionToken=${encodeURIComponent(sesion)}` : ''}`,
    { campos: 'id,formattedAddress,location,types,addressComponents' });
  const comp = (t: string) => r.addressComponents?.find((c) => c.types?.includes(t))?.longText ?? null;
  const tipos = r.types ?? [];
  return {
    place_id: r.id ?? placeId,
    direccion: r.formattedAddress ?? '',
    // Solo calle y altura («Nicaragua 1651»), para guardarla en partes (los destinos de Recorridos).
    calle: [comp('route'), comp('street_number')].filter(Boolean).join(' ') || null,
    lat: r.location?.latitude ?? null, lng: r.location?.longitude ?? null,
    // Con altura: Google la ubica en un número de la calle (o es un edificio o local puntual), no en una calle, barrio o ciudad.
    precisa: !!comp('street_number') || tipos.some((t) => ['street_address', 'premise', 'subpremise'].includes(t)),
    localidad: comp('locality') ?? comp('administrative_area_level_2') ?? comp('sublocality'),
    provincia: comp('administrative_area_level_1'),
    codigo_postal: comp('postal_code'),
  };
}

export const linkMaps = (d: { direccion: string; place_id: string | null }) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(d.direccion)}${d.place_id ? `&query_place_id=${encodeURIComponent(d.place_id)}` : ''}`;

// ---------- Productos del pedido ----------

// `talle`, `grupo`, `producto`: una prenda en varios talles (talles.ts). Se reparte talle por talle (cuántos de cada talle
// van a cada lugar), pero la pantalla los muestra juntos bajo el nombre del producto.
export interface ProductoReparto { clave: string; nombre: string; codigo: string | null; total: number | null; talle?: string | null; grupo?: string | null; producto?: string | null }

// Los renglones del pedido, cada uno con su clave: el código (o el nombre) y, si se repite, el número de vez.
export async function productosDelPedido(db: D1Database, orderId: number): Promise<ProductoReparto[]> {
  const { results } = await db.prepare(`SELECT li.code, COALESCE(pr.name, li.name, li.description, li.code, 'Producto') AS name, li.quantity, li.talle, li.grupo_talle
    FROM line_items li LEFT JOIN products pr ON pr.code = li.code WHERE li.record_id = ? ORDER BY li.position`).bind(orderId)
    .all<{ code: string | null; name: string; quantity: number | null; talle: string | null; grupo_talle: string | null }>();
  const vistas = new Map<string, number>();
  return results.map((r) => {
    const base = (r.code?.trim() || r.name.trim()).toUpperCase();
    const n = (vistas.get(base) ?? 0) + 1;
    vistas.set(base, n);
    return { clave: n === 1 ? base : `${base}#${n}`, nombre: r.name, codigo: r.code, total: r.quantity == null ? null : Number(r.quantity),
      ...(r.grupo_talle ? { talle: r.talle, grupo: r.grupo_talle, producto: nombreSinTalle(r.name) } : {}) };
  });
}

// ---------- Lo guardado ----------

interface FilaDireccion { id: number; position: number; direccion: string; detalle: string | null; observaciones: string | null; place_id: string | null; lat: number | null; lng: number | null;
  precisa: number; localidad: string | null; provincia: string | null; codigo_postal: string | null; retira: string | null; user_id: number | null; updated_at: string;
  fecha: string | null;                                   // el día en que se entrega en este lugar (NULL: el del artículo en ClickUp)
  hecho_at: string | null; hecho_por: number | null; hecho_chofer: string | null;   // cuándo se entregó acá y quién lo marcó
  nombre: string | null;                                  // cómo se llama ese lugar («Central», «Sucursal Santa Fe»)
  contacto: string | null; horario: string | null;        // quién recibe (nombre y teléfono) y en qué horario
  obs_user_id: number | null; obs_at: string | null;      // quién escribió la anotación de ese lugar (`observaciones`) y cuándo
  dividida_de: number | null; motivo: string | null; dividida_por: number | null; dividida_at: string | null }   // una entrega dividida desde el Cronograma

// El nombre de la base de Formas donde retira el cliente (si la sacaron de la configuración, la dirección que quedó guardada).
const nombreRetira = (bases: Base[], d: { retira: string | null; direccion: string }) => (d.retira ? bases.find((b) => b.id === d.retira)?.nombre ?? d.direccion : null);
const textoRetira = (nombre: string) => `Retira en Formas: ${nombre}`;

export async function direccionesDe(env: Env, orderId: number) {
  const db = env.DB;
  const pedido = await getRow(db, orderId, 'order');
  const [dirs, cants] = await db.batch([
    db.prepare('SELECT * FROM entrega_direcciones WHERE record_id = ? ORDER BY position, id').bind(orderId),
    db.prepare('SELECT c.direccion_id, c.clave, c.cantidad FROM entrega_cantidades c JOIN entrega_direcciones d ON d.id = c.direccion_id WHERE d.record_id = ?').bind(orderId),
  ]);
  const { bases } = await cronogramaConfig(db);
  const filasDir = dirs.results as unknown as FilaDireccion[];
  const autores = new Map((filasDir.some((d) => d.obs_user_id) ? (await db.prepare('SELECT id, name FROM users WHERE id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(filasDir.map((d) => d.obs_user_id).filter(Boolean))).all<{ id: number; name: string }>()).results : []).map((u) => [u.id, u.name]));
  const direcciones = filasDir.map((d) => ({ ...d, precisa: !!d.precisa, validada: !!d.place_id, maps: linkMaps(d),
    retira_nombre: nombreRetira(bases, d), obs_por: d.obs_user_id ? autores.get(d.obs_user_id) ?? null : null }));
  const cantidades = cants.results as Array<{ direccion_id: number; clave: string; cantidad: number }>;
  const productos = await productosDelPedido(db, orderId);
  const varias = direcciones.length > 1;
  // Cuánto de cada producto ya está repartido y cuánto queda (con una sola dirección, todo va ahí).
  const reparto = productos.map((p) => {
    const asignado = varias ? cantidades.filter((c) => c.clave === p.clave).reduce((s, c) => s + c.cantidad, 0) : p.total ?? 0;
    return { ...p, asignado, quedan: p.total == null ? null : Math.max(0, p.total - asignado) };
  });
  // Sugerencia para la primera carga (hay que confirmarla con Google): la del pedido de venta de Finnegans y, si no, la de la
  // empresa del pedido.
  // La de Finnegans, si Google Maps ya la ubicó (entregasFin.ts, ubicarEntregas), viene con su lugar: se usa con un toque y
  // queda validada, con el piso o depto que traía el texto en el detalle.
  let sugerida: string | null = null;
  let sugeridaDe: 'finnegans' | 'empresa' | null = null;
  let sugeridaLugar: { place_id: string; direccion: string; detalle: string | null; texto: string } | null = null;
  if (!direcciones.length) {
    const props = JSON.parse(pedido.props) as Record<string, unknown>;
    const f = await db.prepare('SELECT direccion, place_id, direccion_google, detalle FROM direcciones_finnegans WHERE record_id = ?').bind(orderId)
      .first<{ direccion: string | null; place_id: string | null; direccion_google: string | null; detalle: string | null }>();
    const fin = f?.direccion ?? (typeof props.direccion_entrega_finnegans === 'string' ? props.direccion_entrega_finnegans : null);
    if (fin?.trim()) { sugerida = fin.trim(); sugeridaDe = 'finnegans'; }
    if (f?.place_id && f.direccion_google) { sugerida = f.direccion_google; sugeridaLugar = { place_id: f.place_id, direccion: f.direccion_google, detalle: f.detalle, texto: f.direccion! }; }
  }
  if (!direcciones.length && !sugerida) {
    const emp = await db.prepare(`SELECT json_extract(r.props, '$.address') AS calle, json_extract(r.props, '$.city') AS ciudad, json_extract(r.props, '$.state') AS prov
      FROM associations a JOIN records r ON r.id = a.to_id AND r.archived = 0 WHERE a.from_id = ? AND a.to_type = 'company' ORDER BY a.is_primary DESC LIMIT 1`)
      .bind(orderId).first<{ calle: string | null; ciudad: string | null; prov: string | null }>();
    if (emp?.calle) { sugerida = [emp.calle, emp.ciudad, emp.prov].filter(Boolean).join(', '); sugeridaDe = 'empresa'; }
  }
  return {
    pedido: pedido.name, direcciones, cantidades, productos: reparto, varias, sugerida, sugerida_de: sugeridaDe, sugerida_lugar: sugeridaLugar, maps: mapsConfigurado(env),
    sin_repartir: varias ? reparto.filter((p) => (p.quedan ?? 0) > 0).length : 0,
    // Dónde puede retirar el cliente: las direcciones de Formas (las bases del cronograma).
    bases: bases.map((b) => ({ id: b.id, nombre: b.nombre, direccion: b.direccion })),
  };
}

// ---------- Guardar ----------

// `retira`: el id de una base de Formas (lo retira el cliente ahí); entonces no hace falta ni dirección ni place_id.
// `observaciones`: lo que tiene que saber el chofer al llegar; si no viene, queda la que tenía esa dirección.
// `nombre`: cómo se llama ese lugar («Central», «Sucursal Santa Fe»); si no viene, queda el que tenía.
// `contacto` (quién recibe, con su teléfono) y `horario` (en qué horario reciben): los que muestra el aviso de las próximas
// entregas (avisosEntrega.ts) y la ruta del chofer; si no vienen, quedan los que tenía.
export interface DireccionInput { id?: number; place_id?: string | null; direccion?: string; detalle?: string | null; observaciones?: string | null; retira?: string | null; nombre?: string | null; contacto?: string | null; horario?: string | null }
export interface GuardarInput { direcciones: DireccionInput[]; cantidades?: Array<{ direccion: number; clave: string; cantidad: number }>; sesion?: string }

const redondo = (n: number) => Math.round(n * 1000) / 1000;
const cant = (n: number) => n.toLocaleString('es-AR', { maximumFractionDigits: 2 });

// Reemplaza las direcciones del pedido (y el reparto) de una vez: o queda todo bien, o no cambia nada.
// En `cantidades`, `direccion` es la posición de la dirección en la lista que se manda.
export async function guardarDirecciones(env: Env, ctx: Ctx, orderId: number, b: GuardarInput) {
  const db = env.DB;
  await getRow(db, orderId, 'order');
  const lista = (b.direcciones ?? []).slice(0, 30);
  if ((b.direcciones ?? []).length > 30) throw new HttpError(400, 'Hasta 30 direcciones por pedido.');
  const actuales = new Map((await db.prepare('SELECT * FROM entrega_direcciones WHERE record_id = ?').bind(orderId).all<FilaDireccion>()).results.map((d) => [d.id, d]));

  // Cada dirección: con place_id, la arma Google (se valida acá, no en la pantalla); sin place_id, la escrita, sin validar.
  // Retira en Formas: la dirección es la de esa base (la pone el servidor, no la pantalla).
  const { bases } = await cronogramaConfig(db);
  const nuevas: Array<Omit<FilaDireccion, 'id' | 'position' | 'user_id' | 'updated_at' | 'nombre' | 'contacto' | 'horario' | 'obs_user_id' | 'obs_at' | 'fecha' | 'hecho_at' | 'hecho_por' | 'hecho_chofer'
    | 'dividida_de' | 'motivo' | 'dividida_por' | 'dividida_at'>> = [];
  // El nombre del lugar y de quién es su anotación, en el mismo orden que `nuevas`. La anotación queda a nombre de quien
  // la escribió o la cambió; si no se tocó, sigue con el autor que tenía.
  // `previa`: la dirección que ya estaba (si la fila viene con su id): conserva su id, su fecha y si ya se entregó, así
  // cambiar el reparto o una anotación no pierde lo que hizo Logística con ese lugar.
  const extras: Array<{ nombre: string | null; contacto: string | null; horario: string | null; obs_user_id: number | null; obs_at: string | null; previa: FilaDireccion | null }> = [];
  const ahora = now();
  const texto_ = (v: string | null | undefined, antes: string | null | undefined, max: number) => (v === undefined ? antes ?? null : v?.toString().replace(/\s+/g, ' ').trim().slice(0, max) || null);
  for (const [i, d] of lista.entries()) {
    const detalle = d.detalle?.toString().trim().slice(0, 300) || null;
    const previa = d.id != null ? actuales.get(Number(d.id)) : undefined;
    const observaciones = d.observaciones === undefined ? previa?.observaciones ?? null : d.observaciones?.toString().trim().slice(0, 500) || null;
    const mismaObs = (previa?.observaciones ?? null) === observaciones;
    extras.push({ nombre: d.nombre === undefined ? previa?.nombre ?? null : d.nombre?.toString().trim().slice(0, 80) || null,
      contacto: texto_(d.contacto, previa?.contacto, 160), horario: texto_(d.horario, previa?.horario, 120),
      obs_user_id: !observaciones ? null : mismaObs ? previa?.obs_user_id ?? null : ctx.user.id, obs_at: !observaciones ? null : mismaObs ? previa?.obs_at ?? null : ahora,
      previa: previa && !extras.some((x) => x.previa?.id === previa.id) ? previa : null });
    if (d.retira) {
      const base = bases.find((x) => x.id === d.retira);
      if (!base) throw new HttpError(400, `No hay una dirección de Formas «${d.retira}» para retirar.`);
      nuevas.push({ direccion: base.direccion, detalle, observaciones, place_id: null, lat: null, lng: null, precisa: 0, localidad: null, provincia: null, codigo_postal: null, retira: base.id });
    } else if (d.place_id) {
      // Si es la misma que ya estaba validada, no hace falta volver a preguntarle a Google.
      if (previa?.place_id === d.place_id) { nuevas.push({ ...previa, detalle, observaciones, retira: null }); continue; }
      const l = await lugar(env, d.place_id, b.sesion);
      if (!l.direccion) throw new HttpError(400, `Google Maps no encontró la dirección ${i + 1}.`);
      nuevas.push({ direccion: l.direccion, detalle, observaciones, place_id: l.place_id, lat: l.lat, lng: l.lng, precisa: l.precisa ? 1 : 0, localidad: l.localidad, provincia: l.provincia, codigo_postal: l.codigo_postal, retira: null });
    } else {
      const texto = d.direccion?.toString().trim().slice(0, 300) ?? '';
      if (texto.length < 5) throw new HttpError(400, `Falta la dirección ${lista.length > 1 ? `${i + 1} ` : ''}(calle, número y localidad).`);
      nuevas.push({ direccion: texto, detalle, observaciones, place_id: null, lat: null, lng: null, precisa: 0, localidad: null, provincia: null, codigo_postal: null, retira: null });
    }
  }
  // Una entrega dividida desde el Cronograma (cronograma.ts, dividirEntrega) va al mismo lugar que otra, en otro día: no es
  // una dirección repetida.
  const dividida = (i: number) => !!extras[i].previa?.dividida_de;
  const repetida = nuevas.findIndex((d, i) => !dividida(i) && nuevas.findIndex((x, j) => !dividida(j) && ((x.retira && x.retira === d.retira && x.detalle === d.detalle) || (x.place_id && x.place_id === d.place_id && x.detalle === d.detalle)
    || (!x.place_id && !x.retira && !d.retira && x.direccion.toLowerCase() === d.direccion.toLowerCase() && x.detalle === d.detalle))) !== i);
  if (repetida >= 0) throw new HttpError(400, `La dirección ${repetida + 1} está repetida: si van dos entregas al mismo lugar, aclaralo en el detalle (piso, sector…).`);

  // El reparto (solo con varias direcciones): ningún producto puede repartir más de lo que tiene el pedido.
  const productos = await productosDelPedido(db, orderId);
  const filas: Array<{ direccion: number; clave: string; cantidad: number }> = [];
  if (nuevas.length > 1) {
    for (const c of b.cantidades ?? []) {
      const q = redondo(Number(c.cantidad));
      if (!Number.isFinite(q) || q < 0) throw new HttpError(400, 'Las cantidades tienen que ser números positivos.');
      if (q === 0) continue;
      if (!Number.isInteger(c.direccion) || c.direccion < 0 || c.direccion >= nuevas.length) throw new HttpError(400, 'Cantidad para una dirección que no está.');
      const p = productos.find((x) => x.clave === c.clave);
      if (!p) throw new HttpError(400, `El producto ${c.clave} no está en el pedido.`);
      filas.push({ direccion: c.direccion, clave: p.clave, cantidad: q });
    }
    for (const p of productos) {
      const suma = redondo(filas.filter((f) => f.clave === p.clave).reduce((s, f) => s + f.cantidad, 0));
      if (p.total != null && suma > p.total) {
        throw new HttpError(400, `De «${p.nombre}» repartiste ${cant(suma)} y el pedido tiene ${cant(p.total)}: no se puede entregar más que lo pedido.`, { clave: p.clave });
      }
    }
  }

  // Todo junto: se borran las anteriores y se escriben las nuevas (con sus cantidades), en un solo lote.
  const ts = now();
  const stmts: D1PreparedStatement[] = [
    db.prepare('DELETE FROM entrega_cantidades WHERE direccion_id IN (SELECT id FROM entrega_direcciones WHERE record_id = ?)').bind(orderId),
    db.prepare('DELETE FROM entrega_direcciones WHERE record_id = ?').bind(orderId),
  ];
  const base = (await db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM entrega_direcciones').first<{ m: number }>())!.m + 1;
  // Cada dirección que ya estaba queda con su id (se borran y se vuelven a escribir en el mismo lote); las nuevas, con uno nuevo.
  const idDe = (i: number) => extras[i].previa?.id ?? base + i;
  nuevas.forEach((d, i) => {
    stmts.push(db.prepare(`INSERT INTO entrega_direcciones (id, record_id, position, direccion, detalle, observaciones, place_id, lat, lng, precisa, localidad, provincia, codigo_postal, retira, user_id, updated_at,
        nombre, obs_user_id, obs_at, fecha, hecho_at, hecho_por, hecho_chofer, dividida_de, motivo, dividida_por, dividida_at, contacto, horario)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(idDe(i), orderId, i, d.direccion, d.detalle, d.observaciones, d.place_id, d.lat, d.lng, d.precisa, d.localidad, d.provincia, d.codigo_postal, d.retira, ctx.user.id, ts,
      extras[i].nombre, extras[i].obs_user_id, extras[i].obs_at,
      extras[i].previa?.fecha ?? null, extras[i].previa?.hecho_at ?? null, extras[i].previa?.hecho_por ?? null, extras[i].previa?.hecho_chofer ?? null,
      extras[i].previa?.dividida_de ?? null, extras[i].previa?.motivo ?? null, extras[i].previa?.dividida_por ?? null, extras[i].previa?.dividida_at ?? null,
      extras[i].contacto, extras[i].horario));
  });
  for (const f of filas) stmts.push(db.prepare('INSERT INTO entrega_cantidades (direccion_id, clave, cantidad) VALUES (?, ?, ?)').bind(idDe(f.direccion), f.clave, f.cantidad));
  // El punto de Google va al mapa de la ruta del cronograma (geocodigos), salvo que alguien ya haya corrido el punto a mano.
  for (const d of nuevas) {
    if (d.place_id && d.lat != null && d.lng != null && claveDireccion(d.direccion)) {
      stmts.push(db.prepare(`INSERT INTO geocodigos (clave, direccion, lat, lng, ok, manual, at) VALUES (?, ?, ?, ?, 1, 0, ?)
        ON CONFLICT (clave) DO UPDATE SET lat = excluded.lat, lng = excluded.lng, ok = 1, at = excluded.at WHERE geocodigos.manual = 0`)
        .bind(claveDireccion(d.direccion), d.direccion, d.lat, d.lng, ts));
    }
  }
  await db.batch(stmts);

  // El resumen en el pedido (queda en el historial como cualquier cambio). Las que retira el cliente dicen dónde.
  const texto = (d: (typeof nuevas)[number]) => (d.retira ? textoRetira(nombreRetira(bases, d)!) : d.direccion);
  const resumen = !nuevas.length ? null : nuevas.length === 1 ? texto(nuevas[0]) : `${nuevas.length} direcciones: ${nuevas.map(texto).join(' · ')}`.slice(0, 500);
  await updateRecord(db, ctx, 'order', orderId, { direccion_entrega: resumen }, { system: true, strict: false });
  return direccionesDe(env, orderId);
}

// Desde la parada del cronograma: una sola dirección, escrita (queda sin validar, salvo que sea la misma que ya estaba).
// Si el pedido va a varias direcciones, se cambian en la tarjeta «Entrega» del pedido, donde está el reparto.
// `placeId`: la eligió de las sugerencias de Google (queda validada, con el punto de Google en el mapa).
// `extra`: el piso, depto, puerta o unidad (`detalle`) y las observaciones de entrega; sin `extra`, quedan las que tenía.
export async function direccionDesdeRuta(env: Env, ctx: Ctx, orderId: number, texto: string | null, placeId?: string | null, sesion?: string,
  extra: { detalle?: string | null; observaciones?: string | null } = {}) {
  const actuales = (await env.DB.prepare('SELECT id, direccion, detalle, observaciones, place_id, contacto, horario FROM entrega_direcciones WHERE record_id = ? ORDER BY position, id').bind(orderId)
    .all<{ id: number; direccion: string; detalle: string | null; observaciones: string | null; place_id: string | null; contacto: string | null; horario: string | null }>()).results;
  if (actuales.length > 1) throw new HttpError(409, 'Este pedido se entrega en varias direcciones: cambialas en la tarjeta «Entrega» del pedido.');
  const t = texto?.trim() ?? '';
  const detalle = extra.detalle === undefined ? actuales[0]?.detalle ?? null : extra.detalle;
  const observaciones = extra.observaciones === undefined ? actuales[0]?.observaciones ?? null : extra.observaciones;
  // Corregir la dirección no pierde quién recibe ni el horario.
  const recibe = { contacto: actuales[0]?.contacto ?? null, horario: actuales[0]?.horario ?? null };
  if (placeId) return guardarDirecciones(env, ctx, orderId, { sesion, direcciones: [{ place_id: placeId, direccion: t, detalle, observaciones, ...recibe }] });
  const misma = actuales[0] && actuales[0].direccion.trim().toLowerCase() === t.toLowerCase();
  return guardarDirecciones(env, ctx, orderId, {
    direcciones: !t ? [] : [misma ? { id: actuales[0].id, place_id: actuales[0].place_id, direccion: actuales[0].direccion, detalle, observaciones, ...recibe } : { direccion: t, detalle, observaciones, ...recibe }],
  });
}

// Las direcciones guardadas de varios pedidos (para la ruta del cronograma), en orden. `retira`: la base de Formas donde lo
// retira el cliente (no es una parada del recorrido).
// `nombre`: cómo se llama el lugar; `observaciones_por`: quién escribió su anotación; `cantidades`: con varias direcciones,
// cuánto de cada producto (por su clave) va a esa.
export interface DireccionPedido { id: number; direccion: string; detalle: string | null; observaciones: string | null; lat: number | null; lng: number | null; validada: boolean; retira: string | null;
  contacto: string | null; horario: string | null;   // quién recibe (nombre y teléfono) y en qué horario
  nombre: string | null; observaciones_por: string | null; cantidades: Map<string, number>;
  fecha: string | null; hecho_at: string | null; hecho_por: number | null;   // el día de este lugar (NULL: el del artículo) y si ya se entregó acá
  dividida_de: number | null; motivo: string | null }   // una entrega dividida (cronograma.ts, dividirEntrega): de cuál salió y por qué
export async function direccionesDePedidos(db: D1Database, ids: number[]) {
  const out = new Map<number, DireccionPedido[]>();
  if (!ids.length) return out;
  const [dirs, cants] = await db.batch([
    db.prepare(`SELECT d.id, d.record_id, d.direccion, d.detalle, d.observaciones, d.lat, d.lng, d.place_id, d.retira, d.nombre, d.contacto, d.horario, d.fecha, d.hecho_at, d.hecho_por, d.dividida_de, d.motivo, u.name AS observaciones_por FROM entrega_direcciones d
      LEFT JOIN users u ON u.id = d.obs_user_id WHERE d.record_id IN (SELECT value FROM json_each(?)) ORDER BY d.record_id, d.position, d.id`).bind(JSON.stringify(ids)),
    db.prepare(`SELECT c.direccion_id, c.clave, c.cantidad FROM entrega_cantidades c JOIN entrega_direcciones d ON d.id = c.direccion_id
      WHERE d.record_id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids)),
  ]);
  const results = dirs.results as Array<{ id: number; record_id: number; direccion: string; detalle: string | null; observaciones: string | null; lat: number | null; lng: number | null; place_id: string | null;
    retira: string | null; nombre: string | null; contacto: string | null; horario: string | null; observaciones_por: string | null; fecha: string | null; hecho_at: string | null; hecho_por: number | null; dividida_de: number | null; motivo: string | null }>;
  const porDir = new Map<number, Map<string, number>>();
  for (const c of cants.results as Array<{ direccion_id: number; clave: string; cantidad: number }>) { const m = porDir.get(c.direccion_id) ?? new Map<string, number>(); m.set(c.clave, c.cantidad); porDir.set(c.direccion_id, m); }
  for (const r of results) {
    const l = out.get(r.record_id) ?? [];
    l.push({ id: r.id, direccion: r.direccion, detalle: r.detalle, observaciones: r.observaciones, lat: r.lat, lng: r.lng, validada: !!r.place_id, retira: r.retira,
      nombre: r.nombre, contacto: r.contacto, horario: r.horario, observaciones_por: r.observaciones_por, cantidades: porDir.get(r.id) ?? new Map(), fecha: r.fecha, hecho_at: r.hecho_at, hecho_por: r.hecho_por,
      dividida_de: r.dividida_de, motivo: r.motivo });
    out.set(r.record_id, l);
  }
  return out;
}

// Qué producto del reparto es cada artículo de ClickUp de un pedido (por la tarea atada a su renglón, productos.ts): con eso
// la ruta sabe cuánto de cada artículo va a cada dirección. Los renglones sin tarea atada no entran.
export async function clavesDeTareas(db: D1Database, ids: number[]) {
  const out = new Map<string, string>();
  if (!ids.length) return out;
  const { results } = await db.prepare(`SELECT li.record_id, li.code, COALESCE(pr.name, li.name, li.description, li.code, 'Producto') AS name, li.clickup_task
    FROM line_items li LEFT JOIN products pr ON pr.code = li.code WHERE li.record_id IN (SELECT value FROM json_each(?)) ORDER BY li.record_id, li.position`).bind(JSON.stringify(ids))
    .all<{ record_id: number; code: string | null; name: string; clickup_task: string | null }>();
  // La misma clave que productosDelPedido: el código (o el nombre) y, si se repite en el pedido, el número de vez.
  const vistas = new Map<string, number>();
  for (const r of results) {
    const base = (r.code?.trim() || r.name.trim()).toUpperCase();
    const k = `${r.record_id}|${base}`, n = (vistas.get(k) ?? 0) + 1;
    vistas.set(k, n);
    if (r.clickup_task) out.set(r.clickup_task, n === 1 ? base : `${base}#${n}`);
  }
  return out;
}
