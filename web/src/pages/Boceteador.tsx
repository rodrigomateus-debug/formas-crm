import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { Cargando, http, useAsync, useMeta, useToast, Icon, cabecerasVerComo, type ObjectType } from '../lib';
import { Beta } from '../beta';
import { Modal } from '../components';
import { Select } from '../Select';
import { subir, type Boceto } from './Bocetos';
import { EVENTO_ARCHIVOS } from './CargarAdjunto';
import { productosParaElegir, type RenglonPedido } from '../talles';

// El Boceteador de Formas adentro del Hub (Ro, 21/12/2026). «Nuevo boceto» lo abre entero con los datos del pedido; «Repetir con
// cambios» muestra solo la ficha del boceto anterior al lado de lo poco que cambia (cantidad y observaciones; el PDV sale del
// pedido), con el logo, la medida y el boceto fijos. Al guardar, el PDF queda en el pedido para aprobar, junto con sus datos
// para volver a abrirlo. El Boceteador es una página aparte (repo boceteador-de-logos) y se habla con mensajes.

const PAGINA = 'https://formas-bocetos-con-logo.pages.dev';
const URL_BOCETEADOR = `${PAGINA}/generador-bocetos`;

interface Hoja { medida: string; tecnica: string; posicion: string; obslogo: string; logo: string | null; foto: boolean; fondo: string; colores: string; nombres: boolean }
interface Resumen { pdv: string; fecha: string; cliente: string; ejecutivo: string; producto: string; cantidad: string; color: string; obsprod: string; hojas: Hoja[] }
interface Datos {
  pdv: string; cliente: string; ejecutivo: string; fecha: string;
  repetir: { clave: string; boceto_id: number | null; nombre: string; url: string; tiene_datos: boolean; producto: string | null; producto_nombre: string | null; de: string | null; mismo: boolean; version: number | null } | null;
}
type Campos = Record<string, string | string[]>;

// Se ofrece a quien puede escribir (no a «Solo mira» ni viendo el Hub como otro).
export function usePuedeBocetear() {
  const { meta } = useMeta();
  return meta.me.role !== 'viewer' && !meta.real_user;
}

// Pedidos al Boceteador: cada uno con su número; contesta «hub-listo» o «hub-error» con el mismo.
function usePuente() {
  const marco = useRef<HTMLIFrameElement>(null);
  const espera = useRef(new Map<number, { ok: (x: any) => void; mal: (e: Error) => void }>());
  const abierto = useRef<{ listo: Promise<void>; avisar: () => void } | null>(null);
  if (!abierto.current) { let avisar = () => {}; const listo = new Promise<void>((r) => { avisar = r; }); abierto.current = { listo, avisar }; }
  const n = useRef(0);
  useEffect(() => {
    const h = (e: MessageEvent) => {
      if (e.origin !== PAGINA || e.source !== marco.current?.contentWindow || !e.data) return;
      if (e.data.tipo === 'hub-abierto') { abierto.current!.avisar(); return; }
      const p = espera.current.get(e.data.id);
      if (!p) return;
      espera.current.delete(e.data.id);
      if (e.data.tipo === 'hub-listo') p.ok(e.data); else p.mal(Object.assign(new Error(e.data.error || 'El Boceteador no pudo hacerlo.'), { ilegible: !!e.data.ilegible }));
    };
    window.addEventListener('message', h);
    return () => window.removeEventListener('message', h);
  }, []);
  const pedir = useCallback(async <T,>(tipo: string, datos: Record<string, unknown> = {}, segundos = 90) => {
    const corte = (s: number, texto: string) => new Promise<never>((_, mal) => { setTimeout(() => mal(new Error(texto)), s * 1000); });
    await Promise.race([abierto.current!.listo, corte(30, 'El Boceteador no abrió. Revisá la conexión y probá de nuevo.')]);
    const id = ++n.current;
    const r = new Promise<T>((ok, mal) => { espera.current.set(id, { ok, mal }); });
    marco.current?.contentWindow?.postMessage({ tipo, id, ...datos }, PAGINA);
    return Promise.race([r, corte(segundos, 'El Boceteador tardó demasiado. Probá de nuevo.')]);
  }, []);
  return { marco, pedir };
}

