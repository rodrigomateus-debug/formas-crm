import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { http, useAsync, useMeta, useToast, fmtDate, Icon, type ObjectType, cabecerasVerComo } from '../lib';
import { contarEnvio } from '../sinGuardar';
import { Modal, teclasAlSalir } from '../components';
import { MenuMas } from '../MenuMas';
import { bajarArchivo, usePrimeraHoja } from '../miniatura';
import { Select } from '../Select';
import { MarcaNombre, type Marca } from './MarcaNombre';
import { BotonArchivos, Casilla, CasillaVacia, SoltarBocetos, VistaPdf } from './Bocetos';

// Logos del cliente (pedido de Rodrigo del 13/11/2026): el original «en curvas» (AI, EPS, CDR, SVG, PDF…) se guarda una vez
// en la empresa (Drive: <empresa>/Logos) y en cada producto del pedido o negocio (y en su boceto) se elige cuál va; sin
// elegir, ninguno: se sugieren los de la empresa (Ro, 21/12/2026). Subir uno nuevo desde un producto lo deja elegido ahí y guardado entre los de la empresa. Al
// subirlo se revisa si los textos están en curvas (los PDF y los AI compatibles, acá con pdf.js; el resto, en el servidor).

export type Curvas = 'ok' | 'textos' | 'sin_verificar' | 'no_vectorial';
export interface Logo {
  id: number; company_id: number; etiqueta: string | null; nombre: string; formato: string; mime: string | null; size: number | null;
  vectorial: number; vista: 'pdf' | 'svg' | 'imagen' | null; curvas: Curvas; principal: number; drive_id: string; drive_link: string | null; created_at: string;
  marca_id: number | null; de_empresa?: string | null;   // de qué marca es (Marcas.tsx) y, si es de otra empresa del grupo, de cuál
}
export interface LogosRes { marcas: Marca[]; sugerido_id: number | null; company_id: number | null; empresa: string | null; logos: Logo[]; elegidos: Array<{ producto: string; logo_id: number }>; configurado: boolean }

