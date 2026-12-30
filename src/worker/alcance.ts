import type { Ctx, Profile, User } from './env';
import { PROFILES } from './env';
import { HttpError } from './env';
import type { RecordRow } from './records';
import { Meta } from './meta';
import { assertDealVisible, canSee } from './pipelines';
import { UNIDADES } from './records';
import { esProveedorSql } from './relacion';
import { EMPRESA } from '../empresa';

// Perfil Ventas (perfil «comercial» que no es administrador). Pedido de Rodrigo del 12/11/2026: qué ve una vendedora.
//
// Registros (contactos, empresas, negocios y pedidos):
//   - lo suyo (propietario ella),
//   - lo que no tiene propietario (para poder tomarlo: leads de Darwin, LinkedIn, formularios),
//   - lo asociado a lo suyo: la empresa y los contactos de sus negocios, contactos y empresas; los pedidos de sus negocios.
//   Un negocio de otra vendedora no se ve nunca por estar asociado a algo suyo (por ejemplo, a una empresa de ella).
//   «Lo suyo» se puede ampliar en Configuración → Usuarios → Qué ve (su equipo, todo o personas elegidas; ver `vistos`):
//   lo de esas personas lo ve como lo suyo, pero no lo edita.
//   Encima de esto siguen los pipelines por equipo (pipelines.ts).
// Pantallas: no ve Producción (ni quién tiene el pedido en producción), la bandeja de Entregas ni el ranking del equipo en
// Inicio. Sí ve el saldo y la deuda del cliente (Finnegans) y los remitos de sus pedidos, para verlos y descargarlos.
// No exporta ni importa listas.
// Tareas, actividad y conversaciones: las suyas y las de los registros que ve.
//
// Todo se controla acá, en el servidor (pantalla, API, Claude por MCP y la API compatible con HubSpot).
//
// Perfil Producción (pedido de Rodrigo del 13/11/2026): trabaja con los pedidos, no con la parte comercial.
//   - Pedidos: todos.
//   - Negocios: ninguno.
//   - Contactos y empresas: no tiene sus listas; abre solo los que necesita para trabajar: los proveedores e impresores
//     (tipo de relación «proveedor») y los que están en algún pedido (el cliente y sus contactos).
//   - Tareas, actividad y conversaciones: las suyas y las de lo que ve.
//   - Producción, Entregas y Cronograma, como siempre.
// Logística (pedido de Rodrigo del 16/11/2026), lo mismo que Producción: Producción, Pedidos, Entregas, Recorridos y
// Cronograma, sin la parte comercial. Cada uno sigue editando lo suyo (Producción, la pantalla de Producción; Logística,
// los remitos y las entregas; los dos, el cronograma y los recorridos).

