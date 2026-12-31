import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Cargando, esOperaciones, fmtDate, fmtFechaCorta, fmtMoneyExact, fmtNumber, http, ladoComercial, missingFor, qs, recordUrl, safeUrl, soloMira, useAsync, useMeta, useToast, type CrmRecord, type Stage } from '../lib';
import { CreateRecord, Modal, RecordPicker, userOption } from '../components';
import { MostrarOcultar } from '../botones';
import { MenuMas, type AccionMas } from '../MenuMas';
import { Beta } from '../beta';
import { Select } from '../Select';
import { StageProps } from './Board';

// Cotizaciones que se hacen en formas.shop y entran solas al Hub (src/worker/cotizaciones.ts, docs/STP-API.md): en la ficha
// del negocio, las que esperan que se les elija negocio (en Negocios) y la conexión con STP (Configuración → Integraciones).

interface Rango { opciones: number; desde: number; hasta: number }
interface Pdf { url: string; size: number; recibido_at: string }
interface Elegido { producto: number; cantidad: number; precio_unitario: number }
interface Cot extends Rango {
  id: number; numero: string; cliente: string | null; link: string; link_pdf: string | null; pdf: Pdf | null; moneda: string;
  productos: Array<{ sku: string | null; nombre: string; opciones: Array<{ cantidad: number; precio_unitario: number }> }>;
  elegido: Elegido[] | null; monto_elegido: number | null;
  estado: 'vigente' | 'anulada'; version: number; owner_id: number | null; negocio: { id: number; nombre: string } | null; actualizada_at: string;
  versiones: Array<Rango & { version: number; link: string; recibida_at: string; pdf: Pdf | null }>;
}

const cuenta = (n: number, uno: string, varios = `${uno}s`) => `${fmtNumber(n)} ${n === 1 ? uno : varios}`;
// Las opciones no se suman: se dice entre cuánto va cada una.
const rango = (r: Rango, moneda: string) => (r.desde === r.hasta ? fmtMoneyExact(r.desde, moneda) : `${fmtMoneyExact(r.desde, moneda)} a ${fmtMoneyExact(r.hasta, moneda)}`);
const cuantas = (r: Rango) => cuenta(r.opciones, 'opción', 'opciones');
const plano = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Los productos con sus cantidades, una por renglón y los importes en columna. Si se puede elegir, se marca una cantidad por
// producto y la suma va al monto. `marcado`: de cada producto, el lugar de la opción (la misma cantidad puede tener dos precios).
function Productos({ c, onUsar }: { c: Cot; onUsar?: (e: Elegido[]) => Promise<void> }) {
  const [marcado, setMarcado] = useState<Record<number, number>>(() => (c.elegido ? Object.fromEntries(c.elegido.map((e) => [e.producto, c.productos[e.producto].opciones.findIndex((o) => o.cantidad === e.cantidad && o.precio_unitario === e.precio_unitario)]))
    : c.opciones === 1 ? { 0: 0 } : {}));
  const [busy, setBusy] = useState(false);
  const elegido = Object.entries(marcado).map(([p, o]) => ({ producto: Number(p), ...c.productos[Number(p)].opciones[o] }));
  const suma = Math.round(elegido.reduce((s, e) => s + e.cantidad * e.precio_unitario, 0) * 100) / 100;
  const igual = !!c.elegido && c.elegido.length === elegido.length && c.elegido.every((e) => elegido.some((x) => x.producto === e.producto && x.cantidad === e.cantidad && x.precio_unitario === e.precio_unitario));
  const tocar = (p: number, opcion: number) => setMarcado((m) => { const { [p]: antes, ...resto } = m; return antes === opcion ? resto : { ...resto, [p]: opcion }; });
  return (
    <div className="cot-detalle">
      <p className="cot-ayuda">{onUsar ? 'Marcá lo que es más probable que compre. ' : ''}Valores sin IVA.</p>
      {c.productos.map((p, i) => (
        <div key={i} className="cot-producto" role="group" aria-label={p.nombre}>
          <div className="cot-nombre">{p.nombre}</div>
          {p.opciones.map((o, j) => {
            const datos = <><span>{fmtNumber(o.cantidad)} u. <span className="muted">a {fmtMoneyExact(o.precio_unitario, c.moneda)}</span></span><span className="cot-importe">{fmtMoneyExact(o.cantidad * o.precio_unitario, c.moneda)}</span></>;
            return onUsar ? <label key={j} className="cot-linea elegible"><input type="checkbox" checked={marcado[i] === j} onChange={() => tocar(i, j)} />{datos}</label>
              : <div key={j} className="cot-linea">{datos}</div>;
          })}
        </div>
      ))}
      {onUsar && !igual && !!elegido.length && <div className="cot-suma">
        <div className="cot-linea"><span>Suma de lo marcado</span><b className="cot-importe">{fmtMoneyExact(suma, c.moneda)}</b></div>
        <button className="btn sm primary" disabled={busy} aria-busy={busy} onClick={async () => { setBusy(true); await onUsar(elegido); setBusy(false); }}>{busy ? 'Guardando…' : 'Usar como monto'}</button>
      </div>}
    </div>
  );
}