async function bajar(url: string) {
  const r = await fetch(url, { credentials: 'same-origin', headers: cabecerasVerComo() });
  if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? 'No se pudo leer el boceto anterior.');
  return r;
}

export interface AbrirBoceteador { repetir?: string; entero?: boolean; producto?: string; cantidad?: string; obs_producto?: string; obs_logo?: string }

// `repetir`: la clave del boceto del que sale (boceto:12 o adjunto:56). `entero`: con todo para cambiar.
export function Boceteador({ type, recordId, repetir, entero, producto, cantidad, obs_producto, obs_logo, onClose, onGuardado }: AbrirBoceteador & {
  type: ObjectType; recordId: number; onClose: () => void; onGuardado: (b: Boceto) => void;
}) {
  const [corta, setCorta] = useState(!!repetir && !entero);
  // Lo que se llegó a escribir en la pantalla corta pasa al Boceteador entero.
  const [llevar, setLlevar] = useState<AbrirBoceteador>({ producto, cantidad, obs_producto, obs_logo });
  return <Cuadro key={corta ? 'corta' : 'entera'} type={type} recordId={recordId} repetir={repetir} corta={corta} {...llevar} onClose={onClose} onGuardado={onGuardado}
    onEntero={(x) => { setLlevar(x); setCorta(false); }} />;
}

const numero = (s: string) => s.replace(/\D/g, '');
const unidades = (n: number) => `${n.toLocaleString('es-AR', { maximumFractionDigits: 2 })} unidades`;

