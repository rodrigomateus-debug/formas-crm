// El guardado solo de los bultos (docs/BUGS.md #25). Va fuera de la pantalla: en el celular, volver a la lista la desarma con un
// guardado en camino. Las reglas, para que lo escrito nunca se pise:
// - Se guarda de a uno y en orden: dos envíos juntos podían llegar al revés y quedar el viejo.
// - Una respuesta del servidor pedida antes de terminar de guardar es vieja: no se muestra.
// - Si se corta la conexión, se vuelve a mandar solo: antes, lo último que se escribía quedaba sin guardar hasta tocar otra cosa.
//   Lo que el servidor rechazó no se repite solo. Después de unos cuatro minutos sin conexión queda como «Sin guardar…».
export interface Avisos { estado: (clave: string, e: '' | 'guardando' | 'guardado') => void; error: (mensaje: string) => void; listo: () => void }

export const ESPERAS_CORTE = [1000, 2000, 4000, 8000, 15000, 30000, 30000, 30000, 60000, 60000];
// http() (lib.tsx) le pone `data` a lo que contestó el servidor: sin eso, el pedido no llegó o no volvió.
const fueCorte = (e: unknown) => !(e instanceof Error && 'data' in e);

export function crearCola<T>(mandar: (clave: string, v: T) => Promise<unknown>, ahora: () => number = Date.now) {
  const cola = new Map<string, T>(), hechos = new Map<string, { v: T; en: number }>();
  let enCamino: { clave: string; v: T } | null = null, avisos: Avisos | null = null;
  let cortes = 0, otraVez: ReturnType<typeof setTimeout> | undefined;
  const enviar = () => {
    if (enCamino || !cola.size) return;
    const [clave, v] = cola.entries().next().value!;
    clearTimeout(otraVez);
    cola.delete(clave);
    enCamino = { clave, v };
    avisos?.estado(clave, 'guardando');
    mandar(clave, v).then(() => {
      enCamino = null; cortes = 0;
      hechos.set(clave, { v, en: ahora() });
      if (cola.size) return enviar();
      avisos?.estado(clave, 'guardado'); avisos?.listo();
    }, (e: Error) => {
      // Lo escrito sigue en la pantalla: se vuelve a mandar con el próximo cambio o al cambiar de tarjeta; si fue un corte, también solo.
      enCamino = null;
      if (!cola.has(clave)) cola.set(clave, v);
      avisos?.estado(clave, '');
      const corte = fueCorte(e);
      if (!corte || !cortes) avisos?.error(e.message);   // un corte largo se avisa una sola vez
      cortes = corte ? cortes + 1 : 0;
      if (corte && cortes <= ESPERAS_CORTE.length) otraVez = setTimeout(enviar, ESPERAS_CORTE[cortes - 1]);
    });
  };
  return {
    enviar,
    poner: (clave: string, v: T) => { cola.set(clave, v); if (cortes > ESPERAS_CORTE.length) cortes = 0; },
    pendiente: (clave: string) => cola.has(clave) || enCamino?.clave === clave,
    // Lo escrito acá, si es más nuevo que lo que se pidió al servidor en `pedida`.
    propio: (clave: string, pedida: number): T | undefined => {
      if (cola.has(clave)) return cola.get(clave);
      if (enCamino?.clave === clave) return enCamino.v;
      const h = hechos.get(clave);
      return h && h.en > pedida ? h.v : undefined;
    },
    escuchar: (a: Avisos) => { avisos = a; return () => { if (avisos === a) avisos = null; }; },
  };
}
