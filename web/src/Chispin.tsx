import './chispin.css';
import { ChispinDia } from './ChispinDia';
import { EscenaVictoria } from './EscenaVictoria';
import { victoriaPorMonto, type Victoria } from './victorias';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { AvisoError, http, useMeta, useToast, Icon, fmtDate, fmtRelative, fmtMoney, userOf, CINTA, type CrmRecord, type Stage } from './lib';
import { UserAvatar, etapaPedidoSlug } from './components';
import { useFloating } from './Select';
import { agruparProductos, svgIcono, type Subcategoria } from './iconosProducto';

// Chispín acompaña desde la esquina del Hub. En el panel se puede consultar la agenda o abrir el buzón.
// Las notificaciones y los enlaces de ideas siempre entran al buzón (docs/IDEAS.md).

export interface Idea {
  id: number; texto: string; user_id: number; estado: 'pendiente' | 'en_curso' | 'hecha' | 'descartada'; respuesta: string | null;
  estado_at: string | null; estado_por: number | null; created_at: string; updated_at: string | null;
  votos: number; votantes: number[]; votada: boolean; puede_editar: boolean;
}
type Pestana = 'ranking' | 'hechas' | 'mias';

// ---------- Lo que se recuerda en este navegador (si no se puede, se arranca de cero) ----------
const leer = (k: string) => { try { return localStorage.getItem(`chispin.${k}`); } catch { return null; } };
const guardar = (k: string, v: string) => { try { localStorage.setItem(`chispin.${k}`, v); } catch { /* sin almacenamiento */ } };

// ---------- Abrir el buzón desde otro lado (la campanita) ----------
let abrirDesdeAfuera: ((id?: number) => void) | null = null;
export function abrirChispin(id?: number) { abrirDesdeAfuera?.(id); }
// Los botones de voto avisan al personaje después de que el Hub confirma el voto.
let fachaDesdeAfuera: (() => void) | null = null;
const conFacha = () => fachaDesdeAfuera?.();

const FRASES = [
  '¿Algo del Hub te hace renegar? Contámelo y lo arreglamos.',
  'Las ideas más votadas se hacen primero. ¿Ya votaste?',
  'Me alimento de ideas. Tengo un hambre… 🍽️',
  'Si hacés algo a mano todos los días, capaz se puede automatizar. Contame.',
  'Psst… hay ideas de tus compañeros esperando tu voto.',
  'Ninguna idea es chica. Las chicas se hacen más rápido 😉',
];
const EJEMPLOS = [
  '¿Qué te gustaría mejorar en el Hub?',
  'Ej.: que me avise cuando un cliente no contesta hace 3 días',
  'Ej.: ver el remito sin tener que descargarlo',
  'Ej.: un botón para copiar los datos del cliente y pegarlos en un mail',
];

// Ideas parecidas a lo que se está escribiendo: palabras de 4 letras o más en común (sin las de relleno).
const RELLENO = new Set(['para', 'que', 'como', 'cuando', 'donde', 'esto', 'esta', 'este', 'estos', 'estas', 'poder', 'pueda', 'puedan', 'tener', 'tenga',
  'hacer', 'haga', 'sería', 'seria', 'bueno', 'bueno', 'estaría', 'estaria', 'mejor', 'todos', 'todas', 'cada', 'desde', 'hasta', 'sobre', 'entre', 'hubo', 'algo', 'mismo', 'misma']);
const palabras = (s: string) => new Set(s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/[^a-z0-9ñ]+/)
  .filter((w) => w.length >= 4 && !RELLENO.has(w)).map((w) => w.replace(/(es|s)$/, '')));
function parecidas(texto: string, ideas: Idea[]) {
  const a = palabras(texto);
  if (a.size < 2) return [];
  return ideas.filter((i) => i.estado === 'pendiente' || i.estado === 'en_curso')
    .map((i) => { const b = palabras(i.texto); const comunes = [...a].filter((w) => b.has(w)).length; return { i, comunes, peso: comunes / Math.min(a.size, b.size || 1) }; })
    .filter((x) => x.comunes >= 2 && x.peso >= 0.34).sort((x, y) => y.peso - x.peso).slice(0, 3).map((x) => x.i);
}

// ---------- Papelitos de colores ----------
const reducido = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
// La idea confirmada vuela desde el botón hasta la boca, también al mandar con el teclado.
function enviarAvion(cara: HTMLElement | null) {
  if (reducido() || !cara || !CSS.supports('offset-path', 'path("M0 0 L1 1")')) return;
  const salida = cara.closest('.chispin-panel')?.querySelector('.chispin-escribir-pie button')?.getBoundingClientRect();
  const meta = cara.querySelector('.chispin-boca')?.getBoundingClientRect();
  if (!salida?.width || !meta) return;
  const x = salida.left + salida.width / 2, y = salida.top + salida.height / 2;
  const finX = meta.left + meta.width / 2, finY = meta.top + meta.height / 2;
  const avion = document.createElement('span');
  avion.className = 'chispin-avion';
  avion.style.offsetPath = `path("M${x} ${y} Q${x - 28} ${finY - 35} ${finX} ${finY}")`;
  document.body.appendChild(avion);
  setTimeout(() => avion.remove(), 600);
}

export function festejar(desde?: HTMLElement | null, cantidad = 34) {
  if (reducido()) return;
  const r = desde?.getBoundingClientRect();
  const x = r ? r.left + r.width / 2 : innerWidth - 60, y = r ? r.top + r.height / 2 : innerHeight - 60;
  const capa = document.createElement('div');
  capa.className = 'chispin-papelitos';
  capa.style.left = `${x}px`; capa.style.top = `${y}px`;
  for (let k = 0; k < cantidad; k++) {
    const p = document.createElement('i');
    const ang = (-160 + Math.random() * 140) * (Math.PI / 180), dist = 70 + Math.random() * 150;
    p.style.setProperty('--dx', `${Math.cos(ang) * dist}px`);
    p.style.setProperty('--dy', `${Math.sin(ang) * dist}px`);
    p.style.setProperty('--r', `${Math.random() * 720 - 360}deg`);
    p.style.setProperty('--d', `${Math.random() * 120}ms`);
    p.dataset.c = String(k % 5);
    capa.appendChild(p);
  }
  document.body.appendChild(capa);
  setTimeout(() => capa.remove(), 1600);
}

// ---------- Negocio ganado (pedido de Rodrigo del 19/11/2026) ----------
// El mismo festejo por importe en tablero, ficha, vista previa y celular. Se felicita a la persona dueña del negocio.
export interface NegocioGanado { nombre: string; monto?: unknown; moneda?: string; duenio?: unknown }
let ganadoDesdeAfuera: ((n: NegocioGanado, tipo: 'ganado' | 'anticipo') => void) | null = null;
// Solo «Cierre ganado» (no otras etapas que cuentan como ganadas, como «Lead calificado» o «Pedido completo»).
export const esGanada = (s?: Stage | null) => !!s?.is_closed && !!s?.is_won && /ganad/i.test(s.label);
// Para llamar después de guardar el cambio de etapa: festeja solo si entra a ganada desde una que no lo era.
export function siGano(antes: Stage | null | undefined, despues: Stage | null | undefined, negocio: CrmRecord, extra: Record<string, unknown>) {
  if (!esGanada(despues) || esGanada(antes)) return;
  // El importe o la moneda pueden haberse completado en el mismo paso del cierre.
  const props = { ...negocio.props, ...extra };
  festejarGanado({ nombre: negocio.name, monto: props.amount, moneda: props.deal_currency_code, duenio: props.owner_id });
}
export function festejarGanado(n: NegocioGanado) {
  if (ganadoDesdeAfuera) ganadoDesdeAfuera(n, 'ganado');
  else lluvia(false, victoriaPorMonto(n.monto, n.moneda).lluvia);
}

// ---------- Cierre ganado al estilo «Steamboat Willie» (pedido de Rodrigo del 20/11/2026, por ahora solo para Mili) ----------
// Mickey de 1928 (dominio público en EE. UU. desde 2024): los cuadros reales del corto, recortados (web/public/festejos), sube
// desde abajo al timón silbando, tira de la cuerda, bailan los silbatos del barco, flota un cartel de cine mudo con el negocio
// y cierra con el iris de las películas viejas. Con el silbido original. Se saltea como los otros festejos.
const STEAMBOAT_PARA = ['emilia.formosa@formaspublicitarias.com'];
export const conSteamboat = (email?: string | null) => STEAMBOAT_PARA.includes((email ?? '').toLowerCase());
const SB = { mickey: '/festejos/steamboat-mickey.webp', silbatos: '/festejos/steamboat-silbatos.webp', sonido: '/festejos/steamboat-silbido.m4a' };
const SB_MICKEY_MS = 7719, SB_SILBATOS_MS = 4150;   // lo que duran las dos animaciones (12 cuadros por segundo, como la película)
let sbAudio: HTMLAudioElement | null = null;
let sbNotas: ReturnType<typeof setInterval> | undefined;
// Se bajan una sola vez (solo a quien le toca): así el festejo arranca enseguida.
let sbPrecargado = false;
function precargarSteamboat() {
  if (sbPrecargado) return; sbPrecargado = true;
  for (const u of [SB.mickey, SB.silbatos]) { const i = new Image(); i.src = u; }
  try { sbAudio = new Audio(SB.sonido); sbAudio.preload = 'auto'; sbAudio.volume = 0.6; } catch { /* sin audio */ }
}
export function cortarSteamboat() {
  clearInterval(sbNotas);
  try { sbAudio?.pause(); } catch { /* nada */ }
  document.querySelectorAll('.chispin-steamboat, .sb-nota').forEach((e) => e.remove());
}
// Devuelve cuánto dura, para que Chispín sepa cuándo terminó.
function steamboat(n: NegocioGanado, quien: string, timers: ReturnType<typeof setTimeout>[]) {
  cortarSteamboat();
  const capa = document.createElement('div');
  capa.className = 'chispin-steamboat';
  // Cada vez la URL con un número nuevo: así el WebP animado arranca desde el primer cuadro.
  const vez = Date.now();
  const mickey = document.createElement('img'); mickey.className = 'sb-mickey'; mickey.alt = ''; mickey.src = `${SB.mickey}?v=${vez}`;
  const silbatos = document.createElement('img'); silbatos.className = 'sb-silbatos'; silbatos.alt = '';
  const cartel = document.createElement('div'); cartel.className = 'sb-cartel'; cartel.setAttribute('role', 'status');
  const h = document.createElement('b'); h.textContent = '¡VENTA CERRADA!';
  const linea = document.createElement('span'); linea.className = 'sb-linea';
  const que = document.createElement('span'); que.textContent = `${n.nombre.length > 52 ? `${n.nombre.slice(0, 50)}…` : n.nombre}${n.monto ? ` · ${fmtMoney(n.monto, n.moneda)}` : ''}`;
  const bien = document.createElement('i'); bien.textContent = quien ? `¡Bien ahí, ${quien}!` : '¡Bien ahí!';
  for (const e of [h, linea, que, bien]) cartel.appendChild(e);
  const iris = document.createElement('div'); iris.className = 'sb-iris';
  for (const e of [silbatos, mickey, cartel, iris]) capa.appendChild(e);
  document.body.appendChild(capa);
  const despues = (ms: number, fn: () => void) => timers.push(setTimeout(fn, ms));
  const arrancar = () => {
    capa.classList.add('on');
    if (sbAudio) { try { sbAudio.currentTime = 0; void sbAudio.play().catch(() => {}); } catch { /* sin audio */ } }
    // notitas mientras silba, hasta que agarra la cuerda
    sbNotas = setInterval(() => {
      const r = mickey.getBoundingClientRect(), nota = document.createElement('span');
      nota.className = 'sb-nota'; nota.textContent = Math.random() < 0.5 ? '♪' : '♫';
      nota.style.left = `${r.left + r.width * (0.36 + Math.random() * 0.06)}px`; nota.style.top = `${r.top + r.height * 0.3}px`;
      nota.style.setProperty('--dx', `${-30 + Math.random() * 60}px`);
      document.body.appendChild(nota); setTimeout(() => nota.remove(), 1800);
    }, 520);
    despues(SB_MICKEY_MS - 1300, () => clearInterval(sbNotas));
    despues(SB_MICKEY_MS, () => { silbatos.src = `${SB.silbatos}?v=${vez}`; silbatos.classList.add('on'); });
    despues(SB_MICKEY_MS + 900, () => cartel.classList.add('on'));
    const fin = SB_MICKEY_MS + SB_SILBATOS_MS + 900;
    despues(fin, () => {   // el iris se cierra sobre la cara de Mickey
      const r = mickey.getBoundingClientRect();
      iris.style.setProperty('--x', `${r.left + r.width * 0.58}px`); iris.style.setProperty('--y', `${r.top + r.height * 0.32}px`);
      iris.classList.add('cierra');
    });
    despues(fin + 1350, () => { capa.classList.remove('on'); capa.classList.add('sale'); cartel.classList.remove('on'); silbatos.classList.remove('on'); iris.classList.replace('cierra', 'abre'); });
    despues(fin + 1950, cortarSteamboat);
  };
  // Espera a que Mickey esté listo para mostrarse (ya está precargado; si no, no más de un segundo y medio).
  let listo = false;
  const ya = () => { if (!listo) { listo = true; arrancar(); } };
  mickey.decode().then(ya, ya); despues(1500, ya);
  return SB_MICKEY_MS + SB_SILBATOS_MS + 900 + 1950 + 300;
}