// Varios perfiles (pedido de Rodrigo del 20/11/2026: «poder incluso tener más de un perfil, por ejemplo Carmen tendría back
// office y ventas»). `perfiles` es la lista (JSON), el primero el principal (con el que arranca la pantalla). `profile` queda
// por compatibilidad (y por su CHECK de la base, que no conoce Back office): el principal, con Back office como Comercial, que
// es su mismo lado. Sin `perfiles`, el de `profile`. Admin va solo. Los perfiles son de dos lados:
//   - comercial: Comercial (Ventas) y Back office (la que atiende a otras vendedoras, ver `esBackoffice`);
//   - operaciones: Producción y Logística.
// Quien tiene perfiles de los dos lados ve la suma (lo comercial suyo y lo de operaciones) y tiene las pantallas de los dos.
// Por eso las reglas que cierran pantallas (esVentas, esOperaciones, esProduccion, esLogistica) son para quien tiene un solo
// lado; lo que depende de los registros de cada uno usa ladoComercial y ladoOperaciones.
export function perfilesDe(u: Pick<User, 'profile' | 'perfiles'>): Profile[] {
  let lista: unknown[] = [];
  try { const a = JSON.parse(u.perfiles || '[]'); if (Array.isArray(a)) lista = a; } catch { /* sin lista: el de profile */ }
  const ok = [...new Set(lista.filter((p): p is Profile => (PROFILES as readonly unknown[]).includes(p)))];
  if (u.profile !== 'admin' && ok.includes('marketing')) return ['marketing'];   // Marketing va solo, como Admin
  if (u.profile !== 'admin' && ok.includes('deposito')) return ['deposito'];     // Depósito también (deposito.ts)
  return u.profile === 'admin' || !ok.length ? [u.profile] : ok;
}
// El valor de la columna `profile` para una lista de perfiles (su CHECK solo conoce admin, comercial, produccion y logistica):
// Back office, Marketing y Depósito se guardan como comercial (la lista `perfiles` es la que vale).
export const profileDeLista = (ps: readonly string[]) => (['backoffice', 'marketing', 'deposito'].includes(ps[0]) ? 'comercial' : ps[0]) as Profile;
export const tienePerfil = (u: Pick<User, 'profile' | 'perfiles'>, p: Profile) => perfilesDe(u).includes(p);
// Lo mismo en SQL, para buscar a quienes tienen un perfil (principal o extra) en `users` (con alias `al`, o sin alias).
export const conPerfilSql = (p: Profile, al = '') => {
  if (!(PROFILES as readonly string[]).includes(p)) throw new HttpError(500, 'Perfil inválido.');
  const c = al ? `${al}.` : '';
  return `(CASE WHEN json_valid(${c}perfiles) AND json_array_length(${c}perfiles) > 0 AND ${c}profile != 'admin'
    THEN EXISTS (SELECT 1 FROM json_each(${c}perfiles) WHERE value = '${p}') ELSE ${c}profile = '${p}' END)`;
};
const COMERCIALES: readonly Profile[] = ['comercial', 'backoffice'];
const OPERACIONES: readonly Profile[] = ['produccion', 'logistica'];
export const ladoComercial = (u: User) => u.role !== 'admin' && perfilesDe(u).some((p) => COMERCIALES.includes(p));
export const ladoOperaciones = (u: User) => u.role !== 'admin' && perfilesDe(u).some((p) => OPERACIONES.includes(p));
// Solo del lado comercial: las reglas del perfil Ventas (sin Producción ni Entregas, no exporta, Inicio con lo suyo…).
export const esVentas = (u: User) => ladoComercial(u) && !ladoOperaciones(u);
export const esProduccion = (u: User) => !ladoComercial(u) && u.role !== 'admin' && tienePerfil(u, 'produccion');
export const esLogistica = (u: User) => !ladoComercial(u) && u.role !== 'admin' && tienePerfil(u, 'logistica');
// Solo Logística (pedido de Rodrigo del 10/12/2026: «no necesitan ver pedidos si ya ven producción»): sin la pantalla Pedidos
// (la lista, sus vistas, exportar, importar, seleccionar y editar en lote), ni por la API ni por Claude. Los pedidos los sigue
// usando desde Producción, Cronograma, Entregas y Recorridos: la ficha y la vista previa de cada uno, y buscar uno puntual
// (el buscador de arriba, el de Entregas, el PDV de un encargo, la app) con pocos resultados. Con Producción además, la tiene.
export const soloLogistica = (u: User) => esLogistica(u) && !tienePerfil(u, 'produccion');
export const BUSCAR_PEDIDOS_MAX = 10;
export function assertBuscarPedidos(u: User, p: { q?: string; filters?: unknown[]; groups?: unknown[]; limit?: number | string; offset?: number | string; associatedWith?: number }) {
  if (!soloLogistica(u)) return;
  const conFiltros = (p.filters?.length ?? 0) > 0 || (p.groups?.length ?? 0) > 0;
  if (p.associatedWith != null && !conFiltros) return;   // los pedidos de una empresa o negocio (su ficha los muestra igual)
  const lim = p.limit == null || p.limit === '' ? NaN : Number(p.limit);
  if (conFiltros || !(lim <= BUSCAR_PEDIDOS_MAX) || Number(p.offset || 0) > 0) {
    throw new HttpError(403, `La lista de pedidos no está en el perfil Logística: buscá un pedido por número o nombre (hasta ${BUSCAR_PEDIDOS_MAX} resultados) o abrilo desde Producción, Cronograma o Entregas.`);
  }
}
// Producción y Logística (sin perfil comercial): ven los pedidos y no la parte comercial.
export const esOperaciones = (u: User) => ladoOperaciones(u) && !ladoComercial(u);
// Back office (pedido de Rodrigo del 20/11/2026: «Carmen es el back office de Mili y Sonia: que pueda ver y editar lo suyo, lo
// de Mili y lo de Sonia, asignarles ventas y pedir en nombre de ellas»). Las personas que atiende son las de «Qué ve» →
// «Lo de estas personas» (`ve_usuarios`): con este perfil, lo de ellas lo ve, lo edita, se lo asigna y lo carga a su nombre
// como si fuera suyo (`propios`). Sin el perfil, esas personas son solo para ver.
// Chat interno de los pedidos (pedido de Producción, Rodrigo 10/12/2026; conversacion.ts): lo ven y escriben Producción,
// Logística y los administradores. Back office y Comercial no (decidido por Rodrigo el 10/12/2026), salvo que además tengan
// Producción o Logística (perfiles mixtos: cuenta el de operaciones).
// Depósito también (Rodrigo 15/12/2026: «que tengan acceso al chat INTERNO únicamente para hablar con Producción y Logística»):
// desde su pantalla, solo el chat interno de los pedidos que pasan por la mesa (deposito.ts), nunca la conversación de todos.
export const equipoInterno = (u: Pick<User, 'profile' | 'perfiles' | 'role'>) => u.role === 'admin' || tienePerfil(u, 'produccion') || tienePerfil(u, 'logistica') || tienePerfil(u, 'deposito');
// Lo mismo en SQL sobre `users` (con alias), para filtrar menciones y avisos.
export const equipoInternoSql = (al = '') => `(${al ? `${al}.` : ''}role = 'admin' OR ${conPerfilSql('produccion', al)} OR ${conPerfilSql('logistica', al)} OR ${conPerfilSql('deposito', al)})`;
export const esBackoffice = (u: User) => u.role !== 'admin' && tienePerfil(u, 'backoffice');
// Marketing (pedido de Rodrigo del 01/12/2026, «armemos un perfil para marketing y dáselo a Eros»). Trabaja con la base
// comercial para campañas, no con los pedidos ni con operaciones. Va solo (como Admin: elegirlo saca los demás perfiles).
//   - Contactos, empresas y negocios (de todos los pipelines): todos. Crea leads y se los asigna a cualquier comercial (Rodrigo,
//     23/12/2026: «es el gerente de marketing, así que creación de leads y demás debería poder manejar sin problema»); edita y
//     asigna los suyos y los sin propietario, no los de una vendedora (los ve, como «Solo para ver»). Sin elegir, queda suyo.
//   - Importa contactos y empresas; no exporta.
//   - Pedidos: ninguno (ni en la ficha de la empresa).
//   - Documentos, toda la biblioteca y los enlaces; Analíticas → Consultas por WhatsApp (todas); Notas de productos, mirar.
//   - Sin Producción, Cronograma, Recorridos, Entregas ni Configuración.
//   - Tareas, actividad y conversaciones: las suyas y las de lo que ve.
export const esMarketing = (u: User) => u.role !== 'admin' && tienePerfil(u, 'marketing');
// Depósito (pedido de Rodrigo del 15/12/2026): la mesa de producción y depósito (remanejo, picking, control de calidad, carga y
// descarga). Ve solo «Hoy en el depósito» (deposito.ts): lo que sale y entra, sin plata, vendedoras ni la parte comercial. Va
// solo. La API le abre solo sus rutas (DEPOSITO_PUEDE en api.ts) y el conector, solo sus herramientas (mcp.ts).
export const esDeposito = (u: Pick<User, 'profile' | 'perfiles' | 'role'>) => u.role !== 'admin' && tienePerfil(u, 'deposito');
export const nombrePerfil = (u: User) => (esDeposito(u) ? 'Depósito' : esMarketing(u) ? 'Marketing' : esLogistica(u) ? 'Logística' : esProduccion(u) ? 'Producción' : 'Ventas');
// Perfiles que no ven todo el CRM (cada uno con su regla, abajo).
export const restringido = (u: User) => ladoComercial(u) || ladoOperaciones(u) || esMarketing(u) || esDeposito(u);

