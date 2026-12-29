// Beneficios al personal (docs/BENEFICIOS.md): el tipo de pedido y cómo se lo deja afuera de ventas. Lo usan el servidor, la pantalla
// y las pruebas: no importa nada.
export const BENEFICIO = 'BENEFICIOS AL PERSONAL';
export const esBeneficio = (tipo: unknown) => String(tipo ?? '').toUpperCase() === BENEFICIO;
// Va en toda cuenta de ventas, KPIs o rankings que sume pedidos. `al`: el alias de records.
export const sinBeneficiosSql = (al = 'r') => `COALESCE(json_extract(${al}.props, '$.tipo_de_pedido'), '') != '${BENEFICIO}'`;

const llano = (s: unknown) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
// «PÉREZ, Ana María» y «Ana Maria Perez» son la misma clave.
export const claveNombre = (s: unknown) => { const p = llano(s).split(' ').filter(Boolean).sort(); return p.length > 1 ? p.join(' ') : ''; };
// El DNI: tal cual, o el del medio de un CUIL. El CUIT de una empresa (30, 33, 34) no es de una persona.
export function dniDe(v: unknown): string | null {
  const d = String(v ?? '').replace(/\D/g, '');
  if (d.length === 11) return d.startsWith('3') ? null : d.slice(2, 10).replace(/^0+/, '');
  return d.length === 7 || d.length === 8 ? d.replace(/^0+/, '') : null;
}

export interface Persona { id: number; nombre: string; doc: string | null; desde: string | null; hasta: string | null }
export interface Compra { doc?: unknown; nombre?: unknown; fecha?: string | null; unidad?: unknown; comercial?: boolean }
export interface Reconocido { persona: Persona; seguro: boolean; motivo: string }

// ¿Es un pedido de alguien de la casa? Seguro, solo por el documento y sin nada raro; el resto lo confirma una persona.
export function reconocer(personas: Persona[], c: Compra): Reconocido | null {
  const doc = dniDe(c.doc), empresa = String(c.doc ?? '').replace(/\D/g, '');
  if (!doc && empresa.length === 11) return null;
  const porDoc = doc ? personas.find((p) => p.doc === doc) : undefined;
  if (porDoc) {
    const dudas = [
      c.comercial ? 'tiene comercial' : '',
      c.unidad && String(c.unidad).toUpperCase() !== 'FORMAS SHOP' ? 'no es de Formas Shop' : '',
      c.fecha && porDoc.hasta && c.fecha > porDoc.hasta ? 'lo compró después de irse' : '',
      c.fecha && porDoc.desde && c.fecha < porDoc.desde ? 'lo compró antes de entrar' : '',
    ].filter(Boolean);
    return { persona: porDoc, seguro: !dudas.length, motivo: ['Coincide el documento', ...dudas].join(', ') };
  }
  const clave = claveNombre(c.nombre);
  const iguales = clave ? personas.filter((p) => claveNombre(p.nombre) === clave) : [];
  // Mismo nombre y otro documento es otra persona, salvo que en la lista le falte el documento.
  const porNombre = iguales.find((p) => !doc || !p.doc);
  return porNombre ? { persona: porNombre, seguro: false, motivo: 'Coincide el nombre, falta confirmar el documento' } : null;
}
