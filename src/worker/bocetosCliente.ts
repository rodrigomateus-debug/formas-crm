import { EMPRESA } from '../empresa';
import { createActivity } from './activities';
import { esMarketing, esDeposito, esOperaciones, mailVisibleSql, puedeVer, restringido, visibleSql } from './alcance';
import { associate, primaryCompanyId } from './associations';
import { canWrite } from './auth';
import { SEND_SCOPE } from './avisos';
import { bocetoPorId, bocetosDe, familia, type Boceto } from './bocetos';
import { bocetosPorProducto, estadoArchivo, ultimoBoceto, type EstadoArchivo } from './bocetoRegla';
import { textoParaCliente } from './bocetosClienteTexto';
import { bajarArchivo, miniaturaDrive } from './drive';
import { comercialesYBackoffice } from './entregaReal';
import type { Ctx, Env, User } from './env';
import { HttpError, now } from './env';
import type { FotoMail } from './fotosMail';
import { serviceToken } from './google';
import { MAIL_OK, MAX_ARCHIVOS, mimeConAdjuntos, type Archivo } from './mailImpresor';
import { Meta } from './meta';
import { visiblePipelineIds } from './pipelines';
import { orderProducts } from './productos';
import { createRecord, emailDomain, FREE_MAIL, normDomain, updateRecord } from './records';
import { asociados } from './tareaCliente';

// Mandarle los bocetos al cliente por mail (Ro, 24/12/2026: «mandarle los bocetos adjuntos en un mail, también a los clientes»).
// Sale desde la casilla de quien lo manda, con los archivos adjuntos y la imagen de cada uno a la vista. El cliente contesta el
// mail y la comercial marca qué dijo de cada producto. Mientras tanto el boceto está «Esperando al cliente» (bocetoRegla.ts):
// Producción lo ve y el Hub pregunta antes de imprimir, sin bloquear. Lo que no se manda para aprobar sigue como siempre.
//
// - A quién: nunca se supone. Se propone el último a quien se le mandó o el contacto del pedido o de su negocio; los demás de la
//   empresa se ofrecen. Al salir, queda en el pedido.
// - Un mail a una casilla de la casa es una prueba: sale, pero no cambia cómo está el boceto ni queda en la ficha.
// - Lo que contesta el cliente entra solo por Gmail (gmail.ts); acá se lo busca por el hilo.

type Rec = { id: number; object_type: string; name: string; props: string; owner_id: number | null };
export type Respuesta = 'aprobado' | 'cambios';
export const puedeMandarAlCliente = (u: User) => u.role !== 'viewer' && !esMarketing(u) && !esOperaciones(u) && !esDeposito(u);
const deLaCasa = (mail: string) => EMPRESA.dominiosInternos.includes(mail.split('@')[1] ?? '');
const json = (v: unknown) => JSON.stringify(v);
const pila = (s: unknown) => String(s ?? '').trim().split(/\s+/)[0] ?? '';

function dePedidoONegocio(rec: Rec) {
  if (rec.object_type !== 'order' && rec.object_type !== 'deal') throw new HttpError(400, 'Los bocetos se mandan desde un pedido o un negocio.');
}

// ---------- Qué se puede mandar y a quién ----------

export interface ProductoCliente { clave: string; nombre: string; cantidad: number | null; foto: string | null; entregado: boolean; boceto: (Pick<Boceto, 'id' | 'version' | 'nombre' | 'mime' | 'size' | 'cliente' | 'cliente_dijo'> & { estado: EstadoArchivo }) | null }

