import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { http, useToast, Icon } from '../lib';
import { useCerrarConAtras, useVolver } from './base';
import { lindo } from '../pages/Cronograma';
import { AdjuntosEncargo, filtrarArchivos, subirAdjuntos } from '../adjuntosEncargo';
import {
  ListaEncargos, EncargoModal, ElegirDestino, ElegirDia, DestinoElegido, Items, ElegirTipo, cuando, proximoHabil, vacio, llevaAlgo, retiraAlgo, renglones, pdvsDe, type TipoEnc,
  type DestinoOpcion, type Encargo, type ItemForm, type Sugerencias,
} from '../pages/Recorridos';

// Recorridos en el celular (versión celular, perfil Ventas): «Nuevo encargo» bien a mano y la lista de los suyos. El
// encargo se carga en un asistente a pantalla completa, un paso por pantalla: ¿A dónde? → ¿Qué día? → ¿Qué hay que hacer?
// Usa las mismas piezas que el de escritorio (Recorridos.tsx), así las sugerencias y el «Ya van» son los mismos.

export function RecorridosMovil() {
  const [sp, setSp] = useSearchParams();
  const navigate = useNavigate();
  const abierto = Number(sp.get('encargo')) || null;
  const [version, setVersion] = useState(0);
  const cerrar = useCallback(() => setSp((p) => { const n = new URLSearchParams(p); n.delete('encargo'); return n; }, { replace: true }), [setSp]);
  return (
    <div className="m-pag">
      <div className="m-pag-cab"><h1>Recorridos</h1></div>
      <button type="button" className="btn primary m-grande" onClick={() => navigate('/recorridos/nuevo')}><Icon name="plus" size={18} />Nuevo encargo</button>
      <div className="m-rc-lista">
        <ListaEncargos version={version} onAbrir={(id) => setSp((p) => { const n = new URLSearchParams(p); n.set('encargo', String(id)); return n; }, { replace: true })} />
      </div>
      {abierto && <EncargoAbierto id={abierto} onClose={cerrar} onListo={() => { cerrar(); setVersion((v) => v + 1); }} />}
    </div>
  );
}

// El encargo abierto (el modal de siempre, a pantalla completa): se cierra también con el botón Atrás.
export function EncargoAbierto(props: { id: number; onClose: () => void; onListo: () => void }) {
  useCerrarConAtras(props.onClose);
  return <EncargoModal {...props} />;
}

const PASOS = ['¿A dónde?', '¿Qué día?', '¿Qué hay que hacer?'];

