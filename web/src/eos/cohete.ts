// La animación de la nota de una reunión de EOS (docs/EOS.md): cuenta 3, 2, 1, despega y, según el promedio, no pasa del
// piso, llega a las nubes, queda en órbita o aluniza y planta la bandera del 10. Es un dibujo en un canvas, siempre con los mismos
// colores (es una escena, no una pantalla del Hub: no cambia con el tema). `t` son los segundos desde que empezó.
import { nivelNota, verNota } from '../../../src/eosReglas';

export const DURA = 16;        // hasta cuándo se mueve algo
export const SE_VE = 4.7;      // cuándo llega: recién ahí aparecen el número final y los motivos
const CUENTA = 1.5, SUBE = 3.2, AZUL = '#000085', VERDE = '#8cc63f', MARCA = [VERDE, '#ffc53d', '#ff7a1a', '#7fb2ff', '#fff'];
type G = CanvasRenderingContext2D;
type Rgb = [number, number, number];
const azar = (i: number, k = 1) => { const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return x - Math.floor(x); };
const lim = (x: number) => Math.max(0, Math.min(1, x));
const mezcla = (a: Rgb, b: Rgb, t: number) => a.map((v, i) => v + (b[i] - v) * t) as Rgb;
const rgb = (c: Rgb) => `rgb(${c.map(Math.round).join(',')})`;
// El cielo a cada altura: arriba y abajo de la pantalla.
const CIELO: Array<[number, Rgb, Rgb]> = [[0, [118, 186, 238], [216, 239, 255]], [1.3, [66, 132, 214], [168, 212, 250]], [2.5, [14, 22, 112], [84, 96, 200]], [3.6, [4, 4, 34], [14, 16, 82]]];
const circulo = (g: G, x: number, y: number, r: number) => { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); };
const ovalo = (g: G, x: number, y: number, rx: number, ry: number, giro = 0) => { g.beginPath(); g.ellipse(x, y, rx, ry, giro, 0, 7); g.fill(); };

function cohete(g: G, x: number, y: number, s: number, giro: number, llama: number, t: number) {
  g.save(); g.translate(x, y); g.rotate(giro); g.scale(s, s);
  if (llama) {
    const f = llama * (0.85 + 0.15 * Math.sin(t * 40));
    for (const [c, w, h] of [['#ff7a1a', 11, 46], ['#ffc53d', 7, 30], ['#fff3c4', 3.5, 16]] as const) {
      g.fillStyle = c; g.beginPath(); g.moveTo(-w, 0); g.quadraticCurveTo(-w * 0.7, h * f * 0.6, 0, h * f); g.quadraticCurveTo(w * 0.7, h * f * 0.6, w, 0); g.fill();
    }
  }
  g.fillStyle = AZUL; g.beginPath(); g.moveTo(-14, -26); g.quadraticCurveTo(-30, -10, -27, 8); g.lineTo(-12, -4); g.moveTo(14, -26); g.quadraticCurveTo(30, -10, 27, 8); g.lineTo(12, -4); g.fill();
  g.fillStyle = '#fff'; g.beginPath(); g.moveTo(0, -88); g.bezierCurveTo(22, -66, 20, -26, 12, 0); g.lineTo(-12, 0); g.bezierCurveTo(-20, -26, -22, -66, 0, -88); g.fill();
  g.save(); g.clip(); g.fillStyle = VERDE; g.fillRect(-30, -90, 60, 25); g.fillStyle = 'rgba(0,0,80,.1)'; g.fillRect(4, -90, 30, 92); g.restore();
  g.fillStyle = AZUL; circulo(g, 0, -46, 8.5); g.fillStyle = '#bfe3ff'; circulo(g, 0, -46, 5.5);
  g.restore();
}
function nube(g: G, x: number, y: number, s: number, c: string) {
  g.fillStyle = c; g.beginPath();
  for (const [a, b, r] of [[-34, 4, 18], [-12, -8, 25], [16, -4, 22], [38, 6, 15]]) { g.moveTo(x + (a + r) * s, y + b * s); g.arc(x + a * s, y + b * s, r * s, 0, 7); }
  g.rect(x - 34 * s, y + 3 * s, 72 * s, 18.5 * s); g.fill();
}
function estrellas(g: G, w: number, h: number, t: number, brillo: number, baja = 0) {
  for (let i = 0; i < 70; i++) {
    g.fillStyle = `rgba(255,255,255,${brillo * (0.35 + 0.5 * azar(i, 3) * (0.6 + 0.4 * Math.sin(t * 2 + i)))})`;
    circulo(g, azar(i) * w, (baja ? (azar(i, 2) * 1.4 + baja * 0.35) % 1.1 : azar(i, 2) * 0.8) * h, 0.6 + azar(i, 4) * 1.3);
  }
}

