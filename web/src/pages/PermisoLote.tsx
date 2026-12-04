import { useState } from 'react';
import { http, Cargando, useToast, useAsync } from '../lib';
import { Modal } from '../components';
import { Select } from '../Select';

// Permiso de marketing en lote (pedido de Rodrigo del 04/12/2026): dar o sacar el permiso a muchos contactos que ya están,
// desde la barra de selección de Contactos o desde los «sin permiso» de un segmento. Mismas reglas que el importador: base,
// temas, de dónde sale y la confirmación; la supresión manda. Se manda de a 500.
export function PermisoEnLote({ count, ids, accionInicial = 'dar', onClose, onListo }: {
  count: number; ids: () => Promise<number[]>; accionInicial?: 'dar' | 'quitar'; onClose: () => void; onListo: () => void;
}) {
  const toast = useToast();
  const op = useAsync(() => http<{ bases: Record<string, string>; temas: Array<{ clave: string; nombre: string }>; confirmacion: string }>('GET', '/marketing/opciones'), []);
  const [accion, setAccion] = useState<'dar' | 'quitar'>(accionInicial);
  const [base, setBase] = useState('cliente');
  const [temas, setTemas] = useState<string[]>([]);
  const [detalle, setDetalle] = useState('');
  const [confirmo, setConfirmo] = useState(false);
  const [progreso, setProgreso] = useState('');
  const n = (x: number) => x.toLocaleString('es-AR');
  const listo = detalle.trim() && (accion === 'quitar' || (base && temas.length && confirmo));
  const ir = async () => {
    try {
      const todos = await ids();
      const suma: Record<string, number> = {};
      for (let i = 0; i < todos.length; i += 500) {
        setProgreso(`${n(Math.min(i + 500, todos.length))} de ${n(todos.length)}…`);
        const r = await http<Record<string, number>>('POST', '/marketing/permiso-lote', { accion, ids: todos.slice(i, i + 500), base, temas, detalle, confirmo });
        for (const [k, v] of Object.entries(r)) suma[k] = (suma[k] ?? 0) + v;
      }
      const partes = accion === 'dar'
        ? [`${n(suma.con_permiso ?? 0)} con permiso`, suma.ya_tenia && `${n(suma.ya_tenia)} ya lo tenían`, suma.suprimido && `${n(suma.suprimido)} en la supresión`,
          suma.en_pausa && `${n(suma.en_pausa)} en pausa`, suma.sin_email && `${n(suma.sin_email)} sin mail`]
        : [`${n(suma.sin_permiso ?? 0)} quedaron sin permiso`, suma.no_tenian && `${n(suma.no_tenian)} no lo tenían`];
      toast(partes.filter(Boolean).join(' · '));
      onListo();
    } catch (e) { setProgreso(''); toast((e as Error).message, true); }
  };
  const o = op.data;
  return (
    <Modal title={`Permiso de marketing: ${n(count)} ${count === 1 ? 'contacto' : 'contactos'}`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancelar</button>
      <button className="btn primary" disabled={!!progreso || !listo} onClick={ir}>{progreso || (accion === 'dar' ? 'Dar permiso' : 'Sacar permiso')}</button>
    </>}>
      {!o && !op.error && <Cargando chico />}
      {op.error && <div className="muted">{op.error}</div>}
      {o && <div className="stack" style={{ gap: 10 }}>
        <div className="row" style={{ gap: 6 }}>
          <button type="button" className={`chip${accion === 'dar' ? ' on' : ''}`} onClick={() => setAccion('dar')}>Dar permiso</button>
          <button type="button" className={`chip${accion === 'quitar' ? ' on' : ''}`} onClick={() => setAccion('quitar')}>Sacar permiso</button>
        </div>
        {accion === 'dar' && <>
          <label className="field">Cómo lo dieron (base del permiso)
            <Select className="input" value={base} onChange={(e) => setBase(e.target.value)}>
              {Object.entries(o.bases).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          </label>
          <div className="field">Temas
            {o.temas.map((t) => <label key={t.clave} className="row small" style={{ gap: 8, alignItems: 'center' }}>
              <input type="checkbox" checked={temas.includes(t.clave)} onChange={(e) => setTemas(e.target.checked ? [...temas, t.clave] : temas.filter((x) => x !== t.clave))} />{t.nombre}</label>)}
          </div>
        </>}
        <label className="field">{accion === 'dar' ? 'De dónde sale y cómo dieron el permiso (queda como evidencia)' : 'Por qué se lo sacás (queda en el historial)'}
          <textarea className="input" rows={2} value={detalle} onChange={(e) => setDetalle(e.target.value)} />
        </label>
        {accion === 'dar' && <label className="row small" style={{ gap: 8, alignItems: 'flex-start' }}>
          <input type="checkbox" checked={confirmo} onChange={(e) => setConfirmo(e.target.checked)} style={{ marginTop: 3 }} />{o.confirmacion}</label>}
        <p className="small muted" style={{ margin: 0 }}>{accion === 'dar'
          ? 'Los que están en la supresión (bajas, rebotes, quejas), en pausa o sin mail quedan como estaban. Cada uno queda con su historial.'
          : 'Quedan «sin permiso» (no les llega marketing hasta que se lo vuelvan a dar). Para una baja pedida por la persona, usá «Dar de baja» en la ficha.'}</p>
      </div>}
    </Modal>
  );
}
