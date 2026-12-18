import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { http, useAsync, useToast, Cargando, AvisoError, Icon } from '../lib';
import { TareaPanel } from '../TareaPanel';

// Prioridades: la bandeja de cada uno (src/worker/bandeja.ts, docs/PRIORIDADES.md; pedido de Rodrigo del 18/12/2026).
// Lo que le toca a quien mira, ordenado por un semáforo (rojo, amarillo, verde, con texto y no solo color) y con una
// acción recomendada en cada ítem. Los botones hacen lo mismo que la pantalla de origen: «Ya la hice» completa la tarea,
// «Posponer» le mueve el vencimiento, «Abrir» va a la tarea o a la conversación en Darwin.
// Parte 1: la pestaña Tareas. Las pestañas salen del servidor, así las que se suman (Decisiones, Números) aparecen solas.

type Semaforo = 'rojo' | 'amarillo' | 'verde';
type AccionClave = 'hecho' | 'posponer' | 'abrir';
interface Accion { clave: AccionClave; etiqueta: string; link?: string }
interface Item {
  clave: string; tipo: string; semaforo: Semaforo; titulo: string; detalle: string; link: string | null;
  acciones: Accion[]; recomendada: AccionClave; recomendacion: string; por_que: string; pospuesto_veces: number;
}
interface Bandeja { pestanas: Array<{ clave: string; nombre: string; total: number; rojos: number }>; items: Item[]; semaforo: Record<Semaforo, number>; pospuestos: number }

export const SEMAFORO: Record<Semaforo, { texto: string; clase: string }> = {
  rojo: { texto: 'Hoy', clase: 'bad' },
  amarillo: { texto: 'Esta semana', clase: 'warn' },
  verde: { texto: 'Puede esperar', clase: 'ok' },
};
const TIPO: Record<string, string> = { tarea: 'Tarea', whatsapp: 'WhatsApp' };

export default function PrioridadesPage() {
  const res = useAsync(() => http<Bandeja>('GET', '/bandeja'), [], '/bandeja');
  const [pestana, setPestana] = useState('tareas');
  const [abierta, setAbierta] = useState<number | null>(null);
  const d = res.data;
  const items = d?.items ?? [];
  return (
    <div className="content prio">
      <div className="page-head"><h1>Prioridades</h1></div>
      <p className="muted small prio-sub">Lo que te toca, de lo más urgente a lo que puede esperar, con lo que te recomendamos hacer.</p>
      {d && (
        <div className="tabs" role="tablist">
          {d.pestanas.map((p) => (
            <button key={p.clave} role="tab" aria-selected={pestana === p.clave} className={`tab${pestana === p.clave ? ' on' : ''}`} onClick={() => setPestana(p.clave)}>
              {p.nombre}{p.total ? <span className="count" style={{ marginLeft: 6 }}>{p.total}</span> : null}
            </button>
          ))}
        </div>
      )}
      {res.error && <AvisoError mensaje={res.error} reintentar={res.reload} />}
      {!d && !res.error && <Cargando />}
      {d && (
        <>
          {items.length > 0 && (
            <div className="prio-resumen small" aria-label="Cuántos hay de cada color">
              {(['rojo', 'amarillo', 'verde'] as Semaforo[]).map((s) => d.semaforo[s] ? <span key={s} className={`tag ${SEMAFORO[s].clase}`}>{SEMAFORO[s].texto}: {d.semaforo[s]}</span> : null)}
              {d.pospuestos > 0 && <span className="muted">{d.pospuestos === 1 ? '1 pospuesto' : `${d.pospuestos} pospuestos`}</span>}
            </div>
          )}
          {items.length === 0 && (
            <div className="empty prio-vacio">
              <b>Estás al día.</b>
              <span>No tenés tareas vencidas ni para esta semana, y ningún cliente esperando respuesta.</span>
            </div>
          )}
          <div className="prio-lista">
            {items.map((it, i) => <ItemPrio key={it.clave} it={it} foco={i === 0} onCambio={res.reload} onAbrirTarea={setAbierta} />)}
          </div>
        </>
      )}
      {abierta && <TareaPanel id={abierta} onClose={() => setAbierta(null)} onChange={res.reload} />}
    </div>
  );
}

