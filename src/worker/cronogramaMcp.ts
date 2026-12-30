import type { Ctx, Env } from './env';
import { HttpError } from './env';
import { llamarApi, type Exec, type Pedido } from './mcpPuente';

// Cronograma y Entregas desde Claude (PR 3 del plan «todo el Hub desde Claude», 04/12/2026; cronograma.ts, remitos.ts,
// logistica.ts, docs/CRONOGRAMA.md y docs/REMITOS.md). Por las rutas de la pantalla (mcpPuente.ts), con los mismos perfiles:
// lo editan Logística, Producción y los administradores; Ventas mira la semana (lo suyo con detalle) y los remitos de
// entrega de sus pedidos, y anota sobre la entrega de un pedido que ve; Marketing no tiene Cronograma ni Entregas.

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

const DIA = { type: 'string', description: 'AAAA-MM-DD' };
const hoyAR = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const masDias = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

// Cada acción del cronograma, con su ruta y lo que lleva (los ids, dirs y claves salen de cronograma_semana y cronograma_ruta).
const ACCIONES: Record<string, { metodo: 'POST' | 'PUT'; ruta: string; lleva: string }> = {
  mover: { metodo: 'POST', ruta: '/cronograma/mover', lleva: '{tipo, ids (o dirs en las entregas), fecha AAAA-MM-DD o null para «sin fecha»}. En las entregas, la «Fecha real de entrega» del pedido se actualiza sola, queda en su historial y se le avisa al comercial y su back office (vuelve en entrega_real)' },
  dividir: { metodo: 'POST', ruta: '/cronograma/dividir', lleva: '{ids (los task_id de la tarjeta de entrega), dir (si el pedido ya tiene varias entregas, cuál), desde (el día de la tarjeta), fecha (el día al que pasa la otra parte), motivo, cantidades: [{id (task_id), cantidad que pasa a ese día}]}. Lo demás queda ese día; la otra parte va al mismo lugar con su día, su «hecho», su parada y su chofer, y el pedido queda «Entregado parcial» hasta completar' },
  hecho: { metodo: 'POST', ruta: '/cronograma/hecho', lleva: '{tipo, ids (o dirs), hecho: true|false}' },
  colgar: { metodo: 'POST', ruta: '/cronograma/colgar', lleva: '{tipo, ids (o dirs), motivo: por qué queda pendiente}. Si es una entrega, les avisa a los comerciales del pedido y su back office (campanita y mail), y cada 3 días hábiles mientras siga colgada' },
  enviado: { metodo: 'POST', ruta: '/cronograma/enviado', lleva: '{id, tipo (ingreso, retiro o egreso), cantidad, motivo}' },
  bultos: { metodo: 'POST', ruta: '/cronograma/bultos', lleva: '{claves (de la tarjeta), c40, c60, otros}. Si hay bultos_detallados, corregir con deposito_bultos desde el detalle de deposito_dia.' },
  chofer: { metodo: 'PUT', ruta: '/cronograma/chofer', lleva: '{fecha, ids, chofer (nombre, o null para sacarlo)}' },
  hora: { metodo: 'PUT', ruta: '/cronograma/hora', lleva: '{fecha, clave (de la parada), modo (a_las, antes, desde, entre o null para sacarla), hora HH:MM, hasta HH:MM}' },
  expreso: { metodo: 'PUT', ruta: '/cronograma/expreso', lleva: '{clave (de la entrega), record_id, expreso (vacío lo saca), guia}. Sirve para las entregas al interior (interior en cronograma_ruta): con el expreso elegido pasan a ser una parada en ese expreso. Los de la libreta están en expresos_libreta' },
  interior: { metodo: 'PUT', ruta: '/cronograma/interior', lleva: '{clave (de la entrega), directo: true (es al interior pero la lleva el chofer: entra en el recorrido) o false (vuelve a «Van por expreso»)}' },
  nota_del_dia: { metodo: 'POST', ruta: '/cronograma/notas', lleva: '{fecha, texto}' },
  sugerencia: { metodo: 'POST', ruta: '/cronograma/sugerencia', lleva: '{record_id, aceptar: true|false} (la fecha de entrega que propone ClickUp o Finnegans)' },
};

