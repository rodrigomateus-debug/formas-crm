import { ChipBeneficio } from '../components';
import { ChipGenerico, type TipoGenerico } from '../genericos';
import { createContext, Fragment, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Cargando } from '../lib';
import { createPortal } from 'react-dom';
import { Link, useSearchParams } from 'react-router-dom';
import { http, qs, fmtDate, useMeta, useToast, useAsync, Icon, recordUrl, formatValue, useDebounced, propOf, userOf, tienePerfil, unidadDeTexto, type Meta, type UnidadKey } from '../lib';
import { ChipFiltro } from '../botones';
import { guardarPdv } from '../edicionProduccion';
import { ChipNc } from '../ncAlertas';
import { PestanasVistas, esFija, useDefectoFijas, useOrdenPestanas, type VistaGuardada } from '../vistas';
import { UnidadFilter } from './QuickFilters';
import { textoTotalPdv, type TotalBultosPdv } from '../bultos';
import { Avatar, ChipEvento, ChipAvanzar, Modal, UnidadBadge, UserAvatar, EtapaPedido, EstadoClickup, estiloEstado, etapaPedidoSlug, LISTO_VENTAS, nombreEstado, seElige, OcLinks, MasGlobo, type OcRef } from '../components';
import { OcCelda, type CambioOc } from '../ocProducto';
import { CargarNc, DetalleNc } from './NoConformidades';
import { Select, type Sugerencia } from '../Select';
import { SelectorFecha } from '../Fecha';
import { alDia, creadoDe, cumple, cumpleCreado, cumpleEntrega, DE_LISTA, FiltroCreado, FiltroEntrega, FiltroEncabezado, FiltrosActivos, hayFiltros, limitesCreado, limpiar, type ColFiltro, type Ctx as CtxFiltros, type FiltrosCol, type Rango } from './ProduccionFiltros';
import { NombreProveedor, sugerirEmpresas } from '../proveedores';
import { RecordPreview } from './RecordPage';
import { BotonVacias, useColapso } from './Board';
import { AmpliarFoto, FotoProducto } from '../FotoProducto';
import { NotasDelProducto, useCambioNotas, type ResumenNotas } from '../notasProducto';
import { revisarFestejos } from '../Chispin';
import { FAMILIAS, SUBFAMILIAS, subcategoriaDe } from '../iconosProducto';
import { BotonColapsar, ElegirColumnas, hayAbiertos, verboColapsar } from '../vistaControles';
import { ChipInterno } from './Conversacion';
import { BotonBoceto, ChipBoceto, conArchivo, IconoBoceto, IconoBocetoPdv, quePreguntar, VentanaBoceto, type PreguntaDeBoceto } from '../bocetoProduccion';
import { preguntaDePiezas, VentanaPiezas, type PreguntaDePiezas } from '../piezasDistintas';
import { cuantasPiezas } from '../../../src/worker/kitsRegla';
import { EVENTO_ARCHIVOS } from './CargarAdjunto';
import { sinBoceto, type Boceto, type BocetosSueltos, type EligeBoceto, type MarcaBoceto } from '../../../src/worker/bocetoRegla';
import { BotonMailImpresor, ChipMail, EVENTO_MAIL_IMPRESOR } from '../mailImpresor';

// Un clic en un renglón o una tarjeta abre la vista previa del pedido, salvo que sea en algo que se usa ahí mismo (un
// desplegable, una fecha, un link, los asignados…).
const clicAdentro = (e: React.MouseEvent) =>
  !!(e.target as HTMLElement).closest('a, button, input, select, textarea, label, [role="combobox"], [role="listbox"], [role="option"], .select-pop, .popover');

// Producción (pedido de Rodrigo del 12/11/2026): la vista con la que trabajan Ceci y Sole en ClickUp («Estado PDV CECI»),
// en el CRM. Cada PDV con sus artículos abajo; cada artículo con su estado, quién lo tiene, proveedor, impresor y las
// fechas de ingreso y retiro. Se edita acá y se escribe en ClickUp en el momento. El estado del PDV sale de sus artículos.
// Arranca con Formas Shop, Corporate y NoEstres. Con la réplica a ClickUp apagada (desde el 10/12/2026) se editan todas acá;
// el botón «Qué se edita acá» se sacó el 18/12/2026 porque ya no se usa ClickUp.

interface Articulo {
  task_id: string; nombre: string; estado: string; cantidad: number | null; cantidad_controlada: number | null; cliente: string | null;
  proveedor: string | null; impresor: string | null; entrega_real: string | null; ingreso_proveedor: string | null; retiro_proveedor: string | null;
  egreso_impresor: string | null; retiro_impresor: string | null; ingreso_impresor: string | null; vence: string | null; asignados: number[]; etiquetas: string[]; url: string | null;
  foto?: string | null;
  logo?: string | null;   // ok, textos, no_vectorial, sin_verificar o falta (logos.ts)
  boceto?: Boceto | null;          // cómo está el boceto, aparte del estado (bocetoProduccion.tsx)
  sin_logo?: boolean;              // se entrega liso (ChipSinLogo): sin logo ni boceto
  boceto_id?: number;              // el último cargado del producto: el iconito verde (IconoBoceto)
  boceto_archivo?: boolean;        // sale de uno cargado en el pedido
  boceto_por?: { quien: string | null; at: string };   // quién lo marcó en Producción, si no sale de un archivo
  proveedor_sku?: string | null;   // el SKU, si el proveedor lo puso el CRM por el SKU (completarProveedores)
  sku?: string | null;             // el SKU, si puede llevar notas de producto (no los genéricos)
  notas?: ResumenNotas | null;     // las notas de Producción de ese SKU (notasProducto.tsx)
  costo_logo?: CostoLogo | null;   // lo que se tomó para el logo en la cotización del STP, por unidad (costoslogo.ts)
  oc?: OcRef[];                    // sus órdenes de compra de Finnegans, con link (ordenescompra.ts)
  talle?: string | null;           // su talle, si es una prenda con talles (talles.ts)
  grupo?: string | null;           // los talles del mismo producto comparten la clave y vienen seguidos, en el orden de los talles
  kit?: { task_id: string; nombre: string } | null;   // pieza de un kit que se compra entero y Producción desglosa (kitsDesglosados)
  // Desglosado en piezas: es el resumen de ellas (kits.ts) y lo que se cambia acá va a todas. `varios`: en qué no coinciden.
  piezas?: number; varios?: string[];
  de?: string;       // subartículo creado desde otro artículo (pieza de un kit): el task_id del artículo del que cuelga
  np?: string | null;   // el NP del proveedor: el del producto o el general del pedido (se carga en los productos del pedido)
  mail_impresor?: { at: string; para: string; confirmado: boolean };   // el último mail que salió a su impresor
  quitado_fin?: string | null;   // se sacó del pedido en Finnegans (cambiosFinnegans.ts): Producción lo anula o lo mantiene
  generico?: TipoGenerico;       // SKU genérico de Finnegans (genericos.ts): el tipo corto con su color; el nombre se cambia con «Cambiar nombre»
  sin_detalle?: boolean;          // genérico que todavía tiene el nombre de la ficha (el renglón no decía qué producto es)
  cantidad_fin?: number | null;  // cambió la cantidad en Finnegans con el artículo ya arrancado: Producción la usa o mantiene la de antes
}
// Un producto con talles (talles.ts): el nombre sin el talle y el costo del logo del producto entero.
interface GrupoTalles { nombre: string; costo_logo: CostoLogo | null }
interface Pdv extends Articulo {
  entrega_editable?: boolean;   // false: varios artículos, la entrega real sale de ellos y no se cambia en el PDV (entregaPdv.ts)
  npdv: string | null; unidad: string | null; vendedor: string | null; record_id: number | null; pedido: string | null; owner_id: number | null;
  entrega_prometida: string | null; etapa: string | null; etapa_auto: boolean; listos: number; total: number; editable: boolean;
  asignados_todos: number[]; articulos: Articulo[];
  ocs?: OcRef[];   // todas las órdenes de compra del pedido
  ocs_libres?: OcRef[];   // las que no tiene ningún producto: van en la fila del PDV y se pueden vincular a mano (ocProducto.tsx)
  creado: string | null;   // fecha de creación del PDV: la del pedido de venta en Finnegans o el alta en ClickUp (produccion.ts)
fotos_reales?: FotoRealPdv[];   // las «Foto real» que sacó el depósito a sus productos al salir o al entrar (Rodrigo 16/12/2026)
bultos?: TotalBultosPdv | null;   // el total de bultos del PDV, de todas sus tarjetas del Cronograma (Rodrigo 16/12/2026)
  bocetos_sin_asignar?: BocetosSueltos | null;   // los que no son de ningún producto: el iconito naranja (IconoBoceto)
  articulos_pdv?: Articulo[];                    // todos, cuando `articulos` trae solo los de un filtro o un grupo: los cuenta IconoBocetoPdv
  // Cuántos mensajes tiene el pedido (produccion.ts, mensajesDePedidos): conversación y, para el equipo, el chat interno.
  mensajes?: { total: number; conversacion: number; interno: number; ultimo: string } | null;
    beneficio?: boolean;   // Beneficios al personal: «Beneficio» en la fila y la tarjeta, y su filtro
    evento?: boolean;   // el pedido es un evento (tipo_de_pedido EVENTO): «★ Evento» en la fila, la tarjeta y el filtro «Solo eventos»
    // Listo para avanzar (produccion.ts, esParaAvanzar): pedido en «Listo para producción» sin ningún producto movido de «pdv».
    // «Para avanzar · hace 2 días» en la fila y la tarjeta, primero en la lista y el filtro «Listos para avanzar».
    para_avanzar?: boolean; listo_desde?: string | null;
  grupos?: Record<string, GrupoTalles>;
  nps?: string[];   // los NP del proveedor de sus artículos, sin repetir
}
// `setup_una_vez`: en un producto con talles, el setup que el STP repitió en cada talle se cuenta una sola vez.
interface CostoLogo { logo: number; setup: number; cantidad: number | null; fuente: 'costos' | 'pedido'; setup_una_vez?: boolean }

// Productos con talle (pedido de Rodrigo del 20/11/2026; talles.ts, docs/TALLES.md): una prenda en varios talles es un solo
// producto, con un renglón (o un hijo en la tarjeta) y el desglose de talles en su rama. Se edita entero desde su renglón
// (el cambio va a cada talle) o cada talle aparte desde la rama. Solo junta talles: otro color o material es otro producto.
type Producto = { k: 'art'; a: Articulo } | { k: 'grupo'; clave: string; nombre: string; talles: Articulo[]; costo: CostoLogo | null };
export function productosDe(p: Pdv): Producto[] {
  const out: Producto[] = [];
  for (const a of p.articulos) {
    const g = a.grupo ? p.grupos?.[a.grupo] : undefined;
    const ult = out[out.length - 1];
    if (!g) out.push({ k: 'art', a });
    else if (ult?.k === 'grupo' && ult.clave === a.grupo) ult.talles.push(a);
    else out.push({ k: 'grupo', clave: a.grupo!, nombre: g.nombre, talles: [a], costo: g.costo_logo });
  }
  return out;
}
// Cuántos productos son: las piezas de un artículo desglosado van con él.
const cuantosProductos = (p: Pdv) => { const ids = new Set(p.articulos.map((a) => a.task_id)); return productosDe(p).filter((x) => x.k === 'grupo' || !x.a.de || !ids.has(x.a.de)).length; };
// Lo que se cambia en un artículo desglosado va a sus piezas que faltan entregar (como en el servidor, piezasQueVan).
const piezasDe = (p: Pdv, id: string) => { const ps = (p.articulos_pdv ?? p.articulos).filter((a) => a.de === id); const ab = ps.filter((a) => !CERRADOS.includes(a.estado)); return ab.length ? ab : ps; };
const NOTA_PIEZAS = 'Sale de sus piezas. Si lo cambiás acá, va a todas.';
// El valor de todos los talles, si es el mismo (si no, undefined: «Varios»).
const comun = <T,>(xs: T[]): T | undefined => (xs.length && xs.every((x) => x === xs[0]) ? xs[0] : undefined);
const VARIOS = '__varios';
interface Persona { clickup_id: number; nombre: string; user_id: number | null; foto: string | null; produccion?: number }
interface Opcion { campo: 'proveedor' | 'impresor'; option_id: string; nombre: string; color: string | null; orden: number; company_id: number | null; empresa: string | null }
interface Estado { status: string; color: string; type: string; de_ventas?: true }   // de_ventas: espera a ventas, no se elige (estadoVentas.ts)
interface Vista { pdvs: Pdv[]; personas: Persona[]; opciones: Opcion[]; estados: Estado[]; config: ConfigProduccion; unidades: string[]; puede_editar: boolean }
// `replica_clickup` apagada: el Hub es la fuente de Producción y no se escribe ni se lee ClickUp (produccionhub.ts).
interface ConfigProduccion { unidades: string[]; replica_clickup?: boolean; hub_desde?: string | null }
// 'pieza': no es un campo, es «Agregar pieza» en el artículo de un kit (valor: los nombres; POST /produccion/:task/piezas).
// 'pieza_nombre', 'pieza_foto' (FormData o null; la foto, de cualquier artículo) y 'pieza_borrar': el «Editar» de un subartículo (PATCH/DELETE /produccion/:task/pieza y /foto).
// 'quitado': un artículo «Quitado en Finnegans» (valor: 'anular' o 'mantener'; POST /produccion/:task/quitado-finnegans).
// 'cantidad_fin': la cantidad que cambió en Finnegans (valor: 'usar' o 'mantener'; POST /produccion/:task/cantidad-finnegans).
// 'boceto': abre la ventana para decir cómo está el boceto (POST /produccion/boceto).
// 'oc': vincular a mano una OC suelta del pedido, o sacarla (valor: { oc, accion }; POST /produccion/oc).
type Campo = 'oc' | 'boceto' | 'pieza' | 'quitado' | 'cantidad_fin' | 'pieza_nombre' | 'pieza_foto' | 'pieza_borrar' | 'estado' | 'asignados' | 'entrega_real' | 'ingreso_proveedor' | 'retiro_proveedor' | 'egreso_impresor' | 'retiro_impresor' | 'ingreso_impresor' | 'proveedor' | 'impresor' | 'cantidad_controlada';

const UNIDADES = [
  { value: 'FORMAS SHOP', label: 'Formas Shop' }, { value: 'CORPORATE', label: 'Corporate' },
  { value: 'NO ESTRÉS', label: 'NoEstres' }, { value: 'MERCADO LIBRE', label: 'Mercado Libre' },
];
// Las que se ofrecen para filtrar y configurar: Mercado Libre hoy no hace falta (su nombre queda para los PDV que la tengan).
const UNIDADES_VISIBLES = UNIDADES.filter((u) => u.value !== 'MERCADO LIBRE');
const CERRADOS = ['entregados', 'anulado'];

// Lo que guarda una vista de Producción (pestañas, como en Pedidos): búsqueda, unidades, a quién está asignado, vendedor,
// cliente, si se ven los entregados y lista o tablero.
// También los filtros por columna (ProduccionFiltros.tsx: familia, subfamilia, estado, cantidad, fechas, proveedor, impresor).
interface ConfigProd { q: string; unidades: string[]; persona: string; vendedor?: string; cliente?: string; cerrados: boolean; eventos?: boolean; beneficios?: 'solo' | 'sin'; avanzar?: boolean;
  sin_boceto?: boolean;   // solo los productos sin un boceto aprobado (falta, para aprobar o no se sabe)
  modo: 'lista' | 'tablero'; columnas?: FiltrosCol;
  mensajes?: boolean;   // solo los PDV con mensajes, los de más discusión primero
  vacias?: boolean;   // tablero: colapsar las columnas vacías (Board.tsx, useColapso)
  agrupar?: AgruparProd;   // agrupar los PDV (en la tabla, un nivel más del árbol; en el tablero, las columnas)
  orden?: Orden;     // cómo se ordenan los PDV (si no está, los más nuevos primero)
  // Las columnas que se sacaron de la tabla («Columnas»). Desde el 17/12/2026 van con la vista y cuentan como cambio
  // (pedido de Rodrigo); una vista que no las tiene guardadas usa las de este navegador, como antes.
  ocultas?: string[] }
// Agrupar los PDV (pedido de Rodrigo del 20/11/2026): por unidad de negocio, vendedor, estado del PDV o cliente. En la
// tabla es un nivel más del árbol (el grupo, sus PDV y los artículos de cada uno); en el tablero, las columnas (por
// defecto, el estado).
// También por familia o subfamilia del producto (pedido de Rodrigo del 23/11/2026, agruparPorProducto).
// Y por estado de cada producto (pedido de Rodrigo del 04/12/2026, agruparPorEstado): cada producto en la columna de su
// estado, aunque los del mismo PDV estén en estados distintos.
type AgruparProd = '' | 'etapa' | 'estado_producto' | 'unidad' | 'vendedor' | 'cliente' | 'familia' | 'subfamilia';
const AGRUPAR_PROD: Array<[AgruparProd, string]> = [['etapa', 'Estado del PDV'], ['estado_producto', 'Estado del producto'], ['unidad', 'Unidad de negocio'], ['vendedor', 'Comercial'],
  ['cliente', 'Cliente'], ['familia', 'Familia'], ['subfamilia', 'Subfamilia']];
// Las columnas de la tabla que se pueden sacar o agregar («Columnas»), en orden. «PDV / artículo» va siempre.
const ANULADOS = ['anulado', 'anulada', 'cancelado'];
const COLUMNAS_PROD: Array<[string, string]> = [['creado', 'Creado'], ['estado', 'Estado'], ['asignado', 'Asignado'], ['cantidad', 'Cantidad'], ['pactada', 'Pactada'],
  ['real', 'Real'], ['oc', 'OC'], ['proveedor', 'Proveedor'], ['impresor', 'Impresor'], ['ingreso_proveedor', 'Ingreso prov.'], ['retiro_proveedor', 'Retiro prov.'],
  ['egreso_impresor', 'Egreso imp.'], ['retiro_impresor', 'Retiro imp.'], ['ingreso_impresor', 'Ingreso imp.']];
// Las del artículo (en la fila del PDV van juntas, en una sola celda).
const DEL_ARTICULO = ['proveedor', 'impresor', 'ingreso_proveedor', 'retiro_proveedor', 'egreso_impresor', 'retiro_impresor', 'ingreso_impresor'];
const verCol = (ocultas: string) => { const o = ocultas.split(','); return (k: string) => !o.includes(k); };
const normCols = (f?: FiltrosCol) => JSON.stringify(Object.entries(limpiar(f ?? {})).map(([k, x]) => [k, Array.isArray(x) ? [...x].sort() : x]));
const normConfig = (c: Partial<ConfigProd>) => JSON.stringify([(c.q ?? '').trim(), [...(c.unidades ?? [])].sort(), c.persona ?? '', c.vendedor ?? '', c.cliente ?? '', !!c.cerrados, c.modo ?? 'lista', normCols(c.columnas), !!c.vacias, c.orden ?? ORDEN_BASE, c.agrupar ?? '', !!c.eventos, c.beneficios ?? '', !!c.avanzar, !!c.mensajes, [...(c.ocultas ?? [])].sort(), !!c.sin_boceto]);

// Cómo se ordenan los PDV (pedido de Rodrigo del 19/11/2026): por defecto, por fecha de creación, los más nuevos primero
// (los que no tienen fecha, al final). Un clic en el encabezado «Creado» lo da vuelta; en «Real», por fecha de entrega
// (como era antes: la real o, si no tiene, la pactada).
type Orden = 'creado_desc' | 'creado_asc' | 'entrega';
const ORDEN_BASE: Orden = 'creado_desc';
const porNumero = (a: Pdv, b: Pdv) => Number(a.npdv ?? 0) - Number(b.npdv ?? 0);
// Cuántos mensajes tiene el pedido, como el «💬 11» de ClickUp (Rodrigo 17/12/2026): para ver los PDV con más discusión.
// Suma la conversación y, para Producción, Logística, Depósito y admin, el chat «🔒 Interno». Sin mensajes, nada. Va
// fuera del texto que se corta con «…» (regla del 10/12, como «★ Evento»).
const mensajesDe = (p: Pdv) => p.mensajes?.total ?? 0;
function ChipMensajes({ m }: { m?: Pdv['mensajes'] }) {
  if (!m?.total) return null;
  const n = (x: number) => `${x} ${x === 1 ? 'mensaje' : 'mensajes'}`;
  const titulo = m.conversacion && m.interno ? `${n(m.total)}: ${m.conversacion} en la conversación y ${m.interno} en el chat interno`
    : m.interno ? `${n(m.total)} en el chat interno` : `${n(m.total)} en la conversación`;
  return <span className="chip-mensajes" title={titulo} aria-label={titulo}><Icon name="chat" size={12} />{m.total}</span>;
}
// El total de bultos del PDV (lo que sale y lo que entra, de todas sus tarjetas del Cronograma), en la fila y en la tarjeta.
function ChipBultosPdv({ t }: { t?: TotalBultosPdv | null }) {
  const txt = textoTotalPdv(t);
  return txt ? <span className="chip-bultos" title={`Bultos del PDV: ${textoTotalPdv(t, true)}`}><Icon name="box" size={12} />{txt}</span> : null;
}
// Las «Foto real» del depósito (una por producto al salir y al entrar): «📷 N», que se abre con las fotos.
interface FotoRealPdv { adjunto_id: number; producto: string; sentido: 'sale' | 'entra'; at: string }
function ChipFotosReales({ fotos }: { fotos?: FotoRealPdv[] }) {
  const [abierto, setAbierto] = useState(false);
  if (!fotos?.length) return null;
  const titulo = `Fotos reales del depósito: ${fotos.length}`;
  return (
    <span className="chip-fotos-wrap" onClick={(e) => e.stopPropagation()}>
      <button type="button" className="chip-bultos chip-fotos" title={titulo} aria-label={titulo} aria-expanded={abierto} onClick={() => setAbierto((v) => !v)}>
        <Icon name="camera" size={12} />{fotos.length}</button>
      {abierto && <div className="chip-fotos-pop" role="dialog" aria-label={titulo}>
        {fotos.map((f) => <AmpliarFoto key={f.adjunto_id} url={`/api/deposito/adjuntos/${f.adjunto_id}`} nombre={`${f.producto}, ${f.sentido === 'sale' ? 'al salir' : 'al entrar'}`}>
          <img src={`/api/deposito/adjuntos/${f.adjunto_id}`} alt="" loading="lazy" /><span>{f.producto}</span><small>{f.sentido === 'sale' ? 'Al salir' : 'Al entrar'}</small></AmpliarFoto>)}
      </div>}
    </span>
  );
}
const entregaDe = (p: Pdv) => p.entrega_real ?? p.entrega_prometida?.slice(0, 10) ?? '9999';
// Los listos para avanzar van primero, en cualquier orden (pedido de Rodrigo del 16/12/2026): los que esperan hace más, antes.
const primeroParaAvanzar = (a: Pdv, b: Pdv) => (!!a.para_avanzar === !!b.para_avanzar ? (a.para_avanzar ? (a.listo_desde ?? '').localeCompare(b.listo_desde ?? '') : 0) : a.para_avanzar ? -1 : 1);
const ORDENES: Record<Orden, (a: Pdv, b: Pdv) => number> = {
  creado_desc: (a, b) => (b.creado ?? '').localeCompare(a.creado ?? '') || porNumero(b, a),
  creado_asc: (a, b) => (a.creado ?? '9999').localeCompare(b.creado ?? '9999') || porNumero(a, b),
  entrega: (a, b) => entregaDe(a).localeCompare(entregaDe(b)) || porNumero(a, b),
};

// Quién vende el PDV (pedido de Rodrigo del 12/11/2026, con su foto y como filtro): el propietario del pedido en el CRM
// y, si el PDV no tiene pedido, el VENDEDOR de ClickUp. Desde el 10/12/2026 se llama «Comercial» (el dueño del pedido,
// el mismo «Propietario» de Pedidos), para separarlo de «Asignado» (quien lo produce).
// Un PDV sin propietario en el CRM trae al vendedor escrito en ClickUp: si ese nombre es el de un usuario, es esa misma
// persona (si no, en el filtro salía dos veces: una con foto, por sus pedidos, y otra con iniciales, por el nombre).
type ConVendedor = { owner_id: number | null; vendedor: string | null };
const normNombre = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
function usuarioVendedor(meta: Meta, p: ConVendedor) {
  if (p.owner_id) return userOf(meta, p.owner_id);
  const n = normNombre(p.vendedor ?? '');
  return n ? meta.users.find((u) => normNombre(u.name) === n) : undefined;
}
const claveVendedor = (meta: Meta, p: ConVendedor) => {
  const u = usuarioVendedor(meta, p);
  return u ? `u${u.id}` : p.owner_id ? `u${p.owner_id}` : p.vendedor ? `n:${p.vendedor}` : '';
};
// Lo elegido en una vista guardada antes («n:Sonia Andersen») sigue valiendo: se lleva a la misma clave.
const claveElegida = (meta: Meta, clave: string) => (clave.startsWith('n:') ? claveVendedor(meta, { owner_id: null, vendedor: clave.slice(2) }) : clave);
function Vendedor({ p }: { p: ConVendedor }) {
  const { meta } = useMeta();
  const u = usuarioVendedor(meta, p);
  const nombre = u?.name ?? p.vendedor;
  if (!nombre) return null;
  return <span className="prod-vende" title={`Comercial: ${nombre}`}>{u ? <UserAvatar id={u.id} size="xs" /> : <Avatar name={nombre} size="xs" />}{nombre}</span>;
}

