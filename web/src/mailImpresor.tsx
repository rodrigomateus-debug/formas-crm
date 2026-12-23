import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Modal } from './components';
import { Cargando, fmtDate, http, Icon, useAsync, useToast } from './lib';
import { EVENTO_ARCHIVOS } from './pages/CargarAdjunto';
import { curvasPdf } from './pages/Logos';

// El mail al impresor (src/worker/mailImpresor.ts): se arma solo con los productos del PDV que van a ese impresor. Acá se
// revisa y sale desde la casilla de quien lo manda. Nada sale solo. Cada producto va con su boceto y su logo adjuntos; si le
// falta alguno, pregunta si va con o sin (Ro, 23/12/2026). Lo que se elige o se sube queda cargado en el producto en el momento.
type Slot = 'boceto' | 'logo';
interface Archivo { id: string; nombre: string; size: number | null; detalle: string; url: string; drive: string | null }
interface Producto { tarea: string; nombre: string; cantidad: number | null; talles: string | null; foto: string | null; boceto: Archivo | null; bocetos: Archivo[]; logo: Archivo | null }
interface Mail {
  impresor: string | null; para: string | null; desde: string; asunto: string | null; cuerpo: string | null; gmail_url: string | null; max_archivos: number; record_id: number | null;
  frases: Record<'ambos' | Slot | 'nada', string>; productos: Producto[]; opciones: Record<Slot, Archivo[]>;
  faltan: string[]; avisos: string[]; enviados: Array<{ at: string; para: string; quien: string | null; confirmado: boolean }>;
}
type Elegidos = Record<string, Partial<Record<Slot, string | null>>>;   // null: va sin
const SLOTS: Slot[] = ['boceto', 'logo'];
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
  if (m?.asunto) return <Revisar task={task} inicial={m} cerrar={cerrar} />;
  return <Modal title="Mail al impresor" onClose={cerrar} footer={<button className="btn" onClick={cerrar}>Cerrar</button>}>
    {error ? <div className="aviso bad">{error}</div> : !m ? <Cargando /> : <div className="mi">
      <p>Para armar el mail{m.impresor ? ` a ${m.impresor}` : ''} falta cargar esto en Producción:</p>
      <ul className="mi-faltan">{m.faltan.map((f) => <li key={f}>{f}</li>)}</ul>
    </div>}
  </Modal>;
}

