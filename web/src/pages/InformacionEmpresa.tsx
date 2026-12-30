import { useEffect, useState } from 'react';
import { EMPRESA } from '../../../src/empresa';
import { Cargando, fmtDate, fmtFechaCorta, fmtRelative, http, Icon, useAsync, useMeta, useToast, type CrmRecord } from '../lib';
import { Beta } from '../beta';
import { useConectarClaude } from '../ConectarClaude';
import { NuevaTarea } from '../TareaPanel';
import { MarcaNombre } from './MarcaNombre';

// «Información» de la empresa (docs/INFORMACION-EMPRESAS.md): lo que investiga el Claude de cada ejecutiva, con su suscripción. El botón
// abre su Claude con el mensaje escrito; lo que encuentra lo guarda él por el conector y acá se ve, se descarta o pasa a una tarea.
interface Dato { id: number; tipo: string; titulo: string; detalle: string | null; ofrecer: string | null; para_fecha: string | null; fecha: string | null; fuente: string | null; url: string | null; estado: string }
interface Datos {
  disparadores: Dato[]; novedades: Dato[]; base: Array<{ campo: string; nombre: string; dato: Dato | null }>; marcas_fichas: Array<{ id: number; nombre: string; imagen: string | null }>; marcas_propuestas: Dato[]; extras: Dato[];
  compra: { productos: Array<{ nombre: string; pedidos: number }>; cada_dias: number | null; ultima_compra: string | null; cotizaciones: number; ganadas: number };
  ultima: { quien: string | null; at: string; nuevos: number; sin_datos: string[]; vieja: boolean } | null;
  en_curso: { user_id: number; quien: string | null; at: string } | null; puede: boolean;
}

export const mensajeInvestigar = (e: { id: number; name: string }, pedido: string) =>
  `Investigá la empresa «${e.name}» (empresa ${e.id} de ${EMPRESA.hub}). Empezá con la herramienta investigacion_empezar del conector ${EMPRESA.hub}, que te dice qué buscar y qué ya sabemos. `
  + 'Buscá en internet, guardá lo que encuentres con investigacion_guardar y al final contame en pocas líneas lo más importante.'
  + (pedido.trim() ? ` Además, buscá esto: ${pedido.trim()}` : '');

const Fuente = ({ d }: { d: Dato }) => d.url ? <a href={d.url} target="_blank" rel="noreferrer noopener">{d.fuente ?? 'Ver la fuente'}</a> : d.fuente ? <span className="muted">{d.fuente}</span> : null;

