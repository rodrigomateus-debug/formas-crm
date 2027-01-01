import { anotarError } from './errores';
import { fallaBoceteador } from './modelosIa';
import { aplicarObjetivos } from './objetivos';
import { aplicarVentas } from './ventasComparar';
import { aplicarRazones, type RazonFin } from './cambiosFinnegans';
import { revisarAnulados } from './anuladosFin';
import { aplicarAnulados, aplicarPedidos, avisoDeFinnegans, type PedidoFin } from './pedidosfin';
import { servirAdjuntoChofer } from './encargoAdjuntos';
import { formPermitido, MENSAJE_FRENO_FORM } from './frenoForm';
import { aplicarEntregas, ubicarEntregas } from './entregasFin';
import { Hono } from 'hono';
import { guiaDelChofer, hoyBsAs, marcarParada, pedidosDeParada, rutaDelChofer } from './cronograma';
import { anotarEvento, anotarMarca, conMedicion } from './rendimiento';
import type { Ctx, Env } from './env';
import { HttpError } from './env';
import { authenticate } from './auth';
import { applyBundle, findCompany, type Bundle } from './upsert';
import { cargarReferido, usuarioPorMail } from './referidos';
import { emailDomain, normDomain, normLinkedin, normPhone, splitName } from './records';
import { clickupStatus, limpiarRemitos, remitosPendientes, syncClickup } from './clickup';
import { FP_DEMO, finnegansState } from './finnegans';
import { anotarErrorPdf, completarId, NO_ESTA } from './facturaPdf';
import { gmailConfig, syncAll } from './gmail';
import { avisosConfig, correrAvisos } from './avisos';
import { avisarLoQueFalta } from './eosFalta';
import { mandarResumenes } from './eosMail';
import { servirFotoFirmada } from './avisosEntrega';
import { guardarComprasCliente, recalcularTodos } from './tipoCliente';
import { aplicarCompras, empresasParaCruce, guardarHistorico, historico } from './clientes';
import { refrescarFce } from './facturar';
import { aplicarSaldos, aplicarTotales } from './totales';
import { aplicarImagenes, cargarProductosPendientes } from './productos';
import { estadoOrdenesCompra, sincronizarOrdenesCompra } from './ordenescompra';
import { avisarVueltas, estadoMuestras, sincronizarMuestras } from './muestras';
import { estadoImportacion, importarMuestrasStudio } from './muestrasStudio';
import { aplicarCostosLogo } from './costoslogo';
import { driveConfig, guardarDriveConfig, probarDrive } from './drive';
import { guardarEvento } from './darwin';
import { cabecerasReintento, conReintentos, Sobrecarga } from './sobrecarga';
import { corregirPdv, esClaveParada, esClaveRuta, guardarRemito, itemsDe, leerPendientes, leerRemito, paraChofer, remitoPorId, type RemitoRow } from './remitos';

// Lo que entra solo: Darwin, prospección por LinkedIn, formularios web y cualquier integración con token.
// Todo queda en `inbound_log` para poder auditar qué llegó y qué se hizo.

type App = { Bindings: Env };
export const hooks = new Hono<App>();

async function log(env: Env, source: string, payload: unknown, result: unknown, ok: boolean) {
  await env.DB.prepare('INSERT INTO inbound_log (source, payload, result, ok) VALUES (?, ?, ?, ?)')
    .bind(source, JSON.stringify(payload).slice(0, 20000), JSON.stringify(result).slice(0, 5000), ok ? 1 : 0).run();
}

async function ownerFrom(env: Env, v: { owner_id?: unknown; owner_email?: unknown }) {
  if (v.owner_id) return Number(v.owner_id);
  if (v.owner_email) {
    const u = await env.DB.prepare('SELECT id FROM users WHERE email = ? AND active = 1').bind(String(v.owner_email)).first<{ id: number }>();
    return u?.id;
  }
  return undefined;
}

async function readBody(req: Request): Promise<Record<string, any>> {
  const type = req.headers.get('content-type') ?? '';
  if (type.includes('application/json')) return req.json();
  const form = await req.formData();
  return Object.fromEntries([...form.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : v.name]));
}

// Lo que llegó bien pero no alcanza para crear nada (por ejemplo, una conversación de Darwin sin WhatsApp ni mail):
// queda en el registro de entradas y se contesta 200, así la integración no lo cuenta como falla.
class Omitir extends Error {}

// `clave`: lo que identifica un envío (Darwin: la sesión y el tipo de pase). Si ya se procesó, no se vuelve a crear nada y
// se contesta lo mismo que la primera vez, con `repetido: true` (así se puede reenviar lo que falló sin miedo a duplicar).
// Si la base está sobrecargada se reintenta acá y, si sigue, se contesta 429 con Retry-After (sobrecarga.ts).
async function run(env: Env, req: Request, source: string, build: (body: Record<string, any>, ctx: Ctx) => Promise<Bundle>,
  clave?: (body: Record<string, any>) => string | null) {
  let body: Record<string, any> = {};
  try {
    // Las integraciones entran siempre con token propio (nunca por la sesión de Access ni el usuario de desarrollo).
    if (!/^Bearer fcrm_/.test(req.headers.get('authorization') ?? '') && !new URL(req.url).searchParams.get('token')) {
      throw new HttpError(401, 'Falta el token de integración (Authorization: Bearer fcrm_…).');
    }
    body = await readBody(req);
    const k = clave?.(body) ?? null;
    const result = await conReintentos(async () => {
      const auth = await authenticate(env, req);
      const ctx: Ctx = { ...auth, source: auth.source === 'crm' ? source : auth.source };
      if (k) {
        const ya = await env.DB.prepare('SELECT resultado FROM hooks_procesados WHERE source = ? AND clave = ?').bind(source, k).first<{ resultado: string }>();
        if (ya) return { ...(JSON.parse(ya.resultado) as Record<string, unknown>), repetido: true };
      }
      const r = await applyBundle(env.DB, ctx, await build(body, ctx));
      if (k) await env.DB.prepare('INSERT OR IGNORE INTO hooks_procesados (source, clave, resultado) VALUES (?, ?, ?)').bind(source, k, JSON.stringify(r)).run();
      return r;
    });
    await log(env, source, body, result, true).catch(() => {});
    return Response.json({ ok: true, ...result });
  } catch (e) {
    if (e instanceof Omitir) {
      await log(env, source, body, { omitido: e.message }, true).catch(() => {});
      return Response.json({ ok: true, omitido: e.message });
    }
    const status = e instanceof HttpError ? e.status : 500;
    await log(env, source, body, { error: (e as Error).message }, false).catch(() => {});
    return Response.json({ ok: false, error: (e as Error).message, ...(e instanceof Sobrecarga ? { reintentar: true } : {}) },
      { status, headers: e instanceof Sobrecarga ? cabecerasReintento() : undefined });
  }
}

// Genérico: { contact, company, deal, note, task, owner_id | owner_email }.
hooks.post('/bundle', (c) => run(c.env, c.req.raw, 'api', async (b) => ({ ...b, owner_id: await ownerFrom(c.env, b) } as Bundle)));

