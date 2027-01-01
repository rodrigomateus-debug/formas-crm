import { useCallback, useEffect, useRef, useState } from 'react';
import { http, leerDeFondo, useAsync, useMeta, useToast, type User } from '../lib';
import { verNumero } from '../numeros';
import type { Vinculo } from './vinculos';
import { diaAr, DIAS, diaSemana, horaAr, type Area, type Asiste, type EstadoRoca, type Reparto, type Rol } from '../../../src/eosReglas';

// Lo que usan todas las pantallas de EOS (docs/EOS.md): los tipos de lo que contesta el servidor, el equipo abierto (que se
// actualiza solo cuando otro cambia algo) y cómo se escriben los números y las fechas.

export interface Equipo { id: number; nombre: string; lider_id: number; padre_id: number | null; dia: number; hora: string; minutos: number[]; meet_url: string | null; pregunta: string | null; version: number }
export interface EquipoCorto { id: number; nombre: string; lider_id: number; dia: number; hora: string; reunion_id: number | null }
export interface Numero { id: number; nombre: string; duenio_id: number | null; meta: number | null; regla: 'min' | 'max'; unidad: 'n' | 'pesos' | 'pct'; fuente: string | null; fuente_unidad: string | null; orden: number; valores: Array<number | null> }
export interface Hito { id: number; roca_id: number; titulo: string; vence: string; hecho_at: string | null; tarea_id: number | null }
export interface Roca {
  id: number; equipo_id: number; empresa: number; titulo: string; hecha_cuando: string | null; duenio_id: number | null; desde: string; vence: string; numero_id: number | null;
  num_desde: number | null; num_meta: number | null; meta_id: number | null; viene_de: number | null; sigue: string | null; estado: string; riesgo: string | null; hitos: Hito[]; valor: number | null; al: string | null; va: EstadoRoca; edita: boolean;
  vinculos?: Vinculo[];
  unidad?: Numero['unidad'];   // en el Inicio, la de su número, que puede ser de otra persona
}
export interface Asunto { vinculos?: Vinculo[]; id: number; titulo: string; detalle: string | null; plazo: 'semana' | 'trimestre'; de_id: number | null; origen: string | null; origen_id: number | null; votos_sala: number; proceso_id: number | null; solucion: string | null; resuelto_at: string | null; reunion_id: number | null; created_at: string; votos: number; mi_voto: boolean }
export interface Todo { vinculos?: Vinculo[]; id: number; titulo: string; duenio_id: number | null; vence: string; hecho_at: string | null; asunto_id: number | null; reunion_id: number | null; tarea_id: number | null }
export interface Uno { vinculos?: Vinculo[]; id: number; titulo: string; a_id: number; b_id: number; created_at: string; agendado_at: string | null; agendado_url: string | null }
export interface Titular { vinculos?: Vinculo[]; id: number; tipo: 'titular' | 'noticia' | 'reconocimiento' | 'cascada'; texto: string; de_id: number | null; para_id: number | null; valor: string | null; de_equipo: string | null; created_at: string }
export interface Notas { esperan: number[]; cargaron: number[]; vistas: boolean; promedio: number | null; lista: Array<{ user_id: number; nota: number; motivo: string | null }> }
export interface UnRol { rol: Rol; user_id: number; a_mano: number }
export interface Resumen { numeros: [number, number]; todos: [number, number]; resueltos: number }
export interface Grabacion {
  estado: 'grabando' | 'pausada' | 'procesando' | 'lista' | 'vacia' | 'error'; por: number | null; meet: boolean; ultimo_at: string; tramo_desde: string | null; segundos: number; mia: boolean;
  detalle: string | null; hay_texto: boolean; borrado_at: string | null; n: { pendientes: number; agregadas: number; descartadas: number } | null;
}
export interface Reunion {
  id: number; fecha: string; prevista: string | null; inicio: string; fin: string; minutos: number[]; modo: 'aca' | 'distancia'; auto: boolean; sonido: boolean; paso: number; paso_desde: string; paso_fin: string;
  pausada_at: string | null; asunto_id: number | null; asunto_desde: string | null; terminada_at: string | null; cascada: string | null; nota_clave: string; notas_at: string | null; resumen: Resumen | null;
  iniciada_por: number | null; atraso: number; conduce: boolean; asistencia: Record<string, Asiste>; roles: Reparto; notas: Notas; grabacion: Grabacion | null;
}
// Lo que cambia poco (src/worker/eosFijo.ts): Responsables, la Visión y The Formas Way de este equipo.
export interface Funcion { id: number; padre_id: number | null; nombre: string; user_id: number | null; persona: string | null; hace: string[]; area: Area | null; x: number | null; y: number | null; se_fue: boolean }
export interface Flecha { id: number; de_id: number; a_id: number; texto: string | null }
export interface Paso { texto: string; ruta: string | null; pantalla: string | null; abre: boolean }
export interface Proceso { id: number; nombre: string; duenio_id: number | null; numero_id: number | null; detalle_url: string | null; borrador: boolean; pasos: Paso[]; fallas: Array<{ id: number; titulo: string }>; edita: boolean }
export interface Vision { valores: string[]; foco: string | null; meta_10: string | null; marketing: string | null; foto_3: string[] }
export interface Fijo {
  funciones: Funcion[]; flechas: Flecha[]; vision: Vision | null; metas: Array<{ id: number; anio: number; titulo: string }>; procesos: Proceso[];
  equipos: { todos: boolean; lista: Array<{ id: number; nombre: string; manda: boolean; miembros: number[] }> };
}
export interface Todo1 {
  // `roles`: los de la reunión en curso o, si no hay, los de la próxima.
  equipo: Equipo; miembros: number[]; manda: boolean; conduce: boolean; roles: UnRol[]; ahora: string; hoy: string; semanas: string[]; puede_automaticos: boolean; puede_grabar: boolean; cercanos: Array<{ id: number; nombre: string }>;
  numeros: Numero[]; rocas: Roca[]; asuntos: Asunto[]; todos: Todo[]; uno: Uno[]; titulares: Titular[]; reunion: Reunion | null; anterior: Reunion | null; fijo: Fijo;
}
// El equipo abierto. `desfase`: cuánto se corre el reloj de esta compu del que lleva el servidor. `hacer` guarda y actualiza.
export interface Eos extends Todo1 { desfase: number; hacer: Hacer; graba_at: string | null }
export type Hacer = (method: string, path: string, body?: unknown, dicho?: string) => Promise<any>;

