// Las respuestas de edición traen el PDV entero. Serializar por pedido conserva el orden de los
// cambios y permite seguir trabajando en otros pedidos mientras el servidor confirma el primero.
const pendientes = new Map<string, Promise<unknown>>();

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

export const admiteOpcionHub = (replica: boolean | undefined, tareas: string[]) =>
  replica === false || tareas.every((id) => id.startsWith('hub-'));