// Darwin (WhatsApp con IA). Reemplaza al workflow «Formas Publicitarias - Hubspot» de Darwin: cuando la IA le pasa la
// conversación a una vendedora (evento `session.forwarded`), un paso `http-request` manda el evento entero
// ({ data: {{data}} }) acá. Se arma igual que en HubSpot: negocio "Nombre - Producto - Cantidad - Darwin" en Formas Shop
// (Inbound) / Lead calificado, pero:
// - el contacto lleva su WhatsApp, nombre y mail (el que juntó la IA, nunca uno inventado); con WhatsApp o mail alcanza,
//   y sin ninguno de los dos no se crea nada (queda en el registro de entradas);
// - si la IA juntó la empresa (o el mail es corporativo), se crea la empresa con su dominio y queda asociada al contacto,
//   al negocio y a la nota;
// - propietario: la vendedora a la que se asignó (por mail, aunque en Darwin esté con otro dominio de Formas, o por nombre);
// - sin negocios repetidos cuando la misma conversación se califica y después se escala.
// También acepta campos planos (name, phone, email, company, …).
const DARWIN_INTERNAL = ['maru', 'eli', 'elizabeth', 'jorgelina', 'lucia', 'lucía', 'ciro', 'rodrigo', 'facundo', 'tomas', 'tomás'];
const MEDIUM: Record<string, string> = { instagram: 'Instagram DM', webchat: 'WebChat', messenger: 'Facebook Messenger', facebook: 'Facebook Messenger' };

// Darwin pone «nolastname» (y parecidos) cuando no sabe un dato: eso no es un dato.
const SIN_DATO = /^(no ?last ?name|no ?name|sin (apellido|nombre|empresa)|n\/?a|none|null|undefined|unknown|desconocid[oa]|-+|\.+)$/i;
const dato = (v: unknown) => { const s = String(v ?? '').trim(); return s && !SIN_DATO.test(s) ? s : ''; };
const mail = (v: unknown) => { const s = dato(v).toLowerCase(); return /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(s) ? s : ''; };
// «acme.com.ar» → «Acme» (como el alta automática de empresas por el mail).
const nombreDeDominio = (d: string) => d.charAt(0).toUpperCase() + d.split('.')[0].slice(1);

// La misma persona puede estar con otro dominio de Formas (lucia.senini@formas.ar en Darwin, @formaspublicitarias.com en el CRM).
async function ownerByEmailUser(env: Env, email?: unknown) {
  const local = String(email ?? '').toLowerCase().split('@')[0];
  if (!local || !String(email).includes('@')) return undefined;
  const u = await env.DB.prepare("SELECT id FROM users WHERE active = 1 AND lower(substr(email, 1, instr(email, '@'))) = ? ORDER BY id LIMIT 1")
    .bind(`${local}@`).first<{ id: number }>();
  return u?.id;
}

async function ownerByName(env: Env, name?: string) {
  if (!name) return undefined;
  const { results } = await env.DB.prepare('SELECT id, name FROM users WHERE active = 1').all<{ id: number; name: string }>();
  const norm = (x: string) => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  return results.find((u) => norm(name).startsWith(norm(u.name)))?.id;
}

// Un mismo pase de Darwin no se procesa dos veces: la sesión (sessionId) y el tipo de pase (calificada / escalada), para que
// reenviar un evento no repita la nota ni el negocio, pero una sesión calificada y después escalada siga sumando lo suyo.
// Sin sessionId (campos planos, pruebas a mano) se procesa siempre, como antes.
function claveDarwin(raw: Record<string, any>) {
  const d: Record<string, any> = raw.data ?? raw;
  const sesion = String(d.sessionId ?? raw.sessionId ?? raw.session_id ?? '').trim();
  if (!sesion) return null;
  return `${sesion}|${String(d.forwardType ?? raw.forwardType ?? raw.forward_type ?? '').trim().toLowerCase()}`;
}

hooks.post('/darwin', (c) => run(c.env, c.req.raw, 'darwin', async (raw) => {
  const d: Record<string, any> = raw.data ?? raw;
  const sf: Record<string, any> = d.smartFields ?? d.smart_fields ?? {};
  const src: Record<string, any> = d.source ?? {};
  const conversationId = d.conversationId ?? raw.conversation_id;
  // WhatsApp: el número de la conversación, solo si es de WhatsApp (en Instagram o el webchat el id del hilo no es un teléfono).
  const familia = String(d.channelFamily ?? d.channelType ?? '').toLowerCase();
  const esWhatsApp = !familia || familia.startsWith('wa');
  const phoneRaw = raw.phone ?? raw.telefono ?? raw.whatsapp ?? (esWhatsApp ? d.phoneNumber ?? (conversationId ? String(conversationId).split('-').pop() : undefined) : undefined);
  const phone = normPhone(phoneRaw) ? String(phoneRaw).replace(/[^\d+]/g, '') : undefined;
  const email = mail(raw.email ?? sf.email ?? sf.mail);
  if (!phone && !email) throw new Omitir('La conversación no trae WhatsApp ni mail: no se creó el contacto ni el negocio.');
  const assignee = d.forwardedToName ?? raw.owner_name;
  const assigneeEmail = d.forwardedToEmail ?? raw.owner_email;
  const owner = (await ownerFrom(c.env, { owner_id: raw.owner_id, owner_email: assigneeEmail }))
    ?? (await ownerByEmailUser(c.env, assigneeEmail)) ?? (await ownerByName(c.env, assignee));
  // Nombre: el que juntó la IA, salvo que sea el de alguien de Formas; si no, el título de la conversación.
  const internal = (n: string) => !n || DARWIN_INTERNAL.includes(n.toLowerCase().split(/\s+/)[0]) || (assignee && n.toLowerCase() === String(assignee).toLowerCase());
  const candidates = [sf.name, raw.name, raw.nombre, d.conversationTitle].map(dato);
  const name = candidates.find((n) => n && !internal(n) && !/^\+?\d[\d\s-]+$/.test(n)) ?? '';
  const apellido = dato(raw.lastname ?? sf.last_name ?? sf.apellido);
  const parts = apellido ? splitName(name, apellido) : splitName(undefined, undefined, name);
  // Empresa: la que juntó la IA y, de dominio, el del mail si es corporativo (o el que venga).
  const empresa = dato(raw.company ?? raw.empresa ?? sf.company ?? sf.empresa);
  const dominioDado = normDomain(dato(raw.company_domain ?? raw.dominio ?? sf.website ?? sf.dominio));
  const dominio = (dominioDado?.includes('.') ? dominioDado : null) ?? emailDomain(email);
  const producto = sf.producto ?? raw.producto ?? raw.product ?? '';
  const cantidad = sf.cantidad ?? raw.cantidad ?? raw.quantity ?? '';
  const prellenado = sf.anuncio_prellenado;
  const utmSource = src.utmSource ?? raw.utm_source ?? raw.origen ?? (prellenado ? 'META_ADS' : 'Orgánico');
  const utmCampaign = src.utmCampaign ?? raw.utm_campaign ?? raw.campaign ?? (prellenado ? `Anuncio sin referral - ${prellenado}` : 'Directo');
  const canal = MEDIUM[String(src.utmMedium ?? '').toLowerCase()] ?? 'Contacto por Whatsapp';
  const url = raw.conversation_url ?? (conversationId ? `https://app.getdarwin.ai/agent/1986/conversations/all/${conversationId}` : undefined);
  const summary = d.summary ?? raw.summary;
  return {
    owner_id: owner,
    contact: {
      ...parts, mobilephone: phone, email: email || undefined, company: empresa || undefined,
      origen_del_contacto: canal, origen_de_la_conversacion: 'Darwin', prospect_source: utmSource, campaign_name: utmCampaign,
    },
    company: empresa || dominio ? { name: empresa || nombreDeDominio(dominio!), domain: dominio ?? undefined } : undefined,
    deal: {
      dealname: raw.dealname ?? [name || phone || email, producto, cantidad === '' ? '0' : cantidad, 'Darwin'].join(' - '),
      pipeline: raw.pipeline ?? 'default',
      dealstage: raw.dealstage ?? 'appointmentscheduled',
      estado_del_negocio: 'Nuevo',
      producto, cantidad: cantidad === '' ? undefined : String(cantidad),
      origen_del_negocio: canal,
      origen_del_prospecto: utmSource,
      origen_de_la_campana: utmCampaign,
      link_a_darwin: url,
      dedupe_open: raw.dedupe_open !== false,
    },
    note: summary ? `Resumen de Darwin${d.forwardType ? ` (${d.forwardType})` : ''}:\n${summary}` : undefined,
  };
}, claveDarwin));