function Cuadro({ type, recordId, repetir, corta, producto: prod0, cantidad: cant0, obs_producto, obs_logo, onClose, onGuardado, onEntero }: AbrirBoceteador & {
  type: ObjectType; recordId: number; corta: boolean; onClose: () => void; onGuardado: (b: Boceto) => void; onEntero: (x: AbrirBoceteador) => void;
}) {
  const toast = useToast();
  const { marco, pedir } = usePuente();
  const info = useAsync(() => http<Datos>('GET', `/records/${type}/${recordId}/boceteador${repetir ? `?repetir=${encodeURIComponent(repetir)}` : ''}`), [type, recordId, repetir]);
  const prods = useAsync(() => (type === 'order' ? http<{ items: Array<RenglonPedido & { quantity: number | null }>; grupos?: Record<string, { nombre: string }> }>('GET', `/records/order/${recordId}/products`)
    : Promise.resolve({ items: [], grupos: undefined })), [type, recordId]);
  const productos = useMemo(() => productosParaElegir(prods.data?.items ?? [], prods.data?.grupos), [prods.data]);
  const [producto, setProducto] = useState(prod0 ?? '');
  const [cantidad, setCantidad] = useState(cant0 ?? '');
  const [obsProd, setObsProd] = useState(obs_producto ?? '');
  const [obsLogo, setObsLogo] = useState<string[]>([]);
  const [antes, setAntes] = useState<Resumen | null>(null);
  const [avisos, setAvisos] = useState<string[]>([]);
  const [error, setError] = useState<{ texto: string; ilegible: boolean } | null>(null);
  const [guardando, setGuardando] = useState<string | null>(null);
  const r = info.data?.repetir ?? null;

  // La cantidad de un producto en el pedido (la suma de sus talles).
  const cantidadDe = (key: string) => {
    const claves = productos.find((p) => p.key === key)?.claves ?? [];
    const xs = (prods.data?.items ?? []).filter((i) => claves.includes(i.code || i.name) && i.quantity != null);
    return xs.length ? unidades(xs.reduce((s, i) => s + (i.quantity ?? 0), 0)) : '';
  };

  // Abrir: los datos del pedido y, si repite, el boceto anterior (sus datos si los tiene; si no, leído de su PDF).
  const cargado = useRef(false);
  useEffect(() => {
    if (cargado.current || !info.data || (!prods.data && !prods.error)) return;
    cargado.current = true;
    const d = info.data;
    (async () => {
      const de = d.repetir;
      const p = productos.find((x) => x.key === prod0 || x.claves.includes(prod0 ?? '')) ?? (de ? productos.find((x) => x.claves.includes(de.producto ?? '')) : undefined)
        ?? (productos.length === 1 ? productos[0] : undefined);
      const key = p?.key ?? (type === 'deal' ? prod0 || de?.producto_nombre || '' : '');
      setProducto(key);
      let cant = cant0 || (p && !de?.mismo ? cantidadDe(p.key) : '');   // el de este pedido ya tiene la suya
      const campos: Campos = { f_fecha: d.fecha };
      if (d.pdv) campos.f_pdv = d.pdv;
      if (d.ejecutivo) campos.f_ejecutivo = d.ejecutivo;
      if (!de) { campos.f_cliente = d.cliente; if (p) campos.f_producto = p.nombre; }
      if (obs_producto != null) campos.f_obsprod = obs_producto;
      try {
        let origen: Record<string, unknown> = {};
        if (de) origen = de.tiene_datos ? { datos: await (await bajar(`/api/bocetos/${de.boceto_id}/datos`)).json() } : { pdf: await (await bajar(de.url)).arrayBuffer() };
        const a = await pedir<{ resumen: Resumen; avisos: string[] }>('hub-cargar', origen);
        // Primero como estaba, para decir qué cambia; después, con los datos de este pedido.
        const obs = a.resumen.hojas.map((h, i) => (i === 0 && obs_logo != null ? obs_logo : h.obslogo));
        if (obs_logo != null) campos.obslogo = obs;
        // Escrita como en el anterior: «250» si decía «100», «250 unidades» si decía «100 unidades».
        if (!cant0 && /^[\d.,]+$/.test(a.resumen.cantidad.trim())) cant = cant.replace(' unidades', '');
        if (cant) campos.f_cantidad = cant;
        await pedir('hub-campos', { campos });
        setAntes(a.resumen); setAvisos(a.avisos ?? []); setObsLogo(obs);
        setCantidad(cant || a.resumen.cantidad);
        if (obs_producto == null) setObsProd(a.resumen.obsprod);
      } catch (e) { setError({ texto: (e as Error).message, ilegible: !!(e as { ilegible?: boolean }).ilegible }); }
    })();
  }, [info.data, prods.data, prods.error]); // eslint-disable-line react-hooks/exhaustive-deps

  // Lo que se escribe se ve en la ficha.
  const cambiar = (campos: Campos) => { pedir('hub-campos', { campos }).catch((e) => toast((e as Error).message, true)); };
  const elegirProducto = (key: string) => {
    setProducto(key);
    const c = /^[\d.,]+$/.test(antes?.cantidad.trim() ?? '') ? cantidadDe(key).replace(' unidades', '') : cantidadDe(key);
    const campos: Campos = {};
    if (c) { setCantidad(c); campos.f_cantidad = c; }
    if (!r && key) campos.f_producto = productos.find((p) => p.key === key)?.nombre ?? key;
    if (Object.keys(campos).length) cambiar(campos);
  };

  const guardar = async () => {
    if (corta && !numero(cantidad)) { toast('Poné la cantidad.', true); return; }
    if (type === 'order' && productos.length > 0 && !producto) { toast('Elegí a qué producto del pedido va.', true); return; }
    setGuardando('Armando el PDF…');
    try {
      const x = await pedir<{ nombre: string; pdf: ArrayBuffer; datos: string; resumen: Resumen }>('hub-guardar', {}, 180);
      const p = productos.find((q) => q.key === producto);
      const nombre = p?.nombre ?? (producto || x.resumen.producto);
      const b = await subir(type, recordId, {
        file: new File([x.pdf], x.nombre, { type: 'application/pdf' }), producto: p?.key ?? (type === 'deal' ? nombre : ''), productoNombre: nombre, tipo: 'tecnico',
        datos: x.datos, nota: r && antes ? notaDe(r, antes, x.resumen, corta) : undefined, repite: r?.boceto_id ?? undefined,
      }, (pct) => setGuardando(pct >= 1 ? 'Guardando en Drive…' : `Subiendo… ${Math.round(pct * 100)} %`));
      window.dispatchEvent(new CustomEvent(EVENTO_ARCHIVOS, { detail: recordId }));
      toast('Boceto guardado: queda para aprobar');
      onGuardado(b);
    } catch (e) { toast((e as Error).message, true); setGuardando(null); }
  };
  const cerrar = () => {
    if (guardando) return;
    if (antes && !confirm('¿Cerrar sin guardar el boceto?')) return;
    onClose();
  };

  const donde = type === 'order' ? 'el pedido' : 'el negocio';
  const falla = error ?? (info.error ? { texto: info.error, ilegible: false } : null);
  const h0 = antes?.hojas[0];
  const selector = type === 'order'
    ? <Select className="input" value={producto} onChange={(e) => elegirProducto(e.target.value)} aria-label="Producto del pedido" disabled={!antes || !!guardando}>
        <option value="">{productos.length ? 'Elegí el producto' : 'El pedido no tiene productos'}</option>
        {productos.map((p) => <option key={p.key} value={p.key}>{p.nombre}</option>)}
      </Select>
    : <input className="input" value={producto} placeholder="Ej. Abanico Standard" aria-label="Producto" disabled={!antes || !!guardando} onChange={(e) => setProducto(e.target.value)} />;
  const ficha = (
    <div className={`boceteador-marco${corta ? '' : ' entero'}`}>
      <iframe ref={marco} src={`${URL_BOCETEADOR}#${corta ? 'hub-hoja' : 'hub'}`} title={corta ? 'Cómo queda el boceto' : 'Boceteador'} />
      {(!antes || guardando) && !falla && <div className="boceteador-tapa"><Cargando texto={guardando ?? (r ? 'Abriendo el boceto anterior…' : 'Abriendo el Boceteador…')} /></div>}
    </div>
  );
  return createPortal(
    <Modal wide title={corta ? 'Repetir con cambios' : r ? 'Cambiar en el Boceteador' : 'Nuevo boceto'} tag={<Beta de="boceteador" />} onClose={cerrar} footer={falla ? <>
      {falla.ilegible && <span className="grow" />}
      <button className="btn" onClick={onClose}>Cerrar</button>
    </> : <>
      <span className="small muted grow boceteador-pie">Queda en {donde}, para aprobar.</span>
      <button className="btn" onClick={cerrar} disabled={!!guardando}>Cancelar</button>
      <button className="btn primary" onClick={guardar} disabled={!antes || !!guardando}>{guardando ? 'Guardando…' : `Guardar en ${donde}`}</button>
    </>}>
      {falla ? <div className="boceteador-error">
        <p><b>No se pudo abrir {r ? 'ese boceto' : 'el Boceteador'}.</b> {falla.texto}</p>
        {falla.ilegible && <p className="muted">Podés usarlo tal cual con «Usar en este pedido», o hacerlo una vez con «Nuevo boceto»: desde ahí ya se puede repetir.</p>}
      </div> : corta ? (
        <div className="boceteador-corta">
          <div className="boceteador-campos">
            <div className="small muted">Sale de {r?.de ?? 'este pedido'}{r ? ` · ${r.nombre}` : ''}</div>
            {avisos.map((a) => <div key={a} className="boceteador-aviso small">{a}</div>)}
            {type === 'order' && <div className="field">PDV
              <span className="boceteador-fijo"><b>{info.data?.pdv || 'Sin número todavía'}</b><span className="small muted">{info.data?.pdv ? 'Sale del pedido' : `El boceto queda con el ${antes?.pdv || 'de antes'}: revisalo`}</span></span>
            </div>}
            <label className="field">{type === 'order' ? 'Producto del pedido' : 'Producto'}{selector}</label>
            <label className="field">Cantidad
              <input className="input" value={cantidad} disabled={!antes || !!guardando} onChange={(e) => { setCantidad(e.target.value); cambiar({ f_cantidad: e.target.value }); }} />
              {antes && antes.cantidad && antes.cantidad !== cantidad && <span className="small muted">Antes: {antes.cantidad}</span>}
            </label>
            <label className="field">Observaciones del producto
              <textarea className="input" rows={2} value={obsProd} disabled={!antes || !!guardando} onChange={(e) => { setObsProd(e.target.value); cambiar({ f_obsprod: e.target.value }); }} />
            </label>
            {obsLogo.map((o, i) => (
              <label key={i} className="field">Observaciones del logo{obsLogo.length > 1 ? ` · hoja ${i + 1}` : ''}
                <textarea className="input" rows={2} value={o} disabled={!antes || !!guardando}
                  onChange={(e) => { const n = obsLogo.map((v, j) => (j === i ? e.target.value : v)); setObsLogo(n); cambiar({ obslogo: n }); }} />
              </label>
            ))}
            {antes && <div className="boceteador-igual">
              <div className="row" style={{ gap: 6 }}><Icon name="lock" size={14} /><b>Queda igual</b></div>
              <div className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
                {h0?.logo && <span className="boceteador-logo" style={{ background: h0.fondo }}><img src={h0.logo} alt="Logo" /></span>}
                <div className="small">
                  <div>{antes.producto}{antes.color ? ` · ${antes.color}` : ''}</div>
                  {antes.hojas.map((h, i) => <div key={i} className="muted">{[h.medida || 'Sin medida', h.tecnica, h.posicion, h.colores].filter(Boolean).join(' · ')}</div>)}
                </div>
              </div>
              <button type="button" className="btn ghost sm" disabled={!!guardando}
                onClick={() => onEntero({ producto, cantidad, obs_producto: obsProd, obs_logo: obsLogo[0] })}>Cambió algo de esto: abrir el Boceteador</button>
            </div>}
          </div>
          {ficha}
        </div>
      ) : <>
        <label className="boceteador-producto"><span className="small muted">{type === 'order' ? 'Producto del pedido' : 'Producto'}</span>{selector}</label>
        {avisos.map((a) => <div key={a} className="boceteador-aviso small">{a}</div>)}
        {ficha}
      </>}
    </Modal>, document.body);
}

