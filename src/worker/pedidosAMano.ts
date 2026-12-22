// Pedidos a mano (pedido de Rodrigo del 18/12/2026): «deshabilitemos la opción de crear pedidos a los usuarios, por ahora. Ni por
// API ni por el uso normal. Que los puedan mover, editar, cambiar lo que quieran pero NO crear nuevos, ya que los pedidos vienen
// de una integración de Finnegans».
//
// - Nadie crea pedidos: ni la pantalla («Crear pedido», «+» del tablero, «Crear pedido nuevo» de la ficha, clonar, importar), ni
//   la API (POST /records/order, /records/order/:id/clone, /import/order, la API compatible con HubSpot), ni Claude
//   (create_record, clonar_registro). Vale también para los administradores.
// - Los procesos automáticos siguen: «Traer pedidos nuevos» y la lectura de Finnegans (pedidosfin.ts) y la de ClickUp
//   (clickup.ts) crean con `system: true`, que no pasa por acá.
// - La llave «Crear pedidos a mano» (Configuración → Integraciones → Pedidos), apagada, deja crear solo a los administradores
//   si algún día hace falta. Se guarda en settings ('pedidos_a_mano': 'admin' | 'no').
// - En desarrollo (DEV_USER_EMAIL) sin nada guardado queda como antes, para que las pruebas armen sus pedidos; la prueba de
//   esto (test/pedidos-sin-crear.test.mjs) guarda la llave y la vuelve a borrar.
import { HttpError, type Ctx } from './env';

export type PedidosAMano = 'no' | 'admin' | 'todos';
const CLAVE = 'pedidos_a_mano';
export const MENSAJE_SIN_PEDIDOS = 'Los pedidos vienen de Finnegans: no se crean a mano en el Hub. Cargalo en Finnegans y entra solo (en Producción, «Traer pedidos nuevos» lo trae ya). Acá se pueden mover y editar.';

// Lo de desarrollo se fija una vez por pedido HTTP (index.ts no pasa env a createRecord): lo marca el middleware de api.ts.
let enDesarrollo = false;
export function marcarDesarrollo(dev: boolean) { enDesarrollo = dev; }

export async function pedidosAMano(db: D1Database): Promise<PedidosAMano> {
  const r = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(CLAVE).first<{ value: string }>();
  return modoPedidos(r?.value);
}

export function modoPedidos(valor?: string | null): PedidosAMano {
  if (valor === 'admin' || valor === 'no') return valor;
  return enDesarrollo ? 'todos' : 'no';
}

// ¿Puede esta persona crear un pedido a mano? (para la pantalla: /meta y la ficha).
export async function puedeCrearPedidos(db: D1Database, ctx: Ctx) {
  return permiteCrearPedidos(await pedidosAMano(db), ctx);
}

export function permiteCrearPedidos(modo: PedidosAMano, ctx: Ctx) {
  return modo === 'todos' || (modo === 'admin' && ctx.user.role === 'admin');
}

// En createRecord: todo alta de pedido que no viene de un proceso automático (system) pasa por acá.
export async function assertCrearPedido(db: D1Database, ctx: Ctx) {
  if (await puedeCrearPedidos(db, ctx)) return;
  const modo = await pedidosAMano(db);
  throw new HttpError(403, modo === 'admin' ? `${MENSAJE_SIN_PEDIDOS} Solo un administrador puede crear uno a mano.` : MENSAJE_SIN_PEDIDOS);
}

// Configuración: solo administradores. `admin` = llave prendida (solo ellos crean); `no` = apagada (nadie).
export async function guardarPedidosAMano(db: D1Database, ctx: Ctx, prendida: unknown) {
  if (ctx.user.role !== 'admin') throw new HttpError(403, 'Solo un administrador cambia esta llave.');
  if (ctx.realUser) throw new HttpError(403, 'Mirando como otra persona no se cambia nada.');
  if (typeof prendida !== 'boolean') throw new HttpError(400, 'Falta «prendida» (sí o no).');
  await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').bind(CLAVE, prendida ? 'admin' : 'no').run();
  return { prendida, modo: prendida ? 'admin' : 'no' };
}
