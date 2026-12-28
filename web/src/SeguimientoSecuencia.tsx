import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { http, useMeta, useToast, Icon, Cargando } from './lib';

// El seguimiento de un interesado de una secuencia, en su tarea (src/worker/secuenciasSeguir.ts, docs/SECUENCIAS.md): qué hizo
// y el mail que dejó escrito Claude, para corregirlo y mandarlo. Sale desde la casilla de quien mandó la secuencia, solo al
// tocar «Mandar».

interface Seguimiento {
  tarea: number; estado: 'pendiente' | 'sin_confirmar' | 'enviado' | 'cerrado'; secuencia: { id: number; nombre: string }; contacto: { id: number; nombre: string | null; empresa: string | null; email: string };
  que_hizo: string; asunto: string; texto: string | null; cerrada_sola: string | null; error: string | null; es_mio: boolean; puede_mandar: boolean; prendidas: boolean;
}

export function SeguimientoSecuencia({ id, onCambio }: { id: number; onCambio: () => void }) {
  const { meta } = useMeta();
  const toast = useToast();
  const [s, setS] = useState<Seguimiento | null>(null);
  const [texto, setTexto] = useState('');
  const [pedido, setPedido] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<'' | 'escribir' | 'mandar'>('');
  const [error, setError] = useState('');
  const ruta = `/secuencias/seguimientos/${id}`;
  const poner = (r: Seguimiento) => { setS(r); setTexto(r.texto ?? ''); };
  const escribir = useCallback(async (body: Record<string, unknown>) => {
    setOcupado('escribir'); setError('');
    try { poner(await http<Seguimiento>('POST', `${ruta}/escribir`, body)); setPedido(null); }
    catch (e) { setError((e as Error).message); }
    finally { setOcupado(''); }
  }, [ruta]);
  useEffect(() => {
    let vivo = true;
    http<Seguimiento>('GET', ruta).then((r) => {
      if (!vivo) return;
      poner(r);
      // Si la corrida todavía no lo escribió, se escribe al abrir la tarea.
      if (r.es_mio && !meta.real_user && r.estado === 'pendiente' && !r.texto) escribir({});
    }).catch((e) => { if (vivo) setError((e as Error).message); });
    return () => { vivo = false; };
  }, [ruta]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!s) return error ? <div className="contactar-cliente-panel small" role="alert">{error}</div> : <Cargando chico />;
  const editar = s.es_mio && s.estado === 'pendiente' && !meta.real_user;
  const guardar = () => {
    if (!texto.trim() || texto === (s.texto ?? '')) return;
    http<Seguimiento>('POST', `${ruta}/escribir`, { texto, guardar: true }).then((r) => setS(r)).catch((e) => toast((e as Error).message, true));
  };
  const mandar = async () => {
    if (!confirm(`Le sale ahora a ${s.contacto.nombre ?? s.contacto.email} (${s.contacto.email}), desde tu casilla. ¿Mandarlo?`)) return;
    setOcupado('mandar'); setError('');
    try { await http('POST', `${ruta}/mandar`, { texto }); toast(`Mail mandado a ${s.contacto.nombre ?? s.contacto.email}`); onCambio(); }
    catch (e) { setError((e as Error).message); }
    http<Seguimiento>('GET', ruta).then((r) => setS({ ...r, error: null })).catch(() => undefined);
    setOcupado('');
  };
  return (
    <div className="contactar-cliente-panel" role="group" aria-label="Mail de seguimiento">
      <h3>Mail de seguimiento</h3>
      <div className="small">{s.contacto.nombre ?? s.contacto.email} {s.que_hizo} y no contestó. Secuencia <Link to={`/secuencias/${s.secuencia.id}`}>{s.secuencia.nombre}</Link>.</div>
      <div className="small"><div><span className="muted">Para:</span> {s.contacto.email}</div><div><span className="muted">Asunto:</span> {s.asunto}</div></div>
      {editar
        ? <textarea className="input" rows={11} maxLength={10_000} aria-label="El mail" value={texto} disabled={!!ocupado} onChange={(e) => setTexto(e.target.value)} onBlur={guardar}
          placeholder={ocupado === 'escribir' ? 'Claude lo está escribiendo…' : 'Escribí el mail'} />
        : s.texto ? <div className="sec-borrador small">{s.texto}</div> : <div className="small muted">El mail todavía no está escrito.</div>}
      {pedido !== null && <div className="row" style={{ gap: 8 }}>
        <input className="input grow" autoFocus maxLength={1000} aria-label="Qué le cambiarías" placeholder="Ej.: más corto y ofrecele una muestra" value={pedido} onChange={(e) => setPedido(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && pedido.trim() && !ocupado) escribir({ pedido, texto }); }} />
        <button type="button" className="btn sm" disabled={!!ocupado || !pedido.trim()} onClick={() => escribir({ pedido, texto })}>Cambiarlo</button></div>}
      {(error || s.error) && <div className="small" role="alert">{error || s.error}</div>}
      {s.estado === 'enviado' && <div className="small muted">Ya salió.</div>}
      {s.estado === 'cerrado' && s.cerrada_sola && <div className="small muted">Se cerró sola: {s.cerrada_sola}</div>}
      {editar && <div className="row wrap" style={{ gap: 8 }}>
        <button type="button" className="btn sm" disabled={!!ocupado} aria-busy={ocupado === 'escribir'} onClick={() => (texto.trim() ? setPedido(pedido === null ? '' : null) : escribir({}))}><Icon name="spark" size={14} />{ocupado === 'escribir' ? 'Escribiendo…' : texto.trim() ? 'Cambiar con Claude' : 'Escribir con Claude'}</button>
        <span className="grow" />
        <button type="button" className="btn sm primary" disabled={!!ocupado || !texto.trim() || !s.puede_mandar} aria-busy={ocupado === 'mandar'} onClick={mandar}>{ocupado === 'mandar' ? 'Mandando…' : 'Mandar'}</button>
      </div>}
      {editar && !s.puede_mandar && <div className="small muted">{s.prendidas ? 'Todavía no estás en la lista de quienes pueden mandar secuencias.' : 'Los envíos de las secuencias están apagados: por ahora no se puede mandar desde acá.'}</div>}
    </div>
  );
}
