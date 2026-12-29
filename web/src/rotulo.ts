// El rótulo de las cajas de una entrega (pedido de Rodrigo del 23/12/2026; docs/ROTULOS.md). Un rótulo por bulto, a un solo
// color, para la impresora térmica Zebra. Lo usan la ventana «Rótulos» (Depósito y Cronograma) y la hoja que abre Claude
// (rotulos.ts del servidor): el mismo dibujo en los dos lados.
//
// Reglas de la térmica: negro puro (sin grises ni tramas), letra de 7 pt para arriba y trazos de 0,25 mm o más (2 puntos a
// 203 dpi). Cada módulo del QR mide 0,75 mm: 6 puntos justos a 203 dpi, para que no salgan desparejos.
import { LOGO, LOGO_VISTA, QR, QR_LADO } from './rotuloMarca';
import { llenar, partes, topesDe as topesRenglon, type EntranAntes } from './porBulto';

// `nota`: lo que lleva la entrega entera y el PDV, para que se entienda la cantidad de la caja.
// `codigo`: el del cliente; `nuestro`: cómo lo llamamos nosotros, si el rótulo lleva el nombre que usa el cliente (docs/CLIENTE-PIDE.md).
export interface ItemRotulo { cantidad: number | null; nombre: string; nota?: string; codigo?: string; nuestro?: string }
export interface DatosRotulo {
  destinatario: string; contacto: string; calle: string; localidad: string;
  expreso: string; pdv: string; unidad: string; fragil: boolean;
  oc?: string;   // la orden de compra del cliente
}
// Lo que dice cada caja: qué bulto es y qué lleva. `propio`: el contenido es de esa caja (o de las de ese producto); si no,
// es el de toda la entrega (cajas combinadas: no se sabe qué va en cada una).
export interface BultoRotulo { n: number; de: number; items: ItemRotulo[]; propio: boolean }

export const MEDIDAS_ROTULO = [
  { id: '100x100', nombre: '100 × 100 mm', ancho: 100, alto: 100 },
  { id: '100x150', nombre: '100 × 150 mm', ancho: 100, alto: 150 },
] as const;
export type MedidaRotulo = (typeof MEDIDAS_ROTULO)[number]['id'];
export const medidaRotulo = (id: unknown) => MEDIDAS_ROTULO.find((m) => m.id === id) ?? MEDIDAS_ROTULO[0];

// Las cajas de una entrega. `renglones`: los bultos que anotó la mesa (deposito.ts), cada uno con sus productos; los de un solo
// producto llevan ese producto, y si hay alguno combinado (sin producto o con varios) cuenta solo lo combinado, como en
// «Bultos totales». Con un solo producto, está en todas. Si no se sabe qué va en cada caja, todas dicen el contenido entero.
// `total`: lo que lleva todo el PDV de ese producto, si se sabe. `codigo` y `en_cliente`: cómo lo llama el cliente; `recordado`: cuándo
// se usó eso, si viene de otro pedido; `base`: el nombre sin los talles, para recordarlo.
export interface ProductoRotulo { id: string; nombre: string; cantidad: number | null; total?: number | null; entran_antes?: EntranAntes[];
  base?: string; codigo?: string; en_cliente?: string; recordado?: string }
// `por_caja`: cuántos entran en cada una de esas cajas, si se dijo (porBulto.ts): la última lleva lo que sobra.
export interface RenglonRotulo { cantidad: number; productos: string[]; por_caja?: number; por_bulto?: number[] }
export const MAX_ROTULOS = 200;
// Cuánto va en cada caja (pedido de Rodrigo del 29/12/2026). `repartir`: la cantidad se divide en partes iguales entre las cajas
// del producto (1.000 en 3: 334, 333 y 333). `manual`: lo que dijo la persona, por producto y en el orden de las cajas.
export type Reparto = Record<string, number[]>;
export interface OpcionesReparto { repartir?: boolean; manual?: Reparto | null }
const cuentan = (rs: RenglonRotulo[]) => { const aMano = rs.filter((r) => r.productos.length !== 1); return aMano.length ? aMano : rs; };
export const totalRenglones = (rs: RenglonRotulo[]) => cuentan(rs).reduce((n, r) => n + r.cantidad, 0);
const cuantas = (total: number) => Math.min(MAX_ROTULOS, Math.max(0, Math.floor(total) || 0));

