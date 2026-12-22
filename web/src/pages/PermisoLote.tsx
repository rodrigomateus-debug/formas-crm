import { useState } from 'react';
import { http, Cargando, useMeta, useToast, useAsync } from '../lib';
import { Modal } from '../components';
import { Select } from '../Select';

// Permiso de marketing en lote (pedido de Rodrigo del 04/12/2026): dar o sacar el permiso a muchos contactos que ya están,
// desde la barra de selección de Contactos o desde los «sin permiso» de un segmento. Mismas reglas que el importador: base,
// temas, de dónde sale y la confirmación; la supresión manda. Se manda de a 500.
export function PermisoEnLote({ count, ids, soloDar = false, onClose, onListo }: {
  count: number; ids: () => Promise<number[]>; soloDar?: boolean; onClose: () => void; onListo: () => void;
}) {
  const toast = useToast();
  const op = useAsync(() => http<{ bases: Record<string, string>; temas: Array<{ clave: string; nombre: string }>; confirmacion: string }>('GET', '/marketing/opciones'), []);
  const [accion, setAccion] = useState<'dar' | 'quitar'>('dar');
  const [base, setBase] = useState('cliente');
  const [temas, setTemas] = useState<string[]>([]);
  const [detalle, setDetalle] = useState('');
  const [confirmo, setConfirmo] = useState(false);
  const [progreso, setProgreso] = useState('');
  const n = (x: number) => x.toLocaleString('es-AR');
  const listo = detalle.trim() && (accion === 'quitar' || (base && temas.length && confirmo));
  const ir = async () => {
    try {
      setProgreso('Revisando contactos…');
      const todos = await ids();
      if (todos.length !== count) throw new Error('La cantidad de contactos cambió. Actualizá la selección antes de continuar.');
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
      if (suma.no_visible) partes.push(`${n(suma.no_visible)} sin acceso`);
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
        {!soloDar && <div className="row" style={{ gap: 6 }}>
          <button type="button" className={`chip${accion === 'dar' ? ' on' : ''}`} onClick={() => setAccion('dar')}>Dar permiso</button>
          <button type="button" className={`chip${accion === 'quitar' ? ' on' : ''}`} onClick={() => setAccion('quitar')}>Sacar permiso</button>
        </div>}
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

// Permiso por defecto (decisión de Rodrigo del 04/12/2026, src/worker/marketing.ts): clientes y quienes hablaron con un
// comercial arrancan con permiso solos. Lo ven Marketing y Admin; lo prende o apaga un administrador.
interface PorDefecto { activo: boolean; criterio: string[]; no_toca: string; dados: { total: number; ultimas_24h: number }; puede_cambiar: boolean }
export function PermisoPorDefecto() {
  const { meta } = useMeta();
  const toast = useToast();
  const res = useAsync(() => http<PorDefecto>('GET', '/marketing/permiso-por-defecto'), []);
  const d = res.data;
  if (!d) return null;
  const admin = d.puede_cambiar && !meta.real_user;
  const cambiar = async (activo: boolean) => {
    try { await http('PUT', '/marketing/permiso-por-defecto', { activo }); toast(activo ? 'Prendido' : 'Apagado'); res.reload?.(); } catch (e) { toast((e as Error).message, true); }
  };
  return (
    <div className="panel" style={{ marginBottom: 12 }}><div className="panel-body small stack" style={{ gap: 6 }}>
      <div className="row wrap" style={{ gap: 10, alignItems: 'center' }}>
        <b>Permiso por defecto</b>
        <span className={`estado-cliente ${d.activo ? 'ec-activo' : 'ec-dormido'}`}>{d.activo ? 'Prendido' : 'Apagado'}</span>
        <span className="muted">{d.dados.total.toLocaleString('es-AR')} contactos lo recibieron así{d.dados.ultimas_24h ? ` (${d.dados.ultimas_24h.toLocaleString('es-AR')} en las últimas 24 horas)` : ''}</span>
        <span className="grow" />
        {admin && <button className="btn" onClick={() => (d.activo ? confirm('Los contactos nuevos dejan de arrancar con permiso. Los que ya lo tienen lo conservan. ¿Apagar?') && cambiar(false) : cambiar(true))}>{d.activo ? 'Apagar' : 'Prender'}</button>}
      </div>
      <div>Arrancan con permiso, solos (se revisa una vez por hora), los contactos de empresas que compraron y los que hablaron con un comercial: una llamada, una reunión, un WhatsApp o un mail que respondieron. Un mail que solo mandamos nosotros no cuenta.</div>
      <div className="muted">{d.no_toca} Para sacárselo a alguien: en su ficha, o a varios desde Contactos con «Permiso de marketing».</div>
    </div></div>
  );
}
