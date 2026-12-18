import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { http, useToast, fmtMoney, recordUrl, Icon, OBJECTS, type ObjectType } from './lib';
import { Avatar, RecordPicker, WhatsAppLink, alEsc } from './components';

// Vínculos de la tarea como en las fichas (pedido de Rodrigo del 17/12/2026; src/worker/tareaVinculos.ts): una tarjeta por
// Contactos, Empresas, Negocios y Pedidos con «+ Agregar», los datos de cada uno (teléfono y mail del contacto, etapa del
// negocio, PDV del pedido) y «Quitar». Debajo, los contactos de lo vinculado para sumarlos con un toque. Con más de un
// contacto se elige a quién se le escribe desde «Escribirle» (★).

export interface Vinculo {
  id: number; type: ObjectType; name: string; visible: boolean;
  email?: string | null; celular?: string | null; telefono?: string | null; cargo?: string | null; empresa?: string | null;
  dominio?: string | null; monto?: number | null; etapa?: string | null; pdv?: string | null; de?: string | null;
}
export interface Vinculos { id: number; vinculos: Record<ObjectType, Vinculo[]>; sugeridos: Vinculo[]; escribir_a: number | null; contacto_sumado?: { id: number; name: string } | null }

const ORDEN: ObjectType[] = ['contact', 'company', 'deal', 'order'];

function Detalle({ v }: { v: Vinculo }) {
  if (!v.visible) return <div className="small muted">No está en tu perfil</div>;
  if (v.type === 'contact') {
    const tel = v.celular || v.telefono;
    return (
      <div className="small muted vinculo-datos">
        {v.cargo && <span className="ellipsis">{v.cargo}</span>}
        {tel && <WhatsAppLink phone={tel} />}
        {v.email && <a className="ellipsis" href={`mailto:${v.email}`} onClick={(e) => e.stopPropagation()}>{v.email}</a>}
        {!tel && !v.email && <span>Sin celular ni mail</span>}
      </div>
    );
  }
  const txt = v.type === 'deal' ? [v.monto != null ? fmtMoney(v.monto) : null, v.etapa].filter(Boolean).join(' · ')
    : v.type === 'order' ? [v.pdv ? `PDV ${v.pdv}` : null, v.monto != null ? fmtMoney(v.monto) : null].filter(Boolean).join(' · ')
      : [v.dominio, v.telefono].filter(Boolean).join(' · ');
  return txt ? <div className="small muted ellipsis">{txt}</div> : null;
}

function Tarjeta({ tipo, items, escribirA, excluir, onAgregar, onQuitar, onEscribirA }: {
  tipo: ObjectType; items: Vinculo[]; escribirA: number | null; excluir: number[];
  onAgregar: (id: number) => Promise<void>; onQuitar: (v: Vinculo) => void; onEscribirA: (id: number | null) => void;
}) {
  const [eligiendo, setEligiendo] = useState(false);
  const varios = tipo === 'contact' && items.length > 1;
  return (
    <div className="panel assoc-card vinculo-card">
      <div className="panel-head"><h3>{OBJECTS[tipo].plural} <span className="muted small">({items.length})</span></h3>
        <button type="button" className="btn ghost sm agregar" onClick={() => setEligiendo(!eligiendo)} aria-expanded={eligiendo}><Icon name="plus" size={14} />Agregar</button></div>
      {eligiendo && (
        <div className="panel-body stack" onKeyDown={alEsc(() => setEligiendo(false))}>
          <RecordPicker type={tipo} exclude={excluir} onPick={async (r) => { await onAgregar(r.id); setEligiendo(false); }} />
        </div>
      )}
      {items.map((v) => (
        <div key={v.id} className="assoc-item">
          <Avatar name={v.name} type={tipo} email={v.email ?? undefined} domain={v.dominio ?? undefined} />
          <div className="grow" style={{ minWidth: 0 }}>
            <Link to={recordUrl(tipo, v.id)} className="ellipsis" style={{ display: 'block' }}>{v.name}</Link>
            <Detalle v={v} />
            {varios && escribirA === v.id && <span className="tag info">Se le escribe a este</span>}
          </div>
          <div className="x row">
            {varios && escribirA !== v.id && v.visible && (
              <button type="button" className="btn ghost sm" title="Escribirle a este contacto desde «Escribirle»" aria-label={`Escribirle a ${v.name}`} onClick={() => onEscribirA(v.id)}>★</button>
            )}
            <button type="button" className="btn ghost sm danger" title="Sacar el vínculo" onClick={() => onQuitar(v)}>Quitar</button>
          </div>
        </div>
      ))}
      {!items.length && !eligiendo && <div className="panel-body muted small">Nada vinculado todavía.</div>}
    </div>
  );
}

export function VinculosTarea({ id, onChange }: { id: number; onChange?: () => void }) {
  const toast = useToast();
  const [v, setV] = useState<Vinculos | null>(null);
  const cargar = useCallback(() => http<Vinculos>('GET', `/tasks/${id}/vinculos`).then(setV).catch((e) => toast((e as Error).message, true)), [id]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setV(null); cargar(); }, [cargar]);
  const hecho = (r: Vinculos) => { setV(r); onChange?.(); };
  const agregar = async (recordId: number) => {
    try {
      const r = await http<Vinculos>('POST', `/tasks/${id}/vinculos`, { record_id: recordId });
      if (r.contacto_sumado) toast(`Se sumó también a ${r.contacto_sumado.name} (contacto)`);
      hecho(r);
    } catch (e) { toast((e as Error).message, true); }
  };
  const quitar = async (x: Vinculo) => {
    if (!confirm(`¿Sacar el vínculo con «${x.name}»?`)) return;
    try { hecho(await http<Vinculos>('DELETE', `/tasks/${id}/vinculos/${x.id}`)); } catch (e) { toast((e as Error).message, true); }
  };
  const elegir = async (contactId: number | null) => {
    try { hecho(await http<Vinculos>('PUT', `/tasks/${id}/escribir-a`, { contact_id: contactId })); } catch (e) { toast((e as Error).message, true); }
  };
  if (!v) return null;
  const todos = ORDEN.flatMap((t) => v.vinculos[t] ?? []).map((x) => x.id);
  return (
    <div className="vinculos-tarea">
      <h3>Vínculos</h3>
      {v.sugeridos.length > 0 && (
        <div className="vinculos-sugeridos small">
          <span className="muted">Contactos de lo vinculado:</span>
          {v.sugeridos.slice(0, 4).map((s) => (
            <button key={s.id} type="button" className="chip rel-chip contact" onClick={() => agregar(s.id)} title={`Sumar a ${s.name}${s.de ? ` (de ${s.de})` : ''}`}>
              <Icon name="plus" size={12} />{s.name}</button>
          ))}
        </div>
      )}
      <div className="vinculos-grid">
        {ORDEN.map((t) => <Tarjeta key={t} tipo={t} items={v.vinculos[t] ?? []} escribirA={v.escribir_a} excluir={todos} onAgregar={agregar} onQuitar={quitar} onEscribirA={elegir} />)}
      </div>
    </div>
  );
}