// ---------- Entró el anticipo (pedido de Rodrigo del 19/11/2026) ----------
// Cuando un pedido sale de «$ Pendiente de anticipo» hacia una etapa posterior (boceto, producción, entrega…), Chispín se
// pone los anteojos de sol, saca un fajo y tira billetes como en el meme, mientras llueve plata por toda la pantalla.
// No festeja si vuelve a «Pedido confirmado» ni si se anula.
const ANTICIPO = '937ea84d-0a4f-4dcf-9028-3f9c2aafbf03';
const DESPUES_DEL_ANTICIPO = new Set(['boceto-digital', 'listo-produccion', 'esperando', 'produccion', 'listo-entregar', 'parcial', 'entregado']);
// Para llamar después de guardar una propiedad de un registro (tablero, ficha, vista previa, lista, celular).
export function siFestejaPedido(tipo: string, prop: string, antes: unknown, despues: unknown, rec: { name: string; props: Record<string, any> }) {
  if (tipo !== 'order' || prop !== 'hs_pipeline_stage' || String(antes ?? '') === String(despues ?? '')) return;
  // Listo para entregar o entregado: si es suyo, Chispín lo encuentra enseguida (y si es de otra, en la pantalla de ella).
  if (['listo-entregar', 'entregado'].includes(etapaPedidoSlug(despues) ?? '')) { setTimeout(() => revisarDesdeAfuera?.(), 600); return; }
  if (String(antes ?? '') !== ANTICIPO || !DESPUES_DEL_ANTICIPO.has(etapaPedidoSlug(despues) ?? '')) return;
  if (!ganadoDesdeAfuera) return lluvia(true);
  ganadoDesdeAfuera({ nombre: rec.name, monto: rec.props.hs_total_price, moneda: rec.props.hs_currency_code, duenio: rec.props.owner_id }, 'anticipo');
}

function lluvia(plata = false, intensidad = 1) {
  if (!intensidad || reducido()) return;
  const capa = document.createElement('div');
  capa.className = `chispin-lluvia${plata ? ' plata' : ''}`;
  const cuantos = plata ? Math.max(24, Math.min(60, Math.round(innerWidth / 26)))
    : Math.round(Math.max(50, Math.min(130, innerWidth / 9)) * intensidad);
  for (let k = 0; k < cuantos; k++) {
    const p = document.createElement('i');
    p.style.left = `${Math.random() * 100}%`;
    p.style.setProperty('--x', `${Math.random() * 160 - 80}px`);
    p.style.setProperty('--r', `${(Math.random() * 1080 - 540) * (plata ? 0.4 : 1)}deg`);
    p.style.setProperty('--d', `${Math.random() * (plata ? 2600 : 900)}ms`);
    p.style.setProperty('--t', `${(plata ? 3 : 2) + Math.random() * 1.6}s`);
    if (plata) p.textContent = '$'; else p.dataset.c = String(k % 5);
    capa.appendChild(p);
  }
  document.body.appendChild(capa);
  setTimeout(() => capa.remove(), plata ? 7600 : 4800);
}

// Un puñado de billetes que salen de la mano de Chispín (o de la esquina, si no está), suben en arco y caen.
function tirarPlata(desde?: HTMLElement | null) {
  if (reducido()) return;
  const r = desde?.getBoundingClientRect();
  const x = r ? r.left + r.width * 0.85 : innerWidth - 40, y = r ? r.top + r.height * 0.55 : innerHeight - 70;
  const capa = document.createElement('div');
  capa.className = 'chispin-plata';
  capa.style.left = `${x}px`; capa.style.top = `${y}px`;
  for (let k = 0; k < 5; k++) {
    const b = document.createElement('i');
    b.textContent = '$';
    b.style.setProperty('--dx', `${-(60 + Math.random() * Math.min(420, innerWidth * 0.45))}px`);
    b.style.setProperty('--alto', `${-(110 + Math.random() * 200)}px`);
    b.style.setProperty('--cae', `${innerHeight - y + 40}px`);
    b.style.setProperty('--r', `${Math.random() * 500 - 250}deg`);
    b.style.setProperty('--d', `${k * 40}ms`);
    capa.appendChild(b);
  }
  document.body.appendChild(capa);
  setTimeout(() => capa.remove(), 2600);
}
// ---------- Pedido listo para entregar: la caja / entregado: el camión (pedido de Rodrigo del 19/11/2026) ----------
// Los mueve casi siempre ClickUp, así que Chispín los busca (GET /pedidos/festejos, src/worker/festejos.ts) y los festeja en
// la pantalla de la dueña del pedido. Los productos que se embalan (o que van en el camión) son los del pedido, uno por
// subcategoría con su iconito (iconosProducto.ts): si lleva botellas y mochilas, se embalan una botella y una mochila.
export interface FestejoPedido {
  id: number; name: string; etapa: 'listo' | 'entregado'; at: string; monto: number | null; moneda: string | null;
  articulos: Array<{ nombre: string; cantidad: number | null }>; hizo: Array<{ nombre: string; user_id: number | null }>;
  duenio_id: number | null;
}
let revisarDesdeAfuera: (() => void) | null = null;
// Después de mover un pedido desde una pantalla que no pasa por siFestejaPedido (Producción): que Chispín se fije enseguida
// (y otra vez al rato, por si ClickUp tarda en devolver la etapa).
export function revisarFestejos() { setTimeout(() => revisarDesdeAfuera?.(), 1200); setTimeout(() => revisarDesdeAfuera?.(), 6000); }
type Grupo = { sub: Subcategoria; cantidad: number };
const MAX_EN_CAJA = 6;
const POR_TANDA = 3, EN_TANDA = 150, ENTRE_TANDAS = 470;
// El iconito va más grande en la caja y en el camión (ahí se luce el dibujo) y chiquito en las fichas de la lista.
// Los de la caja, bien grandes (pedido de Rodrigo del 19/11/2026: «el triple»): 124 px por la escala de la caja (×1,35) ≈ 167 px.
const TAM_ICONO: Record<string, number> = { 'emb-item': 124, 'cam-item': 22 };
const fichaProducto = (g: Grupo, clase: string) => {
  const i = document.createElement('i');
  i.className = clase;
  i.title = g.sub.tipo;
  i.innerHTML = svgIcono(g.sub.svg, TAM_ICONO[clase] ?? 17);
  return i;
};
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
// El moño de Formas (el isotipo, CINTA) como SVG suelto, para el sticker de la caja y el costado del camión.
const monio = (color: string, ancho: number) =>
  `<svg viewBox="78 221 544 258" width="${ancho}" height="${Math.round(ancho * 258 / 544 * 10) / 10}" aria-hidden="true"><path d="${CINTA}" fill="${color}"/></svg>`;

// El diseño de la caja real de Formas (foto de Rodrigo, 19/11/2026): cartón kraft, una de las orejas del moño en verde,
// enorme, que se sale por el borde izquierdo; «formas» en azul con el moño verde sobre la «a» y «Your brand loved» abajo a
// la derecha (el logo original, el mismo del login); en las solapas, íconos de productos de línea dentro de círculos verdes, y cinta de embalar transparente.
const VERDE_CAJA = '#7ab547';
const ICONOS_TAPA = [
  'M10 2.5h4V5l1.5 2v13a1.5 1.5 0 0 1-1.5 1.5h-4A1.5 1.5 0 0 1 8.5 20V7L10 5zM8.5 11h7',
  'M3.5 15.5a8.5 8.5 0 0 1 17 0zM20.5 15.5c1.5 0 2.5.5 2.5 1.2S21 18 19 18H5M12 7V6',
  'M8 3.5 3 6.5l2 4 2.5-1v11h9v-11l2.5 1 2-4-5-3c-.5 1.5-2 2.5-4 2.5S8.5 5 8 3.5z',
  'M9 5V4a3 3 0 0 1 6 0v1M6 9a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v11.5H6zM9 13.5h6v4H9z',
  'M5 7.5h11V17a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3zM16 10h1.5a2.5 2.5 0 0 1 0 5H16M8.5 3.5c0 1 1 1 1 2M12 3.5c0 1 1 1 1 2',
  'M18.5 3.5a2.1 2.1 0 0 1 3 3L9 19l-5 1.5L5.5 15.5zM16 6l3 3',
  'M4 15v-3a8 8 0 0 1 16 0v3M4 14h3v6H5a1 1 0 0 1-1-1zM20 14h-3v6h2a1 1 0 0 0 1-1z',
  'M2.5 12a9.5 9.5 0 0 1 19 0zM12 2.5V2M12 12v6.5a2 2 0 0 1-4 0',
];
// Una fila de íconos en círculos (la tapa estampada), empezando por el ícono `desde`.
const estampadoTapa = (desde: number, n: number) => `<span class="emb-tapa-iconos">${Array.from({ length: n }, (_, k) =>
  `<svg viewBox="-4 -4 32 32" width="15" height="15" aria-hidden="true"><circle cx="12" cy="12" r="14.5"/><path d="${ICONOS_TAPA[(desde + k) % ICONOS_TAPA.length]}"/></svg>`).join('')}</span>`;
// La oreja del moño como en la caja: el moño del logo (CINTA) en grande, cortado un poco antes de la mitad (desde x 320 de
// 78–622): queda la oreja derecha con un pedacito del nudo, y el corte va pegado al borde izquierdo de la caja.
const frenteCaja = () => `<span class="emb-frente"><svg class="emb-oreja" viewBox="320 221 302 258" aria-hidden="true"><path d="${CINTA}" fill="${VERDE_CAJA}"/></svg>`
  + '<img class="emb-logo" src="/login/formas-logo.png" alt="" draggable="false"></span>';   // el logo original, sin cambios

