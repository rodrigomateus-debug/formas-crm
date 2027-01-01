import { Hono } from 'hono';
import type { Ctx, Env } from './env';
import { HttpError, now } from './env';
import { guardar } from './eosCambios';
import { cuerpo, entrar, esSuya, filaDe, laQueSigue, retirarLaQueSigue, RETIRADA, texto, type Entrada, type Roca } from './eosEquipos';
import { soltar } from './eosTareas';
import { copiar } from './eosVinculos';
import { claveTrimestre, diaAr, enMeta, instanteAr, pasaA, SIGUE, sumarDias, trimestreACerrar, trimestreDe, trimestreDeClave, trimestreSiguiente, verTrimestre, type Sigue, type Trimestre } from '../eosReglas';

// EOS, el trimestre (docs/EOS.md): el informe de los tres meses, el cierre de las rocas y las que siguen.
//
// Lo ve quien participa de ese equipo, y nadie más (`entrar`): las rocas de la empresa están solo en Dirección. Una roca la cierra
// su responsable o quien lidera; cómo sigue una de la empresa lo decide quien lidera.
//
// El informe no se guarda: sale siempre de lo cargado. Una roca es del trimestre en que vence. De las notas va solo el promedio, y
// de las reuniones en las que ya cargaron todos.

type App = { Bindings: Env; Variables: { ctx: Ctx } };
export const eosTrimestreApi = new Hono<App>();

const corto = (t: Trimestre) => ({ clave: claveTrimestre(t), nombre: verTrimestre(t), desde: t.desde, hasta: t.hasta });
interface Fila extends Roca { hitos: number; hechos: number; viene_vence: string | null; viene_como: string | null; viene_titulo: string | null }

async function informeDe(db: D1Database, equipoId: number, t: Trimestre, rocas: Array<{ vence: string; estado: string }>) {
  const ini = new Date(instanteAr(t.desde, '00:00')).toISOString(), fin = new Date(instanteAr(sumarDias(t.hasta, 1), '00:00')).toISOString();
  const [asu, reu, not, num, val] = await db.batch([
    // Lo que estuvo sobre la mesa: lo que se resolvió en el trimestre y lo que quedó pendiente al terminar. Lo borrado no cuenta.
    db.prepare(`SELECT COALESCE(SUM(CASE WHEN resuelto_at >= ?2 AND resuelto_at < ?3 THEN 1 ELSE 0 END), 0) AS si, COUNT(*) AS todos FROM eos_asuntos
      WHERE equipo_id = ?1 AND created_at < ?3 AND (resuelto_at >= ?2 OR (resuelto_at IS NULL AND archivado_at IS NULL))`).bind(equipoId, ini, fin),
    db.prepare('SELECT id, resumen FROM eos_reuniones WHERE equipo_id = ? AND terminada_at IS NOT NULL AND fecha BETWEEN ? AND ?').bind(equipoId, t.desde, t.hasta),
    db.prepare(`SELECT ROUND(AVG(una), 1) AS nota, COUNT(*) AS de FROM (SELECT AVG(n.nota) AS una FROM eos_reuniones r JOIN eos_asistencia a ON a.reunion_id = r.id AND a.estado IN ('presente', 'tarde') JOIN eos_notas n ON n.reunion_id = r.id AND n.user_id = a.user_id
      WHERE r.equipo_id = ? AND r.terminada_at IS NOT NULL AND r.notas_at IS NOT NULL AND r.fecha BETWEEN ? AND ? GROUP BY r.id)`).bind(equipoId, t.desde, t.hasta),
    db.prepare('SELECT id, nombre, duenio_id, meta, regla, unidad FROM eos_numeros WHERE equipo_id = ? AND archivado_at IS NULL AND meta IS NOT NULL ORDER BY orden, id').bind(equipoId),
    // Una semana es del trimestre en el que termina.
    db.prepare('SELECT v.numero_id, v.semana, v.valor FROM eos_valores v JOIN eos_numeros n ON n.id = v.numero_id WHERE n.equipo_id = ? AND n.archivado_at IS NULL AND v.valor IS NOT NULL AND v.semana BETWEEN ? AND ? ORDER BY v.semana')
      .bind(equipoId, sumarDias(t.desde, -6), sumarDias(t.hasta, -6)),
  ]);
  const a = asu.results[0] as { si: number; todos: number }, n = not.results[0] as { nota: number | null; de: number }, reuniones = reu.results as Array<{ resumen: string | null }>;
  const todos = reuniones.flatMap((r) => (r.resumen ? [(JSON.parse(r.resumen) as { todos: [number, number] }).todos] : []));
  const valores = val.results as Array<{ numero_id: number; valor: number }>, suyas = rocas.filter((r) => r.vence >= t.desde && r.vence <= t.hasta && r.estado !== 'baja');
  const numeros = (num.results as Array<{ id: number; nombre: string; duenio_id: number | null; meta: number; regla: string; unidad: string }>).map((x) => {
    const v = valores.filter((y) => y.numero_id === x.id).map((y) => y.valor), bien = v.filter((y) => enMeta(y, x.meta, x.regla)).length;
    return { ...x, semanas: v.length, bien, ultimo: v.at(-1) ?? null, en_meta: v.length ? bien * 2 > v.length : null };
  });
  const con = numeros.filter((x) => x.semanas);
  return {
    reuniones: reuniones.length, rocas: [suyas.filter((r) => r.estado === 'hecha').length, suyas.length], asuntos: [a.si, a.todos], todos: [todos.reduce((s, x) => s + x[0], 0), todos.reduce((s, x) => s + x[1], 0)],
    // `numeros`: en cuántos estuvo en meta más de la mitad de las semanas. Con la meta que tienen hoy.
    nota: n.nota, notas: n.de, numeros: [con.filter((x) => x.en_meta).length, con.length], detalle: numeros,
  };
}

