import { useEffect, useMemo, useRef, useState } from 'react';
import { Cargando, http, Icon, useToast } from './lib';
import { Beta } from './beta';
import { Modal } from './components';
import { Select } from './Select';
import { armarBultos, avisosVigentes, faltaReparto, faltaRotulo, htmlRotulos, MAX_ROTULOS, MEDIDAS_ROTULO, medidaRotulo, type DatosRotulo, type MedidaRotulo, type ProductoRotulo, type RenglonRotulo } from './rotulo';
import { CampoDireccion, CampoExpreso } from './rotuloCampos';
import { AccionesCodigos, CampoOc, CodigoCliente, conCodigos, DestinoRotulo, EtiquetaCliente, ImprimirIgual, PideCliente, PreguntaCliente, useCliente, type DatosCliente } from './rotuloCliente';
import { aReparto, RepartoBultos, type RepartoTexto } from './rotuloReparto';
import { AyudaImpresora } from './rotuloAyuda';
import { guardarPapel, imprimir, papelGuardado } from './rotuloImprimir';
import './rotulos.css';

// La ventana «Rótulos» (23/12/2026; docs/ROTULOS.md): los rótulos de las cajas de una entrega, uno por bulto, para la Zebra.
// La abren Depósito y el Cronograma con la clave de la tarjeta. Viene todo cargado; lo que se corrige acá vale solo para esta
// impresión. La vista previa es la misma hoja que se imprime.
interface Destino { bultos?: number | null; renglones?: RenglonRotulo[]; nombre: string; destinatario: string; contacto: string; calle: string; localidad: string; expreso: string; productos: ProductoRotulo[]; avisos: string[] }
interface Datos { pdv: string; unidad: string; destinos: Destino[]; renglones: RenglonRotulo[]; bultos: number | null; avisos: string[]; cliente?: DatosCliente }
type Campos = Pick<DatosRotulo, 'destinatario' | 'contacto' | 'calle' | 'localidad' | 'expreso'>;
const camposDe = (d: Destino): Campos => ({ destinatario: d.destinatario, contacto: d.contacto, calle: d.calle, localidad: d.localidad, expreso: d.expreso });
const CAMPOS: Array<{ k: keyof Campos; nombre: string }> = [
  { k: 'destinatario', nombre: 'Destinatario' }, { k: 'calle', nombre: 'Dirección, piso o depto' }, { k: 'localidad', nombre: 'Localidad, código postal y provincia' },
  { k: 'contacto', nombre: 'Quién recibe y teléfono' }, { k: 'expreso', nombre: 'Expreso (si va por uno)' },
];
const incompleto = (d: Destino) => !d.destinatario || !d.calle || !d.localidad;
export function Rotulos({ tarjeta, onCerrar }: { tarjeta: string; onCerrar: () => void }) {
  const toast = useToast();
  const [datos, setDatos] = useState<Datos | null>(null);
  const [error, setError] = useState('');
  const [destino, setDestino] = useState(0);
  const [campos, setCampos] = useState<Campos | null>(null);
  const [bultos, setBultos] = useState('');
  const [cual, setCual] = useState(0);        // 0: todos; si no, el número de bulto (para volver a imprimir uno)
  const [ver, setVer] = useState(1);
  const [fragil, setFragil] = useState(false);
  const [repartir, setRepartir] = useState(true);
  const [manual, setManual] = useState<RepartoTexto | null>(null);
  const [medida, setMedida] = useState<MedidaRotulo>(papelGuardado);
  const [imprimiendo, setImprimiendo] = useState(false);
  const [abierto, setAbierto] = useState(false);   // los campos de la entrega; si falta algo, ya vienen abiertos
  const caja = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let vivo = true;
    http<Datos>('GET', `/deposito/rotulos?tarjeta=${encodeURIComponent(tarjeta)}`).then((d) => {
      if (!vivo) return;
      setDatos(d); setCampos(camposDe(d.destinos[0])); setAbierto(incompleto(d.destinos[0])); setBultos(String(d.destinos[0].bultos ?? d.bultos ?? ''));
    }, (e: Error) => vivo && setError(e.message));
    return () => { vivo = false; };
  }, [tarjeta]);

  const todos = useMemo(() => datos?.destinos.flatMap((x) => x.productos) ?? [], [datos]);
  const cliente = useCliente(datos?.cliente, todos, datos?.unidad === 'Corporate');
  const d = datos?.destinos[destino];
  const n = Number(bultos) || 0;
  const rotulo: DatosRotulo | null = datos && campos ? { ...campos, pdv: datos.pdv, unidad: datos.unidad, fragil, oc: cliente.oc } : null;
  const cajas = useMemo(() => (datos && d ? armarBultos(cliente.conCodigo(d.productos), d.renglones ?? datos.renglones, n, { repartir, manual: manual && aReparto(manual) }) : []), [datos, d, n, repartir, manual, cliente.codigos]); // eslint-disable-line react-hooks/exhaustive-deps
  const falta = rotulo && d ? faltaRotulo(rotulo, n) || (manual ? faltaReparto(d.productos, n, aReparto(manual)) : '') : '';
  // Lo que pide el cliente y falta: frena, salvo que se diga por qué se imprime igual (docs/CLIENTE-PIDE.md).
  const pide = d && campos ? [{ calle: campos.calle, productos: d.productos }] : [];
  const faltaCliente = cliente.faltan(pide), frena = faltaCliente.length > 0 && cliente.aceptado !== faltaCliente.join(' ');
  const ven = !!campos && conCodigos(cliente, [campos.calle]);
  const irAlFaltante = () => { const f = cliente.campoQueFalta(pide); if (f) caja.current?.querySelector<HTMLElement>(`[data-campo="${f.campo}"] input`)?.focus(); };
  const elegidas = cual ? cajas.filter((c) => c.n === cual) : cajas;
  const actual = cual || Math.min(ver, Math.max(1, cajas.length));
  const muestra = cajas.find((c) => c.n === actual) ?? (d ? { ...armarBultos(cliente.conCodigo(d.productos), [], 1)[0] } : null);
  const html = rotulo && muestra ? htmlRotulos(rotulo, [muestra], medida, { vista: true }) : '';
  // Escribiendo, la vista previa espera un momento para no parpadear con cada letra.
  const [htmlVista, setHtmlVista] = useState('');
  useEffect(() => { const t = window.setTimeout(() => setHtmlVista(html), htmlVista ? 250 : 0); return () => window.clearTimeout(t); }, [html]); // eslint-disable-line react-hooks/exhaustive-deps

  const cambiar = (c: Partial<Campos>) => setCampos((x) => (x ? { ...x, ...c } : x));
  const elegirDestino = (i: number) => { setDestino(i); setCampos(camposDe(datos!.destinos[i])); setAbierto(incompleto(datos!.destinos[i])); setBultos(String(datos!.destinos[i].bultos ?? '')); setCual(0); setVer(1); setManual(null); };
  const cambiarBultos = (v: string) => { setBultos(v.replace(/\D/g, '').slice(0, 3)); setCual(0); setVer(1); setManual(null); };
  const cambiarPapel = (m: MedidaRotulo) => { setMedida(m); guardarPapel(m); };
  const mandar = async (motivo?: string) => {
    if (!rotulo || falta || (frena && !motivo)) return;
    setImprimiendo(true);
    if (motivo) cliente.setAceptado(faltaCliente.join(' '));
    await cliente.guardar(pide, motivo);
    try { await imprimir(htmlRotulos(rotulo, elegidas, medida)); } catch (e) { toast((e as Error).message, true); }
    setImprimiendo(false);
  };
  const avisos = datos && d ? [...(n ? [] : datos.avisos), ...(campos ? avisosVigentes(d.avisos, campos) : [])] : [];
  const papel = medidaRotulo(medida);

  return (
    <Modal title={datos?.pdv ? `Rótulos del PDV ${datos.pdv}` : 'Rótulos'} tag={<Beta de="rotulos" />} onClose={onCerrar} wide footer={<>
      <button type="button" className="btn" onClick={onCerrar}>Cancelar</button>
      <button type="button" className="btn primary" disabled={!rotulo || !!falta || frena || imprimiendo} title={falta || (frena ? faltaCliente.join(' ') : undefined)} onClick={() => void mandar()}>
        <Icon name="printer" size={16} />{elegidas.length > 1 ? `Imprimir ${elegidas.length} rótulos` : 'Imprimir rótulo'}</button>
    </>}>
      {error ? <p role="alert">{error}</p> : !datos || !campos ? <Cargando texto="Cargando los rótulos…" /> : (
        <div className="rot">
          <div className="rot-datos" ref={caja}>
            {avisos.length > 0 && <ul className="rot-avisos">{avisos.map((a) => <li key={a}><Icon name="alert" size={16} />{a}</li>)}</ul>}
            {datos.destinos.length > 1 && <label className="field">A dónde van estas cajas
              <Select className="input" value={String(destino)} onChange={(e) => elegirDestino(Number(e.target.value))}>
                {datos.destinos.map((x, i) => <option key={i} value={String(i)}>{x.nombre}</option>)}
              </Select></label>}
            <DestinoRotulo d={campos} abierto={abierto} onAbrir={setAbierto}>{CAMPOS.map((c) => (c.k === 'calle' ? <CampoDireccion key={`calle${destino}`} etiqueta={c.nombre} valor={campos.calle} onTexto={(calle) => cambiar({ calle })} onElegir={(x) => cambiar({ calle: x.calle, localidad: x.localidad })} />
              : c.k === 'expreso' ? <CampoExpreso key={c.k} etiqueta={c.nombre} valor={campos.expreso} onCambia={(expreso) => cambiar({ expreso })} />
                : <label key={c.k} className="field">{c.nombre}<input className="input" value={campos[c.k]} maxLength={200} onChange={(e) => cambiar({ [c.k]: e.target.value })} /></label>))}</DestinoRotulo>
            <CampoOc c={cliente} calles={[campos.calle]} />
            <EtiquetaCliente c={cliente} calles={[campos.calle]} />
            <PreguntaCliente key={`pregunta${destino}`} c={cliente} calles={[campos.calle]} />
            {d && ven && d.productos.map((p) => <div key={p.id} className="rot-prod-cliente"><b>{p.cantidad != null ? `${p.cantidad.toLocaleString('es-AR')} ` : ''}{p.nombre}</b><CodigoCliente c={cliente} p={p} calle={campos.calle} /></div>)}
            {d && <AccionesCodigos key={destino} c={cliente} productos={d.productos} calle={campos.calle} ven={ven} />}
            <div className="rot-fila">
              <label className="field">Bultos<input className="input" inputMode="numeric" value={bultos} onChange={(e) => cambiarBultos(e.target.value)} /></label>
              <label className="field">Cuáles imprimir
                <Select className="input" value={String(cual)} onChange={(e) => setCual(Number(e.target.value))}>
                  <option value="0">Todos</option>
                  {cajas.map((c) => <option key={c.n} value={String(c.n)}>{`Solo el ${c.n}`}</option>)}
                </Select></label>
              <label className="field">Papel
                <Select className="input" value={medida} onChange={(e) => cambiarPapel(e.target.value as MedidaRotulo)}>
                  {MEDIDAS_ROTULO.map((m) => <option key={m.id} value={m.id}>{m.nombre}</option>)}
                </Select></label>
            </div>
            {d && <RepartoBultos productos={d.productos} renglones={d.renglones ?? datos.renglones} bultos={n} repartir={repartir} manual={manual} onRepartir={setRepartir} onManual={setManual} />}
            <label className="rot-fragil"><input type="checkbox" checked={fragil} onChange={(e) => setFragil(e.target.checked)} />Frágil</label>
            <p className="rot-nota">{n > MAX_ROTULOS ? falta : 'Lo que cambies acá vale solo para esta impresión, salvo la orden de compra y los códigos del cliente, que quedan guardados.'}</p>
            <PideCliente c={cliente} calles={[campos.calle]} />
            <AyudaImpresora medida={medida} />
          </div>
          <div className="rot-vista">
            <iframe title="Vista previa del rótulo" srcDoc={htmlVista} style={{ width: `${papel.ancho}mm`, height: `${papel.alto}mm` }} />
            {cajas.length > 1 && !cual && <div className="rot-pasar">
              <button type="button" className="btn icon" aria-label="Bulto anterior" disabled={actual <= 1} onClick={() => setVer(actual - 1)}><Icon name="chevron" size={16} /></button>
              <span>Bulto {actual} de {cajas.length}</span>
              <button type="button" className="btn icon" aria-label="Bulto siguiente" disabled={actual >= cajas.length} onClick={() => setVer(actual + 1)}><Icon name="chevron" size={16} /></button>
            </div>}
            {frena && !falta && <ImprimirIgual falta={faltaCliente} onIr={irAlFaltante} onIgual={(m) => void mandar(m)} />}
          </div>
        </div>
      )}
    </Modal>
  );
}