// La caja: aparece abierta, caen los productos uno por uno, se cierran las solapas, la cinta, el sello «LISTO ✓» y vuela a Chispín.
// Con más onda («ponele un poco más de onda al camioncito, cajita e iconitos», Rodrigo, 19/11/2026): cartón kraft con el sticker
// del moño y las flechitas de «este lado arriba», los productos rebotan al caer (y la caja acusa el golpe), pega un saltito
// de contenta cuando la sellan, le saltan brillitos y se va volando en curva. Los tiempos son los de siempre: lo que cambia
// es el dibujo (styles.css, .emb-*); si se toca una duración allá, acá van los mismos milisegundos.
async function embalar(grupos: Grupo[], hacia: HTMLElement | null, alLlegar: () => void) {
  if (reducido()) { alLlegar(); return; }
  const capa = document.createElement('div');
  capa.className = 'chispin-embalar';
  capa.innerHTML = '<span class="emb-halo"></span><div class="emb-escena"><span class="emb-sombra"></span><div class="emb-caja">'
    + `<span class="emb-solapa atras">${estampadoTapa(0, 5)}</span><span class="emb-fondo"></span>${frenteCaja()}`
    + `<span class="emb-solapa izq">${estampadoTapa(2, 3)}<em>Your brand <strong>loved</strong></em></span><span class="emb-solapa der">${estampadoTapa(5, 3)}<em>Your brand <strong>loved</strong></em></span>`
    + '<span class="emb-cinta"></span><span class="emb-sello">LISTO ✓</span>'
    + '<span class="emb-brillos"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span></div></div><div class="emb-lista"></div>';
  const caja = capa.querySelector('.emb-caja') as HTMLElement;
  const lista = capa.querySelector('.emb-lista') as HTMLElement;
  const enCaja = grupos.slice(0, MAX_EN_CAJA);
  enCaja.forEach((g, k) => {
    const it = fichaProducto(g, 'emb-item');
    // De a 3 como mucho, lado a lado y siempre dentro del ancho de la caja (pedido de Rodrigo del 19/11/2026: que no se
    // salgan); desde el cuarto, otra tanda que cae arriba de la anterior y se amontona.
    const tanda = Math.floor(k / POR_TANDA), lugar = k % POR_TANDA, enTanda = Math.min(POR_TANDA, enCaja.length - tanda * POR_TANDA);
    it.style.setProperty('--x', `${(lugar - (enTanda - 1) / 2) * 42 + (Math.random() * 6 - 3)}px`);
    it.style.setProperty('--r', `${Math.random() * 24 - 12}deg`);
    it.style.setProperty('--y', `${-4 - tanda * 30 - (lugar % 2) * 6}px`);
    caja.insertBefore(it, caja.querySelector('.emb-frente'));
    const chip = document.createElement('span');
    chip.className = 'emb-chip';
    chip.style.setProperty('--d', `${500 + k * 90}ms`);
    chip.appendChild(fichaProducto(g, 'emb-chip-ic'));
    chip.appendChild(document.createTextNode(`${g.cantidad ? `${g.cantidad} ` : ''}${(g.cantidad === 1 ? g.sub.tipo.split(' / ')[0] : g.sub.plural).toLowerCase()}`));
    lista.appendChild(chip);
  });
  document.body.appendChild(capa);
  await esperar(350);
  const items = [...caja.querySelectorAll<HTMLElement>('.emb-item')];
  for (let k = 0; k < items.length; k++) {
    items[k].classList.add('cae');
    // Cuando toca fondo (a los ~430 ms de los 620 de la caída) la caja acusa el golpe: se reinicia la animación en cada producto.
    setTimeout(() => { caja.classList.remove('pum'); void caja.offsetWidth; caja.classList.add('pum'); }, 430);
    // Los de una misma tanda caen casi juntos; entre tandas, la pausa de antes.
    await esperar((k + 1) % POR_TANDA === 0 || k === items.length - 1 ? ENTRE_TANDAS : EN_TANDA);
  }
  await esperar(450);
  caja.classList.add('cerrada');
  await esperar(450);
  caja.classList.add('cinta');
  await esperar(380);
  caja.classList.add('sellada');
  capa.classList.add('golpe');
  await esperar(1500);
  if (!capa.isConnected) return;
  // El desplazamiento se aplica dentro de la escena escalada. El destino se mide en la pantalla.
  const mano = hacia?.querySelector('.chispin-mano.izq');
  const r = (mano ?? hacia)?.getBoundingClientRect(), c = caja.getBoundingClientRect();
  const globo = hacia?.closest('.chispin-zona')?.querySelector('.chispin-globo')?.getBoundingClientRect();
  const dx = (r ? r.left + r.width / 2 : innerWidth - 50) - (c.left + c.width / 2), dy = (r ? r.top + r.height / 2 : innerHeight - 50) - (c.top + c.height / 2);
  const escala = c.width / caja.offsetWidth || 1;
  // La caja rodea el borde izquierdo del aviso antes de aterrizar en la mano.
  const borde = Math.min(c.left + c.width / 2 + dx * .52, (globo?.left ?? innerWidth) - c.width * .23);
  const pasoX = Math.max(36, borde) - (c.left + c.width / 2);
  const pasoY = (globo?.bottom ?? innerHeight - 120) - (c.top + c.height / 2);
  caja.style.setProperty('--paso-x', `${pasoX / escala}px`);
  caja.style.setProperty('--paso-y', `${pasoY / escala}px`);
  caja.style.setProperty('--vx', `${dx / escala}px`);
  caja.style.setProperty('--vy', `${dy / escala}px`);
  capa.classList.add('vuela');
  await esperar(900);
  if (capa.isConnected) alLlegar();
  capa.remove();
}

// El camión: cruza la pantalla de izquierda a derecha con los productos en la caja de carga, frena en el medio a tocar bocina
// y sigue. El camioncito con más onda (Rodrigo, 19/11/2026): redondeado, con el moño y «formas» en el costado, la vidriera de
// la carga donde saltan los productos, el chofer, el farol que hace guiños al tocar bocina, la suspensión que cabecea al
// frenar y al arrancar, humito, polvo y rayitas de viento. Va en dos SVG: la carrocería (que se hamaca) y las ruedas (que no).
// Todo el dibujo es nuestro y fijo: lo único que viene de afuera son los productos, y entran por fichaProducto (title).
const RUEDA = (cx: number) => `<g class="cam-rueda"><circle cx="${cx}" cy="97" r="15.5" fill="#12143a"/><circle cx="${cx}" cy="97" r="11.6" fill="none" stroke="#2c2f5c" stroke-width="1.6"/>`
  + `<circle cx="${cx}" cy="97" r="8" fill="#e4e7f5"/><path d="M${cx} 90.2v13.6M${cx - 6.8} 97h13.6M${cx - 4.8} 92.2l9.6 9.6M${cx + 4.8} 92.2l-9.6 9.6" stroke="#a9adcd" stroke-width="1.7" stroke-linecap="round"/>`
  + `<circle cx="${cx}" cy="97" r="3" fill="#8ee021" stroke="#12143a" stroke-width="1.2"/></g>`;
function camion(grupos: Grupo[], alSalir: () => void) {
  if (reducido()) { alSalir(); return; }
  const capa = document.createElement('div');
  capa.className = 'chispin-camion';
  capa.innerHTML = `<div class="cam-auto"><span class="cam-viento"><i></i><i></i><i></i></span><span class="cam-sombra"></span>
    <span class="cam-humo"><i></i><i></i><i></i></span><span class="cam-polvo"><i></i><i></i><i></i><i></i></span>
    <div class="cam-inercia"><div class="cam-cuerpo"><svg viewBox="0 0 250 120" width="250" height="120" aria-hidden="true">
      <defs><linearGradient id="cam-luz-g" x1="0" x2="1"><stop offset="0" stop-color="#ffe88a" stop-opacity=".95"/><stop offset="1" stop-color="#ffe88a" stop-opacity="0"/></linearGradient>
        <clipPath id="cam-vidrio-c"><path d="M161 41h27.5a7 7 0 0 1 5.4 2.6L207.5 60H161z"/></clipPath><clipPath id="cam-caja-c"><rect x="6" y="9" width="146" height="77" rx="12"/></clipPath></defs>
      <path class="cam-luz" d="M229 66 250 56v26l-21-7z" fill="url(#cam-luz-g)"/>
      <rect x="0" y="86" width="12" height="5" rx="2.5" fill="#6d7096"/>
      <rect x="6" y="9" width="146" height="77" rx="12" fill="#000085"/>
      <g clip-path="url(#cam-caja-c)"><rect x="6" y="9" width="146" height="6" fill="#8ee021"/><rect x="6" y="64" width="146" height="3" fill="#8ee021"/><path d="M6 15h146v3H6z" fill="#fff" opacity=".12"/></g>
      <rect x="14" y="20" width="130" height="40" rx="8" fill="#12143a"/><rect x="15.5" y="21.5" width="127" height="37" rx="6.5" fill="#dcecff"/>
      <path d="M15.5 30v-2a6.5 6.5 0 0 1 6.5-6.5h114a6.5 6.5 0 0 1 6.5 6.5v2z" fill="#fff" opacity=".55"/>
      <g transform="translate(72 69.6) scale(.044) translate(-78 -221)"><path d="${CINTA}" fill="#8ee021"/></g>
      <text x="100" y="80.5" fill="#fff" font-family="Poppins, system-ui, sans-serif" font-weight="800" font-size="12.5" letter-spacing=".3">formas</text>
      <path d="M154 86V42a9 9 0 0 1 9-9h26.5a12 12 0 0 1 9.3 4.4L218 60.5l9.5 3.8a7 7 0 0 1 4.5 6.5V86z" fill="#8ee021"/>
      <path d="M154 70h78v16h-78z" fill="#7bcb14"/><path d="M154 68.5h77.4" stroke="#fff" stroke-width="2" opacity=".5"/>
      <path d="M161 41h27.5a7 7 0 0 1 5.4 2.6L207.5 60H161z" fill="#d9eeff" stroke="#12143a" stroke-width="2.2" stroke-linejoin="round"/>
      <g clip-path="url(#cam-vidrio-c)"><rect x="170" y="56" width="20" height="8" rx="4" fill="#000085"/><circle cx="180" cy="51" r="6.8" fill="#ffd9b8"/>
        <path d="M172.8 50a7.2 7.2 0 0 1 14.4 0z" fill="#000085"/><path d="M186 50h5.5" stroke="#000085" stroke-width="2.4" stroke-linecap="round"/>
        <circle cx="182.6" cy="52.3" r=".9" fill="#12143a"/><path d="M181 55.2c1.2.9 2.6.8 3.6-.2" stroke="#12143a" stroke-width="1" fill="none" stroke-linecap="round"/>
        <path d="M164 58 174 42M168.5 58l6-9.5" stroke="#fff" stroke-width="2" opacity=".8" stroke-linecap="round"/></g>
      <path d="M165 66.5h7" stroke="#12143a" stroke-width="2.2" stroke-linecap="round"/><rect x="207" y="52" width="5" height="8" rx="2" fill="#12143a"/>
      <rect x="222" y="65" width="8.5" height="10" rx="3.5" fill="#ffd76a" stroke="#12143a" stroke-width="1.6"/>
      <rect x="2" y="83" width="234" height="8.5" rx="4" fill="#12143a"/><rect x="226" y="80" width="12" height="9" rx="4" fill="#c9cbe0" stroke="#12143a" stroke-width="1.6"/>
      <path d="M28 91a20 20 0 0 1 40 0zM170 91a20 20 0 0 1 40 0z" fill="#12143a"/>
      <g class="cam-ondas" fill="none" stroke="#000085" stroke-width="2.4" stroke-linecap="round"><path d="M236 40c2.5 2 2.5 6 0 8"/><path d="M241 36c4.5 4 4.5 12 0 16"/></g>
    </svg><div class="cam-carga"></div><span class="cam-bocina">¡Bip, bip!</span></div></div>
    <svg class="cam-ruedas" viewBox="0 0 250 120" width="250" height="120" aria-hidden="true">${RUEDA(48)}${RUEDA(190)}</svg></div>`;
  const carga = capa.querySelector('.cam-carga') as HTMLElement;
  const enCarga = grupos.length ? grupos.slice(0, MAX_EN_CAJA) : agruparProductos([{ nombre: '', cantidad: null }]);
  // Con más de cuatro no entran en una fila de la vidriera: van más chicos, en dos.
  if (enCarga.length > 4) carga.classList.add('muchos');
  for (const g of enCarga) carga.appendChild(fichaProducto(g, 'cam-item'));
  document.body.appendChild(capa);
  capa.querySelector('.cam-auto')!.addEventListener('animationend', (e) => {
    if ((e as AnimationEvent).animationName === 'cam-cruza' && capa.isConnected) alSalir();
  });
  setTimeout(() => capa.remove(), 5200);
}

