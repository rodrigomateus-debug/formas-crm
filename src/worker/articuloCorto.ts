// El artículo en una palabra, con su cantidad: «55 Gorros» para «Gorro Santa Fe Mesh Combinado Blanco - Azul - Algodon/Poliest
// - Zecat» (pedido de Producción del 23/12/2026 para el mail a los impresores). El nombre completo, con el color y los talles,
// va en la lista de productos del mail. Sin base ni red: lo prueba test/articulo-corto.test.mjs.

// Qué es el producto, en singular y plural. Se busca la primera de estas palabras del nombre («Contigo vaso térmico» → Vasos,
// «ECO BOLSA 45X40» → Bolsas); a igual lugar gana la más larga («Bolsito» no es «Bolsa», «Tote bag» antes que «Bag»).
const TIPOS: Array<[string, string]> = [
  ['Abanico', 'Abanicos'], ['Agenda', 'Agendas'], ['Almohadón', 'Almohadones'], ['Anotador', 'Anotadores'], ['Antifaz', 'Antifaces'], ['Auricular', 'Auriculares'],
  ['Balde', 'Baldes'], ['Bandana', 'Bandanas'], ['Bandeja', 'Bandejas'], ['Bandera', 'Banderas'], ['Banner', 'Banners'], ['Barbijo', 'Barbijos'], ['Bermuda', 'Bermudas'],
  ['Billetera', 'Billeteras'], ['Birome', 'Biromes'], ['Bolígrafo', 'Bolígrafos'], ['Bolsa', 'Bolsas'], ['Bolsita', 'Bolsitas'], ['Bolso', 'Bolsos'], ['Botella', 'Botellas'],
  ['Botinero', 'Botineros'], ['Buff', 'Buffs'], ['Buzo', 'Buzos'], ['Cable', 'Cables'], ['Cafetera', 'Cafeteras'], ['Caja', 'Cajas'], ['Calendario', 'Calendarios'], ['Camisa', 'Camisas'],
  ['Camiseta', 'Camisetas'], ['Campera', 'Camperas'], ['Capa', 'Capas'], ['Caramañola', 'Caramañolas'], ['Cargador', 'Cargadores'], ['Carpeta', 'Carpetas'], ['Carry on', 'Carry on'],
  ['Cartuchera', 'Cartucheras'], ['Cesto', 'Cestos'], ['Chaleco', 'Chalecos'], ['Chomba', 'Chombas'], ['Cinta', 'Cintas'], ['Conservadora', 'Conservadoras'], ['Cooler', 'Coolers'],
  ['Copa', 'Copas'], ['Credencial', 'Credenciales'], ['Cuaderno', 'Cuadernos'], ['Cubierto', 'Cubiertos'], ['Cuchillo', 'Cuchillos'], ['Cuello', 'Cuellos'], ['Delantal', 'Delantales'],
  ['Destapador', 'Destapadores'], ['Estuche', 'Estuches'], ['Gel refrigerante', 'Geles refrigerantes'], ['Gorra', 'Gorras'], ['Gorro', 'Gorros'], ['Guante', 'Guantes'], ['Imán', 'Imanes'],
  ['Individual', 'Individuales'], ['Jarra', 'Jarras'], ['Jarro', 'Jarros'], ['Juego', 'Juegos'], ['Kit', 'Kits'], ['Lanyard', 'Lanyards'], ['Lápiz', 'Lápices'], ['Lapicera', 'Lapiceras'],
  ['Libreta', 'Libretas'], ['Linterna', 'Linternas'], ['Llavero', 'Llaveros'], ['Lona', 'Lonas'], ['Lonchera', 'Loncheras'], ['Luncherita', 'Luncheritas'], ['Lunchera', 'Luncheras'],
  ['Mamadera', 'Mamaderas'], ['Manta', 'Mantas'], ['Mat', 'Mats'], ['Mate', 'Mates'], ['Matera', 'Materas'], ['Mazo de cartas', 'Mazos de cartas'], ['Medalla', 'Medallas'], ['Media', 'Medias'],
  ['Mochila', 'Mochilas'], ['Mousepad', 'Mousepads'], ['Mouse pad', 'Mouse pads'], ['Mouse', 'Mouses'], ['Mug', 'Mugs'], ['Naipe', 'Naipes'], ['Necessaire', 'Necessaires'], ['Neceser', 'Neceseres'],
  ['Pantalón', 'Pantalones'], ['Pañuelo', 'Pañuelos'], ['Parlante', 'Parlantes'], ['Paraguas', 'Paraguas'], ['Pelota', 'Pelotas'], ['Pendrive', 'Pendrives'], ['Pilusito', 'Pilusitos'], ['Piluso', 'Pilusos'],
  ['Pin', 'Pines'], ['Placa', 'Placas'], ['Plato', 'Platos'], ['Pochoclera', 'Pochocleras'], ['Porta tarjetas', 'Porta tarjetas'], ['Porta notebook', 'Porta notebooks'], ['Portanotebook', 'Portanotebooks'],
  ['Posavasos', 'Posavasos'], ['Power bank', 'Power banks'], ['Powerbank', 'Powerbanks'], ['Premio', 'Premios'], ['Pulsera', 'Pulseras'], ['Regla', 'Reglas'], ['Reloj', 'Relojes'], ['Remera', 'Remeras'],
  ['Reposera', 'Reposeras'], ['Resaltador', 'Resaltadores'], ['Riñonera', 'Riñoneras'], ['Rollo', 'Rollos'], ['Set', 'Sets'], ['Sombrero', 'Sombreros'], ['Sombrilla', 'Sombrillas'], ['Sticker', 'Stickers'],
  ['Tabla', 'Tablas'], ['Taza', 'Tazas'], ['Termo', 'Termos'], ['Toalla', 'Toallas'], ['Toallón', 'Toallones'], ['Tote bag', 'Tote bags'], ['Trofeo', 'Trofeos'], ['Valija', 'Valijas'], ['Vaso', 'Vasos'], ['Visera', 'Viseras'],
  ['Yerbera', 'Yerberas'],
];
const plano = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9+]+/g, ' ').trim();
const BUSCAR = TIPOS.flatMap(([uno, varios]) => [...new Set([plano(uno), plano(varios)])].map((clave) => ({ clave, uno, varios })))
  .sort((a, b) => b.clave.length - a.clave.length);
const mayuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// El nombre sin el proveedor (« - Zecat») ni lo repetido («Negro - Negro»): al impresor no le sirven, y en el rótulo de una caja
// el cliente no tiene que ver de qué importador es. `proveedores`: los nombres a sacar, además de los de los catálogos.
const DE_CATALOGO = ['zecat', 'articulos promocionales', 'cdo', 'stocksur', 'cdo stocksur', 'stocksur cdo', 'formas', 'nuevas formas', 'improm', 'promoproductos', 'irion', 'zom', 'x trade', 'xtrade', 'maya', 'bello'];
export function nombreParaImpresor(nombre: string, proveedores: string[] = []) {
  const partes = nombre.replace(/\s+/g, ' ').trim().split(/\s+-\s+/).filter((x) => plano(x));
  const saca = new Set([...DE_CATALOGO, ...proveedores.map(plano)].filter(Boolean));
  // En cualquier parte menos la primera, que es el producto («… - Zecat - Talle S»), o entre paréntesis («Taza (Zecat)»).
  const quedan = partes.filter((x, i) => !i || !saca.has(plano(x)))
    .map((x) => x.replace(/\s*\(([^()]*)\)/g, (todo, adentro: string) => (saca.has(plano(adentro)) ? '' : todo)).trim()).filter(Boolean);
  return quedan.filter((x, i) => !i || !plano(quedan[i - 1]).endsWith(plano(x))).join(' - ') || nombre.trim();
}

export interface Corto { uno: string; varios: string }
export function articuloCorto(nombre: string): Corto {
  // El nombre hasta el primer guion, sin las comillas del modelo: lo que se usa si no se reconoce qué es.
  const base = mayuscula(nombre.split(/\s+-\s+/)[0].replace(/['"’‘“”«»]/g, '').replace(/\s+/g, ' ').replace(/[\s.,;:]+$/, '').trim() || nombre.trim());
  const igual = { uno: base, varios: base };
  const p = ` ${plano(base)} `;
  if (p.includes('+')) return igual;   // «Toallón + Bolsita»: son dos cosas, no se achica
  let mejor: { en: number; t: (typeof BUSCAR)[number] } | null = null;
  for (const t of BUSCAR) {
    const en = p.indexOf(` ${t.clave} `);
    if (en >= 0 && (!mejor || en < mejor.en)) mejor = { en, t };
  }
  if (!mejor) return igual;
  const { uno, varios } = mejor.t;
  // Un set, kit o juego solo no dice nada: «Sets de mate», «Kits de asado», «Sets x2 tazas».
  if (['Set', 'Kit', 'Juego'].includes(uno)) {
    const que = base.match(/^(?:sets?|kits?|juegos?)\s+((?:de\s+(?:\d+\s+)?|x\s?\d+\s+)[\p{L}]+)/iu)?.[1]?.toLowerCase();
    if (!que) return base.split(' ').length > 1 ? igual : { uno, varios };
    return { uno: `${uno} ${que}`, varios: `${varios} ${que}` };
  }
  return { uno, varios };
}

export const miles = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
// «55 Gorros, 15 Mochilas»: los del mismo tipo se suman, en el orden en que vienen.
export function resumenArticulos(arts: Array<{ nombre: string; cantidad: number }>) {
  const suma = new Map<string, { c: Corto; n: number }>();
  for (const a of arts) {
    const c = articuloCorto(a.nombre), k = plano(c.varios), y = suma.get(k);
    if (y) y.n += a.cantidad; else suma.set(k, { c, n: a.cantidad });
  }
  return [...suma.values()].map(({ c, n }) => `${miles(n)} ${n === 1 ? c.uno : c.varios}`);
}
