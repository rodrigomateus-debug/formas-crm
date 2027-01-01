import { EMPRESA, tieneOperaciones } from '../empresa';
import { Hono } from 'hono';
import { matchedRoutes } from 'hono/route';
import { marcarDesarrollo } from './pedidosAMano';
import type { Ctx, Env } from './env';
import { HttpError } from './env';
import { authenticate } from './auth';
import { conectar, sinPermiso } from './conectar';
import { ensureSeeded } from './meta';
import { api } from './api';
import { compat } from './compat';
import { hooks } from './hooks';
import { limpiarPruebasStp, stpHook } from './stp';
import { handleMcp } from './mcp';
import { servirArchivoFirmado } from './bocetosClaude';
import { migrate } from './migrate';
import { syncAll } from './gmail';
import { pasadasDelHub } from './prioridadesHub';
import { syncCalendars } from './calendar';
import { correrAvisos } from './avisos';
import { Budget } from './budget';
import { actualizarFotos } from './fotos';
import { procesarSalidaClickup, syncClickup } from './clickup';
import { recordatoriosProduccion } from './produccionhub';
import { avisarFaltaBoceto } from './bocetoProduccion';
import { avisarPedidosNuevos, recordarSinAvanzar } from './produccionAvisos';
import { asignarAlListo } from './produccionAsignar';
import { revisarRemitos, syncFacturas } from './finnegans';
import { dispararPdfPendientes } from './facturaPdf';
import { revisarColgados } from './cronograma';
import { avisarEntregasManana, revisarCambiosEntregas } from './avisosEntrega';
import { recordatoriosNc } from './ncPlazos';
import { sincronizarOrdenesCompra } from './ordenescompra';
import { revisarTareasAutomaticas } from './tareasAuto';
import { avisarVueltas, sincronizarMuestras } from './muestras';
import { reatarPendientes } from './productos';
import { correrTandas, reservarTurno, CRON_SINCRO, CRON_CAMPANAS, CRON_MANTENIMIENTO } from './turnosMantenimiento';
import { completarTalles } from './tallesdb';
import { completarBusqueda, completarTelefonos } from './records';
import { drenarCola } from './propietarios';
import { conHoyDePrueba } from './reloj';
import { refrescarFce } from './facturar';
import { StageError } from './pipelines';
import { leerPendientes } from './remitos';
import { cerrarPendientes } from './rendimiento';
import { login } from './login';
import { resumirPendientes } from './darwin';
import { inboundVuelta } from './inbound';
import { leerActividad } from './linkedin';
import { leerConversaciones } from './linkedinResumen';
import { crearCharlasDeLaSemana, procesarPendientes as procesarCharlas } from './charlas';
import { cerrarVisitas, documentosApi, visor } from './documentos';
import { destinoDeClic, PIXEL, registrarApertura, registrarClic, type Visita } from './seguimiento';
import { cabecerasReintento, esPasajeroD1, esSobrecargaD1, Sobrecarga } from './sobrecarga';
import { dispararSincroPedidos } from './sincrostp';
import { despertarAgente } from './facturacionDisparo';
import { anotarFalla, limpiarErrores, rutaLimpia } from './errores';
import { limpiarCambios } from './cambiosUnicos';
import { correrChequeos } from './chequeos';
import { revisarBeta } from './beta';
import { proponerMarcas } from './marcas';
import { limpiarCorridas, medirCorrida, nombrePaso } from './saludBase';
import { medirApi } from './medirApi';
import { contarSobrecarga, origenDePedido } from './sobrecargaCuenta';
import { servirImagen, servirTapa } from './plantillas';
import { correrCampanas } from './campanas';
import { bajaDeSecuencia, correrSecuencias, paginaBajaSecuencia } from './secuencias';
import { aperturaDeSecuencia } from './secuenciasResultados';
import { permisoPorDefecto } from './marketing';
import { bajaDesdeMail, enlaceCatalogo, guardarPreferencias, idDeToken, paginaPreferencias, preferencias, recibirSes } from './envio';
import { conectarPresencia } from './presencia';
import { fijarNumerosEos } from './eosNumeros';
import { correrRepasos } from './eosRepaso';
import { avisarLoQueFalta } from './eosFalta';
import { mandarResumenes } from './eosMail';