// Gerencia (pedido de Rodrigo del 18/11/2026: «Wanda es la gerenta, debería poder ver y editar todo lo que corresponde a
// Corporate»). Una vendedora con `gerencia_team` (Configuración → Usuarios → Gerencia de) ve y edita como si fuera suyo lo de
// ese equipo: los registros cuyo propietario es del equipo (equipo principal o extra), los negocios de los pipelines del
// equipo y los pedidos de su unidad de negocio; y puede asignárselos a cualquiera del equipo. Lo demás, como Ventas.
export const gerenciaDe = (u: User) => (ladoComercial(u) && u.gerencia_team ? Number(u.gerencia_team) : null);

// Qué ve (pedido de Rodrigo del 20/11/2026: «que se pueda elegir qué ve cada usuario: solo lo suyo, lo de todos o elegir de
// qué usuarios; Carmen debería poder ver lo suyo, lo de Mili y lo de Sonia»). Como las reglas para compartir de Salesforce
// (lo de tal persona lo ve también tal otra: solo suman, nunca restan), por usuario. En Configuración → Usuarios → Qué ve:
//   - `ve`: 'suyo' (lo de siempre) o 'todos';
//   - `ve_usuarios`: además, lo de estas personas (por usuario). Con el perfil Back office, además de verlo lo edita, se lo
//     asigna y lo carga a su nombre (`propios`); sin él, es solo para ver (la ficha dice «Solo para ver»).
// Ver lo de otra persona es ver sus registros y lo asociado a ellos, sus negocios incluidos, y sus tareas, como si fuera
// suyo. Encima siguen valiendo los pipelines que ve: un negocio de un pipeline que no ve no aparece.
export type Ve = 'suyo' | 'todos';
export const VE: readonly Ve[] = ['suyo', 'todos'];
export const veModo = (u: User): Ve => (u.ve === 'todos' ? 'todos' : 'suyo');
// Vendedora que ve todo (para ver es como un administrador; para editar, lo suyo).
export const veTodo = (u: User) => ladoComercial(u) && veModo(u) === 'todos';
export function veUsuarios(u: User): number[] {
  try {
    const a = JSON.parse(u.ve_usuarios || '[]');
    return Array.isArray(a) ? [...new Set(a.map(Number).filter((n) => Number.isInteger(n) && n !== Number(u.id)))] : [];
  } catch { return []; }
}
// Las personas que atiende como back office (las de «Qué ve», si tiene el perfil).
export const atiende = (u: User) => (esBackoffice(u) ? veUsuarios(u) : []);
const enteros = (ns: number[]) => {
  if (ns.some((n) => !Number.isInteger(n))) throw new HttpError(500, 'Usuario inválido.');
  return ns.join(', ');
};
// El usuario `al` es de ese equipo (principal o extra).
const delEquipo = (al: string, t: number) => `(${al}.team_id = ${enteros([t])}
    OR EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(${al}.extra_teams) THEN ${al}.extra_teams ELSE '[]' END) WHERE value = ${enteros([t])}))`;
