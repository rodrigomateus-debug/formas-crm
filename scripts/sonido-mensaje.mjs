// El sonido de «te llegó un mensaje» (web/src/sonidoMensajes.ts), hecho por código: es propio, no hay licencia que cuidar.
// Dos notas cortas y suaves, como una marimba. Para rehacerlo: node scripts/sonido-mensaje.mjs mensaje.wav, y después
// ffmpeg -i mensaje.wav -ac 1 -b:a 64k web/src/sonidos/mensaje.mp3
import { writeFileSync } from 'node:fs';

const HZ = 44100;
const VARIANTES = {
  mensaje: { dura: 0.62, notas: [[0, 659.26, 0.8], [0.11, 987.77, 1]] },   // mi y si: sube
  gota: { dura: 0.45, notas: [[0, 880, 1]] },                              // una sola nota
  campanita: { dura: 0.8, notas: [[0, 1046.5, 0.8], [0.09, 1318.5, 0.8], [0.18, 1568, 1]] },
};
const [salida = 'mensaje.wav', cual = 'mensaje'] = process.argv.slice(2);
const { dura, notas } = VARIANTES[cual];

const n = Math.round(HZ * dura), onda = new Float64Array(n);
for (const [cuando, hz, fuerza] of notas) {
  for (let i = Math.round(cuando * HZ); i < n; i++) {
    const t = i / HZ - cuando, w = 2 * Math.PI * hz * t;
    const nota = Math.sin(w) * Math.exp(-t * 9) + 0.22 * Math.sin(3.93 * w) * Math.exp(-t * 38) + 0.12 * Math.sin(2 * w) * Math.exp(-t * 16);
    onda[i] += fuerza * nota * Math.min(1, t / 0.004);   // 4 ms de entrada, para que no haga «clic»
  }
}
const pico = onda.reduce((m, x) => Math.max(m, Math.abs(x)), 0), fin = Math.round(0.06 * HZ);
const wav = Buffer.alloc(44 + n * 2);
wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(HZ, 24); wav.writeUInt32LE(HZ * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(n * 2, 40);
for (let i = 0; i < n; i++) wav.writeInt16LE(Math.round((onda[i] / pico) * 0.5 * Math.min(1, (n - i) / fin) * 32767), 44 + i * 2);
writeFileSync(salida, wav);
