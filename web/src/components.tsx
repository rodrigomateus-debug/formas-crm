import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { createPortal } from 'react-dom';
import {
  http, qs, useConsulta, useMeta, useToast, useDebounced, propsOf, propOf, recordUrl, OBJECTS, initials, Icon, type CrmRecord, type Filter, type ObjectType, type Property, type Meta, defaultPipeline, faltanObligatorias, UNIDADES, type UnidadKey,
  userOf, userName, type User, safeUrl, whatsappUrl, fmtMoney, propietariosPosibles,
} from './lib';
import { Select, useFloating } from './Select';
import { BotonRango, SelectorFecha, fechaCorta } from './Fecha';

// Las empresas muestran el favicon de su dominio y los contactos la foto de su mail, como en HubSpot; los usuarios, la
// de su cuenta de Google (`photo`). Si no hay, las iniciales.
const sinImagen = new Set<string>();
export function Avatar({ name, type, size, domain, email, photo }: { name: string; type?: ObjectType; size?: 'lg' | 'sm' | 'xs'; domain?: string | null; email?: string | null; photo?: string | null }) {
  const src = photo ? photo
    : type === 'company' && domain ? `/api/favicon/${encodeURIComponent(String(domain).trim().toLowerCase())}`
    : type === 'contact' && email ? `/api/avatar/${encodeURIComponent(String(email).trim().toLowerCase())}` : '';
  const [failed, setFailed] = useState(() => !src || sinImagen.has(src));
  useEffect(() => { setFailed(!src || sinImagen.has(src)); }, [src]);
  const cls = `avatar ${type && type !== 'contact' ? type : ''} ${size ?? ''}`;
  if (!failed) {
    // Las fotos de Google (lh3.googleusercontent.com) a veces no cargan si el pedido lleva de qué página viene.
    return <span className={`${cls} ${type === 'company' && !photo ? 'logo' : 'photo'}`}><img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => { sinImagen.add(src); setFailed(true); }} /></span>;
  }
  return <span className={cls}>{initials(name)}</span>;
}

// Un usuario del CRM (propietario, responsable, quien hizo un cambio) con la foto de su cuenta de Google.
export function UserAvatar({ id, size }: { id: unknown; size?: 'lg' | 'sm' | 'xs' }) {
  const { meta } = useMeta();
  const u = userOf(meta, id);
  return <Avatar name={u?.name ?? userName(meta, id)} photo={u?.photo_url} size={size} />;
}

// Foto y nombre juntos (tablas, fichas, tareas). Sin usuario, `empty`. El chico (xs) va dentro de una línea de texto
// (actividad, historial): ahí el nombre se corta con «…» como el resto de la línea.
export function UserChip({ id, name, empty = 'Sin asignar', size = 'sm' }: { id: unknown; name?: string | null; empty?: ReactNode; size?: 'sm' | 'xs' }) {
  const { meta } = useMeta();
  // Sin usuario del CRM pero con nombre (por ejemplo, quien tiene asignado el PDV en ClickUp): el nombre con sus iniciales.
  if ((id == null || id === '') && name) return size === 'xs' ? <span className="user-inline"><Avatar name={name} size="xs" />{name}</span>
    : <span className="user-chip" title={name}><Avatar name={name} size={size} /><span className="ellipsis">{name}</span></span>;
  if (id == null || id === '') return <>{empty}</>;
  const u = userOf(meta, id);
  const n = u?.name ?? name ?? userName(meta, id);
  if (size === 'xs') return <span className="user-inline"><Avatar name={n} photo={u?.photo_url} size="xs" />{n}</span>;
  return <span className="user-chip" title={n}><Avatar name={n} photo={u?.photo_url} size={size} /><span className="ellipsis">{n}</span></span>;
}

// Quien pidió un encargo (Recorridos, Cronograma y ruta del día; pedido de Rodrigo del 17/11/2026): su foto y su nombre.
// `corto` deja el nombre de pila, para las tarjetas angostas. Los encargos de la planilla vieja pueden no tener usuario:
// ahí va el nombre que traían, con sus iniciales. Sin nombre no se dibuja nada.
export function QuienPidio({ id, name, corto }: { id: unknown; name?: string | null; corto?: boolean }) {
  const { meta } = useMeta();
  const u = userOf(meta, id);
  const n = (u?.name ?? name ?? '').trim();
  if (!n) return null;
  return <span className="user-inline quien-pidio" title={`Lo pidió ${n}`}><Avatar name={n} photo={u?.photo_url} size="xs" />{corto ? n.split(' ')[0] : n}</span>;
}

// Contenido de un <option> de usuario en los desplegables (Select): la foto y el nombre. Va como fragmento para que el
// buscador del desplegable siga encontrando por nombre.
export const userOption = (u: User, extra = '') => <><Avatar name={u.name} photo={u.photo_url} size="xs" />{u.name}{extra}</>;

// Logos de Darwin y de WhatsApp para los botones de chat (pedido de Rodrigo del 16/11/2026): rellenos con el color del
// texto, así cada botón los pinta con los colores de su marca (.chat-darwin, .chat-wa en styles.css).
const DARWIN_PATH = 'M19.3978 85.1412C24.4382 82.8424 29.5116 82.7496 34.6593 82.6984C43.7061 82.6083 52.6197 81.4561 60.9291 77.6017C70.3997 73.2086 76.4638 65.8102 79.6422 55.9727C82.1252 48.2874 82.7415 40.3691 82.7207 32.3616C82.67 12.8892 98.2288 0.000271914 114.667 4.75382e-09C132.804 -0.000304621 146.655 14.6398 146.687 32.7619C146.702 41.594 147.369 50.3465 150.726 58.7509C156.266 72.6178 167.165 78.911 181.234 81.5112C188.714 82.8937 196.337 81.8719 203.715 83.3821C216.955 86.0924 226.987 96.2848 228.866 109.437C230.785 122.862 225.867 133.694 214.566 141.419C209.315 145.009 203.429 146.621 197 146.478C187.313 146.262 177.795 147.357 168.851 151.35C157.529 156.406 151.545 165.574 148.592 177.262C146.485 185.601 147.675 194.142 146.337 202.512C144.032 216.917 131.014 228.452 115.913 229.234C101.593 229.976 87.3383 219.502 83.7668 205.614C79.455 188.847 88.2828 172.297 104.652 166.615C108.352 165.331 112.26 165.223 116.154 165.032C124.381 164.628 132.57 164.298 140.469 161.275C153.217 156.396 160.417 147.105 163.334 134.192C166.255 121.256 166.183 108.226 163.412 95.3165C159.726 78.1518 148.381 67.6516 130.758 65.1434C119.16 63.4926 107.484 63.3335 95.8968 65.6625C78.8441 69.0898 67.8859 81.239 65.2509 98.366C64.0466 106.194 65.07 114.164 63.2318 121.826C60.3768 133.726 52.7443 141.898 41.0908 145.288C29.1374 148.766 18.1083 145.927 9.2445 136.903C-7.2649 120.094 -0.305749 93.7658 19.3978 85.1412Z';
const WHATSAPP_PATH = 'M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.16-.17.2-.35.22-.64.08-.3-.15-1.26-.47-2.39-1.48-.88-.79-1.48-1.76-1.65-2.06-.17-.3-.02-.46.13-.6.13-.14.3-.35.45-.52.15-.18.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.67-1.61-.92-2.2-.24-.59-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.07 2.88 1.21 3.07.15.2 2.1 3.2 5.08 4.49.71.3 1.26.49 1.7.63.71.22 1.36.19 1.87.12.57-.09 1.76-.72 2-1.41.25-.7.25-1.29.18-1.41-.08-.13-.27-.2-.57-.35m-5.42 7.4h-.01a9.87 9.87 0 0 1-5.03-1.38l-.36-.21-3.74.98 1-3.65-.24-.37a9.86 9.86 0 0 1-1.51-5.26c0-5.45 4.44-9.88 9.89-9.88 2.64 0 5.12 1.03 6.99 2.9a9.83 9.83 0 0 1 2.89 6.99c0 5.45-4.44 9.88-9.88 9.88m8.41-18.3A11.82 11.82 0 0 0 12.05 0C5.5 0 .16 5.34.16 11.89c0 2.1.55 4.14 1.59 5.95L.06 24l6.3-1.65a11.88 11.88 0 0 0 5.68 1.45h.01c6.55 0 11.89-5.34 11.89-11.89 0-3.18-1.24-6.17-3.48-8.41z';
export function MarcaDarwin({ size = 14 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 230 230" aria-hidden="true"><path d={DARWIN_PATH} fill="currentColor" /></svg>;
}
export function MarcaWhatsApp({ size = 14 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path d={WHATSAPP_PATH} fill="currentColor" /></svg>;
}

// El teléfono del cliente que trae el «Link a Darwin» al final (…/conversations/all/15552-5493511234567), por si el
// negocio no tiene contacto con celular.
export function telDeDarwin(url: unknown) {
  const d = String(url ?? '').split('/').pop()?.split('-').pop()?.replace(/\D/g, '') ?? '';
  return d.length >= 10 ? `+${d}` : undefined;
}

// «Chat en Darwin»: va directo a la conversación del negocio en Darwin (su «Link a Darwin»), con el logo y los colores de
// Darwin. Solo aparece si el cliente habló con Darwin. `compacto`: solo el logo (en la tarjeta del tablero).
export function ChatDarwin({ url, className = 'btn sm', label = 'Chat en Darwin', compacto }: { url: unknown; className?: string; label?: string; compacto?: boolean }) {
  const href = safeUrl(url);
  if (!href) return null;
  return (
    <a className={`${className} chat-darwin${compacto ? ' chat-ico' : ''}`} href={href} target="_blank" rel="noreferrer" title="Chat en Darwin: abrir la conversación del cliente con Darwin"
      aria-label={compacto ? 'Chat en Darwin' : undefined}
      onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}><MarcaDarwin size={compacto ? 15 : 14} />{!compacto && label}</a>
  );
}

// «WhatsApp»: abre el chat de WhatsApp directo con el cliente (su celular), con el logo y los colores de WhatsApp.
export function ChatWhatsApp({ phone, quien, className = 'btn sm', label = 'WhatsApp', compacto }: { phone: unknown; quien?: string; className?: string; label?: string; compacto?: boolean }) {
  const href = whatsappUrl(phone);
  if (!href) return null;
  const title = `Abrir WhatsApp${quien ? ` con ${quien}` : ''} (${String(phone)})`;
  return (
    <a className={`${className} chat-wa${compacto ? ' chat-ico' : ''}`} href={href} target="_blank" rel="noreferrer" title={title}
      aria-label={compacto ? title : undefined}
      onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}><MarcaWhatsApp size={compacto ? 15 : 14} />{!compacto && label}</a>
  );
}