// Los ids de usuario que «son suyos» para editar y asignar: ella, las personas que atiende como back office y, si es gerenta,
// las del equipo (subconsulta SQL).
function propios(user: User) {
  const ids = enteros([Number(user.id), ...atiende(user)]), t = gerenciaDe(user);
  return t == null ? `(${ids})` : `(SELECT gu.id FROM users gu WHERE gu.id IN (${ids}) OR ${delEquipo('gu', t)})`;
}
export const propiosSql = propios;
// Los ids de usuario cuyo trabajo ve (no vale para «todos», que no filtra): los suyos para editar y las personas elegidas.
function vistos(user: User) {
  const ids = enteros([Number(user.id), ...veUsuarios(user)]), t = gerenciaDe(user);
  return t == null ? `(${ids})` : `(SELECT gv.id FROM users gv WHERE gv.id IN (${ids}) OR ${delEquipo('gv', t)})`;
}
// ¿Ve algo más que lo suyo? (para no sumar condiciones de más en las consultas).
const veDeOtros = (u: User) => ladoComercial(u) && (veModo(u) === 'todos' || veUsuarios(u).length > 0 || gerenciaDe(u) != null);
async function idsDe(db: D1Database, user: User, sub: string) {
  if (!sub.startsWith('(SELECT')) return new Set(sub.slice(1, -1).split(', ').map(Number));
  const { results } = await db.prepare(`SELECT id FROM users WHERE id IN ${sub}`).all<{ id: number }>();
  return new Set([Number(user.id), ...results.map((r) => r.id)]);
}
// Los ids de los usuarios cuyo trabajo ve, para las cuentas que se hacen fuera de SQL; null: todo (no es Ventas o ve todo).
export async function duenosVistos(db: D1Database, user: User): Promise<Set<number> | null> {
  if (!ladoComercial(user) || veTodo(user)) return null;
  return idsDe(db, user, vistos(user));
}
// Los que puede editar y asignar como suyos (ella, a quienes atiende y su equipo si es gerenta); null: no es del lado comercial.
export async function duenosPropios(db: D1Database, user: User): Promise<Set<number> | null> {
  if (!ladoComercial(user)) return null;
  return idsDe(db, user, propios(user));
}
// Lo de la unidad que no depende del propietario: negocios de los pipelines del equipo y pedidos de la unidad.
function deLaUnidad(al: string, user: User) {
  const t = gerenciaDe(user);
  if (t == null) return '0';
  const ped = (Object.values(UNIDADES).find((u) => u.team === t)?.pedido ?? []).map((v) => `'${v.replace(/'/g, "''")}'`).join(', ');
  return `((${al}.object_type = 'deal' AND ${al}.pipeline_id IN (SELECT id FROM pipelines WHERE team_id = ${t}))${ped
    ? ` OR (${al}.object_type = 'order' AND UPPER(COALESCE(json_extract(${al}.props, '$.unidad_de_negocio'), '')) IN (${ped}))` : ''})`;
}
// ¿Lo puede editar como suyo? (propietario ella o de su equipo, o de la unidad que gerencia). Sin propietario, también.
export async function esSuyo(db: D1Database, user: User, row: { id?: number; owner_id: number | null }) {
  if (row.owner_id == null || Number(row.owner_id) === user.id || atiende(user).includes(Number(row.owner_id))) return true;
  if (gerenciaDe(user) == null) return false;
  if (await esDeSuEquipo(db, user, row.owner_id)) return true;
  return row.id != null && !!(await db.prepare(`SELECT 1 FROM records r WHERE r.id = ? AND ${deLaUnidad('r', user)}`).bind(row.id).first());
}
// Condición SQL igual a esSuyo, para listas largas (el historial de facturas de la bandeja Facturación): sin propietario, suyo,
// de quienes atiende, de su equipo o, si es gerencia, de su unidad.
export function suyoSql(al: string, user: User) {
  return `(${al}.owner_id IS NULL OR ${al}.owner_id IN ${propios(user)} OR ${deLaUnidad(al, user)})`;
}
// ¿Ese usuario es ella o de su equipo? (para asignar propietario).
export async function esDeSuEquipo(db: D1Database, user: User, ownerId: unknown) {
  if (ownerId == null || ownerId === '' || Number(ownerId) === user.id || atiende(user).includes(Number(ownerId))) return true;
  if (gerenciaDe(user) == null) return false;
  return !!(await db.prepare(`SELECT 1 WHERE ? IN ${propios(user)}`).bind(Number(ownerId)).first());
}