// Qué productos van en cada caja; null: no se sabe.
function enCadaCaja(productos: ProductoRotulo[], renglones: RenglonRotulo[], de: number): Array<ProductoRotulo[] | null> {
  if (totalRenglones(renglones) !== de) return Array.from({ length: de }, () => (productos.length === 1 ? productos : null));
  return cuentan(renglones).flatMap((r) => {
    const suyos = productos.filter((p) => r.productos.includes(p.id));
    return Array.from({ length: r.cantidad }, () => (suyos.length ? suyos : productos.length === 1 ? productos : null));
  });
}
// Cuántos entran en cada caja, si se dijo; vale solo si las cajas son las anotadas.
const topesDe = (renglones: RenglonRotulo[], de: number): Array<number | null> => (totalRenglones(renglones) !== de ? Array.from({ length: de }, () => null)
  : cuentan(renglones).flatMap((r) => (r.productos.length === 1 ? topesRenglon(r) : Array.from({ length: r.cantidad }, () => null))));
export const seSabeQueVa = (productos: ProductoRotulo[], renglones: RenglonRotulo[], total: number) => enCadaCaja(productos, renglones, cuantas(total)).every(Boolean);

export function armarBultos(productos: ProductoRotulo[], renglones: RenglonRotulo[], total: number, { repartir = true, manual }: OpcionesReparto = {}): BultoRotulo[] {
  const de = cuantas(total);
  const suyos = manual ? Array.from({ length: de }, (_, i) => productos.filter((p) => !manual[p.id] || manual[p.id][i] > 0)) : enCadaCaja(productos, renglones, de);
  const divide = repartir && suyos.every(Boolean), topes = topesDe(renglones, de);
  const nota = (p: ProductoRotulo, k: number) => [k > 1 && p.cantidad != null ? `${num.format(p.cantidad)} en ${k === de ? 'los ' : ''}${num.format(k)} bultos` : '',
    p.total != null && p.cantidad != null && p.total > p.cantidad ? `${num.format(p.total)} en el PDV` : ''].filter(Boolean).join(', ') || undefined;
  return suyos.map((ps, i) => ({ n: i + 1, de, propio: !!ps, items: (ps ?? productos).map((p): ItemRotulo => {
    const cajas = ps ? suyos.flatMap((x, j) => (x?.includes(p) ? [j] : [])) : [i];
    const k = cajas.length, q = p.cantidad;
    const cantidad = manual?.[p.id] ? manual[p.id][i] : q == null || (k === 1 && topes[cajas[0]] == null) ? q : divide ? llenar(q, cajas.map((j) => topes[j]))?.[cajas.indexOf(i)] ?? null : k === 1 ? q : null;
    return { cantidad, nombre: p.en_cliente?.trim() || p.nombre, nota: nota(p, k), ...(p.codigo?.trim() ? { codigo: p.codigo.trim() } : {}), ...(p.en_cliente?.trim() ? { nuestro: p.nombre } : {}) };
  }) }));
}