export function EncargoAsistente() {
  const navigate = useNavigate();
  const toast = useToast();
  // Desde la ficha de un cliente («Encargo»): el destino ya elegido, se arranca en el día.
  const desde = (useLocation().state as { destino?: DestinoOpcion } | null)?.destino ?? null;
  const [paso, setPaso] = useState(desde ? 1 : 0);
  const [sug, setSug] = useState<Sugerencias | null>(null);
  const [destino, setDestino] = useState<DestinoOpcion | null>(desde);
  const [fecha, setFecha] = useState(proximoHabil());
  const [llevar, setLlevar] = useState<ItemForm[]>([vacio()]);
  const [retirar, setRetirar] = useState<ItemForm[]>([vacio()]);
  const [tipo, setTipo] = useState<TipoEnc | null>(null);
  // Lo que trae el destino de la ficha (el pedido, a quién preguntar) se carga igual que al elegirlo acá.
  const [extra, setExtra] = useState({ desde: '', hacia: '', horario: '', contacto: desde?.contacto && /[a-z]/i.test(desde.contacto) ? desde.contacto : '', notas: '', urgente: false, record_id: desde?.record_id ?? null as number | null });
  const volver = useVolver();
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState('');
  // Fotos y archivos (adjuntosEncargo.tsx): esperan acá y se suben apenas se carga el encargo.
  const [pendientes, setPendientes] = useState<File[]>([]);
  const agregar = (fs: File[]) => { const { ok, aviso } = filtrarArchivos(fs, pendientes.length); if (aviso) toast(aviso, true); setPendientes((p) => [...p, ...ok]); };

  // Un mismo lugar no aparece dos veces (en «A donde más mandás» y en «De tus pedidos»).
  useEffect(() => {
    http<Sugerencias>('GET', '/recorridos/sugerencias').then((s) => {
      const vistos = new Set<string>();
      const nuevos = (l: DestinoOpcion[] = []) => l.filter((d) => { if (vistos.has(d.key)) return false; vistos.add(d.key); return true; });
      setSug({ ...s, frecuentes: nuevos(s.frecuentes), de_pedidos: nuevos(s.de_pedidos), generales: nuevos(s.generales) });
    }, () => setSug({ frecuentes: [], de_pedidos: [], bases: [], organiza: false }));
  }, []);
  // Cada paso arranca arriba de todo.
  const cuerpo = useRef<HTMLDivElement>(null);
  useEffect(() => { cuerpo.current?.scrollTo(0, 0); }, [paso]);

  const elegir = (d: DestinoOpcion) => {
    setDestino(d);
    setExtra((x) => ({ ...x, record_id: x.record_id ?? d.record_id ?? null, contacto: x.contacto || (d.contacto && /[a-z]/i.test(d.contacto) ? d.contacto : '') }));
    setPaso(1);
  };
  const salir = () => volver('/recorridos');
  const atras = () => (paso === 0 || (desde && paso === 1) ? salir() : setPaso(paso - 1));
  const hayAlgo = renglones(llevar, llevaAlgo(tipo)).length + renglones(retirar, retiraAlgo(tipo)).length > 0 || !!extra.notas.trim();

  async function guardar() {
    if (!destino) { setPaso(0); return; }
    if (!hayAlgo) { setError('Contá qué hay que llevar o retirar (o dejá una nota).'); return; }
    setOcupado(true); setError('');
    try {
      const r = await http<Encargo>('POST', '/recorridos/encargos', {
        fecha, llevar: renglones(llevar, llevaAlgo(tipo)), retirar: renglones(retirar, retiraAlgo(tipo)), ...extra,
        desde: extra.desde || null, hacia: extra.hacia || null,
        destino: { lugar_id: destino.lugar_id, company_id: destino.company_id, nombre: destino.nombre, direccion: destino.direccion, guardar: destino.tipo === 'suelto' && !!(destino as DestinoOpcion & { guardar?: boolean }).guardar },
      });
      const fallaron = pendientes.length ? (await subirAdjuntos(r.id, pendientes)).errores.join(' ') : '';
      toast(`Listo: ${lindo(r.destino)}, ${cuando(r.fecha).toLowerCase()}. Logística lo ve en el cronograma.`);
      if (fallaron) toast(`El encargo quedó cargado, pero no subió: ${fallaron} Abrilo y volvé a agregarlo.`, true);
      if (desde) salir(); else navigate('/recorridos', { replace: true });
    } catch (e) { setError((e as Error).message); setOcupado(false); }
  }

  const bases = sug?.bases ?? [];
  return (
    <div className="m-asis">
      <header className="m-asis-cab">
        <button type="button" className="btn ghost icon" onClick={atras} aria-label={paso === 0 || (desde && paso === 1) ? 'Salir' : 'Paso anterior'}><Icon name={paso === 0 || (desde && paso === 1) ? 'x' : 'chevron'} size={22} /></button>
        <div className="m-asis-tit"><b>Nuevo encargo</b><small>Paso {paso + 1} de 3 · {PASOS[paso]}</small></div>
        <span style={{ width: 36 }} />
        <div className="m-asis-barra" aria-hidden="true"><i style={{ width: `${((paso + 1) / 3) * 100}%` }} /></div>
      </header>

      <div className="m-asis-cuerpo rc-modal" ref={cuerpo}>
        {paso === 0 && (
          <section className="rc-paso">
            <h3>¿A dónde tiene que ir el chofer?</h3>
            <ElegirDestino sug={sug} onElegir={elegir} autoFocus={false} />
          </section>
        )}
        {paso === 1 && destino && (
          <section className="rc-paso">
            <DestinoElegido d={destino} editable onCambiar={() => setPaso(0)} />
            <h3>¿Qué día?</h3>
            <ElegirDia destino={destino} fecha={fecha} editable onFecha={setFecha} />
          </section>
        )}
        {paso === 2 && destino && (
          <section className="rc-paso">
            <div className="m-asis-resumen"><b>{lindo(destino.nombre)}</b><span>{cuando(fecha)}</span>
              <button type="button" className="m-link" onClick={() => setPaso(1)}>Cambiar</button></div>
            <ElegirTipo tipo={tipo} editable onTipo={setTipo} />
            {llevaAlgo(tipo) && <Items titulo="Llevar" ayuda="Lo que el chofer deja ahí" items={llevar} onChange={setLlevar} editable pdvs={pdvsDe(destino)} />}
            {retiraAlgo(tipo) && <Items titulo="Retirar" ayuda="Lo que el chofer trae" items={retirar} onChange={setRetirar} editable pdvs={pdvsDe(destino)} conCodigo />}
            <label className="field">Nota para Logística y el chofer<textarea className="input" rows={2} value={extra.notas} onChange={(e) => setExtra({ ...extra, notas: e.target.value })} placeholder="Para Delfina, dejar en recepción…" maxLength={1000} /></label>
            <AdjuntosEncargo adjuntos={[]} pendientes={pendientes} editable pegar={false} subiendo={ocupado} onAgregar={agregar} onSacar={() => undefined}
              onSacarPendiente={(i) => setPendientes((p) => p.filter((_, k) => k !== i))} />
            <label className="m-switch"><input type="checkbox" checked={extra.urgente} onChange={(e) => setExtra({ ...extra, urgente: e.target.checked })} /><span>Tiene que ir sí o sí ese día</span></label>
            <details className="m-mas-datos">
              <summary>Más datos (horario, a quién preguntar, de dónde sale)</summary>
              <label className="field">Horario<input className="input" value={extra.horario} onChange={(e) => setExtra({ ...extra, horario: e.target.value })} placeholder="10 a 16, después del mediodía…" maxLength={120} /></label>
              <label className="field">Preguntar por<input className="input" value={extra.contacto} onChange={(e) => setExtra({ ...extra, contacto: e.target.value })} placeholder="Nombre y teléfono" maxLength={200} /></label>
              {bases.length > 0 && llevaAlgo(tipo) && llevar.some((i) => i.que.trim()) && (
                <div className="rc-base"><span className="small muted">Lo que hay que llevar está en</span>
                  {bases.map((b) => <button key={b.id} type="button" className={`chip${(extra.desde || bases[0].id) === b.id ? ' on' : ''}`} onClick={() => setExtra({ ...extra, desde: b.id })}>{b.nombre}</button>)}</div>
              )}
              {bases.length > 0 && retiraAlgo(tipo) && retirar.some((i) => i.que.trim()) && (
                <div className="rc-base"><span className="small muted">Lo que se retira va a</span>
                  {bases.map((b) => <button key={b.id} type="button" className={`chip${(extra.hacia || bases[0].id) === b.id ? ' on' : ''}`} onClick={() => setExtra({ ...extra, hacia: b.id })}>{b.nombre}</button>)}</div>
              )}
            </details>
            {error && <div className="aviso warn small">{error}</div>}
          </section>
        )}
      </div>

      {paso > 0 && (
        <footer className="m-asis-pie">
          {paso === 1 && <button type="button" className="btn primary m-grande" onClick={() => setPaso(2)}>Siguiente: qué hay que hacer</button>}
          {paso === 2 && <button type="button" className="btn primary m-grande" disabled={ocupado || !hayAlgo} onClick={guardar}>{ocupado ? 'Cargando…' : 'Cargar encargo'}</button>}
        </footer>
      )}
    </div>
  );
}