// Condición SQL «el registro `al` lo ve la vendedora». El id va escrito en la consulta (es un entero de la base, no un
// dato del pedido): así sirve igual en consultas con ? que con ?1, ?2… La subconsulta no depende de la fila: SQLite la
// arma una sola vez (sus registros y lo asociado a ellos), que es poco aunque la lista sea de miles.
export function visibleSql(al: string, user: User): string {
  // Marketing: contactos, empresas y negocios, todos; pedidos, ninguno.
  if (esMarketing(user)) return `(${al}.object_type IN ('contact', 'company', 'deal'))`;
  // Depósito: solo pedidos (y de ellos, solo el chat interno, desde «Hoy en el depósito»; deposito.ts).
  if (esDeposito(user)) return `(${al}.object_type = 'order')`;
  // Producción y Logística: los pedidos; de contactos y empresas, los proveedores y los que están en algún pedido (por el
  // índice de asociaciones de cada registro: es una búsqueda corta por fila).
  const ops = ladoOperaciones(user) ? `(${al}.object_type = 'order' OR (${al}.object_type IN ('company', 'contact') AND (${esProveedorSql(al)}
      OR EXISTS (SELECT 1 FROM associations pa WHERE pa.to_id = ${al}.id AND pa.from_type = 'order'))))` : null;
  if (!ladoComercial(user)) return ops ?? '1';
  if (veTodo(user)) return '1';
  // Con perfiles de los dos lados, la suma: lo de operaciones o lo comercial suyo.
  if (ops) return `(${ops} OR ${visibleSql(al, { ...user, profile: 'comercial', perfiles: JSON.stringify(perfilesDe(user).filter((p) => COMERCIALES.includes(p))) })})`;
  // Lo suyo, lo de su equipo si es gerenta y lo de quienes eligió ver (Qué ve).
  const mios = vistos(user);
  const unidad = gerenciaDe(user) == null ? '' : ` OR ${deLaUnidad(al, user)} OR ${al}.id IN (SELECT ua.to_id FROM associations ua
    WHERE ua.to_type != 'deal' AND (ua.to_type != 'order' OR ua.from_type = 'deal') AND ua.from_id IN (SELECT uo.id FROM records uo WHERE ${deLaUnidad('uo', user)}))`;
  return `(${al}.owner_id IN ${mios} OR ${al}.owner_id IS NULL${unidad} OR ${al}.id IN (SELECT va.to_id FROM associations va
    WHERE va.to_type != 'deal' AND (va.to_type != 'order' OR va.from_type = 'deal')
      AND va.from_id IN (SELECT vo.id FROM records vo WHERE vo.object_type IN ('contact', 'company', 'deal', 'order') AND vo.owner_id IN ${mios})))`;
}

