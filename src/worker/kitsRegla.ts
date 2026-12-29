// La regla de cuándo preguntar antes de cambiar un artículo desglosado (kits.ts), la misma en la pantalla y en el servidor.
// Lo que se elige en el original va a todas sus piezas: si tienen datos distintos, alguna pierde el suyo y no se puede deshacer.
// Si todas tienen el mismo, o solo se completa la que no lo tenía, no se pregunta. '' es sin dato.
export const pisaPiezas = (valores: string[], nuevo: string) => new Set(valores).size > 1 && valores.some((v) => v && v !== nuevo);
export const NOMBRE_DATO_KIT: Record<string, string> = {
  proveedor: 'proveedor', impresor: 'impresor', entrega_real: 'entrega real', ingreso_proveedor: 'ingreso del proveedor', retiro_proveedor: 'retiro del proveedor',
  egreso_impresor: 'egreso al impresor', retiro_impresor: 'retiro del impresor', ingreso_impresor: 'ingreso del impresor',
};
export const cuantasPiezas = (n: number) => (n === 1 ? 'la pieza' : `las ${n} piezas`);
