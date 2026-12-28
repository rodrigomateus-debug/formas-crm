import { useMemo, useState, type ReactNode } from 'react';
import { http, useMeta, tienePerfil, soloMira, useToast, useAsync, fmtMoneyExact, Icon, Cargando } from '../lib';
import { EstadoClickup, PersonaProd, TallesProducto, ocElegida, type PersonaProduccion, type OcRef } from '../components';
import { ChipGenerico, type TipoGenerico } from '../genericos';
import { ChipBoceto } from '../bocetoProduccion';
import { bocetosPorProducto, ultimoBoceto, type Boceto as EstadoBoceto } from '../../../src/worker/bocetoRegla';
import { opcionesDeBoceto, productosParaElegir } from '../talles';
import { MostrarOcultar } from '../botones';
import { MenuMas, type AccionMas } from '../MenuMas';
import { Select } from '../Select';
import { AmpliarFoto, cambiarFotoDelPedido, FotoProducto, type CambiarFoto } from '../FotoProducto';
import { NotasDelProducto, useCambioNotas, type ResumenNotas } from '../notasProducto';
import { LogoProducto, logoDe, marcarSinLogo, useLogos } from './Logos';
import { Boceteador, useBoceteadorDeLink, usePuedeBocetear, type AbrirBoceteador } from './Boceteador';
import { CasillaSinLogo, AvisoSubida, BocetoChips, BocetoVisor, BotonArchivos, BotonBocetoProducto, FilaCliente, SoltarBocetos, usePuedeMandarCliente, VentanaCliente, type AbrirCliente, useBocetos, useSubirBocetos, type Boceto, type ProductoRef } from './Bocetos';
import { useCambioArchivos } from './CargarAdjunto';
import { BotonNp, ChipNpProducto, ModalNp, useNp } from './NpProveedor';

// La orden de compra de Finnegans de cada producto (por su código o elegida a mano en Producción, ordenescompra.ts): acceso directo a la OC en Finnegans
// GO, o «Sin OC» si todavía no tiene ninguna (pedido de Rodrigo del 17/11/2026).
function OcProducto({ ocs }: { ocs?: OcRef[] }) {
  if (!ocs?.length) return <span className="oc-boton sin" title="Ninguna orden de compra de Finnegans tiene este producto para este pedido">Sin OC</span>;
  return <>{ocs.map((o) => {
    const title = [o.nombre, o.proveedor, ocElegida(o)].filter(Boolean).join(' · ');
    return o.url
      ? <a key={o.nombre ?? o.numero} href={o.url} target="_blank" rel="noreferrer" className="btn ghost sm oc-boton" title={`${title} — abrir en Finnegans`}><Icon name="receipt" size={15} />{o.numero}<Icon name="external" size={13} /></a>
      : <span key={o.nombre ?? o.numero} className="oc-boton" title={title}>{o.numero}</span>;
  })}</>;
}

interface ProductRow { code: string | null; name: string; description: string | null; image_url: string | null; quantity: number | null; unit_price: number | null; discount: number; currency: string; subtotal: number | null; status?: string | null; status_color?: string | null; asignados?: PersonaProduccion[]; oc?: OcRef[];
  tipo?: 'producto' | 'servicio';   // servicio: envío, setup, un adicional… no se produce, así que va sin logo, boceto ni estado
  clickup_task?: string | null;
  boceto?: EstadoBoceto | null;     // Producción lo tiene en marcha y falta el boceto o está sin aprobar
  sku?: string | null; notas?: ResumenNotas | null;   // las notas de Producción del SKU (notasProducto.tsx); los genéricos no tienen
  talle?: string | null; grupo?: string | null       // una prenda en varios talles (talles.ts): los talles de un producto comparten `grupo`
  sin_renglon?: boolean                               // un artículo de Producción que no está en el pedido de Finnegans: va sin precio
  sin_logo?: boolean;                                 // se entrega liso: ni logo ni boceto (sinLogo.ts)
  quitado_fin?: string | null;                        // se sacó del pedido en Finnegans y Producción todavía no lo anuló (cambiosFinnegans.ts)
  generico?: TipoGenerico | null }                     // SKU genérico: el nombre es la descripción del renglón y va el tipo corto (genericos.tsx)