// f: segundos desde que llegó arriba.
function luna(g: G, w: number, h: number, t: number, f: number, s: number) {
  const q = lim((f - 0.35) / 0.9), cielo = g.createLinearGradient(0, 0, 0, h);
  cielo.addColorStop(0, '#04041c'); cielo.addColorStop(1, '#10124a'); g.fillStyle = cielo; g.fillRect(0, 0, w, h);
  estrellas(g, w, h, t, 1);
  const ex = w * 0.86, ey = h * 0.2, er = 24 * s;   // la Tierra, lejos
  g.save(); g.fillStyle = '#2f7fe0'; circulo(g, ex, ey, er); g.clip(); g.fillStyle = VERDE; ovalo(g, ex - er * 0.4, ey - er * 0.1, er * 0.45, er * 0.6, 0.4); ovalo(g, ex + er * 0.6, ey + er * 0.4, er * 0.4, er * 0.3); g.restore();
  const R = w * 1.1 + h;
  g.fillStyle = '#e8e6da'; circulo(g, w / 2, h * 0.78 + R, R);
  g.fillStyle = 'rgba(120,116,100,.25)'; for (const [a, b, r] of [[0.12, 0.93, 24], [0.3, 0.88, 13], [0.72, 0.95, 30], [0.9, 0.9, 12], [0.5, 0.97, 17]]) ovalo(g, w * a, h * b, r * s, r * 0.32 * s);
  for (let k = 0; k < 5; k++) {   // fuegos artificiales
    const p = f - 0.9 - k * 0.8;
    if (p < 0 || p > 1.7) continue;
    const cx = w * (0.14 + 0.72 * azar(k, 9)), cy = h * (0.16 + 0.24 * azar(k, 8));
    g.globalAlpha = 1 - p / 1.7;
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * 6.283, r = (1 - (1 - p / 1.7) ** 3) * 70 * s * (0.7 + 0.3 * azar(i, k + 5));
      g.fillStyle = MARCA[(k + (i % 2)) % 4]; circulo(g, cx + Math.cos(a) * r, cy + Math.sin(a) * r + p * p * 16, 2.3 * s);
    }
    g.globalAlpha = 1;
  }
  cohete(g, w * 0.4, h * 0.8 - (1 - q) * (1 - q) * h * 0.5, 1.05 * s, 0, q < 1 ? 1 - q * 0.5 : 0, t);
  const b = lim((f - 1.3) / 0.5), bx = w * 0.4 + 78 * s, by = h * 0.8;   // la bandera
  if (b) {
    g.strokeStyle = '#c9ccd8'; g.lineWidth = 3 * s; g.beginPath(); g.moveTo(bx, by); g.lineTo(bx, by - 74 * s * b); g.stroke();
    const o = Math.sin(t * 3) * 3 * s;
    g.fillStyle = VERDE; g.beginPath(); g.moveTo(bx, by - 74 * s * b); g.quadraticCurveTo(bx + 24 * s, by - 74 * s * b - o, bx + 50 * s * b, by - 72 * s * b + o); g.lineTo(bx + 50 * s * b, by - 40 * s * b + o); g.quadraticCurveTo(bx + 24 * s, by - 42 * s * b - o, bx, by - 42 * s * b); g.fill();
    if (b === 1) { g.fillStyle = AZUL; g.font = `600 ${20 * s}px Poppins,Arial`; g.textAlign = 'center'; g.fillText('10', bx + 25 * s, by - 50 * s + o * 0.3); }
  }
  if (f < 7) for (let i = 0; i < 110; i++) {   // papelitos
    const p = f - 0.5 - azar(i, 6) * 2.4, y = -12 + p * (70 + 60 * azar(i, 8)) * s;
    if (p < 0 || y > h) continue;
    g.save(); g.translate(azar(i, 7) * w + Math.sin(p * 2 + i) * 12, y); g.rotate(p * 4 + i); g.fillStyle = MARCA[i % 5]; g.fillRect(-4, -2.5, 8, 5); g.restore();
  }
  const fogonazo = 1 - lim((f - 0.35) / 0.5);
  if (fogonazo) { g.fillStyle = `rgba(255,255,255,${fogonazo})`; g.fillRect(0, 0, w, h); }
}

