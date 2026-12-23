import { ChipGenerico, type TipoGenerico } from '../genericos';
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { EncargosCard } from './Recorridos';
import { juntarTalles, productosParaElegir, textoTalles } from '../talles';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  http, qs, useMeta, SIN_CREAR_PEDIDOS, esVentas, esMarketing, esOperaciones, soloLogistica, tienePerfil, useToast, useAsync, useDebounced, typeFromPath, OBJECTS, propsOf, propOf, formatValue, recordUrl, stageOf, fmtDate, fmtHaceDias, fmtFechaCorta, fmtMoney, cobroPedido, facturacionPedido, Icon, ACTIVITY_LABEL, safeUrl, TagChips, type Activity, type CrmRecord, type ObjectType, type Property, missingFor, type Stage, whatsappUrl, Cargando, KEY_PROPS, keyPropsFor,
  soloMira, puedeIntentarBorrar,
} from '../lib';
import { MarcasRelacion, esProveedor, marcasDe } from '../relacionMarcas';
import { MostrarOcultar } from '../botones';
import { AnterioresFicha, PROP_ANTERIORES } from '../propietariosAnteriores';
import { BotonSincronizar, UltimaSincro } from '../SincronizarPedido';
import { Avatar, EditarEnLinea, alEsc, useCierreAlta, ChatDarwin, ChatWhatsApp, telDeDarwin, CreateRecord, Drawer, EstadoCliente, EtapaPedido, Modal, EstadoClickup, PersonaProd, TallesProducto, PropertyInput, QuienProduce, MultiPick, RecordPicker, StageSelect, toLocalInput, UserChip, userOption, ValorEditable, NombreEditable, WhatsAppLink, type PersonaProduccion, type OcRef } from '../components';
import { StageProps } from './Board';
import { LogoProducto, LogosCard, useLogos } from './Logos';
import { MarketingCard } from './EmailMarketing';
import { Boceteador, useBoceteadorDeLink, usePuedeBocetear, type AbrirBoceteador } from './Boceteador';
import { AvisoSubida, BocetoChips, BocetosNegocioCard, BocetoVisor, BotonArchivos, claveEmpresas, SoltarBocetos, useBocetos, useSubirBocetos, type Boceto, type ProductoRef } from './Bocetos';
import { useCambioArchivos } from './CargarAdjunto';
import { Select, useFloating } from '../Select';
import { MenuMas, type AccionMas } from '../MenuMas';
import { BotonNp, ChipNpProducto, ModalNp, useNp } from './NpProveedor';
import { RemitosCard } from './Remitos';
import { ClienteFinalCard, IntermediarioCard, esIntermediario } from './Intermediarios';
import { NcDePedido } from './NoConformidades';
import { MuestrasCard } from './RecorridosMuestras';
import { FacturacionCard, FaltaPdf, type EstadoPdf, useFacturaPendiente } from './Facturacion';
import { VisitantesCard } from './Documentos';
import { ConsultasCard } from './Consultas';
import { ConversacionPanel, useNoLeidosDe } from './Conversacion';
import { TareaPanel } from '../TareaPanel';
import { NotasDelProducto, useCambioNotas, type ResumenNotas } from '../notasProducto';
import { siFestejaPedido, siGano } from '../Chispin';
import { MailActividad } from '../MailActividad';
import { CampanaActividad, conCampanas, type CampanaEnActividad } from '../CampanaActividad';

type Assoc = Record<ObjectType, Array<CrmRecord & { label: string | null; primary: boolean }>>;
interface Loaded { record: CrmRecord; associations: Assoc; redirect?: number; produccion?: { asignados: PersonaProduccion[]; listos: number; total: number };
  solo_ver?: { de: string | null } }   // perfil Ventas: lo ve pero es de otra persona (no lo puede cambiar)

const RELATED: Record<ObjectType, ObjectType[]> = {
  contact: ['company', 'deal', 'order'],
  company: ['contact', 'deal', 'order', 'company'],
  deal: ['contact', 'company', 'order'],
  order: ['contact', 'deal', 'company'],
};

export default function RecordPage() {
  const { objectPath = 'contacts', id = '0' } = useParams();
  const type = typeFromPath(objectPath);
  const navigate = useNavigate();
  const data = useAsync(() => http<Loaded>('GET', `/records/${type}/${id}`), [type, id]);
  // Empresas: su grupo y las empresas relacionadas (grupos.ts), para la tarjeta Compras, la de Empresas del grupo y «Del grupo».
  const grupoRes = useAsync(() => (type === 'company' ? http<VistaGrupo>('GET', `/grupos/empresa/${id}`) : Promise.resolve(null)), [type, id],
    type === 'company' ? `/grupos/empresa/${id}` : undefined);
  const [tlKey, setTlKey] = useState(0);
  // Perfil Ventas: sin Producción (los remitos de sus pedidos sí, solo para ver y bajar).
  const { me: yo, real_user } = useMeta().meta;
  const ventas = esVentas(yo);
  const operaciones = esOperaciones(yo);
  const [peek, setPeek] = useState<{ type: ObjectType; id: number } | null>(null);
  const facturaPendiente = useFacturaPendiente(type === 'order' ? Number(id) : null, data.data?.record?.props.factura_numero);
  useEffect(() => { if (data.data?.redirect) navigate(recordUrl(type, data.data.redirect), { replace: true }); }, [data.data, navigate, type]);
  if (data.error) return <div className="content"><div className="empty plain">{data.error} <Link to={`/${objectPath}`}>Volver</Link></div></div>;
  if (!data.data?.record) return <div className="content"><Cargando /></div>;
  const { record, associations } = data.data;
  const refresh = () => { data.reload(); grupoRes.reload(); setTlKey((k) => k + 1); };
  return (
    <div className="content flush record-wrap">
      <div className="record">
        <aside className="left"><LeftPanel type={type} record={record} associations={associations} onChange={refresh} produccion={data.data.produccion} soloVer={data.data.solo_ver} /></aside>
        <section className="center">
          {record.archived && <div className="panel panel-body" style={{ marginBottom: 12, background: 'var(--warn-soft)' }}>Este registro está borrado. {!real_user && puedeIntentarBorrar(yo, type, record) && <RestoreButton type={type} id={record.id} onDone={refresh} />}</div>}
          {type === 'deal' && <StageBar record={record} onChange={refresh} />}
          {/* En pantallas angostas (menos de 1200 px) la columna derecha baja al final de la página, debajo de toda la
              historia, y el recuadro de Facturación no se veía (07/12/2026: a una admin con notebook no le aparecía
              «Facturar»). Ahí va arriba del centro; en pantallas anchas sigue en la columna derecha. */}
          {type === 'order' && <div className="solo-angosto" style={{ marginBottom: 16 }}><FacturacionCard record={record} /></div>}
          {type === 'order' || type === 'deal'
            ? <CentroConConversacion type={type} record={record}>
              <Timeline key={tlKey} type={type} record={record} associations={associations} onChange={refresh} />
            </CentroConConversacion>
            : <Timeline key={tlKey} type={type} record={record} associations={associations} onChange={refresh} />}
        </section>
        <aside className="right">
          {/* Facturación va primero hasta que el pedido tenga la factura adjunta; después, en su lugar de siempre. */}
          {type === 'order' && facturaPendiente && <div className="solo-ancho"><FacturacionCard record={record} /></div>}
          {type === 'company' && <ComprasCard record={record} grupo={grupoRes.data?.grupo ?? null} />}
          {(type === 'contact' || type === 'company') && <ConsultasCard type={type} id={record.id} />}
          {/* Email marketing (marketing.ts): si puede recibir, con qué permiso, o si se dio de baja. No en Producción ni Logística. */}
          {type === 'contact' && !operaciones && <MarketingCard contactId={record.id} />}
          {type === 'company' && <LogosCard companyId={record.id} />}
          {!ventas && type === 'company' && esProveedor(record.props) && <ProduccionProveedorCard companyId={record.id} />}
          {type === 'deal' && <FacturarCard record={record} />}
          {type === 'deal' && <BocetosNegocioCard dealId={record.id} empresas={claveEmpresas(associations)} />}
          {/* Intermediarios de compra (Intermediarios.tsx): el cliente final del negocio o pedido; en la empresa, sus marcas o por quién compra. */}
          {(type === 'deal' || type === 'order') && <ClienteFinalCard record={record} onChange={refresh} />}
          {type === 'company' && <IntermediarioCard record={record} />}
          {/* Muestras atadas (RecorridosMuestras.tsx): solo si hay alguna que la persona ve. */}
          {(type === 'company' || type === 'deal') && !esMarketing(yo) && <MuestrasCard tipo={type} id={record.id} />}
          {/* Encargos al recorrido atados a este negocio o pedido (Recorridos.tsx): verlos y pedir uno nuevo ya atado. */}
          {(type === 'deal' || type === 'order') && !esMarketing(yo) && <EncargosCard tipo={type} record={record} />}
          {type === 'order' && <PagoFinnegansCard record={record} onChange={refresh} />}
          {(type === 'order' || type === 'deal' || type === 'company') && <RazonSocialCard type={type} recordId={record.id} clave={claveEmpresas(associations)} onCambio={refresh} />}
          {type === 'order' && <ProductsCard recordId={record.id} max={5} empresas={claveEmpresas(associations)} />}
          {type === 'order' && !facturaPendiente && <div className="solo-ancho"><FacturacionCard record={record} /></div>}
          {type === 'order' && <RemitosCard record={record} onChange={refresh} />}
          {/* No conformidades del pedido y «Reportar un problema» (NoConformidades.tsx). Marketing no las tiene. */}
          {type === 'order' && !esMarketing(yo) && <NcDePedido recordId={record.id} nombre={record.name} />}
          {type === 'order' && <FilesCard recordId={record.id} />}
          {RELATED[type].map((t) => (type === 'company' && t === 'company'
            ? <GrupoCard key={t} record={record} vista={grupoRes.data ?? null} onChange={refresh} onPeek={(pt, pid) => setPeek({ type: pt, id: pid })} />
            : <AssocCard key={t} type={type} record={record} toType={t} items={associations?.[t] ?? []} onChange={refresh} onPeek={(pt, pid) => setPeek({ type: pt, id: pid })}
              grupo={type === 'company' && (t === 'deal' || t === 'order') ? grupoRes.data?.grupo ?? null : null} />))}
          {/* Referidos, al final de la columna (pedido de Rodrigo del 30/11/2026). */}
          {(type === 'company' || type === 'contact' || type === 'deal') && <ReferidosCard type={type} record={record} onChange={refresh} />}
          {/* Visitantes de Documentos de su dominio que todavía no son contactos (pedido de Rodrigo del 02/12/2026). */}
          {type === 'company' && <VisitantesCard companyId={record.id} onChange={refresh} />}
        </aside>
        {peek && <RecordPreview type={peek.type} id={peek.id} onClose={() => setPeek(null)} onChange={refresh} />}
      </div>
    </div>
  );
}

// En pedidos y negocios, el centro de la ficha tiene dos pestañas: la conversación del equipo (con la actividad
// entremezclada, como en ClickUp) y la actividad de siempre (como en HubSpot). Cada uno queda en la que eligió; el link del
// mail de una mención (?conversacion=1) abre la conversación.
function CentroConConversacion({ type, record, children }: { type: ObjectType; record: CrmRecord; children: ReactNode }) {
  const clave = `crm:centro-${type}`;
  const [tab, setTabState] = useState<'conversacion' | 'actividad'>(() => {
    if (new URLSearchParams(window.location.search).has('conversacion')) return 'conversacion';
    try { const v = localStorage.getItem(clave); if (v === 'conversacion' || v === 'actividad') return v; } catch { /* sin memoria */ }
    return type === 'order' ? 'conversacion' : 'actividad';
  });
  const setTab = (t: 'conversacion' | 'actividad') => { setTabState(t); try { localStorage.setItem(clave, t); } catch { /* sin memoria */ } };
  // Desde una notificación o un mail (?conversacion=1&mensaje=…): la conversación, en ese mensaje (también si ya estaba en la ficha).
  const loc = useLocation();
  const params = new URLSearchParams(loc.search);
  const mensaje = Number(params.get('mensaje')) || undefined;
  useEffect(() => { if (params.has('conversacion')) setTabState('conversacion'); }, [loc.search]); // eslint-disable-line react-hooks/exhaustive-deps
  const sinLeer = useNoLeidosDe(record.id);
  return (
    <>
      <div className="tabs centro-tabs">
        <button className={`tab ${tab === 'conversacion' ? 'on' : ''}`} onClick={() => setTab('conversacion')}><Icon name="chat" size={14} />Conversación
          {sinLeer ? <span className={`count nuevo${sinLeer.menciones ? ' mencion' : ''}`}>{sinLeer.no_leidos}</span> : null}</button>
        <button className={`tab ${tab === 'actividad' ? 'on' : ''}`} onClick={() => setTab('actividad')}><Icon name="history" size={14} />Actividad</button>
      </div>
      {tab === 'conversacion' ? <ConversacionPanel type={type} recordId={record.id} className="en-ficha" mensaje={mensaje} /> : children}
    </>
  );
}

function RestoreButton({ type, id, onDone }: { type: ObjectType; id: number; onDone: () => void }) {
  const toast = useToast();
  return <button className="btn sm" onClick={async () => { await http('POST', `/records/${type}/${id}/restore`); toast('Restaurado'); onDone(); }}>Restaurar</button>;
}

// ---------- Columna izquierda: cabecera y propiedades ----------


