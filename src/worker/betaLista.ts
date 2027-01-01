// Lo que está en prueba en el Hub (pedido de Rodrigo del 23/12/2026; docs/BETA.md). ES EL ÚNICO LUGAR: la etiqueta «Beta» del menú
// y del título (web/src/beta.tsx), Salud del Hub, el aviso de «ya se puede sacar» y el conector salen de esta lista.
//
// Una función nueva que se publica sin terminar se agrega acá, con lo que tiene que pasar para darla por terminada:
// - `sql`: se mide solo. Devuelve { n }; se cumple al llegar a `meta` (o, con `maximo`, si no la pasa).
// - `hecho`: algo que falta construir o probar. Lo pasa a true el PR que lo completa.
// Sin imports: también lo leen las pruebas (test/beta.test.mjs).

export type Criterio =
  | { texto: string; sql: string; meta: number; maximo?: boolean; pct?: boolean }
  | { texto: string; hecho: boolean };
export interface FuncionBeta {
  clave: string;          // la de <Beta de="…" />
  nombre: string;
  ruta?: string;          // su pantalla; sin ella, se abre adentro de otra (la etiqueta va en su ventana)
  desde: string;          // AAAA-MM-DD; si una función vuelve a entrar en beta, fecha nueva
  criterios: Criterio[];
}

const DIAS_SIN_ERRORES = 14;
// Ningún error del Hub que la nombre (ruta, mensaje o detalle) en las últimas dos semanas, y al menos dos semanas en prueba.
const sinErrores = (palabra: string): Criterio => ({
  texto: `Errores en los últimos ${DIAS_SIN_ERRORES} días`,
  sql: `SELECT COUNT(*) AS n FROM hub_errores WHERE ultima >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-${DIAS_SIN_ERRORES} days')
    AND instr(lower(COALESCE(ruta, '') || ' ' || mensaje || ' ' || COALESCE(detalle, '')), '${palabra}') > 0`,
  meta: 0, maximo: true,
});
const dias = (desde: string, meta: number): Criterio => ({
  texto: 'Días en prueba', sql: `SELECT CAST(julianday('now', '-3 hours') - julianday('${desde}') AS INTEGER) AS n`, meta,
});
// Las charlas que terminaron de verdad, sin las de los administradores (son pruebas).
const CHARLAS_HECHAS = `charlas c JOIN users u ON u.id = c.user_id WHERE u.role <> 'admin' AND c.estado IN ('para_revisar', 'revisada')`;

// Los bocetos que se hicieron con el Boceteador del Hub, sin los de los administradores.
const BOCETOS_HECHOS = `bocetos b JOIN users u ON u.id = b.user_id WHERE u.role <> 'admin' AND b.datos_drive_id IS NOT NULL`;

// Los mails de las secuencias, sin los de los administradores.
const MAILS_SECUENCIAS = `sec_tandas t JOIN users u ON u.id = t.user_id AND u.role <> 'admin' CROSS JOIN sec_envios e ON e.tanda_id = t.id AND e.estado = 'enviado'`;

// Los mails al impresor, sin los de los administradores.
const MAILS_IMPRESOR = `produccion_mails m JOIN users u ON u.id = m.user_id WHERE u.role <> 'admin'`;

// Los mails de bocetos a clientes, sin los de los administradores ni las pruebas a casillas de la casa.
const BOCETOS_CLIENTE = `boceto_envios e JOIN users u ON u.id = e.user_id WHERE u.role <> 'admin' AND e.para NOT LIKE '%@formas%'`;