const resumenProductos = (grupos: Grupo[]) => {
  const partes = grupos.slice(0, 4).map((g) => `${g.cantidad ? `${g.cantidad} ` : ''}${(g.cantidad === 1 ? g.sub.tipo.split(' / ')[0] : g.sub.plural).toLowerCase()}`);
  return partes.length > 1 ? `${partes.slice(0, -1).join(', ')} y ${partes[partes.length - 1]}${grupos.length > 4 ? ' (y más)' : ''}` : partes[0] ?? '';
};

const ANTICIPOS: Array<(n: string, pedido: string) => string> = [
  (n, x) => `😎💸 ¡Entró el anticipo, ${n}! ${x}. ¡A producir!`,
  (n, x) => `😎💸 Llueve plata, ${n}: se cobró el anticipo de ${x}.`,
  (n, x) => `😎💸 ¡Cash! Anticipo adentro, ${n}: ${x} sigue camino.`,
];
const primerNombre = (s?: string | null) => (s ?? '').trim().split(/\s+/)[0] || '';
const FELICITACIONES: Array<(n: string, negocio: string) => string> = [
  (n, x) => `¡Vamos, ${n}! 🏆 Cerraste ${x}.`,
  (n, x) => `¡Golazo, ${n}! ⚽ ${x} ya es ganado.`,
  (n, x) => `¡Eso, ${n}! 🎉 Un cierre más: ${x}.`,
  (n, x) => `¡Qué crack, ${n}! 💪 ${x} pasó a ganado.`,
  (n, x) => `¡Aplausos para ${n}! 👏 Ganaste ${x}.`,
];

// ---------- El personaje ----------
// El moño de Formas adaptado a los 50 px de la cara, con puente redondeado y más espacio para los cristales.
const MARCO = 'M50 2C71 2 99 7 99 20C99 31 91 44 80 44C68 44 60 32 54 21Q50 14 46 21C40 32 32 44 20 44C9 44 1 31 1 20C1 7 29 2 50 2Z';
const CRISTALES = 'M37 8C24 9 7 13 7 21C7 28 13 38 20 38C29 38 36 28 42 16Q46 7 37 8Z'
  + 'M63 8C76 9 93 13 93 21C93 28 87 38 80 38C71 38 64 28 58 16Q54 7 63 8Z';

function Anteojos() {
  const id = useId().replace(/:/g, '');
  return (
    <svg className="chispin-anteojos" viewBox="0 0 100 48">
      <defs>
        <linearGradient id={`${id}-lima`} x2=".15" y2="1">
          <stop stopColor="#efffae" /><stop offset=".36" stopColor="#baff53" />
          <stop offset=".72" stopColor="#99ef34" /><stop offset="1" stopColor="#56d66b" />
        </linearGradient>
        <linearGradient id={`${id}-sol`} x2="0" y2="1">
          <stop stopColor="#0b0b47" /><stop offset=".3" stopColor="#3b379f" />
          <stop offset=".56" stopColor="#0c0b44" /><stop offset=".8" stopColor="#171e70" />
          <stop offset="1" stopColor="#56a4ff" />
        </linearGradient>
        <linearGradient id={`${id}-brillo`}>
          <stop stopColor="white" stopOpacity="0" /><stop offset=".68" stopColor="white" stopOpacity=".72" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </linearGradient>
        <clipPath id={`${id}-cristales`}><path d={CRISTALES} /></clipPath>
      </defs>
      <path d={MARCO} transform="translate(0 4)" fill="#040434" opacity=".48" />
      <path d={MARCO} transform="translate(0 2)" fill="#178f69" />
      <path d={MARCO} fill={`url(#${id}-lima)`} />
      <path d="M7 14Q18 3 53 4Q23 6 7 14M68 5Q89 7 95 15Q86 9 68 5" fill="white" opacity=".86" />
      <path d={CRISTALES} fill={`url(#${id}-sol)`} />
      <g clipPath={`url(#${id}-cristales)`}>
        <path d="M6 6H94V28Q75 28 56 18H44Q25 28 6 28Z" fill="#8fbbff" opacity=".28" />
        <path d="M13 21Q16 16 26 14M65 14Q73 14 78 17" fill="none" stroke="#eefaff" strokeWidth="3" strokeLinecap="round" />
        <path d="M32 13h.2M83 20h.2" stroke="#c0f4ff" strokeWidth="3" strokeLinecap="round" />
        <g className="chispin-destello">
          <rect width="24" height="48" transform="skewX(-24)" fill={`url(#${id}-brillo)`} />
        </g>
      </g>
    </svg>
  );
}

type Animo = '' | 'saluda' | 'mira' | 'feliz' | 'duerme' | 'traga' | 'pide' | 'tira' | 'victoria' | 'embala' | 'recibe' | 'despide' | 'entregado';

function Personaje({ animo, lampara, ojosRef, anteojos = false, acomoda = false }: {
  animo: Animo; lampara: boolean; ojosRef?: React.RefObject<HTMLSpanElement>; anteojos?: boolean; acomoda?: boolean;
}) {
  return (
    <span className={`chispin-bicho ${animo}${animo === 'victoria' || animo === 'entregado' ? ' feliz' : ''}${anteojos ? ' anteojos' : ''}${acomoda ? ' acomoda' : ''}`} aria-hidden="true">
      <span className={`chispin-antena${lampara ? ' prendida' : ''}`}>
        <span className="chispin-lampara">
          <svg viewBox="0 0 20 24" fill="none">
            <path d="M7 22h6m-7-3h8" stroke="#545afd" strokeWidth="2.3" strokeLinecap="round"/>
            <path d="M6 17C6 14 1 14 1 9a9 8.5 0 1 1 18 0c0 5-5 5-5 8Z" fill="currentColor"/>
            <path d="M6 9l4 4 4-4m-4 4v4" stroke="#35572f" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
            <path d="M4 8q1-4 5-4" stroke="white" strokeWidth="2" strokeLinecap="round"/>
          </svg>
        </span>
      </span>
      <span className="chispin-cuerpo">
        <span className="chispin-cara" ref={ojosRef}>
          <span className="chispin-ojos">
            <span className="chispin-ojo"><span className="chispin-pupila" /></span>
            <span className="chispin-ojo"><span className="chispin-pupila" /></span>
          </span>
          <span className="chispin-cachetes"><span /><span /></span>
          <span className="chispin-boca" />
        </span>
        <Anteojos />
      </span>
      <span className="chispin-mano izq"><span className="chispin-fajo" /></span><span className="chispin-mano der" />
      {animo === 'victoria' &&
        <svg className="chispin-corona" viewBox="0 0 44 28">
          <path d="M3 6l10 8L22 3l9 11 10-8-5 18H8Z" fill="#ffdc48" stroke="#ff9f16" strokeWidth="2" strokeLinejoin="round" />
          <path d="M8 22h28" stroke="#fff8b9" strokeWidth="3" strokeLinecap="round" />
          <path d="M22 10l3 5-3 4-3-4Z" fill="#554bf2" />
          <g fill="#fff39a"><circle cx="3" cy="6" r="3"/><circle cx="22" cy="3" r="3"/><circle cx="41" cy="6" r="3"/></g>
        </svg>}
      {animo === 'victoria' &&
        <svg className="chispin-premio" viewBox="0 0 36 40" fill="none">
          <path d="M10 6H3q0 13 11 13m12-13h7q0 13-11 13M18 22v11" stroke="#ed900c" strokeWidth="4" />
          <path d="M7 2h22q0 22-11 22T7 2" fill="#ffcd3a" />
          <path d="M18 5l2.1 4.3 4.9.7-3.5 3.4.8 4.8-4.3-2.3-4.3 2.3.8-4.8L11 10l4.9-.7Z" fill="#fff7b5" />
          <path d="M11 30h14l3 6H8Z" fill="#ffcd3a" />
          <path d="M8 36h20" stroke="#ac5610" strokeWidth="4" strokeLinecap="round" />
        </svg>}
      {animo === 'entregado' &&
        <svg className="chispin-premio" viewBox="0 0 36 36">
          <circle cx="18" cy="18" r="16" fill="#acff4c" stroke="white" strokeWidth="2" />
          <path d="m10 18 5 5 11-11" stroke="#080877" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </svg>}
      <span className="chispin-zzz"><i>z</i><i>z</i><i>z</i></span>
    </span>
  );
}