async function productosDe(env: Env, rec: Rec): Promise<ProductoCliente[]> {
  const bocetos = await bocetosDe(env.DB, rec.id);
  type P = Omit<ProductoCliente, 'boceto'> & { claves: string[] };
  const lista: P[] = [];
  if (rec.object_type === 'order') {
    const r = await orderProducts(env, rec.id, JSON.parse(rec.props));
    const grupos = (r as { grupos?: Record<string, { nombre: string }> | null }).grupos;
    const deGrupo = new Map<string, P>();
    for (const it of r.items) {
      if (it.tipo === 'servicio') continue;
      const clave = it.code || it.name, entregado = /^entregad/i.test((it.status ?? '').trim());
      const ya = it.grupo ? deGrupo.get(it.grupo) : undefined;
      if (ya) { ya.claves.push(clave); ya.cantidad = (ya.cantidad ?? 0) + (it.quantity ?? 0); ya.foto ??= it.image_url ?? null; ya.entregado &&= entregado; continue; }
      const p: P = { clave, claves: [clave], nombre: (it.grupo && grupos?.[it.grupo]?.nombre) || it.name, cantidad: it.quantity ?? null, foto: it.image_url ?? null, entregado };
      if (it.grupo) deGrupo.set(it.grupo, p);
      lista.push(p);
    }
  }
  const resumir = (b: Boceto | null) => b && { id: b.id, version: b.version, nombre: b.nombre, mime: b.mime, size: b.size, estado: estadoArchivo(b), cliente: b.cliente, cliente_dijo: b.cliente_dijo };
  const deCada = bocetosPorProducto(bocetos, lista), usados = new Set(deCada.flat().map((b) => b.id));
  const out: ProductoCliente[] = lista.map(({ claves: _, ...p }, i) => ({ ...p, boceto: resumir(ultimoBoceto(deCada[i])) }));
  // En un negocio, todos; en un pedido, los que no son de ninguno de sus productos.
  const sueltos = new Map<string, Boceto[]>();
  for (const b of bocetos) if (!usados.has(b.id)) { const k = b.producto ?? b.producto_nombre ?? ''; sueltos.set(k, [...(sueltos.get(k) ?? []), b]); }
  for (const [k, bs] of sueltos) out.push({ clave: k, nombre: bs[0].producto_nombre || 'Boceto general', cantidad: null, foto: null, entregado: false, boceto: resumir(ultimoBoceto(bs)) });
  return out;
}

export interface ContactoCliente { id: number; nombre: string; email: string | null; de: 'pedido' | 'negocio' | 'empresa' }
async function contactosDe(db: D1Database, user: User, rec: Rec, empresa: number | null): Promise<ContactoCliente[]> {
  const negocios = rec.object_type === 'order' ? (await asociados(db, [rec.id], 'deal')).map((d) => d.id) : [];
  const [suyos, deNegocios, deEmpresa] = [await asociados(db, [rec.id], 'contact'), await asociados(db, negocios, 'contact'), await asociados(db, empresa ? [empresa] : [], 'contact')];
  const out: ContactoCliente[] = [];
  for (const [xs, de] of [[suyos, rec.object_type === 'order' ? 'pedido' : 'negocio'], [deNegocios, 'negocio'], [deEmpresa, 'empresa']] as const) {
    for (const r of xs) if (!out.some((o) => o.id === r.id) && await puedeVer(db, user, { id: r.id, object_type: 'contact', owner_id: r.owner_id })) out.push({ id: r.id, nombre: r.name, email: r.email?.toLowerCase() || null, de });
  }
  return out;
}

export interface EnvioCliente {
  id: number; at: string; para: string; asunto: string; quien: string | null; confirmado: boolean; pide_aprobar: boolean; contesto: Array<{ id: number; at: string; de: string; texto: string }>;
  items: Array<{ boceto_id: number; producto: string; version: number; mime: string | null; respuesta: Respuesta | null; comentario: string | null; respondido_at: string | null; por: string | null; vigente: boolean }>;
}
type FilaEnvio = { id: number; at: string; para: string; cc: string; asunto: string; estado: string; pide_aprobar: number; user_id: number; quien: string | null; thread_id: string | null; message_id: string; contact_id: number | null; record_id: number };

// Los mails con bocetos de este registro. En un pedido, también los que salieron desde su negocio con el mismo archivo.
async function filasEnvios(db: D1Database, recordId: number) {
  return (await db.prepare(`SELECT e.*, u.name AS quien FROM boceto_envios e LEFT JOIN users u ON u.id = e.user_id WHERE e.id IN (
      SELECT id FROM boceto_envios WHERE record_id = ?1
      UNION SELECT i.envio_id FROM bocetos b CROSS JOIN bocetos o ON o.id = b.origen_id AND o.drive_id = b.drive_id CROSS JOIN boceto_envio_items i ON i.boceto_id = o.id
        WHERE b.record_id = ?1 AND b.archived = 0 AND b.cliente IS NOT NULL) ORDER BY e.at DESC, e.id DESC LIMIT 20`).bind(recordId).all<FilaEnvio>()).results;
}

