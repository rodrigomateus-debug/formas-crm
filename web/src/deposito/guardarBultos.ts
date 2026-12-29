// El guardado solo de los bultos (docs/BUGS.md #25). Va fuera de la pantalla: en el celular, volver a la lista la desarma con un
// guardado en camino. Las reglas, para que lo escrito nunca se pise:
// - Se guarda de a uno y en orden: dos envíos juntos podían llegar al revés y quedar el viejo.
// - Una respuesta del servidor pedida antes de terminar de guardar es vieja: no se muestra.
export interface Avisos { estado: (clave: string, e: '' | 'guardando' | 'guardado') => void; error: (mensaje: string) => void; listo: () => void }

export function crearCola<T>(mandar: (clave: string, v: T) => Promise<unknown>, ahora: () => number = Date.now) {
  const cola = new Map<string, T>(), hechos = new Map<string, { v: T; en: number }>();
  let enCamino: { clave: string; v: T } | null = null, avisos: Avisos | null = null;
  const enviar = () => {
    if (enCamino || !cola.size) return;
    const [clave, v] = cola.entries().next().value!;
    cola.delete(clave);
    enCamino = { clave, v };
    avisos?.estado(clave, 'guardando');
    mandar(clave, v).then(() => {
      enCamino = null;
      hechos.set(clave, { v, en: ahora() });
      if (cola.size) return enviar();
      avisos?.estado(clave, 'guardado'); avisos?.listo();
    }, (e: Error) => {
      // Lo escrito sigue en la pantalla: se vuelve a mandar con el próximo cambio, o al cambiar de tarjeta.
      enCamino = null;
      if (!cola.has(clave)) cola.set(clave, v);
      avisos?.estado(clave, ''); avisos?.error(e.message);
    });
  };
  return {
    enviar,
    poner: (clave: string, v: T) => { cola.set(clave, v); },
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
