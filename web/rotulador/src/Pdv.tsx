import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon, useToast } from '../../src/lib';
import { BotonAgregar, BotonIcono } from '../../src/botones';
import { Select } from '../../src/Select';
import { avisosVigentes, faltaRotulo, htmlEntregas, MAX_ROTULOS, MEDIDAS_ROTULO, medidaRotulo, type DatosRotulo, type MedidaRotulo } from '../../src/rotulo';
import { CampoDireccion, CampoExpreso } from '../../src/rotuloCampos';
import { AccionesCodigos, CampoOc, CodigoCliente, conCodigos, DestinoRotulo, EtiquetaCliente, ImprimirIgual, PideCliente, PreguntaCliente, useCliente, type Cliente } from '../../src/rotuloCliente';
import { RepartoBultos } from '../../src/rotuloReparto';
import { AyudaImpresora } from '../../src/rotuloAyuda';
import { guardarPapel, imprimir, papelGuardado } from '../../src/rotuloImprimir';
import { dia } from './App';
import { cajaTexto, textoAntes } from '../../src/porBulto';
import { aNumero, antesDe, aTexto, borrar, bultosDe, calculados, conCambio, delHub, dividir, enBlanco, faltaEnBultos, firma, guardarBorrador, leerBorrador, nuevoId, productosDe, totalesDe, type Antes, type Campos, type DatosPdv, type Entrega, type Totales } from './entregas';

const CAMPOS: Array<{ k: keyof Campos; nombre: string }> = [
  { k: 'destinatario', nombre: 'Destinatario' }, { k: 'contacto', nombre: 'Quién recibe y teléfono' },
  { k: 'calle', nombre: 'Dirección, piso o depto' }, { k: 'localidad', nombre: 'Localidad, código postal y provincia' },
  { k: 'expreso', nombre: 'Expreso (si va por uno)' },
];
const cuantos = (n: number) => (n === 1 ? '1 rótulo' : `${n} rótulos`);

