// «Propietarios anteriores» de contactos y empresas (pedido de Rodrigo del 17/12/2026; src/worker/propietarios.ts): quiénes
// tuvieron el registro antes que el propietario de hoy, al menos un mes, con su foto. Es una propiedad de solo lectura que
// se calcula sola. Tiene su propio filtro («Propietarios anteriores») y NO entra en el de «Propietario» ni en «Míos».
import { EMPRESA } from '../../src/empresa';
import { useState } from 'react';
import { http, useAsync, useMeta, fmtDate, type Filter, type Meta, type ObjectType } from './lib';
import { Avatar, UserChip } from './components';
import { Pop } from './pages/QuickFilters';

export const PROP_ANTERIORES = 'propietarios_anteriores';
export const conAnteriores = (type: ObjectType) => type === 'contact' || type === 'company';
export const esAnteriores = (type: ObjectType, prop: string) => conAnteriores(type) && prop === PROP_ANTERIORES;

export const idsAnteriores = (v: unknown) => String(v ?? '').split(';').map((x) => x.trim()).filter((x) => /^\d+$/.test(x));
export const ya = (meta: Meta, id: string) => { const u = meta.users.find((x) => String(x.id) === id); return !u || !!u.deleted_at || !u.active; };
const nombre = (meta: Meta, id: string) => meta.users.find((u) => String(u.id) === id)?.name ?? `Usuario ${id}`;
export const textoAnteriores = (meta: Meta, v: unknown) => idsAnteriores(v).map((id) => nombre(meta, id)).join(', ');

// Opciones del filtro: los que siguen primero y, abajo, los que ya no están en Formas (que es justamente para quienes sirve).
export function opcionesAnteriores(meta: Meta) {
  const us = [...meta.users].sort((a, b) => Number(!a.active || !!a.deleted_at) - Number(!b.active || !!b.deleted_at) || a.name.localeCompare(b.name));
  return [{ value: 'me', label: 'Yo' }, ...us.map((u) => ({ value: String(u.id), label: !u.active || u.deleted_at ? `${u.name} (ya no está)` : u.name }))];
}

// En la celda de la tabla: fotos y nombres, los dos más recientes y «+N» (todos, al pasar el mouse).
export function AnterioresCelda({ value }: { value: unknown }) {
  const { meta } = useMeta();
  const ids = idsAnteriores(value);
  if (!ids.length) return <span className="muted">—</span>;
  return (
    <span className="anteriores" title={textoAnteriores(meta, value)}>
      {ids.slice(0, 2).map((id) => <UserChip key={id} id={Number(id)} />)}
      {ids.length > 2 && <span className="anteriores-mas">+{ids.length - 2}</span>}
    </span>
  );
}

type Detalle = { anteriores: Array<{ user_id: number; dias: number; desde: string; hasta: string; nombre: string | null; sigue_en_formas: boolean }>; sin_historial_previo: boolean };
const tiempo = (dias: number) => (dias >= 365 ? `${Math.floor(dias / 365)} ${Math.floor(dias / 365) === 1 ? 'año' : 'años'}`
  : dias >= 60 ? `${Math.floor(dias / 30)} meses` : dias >= 30 ? '1 mes' : `${dias} días`);

// En la ficha: cada uno con su foto, cuánto tiempo lo tuvo y hasta cuándo (lo pide al servidor; si falla, las fotos solas).
export function AnterioresFicha({ type, id, value }: { type: ObjectType; id: number; value: unknown }) {
  const ids = idsAnteriores(value);
  const d = useAsync(() => (ids.length ? http<Detalle>('GET', `/records/${type}/${id}/propietarios-anteriores`) : Promise.resolve(null)), [type, id, String(value ?? '')]);
  if (!ids.length) return <>—</>;
  const det = d.data?.anteriores;
  return (
    <div className="anteriores-ficha">
      {ids.map((uid) => {
        const t = det?.find((x) => String(x.user_id) === uid);
        return (
          <div key={uid} className="anterior">
            <UserChip id={Number(uid)} name={t?.nombre} />
            {t && <span className="small muted">{tiempo(t.dias)} · hasta {fmtDate(t.hasta)}{t.sigue_en_formas ? '' : ` · ya no está en ${EMPRESA.nombre}`}</span>}
          </div>
        );
      })}
      {d.data?.sin_historial_previo && <div className="small muted">Desde que se cargó de HubSpot (lo anterior a eso no vino).</div>}
    </div>
  );
}

// Filtro rápido «Propietarios anteriores» (Contactos y Empresas), aparte de «Propietario»: va como un filtro más de la vista.
const esFiltro = (f: Filter) => f.prop === PROP_ANTERIORES && f.op === 'in';
export function anterioresDe(groups: Filter[][]): string[] {
  const f = groups.flat().find(esFiltro);
  return f ? (f.values ?? String(f.value ?? '').split(';')).map(String).filter(Boolean) : [];
}
export function conFiltroAnteriores(groups: Filter[][], ids: string[]): Filter[][] {
  const sin = groups.map((g) => g.filter((f) => !esFiltro(f))).filter((g) => g.length);
  if (!ids.length) return sin;
  const f: Filter = { prop: PROP_ANTERIORES, op: 'in', values: ids };
  return sin.length ? sin.map((g) => [...g, f]) : [[f]];
}
export function AnterioresFilter({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const { meta } = useMeta();
  const [q, setQ] = useState('');
  const opts = opcionesAnteriores(meta);
  const sinTilde = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const visibles = q.trim() ? opts.filter((o) => value.includes(o.value) || sinTilde(o.label).includes(sinTilde(q.trim()))) : opts;
  const label = value.length
    ? `Propietarios anteriores: ${value.slice(0, 2).map((v) => opts.find((o) => o.value === v)?.label ?? v).join(', ')}${value.length > 2 ? ` +${value.length - 2}` : ''}`
    : 'Propietarios anteriores';
  return (
    <Pop label={label} on={value.length > 0}>
      {() => (
        <div className="stack" style={{ gap: 0, maxHeight: 360, overflow: 'auto' }}>
          {/* Con todos los usuarios (también los que ya no están) la lista es larga: se busca por nombre. */}
          <input className="input sm" style={{ margin: '2px 6px 6px' }} placeholder="Buscar persona…" aria-label="Buscar persona" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
          {visibles.map((o) => {
            const u = o.value === 'me' ? meta.me : meta.users.find((x) => String(x.id) === o.value);
            return (
              <label key={o.value} className="opt"><input type="checkbox" checked={value.includes(o.value)}
                onChange={() => onChange(value.includes(o.value) ? value.filter((x) => x !== o.value) : [...value, o.value])} />
                {u && <Avatar name={u.name} photo={u.photo_url} size="xs" />}{o.label}</label>
            );
          })}
          <div className="small muted" style={{ padding: '4px 10px', maxWidth: 260 }}>Quienes lo tuvieron antes al menos un mes. No incluye al propietario de hoy.</div>
          {value.length > 0 && <button className="btn sm ghost" style={{ alignSelf: 'flex-start', marginTop: 4 }} onClick={() => onChange([])}>Cualquiera</button>}
        </div>
      )}
    </Pop>
  );
}
