import type { Env, User } from './env';
import { now } from './env';
import { saludoDe } from './apodo';
import { APP_URL, avisosConfig, documentoMail, enviar, esc, fuerte, gris, renglon, seccion, tabla, tituloMail } from './avisos';
import { Budget, OutOfBudget } from './budget';
import { PUEDE } from './eosCambios';
import { diaCorto, proximas } from './eosFalta';
import { clave, vinculosDe, type Vinculo } from './eosVinculos';
import { diaAr, horaAr, NOMBRE_ROL, ROLES, seEspera, verNota } from '../eosReglas';
import { EMPRESA } from '../empresa';

// El resumen de cada reunión de EOS por mail (docs/EOS.md, «Lo de cada uno»): a los que participan, a cada uno el suyo, con sus
// to-dos primero. Sale un cuarto de hora después de terminar, para dar tiempo a corregir lo último. De la nota, el promedio si ya
// cargaron todos; si no, a quien le falta ponerla, el link. Lo que se habló y las propuestas de Claude no van: eso se ve en el Hub.

const ESPERA = 15 * 60_000, TARDE = 24 * 3600_000;
interface Fila { id: number; equipo_id: number; equipo: string; fecha: string; inicio: string; terminada_at: string; cascada: string | null; resumen: string | null; nota_clave: string; notas_at: string | null; mail_a: string | null }
interface Hacer { id: number; titulo: string; duenio_id: number | null; vence: string }

const p = (html: string, arriba = 10) => `<p style="margin:${arriba}px 0 0">${html}</p>`;
const link = (url: string, t: string) => `<a class="link" href="${esc(url)}" style="color:#000085;font-weight:600;text-decoration:underline;text-underline-offset:3px">${esc(t)}</a>`;

export async function mandarResumenes(env: Env, b: Budget = Budget.of(env), ahora = Date.now()) {
  const db = env.DB, { results } = await db.prepare(`SELECT r.id, r.equipo_id, e.nombre AS equipo, r.fecha, r.inicio, r.terminada_at, r.cascada, r.resumen, r.nota_clave, r.notas_at, r.mail_a
    FROM eos_reuniones r JOIN eos_equipos e ON e.id = r.equipo_id AND e.activo = 1 WHERE r.mail_at IS NULL AND r.terminada_at BETWEEN ? AND ? ORDER BY r.terminada_at LIMIT 5`)
    .bind(new Date(ahora - TARDE).toISOString(), new Date(ahora - ESPERA).toISOString()).all<Fila>();
  if (!results.length) return 0;
  const cfg = await avisosConfig(env);
  if (!cfg.enabled || !env.GOOGLE_SA_JSON) return 0;
  let n = 0;
  for (const r of results) {
    const [gente, asi, not, asu, tod, rol] = await db.batch([
      db.prepare(`SELECT u.* FROM eos_miembros m JOIN users u ON u.id = m.user_id AND ${PUEDE} WHERE m.equipo_id = ? ORDER BY u.id`).bind(r.equipo_id),
      db.prepare('SELECT a.user_id, a.estado FROM eos_asistencia a WHERE a.reunion_id = ?').bind(r.id),
      db.prepare('SELECT user_id, nota FROM eos_notas WHERE reunion_id = ?').bind(r.id),
      db.prepare('SELECT id, titulo, solucion FROM eos_asuntos WHERE reunion_id = ? AND resuelto_at IS NOT NULL ORDER BY resuelto_at').bind(r.id),
      db.prepare('SELECT id, titulo, duenio_id, vence FROM eos_todos WHERE equipo_id = ? AND archivado_at IS NULL AND hecho_at IS NULL ORDER BY vence, id').bind(r.equipo_id),
      db.prepare('SELECT rol, user_id FROM eos_roles WHERE equipo_id = ? AND reunion_id IS NULL').bind(r.equipo_id),
    ]);
    const personas = gente.results as unknown as User[], listos = new Set<number>(JSON.parse(r.mail_a ?? '[]') as number[]);
    const esperan = (asi.results as Array<{ user_id: number; estado: string }>).filter((a) => seEspera(a.estado)).map((a) => a.user_id), notas = (not.results as Array<{ user_id: number; nota: number }>).filter((x) => esperan.includes(x.user_id));
    const datos = {
      r, app: APP_URL(env), personas, asuntos: asu.results as unknown as Resuelto[], todos: tod.results as unknown as Hacer[],
      roles: rol.results as Array<{ rol: (typeof ROLES)[number]; user_id: number }>, proxima: (await proximas(db, diaAr(ahora), [r.equipo_id]))[0] ?? null,
      nota: r.notas_at && notas.length ? notas.reduce((a, x) => a + x.nota, 0) / notas.length : null, leFalta: (id: number) => !r.notas_at && esperan.includes(id) && !notas.some((x) => x.user_id === id),
    };
    let falla = false;
    for (const u of personas) {
      if (listos.has(u.id)) continue;
      // Cada uno ve lo vinculado según su perfil.
      const { asunto, text, html } = armar({ ...datos, vin: await vinculosDe(db, u, [...datos.asuntos.map((a) => ['asunto', a.id] as const), ...datos.todos.map((t) => ['todo', t.id] as const)]) }, u);
      try {
        await enviar(env, cfg, u.email, asunto, text, html, b);
      } catch (e) {
        if (e instanceof OutOfBudget) return n;   // sigue en la próxima corrida, desde donde quedó
        console.error('eos: mail de la reunión', r.id, (e as Error).message);
        falla = true;
        continue;
      }
      listos.add(u.id); n++;
      await db.prepare('UPDATE eos_reuniones SET mail_a = ? WHERE id = ?').bind(JSON.stringify([...listos]), r.id).run();
    }
    if (!falla) await db.prepare('UPDATE eos_reuniones SET mail_at = ? WHERE id = ?').bind(now(), r.id).run();
  }
  return n;
}

