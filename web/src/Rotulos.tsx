import { useEffect, useMemo, useState } from 'react';
import { Cargando, http, Icon, useToast } from './lib';
import { Beta } from './beta';
import { Modal } from './components';
import { Select } from './Select';
import { armarBultos, faltaRotulo, htmlRotulos, MAX_ROTULOS, MEDIDAS_ROTULO, medidaRotulo, type DatosRotulo, type MedidaRotulo, type ProductoRotulo, type RenglonRotulo } from './rotulo';
import './rotulos.css';

// La ventana «Rótulos» (23/12/2026; docs/ROTULOS.md): los rótulos de las cajas de una entrega, uno por bulto, para la Zebra.
// La abren Depósito y el Cronograma con la clave de la tarjeta. Viene todo cargado; lo que se corrige acá vale solo para esta
// impresión. La vista previa es la misma hoja que se imprime.
interface Destino { nombre: string; destinatario: string; contacto: string; calle: string; localidad: string; expreso: string; productos: ProductoRotulo[]; avisos: string[] }
interface Datos { pdv: string; unidad: string; destinos: Destino[]; renglones: RenglonRotulo[]; bultos: number | null; avisos: string[] }
type Campos = Pick<DatosRotulo, 'destinatario' | 'contacto' | 'calle' | 'localidad' | 'expreso'>;
const camposDe = (d: Destino): Campos => ({ destinatario: d.destinatario, contacto: d.contacto, calle: d.calle, localidad: d.localidad, expreso: d.expreso });
const CAMPOS: Array<{ k: keyof Campos; nombre: string }> = [
  { k: 'destinatario', nombre: 'Destinatario' }, { k: 'calle', nombre: 'Dirección, piso o depto' }, { k: 'localidad', nombre: 'Localidad, código postal y provincia' },
  { k: 'contacto', nombre: 'Quién recibe y teléfono' }, { k: 'expreso', nombre: 'Expreso (si va por uno)' },
];
const PAPEL = 'crm:rotulos-papel';
const papelGuardado = () => { try { return medidaRotulo(localStorage.getItem(PAPEL)).id; } catch { return medidaRotulo(null).id; } };

