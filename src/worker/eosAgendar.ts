import type { Ctx, Env, User } from './env';
import { HttpError } from './env';
import { CALENDAR_SCOPE, type GEvent } from './calendar';
import { filaDe, guardar, type Cuerpo, type Uno } from './eosEquipos';
import { enTexto } from './eosVinculos';
import { serviceToken } from './google';
import { esHabil, feriados } from './ncPlazos';
import { diaAr, horaAr, instanteAr, sumarDias } from '../eosReglas';

// «Agendar» un uno a uno de EOS (docs/EOS.md): busca horarios libres en los calendarios de Google de los dos y, cuando uno de ellos
// elige, crea la reunión en el suyo con el otro invitado y el Meet. Nada se agenda solo. Lo pueden usar solo esos dos, y de la
// agenda del otro se ve nada más que cuándo pueden los dos. Si ya estaba agendada y no pasó, se mueve la misma.

const MIN = 60_000, DESDE = '09:00', HASTA = '18:00', DIAS_ADELANTE = 5, OPCIONES = 4;
export const DURACIONES = [15, 30, 45, 60];
type Ocupado = [number, number];

const api = (env: Env) => `${env.CALENDAR_API_URL ?? 'https://www.googleapis.com'}/calendar/v3/calendars/primary/events`;
async function pedir<T>(env: Env, mail: string, url: string, init: RequestInit = {}): Promise<{ status: number; data: T & { error?: { message?: string } } }> {
  const token = await serviceToken(env, mail, CALENDAR_SCOPE);
  const res = await fetch(url, { ...init, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' } });
  return { status: res.status, data: (await res.json().catch(() => ({}))) as T & { error?: { message?: string } } };
}
type EventoLeido = GEvent & { transparency?: string; eventType?: string };
// Cuándo está ocupada esa persona. No cuenta lo cancelado, lo que dejó como «disponible», lo que rechazó ni dónde trabaja ese día.
async function ocupados(env: Env, u: User, desde: number, hasta: number, menos: string | null): Promise<Ocupado[]> {
  const out: Ocupado[] = [];
  for (let pagina = '', i = 0; i < 4; i++) {
    const q = new URLSearchParams({ timeMin: new Date(desde).toISOString(), timeMax: new Date(hasta).toISOString(), singleEvents: 'true', maxResults: '250', ...(pagina ? { pageToken: pagina } : {}) });
    const { status, data } = await pedir<{ items?: EventoLeido[]; nextPageToken?: string }>(env, u.email, `${api(env)}?${q}`);
    if (status >= 400) throw new Error(`calendario de ${u.id}: ${data.error?.message ?? status}`);
    for (const e of data.items ?? []) {
      if (e.id === menos || e.status === 'cancelled' || e.transparency === 'transparent' || e.eventType === 'workingLocation' || (e.attendees ?? []).some((a) => a.self && a.responseStatus === 'declined')) continue;
      const a = e.start?.dateTime ? Date.parse(e.start.dateTime) : e.start?.date ? instanteAr(e.start.date, '00:00') : NaN, b = e.end?.dateTime ? Date.parse(e.end.dateTime) : e.end?.date ? instanteAr(e.end.date, '00:00') : NaN;
      if (Number.isFinite(a) && Number.isFinite(b)) out.push([a, b]);
    }
    if (!data.nextPageToken) break;
    pagina = data.nextPageToken;
  }
  return out;
}
const libre = (oc: Ocupado[], a: number, b: number) => !oc.some(([x, y]) => x < b && y > a);

async function elUno(env: Env, ctx: Ctx, id: string) {
  const { fila, e } = await filaDe<Uno>(env, ctx, 'eos_uno', id, 'ese uno a uno'), yo = ctx.user.id;
  if (fila.a_id !== yo && fila.b_id !== yo) throw new HttpError(403, 'Lo agenda una de las dos personas que tienen que hablar.');
  if (fila.resuelto_at || fila.archivado_at) throw new HttpError(409, 'Ese uno a uno ya está hablado.');
  const otro = await env.DB.prepare('SELECT * FROM users WHERE id = ? AND active = 1 AND deleted_at IS NULL').bind(fila.a_id === yo ? fila.b_id : fila.a_id).first<User>();
  if (!otro) throw new HttpError(409, 'La otra persona ya no está activa en el Hub.');
  return { fila, e, otro };
}
const duracion = (v: unknown) => { const n = Number(v ?? 30); if (!DURACIONES.includes(n)) throw new HttpError(400, `Duración: ${DURACIONES.join(', ')} minutos.`); return n; };
// El evento que ya tiene, si todavía no pasó: se busca lugar sin contarlo y se mueve ese.
const vigente = (f: Uno) => (f.agendado_evento && f.agendado_at && Date.parse(f.agendado_at) > Date.now() ? f.agendado_evento : null);
const SIN_CALENDARIO = 'No pude leer los dos calendarios. Agendalo desde Google Calendar.';

export async function horariosUno(env: Env, ctx: Ctx, id: string, minutos: number) {
  const dura = duracion(minutos), { fila, otro } = await elUno(env, ctx, id);
  if (!env.GOOGLE_SA_JSON) return { horarios: [], minutos: dura, error: SIN_CALENDARIO };
  const fer = await feriados(env.DB), hoy = diaAr(Date.now()), dias: string[] = [];
  for (let d = hoy, i = 0; dias.length < DIAS_ADELANTE && i < 30; i++, d = sumarDias(d, 1)) if (esHabil(d, fer)) dias.push(d);
  let oc: Ocupado[];
  try {
    const [a, b] = await Promise.all([ctx.user, otro].map((u) => ocupados(env, u, instanteAr(dias[0], DESDE), instanteAr(dias[dias.length - 1], HASTA), vigente(fila))));
    oc = [...a, ...b];
  } catch (x) { console.error('eos: horarios', (x as Error).message); return { horarios: [], minutos: dura, error: SIN_CALENDARIO }; }
  // Uno a la mañana y uno a la tarde de cada día, los primeros que haya: pocas opciones y repartidas.
  const horarios: string[] = [], antes = Date.now() + 60 * MIN;
  for (const d of dias) for (const [x, y] of [[DESDE, '13:00'], ['13:00', HASTA]]) {
    for (let t = instanteAr(d, x); t < instanteAr(d, y) && horarios.length < OPCIONES; t += 30 * MIN) {
      if (t < antes || t + dura * MIN > instanteAr(d, HASTA) || !libre(oc, t, t + dura * MIN)) continue;
      horarios.push(new Date(t).toISOString());
      break;
    }
  }
  return { horarios, minutos: dura, ...(horarios.length ? {} : { error: `No hay un rato libre para los dos en los próximos ${DIAS_ADELANTE} días hábiles.` }) };
}

export async function agendarUno(env: Env, ctx: Ctx, id: string, d: Cuerpo) {
  const dura = duracion(d.minutos), { fila, e, otro } = await elUno(env, ctx, id), t = Date.parse(String(d.inicio ?? '')), fin = t + dura * MIN;
  if (!Number.isFinite(t) || t < Date.now() || t > Date.now() + 60 * 86_400_000) throw new HttpError(400, 'Elegí un horario de los próximos dos meses.');
  if (!env.GOOGLE_SA_JSON) throw new HttpError(503, SIN_CALENDARIO);
  const ya = vigente(fila);
  let ev: GEvent | null = null;
  try {
    // El horario se eligió hace un rato: se mira de nuevo que siga libre para los dos.
    const [a, b] = await Promise.all([ctx.user, otro].map((u) => ocupados(env, u, t, fin, ya)));
    if (!libre([...a, ...b], t, fin)) throw new HttpError(409, 'Ese horario se ocupó recién. Elegí otro.');
    const cuando = { start: { dateTime: new Date(t).toISOString() }, end: { dateTime: new Date(fin).toISOString() } };
    let quien = ctx.user.email;
    if (ya && fila.agendado_por && fila.agendado_por !== ctx.user.id) quien = await env.DB.prepare('SELECT email FROM users WHERE id = ?').bind(fila.agendado_por).first<string>('email') ?? quien;
    if (ya) {
      const r = await pedir<GEvent>(env, quien, `${api(env)}/${encodeURIComponent(ya)}?sendUpdates=all`, { method: 'PATCH', body: JSON.stringify(cuando) });
      if (r.status < 400) ev = r.data;
      else if (r.status !== 404 && r.status !== 410) throw new Error(r.data.error?.message ?? String(r.status));   // si la borraron de Google, va una nueva
    }
    if (!ev) {
      const r = await pedir<GEvent>(env, ctx.user.email, `${api(env)}?sendUpdates=all&conferenceDataVersion=1`, { method: 'POST', body: JSON.stringify({
        summary: `Uno a uno: ${ctx.user.name} y ${otro.name}`, description: [`Para hablar: ${fila.titulo}`, ...(await enTexto(env, 'uno', fila.id)), '', `EOS, ${e.equipo.nombre}`].join('\n'), visibility: 'private', ...cuando, attendees: [{ email: otro.email }],
        conferenceData: { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } } } }) });
      if (r.status >= 400) throw new Error(r.data.error?.message ?? String(r.status));
      ev = r.data;
    }
  } catch (x) {
    if (x instanceof HttpError) throw x;
    console.error('eos: agendar', (x as Error).message);
    throw new HttpError(502, 'Google Calendar no dejó agendar. Probá de nuevo o agendalo desde Google Calendar.');
  }
  const at = new Date(t).toISOString(), movida = ya === ev.id;
  await guardar(env.DB, ctx, fila.equipo_id, [env.DB.prepare('UPDATE eos_uno SET agendado_at = ?, agendado_url = ?, agendado_evento = ?, agendado_por = ? WHERE id = ?')
    .bind(at, ev.htmlLink ?? null, ev.id, movida ? fila.agendado_por : ctx.user.id, fila.id)], { que: movida ? 'mover' : 'agendar', cosa: 'uno', cosa_id: fila.id, detalle: `${diaAr(t)} ${horaAr(t)}` });
  return { ok: true, agendado_at: at, agendado_url: ev.htmlLink ?? null, minutos: dura };
}
