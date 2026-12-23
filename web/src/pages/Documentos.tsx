import { EMPRESA } from '../../../src/empresa';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Link } from 'react-router-dom';
import { http, Icon, fmtRelative, fmtDate, Cargando, AvisoError, useMeta, useToast, recordUrl, esOperaciones } from '../lib';
import { filaClic } from '../botones';
import { Modal, useCierreAlta } from '../components';
import { ErosAlCrear } from '../ErosAlCrear';
import { Select } from '../Select';
import { ThCol, useOrden, filtrarPorTexto, totalTexto } from '../tablas';
import { BarraPie } from '../vistas';
import { BotonArchivos, SoltarBocetos } from './Bocetos';

// Documentos con tracking (pedido de Rodrigo del 01/12/2026; src/worker/documentos.ts, docs/DOCUMENTOS.md): la biblioteca de
// catálogos y propuestas, un enlace por destinatario y, de cada visita, hasta dónde leyó y cuánto tiempo estuvo en cada página.

const CATEGORIA: Record<string, string> = { catalogo: 'Catálogo', propuesta: 'Propuesta', otro: 'Otro' };

interface Doc { id: number; nombre: string; categoria: string; archivo: string; size: number | null; paginas: number | null; owner_id: number | null; owner_name: string | null;
  created_at: string; updated_at: string | null; tiene_tapa?: number; tiene_mini?: number; enlaces: number; visitas: number; visitantes: number; ultima_visita: string | null }
interface Enlace { id: number; token: string; email: string | null; nombre: string | null; contacto: string | null; contact_id: number | null; creado_por: string | null; created_by: number | null;
  pide_email: number; permite_descarga: number; vence_el: string | null; revocado_at: string | null; created_at: string; visitas: number; ultima_visita: string | null }
interface Visita { id: string; link_id: number; email: string | null; contacto: string | null; contact_id: number | null; inicio: string; ultima_senal: string; ultima_pagina: number | null;
  pagina_max: number | null; paginas_vistas: number; pct_leido: number; tiempo_ms: number; descargo: number; cerrada: number; enlace: string | null; comercial: string | null; derivada?: string | null; fuerte?: number; tarea_id?: number | null; reenviado?: number; seguimiento?: string | null; equipo?: string | null;
  vence_at?: string | null; company_id?: number | null; empresa?: string | null; paginas: Record<string, number> }
interface Pagina { pagina: number; ms: number; visitas: number; pct: number; mediana_ms?: number; llegaron?: number }
// «Me gustó esto» del visor (documentos.ts): una página que le gustó a alguien en una visita, y por dónde la mandó.
interface MeGusta { id: string; session_id: string; pagina: number; canal: string | null; created_at: string; imagen: number }
interface Detalle { documento: Doc; enlaces: Enlace[]; visitas: Visita[]; megusta?: MeGusta[]; mapa?: Pagina[] }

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
  const pestana = sp.get('tab') === 'visitantes' ? 'visitantes' : 'biblioteca';
  const irA = (t: string) => setSp((p) => { const n = new URLSearchParams(p); if (t === 'biblioteca') n.delete('tab'); else n.set('tab', t); return n; }, { replace: true });
  const abrir = (id: number | null, nuevo = false) => setSp((p) => {
    const n = new URLSearchParams(p);
    if (id) n.set('doc', String(id)); else n.delete('doc');
    return n;
  }, { replace: true, state: nuevo ? { altaId: id } : null });
  const cargar = () => http<{ documentos: Doc[] }>('GET', '/documentos').then((d) => { setDocs(d.documentos); setError(''); }, (e) => setError((e as Error).message));
  useEffect(() => { cargar(); }, []);
  // Tapas que faltan (documentos subidos antes): de a una, y se recarga la lista al terminar.
  const { meta } = useMeta();
  const [completando, setCompletando] = useState(false);
  // Tabla (docs/TABLAS.md): buscador, orden por columna guardado y el total en la barra de abajo.
  const [q, setQ] = useState('');
  const visibles = filtrarPorTexto(docs ?? [], q, (d) => [d.nombre, CATEGORIA[d.categoria] ?? d.categoria, d.owner_name]);
  const { filas, orden, setOrden } = useOrden(visibles, {
    nombre: (d) => d.nombre, tipo: (d) => CATEGORIA[d.categoria] ?? d.categoria, paginas: (d) => d.paginas, enlaces: (d) => d.enlaces,
    visitantes: (d) => d.visitantes, visitas: (d) => d.visitas, ultima: (d) => d.ultima_visita, subido: (d) => d.owner_name,
  }, null, 'documentos');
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
        <h1>Documentos</h1>
        <button className="btn primary" onClick={() => setSubir(true)}><Icon name="upload" size={16} />Subir PDF</button>
      </div>
      <p className="muted" style={{ marginTop: -8, marginBottom: 16, maxWidth: 760 }}>
        Catálogos y propuestas para mandar con un enlace por persona. Se ve quién lo abrió, hasta qué página llegó y cuánto tiempo estuvo en cada una.
      </p>
      <div className="tabs" role="tablist">
        {[['biblioteca', 'Biblioteca'], ['visitantes', 'Visitantes']].map(([k, n]) => (
          <button key={k} type="button" role="tab" aria-selected={pestana === k} className={`tab${pestana === k ? ' on' : ''}`} onClick={() => irA(k)}>{n}</button>))}
      </div>
      {pestana === 'visitantes' && <Visitantes onAbrir={abrir} />}
      {pestana === 'biblioteca' && <>
      {error && <AvisoError mensaje={error} reintentar={cargar} />}
      {!docs && !error && <Cargando />}
      {docs && !docs.length && <div className="panel"><div className="panel-body muted">Todavía no hay documentos. Subí un PDF para empezar.</div></div>}
      {docs && docs.length > 0 && <>
        <div className="toolbar"><div className="search"><Icon name="search" /><input className="input" placeholder="Buscar documento…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar documento" /></div></div>
        <div className="table-wrap tabla-alta">
          <table className="grid">
            <thead><tr>
              <ThCol col="nombre" orden={orden} onOrden={setOrden}>Documento</ThCol><ThCol col="tipo" orden={orden} onOrden={setOrden}>Tipo</ThCol>
              <ThCol col="paginas" orden={orden} onOrden={setOrden} num>Páginas</ThCol><ThCol col="enlaces" orden={orden} onOrden={setOrden} num>Enlaces</ThCol>
              <ThCol col="visitantes" orden={orden} onOrden={setOrden} num>Visitantes</ThCol><ThCol col="visitas" orden={orden} onOrden={setOrden} num>Visitas</ThCol>
              <ThCol col="ultima" orden={orden} onOrden={setOrden} titulo="Ordenar por la última visita">Última visita</ThCol><ThCol col="subido" orden={orden} onOrden={setOrden}>Subido por</ThCol>
            </tr></thead>
            <tbody>
              {filas.map((d) => (
                <tr key={d.id} className="fila-clic" {...filaClic(() => abrir(d.id))}>
                  <td><span className="row" style={{ gap: 12, alignItems: 'center' }}><Tapa id={d.id} tiene={!!d.tiene_tapa} alto={48} /><b>{d.nombre}</b></span></td>
                  <td>{CATEGORIA[d.categoria] ?? d.categoria}</td>
                  <td className="numcell">{d.paginas ?? '—'}</td>
                  <td className="numcell">{d.enlaces}</td>
                  <td className="numcell">{d.visitantes}</td>
                  <td className="numcell">{d.visitas}</td>
                  <td>{d.ultima_visita ? fmtRelative(d.ultima_visita) : '—'}</td>
                  <td>{d.owner_name ?? '—'}</td>
                </tr>
              ))}
              {!filas.length && <tr><td colSpan={8} className="muted vacio-tabla">Ningún documento con «{q.trim()}».</td></tr>}
            </tbody>
          </table>
        </div>
      </>}
      {docs && <BarraPie onRecargar={cargar} total={totalTexto(visibles.length, docs.length, 'documento', 'documentos')} />}
      </>}
      {subir && <SubirDocumento onClose={() => setSubir(false)} onListo={(id) => { setSubir(false); cargar(); abrir(id, true); }} />}
      {abierto && <DetalleDocumento id={abierto} onClose={() => { abrir(null); cargar(); }} />}
    </div>
  );
}