// En la ficha del negocio, en la compu y en el celular (`movil`: la etapa se cambia arriba, con su botón). Sin cotizaciones no
// aparece.
export function CotizacionesCard({ record, onChange, movil = false }: { record: CrmRecord; onChange: () => void; movil?: boolean }) {
  const { meta } = useMeta();
  const toast = useToast();
  const nada = esOperaciones(meta.me);
  const res = useAsync(() => (nada ? Promise.resolve(null) : http<{ cotizaciones: Cot[] }>('GET', `/cotizaciones${qs({ negocio: record.id })}`).catch(() => null)), [record.id, record.props.hs_lastmodifieddate]);
  const [abierta, setAbierta] = useState<number | null>(null);
  const [pide, setPide] = useState<{ stage: Stage; missing: string[] } | null>(null);
  const lista = res.data?.cotizaciones ?? [];
  if (!lista.length) return null;

  const puede = !soloMira(meta) && (meta.me.role === 'admin' || ladoComercial(meta.me));
  const pipe = meta.pipelines.find((p) => p.id === record.props.pipeline);
  const donde = pipe?.stages.findIndex((s) => s.id === record.props.dealstage) ?? -1;
  // La etapa de este pipeline que es «Envío de cotización»: se ofrece solo si el negocio todavía no llegó.
  const envio = pipe?.stages.findIndex((s) => /envio.*cotizacion|cotizacion.*enviada/.test(plano(s.label))) ?? -1;
  const etapa = !movil && puede && donde >= 0 && envio > donde && !pipe!.stages[donde].is_closed && lista.some((c) => c.estado === 'vigente') ? pipe!.stages[envio] : null;

  const guardar = async (props: Record<string, unknown>, ok: string) => {
    try { await http('PATCH', `/records/deal/${record.id}`, { props }); toast(ok); onChange(); } catch (e) { toast((e as Error).message, true); }
  };
  const mover = (stage: Stage, extra: Record<string, unknown> = {}) => {
    const missing = missingFor(stage, { ...record.props, ...extra }, extra);
    if (missing.length) setPide({ stage, missing });
    else void guardar({ dealstage: stage.id, ...extra }, `Pasó a «${stage.label}»`);
  };
  const usar = async (c: Cot, elegido: Elegido[]) => {
    try { await http('PATCH', `/cotizaciones/${c.id}`, { elegido }); toast('Monto actualizado'); res.reload(); onChange(); } catch (e) { toast((e as Error).message, true); }
  };
  const sacar = async (c: Cot) => {
    try { await http('PATCH', `/cotizaciones/${c.id}`, { negocio: null }); toast('La sacaste de este negocio: queda en «Cotizaciones sin negocio»'); res.reload(); onChange(); } catch (e) { toast((e as Error).message, true); }
  };
  return (
    <div className={movil ? 'm-sec cot-movil' : 'panel assoc-card'}>
      <div className="panel-head"><h3>Cotizaciones <span className="muted small">({lista.length})</span></h3><Beta de="cotizaciones" /></div>
      {lista.map((c) => {
        const abierto = abierta === c.id;
        const mas: AccionMas[] = [
          ...(!c.pdf && safeUrl(c.link_pdf) ? [{ label: 'Ver el PDF en la tienda', icon: 'clip', onClick: () => window.open(safeUrl(c.link_pdf), '_blank', 'noopener') }] : []),
          ...(puede ? [{ label: 'Sacar de este negocio', icon: 'x', onClick: () => void sacar(c) }] : []),
        ];
        return (
          <div key={c.id} className="cot-item">
            <div className="cot-cab">
              <div className="grow">
                <a href={safeUrl(c.link)} target="_blank" rel="noreferrer" title="Abrir la cotización en formas.shop">N° {c.numero}</a>
                <div className="small muted">{fmtFechaCorta(c.actualizada_at)}{c.version > 1 ? ` · versión ${c.version}` : ''}</div>
              </div>
              {c.estado === 'anulada' && <span className="tag bad">Anulada</span>}
              {c.pdf && <a className="btn sm" href={c.pdf.url} target="_blank" rel="noreferrer">PDF</a>}
              <MenuMas items={mas} label={`Más de la cotización ${c.numero}`} />
            </div>
            {c.monto_elegido != null ? <div className="cot-linea"><span>Monto elegido</span><b className="cot-importe">{fmtMoneyExact(c.monto_elegido, c.moneda)}</b></div>
              : <div className="cot-linea"><span className="muted">{cuantas(c)}</span><span className="cot-importe">{rango(c, c.moneda)}</span></div>}
            <MostrarOcultar className="cot-abrir" abierto={abierto} onClick={() => setAbierta(abierto ? null : c.id)}>{abierto ? 'Ocultar' : 'Mostrar'} {c.opciones === 1 ? 'producto' : 'opciones'}</MostrarOcultar>
            {abierto && <Productos key={`${c.version}-${JSON.stringify(c.elegido)}`} c={c} onUsar={puede && c.estado === 'vigente' ? (e) => usar(c, e) : undefined} />}
            {abierto && !!c.versiones.length && <div className="cot-versiones">
              <div className="cot-nombre">Versiones anteriores</div>
              {c.versiones.map((v) => <div key={v.version} className="cot-linea"><span className="muted">Versión {v.version} · {fmtFechaCorta(v.recibida_at)}</span>
                {v.pdf && <a className="cot-importe" href={v.pdf.url} target="_blank" rel="noreferrer">PDF</a>}</div>)}
            </div>}
          </div>
        );
      })}
      {etapa && <div className="panel-body cot-pie"><button className="btn sm" onClick={() => mover(etapa)}>Pasar a «{etapa.label}»</button></div>}
      {pide && <StageProps deal={record} stage={pide.stage} missing={pide.missing} onClose={() => setPide(null)} onSave={(extra) => { const s = pide.stage; setPide(null); mover(s, extra); }} />}
    </div>
  );
}