function vuelo(g: G, w: number, h: number, t: number, nivel: number, u: number, f: number, alto: number, techo: number, s: number) {
  let i = 0; while (i < CIELO.length - 2 && alto > CIELO[i + 1][0]) i++;
  const k = lim((alto - CIELO[i][0]) / (CIELO[i + 1][0] - CIELO[i][0])), gris = nivel ? 0 : lim(f / 1.2) * 0.75, cielo = g.createLinearGradient(0, 0, 0, h);
  cielo.addColorStop(0, rgb(mezcla(mezcla(CIELO[i][1], CIELO[i + 1][1], k), [120, 132, 150], gris))); cielo.addColorStop(1, rgb(mezcla(mezcla(CIELO[i][2], CIELO[i + 1][2], k), [196, 202, 212], gris)));
  g.fillStyle = cielo; g.fillRect(0, 0, w, h);
  const Y = (q: number) => h * 0.8 - (q - alto) * h, noche = lim((alto - 1.9) / 1.2);
  if (noche) estrellas(g, w, h, t, noche, alto);
  if (nivel === 1) { const y = Y(techo + 0.52); g.fillStyle = 'rgba(255,226,130,.35)'; circulo(g, w * 0.84, y, 40 * s); g.fillStyle = '#ffd75e'; circulo(g, w * 0.84, y, 26 * s); }
  for (let j = 0; j < 15; j++) nube(g, (((azar(j, 13) * 1.3 + t * 0.012 * (1 + azar(j, 14))) % 1.3) - 0.15) * w, Y(0.5 + azar(j, 11) * 1.9), (0.6 + azar(j, 12) * 0.9) * s, j % 3 ? '#fff' : '#e4f1fc');
  if (Y(0) < h + 200) {   // el piso y la torre
    g.fillStyle = '#6fae3a'; ovalo(g, w * 0.2, Y(0) + 70 * s, w * 0.6, 80 * s); g.fillStyle = VERDE; ovalo(g, w * 0.75, Y(0) + 75 * s, w * 0.7, 85 * s); g.fillRect(0, Y(0) + 40 * s, w, h);
    g.fillStyle = '#4b4f6b'; g.fillRect(w / 2 - 46 * s, Y(0), 92 * s, 8 * s); g.fillRect(w / 2 + 39 * s, Y(0) - 84 * s, 7 * s, 86 * s); g.fillRect(w / 2 + 20 * s, Y(0) - 70 * s, 28 * s, 4 * s);
  }
  if (nivel === 2) {   // la Tierra, abajo
    const p = lim(alto - 2.6), R = w * 0.9 + h * 0.4, cy = h * 1.02 + R - p * h * 0.2;
    g.strokeStyle = 'rgba(127,178,255,.35)'; g.lineWidth = 14 * s; g.beginPath(); g.arc(w / 2, cy, R + 7 * s, 0, 7); g.stroke();
    g.save(); g.fillStyle = '#1f63c9'; circulo(g, w / 2, cy, R); g.clip(); g.fillStyle = VERDE;
    for (const [a, b, r] of [[0.1, 0.98, 60], [0.42, 1.02, 80], [0.8, 0.97, 70]]) ovalo(g, (((a + t * 0.012) % 1.3) - 0.1) * w, h * b, r * s, r * 0.28 * s);
    g.restore();
  }
  let x = w / 2, y = h * 0.8, giro = 0, llama = t > CUENTA - 0.5 ? 1 : 0;
  if (nivel) {
    y = h * 0.8 - lim(u * 3) * h * 0.02; x = w / 2 + Math.sin(t * 22) * (1 - lim(t - CUENTA)) * 1.6 * llama;
    if (nivel === 1) { giro = lim(f / 1.4) * 0.22 + Math.sin(t * 1.3) * 0.03; y = h * 0.8 - lim(u * 2) * h * 0.06 + Math.sin(t * 1.7) * 5 * s; }
    if (nivel === 2) {
      const q = lim(f / 2.2), p = q * q * (3 - 2 * q); giro = p * 1.25; x = w / 2 + p * Math.sin(t * 0.35) * w * 0.1; y = h * 0.78 - p * h * 0.12 + Math.sin(t * 1.2) * 4 * s;
      if (p) { g.strokeStyle = `rgba(255,255,255,${0.4 * p})`; g.setLineDash([3, 8]); g.lineWidth = 2; g.beginPath(); g.ellipse(w / 2, h * 1.5, w * 0.75, h * 0.9, 0, Math.PI, 0); g.stroke(); g.setLineDash([]); }
    }
    if (u < 1 && u > 0) for (let j = 0; j < 16; j++) {   // las rayas de la velocidad
      const lx = azar(j, 21) * w, ly = (((azar(j, 22) + t * 1.6) % 1.2) - 0.1) * h;
      g.strokeStyle = `rgba(255,255,255,${0.35 * Math.sin(u * 3.14)})`; g.lineWidth = 2; g.beginPath(); g.moveTo(lx, ly); g.lineTo(lx, ly + 36 * s); g.stroke();
    }
  } else {   // salta, tose humo y vuelve al piso
    y = h * 0.8 - Math.sin(lim(u / 0.75) * Math.PI) * h * 0.13; x = w / 2 + (u < 0.75 && t > CUENTA - 0.5 ? Math.sin(t * 34) * 2.5 : 0); giro = lim((u - 0.35) / 0.4) * 0.16; llama = u < 0.55 && t > CUENTA - 0.5 ? 1 - u : 0;
    for (let j = 0; j < 16; j++) {
      const q = t - CUENTA - j * 0.16;
      if (q < 0) continue;
      const p = f > 6 ? 0.5 : (q % 2.2) / 2.2;
      g.fillStyle = `rgba(90,94,112,${0.42 * (1 - p)})`; circulo(g, x + (azar(j, 31) - 0.5) * 90 * s * (0.4 + p), h * 0.79 - p * 60 * s * azar(j, 32), (9 + 22 * p) * s);
    }
  }
  cohete(g, x, y, (nivel === 2 ? 0.95 : 1.05) * s, giro, llama * (nivel && f > 1 ? 0.6 : 1), t);
  if (!nivel && f > 0.4) {   // la nube que le llueve encima
    const q = lim((f - 0.4) / 0.9), nx = w / 2 - (1 - q) * w * 0.5;
    g.strokeStyle = 'rgba(70,110,190,.75)'; g.lineWidth = 2; g.globalAlpha = q;
    for (let j = 0; j < 18; j++) { const lx = nx + (azar(j, 42) - 0.5) * 110 * s, ly = h * 0.46 + ((azar(j, 41) + t * 1.5) % 1) * h * 0.32; g.beginPath(); g.moveTo(lx, ly); g.lineTo(lx - 3, ly + 10 * s); g.stroke(); }
    g.globalAlpha = 1; nube(g, nx, h * 0.42, 1.25 * s, '#7d8498');
  }
}

