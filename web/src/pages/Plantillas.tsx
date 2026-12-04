import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { EditorMail, type Plantilla } from './EditorMail';
import { http, Icon, fmtDate, Cargando, useMeta, useToast, useAsync } from '../lib';
import { Modal } from '../components';

// Email marketing, parte 4 (src/worker/plantillas.ts, docs/EMAIL-MARKETING.md): plantillas de mail por bloques.
// Marketing arma el contenido; el marco de la marca y el pie legal los pone el Hub. La vista previa es la del servidor: el
// mismo HTML que va a salir, en computadora, celular y modo oscuro, y su versión en texto plano.

// Cuenta los bloques de una plantilla, también los que están adentro de las secciones.
const cuantos = (p: Plantilla) => (p.secciones ?? []).reduce((n, s) => n + s.columnas.reduce((m, c) => m + c.bloques.length, 0), 0) || p.bloques.length;

// ---------- La lista (pestaña Plantillas) ----------

export function PlantillasPanel() {
  const { meta } = useMeta();
  const nav = useNavigate();
  const res = useAsync(() => http<{ plantillas: Plantilla[] }>('GET', '/marketing/plantillas'), []);
  const [pie, setPie] = useState(false);
  const puede = meta.me.role !== 'viewer';
  const ps = res.data?.plantillas ?? [];
  return (
    <>
      <p className="muted small" style={{ maxWidth: 760 }}>
        El contenido de los mails, armado con bloques. El encabezado con el logo, los colores y el pie legal los pone el Hub y no se tocan,
        así todos los mails salen con la marca y con lo que pide la ley.
      </p>
      <div className="row wrap" style={{ gap: 8, margin: '12px 0' }}>
        <span className="grow" />
        <button className="btn" onClick={() => setPie(true)}>Pie legal</button>
        {puede && <button className="btn" onClick={() => nav('/marketing/plantillas/nueva?ia=1')}>✨ Nueva con IA</button>}
        {puede && <button className="btn primary" onClick={() => nav('/marketing/plantillas/nueva')}><Icon name="plus" size={16} />Nueva plantilla</button>}
      </div>
      {res.error && <div className="panel panel-body muted">{res.error}</div>}
      {!res.data && !res.error && <Cargando />}
      {res.data && !ps.length && <div className="panel"><div className="panel-body muted">Todavía no hay plantillas.</div></div>}
      {ps.length > 0 && (
        <div className="table-wrap">
          <table className="grid">
            <thead><tr><th className="nosort">Nombre</th><th className="nosort">Asunto</th><th className="nosort num">Bloques</th><th className="nosort">Cambiada</th></tr></thead>
            <tbody>
              {ps.map((p) => (
                <tr key={p.id} onClick={() => nav(`/marketing/plantillas/${p.id}`)} style={{ cursor: 'pointer' }}>
                  <td><b>{p.nombre}</b></td>
                  <td className="small">{p.asunto}</td>
                  <td className="num">{cuantos(p)}</td>
                  <td className="small muted">{fmtDate(p.updated_at)}{p.quien ? ` · ${p.quien}` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pie && <PieLegal onClose={() => setPie(false)} />}
    </>
  );
}

// ---------- El pie legal (solo Admin lo cambia) ----------

interface Pie { razon_social: string; domicilio: string; motivos: Record<string, string>; sin_base: string }
function PieLegal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const res = useAsync(() => http<{ pie: Pie; normas: string[]; bases: Record<string, string>; puede_cambiar: boolean; cambios: Array<{ created_at: string; quien: string | null }> }>('GET', '/marketing/pie'), []);
  const [pie, setPie] = useState<Pie | null>(null);
  useEffect(() => { if (res.data) setPie(res.data.pie); }, [res.data]);
  const d = res.data;
  const puede = !!d?.puede_cambiar;
  return (
    <Modal title="Pie legal de los mails" wide onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>{puede ? 'Cancelar' : 'Cerrar'}</button>
      {puede && <button className="btn primary" onClick={async () => {
        try { await http('PUT', '/marketing/pie', pie); toast('Pie guardado'); onClose(); } catch (e) { toast((e as Error).message, true); }
      }}>Guardar</button>}
    </>}>
      {!d || !pie ? <Cargando chico /> : <>
        <p className="small muted" style={{ margin: 0 }}>
          Va al final de todos los mails y nadie lo saca. {puede ? 'Cada cambio queda registrado.' : 'Lo cambia un administrador.'} El texto lo tiene que revisar el abogado antes del primer envío.
        </p>
        <div className="row wrap">
          <label className="field" style={{ flex: 1 }}>Razón social<input className="input" disabled={!puede} value={pie.razon_social} onChange={(e) => setPie({ ...pie, razon_social: e.target.value })} /></label>
          <label className="field" style={{ flex: 2 }}>Domicilio legal<input className="input" disabled={!puede} value={pie.domicilio} placeholder="Sin esto no se puede mandar" onChange={(e) => setPie({ ...pie, domicilio: e.target.value })} /></label>
        </div>
        <div className="field">Por qué le llega, según la base de su permiso («Te escribe {pie.razon_social}, porque …»)
          {Object.entries(d.bases).map(([k, l]) => (
            <label key={k} className="row small" style={{ gap: 8, alignItems: 'center' }}><span style={{ width: 170, flex: 'none' }}>{l}</span>
              <input className="input" disabled={!puede} value={pie.motivos[k] ?? ''} onChange={(e) => setPie({ ...pie, motivos: { ...pie.motivos, [k]: e.target.value } })} /></label>
          ))}
          <label className="row small" style={{ gap: 8, alignItems: 'center' }}><span style={{ width: 170, flex: 'none' }}>Sin base cargada</span>
            <input className="input" disabled={!puede} value={pie.sin_base} onChange={(e) => setPie({ ...pie, sin_base: e.target.value })} /></label>
        </div>
        <div className="field">Las normas, transcriptas tal cual (no se editan)
          {d.normas.map((n) => <p key={n} className="small muted" style={{ margin: '4px 0' }}>{n}</p>)}
        </div>
        {d.cambios.length > 0 && <p className="small muted" style={{ margin: 0 }}>Último cambio: {fmtDate(d.cambios[0].created_at)}{d.cambios[0].quien ? `, ${d.cambios[0].quien}` : ''}.</p>}
      </>}
    </Modal>
  );
}

// ---------- El editor (/marketing/plantillas/:id): el de arrastrar y soltar (EditorMail.tsx, parte 4.2) ----------

export function EditorPlantillaPage() {
  const { id } = useParams();
  const nueva = id === 'nueva';
  const res = useAsync(() => (nueva ? Promise.resolve(null) : http<Plantilla>('GET', `/marketing/plantillas/${id}`)), [id]);
  if (res.error) return <div className="content"><div className="panel panel-body muted">{res.error}</div></div>;
  if (!nueva && !res.data) return <div className="content"><Cargando /></div>;
  const inicial: Plantilla = res.data ?? { nombre: '', asunto: '', preheader: '', bloques: [{ tipo: 'titulo', texto: 'Un título' }, { tipo: 'texto', texto: '{{nombre|Hola}}, contá acá la novedad.' }, { tipo: 'boton', texto: 'Ver más', url: 'https://formas.ar' }, { tipo: 'firma' }] };
  return <EditorMail key={nueva ? 'nueva' : String(res.data?.id)} inicial={inicial} />;
}
