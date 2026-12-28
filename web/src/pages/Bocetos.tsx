import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { Cargando } from '../lib';
import { http, ladoComercial, soloMira, tienePerfil, useAsync, useMeta, useToast, fmtDate, Icon, type ObjectType, cabecerasVerComo } from '../lib';
import { contarEnvio } from '../sinGuardar';
import { Modal, teclasAlSalir } from '../components';
import { Select } from '../Select';
import { MenuMas, type AccionMas } from '../MenuMas';
import { bajarArchivo, usePrimeraHoja } from '../miniatura';
import { estadoArchivo, ultimoBoceto, type EstadoArchivo } from '../../../src/worker/bocetoRegla';
import { importarConRecarga } from '../recargaVersion';
import type { PropsBocetosCliente } from './BocetosCliente';
import { LogoProducto, useLogos, type LogosRes } from './Logos';
import { Boceteador, useBoceteadorDeLink, usePuedeBocetear, type AbrirBoceteador } from './Boceteador';

// Bocetos de producción (pedido de Rodrigo del 6/11/2026): por producto del pedido, PDF o imagen, guardados en Drive.
// Referencia (una foto o un boceto rápido para avanzar) o técnico (el final, con las medidas); varias versiones; el aprobado
// se adjunta solo a la subtarea del artículo en ClickUp. También se suben al negocio y después se usan en el pedido.

export interface Boceto {
  id: number; record_id: number; producto: string | null; producto_nombre: string | null; tipo: 'referencia' | 'tecnico'; estado: 'para_aprobar' | 'aprobado';
  version: number; nombre: string; mime: string | null; size: number | null; drive_id: string; drive_link: string | null; origen_id: number | null;
  clickup_task: string | null; clickup_at: string | null; created_at: string; negocio?: string;
  nota?: string | null; tiene_datos?: number;
  cliente?: 'espera' | 'mandar' | 'cambios' | 'aprobado' | null; cliente_dijo?: string | null;   // qué pasa con el cliente (BocetosCliente.tsx)
}
export interface BocetosRes { bocetos: Boceto[]; de_negocios: Boceto[]; configurado: boolean }
// Un producto del pedido: `key` es lo que se guarda en el boceto (el código, o el nombre si no tiene).
export interface ProductoRef { key: string; nombre: string }

// Cómo se nombra el estado de un boceto, con lo del cliente si se le mandó para aprobar.
export const nombreEstado = (b: Pick<Boceto, 'estado' | 'cliente'>) => ({ aprobado: b.cliente === 'aprobado' ? 'Aprobado por el cliente' : 'Aprobado',
  esperando_cliente: b.cliente === 'mandar' ? 'Falta mandarlo' : 'Esperando al cliente', para_aprobar: b.cliente === 'cambios' ? 'Pide cambios' : 'Para aprobar' } satisfies Record<EstadoArchivo, string>)[estadoArchivo(b)];

export const TIPO_LABEL = { referencia: 'Referencia', tecnico: 'Técnico' } as const;
const esPdf = (b: { mime: string | null; nombre: string }) => b.mime === 'application/pdf' || /\.pdf$/i.test(b.nombre);
const urlArchivo = (b: Pick<Boceto, 'id'>, descargar = false) => `/api/bocetos/${b.id}/archivo${descargar ? '?descargar=1' : ''}`;

// `empresas` (ids de las empresas asociadas): los «bocetos de negocios de esta empresa» dependen de cuál es; si cambia, se
// vuelven a pedir.
export function useBocetos(type: ObjectType, id: number, empresas = '') {
  return useAsync(() => http<BocetosRes>('GET', `/records/${type}/${id}/bocetos`), [type, id, empresas]);
}
// Las empresas asociadas a un registro, como clave para volver a pedir lo que depende de ellas.
export const claveEmpresas = (assoc: { company?: Array<{ id: number }> } | null | undefined) => (assoc?.company ?? []).map((c) => c.id).join(',');

// ---------- Leer el boceto para saber a qué producto va ----------

const norm = (s: unknown) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const palabras = (s: string) => norm(s).split(' ').filter((w) => w.length > 2);

// El texto de la primera página del PDF (con pdf.js, que se carga solo cuando hace falta).
async function textoPdf(file: File) {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const page = await doc.getPage(1);
  const tc = await page.getTextContent();
  const out = tc.items.map((i) => ('str' in i ? i.str : '')).filter((s) => s.trim()).join('\n');
  await doc.destroy();
  return out;
}

// El boceto de producción dice «PRODUCTO» y abajo el nombre (hasta «CANTIDAD»). Los títulos vienen con las letras
// separadas («P R O D U C T O»): se juntan antes de comparar.
const titulo = (l: string) => (/^(\S )+\S$/.test(l) ? l.replace(/ /g, '') : l).toUpperCase();
function productoDelTexto(texto: string) {
  const lineas = texto.split('\n').map((l) => l.trim()).filter(Boolean);
  const i = lineas.findIndex((l) => titulo(l) === 'PRODUCTO');
  if (i < 0) return null;
  const nombre: string[] = [];
  for (const l of lineas.slice(i + 1, i + 4)) { if (/^(CANTIDAD|COLOR|LOGO)/.test(titulo(l))) break; nombre.push(l); }
  return nombre.join(' ').trim() || null;
}

