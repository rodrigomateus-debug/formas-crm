import { tieneSeccion, type ClaveSeccion } from '../empresa';
import type { User } from './env';
import { HttpError } from './env';
import { puedeVerSecuencias } from './secuencias';
import { esMarketing, esOperaciones, esVentas, soloLogistica, tienePerfil } from './alcance';

// Menú lateral a gusto de cada uno (pedido de Rodrigo del 15/12/2026: «un iconito al lado de CRM, Operaciones, Recursos…
// que te deje reordenar, ocultar o mostrar las secciones, para que cada uno vea lo que quiere»).
// - Es de cada usuario y se guarda acá (tabla menu_usuario), no en el navegador: lo ve igual en cualquier computadora.
// - Solo cambia el orden y qué se ve de lo que su perfil ya deja ver. Nunca muestra una sección que el perfil no permite
//   (la pantalla y la API siguen cerrando lo mismo: esconder no da ni saca permisos).
// - «Volver a como viene» borra lo guardado de ese grupo.
// El catálogo es el de la barra lateral (web/src/App.tsx): las claves tienen que ser las mismas.

export interface Seccion { clave: string; nombre: string; ruta: string; ve: (u: User) => boolean }
export interface Grupo { clave: string; nombre: string; secciones: Seccion[] }

// Lo mismo que decide App.tsx para cada entrada.
const sinPedidos = (u: User) => esMarketing(u) || soloLogistica(u);
const sinOps = (u: User) => esVentas(u) || esMarketing(u);
// Analíticas (Analiticas.tsx): aparece con al menos una pestaña; hoy todos los perfiles tienen alguna (Consultas por
// WhatsApp para todos menos Producción y Logística; No conformidades para todos menos Marketing).
const veAnaliticas = (u: User) => !esOperaciones(u) || !esMarketing(u);

const TODO: Grupo[] = [
  { clave: 'crm', nombre: 'CRM', secciones: [
    { clave: 'contacts', nombre: 'Contactos', ruta: '/contacts', ve: (u) => !esOperaciones(u) },
    { clave: 'companies', nombre: 'Empresas', ruta: '/companies', ve: () => true },   // Producción y Logística: solo proveedores e impresores (17/12/2026)
    { clave: 'deals', nombre: 'Negocios', ruta: '/deals', ve: (u) => !esOperaciones(u) },
    { clave: 'orders', nombre: 'Pedidos', ruta: '/orders', ve: (u) => !sinPedidos(u) },
  ] },
  { clave: 'marketing', nombre: 'Marketing', secciones: [
    { clave: 'marketing', nombre: 'Email marketing', ruta: '/marketing', ve: (u) => u.role === 'admin' || esMarketing(u) },
    { clave: 'secuencias', nombre: 'Secuencias', ruta: '/secuencias', ve: puedeVerSecuencias },   // 22/12/2026 (secuencias.ts)
    { clave: 'documentos', nombre: 'Documentos', ruta: '/documentos', ve: (u) => !esOperaciones(u) },
  ] },
  { clave: 'operaciones', nombre: 'Operaciones', secciones: [
    { clave: 'produccion', nombre: 'Producción', ruta: '/produccion', ve: (u) => !sinOps(u) },
    { clave: 'proveedores', nombre: 'Proveedores', ruta: '/proveedores', ve: (u) => !sinOps(u) },   // pantalla «Proveedores e impresores»; en el menú, un renglón (18/12/2026)
    { clave: 'cronograma', nombre: 'Cronograma', ruta: '/cronograma', ve: (u) => !esMarketing(u) },
    { clave: 'deposito', nombre: 'Depósito', ruta: '/deposito', ve: (u) => u.role === 'admin' || tienePerfil(u, 'logistica') || tienePerfil(u, 'produccion') },
    { clave: 'recorridos', nombre: 'Recorridos', ruta: '/recorridos', ve: (u) => !esMarketing(u) },
    { clave: 'entregas', nombre: 'Entregas', ruta: '/entregas', ve: (u) => !sinOps(u) },
    { clave: 'facturacion', nombre: 'Facturación', ruta: '/facturacion', ve: (u) => !sinPedidos(u) && !esOperaciones(u) },
    { clave: 'choferes', nombre: 'Choferes', ruta: '/choferes', ve: (u) => tienePerfil(u, 'logistica') },
    { clave: 'no-conformidades', nombre: 'No conformidades', ruta: '/no-conformidades', ve: (u) => !esMarketing(u) },
  ] },
  { clave: 'recursos', nombre: 'Recursos', secciones: [
    { clave: 'productos', nombre: 'Productos', ruta: '/productos', ve: (u) => !soloLogistica(u) },
  ] },
  { clave: 'reportes', nombre: 'Reportes', secciones: [
    { clave: 'analiticas', nombre: 'Analíticas', ruta: '/analiticas', ve: veAnaliticas },
  ] },
];

// Solo lo que usa esta empresa (src/empresa.ts); un grupo sin secciones no existe.
export const MENU: Grupo[] = TODO.map((g) => ({ ...g, secciones: g.secciones.filter((s) => tieneSeccion(s.clave as ClaveSeccion)) }))
  .filter((g) => g.secciones.length > 0);

export interface PrefGrupo { orden: string[]; ocultos: string[] }
export type PrefMenu = Record<string, PrefGrupo>;

export function grupoDe(clave: string) {
  const g = MENU.find((x) => x.clave === clave);
  if (!g) throw new HttpError(400, `Grupo desconocido: ${clave}. Son ${MENU.map((x) => x.clave).join(', ')}.`);
  return g;
}

export async function leerPrefMenu(db: D1Database, userId: number): Promise<PrefMenu> {
  const r = await db.prepare('SELECT config FROM menu_usuario WHERE user_id = ?').bind(userId).first<{ config: string }>();
  return prefMenuDe(r?.config);
}