export default function Chispin() {
  const { meta } = useMeta();
  const yo = meta.me.id;
  const toast = useToast();
  const loc = useLocation();
  const navigate = useNavigate();
  const [ideas, setIdeas] = useState<Idea[] | null>(null);
  const [admin, setAdmin] = useState(false);
  const [abierto, setAbierto] = useState(false);
  const [dia, setDia] = useState(false);
  const ojosCab = useRef<HTMLSpanElement>(null);
  const [escondido, setEscondido] = useState(() => leer('escondido') === '1');
  const [globo, setGlobo] = useState<{ texto: string; tipo: 'charla' | 'nuevas' | 'festejo' | 'hola'; victoria?: Victoria } | null>(null);
  const nroVictoria = useRef(0);
  const [animo, setAnimo] = useState<Animo>('');
  const [resaltar, setResaltar] = useState<number | null>(null);
  const [visto, setVisto] = useState(() => Number(leer('visto') ?? 0));
  const [festejando, setFestejando] = useState(false);   // un negocio ganado: se muestra aunque esté escondido
  const festejandoRef = useRef(false);
  festejandoRef.current = festejando;
  const botonRef = useRef<HTMLButtonElement>(null);
  const ojosRef = useRef<HTMLSpanElement>(null);

  // ---------- Los anteojos: la mano sube, se los pone (o se los saca) y baja ----------
  const [anteojos, setAnteojos] = useState(false);
  const [acomoda, setAcomoda] = useState(false);
  const anteojosRef = useRef(false);
  const fachaHasta = useRef<ReturnType<typeof setTimeout>>();   // cuándo se los saca
  const gestoT = useRef<ReturnType<typeof setTimeout>[]>([]);
  const vueloT = useRef<ReturnType<typeof setTimeout>>();
  const buzonActivo = useRef(false);
  buzonActivo.current = abierto && !dia;
  const cancelarGestos = useCallback(() => {
    gestoT.current.forEach(clearTimeout);
    clearTimeout(fachaHasta.current);
    clearTimeout(vueloT.current);
    document.querySelectorAll('.chispin-avion, .chispin-papelitos').forEach((e) => e.remove());
    anteojosRef.current = false;
    setAcomoda(false); setAnteojos(false); setAnimo('');
  }, []);
  const ponerAnteojos = useCallback((v: boolean) => {
    if (anteojosRef.current === v) return;
    anteojosRef.current = v;
    gestoT.current.forEach(clearTimeout);
    if (reducido()) { setAnteojos(v); setAcomoda(false); return; }
    setAcomoda(true);
    gestoT.current = [setTimeout(() => setAnteojos(v), 200), setTimeout(() => setAcomoda(false), 800)];
  }, []);

  const [errorIdeas, setErrorIdeas] = useState('');
  const revision = useRef(0);
  const cargar = useCallback(async () => {
    const inicio = ++revision.current;
    setErrorIdeas('');
    try {
      const r = await http<{ ideas: Idea[]; admin: boolean }>('GET', '/ideas');
      if (inicio === revision.current) { setIdeas(r.ideas); setAdmin(r.admin); }
    } catch (e) { if (inicio === revision.current) setErrorIdeas((e as Error).message); }
  }, []);
  useEffect(() => {
    cargar();
    const t = setInterval(() => { if (document.visibilityState === 'visible') cargar(); }, 120_000);
    return () => clearInterval(t);
  }, [cargar]);

  const abrir = useCallback((id?: number) => {
    setAbierto(true); setGlobo(null); setEscondido(false); guardar('escondido', '0');
    setDia(false);
    setResaltar(id ?? null);
    setAnimo('saluda');
    cargar();
  }, [cargar]);

  // Un negocio ganado: sale (aunque esté escondido), salta, tira papelitos y felicita por el nombre.
  const festejoT = useRef<ReturnType<typeof setTimeout>[]>([]);
  // Un evento sustituye al anterior, sin animar la salida de sus accesorios.
  const limpiarFestejo = useCallback(() => {
    cancelarGestos();
    festejoT.current.forEach(clearTimeout);
    festejoT.current = [];
    document.querySelectorAll('.chispin-lluvia, .chispin-plata, .chispin-embalar, .chispin-camion').forEach((e) => e.remove());
    cortarSteamboat();
  }, [cancelarGestos]);
  useEffect(() => limpiarFestejo, [limpiarFestejo]);
  useEffect(() => {
    ganadoDesdeAfuera = (n, tipo) => {
      limpiarFestejo();
      const duenio = userOf(meta, n.duenio);
      const ajeno = duenio && duenio.id !== yo ? duenio : null;
      const negocio = `«${n.nombre.length > 60 ? `${n.nombre.slice(0, 58)}…` : n.nombre}»${n.monto ? ` por ${fmtMoney(n.monto, n.moneda)}` : ''}`;
      if (tipo === 'anticipo') {
        lluvia(true);
        // Se pone los anteojos, saca el fajo y tira billetes, una vez por cada vez que mueve la mano.
        const texto = ajeno
          ? `😎💸 ¡Entró el anticipo de ${negocio}! Pedido de ${primerNombre(ajeno.name)}. ¡A producir!`
          : ANTICIPOS[Math.floor(Math.random() * ANTICIPOS.length)](primerNombre(meta.me.name) || 'crack', negocio);
        setAbierto(false); setFestejando(true); setAnimo('');
        setGlobo({ tipo: 'festejo', texto });
        ponerAnteojos(true);
        festejoT.current = [
          setTimeout(() => setAnimo('tira'), 850),
          ...Array.from({ length: 9 }, (_, k) => setTimeout(() => tirarPlata(botonRef.current), 1150 + k * 500)),
          setTimeout(() => setAnimo(''), 850 + 9 * 500),
          setTimeout(() => ponerAnteojos(false), 8200),
          setTimeout(() => { setFestejando(false); setGlobo((g) => (g?.texto === texto ? null : g)); }, 9000),
        ];
        return;
      }
      if (!ajeno && conSteamboat(meta.me.email) && !reducido()) {
        // Mickey de Steamboat Willie (solo a quien está en STEAMBOAT_PARA): sin globo, el cartel de cine mudo hace de mensaje.
        setAbierto(false); setFestejando(true); setGlobo(null); setAnimo('feliz');
        const timers: ReturnType<typeof setTimeout>[] = [];
        const dura = steamboat(n, primerNombre(meta.me.name), timers);
        festejoT.current = [...timers, setTimeout(() => setAnimo(''), 2600), setTimeout(() => setFestejando(false), dura)];
        return;
      }
      const v = victoriaPorMonto(n.monto, n.moneda);
      nroVictoria.current++;
      const texto = ajeno
        ? `¡Ganó ${primerNombre(ajeno.name)}! 🏆 ${negocio}. ¡Mandale un aplauso!`
        : FELICITACIONES[Math.floor(Math.random() * FELICITACIONES.length)](primerNombre(meta.me.name) || 'campeón/a', negocio);
      setAbierto(false); setFestejando(true); setAnimo('victoria');
      setGlobo({ tipo: 'festejo', texto, victoria: v });
      festejoT.current = [
        setTimeout(() => setAnimo(''), v.ms),
        setTimeout(() => { setFestejando(false); setGlobo((g) => (g?.texto === texto ? null : g)); }, Math.max(9000, v.ms + 4800)),
      ];
      if (reducido()) return;
      lluvia(false, v.lluvia);
      const tandas = v.ms >= 5000 ? [260, 1800, 3400] : v.ms >= 2600 ? [250, 1250] : [240];
      for (const ms of tandas) festejoT.current.push(setTimeout(() => festejar(botonRef.current, v.papelitos), ms));
      if (v.escena === 'facha' || v.escena === 'baile' || v.escena === 'disco') {
        festejoT.current.push(setTimeout(() => ponerAnteojos(true), 350), setTimeout(() => ponerAnteojos(false), v.ms - 810));
      }
    };
    return () => { ganadoDesdeAfuera = null; };
  }, [meta, yo, ponerAnteojos, limpiarFestejo]);
  useEffect(() => { if (conSteamboat(meta.me.email) && !reducido()) precargarSteamboat(); }, [meta.me.email]);

  // El botón «Saltear», la tecla Esc o tocar a Chispín cortan todo de una (papelitos, plata, la caja o el camión, los anteojos y el globo).
  const saltear = useCallback(() => {
    limpiarFestejo();
    setFestejando(false); setGlobo(null);
  }, [limpiarFestejo]);
  useEffect(() => {
    if (!festejando) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') saltear(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [festejando, saltear]);
  useEffect(() => {
    abrirDesdeAfuera = (id) => { if (festejandoRef.current) saltear(); abrir(id); };
    return () => { abrirDesdeAfuera = null; };
  }, [abrir, saltear]);

  // ---------- Los pedidos de ella listos para entregar o entregados: se buscan cada tanto y se festejan de a uno ----------
  const cola = useRef<FestejoPedido[]>([]);
  const abiertoRef = useRef(false);
  abiertoRef.current = abierto;
  const festejarPedido = useCallback((p: FestejoPedido) => {
    limpiarFestejo();
    const grupos = agruparProductos(p.articulos);
    const pedido = `«${p.name.length > 60 ? `${p.name.slice(0, 58)}…` : p.name}»`;
    const productos = resumenProductos(grupos);
    const quien = primerNombre(meta.me.name);
    const hizo = [...new Set(p.hizo.filter((h) => h.user_id !== yo).map((h) => primerNombre(h.nombre)).filter(Boolean))];
    // Si no es suyo (lo movió ella, pero es de otra vendedora), se nombra a la dueña.
    const otra = p.duenio_id != null && p.duenio_id !== yo ? primerNombre(userOf(meta, p.duenio_id)?.name) : '';
    const texto = otra
      ? (p.etapa === 'listo'
        ? `📦 ¡Está listo ${pedido}, de ${otra}!${productos ? ` Ya están embalados: ${productos}.` : ''}${hizo.length ? ` Lo terminó ${hizo.join(' y ')} 💪` : ''}`
        : `🚚 ¡Entregado! ${pedido}, de ${otra}, ya llegó al cliente.${productos ? ` Iban ${productos}.` : ''} 🙌`)
      : p.etapa === 'listo'
      ? `📦 ${quien ? `${quien}, ¡` : '¡'}está listo ${pedido}!${productos ? ` Ya están embalados: ${productos}.` : ''}${hizo.length ? ` Lo terminó ${hizo.join(' y ')} 💪` : ''} A coordinar la entrega.`
      : `🚚 ¡Entregado! ${pedido} ya llegó al cliente${quien ? `, ${quien}` : ''}.${productos ? ` Iban ${productos}.` : ''} ¡Otro más! 🙌`;
    setAbierto(false); setFestejando(true); setAnimo(p.etapa === 'listo' ? 'embala' : 'despide');
    setGlobo({ tipo: 'festejo', texto });
    if (p.etapa === 'listo') {
      void embalar(grupos, botonRef.current, () => { setAnimo('recibe'); festejar(botonRef.current); });
    } else {
      camion(grupos, () => setAnimo('entregado'));
    }
    festejoT.current = [
      setTimeout(() => setAnimo(''), 9000),
      setTimeout(() => { setFestejando(false); setGlobo((g) => (g?.texto === texto ? null : g)); }, 12_000),
    ];
  }, [meta, yo, limpiarFestejo]);
  const siguiente = useRef<() => void>(() => {});
  const siguienteT = useRef<ReturnType<typeof setTimeout>>();
  siguiente.current = () => {
    clearTimeout(siguienteT.current);
    if (!cola.current.length) return;
    if (festejandoRef.current || abiertoRef.current || document.visibilityState !== 'visible') { siguienteT.current = setTimeout(() => siguiente.current(), 5000); return; }
    festejarPedido(cola.current.shift()!);
    siguienteT.current = setTimeout(() => siguiente.current(), 13_000);
  };
  const revisarPedidos = useCallback(async () => {
    let r: { pedidos: FestejoPedido[] };
    try { r = await http<{ pedidos: FestejoPedido[] }>('GET', '/pedidos/festejos'); } catch { return; }
    if (revisarDesdeAfuera !== revisarPedidos) return;
    const hechos = new Set((leer('pedidos_festejados') ?? '').split(',').filter(Boolean));
    const nuevos = r.pedidos.filter((p) => !hechos.has(`${p.id}:${p.etapa}`) && !cola.current.some((x) => x.id === p.id && x.etapa === p.etapa))
      .sort((a, b) => a.at.localeCompare(b.at));
    if (!nuevos.length) return;
    for (const p of nuevos) hechos.add(`${p.id}:${p.etapa}`);
    guardar('pedidos_festejados', [...hechos].slice(-120).join(','));
    cola.current.push(...nuevos.slice(-3));   // si se juntaron muchos (días sin entrar), los últimos
    siguiente.current();
  }, []);
  useEffect(() => {
    revisarDesdeAfuera = revisarPedidos;
    const t0 = setTimeout(revisarPedidos, 6000);
    const t = setInterval(() => { if (document.visibilityState === 'visible') revisarPedidos(); }, 90_000);
    return () => { revisarDesdeAfuera = null; clearTimeout(t0); clearTimeout(siguienteT.current); clearInterval(t); };
  }, [revisarPedidos]);
  // El link de una idea (…?idea=12, el que da Claude): abre el buzón en esa idea y se saca de la dirección.
  useEffect(() => {
    const sp = new URLSearchParams(loc.search);
    const id = Number(sp.get('idea'));
    if (!id) return;
    sp.delete('idea');
    navigate({ pathname: loc.pathname, search: sp.toString() ? `?${sp}` : '' }, { replace: true });
    abrirChispin(id);
  }, [loc.search]); // eslint-disable-line react-hooks/exhaustive-deps

  // Lo visto: al abrir el buzón, todo lo que hay.
  const maxId = ideas?.reduce((m, i) => Math.max(m, i.id), 0) ?? 0;
  useEffect(() => { if (abierto && !dia && maxId > visto) { setVisto(maxId); guardar('visto', String(maxId)); } }, [abierto, dia, maxId, visto]);
  const nuevas = (ideas ?? []).filter((i) => i.id > visto && i.user_id !== yo && (i.estado === 'pendiente' || i.estado === 'en_curso')).length;

  // ---------- Lo que dice solo, una vez, un rato después de entrar ----------
  const yaHablo = useRef(false);
  useEffect(() => {
    if (!ideas || yaHablo.current || abierto) return;
    yaHablo.current = true;
    const festejados = new Set((leer('festejadas') ?? '').split(',').filter(Boolean).map(Number));
    const hecha = ideas.find((i) => i.estado === 'hecha' && (i.user_id === yo || i.votada) && !festejados.has(i.id)
      && i.estado_at && Date.now() - Date.parse(i.estado_at) < 21 * 86_400_000);
    const hoy = new Date().toISOString().slice(0, 10);
    let g: typeof globo = null;
    if (hecha) {
      festejados.add(hecha.id);
      guardar('festejadas', [...festejados].slice(-60).join(','));
      const corto = hecha.texto.length > 70 ? `${hecha.texto.slice(0, 68)}…` : hecha.texto;
      g = { tipo: 'festejo', texto: `${hecha.user_id === yo ? '¡Se hizo tu idea!' : '¡Se hizo una idea que votaste!'} «${corto}»` };
    } else if (!leer('hola')) {
      guardar('hola', '1');
      g = { tipo: 'hola', texto: '¡Hola! Soy Chispín 👋 Acá podés consultar tus tareas, proponer ideas y votar las del equipo.' };
    } else if (nuevas > 0 && leer('aviso_nuevas') !== `${hoy}:${maxId}`) {
      guardar('aviso_nuevas', `${hoy}:${maxId}`);
      g = { tipo: 'nuevas', texto: nuevas === 1 ? 'Hay una idea nueva esperando tu voto 👀' : `Hay ${nuevas} ideas nuevas esperando tu voto 👀` };
    } else if (leer('charla') !== hoy && !escondido) {
      guardar('charla', hoy);
      g = { tipo: 'charla', texto: FRASES[Math.floor(Math.random() * FRASES.length)] };
    }
    if (!g || (escondido && g.tipo === 'charla')) return;
    const t1 = setTimeout(() => {
      if (festejandoRef.current) return;   // no pisar la felicitación de un negocio ganado
      setGlobo(g);
      if (g!.tipo === 'festejo') { setAnimo('feliz'); festejar(botonRef.current); setTimeout(() => setAnimo((a) => a === 'feliz' ? '' : a), 2400); }
    }, 3500);
    const t2 = setTimeout(() => setGlobo((x) => (x === g ? null : x)), 3500 + (g.tipo === 'festejo' || g.tipo === 'hola' ? 14_000 : 9000));
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [ideas]); // eslint-disable-line react-hooks/exhaustive-deps

  // Una vez guardada la idea, recibe el avioncito y junta las manos para pedir votos.
  const recibirIdea = () => {
    if (!buzonActivo.current || festejandoRef.current) return;
    cancelarGestos();
    const pedirVotos = () => {
      setAnimo('pide');
      vueloT.current = setTimeout(() => setAnimo((a) => a === 'pide' ? '' : a), 3800);
    };
    if (reducido()) return pedirVotos();
    enviarAvion(ojosCab.current);
    setAnimo('traga');
    vueloT.current = setTimeout(pedirVotos, 760);
  };

  // Un voto o un toque en el retrato da paso a los anteojos, incluso en medio del vuelo.
  const facha = useCallback(() => {
    if (festejandoRef.current || !abiertoRef.current) return;
    if (animo === 'traga' || animo === 'pide') cancelarGestos();
    else if (animo === 'saluda' || animo === 'duerme') setAnimo('');
    ponerAnteojos(true);
    clearTimeout(fachaHasta.current);
    fachaHasta.current = setTimeout(() => ponerAnteojos(false), 4200);
  }, [animo, cancelarGestos, ponerAnteojos]);
  useEffect(() => {
    fachaDesdeAfuera = () => { if (buzonActivo.current) facha(); };
    return () => { fachaDesdeAfuera = null; };
  }, [facha]);
  useEffect(() => { if (animo === 'duerme') ponerAnteojos(false); }, [animo, ponerAnteojos]);

  // ---------- Los ojos siguen al mouse; sin moverse un buen rato, se duerme ----------
  useEffect(() => {
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    let raf = 0, x = 0, y = 0, sueno: ReturnType<typeof setTimeout>;
    const dormir = () => { sueno = setTimeout(() => {
      if (!abiertoRef.current && !media.matches) setAnimo((a) => a || 'duerme');
    }, 150_000); };
    const mover = (e: PointerEvent) => {
      if (media.matches || festejandoRef.current || e.pointerType === 'touch') return;
      x = e.clientX; y = e.clientY;
      clearTimeout(sueno); dormir();
      setAnimo((a) => (a === 'duerme' ? '' : a));
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const el = ojosCab.current ?? ojosRef.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        const dx = x - (r.left + r.width / 2), dy = y - (r.top + r.height / 2);
        const d = Math.hypot(dx, dy) || 1, k = Math.min(1, d / 145);
        el.style.setProperty('--mx', `${(dx / d) * 2.6 * k}px`);
        el.style.setProperty('--my', `${(dy / d) * 3 * k}px`);
      });
    };
    const despertar = () => {
      clearTimeout(sueno); dormir();
      setAnimo((a) => a === 'duerme' ? '' : a);
    };
    dormir();
    window.addEventListener('pointermove', mover, { passive: true });
    window.addEventListener('keydown', despertar);
    window.addEventListener('pointerdown', despertar);
    return () => {
      window.removeEventListener('pointermove', mover);
      window.removeEventListener('keydown', despertar);
      window.removeEventListener('pointerdown', despertar);
      cancelAnimationFrame(raf);
      clearTimeout(sueno);
    };
  }, []);

  // No interrumpir una conversación con avisos del buzón.
  const estorba = !festejando && (/^\/conversaciones/.test(loc.pathname) || new URLSearchParams(loc.search).has('conversacion'));
  const cerrar = () => { cancelarGestos(); setAbierto(false); };
  const cambiarSeccion = (v: boolean) => { if (v !== dia) { cancelarGestos(); setDia(v); } };
  const esconder = (v: boolean) => { setEscondido(v); guardar('escondido', v ? '1' : '0'); setGlobo(null); cerrar(); };
  const enViaje = animo === 'embala' || animo === 'despide';
  const victoria = animo === 'victoria' && !reducido() ? globo?.victoria : undefined;
  const enEscena = victoria && !['salto', 'copa', 'facha'].includes(victoria.escena);
  const lampara = abierto || nuevas > 0 || festejando || animo === 'mira' || globo?.tipo === 'festejo';

  return createPortal(
    <div className={`chispin-zona${(escondido || estorba) && !abierto && !festejando ? ' escondido' : ''}${abierto ? ' abierto' : ''}${festejando ? ' festejando' : ''}`}
      data-victoria={victoria?.escena} style={victoria && { '--duracion': `${victoria.ms}ms`, '--saltos': victoria.saltos } as CSSProperties}>
      {victoria && enEscena && <EscenaVictoria key={`escena-${nroVictoria.current}`} victoria={victoria} hincha={<Personaje animo="feliz" lampara />} />}
      {abierto && <div className="chispin-velo" onClick={cerrar} aria-hidden="true" />}
      {abierto && <PanelChispin dia={dia} setDia={cambiarSeccion} esconder={() => esconder(true)} cerrar={cerrar}
        animo={animo} anteojos={anteojos} acomoda={acomoda} ojosRef={ojosCab} saludar={facha}>
        {errorIdeas && <AvisoError mensaje={errorIdeas} reintentar={cargar} />}
        {!ideas && !errorIdeas && <div role="status" className="chispin-cargando">Buscando las ideas…</div>}
        {ideas && <Buzon ideas={ideas} admin={admin} yo={yo} resaltar={resaltar} onResaltado={() => setResaltar(null)}
          cambiar={(i) => { revision.current++; setIdeas((l) => (l ?? []).map((x) => (x.id === i.id ? i : x))); }}
          agregar={(i) => {
            revision.current++;
            setIdeas((l) => [i, ...(l ?? []).filter((x) => x.id !== i.id)]);
            recibirIdea();
          }}
          quitar={(id) => { revision.current++; setIdeas((l) => (l ?? []).filter((x) => x.id !== id)); }}
          festejo={() => {
            if (!buzonActivo.current) return;
            cancelarGestos(); setAnimo('feliz'); festejar(ojosCab.current);
            vueloT.current = setTimeout(() => setAnimo((a) => a === 'feliz' ? '' : a), 2000);
          }}
          toast={toast} />}
      </PanelChispin>}
      {festejando && !abierto && !globo && (
        <button type="button" className="chispin-saltear" onClick={saltear} title="Cortar el festejo (Esc)">Saltear</button>
      )}
      {globo && !abierto && !estorba && (
        <div className={`chispin-globo ${globo.tipo}${enViaje || enEscena ? ' en-viaje' : ''}`} role="status">
          {festejando ? <>
            <div className="chispin-festejo-cab">
              <b><Icon name="spark" size={17} />{animo === 'embala' ? 'Pedido listo' : animo === 'despide' ? 'Entregado' : globo.victoria?.titulo ?? 'Chispín'}</b>
              <button type="button" onClick={saltear} title="Saltear el festejo (Esc)">Saltear <Icon name="x" size={13} /></button>
            </div>
            <span>{globo.texto}</span>
          </> : <>
            <button type="button" className="chispin-globo-texto" onClick={() => abrir()}>{globo.texto}</button>
            <button type="button" className="chispin-globo-x" onClick={() => setGlobo(null)} aria-label="Cerrar"><Icon name="x" size={12} /></button>
          </>}
        </div>
      )}
      <div className="chispin-lugar" key={nroVictoria.current} hidden={abierto}>
        <button ref={botonRef} type="button" className="chispin" onClick={() => (festejando ? saltear() : escondido && !estorba ? esconder(false) : abrir())}
          onPointerEnter={() => setAnimo((a) => (a === '' || a === 'duerme' ? 'mira' : a))} onPointerLeave={() => setAnimo((a) => (a === 'mira' ? '' : a))}
          onFocus={() => setAnimo((a) => a || 'mira')} onBlur={() => setAnimo((a) => a === 'mira' ? '' : a)}
          aria-haspopup="dialog" aria-expanded={abierto} aria-label={festejando ? 'Saltear el festejo' : escondido && !estorba ? 'Mostrar a Chispín' : `Chispín · Buzón de ideas y Mi día${nuevas ? `, ${nuevas} nuevas` : ''}`}
          title={festejando ? 'Saltear el festejo' : escondido && !estorba ? 'Mostrar a Chispín' : 'Chispín · Buzón de ideas y Mi día'}>
          <Personaje animo={globo?.tipo === 'nuevas' && nuevas > 0 ? 'pide' : animo}
            lampara={lampara} ojosRef={ojosRef} anteojos={anteojos} acomoda={acomoda} />
          {nuevas > 0 && !abierto && <span className="chispin-n">{nuevas > 9 ? '9+' : nuevas}</span>}
        </button>
        {!escondido && !estorba && !festejando && (
          <button type="button" className="chispin-esconder" onClick={() => esconder(true)} aria-label="Esconder a Chispín" title="Esconder a Chispín">
            <Icon name="x" size={12} />
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}

// Un solo diálogo, incluso si el buzón tarda en llegar. La agenda se consulta únicamente al abrirla.
function PanelChispin({ dia, setDia, cerrar, esconder, animo, anteojos, acomoda, ojosRef, saludar, children }: {
  dia: boolean; setDia: (v: boolean) => void; cerrar: () => void; esconder: () => void; animo: Animo;
  anteojos: boolean; acomoda: boolean; ojosRef: React.RefObject<HTMLSpanElement>; saludar: () => void; children: React.ReactNode;
}) {
  const { meta } = useMeta();
  const panel = useRef<HTMLDivElement>(null);
  const origen = useRef(document.activeElement);
  const ultimaTarjeta = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const nodo = panel.current!;
    if (!nodo.contains(document.activeElement)) nodo.focus({ preventScroll: true });
    // Un control puede desaparecer al paginar, guardar o cancelar. En ese caso Esc y Tab deben
    // seguir funcionando, incluso mientras se espera la respuesta siguiente.
    const foco = new MutationObserver(() => {
      if (!nodo.isConnected || document.activeElement !== document.body) return;
      const menu = ultimaTarjeta.current?.querySelector<HTMLButtonElement>('.chispin-menu-btn');
      (menu?.isConnected && menu.getClientRects().length ? menu : nodo).focus({ preventScroll: true });
    });
    foco.observe(nodo, { childList: true, subtree: true, attributeFilter: ['disabled'] });
    return () => {
      foco.disconnect();
      const previo = origen.current;
      if (!nodo.isConnected && previo instanceof HTMLElement && previo.isConnected && document.activeElement === document.body) {
        previo.focus({ preventScroll: true });
      }
    };
  }, []);
  const teclado = (e: React.KeyboardEvent) => {
    if (e.defaultPrevented || e.nativeEvent.isComposing) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault(); e.stopPropagation(); return;
    }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cerrar(); }
    if (e.key !== 'Tab') return;
    const opciones = [...e.currentTarget.querySelectorAll<HTMLElement>('a[href],button:enabled,textarea:enabled')]
      .filter((el) => el.getClientRects().length);
    const primero = opciones[0], ultimo = opciones.at(-1);
    if (e.target === panel.current || e.target === (e.shiftKey ? primero : ultimo)) {
      e.preventDefault();
      (e.shiftKey ? ultimo : primero)?.focus();
    }
  };
  const nombre = primerNombre(meta.me.name);
  const saludo = nombre ? `¡Hola, ${nombre}!` : '¡Hola!';
  const mensaje = dia ? 'Vamos con tus tareas' : animo === 'traga' ? '¡Idea recibida!' : animo === 'pide' ? '¿Juntamos votos?'
    : animo === 'feliz' ? '¡Idea hecha!' : anteojos ? '¡Qué buena onda!' : saludo;
  return <div ref={panel} className="chispin-panel" onKeyDown={teclado}
    onFocusCapture={(e) => { ultimaTarjeta.current = e.target.closest('.chispin-idea'); }}
    role="dialog" aria-modal="true" tabIndex={-1} aria-label="Chispín">
    <div className="chispin-cab">
      <button className="chispin-retrato" type="button" onClick={saludar} aria-label="Ponerle los anteojos a Chispín" title="¡Probame los anteojos!">
        <span className="chispin-retrato-escala"><Personaje animo={animo} lampara anteojos={anteojos} acomoda={acomoda} ojosRef={ojosRef} /></span>
        <span className="chispin-chispas" aria-hidden="true"><i /><i /><i /></span>
      </button>
      <div className="chispin-cab-txt"><b>Chispín</b><span key={mensaje}>{mensaje}</span></div>
      <div className="chispin-cab-botones">
        <button type="button" onClick={esconder} title="Esconder a Chispín en el borde" aria-label="Esconder a Chispín">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true"><path d="M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z" /></svg>
        </button>
        <button type="button" onClick={cerrar} aria-label="Cerrar Chispín" title="Cerrar"><Icon name="x" size={18} /></button>
      </div>
    </div>
    <div className="chispin-secciones" role="group" aria-label="Secciones de Chispín">
      <button type="button" aria-pressed={!dia} onClick={() => setDia(false)}><Icon name="spark" size={17} />Buzón de ideas</button>
      <button type="button" aria-pressed={dia} onClick={() => setDia(true)}><Icon name="calendar" size={17} />Mi día</button>
    </div>
    <div className="chispin-buzon" hidden={dia}>{children}</div>
    {dia && <ChispinDia cerrar={cerrar} />}
  </div>;
}

