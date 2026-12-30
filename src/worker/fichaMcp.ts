import { bocetosPorProducto, estadoArchivo, ultimoBoceto } from './bocetoRegla';
import type { Ctx, Env } from './env';
import { llamarApi, type Exec } from './mcpPuente';

// La ficha comercial extendida desde Claude (plan «todo el Hub desde Claude», 04/12/2026): referidos, grupos de empresas,
// bocetos, logos, notas de producto, clonar, editar en lote y archivar/restaurar. Por las rutas de la pantalla
// (mcpPuente.ts), con los mismos permisos: la ficha solo si el registro se ve, Ventas solo lo suyo, «Solo mira» no cambia
// nada, archivar y restaurar son de administradores y managers, las notas de producto las escriben Producción y los
// administradores. Lo que cambia un pedido (boceto aprobado, logo elegido) sale a ClickUp igual que desde la pantalla.
// Quedan en pantalla: subir archivos (bocetos, logos, fotos), quitar bocetos y logos, y borrar notas.

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

const TIPO = { type: 'string', enum: ['contact', 'company', 'deal', 'order'] };
const ID = { type: 'number' };
const tipoDe = (t: unknown) => String(t ?? 'company');

export const FICHA_TOOLS: Tool[] = [
  {
    name: 'propietarios_anteriores',
    description: 'Quiénes tuvieron un contacto o una empresa antes que su propietario de hoy (propiedad «Propietarios anteriores»): cada uno con cuántos días '
      + 'lo tuvo en total, desde y hasta cuándo y si sigue en Formas. Solo entran los que lo tuvieron al menos 30 días (sumando todas sus veces); los de menos '
      + 'van aparte en `de_paso` (errores o cambios corregidos). `sin_historial_previo`: vino de HubSpot y el primer tramo se cuenta desde su creación. '
      + 'Para buscar los registros que tuvo alguien antes usá search_records con { prop: "propietarios_anteriores", op: "in", values: [id del usuario] } '
      + '(no es el propietario: owner_id sigue siendo solo el de hoy). Se ve si se ve el registro.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { type: { type: 'string', enum: ['contact', 'company'] }, id: ID }, required: ['type', 'id'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', `/records/${a.type === 'contact' ? 'contact' : 'company'}/${Number(a.id)}/propietarios-anteriores`),
  },
  {
    name: 'referidos',
    description: 'Los referidos de una ficha: `recomendo` (a quiénes nos recomendó, en una empresa o un contacto), `lo_recomendo` (quién lo recomendó a él, con su '
      + 'negocio) y `sin_dato` (sus negocios que solo dicen origen «Referido», sin quién los recomendó: no hay que presentarlos como recomendados por alguien).',
    readOnly: true,
    inputSchema: { type: 'object', properties: { type: TIPO, id: ID }, required: ['type', 'id'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', `/records/${tipoDe(a.type)}/${Number(a.id)}/referidos`),
  },
  {
    name: 'cargar_referido',
    description: '«Agregar referido» desde la ficha de un cliente: referidor_id (la empresa o contacto que recomienda), y del recomendado nombre, '
      + 'empresa, contacto (mail o teléfono) y nota. Queda como negocio nuevo en el pipeline de quien lo tiene, como desde la pantalla.',
    inputSchema: {
      type: 'object',
      properties: { referidor_id: ID, nombre: { type: 'string' }, empresa: { type: 'string' }, contacto: { type: 'string' }, nota: { type: 'string' } },
      required: ['referidor_id'],
    },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', '/referidos', { body: a }),
  },
  {
    name: 'compras_empresa',
    description: 'Historial de compras de una empresa, como la tarjeta «Compras» de su ficha: `compras` (en los últimos 12 meses, en total, su mejor año, cuánto queda '
      + 'por recuperar y cuántos pedidos), `anios` (pedidos y US$ de cada año, desde 2017) y, si se mide junto con otras, los números del `grupo`. Los importes en US$ '
      + 'son sin IVA, cada compra al dólar MEP de su día; saldo_* va en pesos con IVA. Entre 2020 y marzo de 2023 se cuentan facturas, no pedidos; 2017 a 2019 es solo Corporate. '
      + 'Se actualiza cada mañana. Para buscar quién compraba mucho y dejó: search_records de empresas con sort "por_recuperar_usd" y direction "desc" (también se filtra por '
      + 'compra_12m_usd, pedidos_12m, compra_historica_usd, cantidad_de_compras y mejor_ano_usd). Una empresa de otra comercial no muestra estos importes.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { company_id: ID }, required: ['company_id'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', `/records/company/${Number(a.company_id)}/compras`),
  },
  {
    name: 'grupo_empresas',
    description: 'El grupo de una empresa (las sucursales o razones sociales que van juntas) y sus relacionadas. Con `registros` = deal u order, los '
      + 'negocios o pedidos de todo el grupo.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { company_id: ID, registros: { type: 'string', enum: ['deal', 'order'] } }, required: ['company_id'] },
    run: (a, ctx, env, _b, exec) => a.registros
      ? llamarApi(env, ctx, exec, 'GET', `/grupos/empresa/${Number(a.company_id)}/registros`, { query: { tipo: a.registros } })
      : llamarApi(env, ctx, exec, 'GET', `/grupos/empresa/${Number(a.company_id)}`),
  },
  {
    name: 'grupo_empresas_cambiar',
    description: 'Juntar dos empresas en un grupo o separarlas (accion junto o aparte, con `con` = la otra empresa), dejar de relacionarlas '
      + '(quitar), o renombrar el grupo (renombrar, con grupo_id y nombre).',
    inputSchema: {
      type: 'object',
      properties: { accion: { type: 'string', enum: ['junto', 'aparte', 'quitar', 'renombrar'] }, company_id: ID, con: ID, grupo_id: ID, nombre: { type: 'string' } },
      required: ['accion'],
    },
    run: (a, ctx, env, _b, exec) => {
      if (a.accion === 'renombrar') return llamarApi(env, ctx, exec, 'PATCH', `/grupos/${Number(a.grupo_id)}`, { body: { nombre: a.nombre } });
      if (a.accion === 'quitar') return llamarApi(env, ctx, exec, 'DELETE', `/grupos/empresa/${Number(a.company_id)}`, { body: { con: a.con } });
      return llamarApi(env, ctx, exec, 'PUT', `/grupos/empresa/${Number(a.company_id)}`, { body: { con: a.con, modo: a.accion } });
    },
  },
  {
    name: 'grupos_lista',
    description: 'La lista de grupos económicos que usa el tablero: cada razón social (CUIT y cómo vino escrita en Finnegans) con su empresa y, '
      + 'si está en un grupo «se mide junto», el grupo; y cada grupo con sus empresas. Con `buscar`, solo las filas que lo contienen.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { buscar: { type: 'string' } } },
    run: async (a, ctx, env, _b, exec) => {
      const l = await llamarApi(env, ctx, exec, 'GET', '/grupos/lista') as { razones: Array<Record<string, unknown>>; grupos: Array<{ nombre: string; empresas: Array<{ name: string }> }> };
      const q = String(a.buscar ?? '').trim().toLowerCase();
      if (!q) return l;
      const t = (x: unknown) => String(x ?? '').toLowerCase().includes(q);
      return { ...l, razones: l.razones.filter((z) => t(z.razon) || t(z.empresa) || t(z.grupo) || t(z.cuit)),
        grupos: l.grupos.filter((g) => t(g.nombre) || g.empresas.some((e) => t(e.name))) };
    },
  },
  {
    name: 'grupo_razon_social',
    description: 'Como el botón «cambiar grupo» del tablero: pasar una razón social (escrita como en Finnegans) al grupo de nombre `grupo` '
      + '(op asignar; si no hay grupo con ese nombre, se junta con la empresa de ese nombre), o sacarla de su grupo (op sacar; queda relacionada).',
    inputSchema: {
      type: 'object',
      properties: { razon: { type: 'string' }, op: { type: 'string', enum: ['asignar', 'sacar'] }, grupo: { type: 'string' } },
      required: ['razon', 'op'],
    },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', '/grupos/razon', { body: { razon: a.razon, op: a.op, grupo: a.grupo } }),
  },
  {
    name: 'bocetos',
    description: 'Los bocetos de un negocio o pedido (y, en un pedido, los de sus negocios), con estado (aprobado, como arrancan todos; para_aprobar si alguien vio que está mal), tipo y producto. '
      + 'cliente: espera (se le mandó y no contestó), mandar (versión nueva, falta mandársela), cambios (pidió cambios: cliente_dijo) o aprobado; vacío, no se le mandó para aprobar (bocetos_cliente). '
      + 'nota: qué cambió si repite otro. tiene_datos: se hizo con el Boceteador y se puede volver a abrir. Para ver, bajar o mandar uno, boceto_archivo y boceto_mandar con «boceto:<id>». Se suben desde la pantalla; para hacer o repetir uno, boceto_preparar.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { type: TIPO, id: ID }, required: ['type', 'id'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', `/records/${tipoDe(a.type)}/${Number(a.id)}/bocetos`),
  },
  {
    name: 'boceto_preparar',
    description: 'Prepara un boceto en un pedido o negocio y devuelve el `link` que lo abre con todo cargado. Con `repetir` (una clave de usados_antes o de un boceto del mismo '
      + 'registro, como «boceto:12»; tiene que ser PDF) abre «Repetir con cambios»: logo, medida y boceto quedan igual y cambian el PDV (sale del pedido), la cantidad y las '
      + 'observaciones. Sin `repetir`, abre el Boceteador para uno nuevo, con el producto traído de formas.shop por su código (fotos, medidas, color, material y área de '
      + 'impresión) y el logo que ese producto ya tiene elegido (logo_cambiar); con un solo producto no hace falta `producto`. NO lo guarda: el PDF se dibuja en el navegador, así que la persona abre el link, lo mira y toca '
      + '«Guardar en el pedido». producto: la clave de productos_logo_boceto; si dos productos comparten la clave (SKU genérico), «clave|nombre».',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: { type: TIPO, id: ID, repetir: { type: 'string' }, producto: { type: 'string' }, cantidad: { type: 'string', description: 'Como va en el boceto: «250 unidades»' },
        obs_producto: { type: 'string' }, obs_logo: { type: 'string' } },
      required: ['type', 'id'],
    },
    run: (a, ctx, env, _b, exec) => {
      const q = new URLSearchParams();
      for (const k of ['repetir', 'producto', 'cantidad', 'obs_producto', 'obs_logo']) if (a[k] != null && a[k] !== '') q.set(k, String(a[k]));
      return llamarApi(env, ctx, exec, 'GET', `/records/${tipoDe(a.type)}/${Number(a.id)}/boceteador?${q}`);
    },
  },
  {
    name: 'boceto_cambiar',
    description: 'Cambiar un boceto: estado (aprobado, como arrancan todos, o para_aprobar si está mal; si lo pasa Producción en un pedido, le avisa a la comercial), tipo (referencia o tecnico), producto '
      + 'y producto_nombre. Con `usar_en` (id de un pedido), lo usa en ese pedido.',
    inputSchema: {
      type: 'object',
      properties: { id: ID, estado: { type: 'string' }, tipo: { type: 'string' }, producto: { type: ['string', 'null'] }, producto_nombre: { type: ['string', 'null'] }, usar_en: ID },
      required: ['id'],
    },
    run: ({ id, usar_en, ...b }, ctx, env, _b, exec) => usar_en
      ? llamarApi(env, ctx, exec, 'POST', `/bocetos/${Number(id)}/usar`, { body: { order_id: usar_en, producto: b.producto, producto_nombre: b.producto_nombre } })
      : llamarApi(env, ctx, exec, 'PATCH', `/bocetos/${Number(id)}`, { body: b }),
  },
  {
    name: 'logos',
    description: 'Los logos de la empresa de una ficha (y de las de su grupo que se miden junto), con la marca de cada uno (`marca_id`, en `marcas`) y, en un negocio o pedido, cuál se eligió para cada producto y cuál se sugiere. Se suben desde la pantalla.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { type: TIPO, id: ID }, required: ['type', 'id'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', `/records/${tipoDe(a.type)}/${Number(a.id)}/logos`),
  },
  {
    name: 'productos_logo_boceto',
    description: 'Cada producto de un pedido (sin los servicios; una prenda con talles es un producto) con su foto y si ya tiene logo y boceto, '
      + 'como la lista de «Cargar en un producto» de la conversación: logo elegido, sugerido (no se eligió; la empresa tiene logos y logo_id es el primero que se sugiere), va_sin_logo (se entrega liso: no le falta nada) o falta; '
      + 'boceto aprobado, esperando_cliente (se le mandó y no contestó), para_aprobar, no_lleva (va sin logo) o falta (vale el último cargado; `bocetos` los trae todos). `producto` es la clave para logo_cambiar y boceto_cambiar; `tarea`, la de producto_foto. '
      + 'Una `foto` que empieza con /api/produccion/ la cargó alguien en el Hub para ese pedido.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { id: { type: 'number', description: 'Id del pedido' } }, required: ['id'] },
    run: async (a, ctx, env, _b, exec) => {
      const id = Number(a.id);
      // Primero los bocetos: si el pedido no se ve, el mismo «no» que en la pantalla, antes de leer los productos.
      const bocetos = await llamarApi(env, ctx, exec, 'GET', `/records/order/${id}/bocetos`);
      const [prods, logos] = await Promise.all([
        llamarApi(env, ctx, exec, 'GET', `/records/order/${id}/products`),
        llamarApi(env, ctx, exec, 'GET', `/records/order/${id}/logos`),
      ]);
      return { productos: logoYBocetoPorProducto(prods, bocetos, logos) };
    },
  },
  {
    name: 'producto_foto',
    description: 'Cambiar la foto de un producto de un pedido, como «Cambiar foto» al agrandarla: vale solo para ese producto en ese pedido, en todas las pantallas '
      + '(pedido, Producción, Cronograma, Depósito) y en los mails, y ninguna sincronización la pisa. `id`: el pedido; `tarea`: la del producto en productos_logo_boceto '
      + '(null = el pedido todavía no tiene PDV y no se puede); la imagen, en `base64` con `tipo` o en `url` https (JPG, PNG, WebP, GIF o HEIC, hasta 5 MB). Con '
      + '`original: true` borra la cargada y vuelve a la de siempre. En una prenda con talles cambia la de todos. Quien ve el pedido y no es de solo lectura.',
    inputSchema: {
      type: 'object',
      properties: { id: ID, tarea: { type: 'string' }, base64: { type: 'string' }, tipo: { type: 'string', enum: ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic'] },
        url: { type: 'string' }, original: { type: 'boolean' } },
      required: ['id', 'tarea'],
    },
    run: (a, ctx, env, _b, exec) => {
      const ruta = `/records/order/${Number(a.id)}/productos/${encodeURIComponent(String(a.tarea))}/foto`;
      return a.original ? llamarApi(env, ctx, exec, 'DELETE', ruta) : llamarApi(env, ctx, exec, 'POST', ruta, { body: { base64: a.base64, tipo: a.tipo, url: a.url } });
    },
  },
  {
    name: 'logo_cambiar',
    description: 'Elegir el logo de un producto de un negocio o pedido (type, id, producto, logo_id; null = ninguno, queda pendiente), o decir que un producto de un pedido va sin logo '
      + '(sin_logo: true: se entrega liso al cliente, no lleva logo ni boceto; false: ahora lleva). Solo si la persona lo dijo: que falte el logo no alcanza. Si ya tiene un boceto cargado, hay que quitarlo antes. '
      + 'producto: la clave de productos_logo_boceto; si dos productos la comparten (SKU genérico), también producto_nombre. O cambiar un logo de la empresa (logo_id con etiqueta, principal: true, o marca_id para pasarlo a una marca; null = a los generales; las marcas las da marcas_ver).',
    inputSchema: {
      type: 'object',
      properties: { type: TIPO, id: ID, producto: { type: 'string' }, producto_nombre: { type: 'string' }, sin_logo: { type: 'boolean' }, logo_id: { type: ['number', 'null'] }, etiqueta: { type: ['string', 'null'] }, principal: { type: 'boolean' }, marca_id: { type: ['number', 'null'] } },
    },
    run: (a, ctx, env, _b, exec) => a.sin_logo !== undefined
      ? llamarApi(env, ctx, exec, 'PUT', `/records/${tipoDe(a.type)}/${Number(a.id)}/sin-logo`, { body: { producto: a.producto, producto_nombre: a.producto_nombre, sin_logo: a.sin_logo } })
      : a.producto
      ? llamarApi(env, ctx, exec, 'PUT', `/records/${tipoDe(a.type)}/${Number(a.id)}/logos/producto`, { body: { producto: a.producto, producto_nombre: a.producto_nombre, logo_id: a.logo_id ?? null } })
      : llamarApi(env, ctx, exec, 'PATCH', `/logos/${Number(a.logo_id)}`, { body: { etiqueta: a.etiqueta, principal: a.principal, marca_id: a.marca_id } }),
  },
  {
    name: 'notas_de_producto',
    description: 'Lo que pasó con productos de importador (notas atadas al SKU: serigrafía, bordado, calidad…, con gravedad info, ojo o no). Con '
      + '`sku`, la ficha del producto con sus notas; si no, los productos con notas (filtros q, tipo, gravedad, archivadas). Con `vendidos`, los '
      + 'productos vendidos (totales, sin clientes ni precios).',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: { sku: { type: 'string' }, q: { type: 'string' }, tipo: { type: 'string' }, gravedad: { type: 'string' }, archivadas: { type: 'boolean' }, vendidos: { type: 'boolean' }, orden: { type: 'string' } },
    },
    run: (a, ctx, env, _b, exec) => a.sku ? llamarApi(env, ctx, exec, 'GET', `/productos/sku/${encodeURIComponent(a.sku)}`)
      : a.vendidos ? llamarApi(env, ctx, exec, 'GET', '/productos/vendidos', { query: { q: a.q, orden: a.orden } })
        : llamarApi(env, ctx, exec, 'GET', '/productos/notas', { query: { q: a.q, tipo: a.tipo, gravedad: a.gravedad, archivadas: a.archivadas ? '1' : undefined } }),
  },
  {
    name: 'nota_de_producto',
    description: 'Escribir una nota de producto (Producción y administradores): sku, texto, tipo (serigrafia, bordado, laser, tampografia, '
      + 'sublimacion, calidad, tinta, otro), gravedad (info, ojo, no), todos_colores, record_id y task_id. Con `id`, la cambia (el texto, solo '
      + 'quien la escribió o un administrador) o la archiva (archivada: true). Las fotos se suben desde la pantalla.',
    inputSchema: {
      type: 'object',
      properties: {
        id: ID, sku: { type: 'string' }, texto: { type: 'string' }, tipo: { type: 'string' }, gravedad: { type: 'string' },
        todos_colores: { type: 'boolean' }, record_id: ID, task_id: { type: 'string' }, producto: { type: 'string' }, archivada: { type: 'boolean' },
      },
    },
    run: ({ id, sku, ...b }, ctx, env, _b, exec) => id
      ? llamarApi(env, ctx, exec, 'PATCH', `/productos/notas/${Number(id)}`, { body: b })
      : llamarApi(env, ctx, exec, 'POST', `/productos/sku/${encodeURIComponent(String(sku ?? ''))}/notas`, { body: b }),
  },
  {
    name: 'clonar_registro',
    description: 'Clonar un negocio, pedido, empresa o contacto (como «Clonar» de la ficha): mismos datos y asociaciones con contactos y empresas; '
      + 'un negocio vuelve a la primera etapa abierta, sin fecha ni motivo de cierre. Un pedido no se clona: los pedidos vienen de Finnegans '
      + '(salvo con la llave «Crear pedidos a mano» prendida, y entonces solo un administrador).',
    inputSchema: { type: 'object', properties: { type: TIPO, id: ID }, required: ['type', 'id'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', `/records/${tipoDe(a.type)}/${Number(a.id)}/clone`),
  },
  {
    name: 'editar_en_lote',
    description: 'Lo mismo que la selección de la lista: hasta 200 registros de un tipo por vez, para cambiarles propiedades (props) o crearles '
      + 'una tarea a cada uno (task: subject con {nombre}, due_at, task_type, priority, body, owner record|me). Cada uno pasa por los mismos '
      + 'permisos que de a uno; devuelve cuántos se cambiaron y cuáles no, con el motivo.',
    inputSchema: {
      type: 'object',
      properties: { type: TIPO, ids: { type: 'array', items: { type: 'number' } }, props: { type: 'object' }, task: { type: 'object' } },
      required: ['type', 'ids'],
    },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', `/records/${tipoDe(a.type)}/batch`, { body: { ids: a.ids, props: a.props, task: a.task } }),
  },
  {
    name: 'archivar_registro',
    description: 'Borrar (archivar) un registro: lo saca de las listas y se puede restaurar (restaurar: true). Administradores y managers, cualquiera; '
      + 'el resto, los negocios y pedidos que creó, salvo que el pedido (o un pedido del negocio) ya tenga factura, PDV en Producción o datos de '
      + 'Finnegans: ahí devuelve el motivo y qué hacer (combinarlo con el otro o pedírselo a un administrador). Restaurar: quien lo creó o un admin.',
    inputSchema: { type: 'object', properties: { type: TIPO, id: ID, restaurar: { type: 'boolean' } }, required: ['type', 'id'] },
    run: (a, ctx, env, _b, exec) => a.restaurar
      ? llamarApi(env, ctx, exec, 'POST', `/records/${tipoDe(a.type)}/${Number(a.id)}/restore`)
      : llamarApi(env, ctx, exec, 'DELETE', `/records/${tipoDe(a.type)}/${Number(a.id)}`),
  },
];

// Lo de la herramienta productos_logo_boceto, igual que la lista de CargarAdjunto.tsx (productosParaElegir de web/src/talles.ts
// y estadoArchivos): un producto por grupo de talles, sin servicios; el boceto o logo guardado en cualquiera de sus talles
// es del producto.
type Renglon = { code: string | null; name: string; tipo?: string | null; grupo?: string | null; image_url?: string | null; clickup_task?: string | null; sin_logo?: boolean };
type LogoRes = { sugerido_id?: number | null; logos: Array<{ id: number; etiqueta: string | null; nombre: string; principal: number; curvas: string }>; elegidos: Array<{ producto: string; logo_id: number }> };
type BocetoRes = { bocetos: Array<{ id: number; producto: string | null; producto_nombre?: string | null; estado: string; cliente?: string | null; tipo: string; version: number }> };
export function logoYBocetoPorProducto(prods: { items?: Renglon[]; grupos?: Record<string, { nombre: string }> | null }, bocetos: BocetoRes, logos: LogoRes) {
  const lista: Array<{ producto: string; nombre: string; foto: string | null; tarea: string | null; claves: string[]; liso: boolean }> = [];
  const deGrupo = new Map<string, (typeof lista)[number]>();
  for (const it of prods.items ?? []) {
    const g = it.grupo ? prods.grupos?.[it.grupo] : undefined;
    const clave = it.code || it.name;
    const ya = g ? deGrupo.get(it.grupo!) : undefined;
    if (ya) { ya.claves.push(clave); ya.foto ??= it.image_url ?? null; ya.tarea ??= it.clickup_task ?? null; continue; }
    if (!g && it.tipo === 'servicio') continue;
    const p = { producto: clave, nombre: g?.nombre ?? it.name, foto: it.image_url ?? null, tarea: it.clickup_task ?? null, claves: [clave], liso: !!it.sin_logo };
    if (g) deGrupo.set(it.grupo!, p);
    lista.push(p);
  }
  const nombre = (l: LogoRes['logos'][number]) => l.etiqueta || l.nombre.replace(/\.[a-z0-9]+$/i, '');
  const sugerido = logos.logos.find((l) => l.id === logos.sugerido_id) ?? logos.logos.find((l) => l.principal) ?? logos.logos[0] ?? null;
  const deCada = bocetosPorProducto(bocetos.bocetos, lista);
  return lista.map(({ claves, liso, ...p }, i) => {
    const bs = deCada[i];
    if (liso) return { ...p, logo: 'va_sin_logo', logo_id: null, logo_nombre: null, logo_curvas: null, boceto: 'no_lleva', bocetos: [] };
    const idElegido = logos.elegidos.find((e) => claves.includes(e.producto))?.logo_id;
    const elegido = idElegido ? logos.logos.find((l) => l.id === idElegido) ?? null : null;
    const logo = elegido ?? sugerido;
    return {
      ...p,
      logo: elegido ? 'elegido' : logo ? 'sugerido' : 'falta',
      logo_id: logo?.id ?? null, logo_nombre: logo ? nombre(logo) : null, logo_curvas: logo?.curvas ?? null,
      boceto: !bs.length ? 'falta' : estadoArchivo(ultimoBoceto(bs)!),
      bocetos: bs.map((b) => ({ id: b.id, estado: b.estado, cliente: b.cliente ?? null, tipo: b.tipo, version: b.version })),
    };
  });
}