// Lo que escribió el cliente, sin lo citado abajo.
export function sinCita(s: string) {
  const corte = /^(\s*>|\s*(El|On) .{5,200}(escribi[oó]|wrote)\s*:?\s*$|\s*-{2,}\s*(Original|Mensaje|Forwarded)|\s*(De|From): .+@)/im.exec(s.replace(/\r/g, ''));
  const t = (corte && corte.index > 0 ? s.replace(/\r/g, '').slice(0, corte.index) : s).replace(/\n{3,}/g, '\n\n').trim();
  return t.length > 1500 ? `${t.slice(0, 1500)}…` : t;
}
async function respuestasDe(db: D1Database, user: User, filas: FilaEnvio[]) {
  const hilos = filas.filter((f) => f.thread_id);
  if (!hilos.length) return new Map<string, EnvioCliente['contesto']>();
  // Los mails que trae Gmail quedan en la ficha del contacto: se los busca por ahí y después por el hilo.
  const mails = [...new Set(filas.map((f) => f.para))];
  const { results } = await db.prepare(`SELECT DISTINCT a.id, a.occurred_at AS at, a.thread_id, a.body, COALESCE(json_extract(a.meta, '$.from'), '') AS de FROM (
        SELECT value AS id FROM json_each(?1) UNION SELECT r.id FROM json_each(?2) j CROSS JOIN records r INDEXED BY records_email ON r.email = j.value AND r.object_type = 'contact'
      ) q CROSS JOIN activity_links l ON l.record_id = q.id CROSS JOIN activities a ON a.id = l.activity_id
    WHERE a.type = 'email' AND a.direction = 'in' AND a.archived = 0 AND a.thread_id IN (SELECT value FROM json_each(?3)) AND ${mailVisibleSql('a', user)}
    ORDER BY a.occurred_at DESC LIMIT 40`).bind(json([...new Set(filas.flatMap((f) => [f.record_id, f.contact_id]).filter(Boolean))]), json(mails), json([...new Set(hilos.map((f) => f.thread_id))]))
    .all<{ id: number; at: string; thread_id: string; body: string; de: string }>();
  const out = new Map<string, EnvioCliente['contesto']>();
  for (const r of results) out.set(r.thread_id, [...(out.get(r.thread_id) ?? []), { id: r.id, at: r.at, de: r.de, texto: sinCita(r.body) }]);
  return out;
}

async function enviosDe(db: D1Database, user: User, filas: FilaEnvio[]): Promise<EnvioCliente[]> {
  if (!filas.length) return [];
  const { results } = await db.prepare(`SELECT i.envio_id, i.boceto_id, i.respuesta, i.comentario, i.respondido_at, u.name AS por, b.producto_nombre, b.nombre, b.version, b.mime,
      b.archived = 0 AND NOT EXISTS (SELECT 1 FROM bocetos n WHERE n.record_id = b.record_id AND n.id > b.id AND n.archived = 0 AND n.producto IS b.producto AND n.producto_nombre IS b.producto_nombre) AS vigente
    FROM boceto_envio_items i CROSS JOIN bocetos b ON b.id = i.boceto_id LEFT JOIN users u ON u.id = i.respondido_por
    WHERE i.envio_id IN (SELECT value FROM json_each(?)) ORDER BY i.boceto_id`).bind(json(filas.map((f) => f.id)))
    .all<{ envio_id: number; boceto_id: number; respuesta: Respuesta | null; comentario: string | null; respondido_at: string | null; por: string | null; producto_nombre: string | null; nombre: string; version: number; mime: string | null; vigente: number }>();
  const mails = await respuestasDe(db, user, filas);
  return filas.map((f) => ({ id: f.id, at: f.at, para: f.para, asunto: f.asunto, quien: f.quien, confirmado: f.estado === 'enviado', pide_aprobar: !!f.pide_aprobar,
    // Con varios mails en el mismo hilo, lo que contestó antes de este era de otro.
    contesto: (f.thread_id ? mails.get(f.thread_id) ?? [] : []).filter((m) => m.at >= f.at),
    items: results.filter((i) => i.envio_id === f.id).map((i) => ({ boceto_id: i.boceto_id, producto: i.producto_nombre || i.nombre, version: i.version, mime: i.mime, respuesta: i.respuesta,
      comentario: i.comentario, respondido_at: i.respondido_at, por: i.por, vigente: !!i.vigente })) }));
}

