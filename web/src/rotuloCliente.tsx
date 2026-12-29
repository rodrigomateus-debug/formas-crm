import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { http, useToast } from './lib';
import { BotonAgregar, BotonIcono, MostrarOcultar } from './botones';
import { Select } from './Select';
import type { ProductoRotulo } from './rotulo';
import { emparejar, faltantesPide, leerPegado, nombrePide, TIPOS_PIDE, vigentes, type Pide } from './rotuloPide';

// Lo que pide el cliente en el rótulo (pedido de Rodrigo del 29/12/2026; docs/CLIENTE-PIDE.md): su orden de compra, el código y el
// nombre que usa para cada producto, y si hay que pegar además su propia etiqueta. Lo usan la ventana «Rótulos» y el Rotulador. Si falta
// algo que pide sí o sí, no se imprime hasta completarlo o decir por qué se imprime igual. Lo que se completa queda para la próxima.

export interface DatosCliente { record_id: number | null; oc: { numero: string | null; origen: 'mano' | 'archivo' | 'finnegans' | null }; pide: Pide[] }
export interface CodigoEscrito { codigo: string; nombre: string }
export type Codigos = Record<string, CodigoEscrito>;
interface EntregaPide { calle: string; productos: ProductoRotulo[] }
const VACIO: DatosCliente = { record_id: null, oc: { numero: null, origen: null }, pide: [] };
const DE_DONDE = { finnegans: 'La trajo Finnegans.', archivo: 'Es la que está adjunta en el pedido.', mano: 'La escribieron en un rótulo de este pedido.' };
const fecha = (at: string) => new Date(at).toLocaleDateString('es-AR', { day: 'numeric', month: 'numeric' });

