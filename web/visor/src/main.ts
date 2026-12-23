import { EMPRESA } from '../../../src/empresa';
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import './estilo.css';

// Visor de Documentos (src/worker/documentos.ts, docs/DOCUMENTOS.md): lo que ve el cliente en /d/<token>.
// Muestra el PDF página por página (PDF.js) y mide cuál está a la vista y cuánto tiempo:
// - Página actual: la que ocupa más lugar en la pantalla, si cubre más de la mitad de la pantalla o de sí misma.
// - Solo cuenta con la pestaña visible y alguien del otro lado (se pausa a los 3 minutos sin mover nada).
// - Cada 5 s manda lo acumulado; al ocultar o cerrar la pestaña, un último envío con sendBeacon.

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const TOKEN = location.pathname.split('/')[2] ?? '';
const BASE = `/d/${TOKEN}`;
const INACTIVO_MS = 3 * 60_000;
const ENVIO_MS = 5_000;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

interface Info { nombre: string; paginas: number | null; pide_email: boolean; permite_descarga: boolean; para: string | null; fondo?: boolean; comercial: { nombre: string; email: string } | null }

let visita = '';
let total = 0;
let actual = 0;
let ultimaActividad = Date.now();
let pendiente: Record<number, number> = {};
let actualEnviada = 0;
let mail: string | null = null;
let puedeDescargar = false;

async function pedir<T>(metodo: string, ruta: string, cuerpo?: unknown): Promise<T> {
  const res = await fetch(`${BASE}${ruta}`, { method: metodo, headers: cuerpo ? { 'content-type': 'application/json' } : {}, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw Object.assign(new Error(data.error ?? 'No se pudo abrir el documento.'), { status: res.status, data });
  return data as T;
}

function mensaje(texto: string) {
  const p = $('principal');
  p.innerHTML = '';
  const d = document.createElement('div');
  d.className = 'estado';
  d.textContent = texto;
  p.appendChild(d);
}

const claveMail = `formas-doc-mail-${TOKEN}`;
const guardado = () => { try { return localStorage.getItem(claveMail); } catch { return null; } };
const guardar = (m: string) => { try { localStorage.setItem(claveMail, m); } catch { /* sin almacenamiento */ } };

// Enlace personal abierto por primera vez en este equipo: «¿Sos vos?». «Soy yo» no pide nada más (y no se vuelve a preguntar
// acá); «Me lo reenviaron» pide el mail, para que la visita quede a nombre de quien lo está leyendo.
const claveYo = `formas-doc-yo-${TOKEN}`;
const esYo = () => { try { return localStorage.getItem(claveYo) === '1'; } catch { return false; } };
function preguntarQuien(info: Info): Promise<'yo' | 'otro'> {
  return new Promise((resolve) => {
    const p = $('principal');
    p.innerHTML = '';
    const f = document.createElement('div');
    f.className = 'entrada';
    f.innerHTML = `<h1></h1><p>Este documento se compartió con <b class="para"></b>.</p>
      <button type="button" class="boton" data-r="yo">Soy yo</button>
      <button type="button" class="boton secundario" data-r="otro">Me lo reenviaron</button>`;
    f.querySelector('h1')!.textContent = info.nombre;
    f.querySelector('.para')!.textContent = info.para ?? '';
    f.querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.r === 'yo') { try { localStorage.setItem(claveYo, '1'); } catch { /* sin almacenamiento */ } }
      resolve(b.dataset.r as 'yo' | 'otro');
    }));
    p.appendChild(f);
  });
}

