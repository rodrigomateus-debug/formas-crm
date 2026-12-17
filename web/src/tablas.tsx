import { useEffect, useMemo, useState, type ReactNode } from 'react';

// Tablas del Hub: ordenar por columna (regla del 17/12/2026, docs/TABLAS.md). Pedido de Rodrigo, a raíz de «Proveedores
// e impresores»: «que se pueda ordenar por columna. De hecho tenemos que hacer una regla para las tablas, que este tipo
// de cosas obvias no se nos pasen».
//
// Para las tablas que ordenan en el navegador (todas las filas ya están cargadas). Las listas que ordenan en el servidor
// (ObjectIndex, Producción) tienen su propio orden, que viaja en la vista; usan el mismo `ThOrden` para el encabezado
// cuando se pasan a este componente.
//
//   const { filas, orden, setOrden } = useOrden(visibles, { nombre: (o) => o.nombre, usos: (o) => o.usos },
//     { col: 'nombre', dir: 'asc' }, 'proveedores-impresor');
//   <th…><ThOrden col="nombre" orden={orden} onOrden={setOrden}>Nombre</ThOrden></th>
//
// - Primer clic: los textos y fechas de la A a la Z / más viejo primero; los números de mayor a menor (lo que se busca
//   casi siempre: «el que más tiene»). El segundo clic da vuelta el orden.
// - Lo vacío (null, undefined, '') queda siempre al final, en los dos sentidos.
// - Los textos se comparan como en castellano: sin importar mayúsculas ni tildes, y «Pedido 9» antes que «Pedido 10».
// - Con `guardar`, el orden elegido queda en el navegador para la próxima vez (cada tabla con su nombre).

export type Dir = 'asc' | 'desc';
export interface Orden<K extends string = string> { col: K; dir: Dir }
export type Valor = string | number | boolean | null | undefined | Date;
export type Columnas<T, K extends string> = Record<K, (fila: T) => Valor>;

const vacio = (v: Valor) => v === null || v === undefined || v === '' || (typeof v === 'number' && Number.isNaN(v));
const comparador = new Intl.Collator('es', { sensitivity: 'base', numeric: true });

/** Compara dos valores de una columna en sentido ascendente; lo vacío va al final (lo resuelve `ordenarFilas`). */
export function compararValores(a: Valor, b: Valor): number {
  const x = a instanceof Date ? a.getTime() : typeof a === 'boolean' ? Number(a) : a;
  const y = b instanceof Date ? b.getTime() : typeof b === 'boolean' ? Number(b) : b;
  if (typeof x === 'number' && typeof y === 'number') return x - y;
  return comparador.compare(String(x), String(y));
}

/** Ordena una copia de las filas por la columna pedida, con lo vacío siempre al final y el orden original de desempate. */
export function ordenarFilas<T, K extends string>(filas: readonly T[], columnas: Columnas<T, K>, orden: Orden<K> | null): T[] {
  const valor = orden ? columnas[orden.col] : undefined;
  if (!orden || !valor) return [...filas];
  const signo = orden.dir === 'asc' ? 1 : -1;
  return filas
    .map((f, i) => ({ f, i, v: valor(f) }))
    .sort((a, b) => {
      const va = vacio(a.v), vb = vacio(b.v);
      if (va || vb) return va === vb ? a.i - b.i : va ? 1 : -1;
      return signo * compararValores(a.v, b.v) || a.i - b.i;
    })
    .map((x) => x.f);
}

/** Sentido del primer clic según lo que tiene la columna: números de mayor a menor, el resto de la A a la Z. */
export function dirInicial<T>(filas: readonly T[], valor: ((f: T) => Valor) | undefined): Dir {
  if (!valor) return 'asc';
  for (const f of filas) {
    const v = valor(f);
    if (!vacio(v)) return typeof v === 'number' ? 'desc' : 'asc';
  }
  return 'asc';
}

const LLAVE = 'hub.orden.';
function leerGuardado<K extends string>(guardar: string | undefined, columnas: Record<string, unknown>): Orden<K> | null {
  if (!guardar) return null;
  try {
    const o = JSON.parse(localStorage.getItem(LLAVE + guardar) ?? 'null') as Orden<K> | null;
    return o && o.col in columnas && (o.dir === 'asc' || o.dir === 'desc') ? o : null;
  } catch { return null; }
}