// Un teléfono (celular o fijo) que abre el chat de WhatsApp con ese número, con el ícono para que se entienda adónde lleva.
// Si el número no alcanza para armar el link, queda el texto solo.
export function WhatsAppLink({ phone, children }: { phone: unknown; children?: ReactNode }) {
  const href = whatsappUrl(phone);
  const text = children ?? String(phone ?? '');
  if (!href) return <>{text}</>;
  return (
    <a className="wa-link" href={href} target="_blank" rel="noreferrer" title="Abrir el chat de WhatsApp"
      onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}><Icon name="whatsapp" size={13} /><span className="ellipsis">{text}</span></a>
  );
}

// Esc cancela un formulario o una lista que se abrió dentro de la página (se pone en su onKeyDown). Si un desplegable de
// adentro está abierto, Esc lo cierra primero a él (lo marca con preventDefault). No llega a un cuadro (Modal) de atrás.
export const alEsc = (cancelar: () => void) => (e: React.KeyboardEvent) => {
  if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); cancelar(); }
};
// Campo que guarda al salir de él (sin ✓ ni ✕): Enter guarda (sale del campo) y Esc vuelve al valor de antes, sin guardar.
export const teclasAlSalir = (antes: string) => (e: React.KeyboardEvent<HTMLInputElement>) => {
  if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); e.currentTarget.value = antes; e.currentTarget.blur(); }
};
// Lo mismo cuando el foco no queda adentro (por ejemplo, mientras se arrastra un marcador en el mapa).
export function useEsc(activo: boolean, cancelar: () => void) {
  const cb = useRef(cancelar);
  cb.current = cancelar;
  useEffect(() => {
    if (!activo) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); cb.current(); } };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [activo]);
}

// Edición en el lugar (ficha y vista previa): el dato se cambia por su campo en el mismo renglón, con ✓ y ✕ al lado, sin
// una fila de botones abajo que empuje todo. Enter guarda (en un texto largo, Ctrl+Enter, porque Enter es otra línea) y Esc
// cancela. Si no se cambió nada, un clic afuera también lo cierra; con cambios queda abierto hasta ✓ o ✕, para no perderlos.
export function EditarEnLinea({ children, onGuardar, onCancelar, guardando, sucio, multilinea, sinConfirmar, className = '', confirmar = 'Guardar' }: {
  children: ReactNode; onGuardar: () => void; onCancelar: () => void; guardando?: boolean; sucio?: boolean;
  multilinea?: boolean; sinConfirmar?: boolean; className?: string; confirmar?: string;
}) {
  const ref = useRef<HTMLFormElement>(null);
  const cancelar = useRef(onCancelar);
  cancelar.current = onCancelar;
  useEffect(() => {
    if (sucio) return;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) cancelar.current(); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [sucio]);
  return (
    <form ref={ref} className={`en-linea${multilinea ? ' multi' : ''} ${className}`} onClick={(e) => e.stopPropagation()}
      onSubmit={(e) => { e.preventDefault(); if (!guardando) onGuardar(); }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); onCancelar(); }
        else if (multilinea && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); if (!guardando) onGuardar(); }
      }}>
      <div className="en-linea-campo">{children}</div>
      {!sinConfirmar && <button type="submit" className="btn sm icon primary" disabled={guardando} aria-label={confirmar}
        title={`${confirmar} (${multilinea ? 'Ctrl+Enter' : 'Enter'})`}><Icon name="check" size={15} /></button>}
      <button type="button" className="btn sm icon ghost" disabled={guardando} aria-label="Cancelar" title="Cancelar (Esc)" onClick={onCancelar}><Icon name="x" size={15} /></button>
    </form>
  );
}

// Valor del negocio con el lápiz al lado (vista previa y ficha): se cambia ahí mismo, con el signo de la moneda en el campo.
export function ValorEditable({ record, onSaved }: { record: CrmRecord; onSaved: () => void }) {
  const { meta } = useMeta();
  const toast = useToast();
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState('');
  const [saving, setSaving] = useState(false);
  const shown = fmtMoney(record.props.amount, record.props.deal_currency_code);
  const antes = record.props.amount == null ? '' : String(record.props.amount);
  if (edit) {
    return (
      <EditarEnLinea className="valor-edit" guardando={saving} sucio={v !== antes} onCancelar={() => setEdit(false)} onGuardar={async () => {
        if (v === antes) { setEdit(false); return; }
        setSaving(true);
        try {
          const r = await http<CrmRecord>('PATCH', `/records/deal/${record.id}`, { props: { amount: v === '' ? null : Number(v) } });
          // Con pedidos, el monto sigue su total; cambiarlo a mano lo deja fijo (el servidor marca «Monto a mano»).
          toast(r.props.monto_a_mano === 'true' && record.props.monto_a_mano !== 'true'
            ? 'Valor guardado. Queda «Monto a mano»: el total de los pedidos ya no lo cambia.' : 'Valor guardado');
          setEdit(false);
          onSaved();
        } catch (err) { toast((err as Error).message, true); } finally { setSaving(false); }
      }}>
        <span className="input-afijo"><span>{record.props.deal_currency_code === 'USD' ? 'US$' : '$'}</span>
          <input className="input sm num" type="number" min="0" step="any" autoFocus value={v} aria-label="Valor del negocio" placeholder="0"
            onFocus={(e) => e.target.select()} onChange={(e) => setV(e.target.value)} /></span>
      </EditarEnLinea>
    );
  }
  return (
    <span className="valor">
      {shown || <span className="muted">Sin valor</span>}
      {meta.me.role !== 'viewer' && (
        <button type="button" className="valor-lapiz" title="Cambiar el valor" aria-label="Cambiar el valor del negocio"
          onClick={(e) => { e.stopPropagation(); setV(record.props.amount == null ? '' : String(record.props.amount)); setEdit(true); }}><Icon name="edit" size={14} /></button>
      )}
    </span>
  );
}

// El nombre del registro, arriba de la ficha y de la vista previa, se cambia ahí mismo, sin cuadros ni botones: el texto
// pasa a ser editable con la misma letra y en el mismo lugar (no se mueve nada). Se abre con el lápiz que aparece al lado
// (al pasar el mouse; en el celular queda siempre a la vista) o, en la ficha, tocando el nombre. Enter o un clic afuera
// guarda; Esc deja lo que estaba. Al contacto se le cambian nombre y apellido por separado (con los dos vacíos se ve el
// mail, como hasta ahora). `link`: el nombre sigue llevando a la ficha (vista previa) y se edita solo con el lápiz.
// `edit`/`onEdit`: para abrirlo desde afuera (los tres puntitos).
const CAMPOS_NOMBRE: Record<ObjectType, Array<{ k: string; label: string }>> = {
  contact: [{ k: 'firstname', label: 'Nombre' }, { k: 'lastname', label: 'Apellido' }],
  company: [{ k: 'name', label: 'Nombre de la empresa' }],
  deal: [{ k: 'dealname', label: 'Nombre del negocio' }],
  order: [{ k: 'hs_order_name', label: 'Nombre del pedido' }],
};
export function NombreEditable({ type, record, onSaved, as: H = 'h1', link, edit: editExt, onEdit }: {
  type: ObjectType; record: CrmRecord; onSaved: () => void; as?: 'h1' | 'h2'; link?: string; edit?: boolean; onEdit?: (v: boolean) => void;
}) {
  const { meta } = useMeta();
  const toast = useToast();
  const [editInt, setEditInt] = useState(false);
  const puede = meta.me.role !== 'viewer';
  const edit = puede && (editExt ?? editInt);
  const setEdit = (v: boolean) => { setEditInt(v); onEdit?.(v); };
  const campos = CAMPOS_NOMBRE[type];
  const guardado = () => Object.fromEntries(campos.map((c) => [c.k, record.props[c.k] == null ? '' : String(record.props[c.k])]));
  const [v, setV] = useState<Record<string, string>>(guardado);
  const [error, setError] = useState(false);
  // Mientras guarda (y hasta que llega el registro actualizado) se ve el nombre nuevo, sin volver un instante al viejo.
  const [nuevo, setNuevo] = useState<string | null>(null);
  useEffect(() => setNuevo(null), [record]);
  const cerrado = useRef(false);
  const primero = useRef<HTMLTextAreaElement>(null);
  // Al abrirlo arranca con lo guardado y el cursor al final del primer campo (sin pintar todo de azul).
  useEffect(() => {
    if (!edit) return;
    cerrado.current = false;
    setV(guardado()); setError(false);
    requestAnimationFrame(() => { const el = primero.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } });
  }, [edit]); // eslint-disable-line react-hooks/exhaustive-deps
  const cerrar = () => { cerrado.current = true; setEdit(false); };
  const guardar = async (seguir: boolean) => {
    if (cerrado.current) return;
    const limpio = Object.fromEntries(campos.map((c) => [c.k, (v[c.k] ?? '').trim()]));
    const antes = guardado();
    if (campos.every((c) => limpio[c.k] === antes[c.k].trim())) { cerrar(); return; }
    // Contacto: alcanza con uno de los dos (o ninguno, si tiene mail). Empresa, negocio y pedido necesitan nombre.
    if (type !== 'contact' && !limpio[campos[0].k]) {
      if (seguir) { setError(true); toast('El nombre no puede quedar vacío', true); return; }
      cerrar(); return; // con un clic afuera, queda el que estaba
    }
    cerrar();
    setNuevo(type === 'contact' ? [limpio.firstname, limpio.lastname].filter(Boolean).join(' ') || record.props.email || record.name : limpio[campos[0].k]);
    try {
      await http('PATCH', `/records/${type}/${record.id}`, { props: Object.fromEntries(campos.map((c) => [c.k, limpio[c.k] || null])) });
      toast('Nombre guardado');
      onSaved();
    } catch (err) { setNuevo(null); toast((err as Error).message, true); }
  };
  if (edit) {
    return (
      <H className={`nombre-rec editando${error ? ' error' : ''}`}
        onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) void guardar(false); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); void guardar(true); }
          else if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); cerrar(); }
        }}>
        {campos.map((c, i) => (
          // El campo crece con lo escrito y, si no entra, pasa al renglón de abajo como el título: el texto oculto de al lado
          // le da el tamaño (funciona en todos los navegadores). Es de un solo renglón: Enter guarda y un salto pegado es un espacio.
          <span key={c.k} className="nombre-campo" data-v={v[c.k] || c.label}>
            <textarea ref={i === 0 ? primero : undefined} rows={1} cols={1} value={v[c.k] ?? ''} placeholder={c.label} aria-label={c.label}
              enterKeyHint="done" autoComplete="off" spellCheck={false}
              onChange={(e) => { setError(false); setV((x) => ({ ...x, [c.k]: e.target.value.replace(/\s*\n\s*/g, ' ') })); }} />
          </span>
        ))}
      </H>
    );
  }
  const nombre = nuevo ?? record.name;
  return (
    <H className="nombre-rec">
      {link ? <Link to={link}>{nombre}</Link>
        : <span className={puede ? 'nombre-txt editable' : 'nombre-txt'} title={puede ? 'Tocá para cambiar el nombre' : undefined}
          onClick={puede ? () => setEdit(true) : undefined}>{nombre}</span>}
      {puede && (
        <button type="button" className="nombre-lapiz" title="Cambiar el nombre" aria-label={`Cambiar el nombre de ${nombre}`}
          onClick={(e) => { e.stopPropagation(); setEdit(true); }}><Icon name="edit" size={13} /></button>
      )}
    </H>
  );
}

