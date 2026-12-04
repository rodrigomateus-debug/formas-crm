import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { http, Icon, fmtDate, Cargando, useMeta, useToast, useAsync, useDebounced } from '../lib';
import { Modal } from '../components';
import { Select } from '../Select';

// Email marketing, parte 4 (src/worker/plantillas.ts, docs/EMAIL-MARKETING.md): plantillas de mail por bloques.
// Marketing arma el contenido; el marco de la marca y el pie legal los pone el Hub. La vista previa es la del servidor: el
// mismo HTML que va a salir, en computadora, celular y modo oscuro, y su versión en texto plano.

type Tipo = 'titulo' | 'texto' | 'imagen' | 'boton' | 'productos' | 'catalogo' | 'firma' | 'separador';
interface Producto { src: string; alt?: string; nombre: string; detalle?: string; url: string }
type Bloque = { tipo: Tipo; texto?: string; src?: string; alt?: string; url?: string; items?: Producto[]; documento_id?: number; titulo?: string; boton?: string };
interface Plantilla { id?: number; nombre: string; asunto: string; preheader: string; bloques: Bloque[]; updated_at?: string; quien?: string | null }
interface Vista { asunto: string; preheader: string; html: string; texto: string; kb: number; errores: string[]; avisos: string[] }

const TIPOS: Array<[Tipo, string, string]> = [
  ['titulo', 'Título', 'type'], ['texto', 'Texto', 'note'], ['imagen', 'Imagen', 'image'], ['boton', 'Botón', 'link'],
  ['productos', 'Productos', 'grid'], ['catalogo', 'Catálogo', 'document'], ['firma', 'Firma del comercial', 'user'], ['separador', 'Separador', 'minus'],
];
const NOMBRE = Object.fromEntries(TIPOS.map(([k, l]) => [k, l])) as Record<Tipo, string>;
const nuevo = (tipo: Tipo): Bloque => {
  switch (tipo) {
    case 'titulo': return { tipo, texto: '' };
    case 'texto': return { tipo, texto: '' };
    case 'imagen': return { tipo, src: '', alt: '', url: '' };
    case 'boton': return { tipo, texto: 'Ver más', url: 'https://' };
    case 'productos': return { tipo, items: [{ src: '', nombre: '', detalle: '', url: 'https://' }, { src: '', nombre: '', detalle: '', url: 'https://' }] };
    case 'catalogo': return { tipo, documento_id: 0, titulo: '', texto: '', boton: 'Ver el catálogo' };
    default: return { tipo };
  }
};

// ---------- La lista (pestaña Plantillas) ----------