export async function trimestreDelEquipo(env: Env, ctx: Ctx, e: Entrada, clave: string | undefined, ahora = Date.now()) {
  const db = env.DB, id = e.equipo.id, hoy = diaAr(ahora), pedido = trimestreDeClave(clave);
  if (clave && !pedido) throw new HttpError(400, 'Trimestre: año y número, por ejemplo 2027-1.');
  const [roc, fec] = await db.batch([
    db.prepare(`SELECT r.*, (SELECT COUNT(*) FROM eos_hitos h WHERE h.roca_id = r.id) AS hitos, (SELECT COUNT(*) FROM eos_hitos h WHERE h.roca_id = r.id AND h.hecho_at IS NOT NULL) AS hechos,
      p.vence AS viene_vence, p.sigue AS viene_como, p.titulo AS viene_titulo FROM eos_rocas r LEFT JOIN eos_rocas p ON p.id = r.viene_de WHERE r.equipo_id = ? AND NOT ${RETIRADA} ORDER BY r.empresa DESC, r.vence, r.id`).bind(id),
    db.prepare('SELECT DISTINCT substr(fecha, 1, 7) AS mes FROM eos_reuniones WHERE equipo_id = ? AND terminada_at IS NOT NULL').bind(id),
  ]);
  const rocas = roc.results as unknown as Fila[], actual = trimestreDe(hoy), toca = trimestreACerrar(hoy, rocas), t = pedido ?? toca, sig = trimestreSiguiente(t);
  const dentro = (r: Fila, x: Trimestre) => r.vence >= x.desde && r.vence <= x.hasta;
  const ver = (r: Fila) => ({
    id: r.id, titulo: r.titulo, duenio_id: r.duenio_id, empresa: e.equipo.padre_id ? 0 : r.empresa, vence: r.vence, estado: r.estado, sigue: r.sigue, hitos: [r.hechos, r.hitos], con_numero: !!r.numero_id,
    viene: r.viene_de && r.viene_vence ? { de: verTrimestre(trimestreDe(r.viene_vence)), como: r.viene_como, titulo: r.viene_titulo } : null,
    edita: e.manda || (r.duenio_id === ctx.user.id && !(r.empresa && r.sigue)), decide: e.manda || (!r.empresa && r.duenio_id === ctx.user.id), pasa_a: verTrimestre(pasaA(r.vence, hoy)),
  });
  // Los trimestres con algo para mirar, del más nuevo al más viejo.
  const claves = new Set([claveTrimestre(actual), claveTrimestre(toca), claveTrimestre(t), ...[...rocas.map((r) => r.vence), ...(fec.results as Array<{ mes: string }>).map((x) => `${x.mes}-01`)].filter((x) => x <= actual.hasta).map((x) => claveTrimestre(trimestreDe(x)))]);
  return {
    hoy, trimestre: corto(t), siguiente: corto(sig), otros: [...claves].sort().reverse().slice(0, 8).map((k) => corto(trimestreDeClave(k)!)),
    informe: await informeDe(db, id, t, rocas), manda: e.manda,
    // Las del trimestre y, si es el que se está cerrando, las que quedaron abiertas de antes.
    cerrar: rocas.filter((r) => dentro(r, t) || (claveTrimestre(t) === claveTrimestre(toca) && r.estado === 'abierta' && r.vence < t.desde)).map(ver),
    nuevas: rocas.filter((r) => dentro(r, sig)).map(ver),
  };
}
eosTrimestreApi.get('/eos/equipos/:id/trimestre', async (c) => {
  const ctx = c.get('ctx'), e = await entrar(c.env, ctx, Number(c.req.param('id')));
  return c.json(await trimestreDelEquipo(c.env, ctx, e, c.req.query('de')));
});