// La vista previa no deja ver la página de atrás bloqueada: la rueda del mouse fuera del panel desplaza lo que está debajo.
function scrollBehind(e: React.WheelEvent<HTMLDivElement>) {
  const overlay = e.currentTarget;
  overlay.style.pointerEvents = 'none';
  let el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
  overlay.style.pointerEvents = '';
  while (el && el !== document.body) {
    const st = getComputedStyle(el);
    const canY = /(auto|scroll)/.test(st.overflowY) && el.scrollHeight > el.clientHeight;
    const canX = /(auto|scroll)/.test(st.overflowX) && el.scrollWidth > el.clientWidth;
    if ((canY && e.deltaY) || (canX && (e.deltaX || e.shiftKey))) { el.scrollBy({ left: e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX, top: e.shiftKey ? 0 : e.deltaY }); return; }
    el = el.parentElement;
  }
}

// Escape y Tab los maneja solo el diálogo superior, incluso con un modal sobre un panel.
const dialogos: HTMLElement[] = [];
export function useDialogo(onClose: () => void, modal: boolean, inicial?: string) {
  const ref = useRef<HTMLDivElement>(null);
  const origen = useRef(document.activeElement);
  const cerrar = useRef(onClose);
  cerrar.current = onClose;
  useLayoutEffect(() => {
    const panel = ref.current!;
    dialogos.push(panel);
    const controles = () => [...panel.querySelectorAll<HTMLElement>(
      'a[href],button,input,select,textarea,[tabindex],[contenteditable="true"]',
    )].filter((el) => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]')
      && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
    if (!panel.contains(document.activeElement)) {
      const primero = inicial && panel.querySelector<HTMLElement>(inicial);
      (primero || panel).focus({ preventScroll: true });
    }
    const tecla = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || dialogos.at(-1) !== panel) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        cerrar.current();
      } else if (modal && e.key === 'Tab') {
        const lista = controles();
        const actual = document.activeElement;
        const primero = lista[0], ultimo = lista.at(-1);
        if (!panel.contains(actual) || actual === panel || (actual instanceof HTMLElement && actual.tabIndex < 0) || actual === (e.shiftKey ? primero : ultimo)) {
          e.preventDefault();
          ((e.shiftKey ? ultimo : primero) ?? panel).focus();
        }
      }
    };
    window.addEventListener('keydown', tecla);
    return () => {
      window.removeEventListener('keydown', tecla);
      const arriba = dialogos.at(-1) === panel;
      dialogos.splice(dialogos.indexOf(panel), 1);
      const previo = origen.current;
      if (arriba && previo instanceof HTMLElement) queueMicrotask(() => {
        if (!panel.isConnected && previo.isConnected && document.activeElement === document.body) previo.focus({ preventScroll: true });
      });
    };
  }, [modal]);
  return ref;
}

// Menús que flotan en un portal: Tab no debe accionar un campo que quedó debajo.
export function useFocoFlotante(abierto: boolean, panel: React.RefObject<HTMLElement>, ancla: React.RefObject<HTMLElement>, cerrar: () => void) {
  const cierre = useRef(cerrar);
  cierre.current = cerrar;
  useLayoutEffect(() => {
    const nodo = panel.current;
    if (!abierto || !nodo) return;
    const origen = ancla.current;
    const opciones = () => [...nodo.querySelectorAll<HTMLElement>('button,input,textarea,select,[tabindex="0"]')]
      .filter((el) => !el.matches(':disabled') && el.getClientRects().length);
    if (!nodo.contains(document.activeElement)) opciones()[0]?.focus({ preventScroll: true });
    const tecla = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented || !nodo.contains(e.target as Node)) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cierre.current(); }
      if (e.key !== 'Tab') return;
      const lista = opciones();
      if (document.activeElement !== (e.shiftKey ? lista[0] : lista.at(-1))) return;
      e.preventDefault();
      e.stopPropagation();
      if (nodo.tagName === 'FORM') (e.shiftKey ? lista.at(-1) : lista[0])?.focus();
      else cierre.current();
    };
    nodo.addEventListener('keydown', tecla);
    return () => {
      nodo.removeEventListener('keydown', tecla);
      queueMicrotask(() => {
        if (!nodo.isConnected && origen?.isConnected && document.activeElement === document.body) origen.focus({ preventScroll: true });
      });
    };
  }, [abierto, panel, ancla]);
}

// React Router no dispara beforeunload al usar Atrás dentro de la app. Si se cancela la
// salida, restaurar la entrada original sin desmontar el formulario ni añadir pasos extra.
const salidas: Array<(e: PopStateEvent) => void> = [];
// Instalar antes de BrowserRouter: en window algunos navegadores despachan en orden de registro.
window.addEventListener('popstate', (e) => salidas.at(-1)?.(e), true);

export function useProtegerSalida(cambiado: boolean, guardando: boolean) {
  useEffect(() => {
    if (!cambiado && !guardando) return;
    const indice = history.state?.idx;
    const permitir = () => !guardando && window.confirm('Hay cambios sin guardar. ¿Descartarlos y salir?');
    const avisar = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    const volver = (e: PopStateEvent) => {
      const destino = e.state?.idx;
      // Las hojas móviles tienen un paso propio con el mismo índice.
      if (indice == null || destino == null || indice === destino || permitir()) return;
      e.stopImmediatePropagation();
      history.go(indice - destino);
    };
    const enlace = (e: MouseEvent) => {
      const a = e.target instanceof Element ? e.target.closest('a[href]') : null;
      if (!(a instanceof HTMLAnchorElement) || a.target || a.download || e.ctrlKey || e.metaKey || e.shiftKey ||
        e.button !== 0 || a.origin !== location.origin || a.pathname + a.search === location.pathname + location.search) return;
      if (!permitir()) { e.preventDefault(); e.stopImmediatePropagation(); }
    };
    window.addEventListener('beforeunload', avisar);
    salidas.push(volver);
    document.addEventListener('click', enlace, true);
    return () => {
      window.removeEventListener('beforeunload', avisar);
      salidas.splice(salidas.indexOf(volver), 1);
      document.removeEventListener('click', enlace, true);
    };
  }, [cambiado, guardando]);
}

// Los valores iniciales incluyen los datos precargados y las relaciones de la ficha de origen.
export function useCierreAlta(datos: unknown, guardando: boolean, onClose: () => void, listo = true) {
  // Un campo opcional que se completó y volvió a quedar vacío equivale al que nunca se tocó.
  const actual = JSON.stringify(datos, (_, v) => v == null || v === '' || (Array.isArray(v) && !v.length) ? undefined : v) ?? '';
  // El primer estado de un formulario de edición puede llegar del servidor.
  const original = useRef(listo ? actual : undefined);
  useLayoutEffect(() => { if (listo) original.current ??= actual; }, [listo, actual]);
  const cambiado = listo && original.current !== undefined && actual !== original.current;
  useProtegerSalida(cambiado, guardando);
  return () => {
    if (guardando || (cambiado && !window.confirm('Hay cambios sin guardar. ¿Descartarlos y cerrar?'))) return false;
    onClose();
    return true;
  };
}

export function AvisoError({ mensaje, reintentar }: { mensaje: string; reintentar: () => void }) {
  return <div className="aviso bad fallo-carga" role="alert">
    <span>{mensaje}</span><button type="button" className="btn sm" onClick={reintentar}>Reintentar</button>
  </div>;
}

export function ErrorAlta({ mensaje }: { mensaje: string }) {
  const aviso = useRef<HTMLDivElement>(null);
  useEffect(() => { aviso.current?.focus(); }, [mensaje]);
  return <div ref={aviso} tabIndex={-1} className="aviso bad" role="alert">{mensaje}</div>;
}

