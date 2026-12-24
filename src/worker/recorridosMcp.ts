import type { Ctx, Env } from './env';
import { llamarApi, type Exec } from './mcpPuente';

// Recorridos y choferes desde Claude (plan «todo el Hub desde Claude», 04/12/2026; recorridos.ts, vehiculos.ts y
// docs/RECORRIDOS.md). Por las rutas de la pantalla (mcpPuente.ts), con los mismos permisos: todos los perfiles que pueden
// pedir encargos cargan y ven los suyos (Ventas, lo suyo y lo de quien atiende); Logística organiza todo (marcar hecho,
// juntar paradas, pedir a nombre de cualquiera). Las camionetas las cargan Logística y los administradores.
// Quedan solo en pantalla los links y códigos de los choferes (son credenciales) y la configuración de los remitos.

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

const DIA = { type: 'string', description: 'AAAA-MM-DD' };
const ITEMS = { type: 'array', items: { type: 'object' }, description: 'Lo que hay que llevar o retirar: [{que, cant?, pdv? (número de PDV de un pedido de Finnegans), codigo?, muestra?}], como en la pantalla.' };
const ENCARGO = {
  fecha: DIA,
  lugar_id: { type: 'number', description: 'El destino de la libreta (sale de recorridos_destinos). Si no, nombre y direccion.' },
  company_id: { type: 'number', description: 'La empresa del Hub del destino, si la hay.' },
  nombre: { type: 'string', description: 'Nombre del destino (si no viene de la libreta).' },
  direccion: { type: 'string' },
  guardar: { type: 'boolean', description: 'Guardar el destino nuevo en la libreta.' },
  llevar: ITEMS, retirar: ITEMS,
  desde: { type: 'string', description: 'Base de salida (id de las bases del cronograma).' },
  hacia: { type: 'string', description: 'Base de llegada.' },
  horario: { type: 'string' }, contacto: { type: 'string' }, notas: { type: 'string' },
  urgente: { type: 'boolean' },
  record_id: { type: ['number', 'null'], description: 'El pedido o negocio del Hub con el que va (uno que ves). En recorridos_editar, null lo desata.' },
  en_nombre_de: { type: 'number', description: 'Pedirlo a nombre de otra persona (back office: de quien atiende; Logística: de cualquiera).' },
};