interface Sugerencias {
  nombre: string; pipeline: string | null; empresa: { id: number; nombre: string; dominio: string | null } | null;
  empresas: Array<{ id: number; nombre: string; igual: boolean; asignada_a: string; asociable: boolean }>;
  negocios: Array<{ id: number; nombre: string; etapa: string; por: 'empresa' | 'cliente' | 'productos' }>;
}
const POR = { empresa: 'misma empresa', cliente: 'mismo cliente', productos: 'casi los mismos productos' };

// Las que llegaron sin negocio: las propias y las de quienes atiende; un administrador arranca con las de todos.
function useSinNegocio() {
  const { meta } = useMeta();
  const admin = meta.me.role === 'admin';
  const corresponde = !soloMira(meta) && (admin || ladoComercial(meta.me));
  const [todas, setTodas] = useState(admin);
  const res = useAsync(() => (corresponde ? http<{ cotizaciones: Cot[] }>('GET', `/cotizaciones${qs({ sin_negocio: 1, todas: todas ? 1 : undefined })}`).catch(() => null) : Promise.resolve(null)), [corresponde, todas]);
  return { corresponde, admin, todas, setTodas, res, lista: res.data?.cotizaciones ?? [] };
}
type SinNegocio = ReturnType<typeof useSinNegocio>;