// `productos`: los del Hub, con lo recordado de cada uno; los que se agregan a mano se guardan con el nombre que se les puso.
export function useCliente(datos: DatosCliente | null | undefined, productos: ProductoRotulo[], corporate: boolean) {
  const d = datos ?? VACIO;
  const toast = useToast();
  const iniciales = useMemo<Codigos>(() => Object.fromEntries(productos.filter((p) => p.codigo || p.en_cliente).map((p) => [p.id, { codigo: p.codigo ?? '', nombre: p.en_cliente ?? '' }])), [productos]);
  const [oc, setOc] = useState(d.oc.numero ?? '');
  const [codigos, setCodigos] = useState<Codigos>(iniciales);
  const [pide, setPide] = useState(d.pide);
  const [etiqueta, setEtiqueta] = useState(false);
  const [aceptado, setAceptado] = useState('');   // lo que faltaba cuando se dijo por qué se imprime igual
  const [abrio, setAbrio] = useState(false);
  useEffect(() => { setOc(d.oc.numero ?? ''); setCodigos(iniciales); setPide(d.pide); }, [datos]); // eslint-disable-line react-hooks/exhaustive-deps

  const conCodigo = <T extends ProductoRotulo>(ps: T[]): T[] => ps.map((p) => ({ ...p, codigo: codigos[p.id]?.codigo ?? '', en_cliente: codigos[p.id]?.nombre ?? '' }));
  const faltan = (es: EntregaPide[]) => [...new Set(es.flatMap((e) => faltantesPide(vigentes(pide, e.calle), { oc, etiqueta, productos: conCodigo(e.productos) })))];
  // A qué campo hay que ir para completar lo primero que falta.
  const campoQueFalta = (es: EntregaPide[]) => {
    for (const [i, e] of es.entries()) for (const p of vigentes(pide, e.calle)) {
      if (p.tipo === 'rotulo_oc' && !oc.trim()) return { i, campo: 'oc' };
      if (p.tipo === 'rotulo_etiqueta' && !etiqueta) return { i, campo: 'etiqueta' };
      const sin = p.tipo === 'rotulo_codigo' && e.productos.find((x) => x.nombre.trim() && !codigos[x.id]?.codigo.trim());
      if (sin) return { i, campo: `codigo-${sin.id}` };
    }
    return null;
  };
  const guardar = async (es: EntregaPide[], motivo?: string) => {
    if (!d.record_id) return;
    const falta = faltan(es).join(' ');
    const van = new Map(es.flatMap((e) => e.productos).map((p) => [p.id, p]));
    const todos = [...van.values()].map((p) => {
      const c = codigos[p.id], hub = productos.find((x) => x.id === p.id), antes = iniciales[p.id];
      return { producto: hub ? hub.base ?? hub.nombre : p.nombre, codigo: c?.codigo ?? '', nombre: c?.nombre ?? '',
        cambio: (c?.codigo ?? '') !== (antes?.codigo ?? '') || (c?.nombre ?? '') !== (antes?.nombre ?? '') || !!hub?.recordado };
    });
    // Con dos productos del mismo nombre van los dos: si llevan códigos distintos, el servidor no recuerda ninguno.
    const cambian = todos.filter((x) => todos.some((y) => y.cambio && y.producto === x.producto)).map(({ cambio: _, ...x }) => x);
    const cambioOc = oc.trim() !== (d.oc.numero ?? '');
    if (!cambioOc && !cambian.length && !motivo) return;
    // Si no se puede guardar, el rótulo sale igual: la caja no espera.
    try { await http('POST', '/deposito/rotulos/cliente', { record_id: d.record_id, ...(cambioOc ? { oc: oc.trim() } : {}), ...(cambian.length ? { codigos: cambian } : {}), ...(motivo ? { igual: { falta, motivo } } : {}) }); }
    catch (e) { toast(`Se imprime, pero no quedó guardado para la próxima: ${(e as Error).message}`, true); }
  };
  return { record_id: d.record_id, corporate, oc, setOc, origen: oc === (d.oc.numero ?? '') ? d.oc.origen : null, codigos, setCodigos, pide, setPide, etiqueta, setEtiqueta, aceptado, setAceptado,
    recordado: (id: string) => { const p = productos.find((x) => x.id === id), c = codigos[id]; return p?.recordado && c && c.codigo === (p.codigo ?? '') && c.nombre === (p.en_cliente ?? '') ? p.recordado : null; },
    abrio, setAbrio, conCodigo, faltan, campoQueFalta, guardar };
}
export type Cliente = ReturnType<typeof useCliente>;
// Los campos del código se ven si el cliente lo pide, si ya hay alguno o si se tocó «Cargar código y nombre del cliente».
export const conCodigos = (c: Cliente, calles: string[]) => c.abrio || Object.values(c.codigos).some((x) => x.codigo || x.nombre) || calles.some((k) => vigentes(c.pide, k).some((p) => p.tipo === 'rotulo_codigo'));

// La exigencia va en el mismo campo donde se completa, no en un recuadro aparte (Rodrigo 29/12/2026).
const pideEn = (c: Cliente, calles: string[], tipo: Pide['tipo']) => calles.some((k) => vigentes(c.pide, k).some((p) => p.tipo === tipo));

export function CampoOc({ c, calles }: { c: Cliente; calles: string[] }) {
  const pide = pideEn(c, calles, 'rotulo_oc'), falta = pide && !c.oc.trim();
  return <label className={`field${falta ? ' rot-falta' : ''}`} data-campo="oc">Orden de compra del cliente<input className="input" value={c.oc} maxLength={60} aria-required={pide || undefined} onChange={(e) => c.setOc(e.target.value)} />
    <span className="rot-nota">{falta ? 'La pide el cliente.' : c.origen ? DE_DONDE[c.origen] : c.oc ? 'Queda guardada para este pedido.' : c.corporate ? 'No está cargada. Si el cliente no usa, dejala vacía.' : 'Si el cliente no usa, dejala vacía.'}</span></label>;
}
export function EtiquetaCliente({ c, calles }: { c: Cliente; calles: string[] }) {
  if (!pideEn(c, calles, 'rotulo_etiqueta')) return null;
  return <label className={`rot-fragil${c.etiqueta ? '' : ' rot-falta'}`} data-campo="etiqueta"><input type="checkbox" checked={c.etiqueta} onChange={(e) => c.setEtiqueta(e.target.checked)} />La etiqueta que manda el cliente ya está en cada bulto</label>;
}