export const RECORRIDOS_TOOLS: Tool[] = [
  {
    name: 'recorridos_agenda',
    description: 'Los próximos días hábiles del recorrido (por defecto 8, hasta 15): por día, las paradas de la ruta, los encargos y los viajes del '
      + 'cronograma, con los feriados. Ventas ve lo suyo con detalle.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { desde: DIA, dias: { type: 'number' } } },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', '/recorridos/agenda', { query: { desde: a.desde, dias: a.dias } }),
  },
  {
    name: 'recorridos_encargos',
    description: 'Los encargos al recorrido (llevar o retirar algo). Con `id`, uno solo. Sin `todos`, los tuyos; `todos` (Logística y fuera de Ventas) '
      + 'trae los de todos. Filtros: desde, hasta, estado (pendiente, hecho, no_se_pudo, cancelado) y usuario. Con `record_id` (un pedido o negocio), los de ese '
      + 'registro de cualquier fecha. Cada encargo trae `registro` (el pedido o negocio al que va atado: id, tipo y nombre) y `adjuntos` '
      + '(fotos y archivos: nombre, tipo, tamaño y la url para abrirlo en el Hub) si tiene.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { id: { type: 'number' }, desde: DIA, hasta: DIA, todos: { type: 'boolean' }, estado: { type: 'string' }, usuario: { type: 'number' }, record_id: { type: 'number' } } },
    run: (a, ctx, env, _b, exec) => a.id
      ? llamarApi(env, ctx, exec, 'GET', `/recorridos/encargos/${Number(a.id)}`)
      : llamarApi(env, ctx, exec, 'GET', '/recorridos/encargos', { query: { desde: a.desde, hasta: a.hasta, todos: a.todos ? '1' : undefined, estado: a.estado, usuario: a.usuario, record_id: a.record_id } }),
  },
  {
    name: 'recorridos_pedir',
    description: 'Cargar un encargo al recorrido: un día, el destino (de la libreta con lugar_id, o nombre y dirección) y qué llevar o retirar (o qué '
      + 'hacer, en las notas). Le avisa a Logística como desde la pantalla.',
    inputSchema: { type: 'object', properties: ENCARGO, required: ['fecha'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', '/recorridos/encargos', { body: a }),
  },
  {
    name: 'recorridos_editar',
    description: 'Cambiar un encargo: los mismos campos que al pedirlo, y `estado` (pendiente, cancelado; hecho y no_se_pudo son de Logística) con '
      + '`motivo`. `junto_a` (la parada con la que va ese día, «aparte» o null) es de Logística. Quien lo pidió lo cambia mientras no está hecho.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'number' }, ...ENCARGO, estado: { type: 'string' }, motivo: { type: 'string' }, junto_a: { type: ['string', 'null'] } },
      required: ['id'],
    },
    run: ({ id, ...b }, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'PATCH', `/recorridos/encargos/${Number(id)}`, { body: b }),
  },
  {
    name: 'recorridos_adjuntar',
    description: 'Fotos y archivos de un encargo (lo mismo que «Agregar», pegar o arrastrar en la pantalla): con `id` (el encargo) y base64 (con '
      + '`nombre`, por ejemplo foto.jpg u oc.pdf) o url https pública, lo suma; con `quitar` (el id del adjunto, de recorridos_encargos), lo saca. '
      + 'Van imágenes, PDF, planillas, documentos, ZIP y archivos de diseño, hasta 20 MB y 10 por encargo. Los ven Logística, el chofer en su app '
      + 'y el Cronograma. Lo cambia quien puede cambiar el encargo (quien lo pidió mientras no está hecho; Logística, siempre).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'number', description: 'El encargo.' },
        base64: { type: 'string' }, url: { type: 'string' }, nombre: { type: 'string' }, tipo: { type: 'string', description: 'image/jpeg, application/pdf… (opcional)' },
        quitar: { type: 'number', description: 'El id del adjunto a sacar.' },
      },
    },
    run: (a, ctx, env, _b, exec) => a.quitar
      ? llamarApi(env, ctx, exec, 'DELETE', `/recorridos/encargos/adjuntos/${Number(a.quitar)}`)
      : llamarApi(env, ctx, exec, 'POST', `/recorridos/encargos/${Number(a.id)}/adjuntos`, { body: { base64: a.base64, url: a.url, nombre: a.nombre, tipo: a.tipo } }),
  },
  {
    name: 'recorridos_remito',
    description: 'Darle número de remito a un encargo (el mismo número que al imprimirlo desde la pantalla). El remito para imprimir se abre en el Hub.',
    inputSchema: { type: 'object', properties: { id: { type: 'number' } }, required: ['id'] },
    run: (a, ctx, env, base, exec) => llamarApi(env, ctx, exec, 'POST', `/recorridos/encargos/${Number(a.id)}/remito`)
      .then((r) => ({ ...(r as object), imprimir: `${base}/api/recorridos/encargos/${Number(a.id)}/remito` })),
  },
  {
    name: 'recorridos_destinos',
    description: 'La libreta de destinos del recorrido. Con `q`, busca (libreta, empresas del Hub y direcciones); sin `q`, la libreta entera. Con '
      + '`lugar_id`, los días en que ya se fue a ese destino. Un expreso con `sin_probar` true es nuevo: todavía no se usó.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { q: { type: 'string' }, lugar_id: { type: 'number' }, company_id: { type: 'number' } } },
    run: (a, ctx, env, _b, exec) => a.lugar_id || a.company_id
      ? llamarApi(env, ctx, exec, 'GET', '/recorridos/destino', { query: { lugar_id: a.lugar_id, company_id: a.company_id } })
      : a.q
        ? llamarApi(env, ctx, exec, 'GET', '/recorridos/destinos', { query: { q: a.q } })
        : llamarApi(env, ctx, exec, 'GET', '/recorridos/libreta'),
  },
  {
    name: 'recorridos_guardar_destino',
    description: 'Agregar un destino a la libreta, o cambiarlo con `id`: nombre, direccion, localidad, provincia, codigo_postal, sucursal, horario, '
      + 'contacto, telefono, whatsapp, email y observaciones. De un expreso (tipo expreso), `destinos`: a qué provincias y localidades lleva, como lista de '
      + '{provincia, localidad} del listado oficial (Georef); sin localidad es la provincia entera. Reemplaza la lista entera; [] la vacía. Una localidad '
      + 'que no está en el listado de su provincia da error. Con eso el Cronograma propone el expreso de una entrega al interior. '
      + '`sin_probar` true: un expreso nuevo, que Formas todavía no usó (se propone después de los conocidos, con la marca); false lo da por probado.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'number' }, nombre: { type: 'string' }, direccion: { type: 'string' }, localidad: { type: 'string' }, provincia: { type: 'string' },
        codigo_postal: { type: 'string' }, sucursal: { type: 'string' }, horario: { type: 'string' }, contacto: { type: 'string' }, telefono: { type: 'string' },
        whatsapp: { type: 'string' }, email: { type: 'string' }, observaciones: { type: 'string' }, company_id: { type: 'number' },
        sin_probar: { type: 'boolean' },
        destinos: { type: 'array', items: { type: 'object', properties: { provincia: { type: 'string' }, localidad: { type: 'string' } }, required: ['provincia'] } },
      },
    },
    run: ({ id, ...b }, ctx, env, _b, exec) => id
      ? llamarApi(env, ctx, exec, 'PATCH', `/recorridos/libreta/${Number(id)}`, { body: b })
      : llamarApi(env, ctx, exec, 'POST', '/recorridos/libreta', { body: b }),
  },
  {
    name: 'choferes',
    description: 'Los choferes: con `que` = camionetas (modelo, tamaño y cuántas cajas entran), links (los choferes con app, cuántos remitos '
      + 'cargaron; Logística y administradores, sin el link ni el código) o sin_link (los del cronograma que todavía no tienen app). Ventas no tiene Choferes.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { que: { type: 'string', enum: ['camionetas', 'links', 'sin_link'] } } },
    run: (a, ctx, env, _b, exec) => a.que === 'links' ? llamarApi(env, ctx, exec, 'GET', '/choferes')
      : a.que === 'sin_link' ? llamarApi(env, ctx, exec, 'GET', '/choferes/sugeridos')
        : llamarApi(env, ctx, exec, 'GET', '/choferes/vehiculos'),
  },
  {
    name: 'chofer_camioneta',
    description: 'Cargar o cambiar la camioneta de un chofer (Logística y administradores): nombre del chofer, modelo, tamano y cuántas cajas entran '
      + '(cap_c40 de 40×30, cap_c60 de 60×40). La foto se sube desde la pantalla.',
    inputSchema: {
      type: 'object',
      properties: { nombre: { type: 'string' }, modelo: { type: 'string' }, tamano: { type: 'string' }, cap_c40: { type: 'number' }, cap_c60: { type: 'number' } },
      required: ['nombre'],
    },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'PUT', '/choferes/vehiculo', { body: a }),
  },
];