function Parecidos({ negocios, onUsar }: { negocios: Sugerencias['negocios']; onUsar: (n: Sugerencias['negocios'][number]) => void }) {
  return (
    <div className="cot-parecidos">
      {negocios.map((n) => (
        <div key={n.id} className="cot-cab">
          <div className="grow"><a href={recordUrl('deal', n.id)} target="_blank" rel="noreferrer">{n.nombre}</a><div className="small muted">{n.etapa} · {POR[n.por]}</div></div>
          <button type="button" className="btn sm" onClick={() => onUsar(n)}>Usar este</button>
        </div>
      ))}
    </div>
  );
}

function ElegirNegocio({ cot, onElegir }: { cot: Cot; onElegir: (n: { id: number; nombre: string }) => void }) {
  const sug = useAsync(() => http<Sugerencias>('GET', `/cotizaciones/${cot.id}/sugerencias`).catch(() => null), [cot.id]);
  return (
    <div className="stack">
      {!!sug.data?.negocios.length && <><div className="small muted">Puede ser uno de estos:</div><Parecidos negocios={sug.data.negocios} onUsar={onElegir} /></>}
      <RecordPicker type="deal" placeholder="Buscar negocio…" onPick={(r) => onElegir({ id: r.id, nombre: r.name })} />
    </div>
  );
}

// Arriba del alta: lo que ya está cargado y podría ser lo mismo, para no duplicar.
function AntesDeCrear({ cot, s, onUsar }: { cot: Cot; s: Sugerencias; onUsar: (n: { id: number; nombre: string }) => void }) {
  const iguales = s.empresas.filter((e) => e.igual), de = (e: Sugerencias['empresas'][number]) => `«${e.nombre}» (${e.asignada_a})`;
  const empresa = !cot.cliente ? 'La tienda no mandó el cliente: completá el nombre y elegí la empresa.'
    : s.empresa ? null
    : iguales.length === 1 ? `La empresa «${iguales[0].nombre}» ya está en el Hub y es de ${iguales[0].asignada_a}. No hace falta crearla de nuevo.`
    : iguales.length ? `Hay ${iguales.length} empresas con ese nombre: ${iguales.map(de).join(', ')}. Elegí cuál en «Asociar con».`
    : s.empresas.length ? `Empresas con un nombre parecido: ${s.empresas.map(de).join(', ')}.` : null;
  if (!s.negocios.length && !empresa) return null;
  return (
    <div className="cot-antes">
      {s.negocios.length > 0 && <><b>{s.negocios.length === 1 ? 'Ya hay un negocio abierto que puede ser este' : 'Ya hay negocios abiertos que pueden ser este'}</b><Parecidos negocios={s.negocios} onUsar={onUsar} /></>}
      {empresa && <p>{empresa}</p>}
    </div>
  );
}

