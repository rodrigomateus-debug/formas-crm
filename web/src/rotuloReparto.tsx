import { Icon } from './lib';
import { armarBultos, faltaReparto, MAX_ROTULOS, repartoInicial, seSabeQueVa, sumaReparto, type ProductoRotulo, type RenglonRotulo, type Reparto } from './rotulo';

// Cuánto va en cada bulto (pedido de Rodrigo del 29/12/2026; docs/ROTULOS.md): la cantidad se reparte sola en partes iguales y se
// puede corregir bulto por bulto. Lo usan la ventana «Rótulos» y el Rotulador. Se guarda como se escribe, para no pelear con el teclado.
export type RepartoTexto = Record<string, string[]>;
const numero = (s: string) => (s.trim() ? Number(s.replace(',', '.')) : 0);
export const aReparto = (r: RepartoTexto): Reparto => Object.fromEntries(Object.entries(r).map(([k, xs]) => [k, xs.map(numero)]));
const aTexto = (r: Reparto): RepartoTexto => Object.fromEntries(Object.entries(r).map(([k, xs]) => [k, xs.map((x) => (x ? String(x).replace('.', ',') : ''))]));
const f = (n: number) => n.toLocaleString('es-AR');

export function RepartoBultos({ productos, renglones, bultos, repartir, manual, onRepartir, onManual }: { productos: ProductoRotulo[]; renglones: RenglonRotulo[]; bultos: number; repartir: boolean; manual: RepartoTexto | null; onRepartir: (si: boolean) => void; onManual: (r: RepartoTexto | null) => void }) {
  const conCantidad = productos.filter((p) => p.cantidad != null);
  if (bultos < 2 || bultos > MAX_ROTULOS || !conCantidad.length) return null;
  if (manual) {
    const van = aReparto(manual), falta = faltaReparto(productos, bultos, van);
    return (
      <div className="rot-reparto" role="group" aria-label="Cuánto va en cada bulto">
        <b>Cuánto va en cada bulto</b>
        {conCantidad.map((p) => { const suma = sumaReparto(van[p.id] ?? []); return (
          <div key={p.id} className="rot-reparto-prod">
            <p>{p.nombre} <span className={suma === p.cantidad ? undefined : 'mal'}>{f(suma)} de {f(p.cantidad!)}</span></p>
            <div className="rot-reparto-cajas">{(manual[p.id] ?? []).map((v, i) => <label key={i}>{i + 1}
              <input className="input" inputMode="decimal" value={v} placeholder="0" aria-label={`${p.nombre} en el bulto ${i + 1}`}
                onChange={(e) => onManual({ ...manual, [p.id]: manual[p.id].map((x, j) => (j === i ? e.target.value.replace(/[^\d,]/g, '').slice(0, 9) : x)) })} /></label>)}</div>
          </div>); })}
        {falta && <p className="mal" role="status">{falta}</p>}
        <button type="button" className="btn sm" onClick={() => onManual(null)}><Icon name="undo" size={15} />Deshacer lo escrito a mano</button>
      </div>
    );
  }
  const sabe = seSabeQueVa(productos, renglones, bultos);
  const abrir = () => onManual(aTexto(repartoInicial(productos, renglones, bultos)));
  // Qué va a decir cada caja, en palabras: «300 en cada bulto» o «334 en 1 bulto y 333 en 2».
  const cajas = sabe && repartir ? armarBultos(productos, renglones, bultos) : [];
  const cuanto = (p: ProductoRotulo) => {
    const xs = cajas.flatMap((c) => c.items.filter((i) => i.nombre === p.nombre).map((i) => i.cantidad));
    if (!xs.length || xs.some((x) => x == null)) return 'no alcanza para repartir: el rótulo dice el total';
    const veces = new Map<number, number>();
    for (const x of xs) veces.set(x!, (veces.get(x!) ?? 0) + 1);
    if (veces.size === 1) return xs.length === bultos ? `${f(xs[0]!)} en cada bulto` : `${f(xs[0]!)} en ${xs.length === 1 ? '1 bulto' : `cada uno de sus ${xs.length} bultos`}`;
    return [...veces].map(([x, k], i) => `${f(x)} en ${k}${i ? '' : k === 1 ? ' bulto' : ' bultos'}`).join(' y ');
  };
  return (
    <div className="rot-reparto">
      {sabe ? <>
        <label className="rot-fragil"><input type="checkbox" checked={repartir} onChange={(e) => onRepartir(e.target.checked)} />Repartir la cantidad entre los bultos</label>
        {repartir && <p>{conCantidad.map((p) => `${conCantidad.length > 1 ? `${p.nombre}: ` : ''}${cuanto(p)}`).join('. ')}.</p>}
      </> : <p>Son varios productos y no se sabe en qué bulto va cada uno: el rótulo dice el contenido de toda la entrega.</p>}
      {(repartir || !sabe) && <button type="button" className="btn sm" onClick={abrir}>{sabe ? 'Cambiar bulto por bulto' : 'Decir qué va en cada bulto'}</button>}
    </div>
  );
}