function pedirMail(info: Info): Promise<string> {
  return new Promise((resolve) => {
    const p = $('principal');
    p.innerHTML = '';
    const f = document.createElement('form');
    f.className = 'entrada';
    f.innerHTML = `<h1></h1><p>Para ver el documento, escribí tu mail.</p>
      <input type="email" required autocomplete="email" placeholder="tu@empresa.com" aria-label="Tu mail" />
      <button type="submit" class="boton">Ver el documento</button><p class="error" hidden></p>`;
    f.querySelector('h1')!.textContent = info.nombre;
    const input = f.querySelector('input')!;
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const m = input.value.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(m)) { const err = f.querySelector<HTMLElement>('.error')!; err.textContent = 'Ese mail no parece válido.'; err.hidden = false; return; }
      guardar(m);
      resolve(m);
    });
    p.appendChild(f);
    input.focus();
  });
}

async function nuevaVisita() {
  visita = (await pedir<{ visita: string }>('POST', '/visita', { email: mail ?? undefined })).visita;
  if (puedeDescargar) {
    const d = $<HTMLAnchorElement>('descargar');
    d.href = `${BASE}/pdf?descargar=1&visita=${visita}`;
    d.hidden = false;
  }
}

// ---------- Envío de señales ----------

function cuerpoSenal() {
  const paginas = pendiente;
  pendiente = {};
  actualEnviada = actual;
  return JSON.stringify({ visita, actual: actual || undefined, paginas, total: total || undefined });
}
const hayAlgo = () => Object.keys(pendiente).length > 0 || actual !== actualEnviada;

async function enviar() {
  if (!visita || !hayAlgo()) return;
  const guardadas = { ...pendiente };
  const cuerpo = cuerpoSenal();
  try {
    const res = await fetch(`${BASE}/senal`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: cuerpo, keepalive: true });
    if (res.status === 409) {
      // La visita anterior terminó (30 minutos sin señales): empieza otra y se reenvía lo de recién.
      await nuevaVisita();
      for (const [p, ms] of Object.entries(guardadas)) pendiente[Number(p)] = (pendiente[Number(p)] ?? 0) + ms;
      actualEnviada = 0;
    }
  } catch {
    // Sin conexión: se vuelve a sumar para el próximo envío.
    for (const [p, ms] of Object.entries(guardadas)) pendiente[Number(p)] = (pendiente[Number(p)] ?? 0) + ms;
  }
}
function enviarAlSalir() {
  if (!visita || !hayAlgo()) return;
  const cuerpo = cuerpoSenal();
  if (!navigator.sendBeacon?.(`${BASE}/senal`, new Blob([cuerpo], { type: 'text/plain' }))) {
    fetch(`${BASE}/senal`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: cuerpo, keepalive: true }).catch(() => undefined);
  }
}

// ---------- Medición ----------

const visible = new Map<number, number>();   // página → alto a la vista (px)

