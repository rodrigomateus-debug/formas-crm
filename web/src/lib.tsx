import { LogoCarga } from './LogoCarga';
import { EMPRESA, tieneSeccion, type ClaveSeccion } from '../../src/empresa';
import { coordinarLecturas } from './lecturas';
import { contarEnvio } from './sinGuardar';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ETAPA_ANTICIPO, nombreEtapaPedido } from './etapasPedido';

// ---------- Tipos compartidos con el Worker ----------

export type ObjectType = 'contact' | 'company' | 'deal' | 'order';
export interface Option { value: string; label: string }
export interface Property {
  object_type: ObjectType; name: string; label: string; type: string; options: Option[]; group_name: string; description: string;
  display_order: number; system: number; read_only: number; in_create_form: number; required: number;
}
// ask_props: lo que la etapa pide al entrar sin ser obligatorio (el N° de PDV al pasar a «Pasos operativos»).
export interface StageConfig { required_props?: string[]; ask_props?: string[]; task?: { subject: string; due_days?: number; task_type?: string } | null }
export interface PipelineConfig {
  rules?: { no_skip?: boolean; no_backward?: boolean; require_company?: boolean; create_stages?: string[] };
  visible_teams?: number[];
  card_props?: string[];
  key_props?: string[];
}
export interface Stage { id: string; pipeline_id: string; label: string; display_order: number; probability: number; is_closed: number; is_won: number; config: StageConfig }
export interface Pipeline { id: string; label: string; display_order: number; team_id: number | null; config: PipelineConfig; stages: Stage[] }
// photo_url: la foto de su cuenta de Google (la trae el CRM, src/worker/fotos.ts); sin foto, se ven sus iniciales.
// perfiles: todos sus perfiles (JSON), el primero el principal; profile, por compatibilidad. ve / ve_usuarios / gerencia_team: Qué ve y
// la gerencia (src/worker/alcance.ts); vienen en el usuario de la sesión (meta.me) y en Configuración → Usuarios.
export interface User { id: number; email: string; name: string; role: string; profile: string; perfiles?: string | null; team_id: number | null; extra_teams?: string; pipelines?: string | null; active: number; photo_url?: string | null; deleted_at?: string | null; superadmin?: number; direccion?: number; agente_facturacion?: number;
  ve?: string; ve_usuarios?: string; gerencia_team?: number | null; apodo?: string | null; sonido_mensajes?: number }
// Con qué se saluda a la persona («Hola, …»; pedido de Rodrigo del 17/12/2026): su apodo o, si no tiene, su primer nombre
// (src/worker/apodo.ts). Solo en los saludos: en fichas, listas e historial cada uno sigue con su nombre.
export const saludoDe = (u?: { name?: string | null; apodo?: string | null } | null) => (u?.apodo ?? '').trim() || (u?.name ?? '').trim().split(/\s+/)[0] || '';
// Perfiles: el área de cada usuario (por ahora todos ven todo; más adelante cada uno va a ver lo suyo). Permisos: qué puede hacer.
export const PROFILE_LABEL: Record<string, string> = { admin: 'Admin', comercial: 'Comercial', backoffice: 'Back office', produccion: 'Producción', logistica: 'Logística', marketing: 'Marketing', deposito: 'Depósito' };
// Varios perfiles (pedido de Rodrigo del 20/11/2026): el principal y los extra. Del lado comercial, Comercial y Back office;
// del de operaciones, Producción y Logística. Quien tiene de los dos lados tiene las pantallas de los dos (src/worker/alcance.ts).
type ConPerfil = Pick<User, 'profile' | 'role'> & { perfiles?: string | null };
export function perfilesDe(u: Pick<User, 'profile'> & { perfiles?: string | null }): string[] {
  let lista: unknown[] = [];
  try { const a = JSON.parse(u.perfiles || '[]'); if (Array.isArray(a)) lista = a; } catch { /* sin lista: el de profile */ }
  const ok = [...new Set(lista.filter((p): p is string => typeof p === 'string' && p in PROFILE_LABEL))];
  if (u.profile !== 'admin' && ok.includes('marketing')) return ['marketing'];   // Marketing va solo, como Admin
  if (u.profile !== 'admin' && ok.includes('deposito')) return ['deposito'];     // Depósito también
  return u.profile === 'admin' || !ok.length ? [u.profile] : ok;
}
export const tienePerfil = (u: Pick<User, 'profile'> & { perfiles?: string | null }, p: string) => perfilesDe(u).includes(p);
export const nombresPerfiles = (u: Pick<User, 'profile'> & { perfiles?: string | null }) => perfilesDe(u).map((p) => PROFILE_LABEL[p] ?? p).join(' + ');
// Del lado comercial (Comercial o Back office, no administradores): sus listas arrancan en «Míos».
export const ladoComercial = (u: ConPerfil) => u.role !== 'admin' && perfilesDe(u).some((p) => p === 'comercial' || p === 'backoffice');
// Chat interno de los pedidos (como equipoInterno de src/worker/alcance.ts): Producción, Logística y admin; Back office no.
export const equipoInterno = (u: ConPerfil) => u.role === 'admin' || tienePerfil(u, 'produccion') || tienePerfil(u, 'logistica') || tienePerfil(u, 'deposito');
const ladoOperaciones = (u: ConPerfil) => u.role !== 'admin' && perfilesDe(u).some((p) => p === 'produccion' || p === 'logistica');
// Back office: las personas que atiende (las de «Qué ve» → «Lo de estas personas»): ve y edita lo de ellas, se lo asigna y
// carga a su nombre.
export function atiende(u: Pick<User, 'profile' | 'role' | 'id'> & { perfiles?: string | null; ve_usuarios?: string }): number[] {
  if (u.role === 'admin' || !tienePerfil(u, 'backoffice')) return [];
  try { const a = JSON.parse(u.ve_usuarios || '[]'); return Array.isArray(a) ? a.map(Number).filter((n) => Number.isInteger(n) && n !== u.id) : []; } catch { return []; }
}
export const ROLE_LABEL: Record<string, string> = { member: 'Edita', manager: 'Edita y borra', viewer: 'Solo mira' };
// Perfil Ventas (perfil Comercial que no es administrador): ve lo suyo, lo sin propietario y lo asociado a lo suyo; no ve
// Producción, la bandeja de Entregas ni el ranking del equipo, y no importa ni exporta. Lo controla el servidor (src/worker/alcance.ts);
// la pantalla solo esconde lo que no va a poder abrir.
export const esVentas = (u: ConPerfil) => ladoComercial(u) && !ladoOperaciones(u);
// A quiénes puede poner como propietario (src/worker/alcance.ts, esDeSuEquipo): del lado comercial, ella, las personas que
// atiende como back office y, si es gerenta, las de su equipo. null: a cualquiera.
export function propietariosPosibles(meta: Pick<Meta, 'me' | 'users'>): Set<number> | null {
  const me = meta.me;
  // Marketing reparte leads (23/12/2026): a sí mismo o a un comercial activo (alcance.ts, marketingPuedeAsignar).
  if (esMarketing(me)) return new Set([me.id, ...meta.users.filter((u) => u.active && !u.deleted_at && u.role !== 'admin' && u.role !== 'viewer' && !u.agente_facturacion && tienePerfil(u, 'comercial')).map((u) => u.id)]);
  if (!ladoComercial(me)) return null;
  const ids = new Set([me.id, ...atiende(me)]);
  if (me.gerencia_team) for (const u of meta.users) if (teamsOf(u).includes(Number(me.gerencia_team))) ids.add(u.id);
  return ids;
}
// Perfil Producción: los pedidos, Producción, Entregas y Cronograma; sin la parte comercial (contactos, empresas y negocios
// solo los que están en un pedido o son proveedores, y sin sus listas). Lo controla el servidor (alcance.ts).
export const esProduccion = (u: ConPerfil) => !ladoComercial(u) && u.role !== 'admin' && tienePerfil(u, 'produccion');
// Producción y Logística (pedido de Rodrigo del 16/11/2026): Producción, Pedidos, Entregas, Recorridos y Cronograma, sin la
// parte comercial (src/worker/alcance.ts).
export const esOperaciones = (u: ConPerfil) => ladoOperaciones(u) && !ladoComercial(u);
// Solo Logística (pedido de Rodrigo del 10/12/2026: «no necesitan ver pedidos si ya ven producción»): sin la pantalla Pedidos.
// Los pedidos los abre desde Producción, Cronograma, Entregas y Recorridos. Lo controla el servidor (alcance.ts, soloLogistica).
export const soloLogistica = (u: ConPerfil) => !ladoComercial(u) && u.role !== 'admin' && tienePerfil(u, 'logistica') && !tienePerfil(u, 'produccion');
// Marketing (pedido de Rodrigo del 01/12/2026): contactos, empresas y negocios de todos (crea leads y los asigna; lo de una comercial, para mirar), Documentos y
// las consultas por WhatsApp; sin pedidos ni operaciones. Va solo. Lo controla el servidor (src/worker/alcance.ts, esMarketing).
export const esMarketing = (u: ConPerfil) => u.role !== 'admin' && tienePerfil(u, 'marketing');
// Depósito (pedido de Rodrigo del 15/12/2026): la mesa de producción y depósito. Ve solo «Hoy en el depósito» (web/src/deposito),
// en la compu, la tablet y el celular. Va solo. Lo controla el servidor (src/worker/alcance.ts y deposito.ts).
export const esDeposito = (u: ConPerfil) => u.role !== 'admin' && tienePerfil(u, 'deposito');
// Etiqueta de color con regla: se pone sola a los registros que cumplen sus filtros (en los pipelines elegidos).
export interface Tag { id: number; name: string; color: string; object_type: ObjectType; description: string; rule: { groups?: Filter[][]; pipelines?: string[] } }
export interface Meta {
  // superadmin: quien está en la sesión puede «Ver como»; real_user: mirando como otro, quién es en realidad.
  superadmin?: boolean; real_user?: { id: number; name: string; email: string; photo_url: string | null };
  me: User & { deal_pipelines?: string[] }; properties: Property[]; pipelines: Pipeline[]; users: User[]; teams: Array<{ id: number; name: string }>; tags: Tag[]; key_props?: Partial<Record<ObjectType, string[]>>;
  orden_vistas?: Partial<Record<ObjectType, Array<number | string>>>;
  // Cómo guardó cada uno sus pestañas «Todos» y «Míos» (vistas.tsx, useDefectoFijas): por tipo de lista y pestaña.
  vistas_defecto?: Record<string, { all?: unknown; mine?: unknown }>;
  // El menú lateral a gusto de cada uno (MenuLateral.tsx): orden y secciones ocultas por grupo.
  menu?: Record<string, { orden: string[]; ocultos: string[] }>;
  menu_solo_iconos?: boolean;   // achicó la barra lateral a solo los íconos
  // Los pedidos vienen de Finnegans (src/worker/pedidosAMano.ts): solo con la llave de Configuración, y solo administradores.
  listado_empresas?: boolean;   // Empresas: ve todas y de quién son; las que no son de su perfil, en resumen
  crea_pedidos?: boolean;
  // Los Hubs de las otras empresas del grupo (src/worker/otrosHubs.ts).
  otros_hubs?: Array<{ clave: string; empresa: string; nombre: string; icono: string; url: string }>;
  // Lo que está en prueba (src/worker/betaLista.ts): lleva la etiqueta «Beta» (beta.tsx).
  beta?: string[];
  // EOS (docs/EOS.md): si participa de alguna reunión lo ve en el menú; quien dirige la empresa arma los equipos. logo: su versión.
  eos?: { participa: boolean; configura: boolean; logo: number | null };
  // Quién está usando el Hub (presencia.ts): el pase de la conexión, quién es uno y si ve a los demás. null: no le toca.
  presencia?: { pase: string; yo: number; ve: boolean } | null }
