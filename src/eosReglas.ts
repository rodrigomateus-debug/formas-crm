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

// Las últimas semanas cerradas (lunes a domingo), la más nueva primero. El lunes a la mañana ya cuenta la que terminó anoche.
export const semanasCerradas = (hoy: string, n = SEMANAS) => Array.from({ length: n }, (_, i) => sumarDias(lunesDe(hoy), -7 * (i + 1)));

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