// Preferencias de cada uno en este navegador (lista o tablero, colapsado). Si el navegador no deja guardar, no pasa nada.
const PREF = 'produccion:pref';
// `creado`: si se ve la columna de la fecha de creación (por defecto, sí).
function leerPref(): { modo?: 'lista' | 'tablero'; unidades?: string[]; persona?: string; colapsado?: boolean; vacias?: boolean; creado?: boolean; ocultas?: string[] } {
  try { return JSON.parse(localStorage.getItem(PREF) ?? '{}'); } catch { return {}; }
}
function creadoVisibleUnaVez(ocultas: string[]): string[] {
  try {
    if (localStorage.getItem('prod.creado-visible') || !ocultas.includes('creado')) return ocultas;
    localStorage.setItem('prod.creado-visible', '1');
  } catch { return ocultas; }
  const sin = ocultas.filter((c) => c !== 'creado');
  guardarPref({ ocultas: sin, creado: true });
  return sin;
}
function guardarPref(p: object) { try { localStorage.setItem(PREF, JSON.stringify({ ...leerPref(), ...p })); } catch { /* sin almacenamiento */ } }

// «mié 18/11»: el día de la semana ayuda a ver qué es de esta semana (en ClickUp se ve «miércoles»).
const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
export function dia(v: string | null) {
  if (!v) return '';
  const [y, m, d] = v.split('-').map(Number);
  const f = new Date(y, m - 1, d);
  const hoy = new Date();
  const año = f.getFullYear() !== hoy.getFullYear() ? `/${String(y).slice(2)}` : '';
  return `${DIAS[f.getDay()]} ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}${año}`;
}
// La fecha de creación del PDV con el mes en letras y el año («18 dic 2026»), igual que «Fecha de creación» en Pedidos: con
// «mar 15/12» se leía «marzo» (Rodrigo, 16/12/2026) y es el dato que más se mira para saber de cuándo es un pedido (18/12/2026).
export const fechaCreado = (v: string) => fmtDate(v.slice(0, 10));
export const hoyIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// «Traer pedidos nuevos» (src/worker/produccionSincro.ts, pedido de Rodrigo del 15/12/2026): trae ya de Finnegans los pedidos de
// venta nuevos y les arma el PDV, sin esperar la corrida de cada hora. Lo ven administradores y Producción (lo dice el
// servidor); para todos juntos, una vez cada 2 minutos y hasta 15 por hora.
interface EstadoTraer { puede: boolean; en_curso: boolean; proximo: string | null; ultima: { at: string; por: string | null } | null }
function BotonTraerPedidos({ onListo }: { onListo: () => void }) {
  const toast = useToast();
  const estado = useAsync(() => http<EstadoTraer>('GET', '/produccion/traer-pedidos'), []);
  const [ocupado, setOcupado] = useState(false);
  if (!estado.data?.puede) return null;
  const u = estado.data.ultima;
  const titulo = `Trae ya de Finnegans los pedidos de venta nuevos (últimos 15 días) y les arma el PDV, sin esperar la sincronización de cada hora.${u ? ` Última vez: ${new Date(u.at).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}${u.por ? `, ${u.por}` : ''}.` : ''} Se puede una vez cada 2 minutos.`;
  async function traer() {
    if (ocupado) return;
    setOcupado(true);
    try {
      const r = await http<{ texto: string; pedidos_nuevos: number; pdvs_armados: number }>('POST', '/produccion/traer-pedidos', {});
      toast(r.texto);
      if (r.pedidos_nuevos || r.pdvs_armados) onListo();
    } catch (e) { toast((e as Error).message, true); }
    finally { setOcupado(false); estado.reload(); }
  }
  return (
    <button type="button" className={`btn ghost sm sincro-btn${ocupado ? ' girando' : ''}`} title={titulo} disabled={ocupado} onClick={traer}>
      <Icon name="refresh" size={14} />{ocupado ? 'Trayendo de Finnegans…' : 'Traer pedidos nuevos'}
    </button>
  );
}

