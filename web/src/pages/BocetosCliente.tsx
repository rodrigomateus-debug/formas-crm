import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Beta } from '../beta';
import { Modal } from '../components';
import { Cargando, fmtDate, http, useAsync, useToast } from '../lib';
import { Select } from '../Select';
import { textoParaCliente } from '../../../src/worker/bocetosClienteTexto';
import type { EstadoArchivo } from '../../../src/worker/bocetoRegla';
import { BocetoMini, BotonArchivos, subir } from './Bocetos';

// Mandarle los bocetos al cliente y anotar qué contestó (src/worker/bocetosCliente.ts; Ro, 24/12/2026). Todo viene cargado: la última
// versión de cada producto, el contacto si se sabe quién es, y el texto. Nada sale solo.
type Respuesta = 'aprobado' | 'cambios';
interface BocetoEnvio { id: number; version: number; nombre: string; mime: string | null; size: number | null; cliente: string | null; cliente_dijo: string | null; estado: EstadoArchivo }
interface Producto { clave: string; nombre: string; cantidad: number | null; foto: string | null; entregado: boolean; boceto: BocetoEnvio | null }
interface Contacto { id: number; nombre: string; email: string | null; de: 'pedido' | 'negocio' | 'empresa' }
interface Envio { id: number; at: string; para: string; asunto: string; quien: string | null; confirmado: boolean; pide_aprobar: boolean; contesto: Array<{ id: number; at: string; de: string; texto: string }>;
  items: Array<{ boceto_id: number; producto: string; version: number; mime: string | null; respuesta: Respuesta | null; comentario: string | null; respondido_at: string | null; por: string | null; vigente: boolean }> }
interface Info { puede_mandar: boolean; motivo?: string; desde: string; firma: string; max_archivos: number; empresa: { id: number; nombre: string } | null; dominio: string | null; dominios_casa: string[];
  productos: Producto[]; contactos: Contacto[]; sugerido: number | null; cc: string[]; asunto: string; envios: Envio[] }
export interface PropsBocetosCliente { type: 'order' | 'deal'; recordId: number; ver: 'mandar' | 'respuesta'; soloBoceto?: number; onCerrar: () => void; onCambio: () => void }