// La ventana para resolverlas: elegir un negocio, crear uno con los datos de la cotización o decir que no corresponde.
function VentanaSinNegocio({ s, onClose, onChange }: { s: SinNegocio; onClose: () => void; onChange?: () => void }) {
  const { meta } = useMeta();
  const toast = useToast();
  const [elige, setElige] = useState<number | null>(null);
  const [crea, setCrea] = useState<{ cot: Cot; s: Sugerencias } | null>(null);
  const [preparando, setPreparando] = useState<number | null>(null);
  const { lista, res, todas } = s;
  const cambiar = async (c: Cot, body: Record<string, unknown>, ok: string, mal?: string) => {
    try { await http('PATCH', `/cotizaciones/${c.id}`, body); toast(ok); setElige(null); } catch (e) { toast(mal ?? (e as Error).message, true); }
    res.reload(); onChange?.();
  };
  const poner = (c: Cot, n: { id: number; nombre: string }) => cambiar(c, { negocio: n.id }, `Quedó en «${n.nombre}»`);
  const crear = async (c: Cot) => {
    setPreparando(c.id);
    try { setCrea({ cot: c, s: await http<Sugerencias>('GET', `/cotizaciones/${c.id}/sugerencias`) }); } catch (e) { toast((e as Error).message, true); } finally { setPreparando(null); }
  };
  if (crea) {
    const { cot, s: sug } = crea, emp = sug.empresa;
    return <CreateRecord type="deal" onClose={() => setCrea(null)}
      defaults={{ dealname: sug.nombre, owner_id: cot.owner_id, ...(cot.owner_id !== meta.me.id && sug.pipeline ? { pipeline: sug.pipeline } : {}) }}
      asociados={emp ? [{ id: emp.id, type: 'company', name: emp.nombre, props: { domain: emp.dominio } } as unknown as CrmRecord] : []}
      aviso={<AntesDeCrear cot={cot} s={sug} onUsar={(n) => { setCrea(null); void poner(cot, n); }} />}
      onCreated={(r) => cambiar(cot, { negocio: r.id }, 'Negocio creado, con su cotización', 'El negocio se creó, pero la cotización no quedó ahí. Ponela con «Elegir negocio».')} />;
  }
  return (
    <Modal title="Cotizaciones sin negocio" onClose={onClose}>
      <div className="stack">
        <p className="muted small" style={{ margin: 0 }}>Se hicieron en formas.shop y no quedaron en ningún negocio. Elegí de cuál son o creá uno: el link y el PDF quedan ahí.</p>
        {s.admin && <label className="row small"><input type="checkbox" checked={todas} onChange={(e) => s.setTodas(e.target.checked)} /> Ver las de todos</label>}
        {!res.data && <Cargando chico />}
        {res.data && !lista.length && <div className="empty plain">No queda ninguna sin negocio.</div>}
        {lista.map((c) => (
          <div key={c.id} className="cot-sin">
            <div className="cot-cab">
              <div className="grow">
                <a href={safeUrl(c.link)} target="_blank" rel="noreferrer" title="Abrir la cotización en formas.shop">N° {c.numero}</a> · {c.cliente ?? 'Sin cliente'}
                <div className="small muted">{c.productos[0]?.nombre}{c.productos.length > 1 ? ` y ${c.productos.length - 1} más` : ''}<br />{rango(c, c.moneda)} · {fmtFechaCorta(c.actualizada_at)}
                  {todas && ` · ${meta.users.find((u) => u.id === c.owner_id)?.name ?? 'sin persona'}`}</div>
              </div>
              {c.owner_id != null && elige !== c.id && <><button className="btn sm" onClick={() => setElige(c.id)}>Elegir negocio</button><button className="btn sm" disabled={preparando != null} onClick={() => void crear(c)}>Crear negocio</button></>}
              <MenuMas items={[{ label: 'No corresponde a un negocio', icon: 'x', onClick: () => void cambiar(c, { descartada: true }, 'Listo: no se vuelve a mostrar') }]} label={`Más de la cotización ${c.numero}`} />
            </div>
            {c.owner_id == null ? <div className="small muted">Falta elegir de quién es, en Configuración → Integraciones.</div>
              : elige === c.id && <ElegirNegocio cot={c} onElegir={(n) => void poner(c, n)} />}
          </div>
        ))}
      </div>
    </Modal>
  );
}

// En Negocios (compu y celular): el botón con las que llegaron sin negocio. Sin ninguna, no aparece.
export function CotizacionesSinNegocio({ onChange }: { onChange: () => void }) {
  const [params, setParams] = useSearchParams();
  const pedida = params.has('cotizaciones');   // desde la campanita
  const s = useSinNegocio();
  const [open, setOpen] = useState(false);
  useEffect(() => { if (pedida) { setOpen(true); setParams((p) => { p.delete('cotizaciones'); return p; }, { replace: true }); } }, [pedida, setParams]);
  if (!s.corresponde || (!s.lista.length && !open)) return null;
  return (
    <>
      <button className="btn" onClick={() => setOpen(true)}>Cotizaciones sin negocio ({s.lista.length})</button>
      {open && <VentanaSinNegocio s={s} onClose={() => { setOpen(false); s.setTodas(s.admin); }} onChange={onChange} />}
    </>
  );
}