// Por qué no hay «Crear pedido» (el mismo texto que devuelve el servidor).
export const SIN_CREAR_PEDIDOS = 'Los pedidos vienen de Finnegans: no se crean a mano en el Hub. Cargalo en Finnegans y entra solo (en Producción, «Traer pedidos nuevos» lo trae ya). Acá se pueden mover y editar.';
// unidad: la unidad de negocio de un contacto (la de su empresa), que manda el servidor en las listas.
export interface CrmRecord { id: number; type: ObjectType; name: string; props: Record<string, any>; created_at: string; updated_at: string; archived: boolean; created_by?: number | null; ajeno?: boolean; tags?: number[]; unidad?: UnidadCalculada;
  coincide?: { palabras: string[]; productos: Array<{ nombre: string; detalle: string | null }> } }   // pedidos: qué producto coincidió con lo buscado (productoBuscado.tsx)
export interface Activity {
  id: number; type: 'note' | 'email' | 'call' | 'meeting' | 'task' | 'whatsapp'; occurred_at: string; owner_id: number | null; subject: string; body: string;
  direction: string | null; status: string | null; outcome: string | null; due_at: string | null; completed_at: string | null; priority: string | null;
  task_type: string | null; meta: Record<string, any>; links: Array<{ id: number; type: ObjectType; name: string }>; source: string; created_by: number | null;
  thread_id?: string | null; external_id?: string | null;
  // Tareas (tareas.ts): colaboradores además del responsable, y su conversación (cuántos comentarios y sin leer).
  colaboradores?: number[]; comentarios?: number; sin_leer?: number;
}
export interface Filter { prop: string; op: string; value?: unknown; values?: unknown[]; high?: unknown }

export const OBJECTS: Record<ObjectType, { path: string; plural: string; single: string; nameProp: string; create: string }> = {
  contact: { path: 'contacts', plural: 'Contactos', single: 'Contacto', nameProp: 'name', create: 'Crear contacto' },
  company: { path: 'companies', plural: 'Empresas', single: 'Empresa', nameProp: 'name', create: 'Crear empresa' },
  deal: { path: 'deals', plural: 'Negocios', single: 'Negocio', nameProp: 'dealname', create: 'Crear negocio' },
  order: { path: 'orders', plural: 'Pedidos', single: 'Pedido', nameProp: 'hs_order_name', create: 'Crear pedido' },
};
// Negocios y Pedidos son opcionales por empresa (src/empresa.ts).
export const usaTipo = (t: ObjectType) => tieneSeccion(OBJECTS[t].path as ClaveSeccion);
export const typeFromPath = (p: string) => (Object.entries(OBJECTS).find(([, v]) => v.path === p)?.[0] ?? 'contact') as ObjectType;
export const recordUrl = (type: ObjectType, id: number) => `/${OBJECTS[type].path}/${id}`;

// ---------- De dónde se viene ----------
// Las listas se abren limpias, en su primera pestaña, cuando se entra desde el menú u otra pantalla; y como se dejaron
// cuando se vuelve de una ficha (por la flecha «← Negocios» o el botón de atrás) o se recarga la página. App avisa
// cada cambio de pantalla, antes de que se dibuje la nueva.
const esLista = (p: string) => Object.values(OBJECTS).some((o) => p === `/${o.path}`);
const esFicha = (p: string) => Object.values(OBJECTS).some((o) => new RegExp(`^/${o.path}/[^/]+$`).test(p));
const rutas = { actual: '', lista: '', soloFichas: false, volver: false };
try {
  const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  if ((nav?.type === 'reload' || nav?.type === 'back_forward') && esLista(location.pathname)) { rutas.lista = location.pathname; rutas.soloFichas = true; }
} catch { /* navegador sin el dato: se abre limpia */ }
export function registrarRuta(p: string) {
  if (p === rutas.actual) return;
  rutas.actual = p;
  rutas.volver = esLista(p) && rutas.lista === p && rutas.soloFichas;
  if (esLista(p)) { rutas.lista = p; rutas.soloFichas = true; }
  else if (!esFicha(p)) rutas.soloFichas = false;
}
// ¿Se está volviendo a la lista que se dejó (pasando solo por fichas)?
export const vuelveALaLista = () => rutas.volver;

// ---------- «Ver como» (superadmin) ----------

// El usuario como el que se está mirando el CRM (auth.ts, verComo). Queda guardado en el navegador hasta «Volver a mi
// usuario»; cada pedido al servidor lo manda en la cabecera x-ver-como. Es solo para mirar.
const VER_COMO = 'crm:ver-como';
export function verComoId(): number | null {
  try { const v = Number(localStorage.getItem(VER_COMO)); return Number.isInteger(v) && v > 0 ? v : null; } catch { return null; }
}
export const cabecerasVerComo = (): Record<string, string> => { const id = verComoId(); return id ? { 'x-ver-como': String(id) } : {}; };
// Cambiar de usuario recarga la página: así no queda nada en memoria del anterior (listas, sin leer, tableros).
export function verComo(id: number | null) {
  try { if (id) localStorage.setItem(VER_COMO, String(id)); else localStorage.removeItem(VER_COMO); } catch { /* sin memoria: no se puede */ }
  window.location.reload();
}

// ---------- HTTP ----------

// Base ocupada (429 con `reintentar`, sobrecarga.ts): D1 atiende una consulta por vez y, si una tarda unos segundos, rechaza
// las que se le juntan. Pasa en segundos (07/12/2026: «No se pudo abrir el CRM: La base del CRM está con mucha carga»), así
// que las lecturas (GET) se reintentan solas, esperando cada vez más, con un aviso chico abajo, en vez de mostrar el error.
const avisarOcupada = (ocupada: boolean) => window.dispatchEvent(new CustomEvent('crm:base-ocupada', { detail: ocupada }));
let fondoDesde = 0;
const esOcupada = (e: unknown) => !!(e as Error & { data?: { reintentar?: boolean } }).data?.reintentar;
const conAzar = (ms: number) => new Promise((r) => setTimeout(r, ms * (0.75 + Math.random() / 2)));
// Son consultas con cuerpo. No llevan clave de cambio ni persisten datos de vistas previas o contactos.
const consultaMarketing = (metodo: string, ruta: string) => metodo === 'POST'
  && /^\/marketing\/(segmentos\/(conteos|contar|ids)|revisar-emails|(plantillas|campanas\/\d+)\/vista-previa)$/.test(ruta);

export function contarSegmentos(ids: number[], signal: AbortSignal) {
  return httpUnaVez<{ conteos: Record<number, number | null> }>('POST', '/marketing/segmentos/conteos', { ids }, {}, signal);
}