export interface OrderProducts { pedido: string | null; configured: boolean; clickup?: boolean; source?: 'finnegans' | 'clickup' | null; error: string | null; items: ProductRow[]; total: number; currency: string; tax_included: boolean; cotizacion_fotos?: string[];
  produccion?: { asignados: PersonaProduccion[]; listos: number; total: number } | null;
  grupos?: Record<string, { nombre: string }> }   // el nombre sin el talle de cada producto con talles

// Productos con talle (pedido de Rodrigo del 20/11/2026; talles.ts, docs/TALLES.md): una prenda en varios talles es un solo
// producto, con un logo y un boceto, la cantidad de todos los talles y el desglose («XS 3 · S 4 · M 8»). «Ver talles» muestra
// cada renglón. Solo junta talles del mismo producto, color y material.
type EntradaProducto = { k: 'item'; it: ProductRow } | { k: 'grupo'; clave: string; nombre: string; talles: ProductRow[] };
function entradasDe(d: OrderProducts | null | undefined) {
  const out: EntradaProducto[] = [];
  for (const it of d?.items ?? []) {
    const g = it.grupo ? d?.grupos?.[it.grupo] : undefined;
    const ult = out[out.length - 1];
    if (!g) out.push({ k: 'item', it });
    else if (ult?.k === 'grupo' && ult.clave === it.grupo) ult.talles.push(it);
    else out.push({ k: 'grupo', clave: it.grupo!, nombre: g.nombre, talles: [it] });
  }
  // Dos renglones genéricos pueden compartir SKU. El estado de apertura es de la fila, no del SKU.
  const veces = new Map<string, number>();
  return out.map((x) => {
    const clave = claveEntrada(x);
    const n = (veces.get(clave) ?? 0) + 1;
    veces.set(clave, n);
    return { ...x, key: clave + ':' + n };
  });
}
// Entregado: el estado de Producción del producto (el de todos sus talles). Los entregados van al final, plegados y en gris
// (pedido de Rodrigo del 17/12/2026: «deberían aparecer todos los productos, incluso los entregados»).
const esEntregado = (it: ProductRow) => /^entregad/i.test((it.status ?? '').trim());
const entradaEntregada = (x: EntradaProducto) => (x.k === 'item' ? esEntregado(x.it) : x.talles.every(esEntregado));
const claveEntrada = (x: EntradaProducto) => (x.k === 'item' ? `i-${x.it.clickup_task || x.it.code || x.it.name}` : `g-${x.clave}`);
// El boceto y el logo de un producto van con su código (o su nombre); el de un producto con talles, con el de su primer talle.
const claveProducto = (it: ProductRow) => it.code || it.name;
// Productos del pedido, de Finnegans: foto, nombre, descripción, cantidad y precio. Si Finnegans no tiene los renglones,
// los artículos del PDV de ClickUp (producto, cantidad, código y estado de producción, sin precio).
// En la vista previa se ven los primeros 3 productos y en la ficha los primeros 5; «Ver más» despliega el resto.
// El total es siempre el de todos. `onCambio`: se subió, aprobó, cambió o quitó un boceto (en la vista previa, el tablero
// se vuelve a pedir para que el «3/5» de la tarjeta se actualice enseguida; aviso de Rodrigo del 13/11/2026).
type Props = { recordId: number; max: number; onCambio?: () => void; empresas?: string };
export function ProductsCard(props: Props) {
  const { recordId } = props;
  const res = useAsync(() => http<OrderProducts>('GET', `/records/order/${recordId}/products`), [recordId]);
  return <ProductosPedido {...props} res={res} />;
}

