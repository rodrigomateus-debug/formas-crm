import { Hono, type Context } from 'hono';
import type { Ctx, Env } from './env';
import { HttpError, now } from './env';
import { newToken, requireRole, sha256 } from './auth';
import { likeContiene, likeEmpieza } from './like';
import { Meta } from './meta';
import { visiblePipelineIds } from './pipelines';
import { sinTildes } from './records';
import { anotarFalla } from './errores';
import { cabecerasReintento, conReintentos, esSobrecargaD1, Sobrecarga } from './sobrecarga';
import { comercialDe, diaArg, elegirMail, guardarPdf, recibirCotizacion } from './cotizaciones';
import { DatoMalo, leerCotizacion, sinContacto } from './cotizacionesCalc';

// Lo que usa STP (la plataforma de formas.shop) para que las cotizaciones entren solas al Hub. La guía para quien la
// integra está en docs/STP-API.md. Cuatro rutas, con una clave propia (`fstp_…`) que no abre nada más:
//   GET  /hooks/stp/negocios?comercial=<mail>&buscar=<texto>   los negocios abiertos de esa comercial: número, nombre, cliente, empresa y link
//   POST /hooks/stp/cotizaciones                               una cotización nueva o cambiada
//   POST /hooks/stp/cotizaciones/<id>/pdf                      el PDF que se generó de esa cotización
//   GET  /hooks/stp/cotizaciones/<id>                          en qué negocio quedó, con su link
// Es de afuera: lo mínimo de datos (nada de montos, teléfonos ni mails), errores sin detalle interno, un freno por conexión
// y un registro de lo que manda sin datos del cliente. Las claves se crean, apagan y prenden en Configuración → Integraciones.

export const STP_POR_MINUTO = 120;
const MAX_CUERPO = 200_000;
const MAX_PDF = 15_000_000;
const POR_PAGINA = 20;
const RECHAZO_DIAS = 30;
const PRUEBAS = 100, PRUEBA_DIAS = 7, PRUEBA_LARGO = 20_000;

type Clave = { id: number; nombre: string; prueba: number };
type App = { Bindings: Env; Variables: { clave: Clave; llego?: { cuerpo: string | null; largo: number } } };
export const stpHook = new Hono<App>();

const error = (c: Context<App>, status: 400 | 401 | 404 | 409 | 413 | 429 | 500, codigo: string, mensaje: string, extra: Record<string, unknown> = {}) =>
  c.json({ ok: false, codigo, error: mensaje, ...extra }, status, status === 429 ? cabecerasReintento() : undefined);

async function anotarUso(env: Env, claveId: number, que: 'consultas' | 'cotizaciones' | 'pdfs' | 'rechazos') {
  const ts = now();
  await env.DB.prepare(`INSERT INTO stp_uso (dia, clave_id, ${que}, ultimo_at) VALUES (?, ?, 1, ?) ON CONFLICT(dia, clave_id) DO UPDATE SET ${que} = ${que} + 1, ultimo_at = excluded.ultimo_at`)
    .bind(diaArg(), claveId, ts).run().catch(() => undefined);
}

// Lo que se anota de un rechazo, para que un administrador vea por qué (/stp/rechazos): nada de lo que traía la cotización.
// Los textos de DatoMalo son fijos (dicen qué campo, no qué valor). `reintenta`: la tienda lo tiene que volver a mandar sola.
function motivoDe(e: unknown) {
  if (e instanceof DatoMalo) return { estado: 400, error: e.message, campo: e.campo, reintenta: false };
  if (e instanceof Sobrecarga || esSobrecargaD1(e)) return { estado: 429, error: 'El Hub estaba ocupado.', reintenta: true };
  if (e instanceof HttpError && e.status === 409) return { estado: 409, error: 'Estaba entrando dos veces a la vez.', reintenta: true };
  if (e instanceof HttpError && e.status === 429) return { estado: 429, error: 'Se llegó al tope de PDF por día.', reintenta: true };
  return { estado: 500, error: 'Falló el Hub al guardarla. El detalle está en Salud del Hub.', reintenta: true };
}
const GRANDE = { estado: 413, error: 'La cotización es demasiado grande (pasa de 200 KB).', reintenta: false };
const corto = (v: unknown, max: number) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) || null : null);

