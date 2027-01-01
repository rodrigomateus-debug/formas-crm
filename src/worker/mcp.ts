import { EMPRESA, tieneOperaciones, tieneSeccion } from '../empresa';
import { etapasPorUnidad, nombreEtapaPedido } from './etapasPedido';
import { facturacionPedido } from './facturado';
import type { Ctx, Env, ObjectType, Profile, User } from './env';
import { assertType, HttpError, OBJECT_TYPES } from './env';
import { esSobrecargaD1, Sobrecarga } from './sobrecarga';
import { contarSobrecarga } from './sobrecargaCuenta';
import { Meta } from './meta';
import { getRow, rowToRecord, searchRecords, sqlFor, type Filter } from './records';
import { associationsOf, primaryCompanyId } from './associations';
import { limpiarGrupales } from './calendar';
import { campanasParaClaude } from './campanasActividad';
import { createActivity, getActivity, listTasks, timeline, updateActivity, ACTIVITY_TYPES } from './activities';
import { applyBundle, type Bundle } from './upsert';
import { orderProducts } from './productos';
import { detalleLegible } from './estadoVentas';
import { comentar, comentarios, resumenTareas } from './tareas';
import { canSee, visiblePipelineIds } from './pipelines';
import { buscarConsultas, cargarConversacion, CATALOGO, OCASIONES, pendientesDeRespuesta } from './darwin';
import { cambiarEstadoIdea, listarIdeas } from './ideas';
import { DOCUMENTOS_TOOLS } from './documentosMcp';
import { NC_TOOLS } from './noConformidadesMcp';
import { MARKETING_TOOLS } from './marketingMcp';
import { SECUENCIAS_TOOLS } from './secuenciasMcp';
import { NOTIFICACIONES_TOOLS } from './notificacionesMcp';
import { PRODUCCION_TOOLS } from './produccionMcp';
import { CRONOGRAMA_TOOLS } from './cronogramaMcp';
import { hoyBsAs } from './cronograma';
import { DEPOSITO_TOOLS } from './depositoMcp';
import { CONFIGURACION_TOOLS } from './configuracionMcp';
import { FICHA_TOOLS } from './fichaMcp';
import { INTERMEDIARIOS_TOOLS } from './intermediariosMcp';
import { BOCETOS_TOOLS } from './bocetosMcp';
import { CALENDARIO_TOOLS } from './calendarioMcp';
import { RECORRIDOS_TOOLS } from './recorridosMcp';
import { MUESTRAS_TOOLS } from './muestrasMcp';
import { EOS_TOOLS } from './eosMcp';
import { ANALITICAS_TOOLS } from './analiticasMcp';
import { CHARLAS_TOOLS } from './charlasMcp';
import { ConImagen, llamarApi, type Exec } from './mcpPuente';
import { CONVERSACION_TOOLS } from './conversacionMcp';
import { PEDIDOS_TOOLS } from './pedidosMcp';
import { VISTAS_TOOLS } from './vistasMcp';
import { MENU_TOOLS } from './menuMcp';
import { TAREA_CLIENTE_TOOLS } from './tareaClienteMcp';
import { sumarContactoPrincipal } from './tareaVinculos';
import { saludoDe } from './apodo';
import { SALUD_TOOLS } from './saludMcp';
import { senalClaude } from './presencia';
import { PRESENCIA_TOOLS } from './presenciaMcp';
import { BETA_TOOLS } from './betaMcp';
import { BENEFICIOS_TOOLS } from './beneficiosMcp';
import { BENEFICIO, esBeneficio, sinBeneficiosSql } from '../../web/src/beneficiosRegla';
import { LINKEDIN_TOOLS } from './inboundMcp';
import { INVESTIGACION_TOOLS } from './investigacionMcp';
import { MARCAS_TOOLS } from './marcasMcp';
import { anotarFalla, esFalla } from './errores';
import { TAREAS_AUTO_TOOLS } from './tareasAutoMcp';
import { BANDEJA_TOOLS } from './bandejaMcp';
import { COTIZACIONES_TOOLS } from './cotizacionesMcp';
import { comprasPorAnio } from './comprasAnio';
import { emitiendo, esperar, mailAgente, mensajeAgente, pendientesAgente, preguntar, proponer, resultado, tomar } from './facturacion';
import { empresaDeQuien, nombresDe, resumenEmpresa } from './empresasListado';
import { assertActividadVisible, assertHistorial, sinHistorial, veListadoEmpresas, assertVisible, atiende, esDeposito, esDeSuEquipo, esMarketing, MARKETING_ASIGNA, marketingPuedeAsignar, marketingPuedeCambiar, esOperaciones, esSuyo, nombrePerfil, perfilesDe, puedeVer, restringido, soloLogistica, visibleSql } from './alcance';
import { hayCupo, MENSAJE_FRENO } from './frenoConector';

// Servidor MCP (Streamable HTTP, respuestas JSON) para que Claude y Cowork lean y actualicen el CRM.
// Reemplaza al conector de HubSpot: mismas ideas (buscar, crear, actualizar, asociar, registrar actividad).

const PROTOCOL = '2025-06-18';

const FILTER_SCHEMA = {
  type: 'array',
  description: 'Filtros AND. op: eq, neq, contains, not_contains, in, not_in, gt, gte, lt, lte, between (value+high), known, unknown, within_last (días), within_next (días), before_days_ago (días). En owner_id, value "me" es el usuario del token.',
  items: {
    type: 'object',
    properties: {
      prop: { type: 'string' }, op: { type: 'string' }, value: {}, values: { type: 'array', items: {} }, high: {},
    },
    required: ['prop', 'op'],
  },
};

// Los tipos que usa esta empresa (src/empresa.ts).
const TIPOS = OBJECT_TYPES.filter((t) => tieneSeccion(t === 'company' ? 'companies' : `${t}s`));
const OBJ = { type: 'string', enum: TIPOS, description: 'contact (contacto), company (empresa), deal (negocio), order (pedido)' };
const IDS = { type: 'array', items: { type: 'integer' } };

interface Tool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  readOnly?: boolean;
  // A quién le aparece (sin `ver`, a todos). Las que no le corresponden no salen en tools/list y dan 403 si se llaman.
  ver?: (u: User) => boolean;
  // exec: el ExecutionContext del pedido, para las herramientas que pasan por la API (mcpPuente.ts).
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

// Días desde una fecha AAAA-MM-DD hasta hoy en Buenos Aires (cronograma.ts, hoyBsAs), por día calendario.
const diasDesdeFecha = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)
  ? Math.round((Date.parse(hoyBsAs()) - Date.parse(v.slice(0, 10))) / 86_400_000) : null);
const link = (base: string, type: string, id: number) => `${base}/${type === 'company' ? 'companies' : `${type}s`}/${id}`;

function slim(base: string, r: ReturnType<typeof rowToRecord>, props?: string[]) {
  const p = props?.length ? Object.fromEntries(props.map((k) => [k, r.props[k] ?? null])) : Object.fromEntries(Object.entries(r.props).filter(([, v]) => v != null && v !== ''));
  // Pedidos: si está sin facturar o facturado en parte según Finnegans (facturado.ts), lo mismo que el tag de la pantalla.
  return { id: r.id, type: r.type, name: r.name, url: link(base, r.type, r.id), properties: p,
    ...(r.type === 'order' ? { facturacion: facturacionPedido(r.props) } : {}) };
}