// Un PDV: a la izquierda sus entregas, para corregir y dividir; a la derecha, el rótulo que va a salir.
export function Pdv({ datos, inicial, onVolver }: { datos: DatosPdv; inicial?: Entrega[]; onVolver: () => void }) {
  const toast = useToast();
  const aMano = !!inicial;
  const original = useMemo(() => inicial ?? (datos.entregas.length ? delHub(datos) : [{ ...enBlanco(), destinatario: datos.cliente }]), []); // eslint-disable-line react-hooks/exhaustive-deps
  const totales = useMemo(() => totalesDe(datos), [datos]), antes = useMemo(() => antesDe(datos), [datos]);
  const delPdv = useMemo(() => datos.entregas.flatMap((e) => e.productos), [datos]);
  const cliente = useCliente(datos.del_cliente, delPdv, datos.unidad === 'Corporate');
  const [borrador, setBorrador] = useState(() => (aMano ? null : leerBorrador(datos.pdv)));
  const [entregas, setEntregas] = useState<Entrega[]>(borrador?.entregas ?? original);
  const [pdv, setPdv] = useState(datos.pdv);
  const [medida, setMedida] = useState<MedidaRotulo>(papelGuardado);
  const [ver, setVer] = useState({ id: entregas.find((e) => e.imprime)?.id ?? entregas[0]?.id ?? '', n: 1 });
  const [imprimiendo, setImprimiendo] = useState(false);

  // Cada cambio queda recordado en este navegador.
  const cambiar = (nuevas: Entrega[]) => {
    setEntregas(nuevas);
    if (!aMano) guardarBorrador(datos.pdv, { at: Date.now(), base: borrador?.base ?? firma(datos), entregas: nuevas });
  };
  const poner = (id: string, c: Partial<Entrega>) => cambiar(entregas.map((e) => (e.id === id ? conCambio(e, c) : e)));
  const alHub = () => { guardarBorrador(datos.pdv, null); setBorrador(null); setEntregas(original); setVer({ id: original[0]?.id ?? '', n: 1 }); };
  const cambiadas = entregas !== original;

  const datosDe = (e: Entrega): DatosRotulo => ({ destinatario: e.destinatario, contacto: e.contacto, calle: e.calle, localidad: e.localidad, expreso: e.expreso.trim(), pdv, unidad: datos.unidad, fragil: e.fragil, oc: cliente.oc });
  const van = entregas.filter((e) => e.imprime);
  const total = van.reduce((n, e) => n + (Number(e.bultos) || 0), 0);
  const faltantes = van.map((e) => ({ e, falta: faltaRotulo(datosDe(e), Number(e.bultos) || 0) || faltaEnBultos(e) })).filter((x) => x.falta);
  const traba = !van.length ? 'Marcá al menos una entrega para imprimir.' : faltantes.length ? `${entregas.length > 1 ? `Entrega ${entregas.indexOf(faltantes[0].e) + 1}: ` : ''}${faltantes[0].falta}`
    : total > MAX_ROTULOS ? `Son hasta ${MAX_ROTULOS} rótulos por vez.` : '';

  // Lo que pide el cliente y falta: frena, salvo que se diga por qué se imprime igual (docs/CLIENTE-PIDE.md).
  const pideDe = (es: Entrega[]) => es.map((e) => ({ calle: e.calle, productos: productosDe(e, totales) }));
  const faltaCliente = cliente.faltan(pideDe(van)), frena = faltaCliente.length > 0 && cliente.aceptado !== faltaCliente.join(' ');
  const calles = van.map((e) => e.calle), codigosALaVista = conCodigos(cliente, calles);

  const vista = entregas.find((e) => e.id === ver.id) ?? entregas[0];
  const cajas = vista ? bultosDe(vista, totales, cliente.conCodigo) : [];
  const n = Math.min(ver.n, Math.max(1, cajas.length));
  const muestra = vista ? cajas[n - 1] ?? bultosDe({ ...vista, bultos: '1', reparto: null }, totales, cliente.conCodigo)[0] : null;
  const html = vista && muestra ? htmlEntregas([{ d: datosDe(vista), bultos: [muestra] }], medida, { vista: true }) : '';
  // Escribiendo, la vista previa espera un momento para no parpadear con cada letra.
  const [htmlVista, setHtmlVista] = useState(html);
  useEffect(() => { const t = window.setTimeout(() => setHtmlVista(html), 250); return () => window.clearTimeout(t); }, [html]);

  const mandar = async (solo?: boolean, motivo?: string) => {
    const hojas = solo ? [{ d: datosDe(vista!), bultos: [cajas[n - 1]] }] : van.map((e) => ({ d: datosDe(e), bultos: bultosDe(e, totales, cliente.conCodigo) }));
    setImprimiendo(true);
    if (motivo) cliente.setAceptado(faltaCliente.join(' '));
    await cliente.guardar(pideDe(van), motivo);
    try { await imprimir(htmlEntregas(hojas, medida)); } catch (e) { toast((e as Error).message, true); }
    setImprimiendo(false);
  };
  const quitar = (e: Entrega) => {
    const previas = entregas;
    const { quedan, a } = borrar(entregas, e, original);
    cambiar(quedan);
    if (a || ver.id === e.id) setVer({ id: a ?? quedan[0]?.id ?? '', n: 1 });
    toast(!a ? 'Entrega quitada de los rótulos.' : quedan.length > 1 ? `Entrega quitada: lo que llevaba volvió a la entrega ${quedan.findIndex((x) => x.id === a) + 1}.` : 'Entrega quitada: lo que llevaba volvió a la otra.', false, { label: 'Deshacer', onClick: () => cambiar(previas) });
  };
  const papel = medidaRotulo(medida);
  // Los datos de entrega se leen; los campos se abren al tocar «Cambiar», si falta algo o si la entrega es nueva. Se decide una sola vez:
  // que no se cierren solos mientras se escribe.
  const abiertas = useRef<Record<string, boolean>>({});
  const [, repintar] = useState(0);
  const estaAbierta = (e: Entrega) => (abiertas.current[e.id] ??= !e.id.startsWith('h') || !e.destinatario || !e.calle || !e.localidad);
  const abrir = (id: string, si: boolean) => { abiertas.current[id] = si; repintar((x) => x + 1); };
  // Una entrega nueva (dividida o agregada) queda a la vista, con el cursor donde hay que seguir.
  const lista = useRef<HTMLDivElement>(null);
  const [irA, ponerIrA] = useState<{ id: string; campo: string } | null>(null);
  const setIrA = (x: { id: string; campo: string } | null) => { if (x && CAMPOS.some((c) => c.k === x.campo)) abiertas.current[x.id] = true; ponerIrA(x); };
  useEffect(() => {
    if (!irA) return;
    const campo = lista.current?.querySelector<HTMLElement>(`${irA.id ? `[data-entrega="${irA.id}"] ` : ''}[data-campo="${irA.campo}"] input`);
    campo?.focus({ preventScroll: true });
    campo?.scrollIntoView({ block: 'center' });
    setIrA(null);
  }, [irA]);
  // Lo que falta se puede tocar: lleva al campo.
  const falta = faltantes[0];
  const campoQueFalta = !falta ? '' : /destinatario/.test(falta.falta) ? 'destinatario' : /dirección/.test(falta.falta) ? 'calle' : 'bultos';

  return (
    <div className="rtl-pdv">
      <div className="rtl-cab">
        <button type="button" className="btn" onClick={onVolver}>Cambiar PDV</button>
        {aMano ? <label className="rtl-pdv-n">PDV<input className="input" value={pdv} maxLength={12} onChange={(e) => setPdv(e.target.value)} /></label>
          : <h1>PDV {datos.pdv}<span>{datos.cliente}</span></h1>}
      </div>
      {cambiadas && !aMano && <div className="rtl-borrador" role="status">
        <span>{borrador && borrador.base !== firma(datos) ? 'El pedido cambió en el Hub después de estos cambios: revisalos o volvé a cargarlo.' : 'Cambios guardados solo en este navegador. El pedido no cambia.'}</span>
        <button type="button" className="btn sm" onClick={alHub}><Icon name="undo" size={15} />Volver a lo del Hub</button>
      </div>}
      {!aMano && !datos.entregas.length && <p className="rtl-nota">El PDV no tiene productos en Producción: completá el rótulo a mano.</p>}
      <div className="rtl-dos">
        <div className="rtl-entregas" ref={lista}>
          <div className="rtl-cliente-pide"><CampoOc c={cliente} calles={calles} /><EtiquetaCliente c={cliente} calles={calles} />
            <PreguntaCliente c={cliente} calles={calles} /></div>
          {entregas.map((e, i) => <Tarjeta key={e.id} cliente={cliente} ven={codigosALaVista} abierto={estaAbierta(e)} onAbrir={(si) => abrir(e.id, si)} e={e} n={i + 1} totales={totales} antes={antes} sola={entregas.length === 1} viendo={vista?.id === e.id} poner={(c) => { setVer((v) => (v.id === e.id ? v : { id: e.id, n: 1 })); poner(e.id, c); }}
            onVer={() => { if (ver.id !== e.id) setVer({ id: e.id, n: 1 }); }} onQuitar={() => quitar(e)}
            onDividir={(pasa) => { const [a, b] = dividir(e, pasa); cambiar(entregas.flatMap((x) => (x.id === e.id ? [a, b] : [x]))); setVer({ id: b.id, n: 1 }); setIrA({ id: b.id, campo: 'bultos' }); }} />)}
          <button type="button" className="btn rtl-sumar" onClick={() => { const e = { ...enBlanco(), destinatario: datos.cliente }; cambiar([...entregas, e]); setVer({ id: e.id, n: 1 }); setIrA({ id: e.id, campo: 'calle' }); }}><Icon name="plus" size={16} />Agregar otra entrega</button>
          <PideCliente c={cliente} calles={calles} />
        </div>
        <aside className="rtl-lado" aria-label="Imprimir">
          <div className="rtl-imprimir">
            <button type="button" className="btn primary" disabled={!!traba || frena || imprimiendo} aria-busy={imprimiendo} onClick={() => void mandar()}><Icon name="printer" size={18} />{imprimiendo ? 'Preparando…' : total ? `Imprimir ${cuantos(total)}` : 'Imprimir'}</button>
            {traba && (falta ? <button type="button" className="rtl-falta" onClick={() => { setVer({ id: falta.e.id, n: 1 }); setIrA({ id: falta.e.id, campo: campoQueFalta }); }}>{traba}</button> : <p className="rtl-falta">{traba}</p>)}
            {!traba && frena && <ImprimirIgual falta={faltaCliente} onIr={() => { const f = cliente.campoQueFalta(pideDe(van)); if (f) { const id = f.campo.startsWith('codigo-') ? van[f.i].id : ''; if (id) setVer({ id, n: 1 }); setIrA({ id, campo: f.campo }); } }} onIgual={(m) => void mandar(false, m)} />}
          </div>
          <div className="rtl-vista" style={{ aspectRatio: `${papel.ancho} / ${papel.alto}` }}>
            <iframe title="Vista previa del rótulo" srcDoc={htmlVista} style={{ width: `${papel.ancho}mm`, height: `${papel.alto}mm` }} tabIndex={-1} />
          </div>
          <div className="rtl-pasar">
            {cajas.length > 1 && <button type="button" className="btn icon" aria-label="Bulto anterior" title="Bulto anterior" disabled={n <= 1} onClick={() => setVer({ id: vista!.id, n: n - 1 })}><Icon name="chevron" size={16} /></button>}
            <span>{entregas.length > 1 && vista ? `Entrega ${entregas.indexOf(vista) + 1}: ` : ''}{cajas.length ? `${entregas.length > 1 ? 'bulto' : 'Bulto'} ${n} de ${cajas.length}` : `${entregas.length > 1 ? 'faltan' : 'Faltan'} los bultos`}</span>
            {cajas.length > 1 && <button type="button" className="btn icon" aria-label="Bulto siguiente" title="Bulto siguiente" disabled={n >= cajas.length} onClick={() => setVer({ id: vista!.id, n: n + 1 })}><Icon name="chevron" size={16} /></button>}
          </div>
          <label className="field">Papel
            <Select className="input" value={medida} onChange={(e) => { const m = e.target.value as MedidaRotulo; setMedida(m); guardarPapel(m); }}>
              {MEDIDAS_ROTULO.map((m) => <option key={m.id} value={m.id}>{m.nombre}</option>)}
            </Select></label>
          {vista && cajas.length > 1 && !faltaRotulo(datosDe(vista), cajas.length) && !faltaEnBultos(vista) && <button type="button" className="btn" disabled={frena || imprimiendo} onClick={() => void mandar(true)}>Imprimir solo el bulto {n}</button>}
          <AyudaImpresora medida={medida} />
        </aside>
      </div>
    </div>
  );
}