// Visitantes (pedido de Rodrigo del 02/12/2026; documentos.ts): mails que abrieron un enlace general y no están en el CRM.
// No se crean contactos solos; desde acá se convierten con un clic (en la empresa del dominio, si existe).
export interface Visitante { email: string; visitas: number; tiempo_ms: number; pct_leido: number; descargo: boolean; ultima: string; primera: string;
  documentos: { id: number; nombre: string }[]; comercial: string | null; empresa: { id: number; name: string } | null }

export function useVisitantes(companyId?: number, activo = true) {
  const [lista, setLista] = useState<Visitante[] | null>(null);
  const [error, setError] = useState('');
  const cargar = () => http<{ visitantes: Visitante[] }>('GET', `/documentos/visitantes${companyId ? `?company_id=${companyId}` : ''}`)
    .then((r) => { setLista(r.visitantes); setError(''); }, (e) => setError((e as Error).message));
  useEffect(() => { if (activo) cargar(); }, [companyId, activo]);   // eslint-disable-line react-hooks/exhaustive-deps
  return { lista, error, cargar };
}

export function BotonConvertir({ v, onListo }: { v: Visitante; onListo: () => void }) {
  const toast = useToast();
  const { meta } = useMeta();
  const [enviando, setEnviando] = useState(false);
  if (meta.me.role === 'viewer') return null;
  const convertir = async () => {
    setEnviando(true);
    try {
      const r = await http<{ contacto: { id: number; name: string }; empresa: { name: string } | null }>('POST', '/documentos/visitantes/convertir', { email: v.email });
      toast(`Listo: ${r.contacto.name} quedó como contacto tuyo${r.empresa ? ` en ${r.empresa.name}` : ''}, con sus visitas.`);
      onListo();
    } catch (err) { toast((err as Error).message, true); } finally { setEnviando(false); }
  };
  return <button className="btn sm" disabled={enviando} onClick={convertir}><Icon name="plus" size={14} />{enviando ? 'Creando…' : 'Convertir en contacto'}</button>;
}

// En la ficha de una empresa: quiénes de su dominio abrieron documentos sin estar en el CRM (solo si hay alguno).
export function VisitantesCard({ companyId, onChange }: { companyId: number; onChange?: () => void }) {
  const { meta } = useMeta();
  const ve = !esOperaciones(meta.me);
  const { lista, cargar } = useVisitantes(companyId, ve);
  if (!ve || !lista?.length) return null;
  return (
    <div className="panel assoc-card">
      <div className="panel-head"><h3>Vieron documentos <span className="muted small">({lista.length})</span></h3></div>
      <div className="panel-body small muted" style={{ paddingBottom: 0 }}>Mails de este dominio que abrieron un enlace y todavía no son contactos.</div>
      {lista.map((v) => (
        <div key={v.email} className="panel-body small stack" style={{ gap: 4 }}>
          <b>{v.email}</b>
          <span className="muted">{v.documentos.map((d) => d.nombre).join(', ')} · {v.visitas} {v.visitas === 1 ? 'visita' : 'visitas'} · {fmtDuracion(v.tiempo_ms)} · {fmtRelative(v.ultima)}</span>
          <span><BotonConvertir v={v} onListo={() => { cargar(); onChange?.(); }} /></span>
        </div>
      ))}
    </div>
  );
}