export { Presencia } from './presencia';   // el Durable Object (wrangler.jsonc)

type App = { Bindings: Env; Variables: { ctx: Ctx } };
const GMAIL_CRON = '5-59/10 * * * *';   // el mismo que en wrangler.jsonc
const app = new Hono<App>();

app.onError((err, c) => {
  if (err instanceof StageError) return c.json({ error: err.message, missing: err.missing }, 400);
  // Base sobrecargada (sobrecarga.ts): 429 con Retry-After en vez de 500, así quien llama sabe que puede reintentar.
  if (err instanceof Sobrecarga || esPasajeroD1(c.req.method, err)) {
    // Agrupar por la ruta registrada, incluso si la base falló al autenticar. Las URLs reales
    // pueden incluir tokens, enlaces firmados o direcciones de correo.
    const ruta = matchedRoutes(c).find((r) => !r.path.includes('*'))?.path ?? '/*';
    console.error('D1 sobrecargada:', c.req.method, ruta, err.message);
    // Salud del Hub, parte 5: cuántas por día y de quién (Analytics Engine, no D1).
    const quien = (() => { try { const ctx = c.get('ctx') as Ctx | undefined; return (ctx?.realUser ?? ctx?.user)?.id ?? null; } catch { return null; } })();
    contarSobrecarga(c.env, origenDePedido(c.req.path, c.req.header('authorization')), `${c.req.method} ${ruta}`, quien, err);
    // Una página (no la API ni las integraciones): a la pantalla de ingreso con el aviso, en vez del JSON con el error de D1.
    if (c.req.method === 'GET' && !/^\/(api|hooks|mcp|d)\b/.test(c.req.path) && (c.req.header('accept') ?? '').includes('text/html')) {
      return c.redirect('/login?error=carga');
    }
    return c.json({ error: 'La base del CRM está con mucha carga. Probá de nuevo en un minuto.', detail: err.message, reintentar: true }, 429, cabecerasReintento());
  }
  if (err instanceof HttpError) return c.json({ ...(err.extra ?? {}), error: err.message }, err.status as 400);
  console.error(err);
  // Salud del Hub (errores.ts): queda anotado para Configuración → Salud del Hub y la guardia de Claude.
  const quien = (() => { try { const ctx = c.get('ctx') as Ctx | undefined; return (ctx?.realUser ?? ctx?.user)?.id ?? null; } catch { return null; } })();
  const anotado = anotarFalla(c.env.DB, err, { origen: 'servidor', ruta: rutaLimpia(c.req.url), metodo: c.req.method, usuarioId: quien });
  try { c.executionCtx.waitUntil(anotado); } catch { /* sin contexto (pruebas): que siga sola */ }
  return c.json({ error: 'Error interno del CRM.', detail: err.message }, 500);
});

// Quién está en el Hub (presencia.ts): antes de los middlewares de abajo, que leen la base. La conexión se valida con un pase firmado.
app.get('/api/presencia/vivo', (c) => conectarPresencia(c.env, c.req.raw));

app.use('*', medirApi);
app.use('*', async (c, next) => {
  await ensureSeeded(c.env.DB);
  marcarDesarrollo(!!c.env.DEV_USER_EMAIL);   // pedidosAMano.ts: en local, sin llave guardada, los pedidos se crean como antes
  await conHoyDePrueba(c.env, c.req.raw, next);   // solo en desarrollo (reloj.ts)
});

const authed = async (c: { env: Env; req: { raw: Request }; set: (k: 'ctx', v: Ctx) => void }, next: () => Promise<void>) => {
  c.set('ctx', await authenticate(c.env, c.req.raw));
  await next();
};

app.use('/api/*', authed);
app.route('/api/migrate', migrate);
app.route('/api/documentos', documentosApi);   // Documentos con tracking (documentos.ts)
app.route('/api', api);

// API compatible con HubSpot para los tableros: misma ruta que api.hubapi.com (https://<crm>/crm/v3/...),
// así alcanza con cambiar el host y el token. También en /hubspot/… por claridad.
app.use('/hubspot/*', authed);
app.route('/hubspot', compat);
app.use('/crm/*', authed);
app.use('/oauth/*', authed);
app.route('/', compat);

