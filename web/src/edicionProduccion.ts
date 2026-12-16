// Producción: los cambios de un mismo PDV se mandan de a uno, en el orden en que se hicieron. Cada respuesta trae el PDV
// entero; si se pisaran, la respuesta del primer cambio borraría en pantalla el segundo (que todavía no llegó) y el
// valor «saltaría» para atrás un instante. Los cambios en otros PDV no esperan.
const pendientes = new Map<string, Promise<unknown>>();

// `ultimo`: no quedó otro cambio de ese PDV en la fila después de este. Solo entonces la respuesta reemplaza al PDV.
export async function guardarPdv<T>(id: string, guardar: () => Promise<T>) {
  const anterior = pendientes.get(id);
  const trabajo = anterior ? anterior.then(guardar, guardar) : guardar();
  pendientes.set(id, trabajo);
  try {
    const resultado = await trabajo;
    return { resultado, ultimo: pendientes.get(id) === trabajo };
  } finally {
    if (pendientes.get(id) === trabajo) pendientes.delete(id);
  }
}