export const ACEPTA_LOGOS = '.ai,.eps,.cdr,.svg,.pdf,.psd,.png,.jpg,.jpeg,.webp,.tif,.tiff,application/pdf,image/svg+xml,image/png,image/jpeg,image/webp';
const urlLogo = (l: Logo, descargar = false) => `/api/logos/${l.id}/archivo${descargar ? '?descargar=1' : ''}`;
const tamano = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB`);
export const nombreLogo = (l: Logo) => l.etiqueta || l.nombre.replace(/\.[a-z0-9]+$/i, '');

export const CURVAS: Record<Curvas, { label: string; cls: string; ayuda: string }> = {
  ok: { label: 'En curvas', cls: 'ok', ayuda: 'Vectorial y sin textos sueltos: listo para producción.' },
  textos: { label: 'Textos sin curvas', cls: 'bad', ayuda: 'Tiene textos con tipografía: si el taller no la tiene, sale distinto. Pedí el archivo con los textos convertidos a curvas.' },
  sin_verificar: { label: 'Sin verificar', cls: 'info', ayuda: 'Es vectorial, pero en este formato el CRM no puede revisar si los textos están en curvas. Abrilo y fijate.' },
  no_vectorial: { label: 'No vectorial', cls: 'warn', ayuda: 'Es una imagen (PNG, JPG, PSD…): sirve de referencia, pero para producir hace falta el vectorial.' },
};

// `empresas`: las empresas asociadas al pedido o negocio (sus ids). Si cambian (se asocia o se crea la empresa desde la vista
// previa), los logos se vuelven a pedir: antes quedaba «no tiene empresa» hasta cerrar y abrir (aviso de Rodrigo del 13/11/2026).
export function useLogos(type: ObjectType, id: number, empresas = '') {
  return useAsync(() => http<LogosRes>('GET', `/records/${type}/${id}/logos`), [type, id, empresas]);
}

// El que se sugiere: el de la marca que nombra el pedido o negocio o, si no, el principal de la empresa (logos.ts). No se aplica solo.
export const sugeridoDe = (res: LogosRes | null | undefined) => res?.logos.find((l) => l.id === res.sugerido_id) ?? null;
// El logo elegido de un producto y, si no hay, el que se sugiere.
export function logoDe(res: LogosRes | null | undefined, producto: string | null) {
  if (!res) return { logo: null as Logo | null, sugerido: null as Logo | null };
  const id = producto ? res.elegidos.find((e) => e.producto === producto)?.logo_id : undefined;
  const logo = id ? res.logos.find((l) => l.id === id) ?? null : null;
  return { logo, sugerido: logo ? null : sugeridoDe(res) };
}
// Los logos en el orden de la pantalla: los generales y después los de cada marca. Sin marcas, un solo grupo sin título.
export function porMarca(logos: Logo[], marcas: Marca[] = []) {
  const suyos = new Map(marcas.map((m) => [m.id, logos.filter((l) => l.marca_id === m.id)]));
  const generales = logos.filter((l) => l.marca_id == null || !suyos.has(l.marca_id));
  return [{ marca: null as Marca | null, logos: generales }, ...marcas.map((m) => ({ marca: m as Marca | null, logos: suyos.get(m.id)! }))].filter((g) => g.logos.length);
}
const TituloMarca = ({ marca }: { marca: Marca | null }) => <div className="logos-marca">{marca ? <MarcaNombre marca={marca} /> : 'Generales'}</div>;

// ---------- Subir ----------

// En los PDF (y los AI guardados compatibles con PDF), si hay textos: pdf.js lee el texto de las primeras páginas; si no
// encuentra nada, los textos están en curvas.
export async function curvasPdf(file: File): Promise<Curvas | null> {
  const cabeza = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
  if (!String.fromCharCode(...cabeza).includes('%PDF-')) return null;
  try {
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    let textos = false;
    for (let n = 1; n <= Math.min(doc.numPages, 5) && !textos; n++) {
      const tc = await (await doc.getPage(n)).getTextContent();
      textos = tc.items.some((i) => 'str' in i && i.str.trim() !== '');
    }
    await doc.destroy();
    return textos ? 'textos' : 'ok';
  } catch { return null; }
}

export async function subirLogo(type: ObjectType, recordId: number, file: File, extra: { etiqueta?: string; producto?: string; productoNombre?: string; marcaId?: number } = {}) {
  const fd = new FormData();
  fd.append('archivo', file);
  const c = await curvasPdf(file);
  if (c) fd.append('curvas', c);
  if (extra.etiqueta) fd.append('etiqueta', extra.etiqueta);
  if (extra.marcaId) fd.append('marca_id', String(extra.marcaId));
  if (extra.producto) fd.append('producto', extra.producto);
  if (extra.productoNombre) fd.append('producto_nombre', extra.productoNombre);
  const res = await contarEnvio(fetch(`/api/records/${type}/${recordId}/logos`, { method: 'POST', body: fd, credentials: 'same-origin', headers: cabecerasVerComo() }));
  const data = (await res.json().catch(() => null)) as (Logo & { error?: string }) | null;
  if (!res.ok) throw new Error(data?.error ?? `Error ${res.status}`);
  return data as Logo;
}

// ---------- Mostrar ----------

export function EstadoCurvas({ curvas, corto }: { curvas: Curvas; corto?: boolean }) {
  const c = CURVAS[curvas];
  return <span className={`tag ${c.cls}${corto ? ' logo-tag' : ''}`} title={c.ayuda}>{c.label}</span>;
}

// La miniatura: la imagen o el SVG tal cual; el PDF (o el AI), su primera página dibujada con pdf.js; lo demás, el formato.
export function LogoMini({ logo, grande }: { logo: Logo; grande?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const hoja = usePrimeraHoja(logo.vista === 'pdf' ? urlLogo(logo) : null, ref);
  const [rota, setRota] = useState<number | null>(null);
  const src = logo.vista === 'pdf' ? hoja : logo.vista && rota !== logo.id ? urlLogo(logo) : null;
  return (
    <span ref={ref} className={`logo-mini${grande ? ' grande' : ''}`}>
      {src ? <img src={src} alt="" loading="lazy" onError={() => setRota(logo.id)} /> : <span className="logo-ext">{logo.formato.toUpperCase()}</span>}
    </span>
  );
}

// La tarjeta de un logo en la pestaña «Marcas».
export function TarjetaLogo({ logo, onClick }: { logo: Logo; onClick: () => void }) {
  return (
    <div className="logo-op"><button type="button" className="logo-op-btn" onClick={onClick}>
      <LogoMini logo={logo} grande />
      <span className="logo-op-nombre ellipsis" title={logo.principal ? 'El principal: se sugiere primero' : undefined}>{nombreLogo(logo)}{logo.principal ? <Icon name="star" size={12} /> : null}</span>
      <span className="row" style={{ gap: 4, justifyContent: 'center' }}><span className="small muted">{logo.formato.toUpperCase()}</span><EstadoCurvas curvas={logo.curvas} corto /></span>
      {logo.de_empresa && <span className="small muted ellipsis">de {logo.de_empresa}</span>}
    </button></div>
  );
}

// El logo grande: verlo, ponerle nombre, decir de qué marca es, hacerlo principal, descargarlo, abrirlo en Drive o quitarlo.
export function LogoVisor({ logo, marcas = [], onClose, onCambio, puedeEditar, onImagen }: { logo: Logo; marcas?: Marca[]; onImagen?: (m: Marca, l: Logo) => void; onClose: () => void; onCambio: () => void; puedeEditar: boolean }) {
  const toast = useToast();
  const [x, setX] = useState(logo);
  const cambiar = async (cambios: { etiqueta?: string | null; principal?: boolean; marca_id?: number | null }, aviso: string) => {
    try { setX(await http<Logo>('PATCH', `/logos/${x.id}`, cambios)); toast(aviso); onCambio(); } catch (e) { toast((e as Error).message, true); }
  };
  const marca = marcas.find((m) => m.id === x.marca_id);
  const quitar = async () => {
    if (!confirm('¿Quitar este logo? Deja de ofrecerse en los productos (el archivo queda en Drive).')) return;
    try { await http('DELETE', `/logos/${x.id}`); toast('Logo quitado'); onCambio(); onClose(); } catch (e) { toast((e as Error).message, true); }
  };
  return createPortal(
    <Modal wide title={nombreLogo(x)} onClose={onClose} footer={<>
      {puedeEditar && <button className="btn ghost danger" onClick={quitar}>Quitar</button>}
      <span className="grow" />
      {x.drive_link && <a className="btn" href={x.drive_link} target="_blank" rel="noreferrer"><Icon name="external" size={14} />Abrir en Drive</a>}
      <a className="btn primary" href={urlLogo(x, true)}><Icon name="download" size={14} />Descargar {x.formato.toUpperCase()}</a>
    </>}>
      <div className="boceto-visor">
        <div className="boceto-vista logo-vista">
          {x.vista === 'pdf' ? <VistaPdf url={urlLogo(x)} paginas={3} cargando="Cargando el logo…" ayuda="Descargalo para verlo." />
            : x.vista ? <img src={urlLogo(x)} alt={x.nombre} />
            : <div className="logo-sin-vista"><span className="logo-ext grande">{x.formato.toUpperCase()}</span>
                <span className="small muted">Los {x.formato.toUpperCase()} no se pueden ver en el navegador: descargalo para abrirlo{x.formato === 'cdr' ? ' con CorelDRAW' : x.formato === 'ai' ? ' con Illustrator' : ''}.</span></div>}
        </div>
        <div className="boceto-datos">
          <label className="field">Nombre
            <input className="input sm" defaultValue={x.etiqueta ?? ''} placeholder="Ej. Color, Negativo, Isotipo" disabled={!puedeEditar}
              title="Se guarda al salir del campo o con Enter; Esc deshace" onKeyDown={teclasAlSalir(x.etiqueta ?? '')}
              onBlur={(e) => e.target.value !== (x.etiqueta ?? '') && cambiar({ etiqueta: e.target.value }, 'Nombre guardado')} />
          </label>
          {(!!marcas.length) && <label className="field">Marca
            <Select className="input sm" value={marca ? x.marca_id! : ''} disabled={!puedeEditar} onChange={(e) => void cambiar({ marca_id: e.target.value ? Number(e.target.value) : null }, 'Marca guardada')}>
              <option value="">General de la empresa</option>{marcas.map((m) => <option key={m.id} value={m.id}>{m.nombre}</option>)}</Select>
          </label>}
          <div className="field">Curvas <span><EstadoCurvas curvas={x.curvas} /></span></div>
          <div className="small muted">{CURVAS[x.curvas].ayuda}</div>
          <div className="eyebrow">Archivo</div>
          <div className="small" style={{ overflowWrap: 'anywhere' }}>{x.nombre}</div>
          <div className="small muted">{x.formato.toUpperCase()}{x.size ? ` · ${tamano(x.size)}` : ''} · subido el {fmtDate(x.created_at)}</div>
          {x.principal
            ? <div className="small"><Icon name="star" size={14} /> Es el principal{marca ? ` de ${marca.nombre}` : ''}: se sugiere primero en los pedidos y negocios.</div>
            : puedeEditar && <button className="btn sm" onClick={() => cambiar({ principal: true }, 'Ahora es el principal')}><Icon name="star" size={14} />Hacerlo principal</button>}
          {onImagen && marca && x.vista === 'imagen' && <button className="btn sm" onClick={() => onImagen(marca, x)}><Icon name="eye" size={14} />Mostrarlo en lugar del nombre</button>}
        </div>
      </div>
    </Modal>, document.body);
}

// ---------- En la empresa ----------

// «Logos» en la ficha de la empresa: todas las versiones, el principal primero; se suben con el botón o soltándolos.
export function LogosCard({ companyId }: { companyId: number }) {
  const { meta } = useMeta();
  const toast = useToast();
  const res = useLogos('company', companyId);
  const [ver, setVer] = useState<Logo | null>(null);
  const [subiendo, setSubiendo] = useState(false);
  const puede = meta.me.role !== 'viewer' && !meta.real_user;
  const lista = res.data?.logos ?? [];
  const subir = async (files: File[]) => {
    if (!res.data?.configurado) { toast('Para subir logos falta elegir la carpeta de Drive (Configuración → Integraciones).', true); return; }
    setSubiendo(true);
    let ok = 0;
    for (const f of files) {
      try { const l = await subirLogo('company', companyId, f); ok++; if (l.curvas === 'textos') toast(`${f.name}: tiene textos sin pasar a curvas.`, true); }
      catch (e) { toast(`${f.name}: ${(e as Error).message}`, true); }
    }
    setSubiendo(false);
    if (ok) { toast(ok === 1 ? 'Logo guardado' : `${ok} logos guardados`); res.reload(); }
  };
  return (
    <SoltarBocetos className="panel assoc-card soltar" onArchivos={(f) => puede && subir(f)} aviso="Soltá los logos acá">
      <div className="panel-head">
        <h3>Logos <span className="muted small">({lista.length})</span></h3>
        {puede && res.data?.configurado && <BotonArchivos accept={ACEPTA_LOGOS} onArchivos={subir} disabled={subiendo} title="AI, EPS, CDR, SVG o PDF (en curvas); también podés soltarlos encima"><Icon name="upload" size={14} />{subiendo ? 'Subiendo…' : 'Subir'}</BotonArchivos>}
      </div>
      {res.data && !res.data.configurado && <div className="panel-body small muted">Para subir logos falta elegir la carpeta de Drive (Configuración → Integraciones).</div>}
      {porMarca(lista, res.data?.marcas).flatMap((g) => [!!res.data?.marcas.length && <TituloMarca key={`m${g.marca?.id ?? 0}`} marca={g.marca} />, ...g.logos.map((l) => (
        <button key={l.id} type="button" className="assoc-item logo-item" onClick={() => setVer(l)}>
          <LogoMini logo={l} />
          <span className="grow" style={{ minWidth: 0, textAlign: 'left' }}>
            <span className="product-name ellipsis" style={{ display: 'block' }}>{nombreLogo(l)}{l.principal ? <Icon name="star" size={12} /> : null}</span>
            <span className="small muted">{l.formato.toUpperCase()}{l.de_empresa ? ` · de ${l.de_empresa}` : ''}</span>
          </span>
          <EstadoCurvas curvas={l.curvas} corto />
        </button>
      ))])}
      {res.data?.configurado && !lista.length && <div className="panel-body small muted">Subí el logo original en curvas (AI, EPS, CDR, SVG o PDF). Queda para todos los pedidos de esta empresa y se elige en cada producto.</div>}
      {ver && <LogoVisor logo={ver} marcas={res.data?.marcas} puedeEditar={puede} onClose={() => setVer(null)} onCambio={() => res.reload()} />}
    </SoltarBocetos>
  );
}

// ---------- En el producto (y su boceto) ----------

// Bajar el archivo original del logo (AI, CDR, PDF…) de un clic (pedido de Rodrigo del 13/11/2026: desde el pedido había
// que abrir el cuadro, el ojito y recién ahí «Descargar»).
export function BajarLogo({ logo, className = 'btn ghost xs icon logo-bajar' }: { logo: Logo; className?: string }) {
  return (
    <a className={className} href={urlLogo(logo, true)} download={logo.nombre} title={`Descargar ${nombreLogo(logo)} (${logo.formato.toUpperCase()})`}
      aria-label={`Descargar el logo ${nombreLogo(logo)}`} onClick={(e) => e.stopPropagation()}>
      <Icon name="download" size={13} />
    </a>
  );
}

// La fichita del logo de un producto: cuál va y cómo está; un clic abre el cuadro para elegir otro o subir uno nuevo. Al
// lado, para bajarlo. `compacto`: el casillero «Logo» de cada producto del pedido, siempre a la vista (23/12/2026): vacío si falta;
// con el logo y un check si ya está, y verlo, descargarlo o cambiarlo en su menú.
export function LogoProducto({ type, recordId, producto, productoNombre, res, onCambio, compacto, puede = true }: {
  compacto?: boolean; puede?: boolean;
  type: ObjectType; recordId: number; producto: string; productoNombre: string; res: LogosRes | null | undefined; onCambio: () => void;
}) {
  const [abierto, setAbierto] = useState(false);
  const [ver, setVer] = useState<Logo | null>(null);
  if (!res) return null;
  const { logo, sugerido } = logoDe(res, producto);
  const estado = logo ? logo.curvas : null;
  const cuadro = abierto && createPortal(<ElegirLogo type={type} recordId={recordId} producto={producto} productoNombre={productoNombre} res={res}
    onClose={() => setAbierto(false)} onCambio={onCambio} />, document.body);
  if (compacto) {
    if (!logo) {
      if (!puede) return <CasillaVacia titulo="Logo" />;
      const texto = `Agregar logo a ${productoNombre}${sugerido ? `. Sugerido: ${nombreLogo(sugerido)}` : ''}`;
      return <><button type="button" className="producto-casillero" onClick={() => setAbierto(true)} title={texto} aria-label={texto}><Casilla titulo="Logo" /></button>{cuadro}</>;
    }
    const texto = `Logo de ${productoNombre}: ${nombreLogo(logo)} · ${CURVAS[logo.curvas].label}`;
    const revisar = estado === 'textos' || estado === 'no_vectorial';
    return (
      <>
        <MenuMas label={texto} ancho={230} items={[
          { label: 'Ver logo', icon: 'eye', title: nombreLogo(logo), onClick: () => setVer(logo) },
          { label: 'Descargar original', icon: 'download', title: `${logo.nombre} (${logo.formato.toUpperCase()})`, onClick: () => bajarArchivo(urlLogo(logo, true), logo.nombre) },
          ...(puede ? [{ label: 'Cambiar o sacar', icon: 'edit', title: 'Elegir otro de la empresa, subir uno nuevo o decir que va sin logo', onClick: () => setAbierto(true) }] : []),
        ]} boton={{ className: `producto-casillero ${revisar ? 'revisar' : 'esta'}`, title: texto,
          contenido: <Casilla titulo="Logo" mini={<LogoMini logo={logo} />} revisar={revisar}
            estado={{ ok: 'En curvas', textos: 'Sin curvas', sin_verificar: 'Cargado', no_vectorial: 'No vectorial' }[logo.curvas]} /> }} />
        {cuadro}
        {ver && <LogoVisor logo={ver} marcas={res.marcas} puedeEditar={puede} onClose={() => setVer(null)} onCambio={onCambio} />}
      </>
    );
  }
  // Sin logo elegido: «+ Logo» (con el que se sugiere, si la empresa tiene), igual que «+ Boceto». Antes decía «Falta logo» en naranja y se
  // confundía con un error (pedido de Rodrigo del 16/12/2026).
  if (!logo) return (
    <>
      <button type="button" className="btn ghost sm agregar boceto-mas" onClick={() => setAbierto(true)} title={sugerido ? `Sin elegir. Sugerido: ${nombreLogo(sugerido)}` : 'Este producto no tiene logo: elegí o subí el original en curvas'}>
        <Icon name="plus" size={14} />Logo{sugerido && <span className="muted ellipsis" style={{ maxWidth: 140, fontWeight: 400 }}>sugerido: {nombreLogo(sugerido)}</span>}
      </button>
      {cuadro}
    </>
  );
  return (
    <>
      <button type="button" className={`boceto-chip logo-chip${estado === 'ok' ? ' ok' : estado === 'textos' ? ' falta' : ''}`} onClick={() => setAbierto(true)}
        title={`Logo: ${nombreLogo(logo)} · ${CURVAS[logo.curvas].label}`}>
        <Icon name="vector" size={13} />
        <span className="ellipsis" style={{ maxWidth: 120 }}>{nombreLogo(logo)}</span>
        {estado === 'ok' ? <Icon name="check" size={12} /> : <span className={`logo-punto ${CURVAS[logo.curvas].cls}`} aria-label={CURVAS[logo.curvas].label} />}
      </button>
      <BajarLogo logo={logo} />
      {cuadro}
    </>
  );
}

export const marcarSinLogo = (recordId: number, producto: string, nombre: string, sin: boolean) =>
  http<{ sin_logo: boolean; todo_sin_logo: boolean }>('PUT', `/records/order/${recordId}/sin-logo`, { producto, producto_nombre: nombre, sin_logo: sin });

function ElegirLogo({ type, recordId, producto, productoNombre, res, onClose, onCambio }: {
  type: ObjectType; recordId: number; producto: string; productoNombre: string; res: LogosRes; onClose: () => void; onCambio: () => void;
}) {
  const { meta } = useMeta();
  const toast = useToast();
  const [subiendo, setSubiendo] = useState(false);
  const [ver, setVer] = useState<Logo | null>(null);
  const puede = meta.me.role !== 'viewer' && !meta.real_user;
  const elegidoId = res.elegidos.find((e) => e.producto === producto)?.logo_id ?? null;
  // Primero el grupo donde está el que se sugiere.
  const ordenados = porMarca(res.logos, res.marcas).sort((a, b) => Number(b.logos.some((l) => l.id === res.sugerido_id)) - Number(a.logos.some((l) => l.id === res.sugerido_id)));
  const elegir = async (logoId: number | null) => {
    try {
      await http('PUT', `/records/${type}/${recordId}/logos/producto`, { producto, producto_nombre: productoNombre, logo_id: logoId });
      toast(logoId ? 'Logo elegido' : 'Listo: el producto quedó sin elegir el logo');
      onCambio(); onClose();
    } catch (e) { toast((e as Error).message, true); }
  };
  // Se entrega liso (sinLogo.ts). Solo en pedidos: un negocio no tiene los productos cargados.
  const sinLogo = async () => {
    try {
      const r = await marcarSinLogo(recordId, producto, productoNombre, true);
      toast(r.todo_sin_logo ? 'Va sin logo, como todo el pedido: no hay boceto que esperar' : 'Listo: va sin logo');
      onCambio(); onClose();
    } catch (e) { toast((e as Error).message, true); }
  };
  const opcionSinLogo = puede && type === 'order' && <button type="button" className="logo-op logo-op-nuevo" onClick={sinLogo}>
    <Icon name="box" size={18} />Va sin logo<span className="small muted">Se entrega liso, no lleva boceto</span></button>;
  const subir = async (files: File[]) => {
    if (!files[0]) return;
    setSubiendo(true);
    try {
      const l = await subirLogo(type, recordId, files[0], { producto, productoNombre });
      toast(l.curvas === 'textos' ? 'Logo guardado, pero tiene textos sin pasar a curvas.' : `Logo guardado en ${res.empresa ?? 'la empresa'} y elegido para este producto`, l.curvas === 'textos');
      onCambio(); onClose();
    } catch (e) { toast((e as Error).message, true); }
    setSubiendo(false);
  };
  return (
    <Modal title={`Logo de ${productoNombre}`} onClose={() => !subiendo && onClose()} footer={<>
      <span className="small muted grow">{res.empresa ? `Logos de ${res.empresa}` : ''}</span>
      <button className="btn" onClick={onClose} disabled={subiendo}>Cerrar</button>
    </>}>
      {!res.company_id ? <><p className="muted" style={{ margin: 0 }}>Este {type === 'order' ? 'pedido' : 'negocio'} no tiene empresa: asociale una para guardar sus logos.</p>
        {opcionSinLogo && <div className="logo-grilla">{opcionSinLogo}</div>}</> : <>
        <p className="small muted" style={{ margin: 0 }}>{res.logos.length ? 'Los que ya se usaron para esta empresa. Elegí cuál va en este producto.' : 'Esta empresa todavía no tiene logos: subí el original en curvas.'}</p>
        <SoltarBocetos className="logo-grilla soltar" onArchivos={(f) => puede && subir(f.slice(0, 1))} aviso="Soltá el logo acá">
          {ordenados.flatMap((g) => [!!res.marcas.length && <TituloMarca key={`m${g.marca?.id ?? 0}`} marca={g.marca} />, ...g.logos.map((l) => {
            const sel = elegidoId === l.id;
            return (
              <div key={l.id} className={`logo-op${sel ? ' sel' : ''}`}>
                <button type="button" className="logo-op-btn" disabled={!puede} onClick={() => elegir(l.id)} aria-pressed={sel}>
                  <LogoMini logo={l} grande />
                  <span className="logo-op-nombre ellipsis">{nombreLogo(l)}{l.principal ? <Icon name="star" size={12} /> : null}</span>
                  <span className="row" style={{ gap: 4, justifyContent: 'center' }}><span className="small muted">{l.formato.toUpperCase()}</span><EstadoCurvas curvas={l.curvas} corto /></span>
                  {l.de_empresa && <span className="small muted ellipsis">de {l.de_empresa}</span>}
                </button>
                <span className="logo-op-acciones">
                  <button type="button" className="btn ghost xs icon" onClick={() => setVer(l)} title="Ver grande" aria-label={`Ver ${nombreLogo(l)}`}><Icon name="eye" size={14} /></button>
                  <BajarLogo logo={l} className="btn ghost xs icon" />
                </span>
              </div>
            );
          })])}
          {puede && res.configurado && (
            <BotonArchivos className="logo-op logo-op-nuevo" accept={ACEPTA_LOGOS} multiple={false} onArchivos={subir} disabled={subiendo}
              title="AI, EPS, CDR, SVG o PDF en curvas. Queda guardado en la empresa y elegido para este producto.">
              <Icon name="upload" size={18} />{subiendo ? 'Subiendo…' : 'Subir uno nuevo'}
              <span className="small muted">Queda guardado en la empresa</span>
            </BotonArchivos>
          )}
          {opcionSinLogo}
        </SoltarBocetos>
        {!res.configurado && <p className="small muted" style={{ margin: 0 }}>Para subir logos falta elegir la carpeta de Drive (Configuración → Integraciones).</p>}
        {elegidoId && puede && <button className="btn sm ghost" style={{ alignSelf: 'flex-start' }} onClick={() => elegir(null)}>Sacar el logo elegido</button>}
      </>}
      {ver && <LogoVisor logo={ver} marcas={res.marcas} puedeEditar={puede} onClose={() => setVer(null)} onCambio={onCambio} />}
    </Modal>
  );
}
