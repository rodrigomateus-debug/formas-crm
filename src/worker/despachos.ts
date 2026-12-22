// Despachos en un expreso (pedido de Rodrigo del 21/12/2026): varias entregas del día al mismo expreso. Sin imports,
// para probarlo solo (test/despachos.test.mjs).
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();

// Las entregas que van al mismo expreso quedan seguidas en el recorrido, donde iba la primera (pedido de Rodrigo del
// 21/12/2026: el chofer va una vez al expreso y despacha todo junto).
export function juntarExpresos(orden: string[], porClave: Map<string, { expreso?: { nombre: string } | null }>) {
  const exp = (c: string) => { const p = porClave.get(c); return p?.expreso ? norm(p.expreso.nombre) : null; };
  const out: string[] = [], puestas = new Set<string>();
  for (const c of orden) {
    if (puestas.has(c)) continue;
    out.push(c); puestas.add(c);
    const e = exp(c);
    if (e) for (const d of orden) if (!puestas.has(d) && exp(d) === e) { out.push(d); puestas.add(d); }
  }
  return out;
}

// Para la app del chofer: las entregas seguidas al mismo expreso son una sola parada, «Despachar en …», con la lista de
// envíos (cada cliente con su guía y su foto). Su clave es «v:» con las de cada entrega; marcarParada las marca todas.
type ParadaApp = { clave: string; nombre: string; expreso: { guia: string | null; cliente: string } | null; envios?: Envio[]; fotos: number; movimientos: unknown[];
  visita: { resultado: string; motivo: string | null; nota: string | null } | null };
type Envio = { clave: string; cliente: string; pdvs: string[]; guia: string | null; fotos: number };
export function despachos<T extends ParadaApp>(ps: T[]): T[] {
  const out: T[] = [];
  for (const p of ps) {
    const ant = out[out.length - 1];
    if (p.envios && ant?.envios && norm(ant.nombre) === norm(p.nombre)) {
      const envios = [...ant.envios, ...p.envios];
      const visitas = [ant.visita, p.visita];
      out[out.length - 1] = { ...ant, clave: `v:${envios.map((e) => e.clave).join('|')}`, envios, fotos: ant.fotos + p.fotos, movimientos: [...ant.movimientos, ...p.movimientos],
        expreso: { guia: null, cliente: envios.map((e) => e.cliente).join(', ') },
        // Hecha si lo están todas; si no, lo que tenga la primera que falta.
        visita: visitas.every((v) => v?.resultado === 'hecho') ? ant.visita : visitas.find((v) => v?.resultado !== 'hecho') ?? null };
    } else out.push(p);
  }
  return out;
}

