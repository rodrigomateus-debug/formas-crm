import type { ObjectType } from './env';

// Qué pasa al registro que queda cuando se combinan dos (mergeRecords, en records.ts). Una sola lista: antes cada tabla
// nueva había que acordarse de sumarla, y las muestras, las no conformidades, los encargos y otras quedaban en el registro
// archivado, donde nadie las ve. `test/combinar-todo.test.mjs` arma la base con las migraciones y falla si una columna
// que apunta a un registro no está ni en PASA ni en NO_PASA (con el motivo).
//
// Este archivo no importa nada del Worker para que la prueba pueda usarlo tal cual.

export interface Regla {
  tabla: string;
  col: string;
  tipos: ObjectType[];
  que: string;             // cómo se llama en Salud del Hub, en castellano llano
  // Si el que queda ya tiene una fila igual en estas columnas, vale la suya y la otra no se pasa. Vacío: alcanza con que
  // tenga alguna. Sin `unica`, se pasan todas.
  unica?: string[];
  choca?: string;          // con `unica`: solo chocan entre sí las filas que cumplen esto
  borrarResto?: boolean;   // lo que no se pasó es un repetido sin valor: se borra
  otroChequeo?: boolean;   // Salud del Hub ya tiene un chequeo propio para esto
}

const PEDIDO: ObjectType[] = ['order'];
const EMPRESA: ObjectType[] = ['company'];
const CONTACTO: ObjectType[] = ['contact'];
const NEGOCIO: ObjectType[] = ['deal'];
const TODOS: ObjectType[] = ['contact', 'company', 'deal', 'order'];

export const FACTURACION_ABIERTA = "estado NOT IN ('emitida', 'cancelada', 'error')";