const TODAS: Tool[] = [
  {
    name: 'search_records',
    description: 'Busca contactos, empresas, negocios o pedidos. Texto libre (nombre, mail, dominio, teléfono, id) y/o filtros por propiedad. Devuelve total y registros con link al CRM. Para ver qué propiedades existen usá list_properties. '
      + 'Contactos y empresas tienen tipo_de_relacion («Relación», de varias opciones separadas por «;»): cliente (o vacío), proveedor (de artículos), impresor, equipo (gente de la casa) u otro. '
      + 'Una empresa puede ser varias a la vez, por ejemplo "cliente;impresor": al cambiarla mandá la lista entera. Para clientes y prospectos (prospectar, '
      + 'seguimientos, listados comerciales) filtrá con { prop: "__relacion", op: "in", values: ["cliente"] }: los proveedores y el equipo no son clientes. '
      + '{ prop: "__relacion", values: ["proveedor", "impresor"] } trae las que tienen alguna de esas relaciones (aunque además sean clientes). '
      + 'Contactos y empresas tienen propietarios_anteriores (ids de usuarios separados por «;»: quienes lo tuvieron antes al menos un mes, calculado solo): '
      + 'para los que tuvo alguien antes, { prop: "propietarios_anteriores", op: "in", values: [id] }; no entra en los filtros de owner_id. Detalle con propietarios_anteriores. '
      + 'En empresas salen todas, con `asignada_a` (quién la tiene). Las que traen `solo_resumen: true` no son del perfil de quien pregunta: van los datos básicos, sin montos, teléfonos, mails ni '
      + 'actividad, y no entran en los filtros por esos datos. Para las propias: { prop: "owner_id", op: "eq", value: "me" }. Para saber de quién es una sola, empresa_de_quien. '
      + 'Cada pedido trae `facturacion`: "sin_facturar" (Finnegans dice que falta facturarlo entero), "en_parte" (tiene factura y queda algo por facturar) o null '
      + '(facturado, anulado o sin dato de Finnegans). Para listar los que tienen algo sin facturar: { prop: "importe_por_facturar", op: "gt", value: 0 }. '
      + 'En pedidos, query busca también por lo que llevan: el nombre del producto, su SKU o la descripción («mochila», «mochila negra»), con todas las palabras en el mismo producto. '
      + 'Los que aparecen por eso traen `productos_que_coinciden`. Sirve para «qué pedidos llevan X», y se combina con filters (etapa, comercial, fechas). '
      + 'Perfil Logística (sin Producción): no tiene la lista de pedidos; busca un pedido puntual por texto (limit hasta 10, sin filtros ni offset) o los de una empresa (associated_with).',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: {
        object_type: OBJ,
        query: { type: 'string' },
        filters: FILTER_SCHEMA,
        associated_with: { type: 'integer', description: 'Solo registros asociados a este id (ej. negocios de una empresa).' },
        sort: { type: 'string', description: 'Propiedad para ordenar (default hs_lastmodifieddate).' },
        direction: { type: 'string', enum: ['asc', 'desc'] },
        limit: { type: 'integer', description: 'Máximo 200 (default 20).' },
        offset: { type: 'integer' },
        properties: { type: 'array', items: { type: 'string' }, description: 'Propiedades a devolver (default: todas las que tienen valor).' },
      },
      required: ['object_type'],
    },
    run: async (a, ctx, env, base) => {
      const res = await searchRecords(env.DB, ctx, assertType(a.object_type), {
        listado: true, q: a.query, filters: a.filters, associatedWith: a.associated_with, sort: a.sort, dir: a.direction, limit: Math.min(a.limit ?? 20, 200), offset: a.offset, porProducto: true,
      });
      const duenias = a.object_type === 'company' ? await nombresDe(env.DB, res.results.map((r) => r.props.owner_id)) : null;
      return { total: res.total, offset: res.offset, results: res.results.map((r) => ({ ...slim(base, r, a.properties),
        ...(duenias ? { asignada_a: r.props.owner_id == null ? 'Sin asignar' : duenias.get(Number(r.props.owner_id)) ?? `Usuario ${r.props.owner_id}` } : {}), ...(r.ajeno ? { solo_resumen: true } : {}), ...(r.coincide ? { productos_que_coinciden: r.coincide.productos } : {}) })) };
    },
  },
  {
    name: 'empresa_de_quien',
    description: 'De quién es una empresa: quién la tiene asignada en el Hub, o si está sin asignar. Usala cuando alguien se contacta y hay que saber a qué comercial le corresponde. Busca entre todas las empresas, '
      + 'también las de otras comerciales, por nombre, razón social, dominio, mail, teléfono o CUIT.',
    readOnly: true,
    ver: (u) => !esDeposito(u),
    inputSchema: { type: 'object', properties: { buscar: { type: 'string', description: 'Nombre, razón social, dominio, mail, teléfono o CUIT.' }, limit: { type: 'integer', description: 'Máximo 50 (default 10).' } }, required: ['buscar'] },
    run: async (a, ctx, env, base) => {
      const r = await empresaDeQuien(env.DB, ctx, String(a.buscar ?? ''), a.limit);
      return { total: r.total, empresas: r.empresas.map((e) => ({ ...e, url: link(base, 'company', e.id) })) };
    },
  },
  {
    name: 'get_record',
    description: 'Una empresa que no es del perfil de quien pregunta viene en resumen (`solo_resumen`), con quién la tiene asignada y sin actividad. Trae un registro por id con todas sus propiedades, sus asociaciones (contactos, empresas, negocios, pedidos) y la actividad reciente (notas, mails, llamadas, reuniones, WhatsApp, tareas). Los mails automáticos de campañas de marketing vienen aparte, en `campanas_recibidas` (campaña, asunto, fecha y si llegó, rebotó, lo abrió o hizo clic): no los escribió una comercial ni cuentan como contacto. En los pedidos, también sus productos (de Finnegans o, si no tiene renglones, los artículos del PDV de ClickUp).',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'integer' }, activity_limit: { type: 'integer', description: 'Cuántas actividades traer (default 15, 0 = ninguna).' } },
      required: ['id'],
    },
    run: async (a, ctx, env, base) => {
      const row = await getRow(env.DB, Number(a.id));
      const meta = new Meta(env.DB);
      if (row.object_type === 'company' && !row.archived && veListadoEmpresas(ctx.user) && !(await puedeVer(env.DB, ctx.user, row))) {
        const r = await resumenEmpresa(env.DB, ctx, row.id);
        if ('record' in r && r.record) return { ...slim(base, r.record), asignada_a: r.propietario ? r.propietario.nombre ?? `Usuario ${r.propietario.id}` : 'Sin asignar', solo_resumen: true,
          nota: 'La actividad y el historial los ve quien la tiene asignada.' };
      }
      await assertVisible(env.DB, meta, ctx.user, row);
      const visible = await visiblePipelineIds(meta, ctx.user);
      const hidden = visible ? (await meta.pipelines()).map((p) => p.id).filter((id) => !visible.includes(id)) : [];
      const assoc = await associationsOf(env.DB, row.id, hidden, ctx.user);
      const lim = a.activity_limit ?? 15;
      const tl = lim ? await timeline(env.DB, row, { limit: lim, hiddenPipelines: hidden, user: ctx.user }) : null;
      return {
        ...slim(base, rowToRecord(row)),
        archived: !!row.archived,
        associations: Object.fromEntries(Object.entries(assoc).map(([t, list]) => [t, list.map((r) => ({ id: r.id, name: r.name, url: link(base, t, r.id), primary: r.primary }))])),
        activity: tl?.activities.map((x) => ({
          id: x.id, type: x.type, when: x.type === 'task' ? x.due_at : x.occurred_at, subject: x.subject, body: x.body.slice(0, 1500),
          direction: x.direction, status: x.status, owner_id: x.owner_id,
        })),
        activity_counts: tl?.counts,
        ...(sinHistorial(ctx.user, row) ? { nota: 'Está asignada a otra persona: la actividad trae solo lo que hizo quien pregunta o es de sus registros.' } : {}),
        ...(tl?.campanas.length ? { campanas_recibidas: campanasParaClaude(tl.campanas) } : {}),
        // El nombre de la etapa del pedido como lo ve su unidad (Corporate: «Pendiente de boceto u OC»; etapasPedido.ts).
        ...(row.object_type === 'order' ? { etapa_nombre: await (async () => {
          const props = rowToRecord(row).props;
          const v = props.hs_pipeline_stage;
          if (v == null) return null;
          const base = (await meta.property('order', 'hs_pipeline_stage'))?.options.find((o) => o.value === v)?.label ?? String(v);
          return nombreEtapaPedido(v, base, [props.unidad_de_negocio]);
        })() } : {}),
        ...(row.object_type === 'order' ? { productos: await orderProducts(env, row.id, rowToRecord(row).props).then((r) => ({ origen: r.source, error: r.error,
          // talle y producto: una prenda en varios talles es un solo producto (talles.ts); sus renglones comparten `producto`.
          items: r.items.map((i) => ({ nombre: i.name, codigo: i.code, cantidad: i.quantity, precio: i.unit_price, subtotal: i.subtotal, estado: i.status, foto: i.image_url,
            ...(i.grupo ? { talle: i.talle, producto: r.grupos[i.grupo]?.nombre ?? null } : {}) })) })).catch((e) => ({ error: (e as Error).message })) } : {}),
      };
    },
  },
  {
    name: 'create_record',
    description: 'Crea un contacto, empresa o negocio. Los pedidos NO se crean a mano: vienen de Finnegans (entran solos; produccion_traer_pedidos los trae ya) y se rechaza con ese aviso, salvo que un administrador prenda la llave «Crear pedidos a mano» en Configuración (entonces solo administradores). Los contactos se deduplican por email (si ya existe da error con el id). En negocios: pipeline y dealstage aceptan id o nombre; si falta la etapa va a la primera. Conviene usar upsert_bundle cuando hay que crear contacto + empresa + negocio juntos.',
    inputSchema: {
      type: 'object',
      properties: {
        object_type: OBJ,
        properties: { type: 'object', description: 'Nombre interno → valor. owner_id es el id del usuario (ver list_users).' },
        associate_with: { ...IDS, description: 'Ids de registros a asociar.' },
      },
      required: ['object_type', 'properties'],
    },
    // Por la misma ruta que la pantalla (mcpPuente.ts): un pedido en un solo negocio, la empresa obligatoria del pipeline,
    // el monto del negocio desde sus pedidos, el N° de PDV que vincula negocio y pedido, a nombre de quién se puede crear…
    run: async (a, ctx, env, base, exec) => {
      const type = assertType(a.object_type);
      const rec = await llamarApi(env, ctx, exec, 'POST', `/records/${type}`, { body: { props: a.properties ?? {}, associations: a.associate_with ?? [] } });
      return slim(base, rowToRecord(await getRow(env.DB, Number(rec.id))));
    },
  },
  {
    name: 'update_record',
    description: 'Actualiza propiedades de un registro (para vaciar una propiedad mandá null). El monto de un negocio (amount) va como número en pesos (430510); si lo mandás como texto se lee como en la Argentina, con punto de miles y coma decimal («430.510,50»). Mover un negocio de etapa = cambiar dealstage; si la etapa pide datos (required_props de list_pipelines, como «Feedback del cliente» al pasar a «Ajuste de Cotización» en Corporate), mandalos en el mismo llamado o el cambio se rechaza diciendo qué falta. Las propiedades de selección múltiple van como lista o separadas por «;». En un pedido, la etapa es hs_pipeline_stage: los de Corporate no van a «$ Pendiente de Anticipo» (se rechaza) y su «Pendiente de boceto u OC» es la misma etapa que «Pendiente Boceto Digital» (list_properties, etapas_por_unidad). A mano (Ventas, Back office y Producción) se mueve solo antes de producción (confirmado, anticipo, boceto, listo para producción); de ahí en adelante sale de los estados de los productos en Producción (produccion_editar), y anular es solo de administración. El N° de PDV de un negocio (pdv_finnegans) elegilo con negocio_pdv_pedidos, no lo tipees: así es el pedido exacto. Queda en el historial con el origen "mcp".',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'integer' }, properties: { type: 'object' } },
      required: ['id', 'properties'],
    },
    // Por la misma ruta que la pantalla (mcpPuente.ts), con todo lo que se replica: el estado del pedido sale a ClickUp
    // («Listo para producción», anulado), el total y el estado del pedido mueven el monto de su negocio, el N° de PDV
    // vincula el negocio con su pedido, «Monto a mano»…
    run: async (a, ctx, env, base, exec) => {
      const cur = await getRow(env.DB, Number(a.id));
      await assertVisible(env.DB, new Meta(env.DB), ctx.user, cur);
      await llamarApi(env, ctx, exec, 'PATCH', `/records/${cur.object_type}/${cur.id}`, { body: { props: a.properties ?? {} } });
      return slim(base, rowToRecord(await getRow(env.DB, cur.id)));
    },
  },
  {
    name: 'upsert_bundle',
    description: 'Alta inteligente: busca antes de crear (contacto por email o teléfono, empresa por dominio o nombre), completa solo lo vacío y asocia todo. Puede crear un negocio (con dedupe_open=true reutiliza un negocio abierto del contacto en ese pipeline), una nota y una tarea asociadas.',
    inputSchema: {
      type: 'object',
      properties: {
        contact: { type: 'object' }, company: { type: 'object' }, deal: { type: 'object' },
        note: { type: 'string' },
        task: { type: 'object', description: '{subject, body, due_at, owner_id, priority}' },
        owner_id: { type: 'integer', description: 'Propietario por defecto para lo que se cree.' },
      },
    },
    run: async (a, ctx, env) => applyBundle(env.DB, ctx, a as Bundle),
  },
  {
    name: 'associate_records',
    description: 'Asocia dos registros (contacto↔empresa, negocio↔contacto, negocio↔empresa, pedido↔contacto, empresa↔empresa). primary=true marca la empresa principal.',
    inputSchema: {
      type: 'object',
      properties: { from_id: { type: 'integer' }, to_id: { type: 'integer' }, label: { type: 'string' }, primary: { type: 'boolean' }, remove: { type: 'boolean', description: 'true para desasociar.' } },
      required: ['from_id', 'to_id'],
    },
    // Por la misma ruta que la pantalla (mcpPuente.ts): un pedido va en un solo negocio, el monto del negocio pasa a ser el
    // de sus pedidos y la empresa y la razón social del negocio quedan en sus pedidos.
    run: async (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, a.remove ? 'DELETE' : 'POST', '/associations',
      { body: { from_id: Number(a.from_id), to_id: Number(a.to_id), ...(a.remove ? {} : { label: a.label, primary: a.primary }) } }),
  },
  {
    name: 'log_activity',
    description: 'Registra una actividad en uno o más registros: note (nota), call (llamada, con outcome), email, meeting (reunión), whatsapp. Si se registra en un contacto, también queda en su empresa principal.',
    inputSchema: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ACTIVITY_TYPES.filter((t) => t !== 'task') },
        record_ids: IDS,
        subject: { type: 'string' }, body: { type: 'string' },
        occurred_at: { type: 'string', description: 'ISO 8601; default ahora. Una reunión futura cuenta como próxima actividad.' },
        direction: { type: 'string', enum: ['in', 'out'] },
        outcome: { type: 'string' },
        owner_id: { type: 'integer' },
        meta: { type: 'object', description: 'Datos extra (from, to, duration_min, location, end_at…).' },
      },
      required: ['type', 'record_ids'],
    },
    run: async (a, ctx, env) => {
      const act = await createActivity(env.DB, ctx, { ...a, type: a.type, links: (a.record_ids ?? []).map(Number) } as never);
      return { id: act.id, type: act.type, links: act.links };
    },
  },
  {
    name: 'create_task',
    description: 'Crea una tarea (ej. "Prospectar <empresa>", "Llamar para seguimiento") asociada a registros (pedidos, negocios, empresas, contactos). due_at en ISO 8601. owner_id = responsable principal (ver list_users); colaboradores = otros usuarios que la trabajan.',
    inputSchema: {
      type: 'object',
      properties: {
        subject: { type: 'string' }, body: { type: 'string' }, due_at: { type: 'string' }, owner_id: { type: 'integer' },
        record_ids: IDS, priority: { type: 'string', enum: ['none', 'low', 'medium', 'high'] },
        task_type: { type: 'string', enum: ['todo', 'call', 'email', 'whatsapp', 'meeting'] },
        status: { type: 'string', enum: ['NOT_STARTED', 'IN_PROGRESS', 'WAITING', 'STANDBY', 'COMPLETED'] },
        colaboradores: { type: 'array', items: { type: 'integer' }, description: 'ids de usuarios que colaboran, además del responsable' },
        sumar_contacto: { type: 'boolean', description: 'Si la tarea va a un pedido, negocio o empresa sin contacto, suma su contacto principal (como la pantalla). Por defecto sí; false para no sumarlo.' },
      },
      required: ['subject'],
    },
    run: async (a, ctx, env) => {
      let t = await createActivity(env.DB, ctx, { ...a, type: 'task', links: (a.record_ids ?? []).map(Number) } as never);
      if (a.sumar_contacto !== false && (await sumarContactoPrincipal(env.DB, ctx.user, t.id))) t = await getActivity(env.DB, t.id);
      return { id: t.id, subject: t.subject, due_at: t.due_at, owner_id: t.owner_id, colaboradores: a.colaboradores ?? [], links: t.links };
    },
  },
  {
    name: 'list_tasks',
    description: 'Lista tareas. owner: id de usuario, "me" o "all". participa: true suma las tareas donde el usuario es colaborador. status: open (default), done, all. due: overdue, today, week, upcoming, none (sin vencimiento), all. Para paginar: limit (hasta 500) y offset; total dice cuántas hay.',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: {
        owner: { type: ['integer', 'string'] }, status: { type: 'string', enum: ['open', 'done', 'all'] },
        due: { type: 'string', enum: ['overdue', 'today', 'week', 'upcoming', 'none', 'all'] }, query: { type: 'string' },
        record_id: { type: 'integer' }, limit: { type: 'integer' }, offset: { type: 'integer' },
        participa: { type: 'boolean', description: 'con owner = un usuario o "me": también las tareas donde colabora' },
        orden: { type: 'string', enum: ['tarea', 'asociada', 'vence', 'estado', 'prioridad', 'equipo', 'creada'], description: 'columna por la que ordenar, como en la tabla de Tareas (sin orden: por vencimiento)' },
        dir: { type: 'string', enum: ['asc', 'desc'] },
      },
    },
    run: async (a, ctx, env) => {
      const owner = a.owner === 'all' ? 'all' : a.owner === 'me' || a.owner == null ? ctx.user.id : Number(a.owner);
      const res = await listTasks(env.DB, ctx, { owner, participa: a.participa === true, status: a.status, due: a.due, q: a.query, record: a.record_id,
        limit: a.limit ?? 50, offset: Math.max(0, Number(a.offset) || 0), orden: a.orden, dir: a.dir === 'desc' ? 'desc' : 'asc' });
      return { total: res.total, results: res.results.map((t) => ({ id: t.id, subject: t.subject, due_at: t.due_at, status: t.status, owner_id: t.owner_id,
        colaboradores: t.colaboradores, comentarios: t.comentarios, priority: t.priority, body: t.body.slice(0, 600), links: t.links })) };
    },
  },
  {
    name: 'get_task',
    description: 'Una tarea con su responsable, colaboradores, registros relacionados, checklist y su conversación (comentarios del equipo, con @[Nombre](id) para las menciones). Si pide reseña o fotos al cliente, tarea_contactar_cliente da los links de Darwin, WhatsApp y mail con el mensaje sugerido.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
    run: async (a, ctx, env) => {
      const id = Number(a.id);
      const t = await getActivity(env.DB, id);
      if (t.type !== 'task') throw new HttpError(404, `No existe la tarea ${id}.`);
      await assertActividadVisible(env.DB, ctx.user, id);
      const extra = (await resumenTareas(env.DB, ctx.user.id, [id])).get(id)!;
      const conv = await comentarios(env.DB, id);
      return { id: t.id, subject: t.subject, body: t.body, status: t.status, due_at: t.due_at, priority: t.priority, owner_id: t.owner_id, colaboradores: extra.colaboradores,
        checklist: t.meta?.checklist ?? [], links: t.links,
        comentarios: conv.comentarios.filter((c) => !c.borrado_at).map((c) => ({ id: c.id, user_id: c.user_id, body: c.body, created_at: c.created_at })) };
    },
  },
  {
    name: 'comment_task',
    description: 'Escribe un comentario en la conversación de una tarea. Para mencionar a alguien: @[Nombre](id del usuario) (ver list_users); le llega el aviso.',
    inputSchema: { type: 'object', properties: { id: { type: 'integer', description: 'id de la tarea' }, body: { type: 'string' } }, required: ['id', 'body'] },
    run: async (a, ctx, env) => {
      const c = await comentar(env.DB, ctx, Number(a.id), { body: a.body });
      return { id: c.id, activity_id: c.activity_id, created_at: c.created_at };
    },
  },
  {
    name: 'update_activity',
    description: 'Cambia una actividad o tarea: completar (status COMPLETED), reprogramar (due_at), editar texto, reasignar (owner_id) o borrar (archived true). status STANDBY = «Stand by» (el cliente no contestó): vence de nuevo en 7 días a las 9 (o en el due_at que mandes) y ese día vuelve sola a NOT_STARTED para reintentar. WAITING = «En espera» (algo nuestro o de un tercero).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer' }, status: { type: 'string', enum: ['NOT_STARTED', 'IN_PROGRESS', 'WAITING', 'STANDBY', 'COMPLETED'] }, due_at: { type: 'string' },
        subject: { type: 'string' }, body: { type: 'string' }, owner_id: { type: 'integer' }, archived: { type: 'boolean' }, record_ids: IDS,
        colaboradores: { type: 'array', items: { type: 'integer' }, description: 'tareas: la lista completa de colaboradores (reemplaza la anterior)' },
      },
      required: ['id'],
    },
    run: async (a, ctx, env) => {
      const { id, record_ids, ...rest } = a;
      const act = await updateActivity(env.DB, ctx, Number(id), { ...rest, links: record_ids?.map(Number) });
      return { id: act.id, status: act.status, due_at: act.due_at, archived: act.archived };
    },
  },
  {
    name: 'merge_records',
    description: 'Combina dos registros duplicados del mismo tipo: el secundario se archiva y sus asociaciones, actividades, datos vacíos y todo lo que cuelga de él (producción, entregas, muestras, no conformidades, encargos…) pasan al principal. Dos pedidos con una facturación en curso cada uno no se combinan.',
    inputSchema: { type: 'object', properties: { primary_id: { type: 'integer' }, secondary_id: { type: 'integer' } }, required: ['primary_id', 'secondary_id'] },
    // Por la misma ruta que la pantalla (mcpPuente.ts). Qué pasa al que queda: combinar.ts.
    run: async (a, ctx, env, base, exec) => {
      const p = await getRow(env.DB, Number(a.primary_id));
      const rec = await llamarApi(env, ctx, exec, 'POST', `/records/${p.object_type}/${p.id}/merge`, { body: { other_id: Number(a.secondary_id) } });
      return slim(base, rec as ReturnType<typeof rowToRecord>);
    },
  },
  {
    name: 'report',
    description: 'Cuentas y sumas agrupadas (para preguntas tipo "cuántos negocios ganó cada vendedora este mes" o "monto abierto por etapa"). group_by: cualquier propiedad, o month:<propiedad de fecha> (ej. month:createdate, month:closedate).',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: { object_type: OBJ, group_by: { type: 'array', items: { type: 'string' } }, filters: FILTER_SCHEMA, sum: { type: 'string', description: 'Propiedad numérica a sumar (default amount en negocios).' } },
      required: ['object_type'],
    },
    run: async (a, ctx, env) => report(env.DB, ctx, assertType(a.object_type), a.group_by ?? [], a.filters ?? [], a.sum),
  },
  {
    name: 'list_properties',
    description: 'Propiedades de un tipo de objeto: nombre interno, etiqueta, tipo, opciones válidas (para enums) y, si tiene, `description`: cuándo va cada una. La etapa del pedido (hs_pipeline_stage) trae además `etapas_por_unidad`: Corporate no usa «$ Pendiente de Anticipo» y su paso del boceto se llama «Pendiente de boceto u OC» (mismo id que «Pendiente Boceto Digital»).',
    readOnly: true,
    inputSchema: { type: 'object', properties: { object_type: OBJ, query: { type: 'string', description: 'Filtra por nombre o etiqueta.' } }, required: ['object_type'] },
    run: async (a, _ctx, env) => {
      const props = await new Meta(env.DB).properties(assertType(a.object_type));
      const q = (a.query ?? '').toLowerCase();
      return props.filter((p) => !q || p.name.includes(q) || p.label.toLowerCase().includes(q)).map((p) => ({
        name: p.name, label: p.label, type: p.type, group: p.group_name, read_only: !!p.read_only, description: p.description || undefined, options: p.options.length ? p.options : undefined,
        ...(p.object_type === 'order' && p.name === 'hs_pipeline_stage' ? { etapas_por_unidad: etapasPorUnidad(p.options) } : {}),
      }));
    },
  },
  {
    name: 'list_pipelines',
    description: 'Pipelines de negocios con sus etapas (id, nombre, probabilidad, si es cerrada/ganada, propiedades obligatorias para entrar y `ask_props`, las que se piden sin obligar: como el N° de PDV en «Pasos operativos» y, en Corporate, «Cierre Ganado») y sus reglas (no saltear etapas, no volver atrás, empresa obligatoria, etapas de alta). Leelo antes de crear o mover negocios.',
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    run: async (_a, ctx, env) => (await new Meta(env.DB).pipelines()).filter((p) => canSee(ctx.user, p)).map((p) => ({
      id: p.id, label: p.label, team_id: p.team_id, rules: p.config.rules ?? {},
      stages: p.stages.map((s) => ({ id: s.id, label: s.label, probability: s.probability, closed: !!s.is_closed, won: !!s.is_won, required_props: s.config.required_props ?? [], ask_props: s.config.ask_props ?? [], auto_task: s.config.task?.subject ? { titulo: s.config.task.subject, dias_habiles: s.config.task.due_days ?? 1, tipo: s.config.task.task_type ?? 'todo' } : null })),
    })),
  },
  {
    name: 'tareas_viejas_hubspot',
    description: 'Administradores: las tareas abiertas que vinieron de HubSpot y vencieron hace más de `dias` (default 30, mínimo 7), con filtro opcional por persona (owner_id) '
      + 'y por texto del título. Sin archivar=true solo cuenta: total, por título y por persona. Con archivar=true las archiva de a `limite` (default 300, máx. 500): '
      + 'salen de las listas y de la próxima actividad, no se borran. Devuelve cuántas quedan y el lote para deshacer con tareas_viejas_deshacer.',
    ver: (u) => u.role === 'admin',
    inputSchema: { type: 'object', properties: { dias: { type: 'integer' }, owner_id: { type: 'integer' }, texto: { type: 'string' }, archivar: { type: 'boolean' }, limite: { type: 'integer' } } },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/tareas-viejas', { body: a }),
  },
  {
    name: 'tareas_viejas_deshacer',
    description: 'Administradores: vuelve a dejar abiertas las tareas de HubSpot de un lote que archivó tareas_viejas_hubspot.',
    ver: (u) => u.role === 'admin',
    inputSchema: { type: 'object', properties: { lote: { type: 'string' } }, required: ['lote'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/tareas-viejas/deshacer', { body: { lote: a.lote } }),
  },
  {
    name: 'pipeline_tarea_etapa',
    description: 'Administradores: la tarea automática de una etapa de un pipeline, para el propietario del negocio cuando entra a esa etapa (como la columna «Tarea al entrar» '
      + 'de Configuración → Pipelines). titulo puede llevar {negocio}; dias: días hábiles para vencer (0 = hoy, default 1); tipo: todo, call, email, whatsapp o meeting. '
      + 'Sin titulo (o titulo null) se saca. La tarea que sigue abierta se cierra sola cuando el negocio pasa a otra etapa. Ids en list_pipelines.',
    ver: (u) => u.role === 'admin',
    inputSchema: { type: 'object', properties: { pipeline_id: { type: 'string' }, stage_id: { type: 'string' }, titulo: { type: ['string', 'null'] },
      dias: { type: 'integer' }, tipo: { type: 'string', enum: ['todo', 'call', 'email', 'whatsapp', 'meeting'] } }, required: ['pipeline_id', 'stage_id'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'PUT', `/pipelines/${encodeURIComponent(String(a.pipeline_id))}/etapas/${encodeURIComponent(String(a.stage_id))}/tarea`,
      { body: { titulo: a.titulo ?? null, dias: a.dias, tipo: a.tipo } }),
  },
  {
    name: 'list_users',
    description: 'Usuarios del CRM (propietarios posibles): id, nombre, apodo (con el que lo saluda el Hub; null = su primer nombre), mail, rol, perfil principal y perfiles (admin, comercial, backoffice, produccion, logistica) y equipo. También dice quién es el usuario de este token y, si es back office, a quiénes atiende (a esas personas les puede asignar y cargar cosas a su nombre).',
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    run: async (_a, ctx, env) => {
      const { results } = await env.DB.prepare('SELECT u.id, u.name, u.apodo, u.email, u.role, u.profile, u.perfiles AS lista, u.active, u.aprueba_facturas, u.agente_facturacion, u.aprueba_propias_campanas, u.cambia_empresa, t.name AS team FROM users u LEFT JOIN teams t ON t.id = u.team_id WHERE u.deleted_at IS NULL ORDER BY u.active DESC, u.name').all<Record<string, unknown>>();
      // Las marcas de facturación (Configuración → Facturación), para poder ver desde Claude por qué alguien no pide o no
      // aprueba facturas (07/12/2026: una admin marcada como agente no veía «Facturar»).
      const users = results.map(({ lista, aprueba_facturas, agente_facturacion, aprueba_propias_campanas, cambia_empresa, ...u }) => ({ ...u, perfiles: perfilesDe({ profile: u.profile as Profile, perfiles: lista == null ? null : String(lista) }),
        ...(aprueba_facturas ? { aprueba_facturas: true } : {}), ...(agente_facturacion ? { agente_facturacion: true } : {}),
        ...(aprueba_propias_campanas ? { aprueba_propias_campanas: true } : {}), ...(cambia_empresa ? { cambia_empresa: true } : {}) }));
      return { me: { id: ctx.user.id, name: ctx.user.name, ...(atiende(ctx.user).length ? { atiende: atiende(ctx.user) } : {}) }, users };
    },
  },
  {
    name: 'usuario_cambia_empresa',
    description: 'Solo administradores: da o saca a un usuario (user_id, de list_users) el pase al Hub de la otra empresa del grupo en su menú. '
      + 'No le crea usuario en el otro Hub. Quiénes lo tienen sale en list_users (cambia_empresa).',
    inputSchema: { type: 'object', properties: { user_id: { type: 'integer' }, si: { type: 'boolean' } }, required: ['user_id', 'si'] },
    run: async (a, ctx, env, _base, exec) => {
      if (typeof a.si !== 'boolean') throw new HttpError(400, 'Falta si: true para darlo, false para sacarlo.');
      await llamarApi(env, ctx, exec, 'PATCH', `/users/${Number(a.user_id)}`, { body: { cambia_empresa: a.si } });
      return { ok: true, user_id: Number(a.user_id), cambia_empresa: a.si };
    },
  },
  {
    name: 'apodo_guardar',
    description: 'Guarda el apodo con el que el Hub saluda a una persona («Hola, Ce» en el Inicio, la celular, los mails de avisos y la charla semanal). '
      + 'Sin user_id (o con el propio) cambia el tuyo, como «Cómo te saludamos» del menú del usuario; el de otra persona solo un administrador, '
      + 'como la columna Apodo de Configuración → Usuarios. apodo vacío o null lo saca y vuelve a saludar con el primer nombre. Hasta 30 letras. '
      + 'En fichas, listas e historial cada uno sigue con su nombre.',
    inputSchema: { type: 'object', properties: {
      apodo: { type: ['string', 'null'], description: 'Por ejemplo «Mili». Vacío o null: sin apodo.' },
      user_id: { type: 'integer', description: 'De quién (ver list_users). Sin esto, el tuyo.' } }, required: ['apodo'] },
    run: async (a, ctx, env, _base, exec) => {
      const id = a.user_id == null ? ctx.user.id : Number(a.user_id);
      const r = id === ctx.user.id
        ? await llamarApi(env, ctx, exec, 'PUT', '/me/apodo', { body: { apodo: a.apodo ?? null } })
        : await llamarApi(env, ctx, exec, 'PATCH', `/users/${id}`, { body: { apodo: a.apodo ?? null } });
      const u = await env.DB.prepare('SELECT id, name, apodo FROM users WHERE id = ?').bind(id).first<{ id: number; name: string; apodo: string | null }>();
      return { ok: !!(r as { ok?: boolean }).ok, ...u, saludo: `Hola, ${saludoDe(u ?? {})}` };
    },
  },
  {
    name: 'usuario_mail_cambiar',
    description: 'Cambia el mail con el que una persona entra al Hub («Ingresar con Google»), como tocar el mail en Configuración → Usuarios. Solo administradores. '
      + 'Es el mismo usuario: conserva permisos, registros e historial. Con el mail anterior deja de entrar, así que confirmá el nuevo con el usuario antes. '
      + 'No sirve para el propio, y el de un superadmin o de quien factura solo lo cambia un superadmin. Un mail de afuera de Formas, solo con permiso «Solo mira».',
    inputSchema: { type: 'object', properties: {
      user_id: { type: 'integer', description: 'De quién (ver list_users).' },
      email: { type: 'string', description: 'El mail nuevo, completo.' } }, required: ['user_id', 'email'] },
    run: async (a, ctx, env, _base, exec) => {
      const id = Number(a.user_id);
      await llamarApi(env, ctx, exec, 'PATCH', `/users/${id}`, { body: { email: String(a.email ?? '') } });
      return { ok: true, ...(await env.DB.prepare('SELECT id, name, email FROM users WHERE id = ?').bind(id).first<{ id: number; name: string; email: string }>()) };
    },
  },
  {
    name: 'property_history',
    description: 'Historial de cambios de un registro (quién cambió qué, cuándo y desde dónde). Filtrable por propiedad.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { id: { type: 'integer' }, property: { type: 'string' } }, required: ['id'] },
    run: async (a, ctx, env) => {
      await assertHistorial(env.DB, ctx.user, await getRow(env.DB, Number(a.id)));
      const { results } = await env.DB.prepare(
        `SELECT c.prop, c.old_value, c.new_value, c.changed_at, c.source, COALESCE(c.actor, u.name) AS user FROM changes c LEFT JOIN users u ON u.id = c.user_id
         WHERE c.record_id = ? ${a.property ? 'AND c.prop = ?' : ''} ORDER BY c.changed_at DESC LIMIT 200`,
      ).bind(...(a.property ? [Number(a.id), a.property] : [Number(a.id)])).all();
      return results;
    },
  },
  {
    name: 'calendario_limpiar_grupales',
    description: 'Solo administradores. Archiva las reuniones del calendario que son grupales (más de 3 empresas de afuera: boards, eventos, webinars) y los contactos y empresas que creó el calendario y quedaron sin nada. Con aplicar=false (default) solo lista qué archivaría. Se puede restaurar.',
    inputSchema: { type: 'object', properties: { aplicar: { type: 'boolean' } } },
    run: async (a, ctx, env) => {
      if (ctx.user.role !== 'admin') throw new HttpError(403, 'Solo para administradores.');
      return limpiarGrupales(env, { ...ctx, source: 'calendar' }, a.aplicar === true);
    },
  },
  {
    name: 'resumen_reunion',
    description: 'Guarda el resumen breve de una reunión en su actividad «Reunión» del CRM (lo ve todo el equipo en la ficha del contacto, la empresa y el negocio). Usala después de resumir una reunión con un cliente (notas de Claude, de Gemini en Meet, una transcripción): 3 a 8 renglones con qué se habló, acuerdos y próximos pasos, en castellano. Se le pasa el id de la reunión o, si no lo sabés, el registro (contacto, empresa o negocio) y el día: busca la reunión de ese día; si no hay, la registra.',
    inputSchema: {
      type: 'object',
      properties: {
        resumen: { type: 'string', description: 'El resumen breve.' },
        id: { type: 'integer', description: 'La actividad de la reunión, si se sabe.' },
        record_id: { type: 'integer', description: 'Contacto, empresa o negocio de la reunión (si no se pasa id).' },
        fecha: { type: 'string', description: 'Día de la reunión (ISO 8601); default hoy.' },
        titulo: { type: 'string', description: 'Título, si hay que registrarla.' },
        fuente: { type: 'string', description: 'De dónde sale el resumen: Claude (default), Gemini, transcripción…' },
      },
      required: ['resumen'],
    },
    run: async (a, ctx, env) => {
      const db = env.DB;
      const resumen = String(a.resumen ?? '').trim();
      if (!resumen) throw new HttpError(400, 'Falta el resumen.');
      const fuente = String(a.fuente ?? 'Claude');
      let id = a.id ? Number(a.id) : null;
      if (!id) {
        if (!a.record_id) throw new HttpError(400, 'Pasá el id de la reunión o el registro (record_id) y el día.');
        await assertVisible(db, new Meta(db), ctx.user, await getRow(db, Number(a.record_id)));
        const dia = a.fecha ? new Date(String(a.fecha)) : new Date();
        if (Number.isNaN(dia.getTime())) throw new HttpError(400, '"fecha" no es una fecha válida.');
        // La reunión de ese día en el registro (o en sus contactos, si es una empresa o un negocio), la más cercana.
        const r = await db.prepare(`SELECT a.id FROM activities a JOIN activity_links l ON l.activity_id = a.id
            WHERE a.type = 'meeting' AND a.archived = 0 AND l.record_id = ?1 AND a.occurred_at BETWEEN ?2 AND ?3
            ORDER BY abs(julianday(a.occurred_at) - julianday(?4)) LIMIT 1`)
          .bind(Number(a.record_id), new Date(dia.getTime() - 86_400_000).toISOString(), new Date(dia.getTime() + 86_400_000).toISOString(), dia.toISOString()).first<{ id: number }>();
        id = r?.id ?? null;
        if (!id) {
          const act = await createActivity(db, ctx, { type: 'meeting', subject: String(a.titulo ?? 'Reunión'), occurred_at: dia.toISOString(), links: [Number(a.record_id)],
            meta: { resumen, resumen_de: fuente } });
          return { id: act.id, creada: true, links: act.links };
        }
      }
      await assertActividadVisible(db, ctx.user, id);
      const cur = await getActivity(db, id);
      if (cur.type !== 'meeting') throw new HttpError(400, `La actividad ${id} no es una reunión.`);
      const act = await updateActivity(db, ctx, id, { meta: { resumen, resumen_de: fuente } });
      return { id: act.id, creada: false, subject: act.subject, occurred_at: act.occurred_at };
    },
  },
  {
    name: 'preparar_reunion',
    description: 'Junta todo lo que hace falta para preparar una reunión o una llamada con un cliente: compras en Finnegans (estado del cliente, última compra, cuánto compra en US$ MEP, ritmo), saldo y vencido, contactos, negocios abiertos y ganados, pedidos y su estado de producción, tareas abiertas y la actividad reciente (mails, notas, llamadas, WhatsApp). Se le pasa el id de una empresa, un contacto o un negocio (usa su empresa principal). Con eso armá un resumen corto de la relación, los temas abiertos, los riesgos (deuda vencida, cliente en riesgo o perdido, pedidos atrasados), los próximos pasos y un borrador de mail de seguimiento en castellano rioplatense.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { id: { type: 'integer', description: 'Empresa, contacto o negocio.' } }, required: ['id'] },
    run: async (a, ctx, env, base) => {
      const db = env.DB;
      const meta = new Meta(db);
      const first = await getRow(db, Number(a.id));
      await assertVisible(db, meta, ctx.user, first);
      const companyId = first.object_type === 'company' ? null : await primaryCompanyId(db, first.id);
      const company = companyId ? await getRow(db, companyId) : null;
      const row = company && await puedeVer(db, ctx.user, company) ? company : first;
      const visible = await visiblePipelineIds(meta, ctx.user);
      const hidden = visible ? (await meta.pipelines()).map((p) => p.id).filter((id) => !visible.includes(id)) : [];
      const assoc = await associationsOf(db, row.id, hidden, ctx.user);
      const rec = rowToRecord(row);
      const p = rec.props as Record<string, unknown>;
      const orderStage = new Map(((await meta.property('order', 'hs_pipeline_stage'))?.options ?? []).map((o) => [o.value, o.label]));
      const stageLabel = async (id: unknown) => (id ? (await meta.stage(String(id)))?.label ?? String(id) : null);
      const deals = await Promise.all(assoc.deal.map(async (d) => {
        const st = d.props.dealstage ? await meta.stage(String(d.props.dealstage)) : null;
        return { id: d.id, name: d.name, url: link(base, 'deal', d.id), etapa: await stageLabel(d.props.dealstage), abierto: !st?.is_closed, ganado: !!st?.is_won,
          monto: d.props.amount ?? null, cierre: d.props.closedate ?? null, ultimo_contacto: d.props.notes_last_contacted ?? null };
      }));
      const tl = await timeline(db, row, { limit: 25, hiddenPipelines: hidden, user: ctx.user });
      const COMPRAS = ['estado_cliente', 'grupo', 'estado_propio', 'fecha_ultima_compra', 'fecha_primera_compra', 'cantidad_de_compras', 'compra_12m_usd', 'pedidos_12m', 'compra_historica_usd', 'mejor_ano_usd', 'por_recuperar_usd',
        'ticket_promedio_usd', 'cada_cuanto_compra', 'saldo_pendiente', 'saldo_vencido', 'vendedora_finnegans', 'unidad_finnegans'];
      return {
        cliente: { ...slim(base, rec, ['domain', 'owner_id', 'industry', 'city', 'cuit', 'razon_social', 'tipo_de_empresa_cotizacion', 'hs_ideal_customer_profile', 'notes_last_contacted']), tipo: row.object_type },
        // dias_desde_ultima_compra: lo mismo que muestra la columna «Última compra» de Empresas («hace 18 d · 3 dic»).
        compras: row.object_type === 'company' && p.estado_cliente ? { ...Object.fromEntries(COMPRAS.map((k) => [k, p[k] ?? null])), dias_desde_ultima_compra: diasDesdeFecha(p.fecha_ultima_compra), por_anio: await comprasPorAnio(db, row.id) }
          : 'Sin compras registradas en Finnegans para esta empresa (o la empresa todavía no cruza con un cliente de Finnegans).',
        contactos: assoc.contact.slice(0, 15).map((c) => ({ id: c.id, name: c.name, cargo: c.props.jobtitle ?? null, email: c.props.email ?? null, telefono: c.props.mobilephone ?? c.props.phone ?? null, url: link(base, 'contact', c.id) })),
        negocios_abiertos: deals.filter((d) => d.abierto),
        negocios_ganados: deals.filter((d) => d.ganado).slice(0, 5),
        pedidos: assoc.order.slice(0, 10).map((o) => ({ id: o.id, name: o.name, estado: o.props.hs_pipeline_stage == null ? null
          : nombreEtapaPedido(o.props.hs_pipeline_stage, orderStage.get(String(o.props.hs_pipeline_stage)) ?? String(o.props.hs_pipeline_stage), [o.props.unidad_de_negocio]),
          entrega_prometida: o.props.fecha_de_entrega ?? null, entregado_el: o.props.entregado_el ?? null, detalle_produccion: detalleLegible(o.props.detalle_produccion),
          evento: o.props.tipo_de_pedido === 'EVENTO', beneficio_al_personal: esBeneficio(o.props.tipo_de_pedido), factura: o.props.factura_numero ?? null, facturacion: facturacionPedido(o.props), url: link(base, 'order', o.id) })),
        tareas_abiertas: tl.activities.filter((x) => x.type === 'task' && x.status !== 'COMPLETED').map((x) => ({ id: x.id, subject: x.subject, vence: x.due_at, owner_id: x.owner_id })),
        actividad_reciente: tl.activities.filter((x) => x.type !== 'task').map((x) => ({ id: x.id, type: x.type, when: x.occurred_at, direction: x.direction, subject: x.subject, body: x.body.slice(0, 700) })),
        // Mails automáticos de marketing: no son un contacto de la comercial.
        ...(tl.campanas.length ? { campanas_recibidas: campanasParaClaude(tl.campanas) } : {}),
        hoy: new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10),
      };
    },
  },
  {
    name: 'buscar_consultas',
    description: `Lo que consultaron los clientes por WhatsApp (Darwin: Maru y las vendedoras), un renglón por producto, con datos fijos: quién consultó por botellas, quién pidió más de 100 unidades para fin de año, quién consultó y no compró. Filtros: tipo o categoría (de la lista), q (texto libre en producto, personalización, contacto o empresa), desde/hasta (AAAA-MM-DD), min_cantidad, ocasion, sin_venta (true: el contacto no tiene un negocio ganado después de la consulta), contact_id, company_id, owner_id. Categorías y tipos: ${Object.entries(CATALOGO).map(([c, t]) => `${c} (${t.join(', ')})`).join('; ')}. Ocasiones: ${OCASIONES.filter(Boolean).join(', ')}.`,
    readOnly: true,
    inputSchema: { type: 'object', properties: {
      tipo: { type: 'string' }, categoria: { type: 'string' }, q: { type: 'string' }, desde: { type: 'string' }, hasta: { type: 'string' },
      min_cantidad: { type: 'integer' }, ocasion: { type: 'string' }, sin_venta: { type: 'boolean' }, contact_id: { type: 'integer' }, company_id: { type: 'integer' },
      owner_id: { type: 'integer' }, limit: { type: 'integer' }, offset: { type: 'integer' },
      orden: { type: 'string', enum: ['dia', 'cliente', 'producto', 'cantidad', 'para', 'atendio'], description: 'columna por la que ordenar, como en la tabla (sin orden: la más nueva primero)' },
      dir: { type: 'string', enum: ['asc', 'desc'] },
    } },
    run: async (a, ctx, env, base) => {
      const r = await buscarConsultas(env.DB, ctx.user, a);
      return { ...r, catalogo: undefined, ocasiones: undefined, consultas: r.consultas.map((c) => ({ ...c, url: c.contact_id ? link(base, 'contact', Number(c.contact_id)) : null })) };
    },
  },
  {
    name: 'cargar_conversacion_darwin',
    description: 'Carga en el Hub los mensajes de UNA conversación de Darwin (WhatsApp), leídos con el conector de Darwin (darwin_conversation__events con types ["message"]). Solo administradores. Pasá cada mensaje tal cual viene de Darwin: created_at, source («human» es el cliente, «user» alguien del equipo, otro valor la IA Maru), source_name, message_text y message_external_id. Cada mensaje se guarda una vez; el día queda para el resumen nocturno (resumen en el contacto y consultas). Hasta 1000 mensajes por llamada.',
    inputSchema: { type: 'object', properties: {
      conversation_id: { type: 'string', description: 'El id completo de Darwin: <canal>-<teléfono>.' },
      titulo: { type: 'string', description: 'El título de la conversación en Darwin (nombre del cliente).' },
      atendio: { type: 'string', description: 'Nombre de la vendedora que tiene asignada la conversación, si hay; vacío si la atiende solo Maru.' },
      atendio_email: { type: 'string' },
      campos: { type: 'object', description: 'Los campos inteligentes de la última sesión (smart_fields), tal cual.' },
      mensajes: { type: 'array', items: { type: 'object', properties: {
        created_at: { type: 'string' }, source: { type: 'string' }, source_name: { type: 'string' }, message_text: { type: 'string' }, message_external_id: { type: 'string' },
      } } },
    }, required: ['conversation_id', 'mensajes'] },
    run: async (a, ctx, env) => cargarConversacion(env, ctx, a),
  },
  {
    name: 'pendientes_de_respuesta',
    description: 'Conversaciones de WhatsApp (Darwin) que Maru ya pasó a una vendedora donde el cliente escribió y nadie del equipo le contestó en las últimas `horas` (24 por defecto).',
    readOnly: true,
    inputSchema: { type: 'object', properties: { horas: { type: 'integer' } } },
    run: async (a, ctx, env) => pendientesDeRespuesta(env.DB, ctx.user, Number(a.horas) || 24),
  },
  {
    name: 'get_activity',
    description: 'Trae una actividad completa (cuerpo entero del mail o nota) por id. Los mails de campaña no son actividades: están en `campanas_recibidas` de get_record.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
    // Con los mismos permisos que la pantalla (GET /activities/:id): un mail de otra persona solo si ve lo de ella.
    run: async (a, ctx, env) => {
      await assertActividadVisible(env.DB, ctx.user, Number(a.id));
      return getActivity(env.DB, Number(a.id));
    },
  },
  {
    name: 'mail_completo',
    description: 'Un mail de la línea de tiempo como se ve en el Hub al tocar «Mostrar mail completo»: quién lo mandó y a quiénes (con nombre), '
      + 'el texto, si tiene formato (HTML) y la lista de adjuntos (nombre, tipo, tamaño y link para abrirlo en el Hub). Para los mails que vinieron de Gmail '
      + 'lo lee de Gmail en el momento; los viejos de HubSpot traen lo guardado. Mismos permisos que la pantalla: solo mails que el usuario puede ver. '
      + 'Con `con_html` devuelve también el HTML limpio (sin scripts, con la cita del mail anterior plegada).',
    readOnly: true,
    inputSchema: { type: 'object', properties: { id: { type: 'integer', description: 'id de la actividad de mail (get_activity, search o timeline)' }, con_html: { type: 'boolean' } }, required: ['id'] },
    run: async (a, ctx, env, base, exec) => {
      const m = await llamarApi(env, ctx, exec, 'GET', `/activities/${Number(a.id)}/mail`) as { html: string | null; adjuntos: Array<{ parte: string }> } & Record<string, unknown>;
      const { html, ...resto } = m;
      return {
        ...resto, tiene_formato: !!html, ...(a.con_html ? { html } : {}),
        adjuntos: m.adjuntos.map((x) => ({ ...x, url: `${base}/api/activities/${Number(a.id)}/adjuntos/${encodeURIComponent(x.parte)}` })),
      };
    },
  },
  {
    name: 'ideas_del_hub',
    description: 'El buzón de ideas del Hub (Chispín, abajo a la derecha): las mejoras que propone el equipo, en el orden del ranking (en marcha, después las pendientes de más votos a menos, '
      + 'después las hechas y las descartadas). Cada una con su texto, quién la propuso, votos y estado. `estado` filtra: pendiente, en_curso, hecha, descartada o abiertas (pendientes y en marcha).',
    readOnly: true,
    inputSchema: { type: 'object', properties: { estado: { type: 'string', enum: ['abiertas', 'pendiente', 'en_curso', 'hecha', 'descartada'] } } },
    run: async (a, ctx, env, base) => {
      const { ideas } = await listarIdeas(env.DB, ctx.user);
      const { results: users } = await env.DB.prepare('SELECT id, name FROM users').all<{ id: number; name: string }>();
      const nombre = (id: number | null) => users.find((u) => u.id === id)?.name ?? null;
      const filtro = String(a.estado ?? '');
      return ideas.filter((i) => !filtro || (filtro === 'abiertas' ? ['pendiente', 'en_curso'].includes(i.estado) : i.estado === filtro)).map((i) => ({
        id: i.id, texto: i.texto, propuso: nombre(i.user_id), estado: i.estado, votos: i.votos, votaron: i.votantes.map(nombre), respuesta: i.respuesta,
        creada: i.created_at, estado_at: i.estado_at, url: `${base}/?idea=${i.id}`,
      }));
    },
  },
  {
    name: 'marcar_idea',
    description: 'Solo administradores: pasa una idea del buzón a en_curso («en marcha»), hecha, descartada («no va») o de vuelta a pendiente, con una respuesta opcional para el equipo '
      + '(«Listo: está en Pedidos → Filtros»). Avisa en la campanita a quien la propuso y, si se hizo, a los que la votaron.',
    inputSchema: { type: 'object', properties: { id: { type: 'integer' }, estado: { type: 'string', enum: ['pendiente', 'en_curso', 'hecha', 'descartada'] }, respuesta: { type: 'string' } }, required: ['id', 'estado'] },
    run: async (a, ctx, env) => cambiarEstadoIdea(env.DB, ctx, Number(a.id), { estado: a.estado, respuesta: a.respuesta }),
  },
  // Documentos (documentosMcp.ts): biblioteca, enlaces y quién leyó qué.
  ...DOCUMENTOS_TOOLS,
  ...NC_TOOLS,
  ...MARKETING_TOOLS,
  // Secuencias (secuenciasMcp.ts): tandas de un mail desde la casilla de cada comercial.
  ...SECUENCIAS_TOOLS,
  // Herramientas que pasan por las rutas de la pantalla (mcpPuente.ts): mismos permisos de perfil y validaciones.
  ...NOTIFICACIONES_TOOLS,
  ...TAREAS_AUTO_TOOLS,
  ...BANDEJA_TOOLS,
  // Cotizaciones de formas.shop (cotizacionesMcp.ts): verlas, ponerlas en su negocio y la conexión con STP.
  ...COTIZACIONES_TOOLS,
  ...PRODUCCION_TOOLS,
  ...CRONOGRAMA_TOOLS,
  ...DEPOSITO_TOOLS,
  ...CONFIGURACION_TOOLS,
  ...FICHA_TOOLS,
  ...INTERMEDIARIOS_TOOLS,
  ...BOCETOS_TOOLS,
  ...CALENDARIO_TOOLS,
  ...RECORRIDOS_TOOLS,
  ...MUESTRAS_TOOLS,
  ...EOS_TOOLS,
  ...ANALITICAS_TOOLS,
  ...CONVERSACION_TOOLS,
  ...PEDIDOS_TOOLS,
  ...VISTAS_TOOLS,
  // El menú lateral a gusto de cada uno (menuMcp.ts): orden y secciones ocultas por grupo.
  ...MENU_TOOLS,
  // Escribirle al cliente desde las tareas de reseñas y fotos (tareaClienteMcp.ts): Darwin, WhatsApp y mail con el mensaje sugerido.
  ...TAREA_CLIENTE_TOOLS,
  // Salud del Hub (saludMcp.ts, errores.ts): los errores anotados y marcarlos resueltos. Solo administradores.
  ...SALUD_TOOLS,
  ...BETA_TOOLS,
  ...BENEFICIOS_TOOLS,
  // LinkedIn (inboundMcp.ts): el permiso de cada persona y cómo está la conexión con Inbound Tools.
  ...LINKEDIN_TOOLS,
  ...INVESTIGACION_TOOLS,
  ...MARCAS_TOOLS,
  // Quién tiene el Hub abierto ahora (presenciaMcp.ts).
  ...PRESENCIA_TOOLS,
  // Charla semanal con la IA (charlasMcp.ts): agenda, transcripción y aprobar o descartar lo que propone.
  ...CHARLAS_TOOLS,
  // Facturación desde el Hub (facturacion.ts, docs/FACTURACION.md): solo para el agente de facturación (o un administrador).
  // El agente nunca aprueba: la emisión se aprueba en la pantalla, con la sesión de una persona con «Aprueba facturas».
  {
    name: 'facturacion_pendientes',
    description: 'Agente de facturación: las solicitudes de facturar pedidos que esperan al agente. accion: revisar (nueva o con respuesta), emitir (aprobada en el Hub) '
      + 'o retomar_emision (una sesión anterior empezó a grabar y no terminó). También revisar_bloqueo (id null, bloqueo_id): un bloqueo abierto que deja '
      + 'facturas en espera; fijate si ya se resolvió (por ejemplo, si la factura que frenaba ya tiene CAE) y, si es así, marcalo con facturacion_bloqueos '
      + 'resolver. Las solicitudes en espera no aparecen: siguen solas. Seguí el skill facturar-en-finnegans, sección «Desde el Hub».',
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    run: async (_a, ctx, env) => pendientesAgente(env, ctx),
  },
  {
    name: 'facturacion_tomar',
    description: 'Agente de facturación: toma una solicitud y devuelve qué hacer (accion + instrucciones), el pedido, el historial (preguntas, respuestas, cambios pedidos), '
      + 'la propuesta y, si está aprobada, aprobada_huella. `sesion`: el link de esta sesión de Claude, para que se vea en el Hub.',
    inputSchema: { type: 'object', properties: { id: { type: 'integer' }, sesion: { type: 'string' } }, required: ['id'] },
    run: async (a, ctx, env) => tomar(env, ctx, Number(a.id), a),
  },
  {
    name: 'facturacion_mensaje',
    description: 'Agente de facturación: cuenta en el pedido lo que va revisando («El cliente es RI en ARCA; AGIP 1,5 %»). Frases cortas, en español.',
    inputSchema: { type: 'object', properties: { id: { type: 'integer' }, texto: { type: 'string' } }, required: ['id', 'texto'] },
    run: async (a, ctx, env) => mensajeAgente(env, ctx, Number(a.id), a),
  },
  {
    name: 'facturacion_preguntar',
    description: 'Agente de facturación: deja una pregunta de criterio en el pedido (avisa a quien la pidió y a quien aprueba) y la solicitud queda esperando. '
      + '`titulo`: la pregunta en una línea, hasta 80 caracteres («¿FCE o Factura A común?»): es lo que llega a la campanita. `texto`: el contexto, corto '
      + '(unas pocas oraciones). `opciones`: respuestas cortas para elegir con un toque («Fecha de este mes», «Fecha del mes anterior»). Después de preguntar, terminá la sesión.',
    inputSchema: { type: 'object', properties: { id: { type: 'integer' }, titulo: { type: 'string' }, texto: { type: 'string' }, opciones: { type: 'array', items: { type: 'string' } } }, required: ['id', 'texto'] },
    run: async (a, ctx, env) => preguntar(env, ctx, Number(a.id), a),
  },
  {
    name: 'facturacion_proponer',
    description: 'Agente de facturación: la tabla de validación y el body EXACTO que se va a mandar a Finnegans (POST facturaVenta). '
      + 'tabla: {empresa, pedido, cliente, cuit, categoria, comprobante (subtipo y letra), numero, fecha, condicion, vendedor, descripcion, oc, destino, '
      + 'items: [{producto, descripcion, cantidad, precio, subtotal}], neto, iva, percepcion, total, cae (si se pide o no), mail (a quién)}. '
      + 'avisos: lo que conviene saber; cada uno texto (frena: va a aprobación) o {nivel: "info", texto} (para saber, no cambia la factura ni frena la emisión '
      + 'directa). cambios_ficha: cambios a la ficha del cliente; texto (frena) o {tipo: "arca", texto} (alinear la ficha con ARCA: razón social, domicilio '
      + 'fiscal, categoría de IVA, o la condición de pago del pedido como la de siempre; no frena). Devuelve la huella (la calcula el Hub: SHA-256 del body '
      + 'sin número, identificación ni día; la fecha cuenta solo por mes). Si la solicitud ya estaba aprobada y lo aprobado no cambió, sigue aprobada '
      + '(sigue_aprobada: true) y emitís en esta misma corrida. '
      + 'Emisión directa (10/12/2026): si el caso es normal según el skill, mandá directa: true y `controles` (qué controlaste, una frase cada uno). '
      + 'Si el Hub contesta directa: true, quedó aprobada sola: seguí en esta misma corrida con facturacion_emitiendo. Si contesta directa: false (con `motivo`), '
      + 'espera la aprobación de una persona: terminá. Si encontraste algo que no está en trabas_conocidas (facturacion_tomar) ni en el skill, mandá '
      + 'traba_nueva {titulo, detalle} (y no directa): la revisa una persona y puede guardarla como conocida.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer' }, tabla: { type: 'object' }, body: { type: 'object' }, avisos: { type: 'array', items: {} },
        cambios_ficha: { type: 'array', items: {} }, directa: { type: 'boolean' }, controles: { type: 'array', items: { type: 'string' } },
        traba_nueva: { type: 'object', properties: { titulo: { type: 'string' }, detalle: { type: 'string' } } },
      },
      required: ['id', 'tabla', 'body'],
    },
    run: async (a, ctx, env) => proponer(env, ctx, Number(a.id), a),
  },
  {
    name: 'facturacion_esperar',
    description: 'Agente de facturación: deja la solicitud «En espera» de algo de afuera que la frena y no depende de vos ni de quien aprueba '
      + '(ej.: una factura anterior del mismo talonario sin CAE, que pide administración). No es un error: la aprobación se guarda y sigue sola '
      + 'cuando el bloqueo se marca resuelto. Mandá bloqueo_id si ya hay uno abierto (facturacion_pendientes los lista), o titulo (una línea, '
      + '«Falta el CAE de la A-00006-00010213»), clave (el comprobante que frena, para no duplicarlo), responsable («Administración») y detalle. '
      + 'Desde emitiendo, solo con grabado: false (no se grabó nada). Después, seguí con la próxima.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer' }, bloqueo_id: { type: 'integer' }, titulo: { type: 'string' }, clave: { type: 'string' }, responsable: { type: 'string' },
        detalle: { type: 'string' }, grabado: { type: 'boolean' },
      },
      required: ['id'],
    },
    run: async (a, ctx, env) => esperar(env, ctx, Number(a.id), a),
  },
  {
    name: 'facturacion_bloqueos',
    description: 'Bloqueos que dejan facturas «En espera» (algo de afuera, como una factura anterior sin CAE). accion: listar (todos: true incluye los '
      + 'resueltos; trae qué pedidos esperan cada uno) o resolver {bloqueo_id, como}: las solicitudes que lo esperaban siguen solas. Los ven y '
      + 'resuelven el agente, los administradores y quienes tienen «Aprueba facturas». El agente lo resuelve cuando comprueba que ya no frena '
      + '(por ejemplo, la factura que faltaba ya tiene CAE).',
    ver: (u) => u.role === 'admin' || !!u.agente_facturacion || !!u.aprueba_facturas,
    inputSchema: {
      type: 'object',
      properties: { accion: { type: 'string', enum: ['listar', 'resolver'] }, todos: { type: 'boolean' }, bloqueo_id: { type: 'integer' }, como: { type: 'string' } },
      required: ['accion'],
    },
    run: async (a, ctx, env, _base, exec) => {
      if (a.accion === 'resolver') {
        if (!a.bloqueo_id) throw new HttpError(400, 'Falta bloqueo_id.');
        return llamarApi(env, ctx, exec, 'POST', `/facturacion/bloqueos/${Number(a.bloqueo_id)}/resolver`, { body: { como: a.como } });
      }
      return llamarApi(env, ctx, exec, 'GET', '/facturacion/bloqueos', { query: { todos: a.todos ? 1 : undefined } });
    },
  },
  {
    name: 'facturacion_bandeja',
    description: 'Bandeja «Facturación» del Hub: las facturas en curso y con quién está la pelota. Cada una va en un grupo: me_toca (aprobar o '
      + 'contestar), aprobacion (esperando que apruebe otro), agente (en cola, revisando o emitiendo), en_espera (esperando algo de afuera), '
      + 'emitidas (todas las facturas ya emitidas, de cualquier fecha: las del agente y las hechas directo en Finnegans; origen dice cuál) y error '
      + '(últimos 7 días, salvo que el pedido ya se haya facturado). desde/hasta (AAAA-MM-DD, fecha de la factura) acotan las emitidas; sin fechas '
      + 'vienen todas, hasta las 1000 más nuevas (emitidas.total dice cuántas hay). grupo filtra uno. Quienes aprueban y los administradores ven '
      + 'todas; el resto, las que pidieron y las de sus pedidos. Para aprobar, de a una: facturar_pedido con accion aprobar (mirando antes la propuesta).',
    ver: (u) => u.role !== 'viewer' || !!u.aprueba_facturas,
    inputSchema: {
      type: 'object',
      properties: { grupo: { type: 'string', enum: ['me_toca', 'aprobacion', 'agente', 'en_espera', 'emitidas', 'error'] },
        desde: { type: 'string', description: 'AAAA-MM-DD' }, hasta: { type: 'string', description: 'AAAA-MM-DD' } },
    },
    run: async (a, ctx, env, _base, exec) => {
      const q = new URLSearchParams();
      for (const k of ['desde', 'hasta'] as const) if (typeof a[k] === 'string' && a[k]) q.set(k, String(a[k]));
      const r = await llamarApi(env, ctx, exec, 'GET', `/facturacion/bandeja${q.size ? `?${q}` : ''}`) as { cuantos: unknown; items: Array<{ grupo: string }> };
      return a.grupo ? { ...r, items: r.items.filter((i) => i.grupo === a.grupo) } : r;
    },
  },
  {
    name: 'facturacion_trabas',
    description: 'Trabas conocidas del agente de facturación: lo que ya se encontró alguna vez al facturar y cómo se resuelve. Con una traba de la lista, '
      + 'el caso sigue siendo normal y se emite sin aprobación; con una nueva, el agente frena y pide aprobación. accion: listar (el agente, los '
      + 'administradores y quienes aprueban facturas; todas: true incluye las desactivadas), crear {titulo, como_resolver} o editar {traba_id, titulo, '
      + 'como_resolver, activa} (solo quienes tienen «Aprueba facturas»).',
    ver: (u) => u.role === 'admin' || !!u.agente_facturacion || !!u.aprueba_facturas,
    inputSchema: {
      type: 'object',
      properties: {
        accion: { type: 'string', enum: ['listar', 'crear', 'editar'] }, todas: { type: 'boolean' }, traba_id: { type: 'integer' },
        titulo: { type: 'string' }, como_resolver: { type: 'string' }, activa: { type: 'boolean' },
      },
      required: ['accion'],
    },
    run: async (a, ctx, env, _base, exec) => {
      const cuerpo = { titulo: a.titulo, como_resolver: a.como_resolver, activa: a.activa };
      if (a.accion === 'crear') return llamarApi(env, ctx, exec, 'POST', '/facturacion/trabas', { body: cuerpo });
      if (a.accion === 'editar') {
        if (!a.traba_id) throw new HttpError(400, 'Falta traba_id.');
        return llamarApi(env, ctx, exec, 'PATCH', `/facturacion/trabas/${Number(a.traba_id)}`, { body: cuerpo });
      }
      return llamarApi(env, ctx, exec, 'GET', '/facturacion/trabas', { query: { todas: a.todas ? 1 : undefined } });
    },
  },
  {
    name: 'facturacion_emitiendo',
    description: 'Agente de facturación: llamalo justo ANTES del POST a Finnegans, con el `body` EXACTO que vas a mandar y su IdentificacionExterna (factura_ie). '
      + 'El Hub lo compara con lo aprobado sin mirar NumeroComprobante, IdentificacionExterna ni el día de la fecha (sí el mes): el número lo tomás al emitir '
      + '(última con CAE + 1) y la fecha puede ser la de hoy aunque la propuesta fuera de otro día del mismo mes, sin volver a aprobar. La fecha no puede ser '
      + 'posterior a hoy. Si cambió cualquier otra cosa, devuelve error: no grabes. (`huella` en vez de `body` sigue andando, solo en el mes de la aprobación.)',
    inputSchema: { type: 'object', properties: { id: { type: 'integer' }, body: { type: 'object' }, huella: { type: 'string' }, factura_ie: { type: 'string' } }, required: ['id', 'factura_ie'] },
    run: async (a, ctx, env) => emitiendo(env, ctx, Number(a.id), a),
  },
  {
    name: 'facturacion_resultado',
    description: 'Agente de facturación: cierra la solicitud. estado emitida (con numero «A-00006-00010120», documento «FCVTAELECT - 2720», cae, cae_vto, total, fecha, '
      + 'razon_social, empresa EMPRE01 o 7, detalle) o error (`resumen`: una línea de hasta 80 caracteres con qué pasó y qué hacer, «Falta el CAE de la 10213: '
      + 'pedíselo a administración»; es lo que llega a la campanita; `detalle`: qué pasó y si quedó algo grabado en Finnegans). Si no se grabó nada (antes de '
      + 'facturacion_emitiendo, o después con grabado: false), la solicitud no se cierra: queda con «Reintentar» y la aprobación guardada. Si lo que frena es '
      + 'algo de afuera que va a frenar a otras también, usá facturacion_esperar en vez de error. La factura queda enganchada al pedido.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer' }, estado: { type: 'string', enum: ['emitida', 'error'] }, numero: { type: 'string' }, documento: { type: 'string' }, cae: { type: 'string' },
        cae_vto: { type: 'string' }, total: { type: 'number' }, fecha: { type: 'string' }, razon_social: { type: 'string' }, empresa: { type: 'string' }, detalle: { type: 'string' },
        resumen: { type: 'string' }, grabado: { type: 'boolean' },
      },
      required: ['id', 'estado'],
    },
    run: async (a, ctx, env) => resultado(env, ctx, Number(a.id), a),
  },
  {
    name: 'facturacion_mail',
    description: 'Agente de facturación: después de facturacion_resultado (emitida), informá si salió el mail de la factura. enviado true con `texto` '
      + '«a Jorgelina Carrasco y Lara Orcellet, con el PDF y el texto para el cliente»; o enviado false con el motivo (no hubo tilde de mail, falló Finnegans…). '
      + 'Queda en el pedido y, si no salió, avisa a quien la pidió y a quien aprueba. `imprimible`: el formato que tildaste en «Impresion» de Finnegans. '
      + 'En FP DEMO es obligatorio y siempre «FP DEMO Proforma» (el Hub rechaza otro); en Formas Publicitarias SA, el del skill (nunca «FP DEMO Proforma»).',
    inputSchema: { type: 'object', properties: { id: { type: 'integer' }, enviado: { type: 'boolean' }, texto: { type: 'string' },
      imprimible: { type: 'string', description: 'Formato de impresión con el que salió el PDF del mail. FP DEMO: «FP DEMO Proforma».' } }, required: ['id', 'enviado', 'texto'] },
    run: async (a, ctx, env) => mailAgente(env, ctx, Number(a.id), a),
  },
];