// Darwin → actividad diaria (darwin.ts, docs/DARWIN.md § 4): el workflow «Formas Shop → CRM: actividad» manda cada evento de
// las conversaciones (abierta, respondida, pasada a una vendedora, analizada, cerrada). Solo se guarda: el resumen del día lo
// arma el CRM a la madrugada. Con el mismo token tipo «Darwin».
hooks.post('/darwin/evento', async (c) => {
  let body: Record<string, any> = {};
  try {
    if (!/^Bearer fcrm_/.test(c.req.header('authorization') ?? '') && !c.req.query('token')) throw new HttpError(401, 'Falta el token de integración (Authorization: Bearer fcrm_…).');
    body = await readBody(c.req.raw);
    const r = await conReintentos(async () => {
      await authenticate(c.env, c.req.raw);
      return guardarEvento(c.env, body);
    });
    return c.json({ ok: true, ...r });
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    await log(c.env, 'darwin-evento', body, { error: (e as Error).message }, false).catch(() => {});
    if (e instanceof Sobrecarga) return c.json({ ok: false, error: e.message, reintentar: true }, 429, cabecerasReintento());
    return c.json({ ok: false, error: (e as Error).message }, status as 400);
  }
});

// La IA del Boceteador falló: queda en Salud del Hub. Va sin clave (el Boceteador no guarda ninguna del Hub), y por eso no
// acepta texto libre (fallaBoceteador) y anotarError junta las repetidas en un solo renglón, sin escribir cada una.
hooks.post('/boceteador-ia', async (c) => {
  if (!(await formPermitido(c.env.FRENO_FORM, `boceteador:${c.req.header('cf-connecting-ip') ?? 'sin-ip'}`))) return c.json({ ok: false, error: 'Muchos avisos seguidos.' }, 429);
  const mensaje = fallaBoceteador(await c.req.json().catch(() => null));
  if (!mensaje) return c.json({ ok: false, error: 'Aviso no reconocido.' }, 400);
  await anotarError(c.env.DB, { origen: 'servidor', mensaje, ruta: '/boceteador/ia' });
  return c.json({ ok: true });
});

// Prospección por LinkedIn (reemplaza al Zap): HeyReach u otra herramienta manda el lead directo.
// Deduplica por la URL del perfil (el Zap creaba el mismo perfil varias veces) y separa bien nombre y apellido.
// Acepta el lead plano o dentro de `lead`, en camelCase o snake_case.
hooks.post('/linkedin', (c) => run(c.env, c.req.raw, 'linkedin', async (raw, ctx) => {
  const b: Record<string, any> = { ...raw, ...(raw.lead ?? {}), ...(raw.contact ?? {}) };
  const pick = (...keys: string[]) => keys.map((k) => b[k]).find((v) => v != null && v !== '');
  const url = pick('linkedin_url', 'linkedinUrl', 'profile_url', 'profileUrl', 'linkedin', 'url');
  if (!normLinkedin(url) && !pick('email', 'emailAddress', 'email_address')) throw new HttpError(400, 'Falta la URL del perfil de LinkedIn (o un email).');
  const name = splitName(pick('firstname', 'first_name', 'firstName'), pick('lastname', 'last_name', 'lastName'), pick('full_name', 'fullName', 'name'));
  const company = pick('company', 'company_name', 'companyName');
  const message = pick('message', 'message_text', 'messageText', 'reply', 'lastMessage');
  const owner = (await ownerFrom(c.env, b)) ?? ctx.user.id;
  // Si la empresa ya está en el CRM, se asocia; si no, queda como texto (no se crea una empresa por cada lead).
  const existing = company ? await findCompany(c.env.DB, { name: company }) : null;
  return {
    owner_id: owner,
    contact: {
      ...name, linkedin_url: url, email: pick('email', 'emailAddress', 'email_address'), jobtitle: pick('jobtitle', 'position', 'headline', 'title'),
      company, city: pick('city', 'location'), origen_del_contacto: 'Linkedin', prospect_source: 'LinkedIn', campaign_name: pick('campaign_name', 'campaignName', 'campaign') ?? 'Outbound',
      tipo_de_origen: 'Prospección', estado_de_lead___outbound: 'Nuevo', outbound_lead_status: 'New', lifecyclestage: 'lead',
    },
    company: existing ? { name: existing.name } : undefined,
    activity: message ? { type: 'note', subject: 'Mensaje de LinkedIn', body: String(message) } : undefined,
  };
}));

// Referidos del Workspace de Formas Shop (pedido de Rodrigo del 17/11/2026, en lugar de HubSpot): el pedido de referidos
// post-entrega del tablero manda cada referido con teléfono o mail. Entra con un token de integración (Configuración →
// Integraciones, guardado como CRM_TOKEN en Pages). Cuerpo:
//   { clave, owner_email, cargado_por, nota, referido: { nombre, empresa, contacto }, referidor: { nombre, pdvs } }
// `clave` hace que reintentar no duplique: si ya está, devuelve lo que se creó la primera vez. Ver referidos.ts.
hooks.post('/referidos', async (c) => {
  let body: Record<string, any> = {};
  try {
    if (!/^Bearer fcrm_/.test(c.req.header('authorization') ?? '')) throw new HttpError(401, 'Falta el token de integración (Authorization: Bearer fcrm_…).');
    const auth = await authenticate(c.env, c.req.raw);
    const ctx: Ctx = { ...auth, source: auth.source === 'crm' ? 'tablero' : auth.source, sourceDetail: 'Pedido de referidos' };
    if (ctx.user.role === 'viewer') throw new HttpError(403, 'El token es de un usuario de solo lectura.');
    body = await c.req.json();
    const owner = await usuarioPorMail(c.env.DB, body.owner_email);
    const result = await cargarReferido(c.env.DB, ctx, {
      clave: body.clave, referido: body.referido ?? {}, referidor: body.referidor ?? {}, nota: body.nota,
      owner_id: owner?.id ?? null, cargado_por: body.cargado_por, origen: 'tablero',
    });
    await log(c.env, 'referidos', body, result, true);
    return c.json({ ok: true, ...result });
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    await log(c.env, 'referidos', body, { error: (e as Error).message }, false).catch(() => {});
    return c.json({ ok: false, error: (e as Error).message }, status as 400);
  }
});