export default function ProduccionPage() {
  const { meta } = useMeta();
  const toast = useToast();
  const pref = useMemo(leerPref, []);
  // Pestañas de vistas (vistas.tsx): «Todos», «Míos» y las guardadas, en el orden de cada uno. Se abre la del link o la primera.
  const [params, setParams] = useSearchParams();
  const vistas = useAsync(() => http<Array<VistaGuardada<ConfigProd>>>('GET', '/views/produccion'), []);
  const { pestanas, guardar: guardarOrden } = useOrdenPestanas('produccion', vistas.data);
  // «Todos» y «Míos» como los guardó cada uno («Guardar» parado en esas pestañas).
  const defectos = useDefectoFijas<ConfigProd>('produccion');
  const [activa, setActiva] = useState(() => params.get('v') ?? pestanas[0]);
  const [modo, setModo] = useState<'lista' | 'tablero'>(pref.modo ?? 'lista');
  // Tablero: colapsar las columnas vacías. En «Todos» y «Míos» queda en este navegador; en una vista, con la vista.
  const [vacias, setVacias] = useState(!!pref.vacias);
  // Sin unidades elegidas: Formas Shop, Corporate y NoEstres (las manda el servidor; quedan en `base`).
  const [unidades, setUnidades] = useState<string[] | null>(null);
  const [base, setBase] = useState<string[] | null>(null);
  // «Míos» (pedido de Rodrigo del 10/12/2026): para quien produce, lo que tiene asignado; para el resto, los pedidos de
  // los que es comercial. Antes ponía a cualquiera en «Asignado», aunque solo vendiera.
  const mios = useMemo(() => (tienePerfil(meta.me, 'produccion') ? { persona: 'yo', vendedor: '' } : { persona: '', vendedor: `u${meta.me.id}` }), [meta.me]);
  const [persona, setPersona] = useState(activa === 'mine' ? mios.persona : '');
  const [vendedor, setVendedor] = useState(activa === 'mine' ? mios.vendedor : '');
  const [cliente, setCliente] = useState('');
  const [columnas, setColumnas] = useState<FiltrosCol>({});
  const [orden, setOrden] = useState<Orden>(ORDEN_BASE);
  // Las columnas que se sacaron de la tabla («Columnas»). Se guardan con la vista («Guardar»), como el resto; las de este
  // navegador (de antes del 17/12/2026) quedan solo para las pestañas que no las tienen guardadas.
  // «Creado» vuelve a verse una vez en este navegador (Rodrigo 18/12/2026: «es importante que esté bien clara la fecha de
  // creación»); si después la sacan, queda sacada. Las vistas guardadas no se tocan.
  const ocultasNavegador = useMemo(() => creadoVisibleUnaVez(pref.ocultas ?? (pref.creado === false ? ['creado'] : [])), [pref]);
  const [ocultas, setOcultas] = useState<string[]>(ocultasNavegador);
  const cambiarOcultas = (x: string[]) => setOcultas(x);
  const [agrupar, setAgrupar] = useState<AgruparProd>('');
  const [cerrados, setCerrados] = useState(false);
  // Solo los PDV con la entrega real (la del PDV o la de algún artículo abierto) después de la pactada.
  const [pasadas, setPasadas] = useState(false);
  // Solo los PDV de pedidos que son evento (pedido de Producción del 10/12/2026).
  const [eventos, setEventos] = useState(false);
  // Beneficios al personal (Ro, 29/12/2026): con los demás, solos o afuera.
  const [beneficios, setBeneficios] = useState<'' | 'solo' | 'sin'>('');
  // Solo los listos para avanzar: los que Producción todavía no arrancó (pedido de Rodrigo del 16/12/2026).
  const [avanzar, setAvanzar] = useState(false);
  // Solo los que tienen mensajes, los de más discusión primero (Rodrigo 17/12/2026).
  const [conMensajes, setConMensajes] = useState(false);
  // Solo los productos sin un boceto aprobado, en el estado que estén (Producción 23/12/2026).
  const [soloSinBoceto, setSoloSinBoceto] = useState(false);
  const [buscar, setBuscar] = useState('');
  const q = useDebounced(buscar, 150);
  const [v, setV] = useState<Vista | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);
  // Colapsar o expandir todo (queda guardado; por defecto, expandido). Cada PDV se puede abrir o cerrar aparte: esas
  // excepciones duran mientras se está en la pantalla.
  const [colapsado, setColapsado] = useState(!!pref.colapsado);
  const [excepciones, setExcepciones] = useState<Set<string>>(new Set());
  const cambiarColapsado = (c: boolean) => { setColapsado(c); setExcepciones(new Set()); guardarPref({ colapsado: c }); };
  // La vista previa del pedido (la misma de Pedidos: datos, productos, comentarios y actividad), al hacer clic en un PDV.
  const [preview, setPreview] = useState<number | null>(null);
  const abrir = useCallback((p: Pdv) => { if (p.record_id) setPreview(p.record_id); }, []);

  // «Ver entregados» trae los entregados creados en el rango de «Creado» (pedido de Rodrigo del 10/12/2026; antes, los
  // tocados en los últimos 30 días). Los abiertos vienen todos y la creación los filtra acá.
  const limites = limitesCreado(creadoDe(columnas));
  const rangoCerrados = cerrados ? `${limites.desde ?? ''}..${limites.hasta ?? ''}` : '';
  // Solo vale la última lectura: si se cambia el filtro mientras carga, la respuesta vieja no pisa la nueva.
  const numeroCarga = useRef(0);
  const cargar = async () => {
    const numero = ++numeroCarga.current;
    setCargando(true);
    try {
      const d = await http<Vista>('GET', `/produccion${qs({ unidades: unidades?.join(','), cerrados: cerrados ? 1 : undefined,
        creado_desde: cerrados ? limites.desde ?? undefined : undefined, creado_hasta: cerrados ? limites.hasta ?? undefined : undefined })}`);
      if (numero !== numeroCarga.current) return;
      // Con «Ver como» el servidor no deja cambiar nada: la pantalla queda en solo lectura.
      setV(meta.real_user ? { ...d, puede_editar: false } : d); setError(null);
      if (!unidades) { porDefecto.current = d.unidades.join(','); setUnidades(d.unidades); setBase(d.unidades); }
    } catch (e) { if (numero === numeroCarga.current) setError((e as Error).message); }
    if (numero === numeroCarga.current) setCargando(false);
  };
  // Para volver a leer con los filtros de ahora (no los del momento en que se hizo el cambio).
  const recargar = useRef(cargar);
  recargar.current = cargar;
  // Pone en pantalla el PDV que devolvió el servidor, salvo que en el medio se haya vuelto a leer todo (entonces se lee
  // de nuevo, para no mezclar) o que haya otro cambio de ese PDV en camino (lo pone su respuesta).
  const ponerPdv = (r: { pdv: Pdv | null }, ultimo: boolean, consulta: number) => {
    if (!ultimo) return;
    if (consulta !== numeroCarga.current) { recargar.current(); return; }
    // Lo que no vuelve al editar (bultos, fotos reales, mensajes) queda como estaba.
    if (r.pdv) setV((cur) => cur && { ...cur, pdvs: cur.pdvs.map((p) => (p.task_id === r.pdv!.task_id ? { ...p, ...r.pdv! } : p)) });
  };
  // Las unidades por defecto llegan con la primera carga: no se vuelve a traer lo mismo (entraba dos veces seguidas y la
  // lista se redibujaba entera, como si se trabara).
  const porDefecto = useRef<string | null>(null);
  useEffect(() => {
    if (unidades && unidades.join(',') === porDefecto.current) { porDefecto.current = null; return; }
    porDefecto.current = null;
    cargar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unidades?.join(','), cerrados, rangoCerrados]);
  // Se cargó o cambió una nota de producto: el aviso de los artículos con ese SKU se actualiza.
  useCambioNotas(() => { cargar(); });
  // Salió un mail al impresor o se cargó un logo desde ahí: la marca del artículo se actualiza.
  // También si se cargó o asignó un boceto (BocetosSinAsignar.tsx, la vista previa). Avisos seguidos, una sola lectura.
  useEffect(() => {
    let espera: ReturnType<typeof setTimeout> | undefined;
    const f = () => { clearTimeout(espera); espera = setTimeout(() => recargar.current(), 200); };
    const avisos = [EVENTO_MAIL_IMPRESOR, EVENTO_ARCHIVOS];
    for (const e of avisos) window.addEventListener(e, f);
    return () => { clearTimeout(espera); for (const e of avisos) window.removeEventListener(e, f); };
  }, []);

  // Editar: se ve el cambio enseguida y se guarda (de a uno por PDV, edicionProduccion.ts). Si el servidor no lo acepta,
  // se vuelve a leer cómo quedó: así no se deshacen otros cambios hechos mientras tanto.
  // Si el cambio de estado necesita saber cómo está el boceto, primero se pregunta (VentanaBoceto) y se sigue con la respuesta.
  const [pregunta, setPregunta] = useState<PreguntaDeBoceto | null>(null);
  const preguntar = (pdv: Pdv, tareas: string[], campo: Campo, valor: unknown, seguir: (b: MarcaBoceto) => void) => {
    const arts = pdv.articulos.filter((a) => tareas.includes(a.task_id)).flatMap((a) => (a.piezas ? piezasDe(pdv, a.task_id) : [a]));
    const texto = arts.length > 1 ? pdv.grupos?.[arts[0].grupo ?? '']?.nombre ?? `${arts.length} productos` : arts[0]?.nombre ?? '';
    if (campo === 'boceto') { setPregunta({ motivo: 'marcar', texto, actual: arts[0]?.boceto, sinLogo: arts[0]?.sin_logo, archivo: conArchivo(arts), responder: (b) => marcarBoceto(pdv, tareas, b) }); return true; }
    const motivo = campo === 'estado' ? quePreguntar(arts, String(valor)) : null;
    if (motivo) setPregunta({ motivo, texto, estado: String(valor), archivo: conArchivo(arts), responder: seguir });
    return !!motivo;
  };
  const marcarBoceto = async (pdv: Pdv, tareas: string[], boceto: EligeBoceto | null) => {
    const consulta = numeroCarga.current;
    try {
      const { resultado: r, ultimo } = await guardarPdv(pdv.task_id, () => http<{ pdvs: Pdv[] }>('POST', '/produccion/boceto', { tareas, boceto }));
      ponerPdv({ pdv: r.pdvs[0] ?? null }, ultimo, consulta);
    } catch (e) { toast((e as Error).message, true); }
  };
  const vincularOc = async (pdv: Pdv, tareas: string[], c: CambioOc) => {
    const consulta = numeroCarga.current;
    try {
      const { resultado: r, ultimo } = await guardarPdv(pdv.task_id, () => http<{ pdv: Pdv | null }>('POST', '/produccion/oc', { tareas, ...c }));
      ponerPdv(r, ultimo, consulta);
    } catch (e) { toast((e as Error).message, true); recargar.current(); }
  };
  // En un artículo desglosado, si las piezas tienen datos distintos, primero se muestra cuál tiene cada una (piezasDistintas.tsx).
  const [pisar, setPisar] = useState<PreguntaDePiezas | null>(null);
  const editar = async (pdv: Pdv, taskId: string, campo: Campo, valor: unknown, boceto?: MarcaBoceto, piezasOk?: boolean): Promise<void> => {
    if (campo === 'oc') return vincularOc(pdv, [taskId], valor as CambioOc);
    const kit = !piezasOk && v && pdv.articulos.find((a) => a.task_id === taskId && a.piezas);
    if (kit) {
      const texto = (x: string | null) => (campo === 'proveedor' || campo === 'impresor' ? etiquetaOpcion(v, campo, x)?.label : dia(x)) ?? '';
      const q = preguntaDePiezas(kit, piezasDe(pdv, taskId), campo, valor, texto, () => { editar(pdv, taskId, campo, valor, boceto, true); });
      if (q) { setPisar(q); return; }
    }
    if (!boceto && preguntar(pdv, [taskId], campo, valor, (b) => { editar(pdv, taskId, campo, valor, b); })) return;
    const consulta = numeroCarga.current;
    if (campo === 'pieza') {
      try {
        const { resultado: r, ultimo } = await guardarPdv(pdv.task_id, () => http<{ pdv: Pdv | null }>('POST', `/produccion/${encodeURIComponent(taskId)}/piezas`, { nombres: valor }));
        ponerPdv(r, ultimo, consulta);
        toast((valor as string[]).length === 1 ? `Listo: se agregó ${(valor as string[])[0]}` : `Listo: quedó en ${(valor as string[]).length} piezas, con los datos que ya tenía`);
      } catch (e) { toast((e as Error).message, true); throw e; }
      return;
    }
    if (campo === 'quitado') {
      try {
        const { resultado: r, ultimo } = await guardarPdv(pdv.task_id, () => http<{ pdv: Pdv | null }>('POST', `/produccion/${encodeURIComponent(taskId)}/quitado-finnegans`, { accion: valor }));
        ponerPdv(r, ultimo, consulta);
        toast(valor === 'anular' ? 'Listo: se anuló el artículo' : 'Listo: queda en el PDV');
      } catch (e) { toast((e as Error).message, true); throw e; }
      return;
    }
    if (campo === 'cantidad_fin') {
      try {
        const { resultado: r, ultimo } = await guardarPdv(pdv.task_id, () => http<{ pdv: Pdv | null }>('POST', `/produccion/${encodeURIComponent(taskId)}/cantidad-finnegans`, { accion: valor }));
        ponerPdv(r, ultimo, consulta);
        toast(valor === 'usar' ? 'Listo: quedó la cantidad nueva' : 'Listo: queda la cantidad de antes');
      } catch (e) { toast((e as Error).message, true); throw e; }
      return;
    }
    if (campo === 'pieza_nombre' || campo === 'pieza_foto' || campo === 'pieza_borrar') {
      const ruta = `/produccion/${encodeURIComponent(taskId)}/${campo === 'pieza_foto' ? 'foto' : 'pieza'}`;
      const metodo = campo === 'pieza_nombre' ? 'PATCH' : campo === 'pieza_borrar' || valor == null ? 'DELETE' : 'POST';
      try {
        const { resultado: r, ultimo } = await guardarPdv(pdv.task_id, () => http<{ pdv: Pdv | null }>(metodo, ruta, campo === 'pieza_nombre' ? { nombre: valor } : campo === 'pieza_foto' ? valor ?? undefined : undefined));
        ponerPdv(r, ultimo, consulta);
        toast(campo === 'pieza_borrar' ? 'Listo: se borró el subartículo' : campo === 'pieza_nombre' ? 'Listo: nombre cambiado' : valor == null ? 'Listo: se sacó la foto cargada' : 'Listo: foto cargada');
      } catch (e) { toast((e as Error).message, true); throw e; }
      return;
    }
    setV((cur) => cur && { ...cur, pdvs: cur.pdvs.map((p) => (p.task_id !== pdv.task_id ? p : aplicar(p, taskId, campo, valor))) });
    try {
      const { resultado: r, ultimo } = await guardarPdv(pdv.task_id, () => http<{ pdv: Pdv | null }>('PATCH', `/produccion/${encodeURIComponent(taskId)}`, { campo, valor, boceto, pisar_piezas: piezasOk }));
      revisarFestejos();   // si el pedido pasó a listo para entregar o entregado, Chispín lo festeja (Chispin.tsx)
      ponerPdv(r, ultimo, consulta);
    } catch (e) {
      toast((e as Error).message, true);
      recargar.current();
    }
  };

  // Un producto con talles: el mismo cambio en todos sus talles (PATCH /produccion/grupo). Si ClickUp no acepta alguno, los
  // otros quedan y se avisa; la pantalla muestra cómo quedó.
  const editarGrupo = async (pdv: Pdv, tareas: string[], campo: Campo, valor: unknown, boceto?: MarcaBoceto): Promise<void> => {
    if (campo === 'oc') return vincularOc(pdv, tareas, valor as CambioOc);
    if (campo === 'pieza_foto') return editar(pdv, tareas[0], campo, valor);   // el servidor la pone en todos los talles
    if (!boceto && preguntar(pdv, tareas, campo, valor, (b) => { editarGrupo(pdv, tareas, campo, valor, b); })) return;
    const consulta = numeroCarga.current;
    setV((cur) => cur && { ...cur, pdvs: cur.pdvs.map((p) => (p.task_id !== pdv.task_id ? p : tareas.reduce((x, t) => aplicar(x, t, campo, valor), p))) });
    try {
      const { resultado: r, ultimo } = await guardarPdv(pdv.task_id, () => http<{ pdv: Pdv | null; error: string | null }>('PATCH', '/produccion/grupo', { tareas, campo, valor, boceto }));
      revisarFestejos();
      ponerPdv(r, ultimo, consulta);
      if (r.error) toast(r.error, true);
    } catch (e) {
      recargar.current();
      toast((e as Error).message, true);
    }
  };

  // Un proveedor o impresor nuevo escrito en el desplegable (pedido de Producción del 10/12/2026): queda en la lista para
  // todos y se elige en el artículo. Solo con la réplica a ClickUp apagada; con la réplica prendida se agrega en ClickUp.
  // Con `companyId`, la empresa del CRM que se eligió en el desplegable (pedido de Rodrigo del 17/12/2026: no duplicar).
  const crearOpcion = useCallback(async (campo: 'proveedor' | 'impresor', nombre: string, companyId?: number) => {
    try {
      const r = await http<{ opcion: Opcion; nueva: boolean; opciones: Opcion[] }>('POST', '/produccion/opciones', { campo, nombre, company_id: companyId });
      setV((cur) => cur && { ...cur, opciones: r.opciones });
      toast(r.nueva ? `Listo: ${r.opcion.empresa ?? nombre} quedó en la lista de ${campo === 'proveedor' ? 'proveedores' : 'impresores'}` : `${r.opcion.empresa ?? r.opcion.nombre} ya estaba en la lista`);
      return r.opcion.option_id;
    } catch (e) { toast((e as Error).message, true); return null; }
  }, [toast]);
  const puedeCrear = !!v?.puede_editar && v.config.replica_clickup === false;

  // Editar en lote (pedido de Producción del 16/12/2026, como la barra «Selección: N tareas» de ClickUp): las casillas de la
  // tabla eligen artículos (la del PDV, todos los que se ven de ese PDV) y la barra de abajo les cambia un campo a todos.
  const [elegidos, setElegidos] = useState<Set<string>>(new Set());
  const marcar = useCallback((ids: string[], on: boolean) => setElegidos((x) => {
    const n = new Set(x);
    for (const id of ids) if (on) n.add(id); else n.delete(id);
    return n;
  }), []);

  const personas = v?.personas ?? [];
  const yo = personas.find((p) => p.user_id === meta.me.id);
  // Las fechas del PDV (creación y entrega) valen para todo lo que se ve (pedido de Rodrigo del 10/12/2026): la lista y el
  // tablero, y también las opciones de comercial, asignado y cliente y lo que cuenta cada filtro por columna.
  const enFechas = useMemo(() => (v?.pdvs ?? []).filter((p) => cumpleCreado(p.creado, columnas) && cumpleEntrega(p, columnas)), [v, columnas.creado, columnas.entrega]);
  // Lo que necesitan los filtros por columna: estados, opciones y cuántos productos hay con cada valor.
  const ctxFiltros = useMemo<CtxFiltros>(() => {
    // Una opción por empresa y, las que no son empresa («STOCK», repetida en ClickUp), una por nombre.
    const unicas = (campo: 'proveedor' | 'impresor') => (v ? opcionesDe(v, campo) : []).filter((o, i, a) => a.findIndex((x) => x.label.trim().toLowerCase() === o.label.trim().toLowerCase()) === i);
    const ops = { proveedor: unicas('proveedor'), impresor: unicas('impresor') };
    const mismaEmpresa = (campo: 'proveedor' | 'impresor', id: string) => {
      const o = v?.opciones.find((x) => x.campo === campo && x.option_id === id);
      if (!o) return [id];
      const nombre = (o.empresa ?? o.nombre).trim().toLowerCase();
      return (v?.opciones ?? []).filter((x) => x.campo === campo && (o.company_id ? x.company_id === o.company_id : (x.empresa ?? x.nombre).trim().toLowerCase() === nombre)).map((x) => x.option_id);
    };
    const arts = enFechas.flatMap((p) => p.articulos);
    const cache = new Map<string, number>();
    const cuenta = (col: ColFiltro, valor: string) => {
      const k = `${col}:${valor}`;
      // Las fechas del PDV cuentan PDV: cada una, con la otra ya aplicada.
      if (col === 'creado' && !cache.has(k)) cache.set(k, (v?.pdvs ?? []).filter((p) => cumpleEntrega(p, columnas) && cumpleCreado(p.creado, { creado: valor as Rango })).length);
      if (col === 'entrega' && !cache.has(k)) cache.set(k, (v?.pdvs ?? []).filter((p) => cumpleCreado(p.creado, columnas) && cumpleEntrega(p, { entrega: valor as Rango })).length);
      if (!cache.has(k)) cache.set(k, arts.filter((a) => cumple(a, { [col]: DE_LISTA.includes(col) ? [valor] : valor } as FiltrosCol, { mismaEmpresa })).length);
      return cache.get(k)!;
    };
    // Los estados de la lista y, por si alguno no está (se sumó en ClickUp después de leerla), los que tienen los productos.
    const conocidos = v?.estados ?? [];
    const otros = [...new Set(arts.map((a) => a.estado))].filter((s) => s && !conocidos.some((e) => e.status === s)).map((s) => ({ status: s, color: '#87909e' }));
    return { estados: [...conocidos, ...otros], opciones: ops, mismaEmpresa, cuenta };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v, enFechas]);
  const filtrados = useMemo(() => {
    if (!v) return [];
    const t = q.trim().toLowerCase();
    // Con filtros por columna, de cada PDV quedan solo los productos que cumplen (y el PDV, si le queda alguno). La fecha
    // de creación filtra el PDV entero.
    const { creado: _creado, ...deProductos } = columnas;
    const porColumna = hayFiltros(deProductos);
    const sola = (a: Articulo) => (!porColumna || cumple(a, deProductos, ctxFiltros)) && (!soloSinBoceto || sinBoceto(a.boceto));
    // El artículo de una pieza que cumple también queda: sin él no se sabe de qué es.
    const queda = (a: Articulo, _i: number, arts: Articulo[]) => sola(a) || (!!a.piezas && arts.some((x) => x.de === a.task_id && sola(x)));
    const pdvs = porColumna || soloSinBoceto ? v.pdvs.map((p) => ({ ...p, articulos: p.articulos.filter(queda), articulos_pdv: p.articulos })).filter((p) => p.articulos.length) : v.pdvs;
    return pdvs.filter((p) => {
      if (!cumpleCreado(p.creado, columnas) || !cumpleEntrega(p, columnas)) return false;
      if (persona === 'nadie' && p.asignados_todos.length) return false;
      // «Asignado: yo»: lo que tengo asignado en producción. Quien no está en Producción (una vista guardada antes, cuando
      // «Míos» iba acá) ve sus pedidos, como antes.
      if (persona === 'yo' && !(yo ? p.asignados_todos.includes(yo.clickup_id) : p.owner_id === meta.me.id)) return false;
      if (persona && persona !== 'nadie' && persona !== 'yo' && !p.asignados_todos.includes(Number(persona))) return false;
      if (vendedor && claveVendedor(meta, p) !== claveElegida(meta, vendedor)) return false;
      if (cliente && (p.cliente ?? '') !== cliente) return false;
      if (eventos && !p.evento) return false;
      if (beneficios && !!p.beneficio !== (beneficios === 'solo')) return false;
      if (avanzar && !p.para_avanzar) return false;
      if (conMensajes && !mensajesDe(p)) return false;
      if (pasadas) { const pac = p.entrega_prometida?.slice(0, 10); if (!pasada(pac, p.entrega_real) && !p.articulos.some((a) => !CERRADOS.includes(a.estado) && pasada(pac, a.entrega_real))) return false; }
      if (!t) return true;
      return [p.npdv, p.cliente, p.vendedor, p.pedido, ...p.articulos.map((a) => a.nombre), ...(p.nps ?? [])].some((x) => String(x ?? '').toLowerCase().includes(t));
    }).sort((a, b) => (conMensajes ? mensajesDe(b) - mensajesDe(a) : 0) || primeroParaAvanzar(a, b) || ORDENES[orden](a, b));
  }, [v, q, persona, vendedor, cliente, pasadas, eventos, beneficios, avanzar, conMensajes, soloSinBoceto, columnas, ctxFiltros, yo?.clickup_id, meta, orden]);
  const abiertoPdv = (id: string) => colapsado === excepciones.has(id);
  const algunoAbierto = hayAbiertos(filtrados, (p) => abiertoPdv(p.task_id), !colapsado);
  // Cuántos listos para avanzar hay entre los PDV que se cargaron (para el botón «Listos para avanzar»).
  const paraAvanzar = useMemo(() => (v ? v.pdvs.filter((p) => p.para_avanzar).length : 0), [v]);
  // Y cuántos productos sin boceto aprobado (para «Sin boceto»); una prenda cuenta una vez.
  const sinBocetos = useMemo(() => (v?.pdvs ?? []).reduce((n, p) => n + productosDe(p).filter((x) => (x.k === 'art' ? sinBoceto(x.a.boceto) : x.talles.some((a) => sinBoceto(a.boceto)))).length, 0), [v]);
  // Las opciones de vendedor y cliente: las que hay en los PDV que se ven (con las unidades, «entregados» y las fechas elegidas).
  const vendedores = useMemo(() => {
    const m = new Map<string, { clave: string; nombre: string; p: Pdv }>();
    for (const p of enFechas) {
      const k = claveVendedor(meta, p);
      if (k && !m.has(k)) m.set(k, { clave: k, nombre: usuarioVendedor(meta, p)?.name ?? p.vendedor ?? '', p });
    }
    // Uno mismo, primero.
    const mia = `u${meta.me.id}`;
    return [...m.values()].sort((a, b) => Number(b.clave === mia) - Number(a.clave === mia) || a.nombre.localeCompare(b.nombre, 'es'));
  }, [enFechas, meta]);
  // Las opciones de «Asignado» (pedido de Rodrigo del 10/12/2026): solo quienes tienen algo asignado en los PDV que se
  // ven (con las unidades, «entregados» y las fechas elegidas), no toda la gente de ClickUp. La elegida queda aunque ya no tenga nada.
  const asignables = useMemo(() => {
    const ids = new Set(enFechas.flatMap((p) => p.asignados_todos));
    return personas.filter((p) => ids.has(p.clickup_id) || String(p.clickup_id) === persona || (p === yo && persona === 'yo'))
      .sort((a, b) => Number(b === yo) - Number(a === yo) || a.nombre.localeCompare(b.nombre, 'es'));
  }, [enFechas, personas, persona, yo]);
  const clientes = useMemo(() => [...new Set(enFechas.map((p) => p.cliente).filter((c): c is string => !!c))].sort((a, b) => a.localeCompare(b, 'es')), [enFechas]);

  const cambiarUnidades = (u: string[]) => setUnidades(u);
  const cambiarPersona = (p: string) => setPersona(p);
  const cambiarModo = (m: 'lista' | 'tablero') => { setModo(m); guardarPref({ modo: m }); };
  const cambiarVacias = (x: boolean) => { setVacias(x); if (esFija(activa)) guardarPref({ vacias: x }); };

  // Abrir una pestaña: «Todos» y «Míos» limpias (las unidades de siempre, sin entregados); una vista, como está guardada.
  const vistaDe = (k: string) => vistas.data?.find((x) => String(x.id) === k);
  const elegir = (k: string) => {
    setActiva(k);
    setParams((p) => { if (k === pestanas[0]) p.delete('v'); else p.set('v', k); return p; }, { replace: true });
    // «Todos» y «Míos» como los guardó cada uno; si no guardó nada, limpias.
    const vista = vistaDe(k);
    const c = vista?.config ?? (esFija(k) ? defectos.leer(k) : undefined);
    if (c) {
      setUnidades(c.unidades?.length ? c.unidades : base); setPersona(c.persona ?? ''); setVendedor(c.vendedor ?? ''); setCliente(c.cliente ?? '');
      setCerrados(!!c.cerrados); setEventos(!!c.eventos); setBeneficios(c.beneficios ?? ''); setAvanzar(!!c.avanzar); setConMensajes(!!c.mensajes); setSoloSinBoceto(!!c.sin_boceto); setBuscar(c.q ?? ''); setColumnas(alDia(c.columnas ?? {})); setOrden(c.orden ?? ORDEN_BASE); setAgrupar(c.agrupar ?? '');
      setOcultas(c.ocultas ?? ocultasNavegador);
      if (c.modo) setModo(c.modo);
      setVacias(!!c.vacias);
    } else if (esFija(k)) {
      setUnidades(base); setPersona(k === 'mine' ? mios.persona : ''); setVendedor(k === 'mine' ? mios.vendedor : ''); setCliente(''); setColumnas({}); setCerrados(false); setEventos(false); setAvanzar(false); setConMensajes(false); setSoloSinBoceto(false); setBuscar(''); setOrden(ORDEN_BASE); setAgrupar('');
      setOcultas(ocultasNavegador);
      setVacias(!!leerPref().vacias);
    }
    // Una vista recién guardada que todavía no llegó: queda como se ve (es lo que se guardó).
  };
  // Al llegar las vistas: se aplica la que se abrió (del link o la primera); si ya no existe, la primera pestaña.
  const aplicada = useRef(false);
  useEffect(() => {
    if (!vistas.data || aplicada.current) return;
    aplicada.current = true;
    if (!esFija(activa)) { if (vistaDe(activa)) elegir(activa); else elegir(pestanas[0]); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vistas.data]);
  // «Todos» o «Míos» guardados por uno: se aplican apenas se saben las unidades de siempre (llegan con la primera carga).
  useEffect(() => {
    if (base && esFija(activa) && defectos.leer(activa)) elegir(activa);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base]);
  const actual: ConfigProd = { q: buscar, unidades: unidades ?? base ?? [], persona, vendedor, cliente, cerrados, ...(eventos ? { eventos: true } : {}), ...(beneficios ? { beneficios } : {}), ...(avanzar ? { avanzar: true } : {}), ...(conMensajes ? { mensajes: true } : {}), ...(soloSinBoceto ? { sin_boceto: true } : {}), modo, ...(Object.keys(limpiar(columnas)).length ? { columnas: limpiar(columnas) } : {}), ...(vacias ? { vacias: true } : {}), ...(orden !== ORDEN_BASE ? { orden } : {}), ...(agrupar ? { agrupar } : {}), ocultas };
  // «Todos» y «Míos» sin nada guardado: limpias; lista o tablero y colapsar las vacías son de este navegador; «Míos» según el perfil (mios) (no cuentan como cambio).
  const limpiaFija = (k: string): ConfigProd => ({ q: '', unidades: base ?? [], ...(k === 'mine' ? mios : { persona: '', vendedor: '' }), cerrados: false, modo, ...(vacias ? { vacias: true } : {}), ocultas: ocultasNavegador });
  // Los PDV en curso (algún producto sin entregar) que no se ven solo por la fecha de creación: se avisa, para que nada
  // abierto quede escondido sin saberlo.
  const fueraDeRango = useMemo(() => (v?.pdvs ?? []).filter((p) => !cumpleCreado(p.creado, columnas)
    && (p.articulos.length ? p.articulos.some((a) => !CERRADOS.includes(a.estado)) : !CERRADOS.includes(p.estado))).length, [v, columnas]);
  // Un producto con talles cuenta una vez.
  const articulos = filtrados.reduce((n, p) => n + cuantosProductos(p), 0);
  const soloLectura = v && !v.puede_editar;
  // Lo elegido que se ve (con los filtros de ahora): solo eso se cambia. Un PDV entero (todos sus artículos que se ven)
  // va también él, para sus campos propios (asignados, entrega real).
  const lote = useMemo(() => {
    const arts: string[] = [];
    const pdvs: string[] = [];
    let conAlgo = 0;
    let productos = 0;   // un producto con talles cuenta una vez, como en la barra de abajo
    for (const p of filtrados) {
      const suyos = p.articulos.filter((a) => elegidos.has(a.task_id));
      if (!suyos.length) continue;
      conAlgo++;
      productos += productosDe(p).filter((x) => (x.k === 'art' ? elegidos.has(x.a.task_id) && !(x.a.de && elegidos.has(x.a.de)) : x.talles.some((a) => elegidos.has(a.task_id)))).length;
      arts.push(...suyos.map((a) => a.task_id));
      if (suyos.length === p.articulos.length) pdvs.push(p.task_id);
    }
    return { arts, pdvs, conAlgo, productos };
  }, [filtrados, elegidos]);
  const conLote = !!v?.puede_editar && modo === 'lista';
  // Lo que volvió del servidor: los PDV cambiados, como quedaron.
  const aplicarLote = (pdvs: Pdv[]) => setV((cur) => cur && { ...cur, pdvs: cur.pdvs.map((p) => pdvs.find((x) => x.task_id === p.task_id) ?? p) });

  return (
    // En lista, como Pedidos y Tareas (list-fixed): la tabla ocupa el resto de la pantalla y se desplaza adentro, con las
    // barras (también la de los costados) siempre a la vista.
    <CrearOpcion.Provider value={puedeCrear ? crearOpcion : null}>
    <div className={`content prod-page${modo === 'lista' ? ' list-fixed' : ''}`}>
      <div className="page-head">
        {/* Cuántos PDV y artículos van solo en la barra de abajo, no repetidos acá (pedido de Rodrigo del 10/12/2026). */}
        <h1>Producción</h1>
        <div className="seg" role="group" aria-label="Vista">
          <button type="button" className={modo === 'lista' ? 'on' : ''} aria-pressed={modo === 'lista'} onClick={() => cambiarModo('lista')}><Icon name="table" size={14} />Tabla</button>
          <button type="button" className={modo === 'tablero' ? 'on' : ''} aria-pressed={modo === 'tablero'} onClick={() => cambiarModo('tablero')}><Icon name="board" size={14} />Tablero</button>
        </div>
        <BotonTraerPedidos onListo={cargar} />
      </div>
      <PestanasVistas tipo="produccion" vistas={vistas.data} pestanas={pestanas} guardarOrden={guardarOrden} activa={activa} onElegir={elegir}
        recargar={vistas.reload} actual={actual} igual={(a, b) => !base || normConfig(a) === normConfig({ ...b, unidades: b.unidades?.length ? b.unidades : base, ocultas: b.ocultas ?? ocultasNavegador })}
        limpiaFija={limpiaFija} defectos={defectos} total={v ? `${filtrados.length} PDV · ${articulos} artículos` : undefined} onActualizar={cargar} ayudaGuardar="Guarda la búsqueda, las unidades, a quién está asignado, el comercial, el cliente, si son solo eventos, los de Beneficios al personal, los listos para avanzar o los que tienen mensajes, la fecha de creación y la de entrega, los filtros por columna, las columnas que se ven, el orden, si se ven los entregados y si se ve en lista o tablero." />
      {/* La barra de filtros: unidad, la persona (vendedor), lo propio (asignado, cliente, pasadas de lo pactado), ver lo
          terminado y los filtros por columna. El buscador va a la derecha de la fila de abajo. */}
      <div className="toolbar">
        {/* El mismo desplegable de unidades (con sus logos) que en el resto del Hub; acá se guardan con el nombre de ClickUp. */}
        <UnidadFilter value={(unidades ?? []).map((u) => unidadDeTexto(u)).filter((k): k is UnidadKey => !!k)}
          onChange={(ks) => cambiarUnidades(UNIDADES_VISIBLES.filter((u) => ks.includes(unidadDeTexto(u.value) ?? '')).map((u) => u.value))} />
        <div className="bar-select">
          <Select value={claveElegida(meta, vendedor)} onChange={(e) => setVendedor(e.target.value)} aria-label="Comercial" title="El comercial: dueño del pedido (su propietario en Pedidos)" className={`input${vendedor ? ' on' : ''}`}>
            <option value="">Comercial: todos</option>
            {vendedor && !vendedores.some((x) => x.clave === claveElegida(meta, vendedor)) && <option value={claveElegida(meta, vendedor)}>{userOf(meta, claveElegida(meta, vendedor).replace(/^u/, ''))?.name ?? vendedor.replace(/^n:|^u/, '')}</option>}
            {vendedores.map((x) => <option key={x.clave} value={x.clave}><Vendedor p={x.p} />{x.clave === `u${meta.me.id}` ? ' (yo)' : ''}</option>)}
          </Select>
        </div>
        <div className="bar-select">
          <Select value={persona} onChange={(e) => cambiarPersona(e.target.value)} aria-label="Asignado a" title="Quien lo produce (la persona de Producción asignada al PDV o al artículo)" className={`input${persona ? ' on' : ''}`}>
            <option value="">Asignado: todos</option>
            {persona === 'yo' && !yo && <option value="yo">Mis pedidos</option>}
            {asignables.map((p) => <option key={p.clickup_id} value={p === yo ? 'yo' : String(p.clickup_id)}>{personaOpcion(p, p === yo ? ' (yo)' : '')}</option>)}
            <option value="nadie">Sin asignar</option>
          </Select>
        </div>
        <div className="bar-select">
          <Select value={cliente} onChange={(e) => setCliente(e.target.value)} aria-label="Cliente" className={`input${cliente ? ' on' : ''}`}>
            <option value="">Cliente: todos</option>
            {cliente && !clientes.includes(cliente) && <option value={cliente}>{cliente}</option>}
            {clientes.map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
        </div>
        <div className="bar-select">
          <Select value={beneficios} onChange={(e) => setBeneficios(e.target.value as '' | 'solo' | 'sin')} aria-label="Beneficios al personal" title="Los pedidos de quienes trabajan acá" className={`input${beneficios ? ' on' : ''}`}>
            <option value="">Beneficios: con los demás</option>
            <option value="solo">Solo beneficios</option>
            <option value="sin">Sin beneficios</option>
          </Select>
        </div>
        <ChipFiltro on={pasadas} onClick={() => setPasadas(!pasadas)}
          title="Los PDV con la entrega real (la de producción) después de la pactada (la del comercial)">Pasadas de lo pactado</ChipFiltro>
        <ChipFiltro on={eventos} onClick={() => setEventos(!eventos)}
          title="Solo los PDV de pedidos que son un evento">Solo eventos</ChipFiltro>
        {/* Los pedidos que el comercial pasó a «Listo para producción» y Producción todavía no avanzó (ningún producto se
            movió de «pdv»). Aparece si hay alguno (o si está prendido). */}
        {(avanzar || paraAvanzar > 0) && <ChipFiltro on={avanzar} onClick={() => setAvanzar(!avanzar)}
          title="Los pedidos que el comercial pasó a «Listo para producción» y que Producción todavía no avanzó: dejan de estar acá cuando un producto pasa a otro estado">Listos para avanzar{paraAvanzar ? ` (${paraAvanzar})` : ''}</ChipFiltro>}
        {/* Los de más discusión (Rodrigo 17/12/2026): solo los que tienen mensajes, los que más tienen primero. */}
        <ChipFiltro on={conMensajes} onClick={() => setConMensajes(!conMensajes)}
          title="Solo los PDV cuyo pedido tiene mensajes, los de más discusión primero">Con mensajes</ChipFiltro>
        {(soloSinBoceto || sinBocetos > 0) && <ChipFiltro on={soloSinBoceto} onClick={() => setSoloSinBoceto(!soloSinBoceto)}
          title="Los productos sin un boceto aprobado, en el estado que estén: falta, está para aprobar o ya están en el impresor y no se sabe">Sin boceto{sinBocetos ? ` (${sinBocetos})` : ''}</ChipFiltro>}
        {v && <FiltroCreado f={columnas} onChange={setColumnas} ctx={ctxFiltros} />}
        {v && <FiltroEntrega f={columnas} onChange={setColumnas} ctx={ctxFiltros} />}
        <ChipFiltro on={cerrados} onClick={() => setCerrados(!cerrados)}
          title="Suma todos los PDV entregados o anulados creados en el rango de «Creado»">Ver entregados</ChipFiltro>
        {v && <FiltrosActivos f={columnas} onChange={setColumnas} ctx={ctxFiltros} />}
      </div>
      {/* Los controles de vista, en su propia fila (como en Pedidos y Negocios); a la derecha, el buscador y qué se edita acá. */}
      <div className="toolbar vista">
        <label className="row small bar-label">Agrupar por
          <Select className={`input${agrupar ? ' on' : ''}`} style={{ width: 190 }} value={agrupar} onChange={(e) => setAgrupar(e.target.value as AgruparProd)} aria-label="Agrupar por">
            <option value="">{modo === 'tablero' ? 'Estado del PDV' : 'Sin agrupar'}</option>
            {AGRUPAR_PROD.filter(([k]) => !(modo === 'tablero' && k === 'etapa')).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Select>
        </label>
        {modo === 'lista' && <BotonColapsar abierto={algunoAbierto} onChange={(abrir) => cambiarColapsado(!abrir)} que="productos"
          title={algunoAbierto ? 'Ver solo los PDV, sin sus artículos' : 'Mostrar los artículos de cada PDV'} />}
        {modo === 'tablero' && <BotonVacias value={vacias} onChange={cambiarVacias} />}
        {modo === 'lista' && <ElegirColumnas columnas={COLUMNAS_PROD} ocultas={ocultas} onChange={cambiarOcultas} />}
        {/* El buscador, a la derecha, en la fila de los controles de vista (en la de filtros no entraba) (pedido de Rodrigo del 10/12/2026). */}
        <div className="search a-la-derecha"><Icon name="search" />
          <input className="input" placeholder="Buscar PDV, cliente o producto" value={buscar} onChange={(e) => setBuscar(e.target.value)} aria-label="Buscar" />
        </div>
      </div>
      {v && <AvisoUnidades v={v} unidades={unidades ?? []} />}
      {v && fueraDeRango > 0 && (
        <div className="aviso info small" style={{ marginBottom: 12 }}>
          {fueraDeRango === 1 ? 'Hay 1 PDV en curso creado' : `Hay ${fueraDeRango} PDV en curso creados`} fuera del rango de «Creado».{' '}
          <button type="button" className="link-btn" onClick={() => setColumnas({ ...columnas, creado: 'todo' })}>Ver todos</button>
        </div>
      )}
      {soloLectura && <div className="aviso info small" style={{ marginBottom: 12 }}>Ves la producción para saber cómo vienen los pedidos. La editan las usuarias con perfil Producción.</div>}
      {error && <div className="aviso warn small" style={{ marginBottom: 12 }}>{error}</div>}
      {!v && cargando && <Cargando texto="Cargando la producción…" />}
      {v && !filtrados.length && !cargando && (
        <div className="empty plain">{v.pdvs.length ? 'Ningún PDV con esos filtros.' : 'No hay PDV en producción para estas unidades. Si recién se instaló, la primera lectura de ClickUp tarda unas corridas (cada 10 minutos).'}</div>
      )}
      {v && filtrados.length > 0 && (modo === 'lista'
        ? <Lista lote={conLote ? { elegidos, marcar } : null} pdvs={filtrados} v={v} editar={editar} editarGrupo={editarGrupo} filtros={{ f: columnas, onChange: setColumnas, ctx: ctxFiltros }} orden={orden} onOrden={setOrden} ocultas={ocultas.join(',')} agrupar={agrupar} abierto={abiertoPdv} algunoAbierto={algunoAbierto} onAbrir={abrir} sel={preview}
            onToggle={(id) => setExcepciones((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; })}
            onTodos={(abrir) => cambiarColapsado(!abrir)} />
        : <Tablero pdvs={filtrados} v={v} editar={editar} editarGrupo={editarGrupo} onAbrir={abrir} sel={preview} vacias={vacias} agrupar={agrupar} />)}
      {v && conLote && lote.arts.length > 0 && <BarraLote v={v} arts={lote.arts} pdvs={lote.pdvs} nPdv={lote.conAlgo} nProductos={lote.productos} onLimpiar={() => setElegidos(new Set())} onCambio={aplicarLote} />}
      {pregunta && <VentanaBoceto p={pregunta} onCerrar={() => setPregunta(null)} />}
      {pisar && <VentanaPiezas p={pisar} onCerrar={() => setPisar(null)} />}
      {preview && <RecordPreview key={preview} type="order" id={preview} onClose={() => setPreview(null)} onChange={cargar} />}
    </div>
    </CrearOpcion.Provider>
  );
}

// Lo editado, en la fila, antes de que conteste ClickUp.
function aplicar(p: Pdv, taskId: string, campo: Campo, valor: unknown): Pdv {
  const v = campo === 'asignados' ? (valor as number[]) : valor === '' ? null : valor;
  // Reasignar el PDV pasa también sus artículos abiertos a las mismas personas (como hace el servidor).
  if (p.task_id === taskId && campo === 'asignados') {
    const ids = v as number[];
    const articulos = p.articulos.map((a) => (CERRADOS.includes(a.estado) ? a : { ...a, asignados: ids }));
    const todos = new Set([...ids, ...articulos.filter((a) => CERRADOS.includes(a.estado)).flatMap((a) => a.asignados)]);
    return { ...p, asignados: ids, articulos, asignados_todos: [...todos] };
  }
  if (p.task_id === taskId) return { ...p, [campo]: v };
  // Un artículo desglosado: va a sus piezas, y él queda con ese valor.
  if (p.articulos.some((a) => a.task_id === taskId && a.piezas)) {
    const van = new Set(piezasDe(p, taskId).map((a) => a.task_id));
    return { ...p, articulos: p.articulos.map((a) => (a.task_id === taskId ? { ...a, [campo]: v, varios: a.varios?.filter((c) => c !== campo) } : van.has(a.task_id) ? { ...a, [campo]: v } : a)) };
  }
  return { ...p, articulos: p.articulos.map((a) => (a.task_id === taskId ? { ...a, [campo]: v } : a)) };
}

function AvisoUnidades({ v, unidades }: { v: Vista; unidades: string[] }) {
  const fuera = unidades.filter((u) => !v.config.unidades.includes(u));
  if (v.config.replica_clickup === false || !fuera.length) return null;
  const nombre = (u: string) => UNIDADES.find((x) => x.value === u)?.label ?? u;
  return <div className="aviso info small" style={{ marginBottom: 12 }}>{fuera.map(nombre).join(', ')}: se ve{fuera.length > 1 ? 'n' : ''} acá, pero se sigue{fuera.length > 1 ? 'n' : ''} trabajando en ClickUp. Desde el CRM se edita{v.config.unidades.length > 1 ? 'n' : ''}: {v.config.unidades.map(nombre).join(', ') || 'ninguna'}.</div>;
}

// «Reportar un problema» (No conformidades, NoConformidades.tsx): la carga con el pedido y este artículo ya elegidos.
function BotonNc({ a, p }: { a: { task_id: string; nombre: string }; p: Pdv }) {
  const [abierto, setAbierto] = useState(false);
  const [nc, setNc] = useState<number | null>(null);
  return <>
    <button type="button" className="btn ghost xs" title="Reportar un problema (no conformidad)" aria-label={`Reportar un problema con ${a.nombre}`}
      onClick={(e) => { e.stopPropagation(); setAbierto(true); }}><Icon name="alert" size={14} /></button>
    {/* Fuera de la tabla (portal): el botón vive en las acciones de la fila, que se esconden al sacar el mouse. */}
    {(abierto || nc) && createPortal(<div onClick={(e) => e.stopPropagation()}>
      {abierto && <CargarNc recordId={p.record_id!} pedidoNombre={p.pedido ?? (p.npdv ? `PDV ${p.npdv}` : p.nombre)} taskId={a.task_id}
        onClose={() => setAbierto(false)} onListo={(n) => { setAbierto(false); setNc(n.id); }} />}
      {nc && <DetalleNc id={nc} onClose={() => setNc(null)} />}
    </div>, document.body)}
  </>;
}

function LinkClickup({ url, nombre, className = '' }: { url?: string | null; nombre: string; className?: string }) {
  if (!url) return null;
  return <a href={url} target="_blank" rel="noreferrer" className={`btn ghost xs ${className}`.trim()} title="Abrir en ClickUp" aria-label={`Abrir ${nombre} en ClickUp`}><Icon name="external" size={14} /></a>;
}

// Las columnas opcionales de la lista: por ahora, la fecha de creación del PDV.
// ---------- Gente ----------

function PersonaAvatar({ p, size = 'sm' }: { p: Persona; size?: 'sm' | 'xs' }) {
  return p.user_id ? <UserAvatar id={p.user_id} size={size} /> : <Avatar name={p.nombre} photo={p.foto} size={size} />;
}
const personaOpcion = (p: Persona, extra = '') => <><PersonaAvatar p={p} size="xs" />{p.nombre}{extra}</>;

// Quién lo tiene: las fotos una arriba de la otra y, si es una sola persona, su nombre. Con permiso, un clic abre la lista
// para sumar o sacar gente (se escribe en ClickUp).
// La lista ofrece a quienes tienen perfil Producción (pedido de Rodrigo del 17/11/2026) y a los que ya están asignados,
// para poder sacarlos. Si nadie de Producción tiene usuario de ClickUp, todos los de ClickUp, como antes. `nota`: lo que
// pasa al elegir (en el PDV: «también a sus artículos abiertos»).
function Asignados({ ids, personas, editable, onChange, label, nota }: { ids: number[]; personas: Persona[]; editable: boolean; onChange?: (ids: number[]) => void; label: string; nota?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', h);
    window.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); window.removeEventListener('keydown', k); };
  }, [open]);
  const quienes = ids.map((id) => personas.find((p) => p.clickup_id === id)).filter((p): p is Persona => !!p);
  const nombres = quienes.map((p) => p.nombre).join(', ');
  const hayProduccion = personas.some((p) => p.produccion);
  const elegibles = personas.filter((p) => !hayProduccion || p.produccion || ids.includes(p.clickup_id));
  const cara = (
    <span className="asignados">
      {quienes.length ? <span className="avatar-stack">{quienes.slice(0, 3).map((p) => <PersonaAvatar key={p.clickup_id} p={p} />)}</span> : <span className="muted small">Sin asignar</span>}
      {quienes.length === 1 && <span className="ellipsis small">{primerNombre(quienes[0].nombre)}</span>}
      {quienes.length > 3 && <span className="small muted">+{quienes.length - 3}</span>}
    </span>
  );
  if (!editable) return <span title={nombres || undefined}>{cara}</span>;
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button type="button" className="asignados-btn" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="true"
        aria-label={`${label}: ${nombres || 'sin asignar'}. Cambiar`} title={nombres || 'Asignar'}>{cara}</button>
      {open && (
        <div className="popover" style={{ top: 34, left: 0, minWidth: 220 }}>
          <div className="grp">Asignar a</div>
          {nota && <div className="opt small muted" style={{ cursor: 'default' }}>{nota}</div>}
          {elegibles.map((p) => (
            <label key={p.clickup_id} className="opt small">
              <input type="checkbox" checked={ids.includes(p.clickup_id)}
                onChange={(e) => onChange?.(e.target.checked ? [...ids, p.clickup_id] : ids.filter((x) => x !== p.clickup_id))} />
              <PersonaAvatar p={p} size="xs" />{p.nombre}
            </label>
          ))}
          {!elegibles.length && <div className="opt small muted">Todavía no hay nadie con perfil Producción en ClickUp.</div>}
        </div>
      )}
    </div>
  );
}
const primerNombre = (n: string) => n.split(' ')[0];
const NOTA_PDV = 'Pasa también a sus artículos abiertos.';
// En la fila del PDV: los que tienen algún artículo pero no el PDV («+ Sole en artículos»).
function OtrosEnArticulos({ p, personas }: { p: Pdv; personas: Persona[] }) {
  const otros = p.asignados_todos.filter((id) => !p.asignados.includes(id)).map((id) => personas.find((x) => x.clickup_id === id)).filter((x): x is Persona => !!x);
  if (!otros.length) return null;
  return <span className="small muted ellipsis" title={`También en artículos: ${otros.map((x) => x.nombre).join(', ')}`}>+ {otros.map((x) => primerNombre(x.nombre)).join(', ')} en artículos</span>;
}