function Buzon({ ideas, admin, yo, resaltar, onResaltado, cambiar, agregar, quitar, festejo, toast }: {
  ideas: Idea[]; admin: boolean; yo: number; resaltar: number | null; onResaltado: () => void;
  cambiar: (i: Idea) => void; agregar: (i: Idea) => void; quitar: (id: number) => void; festejo: () => void;
  toast: (msg: string, err?: boolean) => void;
}) {
  const { meta } = useMeta();
  const [pestana, setPestana] = useState<Pestana>('ranking');
  const lectura = !!meta.real_user;
  const [texto, setTexto] = useState(() => lectura ? '' : leer('borrador') ?? '');
  const [mandando, setMandando] = useState(false);
  const ejemplo = useMemo(() => EJEMPLOS[Math.floor(Math.random() * EJEMPLOS.length)], []);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const listaRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!lectura) guardar('borrador', texto); }, [texto, lectura]);
  // En el celular no: abriría el teclado tapando la lista.
  useEffect(() => { if (!resaltar && matchMedia('(hover: hover)').matches) areaRef.current?.focus({ preventScroll: true }); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const enMarcha = ideas.filter((i) => i.estado === 'en_curso').sort((a, b) => b.votos - a.votos);
  const pendientes = ideas.filter((i) => i.estado === 'pendiente').sort((a, b) => b.votos - a.votos || a.created_at.localeCompare(b.created_at));
  const hechas = ideas.filter((i) => i.estado === 'hecha');
  const noVan = ideas.filter((i) => i.estado === 'descartada');
  const mias = ideas.filter((i) => i.user_id === yo);
  // Las abiertas que todavía no votó (para invitarlo a votar en el ranking).
  const sinVotar = [...enMarcha, ...pendientes].filter((i) => !i.votada).length;
  const similares = useMemo(() => (texto.trim().length >= 12 ? parecidas(texto, ideas) : []), [texto, ideas]);

  // Ir a una idea (desde la campanita, un link o «ya está en el buzón»).
  useEffect(() => {
    if (!resaltar) return;
    const i = ideas.find((x) => x.id === resaltar);
    if (!i) { onResaltado(); return; }
    setPestana(i.estado === 'hecha' || i.estado === 'descartada' ? 'hechas' : 'ranking');
    const t = setTimeout(() => {
      document.getElementById(`chispin-idea-${resaltar}`)?.scrollIntoView({ block: 'center', behavior: reducido() ? 'auto' : 'smooth' });
      setTimeout(onResaltado, 2600);
    }, 60);
    return () => clearTimeout(t);
  }, [resaltar]); // eslint-disable-line react-hooks/exhaustive-deps

  const proponer = async () => {
    if (mandando || texto.trim().length < 8) { if (texto.trim().length < 8) toast('Contá un poco más: ¿qué mejorarías y para qué?', true); return; }
    // El botón se deshabilita durante el envío. El foco debe seguir dentro del diálogo.
    const boton = areaRef.current?.closest('.chispin-escribir')?.querySelector('button.btn.primary');
    if (boton && boton === document.activeElement) {
      if (boton.matches(':focus-visible')) areaRef.current?.focus({ preventScroll: true });
      else boton.closest<HTMLElement>('.chispin-panel')?.focus({ preventScroll: true });
    }
    setMandando(true);
    try {
      const i = await http<Idea>('POST', '/ideas', { texto });
      agregar(i); guardar('borrador', ''); setTexto(''); setPestana('ranking');
      toast('¡Ñam! Idea guardada. Ahora a juntar votos 🗳️');
      setTimeout(() => document.getElementById(`chispin-idea-${i.id}`)?.scrollIntoView({ block: 'nearest', behavior: reducido() ? 'auto' : 'smooth' }), 80);
    } catch (e) {
      const err = e as Error & { data?: { idea_id?: number } };
      toast(err.message, true);
      const id = err.data?.idea_id;
      if (id) { setPestana('ranking'); setTimeout(() => document.getElementById(`chispin-idea-${id}`)?.scrollIntoView({ block: 'center', behavior: reducido() ? 'auto' : 'smooth' }), 60); }
    } finally { setMandando(false); }
  };

  // Por persona: cuántas ideas suyas se hicieron (el «salón de la fama»).
  const fama = useMemo(() => {
    const m = new Map<number, number>();
    for (const i of hechas) m.set(i.user_id, (m.get(i.user_id) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  }, [hechas]);

  const tarjeta = (i: Idea, puesto?: number) => (
    <Tarjeta key={i.id} idea={i} puesto={puesto} admin={admin} yo={yo} resaltada={resaltar === i.id} cambiar={cambiar} quitar={quitar} festejo={festejo} toast={toast} />
  );
  return (
    <>
      {lectura ? <p className="chispin-cargando">Estás en «Ver como». El buzón es de solo lectura.</p> : <div className="chispin-escribir">
        <textarea ref={areaRef} className="input" rows={2} maxLength={1000} placeholder={ejemplo} readOnly={mandando} value={texto} onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); proponer(); } }} aria-label="Tu idea para mejorar el Hub" />
        {similares.length > 0 && (
          <div className="chispin-parecidas">
            <span className="small">¿Es alguna de estas? <b>Votala</b> en vez de repetirla:</span>
            {similares.map((i) => (
              <div key={i.id} className="chispin-parecida">
                <span className="grow">{i.texto.length > 90 ? `${i.texto.slice(0, 88)}…` : i.texto}</span>
                <BotonVoto idea={i} cambiar={cambiar} toast={toast} chico />
              </div>
            ))}
          </div>
        )}
        <div className="chispin-escribir-pie">
          {texto.trim().length > 0 && texto.trim().length < 8 ? <span className="small muted">Mínimo 8 caracteres</span> : texto.length > 800 ? <span className="small muted">{1000 - texto.length} caracteres más</span> : <span className="small muted chispin-atajo">Ctrl + Enter para mandar</span>}
          <button type="button" className="btn primary sm" onClick={proponer} disabled={mandando || texto.trim().length < 8}>
            <Icon name="spark" size={14} />{mandando ? 'Mandando…' : 'Proponer'}
          </button>
        </div>
      </div>}

      <div className="chispin-pestanas seg sm" role="group" aria-label="Filtrar ideas">
        <button type="button" aria-pressed={pestana === 'ranking'} className={pestana === 'ranking' ? 'on' : ''} onClick={() => setPestana('ranking')}>Ranking · {pendientes.length + enMarcha.length}</button>
        <button type="button" aria-pressed={pestana === 'hechas'} className={pestana === 'hechas' ? 'on' : ''} onClick={() => setPestana('hechas')}>Hechas · {hechas.length}</button>
        <button type="button" aria-pressed={pestana === 'mias'} className={pestana === 'mias' ? 'on' : ''} onClick={() => setPestana('mias')}>Mías · {mias.length}</button>
      </div>

      <div className="chispin-lista" ref={listaRef}>
        {pestana === 'ranking' && <>
          {(pendientes.length + enMarcha.length) > 0 && (
            <div className="chispin-ayuda-voto">
              <span className="chispin-ayuda-ic" aria-hidden="true"><svg viewBox="0 0 24 24" width={14} height={14}><path d="M12 5l7 9h-4.5v5h-5v-5H5z" fill="currentColor" /></svg></span>
              <span>{sinVotar > 0 ? <b>{sinVotar === 1 ? 'Tenés una idea para votar' : `Tenés ${sinVotar} ideas para votar`}</b> : <b>¡Ya votaste todas!</b>}</span>
            </div>
          )}
          {enMarcha.length > 0 && <div className="chispin-grupo"><span className="chispin-grupo-ic en_curso"><Icon name="settings" size={12} /></span>En marcha</div>}
          {enMarcha.map((i) => tarjeta(i))}
          {enMarcha.length > 0 && pendientes.length > 0 && <div className="chispin-grupo"><span className="chispin-grupo-ic"><Icon name="star" size={12} /></span>Para votar</div>}
          {pendientes.map((i, k) => tarjeta(i, k + 1))}
          {!pendientes.length && !enMarcha.length && <Vacio texto="No hay ideas pendientes. ¡Sé la primera persona en proponer algo!" />}
        </>}
        {pestana === 'hechas' && <>
          {fama.length > 0 && (
            <div className="chispin-fama">
              <span className="small"><b>Salón de la fama</b> · ideas hechas por persona</span>
              <div className="chispin-fama-lista">
                {fama.map(([u, n]) => (
                  <span key={u} className="chispin-fama-u" title={`${userOf(meta, u)?.name ?? 'Alguien'}: ${n} ${n === 1 ? 'idea hecha' : 'ideas hechas'}`}>
                    <UserAvatar id={u} size="sm" /><b>{n}</b>
                  </span>
                ))}
              </div>
            </div>
          )}
          {hechas.map((i) => tarjeta(i))}
          {!hechas.length && <Vacio texto="Todavía no se hizo ninguna. La primera va a tener papelitos 🎉" />}
          {noVan.length > 0 && <>
            <div className="chispin-grupo"><span className="chispin-grupo-ic descartada"><Icon name="x" size={12} /></span>No van (por ahora)</div>
            {noVan.map((i) => tarjeta(i))}
          </>}
        </>}
        {pestana === 'mias' && <>
          {mias.map((i) => tarjeta(i))}
          {!mias.length && <Vacio texto="Todavía no propusiste nada. Arriba se escribe 👆" />}
        </>}
      </div>
    </>
  );
}

