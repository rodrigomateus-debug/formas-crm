import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { http, useMeta, Icon, type Activity } from './lib';
import { Avatar } from './components';
import { MostrarOcultar } from './botones';
import { limpiarMail, nombreCorto, separarCita, tamanoArchivo, trozosMail } from './mail';

// Un mail en la línea de tiempo como en un cliente de correo (pedido de Rodrigo del 17/12/2026: «se ven muy solo texto»):
// quién lo mandó con su foto y nombre, a quién como chips cortos («y 2 más»), el texto sin la cita del mail anterior
// (plegada en «Mostrar mensaje anterior»), los adjuntos y, al abrirlo, el mail con su formato (HTML limpio por el Worker,
// mailVista.ts, y dibujado en un iframe aislado, sin scripts). Lo que se guarda no cambia: esto es solo para mostrar.

interface Persona { email: string; nombre: string }
interface Adjunto { parte: string; nombre: string; tipo: string; tamano: number }
interface MailCompleto { de: Persona | null; para: Persona[]; cc: Persona[]; html: string | null; adjuntos: Adjunto[]; origen: 'gmail' | 'guardado'; aviso?: string }

const PARA_VISIBLES = 2;
const deMeta = (v: unknown, nombres: Record<string, string>): Persona[] => String(v ?? '').split(/[;,]/).map((e) => e.trim().toLowerCase()).filter(Boolean)
  .map((email) => ({ email, nombre: nombres[email] ?? '' }));

// Personas del equipo: su nombre del Hub y su foto de Google.
function usePersona() {
  const { meta } = useMeta();
  return (p: Persona) => {
    const u = meta?.users.find((x) => x.email.toLowerCase() === p.email);
    const yo = meta?.me.email.toLowerCase() === p.email;
    return { ...p, nombre: yo ? 'vos' : u?.name || p.nombre, foto: u?.photo_url ?? null, delEquipo: !!u };
  };
}

