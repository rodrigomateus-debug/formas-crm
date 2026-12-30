import type { Ctx, Env, User } from './env';
import { archivoParaClaude } from './bocetosClaude';
import { llamarApi, type Exec } from './mcpPuente';
import { claveLugar } from '../../web/src/rotuloPide';
import { MOTIVOS, puedeControlar, puedeVerificar, veDeposito } from './deposito';

// «Hoy en el depósito» desde Claude (perfil Depósito, 15/12/2026; deposito.ts, docs/DEPOSITO.md). Por la misma ruta que la
// pantalla (mcpPuente.ts), así vale el mismo recorte (sin plata, vendedoras ni la parte comercial) y los mismos perfiles: lo
// ven Depósito, Logística, Producción y los administradores. Al perfil Depósito el conector le muestra solo estas
// herramientas (mcp.ts). Las que cargan el control y los bultos llegan con la parte 2.
// El chat interno del pedido (Rodrigo 15/12: «únicamente para hablar con Producción y Logística»): leer y escribir, siempre interno.

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean; ver?: (u: User) => boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

const ETIQUETA = { type: 'boolean', description: 'si el cliente pide pegar también su propia etiqueta: true cuando la persona dice que ya está' };

// Lo anotado para un lugar viene en todos los pedidos (en la pantalla la dirección se puede cambiar): `vale_aca` dice si rige en estas.
function conVale<T extends { pide?: Array<{ lugar: string | null }> }>(c: T, calles: unknown[]): T {
  const ks = new Set(calles.map((x) => claveLugar(String(x ?? ''))).filter(Boolean));
  return c?.pide ? { ...c, pide: c.pide.map((p) => ({ ...p, vale_aca: !p.lugar || ks.has(p.lugar) })) } : c;
}