interface Resuelto { id: number; titulo: string; solucion: string | null }
interface Datos { r: Fila; app: string; personas: User[]; vin: Map<string, Vinculo[]>; asuntos: Resuelto[]; todos: Hacer[]; roles: Array<{ rol: (typeof ROLES)[number]; user_id: number }>; proxima: { fecha: string; hora: string } | null; nota: number | null; leFalta: (id: number) => boolean }
export function armar(d: Datos, u: User) {
  const { r } = d, mios = d.todos.filter((t) => t.duenio_id === u.id), otros = d.todos.filter((t) => t.duenio_id !== u.id), eos = `${d.app}/eos?e=${r.equipo_id}`;
  const quien = (id: number | null) => d.personas.find((x) => x.id === id)?.name.split(' ')[0] ?? 'Sin responsable';
  const res = r.resumen ? JSON.parse(r.resumen) as { numeros: [number, number]; todos: [number, number]; resueltos: number } : null;
  const miRol = ROLES.filter((x) => d.roles.some((y) => y.rol === x && y.user_id === u.id)).map((x) => NOMBRE_ROL[x]).join(' y ');
  // Lo vinculado, en un renglón abajo.
  const ver = (v: Vinculo) => (v.url?.startsWith('/') ? d.app + v.url : v.url), de = (k: string) => d.vin.get(k) ?? [];
  const conLinks = (k: string) => (de(k).length ? `<br>${de(k).map((v) => (v.url ? link(ver(v)!, v.nombre) : gris(v.nombre))).join(gris(' · '))}` : ''), enLineas = (k: string) => de(k).map((v) => `  ${v.nombre}${v.url ? `: ${ver(v)}` : ''}`);
  const intro = `Hola ${saludoDe(u)}, así quedó la reunión de ${r.equipo} del ${diaCorto(r.fecha)}.`, text = [intro, ''], partes: string[] = [];
  const bloque = (titulo: string, html: string, lineas: string[]) => { partes.push(seccion(tituloMail(titulo) + html)); text.push(titulo, ...lineas, ''); };
  if (d.leFalta(u.id)) bloque('Falta tu nota', p(link(`${d.app}/nota/${r.nota_clave}`, 'Poner mi nota')) + p(gris('El resultado se ve cuando cargaron todos.'), 2), [`${d.app}/nota/${r.nota_clave}`]);
  bloque('Tus to-dos', mios.length ? mios.map((t) => p(`${fuerte(t.titulo)}<br>${gris(`Vence el ${diaCorto(t.vence)}`)}${conLinks(clave('todo', t.id))}`)).join('') + p(link(`${d.app}/?eos=1`, 'Pasarlos a mis recordatorios'), 14) : p(gris('No te quedó ninguno.')),
    mios.length ? mios.flatMap((t) => [`• ${t.titulo} · vence el ${diaCorto(t.vence)}`, ...enLineas(clave('todo', t.id))]) : ['No te quedó ninguno.']);
  if (d.asuntos.length) bloque('Asuntos resueltos', d.asuntos.map((a) => p(`${fuerte(a.titulo)}${a.solucion ? `<br>${esc(a.solucion)}` : ''}${conLinks(clave('asunto', a.id))}`)).join(''), d.asuntos.flatMap((a) => [`• ${a.titulo}${a.solucion ? `: ${a.solucion}` : ''}`, ...enLineas(clave('asunto', a.id))]));
  if (otros.length) bloque('Los to-dos de los demás', tabla(otros.map((t) => renglon(quien(t.duenio_id), `${esc(t.titulo)} ${gris(diaCorto(t.vence))}`)).join('')), otros.map((t) => `• ${quien(t.duenio_id)}: ${t.titulo} · ${diaCorto(t.vence)}`));
  if (r.cascada) bloque('Para contarle a los equipos', p(esc(r.cascada).replace(/\n/g, '<br>')), [r.cascada]);
  const filas: Array<[string, string]> = [['Duró', `de ${horaAr(Date.parse(r.inicio))} a ${horaAr(Date.parse(r.terminada_at))}`]];
  if (res?.numeros[1]) filas.push(['Números en meta', `${res.numeros[0]} de ${res.numeros[1]}`]);
  if (res?.todos[1]) filas.push(['To-dos hechos', `${res.todos[0]} de ${res.todos[1]}`]);
  if (d.nota != null) filas.push(['Nota', verNota(d.nota)]);
  if (d.proxima) filas.push(['La próxima', `${diaCorto(d.proxima.fecha)} a las ${d.proxima.hora}`]);
  if (miRol) filas.push(['Tu rol', miRol]);
  bloque('Cómo fue', tabla(filas.map(([k, v]) => renglon(k, esc(v))).join('')), filas.map(([k, v]) => `${k}: ${v}`));
  text.push(`Abrí EOS en ${EMPRESA.hub}: ${eos}`);
  return { asunto: `Reunión de ${r.equipo}: ${mios.length ? `te ${mios.length === 1 ? 'quedó 1 to-do' : `quedaron ${mios.length} to-dos`}` : 'cómo quedó'}`, text: text.join('\n'),
    html: documentoMail(intro, partes.join(''), `<a class="link" href="${esc(eos)}" style="color:#000085">Abrir EOS en ${EMPRESA.hub}</a><br>`) };
}
