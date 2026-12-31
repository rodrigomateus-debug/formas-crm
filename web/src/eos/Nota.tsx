import { useEffect, useRef, useState } from 'react';
import { http, Icon, useAsync, useToast, AvisoError, Cargando } from '../lib';
import { EMPRESA } from '../../../src/empresa';
import { NIVELES, nivelNota, verNota } from '../../../src/eosReglas';
import { dibujar, DURA, SE_VE } from './cohete';
import { diaMes, usePersonas, type Eos, type Notas, type Reunion } from './datos';
import { ICONO, Ico } from './iconos';
import { AAsuntos, Foto, Panel, Vacio } from './partes';
import './eos.css';

// La nota de la reunión (docs/EOS.md): cada uno la pone desde su celular, con el link de esa reunión, y nadie ve ninguna hasta
// que cargaron todos los que se esperan. Ahí aparecen juntas, con la animación del promedio.

const quieto = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
// La animación. `vivo`: recién se completó y se cuenta desde cero; si no, se ve el final, quieto.
export function Escena({ nota, vivo, vuelta = 0, alLlegar }: { nota: number; vivo: boolean; vuelta?: number; alLlegar?: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null), llegar = useRef(alLlegar); llegar.current = alLlegar;
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    let raf = 0, llego = false, t0 = 0;
    const fin = () => { dibujar(c, nota, 60); if (!llego) { llego = true; llegar.current?.(); } };
    const ro = new ResizeObserver(() => { if (!raf) dibujar(c, nota, 60); });
    if ((!vivo && !vuelta) || quieto()) { fin(); ro.observe(c); return () => ro.disconnect(); }
    const paso = (ahora: number) => {
      t0 ||= ahora; const s = (ahora - t0) / 1000;
      dibujar(c, nota, s);
      if (!llego && s >= SE_VE + 0.6) { llego = true; llegar.current?.(); }
      if (s < DURA) raf = requestAnimationFrame(paso); else { raf = 0; }
    };
    raf = requestAnimationFrame(paso);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [nota, vivo, vuelta]);
  return <canvas ref={ref} className="eq-escena" role="img" aria-label={`Nota ${verNota(nota)}: ${NIVELES[nivelNota(nota)]}`} />;
}

