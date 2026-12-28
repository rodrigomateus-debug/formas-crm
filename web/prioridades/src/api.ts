import { contarEnvio } from '../../src/sinGuardar';

// Llamadas al Hub con la cookie de sesión del Hub. Sin sesión (401 con { login }) va a ingresar y vuelve.

export type Semaforo = 'rojo' | 'amarillo' | 'verde';
export interface Accion { clave: 'whatsapp' | 'mail' | 'hecho' | 'posponer' | 'abrir' | 'descartar' | 'elegir' | 'seguimiento' | 'cierre' | 'claude'; etiqueta: string; link?: string; opcion?: number; hace?: 'claude' | 'hub' | 'nada'; confirmar?: string }
export interface Item {
  clave: string; tipo: 'tarea' | 'whatsapp' | 'aviso' | 'negocio'; pestana?: 'decisiones' | 'tareas'; origen?: string; deduccion?: string; recomendacion?: string; semaforo: Semaforo; titulo: string; detalle: string;
  link: string | null; acciones: Accion[]; recomendada: Accion['clave']; para?: { nombre: string; email: string };
}
// «En manos de Claude»: lo que la persona le pasó a su Claude (en curso) y lo que terminó hoy (listo, con qué hizo).
export interface EnManos { clave: string; titulo: string; link: string | null; estado: 'en_curso' | 'listo'; eleccion?: string; resultado?: string; delegado_at: string; hecho_at?: string }
export interface Bandeja { items: Item[]; hoy: string; en_manos?: EnManos[]; pasada?: { ultima: string | null; proxima: string | null };
  // Según el perfil y si su Claude pasa por Prioridades.
  puede?: { plata: boolean; claude: boolean };
  // «Activar»: el Hub hace las pasadas por la persona (mails nuevos y reuniones), cada hora.
  hub?: Hub }
export interface Hub { disponible: boolean; activo: boolean; pasada_at: string | null; proxima: string | null; error: string | null }
export interface PedidoPlata { id: number; nombre: string; monto: number; fecha: string | null; link: string }
export interface Montos { total: number; n: number; pedidos: PedidoPlata[] }
export interface BloquePlata {
  unidad: 'shop' | 'corporate' | 'noestres'; nombre: string;
  hoy: { monto: number; n: number }; semana_pasada_dia: { monto: number; n: number };
  mes: { venta: number; pedidos: number; ticket: number | null; objetivo: number | null; exigible: number | null; estado: 'verde' | 'amarillo' | 'rojo' | null; ritmo: number | null };
  semana: { n: number; monto: number }; semana_anterior: { n: number; monto: number }; estimacion: number;
  anio?: { venta: number; pedidos: number; objetivo: number | null; exigible: number | null; estado: 'verde' | 'amarillo' | 'rojo' | null; meses_con_objetivo: number };
  cobrar?: Montos; facturar: Montos;
  por_cerrar?: { total: number; n: number; negocios: Array<{ id: number; nombre: string; monto: number; etapa: string | null; link: string }> };
  vendedoras?: Array<{ id: number | null; nombre: string; venta: number; pedidos: number; objetivo?: number | null; exigible?: number | null; estado?: 'verde' | 'amarillo' | 'rojo' | null }>;
  comparar?: Comparar;
}
// Contra el año anterior (src/worker/ventasComparar.ts): pesos, pesos del último IPC y dólar MEP de cada día.
export interface Medida { ars: number; ipc: number | null; usd: number | null; pedidos: number }
export interface Comparacion { actual: Medida; anterior: Medida; desde: string; hasta: string; desde_anterior: string; hasta_anterior: string }
export interface Comparar { mes: Comparacion; anio: Comparacion }
export interface Plata {
  de: string; al: string; mes: string; dia: number; dias_mes: number; habiles: { pasados: number; mes: number };
  unidades: BloquePlata[];
  total: null | {
    hoy: { monto: number; n: number }; semana_pasada_dia: { monto: number; n: number };
    mes: { venta: number; pedidos: number; objetivo: number | null; exigible: number | null; venta_con_objetivo: number; sin_objetivo: string[]; ritmo: number | null };
    semana: { n: number; monto: number }; semana_anterior: { n: number; monto: number }; estimacion: number;
    anio?: { venta: number; pedidos: number; objetivo: number | null; exigible: number | null; venta_con_objetivo: number; sin_objetivo: string[] };
    cobrar: { total: number; n: number }; facturar: { total: number; n: number };
    comparar?: Comparar;
  };
  indices: null | { ipc_hasta: string | null; mep: { valor: number; fecha: string } | null };
}
export class BaseOcupada extends Error {
  espera: number;
  constructor(mensaje: string, segundos: number) {
    super(mensaje);
    this.espera = (segundos > 0 ? segundos : 60) * 1000;
  }
}

export async function http<T>(metodo: 'GET' | 'POST', ruta: string, cuerpo?: unknown): Promise<T> {
  const pedido = fetch(`/api${ruta}`, {
    method: metodo,
    credentials: 'same-origin',
    headers: cuerpo ? { 'content-type': 'application/json' } : undefined,
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const res = await (metodo === 'GET' ? pedido : contarEnvio(pedido));   // no se recarga la página en el medio (sinGuardar.ts)
  const data = await res.json().catch(() => null) as (T & { error?: string; login?: string; reintentar?: boolean }) | null;
  if (res.status === 401 && data?.login) {
    window.location.assign(`${data.login}?volver=${encodeURIComponent(window.location.pathname)}`);
    return new Promise<T>(() => { /* la página se va a ingresar */ });
  }
  if (res.status === 429 && data?.reintentar) {
    throw new BaseOcupada(data.error ?? 'La base está ocupada.', Number(res.headers.get('retry-after')));
  }
  if (!res.ok) throw Object.assign(new Error(data?.error || 'No se pudo cargar.'), { status: res.status });
  return data as T;
}