export async function http<T = any>(method: string, path: string, body?: unknown, extra: Record<string, string> = {}): Promise<T> {
  if (consultaMarketing(method, path)) return httpUnaVez<T>(method, path, body, extra);
  if (method !== 'GET') return guardar<T>(method, path, body, extra);
  // Nunca compartir una lectura anterior a un guardado, ni entre dos sesiones de «Ver como».
  const clave = JSON.stringify([path, extra, verComoId(), cambiosGuardados]);
  return lecturas.leer(clave, () => httpUnaVez<T>(method, path, body, extra));
}

const lecturas = coordinarLecturas(esOcupada, avisarOcupada, conAzar);

// Los refrescos automáticos conservan el último dato y esperan a su próximo turno.
// Una lectura de fondo no debe poner a toda la pantalla a reintentar.
export async function leerDeFondo<T>(path: string) {
  if (document.hidden || lecturas.esperando() || guardando || Date.now() < fondoDesde) throw new Error('Actualización pendiente');
  return httpUnaVez<T>('GET', path);
}

// ---------- Fila de cambios: guardar aunque la base esté ocupada ----------

// Pedido de Rodrigo del 17/12/2026: «que guarde algo y me dice que la base está ocupada… debería quedar en un queue y
// hacerse». Cada cambio (POST, PUT, PATCH, DELETE) lleva una clave única (x-clave-cambio). Si la base contesta ocupada, el
// cambio queda en una fila guardada en el navegador y se vuelve a mandar solo, esperando cada vez más, hasta que entra: la
// pantalla espera con «Guardando…» chico abajo, sin error. Si se cierra o recarga el Hub antes, la fila sigue al volver a
// abrirlo. El servidor anota las claves hechas (cambiosUnicos.ts): un cambio nunca se hace dos veces, aunque lo mande otra
// pestaña. Cualquier otro error (permiso, dato inválido) se muestra al toque, como siempre.
// Un formulario con archivos (FormData) se reintenta mientras la página está abierta, pero no se guarda en la fila.
const FILA = 'crm:fila-cambios';
const ESPERAS_GUARDAR = [1000, 2000, 4000, 8000, 15000, 30000];   // y después cada 30 segundos, hasta que entre
const VIGENCIA_FILA = 86_400_000;   // un cambio de más de un día no se manda (podría pisar lo que otro cambió después)
type Pendiente = { clave: string; method: string; path: string; body?: unknown; extra: Record<string, string>; at: number; usuario?: number | null };
const leerFila = (): Pendiente[] => { try { const v = JSON.parse(localStorage.getItem(FILA) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const escribirFila = (f: Pendiente[]) => { try { if (f.length) localStorage.setItem(FILA, JSON.stringify(f)); else localStorage.removeItem(FILA); } catch { /* sin memoria: queda solo en la página */ } };
const sacarDeFila = (clave: string) => escribirFila(leerFila().filter((p) => p.clave !== clave));
let guardando = 0;
const avisarGuardando = (delta: number) => { guardando += delta; window.dispatchEvent(new CustomEvent('crm:guardando', { detail: guardando })); };
const nuevaClave = () => (crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);
// Quién guardó: la fila de otro usuario (otra sesión en la misma compu) no se manda con la sesión de este.
let usuarioActual: number | null | undefined;
export const usuarioDeLaFila = (id: number | null) => { usuarioActual = id; };

async function guardar<T>(method: string, path: string, body: unknown, extra: Record<string, string>): Promise<T> {
  const clave = extra['x-clave-cambio'] ?? nuevaClave();
  const conClave = { ...extra, 'x-clave-cambio': clave };
  try {
    return await contarEnvio(httpUnaVez<T>(method, path, body, conClave));
  } catch (e) {
    if (!esOcupada(e)) throw e;
  }
  const pendiente: Pendiente = { clave, method, path, body, extra: conClave, at: Date.now(), usuario: usuarioActual };
  if (!(body instanceof FormData)) escribirFila([...leerFila().filter((p) => p.clave !== clave), pendiente]);
  const espera = reintentarHastaQueEntre<T>(pendiente);
  // Lo que quedó en la fila sigue solo aunque se recargue; un archivo no entra en la fila, y hay que esperarlo (sinGuardar.ts).
  return leerFila().some((p) => p.clave === clave) ? espera : contarEnvio(espera);
}

async function reintentarHastaQueEntre<T>(p: Pendiente): Promise<T> {
  avisarGuardando(1);
  try {
    for (let i = 0; ; i++) {
      await conAzar(ESPERAS_GUARDAR[Math.min(i, ESPERAS_GUARDAR.length - 1)]);
      try {
        const r = await httpUnaVez<T>(p.method, p.path, p.body, p.extra);
        sacarDeFila(p.clave);
        return r;
      } catch (e) {
        if (esOcupada(e)) continue;
        sacarDeFila(p.clave);
        throw e;
      }
    }
  } finally {
    avisarGuardando(-1);
  }
}

// Al abrir el Hub: los cambios que quedaron en la fila (se cerró o recargó antes de que entraran) se mandan de a uno.
// Si otra pestaña los está mandando, la clave hace que el servidor no los repita.
let filaRetomada = false;
export function retomarFila(avisar?: (msg: string, err?: boolean) => void) {
  // Mirando como otro usuario no se cambia nada (api.ts): la fila espera a que se vuelva al propio.
  if (filaRetomada || verComoId()) return;
  filaRetomada = true;
  const ahora = Date.now();
  const anteriores = leerFila();
  const fila = anteriores.filter((p) => !consultaMarketing(p.method, p.path));
  if (fila.length !== anteriores.length) escribirFila(fila);
  const vigentes = fila.filter((p) => ahora - p.at < VIGENCIA_FILA && (p.usuario == null || usuarioActual == null || p.usuario === usuarioActual));
  const vencidos = fila.filter((p) => ahora - p.at >= VIGENCIA_FILA);
  if (vencidos.length) escribirFila(fila.filter((p) => !vencidos.includes(p)));
  if (!vigentes.length) return;
  void (async () => {
    let ok = 0; const fallas: string[] = [];
    for (const p of vigentes) {
      try {
        await httpUnaVez(p.method, p.path, p.body, p.extra);
        sacarDeFila(p.clave); ok++;
      } catch (e) {
        if (esOcupada(e)) {
          try { await reintentarHastaQueEntre(p); ok++; } catch (e2) { fallas.push((e2 as Error).message); }
        } else { sacarDeFila(p.clave); fallas.push((e as Error).message); }
      }
    }
    if (avisar && ok) avisar(ok === 1 ? 'Se guardó el cambio que había quedado pendiente.' : `Se guardaron los ${ok} cambios que habían quedado pendientes.`);
    if (avisar && fallas.length) avisar(`Un cambio que había quedado pendiente no se pudo guardar: ${fallas[0]}`, true);
  })();
}

async function httpUnaVez<T = any>(method: string, path: string, body?: unknown, extra: Record<string, string> = {}, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method, signal,
      // Un formulario con archivos (FormData) va como está: el navegador pone el tipo con su separador.
      headers: { ...(body === undefined || body instanceof FormData ? {} : { 'content-type': 'application/json' }), ...cabecerasVerComo(), ...extra },
      body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
      credentials: 'same-origin',
      // Con la sesión de Cloudflare Access vencida, /api contesta con un redireccionamiento al login: seguirlo falla sin
      // decir por qué. Así se ve y se recarga la página, que lleva al login (revisión de la versión celular, 18/11/2026).
      redirect: 'manual',
    });
  } catch {
    // Sin señal (o el servidor no contestó): un mensaje en castellano, no «Failed to fetch».
    throw new Error(navigator.onLine === false ? 'Sin conexión: revisá la señal y probá de nuevo.' : 'No se pudo conectar con el Hub. Probá de nuevo en un momento.');
  }
  if (res.type === 'opaqueredirect' || (res.status === 0 && res.type !== 'basic')) {
    window.location.reload();
    return new Promise<T>(() => { /* la página se va al login */ });
  }
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { error: `El Hub contestó algo inesperado (${res.status}). Probá de nuevo.` }; }
  // El usuario que se estaba mirando ya no está (o se perdió el permiso): vuelve al propio.
  if (res.status === 403 && data?.ver_como_invalido && verComoId()) { verComo(null); throw new Error(data.error); }
  // Sin sesión (o vencida): a la pantalla de «Ingresar con Google», y después de vuelta a donde estaba.
  if (res.status === 401 && data?.login) {
    window.location.assign(`${data.login}?volver=${encodeURIComponent(window.location.pathname + window.location.search)}`);
    return new Promise<T>(() => { /* la página se va */ });
  }
  // El servidor pide confirmar antes de hacer algo que tiene consecuencias afuera del CRM (anular un pedido también lo anula
  // en ClickUp): se pregunta con su mensaje y, si se acepta, se repite igual con la confirmación. Vale para todas las
  // pantallas que lo cambian (la ficha, el tablero, la lista, las acciones masivas).
  if (res.status === 409 && data?.confirmar && !extra['x-confirmar']) {
    if (window.confirm(data.error)) return http<T>(method, path, body, { ...extra, 'x-confirmar': String(data.confirmar) });
    const err = new Error('Quedó como estaba.') as Error & { data?: any };
    err.data = { ...data, cancelado: true };
    throw err;
  }
  if (res.status === 429 && data?.reintentar) {
    const segundos = Number(res.headers.get('retry-after')) || 60;
    fondoDesde = Math.max(fondoDesde, Date.now() + segundos * 1000);
  }
  if (!res.ok) {
    const err = new Error(data?.error ?? `Error ${res.status}`) as Error & { data?: any };
    err.data = data;
    throw err;
  }
  if (extra['x-clave-cambio']) cambiosGuardados++;
  return data as T;
}