// El código y el nombre que usa el cliente para un producto: dos campos, en la misma fila que lo demás del producto.
export function CodigoCliente({ c, p, calle }: { c: Cliente; p: Pick<ProductoRotulo, 'id' | 'nombre'>; calle: string }) {
  const v = c.codigos[p.id] ?? { codigo: '', nombre: '' }, vino = c.recordado(p.id), pide = pideEn(c, [calle], 'rotulo_codigo');
  const poner = (x: Partial<CodigoEscrito>) => c.setCodigos({ ...c.codigos, [p.id]: { ...v, ...x } });
  return <>
    <label className={`field rot-codigo${pide && !v.codigo.trim() ? ' rot-falta' : ''}`} data-campo={`codigo-${p.id}`}>Código del cliente
      <input className="input" value={v.codigo} maxLength={40} aria-required={pide || undefined} aria-label={`Código del cliente de ${p.nombre}`} onChange={(e) => poner({ codigo: e.target.value })} />
      {pide && !v.codigo.trim() ? <span className="rot-nota">Lo pide el cliente.</span> : vino && <span className="rot-nota">Es el del {fecha(`${vino}T12:00:00`)}: revisalo.</span>}</label>
    <label className="field rot-nombre-cliente">Nombre que usa el cliente
      <input className="input" value={v.nombre} maxLength={120} aria-label={`Nombre que usa el cliente para ${p.nombre}`} onChange={(e) => poner({ nombre: e.target.value })} /></label>
  </>;
}

// Los datos de entrega, para leer como en el rótulo. Casi siempre vienen bien: los campos aparecen al tocar «Cambiar», o si falta algo.
export function DestinoRotulo({ d, abierto, onAbrir, children }: { d: { destinatario: string; contacto: string; calle: string; localidad: string; expreso: string }; abierto: boolean; onAbrir: (si: boolean) => void; children: ReactNode }) {
  if (abierto) return <div className="rot-destino abierto">{children}{d.destinatario.trim() && d.calle.trim() && <button type="button" className="btn sm" onClick={() => onAbrir(false)}>Listo</button>}</div>;
  return <div className="rot-destino">
    <div><b>{d.destinatario}</b><span>{[d.calle, d.localidad].filter(Boolean).join(', ')}</span>
      {d.contacto && <span>Recibe: {d.contacto}</span>}{d.expreso && <span>Va por {/^expreso/i.test(d.expreso) ? '' : 'expreso '}{d.expreso}</span>}</div>
    <button type="button" className="btn sm" aria-label="Cambiar los datos de entrega" onClick={() => onAbrir(true)}>Cambiar</button>
  </div>;
}

// Lo que se puede hacer con los códigos de los productos: mostrar los campos o pegar varios de una vez.
export function AccionesCodigos({ c, productos, ven }: { c: Cliente; productos: ProductoRotulo[]; ven: boolean }) {
  const [pegar, setPegar] = useState(false);
  if (pegar) return <Pegar productos={productos} onCerrar={() => setPegar(false)} onListo={(x) => { c.setCodigos({ ...c.codigos, ...x }); c.setAbrio(true); setPegar(false); }} />;
  return <div className="rot-acciones-cod">{ven ? <button type="button" className="btn sm" onClick={() => setPegar(true)}>Pegar códigos del mail o la planilla</button>
    : <BotonAgregar onClick={() => c.setAbrio(true)}>Código y nombre del cliente</BotonAgregar>}</div>;
}