export const PASA: Regla[] = [
  // La ficha: archivos y conversación (mensajes, sus archivos, quiénes la siguen y los avisos de menciones).
  { tabla: 'files', col: 'record_id', tipos: TODOS, que: 'Archivos', unica: ['source', 'source_ref'] },
  { tabla: 'mensajes', col: 'record_id', tipos: TODOS, que: 'Mensajes' },
  { tabla: 'mensaje_adjuntos', col: 'record_id', tipos: TODOS, que: 'Archivos de mensajes' },
  { tabla: 'conversacion_participantes', col: 'record_id', tipos: TODOS, que: 'Participantes de la conversación', unica: ['user_id'], borrarResto: true },
  { tabla: 'avisos', col: 'record_id', tipos: TODOS, que: 'Avisos' },
  { tabla: 'bocetos', col: 'record_id', tipos: TODOS, que: 'Bocetos' },
  { tabla: 'boceto_envios', col: 'record_id', tipos: ['deal', 'order'], que: 'Bocetos mandados al cliente' },
  { tabla: 'boceto_envios', col: 'contact_id', tipos: CONTACTO, que: 'Bocetos mandados al cliente' },
  { tabla: 'logos', col: 'record_id', tipos: TODOS, que: 'Logos' },
  { tabla: 'marca_registros', col: 'record_id', tipos: ['contact', 'deal'], que: 'Marca del cliente', unica: ['marca_id'], borrarResto: true },
  { tabla: 'charla_propuestas', col: 'record_id', tipos: TODOS, que: 'Propuestas de la charla semanal' },
  { tabla: 'no_conformidades', col: 'record_id', tipos: TODOS, que: 'No conformidades' },
  { tabla: 'encargos', col: 'record_id', tipos: TODOS, que: 'Encargos de Recorridos' },
  { tabla: 'eos_vinculos', col: 'record_id', tipos: TODOS, que: 'Vínculos de EOS', unica: ['cosa', 'cosa_id'], borrarResto: true },
  { tabla: 'logistica_notas', col: 'record_id', tipos: TODOS, que: 'Notas de Logística' },
  { tabla: 'festejos_cierres', col: 'record_id', tipos: TODOS, que: 'Festejos de cierres' },
  // Producción y depósito. El PDV tiene que ir sí o sí: Producción no muestra los de un pedido archivado.
  { tabla: 'produccion', col: 'record_id', tipos: TODOS, que: 'Producción', otroChequeo: true },
  { tabla: 'produccion_cambios', col: 'record_id', tipos: TODOS, que: 'Cambios de Producción' },
  { tabla: 'produccion_auto_asignado', col: 'record_id', tipos: PEDIDO, que: 'Asignación automática de Producción' },
  { tabla: 'clickup_salida', col: 'record_id', tipos: TODOS, que: 'Pendientes para ClickUp' },
  { tabla: 'producto_notas', col: 'record_id', tipos: TODOS, que: 'Notas de producto' },
  { tabla: 'producto_logos', col: 'record_id', tipos: TODOS, que: 'Logos elegidos por producto', unica: ['producto'] },
  { tabla: 'producto_sin_logo', col: 'record_id', tipos: PEDIDO, que: 'Productos que van sin logo', unica: ['producto', 'producto_nombre'] },
  { tabla: 'pedido_np', col: 'record_id', tipos: TODOS, que: 'NP de proveedor', unica: ['producto'] },
  { tabla: 'oc_cliente', col: 'record_id', tipos: TODOS, que: 'Órdenes de compra del cliente' },
  { tabla: 'beneficio_pedido', col: 'record_id', tipos: PEDIDO, que: 'Beneficios al personal', unica: [], borrarResto: true },
  { tabla: 'pedido_tipo_cliente', col: 'record_id', tipos: PEDIDO, que: 'Tipo de cliente', unica: [], borrarResto: true },
  { tabla: 'pedido_tipo_cliente', col: 'mano_company_id', tipos: EMPRESA, que: 'Tipo de cliente (la empresa que ya compraba)' },
  { tabla: 'rotulo_oc', col: 'record_id', tipos: PEDIDO, que: 'Orden de compra para el rótulo', unica: [], borrarResto: true },
  { tabla: 'rotulo_igual', col: 'record_id', tipos: PEDIDO, que: 'Rótulos impresos sin algo que pide el cliente' },
  { tabla: 'cliente_codigos', col: 'record_id', tipos: PEDIDO, que: 'Códigos del cliente (el pedido donde se usaron)' },
  { tabla: 'cliente_senales', col: 'record_id', tipos: PEDIDO, que: 'Lo que se cargó al rotular', unica: ['senal'], borrarResto: true },
  { tabla: 'cliente_lecturas', col: 'record_id', tipos: PEDIDO, que: 'Códigos leídos de la orden de compra', unica: [], borrarResto: true },
  { tabla: 'cliente_lecturas_usos', col: 'record_id', tipos: PEDIDO, que: 'Lecturas con Claude (gasto)' },
  { tabla: 'line_item_tipos', col: 'record_id', tipos: TODOS, que: 'Tipo de los productos', unica: ['code'] },
  { tabla: 'deposito_control', col: 'pedido_id', tipos: PEDIDO, que: 'Controles de Depósito' },
  { tabla: 'deposito_foto', col: 'pedido_id', tipos: PEDIDO, que: 'Fotos de Depósito' },
  // Entrega y remitos. Las direcciones van juntas o no van: sumadas a las del que queda, la entrega saldría dos veces.
  { tabla: 'entrega_direcciones', col: 'record_id', tipos: PEDIDO, que: 'Direcciones de entrega', unica: [] },
  { tabla: 'entrega_expresos', col: 'record_id', tipos: PEDIDO, que: 'Envíos por expreso' },
  { tabla: 'direcciones_revisadas', col: 'record_id', tipos: PEDIDO, que: 'Direcciones revisadas', unica: [] },
  { tabla: 'direcciones_finnegans', col: 'record_id', tipos: PEDIDO, que: 'Direcciones de Finnegans', unica: [] },
  { tabla: 'entregas_avisadas', col: 'record_id', tipos: PEDIDO, que: 'Última entrega avisada', unica: [] },
  { tabla: 'remitos', col: 'record_id', tipos: TODOS, que: 'Remitos' },
  { tabla: 'remito_pedidos', col: 'record_id', tipos: TODOS, que: 'Remitos de varios pedidos', unica: ['remito_id'] },
  { tabla: 'remito_asignaciones', col: 'record_id', tipos: PEDIDO, que: 'Remitos asignados a productos', unica: ['clave'] },
  // Facturación y Finnegans. Dos facturaciones abiertas a la vez no se combinan: mergeRecords frena antes.
  { tabla: 'facturaciones', col: 'record_id', tipos: PEDIDO, que: 'Facturaciones', unica: [], choca: FACTURACION_ABIERTA },
  { tabla: 'facturas_pendientes', col: 'record_id', tipos: PEDIDO, que: 'Facturas con el PDF en camino', unica: ['ie'], borrarResto: true },
  { tabla: 'ordenes_compra', col: 'record_id', tipos: PEDIDO, que: 'Órdenes de compra', unica: ['ie'], borrarResto: true },
  { tabla: 'produccion_oc', col: 'record_id', tipos: PEDIDO, que: 'Órdenes de compra vinculadas a mano' },
  { tabla: 'pedidos_fin_razon', col: 'record_id', tipos: PEDIDO, que: 'Razón social leída de Finnegans', unica: [] },
  // Muestras, consultas y referidos.
  { tabla: 'linkedin_chats', col: 'contact_id', tipos: CONTACTO, que: 'Conversaciones de LinkedIn' },
  { tabla: 'muestras', col: 'order_id', tipos: PEDIDO, que: 'Muestras (por pedido)' },
  { tabla: 'muestras', col: 'deal_id', tipos: NEGOCIO, que: 'Muestras (por negocio)' },
  { tabla: 'muestras', col: 'company_id', tipos: EMPRESA, que: 'Muestras (por empresa)' },
  { tabla: 'cotizaciones', col: 'deal_id', tipos: NEGOCIO, que: 'Cotizaciones de formas.shop' },
  { tabla: 'cotizado_resultados', col: 'deal_id', tipos: NEGOCIO, que: 'Productos cotizados que se vendieron o no', unica: ['clave'], borrarResto: true },
  { tabla: 'consultas', col: 'deal_id', tipos: NEGOCIO, que: 'Consultas (por negocio)' },
  { tabla: 'consultas', col: 'company_id', tipos: EMPRESA, que: 'Consultas (por empresa)' },
  { tabla: 'consultas', col: 'contact_id', tipos: CONTACTO, que: 'Consultas (por contacto)' },
  { tabla: 'referidos', col: 'negocio_id', tipos: NEGOCIO, que: 'Referidos (negocio)' },
  { tabla: 'referidos', col: 'empresa_id', tipos: EMPRESA, que: 'Referidos (empresa)' },
  { tabla: 'referidos', col: 'referidor_empresa_id', tipos: EMPRESA, que: 'Referidos (empresa que refirió)' },
  { tabla: 'referidos', col: 'contacto_id', tipos: CONTACTO, que: 'Referidos (contacto)' },
  { tabla: 'referidos', col: 'referidor_contacto_id', tipos: CONTACTO, que: 'Referidos (contacto que refirió)' },
  // De la empresa.
  { tabla: 'no_conformidades', col: 'company_id', tipos: EMPRESA, que: 'No conformidades (por empresa)' },
  { tabla: 'encargos', col: 'company_id', tipos: EMPRESA, que: 'Encargos de Recorridos (por empresa)' },
  { tabla: 'logistica_notas', col: 'company_id', tipos: EMPRESA, que: 'Notas de Logística (por empresa)' },
  { tabla: 'cliente_pide', col: 'company_id', tipos: EMPRESA, que: 'Cómo trabaja el cliente' },
  { tabla: 'cliente_codigos', col: 'company_id', tipos: EMPRESA, que: 'Códigos del cliente' },
  { tabla: 'cliente_respuestas', col: 'company_id', tipos: EMPRESA, que: 'Lo que se contestó de cómo trabaja' },
  { tabla: 'cliente_senales', col: 'company_id', tipos: EMPRESA, que: 'Lo que se cargó al rotular (por empresa)' },
  { tabla: 'lugares', col: 'company_id', tipos: EMPRESA, que: 'Destinos de Recorridos' },
  { tabla: 'destino_grupos', col: 'company_id', tipos: EMPRESA, que: 'Grupos de destinos' },
  { tabla: 'razones_sociales', col: 'company_id', tipos: EMPRESA, que: 'Razones sociales' },
  { tabla: 'pedidos_cliente_final', col: 'cliente_final_id', tipos: EMPRESA, que: 'Cliente final de pedidos (intermediarios)' },
  { tabla: 'pedidos_cliente_final', col: 'intermediario_id', tipos: EMPRESA, que: 'Pedidos de un intermediario de compra' },
  { tabla: 'produccion_opciones', col: 'company_id', tipos: EMPRESA, que: 'Proveedores e impresores', otroChequeo: true },
  { tabla: 'document_sessions', col: 'company_id', tipos: EMPRESA, que: 'Visitas a documentos (por empresa)' },
  // Del contacto.
  { tabla: 'document_sessions', col: 'contact_id', tipos: CONTACTO, que: 'Visitas a documentos (por contacto)' },
  { tabla: 'document_links', col: 'contact_id', tipos: CONTACTO, que: 'Enlaces de documentos' },
  { tabla: 'darwin_conversaciones', col: 'contact_id', tipos: CONTACTO, que: 'Conversaciones de Darwin' },
  { tabla: 'darwin_resumenes', col: 'contact_id', tipos: CONTACTO, que: 'Resúmenes de Darwin' },
  { tabla: 'empresa_info', col: 'company_id', tipos: EMPRESA, que: 'Información de la empresa', unica: ['clave'], borrarResto: true },
  { tabla: 'empresa_investigaciones', col: 'company_id', tipos: EMPRESA, que: 'Investigaciones de la empresa' },
  { tabla: 'investigacion_dia', col: 'company_id', tipos: EMPRESA, que: 'Búsqueda diaria de la empresa', unica: ['dia'], borrarResto: true },
  { tabla: 'mk_segmento_contactos', col: 'contact_id', tipos: CONTACTO, que: 'Listas de Marketing', unica: ['segmento_id'], borrarResto: true },
  { tabla: 'mk_historial', col: 'contact_id', tipos: CONTACTO, que: 'Historial de permisos de Marketing' },
  { tabla: 'mk_envios', col: 'contact_id', tipos: CONTACTO, que: 'Envíos de campañas' },
  { tabla: 'sec_envios', col: 'contact_id', tipos: CONTACTO, que: 'Mails de secuencias' },
];