// ---------- De quién es cada empresa (30/12/2026, docs/PERFILES.md «De quién es cada empresa») ----------
//
// Todos los usuarios de Formas ven en Empresas el listado completo y quién tiene asignada cada una. Las que no son de su
// perfil van en resumen (EMPRESA_RESUMEN): ni montos, ni teléfonos o mails, ni actividad. `visibleSql` no cambia: la ficha,
// los reportes, exportar y todo lo demás siguen con la regla de siempre.
//
// Quedan afuera los invitados de otro dominio, el Hub de Soutex y Depósito (no tiene Empresas). Administradores, Marketing y
// quien ve «Lo de todos» ya las ven enteras.
export { EMPRESA_RESUMEN } from '../empresaResumen';
const deLaCasa = (u: Pick<User, 'email'>) => /\.invalid$/i.test(u.email.trim()) || EMPRESA.dominiosInternos.includes(u.email.trim().toLowerCase().split('@')[1] ?? '');
export const veListadoEmpresas = (u: User) => EMPRESA.clave === 'formas' && (ladoComercial(u) || ladoOperaciones(u)) && !veTodo(u) && deLaCasa(u);
// Las que en ese listado van enteras: lo de siempre (Producción y Logística, los proveedores e impresores).
export const empresaEnteraSql = (al: string, user: User) => (esOperaciones(user) ? esProveedorSql(al) : visibleSql(al, user));

// El historial de una empresa (actividad, cambios, conversación e «Información») lo ve entero la comercial que la tiene
// asignada. Si la empresa es de otra y la ve porque tiene ahí un negocio o un contacto suyo, sigue viendo la ficha y lo que
// hizo ella. Sin asignar, la ven entera todas (para tomarla). No cambia para gerencia, Back office ni quien ve lo de esa
// persona («Qué ve»).
const historialPorDuenia = (u: User) => EMPRESA.clave === 'formas' && esVentas(u) && !esBackoffice(u) && gerenciaDe(u) == null && !veTodo(u);
export const sinHistorial = (user: User, row: Pick<RecordRow, 'object_type' | 'owner_id'>) => row.object_type === 'company' && row.owner_id != null
  && historialPorDuenia(user) && Number(row.owner_id) !== Number(user.id) && !veUsuarios(user).includes(Number(row.owner_id));
export async function assertHistorial(db: D1Database, user: User, row: Pick<RecordRow, 'object_type' | 'owner_id'>) {
  if (!sinHistorial(user, row)) return;
  throw new HttpError(403, `El historial de esta empresa lo ve quien la tiene asignada${await duenio(db, row.owner_id).then((n) => (n ? `: ${n}` : ''))}.`, { sin_historial: true });
}
// «El registro `al` lo ve y su historial también» (avisos, conversaciones y actividades).
export const conHistorialSql = (al: string, user: User) => (historialPorDuenia(user)
  ? `(${visibleSql(al, user)} AND NOT (${al}.object_type = 'company' AND ${al}.owner_id IS NOT NULL AND ${al}.owner_id NOT IN ${vistos(user)}))` : visibleSql(al, user));
// De la actividad de una empresa sin historial, lo que es suyo: lo que hizo o tiene asignado, y lo de sus propios registros.
export const actividadPropiaSql = (al: string, user: User) => `(${al}.owner_id IN ${vistos(user)} OR ${al}.created_by IN ${vistos(user)}
    OR EXISTS (SELECT 1 FROM activity_links pl JOIN records pr ON pr.id = pl.record_id WHERE pl.activity_id = ${al}.id AND pr.owner_id IN ${vistos(user)}))`;

// Lo mismo para una actividad (nota, mail, tarea…) `al`: la ve si es suya (la tiene asignada o la cargó ella) o si está en
// algún registro que ve.
// Los mails, además, solo si son de alguien cuyo trabajo ve (`mailVisibleSql`).
export function actividadVisibleSql(al: string, user: User) {
  if (!restringido(user) || veTodo(user)) return '1';
  const id = Number(user.id);
  // Las tareas de las personas cuyo trabajo ve (Qué ve, o su equipo si es gerenta), aunque no estén en ningún registro.
  const deOtros = veDeOtros(user) ? ` OR ${al}.owner_id IN ${vistos(user)}` : '';
  return `((${al}.owner_id = ${id}${deOtros} OR ${al}.created_by = ${id} OR EXISTS (SELECT 1 FROM tarea_colaboradores vc WHERE vc.activity_id = ${al}.id AND vc.user_id = ${id})
    OR EXISTS (SELECT 1 FROM activity_links vl
    JOIN records vr ON vr.id = vl.record_id WHERE vl.activity_id = ${al}.id AND ${conHistorialSql('vr', user)})) AND ${mailVisibleSql(al, user)})`;
}

