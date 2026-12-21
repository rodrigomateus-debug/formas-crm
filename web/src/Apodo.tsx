import { useState } from 'react';
import { http, useMeta, useToast, saludoDe } from './lib';
import { Modal } from './components';

// «Cómo te saludamos» (pedido de Rodrigo del 17/12/2026): cada uno elige el apodo con el que lo saluda el Hub («Hola, Ce» en el
// Inicio, la celular, los mails de avisos y la charla semanal). Vacío: su primer nombre. Los administradores también lo cargan en
// Configuración → Usuarios, y desde Claude va con apodo_guardar. En fichas, listas e historial cada uno sigue con su nombre.
export function ApodoModal({ onClose }: { onClose: () => void }) {
  const { meta, reload } = useMeta();
  const toast = useToast();
  const [v, setV] = useState(meta.me.apodo ?? '');
  const [guardando, setGuardando] = useState(false);
  const primer = meta.me.name.trim().split(/\s+/)[0];
  const guardar = async () => {
    setGuardando(true);
    try {
      await http('PUT', '/me/apodo', { apodo: v.trim() || null });
      await reload();
      toast('Listo');
      onClose();
    } catch (e) { toast((e as Error).message, true); setGuardando(false); }
  };
  return (
    <Modal title="Cómo te saludamos" onClose={onClose} footer={<>
      <button type="button" className="btn" onClick={onClose}>Cancelar</button>
      <button type="button" className="btn primary" disabled={guardando || meta.real_user != null} onClick={guardar}>{guardando ? 'Guardando…' : 'Guardar'}</button></>}>
      <label className="field">Apodo
        <input className="input" autoFocus value={v} maxLength={30} placeholder={primer} onChange={(e) => setV(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !guardando && !meta.real_user) guardar(); }} /></label>
      <p className="muted small" style={{ margin: 0 }}>
        Así te va a saludar el Hub: <b>Hola, {saludoDe({ name: meta.me.name, apodo: v })}</b>. Si lo dejás vacío, usa tu primer nombre.
        En los pedidos, las listas y el historial seguís figurando con tu nombre.</p>
      {meta.real_user && <p className="small danger-text" style={{ marginBottom: 0 }}>Estás mirando como otro usuario: no se puede cambiar.</p>}
    </Modal>
  );
}