function KeyPropsModal({ type, onClose }: { type: ObjectType; onClose: () => void }) {
  const { meta, reload } = useMeta();
  const toast = useToast();
  const [sel, setSel] = useState<string[]>(keyPropsFor(meta, type));
  const [f, setF] = useState('');
  const all = propsOf(meta, type);
  const move = (i: number, d: number) => { const n = [...sel]; const [x] = n.splice(i, 1); n.splice(i + d, 0, x); setSel(n); };
  return (
    <Modal title={`«Acerca de» de ${OBJECTS[type].plural.toLowerCase()}`} onClose={onClose} footer={<>
      <button className="btn" onClick={() => setSel(KEY_PROPS[type])}>Restablecer</button>
      <button className="btn primary" onClick={async () => {
        try { await http('PUT', `/key-props/${type}`, { props: sel }); toast('Listo: se ve así para todos'); reload(); onClose(); } catch (e) { toast((e as Error).message, true); }
      }}>Guardar</button>
    </>}>
      <p className="muted small" style={{ margin: 0 }}>Lo que se ve arriba de la ficha y en la vista previa, para todo el equipo.</p>
      <div className="grid-2">
        <div className="stack">
          <input className="input" placeholder="Buscar propiedad…" value={f} onChange={(e) => setF(e.target.value)} />
          <div className="stack" style={{ maxHeight: 320, overflow: 'auto', gap: 0 }}>
            {all.filter((p) => p.label.toLowerCase().includes(f.toLowerCase())).map((p) => (
              <label key={p.name} className="row small" style={{ padding: '3px 0' }}>
                <input type="checkbox" checked={sel.includes(p.name)} onChange={(e) => setSel(e.target.checked ? [...sel, p.name] : sel.filter((x) => x !== p.name))} />{p.label}
              </label>
            ))}
          </div>
        </div>
        <div className="stack">
          <b className="small">En este orden ({sel.length})</b>
          {sel.map((n, i) => (
            <div key={n} className="row small">
              <span className="grow ellipsis">{propOf(meta, type, n)?.label ?? n}</span>
              <button className="btn ghost sm" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Subir">↑</button>
              <button className="btn ghost sm" disabled={i === sel.length - 1} onClick={() => move(i, 1)} aria-label="Bajar">↓</button>
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}

// WhatsApp directo con el cliente del negocio: el celular del contacto principal (o el primero que tenga) y, si no hay,
// el número del hilo de Darwin.
function WhatsAppDelNegocio({ record, associations }: { record: CrmRecord; associations?: Assoc }) {
  const contactos = [...(associations?.contact ?? [])].sort((a, b) => Number(!!b.primary) - Number(!!a.primary));
  const c = contactos.find((x) => whatsappUrl(x.props?.mobilephone || x.props?.phone));
  return <ChatWhatsApp phone={c ? c.props.mobilephone || c.props.phone : telDeDarwin(record.props.link_a_darwin)} quien={c?.name} />;
}

function subtitle(meta: ReturnType<typeof useMeta>['meta'], type: ObjectType, r: CrmRecord) {
  if (type === 'contact') return [r.props.jobtitle, r.props.company].filter(Boolean).join(' · ') || r.props.email;
  if (type === 'company') return r.props.domain;
  if (type === 'deal') return [fmtMoney(r.props.amount, r.props.deal_currency_code), stageOf(meta, r.props.dealstage)?.stage.label].filter(Boolean).join(' · ');
  return r.props.pdv_finnegans ? `PDV ${r.props.pdv_finnegans}` : '';
}

function LeftPanel({ type, record, associations, onChange, produccion, soloVer }: { type: ObjectType; record: CrmRecord; associations?: Assoc; onChange: () => void; produccion?: Loaded['produccion']; soloVer?: Loaded['solo_ver'] }) {
  const { meta } = useMeta();
  const toast = useToast();
  const navigate = useNavigate();
  const props = propsOf(meta, type);
  const [hist, setHist] = useState<string | null>(null);
  const [merge, setMerge] = useState(false);
  const [editNombre, setEditNombre] = useState(false);
  const [filter, setFilter] = useState('');
  const groups = useMemo(() => {
    const m = new Map<string, Property[]>();
    for (const p of props) {
      if (filter && !p.label.toLowerCase().includes(filter.toLowerCase())) continue;
      m.set(p.group_name, [...(m.get(p.group_name) ?? []), p]);
    }
    return [...m.entries()];
  }, [props, filter]);
  const save = async (name: string, value: unknown) => {
    try {
      await http('PATCH', `/records/${type}/${record.id}`, { props: { [name]: value } });
      toast('Guardado');
      onChange();
      siFestejaPedido(type, name, record.props[name], value, record);
    } catch (e) {
      // Si la persona no confirmó (anular un pedido: http en lib.tsx), el campo se cierra con lo que ya tenía.
      if ((e as { data?: { cancelado?: boolean } }).data?.cancelado) { toast((e as Error).message); onChange(); return; }
      toast((e as Error).message, true); throw e;
    }
  };
  const pipeKeys = type === 'deal' ? meta.pipelines.find((p) => p.id === record.props.pipeline)?.config.key_props : undefined;
  // El «Link a Darwin» no se repite como texto: está el botón «Chat en Darwin» (sigue en la lista completa, por si hay que corregirlo).
  const keyProps = ((pipeKeys?.length ? pipeKeys : keyPropsFor(meta, type)).map((n) => propOf(meta, type, n)).filter(Boolean) as Property[])
    .filter((p) => !(type === 'deal' && p.name === 'link_a_darwin'));
  const [cfgKeys, setCfgKeys] = useState(false);
  return (
    <>
      <div className="rec-head">
        {/* Solo Logística no tiene la lista de pedidos (soloLogistica): vuelve al Cronograma, de donde los abre. */}
        <div className="crumb">{type === 'order' && soloLogistica(meta.me)
          ? <Link to="/cronograma">← Cronograma</Link>
          : <Link to={`/${OBJECTS[type].path}`}>← {OBJECTS[type].plural}</Link>}</div>
        <div className="title"><Avatar name={record.name} type={type} size="lg" domain={record.props.domain} email={record.props.email} />
          <div className="grow"><NombreEditable type={type} record={record} onSaved={onChange} edit={editNombre} onEdit={setEditNombre} />
            {type === 'deal'
              ? <div className="muted small rec-valor"><ValorEditable record={record} onSaved={onChange} />{stageOf(meta, record.props.dealstage) ? <span className="rec-etapa">{` · ${stageOf(meta, record.props.dealstage)!.stage.label}`}</span> : ''}</div>
              : <div className="muted small">{subtitle(meta, type, record)}</div>}
            {/* Pedidos: la etapa y quién lo tiene en producción, igual que en la vista previa y en la tarjeta del tablero. */}
            {type === 'order' && (record.props.hs_pipeline_stage || produccion) && (
              <div className="rec-prod">
                {record.props.hs_pipeline_stage && <EtapaPedido value={record.props.hs_pipeline_stage} label={formatValue(meta, 'order', 'hs_pipeline_stage', record.props.hs_pipeline_stage, record.props)} />}
                {produccion && <QuienProduce {...produccion} />}
              </div>
            )}
            {(type === 'company' || type === 'contact') && <MarcasRelacion props={record.props} />}
            <TagChips meta={meta} ids={record.tags} />
            {type === 'company' && esIntermediario(record.props.intermediario) && <span className="tag info" style={{ marginTop: 6 }} title="Compra a nombre de marcas: su venta se suma a cada cliente final">Intermediario de compra</span>}
            {soloVer && <div className="rec-solo-ver small" title={`Lo ves por tu permiso para ver lo de otras personas (o porque está asociado a lo tuyo). Lo cambia${soloVer.de ? ` ${soloVer.de}` : ' quien lo tiene'} o un administrador.`}>
              <Icon name="eye" size={13} />Solo para ver{soloVer.de ? ` · es de ${soloVer.de}` : ''}</div>}</div>
          <RecordMenu items={[
            ...(!soloMira(meta) ? [{ label: 'Cambiar nombre', icon: 'edit', onClick: () => setEditNombre(true) },
              { label: 'Combinar con otro…', icon: 'merge', onClick: () => setMerge(true) }] : []),
            ...(type === 'deal' && !soloMira(meta) ? [{
              label: 'Clonar', icon: 'plus', title: 'Crea una copia con los mismos datos y asociaciones, en la primera etapa', onClick: async () => {
                try { const r = await http<CrmRecord>('POST', `/records/deal/${record.id}/clone`); toast('Negocio clonado'); navigate(recordUrl('deal', r.id)); }
                catch (e) { toast((e as Error).message, true); }
              },
            }] : []),
            // Borrar: admin y manager, cualquiera; el resto, los negocios y pedidos que creó (borrarPropios.ts). Si el pedido ya
            // tiene factura, PDV en Producción o datos de Finnegans, se avisa por qué no y qué hacer en vez de borrar.
            ...(!meta.real_user && puedeIntentarBorrar(meta.me, type, record) && !record.archived ? [{
              label: 'Borrar', icon: 'trash', danger: true, onClick: async () => {
                try {
                  const p = await http<{ puede: boolean; motivo: string | null }>('GET', `/records/${type}/${record.id}/puede-borrar`);
                  if (!p.puede) { alert(p.motivo ?? 'No se puede borrar.'); return; }
                  if (!confirm(`¿Borrar «${record.name}»? Se puede restaurar.`)) return;
                  await http('DELETE', `/records/${type}/${record.id}`); toast('Borrado'); navigate(`/${OBJECTS[type].path}`);
                } catch (e) { toast((e as Error).message, true); }
              },
            }] : []),
          ]} /></div>
        <div className="row wrap">
          {type === 'contact' && whatsappUrl(record.props.mobilephone || record.props.phone) && <a className="btn sm wa-link" href={whatsappUrl(record.props.mobilephone || record.props.phone)} target="_blank" rel="noreferrer"><Icon name="whatsapp" size={14} />Abrir WhatsApp</a>}
          {type === 'contact' && record.props.email && <a className="btn sm" href={`https://mail.google.com/mail/?view=cm&to=${encodeURIComponent(record.props.email)}`} target="_blank" rel="noreferrer">Escribir mail</a>}
          {type === 'deal' && <><ChatDarwin url={record.props.link_a_darwin} /><WhatsAppDelNegocio record={record} associations={associations} /></>}
          {type === 'order' && safeUrl(record.props.url_clickup) && <a className="btn sm" href={safeUrl(record.props.url_clickup)} target="_blank" rel="noreferrer">PDV en ClickUp</a>}
          {type !== 'order' && (
            <a className="btn sm" title="Abre Claude con el pedido listo: usa el conector Formas Hub para juntar compras, deuda, pedidos y mails, y arma el resumen y un mail de seguimiento"
              href={`https://claude.ai/new?q=${encodeURIComponent(`Prepará mi reunión con ${record.name} (${OBJECTS[type].single.toLowerCase()} ${record.id} de Formas Hub). Usá la herramienta preparar_reunion del conector Formas Hub y armame: un resumen corto de la relación, qué compró y cuándo, los temas abiertos, los riesgos (deuda vencida, si está en riesgo o perdido, pedidos atrasados), los próximos pasos y un borrador de mail de seguimiento en castellano rioplatense.`)}`}
              target="_blank" rel="noreferrer">Preparar reunión con Claude</a>
          )}
        </div>
      </div>
      <details className="prop-group" open>
        <summary>Acerca de {type === 'deal' ? 'este negocio' : type === 'company' ? 'esta empresa' : type === 'order' ? 'este pedido' : 'este contacto'}
          {meta.me.role === 'admin' && type !== 'deal' && <button className="btn ghost sm" style={{ marginLeft: 'auto' }} title="Elegir qué datos se ven acá y en la vista previa" onClick={(e) => { e.preventDefault(); setCfgKeys(true); }}>Elegir datos</button>}
        </summary>
        <div className="prop-list">{keyProps.map((p) => <PropRow key={p.name} type={type} prop={p} record={record} onSave={save} onHistory={setHist} />)}</div>
      </details>
      <div style={{ padding: '10px 16px 4px' }}><input className="input" placeholder="Buscar propiedad…" value={filter} onChange={(e) => setFilter(e.target.value)} /></div>
      {groups.map(([g, list]) => (
        <details key={g} className="prop-group" open={!!filter}>
          <summary>{g} <span className="muted small">({list.length})</span></summary>
          <div className="prop-list">{list.map((p) => <PropRow key={p.name} type={type} prop={p} record={record} onSave={save} onHistory={setHist} />)}</div>
        </details>
      ))}
      {hist && <HistoryModal type={type} id={record.id} prop={hist} onClose={() => setHist(null)} />}
      {merge && <MergeModal type={type} record={record} onClose={() => setMerge(false)} onDone={() => { setMerge(false); onChange(); }} />}
      {cfgKeys && <KeyPropsModal type={type} onClose={() => setCfgKeys(false)} />}
    </>
  );
}

function PropRow({ type, prop, record, onSave, onHistory }: { type: ObjectType; prop: Property; record: CrmRecord; onSave: (n: string, v: unknown) => Promise<void>; onHistory: (n: string) => void }) {
  const { meta } = useMeta();
  const [edit, setEdit] = useState(false);
  const [val, setVal] = useState<unknown>(record.props[prop.name]);
  const shown = formatValue(meta, type, prop.name, record.props[prop.name], record.props);
  const ro = !!prop.read_only || prop.name === 'dealstage' || prop.name === 'pipeline';
  const [saving, setSaving] = useState(false);
  // Los desplegables guardan al elegir (como en la tabla); el resto, con ✓ o Enter. El campo ocupa el lugar del dato.
  const instant = ['owner', 'enum', 'bool'].includes(prop.type);
  const enviando = useRef(false);
  const guardar = async (v: unknown) => {
    if (String(v ?? '') === String(record.props[prop.name] ?? '')) { setEdit(false); return; }
    setSaving(true);
    enviando.current = true;
    try { await onSave(prop.name, v); setEdit(false); } catch { /* el aviso ya se mostró */ } finally { setSaving(false); enviando.current = false; }
  };
  // Un desplegable que se cierra sin elegir otra cosa (la misma opción, Esc o clic afuera) cierra la edición.
  const alCerrarLista = () => setTimeout(() => { if (!enviando.current) setEdit(false); }, 0);
  if (edit) {
    return (
      <div className="prop editando">
        <div className="k">{prop.label}</div>
        <EditarEnLinea guardando={saving} multilinea={prop.type === 'text' || prop.type === 'multienum'} sinConfirmar={instant}
          sucio={String(val ?? '') !== String(record.props[prop.name] ?? '')}
          onGuardar={() => guardar(val)} onCancelar={() => { setVal(record.props[prop.name]); setEdit(false); }}>
          <PropertyInput prop={prop} type={type} value={val} onChange={(v) => { setVal(v); if (instant) void guardar(v); }} onCerrar={instant ? alCerrarLista : undefined} autoFocus registro={record.props} registroId={record.id} />
        </EditarEnLinea>
      </div>
    );
  }
  return (
    <div className={`prop${ro ? ' ro' : ''}`} onClick={() => !ro && (setVal(record.props[prop.name]), setEdit(true))} title={prop.description || undefined}>
      <div className="k">{prop.label}<button className="hist btn ghost sm" style={{ height: 18, padding: '0 4px' }} onClick={(e) => { e.stopPropagation(); onHistory(prop.name === PROP_ANTERIORES ? 'owner_id' : prop.name); }}>Historial</button></div>
      <div className={`v${shown ? '' : ' blank'}`}>
        {shown && prop.type === 'url' && safeUrl(record.props[prop.name]) ? <a href={safeUrl(record.props[prop.name])} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>{shown}</a>
          : shown && prop.type === 'email' ? <a href={`mailto:${shown}`} onClick={(e) => e.stopPropagation()}>{shown}</a>
          : shown && prop.type === 'phone' ? <WhatsAppLink phone={record.props[prop.name]}>{shown}</WhatsAppLink>
            : shown && type === 'order' && prop.name === 'hs_pipeline_stage' ? <EtapaPedido value={record.props[prop.name]} label={shown} />
              : (type === 'contact' || type === 'company') && prop.name === PROP_ANTERIORES ? <AnterioresFicha type={type} id={record.id} value={record.props[prop.name]} />
              : shown && prop.type === 'owner' ? <UserChip id={record.props[prop.name]} />
                : shown || '—'}
      </div>
    </div>
  );
}

function HistoryModal({ type, id, prop, onClose }: { type: ObjectType; id: number; prop: string; onClose: () => void }) {
  const { meta } = useMeta();
  const h = useAsync(() => http<Array<{ old_value: string; new_value: string; changed_at: string; user_id: number | null; user_name: string; source: string }>>('GET', `/records/${type}/${id}/history${qs({ prop })}`), [id, prop]);
  return (
    <Modal title={`Historial: ${propOf(meta, type, prop)?.label ?? prop}`} onClose={onClose}>
      {h.data?.length ? h.data.map((c, i) => (
        <div key={i} className="row" style={{ borderBottom: '1px solid var(--line)', paddingBottom: 6 }}>
          <div className="grow"><b>{formatValue(meta, type, prop, c.new_value) || '(vacío)'}</b>
            <div className="small muted">antes: {formatValue(meta, type, prop, c.old_value) || '(vacío)'}</div></div>
          <div className="small muted" style={{ textAlign: 'right' }}>{fmtDate(c.changed_at, true)}<br /><UserChip id={c.user_id} name={c.user_name} empty="—" size="xs" /> · {c.source}</div>
        </div>
      )) : <div className="muted">Sin cambios registrados.</div>}
    </Modal>
  );
}

// Acciones poco frecuentes de la ficha (combinar, clonar, borrar) en un menú de tres puntitos al lado del nombre, para no
// tocarlas sin querer.
type MenuItem = { label: string; icon: string; title?: string; danger?: boolean; onClick: () => void };
function RecordMenu({ items }: { items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const { style } = useFloating(btn, pop, open, () => setOpen(false), 300);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', h);
    document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, [open]);
  if (!items.length) return null;
  return (
    <div className="rec-menu" ref={ref}>
      <button ref={btn} className={`rec-menu-btn${open ? ' on' : ''}`} aria-label="Más acciones" aria-haspopup="menu" aria-expanded={open}
        title="Más acciones" onClick={() => setOpen(!open)}><Icon name="dots" size={18} /></button>
      {open && (
        <div ref={pop} className="popover" role="menu" style={{ ...style, minWidth: 190 }}>
          {items.map((it) => (
            <div key={it.label} role="menuitem" className={`opt${it.danger ? ' danger-text' : ''}`} title={it.title}
              onClick={() => { setOpen(false); it.onClick(); }}><Icon name={it.icon} size={15} />{it.label}</div>
          ))}
        </div>
      )}
    </div>
  );
}

function MergeModal({ type, record, onClose, onDone }: { type: ObjectType; record: CrmRecord; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [other, setOther] = useState<CrmRecord | null>(null);
  return (
    <Modal title={`Combinar «${record.name}» con otro registro`} onClose={onClose} footer={other ? <>
      <button className="btn" onClick={() => setOther(null)}>Elegir otro</button>
      <button className="btn primary" onClick={async () => {
        try { await http('POST', `/records/${type}/${record.id}/merge`, { other_id: other.id }); toast('Registros combinados'); onDone(); }
        catch (e) { toast((e as Error).message, true); }
      }}>Combinar</button>
    </> : undefined}>
      {other ? (
        <p style={{ margin: 0 }}>Se queda <b>{record.name}</b> (este registro). <b>{other.name}</b> se archiva y sus contactos, negocios, actividades y datos que acá estén vacíos pasan a este.</p>
      ) : <RecordPicker type={type} exclude={[record.id]} onPick={setOther} placeholder="Buscar el duplicado…" />}
    </Modal>
  );
}

// ---------- Barra de etapas del negocio ----------

function StageBar({ record, onChange }: { record: CrmRecord; onChange: () => void }) {
  const { meta } = useMeta();
  const toast = useToast();
  const pipe = meta.pipelines.find((p) => p.id === record.props.pipeline);
  const [ask, setAsk] = useState<{ stage: Stage; missing: string[] } | null>(null);
  if (!pipe) return null;
  const curIdx = pipe.stages.findIndex((s) => s.id === record.props.dealstage);
  const cur = pipe.stages[curIdx];
  const go = async (stage: Stage, extra: Record<string, unknown> = {}) => {
    const missing = missingFor(stage, { ...record.props, ...extra }, extra);
    if (missing.length) { setAsk({ stage, missing }); return; }
    try {
      await http('PATCH', `/records/deal/${record.id}`, { props: { dealstage: stage.id, ...extra } }); toast('Etapa actualizada'); onChange();
      siGano(cur, stage, record, extra);
    }
    catch (e) {
      const m = (e as Error & { data?: { missing?: string[] } }).data?.missing;
      if (m?.length) setAsk({ stage, missing: m }); else toast((e as Error).message, true);
    }
  };
  return (
    <>
      {/* Con 10 o más etapas en la columna del medio los nombres no entraban (quedaban «Le», «Nu», «En»…): la etapa se
          elige de una lista con el nombre completo y abajo queda una barra fina de avance (cada tramo, con su nombre al pasar). */}
      <div className="stage-head">
        <label className="stage-field"><span className="small muted">Pipeline</span>
          <Select className="input sm" value={pipe.id} aria-label="Pipeline" onChange={async (e) => {
            try { await http('PATCH', `/records/deal/${record.id}`, { props: { pipeline: e.target.value } }); onChange(); } catch (er) { toast((er as Error).message, true); }
          }}>{meta.pipelines.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</Select></label>
        <label className="stage-field"><span className="small muted">Etapa</span>
          <Select className="input sm" value={cur?.id ?? ''} placeholder="Elegir etapa" aria-label="Etapa" onChange={(e) => {
            const s = pipe.stages.find((x) => x.id === e.target.value);
            if (s && s.id !== cur?.id) go(s);
          }}>{pipe.stages.map((s, i) => <option key={s.id} value={s.id}>{`${i + 1}. ${s.label}`}</option>)}</Select></label>
        {record.props.hs_v2_date_entered_current_stage && <span className="small muted stage-since">Desde {fmtDate(record.props.hs_v2_date_entered_current_stage)}</span>}
      </div>
      <div className="stagebar" role="group" aria-label="Avance por etapas">
        {pipe.stages.map((s, i) => {
          const cls = s.id === cur?.id ? (s.is_closed ? (s.is_won ? 'won' : 'lost') : 'cur') : !s.is_closed && i < curIdx && !cur?.is_closed ? 'done' : '';
          return <button key={s.id} className={cls} title={`${s.label} · ${Math.round(s.probability * 100)}%`} aria-label={s.label}
            aria-current={s.id === cur?.id ? 'step' : undefined} onClick={() => s.id !== cur?.id && go(s)} />;
        })}
      </div>
      {ask && <StageProps deal={record} stage={ask.stage} missing={ask.missing} onClose={() => setAsk(null)} onSave={(extra) => { const a = ask; setAsk(null); go(a.stage, extra); }} />}
    </>
  );
}

// ---------- Línea de tiempo y registro de actividades ----------

const FILTERS: Array<[string, string]> = [['', 'Actividad'], ['note', 'Notas'], ['email', 'Emails'], ['campana', 'Campañas'], ['call', 'Llamadas'], ['task', 'Tareas'], ['meeting', 'Reuniones'], ['whatsapp', 'WhatsApp']];
// De dónde vino un cambio, como se lee en el historial.
const SOURCE_LABEL: Record<string, string> = { clickup: 'ClickUp', finnegans: 'Finnegans', mcp: 'Claude', hubspot: 'HubSpot', api: 'API', chofer: 'app del chofer' };
const CHANGE_LABEL: Record<string, string> = { dealstage: 'Etapa', pipeline: 'Pipeline', owner_id: 'Propietario', lifecyclestage: 'Ciclo de vida', amount: 'Monto', archived: 'Borrado', merged: 'Combinado con', hs_pipeline_stage: 'Estado del pedido', factura_numero: 'Factura' };

function Timeline({ type, record, associations, onChange }: { type: ObjectType; record: CrmRecord; associations: Assoc; onChange: () => void }) {
  const { meta } = useMeta();
  const [filter, setFilter] = useState('');
  const [rollup, setRollup] = useState(true);
  const [compose, setCompose] = useState<Activity['type'] | null>(null);
  const [limit, setLimit] = useState(50);
  // Buscar en la actividad y filtrar por responsable (con 3.000 a 5.000 mails por mes, la de una empresa se hace larga).
  const [search, setSearch] = useState('');
  const dsearch = useDebounced(search, 300);
  const [owner, setOwner] = useState('');
  const tl = useAsync(() => http<{ activities: Activity[]; campanas?: CampanaEnActividad[]; changes: Array<{ prop: string; old_value: string; new_value: string; changed_at: string; user_id: number | null; user_name: string; source: string }>; counts: Record<string, number> }>(
    'GET', `/records/${type}/${record.id}/timeline${qs({ types: filter || undefined, rollup: rollup ? undefined : 0, limit, q: dsearch || undefined, owner: owner || undefined })}`), [record.id, filter, rollup, limit, dsearch, owner]);
  useEffect(() => {
    const h = (e: Event) => setCompose((e as CustomEvent).detail);
    window.addEventListener('crm:compose', h);
    return () => window.removeEventListener('crm:compose', h);
  }, []);
  const items = useMemo(() => {
    const acts = (tl.data?.activities ?? []).map((a) => ({ kind: 'a' as const, at: a.meta?.pinned ? 'ZZZZ' : a.type === 'task' && a.status !== 'COMPLETED' ? '9999' : (a.type === 'task' ? a.completed_at ?? a.due_at ?? a.occurred_at : a.occurred_at), a }));
    const chs = filter || dsearch || owner ? [] : (tl.data?.changes ?? []).map((c) => ({ kind: 'c' as const, at: c.changed_at, c }));
    const cps = (tl.data?.campanas ?? []).map((m) => ({ kind: 'm' as const, at: m.occurred_at, m }));
    return [...acts, ...cps, ...chs].sort((x, y) => String(y.at).localeCompare(String(x.at)));
  }, [tl.data, filter, dsearch, owner]);
  const reload = () => { tl.reload(); onChange(); };
  let lastDay = '';
  return (
    <>
      <div className="tabs">
        {/* «Campañas» aparece solo si recibió alguna. */}
        {FILTERS.filter(([k]) => k !== 'campana' || filter === k || !!tl.data?.counts[k]).map(([k, l]) => (
          <button key={k} className={`tab ${filter === k ? 'on' : ''}`} onClick={() => setFilter(k)}>{l}{k && tl.data?.counts[k] ? <span className="count">{tl.data.counts[k]}</span> : null}</button>
        ))}
      </div>
      <div className="row wrap" style={{ marginBottom: 8 }}>
        <div className="search grow" style={{ minWidth: 180 }}><Icon name="search" /><input className="input sm" placeholder="Buscar en la actividad…" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <Select className="input sm" style={{ width: 200 }} value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Responsable">
          <option value="">Todos los responsables</option>
          {meta.users.filter((u) => u.active).map((u) => <option key={u.id} value={u.id}>{userOption(u)}</option>)}
        </Select>
      </div>
      {type !== 'contact' && (
        <label className="row small muted" style={{ marginBottom: 10 }}>
          <input type="checkbox" checked={rollup} onChange={(e) => setRollup(e.target.checked)} />
          Incluir la actividad de {type === 'company' ? 'sus contactos y negocios' : 'sus contactos'}
        </label>
      )}
      {compose && <Composer type={compose} record={record} associations={associations} onClose={() => setCompose(null)} onSaved={() => { setCompose(null); reload(); }} />}
      {!compose && (
        <div className="row wrap" style={{ marginBottom: 8 }}>
          {(['note', 'email', 'call', 'task', 'meeting', 'whatsapp'] as const).map((t) => <button key={t} className="btn sm" onClick={() => setCompose(t)}><Icon name={t} size={14} />{ACTIVITY_LABEL[t]}</button>)}
        </div>
      )}
      {tl.loading && !tl.data && <Cargando chico texto="Cargando actividad…" />}
      {!tl.loading && !items.length && <div className="empty panel">{dsearch || owner ? 'Nada coincide con la búsqueda.' : 'Todavía no hay actividad registrada.'}</div>}
      {items.map((it) => {
        const day = it.at === 'ZZZZ' ? 'Fijadas' : it.at === '9999' ? 'Pendientes' : new Date(it.at).toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
        const head = day !== lastDay ? <div className="tl-day">{day}</div> : null;
        lastDay = day;
        if (it.kind === 'm') return <div key={`m${it.m.campana_id}`}>{head}<CampanaActividad c={it.m} currentId={record.id} /></div>;
        if (it.kind === 'c') {
          const c = it.c;
          const val = (v: string) => (c.prop === 'merged' ? v : formatValue(meta, type, c.prop, v) || '—');
          // La hora a la izquierda, en su columna, y a la derecha qué cambió y quién (lo que viene de ClickUp, a nombre de
          // quien tiene asignado el PDV).
          return (
            <div key={`c${c.changed_at}${c.prop}`}>{head}
              <div className="tl-change">
                <time className="tl-hora" dateTime={c.changed_at}>{new Date(c.changed_at).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false })}</time>
                <span>{(type === 'order' && c.prop === 'owner_id' ? 'Comercial' : CHANGE_LABEL[c.prop]) ?? c.prop}: {c.old_value != null && c.prop !== 'merged' ? `${val(c.old_value)} → ` : ''}<b>{c.prop === 'merged' ? c.new_value : val(c.new_value)}</b>
                  {' · '}<UserChip id={c.user_id} name={c.user_name} empty="sistema" size="xs" />{c.source !== 'crm' ? ` (${SOURCE_LABEL[c.source] ?? c.source})` : ''}</span>
              </div>
            </div>
          );
        }
        return <div key={`a${it.a.id}`}>{head}<ActivityItem a={it.a} currentId={record.id} onChange={reload} /></div>;
      })}
      {(tl.data?.activities.length ?? 0) >= limit && <button className="btn" onClick={() => setLimit(limit + 50)}>Ver más</button>}
    </>
  );
}

// Acceso directo al mail en Gmail. Los sincronizados guardan el id del hilo y el buzón: se abre el hilo en esa cuenta.
// Los que vinieron de HubSpot no tienen id de Gmail: se busca por el asunto.
function gmailUrl(a: Activity): string | null {
  const cuenta = a.meta?.mailbox ? `?authuser=${encodeURIComponent(a.meta.mailbox)}` : '';
  const hilo = a.meta?.gmail_id ? a.thread_id || a.meta.gmail_id : null;
  if (hilo) return `https://mail.google.com/mail/${cuenta}#all/${hilo}`;
  const asunto = a.subject?.replace(/^\s*((re|fwd?|rv)\s*:\s*)+/i, '').trim();
  return asunto ? `https://mail.google.com/mail/${cuenta}#search/${encodeURIComponent(`subject:"${asunto.replace(/"/g, '')}"`)}` : null;
}

const LINKS_VISIBLES = 3;

function ActivityItem({ a, currentId, onChange }: { a: Activity; currentId: number; onChange: () => void }) {
  const { meta } = useMeta();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState(false);
  const [todos, setTodos] = useState(false);
  const otros = a.links.filter((l) => l.id !== currentId);
  const done = a.status === 'COMPLETED';
  const overdue = a.type === 'task' && !done && a.due_at && Date.parse(a.due_at) < Date.now();
  const title = a.type === 'task' ? a.subject
    : a.type === 'email' ? `${a.direction === 'in' ? 'Email recibido' : 'Email enviado'}${a.subject ? `: ${a.subject}` : ''}`
      : a.type === 'call' ? `Llamada${a.outcome ? ` · ${a.outcome}` : ''}`
        : a.type === 'meeting' ? `Reunión${a.subject ? `: ${a.subject}` : ''}`
          : a.type === 'whatsapp' ? (a.meta?.darwin ? 'Resumen del día' : `WhatsApp ${a.direction === 'in' ? 'recibido' : 'enviado'}`)
            : `Nota`;
  const toggle = async () => {
    try { await http('PATCH', `/activities/${a.id}`, { status: done ? 'NOT_STARTED' : 'COMPLETED' }); onChange(); } catch (e) { toast((e as Error).message, true); }
  };
  // Fijar una actividad arriba de todo (como «Actividad anclada» de HubSpot).
  const pin = async () => {
    try { await http('PATCH', `/activities/${a.id}`, { meta: { pinned: !a.meta?.pinned } }); toast(a.meta?.pinned ? 'Desfijada' : 'Fijada arriba'); onChange(); } catch (e) { toast((e as Error).message, true); }
  };
  return (
    <div className={`tl-item ${a.type}${done ? ' done' : ''}`}>
      <div className="h">
        {a.type === 'task'
          ? <button className={`check-round${done ? ' on' : ''}`} onClick={toggle} aria-label={done ? 'Marcar pendiente' : 'Completar'}>{done && <Icon name="check" />}</button>
          : a.meta?.darwin
            ? <span className="ic darwin-ic"><img src="/darwin.png" alt="Darwin" width={16} height={16} /></span>
            : <span className="ic"><Icon name={a.type} /></span>}
        <span className="subj grow ellipsis"><b>{title}</b> <span className="muted">· <UserChip id={a.owner_id} size="xs" />{a.colaboradores?.length ? ` +${a.colaboradores.length}` : ''}{a.source !== 'crm' ? ` · ${a.source}` : ''}</span></span>
        {a.type === 'task' && !!a.comentarios && <span className={`tarea-cuenta${a.sin_leer ? ' sin-leer' : ' muted small'}`} title={a.sin_leer ? `${a.sin_leer} sin leer` : 'Comentarios'}><Icon name="chat" size={12} />{a.comentarios}</span>}
        <span className={`when${overdue ? ' overdue' : ''}`}>{a.type === 'task' ? `Vence ${fmtDate(a.due_at, true)}` : fmtDate(a.occurred_at, true)}</span>
        <button className="btn ghost sm" onClick={pin} title={a.meta?.pinned ? 'Desfijar' : 'Fijar arriba de todo'}>{a.meta?.pinned ? 'Desfijar' : 'Fijar'}</button>
        {/* Los mails vienen de Gmail: no se editan acá, se abren en su hilo (pedido de Rodrigo del 17/11/2026). */}
        {a.type === 'email'
          ? gmailUrl(a) && <a className="btn ghost sm" href={gmailUrl(a)!} target="_blank" rel="noopener noreferrer" title={a.meta?.gmail_id ? 'Abrir el hilo en Gmail' : 'Buscar este mail en Gmail'}><Icon name="external" size={13} />Ver en Gmail</a>
          : a.meta?.darwin
            ? typeof a.meta.link === 'string' && <a className="btn ghost sm" href={a.meta.link} target="_blank" rel="noopener noreferrer" title="Abrir la conversación en Darwin"><img src="/darwin.png" alt="" width={13} height={13} />Darwin</a>
            : <button className="btn ghost sm" onClick={() => setEdit(true)}>{a.type === 'task' ? 'Abrir' : 'Editar'}</button>}
      </div>
      {/* Reuniones de Google Calendar (calendar.ts): hasta qué hora, dónde, el Meet y el evento. */}
      {a.type === 'meeting' && (a.meta?.end_at || a.meta?.location || a.meta?.meet || a.meta?.html_link) && (
        <div className="small muted row wrap" style={{ marginTop: 4, gap: 10 }}>
          {a.meta.end_at && <span>Hasta {fmtDate(a.meta.end_at, true)}</span>}
          {a.meta.location && <span>{a.meta.location}</span>}
          {a.meta.meet && <a href={a.meta.meet} target="_blank" rel="noopener noreferrer"><Icon name="external" size={12} /> Unirse por Meet</a>}
          {a.meta.html_link && <a href={a.meta.html_link} target="_blank" rel="noopener noreferrer"><Icon name="external" size={12} /> Ver en Calendar</a>}
        </div>
      )}
      {/* Resumen de la reunión (Gemini en Meet, leído por calendar.ts; o Claude, por el conector). */}
      {a.type === 'meeting' && a.meta?.resumen && (
        <div className="tl-resumen"><b>Resumen{a.meta.resumen_de ? ` (${a.meta.resumen_de})` : ''}</b>
          {a.meta.notas_url && <> · <a href={a.meta.notas_url} target="_blank" rel="noopener noreferrer">Ver notas completas</a></>}
          <div>{a.meta.resumen}</div></div>
      )}
      {/* Resumen del día de Darwin (darwin.ts): que se vea que lo escribió la IA a partir de la conversación en Darwin. */}
      {a.meta?.darwin && (
        <div className="darwin-sello">
          <span className="tag ia"><Icon name="spark" size={12} />Hecho con IA</span>
          <span className="darwin-de"><img src="/darwin.png" alt="" width={14} height={14} />De la conversación en Darwin{a.meta.atendio ? ` · atendió ${a.meta.atendio}` : ''}</span>
        </div>
      )}
      {/* Los mails, como en un cliente de correo (MailActividad.tsx): remitente, destinatarios, formato, cita plegada y adjuntos. */}
      {a.type === 'email' ? <MailActividad a={a} />
        : a.body && <div className={`b${open ? ' open' : ''}`} onClick={() => setOpen(true)}>{a.body}</div>}
      {/* Los registros asociados: los primeros tres y «+N» para ver el resto (un mail suele estar en muchos negocios). */}
      {otros.length > 0 && (
        <div className="links">
          {(todos ? otros : otros.slice(0, LINKS_VISIBLES)).map((l) => <Link key={l.id} className="chip" to={recordUrl(l.type, l.id)}>{l.name}</Link>)}
          {otros.length > LINKS_VISIBLES && <button className="chip mas" onClick={() => setTodos(!todos)}>{todos ? 'Ver menos' : `+${otros.length - LINKS_VISIBLES} más`}</button>}
        </div>
      )}
      {edit && (a.type === 'task'
        ? <TareaPanel id={a.id} onClose={() => { setEdit(false); onChange(); }} />
        : <EditActivity a={a} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); onChange(); }} />)}
    </div>
  );
}