// Renovar los contadores al navegar después de guardar, incluidos los cambios que salieron de la fila.
// Son datos secundarios: si D1 está ocupada, no competir con las lecturas y escrituras del usuario.
let cambiosGuardados = 0;
export const versionCambios = () => cambiosGuardados;
export async function leerContador(path: string) {
  const r = await leerDeFondo<{ total?: number; me_toca?: number }>(path);
  return r.me_toca ?? r.total ?? 0;
}

// Rellenar la caché geográfica es una tarea automática. No dejarla en la fila de cambios del usuario
// ni volver a pedirla en otras pantallas si D1 o el servicio del mapa no responden.
export function ubicarDestinosDeFondo() {
  if (lecturas.esperando() || guardando || Date.now() < fondoDesde) return;
  return httpUnaVez<{ pendientes: number }>('POST', '/recorridos/libreta/mapa');
}

export function qs(params: Record<string, unknown>) {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    s.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
  }
  const out = s.toString();
  return out ? `?${out}` : '';
}

// ---------- Contexto de configuración ----------

const MetaCtx = createContext<{ meta: Meta; reload: () => Promise<void> } | null>(null);

export function MetaProvider({ children }: { children: ReactNode }) {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try { setMeta(await http<Meta>('GET', '/meta')); } catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => { reload(); }, [reload]);
  if (error) return (
    <div className="empty">
      No se pudo abrir el CRM: {error}
      <div><button type="button" className="btn" onClick={() => { setError(null); reload(); }}>Reintentar</button></div>
    </div>
  );
  if (!meta) return <Cargando pantalla texto={`Abriendo ${EMPRESA.hub}…`} />;
  return <MetaCtx.Provider value={{ meta, reload }}>{children}</MetaCtx.Provider>;
}

export function useMeta() {
  const v = useContext(MetaCtx);
  if (!v) throw new Error('MetaProvider faltante');
  return v;
}

export function propsOf(meta: Meta, type: ObjectType) {
  return meta.properties.filter((p) => p.object_type === type);
}
export function propOf(meta: Meta, type: ObjectType, name: string) {
  return meta.properties.find((p) => p.object_type === type && p.name === name);
}
export function stageOf(meta: Meta, id?: string) {
  for (const p of meta.pipelines) {
    const s = p.stages.find((st) => st.id === id);
    if (s) return { stage: s, pipeline: p };
  }
  return null;
}
// Cada equipo arranca en su pipeline (Corporate en Corporate, Formas Shop en Formas Shop).
// Pipeline con el que arranca Negocios: el de su equipo (el primero de sus equipos que tenga uno); si no tiene, donde tiene
// más negocios; si no, el primero.
export function defaultPipeline(meta: Meta) {
  return teamsOf(meta.me).map((t) => meta.pipelines.find((p) => p.team_id === t)).find(Boolean)
    ?? meta.pipelines.find((p) => p.id === meta.me.deal_pipelines?.[0])
    ?? meta.pipelines[0];
}
// Quién ve un pipeline (misma regla que el servidor): los administradores, todos; quien tiene pipelines elegidos en
// Configuración → Usuarios, esos; si no, sin equipos en el pipeline, todos, y con equipos, los de esos equipos.
export function userTeams(u: User) {
  let extra: number[] = [];
  try { extra = JSON.parse(u.extra_teams ?? '[]'); } catch { /* sin equipos extra */ }
  return new Set([u.team_id, ...extra].filter((t): t is number => t != null).map(Number));
}
// Los pipelines elegidos para el usuario en Configuración → Usuarios (null: según sus equipos).
export function pipelinesDe(u: Pick<User, 'pipelines'>): string[] | null {
  if (!u.pipelines) return null;
  try { const v = JSON.parse(u.pipelines); return Array.isArray(v) ? v.map(String) : null; } catch { return null; }
}
export function canSeePipeline(u: User, p: Pipeline) {
  if (u.role === 'admin') return true;
  const elegidos = pipelinesDe(u);
  if (elegidos) return elegidos.includes(p.id);
  const teams = p.config.visible_teams ?? [];
  if (!teams.length) return true;
  const mine = userTeams(u);
  return teams.some((t) => mine.has(Number(t)));
}
// Lo que falta completar para pasar un negocio a una etapa.
// Un dato obligatorio falta si está vacío; el valor del negocio, también si es $0 (la misma regla que el servidor).
export const faltaDato = (k: string, v: unknown) => v == null || v === '' || (k === 'amount' && !(Number(v) > 0));
// Solo lo obligatorio que falta (al crear un negocio o al cambiar la etapa de muchos a la vez, lo opcional no se pide).
export const faltanObligatorias = (stage: Stage, props: Record<string, unknown>) => (stage.config?.required_props ?? []).filter((k) => faltaDato(k, props[k]));
// Lo que hay que pedir para entrar a la etapa: lo obligatorio que falta y lo opcional que falta y todavía no se preguntó.
// `preguntado`: lo que ya contestó la ventana (si dejó vacío un opcional, viene igual con su clave y no se vuelve a pedir).
export function missingFor(stage: Stage, props: Record<string, unknown>, preguntado: Record<string, unknown> = {}) {
  const obligatorias = (stage.config?.required_props ?? []).filter((k) => faltaDato(k, props[k]));
  const opcionales = (stage.config?.ask_props ?? []).filter((k) => !obligatorias.includes(k) && faltaDato(k, props[k]) && !(k in preguntado));
  return [...obligatorias, ...opcionales];
}
export const userOf = (meta: Meta, id: unknown) => (id == null || id === '' ? undefined : meta.users.find((u) => u.id === Number(id)));
export const userName = (meta: Meta, id: unknown) => userOf(meta, id)?.name ?? (id ? `Usuario ${id}` : 'Sin asignar');

// ---------- Formato ----------

const money = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 });
const moneyUsd = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const number = new Intl.NumberFormat('es-AR');
// Montos: desde un millón, abreviados («$ 23,4 M»; desde 100 millones sin decimales: «$ 190 M», «$ 4.762 M»).
// fmtMoneyExact da la cifra completa (para el título al pasar el mouse y donde haga falta exacto).
const millones1 = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 1 });
const millones0 = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });
export const fmtMoneyExact = (v: unknown, currency?: string) => (v == null || v === '' ? '' : (currency === 'USD' ? moneyUsd : money).format(Number(v)));
export const fmtMoney = (v: unknown, currency?: string) => {
  if (v == null || v === '') return '';
  const n = Number(v);
  if (!Number.isFinite(n) || Math.abs(n) < 1_000_000) return fmtMoneyExact(v, currency);
  const m = Math.abs(n) / 1_000_000;
  return `${n < 0 ? '-' : ''}${currency === 'USD' ? 'US$' : '$'}\u00a0${(m >= 100 ? millones0 : millones1).format(m)}\u00a0M`;
};
export const fmtPedidos = (n: unknown) => `${fmtNumber(n)} ${Number(n) === 1 ? 'pedido' : 'pedidos'}`;
export const fmtNumber = (v: unknown) => (v == null || v === '' ? '' : number.format(Number(v)));

// ¿El saldo pendiente del pedido es total o parcial? (pedido de Rodrigo del 13/11/2026: si ya pagó algo, el anticipo, o
// no). Lo pagado es lo cobrado de sus facturas («Cobrado», importe_cobrado: de cada factura, su neto menos lo que falta
// cobrar de ella; scripts/pedidos-totales.mjs), sobre lo cobrado más el saldo; todo sin IVA, de Finnegans. No se resta el
// saldo del total del pedido: si la factura no coincide con el pedido (otro precio, otro IVA), la diferencia parecía un pago
// (aviso de Rodrigo del 20/11/2026: el PDV 31748 figuraba con el 17 % pagado, que era un IVA que su factura no tenía). Solo mientras no llegó
// lo cobrado se usa esa resta. Menos del 1 % cuenta como nada (redondeos, percepciones). Sin saldo, ya todo pago o sin con
// qué comparar: null.
// ¿Está facturado el pedido? Según lo que Finnegans dice que falta facturar (importe_por_facturar), con la misma regla que
// src/worker/facturado.ts (el conector de Claude devuelve lo mismo): «sin_facturar» si falta el pedido entero, «en_parte»
// si ya tiene alguna factura y queda algo, null si está facturado, anulado o sin dato de Finnegans (no saber no es «sin
// facturar»; pedido de Rodrigo del 07/12/2026: sin falsos positivos).
export function facturacionPedido(p: Record<string, unknown>): { estado: 'sin_facturar' | 'en_parte'; falta: number } | null {
  const n = (v: unknown) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  if (p.hs_pipeline_stage === '3c85a297-e9ce-400b-b42e-9f16853d69d6') return null;
  const pf = n(p.importe_por_facturar);
  if (pf == null || pf <= 0) return null;
  const total = n(p.hs_total_price);
  return { estado: p.factura_numero || (total != null && pf < total - 1) ? 'en_parte' : 'sin_facturar', falta: pf };
}

