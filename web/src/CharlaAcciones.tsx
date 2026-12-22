import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { http, recordUrl, useToast, Icon, Cargando, OBJECTS } from './lib';
import { ChipFiltro } from './botones';
import { MenuMas, type AccionMas } from './MenuMas';
import { Modal, RecordPicker } from './components';

// Lo que se puede hacer con cada tema de la charla sin esperar a hablarlo (rediseño del 21/12/2026; src/worker/charlaTemas.ts):
// que Claude le escriba al cliente (se corrige y sale desde la casilla de la persona), pasárselo a su Claude de Prioridades si lo
// tiene, no hablarlo esta semana o agregar un tema propio.

export interface Acciones { claude: boolean; delegados: Record<string, { aviso: string; hecho: boolean; resultado: string | null }>; escritos: Record<string, string> }
export interface TemaAccion { record_id: number; tipo: 'negocio' | 'empresa'; nombre: string; seccion?: string }

export function AccionesTema({ charla, t, a, onSacar, onCambio }: { charla: number; t: TemaAccion; a: Acciones; onSacar?: () => void; onCambio: () => void }) {
  const toast = useToast();
  const [mail, setMail] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const d = a.delegados[t.record_id];
  const hacer = async (ruta: string, clave: string) => {
    setOcupado(true);
    try { await http('POST', ruta, { clave }); onCambio(); } catch (e) { toast((e as Error).message, true); }
    setOcupado(false);
  };
  const delegar = () => hacer('/bandeja/delegar', `negocio:${t.record_id}`);
  const sacar: AccionMas[] = onSacar ? [{ label: 'No hablarlo esta semana', icon: 'x', onClick: onSacar }] : [];
  if (d) {
    return (
      <div className="charla-acc">
        <span className="charla-delegado small" title={d.hecho ? undefined : 'Lo hace en su próxima pasada'}><Icon name="spark" size={14} /><span>{d.hecho ? d.resultado || 'Tu Claude ya lo hizo' : 'Lo tiene tu Claude'}</span></span>
        {!d.hecho && <button type="button" className="btn sm ghost" disabled={ocupado} onClick={() => hacer('/bandeja/deshacer', d.aviso)}>Deshacer</button>}
        <MenuMas items={sacar} label={`Más acciones de ${t.nombre}`} ancho={220} />
      </div>
    );
  }
  // Su Claude puede hacer más que escribir (mover el negocio, buscar en sus mails): en lo frenado va primero.
  const puede = a.claude && t.tipo === 'negocio';
  const primero = puede && t.seccion === 'riesgo';
  const escrito = a.escritos[t.record_id];
  return (
    <div className="charla-acc">
      {escrito && <span className="charla-escrito small muted">Le escribiste el {new Date(escrito).toLocaleDateString('es-AR', { day: 'numeric', month: 'numeric', timeZone: 'America/Argentina/Buenos_Aires' })}</span>}
      {primero
        ? <button type="button" className="btn sm" disabled={ocupado} aria-busy={ocupado} onClick={delegar}><Icon name="spark" size={14} />Que lo haga Claude</button>
        : <button type="button" className={`btn sm${escrito ? ' ghost' : ''}`} onClick={() => setMail(true)}><Icon name="spark" size={14} />{escrito ? 'Escribirle otra vez' : 'Que le escriba Claude'}</button>}
      <MenuMas label={`Más acciones de ${t.nombre}`} ancho={220} items={[
        ...(primero ? [{ label: 'Que le escriba Claude', icon: 'email', onClick: () => setMail(true) }] : puede ? [{ label: 'Que lo haga Claude', icon: 'spark', title: 'Tu Claude lo sigue en su próxima pasada', onClick: delegar }] : []),
        ...sacar,
      ]} />
      {mail && <MailTema charla={charla} t={t} onClose={() => setMail(false)} onMandado={() => { setMail(false); onCambio(); }} />}
    </div>
  );
}