export function EditActivity({ a, onClose, onSaved }: { a: Activity; onClose: () => void; onSaved: () => void }) {
  const { meta } = useMeta();
  const toast = useToast();
  const [f, setF] = useState({ subject: a.subject, body: a.body, due_at: a.due_at, occurred_at: a.occurred_at, owner_id: a.owner_id, priority: a.priority, outcome: a.outcome });
  const cerrar = useCierreAlta(f, false, onClose);
  return (
    <Modal title={`Editar ${ACTIVITY_LABEL[a.type].toLowerCase()}`} onClose={cerrar} footer={<>
      <button className="btn danger" onClick={async () => { if (!confirm('¿Borrar esta actividad?')) return; await http('DELETE', `/activities/${a.id}`); toast('Borrada'); onSaved(); }}>Borrar</button>
      <span className="grow" />
      <button className="btn" onClick={cerrar}>Cancelar</button>
      <button className="btn primary" onClick={async () => { try { await http('PATCH', `/activities/${a.id}`, f); toast('Guardado'); onSaved(); } catch (e) { toast((e as Error).message, true); } }}>Guardar</button>
    </>}>
      {a.type !== 'note' && a.type !== 'whatsapp' && <label className="field">Título<input className="input" value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} /></label>}
      {a.type === 'task'
        ? <label className="field">Vence<input className="input" type="datetime-local" value={f.due_at ? toLocalInput(f.due_at) : ''} onChange={(e) => setF({ ...f, due_at: new Date(e.target.value).toISOString() })} /></label>
        : <label className="field">Fecha<input className="input" type="datetime-local" value={toLocalInput(f.occurred_at)} onChange={(e) => setF({ ...f, occurred_at: new Date(e.target.value).toISOString() })} /></label>}
      <label className="field">Responsable<Select className="input" value={f.owner_id ?? ''} onChange={(e) => setF({ ...f, owner_id: Number(e.target.value) })}>
        {meta.users.filter((u) => u.active || u.id === f.owner_id).map((u) => <option key={u.id} value={u.id}>{userOption(u)}</option>)}</Select></label>
      {a.type === 'task' && <label className="field">Prioridad<Select className="input" value={f.priority ?? 'none'} onChange={(e) => setF({ ...f, priority: e.target.value })}>
        <option value="none">Sin prioridad</option><option value="low">Baja</option><option value="medium">Media</option><option value="high">Alta</option></Select></label>}
      <label className="field">Detalle<textarea className="input" rows={8} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></label>
    </Modal>
  );
}

const OUTCOMES = ['Conectada', 'Ocupado', 'No atendió', 'Dejó mensaje', 'Número equivocado'];

