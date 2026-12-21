// Los mails de campaña en la línea de tiempo (pedido de Rodrigo del 21/12/2026): violeta y con «Automático · Campaña X», para
// que nadie los confunda con un mail escrito por una comercial. No son actividades: vienen aparte (campanasActividad.ts).
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { esMarketing, fmtDate, Icon, recordUrl, useMeta, type Activity } from './lib';

export interface CampanaEnActividad {
  campana_id: number; campana: string; asunto: string; borrada: boolean; occurred_at: string;
  envios: Array<{ contact_id: number; contacto: string; email: string; enviado_at: string; resultado: string; tono: 'ok' | 'warn' | 'bad' | 'info'; cuando: string | null }>;
}

// Las actividades como las ordena el servidor (fijadas, pendientes y después por fecha), con cada campaña en su fecha.
export function conCampanas(acts: Activity[], campanas: CampanaEnActividad[] = []): Array<Activity | CampanaEnActividad> {
  const faltan = [...campanas];
  const out: Array<Activity | CampanaEnActividad> = [];
  for (const a of acts) {
    const arriba = a.meta?.pinned || (a.type === 'task' && a.status !== 'COMPLETED');
    const fecha = a.type === 'task' ? a.due_at ?? a.occurred_at : a.occurred_at;
    while (!arriba && faltan.length && faltan[0].occurred_at > fecha) out.push(faltan.shift()!);
    out.push(a);
  }
  return [...out, ...faltan];
}

export const RotuloCampana = ({ c }: { c: CampanaEnActividad }) =>
  <span className="tag campana-tag" title={`Mail automático de la campaña «${c.campana}»: no lo escribió una persona del equipo`}><Icon name="megafono" size={12} /><span className="ellipsis">Automático · Campaña {c.campana.replace(/^campaña\s+/i, '')}</span></span>;

// Un contacto: qué pasó con su mail. Varios (empresa, negocio o pedido): a cuántos les salió.
export function EstadoEnvio({ c }: { c: CampanaEnActividad }) {
  const e = c.envios[0];
  if (c.envios.length > 1) return <>A {c.envios.length} contactos</>;
  return <span className={`tag ${e.tono}`} title={e.cuando ? fmtDate(e.cuando, true) : undefined}>{e.resultado}</span>;
}

const VISIBLES = 3;

export function CampanaActividad({ c, currentId }: { c: CampanaEnActividad; currentId: number }) {
  const { meta } = useMeta();
  const [todos, setTodos] = useState(false);
  const abre = (meta.me.role === 'admin' || esMarketing(meta.me)) && !c.borrada;
  const propio = c.envios.length === 1 && c.envios[0].contact_id === currentId;
  return (
    <div className="tl-item campana">
      <div className="h">
        <span className="ic"><Icon name="megafono" /></span>
        <span className="subj grow ellipsis"><b>Mail de campaña{c.asunto ? `: ${c.asunto}` : ''}</b></span>
        <span className="when">{fmtDate(c.occurred_at, true)}</span>
        {abre && <Link className="btn ghost sm" to={`/marketing/campanas/${c.campana_id}`}>Ver campaña</Link>}
      </div>
      <div className="campana-sello">
        <RotuloCampana c={c} />
        <EstadoEnvio c={c} />
        {propio && <span className="muted">a {c.envios[0].email}</span>}
      </div>
      {!propio && (
        <div className="links">
          {(todos ? c.envios : c.envios.slice(0, VISIBLES)).map((e) => <Link key={`${e.contact_id}${e.email}`} className="chip" title={e.email} to={recordUrl('contact', e.contact_id)}>{e.contacto}{c.envios.length > 1 ? ` · ${e.resultado}` : ''}</Link>)}
          {c.envios.length > VISIBLES && <button className="chip mas" onClick={() => setTodos(!todos)}>{todos ? 'Ver menos' : `+${c.envios.length - VISIBLES} más`}</button>}
        </div>
      )}
    </div>
  );
}