// En el Inicio (compu y celular): cuántas esperan y el botón para resolverlas. Sin ninguna, no aparece.
export function CotizacionesInicio({ movil }: { movil?: boolean }) {
  const { meta } = useMeta();
  const s = useSinNegocio();
  const [open, setOpen] = useState(false);
  const n = s.lista.length;
  if (!s.corresponde || (!n && !open)) return null;
  const de = new Map<number | null, number>();
  for (const c of s.lista) de.set(c.owner_id, (de.get(c.owner_id) ?? 0) + 1);
  const ajenas = [...de.keys()].some((id) => id !== meta.me.id);
  const personas = [...de].map(([id, k]) => `${meta.users.find((u) => u.id === id)?.name ?? 'Sin persona'} (${k})`).join(', ');
  return (<>
    <div className={movil ? 'm-sec charla-inicio' : 'panel charla-inicio'}>
      <div className="charla-inicio-txt">
        <h2>{n === 1 ? '1 cotización sin negocio' : `${fmtNumber(n)} cotizaciones sin negocio`}<Beta de="cotizaciones" /></h2>
        <div className="small muted">{ajenas ? personas : `Las hiciste en formas.shop. Elegí de qué negocio ${n === 1 ? 'es' : 'son'} o creá uno nuevo.`}</div>
      </div>
      <button type="button" className="btn" onClick={() => setOpen(true)}>Elegir o crear negocio</button>
    </div>
    {/* Afuera de la tarjeta: sus estilos no llegan a la ventana. */}
    {open && <VentanaSinNegocio s={s} onClose={() => { setOpen(false); s.setTodas(s.admin); }} />}
  </>);
}

// Configuración → Integraciones: la conexión con STP.
interface Config {
  claves: Array<{ id: number; nombre: string; prueba: boolean; activa: boolean; creada_at: string; ultimo_uso: string | null; consultas: number; cotizaciones: number; pdfs: number; rechazos: number }>;
  mails: Array<{ mail: string; user_id: number }>; sin_persona: Array<{ mail: string; cotizaciones: number }>;
}

interface Envio { id: number; at: string; ruta: string; estado: number; cuerpo: string | null; largo: number | null; cortado: boolean; respuesta: string }
const prolijo = (s: string) => { try { return JSON.stringify(JSON.parse(s), null, 2); } catch { return s; } };

// Lo que mandó la tienda con la clave de prueba, para revisarlo con quien la integra.
function EnviosDePrueba() {
  const res = useAsync(() => http<{ dias: number; envios: Envio[] }>('GET', '/stp/pruebas'), []);
  const d = res.data;
  return (
    <div className="stack">
      <div className="row"><b className="grow">Últimos envíos de prueba</b><button className="btn sm" onClick={res.reload}>Actualizar</button></div>
      {res.error && <div className="muted">No se pudieron cargar. Probá con «Actualizar».</div>}
      {d && !d.envios.length && <div className="muted">Todavía no llegó ninguno.</div>}
      {d?.envios.map((e) => (
        <details key={e.id} className="cot-clave cot-envio">
          <summary>{e.ruta.endsWith('/pdf') ? 'PDF' : 'Cotización'} · {fmtDate(e.at, true)} · {e.estado === 200 ? 'recibido bien' : <b>con error ({e.estado})</b>}</summary>
          <div className="muted">Lo que llegó{e.cortado && ' (cortado: es muy largo)'}</div>
          <pre>{e.cuerpo != null ? (e.cortado ? e.cuerpo : prolijo(e.cuerpo)) : e.largo != null ? `Un archivo de ${fmtNumber(Math.ceil(e.largo / 1024))} KB` : 'No se leyó: era demasiado grande.'}</pre>
          <div className="muted">Lo que contestó el Hub</div>
          <pre>{prolijo(e.respuesta)}</pre>
        </details>
      ))}
    </div>
  );
}