function Composer({ type, record, associations, onClose, onSaved }: {
  type: Activity['type']; record: CrmRecord; associations: Assoc; onClose: () => void; onSaved: () => void;
}) {
  const { meta } = useMeta();
  const toast = useToast();
  const now = new Date();
  const tomorrow = new Date(now.getTime() + 86_400_000); tomorrow.setHours(10, 0, 0, 0);
  const [f, setF] = useState<Record<string, any>>({
    subject: '', body: '', direction: type === 'email' || type === 'whatsapp' ? 'out' : undefined, outcome: type === 'call' ? 'Conectada' : undefined,
    occurred_at: type === 'meeting' ? tomorrow.toISOString() : now.toISOString(), due_at: tomorrow.toISOString(), owner_id: meta.me.id, priority: 'none', task_type: 'todo',
  });
  // Reunión: además de registrarla, agendarla en Google Calendar de quien la crea, con invitaciones y Meet (calendar.ts).
  const cal = useAsync(() => (type === 'meeting' ? http<{ agendar: boolean }>('GET', '/calendar/estado') : Promise.resolve({ agendar: false })), [type]);
  const puedeAgendar = type === 'meeting' && !!cal.data?.agendar;
  const [agendar, setAgendar] = useState(true);
  const enCalendar = puedeAgendar && agendar;
  const [duracion, setDuracion] = useState(60);
  const [meet, setMeet] = useState(true);
  const conMail = [...(record.type === 'contact' ? [record] : []), ...(associations?.contact ?? [])]
    .filter((c, i, l) => c.props.email && l.findIndex((x) => x.id === c.id) === i);
  const [invitados, setInvitados] = useState<Set<string>>(() => new Set(conMail.slice(0, record.type === 'contact' ? 1 : 3).map((c) => String(c.props.email).toLowerCase())));
  const [otros, setOtros] = useState('');
  // Registros asociados que también reciben la actividad (como en HubSpot al registrar).
  const related = [...(associations?.company ?? []), ...(associations?.deal ?? []), ...(associations?.contact ?? [])];
  const openDeals = (associations?.deal ?? []).filter((d) => !stageOf(meta, d.props.dealstage)?.stage.is_closed);
  const [links, setLinks] = useState<Set<number>>(() => new Set([
    ...(associations?.company ?? []).filter((c) => c.primary).map((c) => c.id),
    ...(openDeals.length === 1 ? [openDeals[0].id] : []),
  ]));
  const [busy, setBusy] = useState(false);
  const [colabs, setColabs] = useState<string[]>([]);
  const save = async () => {
    if (type === 'task' && !f.subject.trim()) { toast('La tarea necesita un título', true); return; }
    if (type !== 'task' && !f.body.trim() && !f.subject.trim()) { toast('Escribí algo para registrar', true); return; }
    if (enCalendar) {
      const mails = [...invitados, ...otros.split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean)];
      if (!f.subject.trim()) { toast('Ponele un título a la reunión', true); return; }
      if (!mails.length) { toast('Elegí al menos un invitado', true); return; }
      setBusy(true);
      try {
        const fin = new Date(new Date(f.occurred_at).getTime() + duracion * 60_000).toISOString();
        const r = await http<{ meet: string | null }>('POST', '/calendar/reunion', { subject: f.subject, body: f.body, start: f.occurred_at, end: fin, attendees: mails, meet,
          location: f.meta?.location, links: [record.id, ...links] });
        toast(`Reunión agendada: les llegó la invitación${r.meet ? ' con el link de Meet' : ''}`);
        onSaved();
      } catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
      return;
    }
    setBusy(true);
    try {
      await http('POST', '/activities', { ...f, type, links: [record.id, ...links], meta: f.meta, ...(type === 'task' ? { colaboradores: colabs.map(Number) } : {}) });
      toast(`${ACTIVITY_LABEL[type]} registrada`);
      onSaved();
    } catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
  };
  return (
    <div className="panel composer">
      <div className="panel-head"><h3>{type === 'task' ? 'Crear tarea' : enCalendar ? 'Agendar reunión' : `Registrar ${ACTIVITY_LABEL[type].toLowerCase()}`}</h3><button className="btn sm" onClick={onClose}>Cancelar</button></div>
      <div className="panel-body">
        {(type === 'task' || type === 'email' || type === 'meeting') && (
          <input className="input" autoFocus placeholder={type === 'task' ? 'Título de la tarea' : type === 'email' ? 'Asunto' : 'Título de la reunión'} value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} />
        )}
        <div className="row wrap">
          {(type === 'email' || type === 'whatsapp' || type === 'call') && (
            <Select className="input" style={{ width: 150 }} value={f.direction ?? 'out'} onChange={(e) => setF({ ...f, direction: e.target.value })}>
              <option value="out">{type === 'call' ? 'Saliente' : 'Enviado'}</option><option value="in">{type === 'call' ? 'Entrante' : 'Recibido'}</option>
            </Select>
          )}
          {type === 'call' && <Select className="input" style={{ width: 170 }} value={f.outcome} onChange={(e) => setF({ ...f, outcome: e.target.value })}>{OUTCOMES.map((o) => <option key={o}>{o}</option>)}</Select>}
          {type === 'task' ? <>
            <label className="row small">Vence<input className="input" style={{ width: 210 }} type="datetime-local" value={toLocalInput(f.due_at)} onChange={(e) => setF({ ...f, due_at: new Date(e.target.value).toISOString() })} /></label>
            <Select className="input" style={{ width: 140 }} value={f.task_type} onChange={(e) => setF({ ...f, task_type: e.target.value })}>
              <option value="todo">Por hacer</option><option value="call">Llamar</option><option value="email">Mail</option><option value="whatsapp">WhatsApp</option><option value="meeting">Reunión</option>
            </Select>
            <Select className="input" style={{ width: 150 }} value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>
              <option value="none">Sin prioridad</option><option value="low">Baja</option><option value="medium">Media</option><option value="high">Alta</option>
            </Select>
          </> : (
            <label className="row small">{type === 'meeting' ? 'Empieza' : 'Fecha'}<input className="input" style={{ width: 210 }} type="datetime-local" value={toLocalInput(f.occurred_at)} onChange={(e) => setF({ ...f, occurred_at: new Date(e.target.value).toISOString() })} /></label>
          )}
          {/* Agendada en Calendar, es de quien la crea (va a su calendario). */}
          {!enCalendar && <Select className="input" style={{ width: 190 }} value={f.owner_id} onChange={(e) => setF({ ...f, owner_id: Number(e.target.value) })} aria-label="Responsable">
            {meta.users.filter((u) => u.active).map((u) => <option key={u.id} value={u.id}>{userOption(u)}</option>)}
          </Select>}
          {/* Tareas en equipo: además del responsable, quienes colaboran (y conversan en la tarea). */}
          {type === 'task' && <span style={{ width: 200 }}><MultiPick options={meta.users.filter((u) => u.active && !u.deleted_at && u.id !== f.owner_id).map((u) => ({ value: String(u.id), label: u.name }))}
            values={colabs} onChange={setColabs} resumen="Sin colaboradores" /></span>}
        </div>
        {puedeAgendar && (
          <label className="row small"><input type="checkbox" checked={agendar} onChange={(e) => setAgendar(e.target.checked)} />Agendar en Google Calendar y mandar la invitación</label>
        )}
        {enCalendar && <>
          <div className="row wrap small">
            <label className="row small">Dura<Select className="input" style={{ width: 120 }} value={String(duracion)} onChange={(e) => setDuracion(Number(e.target.value))}>
              {([[15, '15 min'], [30, '30 min'], [45, '45 min'], [60, '1 hora'], [90, '1 hora y media'], [120, '2 horas']] as const).map(([m, t]) => <option key={m} value={String(m)}>{t}</option>)}</Select></label>
            <label className="row small"><input type="checkbox" checked={meet} onChange={(e) => setMeet(e.target.checked)} />Con link de Google Meet</label>
          </div>
          <div className="row wrap small">
            <span className="muted">Invitados:</span>
            {conMail.map((c) => { const m = String(c.props.email).toLowerCase(); return (
              <label key={c.id} className={`chip${invitados.has(m) ? ' on' : ''}`} title={m}>
                <input type="checkbox" style={{ display: 'none' }} checked={invitados.has(m)} onChange={() => { const s = new Set(invitados); s.has(m) ? s.delete(m) : s.add(m); setInvitados(s); }} />
                {c.name}
              </label>
            ); })}
            <input className="input" style={{ flex: '1 1 220px' }} placeholder={conMail.length ? 'Otros mails (separados por coma)' : 'Mails de los invitados (separados por coma)'} value={otros} onChange={(e) => setOtros(e.target.value)} />
          </div>
        </>}
        {type === 'meeting' && <input className="input" placeholder={enCalendar && meet ? 'Lugar (opcional: el link de Meet va solo)' : 'Lugar o link'} value={f.meta?.location ?? ''} onChange={(e) => setF({ ...f, meta: { ...f.meta, location: e.target.value } })} />}
        <textarea className="input" autoFocus={type === 'note' || type === 'call' || type === 'whatsapp'} rows={5} placeholder={type === 'task' ? 'Detalle (opcional)' : enCalendar ? 'Descripción para la invitación (opcional)' : 'Qué pasó…'} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} />
        {related.length > 0 && (
          <div className="row wrap small">
            <span className="muted">También asociar a:</span>
            {related.map((r) => (
              <label key={r.id} className={`chip${links.has(r.id) ? ' on' : ''}`}>
                <input type="checkbox" style={{ display: 'none' }} checked={links.has(r.id)} onChange={() => { const s = new Set(links); s.has(r.id) ? s.delete(r.id) : s.add(r.id); setLinks(s); }} />
                {r.name}
              </label>
            ))}
          </div>
        )}
        <div className="row"><span className="grow" /><button className="btn primary" disabled={busy} onClick={save}>{type === 'task' ? 'Crear tarea' : enCalendar ? 'Agendar y enviar invitación' : 'Registrar'}</button></div>
      </div>
    </div>
  );
}

// ---------- Columna derecha: asociaciones ----------

// Factura (de Finnegans, cuando tiene CAE) y remito (la foto que suben a ClickUp al entregar), adjuntados solos.
// La razón social con que se factura (razones.ts). En el pedido y en su negocio: la que vino de Finnegans y, si todavía no
// tiene empresa, la sugerencia para crearla, asignarla a una empresa que ya está o crear una con otro nombre que la tenga.
// En la empresa: sus razones sociales (puede facturar con varias). `clave`: las empresas asociadas, para volver a pedirla.
interface RazonRes { pedido?: { id: number; razon: string; cuit: string | null } | null; empresa?: { id: number; name: string } | null; de?: { id: number; name: string } | null;
  sugerida?: boolean; razones?: Array<{ cuit: string; razon: string }> }
const fmtCuit = (c: string | null | undefined) => (c && c.length === 11 ? `${c.slice(0, 2)}-${c.slice(2, 10)}-${c.slice(10)}` : c ?? '');
function RazonSocialCard({ type, recordId, clave, onCambio }: { type: ObjectType; recordId: number; clave: string; onCambio: () => void }) {
  const res = useAsync(() => http<RazonRes>('GET', `/records/${type}/${recordId}/razon-social`), [type, recordId, clave]);
  const toast = useToast();
  const [modo, setModo] = useState<'' | 'asignar' | 'nombre'>('');
  const [nombre, setNombre] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const d = res.data;
  if (type === 'company') {
    if (!d?.razones?.length) return null;
    return (
      <div className="panel assoc-card">
        <div className="panel-head"><h3>Razones sociales <span className="muted small">({d.razones.length})</span></h3></div>
        {d.razones.map((z) => <div key={z.cuit} className="assoc-item"><div className="grow" style={{ minWidth: 0 }}><div className="ellipsis">{z.razon}</div><div className="small muted">CUIT {fmtCuit(z.cuit)}</div></div></div>)}
      </div>
    );
  }
  const p = d?.pedido;
  if (!p) return null;
  const resolver = async (body: Record<string, unknown>) => {
    setOcupado(true);
    try { await http('POST', `/records/order/${p.id}/razon-social`, body); toast('Empresa asociada al pedido y a su negocio'); setModo(''); res.reload(); onCambio(); }
    catch (e) { toast((e as Error).message, true); }
    setOcupado(false);
  };
  return (
    <div className="panel assoc-card">
      <div className="panel-head"><h3>Razón social</h3>{d?.sugerida && <span className="tag warn">Sin empresa</span>}</div>
      <div className="assoc-item">
        <div className="grow" style={{ minWidth: 0 }}>
          <div>{p.razon}</div>
          <div className="small muted">{p.cuit ? `CUIT ${fmtCuit(p.cuit)} · ` : ''}de Finnegans{type === 'deal' ? ', por su pedido' : ''}</div>
          {!d?.sugerida && d?.empresa && <div className="small muted">Factura como una razón social de <Link to={recordUrl('company', d.empresa.id)}>{d.empresa.name}</Link>{d.de && d.de.id !== d.empresa.id ? ` (ese CUIT también figura en ${d.de.name})` : ''}</div>}
        </div>
      </div>
      {d?.sugerida && (
        <div className="panel-body stack" style={{ paddingTop: 0 }}>
          <div className="small muted">Este pedido todavía no tiene empresa. Con la razón social se puede:</div>
          {d.de
            ? <button className="btn sm primary" disabled={ocupado} onClick={() => resolver({ accion: 'asignar', company_id: d.de!.id })}>Asignar a {d.de.name} (ya tiene ese CUIT)</button>
            : <button className="btn sm primary" disabled={ocupado} onClick={() => resolver({ accion: 'crear' })} title={`Crea la empresa «${p.razon}» con ese CUIT`}>Crear la empresa con este nombre</button>}
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button className="btn sm" disabled={ocupado} onClick={() => setModo(modo === 'asignar' ? '' : 'asignar')} title="La razón social queda como una de las de esa empresa">Es de una empresa que ya está…</button>
            {!d.de && <button className="btn sm" disabled={ocupado} onClick={() => { setNombre(''); setModo(modo === 'nombre' ? '' : 'nombre'); }} title="Una empresa nueva con otro nombre (la marca), que factura con esta razón social">Crear empresa con otro nombre…</button>}
          </div>
          {modo === 'asignar' && <div onKeyDown={alEsc(() => setModo(''))}><RecordPicker type="company" placeholder="Buscar la empresa…" onPick={(c) => resolver({ accion: 'asignar', company_id: c.id })} /></div>}
          {modo === 'nombre' && (
            <EditarEnLinea confirmar="Crear la empresa" guardando={ocupado} sucio={!!nombre.trim()} onCancelar={() => setModo('')}
              onGuardar={() => { if (nombre.trim()) resolver({ accion: 'crear_con_nombre', name: nombre.trim() }); }}>
              <input className="input" autoFocus placeholder="Nombre de la empresa (la marca)" value={nombre} onChange={(e) => setNombre(e.target.value)} />
            </EditarEnLinea>
          )}
        </div>
      )}
    </div>
  );
}

// La orden de compra de Finnegans de cada producto (por su código, ordenescompra.ts): acceso directo a la OC en Finnegans
// GO, o «Sin OC» si todavía no tiene ninguna (pedido de Rodrigo del 17/11/2026).
function OcProducto({ ocs }: { ocs?: OcRef[] }) {
  if (!ocs?.length) return <span className="oc-boton sin" title="Ninguna orden de compra de Finnegans tiene este producto para este pedido">Sin OC</span>;
  return <>{ocs.map((o) => {
    const title = [o.nombre, o.proveedor].filter(Boolean).join(' · ');
    return o.url
      ? <a key={o.nombre ?? o.numero} href={o.url} target="_blank" rel="noreferrer" className="btn ghost sm oc-boton" title={`${title} — abrir en Finnegans`}>{o.numero} ↗</a>
      : <span key={o.nombre ?? o.numero} className="oc-boton" title={title}>{o.numero}</span>;
  })}</>;
}

interface ProductRow { code: string | null; name: string; description: string | null; image_url: string | null; quantity: number | null; unit_price: number | null; discount: number; currency: string; subtotal: number | null; status?: string | null; status_color?: string | null; asignados?: PersonaProduccion[]; oc?: OcRef[];
  tipo?: 'producto' | 'servicio';   // servicio: envío, setup, un adicional… no se produce, así que va sin logo, boceto ni estado
  clickup_task?: string | null;
  sku?: string | null; notas?: ResumenNotas | null;   // las notas de Producción del SKU (notasProducto.tsx); los genéricos no tienen
  talle?: string | null; grupo?: string | null       // una prenda en varios talles (talles.ts): los talles de un producto comparten `grupo`
  sin_renglon?: boolean                               // un artículo de Producción que no está en el pedido de Finnegans: va sin precio
  quitado_fin?: string | null;                        // se sacó del pedido en Finnegans y Producción todavía no lo anuló (cambiosFinnegans.ts)
  generico?: TipoGenerico | null }                     // SKU genérico: el nombre es la descripción del renglón y va el tipo corto (genericos.tsx)
interface OrderProducts { pedido: string | null; configured: boolean; clickup?: boolean; source?: 'finnegans' | 'clickup' | null; error: string | null; items: ProductRow[]; total: number; currency: string; tax_included: boolean; cotizacion_fotos?: string[];
  produccion?: { asignados: PersonaProduccion[]; listos: number; total: number } | null;
  grupos?: Record<string, { nombre: string }> }   // el nombre sin el talle de cada producto con talles