export function MailActividad({ a }: { a: Activity }) {
  const persona = usePersona();
  const [abierto, setAbierto] = useState(false);
  const [todos, setTodos] = useState(false);
  const [firma, setFirma] = useState(false);
  const [cita, setCita] = useState(false);
  const [completo, setCompleto] = useState<MailCompleto | null>(null);
  const [cargando, setCargando] = useState(false);
  const nombres = (a.meta?.nombres ?? {}) as Record<string, string>;
  const deGmail = !!a.meta?.gmail_id;

  const de = persona(completo?.de ?? deMeta(a.meta?.from, nombres)[0] ?? { email: '', nombre: '' });
  const para = (completo?.para ?? deMeta(a.meta?.to, nombres)).map(persona);
  const cc = (completo?.cc ?? deMeta(a.meta?.cc, nombres)).map(persona);
  const destinatarios = [...para, ...cc];
  const adjuntos: Adjunto[] = completo?.adjuntos ?? (Array.isArray(a.meta?.adjuntos) ? a.meta.adjuntos : []);

  const partes = useMemo(() => {
    const { propio, citado } = separarCita(a.body ?? '');
    const m = limpiarMail(propio);
    const c = limpiarMail(citado);
    return { texto: m.texto || m.firma, firma: m.texto ? m.firma : '', citado: [c.texto, c.firma].filter(Boolean).join('\n\n') };
  }, [a.body]);
  const largo = partes.texto.length > 320 || partes.texto.split('\n').length > 6;
  const hayMas = deGmail || largo || !!partes.firma || !!partes.citado;

  const abrir = async () => {
    setAbierto(true);
    if (!deGmail || completo || cargando) return;
    setCargando(true);
    try { setCompleto(await http<MailCompleto>('GET', `/activities/${a.id}/mail`)); } catch { setCompleto(null); } finally { setCargando(false); }
  };

  const ver = (t: string) => trozosMail(t).map((x, i) => (typeof x === 'string' ? <Fragment key={i}>{x}</Fragment>
    : <a key={i} href={x.url} target="_blank" rel="noopener noreferrer" title={x.url}>{x.texto}</a>));
  const chip = (p: ReturnType<typeof persona>) => (
    <span key={p.email} className={`mail-dest${p.delEquipo ? ' equipo' : ''}`} title={p.email}>{nombreCorto(p)}</span>
  );

  return (
    <div className="mail">
      {(de.email || destinatarios.length > 0) && (
        <div className="mail-cab">
          <Avatar name={de.nombre || de.email} type={de.foto || de.delEquipo ? undefined : 'contact'} email={de.email} photo={de.foto} />
          <div className="mail-quien">
            <div className="ellipsis"><b>{nombreCorto(de)}</b>{de.nombre && de.nombre !== 'vos' && <span className="muted"> {de.email}</span>}</div>
            {destinatarios.length > 0 && (
              <div className="mail-para">
                {todos ? (
                  <>
                    <span className="mail-rotulo">Para</span>{para.map(chip)}
                    {cc.length > 0 && <><span className="mail-rotulo">CC</span>{cc.map(chip)}</>}
                    <button type="button" className="mail-dest mas" onClick={() => setTodos(false)}>Ver menos</button>
                  </>
                ) : (
                  <>
                    <span className="mail-rotulo">Para</span>{destinatarios.slice(0, PARA_VISIBLES).map(chip)}
                    {destinatarios.length > PARA_VISIBLES && (
                      <button type="button" className="mail-dest mas" onClick={() => setTodos(true)} title={destinatarios.slice(PARA_VISIBLES).map((p) => p.email).join(', ')}>
                        y {destinatarios.length - PARA_VISIBLES} más
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {abierto && completo?.html ? (
        <HtmlMail html={completo.html} />
      ) : (
        <>
          {partes.texto && <div className={`b${abierto ? ' open' : ''}`}>{ver(partes.texto)}</div>}
          {abierto && partes.firma && (firma
            ? <div className="b firma open">{ver(partes.firma)}</div>
            : <button type="button" className="btn ghost sm ver-firma" onClick={() => setFirma(true)}>Ver firma</button>)}
          {abierto && partes.citado && (
            <div className="mail-cita-texto">
              <MostrarOcultar abierto={cita} onClick={() => setCita(!cita)}>{cita ? 'Ocultar mensaje anterior' : 'Mostrar mensaje anterior'}</MostrarOcultar>
              {cita && <div className="b open citado">{ver(partes.citado)}</div>}
            </div>
          )}
        </>
      )}
      {completo?.aviso && abierto && <div className="small muted" style={{ marginTop: 6 }}>{completo.aviso}</div>}

      {adjuntos.length > 0 && (
        <div className="mail-adjuntos">
          {adjuntos.map((x) => (
            <a key={x.parte} className="mail-adjunto" href={`/api/activities/${a.id}/adjuntos/${encodeURIComponent(x.parte)}`} target="_blank" rel="noopener noreferrer" title={`Abrir ${x.nombre}`}>
              <Icon name={/^image\//.test(x.tipo) ? 'image' : 'clip'} size={14} />
              <span className="ellipsis">{x.nombre}</span>
              {x.tamano > 0 && <span className="muted">{tamanoArchivo(x.tamano)}</span>}
            </a>
          ))}
        </div>
      )}

      {hayMas && (
        <MostrarOcultar abierto={abierto} className="mail-ver" aria-busy={cargando || undefined} onClick={() => (abierto ? setAbierto(false) : abrir())}>
          {cargando ? 'Abriendo…' : abierto ? 'Ocultar mail completo' : 'Mostrar mail completo'}
        </MostrarOcultar>
      )}
    </div>
  );
}

// El HTML del mail en un iframe aislado: sin scripts (sandbox sin allow-scripts), con una política que solo deja cargar
// imágenes y estilos, y los links en otra pestaña. allow-same-origin es para medir el alto desde acá y para que las imágenes
// pegadas en el cuerpo (cid:) se pidan con la sesión del Hub; sin scripts adentro, nada del mail puede usarla.
const CSS_MAIL = `
  html,body{margin:0;padding:0;background:#fff;color:#1f2430}
  body{font:14px/1.5 Montserrat,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;padding:14px 16px;overflow-wrap:anywhere}
  img{max-width:100%;height:auto}
  table{max-width:100%}
  a{color:#1d4ed8}
  blockquote{margin:0 0 0 8px;padding-left:10px;border-left:3px solid #d7dbe3;color:#5b6170}
  details.hub-cita{margin-top:12px}
  details.hub-cita>summary{cursor:pointer;display:inline-block;list-style:none;font-size:12px;font-weight:600;color:#5b6170;background:#f1f3f7;border-radius:999px;padding:3px 10px}
  details.hub-cita>summary::-webkit-details-marker{display:none}
  details.hub-cita>summary::before{content:"▸ "}
  details.hub-cita[open]>summary::before{content:"▾ "}
  details.hub-cita[open]>summary{margin-bottom:10px}
`;

function HtmlMail({ html }: { html: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [alto, setAlto] = useState(160);
  const doc = useMemo(() => '<!doctype html><html><head><meta charset="utf-8">'
    + '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src \'self\' https: data:; style-src \'unsafe-inline\'; font-src https: data:">'
    + `<base target="_blank"><style>${CSS_MAIL}</style></head><body>${html}</body></html>`, [html]);
  useEffect(() => {
    const f = ref.current;
    if (!f) return;
    let ro: ResizeObserver | null = null;
    const medir = () => { const d = f.contentDocument; if (d?.body) setAlto(Math.max(60, d.documentElement.scrollHeight)); };
    const alCargar = () => {
      medir();
      const d = f.contentDocument;
      if (d?.body && 'ResizeObserver' in window) { ro = new ResizeObserver(medir); ro.observe(d.body); }
      // Las imágenes que tardan cambian el alto.
      d?.querySelectorAll('img').forEach((img) => img.addEventListener('load', medir));
    };
    f.addEventListener('load', alCargar);
    return () => { f.removeEventListener('load', alCargar); ro?.disconnect(); };
  }, [doc]);
  return <iframe ref={ref} className="mail-html" title="Mail con formato" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" srcDoc={doc} style={{ height: alto }} />;
}