// Lo que quedó anotado que pide este cliente o este lugar, plegado: es para mirar de dónde salió o cambiarlo, no para cada impresión.
export function PideCliente({ c, calles }: { c: Cliente; calles: string[] }) {
  const toast = useToast();
  const [abierto, setAbierto] = useState(false);
  const [anotando, setAnotando] = useState(false);
  if (!c.record_id) return null;
  const pide = c.pide.filter((p) => calles.some((k) => vigentes(c.pide, k).includes(p)));
  const quitar = async (p: Pide) => {
    if (!confirm(`¿Dejar de pedir «${nombrePide(p.tipo)}»${p.lugar_texto ? ` en ${p.lugar_texto}` : ''}? Vale para todos.`)) return;
    try { await http('DELETE', `/deposito/rotulos/pide/${p.id}`); c.setPide(c.pide.filter((x) => x.id !== p.id)); } catch (e) { toast((e as Error).message, true); }
  };
  return (
    <section className="rot-pide" aria-label="Lo que pide el cliente">
      <MostrarOcultar abierto={abierto} onClick={() => setAbierto(!abierto)}>{pide.length ? `Lo que pide siempre este cliente (${pide.length})` : 'Anotar algo que pide siempre este cliente'}</MostrarOcultar>
      {abierto && <>
        {pide.length > 0 && <ul>{pide.map((p) => <li key={p.id}>
          <span>{nombrePide(p.tipo)}<small>{[p.lugar_texto ? `${p.cliente ? 'Solo' : 'Todo lo que va'} a ${p.lugar_texto}` : '', `Lo anotó ${p.quien ?? 'el Hub'} el ${fecha(p.at)}`, p.detalle].filter(Boolean).join(' · ')}</small></span>
          <BotonIcono icono="x" titulo={`Dejar de pedir: ${nombrePide(p.tipo)}`} chico onClick={() => void quitar(p)} /></li>)}</ul>}
        {anotando || !pide.length ? <Anotar c={c} calles={calles} onCerrar={() => { setAnotando(false); if (!pide.length) setAbierto(false); }} /> : <BotonAgregar onClick={() => setAnotando(true)}>Anotar otra cosa</BotonAgregar>}
      </>}
    </section>
  );
}

// Varios códigos de una vez: se pega la tabla y el Hub propone a qué producto va cada renglón. La persona lo confirma.
function Pegar({ productos, onCerrar, onListo }: { productos: ProductoRotulo[]; onCerrar: () => void; onListo: (c: Codigos) => void }) {
  const [texto, setTexto] = useState('');
  const [elegidos, setElegidos] = useState<Record<string, number | null>>({});
  const filas = useMemo(() => leerPegado(texto), [texto]);
  useEffect(() => setElegidos(emparejar(productos, filas)), [filas]); // eslint-disable-line react-hooks/exhaustive-deps
  const van = productos.filter((p) => elegidos[p.id] != null && filas[elegidos[p.id]!]);
  return (
    <div className="rot-nuevo" role="group" aria-label="Pegar códigos">
      <label className="field">Pegá la tabla del mail o la planilla, con el código y el nombre
        <textarea className="input" rows={4} autoFocus value={texto} onChange={(e) => setTexto(e.target.value)} /></label>
      {texto.trim() && !filas.length && <p className="rot-nota" role="status">No encontré renglones con un código. Copiá la tabla entera o cargalos a mano.</p>}
      {filas.length > 0 && productos.map((p) => <label key={p.id} className="field">{p.nombre}{p.cantidad != null ? ` (${p.cantidad.toLocaleString('es-AR')})` : ''}
        <Select className="input" value={String(elegidos[p.id] ?? '')} onChange={(e) => setElegidos({ ...elegidos, [p.id]: e.target.value === '' ? null : Number(e.target.value) })}>
          <option value="">{p.codigo ? `Dejar ${p.codigo}` : 'Sin código'}</option>
          {filas.map((f, i) => <option key={i} value={String(i)}>{[f.codigo, f.nombre, f.cantidad?.toLocaleString('es-AR')].filter(Boolean).join(' · ')}</option>)}
        </Select></label>)}
      <div className="rot-nuevo-botones"><button type="button" className="btn" onClick={onCerrar}>Cancelar</button>
        <button type="button" className="btn primary" disabled={!van.length} onClick={() => onListo(Object.fromEntries(van.map((p) => { const f = filas[elegidos[p.id]!]; return [p.id, { codigo: f.codigo, nombre: f.nombre }]; })))}>
          {van.length === 1 ? 'Usar en 1 producto' : van.length ? `Usar en ${van.length} productos` : 'Usar'}</button></div>
    </div>
  );
}

