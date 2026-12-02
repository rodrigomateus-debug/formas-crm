import { Fragment, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { http, Icon, fmtRelative, fmtDate, Cargando, useMeta, useToast } from '../lib';
import { Modal } from '../components';
import { Select } from '../Select';
import { BotonArchivos, SoltarBocetos } from './Bocetos';

// Documentos con tracking (pedido de Rodrigo del 01/12/2026; src/worker/documentos.ts, docs/DOCUMENTOS.md): la biblioteca de
// catálogos y propuestas, un enlace por destinatario y, de cada visita, hasta dónde leyó y cuánto tiempo estuvo en cada página.

const CATEGORIA: Record<string, string> = { catalogo: 'Catálogo', propuesta: 'Propuesta', otro: 'Otro' };

interface Doc { id: number; nombre: string; categoria: string; archivo: string; size: number | null; paginas: number | null; owner_id: number | null; owner_name: string | null;
  created_at: string; updated_at: string | null; tiene_tapa?: number; tiene_mini?: number; enlaces: number; visitas: number; visitantes: number; ultima_visita: string | null }
interface Enlace { id: number; token: string; email: string | null; nombre: string | null; contacto: string | null; contact_id: number | null; creado_por: string | null; created_by: number | null;
  pide_email: number; permite_descarga: number; vence_el: string | null; revocado_at: string | null; created_at: string; visitas: number; ultima_visita: string | null }
interface Visita { id: string; link_id: number; email: string | null; contacto: string | null; contact_id: number | null; inicio: string; ultima_senal: string; ultima_pagina: number | null;
  pagina_max: number | null; paginas_vistas: number; pct_leido: number; tiempo_ms: number; descargo: number; cerrada: number; enlace: string | null; comercial: string | null; derivada?: string | null; fuerte?: number; tarea_id?: number | null; reenviado?: number;
  paginas: Record<string, number> }
interface Pagina { pagina: number; ms: number; visitas: number; pct: number }
interface Detalle { documento: Doc; enlaces: Enlace[]; visitas: Visita[]; mapa?: Pagina[] }

const linkDe = (token: string) => `${window.location.origin}/d/${token}`;
export const fmtDuracion = (ms: number) => {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min ${s % 60 ? `${s % 60} s` : ''}`.trim() : `${Math.floor(m / 60)} h ${m % 60} min`;
};

// La tapa en miniatura (40 px de ancho, ilegible): es el fondo borroso de la pantalla que pide el mail en el visor.
function miniatura(img: CanvasImageSource, ancho: number, alto: number) {
  const c = document.createElement('canvas');
  c.width = 40;
  c.height = Math.max(1, Math.round(40 * alto / ancho));
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.6));
}

// Lee el PDF en la pantalla (PDF.js): cuántas páginas tiene y la tapa (página 1) como JPEG chico, para la vista previa,
// y su miniatura para el visor.
async function leerPdf(datos: ArrayBuffer): Promise<{ paginas: number | null; tapa: Blob | null; mini: Blob | null }> {
  try {
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
    const doc = await pdfjs.getDocument({ data: new Uint8Array(datos) }).promise;
    const paginas = doc.numPages;
    let tapa: Blob | null = null;
    let mini: Blob | null = null;
    try {
      const page = await doc.getPage(1);
      const base = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: 480 / base.width });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(vp.width);
      canvas.height = Math.round(vp.height);
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      tapa = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.82));
      mini = await miniatura(canvas, canvas.width, canvas.height);
    } catch { /* sin tapa */ }
    await doc.destroy();
    return { paginas, tapa, mini };
  } catch { return { paginas: null, tapa: null, mini: null }; }
}

// Los que se subieron antes de que hubiera tapas (o miniaturas): se dibujan la primera vez que se ven y se guardan.
// Si ya tiene tapa, la miniatura sale de la tapa, sin bajar el PDF.
async function completarTapa(d: Doc) {
  const fd = new FormData();
  if (d.tiene_tapa) {
    const img = new Image();
    img.src = `/api/documentos/${d.id}/tapa`;
    await img.decode();
    const mini = await miniatura(img, img.naturalWidth, img.naturalHeight);
    if (!mini) return false;
    fd.append('mini', new File([mini], 'mini.jpg', { type: 'image/jpeg' }));
  } else {
    const res = await fetch(`/api/documentos/${d.id}/archivo`, { credentials: 'same-origin' });
    if (!res.ok) return false;
    const { tapa, mini } = await leerPdf(await res.arrayBuffer());
    if (!tapa) return false;
    fd.append('tapa', new File([tapa], 'tapa.jpg', { type: 'image/jpeg' }));
    if (mini) fd.append('mini', new File([mini], 'mini.jpg', { type: 'image/jpeg' }));
  }
  await http('PUT', `/documentos/${d.id}/tapa`, fd);
  return true;
}

// La tapa entera, con su proporción (vertical, apaisada o cuadrada), dentro de un lugar fijo para que la columna quede pareja.
function Tapa({ id, tiene, alto = 56 }: { id: number; tiene: boolean; alto?: number }) {
  return (
    <span className="doc-tapa-lugar" style={{ width: Math.round(alto * 1.45), height: alto }}>
      {tiene
        ? <img className="doc-tapa" src={`/api/documentos/${id}/tapa`} alt="" loading="lazy" />
        : <span className="doc-tapa vacia" style={{ width: Math.round(alto * 0.72), height: alto }} aria-hidden><Icon name="clip" size={16} /></span>}
    </span>
  );
}

export default function DocumentosPage() {
  const [sp, setSp] = useSearchParams();
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [error, setError] = useState('');
  const [subir, setSubir] = useState(false);
  const abierto = Number(sp.get('doc')) || null;
  const abrir = (id: number | null) => setSp((p) => { const n = new URLSearchParams(p); if (id) n.set('doc', String(id)); else n.delete('doc'); return n; }, { replace: true });
  const cargar = () => http<{ documentos: Doc[] }>('GET', '/documentos').then((d) => { setDocs(d.documentos); setError(''); }, (e) => setError((e as Error).message));
  useEffect(() => { cargar(); }, []);
  // Tapas que faltan (documentos subidos antes): de a una, y se recarga la lista al terminar.
  const { meta } = useMeta();
  const [completando, setCompletando] = useState(false);
  useEffect(() => {
    if (!docs || completando || meta.me.role === 'viewer') return;
    const faltan = docs.filter((d) => !d.tiene_tapa || !d.tiene_mini).slice(0, 5);
    if (!faltan.length) return;
    setCompletando(true);
    (async () => { let alguna = false; for (const d of faltan) alguna = (await completarTapa(d).catch(() => false)) || alguna; if (alguna) await cargar(); })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docs]);
  return (
    <div className="content">
      <div className="page-head">
        <h1>Documentos {docs && <span className="muted small num">{docs.length.toLocaleString('es-AR')}</span>}</h1>
        <button className="btn primary" onClick={() => setSubir(true)}><Icon name="upload" size={16} />Subir PDF</button>
      </div>
      <p className="muted" style={{ marginTop: -8, marginBottom: 16, maxWidth: 760 }}>
        Catálogos y propuestas para mandar con un enlace por persona. Se ve quién lo abrió, hasta qué página llegó y cuánto tiempo estuvo en cada una.
      </p>
      {error && <div className="tag bad">{error}</div>}
      {!docs && !error && <Cargando />}
      {docs && !docs.length && <div className="panel"><div className="panel-body muted">Todavía no hay documentos. Subí un PDF para empezar.</div></div>}
      {docs && docs.length > 0 && (
        <div className="table-wrap">
          <table className="grid">
            <thead><tr><th className="nosort">Documento</th><th className="nosort">Tipo</th><th className="nosort">Páginas</th><th className="nosort">Enlaces</th>
              <th className="nosort">Visitantes</th><th className="nosort">Visitas</th><th className="nosort">Última visita</th><th className="nosort">Subido por</th></tr></thead>
            <tbody>
              {docs.map((d) => (
                <tr key={d.id} onClick={() => abrir(d.id)} style={{ cursor: 'pointer' }}>
                  <td><span className="row" style={{ gap: 12, alignItems: 'center' }}><Tapa id={d.id} tiene={!!d.tiene_tapa} alto={48} /><b>{d.nombre}</b></span></td>
                  <td>{CATEGORIA[d.categoria] ?? d.categoria}</td>
                  <td className="num">{d.paginas ?? '—'}</td>
                  <td className="num">{d.enlaces}</td>
                  <td className="num">{d.visitantes}</td>
                  <td className="num">{d.visitas}</td>
                  <td>{d.ultima_visita ? fmtRelative(d.ultima_visita) : '—'}</td>
                  <td>{d.owner_name ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {subir && <SubirDocumento onClose={() => setSubir(false)} onListo={(id) => { setSubir(false); cargar(); abrir(id); }} />}
      {abierto && <DetalleDocumento id={abierto} onClose={() => { abrir(null); cargar(); }} />}
    </div>
  );
}

function SubirDocumento({ onClose, onListo }: { onClose: () => void; onListo: (id: number) => void }) {
  const toast = useToast();
  const [archivo, setArchivo] = useState<File | null>(null);
  const [nombre, setNombre] = useState('');
  const [categoria, setCategoria] = useState('catalogo');
  const [enviando, setEnviando] = useState(false);
  const [aviso, setAviso] = useState('');
  const [leido, setLeido] = useState<{ paginas: number | null; tapa: Blob | null; mini: Blob | null; url: string | null } | null>(null);
  useEffect(() => () => { if (leido?.url) URL.revokeObjectURL(leido.url); }, [leido]);
  const elegir = (f?: File) => {
    if (!f) return;
    if (f.type !== 'application/pdf' && !/\.pdf$/i.test(f.name)) { setAviso('Tiene que ser un PDF.'); return; }
    setAviso('');
    setArchivo(f);
    setLeido(null);
    void f.arrayBuffer().then(leerPdf).then((r) => setLeido({ ...r, url: r.tapa ? URL.createObjectURL(r.tapa) : null }));
    if (!nombre.trim()) setNombre(f.name.replace(/\.pdf$/i, ''));
  };
  const enviar = async () => {
    if (!archivo) return;
    setEnviando(true);
    try {
      const fd = new FormData();
      fd.append('archivo', archivo);
      fd.append('nombre', nombre.trim() || archivo.name.replace(/\.pdf$/i, ''));
      fd.append('categoria', categoria);
      const r = leido ?? await leerPdf(await archivo.arrayBuffer());
      if (r.paginas) fd.append('paginas', String(r.paginas));
      if (r.tapa) fd.append('tapa', new File([r.tapa], 'tapa.jpg', { type: 'image/jpeg' }));
      if (r.mini) fd.append('mini', new File([r.mini], 'mini.jpg', { type: 'image/jpeg' }));
      const d = await http<{ id: number }>('POST', '/documentos', fd);
      toast('Documento subido.');
      onListo(d.id);
    } catch (e) { toast((e as Error).message, true); setEnviando(false); }
  };
  return (
    <Modal title="Subir PDF" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancelar</button>
      <button className="btn primary" disabled={!archivo || enviando} onClick={enviar}>{enviando ? 'Subiendo…' : 'Subir'}</button>
    </>}>
      <div className="stack" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {/* El archivo: una zona para soltarlo o elegirlo, con los botones del Hub (no el «Seleccionar archivo» del navegador). */}
        <div className="field">Archivo (PDF)
          <SoltarBocetos className="doc-soltar" aviso="Soltá el PDF acá" onArchivos={(fs) => elegir(fs[0])}>
            {archivo ? (
              <div className="row" style={{ gap: 14, alignItems: 'center' }}>
                {leido?.url ? <span className="doc-tapa-lugar" style={{ width: 174, height: 120 }}><img className="doc-tapa" src={leido.url} alt="Tapa" /></span>
                  : <span className="doc-tapa vacia" style={{ width: 86, height: 120 }}>{leido ? <Icon name="clip" size={18} /> : <span className="small muted">Leyendo…</span>}</span>}
                <span className="grow" style={{ minWidth: 0 }}>
                  <b className="ellipsis" style={{ display: 'block' }}>{archivo.name}</b>
                  <span className="muted small">{(archivo.size / 1024 / 1024).toLocaleString('es-AR', { maximumFractionDigits: 1 })} MB{leido?.paginas ? ` · ${leido.paginas} páginas` : ''}</span>
                </span>
                <BotonArchivos className="btn sm" multiple={false} accept="application/pdf,.pdf" onArchivos={(fs) => elegir(fs[0])}>Cambiar</BotonArchivos>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
                <Icon name="upload" size={22} />
                <span className="muted">Arrastrá el PDF acá o</span>
                <BotonArchivos className="btn sm" multiple={false} accept="application/pdf,.pdf" onArchivos={(fs) => elegir(fs[0])}>Elegir archivo</BotonArchivos>
              </div>
            )}
          </SoltarBocetos>
          {aviso && <span className="small" style={{ color: 'var(--bad, #b3261e)', fontWeight: 400 }}>{aviso}</span>}
        </div>
        <label className="field">Nombre<input className="input" value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Catálogo fin de año 2026" /></label>
        <label className="field">Tipo
          <Select className="input" value={categoria} onChange={(e) => setCategoria(e.target.value)}>
            {Object.entries(CATEGORIA).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Select>
        </label>
      </div>
    </Modal>
  );
}

function DetalleDocumento({ id, onClose }: { id: number; onClose: () => void }) {
  const { meta } = useMeta();
  const toast = useToast();
  const [d, setD] = useState<Detalle | null>(null);
  const [error, setError] = useState('');
  const [nuevo, setNuevo] = useState(false);
  const [abierta, setAbierta] = useState<string | null>(null);
  const cargar = () => http<Detalle>('GET', `/documentos/${id}`).then(setD, (e) => setError((e as Error).message));
  useEffect(() => { cargar(); }, [id]);
  const copiar = async (token: string) => {
    try { await navigator.clipboard.writeText(linkDe(token)); toast('Enlace copiado.'); } catch { window.prompt('Copiá el enlace:', linkDe(token)); }
  };
  const desactivar = async (e: Enlace) => {
    if (!window.confirm('¿Desactivar este enlace? Quien lo tenga ya no va a poder abrir el documento.')) return;
    try { await http('DELETE', `/documentos/enlaces/${e.id}`); cargar(); } catch (err) { toast((err as Error).message, true); }
  };
  const quitar = async () => {
    if (!d || !window.confirm(`¿Quitar «${d.documento.nombre}» de la biblioteca? Sus enlaces dejan de andar.`)) return;
    try { await http('DELETE', `/documentos/${id}`); onClose(); } catch (err) { toast((err as Error).message, true); }
  };
  const puedeQuitar = d && (meta.me.role === 'admin' || d.documento.owner_id === meta.me.id);
  const enlaceDe = (linkId: number) => d?.enlaces.find((e) => e.id === linkId);
  return (
    <Modal wide title={d?.documento.nombre ?? 'Documento'} onClose={onClose} footer={<>
      {puedeQuitar && <button className="btn ghost" onClick={quitar}><Icon name="trash" size={16} />Quitar</button>}
      <a className="btn" href={`/api/documentos/${id}/archivo`} target="_blank" rel="noreferrer"><Icon name="eye" size={16} />Ver PDF</a>
      <button className="btn primary" onClick={() => setNuevo(true)}><Icon name="plus" size={16} />Crear enlace</button>
    </>}>
      {error && <div className="tag bad">{error}</div>}
      {!d && !error && <Cargando />}
      {d && <>
        <p className="muted small" style={{ marginTop: 0 }}>
          {CATEGORIA[d.documento.categoria]} · {d.documento.paginas ?? '?'} páginas · subido {fmtDate(d.documento.created_at)}
        </p>
        {d.visitas.length > 0 && d.mapa && d.mapa.length > 0 && <>
          <h3>Mapa de calor</h3>
          <MapaDeCalor mapa={d.mapa} visitas={d.visitas.length} />
        </>}
        <h3>Visitas</h3>
        {!d.visitas.length && <p className="muted">Todavía nadie lo abrió.</p>}
        {d.visitas.length > 0 && (
          <div className="table-wrap" style={{ marginBottom: 20 }}>
            <table className="grid">
              <thead><tr><th className="nosort">Quién</th><th className="nosort">Cuándo</th><th className="nosort">Última pág.</th><th className="nosort">Llegó a</th>
                <th className="nosort">Leído</th><th className="nosort">Tiempo</th><th className="nosort">Comercial</th></tr></thead>
              <tbody>
                {d.visitas.map((v) => <Fragment key={v.id}>
                  <tr onClick={() => setAbierta(abierta === v.id ? null : v.id)} style={{ cursor: 'pointer' }}>
                    <td>{v.contact_id ? <a href={`/contacts/${v.contact_id}`} onClick={(e) => e.stopPropagation()}>{v.contacto ?? v.email}</a> : (v.email ?? 'Sin mail')}
                      {v.descargo ? <span className="tag" style={{ marginLeft: 6 }}>Descargó</span> : null}
                      {v.reenviado ? <span className="tag" style={{ marginLeft: 6 }} title="El enlace era para otra persona y se lo reenviaron">Reenviado</span> : null}
                      {v.fuerte ? <span className="tag" style={{ marginLeft: 6 }} title="Más de 3 minutos, más de la mitad leída o 3+ visitas">🔥 Interés</span> : null}
                      {v.derivada === 'interna' ? <span className="tag" style={{ marginLeft: 6 }} title="Alguien de Formas: no genera tarea ni aviso">Interna</span> : null}</td>
                    <td title={fmtDate(v.inicio, true)}>{fmtRelative(v.inicio)}{!v.cerrada ? <span className="tag ok" style={{ marginLeft: 6 }}>Leyendo</span> : null}</td>
                    <td className="num">{v.ultima_pagina ?? '—'}</td>
                    <td className="num">{v.pagina_max ? `${v.pagina_max} de ${d.documento.paginas ?? '?'}` : '—'}</td>
                    <td className="num">{Math.round(v.pct_leido)}%</td>
                    <td className="num">{fmtDuracion(v.tiempo_ms)}</td>
                    <td>{v.comercial ?? '—'}{enlaceDe(v.link_id)?.nombre ? ` · ${enlaceDe(v.link_id)!.nombre}` : ''}
                      {v.tarea_id ? <a href={`/tasks?tarea=${v.tarea_id}`} onClick={(e) => e.stopPropagation()} style={{ marginLeft: 6 }} title="Tarea de seguimiento">Tarea</a> : null}</td>
                  </tr>
                  {abierta === v.id && <tr><td colSpan={7} style={{ height: 'auto', padding: 12, whiteSpace: 'normal' }}>
                    <TiempoPorPagina paginas={v.paginas} total={d.documento.paginas ?? v.pagina_max ?? 0} />
                  </td></tr>}
                </Fragment>)}
              </tbody>
            </table>
          </div>
        )}
        <h3>Enlaces</h3>
        {!d.enlaces.length && <p className="muted">Creá un enlace para cada persona a la que se lo mandes: así se sabe quién lo abrió.</p>}
        {d.enlaces.length > 0 && (
          <div className="table-wrap">
            <table className="grid">
              <thead><tr><th className="nosort">Para</th><th className="nosort">Creado</th><th className="nosort">Opciones</th><th className="nosort">Visitas</th><th className="nosort"></th></tr></thead>
              <tbody>
                {d.enlaces.map((e) => (
                  <tr key={e.id} style={e.revocado_at ? { opacity: .55 } : undefined}>
                    <td>{e.nombre ? <b>{e.nombre} </b> : null}{e.contacto ?? e.email ?? <span className="muted">Cualquiera (pide el mail)</span>}</td>
                    <td>{fmtRelative(e.created_at)}{e.creado_por ? ` · ${e.creado_por}` : ''}</td>
                    <td className="small">{[e.pide_email ? 'Pide el mail' : null, e.permite_descarga ? 'Permite descargar' : null, e.vence_el ? `Vence ${fmtDate(e.vence_el)}` : null,
                      e.revocado_at ? 'Desactivado' : null].filter(Boolean).join(' · ') || '—'}</td>
                    <td className="num">{e.visitas}{e.ultima_visita ? ` · ${fmtRelative(e.ultima_visita)}` : ''}</td>
                    <td style={{ textAlign: 'right' }}>
                      {!e.revocado_at && <>
                        <button className="btn ghost small" onClick={() => copiar(e.token)}><Icon name="copy" size={14} />Copiar</button>
                        <button className="btn ghost small" onClick={() => desactivar(e)} aria-label="Desactivar enlace"><Icon name="x" size={14} /></button>
                      </>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </>}
      {nuevo && <NuevoEnlace docId={id} onClose={() => setNuevo(false)} onListo={(token) => { setNuevo(false); cargar(); copiar(token); }} />}
    </Modal>
  );
}

// Segundos en cada página de una visita: una barra por página, la más larga marca la escala.
// Todas las visitas juntas (fase 3): cada página es un cuadro, más oscuro cuanto más tiempo se quedaron en ella. Abajo, qué
// parte de las visitas llegó a verla (2 s o más). Sirve para ver dónde se enganchan y dónde abandonan.
function MapaDeCalor({ mapa, visitas }: { mapa: Pagina[]; visitas: number }) {
  const max = Math.max(...mapa.map((p) => p.ms), 1);
  const top = [...mapa].filter((p) => p.ms > 0).sort((a, b) => b.ms - a.ms).slice(0, 3);
  return (
    <div style={{ marginBottom: 20 }}>
      <div className="doc-calor" role="img" aria-label="Mapa de calor por página">
        {mapa.map((p) => {
          const t = p.ms / max;
          return <div key={p.pagina} className="doc-calor-pag" title={`Pág. ${p.pagina}: ${fmtDuracion(p.ms)} en total · la vio el ${p.pct} % de las visitas`}
            style={{ background: p.ms ? `color-mix(in srgb, var(--ui-accent, #000085) ${Math.round(12 + t * 88)}%, transparent)` : 'var(--ui-line)', color: t > .5 ? '#fff' : undefined }}>
            <span>{p.pagina}</span><small>{p.pct}%</small>
          </div>;
        })}
      </div>
      <div className="small muted" style={{ marginTop: 6 }}>
        {visitas} {visitas === 1 ? 'visita' : 'visitas'}. Más oscuro = más tiempo; el % es la parte de las visitas que vio esa página.
        {top.length ? ` Donde más se detienen: ${top.map((p) => `pág. ${p.pagina} (${fmtDuracion(p.ms)})`).join(', ')}.` : ''}
      </div>
    </div>
  );
}