export function dibujar(c: HTMLCanvasElement, nota: number, t: number) {
  const d = Math.min(2, devicePixelRatio || 1), w = c.clientWidth, h = c.clientHeight, g = c.getContext('2d');
  if (!w || !g) return;
  if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); }
  g.setTransform(d, 0, 0, d, 0, 0);
  const nivel = nivelNota(nota), u = lim((t - CUENTA) / SUBE), f = Math.max(0, t - CUENTA - SUBE), s = h / 330, techo = [0, 1.25 + (nota - 7) * 0.3, 3.6, 3.9][nivel], alto = techo * u * u * (3 - 2 * u), enLuna = nivel === 3 && f > 0.35;
  if (enLuna) luna(g, w, h, t, f, s); else vuelo(g, w, h, t, nivel, u, f, alto, techo, s);
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = enLuna || alto > 0.8 ? '#fff' : AZUL;
  if (t < CUENTA) {
    const q = (t / CUENTA) * 3, k = q % 1;
    g.globalAlpha = 1 - k * 0.7; g.font = `600 ${(120 - 40 * k) * s}px Poppins,Arial`; g.fillText(String(3 - Math.floor(q)), w / 2, h * 0.27);
  } else if (!enLuna || f > 0.8) {
    const fijo = u === 1, rebote = fijo ? 1 + 0.18 * Math.exp(-f * 5) * Math.cos(f * 14) : 1;
    g.font = `600 ${84 * s * rebote}px Poppins,Arial`; g.fillText(verNota(fijo ? nota : Math.floor(nota * (1 - (1 - u) ** 2) * 10) / 10), w / 2, h * 0.2);
  }
  g.globalAlpha = 1; g.textBaseline = 'alphabetic';
}
