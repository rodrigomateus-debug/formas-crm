import { BENEFICIO, esBeneficio } from '../beneficiosRegla';
import { ChipBeneficio } from '../components';
import { Beta } from '../beta';
import { MarcasPendientes } from './Marcas';
import { tieneSeccion } from '../../../src/empresa';
import { memo, useCallback, useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  http, qs, useMeta, esVentas, esMarketing, esOperaciones, ladoComercial, useToast, useAsync, useDebounced, typeFromPath, OBJECTS, propsOf, propOf, formatValue, fmtMoneyExact, fmtDate, fmtHaceDias, fmtFechaCorta, diasDesde, FECHAS_HACE_DIAS, recordUrl, Icon, Cargando, defaultPipeline, TagChips, vuelveALaLista,
  type Activity, type CrmRecord, type Filter, type ObjectType, unidadesDe, unidadDeEmpresa, origenUnidad, unidadDeEquipo, type UnidadKey,
  soloMira, SIN_CREAR_PEDIDOS,
  fmtNumber,
} from '../lib';
import { MarcasRelacion } from '../relacionMarcas';
import { ChipFiltro, opcionMenu } from '../botones';
import { Avatar, CreateRecord, Drawer, FilterRow, Modal, PropertyInput, StageSelect, describeFilter, filterableProps, opsFor } from '../components';
import Board from './Board';
import { Adjuntos, Saldo, SinFacturar } from './PropBoard';
import PropBoard from './PropBoard';
import { LlevaProducto } from '../productoBuscado';
import ImportModal from './Import';
import { RecordPreview } from './RecordPage';
import { esIntermediario } from './Intermediarios';
import { ColumnWidths, EstadoCliente, EstadoEntrega, EtapaPedido, UnidadBadge, UserChip, WhatsAppLink, useColumnResize } from '../components';
import { BulkBar } from './Bulk';
import { CotizacionesSinNegocio } from './Cotizaciones';
import { CeldaCompraAnterior, CeldaTipoCliente, FiltrosTipoCliente } from './TipoCliente';
import { CobroFilter, cobroDe, conCobro, QuickFilterBar, quickFilters, relacionDe } from './QuickFilters';
import { AnterioresCelda, AnterioresFilter, PROP_ANTERIORES, anterioresDe, conAnteriores, conFiltroAnteriores } from '../propietariosAnteriores';
import { Select } from '../Select';
import { BotonColapsar, hayAbiertos } from '../vistaControles';
import { siFestejaPedido } from '../Chispin';
import { EMPRESA_RESUMEN } from '../../../src/empresaResumen';
import { BarraVista, MenuFija, PestanaNombre, ViewMenu, nombreFija, useDefectoFijas, type CrearVista } from '../vistas';
import { type AdjuntosPedido, type ProduccionPedido, CeldaOc, CeldaProduccion, CeldaResponsable, FilasProductos, FlechaPedido, PREF_PRODUCTOS, productosCerradosAca, recordarProductosAca, useEsperaCorta, useProduccionPedidos, useProductosAbiertos } from './PedidosProductos';

const PIPE_KEY = 'crm.deals.pipeline';

const UNIDAD = tieneSeccion('deals') ? ['__unidad'] : [];   // las unidades de negocio son de Formas
const DEFAULT_COLUMNS: Record<ObjectType, string[]> = {
  contact: ['email', 'phone', '__company', 'owner_id', ...UNIDAD, 'lifecyclestage', 'notes_last_updated', 'createdate'],
  company: ['owner_id', 'estado_cliente', 'fecha_ultima_compra', 'compra_12m_usd', 'compra_historica_usd', 'por_recuperar_usd', 'saldo_vencido', ...UNIDAD, 'domain', 'notes_last_updated'],
  deal: ['dealstage', 'amount', '__company', 'closedate', 'owner_id', '__unidad', 'notes_last_updated', 'createdate'],
  order: ['pdv_finnegans', 'fecha_pedido', 'hs_pipeline_stage', '__produccion', '__responsable', '__oc', 'unidad_de_negocio', 'hs_total_price', 'owner_id'],
};
// Pedidos para el perfil Ventas (pedido de Rodrigo del 17/11/2026): su pantallazo. Sin «PDV Finnegans» (el número ya está
// en el nombre), «Unidad de negocio» ni «Propietario» (vende en su unidad y ve lo suyo); con «Cobro y papeles».
const PEDIDOS_VENTAS = ['fecha_pedido', 'hs_pipeline_stage', '__produccion', '__responsable', '__oc', '__cobro', 'hs_total_price'];
// La fecha de creación de un pedido es la del pedido de venta en Finnegans (fecha_pedido, «Fecha de creación»; pedido de
// Rodrigo del 18/12/2026), la misma de «Creado» en Producción. «createdate» es el alta en el Hub (migración 0173: «Alta en
// el Hub»): los de Finnegans quedan a las 12:00 UTC y los de ClickUp, todos el 2/11/2026. En las columnas de Pedidos que
// todavía tienen el alta y no la fecha de creación (Todos, Míos y vistas guardadas de antes), va la fecha de creación en
// su lugar. Quien quiera ver las dos, las pone.
const conFechaCols = (t: ObjectType, cols: string[]) => (t !== 'order' || cols.includes('fecha_pedido') || !cols.includes('createdate') ? cols
  : cols.map((c) => (c === 'createdate' ? 'fecha_pedido' : c)));
const conFechaCreacion = (t: ObjectType, v: ViewConfig): ViewConfig => {
  const columns = conFechaCols(t, v.columns ?? []);
  return columns === v.columns ? v : { ...v, columns };
};
// El perfil de quien mira (lo pone IndexFor al dibujarse): las columnas por defecto de Pedidos dependen de él.
const perfil = { ventas: false, listado: false, tipoCliente: false };
const columnasPorDefecto = (t: ObjectType) => (t === 'order' ? conTipo(perfil.ventas ? PEDIDOS_VENTAS : DEFAULT_COLUMNS[t]) : DEFAULT_COLUMNS[t]);
// «Tipo de cliente» de los pedidos (TipoCliente.tsx), al lado de la etapa. A Producción, Logística y Depósito no se les suma.
const conTipo = (cols: string[]) => (perfil.tipoCliente ? cols.flatMap((c) => (c === 'hs_pipeline_stage' ? [c, 'tipo_de_cliente'] : [c])) : cols);
const conColumnaTipo = (v: ViewConfig) => (perfil.tipoCliente ? conColumnaUnaVez(v, 'tipo_de_cliente', 'crm.view.order.tipo-cliente', ['hs_pipeline_stage']) : v);

// `owner` es de las vistas viejas (un solo propietario); ahora van `owners` (varios) y `dates` (filtros rápidos de fecha).
interface ViewConfig {
  q?: string; groups: Filter[][]; columns: string[]; sort: string; dir: 'asc' | 'desc'; owner?: string; owners?: string[]; dates?: Record<string, string>; tags?: string[]; unidades?: string[];
  relacion?: string[];   // contactos y empresas: tipo de relación (sin elegir, solo clientes y prospectos; [] = todos)
  pipeline?: string; mode?: 'table' | 'board'; boardProp?: string; cardProps?: string[];
  cerrados?: number;   // tablero de negocios: solo los cerrados en los últimos N días (sin dato, todos: todas las fechas)
  vacias?: boolean;   // tablero: colapsar las columnas vacías (se abren solas cuando reciben algo)
  widths?: Record<string, number>;   // ancho de cada columna (se arrastra el borde del encabezado)
  productos?: 'abiertos' | 'cerrados';   // pedidos: los productos de cada pedido a la vista o no (sin dato, lo de este navegador)
}
// Al abrirla, `owners` ya viene en [] (SIN_FILTROS): vacío también cuenta como que no tiene.
const conPropietarios = (v: ViewConfig): ViewConfig => (v.owner && !v.owners?.length ? { ...v, owners: [v.owner], owner: undefined } : v);
const withOwners = (v: ViewConfig): ViewConfig => sinProveedorDe(conPropietarios(v));
// «Proveedor de» es parte de «Relación» desde el 17/12/2026 (migración 0159): en una vista guardada con esa columna se ve
// «Relación» (una sola vez, si ya estaba). Sus filtros y su orden los traduce el servidor (records.ts).
function sinProveedorDe(v: ViewConfig): ViewConfig {
  if (!v.columns?.includes('proveedor_de')) return v;
  const columns = v.columns.includes('tipo_de_relacion') ? v.columns.filter((c) => c !== 'proveedor_de') : v.columns.map((c) => (c === 'proveedor_de' ? 'tipo_de_relacion' : c));
  return { ...v, columns };
}
interface SavedView { id: number; name: string; shared: number; team_id: number | null; user_id: number; config: ViewConfig }
// Vista que se abría por defecto antes de que se pudieran mover Todos y Míos (en este navegador). Ahora se abre la
// primera pestaña; esto solo sirve para que quien la tenía elegida la encuentre primera hasta que reordene.
const defaultViewKey = (t: ObjectType) => `crm.view.default.${t}`;
const readDefault = (t: ObjectType) => { try { return localStorage.getItem(defaultViewKey(t)); } catch { return null; } };

// Pestañas: «all» (Todos), «mine» (Míos) y el id de cada vista guardada, en el orden de cada uno (se arrastran).
const FIJAS = ['all', 'mine'];
const esFija = (k: string) => FIJAS.includes(k);
// Sin orden propio: a los comerciales (Comercial y Back office) primero «Míos» y después «Todos» (pedido de Rodrigo del
// 30/11/2026: «para todos los usuarios comerciales, que por defecto en negocios, pedidos, contactos y empresas venga primero
// los míos; segunda opción todos»); a los demás, Todos y Míos. Las vistas guardadas, después, y cada uno las sigue moviendo.
const fijasDe = (comercial: boolean) => (comercial ? ['mine', 'all'] : FIJAS);
// El orden recién cambiado, hasta que se recargue la página (que lo vuelve a traer en /meta).
const ordenNuevo = new Map<ObjectType, string[]>();
function ordenPestanas(guardado: string[] | null, vistas: SavedView[] | undefined, t: ObjectType, comercial: boolean): string[] {
  const existe = (k: string) => esFija(k) || !vistas || vistas.some((v) => String(v.id) === k);
  let o = (guardado ?? []).filter((k, i, a) => existe(k) && a.indexOf(k) === i);
  if (!o.some(esFija)) {
    // Sin orden propio (o de antes de poder moverlas): las fijas primero, salvo la vista que se abría por defecto.
    const d = readDefault(t);
    o = [...fijasDe(comercial), ...o];
    if (d && existe(d)) o = [d, ...o.filter((k) => k !== d)];
  }
  for (const k of fijasDe(comercial)) if (!o.includes(k)) o.push(k);
  for (const v of vistas ?? []) if (!o.includes(String(v.id))) o.push(String(v.id)); // las nuevas, al final
  return o;
}

