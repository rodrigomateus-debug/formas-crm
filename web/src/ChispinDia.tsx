import { useState } from 'react';
import { Cargando } from './lib';
import { Link, useLocation } from 'react-router-dom';
import { AvisoError, Icon, http, qs, useAsync, type Activity } from './lib';

interface Agenda {
  results: Activity[];
  total: number;
  today_start: string;
  today_end: string;
}

const fecha = new Intl.DateTimeFormat('es-AR', { day: 'numeric', month: 'short', timeZone: 'America/Argentina/Buenos_Aires' });
const hora = new Intl.DateTimeFormat('es-AR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'America/Argentina/Buenos_Aires' });
const filtros = { today: 'Hasta hoy', upcoming: 'Próximas', none: 'Sin fecha', ficha: 'Esta ficha' } as const;
const vacios = { today: '¡Estás al día!', upcoming: 'No tenés tareas próximas.', none: 'No tenés tareas sin fecha.', ficha: 'No tenés tareas pendientes en esta ficha.' };

// Se consulta al entrar en Mi día. El servidor aplica los permisos y los límites del día en Argentina.
export function ChispinDia({ cerrar }: { cerrar: () => void }) {
  const { pathname } = useLocation();
  const id = pathname.match(/^\/(?:companies|contacts|deals|orders)\/(\d+)$/)?.[1];
  const [filtro, cambiar] = useState<keyof typeof filtros>(id ? 'ficha' : 'today');
  const [offset, setOffset] = useState(0);
  const limite = 5;
  const ruta = '/tasks' + qs({
    participa: 1, status: 'open', due: filtro === 'ficha' ? 'all' : filtro,
    record: filtro === 'ficha' ? id : undefined, limit: limite, offset,
  });
  const { data, error, reload, loading } = useAsync(() => http<Agenda>('GET', ruta), [ruta], ruta);
  return <div className="chispin-dia">
    <div className="chispin-dia-titulo">
      <strong>Mis tareas</strong>
      <Link to="/tasks" onClick={cerrar}>Ver todas <Icon name="chevron" size={14} /></Link>
    </div>
    <div className="chispin-filtros" role="group" aria-label="Filtrar mis tareas">
      {(Object.keys(filtros) as (keyof typeof filtros)[]).map((k) => (k !== 'ficha' || id) &&
        <button type="button" key={k} aria-pressed={k === filtro} onClick={() => { cambiar(k); setOffset(0); }}>{filtros[k]}</button>)}
    </div>
    {error ? <AvisoError mensaje={error} reintentar={reload} /> : loading || !data
      ? <div className="muted"><Cargando chico texto="Buscando tus tareas…" /></div>
      : !data.results.length && !offset
        ? <div className="chispin-dia-vacio" role="status"><Icon name="check" size={22} /><b>{vacios[filtro]}</b></div>
        : <>
          <div className="chispin-tareas" key={filtro + offset}>
            {data.results.map((t) => {
              const vence = t.due_at && new Date(t.due_at);
              const vencida = vence && +vence < Date.parse(data.today_start);
              const hoy = vence && !vencida && +vence < Date.parse(data.today_end);
              return <Link key={t.id} to={`/tasks?tarea=${t.id}`} onClick={cerrar}>
                <Icon name="task" size={18} />
                <span><strong>{t.subject || 'Tarea sin título'}</strong>
                  <small>{t.links[0]?.name}</small></span>
                <small className={vencida ? 'vencida' : ''}>
                  {!vence ? 'Sin fecha' : hoy ? 'Hoy' : vencida ? 'Vencida' : 'Vence'}
                  {vence && <b>{hoy ? hora.format(vence) : fecha.format(vence)}</b>}
                </small>
                <Icon name="chevron" size={15} />
              </Link>;
            })}
          </div>
          {(data.total > limite || offset > 0) && <div className="chispin-dia-pie">
            <button type="button" className="btn sm" disabled={!offset} onClick={() => setOffset(offset - limite)}>Anterior</button>
            <span role="status">{data.results.length ? `${offset + 1}–${offset + data.results.length} de ${data.total}` : 'Sin más tareas'}</span>
            <button type="button" className="btn sm" disabled={offset + limite >= data.total} onClick={() => setOffset(offset + limite)}>Siguiente</button>
          </div>}
        </>}
  </div>;
}
