import type { Ctx, Env } from './env';
import { HttpError } from './env';
import { iconoBoceto, iconoBocetoPdv, sinBoceto, type Boceto, type BocetosSueltos, type IconoPdv } from './bocetoRegla';
import { llamarApi, type Exec } from './mcpPuente';

// Producción desde Claude (produccion.ts). Pasa por las mismas rutas que la pantalla (mcpPuente.ts), así que valen los
// mismos perfiles: Ventas y Marketing no tienen Producción; la editan Producción y los administradores, y solo en las
// unidades que ya se trabajan en el CRM (Configuración → Producción); el resto sigue en ClickUp y el cambio sale a ClickUp.
// Con la réplica a ClickUp apagada (produccion_config), todas las unidades se editan en el Hub y nada sale a ClickUp.

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

const BOCETO = { type: 'string', enum: ['aprobado', 'falta', 'no_lleva'], description: 'Cómo está el boceto, si el cambio de estado lo necesita.' };

export const PRODUCCION_TOOLS: Tool[] = [
  {
    name: 'produccion',
    description: 'El tablero de Producción: los PDV abiertos con sus artículos (estado, quién los tiene, cantidad, proveedor, impresor y fechas), las personas, '
      + 'las opciones de proveedor e impresor y los estados posibles. Un producto que Producción todavía no movió trae el estado del pedido en ventas: «pedido confirmado», '
      + '«pendiente de anticipo», «pendiente boceto digital» (en Corporate, «pendiente de boceto u oc») o «listo para producción», que es el que Producción tiene que tomar; al moverlo, el de Producción. '
      + 'En `estados`, los que tienen `de_ventas` no se eligen: los cambia ventas en el pedido. Filtros: `buscar` (texto en el PDV, el cliente o el artículo), `pedido` (id del pedido), '
      + '`unidades` (FORMAS SHOP, CORPORATE, NO ESTRÉS, MERCADO LIBRE; sin elegir, Formas Shop, Corporate y NoEstres, como al entrar a la pantalla), `creado_desde` y `creado_hasta` (AAAA-MM-DD: solo los PDV creados en ese rango, con la fecha de creación de la pantalla; sin rango, todas las fechas, como la pantalla por defecto), `entrega_desde` y `entrega_hasta` (AAAA-MM-DD: los PDV que se entregan en ese rango, por sus entregas reales, del PDV o de sus productos sin entregar, o si no tiene ninguna la pactada; como el botón «Entrega»), `cerrados` (también los entregados y anulados, todos los creados en ese rango; sin rango, todos), `eventos` (solo los PDV de pedidos que son evento), `beneficios` (solo los de Beneficios al personal, que traen `beneficio: true`; false: todos menos esos), `para_avanzar` (solo los nuevos sin tomar, como el botón «Nuevos sin tomar»), `con_mensajes` (solo los PDV cuyo pedido tiene mensajes, los de más discusión primero, como el botón «Con mensajes»), `limite` de PDV (default 30). '
      + '`comercial` (id de usuario: los PDV de los pedidos de esa persona; es el dueño del pedido, `owner_id`, el «Comercial» de la pantalla y el «Propietario» de Pedidos), '
      + '`asignado` (id de usuario: los PDV con algo asignado a esa persona de Producción, `asignados_todos`, que son ids de `personas`). '
      + 'Un artículo con `quitado_fin` (fecha) es uno cuyo producto se sacó del pedido en Finnegans: se resuelve con produccion_quitado_finnegans. '
      + 'Un artículo con `generico` ({ sku, tipo, color }) es un SKU genérico de Finnegans («Producción simple», «Desarrollo», «Importación»): su nombre es lo que '
      + 'la vendedora escribió en el renglón del pedido; con `sin_detalle` el renglón no decía qué producto es y se le pone nombre con produccion_subarticulo (renombrar). '
      + 'Uno con `cantidad_fin` (número) es uno cuya cantidad cambió en Finnegans cuando ya había arrancado: `cantidad` sigue siendo la de antes; se resuelve con produccion_cantidad_finnegans. '
      + '`proveedor_sku` es el SKU por el que el Hub completó solo el proveedor (ZEC Zecat, IMP Promoproductos, CDO Stocksur, ZOM Irion, NFM Nuevas Formas, XTR X-Trade, MYA Maya); null si lo eligió una persona. '
      + 'Cada PDV trae `evento` (true si el pedido es un evento: el dato clave que Producción ve marcado con «★ Evento»), '
      + '`para_avanzar` (true si el comercial lo pasó a «Listo para producción» y Producción todavía no movió ningún producto: la etiqueta «Para avanzar» de la pantalla; '
      + 'deja de serlo cuando un producto pasa a otro estado, asignarse no alcanza), `listo_desde` (desde cuándo espera) y `mensajes` (el «💬 N» de la pantalla: `total`, `conversacion`, `interno` y `ultimo`, la fecha del último; '
      + 'el chat interno solo se cuenta para Producción, Logística, Depósito y admin; sin mensajes, null). Los listos para avanzar vienen primero. '
      + '`sin_logo: true` en un artículo: se entrega liso al cliente («Va sin logo»), no le falta logo ni boceto. Que falte el logo no quiere decir que vaya sin logo. '
      + 'Cada artículo trae `boceto`, aparte del estado: falta, para_aprobar (el último cargado en el pedido está mal y hay que corregirlo), esperando_cliente (se le mandó al cliente y todavía no lo aprobó), aprobado (así arranca todo boceto que se carga), no_lleva, sin_dato (ya está en el impresor y nadie dijo nada) '
      + 'o null (todavía no importa); con `boceto_por` si lo marcó alguien en Producción. Un producto puede avanzar sin boceto; `sin_boceto: true` deja solo los que no lo tienen aprobado. Se marca con produccion_boceto. '
      + '`boceto_id` es el último boceto cargado de ese producto (con él, el iconito del producto va verde). `bocetos_sin_asignar` del PDV (null si no hay) son los que nadie asignó a un producto: `bocetos` (ids, los del pedido) y '
      + '`conversacion` (adjuntos mandados por la conversación con «boceto» en el nombre); un producto sin `boceto_id` en un PDV que los tiene lleva el iconito naranja. `bocetos_pdv` es el iconito de la fila del PDV: `icono` asignado (verde: a ningún producto le falta, porque tiene boceto, va sin logo, no lleva o está aprobado a mano), sin_asignar (naranja: a alguno le falta, o a todos y hay sin asignar) o falta (rojo: no hay ningún boceto, ni asignado ni cargado); `con` de `de` productos resueltos, sin contar anulados ni los que ya se produjeron sin boceto; null si no queda ninguno por contar. Los rojos se filtran con `sin_ningun_boceto`; se resuelven cargando el boceto o con produccion_boceto (`sin_logo`). Se ven con boceto_archivo («boceto:<id>» o «adjunto:<id>») y se asignan con '
      + 'boceto_cambiar (`producto`, la clave de productos_logo_boceto); los de la conversación, con cargar_usado_antes. '
      + '`oc` son las órdenes de compra de cada artículo (con `manual` si la vinculó una persona) y, en el PDV, `ocs_libres` las del pedido que no tiene ningún producto: se vinculan con produccion_oc. '
      + 'Con `agrupar: "estado_producto"` devuelve en cambio `grupos`: los productos por su estado (como el tablero «Agrupar por: Estado del producto»), '
      + 'y dentro de cada estado juntos los del mismo proveedor (pedido al proveedor, ingreso proveedor) o impresor (en control de depósito, en el impresor, '
      + 'impresión aprobada); cada producto dice su PDV, cliente, si es evento y «2 de 3» (cuántos productos tiene el PDV). `limite` cuenta productos (default 200). '
      + 'No está en Ventas ni Marketing.',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: { buscar: { type: 'string' }, pedido: { type: 'integer' }, unidades: { type: 'array', items: { type: 'string' } }, cerrados: { type: 'boolean' },
        creado_desde: { type: 'string', description: 'AAAA-MM-DD: PDV creados desde ese día.' }, creado_hasta: { type: 'string', description: 'AAAA-MM-DD: PDV creados hasta ese día.' }, eventos: { type: 'boolean', description: 'Solo los PDV de pedidos que son evento.' }, beneficios: { type: 'boolean', description: 'true: solo los pedidos de quienes trabajan en la empresa; false: sin ellos.' },
        con_mensajes: { type: 'boolean', description: 'Solo los PDV cuyo pedido tiene mensajes (conversación o, para el equipo, chat interno), los de más mensajes primero.' },
        fechas_estado: { type: 'boolean', description: 'Suma desde cuándo está cada artículo en su estado (estado_desde; null si no cambió desde noviembre de 2026) y el «Entregado el» del pedido (entregado_el).' },
        sin_boceto: { type: 'boolean', description: 'Solo los productos sin un boceto aprobado, en el estado que estén (falta, para_aprobar, esperando_cliente o sin_dato): el botón «Sin boceto».' },
        sin_ningun_boceto: { type: 'boolean', description: 'Solo los PDV sin ningún boceto, ni asignado ni cargado, y que no van sin logo (el iconito rojo de la fila del PDV).' },
        bocetos_sin_asignar: { type: 'boolean', description: 'Solo los productos sin boceto cuyo PDV tiene bocetos cargados sin asignar (el iconito naranja).' },
        para_avanzar: { type: 'boolean', description: 'Solo los PDV listos para avanzar, que Producción todavía no arrancó (pedido en «Listo para producción» y ningún producto movido de «pdv»).' },
        entrega_desde: { type: 'string', description: 'AAAA-MM-DD: PDV con entrega (real o, si no tiene, pactada) desde ese día.' }, entrega_hasta: { type: 'string', description: 'AAAA-MM-DD: PDV con entrega hasta ese día.' },
        comercial: { type: 'integer', description: 'id de usuario del comercial (dueño del pedido).' }, asignado: { type: 'integer', description: 'id de usuario de quien lo produce (asignado).' }, limite: { type: 'integer' },
        agrupar: { type: 'string', enum: ['pdv', 'estado_producto'], description: 'pdv (default): los PDV con sus artículos. estado_producto: los productos por estado y proveedor o impresor.' } },
    },
    run: async (a, ctx, env, _base, exec) => {
      const desde = typeof a.creado_desde === 'string' && a.creado_desde ? a.creado_desde : undefined;
      const hasta = typeof a.creado_hasta === 'string' && a.creado_hasta ? a.creado_hasta : undefined;
      const v = await llamarApi(env, ctx, exec, 'GET', '/produccion', { query: { unidades: Array.isArray(a.unidades) ? a.unidades.join(',') : undefined, cerrados: a.cerrados ? 1 : undefined,
        creado_desde: desde, creado_hasta: hasta, fechas_estado: a.fechas_estado ? 1 : undefined } });
      const texto = String(a.buscar ?? '').toLowerCase();
      let pdvs: Array<Record<string, unknown>> = ((v.pdvs ?? []) as PdvMcp[]).map((p) => ({ ...p, bocetos_pdv: iconoBocetoPdv(p.articulos, p.bocetos_sin_asignar) }));
      if (a.pedido != null) pdvs = pdvs.filter((p) => Number(p.record_id) === Number(a.pedido));
      if (texto) pdvs = pdvs.filter((p) => JSON.stringify(p).toLowerCase().includes(texto));
      if (a.eventos) pdvs = pdvs.filter((p) => p.evento === true);
      if (typeof a.beneficios === 'boolean') pdvs = pdvs.filter((p) => !!p.beneficio === a.beneficios);
      if (a.para_avanzar) pdvs = pdvs.filter((p) => p.para_avanzar === true);
      if (a.sin_boceto) pdvs = pdvs.map((p) => ({ ...p, articulos: ((p.articulos ?? []) as Array<{ boceto?: Boceto | null }>).filter((x) => sinBoceto(x.boceto)) })).filter((p) => p.articulos.length);
      if (a.sin_ningun_boceto) pdvs = pdvs.filter((p) => (p.bocetos_pdv as IconoPdv | null)?.icono === 'falta');
      if (a.bocetos_sin_asignar) pdvs = pdvs.map((p) => ({ ...p, articulos: ((p.articulos ?? []) as ArtMcp[]).filter((x) => iconoBoceto(x, p.bocetos_sin_asignar as BocetosSueltos | null) === 'sin_asignar') })).filter((p) => p.articulos.length);
      const charla = (p: Record<string, unknown>) => Number((p.mensajes as { total?: number } | null)?.total ?? 0);
      if (a.con_mensajes) pdvs = pdvs.filter((p) => charla(p) > 0);
      if (a.comercial != null) pdvs = pdvs.filter((p) => Number(p.owner_id) === Number(a.comercial));
      if (a.asignado != null) {
        const quien = ((v.personas ?? []) as Array<{ clickup_id: number; user_id: number | null }>).find((x) => Number(x.user_id) === Number(a.asignado))?.clickup_id;
        pdvs = pdvs.filter((p) => quien != null && Array.isArray(p.asignados_todos) && (p.asignados_todos as number[]).includes(quien));
      }
      // La creación filtra también los abiertos, como el botón «Creado» de la pantalla.
      if (desde) pdvs = pdvs.filter((p) => typeof p.creado === 'string' && p.creado >= desde);
      if (hasta) pdvs = pdvs.filter((p) => typeof p.creado === 'string' && p.creado <= hasta);
      // La entrega: la real del PDV o, si no tiene, la pactada (botón «Entrega» de la pantalla).
      // Las reales (del PDV y de sus productos sin entregar) o, si no tiene ninguna, la pactada: alguna en el rango.
      const ed = typeof a.entrega_desde === 'string' && a.entrega_desde ? a.entrega_desde : null;
      const eh = typeof a.entrega_hasta === 'string' && a.entrega_hasta ? a.entrega_hasta : null;
      if (ed || eh) {
        const fechas = (p: Record<string, unknown>) => {
          const arts = (Array.isArray(p.articulos) ? p.articulos : []) as Array<{ estado: string; entrega_real: string | null }>;
          const reales = [p.entrega_real as string | null, ...arts.filter((x) => !['entregados', 'anulado'].includes(x.estado)).map((x) => x.entrega_real)].filter((x): x is string => !!x);
          return reales.length ? reales : typeof p.entrega_prometida === 'string' ? [p.entrega_prometida.slice(0, 10)] : [];
        };
        pdvs = pdvs.filter((p) => fechas(p).some((e) => (!ed || e >= ed) && (!eh || e <= eh)));
      }
      if (a.agrupar === 'estado_producto') {
        const limite = Math.min(Math.max(Number(a.limite) || 200, 1), 1000);
        return { estados: v.estados, ...porEstadoDeProducto(pdvs as unknown as PdvMcp[], v.opciones ?? [], v.estados ?? [], limite) };
      }
      const limite = Math.min(Math.max(Number(a.limite) || 30, 1), 200);
      // Los listos para avanzar, primero (los que esperan hace más, antes), como en la pantalla.
      pdvs = [...pdvs.filter((p) => p.para_avanzar === true).sort((x, y) => String(x.listo_desde ?? '').localeCompare(String(y.listo_desde ?? ''))), ...pdvs.filter((p) => p.para_avanzar !== true)];
      // «Con mensajes»: los de más discusión primero (como el botón de la pantalla).
      if (a.con_mensajes) pdvs.sort((x, y) => charla(y) - charla(x));
      return { ...v, total: pdvs.length, para_avanzar: pdvs.filter((p) => p.para_avanzar === true).length, pdvs: pdvs.slice(0, limite) };
    },
  },
  {
    name: 'produccion_editar',
    description: 'Cambia un artículo (o el PDV) en Producción, como en el tablero; el cambio sale a ClickUp. Cambiar entrega_real actualiza la «Fecha real de entrega» del pedido, la deja en su historial y le avisa al comercial y su back office (vuelve en entrega_real). `tarea`: el task_id del artículo (de la herramienta produccion). '
      + 'campo: estado (uno de los estados del tablero, salvo los que tienen `de_ventas`; «listo para producción» sirve para volver atrás un producto que se movió), asignados (lista de ids de personas del tablero), proveedor o impresor (option_id; uno nuevo se agrega antes con produccion_agregar_opcion), cantidad_controlada, '
      + 'o una fecha (ingreso_proveedor, retiro_proveedor, egreso_impresor, retiro_impresor, ingreso_impresor o entrega_real; AAAA-MM-DD o null). La entrega_real del PDV se calcula sola: es la más alta de sus artículos sin entregar. Se cambia en cada artículo; en el PDV solo si tiene un único producto (`entrega_editable` en la herramienta produccion), y va a ese producto. '
      + 'Con `tareas` (lista) cambia todos los talles de un producto a la vez. '
      + 'Al pasar un producto a «impresión aprobada» (o «articulo con logo») sin un boceto aprobado, el Hub pide decir cómo está: preguntáselo a la persona y mandá `boceto` (aprobado, no_lleva o falta: pasarlo igual). '
      + 'Al sacarlo de «boceto pendiente» para que siga, `boceto` dice si ya está; sin decirlo queda que falta. '
      + 'En un artículo desglosado (`piezas`), el cambio va a todas sus piezas; si tienen datos distintos, el Hub contesta cuál tiene cada una: mostráselo a la persona y, si acepta, mandá `pisar_piezas: true`. Para una sola, usá la `tarea` de esa pieza. Solo Producción y administradores.',
    inputSchema: {
      type: 'object',
      properties: { tarea: { type: 'string' }, tareas: { type: 'array', items: { type: 'string' } }, campo: { type: 'string' }, valor: {}, boceto: BOCETO, pisar_piezas: { type: 'boolean', description: 'La persona ya aceptó cambiar todas las piezas aunque tengan datos distintos.' } },
      required: ['campo'],
    },
    run: (a, ctx, env, _base, exec) => {
      if (Array.isArray(a.tareas) && a.tareas.length) return llamarApi(env, ctx, exec, 'PATCH', '/produccion/grupo', { body: { tareas: a.tareas, campo: a.campo, valor: a.valor ?? null, boceto: a.boceto } });
      if (!a.tarea) throw new HttpError(400, 'Falta `tarea` (o `tareas` para todos los talles de un producto).');
      return llamarApi(env, ctx, exec, 'PATCH', `/produccion/${encodeURIComponent(String(a.tarea))}`, { body: { campo: a.campo, valor: a.valor ?? null, boceto: a.boceto, pisar_piezas: a.pisar_piezas === true } });
    },
  },
  {
    name: 'produccion_editar_lote',
    description: 'Editar en lote en Producción (como seleccionar varios renglones en la tabla y usar la barra de abajo): el mismo cambio en varios artículos, de uno o de varios PDV, hasta 300 por vez. '
      + '`tareas`: task_id de artículos y/o de PDV (de la herramienta produccion). Un PDV suma sus artículos abiertos (`con_articulos: false` para no sumarlos) y, en asignados, se cambia él también. En entrega_real la fecha va a sus artículos y la del PDV se calcula sola (la más alta). '
      + '`campo`: estado, asignados, proveedor, impresor o una fecha (entrega_real, ingreso_proveedor, retiro_proveedor, egreso_impresor, retiro_impresor, ingreso_impresor); `valor` como en produccion_editar (una fecha en null la borra). '
      + 'En asignados, `modo`: reemplazar (default: quedan esas personas), sumar o sacar (sobre las que ya tiene cada uno). '
      + 'Cada uno pasa por los mismos permisos, validaciones e historial que de a uno (otra unidad que se trabaja en ClickUp, un pedido anulado…). Un artículo desglosado en piezas pasa el cambio a todas las suyas que faltan entregar: '
      + 'devuelve `cambiados`, `fallas` (cuáles no, con el motivo; el resto queda cambiado) y cómo quedaron los PDV. Cambiar entrega_real actualiza la «Fecha real de entrega» de los pedidos y avisa como de a uno. '
      + 'Solo Producción y administradores.',
    inputSchema: {
      type: 'object',
      properties: { tareas: { type: 'array', items: { type: 'string' } }, campo: { type: 'string' }, valor: {},
        modo: { type: 'string', enum: ['reemplazar', 'sumar', 'sacar'], description: 'Solo asignados.' },
        con_articulos: { type: 'boolean', description: 'Un PDV de la lista suma sus artículos abiertos (default true).' }, boceto: BOCETO },
      required: ['tareas', 'campo'],
    },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/produccion/lote', { body: { tareas: a.tareas, campo: a.campo, valor: a.valor ?? null, modo: a.modo, con_articulos: a.con_articulos, boceto: a.boceto } }),
  },
  {
    name: 'produccion_boceto',
    description: 'Dice cómo está el boceto de uno o varios productos de Producción, sin cambiar su estado (como tocar la marca del boceto en la tabla): `tareas` (task_id de artículos; en una prenda vale '
      + 'para todos sus talles y en un kit para sus piezas) y `boceto`: aprobado (aunque el archivo no esté cargado; si hay uno para aprobar o esperando al cliente en el pedido, lo aprueba), para_aprobar (el último cargado en el pedido está mal; tiene que haber uno), falta, no_lleva, sin_logo («Va sin logo»: se entrega liso; no lleva logo ni boceto, y no se puede si ya tiene un boceto cargado) o null (saca lo marcado y '
      + 'queda lo que digan los archivos). Con «falta», cuando el producto está en el impresor le llega un aviso a la comercial. Lo cargado en el pedido manda: con un boceto aprobado ahí no se puede marcar falta: si está mal, para_aprobar. Eso le avisa a la comercial; al cargar el corregido, queda aprobado solo. '
      + 'Devuelve `cambiados`, `fallas` y cómo quedaron los PDV. Solo Producción y administradores.',
    inputSchema: { type: 'object', properties: { tareas: { type: 'array', items: { type: 'string' } }, boceto: { type: ['string', 'null'], enum: ['aprobado', 'para_aprobar', 'falta', 'no_lleva', 'sin_logo', null] } }, required: ['tareas', 'boceto'] },
    run: (a, ctx, env, _base, exec) => {
      if (a.boceto === undefined) throw new HttpError(400, 'Falta `boceto`: aprobado, para_aprobar, falta, no_lleva, sin_logo o null.');
      return llamarApi(env, ctx, exec, 'POST', '/produccion/boceto', { body: { tareas: a.tareas, boceto: a.boceto } });
    },
  },
  {
    name: 'produccion_oc',
    description: 'Vincula a mano una orden de compra a un producto de Producción, o la saca (como «Elegir OC» en la columna OC de la tabla). Sirve para las que no se atan solas porque el artículo es genérico. '
      + '`tarea`: el task_id del artículo (en una prenda vale para todos sus talles). `oc`: su `ie` o su número («OC 12» o «12»), de `ocs_libres` del PDV en la herramienta produccion: solo las de ese pedido que no tiene ningún producto. '
      + '`accion`: vincular (default) o sacar. Un producto puede llevar varias, de a una por llamada. La que ata Finnegans sola no se cambia, y a un producto que ya la tiene no se le suman otras. '
      + 'No escribe nada en Finnegans ni cambia costos, estado ni proveedor. Queda en la conversación del pedido. Si hay más de una posible, preguntale a la persona cuál es. Solo Producción y administradores.',
    inputSchema: { type: 'object', properties: { tarea: { type: 'string' }, oc: { type: 'string' }, accion: { type: 'string', enum: ['vincular', 'sacar'] } }, required: ['tarea', 'oc'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/produccion/oc', { body: { tareas: [a.tarea], oc: a.oc, accion: a.accion } }),
  },
  {
    name: 'produccion_avisos_boceto',
    description: 'El aviso a las comerciales (y su back office) de los productos que ya están en el impresor y Producción marcó que les falta el boceto (administradores): campanita y, a quien tiene '
      + '«Avisos por mail», mail. Una vez por producto. Sale solo cada 10 minutos; esto lo manda ya (cuidado: avisa a gente de verdad). Devuelve cuántos pedidos y avisos.',
    inputSchema: { type: 'object', properties: {} },
    run: (_a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/produccion/avisos-boceto', { body: {} }),
  },
  {
    name: 'produccion_agregar_pieza',
    description: 'Desglosa un artículo en sus piezas (por ejemplo «Bolígrafo» y «Caja»), o le suma piezas a uno ya desglosado: `kit` es el task_id del artículo y `nombres`, las piezas. '
      + 'La primera vez van todas juntas, dos como mínimo, también la principal: el artículo queda como el resumen de ellas y no es una pieza más. '
      + 'Cada pieza arranca con las fechas, el proveedor, el impresor, el estado, los asignados y la cantidad que ya tenía el artículo, y queda debajo de él, con `de` = kit. Para renombrarla, ponerle foto o borrarla: produccion_subarticulo. Solo Producción y administradores.',
    inputSchema: { type: 'object', properties: { kit: { type: 'string' }, nombres: { type: 'array', items: { type: 'string' }, description: 'Los nombres de las piezas: dos o más la primera vez.' },
      nombre: { type: 'string', description: 'Una sola, para sumarla a un artículo ya desglosado.' } }, required: ['kit'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', `/produccion/${encodeURIComponent(String(a.kit))}/piezas`, { body: a.nombres !== undefined ? { nombres: a.nombres } : { nombre: a.nombre } }),
  },
  {
    name: 'produccion_subarticulo',
    description: 'Edita un subartículo que Producción creó desde otro artículo (una pieza de un kit, con `de` en la herramienta produccion), como el botón «Editar» '
      + 'debajo de su nombre: `accion` "renombrar" (con `nombre`), "foto" (con `base64` y `tipo`, o `url` https de la imagen; JPG, PNG, WebP, GIF o HEIC hasta 5 MB; '
      + 'reemplaza la que tenga), "sacar_foto" o "borrar" (lo borra del PDV; los datos del kit se recalculan con las piezas que quedan, y sin ninguna el artículo vuelve a editarse solo, con lo último que tenían). `tarea`: el task_id del subartículo. '
      + 'Un artículo genérico del pedido (en la herramienta produccion viene con `generico`: SKU genérico de Finnegans) solo se renombra, con `accion` "renombrar": '
      + 'se escribe qué producto es, sobre todo si viene con `sin_detalle` (el renglón de Finnegans no lo decía). '
      + 'Los demás artículos que vienen del pedido no se cambian así. Solo Producción y administradores, en las unidades que se editan desde el Hub. Devuelve cómo quedó el PDV.',
    inputSchema: {
      type: 'object',
      properties: {
        tarea: { type: 'string' }, accion: { type: 'string', enum: ['renombrar', 'foto', 'sacar_foto', 'borrar'] }, nombre: { type: 'string' },
        base64: { type: 'string' }, tipo: { type: 'string', enum: ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic'] }, url: { type: 'string' },
      },
      required: ['tarea', 'accion'],
    },
    run: (a, ctx, env, _base, exec) => {
      const t = encodeURIComponent(String(a.tarea));
      switch (a.accion) {
        case 'renombrar': return llamarApi(env, ctx, exec, 'PATCH', `/produccion/${t}/pieza`, { body: { nombre: a.nombre } });
        case 'borrar': return llamarApi(env, ctx, exec, 'DELETE', `/produccion/${t}/pieza`);
        case 'foto': return llamarApi(env, ctx, exec, 'POST', `/produccion/${t}/foto`, { body: { base64: a.base64, tipo: a.tipo, url: a.url } });
        case 'sacar_foto': return llamarApi(env, ctx, exec, 'DELETE', `/produccion/${t}/foto`);
        default: throw new HttpError(400, '`accion`: renombrar, foto, sacar_foto o borrar.');
      }
    },
  },
  {
    name: 'produccion_quitado_finnegans',
    description: 'Resuelve un artículo marcado «Quitado en Finnegans» (en la herramienta produccion viene con `quitado_fin`: su producto se sacó del pedido '
      + 'de venta en Finnegans después de armado el PDV). `accion` "anular" lo pasa a anulado (deja de contar en el PDV y en el pedido; la marca queda para saber '
      + 'por qué) y "mantener" saca la marca y lo deja como está (por ejemplo, si el producto sigue en el pedido con otro renglón). Lo que no había arrancado y no '
      + 'tenía proveedor, impresor, OC ni NP ya lo anula el Hub solo. Los productos que se suman en Finnegans entran solos como artículos nuevos del PDV. '
      + 'Antes de anular algo con proveedor u OC, confirmalo con quien pidió. `tarea`: task_id del artículo. Solo Producción y administradores. Devuelve cómo quedó el PDV.',
    inputSchema: { type: 'object', properties: { tarea: { type: 'string' }, accion: { type: 'string', enum: ['anular', 'mantener'] } }, required: ['tarea', 'accion'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', `/produccion/${encodeURIComponent(String(a.tarea))}/quitado-finnegans`, { body: { accion: a.accion } }),
  },
  {
    name: 'produccion_cantidad_finnegans',
    description: 'Resuelve un artículo cuya cantidad cambió en Finnegans cuando ya había arrancado (en la herramienta produccion viene con `cantidad_fin`, la nueva; '
      + '`cantidad` sigue siendo la de antes). `accion` "usar" pasa la cantidad a la nueva y "mantener" deja la de antes; en los dos casos se va la marca. '
      + 'Si el artículo no había arrancado (sin proveedor, impresor, OC ni NP y sin que Producción lo moviera), el Hub ya tomó la cantidad nueva solo. '
      + 'Antes de cambiar la cantidad de algo con proveedor u OC, confirmalo con quien pidió. `tarea`: task_id del artículo. Solo Producción y administradores. Devuelve cómo quedó el PDV.',
    inputSchema: { type: 'object', properties: { tarea: { type: 'string' }, accion: { type: 'string', enum: ['usar', 'mantener'] } }, required: ['tarea', 'accion'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', `/produccion/${encodeURIComponent(String(a.tarea))}/cantidad-finnegans`, { body: { accion: a.accion } }),
  },
  {
    name: 'produccion_agregar_opcion',
    description: 'Agrega un proveedor o un impresor nuevo a la lista de Producción (como escribirlo en el desplegable del tablero y tocar «Agregar»): '
      + 'queda como opción para todos y atado a su empresa del CRM (la proveedora que ya está o una nueva, tipo de relación «Proveedor»). '
      + 'Si ya hay uno con ese nombre, devuelve ese sin repetirlo (`nueva: false`). Devuelve `opcion.option_id`, que se usa en produccion_editar. '
      + 'Antes buscá la empresa con produccion_buscar_empresa: si ya está en el CRM (aunque sea cliente), pasá su id en `company_id` y la opción queda atada a ella '
      + '(con su nombre; la empresa suma la marca Proveedor o Impresor y sigue siendo cliente). Sin `company_id`, `nombre` es obligatorio. '
      + 'Solo con la réplica a ClickUp apagada (con la réplica prendida se agrega en ClickUp). Solo Producción y administradores.',
    inputSchema: { type: 'object', properties: { campo: { type: 'string', enum: ['proveedor', 'impresor'] }, nombre: { type: 'string' }, company_id: { type: 'integer' } }, required: ['campo'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/produccion/opciones', { body: { campo: a.campo, nombre: a.nombre, company_id: a.company_id } }),
  },
  {
    name: 'produccion_buscar_empresa',
    description: 'Busca empresas del CRM para elegir al agregar un proveedor o impresor (como el buscador de «Agregar» en Producción): todas, también los clientes, '
      + 'por nombre (sin tildes ni forma societaria) o por CUIT. Devuelve solo id, nombre, CUIT, relación (cliente, proveedor, impresor…), en_produccion '
      + '(si ya es proveedor y/o impresor de la lista) e igual (mismo nombre). Usá el id en produccion_agregar_opcion. Solo Producción y administradores.',
    inputSchema: { type: 'object', properties: { q: { type: 'string', description: 'Nombre o CUIT' } }, required: ['q'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/produccion/opciones/empresas', { query: { q: String(a.q ?? '') } }),
  },
  {
    name: 'produccion_opciones',
    description: 'Los proveedores e impresores de los desplegables de Producción: `opciones` (campo, option_id, nombre —el de su empresa del CRM si está atado—, '
      + 'empresa con company_id, `mail_produccion`: el «Mail para Producción» de la empresa, `mail`: a dónde va el mail al impresor —ese o, si no hay, el de su contacto o la empresa—, '
      + '`usos`: en cuántos productos está, `abiertos`: cuántos de ellos sin entregar) y `repetidos`: grupos que parecen el mismo '
      + '(`misma_empresa`: atados a la misma empresa del CRM; `mismo_nombre`: mismo nombre sin S.A., signos ni espacios). Los ya combinados no salen. '
      + 'Para juntarlos, produccion_combinar_opciones. Cualquiera con Producción (no Ventas ni Marketing).',
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    run: (_a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/produccion/opciones'),
  },
  {
    name: 'produccion_mail_proveedor',
    description: 'Pone o cambia el «Mail para Producción» de un proveedor o impresor (`company_id`: su empresa, de produccion_opciones; `mail` vacío lo saca): '
      + 'es a dónde va el mail al impresor (produccion_mail_impresor). Como la columna «Mail» de la pantalla Proveedores e impresores. Solo Producción y administradores.',
    inputSchema: { type: 'object', properties: { company_id: { type: 'integer' }, mail: { type: 'string' } }, required: ['company_id', 'mail'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'PUT', '/produccion/opciones/mail', { body: { company_id: a.company_id, mail: a.mail } }),
  },
  {
    name: 'produccion_combinar_opciones',
    description: 'Combina proveedores o impresores repetidos de Producción en uno: los productos que tenían los de `de` (option_id) pasan al de `a`, '
      + 'y los de `de` salen de los desplegables (no se borran: quedan marcados como combinados en `a`). Sus empresas del CRM no se tocan: '
      + 'si son empresas distintas, combinalas aparte con merge_records. Devuelve `productos_movidos` y la lista nueva. Hasta 20 por vez. '
      + 'Solo con la réplica a ClickUp apagada. Solo Producción y administradores. Antes de combinar, confirmá con la persona cuáles.',
    inputSchema: { type: 'object', properties: { campo: { type: 'string', enum: ['proveedor', 'impresor'] }, de: { type: 'array', items: { type: 'string' } }, a: { type: 'string' } },
      required: ['campo', 'de', 'a'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/produccion/opciones/combinar', { body: { campo: a.campo, de: a.de, a: a.a } }),
  },
  {
    name: 'produccion_config',
    description: 'La configuración de Producción (solo para mirar): `replica_clickup` (apagada desde el 10/12/2026: el Hub es la fuente de Producción, '
      + 'lo editado queda solo en el Hub y el Hub arma los PDV de los pedidos nuevos), `hub_desde` (desde cuándo) y `unidades`. '
      + 'Ya no se cambia: el 18/12/2026 se sacó de la pantalla el botón «Qué se edita acá» porque ya no se usa ClickUp. Cualquiera con Producción.',
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    run: (_a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/produccion/config'),
  },
  {
    name: 'produccion_asignar',
    description: 'El responsable de Producción automático: apenas el PDV de un pedido entra a Producción («Ingreso de pedido», en cualquier etapa del pedido; antes del 21/12/2026 era al pasar a Listo), el PDV (y sus artículos abiertos sin nadie) '
      + 'queda asignado solo, una vez, a la persona de Producción de su unidad. Devuelve `por_unidad` (unidad → id de usuario; null = nadie), `desde` '
      + '(lo de antes no se tocó solo), `responsables` (quiénes se pueden elegir: perfil Producción con persona en el «Asignado»), '
      + '`sin_asignar` (PDV abiertos que siguen sin nadie; `anterior: true` = de antes de `desde`, se completan con '
      + 'produccion_asignar_completar) y `ultimas` (las últimas asignaciones automáticas; `ya_tenia` = el PDV ya tenía a alguien y no se tocó). '
      + 'Si después lo reasignan o le sacan la asignación, no se vuelve a pisar. Producción y administradores.',
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    run: (_a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/produccion/asignar'),
  },
  {
    name: 'produccion_asignar_guardar',
    description: 'Cambia a quién se asigna solo el PDV de cada unidad al entrar a Producción (como Configuración → Integraciones → «Producción: '
      + 'responsable automático»). `por_unidad`: { "FORMAS SHOP": id, "NO ESTRÉS": id, "MERCADO LIBRE": id, "CORPORATE": id } con ids de usuario '
      + 'de `responsables` (produccion_asignar); null = nadie. Solo cambia los próximos: lo ya asignado queda como está. Producción y administradores.',
    inputSchema: { type: 'object', properties: { por_unidad: { type: 'object', additionalProperties: { type: ['integer', 'null'] } } }, required: ['por_unidad'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'PUT', '/produccion/asignar', { body: { por_unidad: a.por_unidad } }),
  },
  {
    name: 'produccion_asignar_completar',
    description: 'Asigna ya a su responsable los PDV abiertos que siguen sin nadie, también los de antes de que existiera '
      + 'la asignación automática (`sin_asignar` de produccion_asignar). Los que ya tienen a alguien no se tocan. Solo administradores '
      + '(cambia muchos de una vez: pedir confirmación antes).',
    inputSchema: { type: 'object', properties: {} },
    run: (_a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/produccion/asignar/completar', { body: {} }),
  },
  {
    name: 'produccion_mail_impresor',
    description: 'Arma el mail al impresor de un artículo (`tarea`: su task_id), como la ventana «Mail al impresor»: los artículos abiertos del mismo PDV que van a ese impresor '
      + '(sin los que ya volvieron). Un subartículo (pieza de un kit) tiene su propio mail, solo con él; el de un artículo no incluye los subartículos. Devuelve `para` (el «Mail para Producción» '
      + 'del impresor o el de su contacto), `asunto`, `cuerpo`, `productos` (la lista con foto que va abajo; `boceto` y `logo` de cada uno van adjuntos, null = no tiene; `sin_aprobar` en el boceto: alguien lo pasó a «para aprobar» porque está mal, avisale al usuario; `mas_nuevo`: un boceto cargado después del que va, preguntale cuál), `opciones` (bocetos del pedido, logos de la empresa y archivos de la conversación, `interno` = del chat interno: no lo uses sin preguntar; para cargar con produccion_mail_impresor_archivo), `avisos`, `enviados` (si ya se mandó) y '
      + '`faltan`: si hay algo ahí (la fecha de retiro, una cantidad; las fechas, en `fechas`, se cargan con produccion_editar en `retiro_impresor`), `asunto` y `cuerpo` vienen vacíos y no se puede mandar hasta cargarlo. No manda nada: para mandarlo, produccion_mail_impresor_mandar. '
      + '`gmail_url` abre el mail en Gmail, sin fotos ni adjuntos. Solo Producción y administradores.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { tarea: { type: 'string' } }, required: ['tarea'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', `/produccion/${encodeURIComponent(String(a.tarea))}/borrador-impresor`),
  },
  {
    name: 'produccion_mail_impresor_archivo',
    description: 'Carga en uno o más productos del mail al impresor el boceto o el logo que les falta (o lo cambia), como «Con boceto y logo» de la ventana. `tarea`: la del mail; `como`: boceto o logo; `id`: uno de `opciones` de '
      + 'produccion_mail_impresor; `tareas`: la `tarea` de cada producto de `productos`. Queda cargado en el producto (el boceto, aprobado como todos, y es el que va la próxima vez; el logo, guardado en la empresa y elegido) aunque el mail no se mande. '
      + 'Devuelve `elegidos` (lo que quedó en cada uno, para `adjuntos` al mandar) y el mail armado de nuevo. No manda nada. Subir un archivo de la computadora, desde la pantalla. Solo Producción y administradores.',
    inputSchema: { type: 'object', properties: { tarea: { type: 'string' }, como: { type: 'string', enum: ['boceto', 'logo'] }, id: { type: 'string' }, tareas: { type: 'array', items: { type: 'string' } } }, required: ['tarea', 'como', 'id', 'tareas'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', `/produccion/${encodeURIComponent(String(a.tarea))}/mail-impresor/archivo`, { body: { como: a.como, id: a.id, tareas: a.tareas } }),
  },
  {
    name: 'produccion_mail_impresor_mandar',
    description: 'MANDA el mail al impresor desde la casilla de Gmail del usuario, con las fotos de los productos y el boceto y el logo de cada uno adjuntos. Sale a una persona de afuera y no se puede deshacer: antes, mostrale al usuario '
      + 'el mail de produccion_mail_impresor (para quién, asunto, texto, qué se adjunta, avisos y si ya se mandó) y esperá su OK. Si a un producto le falta el boceto o el logo no sale: preguntale si va con (produccion_mail_impresor_archivo) '
      + 'o sin. `sin_lo_que_falta: true` = lo que no está cargado va sin, solo si el usuario lo dijo. `adjuntos`: {tarea del producto: {boceto: id o null, logo: id o null}} para elegir otro de sus bocetos o no mandar uno (null). '
      + '`para`, `asunto` y `cuerpo`: solo si el usuario pidió cambiarlos. `clave`: un texto único (8 a 64 letras o números) por mail; '
      + 'al reintentar, usá la misma, así no sale dos veces. Si contesta que Gmail no confirmó, que mire sus Enviados antes de repetir. Solo Producción y administradores.',
    inputSchema: { type: 'object', properties: { tarea: { type: 'string' }, clave: { type: 'string' }, para: { type: 'string' }, asunto: { type: 'string' }, cuerpo: { type: 'string' },
      adjuntos: { type: 'object', additionalProperties: { type: 'object', properties: { boceto: { type: ['string', 'null'] }, logo: { type: ['string', 'null'] } } } }, sin_lo_que_falta: { type: 'boolean' } }, required: ['tarea', 'clave'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', `/produccion/${encodeURIComponent(String(a.tarea))}/mail-impresor`,
      { body: { clave: a.clave, para: a.para, asunto: a.asunto, cuerpo: a.cuerpo, adjuntos: a.adjuntos, sin_lo_que_falta: a.sin_lo_que_falta } }),
  },
  {
    name: 'produccion_traer_pedidos',
    description: 'Como el botón «Traer pedidos nuevos» de Producción: trae ya de Finnegans los pedidos de venta nuevos (últimos 15 días, Formas Publicitarias '
      + 'y FP DEMO), los da de alta en el Hub, pasa a «Anulado» los anulados y les arma el PDV con sus productos, sin esperar la sincronización de cada hora. '
      + 'Devuelve cuántos pedidos entraron (`pedidos_nuevos`), cuántos PDV se armaron (`pdvs_armados`), `quedan` (si faltan PDV por armar: siguen solos en unos minutos) y `texto`. '
      + 'Para todos juntos, una vez cada 2 minutos y hasta 15 por hora (si no, error 429 con cuándo se puede). Con `solo_estado: true` no trae nada: dice la '
      + 'última vez y cuándo se puede de nuevo. Solo administradores y Producción (no los de solo lectura); Ventas, Back office y Marketing no tienen Producción.',
    inputSchema: { type: 'object', properties: { solo_estado: { type: 'boolean', description: 'true: solo la última vez y cuándo se puede de nuevo.' } } },
    run: (a, ctx, env, _base, exec) => (a.solo_estado
      ? llamarApi(env, ctx, exec, 'GET', '/produccion/traer-pedidos')
      : llamarApi(env, ctx, exec, 'POST', '/produccion/traer-pedidos', { body: {} })),
  },
  {
    name: 'produccion_avisos_nuevos',
    description: 'El aviso a Producción de los pedidos listos para avanzar (administradores): a todas las personas con perfil Producción, en la campanita y por '
      + 'mail (a quien tiene «Avisos por mail»), cada pedido que el comercial pasó a «Listo para producción» y que todavía no tiene ningún producto movido de «pdv» '
      + '(`pdv_nuevo`, una vez por pedido), y el recordatorio de los que siguen sin avanzar desde antes de hoy (`pdv_sin_avanzar`, una vez por pedido). '
      + 'Sale solo: el aviso cuando el comercial cambia la etapa y cada 10 minutos, el recordatorio los días hábiles desde las 9. Esto los manda ya '
      + '(cuidado: avisa a gente de verdad). Devuelve cuántos pedidos y cuántos avisos de cada uno. Lo que llegó se ve con la herramienta notificaciones.',
    inputSchema: { type: 'object', properties: {} },
    run: (_a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/produccion/avisos-nuevos', { body: {} }),
  },
  {
    name: 'produccion_de_empresa',
    description: 'Lo que está en producción en un proveedor o un impresor (empresa del CRM): cada artículo abierto con su PDV, cliente, estado, cantidad, '
      + 'fechas de ingreso y retiro y si la empresa está como proveedor o impresor. No está en los perfiles Ventas ni Marketing.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { company_id: { type: 'integer', description: 'id de la empresa (proveedor o impresor).' } }, required: ['company_id'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', `/records/company/${Number(a.company_id)}/produccion`),
  },
];

// «Agrupar por: Estado del producto» (pedido de Rodrigo del 04/12/2026), como el tablero (Produccion.tsx, agruparPorEstado):
// si se cambian estas listas, cambiarlas también ahí.
const sinTilde = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const POR_PROVEEDOR = ['pedido al proveedor', 'ingreso proveedor/ stock'];
const POR_IMPRESOR = ['en control de deposito', 'en el impresor', 'impresion aprobada'];
export const juntarPor = (estado: string): 'proveedor' | 'impresor' | null => {
  const e = sinTilde(estado);
  return POR_PROVEEDOR.includes(e) ? 'proveedor' : POR_IMPRESOR.includes(e) ? 'impresor' : null;
};
interface ArtMcp { task_id: string; boceto?: Boceto | null; boceto_id?: number; piezas?: number; nombre: string; estado: string; cantidad: number | null; proveedor: string | null; impresor: string | null; entrega_real: string | null; asignados: number[]; grupo?: string | null; talle?: string | null }
interface PdvMcp { task_id: string; bocetos_sin_asignar?: BocetosSueltos | null; npdv: string | null; cliente: string | null; record_id: number | null; evento?: boolean; articulos: ArtMcp[] }
interface OpMcp { campo: string; option_id: string; nombre: string; empresa: string | null; company_id: number | null }
export function porEstadoDeProducto(pdvs: PdvMcp[], opciones: OpMcp[], estados: Array<{ status: string }>, limite: number) {
  const grupos = new Map<string, { estado: string; por: 'proveedor' | 'impresor' | null; empresa: string | null; company_id: number | null; productos: unknown[] }>();
  let total = 0;
  for (const p of pdvs) {
    // Un producto con talles cuenta una vez para el «2 de 3».
    const claves = [...new Set(p.articulos.map((x) => x.grupo || x.task_id))];
    for (const x of p.articulos) {
      const por = juntarPor(x.estado);
      const o = por ? opciones.find((y) => y.campo === por && y.option_id === x[por]) : undefined;
      const empresa = por ? (o ? (o.empresa ?? o.nombre) : x[por] ?? null) : null;
      const k = `${x.estado}|${por ? (o?.company_id ? `c${o.company_id}` : sinTilde(empresa ?? '')) : ''}`;
      const g = grupos.get(k) ?? { estado: x.estado, por, empresa, company_id: o?.company_id ?? null, productos: [] };
      grupos.set(k, g);
      total++;
      if (total > limite) continue;
      g.productos.push({ task_id: x.task_id, nombre: x.nombre, talle: x.talle ?? null, cantidad: x.cantidad, entrega_real: x.entrega_real, asignados: x.asignados, boceto: x.boceto ?? null, boceto_id: x.boceto_id ?? null, bocetos_sin_asignar: iconoBoceto(x, p.bocetos_sin_asignar) === 'sin_asignar' ? p.bocetos_sin_asignar : null,
        pdv: p.npdv, pdv_task: p.task_id, pedido: p.record_id, cliente: p.cliente, evento: !!p.evento, del_pdv: `${claves.indexOf(x.grupo || x.task_id) + 1} de ${claves.length}` });
    }
  }
  const orden = estados.map((e) => e.status);
  const pos = (e: string) => (orden.indexOf(e) < 0 ? 999 : orden.indexOf(e));
  const lista = [...grupos.values()].sort((a, b) => pos(a.estado) - pos(b.estado) || (a.empresa === null ? 1 : 0) - (b.empresa === null ? 1 : 0) || (a.empresa ?? '').localeCompare(b.empresa ?? '', 'es'));
  return { total_productos: total, grupos: lista.filter((g) => g.productos.length) };
}
