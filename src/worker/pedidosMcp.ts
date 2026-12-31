import type { Ctx, Env } from './env';
import { HttpError } from './env';
import { llamarApi, type Exec } from './mcpPuente';

// Pedidos y Facturación desde Claude (PR 1 del plan «todo el Hub desde Claude», 04/12/2026). Todo pasa por las rutas de
// la pantalla (mcpPuente.ts), así que valen los mismos perfiles y validaciones: Ventas solo sus pedidos (o los asociados a
// lo suyo), Marketing los pedidos solo los mira, pedir una factura según «puede pedir facturas» (facturacion.ts).
// Aprobar la emisión queda en la pantalla, con la sesión de una persona con «Aprueba facturas» (docs/FACTURACION.md).

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

const ID = { type: 'integer', description: 'id del pedido (search_records con object_type order).' };
const PARTES = ['productos', 'razon_social', 'direcciones', 'archivos', 'facturacion', 'np_proveedor', 'oc_cliente'] as const;

export const PEDIDOS_TOOLS: Tool[] = [
  {
    name: 'pedido_detalle',
    description: 'Lo que muestra la ficha de un pedido además de sus propiedades (para eso, get_record): productos (de Finnegans o, si no tiene renglones, '
      + 'los artículos de ClickUp; `status` es el estado de Producción del Hub, y los artículos de Producción que no están en Finnegans, entregados incluidos, vienen con `sin_renglon: true` y sin precio; si además traen `quitado_fin`, se sacaron del pedido en Finnegans y Producción todavía no los anuló: produccion_quitado_finnegans; un producto con `generico` ({ sku, tipo, color }) tiene SKU genérico: `name` es la descripción del renglón de Finnegans, donde la vendedora escribe el producto real), razón social con la que se factura, direcciones de entrega con el reparto de productos, archivos (factura y remitos; en la factura, `pdf.estado` dice si el PDF está listo, en_camino o no_llego, con el motivo: factura_pdf lo vuelve a buscar) '
      + 'y el recuadro Facturación (solicitud, preguntas del agente, propuesta y factura emitida) y el NP del proveedor (general y por producto) y la orden de compra del cliente (`oc_cliente`: la que manda el cliente para confirmar, con su número y su archivo; no es la OC a proveedores de los productos). `partes` elige cuáles (default: todas).',
    readOnly: true,
    inputSchema: { type: 'object', properties: { id: ID, partes: { type: 'array', items: { type: 'string', enum: [...PARTES] } } }, required: ['id'] },
    run: async (a, ctx, env, base, exec) => {
      const id = Number(a.id);
      const partes: string[] = Array.isArray(a.partes) && a.partes.length ? a.partes : [...PARTES];
      const rutas: Record<string, string> = {
        productos: `/records/order/${id}/products`, razon_social: `/records/order/${id}/razon-social`, direcciones: `/records/order/${id}/direcciones`,
        archivos: `/records/order/${id}/files`, facturacion: `/records/order/${id}/facturacion`, np_proveedor: `/records/order/${id}/np`,
        oc_cliente: `/records/order/${id}/oc-cliente`,
      };
      const out: Record<string, unknown> = { id, url: `${base}/orders/${id}` };
      // La primera parte va sola: si el pedido no existe o no lo puede ver, el error es uno solo (el de la pantalla).
      const [primera, ...resto] = partes.filter((p) => rutas[p]);
      if (!primera) throw new HttpError(400, `partes: ${PARTES.join(', ')}.`);
      out[primera] = await llamarApi(env, ctx, exec, 'GET', rutas[primera]);
      for (const p of resto) {
        try { out[p] = await llamarApi(env, ctx, exec, 'GET', rutas[p]); } catch (e) { out[p] = { error: (e as Error).message }; }
      }
      if (Array.isArray(out.archivos)) out.archivos = (out.archivos as Array<{ id: number }>).map((f) => ({ ...f, url: `${base}/api/files/${f.id}` }));
      return out;
    },
  },
  {
    name: 'negocio_pdv_pedidos',
    description: 'Para cargar el N° de PDV de un negocio (pdv_finnegans, el que pide «Pasos operativos» y, en Corporate, «Cierre ganado»): busca entre los pedidos '
      + 'de venta que ya están en el Hub, como el campo de la pantalla, para elegir el número exacto y no tipearlo. `buscar`: el número (o el principio: «308» '
      + 'trae 30812, 30867…) o el cliente. `negocio`: id del negocio; sin `buscar`, trae los pedidos recientes de sus empresas que todavía no tienen negocio. '
      + 'Cada pedido trae `pdv`, `cliente`, `monto`, `moneda`, `fecha`, `unidad`, `anulado`, `negocio` (si ya está en uno: un pedido va en un solo negocio) y '
      + '`otra_unidad` (de otra unidad que el negocio: no se asociaría). `exacto`: el pedido con ese número, si está. Mostrale la lista a la persona y, con el '
      + 'elegido, update_record del negocio con { pdv_finnegans: pdv } (lo asocia con el pedido). Si no está en el Hub: `traer: true` trae los pedidos nuevos '
      + 'de Finnegans (lo puede el lado comercial y Producción; para todos juntos, una vez cada 2 minutos) y vuelve a buscar; o se guarda el número igual y '
      + 'el pedido se asocia solo cuando llega. Ve los mismos pedidos que la lista de Pedidos de cada uno; Marketing no ve pedidos.',
    inputSchema: { type: 'object', properties: {
      buscar: { type: 'string', description: 'Número de PDV (o su principio) o cliente.' },
      negocio: { type: 'integer', description: 'id del negocio (para los sugeridos y para avisar si el pedido es de otra unidad).' },
      traer: { type: 'boolean', description: 'true: antes de buscar, trae los pedidos nuevos de Finnegans.' },
    } },
    run: async (a, ctx, env, _base, exec) => {
      const traido = a.traer ? await llamarApi(env, ctx, exec, 'POST', '/negocios/pdv-pedidos/traer', { body: {} }) : undefined;
      const qs = new URLSearchParams();
      if (a.buscar) qs.set('q', String(a.buscar));
      if (a.negocio) qs.set('deal', String(Number(a.negocio)));
      const r = await llamarApi(env, ctx, exec, 'GET', `/negocios/pdv-pedidos?${qs}`);
      return traido ? { ...r, traido } : r;
    },
  },
  {
    name: 'negocio_datos_para_facturar',
    description: 'Datos para facturar de un negocio: lo que falta y lo que conviene saber antes de que llegue a administración (lo mismo que avisa la ficha del negocio).',
    readOnly: true,
    inputSchema: { type: 'object', properties: { id: { type: 'integer', description: 'id del negocio.' } }, required: ['id'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', `/records/deal/${Number(a.id)}/facturar`),
  },
  {
    name: 'facturar_pedido',
    description: 'Facturación de un pedido desde el Hub, del lado de las personas (el agente usa las herramientas facturacion_*). accion: '
      + 'pedir (pide la factura de un pedido; `nota` opcional para el agente), responder (contesta la pregunta abierta del agente, `texto`), '
      + 'pedir_cambios (sobre una propuesta, `texto` con qué cambiar), urgente (pide que el agente corra ya), cancelar (`texto` con el motivo, opcional) '
      + 'o mail_enviado (en una factura emitida cuyo mail figura sin enviar, confirma que ya salió; `texto` opcional con a quién o cómo; saca la marca «Mail sin enviar»). '
      + 'Para pedir: `pedido` es el id del pedido; para lo demás, `solicitud` es el id de la solicitud (pedido_detalle → facturacion). '
      + 'aprobar (emite la factura: solo quien tiene «Aprueba facturas»; `huella` de la propuesta vigente, la de pedido_detalle → facturacion → actual.huella, '
      + 'y `enviar_mail` (por defecto sí). Antes de aprobar mostrale a la persona la tabla de la propuesta (comprobante, cliente, total, avisos) y aprobá '
      + 'solo con su OK: emitir una factura con CAE no se deshace. Si la propuesta cambió, la huella no coincide y no se aprueba.)',
    inputSchema: {
      type: 'object',
      properties: {
        accion: { type: 'string', enum: ['pedir', 'responder', 'pedir_cambios', 'urgente', 'cancelar', 'aprobar', 'mail_enviado'] },
        pedido: { type: 'integer' }, solicitud: { type: 'integer' }, nota: { type: 'string' }, texto: { type: 'string' },
        huella: { type: 'string' }, enviar_mail: { type: 'boolean' },
      },
      required: ['accion'],
    },
    run: async (a, ctx, env, _base, exec) => {
      if (a.accion === 'pedir') {
        if (a.pedido == null) throw new HttpError(400, 'Falta `pedido` (id del pedido).');
        return llamarApi(env, ctx, exec, 'POST', `/records/order/${Number(a.pedido)}/facturacion`, { body: { nota: a.nota } });
      }
      const ruta = { responder: 'responder', pedir_cambios: 'cambios', urgente: 'urgente', cancelar: 'cancelar', aprobar: 'aprobar', mail_enviado: 'mail-enviado' }[String(a.accion)];
      if (!ruta) throw new HttpError(400, 'accion: pedir, responder, pedir_cambios, urgente, cancelar, aprobar o mail_enviado.');
      if (a.solicitud == null) throw new HttpError(400, 'Falta `solicitud` (id de la solicitud de facturación; está en pedido_detalle → facturacion).');
      if (ruta === 'aprobar') {
        if (!a.huella) throw new HttpError(400, 'Falta `huella` (pedido_detalle → facturacion → actual.huella): es lo que asegura que se aprueba la propuesta que viste.');
        return llamarApi(env, ctx, exec, 'POST', `/facturaciones/${Number(a.solicitud)}/aprobar`, { body: { huella: a.huella, enviar_mail: a.enviar_mail !== false } });
      }
      return llamarApi(env, ctx, exec, 'POST', `/facturaciones/${Number(a.solicitud)}/${ruta}`, { body: ruta === 'urgente' ? {} : { texto: a.texto } });
    },
  },
  {
    name: 'razon_social_pedido',
    description: 'Resuelve la razón social de un pedido que vino de Finnegans sin empresa en el CRM. accion: asignar (a una empresa existente, `company_id`), '
      + 'crear (crea la empresa con la razón social de Finnegans) o crear_con_nombre (crea la empresa con `name`).',
    inputSchema: {
      type: 'object',
      properties: { id: ID, accion: { type: 'string', enum: ['asignar', 'crear', 'crear_con_nombre'] }, company_id: { type: 'integer' }, name: { type: 'string' } },
      required: ['id', 'accion'],
    },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', `/records/order/${Number(a.id)}/razon-social`, { body: { accion: a.accion, company_id: a.company_id, name: a.name } }),
  },
  {
    name: 'direcciones_pedido',
    description: 'Guarda las direcciones de entrega de un pedido y cuánto de cada producto va a cada una. Reemplaza todas de una vez (o queda todo, o no cambia nada): '
      + 'leé antes pedido_detalle → direcciones y mandá la lista completa. Cada dirección: {id (si ya existía), direccion, detalle, contacto (quién recibe, con su teléfono), horario (en qué horario reciben, «lunes a viernes de 9 a 17»), observaciones, nombre, '
      + 'retira (base de Formas si el cliente retira)}. cantidades: [{direccion: posición en la lista (desde 0), clave: la del producto, cantidad}]. '
      + 'El contacto y el horario que no se mandan quedan como estaban. Las direcciones escritas a mano no se validan con Google Maps.',
    inputSchema: {
      type: 'object',
      properties: {
        id: ID,
        direcciones: { type: 'array', items: { type: 'object' } },
        cantidades: { type: 'array', items: { type: 'object', properties: { direccion: { type: 'integer' }, clave: { type: 'string' }, cantidad: { type: 'number' } } } },
      },
      required: ['id', 'direcciones'],
    },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'PUT', `/records/order/${Number(a.id)}/direcciones`, { body: { direcciones: a.direcciones, cantidades: a.cantidades } }),
  },
  {
    name: 'pedido_producto_tipo',
    description: 'Cambia el tipo de un renglón de un pedido: «servicio» (un cobro: envío, setup, un adicional; no se produce, no lleva logo ni boceto y '
      + 'no cuenta en Producción, pero suma y se factura) o «producto» (mercadería que se produce y se entrega). Es el «⋯ → Pasar a servicio / Pasar a producto» '
      + 'de cada producto del pedido. Vale para ese código en ese pedido. Solo administradores. `code`: el código del renglón (pedido_detalle → productos).',
    inputSchema: {
      type: 'object',
      properties: { id: ID, code: { type: 'string' }, tipo: { type: 'string', enum: ['servicio', 'producto'] } },
      required: ['id', 'code', 'tipo'],
    },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'PUT', `/records/order/${Number(a.id)}/products/tipo`, { body: { code: a.code, tipo: a.tipo } }),
  },
  {
    name: 'pedido_oc_cliente',
    description: 'La orden de compra que manda el CLIENTE para confirmar un pedido (el recuadro «Orden de compra del cliente»). No es la OC a proveedores: esa es produccion_oc. '
      + 'accion: cargar (con `adjunto_id`, un archivo de la conversación del pedido, de conversacion_ficha; o `base64` con `nombre`, por ejemplo oc.pdf; o `url` https pública), '
      + 'numero (cambia el número de una; `numero` null lo saca) o quitar. Al cargar, `numero` es opcional (si no va, se toma del nombre del archivo) y `reemplaza` es la que deja de valer. '
      + '`oc` y `reemplaza`: el id que da pedido_detalle con partes [oc_cliente]. Un pedido puede tener varias. '
      + 'Antes de marcar un archivo de la conversación o de quitar una, confirmalo con la persona. La carga quien puede cambiar ese pedido; Marketing y «Solo mira», no.',
    inputSchema: {
      type: 'object',
      properties: {
        id: ID, accion: { type: 'string', enum: ['cargar', 'numero', 'quitar'] }, oc: { type: 'integer' }, adjunto_id: { type: 'integer' },
        base64: { type: 'string' }, url: { type: 'string' }, nombre: { type: 'string' }, numero: { type: ['string', 'null'] }, reemplaza: { type: 'integer' },
      },
      required: ['id', 'accion'],
    },
    run: async (a, ctx, env, _base, exec) => {
      if (a.accion === 'cargar') {
        return llamarApi(env, ctx, exec, 'POST', `/records/order/${Number(a.id)}/oc-cliente`,
          { body: { adjunto_id: a.adjunto_id, base64: a.base64, url: a.url, nombre: a.nombre, numero: a.numero, reemplaza: a.reemplaza } });
      }
      if (a.accion !== 'numero' && a.accion !== 'quitar') throw new HttpError(400, 'accion: cargar, numero o quitar.');
      // La orden tiene que ser de ese pedido.
      const { ocs } = await llamarApi(env, ctx, exec, 'GET', `/records/order/${Number(a.id)}/oc-cliente`) as { ocs: Array<{ id: number }> };
      if (!ocs.some((o) => o.id === Number(a.oc))) throw new HttpError(404, 'Falta `oc`, o esa orden de compra no es de este pedido (pedido_detalle con partes [oc_cliente]).');
      if (a.accion === 'quitar') return llamarApi(env, ctx, exec, 'DELETE', `/oc-cliente/${Number(a.oc)}`);
      if (a.numero === undefined) throw new HttpError(400, 'Falta `numero` (null para sacarlo).');
      return llamarApi(env, ctx, exec, 'PATCH', `/oc-cliente/${Number(a.oc)}`, { body: { numero: a.numero } });
    },
  },
  {
    name: 'pedido_tipo_cliente',
    description: 'Si el cliente de un pedido es Nuevo, Recuperado o Ya activo, y por qué: la última compra de la empresa o de su grupo, quién la atendía y si vino de Darwin. Ya activo: compró en los '
      + '12 meses anteriores; Recuperado: antes de eso; Nuevo: nunca. Se calcula solo. Para corregirlo: `tipo` y `motivo` (obligatorio) y, si se sabe, `empresa_id`, la que ya compraba. '
      + '`automatico: true` vuelve a lo que calcula el Hub. Corregí solo si el usuario lo pidió y con el motivo que dio. Si dos empresas son del mismo grupo, conviene juntarlas (grupo_empresas_cambiar): '
      + 'arregla todos sus pedidos. Para listar o contar: search_records y report de order con tipo_de_cliente y vino_de_darwin (true o false).',
    inputSchema: { type: 'object', properties: { id: ID, tipo: { type: 'string', enum: ['Nuevo', 'Recuperado', 'Ya activo'] }, motivo: { type: 'string' }, empresa_id: { type: 'integer' }, automatico: { type: 'boolean' } }, required: ['id'] },
    run: (a, ctx, env, _base, exec) => {
      const ruta = `/records/order/${Number(a.id)}/tipo-cliente`;
      return a.tipo || a.motivo || a.automatico ? llamarApi(env, ctx, exec, 'PUT', ruta, { body: { tipo: a.tipo, motivo: a.motivo, empresa_id: a.empresa_id, automatico: a.automatico } }) : llamarApi(env, ctx, exec, 'GET', ruta);
    },
  },
  {
    name: 'pedido_np_proveedor',
    description: 'Carga el NP del proveedor de un pedido: el número de pedido o de retiro que da el proveedor, para que Producción, Logística y Depósito '
      + 'sepan qué pedido ir a buscar (lo ven en Producción, en el Cronograma y en Hoy en el depósito). Es el «NP proveedor» de los productos del pedido. '
      + '`general`: el de todo el pedido (vale para todos los productos). `productos`: {clave: NP} para un producto que viene de otro proveedor; le gana al '
      + 'general. La clave es el código del renglón (o su nombre si no tiene código; pedido_detalle → productos); en una prenda con talles, mandá el '
      + 'código de cada talle. Lo que no se manda queda como está; null o "" lo saca (un producto sin el suyo vuelve a usar el general). '
      + 'Lo carga quien puede escribir en el pedido, menos Marketing, Depósito y «Solo mira». Para verlo: pedido_detalle con partes [np_proveedor].',
    inputSchema: {
      type: 'object',
      properties: {
        id: ID,
        general: { type: ['string', 'null'] },
        productos: { type: 'object', additionalProperties: { type: ['string', 'null'] } },
      },
      required: ['id'],
    },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'PUT', `/records/order/${Number(a.id)}/np`,
      { body: { ...(a.general !== undefined ? { general: a.general } : {}), ...(a.productos != null ? { productos: a.productos } : {}) } }),
  },
  {
    name: 'factura_pdf',
    description: 'Vuelve a buscar en Finnegans el PDF de la factura de un pedido cuando no llegó (el botón «Volver a buscar» de la ficha). Solo lee de Finnegans: '
      + 'no emite ni cambia nada. Tarda unos 3 minutos; después, pedido_detalle con partes archivos dice si está (pdf.estado: listo). Una vez cada 5 minutos por factura.',
    inputSchema: { type: 'object', properties: { id: ID, file_id: { type: 'integer', description: 'Una factura sola (el id del archivo en pedido_detalle). Sin esto, todas las del pedido a las que les falta el PDF.' } }, required: ['id'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', `/records/order/${Number(a.id)}/factura-pdf`, { body: a.file_id ? { file_id: Number(a.file_id) } : {} }),
  },
  {
    name: 'pedido_sincronizar',
    description: 'Sincroniza ahora un pedido con Finnegans (el botón «Sincronizar ahora» del Cronograma y de la ficha): trae solo ese pedido y dice si está pago '
      + '(pago.v: ok = pagó, parcial = pagó una parte, no = no pagó nada), con saldo, cobrado, por facturar y total sin IVA, facturas nuevas y remito. '
      + 'Si el pedido está anulado en Finnegans, lo anula también en el Hub con sus productos y contesta que quedó anulado. '
      + 'Si está en «$ Pendiente de Anticipo» y entró un pago, lo pasa a «Pendiente Boceto Digital»; en cualquier otra etapa no la toca. '
      + 'Sin esto, esos datos se actualizan solos una vez por hora en horario de trabajo. Un pedido se puede sincronizar una vez cada 5 minutos '
      + '(y entre todos hasta 30 por hora: Finnegans cobra por consulta). Con `solo_ver: true` dice la última sincronización sin consultar Finnegans.',
    inputSchema: { type: 'object', properties: { id: ID, solo_ver: { type: 'boolean' } }, required: ['id'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, a.solo_ver ? 'GET' : 'POST', `/records/order/${Number(a.id)}/sincronizar`, a.solo_ver ? {} : { body: {} }),
  },
  {
    name: 'pedidos_eliminados',
    description: 'Los pedidos que se eliminaron en Finnegans (no «anularon»: ya no existen allá) y siguen abiertos en el Hub. `confirmado: false`: el Hub todavía lo está comprobando y, si se confirma, '
      + 'lo anula solo. Con `recarga`: parece que lo cargaron de nuevo con otro número (mismo cliente e importe) y espera que una persona diga si es el mismo: pedido_eliminado_resolver. Solo Producción y administradores.',
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    run: (_a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/pedidos-eliminados'),
  },
  {
    name: 'pedido_eliminado_resolver',
    description: 'Decide qué hacer con un pedido eliminado en Finnegans que tiene otro igual en su lugar (pedidos_eliminados), como los botones de la ficha. `accion` "pasar": todo lo del viejo (Producción, OC, '
      + 'conversación, archivos, negocio) pasa al nuevo, que conserva su número, fechas, importes y productos de Finnegans; NO SE DESHACE: mostrale los dos pedidos a la persona y pedile el OK antes. '
      + '"anular": no es el mismo; el viejo queda anulado. `ocs`: las órdenes de compra a las que hay que cargarles el pedido nuevo en Finnegans. Solo Producción y administradores.',
    inputSchema: { type: 'object', properties: { id: { type: 'integer', description: 'id del pedido eliminado (el viejo).' }, accion: { type: 'string', enum: ['pasar', 'anular'] } }, required: ['id', 'accion'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', `/records/order/${Number(a.id)}/eliminado`, { body: { accion: a.accion } }),
  },
  {
    name: 'pedidos_control_finnegans',
    description: 'Solo administradores. Control 1 a 1 de los pedidos del Hub contra los de Finnegans (Formas Publicitarias y FP DEMO) de un período de hasta 31 días, por '
      + 'fecha del pedido. Solo mira. Devuelve `en_finnegans` y `enlazados` (cuántos), `sin_enlace` (están en el Hub sin su pedido de Finnegans, con los dos totales), `faltan` '
      + '(no están en el Hub; `reciente`: entran solos), `monto_distinto`, `cliente_distinto` (otro CUIT que en Finnegans, con los dos), `anulados_solo_en_hub`, `de_soutex` (los maneja Soutex y no van al Hub de Formas; con `id`, los que ya están) y `sobran` (están en el Hub y no en Finnegans; los anulados allá no salen en el '
      + 'informe). Finnegans cobra por consulta: cada control son 3. Para corregir: pedidos_control_aplicar.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { desde: { type: 'string', description: 'AAAA-MM-DD' }, hasta: { type: 'string', description: 'AAAA-MM-DD' } }, required: ['desde', 'hasta'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', `/pedidos/control?${new URLSearchParams({ desde: String(a.desde), hasta: String(a.hasta) })}`),
  },
  {
    name: 'pedidos_control_aplicar',
    description: 'Solo administradores, y solo con el OK de la persona después de mostrarle pedidos_control_finnegans. `enlazar`: [{id, pedido}] le pone su pedido de Finnegans a '
      + 'un pedido del Hub que no lo tiene; quedan el número, el total, la fecha y la razón social de Finnegans, sin cambiar la etapa. Ojo con los que tienen `monto_distinto`: '
      + 'confirmá que sea la misma venta. `traer`: ["PEDVTAFP - 123"] da de alta pedidos viejos que nunca entraron, ya entregados: no pasan por Producción ni crean tareas o avisos; '
      + 'los de los últimos 30 días no, entran solos. Mismo período que el control, hasta 40 pedidos por vez. `corregir_cliente`: ["PEDVTAFP - 123"] le pone a un pedido ya enlazado la razón social y el CUIT de Finnegans '
      + '(los de `cliente_distinto`); la empresa que ya tiene queda. Devuelve `enlazados`, `traidos`, `clientes` (antes y ahora) y `no` (cuáles no y por qué).',
    inputSchema: { type: 'object', properties: {
      desde: { type: 'string', description: 'AAAA-MM-DD' }, hasta: { type: 'string', description: 'AAAA-MM-DD' },
      enlazar: { type: 'array', items: { type: 'object', properties: { id: ID, pedido: { type: 'string', description: 'El pedido de Finnegans, como «PEDVTASTP - 123».' } }, required: ['id', 'pedido'] } },
      traer: { type: 'array', items: { type: 'string' } }, corregir_cliente: { type: 'array', items: { type: 'string' } },
    }, required: ['desde', 'hasta'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/pedidos/control', { body: { desde: a.desde, hasta: a.hasta, enlazar: a.enlazar, traer: a.traer, corregir_cliente: a.corregir_cliente } }),
  },
];
