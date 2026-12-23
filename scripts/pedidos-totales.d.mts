// Tipos de las funciones de scripts/pedidos-totales.mjs que usa el Worker para sincronizar un pedido (src/worker/sincroPedido.ts).
// Las filas de los informes de Finnegans van sin tipar: son las mismas que lee el script de cada hora.
type Filas = Array<Record<string, any>>;
type PorEmpresa = Array<{ emp: string; filas: Filas }>;
export interface ResumenPedido { total: number; neto: number; pendiente: number; anulado: boolean }
export interface FilaSaldo { emp: string; ie: string | null; doc: string | null; desc: string | null; importe: number; vto: string | null }
export interface Doc { emp: string; doc: string; neto: number; anticipo: number; total: number; desc: string; ie: string }

export const consultas: { n: number };
export function clavePedido(p: unknown): string | null;
export function claveDoc(s: unknown): string | null;
export function totalesPorPedido(filasPorEmpresa: Filas[]): Record<string, number>;
export function resumenPedidos(filasPorEmpresa: Filas[]): Map<string, ResumenPedido>;
export function docsDeFacturas(filasPorEmpresa: PorEmpresa): Map<string, Doc>;
export function origenesDe(filasPorEmpresa: PorEmpresa): Map<string, Array<Record<string, any>>>;
export function asignarFacturas(docs: Map<string, Doc>, origenes: Map<string, Array<Record<string, any>>>, resumen: Map<string, ResumenPedido>,
  remitoAPedido?: Map<string, string>): Map<string, string | null>;
export function remitosPendientes(filasPorEmpresa: PorEmpresa): Map<string, { emp: string; doc: string; pendiente: number; pdv: number | null }>;
export function pendientePorRemitos(remitos: Map<string, { emp: string; doc: string; pendiente: number; pdv: number | null }>, resumen: Map<string, ResumenPedido>,
  remitoAPedido?: Map<string, string>): { porPedido: Map<string, number>; sinPedido: Array<{ pdv: number | null }> };
export function anticiposDe(docs: Map<string, Doc>, asignadas: Map<string, string | null>): Map<string, number>;
export function netoFacturado(docs: Map<string, Doc>, asignadas: Map<string, string | null>): Map<string, number>;
export function porFacturarDe(resumen: Map<string, ResumenPedido>, pendRemitos?: Map<string, number>, anticipos?: Map<string, number>,
  facturado?: Map<string, number> | null): Record<string, number>;
export function facturasParaCrm(docs: Map<string, Doc>, asignadas: Map<string, string | null>, origenes?: Map<string, Array<Record<string, any>>>):
  Record<string, { pedido: string | null; factor: number | null; ie?: string; cae?: boolean }>;
export function cobradoDe(resumen: Map<string, ResumenPedido>, docs: Map<string, Doc>, asignadas: Map<string, string | null>, filasSaldo: FilaSaldo[]): Record<string, number>;
export function factoresDe(resumen: Map<string, ResumenPedido>): Record<string, number>;
export function filasDeSaldo(reporte: unknown): FilaSaldo[];
// Los pedidos de venta recientes y los anulados (Producción → «Traer pedidos nuevos», src/worker/produccionSincro.ts).
export function pedidosNuevos(filas: Filas, desde: string): Record<string, { cliente: string; cuit: string; vendedor: string; fecha: string; entrega?: string; evento: boolean; soutex?: boolean }>;
export function esDeSoutex(cliente: unknown, descripcion?: unknown): boolean;
export function pedidosAnulados(filas: Filas): string[];
// La dirección de entrega de cada pedido (dirección u observaciones de entrega del informe; src/worker/entregasFin.ts).
export function pareceDireccion(s: unknown): boolean;
export function partesDireccion(s: unknown): { consulta: string | null; calle: string | null; localidad: string | null; provincia: string | null; cp: string | null; altura: string | null; detalle: string | null };
export function direccionDeEntrega(dir: unknown, obs: unknown): string | null;
export function entregasPorPedido(filasPorEmpresa: Filas[]): Record<string, string | null>;
export function vendedoresPorPedido(filasPorEmpresa: Filas[]): Record<string, string>;
