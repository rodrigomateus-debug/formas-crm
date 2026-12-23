import { EMPRESA } from '../../../src/empresa';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CampoImagen, EditorMail, MARCA_DEFAULT, type Marca, type Plantilla } from './EditorMail';
import { http, Icon, fmtDate, Cargando, useMeta, useToast, useAsync } from '../lib';
import { filaClic } from '../botones';
import { Modal } from '../components';
import { ThCol, useOrden, filtrarPorTexto, totalTexto } from '../tablas';
import { BarraPie } from '../vistas';

// Email marketing, parte 4 (src/worker/plantillas.ts, docs/EMAIL-MARKETING.md): plantillas de mail por bloques.
// Marketing arma el contenido; el marco de la marca y el pie legal los pone el Hub. La vista previa es la del servidor: el
// mismo HTML que va a salir, en computadora, celular y modo oscuro, y su versión en texto plano.

// Cuenta los bloques de una plantilla, también los que están adentro de las secciones.
const cuantos = (p: Plantilla) => (p.secciones ?? []).reduce((n, s) => n + s.columnas.reduce((m, c) => m + c.bloques.length, 0), 0) || p.bloques.length;

// ---------- La lista (pestaña Plantillas) ----------

export function PlantillasPanel() {
  const { meta } = useMeta();
  const nav = useNavigate();
  const res = useAsync(() => http<{ plantillas: Plantilla[] }>('GET', '/marketing/plantillas'), []);
  const [pie, setPie] = useState(false);
  const [marca, setMarca] = useState(false);
  const [galeria, setGaleria] = useState(false);
  const puede = meta.me.role !== 'viewer';
  const ps = res.data?.plantillas ?? [];
  const [q, setQ] = useState('');
  const visibles = filtrarPorTexto(ps, q, (p) => [p.nombre, p.asunto, p.quien]);
  const { filas, orden, setOrden } = useOrden(visibles, {
    nombre: (p) => p.nombre, asunto: (p) => p.asunto, bloques: (p) => cuantos(p), cambiada: (p) => p.updated_at,
  }, null, 'plantillas');
  return (
    <>
      <p className="muted small" style={{ maxWidth: 760 }}>
        El contenido de los mails, armado con bloques. El encabezado con el logo, los colores y el pie legal los pone el Hub y no se tocan,
        así todos los mails salen con la marca y con lo que pide la ley.
      </p>
      <div className="row wrap" style={{ gap: 8, margin: '12px 0' }}>
        <span className="grow" />
        <button className="btn" onClick={() => setMarca(true)}>Marca</button>
        <button className="btn" onClick={() => setPie(true)}>Pie legal</button>
        {puede && <button className="btn primary" onClick={() => setGaleria(true)}><Icon name="plus" size={16} />Nueva plantilla</button>}
      </div>
      {res.error && <div className="panel panel-body muted">{res.error}</div>}
      {!res.data && !res.error && <Cargando />}
      {res.data && !ps.length && <div className="panel"><div className="panel-body muted">Todavía no hay plantillas.</div></div>}
      {ps.length > 0 && <div className="toolbar"><div className="search"><Icon name="search" /><input className="input" placeholder="Buscar plantilla o asunto…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar plantillas" /></div></div>}
      {ps.length > 0 && !filas.length && <div className="empty plain" style={{ marginTop: 12 }}>Ninguna plantilla con «{q.trim()}».</div>}
      {filas.length > 0 && (
        <div className="table-wrap tabla-alta" style={{ marginTop: 12 }}>
          <table className="grid">
            <thead><tr>
              <ThCol col="nombre" orden={orden} onOrden={setOrden}>Nombre</ThCol><ThCol col="asunto" orden={orden} onOrden={setOrden}>Asunto</ThCol>
              <ThCol col="bloques" orden={orden} onOrden={setOrden} num>Bloques</ThCol><ThCol col="cambiada" orden={orden} onOrden={setOrden}>Cambiada</ThCol>
            </tr></thead>
            <tbody>
              {filas.map((p) => (
                <tr key={p.id} className="fila-clic" {...filaClic(() => nav(`/marketing/plantillas/${p.id}`))}>
                  <td><Link to={`/marketing/plantillas/${p.id}`} className="fila-enlace" tabIndex={-1} onClick={(e) => e.stopPropagation()}><b>{p.nombre}</b></Link></td>
                  <td className="small">{p.asunto}</td>
                  <td className="numcell">{cuantos(p)}</td>
                  <td className="small muted">{fmtDate(p.updated_at)}{p.quien ? ` · ${p.quien}` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {res.data && <BarraPie onRecargar={res.reload} total={totalTexto(visibles.length, ps.length, 'plantilla', 'plantillas')} />}
      {pie && <PieLegal onClose={() => setPie(false)} />}
      {marca && <MarcaModal onClose={() => setMarca(false)} />}
      {galeria && <Galeria onClose={() => setGaleria(false)} onElegir={(q) => nav(`/marketing/plantillas/nueva${q}`)} />}
    </>
  );
}

// ---------- Galería de inicio (parte 4.5) ----------

interface Inicio { clave: string; nombre: string; descripcion: string; asunto: string; preheader: string; bloques: Plantilla['bloques'] }
function Miniatura({ i }: { i: Inicio }) {
  const [html, setHtml] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    http<{ html: string }>('POST', '/marketing/plantillas/vista-previa', { asunto: i.asunto, preheader: i.preheader, bloques: i.bloques }).then((v) => vivo && setHtml(v.html), () => undefined);
    return () => { vivo = false; };
  }, [i]);
  return <div className="mk-inicio-mini">{html && <iframe title={i.nombre} srcDoc={html} sandbox="" tabIndex={-1} />}</div>;
}
function Galeria({ onClose, onElegir }: { onClose: () => void; onElegir: (query: string) => void }) {
  const res = useAsync(() => http<{ inicios: Inicio[] }>('GET', '/marketing/plantillas/inicios'), []);
  return (
    <Modal title="Nueva plantilla" wide onClose={onClose}>
      <div className="mk-galeria">
        <button type="button" className="mk-inicio" onClick={() => onElegir('')}>
          <div className="mk-inicio-vacio"><Icon name="plus" size={30} /></div>
          <div className="mk-inicio-txt"><b>En blanco</b><span className="small muted">Un título, un texto, un botón y tu firma, para armar a tu manera.</span></div>
        </button>
        <button type="button" className="mk-inicio" onClick={() => onElegir('?ia=1')}>
          <div className="mk-inicio-vacio">✨</div>
          <div className="mk-inicio-txt"><b>Con IA</b><span className="small muted">Contás de qué es el mail y la IA arma 2 propuestas.</span></div>
        </button>
        {res.data?.inicios.map((i) => (
          <button key={i.clave} type="button" className="mk-inicio" onClick={() => onElegir(`?inicio=${i.clave}`)}>
            <Miniatura i={i} />
            <div className="mk-inicio-txt"><b>{i.nombre}</b><span className="small muted">{i.descripcion}</span></div>
          </button>))}
      </div>
      {!res.data && !res.error && <Cargando chico />}
      <p className="small muted" style={{ margin: '12px 0 0' }}>Se abre como una plantilla nueva: lo que cambies no toca la de inicio. Lo que está entre corchetes es para completar.</p>
    </Modal>
  );
}

// ---------- La marca (parte 4.5; solo Admin la cambia) ----------

const COLORES_MARCA: Array<[keyof Marca, string, string]> = [
  ['principal', 'Principal', 'Títulos, links y fondo del encabezado'], ['acento', 'Acento', 'La línea de abajo del encabezado'],
  ['texto', 'Texto', 'Los párrafos'], ['fondo', 'Fondo', 'Alrededor del mail y de los destacados'],
  ['boton', 'Botón', 'El color del botón'], ['boton_texto', 'Texto del botón', 'Tiene que leerse sobre el botón'],
];
function MarcaModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const res = useAsync(() => http<{ marca: Marca; defecto: Marca; puede_cambiar: boolean; cambios: Array<{ created_at: string; quien: string | null }> }>('GET', '/marketing/marca'), []);
  const [m, setM] = useState<Marca | null>(null);
  const guardando = useRef(false);
  useEffect(() => { if (res.data) setM(res.data.marca); }, [res.data]);
  const d = res.data;
  const puede = !!d?.puede_cambiar;
  const set = (x: Partial<Marca>) => setM((y) => (y ? { ...y, ...x } : y));
  const blanca = m?.encabezado === 'blanco' && !!m.logo_color;
  return (
    <Modal title="Marca de los mails" wide onClose={onClose} footer={<>
      {puede && <button className="btn ghost" onClick={() => setM({ ...(d?.defecto ?? MARCA_DEFAULT) })}>Volver a la de {EMPRESA.nombre}</button>}
      <span className="grow" />
      <button className="btn" onClick={onClose}>{puede ? 'Cancelar' : 'Cerrar'}</button>
      {puede && <button className="btn primary" onClick={async () => {
        if (guardando.current) return; guardando.current = true;
        try { await http('PUT', '/marketing/marca', m); toast('Marca guardada: vale para todos los mails desde ahora'); onClose(); } catch (e) { toast((e as Error).message, true); }
        guardando.current = false;
      }}>Guardar</button>}
    </>}>
      {!d || !m ? <Cargando chico /> : <div className="row wrap" style={{ gap: 20, alignItems: 'flex-start' }}>
        <div className="stack" style={{ gap: 10, flex: '1 1 320px' }}>
          <p className="small muted" style={{ margin: 0 }}>Los colores, el botón y el logo del marco de todos los mails (también los de las plantillas que ya existen). {puede ? 'Cada cambio queda registrado.' : 'La cambia un administrador.'}</p>
          {COLORES_MARCA.map(([k, l, ayuda]) => (
            <label key={k} className="row small" style={{ gap: 8, alignItems: 'center' }}>
              <input type="color" disabled={!puede} value={String(m[k])} onChange={(e) => set({ [k]: e.target.value } as Partial<Marca>)} style={{ width: 34, height: 28, padding: 0, border: 0, background: 'none', flex: 'none' }} />
              <span style={{ width: 120, flex: 'none' }}><b>{l}</b></span><span className="muted grow">{ayuda}</span><code>{String(m[k])}</code>
            </label>))}
          <label className="field small">Redondeo del botón: {m.redondeo} px
            <input type="range" min={0} max={24} disabled={!puede} value={m.redondeo} onChange={(e) => set({ redondeo: Number(e.target.value) })} /></label>
          <div className="field small">Encabezado
            <div className="row" style={{ gap: 4 }}>
              <button type="button" disabled={!puede} className={`chip${m.encabezado === 'color' ? ' on' : ''}`} onClick={() => set({ encabezado: 'color' })}>Con el color principal</button>
              <button type="button" disabled={!puede} className={`chip${m.encabezado === 'blanco' ? ' on' : ''}`} onClick={() => set({ encabezado: 'blanco' })}>Blanco</button>
            </div></div>
          <div className="field small">Logo claro (para el encabezado de color; vacío: el de {EMPRESA.nombre})<CampoImagen src={m.logo_claro} puede={puede} onChange={(v) => set({ logo_claro: v })} /></div>
          <div className="field small">Logo a color (para el encabezado blanco)<CampoImagen src={m.logo_color} puede={puede} onChange={(v) => set({ logo_color: v })} /></div>
          {d.cambios.length > 0 && <p className="small muted" style={{ margin: 0 }}>Último cambio: {fmtDate(d.cambios[0].created_at)}{d.cambios[0].quien ? `, ${d.cambios[0].quien}` : ''}.</p>}
        </div>
        <div style={{ flex: '1 1 280px' }}>
          <div className="small muted" style={{ marginBottom: 6 }}>Así se ve</div>
          <div className="mk-marca-prev" style={{ background: m.fondo, padding: 14 }}>
            <div style={{ background: '#fff', borderRadius: 10, overflow: 'hidden' }}>
              <div className="cab" style={{ background: blanca ? '#fff' : m.principal }}><img src={blanca ? m.logo_color : m.logo_claro || '/d/formas-logo-white.png'} alt="Logo" /></div>
              <div className="franja" style={{ background: m.acento }} />
              <div className="cuerpo">
                <b style={{ color: m.principal, fontSize: 20 }}>Un título del mail</b>
                <span style={{ color: m.texto }}>El texto de los párrafos, con <u style={{ color: m.principal }}>un link</u>.</span>
                <span className="btn-prev" style={{ background: m.boton, color: m.boton_texto, borderRadius: m.redondeo }}>Pedí una muestra</span>
                <div style={{ background: m.fondo, borderRadius: 10, padding: 12, textAlign: 'center' }}><b style={{ color: m.principal }}>Un destacado</b></div>
              </div>
            </div>
          </div>
        </div>
      </div>}
    </Modal>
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

// ---------- El editor (/marketing/plantillas/:id): el de arrastrar y soltar (EditorMail.tsx, parte 4.2) ----------

export function EditorPlantillaPage() {
  const { id } = useParams();
  const [q] = useSearchParams();
  const nueva = id === 'nueva';
  const inicio = nueva ? q.get('inicio') : null;
  // Parte 4.5: una nueva puede arrancar de una plantilla de inicio de la galería (se abre como nueva, sin guardar).
  const res = useAsync(() => (nueva
    ? (inicio ? http<Inicio>('GET', `/marketing/plantillas/inicios/${encodeURIComponent(inicio)}`).then((i): Plantilla => ({ nombre: i.nombre, asunto: i.asunto, preheader: i.preheader, bloques: i.bloques })) : Promise.resolve(null))
    : http<Plantilla>('GET', `/marketing/plantillas/${id}`)), [id, inicio]);
  if (res.error) return <div className="content"><div className="panel panel-body muted">{res.error}</div></div>;
  if ((!nueva || inicio) && !res.data) return <div className="content"><Cargando /></div>;
  const inicial: Plantilla = res.data ?? { nombre: '', asunto: '', preheader: '', bloques: [{ tipo: 'titulo', texto: 'Un título' }, { tipo: 'texto', texto: '{{nombre|Hola}}, contá acá la novedad.' }, { tipo: 'boton', texto: 'Ver más', url: 'https://formas.ar' }, { tipo: 'firma' }] };
  return <EditorMail key={nueva ? `nueva-${inicio ?? ''}` : String(res.data?.id)} inicial={inicial} />;
}