// La carga desde HubSpot (scripts/migrate-hubspot.mjs) entra por acá con su token: /api pide el login de Cloudflare
// Access, que un script no puede pasar, y /hooks no. Solo con token (nunca con la sesión) y de administrador (migrate.ts).
// El comodín cubre /hooks/migrate y lo de abajo (/hooks/migrate/properties).
app.use('/hooks/migrate/*', async (c, next) => {
  if (!/^Bearer fcrm_/.test(c.req.header('authorization') ?? '')) throw new HttpError(401, 'Falta el token de administrador (Authorization: Bearer fcrm_…).');
  c.set('ctx', await authenticate(c.env, c.req.raw));
  await next();
});
app.route('/hooks/migrate', migrate);
// Los avisos de Amazon SES por SNS (envio.ts): entregas, rebotes y quejas. La clave de la dirección la da Email marketing → Envío.
app.post('/hooks/ses/:clave', async (c) => c.json(await recibirSes(c.env, c.req.param('clave'), await c.req.text())));
// Lo que usa STP (formas.shop) para mandar las cotizaciones: con su propia clave, que no abre nada más (stp.ts).
app.route('/hooks/stp', stpHook);
app.route('/hooks', hooks);

// MCP para Claude. El token puede ir en el header Authorization o en la URL (/mcp/fcrm_…),
// porque algunos clientes (conectores personalizados de claude.ai) solo dejan cargar una URL.
// «Conectar con Claude» (conectar.ts): OAuth para que cada uno conecte su Claude sin copiar tokens. Sin token (o vencido),
// /mcp contesta 401 diciendo dónde pedir permiso, y Claude hace el resto.
app.route('/', inboundVuelta);   // la vuelta de conectar Inbound Tools (inbound.ts)
app.route('/', conectar);
app.all('/mcp', async (c) => {
  const conToken = /^Bearer\s+\S/.test(c.req.header('authorization') ?? '');
  if (!conToken) return sinPermiso(c.req.raw, 'Falta conectar Claude con el CRM.', false);
  let ctx: Ctx;
  try { ctx = await authenticate(c.env, c.req.raw); } catch (e) {
    if (e instanceof HttpError && e.status === 401) return sinPermiso(c.req.raw, e.message, true);
    throw e;
  }
  return handleMcp(c.req.raw, ctx, c.env, c.executionCtx);
});
// El link para bajar un boceto o logo que da Claude (bocetosClaude.ts): firmado, vence y vuelve a mirar los permisos al abrirlo.
app.get('/mcp/archivo/:firmado', (c) => servirArchivoFirmado(c.env, c.executionCtx, c.req.param('firmado')));
app.all('/mcp/:token', async (c) => handleMcp(c.req.raw, await authenticate(c.env, c.req.raw, c.req.param('token')), c.env, c.executionCtx));

// Links viejos de HubSpot (app.hubspot.com/contacts/47666798/record/0-3/123) → misma ficha acá.
app.get('/contacts/:portal/record/:typeId/:id', (c) => {
  const path = { '0-1': 'contacts', '0-2': 'companies', '0-3': 'deals', '0-123': 'orders' }[c.req.param('typeId')] ?? 'contacts';
  return c.redirect(`/${path}/${c.req.param('id')}`, 301);
});