const linkDe = (r: Pick<Reunion, 'nota_clave'>) => `${window.location.origin}/nota/${r.nota_clave}`;
// `pasada`: la de una reunión que ya terminó, sin animación si las notas ya estaban a la vista.
export function PanelNota({ t, r, pasada }: { t: Eos; r: Pick<Reunion, 'id' | 'fecha' | 'notas' | 'nota_clave' | 'notas_at'>; pasada?: boolean }) {
  const { nombre } = usePersonas(), toast = useToast(), n = r.notas, link = linkDe(r);
  const [vuelta, setVuelta] = useState(0), [llego, setLlego] = useState(false);
  // En vivo solo si se completó recién: al volver a entrar más tarde se ve el resultado, sin la animación.
  const [vivo] = useState(() => !n.vistas), reciente = vivo || (!pasada && !!r.notas_at && Date.parse(t.ahora) - Date.parse(r.notas_at) < 20_000);
  if (n.vistas && n.promedio != null) {
    const menos = n.lista.filter((x) => x.nota < 10);
    return (
      <div className="eq-dos">
        <section className="panel eq-panel"><Escena nota={n.promedio} vivo={reciente} vuelta={vuelta} alLlegar={() => setLlego(true)} />
          <div className={`eq-it${llego ? '' : ' eq-espera'}`}><h2 className="grow">{NIVELES[nivelNota(n.promedio)]}</h2><span className="muted">promedio de {n.lista.length} {n.lista.length === 1 ? 'nota' : 'notas'}</span><button type="button" className="btn" onClick={() => { setLlego(false); setVuelta(vuelta + 1); }}><Icon name="undo" size={15} />Ver de nuevo</button></div></section>
        <div className={llego ? '' : 'eq-espera'}><Panel icono={ICONO.nota} titulo={menos.length ? 'Por qué no fue un 10' : 'Un 10 de todos'}>{[...menos, ...n.lista.filter((x) => x.nota === 10)].map((x) => (
          <div className="eq-it" key={x.user_id}><Foto id={x.user_id} /><span className={`grow${x.motivo ? '' : ' muted'}`}>{x.motivo ?? nombre(x.user_id)}</span><b className="eq-num">{x.nota}</b>{x.motivo && <AAsuntos t={t} origen="nota" id={null} titulo={`Mejorar la reunión: ${x.motivo}`.slice(0, 200)} />}</div>))}</Panel></div>
      </div>
    );
  }
  const texto = `Nota de la reunión de ${t.equipo.nombre} del ${diaMes(r.fecha)}. Entrá con tu mail de ${EMPRESA.nombre} y poné la tuya: ${link}`;
  const copiar = () => (navigator.clipboard?.writeText(link) ?? Promise.reject()).then(() => toast('Link copiado.'), () => toast('No se pudo copiar. Seleccionalo y copialo a mano.', true));
  return (
    <div className="eq-dos">
      <Panel icono={ICONO.nota} titulo="Nota de la reunión" nota={`cargaron ${n.cargaron.length} de ${n.esperan.length}`}>
        {n.esperan.map((id) => <div className="eq-it" key={id}><Foto id={id} /><span className="grow">{nombre(id)}</span>{n.cargaron.includes(id) ? <span className="tag ok sin-punto"><Icon name="check" size={13} />Ya cargó</span> : <><span className="tag">Falta</span>
          {t.conduce && <button type="button" className="btn ghost sm" title="Se fue antes: no se espera su nota" onClick={() => t.hacer('PUT', `/eos/reuniones/${r.id}/asistencia`, { user_id: id, estado: 'se_fue' })}>Se fue</button>}</>}</div>)}
        {!n.esperan.length && <Vacio>No hay nadie presente. Corregí la asistencia al costado.</Vacio>}
      </Panel>
      <Panel icono="vinculo" titulo="El link de hoy"><div className="panel-body stack">
        <b className="eq-link">{link.replace(/^https?:\/\//, '')}</b>
        <div className="row wrap"><a className="btn" href={`https://wa.me/?text=${encodeURIComponent(texto)}`} target="_blank" rel="noreferrer"><Icon name="whatsapp" size={16} />Compartir por WhatsApp</a><button type="button" className="btn" onClick={copiar}><Icon name="copy" size={16} />Copiar link</button></div>
        <p className="muted eq-con"><Icon name="lock" size={15} />Las notas aparecen todas juntas, cuando están todas.</p>
      </div></Panel>
    </div>
  );
}

// ---------- La página del celular: /nota/<clave> ----------

interface Pagina { equipo: string; equipo_id: number; fecha: string; asistencia: string | null; puede: boolean; mia: { nota: number; motivo: string | null } | null; notas: Notas }
export default function NotaEos() {
  const clave = window.location.pathname.split('/')[2] ?? '';
  const { nombre, pila, yo } = usePersonas(), toast = useToast();
  const { data: d, error, reload } = useAsync(() => http<Pagina>('GET', `/eos/nota/${encodeURIComponent(clave)}`), [clave]);
  const [nota, setNota] = useState<number | null>(null), [motivo, setMotivo] = useState(''), [cambia, setCambia] = useState(false), [va, setVa] = useState(false), [llego, setLlego] = useState(false), espero = useRef(false);
  const vistas = !!d?.notas.vistas;
  if (d && !vistas) espero.current = true;   // estaba mirando cuando se completó: ve la animación
  useEffect(() => {
    if (!d || vistas) return;
    const t = setInterval(() => { if (!document.hidden) reload(); }, 4000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!d, vistas]);
  const mandar = async () => {
    setVa(true);
    try { await http('POST', `/eos/nota/${encodeURIComponent(clave)}`, { nota, motivo: nota === 10 ? '' : motivo.trim() }); setCambia(false); reload(); } catch (e) { toast((e as Error).message, true); reload(); }
    setVa(false);
  };
  const falta = nota != null && nota < 10 && motivo.trim().length < 3;
  return (
    <main className="eq-cel">
      <header><img src={EMPRESA.logoHub} alt={EMPRESA.nombre} /><h1><Icon name={ICONO.nota} size={20} />Nota de la reunión</h1>{d && <div>{d.equipo}, {diaMes(d.fecha)}</div>}</header>
      {!d ? error ? <div className="eq-cel-c"><AvisoError mensaje={error} reintentar={reload} /></div> : <Cargando />
        : vistas && d.notas.promedio != null ? <><Escena nota={d.notas.promedio} vivo={espero.current} alLlegar={() => setLlego(true)} /><div className={`eq-cel-c${llego ? '' : ' eq-espera'}`}><h2>{NIVELES[nivelNota(d.notas.promedio)]}</h2><p className="muted">{d.mia ? `Vos pusiste ${d.mia.nota}.` : 'No cargaste tu nota.'}</p>
          {d.notas.lista.filter((x) => x.motivo).map((x) => <div className="eq-it" key={x.user_id}><Foto id={x.user_id} /><span className="grow">{x.motivo}</span><b className="eq-num">{x.nota}</b></div>)}</div></>
        : !d.puede ? <div className="eq-cel-c"><h2>Esta nota la ponen los que estuvieron</h2><p>Figurás como ausente. Si estuviste, pedile a quien lleva la reunión que corrija la asistencia.</p></div>
        : d.mia && !cambia ? <div className="eq-cel-c"><h2>Listo, {pila(yo)}. Pusiste {d.mia.nota}.</h2><p>Cargaron {d.notas.cargaron.length} de {d.notas.esperan.length}. Cuando estén todas, aparece el resultado.</p>
          <div className="row wrap">{d.notas.esperan.map((id) => <span key={id} className={d.notas.cargaron.includes(id) ? '' : 'eq-falta'} title={`${nombre(id)}: ${d.notas.cargaron.includes(id) ? 'ya cargó' : 'falta'}`}><Foto id={id} /></span>)}</div>
          <button type="button" className="btn eq-grande" onClick={() => { setNota(d.mia!.nota); setMotivo(d.mia!.motivo ?? ''); setCambia(true); }}><Icon name="edit" size={16} />Cambiar mi nota</button></div>
        : <form className="eq-cel-c" onSubmit={(e) => { e.preventDefault(); if (nota && !falta && !va) void mandar(); }}><h2>¿Qué nota le ponés, {pila(yo)}?</h2>
          <div className="eq-diez" role="group" aria-label="Nota, del 1 al 10">{Array.from({ length: 10 }, (_, i) => i + 1).map((n) => <button key={n} type="button" className={nota === n ? 'on' : ''} aria-pressed={nota === n} onClick={() => setNota(n)}>{n}</button>)}</div>
          {nota != null && nota < 10 && <label className="field">¿Por qué no un 10?<textarea className="input" rows={3} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Contalo en una línea" maxLength={400} /></label>}
          {nota != null && <button className="btn primary eq-grande" disabled={va || falta}><Icon name="send" size={16} />Mandar mi nota</button>}
          <p className="small muted eq-con"><Icon name="lock" size={14} />Nadie la ve hasta que carguen todos.</p></form>}
    </main>
  );
}