stpHook.onError((e, c) => {
  if (e instanceof Sobrecarga || esSobrecargaD1(e)) return error(c, 429, 'ocupado', 'El Hub está ocupado. Volvé a mandarlo en un minuto.');
  if (e instanceof DatoMalo) return error(c, 400, 'dato_invalido', e.message, { campo: e.campo });
  if (e instanceof HttpError && e.status === 409) return error(c, 409, 'repetida', 'Esa cotización está entrando dos veces a la vez. Volvé a mandarla.');
  if (e instanceof HttpError && e.status === 429) return error(c, 429, 'demasiados_pdf', 'Se llegó al tope de PDF por día. Volvé a mandarlo mañana.');
  console.error('stp', e);
  c.executionCtx.waitUntil(anotarFalla(c.env.DB, e, { origen: 'servidor', ruta: c.req.path, metodo: c.req.method, usuarioId: null }));
  return error(c, 500, 'interno', 'No se pudo procesar. Volvé a intentar en unos minutos.');
});

stpHook.use('*', async (c, next) => {
  c.header('cache-control', 'no-store');
  // Antes de mirar la clave: así probar claves al azar tampoco ocupa la base. Sin freno disponible, sigue.
  const ip = c.req.header('cf-connecting-ip') ?? '';
  const libre = await c.env.FRENO_STP?.limit({ key: `stp:${ip}` }).then((r) => r.success, () => true) ?? true;
  if (!libre) return error(c, 429, 'demasiados_pedidos', `Son más de ${STP_POR_MINUTO} pedidos por minuto. Esperá un minuto.`);
  const token = /^Bearer\s+(fstp_\w+)$/.exec(c.req.header('authorization') ?? '')?.[1];
  const clave = token ? await conReintentos(async () => c.env.DB.prepare('SELECT id, nombre, prueba FROM stp_claves WHERE clave_hash = ? AND activa = 1').bind(await sha256(token)).first<Clave>()) : null;
  if (!clave) return error(c, 401, 'clave_invalida', 'Falta la clave, no es correcta o está apagada.');
  c.set('clave', clave);
  await next();
});

