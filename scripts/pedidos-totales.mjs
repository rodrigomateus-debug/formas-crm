// Total sin IVA de cada pedido: Finnegans → pedidos del CRM. Corre en GitHub Actions (.github/workflows/pedidos-totales.yml):
// cada hora en horario de trabajo con los pedidos de los últimos 120 días, y una vez por día con todos desde 2023.
//
// Lee el informe de pedidos de venta por producto de Finnegans (solo lectura), suma el neto de cada renglón (sin IVA, en
// pesos) por pedido y le pasa al CRM {"PEDVTASTP - 31277": total, …}. El CRM lo guarda en el «Total sin IVA» de los pedidos
// con ese pedido de Finnegans; el tablero de pedidos lo suma abajo de cada columna.
//
//   CRM_URL=https://formas-crm.rodrigo-mateus.workers.dev CRM_TOKEN=fcrm_… FIN_CLIENT_ID=… FIN_SECRET=… node scripts/pedidos-totales.mjs
//   DESDE=2023-01-01 trae desde esa fecha (si no, los últimos 120 días). DRY_RUN=1 calcula sin mandar nada.
//
// EL REPO ES PÚBLICO: este script nunca imprime clientes ni montos, solo cantidades.
import { pathToFileURL } from 'node:url';
import { fetchCrm } from './crm-reintentos.mjs';

const FIN = (process.env.FINNEGANS_API_URL ?? 'https://api.finneg.com/api').replace(/\/$/, '');
// Formas Publicitarias SA y FP DEMO (donde se factura lo que no lleva IVA): el mismo negocio, con una sola numeración de
// pedidos y facturas (ningún número se repite entre las dos; revisado el 20/11/2026). Por las dudas, si un número
// apareciera en las dos, vale el de Formas.
const EMPRESAS = ['EMPRE01', '7'];
const DIA = 86_400_000;
const masDias = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * DIA).toISOString().slice(0, 10);

// «PEDVTASTP - 00031277» y «PEDVTASTP - 31277» son el mismo pedido (igual que clavePedido en src/worker/totales.ts).
export const clavePedido = (p) => {
  const m = String(p ?? '').match(/^\s*([A-Za-z]+)\s*-\s*(\d+)\s*$/);
  return m ? `${m[1].toUpperCase()} - ${Number(m[2])}` : null;
};

// Renglones del informe → total sin IVA por pedido. Los renglones anulados y los objetivos de venta no cuentan.
export function totalesPorPedido(filasPorEmpresa) {
  const out = {};
  for (const filas of filasPorEmpresa) {
    const suma = new Map();
    for (const r of filas) {
      const k = clavePedido(r.DOCNROINT);
      if (!k || /^PDVOBJETIVOS/.test(k) || /anulad/i.test(r.ESTADO ?? '')) continue;
      suma.set(k, (suma.get(k) ?? 0) + Number(r.IMPORTEMONPRINCIPAL ?? r.IMPORTE ?? 0));
    }
    for (const [k, v] of suma) if (!(k in out)) out[k] = Math.round(v * 100) / 100;
  }
  return out;
}

