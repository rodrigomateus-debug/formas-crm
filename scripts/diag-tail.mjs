// Temporal: lee el tail del Worker y muestra solo las corridas programadas (cron, resultado, excepciones), sin datos.
import { spawn } from 'node:child_process';
const limpiar = (s) => String(s).replace(/[\w.+-]+@[\w.-]+/g, '<mail>').replace(/\d{6,}/g, '<n>').slice(0, 300);
const p = spawn('npx', ['wrangler', 'tail', 'formas-crm', '--format', 'json'], { stdio: ['ignore', 'pipe', 'inherit'] });
let buf = '';
p.stdout.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n}\n')) >= 0 || (i = buf.indexOf('}\n{')) >= 0) {
    const txt = buf.slice(0, i + 1); buf = buf.slice(i + 2);
    try {
      const e = JSON.parse(txt);
      if (e.event?.cron || e.eventType === 'scheduled') {
        console.log(new Date(e.eventTimestamp).toISOString(), e.event?.cron, 'outcome=' + e.outcome, 'cpu=' + (e.cpuTime ?? ''), 'wall=' + (e.wallTime ?? ''), 'logs=' + (e.logs?.length ?? 0));
        for (const x of e.exceptions ?? []) console.log('  EXC', x.name, limpiar(x.message));
        for (const l of e.logs ?? []) if (l.level === 'error' || l.level === 'warn') console.log('  LOG', l.level, limpiar(l.message?.join(' ')));
      }
    } catch { /* fragmento */ }
  }
});
setTimeout(() => { p.kill(); process.exit(0); }, Number(process.env.MINUTOS ?? 14) * 60_000);