// Mails según permisos (pedido de Rodrigo del 09/12/2026: «si Martín le manda un mail a un cliente de Andrea, Andrea no
// debería poder ver en la actividad ese mail, a menos que Andrea tenga permisos para ver cosas de Martín»). Un mail (actividad
// `email`: los de la sincronización de Gmail, los importados de HubSpot y los cargados a mano) no se ve por estar en un
// registro que se ve: se ve si es de alguien cuyo trabajo ve quien mira, es decir, si
//   - es suyo: lo trajo su casilla (`owner_id`) o lo cargó ella (`created_by`);
//   - ella está en el mail: es quien lo manda, está en Para o en Copia, o el mismo mail llegó también a su casilla
//     (`meta.casillas`, gmail.ts), o
//   - es de una persona cuyo trabajo ve: «Qué ve» → personas elegidas, back office o gerencia del equipo (`vistos`).
// Administradores y quien tiene «Lo de todos», todos. Producción, Logística y Marketing, los suyos.
// Sin dueño (`owner_id` vacío, por ejemplo un mail viejo de HubSpot sin propietario): como antes, lo ve quien ve el registro.
// Va encima de la regla de siempre (el registro tiene que estar a la vista): acá solo se sacan mails, nunca se suman.
export function mailVisibleSql(al: string, user: User) {
  if (!restringido(user) || veTodo(user)) return '1';
  const quien = ladoComercial(user) ? vistos(user) : `(${enteros([Number(user.id)])})`;
  // Las direcciones del mail separadas por «;» (así las guardan Gmail y la importación de HubSpot; por las dudas, también «,»).
  const campo = (k: string) => `COALESCE(CASE WHEN json_valid(${al}.meta) THEN json_extract(${al}.meta, '$.${k}') END, '')`;
  const gente = `(';' || replace(replace(lower(${['from', 'to', 'cc', 'mailbox', 'casillas'].map(campo).join(" || ';' || ")}), ',', ';'), ' ', '') || ';')`;
  return `(${al}.type != 'email' OR ${al}.owner_id IS NULL OR ${al}.owner_id IN ${quien} OR ${al}.created_by IN ${quien}
    OR EXISTS (SELECT 1 FROM users mu WHERE mu.id IN ${quien} AND COALESCE(mu.email, '') != '' AND instr(${gente}, ';' || lower(mu.email) || ';') > 0))`;
}

async function duenio(db: D1Database, ownerId: number | null) {
  if (ownerId == null) return null;
  return (await db.prepare('SELECT name FROM users WHERE id = ?').bind(ownerId).first<{ name: string }>())?.name ?? null;
}

const NOMBRE: Record<string, string> = { contact: 'Este contacto', company: 'Esta empresa', deal: 'Este negocio', order: 'Este pedido' };

export async function puedeVer(db: D1Database, user: User, row: Pick<RecordRow, 'id' | 'object_type' | 'owner_id'>) {
  if (esMarketing(user)) return row.object_type !== 'order';
  if (ladoOperaciones(user) && row.object_type === 'order') return true;
  if (esOperaciones(user)) {
    if (row.object_type === 'deal') return false;
    return !!(await db.prepare(`SELECT 1 FROM records r WHERE r.id = ? AND ${visibleSql('r', user)}`).bind(row.id).first());
  }
  if (!ladoComercial(user) || veTodo(user) || row.owner_id == null || Number(row.owner_id) === user.id || veUsuarios(user).includes(Number(row.owner_id))) return true;
  if (row.object_type === 'deal' && !veDeOtros(user)) return false;
  return !!(await db.prepare(`SELECT 1 FROM records r WHERE r.id = ? AND ${visibleSql('r', user)}`).bind(row.id).first());
}

// El registro lo puede ver (y tocar) quien hace el pedido: pipelines por equipo y, en Ventas, lo suyo.
export async function assertVisible(db: D1Database, meta: Meta, user: User, row: RecordRow) {
  if (row.object_type === 'deal') await assertDealVisible(meta, user, row.pipeline_id);
  if (await puedeVer(db, user, row)) return;
  if (esMarketing(user)) throw new HttpError(403, 'Los pedidos no están en el perfil Marketing.', { ajeno: true });
  if (esOperaciones(user)) {
    throw new HttpError(403, row.object_type === 'deal' ? `Los negocios no están en el perfil ${nombrePerfil(user)}.`
      : `${NOMBRE[row.object_type] ?? 'Este registro'} no está en ningún pedido ni es un proveedor: no está en el perfil ${nombrePerfil(user)}.`, { ajeno: true });
  }
  const de = await duenio(db, row.owner_id);
  throw new HttpError(403, `${NOMBRE[row.object_type] ?? 'Este registro'} es de ${de ?? 'otra vendedora'}: lo ven ${de ? 'ella' : 'quien lo tiene'}, quienes tienen permiso para ver lo suyo y los administradores. Si lo necesitás, pedile a un administrador que te lo pase.`, { ajeno: true });
}