function TiempoPorPagina({ paginas, total }: { paginas: Record<string, number>; total: number }) {
  const n = Math.max(total, ...Object.keys(paginas).map(Number), 1);
  const max = Math.max(...Object.values(paginas), 1);
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 80 }} role="img" aria-label="Tiempo por página">
        {Array.from({ length: n }, (_, i) => {
          const ms = paginas[String(i + 1)] ?? 0;
          return <div key={i} title={`Pág. ${i + 1}: ${fmtDuracion(ms)}`}
            style={{ flex: 1, minWidth: 3, height: `${Math.max(ms ? 4 : 1, (ms / max) * 100)}%`, background: ms ? 'var(--ui-accent, #000085)' : 'var(--ui-line)', borderRadius: 2 }} />;
        })}
      </div>
      <div className="small muted" style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4 }}><span>Pág. 1</span><span>Pág. {n}</span></div>
      <div className="small" style={{ marginTop: 6 }}>
        {Object.entries(paginas).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([p, ms]) => `Pág. ${p}: ${fmtDuracion(ms)}`).join(' · ') || 'Sin tiempo medido.'}
      </div>
    </div>
  );
}

function NuevoEnlace({ docId, onClose, onListo }: { docId: number; onClose: () => void; onListo: (token: string) => void }) {
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [nombre, setNombre] = useState('');
  const [pide, setPide] = useState(false);
  const [descarga, setDescarga] = useState(false);
  const [vence, setVence] = useState('');
  const [enviando, setEnviando] = useState(false);
  const crear = async () => {
    setEnviando(true);
    try {
      const l = await http<{ token: string }>('POST', `/documentos/${docId}/enlaces`, { email: email.trim() || undefined, nombre: nombre.trim() || undefined,
        pide_email: pide, permite_descarga: descarga, vence_el: vence || null });
      onListo(l.token);
    } catch (e) { toast((e as Error).message, true); setEnviando(false); }
  };
  return (
    <Modal title="Crear enlace" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancelar</button>
      <button className="btn primary" disabled={enviando} onClick={crear}>{enviando ? 'Creando…' : 'Crear y copiar'}</button>
    </>}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <label className="field">Mail del destinatario
          <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="daniela@empresa.com" />
        </label>
        <p className="small muted" style={{ margin: 0 }}>Si el mail es de un contacto del Hub, la visita queda en su ficha. Sin mail, el enlace le pide el mail a quien lo abra.</p>
        <label className="field">Nota para reconocerlo (opcional)<input className="input" value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Para la reunión del jueves" /></label>
        <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={pide || !email.trim()} disabled={!email.trim()} onChange={(e) => setPide(e.target.checked)} />Pedir el mail para verlo</label>
        <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={descarga} onChange={(e) => setDescarga(e.target.checked)} />Permitir descargar el PDF</label>
        <label className="field">Vence (opcional)<input className="input" type="date" value={vence} onChange={(e) => setVence(e.target.value)} /></label>
      </div>
    </Modal>
  );
}