export async function paraElCliente(env: Env, ctx: Ctx, rec: Rec) {
  dePedidoONegocio(rec);
  const db = env.DB, user = ctx.user, empresa = await primaryCompanyId(db, rec.id);
  const [productos, contactos, filas, emp, firma, gente] = await Promise.all([
    productosDe(env, rec), contactosDe(db, user, rec, empresa), filasEnvios(db, rec.id),
    empresa ? db.prepare('SELECT id, name, domain FROM records WHERE id = ?').bind(empresa).first<{ id: number; name: string; domain: string | null }>() : null,
    db.prepare('SELECT firma FROM sec_casillas WHERE user_id = ?').bind(user.id).first<{ firma: string }>(),
    comercialesYBackoffice(db, rec.id),
  ]);
  const ultimo = filas.find((f) => !deLaCasa(f.para));
  const sugerido = contactos.find((c) => c.email && c.email === ultimo?.para) ?? contactos.find((c) => c.email && c.de !== 'empresa') ?? null;
  const otros = gente.vendedores.includes(user.id) ? [] : gente.vendedores;
  const cc = otros.length ? (await db.prepare('SELECT email FROM users WHERE id IN (SELECT value FROM json_each(?)) AND active = 1').bind(json(otros)).all<{ email: string }>()).results.map((u) => u.email) : [];
  const dominio = normDomain(emp?.domain);
  return {
    puede_mandar: puedeMandarAlCliente(user), desde: user.email, firma: firma?.firma?.trim() || user.name, max_archivos: MAX_ARCHIVOS,
    empresa: emp ? { id: emp.id, nombre: emp.name } : null, dominio: dominio && !FREE_MAIL.has(dominio) ? dominio : null, dominios_casa: EMPRESA.dominiosInternos,
    productos, contactos, sugerido: sugerido?.id ?? null, cc,
    asunto: ultimo?.asunto ?? (rec.object_type === 'order' ? `Bocetos de tu pedido${emp ? ` de ${emp.name}` : ''}` : `Bocetos${emp ? ` para ${emp.name}` : ' de tu proyecto'}`),
    envios: await enviosDe(db, user, filas),
  };
}

// ---------- Mandarlo ----------

const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));
const unidades = (n: number | null) => (n == null ? '' : `${n.toLocaleString('es-AR')} ${n === 1 ? 'unidad' : 'unidades'}`);
type EnMail = { nombre: string; cantidad: number | null; cid: string | null };
function htmlCliente(texto: string, xs: EnMail[]) {
  const celda = (x: EnMail) => `<td width="50%" valign="top" style="padding:0 12px 20px 0"><div style="font-weight:bold">${esc(x.nombre)}</div>${x.cantidad ? `<div style="font-size:12px;color:#5f6385">${unidades(x.cantidad)}</div>` : ''}${
    x.cid ? `<img src="cid:${x.cid}" alt="Boceto de ${esc(x.nombre)}" width="260" style="display:block;width:100%;max-width:260px;height:auto;margin-top:8px;border:1px solid #e3e3ee;border-radius:6px">` : '<div style="font-size:12px;color:#5f6385">El boceto va adjunto.</div>'}</td>`;
  const filas: string[] = [];
  for (let i = 0; i < xs.length; i += 2) filas.push(`<tr>${celda(xs[i])}${xs[i + 1] ? celda(xs[i + 1]) : '<td width="50%"></td>'}</tr>`);
  return `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;color:#12143a">${esc(texto).replace(/\n/g, '<br>')}<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;margin-top:24px;font-size:14px;line-height:1.5">${filas.join('')}</table></div>`;
}

function leerMails(v: unknown) {
  const xs = [...new Set((Array.isArray(v) ? v : String(v ?? '').split(/[,;\s]+/)).map((x) => String(x).trim().toLowerCase()).filter(Boolean))];
  const mal = xs.find((x) => !MAIL_OK.test(x));
  if (mal) throw new HttpError(400, `«${mal.slice(0, 80)}» no es un mail.`);
  if (xs.length > 10) throw new HttpError(400, 'Hasta 10 personas en copia.');
  return xs;
}