export function prefMenuDe(config?: string | null): PrefMenu {
  const { [SOLO_ICONOS]: _, ...grupos } = objetoDe(config);
  return mudarSecciones(grupos as PrefMenu);
}
function objetoDe(config?: string | null): Record<string, unknown> {
  try { const o = JSON.parse(config ?? '{}'); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch { return {}; }
}

// La barra achicada a solo los íconos (31/12/2026): va en la misma fila, al lado de los grupos, y es independiente de ellos.
const SOLO_ICONOS = 'solo_iconos';
export const soloIconosDe = (config?: string | null) => objetoDe(config)[SOLO_ICONOS] === true;
export async function leerSoloIconos(db: D1Database, userId: number) {
  return soloIconosDe((await db.prepare('SELECT config FROM menu_usuario WHERE user_id = ?').bind(userId).first<{ config: string }>())?.config);
}
// Toca solo su clave, en la base: no pisa el orden que se esté guardando a la vez desde otra ventana.
export async function guardarSoloIconos(db: D1Database, userId: number, si: unknown) {
  if (typeof si !== 'boolean') throw new HttpError(400, '`solo_iconos` es true (solo los íconos) o false (con los nombres).');
  await db.prepare(`INSERT INTO menu_usuario (user_id, config, updated_at) VALUES (?1, json_object('${SOLO_ICONOS}', json(?2)), ?3)
    ON CONFLICT(user_id) DO UPDATE SET config = json_set(menu_usuario.config, '$.${SOLO_ICONOS}', json(?2)), updated_at = excluded.updated_at`)
    .bind(userId, String(si), new Date().toISOString()).run();
}

// Secciones que cambiaron de grupo (21/12/2026: Email marketing salió de CRM y Documentos de Recursos, los dos a Marketing).
// Lo guardado antes queda en el grupo viejo: al leerlo, lo oculto pasa al grupo nuevo (sigue oculto) y la sección sale del
// orden del viejo. Con el próximo cambio de esa persona ya se guarda así.
const MUDADAS = [
  { seccion: 'marketing', de: 'crm', a: 'marketing' },
  { seccion: 'documentos', de: 'recursos', a: 'marketing' },
];
function mudarSecciones(pref: PrefMenu): PrefMenu {
  const r = { ...pref };
  for (const { seccion, de, a } of MUDADAS) {
    const viejo = r[de];
    const ocultos = viejo?.ocultos ?? [], orden = viejo?.orden ?? [];
    if (!ocultos.includes(seccion) && !orden.includes(seccion)) continue;
    const queda = { orden: orden.filter((k) => k !== seccion), ocultos: ocultos.filter((k) => k !== seccion) };
    // Si no queda nada elegido (una sola sección no tiene orden), el grupo vuelve a figurar como viene.
    if (queda.ocultos.length || queda.orden.length > 1) r[de] = queda; else delete r[de];
    if (ocultos.includes(seccion)) r[a] = { orden: r[a]?.orden ?? [], ocultos: [...new Set([...(r[a]?.ocultos ?? []), seccion])] };
  }
  return r;
}

// Las secciones de un grupo que ve ese usuario, en su orden (las que no ordenó, al final, como vienen) y si las ocultó.
export function seccionesDe(g: Grupo, u: User, pref?: PrefGrupo) {
  const orden = pref?.orden ?? [];
  const pos = (k: string) => { const i = orden.indexOf(k); return i < 0 ? Number.MAX_SAFE_INTEGER : i; };
  return g.secciones.filter((s) => s.ve(u)).map((s, i) => ({ s, i }))
    .sort((a, b) => pos(a.s.clave) - pos(b.s.clave) || a.i - b.i)
    .map(({ s }) => ({ clave: s.clave, nombre: s.nombre, ruta: s.ruta, oculta: !!pref?.ocultos?.includes(s.clave) }));
}

// El menú como lo ve el usuario: solo los grupos con alguna sección que su perfil permite.
export function menuDe(u: User, pref: PrefMenu) {
  return MENU.map((g) => ({ clave: g.clave, nombre: g.nombre, personalizado: !!pref[g.clave], secciones: seccionesDe(g, u, pref[g.clave]) }))
    .filter((g) => g.secciones.length > 0);
}

// Valida lo que llega para un grupo: solo claves de ese grupo que el perfil deja ver, sin repetir.
export function validarPrefGrupo(g: Grupo, u: User, b: { orden?: unknown; ocultos?: unknown }): PrefGrupo {
  const permitidas = new Set(g.secciones.filter((s) => s.ve(u)).map((s) => s.clave));
  const lista = (v: unknown, campo: string) => {
    if (v == null) return [];
    if (!Array.isArray(v) || !v.every((x) => typeof x === 'string')) throw new HttpError(400, `\`${campo}\` es una lista de secciones.`);
    for (const k of v) if (!permitidas.has(k)) throw new HttpError(400, `«${k}» no es una sección de ${g.nombre} que puedas ver. Son: ${[...permitidas].join(', ')}.`);
    return [...new Set(v as string[])];
  };
  return { orden: lista(b.orden, 'orden'), ocultos: lista(b.ocultos, 'ocultos') };
}

export async function guardarPrefMenu(db: D1Database, userId: number, pref: PrefMenu) {
  await db.prepare(`INSERT INTO menu_usuario (user_id, config, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET config = CASE WHEN json_extract(menu_usuario.config, '$.${SOLO_ICONOS}') THEN json_set(excluded.config, '$.${SOLO_ICONOS}', json('true')) ELSE excluded.config END,
      updated_at = excluded.updated_at`)
    .bind(userId, JSON.stringify(pref), new Date().toISOString()).run();
}
