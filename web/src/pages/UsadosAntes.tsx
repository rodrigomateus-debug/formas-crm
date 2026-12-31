import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Cargando, http, useAsync, useToast, fmtFechaCorta, Icon, cabecerasVerComo, type ObjectType } from '../lib';
import { Modal } from '../components';
import { estadoArchivo } from '../../../src/worker/bocetoRegla';
import { VistaPdf, nombreEstado, type Boceto } from './Bocetos';
import { Boceteador, usePuedeBocetear } from './Boceteador';
import { EstadoCurvas, type Curvas } from './Logos';

// «Usados antes» (Ro, 21/12/2026): los logos y bocetos que ya se hicieron para la empresa del pedido o negocio. No se aplican
// solos: en la conversación se ven los últimos como sugeridos y, al elegir uno, entra al chat como un archivo más, para
// asignarlo a un producto con «Cargar en un producto» (src/worker/usadosAntes.ts).

export interface Usado {
  clave: string; tipo: 'logo' | 'boceto'; id: number; nombre: string; archivo: string; mime: string | null; size: number | null;
  vista: 'pdf' | 'svg' | 'imagen' | null; curvas: Curvas | null; url: string; producto: string | null; fecha: string;
  de: { id: number; type: string; nombre: string } | null; en_este: boolean;
  marcas: string[]; en_uso: string[]; estado: Boceto['estado'] | null; con_cliente: Boceto['cliente']; version: number | null;
}
export interface UsadosRes { company_id: number | null; empresa: string | null; primero: string[]; items: Usado[]; total: number; sugerir: boolean }

export function useUsadosAntes(type: ObjectType, id: number, activo: boolean) {
  return useAsync(() => (activo ? http<UsadosRes>('GET', `/records/${type}/${id}/usados-antes`) : Promise.resolve(null)), [type, id, activo]);
}

// Los archivos de boceto se llaman casi igual («Boceto - PDV - cliente…»): se reconocen por el producto.
const titulo = (u: Usado) => (u.tipo === 'boceto' && u.producto) || u.nombre;
// Cómo está un boceto que todavía no se puede dar por bueno.
const sinAprobar = (u: Usado) => {
  if (!u.estado) return null;
  const b = { estado: u.estado, cliente: u.con_cliente };
  return estadoArchivo(b) === 'aprobado' ? null : nombreEstado(b);
};

const extension = (n: string) => (n.match(/\.([a-z0-9]{1,5})$/i)?.[1] ?? 'archivo').toUpperCase();

// La miniatura: la imagen tal cual; de un PDF, su primera página (con pdf.js, que se carga solo cuando hace falta).
const miniaturas = new Map<string, string>();
function Mini({ u, grande }: { u: Usado; grande?: boolean }) {
  const [src, setSrc] = useState<string | null>(() => (u.vista === 'pdf' ? miniaturas.get(u.clave) ?? null : u.vista ? u.url : null));
  useEffect(() => {
    if (u.vista !== 'pdf' || miniaturas.has(u.clave)) return;
    let vivo = true;
    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
        const res = await fetch(u.url, { credentials: 'same-origin', headers: cabecerasVerComo() });
        if (!res.ok) return;
        const doc = await pdfjs.getDocument({ data: new Uint8Array(await res.arrayBuffer()) }).promise;
        const page = await doc.getPage(1);
        const uno = page.getViewport({ scale: 1 });
        const vp = page.getViewport({ scale: 300 / Math.max(uno.width, uno.height) });
        const canvas = document.createElement('canvas');
        canvas.width = vp.width; canvas.height = vp.height;
        await page.render({ canvasContext: canvas.getContext('2d')!, viewport: vp }).promise;
        await doc.destroy();
        const img = canvas.toDataURL('image/png');
        miniaturas.set(u.clave, img);
        if (vivo) setSrc(img);
      } catch { /* sin miniatura: queda el formato */ }
    })();
    return () => { vivo = false; };
  }, [u]);
  return (
    <span className={`logo-mini${grande ? ' grande' : ''}`}>
      {src ? <img src={src} alt="" loading="lazy" onError={() => setSrc(null)} /> : <span className="logo-ext">{extension(u.archivo)}</span>}
    </span>
  );
}