export const CRONOGRAMA_TOOLS: Tool[] = [
  {
    name: 'cronograma_semana',
    description: 'El cronograma de Logística entre dos días: entregas, ingresos, retiros y egresos por día (movimientos, con sus ids y dirs), encargos de '
      + 'Recorridos, colgados (pendientes con motivo), notas del día, feriados, choferes y expresos. `listos` es la barra «Listos para '
      + 'entregar» de la pantalla: las entregas listas (o las partes que faltan) que todavía no se entregaron y no están entre esos días ni colgadas, primero '
      + 'las que no tienen fecha (fecha null) y después por fecha, de la más vieja a la más lejana; las anteriores a `hoy` están atrasadas. Son renglones: un pedido (npdv) con varios se '
      + 'cuenta y se nombra una sola vez, y con `ya_a_la_vista: true` ya tiene otra entrega entre esos días o en Colgados (la pantalla no lo repite). Se les pone día con '
      + 'cronograma_accion mover (ids y dirs). `sin_fecha` son las mismas que no tienen fecha. Por defecto, de hoy a 6 días. El perfil Ventas ve lo '
      + 'suyo con detalle y lo de los demás en general. Cada movimiento trae owner_id: el comercial (dueño del pedido). `comercial` filtra como en la '
      + 'pantalla: ids de usuario (list_users) separados por coma y/o «sin» (pedidos sin comercial); los encargos, los que pidió esa persona. A la '
      + 'vendedora el filtro nunca le suma lo que no ve.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { desde: DIA, hasta: DIA, comercial: { type: 'string', description: 'ids de usuario separados por coma, o «sin»' } } },
    run: (a, ctx, env, _base, exec) => {
      const desde = a.desde ?? hoyAR();
      const comercial = Array.isArray(a.comercial) ? a.comercial.join(',') : a.comercial != null ? String(a.comercial) : undefined;
      return llamarApi(env, ctx, exec, 'GET', '/cronograma', { query: { desde, hasta: a.hasta ?? masDias(desde, 6), comercial } });
    },
  },
  {
    name: 'cronograma_ruta',
    description: 'La ruta de un día: las paradas (con su clave), qué llega y qué se retira, los recorridos de cada chofer con su orden y horarios fijados, y los expresos. '
      + 'Las entregas al interior (más lejos que interior_km del depósito) vienen con `interior: {km}` y no están en ningún recorrido: van por expreso '
      + '(cronograma_accion expreso, con un nombre de expresos o expresos_libreta) o, si las lleva el chofer, cronograma_accion interior con directo true '
      + '(quedan con lleva_chofer). Si hay un expreso que conviene, viene en `expreso_propuesto` {nombre, motivo, horario, sin_probar}: el último usado con esa empresa '
      + 'o el de la agenda (expresos_libreta con sus destinos: {provincia, localidad}) que lleva a esa localidad o provincia. Los que todavía no se usaron (sin_probar) van después de los conocidos: si hay uno conocido, el nuevo viene '
      + 'aparte en `expreso_sin_probar`; al ofrecerlo, avisá que no está probado. Se marca o se da por probado con recorridos_guardar_destino sin_probar. Los destinos de cada expreso se cargan con recorridos_guardar_destino destinos. El límite lo cambia un administrador con cronograma_interior_km.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { fecha: DIA } },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/cronograma/ruta', { query: { fecha: a.fecha ?? hoyAR() } }),
  },
  {
    name: 'cronograma_accion',
    description: 'Cambia algo del cronograma, como en la pantalla (Logística, Producción y administradores). accion y `datos`:\n'
      + Object.entries(ACCIONES).map(([k, v]) => `- ${k}: ${v.lleva}`).join('\n')
      + '\ntipo: entrega, ingreso, retiro o egreso. Leé antes cronograma_semana o cronograma_ruta para los ids, dirs y claves.',
    inputSchema: { type: 'object', properties: { accion: { type: 'string', enum: Object.keys(ACCIONES) }, datos: { type: 'object' } }, required: ['accion', 'datos'] },
    run: (a, ctx, env, _base, exec) => {
      const x = ACCIONES[String(a.accion)];
      if (!x) throw new HttpError(400, `accion: ${Object.keys(ACCIONES).join(', ')}.`);
      return llamarApi(env, ctx, exec, x.metodo, x.ruta, { body: a.datos ?? {} });
    },
  },
  {
    name: 'cronograma_interior_km',
    description: 'El límite del interior: a cuántos km en línea recta del depósito más cercano una entrega deja de ir en el recorrido y va por expreso '
      + '(70 por defecto; 0 lo apaga). Sin km, lo dice; con km, lo cambia (solo administradores, como en la pantalla).',
    inputSchema: { type: 'object', properties: { km: { type: 'number' } } },
    run: async (a, ctx, env, _base, exec) => (a.km == null
      ? { interior_km: ((await llamarApi(env, ctx, exec, 'GET', '/cronograma/config', {})) as { interior_km: number }).interior_km }
      : llamarApi(env, ctx, exec, 'PUT', '/cronograma/config', { body: { interior_km: a.km } })),
  },
  {
    name: 'entregas_proximas_avisar',
    description: 'El aviso de las próximas entregas (administradores): a cada comercial y su back office, lo que se entrega de sus pedidos dentro de dos '
      + 'días hábiles (saltea fines de semana y feriados), en la campanita y por mail, con la dirección, quién recibe y el horario de cada entrega y lo que '
      + 'falta cargar. Sale solo todos los días hábiles a las 16; esto lo manda ya, aunque ya haya salido hoy (cuidado: avisa a gente de verdad). '
      + '`solo_ver`: true devuelve la lista con esos datos sin avisarle a nadie. `hoy` (AAAA-MM-DD) para hacer de cuenta que es otro día. '
      + 'Devuelve el día avisado y cuántos avisos. Lo que falta se carga con direcciones_pedido (contacto y horario de cada dirección).',
    inputSchema: { type: 'object', properties: { hoy: DIA, solo_ver: { type: 'boolean' } } },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/cronograma/entregas-manana/avisar', { query: { ...(a.hoy ? { hoy: a.hoy } : {}), ...(a.solo_ver ? { ver: '1' } : {}) } }),
  },
  {
    name: 'entregas_cambios_avisar',
    description: 'Revisa ya si cambió algo en las entregas que ya se avisaron (administradores; sale solo cada 10 minutos, de 7 a 21). El recorrido se da por '
      + 'cerrado a las 16, dos días hábiles antes; si después cambia el día, los productos, las cantidades, la dirección, el expreso o la hora de una entrega, le llega '
      + 'solo al comercial de ese pedido y su back office, y solo lo que cambió. Cuidado: avisa a gente de verdad. Devuelve cuántos avisos.',
    inputSchema: { type: 'object', properties: {} },
    run: (_a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/cronograma/entregas-cambios/avisar', {}),
  },
  {
    name: 'entregas_colgadas_avisar',
    description: 'Revisa ya lo colgado del Cronograma (administradores; sale solo cada hora): las entregas colgadas que llevan 3 días hábiles sin '
      + 'aviso le recuerdan a los comerciales del pedido y su back office que siguen sin día (campanita y mail; desde las 9, en día hábil), '
      + 'a Logística le llega «ya se puede reprogramar» de lo que se destrabó y lo demás colgado hace una semana le vuelve a avisar al responsable. '
      + 'Cuidado: avisa a gente de verdad. `hoy` (AAAA-MM-DD) para hacer de cuenta que es ese día a las 9. Devuelve cuántos avisos de cada tipo.',
    inputSchema: { type: 'object', properties: { hoy: DIA } },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/cronograma/colgados/revisar', { query: a.hoy ? { hoy: a.hoy } : {} }),
  },
  {
    name: 'notas_logistica',
    description: 'Anotaciones de Logística de un pedido («tocar timbre», «recibe Juan de 9 a 13»): ver (las del pedido, las de siempre de su empresa y el horario '
      + 'fijado), anotar (`texto`; `alcance`: puntual (esta entrega) o siempre (todas las entregas a ese destino); `traba`: info, nopago o nollego para que la entrega no salga) o borrar (`nota`). tipo: entrega (default), ingreso, retiro o egreso. '
      + 'La vendedora anota sobre la entrega de un pedido que ve; Logística y Producción, sobre cualquiera.',
    inputSchema: {
      type: 'object',
      properties: {
        accion: { type: 'string', enum: ['ver', 'anotar', 'borrar'] }, record_id: { type: 'integer' }, tipo: { type: 'string' },
        alcance: { type: 'string', enum: ['puntual', 'siempre'] }, traba: { type: 'string', enum: ['info', 'nopago', 'nollego'] }, texto: { type: 'string' }, nota: { type: 'integer' },
      },
      required: ['accion'],
    },
    run: (a, ctx, env, _base, exec) => {
      if (a.accion === 'borrar') return llamarApi(env, ctx, exec, 'DELETE', `/logistica/notas/${Number(a.nota)}`);
      if (a.accion === 'anotar') return llamarApi(env, ctx, exec, 'POST', '/logistica/notas', { body: { record_id: a.record_id, tipo: a.tipo ?? 'entrega', alcance: a.alcance ?? 'puntual', texto: a.texto, traba: a.traba } });
      return llamarApi(env, ctx, exec, 'GET', '/logistica/notas', { query: { record_id: a.record_id, tipo: a.tipo } });
    },
  },
  {
    name: 'remitos_pedido',
    description: 'Los remitos de un pedido (de ClickUp, del CRM y del chofer), qué se entregó de cada producto y qué falta. El perfil Ventas ve solo los de entrega de sus pedidos.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { id: { type: 'integer', description: 'id del pedido' } }, required: ['id'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', `/records/order/${Number(a.id)}/remitos`),
  },
  {
    name: 'remitos_para_revisar',
    description: 'La bandeja de remitos de Logística: los que no se pudieron adjuntar solos o no se pudieron leer (revisados=true: los que ya revisó una persona).',
    readOnly: true,
    inputSchema: { type: 'object', properties: { revisados: { type: 'boolean' } } },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', a.revisados ? '/remitos/revisados' : '/remitos/revisar'),
  },
  {
    name: 'entrega_accion',
    description: 'Entregas de un pedido, como en la pantalla (Logística y administradores):\n'
      + '- revisar_remito: `remito` y `datos` {accion: asignar (pedido o pedidos) | confirmar | descartar (motivo) | releer, productos?: [{position, i, pedido}]}\n'
      + '- asignar_renglon: `pedido` y `datos` {clave del renglón del remito, lineas: [{i, cantidad}] (vacío deshace)}\n'
      + '- finalizar: `pedido` y `datos` {motivo}: cierra la entrega con faltante\n'
      + '- reabrir: `pedido`: vuelve a abrir una entrega finalizada\n'
      + '- tipo_remito: `remito` y `datos` {tipo}',
    inputSchema: {
      type: 'object',
      properties: { accion: { type: 'string', enum: ['revisar_remito', 'asignar_renglon', 'finalizar', 'reabrir', 'tipo_remito'] }, pedido: { type: 'integer' }, remito: { type: 'integer' }, datos: { type: 'object' } },
      required: ['accion'],
    },
    run: (a, ctx, env, _base, exec) => {
      const d: Pedido = { body: a.datos ?? {} };
      const falta = (k: string) => { if (a[k] == null) throw new HttpError(400, `Falta \`${k}\`.`); return Number(a[k]); };
      switch (a.accion) {
        case 'revisar_remito': return llamarApi(env, ctx, exec, 'POST', `/remitos/${falta('remito')}/revisar`, d);
        case 'tipo_remito': return llamarApi(env, ctx, exec, 'PATCH', `/remitos/${falta('remito')}/tipo`, d);
        case 'asignar_renglon': return llamarApi(env, ctx, exec, 'POST', `/records/order/${falta('pedido')}/entrega/asignar`, d);
        case 'finalizar': return llamarApi(env, ctx, exec, 'POST', `/records/order/${falta('pedido')}/entrega/finalizar`, d);
        case 'reabrir': return llamarApi(env, ctx, exec, 'DELETE', `/records/order/${falta('pedido')}/entrega/finalizar`);
        default: throw new HttpError(400, 'accion: revisar_remito, asignar_renglon, finalizar, reabrir o tipo_remito.');
      }
    },
  },
];