function Anotar({ c, calles, onCerrar }: { c: Cliente; calles: string[]; onCerrar: () => void }) {
  const toast = useToast();
  const lugares = [...new Set(calles.filter((x) => /\d/.test(x)))];
  const [tipo, setTipo] = useState<string>(TIPOS_PIDE[0].id);
  const [alcance, setAlcance] = useState('cliente');
  const [lugar, setLugar] = useState(lugares[0] ?? '');
  const [detalle, setDetalle] = useState('');
  const [guardando, setGuardando] = useState(false);
  const guardar = async () => {
    setGuardando(true);
    try {
      const r = await http<{ pide: Pide[] }>('POST', '/deposito/rotulos/pide', { record_id: c.record_id, tipo, alcance, lugar: alcance === 'cliente' ? undefined : lugar, detalle });
      c.setPide(r.pide); toast('Anotado: desde ahora se controla antes de imprimir.'); onCerrar();
    } catch (e) { toast((e as Error).message, true); setGuardando(false); }
  };
  return (
    <div className="rot-nuevo" role="group" aria-label="Anotar algo que pide siempre">
      <label className="field">Qué pide<Select className="input" value={tipo} onChange={(e) => setTipo(e.target.value)}>{TIPOS_PIDE.map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}</Select></label>
      <label className="field">Cuándo vale<Select className="input" value={alcance} onChange={(e) => setAlcance(e.target.value)}>
        <option value="cliente">En todas las entregas de este cliente</option>
        {lugares.length > 0 && <option value="cliente_lugar">Solo las de este cliente a esta dirección</option>}
        {lugares.length > 0 && <option value="lugar">Todo lo que va a esta dirección, de cualquier cliente</option>}
      </Select></label>
      {alcance !== 'cliente' && lugares.length > 1 && <label className="field">Dirección<Select className="input" value={lugar} onChange={(e) => setLugar(e.target.value)}>{lugares.map((l) => <option key={l} value={l}>{l}</option>)}</Select></label>}
      {alcance !== 'cliente' && lugares.length === 1 && <p className="rot-nota">{lugar}</p>}
      <label className="field">De dónde salió (opcional)<input className="input" value={detalle} maxLength={300} placeholder="Por ejemplo, un mail del cliente" onChange={(e) => setDetalle(e.target.value)} /></label>
      <div className="rot-nuevo-botones"><button type="button" className="btn" onClick={onCerrar}>Cancelar</button>
        <button type="button" className="btn primary" disabled={guardando} onClick={() => void guardar()}>Guardar</button></div>
    </div>
  );
}

// La salida cuando falta algo que el cliente pide: imprimir igual, diciendo por qué.
export function ImprimirIgual({ falta, onIr, onIgual }: { falta: string[]; onIr: () => void; onIgual: (motivo: string) => void }) {
  const [abierto, setAbierto] = useState(false);
  const [motivo, setMotivo] = useState('');
  const id = useId();
  return (
    <div className="rot-igual">
      <button type="button" id={id} className="rot-ir" onClick={onIr}>{falta.join(' ')}</button>
      {!abierto ? <button type="button" className="btn sm" onClick={() => setAbierto(true)}>Imprimir igual y decir por qué</button>
        : <form onSubmit={(e) => { e.preventDefault(); if (motivo.trim().length >= 3) { setAbierto(false); onIgual(motivo.trim()); } }}>
          <input className="input" autoFocus value={motivo} maxLength={300} placeholder="Por qué se imprime igual" aria-label="Por qué se imprime igual" aria-describedby={id} onChange={(e) => setMotivo(e.target.value)} />
          <button type="submit" className="btn" disabled={motivo.trim().length < 3}>Imprimir igual</button>
        </form>}
    </div>
  );
}