export function cobroPedido(p: Record<string, unknown>) {
  const num = (v: unknown) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const saldo = num(p.saldo_pendiente_de_pago_mxn), cobrado = num(p.importe_cobrado);
  if (saldo == null || saldo <= 0) return null;
  const total = cobrado != null ? cobrado + saldo : num(p.hs_total_price);
  if (total == null || total <= 0) return null;
  const pagado = cobrado ?? total - saldo;
  if (pagado <= total * 0.01) return { parcial: false, pagado: 0, total, pct: 0 };
  return { parcial: true, pagado, total, pct: Math.min(99, Math.max(1, Math.round((pagado / total) * 100))) };
}
// Reusar los formatos en todas las celdas de la lista.
const fecha = new Intl.DateTimeFormat('es-AR', { day: '2-digit', month: 'short', year: 'numeric' });
const fechaHora = new Intl.DateTimeFormat('es-AR', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
export function fmtDate(v: unknown, withTime = false) {
  if (!v) return '';
  const s = String(v);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T12:00:00`) : new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  return (withTime ? fechaHora : fecha).format(d);
}
// «Última compra» se lee de un vistazo (pedido de Rodrigo del 21/12/2026): cuántos días pasaron y la fecha abreviada
// («hace 18 d · 3 dic»; con año si no es de este año: «17 jun 2025»). El dato guardado sigue siendo la fecha (AAAA-MM-DD)
// y la columna se sigue ordenando por fecha. Los días se cuentan por día calendario, no por horas.
export const FECHAS_HACE_DIAS = new Set(['fecha_ultima_compra']);
export function diasDesde(v: unknown, hoy = new Date()): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v ?? ''));
  if (!m) return null;
  const f = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const h = Date.UTC(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
  return Math.round((h - f) / 86_400_000);
}
export function fmtFechaCorta(v: unknown, hoy = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v ?? ''));
  if (!m) return fmtDate(v);
  const mes = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'][Number(m[2]) - 1];
  return `${Number(m[3])} ${mes}${Number(m[1]) === hoy.getFullYear() ? '' : ` ${m[1]}`}`;
}
// `largo`: «hace 18 días» (fichas); si no, «hace 18 d» (celdas de las listas).
export function fmtHaceDias(v: unknown, largo = false, hoy = new Date()) {
  const d = diasDesde(v, hoy);
  if (d == null) return fmtDate(v);
  if (d < 0) return fmtFechaCorta(v, hoy);
  return d === 0 ? 'hoy' : d === 1 ? 'ayer' : largo ? `hace ${d} días` : `hace ${d} d`;
}
// `corto` («hace 27 min», «hace 3 h», «hace 6 d»): para las tarjetas del tablero, donde no entra el texto largo.
export function fmtRelative(v: unknown, corto = false) {
  if (!v) return '';
  const d = new Date(String(v));
  const diff = (Date.now() - d.getTime()) / 1000;
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat('es', { numeric: 'auto', style: corto ? 'short' : 'long' });
  if (abs < 3600) return rtf.format(-Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(-Math.round(diff / 3600), 'hour');
  if (abs < 86400 * 30) return rtf.format(-Math.round(diff / 86400), 'day');
  return fmtDate(v);
}
// Solo links http(s): un valor cargado por una integración no puede ejecutar código al hacer clic.
export function safeUrl(v: unknown) {
  const s = String(v ?? '').trim();
  if (/^https?:\/\//i.test(s)) return s;
  if (/^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(s)) return `https://${s}`;
  return undefined;
}

// Link para abrir el chat de WhatsApp con un teléfono. Los de Argentina van como los usa WhatsApp, 549 + característica +
// número, aunque estén cargados a mano («011 15 4567-8901», «+54 11 4567 8901», «3465 53-6693»…); los de otro país,
// tal cual si traen el «+». Sin número que alcance, nada.
export function whatsappUrl(v: unknown) {
  const s = String(v ?? '').trim();
  let d = s.replace(/\D/g, '');
  const intl = s.startsWith('+') || d.startsWith('00');
  d = d.replace(/^00/, '');
  if (d.length < 8) return undefined;
  if (d.startsWith('54') && (intl || d.length >= 12)) d = d.slice(2).replace(/^9/, '');
  else if (intl || (!d.startsWith('0') && d.length !== 10 && !(d.length === 12 && /^\d{2,4}15/.test(d)))) return `https://wa.me/${d}`;
  d = d.replace(/^0/, '');
  // El «15» de los celulares va después de la característica (2 a 4 dígitos) y WhatsApp no lo usa.
  if (d.length === 12) { const i = [2, 3, 4].find((k) => d.slice(k, k + 2) === '15'); if (i != null) d = d.slice(0, i) + d.slice(i + 2); }
  return d.length >= 10 ? `https://wa.me/549${d.slice(-10)}` : undefined;
}

// Una foto achicada en el navegador antes de subirla (remitos): el lado mayor hasta `lado` píxeles, en JPEG, y que no pase
// de `max` bytes (una fila de la base no puede pasar de 2 MB). Los PDF y las fotos chicas van como están.
export async function achicarImagen(file: File, lado = 2000, max = 1_800_000): Promise<File> {
  if (!file.type.startsWith('image/') || /heic|heif|gif/.test(file.type)) return file;
  let bmp: ImageBitmap;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { return file; }
  const escala = Math.min(1, lado / Math.max(bmp.width, bmp.height));
  if (escala === 1 && file.size <= max) { bmp.close(); return file; }
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * escala);
  canvas.height = Math.round(bmp.height * escala);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';   // un PNG con fondo transparente quedaba con fondo negro en el JPEG
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  let blob: Blob | null = null;
  for (const q of [0.85, 0.75, 0.6, 0.5]) {
    blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', q));
    if (blob && blob.size <= max) break;
  }
  return blob ? new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
}

export function initials(name: string) {
  return name.split(/\s+/).filter((w) => /^[\p{L}\p{N}]/u.test(w)).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '·';
}

export function formatValue(meta: Meta, type: ObjectType, name: string, value: unknown, props?: Record<string, any>): string {
  if (value == null || value === '') return '';
  if (name === 'dealstage') return stageOf(meta, String(value))?.stage.label ?? String(value);
  if (name === 'pipeline') return meta.pipelines.find((p) => p.id === value)?.label ?? String(value);
  // «Propietarios anteriores» (propietariosAnteriores.tsx): ids separados por «;» → los nombres.
  if (name === 'propietarios_anteriores' && (type === 'contact' || type === 'company')) {
    return String(value).split(';').filter((x) => /^\d+$/.test(x.trim())).map((x) => userName(meta, Number(x))).join(', ');
  }
  if (type === 'company' && FECHAS_HACE_DIAS.has(name) && diasDesde(value) != null) return `${fmtHaceDias(value)} · ${fmtFechaCorta(value)}`;
  const p = propOf(meta, type, name);
  if (!p) return String(value);
  switch (p.type) {
    case 'owner': return userName(meta, value);
    case 'currency': return fmtMoney(value, name.endsWith('_usd') ? 'USD' : props?.deal_currency_code ?? props?.hs_currency_code);
    case 'number': return fmtNumber(value);
    case 'date': return fmtDate(value);
    case 'datetime': return fmtDate(value, true);
    case 'bool': return value === 'true' ? 'Sí' : value === 'false' ? 'No' : String(value);
    case 'enum': {
      // A una comercial de Corporate el anticipo no le llega entre las opciones (api.ts, propiedadesDe): si igual ve un
      // pedido en esa etapa (de otra unidad), su nombre.
      const label = p.options.find((o) => o.value === value)?.label
        ?? (type === 'order' && name === 'hs_pipeline_stage' && value === ETAPA_ANTICIPO ? '$ Pendiente de Anticipo' : String(value));
      // La etapa de un pedido se llama distinto según su unidad (etapasPedido.ts): con el pedido a mano, la de su unidad.
      return type === 'order' && name === 'hs_pipeline_stage' && props ? nombreEtapaPedido(value, label, [props.unidad_de_negocio]) : label;
    }
    case 'multienum': return String(value).split(';').map((v) => p.options.find((o) => o.value === v)?.label ?? v).join(', ');
    default: return String(value);
  }
}

// ---------- Avisos ----------

// `accion`: un botón en el aviso (por ejemplo «Deshacer»); el aviso dura más para que dé tiempo a tocarlo.
export type AccionToast = { label: string; onClick: () => void };
const ToastCtx = createContext<(msg: string, err?: boolean, accion?: AccionToast) => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const [t, setT] = useState<{ msg: string; err: boolean; accion?: AccionToast } | null>(null);
  const timer = useRef<number>();
  const show = useCallback((msg: string, err = false, accion?: AccionToast) => {
    setT({ msg, err, accion });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setT(null), err ? 6000 : accion ? 7000 : 2800);
  }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      <AvisoBaseOcupada />
      {t && (
        <div className={`toast${t.err ? ' err' : ''}`} role={t.err ? 'alert' : 'status'}>
          <span className="toast-ic" aria-hidden="true"><svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d={t.err ? 'M5 5l6 6M11 5l-6 6' : 'M4 8.5 6.8 11 12 5'} /></svg></span>
          <span className="toast-msg">{t.msg}</span>
          {t.accion && <button type="button" className="toast-accion" onClick={() => { const a = t.accion!; window.clearTimeout(timer.current); setT(null); a.onClick(); }}>{t.accion.label}</button>}
        </div>
      )}
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