// ---------- Celdas ----------

function EstadoPec({ estado, estados }: { estado: string; estados: Estado[] }) {
  return <EstadoClickup estado={estado} color={estados.find((x) => x.status === estado)?.color} />;
}

function EstadoCelda({ a, v, editable, onChange, aviso }: { aviso?: string; a: Articulo; v: Vista; editable: boolean; onChange: (s: string) => void }) {
  const actual = v.estados.find((x) => x.status === a.estado);
  const lista = opcionesEstado(v.estados, !!actual?.de_ventas);
  if (!editable) return <EstadoPec estado={a.estado} estados={v.estados} />;
  // El de ventas («Pedido confirmado»…) se ve, pero no se vuelve a elegir. Un estado que no está en la lista (la sacaron o
  // se sumó en ClickUp después de leerla) se ve igual, no el primero.
  const opciones = actual && !actual.de_ventas ? lista
    : <><option value={a.estado} disabled={!!actual}><EstadoClickup estado={a.estado} color={actual?.color} /></option>{lista}</>;
  // El desplegable también va pintado del color del estado, como en ClickUp.
  return <Select value={a.estado} onChange={(e) => onChange(e.target.value)} className="input sm st-select" style={estiloEstado(actual?.color)}
    aria-label={`Estado de ${a.nombre}`} aviso={aviso}>{opciones}</Select>;
}
// Los estados que elige Producción: sin los de ventas (los cambia ventas, en el pedido). Al producto que todavía espera a
// ventas tampoco se le ofrece «Listo para producción».
const cacheEstados = new WeakMap<Estado[], Map<boolean, ReactNode>>();
function opcionesEstado(estados: Estado[], espera = false) {
  const m = cacheEstados.get(estados) ?? new Map<boolean, ReactNode>();
  cacheEstados.set(estados, m);
  if (!m.has(espera)) m.set(espera, estados.filter((e) => seElige(e, espera)).map((e) => <option key={e.status} value={e.status}><EstadoClickup estado={e.status} color={e.color} /></option>));
  return m.get(espera);
}

// La fecha se ve como texto («mié 18/11»); con permiso, un clic abre el calendario y se guarda al elegir. Vacía se borra.
// Una fecha editable: la celda queda igual (sin campo del navegador que ensanche la columna) y el calendario del CRM se
// abre flotando (Fecha.tsx). Elegir un día lo guarda; «Quitar fecha» la borra.
// Cuántos días después de lo pactado quedó la entrega real. Nada si está en fecha o antes.
const diasEntre = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
export const pasada = (pactada: string | null | undefined, real: string | null | undefined) => (pactada && real && real > pactada ? diasEntre(pactada, real) : 0);
export function Corrida({ pactada, real }: { pactada: string | null; real: string | null }) {
  const n = pasada(pactada, real);
  if (!n) return null;
  return <span className="prod-corrida" title={`La entrega real es ${n} día${n === 1 ? '' : 's'} después de la pactada (${dia(pactada!)})`}>+{n} d</span>;
}

// `varias`: en un producto con talles, los talles tienen fechas distintas («Varias»); elegir una la pone en todos.
// `calculada`: la entrega real de un PDV con varios artículos (entregaPdv.ts): sale de ellos y no se cambia acá.
function FechaCelda({ valor, editable, onChange, label, alerta, varias, calculada, nota, aviso }: { valor: string | null; editable: boolean; onChange: (v: string) => void; label: string; alerta?: boolean; varias?: boolean; calculada?: boolean; nota?: string; aviso?: string }) {
  const texto = varias ? 'Varias' : dia(valor);
  if (calculada) return <span className={`fecha-calculada${alerta ? ' fecha-alerta' : ''}`} title="Se calcula sola: es la más alta de sus artículos. Cambiá la de cada artículo.">{texto || <span className="muted">—</span>}</span>;
  if (!editable) return <span className={alerta ? 'fecha-alerta' : undefined}>{texto || <span className="muted">—</span>}</span>;
  return (
    <SelectorFecha valor={valor} onElegir={onChange} className={`fecha-btn${alerta ? ' fecha-alerta' : ''}${texto ? '' : ' vacia'}`}
      label={`${label}: ${texto || 'sin fecha'}. Cambiar`} title={alerta ? 'Ya pasó y no está listo' : nota ?? 'Cambiar la fecha'} aviso={aviso}>
      <span>{texto || '—'}</span><Icon name="meeting" size={13} />
    </SelectorFecha>
  );
}

// Proveedor o impresor: una opción por empresa (las repetidas de ClickUp juntas) y las que no son empresas («STOCK»).
function opcionesDe(v: Vista, campo: 'proveedor' | 'impresor') {
  const ops = v.opciones.filter((o) => o.campo === campo);
  const vistas = new Set<number>();
  const lista: Array<{ value: string; label: string }> = [];
  for (const o of ops) {
    if (o.company_id) {
      if (vistas.has(o.company_id)) continue;
      vistas.add(o.company_id);
      lista.push({ value: o.option_id, label: o.empresa ?? o.nombre });
    } else lista.push({ value: o.option_id, label: o.nombre });
  }
  return lista.sort((a, b) => a.label.localeCompare(b.label, 'es'));
}
// El valor elegido, como se ve: el nombre de su empresa.
const etiquetaOpcion = (v: Vista, campo: 'proveedor' | 'impresor', id: string | null) => {
  if (!id) return null;
  const o = v.opciones.find((x) => x.campo === campo && x.option_id === id);
  return o ? { label: o.empresa ?? o.nombre, company: o.company_id } : { label: id, company: null };
};

// Agregar un proveedor o impresor a la lista desde el desplegable: devuelve el id de la opción (o null si no se pudo).
const CrearOpcion = createContext<((campo: 'proveedor' | 'impresor', nombre: string, companyId?: number) => Promise<string | null>) | null>(null);

function OpcionCelda({ v, campo, valor, editable, onChange, opciones, label, varios, aviso }: {
  v: Vista; aviso?: string; campo: 'proveedor' | 'impresor'; valor: string | null; editable: boolean; onChange: (x: string) => void; opciones: ReactNode; label: string;
  varios?: boolean;   // un producto con talles con valores distintos: «Varios»; elegir uno lo pone en todos los talles
}) {
  const crear = useContext(CrearOpcion);
  const onCrear = crear ? (nombre: string) => { crear(campo, nombre).then((id) => { if (id) onChange(id); }); } : undefined;
  // Si lo escrito no está en la lista, se ofrecen las empresas del Hub (también clientes) antes de agregar una nueva.
  const sug = crear ? { sugerir: sugerirEmpresas(campo), sugerirTitulo: 'Empresas del Hub', crearLabel: 'Agregar',
    onSugerencia: (x: Sugerencia, texto: string) => { crear(campo, texto, Number(x.id)).then((id) => { if (id) onChange(id); }); } } : {};
  if (varios) return editable
    ? <Select value={VARIOS} placeholder="Varios" onChange={(e) => onChange(e.target.value)} className="input sm" aria-label={label} aviso={aviso} onCrear={onCrear} {...sug}><option value="">—</option>{opciones}</Select>
    : <span className="prod-varios">Varios</span>;
  const et = etiquetaOpcion(v, campo, valor);
  if (!editable) {
    if (!et) return <span className="muted">—</span>;
    const nombre = <NombreProveedor>{et.label}</NombreProveedor>;
    return et.company ? <Link to={recordUrl('company', et.company)} className="ellipsis">{nombre}</Link> : <span className="ellipsis">{nombre}</span>;
  }
  // Si lo elegido es una opción repetida (la otra de la misma empresa), se muestra como la de la empresa.
  const o = valor ? v.opciones.find((x) => x.campo === campo && x.option_id === valor) : null;
  const visible = o?.company_id ? v.opciones.find((x) => x.campo === campo && x.company_id === o.company_id && opcionesDe(v, campo).some((y) => y.value === x.option_id))?.option_id ?? valor : valor;
  return (
    <Select value={visible ?? ''} onChange={(e) => onChange(e.target.value)} className="input sm" aria-label={label} placeholder="—" aviso={aviso} onCrear={onCrear} {...sug}>
      <option value="">—</option>
      {opciones}
    </Select>
  );
}

// ---------- Editar en lote ----------

// Una casilla que también muestra «algunos» (la del PDV o la de un producto con talles, con parte elegida).
function Casilla({ estado, label, onChange }: { estado: 'si' | 'no' | 'algo'; label: string; onChange: (on: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = estado === 'algo'; }, [estado]);
  return <input ref={ref} type="checkbox" className="prod-casilla" checked={estado === 'si'} aria-label={label} title={label}
    aria-checked={estado === 'algo' ? 'mixed' : estado === 'si'} onChange={() => onChange(estado !== 'si')} onClick={(e) => e.stopPropagation()} />;
}
const estadoCasilla = (ids: string[], elegidos: Set<string>): 'si' | 'no' | 'algo' => {
  const n = ids.filter((id) => elegidos.has(id)).length;
  return !n ? 'no' : n === ids.length ? 'si' : 'algo';
};

type CampoLote = 'estado' | 'asignados' | 'proveedor' | 'impresor' | 'fecha';
type FallaLote = { task_id: string; nombre: string | null; error: string };
const FECHAS_LOTE: Array<[Campo, string]> = [['entrega_real', 'Entrega real'], ['ingreso_proveedor', 'Ingreso del proveedor'], ['retiro_proveedor', 'Retiro del proveedor'],
  ['egreso_impresor', 'Egreso al impresor'], ['retiro_impresor', 'Retiro del impresor'], ['ingreso_impresor', 'Ingreso del impresor']];
const MODOS_ASIGNAR: Array<['sumar' | 'sacar' | 'reemplazar', string, string]> = [
  ['sumar', 'Sumar', 'Se suman a quienes ya tiene cada uno'], ['sacar', 'Sacar', 'Se sacan de cada uno, el resto queda'],
  ['reemplazar', 'Dejar solo a estas', 'Cada uno queda solo con las personas elegidas']];

