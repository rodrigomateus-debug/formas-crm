import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { achicarImagen, http, Icon, useToast } from './lib';

// La foto de un producto, grande y encima de donde se está (28/12/2026). Antes se abría en otra pestaña y se perdía el lugar.
// Se cierra con la cruz, con Escape o con un clic afuera, y solo ella: lo de atrás (la vista previa, un cuadro) queda igual.
// Quien puede editar el producto la cambia desde ahí. La que se carga vale para ese producto en ese pedido, en todas las
// pantallas, y se puede volver a la original (produccion.ts, guardarFoto).

// Carga la foto (FormData «foto») o la saca (null). Si falla, avisa y tira el error.
export type CambiarFoto = (foto: FormData | null) => Promise<void> | void;
// La cargó alguien en el Hub para ese producto: es la que se puede sacar.
const cargadaEnElHub = (url?: string | null) => !!url?.startsWith('/api/produccion/');
// Entra adentro de los mails al impresor y al proveedor (fotosMail.ts: hasta 400 KB).
const LADO = 1600, PESO = 390_000;
const rotas = new Set<string>();

function useRota(url?: string | null) {
  const [rota, setRota] = useState(() => !url || rotas.has(url));
  useEffect(() => { setRota(!url || rotas.has(url)); }, [url]);
  return [rota, () => { if (url) rotas.add(url); setRota(true); }] as const;
}

const frenar = (e: React.SyntheticEvent) => e.stopPropagation();
const noSoltar = (e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); };

function VisorFoto({ url, nombre, cambiar, original = true, onClose }: { url?: string | null; nombre: string; cambiar?: CambiarFoto; original?: boolean; onClose: () => void }) {
  const caja = useRef<HTMLDivElement>(null);
  const archivo = useRef<HTMLInputElement>(null);
  const [rota, romper] = useRota(url);
  const [ocupado, setOcupado] = useState(false);
  const [confirmar, setConfirmar] = useState(false);
  const toast = useToast();
  useEffect(() => {
    const origen = document.activeElement;
    caja.current?.querySelector<HTMLElement>('.visor-x')?.focus({ preventScroll: true });
    return () => { if (origen instanceof HTMLElement && origen.isConnected) origen.focus({ preventScroll: true }); };
  }, []);
  useEffect(() => {
    // En captura y sin que siga: ninguna tecla llega a lo de atrás. Escape cierra la foto y Tab no sale de ella.
    const tecla = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
      if (e.key !== 'Tab') return;
      const xs = [...(caja.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])];
      if (!xs.length) return;
      const i = xs.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      xs[(i + (e.shiftKey ? -1 : 1) + xs.length) % xs.length].focus();
    };
    window.addEventListener('keydown', tecla, true);
    return () => window.removeEventListener('keydown', tecla, true);
  }, [onClose]);
  const hacer = async (foto: File | null) => {
    if (!cambiar) return;
    setOcupado(true); setConfirmar(false);
    try {
      let fd: FormData | null = null;
      if (foto) {
        if (!foto.type.startsWith('image/')) { toast('Elegí una imagen (JPG, PNG, WebP o GIF).', true); return; }
        fd = new FormData();
        fd.append('foto', await achicarImagen(foto, LADO, PESO));
      }
      await cambiar(fd);
    } catch { /* ya se avisó */ } finally { setOcupado(false); if (archivo.current) archivo.current.value = ''; }
  };
  const propia = cargadaEnElHub(url);
  // Los eventos de React suben por el portal: acá se frenan para no abrir la fila, arrastrar la tarjeta ni subir un boceto atrás.
  return createPortal(
    <div ref={caja} className="visor visor-foto" role="dialog" aria-modal="true" aria-label={`Foto de ${nombre}`}
      onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) onClose(); }}
      onMouseDown={frenar} onPointerDown={frenar} onTouchStart={frenar} onKeyDown={frenar} onDragEnter={noSoltar} onDragOver={noSoltar} onDragLeave={frenar} onDrop={noSoltar}>
      <div className="visor-foto-caja">
        <h2 className="ellipsis" title={nombre}>{nombre}</h2>
        {cambiar && <div className="visor-foto-acc">
          {confirmar ? <>
            <span>{original ? '¿Borrar la foto cargada y volver a la original?' : '¿Sacar la foto?'}</span>
            <button type="button" className="btn sm" onClick={() => setConfirmar(false)}>No</button>
            <button type="button" className="btn sm" onClick={() => hacer(null)}>{original ? 'Sí, volver' : 'Sí, sacar'}</button>
          </> : <>
            {propia && <button type="button" className="btn sm" disabled={ocupado} onClick={() => setConfirmar(true)}>{original ? 'Volver a la original' : 'Sacar foto'}</button>}
            <input ref={archivo} type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void hacer(f); }} />
            <button type="button" className="btn sm" disabled={ocupado} onClick={() => archivo.current?.click()} title="Cambia solo en este pedido, en todas las pantallas">
              <Icon name="camera" size={14} />{ocupado ? 'Guardando…' : rota ? 'Agregar foto' : 'Cambiar foto'}</button>
          </>}
        </div>}
        <button type="button" className="btn ghost icon visor-x" onClick={onClose} aria-label="Cerrar" title="Cerrar"><Icon name="x" size={20} /></button>
        <div className={`visor-foto-img${rota || !url ? ' vacia' : ''}${ocupado ? ' ocupada' : ''}`}>
          {rota || !url
            ? <><Icon name="image" size={40} /><span>{url ? 'No se pudo cargar la foto.' : 'Este producto todavía no tiene foto.'}</span></>
            : <img key={url} src={url} alt={nombre} onError={romper} />}
        </div>
      </div>
    </div>,
    document.body,
  );
}