// Lo que llega con la clave de prueba, con lo que se le contestó (también los errores): es para revisar con quien integra la tienda
// que venga bien. Lo ven solo los administradores (/stp/pruebas). Con la clave de verdad no se guarda el cuerpo.
stpHook.use('/cotizaciones/*', async (c, next) => {
  await next();
  const clave = c.get('clave');
  if (!clave.prueba || c.req.method !== 'POST') return;
  const llego = c.get('llego'), estado = c.res.status, ruta = c.req.path.replace('/hooks/stp', '').slice(0, 200);
  const respuesta = (await c.res.clone().text()).slice(0, PRUEBA_LARGO), db = c.env.DB;
  c.executionCtx.waitUntil(db.batch([
    db.prepare('INSERT INTO stp_pruebas (clave_id, at, ruta, estado, cuerpo, largo, respuesta) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(clave.id, now(), ruta, estado, llego?.cuerpo?.slice(0, PRUEBA_LARGO) ?? null, llego?.largo ?? null, respuesta),
    db.prepare('DELETE FROM stp_pruebas WHERE id <= (SELECT id FROM stp_pruebas ORDER BY id DESC LIMIT 1 OFFSET ?)').bind(PRUEBAS),
  ]).catch(() => undefined));
});

const pruebasDesde = () => new Date(Date.now() - PRUEBA_DIAS * 86400_000).toISOString();
export const limpiarPruebasStp = (db: D1Database) => db.prepare('DELETE FROM stp_pruebas WHERE at < ?').bind(pruebasDesde()).run();

const urlNegocio = (env: Env, id: number | null) => (id == null ? null : `${(env.APP_URL ?? 'https://hub.formas.ar').replace(/\/$/, '')}/deals/${id}`);

// Con la clave de prueba: negocios inventados, para armar y probar todo sin ver ni tocar nada de verdad.
const DE_PRUEBA = [
  { numero: 900000001, nombre: 'Botellas para fin de año', cliente: 'Café del Puerto', empresa: 'Café del Puerto S.R.L.' },
  { numero: 900000002, nombre: 'Mochilas para ingreso de personal', cliente: 'Estudio Los Álamos', empresa: 'Estudio Los Álamos' },
  { numero: 900000003, nombre: 'Kit de bienvenida', cliente: 'Marina Suárez', empresa: null }, // solo un contacto, sin empresa
  { numero: 900000004, nombre: 'Cuadernos y lapiceras', cliente: null, empresa: null },
];

// Para completar «Razón Social» en la tienda: la razón social de la empresa del negocio y, si no está cargada, su nombre. Es solo
// de empresas (`cliente` puede ser un contacto). Si adentro hay un teléfono o un mail, no se manda nada: iría a parar al PDF.
const empresaDe = (v: string | null) => { const s = sinContacto(v); return s && !s.includes('···') ? s : null; };

stpHook.get('/negocios', async (c) => {
  const clave = c.get('clave');
  const mail = (c.req.query('comercial') ?? '').trim().toLowerCase().slice(0, 200);
  const buscar = (c.req.query('buscar') ?? '').trim().slice(0, 100);
  const pagina = Math.min(Math.max(Number.parseInt(c.req.query('pagina') ?? '1', 10) || 1, 1), 50);
  if (!mail) throw new DatoMalo('comercial', 'Falta «comercial» (el mail de la comercial en la tienda).');
  c.executionCtx.waitUntil(anotarUso(c.env, clave.id, 'consultas'));
  if (clave.prueba) {
    if (mail.startsWith('desconocida@')) return error(c, 404, 'comercial_desconocida', 'Ese mail no es de una persona del Hub.');
    const t = sinTildes(buscar);
    const todos = DE_PRUEBA.filter((d) => !t || String(d.numero).startsWith(t) || sinTildes(`${d.nombre} ${d.cliente ?? ''}`).includes(t));
    return c.json({ ok: true, prueba: true, negocios: pagina === 1 ? todos.map((d) => ({ ...d, url: urlNegocio(c.env, d.numero) })) : [], pagina, hay_mas: false });
  }
  return conReintentos(async () => {
    const db = c.env.DB;
    const user = await comercialDe(c.env, mail);
    if (!user) return error(c, 404, 'comercial_desconocida', 'Ese mail no es de una persona del Hub.');
    const pipes = await visiblePipelineIds(new Meta(db), user);
    const cond: string[] = [], binds: unknown[] = [];
    if (pipes) { cond.push('r.pipeline_id IN (SELECT value FROM json_each(?))'); binds.push(JSON.stringify(pipes)); }
    if (buscar) {
      const partes = ['r.busqueda LIKE ?', `EXISTS (SELECT 1 FROM associations a JOIN records e ON e.id = a.to_id AND e.archived = 0
        WHERE a.from_id = r.id AND a.to_type IN ('company', 'contact') AND e.busqueda LIKE ?)`];
      binds.push(likeContiene(sinTildes(buscar)), likeContiene(sinTildes(buscar)));
      if (/^\d+$/.test(buscar)) { partes.push('CAST(r.id AS TEXT) LIKE ?'); binds.push(likeEmpieza(buscar)); }
      cond.push(`(${partes.join(' OR ')})`);
    }
    const { results } = await db.prepare(`SELECT r.id, r.name,
        COALESCE((SELECT e.name FROM associations a JOIN records e ON e.id = a.to_id AND e.archived = 0 WHERE a.from_id = r.id AND a.to_type = 'company' ORDER BY a.is_primary DESC, a.to_id LIMIT 1),
          (SELECT e.name FROM associations a JOIN records e ON e.id = a.to_id AND e.archived = 0 WHERE a.from_id = r.id AND a.to_type = 'contact' ORDER BY a.to_id LIMIT 1)) AS cliente,
        (SELECT COALESCE(NULLIF(TRIM(json_extract(e.props, '$.razon_social')), ''), e.name) FROM associations a JOIN records e ON e.id = a.to_id AND e.archived = 0
          WHERE a.from_id = r.id AND a.to_type = 'company' ORDER BY a.is_primary DESC, a.to_id LIMIT 1) AS empresa
      FROM records r JOIN stages s ON s.id = r.stage_id AND s.is_closed = 0
      WHERE r.object_type = 'deal' AND r.archived = 0 AND r.owner_id = ? ${cond.map((x) => `AND ${x}`).join(' ')}
      ORDER BY COALESCE(r.last_activity_at, r.created_at) DESC, r.id DESC LIMIT ? OFFSET ?`)
      .bind(user.id, ...binds, POR_PAGINA + 1, (pagina - 1) * POR_PAGINA).all<{ id: number; name: string; cliente: string | null; empresa: string | null }>();
    return c.json({
      ok: true, negocios: results.slice(0, POR_PAGINA).map((r) => ({ numero: r.id, nombre: sinContacto(r.name) || 'Negocio sin nombre', cliente: sinContacto(r.cliente) || null, empresa: empresaDe(r.empresa), url: urlNegocio(c.env, r.id) })),
      pagina, hay_mas: results.length > POR_PAGINA,
    });
  });
});

stpHook.post('/cotizaciones', async (c) => {
  const clave = c.get('clave'), env = c.env;
  let ref: Record<string, unknown> = {};
  const rechazar = (motivo: Record<string, unknown>) =>
    c.executionCtx.waitUntil(Promise.all([anotarUso(env, clave.id, 'rechazos'), clave.prueba ? undefined : registrar(env, ref, motivo, false)]));
  const muyGrande = () => { rechazar(GRANDE); return error(c, 413, 'muy_grande', 'La cotización es demasiado grande.'); };
  try {
    if (Number(c.req.header('content-length') ?? 0) > MAX_CUERPO) return muyGrande();
    const crudo = await c.req.text();
    c.set('llego', { cuerpo: crudo, largo: crudo.length });
    if (crudo.length > MAX_CUERPO) return muyGrande();
    let cuerpo: unknown;
    try { cuerpo = JSON.parse(crudo); } catch { throw new DatoMalo('cuerpo', 'El cuerpo no es un JSON válido.'); }
    // Antes de validar: si algo viene mal, hay que saber de qué cotización era.
    const suelto = (cuerpo ?? {}) as Record<string, unknown>;
    ref = { cotizacion: corto(suelto.id, 100), numero: corto(suelto.numero, 40) };
    const cot = leerCotizacion(cuerpo, !!clave.prueba);
    // Lo que queda en el registro: qué cotización y qué negocio, sin cliente, productos ni precios.
    ref = { cotizacion: cot.id, numero: cot.numero, negocio: cot.negocio, productos: cot.productos.length, estado: cot.estado };
    if (clave.prueba) {
      c.executionCtx.waitUntil(anotarUso(env, clave.id, 'cotizaciones'));
      const vinculada = DE_PRUEBA.some((d) => d.numero === cot.negocio);
      return c.json({ ok: true, prueba: true, resultado: 'creada', version: 1, vinculada, negocio: vinculada ? cot.negocio : null, negocio_url: urlNegocio(env, vinculada ? cot.negocio : null) });
    }
    const r = await conReintentos(() => recibirCotizacion(env, cot));
    // Por qué no quedó en un negocio no se dice (no existe, o es de otra persona): STP no tiene que poder averiguarlo.
    const res = { resultado: r.resultado, version: r.version, vinculada: r.negocio != null, negocio: r.negocio, negocio_url: urlNegocio(env, r.negocio) };
    c.executionCtx.waitUntil(Promise.all([anotarUso(env, clave.id, 'cotizaciones'), registrar(env, ref, res, true)]));
    return c.json({ ok: true, ...res });
  } catch (e) {
    rechazar(motivoDe(e));
    throw e;
  }
});

// En qué negocio está hoy: la comercial lo puede haber elegido o cambiado en el Hub.
stpHook.get('/cotizaciones/:id', async (c) => {
  const clave = c.get('clave');
  c.executionCtx.waitUntil(anotarUso(c.env, clave.id, 'consultas'));
  if (clave.prueba) return c.json({ ok: true, prueba: true, vinculada: true, negocio: 900000001, negocio_url: urlNegocio(c.env, 900000001), pdf: true });
  const r = await conReintentos(() => c.env.DB.prepare(`SELECT d.id AS negocio, EXISTS (SELECT 1 FROM cotizacion_pdfs p WHERE p.cotizacion_id = c.id AND p.version = c.version) AS pdf
    FROM cotizaciones c LEFT JOIN records d ON d.id = c.deal_id AND d.archived = 0 WHERE c.stp_id = ?`).bind(c.req.param('id')).first<{ negocio: number | null; pdf: number }>());
  if (!r) return error(c, 404, 'cotizacion_desconocida', 'Esa cotización todavía no llegó al Hub.');
  return c.json({ ok: true, vinculada: r.negocio != null, negocio: r.negocio, negocio_url: urlNegocio(c.env, r.negocio), pdf: !!r.pdf });
});

// El cuerpo, cortando apenas se pasa: lo que dice content-length puede faltar o no ser cierto.
async function leerHasta(req: Request, max: number): Promise<Uint8Array<ArrayBuffer> | null> {
  const partes: Uint8Array[] = [];
  let n = 0;
  const lector = req.body?.getReader();
  while (lector) {
    const { done, value } = await lector.read();
    if (done) break;
    n += value.length;
    if (n > max) { await lector.cancel().catch(() => undefined); return null; }
    partes.push(value);
  }
  const todo = new Uint8Array(n);
  let i = 0;
  for (const p of partes) { todo.set(p, i); i += p.length; }
  return todo;
}

stpHook.post('/cotizaciones/:id/pdf', async (c) => {
  const clave = c.get('clave'), env = c.env, id = c.req.param('id');
  const ref = { pdf_de: id.slice(0, 100) };
  const anotar = (que: 'pdfs' | 'rechazos', res: unknown) =>
    c.executionCtx.waitUntil(Promise.all([anotarUso(env, clave.id, que), clave.prueba ? undefined : registrar(env, ref, res, que === 'pdfs')]));
  try {
    const bytes = Number(c.req.header('content-length') ?? 0) > MAX_PDF ? null : await leerHasta(c.req.raw, MAX_PDF);
    if (!bytes) { anotar('rechazos', { estado: 413, error: 'El PDF pasa de 15 MB.', reintenta: false }); return error(c, 413, 'muy_grande', 'El PDF pasa de 15 MB.'); }
    c.set('llego', { cuerpo: null, largo: bytes.length });
    // Por lo que es, no por lo que dice ser: después lo abre una persona desde el Hub.
    if (!new TextDecoder('latin1').decode(bytes.subarray(0, 5)).startsWith('%PDF-')) throw new DatoMalo('cuerpo', 'El cuerpo tiene que ser el archivo PDF, sin nada alrededor.');
    if (clave.prueba) { anotar('pdfs', null); return c.json({ ok: true, prueba: true, resultado: 'guardado', version: 1, negocio: 900000001, negocio_url: urlNegocio(env, 900000001) }); }
    const r = await guardarPdf(env, clave.id, id, bytes);
    if (!r) { anotar('rechazos', { estado: 404, error: 'Llegó el PDF antes que su cotización.', reintenta: false }); return error(c, 404, 'cotizacion_desconocida', 'Primero hay que mandar la cotización y después su PDF.'); }
    anotar('pdfs', r);
    return c.json({ ok: true, ...r, negocio_url: urlNegocio(env, r.negocio) });
  } catch (e) {
    anotar('rechazos', motivoDe(e));
    throw e;
  }
});

const registrar = (env: Env, payload: unknown, result: unknown, ok: boolean) =>
  env.DB.prepare("INSERT INTO inbound_log (source, payload, result, ok) VALUES ('stp', ?, ?, ?)").bind(JSON.stringify(payload), JSON.stringify(result), ok ? 1 : 0).run().catch(() => undefined);

stpHook.all('*', (c) => error(c, 404, 'no_existe', 'Esa dirección no existe.'));

// ---------- Configuración → Integraciones (administradores) ----------

export const stpConfigApi = new Hono<{ Bindings: Env; Variables: { ctx: Ctx } }>();

stpConfigApi.get('/stp/config', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const db = c.env.DB, desde = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
  const [claves, mails, sinPersona] = await db.batch([
    db.prepare(`SELECT k.id, k.nombre, k.prueba, k.activa, k.creada_at, MAX(u.ultimo_at) AS ultimo_uso,
        COALESCE(SUM(CASE WHEN u.dia >= ?1 THEN u.consultas END), 0) AS consultas, COALESCE(SUM(CASE WHEN u.dia >= ?1 THEN u.cotizaciones END), 0) AS cotizaciones,
        COALESCE(SUM(CASE WHEN u.dia >= ?1 THEN u.pdfs END), 0) AS pdfs,
        COALESCE(SUM(CASE WHEN u.dia >= ?1 THEN u.rechazos END), 0) AS rechazos
      FROM stp_claves k LEFT JOIN stp_uso u ON u.clave_id = k.id GROUP BY k.id ORDER BY k.id DESC`).bind(desde),
    db.prepare('SELECT mail, user_id FROM stp_mails ORDER BY mail'),
    db.prepare(`SELECT comercial_mail AS mail, COUNT(*) AS cotizaciones FROM cotizaciones c
      WHERE owner_id IS NULL OR (aplicada < version AND EXISTS (SELECT 1 FROM stp_mails s WHERE s.mail = c.comercial_mail)) GROUP BY comercial_mail ORDER BY 2 DESC LIMIT 100`),
  ]);
  return c.json({
    claves: (claves.results as Array<Record<string, unknown>>).map((k) => ({ ...k, prueba: !!k.prueba, activa: !!k.activa })),
    mails: mails.results, sin_persona: sinPersona.results,
  });
});

