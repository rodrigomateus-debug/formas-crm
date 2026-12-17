import { useRef, useState, type DragEvent, type ClipboardEvent } from 'react';
import { http, Icon, achicarImagen } from './lib';
import { BotonAgregar, BotonIcono } from './botones';

// Fotos y archivos de un encargo de Recorridos (idea de Lara del Buzón de ideas, 17/12/2026; src/worker/encargoAdjuntos.ts).
// Se suman con «Agregar fotos o archivos», pegando (Ctrl+V) o arrastrando sobre la ventana del encargo. En un encargo que
// ya existe se guardan en el momento; en uno nuevo quedan esperando y se suben al cargarlo. Se ven también en miniatura en
// las tarjetas del Cronograma y en la app del chofer.

export interface AdjuntoEnc {
  id: number; nombre: string; mime: string; size: number; ancho: number | null; alto: number | null; imagen: boolean; url: string; quien: string | null; at: string;
}
export const MAX_ADJUNTOS = 10;
const MAX_BYTES = 20 * 1024 * 1024;
export const ACEPTA = 'image/*,application/pdf,.xlsx,.xls,.csv,.ods,.docx,.doc,.odt,.rtf,.pptx,.ppt,.txt,.zip,.rar,.7z,.ai,.eps,.psd,.cdr,.svg,.dxf,.heic,.tif,.tiff,.mp4,.mov';

export const pesoLindo = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const extension = (nombre: string) => (nombre.match(/\.([a-z0-9]{1,5})$/i)?.[1] ?? '').toUpperCase() || 'ARCHIVO';
const esImagen = (f: File) => /^image\/(jpeg|png|webp|gif)$/.test(f.type);

// Sube los archivos de a uno (las fotos, achicadas a 2000 px: el chofer las mira con datos del celular). Devuelve los
// adjuntos como quedaron y los errores (el nombre y por qué), para avisar sin perder lo que sí subió.
export async function subirAdjuntos(encargoId: number, archivos: File[]) {
  let adjuntos: AdjuntoEnc[] | null = null;
  const errores: string[] = [];
  for (const original of archivos) {
    try {
      const f = esImagen(original) ? await achicarImagen(original, 2000, 3_000_000) : original;
      const fd = new FormData();
      fd.append('archivo', f, f.name || original.name || 'archivo');
      if (esImagen(f)) {
        try { const b = await createImageBitmap(f); fd.append('ancho', String(b.width)); fd.append('alto', String(b.height)); b.close(); } catch { /* sin medidas */ }
      }
      adjuntos = (await http<{ adjuntos: AdjuntoEnc[] }>('POST', `/recorridos/encargos/${encargoId}/adjuntos`, fd)).adjuntos;
    } catch (e) { errores.push(`${original.name || 'archivo'}: ${(e as Error).message}`); }
  }
  return { adjuntos, errores };
}