// Los últimos, arriba del cuadro de escribir, mientras el pedido no tiene logo ni boceto.
const EN_TIRA = 4;
export function TiraUsados({ res, onElegir, onTodos, onOcultar }: { res: UsadosRes; onElegir: (u: Usado) => void; onTodos: () => void; onOcultar: () => void }) {
  const ver = res.items.slice(0, EN_TIRA);
  return (
    <div className="usados-tira" role="group" aria-label="Logos y bocetos usados antes">
      <span className="usados-tira-texto"><b>Usados antes</b><span className="small muted ellipsis">{res.empresa}</span></span>
      {ver.map((u) => (
        <button key={u.clave} type="button" className="usados-mini" onClick={() => onElegir(u)} title={`${u.tipo === 'logo' ? 'Logo' : 'Boceto'}: ${u.nombre}`}
          aria-label={`Ver ${u.tipo} ${u.nombre}`}><Mini u={u} /></button>
      ))}
      <button type="button" className="btn ghost sm" onClick={onTodos}>Ver todos ({res.total})</button>
      <span className="grow" />
      <button type="button" className="btn ghost sm icon" onClick={onOcultar} aria-label="Ocultar los sugeridos" title="Ocultar"><Icon name="x" size={14} /></button>
    </div>
  );
}

// El cuadro: todos, para ver y elegir uno. `onUsado` recibe el mensaje que quedó en la conversación.
export function UsadosAntes<M>({ type, recordId, interno, inicial, onClose, onUsado }: {
  type: ObjectType; recordId: number; interno: boolean; inicial?: string; onClose: () => void; onUsado: (m: M, u: Usado) => void;
}) {
  const toast = useToast();
  const res = useUsadosAntes(type, recordId, true);
  const [filtro, setFiltro] = useState<'todo' | 'logo' | 'boceto'>('todo');
  const [clave, setClave] = useState(inicial ?? '');
  const [ver, setVer] = useState<Usado | null>(null);
  const [usando, setUsando] = useState(false);
  const [repetir, setRepetir] = useState<string | null>(null);
  const puedeRepetir = usePuedeBocetear();
  const items = res.data?.items ?? [];
  const lista = items.filter((u) => filtro === 'todo' || u.tipo === filtro);
  const elegido = lista.find((u) => u.clave === clave) ?? null;
  const donde = type === 'order' ? 'este pedido' : 'este negocio';
  const usar = async () => {
    if (!elegido) return;
    setUsando(true);
    try {
      const m = await http<M>('POST', `/records/${type}/${recordId}/usados-antes`, { clave: elegido.clave, ...(interno ? { interno: true } : {}) });
      onUsado(m, elegido);
    } catch (e) { toast((e as Error).message, true); setUsando(false); }
  };
  // El mismo boceto con otro PDV, cantidad u observaciones (Boceteador.tsx): se guarda directo en el pedido, no pasa por el chat.
  if (repetir) return <Boceteador type={type} recordId={recordId} repetir={repetir} onClose={() => setRepetir(null)} onGuardado={onClose} />;
  return createPortal(
    <Modal wide title="Usados antes" onClose={() => !usando && onClose()} footer={<>
      <span className="small muted grow usados-pie">{elegido ? `«Usar» lo deja tal cual en la conversación.${elegido.tipo === 'boceto' && elegido.vista === 'pdf' && puedeRepetir ? ' «Repetir» le cambia PDV, cantidad y observaciones.' : elegido.en_uso.length ? ' Al asignarlo a otro producto, sigue también donde está.' : ' Desde ahí lo asignás a un producto.'}` : 'Elegí un logo o un boceto.'}</span>
      <button className="btn" onClick={onClose} disabled={usando}>Cancelar</button>
      {elegido?.tipo === 'boceto' && elegido.vista === 'pdf' && puedeRepetir
        && <button className="btn" onClick={() => setRepetir(elegido.clave)} disabled={usando}>Repetir con cambios</button>}
      <button className="btn primary" onClick={usar} disabled={!elegido || usando}>{usando ? 'Agregando…' : type === 'order' && elegido?.en_uso.length ? 'Usar en otro producto' : `Usar en ${donde}`}</button>
    </>}>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <div className="seg" role="group" aria-label="Qué mostrar">
          {([['todo', 'Todo'], ['logo', 'Logos'], ['boceto', 'Bocetos']] as const).map(([k, t]) => (
            <button key={k} type="button" className={filtro === k ? 'on' : ''} aria-pressed={filtro === k} onClick={() => setFiltro(k)}>{t}</button>
          ))}
        </div>
        {res.data?.empresa && <span className="small muted">De {res.data.empresa}, {res.data.primero?.length ? `primero los de ${res.data.primero.join(' y ')}` : 'los más nuevos primero'}</span>}
      </div>
      {res.loading && !res.data ? <Cargando texto="Buscando logos y bocetos…" />
        : res.error ? <p className="muted">{res.error}</p>
          : !res.data?.company_id ? <p className="muted">{type === 'order' ? 'Este pedido' : 'Este negocio'} no tiene empresa: asociale una para ver lo que se usó antes.</p>
            : !lista.length ? <p className="muted">{items.length ? `Esta empresa todavía no tiene ${filtro === 'logo' ? 'logos' : 'bocetos'}.` : 'Esta empresa todavía no tiene logos ni bocetos.'}</p>
              : (
                <div className="logo-grilla usados-grilla">
                  {lista.map((u) => (
                    <div key={u.clave} className={`logo-op${u.clave === clave ? ' sel' : ''}`}>
                      <button type="button" className="logo-op-btn" aria-pressed={u.clave === clave} disabled={usando} onClick={() => setClave(u.clave)}>
                        <Mini u={u} grande />
                        <span className="logo-op-nombre ellipsis" title={u.archivo}>{titulo(u)}</span>
                        <span className="small muted ellipsis">{u.tipo === 'logo' ? 'Logo' : 'Boceto'}{u.version && u.version > 1 ? ` v${u.version}` : ''}{u.marcas?.length ? ` · ${u.marcas.join(', ')}` : ''} · {fmtFechaCorta(u.fecha)}</span>
                        {u.de && !u.en_uso.length && <span className="small muted ellipsis" title={u.de.nombre}>{u.de.nombre}</span>}
                        {(u.en_este || u.curvas || sinAprobar(u)) && <span className="row" style={{ gap: 4, justifyContent: 'center', flexWrap: 'wrap' }}>
                          {sinAprobar(u) && <span className="tag warn logo-tag">{sinAprobar(u)}</span>}
                          {u.en_uso.length ? <span className="tag ok logo-tag">En uso en {donde}</span> : u.en_este ? <span className="tag logo-tag">Ya está en {donde}</span>
                            : u.curvas && <EstadoCurvas curvas={u.curvas} corto />}</span>}
                        {u.en_uso.length > 0 && u.en_uso.join() !== titulo(u) && <span className="small muted usado-en" title={u.en_uso.join('\n')}>{u.en_uso.length > 2 ? `En ${u.en_uso.length} productos` : `En ${u.en_uso.join(' y ')}`}</span>}
                      </button>
                      {u.vista && <span className="logo-op-acciones">
                        <button type="button" className="btn ghost xs icon" onClick={() => setVer(u)} title="Ver grande" aria-label={`Ver ${titulo(u)}`}><Icon name="eye" size={14} /></button>
                      </span>}
                    </div>
                  ))}
                </div>
              )}
      {ver && createPortal(
        <Modal wide title={titulo(ver)} onClose={() => setVer(null)} footer={<button className="btn" onClick={() => setVer(null)}>Cerrar</button>}>
          <div className="boceto-vista logo-vista">
            {ver.vista === 'pdf' ? <VistaPdf url={ver.url} paginas={5} cargando="Cargando el archivo…" ayuda="No se pudo mostrar." /> : <img src={ver.url} alt={ver.nombre} />}
          </div>
        </Modal>, document.body)}
    </Modal>, document.body);
}