// El vendedor de cada pedido según los mismos renglones (el que más se repite; sin «STP», que es la tienda). El CRM se
// lo pone de propietario a los pedidos que no tienen (ClickUp no trae el VENDEDOR o trae uno que no es usuario).
export function vendedoresPorPedido(filasPorEmpresa) {
  const out = {};
  for (const filas of filasPorEmpresa) {
    const cuenta = new Map();
    for (const r of filas) {
      const k = clavePedido(r.DOCNROINT);
      const v = String(r.VENDEDOR ?? '').trim();
      if (!k || !v || /^stp$/i.test(v) || /^PDVOBJETIVOS/.test(k)) continue;
      const m = cuenta.get(k) ?? new Map();
      m.set(v, (m.get(v) ?? 0) + 1);
      cuenta.set(k, m);
    }
    for (const [k, m] of cuenta) if (!(k in out)) out[k] = [...m].sort((a, b) => b[1] - a[1])[0][0];
  }
  return out;
}
// La fecha de cada pedido de venta (la más vieja de sus renglones): el CRM la guarda en «Fecha del pedido», para los tiempos
// de entrega del Inicio de Producción.
export function fechasPorPedido(filasPorEmpresa) {
  const out = {};
  for (const filas of filasPorEmpresa) {
    const de = {};
    for (const r of filas) {
      const k = clavePedido(r.DOCNROINT);
      const f = aIso(r.FECHA);
      if (!k || !f || /^PDVOBJETIVOS/.test(k)) continue;
      if (!de[k] || f < de[k]) de[k] = f;
    }
    for (const [k, f] of Object.entries(de)) if (!(k in out)) out[k] = f;
  }
  return out;
}
// Los objetivos de venta de cada unidad por mes: {shop: {"2026-12": monto}, noestres: {…}, corporate: {…}}. Son los documentos
// «Objetivos de venta» de Finnegans, los mismos que usa el tablero de Formas Shop (formas-shop-tablero, shop_data.py
// objetivos_mensuales): el de Formas Shop dice «Formas.Shop» en el producto; el de No Estrés va con su talonario PEDVTANOE
// o lo nombra. Todos los demás son los personales de cada vendedora de Corporate (cargados a su nombre en VENDEDOR), como en
// el tablero de márgenes (formas-tablero, refresh_margenes.py: OBJ_UN «Corporate»): el de la unidad es la suma, y cada uno
// va también en `vendedoras.corporate[«nombre de Finnegans»]` (pedido de Ro del 21/12/2026: «cada vendedora de corporate
// tiene su propio objetivo»). Sin anulados. Para la pestaña «Plata» de Prioridades.
export function objetivosPorMes(filasPorEmpresa) {
  const out = {};
  const vend = {};
  const sinTildes = (x) => String(x ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  for (const filas of filasPorEmpresa) {
    for (const r of filas) {
      const doc = String(r.DOCNROINT ?? '').trim().toUpperCase();
      const esObjetivo = /objetivo/i.test(String(r.TRANSACCONSUBTIPONOMBRE ?? '')) || /^(PDVOBJETIVOS|PEDVTANOE)\b/.test(doc);
      const f = aIso(r.FECHA);
      if (!esObjetivo || !f || /anulad/i.test(r.ESTADO ?? '')) continue;
      const texto = sinTildes(`${r.PRODUCTO ?? ''} ${r.DESCRIPCION ?? ''}`);
      const unidad = /^PEDVTANOE\b/.test(doc) || /no\s*estres/.test(texto) ? 'noestres' : /formas\s*\.?\s*shop/.test(texto) ? 'shop' : 'corporate';
      const mes = f.slice(0, 7);
      const monto = Number(r.IMPORTEMONPRINCIPAL ?? r.IMPORTE ?? 0);
      (out[unidad] ??= {})[mes] = Math.round(((out[unidad][mes] ?? 0) + monto) * 100) / 100;
      const quien = String(r.VENDEDOR ?? '').trim();
      if (unidad === 'corporate' && quien) {
        const m = ((vend.corporate ??= {})[quien] ??= {});
        m[mes] = Math.round(((m[mes] ?? 0) + monto) * 100) / 100;
      }
    }
  }
  if (Object.keys(vend).length) out.vendedoras = vend;
  return out;
}
// La venta de cada unidad por día, para comparar con el año anterior en «Plata» de Prioridades (pedido de Ro del 20/12/2026):
// {shop: {"2025-12-19": {monto, pedidos}}, corporate: {…}, noestres: {…}}. La unidad sale del talonario (PEDVTASTP Formas
// Shop, PEDVTAFP Corporate, PEDVTANE No Estrés), la fecha es la del pedido (su renglón más viejo) y el monto, la suma sin IVA
// de sus renglones. Los pedidos con algún renglón anulado no cuentan. Formas Publicitarias y FP DEMO van juntas.
const UNIDAD_TALONARIO = { PEDVTASTP: 'shop', PEDVTAFP: 'corporate', PEDVTANE: 'noestres' };
export function ventasPorDia(filasPorEmpresa) {
  const pedidos = new Map();
  for (const filas of filasPorEmpresa) {
    for (const r of filas) {
      const k = clavePedido(r.DOCNROINT);
      const unidad = k && UNIDAD_TALONARIO[k.split(' - ')[0]];
      if (!unidad) continue;
      const o = pedidos.get(k) ?? { unidad, fecha: null, monto: 0, anulado: false };
      if (/anulad/i.test(r.ESTADO ?? '')) o.anulado = true;
      const f = aIso(r.FECHA);
      if (f && (!o.fecha || f < o.fecha)) o.fecha = f;
      o.monto += Number(r.IMPORTEMONPRINCIPAL ?? r.IMPORTE ?? 0);
      pedidos.set(k, o);
    }
  }
  const out = {};
  for (const o of pedidos.values()) {
    if (o.anulado || !o.fecha) continue;
    const d = ((out[o.unidad] ??= {})[o.fecha] ??= { monto: 0, pedidos: 0 });
    d.monto = Math.round((d.monto + o.monto) * 100) / 100;
    d.pedidos++;
  }
  return out;
}
// La venta de cada vendedora por mes, por unidad (pedido de Ro del 22/12/2026, «Plata»: el año a hoy de cada vendedora sale de
// Finnegans, porque el Hub tiene los pedidos recién desde marzo de 2026): {shop: {"Ana Pérez": {"2026-03": {monto, pedidos}}}}.
// Misma cuenta que ventasPorDia (talonario, fecha del renglón más viejo, sin anulados); la vendedora es el VENDEDOR del pedido.
export function ventasPorVendedora(filasPorEmpresa) {
  const pedidos = new Map();
  for (const filas of filasPorEmpresa) {
    for (const r of filas) {
      const k = clavePedido(r.DOCNROINT);
      const unidad = k && UNIDAD_TALONARIO[k.split(' - ')[0]];
      if (!unidad) continue;
      const o = pedidos.get(k) ?? { unidad, fecha: null, monto: 0, anulado: false, quien: '' };
      if (/anulad/i.test(r.ESTADO ?? '')) o.anulado = true;
      const f = aIso(r.FECHA);
      if (f && (!o.fecha || f < o.fecha)) o.fecha = f;
      if (!o.quien) o.quien = String(r.VENDEDOR ?? '').trim().slice(0, 80);
      o.monto += Number(r.IMPORTEMONPRINCIPAL ?? r.IMPORTE ?? 0);
      pedidos.set(k, o);
    }
  }
  const out = {};
  for (const o of pedidos.values()) {
    if (o.anulado || !o.fecha || !o.quien) continue;
    const d = (((out[o.unidad] ??= {})[o.quien] ??= {})[o.fecha.slice(0, 7)] ??= { monto: 0, pedidos: 0 });
    d.monto = Math.round((d.monto + o.monto) * 100) / 100;
    d.pedidos++;
  }
  return out;
}
// Finnegans cobra por cantidad de consultas: se cuentan y se informan al final de cada corrida.
export const consultas = { n: 0 };
// Los pedidos de venta recientes de una empresa (Formas Publicitarias o FP DEMO), para darlos de alta en el CRM sin esperar a ClickUp
// (src/worker/pedidosfin.ts): del primer renglón de cada pedido, el cliente, su CUIT, el vendedor, la fecha, la entrega y
// si es evento. Sin los anulados, Mercado Libre, MarketShell ni los objetivos de venta. `desde`: AAAA-MM-DD.
const aIso = (s) => { const m = String(s ?? '').match(/^(\d{2})[-/](\d{2})[-/](\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : String(s ?? '').match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? null; };
// Los pedidos que maneja Soutex y factura Formas por un tema administrativo (Rodrigo, 23/12/2026) no van al Hub de Formas: ni
// los PEDVTAST ni los de este cliente cargados con otro tipo de pedido. Es la misma regla con la que clientes.mjs no los cuenta.
// En los que están a nombre de Formas, el cliente figura en la descripción.
const CLIENTE_SOUTEX = /trafigura|refiner[ií]a\s+bah[ií]a\s+blanca/i;
export const esDeSoutex = (cliente, descripcion = '') => CLIENTE_SOUTEX.test(String(cliente ?? ''))
  || (/^\s*formas\s+publicitarias/i.test(String(cliente ?? '')) && CLIENTE_SOUTEX.test(String(descripcion ?? '')));
export function pedidosNuevos(filas, desde) {
  const out = {};
  const anulados = new Set();
  for (const r of filas) {
    const k = clavePedido(r.DOCNROINT);
    if (!k || !/^PEDVTA(STP|FP|NE) - /.test(k)) continue;
    if (/anulad/i.test(r.ESTADO ?? '')) { anulados.add(k); continue; }
    const fecha = aIso(r.FECHA);
    if (k in out || !fecha || fecha < desde) continue;
    out[k] = { cliente: String(r.CLIENTE ?? '').trim(), cuit: String(r.NRODEIDENTIFICACION ?? '').trim(), vendedor: String(r.VENDEDOR ?? '').trim(), fecha,
      entrega: aIso(r.USRFECHAENTREGA), evento: r.USRESEVENTO === true || /^(s[ií]|true|1)$/i.test(String(r.USRESEVENTO ?? '')),
      ...(esDeSoutex(r.CLIENTE, r.DESCRIPCION) ? { soutex: true } : {}) };
  }
  for (const k of anulados) delete out[k];
  return out;
}
// La razón social (el cliente) y el CUIT de cada pedido de los 120 días, para ver si se los cambiaron en Finnegans después de
// cargado (pedido de Rodrigo del 18/12/2026, src/worker/cambiosFinnegans.ts): {"PEDVTASTP - 31277": {cliente, cuit}}.
export function razonesPorPedido(filas) {
  const out = {};
  for (const f of filas) for (const [k, p] of Object.entries(pedidosNuevos(f ?? [], '0000-00-00'))) if (!(k in out)) out[k] = { cliente: p.cliente, cuit: p.cuit };
  return out;
}
// La dirección de entrega de cada pedido (pedido de Rodrigo del 15/12/2026: «la mayoría de los pedidos vienen sin dirección
// de entrega»). En el informe hay dos campos del pedido de venta: «Dirección de entrega» (USRDIRECCIONENTREGA), que casi
// nadie llena, y «Observaciones de entrega» (USROBSERVACIONESENTREGA), donde muchas veces escriben la dirección (en los
// pedidos de la tienda llega sola: «Calle 123, Piso: 2, CP: 1234»). Medido el 15/12/2026 sobre 30 días: con la dirección
// sola, 1 de 56 pedidos de Formas Shop y 31 de 99 de Corporate; sumando las observaciones, 53 de 56 y 69 de 99.
// (En el pedido de venta que devuelve la API, USR_DireccionEntrega es un número, no el texto: por eso va del informe.)
// Parece una dirección: tiene código postal («CP: 1428», «C.P. B1638»), o una calle con su altura («San Martín 2966», «Av. del
// Libertador 1855»), sin contar «antes del 20», «contacto 1155…», «300 unidades» ni horarios. Con «piso»/«dpto» y un número, también.
const NO_CALLE = new Set(['del', 'de', 'la', 'las', 'los', 'el', 'antes', 'hasta', 'desde', 'entre', 'contacto', 'tel', 'tél', 'cel', 'telefono', 'teléfono',
  'whatsapp', 'wsp', 'hs', 'hora', 'horas', 'dia', 'día', 'dias', 'días', 'unidades', 'cantidad', 'total', 'pdv', 'pedido', 'oc', 'factura', 'remito',
  'cajas', 'bultos', 'por', 'para', 'con', 'son', 'mas', 'más', 'aprox', 'semana', 'diciembre', 'enero', 'febrero', 'noviembre', 'año', 'mail']);
export function pareceDireccion(s) {
  const t = String(s ?? '');
  if (/\b(cp|c\.p\.?|c[oó]digo postal)\s*:?\s*[a-z]?\d{4}/i.test(t)) return true;
  if (/\b(piso|dpto|depto)\b/i.test(t) && /\d/.test(t)) return true;
  for (const m of t.matchAll(/([a-záéíóúñ]{3,})\.?\s+(\d{2,5})\b(?!\s*(?:hs|hrs|horas|unid|uds|u\.|%|\/|:|de\s+(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)))/gi)) {
    if (!NO_CALLE.has(m[1].toLowerCase())) return true;
  }
  return false;
}
// La dirección de Finnegans, en partes para buscarla en Google Maps: `consulta` es calle y altura con la localidad, la
// provincia y el código postal («Calle Falsa 123, Sarandí, Buenos Aires, 1872»), sin piso, depto, teléfonos ni horarios;
// `detalle` es el piso, depto u oficina (va aparte, como en la tarjeta «Entrega»); `cp`, el código postal (4 cifras), para
// confirmar que Google la ubicó donde es; `altura`, el número de la calle, para lo mismo.
const ETIQUETAS = String.raw`direcci[oó]n(?: de entrega)?|calle|ciudad|localidad|barrio|partido|municipio|provincia|pcia\.?|c[oó]digo postal|cp|c\.p\.?|piso|dpto\.?|depto\.?|departamento|oficina|tel[eé]fono|tel\.?|cel(?:ular)?|whatsapp|contacto|recibe|recibir[aá]|horario|horarios|e-?mail|mail|observaciones?|entre calles|referencias?|nombre|dni|cuit|retira|transporte|expreso`;
const NO_ES_CALLE = /^(tel|cel|whatsapp|wsp|contacto|recibe|horario|entregar|llamar|coordinar|avisar|retira|mail|e-?mail|de \d|lunes|martes|mi[eé]rcoles|jueves|viernes)/i;
export function partesDireccion(s) {
  let t = String(s ?? '').replace(/&#(\d+);?/g, (_, n) => String.fromCharCode(Number(n))).replace(/[\r\n\t]+/g, ', ').replace(/\s+/g, ' ').trim();
  t = t.replace(/^.*?\bdirecci[oó]n(?: de entrega)?\s*:\s*/i, '').replace(/\s+[-–]\s+/g, ', ').replace(/\([^)]*\)?/g, ' ');
  const hasta = String.raw`(?=\s*(?:[,;|]|$|\b(?:${ETIQUETAS})\s*:))`;
  const campo = (nombres) => {
    const m = t.match(new RegExp(String.raw`\b(?:${nombres})\s*:\s*(.+?)${hasta}`, 'i'));
    return m ? m[1].trim().replace(/[.,;\s]+$/, '') || null : null;
  };
  const cpTexto = campo(String.raw`c[oó]digo postal|cp|c\.p\.?`) ?? t.match(/\b(?:cp|c\.p\.?)\s*:?\s*([a-z]?\d{4}[a-z]{0,3})\b/i)?.[1] ?? null;
  const cp = cpTexto?.match(/\d{4}/)?.[0] ?? null;
  let localidad = campo('ciudad|localidad|barrio|partido|municipio');
  const provincia = campo(String.raw`provincia|pcia\.?`);
  const PISO = /\b(piso|dpto\.?|depto\.?|departamento|oficina|of\.|unidad|uf|local|torre|lote)\s*[:.]?\s*([\w°º/-]+)|\b(\d{1,2})\s*(?:°|º|er|ro|do|to|vo|no|mo)?\s*(piso)\b/gi;
  const detalle = [...t.matchAll(PISO)].filter((m) => m[4] || /\d|^[a-z]$|^pb$/i.test(m[2])).map((m) => (m[4] ? `Piso ${m[3]}` : `${m[1].replace(/[.:]$/, '')} ${m[2]}`)).join(', ') || null;
  // Lo que no tiene etiqueta, en pedazos: el primero con calle y altura es la calle; uno sin números, la localidad.
  const libre = t.replace(new RegExp(String.raw`\b(?:${ETIQUETAS})\s*:\s*.*?${hasta}`, 'gi'), ',').replace(PISO, ',')
    .replace(/\b(?:cp|c\.p\.?)\s*:?\s*[a-z]?\d{4}[a-z]{0,3}\b/gi, ',');
  const pedazos = libre.split(/[,;|]|(?<!\b(?:[Aa]v|[Aa]vda|[Gg]ral|[Pp]te|[Dd]r|[Ss]ta|[Ss]to|[Cc]nel|[Tt]te|[Ii]ng|[Pp]je|[Bb]v|[Bb]lvd|[Nn]|[Nn]ro))\.\s+(?=[A-ZÁÉÍÓÚ])/)
    .map((x) => x.replace(/^[A-Za-zÁÉÍÓÚáéíóúñÑ ]{3,30}:\s*/, '').replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '')).filter(Boolean);
  // «Calle Falsa, 123, CP: …» (la columna de Finnegans separa la calle de la altura): se vuelven a juntar.
  for (let i = 0; i < pedazos.length - 1; i++) {
    if (!/\d/.test(pedazos[i]) && /[a-záéíóúñ]{3,}/i.test(pedazos[i]) && /^\d{1,5}\s*[a-z]?$/i.test(pedazos[i + 1])) { pedazos.splice(i, 2, `${pedazos[i]} ${pedazos[i + 1]}`); break; }
  }
  let calle = pedazos.find((x) => !NO_ES_CALLE.test(x) && /[a-záéíóúñ]{3,}/i.test(x) && /\b\d{1,5}\b/.test(x) && !/\d{6,}/.test(x.replace(/[\s-]/g, ''))) ?? null;
  // La altura: el primer número después del nombre de la calle que no es parte del nombre («9 de Julio», «Calle 12»).
  let altura = null;
  if (calle) {
    for (const m of calle.matchAll(/\b(\d{1,5})\b/g)) {
      const antes = calle.slice(0, m.index).trim(), despues = calle.slice(m.index + m[0].length);
      if (!antes || /^\s*de\b/i.test(despues) || /\b(calle|ruta|km|diagonal|pasaje)$/i.test(antes)) continue;
      altura = m[1];
      // Lo que sigue a la altura, si es otro número suelto (el código postal sin etiqueta, una unidad), no va a la búsqueda.
      calle = `${antes} ${m[1]}${despues.replace(/\s+(?:entre|e\/|esq\.?|esquina|y)\s.*$/i, '').replace(/^\s*(?:\d{1,5}\b|[a-z]\b).*$/i, '').replace(/\s+\d{4}\s*$/, '')}`.trim();
      break;
    }
  }
  if (!localidad) localidad = pedazos.find((x) => x !== calle && !/\d/.test(x) && !NO_ES_CALLE.test(x) && x.length <= 40 && /^[A-Za-zÁÉÍÓÚáéíóúñÑ. ]+$/.test(x)) ?? null;
  return { consulta: calle ? [calle, localidad, provincia, cp].filter(Boolean).join(', ') : null, calle, localidad, provincia, cp, altura, detalle };
}

export function direccionDeEntrega(dir, obs) {
  const limpio = (x) => String(x ?? '').replace(/\s+/g, ' ').trim();
  const d = typeof dir === 'string' ? limpio(dir) : '';
  if (d.length >= 8 && /[a-záéíóúñ]/i.test(d)) return d.slice(0, 300);
  const o = limpio(obs);
  // «Dirección de entrega: …» (como lo escriben en la tienda): desde ahí.
  const conEtiqueta = o.match(/direcci[oó]n(?:\s+de)?\s+entrega\s*:\s*(.+)$/i)?.[1] ?? null;
  const texto = conEtiqueta ?? o;
  return texto.length >= 8 && pareceDireccion(texto) ? texto.slice(0, 300) : null;
}
// {"PEDVTASTP - 31277": "Calle 123, CP: 1234" | null, …}: de cada pedido, la dirección de cualquiera de sus renglones (null si
// no tiene ninguna que parezca una dirección). Sin anulados ni objetivos de venta. Si un número estuviera en las dos
// empresas, vale el de Formas (va primero).
export function entregasPorPedido(filasPorEmpresa) {
  const out = {};
  for (const filas of filasPorEmpresa) {
    const de = {};
    for (const r of filas) {
      const k = clavePedido(r.DOCNROINT);
      if (!k || !/^PEDVTA(STP|FP|NE) - /.test(k) || /anulad/i.test(r.ESTADO ?? '')) continue;
      if (de[k]) continue;
      de[k] = direccionDeEntrega(r.USRDIRECCIONENTREGA, r.USROBSERVACIONESENTREGA);
    }
    for (const [k, v] of Object.entries(de)) if (!(k in out) || (!out[k] && v)) out[k] = v;
  }
  return out;
}
// Los pedidos anulados en Finnegans (todos sus renglones anulados): en el CRM pasan a «Anulado».
export function pedidosAnulados(filas) {
  const vivos = new Set();
  const anulados = new Set();
  for (const r of filas) {
    const k = clavePedido(r.DOCNROINT);
    if (!k || !/^PEDVTA(STP|FP|NE) - /.test(k)) continue;
    (/anulad/i.test(r.ESTADO ?? '') ? anulados : vivos).add(k);
  }
  return [...anulados].filter((k) => !vivos.has(k));
}

async function getJson(url, init, intentos = 4) {
  let ultimo;
  for (let i = 0; i < intentos; i++) {
    try {
      consultas.n++;
      const res = await fetch(url, init);
      const txt = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return JSON.parse(txt);   // la API de Finnegans a veces corta la respuesta: se reintenta
    } catch (e) { ultimo = e; await new Promise((r) => setTimeout(r, 4000 * (i + 1))); }
  }
  throw new Error(`${url.split('?')[0].replace(/^https?:\/\/[^/]+/, '')}: ${ultimo.message}`);
}

export async function finToken() {
  const id = process.env.FINNEGANS_CLIENT_ID || process.env.FIN_CLIENT_ID;
  const secret = process.env.FINNEGANS_CLIENT_SECRET || process.env.FIN_SECRET;
  if (!id || !secret) throw new Error('Faltan FINNEGANS_CLIENT_ID y FINNEGANS_CLIENT_SECRET.');
  consultas.n++;
  const res = await fetch(`${FIN}/oauth/token?grant_type=client_credentials&client_id=${encodeURIComponent(id)}&client_secret=${encodeURIComponent(secret)}`);
  if (!res.ok) throw new Error(`Finnegans token: HTTP ${res.status}`);
  return (await res.text()).trim().replace(/^"|"$/g, '');
}

export async function filasDe(tok, emp, desde, hasta) {
  const filas = [];
  for (let d = desde; d <= hasta; d = masDias(d, 31)) {
    const h = masDias(d, 30) < hasta ? masDias(d, 30) : hasta;
    const r = await getJson(`${FIN}/reports/AnalisisdePedidosdeVentaPorProducto?${new URLSearchParams({
      PARAMWEBREPORT_FechaDesde: d, PARAMWEBREPORT_FechaHasta: h, PARAMWEBREPORT_Empresa: emp, ACCESS_TOKEN: tok })}`);
    if (Array.isArray(r)) filas.push(...r);
  }
  return filas;
}

// ---------- Lo que falta facturar y lo que falta cobrar, sin IVA, al centavo ----------
// Rodrigo, 7/11/2026: «saber exactamente cuánto falta que nos paguen», sin IVA («trabajamos con números sin IVA»).
//
// Por facturar: lo que Finnegans lleva como pendiente en cada documento (neto). En Formas Shop y No Estrés el pedido
// pasa directo a la factura: su pendiente es lo que falta facturar. En Corporate pasa al remito y el remito a la factura:
// falta facturar lo que el pedido todavía no remitió más lo que sus remitos todavía no facturaron (análisis de remitos,
// que trae solo los que tienen algo sin facturar; cada remito dice el PDV en la descripción, «pdv 31089»). Así un precio
// que se ajustó al facturar o una nota de crédito por un descuento no quedan como «por facturar».
// Menos los anticipos: la factura de anticipo («ANTICIPO FINANCIERO», con el PDV en la descripción) no sale del pedido;
// la factura final lo descuenta con un renglón en negativo. Lo anticipado que todavía no se descontó ya está facturado.
//
// Lo que falta cobrar sale del informe de saldos, factura por factura; el CRM lo pasa a sin IVA con el neto/total exacto
// de cada factura (análisis de facturas). Cada factura se engancha a su pedido: por el pedido o remito del que sale
// (informe de facturas), por su identificación («FC PEDVTASTP-00031277 1»), por el PDV de la descripción («31089»,
// «PDV:36 NOESTRES», «PDV N° 31512 / OC…») o, si es una nota que anula otra («NC ANULA FC 2583»), por esa.
// Los objetivos de venta y Mercado Libre no van.

const normIe = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
// «FCVTAELECT - 0002583» → «FCVTAELECT - 2583» (también «NC FCVTAELECT-2583 1» → «FCVTAELECT - 2583»).
export const claveDoc = (s) => { const m = String(s ?? '').match(/([A-Za-z_]+)\s*-\s*0*(\d+)/); return m ? `${m[1].toUpperCase()} - ${Number(m[2])}` : null; };
// El PDV con que empieza la descripción: «31089», «PDV:36 NOESTRES», «PDV N° 31512 / OC…», «PDV NOESTRES N° 36», «pdv 31089».
export function pdvDeDescripcion(desc) {
  const s = String(desc ?? '');
  const m = s.match(/^\s*(?:PDV\s*(?:NO\s*ESTRES\s*)?(?:N\s*[°º.]?\s*)?:?\s*)?(\d{1,6})\b/i);
  return m ? { n: Number(m[1]), ne: /NO\s*ESTRES/i.test(s) } : null;
}
const esAnticipo = (r) => /ANTICIPO/i.test(`${r.PRODUCTO ?? ''} ${r.CODIGOPROD ?? ''}`);

export function resumenPedidos(filasPorEmpresa) {
  const out = new Map();
  for (const filas of filasPorEmpresa) {
    const vistos = new Map();
    for (const r of filas) {
      const k = clavePedido(r.DOCNROINT);
      if (!k || !/^PEDVTA/.test(k) || out.has(k)) continue;
      const o = vistos.get(k) ?? { total: Number(r.TOTAL ?? 0), neto: 0, pendiente: 0, anulado: false };
      if (/anulad/i.test(r.ESTADO ?? '')) o.anulado = true;
      else { o.neto += Number(r.IMPORTEMONPRINCIPAL ?? 0); o.pendiente += Number(r.IMPORTEPENDIENTEDESTINO ?? 0); }
      vistos.set(k, o);
    }
    for (const [k, v] of vistos) out.set(k, v);
  }
  return out;
}

// Renglones del análisis de facturas → un comprobante por empresa y número: neto, total con IVA y anticipo (renglones
// «ANTICIPO FINANCIERO»: en positivo en la factura de anticipo, en negativo en la final que lo descuenta).
export function docsDeFacturas(filasPorEmpresa) {
  const out = new Map();
  for (const { emp, filas } of filasPorEmpresa) {
    for (const r of filas) {
      if (/anulad/i.test(r.ESTADO ?? '')) continue;
      const doc = claveDoc(r.DOCNROINT);
      if (!doc) continue;
      const k = `${emp}|${doc}`;
      const o = out.get(k) ?? { emp, doc, neto: 0, anticipo: 0, total: Number(r.TOTAL ?? 0), desc: String(r.DESCRIPCION ?? ''), ie: normIe(r.IDENTIFICACIONEXTERNA) };
      o.neto += Number(r.IMPORTEMONPRINCIPAL ?? 0);
      if (esAnticipo(r)) o.anticipo += Number(r.IMPORTEMONPRINCIPAL ?? 0);
      out.set(k, o);
    }
  }
  return out;
}

// Informe de facturas: de qué pedido o remito sale cada factura (por empresa e identificación: Formas y FP DEMO usan la
// misma numeración).
export function origenesDe(filasPorEmpresa) {
  const out = new Map();
  for (const { emp, filas } of filasPorEmpresa) for (const x of filas) {
    const ie = normIe(x.IDENTIFICACIONEXTERNAFACT);
    if (!ie) continue;
    const dePedido = /^PEDVTA/.test(String(x.TRANSACCIONSUBTIPOCODIGO ?? ''));
    // Una factura puede salir de varios documentos (un pedido y un remito, o varios remitos): se guardan todos.
    const k = `${emp}|${ie}`;
    out.set(k, [...(out.get(k) ?? []), { pedido: dePedido ? clavePedido(x.IDENTIFICACIONEXTERNA) : null, remito: dePedido ? null : claveDoc(x.IDENTIFICACIONEXTERNA),
      pdv: dePedido ? null : pdvDeDescripcion(x.DESCRIPCION)?.n ?? null, cae: x.OBTUVOCAE === 'SI' }]);
  }
  return out;
}

function porNumeroDe(resumen) {
  const porNumero = new Map();
  for (const k of resumen.keys()) { const n = Number(k.split(' - ')[1]); porNumero.set(n, [...(porNumero.get(n) ?? []), k]); }
  return (n, ne) => {
    let c = porNumero.get(n) ?? [];
    if (c.length > 1) c = c.filter((k) => (ne ? /^PEDVTANE/.test(k) : !/^PEDVTANE/.test(k)));
    return c.length === 1 ? c[0] : null;
  };
}

// A qué pedido va cada comprobante. `remitoAPedido`: remitos buscados pedido por pedido (los que no dicen el PDV).
export function asignarFacturas(docs, origenes, resumen, remitoAPedido = new Map()) {
  const deNumero = porNumeroDe(resumen);
  const out = new Map();
  for (const [k, d] of docs) {
    const os = origenes.get(`${d.emp}|${d.ie}`) ?? [];
    const ped = d.ie.match(/^FC (PEDVTA[A-Z]*)-0*(\d+)/);
    const p = pdvDeDescripcion(d.desc);
    const escrito = p && !/^\s*(NC|ND|FC)\s+ANULA/i.test(d.desc) ? deNumero(p.n, p.ne) : null;
    // De qué pedidos sale según Finnegans: el pedido, o el PDV que dice su remito.
    const desdeOrigen = [...new Set(os.map((o) => o.pedido ?? (o.pdv != null ? deNumero(o.pdv, false) : null)).filter(Boolean))];
    // Si sale de varios, el que coincide con el PDV escrito en la factura; si sale de uno, ese; si no, lo escrito; la
    // búsqueda de remitos, al final.
    const elegido = (ped ? `${ped[1]} - ${Number(ped[2])}` : null)
      ?? (escrito && desdeOrigen.includes(escrito) ? escrito : null)
      ?? (desdeOrigen.length === 1 ? desdeOrigen[0] : null)
      ?? escrito ?? desdeOrigen[0]
      ?? os.map((o) => (o.remito ? remitoAPedido.get(o.remito) : null)).find(Boolean) ?? null;
    out.set(k, elegido);
  }
  // Las notas (y las facturas o débitos que anulan una nota) van con el comprobante que corrigen.
  for (const [k, d] of docs) {
    if (out.get(k)) continue;
    const ref = d.ie.match(/^(?:NC|ND|FC)\s+([A-Z_]+)-0*(\d+)/);
    const anula = d.desc.match(/ANULA\s+(FC|NC|ND)\s*0*(\d+)/i);
    let destino = ref ? out.get(`${d.emp}|${ref[1]} - ${Number(ref[2])}`) : null;
    if (!destino && anula) {
      const tipo = anula[1].toUpperCase() === 'FC' ? /^(FC|FACT)/ : /^(NC|FCENC|ND|FCEND)/;
      const cand = [...docs].filter(([kk, x]) => x.emp === d.emp && tipo.test(x.doc) && Number(x.doc.split(' - ')[1]) === Number(anula[2]) && out.get(kk));
      if (cand.length === 1) destino = out.get(cand[0][0]);
    }
    if (destino) out.set(k, destino);
  }
  return out;
}

// Remitos con algo sin facturar (análisis de remitos) → lo pendiente de cada pedido.
export function remitosPendientes(filasPorEmpresa) {
  const out = new Map();
  for (const { emp, filas } of filasPorEmpresa) {
    for (const r of filas) {
      if (/anulad/i.test(r.ESTADO ?? '')) continue;
      const doc = claveDoc(r.DOCNROINT);
      if (!doc) continue;
      const k = `${emp}|${doc}`;
      const o = out.get(k) ?? { emp, doc, pendiente: 0, pdv: pdvDeDescripcion(r.DESCRIPCION)?.n ?? null };
      o.pendiente += Number(r.IMPORTEPENDIENTEDESTINO ?? 0);
      out.set(k, o);
    }
  }
  return out;
}
// Solo cuentan los remitos de Corporate: en Formas Shop el remito es de la entrega y nunca se factura. Si un pedido
// Corporate se facturó directo y su remito quedó sin facturar, lo corrige el otro cálculo (neto menos lo facturado).
export function pendientePorRemitos(remitos, resumen, remitoAPedido = new Map()) {
  const soloFp = new Map([...resumen].filter(([k]) => /^PEDVTAFP/.test(k)));
  const deNumero = porNumeroDe(soloFp);
  const out = new Map(), sinPedido = [];
  for (const [, r] of remitos) {
    if (!(r.pendiente > 0)) continue;
    const p = (r.pdv != null ? deNumero(r.pdv, false) : null) ?? (r.pdv == null ? remitoAPedido.get(r.doc) : null) ?? null;
    if (!p) { sinPedido.push(r); continue; }
    out.set(p, (out.get(p) ?? 0) + r.pendiente);
  }
  return { porPedido: out, sinPedido };
}


// Anticipo facturado que la factura final todavía no descontó, por pedido.
export function anticiposDe(docs, asignadas) {
  const out = new Map();
  for (const [k, d] of docs) { const p = asignadas.get(k); if (p && d.anticipo) out.set(p, (out.get(p) ?? 0) + d.anticipo); }
  for (const [p, v] of out) if (v <= 0.005) out.delete(p);
  return out;
}

// Neto de todo lo facturado a cada pedido: facturas, anticipos y la final que los descuenta, notas de crédito y débito.
export function netoFacturado(docs, asignadas) {
  const out = new Map();
  for (const [k, d] of docs) { const p = asignadas.get(k); if (p) out.set(p, (out.get(p) ?? 0) + d.neto); }
  return out;
}

// Por facturar = el menor de dos cálculos: (1) lo pendiente según Finnegans (pedido y remitos, menos los anticipos sin
// descontar) y (2) el neto del pedido menos todo lo que se le facturó. El (1) no ve una factura que se hizo sin enlazarla
// al pedido o al remito; el (2) toma como pendiente un descuento por nota de crédito o un precio que se ajustó al facturar.
// Cada uno corrige el error del otro.
export function porFacturarDe(resumen, pendRemitos = new Map(), anticipos = new Map(), facturado = null) {
  const out = {};
  for (const [k, o] of resumen) {
    const segunFinnegans = o.pendiente + (pendRemitos.get(k) ?? 0) - (anticipos.get(k) ?? 0);
    const segunFacturas = facturado ? o.neto - (facturado.get(k) ?? 0) : Infinity;
    const v = o.anulado ? 0 : Math.min(segunFinnegans, segunFacturas);
    out[k] = v >= 0.01 ? Math.round(v * 100) / 100 : 0;
  }
  return out;
}

// Total con IVA / neto de un comprobante o un pedido, entre 1 y 2; si no, null. Los dos se redondean a centavos antes:
// el neto es la suma de los renglones en coma flotante y puede pasarse por una nada del total. En una factura sin IVA
// (FP DEMO) daba 0,9999999999999999, se descartaba y el CRM le sacaba un IVA que no tenía (FCVTAELECT - 2726 del
// PDV 31748, 20/11/2026: 3 × 144.120,60 = 432.361,80000000005 contra un total de 432.361,80).
const centavos = (v) => Math.round(Number(v) * 100) / 100;
export function factorTotalNeto(total, neto) {
  const t = centavos(total), n = centavos(neto);
  const r = n ? t / n : 0;
  return r >= 1 && r < 2 ? r : null;
}
// Para el CRM: cada comprobante, de qué pedido es y su total/neto (con eso pasa a sin IVA lo que falta cobrar de él).
// `origenes` (informe de facturas): con él va también la identificación de la factura y si ya tiene CAE, así el CRM
// adjunta al pedido solo las facturas nuevas en vez de consultar todos los pedidos (Finnegans cobra por consulta).
export function facturasParaCrm(docs, asignadas, origenes = new Map()) {
  const out = {};
  for (const [k, d] of docs) {
    const r = factorTotalNeto(d.total, d.neto);
    const factor = r == null ? null : Math.round(r * 1e6) / 1e6;
    const pedido = asignadas.get(k) ?? null;
    const cae = (origenes.get(`${d.emp}|${d.ie}`) ?? []).some((o) => o.cae);
    if (pedido || factor) out[k] = { pedido, factor, ...(cae && pedido ? { ie: d.ie, cae: true } : {}) };
  }
  return out;
}
// Lo cobrado de cada pedido, sin IVA: de cada comprobante del pedido, su neto menos lo que falta cobrar de él (el saldo del
// informe, con IVA, pasado a sin IVA con el total/neto de ese comprobante). Con esto el CRM dice si el cliente ya pagó algo,
// en vez de restar el saldo del total del pedido: si la factura no coincide con el pedido (otro precio, otro IVA), esa
// diferencia no aparece como un pago (aviso de Rodrigo del 20/11/2026: el PDV 31748 figuraba con el 17 % pagado, que era
// un IVA que su factura no tenía). Las notas de crédito restan. Una cobranza sin aplicar no es de ningún comprobante: no cuenta
// hasta que se aplica. Va para todos los pedidos leídos, en 0 si no tienen nada facturado o nada cobrado.
export function cobradoDe(resumen, docs, asignadas, filasSaldo) {
  const saldoDoc = new Map();
  for (const f of filasSaldo) {
    const d = claveDoc(f.doc);
    if (d) saldoDoc.set(`${f.emp || 'EMPRE01'}|${d}`, (saldoDoc.get(`${f.emp || 'EMPRE01'}|${d}`) ?? 0) + Number(f.importe));
  }
  const out = {};
  for (const k of resumen.keys()) out[k] = 0;
  for (const [k, d] of docs) {
    const p = asignadas.get(k);
    if (!p || !(p in out)) continue;
    // Sin total/neto, el IVA general; en FP DEMO, donde va lo que no lleva IVA, nada.
    out[p] += centavos(d.neto) - (saldoDoc.get(k) ?? 0) / (factorTotalNeto(d.total, d.neto) ?? (d.emp === '7' ? 1 : 1.21));
  }
  for (const [k, v] of Object.entries(out)) out[k] = v >= 0.01 ? Math.round(v * 100) / 100 : 0;
  return out;
}
// Total con IVA / neto de cada pedido: si una factura con saldo es anterior a lo que se leyó, se usa el de su pedido.
export function factoresDe(resumen) {
  const out = {};
  for (const [k, o] of resumen) { const r = o.neto > 0 ? factorTotalNeto(o.total, o.neto) : null; if (r != null) out[k] = Math.round(r * 10000) / 10000; }
  return out;
}

export async function porTramos(tok, informe, params, desde, hasta) {
  const filas = [];
  for (let d = desde; d <= hasta; d = masDias(d, 31)) {
    const h = masDias(d, 30) < hasta ? masDias(d, 30) : hasta;
    const r = await getJson(`${FIN}/reports/${informe}?${new URLSearchParams({ PARAMWEBREPORT_FechaDesde: d, PARAMWEBREPORT_FechaHasta: h, ...params, ACCESS_TOKEN: tok })}`);
    if (Array.isArray(r)) filas.push(...r);
  }
  return filas;
}
// Los remitos de un pedido (para los que el remito facturado no dice el PDV).
export async function remitosDe(tok, claves) {
  const out = new Map();
  for (const k of claves) {
    const [tipo, n] = k.split(' - ');
    const r = await getJson(`${FIN}/reports/ApiGetDocumentosDestinoByIdentificacionExternaDeals?${new URLSearchParams({
      PARAMWEBREPORT_IdentificacionExternaOrigen: `${tipo} - ${String(n).padStart(8, '0')}`, ACCESS_TOKEN: tok })}`).catch(() => []);
    for (const x of Array.isArray(r) ? r : []) {
      if (!/^FPREMVTA/.test(String(x.TIPODOCUMENTO ?? ''))) continue;
      const rem = claveDoc(x.DESTINOIDENTIFICACIONEXTERNA ?? x.DESTINONOMBRE);
      if (rem) out.set(rem, k);
    }
  }
  return out;
}

// Saldo pendiente de cada pedido: el informe de composición de saldos (las dos empresas juntas, con la coma y los
// corchetes sin escapar; si no, vuelve vacío). Solo los deudores en cuenta corriente: cada fila es un comprobante con lo
// que falta cobrar, con IVA (el CRM lo pasa a sin IVA). El CRM la cruza con su pedido (/hooks/pedidos/saldos). Del cliente no se manda nada más.
export function filasDeSaldo(reporte) {
  return (Array.isArray(reporte) ? reporte : []).filter((x) => x.CUENTA === 'Deudores en Cta. Cte.').map((x) => ({
    emp: /FP\s*DEMO/i.test(String(x.EMPRESA ?? '')) ? '7' : 'EMPRE01',
    ie: x.IDENTIFICACIONEXTERNA ?? null, doc: x.DOCUMENTO ?? null, desc: x.DESCRIPCION ?? null, importe: Number(x.IMPORTEMONPPAL ?? 0), vto: x.FECHAVTO ?? null,
  })).filter((f) => Number.isFinite(f.importe) && f.importe !== 0);
}
export async function saldos(tok, hoy) {
  const r = await getJson(`${FIN}/reports/COMPOSICIONSALDOSCLIENTES?${new URLSearchParams({ PARAMWEBREPORT_fecha: hoy, ACCESS_TOKEN: tok })}&PARAMWEBREPORT_Empresa=[${EMPRESAS.join(',')}]`);
  if (!Array.isArray(r)) throw new Error('El informe de saldos no volvió como lista.');
  return filasDeSaldo(r);
}

async function main() {
  const hoy = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
  const desde = process.env.DESDE || masDias(hoy, -120);
  const tok = await finToken();
  const filas = [];
  for (const emp of EMPRESAS) filas.push(await filasDe(tok, emp, desde, hoy));
  const totales = totalesPorPedido(filas);
  console.log(`Desde ${desde}: ${filas.reduce((n, f) => n + f.length, 0)} renglones, ${Object.keys(totales).length} pedidos con total.`);
  if (process.env.DRY_RUN) return;
  const base = (process.env.CRM_URL ?? '').replace(/\/$/, '');
  if (!base || !process.env.CRM_TOKEN) throw new Error('Faltan CRM_URL y CRM_TOKEN.');
  const res = await fetchCrm(`${base}/hooks/pedidos/totales`, { method: 'POST', redirect: 'manual',
    headers: { authorization: `Bearer ${process.env.CRM_TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ totales, rango: { desde, hasta: hoy }, vendedores: vendedoresPorPedido(filas), fechas: fechasPorPedido(filas),
      // Formas Publicitarias y FP DEMO (EMPRESAS[1], donde va lo que no lleva IVA): el mismo negocio y la misma numeración,
      // así que sus pedidos entran como los de Formas.
      pedidos: { ...pedidosNuevos(filas[1] ?? [], masDias(hoy, -15)), ...pedidosNuevos(filas[0], masDias(hoy, -15)) },
      anulados: [...pedidosAnulados(filas[0]), ...pedidosAnulados(filas[1] ?? [])],
      // La dirección de entrega de cada pedido (dirección u observaciones de entrega): la sugerida de «Entrega» y del Cronograma.
      entregas: entregasPorPedido(filas),
      // La razón social y el CUIT de cada pedido: si cambiaron en Finnegans, el Hub los actualiza y avisa.
      razones: razonesPorPedido([filas[0], filas[1]]),
      // Los objetivos de venta de cada unidad (para «Plata» en Prioridades).
      objetivos: objetivosPorMes(filas),
      // La venta de cada unidad por día desde `desde` (la corrida diaria trae desde 2023): para comparar con el año anterior.
      ventas: { desde, hasta: hoy, dias: ventasPorDia(filas), vendedoras: ventasPorVendedora(filas) } }) });
  if (!res.ok) throw new Error(`CRM /hooks/pedidos/totales: HTTP ${res.status}`);
  const r = await res.json();
  console.log(`CRM: ${r.pedidos} pedidos con pedido de Finnegans, ${r.cruzados} cruzan, ${r.actualizados} actualizados, ${r.propietarios ?? 0} con propietario nuevo (vendedor de Finnegans), ${r.fechas ?? 0} con fecha del pedido nueva.`);
  if (r.control_anulados) console.log(`Control de anulados: ${r.control_anulados.faltan} pedidos del Hub que no están en el informe, ${r.control_anulados.consultados} consultados, ${r.control_anulados.anulados} pasados a anulado.`);
  if (r.objetivos) console.log(`Objetivos de venta: ${r.objetivos.meses} meses por unidad, ${r.objetivos.vendedoras ?? 0} vendedoras.`);
  if (r.ventas) console.log(`Venta por día: ${r.ventas.dias} días por unidad guardados; ${r.ventas.vendedoras ?? 0} meses por vendedora.`);
  if (r.razones) console.log(`Razón social: ${r.razones.recibidos} pedidos, ${r.razones.nuevos} vistos por primera vez, ${r.razones.cambiados} cambiados en Finnegans.`);
  if (r.entregas) console.log(`Direcciones de entrega: ${r.entregas.con_direccion} de ${r.entregas.pedidos} pedidos del Hub con dirección en Finnegans, ${r.entregas.cambiadas} nuevas o cambiadas.`);
  if (r.nuevos) console.log(`Pedidos nuevos de Finnegans: ${r.nuevos.recibidos} recientes, ${r.nuevos.creados} dados de alta, ${r.nuevos.completados} completados, ${r.nuevos.con_negocio} asociados a su negocio, ${r.nuevos.anulados ?? 0} pasados a anulado; ${r.nuevos.duplicados} números de PDV repetidos.`);
  // Si un informe falla no se manda nada (si no, todos los pedidos facturados quedarían en 0).
  const filasSaldo = await saldos(tok, hoy);
  const resumen = resumenPedidos(filas);
  const lineas = [];
  for (const emp of EMPRESAS) lineas.push({ emp, filas: await porTramos(tok, 'analisisFacturaVenta', { PARAMWEBREPORT_Empresa: emp }, desde, hoy) });
  const docs = docsDeFacturas(lineas);
  const origenes = [];
  for (const emp of EMPRESAS) origenes.push({ emp, filas: await porTramos(tok, 'ApiFacturasDeVenta', { PARAMWEBREPORT_EmpresaCodigo: emp }, desde, hoy) });
  const orig = origenesDe(origenes);
  const despachos = [];
  for (const emp of EMPRESAS) despachos.push({ emp, filas: await porTramos(tok, 'analisisDespachoVenta', { PARAMWEBREPORT_Empresa: emp }, desde, hoy) });
  const remitos = remitosPendientes(despachos);
  let asignadas = asignarFacturas(docs, orig, resumen);
  let pend = pendientePorRemitos(remitos, resumen);
  // Remitos con algo sin facturar que no dicen el PDV: se buscan los remitos de los pedidos Corporate recientes que ya
  // remitieron todo y no tienen factura (los 150 de número más alto; son pocos y siempre recientes).
  const conFactura = new Set(asignadas.values());
  const faltan = pend.sinPedido.some((r) => r.pdv == null);
  const candidatos = faltan ? [...resumen].filter(([k, o]) => /^PEDVTAFP/.test(k) && !o.anulado && o.pendiente < 0.01 && !conFactura.has(k) && !pend.porPedido.has(k))
    .map(([k]) => k).sort((a, b) => Number(b.split(' - ')[1]) - Number(a.split(' - ')[1])).slice(0, 150) : [];
  const remitoAPedido = await remitosDe(tok, candidatos);
  asignadas = asignarFacturas(docs, orig, resumen, remitoAPedido);
  pend = pendientePorRemitos(remitos, resumen, remitoAPedido);
  const porFacturar = porFacturarDe(resumen, pend.porPedido, anticiposDe(docs, asignadas), netoFacturado(docs, asignadas));
  const rs = await fetchCrm(`${base}/hooks/pedidos/saldos`, { method: 'POST', redirect: 'manual',
    headers: { authorization: `Bearer ${process.env.CRM_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ filas: filasSaldo, porFacturar, cobrado: cobradoDe(resumen, docs, asignadas, filasSaldo), factores: factoresDe(resumen),
      facturas: facturasParaCrm(docs, asignadas, orig), completo: true }) });
  if (!rs.ok) throw new Error(`CRM /hooks/pedidos/saldos: HTTP ${rs.status}`);
  const s = await rs.json();
  const sinFacturar = Object.values(porFacturar).filter((v) => v > 0);
  const sinPedido = [...docs.keys()].filter((k) => !asignadas.get(k)).length;
  console.log(`Facturas: ${docs.size} comprobantes desde ${desde}, ${docs.size - sinPedido} con su pedido (${sinPedido} sin: Mercado Libre, de pedidos anteriores, otros). Remitos sin facturar: ${remitos.size}, ${pend.sinPedido.length} sin pedido.`);
  console.log(`Saldos: ${s.filas} comprobantes con saldo, ${s.cruzadas} cruzan con un pedido; ${sinFacturar.length} pedidos con algo por facturar ($ ${Math.round(sinFacturar.reduce((a, b) => a + b, 0)).toLocaleString('es-AR')} sin IVA); ${s.actualizados} actualizados.`);
  console.log(`Consultas a Finnegans en esta corrida: ${consultas.n}.`);
}

// Solo al correrlo con node: el Worker importa las funciones de arriba para sincronizar un pedido (src/worker/sincroPedido.ts).
if (typeof process !== 'undefined' && process.argv?.[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((e) => { console.error(e.message); process.exit(1); });