// Imprime la hoja desde un marco oculto, así sale con el tamaño del rótulo y no con el de la página del Hub.
function imprimir(html: string) {
  return new Promise<void>((listo, mal) => {
    const f = document.createElement('iframe');
    f.className = 'rot-hoja'; f.setAttribute('aria-hidden', 'true'); f.tabIndex = -1;
    const sacar = () => window.setTimeout(() => f.remove(), 500);
    f.onload = async () => {
      const w = f.contentWindow!;
      for (let i = 0; i < 100 && !w.document.documentElement.dataset.listo; i++) await new Promise((r) => setTimeout(r, 50));
      const estado = w.document.documentElement.dataset.listo;
      if (estado !== 'si') { sacar(); mal(new Error(estado ? 'No entra todo en el rótulo: acortá la dirección o el destinatario.' : 'No se pudo preparar la impresión. Probá de nuevo.')); return; }
      w.onafterprint = sacar;
      w.focus(); w.print(); listo();
    };
    f.srcdoc = html;
    document.body.appendChild(f);
  });
}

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
  const [medida, setMedida] = useState<MedidaRotulo>(papelGuardado);
  const [imprimiendo, setImprimiendo] = useState(false);

  useEffect(() => {
    let vivo = true;
    http<Datos>('GET', `/deposito/rotulos?tarjeta=${encodeURIComponent(tarjeta)}`).then((d) => {
      if (!vivo) return;
      setDatos(d); setCampos(camposDe(d.destinos[0])); setBultos(d.bultos ? String(d.bultos) : '');
    }, (e: Error) => vivo && setError(e.message));
    return () => { vivo = false; };
  }, [tarjeta]);

  const d = datos?.destinos[destino];
  const n = Number(bultos) || 0;
  const rotulo: DatosRotulo | null = datos && campos ? { ...campos, pdv: datos.pdv, unidad: datos.unidad, fragil } : null;
  const cajas = useMemo(() => (datos && d ? armarBultos(d.productos, datos.renglones, n) : []), [datos, d, n]);
  const falta = rotulo ? faltaRotulo(rotulo, n) : '';
  const elegidas = cual ? cajas.filter((c) => c.n === cual) : cajas;
  const actual = cual || Math.min(ver, Math.max(1, cajas.length));
  const muestra = cajas.find((c) => c.n === actual) ?? (d ? { ...armarBultos(d.productos, [], 1)[0] } : null);
  const html = rotulo && muestra ? htmlRotulos(rotulo, [muestra], medida, { vista: true }) : '';
  // Escribiendo, la vista previa espera un momento para no parpadear con cada letra.
  const [htmlVista, setHtmlVista] = useState('');
  useEffect(() => { const t = window.setTimeout(() => setHtmlVista(html), htmlVista ? 250 : 0); return () => window.clearTimeout(t); }, [html]); // eslint-disable-line react-hooks/exhaustive-deps

  const elegirDestino = (i: number) => { setDestino(i); setCampos(camposDe(datos!.destinos[i])); setBultos(''); setCual(0); };
  const cambiarBultos = (v: string) => { setBultos(v.replace(/\D/g, '').slice(0, 3)); setCual(0); setVer(1); };
  const cambiarPapel = (m: MedidaRotulo) => { setMedida(m); try { localStorage.setItem(PAPEL, m); } catch { /* solo se recuerda */ } };
  const mandar = async () => {
    if (!rotulo || falta) return;
    setImprimiendo(true);
    try { await imprimir(htmlRotulos(rotulo, elegidas, medida)); } catch (e) { toast((e as Error).message, true); }
    setImprimiendo(false);
  };
  const avisos = datos && d ? [...(n ? [] : datos.avisos), ...d.avisos.filter((a) => !(a.startsWith('Falta la dirección') && campos?.calle) && !(a.startsWith('Falta la localidad') && campos?.localidad)
    && !(a.startsWith('Falta el código') && /\d{4}/.test(campos?.localidad ?? '')) && !(a.startsWith('No está cargado quién') && campos?.contacto))] : [];
  const papel = medidaRotulo(medida);

  return (
    <Modal title={datos?.pdv ? `Rótulos del PDV ${datos.pdv}` : 'Rótulos'} tag={<Beta de="rotulos" />} onClose={onCerrar} wide footer={<>
      <button type="button" className="btn" onClick={onCerrar}>Cancelar</button>
      <button type="button" className="btn primary" disabled={!rotulo || !!falta || imprimiendo} title={falta || undefined} onClick={() => void mandar()}>
        <Icon name="printer" size={16} />{elegidas.length > 1 ? `Imprimir ${elegidas.length} rótulos` : 'Imprimir rótulo'}</button>
    </>}>
      {error ? <p role="alert">{error}</p> : !datos || !campos ? <Cargando texto="Cargando los rótulos…" /> : (
        <div className="rot">
          <div className="rot-datos">
            {avisos.length > 0 && <ul className="rot-avisos">{avisos.map((a) => <li key={a}><Icon name="alert" size={16} />{a}</li>)}</ul>}
            {datos.destinos.length > 1 && <label className="field">A dónde van estas cajas
              <Select className="input" value={String(destino)} onChange={(e) => elegirDestino(Number(e.target.value))}>
                {datos.destinos.map((x, i) => <option key={i} value={String(i)}>{x.nombre}</option>)}
              </Select></label>}
            {CAMPOS.map((c) => <label key={c.k} className="field">{c.nombre}
              <input className="input" value={campos[c.k]} maxLength={200} onChange={(e) => setCampos({ ...campos, [c.k]: e.target.value })} /></label>)}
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
            <label className="rot-fragil"><input type="checkbox" checked={fragil} onChange={(e) => setFragil(e.target.checked)} />Frágil</label>
            <p className="rot-nota">{n > MAX_ROTULOS ? falta : 'Lo que cambies acá vale solo para esta impresión. En la impresora: escala 100 % y sin márgenes.'}</p>
          </div>
          <div className="rot-vista">
            <iframe title="Vista previa del rótulo" srcDoc={htmlVista} style={{ width: `${papel.ancho}mm`, height: `${papel.alto}mm` }} />
            {cajas.length > 1 && !cual && <div className="rot-pasar">
              <button type="button" className="btn icon" aria-label="Bulto anterior" disabled={actual <= 1} onClick={() => setVer(actual - 1)}><Icon name="chevron" size={16} /></button>
              <span>Bulto {actual} de {cajas.length}</span>
              <button type="button" className="btn icon" aria-label="Bulto siguiente" disabled={actual >= cajas.length} onClick={() => setVer(actual + 1)}><Icon name="chevron" size={16} /></button>
            </div>}
          </div>
        </div>
      )}
    </Modal>
  );
}