export function PlantillasPanel() {
  const { meta } = useMeta();
  const nav = useNavigate();
  const res = useAsync(() => http<{ plantillas: Plantilla[] }>('GET', '/marketing/plantillas'), []);
  const [pie, setPie] = useState(false);
  const puede = meta.me.role !== 'viewer';
  const ps = res.data?.plantillas ?? [];
  return (
    <>
      <p className="muted small" style={{ maxWidth: 760 }}>
        El contenido de los mails, armado con bloques. El encabezado con el logo, los colores y el pie legal los pone el Hub y no se tocan,
        así todos los mails salen con la marca y con lo que pide la ley.
      </p>
      <div className="row wrap" style={{ gap: 8, margin: '12px 0' }}>
        <span className="grow" />
        <button className="btn" onClick={() => setPie(true)}>Pie legal</button>
        {puede && <button className="btn primary" onClick={() => nav('/marketing/plantillas/nueva')}><Icon name="plus" size={16} />Nueva plantilla</button>}
      </div>
      {res.error && <div className="panel panel-body muted">{res.error}</div>}
      {!res.data && !res.error && <Cargando />}
      {res.data && !ps.length && <div className="panel"><div className="panel-body muted">Todavía no hay plantillas.</div></div>}
      {ps.length > 0 && (
        <div className="table-wrap">
          <table className="grid">
            <thead><tr><th className="nosort">Nombre</th><th className="nosort">Asunto</th><th className="nosort num">Bloques</th><th className="nosort">Cambiada</th></tr></thead>
            <tbody>
              {ps.map((p) => (
                <tr key={p.id} onClick={() => nav(`/marketing/plantillas/${p.id}`)} style={{ cursor: 'pointer' }}>
                  <td><b>{p.nombre}</b></td>
                  <td className="small">{p.asunto}</td>
                  <td className="num">{p.bloques.length}</td>
                  <td className="small muted">{fmtDate(p.updated_at)}{p.quien ? ` · ${p.quien}` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pie && <PieLegal onClose={() => setPie(false)} />}
    </>
  );
}

// ---------- El pie legal (solo Admin lo cambia) ----------

interface Pie { razon_social: string; domicilio: string; motivos: Record<string, string>; sin_base: string }
function PieLegal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const res = useAsync(() => http<{ pie: Pie; normas: string[]; bases: Record<string, string>; puede_cambiar: boolean; cambios: Array<{ created_at: string; quien: string | null }> }>('GET', '/marketing/pie'), []);
  const [pie, setPie] = useState<Pie | null>(null);
  useEffect(() => { if (res.data) setPie(res.data.pie); }, [res.data]);
  const d = res.data;
  const puede = !!d?.puede_cambiar;
  return (
    <Modal title="Pie legal de los mails" wide onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>{puede ? 'Cancelar' : 'Cerrar'}</button>
      {puede && <button className="btn primary" onClick={async () => {
        try { await http('PUT', '/marketing/pie', pie); toast('Pie guardado'); onClose(); } catch (e) { toast((e as Error).message, true); }
      }}>Guardar</button>}
    </>}>
      {!d || !pie ? <Cargando chico /> : <>
        <p className="small muted" style={{ margin: 0 }}>
          Va al final de todos los mails y nadie lo saca. {puede ? 'Cada cambio queda registrado.' : 'Lo cambia un administrador.'} El texto lo tiene que revisar el abogado antes del primer envío.
        </p>
        <div className="row wrap">
          <label className="field" style={{ flex: 1 }}>Razón social<input className="input" disabled={!puede} value={pie.razon_social} onChange={(e) => setPie({ ...pie, razon_social: e.target.value })} /></label>
          <label className="field" style={{ flex: 2 }}>Domicilio legal<input className="input" disabled={!puede} value={pie.domicilio} placeholder="Sin esto no se puede mandar" onChange={(e) => setPie({ ...pie, domicilio: e.target.value })} /></label>
        </div>
        <div className="field">Por qué le llega, según la base de su permiso («Te escribe {pie.razon_social}, porque …»)
          {Object.entries(d.bases).map(([k, l]) => (
            <label key={k} className="row small" style={{ gap: 8, alignItems: 'center' }}><span style={{ width: 170, flex: 'none' }}>{l}</span>
              <input className="input" disabled={!puede} value={pie.motivos[k] ?? ''} onChange={(e) => setPie({ ...pie, motivos: { ...pie.motivos, [k]: e.target.value } })} /></label>
          ))}
          <label className="row small" style={{ gap: 8, alignItems: 'center' }}><span style={{ width: 170, flex: 'none' }}>Sin base cargada</span>
            <input className="input" disabled={!puede} value={pie.sin_base} onChange={(e) => setPie({ ...pie, sin_base: e.target.value })} /></label>
        </div>
        <div className="field">Las normas, transcriptas tal cual (no se editan)
          {d.normas.map((n) => <p key={n} className="small muted" style={{ margin: '4px 0' }}>{n}</p>)}
        </div>
        {d.cambios.length > 0 && <p className="small muted" style={{ margin: 0 }}>Último cambio: {fmtDate(d.cambios[0].created_at)}{d.cambios[0].quien ? `, ${d.cambios[0].quien}` : ''}.</p>}
      </>}
    </Modal>
  );
}

// ---------- El editor (/marketing/plantillas/:id) ----------

export function EditorPlantillaPage() {
  const { id } = useParams();
  const nueva = id === 'nueva';
  const res = useAsync(() => (nueva ? Promise.resolve(null) : http<Plantilla>('GET', `/marketing/plantillas/${id}`)), [id]);
  if (res.error) return <div className="content"><div className="panel panel-body muted">{res.error}</div></div>;
  if (!nueva && !res.data) return <div className="content"><Cargando /></div>;
  const inicial: Plantilla = res.data ?? { nombre: '', asunto: '', preheader: '', bloques: [nuevo('titulo'), nuevo('texto'), nuevo('boton'), { tipo: 'firma' }] };
  return <Editor key={id} inicial={inicial} />;
}

function Editor({ inicial }: { inicial: Plantilla }) {
  const { meta } = useMeta();
  const toast = useToast();
  const nav = useNavigate();
  const [p, setP] = useState<Plantilla>(inicial);
  const [cambio, setCambio] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const puede = meta.me.role !== 'viewer';
  const set = (x: Partial<Plantilla>) => { setP((v) => ({ ...v, ...x })); setCambio(true); };
  const setBloque = (i: number, b: Bloque) => set({ bloques: p.bloques.map((x, j) => (j === i ? b : x)) });
  const mover = (i: number, d: number) => {
    const bs = [...p.bloques]; const [b] = bs.splice(i, 1); bs.splice(i + d, 0, b); set({ bloques: bs });
  };
  const guardar = async () => {
    setGuardando(true);
    try {
      const r = await http<Plantilla>(p.id ? 'PUT' : 'POST', p.id ? `/marketing/plantillas/${p.id}` : '/marketing/plantillas', p);
      toast('Plantilla guardada'); setCambio(false);
      if (!p.id) nav(`/marketing/plantillas/${r.id}`, { replace: true }); else setP(r);
    } catch (e) { toast((e as Error).message, true); }
    setGuardando(false);
  };
  const borrar = async () => {
    if (!confirm(`¿Borrar la plantilla «${p.nombre}»?`)) return;
    try { await http('DELETE', `/marketing/plantillas/${p.id}`); toast('Plantilla borrada'); nav('/marketing?t=plantillas'); } catch (e) { toast((e as Error).message, true); }
  };
  return (
    <div className="content">
      <div className="page-head">
        <div><Link to="/marketing?t=plantillas" className="small muted">← Plantillas</Link><h1>{p.id ? p.nombre || 'Plantilla' : 'Nueva plantilla'}</h1></div>
        <div className="row" style={{ gap: 8 }}>
          {p.id && puede && <button className="btn ghost danger" onClick={borrar}><Icon name="trash" size={14} />Borrar</button>}
          {puede && <button className="btn primary" disabled={guardando || (!cambio && !!p.id)} onClick={guardar}>{guardando ? 'Guardando…' : 'Guardar'}</button>}
        </div>
      </div>
      <div className="mk-editor">
        <div className="stack" style={{ gap: 12 }}>
          <label className="field">Nombre de la plantilla<input className="input" disabled={!puede} value={p.nombre} onChange={(e) => set({ nombre: e.target.value })} placeholder="Ej.: Newsletter de diciembre" /></label>
          <label className="field">Asunto<input className="input" disabled={!puede} value={p.asunto} onChange={(e) => set({ asunto: e.target.value })} placeholder="Ej.: {{nombre|Hola}}, llegó el catálogo de fin de año" /></label>
          <label className="field">Preheader (lo que se ve al lado del asunto en la bandeja)<input className="input" disabled={!puede} value={p.preheader} onChange={(e) => set({ preheader: e.target.value })} /></label>
          <p className="small muted" style={{ margin: 0 }}>
            Variables: <code>{'{{nombre|Hola}}'}</code>, <code>{'{{apellido|…}}'}</code>, <code>{'{{empresa}}'}</code>, <code>{'{{comercial}}'}</code>. Después de la barra va lo que sale si el contacto no lo tiene
            (nombre y apellido lo piden). En los textos: <code>**negrita**</code> y <code>[texto del link](https://…)</code>.
          </p>
          {p.bloques.map((b, i) => (
            <div key={i} className="panel">
              <div className="panel-head"><h3>{NOMBRE[b.tipo]}</h3>
                {puede && <div className="row" style={{ gap: 2 }}>
                  <button className="btn sm ghost icon" disabled={i === 0} onClick={() => mover(i, -1)} aria-label="Subir">↑</button>
                  <button className="btn sm ghost icon" disabled={i === p.bloques.length - 1} onClick={() => mover(i, 1)} aria-label="Bajar">↓</button>
                  <button className="btn sm ghost icon" onClick={() => set({ bloques: [...p.bloques.slice(0, i + 1), JSON.parse(JSON.stringify(b)), ...p.bloques.slice(i + 1)] })} aria-label="Duplicar" title="Duplicar">⧉</button>
                  <button className="btn sm ghost icon" onClick={() => set({ bloques: p.bloques.filter((_, j) => j !== i) })} aria-label="Quitar"><Icon name="x" size={14} /></button>
                </div>}
              </div>
              <div className="panel-body stack" style={{ gap: 8 }}><CamposBloque b={b} puede={puede} onChange={(nb) => setBloque(i, nb)} /></div>
            </div>
          ))}
          {puede && <div className="row wrap" style={{ gap: 6 }}>
            <span className="small muted">Agregar:</span>
            {TIPOS.map(([k, l]) => <button key={k} className="btn sm" onClick={() => set({ bloques: [...p.bloques, nuevo(k)] })}>+ {l}</button>)}
          </div>}
        </div>
        <VistaPrevia p={p} />
      </div>
    </div>
  );
}

function CamposBloque({ b, puede, onChange }: { b: Bloque; puede: boolean; onChange: (b: Bloque) => void }) {
  const cat = useAsync(() => (b.tipo === 'catalogo' ? http<{ catalogos: Array<{ id: number; nombre: string }> }>('GET', '/marketing/catalogos') : Promise.resolve(null)), [b.tipo]);
  const f = (k: keyof Bloque) => ({ disabled: !puede, value: String(b[k] ?? ''), onChange: (e: { target: { value: string } }) => onChange({ ...b, [k]: e.target.value }) });
  switch (b.tipo) {
    case 'titulo': return <input className="input" placeholder="El título" {...f('texto')} />;
    case 'texto': return <textarea className="input" rows={5} placeholder="Hola {{nombre|}}, …" {...f('texto')} />;
    case 'imagen': return <>
      <CampoImagen src={b.src ?? ''} puede={puede} onChange={(src) => onChange({ ...b, src })} />
      <input className="input" placeholder="Texto alternativo (qué muestra la imagen)" {...f('alt')} />
      <input className="input" placeholder="Link al tocarla (opcional, https://…)" {...f('url')} />
    </>;
    case 'boton': return <div className="row wrap" style={{ gap: 8 }}>
      <input className="input" style={{ flex: 1 }} placeholder="Texto del botón" {...f('texto')} />
      <input className="input" style={{ flex: 2 }} placeholder="https://…" {...f('url')} />
    </div>;
    case 'productos': {
      const items = b.items ?? [];
      const setItem = (i: number, x: Partial<Producto>) => onChange({ ...b, items: items.map((it, j) => (j === i ? { ...it, ...x } : it)) });
      return <>
        {items.map((it, i) => (
          <div key={i} className="stack" style={{ gap: 6, paddingBottom: 8, borderBottom: '1px solid var(--ui-border)' }}>
            <div className="row" style={{ gap: 8 }}><b className="small grow">Producto {i + 1}</b>
              {puede && <button className="btn sm ghost icon" onClick={() => onChange({ ...b, items: items.filter((_, j) => j !== i) })} aria-label="Quitar producto"><Icon name="x" size={14} /></button>}</div>
            <CampoImagen src={it.src} puede={puede} onChange={(src) => setItem(i, { src })} />
            <div className="row wrap" style={{ gap: 8 }}>
              <input className="input" style={{ flex: 1 }} disabled={!puede} placeholder="Nombre" value={it.nombre} onChange={(e) => setItem(i, { nombre: e.target.value })} />
              <input className="input" style={{ flex: 1 }} disabled={!puede} placeholder="Detalle o precio (opcional)" value={it.detalle ?? ''} onChange={(e) => setItem(i, { detalle: e.target.value })} />
            </div>
            <input className="input" disabled={!puede} placeholder="Link (https://formas.shop/…)" value={it.url} onChange={(e) => setItem(i, { url: e.target.value })} />
          </div>
        ))}
        {puede && items.length < 6 && <button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => onChange({ ...b, items: [...items, { src: '', nombre: '', detalle: '', url: 'https://' }] })}>+ Producto</button>}
      </>;
    }
    case 'catalogo': return <>
      <Select className="input" disabled={!puede} value={String(b.documento_id ?? '')} onChange={(e) => {
        const d = cat.data?.catalogos.find((x) => String(x.id) === e.target.value);
        onChange({ ...b, documento_id: Number(e.target.value), titulo: b.titulo || d?.nombre || '' });
      }}>
        <option value="">Elegir un catálogo de Documentos…</option>
        {(cat.data?.catalogos ?? []).map((d) => <option key={d.id} value={d.id}>{d.nombre}</option>)}
      </Select>
      <input className="input" placeholder="Título" {...f('titulo')} />
      <textarea className="input" rows={2} placeholder="Texto (opcional)" {...f('texto')} />
      <input className="input" placeholder="Texto del botón" {...f('boton')} />
      <span className="small muted">Al mandarlo, cada contacto recibe su propio enlace de Documentos, así se ve quién lo leyó.</span>
    </>;
    case 'firma': return <span className="small muted">El nombre, el mail y el WhatsApp del comercial de cada contacto. Sin comercial, firma «El equipo de Formas».</span>;
    default: return <span className="small muted">Una línea para separar.</span>;
  }
}

function CampoImagen({ src, puede, onChange }: { src: string; puede: boolean; onChange: (src: string) => void }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [subiendo, setSubiendo] = useState(false);
  return (
    <div className="row" style={{ gap: 8, alignItems: 'center' }}>
      {src && /^https:\/\//.test(src) && <img src={src} alt="" style={{ width: 48, height: 48, objectFit: 'cover', borderRadius: 6, flex: 'none' }} />}
      <input className="input grow" disabled={!puede} placeholder="Link de la imagen (https://…) o subila" value={src} onChange={(e) => onChange(e.target.value)} />
      {puede && <>
        <input ref={input} type="file" accept="image/jpeg,image/png,image/gif,image/webp" hidden onChange={async (e) => {
          const file = e.target.files?.[0]; e.target.value = '';
          if (!file) return;
          setSubiendo(true);
          try { const fd = new FormData(); fd.append('imagen', file); onChange((await http<{ url: string }>('POST', '/marketing/imagenes', fd)).url); } catch (err) { toast((err as Error).message, true); }
          setSubiendo(false);
        }} />
        <button className="btn sm" disabled={subiendo} onClick={() => input.current?.click()}><Icon name="upload" size={14} />{subiendo ? 'Subiendo…' : 'Subir'}</button>
      </>}
    </div>
  );
}

function VistaPrevia({ p }: { p: Plantilla }) {
  const [celu, setCelu] = useState(false);
  const [oscuro, setOscuro] = useState(false);
  const [ver, setVer] = useState('ejemplo');
  const [plano, setPlano] = useState(false);
  const pedido = useDebounced(JSON.stringify({ asunto: p.asunto, preheader: p.preheader, bloques: p.bloques, oscuro, ver }), 500);
  const [v, setV] = useState<{ data?: Vista; error?: string }>({});
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    let vivo = true;
    http<Vista>('POST', '/marketing/plantillas/vista-previa', JSON.parse(pedido)).then((data) => vivo && setV({ data }), (e) => vivo && setV({ error: (e as Error).message }));
    return () => { vivo = false; };
  }, [pedido]);
  const alto = () => { const d = frame.current?.contentDocument; if (d && frame.current) frame.current.style.height = `${d.documentElement.scrollHeight + 4}px`; };
  const d = v.data;
  const chip = (on: boolean, t: string, fn: () => void) => <button type="button" className={`chip${on ? ' on' : ''}`} onClick={fn}>{t}</button>;
  return (
    <div className="mk-vista stack" style={{ gap: 8 }}>
      <div className="row wrap" style={{ gap: 6 }}>
        {chip(!celu, 'Computadora', () => setCelu(false))}{chip(celu, 'Celular', () => setCelu(true))}
        <span style={{ width: 8 }} />
        {chip(!oscuro, 'Claro', () => setOscuro(false))}{chip(oscuro, 'Oscuro', () => setOscuro(true))}
        <span style={{ width: 8 }} />
        {chip(!plano, 'Diseño', () => setPlano(false))}{chip(plano, 'Texto plano', () => setPlano(true))}
        <span className="grow" />
        <Select className="input sm" value={ver} onChange={(e) => setVer(e.target.value)} aria-label="Datos de la vista previa">
          <option value="ejemplo">Con datos de ejemplo</option>
          <option value="vacio">Sin datos (valores por defecto)</option>
        </Select>
      </div>
      {v.error && <div className="panel panel-body muted">{v.error}</div>}
      {d && <>
        {d.errores.length > 0 && <div className="panel panel-body small mk-errores"><b>Para poder guardarla:</b><ul>{d.errores.map((e) => <li key={e}>{e}</li>)}</ul></div>}
        {d.avisos.length > 0 && <div className="panel panel-body small mk-avisos"><ul>{d.avisos.map((e) => <li key={e}>{e}</li>)}</ul></div>}
        <div className="panel panel-body small" style={{ padding: '8px 12px' }}>
          <div><span className="muted">Asunto:</span> <b>{d.asunto || '—'}</b></div>
          {d.preheader && <div className="muted">{d.preheader}</div>}
          <div className="muted">Pesa {d.kb.toLocaleString('es-AR')} KB</div>
        </div>
        {plano
          ? <pre className="panel panel-body small" style={{ whiteSpace: 'pre-wrap', margin: 0, fontFamily: 'inherit' }}>{d.texto}</pre>
          : <div className="mk-marco" style={{ width: celu ? 390 : '100%', maxWidth: '100%' }}>
              <iframe ref={frame} title="Vista previa del mail" srcDoc={d.html} onLoad={alto} sandbox="allow-same-origin" style={{ colorScheme: oscuro ? 'dark' : 'light', width: '100%', border: 0, minHeight: 400, display: 'block', borderRadius: 8 }} />
            </div>}
      </>}
      {!d && !v.error && <Cargando />}
    </div>
  );
}