// Formularios web (catálogo, ruleta de eventos, contacto). Público: sin token, con trampa anti-bots
// (campo `_gotcha` vacío) y configuración por formulario en settings (clave `form:<slug>`).
hooks.options('/form/:slug', () => new Response(null, { headers: cors() }));
// Para la tarea que baja los PDF de las facturas (scripts/facturas-pdf.mjs, en GitHub): qué facturas faltan y dónde dejarlas.
async function adminToken(env: Env, req: Request) {
  if (!/^Bearer fcrm_/.test(req.headers.get('authorization') ?? '')) throw new HttpError(401, 'Falta el token de integración (Authorization: Bearer fcrm_…).');
  const ctx = await authenticate(env, req);
  if (ctx.user.role !== 'admin') throw new HttpError(403, 'El token tiene que ser de un administrador.');
  return ctx;
}
hooks.get('/facturas/pendientes', async (c) => {
  await adminToken(c.env, c.req.raw);
  const limit = Math.min(Math.max(Number(c.req.query('limit')) || 50, 1), 200);
  const { results } = await c.env.DB.prepare("SELECT id, record_id, name, source_ref, meta FROM files WHERE kind = 'factura' AND source = 'finnegans' AND data IS NULL ORDER BY id LIMIT ?").bind(limit).all<{ id: number; record_id: number; name: string; source_ref: string; meta: string }>();
  const total = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM files WHERE kind = 'factura' AND source = 'finnegans' AND data IS NULL").first<{ n: number }>();
  c.header('x-total', String(total?.n ?? results.length));
  // Las de FP DEMO no tienen CAE y el sincronizador de facturas no las mira: su número interno se completa acá, una vez (si
  // Finnegans no la encuentra queda el motivo en el pedido, y «Volver a buscar» lo intenta de nuevo).
  let consultas = 0;
  for (const f of results) {
    const m = JSON.parse(f.meta || '{}');
    if (m.empresa !== FP_DEMO || m.transaccion_id || m.pdf_error || consultas >= 5) continue;
    consultas++;
    try {
      const con = await completarId(c.env, f);
      f.meta = JSON.stringify(con);
      if (!con.transaccion_id) await anotarErrorPdf(c.env.DB, f.id, NO_ESTA);
    } catch (e) { console.error('PDF de factura: número interno', f.id, (e as Error).message); }
  }
  return c.json(results.map((f) => { const m = JSON.parse(f.meta || '{}'); return { id: f.id, name: f.name, transaccion_id: m.transaccion_id, empresa: m.empresa, numero: m.numero }; }));
});
// La tarea no pudo bajar una: el pedido lo dice, en vez de seguir «en camino».
hooks.post('/facturas/:id/pdf-error', async (c) => {
  await adminToken(c.env, c.req.raw);
  const { motivo } = await c.req.json<{ motivo?: string }>().catch(() => ({ motivo: undefined }));
  if (!motivo?.trim()) throw new HttpError(400, 'Falta el motivo.');
  if (!(await anotarErrorPdf(c.env.DB, Number(c.req.param('id')), motivo.trim()))) throw new HttpError(404, 'No hay una factura sin PDF con ese id.');
  return c.json({ ok: true });
});
// Estado de las conexiones de los pedidos (lo mismo que Configuración → Integraciones), para revisarlo con un token.
hooks.get('/pedidos/estado', async (c) => {
  await adminToken(c.env, c.req.raw);
  const pend = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM files WHERE kind = 'factura' AND data IS NULL").first<{ n: number }>();
  return c.json({
    clickup: { configured: !!c.env.CLICKUP_TOKEN, ...(await clickupStatus(c.env.DB)) },
    finnegans: { configured: !!(c.env.FINNEGANS_CLIENT_ID && c.env.FINNEGANS_CLIENT_SECRET), ...(await finnegansState(c.env.DB)), pdf_pendientes: pend?.n ?? 0 },
  });
});
// Lo mismo que «Revisar todo» de Configuración → Integraciones, para usarlo con token (por ejemplo, después de dar de
// alta vendedoras, para que los pedidos que ya entraron queden con la suya).
hooks.post('/pedidos/revisar', async (c) => {
  await adminToken(c.env, c.req.raw);
  // `modo`: «abiertos» repasa solo lo que está en curso (clickup.ts) y «seguir» continúa con lo que quedó anotado, para
  // no esperar al cron (scripts/revisar-clickup.mjs). Sin modo, la lectura completa de siempre.
  const modo = ((await c.req.json<{ modo?: string }>().catch(() => ({}))) as { modo?: string }).modo;
  return c.json(await syncClickup(c.env, modo === 'abiertos' ? { abiertos: true } : modo === 'seguir' ? {} : { full: true }));
});
// Gmail con token de administrador (lo mismo que Configuración → Integraciones → «Mails (Gmail)»): ver el estado,
// cambiar la configuración (prender, qué bandejas) y leer ahora.
hooks.get('/gmail', async (c) => {
  await adminToken(c.env, c.req.raw);
  const { results } = await c.env.DB.prepare("SELECT key, json_remove(value, '$.cola') AS value FROM settings WHERE key LIKE 'gmail_state:%' OR key = 'gmail_last_run'").all<{ key: string; value: string }>();
  return c.json({ config: await gmailConfig(c.env.DB), has_credentials: !!c.env.GOOGLE_SA_JSON,
    state: Object.fromEntries(results.map((r) => [r.key.replace('gmail_state:', ''), JSON.parse(r.value)])) });
});
hooks.put('/gmail', async (c) => {
  await adminToken(c.env, c.req.raw);
  const cfg = { ...(await gmailConfig(c.env.DB)), ...(await c.req.json()) };
  await c.env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('gmail', ?)").bind(JSON.stringify(cfg)).run();
  return c.json(cfg);
});
hooks.post('/gmail/sync', async (c) => {
  await adminToken(c.env, c.req.raw);
  return c.json(await syncAll(c.env));
});
// Compras de clientes desde Finnegans (scripts/clientes.mjs, cada noche): empresas para cruzar, histórico de facturas
// anterior a Finnegans y el resultado. Todo con token de administrador.
hooks.get('/clientes/empresas', async (c) => {
  await adminToken(c.env, c.req.raw);
  return c.json(await empresasParaCruce(c.env.DB));
});
hooks.get('/clientes/historico', async (c) => {
  await adminToken(c.env, c.req.raw);
  return c.json(await historico(c.env.DB));
});
hooks.put('/clientes/historico', async (c) => {
  await adminToken(c.env, c.req.raw);
  return c.json(await guardarHistorico(c.env.DB, (await c.req.json<{ rows: never[] }>()).rows));
});
// Cada compra, para el tipo de cliente de los pedidos (tipoCliente.ts): se cargan por período y después se recalculan de a 300.
hooks.put('/clientes/compras', async (c) => {
  await adminToken(c.env, c.req.raw);
  return c.json(await guardarComprasCliente(c.env.DB, await c.req.json()));
});
hooks.post('/clientes/tipos', async (c) => {
  await adminToken(c.env, c.req.raw);
  return c.json(await recalcularTodos(c.env.DB, Number((await c.req.json<{ despues?: number }>()).despues) || 0));
});
hooks.post('/clientes/aplicar', async (c) => {
  await adminToken(c.env, c.req.raw);
  return c.json(await aplicarCompras(c.env, await c.req.json()));
});
hooks.get('/clientes/estado', async (c) => {
  await adminToken(c.env, c.req.raw);
  const r = await c.env.DB.prepare("SELECT value FROM settings WHERE key = 'clientes_estado'").first<{ value: string }>();
  return c.json(r ? JSON.parse(r.value) : null);
});