function Tarjeta({ e, cliente, ven, abierto, onAbrir, n, totales, antes, sola, viendo, poner, onVer, onQuitar, onDividir }: { e: Entrega; cliente: Cliente; ven: boolean; abierto: boolean; onAbrir: (si: boolean) => void; n: number; totales: Totales; antes: Antes; sola: boolean; viendo: boolean; poner: (c: Partial<Entrega>) => void; onVer: () => void; onQuitar: () => void; onDividir: (pasa: Record<string, number | true>) => void }) {
  const [pasa, setPasa] = useState<Record<string, string | true> | null>(null);
  const avisos = avisosVigentes(e.avisos, e).filter((a) => !(a.startsWith('La dirección no está confirmada') && e.calle !== e.calleHub));
  const productos = e.productos.filter((p) => p.nombre.trim());
  const cuanto = (id: string): number | true => { const v = pasa?.[id]; return v === true ? true : Math.max(0, aNumero(v ?? '') ?? 0); };
  const deMas = productos.some((p) => { const q = cuanto(p.id), hay = aNumero(p.cantidad); return q !== true && hay != null && q > hay; });
  const pasan = productos.filter((p) => cuanto(p.id) !== 0);
  const pasaTodo = productos.length > 0 && productos.every((p) => { const q = cuanto(p.id), hay = aNumero(p.cantidad); return q === true || (hay != null && q >= hay); });
  // Con cuántos entran de cada uno, los bultos se calculan; si falta alguno, se dice cuál.
  const sinDecir = productos.filter((p) => !aNumero(e.entran?.[p.id] ?? '') || !aNumero(p.cantidad));
  const ayudaEntran = !calculados(e) && sinDecir.length < productos.length ? `Para calcular los bultos falta la cantidad o cuántos entran de ${sinDecir.map((p) => p.nombre).join(', ')}.` : '';
  const ponerProducto = (id: string, c: { nombre?: string; cantidad?: string }) => poner({ productos: e.productos.map((p) => (p.id === id ? { ...p, ...c } : p)) });
  return (
    <section className={`rtl-tarjeta${viendo ? ' viendo' : ''}${e.imprime ? '' : ' no-va'}`} data-entrega={e.id} aria-label={`Entrega ${n}`} onFocus={onVer}>
      <header>
        <label className="rtl-va"><input type="checkbox" checked={e.imprime} onChange={(x) => poner({ imprime: x.target.checked })} aria-label={`Imprimir la entrega ${n}`} />
          <b>{sola ? 'Entrega' : `Entrega ${n}`}</b></label>
        <span className="rtl-nota">{e.hecha ? `Ya entregada${e.fecha ? `, ${dia(e.fecha)}` : ''}` : e.fecha ? dia(e.fecha) : 'Sin fecha'}</span>
        <div className="rtl-acciones">
          {productos.length > 0 && !pasa && <button type="button" className="btn sm" onClick={() => setPasa({})}><Icon name="tijera" size={15} />Dividir entrega</button>}
          {!sola && <BotonIcono icono="trash" titulo={`Quitar la entrega ${n}`} chico onClick={onQuitar} />}
        </div>
      </header>
      {avisos.length > 0 && !pasa && <ul className="rtl-avisos">{avisos.map((a) => <li key={a}><Icon name="alert" size={15} /><span>{a}</span>{e.propuesto && a.startsWith('Va al interior') && <button type="button" className="btn sm" onClick={() => poner({ expreso: e.propuesto })}>Usar este</button>}</li>)}</ul>}
      {pasa ? <div className="rtl-dividir">
        <p><b>¿Cuánto va a la otra entrega?</b> Lo demás queda en esta. Después cambiá la dirección de la nueva, si va a otro lado.</p>
        <ul>{productos.map((p) => { const hay = aNumero(p.cantidad); return <li key={p.id}><span>{p.nombre}</span>
          {hay == null ? <label><input type="checkbox" checked={pasa[p.id] === true} onChange={(x) => { const s = { ...pasa }; if (x.target.checked) s[p.id] = true; else delete s[p.id]; setPasa(s); }} />Va todo</label>
            : <label><input className="input" inputMode="decimal" value={pasa[p.id] === true ? '' : (pasa[p.id] as string) ?? ''} placeholder="0" aria-label={`Cuánto de ${p.nombre} va a la otra entrega`}
              onChange={(x) => setPasa({ ...pasa, [p.id]: x.target.value.replace(/[^\d,]/g, '') })} /><span>de {hay.toLocaleString('es-AR')}</span></label>}</li>; })}</ul>
        {(deMas || pasaTodo) && <p className="rtl-falta">{deMas ? 'No puede ir más de lo que hay.' : 'Algo tiene que quedar en esta entrega.'}</p>}
        <div className="rtl-botones"><button type="button" className="btn" onClick={() => setPasa(null)}>Cancelar</button>
          <button type="button" className="btn primary" disabled={!pasan.length || deMas || pasaTodo} onClick={() => { onDividir(Object.fromEntries(pasan.map((p) => [p.id, cuanto(p.id)]))); setPasa(null); }}>Dividir</button></div>
      </div> : <>
        <DestinoRotulo d={e} abierto={abierto} onAbrir={onAbrir}><div className="rtl-campos">
          {CAMPOS.map((c) => (c.k === 'calle' ? <CampoDireccion key={c.k} etiqueta={c.nombre} valor={e.calle} onTexto={(calle) => poner({ calle })} onElegir={(d) => poner({ calle: d.calle, localidad: d.localidad })} campo="calle" />
            : c.k === 'expreso' ? <CampoExpreso key={c.k} etiqueta={c.nombre} valor={e.expreso} onCambia={(expreso) => poner({ expreso })} />
              : <label key={c.k} className="field" data-campo={c.k}>{c.nombre}<input className="input" value={e[c.k]} maxLength={200} onChange={(x) => poner({ [c.k]: x.target.value })} /></label>))}
        </div></DestinoRotulo>
        <div className="rtl-productos" role="group" aria-label="Productos">
          {e.productos.map((p) => <div key={p.id} className={`rtl-prod${ven ? ' con-codigo' : ''}`}>
            <div className="rtl-prod-nombre">
              <textarea className="input" rows={1} value={p.nombre} maxLength={200} placeholder="Nombre del producto" aria-label="Nombre del producto" onKeyDown={(x) => { if (x.key === 'Enter') x.preventDefault(); }} onChange={(x) => ponerProducto(p.id, { nombre: x.target.value.replace(/\s*\n\s*/g, ' ') })} />
              {totales.has(p.id) && <span className="rtl-total">{totales.get(p.id)!.toLocaleString('es-AR')} en todo el PDV</span>}
              <BotonIcono icono="x" titulo={`Sacar ${p.nombre || 'el producto'}`} onClick={() => poner({ productos: e.productos.filter((y) => y.id !== p.id) })} />
            </div>
            <label className="field">Cantidad<input className="input" inputMode="decimal" value={p.cantidad} aria-label={`Cantidad de ${p.nombre || 'producto nuevo'}`} onChange={(x) => ponerProducto(p.id, { cantidad: x.target.value.replace(/[^\d,]/g, '').slice(0, 9) })} /></label>
            <div className="rtl-entran"><label className="field">Entran por bulto<input className="input" inputMode="decimal" value={e.entran?.[p.id] ?? ''} aria-label={`Cuántos entran por bulto de ${p.nombre || 'producto nuevo'}`} onChange={(x) => poner({ entran: { ...e.entran, [p.id]: x.target.value.replace(/[^\d,]/g, '').slice(0, 7) } })} /></label>
              {antes.has(p.id) && <button type="button" className={`rtl-usar${e.entran?.[p.id] ? ' usado' : ''}`} title={`${textoAntes(antes.get(p.id)!)} en ${cajaTexto(antes.get(p.id)!)}`} aria-label={`Usar ${aTexto(antes.get(p.id)!.por_caja)} por bulto de ${p.nombre}, como otras veces`}
                onClick={() => poner({ entran: { ...e.entran, [p.id]: aTexto(antes.get(p.id)!.por_caja) } })}>{antes.get(p.id)!.veces > 1 ? 'Otras veces' : 'Última vez'}: {antes.get(p.id)!.por_caja.toLocaleString('es-AR')}</button>}</div>
            {ven && p.nombre.trim() && <CodigoCliente c={cliente} p={p} calle={e.calle} />}
          </div>)}
          <div className="rtl-prod-pie"><BotonAgregar onClick={() => poner({ productos: [...e.productos, { id: nuevoId(), nombre: '', cantidad: '' }] })}>Agregar producto</BotonAgregar><AccionesCodigos c={cliente} productos={productosDe(e, totales)} calle={e.calle} ven={ven} /></div>
          <div className="rtl-bultos"><label className="field" data-campo="bultos">Bultos<input className="input" inputMode="numeric" value={e.bultos} onChange={(x) => poner({ bultos: x.target.value.replace(/\D/g, '').slice(0, 4) })} /></label>
            <label className="rot-fragil"><input type="checkbox" checked={e.fragil} onChange={(x) => poner({ fragil: x.target.checked })} />Frágil</label></div>
          {ayudaEntran && <p className="rtl-ayuda" role="status">{ayudaEntran}</p>}
          <RepartoBultos productos={productosDe(e, totales)} renglones={e.renglones} bultos={Number(e.bultos) || 0} repartir={e.repartir !== false} manual={e.reparto ?? null} onRepartir={(repartir) => poner({ repartir })} onManual={(reparto) => poner({ reparto })} />
        </div>
      </>}
    </section>
  );
}