// Los últimos envíos de prueba, del más nuevo al más viejo.
stpConfigApi.get('/stp/pruebas', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const { results } = await c.env.DB.prepare('SELECT id, at, ruta, estado, cuerpo, largo, respuesta FROM stp_pruebas WHERE at >= ? ORDER BY id DESC LIMIT 30').bind(pruebasDesde())
    .all<{ id: number; at: string; ruta: string; estado: number; cuerpo: string | null; largo: number | null; respuesta: string }>();
  return c.json({ dias: PRUEBA_DIAS, envios: results.map((r) => ({ ...r, cortado: r.cuerpo != null && (r.largo ?? 0) > r.cuerpo.length })) });
});

// Lo que el Hub rechazó con la clave de verdad y por qué. Los reintentos de una misma cotización (o de su PDF) son un renglón, con
// el último motivo; `entro_at`: después entró bien, así que no hay nada que hacer. Lo que no trae id va suelto.
type Rechazo = { id: number; at: string; que: 'cotizacion' | 'pdf'; cotizacion: string | null; numero: string | null; estado: number | null; campo: string | null; motivo: string; reintenta: boolean; veces: number; entro_at: string | null };
stpConfigApi.get('/stp/rechazos', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const { results } = await c.env.DB.prepare("SELECT id, received_at, payload, result, ok FROM inbound_log WHERE source = 'stp' AND received_at >= ? ORDER BY received_at DESC, id DESC LIMIT 2000")
    .bind(new Date(Date.now() - RECHAZO_DIAS * 86400_000).toISOString()).all<{ id: number; received_at: string; payload: string; result: string | null; ok: number }>();
  const rechazos = new Map<string, Rechazo>(), entro = new Map<string, string>();
  for (const r of results) {
    const p = JSON.parse(r.payload) as Record<string, string | null>, res = JSON.parse(r.result ?? '{}') as Record<string, unknown>;
    const que = p.pdf_de != null ? 'pdf' : 'cotizacion', cotizacion = (que === 'pdf' ? p.pdf_de : p.cotizacion) ?? null;
    const k = cotizacion == null ? `suelto:${r.id}` : `${que}:${cotizacion}`;
    const ya = rechazos.get(k);
    // De la más nueva a la más vieja: el primer «ok» que aparece antes que un rechazo es posterior a él.
    if (r.ok) { if (!ya && !entro.has(k)) entro.set(k, r.received_at); continue; }
    if (ya) { ya.veces++; ya.numero ??= p.numero ?? null; continue; }
    rechazos.set(k, {
      id: r.id, at: r.received_at, que, cotizacion, numero: p.numero ?? null, estado: (res.estado as number) ?? null, campo: (res.campo as string) ?? null,
      motivo: String(res.error ?? 'Sin detalle.'), reintenta: !!res.reintenta, veces: 1, entro_at: entro.get(k) ?? null,
    });
  }
  return c.json({ dias: RECHAZO_DIAS, rechazos: [...rechazos.values()].slice(0, 50) });
});