// Aviso de Finnegans cuando se crea, cambia o anula un pedido de venta (pedidosfin.ts). Finnegans llama a esta dirección
// sin poder mandar un token en la cabecera: la llave va en la dirección (Configuración la genera; settings
// `finnegans_webhook_key`). Todo lo que llega queda en el registro de entradas.
hooks.all('/finnegans/:key', async (c) => {
  const key = (await c.env.DB.prepare("SELECT value FROM settings WHERE key = 'finnegans_webhook_key'").first<{ value: string }>())?.value;
  if (!key || c.req.param('key') !== key) throw new HttpError(404, 'No existe.');
  const cuerpo = (await c.req.text()).slice(0, 20_000);
  // Finnegans manda un token suyo en la dirección (?access_token=…) y otro en el cuerpo: son credenciales, no se guardan.
  const sinTokens = (t: string) => t.replace(/(access_token=)[^&\s"]+/gi, '$1…').replace(/("(?:token|access_token)"\s*:\s*")[^"]*"/gi, '$1…"');
  const texto = sinTokens(`${c.req.method} ${new URL(c.req.url).search}\n${cuerpo}`);
  let result: unknown;
  let ok = 1;
  try { result = await avisoDeFinnegans(c.env, cuerpo); } catch (e) { ok = 0; result = { error: (e as Error).message }; }
  await c.env.DB.prepare('INSERT INTO inbound_log (source, payload, result, ok) VALUES (?, ?, ?, ?)').bind('finnegans', texto, JSON.stringify(result), ok).run();
  return c.json({ ok: true });
});

// Total sin IVA de cada pedido (scripts/pedidos-totales.mjs): {totales: {"PEDVTASTP - 31277": 123456.78, …}}.
hooks.post('/pedidos/totales', async (c) => {
  await adminToken(c.env, c.req.raw);
  const body = await c.req.json<Parameters<typeof aplicarTotales>[1] & { pedidos?: Record<string, PedidoFin>; anulados?: string[]; entregas?: Record<string, string | null>; razones?: Record<string, RazonFin>; objetivos?: unknown; ventas?: unknown; rango?: { desde: string; hasta: string } }>();
  // Primero los pedidos nuevos de Finnegans (pedidosfin.ts): así reciben su total y su vendedora en la misma pasada.
  const pedidos = body.pedidos && typeof body.pedidos === 'object' ? await aplicarPedidos(c.env, body.pedidos) : undefined;
  // Y los que se anularon en Finnegans pasan a «Anulado».
  const anulados = Array.isArray(body.anulados) ? await aplicarAnulados(c.env, body.anulados.map(String)) : undefined;
  // Los anulados no están en el informe: los del Hub que no vinieron se consultan, por si el aviso de Finnegans no llegó (anuladosFin.ts).
  const control = body.rango ? await revisarAnulados(c.env, Object.keys(body.totales ?? {}), String(body.rango.desde), String(body.rango.hasta))
    .catch((e) => { console.error('anulados: control', (e as Error).message); return undefined; }) : undefined;
  // La dirección de entrega de cada pedido (entregasFin.ts): después de los nuevos, así ya la tienen.
  // Y unas cuantas, ubicadas en Google Maps (las que quedan, en la próxima pasada).
  const entregas = body.entregas ? { ...(await aplicarEntregas(c.env.DB, body.entregas)), google: await ubicarEntregas(c.env, 15) } : undefined;
  // La razón social y el CUIT de cada pedido, por si los cambiaron en Finnegans (cambiosFinnegans.ts): después de los nuevos.
  const razones = body.razones && typeof body.razones === 'object' ? await aplicarRazones(c.env, body.razones) : undefined;
  // Los objetivos de venta de cada unidad por mes (objetivos.ts), para la pestaña «Plata» de Prioridades.
  const objetivos = body.objetivos ? await aplicarObjetivos(c.env.DB, body.objetivos) : undefined;
  // La venta de cada unidad por día (ventasComparar.ts), para comparar con el año anterior en «Plata».
  const ventas = body.ventas ? await aplicarVentas(c.env.DB, body.ventas) : undefined;
  return c.json({ ...(await aplicarTotales(c.env, body)), ...(pedidos ? { nuevos: { ...pedidos, ...(anulados ?? {}) } } : {}), ...(entregas ? { entregas } : {}), ...(razones ? { razones } : {}), ...(objetivos ? { objetivos } : {}), ...(ventas ? { ventas } : {}), ...(control ? { control_anulados: control } : {}) });
});
hooks.get('/pedidos/totales', async (c) => {
  await adminToken(c.env, c.req.raw);
  const r = await c.env.DB.prepare("SELECT value FROM settings WHERE key = 'totales_pedidos'").first<{ value: string }>();
  return c.json(r ? JSON.parse(r.value) : null);
});

// Saldo pendiente de cada pedido (scripts/pedidos-totales.mjs): las filas del informe de composición de saldos de
// Finnegans, {filas: [{ie, doc, desc, importe, vto}], completo: true}.
hooks.post('/pedidos/saldos', async (c) => {
  await adminToken(c.env, c.req.raw);
  return c.json(await aplicarSaldos(c.env, await c.req.json()));
});
hooks.get('/pedidos/saldos', async (c) => {
  await adminToken(c.env, c.req.raw);
  const r = await c.env.DB.prepare("SELECT value FROM settings WHERE key = 'saldos_pedidos'").first<{ value: string }>();
  return c.json(r ? JSON.parse(r.value) : null);
});

// Productos de los pedidos que todavía no se leyeron (para las miniaturas de las tarjetas): una tanda por llamada,
// la que entre en el tope de consultas. Devuelve cuántos leyó y cuántos quedan.
hooks.post('/productos/pendientes', async (c) => {
  await adminToken(c.env, c.req.raw);
  return c.json(await cargarProductosPendientes(c.env, Math.min(Math.max(Number(c.req.query('limit')) || 25, 1), 50)));
});

// Las órdenes de compra de Finnegans de los últimos días (por defecto 30; la primera vez, 120), del informe
// ANALISISORDENESCOMPRA (ordenescompra.ts). Devuelve solo cantidades.
hooks.post('/ordenes-compra/sincronizar', async (c) => {
  await adminToken(c.env, c.req.raw);
  const dias = Number(c.req.query('dias')) || undefined;
  return c.json(await sincronizarOrdenesCompra(c.env, { dias }));
});

// Órdenes de compra leídas de Finnegans (ordenescompra.ts): cuántas y cómo salió la última lectura. Solo cantidades.
hooks.get('/ordenes-compra/estado', async (c) => {
  await adminToken(c.env, c.req.raw);
  return c.json(await estadoOrdenesCompra(c.env.DB));
});

// Las muestras de Finnegans (muestras.ts): OC activas que dicen «muestra» y no tienen pedido, de los últimos días (por
// defecto 7; la primera vez, 30). Devuelve solo cantidades.
hooks.post('/muestras/sincronizar', async (c) => {
  await adminToken(c.env, c.req.raw);
  const dias = Number(c.req.query('dias')) || undefined;
  return c.json(await sincronizarMuestras(c.env, { dias }));
});
// Importar lo de Formas Studio (muestrasStudio.ts, workflow importar-muestras-studio.yml): de a tandas de hasta 200. Se puede
// repetir sin duplicar. Devuelve solo cantidades.
hooks.post('/muestras/importar-studio', async (c) => {
  await adminToken(c.env, c.req.raw);
  return c.json(await importarMuestrasStudio(c.env, await c.req.json()));
});
hooks.get('/muestras/importar-studio', async (c) => {
  await adminToken(c.env, c.req.raw);
  return c.json(await estadoImportacion(c.env.DB));
});
// El aviso de las muestras con más de 30 días en el cliente (corre solo a las 9:30 de los días hábiles). Devuelve cuántos avisó.
hooks.post('/muestras/avisar', async (c) => {
  await adminToken(c.env, c.req.raw);
  return c.json({ avisadas: await avisarVueltas(c.env.DB) });
});
hooks.get('/muestras/estado', async (c) => {
  await adminToken(c.env, c.req.raw);
  return c.json(await estadoMuestras(c.env.DB));
});

// Remitos de los pedidos entregados que todavía no tienen (los que suben a los artículos en ClickUp): una tanda por
// llamada; devuelve cuántos revisó, cuántos encontró y cuántos quedan.
hooks.post('/pedidos/remitos/pendientes', async (c) => {
  await adminToken(c.env, c.req.raw);
  return c.json(await remitosPendientes(c.env, Math.min(Math.max(Number(c.req.query('limit')) || 20, 1), 40)));
});

// Lee una tanda de remitos sin leer (lo mismo que hace el cron), con token de administrador.
hooks.post('/remitos/leer', async (c) => {
  await adminToken(c.env, c.req.raw);
  return c.json(await leerPendientes(c.env, undefined, Math.min(Math.max(Number(c.req.query('limit')) || 4, 1), 6)));
});

// ---------- App del chofer (web/chofer, remitos.ts) ----------
// Va por /hooks porque esta ruta no pasa por el login de Cloudflare Access: cada chofer entra con su link personal
// (/hooks/chofer/#t=fcrm_…, un token tipo «chofer» que solo sirve para esto). La app se compila aparte a dist/chofer.
async function chofer(env: Env, req: Request) {
  return authenticate(env, req, undefined, { chofer: true });
}
// Entrar con el código (pedido de Rodrigo del 13/11/2026): el chofer escribe una vez los 8 números que le pasó Logística
// y la app se queda con su link, como si lo hubiera abierto. Para que nadie pruebe códigos al azar: hasta 10 intentos
// errados por conexión cada 15 minutos y 300 en total por hora; pasado eso, hay que esperar.
const MAX_INTENTOS_IP = 10, MAX_INTENTOS = 300;
hooks.post('/chofer/api/entrar', async (c) => {
  const db = c.env.DB;
  const ip = c.req.header('cf-connecting-ip') ?? 'sin-ip';
  const ahora = Date.now();
  await db.prepare('DELETE FROM chofer_intentos WHERE at < ?').bind(ahora - 3600_000).run();
  const n = await db.prepare('SELECT COALESCE(SUM(ip = ? AND at > ?), 0) AS ip, COUNT(*) AS total FROM chofer_intentos').bind(ip, ahora - 900_000)
    .first<{ ip: number; total: number }>();
  if ((n?.ip ?? 0) >= MAX_INTENTOS_IP || (n?.total ?? 0) >= MAX_INTENTOS) throw new HttpError(429, 'Probaste muchas veces con un código que no es. Esperá unos minutos y volvé a probar, o pedile tu código a Logística.');
  const { codigo } = await c.req.json<{ codigo?: unknown }>().catch(() => ({ codigo: '' }));
  const limpio = String(codigo ?? '').replace(/\D/g, '');
  const t = limpio.length === 8 ? await db.prepare("SELECT name, chofer_token FROM api_tokens WHERE codigo = ? AND source = 'chofer' AND revoked = 0 AND chofer_token IS NOT NULL")
    .bind(limpio).first<{ name: string; chofer_token: string }>() : null;
  if (!t) {
    await db.prepare('INSERT INTO chofer_intentos (ip, at) VALUES (?, ?)').bind(ip, ahora).run();
    throw new HttpError(404, limpio.length === 8 ? 'Ese código no es de ningún chofer. Fijate que esté bien, o pedíselo a Logística.' : 'El código tiene 8 números.');
  }
  return c.json({ nombre: t.name, token: t.chofer_token });
});
async function pedidoNombre(db: D1Database, id: number | null) {
  return id ? (await db.prepare('SELECT name FROM records WHERE id = ?').bind(id).first<{ name: string }>())?.name ?? null : null;
}
hooks.get('/chofer/api/yo', async (c) => {
  const ctx = await chofer(c.env, c.req.raw);
  return c.json({ nombre: ctx.sourceDetail ?? 'Chofer' });
});
// El recorrido del día de este chofer (cronograma.ts): el que Logística armó con su nombre.
hooks.get('/chofer/api/ruta', async (c) => {
  const ctx = await chofer(c.env, c.req.raw);
  const r = await rutaDelChofer(c.env, ctx.user, ctx.sourceDetail ?? '');
  // Con si ya avisó que salió y que terminó cada recorrido (rendimiento.ts).
  return c.json({ ...r, recorridos: await conMedicion(c.env.DB, r.fecha, ctx.sourceDetail ?? '', r.recorridos) });
});
// El chofer marca una parada: hecha, no se pudo (con el motivo) o la deja para más tarde.
hooks.post('/chofer/api/ruta/parada', async (c) => {
  const ctx = await chofer(c.env, c.req.raw);
  const b = await c.req.json();
  const r = await marcarParada(c.env, ctx, ctx.sourceDetail ?? '', b, (p) => c.executionCtx.waitUntil(p));
  // Dónde estaba al marcarla y, la primera vez del día, la foto del plan (rendimiento.ts): atrás, sin frenar la marca.
  c.executionCtx.waitUntil(anotarMarca(c.env, ctx.sourceDetail ?? '', b).catch((e) => console.error('rendimiento: marca', (e as Error).message)));
  return c.json(r);
});
// El chofer escribe o corrige el número de guía de un envío por expreso (si la foto no se leyó bien).
hooks.post('/chofer/api/ruta/guia', async (c) => {
  const ctx = await chofer(c.env, c.req.raw);
  return c.json(await guiaDelChofer(c.env, ctx.user, ctx.sourceDetail ?? '', await c.req.json().catch(() => ({}))));
});
// El chofer sale o termina su recorrido: con el botón, o porque la app (abierta) vio que se alejó del punto de salida o
// que volvió (rendimiento.ts).
hooks.post('/chofer/api/ruta/evento', async (c) => {
  const ctx = await chofer(c.env, c.req.raw);
  return c.json(await anotarEvento(c.env, ctx.sourceDetail ?? '', await c.req.json()));
});
// Una foto o un archivo de un encargo de su recorrido (encargoAdjuntos.ts): la app lo pide con su link y lo muestra.
hooks.get('/chofer/api/encargos/adjuntos/:id', async (c) => {
  await chofer(c.env, c.req.raw);
  return servirAdjuntoChofer(c.env, Number(c.req.param('id')));
});
hooks.get('/chofer/api/remitos', async (c) => {
  const ctx = await chofer(c.env, c.req.raw);
  const { results } = await c.env.DB.prepare(`SELECT r.*, o.name AS pedido_nombre FROM (SELECT id, record_id, clave, created_at, estado, repetir, motivo,
      numero, pdv, cliente, lectura, pide_pdv, pdv_chofer, controles FROM remitos WHERE token_id = ? ORDER BY created_at DESC LIMIT 30) r LEFT JOIN records o ON o.id = r.record_id`)
    .bind(ctx.tokenId).all<RemitoRow & { pedido_nombre: string | null }>();
  const items = await itemsDe(c.env.DB, results.map((r) => r.id));
  return c.json({ remitos: results.map((r) => paraChofer(r, items.get(r.id) ?? [], r.pedido_nombre)) });
});
// Una foto: se guarda enseguida (la misma clave o la misma foto no duplican) y se lee en el momento, así el chofer sabe
// si tiene que sacar otra mientras está con el cliente.
hooks.post('/chofer/api/remitos', async (c) => {
  const ctx = await chofer(c.env, c.req.raw);
  const form = await c.req.formData();
  const archivo = form.get('archivo');
  if (!(archivo instanceof File)) throw new HttpError(400, 'Falta la foto del remito.');
  const s = (k: string) => (typeof form.get(k) === 'string' ? String(form.get(k)) : null);
  const tomada = s('tomada_el');
  // La foto de una parada que no es una entrega (un retiro, un egreso, un encargo) es un remito interno: queda en los
  // pedidos de esa parada, sin leerse (pedido de Rodrigo del 16/11/2026). El día es el de la foto (la app manda la de su
  // recorrido de hoy; si se manda más tarde, sin señal, vale cuándo se sacó).
  const parada = s('parada');
  const fechaParada = esClaveRuta(parada) ? new Date((tomada && !Number.isNaN(Date.parse(tomada)) ? Date.parse(tomada) : Date.now()) - 3 * 3600_000).toISOString().slice(0, 10) : null;
  const interno = esClaveRuta(parada) && !esClaveParada(parada);
  const pedidos = interno ? await pedidosDeParada(c.env, ctx.user, fechaParada ?? hoyBsAs(), parada!).catch(() => [] as number[]) : [];
  const { id, nuevo } = await guardarRemito(c.env, ctx, {
    origen: 'chofer', bytes: await archivo.arrayBuffer(), mime: archivo.type || 'image/jpeg', nombre: archivo.name || 'remito.jpg',
    clave: s('clave')?.slice(0, 80) || null, tokenId: ctx.tokenId ?? null, chofer: ctx.sourceDetail ?? null, parada,
    tipo: interno ? 'interno' : 'entrega', pedidos, fechaParada,
    lat: s('lat') == null ? null : Number(s('lat')), lng: s('lng') == null ? null : Number(s('lng')),
    tomadaEl: tomada && !Number.isNaN(Date.parse(tomada)) ? new Date(tomada).toISOString() : null,
  });
  // Otra foto porque la anterior no se leía (`reemplaza`: la clave de esa): la anterior se descarta, así no queda en la
  // bandeja de Logística. Solo la del mismo chofer y si estaba para revisar.
  const reemplaza = s('reemplaza');
  if (nuevo && reemplaza) {
    await c.env.DB.prepare(`UPDATE remitos SET estado = 'descartado', motivo = 'El chofer sacó otra foto.', updated_at = ?
      WHERE clave = ? AND token_id = ? AND estado = 'revisar' AND id != ?`).bind(new Date().toISOString(), reemplaza, ctx.tokenId ?? -1, id).run();
  }
  const ya = await remitoPorId(c.env.DB, id);
  const r = (nuevo || ya.estado === 'sin_leer') && ya.tipo !== 'interno' ? await leerRemito(c.env, id, { ctx }) : ya;
  return c.json(paraChofer(r, (await itemsDe(c.env.DB, [id])).get(id) ?? [], await pedidoNombre(c.env.DB, r.record_id)), nuevo ? 201 : 200);
});
// El manifest de la app con el link del chofer adentro (?t=<token>): así, al guardarla en la pantalla de inicio, abre ya
// con su link. Hace falta en iPhone, donde la app de inicio no comparte lo guardado con Safari. El token solo se copia
// si tiene la forma de uno; sin token, el manifest de siempre. Nunca queda en caché.
hooks.get('/chofer/manifest.webmanifest', async (c) => {
  const url = new URL(c.req.url);
  const res = await c.env.ASSETS.fetch(new Request(new URL('/chofer/manifest.webmanifest', url.origin)));
  if (!res.ok) return c.text('No existe.', 404);
  const m = await res.json<Record<string, unknown>>();
  const t = url.searchParams.get('t') ?? '';
  if (/^fcrm_[0-9a-f]{48}$/.test(t)) Object.assign(m, { id: '/hooks/chofer/', start_url: `/hooks/chofer/#t=${t}` });
  return new Response(JSON.stringify(m), { headers: { 'content-type': 'application/manifest+json; charset=utf-8', 'cache-control': 'no-store' } });
});
// El chofer dice de qué entrega es una de sus fotos: escribe el PDV ({"pdv": "30706"}) o elige la parada de su recorrido
// ({"parada": "p:…"}). No se leía, no coincidía, se leyó mal o es la guía de un expreso.
hooks.post('/chofer/api/remitos/:id/pdv', async (c) => {
  const ctx = await chofer(c.env, c.req.raw);
  const { pdv, parada } = await c.req.json<{ pdv?: unknown; parada?: unknown }>().catch(() => ({ pdv: null, parada: null }));
  const id = Number(c.req.param('id'));
  const r = await corregirPdv(c.env, ctx, id, pdv, parada);
  return c.json(paraChofer(r, (await itemsDe(c.env.DB, [id])).get(id) ?? [], await pedidoNombre(c.env.DB, r.record_id)));
});
// La app: index.html y sus archivos, desde dist/chofer.
hooks.get('/chofer', (c) => c.redirect('/hooks/chofer/', 301));
hooks.get('/chofer/*', async (c) => {
  const url = new URL(c.req.url);
  const resto = url.pathname.replace(/^\/hooks\/chofer\/?/, '');
  const archivo = !resto || resto.startsWith('api/') ? 'index.html' : resto;
  let res = await c.env.ASSETS.fetch(new Request(new URL(`/chofer/${archivo}`, url.origin)));
  // El servidor de archivos manda /chofer/index.html a /chofer/: se sigue acá, sin cambiar la dirección del navegador.
  if (res.status >= 300 && res.status < 400 && res.headers.get('location')) res = await c.env.ASSETS.fetch(new Request(new URL(res.headers.get('location')!, url.origin)));
  // Si no existe, la app (que muestra su propia pantalla); nunca el CRM.
  if (res.status === 404 || (archivo !== 'index.html' && (res.headers.get('content-type') ?? '').includes('text/html') && !archivo.endsWith('.html'))) {
    if (/\.[a-z0-9]+$/i.test(archivo)) return c.text('No existe.', 404);
    res = await c.env.ASSETS.fetch(new Request(new URL('/chofer/', url.origin)));
  }
  const h = new Headers(res.headers);
  if (archivo === 'index.html' || archivo === 'sw.js') h.set('cache-control', 'no-cache');
  if (archivo === 'sw.js') h.set('service-worker-allowed', '/hooks/chofer/');
  return new Response(res.body, { status: res.status, headers: h });
});

// Borra del CRM los adjuntos de ClickUp guardados como remito que no lo son (fotos de producto, capturas, bocetos).
hooks.post('/pedidos/remitos/limpiar', async (c) => {
  await adminToken(c.env, c.req.raw);
  return c.json(await limpiarRemitos(c.env.DB));
});

// Fotos de los productos desde el registro de cotizaciones del STP (scripts/stp-imagenes.mjs):
// {filas: [["PEDVTASTP - 31277", "SKU", "https://…"], ["", "SKU", "https://…"], …]} y los productos de cada cotización,
// {productos: [["PEDVTASTP - 31277", "SKU", "Nombre", [100], "https://…"], …]} (ver aplicarImagenes en productos.ts).
hooks.post('/productos/imagenes', async (c) => {
  await adminToken(c.env, c.req.raw);
  return c.json(await aplicarImagenes(c.env, await c.req.json()));
});
hooks.get('/productos/imagenes', async (c) => {
  await adminToken(c.env, c.req.raw);
  const { results } = await c.env.DB.prepare("SELECT key, value FROM settings WHERE key IN ('imagenes_stp', 'imagenes_stp_productos')").all<{ key: string; value: string }>();
  const de = (k: string) => { const r = results.find((x) => x.key === k); return r ? JSON.parse(r.value) : null; };
  const filas = de('imagenes_stp'), productos = de('imagenes_stp_productos');
  return c.json(filas || productos ? { ...filas, productos } : null);
});

// Costo del logo de cada producto, de las cotizaciones del STP (scripts/stp-costos-logo.mjs):
// {filas: [["PEDVTASTP - 31277", "SKU", "Nombre", 100, 1500, 200, "costos"], …]} (ver aplicarCostosLogo en costoslogo.ts).
hooks.post('/productos/costos-logo', async (c) => {
  await adminToken(c.env, c.req.raw);
  return c.json(await aplicarCostosLogo(c.env, await c.req.json()));
});

// Bocetos en Drive: dónde se guardan (lo mismo que Configuración → Integraciones) y probar el acceso.
hooks.get('/bocetos', async (c) => {
  await adminToken(c.env, c.req.raw);
  return c.json(await driveConfig(c.env));
});
hooks.put('/bocetos', async (c) => {
  await adminToken(c.env, c.req.raw);
  return c.json(await guardarDriveConfig(c.env, await c.req.json()));
});
hooks.get('/bocetos/probar', async (c) => {
  await adminToken(c.env, c.req.raw);
  return c.json(await probarDrive(c.env));
});

// La lista de empresas grandes de ARCA (Factura de Crédito Electrónica): se baja sola una vez por día; esto la trae ya.
hooks.post('/arca/fce', async (c) => {
  await adminToken(c.env, c.req.raw);
  await c.env.DB.prepare("DELETE FROM settings WHERE key = 'arca_fce'").run();
  return c.json(await refrescarFce(c.env));
});

// Lo que el CRM le mandó a ClickUp (pedidos que pasaron a «pdv»): lo último, con su resultado o error.
hooks.get('/clickup/salida', async (c) => {
  await adminToken(c.env, c.req.raw);
  const { results } = await c.env.DB.prepare(`SELECT s.id, s.record_id, r.name AS pedido, s.action, s.created_at, s.done_at, s.attempts, s.result, s.error
    FROM clickup_salida s LEFT JOIN records r ON r.id = s.record_id ORDER BY s.id DESC LIMIT 50`).all();
  return c.json(results);
});

// Avisos por mail: configuración, estado y envío a pedido (`?resumen=1` manda el resumen de tareas aunque no sea la hora).
// La foto propia de un producto en los mails de entregas: el link firmado muestra solo esa foto (avisosEntrega.ts).
hooks.get('/foto-producto/:firma', async (c) => servirFotoFirmada(c.env, c.req.param('firma')));
hooks.get('/avisos', async (c) => {
  await adminToken(c.env, c.req.raw);
  const db = c.env.DB;
  const estado = await db.prepare("SELECT value FROM settings WHERE key = 'avisos_estado'").first<{ value: string }>();
  const pend = await db.prepare('SELECT COUNT(*) AS n FROM avisos WHERE sent_at IS NULL').first<{ n: number }>();
  return c.json({ config: await avisosConfig(c.env), estado: estado ? JSON.parse(estado.value) : null, pendientes: pend?.n ?? 0, has_credentials: !!c.env.GOOGLE_SA_JSON });
});
hooks.put('/avisos', async (c) => {
  await adminToken(c.env, c.req.raw);
  const cfg = { ...(await avisosConfig(c.env)), ...(await c.req.json()) };
  await c.env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('avisos', ?)").bind(JSON.stringify(cfg)).run();
  return c.json(cfg);
});
hooks.post('/avisos/enviar', async (c) => {
  await adminToken(c.env, c.req.raw);
  return c.json(await correrAvisos(c.env, undefined, { forceResumen: c.req.query('resumen') === '1', now: momento(c.req.query('ahora')) }));
});
// EOS (docs/EOS.md): lo que corre cada 10 minutos, en el momento. `ahora`, para probar cómo sale otro día.
hooks.post('/eos/avisos', async (c) => {
  await adminToken(c.env, c.req.raw);
  const ahora = momento(c.req.query('ahora'))?.getTime();
  return c.json({ campanita: await avisarLoQueFalta(c.env, ahora), mails: await mandarResumenes(c.env, undefined, ahora) });
});
const momento = (v: string | undefined) => { const d = v ? new Date(v) : undefined; if (d && Number.isNaN(d.getTime())) throw new HttpError(400, 'ahora: una fecha y hora ISO 8601.'); return d; };

hooks.put('/facturas/:id/pdf', async (c) => {
  await adminToken(c.env, c.req.raw);
  const buf = await c.req.arrayBuffer();
  const head = new TextDecoder().decode(buf.slice(0, 5));
  if (head !== '%PDF-') throw new HttpError(400, 'No es un PDF.');
  if (buf.byteLength > 1_900_000) throw new HttpError(400, 'El PDF pesa más de 1,9 MB.');
  const r = await c.env.DB.prepare("UPDATE files SET data = ?, size = ?, mime = 'application/pdf', meta = json_remove(COALESCE(meta, '{}'), '$.pdf_error', '$.pdf_error_at', '$.pdf_pedido_at') WHERE id = ? AND kind = 'factura'").bind(buf, buf.byteLength, Number(c.req.param('id'))).run();
  if (!r.meta.changes) throw new HttpError(404, 'No existe esa factura.');
  return c.json({ ok: true, size: buf.byteLength });
});

hooks.post('/form/:slug', async (c) => {
  const slug = c.req.param('slug');
  const body = await readBody(c.req.raw);
  if (body._gotcha) return new Response(null, { status: 204, headers: cors() });
  const ip = c.req.header('cf-connecting-ip') ?? 'sin-ip';
  if (!(await formPermitido(c.env.FRENO_FORM, ip))) return Response.json({ ok: false, error: MENSAJE_FRENO_FORM }, { status: 429, headers: cors() });
  const cfgRow = await c.env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind(`form:${slug}`).first<{ value: string }>();
  if (!cfgRow) return Response.json({ ok: false, error: 'Formulario desconocido.' }, { status: 404, headers: cors() });
  const cfg = JSON.parse(cfgRow.value) as { name: string; owner_id?: number; user_id: number; contact_defaults?: Record<string, unknown>; deal?: Record<string, unknown> };
  const user = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(cfg.user_id).first<Ctx['user']>();
  if (!user) return Response.json({ ok: false, error: 'El formulario no tiene usuario configurado.' }, { status: 500, headers: cors() });
  const ctx: Ctx = { user, source: 'form', sourceDetail: cfg.name };
  const { _gotcha, redirect, message, mensaje, ...fields } = body;
  try {
    if (!fields.email && !fields.phone && !fields.mobilephone) throw new HttpError(400, 'Falta email o teléfono.');
    const text = message ?? mensaje;
    const result = await applyBundle(c.env.DB, ctx, {
      owner_id: cfg.owner_id,
      contact: { ...cfg.contact_defaults, ...fields },
      deal: cfg.deal ? { ...cfg.deal, description: text } : undefined,
      activity: { type: 'note', subject: `Envió el formulario «${cfg.name}»`, body: text ?? '', meta: { form: slug, fields } },
    });
    await log(c.env, `form:${slug}`, body, result, true);
    if (redirect) return c.redirect(String(redirect), 303);
    return Response.json({ ok: true }, { headers: cors() });
  } catch (e) {
    await log(c.env, `form:${slug}`, body, { error: (e as Error).message }, false);
    return Response.json({ ok: false, error: (e as Error).message }, { status: e instanceof HttpError ? e.status : 500, headers: cors() });
  }
});

function cors() {
  return { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type' };
}