export const BETA: FuncionBeta[] = [
  {
    // Intermediarios de compra (docs/INTERMEDIARIOS.md): sin pantalla propia, la etiqueta va en las tarjetas de la ficha.
    clave: 'intermediarios', nombre: 'Intermediarios de compra', desde: '2026-12-24',
    criterios: [
      { texto: 'Empresas marcadas como intermediario', meta: 2,
        sql: "SELECT COUNT(*) AS n FROM records WHERE object_type = 'company' AND archived = 0 AND json_extract(props, '$.intermediario') IN (1, 'true')" },
      { texto: 'Pedidos con cliente final', sql: 'SELECT COUNT(*) AS n FROM pedidos_cliente_final', meta: 20 },
      { texto: 'Rodrigo revisó las marcas genéricas y dudosas de la propuesta', hecho: false },
      dias('2026-12-24', 14),
      sinErrores('intermediario'),
    ],
  },
  {
    clave: 'charla', nombre: 'Charla semanal', ruta: '/charla', desde: '2026-12-23',
    criterios: [
      { texto: 'La charla de los lunes, prendida', sql: "SELECT COUNT(*) AS n FROM settings WHERE key = 'charlas' AND json_extract(value, '$.activa') = 1", meta: 1 },
      { texto: 'Comerciales que ya la hicieron', sql: `SELECT COUNT(DISTINCT c.user_id) AS n FROM ${CHARLAS_HECHAS}`, meta: 6 },
      { texto: 'Semanas en que la hicieron 3 comerciales o más',
        sql: `SELECT COUNT(*) AS n FROM (SELECT c.semana FROM ${CHARLAS_HECHAS} GROUP BY c.semana HAVING COUNT(DISTINCT c.user_id) >= 3)`, meta: 3 },
      // De lo que revisaron: si descartan mucho, la charla todavía entiende mal. Con menos de 20 revisados no dice nada (sin dato).
      { texto: 'Cambios propuestos que aprobaron', pct: true, meta: 70,
        sql: `SELECT CASE WHEN COUNT(*) >= 20 THEN CAST(100.0 * SUM(p.estado = 'aprobada') / COUNT(*) AS INTEGER) END AS n
          FROM charla_propuestas p WHERE p.estado IN ('aprobada', 'descartada', 'error')
            AND p.charla_id IN (SELECT c.id FROM charlas c JOIN users u ON u.id = c.user_id WHERE u.role <> 'admin')` },
      dias('2026-12-23', 14),
      sinErrores('charla'),
    ],
  },
  {
    clave: 'secuencias', nombre: 'Secuencias', ruta: '/secuencias', desde: '2026-12-23',
    criterios: [
      { texto: 'Los envíos, prendidos', sql: "SELECT COUNT(*) AS n FROM settings WHERE key = 'secuencias' AND json_extract(value, '$.activo') = 1", meta: 1 },
      { texto: 'Comerciales que terminaron de mandar una',
        sql: "SELECT COUNT(DISTINCT t.user_id) AS n FROM sec_tandas t JOIN users u ON u.id = t.user_id WHERE t.estado = 'enviada' AND u.role <> 'admin'", meta: 3 },
      { texto: 'Mails enviados', sql: `SELECT COUNT(*) AS n FROM ${MAILS_SECUENCIAS}`, meta: 500 },
      { texto: 'Mails que rebotaron', pct: true, maximo: true, meta: 3,
        sql: `SELECT CASE WHEN COUNT(*) >= 100 THEN round(100.0 * SUM(e.rebote_at IS NOT NULL) / COUNT(*), 1) END AS n
          FROM ${MAILS_SECUENCIAS}` },
      { texto: 'La parte de interesados (la tarea para seguir a quien miró el catálogo)', hecho: true },
      dias('2026-12-23', 14),
      sinErrores('secuencia'),
    ],
  },
  {
    // «Nuevo boceto» y «Repetir con cambios» sin salir del Hub. `datos_drive_id`: se hizo ahí y se puede volver a abrir; el que se
    // toma de un negocio lleva el mismo, por eso se cuentan distintos.
    clave: 'boceteador', nombre: 'Boceteador en el Hub', desde: '2026-12-23',
    criterios: [
      { texto: 'Personas que guardaron un boceto', sql: `SELECT COUNT(DISTINCT b.user_id) AS n FROM ${BOCETOS_HECHOS}`, meta: 3 },
      { texto: 'Bocetos guardados', sql: `SELECT COUNT(DISTINCT b.datos_drive_id) AS n FROM ${BOCETOS_HECHOS}`, meta: 10 },
      { texto: 'De esos, repetidos con cambios', sql: `SELECT COUNT(DISTINCT b.datos_drive_id) AS n FROM ${BOCETOS_HECHOS} AND b.nota IS NOT NULL`, meta: 3 },
      dias('2026-12-23', 14),
      sinErrores('boceteador'),
    ],
  },
  {
    // El mail al impresor que sale desde el Hub, con fotos y adjuntos (mailImpresor.ts): sin los de los administradores.
    clave: 'mail-impresor', nombre: 'Mail al impresor', desde: '2026-12-23',
    criterios: [
      { texto: 'Personas de Producción que mandaron uno', sql: `SELECT COUNT(DISTINCT m.user_id) AS n FROM ${MAILS_IMPRESOR} AND m.estado = 'enviado'`, meta: 2 },
      { texto: 'Mails enviados', sql: `SELECT COUNT(*) AS n FROM ${MAILS_IMPRESOR} AND m.estado = 'enviado'`, meta: 10 },
      // Uno que se cortó queda así para siempre: cuentan los de las últimas dos semanas.
      { texto: `Mails que Gmail no confirmó en los últimos ${DIAS_SIN_ERRORES} días`,
        sql: `SELECT COUNT(*) AS n FROM ${MAILS_IMPRESOR} AND m.estado <> 'enviado' AND m.at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-${DIAS_SIN_ERRORES} days')`, meta: 0, maximo: true },
      dias('2026-12-23', 14),
      sinErrores('-impresor'),   // las rutas: borrador-impresor y mail-impresor
    ],
  },
  {
    // «Mandar bocetos al cliente» y «Qué contestó el cliente» (bocetosCliente.ts). Se abren desde el pedido y el negocio.
    clave: 'bocetos-cliente', nombre: 'Bocetos al cliente', desde: '2026-12-24',
    criterios: [
      { texto: 'Personas que mandaron bocetos', sql: `SELECT COUNT(DISTINCT e.user_id) AS n FROM ${BOCETOS_CLIENTE} AND e.estado = 'enviado'`, meta: 3 },
      { texto: 'Mails enviados', sql: `SELECT COUNT(*) AS n FROM ${BOCETOS_CLIENTE} AND e.estado = 'enviado'`, meta: 15 },
      { texto: 'Mails con la respuesta del cliente anotada', sql: `SELECT COUNT(*) AS n FROM ${BOCETOS_CLIENTE} AND EXISTS (SELECT 1 FROM boceto_envio_items i WHERE i.envio_id = e.id AND i.respuesta IS NOT NULL)`, meta: 10 },
      dias('2026-12-24', 14),
      sinErrores('bocetos/cliente'),
    ],
  },
  {
    // Las cotizaciones de formas.shop (docs/STP-API.md): la tienda todavía no tiene su parte.
    clave: 'cotizaciones', nombre: 'Cotizaciones de formas.shop', desde: '2026-12-23',
    criterios: [
      { texto: 'Comerciales con cotizaciones en sus negocios', sql: 'SELECT COUNT(DISTINCT owner_id) AS n FROM cotizaciones WHERE deal_id IS NOT NULL', meta: 3 },
      { texto: 'Cotizaciones que entraron solas', sql: 'SELECT COUNT(*) AS n FROM cotizaciones', meta: 20 },
      { texto: 'Montos elegidos desde una cotización', sql: 'SELECT COUNT(*) AS n FROM cotizaciones WHERE elegido IS NOT NULL', meta: 5 },
      dias('2026-12-23', 14),
      sinErrores('cotizacion'),
    ],
  },
  {
    // Los rótulos de las cajas (docs/ROTULOS.md). No se guarda nada al imprimir, así que el uso no se mide.
    clave: 'rotulos', nombre: 'Rótulos de las cajas', desde: '2026-12-23',
    criterios: [
      { texto: 'Impresos en la Zebra de verdad, con el tamaño justo y el QR leído', hecho: false },
      dias('2026-12-23', 14),
      sinErrores('rotulos'),
    ],
  },
  {
    // El Rotulador (web/rotulador, docs/ROTULOS.md). No se guarda nada al imprimir, así que el uso no se mide.
    clave: 'rotulador', nombre: 'Rotulador', desde: '2026-12-28',
    criterios: [
      { texto: 'Usado una semana por la mesa con entregas de verdad, también divididas', hecho: false },
      dias('2026-12-28', 14),
      sinErrores('rotulador'),
    ],
  },
  {
    // Cómo trabaja cada cliente (docs/CLIENTE-PIDE.md): lo que pide en el rótulo, sus códigos y su orden de compra.
    clave: 'cliente-pide', nombre: 'Cómo trabaja este cliente', desde: '2026-12-29',
    criterios: [
      { texto: 'Un cliente que pide sus códigos, impreso con ellos en una entrega de verdad', hecho: false },
      { texto: 'La orden de compra de Finnegans llega sola a un rótulo', hecho: true },
      { texto: 'Una pregunta del Hub contestada en el Depósito, en una entrega de verdad', hecho: false },
      { texto: 'Códigos encontrados en un mail o una orden de compra de verdad, bien emparejados', hecho: false },
      dias('2026-12-29', 14),
      sinErrores('cliente-pide'),
    ],
  },
  {
    // Beneficios al personal (docs/BENEFICIOS.md): los pedidos de la gente de la casa, aparte de las ventas.
    clave: 'beneficios', nombre: 'Beneficios al personal', desde: '2026-12-29',
    criterios: [
      { texto: 'Pedidos nuevos que el Hub reconoció solo', sql: "SELECT COUNT(*) AS n FROM beneficio_pedido WHERE origen = 'auto' AND estado = 'si'", meta: 5 },
      { texto: 'Pedidos sin confirmar', sql: "SELECT COUNT(*) AS n FROM beneficio_pedido WHERE estado = 'dudoso'", meta: 0, maximo: true },
      dias('2026-12-29', 14),
      sinErrores('beneficio'),
    ],
  },
  {
    // Quién está usando el Hub ahora (docs/PRESENCIA.md). No se guarda nada, así que el uso no se mide.
    clave: 'presencia', nombre: 'Quién está en el Hub', desde: '2026-12-24',
    criterios: [
      { texto: 'Mirado un día de trabajo con el equipo: aparecen y desaparecen bien, y la base sigue igual', hecho: false },
      dias('2026-12-24', 14),
      sinErrores('presencia'),
    ],
  },
  {
    // LinkedIn con Inbound Tools (inbound.ts, docs/LINKEDIN.md): primero la conexión y el permiso de cada persona.
    // Sin `ruta`: es una pestaña de Analíticas, que no está en beta.
    clave: 'linkedin', nombre: 'LinkedIn', desde: '2026-12-28',
    criterios: [
      { texto: 'Inbound Tools, conectado', sql: 'SELECT COUNT(*) AS n FROM inbound_conexion WHERE error IS NULL', meta: 1 },
      { texto: 'Comerciales que permitieron leer su LinkedIn', sql: "SELECT COUNT(*) AS n FROM users WHERE linkedin_permiso = 1 AND active = 1 AND role <> 'admin'", meta: 3 },
      { texto: 'La actividad de cada comercial', hecho: true },
      { texto: 'Resúmenes del día escritos en contactos', sql: "SELECT COUNT(*) AS n FROM linkedin_resumenes WHERE estado = 'hecho'", meta: 10 },
      dias('2026-12-28', 14),
      sinErrores('linkedin'),
    ],
  },
  {
    // La pestaña «Información» de la empresa (docs/INFORMACION-EMPRESAS.md): lo que investiga el Claude de cada ejecutiva.
    clave: 'informacion-empresas', nombre: 'Información de las empresas', desde: '2026-12-29',
    criterios: [
      { texto: 'Personas que investigaron 3 empresas o más',
        sql: `SELECT COUNT(*) AS n FROM (SELECT v.user_id FROM empresa_investigaciones v JOIN users u ON u.id = v.user_id
          WHERE v.terminada_at IS NOT NULL AND u.role <> 'admin' GROUP BY v.user_id HAVING COUNT(DISTINCT v.company_id) >= 3)`, meta: 2 },
      { texto: 'Personas a las que les corrió la búsqueda diaria esta semana', sql: "SELECT COUNT(*) AS n FROM investigacion_diaria WHERE activa = 1 AND ultima_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-7 days')", meta: 3 },
      { texto: 'Posibles pedidos que terminaron en una tarea', sql: 'SELECT COUNT(*) AS n FROM empresa_info WHERE tarea_id IS NOT NULL', meta: 5 },
      // Si descartan mucho, la lista de lo que hay que buscar está mal. Con menos de 20 datos no dice nada.
      { texto: 'Posibles pedidos y novedades descartados', pct: true, maximo: true, meta: 30,
        sql: "SELECT CASE WHEN COUNT(*) >= 20 THEN CAST(100.0 * SUM(estado = 'descartado') / COUNT(*) AS INTEGER) END AS n FROM empresa_info WHERE tipo IN ('disparador', 'novedad')" },
      dias('2026-12-29', 14),
      sinErrores('/informacion'),
      { ...sinErrores('investigacion_'), texto: 'Errores desde Claude en los últimos días' },
    ],
  },
  {
    clave: 'tipo-cliente', nombre: 'Tipo de cliente de los pedidos', desde: '2026-12-31',
    criterios: [
      { texto: 'Pedidos con su tipo de cliente', sql: 'SELECT COUNT(*) AS n FROM pedido_tipo_cliente', meta: 500 },
      // Si corrigen muchos, la regla o los grupos están mal.
      { texto: 'Pedidos corregidos a mano', pct: true, maximo: true, meta: 10,
        sql: 'SELECT CASE WHEN COUNT(*) >= 100 THEN CAST(100.0 * SUM(mano IS NOT NULL AND mano != tipo) / COUNT(*) AS INTEGER) END AS n FROM pedido_tipo_cliente' },
      dias('2026-12-31', 14),
      sinErrores('tipo-cliente'),
    ],
  },
  {
    // EOS (docs/EOS.md). Los criterios son los del informe del trimestre: si la reunión se hace todas las semanas y sirve.
    clave: 'eos', nombre: 'EOS', ruta: '/eos', desde: '2026-12-31',
    criterios: [
      { texto: 'Reuniones hechas de punta a punta', sql: 'SELECT COUNT(*) AS n FROM eos_reuniones WHERE terminada_at IS NOT NULL AND notas_at IS NOT NULL', meta: 8 },
      { texto: 'Números del tablero cargados la última semana', pct: true, meta: 90,
        sql: "SELECT CAST(100.0 * COUNT(v.valor) / NULLIF(COUNT(*), 0) AS INTEGER) AS n FROM eos_numeros n JOIN eos_equipos e ON e.id = n.equipo_id AND e.activo = 1 LEFT JOIN eos_valores v ON v.numero_id = n.id AND v.semana = date('now', '-3 hours', 'weekday 0', '-13 days') WHERE n.archivado_at IS NULL" },
      { texto: 'Asuntos resueltos', sql: 'SELECT COUNT(*) AS n FROM eos_asuntos WHERE resuelto_at IS NOT NULL', meta: 25 },
      { texto: 'El repaso de Claude al final de la reunión', hecho: true },
      { texto: 'EOS en el Inicio de cada uno', hecho: true },
      dias('2026-12-31', 28),
      sinErrores('/eos/'),
    ],
  },
  {
    clave: 'marcas-cliente', nombre: 'Marcas del cliente', desde: '2026-12-30',
    criterios: [
      { texto: 'Empresas con dos marcas o más', sql: "SELECT COUNT(*) AS n FROM (SELECT company_id FROM marcas_cliente WHERE estado = 'activa' GROUP BY company_id HAVING COUNT(*) >= 2)", meta: 10 },
      { texto: 'Logos ordenados por marca', sql: 'SELECT COUNT(*) AS n FROM logos WHERE marca_id IS NOT NULL AND archived = 0', meta: 20 },
      // De lo que propuso el Hub y alguien revisó: si descartan casi todo, la búsqueda no sirve. Con menos de 20 no dice nada.
      { texto: 'Marcas propuestas que se confirmaron', pct: true, meta: 50,
        sql: "SELECT CASE WHEN COUNT(*) >= 20 THEN CAST(100.0 * SUM(estado = 'activa') / COUNT(*) AS INTEGER) END AS n FROM marcas_cliente WHERE origen IS NOT NULL AND estado != 'propuesta'" },
      { texto: 'Negocios y contactos con su marca', sql: "SELECT COUNT(DISTINCT record_id) AS n FROM marca_registros WHERE estado = 'si'", meta: 50 },
      { texto: 'La marca en pedidos, Producción y Depósito', hecho: false },
      dias('2026-12-30', 14),
      sinErrores('marcas'),
    ],
  },
];

export interface CriterioMedido { texto: string; ok: boolean; valor: string }

// Cómo está un criterio: `n` es lo que dio su consulta (null: todavía no hay con qué medirlo, no se da por cumplido).
export function medirCriterio(c: Criterio, n: number | null | undefined): CriterioMedido {
  if ('hecho' in c) return { texto: c.texto, ok: c.hecho, valor: c.hecho ? 'Hecho' : 'Falta' };
  if (n == null) return { texto: c.texto, ok: false, valor: 'Sin datos todavía' };
  const f = (x: number) => `${x.toLocaleString('es-AR')}${c.pct ? ' %' : ''}`;
  const ok = c.maximo ? n <= c.meta : n >= c.meta;
  const valor = c.maximo ? (c.meta ? `${f(n)} (máximo ${f(c.meta)})` : f(n))
    : c.meta === 1 && !c.pct ? (ok ? 'Sí' : 'No') : c.pct ? `${f(n)} (mínimo ${f(c.meta)})` : `${f(n)} de ${f(c.meta)}`;
  return { texto: c.texto, ok, valor };
}
