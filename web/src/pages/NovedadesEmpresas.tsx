import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { EMPRESA } from '../../../src/empresa';
import { esMarketing, esOperaciones, fmtRelative, http, Icon, recordUrl, useAsync, useMeta, useToast } from '../lib';
import { Beta } from '../beta';
import { useConectarClaude } from '../ConectarClaude';
import { Select } from '../Select';
import { NuevaTarea } from '../TareaPanel';

// «Novedades de tus empresas», en el Inicio (docs/INFORMACION-EMPRESAS.md): prender la búsqueda diaria, que corre como tarea programada en
// el Claude de cada ejecutiva, ver si está andando y revisar lo que encontró.
interface Novedad { id: number; tipo: string; titulo: string; detalle: string | null; ofrecer: string | null; fuente: string | null; url: string | null; motivo: string; empresa_id: number; empresa: string }
interface Datos { estado: 'apagada' | 'esperando' | 'andando' | 'parada'; por_dia: number; ultima_at: string | null; hoy: { total: number; hechas: number }; novedades: Novedad[] }

export const MENSAJE_DIARIO = `Creá una tarea programada que se llame «Novedades de mis empresas», de lunes a viernes a las 7:30 de Buenos Aires, en la nube, con estas instrucciones: `
  + `«Llamá a la herramienta investigacion_hoy del conector ${EMPRESA.hub} y hacé lo que dice. Si no trae empresas, terminá sin buscar nada.» `
  + 'Si ya tengo una con ese nombre, no crees otra: fijate que esté activa. Después correla una vez ahora.';
const OCULTO = 'crm.novedades.oculto', VISIBLES = 4;