// El visor de Documentos (documentos.ts, web/visor): /d/<token>, sin login, para los clientes. En Cloudflare Access, /d/* va sin
// Access (Bypass), como /hooks/*. Los archivos del visor (/d/assets/…) siguen de largo a ASSETS.
// Las imágenes de los mails de marketing y las tapas de los catálogos que llevan (plantillas.ts): públicas, las ven los destinatarios.
app.get('/d/mk/img/:key', (c) => servirImagen(c.env, c.req.param('key')));
app.get('/d/mk/tapa/:id', (c) => servirTapa(c.env, Number(c.req.param('id'))));
// Lo que la persona hace desde un mail de marketing (envio.ts, parte 6), con el link firmado de ese mail: elegir qué
// recibir o darse de baja (la página), la baja en un clic de Gmail y Yahoo (POST, RFC 8058) y su enlace al catálogo.
app.get('/d/mk/p/:t', async (c) => {
  const id = await idDeToken(c.env, c.req.param('t'));
  const p = id ? await preferencias(c.env, id) : null;
  return c.html(paginaPreferencias(p, { accion: c.req.path, pedirBaja: c.req.query('baja') === '1' }), p ? 200 : 404);
});
app.post('/d/mk/p/:t', async (c) => {
  const id = await idDeToken(c.env, c.req.param('t'));
  if (!id) return c.html(paginaPreferencias(null, { accion: c.req.path }), 404);
  const f = await c.req.parseBody({ all: true });
  if (f.accion === 'baja') await bajaDesdeMail(c.env, id, 'link');
  const temas = ([] as unknown[]).concat(f.tema ?? []).map(String);
  const p = f.accion === 'baja' ? await preferencias(c.env, id) : await guardarPreferencias(c.env, id, temas);
  return c.html(paginaPreferencias(p, { accion: c.req.path, listo: 'Listo, guardamos lo que elegiste.' }));
});
app.get('/d/mk/baja/:t', (c) => c.redirect(`/d/mk/p/${c.req.param('t')}?baja=1`));
app.post('/d/mk/baja/:t', async (c) => {
  const id = await idDeToken(c.env, c.req.param('t'));
  if (!id || !(await bajaDesdeMail(c.env, id, 'un_clic'))) return c.text('Link inválido', 404);
  return c.text('Listo: no te vamos a mandar más mails de marketing.');
});
app.get('/d/mk/c/:t/:doc', async (c) => {
  const id = await idDeToken(c.env, c.req.param('t'));
  const token = id ? await enlaceCatalogo(c.env, id, Number(c.req.param('doc'))) : null;
  return token ? c.redirect(`/d/${token}`) : c.text('Ese catálogo ya no está disponible.', 404);
});
// Parte 7 (seguimiento.ts): el píxel de apertura y los links de cada mail. Contestan siempre (la imagen o la redirección),
// aunque el link esté mal o la base ocupada: anotar va aparte y, si falla, no se entera la persona.
const visita = (c: { req: { method: string; header: (k: string) => string | undefined; raw: Request } }): Visita => ({
  metodo: c.req.method, ua: c.req.header('user-agent') ?? '', asn: (c.req.raw as Request & { cf?: { asn?: number } }).cf?.asn,
});
const aparte = (c: { executionCtx: { waitUntil: (p: Promise<unknown>) => void } }, p: Promise<unknown>) => {
  const q = p.catch((e) => console.error(`Seguimiento de marketing: ${(e as Error).message}`));
  try { c.executionCtx.waitUntil(q); } catch { /* sin contexto (pruebas): que siga sola */ }
};
app.on(['GET', 'HEAD'], '/d/mk/o/:archivo', (c) => {
  aparte(c, registrarApertura(c.env, c.req.param('archivo').replace(/\.gif$/, ''), visita(c)));
  return new Response(PIXEL, { headers: { 'content-type': 'image/gif', 'cache-control': 'no-store, private', 'content-length': String(PIXEL.length) } });
});
app.on(['GET', 'HEAD'], '/d/mk/l/:t/:n/:f', async (c) => {
  const n = Number(c.req.param('n'));
  const d = await destinoDeClic(c.env, c.req.param('t'), n, c.req.param('f'), c.req.query('u') ?? '').catch(() => null);
  if (!d) return c.text('Este link no sirve: puede que esté cortado.', 404);
  aparte(c, registrarClic(c.env, d.id, n, d.url, visita(c)));
  return new Response(null, { status: 302, headers: { location: d.url, 'cache-control': 'no-store, private', 'referrer-policy': 'no-referrer' } });
});
// La imagen que cuenta las aperturas de una secuencia (secuenciasResultados.ts).
app.on(['GET', 'HEAD'], '/d/sec/o/:archivo', (c) => {
  aparte(c, aperturaDeSecuencia(c.env, c.req.param('archivo').replace(/\.gif$/, ''), visita(c)));
  return new Response(PIXEL, { headers: { 'content-type': 'image/gif', 'cache-control': 'no-store, private', 'content-length': String(PIXEL.length) } });
});
// La baja desde el mail de una secuencia (secuencias.ts): el link abre una página con el botón (un antivirus que prueba el
// link no da de baja a nadie) y el POST la hace, también el de un clic de Gmail (RFC 8058).
app.get('/d/sec/baja/:t', async (c) => {
  const p = await bajaDeSecuencia(c.env, c.req.param('t'), false);
  return c.html(paginaBajaSecuencia(p), p ? 200 : 404);
});
app.post('/d/sec/baja/:t', async (c) => {
  const p = await bajaDeSecuencia(c.env, c.req.param('t'), true);
  return c.html(paginaBajaSecuencia(p), p ? 200 : 404);
});
app.route('/d', visor);

