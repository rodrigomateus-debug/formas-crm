// Una cola por pestaña para los GET del Hub. Si D1 rechaza varias consultas juntas,
// solo la primera vuelve a probar hasta que D1 responda. Las escrituras tienen su propia fila.
export function coordinarLecturas(ocupada: (e: unknown) => boolean, avisar: (esperando: boolean) => void,
    dormir: (ms: number) => Promise<unknown>) {
  const pausas = [1500, 3000, 6000, 12000];
  const pendientes: Array<{ iniciar: () => void; fallar: (e: unknown) => void }> = [];
  const enCurso = new Map<string, Promise<unknown>>();
  let activas = 0;
  let recuperando: Promise<unknown> | null = null;

  function avanzar() {
    while (!recuperando && activas < 4 && pendientes.length) {
      activas++;
      pendientes.shift()!.iniciar();
    }
  }

  async function ejecutar<T>(pedir: () => Promise<T>): Promise<T> {
    try {
      return await pedir();
    } catch (e) {
      if (!ocupada(e)) throw e;
      if (recuperando) {
        // Otra lectura ya está probando. Si agotó sus intentos tampoco multiplicamos los nuestros.
        const fallo = await recuperando;
        if (fallo) throw e;
        return ejecutar(pedir);
      }
      avisar(true);
      const intento = (async () => {
        for (const ms of pausas) {
          await dormir(ms);
          try { return await pedir(); }
          catch (err) { if (!ocupada(err)) throw err; }
        }
        // La pantalla completa agotó la espera. No iniciar otra serie de reintentos por cada
        // grupo que quedó en cola durante el mismo corte.
        for (const p of pendientes.splice(0)) p.fallar(e);
        throw e;
      })();
      recuperando = intento.then(() => null, (err) => ocupada(err) ? err : null);
      try { return await intento; }
      finally {
        recuperando = null;
        avisar(false);
        avanzar();
      }
    }
  }

  function leer<T>(clave: string, pedir: () => Promise<T>): Promise<T> {
    const misma = enCurso.get(clave);
    if (misma) return misma.then((r) => structuredClone(r) as T);
    const resultado = new Promise<T>((resolve, reject) => {
      const fallar = (e: unknown) => { enCurso.delete(clave); reject(e); };
      pendientes.push({ fallar, iniciar() {
        ejecutar(pedir).then((r) => {
          enCurso.delete(clave);
          resolve(r);
        }, fallar).finally(() => {
          activas--;
          avanzar();
        });
      } });
      avanzar();
    });
    enCurso.set(clave, resultado);
    return resultado;
  }

  return { leer, esperando: () => !!recuperando };
}
