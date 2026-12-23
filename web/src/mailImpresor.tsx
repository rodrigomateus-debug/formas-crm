import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Beta } from './beta';
import { Modal } from './components';
import { SelectorFecha } from './Fecha';
import { Cargando, fmtDate, http, Icon, useAsync, useToast } from './lib';
import { EVENTO_ARCHIVOS } from './pages/CargarAdjunto';
import { curvasPdf } from './pages/Logos';

// El mail al impresor (src/worker/mailImpresor.ts): se arma solo con los productos del PDV que van a ese impresor. Acá se
// revisa y sale desde la casilla de quien lo manda. Nada sale solo. Cada producto va con su boceto y su logo adjuntos; si le
// falta alguno, pregunta si va con o sin (Ro, 23/12/2026). Lo que se elige o se sube queda cargado en el producto en el momento.
// El orden y los avisos salieron de probarla con pedidos de verdad (23/12/2026): los productos antes que el texto, lo que falta
// al lado del botón de enviar y cada aviso en su producto.
type Slot = 'boceto' | 'logo';
interface Archivo { id: string; nombre: string; size: number | null; detalle: string; url: string; drive: string | null; interno?: true; sin_aprobar?: true }
interface Producto { tarea: string; nombre: string; cantidad: number | null; talles: string | null; foto: string | null; boceto: Archivo | null; bocetos: Archivo[]; logo: Archivo | null; mas_nuevo: Archivo | null }
interface Mail {
  impresor: string | null; para: string | null; desde: string; asunto: string | null; cuerpo: string | null; gmail_url: string | null; max_archivos: number; record_id: number | null;
  frases: Record<'ambos' | Slot | 'nada', string>; productos: Producto[]; opciones: Record<Slot, Archivo[]>;
  faltan: string[]; fechas: Array<{ tareas: string[]; nombre: string; egreso: string | null; retiro: string | null }>; avisos: string[]; enviados: Array<{ at: string; para: string; quien: string | null; confirmado: boolean }>;
}
type Elegidos = Record<string, Partial<Record<Slot, string | null>>>;   // null: va sin
const SLOTS: Slot[] = ['boceto', 'logo'];
// Se mandó un mail o se cargó un logo: la tabla de Producción se vuelve a leer.
export const EVENTO_MAIL_IMPRESOR = 'produccion:mail-impresor';
const dia = (d: string) => d.split('-').reverse().join('/');
const peso = (n: number | null) => (n == null ? '' : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toLocaleString('es-AR', { maximumFractionDigits: 1 })} MB`);

type Fechas = (tarea: string, campo: 'egreso_impresor' | 'retiro_impresor', valor: string) => Promise<void> | void;

// `editar`: cargar las fechas que falten sin salir de la ventana (solo quien puede editar ese PDV).
export function BotonMailImpresor({ a, editar }: { a: { task_id: string; nombre: string }; editar?: Fechas }) {
  const [abierto, setAbierto] = useState(false);
  return <>
    <button type="button" className="btn ghost xs" onClick={(e) => { e.stopPropagation(); setAbierto(true); }} title="Mail al impresor: revisarlo y mandarlo" aria-label={`Mail al impresor de ${a.nombre}`}>
      <Icon name="email" size={14} /></button>
    {/* Fuera de la tabla (portal), como «Editar»: la ventana queda aunque el mouse salga de la fila. */}
    {abierto && createPortal(<div onClick={(e) => e.stopPropagation()}><VentanaMail task={a.task_id} editar={editar} cerrar={() => setAbierto(false)} /></div>, document.body)}
  </>;
}

// En la fila: ya salió el mail al impresor con este artículo.
export function ChipMail({ m }: { m?: { at: string; para: string; confirmado: boolean } }) {
  if (!m) return null;
  const t = m.confirmado ? `Mail al impresor enviado el ${fmtDate(m.at, true)} a ${m.para}` : `Mail al impresor del ${fmtDate(m.at, true)} a ${m.para}: Gmail no confirmó si salió`;
  return <span className={`prod-mail${m.confirmado ? '' : ' duda'}`} title={t} aria-label={t}><Icon name="email" size={12} />{m.confirmado ? 'Enviado ' : 'Sin confirmar '}{new Date(m.at).toLocaleDateString('es-AR', { day: 'numeric', month: 'numeric' })}</span>;
}

function VentanaMail({ task, editar, cerrar }: { task: string; editar?: Fechas; cerrar: () => void }) {
  const [vuelta, setVuelta] = useState(0);
  const { data: m, error } = useAsync(() => http<Mail>('GET', `/produccion/${encodeURIComponent(task)}/borrador-impresor`), [task, vuelta]);
  if (m?.asunto) return <Revisar task={task} inicial={m} cerrar={cerrar} />;
  if (m && !error) return <Falta key={vuelta} m={m} editar={editar} cerrar={cerrar} seguir={() => setVuelta((n) => n + 1)} />;
  return <Modal title="Mail al impresor" tag={<Beta de="mail-impresor" />} onClose={cerrar} footer={<button className="btn" onClick={cerrar}>Cerrar</button>}>
    {error ? <div className="aviso bad">{error}</div> : <Cargando />}
  </Modal>;
}

// Falta algo para armar el mail. Las fechas se cargan acá mismo, sin buscar la columna en la tabla; lo demás dice qué es.
function Falta({ m, editar, cerrar, seguir }: { m: Mail; editar?: Fechas; cerrar: () => void; seguir: () => void }) {
  const [puestas, setPuestas] = useState<Record<string, { egreso?: string; retiro?: string }>>({});
  const [guardando, setGuardando] = useState(false);
  const filas = m.fechas.map((f) => ({ ...f, k: f.tareas[0], ...puestas[f.tareas[0]] }));
  const otras = editar ? m.faltan.filter((x) => !/^Falta la fecha de retiro|es anterior al egreso/.test(x)) : m.faltan;
  const mal = filas.find((f) => f.retiro && f.egreso && f.retiro < f.egreso), completas = filas.length > 0 && filas.every((f) => f.retiro) && !mal;
  const guardar = async () => {
    setGuardando(true);
    for (const f of m.fechas) for (const [k, campo] of [['egreso', 'egreso_impresor'], ['retiro', 'retiro_impresor']] as const) {
      const v = puestas[f.tareas[0]]?.[k];
      if (v && v !== f[k]) for (const t of f.tareas) await editar!(t, campo, v);
    }
    seguir();
  };
  const campo = (f: (typeof filas)[number], k: 'egreso' | 'retiro', nom: string) => <div className="field"><span>{nom}</span>
    <SelectorFecha valor={f[k]} onElegir={(v) => setPuestas((x) => ({ ...x, [f.k]: { ...x[f.k], [k]: v } }))} label={`${nom} de ${f.nombre}`} className="input mi-fecha">{f[k] ? dia(f[k]!) : <span className="muted">Elegir</span>}</SelectorFecha></div>;
  return <Modal title={`Mail al impresor${m.impresor ? `: ${m.impresor}` : ''}`} tag={<Beta de="mail-impresor" />} onClose={cerrar} footer={<>
    <button className="btn" onClick={cerrar}>Cerrar</button>
    {editar && filas.length > 0 && <button className="btn primary" disabled={!completas || guardando} aria-busy={guardando} onClick={guardar}>{guardando ? 'Guardando…' : 'Guardar y seguir'}</button>}
  </>}>
    <div className="mi">
      {otras.length > 0 && <><p>Para armar el mail falta cargar esto en Producción:</p><ul className="mi-faltan">{otras.map((f) => <li key={f}>{f}</li>)}</ul></>}
      {editar && filas.length > 0 && <>
        <p>Para armar el mail {filas.length === 1 ? 'falta esta fecha' : 'faltan estas fechas'}. {filas.length === 1 ? 'Queda guardada' : 'Quedan guardadas'} en Producción.</p>
        <ul className="mi-prods">{filas.map((f) => <li key={f.k} aria-label={f.nombre}><div className="mi-prod"><div className="mi-nombre"><strong>{f.nombre}</strong></div>
          <div className="mi-fechas">{campo(f, 'egreso', 'Se lo enviamos (egreso)')}{campo(f, 'retiro', 'Lo retiramos')}</div></div></li>)}</ul>
        {mal && <div className="aviso warn">{mal.nombre}: el retiro no puede ser antes del egreso.</div>}
      </>}
    </div>
  </Modal>;
}

// Lo escrito a mano queda si se cierra la ventana sin enviar (mientras el mail siga siendo el mismo).
const borrador = {
  leer(task: string, base: string): { para: string; asunto: string; cuerpo: string } | null {
    try { const x = JSON.parse(sessionStorage.getItem(`mail-impresor:${task}`) ?? 'null'); return x?.base === base ? x : null; } catch { return null; }
  },
  guardar(task: string, x: object | null) { try { if (x) sessionStorage.setItem(`mail-impresor:${task}`, JSON.stringify(x)); else sessionStorage.removeItem(`mail-impresor:${task}`); } catch { /* sin lugar: no se guarda */ } },
};

function Revisar({ task, inicial, cerrar }: { task: string; inicial: Mail; cerrar: () => void }) {
  const toast = useToast();
  const [m, setM] = useState(inicial);
  const base = JSON.stringify([inicial.para, inicial.asunto, inicial.cuerpo]);
  const original = { para: inicial.para ?? '', asunto: inicial.asunto ?? '', cuerpo: inicial.cuerpo ?? '' };
  const [previo, setPrevio] = useState(() => borrador.leer(task, base));
  const [t, setT] = useState(previo ?? original);
  const [elegidos, setElegidos] = useState<Elegidos>({});
  const [con, setCon] = useState<string[]>([]);   // los productos a los que les falta algo y se contestó «con»
  const [abierto, setAbierto] = useState<{ tarea: string; slot: Slot } | null>(null);
  const [cargando, setCargando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState('');
  const cambio = useRef(false);   // se cargó algo: al cerrar, la tabla se vuelve a leer
  const lista = useRef<HTMLUListElement>(null);
  const clave = useRef(crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);

  // Lo que va en cada producto: lo elegido acá o lo que ya tenía cargado; null, va sin; undefined, falta contestar.
  const valor = (p: Producto, s: Slot, e = elegidos): Archivo | null | undefined => {
    const v = e[p.tarea]?.[s];
    if (v === null) return null;
    return (v && (s === 'boceto' ? p.bocetos.find((x) => x.id === v) : undefined)) || p[s] || undefined;
  };
  const faltanDe = (p: Producto) => SLOTS.filter((s) => valor(p, s) === undefined);
  const incompletos = m.productos.filter((p) => faltanDe(p).length);
  // El texto nombra solo lo que se adjunta. Cambia nada más que esa frase, así no pisa lo que se haya escrito.
  const conFrase = (c: string, e: Elegidos, productos: Producto[]) => {
    const va = (s: Slot) => productos.some((p) => valor(p, s, e) !== null);
    const frase = m.frases[va('logo') && va('boceto') ? 'ambos' : va('logo') ? 'logo' : va('boceto') ? 'boceto' : 'nada'];
    const f = Object.values(m.frases).find((x) => c.includes(x));
    return f ? c.replace(f, frase) : c;
  };
  const poner = (e: Elegidos, productos = m.productos) => { setElegidos(e); setT((x) => ({ ...x, cuerpo: conFrase(x.cuerpo, e, productos) })); };
  const escribir = (x: Partial<typeof original>) => {
    const y = { ...t, ...x };
    setT(y);
    borrador.guardar(task, { ...y, cuerpo: conFrase(y.cuerpo, {}, m.productos), base });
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
      for (const [x, id] of Object.entries(r.elegidos)) e[x] = { ...e[x], [slot]: id };
      setM((x) => ({ ...x, productos: r.mail.productos, opciones: r.mail.opciones, avisos: r.mail.avisos }));
      poner(e, r.mail.productos);
      cambio.current = true;
      // Con «Con boceto y logo», al elegir el boceto sigue el logo.
      const p = r.mail.productos.find((x) => x.tarea === tareas[0]);
      setAbierto(slot === 'boceto' && p && con.includes(p.tarea) && valor(p, 'logo', e) === undefined ? { tarea: p.tarea, slot: 'logo' } : null);
      if (m.record_id) window.dispatchEvent(new CustomEvent(EVENTO_ARCHIVOS, { detail: m.record_id }));
    } catch (e) { setError((e as Error).message); } finally { setCargando(false); }
  };

  // El mismo archivo en varios productos se adjunta una vez: qué se adjunta y de quiénes es.
  const adjuntos = new Map<string, { x: Archivo; de: Producto[] }>();
  for (const p of m.productos) for (const s of SLOTS) {
    const x = valor(p, s);
    if (!x) continue;
    const k = x.drive ?? x.id, y = adjuntos.get(k) ?? { x, de: [] };
    if (!y.de.includes(p)) y.de.push(p);
    adjuntos.set(k, y);
  }
  const total = [...adjuntos.values()].reduce((n, { x }) => n + (x.size ?? 0), 0), pasado = total > m.max_archivos;
  const pesado = [...adjuntos.values()].sort((a, b) => (b.x.size ?? 0) - (a.x.size ?? 0))[0];
  const ocupado = cargando || enviando;
  // El pie: qué falta (o que está listo) y, abajo, el detalle.
  const falta = incompletos.length > 1 ? 'Falta completar productos' : incompletos.length ? `Falta el ${faltanDe(incompletos[0]).join(' y el ')}`
    : pasado ? 'Los archivos pesan demasiado' : !t.para.trim() ? 'Falta el mail del impresor' : '';
  const sinAprobar = m.productos.filter((p) => valor(p, 'boceto')?.sin_aprobar).length;
  const resumen = `${adjuntos.size ? `${adjuntos.size} ${adjuntos.size === 1 ? 'archivo adjunto' : 'archivos adjuntos'}, ${peso(total)}` : 'Sin archivos adjuntos'}.`;
  const detalle = incompletos.length > 1 ? `A ${incompletos.length} les falta el boceto o el logo.` : incompletos.length ? incompletos[0].nombre
    : pasado ? `${peso(total)} y Gmail acepta ${peso(m.max_archivos)}. El más pesado es de ${pesado.de[0].nombre}.`
      : falta ? 'Completalo arriba, en «Para».' : `${resumen}${sinAprobar ? ` ${sinAprobar === 1 ? 'Hay un boceto' : `Hay ${sinAprobar} bocetos`} sin aprobar: se puede mandar igual.` : ''}`;
  const salir = () => {
    if (ocupado) return;
    if (cambio.current) window.dispatchEvent(new CustomEvent(EVENTO_MAIL_IMPRESOR));
    cerrar();
  };
  const enviar = async () => {
    setEnviando(true); setError('');
    const datos = { para: t.para.trim(), asunto: t.asunto, cuerpo: t.cuerpo, clave: clave.current, adjuntos: Object.fromEntries(m.productos.map((p) => [p.tarea, { boceto: valor(p, 'boceto')?.id ?? null, logo: valor(p, 'logo')?.id ?? null }])) };
    try {
      await http('POST', `/produccion/${encodeURIComponent(task)}/mail-impresor`, datos);
      borrador.guardar(task, null);
      toast(`Mail enviado a ${datos.para}`);
      window.dispatchEvent(new CustomEvent(EVENTO_MAIL_IMPRESOR));
      cerrar();
    } catch (e) { setError((e as Error).message); setEnviando(false); }
  };
  const ultimo = m.enviados[0];
  // A dónde lleva «Ir»: el primero al que le falta algo o, si no, el del archivo más pesado.
  const destino = incompletos[0] ?? (pasado ? pesado.de[0] : undefined);
  const irAlPrimero = () => [...(lista.current?.children ?? [])].find((_, i) => m.productos[i] === destino)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  return <Modal title={`Mail al impresor${m.impresor ? `: ${m.impresor}` : ''}`} tag={<Beta de="mail-impresor" />} onClose={salir} footer={<>
    <div className={`mi-pie${error ? ' mal' : ''}`} role={error ? 'alert' : 'status'}>
      <div><strong>{error ? 'No se pudo' : falta || 'Listo para enviar'}</strong><span>{error || detalle}</span></div>
      {!error && destino && m.productos.length > 1 && <button type="button" className="btn ghost sm" onClick={irAlPrimero}>Ir al producto</button>}
    </div>
    <button className="btn" onClick={salir} disabled={ocupado}>Cancelar</button>
    <button className="btn primary" onClick={enviar} disabled={ocupado || !!falta} aria-busy={enviando}>{enviando ? 'Enviando…' : ultimo ? 'Enviar de nuevo' : 'Enviar mail'}</button>
  </>}>
    <div className="mi">
      {ultimo && <div className="aviso warn">{ultimo.confirmado ? `Ya se mandó el ${fmtDate(ultimo.at, true)} a ${ultimo.para}${ultimo.quien ? ` (${ultimo.quien})` : ''}.`
        : `El ${fmtDate(ultimo.at, true)} se intentó mandar a ${ultimo.para} y Gmail no confirmó si salió. Fijate en los Enviados${ultimo.quien ? ` de ${ultimo.quien}` : ''}.`}</div>}
      {m.avisos.length > 0 && <div className="aviso warn">{m.avisos.map((x) => <div key={x}>{x}</div>)}</div>}
      {pasado && <div className="aviso warn"><strong>Los archivos pesan {peso(total)} y Gmail acepta hasta {peso(m.max_archivos)}.</strong><br />El más pesado es «{pesado.x.nombre}» ({peso(pesado.x.size)}), de {pesado.de.map((p) => p.nombre).join(', ')}: cambialo por uno más liviano o tocá «No mandar» y pasáselo por otro lado.</div>}
      {previo && <div className="mi-nuevo"><span>Quedó el texto que habías cambiado antes de cerrar.</span>
        <button type="button" className="btn sm" onClick={() => { borrador.guardar(task, null); setPrevio(null); setT({ ...original, cuerpo: conFrase(original.cuerpo, elegidos, m.productos) }); }}>Volver al original</button></div>}
      <div className="mi-datos">
        <label><span>Para</span><input className="input" type="email" value={t.para} onChange={(e) => escribir({ para: e.target.value })} placeholder="mail del impresor" /></label>
        <label><span>Asunto</span><input className="input" value={t.asunto} onChange={(e) => escribir({ asunto: e.target.value })} /></label>
      </div>
      <section className="mi-bloque"><header><div><h3>{m.productos.length === 1 ? 'Producto' : 'Productos'}</h3>
        <p>{m.productos.length === 1 ? 'Va con su boceto y su logo adjuntos.' : `${m.productos.length} productos, cada uno con su boceto y su logo.`}</p></div>
        {incompletos.length > 1 && <button type="button" className="btn sm" disabled={ocupado} onClick={() => { marcar(incompletos.flatMap((p) => faltanDe(p).map((s) => ({ p, s }))), null); setAbierto(null); }}>Mandar todos sin lo que falta</button>}</header>
        <ul className="mi-prods" ref={lista}>{m.productos.map((p) => {
          const faltan = faltanDe(p), preguntar = faltan.length > 0 && !con.includes(p.tarea);
          const que = faltan.length === 2 ? ['boceto y logo', 'boceto ni logo'] : [faltan[0], faltan[0]];
          return <li key={p.tarea} aria-label={p.nombre}>
            {p.foto ? <img src={p.foto} alt="" /> : <span className="mi-sin">Sin foto</span>}
            <div className="mi-prod">
              <div className="mi-nombre"><strong>{p.nombre}</strong><span>{p.cantidad?.toLocaleString('es-AR')} {p.cantidad === 1 ? 'unidad' : 'unidades'}{p.talles ? ` · ${p.talles}` : ''}</span></div>
              {SLOTS.filter((s) => !(preguntar && faltan.includes(s))).map((s) => {
                const x = valor(p, s), ver = abierto?.tarea === p.tarea && abierto.slot === s, nom = s === 'boceto' ? 'Boceto' : 'Logo';
                const nuevo = s === 'boceto' && x && p.mas_nuevo && p.mas_nuevo.id !== x.id ? p.mas_nuevo : null;
                return <div key={s} className="mi-slot" role="group" aria-label={`${nom} de ${p.nombre}`}>
                  <div className="mi-linea"><span className="mi-que">{nom}</span>
                    {x ? <span className="mi-archivo"><a href={x.url} target="_blank" rel="noreferrer" title="Ver el archivo">{x.nombre}</a>
                      <span className="mi-meta">{peso(x.size)}{x.sin_aprobar && <span className="mi-marca" title="En el pedido quedó «Para aprobar»: hay que corregirlo. Se puede mandar igual.">Sin aprobar</span>}</span></span>
                      : <span className={`mi-archivo ${x === null ? 'mi-sin-mandar' : 'mi-pendiente'}`}>{x === null ? 'No se manda' : 'Falta elegirlo'}</span>}
                    <button type="button" className="btn ghost sm" disabled={ocupado} aria-expanded={ver} onClick={() => setAbierto(ver ? null : { tarea: p.tarea, slot: s })}>{ver ? 'Cerrar' : x ? 'Cambiar' : 'Elegir o subir'}</button>
                    {x !== null ? <button type="button" className="btn ghost sm" disabled={ocupado} onClick={() => { marcar([{ p, s }], null); if (ver) setAbierto(null); }}>No mandar</button>
                      : p[s] ? <button type="button" className="btn ghost sm" disabled={ocupado} onClick={() => marcar([{ p, s }], undefined)}>Mandar</button> : null}
                  </div>
                  {nuevo && !ver && <div className="mi-nuevo mi-sangria"><span className="mi-archivo"><span className="mi-meta">Hay uno más nuevo{nuevo.size ? `, de ${peso(nuevo.size)}` : ''}{nuevo.sin_aprobar ? ', sin aprobar' : ''}</span><a href={nuevo.url} target="_blank" rel="noreferrer">{nuevo.nombre}</a></span>
                    <button type="button" className="btn sm" disabled={ocupado} onClick={() => cargar('boceto', [p.tarea], nuevo.id)}>Usar ese</button></div>}
                  {ver && <Elegir slot={s} opciones={ordenar(p, s, m, valor)} actual={x?.id} otros={m.productos.filter((o) => o !== p && valor(o, s) === undefined)} cargando={cargando} elegir={(o, tambien) => cargar(s, [p.tarea, ...tambien], o)} />}
                </div>;
              })}
              {preguntar && <div className="mi-pregunta" role="group" aria-label={`Cómo va ${p.nombre}`}>
                <span>No tiene {que[1]} cargado. <strong>¿Cómo lo mandás?</strong></span>
                <span className="mi-botones"><button type="button" className="btn sm" disabled={ocupado} onClick={() => { setCon((c) => [...c, p.tarea]); setAbierto({ tarea: p.tarea, slot: faltan[0] }); }}>Con {que[0]}</button>
                  <button type="button" className="btn sm" disabled={ocupado} onClick={() => marcar(faltan.map((s) => ({ p, s })), null)}>Sin {que[1]}</button></span>
              </div>}
            </div>
          </li>;
        })}</ul>
      </section>
      {/* Para controlar de un vistazo antes de enviar: cada archivo, una vez, y de qué productos es. */}
      {m.productos.length > 1 && adjuntos.size > 0 && <section className="mi-bloque"><header><div><h3>Se adjunta</h3><p>{resumen.replace(/ adjuntos?/, '')} Qué archivo va con cada producto.</p></div></header>
        <ul className="mi-adj">{[...adjuntos.values()].map(({ x, de }) => <li key={x.id}><span>{x.nombre}</span><span>{de.length === m.productos.length ? 'Todos los productos' : de.map((p) => p.nombre).join(', ')}</span></li>)}</ul></section>}
      <section className="mi-bloque"><header><div><h3>Texto del mail</h3>
        <p>Abajo va la lista de productos con su foto{m.productos.length > 1 ? ' y, si no llevan todos lo mismo, el boceto y el logo de cada uno' : ''}.</p></div></header>
        <textarea className="input" aria-label="Texto" rows={Math.min(14, t.cuerpo.split('\n').length + 1)} value={t.cuerpo} onChange={(e) => escribir({ cuerpo: e.target.value })} />
        <p className="mi-meta">Sale desde {m.desde} y queda en tus Enviados.{m.gmail_url && <> También podés <a href={m.gmail_url} target="_blank" rel="noreferrer">abrirlo en Gmail</a>, sin fotos ni adjuntos.</>}</p></section>
    </div>
  </Modal>;
}

// De dónde sale el boceto o el logo: uno de los del pedido (bocetos, logos de la empresa, archivos de la conversación) o subirlo.
// `otros`: los demás productos a los que les falta, para cargarles el mismo de una vez a los que se marquen.
const TOPE = 6;
const plano = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const tipo = (p: Producto) => plano(p.nombre).match(/[a-z]{4,}/)?.[0];
// Primero lo más probable. Boceto: los que nombran al producto («Boceto Lapicera v2»), los PDF generales, los de otro
// producto del mail y las fotos. Logo: el que ya llevan los otros, los de la empresa, los vectoriales y al final los bocetos. Lo del chat interno, último.
function ordenar(p: Producto, s: Slot, m: Mail, valor: (p: Producto, s: Slot) => Archivo | null | undefined): Archivo[] {
  const nombra = (x: Archivo, o: Producto) => { const q = tipo(o); return !!q && plano(x.nombre).includes(q); };
  const clave = (x: Archivo) => x.drive ?? x.id;
  const bocetos = new Set(m.productos.flatMap((o) => o.bocetos.map(clave)));
  const quienes = (x: Archivo) => m.productos.filter((o) => { const v = o !== p ? valor(o, s) : null; return !!v && clave(v) === clave(x); });
  const lugar = (x: Archivo) => {
    if (x.interno) return 9;
    if (s === 'boceto') return /logo/.test(plano(x.nombre)) ? 5 : nombra(x, p) ? 0 : m.productos.some((o) => o !== p && nombra(x, o)) ? 3 : /\.pdf$/i.test(x.nombre) ? (/boceto/.test(plano(x.nombre)) ? 1 : 2) : 4;
    return quienes(x).length ? 0 : bocetos.has(clave(x)) || /boceto/.test(plano(x.nombre)) ? 4 : x.id.startsWith('logo:') ? 1 : /\.(ai|eps|svg|cdr)$/i.test(x.nombre) ? 2 : 3;
  };
  return m.opciones[s].map((x) => { const q = quienes(x); return { x: q.length ? { ...x, detalle: `El mismo que ${q.length > 2 ? `otros ${q.length} productos` : q.map((o) => o.nombre).join(' y ')}` } : x, n: lugar(x) }; })
    .sort((a, b) => a.n - b.n).map(({ x }) => x);
}
function Elegir({ slot, opciones, actual, otros, cargando, elegir }: { slot: Slot; opciones: Archivo[]; actual?: string; otros: Producto[]; cargando: boolean; elegir: (o: string | File, tambien: string[]) => void }) {
  const [tambien, setTambien] = useState<string[]>([]);
  const [todos, setTodos] = useState(false);
  const input = useRef<HTMLInputElement>(null), caja = useRef<HTMLDivElement>(null);
  // Se ve la lista entera y de qué producto es.
  useEffect(() => { caja.current?.closest('.mi-prods > li')?.scrollIntoView({ block: 'nearest' }); if (slot === 'logo') caja.current?.parentElement?.scrollIntoView({ block: 'nearest' }); }, [slot]);
  const lista = opciones.filter((x) => x.id !== actual), ver = todos ? lista : lista.slice(0, TOPE);
  const marcados = otros.filter((o) => tambien.includes(o.tarea)).map((o) => o.tarea);
  const ir = (o: string | File) => elegir(o, marcados);
  const casillas = otros.length > 0 && <div className="mi-tambien" role="group" aria-label={`Usar el mismo ${slot} también en`}>{otros.length <= 3 && <span className="mi-meta">Usar el mismo {slot} también en:</span>}
    {otros.map((o) => <label key={o.tarea}><input type="checkbox" checked={tambien.includes(o.tarea)} disabled={cargando} onChange={(e) => setTambien((x) => (e.target.checked ? [...x, o.tarea] : x.filter((y) => y !== o.tarea)))} />{o.nombre}</label>)}
    {otros.length > 2 && <button type="button" className="btn ghost sm" disabled={cargando} onClick={() => setTambien(marcados.length === otros.length ? [] : otros.map((o) => o.tarea))}>{marcados.length === otros.length ? 'Ninguno' : 'Marcar todos'}</button>}
  </div>;
  return <div className="mi-elegir" aria-busy={cargando} ref={caja}>
    {otros.length > 3 ? <details className="mi-varios"><summary>Usar el mismo {slot} también en otros productos{marcados.length ? ` (${marcados.length})` : ''}</summary>{casillas}</details> : casillas}
    <div className="mi-botones">
      <input ref={input} type="file" hidden accept={slot === 'boceto' ? '.pdf,image/jpeg,image/png,image/webp' : '.ai,.eps,.cdr,.svg,.pdf,.psd,.png,.jpg,.jpeg,.webp,.tif,.tiff'} aria-label={`Subir el ${slot}`}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) ir(f); }} />
      <button type="button" className="btn sm" disabled={cargando} onClick={() => input.current?.click()}><Icon name="upload" size={14} />{cargando ? 'Cargando…' : `Subir ${slot}`}</button>
      <span className="mi-meta">{lista.length ? 'o elegí uno del pedido:' : `No hay ${opciones.length ? 'otros ' : ''}archivos en el pedido que puedan ser el ${slot}.`}</span>
    </div>
    {ver.length > 0 && <ul>{ver.map((x) => <li key={x.id}>
      <button type="button" className="mi-op" disabled={cargando} onClick={() => ir(x.id)}><span>{x.nombre}</span><span className="mi-meta">{x.detalle}{x.size ? ` · ${peso(x.size)}` : ''}</span></button>
      <a href={x.url} target="_blank" rel="noreferrer" className="mi-ver" aria-label={`Ver ${x.nombre}`}>Ver</a>
    </li>)}</ul>}
    {lista.length > TOPE && <div><button type="button" className="btn ghost sm" onClick={() => setTodos(!todos)}>{todos ? 'Ver menos' : `Ver los ${lista.length}`}</button></div>}
    <p className="mi-meta">Al elegirlo queda cargado en el producto{slot === 'logo' ? ' y en los logos de la empresa' : ''}.</p>
  </div>;
}