// Una miniatura que, al tocarla, abre la foto grande. `children`: la miniatura, con el tamaño de cada pantalla (`className`).
export function AmpliarFoto({ url, nombre, className = '', title, etiqueta, cambiar, original, children }: {
  url?: string | null; nombre: string; className?: string; title?: string; etiqueta?: string; cambiar?: CambiarFoto; original?: boolean; children: ReactNode;
}) {
  const [abierta, setAbierta] = useState(false);
  const cerrar = useCallback(() => setAbierta(false), []);
  return <>
    <button type="button" className={`foto-btn ${className}`} title={title ?? 'Ver la foto'} aria-label={etiqueta ?? `Ver la foto de ${nombre}`} aria-haspopup="dialog" draggable={false}
      onClick={(e) => { e.stopPropagation(); setAbierta(true); }}>{children}</button>
    {abierta && <VisorFoto url={url} nombre={nombre} cambiar={cambiar} original={original} onClose={cerrar} />}
  </>;
}

// La foto de un producto: la miniatura o, sin foto (o si no carga), el ícono. Quien puede cambiarla la agrega tocando el ícono.
export function FotoProducto({ url, nombre, grande, cambiar, original, clase = 'prod-foto', vacia = 'vacia', icono }: {
  url?: string | null; nombre: string; grande?: boolean; cambiar?: CambiarFoto; original?: boolean; clase?: string; vacia?: string; icono?: number;
}) {
  const [rota, romper] = useRota(url);
  const cls = `${clase}${grande ? ' grande' : ''}`;
  const sin = <Icon name="order" size={icono ?? (grande ? 18 : 14)} />;
  if (rota && !cambiar) return <span className={`${cls} ${vacia}`} aria-hidden>{sin}</span>;
  return (
    <AmpliarFoto url={url} nombre={nombre} cambiar={cambiar} original={original} className={rota ? `${cls} ${vacia}` : cls}
      title={rota ? 'Agregar foto' : 'Ver la foto'} etiqueta={rota ? `Agregar foto a ${nombre}` : undefined}>
      {rota ? sin : <img src={url!} alt="" loading="lazy" draggable={false} onError={romper} />}
    </AmpliarFoto>
  );
}

// Cambiar la foto desde los productos del pedido (los permisos de cargarle el logo o el boceto).
export async function cambiarFotoDelPedido(recordId: number, tarea: string, foto: FormData | null) {
  await http(foto ? 'POST' : 'DELETE', `/records/order/${recordId}/productos/${encodeURIComponent(tarea)}/foto`, foto ?? undefined);
}