// Las que apuntan a un registro y no van por la lista, con el motivo.
export const NO_PASA: Record<string, string> = {
  'linkedin_chats.sugerido_id': 'Sugerencia por nombre: se busca de nuevo la próxima vez que se mueve la conversación.',
  'associations.from_id': 'mergeRecords la copia a mano (los dos sentidos y sin asociarse a sí mismo).',
  'associations.to_id': 'mergeRecords la copia a mano (los dos sentidos y sin asociarse a sí mismo).',
  'activity_links.record_id': 'mergeRecords la copia a mano.',
  'logos.company_id': 'mergeRecords (logosAEmpresaSql): además decide cuál queda de principal.',
  'empresa_compras_anio.company_id': 'Se calcula cada mañana desde Finnegans: la que queda suma las razones sociales de las dos.',
  'pedido_tipo_cliente.ant_company_id': 'Se recalcula cada mañana (tipoCliente.ts).',
  'pedido_tipo_cliente.ant_record_id': 'Se recalcula cada mañana (tipoCliente.ts).',
  'marcas_cliente.company_id': 'mergeRecords (marcasAEmpresaSql): además une las que se llaman igual, con sus logos.',
  'grupo_empresas.company_id': 'mergeRecords (grupoAEmpresa): además une los dos grupos.',
  'mk_estado.contact_id': 'mergeRecords: un permiso solo pasa si los dos contactos tienen la misma casilla.',
  'line_items.record_id': 'Se borran y se vuelven a leer de Finnegans en el que queda.',
  'line_item_sync.record_id': 'Se borra para que los productos se vuelvan a leer.',
  'changes.record_id': 'El historial de cada registro queda en el suyo; en el que queda se anota la combinación.',
  'finnegans_remitos_revision.record_id': 'Marca de última lectura: sin ella, el que queda se lee antes.',
  'pedido_sincro.record_id': 'Marca de «Sincronizar ahora»: vale la del que queda.',
  'pedidos_eliminados.record_id': 'Dice que ese pedido se eliminó en Finnegans: es del archivado, no del que queda (eliminadosFin.ts).',
  'pedidos_eliminados.recarga_id': 'El pedido que lo reemplazó en Finnegans: si ese se combina a mano, ya no hay nada que decidir.',
  'propietarios_cola.record_id': 'Cola de recálculo: mergeRecords recalcula el que queda en el momento.',
};