// La barra de abajo con lo elegido (como la de ClickUp): cuántos y qué cambiarles. Cada cambio pasa por los mismos permisos
// y validaciones que de a uno; lo que no se pudo (otra unidad, un pedido anulado) se muestra con el
// motivo y el resto queda cambiado. La selección queda, para cambiar otro campo a los mismos.
function BarraLote({ v, arts, pdvs, nPdv, nProductos, onLimpiar, onCambio }: {
  v: Vista; arts: string[]; pdvs: string[]; nPdv: number; nProductos: number; onLimpiar: () => void; onCambio: (pdvs: Pdv[]) => void;
}) {
  const toast = useToast();
  const [abierto, setAbierto] = useState<CampoLote | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState<{ cambiados: number; fallas: FallaLote[] } | null>(null);
  const [pregunta, setPregunta] = useState<PreguntaDeBoceto | null>(null);
  const n = nProductos;
  const texto = `${n.toLocaleString('es-AR')} artículo${n === 1 ? '' : 's'}${nPdv > 1 ? ` de ${nPdv} PDV` : ''}`;
  // Esc suelta la selección (si no hay una ventana abierta).
  useEffect(() => {
    if (abierto || resultado || pregunta) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !(e.target as HTMLElement).closest('input, select, textarea, .popover, .select-pop')) onLimpiar(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [abierto, resultado, pregunta, onLimpiar]);
  const aplicar = async (campo: Campo, valor: unknown, nombre: string, modo?: string, boceto?: MarcaBoceto) => {
    if (enviando) return;
    // Una sola pregunta por el boceto: vale para los que la necesitan; los que ya lo tienen resuelto no cambian.
    if (campo === 'estado' && !boceto) {
      const suyos = v.pdvs.flatMap((p) => [...new Set(p.articulos.filter((a) => arts.includes(a.task_id)).flatMap((a) => (a.piezas ? piezasDe(p, a.task_id) : [a])))]);
      const motivo = quePreguntar(suyos, String(valor));
      const faltan = suyos.filter((a) => quePreguntar([a], String(valor))).length;
      if (motivo) {
        setAbierto(null);
        setPregunta({ motivo, texto: faltan === 1 ? suyos.find((a) => quePreguntar([a], String(valor)))!.nombre : `Un grupo de ${faltan} artículos`, estado: String(valor), responder: (b) => { if (b) aplicar(campo, valor, nombre, modo, b); } });
        return;
      }
    }
    setEnviando(true);
    try {
      // El PDV entero va también él en asignados y, si no tiene artículos, en entrega real (con artículos se calcula sola).
      const tareas = [...arts, ...(campo === 'asignados' || campo === 'entrega_real' ? pdvs : [])];
      let cambiados = 0;
      const fallas: FallaLote[] = [];
      for (let i = 0; i < tareas.length; i += 300) {
        const r = await http<{ cambiados: number; fallas: FallaLote[]; pdvs: Pdv[] }>('POST', '/produccion/lote',
          { tareas: tareas.slice(i, i + 300), campo, valor, modo, con_articulos: false, boceto });
        cambiados += r.cambiados;
        fallas.push(...r.fallas);
        onCambio(r.pdvs);
      }
      revisarFestejos();
      setAbierto(null);
      if (fallas.length) setResultado({ cambiados, fallas });
      else toast(`Listo: ${nombre} cambiado en ${texto}`);
    } catch (e) { toast((e as Error).message, true); } finally { setEnviando(false); }
  };
  const marcar = async (boceto: EligeBoceto | null) => {
    setEnviando(true);
    try {
      const r = await http<{ cambiados: number; fallas: FallaLote[]; pdvs: Pdv[] }>('POST', '/produccion/boceto', { tareas: arts, boceto });
      onCambio(r.pdvs);
      if (r.fallas.length) setResultado({ cambiados: r.cambiados, fallas: r.fallas });
      else toast(`Listo: boceto cambiado en ${texto}`);
    } catch (e) { toast((e as Error).message, true); } finally { setEnviando(false); }
  };
  const boton = (c: CampoLote, icono: string, label: string) => (
    <button type="button" className="btn sm ghost" onClick={() => setAbierto(c)} disabled={enviando}><Icon name={icono} size={14} />{label}</button>
  );
  return <>
    <div className="lote-barra" role="region" aria-label="Editar en lote">
      <span className="lote-n">
        <b>{texto}</b>
        <button type="button" className="btn ghost xs icon" onClick={onLimpiar} aria-label="Deseleccionar todo" title="Deseleccionar (Esc)"><Icon name="x" size={14} /></button>
      </span>
      {enviando ? <span className="small muted">Cambiando…</span> : <div className="lote-acciones">
        {boton('estado', 'board', 'Estado')}
        {boton('asignados', 'contact', 'Asignado')}
        {boton('proveedor', 'box', 'Proveedor')}
        {boton('impresor', 'printer', 'Impresor')}
        {boton('fecha', 'calendar', 'Fechas')}
        <button type="button" className="btn sm ghost" onClick={() => setPregunta({ motivo: 'marcar', texto: `Cómo está el boceto de ${texto}.`, responder: marcar })}><Icon name="image" size={14} />Boceto</button>
      </div>}
    </div>
    {abierto && <CambioLote campo={abierto} v={v} texto={texto} enviando={enviando} onCerrar={() => !enviando && setAbierto(null)} onAplicar={aplicar} />}
    {pregunta && <VentanaBoceto p={pregunta} onCerrar={() => setPregunta(null)} />}
    {resultado && (
      <Modal title={`${resultado.cambiados.toLocaleString('es-AR')} cambiados, ${resultado.fallas.length.toLocaleString('es-AR')} no`} onClose={() => setResultado(null)}
        footer={<button className="btn primary" onClick={() => setResultado(null)}>Entendido</button>}>
        <p className="muted small" style={{ margin: 0 }}>Estos quedaron como estaban (el resto sí se cambió):</p>
        <div className="stack" style={{ gap: 4, maxHeight: 360, overflow: 'auto' }}>
          {resultado.fallas.slice(0, 100).map((f) => <div key={f.task_id} className="small"><b>{f.nombre ?? f.task_id}</b>: {f.error}</div>)}
          {resultado.fallas.length > 100 && <div className="small muted">y {resultado.fallas.length - 100} más.</div>}
        </div>
      </Modal>
    )}
  </>;
}

// La ventana de cada botón de la barra: el valor nuevo y «Cambiar».
function CambioLote({ campo, v, texto, enviando, onCerrar, onAplicar }: {
  campo: CampoLote; v: Vista; texto: string; enviando: boolean; onCerrar: () => void; onAplicar: (campo: Campo, valor: unknown, nombre: string, modo?: string) => void;
}) {
  const crear = useContext(CrearOpcion);
  const estados = opcionesEstado(v.estados);
  const [valor, setValor] = useState<string | null>(null);
  const [fecha, setFecha] = useState<Campo>('entrega_real');
  const [modo, setModo] = useState<'sumar' | 'sacar' | 'reemplazar'>('sumar');
  const [personas, setPersonas] = useState<number[]>([]);
  const hayProduccion = v.personas.some((p) => p.produccion);
  const elegibles = v.personas.filter((p) => !hayProduccion || p.produccion || modo === 'sacar').sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  const deOpcion = campo === 'proveedor' || campo === 'impresor' ? campo : null;
  const titulo = { estado: 'Cambiar el estado', asignados: 'Cambiar quién lo tiene', proveedor: 'Cambiar el proveedor', impresor: 'Cambiar el impresor', fecha: 'Cambiar una fecha' }[campo];
  const listo = campo === 'asignados' ? personas.length > 0 || modo === 'reemplazar' : valor != null && (campo !== 'estado' || valor !== '');
  const enviar = () => {
    if (!listo) return;
    if (campo === 'asignados') onAplicar('asignados', personas, 'quién lo tiene', modo);
    else if (campo === 'fecha') onAplicar(fecha, valor || null, (FECHAS_LOTE.find(([k]) => k === fecha)?.[1] ?? 'la fecha').toLowerCase());
    else onAplicar(campo, valor, campo);
  };
  return (
    <Modal title={`${titulo} de ${texto}`} onClose={onCerrar} footer={<>
      <button className="btn" onClick={onCerrar} disabled={enviando}>Cancelar</button>
      <button className="btn primary" onClick={enviar} disabled={!listo || enviando}>{enviando ? 'Cambiando…' : `Cambiar en ${texto}`}</button>
    </>}>
      {campo === 'estado' && <label className="field">Estado nuevo
        <Select className="input" value={valor ?? ''} placeholder="Elegí un estado" onChange={(e) => setValor(e.target.value)} autoFocus>{estados}</Select>
      </label>}
      {deOpcion && <label className="field">{deOpcion === 'proveedor' ? 'Proveedor' : 'Impresor'}
        <Select className="input" value={valor ?? VARIOS} placeholder="Elegí uno" onChange={(e) => setValor(e.target.value)} autoFocus
          onCrear={crear ? (nombre) => { crear(deOpcion, nombre).then((id) => { if (id) setValor(id); }); } : undefined}
          sugerir={crear ? sugerirEmpresas(deOpcion) : undefined} sugerirTitulo="Empresas del Hub"
          onSugerencia={crear ? (x, texto) => { crear(deOpcion, texto, Number(x.id)).then((id) => { if (id) setValor(id); }); } : undefined}>
          <option value="">Sin {deOpcion} (se saca)</option>
          {opcionesDe(v, deOpcion).map((o) => <option key={o.value} value={o.value}><NombreProveedor>{o.label}</NombreProveedor></option>)}
        </Select>
      </label>}
      {campo === 'fecha' && <>
        <label className="field">Qué fecha
          <Select className="input" value={fecha} onChange={(e) => setFecha(e.target.value as Campo)}>
            {FECHAS_LOTE.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Select>
        </label>
        <div className="field">Día
          <SelectorFecha valor={valor || null} onElegir={setValor} label={`Día: ${valor ? dia(valor) : 'sin elegir'}. Elegir`} className="input lote-fecha">
            <span>{valor ? dia(valor) : valor === '' ? 'Sin fecha (se borra)' : 'Elegí el día'}</span><Icon name="meeting" size={14} />
          </SelectorFecha>
        </div>
        {fecha === 'entrega_real' && <p className="muted small" style={{ margin: 0 }}>La del PDV se calcula sola: queda la más alta de sus artículos. También cambia la «Fecha real de entrega» de cada pedido y le avisa al comercial y su back office.</p>}
      </>}
      {campo === 'asignados' && <>
        <div className="seg" role="group" aria-label="Cómo">
          {MODOS_ASIGNAR.map(([k, l, t]) => <button key={k} type="button" className={modo === k ? 'on' : ''} aria-pressed={modo === k} title={t} onClick={() => setModo(k)}>{l}</button>)}
        </div>
        <p className="muted small" style={{ margin: 0 }}>{MODOS_ASIGNAR.find(([k]) => k === modo)![2]}{modo === 'reemplazar' && !personas.length ? ': sin nadie, quedan sin asignar.' : '.'}</p>
        <div className="stack lote-personas">
          {elegibles.map((p) => (
            <label key={p.clickup_id} className="row small" style={{ gap: 8 }}>
              <input type="checkbox" checked={personas.includes(p.clickup_id)}
                onChange={(e) => setPersonas(e.target.checked ? [...personas, p.clickup_id] : personas.filter((x) => x !== p.clickup_id))} />
              <PersonaAvatar p={p} size="xs" />{p.nombre}
            </label>
          ))}
          {!elegibles.length && <div className="small muted">Todavía no hay nadie con perfil Producción.</div>}
        </div>
      </>}
    </Modal>
  );
}

// ---------- Lista: el PDV y abajo sus artículos ----------

// La flecha de abrir y cerrar, como en ClickUp: para abajo si está abierto, para la derecha si está cerrado.
export const Flecha = ({ abierto }: { abierto: boolean }) => <span className={`flecha${abierto ? '' : ' cerrada'}`}><Icon name="down" size={14} /></span>;

// El grupo de un PDV según cómo se agrupa: la clave, cómo se muestra y el orden de los grupos.
function grupoDe(meta: Meta, p: Pdv, agrupar: AgruparProd): { k: string; label: ReactNode; orden: string } {
  if (agrupar === 'unidad') {
    const u = unidadDeTexto(p.unidad);
    return u ? { k: u, label: <UnidadBadge k={u} />, orden: String(['shop', 'corporate', 'noestres'].indexOf(u)) } : { k: '', label: 'Sin unidad', orden: '9' };
  }
  if (agrupar === 'vendedor') {
    const nombre = usuarioVendedor(meta, p)?.name ?? p.vendedor;
    return nombre ? { k: claveVendedor(meta, p), label: <Vendedor p={p} />, orden: normNombre(nombre) } : { k: '', label: 'Sin comercial', orden: '\uffff' };
  }
  if (agrupar === 'cliente') return p.cliente ? { k: p.cliente, label: p.cliente, orden: normNombre(p.cliente) } : { k: '', label: 'Sin cliente', orden: '\uffff' };
  // Estado del PDV: el de la etapa del pedido, en el orden de las etapas.
  const etapas = propOf(meta, 'order', 'hs_pipeline_stage')?.options ?? [];
  if (!p.etapa) return { k: SIN_ETAPA, label: 'Sin arrancar', orden: '000' };
  const i = etapas.findIndex((o) => o.value === p.etapa);
  return { k: p.etapa, label: <EtapaPedido sobria value={p.etapa} label={formatValue(meta, 'order', 'hs_pipeline_stage', p.etapa)} />, orden: String(i < 0 ? 999 : i + 1).padStart(3, '0') };
}
type GrupoProd = { k: string; label: ReactNode; orden: string; pdvs: Pdv[] };
function agruparPdvs(meta: Meta, pdvs: Pdv[], agrupar: AgruparProd) {
  if (agrupar === 'familia' || agrupar === 'subfamilia') return agruparPorProducto(pdvs, agrupar);
  const m = new Map<string, GrupoProd>();
  for (const p of pdvs) {
    const g = grupoDe(meta, p, agrupar);
    const x = m.get(g.k) ?? { ...g, pdvs: [] };
    x.pdvs.push(p); m.set(g.k, x);
  }
  return [...m.values()].sort((a, b) => a.orden.localeCompare(b.orden, 'es'));
}
// Por familia o subfamilia (del nombre de cada producto, iconosProducto.ts): un PDV con productos de varias va en cada una,
// con los productos de esa (como el filtro). Los grupos, en el orden de los filtros; un PDV sin productos, al final.
function agruparPorProducto(pdvs: Pdv[], agrupar: 'familia' | 'subfamilia') {
  const claves = agrupar === 'familia' ? FAMILIAS : SUBFAMILIAS.map((s) => s.tipo);
  const grupo = (k: string): GrupoProd => {
    const i = claves.indexOf(k);
    const orden = String(i < 0 ? 999 : i).padStart(3, '0');
    if (!k) return { k, label: 'Sin productos', orden: '999', pdvs: [] };
    if (agrupar === 'familia') return { k, label: k, orden, pdvs: [] };
    const familia = SUBFAMILIAS.find((s) => s.tipo === k)?.familia;
    return { k, label: <>{k}{familia && familia !== k && <span className="muted"> · {familia}</span>}</>, orden, pdvs: [] };
  };
  const m = new Map<string, GrupoProd>();
  for (const p of pdvs) {
    const por = new Map<string, Articulo[]>();
    for (const a of p.articulos) {
      const s = subcategoriaDe(a.nombre);
      const k = agrupar === 'familia' ? s.familia : s.tipo;
      por.set(k, [...(por.get(k) ?? []), a]);
    }
    if (!por.size) por.set('', []);
    for (const [k, arts] of por) {
      const g = m.get(k) ?? grupo(k);
      // Si todos sus productos son de este grupo, el mismo PDV (las filas y tarjetas no se vuelven a dibujar).
      g.pdvs.push(arts.length === p.articulos.length ? p : { ...p, articulos: arts, articulos_pdv: p.articulos_pdv ?? p.articulos });
      m.set(k, g);
    }
  }
  return [...m.values()].sort((a, b) => a.orden.localeCompare(b.orden));
}

type EditarGrupo = (p: Pdv, tareas: string[], c: Campo, valor: unknown) => void;
type Lote = { elegidos: Set<string>; marcar: (ids: string[], on: boolean) => void };
function Lista({ lote, pdvs, v, editar, editarGrupo, abierto, algunoAbierto, onToggle, onTodos, onAbrir, sel, filtros, orden, onOrden, ocultas, agrupar }: {
  lote: Lote | null;
  filtros: { f: FiltrosCol; onChange: (f: FiltrosCol) => void; ctx: CtxFiltros }; orden: Orden; onOrden: (o: Orden) => void; ocultas: string; agrupar: AgruparProd;
  pdvs: Pdv[]; v: Vista; editar: (p: Pdv, task: string, c: Campo, valor: unknown) => Promise<void> | void; editarGrupo: EditarGrupo; abierto: (id: string) => boolean; algunoAbierto: boolean; onToggle: (id: string) => void; onTodos: (abrir: boolean) => void; onAbrir: (p: Pdv) => void; sel: number | null;
}) {
  const provs = useMemo(() => opcionesDe(v, 'proveedor').map((o) => <option key={o.value} value={o.value}><NombreProveedor>{o.label}</NombreProveedor></option>), [v.opciones]);   // eslint-disable-line react-hooks/exhaustive-deps
  const imps = useMemo(() => opcionesDe(v, 'impresor').map((o) => <option key={o.value} value={o.value}><NombreProveedor>{o.label}</NombreProveedor></option>), [v.opciones]);    // eslint-disable-line react-hooks/exhaustive-deps
  const { meta } = useMeta();
  const ver = verCol(ocultas);
  const nCols = 2 + (lote ? 1 : 0) + COLUMNAS_PROD.filter(([k]) => ver(k)).length;   // la casilla, «PDV / artículo», las que se ven y ClickUp
  // Los elegidos de cada PDV, como texto: así cada PDV se vuelve a dibujar solo si cambia lo suyo.
  const marcados = (p: Pdv) => (lote ? p.articulos.filter((a) => lote.elegidos.has(a.task_id)).map((a) => a.task_id).join(',') : '');
  const todas = pdvs.flatMap((p) => p.articulos.map((a) => a.task_id));
  const nElegidas = lote ? todas.filter((id) => lote.elegidos.has(id)).length : 0;
  // Los grupos cerrados (mientras se está en la pantalla).
  const [cerradosG, setCerradosG] = useState<Set<string>>(new Set());
  const grupos = useMemo(() => (agrupar === 'estado_producto' ? gruposPorEstado(v, pdvs) : agrupar ? agruparPdvs(meta, pdvs, agrupar) : []), [meta, v, pdvs, agrupar]);
  const fila = (p: Pdv) => <GrupoPdv key={p.task_id} marcados={lote ? marcados(p) : null} marcar={lote?.marcar} p={p} v={v} editar={editar} editarGrupo={editarGrupo} abierto={abierto(p.task_id)} onToggle={onToggle} provs={provs} imps={imps} onAbrir={onAbrir} elegido={!!p.record_id && p.record_id === sel} ocultas={ocultas} />;
  // El embudo de cada columna (ProduccionFiltros.tsx).
  // En un encabezado que ordena, el clic en el embudo (y en su ventana, que sube por React) no cambia el orden.
  const fil = (c: ColFiltro) => <span onClick={(e) => e.stopPropagation()}><FiltroEncabezado col={c} f={filtros.f} onChange={filtros.onChange} ctx={filtros.ctx} /></span>;
  const flecha = (on: boolean, asc: boolean) => on && <span className="sort-ind">{asc ? '▲' : '▼'}</span>;
  return (
    // Las acciones de cada artículo van sobre la celda vacía de «Creado», al lado del nombre. Con la tabla corrida al costado
    // (o sin esa columna) taparían otro dato: ahí van sobre el final del nombre (.prod-art-acc en styles.css).
    <div className="table-wrap prod-wrap" onScroll={(e) => { if (e.target === e.currentTarget) e.currentTarget.toggleAttribute('data-corrida', e.currentTarget.scrollLeft > 2); }}>
      <table className={`grid prod-grid${lote ? ' con-lote' : ''}${ver('creado') ? ' con-creado' : ''}`}>
        <thead>
          <tr>
            {lote && <th className="nosort prod-check"><Casilla estado={!nElegidas ? 'no' : nElegidas === todas.length ? 'si' : 'algo'} label="Elegir todos los artículos que se ven"
              onChange={(on) => lote.marcar(todas, on)} /></th>}
            <th className="nosort prod-nombre">
              <button type="button" className="btn ghost xs" onClick={() => onTodos(!algunoAbierto)} aria-expanded={algunoAbierto} aria-label={`${verboColapsar(algunoAbierto)} todos`} title={`${verboColapsar(algunoAbierto)} todos`}>
                <Flecha abierto={algunoAbierto} /></button>
              PDV / artículo</th>
            {ver('creado') && <th className="prod-creado-th" onClick={() => onOrden(orden === 'creado_desc' ? 'creado_asc' : 'creado_desc')}
              aria-sort={orden === 'creado_desc' ? 'descending' : orden === 'creado_asc' ? 'ascending' : 'none'}
              title="Fecha de creación del PDV: la del pedido de venta en Finnegans (o el alta en ClickUp, si todavía no la tiene). Clic para ordenar.">
              <span className="th-f">Creado{flecha(orden !== 'entrega', orden === 'creado_asc')}{fil('creado')}</span></th>}
            {ver('estado') && <th className="nosort"><span className="th-f">Estado{fil('estado')}</span></th>}
            {ver('asignado') && <th className="nosort">Asignado</th>}
            {ver('cantidad') && <th className="nosort numcol"><span className="th-f">Cantidad{fil('cantidad')}</span></th>}
            {ver('pactada') && <th className="nosort" title="La fecha de entrega que puso el comercial en el pedido de Finnegans">Pactada</th>}
            {ver('real') && <th onClick={() => onOrden('entrega')} aria-sort={orden === 'entrega' ? 'ascending' : 'none'} title="La fecha de producción: ENTREGAS (FECHA REAL) en ClickUp. Clic para ordenar por fecha de entrega.">
              <span className="th-f">Real{flecha(orden === 'entrega', true)}{fil('entrega_real')}</span></th>}
            {ver('oc') && <th className="nosort" title="La orden de compra al proveedor en Finnegans (clic para abrirla)">OC</th>}
            {ver('proveedor') && <th className="nosort"><span className="th-f">Proveedor{fil('proveedor')}</span></th>}
            {ver('impresor') && <th className="nosort"><span className="th-f">Impresor{fil('impresor')}</span></th>}
            {ver('ingreso_proveedor') && <th className="nosort" title="Llega del proveedor"><span className="th-f">Ingreso prov.{fil('ingreso_proveedor')}</span></th>}
            {ver('retiro_proveedor') && <th className="nosort" title="Se retira del proveedor"><span className="th-f">Retiro prov.{fil('retiro_proveedor')}</span></th>}
            {ver('egreso_impresor') && <th className="nosort" title="Va al impresor"><span className="th-f">Egreso imp.{fil('egreso_impresor')}</span></th>}
            {ver('retiro_impresor') && <th className="nosort" title="Se retira del impresor"><span className="th-f">Retiro imp.{fil('retiro_impresor')}</span></th>}
            {ver('ingreso_impresor') && <th className="nosort" title="Lo trae el impresor al depósito (en vez de ir a retirarlo)"><span className="th-f">Ingreso imp.{fil('ingreso_impresor')}</span></th>}
            <th className="nosort" aria-label="ClickUp" />
          </tr>
        </thead>
        <tbody>
          {!agrupar ? pdvs.map(fila) : grupos.map((g) => {
            const abiertoG = !cerradosG.has(g.k);
            const art = g.pdvs.reduce((n, p) => n + cuantosProductos(p), 0);
            return (
              <Fragment key={`g-${g.k}`}>
                <tr className="prod-grupo">
                  {lote && <td className="prod-check" />}
                  <td colSpan={nCols - (lote ? 1 : 0)}>
                    <button type="button" className="btn ghost xs" aria-expanded={abiertoG} aria-label={`${verboColapsar(abiertoG)} el grupo`} title={`${verboColapsar(abiertoG)} el grupo`}
                      onClick={() => setCerradosG((x) => { const n = new Set(x); if (n.has(g.k)) n.delete(g.k); else n.add(g.k); return n; })}><Flecha abierto={abiertoG} /></button>
                    <span className="prod-grupo-t">{g.label}</span>
                    <span className="small muted">{g.pdvs.length} PDV · {art} artículos</span>
                  </td>
                </tr>
                {abiertoG && g.pdvs.map(fila)}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const GrupoPdv = memo(function GrupoPdv({ marcados, marcar, p, v, editar, editarGrupo, abierto, onToggle, provs, imps, onAbrir, elegido, ocultas }: {
  marcados: string | null; marcar?: Lote['marcar']; p: Pdv; v: Vista; editar: (p: Pdv, task: string, c: Campo, valor: unknown) => Promise<void> | void; editarGrupo: EditarGrupo; abierto: boolean; onToggle: (id: string) => void; provs: ReactNode; imps: ReactNode;
  onAbrir: (p: Pdv) => void; elegido: boolean; ocultas: string;
}) {
  const ver = verCol(ocultas);
  const nArt = DEL_ARTICULO.filter(ver).length;   // las columnas del artículo, juntas en la fila del PDV
  const clic = p.record_id ? (e: React.MouseEvent) => { if (!clicAdentro(e)) onAbrir(p); } : undefined;
  const cls = `${p.record_id ? ' abre' : ''}${elegido ? ' sel' : ''}`;
  const { meta } = useMeta();
  const ed = v.puede_editar && p.editable;
  const etapa = p.etapa ? formatValue(meta, 'order', 'hs_pipeline_stage', p.etapa, { unidad_de_negocio: p.unidad }) : '';
  const listo = p.total > 0 && p.listos >= p.total;
  const atrasado = (f: string | null) => !!f && f < hoyIso() && !listo;
  const pactada = p.entrega_prometida ? p.entrega_prometida.slice(0, 10) : null;
  const productos = productosDe(p);
  // Los productos con talles abiertos (su rama con cada talle), mientras se está en la pantalla. Arrancan cerrados.
  const [talles, setTalles] = useState<Set<string>>(new Set());
  const alternarTalles = (k: string) => setTalles((x) => { const n = new Set(x); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  // Los artículos con subartículos plegados (Rodrigo 17/12/2026: «que se puedan colapsar, como el PDV con sus artículos»).
  // Arrancan abiertos, mientras se está en la pantalla.
  const [plegados, setPlegados] = useState<Set<string>>(new Set());
  const alternarPlegado = (k: string) => setPlegados((x) => { const n = new Set(x); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  // Las casillas de editar en lote (null: no se edita en lote). La del PDV elige todos sus artículos que se ven.
  const mios = marcados == null ? null : new Set(marcados ? marcados.split(',') : []);
  const casilla = (ids: string[], label: string) => mios && marcar
    ? <td className="prod-check"><Casilla estado={estadoCasilla(ids, mios)} label={label} onChange={(on) => marcar(ids, on)} /></td> : null;
  const todosIds = p.articulos.map((a) => a.task_id);
  return (
    <>
      <tr className={`prod-pdv${cls}${mios?.size ? ' lote' : ''}`} onClick={clic} title={p.record_id ? `Ver el pedido del PDV ${p.npdv}` : undefined}>
        {mios && (todosIds.length ? casilla(todosIds, `Elegir los artículos del PDV ${p.npdv}`) : <td className="prod-check" />)}
        <td className="prod-nombre">
          <div className="row" style={{ gap: 6, minWidth: 0 }}>
            <button type="button" className="btn ghost xs" onClick={() => onToggle(p.task_id)} aria-expanded={abierto} aria-label={`${verboColapsar(abierto)} PDV ${p.npdv}`} title={`${verboColapsar(abierto)} los artículos`}>
              <Flecha abierto={abierto} /></button>
            <Icon name="order" size={15} />
            <div className="prod-pdv-t">
              {/* Las marcas («★ Evento», chat interno) van fuera del texto que se corta: con un cliente de nombre largo
                  se cortaba el nombre y la marca quedaba tapada por los «…» (16/12/2026). */}
              {/* Dos renglones (Rodrigo 17/12/2026): arriba quién es (solo el número, la columna ya dice «PDV / artículo»,
                  y el cliente); abajo el comercial y las marcas. El número no se corta nunca: se cortan el cliente y,
                  abajo, el comercial; las marcas van siempre enteras, fuera del texto que se corta. */}
              <div className="prod-pdv-linea">
                <span className="prod-pdv-num">
                  {unidadDeTexto(p.unidad) && <UnidadBadge k={unidadDeTexto(p.unidad)!} compact />}
                  {p.record_id ? <Link to={recordUrl('order', p.record_id)} title={`PDV ${p.npdv}`}><b>{p.npdv}</b></Link> : <b title={`PDV ${p.npdv}`}>{p.npdv}</b>}
                </span>
                <span className="ellipsis prod-pdv-cliente muted" title={p.cliente ?? undefined}>· {p.cliente ?? 'Sin cliente'}</span>
              </div>
              <div className="prod-pdv-linea prod-pdv-meta">
                {/* La unidad la dice el ícono de arriba (Rodrigo 22/12/2026: «sino está dos veces»); con palabras, solo una sin ícono. */}
                <span className="small muted ellipsis">
                  <Vendedor p={p} />
                  {p.unidad && !unidadDeTexto(p.unidad) && `${p.owner_id || p.vendedor ? ' · ' : ''}${UNIDADES.find((u) => u.value === p.unidad)?.label ?? p.unidad}`}
                  {p.etiquetas.map((t) => <span key={t} className="tag" style={{ marginLeft: 6, height: 18 }}>{t}</span>)}
                </span>
                {p.para_avanzar && <ChipAvanzar desde={p.listo_desde} />}{p.evento && <ChipEvento />}{p.beneficio && <ChipBeneficio />}<ChipNps nps={p.nps} /><ChipMensajes m={p.mensajes} /><IconoBocetoPdv p={p} puede={ed} /><ChipInterno recordId={p.record_id} /><ChipBultosPdv t={p.bultos} /><ChipFotosReales fotos={p.fotos_reales} />
              </div>
            </div>
          </div>
        </td>
        {ver('creado') && <td className="prod-creado" title={p.creado ? `Creado el ${dia(p.creado)}: fecha del pedido de venta en Finnegans` : undefined}>{p.creado ? fechaCreado(p.creado) : <span className="muted">—</span>}</td>}
        {ver('estado') && <td>
          <div className="row" style={{ gap: 6 }}>
            {/* Es más para ventas: se lee, pero sin color, para no competir con los estados de los productos (Rodrigo 22/12/2026). */}
            {etapa ? <EtapaPedido sobria value={p.etapa} label={etapa} /> : <span className="muted small">Sin arrancar</span>}
            {p.total > 0 && <span className={`prod-avance${listo ? ' ok' : ''}`} title={`${p.listos} de ${p.total} artículos listos`}>{p.listos}/{p.total}</span>}
          </div>
        </td>}
        {/* Quién tiene el PDV (editable ahí mismo); si algún artículo lo tiene otra persona, se aclara al lado. */}
        {ver('asignado') && <td>{v.puede_editar ? <span className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
          <Asignados ids={p.asignados} personas={v.personas} editable label={`PDV ${p.npdv}`} nota={NOTA_PDV} onChange={(ids) => editar(p, p.task_id, 'asignados', ids)} />
          <OtrosEnArticulos p={p} personas={v.personas} />
        </span> : <Asignados ids={p.asignados_todos} personas={v.personas} editable={false} label={`PDV ${p.npdv}`} />}</td>}
        {ver('cantidad') && <td className="numcell muted">{cuantosProductos(p) > 1 ? `${cuantosProductos(p)} art.` : ''}</td>}
        {ver('pactada') && <td className="prod-pactada" title="Entrega pactada: la que puso el comercial en Finnegans">{pactada ? dia(pactada) : <span className="muted">—</span>}</td>}
        {ver('real') && <td><span className="prod-real"><FechaCelda valor={p.entrega_real} editable={ed} label={`Entrega real del PDV ${p.npdv}`} alerta={atrasado(p.entrega_real)} calculada={p.entrega_editable === false} onChange={(x) => editar(p, p.task_id, 'entrega_real', x)} /><Corrida pactada={pactada} real={p.entrega_real} /></span></td>}
        {/* Las OC del pedido que no tiene ningún producto. */}
        {ver('oc') && <td><OcLinks ocs={p.ocs_libres} /></td>}
        {nArt > 0 && <td colSpan={nArt} className="small muted">
          {!ed && !p.editable && <span>Se trabaja en ClickUp</span>}
        </td>}
        <td><LinkClickup url={p.url} nombre={`PDV ${p.npdv}`} className="prod-al-pasar" /></td>
      </tr>
      {abierto && productos.map((x, i) => (x.k === 'art'
        ? (x.a.de && plegados.has(x.a.de) ? null
          : <FilaArticulo key={x.a.task_id} casilla={casilla(x.a.piezas ? [x.a.task_id, ...p.articulos.filter((a) => a.de === x.a.task_id).map((a) => a.task_id)] : [x.a.task_id], `Elegir ${x.a.nombre}${x.a.piezas ? ' (todas sus piezas)' : ''}`)} marcada={!!mios?.has(x.a.task_id)} a={x.a} p={p} v={v} ed={ed} editar={editar} provs={provs} imps={imps} listo={listo} clic={clic} cls={cls} ocultas={ocultas}
            plegado={x.a.piezas ? plegados.has(x.a.task_id) : undefined} onPlegar={() => alternarPlegado(x.a.task_id)}
            ultimoSub={!!x.a.de && (() => { const sig = productos[i + 1]; return !sig || sig.k !== 'art' || sig.a.de !== x.a.de; })()} />)
        : <Fragment key={`g-${x.clave}`}>
          <FilaGrupoTalles casilla={casilla(x.talles.map((a) => a.task_id), `Elegir ${x.nombre} (todos sus talles)`)} marcada={x.talles.some((a) => mios?.has(a.task_id))} g={x} p={p} v={v} ed={ed} editarGrupo={editarGrupo} provs={provs} imps={imps} listo={listo} clic={clic} cls={cls} ocultas={ocultas}
            abierto={talles.has(x.clave)} onToggle={() => alternarTalles(x.clave)} />
          {talles.has(x.clave) && x.talles.map((a) => (
            <FilaArticulo key={a.task_id} casilla={casilla([a.task_id], `Elegir el talle ${a.talle ?? ''} de ${x.nombre}`)} marcada={!!mios?.has(a.task_id)} a={a} p={p} v={v} ed={ed} editar={editar} provs={provs} imps={imps} listo={listo} clic={clic} cls={cls} ocultas={ocultas} enGrupo />
          ))}
        </Fragment>))}
      {abierto && !p.articulos.length && <tr className="prod-art">{mios && <td className="prod-check" />}<td colSpan={2 + COLUMNAS_PROD.filter(([k]) => ver(k)).length} className="small muted prod-vacio">Sin artículos abiertos.</td></tr>}
    </>
  );
});

// `enGrupo`: un talle de un producto con talles, en su rama: el talle grande y el nombre en gris (el producto ya lo dice
// arriba); sin los avisos del producto, que van en el renglón del producto.
// `plegado`/`onPlegar`: el artículo tiene subartículos y se pueden plegar; `ultimoSub`: el último subartículo de su artículo
// (la línea que baja del artículo termina ahí).
function FilaArticulo({ casilla, marcada, a, p, v, ed, editar, provs, imps, listo, clic, cls, ocultas, enGrupo, plegado, onPlegar, ultimoSub }: {
  casilla?: ReactNode; marcada?: boolean; a: Articulo; p: Pdv; v: Vista; ed: boolean; editar: (p: Pdv, task: string, c: Campo, valor: unknown) => Promise<void> | void; provs: ReactNode; imps: ReactNode; listo: boolean;
  clic?: (e: React.MouseEvent) => void; cls: string; ocultas: string; enGrupo?: boolean; plegado?: boolean; onPlegar?: () => void; ultimoSub?: boolean;
}) {
  const ver = verCol(ocultas);
  const set = (c: Campo) => (x: unknown) => editar(p, a.task_id, c, x);
  const artListo = ['listo para entergar', 'entregados'].includes(a.estado);
  const atras = (f: string | null) => !!f && f < hoyIso() && !artListo && !listo;
  // Desglosado: en gris, el resumen de sus piezas.
  const nota = a.piezas ? NOTA_PIEZAS : undefined;
  const aviso = a.piezas ? `Cambia ${cuantasPiezas(piezasDe(p, a.task_id).length)}` : undefined;
  const varios = (c: string) => !!a.varios?.includes(c);
  return (
    <tr className={`prod-art${a.piezas ? ' prod-art-resumen' : ''}${enGrupo ? ' prod-art-talle' : ''}${a.de ? ' prod-art-sub' : a.kit ? ' prod-art-pieza' : ''}${plegado !== undefined ? ' prod-art-con-sub' : ''}${ultimoSub ? ' ultimo-sub' : ''}${CERRADOS.includes(a.estado) ? ' cerrado' : ''}${marcada ? ' lote' : ''}${cls}`} onClick={clic}>
      {casilla}
      <td className="prod-nombre">{enGrupo
        ? <div className="prod-art-t"><span className="prod-talle grande" title={`Talle ${a.talle}`}>{a.talle}</span><span className="ellipsis muted small" title={a.nombre}>{a.nombre}</span>
          <AccionesArticulo a={a} p={p} v={v} ed={ed} editar={editar} enGrupo /></div>
        : <div className="prod-art-t">
          {plegado !== undefined && <button type="button" className="btn ghost xs prod-sub-btn" onClick={(e) => { e.stopPropagation(); onPlegar?.(); }} aria-expanded={!plegado}
            aria-label={`${verboColapsar(!plegado)} los subartículos de ${a.nombre}`} title={`${verboColapsar(!plegado)} los subartículos`}><Flecha abierto={!plegado} /></button>}
          <FotoProducto url={a.foto} nombre={a.nombre} original={!a.kit} cambiar={ed ? (f) => editar(p, a.task_id, 'pieza_foto', f) : undefined} />
          {/* El nombre con todo el ancho y, abajo, los avisos (logo, costo del logo, notas): antes iban al lado y lo tapaban. */}
          <div className="prod-art-txt"><span className="ellipsis" title={a.nombre}>{a.nombre}</span>
            {/* Abajo, solo lo que informa. Lo que se acciona va a la derecha del nombre y aparece al pasar el mouse. */}
            <div className="prod-art-linea2"><AccionesArticulo a={a} p={p} v={v} ed={ed} editar={editar} /><QuitadoFin a={a} puede={ed} resolver={(x) => editar(p, a.task_id, 'quitado', x)} /><CantidadFin a={a} puede={ed} resolver={(x) => editar(p, a.task_id, 'cantidad_fin', x)} /><ChipsArticulo a={a} p={p} v={v} onBoceto={ed ? () => editar(p, a.task_id, 'boceto', null) : undefined} /></div></div></div>}</td>
      {ver('creado') && <td />}
      {ver('estado') && <td title={nota && `El de la pieza más atrasada. ${NOTA_PIEZAS}`}><EstadoCelda a={a} v={v} editable={ed} onChange={set('estado')} aviso={aviso} /></td>}
      {ver('asignado') && <td><Asignados ids={a.asignados} personas={v.personas} editable={v.puede_editar} onChange={set('asignados')} label={a.nombre} nota={a.piezas ? 'Pasa a todas sus piezas.' : undefined} /></td>}
      {ver('cantidad') && <td className="numcell">{a.cantidad != null ? a.cantidad.toLocaleString('es-AR') : <span className="muted">—</span>}</td>}
      {ver('pactada') && <td />}
      {ver('real') && <td><span className="prod-real"><FechaCelda valor={a.entrega_real} editable={ed} onChange={set('entrega_real')} label={`Entrega real de ${a.nombre}`} alerta={atras(a.entrega_real)} nota={nota && `La más alta de sus piezas. ${NOTA_PIEZAS}`} aviso={aviso} /><Corrida pactada={p.entrega_prometida ? p.entrega_prometida.slice(0, 10) : null} real={a.entrega_real} /></span></td>}
      {/* A un talle la OC se le elige en el renglón de su producto, y a la pieza de un kit, en el del kit. */}
      {ver('oc') && <td><OcCelda ocs={a.oc} libres={p.ocs_libres} editable={ed && !enGrupo && !a.kit && !ANULADOS.includes(a.estado)} onChange={(x) => editar(p, a.task_id, 'oc', x)} nombre={a.nombre} /></td>}
      {ver('proveedor') && <td className="opcion-cell" title={nota ?? (a.proveedor_sku ? `Por el SKU ${a.proveedor_sku}` : undefined)}><OpcionCelda v={v} campo="proveedor" valor={a.proveedor} varios={varios('proveedor')} editable={ed} onChange={set('proveedor')} opciones={provs} label={`Proveedor de ${a.nombre}`} aviso={aviso} /></td>}
      {ver('impresor') && <td className="opcion-cell" title={nota}><OpcionCelda v={v} campo="impresor" valor={a.impresor} varios={varios('impresor')} editable={ed} onChange={set('impresor')} opciones={imps} label={`Impresor de ${a.nombre}`} aviso={aviso} /></td>}
      {ver('ingreso_proveedor') && <td><FechaCelda valor={a.ingreso_proveedor} varias={varios('ingreso_proveedor')} nota={nota} aviso={aviso} editable={ed} onChange={set('ingreso_proveedor')} label={`Ingreso del proveedor de ${a.nombre}`} /></td>}
      {ver('retiro_proveedor') && <td><FechaCelda valor={a.retiro_proveedor} varias={varios('retiro_proveedor')} nota={nota} aviso={aviso} editable={ed} onChange={set('retiro_proveedor')} label={`Retiro del proveedor de ${a.nombre}`} /></td>}
      {ver('egreso_impresor') && <td><FechaCelda valor={a.egreso_impresor} varias={varios('egreso_impresor')} nota={nota} aviso={aviso} editable={ed} onChange={set('egreso_impresor')} label={`Egreso al impresor de ${a.nombre}`} /></td>}
      {ver('retiro_impresor') && <td><FechaCelda valor={a.retiro_impresor} varias={varios('retiro_impresor')} nota={nota} aviso={aviso} editable={ed} onChange={set('retiro_impresor')} label={`Retiro del impresor de ${a.nombre}`} /></td>}
      {ver('ingreso_impresor') && <td><FechaCelda valor={a.ingreso_impresor} varias={varios('ingreso_impresor')} nota={nota} aviso={aviso} editable={ed} onChange={set('ingreso_impresor')} label={`Ingreso del impresor de ${a.nombre}`} /></td>}
      <td />
    </tr>
  );
}

// Lo que se puede hacer con el artículo, un ícono al lado del otro, a la derecha del nombre y solo al pasar el mouse o llegar
// con el teclado (Rodrigo 22/12/2026); sin mouse (tablet, celular), siempre a la vista (.prod-art-acc en styles.css). Va acá
// todo lo que se acciona; lo que informa (notas cargadas, avisos, talles) queda siempre visible debajo del nombre.
// `enGrupo`: un talle; lo del producto entero (notas, problemas) va en el renglón del producto.
// El boceto se marca mientras falta producirlo; en un kit, en cada pieza.
const llevaBoceto = (a: Articulo, ed: boolean) => ed && !a.piezas && !['listo para entergar', 'listo para entregar', ...CERRADOS].includes(a.estado);
function AccionesArticulo({ a, p, v, ed, editar, enGrupo }: { a: Articulo; p: Pdv; v: Vista; ed: boolean; enGrupo?: boolean; editar: (p: Pdv, task: string, c: Campo, valor: unknown) => Promise<void> | void }) {
  const abierto = !CERRADOS.includes(a.estado);
  const pieza = ed && !a.kit && !a.de && !a.grupo && abierto;
  const mail = v.puede_editar && !!a.impresor && abierto && !a.piezas;   // desglosado: sale desde cada pieza
  const editarSub = ed && !!a.de;
  // Un genérico de Finnegans: solo su nombre, que la ficha no dice (Rodrigo 21/12/2026).
  const nombreGen = ed && !a.de && !!a.generico && abierto;
  return <div className="prod-art-acc" onClick={(e) => e.stopPropagation()}>
    {!enGrupo && editarSub && <BotonEditarSub a={a} editar={(c, x) => editar(p, a.task_id, c, x)} />}
    {!enGrupo && nombreGen && <BotonEditarSub a={a} soloNombre editar={(c, x) => editar(p, a.task_id, c, x)} />}
    {!enGrupo && pieza && <BotonPieza a={a} agregar={(nombres) => editar(p, a.task_id, 'pieza', nombres)} />}
    {!enGrupo && !a.notas && <Notas a={a} p={p} v={v} icono />}
    {!enGrupo && llevaBoceto(a, ed) && <BotonBoceto nombre={a.nombre} onClick={() => editar(p, a.task_id, 'boceto', null)} />}
    {mail && <BotonMailImpresor a={a} editar={ed ? (t, c, x) => editar(p, t, c, x) : undefined} />}
    {!enGrupo && p.record_id && <BotonNc a={a} p={p} />}
    <LinkClickup url={a.url} nombre={a.nombre} />
  </div>;
}

// «Editar» de un subartículo que creó Producción (Rodrigo 17/12/2026): la foto, el nombre y, al final, borrarlo.
// `soloNombre`: un artículo genérico del pedido, al que solo se le cambia el nombre.
function BotonEditarSub({ a, editar, soloNombre }: { a: Articulo; editar: (c: Campo, valor: unknown) => Promise<void> | void; soloNombre?: boolean }) {
  const [abierto, setAbierto] = useState(false);
  const [nombre, setNombre] = useState(a.nombre);
  const [ocupado, setOcupado] = useState<null | 'nombre' | 'foto' | 'borrar'>(null);
  const [confirmar, setConfirmar] = useState(false);
  const archivo = useRef<HTMLInputElement>(null);
  const abrir = () => { setNombre(a.nombre); setConfirmar(false); setAbierto(true); };
  const cerrar = () => { if (!ocupado) setAbierto(false); };
  const hacer = async (que: 'nombre' | 'foto' | 'borrar', c: Campo, x: unknown, cierra = false) => {
    setOcupado(que);
    try { await editar(c, x); if (cierra) setAbierto(false); } catch { /* el aviso ya salió */ } finally { setOcupado(null); }
  };
  const subir = (f: File | undefined) => {
    if (!f) return;
    const fd = new FormData(); fd.append('foto', f);
    void hacer('foto', 'pieza_foto', fd);
    if (archivo.current) archivo.current.value = '';
  };
  const cambiado = nombre.trim() && nombre.trim() !== a.nombre;
  return <>
    <button type="button" className="btn ghost xs prod-acc-btn" onClick={(e) => { e.stopPropagation(); abrir(); }} title={soloNombre ? 'Cambiar nombre: qué producto es este genérico' : 'Editar: foto, nombre o borrar'}
      aria-label={soloNombre ? `Cambiar el nombre de ${a.nombre}` : `Editar ${a.nombre}`}><Icon name="edit" size={14} /></button>
    {/* Fuera de la tabla (portal): dentro del nombre, que queda fijo al desplazar, el encabezado de la tabla lo tapaba. */}
    {abierto && createPortal(<div onClick={(e) => e.stopPropagation()}><Modal title={soloNombre ? 'Cambiar nombre' : `Editar ${a.nombre}`} onClose={cerrar}
      footer={<button className="btn" onClick={cerrar} disabled={!!ocupado}>Cerrar</button>}>
      <div className="sub-editar">
        {soloNombre && <p className="small muted" style={{ margin: 0 }}>Es un genérico de Finnegans{a.generico?.sku ? ` (${a.generico.sku})` : ''}: escribí qué producto es. Cambia en Producción, Depósito y los mails al proveedor e impresor; el pedido de Finnegans no se toca.</p>}
        {!soloNombre && <div className="sub-foto">
          <FotoProducto url={a.foto} nombre={a.nombre} grande />
          <div className="sub-foto-acc">
            <input ref={archivo} type="file" accept="image/*" hidden onChange={(e) => subir(e.target.files?.[0])} />
            <button type="button" className="btn sm" disabled={!!ocupado} onClick={() => archivo.current?.click()}>
              <Icon name="camera" size={14} />{ocupado === 'foto' ? 'Subiendo…' : a.foto ? 'Cambiar foto' : 'Agregar foto'}</button>
            {a.foto && <button type="button" className="btn ghost sm" disabled={!!ocupado} onClick={() => hacer('foto', 'pieza_foto', null)}>Sacar foto</button>}
          </div>
        </div>}
        <label className="field">Nombre
          <span className="row" style={{ gap: 6 }}>
            <input className="input" value={nombre} maxLength={120} onChange={(e) => setNombre(e.target.value)} style={{ flex: 1 }}
              onKeyDown={(e) => { if (e.key === 'Enter' && cambiado) hacer('nombre', 'pieza_nombre', nombre.trim()); }} />
            <button type="button" className="btn primary" disabled={!cambiado || !!ocupado} onClick={() => hacer('nombre', 'pieza_nombre', nombre.trim())}>
              {ocupado === 'nombre' ? 'Guardando…' : 'Guardar'}</button>
          </span></label>
        {!soloNombre && <div className="sub-borrar">
          {!confirmar
            ? <button type="button" className="btn danger ghost sm" disabled={!!ocupado} onClick={() => setConfirmar(true)}><Icon name="trash" size={14} />Borrar subartículo</button>
            : <div className="sub-borrar-ok"><span className="small">¿Borrar «{a.nombre}»? Sale del PDV y no se puede deshacer.</span>
              <span className="row" style={{ gap: 6 }}><button type="button" className="btn sm" disabled={!!ocupado} onClick={() => setConfirmar(false)}>No</button>
                <button type="button" className="btn danger sm" disabled={!!ocupado} onClick={() => hacer('borrar', 'pieza_borrar', null, true)}>
                  <Icon name="trash" size={14} />{ocupado === 'borrar' ? 'Borrando…' : 'Sí, borrar'}</button></span></div>}
        </div>}
      </div>
    </Modal></div>, document.body)}
  </>;
}

// Desglosar un artículo en sus piezas (un kit que se compra entero y acá se personaliza por partes) o sumarle una. La primera
// vez se escriben todas juntas, dos como mínimo; cada una arranca con lo que ya tenía cargado el original.
function BotonPieza({ a, agregar }: { a: Articulo; agregar: (nombres: string[]) => Promise<void> | void }) {
  const minimo = a.piezas ? 1 : 2;
  const [abierto, setAbierto] = useState(false);
  const [nombres, setNombres] = useState<string[]>([]);
  const [enviando, setEnviando] = useState(false);
  const caja = useRef<HTMLDivElement>(null);
  const abrir = () => { setNombres(Array(minimo).fill('')); setAbierto(true); };
  const cerrar = () => { if (!enviando) setAbierto(false); };
  const listos = nombres.map((n) => n.trim()).filter(Boolean);
  const repetido = new Set(listos.map((n) => n.toLowerCase())).size < listos.length;
  const puede = listos.length >= minimo && !repetido && !enviando;
  const enviar = async () => {
    if (!puede) return;
    setEnviando(true);
    try { await agregar(listos); setAbierto(false); } catch { /* el aviso ya salió */ } finally { setEnviando(false); }
  };
  // Enter pasa al renglón siguiente; en el último, guarda.
  const enter = (i: number) => { const sig = caja.current?.querySelectorAll('input')[i + 1]; if (sig) sig.focus(); else void enviar(); };
  const titulo = a.piezas ? `Agregar piezas a ${a.nombre}` : `Desglosar ${a.nombre}`;
  return <>
    <button type="button" className="btn ghost xs prod-acc-btn" title={a.piezas ? 'Agregar una pieza' : 'Desglosar en piezas: para personalizar o seguir cada una por separado'}
      aria-label={a.piezas ? `Agregar una pieza a ${a.nombre}` : `Desglosar ${a.nombre} en piezas`} onClick={(e) => { e.stopPropagation(); abrir(); }}><Icon name="plus" size={14} /></button>
    {abierto && createPortal(<div onClick={(e) => e.stopPropagation()}><Modal title={titulo} onClose={cerrar}
      footer={<><button className="btn" onClick={cerrar} disabled={enviando}>Cancelar</button>
        <button className="btn primary" onClick={enviar} disabled={!puede}>{enviando ? 'Guardando…' : a.piezas ? 'Agregar' : 'Desglosar'}</button></>}>
      <p className="small muted" style={{ marginTop: 0 }}>{a.piezas ? 'Arranca con los datos que hoy tienen en común las demás piezas.'
        : 'Escribí todas las piezas, también la principal. Cada una arranca con las fechas, el proveedor y el impresor ya cargados, y este artículo queda como el resumen de ellas.'}</p>
      <div className="field" ref={caja}>{nombres.length === 1 ? 'Pieza' : 'Piezas'}
        {nombres.map((n, i) => <input key={i} className="input" autoFocus={i === 0 || (i >= minimo && i === nombres.length - 1)} value={n} maxLength={120} aria-label={`Pieza ${i + 1}`}
          placeholder={['Bolígrafo', 'Caja'][i] ?? 'Otra pieza'} onChange={(e) => setNombres((x) => x.map((y, j) => (j === i ? e.target.value : y)))}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); enter(i); } }} />)}</div>
      {repetido && <p className="small overdue" role="alert">Hay dos piezas con el mismo nombre.</p>}
      {nombres.length < 20 && <button type="button" className="btn ghost sm" style={{ marginTop: 8 }} disabled={enviando} onClick={() => setNombres((x) => [...x, ''])}><Icon name="plus" size={14} />Otra pieza</button>}
    </Modal></div>, document.body)}
  </>;
}

// El renglón de un producto con talles: foto, nombre sin el talle, los talles con su cantidad («XS 3 · S 4 · M 8») y lo de
// todo el producto (logo, costo del logo, notas). Cada columna muestra el valor de los talles si es el mismo o «Varios»;
// cambiarlo lo cambia en todos. La flecha abre la rama con cada talle.
function FilaGrupoTalles({ casilla, marcada, g, p, v, ed, editarGrupo, provs, imps, listo, clic, cls, ocultas, abierto, onToggle }: {
  casilla?: ReactNode; marcada?: boolean; g: Extract<Producto, { k: 'grupo' }>; p: Pdv; v: Vista; ed: boolean; editarGrupo: EditarGrupo; provs: ReactNode; imps: ReactNode; listo: boolean;
  clic?: (e: React.MouseEvent) => void; cls: string; ocultas: string; abierto: boolean; onToggle: () => void;
}) {
  const ver = verCol(ocultas);
  const ts = g.talles;
  const set = (c: Campo) => (x: unknown) => editarGrupo(p, ts.map((a) => a.task_id), c, x);
  const de = <K extends keyof Articulo>(k: K) => comun(ts.map((a) => a[k]));
  const cant = ts.reduce((n, a) => n + (a.cantidad ?? 0), 0);
  const listos = ts.every((a) => ['listo para entergar', 'entregados'].includes(a.estado));
  const atras = (f: string | null | undefined) => !!f && f < hoyIso() && !listos && !listo;
  // En rojo, como en un artículo, solo la entrega real que ya pasó y no está lista.
  const fecha = (k: 'entrega_real' | 'ingreso_proveedor' | 'retiro_proveedor' | 'egreso_impresor' | 'retiro_impresor' | 'ingreso_impresor', label: string) => {
    const x = de(k);
    return <FechaCelda valor={x ?? null} varias={x === undefined} editable={ed} onChange={set(k)} label={`${label} de ${g.nombre}`} alerta={k === 'entrega_real' && atras(x)} />;
  };
  const asignados = [...new Set(ts.flatMap((a) => a.asignados))];
  const ocs = [...new Map(ts.flatMap((a) => a.oc ?? []).map((o) => [o.nombre ?? o.numero, o])).values()];
  const conNotas = ts.find((a) => a.notas) ?? ts[0];
  const conMail = v.puede_editar ? ts.find((a) => a.impresor && !CERRADOS.includes(a.estado)) : undefined;   // el mail va con todos los talles
  const cerrado = ts.every((a) => CERRADOS.includes(a.estado));
  return (
    <tr className={`prod-art prod-art-grupo${cerrado ? ' cerrado' : ''}${marcada ? ' lote' : ''}${cls}`} onClick={clic}>
      {casilla}
      <td className="prod-nombre"><div className="prod-art-t">
        <button type="button" className="btn ghost xs prod-talles-btn" onClick={onToggle} aria-expanded={abierto}
          aria-label={`${verboColapsar(abierto)} los talles de ${g.nombre}`} title={`${verboColapsar(abierto)} los talles`}><Flecha abierto={abierto} /></button>
        <FotoProducto url={ts.find((a) => a.foto)?.foto} nombre={g.nombre} cambiar={ed ? (f) => editarGrupo(p, ts.map((a) => a.task_id), 'pieza_foto', f) : undefined} />
        <div className="prod-art-txt"><span className="ellipsis" title={g.nombre}>{g.nombre}</span>
          {/* Un solo renglón (Rodrigo 22/12/2026: ninguna fila de más de dos): el logo, los avisos y, al final, los talles que entran. */}
          <div className="prod-art-linea2">
            <div className="prod-art-chips"><IconoBoceto arts={ts} p={p} puede={ed} /><ChipBoceto a={ts.find((a) => a.sin_logo || a.boceto) ?? ts[0]} onClick={ed ? () => editarGrupo(p, ts.map((a) => a.task_id), 'boceto', null) : undefined} /><CostoLogoChip c={g.costo} cantidad={cant} talles={ts.length} /><AvisoLogo estado={ts.map((a) => a.logo).find(Boolean)} />
              <ChipNp np={ts.map((a) => a.np).find(Boolean)} /><ChipMail m={ts.map((a) => a.mail_impresor).find(Boolean)} />{conNotas.notas && <Notas a={conNotas} p={p} v={v} />}<TallesEnLinea ts={ts} v={v} nombre={g.nombre} /></div>
            <div className="prod-art-acc" onClick={(e) => e.stopPropagation()}>{!conNotas.notas && <Notas a={conNotas} p={p} v={v} icono />}
              {ts.some((a) => llevaBoceto(a, ed)) && <BotonBoceto nombre={g.nombre} onClick={() => editarGrupo(p, ts.map((a) => a.task_id), 'boceto', null)} />}
              {conMail && <BotonMailImpresor a={{ task_id: conMail.task_id, nombre: g.nombre }} editar={ed ? (t, c, x) => editarGrupo(p, [t], c, x) : undefined} />}</div></div></div>
      </div></td>
      {ver('creado') && <td />}
      {ver('estado') && <td><EstadoTalles ts={ts} v={v} editable={ed} onChange={set('estado')} nombre={g.nombre} /></td>}
      {ver('asignado') && <td><Asignados ids={asignados} personas={v.personas} editable={v.puede_editar} onChange={set('asignados')} label={g.nombre} nota="Pasa a todos sus talles." /></td>}
      {ver('cantidad') && <td className="numcell"><b>{cant.toLocaleString('es-AR')}</b></td>}
      {ver('pactada') && <td />}
      {ver('real') && <td><span className="prod-real">{fecha('entrega_real', 'Entrega real')}<Corrida pactada={p.entrega_prometida ? p.entrega_prometida.slice(0, 10) : null} real={de('entrega_real') ?? null} /></span></td>}
      {ver('oc') && <td><OcCelda ocs={ocs} libres={p.ocs_libres} editable={ed && !ts.every((a) => ANULADOS.includes(a.estado))} onChange={(x) => editarGrupo(p, ts.map((a) => a.task_id), 'oc', x)} nombre={g.nombre} /></td>}
      {ver('proveedor') && <td className="opcion-cell"><OpcionCelda v={v} campo="proveedor" valor={de('proveedor') ?? null} varios={de('proveedor') === undefined} editable={ed} onChange={set('proveedor')} opciones={provs} label={`Proveedor de ${g.nombre}`} /></td>}
      {ver('impresor') && <td className="opcion-cell"><OpcionCelda v={v} campo="impresor" valor={de('impresor') ?? null} varios={de('impresor') === undefined} editable={ed} onChange={set('impresor')} opciones={imps} label={`Impresor de ${g.nombre}`} /></td>}
      {ver('ingreso_proveedor') && <td>{fecha('ingreso_proveedor', 'Ingreso del proveedor')}</td>}
      {ver('retiro_proveedor') && <td>{fecha('retiro_proveedor', 'Retiro del proveedor')}</td>}
      {ver('egreso_impresor') && <td>{fecha('egreso_impresor', 'Egreso al impresor')}</td>}
      {ver('retiro_impresor') && <td>{fecha('retiro_impresor', 'Retiro del impresor')}</td>}
      {ver('ingreso_impresor') && <td>{fecha('ingreso_impresor', 'Ingreso del impresor')}</td>}
      <td />
    </tr>
  );
}

// Los talles del producto con su cantidad, en orden («XS 3», «S 4», «M 8»…), cada uno con el color de su estado.
function TallesResumen({ ts, v }: { ts: Articulo[]; v: Vista }) {
  return (
    <span className="prod-talles" aria-label={`Talles: ${ts.map((a) => `${a.talle} ${a.cantidad ?? ''}`.trim()).join(', ')}`}>
      {ts.map((a) => <TalleChip key={a.task_id} a={a} v={v} />)}
    </span>
  );
}
function TalleChip({ a, v, oculto }: { a: Articulo; v: Vista; oculto?: boolean }) {
  const color = v.estados.find((e) => e.status === a.estado)?.color;
  return <span className={`prod-talle${CERRADOS.includes(a.estado) ? ' cerrado' : ''}`} style={{ ...(color ? { borderColor: color } : {}), ...(oculto ? { visibility: 'hidden' } : {}) }}
    title={`Talle ${a.talle}: ${a.cantidad != null ? `${a.cantidad.toLocaleString('es-AR')} u.` : 'sin cantidad'} · ${nombreEstado(a.estado)}`}>
    <b>{a.talle}</b>{a.cantidad != null && <span className="num">{a.cantidad.toLocaleString('es-AR')}</span>}</span>;
}

// Los talles en un solo renglón, en la fila del producto: los que entran en el ancho que queda y un «+N» que abre todos, con
// su estado. Se dibujan todos (los que no entran, invisibles), así las medidas no cambian al esconder y no hay parpadeo.
const ANCHO_MAS = 36;
function TallesEnLinea({ ts, v, nombre }: { ts: Articulo[]; v: Vista; nombre: string }) {
  const caja = useRef<HTMLSpanElement>(null);
  const [corte, setCorte] = useState<{ n: number; x: number } | null>(null);   // cuántos se ven y dónde va el «+N»
  const clave = ts.map((a) => `${a.talle}:${a.cantidad}`).join('|');
  useLayoutEffect(() => {
    const el = caja.current;
    if (!el) return;
    const medir = () => {
      const fines = [...el.querySelectorAll<HTMLElement>('.prod-talle')].map((x) => x.offsetLeft + x.offsetWidth);
      const ancho = el.clientWidth;
      if (!ancho || (fines.at(-1) ?? 0) <= ancho) { setCorte(null); return; }
      const n = fines.filter((f) => f + 3 + ANCHO_MAS <= ancho).length;
      const x = n ? fines[n - 1] + 3 : 0;
      setCorte((c) => (c && c.n === n && c.x === x ? c : { n, x }));
    };
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(el);
    void document.fonts?.ready.then(medir);
    return () => ro.disconnect();
  }, [clave]);
  const todos = ts.map((a) => `${a.talle} ${a.cantidad ?? ''}`.trim()).join(', ');
  return (
    <span ref={caja} className="prod-talles en-linea" aria-label={`Talles: ${todos}`}>
      {ts.map((a, i) => <TalleChip key={a.task_id} a={a} v={v} oculto={!!corte && i >= corte.n} />)}
      {corte && <span className="prod-talles-mas" style={{ left: corte.x }}>
        <MasGlobo resto={ts.length - corte.n} label={`Ver los ${ts.length} talles de ${nombre}`} titulo={`${ts.length} talles`} alto={50 + ts.length * 24}>
          <div className="prod-talles-lista">{ts.map((a) => <Fragment key={a.task_id}><TalleChip a={a} v={v} /><span>{nombreEstado(a.estado)}</span></Fragment>)}</div>
        </MasGlobo></span>}
    </span>
  );
}

// El estado de un producto con talles: el de todos, si es el mismo; si no, «Varios estados» (cuáles, al pasar el mouse).
// Elegir uno lo pone en todos los talles.
function EstadoTalles({ ts, v, editable, onChange, nombre }: { ts: Articulo[]; v: Vista; editable: boolean; onChange: (s: string) => void; nombre: string }) {
  const lista = opcionesEstado(v.estados);
  const e = comun(ts.map((a) => a.estado));
  if (e !== undefined) return <EstadoCelda a={{ ...ts[0], estado: e, nombre }} v={v} editable={editable} onChange={onChange} />;
  const cuantos = [...ts.reduce((m, a) => m.set(a.estado, (m.get(a.estado) ?? 0) + 1), new Map<string, number>())].map(([x, n]) => `${n} ${nombreEstado(x).toLowerCase()}`).join(' · ');
  if (!editable) return <span className="prod-varios" title={cuantos}>Varios estados</span>;
  return <span title={cuantos}><Select value={VARIOS} placeholder="Varios estados" onChange={(x) => onChange(x.target.value)} className="input sm st-select prod-varios-sel" style={estiloEstado('#87909e')}
    aria-label={`Estado de todos los talles de ${nombre}`}>{lista}</Select></span>;
}

// Si el logo cargado no está listo para producir (tiene textos sin curvas o no es vectorial), un aviso al lado del nombre;
// se resuelve en el pedido (Productos → Logo). El «Sin logo» de los productos sin logo cargado se sacó del listado (pedido
// de Rodrigo del 16/12/2026: confundía y no se usaba); el logo se sigue cargando desde el pedido.
const AVISOS_LOGO: Record<string, string> = {
  textos: 'El logo tiene textos sin pasar a curvas',
  no_vectorial: 'El logo no es vectorial (es una imagen)',
};
// Lo que se tomó para el logo en la cotización (pedido de Rodrigo del 17/11/2026): costo del logo + setup prorrateado, por
// unidad; al pasar el mouse, el detalle y el total por la cantidad. En $0, la cotización no tomó nada para el logo.
const pesos = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 2 });
// `talles`: un producto con talles, con el costo del producto entero (talles.ts): si el STP repitió el setup en cada talle,
// va una sola vez.
function CostoLogoChip({ c, cantidad, talles }: { c?: CostoLogo | null; cantidad: number | null; talles?: number }) {
  if (!c) return null;
  const u = c.logo + c.setup;
  const cant = cantidad ?? c.cantidad;
  const de = c.fuente === 'costos' ? 'modo costos del STP' : 'pedido del STP';
  const todos = talles ? ` Es de todo el producto (${talles} talles).${c.setup_una_vez ? ' El STP repitió el setup en cada talle: se cuenta una sola vez.' : ''}` : '';
  const title = u > 0
    ? `Tomado para el logo en la cotización: logo ${pesos.format(c.logo)} + setup prorrateado ${pesos.format(c.setup)} = ${pesos.format(u)} por unidad${cant ? ` · ${pesos.format(u * cant)} por ${cant.toLocaleString('es-AR')} u.` : ''} (${de}).${todos}`
    : `La cotización no tomó costo de logo ni setup para este producto (${de}).`;
  return <span className={`prod-costo-logo${u > 0 ? '' : ' cero'}`} title={title} aria-label={title}><span className="prod-costo-pal">Logo&nbsp;</span>{pesos.format(u)}/u</span>;
}

// Los avisos del artículo en su propio renglón, debajo del nombre (pedido de Rodrigo del 17/11/2026: al lado del nombre
// lo dejaban en «L.»).
// De las notas, solo el aviso de las cargadas: agregar una va en las acciones de la fila o, en la tarjeta del tablero, en la
// esquina del producto (las dos, solo al pasar el mouse).
function ChipsArticulo({ a, p, v, onBoceto }: { a: Articulo; p: Pdv; v: Vista; onBoceto?: () => void }) {
  return <div className="prod-art-chips"><IconoBoceto arts={[a]} p={p} puede={!!onBoceto} /><ChipBoceto a={a} onClick={onBoceto} /><ChipGenerico g={a.generico} sinDetalle={a.sin_detalle} /><KitChip a={a} /><ChipNc nombre={a.nombre} /><ChipNp np={a.np} />{!a.sin_logo && <AvisoLogo estado={a.logo} />}<CostoLogoChip c={a.sin_logo ? null : a.costo_logo} cantidad={a.cantidad} /><ChipMail m={a.mail_impresor} />{a.notas && <Notas a={a} p={p} v={v} />}</div>;
}

// Se sacó del pedido en Finnegans después de armado el PDV (pedido de Rodrigo del 18/12/2026, cambiosFinnegans.ts). El Hub
// no lo borra: lo marca y Producción lo anula con un clic, o lo mantiene (la marca se va). Ya anulado, queda la marca.
function QuitadoFin({ a, puede, resolver }: { a: Articulo; puede: boolean; resolver?: (accion: 'anular' | 'mantener') => Promise<void> | void }) {
  const [ocupado, setOcupado] = useState(false);
  if (!a.quitado_fin) return null;
  const abierto = !CERRADOS.includes(a.estado);
  const cuando = new Date(a.quitado_fin).toLocaleDateString('es-AR', { day: 'numeric', month: 'numeric' });
  const t = abierto ? `Se sacó del pedido de venta en Finnegans (lo vio el Hub el ${cuando}). Anulalo si ya no va, o mantenelo si sigue en el pedido con otro renglón.`
    : `Se sacó del pedido de venta en Finnegans (lo vio el Hub el ${cuando}).`;
  const hacer = async (x: 'anular' | 'mantener') => { setOcupado(true); try { await resolver?.(x); } catch { /* el aviso ya salió */ } finally { setOcupado(false); } };
  return <span className="prod-quitado" onClick={(e) => e.stopPropagation()}>
    <span className="chip-servicio chip-quitado-fin" title={t} aria-label={t}>Quitado en Finnegans</span>
    {abierto && puede && resolver && <>
      <button type="button" className="btn xs danger" disabled={ocupado} onClick={() => hacer('anular')} title="Pasa el artículo a anulado: deja de contar en el PDV y en el pedido">Anular</button>
      <button type="button" className="btn xs ghost" disabled={ocupado} onClick={() => hacer('mantener')} title="Lo deja como está y saca la marca">Mantener</button>
    </>}
  </span>;
}

// Cambió la cantidad en Finnegans con el artículo ya arrancado (pedido de Rodrigo del 18/12/2026, cambiosFinnegans.ts): la
// cantidad de Producción sigue siendo la de antes y al lado va la nueva. Producción usa la nueva o mantiene la de antes.
function CantidadFin({ a, puede, resolver }: { a: Articulo; puede: boolean; resolver?: (accion: 'usar' | 'mantener') => Promise<void> | void }) {
  const [ocupado, setOcupado] = useState(false);
  if (a.cantidad_fin == null || CERRADOS.includes(a.estado)) return null;
  const t = `En Finnegans la cantidad pasó de ${a.cantidad ?? '—'} a ${a.cantidad_fin}. Como el artículo ya había arrancado, sigue con ${a.cantidad ?? '—'} hasta que lo decidas.`;
  const hacer = async (x: 'usar' | 'mantener') => { setOcupado(true); try { await resolver?.(x); } catch { /* el aviso ya salió */ } finally { setOcupado(false); } };
  return <span className="prod-quitado" onClick={(e) => e.stopPropagation()}>
    <span className="chip-servicio chip-quitado-fin" title={t} aria-label={t}>En Finnegans: {a.cantidad_fin}</span>
    {puede && resolver && <>
      <button type="button" className="btn xs" disabled={ocupado} onClick={() => hacer('usar')} title={`La cantidad pasa a ${a.cantidad_fin}`}>Usar {a.cantidad_fin}</button>
      <button type="button" className="btn xs ghost" disabled={ocupado} onClick={() => hacer('mantener')} title={`Sigue con ${a.cantidad ?? '—'} y se va la marca`}>Mantener</button>
    </>}
  </span>;
}

// La pieza de un kit desglosado: al proveedor se le compra el kit entero (va con la OC del kit), acá se personaliza aparte.
function KitChip({ a }: { a: Articulo }) {
  if (a.piezas) {
    const t = `Kit en ${a.piezas === 1 ? '1 pieza' : `${a.piezas} piezas`}: sus datos salen de sus piezas. Lo que cambiás en el kit va a todas.`;
    return <span className="prod-kit" title={t} aria-label={t}>Kit · {a.piezas === 1 ? '1 pieza' : `${a.piezas} piezas`}</span>;
  }
  if (!a.kit || a.de) return null;   // el subartículo ya se ve debajo de su artículo
  const title = `Va en el mismo kit que ${a.kit.nombre}: al proveedor se le compra el kit entero (un solo producto en el pedido y en la OC) y acá se personaliza cada pieza.`;
  return <span className="prod-kit" title={title} aria-label={title}>Kit con {a.kit.nombre}</span>;
}

// NP del proveedor (pedido de Rodrigo del 16/12/2026): el número de pedido o de retiro que hay que pedirle al proveedor. Se
// carga en los productos del pedido («NP proveedor»); se puede seleccionar para copiar.
function ChipNp({ np }: { np?: string | null }) {
  if (!np) return null;
  return <span className="prod-np" title={`NP del proveedor: ${np}`}>NP {np}</span>;
}
// En la fila del PDV: el NP de todos sus productos o, si tienen distintos, el primero y cuántos más.
function ChipNps({ nps }: { nps?: string[] }) {
  if (!nps?.length) return null;
  return <span className="prod-np" title={`NP del proveedor: ${nps.join(' · ')}`}>NP {nps[0]}{nps.length > 1 ? ` +${nps.length - 1}` : ''}</span>;
}

function AvisoLogo({ estado }: { estado?: string | null }) {
  const t = estado ? AVISOS_LOGO[estado] : null;
  if (!t) return null;
  return <span className="prod-logo-aviso mal" title={t} aria-label={t}><Icon name="vector" size={12} />Logo</span>;
}

// Las notas de Producción del SKU del artículo (notasProducto.tsx): el aviso si tiene y, para quien edita Producción,
// «+ Nota» al pasar el mouse (`icono`: en las acciones de la tabla, solo el ícono). La nota queda con el pedido y el
// artículo donde pasó.
function Notas({ a, p, v, icono }: { a: Articulo; p: Pdv; v: Vista; icono?: boolean }) {
  return <NotasDelProducto sku={a.sku} resumen={a.notas} nombre={a.nombre} foto={a.foto} recordId={p.record_id} taskId={a.task_id}
    puedeAgregar={v.puede_editar} className="prod-nota" soloIcono={icono} />;
}

// ---------- Tablero: una columna por etapa del pedido, una tarjeta por PDV con sus artículos adentro ----------

// Pedido de Rodrigo del 12/11/2026: el PDV es la tarjeta y sus productos van como hijos, cada uno con su estado. Las
// columnas son la etapa general del PDV (la misma de la lista y de Pedidos), que sale sola de sus artículos.
const SIN_ETAPA = '__sin_etapa';
// Todas las etapas en curso se ven siempre, aunque estén vacías, en cualquier vista (pedido de Rodrigo del 04/12/2026:
// en «Míos» faltaban columnas porque antes solo se veían las que tenían algún PDV). Para achicarlas está «Colapsar
// vacías». Entregado y Anulado, solo si tienen algún PDV (aparecen con «Ver entregados»).
const SOLO_CON_PDV = ['1237498998', '3c85a297-e9ce-400b-b42e-9f16853d69d6'];
const MAX_ARTICULOS = 4;

function Tablero({ pdvs, v, editar, editarGrupo, onAbrir, sel, vacias, agrupar }: {
  pdvs: Pdv[]; v: Vista; editar: (p: Pdv, task: string, c: Campo, valor: unknown) => Promise<void> | void; editarGrupo: EditarGrupo; onAbrir: (p: Pdv) => void; sel: number | null; vacias: boolean; agrupar: AgruparProd;
}) {
  const { meta } = useMeta();
  if (agrupar === 'estado_producto') return <TableroPorEstado pdvs={pdvs} v={v} editar={editar} editarGrupo={editarGrupo} onAbrir={onAbrir} vacias={vacias} />;
  if (agrupar && agrupar !== 'etapa') return <TableroAgrupado pdvs={pdvs} v={v} editar={editar} editarGrupo={editarGrupo} onAbrir={onAbrir} sel={sel} vacias={vacias} agrupar={agrupar} />;
  // Columnas angostas: a mano (la flechita) o, con «Colapsar vacías», las que no tienen nada (se abren solas).
  const colapso = useColapso('crm.board.collapsed.produccion', vacias);
  const etapas = propOf(meta, 'order', 'hs_pipeline_stage')?.options ?? [];
  const deEtapa = (e: string) => pdvs.filter((p) => (p.etapa ?? SIN_ETAPA) === e);
  const conocidas = new Set(etapas.map((o) => o.value));
  const otras = [...new Set(pdvs.map((p) => p.etapa ?? SIN_ETAPA))].filter((e) => e !== SIN_ETAPA && !conocidas.has(e));
  const cols = [
    { value: SIN_ETAPA, label: 'Sin arrancar' },
    ...etapas.map((o) => ({ value: o.value, label: o.label })),
    ...otras.map((e) => ({ value: e, label: e })),
  ].filter((c) => !SOLO_CON_PDV.includes(c.value) || deEtapa(c.value).length);
  return (
    <div className="board prod-board">
      {cols.map((c) => {
        const lista = deEtapa(c.value);
        if (colapso.cerrada(c.value, lista.length)) return (
          <div key={c.value} className="col collapsed" onClick={() => colapso.alternar(c.value, lista.length)}
            title={`${c.label}: ${lista.length}. Clic para expandir.`} role="button" aria-label={`Expandir la columna ${c.label}`}>
            <Icon name="chevron" size={14} />
            <span className="n num">{lista.length}</span>
            <span className="vlabel">{c.label}</span>
          </div>
        );
        return (
          <div key={c.value} className="col">
            <div className="col-head">
              <div className="t">{etapaPedidoSlug(c.value) ? <EtapaPedido sobria value={c.value} label={c.label} /> : <span>{c.label}</span>}<span className="n">{lista.length}</span>
                <button className="col-fold" title="Colapsar la columna" aria-label={`Colapsar la columna ${c.label}`} onClick={() => colapso.alternar(c.value, lista.length)}><Icon name="chevron" size={14} /></button></div>
            </div>
            <div className="col-body">
              {lista.map((p) => <TarjetaPdv key={p.task_id} p={p} v={v} editar={editar} editarGrupo={editarGrupo} onAbrir={onAbrir} elegido={!!p.record_id && p.record_id === sel} />)}
              {!lista.length && <div className="small muted" style={{ padding: '4px 4px 8px' }}>—</div>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// El tablero con columnas por unidad, vendedor o cliente (por estado del PDV es el de arriba).
function TableroAgrupado({ pdvs, v, editar, editarGrupo, onAbrir, sel, vacias, agrupar }: {
  pdvs: Pdv[]; v: Vista; editar: (p: Pdv, task: string, c: Campo, valor: unknown) => Promise<void> | void; editarGrupo: EditarGrupo; onAbrir: (p: Pdv) => void; sel: number | null; vacias: boolean; agrupar: AgruparProd;
}) {
  const { meta } = useMeta();
  const colapso = useColapso(`crm.board.collapsed.produccion.${agrupar}`, vacias);
  const grupos = useMemo(() => agruparPdvs(meta, pdvs, agrupar), [meta, pdvs, agrupar]);
  return (
    <div className="board prod-board">
      {grupos.map((g) => {
        if (colapso.cerrada(g.k, g.pdvs.length)) return (
          <div key={g.k} className="col collapsed" onClick={() => colapso.alternar(g.k, g.pdvs.length)} role="button" title="Clic para expandir">
            <Icon name="chevron" size={14} /><span className="n num">{g.pdvs.length}</span><span className="vlabel">{g.label}</span>
          </div>
        );
        return (
          <div key={g.k} className="col">
            <div className="col-head">
              <div className="t"><span className="prod-grupo-t">{g.label}</span><span className="n">{g.pdvs.length}</span>
                <button className="col-fold" title="Colapsar la columna" aria-label="Colapsar la columna" onClick={() => colapso.alternar(g.k, g.pdvs.length)}><Icon name="chevron" size={14} /></button></div>
            </div>
            <div className="col-body">
              {g.pdvs.map((p) => <TarjetaPdv key={p.task_id} p={p} v={v} editar={editar} editarGrupo={editarGrupo} onAbrir={onAbrir} elegido={!!p.record_id && p.record_id === sel} />)}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ---------- Por estado del producto (pedido de Rodrigo del 04/12/2026) ----------
// Una columna por estado del producto (los de ClickUp, en su orden) y una tarjeta por producto. Como un mismo PDV puede
// tener productos en varios estados, cada tarjeta dice de qué PDV es («PDV 31901», como en el tablero
// por PDV, el cliente y «2 de 3») y al pasar el mouse se marcan los demás productos del mismo PDV como una selección. Sin
// colores por PDV: el color queda para el estado (revisión de diseño del 04/12/2026). Dentro de la columna se juntan los del mismo proveedor
// (en los estados de compra) o del mismo impresor (en los de impresión); en los demás, por PDV. En la tabla, un grupo por
// estado y empresa. El conector hace lo mismo (produccionMcp.ts, `agrupar: 'estado_producto'`): si se cambian estas
// listas, cambiarlas también ahí.
const sinTilde = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const POR_PROVEEDOR = ['pedido al proveedor', 'ingreso proveedor/ stock'];
const POR_IMPRESOR = ['en control de deposito', 'en el impresor', 'impresion aprobada'];
export function juntarPor(estado: string): 'proveedor' | 'impresor' | null {
  const e = sinTilde(estado);
  return POR_PROVEEDOR.includes(e) ? 'proveedor' : POR_IMPRESOR.includes(e) ? 'impresor' : null;
}
type SubEstado = { k: string; label: string | null; campo: 'proveedor' | 'impresor' | null; pdvs: Pdv[]; n: number };
type ColEstado = { estado: string; subgrupos: SubEstado[]; n: number };
// Los PDV que llegan (ya filtrados y ordenados) se parten: en cada estado y empresa, el PDV solo con esos productos.
function agruparPorEstado(v: Vista, pdvs: Pdv[]): ColEstado[] {
  const cols = new Map<string, Map<string, { label: string | null; campo: 'proveedor' | 'impresor' | null; arts: Map<Pdv, Articulo[]> }>>();
  for (const e of v.estados) if (!CERRADOS.includes(e.status)) cols.set(e.status, new Map());
  for (const p of pdvs) for (const a of p.articulos) {
    const campo = juntarPor(a.estado);
    const op = campo ? etiquetaOpcion(v, campo, a[campo]) : null;
    const k = !campo ? '' : !op ? '￿' : op.company ? `c${op.company}` : sinTilde(op.label);
    const col = cols.get(a.estado) ?? new Map();
    cols.set(a.estado, col);
    const sub = col.get(k) ?? { label: campo ? (op?.label ?? `Sin ${campo}`) : null, campo, arts: new Map() };
    col.set(k, sub);
    sub.arts.set(p, [...(sub.arts.get(p) ?? []), a]);
  }
  const orden = [...v.estados.map((e) => e.status)];
  return [...cols.entries()].sort(([a], [b]) => (orden.indexOf(a) < 0 ? 999 : orden.indexOf(a)) - (orden.indexOf(b) < 0 ? 999 : orden.indexOf(b))).map(([estado, subs]) => {
    const subgrupos = [...subs.entries()].sort(([a, x], [b, y]) => (a === '￿' ? 1 : 0) - (b === '￿' ? 1 : 0) || (x.label ?? '').localeCompare(y.label ?? '', 'es'))
      .map(([k, x]) => {
        const partes = [...x.arts.entries()].map(([p, arts]) => (arts.length === p.articulos.length ? p : { ...p, articulos: arts, articulos_pdv: p.articulos_pdv ?? p.articulos }));
        return { k, label: x.label, campo: x.campo, pdvs: partes, n: partes.reduce((n, p) => n + productosDe(p).length, 0) };
      });
    return { estado, subgrupos, n: subgrupos.reduce((n, g) => n + g.n, 0) };
  });
}
// En la tabla: un grupo por estado y empresa, solo los que tienen algo.
function gruposPorEstado(v: Vista, pdvs: Pdv[]): GrupoProd[] {
  return agruparPorEstado(v, pdvs).flatMap((c, i) => c.subgrupos.map((g, j) => ({
    k: `${c.estado}|${g.k}`, orden: `${String(i).padStart(3, '0')}${String(j).padStart(4, '0')}`, pdvs: g.pdvs,
    label: <><EstadoPec estado={c.estado} estados={v.estados} />{g.label && <span> · {g.k === '\uffff' ? g.label : <>{g.campo === 'impresor' ? 'imp. ' : ''}<NombreProveedor>{g.label}</NombreProveedor></>}</span>}</>,
  })));
}

function TableroPorEstado({ pdvs, v, editar, editarGrupo, onAbrir, vacias }: {
  pdvs: Pdv[]; v: Vista; editar: (p: Pdv, task: string, c: Campo, valor: unknown) => Promise<void> | void; editarGrupo: EditarGrupo; onAbrir: (p: Pdv) => void; vacias: boolean;
}) {
  const colapso = useColapso('crm.board.collapsed.produccion.estado_producto', vacias);
  const cols = useMemo(() => agruparPorEstado(v, pdvs), [v, pdvs]);
  // Cuántos productos tiene cada PDV (los que se ven) y en qué orden, para el «2 de 3».
  const totales = useMemo(() => new Map(pdvs.map((p) => [p.task_id, productosDe(p).map(claveProducto)])), [pdvs]);
  const [hl, setHl] = useState<string | null>(null);
  // Clic en una tarjeta (pedido de Rodrigo del 04/12/2026): quedan elegidos todos los productos de ese PDV, en todas las
  // columnas, y los demás se apagan; arriba, un resumen con los estados en que están. Otro clic, la ✕ o Esc lo sueltan.
  const [fijo, setFijo] = useState<string | null>(null);
  const elegir = useCallback((id: string) => setFijo((f) => (f === id ? null : id)), []);
  useEffect(() => {
    if (!fijo) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setFijo(null); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [fijo]);
  const pdvFijo = fijo ? pdvs.find((p) => p.task_id === fijo) ?? null : null;
  useEffect(() => { if (fijo && !pdvFijo) setFijo(null); }, [fijo, pdvFijo]);
  const marcado = pdvFijo ? pdvFijo.task_id : hl;
  // Arrastrar una tarjeta a otra columna le cambia el estado (como elegirlo en su desplegable).
  const arrastre = useRef<{ p: Pdv; tareas: string[] } | null>(null);
  const [sobre, setSobre] = useState<string | null>(null);
  const deVentas = useMemo(() => new Set(v.estados.filter((e) => e.de_ventas).map((e) => e.status)), [v.estados]);
  // A las columnas de ventas no se arrastra; ni a «Listo para producción» lo que todavía espera a ventas.
  const recibe = (estado: string, d: { p: Pdv; tareas: string[] }) => !deVentas.has(estado)
    && (estado !== LISTO_VENTAS || !d.p.articulos.some((a) => d.tareas.includes(a.task_id) && deVentas.has(a.estado)));
  const soltar = (estado: string) => {
    const d = arrastre.current; arrastre.current = null; setSobre(null);
    if (!d || !recibe(estado, d)) return;
    const tareas = d.tareas.filter((t) => d.p.articulos.find((a) => a.task_id === t)?.estado !== estado);
    if (tareas.length === 1) editar(d.p, tareas[0], 'estado', estado);
    else if (tareas.length) editarGrupo(d.p, tareas, 'estado', estado);
  };
  const onDrag = useCallback((d: { p: Pdv; tareas: string[] } | null) => { arrastre.current = d; if (!d) setSobre(null); }, []);
  return (
    <>
    {pdvFijo && <ResumenPdvFijo p={pdvFijo} v={v} onAbrir={onAbrir} onCerrar={() => setFijo(null)} />}
    <div className={`board prod-board prod-estado-board${pdvFijo ? ' con-fijo' : ''}`}
      onMouseOver={(e) => { const t = (e.target as HTMLElement).closest<HTMLElement>('[data-pdv]')?.dataset.pdv ?? null; if (t !== hl) setHl(t); }}
      onMouseLeave={() => setHl(null)}>
      {marcado && <style>{`.prod-estado-board .card.prod-prod-card[data-pdv="${CSS.escape(marcado)}"] { border-color: var(--accent-ink); box-shadow: 0 0 0 1px var(--accent-ink); background: var(--row-sel); opacity: 1; }
        .prod-estado-board .card.prod-prod-card[data-pdv="${CSS.escape(marcado)}"] .prod-hijos { background: transparent; }`}</style>}
      {cols.map((c) => {
        const color = v.estados.find((e) => e.status === c.estado)?.color;
        const dnd = {
          onDragOver: (e: React.DragEvent) => { if (arrastre.current && recibe(c.estado, arrastre.current)) { e.preventDefault(); if (sobre !== c.estado) setSobre(c.estado); } },
          onDragLeave: (e: React.DragEvent) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setSobre((s) => (s === c.estado ? null : s)); },
          onDrop: (e: React.DragEvent) => { e.preventDefault(); soltar(c.estado); },
        };
        if (colapso.cerrada(c.estado, c.n)) return (
          <div key={c.estado} className={`col collapsed${color ? ' etapa-col' : ''}${sobre === c.estado ? ' over' : ''}`} style={color ? ({ '--e': color } as React.CSSProperties) : undefined} onClick={() => colapso.alternar(c.estado, c.n)} {...dnd}
            title={`${nombreEstado(c.estado)}: ${c.n}. Clic para expandir.`} role="button" aria-label={`Expandir la columna ${nombreEstado(c.estado)}`}>
            <Icon name="chevron" size={14} /><span className="n num">{c.n}</span><span className="vlabel"><EstadoPec estado={c.estado} estados={v.estados} /></span>
          </div>
        );
        return (
          <div key={c.estado} className={`col${sobre === c.estado ? ' over' : ''}`} {...dnd}>
            <div className={`col-head${color ? ' etapa-col' : ''}`} style={color ? ({ '--e': color } as React.CSSProperties) : undefined}>
              <div className="t"><EstadoPec estado={c.estado} estados={v.estados} /><span className="n">{c.n}</span>
                <button className="col-fold" title="Colapsar la columna" aria-label={`Colapsar la columna ${nombreEstado(c.estado)}`} onClick={() => colapso.alternar(c.estado, c.n)}><Icon name="chevron" size={14} /></button></div>
            </div>
            <div className="col-body">
              {c.subgrupos.map((g) => (
                <Fragment key={g.k || '-'}>
                  {g.label && <div className="prod-subgrupo" title={g.campo === 'impresor' ? 'Impresor' : 'Proveedor'}>
                    <span className="ellipsis">{g.k === '\uffff' ? g.label : <>{g.campo === 'impresor' && <span className="muted">imp. </span>}<NombreProveedor>{g.label}</NombreProveedor></>}</span><span className="n">{g.n}</span></div>}
                  {g.pdvs.flatMap((p) => productosDe(p).map((x) => (
                    <TarjetaProducto key={`${p.task_id}:${claveProducto(x)}`} x={x} p={p} v={v} editar={editar} editarGrupo={editarGrupo} onAbrir={onAbrir} onElegir={elegir} onDrag={onDrag}
                      pos={(totales.get(p.task_id) ?? []).indexOf(claveProducto(x)) + 1} total={totales.get(p.task_id)?.length ?? 1} />
                  )))}
                </Fragment>
              ))}
              {!c.n && <div className="small muted" style={{ padding: '4px 4px 8px' }}>—</div>}
            </div>
          </div>
        );
      })}
    </div>
    </>
  );
}
const claveProducto = (x: Producto) => (x.k === 'art' ? x.a.task_id : `g:${x.clave}`);

// El PDV elegido: en qué estados están sus productos, con el link al pedido.
function ResumenPdvFijo({ p, v, onAbrir, onCerrar }: { p: Pdv; v: Vista; onAbrir: (p: Pdv) => void; onCerrar: () => void }) {
  const productos = productosDe(p);
  const porEstado = new Map<string, number>();
  for (const x of productos) for (const e of new Set((x.k === 'art' ? [x.a] : x.talles).map((a) => a.estado))) porEstado.set(e, (porEstado.get(e) ?? 0) + 1);
  const orden = v.estados.map((e) => e.status);
  const estados = [...porEstado.entries()].sort(([a], [b]) => orden.indexOf(a) - orden.indexOf(b));
  return (
    <div className="prod-fijo" role="status">
      {unidadDeTexto(p.unidad) && <UnidadBadge k={unidadDeTexto(p.unidad)!} compact />}
      <b className="prod-npdv" title={`PDV ${p.npdv ?? ''}`}>{p.npdv ?? '—'}</b>
      {p.para_avanzar && <ChipAvanzar desde={p.listo_desde} />}{p.evento && <ChipEvento />}{p.beneficio && <ChipBeneficio />}<ChipNps nps={p.nps} /><ChipMensajes m={p.mensajes} /><IconoBocetoPdv p={p} puede={v.puede_editar && p.editable} /><ChipInterno recordId={p.record_id} /><ChipBultosPdv t={p.bultos} /><ChipFotosReales fotos={p.fotos_reales} />
      <span className="ellipsis prod-fijo-cliente">{p.cliente ?? 'Sin cliente'}</span>
      <span className="muted small">{productos.length === 1 ? '1 producto' : `${productos.length} productos`}{estados.length > 1 ? ` en ${estados.length} estados` : ''}:</span>
      {/* Clic en un estado: lleva a la tarjeta (la columna puede estar lejos o más abajo). */}
      {estados.map(([e, n]) => <button key={e} type="button" className="prod-fijo-estado" title="Ir a la tarjeta"
        onClick={() => document.querySelector(`.prod-estado-board .card.prod-prod-card[data-pdv="${CSS.escape(p.task_id)}"][data-estado="${CSS.escape(e)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' })}>
        <EstadoPec estado={e} estados={v.estados} />{estados.length > 1 && <span className="small muted">{n}</span>}</button>)}
      <span className="grow" />
      {p.record_id && <button type="button" className="btn sm" onClick={() => onAbrir(p)}>Ver pedido</button>}
      <button type="button" className="btn ghost sm icon" onClick={onCerrar} aria-label="Soltar el PDV" title="Soltar (Esc)"><Icon name="x" size={14} /></button>
    </div>
  );
}

const TarjetaProducto = memo(function TarjetaProducto({ x, p, v, editar, editarGrupo, onAbrir, onElegir, onDrag, pos, total }: {
  x: Producto; p: Pdv; v: Vista; editar: (p: Pdv, task: string, c: Campo, valor: unknown) => Promise<void> | void; editarGrupo: EditarGrupo; onAbrir: (p: Pdv) => void; onElegir: (id: string) => void;
  onDrag: (d: { p: Pdv; tareas: string[] } | null) => void; pos: number; total: number;
}) {
  const ed = v.puede_editar && p.editable;
  const arts = x.k === 'art' ? [x.a] : x.talles;
  // Un kit con piezas no se mueve (su estado sale de las piezas), ni lo que espera el anticipo.
  const mueve = ed && arts.every((a) => !a.piezas && a.estado !== 'pendiente de anticipo');
  return (
    <div className="card prod-prod-card abre" data-pdv={p.task_id} data-estado={arts[0]?.estado}
      draggable={mueve} onDragStart={(e) => { if ((e.target as HTMLElement).closest('select, input')) { e.preventDefault(); return; } e.dataTransfer.effectAllowed = 'move'; onDrag({ p, tareas: arts.map((a) => a.task_id) }); }}
      onDragEnd={() => onDrag(null)}
      onClick={(e) => { if (!clicAdentro(e)) onElegir(p.task_id); }} title={`Clic para ver todos los productos del PDV ${p.npdv ?? ""}`}>
      <div className="prod-prod-pdv">
        {unidadDeTexto(p.unidad) && <UnidadBadge k={unidadDeTexto(p.unidad)!} compact />}
        {p.record_id ? <Link to={recordUrl('order', p.record_id)} className="prod-npdv" title={`Ver el pedido del PDV ${p.npdv}`}
          onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); onAbrir(p); } }}>{p.npdv}</Link>
          : <span className="prod-npdv" title={`PDV ${p.npdv ?? ''}`}>{p.npdv ?? '—'}</span>}
        <span className="prod-cliente ellipsis" title={p.cliente ?? undefined}>{p.cliente ?? 'Sin cliente'}</span>
        {p.para_avanzar && <ChipAvanzar desde={p.listo_desde} />}{p.evento && <ChipEvento />}{p.beneficio && <ChipBeneficio />}<ChipNps nps={p.nps} /><ChipMensajes m={p.mensajes} /><IconoBocetoPdv p={p} puede={ed} /><ChipInterno recordId={p.record_id} /><ChipBultosPdv t={p.bultos} /><ChipFotosReales fotos={p.fotos_reales} />
        {total > 1 && <span className="small muted prod-de" title={`Producto ${pos} de ${total} del PDV ${p.npdv ?? ''}`}>{pos} de {total}</span>}
      </div>
      <div className="prod-hijos">
        {x.k === 'art' ? <HijoArticulo a={x.a} p={p} v={v} ed={ed} editar={editar} /> : <HijoTalles g={x} p={p} v={v} ed={ed} editarGrupo={editarGrupo} />}
      </div>
    </div>
  );
});

const TarjetaPdv = memo(function TarjetaPdv({ p, v, editar, editarGrupo, onAbrir, elegido }: {
  p: Pdv; v: Vista; editar: (p: Pdv, task: string, c: Campo, valor: unknown) => Promise<void> | void; editarGrupo: EditarGrupo; onAbrir: (p: Pdv) => void; elegido: boolean;
}) {
  const [todos, setTodos] = useState(false);
  const ed = v.puede_editar && p.editable;
  const listo = p.total > 0 && p.listos >= p.total;
  // Un producto con talles es un solo hijo (con sus talles adentro).
  const productos = productosDe(p);
  const arts = todos ? productos : productos.slice(0, MAX_ARTICULOS);
  const resto = productos.length - arts.length;
  const atrasada = !!p.entrega_real && p.entrega_real < hoyIso() && !listo;
  return (
    <div className={`card prod-pdv-card${p.record_id ? ' abre' : ''}${elegido ? ' sel' : ''}`}
      onClick={(e) => { if (p.record_id && !clicAdentro(e)) onAbrir(p); }} title={p.record_id ? `Ver el pedido del PDV ${p.npdv}` : undefined}>
      <div className="prod-pdv-card-head">
        <div className="row prod-pdv-card-top" style={{ gap: 6, minWidth: 0 }}>
          {unidadDeTexto(p.unidad) && <UnidadBadge k={unidadDeTexto(p.unidad)!} compact />}
          {p.record_id ? <Link to={recordUrl('order', p.record_id)} className="prod-npdv" title={`PDV ${p.npdv}`}>{p.npdv}</Link> : <span className="prod-npdv" title={`PDV ${p.npdv}`}>{p.npdv}</span>}
          <span className="grow" />
          {p.total > 0 && <span className={`prod-avance${listo ? ' ok' : ''}`} title={`${p.listos} de ${p.total} artículos listos`}>{p.listos}/{p.total}</span>}
        </div>
        <div className="prod-cliente ellipsis" title={p.cliente ?? undefined}>{p.cliente ?? 'Sin cliente'}</div>
        <div className="small muted ellipsis">
          <Vendedor p={p} />{[p.creado && `Creado ${fechaCreado(p.creado)}`, p.entrega_prometida && `Pactada ${dia(p.entrega_prometida.slice(0, 10))}`].filter(Boolean).map((x, i) => `${i > 0 || p.owner_id || p.vendedor ? ' · ' : ''}${x}`).join('')}
        </div>
        {/* Las marcas en su renglón, como etiquetas de tarjeta: solo si hay alguna (si no, el renglón no existe) (17/12/2026). */}
        <div className="prod-card-marcas">{p.para_avanzar && <ChipAvanzar desde={p.listo_desde} />}{p.evento && <ChipEvento />}{p.beneficio && <ChipBeneficio />}<ChipNps nps={p.nps} /><ChipMensajes m={p.mensajes} /><IconoBocetoPdv p={p} puede={ed} /><ChipInterno recordId={p.record_id} /><ChipBultosPdv t={p.bultos} /><ChipFotosReales fotos={p.fotos_reales} /></div>
        <div className="row" style={{ gap: 8, justifyContent: 'space-between', minWidth: 0 }}>
          {/* En la tarjeta, todos los que tienen algo del PDV; elegir reasigna el PDV y sus artículos abiertos. */}
          <Asignados ids={p.asignados_todos} personas={v.personas} editable={v.puede_editar} label={`PDV ${p.npdv}`} nota={NOTA_PDV}
            onChange={(ids) => editar(p, p.task_id, 'asignados', ids)} />
          {p.entrega_real && <span className={`small${atrasada ? ' fecha-alerta' : ' muted'}`} title="Entrega real, la de producción">Real {dia(p.entrega_real)}<Corrida pactada={p.entrega_prometida ? p.entrega_prometida.slice(0, 10) : null} real={p.entrega_real} /></span>}
        </div>
      </div>
      <div className="prod-hijos">
        {arts.map((x) => (x.k === 'art' ? <HijoArticulo key={x.a.task_id} a={x.a} p={p} v={v} ed={ed} editar={editar} />
          : <HijoTalles key={`g-${x.clave}`} g={x} p={p} v={v} ed={ed} editarGrupo={editarGrupo} />))}
        {!p.articulos.length && <div className="small muted prod-hijo">Sin artículos abiertos.</div>}
        {(resto > 0 || todos) && productos.length > MAX_ARTICULOS && (
          <button type="button" className="btn ghost xs prod-mas" onClick={() => setTodos(!todos)}>
            {todos ? 'Ver menos' : `+ ${resto} producto${resto === 1 ? '' : 's'} más`}
          </button>
        )}
      </div>
    </div>
  );
});

function HijoArticulo({ a, p, v, ed, editar }: { a: Articulo; p: Pdv; v: Vista; ed: boolean; editar: (p: Pdv, task: string, c: Campo, valor: unknown) => Promise<void> | void }) {
  const prov = etiquetaOpcion(v, 'proveedor', a.proveedor);
  const imp = etiquetaOpcion(v, 'impresor', a.impresor);
  const eligeOc = ed && !a.kit && !ANULADOS.includes(a.estado) && (!!p.ocs_libres?.length || !!a.oc?.length);
  return (
    <div className={`prod-hijo${a.de ? ' prod-hijo-sub' : ''}${CERRADOS.includes(a.estado) ? ' cerrado' : ''}`}>
      <div className="row" style={{ gap: 8, minWidth: 0, alignItems: 'flex-start' }}>
        <FotoProducto url={a.foto} nombre={a.nombre} original={!a.kit} cambiar={ed ? (f) => editar(p, a.task_id, 'pieza_foto', f) : undefined} />
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="prod-hijo-t" title={a.nombre}>{a.nombre}</div>
          <ChipsArticulo a={a} p={p} v={v} onBoceto={ed ? () => editar(p, a.task_id, 'boceto', null) : undefined} />
          <QuitadoFin a={a} puede={ed} resolver={(x) => editar(p, a.task_id, 'quitado', x)} />
          <CantidadFin a={a} puede={ed} resolver={(x) => editar(p, a.task_id, 'cantidad_fin', x)} />
          {!a.notas && <span className="prod-hijo-nota"><Notas a={a} p={p} v={v} /></span>}
          <div className="small muted ellipsis prod-card-provs">
            {[a.cantidad != null && `${a.cantidad.toLocaleString('es-AR')} u.`, a.varios?.includes('proveedor') ? 'varios proveedores' : prov && <NombreProveedor>{prov.label}</NombreProveedor>, a.varios?.includes('impresor') ? 'varios impresores' : imp && <>imp. <NombreProveedor>{imp.label}</NombreProveedor></>,
              (!!a.oc?.length || eligeOc) && <OcCelda compacta ocs={a.oc} libres={p.ocs_libres} editable={eligeOc} onChange={(x) => editar(p, a.task_id, 'oc', x)} nombre={a.nombre} />]
              .filter(Boolean).map((x, i) => <Fragment key={i}>{i > 0 && ' · '}{x}</Fragment>)}
          </div>
        </div>
      </div>
      <div className="row prod-hijo-pie">
        <EstadoCelda a={a} v={v} editable={ed} onChange={(s) => editar(p, a.task_id, 'estado', s)} />
        <Asignados ids={a.asignados} personas={v.personas} editable={v.puede_editar} onChange={(ids) => editar(p, a.task_id, 'asignados', ids)} label={a.nombre} nota={a.piezas ? 'Pasa a todas sus piezas.' : undefined} />
      </div>
    </div>
  );
}

// Un producto con talles en la tarjeta: foto, nombre sin el talle, los talles con su cantidad y, abajo, el estado y quién lo
// tiene (de todos los talles; cambiarlo cambia todos). Cada talle aparte, en la lista.
function HijoTalles({ g, p, v, ed, editarGrupo }: { g: Extract<Producto, { k: 'grupo' }>; p: Pdv; v: Vista; ed: boolean; editarGrupo: EditarGrupo }) {
  const ts = g.talles;
  const set = (c: Campo) => (x: unknown) => editarGrupo(p, ts.map((a) => a.task_id), c, x);
  const cant = ts.reduce((n, a) => n + (a.cantidad ?? 0), 0);
  const prov = comun(ts.map((a) => a.proveedor)), imp = comun(ts.map((a) => a.impresor));
  const provE = prov ? etiquetaOpcion(v, 'proveedor', prov) : null, impE = imp ? etiquetaOpcion(v, 'impresor', imp) : null;
  const ocs = [...new Map(ts.flatMap((a) => a.oc ?? []).map((o) => [o.nombre ?? o.numero, o])).values()];
  const eligeOc = ed && !ts.every((a) => ANULADOS.includes(a.estado)) && (!!p.ocs_libres?.length || !!ocs.length);
  const conNotas = ts.find((a) => a.notas) ?? ts[0];
  return (
    <div className={`prod-hijo${ts.every((a) => CERRADOS.includes(a.estado)) ? ' cerrado' : ''}`}>
      <div className="row" style={{ gap: 8, minWidth: 0, alignItems: 'flex-start' }}>
        <FotoProducto url={ts.find((a) => a.foto)?.foto} nombre={g.nombre} cambiar={ed ? (f) => editarGrupo(p, ts.map((a) => a.task_id), 'pieza_foto', f) : undefined} />
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="prod-hijo-t" title={g.nombre}>{g.nombre}</div>
          <div className="prod-art-chips"><IconoBoceto arts={ts} p={p} puede={ed} /><ChipBoceto a={ts.find((a) => a.sin_logo || a.boceto) ?? ts[0]} onClick={ed ? () => editarGrupo(p, ts.map((a) => a.task_id), 'boceto', null) : undefined} /><ChipNp np={ts.map((a) => a.np).find(Boolean)} /><AvisoLogo estado={ts.map((a) => a.logo).find(Boolean)} /><CostoLogoChip c={g.costo} cantidad={cant} talles={ts.length} />
            {conNotas.notas && <Notas a={conNotas} p={p} v={v} />}</div>
          <TallesResumen ts={ts} v={v} />
          <div className="small muted ellipsis prod-card-provs">
            {[`${cant.toLocaleString('es-AR')} u.`, prov === undefined ? 'varios proveedores' : provE && <NombreProveedor>{provE.label}</NombreProveedor>,
              imp === undefined ? 'varios impresores' : impE && <>imp. <NombreProveedor>{impE.label}</NombreProveedor></>, (!!ocs.length || eligeOc) && <OcCelda compacta ocs={ocs} libres={p.ocs_libres} editable={eligeOc} onChange={set('oc')} nombre={g.nombre} />]
              .filter(Boolean).map((x, i) => <Fragment key={i}>{i > 0 && ' · '}{x}</Fragment>)}
          </div>
        </div>
      </div>
      <div className="row prod-hijo-pie">
        <EstadoTalles ts={ts} v={v} editable={ed} onChange={set('estado')} nombre={g.nombre} />
        <Asignados ids={[...new Set(ts.flatMap((a) => a.asignados))]} personas={v.personas} editable={v.puede_editar} onChange={set('asignados')} label={g.nombre} nota="Pasa a todos sus talles." />
      </div>
    </div>
  );
}