// `aside`: un panel pegado a la izquierda del lateral (la conversación del pedido en la vista previa). `actions`: botones
// en la cabecera, antes de la cruz.
export function Drawer({ title, onClose, children, footer, clear, aside, actions }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; clear?: boolean; aside?: ReactNode; actions?: ReactNode }) {
  const panel = useDialogo(onClose, !clear);
  return (
    // Clic fuera del panel: se cierra (en todas las vistas previas y en los paneles laterales). Afuera, el mouse muestra
    // un círculo con una cruz. La rueda sigue moviendo la lista o el tablero de atrás.
    <div className={`overlay drawer-overlay${clear ? ' clear' : ''}`} onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      onWheel={clear ? (e) => { if (e.target === e.currentTarget) scrollBehind(e) } : undefined}>
      {aside && <div className="drawer-aside">{aside}</div>}
      <div className="drawer" role="dialog" aria-label={title} ref={panel} tabIndex={-1} aria-modal={!clear || undefined}>
        <div className="drawer-head"><h2>{title}</h2>{actions}<button className="btn ghost icon" onClick={onClose} aria-label="Cerrar"><Icon name="x" size={18} /></button></div>
        <div className="drawer-body">{children}</div>
        {footer && <div className="drawer-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose?: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const panel = useDialogo(onClose ?? (() => {}), true);
  return (
    <div className="overlay center" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-label={title} ref={panel} tabIndex={-1} aria-modal="true">
        <div className="modal-head"><h2>{title}</h2>{onClose && <button className="btn ghost icon" onClick={onClose} aria-label="Cerrar"><Icon name="x" size={18} /></button>}</div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

// Campo de edición según el tipo de propiedad.
export function PropertyInput({ prop, value, onChange, autoFocus, type, onCerrar, errorId }: {
  prop: Property; value: any; onChange: (v: any) => void; autoFocus?: boolean; type: ObjectType; onCerrar?: () => void; errorId?: string;
}) {
  const { meta } = useMeta();
  const error = { 'aria-invalid': errorId ? true : undefined, 'aria-describedby': errorId };
  const v = value ?? '';
  if (prop.name === 'pipeline' && type === 'deal') {
    return (
      <Select className="input" value={v} onChange={(e) => onChange(e.target.value)} {...error} autoFocus={autoFocus}>
        {meta.pipelines.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
      </Select>
    );
  }
  switch (prop.type) {
    case 'owner': {
      // Una vendedora: ella, a quienes atiende como back office y su equipo si es gerenta (el servidor no deja otros).
      const posibles = propietariosPosibles(meta);
      return (
        <Select className="input" value={v} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)} {...error} autoFocus={autoFocus} onCerrar={onCerrar}>
          <option value="">Sin asignar</option>
          {meta.users.filter((u) => u.id === Number(v) || (u.active && (!posibles || posibles.has(u.id)))).map((u) => <option key={u.id} value={u.id}>{userOption(u)}</option>)}
        </Select>
      );
    }
    case 'enum':
    case 'bool':
      return (
        <Select className="input" value={v} onChange={(e) => onChange(e.target.value || null)} {...error} autoFocus={autoFocus} onCerrar={onCerrar}>
          <option value="">—</option>
          {(prop.type === 'bool' && !prop.options.length ? [{ value: 'true', label: 'Sí' }, { value: 'false', label: 'No' }] : prop.options)
            .map((o) => <option key={o.value} value={o.value}>{type === 'order' && prop.name === 'hs_pipeline_stage' ? <><EtapaIcono value={o.value} />{o.label}</> : o.label}</option>)}
        </Select>
      );
    case 'multienum': {
      const sel = new Set(String(v).split(';').filter(Boolean));
      return (
        <div className="stack" style={{ maxHeight: 180, overflow: 'auto' }}>
          {prop.options.map((o) => (
            <label key={o.value} className="row small">
              <input {...error} type="checkbox" checked={sel.has(o.value)} onChange={(e) => {
                e.target.checked ? sel.add(o.value) : sel.delete(o.value);
                onChange([...sel].join(';') || null);
              }} />{o.label}
            </label>
          ))}
        </div>
      );
    }
    case 'number':
    case 'currency':
      return <input className="input num" type="number" step="any" value={v} onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))} {...error} autoFocus={autoFocus} />;
    case 'date':
      return <input className="input" type="date" value={String(v).slice(0, 10)} onChange={(e) => onChange(e.target.value || null)} {...error} autoFocus={autoFocus} />;
    case 'datetime':
      return <input className="input" type="datetime-local" value={v ? toLocalInput(v) : ''} onChange={(e) => onChange(e.target.value ? new Date(e.target.value).toISOString() : null)} {...error} autoFocus={autoFocus} />;
    case 'text':
      return <textarea className="input" value={v} onChange={(e) => onChange(e.target.value)} {...error} autoFocus={autoFocus} />;
    default:
      if (prop.name === 'dealstage') return <StageSelect errorId={errorId} value={v} onChange={onChange} />;
      return <input className="input" type={prop.type === 'email' ? 'email' : prop.type === 'url' ? 'url' : 'text'} value={v} onChange={(e) => onChange(e.target.value)} {...error} autoFocus={autoFocus} />;
  }
}