export interface Consulta { sql: string; binds: unknown[] }

// La fila `x` no se pasa a `destino` porque ahí ya hay una que vale por ella.
const yaHay = (r: Regla, destino: string) => `${r.choca ? `x.${r.choca} AND ` : ''}EXISTS (SELECT 1 FROM ${r.tabla} q WHERE q.${r.col} = ${destino}${
  r.unica!.map((c) => ` AND q.${c} = x.${c}`).join('')}${r.choca ? ` AND q.${r.choca}` : ''})`;

// Las consultas que pasan todo lo de `de` a `a`.
export function pasarSql(tipo: ObjectType, de: number, a: number): Consulta[] {
  const out: Consulta[] = [];
  for (const r of PASA) {
    if (!r.tipos.includes(tipo)) continue;
    out.push(r.unica
      ? { sql: `UPDATE OR IGNORE ${r.tabla} AS x SET ${r.col} = ?1 WHERE x.${r.col} = ?2 AND NOT (${yaHay(r, '?1')})`, binds: [a, de] }
      : { sql: `UPDATE ${r.tabla} SET ${r.col} = ? WHERE ${r.col} = ?`, binds: [a, de] });
    if (r.borrarResto) out.push({ sql: `DELETE FROM ${r.tabla} WHERE ${r.col} = ?`, binds: [de] });
  }
  if (tipo === 'company') out.push(...paradasSql(de, a));
  return out;
}