function ItemPrio({ it, foco, onCambio, onAbrirTarea }: { it: Item; foco: boolean; onCambio: () => void; onAbrirTarea: (id: number) => void }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [posponer, setPosponer] = useState(false);
  const [fecha, setFecha] = useState('');
  const sem = SEMAFORO[it.semaforo];
  const rec = it.acciones.find((a) => a.clave === it.recomendada);

  const hacer = async (a: Accion, hasta?: string) => {
    if (a.clave === 'abrir') {
      const tarea = /^tarea:(\d+)$/.exec(it.clave);
      if (tarea) onAbrirTarea(Number(tarea[1]));
      else if (a.link?.startsWith('/')) navigate(a.link);
      else if (a.link) window.open(a.link, '_blank', 'noopener');
      return;
    }
    if (a.clave === 'posponer' && !hasta) { setPosponer(true); return; }
    setOcupado(a.clave === 'posponer' ? 'Posponiendo…' : 'Guardando…');
    try {
      if (a.clave === 'posponer') {
        const r = await http<{ hasta: string }>('POST', '/bandeja/posponer', { clave: it.clave, hasta });
        toast(`Pospuesto para el ${r.hasta.slice(8, 10)}/${r.hasta.slice(5, 7)}.`);
      } else {
        await http('POST', '/bandeja/resolver', { clave: it.clave });
        toast(it.tipo === 'tarea' ? 'Tarea completada.' : 'Listo: sale de tu bandeja.');
      }
      setPosponer(false);
      onCambio();
    } catch (e) { toast((e as Error).message, true); } finally { setOcupado(null); }
  };

  return (
    <article className={`panel prio-item${foco ? ' foco' : ''}`} aria-label={it.titulo}>
      <div className="prio-meta">
        <span className={`tag ${sem.clase}`}>{sem.texto}</span>
        <span className="tag prio-tipo">{TIPO[it.tipo] ?? it.tipo}</span>
        {it.pospuesto_veces >= 2 && <span className="small muted">Pospuesta {it.pospuesto_veces} veces</span>}
      </div>
      <h2 className="prio-titulo">{it.titulo}</h2>
      <p className="prio-detalle">{it.detalle}</p>
      {rec && <p className="prio-rec"><b>Recomendado: {it.recomendacion}.</b> {it.por_que}</p>}
      <div className="prio-btns">
        {it.acciones.map((a) => {
          const esRec = a.clave === it.recomendada;
          return (
            <button key={a.clave} type="button" className={`btn${esRec && foco ? ' primary' : ''}`} disabled={!!ocupado} aria-busy={ocupado && a.clave !== 'abrir' ? true : undefined}
              onClick={() => hacer(a)}>
              {a.clave === 'abrir' && a.link && !a.link.startsWith('/') ? <Icon name="external" size={14} /> : null}
              {ocupado && (a.clave === 'posponer' ? ocupado === 'Posponiendo…' : a.clave === 'hecho' && ocupado === 'Guardando…') ? ocupado : a.etiqueta}
              {esRec && !foco ? <span className="prio-estrella" title="Recomendado"> · recomendado</span> : null}
            </button>
          );
        })}
      </div>
      {posponer && (
        <div className="prio-posponer" role="group" aria-label="Posponer hasta">
          <span className="small muted">¿Hasta cuándo?</span>
          <button type="button" className="btn sm" disabled={!!ocupado} onClick={() => hacer({ clave: 'posponer', etiqueta: '' }, 'manana')}>Mañana</button>
          <button type="button" className="btn sm" disabled={!!ocupado} onClick={() => hacer({ clave: 'posponer', etiqueta: '' }, 'lunes')}>El lunes</button>
          <input type="date" className="input sm" aria-label="Elegir fecha" value={fecha} onChange={(e) => setFecha(e.target.value)} />
          <button type="button" className="btn sm" disabled={!fecha || !!ocupado} onClick={() => hacer({ clave: 'posponer', etiqueta: '' }, fecha)}>Posponer</button>
          <button type="button" className="btn ghost sm" onClick={() => setPosponer(false)}>Cancelar</button>
        </div>
      )}
    </article>
  );
}