function Visitantes({ onAbrir }: { onAbrir: (id: number) => void }) {
  const { lista, error, cargar } = useVisitantes();
  const [q, setQ] = useState('');
  const visibles = filtrarPorTexto(lista ?? [], q, (v) => [v.email, v.empresa?.name, v.comercial, ...v.documentos.map((d) => d.nombre)]);
  const { filas, orden, setOrden } = useOrden(visibles, {
    mail: (v) => v.email, empresa: (v) => v.empresa?.name, abrio: (v) => v.documentos.map((d) => d.nombre).join(', '), visitas: (v) => v.visitas,
    leido: (v) => v.pct_leido, tiempo: (v) => v.tiempo_ms, ultima: (v) => v.ultima, enlace: (v) => v.comercial,
  }, { col: 'ultima', dir: 'desc' }, 'documentos-visitantes');
  return (
    <>
      <p className="muted small" style={{ marginTop: 0, maxWidth: 760 }}>
        Personas que abrieron un documento con un mail que no está en el CRM (sobre todo desde el enlace general, que pide el mail). No se cargan solas: si te interesa, convertila en contacto y sus visitas pasan a su ficha.
      </p>
      {error && <AvisoError mensaje={error} reintentar={cargar} />}
      {!lista && !error && <Cargando />}
      {lista && !lista.length && <div className="panel"><div className="panel-body muted">No hay visitantes sin contacto.</div></div>}
      {lista && lista.length > 0 && <>
        <div className="toolbar"><div className="search"><Icon name="search" /><input className="input" placeholder="Buscar mail, empresa o documento…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar visitante" /></div></div>
        <div className="table-wrap tabla-alta">
          <table className="grid">
            <thead><tr>
              <ThCol col="mail" orden={orden} onOrden={setOrden}>Mail</ThCol><ThCol col="empresa" orden={orden} onOrden={setOrden}>Empresa</ThCol>
              <ThCol col="abrio" orden={orden} onOrden={setOrden}>Qué abrió</ThCol><ThCol col="visitas" orden={orden} onOrden={setOrden} num>Visitas</ThCol>
              <ThCol col="leido" orden={orden} onOrden={setOrden} num>Leído</ThCol><ThCol col="tiempo" orden={orden} onOrden={setOrden} num>Tiempo</ThCol>
              <ThCol col="ultima" orden={orden} onOrden={setOrden}>Última</ThCol><ThCol col="enlace" orden={orden} onOrden={setOrden}>Enlace de</ThCol><th className="nosort"></th>
            </tr></thead>
            <tbody>
              {filas.map((v) => (
                <tr key={v.email}>
                  <td><b>{v.email}</b>{v.descargo ? <span className="tag" style={{ marginLeft: 6 }}>Descargó</span> : null}</td>
                  <td>{v.empresa ? <Link to={recordUrl('company', v.empresa.id)}>{v.empresa.name}</Link> : <span className="muted">—</span>}</td>
                  <td style={{ whiteSpace: 'normal' }}>{v.documentos.map((d, i) => <Fragment key={d.id}>{i > 0 && ', '}<a href="#" onClick={(e) => { e.preventDefault(); onAbrir(d.id); }}>{d.nombre}</a></Fragment>)}</td>
                  <td className="numcell">{v.visitas}</td>
                  <td className="numcell">{Math.round(v.pct_leido)}%</td>
                  <td className="numcell">{fmtDuracion(v.tiempo_ms)}</td>
                  <td title={fmtDate(v.ultima, true)}>{fmtRelative(v.ultima)}</td>
                  <td>{v.comercial ?? '—'}</td>
                  <td style={{ textAlign: 'right' }}><BotonConvertir v={v} onListo={cargar} /></td>
                </tr>
              ))}
              {!filas.length && <tr><td colSpan={9} className="muted vacio-tabla">Ningún visitante con «{q.trim()}».</td></tr>}
            </tbody>
          </table>
        </div>
      </>}
      {lista && <BarraPie onRecargar={cargar} total={totalTexto(visibles.length, lista.length, 'visitante', 'visitantes')} />}
    </>
  );
}