export function InformacionEmpresa({ empresa, onChange }: { empresa: CrmRecord; onChange: () => void }) {
  const { meta } = useMeta();
  const toast = useToast();
  const claude = useConectarClaude();
  const base = `/records/company/${empresa.id}/informacion`;
  const res = useAsync(() => http<Datos>('GET', base), [empresa.id]);
  const [pedido, setPedido] = useState('');
  const [abierto, setAbierto] = useState(false);   // ya abrió su Claude: se ofrece copiar el mensaje, por si no quedó escrito
  const [tarea, setTarea] = useState<Dato | null>(null);
  const [ocupado, setOcupado] = useState<number | null>(null);
  // Al volver de Claude a esta pestaña, lo que haya guardado aparece solo.
  const { reload } = res;
  useEffect(() => {
    const volver = () => { if (document.visibilityState === 'visible') reload(); };
    document.addEventListener('visibilitychange', volver);
    return () => document.removeEventListener('visibilitychange', volver);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const d = res.data;
  if (!d) return <div className="panel-body">{res.error ? <p role="alert">{res.error} <button className="btn sm" onClick={reload}>Reintentar</button></p> : <Cargando />}</div>;
  const mensaje = mensajeInvestigar(empresa, pedido);
  const copiar = () => (navigator.clipboard?.writeText(mensaje) ?? Promise.reject()).then(() => toast('Mensaje copiado: pegalo en Claude'), () => toast('No se pudo copiar el mensaje', true));
  const cambiar = async (x: Dato, body: Record<string, unknown>, listo?: string) => {
    setOcupado(x.id);
    try { await http('POST', `${base}/${x.id}`, body); if (listo) toast(listo); res.reload(); if (body.accion === 'agregar_marca') onChange(); }
    catch (e) { toast((e as Error).message, true); } finally { setOcupado(null); }
  };
  const descartar = (x: Dato) => d.puede && <button type="button" className="btn ghost sm" disabled={ocupado === x.id} aria-label={`Descartar: ${x.titulo}`} onClick={() => void cambiar(x, { accion: 'descartar' }, 'Descartado. Claude no lo vuelve a traer.')}>Descartar</button>;
  const renglon = (x: Dato, accion?: React.ReactNode) => (
    <li key={x.id} className="inv-it">
      <span className="inv-f">{x.fecha ? fmtFechaCorta(x.fecha) : ''}</span>
      <div><b>{x.titulo}</b><p>{[x.detalle, x.ofrecer].filter(Boolean).join(' ')} <Fuente d={x} /></p></div>
      <div className="inv-acc">{accion}{descartar(x)}</div>
    </li>
  );
  const otra = d.en_curso && d.en_curso.user_id !== meta.me.id ? d.en_curso : null;
  const boton = <><Icon name="external" size={14} />Investigar con mi Claude</>;
  const nada = !d.ultima && !d.disparadores.length && !d.novedades.length && !d.extras.length && !d.base.some((b) => b.dato) && !d.marcas_propuestas.length;
  const c = d.compra;

  return (
    <div className="panel-body inv">
      {d.puede && <div className="inv-cab">
        <input className="input" value={pedido} maxLength={400} aria-label="Algo puntual para buscar" placeholder="¿Algo puntual para buscar?" onChange={(e) => setPedido(e.target.value)} />
        {claude.conectado === false
          ? <button type="button" className="btn primary" onClick={claude.abrir}>{boton}</button>
          : <a className="btn primary" href={`https://claude.ai/new?q=${encodeURIComponent(mensaje)}`} target="_blank" rel="noreferrer" onClick={() => setAbierto(true)}>{boton}</a>}
      </div>}
      <p className="inv-estado small muted" role="status">
        <Beta de="informacion-empresas" />
        {otra ? <span>{otra.quien ?? 'Otra persona'} la está investigando desde {fmtRelative(otra.at)}. Lo que encuentre aparece acá.</span>
          : abierto || d.en_curso ? <span>En Claude, tocá enviar. Cuando termine, volvé acá. <button type="button" className="link-btn" onClick={copiar}>Copiar el mensaje</button></span>
            : d.ultima ? <span>La investigó {d.ultima.quien ?? 'alguien del equipo'} el {fmtDate(d.ultima.at)}.{d.ultima.vieja && ' Conviene volver a investigar.'}</span>
              : <span>{!d.puede ? 'Todavía no la investigaron.' : claude.conectado === false ? 'Primero hay que conectar tu Claude con el Hub. Se hace una sola vez.' : 'Se abre tu Claude con el pedido escrito. Lo que encuentra queda acá para todo el equipo.'}</span>}
      </p>

      {!nada && <>
        <section className="inv-sec"><h3>Posibles pedidos</h3>
          {d.disparadores.length ? <ul>{d.disparadores.map((x) => renglon(x, x.estado === 'tarea' ? <span className="tag ok">Con tarea</span>
            : d.puede && <button type="button" className="btn sm" onClick={() => setTarea(x)}>Crear tarea</button>))}</ul> : <p className="muted">No hay ninguno por ahora.</p>}
        </section>
        <section className="inv-sec"><h3>Novedades de los últimos 90 días</h3>
          {d.novedades.length ? <ul>{d.novedades.map((x) => renglon(x))}</ul> : <p className="muted">No hay ninguna.</p>}
        </section>
      </>}
      <section className="inv-sec"><h3>Cómo te compra</h3>
        <dl className="inv-dat">
          {!!c.productos.length && <div><dt>Lo más comprado</dt><dd>{c.productos.map((p) => p.nombre).join(", ")}</dd></div>}
          <div><dt>Compra cada</dt><dd>{c.cada_dias == null ? <span className="muted">Todavía no hay compras suficientes</span> : `${c.cada_dias} días`}</dd></div>
          <div><dt>Cotizaciones</dt><dd>{c.cotizaciones ? `${c.cotizaciones} en 12 meses, ${c.ganadas} ${c.ganadas === 1 ? 'ganada' : 'ganadas'}` : <span className="muted">Ninguna en 12 meses</span>}</dd></div>
        </dl>
      </section>
      <section className="inv-sec"><h3>La empresa</h3>
        <dl className="inv-dat">
          {d.base.map((b) => b.dato && <div key={b.campo}><dt>{b.nombre}</dt><dd>{b.dato.titulo} <Fuente d={b.dato} /></dd></div>)}
          <div><dt>Marcas</dt><dd className="inv-marcas">
            {d.marcas_fichas.map((m) => <span key={m.id} className={m.imagen ? undefined : 'chip'}><MarcaNombre marca={m} /></span>)}
            {!d.marcas_fichas.length && !d.marcas_propuestas.length && <span className="muted">Sin cargar</span>}
            {d.marcas_propuestas.map((m) => <span key={m.id} className="inv-propuesta">
              {d.puede ? <><button type="button" className="btn sm" disabled={ocupado === m.id} onClick={() => void cambiar(m, { accion: 'agregar_marca' }, `${m.titulo} quedó en las marcas`)}><Icon name="plus" size={12} />Agregar {m.titulo}</button>
                <button type="button" className="btn ghost sm" disabled={ocupado === m.id} aria-label={`Descartar la marca ${m.titulo}`} onClick={() => void cambiar(m, { accion: 'descartar' })}>Descartar</button></>
                : <span className="muted">{m.titulo} (sin confirmar)</span>}</span>)}
          </dd></div>
        </dl>
      </section>
      {!!d.extras.length && <section className="inv-sec"><h3>Otros datos</h3><ul>{d.extras.map((x) => renglon(x))}</ul></section>}
      {!!d.ultima?.sin_datos.length && <p className="inv-estado small muted">Buscó y no encontró: {d.ultima.sin_datos.join(', ')}.</p>}
      {tarea && <NuevaTarea inicial={{ subject: `${empresa.name}: ${tarea.titulo}`, body: [tarea.ofrecer, tarea.detalle, tarea.url].filter(Boolean).join('\n'), links: [{ id: empresa.id, type: 'company', name: empresa.name }] }}
        onClose={() => setTarea(null)} onCreated={(t) => { const x = tarea; setTarea(null); void cambiar(x, { accion: 'tarea', tarea_id: t.id }); }} />}
      {claude.ventana}
    </div>
  );
}
