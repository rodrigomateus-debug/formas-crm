// Llamadas de «Prioridades» al Hub. Van con la cookie de sesión del Hub (mismo dominio), así que valen los mismos
// permisos que en la pantalla. Sin sesión, el servidor contesta 401 con { login }: se va a ingresar y se vuelve acá.

export type Semaforo = 'rojo' | 'amarillo' | 'verde';
export type AccionClave = 'hecho' | 'posponer' | 'abrir';
export interface Accion { clave: AccionClave; etiqueta: string; link?: string }
export interface Item {
  clave: string; tipo: string; pestana: string; semaforo: Semaforo; titulo: string; detalle: string;
  vence_at: string | null; link: string | null; acciones: Accion[]; recomendada: AccionClave; recomendacion: string; por_que: string;
}
export interface Bandeja {
  pestanas: Array<{ clave: string; nombre: string; total: number; rojos: number }>;
  items: Item[]; semaforo: Record<Semaforo, number>; hoy: string;
}
export interface Yo { id: number; name?: string; nombre?: string; apodo?: string | null; email?: string }

export async function http<T>(metodo: 'GET' | 'POST', ruta: string, cuerpo?: unknown): Promise<T> {
  const res = await fetch(`/api${ruta}`, {
    method: metodo,
    credentials: 'same-origin',
    headers: cuerpo ? { 'content-type': 'application/json' } : undefined,
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const data = await res.json().catch(() => null) as (T & { error?: string; login?: string }) | null;
  if (res.status === 401 && data?.login) {
    window.location.assign(`${data.login}?volver=${encodeURIComponent(window.location.pathname)}`);
    return new Promise<T>(() => { /* la página se va a ingresar */ });
  }
  if (!res.ok) throw new Error(data?.error || 'No se pudo conectar con el Hub. Probá de nuevo.');
  return data as T;
}