export interface MandarCliente { contact_id?: unknown; nombre?: unknown; mail?: unknown; cc?: unknown; asunto?: unknown; texto?: unknown; bocetos?: unknown; aprobar?: unknown; clave?: unknown; borrador?: unknown; otra_vez?: unknown }
// `contact_id`: uno de los contactos que se ofrecen (si no tiene mail, `mail` se le carga). Sin él, `mail` y `nombre` de alguien nuevo: queda
// como contacto de la empresa. Con `borrador: true` no sale nada: devuelve cómo quedaría.
export async function mandarAlCliente(env: Env, ctx: Ctx, rec: Rec, b: MandarCliente) {
  canWrite(ctx);
  if (!puedeMandarAlCliente(ctx.user)) throw new HttpError(403, 'Los bocetos al cliente los mandan las comerciales, su back office y los administradores.');
  const db = env.DB, info = await paraElCliente(env, ctx, rec);
  const ids = [...new Set((Array.isArray(b.bocetos) ? b.bocetos : []).map(Number))];
  if (!ids.length) throw new HttpError(400, 'Elegí al menos un boceto para mandar.');
  // Va la última versión de cada producto: mandar una anterior sería pedir que aprueben algo que ya cambió.
  const van = ids.map((id) => info.productos.find((p) => p.boceto?.id === id));
  if (van.some((p) => !p)) throw new HttpError(409, 'Alguno de esos bocetos ya no es el último de su producto. Volvé a abrir el mail.');
  const items = van as Array<ProductoCliente & { boceto: NonNullable<ProductoCliente['boceto']> }>;

  const mail = b.mail == null || b.mail === '' ? null : leerMails(b.mail)[0];
  const elegido = b.contact_id != null && b.contact_id !== '' ? info.contactos.find((c) => c.id === Number(b.contact_id)) : undefined;
  if (b.contact_id != null && b.contact_id !== '' && !elegido) throw new HttpError(400, 'Ese contacto no es del pedido, de su negocio ni de su empresa.');
  if (elegido?.email && mail && mail !== elegido.email) throw new HttpError(400, `${elegido.nombre} tiene cargado ${elegido.email}. Si cambió, corregilo en su ficha.`);
  const para = elegido?.email ?? mail;
  if (!para) throw new HttpError(400, elegido ? `${elegido.nombre} no tiene mail cargado: escribilo.` : 'Falta para quién es: elegí un contacto o escribí su mail.');
  const nombre = elegido?.nombre ?? String(b.nombre ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const cc = leerMails(b.cc).filter((x) => x !== para), prueba = deLaCasa(para);
  if (!elegido && !nombre && !prueba) throw new HttpError(400, 'Falta el nombre de la persona, para guardarla como contacto.');

  const aprobar = b.aprobar !== false;
  const corregidos = items.some((p) => p.boceto.version > 1 && p.boceto.cliente === 'mandar');
  const asunto = String(b.asunto ?? info.asunto).replace(/\s+/g, ' ').trim();
  const texto = String(b.texto ?? textoParaCliente({ cliente: pila(nombre), firma: info.firma, cuantos: items.length, aprobar, corregidos, pedido: rec.object_type === 'order' })).replace(/\r\n/g, '\n').trim();
  if (!asunto || !texto) throw new HttpError(400, 'El mail no puede ir sin asunto o sin texto.');
  if (asunto.length > 200 || texto.length > 10_000) throw new HttpError(400, 'El mail es demasiado largo.');
  const pesado = () => new HttpError(400, `Los archivos pesan más de ${MAX_ARCHIVOS / 1024 / 1024} MB, lo que acepta Gmail. Mandalos en dos mails.`);
  if (items.reduce((n, p) => n + (p.boceto.size ?? 0), 0) > MAX_ARCHIVOS) throw pesado();

  const avisos: string[] = [];
  if (prueba) avisos.push(`${para} es una casilla de ${EMPRESA.nombre}: sale como prueba y los bocetos no quedan esperando al cliente.`);
  else if (info.dominio && emailDomain(para) && emailDomain(para) !== info.dominio) avisos.push(`El mail no es de ${info.dominio}, el dominio de ${info.empresa!.nombre}. Fijate que sea la persona correcta.`);
  for (const p of items) if (p.boceto.estado === 'para_aprobar') avisos.push(`El boceto de ${p.nombre} está marcado para corregir${p.boceto.cliente_dijo ? `: «${p.boceto.cliente_dijo}»` : ''}.`);
  const vista = { desde: ctx.user.email, para, nombre, cc, asunto, texto, aprobar, bocetos: items.map((p) => ({ id: p.boceto.id, producto: p.nombre, version: p.boceto.version, archivo: p.boceto.nombre })) };
  if (b.borrador === true) return { enviado: false, borrador: vista, avisos };

  if (!env.GOOGLE_SA_JSON) throw new HttpError(409, 'El Hub no tiene conectado Gmail.');
  const clave = /^[\w-]{8,64}$/.test(String(b.clave ?? '')) ? `${ctx.user.id}:${b.clave}` : `h:${[...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(json([ctx.user.id, rec.id, [...ids].sort(), para, [...cc].sort(), asunto, texto, aprobar, b.otra_vez === true ? crypto.randomUUID() : '']))))].map((x) => x.toString(16).padStart(2, '0')).join('').slice(0, 48)}`;
  // Lo pesado, antes de reservar: si Drive falla, no salió nada y se puede volver a mandar.
  const archivos: Archivo[] = [], fotos: FotoMail[] = [], enMail: EnMail[] = [], porDrive = new Map<string, string | null>();
  let peso = 0;
  for (const p of items) {
    const { drive_id, mime, nombre: archivo } = await bocetoPorId(db, p.boceto.id);
    if (!porDrive.has(drive_id)) {
      let bytes: Uint8Array;
      try { bytes = new Uint8Array(await (await bajarArchivo(env, drive_id)).arrayBuffer()); } catch (e) {
        console.error('bocetos al cliente', p.boceto.id, (e as Error).message);
        throw new HttpError(502, `No se pudo bajar «${archivo}» de Drive, así que el mail no salió. Probá de nuevo en un rato.`);
      }
      peso += bytes.length;
      if (peso > MAX_ARCHIVOS) throw pesado();
      archivos.push({ nombre: archivo, mime: mime ?? '', bytes });
      const mini = await miniaturaDrive(env, drive_id, 600).catch((e) => { console.error('bocetos al cliente, imagen', (e as Error).message); return null; });
      const cid = mini && mini.bytes.length <= 500 * 1024 ? `boceto-${p.boceto.id}@formas` : null;
      if (cid) fotos.push({ cid, mime: mini!.mime, bytes: mini!.bytes });
      porDrive.set(drive_id, cid);
    }
    enMail.push({ nombre: p.nombre, cantidad: p.cantidad, cid: porDrive.get(drive_id) ?? null });
  }
  let token: string;
  try { token = await serviceToken(env, ctx.user.email, SEND_SCOPE); } catch (e) {
    console.error('bocetos al cliente', (e as Error).message);
    throw new HttpError(409, `El Hub no pudo entrar a la casilla ${ctx.user.email}: el mail no salió.`);
  }
  // Otro mail a la misma persona, desde la misma casilla y con el mismo asunto: sigue la conversación.
  const previo = (await filasEnvios(db, rec.id)).find((f) => f.estado === 'enviado' && f.user_id === ctx.user.id && f.para === para && f.asunto === asunto && f.thread_id);
  const messageId = `<bocetos.${crypto.randomUUID()}@formas.ar>`;
  const lista = enMail.map((x) => `- ${x.nombre}${x.cantidad ? ` (${unidades(x.cantidad)})` : ''}`).join('\n');
  const blob = mimeConAdjuntos({ desde: ctx.user.email, nombre: ctx.user.name, para, cc, asunto, texto: `${texto}\n\n${lista}`, html: htmlCliente(texto, enMail), fotos, message_id: messageId, responde_a: previo?.message_id }, archivos);

  // Se reserva antes de salir: con la misma clave no sale dos veces, aunque se corte la respuesta.
  const at = now(), DUDA = 'Gmail no confirmó si el mail salió. Fijate en tus Enviados antes de volver a mandarlo.';
  const fila = await db.prepare(`INSERT OR IGNORE INTO boceto_envios (clave, record_id, contact_id, para, cc, asunto, texto, pide_aprobar, message_id, user_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`)
    .bind(clave, rec.id, elegido?.id ?? null, para, cc.join(';'), asunto, texto, aprobar ? 1 : 0, messageId, ctx.user.id, at).first<{ id: number }>();
  if (!fila) {
    const y = await db.prepare('SELECT estado, at FROM boceto_envios WHERE clave = ?').bind(clave).first<{ estado: string; at: string }>();
    if (y?.estado === 'enviado') return { enviado: true, ya_estaba: true, cuando: y.at, ...vista, avisos };
    throw new HttpError(409, DUDA);
  }
  await db.prepare('INSERT INTO boceto_envio_items (envio_id, boceto_id) SELECT ?, value FROM json_each(?)').bind(fila.id, json(ids)).run();
  let res: Response;
  try {
    const url = `${env.GMAIL_API_URL ?? 'https://gmail.googleapis.com'}/upload/gmail/v1/users/me/messages/send`;
    const corte = `hilo${crypto.randomUUID().replace(/-/g, '')}`;
    res = previo ? await fetch(`${url}?uploadType=multipart`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': `multipart/related; boundary="${corte}"` },
      body: new Blob([`--${corte}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${json({ threadId: previo.thread_id })}\r\n--${corte}\r\nContent-Type: message/rfc822\r\n\r\n`, blob, `\r\n--${corte}--\r\n`]) })
      : await fetch(`${url}?uploadType=media`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'message/rfc822' }, body: blob });
  } catch (e) { console.error('bocetos al cliente', (e as Error).message); throw new HttpError(502, DUDA); }
  if (!res.ok) {
    console.error('bocetos al cliente', res.status, (await res.text()).slice(0, 300));
    if (res.status >= 500) throw new HttpError(502, DUDA);
    await db.batch([db.prepare('DELETE FROM boceto_envio_items WHERE envio_id = ?').bind(fila.id), db.prepare('DELETE FROM boceto_envios WHERE id = ?').bind(fila.id)]);
    throw new HttpError(502, `Gmail no aceptó el mail (${res.status}): no salió.`);
  }
  // Ya salió: lo que falle de acá en más no es un error de envío.
  const threadId = ((await res.json().catch(() => ({}))) as { threadId?: string }).threadId ?? previo?.thread_id ?? null;
  try {
    await db.batch([
      db.prepare("UPDATE boceto_envios SET estado = 'enviado', thread_id = ? WHERE id = ?").bind(threadId, fila.id),
      // El que estaba para corregir y se manda igual pasa a esperar: quien lo manda ya lo vio.
      ...(aprobar && !prueba ? [db.prepare("UPDATE bocetos SET cliente = 'espera', estado = 'aprobado' WHERE id IN (SELECT value FROM json_each(?))").bind(json(ids))] : []),
    ]);
  } catch (e) { console.error('bocetos al cliente, anotar', (e as Error).message); avisos.push('El mail salió, pero no quedó anotado en los bocetos. No lo mandes de nuevo.'); }
  if (!prueba) {
    try {
      const contacto = elegido?.id ?? await contactoNuevo(db, ctx, para, nombre, info.empresa?.id ?? null);
      if (elegido && !elegido.email) await updateRecord(db, ctx, 'contact', elegido.id, { email: para });
      if (contacto) {
        if (!elegido) await db.prepare('UPDATE boceto_envios SET contact_id = ? WHERE id = ?').bind(contacto, fila.id).run();
        if (elegido?.de !== (rec.object_type === 'order' ? 'pedido' : 'negocio')) await associate(db, ctx, rec.id, contacto);
      }
      // El mismo Message-ID que trae la sincronización de Gmail: no queda dos veces.
      await createActivity(db, ctx, { type: 'email', direction: 'out', subject: asunto, body: `${texto}\n\nAdjuntos: ${archivos.map((a) => a.nombre).join(', ')}`, owner_id: ctx.user.id, external_id: messageId,
        thread_id: threadId ?? undefined, links: [rec.id, ...(contacto ? [contacto] : [])], meta: { from: ctx.user.email, to: para, cc: cc.join(';'), mailbox: ctx.user.email, origen: 'boceto_cliente' } });
    } catch (e) { console.error('bocetos al cliente, en la ficha', (e as Error).message); avisos.push('El mail salió, pero no se pudo guardar el contacto o anotarlo en la ficha.'); }
  }
  return { enviado: true, prueba, ...vista, avisos };
}