interface Rechazo { id: number; at: string; que: 'cotizacion' | 'pdf'; cotizacion: string | null; numero: string | null; motivo: string; reintenta: boolean; veces: number; entro_at: string | null }

// Lo que el Hub no aceptó con la clave de verdad, y por qué. Primero lo que sigue sin entrar.
function Rechazos() {
  const res = useAsync(() => http<{ dias: number; rechazos: Rechazo[] }>('GET', '/stp/rechazos'), []);
  const [todas, setTodas] = useState(false);
  const lista = res.data?.rechazos ?? [], faltan = lista.filter((r) => !r.entro_at), entraron = lista.filter((r) => r.entro_at);
  const fila = (r: Rechazo) => {
    const n = r.numero ?? r.cotizacion;
    return (
      <div key={r.id} className="cot-clave">
        <div><b>{r.que === 'pdf' ? 'PDF de la cotización' : 'Cotización'}{n ? ` N° ${n}` : ' sin número'}</b> <span className="muted">· {fmtDate(r.at, true)}{r.veces > 1 && ` · ${fmtNumber(r.veces)} veces`}</span></div>
        <div>{r.motivo}</div>
        <div className="muted">{r.entro_at ? `Entró bien después: ${fmtDate(r.entro_at, true)}` : r.reintenta ? 'La tienda lo tiene que volver a mandar solo.' : r.que === 'pdf' ? 'Hay que volver a generar el PDF en la tienda.' : 'No entra hasta que se corrija ese dato. Si lo arma la tienda, hay que avisarle a STP.'}</div>
      </div>
    );
  };
  return (
    <div className="stack">
      <div className="row"><b className="grow">Rechazadas en los últimos 30 días</b><button className="btn sm" onClick={res.reload}>Actualizar</button></div>
      {res.error && <div className="muted">No se pudieron cargar. Probá con «Actualizar».</div>}
      {res.data && !faltan.length && <div className="muted">{entraron.length ? 'No queda ninguna sin entrar.' : 'Ninguna.'}</div>}
      {(todas ? faltan : faltan.slice(0, 5)).map(fila)}
      {!todas && faltan.length > 5 && <div><button className="btn sm" onClick={() => setTodas(true)}>Ver las {fmtNumber(faltan.length)}</button></div>}
      {!!entraron.length && <details className="cot-clave cot-envio"><summary>{cuenta(entraron.length, 'entró', 'entraron')} después de un rechazo</summary>{entraron.map(fila)}</details>}
    </div>
  );
}

