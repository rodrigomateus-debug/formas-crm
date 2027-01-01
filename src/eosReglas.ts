// Las reglas de EOS que usan igual el servidor y la pantalla (docs/EOS.md): las partes de la reunión y su reloj, las semanas
// del tablero, cuándo un número está en meta, cuándo una roca va en camino y cómo se lee una nota. Sin imports, para probarlas solas.

export const PARTES = ['Buenas noticias', 'Tablero', 'Rocas', 'Titulares', 'To-dos y uno a uno', 'Asuntos', 'Cierre'] as const;
export const MINUTOS = [5, 5, 5, 5, 5, 55, 10];
export const ASUNTOS = 5, CIERRE = 6;
export const MAX_NUMEROS = 15, SEMANAS = 13, DIAS_TODO = 7, DIAS_AMARILLA = 14, MIN_ASUNTO = 10;
export const DIAS = ['', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
export const ASISTENCIA = ['presente', 'tarde', 'se_fue', 'ausente'] as const;
export type Asiste = (typeof ASISTENCIA)[number];
export const NOMBRE_ASISTE: Record<Asiste, string> = { presente: 'Presente', tarde: 'Tarde', se_fue: 'Se fue', ausente: 'Ausente' };

const MIN = 60_000, DIA = 86_400_000, AR = 3 * 3_600_000;
export const diaAr = (t: number) => new Date(t - AR).toISOString().slice(0, 10);
export const horaAr = (t: number) => new Date(t - AR).toISOString().slice(11, 16);
export const sumarDias = (dia: string, n: number) => new Date(Date.parse(`${dia}T12:00:00Z`) + n * DIA).toISOString().slice(0, 10);
// Un día y una hora de Argentina, como instante.
export const instanteAr = (dia: string, hora: string) => Date.parse(`${dia}T${hora}:00Z`) + AR;
export const diaSemana = (dia: string) => ((new Date(`${dia}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
export const lunesDe = (dia: string) => sumarDias(dia, 1 - diaSemana(dia));

// El trimestre de un día: «2027-02-10» es el primero de 2027.
export function trimestreDe(dia: string) {
  const anio = Number(dia.slice(0, 4)), n = Math.floor((Number(dia.slice(5, 7)) - 1) / 3) + 1, m = (x: number) => String(x).padStart(2, '0');
  return { anio, n, desde: `${anio}-${m(n * 3 - 2)}-01`, hasta: `${anio}-${['03-31', '06-30', '09-30', '12-31'][n - 1]}` };
}

export type Trimestre = ReturnType<typeof trimestreDe>;
export const claveTrimestre = (t: Trimestre) => `${t.anio}-${t.n}`;
export const verTrimestre = (t: Trimestre) => `T${t.n} ${t.anio}`;
export const trimestreSiguiente = (t: Trimestre) => trimestreDe(sumarDias(t.hasta, 1));
export const trimestreAnterior = (t: Trimestre) => trimestreDe(sumarDias(t.desde, -1));
// «2027-1», como viaja en la dirección y en el conector.
export const trimestreDeClave = (c: unknown) => { const m = /^(20\d\d)-([1-4])$/.exec(String(c ?? '')); return m ? trimestreDe(`${m[1]}-${String(Number(m[2]) * 3).padStart(2, '0')}-01`) : null; };
// Cuál se está cerrando: el que pasó, mientras le quede una roca sin cerrar y durante las primeras semanas del que sigue (la
// trimestral suele ser después de que termina). Después, el de hoy.
export const DIAS_CIERRE = 21;
export function trimestreACerrar(hoy: string, rocas: Array<{ vence: string; estado: string }>): Trimestre {
  const t = trimestreDe(hoy), a = trimestreAnterior(t), deAntes = rocas.filter((r) => r.vence < t.desde);
  return deAntes.some((r) => r.estado === 'abierta') || (hoy < sumarDias(t.desde, DIAS_CIERRE) && deAntes.some((r) => r.vence >= a.desde)) ? a : t;
}
// A qué trimestre pasa una roca que no se hizo: al que sigue del suyo o, si ese también ya pasó, al de hoy.
export const pasaA = (vence: string, hoy: string) => { const s = trimestreSiguiente(trimestreDe(vence)); return s.hasta < hoy ? trimestreDe(hoy) : s; };
export const SIGUE = ['pasa', 'achica', 'baja'] as const;
export type Sigue = (typeof SIGUE)[number];

// Las últimas semanas cerradas (lunes a domingo), la más nueva primero. El lunes a la mañana ya cuenta la que terminó anoche.
export const semanasCerradas = (hoy: string, n = SEMANAS) => Array.from({ length: n }, (_, i) => sumarDias(lunesDe(hoy), -7 * (i + 1)));

// Cuándo es la próxima reunión de un equipo que se junta los `dia`. `yaFue`: la de hoy ya terminó.
export function proximaFecha(hoy: string, dia: number, yaFue: boolean) {
  const falta = (dia - diaSemana(hoy) + 7) % 7;
  return sumarDias(hoy, falta === 0 && yaFue ? 7 : falta);
}

export function enMeta(valor: number | null | undefined, meta: number | null | undefined, regla: string) {
  if (valor == null || meta == null) return null;
  return regla === 'max' ? valor <= meta : valor >= meta;
}

// ---------- Rocas ----------
export interface RocaRegla { estado: string; desde: string; vence: string; riesgo?: string | null; num_desde?: number | null; num_meta?: number | null; hitos: Array<{ vence: string; hecho_at?: string | null }> }
export type EstadoRoca = 'hecha' | 'no_hecha' | 'baja' | 'fuera' | 'riesgo' | 'camino';
// Cuánto debería dar hoy el número de la roca, si avanzara parejo desde que empezó hasta que vence.
export function esperadoHoy(r: Pick<RocaRegla, 'desde' | 'vence' | 'num_desde' | 'num_meta'>, dia: string) {
  if (r.num_desde == null || r.num_meta == null) return null;
  const a = Date.parse(`${r.desde}T12:00:00Z`), b = Date.parse(`${r.vence}T12:00:00Z`), h = Date.parse(`${dia}T12:00:00Z`);
  const p = b <= a ? 1 : Math.max(0, Math.min(1, (h - a) / (b - a)));
  return r.num_desde + (r.num_meta - r.num_desde) * p;
}
// Nadie elige el estado: sale del número o de los hitos. Avisar que está en riesgo adelanta el problema, pero no pone en verde una roja.
export function estadoRoca(r: RocaRegla, hoy: string, valor?: { valor: number; hasta: string } | null): EstadoRoca {
  if (r.estado === 'hecha' || r.estado === 'no_hecha' || r.estado === 'baja') return r.estado;
  if (r.vence < hoy || r.hitos.some((h) => !h.hecho_at && h.vence < hoy)) return 'fuera';
  if (valor && r.num_desde != null && r.num_meta != null) {
    // Contra lo que tocaba cuando se midió, no contra hoy: el número es de la semana que cerró.
    const tocaba = esperadoHoy(r, valor.hasta)!, sube = r.num_meta >= r.num_desde;
    if (sube ? valor.valor < tocaba : valor.valor > tocaba) return 'fuera';
  }
  return r.riesgo ? 'riesgo' : 'camino';
}

// ---------- La parte de cada uno ----------
// Lo que a alguien le falta para la reunión: sus números de la semana que cerró, si no los carga el Hub, y sus to-dos e hitos que
// vencen hasta ese día. El mismo criterio, en SQL, está en FALTA (src/worker/eosFalta.ts).
interface DeAlguien { duenio_id: number | null }
interface Vence { vence: string; hecho_at: string | null }
export function loQueFalta<N extends DeAlguien & { fuente: string | null; valores: Array<number | null> }, T extends DeAlguien & Vence, R extends DeAlguien & { estado: string; hitos: Vence[] }>(
  de: { numeros: N[]; todos: T[]; rocas: R[] }, quien: number, hasta: string) {
  const falta = (x: Vence) => !x.hecho_at && x.vence <= hasta;
  const numeros = de.numeros.filter((n) => n.duenio_id === quien && !n.fuente && n.valores[0] == null), todos = de.todos.filter((t) => t.duenio_id === quien && falta(t));
  const hitos = de.rocas.filter((r) => r.duenio_id === quien && r.estado === 'abierta').flatMap((r) => r.hitos.filter(falta) as Array<R['hitos'][number]>);
  return { numeros, todos, hitos, cuantos: numeros.length + todos.length + hitos.length };
}

// ---------- El reloj de la reunión ----------
export const total = (minutos: number[]) => minutos.reduce((a, b) => a + b, 0);
export interface Reloj { inicio: string; fin: string; minutos: number[]; paso: number; paso_desde: string; paso_fin: string; pausada_at?: string | null }
// Cuándo termina una parte si se entra ahora. Todas duran lo suyo, menos Asuntos, que se queda con lo que sobra o falta para
// que el cierre termine a la hora prevista. Nunca menos de un minuto.
export function finDeParte(r: Pick<Reloj, 'fin' | 'minutos'>, paso: number, ahora: number) {
  const fin = Date.parse(r.fin), cierre = r.minutos[CIERRE] * MIN;
  if (paso === ASUNTOS) return Math.max(ahora + MIN, fin - cierre);
  if (paso === CIERRE) return Math.max(ahora + MIN, Math.min(ahora + cierre, Math.max(fin, ahora + cierre / 2)));
  return ahora + r.minutos[paso] * MIN;
}
// Al seguir después de una pausa: la parte recupera lo que le quedaba, menos Asuntos, que termina igual a la hora prevista.
export function finAlSeguir(r: Reloj, ahora: number) {
  const queda = Math.max(0, Date.parse(r.paso_fin) - Date.parse(r.pausada_at!));
  if (r.paso === ASUNTOS) return Math.min(ahora + queda, finDeParte(r, ASUNTOS, ahora));
  return ahora + queda;
}
export const segundosQueQuedan = (r: Reloj, ahora: number) => Math.round((Date.parse(r.paso_fin) - (r.pausada_at ? Date.parse(r.pausada_at) : ahora)) / 1000);
export const reloj = (s: number) => { const a = Math.abs(s); return `${s < 0 ? '−' : ''}${Math.floor(a / 60)}:${String(a % 60).padStart(2, '0')}`; };
export const atrasoMin = (r: { prevista?: string | null; inicio: string }) => (r.prevista ? Math.max(0, Math.round((Date.parse(r.inicio) - Date.parse(r.prevista)) / MIN)) : 0);

// ---------- La nota ----------
export const NIVELES = ['No despegó', 'Sobre las nubes', 'En órbita', 'Llegamos a la Luna'];
export const nivelNota = (n: number) => (n >= 9.95 ? 3 : n >= 9 ? 2 : n >= 7 ? 1 : 0);
export const verNota = (n: number) => n.toFixed(1).replace('.', ',').replace(',0', '');
// A quiénes se espera: presentes y los que llegaron tarde. Quien se fue o no vino no traba el resultado.
export const seEspera = (e: string | null | undefined) => e === 'presente' || e === 'tarde';

// ---------- La grabación y el repaso ----------
export const DIAS_TEXTO = 90, DIAS_AUDIO = 3, MIN_TRAMO = 20;
export const seLoGraba = (e: string | null | undefined) => e === 'presente' || e === 'tarde' || e === 'se_fue';   // estuvo: puede ver el repaso y lo que se habló
// Sin noticias de la compu que graba: se avisa en las demás pantallas y otra puede seguir en su lugar.
export const SIN_NOTICIAS = 60_000;
export interface Palabra { text?: string; start?: number | null; end?: number | null; type?: string; speaker_id?: string | null }
export interface Linea { s: number; q: string; t: string }
// Las palabras de ElevenLabs, en renglones: uno nuevo cuando cambia la voz, después de un silencio o si se hace muy largo.
export function enLineas(palabras: Palabra[]): Linea[] {
  const out: Linea[] = [];
  let l: Linea | null = null, fin = 0;
  for (const p of palabras) {
    const t = (p.text ?? '').trim();
    if (!t || p.type === 'audio_event' || p.type === 'spacing') continue;
    const s = p.start ?? fin, q = p.speaker_id ?? '';
    if (!l || l.q !== q || s - fin > 3 || l.t.length > 500 || (l.t.length > 220 && /[.?!…]$/.test(l.t))) out.push(l = { s: Math.round(s), q, t });
    else l.t += ` ${t}`;
    fin = p.end ?? s;
  }
  return out;
}

// ---------- Los cuatro roles de cada reunión ----------
export const ROLES = ['dirige', 'policia', 'anota', 'housekeeping'] as const;
export type Rol = (typeof ROLES)[number];
export const NOMBRE_ROL: Record<Rol, string> = { dirige: 'Dirige', policia: 'Policía', anota: 'Toma nota', housekeeping: 'Housekeeping' };
export const QUE_HACE: Record<Rol, string> = {
  dirige: 'Lleva la reunión de parte en parte.', policia: 'Cuida el tiempo y corta los desvíos.',
  anota: 'Carga asuntos, to-dos y lo que se decide.', housekeeping: 'Deja lista la sala: agua, pantalla y Meet.',
};
export type Reparto = Partial<Record<Rol, number>>;
const cuantos = (r: Reparto, id: number) => ROLES.filter((x) => r[x] === id).length;
// Sortea los roles que faltan en `puestos` entre `gente`. `antes`: cómo se repartieron las reuniones pasadas, la última primero.
// Es un sorteo con reglas, en este orden: nadie carga con más que los demás; nadie repite el de la última reunión; nadie vuelve a
// uno antes de haber pasado por los cuatro; y si sobra gente, descansa quien más viene haciendo. Entre lo que queda igual, al azar.
export function sortearRoles(gente: number[], antes: Reparto[], puestos: Reparto = {}, azar: () => number = Math.random): Reparto {
  const faltan = ROLES.filter((r) => puestos[r] == null);
  if (!gente.length || !faltan.length) return { ...puestos };
  const datos = gente.map((id) => {
    const veces = ROLES.map((r) => antes.filter((a) => a[r] === id).length), vuelta = Math.min(...veces);
    // Lo último pesa más: quien descansó la reunión pasada siempre queda abajo de quien trabajó.
    const viene = antes.slice(0, 12).reduce((s, a, i) => s + cuantos(a, id) * 0.2 ** i, 0);
    return { id, tiene: cuantos(puestos, id), costo: ROLES.map((r, i) => (antes[0]?.[r] === id ? 1000 : 0) + 10 * Math.min(9, veces[i] - vuelta) + viene + azar() / 1000) };
  });
  let mejor = Infinity, elegidos: number[] = [];
  const lleva = datos.map((d) => d.tiene), van: number[] = [];
  const probar = (n: number, suma: number) => {
    if (suma >= mejor) return;
    if (n === faltan.length) { mejor = suma; elegidos = [...van]; return; }
    const i = ROLES.indexOf(faltan[n]);
    for (let g = 0; g < datos.length; g++) {
      const pesa = 1e5 * lleva[g];   // un segundo rol cuesta más que cualquier otra cosa; un tercero, el doble
      lleva[g]++; van.push(g);
      probar(n + 1, suma + pesa + datos[g].costo[i]);
      lleva[g]--; van.pop();
    }
  };
  probar(0, 0);
  return { ...puestos, ...Object.fromEntries(faltan.map((r, n) => [r, datos[elegidos[n]].id])) };
}
// Los que hay que volver a sortear: los de quien ya no está y, si alguien quedó con más de los que le tocan porque entró gente, los
// que le sobran. Lo elegido a mano no se afloja.
export function rolesQueQuedan(gente: number[], puestos: Reparto, aMano: Rol[] = []): Reparto {
  const queda: Reparto = {}, tope = Math.ceil(ROLES.length / Math.max(1, gente.length));
  for (const r of [...ROLES].sort((a, b) => Number(aMano.includes(b)) - Number(aMano.includes(a)))) {
    const id = puestos[r];
    if (id != null && gente.includes(id) && (aMano.includes(r) || cuantos(queda, id) < tope)) queda[r] = id;
  }
  return queda;
}
// Darle un rol a alguien a mano. Si queda con dos y quien lo tenía con ninguno, se cambian entre ellos.
export function darRol(puestos: Reparto, rol: Rol, a: number, gente: number[]): Reparto {
  const era = puestos[rol], van: Reparto = { ...puestos, [rol]: a };
  if (era == null || era === a || !gente.includes(era) || cuantos(van, a) <= cuantos(van, era) + 1) return van;
  const suyo = ROLES.find((r) => r !== rol && puestos[r] === a)!;
  return { ...van, [suyo]: era };
}
// «Sortear de nuevo» un rol: a otra persona. De las que hay, una que no deje a nadie repitiendo ni con más de lo que le toca.
export function otraPersona(puestos: Reparto, rol: Rol, gente: number[], ultima: Reparto = {}, azar: () => number = Math.random): Reparto | null {
  const tope = Math.ceil(ROLES.length / Math.max(1, gente.length));
  const van = gente.filter((id) => id !== puestos[rol]).map((id) => {
    const r = darRol(puestos, rol, id, gente);
    return { r, cuesta: 10 * gente.filter((x) => cuantos(r, x) > tope).length + ROLES.filter((x) => r[x] != null && r[x] === ultima[x]).length + azar() / 2 };
  });
  return van.length ? van.reduce((a, b) => (b.cuesta < a.cuesta ? b : a)).r : null;
}

// ---------- El Inicio de cada uno ----------

// Las áreas de una función (Responsables) y, de lo que carga solo el Hub, qué números mira primero cada una.
export const AREAS = [['direccion', 'Dirección'], ['ventas', 'Ventas'], ['produccion', 'Producción y logística'], ['administracion', 'Administración'], ['marketing', 'Marketing']] as const;
export type Area = (typeof AREAS)[number][0];
export const EN_INICIO = 5;
const PRIMERO: Record<Area, string[]> = {
  direccion: ['ventas_mes', 'venta_probable', 'entregas_a_tiempo', 'nc_abiertas', 'ventas_semana'],
  ventas: ['ventas_mes', 'ventas_semana', 'pedidos_nuevos', 'negocios_nuevos', 'venta_probable'],
  produccion: ['entregas_a_tiempo', 'pedidos_entregados', 'nc_abiertas', 'pedidos_nuevos'],
  administracion: ['ventas_mes', 'ventas_semana'],
  marketing: ['negocios_nuevos', 'pedidos_nuevos'],
};
// Los números que ve alguien en su Inicio. Si los eligió, esos. Si no, los que tiene a cargo y, hasta llegar a cinco, los de sus áreas.
// Los que tiene a cargo no se cortan: son los que tiene que mirar.
export function numerosDeInicio<N extends { id: number; duenio_id: number | null; fuente: string | null }>(ns: N[], yo: number, areas: Area[], elegidos: number[] | null): N[] {
  if (elegidos) return ns.filter((n) => elegidos.includes(n.id));
  const mios = ns.filter((n) => n.duenio_id === yo), orden = [...new Set(areas.flatMap((a) => PRIMERO[a]))];
  const otros = ns.filter((n) => n.duenio_id !== yo && n.fuente != null && orden.includes(n.fuente)).sort((a, b) => orden.indexOf(a.fuente!) - orden.indexOf(b.fuente!));
  return [...mios, ...otros.slice(0, Math.max(0, EN_INICIO - mios.length))];
}