// Mientras la base está ocupada (http y la fila de cambios, arriba): un aviso chico abajo, sin error. Si hay cambios
// esperando, «Guardando…»: quedan en la fila y entran solos, aunque se cierre el Hub.
function AvisoBaseOcupada() {
  const [ocupada, setOcupada] = useState(false);
  const [enFila, setEnFila] = useState(0);
  const avisar = useToast();
  useEffect(() => {
    const f = (e: Event) => setOcupada(!!(e as CustomEvent<boolean>).detail);
    const g = (e: Event) => setEnFila(Number((e as CustomEvent<number>).detail) || 0);
    window.addEventListener('crm:base-ocupada', f);
    window.addEventListener('crm:guardando', g);
    // Lo que quedó pendiente de la última vez que se usó el Hub en esta compu.
    void http<{ id: number }>('GET', '/me').then((me) => usuarioDeLaFila(me?.id ?? null)).catch(() => undefined).finally(() => retomarFila(avisar));
    return () => { window.removeEventListener('crm:base-ocupada', f); window.removeEventListener('crm:guardando', g); };
  }, [avisar]);
  if (!ocupada && !enFila) return null;
  return (
    <div className="aviso-guardando" role="status" title="La base está ocupada un momento. Lo que guardaste queda en fila y entra solo, aunque cierres el Hub.">
      <Cargando icono />
      {enFila ? (enFila === 1 ? 'Guardando…' : `Guardando ${enFila} cambios…`) : 'Cargando…'}
    </div>
  );
}

// Lo último que trajo cada pedido al servidor (tableros y listas), para mostrarlo al toque al volver a una pestaña o vista
// mientras se actualiza (como HubSpot). Se guarda solo en la memoria de la página; las últimas 40 respuestas.
const memoria = new Map<string, unknown>();
export function olvidarMemoria(prefijo = '') { for (const k of [...memoria.keys()]) if (k.startsWith(prefijo)) memoria.delete(k); }
function recordar(key: string, data: unknown) {
  memoria.delete(key);
  memoria.set(key, data);
  if (memoria.size > 40) memoria.delete(memoria.keys().next().value as string);
}

