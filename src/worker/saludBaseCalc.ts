// Cuentas de la solidez de la base (Salud del Hub, parte 5; saludBase.ts). Sin dependencias, para probarlas sueltas
// (test/salud-base-calc.test.mjs).

// El tope de una base D1 en el plan pago de Workers (developers.cloudflare.com/d1/platform/limits).
export const LIMITE_BYTES = 10 * 1024 ** 3;
const TABLA_GRANDE = 5000;          // filas desde las que leer la tabla entera ya pesa

export type Nivel = 'rojo' | 'amarillo';
export interface Alerta { nivel: Nivel; clave: string; titulo: string; detalle: string; arreglo?: string }
export interface Dia { dia: string; lecturas: number; escrituras: number; filasLeidas: number; filasEscritas: number }
export interface Pico { minuto: string; consultas: number; ms: number; filasLeidas: number; filasEscritas: number; principal?: string; principalVeces?: number; principalMs?: number }
export interface Consulta {
  consulta: string; veces: number; ms: number; msProm: number; filasLeidas: number; filasEscritas: number; filasDevueltas: number | null;
  plan?: string[]; recorre?: string[];   // recorre: tablas grandes que la consulta lee enteras (según el plan)
}
export interface Sobrecargas {
  motivos?: Array<{ motivo: string; n: number }>;
  porDia: Array<{ dia: string; origen: string; n: number }>;
  donde: Array<{ origen: string; donde: string; usuario: number | null; n: number; nombre?: string | null }>;
  minutos: Array<{ minuto: string; n: number; principal?: string; principalVeces?: number; principalMs?: number }>;
  total24: number; medido: boolean;
}
export interface Worker { medido: boolean; porEstado: Array<{ estado: string; pedidos: number; errores: number; subpedidos: number }>; cpuP50: number; cpuP99: number }
// Una conexión con otro servicio (saludIntegraciones.ts): si está configurada, si la prueba anduvo, un aviso (cuota,
// lectura atrasada) y cuándo vence la clave, si se sabe.
export interface Integracion { clave: string; nombre: string; critica: boolean; configurada: boolean; ok: boolean; detalle: string; aviso?: string; vence?: string | null }
// Lo que se mira desde afuera (scripts/base.mjs): el dominio, el certificado, el token de Cloudflare y las últimas
// corridas de los workflows que importan (publicar, respaldo, prueba de humo).
export interface Externo {
  health: { status: number | string; ms: number } | null;
  certVence: string | null; cfTokenVence: string | null;
  workflows: Array<{ nombre: string; at: string | null; conclusion: string | null; ultimoBien: string | null }>;
}
export interface Informe {
  tiemposApi?: import('./tiemposApi').TiemposApi;
  integraciones?: Integracion[];
  externo?: Externo;
  sobrecargas?: Sobrecargas;
  worker?: Worker;
  at: string; base: { bytes: number | null; tablas: number | null }; dias: Dia[]; picos: Pico[]; minutosOcupados: number; minutosMedidos: number;
  consultas: Consulta[]; problemas: string[]; corrida: string | null; filas: Record<string, number>;
}
export interface Historia { dia: string; bytes: number | null; filas: Record<string, number>; filasLeidas: number | null; minutosOcupados: number; ocupada?: number | null; riesgo?: number | null }
export interface Corrida { cron: string; postergada?: number | null; inicio: string; fin: string; ms: number; pasos: Array<{ paso: string; ms: number }> }