function medir(paginas: HTMLElement[]) {
  const io = new IntersectionObserver((entradas) => {
    for (const e of entradas) visible.set(Number((e.target as HTMLElement).dataset.pagina), e.isIntersecting ? e.intersectionRect.height : 0);
  }, { threshold: Array.from({ length: 21 }, (_, i) => i / 20) });
  paginas.forEach((p) => io.observe(p));

  for (const ev of ['scroll', 'mousemove', 'touchstart', 'keydown', 'wheel', 'pointerdown']) {
    window.addEventListener(ev, () => { ultimaActividad = Date.now(); }, { passive: true });
  }
  let ultimo = Date.now();
  setInterval(() => {
    const ahora = Date.now();
    const paso = Math.min(ahora - ultimo, 2_000);
    ultimo = ahora;
    let mejor = 0; let alto = 0;
    for (const [p, h] of visible) if (h > alto) { alto = h; mejor = p; }
    if (!mejor) return;
    const pag = paginas[mejor - 1];
    const cubre = alto / Math.min(window.innerHeight, pag.getBoundingClientRect().height || window.innerHeight);
    if (cubre <= 0.5) return;
    if (mejor !== actual) { actual = mejor; $('pagina').textContent = `Página ${actual} de ${total}`; }
    if (document.visibilityState !== 'visible' || ahora - ultimaActividad > INACTIVO_MS) return;
    pendiente[actual] = (pendiente[actual] ?? 0) + paso;
  }, 1_000);
  setInterval(() => { void enviar(); }, ENVIO_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') enviarAlSalir(); else ultimaActividad = Date.now(); });
  window.addEventListener('pagehide', enviarAlSalir);
}

// ---------- Render ----------

async function mostrar() {
  const pdf = await pdfjs.getDocument({ url: `${BASE}/pdf`, isEvalSupported: false }).promise;
  total = pdf.numPages;
  const p = $('principal');
  p.innerHTML = '';
  const primera = await pdf.getPage(1);
  const v1 = primera.getViewport({ scale: 1 });
  const paginas: HTMLElement[] = [];
  for (let n = 1; n <= total; n++) {
    const div = document.createElement('div');
    div.className = 'hoja';
    div.dataset.pagina = String(n);
    div.style.aspectRatio = `${v1.width} / ${v1.height}`;
    div.setAttribute('aria-label', `Página ${n} de ${total}`);
    p.appendChild(div);
    paginas.push(div);
  }
  const hechas = new Set<number>();
  const dibujar = async (n: number) => {
    if (hechas.has(n)) return;
    hechas.add(n);
    const page = n === 1 ? primera : await pdf.getPage(n);
    const div = paginas[n - 1];
    const base = page.getViewport({ scale: 1 });
    div.style.aspectRatio = `${base.width} / ${base.height}`;
    const ancho = div.clientWidth || Math.min(window.innerWidth, 960);
    const escala = (ancho / base.width) * Math.min(window.devicePixelRatio || 1, 2);
    const vp = page.getViewport({ scale: escala });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(vp.width);
    canvas.height = Math.floor(vp.height);
    div.appendChild(canvas);
    await page.render({ canvasContext: canvas.getContext('2d')!, viewport: vp }).promise;
    botonMeGusta(div, n, canvas);
  };
  const cerca = new IntersectionObserver((entradas) => {
    for (const e of entradas) if (e.isIntersecting) void dibujar(Number((e.target as HTMLElement).dataset.pagina));
  }, { rootMargin: '150% 0px' });
  paginas.forEach((d) => cerca.observe(d));
  $('pie').hidden = false;
  $('pagina').textContent = `Página 1 de ${total}`;
  medir(paginas);
  // /d/<token>#pagina-7 (el enlace que recibe el comercial desde «Me gustó esto»): abre en esa página.
  const ir = Number(/^#pagina-(\d+)$/.exec(location.hash)?.[1]);
  if (ir >= 1 && ir <= total) paginas[ir - 1].scrollIntoView();
}

// ---------- «Me gustó esto» (src/worker/documentos.ts) ----------
// En cada página, un botón: manda la página como imagen y abre para mandársela al comercial por WhatsApp o mail, con un
// enlace que muestra esa página. Queda registrado en el Hub (reporte del documento y aviso al comercial).

interface MeGusta { id: string; url: string; pagina: number; comercial: { nombre: string; email: string; whatsapp: string | null } | null }
const meGustas = new Map<number, MeGusta>();
const CORAZON = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 20.5s-7.5-4.6-9.3-9.2C1.4 8 3.4 4.5 6.9 4.5c2 0 3.5 1.1 4.3 2.6h1.6c.8-1.5 2.3-2.6 4.3-2.6 3.5 0 5.5 3.5 4.2 6.8-1.8 4.6-9.3 9.2-9.3 9.2z"/></svg>';

function botonMeGusta(div: HTMLElement, n: number, canvas: HTMLCanvasElement) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'megusta';
  b.innerHTML = `${CORAZON}<span>Me gustó esto</span>`;
  b.setAttribute('aria-label', `Me gustó la página ${n}: mandársela a tu comercial`);
  b.addEventListener('click', () => { void meGusta(n, canvas, b); });
  div.appendChild(b);
}

// La página como JPG de hasta 900 px de ancho (para la vista previa de WhatsApp y el reporte).
function imagenDe(canvas: HTMLCanvasElement): Promise<Blob | null> {
  const ancho = Math.min(canvas.width, 900);
  const c = document.createElement('canvas');
  c.width = ancho;
  c.height = Math.round(canvas.height * (ancho / canvas.width));
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(canvas, 0, 0, c.width, c.height);
  return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.82));
}

