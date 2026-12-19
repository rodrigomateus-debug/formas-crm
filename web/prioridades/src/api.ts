// Llamadas al Hub con la cookie de sesión del Hub. Sin sesión (401 con { login }) va a ingresar y vuelve.

export type Semaforo = 'rojo' | 'amarillo' | 'verde';
export interface Accion { clave: 'whatsapp' | 'mail' | 'hecho' | 'posponer' | 'abrir' | 'descartar' | 'elegir' | 'seguimiento' | 'cierre'; etiqueta: string; link?: string; opcion?: number }
export interface Item {
  clave: string; tipo: 'tarea' | 'whatsapp' | 'aviso' | 'negocio'; pestana?: 'decisiones' | 'tareas'; origen?: string; deduccion?: string; recomendacion?: string; semaforo: Semaforo; titulo: string; detalle: string;
  link: string | null; acciones: Accion[]; recomendada: Accion['clave']; para?: { nombre: string; email: string };
}
export interface Bandeja { items: Item[]; hoy: string }
export interface PedidoPlata { id: number; nombre: string; monto: number; fecha: string | null; link: string }
export interface Plata {
  de: string;
  cobrar: { total: number; n: number; pedidos: PedidoPlata[] };
  facturar: { total: number; n: number; pedidos: PedidoPlata[] };
  ventas: Array<{ unidad: string; nombre: string; pedidos: { n: number; monto: number }; semana_anterior: { n: number; monto: number }; estimacion: number }>;
}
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
  if (!res.ok) throw new Error(data?.error || 'No se pudo cargar.');
  return data as T;
}