// El que se escribió a mano: si ya existe y lo ve, ese; si es de otra persona, no se toca; si no existe, queda en la empresa.
async function contactoNuevo(db: D1Database, ctx: Ctx, mail: string, nombre: string, empresa: number | null) {
  const ya = await db.prepare("SELECT id, owner_id FROM records INDEXED BY records_email WHERE object_type = 'contact' AND archived = 0 AND email = ? ORDER BY updated_at DESC LIMIT 1").bind(mail).first<{ id: number; owner_id: number | null }>();
  if (ya) return (await puedeVer(db, ctx.user, { id: ya.id, object_type: 'contact', owner_id: ya.owner_id })) ? ya.id : null;
  const [firstname, ...resto] = nombre.split(' ');
  const { id } = await createRecord(db, ctx, 'contact', { firstname, lastname: resto.join(' ') || null, email: mail }, { strict: false });
  if (empresa) await associate(db, ctx, id, empresa, { primary: true });
  return id;
}

// ---------- Qué contestó ----------

export async function envioPorId(db: D1Database, id: number) {
  const e = await db.prepare('SELECT id, record_id, estado, para FROM boceto_envios WHERE id = ?').bind(id).first<{ id: number; record_id: number; estado: string; para: string }>();
  if (!e) throw new HttpError(404, 'No existe ese mail de bocetos.');
  return e;
}