function Vacio({ texto }: { texto: string }) {
  return <div className="chispin-vacio"><Icon name="spark" size={22} /><span>{texto}</span></div>;
}

const ESTADO_LABEL: Record<Idea['estado'], string> = { pendiente: 'Pendiente', en_curso: 'En marcha', hecha: 'Hecha', descartada: 'No va' };

function BotonVoto({ idea, cambiar, toast, chico }: { idea: Idea; cambiar: (i: Idea) => void; toast: (m: string, e?: boolean) => void; chico?: boolean }) {
  const { meta } = useMeta();
  const abierta = !meta.real_user && (idea.estado === 'pendiente' || idea.estado === 'en_curso');
  const [pop, setPop] = useState(false);
  const [votando, setVotando] = useState(false);
  const votar = async () => {
    if (!abierta || votando) return;
    setVotando(true);
    const v = !idea.votada;
    // Al toque en pantalla; después lo confirma el servidor.
    cambiar({ ...idea, votada: v, votos: idea.votos + (v ? 1 : -1) });
    if (v && !reducido()) { setPop(true); setTimeout(() => setPop(false), 450); }
    try {
      const actualizada = await http<Idea>(v ? 'PUT' : 'DELETE', `/ideas/${idea.id}/voto`);
      cambiar(actualizada);
      if (actualizada.votada) conFacha();
    } catch (e) { cambiar(idea); toast((e as Error).message, true); }
    finally { setVotando(false); }
  };
  return (
    <button type="button" className={`chispin-voto${idea.votada ? ' on' : ''}${chico ? ' chico' : ''}${pop ? ' pop' : ''}`} onClick={votar} disabled={!abierta} aria-disabled={votando || !abierta}
      aria-pressed={idea.votada} title={!abierta ? `${idea.votos} ${idea.votos === 1 ? 'voto' : 'votos'}` : idea.votada ? 'Sacar mi voto' : 'Votar esta idea'}
      aria-label={`${idea.votada ? 'Sacar mi voto' : 'Votar'} (${idea.votos} ${idea.votos === 1 ? 'voto' : 'votos'})`}>
      {idea.votada && abierta
        ? <svg viewBox="0 0 24 24" width={chico ? 12 : 15} height={chico ? 12 : 15} aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" /></svg>
        : <svg viewBox="0 0 24 24" width={chico ? 12 : 15} height={chico ? 12 : 15} aria-hidden="true"><path d="M12 5l7 9h-4.5v5h-5v-5H5z" fill="currentColor" /></svg>}
      {/* Que se lea que es un voto (pedido de Rodrigo): «Votar» / «Votaste» y el número; cerrada, solo cuántos votos tuvo. */}
      {chico
        ? <span className="chispin-voto-txt">{idea.votada ? 'Votaste' : 'Votar'} · <b>{idea.votos}</b></span>
        : <><b>{idea.votos}</b><span className="chispin-voto-txt">{!abierta ? (idea.votos === 1 ? 'voto' : 'votos') : idea.votada ? 'Votaste' : 'Votar'}</span></>}
    </button>
  );
}