function SubirDocumento({ onClose, onListo }: { onClose: () => void; onListo: (id: number) => void }) {
  const toast = useToast();
  const [archivo, setArchivo] = useState<File | null>(null);
  const [nombre, setNombre] = useState('');
  const [categoria, setCategoria] = useState('catalogo');
  const [enviando, setEnviando] = useState(false);
  const [aviso, setAviso] = useState('');
  const cerrar = useCierreAlta({ nombre, categoria, archivo: archivo?.name }, enviando, onClose);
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
    <Modal title="Subir PDF" onClose={cerrar} footer={<>
      <button className="btn" onClick={cerrar}>Cancelar</button>
      <button className="btn primary" disabled={!archivo || enviando} onClick={enviar}>{enviando ? 'Subiendo…' : 'Subir'}</button>
    </>}>
      <div className="stack" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {/* El archivo: una zona para soltarlo o elegirlo, con los botones del Hub (no el «Seleccionar archivo» del navegador). */}
        <div className="field">Archivo (PDF)
          <SoltarBocetos className="doc-soltar" aviso="Soltá el PDF acá" onArchivos={(fs) => elegir(fs[0])}>
            {archivo ? (
              <div className="row" style={{ gap: 14, alignItems: 'center' }}>
                {leido?.url ? <span className="doc-tapa-lugar" style={{ width: 174, height: 120 }}><img className="doc-tapa" src={leido.url} alt="Tapa" /></span>
                  : <span className="doc-tapa vacia" style={{ width: 86, height: 120 }}>{leido ? <Icon name="clip" size={18} /> : <Cargando chico texto="Leyendo…" />}</span>}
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

// Detalle de un documento (reporte nuevo, propuesta acordada el 03/12/2026): primero a quién llamar y en qué estado está su
// seguimiento, después qué miraron. Una fila por persona (no por visita), las visitas internas aparte (no cuentan en ningún
// número) y las páginas con la mediana de quienes las vieron, para que una pestaña olvidada no pinte sola una página.
// Todo sale de lo que ya trae GET /documentos/:id: no agrega consultas.
type Temp = 'caliente' | 'tibio' | 'frio';
interface Persona {
  clave: string; nombre: string; contactId: number | null; email: string | null; empresa: string | null; visitas: Visita[];
  tiempo: number; pct: number; paginas: Record<string, number>; hasta: number; descargo: boolean; reenviado: boolean;
  temp: Temp; ultima: string; leyendo: boolean; comercial: string | null; seg: Visita | null; tareaId: number | null; megusta: MeGusta[];
}
const TEMP: Record<Temp, string> = { caliente: 'Caliente', tibio: 'Tibio', frio: 'Frío' };
const PENDIENTE = ['vencido', 'pendiente', 'para_asignar'];
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

function hastaDe(v: Visita) {
  return Math.max(v.pagina_max ?? 0, ...Object.entries(v.paginas).filter(([, ms]) => ms > 0).map(([p]) => Number(p)), 0);
}
function personas(visitas: Visita[], megusta: MeGusta[] = []): Persona[] {
  const grupos = new Map<string, Visita[]>();
  for (const v of visitas) {
    const k = v.contact_id ? `c${v.contact_id}` : v.email ? `m${v.email.toLowerCase()}` : `v${v.id}`;
    grupos.set(k, [...(grupos.get(k) ?? []), v]);
  }
  const lista = [...grupos.entries()].map(([clave, vs]): Persona => {
    vs.sort((a, b) => (a.inicio < b.inicio ? 1 : -1));
    const paginas: Record<string, number> = {};
    for (const v of vs) for (const [p, ms] of Object.entries(v.paginas)) paginas[p] = (paginas[p] ?? 0) + ms;
    const tiempo = vs.reduce((a, v) => a + v.tiempo_ms, 0);
    const pct = Math.max(...vs.map((v) => v.pct_leido));
    // Caliente = la señal fuerte que ya calcula el Hub (más de 3 min, más del 50 % o la 3.ª visita; documentosDerivar.ts).
    const temp: Temp = vs.some((v) => v.fuerte) || megusta.some((g) => vs.some((v) => v.id === g.session_id)) || vs.length >= 3 || tiempo > 180_000 || pct > 50 ? 'caliente' : tiempo >= 30_000 || pct >= 20 ? 'tibio' : 'frio';
    const seg = vs.find((v) => v.seguimiento && PENDIENTE.includes(v.seguimiento)) ?? vs.find((v) => v.seguimiento === 'contactado') ?? null;
    const u = vs[0];
    return {
      clave, nombre: u.contacto?.trim() || u.email || 'Sin mail', contactId: u.contact_id, email: u.email, empresa: vs.find((v) => v.empresa)?.empresa ?? null,
      visitas: vs, tiempo, pct, paginas, hasta: Math.max(...vs.map(hastaDe)), descargo: vs.some((v) => v.descargo), reenviado: vs.some((v) => v.reenviado),
      temp, ultima: u.inicio, leyendo: vs.some((v) => !v.cerrada), comercial: (seg ?? u).comercial, seg, tareaId: (seg ?? u).tarea_id ?? null,
      megusta: megusta.filter((g) => vs.some((v) => v.id === g.session_id)),
    };
  });
  const rango = (p: Persona) => (p.seg?.seguimiento ? PENDIENTE.indexOf(p.seg.seguimiento) : -1);
  const orden = (p: Persona) => { const r = rango(p); return r < 0 ? 9 : r; };
  return lista.sort((a, b) => orden(a) - orden(b) || (a.seg?.vence_at ?? '').localeCompare(b.seg?.vence_at ?? '')
    || ['caliente', 'tibio', 'frio'].indexOf(a.temp) - ['caliente', 'tibio', 'frio'].indexOf(b.temp) || (a.ultima < b.ultima ? 1 : -1));
}
function estado(p: Persona): { txt: string; cls: string } | null {
  const s = p.seg;
  if (!s?.seguimiento) return null;
  if (s.seguimiento === 'contactado') return { txt: 'Contactado', cls: 'ok' };
  if (s.seguimiento === 'para_asignar') return { txt: `Para asignar${s.equipo ? ` · ${s.equipo}` : ''}`, cls: 'warn' };
  if (s.seguimiento === 'vencido') return { txt: 'Sin contactar · venció', cls: 'bad' };
  const h = s.vence_at ? Math.ceil((new Date(s.vence_at).getTime() - Date.now()) / 3_600_000) : null;
  return { txt: h == null ? 'Sin contactar' : h > 48 ? `Sin contactar · vence en ${Math.round(h / 24)} días` : h > 0 ? `Sin contactar · vence en ${h} h` : 'Sin contactar · venció', cls: 'bad' };
}
const mediana = (xs: number[]) => { const a = [...xs].sort((x, y) => x - y); const m = a.length >> 1; return !a.length ? 0 : a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
const masLeidas = (paginas: Record<string, number>, n = 3) => Object.entries(paginas).filter(([, ms]) => ms >= 2000).sort((a, b) => b[1] - a[1]).slice(0, n);

const opcionesEnlace = (e: Enlace) => [e.pide_email ? 'Pide el mail' : null, e.permite_descarga ? 'Permite descargar' : null,
  e.vence_el ? `Vence ${fmtDate(e.vence_el)}` : null, e.revocado_at ? 'Desactivado' : null].filter(Boolean).join(' · ');

// Los enlaces de un documento, en una tabla que se ordena (docs/TABLAS.md); los activos primero al abrir.
function TablaEnlaces({ enlaces, children }: { enlaces: Enlace[]; children: (filas: Enlace[]) => ReactNode }) {
  const { filas, orden, setOrden } = useOrden(enlaces, {
    para: (e) => e.contacto ?? e.email ?? e.nombre, creado: (e) => e.created_at, opciones: opcionesEnlace,
    visitas: (e) => e.visitas,
  }, null, 'documentos-enlaces');
  return (
    <div className="table-wrap">
      <table className="grid">
        <thead><tr>
          <ThCol col="para" orden={orden} onOrden={setOrden}>Para</ThCol><ThCol col="creado" orden={orden} onOrden={setOrden}>Creado</ThCol>
          <ThCol col="opciones" orden={orden} onOrden={setOrden}>Opciones</ThCol><ThCol col="visitas" orden={orden} onOrden={setOrden} num>Visitas</ThCol><th className="nosort"></th>
        </tr></thead>
        <tbody>{children(filas)}</tbody>
      </table>
    </div>
  );
}

function DetalleDocumento({ id, onClose }: { id: number; onClose: () => void }) {
  const { meta } = useMeta();
  const crearEnlace = useRef<HTMLButtonElement>(null);
  const toast = useToast();
  const [d, setD] = useState<Detalle | null>(null);
  const [error, setError] = useState('');
  const [nuevo, setNuevo] = useState(false);
  const [vista, setVista] = useState<'clientes' | 'sinabrir' | 'internas'>('clientes');
  const [sel, setSel] = useState<string | null>(null);
  const cargar = () => http<Detalle>('GET', `/documentos/${id}`).then((d) => { setError(''); setD(d); }, (e) => setError((e as Error).message));
  useEffect(() => { cargar(); }, [id]);   // eslint-disable-line react-hooks/exhaustive-deps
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
  const esAdmin = meta.me.role === 'admin';
  const clientes = d ? d.visitas.filter((v) => v.derivada !== 'interna') : [];
  const internas = d ? d.visitas.filter((v) => v.derivada === 'interna') : [];
  const deClientes = d ? (d.megusta ?? []).filter((g) => clientes.some((v) => v.id === g.session_id)) : [];
  const gente = personas(clientes, deClientes);
  const sinAbrir = d ? d.enlaces.filter((e) => !e.visitas && !e.revocado_at && (e.contacto || e.email)) : [];
  const elegida = gente.find((p) => p.clave === sel) ?? null;
  return (
    <Modal wide title={d?.documento.nombre ?? 'Documento'} onClose={onClose} footer={<>
      {puedeQuitar && <button className="btn ghost danger" onClick={quitar}><Icon name="trash" size={16} />Quitar</button>}
      <a className="btn" href={`/api/documentos/${id}/archivo`} target="_blank" rel="noreferrer"><Icon name="eye" size={16} />Ver PDF</a>
      <button ref={crearEnlace} className="btn primary" onClick={() => setNuevo(true)}><Icon name="plus" size={16} />Crear enlace</button>
      {d && <ErosAlCrear id={id} blanco={crearEnlace} />}
    </>}>
      {error && <AvisoError mensaje={error} reintentar={cargar} />}
      {!d && !error && <Cargando />}
      {d && <>
        <div className="doc-rep-top">
          <p className="muted small" style={{ margin: 0 }}>
            {CATEGORIA[d.documento.categoria]} · {d.documento.paginas ?? '?'} páginas · subido {fmtDate(d.documento.created_at)}
          </p>
          <div className="doc-rep-seg" role="group" aria-label="Qué visitas mostrar">
            <button type="button" aria-pressed={vista === 'clientes'} onClick={() => setVista('clientes')}>Clientes · {gente.length}</button>
            <button type="button" aria-pressed={vista === 'sinabrir'} onClick={() => setVista('sinabrir')}>Sin abrir · {sinAbrir.length}</button>
            {esAdmin && internas.length > 0 && <button type="button" aria-pressed={vista === 'internas'} onClick={() => setVista('internas')}>Internas · {internas.length}</button>}
          </div>
        </div>

        {vista === 'clientes' && <>
          <Resumen gente={gente} mapa={d.mapa ?? []} sinAbrir={sinAbrir.length} paginas={d.documento.paginas} onElegir={setSel} onListo={cargar} />
          {gente.length > 0 && <div className="doc-rep-cols">
            <div>
              <div className="doc-rep-sh"><h3>Para seguir</h3><span className="small muted">Una fila por persona, primero lo que falta hacer</span></div>
              <div className="doc-rep-lista">
                {gente.map((p) => <FilaPersona key={p.clave} p={p} total={d.documento.paginas ?? p.hasta} activa={sel === p.clave}
                  onClick={() => setSel(sel === p.clave ? null : p.clave)} />)}
              </div>
            </div>
            <div>
              <div className="doc-rep-sh">
                <h3>{elegida ? `Qué miró ${elegida.nombre.split(/[\s@]/)[0]}` : 'Qué miraron'}</h3>
                {elegida ? <button type="button" className="btn ghost sm" onClick={() => setSel(null)}>Ver todos</button>
                  : <span className="small muted">Solo clientes · tiempo típico (mediana) por página</span>}
              </div>
              <div className="doc-rep-graf">
                {elegida
                  ? <Paginas tiempos={Array.from({ length: d.documento.paginas ?? elegida.hasta }, (_, i) => elegida.paginas[String(i + 1)] ?? 0)}
                      llegan={Array.from({ length: d.documento.paginas ?? elegida.hasta }, (_, i) => (i + 1 <= elegida.hasta ? 1 : 0))} de={1} uno />
                  : <Paginas tiempos={(d.mapa ?? []).map((p) => p.mediana_ms ?? 0)} llegan={(d.mapa ?? []).map((p) => p.llegaron ?? 0)} de={clientes.length} />}
                {elegida ? <ParaLaLlamada p={elegida} total={d.documento.paginas} onListo={cargar} /> : <>
                  <LoQueGusto megusta={deClientes} gente={gente} />
                  <Hallazgos mapa={d.mapa ?? []} visitas={clientes.length} />
                </>}
              </div>
            </div>
          </div>}
          <details className="doc-rep-enlaces">
            <summary>Enlaces ({d.enlaces.length})</summary>
            {!d.enlaces.length && <p className="muted" style={{ padding: '0 14px' }}>Creá un enlace para cada persona a la que se lo mandes: así se sabe quién lo abrió.</p>}
            {d.enlaces.length > 0 && <TablaEnlaces enlaces={d.enlaces}>{(enlaces) => enlaces.map((e) => (
                    <tr key={e.id} style={e.revocado_at ? { opacity: .55 } : undefined}>
                      <td>{e.nombre ? <b>{e.nombre} </b> : null}{e.contacto ?? e.email ?? <span className="muted">Cualquiera (pide el mail)</span>}</td>
                      <td>{fmtRelative(e.created_at)}{e.creado_por ? ` · ${e.creado_por}` : ''}</td>
                      <td className="small">{opcionesEnlace(e) || '—'}</td>
                      <td className="numcell">{e.visitas}{e.ultima_visita ? ` · ${fmtRelative(e.ultima_visita)}` : ''}</td>
                      <td style={{ textAlign: 'right' }}>
                        {!e.revocado_at && <>
                          <button className="btn ghost small" onClick={() => copiar(e.token)}><Icon name="copy" size={14} />Copiar</button>
                          <button className="btn ghost small" onClick={() => desactivar(e)} aria-label="Desactivar enlace"><Icon name="x" size={14} /></button>
                        </>}
                      </td>
                    </tr>
                  ))}</TablaEnlaces>}
          </details>
        </>}

        {vista === 'sinabrir' && <>
          <p className="doc-rep-aviso">Enlaces personales que se mandaron y nadie abrió todavía. También es gente a la que volver a escribirle.</p>
          {!sinAbrir.length && <p className="muted">Todos los enlaces personales se abrieron al menos una vez.</p>}
          {sinAbrir.length > 0 && <div className="doc-rep-lista">
            {sinAbrir.map((e) => <div key={e.id} className="doc-rep-fila">
              <div>{e.contact_id ? <a href={`/contacts/${e.contact_id}`}><b>{e.contacto ?? e.email}</b></a> : <b>{e.contacto ?? e.email}</b>}{e.nombre ? <span className="muted"> · {e.nombre}</span> : null}</div>
              <span className="small muted">Enviado {fmtRelative(e.created_at)}{e.creado_por ? ` por ${e.creado_por}` : ''}</span>
              <button className="btn ghost small" onClick={() => copiar(e.token)}><Icon name="copy" size={14} />Copiar enlace</button>
            </div>)}
          </div>}
        </>}

        {vista === 'internas' && esAdmin && <>
          <p className="doc-rep-aviso">Visitas de gente de {EMPRESA.nombre}. No cuentan en ningún número ni en el gráfico, y no generan tarea ni aviso.</p>
          <div className="doc-rep-lista">
            {internas.map((v) => <div key={v.id} className="doc-rep-fila">
              <div><b>{v.contacto ?? v.email ?? 'Sin mail'}</b> <span className="tag">Interna</span></div>
              <span className="small muted">{fmtRelative(v.inicio)} · {fmtDuracion(v.tiempo_ms)} · llegó a la pág. {hastaDe(v) || '—'}</span>
              <span />
            </div>)}
          </div>
        </>}
      </>}
      {nuevo && <NuevoEnlace docId={id} onClose={() => setNuevo(false)} onListo={(token) => { setNuevo(false); cargar(); copiar(token); }} />}
    </Modal>
  );
}

// Arriba: una frase que dice a quién llamar primero, con lo que hay que hacer, y cuatro cifras.
function Resumen({ gente, mapa, sinAbrir, paginas, onElegir, onListo }: { gente: Persona[]; mapa: Pagina[]; sinAbrir: number; paginas: number | null;
  onElegir: (clave: string) => void; onListo: () => void }) {
  const esperan = gente.filter((p) => p.seg?.seguimiento && PENDIENTE.includes(p.seg.seguimiento));
  const urgente = esperan[0];
  const fuertes = gente.filter((p) => p.temp === 'caliente');
  const empresas = new Set(gente.map((p) => p.empresa).filter(Boolean)).size;
  const lectura = Math.round(mediana(gente.map((p) => p.pct)));
  const top = [...mapa].filter((p) => (p.mediana_ms ?? 0) > 0).sort((a, b) => (b.mediana_ms ?? 0) - (a.mediana_ms ?? 0)).slice(0, 3).map((p) => p.pagina).sort((a, b) => a - b);
  const est = urgente ? estado(urgente) : null;
  const gustos = porPagina(gente);
  return (
    <div className="doc-rep-res">
      <div className="doc-rep-frase">
        {!gente.length ? <>
          <strong>Ningún cliente lo abrió todavía.</strong>
          <span>{sinAbrir ? `Hay ${plural(sinAbrir, 'enlace enviado', 'enlaces enviados')} sin abrir: están en la pestaña Sin abrir.` : 'Creá un enlace para cada persona a la que se lo mandes.'}</span>
        </> : <>
          <strong>{urgente
            ? `${plural(esperan.length, 'persona espera', 'personas esperan')} un llamado. ${esperan.length > 1 ? 'La más urgente: ' : ''}${urgente.nombre}${urgente.empresa ? ` (${urgente.empresa})` : ''}${est ? `, ${est.txt.toLowerCase()}` : ''}.`
            : `${plural(gente.length, 'persona lo abrió', 'personas lo abrieron')} y no queda seguimiento pendiente.`}</strong>
          {top.length > 0 && <span>Donde más se detienen: {top.map((p) => `pág. ${p}`).join(', ')}.</span>}
          {gustos.length > 0 && <span>Lo que más gustó: {gustos.slice(0, 3).map(([p, n]) => `pág. ${p}${n > 1 ? ` (${n} personas)` : ''}`).join(', ')}.</span>}
          {urgente && <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button type="button" className="btn sm" onClick={() => onElegir(urgente.clave)}>Ver qué miró</button>
            <AccionPersona p={urgente} onListo={onListo} />
          </div>}
        </>}
      </div>
      <div className="doc-rep-cifras">
        <div><b>{gente.length}</b><span>{gente.length === 1 ? 'persona lo abrió' : 'personas lo abrieron'}</span>{empresas > 0 && <small>de {plural(empresas, 'empresa', 'empresas')}</small>}</div>
        <div><b>{fuertes.length}</b><span>con interés fuerte</span>{fuertes.length > 0 && <small>{fuertes.filter((p) => p.seg?.seguimiento && PENDIENTE.includes(p.seg.seguimiento)).length} sin contactar</small>}</div>
        <div><b>{gente.length ? `${lectura} %` : '—'}</b><span>lectura típica</span>{gente.length > 0 && paginas ? <small>unas {Math.round((lectura / 100) * paginas)} de {paginas} páginas</small> : null}</div>
        <div><b>{gente.filter((p) => p.reenviado).length} · {gente.filter((p) => p.descargo).length}</b><span>reenvíos · descargas</span></div>
      </div>
    </div>
  );
}

// La acción que corresponde: la tarea de seguimiento que ya creó el Hub, la ficha, o convertir al visitante en contacto.
function AccionPersona({ p, onListo }: { p: Persona; onListo: () => void }) {
  if (p.tareaId) return <a className="btn primary sm" href={`/tasks?tarea=${p.tareaId}`}>Abrir tarea de seguimiento</a>;
  if (p.contactId) return <Link className="btn primary sm" to={`/contacts/${p.contactId}`}>Ver ficha</Link>;
  if (p.email) return <BotonConvertir v={{ email: p.email } as Visitante} onListo={onListo} />;
  return null;
}

function FilaPersona({ p, total, activa, onClick }: { p: Persona; total: number; activa: boolean; onClick: () => void }) {
  const est = estado(p);
  const n = Math.max(total, p.hasta, 1);
  const max = Math.max(...Object.values(p.paginas), 1);
  return (
    <div className="doc-rep-per" role="button" tabIndex={0} aria-pressed={activa} onClick={onClick}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } }}>
      <div className="doc-rep-quien">
        <b>{p.nombre}</b>
        <span>{p.empresa ?? (p.contactId ? '' : 'Sin contacto en el Hub')}</span>
        <div className="doc-rep-tags">
          {p.visitas.length > 1 && <span className="tag">{p.visitas.length} visitas</span>}
          {p.megusta.length > 0 && <span className="tag bad" title={`Tocó «Me gustó esto» en ${p.megusta.map((g) => `la pág. ${g.pagina}`).join(', ')}`}>❤️ {p.megusta.length === 1 ? `Pág. ${p.megusta[0].pagina}` : `${p.megusta.length} páginas`}</span>}
          {p.descargo && <span className="tag">Descargó</span>}
          {p.reenviado && <span className="tag info" title="El enlace era para otra persona y se lo reenviaron">Reenviado</span>}
          {!p.contactId && p.email && <span className="tag info">Visitante</span>}
          {p.leyendo && <span className="tag ok">Leyendo</span>}
        </div>
      </div>
      <div className="doc-rep-der">
        <span className={`doc-rep-temp ${p.temp}`} title="Caliente: más de 3 min, más de la mitad leída o 3 visitas">{TEMP[p.temp]}</span>
        <span className="small muted">{fmtDuracion(p.tiempo)}</span>
      </div>
      <div className="doc-rep-tira" role="img" aria-label={`Leyó hasta la pág. ${p.hasta} de ${n}`}>
        {Array.from({ length: n }, (_, i) => {
          const ms = p.paginas[String(i + 1)] ?? 0;
          return <i key={i} title={`Pág. ${i + 1}: ${fmtDuracion(ms)}`} style={ms ? { background: `color-mix(in srgb, var(--doc-viz) ${Math.round(22 + (ms / max) * 78)}%, transparent)` } : undefined} />;
        })}
      </div>
      <div className="doc-rep-pie">
        {est ? <span className={`tag ${est.cls}`}>{est.txt}</span> : <span className="small muted">Sin seguimiento</span>}
        <span className="small muted">{p.comercial ?? 'Sin comercial'} · {fmtRelative(p.ultima)}</span>
      </div>
    </div>
  );
}

// Dos gráficos alineados: arriba cuánto se detienen en cada página, abajo cuántos llegaron hasta ahí.
function Paginas({ tiempos, llegan, de, uno }: { tiempos: number[]; llegan: number[]; de: number; uno?: boolean }) {
  const max = Math.max(...tiempos, 1);
  const n = tiempos.length;
  const top = tiempos.indexOf(Math.max(...tiempos));
  return (
    <div className="doc-rep-pags" role="img" aria-label={uno ? 'Tiempo por página de esta persona y hasta dónde llegó' : 'Tiempo típico por página y cuántos llegaron a cada una'}>
      <div className="doc-rep-eje"><span>{fmtDuracion(max)}</span><span>0</span></div>
      <div className="doc-rep-barras">
        {tiempos.map((ms, i) => <div key={i} title={`Pág. ${i + 1}: ${fmtDuracion(ms)}${uno ? '' : ' típicos'}`}
          style={{ height: `${ms ? Math.max(3, (ms / max) * 100) : 0}%`, opacity: ms >= max * .7 ? 1 : .45 }} />)}
      </div>
      <div className="doc-rep-eje"><span>{uno ? 'sí' : de}</span><span>{uno ? 'no' : 0}</span></div>
      <div className="doc-rep-llegan">
        {llegan.map((k, i) => <div key={i} title={uno ? `Pág. ${i + 1}: ${k ? 'llegó' : 'no llegó'}` : `Pág. ${i + 1}: llegaron ${k} de ${de}`} style={{ height: `${de ? (k / de) * 100 : 0}%` }} />)}
      </div>
      <span />
      <div className="doc-rep-pies small muted"><span>Pág. 1</span>{n > 2 && top > 0 && tiempos[top] > 0 && <span>Más tiempo: pág. {top + 1}</span>}<span>Pág. {n}</span></div>
    </div>
  );
}

// «Me gustó esto»: por página, cuántas personas la marcaron (una persona cuenta una vez por página), de mayor a menor.
function porPagina(gente: Persona[]): [number, number][] {
  const n = new Map<number, number>();
  for (const p of gente) for (const pg of new Set(p.megusta.map((g) => g.pagina))) n.set(pg, (n.get(pg) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
}
const CANAL: Record<string, string> = { whatsapp: 'WhatsApp', mail: 'mail', compartir: 'el celular' };

function Miniatura({ g }: { g: MeGusta }) {
  if (!g.imagen) return <span className="doc-rep-mini vacia">Pág. {g.pagina}</span>;
  return <a className="doc-rep-mini" href={`/api/documentos/megusta/${g.id}/imagen`} target="_blank" rel="noreferrer" title={`Pág. ${g.pagina}: abrir la imagen`}>
    <img src={`/api/documentos/megusta/${g.id}/imagen`} alt={`Página ${g.pagina}`} loading="lazy" /></a>;
}

// Lo que les gustó: las páginas con «Me gustó esto», de la que más gustó a la que menos, con la imagen y quiénes.
function LoQueGusto({ megusta, gente }: { megusta: MeGusta[]; gente: Persona[] }) {
  const paginas = porPagina(gente);
  if (!paginas.length) return <p className="doc-rep-gusto-vacio small muted">❤️ Nadie tocó «Me gustó esto» todavía. Cuando alguien lo toque en una página, aparece acá y le llega al comercial.</p>;
  return (
    <div className="doc-rep-gusto">
      <b>❤️ Lo que les gustó</b>
      <div className="doc-rep-gusto-lista">
        {paginas.map(([pg, n]) => {
          const quienes = gente.filter((p) => p.megusta.some((g) => g.pagina === pg));
          const g = megusta.find((x) => x.pagina === pg && x.imagen) ?? megusta.find((x) => x.pagina === pg)!;
          return <div key={pg} className="doc-rep-gusto-pag">
            <Miniatura g={g} />
            <div><b>Pág. {pg}</b> · {plural(n, 'persona', 'personas')}<br /><span className="small muted">{quienes.map((p) => p.nombre).join(', ')}</span></div>
          </div>;
        })}
      </div>
    </div>
  );
}

function Hallazgos({ mapa, visitas }: { mapa: Pagina[]; visitas: number }) {
  if (!mapa.length || !visitas) return null;
  const top = [...mapa].filter((p) => (p.mediana_ms ?? 0) > 0).sort((a, b) => (b.mediana_ms ?? 0) - (a.mediana_ms ?? 0)).slice(0, 3);
  let caida = { p: 0, k: 0 };
  for (let i = 1; i < mapa.length; i++) { const k = (mapa[i - 1].llegaron ?? 0) - (mapa[i].llegaron ?? 0); if (k > caida.k) caida = { p: i, k }; }
  const ultima = mapa[mapa.length - 1].llegaron ?? 0;
  return (
    <ul className="doc-rep-hall">
      {top.length > 0 && <li><b>Donde se detienen:</b> {top.map((p) => `pág. ${p.pagina} (${fmtDuracion(p.mediana_ms ?? 0)})`).join(', ')}.</li>}
      {caida.k > 0 && <li><b>Donde se van:</b> entre la pág. {caida.p} y la {caida.p + 1} dejan {caida.k} de {visitas} visitas.</li>}
      <li><b>Hasta el final:</b> {ultima} de {visitas} visitas llegaron a la última página.</li>
    </ul>
  );
}

function ParaLaLlamada({ p, total, onListo }: { p: Persona; total: number | null; onListo: () => void }) {
  const top = masLeidas(p.paginas);
  const frase = [
    top.length ? `Donde más se detuvo: ${top.map(([pg, ms]) => `pág. ${pg} (${fmtDuracion(ms)})`).join(', ')}.` : 'Casi no se detuvo en ninguna página.',
    `Llegó hasta la pág. ${p.hasta || 1}${total ? ` de ${total}` : ''}.`,
    p.visitas.length > 1 ? `Lo abrió ${p.visitas.length} veces.` : '',
    p.descargo ? 'Descargó el PDF.' : '',
    p.reenviado ? 'Le llegó reenviado.' : '',
  ].filter(Boolean).join(' ');
  const gustos = [...new Map(p.megusta.map((g) => [g.pagina, g])).values()].sort((a, b) => a.pagina - b.pagina);
  return (
    <div className="doc-rep-llamada">
      <b>Para la llamada</b>
      <span>{frase}</span>
      {gustos.length > 0 && <>
        <span><b>❤️ Le gustó:</b> {gustos.map((g) => `pág. ${g.pagina}${g.canal ? ` (te la mandó por ${CANAL[g.canal] ?? g.canal})` : ''}`).join(', ')}. Empezá por ahí.</span>
        <div className="doc-rep-gustos">{gustos.map((g) => <Miniatura key={g.id} g={g} />)}</div>
      </>}
      <ul>
        {p.visitas.map((v) => <li key={v.id}><time title={fmtDate(v.inicio, true)}>{fmtRelative(v.inicio)}</time>
          <span>{fmtDuracion(v.tiempo_ms)} · llegó a la pág. {hastaDe(v) || '—'}{v.descargo ? ' · descargó' : ''}{!v.cerrada ? ' · leyendo ahora' : ''}</span></li>)}
      </ul>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        {p.contactId && p.tareaId ? <Link className="btn sm" to={`/contacts/${p.contactId}`}>Ver ficha</Link> : null}
        <AccionPersona p={p} onListo={onListo} />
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