export function toLocalInput(v: string) {
  const d = new Date(v);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function StageSelect({ value, onChange, pipelineId, only, errorId }: { errorId?: string; value: string; onChange: (v: string) => void; pipelineId?: string; only?: string[] }) {
  const { meta } = useMeta();
  const pipes = (pipelineId ? meta.pipelines.filter((p) => p.id === pipelineId) : meta.pipelines)
    .map((p) => (only?.length ? { ...p, stages: p.stages.filter((s) => only.includes(s.id)) } : p));
  return (
    <Select className="input" aria-invalid={errorId ? true : undefined} aria-describedby={errorId} value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
      {pipes.map((p) => (
        <optgroup key={p.id} label={p.label}>
          {p.stages.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
        </optgroup>
      ))}
    </Select>
  );
}

// Buscador de registros para asociar.
export function RecordPicker({ type, onPick, exclude = [], placeholder }: { type: ObjectType; onPick: (r: CrmRecord) => void; exclude?: number[]; placeholder?: string }) {
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 250);
  const consulta = useConsulta<{ results: CrmRecord[] }>(q === dq
    ? `/records/${type}${qs({ q: dq, limit: 8, sort: dq ? 'name' : undefined, dir: 'asc' })}` : null);
  const res = (consulta.data?.results ?? []).filter((r) => !exclude.includes(r.id));
  return (
    <div className="stack">
      <div className="search"><Icon name="search" /><input className="input" autoFocus placeholder={placeholder ?? `Buscar ${OBJECTS[type].plural.toLowerCase()}…`} value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <div className="stack" style={{ gap: 2 }}>
        {consulta.loading && <span className="muted small" role="status">Buscando…</span>}
        {consulta.error && <AvisoError mensaje={consulta.error} reintentar={consulta.reload} />}
        {res.map((r) => (
          // Los nombres largos se cortan con «…» dentro del ancho del panel (el nombre completo, al pasar el mouse).
          <button key={r.id} className="btn ghost picker-opt" title={r.name} onClick={() => onPick(r)}>
            <Avatar name={r.name} type={type} domain={r.props.domain} email={r.props.email} />
            <span className="picker-txt">
              <span className="ellipsis">{r.name}</span>
              <span className="small muted ellipsis">{r.props.email || r.props.domain || r.props.amount || ''}</span>
            </span>
          </button>
        ))}
        {!consulta.loading && !consulta.error && !res.length && <div className="muted small">Sin resultados.</div>}
      </div>
    </div>
  );
}

// Al crear algo se lo puede asociar con registros que ya existen de los otros tres objetos (pedido de Rodrigo del 10/11/2026).
const ASOCIABLES: Record<ObjectType, ObjectType[]> = {
  deal: ['company', 'contact', 'order'],
  contact: ['company', 'deal', 'order'],
  company: ['contact', 'deal', 'order'],
  order: ['company', 'contact', 'deal'],
};

// Alta de registro: propiedades del formulario de creación y asociaciones con lo que ya existe. `associateWith` es el
// registro desde cuya ficha se crea: queda asociado siempre y no se puede quitar.
export function CreateRecord({ type, onClose, onCreated, associateWith, defaults }: {
  type: ObjectType; onClose: () => void; onCreated?: (r: CrmRecord) => void; associateWith?: CrmRecord; defaults?: Record<string, any>;
}) {
  const { meta } = useMeta();
  const toast = useToast();
  const navigate = useNavigate();
  const firstStage = (pid: string) => {
    const p = meta.pipelines.find((x) => x.id === pid);
    const allowed = p?.config.rules?.create_stages ?? [];
    return (allowed.length ? p?.stages.find((s) => allowed.includes(s.id)) : p?.stages[0])?.id;
  };
  const [form, setForm] = useState<Record<string, any>>(() => {
    const init: Record<string, any> = { owner_id: meta.me.id, ...defaults };
    if (type === 'deal') {
      init.pipeline = defaults?.pipeline ?? defaultPipeline(meta)?.id;
      init.dealstage = defaults?.dealstage ?? firstStage(init.pipeline);
    }
    return init;
  });
  const [picked, setPicked] = useState<Record<ObjectType, CrmRecord[]>>({ contact: [], company: [], deal: [], order: [] });
  const [picking, setPicking] = useState<ObjectType | null>(null);
  const fijo = (t: ObjectType) => (associateWith?.type === t ? [associateWith] : []);
  const elegidos = (t: ObjectType) => [...fijo(t), ...picked[t]];
  const pipeline = type === 'deal' ? meta.pipelines.find((p) => p.id === form.pipeline) : undefined;
  const stage = pipeline?.stages.find((s) => s.id === form.dealstage);
  // Con contactos elegidos decide el servidor: cuenta la empresa principal de cada uno.
  const needsCompany = !!pipeline?.config.rules?.require_company;
  // Campos del alta + los que pide la etapa elegida (propiedades condicionales).
  const fields = useMemo(() => {
    const base = propsOf(meta, type).filter((p) => p.in_create_form || p.required);
    const extra = (stage?.config.required_props ?? []).map((n) => propOf(meta, type, n)).filter((p): p is Property => !!p && !base.includes(p));
    return [...base, ...extra];
  }, [meta, type, stage]);
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: any) => setForm((f) => {
    const next = { ...f, [k]: v };
    if (k === 'pipeline') next.dealstage = firstStage(v);
    return next;
  });
  // Un pedido va en un solo negocio: un pedido nuevo admite uno, y a un negocio nuevo no se le suma un pedido que ya está en otro.
  const tope = (t: ObjectType) => (type === 'order' && t === 'deal' ? 1 : Infinity);
  const elegir = async (t: ObjectType, r: CrmRecord) => {
    if (type === 'deal' && t === 'order') {
      const res = await http<{ associations: Record<ObjectType, CrmRecord[]> }>('GET', `/records/order/${r.id}`).catch(() => null);
      const otro = res?.associations.deal[0];
      if (otro) { toast(`El pedido «${r.name}» ya está en el negocio «${otro.name}». Un pedido va en un solo negocio.`, true); return; }
    }
    setPicked((p) => ({ ...p, [t]: [...p[t], r] }));
    // Al elegir se cierra el buscador (y se borra lo escrito): queda solo el elegido con «Quitar». Para sumar otro, «Asociar» de nuevo.
    setPicking(null);
  };
  const quitar = (t: ObjectType, id: number) => setPicked((p) => ({ ...p, [t]: p[t].filter((x) => x.id !== id) }));
  const cerrar = useCierreAlta({ form, picked }, busy, onClose);
  const [validar, setValidar] = useState(false);
  const [error, setError] = useState('');
  const id = useId();
  const faltan = new Set(fields.filter((p) => p.required && p.name !== 'dealstage' &&
    (form[p.name] == null || String(form[p.name]).trim() === '')).map((p) => p.name));
  if (stage) for (const k of faltanObligatorias(stage, form)) faltan.add(k);
  const faltaEmpresa = needsCompany && !elegidos('company').length && !elegidos('contact').length;
  const invalidos = [...faltan].map((k) => ({ k, label: propOf(meta, type, k)?.label ?? k }));
  if (faltaEmpresa) invalidos.push({ k: '__empresa', label: 'Empresa asociada' });
  const irAlCampo = (k: string) => {
    const campo = document.getElementById(`${id}-campo-${k}`);
    campo?.querySelector<HTMLElement>('input,textarea,button')?.focus();
    campo?.scrollIntoView({ block: 'nearest' });
  };
  const save = async (openAfter: boolean) => {
    if (busy) return;
    setError('');
    setValidar(true);
    if (invalidos.length) {
      requestAnimationFrame(() => irAlCampo(invalidos[0].k));
      return;
    }
    setBusy(true);
    try {
      const assoc = [associateWith?.id, ...ASOCIABLES[type].flatMap((t) => picked[t].map((r) => r.id))].filter(Boolean) as number[];
      const rec = await http<CrmRecord>('POST', `/records/${type}`, { props: form, associations: assoc });
      toast(`${OBJECTS[type].single} creado`);
      onCreated?.(rec);
      onClose();
      if (openAfter) navigate(recordUrl(type, rec.id));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer title={OBJECTS[type].create} onClose={cerrar} footer={<>
      <button className="btn" disabled={busy} onClick={cerrar}>Cancelar</button>
      <button className="btn" disabled={busy} onClick={() => save(false)}>Crear</button>
      <button className="btn primary" disabled={busy} onClick={() => save(true)}>Crear y abrir</button>
    </>}>
      {error && <ErrorAlta mensaje={error} />}
      {validar && invalidos.length > 0 && (
        <div role="alert" className="aviso bad row wrap">
          Completá los datos obligatorios
          {invalidos.map(({ k, label }) => <button type="button" className="link-btn" key={k} onClick={() => irAlCampo(k)}>{label}</button>)}
        </div>
      )}
      {fields.map((p) => {
        const errorId = validar && faltan.has(p.name) ? `${id}-error-${p.name}` : undefined;
        return (
          <label key={p.name} className="field" id={`${id}-campo-${p.name}`}>{p.label}{p.required || stage?.config.required_props?.includes(p.name) ? ' *' : ''}
            {p.name === 'dealstage'
              ? <StageSelect errorId={errorId} value={form.dealstage} onChange={(v) => set('dealstage', v)} pipelineId={form.pipeline} only={pipeline?.config.rules?.create_stages} />
              : <PropertyInput errorId={errorId} prop={p} type={type} value={form[p.name]} onChange={(v) => set(p.name, v)} />}
            {errorId && <span id={errorId} className="campo-error">{p.name === 'amount' && stage?.config.required_props?.includes('amount') ? 'Ingresá un valor mayor que cero.' : 'Este dato es obligatorio.'}</span>}
          </label>
        );
      })}
      <div className="create-assoc">
        <div className="create-assoc-title">Asociar con</div>
        {ASOCIABLES[type].map((t) => {
          const lista = elegidos(t);
          const obligatoria = t === 'company' && needsCompany;
          return (
            <div key={t} className="create-assoc-group" id={obligatoria ? `${id}-campo-__empresa` : undefined}>
              <div className="row">
                <span className="grow">{OBJECTS[t].plural}{obligatoria ? ' *' : ''}
                  {obligatoria && !lista.length && <span className="small muted"> · obligatoria en este pipeline (o un contacto con empresa)</span>}
                  {tope(t) === 1 && <span className="small muted"> · uno solo</span>}</span>
                {lista.length < tope(t) && (
                  <button className="btn sm ghost" aria-describedby={validar && obligatoria && faltaEmpresa ? `${id}-error-empresa` : undefined} onClick={() => setPicking(picking === t ? null : t)}>
                    {picking === t ? 'Cerrar' : <><Icon name="plus" size={14} /> Asociar</>}
                  </button>
                )}
              </div>
              {validar && obligatoria && faltaEmpresa && <span className="campo-error" id={`${id}-error-empresa`}>Asociá una empresa o un contacto con empresa.</span>}
              {lista.map((r) => (
                <div key={r.id} className="row create-assoc-item">
                  <Avatar name={r.name} type={t} domain={r.props?.domain} email={r.props?.email} />
                  <span className="grow ellipsis">{r.name}</span>
                  {r.id === associateWith?.id
                    ? <span className="small muted">Desde la ficha</span>
                    : <button className="btn sm ghost" aria-label={`Quitar ${r.name}`} onClick={() => quitar(t, r.id)}>Quitar</button>}
                </div>
              ))}
              {picking === t && (
                <RecordPicker type={t} exclude={lista.map((r) => r.id)} onPick={(r) => elegir(t, r)}
                  placeholder={`Buscar ${OBJECTS[t].plural.toLowerCase()} existentes…`} />
              )}
            </div>
          );
        })}
      </div>
    </Drawer>
  );
}

// ---------- Filtros ----------

export const OPS: Record<string, Array<[string, string]>> = {
  text: [['contains', 'contiene'], ['eq', 'es igual a'], ['neq', 'no es'], ['not_contains', 'no contiene'], ['known', 'tiene valor'], ['unknown', 'está vacío']],
  enum: [['in', 'es alguno de'], ['not_in', 'no es ninguno de'], ['known', 'tiene valor'], ['unknown', 'está vacío']],
  number: [['gte', 'mayor o igual a'], ['lte', 'menor o igual a'], ['eq', 'igual a'], ['between', 'entre'], ['known', 'tiene valor'], ['unknown', 'está vacío']],
  date: [['within_last', 'en los últimos (días)'], ['within_next', 'en los próximos (días)'], ['before_days_ago', 'hace más de (días)'], ['between', 'entre'], ['gte', 'desde'], ['lte', 'hasta'], ['known', 'tiene valor'], ['unknown', 'está vacío']],
};
// Operadores que pueden venir de reglas o de la API aunque no estén en el desplegable de ese tipo de propiedad.
const OP_WORDS: Record<string, string> = { eq: 'es', neq: 'no es', gt: 'mayor a', lt: 'menor a', gte: 'desde', lte: 'hasta', in: 'es alguno de', not_in: 'no es ninguno de' };
export function opsFor(p?: { type: string; name: string }) {
  if (!p) return OPS.text;
  if (['enum', 'bool', 'owner', 'multienum'].includes(p.type) || p.name === 'dealstage' || p.name === 'pipeline') return OPS.enum;
  if (['number', 'currency'].includes(p.type)) return OPS.number;
  if (['date', 'datetime'].includes(p.type)) return OPS.date;
  return OPS.text;
}

// Lo que se puede filtrar: las propiedades del objeto, «Etiqueta» (si tiene) y datos del asociado
// («Empresa · Tipo de empresa», «Contacto · Origen»…), como el bloque «Asociación» de los filtros de HubSpot.
const ASSOC_FILTERS: Partial<Record<ObjectType, Array<[ObjectType, string]>>> = {
  deal: [['company', 'Empresa'], ['contact', 'Contacto']], contact: [['company', 'Empresa']], company: [['deal', 'Negocio'], ['contact', 'Contacto']], order: [['contact', 'Contacto'], ['company', 'Empresa']],
};
export function filterableProps(meta: Meta, type: ObjectType) {
  const own = propsOf(meta, type).filter((p) => !['source'].includes(p.name));
  const tags = meta.tags?.filter((t) => t.object_type === type) ?? [];
  const tagProp: Property[] = tags.length ? [{ ...own[0], name: '__tag', label: 'Etiqueta', type: 'enum', options: tags.map((t) => ({ value: String(t.id), label: t.name })), group_name: 'Etiquetas' }] : [];
  const assoc = (ASSOC_FILTERS[type] ?? []).flatMap(([t, l]) => propsOf(meta, t)
    .filter((p) => !['source', 'pipeline', 'dealstage'].includes(p.name) && !p.name.startsWith('num_'))
    .map((p) => ({ ...p, name: `${t}.${p.name}`, label: `${l} · ${p.label}`, group_name: `${l} asociada` })));
  const unidadProp: Property = { ...own[0], name: '__unidad', label: 'Unidad de negocio', type: 'enum', options: UNIDADES.map((u) => ({ value: u.key, label: u.label })), group_name: 'Unidad de negocio' };
  return [...own, unidadProp, ...tagProp, ...assoc];
}

export function optionsFor(meta: Meta, type: ObjectType, p: Property) {
  if (p.type === 'owner') return [{ value: 'me', label: 'Yo' }, ...meta.users.filter((u) => !u.deleted_at).map((u) => ({ value: String(u.id), label: u.name }))];
  if (p.name === 'pipeline') return meta.pipelines.map((x) => ({ value: x.id, label: x.label }));
  if (p.name === 'dealstage') return meta.pipelines.flatMap((x) => x.stages.map((s) => ({ value: s.id, label: `${s.label} · ${x.label}` })));
  if (p.type === 'bool' && !p.options.length) return [{ value: 'true', label: 'Sí' }, { value: 'false', label: 'No' }];
  void type;
  return p.options;
}

export function FilterRow({ type, f, onChange, onRemove }: { type: ObjectType; f: Filter; onChange: (f: Filter) => void; onRemove: () => void }) {
  const { meta } = useMeta();
  const props = filterableProps(meta, type);
  const p = props.find((x) => x.name === f.prop);
  const ops = opsFor(p);
  const needsValue = !['known', 'unknown'].includes(f.op);
  const opts = p ? optionsFor(meta, type, p) : [];
  const esFecha = !!p && ['date', 'datetime'].includes(p.type);
  return (
    <div className="filter-row">
      <Select className="input" value={f.prop} onChange={(e) => {
        const np = props.find((x) => x.name === e.target.value);
        onChange({ prop: e.target.value, op: opsFor(np)[0][0] });
      }}>
        {props.map((x) => <option key={x.name} value={x.name}>{x.label}</option>)}
      </Select>
      <Select className="input" value={f.op} onChange={(e) => onChange({ ...f, op: e.target.value })}>
        {ops.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </Select>
      {needsValue ? (
        (f.op === 'in' || f.op === 'not_in') ? (
          <MultiPick options={opts} values={(f.values ?? []).map(String)} onChange={(values) => onChange({ ...f, values })} />
        ) : f.op === 'between' && esFecha ? (
          // Rango entre dos días con el calendario del Hub (15/12/2026); el «hasta» incluye todo ese día.
          <BotonRango className="input fecha-btn" label="Elegir fechas" valor={f.value ? { desde: String(f.value).slice(0, 10), hasta: String(f.high ?? '').slice(0, 10) || undefined } : null}
            onElegir={(r) => onChange({ ...f, value: r.desde, high: `${r.hasta}T23:59:59.999Z` })}>
            {f.value ? `${fechaCorta(String(f.value).slice(0, 10))} al ${fechaCorta(String(f.high ?? '').slice(0, 10))}` : 'Elegir fechas'}<Icon name="calendar" size={14} />
          </BotonRango>
        ) : esFecha && ['gte', 'lte'].includes(f.op) ? (
          <SelectorFecha className="input fecha-btn" label={f.op === 'gte' ? 'Desde' : 'Hasta'} valor={f.value ? String(f.value).slice(0, 10) : null}
            onElegir={(v) => onChange({ ...f, value: v || undefined })}>
            {f.value ? fechaCorta(String(f.value).slice(0, 10)) : 'Elegir día'}<Icon name="calendar" size={14} />
          </SelectorFecha>
        ) : f.op === 'between' ? (
          <div className="row"><input className="input" value={String(f.value ?? '')} onChange={(e) => onChange({ ...f, value: e.target.value })} /><input className="input" value={String(f.high ?? '')} onChange={(e) => onChange({ ...f, high: e.target.value })} /></div>
        ) : (
          <input className="input" type="text" value={String(f.value ?? '')} onChange={(e) => onChange({ ...f, value: e.target.value })} />
        )
      ) : <span />}
      <button className="btn ghost icon" onClick={onRemove} aria-label="Quitar filtro"><Icon name="x" size={16} /></button>
    </div>
  );
}

// `resumen`: lo que se lee en el botón en lugar de la lista de lo elegido (por ejemplo, «Todos»).
// Lista para marcar varias opciones. La lista flota sobre la pantalla (como el desplegable del DS, `useFloating`), así no la
// corta una tabla con su propio desplazamiento ni hace crecer la página.
// `pie`: algo debajo de las opciones (por ejemplo, «Volver a según sus equipos»).
export function MultiPick({ options, values, onChange, small, resumen, title, ariaLabel, pie, guardando }: { options: { value: string; label: string }[]; values: string[]; onChange: (v: string[]) => void; small?: boolean; resumen?: string; title?: string; ariaLabel?: string; pie?: ReactNode; guardando?: boolean }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const { style } = useFloating(btn, pop, open, () => setOpen(false));
  useFocoFlotante(open, pop, btn, () => setOpen(false));
  useEffect(() => {
    if (!open) return;
    const fuera = (e: MouseEvent) => { const t = e.target as Node; if (!btn.current?.contains(t) && !pop.current?.contains(t)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); btn.current?.focus(); } };
    document.addEventListener('mousedown', fuera);
    document.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('mousedown', fuera); document.removeEventListener('keydown', esc, true); };
  }, [open]);
  const lista = values.map((v) => options.find((o) => o.value === v)?.label ?? v).join(', ');
  const label = resumen ?? (values.length ? lista : 'Elegir…');
  return (
    <div className="multipick">
      <button ref={btn} type="button" className={`input select-like ellipsis${small ? ' sm' : ''}${values.length ? '' : ' placeholder'}${open ? ' open' : ''}`} onClick={() => setOpen(!open)}
        aria-expanded={open} disabled={guardando && !open} aria-label={ariaLabel} title={title ?? (values.length ? lista : undefined)}><span className="select-value">{label}</span></button>
      {open && createPortal(
        <div ref={pop} className="popover multipick-pop" style={style} role="group" aria-busy={guardando} aria-label={ariaLabel ?? title ?? label}>
          {options.map((o) => (
            <label key={o.value} className="opt small">
              <input type="checkbox" aria-disabled={guardando} checked={values.includes(o.value)} onChange={(e) => !guardando && onChange(e.target.checked ? [...values, o.value] : values.filter((v) => v !== o.value))} />
              {o.label}
            </label>
          ))}
          {pie && <div className="multipick-pie">{pie}</div>}
        </div>, btn.current?.closest('[aria-modal="true"]') ?? document.body)}
    </div>
  );
}