// Lo que dijo el cliente de cada boceto: aprobado, cambios (con lo que pidió) o null (no contestó: sigue esperando). Los que no se
// nombran quedan como estaban. `mail_id`: el mail en que lo dijo, como respaldo.
export async function anotarRespuesta(db: D1Database, ctx: Ctx, envioId: number, b: { respuestas?: unknown; mail_id?: unknown }) {
  canWrite(ctx);
  if (!puedeMandarAlCliente(ctx.user)) throw new HttpError(403, 'Lo que contestó el cliente lo anotan las comerciales, su back office y los administradores.');
  const envio = await envioPorId(db, envioId);
  if (deLaCasa(envio.para)) throw new HttpError(400, 'Ese mail fue una prueba a una casilla propia: no lo contestó el cliente.');
  const rs = (Array.isArray(b.respuestas) ? b.respuestas : []) as Array<{ boceto_id?: unknown; respuesta?: unknown; comentario?: unknown }>;
  if (!rs.length) throw new HttpError(400, 'Decí qué contestó de cada producto.');
  const items = (await db.prepare('SELECT boceto_id, respuesta FROM boceto_envio_items WHERE envio_id = ?').bind(envioId).all<{ boceto_id: number; respuesta: Respuesta | null }>()).results;
  const leidas = rs.map((r) => {
    const item = items.find((i) => i.boceto_id === Number(r.boceto_id));
    if (!item) throw new HttpError(400, 'Ese boceto no iba en este mail.');
    if (r.respuesta !== 'aprobado' && r.respuesta !== 'cambios' && r.respuesta !== null) throw new HttpError(400, 'La respuesta es aprobado, cambios o null (no contestó).');
    const comentario = String(r.comentario ?? '').trim().slice(0, 1000) || null;
    if (r.respuesta === 'cambios' && !comentario) throw new HttpError(400, 'Escribí qué cambios pidió, para quien corrija el boceto.');
    return { id: item.boceto_id, antes: item.respuesta, respuesta: r.respuesta as Respuesta | null, comentario: r.respuesta === 'cambios' ? comentario : null };
  }).filter((r) => r.respuesta !== null || r.antes !== null);
  const at = now(), mailId = Number(b.mail_id) || null;
  for (const r of leidas) {
    const bo = await db.prepare('SELECT id, record_id, producto, drive_id, origen_id FROM bocetos WHERE id = ?').bind(r.id).first<Pick<Boceto, 'id' | 'record_id' | 'producto' | 'drive_id' | 'origen_id'>>();
    const ids = json(await familia(db, bo!)), ok = r.respuesta === 'aprobado', cambios = r.respuesta === 'cambios';
    await db.batch([
      db.prepare('UPDATE boceto_envio_items SET respuesta = ?, comentario = ?, respondido_at = ?, respondido_por = ?, mail_id = ? WHERE envio_id = ? AND boceto_id = ?')
        .bind(r.respuesta, r.comentario, r.respuesta ? at : null, r.respuesta ? ctx.user.id : null, r.respuesta ? mailId : null, envioId, r.id),
      db.prepare('UPDATE bocetos SET estado = ?, cliente = ?, aprobado_at = ?, aprobado_por = ? WHERE id IN (SELECT value FROM json_each(?))')
        .bind(cambios ? 'para_aprobar' : 'aprobado', ok ? 'aprobado' : cambios ? 'cambios' : 'espera', ok ? at : null, ok ? ctx.user.id : null, ids),
      // Lo que hay que corregir deja de ser el elegido para el mail al impresor, como al pasarlo a «para aprobar».
      ...(cambios ? [db.prepare('UPDATE bocetos SET elegido_at = NULL WHERE id IN (SELECT value FROM json_each(?)) AND elegido_at IS NOT NULL').bind(ids)] : []),
    ]);
  }
  const n = (x: Respuesta | null) => leidas.filter((r) => r.respuesta === x).length;
  return { aprobados: n('aprobado'), cambios: n('cambios'), record_id: envio.record_id };
}