// Productos con talle (pedido de Rodrigo del 20/11/2026; talles.ts, docs/TALLES.md): una prenda en varios talles es un solo
// producto, con un logo y un boceto, la cantidad de todos los talles y el desglose («XS 3 · S 4 · M 8»). «Ver talles» muestra
// cada renglón. Solo junta talles del mismo producto, color y material.
type EntradaProducto = { k: 'item'; it: ProductRow } | { k: 'grupo'; clave: string; nombre: string; talles: ProductRow[] };
function entradasDe(d: OrderProducts | undefined): EntradaProducto[] {
  const out: EntradaProducto[] = [];
  for (const it of d?.items ?? []) {
    const g = it.grupo ? d?.grupos?.[it.grupo] : undefined;
    const ult = out[out.length - 1];
    if (!g) out.push({ k: 'item', it });
    else if (ult?.k === 'grupo' && ult.clave === it.grupo) ult.talles.push(it);
    else out.push({ k: 'grupo', clave: it.grupo!, nombre: g.nombre, talles: [it] });
  }
  return out;
}
// Entregado: el estado de Producción del producto (el de todos sus talles). Los entregados van al final, plegados y en gris
// (pedido de Rodrigo del 17/12/2026: «deberían aparecer todos los productos, incluso los entregados»).
const esEntregado = (it: ProductRow) => /^entregad/i.test((it.status ?? '').trim());
const entradaEntregada = (x: EntradaProducto) => (x.k === 'item' ? esEntregado(x.it) : x.talles.every(esEntregado));
const claveEntrada = (x: EntradaProducto) => (x.k === 'item' ? `i-${x.it.clickup_task || x.it.code || x.it.name}` : `g-${x.clave}`);
// El boceto y el logo de un producto van con su código (o su nombre); el de un producto con talles, con el de su primer talle.
const claveProducto = (it: ProductRow) => it.code || it.name;
// Productos del pedido, de Finnegans: foto, nombre, descripción, cantidad y precio. Si Finnegans no tiene los renglones,
// los artículos del PDV de ClickUp (producto, cantidad, código y estado de producción, sin precio).
// En la vista previa se ven los primeros 3 productos y en la ficha los primeros 5; «Ver más» despliega el resto.
// El total es siempre el de todos. `onCambio`: se subió, aprobó, cambió o quitó un boceto (en la vista previa, el tablero
// se vuelve a pedir para que el «3/5» de la tarjeta se actualice enseguida; aviso de Rodrigo del 13/11/2026).
function ProductsCard({ recordId, max, onCambio, empresas = '' }: { recordId: number; max: number; onCambio?: () => void; empresas?: string }) {
  const res = useAsync(() => http<OrderProducts>('GET', `/records/order/${recordId}/products`), [recordId]);
  // Se cargó o cambió una nota de producto: el aviso del producto se actualiza.
  useCambioNotas(() => res.reload());
  const [all, setAll] = useState(false);
  const d = res.data;
  const items = d?.items ?? [];
  // Cada producto una vez: los talles de una prenda, juntos.
  const entradas = useMemo(() => entradasDe(d), [d]);
  // Primero los que faltan entregar (de ellos, los primeros `max`); los entregados, siempre, plegados al final.
  const pendientes = useMemo(() => entradas.filter((x) => !entradaEntregada(x)), [entradas]);
  const entregadas = useMemo(() => entradas.filter(entradaEntregada), [entradas]);
  const shown = all ? pendientes : pendientes.slice(0, max);
  const [abiertas, setAbiertas] = useState<Set<string>>(new Set());
  const [verTalles, setVerTalles] = useState<Set<string>>(new Set());
  // Bocetos de cada producto (PDF o foto en Drive); se suben con el botón o soltándolos encima del recuadro.
  const toast = useToast();
  const bo = useBocetos('order', recordId, empresas);
  const [ver, setVer] = useState<Boceto | null>(null);
  const [subidos, setSubidos] = useState<Boceto[] | undefined>();
  const abrir = (b: Boceto | null, recien?: Boceto[]) => { setSubidos(recien); setVer(b); };
  const cambio = () => { bo.reload(); onCambio?.(); };
  // Los servicios (envío, setup de logo, un adicional) no llevan boceto ni logo.
  const esServicio = (it: ProductRow) => it.tipo === 'servicio';
  const productosNp = useMemo(() => productosParaElegir(d?.items ?? [], d?.grupos), [d]);
  const productos: ProductoRef[] = productosNp;
  // NP del proveedor (NpProveedor.tsx): uno general y, si hace falta, uno por producto. `npFoco`: abierto desde un producto.
  const np = useNp(recordId);
  const [npAbierto, setNpAbierto] = useState<{ foco: string | null } | null>(null);
  const clavesDe = (clave: string) => productosNp.find((p) => p.claves.includes(clave))?.claves ?? [clave];
  const chipNp = (clave: string) => <ChipNpProducto np={np.data} claves={clavesDe(clave)} onAbrir={() => setNpAbierto({ foco: productosNp.find((p) => p.claves.includes(clave))?.key ?? null })} />;
  const nServicios = items.filter(esServicio).length;
  const nProductos = entradas.filter((x) => x.k === 'grupo' || !esServicio(x.it)).length;
  const me = useMeta().meta.me;
  const admin = me.role === 'admin';
  // Notas de producto: las escriben Producción y los administradores (notasproducto.ts).
  const puedeNotas = me.role !== 'viewer' && (admin || tienePerfil(me, 'produccion'));
  // Solo un administrador cambia el tipo de un renglón; vale para ese código en este pedido.
  const cambiarTipo = async (it: ProductRow) => {
    const tipo = esServicio(it) ? 'producto' : 'servicio';
    try {
      await http('PUT', `/records/order/${recordId}/products/tipo`, { code: it.code, tipo });
      toast(tipo === 'servicio' ? 'Queda como servicio: no se produce ni lleva logo' : 'Queda como producto');
      res.reload(); onCambio?.();
    } catch (e) { toast((e as Error).message, true); }
  };
  // Al terminar de subir, se abre el primero en el visor para ver que quedó bien.
  const sub = useSubirBocetos('order', recordId, productos, (s) => { cambio(); abrir(s[0], s); });
  // El logo original de cada producto (logos.ts): el elegido, o el que se sugiere de la empresa.
  const lg = useLogos('order', recordId, empresas);
  // Se cargó un boceto o un logo desde la conversación del pedido (CargarAdjunto.tsx).
  useCambioArchivos(recordId, () => { bo.reload(); lg.reload(); onCambio?.(); });
  const bocetos = bo.data?.bocetos ?? [];
  const deProducto = (...k: string[]) => bocetos.filter((b) => b.producto != null && k.includes(b.producto));
  // Sin producto: los que no son de ningún renglón (los de cualquier talle de un producto son de ese producto).
  const sinProducto = bocetos.filter((b) => !items.some((it) => claveProducto(it) === b.producto));
  const puedeSubir = !!bo.data?.configurado;
  // El Boceteador adentro del Hub: uno nuevo, o cambiarle algo a uno del pedido (Boceteador.tsx).
  const puedeBocetear = usePuedeBocetear() && puedeSubir;
  const [boceteador, setBoceteador] = useState<AbrirBoceteador | null>(null);
  useBoceteadorDeLink(`/orders/${recordId}`, puedeBocetear, setBoceteador);
  const usar = async (b: Boceto, key: string) => {
    const p = productos.find((x) => x.key === key);
    try { await http('POST', `/bocetos/${b.id}/usar`, { order_id: recordId, producto: p?.key ?? null, producto_nombre: p?.nombre ?? b.producto_nombre }); toast('Boceto agregado al pedido'); cambio(); }
    catch (e) { toast((e as Error).message, true); }
  };
  const pg = sub.progreso;
  const qty = (n: number | null) => (n == null ? '' : n.toLocaleString('es-AR', { maximumFractionDigits: 2 }));
  const deClickup = d?.source === 'clickup';
  const empty = res.loading ? 'Buscando los productos…'
    : res.error ? res.error
    : d?.error ? `No se pudieron leer los productos: ${d.error}`
    : !d?.pedido && !d?.clickup ? 'Este pedido no tiene pedido de Finnegans ni PDV de ClickUp asociado.'
    : !d?.configured && !d?.clickup ? 'Falta conectar Finnegans (Configuración → Integraciones).'
    : 'Ni Finnegans ni ClickUp tienen productos para este pedido (pasa con los anulados).';
  // Las acciones del «⋯» de cada renglón (pedido de Rodrigo del 16/12/2026): por ahora solo para administradores, y es
  // donde van las acciones del producto que se sumen. Sin acciones, el «⋯» no aparece.
  const accionesProducto = (it: ProductRow): AccionMas[] => {
    const out: AccionMas[] = [];
    if (admin && it.code) {
      out.push(esServicio(it)
        ? { label: 'Pasar a producto', icon: 'box', title: 'En este pedido, este renglón es mercadería que se produce y se entrega', onClick: () => cambiarTipo(it) }
        : { label: 'Pasar a servicio', icon: 'receipt', title: 'No es un producto sino un cobro (envío, setup, un adicional): no se produce ni lleva logo', onClick: () => cambiarTipo(it) });
    }
    return out;
  };
  // Un renglón del pedido (un producto sin talles, o un servicio).
  const fila = (it: ProductRow) => (
        <div className="assoc-item product-item">
          {it.image_url
            ? <a href={it.image_url} target="_blank" rel="noreferrer" className="product-img" title="Ver la foto"><img src={it.image_url} alt="" loading="lazy" onError={(e) => { (e.currentTarget.parentElement as HTMLElement).classList.add('broken'); }} /></a>
            : <span className="product-img none" aria-hidden><Icon name="order" size={18} /></span>}
          <div className="grow" style={{ minWidth: 0 }}>
            <div className="product-name">{it.name}<ChipGenerico g={it.generico} />{esServicio(it) && <span className="chip-servicio" title="No es un producto: no se produce ni se entrega, así que no lleva logo ni boceto y no cuenta en Producción. Suma en el total y se factura igual.">Servicio</span>}
              {it.sin_renglon && (it.quitado_fin
                ? <span className="chip-servicio chip-quitado-fin" title={`Se sacó del pedido de venta en Finnegans el ${new Date(it.quitado_fin).toLocaleDateString('es-AR')}. Producción lo anula o lo mantiene desde su pantalla.`}>Quitado en Finnegans</span>
                : <span className="chip-servicio chip-sin-renglon" title="Está en Producción pero no en el pedido de venta de Finnegans: va sin precio y no suma en el total.">No está en Finnegans</span>)}</div>
            <div className="small muted">{it.unit_price != null
              ? <>{qty(it.quantity)} × {fmtMoney(it.unit_price, it.currency)}{it.discount ? ` · ${qty(it.discount)} % de descuento` : ''}</>
              : it.quantity != null ? `${qty(it.quantity)} unidades` : 'Cantidad sin cargar'}{it.code && it.code !== it.name ? ` · ${it.code}` : ''}</div>
            {(it.status || (it.asignados?.length ?? 0) > 0) && (
              <div className="small row" style={{ gap: 6, flexWrap: 'wrap' }}>
                {it.status && <EstadoClickup estado={it.status} color={it.status_color} />}
                {it.asignados?.map((p) => <span key={p.id} className="user-inline" title={`Lo tiene ${p.nombre}`}><PersonaProd p={p} size="xs" />{p.nombre.split(' ')[0]}</span>)}
              </div>
            )}
            {it.description && <div className="small muted clamp-2" title={it.description}>{it.description}</div>}
            {!esServicio(it) && (
            <div className="row" style={{ gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
              <OcProducto ocs={it.oc} />
              {chipNp(claveProducto(it))}
              <NotasDelProducto sku={it.sku} resumen={it.notas} nombre={it.name} foto={it.image_url} recordId={recordId} taskId={it.clickup_task} puedeAgregar={puedeNotas} />
              <BocetoChips lista={deProducto(it.code || it.name)} onAbrir={(b) => abrir(b)} />
              <LogoProducto type="order" recordId={recordId} producto={it.code || it.name} productoNombre={it.name} res={lg.data} onCambio={() => lg.reload()} />
              {pg && pg.fase !== 'leyendo' && pg.producto === (it.code || it.name)
                ? <span className="boceto-subiendo" aria-hidden><span className="spinner"><Cargando icono /></span>{pg.fase === 'subiendo' ? `Subiendo… ${Math.round(pg.pct * 100)} %` : 'Guardando en Drive…'}</span>
                : puedeSubir && <BotonArchivos className="btn ghost sm agregar boceto-mas" multiple={false} disabled={sub.subiendo} title={`Subir un boceto de ${it.name}`}
                  onArchivos={(f) => sub.elegir(f, { key: it.code || it.name, nombre: it.name })}><Icon name="plus" size={14} />Boceto</BotonArchivos>}
            </div>
            )}
          </div>
          {it.subtotal != null && <b className="num" style={{ whiteSpace: 'nowrap' }}>{fmtMoney(it.subtotal, it.currency)}</b>}
          <MenuMas label={`Más acciones de ${it.name}`} items={accionesProducto(it)} />
        </div>
  );
  // Un producto (o una prenda con sus talles) con todo: estado, OC, NP, notas, bocetos y logo.
  const entrada = (x: EntradaProducto) => (x.k === 'item' ? fila(x.it) : (
        <ProductoConTalles key={`g-${x.clave}`} x={x} abierto={verTalles.has(x.clave)} qty={qty}
          onVerTalles={() => setVerTalles((v) => { const n = new Set(v); if (n.has(x.clave)) n.delete(x.clave); else n.add(x.clave); return n; })}>
          {/* Lo del producto entero: un boceto y un logo (con la clave de su primer talle), las OC y las notas de cualquiera de sus talles. */}
          <OcProducto ocs={[...new Map(x.talles.flatMap((t) => t.oc ?? []).map((o) => [o.nombre ?? o.numero, o])).values()]} />
          {chipNp(claveProducto(x.talles[0]))}
          {(() => { const n = x.talles.find((t) => t.notas) ?? x.talles[0]; return <NotasDelProducto sku={n.sku} resumen={n.notas} nombre={x.nombre} foto={n.image_url} recordId={recordId} taskId={n.clickup_task} puedeAgregar={puedeNotas} />; })()}
          <BocetoChips lista={deProducto(...x.talles.map(claveProducto))} onAbrir={(b) => abrir(b)} />
          <LogoProducto type="order" recordId={recordId} producto={claveProducto(x.talles[0])} productoNombre={x.nombre} res={lg.data} onCambio={() => lg.reload()} />
          {pg && pg.fase !== 'leyendo' && pg.producto === claveProducto(x.talles[0])
            ? <span className="boceto-subiendo" aria-hidden><span className="spinner"><Cargando icono /></span>{pg.fase === 'subiendo' ? `Subiendo… ${Math.round(pg.pct * 100)} %` : 'Guardando en Drive…'}</span>
            : puedeSubir && <BotonArchivos className="btn ghost sm agregar boceto-mas" multiple={false} disabled={sub.subiendo} title={`Subir un boceto de ${x.nombre} (vale para todos sus talles)`}
              onArchivos={(f) => sub.elegir(f, { key: claveProducto(x.talles[0]), nombre: x.nombre })}><Icon name="plus" size={14} />Boceto</BotonArchivos>}
        </ProductoConTalles>
  ));
  return (
    <SoltarBocetos className="panel assoc-card soltar" onArchivos={(f) => (puedeSubir ? sub.elegir(f) : toast('Para subir bocetos falta elegir la carpeta de Drive (Configuración → Integraciones).', true))}>
      <div className="panel-head productos-cab"><h3>Productos <span className="muted small">({nProductos}{nServicios ? ` + ${nServicios} ${nServicios === 1 ? 'servicio' : 'servicios'}` : ''}{entregadas.length ? ` · ${entregadas.length} ${entregadas.length === 1 ? 'entregado' : 'entregados'}` : ''})</span></h3>
        {productosNp.length > 0 && <BotonNp np={np.data} onAbrir={() => setNpAbierto({ foco: null })} />}
        {puedeSubir && productos.length > 0 && <span className="productos-acciones">
          {puedeBocetear && <button type="button" className="btn sm" onClick={() => setBoceteador({})} title="Hacer un boceto con el Boceteador, sin salir del Hub"><Icon name="boceto" size={14} />Nuevo boceto</button>}
          <BotonArchivos onArchivos={sub.elegir} disabled={sub.subiendo} title="Subir bocetos (PDF o fotos); también podés soltarlos encima"><Icon name="upload" size={14} />{sub.subiendo ? 'Subiendo…' : 'Subir bocetos'}</BotonArchivos>
        </span>}
      </div>
      {pg && !sub.cuadro && <div className="panel-body" style={{ paddingTop: 0 }}><AvisoSubida p={pg} /></div>}
      {/* Quién lo tiene en producción (asignado en ClickUp), con su foto: a quién preguntarle cómo viene. */}
      {deClickup && items.length > 0 && <div className="panel-body small muted" style={{ paddingTop: 0 }}>Según ClickUp: {d?.pedido ? `el pedido ${d.pedido} no tiene renglones en Finnegans` : 'este PDV no tiene pedido de Finnegans'}, así que van sin precio.</div>}
      {shown.map((x) => <Fragment key={claveEntrada(x)}>{entrada(x)}</Fragment>)}
      {entregadas.map((x) => {
        const k = claveEntrada(x);
        const abierta = abiertas.has(k);
        const it = x.k === 'item' ? x.it : x.talles[0];
        const cant = x.k === 'item' ? it.quantity : x.talles.some((t) => t.quantity != null) ? x.talles.reduce((n, t) => n + (t.quantity ?? 0), 0) : null;
        return (
          <div key={k} className={`producto-entregado${abierta ? ' abierto' : ''}`}>
            <button type="button" className="assoc-item producto-entregado-cab" aria-expanded={abierta} title={abierta ? 'Plegar' : 'Ver el detalle'}
              onClick={() => setAbiertas((v) => { const n = new Set(v); if (n.has(k)) n.delete(k); else n.add(k); return n; })}>
              <span className={`mostrar-flecha${abierta ? ' abierta' : ''}`}><Icon name="chevron" size={14} /></span>
              <span className="grow ellipsis">{x.k === 'item' ? it.name : x.nombre}{cant != null && <span className="muted"> · {qty(cant)} u.</span>}</span>
              <span className="chip-entregado"><Icon name="check" size={12} />Entregado</span>
            </button>
            {abierta && entrada(x)}
          </div>
        );
      })}
      {(d?.cotizacion_fotos?.length ?? 0) > 0 && (
        <div className="assoc-item" style={{ flexDirection: 'column', gap: 6 }}>
          <div className="small muted">{items.length ? 'Fotos de la cotización del STP que no se pudieron atribuir a un producto' : 'Fotos de la cotización del STP'}</div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {d!.cotizacion_fotos!.map((u) => (
              <a key={u} href={u} target="_blank" rel="noreferrer" className="product-img" title="Ver la foto"><img src={u} alt="" loading="lazy" onError={(e) => { (e.currentTarget.parentElement as HTMLElement).classList.add('broken'); }} /></a>
            ))}
          </div>
        </div>
      )}
      {pendientes.length > max && (
        <div className="panel-body"><MostrarOcultar abierto={all} onClick={() => setAll(!all)}>{all ? 'Ver menos' : `Ver más (${pendientes.length - max})`}</MostrarOcultar></div>
      )}
      {items.length > 0 && !deClickup && (
        <div className="assoc-item product-total">
          <span className="grow">Total{d!.tax_included ? '' : ' sin IVA'}</span>
          <b className="num">{fmtMoney(d!.total, d!.currency)}</b>
        </div>
      )}
      {!items.length && <div className="panel-body muted small">{res.loading ? <Cargando chico texto={empty} /> : empty}</div>}
      {sinProducto.length > 0 && (
        <div className="assoc-item" style={{ flexDirection: 'column', gap: 4 }}>
          <div className="small muted">Bocetos sin producto (abrilos para elegir a cuál van)</div>
          <BocetoChips lista={sinProducto} onAbrir={(b) => abrir(b)} />
        </div>
      )}
      {(bo.data?.de_negocios.length ?? 0) > 0 && (
        <div className="assoc-item" style={{ flexDirection: 'column', gap: 6 }}>
          <div className="small muted">Bocetos de negocios de esta empresa (hechos antes del pedido)</div>
          {bo.data!.de_negocios.map((b) => (
            <div key={b.id} className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <BocetoChips lista={[b]} onAbrir={(x) => abrir(x)} />
              <span className="small ellipsis grow" title={`Negocio: ${b.negocio}`}>{b.producto_nombre || b.nombre} · {b.negocio}</span>
              <Select className="input sm" style={{ width: 170 }} value="" aria-label="Usar en el producto" onChange={(e) => e.target.value && usar(b, e.target.value)}>
                <option value="">Usar para…</option>
                {productos.map((p) => <option key={p.key} value={p.key}>{p.nombre}</option>)}
              </Select>
            </div>
          ))}
        </div>
      )}
      {bo.data && !puedeSubir && items.length > 0 && <div className="panel-body small muted">Para subir bocetos falta elegir la carpeta de Drive (Configuración → Integraciones).</div>}
      {sub.cuadro}
      {npAbierto && np.data && (np.data.puede_cargar
        ? <ModalNp recordId={recordId} np={np.data} productos={productosNp} foco={npAbierto.foco} onClose={() => setNpAbierto(null)} onGuardado={() => { np.reload(); onCambio?.(); }} />
        : null)}
      {ver && <BocetoVisor key={ver.id} b={ver} esPedido productos={productos} subidos={subidos} onIr={(b) => setVer(bocetos.find((y) => y.id === b.id) ?? b)}
        onClose={() => abrir(null)} onCambio={cambio} logos={{ type: 'order', recordId, res: lg.data, onCambio: () => lg.reload() }}
        onBoceteador={puedeBocetear ? (b) => { abrir(null); setBoceteador({ repetir: `boceto:${b.id}`, entero: true, producto: b.producto ?? undefined }); } : undefined} />}
      {boceteador && <Boceteador type="order" recordId={recordId} {...boceteador} onClose={() => setBoceteador(null)} onGuardado={(b) => { setBoceteador(null); cambio(); abrir(b, [b]); }} />}
    </SoltarBocetos>
  );
}

// Un producto con talles en los productos del pedido: foto, nombre sin el talle, cantidad y precio de todos los talles, el
// desglose y el estado (el de todos o, si son distintos, cada uno). `children`: lo del producto entero (OC, notas, boceto,
// logo). «Ver talles» abre cada renglón: talle, cantidad, precio, estado y código.
function ProductoConTalles({ x, abierto, onVerTalles, qty, children }: {
  x: Extract<EntradaProducto, { k: 'grupo' }>; abierto: boolean; onVerTalles: () => void; qty: (n: number | null) => string; children: ReactNode;
}) {
  const ts = x.talles;
  const cant = ts.reduce((n, t) => n + (t.quantity ?? 0), 0);
  const subtotal = ts.every((t) => t.subtotal == null) ? null : ts.reduce((n, t) => n + (t.subtotal ?? 0), 0);
  const moneda = ts[0].currency;
  const unPrecio = ts.every((t) => t.unit_price != null && t.unit_price === ts[0].unit_price && t.discount === ts[0].discount);
  const estados = [...new Map(ts.filter((t) => t.status).map((t) => [t.status!, t])).values()];
  const asignados = [...new Map(ts.flatMap((t) => t.asignados ?? []).map((p) => [p.id, p])).values()];
  const foto = ts.find((t) => t.image_url)?.image_url;
  return (
    <div className="assoc-item product-item">
      {foto
        ? <a href={foto} target="_blank" rel="noreferrer" className="product-img" title="Ver la foto"><img src={foto} alt="" loading="lazy" onError={(e) => { (e.currentTarget.parentElement as HTMLElement).classList.add('broken'); }} /></a>
        : <span className="product-img none" aria-hidden><Icon name="order" size={18} /></span>}
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="product-name">{x.nombre}</div>
        <div className="small muted">{unPrecio
          ? <>{qty(cant)} × {fmtMoney(ts[0].unit_price!, moneda)}{ts[0].discount ? ` · ${qty(ts[0].discount)} % de descuento` : ''}</>
          : `${qty(cant)} unidades`} · {ts.length} talles</div>
        <TallesProducto talles={ts.map((t) => ({ talle: t.talle, quantity: t.quantity }))} />
        {(estados.length > 0 || asignados.length > 0) && (
          <div className="small row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
            {estados.map((t) => <EstadoClickup key={t.status} estado={t.status!} color={t.status_color} />)}
            {asignados.map((p) => <span key={p.id} className="user-inline" title={`Lo tiene ${p.nombre}`}><PersonaProd p={p} size="xs" />{p.nombre.split(' ')[0]}</span>)}
          </div>
        )}
        <div className="row" style={{ gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
          {children}
          <MostrarOcultar abierto={abierto} onClick={onVerTalles}>{abierto ? 'Ocultar talles' : 'Ver talles'}</MostrarOcultar>
        </div>
        {abierto && (
          <div className="product-talles-lista">
            {ts.map((t, i) => (
              <div key={i} className="product-talle-fila small"
                title={[`Talle ${t.talle}`, t.unit_price != null ? `${qty(t.quantity)} × ${fmtMoney(t.unit_price, t.currency)}` : null, t.code].filter(Boolean).join(' · ')}>
                <span className="prod-talle grande">{t.talle}</span>
                <span className="num">{qty(t.quantity)} u.</span>
                <span className="grow" />
                {t.status && <EstadoClickup estado={t.status} color={t.status_color} />}
                {t.subtotal != null && <span className="num muted">{fmtMoney(t.subtotal, t.currency)}</span>}
              </div>
            ))}
          </div>
        )}
      </div>
      {subtotal != null && <b className="num" style={{ whiteSpace: 'nowrap' }}>{fmtMoney(subtotal, moneda)}</b>}
    </div>
  );
}

interface FileRow { id: number; kind: string; name: string; source: string; created_at: string; ready: boolean; meta: Record<string, any>; pdf?: EstadoPdf }
// Compras de la empresa en Finnegans (las calcula el CRM cada noche): estado, última compra, cuánto compra y cuánto debe.
// Proveedor o impresor (produccion.ts): lo que tiene ahora en producción, con las fechas de ingreso y retiro.
interface ArticuloProveedor { task_id: string; nombre: string; estado: string; cantidad: number | null; npdv: string | null; cliente: string | null; record_id: number | null;
  talle?: string | null; grupo?: string | null; producto?: string | null;
  rol: 'proveedor' | 'impresor'; ingreso_proveedor: string | null; retiro_proveedor: string | null; egreso_impresor: string | null; retiro_impresor: string | null; ingreso_impresor: string | null }
function ProduccionProveedorCard({ companyId }: { companyId: number }) {
  const res = useAsync(() => http<{ articulos: ArticuloProveedor[] }>('GET', `/records/company/${companyId}/produccion`), [companyId]);
  const arts = res.data?.articulos ?? [];
  if (!arts.length) return null;
  const f = (v: string | null) => (v ? fmtDate(v) : null);
  return (
    <div className="panel assoc-card">
      <div className="panel-head"><h3>En producción <span className="muted small">({juntarTalles(arts, (a) => `${a.grupo}|${a.rol}`).length})</span></h3><Link className="btn sm ghost" to="/produccion">Ver producción</Link></div>
      {/* Una prenda en varios talles, en un renglón con sus talles (talles.ts). */}
      {juntarTalles(arts, (a) => `${a.grupo}|${a.rol}`).slice(0, 12).map((e) => {
        const a = e.k === 'uno' ? e.x : { ...e.xs[0], nombre: `${e.xs[0].producto ?? e.xs[0].nombre} (${textoTalles(e.xs)})`, cantidad: e.xs.reduce((n, x) => n + (x.cantidad ?? 0), 0),
          estado: e.xs.every((x) => x.estado === e.xs[0].estado) ? e.xs[0].estado : 'varios estados' };
        const fechas = (a.rol === 'impresor'
          ? [f(a.egreso_impresor) && `fue ${f(a.egreso_impresor)}`, f(a.retiro_impresor) && `retiro ${f(a.retiro_impresor)}`, f(a.ingreso_impresor) && `lo trae ${f(a.ingreso_impresor)}`]
          : [f(a.ingreso_proveedor) && `ingreso ${f(a.ingreso_proveedor)}`, f(a.retiro_proveedor) && `retiro ${f(a.retiro_proveedor)}`]).filter(Boolean);
        return (
          <div key={a.task_id} className="assoc-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 2 }}>
            <div className="ellipsis" title={a.nombre}>{a.nombre}</div>
            <div className="small muted ellipsis">
              {a.record_id ? <Link to={recordUrl('order', a.record_id)}>PDV {a.npdv}</Link> : `PDV ${a.npdv}`}
              {` · ${a.cliente ?? '—'} · ${a.rol === 'impresor' ? 'imprime' : 'provee'} · ${a.estado}`}{fechas.length ? ` · ${fechas.join(', ')}` : ''}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// Los números de compras (de una empresa o de su grupo), con las mismas claves (clientes.ts, PROPS_COMPRAS).
function FilasCompras({ p }: { p: Record<string, unknown> }) {
  const fila = (label: string, value: React.ReactNode, hint?: string) => (value == null || value === '' || value === false ? null
    : <div className="compras-row" title={hint}><span className="muted">{label}</span><span>{value}</span></div>);
  const usd = (v: unknown) => (v == null || v === '' ? null : fmtMoney(v, 'USD'));
  return <>
    {/* Igual que en la lista de Empresas: los días primero y la fecha abreviada (lib.tsx, fmtHaceDias). */}
    {fila('Última compra', !!p.fecha_ultima_compra && `${fmtHaceDias(p.fecha_ultima_compra, true)} · ${fmtFechaCorta(p.fecha_ultima_compra)}`, p.fecha_ultima_compra ? fmtDate(p.fecha_ultima_compra) : undefined)}
    {fila('Compra cada', p.cada_cuanto_compra != null && `${p.cada_cuanto_compra} días`, 'Mediana de los días entre una compra y la siguiente')}
    {fila('Últimos 12 meses', usd(p.compra_12m_usd), 'Neto sin IVA, al dólar MEP del día de cada compra')}
    {fila('Compra histórica', usd(p.compra_historica_usd), p.fecha_primera_compra ? `Desde ${fmtDate(p.fecha_primera_compra)}` : undefined)}
    {fila('Ticket promedio', usd(p.ticket_promedio_usd))}
    {fila('Compras', p.cantidad_de_compras as ReactNode)}
    {fila('Saldo pendiente', p.saldo_pendiente != null && fmtMoney(p.saldo_pendiente), 'Con IVA, en cuenta corriente de Finnegans')}
    {Number(p.saldo_vencido) > 0 && <div className="compras-row bad"><span>Vencido</span><span>{fmtMoney(p.saldo_vencido)}</span></div>}
    {fila('Vendedora', p.vendedora_finnegans as ReactNode)}
    {fila('Unidad', p.unidad_finnegans as ReactNode)}
  </>;
}

// Compras de la empresa. En un grupo que se mide junto (grupos.ts): arriba el estado y los números del grupo, abajo los de
// esta empresa sola (todas sus razones sociales).
function ComprasCard({ record, grupo }: { record: CrmRecord; grupo: GrupoVista | null }) {
  const p = record.props;
  const propias = !!p.estado_propio || p.fecha_ultima_compra != null || p.saldo_pendiente != null;
  if (!grupo && !p.estado_cliente && p.saldo_pendiente == null) return null;
  if (!grupo) return (
    <div className="panel">
      <div className="panel-head"><h3>Compras</h3>{!!p.estado_cliente && <EstadoCliente value={String(p.estado_cliente)} />}</div>
      <div className="panel-body compras"><FilasCompras p={p} /></div>
    </div>
  );
  const otras = grupo.empresas.filter((e) => e.id !== record.id);
  const estadoGrupo = (grupo.compras?.estado_cliente as string | undefined) ?? (p.estado_cliente as string | undefined);
  return (
    <div className="panel">
      <div className="panel-head"><h3>Compras · grupo {grupo.nombre}</h3>{!!estadoGrupo && <EstadoCliente value={estadoGrupo} />}</div>
      <div className="panel-body compras">
        <div className="small muted" style={{ marginBottom: 6 }}>Se mide junto con {otras.map((e, i) => <Fragment key={e.id}>{i ? ', ' : ''}<Link to={recordUrl('company', e.id)}>{e.name}</Link></Fragment>)}.</div>
        {grupo.compras ? <FilasCompras p={grupo.compras} /> : <div className="small muted">Los números del grupo se calculan con las compras de Finnegans de cada mañana.</div>}
        <div className="compras-sub">
          <div className="compras-row"><b>Esta empresa sola</b>{!!p.estado_propio && <EstadoCliente value={String(p.estado_propio)} />}</div>
          {propias ? <FilasCompras p={p} /> : <div className="small muted">Sin compras propias en Finnegans.</div>}
        </div>
      </div>
    </div>
  );
}

// En la vista previa: la tarjeta Compras trae sola el grupo de la empresa.
function ComprasConGrupo({ record }: { record: CrmRecord }) {
  const g = useAsync(() => http<VistaGrupo>('GET', `/grupos/empresa/${record.id}`), [record.id, record.updated_at], `/grupos/empresa/${record.id}`);
  return <ComprasCard record={record} grupo={g.data?.grupo ?? null} />;
}

// Datos para facturar: lo que administración necesita (CUIT válido, razón social) y lo que conviene saber antes.
function FacturarCard({ record }: { record: CrmRecord }) {
  const c = useAsync(() => http<{ empresa: { id: number; name: string } | null; faltan: string[]; avisos: string[]; listo: string[] }>('GET', `/records/deal/${record.id}/facturar`),
    [record.id, record.updated_at]);
  if (!c.data) return null;
  const { faltan, avisos, listo } = c.data;
  return (
    <div className="panel">
      <div className="panel-head"><h3>Datos para facturar</h3>{!faltan.length && <span className="tag ok">Completos</span>}</div>
      <div className="panel-body facturar">
        {faltan.map((f) => <div key={f} className="fact-row bad">✗ {f}</div>)}
        {avisos.map((a) => <div key={a} className="fact-row warn">! {a}</div>)}
        {listo.map((l) => <div key={l} className="fact-row ok">✓ {l}</div>)}
      </div>
    </div>
  );
}

// Un referido como lo devuelve /records/:type/:id/referidos (referidos.ts).
interface ReferidoVista {
  id: number | null; fecha: string; origen: string; cargado_por: string | null; nota: string | null; pdvs: string[];
  referidor: { nombre: string; empresa: { id: number; name: string } | null; contacto: { id: number; name: string } | null };
  contacto: { id: number; name: string } | null; empresa: { id: number; name: string } | null;
  negocio: { id: number; name: string; etapa: string | null; abierto: boolean; ganado: boolean; monto: number | null } | null;
  owner_id: number | null;
}
function EstadoNegocio({ n }: { n: ReferidoVista['negocio'] }) {
  if (!n) return <span className="tag">Sin negocio</span>;
  return <span className={`tag ${n.ganado ? 'ok' : n.abierto ? 'info' : 'bad'}`}>{n.ganado ? 'Ganado' : n.abierto ? n.etapa ?? 'En curso' : 'Perdido'}</span>;
}

function QuienRecomendo({ r }: { r: ReferidoVista }) {
  const { empresa, contacto, nombre } = r.referidor;
  const pdv = r.pdvs.length ? <span className="small muted"> · PDV {r.pdvs.join(', ')}</span> : null;
  if (empresa) return <><Link to={recordUrl('company', empresa.id)}>{empresa.name}</Link>{contacto && <span className="small muted"> · <Link to={recordUrl('contact', contacto.id)}>{contacto.name}</Link></span>}{pdv}</>;
  if (contacto) return <><Link to={recordUrl('contact', contacto.id)}>{contacto.name}</Link>{pdv}</>;
  return nombre ? <><span>{nombre}</span>{pdv}</> : <span className="muted">Sin dato</span>;
}

// Referidos (referidos.ts): en un cliente, a quién nos recomendó y «Nos recomendó a…» para cargarlo; en el contacto o el
// negocio de un referido, quién lo recomendó.
function ReferidosCard({ type, record, onChange }: { type: ObjectType; record: CrmRecord; onChange: () => void }) {
  const { meta } = useMeta();
  const toast = useToast();
  const res = useAsync(() => http<{ recomendo: ReferidoVista[]; lo_recomendo: ReferidoVista[] }>('GET', `/records/${type}/${record.id}/referidos`), [type, record.id]);
  const [form, setForm] = useState<{ nombre: string; empresa: string; contacto: string; nota: string } | null>(null);
  const [guardando, setGuardando] = useState(false);
  if (esOperaciones(meta.me) || !res.data) return null;
  const { recomendo, lo_recomendo: lo } = res.data;
  const cliente = type !== 'deal' && marcasDe(record.props).includes('cliente');
  if (!lo.length && !(cliente)) return null;
  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setGuardando(true);
    try {
      const r = await http<{ contacto: { name: string } | null }>('POST', '/referidos', { referidor_id: record.id, ...form });
      toast(`Listo: ${r.contacto?.name ?? 'el referido'} quedó con su negocio en Lead y la tarea de contactarlo.`);
      setForm(null); res.reload(); onChange();
    } catch (err) { toast((err as Error).message, true); } finally { setGuardando(false); }
  };
  const campo = (k: 'nombre' | 'empresa' | 'contacto' | 'nota', label: string, extra: Record<string, unknown> = {}) => (
    <label className="stack" style={{ gap: 2 }}><span className="small muted">{label}</span>
      <input className="input" value={form![k]} onChange={(e) => setForm({ ...form!, [k]: e.target.value })} {...extra} /></label>
  );
  return (
    <div className="panel assoc-card">
      <div className="panel-head"><h3>Referidos {recomendo.length > 0 && <span className="muted small">({recomendo.length})</span>}</h3>
        {cliente && !form && <button className="btn ghost sm agregar" onClick={() => setForm({ nombre: '', empresa: '', contacto: '', nota: '' })}><Icon name="plus" size={14} />Nos recomendó a…</button>}</div>
      {lo.map((r) => (
        <div key={`lo-${r.id ?? r.negocio?.id}`} className="panel-body small">
          <span className="muted">Lo recomendó </span><QuienRecomendo r={r} />{type !== 'deal' && r.negocio && <> · <Link to={recordUrl('deal', r.negocio.id)}>negocio</Link> <EstadoNegocio n={r.negocio} /></>}
        </div>
      ))}
      {form && (
        <form className="panel-body stack" onSubmit={guardar} onKeyDown={alEsc(() => setForm(null))}>
          {campo('nombre', 'Nombre', { maxLength: 100, autoFocus: true })}
          {campo('empresa', 'Empresa', { maxLength: 100 })}
          {campo('contacto', 'Teléfono o mail', { maxLength: 160, required: true, placeholder: '11 5555 1234 o nombre@empresa.com' })}
          {campo('nota', 'Nota (opcional)', { maxLength: 600, placeholder: 'Qué necesita, de dónde lo conoce…' })}
          <div className="small muted">Creamos el contacto, un negocio en Lead a tu nombre y la tarea de contactarlo mañana.</div>
          <div className="row" style={{ gap: 6 }}>
            <button className="btn sm" type="button" onClick={() => setForm(null)}>Cancelar</button>
            <button className="btn primary sm" type="submit" disabled={guardando || !(form.nombre.trim() || form.empresa.trim()) || !form.contacto.trim()}>{guardando ? 'Guardando…' : 'Guardar referido'}</button>
          </div>
        </form>
      )}
      {recomendo.map((r) => (
        <div key={`r-${r.id ?? r.negocio?.id}`} className="assoc-item">
          <div className="grow" style={{ minWidth: 0 }}>
            {r.contacto ? <Link to={recordUrl('contact', r.contacto.id)} className="ellipsis" style={{ display: 'block' }}>{r.contacto.name}</Link> : <span>{r.negocio?.name}</span>}
            <div className="small muted ellipsis">{[r.empresa?.name, fmtDate(r.fecha)].filter(Boolean).join(' · ')}</div>
          </div>
          {r.negocio ? <Link to={recordUrl('deal', r.negocio.id)} title={r.negocio.name}><EstadoNegocio n={r.negocio} /></Link> : <EstadoNegocio n={null} />}
        </div>
      ))}
      {cliente && !recomendo.length && !form && <div className="panel-body muted small">Si te pasa un contacto, cargalo acá: queda quién lo recomendó, el negocio en Lead y la tarea de contactarlo.</div>}
    </div>
  );
}

function FilesCard({ recordId }: { recordId: number }) {
  const files = useAsync(() => http<FileRow[]>('GET', `/records/order/${recordId}/files`), [recordId]);
  // Los remitos van en su propia tarjeta (Entrega y remitos), con lo que se leyó de cada uno.
  const list = (files.data ?? []).filter((f) => f.kind !== 'remito');
  const label = (f: FileRow) => (f.kind === 'factura' ? 'Factura' : 'Archivo');
  return (
    <div className="panel assoc-card">
      <div className="panel-head"><h3>Factura <span className="muted small">({list.length})</span></h3></div>
      {list.map((f) => (
        <div key={f.id} className="assoc-item">
          <span className={`tag ${f.kind === 'factura' ? 'info' : 'ok'}`}>{label(f)}</span>
          <div className="grow" style={{ minWidth: 0 }}>
            <div className="ellipsis">{f.kind === 'factura' ? f.meta.numero ?? f.name : f.name}</div>
            <div className="small muted ellipsis">
              {f.kind === 'factura'
                ? [f.meta.fecha && fmtDate(f.meta.fecha), f.meta.total != null && fmtMoney(f.meta.total), f.meta.cae && `CAE ${f.meta.cae}`].filter(Boolean).join(' · ')
                : `ClickUp · ${fmtDate(f.meta.date ?? f.created_at)}`}
            </div>
            {/* En su propio renglón: al lado del número no entra en la columna de la ficha ni en el celular. */}
            {!f.ready && f.pdf?.estado === 'no_llego' && <FaltaPdf recordId={recordId} fileId={f.id} pdf={f.pdf} onPedido={files.reload} />}
          </div>
          {f.ready ? <a className="btn sm" href={`/api/files/${f.id}`} target="_blank" rel="noreferrer">Ver</a>
            : f.pdf?.estado !== 'no_llego' && <FaltaPdf recordId={recordId} fileId={f.id} pdf={f.pdf} onPedido={files.reload} />}
        </div>
      ))}
      {!list.length && <div className="panel-body muted small">{files.loading ? <Cargando chico /> : 'Cuando Finnegans tenga la factura con CAE, aparece acá sola. Para pedirla, el botón «Facturar» está arriba, en el recuadro Facturación.'}</div>}
    </div>
  );
}

// ---------- Empresas del grupo (grupos.ts, docs/GRUPOS.md) ----------
// Cada empresa relacionada es «Mismo grupo · se mide junto» (estado y compras juntos, cada una con su ficha) o «Relacionada ·
// se mide aparte» (solo el vínculo). El grupo tiene un nombre principal, que se elige y es el que se muestra.
interface GrupoVista { id: number; nombre: string; compras: Record<string, unknown> | null; compras_at: string | null; empresas: Array<{ id: number; name: string }> }
interface VistaGrupo {
  grupo: GrupoVista | null;
  relacionadas: Array<{ id: number; name: string; domain: string | null; modo: 'junto' | 'aparte'; directa: boolean; estado_propio: string | null }>;
}
const MODOS = { junto: 'Mismo grupo · se mide junto', aparte: 'Relacionada · se mide aparte' } as const;

function GrupoCard({ record, vista, onChange, onPeek }: { record: CrmRecord; vista: VistaGrupo | null; onChange: () => void; onPeek?: (t: ObjectType, id: number) => void }) {
  const toast = useToast();
  const [agregar, setAgregar] = useState<'' | 'junto' | 'aparte'>('');
  const [nombre, setNombre] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const items = vista?.relacionadas ?? [];
  const grupo = vista?.grupo ?? null;
  const shown = all ? items : items.slice(0, 6);
  const cambiar = async (con: number, modo: 'junto' | 'aparte') => {
    try { await http('PUT', `/grupos/empresa/${record.id}`, { con, modo }); toast(modo === 'junto' ? 'Quedaron en el mismo grupo: se miden juntas' : 'Quedaron relacionadas: cada una se mide aparte'); setAgregar(''); onChange(); }
    catch (e) { toast((e as Error).message, true); }
  };
  const guardarNombre = async () => {
    if (!grupo || nombre == null) return;
    const n = nombre.trim();
    if (!n || n === grupo.nombre) { setNombre(null); return; }
    try { await http('PATCH', `/grupos/${grupo.id}`, { nombre: n }); toast(`El grupo se llama «${n}»`); setNombre(null); onChange(); }
    catch (e) { toast((e as Error).message, true); }
  };
  return (
    <div className="panel assoc-card">
      <div className="panel-head"><h3>Empresas del grupo <span className="muted small">({items.length})</span></h3>
        <button className="btn ghost sm agregar" onClick={() => setAgregar(agregar ? '' : 'junto')}><Icon name="plus" size={14} />Agregar</button></div>
      {grupo && (
        <div className="panel-body grupo-nombre">
          {nombre == null ? <>
            <div className="row" style={{ gap: 6, alignItems: 'baseline' }}>
              <span className="muted small">Grupo</span><b className="grow ellipsis" title="Nombre principal del grupo: es el que se muestra">{grupo.nombre}</b>
              <button className="btn ghost sm" onClick={() => setNombre(grupo.nombre)} title="Elegir el nombre principal del grupo">Cambiar nombre</button>
            </div>
            <div className="small muted">Se miden juntas {grupo.empresas.length} empresas: el estado del cliente es el del grupo.</div>
          </> : (
            <form className="stack" onSubmit={(e) => { e.preventDefault(); guardarNombre(); }} onKeyDown={alEsc(() => setNombre(null))}>
              <label className="field">Nombre principal del grupo
                <input className="input sm" autoFocus value={nombre} maxLength={120} onChange={(e) => setNombre(e.target.value)} /></label>
              <div className="row wrap" style={{ gap: 4 }}>
                {grupo.empresas.filter((e) => e.name !== nombre).map((e) => <button key={e.id} type="button" className="chip sm" onClick={() => setNombre(e.name)} title="Usar este nombre">{e.name}</button>)}
              </div>
              <div className="row" style={{ gap: 6 }}><button className="btn sm" type="button" onClick={() => setNombre(null)}>Cancelar</button><button className="btn sm primary" type="submit" disabled={!nombre.trim()}>Guardar</button></div>
            </form>
          )}
        </div>
      )}
      {agregar && (
        <div className="panel-body stack" onKeyDown={alEsc(() => setAgregar(''))}>
          <div className="seg" role="group" aria-label="Cómo se relacionan" style={{ alignSelf: 'flex-start' }}>
            {(['junto', 'aparte'] as const).map((m) => <button key={m} type="button" className={agregar === m ? 'on' : ''} aria-pressed={agregar === m} onClick={() => setAgregar(m)}>{MODOS[m]}</button>)}
          </div>
          <div className="small muted">{agregar === 'junto' ? 'Cada una mantiene su ficha, pero el estado del cliente y las compras se calculan con las de todas.' : 'Quedan vinculadas y cada una se mide con sus propias compras.'}</div>
          <RecordPicker type="company" exclude={[record.id, ...items.map((i) => i.id)]} onPick={(r) => cambiar(r.id, agregar)} />
        </div>
      )}
      {shown.map((r) => (
        <div key={r.id} className="assoc-item con-modo">
          <Avatar name={r.name} type="company" domain={r.domain ?? undefined} />
          <div className="grow" style={{ minWidth: 0 }}>
            <Link to={recordUrl('company', r.id)} className="ellipsis" style={{ display: 'block' }}>{r.name}</Link>
            <div className="small muted ellipsis">{[r.domain, !r.directa ? 'por otra empresa del grupo' : null].filter(Boolean).join(' · ')}</div>
          </div>
          <div className="x row">
            {onPeek && <button className="btn ghost sm" title="Vista previa" aria-label={`Vista previa de ${r.name}`} onClick={() => onPeek('company', r.id)}>Ver</button>}
            {r.directa && <button className="btn ghost sm danger" title="Quitar la relación" onClick={async () => {
              if (!confirm(`¿Quitar la relación con «${r.name}»?${r.modo === 'junto' ? ' También sale del grupo.' : ''}`)) return;
              try { await http('DELETE', `/grupos/empresa/${record.id}`, { con: r.id }); onChange(); } catch (e) { toast((e as Error).message, true); }
            }}>Quitar</button>}
          </div>
          {/* Cómo se relaciona, a todo el ancho (al lado del nombre no entra). */}
          <div className="assoc-modo">
            <Select className="input sm" value={r.modo} aria-label={`Cómo se relaciona ${r.name}`} style={{ width: '100%' }}
              onChange={(e) => cambiar(r.id, e.target.value as 'junto' | 'aparte')}>
              <option value="junto">{MODOS.junto}</option>
              <option value="aparte">{MODOS.aparte}</option>
            </Select>
          </div>
        </div>
      ))}
      {!items.length && !agregar && <div className="panel-body muted small">Sin empresas relacionadas. Con «+ Agregar» elegís si se miden juntas (mismo grupo) o aparte.</div>}
      {items.length > 6 && <div className="panel-body"><MostrarOcultar abierto={all} onClick={() => setAll(!all)}>{all ? 'Ver menos' : `Ver las ${items.length}`}</MostrarOcultar></div>}
    </div>
  );
}

function AssocCard({ type, record, toType, items, onChange, onPeek, grupo }: {
  type: ObjectType; record: CrmRecord; toType: ObjectType; items: Array<CrmRecord & { primary: boolean; label: string | null }>; onChange: () => void; onPeek?: (t: ObjectType, id: number) => void;
  grupo?: GrupoVista | null;   // empresa en un grupo: negocios y pedidos de esta empresa o de todo el grupo
}) {
  const [delGrupo, setDelGrupo] = useState(false);
  if (grupo && delGrupo) return <DelGrupoCard companyId={record.id} toType={toType as 'deal' | 'order'} grupo={grupo} onEsta={() => setDelGrupo(false)} onPeek={onPeek} />;
  return <AssocCardEsta type={type} record={record} toType={toType} items={items} onChange={onChange} onPeek={onPeek}
    pestanas={grupo ? <PestanasGrupo grupo={grupo} delGrupo={false} onCambiar={setDelGrupo} /> : null} />;
}

function PestanasGrupo({ grupo, delGrupo, onCambiar }: { grupo: GrupoVista; delGrupo: boolean; onCambiar: (v: boolean) => void }) {
  return (
    <div className="seg seg-tarjeta" role="group" aria-label="De esta empresa o de todo el grupo">
      <button type="button" className={!delGrupo ? 'on' : ''} aria-pressed={!delGrupo} onClick={() => onCambiar(false)}>Esta empresa</button>
      <button type="button" className={delGrupo ? 'on' : ''} aria-pressed={delGrupo} onClick={() => onCambiar(true)}
        title={`Del grupo ${grupo.nombre}: ${grupo.empresas.map((e) => e.name).join(' + ')}`}><span className="ellipsis">Del grupo {grupo.nombre}</span></button>
    </div>
  );
}

// «Del grupo»: los negocios o pedidos de todas las empresas del grupo, con de qué empresa es cada uno (solo para ver).
function DelGrupoCard({ companyId, toType, grupo, onEsta, onPeek }: { companyId: number; toType: 'deal' | 'order'; grupo: GrupoVista; onEsta: () => void; onPeek?: (t: ObjectType, id: number) => void }) {
  const { meta } = useMeta();
  const [all, setAll] = useState(false);
  const res = useAsync(() => http<Array<CrmRecord & { empresa: { id: number; name: string } }>>('GET', `/grupos/empresa/${companyId}/registros?tipo=${toType}`), [companyId, toType]);
  const items = res.data ?? [];
  const shown = all ? items : items.slice(0, 5);
  return (
    <div className="panel assoc-card">
      <div className="panel-head"><h3>{OBJECTS[toType].plural} <span className="muted small">({res.data ? items.length : '…'})</span></h3></div>
      <PestanasGrupo grupo={grupo} delGrupo onCambiar={(v) => { if (!v) onEsta(); }} />
      {shown.map((r) => (
        <div key={r.id} className="assoc-item">
          <Avatar name={r.name} type={toType} />
          <div className="grow" style={{ minWidth: 0 }}>
            <Link to={recordUrl(toType, r.id)} className="ellipsis" style={{ display: 'block' }}>{r.name}</Link>
            <div className="small muted ellipsis">
              {[r.empresa.id !== companyId ? r.empresa.name : 'Esta empresa',
                toType === 'deal' ? fmtMoney(r.props.amount, r.props.deal_currency_code) : r.props.pdv_finnegans,
                toType === 'deal' ? stageOf(meta, r.props.dealstage)?.stage.label : null].filter(Boolean).join(' · ')}
            </div>
          </div>
          {onPeek && <div className="x row"><button className="btn ghost sm" title="Vista previa" aria-label={`Vista previa de ${r.name}`} onClick={() => onPeek(toType, r.id)}>Ver</button></div>}
        </div>
      ))}
      {res.data && !items.length && <div className="panel-body muted small">Ninguna empresa del grupo tiene {OBJECTS[toType].plural.toLowerCase()}.</div>}
      {items.length > 5 && <div className="panel-body"><MostrarOcultar abierto={all} onClick={() => setAll(!all)}>{all ? 'Ver menos' : `Ver los ${items.length}`}</MostrarOcultar></div>}
    </div>
  );
}

function AssocCardEsta({ type, record, toType, items, onChange, onPeek, pestanas }: {
  type: ObjectType; record: CrmRecord; toType: ObjectType; items: Array<CrmRecord & { primary: boolean; label: string | null }>; onChange: () => void; onPeek?: (t: ObjectType, id: number) => void;
  pestanas: ReactNode;
}) {
  const { meta } = useMeta();
  const toast = useToast();
  const [mode, setMode] = useState<'' | 'pick' | 'create'>('');
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, 5);
  const title = toType === type ? 'Empresas relacionadas' : OBJECTS[toType].plural;
  // Un pedido va en un solo negocio (el servidor tampoco deja un segundo): con uno ya no se ofrece «Agregar».
  const pedidoNegocio = type === 'order' && toType === 'deal';
  const lleno = pedidoNegocio && items.length >= 1;
  const add = async (r: CrmRecord) => {
    try { await http('POST', '/associations', { from_id: record.id, to_id: r.id }); toast('Asociado'); setMode(''); onChange(); }
    catch (e) { toast((e as Error).message, true); }
  };
  return (
    <div className="panel assoc-card">
      <div className="panel-head"><h3>{title} <span className="muted small">({items.length})</span></h3>
        {!lleno && <button className="btn ghost sm agregar" onClick={() => setMode(mode ? '' : 'pick')}><Icon name="plus" size={14} />Agregar</button>}</div>
      {pestanas}
      {mode === 'pick' && (
        <div className="panel-body stack" onKeyDown={alEsc(() => setMode(''))}>
          <RecordPicker type={toType} exclude={[record.id, ...items.map((i) => i.id)]} onPick={add} />
          {/* Un pedido nuevo no se crea acá: vienen de Finnegans (pedidosAMano.ts); se asocia uno que ya entró. */}
          {toType === 'order' && !meta.crea_pedidos
            ? <span className="muted small">{SIN_CREAR_PEDIDOS}</span>
            : <button className="btn sm" onClick={() => setMode('create')}>Crear {OBJECTS[toType].single.toLowerCase()} {toType === 'company' ? 'nueva' : 'nuevo'}</button>}
        </div>
      )}
      {mode === 'create' && <CreateRecord type={toType} associateWith={record} onClose={() => setMode('')} onCreated={() => onChange()} />}
      {shown.map((r) => (
        <div key={r.id} className="assoc-item">
          <Avatar name={r.name} type={toType} domain={r.props.domain} email={r.props.email} />
          <div className="grow" style={{ minWidth: 0 }}>
            <Link to={recordUrl(toType, r.id)} className="ellipsis" style={{ display: 'block' }}>{r.name}</Link>
            <div className="small muted ellipsis">
              {toType === 'deal' ? [fmtMoney(r.props.amount, r.props.deal_currency_code), stageOf(meta, r.props.dealstage)?.stage.label].filter(Boolean).join(' · ')
                : toType === 'contact' ? [r.props.jobtitle, r.props.email || r.props.mobilephone || r.props.phone].filter(Boolean).join(' · ')
                  : toType === 'company' ? r.props.domain : r.props.pdv_finnegans}
            </div>
            {r.primary && toType === 'company' && <span className="tag info">Principal</span>}
          </div>
          <div className="x row">
            {onPeek && <button className="btn ghost sm" title="Vista previa" aria-label={`Vista previa de ${r.name}`} onClick={() => onPeek(toType, r.id)}>Ver</button>}
            {toType === 'company' && !r.primary && type !== 'company' && (
              <button className="btn ghost sm" title="Marcar como principal" onClick={async () => { await http('POST', '/associations', { from_id: record.id, to_id: r.id, primary: true }); onChange(); }}>★</button>
            )}
            <button className="btn ghost sm danger" title="Quitar la asociación" onClick={async () => {
              if (!confirm(`¿Quitar la asociación con «${r.name}»?`)) return;
              await http('DELETE', '/associations', { from_id: record.id, to_id: r.id }); onChange();
            }}>Quitar</button>
          </div>
        </div>
      ))}
      {!items.length && mode === '' && (pedidoNegocio
        ? <div className="panel-body small warn-text">Sin negocio asociado: asocialo para que el monto del negocio siga al total de este pedido.</div>
        : <div className="panel-body muted small">Nada asociado todavía.</div>)}
      {items.length > 5 && <div className="panel-body"><MostrarOcultar abierto={all} onClick={() => setAll(!all)}>{all ? 'Ver menos' : `Ver los ${items.length}`}</MostrarOcultar></div>}
    </div>
  );
}

// Vista previa en un panel lateral, como al hacer clic en una tarjeta del tablero de HubSpot: lo principal del
// registro, las acciones rápidas, «Acerca de» editable, con quién está asociado y la última actividad.
// `arriba`: lo que la pantalla que abre la vista previa quiere mostrar primero (el cronograma: el despacho de la tarjeta).
export function RecordPreview({ type, id, compose, onClose, onChange, arriba }: { type: ObjectType; id: number; compose?: Activity['type']; onClose: () => void; onChange?: () => void; arriba?: ReactNode }) {
  // Desde la vista previa se puede abrir la de un asociado (contacto, empresa…) y volver, como en HubSpot.
  const [stack, setStack] = useState<Array<{ type: ObjectType; id: number }>>([]);
  const cur = stack[stack.length - 1] ?? { type, id };
  return (
    <PreviewBody key={`${cur.type}-${cur.id}`} type={cur.type} id={cur.id} compose={stack.length ? undefined : compose} onClose={onClose} onChange={onChange} arriba={stack.length ? undefined : arriba}
      onBack={stack.length ? () => setStack((s) => s.slice(0, -1)) : undefined} onPeek={(t, i) => setStack((s) => [...s, { type: t, id: i }])} />
  );
}

function PreviewBody({ type, id, compose: composeIn, onClose, onChange, onBack, onPeek, arriba }: {
  type: ObjectType; id: number; compose?: Activity['type']; onClose: () => void; onChange?: () => void; onBack?: () => void; onPeek: (t: ObjectType, id: number) => void; arriba?: ReactNode;
}) {
  const { meta } = useMeta();
  const navigate = useNavigate();
  const [ask, setAsk] = useState<{ stage: Stage; missing: string[] } | null>(null);
  const toast = useToast();
  const data = useAsync(() => http<Loaded>('GET', `/records/${type}/${id}`), [type, id]);
  const tl = useAsync(() => http<{ activities: Activity[]; campanas?: CampanaEnActividad[] }>('GET', `/records/${type}/${id}/timeline${qs({ limit: 5 })}`), [type, id]);
  const [compose, setCompose] = useState<Activity['type'] | null>(composeIn ?? null);
  const [hist, setHist] = useState<string | null>(null);
  // La conversación del pedido (o negocio), a la izquierda de la vista previa. Queda abierta o cerrada como la dejó cada uno;
  // en pantallas angostas arranca cerrada y se abre encima.
  const conChat = type === 'order' || type === 'deal';
  const [chat, setChatState] = useState(() => {
    try { const v = localStorage.getItem('crm:preview-chat'); return v ? v === '1' : window.innerWidth >= 1100; } catch { return true; }
  });
  const setChat = (v: boolean) => { setChatState(v); try { localStorage.setItem('crm:preview-chat', v ? '1' : '0'); } catch { /* sin memoria */ } };
  const sinLeer = useNoLeidosDe(id);
  const facturaPendiente = useFacturaPendiente(type === 'order' ? id : null, data.data?.record?.props.factura_numero);
  const record = data.data?.record;
  const associations = data.data?.associations;
  const changed = () => { data.reload(); tl.reload(); onChange?.(); };
  const save = async (name: string, value: unknown) => {
    try {
      await http('PATCH', `/records/${type}/${id}`, { props: { [name]: value } });
      toast('Guardado');
      changed();
      if (record) siFestejaPedido(type, name, record.props[name], value, record);
    } catch (e) {
      if ((e as { data?: { cancelado?: boolean } }).data?.cancelado) { toast((e as Error).message); changed(); return; }
      toast((e as Error).message, true); throw e;
    }
  };
  const pipeKeys = type === 'deal' ? meta.pipelines.find((p) => p.id === record?.props.pipeline)?.config.key_props : undefined;
  const keyProps = ((pipeKeys?.length ? pipeKeys : keyPropsFor(meta, type)).map((n) => propOf(meta, type, n)).filter(Boolean) as Property[])
    .filter((p) => !(type === 'deal' && ['amount', 'closedate', 'pipeline', 'dealstage', 'link_a_darwin'].includes(p.name)) && !(type === 'order' && ['hs_total_price', 'pdv_finnegans', 'hs_pipeline_stage'].includes(p.name)));
  // Cambiar la etapa desde la vista previa; si la etapa pide datos (motivo de pérdida…), se piden antes.
  const moveTo = async (stageId: string, extra: Record<string, unknown> = {}) => {
    const st = stageOf(meta, stageId)?.stage;
    if (!record || !st || stageId === record.props.dealstage) return;
    const missing = missingFor(st, { ...record.props, ...extra }, extra);
    if (missing.length) { setAsk({ stage: st, missing }); return; }
    try {
      await http('PATCH', `/records/deal/${id}`, { props: { dealstage: stageId, ...extra } });
      toast(`Pasó a ${st.label}`);
      changed();
      siGano(stageOf(meta, record.props.dealstage)?.stage, st, record, extra);
    } catch (e) {
      const m = (e as Error & { data?: { missing?: string[] } }).data?.missing;
      if (m?.length) setAsk({ stage: st, missing: m }); else toast((e as Error).message, true);
    }
  };
  const clone = async () => {
    try {
      const r = await http<CrmRecord>('POST', `/records/${type}/${id}/clone`);
      toast('Negocio clonado');
      onChange?.();
      navigate(recordUrl(type, r.id));
    } catch (e) { toast((e as Error).message, true); }
  };
  const next = record?.props.notes_next_activity_date;
  const comprador = record && ([record.props.hs_billing_address_firstname, record.props.hs_billing_address_lastname].filter(Boolean).join(' ') || associations?.contact?.[0]?.name || '');
  const summary: Array<[string, ReactNode]> = !record ? [] : type === 'deal' ? [
    ['Valor', <ValorEditable key="valor" record={record} onSaved={changed} />],
    ['Fecha de cierre', record.props.closedate ? fmtDate(record.props.closedate) : '—'],
    ['Pipeline', meta.pipelines.find((p) => p.id === record.props.pipeline)?.label ?? '—'],
    ['Etapa', <StageSelect key="st" value={record.props.dealstage} pipelineId={record.props.pipeline} onChange={(v) => moveTo(v)} />],
    ['Próxima actividad', next ? fmtDate(next) : <span className="warn-text">Sin próximas actividades</span>],
  ] : type === 'company' ? [
    ['Dominio', record.props.domain || '—'],
    ['Propietario', <UserChip key="owner" id={record.props.owner_id} empty="—" />],
  ] : type === 'contact' ? [
    ['Email', record.props.email || '—'],
    ['Celular', record.props.mobilephone || record.props.phone ? <WhatsAppLink key="cel" phone={record.props.mobilephone || record.props.phone} /> : '—'],
    ['Propietario', <UserChip key="owner" id={record.props.owner_id} empty="—" />],
  ] : [
    ['Total sin IVA', <b key="total" className="num">{fmtMoney(record.props.hs_total_price, record.props.hs_currency_code) || '—'}</b>],
    entregaPedido(record.props),
    // Quién lo tiene en producción (asignados en ClickUp), como en la tarjeta del tablero y en la ficha.
    ...(data.data?.produccion ? [['Producción', <QuienProduce key="prod" {...data.data.produccion} />] as [string, ReactNode]] : []),
    // «Evento» va como marca al lado de la etapa y el pedido normal no lleva nada; cualquier otro tipo, acá.
    ...(record.props.tipo_de_pedido && !['EVENTO', 'PEDIDO NORMAL'].includes(record.props.tipo_de_pedido) ? [['Tipo', record.props.tipo_de_pedido] as [string, ReactNode]] : []),
    ...(comprador ? [['Comprador', comprador] as [string, ReactNode]] : []),
    // El número ya está en el título: acá queda solo el acceso a Finnegans, si lo tiene.
    ...(safeUrl(record.props.url_pdv_finnegans) ? [['Finnegans', <a key="pdv" href={safeUrl(record.props.url_pdv_finnegans)} target="_blank" rel="noreferrer">Abrir el PDV {record.props.pdv_finnegans || ''}</a>] as [string, ReactNode]] : []),
  ];
  return (
    <Drawer clear title={`Vista previa · ${OBJECTS[type].single}`} onClose={onClose}
      aside={conChat && chat ? <ConversacionPanel type={type} recordId={id} onClose={() => setChat(false)} /> : undefined}
      actions={conChat && !chat ? <button className="btn sm conv-abrir" onClick={() => setChat(true)} title="Abrir la conversación del equipo sobre este registro">
        <Icon name="chat" size={14} />Conversación{sinLeer ? <span className={`count${sinLeer.menciones ? ' mencion' : ''}`}>{sinLeer.no_leidos}</span> : null}</button> : undefined}
      footer={<>
        {onBack && <button className="btn" onClick={onBack}>← Volver</button>}
        {type === 'deal' && meta.me.role !== 'viewer' && <button className="btn" onClick={clone} title="Crea una copia con los mismos datos y asociaciones">Clonar</button>}
        <Link className="btn primary" style={{ flex: 1, justifyContent: 'center' }} to={recordUrl(type, id)}>Ver registro</Link>
      </>}>
      {!record ? (data.error ? <div className="muted">{data.error}</div> : <Cargando />) : <>
        <div className="row" style={{ alignItems: 'flex-start' }}>
          <Avatar name={record.name} type={type} size="lg" domain={record.props.domain} email={record.props.email} />
          <div className="grow" style={{ minWidth: 0 }}>
            <NombreEditable as="h2" type={type} record={record} onSaved={changed} link={recordUrl(type, id)} />
            {(type === 'company' || type === 'contact') && <MarcasRelacion props={record.props} small />}
            <TagChips meta={meta} ids={record.tags} />
            {type === 'order' ? <div className="preview-marcas">
              {record.props.hs_pipeline_stage ? <EtapaPedido value={record.props.hs_pipeline_stage} label={formatValue(meta, 'order', 'hs_pipeline_stage', record.props.hs_pipeline_stage, record.props)} /> : null}
              {record.props.tipo_de_pedido === 'EVENTO' && <span className="chip-evento con-icono"><Icon name="star" size={11} />Evento</span>}
            </div> : <div className="preview-sum">
              {summary.map(([k, v]) => <div key={k}><span className="muted">{k}:</span> {v}</div>)}
            </div>}
            {type === 'deal' && <div className="row wrap" style={{ marginTop: 8 }}><ChatDarwin url={record.props.link_a_darwin} /><WhatsAppDelNegocio record={record} associations={associations} /></div>}
          </div>
        </div>
        {/* El pedido: los datos en dos columnas parejas y el saldo en su recuadro, con un color por estado. */}
        {type === 'order' && <dl className="preview-datos">
          {summary.map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>)}
        </dl>}
        {type === 'order' && <SaldoPedido record={record} onListo={() => { data.reload(); onChange?.(); }} />}
        {arriba}
        <div className="rec-actions">
          {(['note', 'email', 'call', 'task', 'meeting', 'whatsapp'] as const).map((t) => (
            <button key={t} className="act-btn" onClick={() => setCompose(t)}><span className="ic"><Icon name={t} /></span>{ACTIVITY_LABEL[t]}</button>
          ))}
        </div>
        {compose && <Composer type={compose} record={record} associations={associations!} onClose={() => setCompose(null)} onSaved={() => { setCompose(null); changed(); }} />}
        {/* El mismo recuadro de Facturación de la ficha (botón Facturar, preguntas del agente, aprobar), con sus mismos permisos.
            Arriba de todo mientras el pedido no tenga la factura adjunta; después, abajo de los productos como en la ficha. */}
        {type === 'order' && facturaPendiente && <FacturacionCard record={record} />}
        <div className="panel">
          <div className="panel-head"><h3>Acerca de {type === 'deal' ? 'este negocio' : type === 'company' ? 'esta empresa' : type === 'order' ? 'este pedido' : 'este contacto'}</h3></div>
          <div className="prop-list">{keyProps.map((p) => <PropRow key={p.name} type={type} prop={p} record={record} onSave={save} onHistory={setHist} />)}</div>
        </div>
        {type === 'company' && <ComprasConGrupo record={record} />}
        {type === 'company' && <LogosCard companyId={record.id} />}
        {!esVentas(meta.me) && !esMarketing(meta.me) && type === 'company' && esProveedor(record.props) && <ProduccionProveedorCard companyId={record.id} />}
        {type === 'deal' && <FacturarCard record={record} />}
        {(type === 'order' || type === 'deal' || type === 'company') && <RazonSocialCard type={type} recordId={id} clave={claveEmpresas(associations)} onCambio={changed} />}
        {type === 'order' && <ProductsCard recordId={id} max={3} onCambio={onChange} empresas={claveEmpresas(associations)} />}
        {type === 'order' && !facturaPendiente && <FacturacionCard record={record} />}
        {/* Los remitos y qué falta entregar, igual que en la ficha (el camioncito de la tarjeta del tablero los cuenta). */}
        {type === 'order' && <RemitosCard record={record} onChange={changed} />}
        {type === 'order' && !esMarketing(meta.me) && <NcDePedido recordId={id} nombre={record.name} />}
        {type === 'order' && <FilesCard recordId={id} />}
        {/* Las mismas tarjetas de la ficha: buscar y asociar, crear uno nuevo ya asociado, quitar, marcar principal. */}
        {RELATED[type].map((t) => <AssocCard key={t} type={type} record={record} toType={t} items={associations?.[t] ?? []} onChange={changed} onPeek={onPeek} />)}
        <div className="panel">
          <div className="panel-head"><h3>Última actividad</h3></div>
          <div className="panel-body stack">
            {tl.data && (tl.data.activities.length || tl.data.campanas?.length)
              ? conCampanas(tl.data.activities, tl.data.campanas).slice(0, 5).map((x) => ('campana_id' in x ? <CampanaActividad key={`m${x.campana_id}`} c={x} currentId={id} />
                : <ActivityItem key={x.id} a={x} currentId={id} onChange={changed} />))
              : <div className="muted small">{tl.loading ? <Cargando chico /> : 'Todavía no hay actividad registrada.'}</div>}
          </div>
        </div>
      </>}
      {hist && <HistoryModal type={type} id={id} prop={hist} onClose={() => setHist(null)} />}
      {ask && record && <StageProps deal={record} stage={ask.stage} missing={ask.missing} onClose={() => setAsk(null)} onSave={(extra) => { const a = ask; setAsk(null); moveTo(a.stage.id, extra); }} />}
    </Drawer>
  );
}

// Si el pedido está pago, según Finnegans, y «Sincronizar ahora» para no esperar la sincronización de cada hora (SincronizarPedido.tsx).
function PagoFinnegansCard({ record, onChange }: { record: CrmRecord; onChange: () => void }) {
  const est = useAsync(() => http<{ ultima: { at: string } | null }>('GET', `/records/order/${record.id}/sincronizar`), [record.id]);
  if (!record.props.pedido_finnegans) return null;
  return (
    <div className="panel">
      <div className="panel-head"><h3>Pago</h3><span className="small muted">De Finnegans, sin IVA</span></div>
      <div className="panel-body pago-fin small">
        <SaldoPedido record={record} sinTitulo />
        <UltimaSincro at={est.data?.ultima?.at} />
        <BotonSincronizar id={record.id} onListo={() => { est.reload(); onChange(); }} />
      </div>
    </div>
  );
}

// El saldo pendiente del pedido (Finnegans, sin IVA), en un recuadro con un color y un ícono por estado (pedido de Rodrigo
// del 18/12/2026: «más claro, como en Pedidos; si pagó un anticipo, el porcentaje; colores bien distintivos»):
// rojo «Debe todo» si no pagó nada, ámbar «Pagó el NN %» con su barra si pagó una parte (el anticipo), verde «Pagado»,
// gris punteado sin dato de Finnegans (no saber no es estar pago) y gris «Pedido anulado». Un solo fondo de color, sin
// franja ni ícono en círculo, y el segundo renglón solo cuando suma un dato (cuánto pagó, qué falta facturar). Mismas cuentas que la tarjeta
// del tablero (cobroPedido y facturacionPedido en lib.tsx). En la vista previa y en el recuadro «Pago» de la ficha.
const ETAPA_ENTREGADO = '1237498998', ETAPA_ANULADO = '3c85a297-e9ce-400b-b42e-9f16853d69d6';
export function estadoSaldo(p: Record<string, any>): { estado: 'anulado' | 'sin-dato' | 'pagado' | 'total' | 'parcial' | 'debe'; icono: string; titulo: string; detalle: string; pct: number | null; facturar: string } {
  const num = (v: unknown) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const saldo = num(p.saldo_pendiente_de_pago_mxn);
  const base = { pct: null as number | null, facturar: '' };
  if (p.hs_pipeline_stage === ETAPA_ANULADO) return { ...base, estado: 'anulado', icono: 'x', titulo: 'Pedido anulado: nada para cobrar', detalle: '' };
  if (saldo == null) return { ...base, estado: 'sin-dato', icono: 'history', titulo: 'Sin datos de Finnegans todavía', detalle: '' };
  if (saldo <= 0) return { ...base, estado: 'pagado', icono: 'check', titulo: 'Pagado', detalle: '' };
  // «sin facturar» solo si no se facturó nada; con una factura parcial (por ejemplo el anticipo), dice que falta el resto
  // (07/12/2026: el 31904 tenía la factura del anticipo y decía «sin facturar»).
  const f = facturacionPedido(p);
  const facturar = !f ? '' : f.estado === 'sin_facturar' ? 'Todavía sin facturar.' : f.falta >= saldo - 1 ? 'Facturado en parte: falta facturar el saldo.' : `Falta facturar ${fmtMoney(f.falta)}.`;
  const c = cobroPedido(p);
  if (!c) return { ...base, facturar, estado: 'debe', icono: 'alert', titulo: `Debe ${fmtMoney(saldo)}`, detalle: '' };
  if (!c.parcial) return { ...base, facturar, estado: 'total', icono: 'alert', titulo: `Debe todo: ${fmtMoney(saldo)}`, detalle: '' };
  return { pct: c.pct, facturar, estado: 'parcial', icono: 'timer', titulo: `Pagó el ${c.pct} % · debe ${fmtMoney(saldo)}`, detalle: `Ya pagó ${fmtMoney(c.pagado)} de ${fmtMoney(c.total)}.` };
}
function SaldoPedido({ record, onListo, sinTitulo }: { record: CrmRecord; onListo?: () => void; sinTitulo?: boolean }) {
  const e = estadoSaldo(record.props);
  return (
    <div className={`saldo-caja s-${e.estado}`} data-estado={e.estado}>
      {!sinTitulo && <div className="saldo-caja-head"><span title="De Finnegans, sin IVA: lo facturado que falta cobrar más lo que falta facturar.">Saldo pendiente</span>
        {onListo && e.estado !== 'anulado' && <BotonSincronizar chico id={record.id} onListo={onListo} />}</div>}
      <div className="saldo-caja-main"><Icon name={e.icono} size={16} /><b>{e.titulo}</b></div>
      {e.pct != null && <div className="saldo-barra" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={e.pct} aria-label={`Pagó el ${e.pct} %`}><i style={{ width: `${e.pct}%` }} /></div>}
      {(e.detalle || e.facturar) && <div className="saldo-caja-det">{[e.detalle, e.facturar].filter(Boolean).join(' ')}</div>}
    </div>
  );
}

// La entrega del pedido para la vista previa: la fecha pactada y cuánto falta («hoy», «mañana», «en 5 días», «vencida hace
// 3 días»), en ámbar si es hoy o mañana y en rojo si ya pasó, como en la tarjeta del tablero. Uno entregado dice cuándo.
function entregaPedido(p: Record<string, any>): [string, ReactNode] {
  if (p.hs_pipeline_stage === ETAPA_ENTREGADO && p.entregado_el) return ['Entregado', fmtDate(p.entregado_el)];
  if (!p.fecha_de_entrega) return ['Entrega pactada', '—'];
  if ([ETAPA_ENTREGADO, ETAPA_ANULADO].includes(p.hs_pipeline_stage)) return ['Entrega pactada', fmtDate(p.fecha_de_entrega)];
  const d = new Date(`${String(p.fecha_de_entrega).slice(0, 10)}T00:00:00`), hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  const n = Math.round((d.getTime() - hoy.getTime()) / 86_400_000);
  const falta = n === 0 ? 'hoy' : n === 1 ? 'mañana' : n > 1 ? `en ${n} días` : `vencida hace ${-n} ${n === -1 ? 'día' : 'días'}`;
  return ['Entrega pactada', <span key="ent">{fmtDate(p.fecha_de_entrega)} <span className={`entrega-falta${n < 0 ? ' late' : n <= 1 ? ' soon' : ''}`}>· {falta}</span></span>];
}