const peso = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toLocaleString('es-AR', { maximumFractionDigits: 1 })} MB`);
const unidades = (n: number | null) => (n == null ? '' : `${n.toLocaleString('es-AR')} ${n === 1 ? 'unidad' : 'unidades'} · `);
const DE = { pedido: 'del pedido', negocio: 'del negocio', empresa: 'de la empresa' } as const;
const dominioDe = (m: string) => m.trim().toLowerCase().split('@')[1] ?? '';

export default function BocetosCliente(p: PropsBocetosCliente) {
  const res = useAsync(() => http<Info>('GET', `/records/${p.type}/${p.recordId}/bocetos/cliente`), [p.type, p.recordId]);
  const [ver, setVer] = useState(p.ver);
  const titulo = ver === 'mandar' ? 'Mandar bocetos al cliente' : 'Qué contestó el cliente';
  // Fuera de la tarjeta (portal): soltar un archivo o tocar adentro no llega a los productos.
  return createPortal(<div onClick={(e) => e.stopPropagation()} onDrop={(e) => e.stopPropagation()}>
    {!res.data || res.error ? <Modal title={titulo} tag={<Beta de="bocetos-cliente" />} onClose={p.onCerrar} footer={<button className="btn" onClick={p.onCerrar}>Cerrar</button>}>
      {res.error ? <div className="aviso bad">{res.error}</div> : <Cargando />}</Modal>
      : ver === 'mandar' ? <Mandar {...p} titulo={titulo} m={res.data} recargar={res.reload} />
        : <Contesto {...p} titulo={titulo} m={res.data} corregir={() => setVer('mandar')} />}
  </div>, document.body);
}

const OTRA = 'otra';
function Mandar({ type, recordId, soloBoceto, m, titulo, recargar, onCerrar, onCambio }: PropsBocetosCliente & { m: Info; titulo: string; recargar: () => void }) {
  const toast = useToast();
  const [quien, setQuien] = useState(m.sugerido ? String(m.sugerido) : m.contactos.length ? '' : OTRA);
  const [nueva, setNueva] = useState({ nombre: '', mail: '' });
  const [cc, setCc] = useState(m.cc.join(', '));
  const [asunto, setAsunto] = useState(m.asunto);
  const [escrito, setEscrito] = useState<string | null>(null);   // el texto cambiado a mano; vacío: se arma solo
  const [aprobar, setAprobar] = useState(true);
  // Lo que se marcó o desmarcó; lo demás, por defecto: lo que todavía no se le mandó ni aprobó.
  const [marcas, setMarcas] = useState<Record<number, boolean>>({});
  const [subiendo, setSubiendo] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState('');
  const clave = useRef(crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);

  const va = (p: Producto) => !!p.boceto && (marcas[p.boceto.id] ?? (soloBoceto ? p.boceto.id === soloBoceto : !p.entregado && p.boceto.estado !== 'para_aprobar' && (!p.boceto.cliente || p.boceto.cliente === 'mandar')));
  const elegidos = m.productos.filter(va);
  const contacto = m.contactos.find((c) => String(c.id) === quien);
  const mail = contacto?.email ?? nueva.mail.trim().toLowerCase(), nombre = contacto?.nombre ?? nueva.nombre.trim();
  const corregidos = elegidos.some((p) => p.boceto!.version > 1 && p.boceto!.cliente === 'mandar');
  const texto = escrito ?? textoParaCliente({ cliente: nombre.split(/\s+/)[0] ?? '', firma: m.firma, cuantos: elegidos.length || 1, aprobar, corregidos, pedido: type === 'order' });
  const total = elegidos.reduce((n, p) => n + (p.boceto!.size ?? 0), 0);
  const mailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail), prueba = mailOk && m.dominios_casa.includes(dominioDe(mail));
  const otroDominio = mailOk && !prueba && !!m.dominio && dominioDe(mail) !== m.dominio;
  const falta = !m.puede_mandar ? 'No lo podés mandar' : !elegidos.length ? 'Elegí qué bocetos van' : !quien ? 'Elegí a quién se lo mandás' : !mailOk ? 'Falta el mail del cliente'
    : !contacto && !nombre && !prueba ? 'Falta el nombre' : total > m.max_archivos ? 'Los archivos pesan demasiado' : !asunto.trim() || !texto.trim() ? 'Falta el asunto o el texto' : '';
  const resumen = `${elegidos.length} ${elegidos.length === 1 ? 'boceto adjunto' : 'bocetos adjuntos'}, ${peso(total)}`;
  const detalle = !m.puede_mandar ? m.motivo ?? '' : total > m.max_archivos ? `${peso(total)} y Gmail acepta ${peso(m.max_archivos)}. Mandalos en dos mails.` : falta ? (elegidos.length ? `${resumen}.` : 'Marcá al menos uno.') : `${resumen}. Sale desde ${m.desde}.`;
  const ocupado = enviando || !!subiendo;
  const dudoso = m.envios.find((e) => !e.confirmado);

  const cargar = async (p: Producto, f: File) => {
    setSubiendo(p.clave); setError('');
    try {
      const b = await subir(type, recordId, { file: f, producto: p.clave, productoNombre: p.nombre, tipo: f.type.startsWith('image/') ? 'referencia' : 'tecnico' }, () => undefined);
      setMarcas((x) => ({ ...x, [b.id]: true }));
      recargar(); onCambio();
    } catch (e) { setError((e as Error).message); } finally { setSubiendo(null); }
  };
  const enviar = async () => {
    setEnviando(true); setError('');
    try {
      const r = await http<{ para: string; prueba?: boolean; avisos: string[] }>('POST', `/records/${type}/${recordId}/bocetos/cliente`, {
        ...(contacto ? { contact_id: contacto.id, ...(contacto.email ? {} : { mail }) } : { nombre, mail }), cc, asunto, texto, aprobar, bocetos: elegidos.map((p) => p.boceto!.id), clave: clave.current });
      const mal = r.avisos.find((x) => /^El mail salió/.test(x));
      toast(mal ?? (r.prueba ? `Prueba enviada a ${r.para}` : `Bocetos enviados a ${r.para}`), !!mal);
      onCambio(); onCerrar();
    } catch (e) { setError((e as Error).message); setEnviando(false); }
  };
  const salir = () => { if (!ocupado) onCerrar(); };
  return <Modal title={titulo} tag={<Beta de="bocetos-cliente" />} onClose={salir} footer={<>
    <div className={`mi-pie${error ? ' mal' : ''}`} role={error ? 'alert' : 'status'}><div><strong>{error ? 'No se pudo' : falta || 'Listo para enviar'}</strong><span>{error || detalle}</span></div></div>
    <button className="btn" onClick={salir} disabled={ocupado}>Cancelar</button>
    <button className="btn primary" onClick={enviar} disabled={ocupado || !!falta} aria-busy={enviando}>{enviando ? 'Enviando…' : 'Enviar mail'}</button>
  </>}>
    <div className="mi bc">
      {dudoso && <div className="aviso warn">El {fmtDate(dudoso.at, true)} se intentó mandar a {dudoso.para} y Gmail no confirmó si salió. Fijate en los Enviados{dudoso.quien ? ` de ${dudoso.quien}` : ''} antes de mandarlo de nuevo.</div>}
      <div className="mi-datos">
        <div className="bc-campo"><span>Para</span><Select className="input" aria-label="Para" value={quien} placeholder="Elegí a quién" onChange={(e) => setQuien(e.target.value)}>
          {m.contactos.map((c) => <option key={c.id} value={c.id}>{`${c.nombre} · ${c.email ?? 'sin mail'} · ${DE[c.de]}`}</option>)}
          <option value={OTRA}>Otra persona…</option>
        </Select></div>
        {quien === OTRA && <label><span>Nombre</span><input className="input" value={nueva.nombre} onChange={(e) => setNueva({ ...nueva, nombre: e.target.value })} placeholder="Nombre y apellido" /></label>}
        {(quien === OTRA || (contacto && !contacto.email)) && <label><span>Mail</span><input className="input" type="email" value={nueva.mail} onChange={(e) => setNueva({ ...nueva, mail: e.target.value })} placeholder="mail del cliente" /></label>}
        <p className="mi-meta bc-ayuda">{prueba ? 'Es una casilla propia: sale como prueba y los bocetos no quedan esperando al cliente.'
          : otroDominio ? <strong>El mail no es de {m.dominio}, el dominio de {m.empresa?.nombre}. Fijate que sea la persona correcta.</strong>
            : quien === OTRA ? `Queda guardado como contacto${m.empresa ? ` de ${m.empresa.nombre}` : ''}.`
              : contacto && !contacto.email ? 'El mail queda guardado en su ficha.'
                : contacto?.de === 'empresa' ? `Queda como contacto ${type === 'order' ? 'del pedido' : 'del negocio'}.`
                  : !quien ? `${type === 'order' ? 'El pedido' : 'El negocio'} no tiene un contacto con mail. Elegí uno${m.empresa ? ` de ${m.empresa.nombre}` : ''} o cargá otra persona.` : ''}</p>
        <label><span>Copia</span><input className="input" value={cc} onChange={(e) => setCc(e.target.value)} placeholder="Opcional" /></label>
        <label><span>Asunto</span><input className="input" value={asunto} onChange={(e) => setAsunto(e.target.value)} /></label>
      </div>
      <section className="mi-bloque"><header><div><h3>Bocetos</h3><p>Va la última versión de cada producto.</p></div></header>
        <ul className="bc-lista">{m.productos.map((p) => {
          const b = p.boceto, detalleB = !b ? 'Todavía no tiene boceto' : `Boceto v${b.version}${b.size ? `, ${peso(b.size)}` : ''}`;
          const nota = !b ? '' : b.cliente === 'espera' ? 'Ya se lo mandaste y no contestó' : b.cliente === 'aprobado' ? 'Ya lo aprobó' : b.cliente === 'cambios' ? `Pidió cambios${b.cliente_dijo ? `: ${b.cliente_dijo}` : ''}` : b.estado === 'para_aprobar' ? 'Está marcado para corregir' : b.cliente === 'mandar' ? 'Versión nueva' : '';
          return <li key={`${p.clave}|${p.nombre}`} aria-label={p.nombre}>
            <span className="bc-mini">{b ? <BocetoMini b={b} /> : p.foto ? <img src={p.foto} alt="" /> : <span className="mi-sin">Sin foto</span>}</span>
            <div className="bc-texto"><strong>{p.nombre}</strong><span>{unidades(p.cantidad)}{detalleB}</span>{nota && <span>{nota}</span>}</div>
            {b ? <><a className="btn ghost sm" href={`/api/bocetos/${b.id}/archivo`} target="_blank" rel="noreferrer">Ver</a>
              <input type="checkbox" checked={va(p)} disabled={ocupado} aria-label={`Mandar el boceto de ${p.nombre}`} onChange={(e) => setMarcas({ ...marcas, [b.id]: e.target.checked })} /></>
              : <BotonArchivos className="btn sm" multiple={false} disabled={ocupado} onArchivos={(f) => cargar(p, f[0])}>{subiendo === p.clave ? 'Subiendo…' : 'Cargar boceto'}</BotonArchivos>}
          </li>;
        })}</ul>
      </section>
      <section className="mi-bloque"><header><div><h3>Texto del mail</h3><p>Abajo va la imagen de cada boceto, y los archivos adjuntos.</p></div>
        {escrito != null && <button type="button" className="btn ghost sm" onClick={() => setEscrito(null)}>Volver al original</button>}</header>
        <textarea className="input" aria-label="Texto" rows={Math.min(14, texto.split('\n').length + 2)} value={texto} onChange={(e) => setEscrito(e.target.value)} />
        <label className="bc-aprobar"><input type="checkbox" checked={aprobar} onChange={(e) => setAprobar(e.target.checked)} />
          <span><strong>Necesito que los apruebe</strong><span>{aprobar ? 'Hasta que conteste, Producción los ve como «Esperando al cliente».' : 'Se los mandás para que los tenga. Siguen como están.'}</span></span></label>
      </section>
    </div>
  </Modal>;
}

// Una respuesta por producto. Arriba, lo que escribió el cliente (lo trae Gmail), para no tener que ir a buscarlo.
function Contesto({ m, titulo, onCerrar, onCambio, corregir }: PropsBocetosCliente & { m: Info; titulo: string; corregir: () => void }) {
  const toast = useToast();
  const reales = m.envios.filter((e) => e.confirmado && !m.dominios_casa.includes(dominioDe(e.para)));
  const pendiente = (e: Envio) => e.pide_aprobar && e.items.some((i) => i.vigente && !i.respuesta);
  const [id, setId] = useState((reales.find(pendiente) ?? reales[0])?.id ?? 0);
  const e = reales.find((x) => x.id === id);
  const [puestas, setPuestas] = useState<Record<string, { respuesta: Respuesta | null; comentario: string }>>({});
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  if (!e) return <Modal title={titulo} tag={<Beta de="bocetos-cliente" />} onClose={onCerrar} footer={<><button className="btn" onClick={onCerrar}>Cerrar</button><button className="btn primary" onClick={corregir}>Mandar bocetos</button></>}>
    <p>Todavía no se le mandaron bocetos al cliente.</p></Modal>;
  const k = (b: number) => `${e.id}|${b}`;
  const de = (i: Envio['items'][number]) => puestas[k(i.boceto_id)] ?? { respuesta: i.respuesta, comentario: i.comentario ?? '' };
  const poner = (i: Envio['items'][number], x: Partial<{ respuesta: Respuesta | null; comentario: string }>) => setPuestas({ ...puestas, [k(i.boceto_id)]: { ...de(i), ...x } });
  const cambiaron = e.items.filter((i) => { const x = de(i); return x.respuesta !== i.respuesta || (x.respuesta === 'cambios' && x.comentario.trim() !== (i.comentario ?? '')); });
  const n = (r: Respuesta | null) => e.items.filter((i) => de(i).respuesta === r).length;
  const sinDecir = e.items.find((i) => de(i).respuesta === 'cambios' && !de(i).comentario.trim());
  const cuenta = [n('aprobado') && `${n('aprobado')} ${n('aprobado') === 1 ? 'aprobado' : 'aprobados'}`, n('cambios') && `${n('cambios')} con cambios`, n(null) && `${n(null)} sin contestar`].filter(Boolean).join(', ');
  const guardar = async () => {
    setGuardando(true); setError('');
    try {
      const r = await http<{ aprobados: number; cambios: number }>('POST', `/bocetos/envios/${e.id}/respuesta`, { mail_id: e.contesto[0]?.id, respuestas: cambiaron.map((i) => ({ boceto_id: i.boceto_id, respuesta: de(i).respuesta, comentario: de(i).comentario })) });
      toast(r.cambios ? 'Guardado. Al cargar la versión corregida, mandásela desde acá' : 'Guardado');
      onCambio(); onCerrar();
    } catch (x) { setError((x as Error).message); setGuardando(false); }
  };
  const salir = () => { if (!guardando) onCerrar(); };
  return <Modal title={titulo} tag={<Beta de="bocetos-cliente" />} onClose={salir} footer={<>
    <div className={`mi-pie${error ? ' mal' : ''}`} role={error ? 'alert' : 'status'}><div><strong>{error ? 'No se pudo' : sinDecir ? 'Falta qué cambios pidió' : cuenta}</strong><span>{error || (sinDecir ? sinDecir.producto : m.puede_mandar ? `Se mandó el ${fmtDate(e.at, true)} a ${e.para}` : m.motivo ?? '')}</span></div></div>
    <button className="btn" onClick={salir} disabled={guardando}>Cancelar</button>
    <button className="btn primary" onClick={guardar} disabled={guardando || !!sinDecir || !cambiaron.length || !m.puede_mandar} aria-busy={guardando}>{guardando ? 'Guardando…' : 'Guardar'}</button>
  </>}>
    <div className="mi bc">
      {reales.length > 1 && <div className="mi-datos"><div className="bc-campo"><span>Mail</span><Select className="input" aria-label="Mail" value={String(id)} onChange={(x) => setId(Number(x.target.value))}>
        {reales.map((x) => <option key={x.id} value={x.id}>{`${fmtDate(x.at, true)} · ${x.para} · ${x.items.length} ${x.items.length === 1 ? 'boceto' : 'bocetos'}`}</option>)}</Select></div></div>}
      {e.contesto.length ? e.contesto.slice(0, 3).map((x) => <blockquote key={x.id} className="bc-mail"><span>{x.de}, {fmtDate(x.at, true)}</span>{x.texto}</blockquote>)
        : <div className="bc-mail vacio">Todavía no entró una respuesta por mail. Si te contestó por otro lado, anotalo igual.</div>}
      <ul className="bc-lista">{e.items.map((i) => { const x = de(i); return <li key={i.boceto_id} aria-label={i.producto} className="bc-respuesta">
        <span className="bc-mini"><BocetoMini b={{ id: i.boceto_id, nombre: i.producto, mime: i.mime }} /></span>
        <div className="bc-texto"><strong>{i.producto}</strong><span>Boceto v{i.version}{i.vigente ? '' : ', ya hay uno más nuevo'}{i.respuesta && i.por ? ` · Lo anotó ${i.por} el ${fmtDate(i.respondido_at!)}` : ''}</span></div>
        <div className="seg" role="group" aria-label={`Qué contestó de ${i.producto}`}>{([['aprobado', 'Aprobado'], ['cambios', 'Pide cambios'], [null, 'No contestó']] as const).map(([v, t]) =>
          <button key={t} type="button" className={x.respuesta === v ? 'on' : ''} aria-pressed={x.respuesta === v} disabled={guardando || !m.puede_mandar} onClick={() => poner(i, { respuesta: v })}>{t}</button>)}</div>
        {x.respuesta === 'cambios' && <input className="input" aria-label={`Qué cambios pidió para ${i.producto}`} placeholder="Qué cambios pidió" value={x.comentario} disabled={guardando} onChange={(ev) => poner(i, { comentario: ev.target.value })} />}
      </li>; })}</ul>
      <p className="mi-meta">Queda guardado qué versión aprobó y cuándo. Producción lo ve en cada producto.</p>
    </div>
  </Modal>;
}