// En la versión celular se usa useCarga para actualizar los renglones al volver a la app.
export function ProductosPedido({ recordId, max, onCambio, empresas = '', res }: Props & {
  res: { data?: OrderProducts | null; error?: string; loading: boolean; reload: () => void };
}) {
  // Se cargó o cambió una nota de producto: el aviso del producto se actualiza.
  useCambioNotas(() => res.reload());
  const [all, setAll] = useState(false);
  const d = res.data;
  const items = d?.items ?? [];
  // Cada producto una vez: los talles de una prenda, juntos.
  const entradas = useMemo(() => entradasDe(d), [d]);
  // Primero los que faltan entregar (de ellos, los primeros `max`); los entregados, siempre, plegados al final.
  const pendientes = useMemo(() => entradas.filter((x) => !entradaEntregada(x)), [entradas]);
  const entregadas = useMemo(() => entradas.filter(entradaEntregada), [entradas]);
  const shown = all ? pendientes : pendientes.slice(0, max);
  const [abiertas, setAbiertas] = useState<Map<string, boolean>>(new Map());
  const [verTalles, setVerTalles] = useState<Set<string>>(new Set());
  // Bocetos de cada producto (PDF o foto en Drive); se suben con el botón o soltándolos encima del recuadro.
  const toast = useToast();
  const bo = useBocetos('order', recordId, empresas);
  const [ver, setVer] = useState<Boceto | null>(null);
  const [subidos, setSubidos] = useState<Boceto[] | undefined>();
  const abrir = (b: Boceto | null, recien?: Boceto[]) => { setSubidos(recien); setVer(b); };
  const cambio = () => { bo.reload(); res.reload(); onCambio?.(); };   // también los productos: la marca «Falta boceto» sale de ahí
  // Los servicios (envío, setup de logo, un adicional) no llevan boceto ni logo.
  const esServicio = (it: ProductRow) => it.tipo === 'servicio';
  const productosNp = useMemo(() => productosParaElegir(d?.items ?? [], d?.grupos), [d]);
  const productos: ProductoRef[] = productosNp;
  // NP del proveedor (NpProveedor.tsx): uno general y, si hace falta, uno por producto. `npFoco`: abierto desde un producto.
  const np = useNp(recordId);
  const [npAbierto, setNpAbierto] = useState<{ foco: string | null } | null>(null);
  const nServicios = items.filter(esServicio).length;
  const nProductos = entradas.filter((x) => x.k === 'grupo' || !esServicio(x.it)).length;
  const { meta } = useMeta();
  const me = meta.me;
  const numero = np.data && soloMira(meta) ? { ...np.data, puede_cargar: false } : np.data;
  const admin = me.role === 'admin' && !soloMira(meta);
  // Notas de producto: las escriben Producción y los administradores (notasproducto.ts).
  const puedeNotas = !soloMira(meta) && (admin || tienePerfil(me, 'produccion'));
  // Solo un administrador cambia el tipo de un renglón; vale para ese código en este pedido.
  const cambiarTipo = async (it: ProductRow) => {
    const tipo = esServicio(it) ? 'producto' : 'servicio';
    try {
      await http('PUT', `/records/order/${recordId}/products/tipo`, { code: it.code, tipo });
      toast(tipo === 'servicio' ? 'Queda como servicio: no se produce ni lleva logo' : 'Queda como producto');
      res.reload(); onCambio?.();
    } catch (e) { toast((e as Error).message, true); }
  };
  // Al terminar de subir, se abre el primero en el visor para ver que quedó bien.
  const sub = useSubirBocetos('order', recordId, productos, (s) => { cambio(); abrir(s[0], s); });
  // El logo original de cada producto (logos.ts): el elegido, o el que se sugiere de la empresa.
  const lg = useLogos('order', recordId, empresas);
  // Se cargó un boceto o un logo desde la conversación del pedido (CargarAdjunto.tsx).
  useCambioArchivos(recordId, () => { bo.reload(); lg.reload(); res.reload(); onCambio?.(); });
  const bocetos = bo.data?.bocetos ?? [];
  const bocetosDe = useMemo(() => {
    const listas = bocetosPorProducto(bo.data?.bocetos ?? [], entradas.map((x) => (x.k === 'item' ? { nombre: x.it.name, claves: [claveProducto(x.it)] } : { nombre: x.nombre, claves: x.talles.map(claveProducto) })));
    return new Map(entradas.map((x, i) => [x.key, listas[i]]));
  }, [bo.data, entradas]);
  // Sin producto: los que no son de ninguno (los de cualquier talle de un producto son de ese producto).
  const sinProducto = bocetos.filter((b) => ![...bocetosDe.values()].some((l) => l.includes(b)));
  // Con cuál se abre el Boceteador para un producto: el mismo código puede ser de dos (genéricos), así que va la opción.
  const opciones = useMemo(() => opcionesDeBoceto(d?.items ?? [], d?.grupos), [d]);
  const edita = usePuedeBocetear() && !soloMira(meta);
  const puedeSubir = !!bo.data?.configurado && !soloMira(meta);
  // El Boceteador adentro del Hub: uno nuevo, o cambiarle algo a uno del pedido (Boceteador.tsx).
  const puedeBocetear = edita && puedeSubir;
  const [boceteador, setBoceteador] = useState<AbrirBoceteador | null>(null);
  useBoceteadorDeLink(`/orders/${recordId}`, puedeBocetear, setBoceteador);
  // Mandarle los bocetos al cliente y anotar qué contestó (BocetosCliente.tsx).
  const puedeCliente = usePuedeMandarCliente();
  const [cliente, setCliente] = useState<AbrirCliente | null>(null);
  const usar = async (b: Boceto, key: string) => {
    const p = productos.find((x) => x.key === key);
    try { await http('POST', `/bocetos/${b.id}/usar`, { order_id: recordId, producto: p?.key ?? null, producto_nombre: p?.nombre ?? b.producto_nombre }); toast('Boceto agregado al pedido'); cambio(); }
    catch (e) { toast((e as Error).message, true); }
  };
  const pg = sub.progreso;
  const deClickup = d?.source === 'clickup';
  const empty = d?.error ? `No se pudieron leer los productos: ${d.error}`
    : !d?.pedido && !d?.clickup ? 'Este pedido no tiene pedido de Finnegans ni PDV de ClickUp asociado.'
    : !d?.configured && !d?.clickup ? 'Falta conectar Finnegans (Configuración → Integraciones).'
    : 'Ni Finnegans ni ClickUp tienen productos para este pedido (pasa con los anulados).';
  // Las acciones del «⋯» de cada renglón (pedido de Rodrigo del 16/12/2026): por ahora solo para administradores, y es
  // donde van las acciones del producto que se sumen. Sin acciones, el «⋯» no aparece.
  const accionesProducto = (it: ProductRow): AccionMas[] => {
    const out: AccionMas[] = [];
    if (admin && it.code) {
      out.push(esServicio(it)
        ? { label: 'Pasar a producto', icon: 'box', title: 'En este pedido, este renglón es mercadería que se produce y se entrega', onClick: () => cambiarTipo(it) }
        : { label: 'Pasar a servicio', icon: 'receipt', title: 'No es un producto sino un cobro (envío, setup, un adicional): no se produce ni lleva logo', onClick: () => cambiarTipo(it) });
    }
    return out;
  };
  // La prenda comparte las acciones entre todos los talles, incluso los bocetos cargados con el código de otro talle.
  const entrada = (x: (typeof entradas)[number]) => {
    const filas = x.k === 'item' ? [x.it] : x.talles;
    const it = filas[0];
    const nombre = x.k === 'item' ? it.name : x.nombre;
    const clave = claveProducto(it);
    const liso = filas.some((t) => t.sin_logo);
    const llevaLogo = async () => {
      try { await marcarSinLogo(recordId, clave, nombre, false); toast('Listo: ahora lleva logo'); lg.reload(); cambio(); }
      catch (e) { toast((e as Error).message, true); }
    };
    const nota = filas.find((t) => t.notas) ?? it;
    const ocs = [...new Map(filas.flatMap((t) => t.oc ?? []).map((o) => [o.nombre ?? o.numero, o])).values()];
    const k = x.key;
    const plegable = entradas.length > 1 || entradaEntregada(x);
    const abierto = !plegable || (abiertas.get(k) ?? x === pendientes[0]);
    const claves = filas.map(claveProducto);
    const archivos = bocetosDe.get(k) ?? [];
    const opcion = opciones.find((o) => o.nombre === nombre && claves.some((c) => o.claves.includes(c)));
    // El logo elegido puede estar guardado con el código de cualquiera de sus talles.
    const claveLogo = claves.find((c) => logoDe(lg.data, c).logo) ?? clave;
    const progreso = pg && pg.fase !== 'leyendo' && pg.producto === clave && (!pg.productoNombre || pg.productoNombre === nombre) ? pg : null;
    // La foto se cambia si el producto ya tiene su artículo en Producción: ahí queda guardada.
    const tarea = filas.find((t) => t.clickup_task)?.clickup_task;
    const cambiarFoto = edita && tarea ? async (f: FormData | null) => {
      try { await cambiarFotoDelPedido(recordId, tarea, f); } catch (e) { toast((e as Error).message, true); throw e; }
      toast(f ? 'Listo: foto cargada' : 'Listo: se sacó la foto cargada');
      res.reload(); onCambio?.();
    } : undefined;
    const notas = <NotasDelProducto sku={nota.sku} resumen={nota.notas} nombre={nombre} foto={nota.image_url} recordId={recordId}
      taskId={nota.clickup_task} puedeAgregar={abierto && puedeNotas} textoAgregar={productos.length > 1 ? 'Nota' : 'Agregar nota'} />;
    return (
      <ProductoPedido key={k} x={x} cambiarFoto={cambiarFoto} archivo={ultimoBoceto(archivos)} plegable={plegable} abierto={abierto}
        onAbrir={() => setAbiertas((v) => new Map(v).set(k, !abierto))}
        detalleTalles={verTalles.has(k)} onTalles={() => setVerTalles((v) => { const n = new Set(v); if (n.has(k)) n.delete(k); else n.add(k); return n; })}
        total={entradas.length === 1 && !deClickup && d?.currency === it.currency ? d.total : undefined}
        menu={x.k === 'item' && <MenuMas label={`Más acciones de ${nombre}`} items={accionesProducto(it)} />}>
        {!esServicio(it) && <>
          {abierto && <div className="producto-compra">
            <div className="producto-ocs"><OcProducto ocs={ocs} /></div>
            <ChipNpProducto np={numero} claves={filas.map(claveProducto)} onAbrir={() => setNpAbierto({ foco: productos.length > 1 ? clave : null })} />
          </div>}
          {/* Plegado, la orden de compra y el aviso de las notas siguen a la vista (Ro, 23/12/2026). En los entregados, al abrir. */}
          {!abierto && !entradaEntregada(x) && <div className="producto-compra">
            <div className="producto-ocs"><OcProducto ocs={ocs} /></div>
            {notas}
          </div>}
          {/* «Logo» y «Boceto» siempre a la vista, también plegado, con lo que ya está en verde (23/12/2026). En los entregados, al abrir. */}
          {(abierto || !entradaEntregada(x)) && liso && <div className="producto-acciones"><CasillaSinLogo nombre={nombre} onLleva={edita ? llevaLogo : undefined} />{abierto && notas}</div>}
          {(abierto || !entradaEntregada(x)) && !liso && <div className="producto-acciones">
            <LogoProducto compacto puede={edita} type="order" recordId={recordId} producto={claveLogo} productoNombre={nombre} res={lg.data} onCambio={() => { lg.reload(); cambio(); }} />
            {progreso ? <span className="boceto-subiendo" aria-hidden><span className="spinner"><Cargando icono /></span>{progreso.fase === 'subiendo' ? `Subiendo… ${Math.round(progreso.pct * 100)} %` : 'Guardando en Drive…'}</span>
              : bo.data && <BotonBocetoProducto nombre={nombre} lista={archivos} talles={x.k === 'grupo'} puede={edita && puedeSubir} subiendo={sub.subiendo}
                  motivo={edita && !puedeSubir ? 'Falta elegir la carpeta de Drive (Configuración → Integraciones)' : undefined}
                  onVer={(b) => abrir(b)} onModificar={(b) => setBoceteador({ repetir: `boceto:${b.id}`, entero: true, producto: opcion?.id ?? clave })}
                  onNuevo={puedeBocetear ? () => setBoceteador({ producto: opcion?.id ?? clave }) : undefined}
                  onCliente={puedeCliente ? (b, ver) => setCliente({ ver, soloBoceto: b.id }) : undefined}
                  onArchivos={(f) => sub.elegir(f, { key: clave, nombre })} />}
            {abierto && notas}
          </div>}
        </>}
      </ProductoPedido>
    );
  };
  return (
    <SoltarBocetos className="panel assoc-card soltar productos-pedido" onArchivos={(f) => {
      if (puedeSubir) sub.elegir(f);
      else if (!soloMira(meta)) toast('Para subir bocetos falta elegir la carpeta de Drive (Configuración → Integraciones).', true);
    }}>
      <div className="panel-head productos-cab">
        <h3>Productos <span className="productos-contador">{nProductos}</span>
          {!!nServicios && <span className="muted small"> + {nServicios} {nServicios === 1 ? 'servicio' : 'servicios'}</span>}
          {!!entregadas.length && <span className="muted small"> · {entregadas.length} {entregadas.length === 1 ? 'entregado' : 'entregados'}</span>}
        </h3>
        {productos.length > 0 && ((productos.length > 1 && numero?.general) || !pendientes.length) &&
          <BotonNp np={numero} onAbrir={() => setNpAbierto({ foco: null })} />}
        {puedeSubir && productos.length > 0 && <BotonArchivos onArchivos={sub.elegir} disabled={sub.subiendo} className="btn primary sm"
          title="Subir bocetos (PDF o fotos). También podés soltarlos encima"
          disparador={puedeBocetear && !sub.subiendo ? (elegir) => (
            <MenuMas principal="Boceto" items={[
              { label: 'Nuevo boceto', icon: 'boceto', onClick: () => setBoceteador({}) },
              { label: 'Subir bocetos', icon: 'upload', onClick: elegir },
            ]} />
          ) : undefined}>
          <Icon name="upload" size={15} />{sub.subiendo ? 'Subiendo…' : 'Subir bocetos'}
        </BotonArchivos>}
      </div>
      {pg && !sub.cuadro && <div className="panel-body" style={{ paddingTop: 0 }}><AvisoSubida p={pg} /></div>}
      {/* Quién lo tiene en producción (asignado en ClickUp), con su foto: a quién preguntarle cómo viene. */}
      {deClickup && items.length > 0 && <div className="panel-body small muted" style={{ paddingTop: 0 }}>Según ClickUp: {d?.pedido ? `el pedido ${d.pedido} no tiene renglones en Finnegans` : 'este PDV no tiene pedido de Finnegans'}, así que van sin precio.</div>}
      <FilaCliente ultimos={[...[...bocetosDe.values()], sinProducto].map((l) => ultimoBoceto(l)).filter((b): b is Boceto => !!b)} onAbrir={setCliente} />
      {shown.map(entrada)}
      {entregadas.map(entrada)}
      {(d?.cotizacion_fotos?.length ?? 0) > 0 && (
        <div className="assoc-item" style={{ flexDirection: 'column', gap: 6 }}>
          <div className="small muted">{items.length ? 'Fotos de la cotización del STP que no se pudieron atribuir a un producto' : 'Fotos de la cotización del STP'}</div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {d!.cotizacion_fotos!.map((u) => (
              <AmpliarFoto key={u} url={u} nombre="la cotización" className="product-img"><img src={u} alt="" loading="lazy" onError={(e) => { (e.currentTarget.parentElement as HTMLElement).classList.add('broken'); }} /></AmpliarFoto>
            ))}
          </div>
        </div>
      )}
      {pendientes.length > max && (
        <div className="panel-body"><MostrarOcultar abierto={all} onClick={() => setAll(!all)}>{all ? 'Ver menos' : `Ver más (${pendientes.length - max})`}</MostrarOcultar></div>
      )}
      {items.length > 0 && !deClickup && (
        <div className="assoc-item product-total">
          <span className="grow">Total{d!.tax_included ? '' : ' sin IVA'}</span>
          <b className="num">{fmtMoneyExact(d!.total, d!.currency)}</b>
        </div>
      )}
      {res.error && <div role="alert" className="panel-body small">{res.error} <button type="button" className="btn sm" onClick={res.reload}>Reintentar</button></div>}
      {!items.length && !res.error && <div className="panel-body muted small">{res.loading ? <Cargando chico texto="Buscando los productos…" /> : empty}</div>}
      {sinProducto.length > 0 && (
        <div className="assoc-item" style={{ flexDirection: 'column', gap: 4 }}>
          <div className="small muted">Bocetos sin producto (abrilos para elegir a cuál van)</div>
          <BocetoChips lista={sinProducto} onAbrir={(b) => abrir(b)} />
        </div>
      )}
      {(bo.data?.de_negocios.length ?? 0) > 0 && (
        <div className="assoc-item" style={{ flexDirection: 'column', gap: 6 }}>
          <div className="small muted">Bocetos de negocios de esta empresa (hechos antes del pedido)</div>
          {bo.data!.de_negocios.map((b) => (
            <div key={b.id} className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <BocetoChips lista={[b]} onAbrir={(x) => abrir(x)} />
              <span className="small ellipsis grow" title={`Negocio: ${b.negocio}`}>{b.producto_nombre || b.nombre} · {b.negocio}</span>
              <Select className="input sm" style={{ width: 170 }} value="" aria-label="Usar en el producto" onChange={(e) => e.target.value && usar(b, e.target.value)}>
                <option value="">Usar para…</option>
                {productos.map((p) => <option key={p.key} value={p.key}>{p.nombre}</option>)}
              </Select>
            </div>
          ))}
        </div>
      )}
      {bo.data && !bo.data.configurado && items.length > 0 && <div className="panel-body small muted">Para subir bocetos falta elegir la carpeta de Drive (Configuración → Integraciones).</div>}
      {sub.cuadro}
      {npAbierto && numero && (numero.puede_cargar
        ? <ModalNp recordId={recordId} np={numero} productos={productosNp} foco={npAbierto.foco} onClose={() => setNpAbierto(null)} onGuardado={() => { np.reload(); onCambio?.(); }} />
        : null)}
      {ver && <BocetoVisor key={ver.id} b={ver} esPedido productos={productos} subidos={subidos} onIr={(b) => setVer(bocetos.find((y) => y.id === b.id) ?? b)}
        onClose={() => abrir(null)} onCambio={cambio} logos={{ type: 'order', recordId, res: lg.data, onCambio: () => lg.reload() }}
        onBoceteador={puedeBocetear ? (b) => { abrir(null); setBoceteador({ repetir: `boceto:${b.id}`, entero: true, producto: b.producto ?? undefined }); } : undefined} />}
      {cliente && <VentanaCliente type="order" recordId={recordId} {...cliente} onCerrar={() => setCliente(null)} onCambio={cambio} />}
      {boceteador && <Boceteador type="order" recordId={recordId} {...boceteador} onClose={() => setBoceteador(null)} onGuardado={(b) => { setBoceteador(null); cambio(); abrir(b, [b]); }} />}
    </SoltarBocetos>
  );
}