// Columnas, orden y anchos de «Todos» y «Míos» (en este navegador). Los filtros no: cada vez que se entra, arrancan limpias.
const storeKey = (t: ObjectType) => `crm.view.${t}`;
const SIN_FILTROS = { groups: [] as Filter[][], owner: undefined, owners: [] as string[], dates: {}, tags: [] as string[], unidades: [] as string[], relacion: undefined, cerrados: undefined };
// Filtros de una vista: los avanzados (grupos O) más los rápidos (propietarios, fechas, etiquetas, unidades, relación) en
// cada grupo.
export function gruposDeVista(v: ViewConfig, type: ObjectType) {
  const c = conPropietarios(v);
  const quick = quickFilters(c.owners, c.dates, c.tags, c.unidades, relacionDe(type, c.relacion));
  return (c.groups?.length ? c.groups : [[]]).map((g) => [...g, ...quick]).filter((g) => g.length);
}
// Pedidos: el buscador también mira los productos de cada pedido (idea de Lara, 23/12/2026).
const porProducto = (type: ObjectType, q: string) => (type === 'order' && q ? 1 : undefined);
const urlLista = (type: ObjectType, q: string, groups: Filter[][], c: ViewConfig, limit: number, offset: number) => `/records/${type}${qs({
  q, por_producto: porProducto(type, q), groups: groups.length ? groups : undefined, sort: c.sort, dir: c.dir, limit, offset, listado: type === 'company' ? 1 : undefined, with: c.columns.includes('__company') ? 'company' : undefined,
})}`;
// Las columnas de Pedidos que se suman una sola vez quedan guardadas en el navegador: si no, a la carga siguiente ya no estaban.
function guardada(antes: ViewConfig, v: ViewConfig): ViewConfig {
  if (v.columns.join() !== antes.columns.join()) try { localStorage.setItem(storeKey('order'), JSON.stringify(v)); } catch { /* sin almacenamiento */ }
  return v;
}
function loadLocal(t: ObjectType): ViewConfig {
  try {
    const v = JSON.parse(localStorage.getItem(storeKey(t)) ?? '');
    if (v && Array.isArray(v.columns)) return withOwners(t === 'order' ? guardada(v, conColumnaTipo(conColumnaFecha(conColumnaOc(columnasVentas(conColumnaProduccion(conFechaCreacion(t, v))))))) : t === 'company' ? conColumnasCompras(relacionConImpresores(t, v)) : relacionConImpresores(t, v));
  } catch { /* sin vista guardada */ }
  return { groups: [], columns: columnasPorDefecto(t), sort: 'hs_lastmodifieddate', dir: 'desc' };
}
// Antes del 17/12/2026 «Proveedores» del filtro de relación también traía a los impresores. En «Todos» y «Míos» de este
// navegador, quien lo tenía elegido pasa una sola vez a «Proveedores» + «Impresores» (las vistas guardadas, en la
// migración 0159). Lo que elijan después queda.
function relacionConImpresores(t: ObjectType, v: ViewConfig): ViewConfig {
  const clave = `crm.view.${t}.relacion-impresor`;
  try {
    if (localStorage.getItem(clave)) return v;
    localStorage.setItem(clave, '1');
  } catch { return v; }
  return v.relacion?.includes('proveedor') && !v.relacion.includes('impresor') ? { ...v, relacion: [...v.relacion, 'impresor'] } : v;
}
// La columna «OC» de Pedidos (pedido de Rodrigo del 17/11/2026): se suma una sola vez, después de «Producción», en
// «Todos» y «Míos» de este navegador. Si después la quitan, no vuelve.
const OC_SUMADA = 'crm.view.order.oc';
function conColumnaOc(v: ViewConfig): ViewConfig {
  return conColumnaUnaVez(conColumnaUnaVez(v, '__oc', OC_SUMADA, ['__produccion', 'hs_pipeline_stage']),
    '__responsable', 'crm.view.order.responsable', ['__produccion', 'hs_pipeline_stage']);
}
// «Fecha de creación» (18/12/2026): se suma una sola vez, después del PDV (o primera), en «Todos» y «Míos» de este navegador.
const conColumnaFecha = (v: ViewConfig) => conColumnaUnaVez(v, 'fecha_pedido', 'crm.view.order.fecha-creacion', ['pdv_finnegans']);
// Una columna nueva se suma una sola vez en «Todos» y «Míos» de este navegador, después de la primera de
// `despuesDe` que esté. Si después la quitan, no vuelve.
function conColumnaUnaVez(v: ViewConfig, col: string, clave: string, despuesDe: string[]): ViewConfig {
  try {
    if (localStorage.getItem(clave) || v.columns.includes(col)) return v;
    localStorage.setItem(clave, '1');
  } catch { return v; }
  const columns = [...v.columns];
  const i = Math.max(-1, ...despuesDe.map((d) => columns.indexOf(d)));
  columns.splice(i + 1, 0, col);
  return { ...v, columns };
}
// Empresas: lo que compró en total y lo que se puede recuperar (30/12/2026), una sola vez, al lado de lo que compró en 12 meses.
// Se guarda en el navegador, así siguen estando la próxima vez. «Todos» y «Míos» guardadas por cada uno, en la migración 0248.
function conColumnasCompras(v: ViewConfig): ViewConfig {
  const n = conColumnaUnaVez(conColumnaUnaVez(v, 'compra_historica_usd', 'crm.view.company.compra-total', ['compra_12m_usd', 'fecha_ultima_compra']),
    'por_recuperar_usd', 'crm.view.company.por-recuperar', ['compra_historica_usd', 'fecha_ultima_compra']);
  if (n !== v) try { localStorage.setItem(storeKey('company'), JSON.stringify(n)); } catch { /* sin almacenamiento */ }
  return n;
}
// Importes de compras que llevan al lado cuántos pedidos son.
const PEDIDOS_DE: Record<string, string> = { compra_12m_usd: 'pedidos_12m', compra_historica_usd: 'cantidad_de_compras' };
// Las vendedoras que ya tenían sus columnas de Pedidos pasan una sola vez a las de su pantallazo: sin «PDV Finnegans» ni
// «Unidad de negocio», y con «Cobro y papeles» al lado de «Producción». Lo que cambien después queda.
const VENTAS_PASADA = 'crm.view.order.ventas';
function columnasVentas(v: ViewConfig): ViewConfig {
  if (!perfil.ventas) return v;
  try {
    if (localStorage.getItem(VENTAS_PASADA)) return v;
    localStorage.setItem(VENTAS_PASADA, '1');
  } catch { return v; }
  const columns = v.columns.filter((c) => !['pdv_finnegans', 'unidad_de_negocio'].includes(c));
  if (!columns.includes('__cobro')) {
    const i = columns.indexOf('__produccion');
    columns.splice(i >= 0 ? i + 1 : columns.length, 0, '__cobro');
  }
  return { ...v, columns };
}
// La columna «Producción» de Pedidos (pedido de Rodrigo del 17/11/2026) llegó después de que cada uno armara sus columnas:
// se suma una sola vez, al lado de la etapa, en «Todos» y «Míos» de este navegador. Si después la quitan, no vuelve.
const PROD_SUMADA = 'crm.view.order.produccion';
function conColumnaProduccion(v: ViewConfig): ViewConfig {
  try {
    if (localStorage.getItem(PROD_SUMADA) || v.columns.includes('__produccion')) return v;
    localStorage.setItem(PROD_SUMADA, '1');
  } catch { return v; }
  const columns = [...v.columns];
  const i = columns.indexOf('hs_pipeline_stage');
  columns.splice(i >= 0 ? i + 1 : columns.length, 0, '__produccion');
  return { ...v, columns };
}
// «Todos» o «Míos» recién abiertas: sus columnas y orden, sin filtros (Míos, con el propietario «yo»).
// «Todos» de Empresas, para quien ve el listado completo (alcance.ts): todas de verdad, también proveedores y las demás.
const relacionFija = (t: ObjectType, k: string) => (t === 'company' && k === 'all' && perfil.listado ? { relacion: [] as string[] } : {});
const limpia = (t: ObjectType, k: string): ViewConfig => ({ ...loadLocal(t), q: undefined, ...SIN_FILTROS, ...relacionFija(t, k), owners: k === 'mine' ? ['me'] : [], productos: undefined });
// Una vista guardada; lo que no tenga guardado (anchos, por ejemplo) sale de «Todos».
const deVista = (t: ObjectType, v: SavedView): ViewConfig => conFechaCreacion(t, withOwners({ ...loadLocal(t), q: undefined, ...SIN_FILTROS, ...v.config }));

// Cómo quedó cada lista (pestaña, filtros, búsqueda, tabla o tablero) en esta pestaña del navegador: se recupera al
// volver de una ficha o recargar; al entrar desde el menú u otra pantalla, no (se abre limpia en la primera pestaña).
interface ListaComoQuedo { v: string; cfg: ViewConfig; q: string; mode: 'table' | 'board' }
const sesionKey = (t: ObjectType) => `crm.lista.${t}`;
function leerSesion(t: ObjectType): ListaComoQuedo | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(sesionKey(t)) ?? '');
    return s && typeof s.v === 'string' && Array.isArray(s.cfg?.columns) ? s : null;
  } catch { return null; }
}

export default function ObjectIndex() {
  const { objectPath = 'contacts' } = useParams();
  const type = typeFromPath(objectPath);
  return <IndexFor key={type} type={type} />;
}