async function meGusta(n: number, canvas: HTMLCanvasElement, b: HTMLButtonElement) {
  let g = meGustas.get(n);
  if (!g) {
    b.disabled = true;
    try {
      const fd = new FormData();
      fd.append('visita', visita);
      fd.append('pagina', String(n));
      const img = await imagenDe(canvas).catch(() => null);
      if (img) fd.append('imagen', img, `pagina-${n}.jpg`);
      const res = await fetch(`${BASE}/megusta`, { method: 'POST', body: fd });
      if (!res.ok) throw new Error();
      g = (await res.json()) as MeGusta;
      meGustas.set(n, g);
      b.classList.add('marcado');
      b.querySelector('span')!.textContent = 'Te gustó';
    } catch {
      b.disabled = false;
      aviso('No se pudo guardar. Probá de nuevo.');
      return;
    }
    b.disabled = false;
  }
  compartir(g, canvas);
}

function aviso(texto: string) {
  const t = document.createElement('div');
  t.className = 'aviso';
  t.textContent = texto;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 3500);
}

const canal = (g: MeGusta, c: 'whatsapp' | 'mail' | 'compartir') => {
  const cuerpo = JSON.stringify({ canal: c });
  if (!navigator.sendBeacon?.(`${BASE}/megusta/${g.id}/canal`, new Blob([cuerpo], { type: 'text/plain' }))) {
    fetch(`${BASE}/megusta/${g.id}/canal`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: cuerpo, keepalive: true }).catch(() => undefined);
  }
};

// La hoja para mandarlo: WhatsApp directo al comercial (si tiene el número cargado), mail y, en el celular, compartir
// con la imagen adjunta.
function compartir(g: MeGusta, canvas: HTMLCanvasElement) {
  document.querySelector('.compartir')?.remove();
  const nombreDoc = $('titulo').textContent ?? 'el catálogo';
  const c = g.comercial;
  const primer = c?.nombre.split(' ')[0] ?? '';
  const texto = `Hola${primer ? ` ${primer}` : ''}! Me gustó esto del catálogo «${nombreDoc}» (pág. ${g.pagina}): ${g.url}`;
  const fondo = document.createElement('div');
  fondo.className = 'compartir';
  fondo.setAttribute('role', 'dialog');
  fondo.setAttribute('aria-modal', 'true');
  fondo.setAttribute('aria-labelledby', 'compartir-titulo');
  fondo.innerHTML = `<div class="compartir-caja">
      <button type="button" class="cerrar" aria-label="Cerrar">×</button>
      <img alt="" />
      <h2 id="compartir-titulo"></h2>
      <p class="sub"></p>
      <div class="acciones">
        <a class="boton wa" target="_blank" rel="noopener">WhatsApp</a>
        <a class="boton mail">Mail</a>
        <button type="button" class="boton otro" hidden>Más opciones</button>
      </div>
      <button type="button" class="copiar">Copiar el enlace</button>
    </div>`;
  const q = <T extends HTMLElement>(sel: string) => fondo.querySelector(sel) as T;
  q<HTMLImageElement>('img').src = canvas.toDataURL('image/jpeg', 0.6);
  q('h2').textContent = c ? `Mandáselo a ${primer || c.nombre}` : 'Mandáselo a tu comercial';
  q('.sub').textContent = c ? `${c.nombre}, tu comercial en ${EMPRESA.nombre}, va a ver la página ${g.pagina} que te gustó.` : `Con el enlace se ve la página ${g.pagina} que te gustó.`;
  const wa = q<HTMLAnchorElement>('.wa');
  wa.href = `https://wa.me/${c?.whatsapp ?? ''}?text=${encodeURIComponent(texto)}`;
  wa.addEventListener('click', () => canal(g, 'whatsapp'));
  const mail = q<HTMLAnchorElement>('.mail');
  mail.href = `mailto:${c?.email ?? ''}?subject=${encodeURIComponent(`Me gustó esto: «${nombreDoc}», pág. ${g.pagina}`)}&body=${encodeURIComponent(texto)}`;
  mail.addEventListener('click', () => canal(g, 'mail'));
  // Compartir del sistema (celular): con la imagen adjunta, a quien elija.
  const otro = q<HTMLButtonElement>('.otro');
  if (navigator.share) {
    otro.hidden = false;
    otro.addEventListener('click', async () => {
      const blob = await imagenDe(canvas).catch(() => null);
      const archivo = blob ? new File([blob], `pagina-${g.pagina}.jpg`, { type: 'image/jpeg' }) : null;
      const datos: ShareData = { title: `Me gustó esto: pág. ${g.pagina}`, text: texto };
      if (archivo && navigator.canShare?.({ files: [archivo] })) datos.files = [archivo];
      try { await navigator.share(datos); canal(g, 'compartir'); } catch { /* lo canceló */ }
    });
  }
  q('.copiar').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(g.url); aviso('Enlace copiado.'); } catch { window.prompt('Copiá el enlace:', g.url); }
  });
  const cerrar = () => { fondo.remove(); document.removeEventListener('keydown', esc); };
  const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') cerrar(); };
  document.addEventListener('keydown', esc);
  q('.cerrar').addEventListener('click', cerrar);
  fondo.addEventListener('click', (e) => { if (e.target === fondo) cerrar(); });
  document.body.appendChild(fondo);
  wa.focus();
}

