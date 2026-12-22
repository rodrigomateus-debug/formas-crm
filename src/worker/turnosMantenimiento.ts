// Solo tareas postergables. Sus pendientes viven en D1 (versión vieja, campo faltante o
// propietarios_cola). La próxima corrida vuelve a consultar lo pendiente, incluso tras un corte.
type Cola = {
  tanda: number;
  maximo: number;
  ejecutar: (limite: number) => Promise<boolean>; // queda otra tanda completa o posible
};

// Mismos horarios que en wrangler.jsonc. Los dos primeros ya arrancaron cuando toca mantenimiento.
export const CRON_SINCRO = '*/10 * * * *';
export const CRON_CAMPANAS = '2-59/5 * * * *';
export const CRON_MANTENIMIENTO = '4-59/10 * * * *';

const INTERVALO = 600_000;
const turnoDe = (hora: number) => Math.floor(hora / INTERVALO);

// Esperar el fin de las dos corridas de este turno (minutos 0 y 2), sin señales de saturación
// en los últimos diez minutos. Si falta una medición, esperar al próximo turno. La comprobación y
// la reserva son una sola sentencia para que dos entregas del cron no empiecen el mismo trabajo.
export async function reservarTurno(db: D1Database, hora: number, ahora = Date.now) {
  const inicio = ahora();
  if (inicio - hora >= 30_000) return false; // dejar libre el minuto 5 para los avisos
  const turno = turnoDe(hora);
  const r = await db.prepare(`INSERT INTO settings (key, value)
    SELECT 'turno_mantenimiento', ? WHERE (
      SELECT COUNT(DISTINCT CASE WHEN programada >= ? AND programada <= ? AND cron IN (?, ?) THEN cron END)
      FROM salud_corridas WHERE fin >= ?
      HAVING MAX(ocupada) = 0
    ) = 2
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
    WHERE CAST(settings.value AS INTEGER) < CAST(excluded.value AS INTEGER)`)
    .bind(String(turno), turno * INTERVALO, hora, CRON_SINCRO, CRON_CAMPANAS, new Date(inicio - INTERVALO).toISOString()).run();
  return r.meta.changes === 1 && ahora() - inicio < 400;
}

// Una tanda por cola y por vuelta. Rotar la primera para que ninguna quede relegada si
// se agota el tiempo. El límite es entre tandas, jamás se interrumpe una escritura.
export async function correrTandas(hora: number, colas: Cola[], ocupada: () => boolean, ahora = Date.now) {
  const fecha = new Date(hora);
  const laboral = fecha.getUTCDay() >= 1 && fecha.getUTCDay() <= 5 && fecha.getUTCHours() >= 12;
  const hasta = ahora() + (laboral ? 1500 : 8000);
  const inicio = turnoDe(hora) % colas.length;
  const fila = [...colas.slice(inicio), ...colas.slice(0, inicio)];
  while (fila.length && !ocupada() && ahora() < hasta) {
    const cola = fila.shift()!;
    const limite = Math.min(cola.tanda, cola.maximo);
    const t = ahora();
    const mas = await cola.ejecutar(limite);
    if (ahora() - t >= 400) break;
    if (mas && cola.maximo > limite) fila.push({ ...cola, maximo: cola.maximo - limite });
  }
}