export function describeFilter(meta: Meta, type: ObjectType, f: Filter) {
  const p = propOf(meta, type, f.prop) ?? filterableProps(meta, type).find((x) => x.name === f.prop);
  const op = opsFor(p).find(([v]) => v === f.op)?.[1] ?? OP_WORDS[f.op] ?? f.op;
  const opts = p ? optionsFor(meta, type, p) : [];
  const esFecha = !!p && ['date', 'datetime'].includes(p.type) && typeof f.value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(f.value);
  const val = f.values ? f.values.map((v) => opts.find((o) => o.value === String(v))?.label ?? v).join(', ')
    : esFecha && f.op === 'between' ? `${fechaCorta(String(f.value).slice(0, 10))} y ${fechaCorta(String(f.high ?? '').slice(0, 10))}`
    : esFecha ? fechaCorta(String(f.value).slice(0, 10)) : f.value ?? '';
  return `${p?.label ?? f.prop} ${op} ${val}`.trim();
}

// Estado del cliente (lo calcula el CRM con las compras de Finnegans) como etiqueta de color.
export function EstadoCliente({ value }: { value: string }) {
  const slug = value.toLowerCase().normalize('NFD').replace(/[^a-z]+/g, '-');
  return <span className={`estado-cliente ec-${slug}`}>{value}</span>;
}

// Estado de entrega del pedido según sus remitos leídos (remitos.ts).
const ENTREGA: Record<string, [string, string]> = {
  completa: ['Completa', 'ok'], parcial: ['Faltan entregas', 'warn'], diferencias: ['Con diferencias', 'bad'],
  cerrada_con_faltante: ['Finalizada con faltante', 'info'], falta_remito: ['Falta el remito', 'warn'], por_revisar: ['Remito por revisar', 'info'],
};
export function EstadoEntrega({ value, title }: { value: unknown; title?: string }) {
  const e = ENTREGA[String(value ?? '')];
  if (!e) return null;
  return <span className={`tag ${e[1]} estado-entrega`} title={title}>{e[0]}</span>;
}

// Unidad de negocio con su ícono y su color.
// Cada unidad con su logo (pedido de Rodrigo del 20/11/2026): formas.shop, «corporate» con el moño sobre la «a» y No Estrés, en
// web/public/unidades, con una versión para fondo claro y otra para el tema oscuro (styles.css, .unidad-logo).
// La versión circular de cada una (compacta): Shop, el círculo navy de su design system con una «S» y el moño verde
// arriba; Corporate, el disco con degradé verde del isotipo de Formas con una «C» y el moño blanco; No Estrés, la manito
// sobre el verde de su manual de marca. Las iniciales para que Shop y Corporate se distingan sin depender del color.
const CIRCULO: Record<UnidadKey, string> = { shop: '/unidades/shop-circulo.png', corporate: '/unidades/corporate-circulo.png', noestres: '/unidades/noestres-circulo.png' };
// «★ Evento» (pedido de Producción del 10/12/2026): el mismo chip en el Cronograma y en Producción, para que un pedido que
// es un evento se vea igual en todo el Hub. Sale de tipo_de_pedido = EVENTO.
export function ChipEvento() {
  return <span className="cr-evento" title="El pedido es un evento"><svg viewBox="0 0 24 24" width="10" height="10" aria-hidden="true"><path fill="currentColor" d="M12 2l3 7 7 .6-5.3 4.7 1.7 7.2L12 17.8 5.6 21.5l1.7-7.2L2 9.6 9 9z" /></svg>Evento</span>;
}

export function UnidadBadge({ k, compact }: { k: UnidadKey; compact?: boolean }) {
  const u = UNIDADES.find((x) => x.key === k);
  if (!u) return null;
  if (compact) return <img className="unidad-circulo" src={CIRCULO[u.key]} alt={u.label} title={u.label} draggable={false} />;
  return (
    <span className={`unidad u-${u.key}${compact ? ' compact' : ''}`} title={u.label} role="img" aria-label={u.label}>
      <img className="unidad-logo claro" src={`/unidades/${u.key}-claro.png`} alt="" draggable={false} />
      <img className="unidad-logo oscuro" src={`/unidades/${u.key}-oscuro.png`} alt="" draggable={false} />
    </span>
  );
}

// Ancho de las columnas, como en HubSpot: se arrastra el borde derecho del encabezado; doble clic vuelve al automático.
// `onCommit` recibe los anchos nuevos al soltar (las listas los guardan en la vista).
export function useDensidad() {
  const [compacta, setCompacta] = useState(() => {
    try { return localStorage.getItem('crm.tabla.compacta') === '1'; } catch { return false; }
  });
  const boton = <button type="button" className="btn qf-btn densidad" aria-pressed={compacta}
    title="Reducir el espacio entre filas y columnas" onClick={() => {
      setCompacta(!compacta);
      try { localStorage.setItem('crm.tabla.compacta', compacta ? '0' : '1'); } catch { /* sin memoria */ }
    }}>Compacta</button>;
  return { boton, clase: compacta ? ' densa' : '' };
}