// Mientras se pide el mail (o «¿Sos vos?»), atrás se ve la tapa grande y desenfocada, para que se note que el documento es
// genuino. Es la miniatura de 40 px (/fondo), así que no se puede leer: el PDF recién se sirve después del mail.
function fondo(mostrar: boolean) {
  document.querySelector('.fondo-tapa')?.remove();
  if (!mostrar) return;
  const f = document.createElement('div');
  f.className = 'fondo-tapa';
  f.setAttribute('aria-hidden', 'true');
  for (const clase of ['lavado', 'hoja-borrosa']) {
    const img = new Image();
    img.alt = '';
    img.className = clase;
    img.onload = () => f.classList.add('lista');
    img.src = `${BASE}/fondo`;
    f.appendChild(img);
  }
  document.body.insertBefore(f, document.body.firstChild);
}

async function arrancar() {
  if (!/^[A-Za-z0-9]{10,40}$/.test(TOKEN)) { mensaje('Este enlace no existe.'); return; }
  let info: Info;
  try { info = await pedir<Info>('GET', '/info'); } catch (e) { mensaje((e as Error).message); return; }
  document.title = `${info.nombre} · ${EMPRESA.nombreCompleto}`;
  $('titulo').textContent = info.nombre;
  if (info.comercial) {
    const c = $('comercial');
    c.textContent = `${info.comercial.nombre} · `;
    const a = document.createElement('a');
    a.href = `mailto:${info.comercial.email}`;
    a.textContent = info.comercial.email;
    c.appendChild(a);
  }
  puedeDescargar = info.permite_descarga;
  const pregunta = !guardado() && (info.pide_email || (!!info.para && !esYo()));
  fondo(pregunta && !!info.fondo);
  if (info.pide_email) mail = guardado() ?? await pedirMail(info);
  else if (info.para && !esYo()) mail = guardado() ?? ((await preguntarQuien(info)) === 'otro' ? await pedirMail(info) : null);
  fondo(false);
  mensaje('Cargando…');
  try {
    await nuevaVisita();
    await mostrar();
  } catch (e) {
    mensaje((e as Error).message || 'No se pudo abrir el documento.');
  }
}

void arrancar();
