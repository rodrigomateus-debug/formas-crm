// Qué artículo de Producción es de cada renglón del pedido, cuando dos renglones comparten el código (22/12/2026).
//
// Los renglones se releen de Finnegans borrando y volviendo a escribir, y después se buscaba su artículo de nuevo por código,
// nombre o cantidad. Con un SKU genérico eso no alcanza: dos productos distintos («Mazo A» y «Mazo B») pueden tener el mismo
// código y la misma cantidad, y si los artículos todavía se llaman como la ficha genérica, no hay cómo distinguirlos. Quedaban
// sin atar para siempre: sin estado en el pedido, y la migración 0191, que corregía los nombres por ese vínculo, no los vio.
// Funciones puras, sin base (test/atar-renglones.test.mjs).

export interface Renglon { code: string | null; description: string | null; quantity: number | null }
export interface RenglonAtado extends Renglon { clickup_task: string | null }

const norm = (s: string | null | undefined) => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

// El artículo de cada renglón nuevo, sacado del renglón viejo que es el mismo. De lo más seguro a lo menos: igual en todo;
// el mismo código y descripción (cambió la cantidad); el mismo código y cantidad (cambió la descripción), y el mismo código.
// En los dos últimos solo si quedan tantos viejos como nuevos: si no, uno se sacó o se sumó y no se sabe cuál.
// `yaAtados`: los que ya encontraron su artículo por otro camino; ni ellos ni ese artículo se vuelven a usar.
export function conservarAtados(viejos: RenglonAtado[], nuevos: Renglon[], yaAtados: Array<string | null> = []) {
  const out: Array<string | null> = nuevos.map((_, i) => yaAtados[i] ?? null);
  const usados = new Set(out.filter(Boolean));
  const libres = new Set(viejos.map((_, i) => i).filter((i) => !viejos[i].clickup_task || !usados.has(viejos[i].clickup_task)));
  const faltan = new Set(nuevos.map((_, i) => i).filter((i) => !out[i]));
  const pasos: Array<{ clave: (r: Renglon) => string; justos: boolean }> = [
    { clave: (r) => `${norm(r.code)}|${norm(r.description)}|${r.quantity ?? ''}`, justos: false },
    { clave: (r) => `${norm(r.code)}|${norm(r.description)}`, justos: false },
    { clave: (r) => `${norm(r.code)}|${r.quantity ?? ''}`, justos: true },
    { clave: (r) => norm(r.code), justos: true },
  ];
  for (const { clave, justos } of pasos) {
    for (const k of new Set([...faltan].map((i) => clave(nuevos[i])))) {
      const ns = [...faltan].filter((i) => clave(nuevos[i]) === k), vs = [...libres].filter((i) => clave(viejos[i]) === k);
      if (!vs.length || (justos && vs.length !== ns.length)) continue;
      // Los iguales entre sí van en el orden del pedido. Un renglón viejo sin artículo también ocupa su lugar.
      ns.slice(0, vs.length).forEach((n, j) => { out[n] = viejos[vs[j]].clickup_task; faltan.delete(n); libres.delete(vs[j]); });
    }
  }
  return out;
}

// Los que perdieron el vínculo antes de conservarlo: los artículos sueltos que son iguales entre sí (mismo código, cantidad y
// nombre), uno por cada renglón suelto de ese código y cantidad, se atan en el orden en que el Hub los armó, que es el del
// pedido. Si alguno ya tiene otro nombre o no coinciden en número, no se adivina. Solo los que nacieron en el Hub.
// `articulos` en el orden en que se crearon. Devuelve [posición del renglón, artículo].
export function atarPorOrden(renglones: RenglonAtado[], articulos: Array<{ task_id: string; codigo: string | null; cantidad: number | null; nombre: string; estado: string }>) {
  const out: Array<[number, string]> = [];
  const usados = new Set(renglones.map((r) => r.clickup_task).filter(Boolean));
  const clave = (code: string | null, cantidad: number | null) => `${norm(code)}|${cantidad ?? ''}`;
  const sueltos = renglones.map((r, i) => ({ r, i })).filter(({ r }) => !r.clickup_task && norm(r.code));
  for (const k of new Set(sueltos.map(({ r }) => clave(r.code, r.quantity)))) {
    const rs = sueltos.filter(({ r }) => clave(r.code, r.quantity) === k);
    const as = articulos.filter((a) => !usados.has(a.task_id) && !/anulad|cancelad/i.test(a.estado) && clave(a.codigo, a.cantidad) === k);
    if (as.length !== rs.length || !as.every((a) => a.task_id.startsWith('hub-') && norm(a.nombre) === norm(as[0].nombre))) continue;
    rs.forEach(({ i }, j) => out.push([i, as[j].task_id]));
  }
  return out;
}
