import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { http, Icon, useAsync, useMeta, useToast } from '../lib';
import { Select } from '../Select';
import type { CosaEos } from '../../../src/eosLinks';
import { ICONO } from './iconos';
import './eos.css';

// EOS en la ficha de un negocio, un pedido, una empresa o un contacto (docs/EOS.md, «Vínculos»): «Llevar a la reunión» la suma como
// asunto, y abajo se ve si ya se está tratando. Todo esto, solo para quien participa de ese equipo.

interface Hay { cosa: CosaEos; id: number; equipo_id: number; equipo: string; titulo: string }
const TAB: Record<CosaEos, string> = { asunto: 'asuntos', uno: 'asuntos', todo: 'todos', titular: 'titulares', roca: 'rocas' }, ICO: Record<CosaEos, string> = { asunto: ICONO.asuntos, uno: ICONO.uno, todo: ICONO.todos, titular: ICONO.titulares, roca: ICONO.rocas };
const QUE: Record<CosaEos, string> = { asunto: 'Asunto', uno: 'Uno a uno', todo: 'To-do', titular: 'Titular', roca: 'Roca' };

export function useEosFicha(id: number, nombre: string) {
  const { meta } = useMeta(), participa = !!meta.eos?.participa, toast = useToast();
  const { data, reload } = useAsync(async () => (participa ? http<{ equipos: Array<{ id: number; nombre: string }>; hay: Hay[] }>('GET', `/eos/ficha/${id}`) : null), [id, participa]);
  const [abierto, setAbierto] = useState(false), [texto, setTexto] = useState(''), [en, setEn] = useState<number | null>(null), [va, setVa] = useState(false);
  const es = data?.equipos ?? [], equipo = es.find((e) => e.id === en) ?? es[0];
  const llevar = async (e: FormEvent) => {
    e.preventDefault(); setVa(true);
    try { await http('POST', `/eos/equipos/${equipo.id}/asuntos`, { titulo: texto.trim(), vinculos: [{ registro: id }] }); toast(`Quedó en los asuntos de ${equipo.nombre}.`); setAbierto(false); reload(); } catch (x) { toast((x as Error).message, true); }
    setVa(false);
  };
  return {
    boton: !!equipo && <button type="button" className="btn sm" aria-expanded={abierto} onClick={() => { setTexto(nombre.slice(0, 200)); setAbierto(!abierto); }}><Icon name={ICONO.asuntos} size={14} />Llevar a la reunión</button>,
    panel: !!equipo && (abierto || !!data?.hay.length) && (
      <div className="eq-enficha">
        {abierto && <form className="eq-llevar" onSubmit={llevar}>
          <input className="input" autoFocus value={texto} onChange={(e) => setTexto(e.target.value)} onFocus={(e) => e.target.select()} aria-label="Qué hay que resolver" placeholder="Qué hay que resolver" maxLength={200} />
          <div className="row">{es.length > 1 ? <Select className="input grow" value={equipo.id} onChange={(e) => setEn(Number(e.target.value))} aria-label="A qué reunión">{es.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}</Select> : <span className="grow small muted">A los asuntos de {equipo.nombre}</span>}
            <button type="button" className="btn sm" onClick={() => setAbierto(false)}>Cancelar</button><button className="btn primary sm" disabled={va || !texto.trim()}>Llevar</button></div></form>}
        {data?.hay.map((h) => <Link key={`${h.cosa}${h.id}`} className="eq-hay small" to={`/eos?e=${h.equipo_id}&t=${TAB[h.cosa]}${h.cosa === 'roca' ? `&n=${h.id}` : ''}`} title={`${QUE[h.cosa]} en EOS, ${h.equipo}. Lo ven solo los que participan`}><Icon name={ICO[h.cosa]} size={14} /><span className="ellipsis grow">{h.titulo}</span><span className="muted">{h.equipo}</span></Link>)}
      </div>),
  };
}