export const DEPOSITO_TOOLS: Tool[] = [
  {
    name: 'deposito_dia',
    description: 'Hoy en el depósito: lo que sale (entregas, lo que va al impresor, lo que retira el cliente en Formas) y lo que entra (lo que trae '
      + 'el proveedor o el impresor, lo que se va a buscar) hoy y el próximo día hábil, más lo atrasado de la última semana sin hacer. Cada tarjeta, '
      + 'como en el Cronograma (una por PDV, movimiento, día y lugar), con hora fijada, chofer o expreso, cliente, PDV, unidad, ★ evento, bultos '
      + 'anotados, anotaciones de Logística y sus productos (foto, cantidad, talles y, en lo que sale, si Producción ya lo terminó). Los bocetos del '
      + 'pedido (última versión de cada producto: tipo, versión, aprobado o no y `url` del archivo) van en `bocetos` del producto al que están atados, '
      + 'y los generales en `bocetos` de la tarjeta. Si a algún producto le falta el boceto y no hay generales, van como generales los adjuntos '
      + 'de la conversación del pedido con «boceto» en el nombre (`origen: \'conversacion\'`, quién lo mandó en `enviado`). Sin montos, pago, '
      + 'vendedora ni dirección. `fecha` (AAAA-MM-DD) toma otro día como «hoy».',
    readOnly: true,
    ver: veDeposito,
    inputSchema: { type: 'object', properties: { fecha: { type: 'string', description: 'AAAA-MM-DD; por defecto, hoy' } } },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/deposito/dia', { query: { fecha: a.fecha } }),
  },
  {
    name: 'deposito_buscar_pdv',
    description: 'Busca un PDV por su número en toda la base, no solo en lo de hoy: todas sus tarjetas (entregas, retiros, ingresos del proveedor o '
      + 'del impresor, idas al impresor), pasadas y futuras, con su fecha, hora, chofer, si ya se hizo, el control de la mesa y los bultos; más los '
      + 'artículos que todavía no tienen fecha. Para controlar «¿cuándo sale el 31851?» o «¿ya llegó lo de tal PDV?».',
    readOnly: true,
    ver: veDeposito,
    inputSchema: { type: 'object', properties: { pdv: { type: 'string', description: 'número de PDV' } }, required: ['pdv'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/deposito/buscar', { query: { pdv: String(a.pdv ?? '') } }),
  },
  {
    name: 'deposito_rotulos',
    description: 'Los rótulos de las cajas de una entrega, uno por bulto, para la impresora Zebra (100 × 100 mm). `tarjeta`: la `clave` de la tarjeta '
      + '(deposito_dia o deposito_buscar_pdv; solo las de tipo entrega). Devuelve el destinatario, la dirección, quién recibe, el expreso, los productos, '
      + 'los bultos anotados y en `avisos` lo que falta o no está confirmado; y en `imprimir`, el enlace a la hoja lista para imprimir (se abre con '
      + 'la sesión del Hub). Con varios destinos, elegí `destino` desde 0 y revisá `destinos[i].bultos`. Si falta, pedí la cantidad de ese lugar y pasala en `bultos`. La cantidad se reparte sola en partes iguales entre los bultos (1.200 en 4: 300 en cada uno, y dice el total entre paréntesis); `repartir: false` deja solo el total. Con varios productos y sin saber en qué bultos van, el rótulo dice el contenido de toda la entrega: con `reparto` se dice a mano. Lo que se corrige acá (destinatario, dirección…) vale solo para esa '
      + 'impresión: no cambia el pedido. En `cliente`: su orden de compra (`oc`), lo que pide sí o sí en el rótulo (`pide`; rige solo lo que dice `vale_aca: true`, lo demás es de otras direcciones) y, en cada producto, su `codigo` y su nombre (`en_cliente`; `recordado`: viene de otro pedido, conviene revisarlo). Si falta algo que pide, la hoja no sale: completalo con deposito_rotulo_cliente.',
    readOnly: true,
    ver: veDeposito,
    inputSchema: { type: 'object', properties: {
      tarjeta: { type: 'string' }, destino: { type: 'number', description: 'si la tarjeta va a varios lugares, cuál (desde 0)' }, bultos: { type: 'number', description: 'cuántos bultos; por defecto, los anotados' },
      medida: { type: 'string', enum: ['100x100', '100x150'] }, fragil: { type: 'boolean' }, etiqueta: ETIQUETA, repartir: { type: 'boolean', description: 'por defecto, sí' },
      reparto: { type: 'object', description: 'cuánto de cada producto va en cada bulto: { id del producto: [bulto 1, bulto 2…] }, con todos los productos; tiene que sumar la cantidad', additionalProperties: { type: 'array', items: { type: 'number' } } },
      destinatario: { type: 'string' }, calle: { type: 'string' }, localidad: { type: 'string', description: 'localidad, CP y provincia' }, contacto: { type: 'string', description: 'quién recibe y su teléfono' }, expreso: { type: 'string' },
    }, required: ['tarjeta'] },
    run: async (a, ctx, env, base, exec) => {
      const r = await llamarApi(env, ctx, exec, 'GET', '/deposito/rotulos', { query: { tarjeta: String(a.tarjeta ?? '') } }) as { cliente: { pide: Array<{ lugar: string | null }> }; destinos: Array<{ calle: string }> };
      const q = new URLSearchParams();
      for (const k of ['tarjeta', 'destino', 'bultos', 'medida', 'destinatario', 'calle', 'localidad', 'contacto', 'expreso']) if (a[k] != null) q.set(k, String(a[k]));
      if (a.fragil) q.set('fragil', '1');
      if (a.etiqueta === true) q.set('etiqueta', '1');
      if (a.repartir === false) q.set('repartir', '0');
      if (a.reparto != null) q.set('reparto', JSON.stringify(a.reparto));
      const cuales = a.destino != null && r.destinos[Number(a.destino)] ? [r.destinos[Number(a.destino)]] : r.destinos;
      return { ...r, cliente: conVale(r.cliente, a.calle ? [a.calle] : cuales.map((d) => d.calle)), imprimir: `${base}/api/deposito/rotulos/hoja?${q}` };
    },
  },
  {
    name: 'deposito_rotulador',
    description: 'Los rótulos de las cajas de un PDV entero, tenga o no fecha de entrega (lo mismo que la página Rotulador). Con `pdv` devuelve sus entregas '
      + 'con la dirección, quién recibe, el expreso, los productos, los bultos y en `avisos` lo que falta. Con `entregas` se elige cuáles van y qué cambia en '
      + 'cada una (`de`: cuál de las del Hub, desde 0); para dividir una entrega, ponerla dos veces con los productos y los bultos de cada parte. La cantidad se reparte sola en partes iguales entre los bultos (1.200 en 4: 300 en cada uno, y dice el total entre paréntesis); `repartir: false` deja solo el total. En '
      + '`imprimir`, el enlace a la hoja (se abre con la sesión del Hub). Con `buscar` en vez de `pdv`, busca PDV por número o cliente; sin nada, los que salen '
      + 'en estos días. Lo que se cambia vale solo para esos rótulos: no toca el pedido ni el Cronograma. En `del_cliente` van la orden de compra y lo que pide el cliente, como en deposito_rotulos.',
    readOnly: true,
    ver: veDeposito,
    inputSchema: { type: 'object', properties: {
      pdv: { type: 'string' }, buscar: { type: 'string', description: 'número de PDV o cliente' }, medida: { type: 'string', enum: ['100x100', '100x150'] }, etiqueta: ETIQUETA,
      entregas: { type: 'array', items: { type: 'object', properties: {
        de: { type: 'number', description: 'de cuál de las entregas del Hub sale (desde 0); sin esto, es una armada a mano' }, bultos: { type: 'number' }, fragil: { type: 'boolean' }, repartir: { type: 'boolean', description: 'por defecto, sí' },
        destinatario: { type: 'string' }, calle: { type: 'string' }, localidad: { type: 'string', description: 'localidad, CP y provincia' }, contacto: { type: 'string', description: 'quién recibe y su teléfono' },
        expreso: { type: 'string', description: 'vacío: no va por expreso' },
        productos: { type: 'array', description: 'si no va, los del Hub', items: { type: 'object', properties: { nombre: { type: 'string' }, cantidad: { type: 'number' },
          entran: { type: 'number', description: 'cuántos entran por bulto; si va en un producto, va en todos, y los bultos se calculan (sin `bultos`). `entran_antes` dice cuántos entraron otras veces' },
          por_bulto: { type: 'array', items: { type: 'number' }, description: 'cuánto va en cada bulto, en orden; si va en un producto, va en todos, y tiene que sumar la cantidad' } }, required: ['nombre'] } },
      } } },
    } },
    run: async (a, ctx, env, base, exec) => {
      if (!a.pdv) return llamarApi(env, ctx, exec, 'GET', '/deposito/rotulador', { query: { q: String(a.buscar ?? '') } });
      const r = await llamarApi(env, ctx, exec, 'GET', '/deposito/rotulador/pdv', { query: { pdv: String(a.pdv) } }) as { entregas: Array<{ calle: string }>; del_cliente: { pide: Array<{ lugar: string | null }> } };
      const q = new URLSearchParams({ pdv: String(a.pdv) });
      if (Array.isArray(a.entregas)) q.set('entregas', JSON.stringify(a.entregas));
      if (a.medida) q.set('medida', String(a.medida));
      if (a.etiqueta === true) q.set('etiqueta', '1');
      const calles = Array.isArray(a.entregas) ? a.entregas.map((e: { de?: number; calle?: string } | null) => e?.calle ?? r.entregas[Number(e?.de)]?.calle) : r.entregas.map((e) => e.calle);
      return { ...r, del_cliente: conVale(r.del_cliente, calles), expresos: undefined, imprimir: `${base}/api/deposito/rotulador/hoja?${q}` };
    },
  },
  {
    name: 'deposito_rotulo_cliente',
    description: 'Lo que pide el cliente en los rótulos de un pedido (`pedido_id`: `record_id` de deposito_rotulos o deposito_rotulador). Sin nada más, muestra lo que pide; con `calle`, `vale_aca` dice qué rige en esa dirección (lo que tiene `lugar` es solo de ese lugar). '
      + '`oc`: el número de su orden de compra (vacío: olvida el escrito a mano). `codigos`: cómo llama a cada producto; queda para sus próximos pedidos. '
      + '`igual`: por qué se imprime sin algo que pide; vale 12 horas. `anotar`: algo que pide SIEMPRE (rotulo_oc, rotulo_codigo o rotulo_etiqueta: pegar también la suya), para todas sus entregas (cliente), '
      + 'las suyas a una dirección (cliente_lugar) o todo lo que va a esa dirección, de quien sea (lugar). `quitar`: el id de uno. Anotá o quitá solo lo que la persona confirmó. '
      + 'En `preguntas`, lo que el Hub quiere aprender (con `calle`, también de esa dirección): hacésela a la persona, de a una, y contestá con `contestar`; nunca por tu cuenta. `no_pide`: lo que ya se dijo que no; `olvidar_respuesta` (id) hace que se vuelva a preguntar.',
    ver: veDeposito,
    inputSchema: { type: 'object', properties: {
      pedido_id: { type: 'number' }, oc: { type: 'string' }, igual: { type: 'string' }, quitar: { type: 'number' }, calle: { type: 'string', description: 'la calle y altura de la entrega' }, olvidar_respuesta: { type: 'number' },
      contestar: { type: 'object', properties: { clave: { type: 'string', description: 'la de la pregunta' }, respuesta: { type: 'string', enum: ['si', 'no', 'no_se'] } }, required: ['clave', 'respuesta'] },
      codigos: { type: 'array', items: { type: 'object', properties: { producto: { type: 'string', description: 'el nombre nuestro, como lo da deposito_rotulos (`base` si lo tiene; si no, `nombre`)' }, codigo: { type: 'string' }, nombre: { type: 'string', description: 'cómo lo llama el cliente' } }, required: ['producto'] } },
      anotar: { type: 'object', properties: { tipo: { type: 'string', enum: ['rotulo_oc', 'rotulo_codigo', 'rotulo_etiqueta'] }, alcance: { type: 'string', enum: ['cliente', 'cliente_lugar', 'lugar'] }, lugar: { type: 'string', description: 'calle y altura' }, detalle: { type: 'string', description: 'de dónde salió' } }, required: ['tipo'] },
    }, required: ['pedido_id'] },
    run: async (a, ctx, env, _base, exec) => {
      const record_id = Number(a.pedido_id);
      if (a.oc != null || a.codigos != null || a.igual != null) await llamarApi(env, ctx, exec, 'POST', '/deposito/rotulos/cliente', { body: { record_id, ...(a.oc != null ? { oc: a.oc } : {}), ...(a.codigos != null ? { codigos: a.codigos } : {}), ...(a.igual != null ? { igual: { motivo: a.igual } } : {}) } });
      if (a.anotar) await llamarApi(env, ctx, exec, 'POST', '/deposito/rotulos/pide', { body: { ...(a.anotar as Record<string, unknown>), record_id } });
      if (a.quitar != null) await llamarApi(env, ctx, exec, 'DELETE', `/deposito/rotulos/pide/${Number(a.quitar)}`);
      const calle = String(a.calle ?? '');
      if (a.contestar) await llamarApi(env, ctx, exec, 'POST', '/deposito/rotulos/pregunta', { body: { ...(a.contestar as Record<string, unknown>), record_id, calle } });
      if (a.olvidar_respuesta != null) await llamarApi(env, ctx, exec, 'DELETE', `/deposito/rotulos/respuesta/${Number(a.olvidar_respuesta)}`);
      const r = await llamarApi(env, ctx, exec, 'GET', `/deposito/rotulos/cliente/${record_id}`, { query: { calle } }) as { pide: Array<{ lugar: string | null }> };
      return calle ? conVale(r, [calle]) : r;
    },
  },
  {
    name: 'deposito_rotulo_leer',
    description: 'Busca en la orden de compra adjunta del pedido y en los mails recientes del cliente (y del depósito que recibe) el código y el nombre que usa para cada producto, y el número de la orden. '
      + 'Devuelve una propuesta con su fuente (`producto`: la posición en la lista que mandaste): no guarda nada. Mostrala y, si la persona la confirma, cargala con deposito_rotulo_cliente.',
    readOnly: false,
    ver: veDeposito,
    inputSchema: { type: 'object', properties: { pedido_id: { type: 'number' }, calles: { type: 'array', items: { type: 'string' }, description: 'calle y altura de cada entrega' },
      productos: { type: 'array', items: { type: 'object', properties: { nombre: { type: 'string' }, cantidad: { type: 'number' } }, required: ['nombre'] } } }, required: ['pedido_id', 'productos'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/deposito/rotulos/leer', { body: { record_id: Number(a.pedido_id), productos: a.productos, calles: a.calles } }),
  },
  {
    name: 'deposito_direccion',
    description: 'Completar la dirección de un rótulo con Google Maps. Con `buscar` (calle y altura) devuelve las que encuentra, cada una con su `place_id`; con '
      + '`place_id`, la calle y la localidad con código postal y provincia, como van en deposito_rotulador. No guarda nada.',
    readOnly: true,
    ver: veDeposito,
    inputSchema: { type: 'object', properties: { buscar: { type: 'string' }, place_id: { type: 'string' } } },
    run: (a, ctx, env, _base, exec) => (a.place_id
      ? llamarApi(env, ctx, exec, 'GET', '/deposito/rotulador/direccion', { query: { place_id: String(a.place_id) } })
      : llamarApi(env, ctx, exec, 'GET', '/deposito/rotulador/direcciones', { query: { q: String(a.buscar ?? '') } })),
  },
  {
    name: 'deposito_expresos',
    description: 'Los expresos de la libreta del Hub, para elegir el de un rótulo: con `buscar`, por nombre o localidad. Con `nuevo` carga uno que no está (nombre y '
      + 'dirección, o el `place_id` de deposito_direccion); queda «sin probar». Si contesta `parecido`, preguntá si es ese antes de repetir con `es_otro: true`.',
    readOnly: false,
    ver: veDeposito,
    inputSchema: { type: 'object', properties: { buscar: { type: 'string' }, nuevo: { type: 'object', properties: {
      nombre: { type: 'string' }, direccion: { type: 'string' }, place_id: { type: 'string' }, telefono: { type: 'string' }, es_otro: { type: 'boolean' } }, required: ['nombre'] } } },
    run: (a, ctx, env, _base, exec) => (a.nuevo
      ? llamarApi(env, ctx, exec, 'POST', '/deposito/rotulador/expresos', { body: a.nuevo as Record<string, unknown> })
      : llamarApi(env, ctx, exec, 'GET', '/deposito/rotulador/expresos', { query: { q: String(a.buscar ?? '') } })),
  },
  {
    name: 'deposito_boceto',
    description: 'El archivo de un boceto de un pedido de «Hoy en el depósito» (`id` del boceto en deposito_dia; con `conversacion: true` si ahí dice origen «conversacion»): lo muestra y da un `link` para bajarlo, que '
      + 'vence a las 2 horas y abre solo ese archivo.',
    readOnly: true,
    ver: veDeposito,
    inputSchema: { type: 'object', properties: { id: { type: 'number', description: 'id del boceto' }, conversacion: { type: 'boolean' } }, required: ['id'] },
    run: (a, ctx, env, base, exec) => archivoParaClaude(env, ctx, exec, base, `${a.conversacion === true ? 'mesa_adjunto' : 'mesa'}:${Number(a.id)}`),
  },
  {
    name: 'deposito_chat',
    description: 'El chat interno de un pedido de «Hoy en el depósito» (pedido_id de la tarjeta): los mensajes que se cruzan Depósito, Producción, '
      + 'Logística y administradores, sin la conversación con los comerciales ni la actividad. Con `marcar_leido` deja todo leído.',
    readOnly: false,
    ver: veDeposito,
    inputSchema: { type: 'object', properties: { pedido_id: { type: 'number' }, marcar_leido: { type: 'boolean' } }, required: ['pedido_id'] },
    run: async (a, ctx, env, _base, exec) => {
      const r = await llamarApi(env, ctx, exec, 'GET', `/deposito/chat/${Number(a.pedido_id)}`) as { mensajes: Array<{ id: number }> };
      const ultimo = r.mensajes?.at(-1)?.id;
      if (a.marcar_leido && ultimo) await llamarApi(env, ctx, exec, 'POST', `/deposito/chat/${Number(a.pedido_id)}/leido`, { body: { hasta: ultimo } });
      return r;
    },
  },
  {
    name: 'deposito_chat_escribir',
    description: 'Escribir en el chat interno de un pedido de «Hoy en el depósito» (lo ven solo Depósito, Producción, Logística y administradores; nunca '
      + 'los comerciales). Para mencionar a alguien del equipo: @[Nombre](id). `responde_a`: el id de un mensaje interno.',
    ver: veDeposito,
    inputSchema: { type: 'object', properties: { pedido_id: { type: 'number' }, texto: { type: 'string' }, responde_a: { type: 'number' } }, required: ['pedido_id', 'texto'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', `/deposito/chat/${Number(a.pedido_id)}`, { body: { body: a.texto, responde_a: a.responde_a } }),
  },
  {
    name: 'deposito_controlar',
    description: 'Marcar un producto de una tarjeta de «Hoy en el depósito» como controlado: «ok», «problema» (con motivo; foto obligatoria salvo '
      + 'en las diferencias de cantidad, así que desde acá solo se cargan problemas de cantidad u «Otro» con foto ya subida) o sin estado para deshacer. '
      + 'En lo que entra, `recibido` es cuántos llegaron (un número, o por talle { id del movimiento: cantidad }); si no es lo esperado queda como '
      + `problema. Motivos: ${MOTIVOS.join(', ')}. tarjeta = clave de la tarjeta; producto = id del producto (de deposito_dia).`,
    ver: puedeControlar,
    inputSchema: { type: 'object', properties: {
      tarjeta: { type: 'string' }, producto: { type: 'string' }, estado: { type: ['string', 'null'], enum: ['ok', 'problema', null] },
      motivo: { type: 'string', enum: [...MOTIVOS] }, nota: { type: 'string' }, recibido: { description: 'número, o { id_talle: número }' },
      adjuntos: { type: 'array', items: { type: 'number' } } }, required: ['tarjeta', 'producto'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/deposito/control', { body: a }),
  },
  {
    name: 'deposito_bultos',
    description: 'Anotar los bultos de una tarjeta de «Hoy en el depósito». Lo mejor: `renglones`, cada uno con cantidad, medida («40x30», «60x40» u '
      + '«otra», con `detalle` como «30x50») y `productos`: los de cada producto llevan su id (uno solo); el total a mano, cuando van '
      + 'combinados, va sin productos. Con `por_caja` (cuántos entran por bulto, en los de un producto) y sin `cantidad`, los bultos se calculan: 5.000 de a 300 son 17, 16 de 300 y 1 de 200, y así salen en los rótulos. En deposito_dia, `entran_antes` de cada producto dice cuántos entraron otras veces por caja: proponelo, no lo des por hecho. El total es el de los renglones a mano si hay, si no la suma de los productos; es la misma cuenta '
      + 'que ven la Ruta y el Cronograma. Usá el id de cada fila según su `destino`. Para corregir, enviá todos los renglones de la tarjeta. Sin renglones, c40/c60/otros solo si no hay detalle. '
      + 'Una lista vacía saca los bultos.',
    ver: veDeposito,
    inputSchema: { type: 'object', properties: { tarjeta: { type: 'string' }, c40: { type: 'number' }, c60: { type: 'number' }, otros: { type: 'number' },
      renglones: { type: 'array', items: { type: 'object', properties: { cantidad: { type: 'number' }, medida: { type: 'string', enum: ['40x30', '60x40', 'otra'] },
        detalle: { type: 'string' }, por_caja: { type: 'number', description: 'cuántos entran por bulto' }, por_bulto: { type: 'array', items: { type: 'number' }, description: 'en vez de por_caja: cuánto va en cada bulto, en orden, uno por cada uno de `cantidad`; tiene que sumar lo que lleva el producto' }, productos: { type: 'array', items: { type: 'string' } } }, required: ['medida'] } } }, required: ['tarjeta'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/deposito/bultos', { body: a }),
  },
  {
    name: 'deposito_foto_real',
    description: 'Poner o sacar la «Foto real» de un producto de una tarjeta de «Hoy en el depósito» (una por producto, al salir o al entrar; '
      + 'opcional). `adjunto` = id de una imagen ya subida al chat del pedido y sin mandar; null la saca. Deja un aviso con la foto en el chat '
      + 'interno del pedido. tarjeta = clave de la tarjeta; producto = id del producto (de deposito_dia, donde se ve en foto_real).',
    ver: puedeControlar,
    inputSchema: { type: 'object', properties: { tarjeta: { type: 'string' }, producto: { type: 'string' }, adjunto: { type: ['number', 'null'] } },
      required: ['tarjeta', 'producto', 'adjunto'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/deposito/foto', { body: a }),
  },
  {
    name: 'deposito_para_verificar',
    description: 'Para Logística: las tarjetas de «Hoy en el depósito» con productos que la mesa ya controló (OK, problema, cuántos llegaron) y que '
      + 'nadie verificó todavía. `fecha` (AAAA-MM-DD) toma otro día como «hoy».',
    readOnly: true,
    ver: puedeVerificar,
    inputSchema: { type: 'object', properties: { fecha: { type: 'string' } } },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/deposito/dia', { query: { fecha: a.fecha, para_verificar: 1 } }),
  },
  {
    name: 'deposito_verificar',
    description: 'Logística verifica lo que controló la mesa de depósito: «ok», «devolver» (con motivo: vuelve a la mesa y se avisa en el chat interno) '
      + 'o «deshacer». Sin `producto`, todos los controlados de la tarjeta.',
    ver: puedeVerificar,
    inputSchema: { type: 'object', properties: { tarjeta: { type: 'string' }, producto: { type: 'string' }, accion: { type: 'string', enum: ['ok', 'devolver', 'deshacer'] },
      motivo: { type: 'string' } }, required: ['tarjeta', 'accion'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/deposito/verificar', { body: a }),
  },
];