export async function report(db: D1Database, ctx: Ctx, type: ObjectType, groupBy: string[], filters: Filter[], sumProp?: string) {
  // Solo Logística: sin la pantalla Pedidos, tampoco los totales de la lista (alcance.ts, soloLogistica).
  if (type === 'order' && soloLogistica(ctx.user)) throw new HttpError(403, 'La pantalla Pedidos no está en el perfil Logística.');
  const meta = new Meta(db);
  const cols: string[] = [];
  for (const g of groupBy.slice(0, 3)) {
    if (g.startsWith('month:')) cols.push(`substr(${(await sqlFor(meta, type, g.slice(6))).expr}, 1, 7)`);
    else cols.push((await sqlFor(meta, type, g)).expr);
  }
  const sumExpr = sumProp ? (await sqlFor(meta, type, sumProp)).expr : type === 'deal' || type === 'order' ? 'r.amount' : null;
  // Beneficios al personal no es venta (docs/BENEFICIOS.md): afuera, salvo que se pregunte por el tipo de pedido.
  const sinBeneficios = type === 'order' && !groupBy.includes('tipo_de_pedido') && !filters.some((f) => f.prop === 'tipo_de_pedido');
  if (sinBeneficios && filters.length) filters = [...filters, { prop: 'tipo_de_pedido', op: 'neq', value: BENEFICIO }];
  const ids = await searchRecords(db, ctx, type, { filters: sinBeneficios && !filters.length ? [{ prop: 'tipo_de_pedido', op: 'neq', value: BENEFICIO }] : filters, limit: 1 });
  const where: string[] = ['r.object_type = ?', 'r.archived = 0', visibleSql('r', ctx.user), ...(sinBeneficios ? [sinBeneficiosSql()] : [])];
  const binds: unknown[] = [type];
  // Reutiliza el armado de filtros de la búsqueda: subconsulta por ids que cumplen.
  if (filters.length) {
    const all: number[] = [];
    for (let off = 0; off < ids.total; off += 500) all.push(...(await searchRecords(db, ctx, type, { filters, limit: 500, offset: off, sort: 'hs_object_id' })).results.map((r) => r.id));
    if (!all.length) return { total: 0, groups: [] };
    where.push(`r.id IN (SELECT value FROM json_each(?))`);
    binds.push(JSON.stringify(all));
  }
  const select = [...cols.map((c, i) => `${c} AS g${i}`), 'COUNT(*) AS count', ...(sumExpr ? [`COALESCE(SUM(${sumExpr}), 0) AS sum`] : [])];
  const sql = `SELECT ${select.join(', ')} FROM records r WHERE ${where.join(' AND ')} ${cols.length ? `GROUP BY ${cols.map((_, i) => `g${i}`).join(', ')} ORDER BY count DESC` : ''} LIMIT 500`;
  const { results } = await db.prepare(sql).bind(...binds).all<Record<string, unknown>>();
  return {
    total: ids.total,
    group_by: groupBy,
    ...(sinBeneficios ? { sin: 'No cuenta los pedidos de Beneficios al personal: para verlos, agrupá o filtrá por tipo_de_pedido.' } : {}),
    groups: results.map((r) => ({ keys: cols.map((_, i) => r[`g${i}`]), count: r.count, ...(sumExpr ? { sum: r.sum } : {}) })),
  };
}