// Datos de un pedido al servidor. Con `key` (la dirección del pedido) usa la memoria: si ya se vio, lo muestra enseguida
// y lo actualiza atrás. `fresh` dice si lo que se ve corresponde a lo pedido ahora (si no, es lo de antes, esperando).
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[], key?: string) {
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean; key?: string }>({ loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    // Al reintentar se borra el error anterior. Una respuesta que llega tarde (ya se pidió otra cosa) no se guarda.
    setState((s) => ({ ...s, loading: true, error: undefined }));
    fn().then((data) => { if (alive) { if (key) recordar(key, data); setState({ data, loading: false, key }); } })
      .catch((e) => alive && setState((s) => ({ ...s, error: (e as Error).message, loading: false, key })));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  const otro = key !== undefined && state.key !== key;
  const guardado = otro && memoria.has(key) ? (memoria.get(key) as T) : undefined;
  return {
    ...state, data: guardado ?? state.data, error: otro ? undefined : state.error, loading: state.loading || otro,
    fresh: !otro || guardado !== undefined, reload: () => setTick((x) => x + 1),
  };
}

export function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

// ---------- Íconos (trazo simple, 24x24) ----------

const paths: Record<string, string> = {
  bag: 'M5 8h14l-1.2 12.1a1 1 0 0 1-1 .9H7.2a1 1 0 0 1-1-.9zM9 8V6.5a3 3 0 0 1 6 0V8',
  pausa: 'M9 5v14M15 5v14',
  achicar: 'M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7',
  agrandar: 'M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7',
  briefcase: 'M3 8h18v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM8 8V5.5A1.5 1.5 0 0 1 9.5 4h5A1.5 1.5 0 0 1 16 5.5V8M3 13h18',
  smile: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01',
  home: 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  contact: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 9a7 7 0 0 1 14 0',
  company: 'M4 21V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16M15 9h4a1 1 0 0 1 1 1v11M8 8h3M8 12h3M8 16h3M3 21h18',
  // Una fábrica: los proveedores e impresores (en el menú, para no repetir el edificio de Empresas).
  fabrica: 'M3 21V10l6 4v-4l6 4V4h5v17zM7.5 17.5h1M11.5 17.5h1M15.5 17.5h1',
  // Una hoja: los documentos (el clip es para adjuntar).
  documento: 'M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM14 3v5h5M8.5 13h7M8.5 17h5',
  // Una remera: los productos (la bolsa se confundía con el canasto de Pedidos).
  remera: 'M8.5 4 3 7l2 4.5 2.5-1V20h9v-9.5l2.5 1L21 7l-5.5-3a3.5 3.5 0 0 1-7 0z',
  deal: 'M3 7h18v12H3zM8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 12h18',
  order: 'M6 2l1.5 4h9L18 2M4 6h16l-1.5 14h-13zM9 11h6',
  task: 'M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11',
  note: 'M4 4h12l4 4v12H4zM8 10h8M8 14h8M8 18h5',
  email: 'M3 5h18v14H3zM3 6l9 7 9-7',
  megafono: 'M4 9v6h4l9 5V4L8 9zM8 15v5h3v-3.4M20 9.5v5',
  call: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2',
  meeting: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  whatsapp: 'M4 20l1.3-3.9A8 8 0 1 1 8 19zM9 9c0 3 2 6 6 6l1-1.5-2-1-1 1c-1-.5-2-1.5-2.5-2.5l1-1-1-2z',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-5-5',
  plus: 'M12 5v14M5 12h14',
  x: 'M6 6l12 12M18 6L6 18',
  check: 'M5 12l5 5 9-10',
  mic: 'M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5 11a7 7 0 0 0 14 0M12 18v3M9 21h6',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  board: 'M4 4h5v16H4zM10 4h5v10h-5zM16 4h4v13h-4z',
  table: 'M3 5h18v14H3zM3 10h18M3 15h18M9 5v14',
  filter: 'M3 5h18l-7 8v6l-4 2v-8z',
  columns: 'M4 4h6v16H4zM14 4h6v16h-6z',
  download: 'M12 3v12M7 10l5 5 5-5M4 21h16',
  refresh: 'M20 11a8 8 0 0 0-14.6-4.5M4 4v4h4M4 13a8 8 0 0 0 14.6 4.5M20 20v-4h-4',
  undo: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  copy: 'M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1zM5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1',
  upload: 'M12 15.5V4M7 8.5L12 3.5l5 5M4 15v3.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V15',
  menu: 'M4 6h16M4 12h16M4 18h16',
  dots: 'M5 11a1 1 0 1 0 0 2a1 1 0 1 0 0-2ZM12 11a1 1 0 1 0 0 2a1 1 0 1 0 0-2ZM19 11a1 1 0 1 0 0 2a1 1 0 1 0 0-2Z',
  history: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2',
  merge: 'M6 3v6a6 6 0 0 0 6 6h6M18 15l-3-3M18 15l-3 3M6 21v-4',
  tijera: 'M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM20 4 8.12 15.88M14.47 14.48 20 20M8.12 8.12 12 12',
  trash: 'M4 7h16M10 11v6M14 11v6M5 7l1 13h12l1-13M9 7V4h6v3',
  external: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z',
  receipt: 'M6 3h12v18l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5L6 21zM9.5 8h5M9.5 12h5M9.5 16h3',
  printer: 'M6 9V3h12v6M6 18H4v-7h16v7h-2M7 14h10v7H7z',
  truck: 'M2.5 6.5h11v9h-11zM13.5 9.5h4l3 3v3h-7M6.5 18.5a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6zM17 18.5a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6z',
  boceto: 'M4 20l4-1L19 8a2.1 2.1 0 0 0-3-3L5 16zM14 7l3 3M4 20h6',
  chevron: 'M15 18l-6-6 6-6',
  down: 'M6 9l6 6 6-6',
  updown: 'M8 9l4-4 4 4M8 15l4 4 4-4',
  // Tema (TemaBoton.tsx): sol = claro, luna = oscuro, pantalla = automático (como el sistema); «theme» = alto contraste.
  sol: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  luna: 'M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z',
  pantalla: 'M3 4h18v12H3zM8 20h8M12 16v4',
  theme: 'M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18zM12 3v18M12 3a9 9 0 0 1 0 18',
  timer: 'M10 2h4M12 14l3-3M12 22a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z',
  chat: 'M4 5h16v11H10l-5 4v-4H4z',
  spark: 'M12 3l1.9 5.6L19.5 10.5 13.9 12.4 12 18l-1.9-5.6L4.5 10.5l5.6-1.9zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z',
  clip: 'M20.5 11.5l-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5M15.5 9.5h.01',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  camera: 'M4 8h3.5L9 6h6l1.5 2H20v11H4zM12 16.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  reply: 'M9 15l-5-5 5-5M4 10h10a6 6 0 0 1 6 6v3',
  send: 'M4 12l16-8-6 16-2.5-6.5z',
  at: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM16 12v1.5a2.5 2.5 0 0 0 5 0V12a9 9 0 1 0-3.5 7.1',
  sound: 'M11 5 6.5 9H3v6h3.5l4.5 4zM15 9a4 4 0 0 1 0 6M17.8 6.2a8 8 0 0 1 0 11.6',
  bell: 'M6 16V11a6 6 0 1 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M8 14h2M14 14h2M8 17h2',
  // Un volante: los choferes.
  volante: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM3.2 10.6l6.4 1.1M20.8 10.6l-6.4 1.1M12 14.5V21',
  route: 'M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8 17h7a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h7',
  pin: 'M12 21s7-6.2 7-11.5a7 7 0 0 0-14 0C5 14.8 12 21 12 21zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  alert: 'M12 4l9 16H3zM12 10v4M12 17h.01',
  star: 'M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.9z',
  // Una llave: el código de ingreso del perfil Depósito.
  key: 'M8 15a4 4 0 1 1 3.5-6M11.5 9H21l-2 2.5 2 2.5h-3l-1.5-1.5L15 14h-3.5M8 13.5h.01',
  // La carita de un agente: quien usa el Hub a través de Claude (PresenciaBoton.tsx).
  agente: 'M7.5 8h9a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3h-9a3 3 0 0 1-3-3v-5a3 3 0 0 1 3-3zM12 8V4.5M12 4.5h.01M9.3 12.6v1.4M14.7 12.6v1.4',
  // Una caja: los bultos.
  box: 'M3 7.5 12 3l9 4.5v9L12 21l-9-4.5zM3 7.5l9 4.5 9-4.5M12 12v9',
  // Flechas de lo que sale y lo que entra del depósito.
  sale: 'M5 12h14M13 6l6 6-6 6',
  entra: 'M19 12H5M11 6l-6 6 6 6',
  vector: 'M5 19C7 9 17 9 19 19M3.5 17.5h3v3h-3zM17.5 17.5h3v3h-3zM10.5 5.5h3v3h-3zM12 8.5v3',
  // Las partes de EOS y los controles de su reunión (web/src/eos/iconos.tsx).
  roca: 'M2.5 20 9 8l4 7 2.5-4L21.5 20zM7 11.8l2 1.7 1.7-2.4',
  organigrama: 'M9 3.5h6v4.5H9zM3 16h6v4.5H3zM15 16h6v4.5h-6zM12 8v4M6 16v-4h12v4',
  credencial: 'M3.5 5.5h17v13h-17zM8.7 11.6a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6zM5.8 15.8a3 3 0 0 1 5.8 0M14.5 10h3M14.5 13.8h3',
  horizonte: 'M2.5 18.5h19M6.2 18.5a5.8 5.8 0 0 1 11.6 0M12 5v3.4M4.4 9.4l2.2 2M19.6 9.4l-2.2 2',
  escalera: 'M3 20.5h4.5V16H12v-4.5h4.5V7H21M4 11l5-5M5.5 5.5H9.3v3.8',
  corazon: 'M12 20s-7.8-4.7-7.8-10.3A4.2 4.2 0 0 1 12 7.4a4.2 4.2 0 0 1 7.8 2.3C19.8 15.3 12 20 12 20z',
  diario: 'M4 5h13v13a2 2 0 0 0 2 2H6a2 2 0 0 1-2-2zM17 9h3.5v9a1.8 1.8 0 0 1-3.5 0M7 8.5h7M7 12h7M7 15.5h4',
  duo: 'M7 10.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM17 10.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM2 19.5a5 5 0 0 1 10 0a5 5 0 0 1 10 0',
  pieza: 'M9.5 5a2.2 2.2 0 1 1 4.4 0v1.5H18a1 1 0 0 1 1 1v4.1h-1.4a2.2 2.2 0 1 0 0 4.4H19V20a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7.5a1 1 0 0 1 1-1h3.5z',
  cuarto: 'M11 4.1A8.5 8.5 0 1 0 19.9 13H11zM14.5 3.2a8.5 8.5 0 0 1 6.3 6.3h-6.3z',
  bandera: 'M5 21V4M5 4.5h13l-3 4.2 3 4.3H5',
  // Los roles de la reunión: una brújula (dirige), un escudo (policía) y una taza (housekeeping). Quien toma nota lleva el lápiz.
  brujula: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM15.8 8.2l-2.3 5.3-5.3 2.3 2.3-5.3z',
  escudo: 'M12 3l7.5 2.7v5.5c0 4.5-3 7.8-7.5 9.8-4.5-2-7.5-5.3-7.5-9.8V5.7zM8.8 11.9l2.3 2.3 4.1-4.5',
  taza: 'M4 9.5h12V15a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM16 11h1.5a2.6 2.6 0 0 1 0 5.2H16M8 3.5v2.5M12 3.5v2.5',
  // Un despertador (a mis recordatorios) y la pregunta de la semana.
  despertador: 'M12 20.5a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM12 10v3.7l2.4 1.4M3.2 7.2 6.6 4M20.8 7.2 17.4 4',
  pregunta: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.4 9.6a2.6 2.6 0 1 1 3.8 2.3c-.8.4-1.2.9-1.2 1.8M12 16.8h.01',
  medalla: 'M12 14.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11zM8.5 13.3 7 21l5-2.6 5 2.6-1.5-7.7',
  equipo: 'M12 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6.5 19.5a5.5 5.5 0 0 1 11 0M5 11.5a2.2 2.2 0 1 0 0-4.4M19 11.5a2.2 2.2 0 1 1 0-4.4M1.8 17.5a4 4 0 0 1 3.4-3.4M22.2 17.5a4 4 0 0 0-3.4-3.4',
  diana: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM12 12h.01',
  video: 'M3 6.5h12v11H3zM15 10.5l6-3.5v10l-6-3.5',
  avanza: 'M5 6l6 6-6 6M12.5 6l6 6-6 6',
  siguiente: 'M5 5l10 7-10 7zM19 5v14',
  seguir: 'M7 4.5l12 7.5-12 7.5z',
  silencio: 'M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM16 9.5l5 5M21 9.5l-5 5',
  vinculo: 'M10 13.5a4 4 0 0 0 5.8.3l3-3a4 4 0 0 0-5.7-5.7l-1.3 1.3M14 10.5a4 4 0 0 0-5.8-.3l-3 3a4 4 0 0 0 5.7 5.7l1.3-1.3',
  up: 'M6 15l6-6 6 6',
  mano: 'M17.5 11.5V6.8a1.7 1.7 0 0 0-3.4 0M14.1 10.5V4.7a1.7 1.7 0 0 0-3.4 0v5.8M10.7 11V6.2a1.7 1.7 0 0 0-3.4 0v8.3M17.5 9.3a1.7 1.7 0 0 1 3.4 0v4.9a7 7 0 0 1-7 7h-1.4a7 7 0 0 1-5-2.1l-3.7-3.9a1.7 1.7 0 0 1 2.4-2.4l1.1 1',
};
// Con tamaño fijo no se achica nunca: en una fila flex, al lado de un texto largo con «…», el navegador le sacaba ancho
// y el ícono se veía más chico o desaparecía según el largo del nombre (el ícono del PDV en Producción, 20/11/2026).
export function Icon({ name, size }: { name: keyof typeof paths | string; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"
      width={size} height={size} aria-hidden="true" style={size ? { flexShrink: 0 } : undefined}>
      <path d={paths[name] ?? paths.note} />
    </svg>
  );
}

// ---------- Cargando: el logo de la empresa, animado (LogoCarga.tsx) ----------
export const CINTA = 'M595.71,272.9c-21.44-30.93-47.87-48.56-76.44-50.98-30.49-2.56-62.21,11.97-91.74,42.09-32.04,32.68-54.15,72.92-74.21,113.41-1.31,2.64-5.04,2.63-6.35,0-19.71-39.86-41.64-79.25-72.76-111.79-30.79-32.2-64.09-47.13-96.27-43.3-31.6,3.8-59.71,25.57-81.3,62.95-19.14,33.15-23.2,63.88-12.07,91.33,18.28,45.06,72.87,68.93,115.46,81.01,48.52,13.77,99.38,20.76,149.93,20.76,22.91,0,45.76-1.44,68.28-4.32,59.23-7.6,137.99-25.25,176.82-66.17,35.1-37,35.33-84.94.64-134.99ZM284.99,406.59c-27.92-3.87-56.29-9.12-82.88-18.35-33.03-11.47-51.1-23.78-55.26-37.61-3.33-11.08,1.9-25.73,15.54-43.55,8.97-11.71,17.27-17.96,24.67-18.59.44-.04.89-.05,1.35-.05,7.97,0,18.02,5.73,30.66,17.46,28.16,26.14,48.88,62.27,66.92,99.32.34.69-.24,1.49-1,1.39ZM553.14,350.63c-4.15,13.84-22.23,26.14-55.26,37.61-26.59,9.23-54.96,14.48-82.88,18.35-.76.11-1.34-.69-1-1.39,18.04-37.05,38.76-73.18,66.92-99.32,12.64-11.73,22.7-17.46,30.66-17.46.46,0,.91.02,1.35.05,7.4.63,15.7,6.89,24.67,18.59,13.64,17.82,18.87,32.47,15.54,43.55Z';
// Es la carga por defecto de todo el Hub (Rodrigo 18/12/2026: «en todas las cargas que ese ícono sea el por defecto»):
// `pantalla` al abrir, el normal en el lugar de una lista o un panel, `chico` en un renglón (con su texto al lado) e `icono`
// solo el logo, en línea, donde antes giraba una ruedita (subiendo un archivo, mandando un GIF). Nada de «Cargando…» suelto
// ni ruedas propias: test/cargando-regla.test.mjs falla si vuelve a aparecer uno.
export function Cargando({ texto = 'Cargando…', chico, pantalla, icono }: { texto?: string; chico?: boolean; pantalla?: boolean; icono?: boolean }) {
  if (icono) return <span className="formas-loader icono" role="status" aria-label={texto}><LogoCarga solo /></span>;
  return (
    <div className={`formas-loader${chico ? ' chico' : ''}${pantalla ? ' pantalla' : ''}`} role="status" aria-live="polite">
      <LogoCarga solo={!pantalla} />
      {texto && <span className="t">{texto}</span>}
    </div>
  );
}

// Solo para mirar: rol «Solo mira» o un superadmin usando «Ver como» (el servidor rechaza cualquier cambio en los dos
// casos). La pantalla esconde lo que no se puede hacer en vez de dejarlo tocar y contestar con un error.
export const soloMira = (meta: Pick<Meta, 'me' | 'real_user'>) => !!meta.real_user || meta.me.role === 'viewer';
// Quién ve «Borrar» y «Restaurar»: admin y manager siempre; el resto, en los negocios y pedidos que creó (la API decide
// si de verdad se puede, ver borrarPropios.ts).
export function puedeIntentarBorrar(me: { id: number; role: string }, type: ObjectType, record: { created_by?: number | null }) {
  if (['admin', 'manager'].includes(me.role)) return true;
  return me.role !== 'viewer' && (type === 'deal' || type === 'order') && record.created_by != null && record.created_by === me.id;
}


// Una carga que falló: el motivo y «Reintentar», en vez de quedar en blanco o con un texto suelto.
export function AvisoError({ mensaje, reintentar }: { mensaje: string; reintentar: () => void }) {
  return <div className="aviso bad fallo-carga" role="alert">
    <span>{mensaje}</span><button type="button" className="btn sm" onClick={reintentar}>Reintentar</button>
  </div>;
}

export const ACTIVITY_LABEL: Record<Activity['type'], string> = {
  note: 'Nota', email: 'Email', call: 'Llamada', meeting: 'Reunión', task: 'Tarea', whatsapp: 'WhatsApp',
};

// Chips de las etiquetas de un registro, con su color.
export function TagChips({ meta, ids, small }: { meta: Meta; ids?: number[]; small?: boolean }) {
  const tags = (ids ?? []).map((id) => meta.tags?.find((t) => t.id === id)).filter(Boolean) as Tag[];
  if (!tags.length) return null;
  return (
    <span className={`tag-chips${small ? ' small' : ''}`}>
      {tags.map((t) => <span key={t.id} className="tag-chip" style={{ '--tag': t.color } as CSSProperties} title={t.description || t.name}>{t.name}</span>)}
    </span>
  );
}

// Unidades de negocio: el negocio, por el equipo de su pipeline; el pedido, por la unidad de ClickUp; la empresa, la que se
// le carga a mano, si no la de sus compras en Finnegans y si no la del equipo del propietario; el contacto, la de su empresa
// (la calcula el servidor: CrmRecord.unidad); las tareas, por el equipo de su propietario. Cada una con su ícono y su color
// (filtro rápido, columna y etiquetas). La misma cuenta que unidadEmpresaSql de src/worker/records.ts.
export const UNIDADES = [
  // El color de cada una está en styles.css (.unidad.u-shop, .u-corporate, .u-noestres), con su versión oscura y de alto contraste.
  { key: 'shop', label: 'Formas Shop', team: 57132078, icon: 'bag' },
  { key: 'corporate', label: 'Corporate', team: 58079782, icon: 'briefcase' },
  { key: 'noestres', label: 'NoEstres', team: 57393663, icon: 'smile' },
] as const;
export type UnidadKey = (typeof UNIDADES)[number]['key'];
const PEDIDO_UNIDAD: Record<string, UnidadKey> = { 'FORMAS SHOP': 'shop', CORPORATE: 'corporate', 'NO ESTRÉS': 'noestres', 'NO ESTRES': 'noestres', NOESTRES: 'noestres' };
// La unidad escrita como viene de ClickUp o Finnegans («FORMAS SHOP», «CORPORATE», «NO ESTRÉS»): su clave.
export const unidadDeTexto = (s: unknown): UnidadKey | undefined => PEDIDO_UNIDAD[String(s ?? '').trim().toUpperCase()];
export const unidadDeEquipo = (team: number | null | undefined) => UNIDADES.find((u) => u.team === Number(team))?.key;
export function teamsOf(u: User | undefined): number[] {
  if (!u) return [];
  let extra: number[] = [];
  try { extra = JSON.parse(u.extra_teams ?? '[]').map(Number); } catch { /* sin equipos extra */ }
  return [u.team_id, ...extra].filter((t): t is number => t != null);
}
const FINNEGANS_UNIDAD: Record<string, UnidadKey> = { 'formas shop': 'shop', corporate: 'corporate', noestres: 'noestres' };
// La unidad que sale del propietario es una sola: la de su equipo principal, aunque esté en varios (15/12/2026).
const delPropietario = (meta: Meta, owner: unknown): UnidadKey[] => {
  const u = owner == null || owner === '' ? undefined : meta.users.find((x) => x.id === Number(owner));
  const k = unidadDeEquipo(u?.team_id);
  return k ? [k] : [];
};
export type UnidadOrigen = 'manual' | 'compras' | 'propietario';
export interface UnidadCalculada { keys: UnidadKey[]; origen: UnidadOrigen | null; empresa?: boolean }
export function unidadDeEmpresa(meta: Meta, props: Record<string, any>): UnidadCalculada {
  const manual = String(props.unidades_de_negocio ?? '');
  if (manual.trim()) return { keys: manual.split(';').map((k) => k.trim()).filter((k): k is UnidadKey => UNIDADES.some((u) => u.key === k)), origen: 'manual' };
  const finn = FINNEGANS_UNIDAD[String(props.unidad_finnegans ?? '').trim().toLowerCase()];
  if (finn) return { keys: [finn], origen: 'compras' };
  if (props.owner_id == null || props.owner_id === '') return { keys: [], origen: null };
  return { keys: delPropietario(meta, props.owner_id), origen: 'propietario' };
}
// De dónde sale, para el globito de la columna.
export function origenUnidad(u: UnidadCalculada) {
  const de = u.origen === 'manual' ? 'cargada a mano' : u.origen === 'compras' ? 'según sus compras en Finnegans' : u.origen === 'propietario' ? 'según el equipo del propietario' : '';
  if (u.empresa) return de ? `De su empresa (${de})` : 'De su empresa';
  return de ? `Unidad ${de}` : '';
}
export function unidadesDe(meta: Meta, type: ObjectType | 'task', props: Record<string, any>): UnidadKey[] {
  if (type === 'deal') { const k = unidadDeEquipo(meta.pipelines.find((p) => p.id === props.pipeline)?.team_id); return k ? [k] : []; }
  if (type === 'order') { const k = PEDIDO_UNIDAD[String(props.unidad_de_negocio ?? '').toUpperCase()]; return k ? [k] : []; }
  if (type === 'company') return unidadDeEmpresa(meta, props).keys;
  return delPropietario(meta, props.owner_id);
}

// Los datos principales de cada ficha (los elige un administrador; si no, estos). Los usan la ficha de escritorio y la
// versión celular.
export const KEY_PROPS: Record<ObjectType, string[]> = {
  contact: ['email', 'phone', 'mobilephone', 'jobtitle', 'owner_id', 'propietarios_anteriores', 'lifecyclestage', 'hs_lead_status', 'origen_del_contacto', 'tipo_de_origen'],
  company: ['domain', 'phone', 'owner_id', 'propietarios_anteriores', 'industry', 'city', 'lifecyclestage', 'tipo_de_empresa_cotizacion', 'objetivo_economico_anual', 'cuit'],
  deal: ['amount', 'closedate', 'pipeline', 'dealstage', 'owner_id', 'producto', 'cantidad', 'tipo_de_producto', 'origen_del_negocio', 'hs_next_step'],
  order: ['pdv_finnegans', 'hs_pipeline_stage', 'hs_total_price', 'owner_id', 'hs_billing_address_email', 'hs_billing_address_phone'],
};

// «Acerca de» de cada objeto: lo elegido en «Elegir datos» o, si nadie eligió, lo de siempre.
export function keyPropsFor(meta: Meta, type: ObjectType) {
  const chosen = meta.key_props?.[type];
  return chosen?.length ? chosen : KEY_PROPS[type];
}