// Guardar y volver a leer, contando qué pasó.
export function useHacer(reload: () => void): Hacer {
  const toast = useToast(), leer = useRef(reload);
  leer.current = reload;
  return useCallback(async (method, path, body, dicho) => {
    try { const r = await http(method, path, body); if (dicho) toast(dicho); leer.current(); return r; } catch (e) { toast((e as Error).message, true); leer.current(); return null; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

export function useEquipo(id: number | null) {
  const [graba_at, setGrabaAt] = useState<string | null>(null);
  const { data, error, loading, reload } = useAsync(async () => {
    if (id == null) return null;
    const d = await http<Todo1>('GET', `/eos/equipos/${id}`);
    return { ...d, desfase: Date.parse(d.ahora) - Date.now() };
  }, [id], `eos-${id}`);
  const version = useRef(0);
  version.current = data?.equipo.version ?? 0;
  const enCurso = !!data?.reunion;
  // Durante la reunión todas las pantallas van juntas: se pregunta seguido, y se vuelve a leer solo si algo cambió.
  useEffect(() => {
    if (id == null) return;
    const t = setInterval(() => leerDeFondo<{ version: number; graba_at: string | null }>(`/eos/equipos/${id}/pulso`)
      .then((p) => { setGrabaAt(p.graba_at); if (p.version !== version.current) reload(); }, (e: Error) => { if (/no participás/.test(e.message)) reload(); }), enCurso ? 3000 : 20_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, enCurso]);
  const hacer = useHacer(reload);
  return { t: data ? { ...data, hacer, graba_at } as Eos : null, error, loading, reload };
}

// La hora del servidor, que avanza cada medio segundo mientras `anda`.
export function useAhora(desfase: number, anda = true) {
  const [ahora, setAhora] = useState(() => Date.now() + desfase);
  useEffect(() => {
    setAhora(Date.now() + desfase);
    if (!anda) return;
    const t = setInterval(() => setAhora(Date.now() + desfase), 500);
    return () => clearInterval(t);
  }, [desfase, anda]);
  return ahora;
}

export function usePersonas() {
  const { meta } = useMeta();
  const de = (id: number | null | undefined) => meta.users.find((u) => u.id === id);
  return {
    yo: meta.me.id, de,
    nombre: (id: number | null | undefined) => de(id)?.name ?? 'Sin responsable',
    pila: (id: number | null | undefined) => (de(id)?.name ?? 'Alguien').split(/\s+/)[0],
    // Quiénes pueden participar de EOS (lo mismo que `puedeParticipar` en el servidor).
    pueden: meta.users.filter((u: User) => u.active && !u.deleted_at && u.role !== 'viewer' && u.profile !== 'deposito').sort((a, b) => a.name.localeCompare(b.name, 'es')),
  };
}

const corta = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 1 });
// En la tabla, los pesos van en millones o en miles: entran trece semanas y se comparan de un vistazo.
export function verValor(v: number | null | undefined, unidad: string, enCelda = false) {
  if (v == null) return '';
  if (unidad === 'pct') return `${corta.format(v)} %`;
  if (unidad !== 'pesos') return verNumero(v);
  const a = Math.abs(v), t = a >= 1e6 ? `${corta.format(v / 1e6)} M` : a >= 1e4 ? `${corta.format(Math.round(v / 1e3))} mil` : verNumero(Math.round(v));
  return enCelda ? t : `$ ${t}`;
}
export const verMeta = (n: Pick<Numero, 'meta' | 'regla' | 'unidad'>) => (n.meta == null ? 'Sin meta' : `${n.regla === 'max' ? '≤' : '≥'} ${verValor(n.meta, n.unidad)}`);
// «4/1»: día y mes, sin el año, para las fechas de cada semana. En una lista, con el mes en letras.
export const dm = (dia: string) => `${Number(dia.slice(8, 10))}/${Number(dia.slice(5, 7))}`;
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
export const diaMes = (dia: string) => `${Number(dia.slice(8, 10))} ${MESES[Number(dia.slice(5, 7)) - 1]}`;
// «lun 4/1, 10:00»: cuándo es algo agendado.
export const cuando = (iso: string) => { const t = Date.parse(iso), d = diaAr(t); return `${DIAS[diaSemana(d)].slice(0, 3)} ${dm(d)}, ${horaAr(t)}`; };