function IndexFor({ type }: { type: ObjectType }) {
  const { meta } = useMeta();
  const sinCrearPedidos = type === 'order' && !meta.crea_pedidos;   // los pedidos vienen de Finnegans (pedidosAMano.ts)
  const soloMiraEmpresas = esOperaciones(meta.me);   // Producción y Logística en Empresas: solo proveedores e impresores, para mirar
  perfil.ventas = esVentas(meta.me);
  perfil.tipoCliente = !esOperaciones(meta.me) && tieneSeccion('deals') && !!propOf(meta, 'order', 'tipo_de_cliente');
  const listado = perfil.listado = type === 'company' && !!meta.listado_empresas;   // ve todas las empresas y de quién es cada una
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  // Las vistas guardadas quedan también en este navegador (de cada usuario): al entrar se abre enseguida la primera pestaña
  // como es, aunque sea una vista guardada. Si no, arrancaba como «Todos» (otras pestañas, otros filtros, otra carga) y
  // cambiaba cuando llegaban las vistas: la pantalla «titilaba».
  const vistasKey = `crm.vistas.${meta.me.id}.${type}`;
  const [vistasAca] = useState<SavedView[] | undefined>(() => {
    try { const v = JSON.parse(localStorage.getItem(vistasKey) ?? 'null'); return Array.isArray(v) ? v : undefined; } catch { return undefined; }
  });
  const viewsRes = useAsync(() => http<SavedView[]>('GET', `/views/${type}`), [type], `/views/${type}`);
  useEffect(() => {
    if (!viewsRes.data || viewsRes.loading) return;
    try { localStorage.setItem(vistasKey, JSON.stringify(viewsRes.data)); } catch { /* sin almacenamiento */ }
  }, [viewsRes.data, viewsRes.loading, vistasKey]);
  const views = { ...viewsRes, data: viewsRes.data ?? vistasAca };
  // «Todos» y «Míos» como los guardó cada uno («Guardar» parado en esas pestañas); sin nada guardado, limpias.
  const defectos = useDefectoFijas<ViewConfig>(type);
  const deFija = (k: string): ViewConfig => { const d = defectos.leer(k); return d ? conFechaCreacion(type, withOwners({ ...loadLocal(type), q: undefined, ...SIN_FILTROS, ...relacionFija(type, k), ...d })) : limpia(type, k); };
  // Orden de las pestañas: el de cada usuario (viene en /meta) o, recién arrastradas, el nuevo.
  const [ordenGuardado, setOrdenGuardado] = useState<string[] | null>(() => ordenNuevo.get(type) ?? meta.orden_vistas?.[type]?.map(String) ?? null);
  const comercial = ladoComercial(meta.me);
  const pestanas = useMemo(() => ordenPestanas(ordenGuardado, views.data, type, comercial), [ordenGuardado, views.data, type, comercial]);
  // «Todos» va sin `v` en el link solo si es la que se abre al entrar; si no (los comerciales arrancan en «Míos»), el link
  // dice v=all, así al recargar o copiarlo sigue en Todos.
  const vEnLink = (k: string) => k !== 'all' || pestanas[0] !== 'all';
  // Con qué se abre: la pestaña del link; si se vuelve de una ficha (o se recarga), como quedó; si no, la primera, limpia.
  const [inicio] = useState(() => {
    const ses = vuelveALaLista() ? leerSesion(type) : null;
    const v = params.get('v') ?? ses?.v ?? pestanas[0];
    if (ses && ses.v === v) return { v, de: v, cfg: withOwners(ses.cfg), q: ses.q ?? '', mode: ses.mode as 'table' | 'board' | undefined, restaurada: true };
    if (esFija(v)) { const c = deFija(v); return { v, de: v, cfg: c, q: c.q ?? '', mode: c.mode, pipeline: c.pipeline, restaurada: false }; }
    const sv = views.data?.find((x) => String(x.id) === v); // si ya se vieron las vistas en esta página
    return sv ? { v, de: v, cfg: deVista(type, sv), q: sv.config.q ?? '', mode: sv.config.mode, pipeline: sv.config.pipeline, restaurada: false }
      : { v, de: '', cfg: limpia(type, 'all'), q: '', mode: undefined, restaurada: false }; // la vista llega con las vistas
  });
  // Tablero: negocios por etapa del pipeline; empresas y contactos por etapa del ciclo de vida (u otra propiedad).
  // Tabla o tablero: lo que diga el link (o la vista guardada); si no dice nada, lo último que eligió cada uno.
  const [modePref, setModePref] = useState<'table' | 'board'>(() => {
    try { return localStorage.getItem(`crm.mode.${type}`) === 'board' ? 'board' : 'table'; } catch { return 'table'; }
  });
  const viewParam = params.get('view');
  const mode = viewParam === 'board' || viewParam === 'table' ? viewParam : inicio.mode ?? modePref;
  const setMode = (m: 'table' | 'board') => {
    setModePref(m);
    try { localStorage.setItem(`crm.mode.${type}`, m); } catch { /* ignorar */ }
    setParams((p) => { p.set('view', m); return p; });
  };
  // Negocios: en qué pipeline estás. Sale del link (?pipeline=), si no de la vista que se abre, si no de la última
  // elección, si no del equipo.
  const [pipelineSel, setPipelineSelRaw] = useState<string>(() => {
    const valid = (v: string | null | undefined) => !!v && (v === 'all' || meta.pipelines.some((p) => p.id === v));
    let saved: string | null = null;
    try { saved = localStorage.getItem(PIPE_KEY); } catch { /* sin preferencia guardada */ }
    const fromUrl = params.get('pipeline');
    const deLaVista = 'pipeline' in inicio ? inicio.pipeline : undefined;
    return valid(fromUrl) ? fromUrl! : valid(deLaVista) ? deLaVista! : valid(saved) ? saved! : (defaultPipeline(meta)?.id ?? '');
  });
  const boardPipeline = pipelineSel === 'all' ? (defaultPipeline(meta)?.id ?? '') : pipelineSel;
  const setPipelineSel = (v: string) => {
    setPipelineSelRaw(v);
    try { localStorage.setItem(PIPE_KEY, v); } catch { /* ignorar */ }
    setParams((p) => { p.set('pipeline', v); return p; }, { replace: true });
  };
  // El link dice lo que se ve (pestaña, tabla o tablero, pipeline), para copiarlo o recargar.
  useEffect(() => {
    const falta = (type === 'deal' && params.get('pipeline') !== pipelineSel) || (vEnLink(inicio.v) && params.get('v') !== inicio.v) || (!!inicio.mode && !viewParam);
    if (falta) setParams((p) => {
      if (type === 'deal') p.set('pipeline', pipelineSel);
      if (vEnLink(inicio.v)) p.set('v', inicio.v);
      if (inicio.mode && !p.get('view')) p.set('view', inicio.mode);
      return p;
    }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [cfg, setCfg] = useState<ViewConfig>(inicio.cfg);
  const [activeView, setActiveView] = useState<string>(inicio.v);
  // De qué pestaña es lo que se ve: al tocar otra, la pestaña se marca enseguida y sus filtros llegan un instante
  // después; mientras tanto no se compara (si no, aparecería un momento la barra de «Cambiaste…»). Vacío: todavía no llegó.
  const [cfgDe, setCfgDe] = useState(inicio.de);
  const restaurada = useRef(inicio.restaurada);
  const [q, setQ] = useState(inicio.q);
  const dq = useDebounced(q, 300);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(50);
  const [selected, setSelectedRaw] = useState<Set<number>>(new Set());
  // «Seleccionar los N»: la acción masiva va sobre todo lo filtrado, no solo lo que se ve.
  const [selAll, setSelAll] = useState(false);
  const setSelected = (s: Set<number>) => { setSelectedRaw(s); if (!s.size) setSelAll(false); };
  const toggleSel = useCallback((id: number) => {
    setSelectedRaw((actual) => { const s = new Set(actual); s.has(id) ? s.delete(id) : s.add(id); return s; });
    setSelAll(false);
  }, []);
  const [boardTotal, setBoardTotal] = useState<number>();
  // Lo que el tablero agrega al total en la barra de abajo (activos y montos en pedidos, total y ponderado en negocios).
  const [boardResumen, setBoardResumen] = useState<ReactNode>(null);
  // Tablero de negocios: cuántos días de cerrados se ven. Por defecto todos (pedido de Rodrigo del 16/12/2026); se guarda en la vista.
  const closedDays = cfg.cerrados ?? 0;
  const setClosedDays = (n: number) => setCfg((c) => ({ ...c, cerrados: n > 0 ? n : undefined }));
  const [createDefaults, setCreateDefaults] = useState<Record<string, unknown> | undefined>();
  const [filterProp, setFilterProp] = useState<string>();
  const createIn = (d: Record<string, unknown>) => { setCreateDefaults(d); setShow('create'); };
  // Vista previa al costado (clic en una tarjeta del tablero o «Vista previa» en la tabla), como en HubSpot.
  const [preview, setPreviewState] = useState<{ id: number; compose?: Activity['type'] } | null>(null);
  const setPreview = useCallback((id: number | null, compose?: Activity['type']) => setPreviewState(id ? { id, compose } : null), []);
  const [boardKey, setBoardKey] = useState(0);
  const [show, setShow] = useState<'' | 'filters' | 'columns' | 'create' | 'import'>('');
  const vistaDe = (k: string) => views.data?.find((v) => String(v.id) === k);
  // Las que se pueden dibujar (las vistas guardadas aparecen cuando llegan).
  const visibles = pestanas.filter((k) => esFija(k) || vistaDe(k));
  const [arrastrando, setArrastrando] = useState<string | null>(null);
  const [marca, setMarca] = useState<{ k: string; lado: 'antes' | 'despues' } | null>(null);
  const guardarOrden = async (ids: string[]) => {
    const antes = ordenGuardado;
    setOrdenGuardado(ids);
    ordenNuevo.set(type, ids);
    try {
      await http('PUT', `/views/${type}/orden`, { ids: ids.map((k) => (esFija(k) ? k : Number(k))) });
      try { localStorage.removeItem(defaultViewKey(type)); } catch { /* ignorar */ } // ahora manda el orden
    } catch (e) {
      toast((e as Error).message, true);
      setOrdenGuardado(antes);
      if (antes) ordenNuevo.set(type, antes); else ordenNuevo.delete(type);
    }
  };
  const soltarPestana = (k: string, destino: string, lado: 'antes' | 'despues') => {
    if (k === destino) return;
    const ids = pestanas.filter((x) => x !== k);
    ids.splice(ids.indexOf(destino) + (lado === 'despues' ? 1 : 0), 0, k);
    guardarOrden(ids);
  };
  const moverPestana = (k: string, d: -1 | 1) => {
    const i = visibles.indexOf(k);
    const otra = visibles[i + d];
    if (i < 0 || !otra) return;
    soltarPestana(k, otra, d < 0 ? 'antes' : 'despues');
  };
  // Cada pestaña se arrastra; una raya marca dónde va a quedar.
  const arrastre = (k: string) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => { setArrastrando(k); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', k); },
    onDragEnd: () => { setArrastrando(null); setMarca(null); },
    onDragOver: (e: React.DragEvent<HTMLElement>) => {
      if (arrastrando == null || arrastrando === k) return;
      e.preventDefault();
      const r = e.currentTarget.getBoundingClientRect();
      const lado = e.clientX < r.left + r.width / 2 ? 'antes' : 'despues';
      if (marca?.k !== k || marca.lado !== lado) setMarca({ k, lado });
    },
    onDragLeave: (e: React.DragEvent<HTMLElement>) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setMarca((m) => (m?.k === k ? null : m)); },
    onDrop: (e: React.DragEvent) => { e.preventDefault(); if (arrastrando != null && marca) soltarPestana(arrastrando, k, marca.lado); setArrastrando(null); setMarca(null); },
  });
  const claseArrastre = (k: string) => `${arrastrando === k ? ' arrastrando' : ''}${marca?.k === k ? ` marca-${marca.lado}` : ''}`;
  const AYUDA_ORDEN = 'Arrastrala para cambiar el orden: la primera es la que se abre al entrar.';

  // La lista entera (con filtros), solo en esta pestaña del navegador, para encontrarla igual al volver de una ficha.
  // «Todos» y «Míos» ya no se guardan solas en el navegador al cambiarlas (las columnas de antes siguen valiendo de base):
  // se guardan con «Guardar», como cualquier vista (pedido de Rodrigo del 10/12/2026).
  useEffect(() => {
    if (!cfgDe) return;
    try { sessionStorage.setItem(sesionKey(type), JSON.stringify({ v: cfgDe, cfg, q, mode } satisfies ListaComoQuedo)); } catch { /* ignorar */ }
  }, [cfg, cfgDe, q, mode, type]);
  useEffect(() => { setPage(0); setSelected(new Set()); }, [dq, cfg.groups, cfg.owners, cfg.dates, cfg.tags, cfg.unidades, cfg.relacion, cfg.sort, cfg.dir, pipelineSel, mode]);

  // Filtros de la vista para el tablero: los avanzados (grupos O) más los rápidos (propietarios y fechas) en cada grupo.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  // Pedidos: los de Beneficios al personal van aparte, con su botón (docs/BENEFICIOS.md). Si se busca algo o se filtra por el tipo de
  // pedido, aparecen: buscar un PDV y no encontrarlo sería peor.
  const viewGroups = useMemo(() => {
    const g = gruposDeVista(cfg, type);
    if (type !== 'order' || dq || g.some((x) => x.some((f) => f.prop === 'tipo_de_pedido'))) return g;
    return (g.length ? g : [[]]).map((x) => [...x, { prop: 'tipo_de_pedido', op: 'neq', value: BENEFICIO } as Filter]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg.groups, cfg.owners, cfg.dates, cfg.tags, cfg.unidades, cfg.relacion, type, dq]);
  // La tabla además filtra por el pipeline elegido.
  const groups = useMemo(() => {
    const pipe: Filter[] = type === 'deal' && pipelineSel !== 'all' ? [{ prop: 'pipeline', op: 'eq', value: pipelineSel }] : [];
    return (viewGroups.length ? viewGroups : [[]]).map((g) => [...g, ...pipe]).filter((g) => g.length);
  }, [viewGroups, pipelineSel, type]);
  // Con «Todos los pipelines» la tabla muestra de qué pipeline es cada negocio.
  // Pedidos con los productos abiertos (PedidosProductos.tsx): cada dato de un producto va en su columna (etapa, responsable
  // y OC), así que esas columnas se ven siempre, aunque la vista guardada no las tenga (pedido de Rodrigo del 17/11/2026).
  // Expandir o colapsar los productos es parte de la vista guardada (pedido de Rodrigo del 17/11/2026): al cambiarlo se
  // prende «Guardar» y la vista lo recuerda en cualquier dispositivo. En «Todos» y «Míos», y en una vista de otro que no
  // lo tiene guardado, queda en este navegador, como siempre. La lista y el tablero lo recuerdan cada uno por su lado.
  const [prodAca, setProdAca] = useState(() => ({ table: productosCerradosAca(PREF_PRODUCTOS.table), board: productosCerradosAca(PREF_PRODUCTOS.board) }));
  const todosProductos = (abrir: boolean) => {
    const guardada = activeSaved && cfgDe === activeView ? justSaved[activeSaved.id] ?? activeSaved.config : null;
    if (guardada && (canSaveView || guardada.productos)) { setCfg((c) => ({ ...c, productos: abrir ? 'abiertos' : 'cerrados' })); return; }
    recordarProductosAca(PREF_PRODUCTOS[mode], !abrir);
    setProdAca((p) => ({ ...p, [mode]: !abrir }));
  };
  const productos = useProductosAbiertos(PREF_PRODUCTOS.table, { cerrados: cfg.productos ? cfg.productos === 'cerrados' : prodAca[mode], todos: todosProductos });
  const columns = useMemo(() => {
    const base = type === 'deal' && pipelineSel === 'all' && !cfg.columns.includes('pipeline') ? ['pipeline', ...cfg.columns] : cfg.columns;
    // Empresas: de quién es cada una se ve siempre, aunque la vista guardada no tenga la columna (Ro, 30/12/2026).
    if (listado && !base.includes('owner_id')) return ['owner_id', ...base];
    if (type !== 'order' || mode !== 'table' || productos.cerrados) return base;
    const cols = [...base];
    const poner = (col: string, despuesDe: string[]) => {
      if (cols.includes(col)) return;
      const i = Math.max(-1, ...despuesDe.map((d) => cols.indexOf(d)));
      cols.splice(i + 1, 0, col);
    };
    poner('hs_pipeline_stage', ['pdv_finnegans']);
    poner('__responsable', ['__produccion', 'hs_pipeline_stage']);
    poner('__oc', ['__responsable']);
    return cols;
  }, [type, pipelineSel, cfg.columns, mode, productos.cerrados, listado]);

  type ListRes = { results: RegistroLista[]; total: number };
  // Pedir solo la pestaña elegida. useAsync recuerda las que se visitaron para volver al instante,
  // sin disparar una búsqueda (y otra de artículos) por cada vista guardada al abrir la lista.
  const listUrl = urlLista(type, dq, groups, cfg, pageSize, page * pageSize);
  // Mientras no se sabe cómo es la vista que se abre (la primera vez, sin sus datos en el navegador), no se trae nada.
  const sinVista = cfgDe === '';
  const sinLista = mode === 'board' || sinVista;
  const list = useAsync(() => (sinLista ? Promise.resolve(undefined as unknown as ListRes) : http<ListRes>('GET', listUrl)),
    [type, dq, JSON.stringify(groups), cfg.sort, cfg.dir, page, pageSize, cfg.columns.includes('__company'), sinLista], sinLista ? undefined : listUrl);

  // Parada en «Míos» (o con un filtro) y buscando: si la empresa está en el listado completo y no acá, se avisa, para que no
  // parezca que no existe.
  const soloMias = listado && (cfg.owners ?? []).length > 0;
  const recortada = listado && (viewGroups.length > 0 || soloMias);
  const enTotal = useAsync(() => (recortada && dq.trim().length > 1 ? http<ListRes>('GET', `/records/company${qs({ q: dq, listado: 1, limit: 1 })}`) : Promise.resolve(undefined as unknown as ListRes)), [recortada, dq]);

  const [, startTransition] = useTransition();
  // Al tocar una pestaña se marca enseguida; el resto (filtros, link, tablero o tabla) va después, sin trabar la pantalla.
  const applyView = (key: string) => {
    setActiveView(key);
    startTransition(() => applyViewConfig(key));
  };
  const applyViewConfig = (key: string) => {
    const v = views.data?.find((x) => String(x.id) === key);
    const fijaCfg = esFija(key) ? deFija(key) : undefined;
    const conf = v?.config ?? fijaCfg;
    const pipe = type === 'deal' && conf?.pipeline && (conf.pipeline === 'all' || meta.pipelines.some((p) => p.id === conf.pipeline)) ? conf.pipeline : null;
    if (pipe) { setPipelineSelRaw(pipe); try { localStorage.setItem(PIPE_KEY, pipe); } catch { /* ignorar */ } }
    // Un solo cambio del link: la vista, su modo (tabla o tablero) y su pipeline.
    setParams((p) => {
      vEnLink(key) ? p.set('v', key) : p.delete('v');
      if (conf?.mode) p.set('view', conf.mode);
      if (pipe) p.set('pipeline', pipe);
      return p;
    }, { replace: true });
    // Todos y Míos como los guardó cada uno (o con sus columnas y sin filtros); una vista guardada, como está guardada.
    if (fijaCfg) { setCfg(fijaCfg); setQ(fijaCfg.q ?? ''); setCfgDe(key); }
    else if (v) { setCfg(deVista(type, v)); setQ(v.config.q ?? ''); setCfgDe(key); }
  };
  // Lo que se ve ahora, para guardar en una vista y saber si la vista abierta tiene cambios sin guardar (como HubSpot).
  const current: ViewConfig = {
    q, groups: cfg.groups, columns: cfg.columns, sort: cfg.sort, dir: cfg.dir, owners: cfg.owners ?? [], dates: cfg.dates ?? {}, tags: cfg.tags ?? [], unidades: cfg.unidades ?? [], mode,
    ...(cfg.relacion ? { relacion: cfg.relacion } : {}),
    ...(cfg.boardProp ? { boardProp: cfg.boardProp } : {}), ...(cfg.cardProps?.length ? { cardProps: cfg.cardProps } : {}), ...(cfg.vacias ? { vacias: true } : {}), ...(type === 'deal' ? { pipeline: pipelineSel } : {}),
    ...(type === 'deal' && cfg.cerrados ? { cerrados: cfg.cerrados } : {}),
    ...(cfg.widths && Object.keys(cfg.widths).length ? { widths: cfg.widths } : {}),
    // Pedidos: se guarda lo que se ve (así una vista nueva armada desde «Todos» también lo recuerda).
    ...(type === 'order' ? { productos: productos.cerrados ? 'cerrados' as const : 'abiertos' as const } : {}),
  };
  const activeSaved = views.data?.find((v) => String(v.id) === activeView);
  // Lo recién guardado vale enseguida (la barra se va al guardar, sin esperar a que se recarguen las vistas).
  const [justSaved, setJustSaved] = useState<Record<string, ViewConfig>>({});
  const norm = (c: ViewConfig, base: ViewConfig) => JSON.stringify([
    c.q ?? '', c.groups ?? [], conFechaCols(type, c.columns ?? base.columns), c.sort ?? base.sort, c.dir ?? base.dir, [...(c.owners ?? [])].sort(), c.dates ?? {}, [...(c.tags ?? [])].sort(), [...(c.unidades ?? [])].sort(), c.mode ?? base.mode,
    c.boardProp ?? base.boardProp ?? '', c.cardProps ?? [], type === 'deal' ? c.pipeline ?? base.pipeline : '', c.widths ?? {},
    [...relacionDe(type, c.relacion)].sort(), !!c.vacias, type === 'deal' ? c.cerrados ?? 0 : 0,
    // Pedidos: los productos a la vista o no. La vista que no lo tiene guardado sigue a este navegador.
    type === 'order' ? c.productos ?? (prodAca[(c.mode ?? base.mode) === 'board' ? 'board' : 'table'] ? 'cerrados' : 'abiertos') : '',
  ]);
  // Contra qué se compara lo que se ve: la vista abierta como está guardada, o «Todos»/«Míos» como los guardó cada uno
  // (o como vienen). «Guardar» se marca solo si hay diferencia (pedido de Rodrigo del 10/12/2026).
  // Lo que la vista no tiene guardado (columnas, orden… en una vista creada solo con filtros) se compara con lo que se
  // ve al abrirla (deVista), no con lo de ahora: si no, sacar, sumar o mover una columna no contaba como cambio y
  // «Guardar» no se habilitaba (Rodrigo 17/12/2026, vista «Proveedores» de Empresas).
  const referencia = activeSaved ? deVista(type, { ...activeSaved, config: justSaved[activeSaved.id] ?? activeSaved.config }) : esFija(activeView) ? deFija(activeView) : undefined;
  const dirty = !!referencia && cfgDe === activeView && norm(current, current) !== norm(referencia, current);
  // «Todos» y «Míos» los guarda cada uno para sí; una vista guardada, quien la creó o un administrador.
  const canSaveView = esFija(activeView) || (!!activeSaved && (activeSaved.user_id === meta.me.id || meta.me.role === 'admin'));
  // Guarda la pestaña en la que se está parado, exactamente como se ve. Los errores los muestra la barra de abajo.
  const saveView = async () => {
    if (esFija(activeView)) { await defectos.guardar(activeView, current); return; }
    if (!activeSaved) return;
    await http('PATCH', `/views/${type}/${activeSaved.id}`, { config: current });
    setJustSaved((m) => ({ ...m, [activeSaved.id]: current }));
    views.reload();
  };
  const restablecerFija = async (k: string) => {
    try { await defectos.borrar(k); toast(`«${nombreFija(k)}» vuelve a abrirse como viene`); applyView(k); } catch (e) { toast((e as Error).message, true); }
  };
  // Al llegar las vistas: se aplica la abierta (con lo último guardado); si se volvió de una ficha, queda como estaba.
  // Después (al guardar, renombrar, crear o borrar otra) no se vuelve a aplicar: pisaba lo que se estaba cambiando y
  // parecía que «Guardar» no terminaba de guardar. Solo si la vista cambió en otro lado y acá no se tocó nada.
  const configVista = useRef<Record<string, string>>(Object.fromEntries((vistasAca ?? []).map((v) => [String(v.id), JSON.stringify(v.config)])));
  useEffect(() => {
    if (!views.data) return;
    const antes = configVista.current;
    configVista.current = Object.fromEntries(views.data.map((v) => [String(v.id), JSON.stringify(v.config)]));
    if (!esFija(activeView) && !vistaDe(activeView)) {
      // Ya no está (la borraron o dejaron de compartirla): se abre la primera pestaña.
      if (!views.loading) applyView(pestanas[0]);
      return;
    }
    if (restaurada.current) { if (!views.loading) restaurada.current = false; return; }
    if (esFija(activeView)) return;
    const ahora = configVista.current[activeView], previa = antes[activeView];
    const sinTocar = previa !== undefined && norm(current, current) === norm(deVista(type, { ...vistaDe(activeView)!, config: JSON.parse(previa) }), current);
    if (cfgDe !== activeView || (previa !== ahora && sinTocar && !justSaved[activeView])) applyView(activeView);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [views.data]);

  const sortBy = (col: string) => {
    const prop = col === '__name' ? (type === 'contact' || type === 'company' ? 'name' : OBJECTS[type].nameProp) : col;
    setCfg((c) => ({ ...c, sort: prop, dir: c.sort === prop && c.dir === 'desc' ? 'asc' : 'desc' }));
  };
  const label = (col: string) => col === '__company' ? 'Empresa' : col === '__tags' ? 'Etiquetas' : col === '__unidad' ? 'Unidad de negocio' : col === '__produccion' ? 'Producción'
    : col === '__cobro' ? 'Cobro y papeles' : col === '__oc' ? 'OC' : col === '__responsable' ? 'Responsable'
    : propOf(meta, type, col)?.label ?? col;
  const nFilters = cfg.groups.reduce((n, g) => n + g.length, 0);
  // Lo editado en las celdas se ve enseguida, sin recargar la lista (ni cambiar el orden).
  const [patched, setPatched] = useState<Record<number, CrmRecord>>({});
  useEffect(() => { setPatched((prev) => Object.keys(prev).length ? {} : prev); }, [list.data]);
  const guardarCelda = useCallback((id: number, r: CrmRecord) => setPatched((prev) => ({ ...prev, [id]: r })), []);
  // Pedidos: sus productos abajo y quién los tiene en Producción (PedidosProductos.tsx).
  const esPedidos = type === 'order' && mode === 'table';
  const prodRes = useProduccionPedidos(esPedidos ? (list.data?.results ?? []).map((r) => r.id) : [], esPedidos, list.data, columns.includes('__cobro'));
  // La página de Pedidos se muestra junto con sus productos: si no, aparecía sin ellos y un instante después se estiraba
  // (la pantalla «titilaba» al entrar, al cambiar de página o de pestaña). Mientras llegan, queda lo de antes, atenuado;
  // si tardan demasiado, se muestra sin ellos.
  const tardan = useEsperaCorta(!!list.data && !prodRes.listo);
  const mostrada = useRef<{ data?: ListRes; prod: typeof prodRes.pedidos; adjuntos: typeof prodRes.adjuntos }>({ prod: {}, adjuntos: {} });
  if (list.data && (prodRes.listo || tardan)) mostrada.current = { data: list.data, prod: prodRes.pedidos, adjuntos: prodRes.adjuntos };
  const esperaProductos = !!list.data && !prodRes.listo && !tardan;
  const { prod, adjuntos } = mostrada.current;
  const registros = mostrada.current.data?.results;
  const rows = useMemo(() => (registros ?? []).map((r) => (patched[r.id] ? { ...r, ...patched[r.id] } : r)), [registros, patched]);
  // Los pedidos de la página que tienen productos: de ellos sale si el botón dice «Colapsar» o «Expandir».
  const conProds = esPedidos ? rows.filter((r) => prod[r.id]?.articulos.length) : [];
  const prodsAbiertos = hayAbiertos(conProds, productos.abierto, !productos.cerrados);
  // Las empresas en resumen no se seleccionan: no se pueden editar.
  const elegibles = rows.filter((r) => !r.ajeno);
  const allSel = elegibles.length > 0 && elegibles.every((r) => selected.has(r.id));

  const resize = useColumnResize(cfg.widths, (widths) => setCfg((c) => ({ ...c, widths })));
  // Pedidos sin negocio, para control (un pedido va en un solo negocio): es un filtro común sobre «Negocios asociados», así
  // que se ve como los demás filtros y queda en las vistas guardadas.
  const esSinNegocio = (f: Filter) => f.prop === 'num_associated_deals' && f.op === 'eq' && Number(f.value) === 0;
  const sinNegocio = type === 'order' && cfg.groups.some((g) => g.some(esSinNegocio));
  const toggleSinNegocio = () => setCfg((c) => {
    if (sinNegocio) return { ...c, groups: c.groups.map((g) => g.filter((f) => !esSinNegocio(f))).filter((g) => g.length) };
    const f: Filter = { prop: 'num_associated_deals', op: 'eq', value: 0 };
    return { ...c, groups: c.groups.length ? c.groups.map((g) => [...g, f]) : [[f]] };
  });
  // Pedidos a los que les falta entregar algo según sus remitos (o que figuran entregados sin remito): también es un
  // filtro común, sobre «Estado de entrega» (remitos.ts).
  const FALTAN = ['parcial', 'diferencias', 'falta_remito'];
  const esFaltan = (f: Filter) => f.prop === 'estado_entrega' && f.op === 'in';
  const faltanEntregas = type === 'order' && cfg.groups.some((g) => g.some(esFaltan));
  const toggleFaltan = () => setCfg((c) => {
    if (faltanEntregas) return { ...c, groups: c.groups.map((g) => g.filter((f) => !esFaltan(f))).filter((g) => g.length) };
    const f: Filter = { prop: 'estado_entrega', op: 'in', values: FALTAN };
    return { ...c, groups: c.groups.length ? c.groups.map((g) => [...g, f]) : [[f]] };
  });
  // Sin facturar: lo que Finnegans dice que falta facturar (importe_por_facturar > 0; anulados y sin dato no entran).
  const esSinFacturar = (f: Filter) => f.prop === 'importe_por_facturar' && f.op === 'gt';
  const sinFacturar = type === 'order' && cfg.groups.some((g) => g.some(esSinFacturar));
  const toggleSinFacturar = () => setCfg((c) => {
    if (sinFacturar) return { ...c, groups: c.groups.map((g) => g.filter((f) => !esSinFacturar(f))).filter((g) => g.length) };
    const f: Filter = { prop: 'importe_por_facturar', op: 'gt', value: 0 };
    return { ...c, groups: c.groups.length ? c.groups.map((g) => [...g, f]) : [[f]] };
  });
  const esDeBeneficio = (f: Filter) => f.prop === 'tipo_de_pedido' && f.op === 'eq' && f.value === BENEFICIO;
  const beneficios = type === 'order' && cfg.groups.some((g) => g.some(esDeBeneficio));
  const toggleBeneficios = () => setCfg((c) => {
    if (beneficios) return { ...c, groups: c.groups.map((g) => g.filter((f) => !esDeBeneficio(f))).filter((g) => g.length) };
    const f: Filter = { prop: 'tipo_de_pedido', op: 'eq', value: BENEFICIO };
    return { ...c, groups: c.groups.length ? c.groups.map((g) => [...g, f]) : [[f]] };
  });
  // Los filtros propios de los pedidos van después de la unidad y el propietario (QuickFilterBar, `propios`).
  // Contactos y empresas: «Propietarios anteriores», su propio filtro (aparte de «Propietario»; propietariosAnteriores.tsx).
  const propios = conAnteriores(type) ? (
    <AnterioresFilter value={anterioresDe(cfg.groups)} onChange={(v) => setCfg((c) => ({ ...c, groups: conFiltroAnteriores(c.groups, v) }))} />
  ) : type === 'order' && (
    <>
      <div className="qf"><ChipFiltro on={sinNegocio} onClick={toggleSinNegocio}
        title="Pedidos que no están en ningún negocio (para control)">Sin negocio</ChipFiltro></div>
      <FiltrosTipoCliente groups={cfg.groups} onChange={(groups) => setCfg((c) => ({ ...c, groups }))} />
      <CobroFilter value={cobroDe(cfg.groups)} onChange={(v) => setCfg((c) => ({ ...c, groups: conCobro(c.groups, v) }))} />
      <div className="qf"><ChipFiltro on={sinFacturar} onClick={toggleSinFacturar}
        title="Pedidos que en Finnegans tienen algo por facturar: sin factura o facturados en parte (los anulados y los que no tienen dato de Finnegans no entran)">Sin facturar</ChipFiltro></div>
      <div className="qf"><ChipFiltro on={faltanEntregas} onClick={toggleFaltan}
        title="Pedidos a los que les falta entregar algo según sus remitos, con diferencias, o entregados sin remito">Faltan entregas</ChipFiltro></div>
      <div className="qf"><ChipFiltro on={beneficios} onClick={toggleBeneficios}
        title="Los pedidos de quienes trabajan acá. Van aparte: no llevan comercial ni cuentan como ventas. En esta lista aparecen solo con este botón, o al buscarlos">Beneficios al personal<Beta de="beneficios" /></ChipFiltro></div>
    </>
  );
  // Ver lo terminado: en el tablero de negocios, cuántos días de cerrados se muestran (va en el lugar de «ver terminados»).
  // Por defecto, todos los cerrados (todas las fechas); elegir un corte lo marca en color, como cualquier filtro puesto.
  const terminados = mode === 'board' && type === 'deal' && (
    <Select className={`input${closedDays > 0 ? ' on' : ''}`} style={{ width: 210 }} value={closedDays} onChange={(e) => setClosedDays(Number(e.target.value))} aria-label="Cerrados" title="Negocios cerrados (ganados y perdidos) que se muestran">
      <option value={0}>Cerrados: todos</option>
      <option value={365}>Cerrados: último año</option>
      <option value={90}>Cerrados: últimos 90 días</option>
      <option value={30}>Cerrados: últimos 30 días</option>
    </Select>
  );
  const quickBar = (
    <>
    <QuickFilterBar type={type} propios={propios} terminados={terminados} owners={cfg.owners ?? []} dates={cfg.dates ?? {}} tags={cfg.tags ?? []} unidades={cfg.unidades ?? []} relacion={cfg.relacion} extra={cfg.groups.length > 0}
      onOwners={(owners) => setCfg((c) => ({ ...c, owners }))} onDates={(dates) => setCfg((c) => ({ ...c, dates }))} onTags={(tags) => setCfg((c) => ({ ...c, tags }))}
      onUnidades={(unidades) => setCfg((c) => ({ ...c, unidades }))} onRelacion={(relacion) => setCfg((c) => ({ ...c, relacion }))}
      onClear={() => setCfg((c) => ({ ...c, owners: [], dates: {}, tags: [], unidades: [], groups: [], relacion: listado ? [] : undefined, cerrados: undefined }))}
      filtros={<button className={`btn qf-btn${nFilters ? ' on' : ''}`} onClick={() => setShow('filters')}><Icon name="filter" size={16} />Filtros{nFilters ? ` (${nFilters})` : ''}</button>}
      chips={cfg.groups.flatMap((g, gi) => g.map((f, fi) => (
        <span key={`${gi}-${fi}`} className="chip on">{gi > 0 && fi === 0 ? 'o ' : ''}{describeFilter(meta, type, f)}
          <button aria-label="Quitar este filtro" title="Quitar este filtro" onClick={() => setCfg((c) => ({ ...c, groups: c.groups.map((gg, i) => i === gi ? gg.filter((_, j) => j !== fi) : gg).filter((gg) => gg.length) }))}><Icon name="x" size={12} /></button>
        </span>
      )))} />
    </>
  );

  // La barra de abajo (BarraVista): cuántos hay, el paginado de la tabla, y el nombre de la vista nueva o duplicada.
  const [crear, setCrear] = useState<CrearVista>('');
  const nombrar = { tipo: type, abierta: activeSaved, actual: current, onCerrar: () => setCrear(''),
    onCreada: (id: number) => { views.reload(); setActiveView(String(id)); setCfgDe(String(id)); setParams((p) => { p.set('v', String(id)); return p; }, { replace: true }); }, onRenombrada: () => views.reload() };
  const nTotal = mode === 'board' ? boardTotal ?? null : list.data?.total ?? null;
  const masEnTotal = nTotal == null || !enTotal.data ? 0 : enTotal.data.total - nTotal;
  const pager = (
    <div className="pager">
      <span>Por página</span>
      <Select className="input sm" style={{ width: 84 }} aria-label="Por página" title="Por página" value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(0); }}>
        {[25, 50, 100, 200].map((n) => <option key={n}>{n}</option>)}
      </Select>
      <span className="num">{list.data ? `${Math.min(page * pageSize + 1, list.data.total)}–${Math.min((page + 1) * pageSize, list.data.total)} de ${list.data.total}` : ''}</span>
      <button className="btn sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Anterior</button>
      <button className="btn sm" disabled={!list.data || (page + 1) * pageSize >= list.data.total} onClick={() => setPage(page + 1)}>Siguiente</button>
    </div>
  );
  const exportCsv = () => {
    const url = `/api/export/${type}${qs({ q: dq, por_producto: porProducto(type, dq), groups: groups.length ? groups : undefined, sort: cfg.sort, dir: cfg.dir, columns: columns.filter((c) => !c.startsWith('__') || c === '__company').join(',') })}`;
    window.location.href = url;
  };

  return (
    // En la tabla, la lista ocupa el alto que queda y se desplaza adentro, con sus dos barras siempre a mano (como HubSpot).
    <div className={`content${mode === 'table' ? ' list-fixed' : ''}`}>
      {/* Cuántos hay (y el resto del resumen) va solo en la barra de abajo, no repetido en el título (pedido de Rodrigo del 10/12/2026). */}
      <div className="page-head">
        {type === 'deal' ? (
          <div className="pipe-head">
            <h1>Negocios</h1>
            <PipelineSwitcher value={mode === 'board' ? boardPipeline : pipelineSel} allowAll={mode === 'table'} onChange={setPipelineSel} />
          </div>
        ) : (
          <h1>{OBJECTS[type].plural}</h1>
        )}
        {(
          <div className="seg" role="group" aria-label="Vista">
            <button type="button" className={mode === 'table' ? 'on' : ''} aria-pressed={mode === 'table'} onClick={() => setMode('table')}><Icon name="table" size={14} />Tabla</button>
            <button type="button" className={mode === 'board' ? 'on' : ''} aria-pressed={mode === 'board'} onClick={() => setMode('board')}><Icon name="board" size={14} />Tablero</button>
          </div>
        )}
        {type === 'company' && <MarcasPendientes />}
        {type === 'deal' && <CotizacionesSinNegocio onChange={() => { list.reload(); setBoardKey((k) => k + 1); }} />}
        {/* Perfil Ventas: no importa ni exporta listas (cuida la base de clientes). Exportar está en la barra de abajo. */}
        {/* Perfil Marketing: importa contactos y empresas; crea también negocios (src/worker/alcance.ts). */}
        {/* Producción y Logística: en Empresas solo miran los proveedores e impresores; los nuevos se agregan desde Producción (17/12/2026). */}
        {/* Pedidos (18/12/2026): vienen de Finnegans; sin la llave de Configuración nadie los crea ni los importa (pedidosAMano.ts). */}
        {!esVentas(meta.me) && !(esMarketing(meta.me) && type !== 'contact' && type !== 'company') && !(soloMiraEmpresas && type === 'company') && !sinCrearPedidos && <button className="btn" onClick={() => setShow('import')}><Icon name="upload" size={16} />Importar</button>}
        {!(esMarketing(meta.me) && type === 'order') && !(soloMiraEmpresas && type === 'company') && !sinCrearPedidos && <button className="btn primary" onClick={() => setShow('create')}><Icon name="plus" size={16} />{OBJECTS[type].create}</button>}
        {sinCrearPedidos && <span className="muted small sin-crear-pedidos" title={SIN_CREAR_PEDIDOS}><Icon name="order" size={14} /> Los pedidos vienen de Finnegans</span>}
      </div>

      {/* Las vistas (Todos, Míos, guardadas) y los filtros valen para la tabla y para el tablero, como en HubSpot.
          Cada uno ordena sus pestañas arrastrándolas (el orden queda en su usuario) y la primera es la que se abre al entrar. */}
      <div className="tabs">
        {!sinVista && visibles.map((k, i) => {
          const v = vistaDe(k);
          if (!v) return (
            <div key={k} className={`tab-wrap${activeView === k ? ' on' : ''}${claseArrastre(k)}`} {...arrastre(k)}>
              <button className={`tab ${activeView === k ? 'on' : ''}`} onClick={() => applyView(k)}
                title={`${defectos.leer(k) ? 'Se abre como la guardaste (solo vos). ' : ''}${AYUDA_ORDEN}`}>{nombreFija(k)}</button>
              {activeView === k && <MenuFija k={k} guardada={defectos.leer(k) !== undefined} onRestablecer={() => restablecerFija(k)}
                onMover={(d) => moverPestana(k, d)} puedeIzq={i > 0} puedeDer={i < visibles.length - 1}
                primera={i === 0} onPrimera={() => { guardarOrden([k, ...pestanas.filter((x) => x !== k)]); toast(`«${nombreFija(k)}» quedó primera: se abre al entrar`); }} />}
            </div>
          );
          // Renombrar o compartir: el nombre se cambia en la pestaña misma.
          if (activeView === k && crear === 'renombrar') return <PestanaNombre key={k} {...nombrar} crear="renombrar" />;
          // Con quién se comparte, al pasar el mouse.
          return (
            <div key={k} className={`tab-wrap${activeView === k ? ' on' : ''}${claseArrastre(k)}`} {...arrastre(k)}>
              <button className={`tab ${activeView === k ? 'on' : ''}`} onClick={() => applyView(k)}
                title={`${v.shared ? 'Compartida con todos' : v.team_id ? `Compartida con ${meta.teams.find((t) => t.id === v.team_id)?.name ?? 'un equipo'}` : 'Solo vos'}. ${AYUDA_ORDEN}`}>
                {v.config.mode === 'board' && <Icon name="board" size={13} />}{v.name}
              </button>
              {activeView === k && <ViewMenu type={type} view={v} onRenombrar={() => setCrear('renombrar')} onDeleted={() => { views.reload(); applyView(visibles.find((x) => x !== k) ?? 'all'); }}
                onMover={(d) => moverPestana(k, d)} puedeIzq={i > 0} puedeDer={i < visibles.length - 1}
                primera={i === 0} onPrimera={() => { guardarOrden([k, ...pestanas.filter((x) => x !== k)]); toast(`«${v.name}» quedó primera: se abre al entrar`); }} />}
            </div>
          );
        })}
        {/* Sin las vistas todavía: el renglón queda (no salta lo de abajo), vacío hasta que llegan. */}
        {sinVista ? <span className="tab" aria-hidden="true">&nbsp;</span>
          : crear === 'nueva' || crear === 'duplicar' ? <PestanaNombre key={crear} {...nombrar} crear={crear} />
          : <button className="tab add" onClick={() => setCrear('nueva')}>+ Agregar vista</button>}
      </div>

      {listado && soloMias && !dq && activeView === 'mine' && <p className="muted small emp-nota">Estás viendo solo tus empresas. <button type="button" className="link-btn" onClick={() => applyView('all')}>Ver todas y de quién es cada una</button></p>}
      {listado && !!dq && masEnTotal > 0 && <p className="small emp-nota" role="status">
        {masEnTotal === 1 ? 'Hay 1 empresa más' : `Hay ${masEnTotal.toLocaleString('es-AR')} empresas más`} con «{dq}» fuera de esta vista.
        <button type="button" className="link-btn" onClick={() => { applyView('all'); startTransition(() => { setCfg({ ...limpia(type, 'all') }); setQ(dq); }); }}>Buscar en todas</button></p>}

      {/* Siempre montada: el resultado de una operación en lote queda a la vista aunque se limpie la selección. */}
      {(
        <BulkBar type={type} sel={{ ids: selected, all: selAll }} total={mode === 'board' ? boardTotal : list.data?.total}
          query={mode === 'board' ? { q: dq, groups: viewGroups, ...(type === 'deal' ? { pipeline: boardPipeline, closed_days: closedDays } : {}) } : { q: dq, groups }}
          onSelectAll={listado ? undefined : () => setSelAll(true)} onClear={() => setSelected(new Set())}
          onDone={() => { setSelected(new Set()); list.reload(); setBoardKey((k) => k + 1); }} />
      )}
      {sinVista ? <Cargando /> : mode === 'board' && type === 'deal' ? <Board closedDays={closedDays} vacias={!!cfg.vacias} onVacias={(vacias) => setCfg((c) => ({ ...c, vacias }))} pipelineId={boardPipeline} openId={preview?.id} onOpen={setPreview} selected={selected} onSelect={toggleSel} onTotal={setBoardTotal} onResumen={setBoardResumen} onCreate={createIn} reloadKey={boardKey} q={dq} groups={viewGroups}
        sort={cfg.sort} dir={cfg.dir} onSort={(sort, dir) => setCfg((c) => ({ ...c, sort, dir }))} tools={<>{quickBar}</>} onSearch={setQ} search={q} />
        : mode === 'board' ? <PropBoard productos={type === 'order' ? productos : undefined} vacias={!!cfg.vacias} onVacias={(vacias) => setCfg((c) => ({ ...c, vacias }))} type={type} selected={selected} onSelect={toggleSel} onTotal={setBoardTotal} onResumen={setBoardResumen} onCreate={sinCrearPedidos ? undefined : createIn} prop={cfg.boardProp}
          cardProps={cfg.cardProps} onCardProps={(cardProps) => setCfg((c) => ({ ...c, cardProps }))} onProp={(boardProp) => setCfg((c) => ({ ...c, boardProp }))} openId={preview?.id} onOpen={setPreview}
          reloadKey={boardKey} q={dq} groups={viewGroups} sort={cfg.sort} dir={cfg.dir} onSort={(sort, dir) => setCfg((c) => ({ ...c, sort, dir }))}
          tools={<>{quickBar}</>} onSearch={setQ} search={q} /> : <>
        <div className="toolbar">
          {quickBar}
        </div>
        {/* Los controles de vista, en su propia fila: no se mezclan con los filtros. */}
        <div className="toolbar vista">
            {type === 'order' && <BotonColapsar abierto={prodsAbiertos} onChange={(abrir) => productos.todos(abrir, conProds)} que="productos"
              title={prodsAbiertos ? 'Ver solo los pedidos, sin sus productos' : 'Mostrar los productos de cada pedido'} />}
            <button type="button" className="btn qf-btn" onClick={() => setShow('columns')} title="Agregar o sacar columnas de la tabla"><Icon name="columns" size={14} />Columnas</button>
            <div className="search a-la-derecha"><Icon name="search" /><input className="input" placeholder={type === 'order' ? 'Buscar PDV, cliente o producto…' : 'Buscar nombre, mail, teléfono…'} aria-label="Buscar" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        </div>

        <div className={`table-wrap${list.fresh && !esperaProductos ? '' : ' cargando'}`} aria-busy={list.loading || esperaProductos}>
          <ColumnWidths scope="grid-list" order={['__check', '__name', ...columns]} widths={resize.widths} />
          <table className="grid grid-list">
            <thead>
              <tr>
                <th className="check nosort"><input type="checkbox" aria-label="Seleccionar todo" checked={allSel} onChange={() => setSelected(allSel ? new Set() : new Set(elegibles.map((r) => r.id)))} /></th>
                <th className="namecol" onClick={() => sortBy('__name')}>Nombre{['name', OBJECTS[type].nameProp].includes(cfg.sort) && <span className="sort-ind">{cfg.dir === 'asc' ? '▲' : '▼'}</span>}{resize.handle('__name')}</th>
                {columns.map((col, i) => (
                  <th key={col} className={`${col.startsWith('__') ? 'nosort' : ''} has-menu${['number', 'currency'].includes(propOf(meta, type, col)?.type ?? '') ? ' numcol' : ''}`} title={type === 'company' ? propOf(meta, type, col)?.description || undefined : undefined} onClick={() => !col.startsWith('__') && sortBy(col)}>
                    {label(col)}{cfg.sort === col && <span className="sort-ind">{cfg.dir === 'asc' ? '▲' : '▼'}</span>}
                    <ColMenu label={label(col)} sortable={!col.startsWith('__')} filterable={!col.startsWith('__')}
                      first={i === 0} last={i === columns.length - 1}
                      onSort={(dir) => setCfg((c) => ({ ...c, sort: col, dir }))}
                      onFilter={() => { setFilterProp(col); setShow('filters'); }}
                      onMove={(d) => setCfg((c) => { const n = [...c.columns]; const k = n.indexOf(col); if (k < 0) return c; n.splice(k, 1); n.splice(k + d, 0, col); return { ...c, columns: n }; })}
                      onRemove={() => setCfg((c) => ({ ...c, columns: c.columns.filter((x) => x !== col) }))} />
                    {resize.handle(col)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const p = esPedidos ? prod[r.id] : undefined;
                const abierto = !!p?.articulos.length && productos.abierto(r);
                return <FilaLista key={r.id} type={type} r={r} columns={columns} seleccionada={selected.has(r.id)}
                  enVistaPrevia={preview?.id === r.id} p={p} abierto={abierto} adjuntos={adjuntos[r.id]}
                  toggleSel={toggleSel} setPreview={setPreview} alternar={productos.alternar} guardarCelda={guardarCelda} />;
              })}
            </tbody>
          </table>
          {!mostrada.current.data && (list.loading || esperaProductos) && <Cargando />}
          {!list.loading && !esperaProductos && !rows.length && <div className="empty">No hay {OBJECTS[type].plural.toLowerCase()} con estos filtros.</div>}
          {list.error && <div className="empty plain">{list.error}</div>}
        </div>
      </>}

      {preview && <RecordPreview key={`${preview.id}-${preview.compose ?? ''}`} type={type} id={preview.id} compose={preview.compose} onClose={() => setPreview(null)} onChange={() => { setBoardKey((k) => k + 1); list.reload(); }} />}
      {show === 'create' && <CreateRecord type={type} onClose={() => { setShow(''); setCreateDefaults(undefined); }} onCreated={() => { list.reload(); setBoardKey((k) => k + 1); }} defaults={createDefaults ?? (type === 'deal' ? { pipeline: boardPipeline } : undefined)} />}
      {show === 'filters' && <FiltersDrawer type={type} groups={cfg.groups} addProp={filterProp} onClose={() => { setShow(''); setFilterProp(undefined); }} onApply={(g) => { setCfg((c) => ({ ...c, groups: g })); setShow(''); setFilterProp(undefined); }} />}
      {show === 'columns' && <ColumnsModal type={type} columns={cfg.columns} onClose={() => setShow('')} onApply={(columns) => { setCfg((c) => ({ ...c, columns })); setShow(''); }} />}
      {show === 'import' && <ImportModal type={type} onClose={() => { setShow(''); list.reload(); }} />}
      <BarraVista nombre={activeSaved ? activeSaved.name : nombreFija(activeView)} cambiada={dirty} puedeGuardar={canSaveView}
        motivoNoPuede={activeSaved ? `«${activeSaved.name}» es de ${meta.users.find((u) => u.id === activeSaved.user_id)?.name ?? 'otra persona'}: solo quien la creó (o un administrador) la cambia. Guardala como vista nueva.` : undefined}
        total={nTotal == null ? null : `${nTotal.toLocaleString('es-AR')} ${nTotal === 1 ? OBJECTS[type].single.toLowerCase() : OBJECTS[type].plural.toLowerCase()}`}
        resumen={mode === 'board' ? boardResumen : undefined}
        centro={mode === 'table' ? pager : undefined}
        onDescartar={() => applyView(activeView)} onGuardar={saveView}
        crear={crear} setCrear={setCrear} onRecargar={() => { list.reload(); setBoardKey((k) => k + 1); }}
        onExportar={esVentas(meta.me) || esMarketing(meta.me) ? undefined : exportCsv} />
    </div>
  );
}

type RegistroLista = CrmRecord & { company?: { id: number; name: string } | null };

// Teclear en el buscador y cambiar una selección no deberían volver a dibujar cientos de celdas.
// Pasar a cada fila solo sus datos y su estado, con funciones estables para las acciones.
const FilaLista = memo(function FilaLista({ type, r, columns, seleccionada, enVistaPrevia, p, abierto, adjuntos, toggleSel, setPreview, alternar, guardarCelda }: {
  type: ObjectType; r: RegistroLista; columns: string[]; seleccionada: boolean; enVistaPrevia: boolean;
  p?: ProduccionPedido; abierto: boolean; adjuntos?: AdjuntosPedido;
  toggleSel: (id: number) => void; setPreview: (id: number) => void; alternar: (id: number) => void;
  guardarCelda: (id: number, r: CrmRecord) => void;
}) {
  const { meta } = useMeta();
  const esPedidos = type === 'order';
  return (
    <>
      <tr className={`${seleccionada ? 'sel' : ''}${abierto ? ' ped-con-arts' : ''}`}>
        <td className="check">{!r.ajeno && <input type="checkbox" aria-label={`Seleccionar ${r.name}`} checked={seleccionada} onChange={() => toggleSel(r.id)} />}</td>
        <td className="name">{type === 'company' || type === 'contact'
          ? <Link to={recordUrl(type, r.id)} className="with-logo" title={r.name}><Avatar name={r.name} type={type} domain={r.props.domain} email={r.props.email} /><span className="ellipsis">{r.name}</span><MarcasRelacion props={r.props} small sinSoloCliente />
            {/* Intermediario de compra (intermediarios.ts): compra a nombre de marcas, su venta es de ellas. */}
            {type === 'company' && esIntermediario(r.props.intermediario) && <span className="tag info sm" title="Intermediario de compra: compra a nombre de marcas; su venta se suma a cada cliente final">Intermediario</span>}</Link>
          : esPedidos ? <span className="ped-nombre"><FlechaPedido p={p} abierto={abierto} onToggle={() => alternar(r.id)} nombre={r.name} /><Link to={recordUrl(type, r.id)} title={r.name} className="ellipsis">{r.name}</Link>{esBeneficio(r.props.tipo_de_pedido) && <ChipBeneficio />}<SinFacturar r={r} /></span>
          : <Link to={recordUrl(type, r.id)} title={r.name}>{r.name}</Link>}
          <button className="btn sm peek" onClick={() => setPreview(r.id)}>Vista previa</button>
          {esPedidos && <LlevaProducto r={r} aLaVista={abierto ? p?.articulos.map((a) => a.nombre) : undefined} />}</td>
        {columns.map((col) => (r.ajeno && col !== '__unidad' && !(EMPRESA_RESUMEN as readonly string[]).includes(col)
          ? <td key={col} className={`celda-reservada${['number', 'currency'].includes(propOf(meta, type, col)?.type ?? '') ? ' numcell' : ''}`} title="Lo ve quien tiene asignada la empresa"><Icon name="lock" size={13} /></td>
          : col === '__company'
          ? <td key={col}>{r.company ? <Link to={recordUrl('company', r.company.id)}>{r.company.name}</Link> : <span className="muted">—</span>}</td>
          : col === '__tags' ? <td key={col}><TagChips meta={meta} ids={r.tags} small />{!r.tags?.length && <span className="muted">—</span>}</td>
          : col === '__unidad' ? <UnidadCell key={col} type={type} record={r} onSaved={(nr) => guardarCelda(r.id, nr)} />
          : col === '__produccion' ? <CeldaProduccion key={col} p={p} r={r} />
          : type === 'order' && col === 'tipo_de_cliente' ? <CeldaTipoCliente key={col} r={r} />
          : type === 'order' && col === 'compra_anterior' ? <CeldaCompraAnterior key={col} r={r} />
          : col === '__oc' ? <CeldaOc key={col} p={p} />
          : col === '__responsable' ? <CeldaResponsable key={col} p={p} r={r} />
          : col === '__cobro' ? <td key={col} className="ped-prod"><span className="ped-cobro"><Saldo r={r} />{adjuntos && <Adjuntos r={{ ...r, adjuntos } as CrmRecord} />}</span></td>
          : <EditCell key={col} type={type} record={r} col={col} onSaved={(nr) => guardarCelda(r.id, nr)} />))}
      </tr>
      {abierto && p && <FilasProductos p={p} r={r} columns={columns} sel={enVistaPrevia} onAbrir={() => setPreview(r.id)} />}
    </>
  );
});

function Unidades({ keys }: { keys: UnidadKey[] }) {
  return keys.length ? <span className="unidades">{keys.map((k) => <UnidadBadge key={k} k={k} />)}</span> : <span className="muted">—</span>;
}

// Columna «Unidad de negocio»: en las empresas se edita en la celda (el campo «Unidades de negocio», a mano) y muestra la
// que corresponde (a mano, por sus compras o por el propietario); en los contactos, la de su empresa (la manda el servidor).
function UnidadCell({ type, record, onSaved }: { type: ObjectType; record: CrmRecord; onSaved: (r: CrmRecord) => void }) {
  const { meta } = useMeta();
  const u = type === 'company' ? unidadDeEmpresa(meta, record.props)
    : type === 'contact' && record.unidad ? record.unidad : { keys: unidadesDe(meta, type, record.props), origen: null };
  const shown = <Unidades keys={u.keys} />;
  if (type === 'company') return <EditCell type={type} record={record} col="unidades_de_negocio" onSaved={onSaved} display={shown} tip={origenUnidad(u)} />;
  return <td title={origenUnidad(u) || undefined}>{shown}</td>;
}

// Edición en la celda, como en HubSpot: el lápiz (o doble clic) abre el campo. Los desplegables guardan al elegir;
// el resto con Guardar o Enter. Quien es de solo lectura no ve el lápiz (y el servidor tampoco lo deja).
function EditCell({ type, record, col, onSaved, display, tip }: { type: ObjectType; record: CrmRecord; col: string; onSaved: (r: CrmRecord) => void; display?: React.ReactNode; tip?: string }) {
  const { meta } = useMeta();
  const toast = useToast();
  const prop = propOf(meta, type, col);
  const [at, setAt] = useState<DOMRect | null>(null);
  const [val, setVal] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const shown = display !== undefined ? display
    // Tipo de relación y «Proveedor de»: las marcas de color (relacionMarcas.tsx).
    : col === 'tipo_de_relacion' && (type === 'company' || type === 'contact') ? <MarcasRelacion props={record.props} small />
    : type === 'order' && col === 'hs_pipeline_stage' && record.props[col] ? <EtapaPedido value={record.props[col]} label={formatValue(meta, type, col, record.props[col], record.props)} />
    : col === 'unidad_de_negocio' && unidadesDe(meta, 'order', record.props).length ? <Unidades keys={unidadesDe(meta, 'order', record.props)} />
    : (type === 'contact' || type === 'company') && col === PROP_ANTERIORES ? <AnterioresCelda value={record.props[col]} />
    // «Última compra»: los días que pasaron primero y la fecha abreviada al lado, en gris; la completa al pasar el mouse.
    : type === 'company' && FECHAS_HACE_DIAS.has(col) && diasDesde(record.props[col]) != null
      ? <span className="hace-dias"><span>{fmtHaceDias(record.props[col])}</span> <span className="muted">· {fmtFechaCorta(record.props[col])}</span></span>
    : type === 'company' && PEDIDOS_DE[col] && record.props[col] != null && record.props[PEDIDOS_DE[col]] != null
      ? <span className="hace-dias">{formatValue(meta, type, col, record.props[col], record.props)} <span className="muted">· {fmtNumber(record.props[PEDIDOS_DE[col]])} ped.</span></span>
    : prop?.type === 'owner' && record.props[col] ? <UserChip id={record.props[col]} />
    : type === 'company' && col === 'owner_id' ? <span className="muted">Sin asignar</span>
    : prop?.type === 'phone' && record.props[col] ? <WhatsAppLink phone={record.props[col]} />
    : formatValue(meta, type, col, record.props[col], record.props) || <span className="muted">—</span>;
  // Montos abreviados en la celda; la cifra exacta, al pasar el mouse.
  const exact = prop?.type === 'currency' && record.props[col] != null && record.props[col] !== ''
    ? fmtMoneyExact(record.props[col], col.endsWith('_usd') ? 'USD' : record.props.deal_currency_code ?? record.props.hs_currency_code)
    : type === 'company' && FECHAS_HACE_DIAS.has(col) && record.props[col] ? fmtDate(record.props[col]) : tip || undefined;
  if ((col === 'estado_cliente' || col === 'estado_propio') && record.props[col]) return <td><EstadoCliente value={String(record.props[col])} /></td>;
  if (col === 'estado_entrega' && record.props[col]) return <td title={record.props.falta_entregar ? `Falta: ${record.props.falta_entregar}` : undefined}><EstadoEntrega value={record.props[col]} /></td>;
  // Números y montos alineados a la derecha, como en la tabla del Design System.
  const numeric = !!prop && ['number', 'currency'].includes(prop.type);
  if (record.ajeno || soloMira(meta) || !prop || prop.read_only || col === 'pipeline') return <td title={exact} className={numeric ? 'numcell' : undefined}>{shown}</td>;
  const instant = ['owner', 'enum', 'bool'].includes(prop.type) || col === 'dealstage';
  const open = (e: React.MouseEvent) => { setVal(record.props[col]); setAt((e.currentTarget.closest('td') as HTMLElement).getBoundingClientRect()); };
  const save = async (v: unknown) => {
    if (String(v ?? '') === String(record.props[col] ?? '')) { setAt(null); return; }
    setSaving(true);
    try {
      onSaved(await http<CrmRecord>('PATCH', `/records/${type}/${record.id}`, { props: { [col]: v } }));
      setAt(null);
      toast(`${prop.label}: guardado`);
      siFestejaPedido(type, col, record.props[col], v, record);
    } catch (e) {
      const missing = (e as Error & { data?: { missing?: string[] } }).data?.missing;
      toast(missing?.length ? `Para esa etapa falta: ${missing.map((m) => propOf(meta, type, m)?.label ?? m).join(', ')}. Completalo desde la ficha o el tablero.` : (e as Error).message, true);
    } finally { setSaving(false); }
  };
  return (
    <td className={`editable${numeric ? ' numcell' : ''}`} onDoubleClick={open} title={exact}>
      <span className="cell-v">{shown}</span>
      <button className="cell-edit" title={`Editar ${prop.label}`} aria-label={`Editar ${prop.label} de ${record.name}`} onClick={open}><Icon name="edit" size={14} /></button>
      {at && createPortal(
        <>
          <div className="cell-veil" onClick={() => setAt(null)} />
          <form className="popover cell-pop" style={{ top: Math.min(at.bottom + 4, window.innerHeight - 220), left: Math.min(at.left, window.innerWidth - 300), minWidth: Math.max(at.width, 280) }}
            onKeyDown={(e) => { if (e.key === 'Escape') setAt(null); }}
            onSubmit={(e) => { e.preventDefault(); save(val); }}>
            <div className="small" style={{ fontWeight: 600 }}>{prop.label}</div>
            {col === 'dealstage'
              ? <StageSelect value={String(val ?? '')} pipelineId={record.props.pipeline} onChange={(v) => save(v)} />
              : <PropertyInput prop={prop} type={type} value={val} autoFocus onChange={(v) => (instant ? save(v) : setVal(v))} registro={record.props} registroId={record.id} />}
            {!instant && (
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn sm" onClick={() => setAt(null)}>Cancelar</button>
                <button type="submit" className="btn sm primary" disabled={saving}>{saving ? 'Guardando…' : 'Guardar'}</button>
              </div>
            )}
          </form>
        </>, document.body)}
    </td>
  );
}

// Menú del encabezado de una columna (como el ⋮ de HubSpot): ordenar, filtrar por ella, moverla o quitarla.
function ColMenu({ label, sortable, filterable, first, last, onSort, onFilter, onMove, onRemove }: {
  label: string; sortable: boolean; filterable: boolean; first: boolean; last: boolean;
  onSort: (dir: 'asc' | 'desc') => void; onFilter: () => void; onMove: (d: number) => void; onRemove: () => void;
}) {
  const [at, setAt] = useState<DOMRect | null>(null);
  const pick = (fn: () => void) => (e: React.SyntheticEvent) => { e.stopPropagation(); setAt(null); fn(); };
  return (
    <>
      <button className="col-menu" aria-label={`Opciones de la columna ${label}`} title="Opciones de la columna"
        onClick={(e) => { e.stopPropagation(); setAt((e.currentTarget as HTMLElement).getBoundingClientRect()); }}><Icon name="dots" size={14} /></button>
      {at && createPortal(
        <>
          <div className="cell-veil" onClick={() => setAt(null)} />
          <div className="popover cell-pop" style={{ top: at.bottom + 4, left: Math.min(at.left - 180, window.innerWidth - 240), minWidth: 220, padding: 6 }} onClick={(e) => e.stopPropagation()}>
            {sortable && <div className="opt" {...opcionMenu(pick(() => onSort('asc')))}>Ordenar de menor a mayor</div>}
            {sortable && <div className="opt" {...opcionMenu(pick(() => onSort('desc')))}>Ordenar de mayor a menor</div>}
            {filterable && <div className="opt" {...opcionMenu(pick(onFilter))}>Filtrar por esta columna</div>}
            {!first && <div className="opt" {...opcionMenu(pick(() => onMove(-1)))}>Mover a la izquierda</div>}
            {!last && <div className="opt" {...opcionMenu(pick(() => onMove(1)))}>Mover a la derecha</div>}
            <div className="opt danger-text" {...opcionMenu(pick(onRemove))}>Quitar columna</div>
          </div>
        </>, document.body)}
    </>
  );
}

function FiltersDrawer({ type, groups, addProp, onClose, onApply }: { type: ObjectType; groups: Filter[][]; addProp?: string; onClose: () => void; onApply: (g: Filter[][]) => void }) {
  const { meta } = useMeta();
  const first = filterableProps(meta, type)[0];
  const blank = (): Filter => ({ prop: first.name, op: opsFor(first)[0][0] });
  // «Filtrar por esta columna» abre el panel con un filtro nuevo de esa propiedad, sumado al primer grupo.
  const [draft, setDraft] = useState<Filter[][]>(() => {
    const base = groups.length ? groups : [[]];
    if (!addProp) return base;
    const p = filterableProps(meta, type).find((x) => x.name === addProp);
    return base.map((g, i) => (i === 0 ? [...g, { prop: addProp, op: opsFor(p)[0][0] }] : g));
  });
  return (
    <Drawer title="Filtros avanzados" onClose={onClose} footer={<>
      <button className="btn" onClick={() => onApply([])}>Limpiar</button>
      <button className="btn primary" onClick={() => onApply(draft.map((g) => g.filter((f) => f.prop)).filter((g) => g.length))}>Aplicar</button>
    </>}>
      <p className="muted small" style={{ margin: 0 }}>Dentro de un grupo se cumplen todos los filtros (Y). Entre grupos alcanza con uno (O).</p>
      {draft.map((g, gi) => (
        <div key={gi} className="panel">
          <div className="panel-head"><h3>Grupo {gi + 1}</h3>
            {draft.length > 1 && <button className="btn sm ghost" onClick={() => setDraft(draft.filter((_, i) => i !== gi))}>Quitar grupo</button>}</div>
          <div className="panel-body stack">
            {g.map((f, fi) => (
              <FilterRow key={fi} type={type} f={f}
                onChange={(nf) => setDraft(draft.map((gg, i) => i === gi ? gg.map((x, j) => j === fi ? nf : x) : gg))}
                onRemove={() => setDraft(draft.map((gg, i) => i === gi ? gg.filter((_, j) => j !== fi) : gg))} />
            ))}
            <button className="btn ghost sm agregar" style={{ alignSelf: 'flex-start' }} onClick={() => setDraft(draft.map((gg, i) => i === gi ? [...gg, blank()] : gg))}><Icon name="plus" size={14} />Agregar filtro</button>
          </div>
        </div>
      ))}
      <button className="btn ghost sm agregar" onClick={() => setDraft([...draft, [blank()]])}><Icon name="plus" size={14} />Agregar grupo (O)</button>
    </Drawer>
  );
}

function ColumnsModal({ type, columns, onClose, onApply }: { type: ObjectType; columns: string[]; onClose: () => void; onApply: (c: string[]) => void }) {
  const { meta } = useMeta();
  const [sel, setSel] = useState<string[]>(columns);
  const [f, setF] = useState('');
  const options = [
    ...(type === 'contact' || type === 'deal' ? [{ name: '__company', label: 'Empresa asociada' }] : []),
    ...(meta.tags?.some((t) => t.object_type === type) ? [{ name: '__tags', label: 'Etiquetas' }] : []),
    ...(type !== 'order' && tieneSeccion('deals') ? [{ name: '__unidad', label: 'Unidad de negocio' }] : []),
    ...(type === 'order' ? [{ name: '__produccion', label: 'Producción (lo que te toca, listos y la entrega)' }, { name: '__responsable', label: 'Responsable (quién lo tiene en Producción)' }, { name: '__cobro', label: 'Cobro y papeles (saldo, factura, remito, bocetos)' }, { name: '__oc', label: 'OC (órdenes de compra de Finnegans)' }] : []),
    ...propsOf(meta, type).filter((p) => !['name', 'dealname', 'hs_order_name'].includes(p.name)),
  ];
  const move = (i: number, d: number) => { const n = [...sel]; const [x] = n.splice(i, 1); n.splice(i + d, 0, x); setSel(n); };
  return (
    <Modal title="Editar columnas" onClose={onClose} footer={<>
      <button className="btn" onClick={() => setSel(columnasPorDefecto(type))}>Restablecer</button>
      <button className="btn primary" onClick={() => onApply(sel)}>Aplicar</button>
    </>}>
      <div className="grid-2">
        <div className="stack">
          <input className="input" placeholder="Buscar propiedad…" value={f} onChange={(e) => setF(e.target.value)} />
          <div className="stack" style={{ maxHeight: 360, overflow: 'auto', gap: 0 }}>
            {options.filter((p) => p.label.toLowerCase().includes(f.toLowerCase())).map((p) => (
              <label key={p.name} className="row small" style={{ padding: '3px 0' }}>
                <input type="checkbox" checked={sel.includes(p.name)} onChange={(e) => setSel(e.target.checked ? [...sel, p.name] : sel.filter((x) => x !== p.name))} />{p.label}
              </label>
            ))}
          </div>
        </div>
        <div className="stack">
          <b className="small">Columnas elegidas ({sel.length})</b>
          {sel.map((c, i) => (
            <div key={c} className="row small">
              <span className="grow ellipsis">{options.find((o) => o.name === c)?.label ?? c}</span>
              <button className="btn sm ghost" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Subir">↑</button>
              <button className="btn sm ghost" disabled={i === sel.length - 1} onClick={() => move(i, 1)} aria-label="Bajar">↓</button>
              <button className="btn sm ghost icon" onClick={() => setSel(sel.filter((x) => x !== c))} aria-label="Quitar la columna" title="Quitar la columna"><Icon name="x" size={14} /></button>
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}


// Selector de pipeline de la página de negocios: grande y arriba, como en HubSpot, para que siempre se sepa dónde estás.
function PipelineSwitcher({ value, onChange, allowAll }: { value: string; onChange: (v: string) => void; allowAll: boolean }) {
  const { meta } = useMeta();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  // Negocios activos de cada pipeline (los que no están en cierre ganado ni perdido): se leen cada vez que se abre.
  const [activos, setActivos] = useState<Record<string, number>>();
  useEffect(() => {
    if (!open) return;
    let vivo = true;
    http<Record<string, number>>('GET', '/deals/activos').then((r) => { if (vivo) setActivos(r); }).catch(() => {});
    return () => { vivo = false; };
  }, [open]);
  const cuenta = (n: number | undefined) => (activos ? <span className="small muted" title={`${n ?? 0} ${n === 1 ? 'negocio activo' : 'negocios activos'} (sin contar cierre ganado ni perdido)`}>
    {n ?? 0} {n === 1 ? 'activo' : 'activos'}</span> : null);
  const team = (id: number | null) => meta.teams.find((t) => t.id === id)?.name;
  const cur = meta.pipelines.find((p) => p.id === value);
  const groups = [...new Set(meta.pipelines.map((p) => p.team_id))];
  const pick = (v: string) => { onChange(v); setOpen(false); };
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button className="pipe-switch" onClick={() => setOpen(!open)} aria-haspopup="listbox" aria-expanded={open} title="Cambiar de pipeline">
        <span className="ellipsis">{cur ? cur.label : 'Todos los pipelines'}</span>
        {cur?.team_id && (unidadDeEquipo(cur.team_id) ? <UnidadBadge k={unidadDeEquipo(cur.team_id)!} compact />
          : !cur.label.toLowerCase().startsWith(String(team(cur.team_id)).toLowerCase().split(' ')[0]) && <span className="team">{team(cur.team_id)}</span>)}
        <span aria-hidden="true" className="caret">▾</span>
      </button>
      {open && (
        <div className="popover pipe-menu" role="listbox" style={{ top: 48, left: 0 }}>
          {allowAll && <div className={`opt${value === 'all' ? ' on' : ''}`} role="option" aria-selected={value === 'all'} onClick={() => pick('all')}>
            <b className="grow">Todos los pipelines</b>{cuenta(activos && meta.pipelines.reduce((s, p) => s + (activos[p.id] ?? 0), 0))}</div>}
          {groups.map((g) => (
            <div key={String(g)}>
              <div className="grp">{unidadDeEquipo(g) ? <UnidadBadge k={unidadDeEquipo(g)!} /> : team(g) ?? 'Sin equipo'}</div>
              {meta.pipelines.filter((p) => p.team_id === g).map((p) => (
                <div key={p.id} className={`opt${p.id === value ? ' on' : ''}`} role="option" aria-selected={p.id === value} onClick={() => pick(p.id)}>
                  <span className="grow">{p.label}</span>{cuenta(activos?.[p.id])}
                </div>
              ))}
            </div>
          ))}
          {!allowAll && <div className="small muted" style={{ padding: '6px 10px' }}>El tablero muestra un pipeline a la vez.</div>}
        </div>
      )}
    </div>
  );
}