function Tarjeta({ idea, puesto, admin, yo, resaltada, cambiar, quitar, festejo, toast }: {
  idea: Idea; puesto?: number; admin: boolean; yo: number; resaltada: boolean; cambiar: (i: Idea) => void; quitar: (id: number) => void;
  festejo: () => void; toast: (m: string, e?: boolean) => void;
}) {
  const { meta } = useMeta();
  const [editando, setEditando] = useState(false);
  const [texto, setTexto] = useState(idea.texto);
  const [marcar, setMarcar] = useState<Idea['estado'] | null>(null);
  const [respuesta, setRespuesta] = useState(idea.respuesta ?? '');
  const [ocupado, setOcupado] = useState(false);
  const autor = userOf(meta, idea.user_id);
  const quien = idea.user_id === yo ? 'Vos' : autor?.name.split(' ')[0] ?? 'Alguien';
  const otros = idea.votantes.filter((u) => u !== idea.user_id);
  const nueva = idea.estado === 'pendiente' && Date.now() - Date.parse(idea.created_at) < 3 * 86_400_000;

  const guardarTexto = async () => {
    setOcupado(true);
    try { cambiar(await http<Idea>('PATCH', `/ideas/${idea.id}`, { texto })); setEditando(false); }
    catch (e) { toast((e as Error).message, true); } finally { setOcupado(false); }
  };
  const borrar = async () => {
    if (!confirm('¿Borrar esta idea? Se pierden sus votos.')) return;
    try { await http('DELETE', `/ideas/${idea.id}`); quitar(idea.id); } catch (e) { toast((e as Error).message, true); }
  };
  const cambiarEstado = async (estado: Idea['estado']) => {
    setOcupado(true);
    try {
      const i = await http<Idea>('POST', `/ideas/${idea.id}/estado`, { estado, respuesta });
      cambiar(i); setMarcar(null);
      if (estado === 'hecha' && idea.estado !== 'hecha') { festejo(); toast(otros.length || idea.user_id !== yo ? '¡Hecha! Les avisé a quien la propuso y a los que la votaron 🎉' : '¡Hecha! 🎉'); }
      else if (estado !== idea.estado) toast(`Quedó «${ESTADO_LABEL[estado]}».`);
      else toast('Respuesta guardada.');
    } catch (e) { toast((e as Error).message, true); } finally { setOcupado(false); }
  };

  return (
    <article id={`chispin-idea-${idea.id}`} className={`chispin-idea ${idea.estado}${resaltada ? ' resaltada' : ''}`} style={{ '--i': puesto ?? 0 } as CSSProperties}>
      <BotonVoto idea={idea} cambiar={cambiar} toast={toast} />
      <div className="chispin-idea-cuerpo">
        {editando
          ? <div className="chispin-editar">
              <textarea className="input" rows={3} maxLength={1000} value={texto} onChange={(e) => setTexto(e.target.value)} autoFocus />
              <div className="chispin-acciones">
                <button type="button" className="btn sm" onClick={() => { setEditando(false); setTexto(idea.texto); }}>Cancelar</button>
                <button type="button" className="btn primary sm" onClick={guardarTexto} disabled={ocupado || texto.trim().length < 8}>Guardar</button>
              </div>
            </div>
          : <p className="chispin-idea-texto">
              {puesto && puesto <= 3 && idea.votos > 1 && <span className={`chispin-puesto p${puesto}`} title={`Puesto ${puesto} del ranking`}>{puesto === 1 ? '👑' : `#${puesto}`}</span>}
              {idea.texto}
            </p>}
        <div className="chispin-idea-meta">
          <UserAvatar id={idea.user_id} size="xs" />
          <span>{quien}</span>
          <span className="muted" title={fmtDate(idea.created_at, true)}>· {fmtRelative(idea.created_at, true)}</span>
          {nueva && <span className="chispin-chip nueva">Nueva</span>}
          {idea.estado !== 'pendiente' && <span className={`chispin-chip ${idea.estado}`}>{ESTADO_LABEL[idea.estado]}{idea.estado_at && idea.estado !== 'en_curso' ? ` el ${fmtDate(idea.estado_at)}` : ''}</span>}
          {otros.length > 0 && (
            <span className="chispin-votantes" title={`La votaron: ${otros.map((u) => userOf(meta, u)?.name ?? 'Alguien').join(', ')}`}>
              {otros.slice(0, 3).map((u) => <UserAvatar key={u} id={u} size="xs" />)}
              {otros.length > 3 && <span className="chispin-mas">+{otros.length - 3}</span>}
            </span>
          )}
          {/* Las acciones (marcar, responder, corregir, borrar) van en un menú de tres puntos al final de esta fila, para que no tapen
              el texto ni el voto (pedido de Rodrigo, 07/12). */}
          {!meta.real_user && !editando && !marcar && (admin || idea.puede_editar) && <MenuIdea items={[
            ...(admin && idea.estado === 'pendiente' ? [{ label: 'Poner en marcha', icon: 'settings', onClick: () => setMarcar('en_curso') }] : []),
            ...(admin && idea.estado !== 'hecha' ? [{ label: 'Marcar hecha', icon: 'check', positivo: true, onClick: () => setMarcar('hecha') }] : []),
            ...(admin && idea.estado !== 'descartada' && idea.estado !== 'hecha' ? [{ label: 'No va', icon: 'x', onClick: () => setMarcar('descartada') }] : []),
            ...(admin && idea.estado !== 'pendiente' ? [{ label: 'Volver a pendiente', icon: 'undo', onClick: () => setMarcar('pendiente') }] : []),
            ...(admin ? [{ label: idea.respuesta ? 'Cambiar respuesta' : 'Responder', icon: 'chat', onClick: () => setMarcar(idea.estado) }] : []),
            ...(idea.puede_editar ? [{ label: 'Corregir el texto', icon: 'edit', separa: admin, onClick: () => setEditando(true) }] : []),
            ...(idea.puede_editar ? [{ label: 'Borrar', icon: 'trash', danger: true, onClick: borrar }] : []),
          ]} />}
        </div>
        {idea.respuesta && !marcar && (
          <div className="chispin-respuesta">
            {idea.estado_por && <UserAvatar id={idea.estado_por} size="xs" />}
            <span><b>{idea.estado_por ? userOf(meta, idea.estado_por)?.name.split(' ')[0] ?? 'Admin' : 'Respuesta'}:</b> {idea.respuesta}</span>
          </div>
        )}
        {marcar && (
          <div className="chispin-editar">
            <textarea className="input" rows={2} maxLength={1000} value={respuesta} onChange={(e) => setRespuesta(e.target.value)} autoFocus
              placeholder={marcar === 'hecha' ? 'Contales qué se hizo y dónde está (opcional)' : marcar === 'descartada' ? '¿Por qué no va? (opcional, pero ayuda)' : 'Un comentario para el equipo (opcional)'} />
            <div className="chispin-acciones">
              <button type="button" className="btn sm" onClick={() => { setMarcar(null); setRespuesta(idea.respuesta ?? ''); }}>Cancelar</button>
              <button type="button" className={`btn sm ${marcar === 'descartada' ? 'danger' : 'primary'}`} onClick={() => cambiarEstado(marcar)} disabled={ocupado}>
                {marcar === idea.estado ? 'Guardar respuesta' : marcar === 'hecha' ? '¡Marcar hecha!' : marcar === 'en_curso' ? 'Poner en marcha' : marcar === 'descartada' ? 'No va' : 'Volver a pendiente'}
              </button>
            </div>
          </div>
        )}
      </div>
    </article>
  );
}

// Menú «⋯» de cada idea: abre las acciones en un desplegable flotante, así nada se superpone a la tarjeta.
type ItemMenu = { label: string; icon: string; danger?: boolean; positivo?: boolean; separa?: boolean; onClick: () => void };
function MenuIdea({ items }: { items: ItemMenu[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const { style } = useFloating(btn, pop, open, () => setOpen(false), 320);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { const t = e.target as Node; if (!ref.current?.contains(t) && !pop.current?.contains(t)) setOpen(false); };
    pop.current?.querySelector('button')?.focus({ preventScroll: true });
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);
  const teclado = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.stopPropagation();
      e.preventDefault();
      setOpen(false);
      btn.current?.focus({ preventScroll: true });
      return;
    }
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const botones = [...e.currentTarget.querySelectorAll('button')];
    const actual = botones.indexOf(document.activeElement as HTMLButtonElement);
    const destino = e.key === 'Home' ? 0 : e.key === 'End' ? botones.length - 1
      : (actual + (e.key === 'ArrowDown' ? 1 : -1) + botones.length) % botones.length;
    botones[destino]?.focus();
  };
  if (!items.length) return null;
  // Alineado por la derecha con el «⋯», para que no se salga del buzón.
  const r = open ? btn.current?.getBoundingClientRect() : undefined;
  const pos = r && 'left' in style ? { ...style, left: Math.max(8, r.right - 190) } : style;
  return (
    <span className="chispin-menu" ref={ref}>
      <button ref={btn} type="button" className={`chispin-menu-btn${open ? ' on' : ''}`} aria-label="Acciones de la idea" aria-haspopup="menu" aria-expanded={open}
        title="Acciones" onClick={() => setOpen(!open)}><Icon name="dots" size={16} /></button>
      {/* Va al body: la tarjeta tiene animación (transform) y un «fixed» adentro quedaría corrido. */}
      {open && createPortal(
        <div ref={pop} className="popover chispin-menu-pop" role="menu" aria-label="Acciones de la idea" onKeyDown={teclado} style={{ ...pos, width: 190, minWidth: 190 }}>
          {items.map((it) => (
            <button key={it.label} type="button" role="menuitem" tabIndex={-1}
              className={`opt${it.danger ? ' danger-text' : ''}${it.positivo ? ' positivo' : ''}${it.separa ? ' separa' : ''}`}
              onClick={() => { setOpen(false); btn.current?.focus({ preventScroll: true }); it.onClick(); }}><Icon name={it.icon} size={14} />{it.label}</button>
          ))}
        </div>,
        document.body,
      )}
    </span>
  );
}
