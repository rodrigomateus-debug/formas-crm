import { AsyncLocalStorage } from 'node:async_hooks';

// «Hoy» de prueba: las pruebas de punta a punta del cronograma usan pedidos con fechas fijas (el ingreso del proveedor el
// 16/11, la entrega de la caja el 24/11…) y para que den lo mismo cualquier día mandan el encabezado `x-hoy-prueba`
// (AAAA-MM-DD). Solo vale en desarrollo (con DEV_USER_EMAIL, que en producción no está): ahí, mientras dura ese pedido,
// hoyBsAs() (cronograma.ts) devuelve ese día. El cron y producción siguen con el día de verdad.
const hoyPrueba = new AsyncLocalStorage<string>();

export const hoyDePrueba = () => hoyPrueba.getStore();

export function conHoyDePrueba<T>(env: { DEV_USER_EMAIL?: string }, req: Request, fn: () => Promise<T>): Promise<T> {
  const h = env.DEV_USER_EMAIL ? req.headers.get('x-hoy-prueba') : null;
  return h && /^\d{4}-\d{2}-\d{2}$/.test(h) ? hoyPrueba.run(h, fn) : fn();
}