export function useColumnResize(widths: Record<string, number> | undefined, onCommit: (w: Record<string, number>) => void) {
  const [live, setLive] = useState<{ col: string; w: number } | null>(null);
  const eff = live ? { ...(widths ?? {}), [live.col]: live.w } : widths ?? {};
  const start = (col: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const th = (e.currentTarget as HTMLElement).closest('th');
    if (!th) return;
    const x0 = e.clientX;
    const w0 = th.getBoundingClientRect().width;
    let last = w0;
    const move = (ev: MouseEvent) => { last = Math.max(60, Math.min(900, Math.round(w0 + ev.clientX - x0))); setLive({ col, w: last }); };
    const up = () => {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
      document.body.classList.remove('col-resizing');
      setLive(null);
      if (Math.abs(last - w0) >= 2) onCommit({ ...(widths ?? {}), [col]: last });
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
    document.body.classList.add('col-resizing');
  };
  const reset = (col: string) => { const n = { ...(widths ?? {}) }; delete n[col]; onCommit(n); };
  const handle = (col: string) => (
    <span className="col-resize" role="separator" aria-orientation="vertical" aria-label="Cambiar el ancho de la columna"
      tabIndex={0} aria-valuemin={60} aria-valuemax={900} aria-valuenow={eff[col]}
      aria-valuetext={eff[col] ? `${eff[col]} píxeles` : 'Automático'}
      title="Arrastrá o usá las flechas para ajustar el ancho · doble clic o Inicio para restablecer"
      onKeyDown={(e) => {
        if (!['ArrowRight', 'ArrowLeft', 'Home'].includes(e.key)) return;
        e.preventDefault(); e.stopPropagation();
        if (e.key === 'Home') return reset(col);
        const ancho = eff[col] ?? Math.round(e.currentTarget.closest('th')!.getBoundingClientRect().width);
        const delta = (e.shiftKey ? 40 : 10) * (e.key === 'ArrowLeft' ? -1 : 1);
        onCommit({ ...widths, [col]: Math.max(60, Math.min(900, ancho + delta)) });
      }}
      onMouseDown={(e) => start(col, e)} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => { e.stopPropagation(); reset(col); }} />
  );
  return { widths: eff, handle };
}

// Los anchos se aplican por posición de columna, sin tocar cada celda.
export function ColumnWidths({ scope, order, widths }: { scope: string; order: string[]; widths: Record<string, number> }) {
  const css = order.map((col, i) => (widths[col] ? `table.${scope} > thead > tr > th:nth-child(${i + 1}), table.${scope} > tbody > tr > td:nth-child(${i + 1}) {
    width: ${widths[col]}px; min-width: ${widths[col]}px; max-width: ${widths[col]}px; box-sizing: border-box; }` : '')).join('\n');
  return css ? <style>{css}</style> : null;
}

// Etapas de los pedidos (solo pedidos): cada una con un ícono propio y un color suave (styles.css, .e-*), en el tablero,
// la lista, la ficha, la vista previa y el desplegable para cambiarla.
const ETAPAS_PEDIDO: Record<string, { slug: string; d: string }> = {
  // Pedido confirmado: la planilla con el tilde.
  '4b27b500-f031-4927-9811-68a0b525cbae': { slug: 'confirmado', d: 'M9 3.5h6v3H9zM15 5h3v16H6V5h3M9 13.5l2 2 4-4.5' },
  // $ Pendiente de Anticipo: el billete (el «$» ya está en el nombre).
  '937ea84d-0a4f-4dcf-9028-3f9c2aafbf03': { slug: 'anticipo', d: 'M2.5 6.5h19v11h-19zM12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM6 9.5v5M18 9.5v5' },
  // Pendiente Boceto Digital: el lápiz.
  'aa99e8d0-c1d5-4071-b915-d240bbb1aed9': { slug: 'boceto-digital', d: 'M4 20l1-4.5L16 4.5l3.5 3.5L8.5 19zM13.5 7l3.5 3.5M4 20h16' },
  // Listo para producción: la bandera de largada.
  '3725360f-519b-4b18-a593-494d60a29c9f': { slug: 'listo-produccion', d: 'M5 21V4M5 4h12l-2.5 4L17 12H5' },
  // Esperando boceto o confirmación: el reloj de arena.
  esperando_boceto: { slug: 'esperando', d: 'M7 3h10M7 21h10M8 3v3a4 4 0 0 0 8 0V3M8 21v-3a4 4 0 0 1 8 0v3M12 10v4' },
  // En producción: el engranaje.
  '1237498994': { slug: 'produccion', d: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1' },
  // Listo para entregar: la caja cerrada.
  '1237498996': { slug: 'listo-entregar', d: 'M3 7.5 12 3l9 4.5v9L12 21l-9-4.5zM3 7.5 12 12l9-4.5M12 12v9' },
  // Entregado parcial: el camión en viaje.
  entregado_parcial: { slug: 'parcial', d: 'M2 6h11v10H2zM13 9h4l3 3.5V16h-7M8 18.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0zM18.5 18.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0z' },
  // Entregado: el círculo con el tilde.
  '1237498998': { slug: 'entregado', d: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 12.5l2.8 2.8L16 10' },
  // Anulado: el círculo tachado.
  '3c85a297-e9ce-400b-b42e-9f16853d69d6': { slug: 'anulado', d: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM5.7 5.7l12.6 12.6' },
};
export const etapaPedidoSlug = (value: unknown) => ETAPAS_PEDIDO[String(value ?? '')]?.slug;

// Quién mueve cada etapa del pedido (pedido de Rodrigo del 10/11/2026): el tablero agrupa sus columnas en un recuadro
// por área. Ventas, hasta que la vendedora lo pasa a producción; Producción, mientras se produce (lo mueve ClickUp según
// los artículos); Logística, la entrega. «Anulado» no es de nadie y queda afuera.
export type AreaPedido = 'ventas' | 'produccion' | 'logistica';
export const AREAS_PEDIDO: Record<AreaPedido, { label: string; nota: string }> = {
  ventas: { label: 'Ventas', nota: 'Las mueven las vendedoras y el backoffice' },
  produccion: { label: 'Producción', nota: 'Las mueve el equipo de Producción' },
  logistica: { label: 'Logística', nota: 'Las mueve logística al entregar' },
};
const AREA_DE_ETAPA: Record<string, AreaPedido> = {
  confirmado: 'ventas', anticipo: 'ventas', 'boceto-digital': 'ventas', 'listo-produccion': 'ventas',
  esperando: 'produccion', produccion: 'produccion', 'listo-entregar': 'produccion',
  parcial: 'logistica', entregado: 'logistica',
};
export const areaPedido = (value: unknown): AreaPedido | null => AREA_DE_ETAPA[etapaPedidoSlug(value) ?? ''] ?? null;

export function EtapaIcono({ value, size = 14 }: { value: unknown; size?: number }) {
  const e = ETAPAS_PEDIDO[String(value ?? '')];
  if (!e) return null;
  return (
    <span className={`etapa-ic e-${e.slug}`} aria-hidden="true">
      <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round"><path d={e.d} /></svg>
    </span>
  );
}

export function EtapaPedido({ value, label }: { value: unknown; label: string }) {
  const slug = etapaPedidoSlug(value);
  if (!slug) return <>{label}</>;
  return <span className={`etapa e-${slug}`}><EtapaIcono value={value} size={13} />{label}</span>;
}

// Quién tiene el pedido en producción (asignado en ClickUp, produccion.ts) con su foto, y cuántos artículos están listos.
// Para que las vendedoras sepan a quién preguntar: en la tarjeta del tablero de pedidos y en los productos del pedido.
export interface PersonaProduccion { id: number; nombre: string; user_id: number | null; foto: string | null }
export function PersonaProd({ p, size = 'sm' }: { p: PersonaProduccion; size?: 'sm' | 'xs' }) {
  return p.user_id ? <UserAvatar id={p.user_id} size={size} /> : <Avatar name={p.nombre} photo={p.foto} size={size} />;
}
export function QuienProduce({ asignados, listos, total, conNombre = true }: { asignados: PersonaProduccion[]; listos?: number; total?: number; conNombre?: boolean }) {
  if (!asignados.length && !total) return null;
  const nombres = asignados.map((p) => p.nombre).join(', ');
  const avance = total ? `${listos ?? 0} de ${total} artículos listos` : '';
  return (
    <span className="prod-quien" title={[nombres ? `En producción: ${nombres}` : 'Sin asignar en producción', avance].filter(Boolean).join('. ')}>
      <Icon name="printer" size={13} />
      {asignados.length > 0 && <span className="avatar-stack">{asignados.slice(0, 3).map((p) => <PersonaProd key={p.id} p={p} />)}</span>}
      {conNombre && <span className="ellipsis">{asignados.length ? asignados.map((p) => p.nombre.split(' ')[0]).join(', ') : 'Sin asignar'}</span>}
      {!!total && <span className={`prod-avance${(listos ?? 0) >= total ? ' ok' : ''}`}>{listos ?? 0}/{total}</span>}
    </span>
  );
}

// Estado de un artículo en ClickUp, con el color de ClickUp: una pastilla suave con su ícono (styles.css, .st-pec).
// Producción, los productos del pedido (ficha y vista previa) y la conversación lo muestran igual.
// tintaSobre: la letra que se lee sobre un color lleno (blanca, u oscura si el color es claro).
export function tintaSobre(color: string) {
  const h = color.replace('#', '');
  const x = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6);
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return Number.isFinite(l) && l > 0.4 ? '#1f2328' : '#ffffff';
}
export const estiloEstado = (color: string | null | undefined) => {
  const e = color && /^#[0-9a-f]{3,8}$/i.test(color) ? color : '#87909e';
  return { ['--e' as string]: e, ['--e-ink' as string]: tintaSobre(e) } as CSSProperties;
};
// Un iconito para cada estado de la lista PEC (trazos de 24 × 24, del color de la letra), para reconocerlos de un
// vistazo. Un estado nuevo de ClickUp que no está acá lleva el circulito de ClickUp.
const ICONOS_ESTADO: Record<string, string> = {
  'ingreso de pedido': 'M4 13h4.5l1.5 2.5h4l1.5-2.5H20M4 13l2.5-8h11L20 13v6H4zM12 4.5v6M9.5 8 12 10.5 14.5 8',   // bandeja que entra
  pdv: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3',                                                   // la orden
  'pendiente de anticipo': 'M2.5 6.5h19v11h-19zM12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM6 9.5v5M18 9.5v5',                    // billete
  'en espera de confirmación': 'M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9s8 4 8 9',          // reloj de arena
  'personales': 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM5 21a7 7 0 0 1 14 0',                                    // una persona
  'boceto pendiente': 'M4 20l4-1L19 8a2.1 2.1 0 0 0-3-3L5 16zM14 7l3 3',                                     // lápiz
  'pedido al proveedor': 'M21 3 3 10.5l7 2.5 2.5 7zM10 13 21 3',                                              // avión de papel
  'ingreso proveedor/ stock': 'M3 7.5 12 3l9 4.5v9L12 21l-9-4.5zM3 7.5l9 4.5 9-4.5M12 12v9',                    // caja
  'en control de depósito': 'M9 3.5h6v3H9zM7.5 5H5v16h14V5h-2.5M9 14l2 2 4-4.5',                             // planilla con tilde
  'en el impresor': 'M6 9V3h12v6M6 18H4v-7h16v7h-2M7 14h10v7H7z',                                             // impresora
  'impresión aprobada': 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 12.5l2.8 2.8L16.5 9',                         // tilde en círculo
  'articulo con logo': 'M12 3l2.4 5.6L20 11l-5.6 2.4L12 19l-2.4-5.6L4 11l5.6-2.4zM19 3v4M17 5h4',              // brillo
  'en revision': 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-5-5M8.5 11l2 2 3.5-4',                         // lupa
  'parcial entregado': 'M2.5 6.5h11v9h-11zM13.5 9.5h4l3 3v3h-7M6.5 18.5a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6zM17 18.5a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6z', // camión
  'listo para entergar': 'M21 7.5 12 3 3 7.5v9l9 4.5 9-4.5zM8.5 12l2.5 2.5 4.5-5',                             // caja con tilde
  'entregados': 'M2 12.5l4.5 4.5L17 6.5M11 16l1 1L22 6.5',                                                     // doble tilde
  'anulado': 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM5.6 5.6l12.8 12.8',                                         // prohibido
};
const iconoEstado = (estado: string) => ICONOS_ESTADO[estado.toLowerCase().trim()] ?? ICONOS_ESTADO[estado.toLowerCase().trim().replace('listo para entregar', 'listo para entergar')];
// El estado como se lee: con mayúscula al principio y con los acentos y erratas de los nombres de ClickUp corregidos
// (solo a la vista: en ClickUp se sigue escribiendo el estado tal cual).
const NOMBRE_ESTADO: Record<string, string> = {
  'listo para entergar': 'listo para entregar', 'en revision': 'en revisión', 'articulo con logo': 'artículo con logo',
  'ingreso proveedor/ stock': 'ingreso proveedor / stock', 'impresion aprobada': 'impresión aprobada',
};
export function nombreEstado(estado: string) {
  const t = NOMBRE_ESTADO[estado.toLowerCase().trim()] ?? estado.toLowerCase().trim();
  return t ? t[0].toUpperCase() + t.slice(1) : 'Sin estado';
}
// Los talles de un producto con talles (talles.ts), en orden, con la cantidad de cada uno: «XS 3 · S 4 · M 8».
export function TallesProducto({ talles }: { talles: Array<{ talle?: string | null; cantidad?: number | null; quantity?: number | null }> }) {
  return (
    <span className="prod-talles" aria-label={`Talles: ${talles.map((t) => `${t.talle} ${t.cantidad ?? t.quantity ?? ''}`.trim()).join(', ')}`}>
      {talles.map((t, i) => {
        const n = t.cantidad ?? t.quantity;
        return <span key={i} className="prod-talle" title={`Talle ${t.talle}${n != null ? `: ${n.toLocaleString('es-AR')} u.` : ''}`}><b>{t.talle}</b>{n != null && <span className="num">{n.toLocaleString('es-AR')}</span>}</span>;
      })}
    </span>
  );
}

export function EstadoClickup({ estado, color }: { estado: string; color: string | null | undefined }) {
  const d = iconoEstado(estado ?? '');
  return (
    // El texto va en su propio span: así, si no entra, se corta con «…» (el nombre entero queda en el cartelito).
    <span className={`st-pec${d ? ' con-icono' : ''}`} style={estiloEstado(color)} title={nombreEstado(estado ?? '')}>
      {d && <svg className="st-ic" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>}
      <span className="st-txt">{nombreEstado(estado ?? '')}</span>
    </span>
  );
}

// Órdenes de compra de Finnegans (ordenescompra.ts, pedido de Rodrigo del 17/11/2026): «OC 1234», cada una con link a la OC
// en Finnegans GO. En Producción y en Pedidos, en cada producto y en el pedido.
export interface OcRef { numero: string; nombre: string | null; url: string | null; proveedor: string | null }
function OcLink({ o }: { o: OcRef }) {
  const title = [o.nombre, o.proveedor].filter(Boolean).join(' · ') + (o.url ? ' — abrir en Finnegans' : '');
  return o.url
    ? <a href={o.url} target="_blank" rel="noreferrer" className="oc-link" title={title} onClick={(e) => e.stopPropagation()}>{o.numero}</a>
    : <span className="oc-link" title={title}>{o.numero}</span>;
}
// `max`: mostrar solo las primeras y un «+N» que abre todas (pedido de Rodrigo del 03/12/2026: un pedido con 12 OC
// estiraba mucho la fila del pedido en Pedidos). Si sobra una sola, se muestran todas: «+1» no ahorra nada.
export function OcLinks({ ocs, vacio, max }: { ocs?: OcRef[] | null; vacio?: ReactNode; max?: number }) {
  if (!ocs?.length) return <>{vacio ?? null}</>;
  const cortar = max != null && ocs.length > max + 1;
  return (
    <span className="oc-links">
      {(cortar ? ocs.slice(0, max) : ocs).map((o) => <OcLink key={o.nombre ?? o.numero} o={o} />)}
      {cortar && <OcMas ocs={ocs} resto={ocs.length - max!} />}
    </span>
  );
}

// El «+N» de las OC: al pasar el mouse muestra todas; con un clic (o un toque, en el celular) quedan abiertas hasta tocar
// afuera. Se dibuja fuera de la tabla (portal, posición fija) para que ningún scroll la corte, y las OC del globo son
// links, así que el mouse puede entrar al globo sin que se cierre.
function OcMas({ ocs, resto }: { ocs: OcRef[]; resto: number }) {
  const btn = useRef<HTMLButtonElement>(null);
  const globo = useRef<HTMLDivElement>(null);
  const timer = useRef<number>();
  const [pos, setPos] = useState<{ x: number; y: number; arriba: boolean } | null>(null);
  const [fijo, setFijo] = useState(false);
  const abrir = () => {
    window.clearTimeout(timer.current);
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const alto = Math.min(60 + ocs.length * 12, 260);
    const arriba = r.bottom + alto > window.innerHeight && r.top > alto;
    setPos({ x: Math.min(Math.max(r.left + r.width / 2, 130), window.innerWidth - 130), y: arriba ? r.top - 6 : r.bottom + 6, arriba });
  };
  const cerrar = () => { window.clearTimeout(timer.current); setPos(null); setFijo(false); };
  const cerrarLuego = () => { if (!fijo) { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setPos(null), 180); } };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (!pos) return;
    const fuera = (e: Event) => { const t = e.target as Node; if (!btn.current?.contains(t) && !globo.current?.contains(t)) cerrar(); };
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') cerrar(); };
    const scroll = (e: Event) => { if (!globo.current?.contains(e.target as Node)) cerrar(); };
    document.addEventListener('pointerdown', fuera);
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('keydown', tecla);
    return () => { document.removeEventListener('pointerdown', fuera); window.removeEventListener('scroll', scroll, true); window.removeEventListener('keydown', tecla); };
  }, [pos]);
  return (
    <>
      <button ref={btn} type="button" className={`oc-mas${pos ? ' on' : ''}`} aria-expanded={!!pos} aria-label={`Ver las ${ocs.length} OC`}
        title={pos ? undefined : `Ver las ${ocs.length} OC`}
        onMouseEnter={() => { if (!fijo) abrir(); }} onMouseLeave={cerrarLuego}
        onClick={(e) => { e.stopPropagation(); if (fijo) cerrar(); else { setFijo(true); abrir(); } }}>+{resto}</button>
      {pos && createPortal(
        <div ref={globo} role="dialog" aria-label={`Las ${ocs.length} OC`} className={`oc-globo${pos.arriba ? ' arriba' : ''}`} style={{ left: pos.x, top: pos.y }}
          onMouseEnter={() => window.clearTimeout(timer.current)} onMouseLeave={cerrarLuego} onClick={(e) => e.stopPropagation()}>
          <div className="oc-globo-tit">{ocs.length} órdenes de compra</div>
          <div className="oc-globo-lista">{ocs.map((o) => <OcLink key={o.nombre ?? o.numero} o={o} />)}</div>
        </div>, document.body)}
    </>
  );
}