// Perfil Ventas (alcance.ts): con Claude, igual que en la pantalla, solo los registros que ve la vendedora. Las búsquedas,
// las tareas y los reportes ya vienen recortados; acá se revisan los ids que recibe cada herramienta.
const REGISTROS_DE: Record<string, (a: Record<string, any>) => unknown[]> = {
  update_record: (a) => [a.id], preparar_reunion: (a) => [a.id], property_history: (a) => [a.id],
  associate_records: (a) => [a.from_id, a.to_id], merge_records: (a) => [a.primary_id, a.secondary_id],
  create_record: (a) => a.associate_with ?? [], log_activity: (a) => a.record_ids ?? [], create_task: (a) => a.record_ids ?? [],
  update_activity: (a) => a.record_ids ?? [], list_tasks: (a) => (a.record_id != null ? [a.record_id] : []),
  quien_vio: (a) => [a.contact_id, a.company_id].filter((x) => x != null), crear_enlace_documento: (a) => (a.contact_id != null ? [a.contact_id] : []),
};
async function alcanceVentas(tool: string, a: Record<string, any>, ctx: Ctx, env: Env) {
  // El alta inteligente busca y completa registros existentes por mail, teléfono o dominio, sean de quien sean.
  if (tool === 'upsert_bundle') throw new HttpError(403, 'El alta inteligente (upsert_bundle) no está en tu perfil: buscá con search_records y creá con create_record.');
  if (esOperaciones(ctx.user) && tool === 'create_record' && a.object_type === 'deal') throw new HttpError(403, `Los negocios no están en el perfil ${nombrePerfil(ctx.user)}.`);
  // Marketing (alcance.ts): cambia lo suyo y lo sin propietario. Al crear un lead o una tarea lo puede asociar con lo de una
  // comercial, como en la pantalla (la ruta de alta revisa los negocios); los pedidos, no.
  if (esMarketing(ctx.user) && tool !== 'create_record') {
    for (const id of [...(EDITA[tool]?.(a) ?? []), ...(tool === 'associate_records' ? [a.to_id] : [])]) {
      if (id == null) continue;
      const r = await getRow(env.DB, Number(id));
      if (tool !== 'log_activity' && tool !== 'create_task' && tool !== 'update_activity') await marketingPuedeCambiar(env.DB, ctx.user, r, tool === 'update_record' ? a.properties : undefined);
    }
  }
  const meta = new Meta(env.DB);
  for (const id of REGISTROS_DE[tool]?.(a) ?? []) await assertVisible(env.DB, meta, ctx.user, await getRow(env.DB, Number(id)));
  // get_record revisa solo: una empresa ajena la da en resumen.
  if (['get_activity', 'update_activity', 'get_task', 'comment_task'].includes(tool)) await assertActividadVisible(env.DB, ctx.user, Number(a.id));
}