// Qué cambió respecto del que repite: queda escrito en el boceto para quien lo aprueba.
function notaDe(r: NonNullable<Datos['repetir']>, a: Resumen, b: Resumen, corta: boolean) {
  const que: string[] = [];
  const difiere = (x: string, y: string) => x.trim() !== y.trim();
  if (difiere(a.cantidad, b.cantidad)) que.push(`cantidad ${a.cantidad || 'sin cargar'} → ${b.cantidad || 'sin cargar'}`);
  if (difiere(a.producto, b.producto)) que.push('producto');
  if (difiere(a.color, b.color)) que.push('color del producto');
  if (difiere(a.obsprod, b.obsprod)) que.push('observaciones del producto');
  const h = (k: 'medida' | 'tecnica' | 'posicion' | 'colores' | 'obslogo' | 'logo') => a.hojas.length === b.hojas.length && a.hojas.some((x, i) => (x[k] ?? '') !== (b.hojas[i][k] ?? ''));
  if (h('obslogo')) que.push('observaciones del logo');
  if (a.hojas.length !== b.hojas.length) que.push('cantidad de hojas');
  if (h('logo')) que.push('logo');
  if (h('medida')) que.push('medida');
  if (h('tecnica') || h('posicion') || h('colores')) que.push('técnica, posición o color de impresión');
  const de = r.mismo ? `Sale de la v${r.version}` : `Repite el de ${r.de}`;
  return `${de}. ${que.length ? `Cambia: ${que.join(', ')}.` : corta ? 'Sin otros cambios.' : 'Se abrió en el Boceteador.'}${corta ? ' Logo, medida y boceto iguales.' : ''}`;
}

// El link que arma el conector de Claude (boceto_preparar): /orders/12?boceteador=1&repetir=boceto:34&cantidad=250 unidades.
// Se abre una sola vez y el link queda limpio.
export function useBoceteadorDeLink(ruta: string, listo: boolean, abrir: (x: AbrirBoceteador) => void) {
  const loc = useLocation();
  const nav = useNavigate();
  useEffect(() => {
    const q = new URLSearchParams(loc.search);
    if (!listo || loc.pathname !== ruta || !q.has('boceteador')) return;
    const s = (k: string) => q.get(k) ?? undefined;
    abrir({ repetir: s('repetir'), producto: s('producto'), cantidad: s('cantidad'), obs_producto: s('obs_producto'), obs_logo: s('obs_logo') });
    for (const k of ['boceteador', 'repetir', 'producto', 'cantidad', 'obs_producto', 'obs_logo']) q.delete(k);
    nav({ pathname: loc.pathname, search: q.toString() }, { replace: true });
  }, [listo, loc.search, loc.pathname, ruta]); // eslint-disable-line react-hooks/exhaustive-deps
}