// Las paradas de la Ruta del día de una empresa se guardan por su clave «e:<empresa>» (claveParada y claveEncargo, en
// cronograma.ts): lo que marcó el chofer, el horario, el remito de traslado y el orden de la ruta.
export const TABLAS_CON_PARADA = ['cronograma_visitas', 'cronograma_horas', 'remitos_traslado', 'entrega_directo', 'cronograma_bultos', 'deposito_bultos'];
function paradasSql(de: number, a: number): Consulta[] {
  const binds = [`e:${a}`, `e:${de}`];
  return [
    ...TABLAS_CON_PARADA.map((t) => ({ sql: `UPDATE OR IGNORE ${t} SET clave = ?1 WHERE clave = ?2`, binds })),
    { sql: 'UPDATE encargos SET junto_a = ?1 WHERE junto_a = ?2', binds },
    { sql: `UPDATE cronograma_rutas SET orden = replace(orden, '"' || ?2 || '"', '"' || ?1 || '"') WHERE instr(orden, '"' || ?2 || '"') > 0`, binds },
  ];
}

// Para Salud del Hub: cuánto quedó en registros que ya se combinaron. No cuenta lo que no se pasa porque el que quedó ya
// tiene lo suyo.
const SUELTAS = PASA.filter((r) => !r.otroChequeo);
// Arranca por los combinados (índice records_combinados), que son pocos, y no por la tabla entera.
const sueltasSql = (r: Regla) => `FROM records d CROSS JOIN ${r.tabla} x ON x.${r.col} = d.id WHERE d.merged_into IS NOT NULL${r.unica ? ` AND NOT (${yaHay(r, 'd.merged_into')})` : ''}`;
export const contarSueltas = () => SUELTAS.map((r) => ({ que: r.que, sql: `SELECT COUNT(*) AS n, MIN(d.merged_into) AS id, MIN(d.object_type) AS tipo ${sueltasSql(r)}` }));

// Para «Arreglar»: pasa lo suelto de todos los combinados de una vez, una consulta por tabla. De a un registro no se puede:
// son cientos, y cada pedido al Hub tiene un tope de consultas. Mueve un paso por corrida (A → B → C lleva dos).
const DESTINO = (col: string) => `(SELECT d.merged_into FROM records d WHERE d.id = x.${col})`;
const COMBINADOS = 'SELECT id FROM records WHERE merged_into IS NOT NULL';
export function arreglarSueltasSql(): string[] {
  const deEmpresa = (col: string) => `SET ${col} = (SELECT 'e:' || d.merged_into FROM records d WHERE d.id = CAST(substr(x.${col}, 3) AS INTEGER))
    WHERE x.${col} IN (SELECT 'e:' || id FROM records WHERE merged_into IS NOT NULL AND object_type = 'company')`;
  return [
    ...SUELTAS.map((r) => {
      const a = DESTINO(r.col);
      // Si va todo junto o nada (direcciones de entrega) y dos registros se combinaron en el mismo, pasa lo de uno solo.
      const uno = r.unica && !r.unica.length
        ? ` AND x.${r.col} = (SELECT MIN(y.${r.col}) FROM ${r.tabla} y JOIN records e ON e.id = y.${r.col} WHERE e.merged_into = ${a})` : '';
      return `UPDATE OR IGNORE ${r.tabla} AS x SET ${r.col} = ${a} WHERE x.${r.col} IN (${COMBINADOS})${r.unica ? ` AND NOT (${yaHay(r, a)})${uno}` : ''}`;
    }),
    ...TABLAS_CON_PARADA.map((t) => `UPDATE OR IGNORE ${t} AS x ${deEmpresa('clave')}`),
    `UPDATE encargos AS x ${deEmpresa('junto_a')}`,
  ];
}
