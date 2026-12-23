import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BotonAgregar, BotonIcono } from './botones';
import { Modal } from './components';
import { Cargando, fmtDate, http, Icon, useAsync, useToast } from './lib';

// El mail al impresor (src/worker/mailImpresor.ts): se arma solo con los productos del PDV que van a ese impresor. Acá se
// revisa, se eligen el logo y los bocetos que van adjuntos y sale desde la casilla de quien lo manda. Nada sale solo.
interface Archivo { id: string; tipo: 'logo' | 'boceto'; nombre: string; size: number | null; detalle: string; elegido: boolean; url: string }
interface Mail {
  impresor: string | null; para: string | null; desde: string; asunto: string | null; cuerpo: string | null; gmail_url: string | null; max_archivos: number;
  productos: Array<{ nombre: string; cantidad: number | null; talles: string | null; foto: string | null }>;
  faltan: string[]; avisos: string[]; archivos: Archivo[]; enviados: Array<{ at: string; para: string; quien: string | null; confirmado: boolean }>;
}
const peso = (n: number | null) => (n == null ? '' : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toLocaleString('es-AR', { maximumFractionDigits: 1 })} MB`);

export function BotonMailImpresor({ a }: { a: { task_id: string; nombre: string } }) {
  const [abierto, setAbierto] = useState(false);
  return <>
    <button type="button" className="btn ghost xs" onClick={(e) => { e.stopPropagation(); setAbierto(true); }} title="Mail al impresor: revisarlo y mandarlo" aria-label={`Mail al impresor de ${a.nombre}`}>
      <Icon name="email" size={14} /></button>
    {/* Fuera de la tabla (portal), como «Editar»: la ventana queda aunque el mouse salga de la fila. */}
    {abierto && createPortal(<div onClick={(e) => e.stopPropagation()}><VentanaMail task={a.task_id} cerrar={() => setAbierto(false)} /></div>, document.body)}
  </>;
}

function VentanaMail({ task, cerrar }: { task: string; cerrar: () => void }) {
  const { data: m, error } = useAsync(() => http<Mail>('GET', `/produccion/${encodeURIComponent(task)}/borrador-impresor`), [task]);
  if (m?.asunto) return <Revisar task={task} m={m} cerrar={cerrar} />;
  return <Modal title="Mail al impresor" onClose={cerrar} footer={<button className="btn" onClick={cerrar}>Cerrar</button>}>
    {error ? <div className="aviso bad">{error}</div> : !m ? <Cargando /> : <div className="mi">
      <p>Para armar el mail{m.impresor ? ` a ${m.impresor}` : ''} falta cargar esto en Producción:</p>
      <ul className="mi-faltan">{m.faltan.map((f) => <li key={f}>{f}</li>)}</ul>
    </div>}
  </Modal>;
}

function Revisar({ task, m, cerrar }: { task: string; m: Mail; cerrar: () => void }) {
  const toast = useToast();
  const [para, setPara] = useState(m.para ?? '');
  const [asunto, setAsunto] = useState(m.asunto ?? '');
  const [cuerpo, setCuerpo] = useState(m.cuerpo ?? '');
  const [elegidos, setElegidos] = useState(() => new Set(m.archivos.filter((x) => x.elegido).map((x) => x.id)));
  const [subidos, setSubidos] = useState<File[]>([]);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState('');
  const clave = useRef(crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);
  const input = useRef<HTMLInputElement>(null);
  const cambiar = (id: string) => setElegidos((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });
  const total = m.archivos.filter((x) => elegidos.has(x.id)).reduce((n, x) => n + (x.size ?? 0), 0) + subidos.reduce((n, f) => n + f.size, 0);
  const pasado = total > m.max_archivos, sinArchivos = !elegidos.size && !subidos.length;
  const falta = !para.trim() ? 'Poné el mail del impresor.' : sinArchivos ? 'Adjuntá el logo o el boceto: el mail dice que los compartís.'
    : pasado ? `Los archivos pesan ${peso(total)} y Gmail acepta hasta ${peso(m.max_archivos)}: sacá alguno.` : '';
  const salir = () => { if (!enviando) cerrar(); };
  const enviar = async () => {
    setEnviando(true); setError('');
    const datos = { para: para.trim(), asunto, cuerpo, archivos: [...elegidos], clave: clave.current };
    let body: unknown = datos;
    if (subidos.length) { const fd = new FormData(); fd.append('datos', JSON.stringify(datos)); for (const f of subidos) fd.append('archivo', f); body = fd; }
    try {
      await http('POST', `/produccion/${encodeURIComponent(task)}/mail-impresor`, body);
      toast(`Mail enviado a ${datos.para}`);
      cerrar();
    } catch (e) { setError((e as Error).message); setEnviando(false); }
  };
  const ultimo = m.enviados[0];
  return <Modal title={`Mail al impresor${m.impresor ? `: ${m.impresor}` : ''}`} onClose={salir} footer={<>
    {m.gmail_url && <a className="btn ghost" href={m.gmail_url} target="_blank" rel="noreferrer" title="Se abre sin las fotos ni los archivos adjuntos" style={{ marginRight: 'auto' }}>Abrir en Gmail sin fotos</a>}
    <button className="btn" onClick={salir} disabled={enviando}>Cancelar</button>
    <button className="btn primary" onClick={enviar} disabled={enviando || !!falta} aria-busy={enviando}>{enviando ? 'Enviando…' : 'Enviar mail'}</button>
  </>}>
    <div className="mi">
      {ultimo && <div className="aviso warn">{ultimo.confirmado ? `Ya se mandó el ${fmtDate(ultimo.at, true)} a ${ultimo.para}${ultimo.quien ? ` (${ultimo.quien})` : ''}.`
        : `El ${fmtDate(ultimo.at, true)} se intentó mandar a ${ultimo.para} y Gmail no confirmó si salió. Fijate en los Enviados${ultimo.quien ? ` de ${ultimo.quien}` : ''}.`}</div>}
      {m.avisos.length > 0 && <div className="aviso warn">{m.avisos.map((x) => <div key={x}>{x}</div>)}</div>}
      <label className="field">Para<input className="input" type="email" value={para} onChange={(e) => setPara(e.target.value)} placeholder="mail del impresor" /></label>
      <label className="field">Asunto<input className="input" value={asunto} onChange={(e) => setAsunto(e.target.value)} /></label>
      <label className="field">Texto<textarea className="input" rows={Math.min(14, cuerpo.split('\n').length + 3)} value={cuerpo} onChange={(e) => setCuerpo(e.target.value)} /></label>
      <div className="mi-bloque"><h3>Productos, abajo del texto</h3>
        <ul className="mi-prods">{m.productos.map((p, i) => <li key={i}>
          {p.foto ? <img src={p.foto} alt="" /> : <span className="mi-sin">Sin foto</span>}
          <span>{p.nombre}<br /><span className="muted">{p.cantidad?.toLocaleString('es-AR')} {p.cantidad === 1 ? 'unidad' : 'unidades'}{p.talles ? ` · ${p.talles}` : ''}</span></span>
        </li>)}</ul>
      </div>
      <div className="mi-bloque"><h3>Logo y bocetos adjuntos</h3>
        {m.archivos.length > 0 && <ul className="mi-archivos">{m.archivos.map((x) => <li key={x.id}>
          <label><input type="checkbox" checked={elegidos.has(x.id)} onChange={() => cambiar(x.id)} />
            <span>{x.nombre}<br /><span className="muted small">{x.detalle}{x.size ? ` · ${peso(x.size)}` : ''}</span></span></label>
          <a href={x.url} target="_blank" rel="noreferrer" className="small">Ver</a>
        </li>)}</ul>}
        {subidos.length > 0 && <ul className="mi-archivos">{subidos.map((f, i) => <li key={`${f.name}${i}`}>
          <span className="mi-subido">{f.name}<br /><span className="muted small">De tu computadora · {peso(f.size)}</span></span>
          <BotonIcono icono="x" titulo={`Sacar ${f.name}`} onClick={() => setSubidos((s) => s.filter((_, j) => j !== i))} />
        </li>)}</ul>}
        <input ref={input} type="file" multiple hidden onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; setSubidos((s) => [...s, ...fs]); }} />
        <BotonAgregar onClick={() => input.current?.click()}>Agregar archivo</BotonAgregar>
      </div>
      <p className="small muted">Sale desde {m.desde} y queda en tus Enviados.</p>
      {(error || falta) && <div className={`aviso ${error ? 'bad' : 'info'}`} role="alert">{error || falta}</div>}
    </div>
  </Modal>;
}