// Desde Claude, cada uno edita solo lo suyo (pedido de Rodrigo del 12/11/2026): los registros de los que es propietario o
// que no tienen propietario (para poder tomarlos), y sus tareas y actividades. Ver sigue como en la pantalla (incluido el
// perfil Ventas). Los administradores, todo. Combinar registros y el alta inteligente (que completa registros que ya
// existen, sean de quien sean) quedan para los administradores.
const EDITA: Record<string, (a: Record<string, any>) => unknown[]> = {
  update_record: (a) => [a.id], associate_records: (a) => [a.from_id], log_activity: (a) => a.record_ids ?? [],
  create_task: (a) => a.record_ids ?? [], update_activity: (a) => a.record_ids ?? [], create_record: (a) => a.associate_with ?? [],
};
async function soloLoSuyo(tool: string, a: Record<string, any>, ctx: Ctx, env: Env) {
  const me = ctx.user.id;
  if (tool === 'merge_records' || tool === 'upsert_bundle') {
    throw new HttpError(403, `Desde Claude, ${tool === 'merge_records' ? 'combinar registros' : 'el alta inteligente (upsert_bundle)'} es solo para administradores. Buscá con search_records y creá con create_record.`);
  }
  // Asignar a otra persona, no: desde Claude cada uno se asigna a sí mismo (o lo deja sin propietario).
  const owner = tool === 'create_record' || tool === 'update_record' ? a.properties?.owner_id : a.owner_id;
  // Marketing reparte leads y tareas entre las comerciales (23/12/2026).
  const marketing = esMarketing(ctx.user);
  if (marketing && owner != null && owner !== '' && owner !== 'me' && !(await marketingPuedeAsignar(env.DB, ctx.user, owner))) throw new HttpError(403, MARKETING_ASIGNA);
  if (!marketing && owner != null && owner !== '' && owner !== 'me' && Number(owner) !== me && !(await esDeSuEquipo(env.DB, ctx.user, owner))) {
    throw new HttpError(403, 'Desde Claude podés asignarte cosas a vos (y, si sos back office, a las personas que atendés). Para asignarle algo a otra persona, hacelo en el CRM.');
  }
  if (Array.isArray(a.colaboradores) && a.colaboradores.some((u: unknown) => Number(u) !== me)) {
    throw new HttpError(403, 'Desde Claude solo podés sumarte vos como colaborador. Para sumar a otras personas, hacelo en el CRM.');
  }
  // Marketing: el lead o la tarea nueva puede ir sobre el contacto o la empresa de una comercial, sin cambiarlos.
  if (marketing && (tool === 'create_record' || tool === 'create_task')) return;
  for (const id of EDITA[tool]?.(a) ?? []) {
    const row = await getRow(env.DB, Number(id));
    // Asociar algo tuyo con una empresa o un contacto ajeno se puede (solo se toca lo tuyo); el resto, solo si es tuyo.
    if (row.owner_id != null && Number(row.owner_id) !== me && !(await esSuyo(env.DB, ctx.user, row))) {
      const de = (await env.DB.prepare('SELECT name FROM users WHERE id = ?').bind(row.owner_id).first<{ name: string }>())?.name ?? 'otra persona';
      throw new HttpError(403, `«${row.name}» es de ${de}: desde Claude solo podés cambiar lo tuyo (o lo que no tiene propietario).`);
    }
  }
  if (tool === 'update_activity') {
    const act = await env.DB.prepare('SELECT owner_id, created_by FROM activities WHERE id = ?').bind(Number(a.id)).first<{ owner_id: number | null; created_by: number | null }>();
    if (act && act.owner_id !== me && act.created_by !== me) throw new HttpError(403, 'Desde Claude solo podés cambiar tus tareas y actividades.');
  }
}

