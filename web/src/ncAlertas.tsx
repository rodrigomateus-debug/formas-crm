import { useEffect, useState } from 'react';
import { http } from './lib';

// Las alertas por producto de No conformidades (parte 6, P13): cuántos reclamos tuvo un producto en los últimos 6 meses y por
// qué, para verlo donde se decide (Producción, Productos). Son cuentas, sin clientes ni pedidos. Se piden una vez por carga
// de página; a quien no tiene No conformidades (Marketing) el servidor le dice que no y no se muestra nada.
interface Alerta { codigo: string | null; nombre: string; n: number; causas: Array<{ causa: string; n: number }>; ultima: string; texto: string }
const norm = (s: string | null | undefined) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
let pedido: Promise<{ porCodigo: Map<string, Alerta>; porNombre: Map<string, Alerta> }> | null = null;
function cargar() {
  pedido ??= http<{ items: Alerta[] }>('GET', '/no-conformidades/alertas').then((r) => {
    const porCodigo = new Map<string, Alerta>(), porNombre = new Map<string, Alerta>();
    for (const a of r.items) { if (a.codigo) porCodigo.set(norm(a.codigo), a); porNombre.set(norm(a.nombre), a); }
    return { porCodigo, porNombre };
  }).catch(() => ({ porCodigo: new Map(), porNombre: new Map() }));
  return pedido;
}

export function ChipNc({ codigo, nombre }: { codigo?: string | null; nombre?: string | null }) {
  const [a, setA] = useState<Alerta | null>(null);
  useEffect(() => {
    let vivo = true;
    cargar().then((m) => { if (vivo) setA((codigo && m.porCodigo.get(norm(codigo))) || (nombre && m.porNombre.get(norm(nombre))) || null); });
    return () => { vivo = false; };
  }, [codigo, nombre]);
  if (!a) return null;
  const t = `No conformidades: ${a.texto}. La última, el ${a.ultima.split('-').reverse().join('/')}.`;
  return <a className={`tag ${a.n >= 3 ? 'bad' : 'warn'} nc-chip-prod`} href={`/no-conformidades?q=${encodeURIComponent(a.codigo ?? a.nombre)}`} title={t} aria-label={t} onClick={(e) => e.stopPropagation()}>NC ×{a.n}</a>;
}