// El punto de partida para decir a mano qué va en cada caja: lo que ya se sabe o, si no, partes iguales en todas.
export function repartoInicial(productos: ProductoRotulo[], renglones: RenglonRotulo[], total: number): Reparto {
  const de = cuantas(total), cajas = enCadaCaja(productos, renglones, de), saben = cajas.every(Boolean), topes = topesDe(renglones, de);
  return Object.fromEntries(productos.filter((p) => p.cantidad != null).map((p) => {
    const van = cajas.flatMap((x, i) => (!saben || x!.includes(p) ? [i] : []));
    const ps = (saben && llenar(p.cantidad!, van.map((i) => topes[i]))) || (Number.isInteger(p.cantidad) ? partes(p.cantidad!, van.length || 1) : [p.cantidad!]);
    return [p.id, cajas.map((_, i) => ps[van.indexOf(i)] ?? 0)];
  }));
}
// Lo que no cierra de un reparto a mano, o ''. Los bultos siempre suman lo que lleva la entrega.
export const sumaReparto = (xs: number[]) => Math.round(xs.reduce((n, x) => n + x, 0) * 1000) / 1000;
export function faltaReparto(productos: ProductoRotulo[], total: number, manual?: Reparto | null) {
  if (!manual) return '';
  const de = cuantas(total);
  for (const p of productos) {
    const xs = manual[p.id];
    if (!xs || p.cantidad == null) continue;
    if (xs.length !== de || xs.some((x) => !Number.isFinite(x) || x < 0)) return `Revisá cuánto de ${p.nombre} va en cada bulto.`;
    if (sumaReparto(xs) !== p.cantidad) return `De ${p.nombre}, los bultos suman ${num.format(sumaReparto(xs))} y son ${num.format(p.cantidad)}.`;
  }
  const vacia = armarBultos(productos, [], total, { manual }).find((b) => !b.items.length);
  return vacia ? `El bulto ${vacia.n} quedó vacío.` : '';
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const num = new Intl.NumberFormat('es-AR');

// Una coma suelta («Depósito , Calle 123») queda colgada al empezar el renglón: va pegada a lo de antes, sin repetirse ni en las puntas.
const comas = (s: string) => s.replace(/\s+/g, ' ').replace(/ ?,(?: ?,)+/g, ',').replace(/ ,(?=\S)/g, ', ').replace(/ ,/g, ',').replace(/^[ ,]+|[ ,]+$/g, '');

// Un teléfono no se parte en dos renglones: los espacios entre números van duros.
const juntos = (s: string) => s.replace(/(\d) (?=\d)/g, '$1\u00a0');

function hoja(d: DatosRotulo, b: BultoRotulo) {
  // Con un solo producto, el código va grande y el nombre nuestro abajo, en chico; con varios, todo en un renglón.
  const varios = b.items.length > 1;
  const items = b.items.map((i) => `<li${varios ? ' class="varios"' : ''}>${i.codigo ? `<strong>${varios ? '' : 'Cód. '}${esc(i.codigo)}</strong> ` : ''}${i.cantidad != null ? `<b>${esc(num.format(i.cantidad))}</b> ` : ''}${esc(i.nombre)}${i.nota ? ` <span class="nota">(${esc(i.nota)})</span>` : ''}${i.nuestro && !varios ? `<em>Formas: ${esc(i.nuestro)}</em>` : ''}</li>`).join('');
  return `<section class="rotulo">
  <header><svg class="logo" viewBox="${LOGO_VISTA}" role="img" aria-label="Formas"><path d="${LOGO}"/></svg>
    <p>Remitente: Formas Publicitarias SA<br>Matienzo 1308 (B1604AVB) Florida Oeste<br>Buenos Aires · Tel. 11 4760-9007</p></header>
  ${d.expreso ? `<div class="expreso">${/^expreso\b/i.test(d.expreso) ? '' : '<span>Expreso</span>'}<b data-ajuste="1">${esc(d.expreso)}</b></div>` : ''}
  <div class="destino" data-bloque>
    <p class="nombre">${esc(comas(d.destinatario))}</p>
    ${d.calle ? `<p class="calle">${esc(comas(d.calle))}</p>` : ''}
    ${d.localidad ? `<p class="localidad">${esc(comas(d.localidad))}</p>` : ''}
    ${d.contacto ? `<p class="contacto">Recibe: ${esc(juntos(comas(d.contacto)))}</p>` : ''}
  </div>
  <div class="contenido"><p>${b.propio || b.de === 1 ? 'Contenido de este bulto' : `Contenido de los ${num.format(b.de)} bultos`}${d.fragil ? '<b class="fragil">Frágil</b>' : ''}</p><ul data-lista>${items}</ul></div>
  <footer>
    <div class="numeros${b.de > 99 ? ' muchos' : ''}">
      <div class="bulto"><span>Bulto</span><b>${num.format(b.n)}<i>de</i>${num.format(b.de)}</b></div>
      <div class="pdv"><span>PDV</span><b>${esc(d.pdv || '–')}</b></div>
      ${d.oc?.trim() ? `<div class="oc"><span>Orden de compra</span><b data-ajuste="1">${esc(d.oc.trim())}</b></div>` : `<div class="unidad">${esc(d.unidad)}</div>`}
    </div>
    <div class="tienda"><svg viewBox="0 0 ${QR_LADO} ${QR_LADO}" shape-rendering="crispEdges" role="img" aria-label="QR de formas.shop"><path d="${QR}"/></svg><p>formas.shop</p></div>
  </footer>
</section>`;
}

// Achica la letra del destinatario hasta que entre entero (nunca corta un nombre ni una dirección) y, si los productos no
// entran, deja los que entran y dice cuántos faltan. Corre adentro de la hoja, con la letra ya cargada. Va como texto porque
// la hoja es un documento aparte.
const AJUSTE = `
function ajustar() {
  var mal = 0;
  document.querySelectorAll('.rotulo').forEach(function (r) {
    r.querySelectorAll('[data-ajuste]').forEach(function (e) { var k = 1; while (e.scrollWidth > e.clientWidth && k > .4) { k -= .04; e.style.fontSize = k + 'em'; } });
    var ul = r.querySelector('[data-lista]'), lis = [].slice.call(ul.children), quedan = lis.length, mas = null;
    function sacar() {
      quedan--; ul.removeChild(lis[quedan]);
      if (!mas) { mas = document.createElement('li'); ul.appendChild(mas); }
      var n = lis.length - quedan; mas.textContent = 'y ' + n + (n === 1 ? ' producto más' : ' productos más') + ' (ver remito)';
    }
    while (quedan > 1 && ul.scrollHeight > ul.clientHeight + 1) sacar();
    var l = 1; while (ul.scrollHeight > ul.clientHeight + 1 && l > .7) { l -= .03; ul.style.setProperty('--l', l); }
    if (ul.scrollHeight > ul.clientHeight + 1) ul.querySelectorAll('.nota').forEach(function (e) { e.remove(); });
    // A quién va se tiene que leer: antes de achicarlo demasiado, le dejan lugar los productos.
    var d = r.querySelector('[data-bloque]'), t = 1;
    function entra(piso) {
      t = 1; d.style.setProperty('--t', t);
      while ((d.scrollHeight > d.clientHeight + 1 || d.scrollWidth > d.clientWidth + 1) && t > piso) { t -= .02; d.style.setProperty('--t', t); }
      return d.scrollHeight <= d.clientHeight + 1 && d.scrollWidth <= d.clientWidth + 1;
    }
    while (!entra(.62) && quedan > 1) sacar();
    // Con un solo producto no hay qué sacar: se va nuestro nombre, que es para nosotros, y se achica el suyo.
    if (!entra(.62)) ul.querySelectorAll('em').forEach(function (e) { e.remove(); });
    while (!entra(.62) && l > .7) { l -= .06; ul.style.setProperty('--l', l); }
    if (!entra(.62)) ul.querySelectorAll('.nota').forEach(function (e) { e.remove(); });
    if (!entra(.62)) entra(.42);
    if (d.scrollHeight > d.clientHeight + 1 || ul.scrollHeight > ul.clientHeight + 1) mal++;
  });
  document.documentElement.dataset.listo = mal ? 'no-entra' : 'si';
}
(document.fonts && document.fonts.load ? Promise.all([document.fonts.load('500 10px Poppins'), document.fonts.load('700 10px Poppins')]).then(function () { return document.fonts.ready; }) : Promise.resolve()).then(ajustar, ajustar);`;

export function htmlRotulos(d: DatosRotulo, bultos: BultoRotulo[], medida: MedidaRotulo, opts: { barra?: boolean; vista?: boolean } = {}) {
  return htmlEntregas([{ d, bultos }], medida, opts);
}
// Los rótulos de varias entregas en una sola impresión (el Rotulador: un PDV dividido); cada una cuenta sus propios bultos.
export function htmlEntregas(entregas: Array<{ d: DatosRotulo; bultos: BultoRotulo[] }>, medida: MedidaRotulo, opts: { barra?: boolean; vista?: boolean } = {}) {
  const m = medidaRotulo(medida);
  const alto = m.alto > 120;
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Rótulos ${esc(entregas[0]?.d.pdv ? `PDV ${entregas[0].d.pdv}` : '')}</title>
<style>
  @font-face { font-family: Poppins; font-weight: 500; src: url(/fuentes/poppins-500.woff2) format('woff2'); }
  @font-face { font-family: Poppins; font-weight: 700; src: url(/fuentes/poppins-700.woff2) format('woff2'); }
  @page { size: ${m.ancho}mm ${m.alto}mm; margin: 0; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { background: #e3e6ee; color: #000; font: 500 3mm/1.25 Poppins, Arial, sans-serif; }
  .rotulo { width: ${m.ancho}mm; height: ${m.alto}mm; padding: 4mm; background: #fff; overflow: hidden; display: flex; flex-direction: column; break-after: page; }
  .rotulo:last-of-type { break-after: auto; }
  header { display: flex; align-items: flex-end; justify-content: space-between; padding-bottom: 2.5mm; border-bottom: .5mm solid #000; }
  .logo { width: ${alto ? 34 : 29}mm; flex: none; }
  header p { font-size: 2.5mm; line-height: 1.3; }
  .expreso { display: flex; align-items: baseline; gap: 2mm; background: #000; color: #fff; margin-top: 2mm; padding: .8mm 2.5mm; font-size: 4.6mm; white-space: nowrap; }
  .expreso span { font-size: 3mm; } .expreso b { flex: 1; min-width: 0; overflow: hidden; }
  .destino { flex: 1; min-height: 0; overflow: hidden; display: flex; flex-direction: column; justify-content: center; padding: calc(2mm * var(--t)) 0; text-wrap: balance; --t: 1; --g: ${alto ? 1.35 : 1}; overflow-wrap: anywhere; }
  .destino > * { flex: none; }
  .nombre { font-size: calc(7.4mm * var(--t) * var(--g)); line-height: 1.08; font-weight: 700; }
  .calle { font-size: calc(5.2mm * var(--t) * var(--g)); line-height: 1.15; margin-top: calc(1.8mm * var(--t)); }
  .localidad { font-size: calc(5.2mm * var(--t) * var(--g)); line-height: 1.15; font-weight: 700; }
  .contacto { font-size: calc(3.9mm * var(--t) * var(--g)); line-height: 1.2; margin-top: calc(1.6mm * var(--t)); }
  .contenido { border-top: .25mm solid #000; padding: 1.6mm 0; }
  .contenido > p { font-size: 2.6mm; display: flex; justify-content: space-between; align-items: center; }
  .contenido .fragil { background: #000; color: #fff; font-size: 3.6mm; line-height: 1.45; padding: .3mm 2mm; text-transform: uppercase; }
  .contenido ul { list-style: none; max-height: ${alto ? 34 : 17.5}mm; overflow: hidden; }
  .contenido li { font-size: calc(${alto ? 4.2 : 3.6}mm * var(--l, 1)); line-height: 1.25; overflow-wrap: anywhere; }
  .contenido strong { display: block; font-size: calc(5.4mm * var(--l, 1)); line-height: 1.15; }
  .contenido em { display: block; font-style: normal; font-size: 2.6mm; line-height: 1.25; }
  .contenido .varios { font-size: calc(${alto ? 4.2 : 3.1}mm * var(--l, 1)); } .contenido .varios strong { display: inline; font-size: 1.15em; }
  footer { display: flex; justify-content: space-between; align-items: stretch; border-top: .5mm solid #000; padding-top: 2mm; }
  .numeros { display: grid; grid-template-columns: auto auto; column-gap: 6mm; align-content: space-between; }
  .numeros span { display: block; font-size: 3mm; line-height: 1.1; }
  .numeros b { font-size: 11mm; line-height: 1.05; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .bulto i { font: 500 4.6mm/1 Poppins, Arial, sans-serif; margin: 0 1.4mm; }
  .muchos .bulto b { font-size: 8.6mm; line-height: 1.34; } .muchos .bulto i { font-size: 3.6mm; margin: 0 1mm; }
  .numeros .pdv { align-self: end; padding-bottom: 1mm; } .numeros .pdv b { font-size: 5mm; line-height: 1.3; }
  .oc { grid-column: 1 / -1; width: 67mm; } .numeros .oc b { display: block; font-size: 6.4mm; line-height: 1.1; overflow: hidden; }
  .unidad { grid-column: 1 / -1; display: flex; align-items: center; gap: 3mm; font-size: 3.4mm; line-height: 1.2; min-height: 6mm; }
  .tienda { flex: none; width: 18.75mm; }
  .tienda svg { display: block; width: 18.75mm; height: 18.75mm; }
  .tienda p { font-size: 2.85mm; font-weight: 700; line-height: 1.1; margin-top: 2.4mm; text-align: center; white-space: nowrap; }
  .barra { padding: 14px 16px; background: #fff; font: 500 14px/1.4 Poppins, Arial, sans-serif; display: flex; gap: 12px; align-items: center; }
  .barra button { font: inherit; padding: 9px 16px; border: 0; border-radius: 6px; background: #000085; color: #fff; cursor: pointer; }
  @media screen { .rotulo { margin: 4mm auto; } }
  ${opts.vista ? '@media screen { body { background: #fff; } .rotulo { margin: 0; } }' : ''}
  @media print { body { background: #fff; } .barra { display: none; } }
</style></head><body>
${opts.barra ? `<div class="barra"><button type="button" onclick="window.print()">Imprimir</button><span>Papel de ${m.ancho} × ${m.alto} mm, escala 100 % y sin márgenes.</span></div>` : ''}${entregas.flatMap(({ d, bultos }) => bultos.map((b) => hoja(d, b))).join('\n')}
<script>${AJUSTE}</script>
</body></html>`;
}

// La etiqueta de prueba de la impresora (29/12/2026: el driver tenía otro papel y el rótulo salía achicado o cortado): un marco
// a 3 mm del borde y una línea de 80 mm. Si no se ven los cuatro lados o la línea mide otra cosa, el papel del driver está mal.
export function htmlPrueba(medida: MedidaRotulo) {
  const m = medidaRotulo(medida);
  return `<!doctype html><html lang="es" data-listo="si"><head><meta charset="utf-8"><title>Etiqueta de prueba</title><style>
  @page { size: ${m.ancho}mm ${m.alto}mm; margin: 0; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { color: #000; background: #fff; font: 700 4.2mm/1.35 Arial, sans-serif; }
  .prueba { width: ${m.ancho}mm; height: ${m.alto}mm; padding: 3mm; overflow: hidden; }
  .marco { height: 100%; border: .5mm solid #000; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 5mm; text-align: center; }
  .linea { width: 80mm; height: 5mm; border: solid #000; border-width: 0 .5mm .5mm; }
</style></head><body><section class="prueba"><div class="marco">
  <p>Etiqueta de prueba<br>${m.ancho} × ${m.alto} mm</p><div class="linea"></div><p>Esta línea mide 80 mm</p><p>Se tienen que ver<br>los cuatro lados del marco</p>
</div></section></body></html>`;
}

// Una dirección como la da Google («Calle 123, B1604 Localidad, Provincia, Argentina») en los dos renglones del rótulo: la
// calle con su piso o depto, y la localidad con el código postal y la provincia.
export function partirDireccion(direccion: string | null | undefined, detalle?: string | null) {
  const partes = String(direccion ?? '').replace(/\s+/g, ' ').split(',').map((x) => x.trim()).filter((x) => x && !/^argentina$/i.test(x));
  const extra = String(detalle ?? '').replace(/\s+/g, ' ').trim();
  return { calle: partes.length ? [partes[0], extra].filter(Boolean).join(', ') : '', localidad: partes.slice(1).join(', ') };
}

// Los avisos que siguen valiendo después de lo que se completó a mano.
export const avisosVigentes = (avisos: string[], c: Pick<DatosRotulo, 'calle' | 'localidad' | 'contacto' | 'expreso'>) => avisos.filter((a) => !(a.startsWith('Falta la dirección') && c.calle)
  && !(a.startsWith('Falta la localidad') && c.localidad) && !(a.startsWith('Falta el código') && (/\d{4}/.test(c.localidad) || !c.expreso)) && !(a.startsWith('No está cargado quién') && c.contacto)
  && !(a.startsWith('Va al interior') && c.expreso) && !(a.startsWith('Va por expreso') && !c.expreso));

// Lo que impide imprimir (una caja sin destinatario, sin dirección o sin su número no sirve), o ''.
export function faltaRotulo(d: DatosRotulo, bultos: number) {
  if (!d.destinatario.trim()) return 'Falta el destinatario.';
  if (!d.calle.trim()) return 'Falta la dirección de entrega.';
  if (!Number.isInteger(bultos) || bultos < 1) return 'Falta decir cuántos bultos son.';
  if (bultos > MAX_ROTULOS) return `Son hasta ${MAX_ROTULOS} rótulos por vez.`;
  return '';
}
