import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { http, useAsync, useMeta, useToast, Cargando, esMarketing, ladoComercial, type User } from '../lib';
import { Modal } from '../components';
import { Select } from '../Select';

// Secuencias (src/worker/secuencias.ts, docs/SECUENCIAS.md): quién las ve y quién las arma (lo decide el servidor) y, desde la
// lista de Contactos, sumar los seleccionados a una.
type U = Pick<User, 'profile' | 'role'> & { perfiles?: string | null };
export const armaSecuencias = (u: U) => u.role !== 'viewer' && (u.role === 'admin' || ladoComercial(u));
export const veSecuencias = (u: U) => u.role !== 'viewer' && (armaSecuencias(u) || esMarketing(u));

const n = (x: number) => x.toLocaleString('es-AR');
export interface Sumados { id: number; sumados: number; ya_estaban: number; sin_mail: number; no_son_suyos: number }
export function textoSumados(r: Omit<Sumados, 'id'>) {
  const fuera = [r.ya_estaban && `${n(r.ya_estaban)} ya estaban`, r.sin_mail && `${n(r.sin_mail)} sin mail`, r.no_son_suyos && `${n(r.no_son_suyos)} de otra persona`].filter(Boolean);
  return `${n(r.sumados)} ${r.sumados === 1 ? 'contacto sumado' : 'contactos sumados'}${fuera.length ? ` (${fuera.join(', ')})` : ''}`;
}

export function SumarASecuencia({ count, ids, onClose, onListo }: { count: number; ids: () => Promise<number[]>; onClose: () => void; onListo: () => void }) {
  const { meta } = useMeta();
  const nav = useNavigate();
  const toast = useToast();
  const res = useAsync(() => http<{ secuencias: Array<{ id: number; nombre: string; estado: string; user_id: number; contactos: number }> }>('GET', '/secuencias'), []);
  const mias = (res.data?.secuencias ?? []).filter((s) => s.estado === 'borrador' && s.user_id === meta.me.id);
  const [elegida, setElegida] = useState('nueva');
  const [nueva, setNueva] = useState('');
  const [progreso, setProgreso] = useState('');
  const ir = async () => {
    let id = elegida === 'nueva' ? 0 : Number(elegida);
    setProgreso('Sumando…');
    try {
      const todos = await ids();
      if (todos.length > 2000) throw new Error('Una secuencia lleva hasta 2.000 contactos: elegí menos.');
      if (!id) id = (await http<{ id: number }>('POST', '/secuencias', { nombre: nueva })).id;
      const t = { sumados: 0, ya_estaban: 0, sin_mail: 0, no_son_suyos: 0 };
      for (let i = 0; i < todos.length; i += 1000) {
        const r = await http<Sumados>('POST', `/secuencias/${id}/contactos`, { contact_ids: todos.slice(i, i + 1000) });
        for (const k of Object.keys(t) as (keyof typeof t)[]) t[k] += r[k];
      }
      toast(textoSumados(t));
      onListo();
      nav(`/secuencias/${id}`);
    } catch (e) {
      setProgreso('');
      if (id && elegida === 'nueva') { setElegida(String(id)); res.reload(); }   // la nueva ya se creó: al reintentar no se crea otra
      toast((e as Error).message, true);
    }
  };
  return (
    <Modal title={`Sumar ${n(count)} a una secuencia`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancelar</button>
      <button className="btn primary" disabled={!!progreso || !res.data || (elegida === 'nueva' && !nueva.trim())} aria-busy={!!progreso} onClick={ir}>{progreso || 'Sumar'}</button>
    </>}>
      {!res.data && !res.error && <Cargando chico />}
      {res.error && <div className="muted">{res.error}</div>}
      {res.data && <>
        <label className="field">Secuencia
          <Select className="input" value={elegida} onChange={(e) => setElegida(e.target.value)}>
            <option value="nueva">Una nueva</option>
            {mias.map((s) => <option key={s.id} value={s.id}>{s.nombre} ({n(s.contactos)})</option>)}
          </Select>
        </label>
        {elegida === 'nueva' && <label className="field">Nombre<input className="input" autoFocus value={nueva} onChange={(e) => setNueva(e.target.value)} placeholder="Ej.: Catálogo de verano" /></label>}
        <p className="small muted" style={{ margin: 0 }}>Entran los contactos que podés editar. Todavía no sale nada: primero ves el mail y a quiénes les llega.</p>
      </>}
    </Modal>
  );
}