// La clave se muestra una sola vez: se guarda solo su hash.
stpConfigApi.post('/stp/claves', async (c) => {
  const ctx = c.get('ctx');
  requireRole(ctx, 'admin');
  const b = await c.req.json<{ nombre?: string; prueba?: boolean }>().catch(() => ({} as { nombre?: string; prueba?: boolean }));
  const prueba = b.prueba ? 1 : 0;
  const nombre = String(b.nombre ?? '').trim().slice(0, 80) || (prueba ? 'De prueba' : 'formas.shop');
  const clave = `fstp_${prueba ? 'prueba_' : ''}${newToken().replace(/^fcrm_/, '').replace(/\W/g, '')}`;
  const r = await c.env.DB.prepare('INSERT INTO stp_claves (nombre, clave_hash, prueba, creada_por, creada_at) VALUES (?, ?, ?, ?, ?) RETURNING id')
    .bind(nombre, await sha256(clave), prueba, ctx.user.id, now()).first<{ id: number }>();
  return c.json({ id: r!.id, nombre, prueba: !!prueba, clave }, 201);
});

stpConfigApi.patch('/stp/claves/:id', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const b = await c.req.json<{ activa?: boolean }>().catch(() => ({} as { activa?: boolean }));
  if (typeof b.activa !== 'boolean') throw new HttpError(400, 'Pasá «activa»: true o false.');
  const r = await c.env.DB.prepare('UPDATE stp_claves SET activa = ? WHERE id = ? RETURNING id').bind(b.activa ? 1 : 0, Number(c.req.param('id'))).first();
  if (!r) throw new HttpError(404, 'No existe esa clave.');
  return c.json({ ok: true, activa: b.activa });
});

stpConfigApi.put('/stp/mails', async (c) => {
  const b = await c.req.json<{ mail?: string; user_id?: number }>().catch(() => ({} as { mail?: string; user_id?: number }));
  return c.json(await elegirMail(c.env, c.get('ctx'), String(b.mail ?? ''), Number(b.user_id)));
});