// Qué producto del pedido se parece más (por el nombre del boceto o el del archivo). Sin un parecido claro, ninguno.
function adivinar(pista: string, productos: ProductoRef[]) {
  const p = new Set(palabras(pista));
  let mejor: { key: string; score: number } | null = null, empate = false;
  for (const prod of productos) {
    if (norm(prod.key) && norm(pista).includes(norm(prod.key)) && norm(prod.key).length > 3) return prod.key;
    const score = palabras(prod.nombre).filter((w) => p.has(w)).length;
    if (!score) continue;
    if (!mejor || score > mejor.score) { mejor = { key: prod.key, score }; empate = false; } else if (score === mejor.score) empate = true;
  }
  return mejor && !empate ? mejor.key : null;
}

export async function detectar(file: File, productos: ProductoRef[]) {
  let texto = '';
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) texto = await textoPdf(file).catch(() => '');
  const nombre = productoDelTexto(texto);
  const key = productos.length === 1 ? productos[0].key : adivinar([nombre, file.name.replace(/\.[a-z0-9]+$/i, '')].filter(Boolean).join(' '), productos)
    ?? (texto ? adivinar(texto, productos) : null);
  return { key, nombre };
}

// Con XMLHttpRequest y no con fetch: es lo único que avisa cuánto se mandó del archivo, para mostrar el avance.
// También la usa «Cargar en un producto» de la conversación (CargarAdjunto.tsx).
export function subir(type: ObjectType, recordId: number, p: Pendiente, onAvance: (pct: number) => void) {
  return contarEnvio(new Promise<Boceto>((resolve, reject) => {
    const fd = new FormData();
    fd.append('archivo', p.file);
    if (p.producto) fd.append('producto', p.producto);
    if (p.productoNombre) fd.append('producto_nombre', p.productoNombre);
    fd.append('tipo', p.tipo);
    // Los del Boceteador: sus datos para volver a abrirlos, qué cambió y de cuál salieron.
    if (p.datos) fd.append('datos', new File([p.datos], 'boceto.json', { type: 'application/json' }));
    if (p.nota) fd.append('nota', p.nota);
    if (p.repite) fd.append('repite', String(p.repite));
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/records/${type}/${recordId}/bocetos`);
    for (const [k, v] of Object.entries(cabecerasVerComo())) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onAvance(e.loaded / e.total); };
    xhr.onload = () => {
      let data: (Boceto & { error?: string }) | null = null;
      try { data = JSON.parse(xhr.responseText); } catch { /* sin cuerpo */ }
      if (xhr.status >= 200 && xhr.status < 300 && data) resolve(data);
      else reject(new Error(data?.error ?? `Error ${xhr.status}`));
    };
    xhr.onerror = () => reject(new Error('Se cortó la conexión. Probá de nuevo.'));
    xhr.send(fd);
  }));
}

// ---------- Subir (uno o varios, con su producto) ----------

interface Pendiente { file: File; producto: string; productoNombre: string; tipo: 'referencia' | 'tecnico'; datos?: string; nota?: string; repite?: number }

// Cómo va la subida (aviso de Rodrigo del 13/11/2026: subías un PDF y parecía que no hacía nada hasta el «subido»).
// Leyendo: pdf.js lee el PDF para proponer el producto. Subiendo: el archivo va al CRM (con el %). Guardando: el CRM lo
// guarda en Drive (sin %, es lo que más tarda en los PDF grandes).
export interface Progreso { fase: 'leyendo' | 'subiendo' | 'guardando'; archivo: string; producto: string | null; productoNombre?: string; n: number; de: number; pct: number }

export function AvisoSubida({ p }: { p: Progreso }) {
  const pct = Math.round(p.pct * 100);
  const texto = p.fase === 'leyendo' ? `Leyendo «${p.archivo}» para ver a qué producto va…`
    : p.fase === 'guardando' ? `Guardando «${p.archivo}» en Drive…` : `Subiendo «${p.archivo}»…`;
  const conPct = p.fase === 'subiendo';
  return (
    <div className="boceto-progreso">
      <div className="boceto-progreso-txt">
        <span className="spinner" aria-hidden><Cargando icono /></span>
        <span className="ellipsis grow" role="status">{texto}</span>
        {conPct && <span className="num" aria-hidden>{pct} %</span>}
        {p.de > 1 && <span className="muted">{p.n} de {p.de}</span>}
      </div>
      <div className={`boceto-barra${conPct ? '' : ' indeterminada'}`} role="progressbar" aria-label={texto}
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={conPct ? pct : undefined}>
        <span style={conPct ? { width: `${pct}%` } : undefined} />
      </div>
    </div>
  );
}

// Arma la lista de lo que se va a subir: lee cada PDF y propone su producto; con uno solo y el producto ya sabido, sube
// directo. Si no, pregunta en un cuadro (producto y tipo de cada uno). Al terminar, `onListo` recibe los subidos (para
// abrir el primero en el visor y que se vea que quedó bien).
export function useSubirBocetos(type: ObjectType, recordId: number, productos: ProductoRef[] | null, onListo: (subidos: Boceto[]) => void) {
  const toast = useToast();
  const [pendientes, setPendientes] = useState<Pendiente[] | null>(null);
  const [progreso, setProgreso] = useState<Progreso | null>(null);
  // Una subida por vez (soltar más archivos mientras sube no arranca otra).
  const ocupado = useRef(false);
  const subiendo = !!progreso;
  const elegir = async (files: File[], producto?: ProductoRef) => {
    if (ocupado.current) { toast('Esperá a que termine de subir el boceto anterior.', true); return; }
    const validos = files.filter((f) => /^(application\/pdf|image\/)/.test(f.type) || /\.pdf$/i.test(f.name));
    if (validos.length < files.length) toast('Solo se suben PDF o imágenes.', true);
    if (!validos.length) return;
    ocupado.current = true;
    const lista: Pendiente[] = [];
    try {
      for (const [i, f] of validos.entries()) {
        const tipo = f.type.startsWith('image/') ? 'referencia' : 'tecnico';
        if (producto) { lista.push({ file: f, producto: producto.key, productoNombre: producto.nombre, tipo }); continue; }
        setProgreso({ fase: 'leyendo', archivo: f.name, producto: null, n: i + 1, de: validos.length, pct: 0 });
        const d = await detectar(f, productos ?? []);
        const p = productos?.find((x) => x.key === d.key);
        lista.push({ file: f, producto: p?.key ?? '', productoNombre: p?.nombre ?? d.nombre ?? '', tipo });
      }
    } finally { setProgreso(null); ocupado.current = false; }
    if (lista.length === 1 && (producto || (productos && lista[0].producto))) await confirmar(lista);
    else setPendientes(lista);
  };
  const confirmar = async (lista: Pendiente[]) => {
    if (ocupado.current) return;
    ocupado.current = true;
    const subidos: Boceto[] = [];
    for (const [i, p] of lista.entries()) {
      const base = { archivo: p.file.name, producto: p.producto || null, productoNombre: p.productoNombre, n: i + 1, de: lista.length };
      setProgreso({ ...base, fase: 'subiendo', pct: 0 });
      try { subidos.push(await subir(type, recordId, p, (pct) => setProgreso({ ...base, fase: pct >= 1 ? 'guardando' : 'subiendo', pct }))); }
      catch (e) { toast(`${p.file.name}: ${(e as Error).message}`, true); }
    }
    ocupado.current = false;
    setProgreso(null);
    setPendientes(null);
    if (subidos.length) { toast(subidos.length === 1 ? 'Boceto subido: revisá que esté bien' : `${subidos.length} bocetos subidos: revisá que estén bien`); onListo(subidos); }
  };
  const cuadro = pendientes && (
    <Modal title={pendientes.length === 1 ? 'Subir boceto' : `Subir ${pendientes.length} bocetos`} onClose={() => !subiendo && setPendientes(null)} footer={<>
      <button className="btn" disabled={subiendo} onClick={() => setPendientes(null)}>Cancelar</button>
      <button className="btn primary" disabled={subiendo} onClick={() => confirmar(pendientes)}>{subiendo ? 'Subiendo…' : 'Subir'}</button>
    </>}>
      {progreso ? <AvisoSubida p={progreso} />
        : <p className="small muted" style={{ margin: 0 }}>{productos ? 'Elegí a qué producto va cada uno (lo propone el CRM leyendo el boceto).' : 'Poné a qué producto va cada uno (lo propone el CRM leyendo el boceto).'}</p>}
      {pendientes.map((p, i) => {
        const set = (x: Partial<Pendiente>) => setPendientes(pendientes.map((q, j) => (j === i ? { ...q, ...x } : q)));
        return (
          <div key={i} className="boceto-subir">
            <div className="ellipsis" title={p.file.name}><Icon name="note" size={14} /> {p.file.name}</div>
            {productos
              ? <Select className="input sm" value={p.producto} aria-label="Producto" disabled={subiendo} onChange={(e) => { const q = productos.find((x) => x.key === e.target.value); set({ producto: q?.key ?? '', productoNombre: q?.nombre ?? '' }); }}>
                  <option value="">Sin producto (lo elegís después)</option>
                  {productos.map((q) => <option key={q.key} value={q.key}>{q.nombre}</option>)}
                </Select>
              : <input className="input sm" placeholder="Producto (ej. Abanico Standard)" value={p.productoNombre} disabled={subiendo} onChange={(e) => set({ productoNombre: e.target.value, producto: e.target.value })} />}
            <Select className="input sm" value={p.tipo} aria-label="Tipo" disabled={subiendo} onChange={(e) => set({ tipo: e.target.value as Pendiente['tipo'] })}>
              <option value="tecnico">Técnico (final, con medidas)</option>
              <option value="referencia">Referencia (foto o boceto rápido)</option>
            </Select>
          </div>
        );
      })}
    </Modal>
  );
  return { elegir, cuadro, subiendo, progreso };
}

// Botón «Subir bocetos» (elige archivos) y zona para soltarlos encima (todo el recuadro).
export function SoltarBocetos({ onArchivos, children, className, aviso = 'Soltá los bocetos acá' }: { onArchivos: (f: File[]) => void; children: ReactNode; className?: string; aviso?: string }) {
  const [encima, setEncima] = useState(false);
  const tieneArchivos = (e: React.DragEvent) => [...e.dataTransfer.types].includes('Files');
  return (
    <div className={`${className ?? ''}${encima ? ' soltar-encima' : ''}`}
      onDragOver={(e) => { if (!tieneArchivos(e)) return; e.preventDefault(); setEncima(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setEncima(false); }}
      onDrop={(e) => { if (!tieneArchivos(e)) return; e.preventDefault(); setEncima(false); onArchivos([...e.dataTransfer.files]); }}>
      {children}
      {encima && <div className="soltar-aviso">{aviso}</div>}
    </div>
  );
}

export function BotonArchivos({ children, disparador, onArchivos, multiple = true, className = 'btn sm', title, accept = 'application/pdf,image/*', disabled }: {
  // El input queda montado aunque se cierre el menú que lo abrió.
  disparador?: (elegir: () => void) => ReactNode;
  children: ReactNode; onArchivos: (f: File[]) => void; multiple?: boolean; className?: string; title?: string; accept?: string; disabled?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      {disparador && !disabled ? disparador(() => ref.current?.click())
        : <button type="button" className={className} title={title} disabled={disabled} onClick={() => ref.current?.click()}>{children}</button>}
      <input ref={ref} type="file" hidden multiple={multiple} accept={accept}
        onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; if (f.length) onArchivos(f); }} />
    </>
  );
}

// ---------- Mostrar ----------

// El PDF dibujado con pdf.js (se ve igual en todos los navegadores, también en el celular): hasta 6 páginas, al ancho del visor.
// También lo usa la conversación del pedido (archivos PDF en los mensajes), con sus textos.
export function VistaPdf({ url, paginas = 6, cargando = 'Cargando el boceto…', ayuda = 'Descargalo o abrilo en Drive.' }: { url: string; paginas?: number; cargando?: string; ayuda?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
        const res = await fetch(url, { credentials: 'same-origin' });
        if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `Error ${res.status}`);
        const doc = await pdfjs.getDocument({ data: new Uint8Array(await res.arrayBuffer()) }).promise;
        const caja = ref.current;
        if (!caja || !vivo) return;
        caja.innerHTML = '';
        for (let n = 1; n <= Math.min(doc.numPages, paginas) && vivo; n++) {
          const page = await doc.getPage(n);
          const base = page.getViewport({ scale: 1 });
          const escala = Math.min(2.5, ((caja.clientWidth || 700) - 24) / base.width) * (window.devicePixelRatio || 1);
          const vp = page.getViewport({ scale: escala });
          const canvas = document.createElement('canvas');
          canvas.width = vp.width; canvas.height = vp.height;
          canvas.style.width = `${vp.width / (window.devicePixelRatio || 1)}px`;
          caja.appendChild(canvas);
          await page.render({ canvasContext: canvas.getContext('2d')!, viewport: vp }).promise;
        }
        await doc.destroy();
      } catch (e) { if (vivo) setError((e as Error).message); }
    })();
    return () => { vivo = false; };
  }, [url]);
  return error ? <div className="muted small" style={{ padding: 16 }}>No se pudo mostrar el PDF: {error}. {ayuda}</div>
    : <div ref={ref} className="boceto-paginas"><span className="muted small"><Cargando chico texto={cargando} /></span></div>;
}

// Las fichitas de los bocetos de un producto: versión, tipo y estado; un clic abre el visor.
export function BocetoChips({ lista, onAbrir }: { lista: Boceto[]; onAbrir: (b: Boceto) => void }) {
  if (!lista.length) return null;
  return (
    <div className="boceto-chips">
      {lista.map((b) => (
        <button key={b.id} type="button" className={`boceto-chip${estadoArchivo(b) === 'aprobado' ? ' ok' : ''}`} onClick={() => onAbrir(b)}
          title={`${b.nombre} · ${TIPO_LABEL[b.tipo]} · ${nombreEstado(b)}${b.clickup_at ? ' · adjunto en ClickUp' : ''}${b.nota ? ` · ${b.nota}` : ''}`}>
          <span className="boceto-ext">{esPdf(b) ? 'PDF' : 'IMG'}</span>
          v{b.version} · {TIPO_LABEL[b.tipo]}
          {estadoArchivo(b) === 'aprobado' ? <Icon name="check" size={12} /> : <span className="boceto-pend" aria-label={nombreEstado(b)} />}
        </button>
      ))}
    </div>
  );
}

// Los casilleros «Logo» y «Boceto» de cada producto del pedido (23/12/2026), los dos iguales y siempre a la vista: vacío y punteado si
// falta; con la miniatura, un check y su estado si ya está. Todo lo que se puede hacer va en el menú del casillero.
export function Casilla({ titulo, mini, estado, revisar }: { titulo: string; mini?: ReactNode; estado?: string; revisar?: boolean }) {
  return <>
    <span className="producto-casillero-mini">{mini ?? <Icon name="plus" size={16} />}
      {mini && <span className="producto-casillero-marca"><Icon name={revisar ? 'alert' : 'check'} size={10} /></span>}</span>
    <span className="producto-casillero-texto"><b>{titulo}</b><span>{estado ?? 'Agregar'}</span></span>
  </>;
}
// Sin permiso para cargar: dice que falta, sin invitar a agregarlo.
export function CasillaVacia({ titulo }: { titulo: string }) {
  return <span className="producto-casillero nada"><span className="producto-casillero-texto"><b>{titulo}</b><span>Sin cargar</span></span></span>;
}

// El producto que se entrega liso (sinLogo.ts): ocupa el lugar de «Logo» y «Boceto». `onLleva`: sacarle la marca.
export function CasillaSinLogo({ nombre, onLleva }: { nombre: string; onLleva?: () => void }) {
  const dentro = <><span className="producto-casillero-mini"><Icon name="box" size={18} /></span>
    <span className="producto-casillero-texto"><b>Va sin logo</b><span>Se entrega liso, no lleva boceto</span></span></>;
  if (!onLleva) return <span className="producto-casillero sin-logo">{dentro}</span>;
  return <MenuMas label={`${nombre} va sin logo`} ancho={230} items={[{ label: 'Ahora lleva logo', icon: 'edit', title: 'Vuelve a pedir el logo y el boceto', onClick: onLleva }]} boton={{ className: 'producto-casillero sin-logo', title: `${nombre} va sin logo`, contenido: dentro }} />;
}

export function BocetoMini({ b }: { b: Pick<Boceto, 'id' | 'nombre' | 'mime'> }) {
  const ref = useRef<HTMLSpanElement>(null);
  const hoja = usePrimeraHoja(esPdf(b) ? urlArchivo(b) : null, ref);
  const [rota, setRota] = useState<number | null>(null);
  const src = esPdf(b) ? hoja : rota === b.id ? null : urlArchivo(b);
  return <span ref={ref} className="logo-mini">{src ? <img src={src} alt="" loading="lazy" onError={() => setRota(b.id)} />
    : <span className="logo-ext">{esPdf(b) ? 'PDF' : 'IMG'}</span>}</span>;
}

// El Boceteador abre los técnicos en PDF; una foto o una referencia, no.
const seModifica = (b: Boceto) => esPdf(b) && b.tipo === 'tecnico';

// El menú trae cada versión (el visor deja aprobar, cambiar o quitar), modificar la última en el Boceteador, bajarla, hacer uno en el Boceteador para ese producto
// y subir otro.
export function BotonBocetoProducto({ nombre, lista, talles, puede, motivo, subiendo, onVer, onModificar, onNuevo, onArchivos, onCliente }: {
  nombre: string; lista: Boceto[]; talles?: boolean; puede: boolean; motivo?: string; subiendo: boolean;
  onVer: (b: Boceto) => void; onModificar?: (b: Boceto) => void; onNuevo?: () => void; onArchivos: (f: File[]) => void;
  onCliente?: (b: Boceto, ver: 'mandar' | 'respuesta') => void;
}) {
  const ultimo = ultimoBoceto(lista);
  if (!ultimo && !puede) return motivo ? <button type="button" className="producto-casillero" disabled title={motivo} aria-label={`Boceto de ${nombre}. ${motivo}`}><Casilla titulo="Boceto" /></button>
    : <CasillaVacia titulo="Boceto" />;
  const mal = !!ultimo && estadoArchivo(ultimo) !== 'aprobado', estado = ultimo ? nombreEstado(ultimo) : '';
  const texto = ultimo ? `Boceto de ${nombre}: v${ultimo.version} · ${TIPO_LABEL[ultimo.tipo]} · ${estado.toLowerCase()}${ultimo.cliente === 'cambios' && ultimo.cliente_dijo ? `: ${ultimo.cliente_dijo}` : ''}` : `Agregar boceto a ${nombre}`;
  const versiones = [...lista].sort((a, b) => b.id - a.id).map((b): AccionMas => ({
    label: `Ver v${b.version} · ${TIPO_LABEL[b.tipo]}${estadoArchivo(b) === 'aprobado' ? '' : ` · ${nombreEstado(b).toLowerCase()}`}`, icon: 'eye',
    title: [b.nombre, b.nota, puede && 'Desde ahí se aprueba, se cambia o se quita'].filter(Boolean).join(' · '), onClick: () => onVer(b),
  }));
  const contenido = <Casilla titulo="Boceto" mini={ultimo && <BocetoMini b={ultimo} />} revisar={mal} estado={estado || undefined} />;
  const clase = `producto-casillero${mal ? ' revisar' : ultimo ? ' esta' : ''}`;
  const menu = (elegir?: () => void) => (
    <MenuMas label={texto} ancho={260} items={[...versiones,
      ...(puede && onModificar && ultimo && seModifica(ultimo) ? [{ label: 'Modificar boceto', icon: 'edit', title: `Abrir la v${ultimo.version} en el Boceteador para cambiarle algo: queda una versión nueva`, onClick: () => onModificar(ultimo) }] : []),
      ...(onCliente && ultimo ? [{ label: ultimo.cliente === 'espera' ? 'Qué contestó el cliente' : 'Mandar al cliente', icon: 'email', onClick: () => onCliente(ultimo, ultimo.cliente === 'espera' ? 'respuesta' : 'mandar') }] : []),
      ...(ultimo ? [{ label: 'Descargar', icon: 'download', title: ultimo.nombre, onClick: () => bajarArchivo(urlArchivo(ultimo, true), ultimo.nombre) }] : []),
      ...(puede && onNuevo ? [{ label: 'Nuevo boceto', icon: 'boceto', title: `Hacerlo en el Boceteador, con ${nombre} ya elegido`, onClick: onNuevo }] : []),
      ...(puede && elegir ? [{ label: ultimo ? 'Subir otro' : 'Subir boceto', icon: 'upload', title: `PDF o foto${talles ? ', vale para todos sus talles' : ''}`, onClick: elegir }] : []),
    ]} boton={{ className: clase, title: texto, contenido }} />
  );
  if (!puede) return menu();
  return <BotonArchivos className={clase} multiple={false} disabled={subiendo} title="Esperá a que termine de subir el boceto anterior" onArchivos={onArchivos} disparador={menu}>
    {contenido}</BotonArchivos>;
}

// El boceto grande, con lo que se puede hacer: aprobar, cambiar tipo o producto, abrir en Drive, descargar, quitar.
// Recién subidos (`subidos`): se abre solo con el primero para revisarlo y, si fueron varios, se pasa al siguiente con ‹ ›.
export function BocetoVisor({ b, productos, esPedido, onClose, onCambio, logos, subidos, onIr, onBoceteador }: {
  b: Boceto; productos?: ProductoRef[]; esPedido: boolean; onClose: () => void; onCambio: () => void;
  logos?: { type: ObjectType; recordId: number; res: LogosRes | null | undefined; onCambio: () => void };
  subidos?: Boceto[]; onIr?: (b: Boceto) => void;
  onBoceteador?: (b: Boceto) => void;   // abrirlo en el Boceteador para cambiarle algo (queda una versión nueva)
}) {
  const editable = usePuedeBocetear();
  const i = subidos ? subidos.findIndex((y) => y.id === b.id) : -1;
  const toast = useToast();
  const [x, setX] = useState(b);
  const [guardando, setGuardando] = useState(false);
  const cambiar = async (cambios: Partial<Boceto>, aviso: string) => {
    setGuardando(true);
    try { setX(await http<Boceto>('PATCH', `/bocetos/${b.id}`, cambios)); toast(aviso); onCambio(); } catch (e) { toast((e as Error).message, true); }
    setGuardando(false);
  };
  const quitar = async () => {
    if (!confirm('¿Quitar este boceto? El archivo queda en Drive.')) return;
    try { await http('DELETE', `/bocetos/${b.id}`); toast('Boceto quitado'); onCambio(); onClose(); } catch (e) { toast((e as Error).message, true); }
  };
  return (
    <Modal wide title={`${x.producto_nombre || 'Boceto'} · v${x.version}`} onClose={onClose} footer={<>
      {editable && <button className="btn ghost danger" onClick={quitar}>Quitar</button>}
      <span className="grow" />
      {x.drive_link && <a className="btn" href={x.drive_link} target="_blank" rel="noreferrer"><Icon name="external" size={14} />Abrir en Drive</a>}
      {onBoceteador && seModifica(x) && <button className="btn" onClick={() => onBoceteador(x)} title="Abrirlo en el Boceteador para cambiarle algo: queda una versión nueva"><Icon name="edit" size={14} />Modificar</button>}
      <a className="btn" href={urlArchivo(x, true)}><Icon name="download" size={14} />Descargar</a>
      {editable && x.estado === 'aprobado' && estadoArchivo(x) !== 'aprobado' && <button className="btn" disabled={guardando} onClick={() => cambiar({ estado: 'aprobado' }, 'Aprobado')} title="Si ya sabés que está bien: deja de esperar al cliente"><Icon name="check" size={14} />Aprobar</button>}
      {editable && (x.estado === 'aprobado'
        ? <button className="btn" disabled={guardando} onClick={() => cambiar({ estado: 'para_aprobar' }, 'Quedó «Para aprobar»')} title="Si está mal y hay que corregirlo">Pasar a «Para aprobar»</button>
        : <button className="btn primary" disabled={guardando} onClick={() => cambiar({ estado: 'aprobado' }, esPedido ? 'Aprobado: se adjunta en ClickUp al artículo' : 'Aprobado')}><Icon name="check" size={14} />Aprobar</button>)}
    </>}>
      <div className="boceto-visor">
        <div className="boceto-vista">
          {esPdf(x) ? <VistaPdf url={urlArchivo(x)} /> : <img src={urlArchivo(x)} alt={x.nombre} />}
        </div>
        <div className="boceto-datos">
          {i >= 0 && (
            <div className="boceto-recien">
              <b>{subidos!.length > 1 ? `Recién subido (${i + 1} de ${subidos!.length})` : 'Recién subido'}</b>
              <span>{x.cliente === 'mandar' ? 'Es una versión nueva: falta mandársela al cliente.' : x.estado === 'aprobado' ? 'Quedó aprobado. Revisá que esté bien.' : 'Está para aprobar.'}</span>
              {subidos!.length > 1 && onIr && (
                <div className="row" style={{ gap: 6 }}>
                  <button className="btn sm" disabled={i === 0} onClick={() => onIr(subidos![i - 1])} aria-label="Boceto anterior">‹ Anterior</button>
                  <button className="btn sm" disabled={i === subidos!.length - 1} onClick={() => onIr(subidos![i + 1])} aria-label="Boceto siguiente">Siguiente ›</button>
                </div>
              )}
            </div>
          )}
          <div className="eyebrow">Archivo</div>
          <div className="small" style={{ overflowWrap: 'anywhere' }}>{x.nombre}</div>
          <div className="small muted">Subido el {fmtDate(x.created_at)}</div>
          {x.nota && <div className="boceteador-aviso small">{x.nota}</div>}
          <label className="field">Producto
            {productos
              ? <Select className="input sm" disabled={!editable} value={x.producto ?? ''} onChange={(e) => { const p = productos.find((q) => q.key === e.target.value); cambiar({ producto: p?.key ?? null, producto_nombre: p?.nombre ?? null }, 'Producto cambiado'); }}>
                  <option value="">Sin producto</option>
                  {productos.map((p) => <option key={p.key} value={p.key}>{p.nombre}</option>)}
                </Select>
              : <input className="input sm" disabled={!editable} defaultValue={x.producto_nombre ?? ''} title="Se guarda al salir del campo o con Enter; Esc deshace"
                onKeyDown={teclasAlSalir(x.producto_nombre ?? '')} onBlur={(e) => e.target.value !== (x.producto_nombre ?? '') && cambiar({ producto: e.target.value, producto_nombre: e.target.value }, 'Producto cambiado')} />}
          </label>
          <label className="field">Tipo
            <Select className="input sm" disabled={!editable} value={x.tipo} onChange={(e) => cambiar({ tipo: e.target.value as Boceto['tipo'] }, 'Tipo cambiado')}>
              <option value="tecnico">Técnico (final, con medidas)</option>
              <option value="referencia">Referencia (foto o boceto rápido)</option>
            </Select>
          </label>
          {logos && (
            <div className="field">Logo
              {x.producto || x.producto_nombre
                ? <span><LogoProducto type={logos.type} recordId={logos.recordId} producto={(x.producto || x.producto_nombre)!} productoNombre={(x.producto_nombre || x.producto)!} res={logos.res} onCambio={logos.onCambio} /></span>
                : <span className="small muted">Elegí el producto para elegir su logo.</span>}
            </div>
          )}
          <div className="field">Estado
            <span><span className={`tag ${estadoArchivo(x) === 'aprobado' ? 'ok' : 'warn'}`}>{nombreEstado(x)}</span></span>
            {x.cliente === 'cambios' && x.cliente_dijo && <span className="small">El cliente pidió: {x.cliente_dijo}</span>}
          </div>
          {esPedido && (
            <div className="small muted">
              {x.clickup_at ? <>Adjunto en ClickUp el {fmtDate(x.clickup_at)}.</>
                : x.estado === 'aprobado' ? 'Se está adjuntando en ClickUp al artículo de este producto.'
                : 'Al aprobarlo, se adjunta solo en ClickUp, en la subtarea del artículo, junto con el logo original.'}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

// ---------- Mandárselos al cliente (BocetosCliente.tsx) ----------

export type AbrirCliente = Pick<PropsBocetosCliente, 'ver' | 'soloBoceto'>;
const Ventana = lazy(importarConRecarga(() => import('./BocetosCliente')));
export const VentanaCliente = (p: PropsBocetosCliente) => <Suspense fallback={null}><Ventana {...p} /></Suspense>;

// Los mandan las comerciales, su back office y los administradores (puedeMandarAlCliente de bocetosCliente.ts); de quién es el
// pedido lo controla el servidor.
export function usePuedeMandarCliente() {
  const { meta } = useMeta();
  if (soloMira(meta) || tienePerfil(meta.me, 'marketing') || tienePerfil(meta.me, 'deposito')) return false;
  return meta.me.role === 'admin' || ladoComercial(meta.me);
}

// Arriba de los productos: mandarlos o, si hay alguno esperando, anotar qué contestó. `ultimos`: el que vale de cada producto.
export function FilaCliente({ ultimos, onAbrir }: { ultimos: Boceto[]; onAbrir: (x: AbrirCliente) => void }) {
  const puede = usePuedeMandarCliente();
  if (!puede || !ultimos.length) return null;
  const n = (c: Boceto['cliente']) => ultimos.filter((b) => b.cliente === c).length, espera = n('espera'), mandar = n('mandar');
  const texto = espera ? `${espera} ${espera === 1 ? 'boceto esperando' : 'bocetos esperando'} al cliente` : mandar ? (mandar === 1 ? 'Falta mandarle la versión nueva' : `Falta mandarle ${mandar} versiones nuevas`)
    : n('cambios') ? 'El cliente pidió cambios' : n('aprobado') === ultimos.length ? 'El cliente aprobó todo' : 'Que los apruebe el cliente';
  return <div className="assoc-item bc-fila"><span>{texto}</span>
    {ultimos.some((b) => b.cliente) && <button type="button" className="btn sm" onClick={() => onAbrir({ ver: 'respuesta' })}>Qué contestó</button>}
    <button type="button" className="btn sm" onClick={() => onAbrir({ ver: 'mandar' })}><Icon name="email" size={14} />Mandar al cliente</button></div>;
}

// ---------- En el negocio ----------

// Bocetos del negocio (antes de que exista el pedido): se suben con el nombre del producto; cuando llega el pedido, se
// usan desde la ficha del pedido.
export function BocetosNegocioCard({ dealId, empresas = '' }: { dealId: number; empresas?: string }) {
  const res = useBocetos('deal', dealId);
  const [ver, setVer] = useState<Boceto | null>(null);
  const [subidos, setSubidos] = useState<Boceto[] | undefined>();
  const abrir = (b: Boceto | null, recien?: Boceto[]) => { setSubidos(recien); setVer(b); };
  const sub = useSubirBocetos('deal', dealId, null, (s) => { res.reload(); abrir(s[0], s); });
  const lg = useLogos('deal', dealId, empresas);
  const logos = { type: 'deal' as const, recordId: dealId, res: lg.data, onCambio: () => lg.reload() };
  const lista = res.data?.bocetos ?? [];
  const puedeBocetear = usePuedeBocetear() && !!res.data?.configurado;
  const [boceteador, setBoceteador] = useState<AbrirBoceteador | null>(null);
  useBoceteadorDeLink(`/deals/${dealId}`, puedeBocetear, setBoceteador);
  const [cliente, setCliente] = useState<AbrirCliente | null>(null);
  const grupos = new Map<string, Boceto[]>();
  for (const b of lista) { const k = b.producto_nombre || 'Sin producto'; grupos.set(k, [...(grupos.get(k) ?? []), b]); }
  return (
    <SoltarBocetos className="panel assoc-card soltar" onArchivos={sub.elegir}>
      <div className="panel-head">
        <h3>Bocetos <span className="muted small">({lista.length})</span></h3>
        <span className="row" style={{ gap: 6 }}>
          {puedeBocetear && <button type="button" className="btn sm" onClick={() => setBoceteador({})} title="Hacer un boceto con el Boceteador, sin salir del Hub"><Icon name="boceto" size={14} />Nuevo boceto</button>}
          {res.data?.configurado && <BotonArchivos onArchivos={sub.elegir} disabled={sub.subiendo} title="Subir bocetos (PDF o fotos); también podés soltarlos encima"><Icon name="upload" size={14} />{sub.subiendo ? 'Subiendo…' : 'Subir'}</BotonArchivos>}
        </span>
      </div>
      {sub.progreso && !sub.cuadro && <div className="panel-body" style={{ paddingTop: 0 }}><AvisoSubida p={sub.progreso} /></div>}
      {res.data && !res.data.configurado && <div className="panel-body small muted">Para subir bocetos falta elegir la carpeta de Drive (Configuración → Integraciones).</div>}
      <FilaCliente ultimos={[...grupos.values()].map((l) => ultimoBoceto(l)!)} onAbrir={setCliente} />
      {[...grupos].map(([k, l]) => (
        <div key={k} className="assoc-item" style={{ flexDirection: 'column', gap: 4 }}>
          <div className="product-name">{k}</div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <BocetoChips lista={l} onAbrir={(b) => abrir(b)} />
            {(l[0].producto || l[0].producto_nombre) && <LogoProducto {...logos} producto={(l[0].producto || l[0].producto_nombre)!} productoNombre={k} />}
          </div>
        </div>
      ))}
      {res.data?.configurado && !lista.length && !sub.progreso && <div className="panel-body small muted">Arrastrá acá los PDF o las fotos de referencia. Cuando llegue el pedido, los usás desde su ficha.</div>}
      {sub.cuadro}
      {ver && <BocetoVisor key={ver.id} b={ver} esPedido={false} subidos={subidos} onIr={(b) => setVer(lista.find((y) => y.id === b.id) ?? b)}
        onClose={() => abrir(null)} onCambio={() => res.reload()} logos={logos}
        onBoceteador={puedeBocetear ? (b) => { abrir(null); setBoceteador({ repetir: `boceto:${b.id}`, entero: true, producto: b.producto_nombre ?? undefined }); } : undefined} />}
      {cliente && <VentanaCliente type="deal" recordId={dealId} {...cliente} onCerrar={() => setCliente(null)} onCambio={() => res.reload()} />}
      {boceteador && <Boceteador type="deal" recordId={dealId} {...boceteador} onClose={() => setBoceteador(null)} onGuardado={(b) => { setBoceteador(null); res.reload(); abrir(b, [b]); }} />}
    </SoltarBocetos>
  );
}
