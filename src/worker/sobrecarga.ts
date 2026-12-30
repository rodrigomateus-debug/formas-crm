import { HttpError } from './env';

// «D1 DB is overloaded» (pedido de Rodrigo del 01/12/2026): D1 atiende una consulta por vez por base; si se le juntan
// muchas, rechaza las que no entran en la cola. Es pasajero: se reintenta unas veces acá y, si sigue, se contesta 429 con
// Retry-After para que la integración (Darwin) vuelva a mandar sola, en vez de un 500 que no reintenta.
// Los mensajes son los que documenta Cloudflare como reintentables (developers.cloudflare.com/d1/observability/debug-d1).
// «exceeded its CPU time limit and was reset» (03/12/2026, al entrar con Google): otra consulta pesada hizo reiniciar la
// base y se cayeron las que estaban en curso; vuelve a andar sola.
// «Currently processing a long-running export» (guardia del 30/12/2026): mientras se saca el respaldo diario, D1 rechaza todo lo
// demás sin correrlo. Dura lo que tarda en exportar; repetir un cambio es tan seguro como con la cola llena.
const REINTENTABLE = /overloaded|exceeded its CPU time limit|was reset|too many requests queued|network connection lost|storage operation exceeded timeout|storage caused object to be reset|object to be reset|cannot resolve D1 DB due to transient issue|internal error in D1 DB storage|currently processing a long-running (export|import)/i;

export const esSobrecargaD1 = (e: unknown) => REINTENTABLE.test(String((e as Error)?.message ?? e));

// «ReadableStream received over RPC disconnected prematurely» (guardia del 22/12/2026): D1 cortó la conexión mientras mandaba
// la respuesta. También es pasajero, pero no dice si la consulta llegó a correr: solo se repite solo lo que lee. Un cambio
// sigue contestando el error de siempre, para no hacerlo dos veces.
const RESPUESTA_CORTADA = /ReadableStream received over RPC disconnected prematurely/i;

export const esPasajeroD1 = (metodo: string, e: unknown) => esSobrecargaD1(e)
  || (/^(GET|HEAD)$/i.test(metodo) && RESPUESTA_CORTADA.test(String((e as Error)?.message ?? e)));

export const REINTENTAR_EN_S = 60;

export class Sobrecarga extends HttpError {
  constructor(public causa: string) {
    super(429, `La base del CRM está con mucha carga en este momento (${causa}). Volvé a mandar en ${REINTENTAR_EN_S} segundos.`, { reintentar: true });
  }
}

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Corre `fn` y, si D1 contesta que está sobrecargada, la vuelve a correr (≈0,3 s, 1 s y 2,5 s después, con algo de azar
// para no volver todos juntos). `fn` tiene que poder repetirse: las altas de las integraciones buscan antes de crear.
// Si no sale, tira Sobrecarga (429).
export async function conReintentos<T>(fn: () => Promise<T>, esperas = [300, 1000, 2500]): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (!esSobrecargaD1(e)) throw e;
      if (i >= esperas.length) throw new Sobrecarga((e as Error).message);
      await esperar(esperas[i] * (0.75 + Math.random() / 2));
    }
  }
}

export const cabecerasReintento = () => ({ 'retry-after': String(REINTENTAR_EN_S) });