function Revisar({ task, inicial, cerrar }: { task: string; inicial: Mail; cerrar: () => void }) {
  const toast = useToast();
  const [m, setM] = useState(inicial);
  const [para, setPara] = useState(m.para ?? '');
  const [asunto, setAsunto] = useState(m.asunto ?? '');
  const [cuerpo, setCuerpo] = useState(m.cuerpo ?? '');
  const [elegidos, setElegidos] = useState<Elegidos>({});
  const [con, setCon] = useState<string[]>([]);   // los productos a los que les falta algo y se contestó «con»
  const [abierto, setAbierto] = useState<{ tarea: string; slot: Slot } | null>(null);
  const [cargando, setCargando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState('');
  const clave = useRef(crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);

  // Lo que va en cada producto: lo elegido acá o lo que ya tenía cargado; null, va sin; undefined, falta contestar.
  const valor = (p: Producto, s: Slot, e = elegidos): Archivo | null | undefined => {
    const v = e[p.tarea]?.[s];
    if (v === null) return null;
    return (v && (s === 'boceto' ? p.bocetos.find((x) => x.id === v) : undefined)) || p[s] || undefined;
  };
  const pendientes = m.productos.flatMap((p) => SLOTS.filter((s) => valor(p, s) === undefined).map((s) => ({ p, s })));
  const sinContestar = m.productos.filter((p) => !con.includes(p.tarea) && pendientes.some((x) => x.p === p));
  // El texto nombra solo lo que se adjunta. Cambia nada más que esa frase, así no pisa lo que se haya escrito.
  const poner = (e: Elegidos, productos = m.productos) => {
    setElegidos(e);
    const va = (s: Slot) => productos.some((p) => valor(p, s, e) !== null);
    const frase = m.frases[va('logo') && va('boceto') ? 'ambos' : va('logo') ? 'logo' : va('boceto') ? 'boceto' : 'nada'];
    setCuerpo((c) => { const f = Object.values(m.frases).find((x) => c.includes(x)); return f ? c.replace(f, frase) : c; });
  };
  const marcar = (xs: Array<{ p: Producto; s: Slot }>, v: null | undefined) => {
    const e = { ...elegidos };
    for (const { p, s } of xs) e[p.tarea] = { ...e[p.tarea], [s]: v };
    poner(e);
  };
  const cargar = async (slot: Slot, tareas: string[], origen: string | File) => {
    setCargando(true); setError('');
    try {
      let body: unknown = { como: slot, tareas, id: origen };
      if (origen instanceof File) {
        const fd = new FormData();
        fd.append('como', slot); fd.append('tareas', JSON.stringify(tareas)); fd.append('archivo', origen);
        const c = slot === 'logo' ? await curvasPdf(origen) : null;
        if (c) fd.append('curvas', c);
        body = fd;
      }
      const r = await http<{ elegidos: Record<string, string>; mail: Mail }>('POST', `/produccion/${encodeURIComponent(task)}/mail-impresor/archivo`, body);
      const e = { ...elegidos };
      for (const [t, id] of Object.entries(r.elegidos)) e[t] = { ...e[t], [slot]: id };
      setM((x) => ({ ...x, productos: r.mail.productos, opciones: r.mail.opciones, avisos: r.mail.avisos }));
      poner(e, r.mail.productos);
      setAbierto(null);
      if (m.record_id) window.dispatchEvent(new CustomEvent(EVENTO_ARCHIVOS, { detail: m.record_id }));
      const n = Object.keys(r.elegidos).length;
      toast(`${slot === 'logo' ? 'Logo' : 'Boceto'} cargado en ${n === 1 ? m.productos.find((p) => p.tarea in r.elegidos)?.nombre : `${n} productos`}`);
    } catch (e) { setError((e as Error).message); } finally { setCargando(false); }
  };

  // El mismo archivo en varios productos se adjunta una vez.
  const adjuntos = new Map(m.productos.flatMap((p) => SLOTS.map((s) => valor(p, s))).filter((x): x is Archivo => !!x).map((x) => [x.drive ?? x.id, x]));
  const total = [...adjuntos.values()].reduce((n, x) => n + (x.size ?? 0), 0);
  const ocupado = cargando || enviando;
  const falta = sinContestar.length ? `Elegí cómo va ${sinContestar.length === 1 ? sinContestar[0].nombre : `cada producto al que le falta el boceto o el logo (${sinContestar.length})`}.`
    : pendientes.length ? `Falta el ${pendientes[0].s} de ${pendientes[0].p.nombre}: elegilo, subilo o mandalo sin.`
      : total > m.max_archivos ? `Los archivos pesan ${peso(total)} y Gmail acepta hasta ${peso(m.max_archivos)}: tocá «No mandar» en alguno y pasáselo por otro lado.`
        : !para.trim() ? 'Poné el mail del impresor.' : '';
  const salir = () => { if (!ocupado) cerrar(); };
  const enviar = async () => {
    setEnviando(true); setError('');
    const datos = { para: para.trim(), asunto, cuerpo, clave: clave.current, adjuntos: Object.fromEntries(m.productos.map((p) => [p.tarea, { boceto: valor(p, 'boceto')?.id ?? null, logo: valor(p, 'logo')?.id ?? null }])) };
    try {
      await http('POST', `/produccion/${encodeURIComponent(task)}/mail-impresor`, datos);
      toast(`Mail enviado a ${datos.para}`);
      cerrar();
    } catch (e) { setError((e as Error).message); setEnviando(false); }
  };
  const ultimo = m.enviados[0];
  return <Modal title={`Mail al impresor${m.impresor ? `: ${m.impresor}` : ''}`} onClose={salir} footer={<>
    {m.gmail_url && <a className="btn ghost" href={m.gmail_url} target="_blank" rel="noreferrer" title="Se abre sin las fotos ni los archivos adjuntos" style={{ marginRight: 'auto' }}>Abrir en Gmail sin fotos</a>}
    <button className="btn" onClick={salir} disabled={ocupado}>Cancelar</button>
    <button className="btn primary" onClick={enviar} disabled={ocupado || !!falta} aria-busy={enviando}>{enviando ? 'Enviando…' : 'Enviar mail'}</button>
  </>}>
    <div className="mi">
      {ultimo && <div className="aviso warn">{ultimo.confirmado ? `Ya se mandó el ${fmtDate(ultimo.at, true)} a ${ultimo.para}${ultimo.quien ? ` (${ultimo.quien})` : ''}.`
        : `El ${fmtDate(ultimo.at, true)} se intentó mandar a ${ultimo.para} y Gmail no confirmó si salió. Fijate en los Enviados${ultimo.quien ? ` de ${ultimo.quien}` : ''}.`}</div>}
      {m.avisos.length > 0 && <div className="aviso warn">{m.avisos.map((x) => <div key={x}>{x}</div>)}</div>}
      <label className="field">Para<input className="input" type="email" value={para} onChange={(e) => setPara(e.target.value)} placeholder="mail del impresor" /></label>
      <label className="field">Asunto<input className="input" value={asunto} onChange={(e) => setAsunto(e.target.value)} /></label>
      <label className="field">Texto<textarea className="input" rows={Math.min(14, cuerpo.split('\n').length + 2)} value={cuerpo} onChange={(e) => setCuerpo(e.target.value)} /></label>
      <div className="mi-bloque"><h3>Productos, con su boceto y su logo</h3>
        {sinContestar.length > 1 && <div className="mi-todos"><span>A {sinContestar.length} productos les falta el boceto o el logo.</span>
          <button type="button" className="btn sm" disabled={ocupado} onClick={() => marcar(pendientes, null)}>Mandar todos sin lo que falta</button></div>}
        <ul className="mi-prods">{m.productos.map((p) => {
          const faltan = SLOTS.filter((s) => valor(p, s) === undefined), preguntar = faltan.length > 0 && !con.includes(p.tarea);
          const que = faltan.length === 2 ? ['boceto y logo', 'boceto ni logo'] : [faltan[0], faltan[0]];
          return <li key={p.tarea} aria-label={p.nombre}>
            {p.foto ? <img src={p.foto} alt="" /> : <span className="mi-sin">Sin foto</span>}
            <div className="mi-prod">
              <div>{p.nombre}<br /><span className="muted">{p.cantidad?.toLocaleString('es-AR')} {p.cantidad === 1 ? 'unidad' : 'unidades'}{p.talles ? ` · ${p.talles}` : ''}</span></div>
              {SLOTS.filter((s) => !(preguntar && faltan.includes(s))).map((s) => {
                const x = valor(p, s), ver = abierto?.tarea === p.tarea && abierto.slot === s, nom = s === 'boceto' ? 'Boceto' : 'Logo';
                const otros = m.productos.filter((o) => o !== p && valor(o, s) === undefined);
                return <div key={s} className="mi-slot" role="group" aria-label={`${nom} de ${p.nombre}`}>
                  <div className="mi-linea"><span className="muted mi-que">{nom}</span>
                    {x ? <span className="mi-archivo"><a href={x.url} target="_blank" rel="noreferrer" title="Ver el archivo">{x.nombre}</a>{x.size ? <span className="muted small"> {peso(x.size)}</span> : null}</span>
                      : <span className="mi-archivo muted">{x === null ? 'No se manda' : 'Falta elegirlo'}</span>}
                    <button type="button" className="btn ghost sm" disabled={ocupado} aria-expanded={ver} onClick={() => setAbierto(ver ? null : { tarea: p.tarea, slot: s })}>{ver ? 'Cerrar' : x ? 'Cambiar' : 'Elegir o subir'}</button>
                    {x !== null ? <button type="button" className="btn ghost sm" disabled={ocupado} onClick={() => { marcar([{ p, s }], null); if (ver) setAbierto(null); }}>No mandar</button>
                      : p[s] ? <button type="button" className="btn ghost sm" disabled={ocupado} onClick={() => marcar([{ p, s }], undefined)}>Mandar</button> : null}
                  </div>
                  {ver && <Elegir slot={s} opciones={primeroLosDe(p, m.opciones[s])} actual={x?.id} otros={otros.map((o) => o.tarea)} cargando={cargando} elegir={(o, tambien) => cargar(s, [p.tarea, ...tambien], o)} />}
                </div>;
              })}
              {preguntar && <div className="mi-pregunta" role="group" aria-label={`Cómo va ${p.nombre}`}>
                <span>No tiene {que[1]} cargado. ¿Cómo lo mandás?</span>
                <span className="mi-botones"><button type="button" className="btn sm" disabled={ocupado} onClick={() => { setCon((c) => [...c, p.tarea]); setAbierto({ tarea: p.tarea, slot: faltan[0] }); }}>Con {que[0]}</button>
                  <button type="button" className="btn sm" disabled={ocupado} onClick={() => marcar(faltan.map((s) => ({ p, s })), null)}>Sin {que[1]}</button></span>
              </div>}
            </div>
          </li>;
        })}</ul>
      </div>
      <p className="small muted">{adjuntos.size ? `${adjuntos.size} ${adjuntos.size === 1 ? 'archivo adjunto' : 'archivos adjuntos'}, ${peso(total)}. ` : ''}Sale desde {m.desde} y queda en tus Enviados.</p>
      {(error || falta) && <div className={`aviso ${error ? 'bad' : 'info'}`} role="alert">{error || falta}</div>}
    </div>
  </Modal>;
}

// De dónde sale el boceto o el logo: uno de los del pedido (bocetos, logos de la empresa, archivos de la conversación) o subirlo.
// `otros`: los demás productos a los que les falta, para cargarles el mismo de una vez.
const TOPE = 6;
const plano = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// Primero los archivos que nombran al producto («Boceto Lapicera v2» para una lapicera).
function primeroLosDe(p: Producto, xs: Archivo[]) {
  const que = plano(p.nombre).match(/[a-z]{4,}/)?.[0], es = (x: Archivo) => !!que && plano(x.nombre).includes(que);
  return [...xs.filter(es), ...xs.filter((x) => !es(x))];
}
function Elegir({ slot, opciones, actual, otros, cargando, elegir }: { slot: Slot; opciones: Archivo[]; actual?: string; otros: string[]; cargando: boolean; elegir: (o: string | File, tambien: string[]) => void }) {
  const [tambien, setTambien] = useState(false);
  const [todos, setTodos] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const lista = opciones.filter((x) => x.id !== actual), ver = todos ? lista : lista.slice(0, TOPE);
  const ir = (o: string | File) => elegir(o, tambien ? otros : []);
  return <div className="mi-elegir" aria-busy={cargando}>
    {otros.length > 0 && <label className="mi-tambien"><input type="checkbox" checked={tambien} disabled={cargando} onChange={(e) => setTambien(e.target.checked)} />
      Usar el mismo {slot} en {otros.length === 1 ? 'el otro producto al que le falta' : `los otros ${otros.length} productos a los que les falta`}</label>}
    {ver.length > 0 ? <ul>{ver.map((x) => <li key={x.id}>
      <button type="button" className="mi-op" disabled={cargando} onClick={() => ir(x.id)}><span>{x.nombre}</span><span className="muted small">{x.detalle}{x.size ? ` · ${peso(x.size)}` : ''}</span></button>
      <a href={x.url} target="_blank" rel="noreferrer" className="small" aria-label={`Ver ${x.nombre}`}>Ver</a>
    </li>)}</ul> : <p className="muted small">No hay {lista.length === opciones.length ? '' : 'otros '}archivos en el pedido que puedan ser el {slot}.</p>}
    <div className="mi-botones">
      <input ref={input} type="file" hidden accept={slot === 'boceto' ? '.pdf,image/jpeg,image/png,image/webp' : '.ai,.eps,.cdr,.svg,.pdf,.psd,.png,.jpg,.jpeg,.webp,.tif,.tiff'} aria-label={`Subir el ${slot}`}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) ir(f); }} />
      <button type="button" className="btn sm" disabled={cargando} onClick={() => input.current?.click()}><Icon name="upload" size={14} />{cargando ? 'Cargando…' : `Subir ${slot}`}</button>
      {lista.length > TOPE && <button type="button" className="btn ghost sm" onClick={() => setTodos(!todos)}>{todos ? 'Ver menos' : `Ver los ${lista.length}`}</button>}
    </div>
    <p className="muted small">Al elegirlo queda cargado en el producto{slot === 'logo' ? ' y en los logos de la empresa' : ''}.</p>
  </div>;
}
