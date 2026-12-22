// Solo tareas postergables. Sus pendientes viven en D1 (versión vieja, campo faltante o
// propietarios_cola). La próxima corrida vuelve a consultar lo pendiente, incluso tras un corte.
type Cola = {
  tanda: number;
  maximo: number;
  ejecutar: (limite: number) => Promise<boolean>; // queda otra tanda completa o posible
};

const INTERVALO = 600_000;
const turnoDe = (hora: number) => Math.floor(hora / INTERVALO);

// Una entrega repetida del mismo cron, o una vieja que llegó tarde, no duplica el trabajo.
export async function reservarTurno(db: D1Database, hora: number) {
  const r = await db.prepare(`INSERT INTO settings (key, value) VALUES ('turno_mantenimiento', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
    WHERE CAST(settings.value AS INTEGER) < CAST(excluded.value AS INTEGER)`)
    .bind(String(turnoDe(hora))).run();
  return r.meta.changes === 1;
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