// La «i» informativa: el texto de ayuda queda escondido y se ve al pasar el mouse o al tocarla (celular). Se dibuja
// fuera de la página (portal, posición fija), así ninguna tabla ni barra con scroll la corta.
export function InfoTip({ children, label = 'Más información' }: { children: ReactNode; label?: string }) {
  const btn = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number; arriba: boolean } | null>(null);
  const [fijo, setFijo] = useState(false);   // abierta con clic: no se cierra al sacar el mouse
  const abrir = () => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const arriba = r.bottom + 160 > window.innerHeight && r.top > 160;
    setPos({ x: Math.min(Math.max(r.left + r.width / 2, 150), window.innerWidth - 150), y: arriba ? r.top - 8 : r.bottom + 8, arriba });
  };
  const cerrar = () => { setPos(null); setFijo(false); };
  useEffect(() => {
    if (!pos) return;
    const fuera = (e: Event) => { if (!btn.current?.contains(e.target as Node)) cerrar(); };
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') cerrar(); };
    document.addEventListener('pointerdown', fuera);
    window.addEventListener('scroll', cerrar, true);
    window.addEventListener('keydown', tecla);
    return () => { document.removeEventListener('pointerdown', fuera); window.removeEventListener('scroll', cerrar, true); window.removeEventListener('keydown', tecla); };
  }, [pos]);
  return (
    <>
      <button ref={btn} type="button" className={`info-tip${pos ? ' on' : ''}`} aria-label={label} aria-expanded={!!pos}
        onMouseEnter={() => { if (!fijo) abrir(); }} onMouseLeave={() => { if (!fijo) setPos(null); }}
        onFocus={() => { if (!pos) abrir(); }} onBlur={() => { if (!fijo) setPos(null); }}
        onClick={(e) => { e.stopPropagation(); if (fijo) cerrar(); else { setFijo(true); abrir(); } }}>i</button>
      {pos && createPortal(
        <div role="tooltip" className={`info-tip-globo${pos.arriba ? ' arriba' : ''}`} style={{ left: pos.x, top: pos.y }}>{children}</div>, document.body)}
    </>
  );
}
