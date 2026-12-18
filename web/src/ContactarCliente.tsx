import { useEffect, useState, type MouseEvent, type SyntheticEvent } from 'react';
import { http, whatsappUrl, useToast, Icon, type Activity } from './lib';
import { MarcaDarwin, MarcaWhatsApp } from './components';

// Escribirle al cliente desde la tarea (pedido de Rodrigo del 17/12/2026; src/worker/tareaCliente.ts). En las tareas que
// piden reseña o fotos («Post-entrega: …», «Pedir fotos y reseña: …») van tres botones, Darwin, WhatsApp y mail, con el
// mensaje sugerido ya escrito. Solo se ven los que tienen datos. Darwin no deja precargar el mensaje en el link: al tocarlo
// se copia el mensaje para pegarlo en la conversación.

export interface ContactoTarea {
  pedido: 'fotos_resena' | 'resena' | 'fotos' | null;
  contacto: { id: number; nombre: string } | null;
  darwin: string | null; telefono: string | null; email: string | null;
  mensaje: { texto: string; asunto: string } | null;
}

const sinTildes = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
// La misma regla que pedidoDeTarea (tareaCliente.ts), para no preguntarle al servidor por cada tarea de la lista.
export function esTareaCliente(t: Pick<Activity, 'subject' | 'meta' | 'type'>) {
  if (t.type && t.type !== 'task') return false;
  const s = sinTildes(String(t.subject ?? ''));
  const resena = /\bresen/.test(s);
  const fotos = /\bfotos?\b/.test(s);
  return (resena && fotos) || /^post-?\s?entrega\b/.test(s) || !!t.meta?.postentrega || (/\b(pedir|pedile|solicitar)\b/.test(s) && (resena || fotos));
}

const enCelular = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

export function linksDe(c: ContactoTarea) {
  if (!c.mensaje) return { darwin: null, whatsapp: null, mail: null };
  const wa = whatsappUrl(c.telefono);
  const { texto, asunto } = c.mensaje;
  const mail = !c.email ? null : enCelular()
    ? `mailto:${c.email}?subject=${encodeURIComponent(asunto)}&body=${encodeURIComponent(texto)}`
    : `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(c.email)}&su=${encodeURIComponent(asunto)}&body=${encodeURIComponent(texto)}`;
  return { darwin: c.darwin, whatsapp: wa ? `${wa}?text=${encodeURIComponent(texto)}` : null, mail };
}

// Los botones. `compacto`: solo los logos (en las listas).
export function BotonesCliente({ c, compacto }: { c: ContactoTarea; compacto?: boolean }) {
  const toast = useToast();
  const l = linksDe(c);
  const quien = c.contacto?.nombre ? ` a ${c.contacto.nombre}` : '';
  const cls = (x: string) => `btn sm ${x}${compacto ? ' chat-ico' : ''}`;
  const parar = (e: SyntheticEvent) => e.stopPropagation();
  const copiar = (e: MouseEvent) => {
    e.stopPropagation();
    const texto = c.mensaje?.texto ?? '';
    navigator.clipboard?.writeText(texto).then(() => toast('Mensaje copiado: pegalo en la conversación de Darwin'), () => toast('No se pudo copiar el mensaje: copialo de la tarea', true));
  };
  if (!l.darwin && !l.whatsapp && !l.mail) return <span className="muted small">Sin Darwin, celular ni mail del cliente</span>;
  return (
    <span className="contactar-cliente" onMouseDown={parar}>
      {l.darwin && <a className={cls('chat-darwin')} href={l.darwin} target="_blank" rel="noreferrer" onClick={copiar}
        title={`Abrir la conversación de Darwin${quien} (copia el mensaje sugerido para pegarlo)`} aria-label={compacto ? 'Darwin' : undefined}>
        <MarcaDarwin size={compacto ? 15 : 14} />{!compacto && 'Darwin'}</a>}
      {l.whatsapp && <a className={cls('chat-wa')} href={l.whatsapp} target="_blank" rel="noreferrer" onClick={parar}
        title={`Escribirle por WhatsApp${quien} con el mensaje sugerido`} aria-label={compacto ? 'WhatsApp' : undefined}>
        <MarcaWhatsApp size={compacto ? 15 : 14} />{!compacto && 'WhatsApp'}</a>}
      {l.mail && <a className={cls('chat-mail')} href={l.mail} target="_blank" rel="noreferrer" onClick={parar}
        title={`Escribirle un mail${quien} (${c.email}) con el mensaje sugerido`} aria-label={compacto ? 'Mail' : undefined}>
        <Icon name="email" size={compacto ? 15 : 14} />{!compacto && 'Mail'}</a>}
    </span>
  );
}

// En la tarea abierta: los botones, quién es el cliente y el mensaje que van a mandar (se puede cambiar antes de mandar).
export function ContactarClientePanel({ id }: { id: number }) {
  const [c, setC] = useState<ContactoTarea | null>(null);
  useEffect(() => {
    let vivo = true;
    setC(null);
    http<ContactoTarea>('GET', `/tasks/${id}/contactar-cliente`).then((r) => { if (vivo) setC(r); }).catch(() => undefined);
    return () => { vivo = false; };
  }, [id]);
  if (!c?.pedido || !c.mensaje) return null;
  return (
    <div className="contactar-cliente-panel">
      <h3>Escribirle al cliente{c.contacto ? <span className="muted small"> · {c.contacto.nombre}</span> : null}</h3>
      <BotonesCliente c={c} />
      <details className="small">
        <summary className="muted">Ver el mensaje sugerido</summary>
        <p className="contactar-cliente-texto">{c.mensaje.texto}</p>
      </details>
    </div>
  );
}

// En las listas (Tareas, Inicio, celular): un botón que trae los datos al tocarlo (así la lista no le pregunta al servidor
// por cada tarea) y muestra los tres logos.
export function ContactarClienteLista({ t }: { t: Activity }) {
  const toast = useToast();
  const [c, setC] = useState<ContactoTarea | null>(null);
  const [cargando, setCargando] = useState(false);
  if (!esTareaCliente(t) || t.status === 'COMPLETED') return null;
  if (c) return <BotonesCliente c={c} compacto />;
  const traer = async (e: MouseEvent) => {
    e.stopPropagation();
    setCargando(true);
    try { setC(await http<ContactoTarea>('GET', `/tasks/${t.id}/contactar-cliente`)); } catch (err) { toast((err as Error).message, true); } finally { setCargando(false); }
  };
  return (
    <button type="button" className="btn sm chat-darwin contactar-cliente-abrir" onClick={traer} onMouseDown={(e) => e.stopPropagation()} disabled={cargando}
      title="Escribirle al cliente: Darwin, WhatsApp o mail, con el mensaje sugerido" aria-label="Escribirle al cliente">
      <MarcaDarwin size={14} /><span className="txt">{cargando ? 'Buscando…' : 'Escribirle'}</span>
    </button>
  );
}