interface Contacto { id: number; nombre: string; email: string }
function MailTema({ charla, t, onClose, onMandado }: { charla: number; t: TemaAccion; onClose: () => void; onMandado: () => void }) {
  const toast = useToast();
  const [contactos, setContactos] = useState<Contacto[] | null>(null);
  const [para, setPara] = useState<number | null>(null);
  const [m, setM] = useState({ email: '', asunto: '', texto: '' });
  const [escribiendo, setEscribiendo] = useState(true);
  const [mandando, setMandando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [vuelta, setVuelta] = useState(0);
  // El borrador depende de a quién va: al elegir otro contacto se vuelve a escribir.
  useEffect(() => {
    let vivo = true;
    setEscribiendo(true); setError(null);
    http<{ contactos: Contacto[]; para: Contacto | null; asunto: string; texto: string }>('POST', `/charlas/${charla}/mail/borrador`, { record_id: t.record_id, contacto_id: para })
      .then((r) => { if (vivo) { setContactos(r.contactos); setM({ email: r.para?.email ?? '', asunto: r.asunto, texto: r.texto }); } })
      .catch((e) => { if (vivo) setError((e as Error).message); })
      .finally(() => { if (vivo) setEscribiendo(false); });
    return () => { vivo = false; };
  }, [charla, t.record_id, para, vuelta]);
  const elegido = para ?? contactos?.[0]?.id ?? null;
  const mandar = async () => {
    setMandando(true);
    try { await http('POST', `/charlas/${charla}/mail`, { record_id: t.record_id, contacto_id: elegido, ...m }); toast('Mail mandado desde tu casilla'); onMandado(); }
    catch (e) { toast((e as Error).message, true); setMandando(false); }
  };
  const nadie = contactos != null && !contactos.length;
  return (
    <Modal title={`Mail por ${t.nombre}`} onClose={onClose} footer={nadie ? undefined : <>
      <button type="button" className="btn" onClick={onClose}>Cancelar</button>
      <button type="button" className="btn primary" disabled={escribiendo || mandando || !m.email || !m.asunto.trim() || !m.texto.trim()} aria-busy={mandando} onClick={mandar}><Icon name="send" size={14} />Mandar desde mi casilla</button>
    </>}>
      {error ? <div className="stack"><p className="bad-text">{error}</p><div><button type="button" className="btn sm" onClick={() => setVuelta(vuelta + 1)}>Probar de nuevo</button></div></div>
        : nadie ? <p>{t.tipo === 'negocio' ? 'Este negocio' : 'Esta empresa'} no tiene ningún contacto con mail. <Link to={recordUrl(t.tipo === 'negocio' ? 'deal' : 'company', t.record_id)}>Cargalo en la ficha</Link> y volvé a probar.</p>
        : <div className="charla-mail">
            {contactos && contactos.length > 1 && <div className="row wrap" role="group" aria-label="A quién">{contactos.map((k) => <ChipFiltro key={k.id} on={elegido === k.id} disabled={escribiendo} onClick={() => setPara(k.id)}>{k.nombre}</ChipFiltro>)}</div>}
            {escribiendo ? <Cargando texto="Claude está escribiendo el mail…" /> : <>
              <label className="field"><span className="small">Para</span><input className="input" type="email" value={m.email} onChange={(e) => setM({ ...m, email: e.target.value })} /></label>
              <label className="field"><span className="small">Asunto</span><input className="input" value={m.asunto} onChange={(e) => setM({ ...m, asunto: e.target.value })} /></label>
              <label className="field"><span className="small">Mensaje</span><textarea className="input" rows={9} value={m.texto} onChange={(e) => setM({ ...m, texto: e.target.value })} /></label>
            </>}
          </div>}
    </Modal>
  );
}

// «Agregar un tema»: con sus palabras y, si es de un negocio o una empresa, con el registro (así la IA puede proponer cambios ahí).
export function AgregarTema({ onClose, onAgregar }: { onClose: () => void; onAgregar: (b: { texto: string; tipo?: 'negocio' | 'empresa'; record_id?: number }) => Promise<boolean> }) {
  const [texto, setTexto] = useState('');
  const [reg, setReg] = useState<{ tipo: 'negocio' | 'empresa'; id: number; nombre: string } | null>(null);
  const [buscar, setBuscar] = useState<'negocio' | 'empresa' | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const listo = reg || texto.trim().length >= 3;
  const agregar = async () => {
    setOcupado(true);
    if (!(await onAgregar({ texto: texto.trim(), ...(reg ? { tipo: reg.tipo, record_id: reg.id } : {}) }))) setOcupado(false);
  };
  return (
    <Modal title="Agregar un tema" onClose={onClose} footer={<><button type="button" className="btn" onClick={onClose}>Cancelar</button>
      <button type="button" className="btn primary" disabled={!listo || ocupado} aria-busy={ocupado} onClick={agregar}>Agregar</button></>}>
      <div className="stack">
        <label className="field"><span className="small">De qué querés hablar</span>
          <textarea className="input" rows={2} maxLength={200} autoFocus value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Por ejemplo: me piden un descuento que no puedo dar" /></label>
        {reg ? <div className="row"><span>{reg.tipo === 'negocio' ? 'Negocio' : 'Empresa'}: <b>{reg.nombre}</b></span><button type="button" className="btn sm ghost" onClick={() => setReg(null)}>Quitar</button></div>
          : <div className="row wrap" role="group" aria-label="Es de"><span className="small muted">Si es de un negocio o una empresa:</span>
              {(['negocio', 'empresa'] as const).map((k) => <ChipFiltro key={k} on={buscar === k} onClick={() => setBuscar(buscar === k ? null : k)}>{k === 'negocio' ? OBJECTS.deal.single : OBJECTS.company.single}</ChipFiltro>)}</div>}
        {buscar && !reg && <RecordPicker key={buscar} type={buscar === 'negocio' ? 'deal' : 'company'} onPick={(r) => { setReg({ tipo: buscar, id: r.id, nombre: r.name }); setBuscar(null); }} />}
      </div>
    </Modal>
  );
}