// Cerrar una roca: `hecha` true o false; vacía la vuelve a abrir. Si no se hizo, `sigue` dice cómo: «pasa» al trimestre que viene tal
// cual, «achica» (con `titulo`, lo que sí se puede hacer) o «baja». La que sigue es otra roca, así el informe de cada trimestre no
// cambia, y se lleva responsable, número, meta del año y vínculos. Cambiar de idea no borra nada.
eosTrimestreApi.put('/eos/rocas/:id/cierre', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), db = c.env.DB, hoy = diaAr(Date.now()), at = now(), { fila: r, e } = await filaDe<Roca>(c.env, ctx, 'eos_rocas', c.req.param('id'), 'esa roca');
  esSuya(ctx, e, r);
  if (![true, false, null].includes(d.hecha as boolean | null)) throw new HttpError(400, 'hecha: true, false, o null para volver a abrirla.');
  const sigue = d.hecha === false && d.sigue ? String(d.sigue) as Sigue : null, titulo = sigue === 'achica' ? texto(d.titulo, 'qué parte sí se puede hacer', 160) : r.titulo;
  if (sigue && !SIGUE.includes(sigue)) throw new HttpError(400, `sigue: ${SIGUE.join(', ')}.`);
  if ((sigue || r.sigue) && r.empresa && !e.manda) throw new HttpError(403, 'Cómo sigue una roca de la empresa lo decide quien lidera el equipo.');
  const estado = d.hecha == null ? 'abierta' : d.hecha ? 'hecha' : 'no_hecha', a = pasaA(r.vence, hoy), va: D1PreparedStatement[] = [], despues: D1PreparedStatement[] = [];
  if (sigue === 'pasa' || sigue === 'achica') {
    const otra = await laQueSigue(db, r.id);
    if (otra && otra.estado !== 'abierta' && otra.estado !== 'baja') throw new HttpError(409, 'La roca con la que siguió ya se cerró: no se puede cambiar cómo terminó esta.');
    // Lo que faltaba pasa con la fecha del cierre: el día de antes ya no sirve. La que se achica empieza sin hitos.
    const hitos = (cual: string, ...v: unknown[]) => db.prepare(`INSERT INTO eos_hitos (roca_id, titulo, vence) SELECT ${cual}, titulo, ? FROM eos_hitos WHERE roca_id = ? AND hecho_at IS NULL ORDER BY vence, id`).bind(...v, a.hasta, r.id);
    // Ya había una: vuelve con lo que le hayan cambiado. El título se pone de nuevo si antes se había elegido seguir de otra forma.
    if (otra) {
      va.push(db.prepare("UPDATE eos_rocas SET estado = 'abierta', cerrada_at = NULL, titulo = ? WHERE id = ?").bind(sigue === 'pasa' && r.sigue === 'pasa' ? otra.titulo : titulo, otra.id));
      if (sigue === 'pasa' && !(await db.prepare('SELECT 1 FROM eos_hitos WHERE roca_id = ?').bind(otra.id).first())) va.push(hitos('?', otra.id));
    }
    else {
      const meta = r.meta_id ? await db.prepare('SELECT id FROM eos_metas WHERE id = ? AND anio = ?').bind(r.meta_id, a.anio).first<number>('id') : null;   // la meta es de un año: si cambió, se elige de nuevo
      const dato = r.numero_id ? await db.prepare('SELECT v.valor FROM eos_valores v JOIN eos_numeros n ON n.id = v.numero_id AND n.archivado_at IS NULL WHERE v.numero_id = ? AND v.valor IS NOT NULL ORDER BY v.semana DESC LIMIT 1').bind(r.numero_id).first<number>('valor') : null;
      va.push(db.prepare(`INSERT INTO eos_rocas (equipo_id, empresa, titulo, hecha_cuando, duenio_id, desde, vence, numero_id, num_desde, num_meta, meta_id, viene_de, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(r.equipo_id, r.empresa, titulo, sigue === 'pasa' ? r.hecha_cuando : null, r.duenio_id && e.miembros.includes(r.duenio_id) ? r.duenio_id : null, a.desde > hoy ? a.desde : hoy, a.hasta,
          r.numero_id, r.numero_id ? dato ?? r.num_desde : null, r.num_meta, meta, r.id, ctx.user.id, at));
      if (sigue === 'pasa') va.push(hitos('(SELECT MAX(id) FROM eos_rocas)'));
      despues.push(copiar(db, ctx, ['roca', r.id], 'roca'));
    }
  } else va.push(...await retirarLaQueSigue(db, r));
  if (estado !== 'abierta') va.push(...soltar(db, 'hito', 'hecho_at IS NULL AND roca_id = ?', r.id));
  va.push(db.prepare('UPDATE eos_rocas SET estado = ?, cerrada_at = ?, sigue = ? WHERE id = ?').bind(estado, estado === 'abierta' ? null : r.estado === estado ? r.cerrada_at : at, sigue, r.id));
  await guardar(db, ctx, r.equipo_id, va, { que: estado, cosa: 'roca', cosa_id: r.id, detalle: [r.titulo, sigue === 'baja' ? 'se baja' : sigue && `${sigue === 'pasa' ? 'pasa' : 'se achica y pasa'} a ${verTrimestre(a)}`].filter(Boolean).join(': ') }, despues);
  return c.json({ ok: true, id: r.id, estado, sigue, pasa_a: sigue && sigue !== 'baja' ? { ...corto(a), id: (await laQueSigue(db, r.id))!.id } : null });
});