app.get('/health', (c) => c.json({ ok: true }));

// El ícono del Hub en /favicon.ico (y .png): lo buscan claude.ai (para el conector) y otros servicios que muestran el ícono
// del sitio. Sin esto devolvía la página del CRM.
const icono = async (c: { env: Env; req: { url: string } }) => {
  const r = await c.env.ASSETS.fetch(new Request(new URL(`${EMPRESA.iconos}hub-192.png`, c.req.url)));
  return new Response(r.body, { status: r.status, headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' } });
};
app.get('/favicon.ico', icono);
app.get('/favicon.png', icono);

// Login propio con Google (login.ts): /login, /auth/google, /auth/google/callback y /auth/salir.
app.route('/', login);

app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw));

export default {
  fetch: app.fetch,
  // Cada 10 minutos: los avisos por mail y los mails nuevos del equipo (si Gmail está activado) y, por turnos, las facturas de Finnegans (a las
  // :00 y a las :30) o los pedidos de ClickUp (el resto). Van por turnos porque cada corrida tiene un tope de consultas a
  // otros servicios (budget.ts). Cada una corre aunque otra falle (el error queda en Configuración → Integraciones).
  async scheduled(event, env, ctx) {
    // Lo que falla en una tarea programada también queda en Salud del Hub (errores.ts), con la corrida en que pasó.
    // Salud del Hub, parte 5 (saludBase.ts): cuánto tarda cada paso y la corrida entera, para ver las que se pisan o tardan de más.
    const medida = medirCorrida(event.cron, event.scheduledTime);
    const safe = (fn: () => Promise<unknown>) => medida.paso(fn).catch(async (e) => {
      console.error((e as Error).message);
      if (e instanceof Sobrecarga || esSobrecargaD1(e)) contarSobrecarga(env, 'tarea', nombrePaso(fn), null, e);
      if (!(e instanceof Sobrecarga)) await anotarFalla(env.DB, e, { origen: 'tarea', ruta: `cron ${event.cron}` });
    });
    const turno = Math.floor(new Date(event.scheduledTime).getUTCMinutes() / 10);
    // Cada corrida tiene su propio tope de consultas (budget.ts): Gmail va en la suya (a los :05, :15…) para no
    // quitarle consultas a ClickUp y Finnegans (a los :00, :10…).
    ctx.waitUntil((async () => {
      try { await correr(); } finally { await medida.terminar(env.DB); }
    })());
    async function correr() {
      if (event.cron === CRON_MANTENIMIENTO) {
        const reservado = await safe(() => reservarTurno(env.DB, event.scheduledTime));
        medida.mantenimiento(!reservado);
        if (!reservado) return;
        await correrTandas(event.scheduledTime, [
          { tanda: 50, maximo: 1000, ejecutar: async (n) => await safe(() => completarTelefonos(env.DB, n)) === n },
          { tanda: 50, maximo: 1000, ejecutar: async (n) => await safe(() => completarBusqueda(env.DB, n)) === n },
          { tanda: 30, maximo: 300, ejecutar: async (n) => await safe(() => drenarCola(env.DB, n)) === n },
          { tanda: 15, maximo: 150, ejecutar: async (n) => await safe(() => completarTalles(env.DB, n)
            .then((r) => r.pdvs === n || r.pedidos === n)) === true },
          { tanda: 2, maximo: 10, ejecutar: async (n) => await safe(() => reatarPendientes(env.DB, n).then((r) => r.mas)) === true },
        ], () => medida.ocupada);
        return;
      }
      await medida.paso(() => ensureSeeded(env.DB));
      // Campañas de marketing: las programadas y las que se están mandando. Con el envío real (parte 6) manda hasta 4
      // minutos por corrida, a la tasa de la configuración, así que va sola y no le quita tiempo ni consultas al resto.
      if (event.cron === CRON_CAMPANAS) {
        await safe(() => correrCampanas(env));
        // Las secuencias de cada comercial (secuencias.ts), desde su casilla: unos pocos mails por corrida, en días hábiles.
        if (!medida.ocupada) await safe(() => correrSecuencias(env));
        // Marketing retoma el permiso automático después de los envíos, si la base respondió bien.
        if (!medida.ocupada) await safe(() => permisoPorDefecto(env.DB, { programada: event.scheduledTime }));
        return;
      }
      if (event.cron === GMAIL_CRON) {
        // Primero los avisos por mail (pocos y con hora), después la lectura de Gmail con lo que quede del tope.
        const b = Budget.of(env);
        // Una empresa sin operaciones (src/empresa.ts): los avisos, las fotos y la lectura de Gmail y Calendar, nada más.
        if (!tieneOperaciones) {
          for (const paso of [() => correrAvisos(env, b), () => actualizarFotos(env, b), () => syncCalendars(env, b), () => syncAll(env, b)]) {
            if (medida.ocupada || b.left() < 3) break;
            await safe(paso);
          }
          return;
        }
        // Los colgados del cronograma que ya se pueden reprogramar o que llevan una semana (solo la base), una vez por hora.
        if (turno === 2) await safe(() => revisarColgados(env));
        // Lo que se entrega en dos días hábiles, a cada comercial y su back office (a las 16, una vez por día): sale en los avisos de abajo.
        await safe(() => avisarEntregasManana(env));
        // Y lo que cambió en las entregas que ya se avisaron, solo a quien le toca.
        await safe(() => revisarCambiosEntregas(env));
        // Charla semanal con la IA (charlas.ts): el día y la hora configurados se arma la de cada participante (sale en los avisos
        // de abajo), y las que terminaron y ElevenLabs todavía estaba procesando pasan a propuestas.
        await safe(() => crearCharlasDeLaSemana(env, event.scheduledTime));
        await safe(() => procesarCharlas(env));
        // Producción sin ClickUp: el recordatorio de lo que vence el próximo día hábil (una vez por día, produccionhub.ts).
        await safe(() => recordatoriosProduccion(env));
        // Los pedidos nuevos listos para producción que Producción no avanzó: el aviso y, una vez por día hábil, el recordatorio
        // de los que siguen sin avanzar (produccionAvisos.ts). Antes de correrAvisos, para que salgan por mail en esta misma corrida.
        // Y el responsable de Producción de los que llegaron a Listo (produccionAsignar.ts), por si no salió en el momento.
        await safe(() => asignarAlListo(env));
        await safe(() => avisarPedidosNuevos(env));
        await safe(() => recordarSinAvanzar(env));
        // Lo que ya está en el impresor y Producción marcó que le falta el boceto: a la comercial (bocetoProduccion.ts).
        await safe(() => avisarFaltaBoceto(env));
        // EOS: el lunes a las 9 quedan fijos los números automáticos del tablero (eosNumeros.ts).
        if (turno === 2) await safe(() => fijarNumerosEos(env));
        // EOS: los repasos que ninguna pantalla terminó, y lo que se habló hace más de 90 días, que se borra (eosRepaso.ts).
        await safe(() => correrRepasos(env));
        // EOS: lo que le falta a cada uno para la próxima reunión, a su campanita (eosFalta.ts), y el resumen de las que terminaron, por mail (eosMail.ts).
        await safe(() => avisarLoQueFalta(env));
        await safe(() => mandarResumenes(env, b));
        // No conformidades (ncPlazos.ts): lo que vence hoy o venció, a cada responsable, y lo atrasado escalado (una vez por día).
        await safe(() => recordatoriosNc(env));
        await safe(() => correrAvisos(env, b));
        // Prioridades «Activar» (prioridadesHub.ts): la pasada del Hub de quien la prendió, hasta 2 por corrida, en horario.
        await safe(() => pasadasDelHub(env, b, new Date(event.scheduledTime)));
        await safe(() => procesarSalidaClickup(env, b));   // lo que quedó pendiente para ClickUp (pedidos a «pdv»)
        await safe(() => actualizarFotos(env, b));          // fotos de Google de los usuarios: unas pocas, una vez por semana
        await safe(() => leerPendientes(env, b, 2));        // remitos sin leer (los del chofer se leen al llegar; acá los reintentos y ClickUp)
        // Rendimiento de los choferes: a los :45 se cierra un día que haya quedado sin medir (el de ayer, a la noche).
        if (turno === 4) await safe(() => cerrarPendientes(env, b));
        // Darwin (darwin.ts): de 0 a 6 de la mañana de Buenos Aires, el resumen del día anterior de cada conversación con
        // movimiento, de a 15 por corrida (cada una es una consulta a Claude).
        const horaUtc = new Date(event.scheduledTime).getUTCHours();
        if (horaUtc >= 3 && horaUtc < 9) await safe(() => resumirPendientes(env, { budget: b, max: 15 }));
        // LinkedIn (linkedin.ts): a la misma hora, la actividad de ayer de cada comercial que lo permite, con lo que quede del tope.
        if (horaUtc >= 3 && horaUtc < 9 && !medida.ocupada) await safe(() => leerActividad(env, { budget: b, max: 15 }));
        // Y el resumen del día de sus conversaciones (linkedinResumen.ts), de a 10 por corrida.
        if (horaUtc >= 3 && horaUtc < 9 && !medida.ocupada) await safe(() => leerConversaciones(env, { budget: b, max: 10 }));
        // Los avisos con horario mantienen la prioridad. Alternar quién empieza para que
        // un Gmail atrasado no deje siempre a Calendar sin cupo. Con D1 ocupada se retoma luego.
        const correo = () => syncAll(env, b);
        const reuniones = () => syncCalendars(env, b);
        for (const paso of turno % 2 ? [reuniones, correo] : [correo, reuniones]) {
          if (medida.ocupada || b.left() < 3) break;
          await safe(paso);
        }
      }
      else if (event.cron === CRON_SINCRO) {
        // Facturas: siempre las que avisó el informe de cada hora; el barrido de todos los pedidos, solo de 3 a 4 de la mañana
        // (Finnegans cobra por cantidad de consultas).
        const hora = new Date(event.scheduledTime).getUTCHours();
        const barrido = hora === 6;
        if (!tieneOperaciones) {
          // Sin Finnegans, ClickUp ni facturación: solo el cuidado de la base y las visitas a Documentos, a las mismas horas.
          if (turno === 1 && hora === 7) for (const paso of [() => limpiarErrores(env.DB), () => limpiarCorridas(env.DB), () => limpiarCambios(env.DB), () => limpiarPruebasStp(env.DB)]) await safe(paso);
          if (turno === 2 && hora === 7) await safe(() => correrChequeos(env.DB));
          await safe(() => cerrarVisitas(env));
          return;
        }
        if (turno === 3) {
          // A los :30, primero las órdenes de compra (ordenescompra.ts: una consulta al informe, más algún detalle de las OC del
          // día) y después las facturas, con el mismo tope de consultas. Las OC, una vez por hora en horario de trabajo (lunes a
          // viernes de 9 a 20, cuando se cargan) con los últimos 7 días, y de noche (3:30) los últimos 60.
          const dia = new Date(event.scheduledTime).getUTCDay();
          const b = Budget.of(env);
          if (dia >= 1 && dia <= 5 && hora >= 12 && hora <= 23) await safe(() => sincronizarOrdenesCompra(env, { budget: b }));
          else if (barrido) await safe(() => sincronizarOrdenesCompra(env, { dias: 60, budget: b }));
          // Las muestras (muestras.ts): una consulta más al mismo informe, de las dos empresas, sin el corte por pedido.
          if (dia >= 1 && dia <= 5 && hora >= 12 && hora <= 23) await safe(() => sincronizarMuestras(env, { budget: b }));
          else if (barrido) await safe(() => sincronizarMuestras(env, { dias: 45, budget: b }));
          // Las muestras con más de 30 días en el cliente: aviso a su dueña, a las 9:30 de los días hábiles.
          if (dia >= 1 && dia <= 5 && hora === 12) await safe(() => avisarVueltas(env.DB));
          await safe(() => syncFacturas(env, { barrido, budget: b }));
          // Los remitos en Finnegans de los pedidos listos con entrega cercana (estados de despacho del cronograma), en horario de trabajo.
          if (dia >= 1 && dia <= 5 && hora >= 12 && hora <= 23) await safe(() => revisarRemitos(env, { budget: b }));
        }
        else await safe(() => (turno === 0 ? syncFacturas(env, { barrido }) : syncClickup(env)));
        // Las facturas que ya tienen todo para bajar su PDF: se llama a la tarea que los baja (facturaPdf.ts), a los :00 y :30, después
        // de leer las facturas nuevas.
        if (turno === 0 || turno === 3) await safe(() => dispararPdfPendientes(env));
        if (turno === 1) await safe(() => refrescarFce(env));   // la lista de empresas grandes de ARCA, una vez por día
        // Salud del Hub: los errores resueltos hace más de 60 días y los que no pasan hace 90 (errores.ts), a las 4:10 de Buenos Aires.
        if (turno === 1 && hora === 7) await safe(() => limpiarErrores(env.DB));
        // Y las corridas de las tareas programadas de hace más de 7 días (saludBase.ts).
        if (turno === 1 && hora === 7) await safe(() => limpiarCorridas(env.DB));
        // Guardar aunque la base esté ocupada: las claves de cambios ya hechos de más de 3 días (cambiosUnicos.ts).
        if (turno === 1 && hora === 7) await safe(() => limpiarCambios(env.DB));
        // Los envíos de prueba de formas.shop de más de 7 días (stp.ts).
        if (turno === 1 && hora === 7) await safe(() => limpiarPruebasStp(env.DB));
        // Salud del Hub, parte 2: los chequeos de datos (chequeos.ts), a las 4:20 de Buenos Aires, cuando nadie usa el Hub.
        if (turno === 2 && hora === 7) await safe(() => correrChequeos(env.DB));
        // Las marcas que podría tener cada cliente, para confirmar (marcas.ts): una vez por semana.
        if (turno === 3 && hora === 7) await safe(() => proponerMarcas(env.DB));
        // Lo que está en beta: avisa cuando una función ya cumplió todo para sacarle la etiqueta (beta.ts).
        if (turno === 2 && hora === 7) await safe(() => revisarBeta(env));
        // A los :20, de lunes a viernes de 9 a 20 de Buenos Aires: el workflow de GitHub que carga las fotos y el costo del logo
        // de los productos, si su cron no corrió en la última hora (sincrostp.ts).
        const ahora = new Date(event.scheduledTime);
        if (turno === 2 && ahora.getUTCDay() >= 1 && ahora.getUTCDay() <= 5 && ahora.getUTCHours() >= 12 && ahora.getUTCHours() <= 23) {
          await safe(() => dispararSincroPedidos(env, ahora.getTime()));
        }
        // Tareas automáticas que se cierran solas (tareasAuto.ts; solo la base de datos), una vez por hora a los :40.
        if (turno === 4) await safe(() => revisarTareasAutomaticas(env));
        // Las visitas a Documentos con 30 minutos sin señales y su evento en la ficha (documentos.ts; solo la base de datos).
        await safe(() => cerrarVisitas(env));
        // Facturación desde el Hub: si quedó algo para el agente sin tomar (un aviso que falló o una corrida que se cortó), lo
        // vuelve a despertar (facturacionDisparo.ts; como mucho cada 10 minutos).
        await safe(() => despertarAgente(env, 'cron'));
      }
    }
  },
} satisfies ExportedHandler<Env>;