// Pegar y arrastrar archivos sobre toda la ventana. Pegar texto sigue andando igual: solo se toma si trae archivos.
export function useSoltarArchivos(onArchivos: ((fs: File[]) => void) | null) {
  const [encima, setEncima] = useState(0);
  const conArchivos = (e: DragEvent) => [...e.dataTransfer.types].includes('Files');
  if (!onArchivos) return { encima: false, props: {} };
  return {
    encima: encima > 0,
    props: {
      onPaste: (e: ClipboardEvent) => { const fs = [...e.clipboardData.files]; if (fs.length) { e.preventDefault(); onArchivos(fs); } },
      onDragEnter: (e: DragEvent) => { if (conArchivos(e)) { e.preventDefault(); setEncima((n) => n + 1); } },
      onDragOver: (e: DragEvent) => { if (conArchivos(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } },
      onDragLeave: (e: DragEvent) => { if (conArchivos(e)) setEncima((n) => Math.max(0, n - 1)); },
      onDrop: (e: DragEvent) => { if (!conArchivos(e)) return; e.preventDefault(); setEncima(0); onArchivos([...e.dataTransfer.files]); },
    },
  };
}

// Revisa lo que se quiere sumar antes de mandarlo: hasta 10 por encargo y 20 MB cada uno. Devuelve lo que entra y el aviso.
export function filtrarArchivos(nuevos: File[], yaHay: number): { ok: File[]; aviso: string | null } {
  const pesados = nuevos.filter((f) => f.size > MAX_BYTES);
  const sirven = nuevos.filter((f) => f.size <= MAX_BYTES && f.size > 0);
  const lugar = Math.max(0, MAX_ADJUNTOS - yaHay);
  const ok = sirven.slice(0, lugar);
  const avisos = [
    pesados.length ? `${pesados.length === 1 ? `«${pesados[0].name}» pesa` : `${pesados.length} archivos pesan`} más de 20 MB: comprimilo o compartí el link de Drive.` : '',
    sirven.length > lugar ? `Un encargo lleva hasta ${MAX_ADJUNTOS} archivos${lugar ? `: se suman los primeros ${lugar}` : ''}.` : '',
  ].filter(Boolean);
  return { ok, aviso: avisos.join(' ') || null };
}

// La lista de la ventana del encargo: las fotos en miniatura y los archivos con su nombre, cada uno con «Sacar» si se
// puede cambiar. `pendientes`: los de un encargo nuevo, que todavía no se subieron.
export function AdjuntosEncargo({ adjuntos, pendientes, editable, subiendo, onAgregar, onSacar, onSacarPendiente, pegar = true }: {
  adjuntos: AdjuntoEnc[]; pendientes: File[]; editable: boolean; subiendo: boolean; pegar?: boolean;
  onAgregar: (fs: File[]) => void; onSacar: (a: AdjuntoEnc) => void; onSacarPendiente: (i: number) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const total = adjuntos.length + pendientes.length;
  if (!editable && !total) return null;
  return (
    <div className="enc-adj">
      <div className="enc-adj-cab">
        <span className="field-label">Fotos y archivos</span>
        {editable && <span className="small muted">Para Logística y el chofer.{pegar ? ' También podés pegarlos (Ctrl+V) o arrastrarlos acá.' : ''}</span>}
      </div>
      {total > 0 && (
        <ul className="enc-adj-lista">
          {adjuntos.map((a) => (
            <li key={a.id} className="enc-adj-item">
              <a href={a.url} target="_blank" rel="noreferrer" title={`Abrir ${a.nombre}`} className="enc-adj-ver">
                {a.imagen ? <img src={a.url} alt={a.nombre} loading="lazy" /> : <span className="enc-adj-ext"><Icon name="clip" size={16} />{extension(a.nombre)}</span>}
                <span className="enc-adj-nombre">{a.nombre}</span>
                <span className="enc-adj-peso">{pesoLindo(a.size)}</span>
              </a>
              {editable && <BotonIcono icono="trash" titulo={`Sacar ${a.nombre}`} chico className="enc-adj-sacar" onClick={() => onSacar(a)} />}
            </li>
          ))}
          {pendientes.map((f, i) => (
            <li key={`p${i}`} className="enc-adj-item pendiente">
              <span className="enc-adj-ver">
                {esImagen(f) ? <img src={URL.createObjectURL(f)} alt={f.name} onLoad={(e) => URL.revokeObjectURL((e.target as HTMLImageElement).src)} /> : <span className="enc-adj-ext"><Icon name="clip" size={16} />{extension(f.name)}</span>}
                <span className="enc-adj-nombre">{f.name || 'Archivo pegado'}</span>
                <span className="enc-adj-peso">{subiendo ? 'Subiendo…' : `${pesoLindo(f.size)} · se sube al cargar`}</span>
              </span>
              {editable && !subiendo && <BotonIcono icono="trash" titulo={`Sacar ${f.name}`} chico className="enc-adj-sacar" onClick={() => onSacarPendiente(i)} />}
            </li>
          ))}
        </ul>
      )}
      {editable && total < MAX_ADJUNTOS && (
        <>
          <input ref={input} type="file" multiple hidden accept={ACEPTA} onChange={(e) => { onAgregar([...(e.target.files ?? [])]); e.target.value = ''; }} />
          <BotonAgregar disabled={subiendo} aria-busy={subiendo || undefined} onClick={() => input.current?.click()}>{subiendo ? 'Subiendo…' : 'Agregar fotos o archivos'}</BotonAgregar>
        </>
      )}
    </div>
  );
}

// En las tarjetas (Cronograma, lista de encargos): las fotos en miniatura y un clip con cuántos archivos más hay. Cada una
// abre el archivo en otra pestaña sin abrir la tarjeta.
export function MiniaturasEncargo({ adjuntos, max = 3 }: { adjuntos?: AdjuntoEnc[]; max?: number }) {
  if (!adjuntos?.length) return null;
  const fotos = adjuntos.filter((a) => a.imagen);
  const vistas = fotos.slice(0, max);
  const resto = adjuntos.length - vistas.length;
  return (
    <div className="enc-mini">
      {vistas.map((a) => (
        <a key={a.id} href={a.url} target="_blank" rel="noreferrer" title={a.nombre} draggable={false} onClick={(e) => e.stopPropagation()}><img src={a.url} alt={a.nombre} loading="lazy" draggable={false} /></a>
      ))}
      {resto > 0 && (
        <a href={(adjuntos.find((a) => !a.imagen) ?? adjuntos[adjuntos.length - 1]).url} target="_blank" rel="noreferrer" className="enc-mini-mas" onClick={(e) => e.stopPropagation()}
          title={adjuntos.filter((a) => !vistas.includes(a)).map((a) => a.nombre).join('\n')}>
          <Icon name="clip" size={11} />{vistas.length ? `+${resto}` : resto}
        </a>
      )}
    </div>
  );
}