export function StpIntegracion() {
  const { meta } = useMeta();
  const toast = useToast();
  const res = useAsync(() => http<Config>('GET', '/stp/config'), []);
  const [nueva, setNueva] = useState<{ clave: string; prueba: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const d = res.data;
  const viva = d?.claves.some((k) => k.activa && !k.prueba);
  const hacer = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try { await fn(); if (ok) toast(ok); res.reload(); } catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
  };
  const crear = (prueba: boolean) => hacer(async () => setNueva(await http<{ clave: string; prueba: boolean }>('POST', '/stp/claves', { prueba })));
  const prender = (k: Config['claves'][number]) => {
    if (k.activa && !k.prueba && !window.confirm('¿Apagar la clave? formas.shop deja de mandar cotizaciones al Hub hasta que la prendas.')) return;
    void hacer(() => http('PATCH', `/stp/claves/${k.id}`, { activa: !k.activa }), k.activa ? 'Clave apagada' : 'Clave prendida');
  };
  // El Hub las pasa de a tandas: se sigue mientras queden, y si una no avanza, se corta (el mail vuelve a aparecer para retomar).
  const asignar = (mail: string, user_id: number) => hacer(async () => {
    for (let antes = Infinity; ;) {
      const { quedan } = await http<{ quedan: number }>('PUT', '/stp/mails', { mail, user_id });
      if (!quedan) return;
      if (quedan >= antes) throw new Error(`Quedaron ${cuenta(quedan, 'cotización', 'cotizaciones')} sin pasar: elegí la persona otra vez para seguir.`);
      antes = quedan;
    }
  }, 'Listo: sus cotizaciones ya son de esa persona');
  const personas = meta.users.filter((u) => u.active);
  return (
    <div className="panel"><div className="panel-head"><h2>Cotizaciones de formas.shop</h2><Beta de="cotizaciones" />
      {d && (viva ? <span className="tag ok">Prendida</span> : <span className="tag warn">Sin clave activa</span>)}</div>
      <div className="panel-body stack small">
        <p style={{ margin: 0 }}>La tienda le pide al Hub los negocios abiertos de cada comercial (número, nombre y cliente) y manda cada cotización con su link y su PDF. Usa una clave propia, que no abre nada más del Hub.</p>
        {nueva && <div className="panel panel-body" style={{ background: 'var(--ok-soft)' }}>
          <b>Copiá la clave {nueva.prueba ? 'de prueba ' : ''}ahora: no se vuelve a mostrar.</b>
          <code style={{ display: 'block', wordBreak: 'break-all', margin: '6px 0' }}>{nueva.clave}</code>
          <div className="row"><button className="btn sm" onClick={() => { void navigator.clipboard.writeText(nueva.clave); toast('Copiada'); }}>Copiar</button><button className="btn sm ghost" onClick={() => setNueva(null)}>Ya la guardé</button></div>
        </div>}
        {d?.claves.map((k) => (
          <div key={k.id} className="row cot-clave">
            <div className="grow"><b>{k.nombre}</b>{!k.activa && <span className="muted"> · apagada</span>}
              <div className="muted">{k.ultimo_uso ? `Último uso ${fmtFechaCorta(k.ultimo_uso)} · en 30 días: ${cuenta(k.consultas, 'consulta')}, ${cuenta(k.cotizaciones, 'cotización', 'cotizaciones')}, ${fmtNumber(k.pdfs)} PDF${k.rechazos ? `, ${cuenta(k.rechazos, 'rechazada')}` : ''}` : 'Todavía no se usó'}</div></div>
            <button className="btn sm" disabled={busy} onClick={() => prender(k)}>{k.activa ? 'Apagar' : 'Prender'}</button>
          </div>
        ))}
        <div className="row wrap">
          <button className="btn sm" disabled={busy} onClick={() => crear(true)}>Crear clave de prueba</button>
          <button className="btn sm" disabled={busy} onClick={() => crear(false)}>Crear clave de verdad</button>
          <span className="muted">La de prueba contesta con negocios inventados y no toca ningún negocio. Lo que llega con ella se ve acá 7 días.</span>
        </div>
        {d?.claves.some((k) => !k.prueba) && <Rechazos />}
        {d?.claves.some((k) => k.prueba) && <EnviosDePrueba />}
        {!!d?.sin_persona.length && <div className="stack">
          <b>¿De quién son estos mails?</b>
          {d.sin_persona.map((s) => (
            <div key={s.mail} className="row cot-clave">
              <span className="grow">{s.mail} <span className="muted">· {cuenta(s.cotizaciones, 'cotización', 'cotizaciones')}</span></span>
              <Select className="input sm" style={{ width: 220 }} value="" placeholder="Elegir persona" aria-label={`Persona de ${s.mail}`} disabled={busy}
                onChange={(e) => asignar(s.mail, Number(e.target.value))}>
                {personas.map((u) => <option key={u.id} value={u.id}>{userOption(u)}</option>)}
              </Select>
            </div>
          ))}
        </div>}
        {!!d?.mails.length && <div className="muted">Mails elegidos a mano: {d.mails.map((m) => `${m.mail} es ${meta.users.find((u) => u.id === m.user_id)?.name ?? 'alguien que ya no está'}`).join(' · ')}</div>}
      </div>
    </div>
  );
}