// Lo que se le mandó a un cliente y todavía no contestó, de lo más viejo a lo más nuevo, según lo que ve cada uno.
export async function esperandoCliente(db: D1Database, user: User) {
  const where = [restringido(user) ? visibleSql('r', user) : '1'], binds: unknown[] = [];
  const pipelines = await visiblePipelineIds(new Meta(db), user);
  if (pipelines) { where.push("(r.object_type != 'deal' OR r.pipeline_id IS NULL OR r.pipeline_id IN (SELECT value FROM json_each(?)))"); binds.push(json(pipelines)); }
  const { results } = await db.prepare(`SELECT b.id AS boceto_id, b.producto_nombre AS producto, b.version, r.id AS de_id, r.object_type AS de_type, r.name AS de_nombre, json_extract(r.props, '$.pdv_finnegans') AS pdv,
      e.id AS envio_id, e.at, e.para, u.name AS quien
    FROM bocetos b CROSS JOIN records r ON r.id = b.record_id AND r.archived = 0
    CROSS JOIN boceto_envios e ON e.id = (SELECT MAX(i.envio_id) FROM boceto_envio_items i WHERE i.boceto_id = b.id) LEFT JOIN users u ON u.id = e.user_id
    WHERE b.cliente = 'espera' AND b.archived = 0 AND ${where.join(' AND ')} ORDER BY e.at, b.id LIMIT 200`).bind(...binds)
    .all<{ boceto_id: number; producto: string | null; version: number; de_id: number; de_type: string; de_nombre: string; pdv: string | number | null; envio_id: number; at: string; para: string; quien: string | null }>();
  return { bocetos: results.map(({ de_id, de_type, de_nombre, ...b }) => ({ ...b, dias: Math.floor((Date.now() - Date.parse(b.at)) / 86_400_000), de: { id: de_id, type: de_type, nombre: de_nombre } })) };
}