// Las herramientas de lo que esta empresa no usa (src/empresa.ts) no existen: ni salen en la lista ni se pueden llamar.
const nombres = (...grupos: Tool[][]) => grupos.flat().map((t) => t.name);
const APAGADAS = new Set([
  ...(tieneOperaciones ? [] : [
    ...nombres(NC_TOOLS, PRODUCCION_TOOLS, CRONOGRAMA_TOOLS, DEPOSITO_TOOLS, RECORRIDOS_TOOLS, MUESTRAS_TOOLS, PEDIDOS_TOOLS, ANALITICAS_TOOLS, BANDEJA_TOOLS, TAREAS_AUTO_TOOLS, COTIZACIONES_TOOLS, LINKEDIN_TOOLS),
    ...nombres(TODAS.filter((t) => /^(facturacion_|bocetos?(_|$)|logos?(_|$)|productos_|notas?_de_producto|darwin_|hubspot_|tareas_viejas_|usados_|usar_de_|cargar_usado|cargar_conversacion_darwin|chat_interno_pedidos|mensajes_cliente|tarea_contactar_cliente)/.test(t.name))),
  ]),
  ...(tieneSeccion('deals') ? [] : ['list_pipelines', 'pipeline_tarea_etapa', 'buscar_consultas', 'pendientes_de_respuesta', 'cargar_referido']),
  ...(tieneSeccion('eos') ? [] : nombres(EOS_TOOLS)),
  ...(tieneSeccion('charla') ? [] : nombres(CHARLAS_TOOLS)),
  ...(tieneSeccion('ideas') ? [] : ['ideas_del_hub', 'marcar_idea']),
]);
const TOOLS = TODAS.filter((t) => !APAGADAS.has(t.name));

