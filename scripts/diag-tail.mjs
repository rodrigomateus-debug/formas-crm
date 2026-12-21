// Temporal: lee el tail del Worker y muestra solo las corridas programadas (cron, resultado, excepciones), sin datos.
import { spawn } from 'node:child_process';
const limpiar = (s) => String(s).replace(/[\w.+-]+@[\w.-]+/g, '<mail>').replace(/\d{6,}/g, '<n>').slice(0, 300);
const p = spawn('npx', ['wrangler', 'tail', 'formas-crm', '--format', 'json'], { stdio: ['ignore', 'pipe', 'pipe'] });
let raw = '';
p.stdout.on('data', (d) => { raw += d; });
p.stderr.on('data', (d) => { const s = String(d); if (!/punycode|trace-deprecation/.test(s)) console.log('STDERR', limpiar(s)); });
setTimeout(() => {
  p.kill();
  // Cada evento es un objeto JSON; se separan contando llaves.
  const evs = []; let depth = 0, start = -1, inStr = false, esc = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true; else if (ch === '{') { if (depth++ === 0) start = i; } else if (ch === '}') { if (--depth === 0) { try { evs.push(JSON.parse(raw.slice(start, i + 1))); } catch {} } }
  }
  console.log('eventos', evs.length, 'bytes', raw.length);
  for (const e of evs) {
    const cron = e.event?.cron;
    if (!cron) continue;
    console.log(new Date(e.eventTimestamp).toISOString(), cron, 'outcome=' + e.outcome, 'logs=' + (e.logs?.length ?? 0), 'exc=' + (e.exceptions?.length ?? 0));
    for (const x of e.exceptions ?? []) console.log('  EXC', x.name, limpiar(x.message));
    for (const l of e.logs ?? []) if (l.level !== 'log' && l.level !== 'info') console.log('  LOG', l.level, limpiar((l.message ?? []).join(' ')));
  }
  const outs = {}; for (const e of evs) outs[e.outcome] = (outs[e.outcome] ?? 0) + 1; console.log('outcomes', JSON.stringify(outs));
  process.exit(0);
}, Number(process.env.MINUTOS ?? 14) * 60_000);