export function NovedadesEmpresas() {
  const { meta } = useMeta();
  const toast = useToast();
  const claude = useConectarClaude();
  const fuera = esOperaciones(meta.me) || esMarketing(meta.me);
  const res = useAsync(() => (fuera ? Promise.resolve(null) : http<Datos>('GET', '/investigacion/diaria')), [fuera]);
  const [oculto, setOculto] = useState(() => { try { return localStorage.getItem(OCULTO) === '1'; } catch { return false; } });
  const [todas, setTodas] = useState(false);
  const [ajustes, setAjustes] = useState(false);
  const [tarea, setTarea] = useState<Novedad | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const { reload } = res;
  // Al volver de Claude, el estado se actualiza solo.
  useEffect(() => {
    const volver = () => { if (document.visibilityState === 'visible') reload(); };
    document.addEventListener('visibilitychange', volver);
    return () => document.removeEventListener('visibilitychange', volver);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const d = res.data;
  if (!d || (d.estado === 'apagada' && !d.novedades.length && (oculto || meta.me.role === 'viewer'))) return null;

  const guardar = async (b: Record<string, unknown>) => { try { await http('PUT', '/investigacion/diaria', b); reload(); } catch (e) { toast((e as Error).message, true); } };
  const votar = async (n: Novedad, body: Record<string, unknown>) => {
    setOcupado(true);
    try { await http('POST', `/records/company/${n.empresa_id}/informacion/${n.id}`, body); reload(); } catch (e) { toast((e as Error).message, true); } finally { setOcupado(false); }
  };
  const ocultar = () => { setOculto(true); try { localStorage.setItem(OCULTO, '1'); } catch { /* sin memoria */ } };
  const copiar = () => (navigator.clipboard?.writeText(MENSAJE_DIARIO) ?? Promise.reject()).then(() => toast('Mensaje copiado: pegalo en Claude'), () => toast('No se pudo copiar el mensaje', true));
  const activar = (texto: string) => claude.conectado === false
    ? <button type="button" className="btn primary" onClick={claude.abrir}><Icon name="external" size={14} />{texto}</button>
    : <a className="btn primary" href={`https://claude.ai/new?q=${encodeURIComponent(MENSAJE_DIARIO)}`} target="_blank" rel="noreferrer" onClick={() => void guardar({ activa: true })}><Icon name="external" size={14} />{texto}</a>;
  const lista = todas ? d.novedades : d.novedades.slice(0, VISIBLES);
  const pie = d.estado === 'andando' ? `Última búsqueda ${fmtRelative(d.ultima_at)}${d.hoy.total ? `, ${d.hoy.hechas} de ${d.hoy.total} empresas miradas hoy` : ''}.` : '';

  return (
    <div className="panel nov">
      <div className="panel-head"><h2>Novedades de tus empresas <Beta de="informacion-empresas" /></h2>
        {d.estado !== 'apagada' && <button type="button" className="btn ghost sm" aria-expanded={ajustes} onClick={() => setAjustes(!ajustes)}>Ajustes</button>}</div>
      <div className="panel-body">
        {d.estado === 'apagada' && <>
          <p>Tu Claude puede mirar {d.por_dia} de tus empresas cada día hábil y dejarte acá solo lo que sirva para vender. Usa tu plan de Claude y corre con la compu apagada.</p>
          <div className="nov-acc">{activar('Activar búsqueda diaria')}<button type="button" className="btn ghost" onClick={ocultar}>Ahora no</button></div>
        </>}
        {d.estado === 'esperando' && <>
          <p>Falta un paso: en Claude, tocá enviar y confirmá la tarea. Si pide permiso para usar el Hub, elegí «Permitir siempre».</p>
          <div className="nov-acc">{activar('Abrir Claude de nuevo')}<button type="button" className="btn" onClick={copiar}>Copiar el mensaje</button></div>
        </>}
        {d.estado === 'parada' && <>
          <p role="alert">La búsqueda no corre {d.ultima_at ? `desde ${fmtRelative(d.ultima_at)}` : 'todavía'}. Fijate en Claude, en «Scheduled», si la tarea está activa, o volvé a crearla.</p>
          <div className="nov-acc">{activar('Volver a activar')}<button type="button" className="btn" onClick={copiar}>Copiar el mensaje</button></div>
        </>}
        {ajustes && d.estado !== 'apagada' && <div className="nov-acc nov-ajustes">
          <label className="nov-cuantas">Empresas por día<Select className="input" value={d.por_dia} onChange={(e) => void guardar({ por_dia: Number(e.target.value) })}>{[3, 5, 10].map((n) => <option key={n} value={n}>{n}</option>)}</Select></label>
          <button type="button" className="btn" onClick={() => { setAjustes(false); void guardar({ activa: false }); }}>Apagar</button>
        </div>}
        {!!lista.length && <ul>{lista.map((n) => (
          <li key={n.id}>
            <div><Link to={recordUrl('company', n.empresa_id)}>{n.empresa}</Link>
              <b>{n.titulo}</b>
              <p>{[n.detalle, n.ofrecer].filter(Boolean).join(' ')} {n.url && <a href={n.url} target="_blank" rel="noreferrer noopener">{n.fuente ?? 'Ver la fuente'}</a>}</p>
              <p className="small muted">{n.motivo}.</p></div>
            <div className="nov-acc">
              <button type="button" className="btn sm" disabled={ocupado} onClick={() => setTarea(n)}>Crear tarea</button>
              <button type="button" className="btn ghost sm" disabled={ocupado} aria-label={`Me sirvió: ${n.titulo}`} onClick={() => void votar(n, { accion: 'sirve' })}>Me sirvió</button>
              <button type="button" className="btn ghost sm" disabled={ocupado} aria-label={`No me sirvió: ${n.titulo}`} onClick={() => void votar(n, { accion: 'descartar' })}>No me sirvió</button>
            </div>
          </li>))}</ul>}
        {d.novedades.length > VISIBLES && <button type="button" className="btn ghost sm" onClick={() => setTodas(!todas)}>{todas ? 'Ver menos' : `Ver las ${d.novedades.length}`}</button>}
        {pie && <p className="small muted" role="status">{!d.novedades.length && 'Nada nuevo para revisar. '}{pie}</p>}
      </div>
      {tarea && <NuevaTarea inicial={{ subject: `${tarea.empresa}: ${tarea.titulo}`, body: [tarea.ofrecer, tarea.detalle, tarea.url].filter(Boolean).join('\n'), links: [{ id: tarea.empresa_id, type: 'company', name: tarea.empresa }] }}
        onClose={() => setTarea(null)} onCreated={(t) => { const n = tarea; setTarea(null); void votar(n, { accion: 'tarea', tarea_id: t.id }); }} />}
      {claude.ventana}
    </div>
  );
}
