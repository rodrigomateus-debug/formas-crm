import { EMPRESA, NOMBRE_INTERNOS } from '../empresa';
import { bajarUrl } from './bajar';
import type { Ctx, Env, User } from './env';
import { HttpError } from './env';
import { Meta } from './meta';
import { getRow } from './records';
import { assertVisible, esMarketing, esOperaciones } from './alcance';
import { BASES, cambiarMarketing, darDeBaja, importarSupresion, listaSupresion, marketingDe, ORDEN_SUPRESION, MOTIVOS_SUPRESION, revisarEmails, temasConfig, TEXTO_CONFIRMACION, type PermisoImportacion } from './marketing';
import { leerEnvio } from './envio';
import { ESTADOS_CLIENTE } from './seguimiento';
import { importarFilas, MAX_FILAS } from './importar';
import { llamarApi, type Exec } from './mcpPuente';
import { agregarALista, borrarSegmento, contarSegmento, guardarSegmento, listarSegmentos, listasDeContacto, MOTIVOS_EXCLUSION, quitarDeLista, verSegmento } from './segmentos';
import {
  borrarPlantilla, catalogosParaMail, guardarPie, guardarPlantilla, listarPlantillas, MAX_COLUMNAS, MAX_KB, REDES, subirImagen, TIPOS, VARIABLES, verPie, verPlantilla,
  vistaPrevia, type Plantilla,
} from './plantillas';
import {
  aprobar, apruebanPropias, borrarCampana, cambiarCampana, cancelar, comoPlantilla, correrCampanas, crearCampana, desprogramar, devolver, duplicarCampana, enviosDeCampana, ESTADOS,
  guardarTope, leerTope, listarCampanas, mandarPrueba, pausar, pedirRevision, programar, reanudar, verCampana, vistaPreviaCampana, type CuerpoCampana,
} from './campanas';

// Email marketing desde Claude (pedido de Rodrigo del 04/12/2026: «que el de marketing pueda pedirle a su Claude y que trabaje
// con todas las funciones del módulo»). Cada herramienta llama a la misma función que usa la pantalla (marketing.ts,
// segmentos.ts, plantillas.ts, campanas.ts), así que los permisos y las validaciones son los mismos: pie legal fijo,
// supresión que manda, aprobación por otra persona, revisión antispam (la de validar(), parte 4.3), tope semanal, pruebas
// solo a casillas de Formas y envío en modo prueba hasta la parte 6. Acá no hay reglas propias: si algo cambia en el módulo,
// Claude lo hereda solo.
//
// Quién ve cada herramienta (`ver`, mcp.ts las saca de tools/list y las rechaza en tools/call):
// - Estado de marketing de un contacto y registrar una baja: todos menos Producción y Logística (como la tarjeta de la ficha).
// - El resto del módulo: Marketing y los administradores. «Solo mira» las ve, pero mcp.ts le corta las que escriben.
// - Pie legal, tope semanal, cargar supresión desde archivo y correr lo programado: solo administradores.
// - Dar o sacar «Aprueba sus propias campañas» (marketing_aprueba_propias): solo administradores (PATCH /users, por llamarApi); mirarlo, Marketing también.
//
// Estas herramientas llaman directo a las funciones del módulo y no pasan por los middlewares de api.ts: no hace falta,
// porque /marketing/* no tiene reglas de perfil en el middleware (SIN_MARKETING no lo toca), los permisos están adentro de
// cada función y la ficha del contacto se revisa con assertVisible, como en registroVisible. Lo nuevo (la IA, parte 4.4)
// ya va por llamarApi (mcpPuente.ts). El envío real (parte 6) suma marketing_envio y marketing_guardar_envio (por llamarApi);
// programar una campaña con el envío real prendido pide confirmo_real, y marketing_campana_envios muestra lo que pasó.

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean;
  ver?: (u: User) => boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

const deMarketing = (u: User) => u.role === 'admin' || esMarketing(u);
const comercial = (u: User) => !esOperaciones(u);
const admin = (u: User) => u.role === 'admin';

const ID = { type: 'integer' };
const VERSION_CAMPANA = { type: 'string', description: 'updated_at de la campaña revisada, para detectar ediciones de otra persona.' };
const origen = (env: Env, base: string) => (env.APP_URL ?? base).replace(/\/$/, '');

async function contacto(env: Env, ctx: Ctx, id: unknown) {
  if (id == null || !Number.isInteger(Number(id))) throw new HttpError(400, 'Falta contact_id (buscalo con search_records).');
  const rec = await getRow(env.DB, Number(id));
  await assertVisible(env.DB, new Meta(env.DB), ctx.user, rec);
  return rec;
}

// El HTML del mail es largo: va solo si se pide (incluir_html), así Claude no se llena de markup para revisar textos.
function sinHtml<T extends { html?: string }>(m: T, incluir: unknown) {
  if (incluir) return m;
  const { html, ...resto } = m;
  return { ...resto, html_omitido: html ? 'Pedilo con incluir_html: true.' : undefined };
}

const GUIA_BLOQUES = 'bloques: lista de filas; cada fila es un bloque suelto o una sección. '
  + 'Bloques: {tipo:"titulo",texto}, {tipo:"texto",texto} (admite **negrita**, links [texto](https://…) y saltos de línea), {tipo:"imagen",src,alt,url?}, '
  + '{tipo:"boton",texto,url}, {tipo:"productos",items:[{src,alt?,nombre,detalle?,url}]}, {tipo:"catalogo",documento_id,titulo,texto?,boton?} (documento_id de marketing_catalogos), '
  + '{tipo:"firma"} (la del comercial del contacto), {tipo:"separador"}, {tipo:"espaciador",alto}, {tipo:"redes",links:[{red,url}]}, {tipo:"destacado",titulo,texto?,codigo?}, '
  + '{tipo:"video",src,alt,url} (miniatura con link), {tipo:"tabla",filas:[["a","b"]],encabezado?}. '
  + 'Cada bloque acepta estilo {alinear:left|center|right, color:"#rrggbb", tam (px), fondo:"#rrggbb" (botón)}, movil {alinear, tam} y ver: todos|pc|movil. '
  + 'Bloques y secciones aceptan si:{campo,op,valor?} para mostrarlos solo a algunos contactos: campo nombre|empresa|comercial con op tiene|no_tiene, '
  + 'o campo base con op es|no_es y valor suscripcion|cliente|presupuesto|evento|manual (mirá cómo le llega a un contacto con marketing_vista_previa y contact_id). '
  + `Sección: {tipo:"seccion",columnas:[{bloques:[…]}] (1 a ${MAX_COLUMNAS}), anchos?:[% que suman 100, mínimo 15], estilo?:{fondo,espacio (0-64)}, movil?:{invertir}, ver?}. `
  + 'productos y catalogo van solo en secciones de una columna. Variables en textos y asunto: {{nombre}}, {{empresa}}, {{comercial}}, {{apellido}}, con valor por defecto {{nombre|hola}}. '
  + 'El pie legal y el link de baja los agrega el Hub siempre: no los pongas. Las imágenes: subilas con marketing_subir_imagen y usá la url que devuelve.';