// De una lista de ids, los que la vendedora ve (para filtrar bandejas y listas armadas por otro lado).
export async function idsVisibles(db: D1Database, user: User, ids: number[]) {
  if (!restringido(user) || !ids.length) return new Set(ids);
  // CROSS JOIN: arranca por la lista. Con `r.id IN (…)`, SQLite elegía el índice por tipo y leía todas las fichas (guardia del 30/12/2026).
  const { results } = await db.prepare(`SELECT r.id FROM json_each(?) j CROSS JOIN records r ON r.id = j.value WHERE ${visibleSql('r', user)}`)
    .bind(JSON.stringify(ids)).all<{ id: number }>();
  return new Set(results.map((r) => r.id));
}

export async function assertActividadVisible(db: D1Database, user: User, activityId: number) {
  if (!restringido(user)) return;
  const ok = await db.prepare(`SELECT 1 FROM activities a WHERE a.id = ? AND ${actividadVisibleSql('a', user)}`).bind(activityId).first();
  if (!ok) throw new HttpError(403, esOperaciones(user) || esMarketing(user) ? `Esta actividad es de registros que no están en el perfil ${nombrePerfil(user)}.` : 'Esta actividad es de registros de otra vendedora.', { ajeno: true });
}

// A quién se le quiere poner el registro. `hubspot_owner_id` es el mismo campo con el nombre de HubSpot (records.ts,
// validateProps): los controles de propietario miran los dos.
export const propietariosPedidos = (props?: Record<string, unknown>) => [props?.owner_id, props?.hubspot_owner_id].filter((o) => o != null && o !== '');

// Marketing: a quién le puede asignar leads y tareas (23/12/2026): a sí mismo o a un comercial activo. No a quien solo mira, ni a
// Back office (atiende a otras, no recibe leads), ni al usuario del agente de facturación, que tiene perfil Comercial.
export async function marketingPuedeAsignar(db: D1Database, user: User, ownerId: unknown): Promise<User | null> {
  if (Number(ownerId) === Number(user.id)) return user;
  const u = await db.prepare('SELECT * FROM users WHERE id = ? AND active = 1 AND deleted_at IS NULL').bind(Number(ownerId) || 0).first<User>();
  return u && u.role !== 'viewer' && u.role !== 'admin' && !u.agente_facturacion && tienePerfil(u, 'comercial') ? u : null;
}
export const MARKETING_ASIGNA = 'En el perfil Marketing podés asignar a cualquier comercial activo, a vos o dejarlo sin propietario. Para asignárselo a otra persona, pedíselo a un administrador.';

// Marketing: ¿lo puede cambiar? Contactos, empresas y negocios suyos o sin propietario; pedidos, no. Como propietario pone a
// un comercial o a sí mismo (o lo deja sin); en un negocio, tiene que ser alguien que vea ese pipeline.
export async function marketingPuedeCambiar(db: D1Database, user: User, rec: { object_type?: string; name: string; owner_id: number | null; pipeline_id?: string | null }, props?: Record<string, unknown>) {
  if (!esMarketing(user)) return;
  if (rec.object_type === 'order') throw new HttpError(403, 'Los pedidos no están en el perfil Marketing.');
  if (rec.owner_id != null && Number(rec.owner_id) !== user.id) {
    const de = (await duenio(db, rec.owner_id)) ?? 'otra persona';
    throw new HttpError(403, `«${rec.name}» es de ${de}: lo puede cambiar ella o un administrador.`);
  }
  // El N° de PDV ata el negocio con su pedido (vinculos.ts), y los pedidos no son de este perfil.
  if (rec.object_type === 'deal' && props?.pdv_finnegans != null && props.pdv_finnegans !== '') throw new HttpError(403, 'El N° de PDV ata el negocio con un pedido: los pedidos no están en el perfil Marketing.');
  for (const owner of propietariosPedidos(props)) {
    if (Number(owner) === Number(user.id)) continue;
    const para = await marketingPuedeAsignar(db, user, owner);
    if (!para) throw new HttpError(403, MARKETING_ASIGNA);
    if (rec.object_type !== 'deal') continue;
    // Si no ve el pipeline, el negocio le quedaría a su nombre y sin poder abrirlo.
    const ref = String(props?.pipeline ?? rec.pipeline_id ?? 'default');
    const p = (await new Meta(db).pipelines()).find((x) => x.id === ref || x.label.toLowerCase() === ref.toLowerCase());
    if (p && !canSee(para, p)) throw new HttpError(400, `${para.name} no ve el pipeline «${p.label}»: elegí uno de los suyos para asignarle el negocio.`);
  }
}

// Pantallas y funciones que Ventas no tiene.
export function sinVentas(ctx: Ctx, que: string) {
  if (esVentas(ctx.user)) throw new HttpError(403, `${que} no está en el perfil Ventas.`);
}