const qty = (n: number) => n.toLocaleString('es-AR', { maximumFractionDigits: 2 });

// El resumen siempre queda a la vista. Desplegar una fila no vuelve a pedir datos al servidor.
function ProductoPedido({ x, archivo, plegable, abierto, onAbrir, detalleTalles, onTalles, total, menu, cambiarFoto, children }: {
  x: EntradaProducto; archivo: Boceto | null; plegable: boolean; abierto: boolean; onAbrir: () => void;
  detalleTalles: boolean; onTalles: () => void; total?: number; menu?: ReactNode; cambiarFoto?: CambiarFoto; children: ReactNode;
}) {
  const filas = x.k === 'item' ? [x.it] : x.talles;
  const it = filas[0];
  const nombre = x.k === 'item' ? it.name : x.nombre;
  const foto = filas.find((t) => t.image_url)?.image_url;
  const cantidad = filas.some((t) => t.quantity != null) ? filas.reduce((n, t) => n + (t.quantity ?? 0), 0) : null;
  const subtotal = filas.some((t) => t.subtotal != null) ? filas.reduce((n, t) => n + (t.subtotal ?? 0), 0) : null;
  const unPrecio = filas.every((t) => t.unit_price != null && t.unit_price === it.unit_price && t.discount === it.discount);
  const estados = [...new Map(filas.filter((t) => t.status).map((t) => [t.status!, t])).values()];
  const asignados = [...new Map(filas.flatMap((t) => t.asignados ?? []).map((p) => [p.id, p])).values()];
  const entregado = entradaEntregada(x);
  const mismoEstado = filas.every((t) => t.status === it.status);
  const cantidadTexto = cantidad == null ? 'Cantidad sin cargar' : qty(cantidad) + (cantidad === 1 ? ' unidad' : ' unidades');
  // Con un boceto cargado, o si falta, lo dice el casillero de abajo: la marca no lo repite (queda para «No lleva boceto» y lo que
  // Producción marcó sin archivo).
  const marca = filas.find((t) => t.boceto)?.boceto;
  const boceto: EstadoBoceto | null | undefined = archivo || marca === 'falta' ? null : marca;
  const sinRenglon = filas.find((t) => t.quitado_fin) ?? filas.find((t) => t.sin_renglon);
  return (
    <div className={`assoc-item product-item${abierto ? ' abierto' : ' plegado'}${entregado ? ' producto-entregado' : ''}`}>
      <div className="producto-cabecera">
        <FotoProducto url={foto} nombre={nombre} cambiar={cambiarFoto} clase="product-img" vacia="none" icono={22} />
        <div className="producto-info">
          <div className="producto-titulo">
            {plegable
              ? <button type="button" className="product-name" aria-expanded={abierto} onClick={onAbrir}>
                  <span>{nombre}</span><span className={`mostrar-flecha${abierto ? ' abierta' : ''}`}><Icon name="chevron" size={16} /></span>
                </button>
              : <span className="product-name">{nombre}</span>}
            {abierto && menu}
          </div>
          <div className="producto-cantidad">
            <span>{cantidadTexto}</span>
            {unPrecio && <> × {fmtMoneyExact(it.unit_price, it.currency)}{it.discount ? ` · ${qty(it.discount)} % de descuento` : ''}</>}
            {x.k === 'item' && it.code && it.code !== it.name && <> · {it.code}</>}
          </div>
          {x.k === 'item' && <ChipGenerico g={it.generico} />}
          {it.tipo === 'servicio' && <span className="chip-servicio" title="No se produce ni se entrega. Suma en el total y se factura igual.">Servicio</span>}
          {sinRenglon && (sinRenglon.quitado_fin
            ? <span className="chip-servicio chip-quitado-fin" title={`Se sacó del pedido de venta en Finnegans el ${new Date(sinRenglon.quitado_fin).toLocaleDateString('es-AR')}. Producción lo anula o lo mantiene desde su pantalla.`}>Quitado en Finnegans</span>
            : <span className="chip-servicio chip-sin-renglon" title="Está en Producción pero no en el pedido de venta de Finnegans. Va sin precio y no suma en el total.">No está en Finnegans</span>)}
          {abierto && x.k === 'grupo' &&
            <button type="button" className="producto-talles" aria-expanded={detalleTalles} onClick={onTalles}
              title={detalleTalles ? 'Ocultar talles' : 'Ver talles'}>
              <TallesProducto talles={filas} /><Icon name="down" size={15} />
            </button>}
          {subtotal != null && subtotal !== total && <b className="producto-subtotal num">{fmtMoneyExact(subtotal, it.currency)}</b>}
        </div>
      </div>
      {abierto && x.k === 'grupo' && detalleTalles && <div className="product-talles-lista">
        {filas.map((t, i) => (
          <div key={i} className="product-talle-fila small">
            <span className="prod-talle grande">{t.talle}</span>
            <span className="num">{t.quantity != null ? qty(t.quantity) + ' u.' : '—'}</span>
            {t.unit_price != null && <span className="muted">× {fmtMoneyExact(t.unit_price, t.currency)}{t.discount ? ` · −${qty(t.discount)} %` : ''}</span>}
            {t.subtotal != null && <b className="num">{fmtMoneyExact(t.subtotal, t.currency)}</b>}
            {(t.code || (!mismoEstado && t.status)) && <div className="producto-talle-datos">
              <span className="muted">{t.code}</span>
              {!mismoEstado && t.status && <EstadoClickup estado={t.status} color={t.status_color} />}
            </div>}
          </div>
        ))}
      </div>}
      {(estados.length > 0 || asignados.length > 0 || boceto) && <div className="producto-estado">
        {entregado && !abierto ? <span className="chip-entregado"><Icon name="check" size={12} />Entregado</span>
          : estados.map((t) => <EstadoClickup key={t.status} estado={t.status!} color={t.status_color} />)}
        {!(entregado && !abierto) && <ChipBoceto a={{ estado: it.status ?? '', boceto }} />}
        {asignados.length > 0 && <span className="producto-asignados">{asignados.map((p) => (
          <span key={p.id} className="user-inline" title={`Lo tiene ${p.nombre}`}><PersonaProd p={p} size="xs" />{p.nombre.split(' ')[0]}</span>
        ))}</span>}
      </div>}
      {abierto && x.k === 'item' && it.description && <div className="small muted clamp-2" title={it.description}>{it.description}</div>}
      {children}
    </div>
  );
}