export const MARKETING_TOOLS: Tool[] = [
  // ---------- Para empezar ----------
  {
    name: 'marketing_opciones',
    description: 'Email marketing (menú Marketing → Email marketing): punto de partida. Devuelve las bases del permiso, los temas, el texto de confirmación para importar, '
      + 'los tipos de bloque y variables de las plantillas, los estados de campaña, el tope semanal y qué puede hacer el usuario. Leelo antes de armar algo.',
    readOnly: true,
    ver: deMarketing,
    inputSchema: { type: 'object', properties: {} },
    run: async (_a, ctx, env) => ({
      bases_del_permiso: BASES,
      temas: await temasConfig(env.DB),
      texto_confirmacion_importar: TEXTO_CONFIRMACION,
      motivos_supresion: MOTIVOS_SUPRESION,
      motivos_exclusion_segmento: MOTIVOS_EXCLUSION,
      plantillas: { tipos_de_bloque: TIPOS, redes: REDES, variables: VARIABLES, max_columnas: MAX_COLUMNAS, max_kb: MAX_KB, guia: GUIA_BLOQUES },
      campanas: { estados: ESTADOS, tope_por_semana: await leerTope(env.DB),
        flujo: 'borrador → pedir_revision → (otra persona, o la misma si tiene «Aprueba sus propias campañas») aprobar o devolver → programar (fecha en hora de Argentina, o ahora) → enviando → enviada. Se puede pausar, reanudar, desprogramar o cancelar.' },
      envio: (await leerEnvio(env.DB)).activo
        ? 'Envío real activo. Programar manda correos reales. Pedí confirmación de la audiencia y del envío antes de programar.'
        : `Modo prueba. Las campañas se simulan. Las pruebas sí llegan a casillas de ${NOMBRE_INTERNOS}.`,
      yo: { id: ctx.user.id, nombre: ctx.user.name, perfil: ctx.user.role === 'admin' ? 'admin' : 'marketing', solo_mira: ctx.user.role === 'viewer',
        puede_cambiar_pie_tope_y_cargar_supresion: ctx.user.role === 'admin' },
    }),
  },

  // ---------- Contactos: estado de marketing y supresión (parte 1) ----------
  {
    name: 'marketing_contacto',
    description: 'El estado de marketing de un contacto: si puede recibir, la base del permiso con su evidencia, los temas, si está en la lista de supresión (baja, rebote, queja), '
      + 'el tipo de casilla, el historial de cambios y las listas fijas en las que está.',
    readOnly: true,
    ver: comercial,
    inputSchema: { type: 'object', properties: { contact_id: ID }, required: ['contact_id'] },
    run: async (a, ctx, env) => {
      const rec = await contacto(env, ctx, a.contact_id);
      const mk = await marketingDe(env.DB, ctx, rec);
      return { contact_id: rec.id, nombre: rec.name, ...mk, listas: mk.puede_cambiar ? await listasDeContacto(env.DB, rec.id) : [] };
    },
  },
  {
    name: 'marketing_cambiar_contacto',
    description: 'Cambia el estado de marketing de un contacto: estado (puede_recibir, sin_permiso, pausa), base del permiso, temas. motivo es obligatorio (queda en el historial). '
      + 'Para puede_recibir hacen falta base, al menos un tema y un mail válido. Un mail en la lista de supresión no vuelve a puede_recibir (ni con un administrador). '
      + 'Las bajas van con marketing_baja.',
    ver: deMarketing,
    inputSchema: {
      type: 'object',
      properties: {
        contact_id: ID,
        email: { type: 'string', description: 'Correo de la ficha revisada. Si cambió, hay que revisar el permiso de nuevo.' },
        estado: { type: 'string', enum: ['puede_recibir', 'sin_permiso', 'pausa'] },
        base: { type: 'string', description: 'Clave de bases_del_permiso (marketing_opciones).' },
        temas: { type: 'array', items: { type: 'string' }, description: 'Claves de temas (reemplaza la lista).' },
        evidencia: { type: 'object', description: 'Datos de cómo dio el permiso (formulario, archivo, texto aceptado, detalle).' },
        base_at: { type: 'string', description: 'Cuándo dio el permiso (ISO). Por defecto, ahora.' },
        motivo: { type: 'string', description: 'Por qué se cambia (obligatorio).' },
      },
      required: ['contact_id', 'motivo'],
    },
    run: async (a, ctx, env) => {
      const rec = await contacto(env, ctx, a.contact_id);
      return cambiarMarketing(env.DB, ctx, rec, { email: a.email, estado: a.estado, base: a.base, temas: a.temas, evidencia: a.evidencia, base_at: a.base_at, motivo: a.motivo });
    },
  },
  {
    name: 'marketing_baja',
    description: 'Registra que el contacto pidió no recibir más mails de marketing (por teléfono, por mail a su comercial). Vale al instante, para todos los temas, '
      + 'y va por mail: aunque se reimporte, no vuelve a recibir. motivo: cómo lo pidió (obligatorio).',
    ver: comercial,
    inputSchema: { type: 'object', properties: { contact_id: ID, motivo: { type: 'string' } }, required: ['contact_id', 'motivo'] },
    run: async (a, ctx, env) => darDeBaja(env.DB, ctx, await contacto(env, ctx, a.contact_id), a.motivo ?? ''),
  },
  {
    name: 'marketing_supresion',
    description: 'La lista de supresión (bajas, rebotes duros, quejas), por mail. buscar filtra por mail; motivo: baja, rebote_duro o queja.',
    readOnly: true,
    ver: deMarketing,
    inputSchema: {
      type: 'object',
      properties: {
        buscar: { type: 'string' }, motivo: { type: 'string', enum: [...MOTIVOS_SUPRESION] }, limite: { type: 'integer' }, desde: { type: 'integer', description: 'Para paginar.' },
        orden: { type: 'string', enum: Object.keys(ORDEN_SUPRESION), description: 'Columna por la que ordenar, como en la pantalla (por defecto, lo más nuevo primero).' },
        dir: { type: 'string', enum: ['asc', 'desc'] },
      },
    },
    run: async (a, ctx, env) => listaSupresion(env.DB, ctx, { buscar: a.buscar, motivo: a.motivo, limite: Number(a.limite), desde: Number(a.desde), orden: a.orden, dir: a.dir }),
  },
  {
    name: 'marketing_importar_supresion',
    description: 'Solo administradores: carga mails a la lista de supresión (por ejemplo, las bajas y rebotes de otra herramienta). filas: [{email, motivo?: baja|rebote_duro|queja, detalle?, fecha?}]. '
      + 'fuente: de dónde salen.',
    ver: admin,
    inputSchema: {
      type: 'object',
      properties: { filas: { type: 'array', items: { type: 'object' } }, fuente: { type: 'string' } },
      required: ['filas'],
    },
    run: async (a, ctx, env) => importarSupresion(env.DB, ctx, Array.isArray(a.filas) ? a.filas : [], a.fuente ?? ''),
  },

  // ---------- Importar con permiso (parte 2) ----------
  {
    name: 'marketing_revisar_emails',
    description: 'Revisa una lista de mails antes de importarlos: mal escritos, tipeos (gmial.com), dominios sin correo, casillas de un sector o descartables, repetidos y los que están en supresión. '
      + 'No cambia nada. Usalo antes de marketing_importar_contactos y mostrale los problemas a la persona.',
    readOnly: true,
    ver: deMarketing,
    inputSchema: { type: 'object', properties: { emails: { type: 'array', items: { type: 'string' } } }, required: ['emails'] },
    run: async (a, ctx, env) => revisarEmails(env.DB, ctx, Array.isArray(a.emails) ? a.emails : [], env.DNS_API_URL),
  },
  {
    name: 'marketing_importar_contactos',
    description: `Importa contactos (hasta ${MAX_FILAS} por llamada; para más, partilos y pasá desde_fila) con el permiso de marketing para todo el lote, igual que la pantalla de importar. `
      + 'filas: [{email, firstname, lastname, phone, jobtitle, __company: "nombre de la empresa", …}] (nombres internos de list_properties). '
      + 'permiso: {base, temas, detalle (de dónde sale el archivo y cómo dieron el permiso), archivo?, confirmo}. '
      + 'confirmo: true SOLO si la persona confirmó en la conversación el texto de texto_confirmacion_importar (marketing_opciones) después de leerlo: '
      + 'queda registrado con su usuario como evidencia. Los mails en supresión no reciben el permiso; los contactos de otra persona no se pisan.',
    ver: deMarketing,
    inputSchema: {
      type: 'object',
      properties: {
        filas: { type: 'array', items: { type: 'object' } },
        permiso: {
          type: 'object',
          properties: { base: { type: 'string' }, temas: { type: 'array', items: { type: 'string' } }, detalle: { type: 'string' }, archivo: { type: 'string' }, confirmo: { type: 'boolean' } },
          required: ['base', 'temas', 'detalle', 'confirmo'],
        },
        empresa_por_nombre: { type: 'boolean', description: 'Asociar a la empresa de __company, creándola si no existe (default true).' },
        desde_fila: { type: 'integer', description: 'Número de la primera fila de este lote dentro del archivo (para la evidencia).' },
      },
      required: ['filas', 'permiso'],
    },
    run: async (a, ctx, env) => {
      if (!a.permiso) throw new HttpError(400, 'Falta el permiso de marketing del lote (base, temas, detalle y confirmo).');
      if (Array.isArray(a.filas) && a.filas.length > MAX_FILAS) throw new HttpError(400, `Hasta ${MAX_FILAS} filas por llamada: partilo y pasá desde_fila.`);
      return importarFilas(env.DB, ctx, 'contact', { rows: a.filas, company_by_name: a.empresa_por_nombre, marketing: a.permiso as PermisoImportacion, desde_fila: a.desde_fila });
    },
  },

  // ---------- Segmentos y listas (parte 3) ----------
  {
    name: 'marketing_segmentos',
    description: 'Los segmentos (dinámicos: entran solos los que cumplen la regla) y las listas fijas, con cuántos miembros tiene cada lista. Sin id, todos; con id, uno con su regla y exclusiones.',
    readOnly: true,
    ver: deMarketing,
    inputSchema: { type: 'object', properties: { id: ID } },
    run: async (a, ctx, env) => (a.id ? verSegmento(env.DB, ctx, Number(a.id)) : listarSegmentos(env.DB, ctx)),
  },
  {
    name: 'marketing_segmentos_sugeridos',
    description: 'Segmentos sugeridos con criterio de email marketing B2B (clientes del último año, mejores clientes, en riesgo, para reactivar, prospectos en conversación, contactos nuevos, eventos, por unidad, por provincia), con para qué sirve cada uno, un consejo y las buenas prácticas. Son plantillas: no se guardan solas. Para usar uno, ajustá su regla si hace falta (los que traen «ajustar» lo piden), contalo con marketing_contar_segmento y guardalo con marketing_guardar_segmento (tipo dinamico, con su regla y exclusiones). Dice si ya existe uno con ese nombre.',
    readOnly: true,
    ver: deMarketing,
    inputSchema: { type: 'object', properties: {} },
    run: async (_a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', '/marketing/segmentos/sugeridos'),
  },
  {
    name: 'marketing_contar_segmento',
    description: 'Cuántos contactos entran en un segmento (guardado con segmento_id, o la regla que se está armando) y por qué no entra el resto: sin_email, suprimido, pausa, sin_permiso, '
      + 'sin_tema, interno, negocio_abierto, otro_segmento. Con tema, cuenta solo a los suscriptos a ese tema. ver elige qué muestra (default "entra"; o un motivo).',
    readOnly: true,
    ver: deMarketing,
    inputSchema: {
      type: 'object',
      properties: {
        segmento_id: ID, tipo: { type: 'string', enum: ['dinamico', 'fijo'] },
        regla: { type: 'object', description: '{groups: [[filtro, …], …]}: grupos unidos por O, filtros dentro de un grupo por Y. Filtro: {prop, op, value|values|high} como en search_records (contactos).' },
        exclusiones: { type: 'object', description: `{internos: bool (gente de ${EMPRESA.nombre}), negocio_abierto: bool, segmentos: [ids]}` },
        tema: { type: 'string' }, ver: { type: 'string', enum: ['entra', ...MOTIVOS_EXCLUSION] }, limite: { type: 'integer', description: 'Muestra, hasta 200 (default 50).' },
      },
    },
    run: async (a, ctx, env) => contarSegmento(env.DB, ctx, a),
  },
  {
    name: 'marketing_guardar_segmento',
    description: 'Crea (sin id) o cambia (con id) un segmento dinámico o una lista fija. tipo no se cambia después. Un dinámico necesita al menos un filtro; probalo antes con marketing_contar_segmento. '
      + 'Lo que no mandes queda como estaba.',
    ver: deMarketing,
    inputSchema: {
      type: 'object',
      properties: {
        id: ID, nombre: { type: 'string' }, descripcion: { type: 'string' }, tipo: { type: 'string', enum: ['dinamico', 'fijo'] },
        regla: { type: 'object', description: 'Como en marketing_contar_segmento.' }, exclusiones: { type: 'object' },
      },
    },
    run: async (a, ctx, env) => guardarSegmento(env.DB, ctx, a.id ? Number(a.id) : null, a),
  },
  {
    name: 'marketing_borrar_segmento',
    description: 'Archiva un segmento o lista (las campañas que lo usaron lo siguen nombrando). «Activos» viene con el Hub y no se borra.',
    ver: deMarketing,
    inputSchema: { type: 'object', properties: { id: ID }, required: ['id'] },
    run: async (a, ctx, env) => borrarSegmento(env.DB, ctx, Number(a.id)),
  },
  {
    name: 'marketing_lista',
    description: 'Agrega o quita contactos de una lista fija. Agregar: por ids de contacto o por mails (los que no existen o no ve, los devuelve aparte). Quitar: por ids.',
    ver: deMarketing,
    inputSchema: {
      type: 'object',
      properties: { id: ID, accion: { type: 'string', enum: ['agregar', 'quitar'] }, ids: { type: 'array', items: { type: 'integer' } }, emails: { type: 'array', items: { type: 'string' } } },
      required: ['id', 'accion'],
    },
    run: async (a, ctx, env) => (a.accion === 'quitar'
      ? quitarDeLista(env.DB, ctx, Number(a.id), a.ids ?? [])
      : agregarALista(env.DB, ctx, Number(a.id), { ids: a.ids, emails: a.emails })),
  },

  // ---------- Plantillas (parte 4, editor de secciones 4.1/4.2, revisión antispam 4.3) ----------
  {
    name: 'marketing_plantillas',
    description: 'Las plantillas de mail. Sin id, la lista (nombre, asunto, preheader, quién la tocó); con id, una completa con sus bloques y secciones.',
    readOnly: true,
    ver: deMarketing,
    inputSchema: { type: 'object', properties: { id: ID } },
    run: async (a, ctx, env) => {
      if (a.id) return verPlantilla(env.DB, ctx, Number(a.id));
      const r = await listarPlantillas(env.DB, ctx);
      return { plantillas: r.plantillas.map((p) => ({ id: p.id, nombre: p.nombre, asunto: p.asunto, preheader: p.preheader, filas: p.bloques.length, quien: p.quien, updated_at: p.updated_at })),
        variables: r.variables, max_kb: r.max_kb };
    },
  },
  {
    name: 'marketing_vista_previa',
    description: 'El mail como sale (asunto, preheader, texto plano y, si se pide, HTML), con los errores que impiden guardar o mandar y los avisos: revisión antispam (palabras de riesgo, '
      + 'texto invisible, texto e imagen, links, emojis, peso), variables sin valor, pie legal. Sirve para una plantilla guardada (id) o una que se está armando (asunto, preheader, bloques). '
      + 'contact_id usa los datos de ese contacto; datos: "ejemplo" (default) o "vacio" (los valores por defecto). Con ejemplo se ve todo lo condicional; con contact_id o vacio, solo lo que le llega a ese contacto (ocultos dice cuántos bloques no le salen; condiciones, cuáles tienen condición). ' + GUIA_BLOQUES,
    readOnly: true,
    ver: deMarketing,
    inputSchema: {
      type: 'object',
      properties: {
        id: ID, asunto: { type: 'string' }, preheader: { type: 'string' }, bloques: { type: 'array', items: { type: 'object' } },
        contact_id: ID, datos: { type: 'string', enum: ['ejemplo', 'vacio'] }, oscuro: { type: 'boolean', description: 'Como se ve en modo oscuro.' },
        incluir_html: { type: 'boolean' },
      },
    },
    run: async (a, ctx, env, base) => {
      const guardada = a.id ? await verPlantilla(env.DB, ctx, Number(a.id)) : null;
      const p: Partial<Plantilla> = { asunto: a.asunto ?? guardada?.asunto, preheader: a.preheader ?? guardada?.preheader, bloques: a.bloques ?? guardada?.bloques };
      const v = await vistaPrevia(env.DB, ctx, origen(env, base), { ...p, contact_id: a.contact_id, oscuro: a.oscuro, ver: a.datos === 'vacio' ? 'vacio' : undefined });
      return { ...sinHtml(v, a.incluir_html), se_puede_guardar: !v.errores.length };
    },
  },
  {
    name: 'marketing_guardar_plantilla',
    description: 'Crea (sin id) o cambia (con id) una plantilla. Lo que no mandes queda como estaba (bloques se reemplaza entero). Se guarda solo si no tiene errores '
      + '(los avisos dejan guardar): mirala antes con marketing_vista_previa. ' + GUIA_BLOQUES,
    ver: deMarketing,
    inputSchema: {
      type: 'object',
      properties: { id: ID, nombre: { type: 'string' }, asunto: { type: 'string' }, preheader: { type: 'string' }, bloques: { type: 'array', items: { type: 'object' } } },
    },
    run: async (a, ctx, env, base) => {
      const id = a.id ? Number(a.id) : null;
      const antes = id ? await verPlantilla(env.DB, ctx, id) : null;
      const p: Partial<Plantilla> = { nombre: a.nombre ?? antes?.nombre, asunto: a.asunto ?? antes?.asunto, preheader: a.preheader ?? antes?.preheader, bloques: a.bloques ?? antes?.bloques };
      return guardarPlantilla(env.DB, ctx, origen(env, base), id, p);
    },
  },
  {
    name: 'marketing_borrar_plantilla',
    description: 'Archiva una plantilla (las campañas que la copiaron no cambian).',
    ver: deMarketing,
    inputSchema: { type: 'object', properties: { id: ID }, required: ['id'] },
    run: async (a, ctx, env) => borrarPlantilla(env.DB, ctx, Number(a.id)),
  },
  {
    name: 'marketing_subir_imagen',
    description: 'Sube una imagen para usar en un mail (JPG, PNG, GIF o WebP, hasta 1 MB; para un mail alcanza con 1200 px de ancho) y devuelve su url pública. '
      + 'Mandá url (una imagen pública https) o base64 con tipo (image/png…).',
    ver: deMarketing,
    inputSchema: {
      type: 'object',
      properties: { url: { type: 'string' }, base64: { type: 'string' }, tipo: { type: 'string', enum: ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] }, nombre: { type: 'string' } },
    },
    run: async (a, ctx, env, base) => subirImagen(env, ctx, origen(env, base), await archivoDe(a)),
  },
  {
    name: 'marketing_ia',
    description: 'La IA del editor de mails (parte 4.4): devuelve borradores, no guarda nada. accion: "asunto" (3 asuntos con preheader para el mail), '
      + '"texto" (reescribe un bloque: modo escribir, acortar, alargar, cercano, formal, entusiasta, corregir o voseo; tipo titulo, texto, boton o destacado; texto actual), '
      + '"seccion" (2 opciones de una sección a partir de pedido) o "plantilla" (2 mails enteros a partir de un brief en pedido). Mandá asunto, preheader y bloques del mail '
      + 'como contexto. Cada sugerencia pasa por los controles del editor (antispam incluida). Tope: 50 pedidos por persona por día. Sin accion, devuelve el cupo del día. '
      + 'Para usar una sugerencia, guardala con marketing_guardar_plantilla.',
    ver: deMarketing,
    inputSchema: {
      type: 'object',
      properties: {
        accion: { type: 'string', enum: ['asunto', 'texto', 'seccion', 'plantilla'] },
        pedido: { type: 'string', description: 'Lo que se pide (texto, sección o brief).' },
        modo: { type: 'string', enum: ['escribir', 'acortar', 'alargar', 'cercano', 'formal', 'entusiasta', 'corregir', 'voseo'] },
        tipo: { type: 'string', enum: ['titulo', 'texto', 'boton', 'destacado'] },
        texto: { type: 'string', description: 'El texto actual del bloque (accion texto).' },
        plantilla_id: { ...ID, description: 'Usar de contexto una plantilla guardada.' },
        asunto: { type: 'string' }, preheader: { type: 'string' }, bloques: { type: 'array', items: { type: 'object' } },
      },
    },
    run: async (a, ctx, env, _base, exec) => {
      if (!a.accion) return llamarApi(env, ctx, exec, 'GET', '/marketing/plantillas/ia/cupo');
      const pl = a.plantilla_id ? await verPlantilla(env.DB, ctx, Number(a.plantilla_id)) : null;
      return llamarApi(env, ctx, exec, 'POST', '/marketing/plantillas/ia', { body: {
        accion: a.accion, pedido: a.pedido, modo: a.modo, tipo: a.tipo, texto: a.texto,
        asunto: a.asunto ?? pl?.asunto, preheader: a.preheader ?? pl?.preheader, bloques: a.bloques ?? pl?.bloques,
      } });
    },
  },
  // Parte 4.6: historial de versiones, por llamarApi.
  {
    name: 'marketing_versiones',
    description: 'El historial de versiones de una plantilla (cada guardado deja una, con quién, cuándo y qué cambió; las últimas 100). Con version_id, esa versión completa '
      + '(asunto, preheader, bloques) para compararla o mirarla con marketing_vista_previa.',
    readOnly: true,
    ver: deMarketing,
    inputSchema: { type: 'object', properties: { id: { ...ID, description: 'La plantilla.' }, version_id: ID }, required: ['id'] },
    run: async (a, ctx, env, _base, exec) => a.version_id
      ? llamarApi(env, ctx, exec, 'GET', `/marketing/plantillas/${Number(a.id)}/versiones/${Number(a.version_id)}`)
      : llamarApi(env, ctx, exec, 'GET', `/marketing/plantillas/${Number(a.id)}/versiones`),
  },
  {
    name: 'marketing_restaurar_version',
    description: 'Vuelve una plantilla a una versión anterior. No borra nada: queda como una versión nueva («Vuelta a la versión del…»), con la misma revisión que al guardar.',
    ver: deMarketing,
    inputSchema: { type: 'object', properties: { id: { ...ID, description: 'La plantilla.' }, version_id: ID }, required: ['id', 'version_id'] },
    run: async (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', `/marketing/plantillas/${Number(a.id)}/versiones/${Number(a.version_id)}/restaurar`),
  },
  // Parte 4.5: marca, secciones del equipo y galería de inicio, por llamarApi (las mismas rutas que la pantalla).
  {
    name: 'marketing_marca',
    description: 'La marca de los mails (parte 4.5): colores principal, acento, texto, fondo, botón y texto del botón, redondeo del botón, encabezado (color o blanco) y logos claro y a color, '
      + `con la de ${EMPRESA.nombre} por defecto y los últimos cambios. Se aplica a todas las plantillas al armar el mail.`,
    readOnly: true,
    ver: deMarketing,
    inputSchema: { type: 'object', properties: {} },
    run: async (_a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/marketing/marca'),
  },
  {
    name: 'marketing_guardar_marca',
    description: 'Solo administradores: cambia la marca de los mails (queda registrado quién y cuándo). Lo que no mandes queda como estaba. Colores en #rrggbb; se rechaza si el texto '
      + 'o el botón no tienen contraste suficiente, o si el encabezado es blanco sin logo a color. Los logos son url https (subilos con marketing_subir_imagen).',
    ver: admin,
    inputSchema: {
      type: 'object',
      properties: {
        principal: { type: 'string' }, acento: { type: 'string' }, texto: { type: 'string' }, fondo: { type: 'string' }, boton: { type: 'string' }, boton_texto: { type: 'string' },
        redondeo: { type: 'integer', minimum: 0, maximum: 24 }, encabezado: { type: 'string', enum: ['color', 'blanco'] },
        logo_claro: { type: 'string', description: 'Para el encabezado de color y el modo oscuro.' }, logo_color: { type: 'string', description: 'Para el encabezado blanco.' },
      },
    },
    run: async (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'PUT', '/marketing/marca', { body: a }),
  },
  {
    name: 'marketing_secciones',
    description: 'Las secciones guardadas del equipo (parte 4.5): nombre, la sección, versión, si es sincronizada y en cuántas plantillas se usa. Para usar una en una plantilla, '
      + 'copiala en bloques; si es sincronizada, agregale guardada:{id,version} para que el editor avise cuando haya una versión nueva.',
    readOnly: true,
    ver: deMarketing,
    inputSchema: { type: 'object', properties: {} },
    run: async (_a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/marketing/secciones'),
  },
  {
    name: 'marketing_guardar_seccion',
    description: 'Crea (sin id) o cambia (con id) una sección del equipo. Cambiar el contenido sube la versión; las plantillas que la usan no cambian solas, el editor les avisa. '
      + 'sincronizada: true para que avise; false es una copia suelta. ' + GUIA_BLOQUES,
    ver: deMarketing,
    inputSchema: {
      type: 'object',
      properties: { id: ID, nombre: { type: 'string' }, seccion: { type: 'object', description: 'Una sección {tipo:"seccion",columnas,…}.' }, sincronizada: { type: 'boolean' } },
    },
    run: async (a, ctx, env, _base, exec) => {
      const body = { nombre: a.nombre, seccion: a.seccion, sincronizada: a.sincronizada };
      return a.id ? llamarApi(env, ctx, exec, 'PUT', `/marketing/secciones/${Number(a.id)}`, { body }) : llamarApi(env, ctx, exec, 'POST', '/marketing/secciones', { body });
    },
  },
  {
    name: 'marketing_borrar_seccion',
    description: 'Archiva una sección del equipo. Las plantillas que la usaban se quedan con su copia.',
    ver: deMarketing,
    inputSchema: { type: 'object', properties: { id: ID }, required: ['id'] },
    run: async (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'DELETE', `/marketing/secciones/${Number(a.id)}`),
  },
  {
    name: 'marketing_inicios',
    description: `La galería de plantillas de inicio de ${EMPRESA.nombre} (bienvenida, lanzamiento, fin de año, catálogo, reactivación, novedades, evento). Sin clave, la lista; con clave, `
      + 'una con asunto, preheader y bloques. Para usarla, guardala con marketing_guardar_plantilla y completá lo que está entre corchetes.',
    readOnly: true,
    ver: deMarketing,
    inputSchema: { type: 'object', properties: { clave: { type: 'string' } } },
    run: async (a, ctx, env, _base, exec) => a.clave
      ? llamarApi(env, ctx, exec, 'GET', `/marketing/plantillas/inicios/${encodeURIComponent(String(a.clave))}`)
      : llamarApi(env, ctx, exec, 'GET', '/marketing/plantillas/inicios'),
  },
  {
    name: 'marketing_catalogos',
    description: 'Los catálogos de Documentos que se pueden poner en un mail (bloque catalogo, con su documento_id).',
    readOnly: true,
    ver: deMarketing,
    inputSchema: { type: 'object', properties: {} },
    run: async (_a, ctx, env) => catalogosParaMail(env.DB, ctx),
  },
  {
    name: 'marketing_pie',
    description: 'El pie legal que el Hub agrega a todos los mails (razón social, domicilio, por qué le llega según la base del permiso, normas) y sus cambios. Lo cambia un administrador.',
    readOnly: true,
    ver: deMarketing,
    inputSchema: { type: 'object', properties: {} },
    run: async (_a, ctx, env) => verPie(env.DB, ctx),
  },
  {
    name: 'marketing_guardar_pie',
    description: 'Solo administradores: cambia el pie legal (queda registrado quién y cuándo). Lo que no mandes queda como estaba.',
    ver: admin,
    inputSchema: {
      type: 'object',
      properties: { razon_social: { type: 'string' }, domicilio: { type: 'string' }, sin_base: { type: 'string', description: 'Por qué le llega, si no tiene base del permiso.' },
        motivos: { type: 'object', description: 'Por qué le llega, por base del permiso: {suscripcion, cliente, presupuesto, evento, manual}.' } },
    },
    run: async (a, ctx, env) => guardarPie(env.DB, ctx, a),
  },

  // ---------- Campañas (parte 5; envío real en la parte 6) ----------
  {
    name: 'marketing_campanas',
    description: 'Las campañas. Sin id, la lista con su estado; con id, una completa (plantilla, segmento, tema, remitente, aprobación, programación, conteo de envíos e historial).',
    readOnly: true,
    ver: deMarketing,
    inputSchema: { type: 'object', properties: { id: ID } },
    run: async (a, ctx, env) => (a.id ? verCampana(env.DB, ctx, Number(a.id)) : listarCampanas(env.DB, ctx)),
  },
  {
    name: 'marketing_guardar_campana',
    description: 'Crea (sin id: nombre y plantilla_id obligatorios; copia el contenido de la plantilla) o cambia (con id) una campaña: nombre, plantilla, segmento, tema, remitente '
      + `(id de usuario: sale como «Nombre de ${EMPRESA.nombre}»), asunto, preheader; recargar_plantilla vuelve a copiar la plantilla. Cambiar algo que no sea el nombre en una campaña aprobada o `
      + 'programada la devuelve a revisión. Una que ya arrancó no se cambia.',
    ver: deMarketing,
    inputSchema: {
      type: 'object',
      properties: {
        id: ID, version: VERSION_CAMPANA, nombre: { type: 'string' }, plantilla_id: ID, segmento_id: ID, tema: { type: 'string' }, remitente_user_id: ID,
        asunto: { type: 'string' }, preheader: { type: 'string' }, recargar_plantilla: { type: 'boolean' },
      },
    },
    run: async (a, ctx, env) => (a.id ? cambiarCampana(env.DB, ctx, Number(a.id), a as CuerpoCampana) : crearCampana(env.DB, ctx, a as CuerpoCampana)),
  },
  {
    name: 'marketing_campana_copiar',
    description: 'Duplica una campaña (como: "campana", queda en borrador y sin aprobación) o la guarda como plantilla nueva (como: "plantilla", con nombre opcional).',
    ver: deMarketing,
    inputSchema: { type: 'object', properties: { id: ID, como: { type: 'string', enum: ['campana', 'plantilla'] }, nombre: { type: 'string' } }, required: ['id', 'como'] },
    run: async (a, ctx, env, base) => (a.como === 'plantilla'
      ? comoPlantilla(env.DB, ctx, origen(env, base), Number(a.id), { nombre: a.nombre })
      : duplicarCampana(env.DB, ctx, Number(a.id))),
  },
  {
    name: 'marketing_borrar_campana',
    description: 'Archiva una campaña en borrador, en revisión, aprobada o cancelada (una programada, primero desprogramala o cancelala).',
    ver: deMarketing,
    inputSchema: { type: 'object', properties: { id: ID }, required: ['id'] },
    run: async (a, ctx, env) => borrarCampana(env.DB, ctx, Number(a.id)),
  },
  {
    name: 'marketing_campana_vista_previa',
    description: 'El mail de la campaña como sale (con los UTM y el remitente), con los controles antes de mandar: errores, avisos (antispam incluida) y cuántos le llegan con ese segmento y tema.',
    readOnly: true,
    ver: deMarketing,
    inputSchema: { type: 'object', properties: { id: ID, contact_id: ID, oscuro: { type: 'boolean' }, incluir_html: { type: 'boolean' } }, required: ['id'] },
    run: async (a, ctx, env, base) => sinHtml(await vistaPreviaCampana(env.DB, ctx, origen(env, base), Number(a.id), { contact_id: a.contact_id, oscuro: a.oscuro }), a.incluir_html),
  },
  {
    name: 'marketing_campana_prueba',
    description: `Manda la campaña de prueba, tal cual sale, a casillas de ${NOMBRE_INTERNOS} (hasta 10; por defecto, la del usuario). Sale desde la casilla del usuario (si el Hub no puede usarla, desde la dirección de los newsletters), con [Prueba] en el asunto. `
      + 'contact_id usa los datos de ese contacto.',
    ver: deMarketing,
    inputSchema: { type: 'object', properties: { id: ID, version: VERSION_CAMPANA, emails: { type: 'array', items: { type: 'string' } }, contact_id: ID }, required: ['id'] },
    run: async (a, ctx, env, base) => mandarPrueba(env, ctx, origen(env, base), Number(a.id), { version: a.version, emails: a.emails, contact_id: a.contact_id }),
  },
  {
    name: 'marketing_campana_estado',
    description: 'Mueve una campaña en su flujo. accion: pedir_revision (de borrador; corre los controles), aprobar (la aprueba otra persona: no quien la armó, la cambió o pidió la revisión, salvo quien tenga «Aprueba sus propias campañas», ver marketing_aprueba_propias), '
      + 'devolver (con motivo, vuelve a borrador), programar (fecha "2026-12-10 09:30" en hora de Argentina, hasta 90 días, o ahora: true), desprogramar, pausar, reanudar, cancelar '
      + '(lo que no salió, no sale). Antes de aprobar o programar, confirmalo con la persona. Si el envío real está prendido (marketing_envio), programar manda mails de verdad '
      + 'y pide confirmo_real: true, que solo podés mandar si la persona lo confirmó en la conversación sabiendo a cuántos le llega.',
    ver: deMarketing,
    inputSchema: {
      type: 'object',
      properties: {
        id: ID,
        version: VERSION_CAMPANA,
        accion: { type: 'string', enum: ['pedir_revision', 'aprobar', 'devolver', 'programar', 'desprogramar', 'pausar', 'reanudar', 'cancelar'] },
        motivo: { type: 'string', description: 'Para devolver: qué hay que cambiar.' },
        fecha: { type: 'string', description: 'Para programar: día y hora de Argentina (AAAA-MM-DD HH:MM).' },
        ahora: { type: 'boolean', description: 'Para programar: arrancar ya (con el envío real, arranca en los próximos 5 minutos).' },
        confirmo_real: { type: 'boolean', description: 'Para programar con el envío real prendido: la persona confirmó que sale de verdad.' },
      },
      required: ['id', 'accion'],
    },
    run: async (a, ctx, env, base) => {
      const id = Number(a.id);
      const o = origen(env, base);
      switch (a.accion) {
        case 'pedir_revision': return pedirRevision(env.DB, ctx, o, id, a.version);
        case 'aprobar': return aprobar(env.DB, ctx, o, id, a.version);
        case 'devolver': return devolver(env.DB, ctx, id, { motivo: a.motivo });
        case 'programar': return programar(env, ctx, o, id, { version: a.version, fecha: a.fecha, ahora: a.ahora, confirmo_real: a.confirmo_real === true });
        case 'desprogramar': return desprogramar(env.DB, ctx, id);
        case 'pausar': return pausar(env.DB, ctx, id);
        case 'reanudar': return reanudar(env.DB, ctx, id);
        case 'cancelar': return cancelar(env.DB, ctx, id);
        default: throw new HttpError(400, 'accion: pedir_revision, aprobar, devolver, programar, desprogramar, pausar, reanudar o cancelar.');
      }
    },
  },
  {
    name: 'marketing_campana_envios',
    description: 'A quiénes les salió (o se simuló, en modo prueba) una campaña y a quiénes no y por qué. estado: pendiente, enviando, simulado, enviado, salteado, cancelado, '
      + 'error, dudoso, entregado, rebote o queja. Para la próxima página pasá el valor de siguiente en despues. motivo filtra los salteados.',
    readOnly: true,
    ver: deMarketing,
    inputSchema: { type: 'object', properties: { id: ID, estado: { type: 'string' }, motivo: { type: 'string' }, limite: { type: 'integer' }, despues: { type: 'integer' } }, required: ['id'] },
    run: async (a, ctx, env) => enviosDeCampana(env.DB, ctx, Number(a.id), { estado: a.estado, motivo: a.motivo, limite: Number(a.limite) || undefined, despues: Number(a.despues) || undefined }),
  },
  {
    name: 'marketing_tope',
    description: 'Solo administradores: el tope de mails de marketing por contacto por semana (1 a 7). Sin por_semana, lo muestra.',
    ver: admin,
    inputSchema: { type: 'object', properties: { por_semana: { type: 'integer' } } },
    run: async (a, ctx, env) => (a.por_semana == null ? { por_semana: await leerTope(env.DB) } : guardarTope(env.DB, ctx, a)),
  },
  {
    name: 'marketing_aprueba_propias',
    description: 'Quiénes aprueban sus propias campañas (sin que tenga que aprobarlas otra persona; los controles corren igual). Sin usuario_id, '
      + 'lo muestra. Con usuario_id y si (true o false), lo da o lo saca: solo administradores. Cuenta solo para Marketing y administradores.',
    ver: deMarketing,
    inputSchema: { type: 'object', properties: { usuario_id: ID, si: { type: 'boolean' } } },
    run: async (a, ctx, env, _base, exec) => {
      if (a.usuario_id == null) return { aprueban_propias: await apruebanPropias(env.DB) };
      if (typeof a.si !== 'boolean') throw new HttpError(400, 'Falta si: true para darlo, false para sacarlo.');
      await llamarApi(env, ctx, exec, 'PATCH', `/users/${Number(a.usuario_id)}`, { body: { aprueba_propias_campanas: a.si } });
      return { aprueban_propias: await apruebanPropias(env.DB) };
    },
  },
  {
    name: 'marketing_correr_campanas',
    description: 'Solo administradores: corre ya lo programado (lo mismo que hace el Hub solo cada 5 minutos). Mails reales, a lo sumo 20 segundos; el resto sigue solo.',
    ver: admin,
    inputSchema: { type: 'object', properties: {} },
    run: async (_a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/marketing/campanas/correr'),
  },
  // Permiso por defecto (04/12/2026): clientes y quienes hablaron con un comercial arrancan con permiso, solos, una vez por hora.
  {
    name: 'marketing_permiso_por_defecto',
    description: 'El permiso de marketing por defecto: arrancan con permiso, solos, los contactos de empresas que compraron y los que hablaron con un comercial '
      + `(llamada, reunión, WhatsApp o mail respondido). No toca a quien ya tiene un estado guardado (le sacaron el permiso, está en pausa), la supresión ni a los de ${EMPRESA.nombre}. `
      + 'accion ver (Marketing y Admin): si está prendido y cuántos se sumaron. prender, apagar o correr (ya, hasta 1.000): solo administradores.',
    ver: deMarketing,
    readOnly: false,
    inputSchema: { type: 'object', properties: { accion: { type: 'string', enum: ['ver', 'prender', 'apagar', 'correr'] } } },
    run: async (a, ctx, env, _base, exec) => {
      const accion = String(a.accion ?? 'ver');
      if (accion === 'correr') return llamarApi(env, ctx, exec, 'POST', '/marketing/permiso-por-defecto/correr');
      if (accion === 'prender' || accion === 'apagar') return llamarApi(env, ctx, exec, 'PUT', '/marketing/permiso-por-defecto', { body: { activo: accion === 'prender' } });
      return llamarApi(env, ctx, exec, 'GET', '/marketing/permiso-por-defecto');
    },
  },
  // Permiso en lote (04/12/2026), por las mismas rutas que la barra de Contactos y el segmento.
  {
    name: 'marketing_permiso_lote',
    description: 'Da o saca el permiso de marketing a muchos contactos que ya están en el Hub: por contact_ids o segmento_id. En un segmento, dar toma a quienes están sin permiso y quitar a quienes entran hoy. '
      + 'accion dar: pide base (ver marketing_opciones), temas, detalle (de dónde sale y cómo dieron el permiso) y confirmo: true, que solo podés mandar si la persona '
      + 'confirmó en la conversación el texto de confirmación de marketing_opciones; la supresión, los que están en pausa y los sin mail quedan como estaban. '
      + 'accion quitar: los deja «sin permiso» con el detalle como motivo.',
    ver: deMarketing,
    inputSchema: {
      type: 'object',
      properties: {
        accion: { type: 'string', enum: ['dar', 'quitar'] }, contact_ids: { type: 'array', items: { type: 'integer' } },
        segmento_id: { type: 'integer', description: 'Para dar a los sin permiso o quitar a los que entran en ese segmento.' },
        base: { type: 'string' }, temas: { type: 'array', items: { type: 'string' } }, detalle: { type: 'string' }, confirmo: { type: 'boolean' },
      },
      required: ['accion', 'detalle'],
    },
    run: async (a, ctx, env, _base, exec) => {
      if (a.segmento_id && a.contact_ids?.length) throw new HttpError(400, 'Elegí un segmento o contactos, no ambos.');
      const ids: number[] = (a.contact_ids ?? []).map(Number);
      if (a.segmento_id) {
        let despues: number | null = 0;
        do {
          const pagina = await llamarApi(env, ctx, exec, 'POST', '/marketing/segmentos/ids', {
            body: { segmento_id: Number(a.segmento_id), motivo: a.accion === 'quitar' ? 'entra' : 'sin_permiso', despues },
          }) as { ids: number[]; siguiente: number | null };
          ids.push(...pagina.ids);
          despues = pagina.siguiente;
        } while (despues);
      }
      if (!ids.length) return { contactos: 0 };
      const suma: Record<string, number> = {};
      for (let i = 0; i < ids.length; i += 500) {
        const r = await llamarApi(env, ctx, exec, 'POST', '/marketing/permiso-lote', { body: { accion: a.accion, ids: ids.slice(i, i + 500), base: a.base, temas: a.temas, detalle: a.detalle, confirmo: a.confirmo === true } }) as Record<string, number>;
        for (const [k, v] of Object.entries(r)) suma[k] = (suma[k] ?? 0) + v;
      }
      return { contactos: ids.length, ...suma };
    },
  },
  // Parte 6: el envío real por Amazon SES (envio.ts), por las mismas rutas que la pantalla «Envío».
  {
    name: 'marketing_envio',
    description: 'El envío real por Amazon SES (parte 6): si está prendido, la dirección de envío, la casilla de respuestas, la región, los mails por segundo y el tope por día, '
      + 'lo que falta para poder mandar, lo mandado en 24 horas y los rebotes y quejas de 30 días. Con probar: true consulta además la cuenta de SES (si salió del sandbox, '
      + 'cupo del día, tasa máxima y si AWS la tiene en revisión o pausada).',
    readOnly: true,
    ver: deMarketing,
    inputSchema: { type: 'object', properties: { probar: { type: 'boolean' } } },
    run: async (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/marketing/envio', { query: a.probar ? { probar: '1' } : {} }),
  },
  {
    name: 'marketing_guardar_envio',
    description: 'Solo administradores: cambia la configuración del envío real (queda registrado quién y cuándo). Lo que no mandes queda como estaba. activo: true prende el envío '
      + 'real (desde ahí, las campañas que se programen salen de verdad); se rechaza si falta algo (claves, dirección, casilla de respuestas, configuration set o domicilio del pie). '
      + 'Para calentar un dominio nuevo, empezá con un tope por día bajo y subilo de a poco. Confirmá con la persona antes de prender el envío real.',
    ver: admin,
    inputSchema: {
      type: 'object',
      properties: {
        activo: { type: 'boolean' }, region: { type: 'string', description: 'Región de AWS, por ejemplo us-east-1.' },
        desde: { type: 'string', description: 'Dirección de envío, del subdominio verificado en SES.' }, responder_a: { type: 'string', description: 'Casilla de respuestas.' },
        config_set: { type: 'string', description: 'Configuration set de SES (manda los eventos a SNS).' }, topic_arn: { type: 'string', description: 'ARN del tema de SNS (opcional, para validar).' },
        por_segundo: { type: 'integer', minimum: 1, maximum: 50 }, por_dia: { type: 'integer', minimum: 1 },
      },
    },
    run: async (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'PUT', '/marketing/envio', { body: a }),
  },
  // Parte 7 (seguimiento.ts): aperturas y clics, por llamarApi (mismas rutas y permisos que la pantalla).
  {
    name: 'marketing_campana_metricas',
    description: 'Los resultados de una campaña: enviados, entregados, abrieron (abrieron_solo_apple es la parte estimada: Apple Mail baja las imágenes solo), '
      + 'clickearon, clics, tasa_apertura, ctr (clickearon sobre entregados), ctor (clickearon sobre abrieron), rebotes, quejas, bajas, los clics de cada link '
      + '(links: n, url sin UTM, clics, personas) y por_hora (UTC). No cuentan los antivirus y filtros de correo, que abren el mail y prueban los links solos en los primeros 2 minutos (descartados_antivirus). '
      + 'por_confirmar: personas cuyo clic puede ser de un antivirus (entre 2 y 10 minutos y con otra señal); no suman en clickearon, así que no las des por interesadas. '
      + 'por_estado: lo mismo separado por el estado del cliente de hoy (Activo, Recuperado, Nuevo, En riesgo, Perdido, Dormido o Sin estado); quiénes son, con marketing_campana_quienes. '
      + 'seguimiento: si la medición está prendida.',
    readOnly: true,
    ver: deMarketing,
    inputSchema: { type: 'object', properties: { id: ID }, required: ['id'] },
    run: async (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', `/marketing/campanas/${Number(a.id)}/metricas`),
  },
  {
    name: 'marketing_campana_quienes',
    description: 'Las personas detrás de cada número de una campaña: que = clic (clickearon, con cuántos clics y qué links), apertura (abrieron), por_confirmar (un clic que puede ser de un antivirus: avisalo si lo mostrás), sin_abrir (les llegó y no lo abrieron), '
      + 'enviados, rebotes (y quejas por spam) o bajas, con su empresa, su estado de cliente de hoy y su comercial. estado filtra por el estado del cliente: por ejemplo, '
      + 'que = clic y estado = Perdido son los clientes perdidos que tocaron un link (para que su comercial los llame: create_task con comercial_id y contact_id). '
      + 'limite hasta 1000.',
    readOnly: true,
    ver: deMarketing,
    inputSchema: { type: 'object', properties: { id: ID, que: { type: 'string', enum: ['clic', 'por_confirmar', 'apertura', 'sin_abrir', 'enviados', 'rebotes', 'bajas'] },
      estado: { type: 'string', enum: [...ESTADOS_CLIENTE, 'Sin estado'] }, limite: { type: 'integer' } }, required: ['id'] },
    run: async (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', `/marketing/campanas/${Number(a.id)}/quienes`, { query: { que: a.que, estado: a.estado, limite: a.limite } }),
  },
  {
    name: 'marketing_campana_que_salio',
    description: 'Qué salió de una campaña, de quienes clickearon: conversaciones de WhatsApp (Darwin) en los 7 días después del clic y negocios nuevos '
      + '(del contacto o de su empresa) en los 30 días, con montos. Los pedidos solo los ven los administradores (pedidos: null para Marketing). '
      + 'Es lo que pasó después del clic, no prueba que haya sido por el mail.',
    readOnly: true,
    ver: deMarketing,
    inputSchema: { type: 'object', properties: { id: ID }, required: ['id'] },
    run: async (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', `/marketing/campanas/${Number(a.id)}/que-salio`),
  },
  {
    name: 'marketing_seguimiento',
    description: 'La llave «Medir aperturas y clics» de los mails de marketing (prendida de entrada): con ella, cada mail lleva un píxel y sus links pasan '
      + 'por el Hub, y el pie lo avisa. Sin prendido, la muestra. Con prendido (true o false), la cambia: solo administradores.',
    ver: deMarketing,
    inputSchema: { type: 'object', properties: { prendido: { type: 'boolean' } } },
    run: async (a, ctx, env, _base, exec) => (typeof a.prendido === 'boolean'
      ? llamarApi(env, ctx, exec, 'PUT', '/marketing/seguimiento', { body: { prendido: a.prendido } })
      : llamarApi(env, ctx, exec, 'GET', '/marketing/seguimiento')),
  },
];

// La imagen desde Claude: una url pública o el archivo en base64 (subirImagen revisa tipo y tamaño, igual que la pantalla).
const MAX_BAJAR = 1024 * 1024;
async function archivoDe(a: Record<string, any>): Promise<File> {
  if (a.base64) {
    const limpio = String(a.base64).replace(/^data:([^;]+);base64,/, (_m, t: string) => { a.tipo ??= t; return ''; }).replace(/\s/g, '');
    if (limpio.length > MAX_BAJAR * 1.4) throw new HttpError(400, 'La imagen pesa más de 1 MB: achicala (para un mail alcanza con 1200 px de ancho).');
    let bytes: Uint8Array<ArrayBuffer>;
    try { bytes = Uint8Array.from(atob(limpio), (ch) => ch.charCodeAt(0)); } catch { throw new HttpError(400, 'El base64 de la imagen no es válido.'); }
    return new File([bytes], a.nombre || 'imagen', { type: String(a.tipo ?? '') });
  }
  const url = String(a.url ?? '').trim();
  if (!/^https:\/\//i.test(url)) throw new HttpError(400, 'Mandá url (https) o base64 con tipo.');
  const res = await bajarUrl(url);
  if (!res.ok) throw new HttpError(400, `No pude bajar la imagen (${res.status}).`);
  const tipo = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  const largo = Number(res.headers.get('content-length') ?? 0);
  if (largo > MAX_BAJAR) throw new HttpError(400, 'La imagen pesa más de 1 MB: achicala (para un mail alcanza con 1200 px de ancho).');
  const buf = await res.arrayBuffer();
  return new File([buf], a.nombre || url.split('/').pop() || 'imagen', { type: tipo });
}