/** Orden de una tabla que ya tiene todas sus filas: devuelve las filas ordenadas y el orden para los encabezados. */
export function useOrden<T, K extends string>(filas: readonly T[], columnas: Columnas<T, K>, inicial: Orden<NoInfer<K>> | null = null, guardar?: string) {
  const [orden, setOrdenCrudo] = useState<Orden<K> | null>(() => leerGuardado<K>(guardar, columnas) ?? inicial);
  useEffect(() => {
    if (!guardar) return;
    try { if (orden) localStorage.setItem(LLAVE + guardar, JSON.stringify(orden)); else localStorage.removeItem(LLAVE + guardar); } catch { /* sin almacenamiento */ }
  }, [guardar, orden]);
  // Las funciones de `columnas` se arman en cada render: el orden depende de las filas y de qué columna está elegida.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ordenadas = useMemo(() => ordenarFilas(filas, columnas, orden), [filas, orden?.col, orden?.dir]);
  const setOrden = (col: K) => setOrdenCrudo((o) => o && o.col === col
    ? { col, dir: o.dir === 'asc' ? 'desc' : 'asc' }
    : { col, dir: dirInicial(filas, columnas[col]) });
  return { filas: ordenadas, orden, setOrden, volverAlOrdenOriginal: () => setOrdenCrudo(inicial) };
}

/**
 * Orden de una lista que ordena el servidor (trae las filas de a páginas): solo guarda qué columna y en qué sentido, y el
 * que llama lo manda en la consulta. `deMayorAMenor` son las columnas que arrancan de mayor a menor al primer clic.
 */
export function useOrdenServidor<K extends string>(guardar: string, columnas: readonly K[], inicial: Orden<NoInfer<K>> | null = null, deMayorAMenor: readonly K[] = []) {
  const todas = Object.fromEntries(columnas.map((k) => [k, true]));
  const [orden, setOrdenCrudo] = useState<Orden<K> | null>(() => leerGuardado<K>(guardar, todas) ?? inicial);
  useEffect(() => {
    try { if (orden) localStorage.setItem(LLAVE + guardar, JSON.stringify(orden)); else localStorage.removeItem(LLAVE + guardar); } catch { /* sin almacenamiento */ }
  }, [guardar, orden]);
  const setOrden = (col: K) => setOrdenCrudo((o) => o && o.col === col
    ? { col, dir: o.dir === 'asc' ? 'desc' : 'asc' }
    : { col, dir: deMayorAMenor.includes(col) ? 'desc' : 'asc' });
  return { orden, setOrden };
}

/**
 * Contenido del encabezado de una columna que se puede ordenar: un botón (se llega con Tab, se aprieta con Enter) con la
 * flecha del sentido. Va adentro del `<th>`, que lleva `aria-sort` con `ariaSort(orden, col)`.
 */
export function ThOrden<K extends string>({ col, orden, onOrden, children, titulo }: {
  col: K; orden: Orden<K> | null; onOrden: (col: K) => void; children: ReactNode; titulo?: string;
}) {
  const on = orden?.col === col;
  return (
    <button type="button" className={`th-orden${on ? ' on' : ''}`} onClick={() => onOrden(col)}
      title={titulo ?? (on ? (orden!.dir === 'asc' ? 'Ordenado de menor a mayor: tocá para dar vuelta' : 'Ordenado de mayor a menor: tocá para dar vuelta') : 'Ordenar por esta columna')}>
      {children}
      <span className="sort-ind" aria-hidden="true">{on ? (orden!.dir === 'asc' ? '▲' : '▼') : '↕'}</span>
    </button>
  );
}

/** El `<th>` entero de una columna que se ordena: `<ThCol col="usos" orden={orden} onOrden={setOrden} num>En productos</ThCol>`. */
export function ThCol<K extends string>({ col, orden, onOrden, num, className, children, titulo }: {
  col: K; orden: Orden<K> | null; onOrden: (col: K) => void; num?: boolean; className?: string; children: ReactNode; titulo?: string;
}) {
  return (
    <th className={[num ? 'numcol' : '', className ?? ''].filter(Boolean).join(' ') || undefined} aria-sort={ariaSort(orden, col)}>
      <ThOrden col={col} orden={orden} onOrden={onOrden} titulo={titulo}>{children}</ThOrden>
    </th>
  );
}

/** Texto del total para la barra de abajo: «53 impresores», o «4 de 53 impresores» cuando se busca o filtra. */
export function totalTexto(visibles: number, total: number, uno: string, varios: string) {
  const n = (x: number) => x.toLocaleString('es-AR');
  return `${visibles !== total ? `${n(visibles)} de ` : ''}${n(total)} ${total === 1 ? uno : varios}`;
}

/** Busca sin importar tildes ni mayúsculas en los textos de la fila. */
export const sinTildes = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
export function filtrarPorTexto<T>(filas: readonly T[], q: string, textos: (f: T) => Array<string | null | undefined>): T[] {
  const t = sinTildes(q.trim());
  return t ? filas.filter((f) => sinTildes(textos(f).filter(Boolean).join(' ')).includes(t)) : [...filas];
}

/** Valor de `aria-sort` para el `<th>` de la columna. */
export function ariaSort<K extends string>(orden: Orden<K> | null, col: K): 'ascending' | 'descending' | 'none' {
  return orden?.col === col ? (orden.dir === 'asc' ? 'ascending' : 'descending') : 'none';
}