const mb = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(2)} GB` : `${(b / 1024 ** 2).toFixed(0)} MB`);
const mil = (n: number) => Math.round(n).toLocaleString('es-AR');

// Corridas que se pisaron: una que empezó antes de que terminara otra. Las de las campañas (su propio cron, hasta 4 minutos
// por diseño) se pisan con las demás siempre: solo cuentan si se pisan entre ellas.
export function pisadas(corridas: Corrida[], cronCampanas: string) {
  const orden = corridas.filter(c => !c.postergada).sort((a, b) => a.inicio.localeCompare(b.inicio));
  const res: Array<{ a: Corrida; b: Corrida; mismo: boolean }> = [];
  for (let i = 0; i < orden.length; i++) {
    for (let j = i + 1; j < orden.length && orden[j].inicio < orden[i].fin; j++) {
      const a = orden[i], b = orden[j];
      const mismo = a.cron === b.cron;
      if (!mismo && (a.cron === cronCampanas || b.cron === cronCampanas)) continue;
      res.push({ a, b, mismo });
    }
  }
  return res;
}

// Finnegans se lee cuando hay una factura nueva y, si no, una vez por noche (syncFacturas en finnegans.ts). Que hayan pasado
// horas sin leer es normal: está trabada si hay facturas en la cola desde hace más de 6 horas o si no corrió ni a la noche.
export function avisoFinnegans(horasLectura: number, horasEnCola: number): string | null {
  const h = Math.round(horasLectura);
  if (horasLectura > 6 && horasEnCola > 6) return `Hay facturas nuevas sin leer: la última lectura fue hace ${h} horas.`;
  if (horasLectura > 30 && Number.isFinite(horasLectura)) return `La última lectura de facturas fue hace ${h} horas: tampoco corrió la de la noche.`;
  return null;
}

// ---------- El semáforo ----------

// ultimaCorrida: cuándo terminó la última corrida de una tarea programada (null: ninguna en 7 días; undefined: no revisar).
export function evaluarBase(inf: Informe | null, historia: Historia[], corridas: Corrida[], cronCampanas: string, ahoraMs = Date.now(), ultimaCorrida?: string | null): { semaforo: 'verde' | Nivel; alertas: Alerta[] } {
  const alertas: Alerta[] = [];
  const add = (a: Alerta) => alertas.push(a);

  if (!inf) add({ nivel: 'amarillo', clave: 'sin_informe', titulo: 'Todavía no hay informe de la base', detalle: 'El workflow «Solidez de la base» de GitHub todavía no corrió.' });
  else {
    if (Date.parse(inf.at) < ahoraMs - 36 * 3600_000) add({ nivel: 'amarillo', clave: 'informe_viejo', titulo: 'El informe de la base tiene más de un día', detalle: `El último es del ${inf.at.slice(0, 10)}. Revisar el workflow «Solidez de la base» en GitHub.` });
    for (const p of inf.problemas ?? []) add({ nivel: 'amarillo', clave: 'no_medido', titulo: 'Algo no se pudo medir', detalle: p });

    // Tamaño y a qué ritmo crece.
    const bytes = inf.base.bytes ?? 0;
    if (bytes) {
      const uso = bytes / LIMITE_BYTES;
      if (uso >= 0.5) add({ nivel: uso >= 0.8 ? 'rojo' : 'amarillo', clave: 'tamano', titulo: `La base ocupa ${Math.round(uso * 100)} % del límite de D1`,
        detalle: `${mb(bytes)} de ${mb(LIMITE_BYTES)}.`, arreglo: 'Ver qué tablas pesan más y archivar o mover lo viejo (mails, actividades, errores).' });
      const conBytes = historia.filter((h) => h.bytes);
      const viejo = conBytes.find((h) => Date.parse(h.dia) >= ahoraMs - 31 * 86_400_000);
      if (viejo && viejo.bytes! < bytes) {
        const dias = Math.max(1, (ahoraMs - Date.parse(viejo.dia)) / 86_400_000);
        if (dias >= 3) {
          const porDia = (bytes - viejo.bytes!) / dias;
          const quedan = (LIMITE_BYTES - bytes) / porDia;
          if (quedan < 180) add({ nivel: quedan < 60 ? 'rojo' : 'amarillo', clave: 'tamano_ritmo', titulo: `Al ritmo actual la base llega al límite en ${Math.round(quedan)} días`,
            detalle: `Crece ${mb(porDia * 7)} por semana (${mb(bytes)} hoy).`, arreglo: 'Buscar la tabla que más crece y si guarda algo que no hace falta.' });
        }
      }
    }

    // Tablas que crecen rápido (contra hace 7 días).
    const semana = historia.filter((h) => Date.parse(h.dia) <= ahoraMs - 6 * 86_400_000).pop();
    if (semana) {
      for (const [t, n] of Object.entries(inf.filas ?? {})) {
        const antes = semana.filas[t];
        if (n >= 20_000 && antes && n > antes * 1.25) add({ nivel: 'amarillo', clave: `crece:${t}`, titulo: `La tabla ${t} creció ${Math.round((n / antes - 1) * 100)} % en una semana`,
          detalle: `${mil(antes)} → ${mil(n)} filas.`, arreglo: 'Ver quién escribe ahí, si escribe de más (repetidos, cada pocos minutos) y si hace falta borrar lo viejo.' });
      }
    }

    // Consultas pesadas, que leen de más o recorren una tabla grande entera.
    for (const c of inf.consultas ?? []) {
      const lee = c.filasDevueltas ? c.filasLeidas / Math.max(1, c.filasDevueltas) : null;
      const recorre = c.recorre ?? [];
      const pesada = c.ms >= 120_000 || c.msProm >= 500;
      const deMas = c.filasLeidas >= 5_000_000 && lee != null && lee >= 1000;
      if (!pesada && !deMas && !(recorre.length && c.filasLeidas >= 1_000_000)) continue;
      const nivel: Nivel = c.ms >= 15 * 60_000 || c.msProm >= 2000 ? 'rojo' : 'amarillo';
      const partes = [`${c.veces} veces en 24 h, ${(c.ms / 1000).toFixed(0)} s de base en total (${c.msProm} ms cada una)`, `${mil(c.filasLeidas)} filas leídas`];
      if (lee != null) partes.push(`${mil(lee)} leídas por cada una que devuelve`);
      if (recorre.length) partes.push(`recorre entera ${recorre.join(', ')}`);
      add({ nivel, clave: `consulta:${c.consulta.slice(0, 120)}`, titulo: `Consulta ${recorre.length ? 'sin índice' : deMas ? 'que lee de más' : 'pesada'}: ${c.consulta.slice(0, 90)}`,
        detalle: partes.join('; ') + '.',
        arreglo: recorre.length ? `Agregar un índice en ${recorre.join(', ')} para las columnas del WHERE/ORDER BY (migración nueva) y confirmarlo con EXPLAIN QUERY PLAN.`
          : 'Buscar la consulta en el código y ver si se puede pedir menos filas, cachear o correr menos seguido.' });
    }

    // Minutos con la base ocupada (más de medio minuto de trabajo de base en un minuto).
    if (inf.minutosOcupados >= 5) {
      const p = inf.picos?.[0];
      add({ nivel: inf.minutosOcupados >= 20 ? 'rojo' : 'amarillo', clave: 'minutos_ocupados', titulo: `${inf.minutosOcupados} minutos con la base muy ocupada en 24 h`,
        detalle: p ? `El peor: ${p.minuto.replace('T', ' ')} UTC, ${(p.ms / 1000).toFixed(0)} s de base${p.principal ? `, sobre todo «${p.principal.slice(0, 90)}» (${p.principalVeces} veces)` : ''}.` : '',
        arreglo: 'Ver si coincide con una tarea programada, una importación o una carga masiva del conector, y repartirla en tandas.' });
    }
    // «Base ocupada» (429) de las últimas 24 horas (Analytics Engine, sobrecargaCuenta.ts).
    const oc = inf.sobrecargas;
    if (oc?.medido && oc.total24 >= 20) {
      const ORIGEN: Record<string, string> = { pantalla: 'la pantalla', token: 'un token de API', conector: 'el conector de Claude', tarea: 'las tareas programadas', integracion: 'integraciones' };
      const por = new Map<string, number>();
      for (const d of oc.donde) por.set(d.origen, (por.get(d.origen) ?? 0) + d.n);
      const top = oc.donde[0];
      const peor = oc.minutos[0];
      add({ nivel: oc.total24 >= 200 ? 'rojo' : 'amarillo', clave: 'base_ocupada', titulo: `${mil(oc.total24)} veces «base ocupada» en 24 h`,
        detalle: [
          [...por.entries()].sort((a, b) => b[1] - a[1]).map(([o, n]) => `${mil(n)} desde ${ORIGEN[o] ?? o}`).join(', '),
          top && `la que más: ${top.donde}${top.nombre ? ` (${top.nombre})` : ''}, ${mil(top.n)} veces`,
          peor && `el peor minuto: ${peor.minuto.replace('T', ' ')} UTC con ${mil(peor.n)}`,
        ].filter(Boolean).join('; ') + '.',
        arreglo: 'Ver qué consulta cargó la base en esos minutos (picos y consultas pesadas) y si fue una carga masiva, que vaya en tandas.' });
    }
    // Escrituras masivas en un minuto (cargas del conector, importaciones).
    const masiva = (inf.picos ?? []).filter((p) => p.filasEscritas >= 5000);
    if (masiva.length) add({ nivel: 'amarillo', clave: 'escrituras_masivas', titulo: `${masiva.length} minuto(s) con escrituras masivas`,
      detalle: masiva.slice(0, 3).map((p) => `${p.minuto.slice(5).replace('T', ' ')} UTC: ${mil(p.filasEscritas)} filas escritas`).join('; ') + '.',
      arreglo: 'Si fue el conector o una importación, que vaya en tandas más chicas con pausas.' });
  }

  // Integraciones: la prueba falló (rojo si es de las que frenan el trabajo), avisos y claves por vencer.
  const dias = (iso: string) => (Date.parse(iso) - ahoraMs) / 86_400_000;
  for (const i of inf?.integraciones ?? []) {
    if (!i.configurada) continue;
    if (!i.ok) add({ nivel: i.critica ? 'rojo' : 'amarillo', clave: `integracion:${i.clave}`, titulo: `${i.nombre}: no anda`, detalle: i.detalle,
      arreglo: 'Revisar la clave en Cloudflare (secretos del Worker) o en Configuración → Integraciones, y volver a probar.' });
    else if (i.aviso) add({ nivel: 'amarillo', clave: `integracion:${i.clave}`, titulo: `${i.nombre}: para mirar`, detalle: i.aviso });
    if (i.vence && dias(i.vence) < 14) add({ nivel: dias(i.vence) < 3 ? 'rojo' : 'amarillo', clave: `vence:${i.clave}`,
      titulo: `La clave de ${i.nombre} vence en ${Math.max(0, Math.floor(dias(i.vence)))} días`, detalle: `Vence el ${i.vence.slice(0, 10)}.`, arreglo: 'Generar una nueva y cargarla antes de que venza.' });
  }

  // Desde afuera: el Hub contesta, el certificado, el token de Cloudflare y los workflows que lo sostienen.
  const ex = inf?.externo;
  if (ex) {
    if (ex.health && ex.health.status !== 200) add({ nivel: 'rojo', clave: 'externo_health', titulo: 'hub.formas.ar no contestó bien', detalle: `Contestó ${ex.health.status}.`, arreglo: 'Revisar el Worker y el dominio en Cloudflare.' });
    else if (ex.health && ex.health.ms > 3000) add({ nivel: 'amarillo', clave: 'externo_lento', titulo: `hub.formas.ar tardó ${(ex.health.ms / 1000).toFixed(1)} s en contestar`, detalle: 'Lo normal es menos de 1 s.' });
    if (ex.certVence && dias(ex.certVence) < 14) add({ nivel: dias(ex.certVence) < 3 ? 'rojo' : 'amarillo', clave: 'cert', titulo: `El certificado de hub.formas.ar vence en ${Math.floor(dias(ex.certVence))} días`,
      detalle: 'Cloudflare lo renueva solo: si no lo hizo, algo falla en el dominio.', arreglo: 'Revisar SSL/TLS → Edge Certificates en Cloudflare.' });
    if (ex.cfTokenVence && dias(ex.cfTokenVence) < 14) add({ nivel: dias(ex.cfTokenVence) < 3 ? 'rojo' : 'amarillo', clave: 'cf_token', titulo: `El token de Cloudflare del repo vence en ${Math.floor(dias(ex.cfTokenVence))} días`,
      detalle: 'Sin él no se publica ni se respalda.', arreglo: 'Crear uno nuevo con los mismos permisos y cargarlo en los secretos del repo.' });
    for (const w of ex.workflows ?? []) {
      // Contra la hora del informe, no la de ahora: el informe sale antes que el respaldo del día, así que cuando se lee a la
      // mañana siguiente siempre parecía faltar uno (24/12/2026). Si el informe deja de salir, avisa «informe_viejo».
      const horasBien = w.ultimoBien ? (Date.parse(inf!.at) - Date.parse(w.ultimoBien)) / 3600_000 : Infinity;
      if (w.nombre === 'Probar y publicar' && w.conclusion && w.conclusion !== 'success') add({ nivel: 'rojo', clave: 'wf_publicar', titulo: 'La última publicación falló',
        detalle: `«Probar y publicar» terminó en «${w.conclusion}» (${(w.at ?? '').slice(0, 16).replace('T', ' ')} UTC): lo último de main no está en el Hub.`, arreglo: 'Ver la corrida en GitHub y relanzar solo la última.' });
      if (w.nombre === 'Respaldo de la base' && horasBien > 36) add({ nivel: horasBien > 72 ? 'rojo' : 'amarillo', clave: 'wf_respaldo', titulo: w.ultimoBien ? `El último respaldo bueno tenía ${Math.round(horasBien)} horas al hacer el informe` : 'No hay respaldos buenos recientes',
        detalle: 'Queda el Time Travel de D1 (30 días), pero no la copia aparte.', arreglo: 'Ver «Respaldo de la base» en GitHub Actions (¿está activado?).' });
    }
  }

  // El Worker: pantallas o tareas que Cloudflare cortó (CPU o memoria) y excepciones sin atrapar.
  const wk = inf?.worker;
  if (wk?.medido) {
    const total = wk.porEstado.reduce((a, r) => a + r.pedidos, 0);
    const cortadas = wk.porEstado.filter((r) => /exceeded/i.test(r.estado)).reduce((a, r) => a + r.pedidos, 0);
    const excepciones = wk.porEstado.filter((r) => /exception|internal/i.test(r.estado)).reduce((a, r) => a + r.pedidos, 0);
    if (cortadas) add({ nivel: cortadas >= 20 ? 'rojo' : 'amarillo', clave: 'worker_cortado', titulo: `Cloudflare cortó ${mil(cortadas)} pedido(s) por pasarse de CPU o memoria en 24 h`,
      detalle: wk.porEstado.filter((r) => /exceeded/i.test(r.estado)).map((r) => `${r.estado}: ${mil(r.pedidos)}`).join(', ') + '.',
      arreglo: 'Buscar en el registro de Cloudflare qué ruta fue y partir el trabajo en tandas o pasarlo a una tarea programada.' });
    if (total && excepciones / total >= 0.005) add({ nivel: excepciones / total >= 0.02 ? 'rojo' : 'amarillo', clave: 'worker_excepciones',
      titulo: `${(excepciones / total * 100).toFixed(1)} % de los pedidos terminó en un error sin atrapar`, detalle: `${mil(excepciones)} de ${mil(total)} en 24 h.`,
      arreglo: 'Ver los errores de Salud del Hub de origen servidor de las mismas horas.' });
    if (wk.cpuP99 >= 1_000_000) add({ nivel: wk.cpuP99 >= 10_000_000 ? 'rojo' : 'amarillo', clave: 'worker_cpu', titulo: `El 1 % más pesado de los pedidos usa ${(wk.cpuP99 / 1e6).toFixed(1)} s de CPU`,
      detalle: 'El tope de Cloudflare es 30 s por pedido.', arreglo: 'Buscar la ruta más pesada y cachear o dividir el cálculo.' });
  }

  // Tareas programadas que dejaron de correr.
  if (ultimaCorrida !== undefined) {
    const hace = ultimaCorrida ? (ahoraMs - Date.parse(ultimaCorrida)) / 60_000 : Infinity;
    if (hace >= 25) add({ nivel: 'rojo', clave: 'tareas_paradas', titulo: ultimaCorrida ? `Las tareas programadas no corren hace ${Math.round(hace)} minutos` : 'No hay corridas de tareas programadas anotadas',
      detalle: 'Deberían correr cada 5 minutos: sin ellas no entran mails, pedidos de Finnegans, ClickUp ni avisos.',
      arreglo: 'Revisar en Cloudflare los Cron Triggers del Worker y el último deploy.' });
  }

  // Tareas programadas: corridas largas y que se pisan.
  // Solo el mantenimiento informa si pudo empezar. Detectar si nunca encuentra un turno libre.
  const ultimos = corridas.filter(c => c.postergada != null).sort((a, b) => a.inicio.localeCompare(b.inicio)).slice(-12);
  if (ultimos.length === 12 && ultimos.every(c => c.postergada)) {
    add({ nivel: 'amarillo', clave: 'corridas_postergadas', titulo: 'El mantenimiento se postergó 12 veces seguidas',
      detalle: 'Los pendientes se conservan, pero las actualizaciones de búsqueda, teléfonos, propietarios, talles y productos pueden demorarse.',
      arreglo: 'Revisar la carga de D1 y si las sincronizaciones y las campañas terminan antes del minuto 4 de cada turno.' });
  }
  const largas = corridas.filter((c) => c.ms >= (c.cron === cronCampanas ? 6 : 8) * 60_000);
  if (largas.length) {
    const peor = largas.reduce((a, b) => (b.ms > a.ms ? b : a));
    add({ nivel: 'amarillo', clave: 'corridas_largas', titulo: `${largas.length} corrida(s) de tareas programadas de más de 8 minutos`,
      detalle: `La peor: ${(peor.ms / 60_000).toFixed(1)} min (${peor.cron}), sobre todo ${peor.pasos.slice(0, 3).map((p) => `${p.paso} ${(p.ms / 1000).toFixed(0)} s`).join(', ')}.`,
      arreglo: 'Ver el paso que más tarda: ponerle tope por corrida o pasarlo a otro horario.' });
  }
  const pis = pisadas(corridas, cronCampanas);
  if (pis.length) {
    const mismas = pis.filter((p) => p.mismo).length;
    const ej = pis[0];
    add({ nivel: mismas ? 'rojo' : 'amarillo', clave: 'corridas_pisadas', titulo: `${pis.length} vez/veces se pisaron las tareas programadas en 24 h${mismas ? ` (${mismas} la misma tarea dos veces)` : ''}`,
      detalle: `Por ejemplo ${ej.a.inicio.slice(11, 16)} UTC (${ej.a.cron}, ${(ej.a.ms / 1000).toFixed(0)} s, sobre todo ${ej.a.pasos[0]?.paso ?? '—'}) con ${ej.b.inicio.slice(11, 16)} (${ej.b.cron}).`,
      arreglo: 'La corrida tiene que terminar antes de la siguiente: tope por corrida en el paso más largo o repartirlo en turnos.' });
  }

  const semaforo = alertas.some((a) => a.nivel === 'rojo') ? 'rojo' : alertas.length ? 'amarillo' : 'verde';
  alertas.sort((a, b) => (a.nivel === b.nivel ? 0 : a.nivel === 'rojo' ? -1 : 1));
  return { semaforo, alertas };
}

// El plan de la consulta sin correrla. Solo una sentencia, de las que leen o escriben datos; los valores van en NULL.
export function consultaParaPlan(sql: string) {
  const s = sql.trim().replace(/;\s*$/, '');
  if (!/^(SELECT|WITH|UPDATE|DELETE|INSERT|REPLACE)\b/i.test(s) || s.includes(';')) return null;
  return { sql: `EXPLAIN QUERY PLAN ${s}`, params: (s.match(/\?/g) ?? []).length };
}
export function tablasRecorridas(plan: string[], filas: Record<string, number>) {
  const res = new Set<string>();
  for (const d of plan) {
    const m = /^SCAN (?:TABLE )?([\w]+)/.exec(d);
    // «SCAN t» o «SCAN t USING (COVERING) INDEX x»: recorre todas las filas (o todo el índice). «SEARCH» va directo.
    if (m && (filas[m[1]] ?? 0) >= TABLA_GRANDE) res.add(m[1]);
  }
  return [...res];
}

// ---------- Riesgo de falla en 7 días (PR C del plan unificado) ----------
// Pedido de Rodrigo del 17/12/2026: «ponerle un porcentaje de probabilidad de crasheo y poder anticiparse». Cada aviso
// abierto suma una probabilidad de que el Hub (o una parte que frena el trabajo) falle en los próximos 7 días, y se
// combinan como sucesos independientes: riesgo = 1 − Π(1 − pᵢ). Los pesos son una estimación inicial y están acá a la
// vista; se ajustan con los incidentes reales (días con el Hub caído o con ráfagas de «base ocupada»).

export type Frente = 'base' | 'worker' | 'publicaciones' | 'acceso' | 'integraciones' | 'tareas' | 'datos';
export const FRENTES: Record<Frente, string> = {
  base: 'Base de datos', worker: 'Servidor (Worker)', publicaciones: 'Publicaciones', acceso: 'Acceso (dominio y token)',
  integraciones: 'Conexiones con otros servicios', tareas: 'Tareas programadas', datos: 'Datos y código',
};
export function frenteDe(clave: string): Frente {
  if (/^(tamano|crece|consulta|minutos_ocupados|escrituras_masivas|base_ocupada|sin_informe|informe_viejo|no_medido)/.test(clave)) return 'base';
  if (clave.startsWith('worker_')) return 'worker';
  if (/^(wf_publicar|humo)/.test(clave)) return 'publicaciones';
  if (/^(externo_|cert|cf_token)/.test(clave)) return 'acceso';
  if (/^(integracion|vence|wf_respaldo)/.test(clave)) return 'integraciones';
  if (/^(corridas_|tareas_paradas)/.test(clave)) return 'tareas';
  return 'datos';
}
// Lo que más pesa: el Hub que no contesta, tareas paradas y publicaciones rotas ya son una falla en curso.
const PESO_ROJO: Record<string, number> = { externo_health: 0.9, tareas_paradas: 0.6, wf_publicar: 0.35, humo: 0.35, base_ocupada: 0.3, minutos_ocupados: 0.3 };
export function pesoDe(a: Alerta) {
  const k = a.clave.split(':')[0];
  if (a.nivel === 'rojo') return PESO_ROJO[k] ?? 0.2;
  return k === 'no_medido' || k === 'informe_viejo' ? 0.02 : 0.04;
}
export function riesgo(alertas: Alerta[]) {
  const con = alertas.map((a) => ({ a, p: pesoDe(a) })).sort((x, y) => y.p - x.p);
  const total = 1 - con.reduce((acc, { p }) => acc * (1 - p), 1);
  return { porcentaje: Math.round(total * 100), motivos: con.slice(0, 3).map(({ a, p }) => ({ titulo: a.titulo, aporte: Math.round(p * 100), frente: frenteDe(a.clave) })) };
}

// Los avisos de las partes 1 a 3 (errores, chequeos, prueba de humo) en el mismo formato, para el resumen único.
export interface OtrasPartes {
  humo: { ok: boolean; at: string; fallas: Array<{ pagina: string; problema: string }> } | null;
  errores: { abiertos: number; ultimas_24h: number; reaparecidos: number };
  chequeos: Array<{ clave: string; titulo: string; cantidad: number | null }>;
}
export function alertasOtras(o: OtrasPartes, ahoraMs = Date.now()): Alerta[] {
  const res: Alerta[] = [];
  if (o.humo && !o.humo.ok) res.push({ nivel: 'rojo', clave: 'humo', titulo: `La prueba de humo encontró ${o.humo.fallas.length} pantalla(s) con problemas`,
    detalle: o.humo.fallas.slice(0, 3).map((f) => `${f.pagina}: ${f.problema}`).join('; '), arreglo: 'Ver los errores de origen «Prueba de humo» y arreglar en un PR.' });
  else if (o.humo && ahoraMs - Date.parse(o.humo.at) > 4 * 86_400_000) res.push({ nivel: 'amarillo', clave: 'humo_viejo', titulo: 'La prueba de humo no corre hace más de 4 días', detalle: `La última fue el ${o.humo.at.slice(0, 10)}.` });
  if (o.errores.reaparecidos) res.push({ nivel: 'amarillo', clave: 'errores_reaparecidos', titulo: `${o.errores.reaparecidos} error(es) volvieron a pasar después de resueltos`, detalle: 'El arreglo no alcanzó.' });
  if (o.errores.ultimas_24h >= 5) res.push({ nivel: o.errores.ultimas_24h >= 20 ? 'rojo' : 'amarillo', clave: 'errores_24h', titulo: `${o.errores.ultimas_24h} errores distintos en las últimas 24 h`, detalle: `${o.errores.abiertos} abiertos en total.` });
  const conAlgo = o.chequeos.filter((c) => (c.cantidad ?? 0) > 0);
  if (conAlgo.length) res.push({ nivel: 'amarillo', clave: 'chequeos', titulo: `${conAlgo.length} chequeo(s) de datos encontraron algo`, detalle: conAlgo.map((c) => `${c.titulo}: ${c.cantidad}`).join('; ') });
  return res;
}