const INSTRUCCIONES_EMPRESA = `CRM propio de ${EMPRESA.nombreCompleto}${EMPRESA.clave === 'formas' ? ' (reemplazo de HubSpot)' : ''}. Objetos: ${TIPOS.join(', ')}. `;

// Si la herramienta le aparece: la regla de cada una (`ver`) y, al perfil Depósito, solo las suyas (deposito_*): las demás
// llaman directo a funciones del Hub que no pasan por la lista cerrada de api.ts (DEPOSITO_PUEDE).
const alcanza = (t: Tool, u: User) => (!esDeposito(u) || t.name.startsWith('deposito_')) && (!t.ver || t.ver(u));

type RpcReq = { jsonrpc: '2.0'; id?: string | number | null; method: string; params?: Record<string, any> };

async function handleOne(msg: RpcReq, ctx: Ctx, env: Env, base: string, exec?: Exec) {
  const ok = (result: unknown) => ({ jsonrpc: '2.0', id: msg.id ?? null, result });
  const fail = (code: number, message: string) => ({ jsonrpc: '2.0', id: msg.id ?? null, error: { code, message } });
  switch (msg.method) {
    case 'initialize':
      return ok({
        protocolVersion: msg.params?.protocolVersion && ['2025-06-18', '2025-03-26', '2024-11-05'].includes(msg.params.protocolVersion) ? msg.params.protocolVersion : PROTOCOL,
        capabilities: { tools: { listChanged: false } },
        // El ícono del Hub, para que el conector se distinga en claude.ai (MCP: serverInfo.icons).
        serverInfo: { name: `${EMPRESA.clave}-crm`, title: EMPRESA.hub, version: '1.0.0', websiteUrl: base,
          icons: [{ src: `${base}${EMPRESA.iconos}hub-192.png`, mimeType: 'image/png', sizes: ['192x192'] }, { src: `${base}${EMPRESA.iconos}hub-512.png`, mimeType: 'image/png', sizes: ['512x512'] }] },
        instructions: INSTRUCCIONES_EMPRESA
          + 'Antes de crear, buscá (search_records) para no duplicar, o usá upsert_bundle. Usá list_properties para nombres internos y opciones válidas, '
          + 'list_pipelines para etapas y list_users para propietarios. Todo lo que hagas queda en el historial con origen "mcp". '
          + 'Salvo los administradores, cada usuario puede cambiar desde acá solo lo suyo (lo que tiene de propietario o sin propietario, y sus tareas). '
          + 'El perfil Marketing, además, crea leads (contacto, empresa, negocio y tarea) a nombre de cualquier comercial: si el contacto o la empresa ya es de alguien, no se cambia; se le deja una tarea a esa persona. '
          + 'Documentos (PDF con seguimiento de lectura): documentos, crear_enlace_documento, quien_vio, documento_vistas y vistas_sin_comercial. '
          + 'Vistas de las listas (pestañas, «Todos», «Míos»): vistas y vista_guardar. '
          + 'Menú lateral de cada uno (orden y secciones ocultas de CRM, Marketing, Operaciones, Recursos y Reportes): menu_lateral y menu_lateral_guardar. Apodo con el que el Hub saluda a cada uno: apodo_guardar (el propio; el de otros, administradores). Mail con el que entra una persona: usuario_mail_cambiar (administradores). '
          + 'Sonido del Hub cuando le llega un mensaje: sonido_mensajes (el propio). '
          + 'Qué está en prueba (beta) y puede cambiar o fallar: funciones_beta. '
          + (tieneSeccion('eos') ? 'EOS, la reunión semanal de cada equipo (tablero, rocas, asuntos, to-dos): herramientas eos*; empezá por eos. Solo lo ve quien participa. ' : '')
          + 'Email marketing (perfil Marketing y administradores): herramientas marketing_*; empezá por marketing_opciones. '
          + 'Secuencias (un mail con catálogo a muchos contactos propios, desde la casilla de cada comercial): herramientas secuencia*; antes de programar, mostrá siempre el mail y a cuántos sale. Los interesados que no contestaron: secuencia_seguimientos. '
          + 'Bocetos: bocetos_buscar encuentra uno por cliente, PDV o producto; boceto_archivo lo muestra y da el link para bajarlo; boceto_mandar lo manda por mail con el archivo adjunto (primero el borrador, y sale solo si la persona lo confirma); usar_de_antes lo pone en la conversación. '
          + 'Salud del Hub (administradores): errores anotados del servidor, la pantalla, las tareas y el conector con salud_errores y salud_error_marcar; chequeos de datos con salud_chequeos (arreglar con salud_chequeo_arreglar, solo si el usuario lo pide); la prueba de humo con salud_humo; la solidez de la base (consultas pesadas, índices que faltan, tablas que crecen, tamaño, tareas que se pisan) con salud_base; todo junto y el riesgo de falla en 7 días con salud_resumen (empezar por ahí). '
          + 'De quién es una empresa (quién la tiene asignada, entre todas): empresa_de_quien. '
          + 'Información de una empresa (novedades, posibles pedidos, marcas): investigacion_ver; para investigarla, investigacion_empezar. La búsqueda diaria de sus empresas: investigacion_diaria. '
          + 'Valen los mismos permisos de perfil que en la pantalla: si una herramienta contesta que algo no está en tu perfil, es así también en el Hub.',
      });
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({
        tools: TOOLS.filter((t) => alcanza(t, ctx.user)).map((t) => ({
          name: t.name, description: t.description, inputSchema: t.inputSchema,
          annotations: { readOnlyHint: !!t.readOnly, destructiveHint: false, openWorldHint: false },
        })),
      });
    case 'tools/call': {
      const tool = TOOLS.find((t) => t.name === msg.params?.name);
      if (!tool) return fail(-32602, `Herramienta desconocida: ${msg.params?.name}`);
      if (exec) senalClaude(env, ctx, exec);   // «con Claude» en las fotos de arriba; no espera ni puede fallar
      try {
        if (!alcanza(tool, ctx.user)) throw new HttpError(403, 'Esta herramienta no está en tu perfil.');
        if (!tool.readOnly && ctx.user.role === 'viewer') throw new HttpError(403, 'El usuario del token es de solo lectura.');
        if (restringido(ctx.user)) await alcanceVentas(tool.name, msg.params?.arguments ?? {}, ctx, env);
        if (!tool.readOnly && ctx.user.role !== 'admin') await soloLoSuyo(tool.name, msg.params?.arguments ?? {}, ctx, env);
        if (!tool.readOnly && !(await hayCupo(env.FRENO_CONECTOR, (ctx.realUser ?? ctx.user).id))) throw new HttpError(429, MENSAJE_FRENO);
        const result = await tool.run(msg.params?.arguments ?? {}, ctx, env, base, exec);
        // Con imagen, sin structuredContent: hay clientes que, si viene, muestran solo eso y Claude no ve la imagen.
        if (result instanceof ConImagen) return ok({ content: [{ type: 'image', data: result.imagen.base64, mimeType: result.imagen.mime }, { type: 'text', text: JSON.stringify(result.datos, null, 1) }] });
        return ok({ content: [{ type: 'text', text: JSON.stringify(result, null, 1) }], structuredContent: Array.isArray(result) ? { results: result } : result });
      } catch (e) {
        // Base ocupada: se cuenta (Salud del Hub, parte 5; Analytics Engine, no D1), con la herramienta y el usuario.
        // El cupo del conector y otros límites de negocio también devuelven 429, pero no son fallas de D1.
        if (e instanceof Sobrecarga || esSobrecargaD1(e)) contarSobrecarga(env, 'conector', tool.name, (ctx.realUser ?? ctx.user).id, e);
        // Un error que no es una respuesta esperada (permisos, validaciones) queda en Salud del Hub (errores.ts).
        if (esFalla(e)) {
          const p = anotarFalla(env.DB, e, { origen: 'conector', ruta: tool.name, usuarioId: (ctx.realUser ?? ctx.user).id });
          if (exec) exec.waitUntil(p); else await p;
        }
        return ok({ content: [{ type: 'text', text: `Error: ${(e as Error).message}` }], isError: true });
      }
    }
    default:
      if (msg.method?.startsWith('notifications/')) return null;
      return fail(-32601, `Método no soportado: ${msg.method}`);
  }
}

export async function handleMcp(req: Request, ctx: Ctx, env: Env, exec?: Exec) {
  if (req.method !== 'POST') return new Response('Este endpoint MCP acepta POST (Streamable HTTP).', { status: 405, headers: { allow: 'POST' } });
  const base = new URL(req.url).origin;
  let body: RpcReq | RpcReq[];
  try { body = await req.json(); } catch { return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON inválido' } }, { status: 400 }); }
  const mcpCtx: Ctx = { ...ctx, source: ctx.source === 'crm' ? 'mcp' : ctx.source, desdeConector: true };
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => handleOne(m, mcpCtx, env, base, exec)))).filter(Boolean);
    return out.length ? Response.json(out) : new Response(null, { status: 202 });
  }
  const res = await handleOne(body, mcpCtx, env, base, exec);
  if (!res) return new Response(null, { status: 202 });
  const headers: Record<string, string> = {};
  if (body.method === 'initialize') headers['mcp-session-id'] = crypto.randomUUID();
  return Response.json(res, { headers });
}
