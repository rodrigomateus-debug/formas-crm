// Cómo se nombra cada movimiento en «Hoy en el depósito» y en la app del chofer (Rodrigo 29/12/2026: una entrega se confundía
// con un envío al impresor). Siempre con palabra e ícono, y con el color de su carril del Cronograma (.cr-k-E, I, R y G).
// Sin nada del Hub adentro: también lo usa la app del chofer, que es otra compilación.
export type CarrilMov = 'E' | 'G' | 'I' | 'R';
export interface MovVista { k: CarrilMov; icono: 'company' | 'printer' | 'bag' | 'home' | 'truck'; texto: string }

const MOV: Record<string, MovVista> = {
  entrega: { k: 'E', icono: 'company', texto: 'Entrega al cliente' },
  egreso: { k: 'G', icono: 'printer', texto: 'Va al impresor' },
  ingreso: { k: 'I', icono: 'bag', texto: 'Llega del proveedor' },
  ingreso_impresor: { k: 'I', icono: 'printer', texto: 'Vuelve del impresor' },
  retiro_proveedor: { k: 'R', icono: 'bag', texto: 'Retiro del proveedor' },
  retiro_impresor: { k: 'R', icono: 'printer', texto: 'Retiro del impresor' },
};
export function movVista(tipo: string, donde: { retiraEnFormas?: boolean; expreso?: boolean } = {}): MovVista {
  if (tipo === 'entrega' && donde.retiraEnFormas) return { k: 'E', icono: 'home', texto: 'Lo retira el cliente' };
  if (tipo === 'entrega' && donde.expreso) return { k: 'E', icono: 'truck', texto: 'Entrega por expreso' };
  return MOV[tipo] ?? MOV.entrega;
}
