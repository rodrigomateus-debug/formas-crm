import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { Cargando, cabecerasVerComo, esMarketing, http, Icon, recordUrl, useAsync, useMeta, useToast, type CrmRecord } from '../lib';
import { Beta } from '../beta';
import { contarEnvio } from '../sinGuardar';
import { Modal } from '../components';
import { MenuMas } from '../MenuMas';
import { BotonArchivos, SoltarBocetos } from './Bocetos';
import { ACEPTA_LOGOS, LogoVisor, TarjetaLogo, subirLogo, useLogos, type Logo } from './Logos';
import { MarcaNombre, type Marca } from './MarcaNombre';
import { DeLaMarca, OrdenarAnterior, type Que } from './MarcaTodo';

// «Marcas» en la ficha de la empresa (docs/MARCAS.md): las unidades de negocio de un mismo cliente, cada una con sus logos y su imagen. No son
// las razones sociales («Empresas del grupo») ni las marcas de los productos.
interface Propuesta { nombre: string; origen: string | null }
interface Datos { empresa_id: number; empresa: string; marcas: Array<Marca & { logos: number; contactos: number; negocios: number }>; propuestas: Propuesta[]; puede: boolean }
const PNG = 'image/png,image/jpeg,image/webp';
const confirmadas = (n: number) => (n ? `${n} ${n === 1 ? 'marca confirmada' : 'marcas confirmadas'}` : 'Listo');

export function MarcasEmpresa({ empresa, onChange }: { empresa: CrmRecord; onChange: () => void }) {
  const { meta } = useMeta();
  const toast = useToast();
  const base = `/records/company/${empresa.id}/marcas`;
  const res = useAsync(() => http<Datos>('GET', base), [empresa.id]);
  const logos = useLogos('company', empresa.id);
  const [nueva, setNueva] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [ver, setVer] = useState<Logo | null>(null);
  const [queVer, setQueVer] = useState<Record<number, Que>>({});   // qué se mira de cada marca; sin elegir, sus logos
  const [version, setVersion] = useState(0);
  const [renombrar, setRenombrar] = useState<Marca | null>(null);
  const d = res.data;
  if (!d) return <div className="panel-body">{res.error ? <p role="alert">{res.error} <button className="btn sm" onClick={res.reload}>Reintentar</button></p> : <Cargando />}</div>;

  const puedeLogos = meta.me.role !== 'viewer' && !meta.real_user;
  const hacer = async (que: () => Promise<Datos>, listo: string) => {
    setOcupado(true);
    try { await que(); toast(listo); res.reload(); logos.reload(); setVersion((v) => v + 1); onChange(); return true; } catch (e) { toast((e as Error).message, true); return false; } finally { setOcupado(false); }
  };
  const agregar = async () => { if (nueva.trim() && await hacer(() => http<Datos>('POST', base, { agregar: [nueva] }), `Marca ${nueva.trim()} agregada`)) setNueva(''); };
  const subir = async (files: File[], marca: Marca | null) => {
    setOcupado(true);
    let ok = 0;
    for (const f of files) { try { await subirLogo('company', empresa.id, f, { marcaId: marca?.id }); ok++; } catch (e) { toast(`${f.name}: ${(e as Error).message}`, true); } }
    setOcupado(false);
    if (ok) { toast(ok === 1 ? 'Logo guardado' : `${ok} logos guardados`); logos.reload(); res.reload(); }
  };
  const imagen = (m: Marca, file: File) => hacer(async () => {
    const fd = new FormData(); fd.append('foto', file);
    const r = await contarEnvio(fetch(`/api/marcas/${m.id}/imagen`, { method: 'POST', body: fd, credentials: 'same-origin', headers: cabecerasVerComo() }));
    const data = await r.json().catch(() => null) as (Datos & { error?: string }) | null;
    if (!r.ok || !data) throw new Error(data?.error ?? `Error ${r.status}`);
    return data;
  }, `${m.nombre} se muestra con su imagen`);
  const quitar = (m: Marca) => {
    if (!confirm(`¿Quitar la marca ${m.nombre}? Sus logos quedan como generales de la empresa, y sus contactos y negocios, sin marca. Si la agregás de nuevo, vuelve con su imagen, sus contactos y sus negocios.`)) return;
    void hacer(() => http<Datos>('DELETE', `/marcas/${m.id}`), `${m.nombre} quitada`);
  };

  const todos = logos.data?.logos ?? [], ids = new Set(d.marcas.map((m) => m.id));
  const generales = todos.filter((l) => l.marca_id == null || !ids.has(l.marca_id));
  const grilla = (lista: Logo[], marca: Marca | null) => (
    <SoltarBocetos className="logo-grilla soltar" onArchivos={(f) => puedeLogos && logos.data?.configurado && void subir(f, marca)} aviso={marca ? `Soltá los logos de ${marca.nombre}` : 'Soltá los logos acá'}>
      {lista.map((l) => <TarjetaLogo key={l.id} logo={l} onClick={() => setVer(l)} />)}
      {puedeLogos && logos.data?.configurado && <BotonArchivos className="logo-op logo-op-nuevo marca-subir" accept={ACEPTA_LOGOS} onArchivos={(f) => void subir(f, marca)} disabled={ocupado}
        title="AI, EPS, CDR, SVG o PDF en curvas; también podés soltarlos encima"><Icon name="upload" size={18} />Subir logo</BotonArchivos>}
      {!lista.length && !(puedeLogos && logos.data?.configurado) && <span className="muted small">Sin logos</span>}
    </SoltarBocetos>
  );

  return (
    <div className="panel-body marcas">
      {!!d.propuestas.length && <Confirmar propuestas={d.propuestas} ocupado={ocupado}
        onListo={(agregar, descartar) => void hacer(() => http<Datos>('POST', base, { agregar, descartar }), confirmadas(agregar.length))} />}
      {d.puede && <form className="marcas-nueva" onSubmit={(e) => { e.preventDefault(); void agregar(); }}>
        <input className="input" value={nueva} maxLength={80} aria-label="Nueva marca" placeholder="Nueva marca" onChange={(e) => setNueva(e.target.value)} />
        <button className="btn" disabled={ocupado || !nueva.trim()}><Icon name="plus" size={14} />Agregar</button><Beta de="marcas-cliente" />
      </form>}
      {!d.marcas.length && !d.propuestas.length && <p className="muted">{d.puede ? 'Si le vendés a varias marcas de esta empresa, agregalas acá: cada una junta sus logos, contactos, negocios y bocetos.' : 'No tiene marcas cargadas.'}</p>}
      {d.puede && !!d.marcas.length && <OrdenarAnterior empresaId={empresa.id} version={version} onListo={() => { res.reload(); setVersion((v) => v + 1); onChange(); }} />}
      {d.marcas.map((m) => (
        <section key={m.id} className="marca" aria-label={m.nombre}>
          <div className="marca-cab">
            <h3><MarcaNombre marca={m} grande /></h3>
            {m.company_id !== empresa.id && <Link className="small muted" to={recordUrl('company', m.company_id)}>de {m.empresa}</Link>}
            <span className="grow" />
            {d.puede && m.company_id === empresa.id && <BotonArchivos accept={PNG} multiple={false} onArchivos={(f) => void imagen(m, f[0])}
              disparador={(elegir) => <>
                {!m.imagen && <button type="button" className="btn ghost sm" disabled={ocupado} onClick={elegir} title="PNG, mejor con fondo transparente, hasta 2 MB. Se muestra en lugar del nombre."><Icon name="upload" size={14} />Subir imagen</button>}
                <MenuMas label={`Acciones de ${m.nombre}`} ancho={220} items={[
                  { label: 'Cambiar el nombre', icon: 'edit', onClick: () => setRenombrar(m) },
                  ...(m.imagen ? [{ label: 'Cambiar la imagen', icon: 'upload', onClick: elegir },
                    { label: 'Mostrar el nombre', icon: 'x', title: 'Saca la imagen', onClick: () => void hacer(() => http<Datos>('DELETE', `/marcas/${m.id}/imagen`), `${m.nombre} se muestra con su nombre`) }] : []),
                  { label: 'Quitar la marca', icon: 'trash', danger: true, onClick: () => quitar(m) },
                ]} />
              </>}>{null}</BotonArchivos>}
          </div>
          <div className="seg marca-que" role="group" aria-label={`Qué ver de ${m.nombre}`}>
            {([['logos', 'Logos', todos.filter((l) => l.marca_id === m.id).length], ['contactos', 'Contactos', m.contactos], ['negocios', 'Negocios', m.negocios], ...(esMarketing(meta.me) ? [] : [['bocetos', 'Bocetos', 0]])] as Array<[Que | 'logos', string, number]>).map(([k, t, n]) => {
              const on = (queVer[m.id] ?? 'logos') === k;
              return <button key={k} type="button" className={on ? 'on' : ''} aria-pressed={on} onClick={() => setQueVer((v) => { const s = { ...v }; if (k === 'logos') delete s[m.id]; else s[m.id] = k; return s; })}>{t}{n > 0 && <span className="muted"> {n}</span>}</button>;
            })}
          </div>
          {queVer[m.id] ? <DeLaMarca marca={m} que={queVer[m.id]} version={version} /> : grilla(todos.filter((l) => l.marca_id === m.id), m)}
        </section>
      ))}
      {!!d.marcas.length && !!generales.length && <section className="marca" aria-label="Logos generales">
        <div className="marca-cab"><h3>Generales de la empresa</h3></div>
        {grilla(generales, null)}
      </section>}
      {ver && <LogoVisor logo={ver} marcas={d.marcas} puedeEditar={puedeLogos} onClose={() => setVer(null)} onCambio={() => { logos.reload(); res.reload(); }}
        onImagen={d.puede ? (m, l) => hacer(() => http<Datos>('POST', `/marcas/${m.id}/imagen`, { logo_id: l.id }), `${m.nombre} se muestra con su imagen`) : undefined} />}
      {renombrar && <Renombrar marca={renombrar} onClose={() => setRenombrar(null)}
        onListo={async (nombre) => { if (await hacer(() => http<Datos>('PATCH', `/marcas/${renombrar.id}`, { nombre }), 'Nombre guardado')) setRenombrar(null); }} />}
    </div>
  );
}

function Renombrar({ marca, onClose, onListo }: { marca: Marca; onClose: () => void; onListo: (n: string) => void }) {
  const [n, setN] = useState(marca.nombre);
  return createPortal(<Modal title={`Nombre de ${marca.nombre}`} onClose={onClose} footer={<>
    <button type="button" className="btn" onClick={onClose}>Cancelar</button>
    <button type="submit" form="renombrar-marca" className="btn primary" disabled={!n.trim() || n.trim() === marca.nombre}>Guardar</button></>}>
    <form id="renombrar-marca" onSubmit={(e) => { e.preventDefault(); onListo(n); }}>
      <label className="field">Nombre<input className="input" autoFocus value={n} maxLength={80} onChange={(e) => setN(e.target.value)} /></label></form>
  </Modal>, document.body);
}

// Las propuestas, todas marcadas: se destilda la que no va y se confirma de una vez. Las destildadas no se vuelven a proponer.
function Confirmar({ propuestas, ocupado, onListo, titulo }: { propuestas: Propuesta[]; ocupado: boolean; onListo: (agregar: string[], descartar: string[]) => void; titulo?: React.ReactNode }) {
  const [no, setNo] = useState<Set<string>>(new Set());
  const si = propuestas.filter((p) => !no.has(p.nombre)).map((p) => p.nombre);
  return (
    <section className="marcas-confirmar">
      {titulo ?? <h3>¿Son marcas de esta empresa?</h3>}
      <div className="marcas-lista">{propuestas.map((p) => (
        <label key={p.nombre}><input type="checkbox" checked={!no.has(p.nombre)}
          onChange={(e) => setNo((s) => { const n = new Set(s); if (e.target.checked) n.delete(p.nombre); else n.add(p.nombre); return n; })} />
          <span><b>{p.nombre}</b>{p.origen && <span className="small muted">{p.origen}</span>}</span></label>))}</div>
      <button type="button" className={`btn sm${si.length ? ' primary' : ''}`} disabled={ocupado} onClick={() => onListo(si, propuestas.filter((p) => no.has(p.nombre)).map((p) => p.nombre))}>
        {si.length ? si.length === 1 ? 'Confirmar' : `Confirmar las ${si.length}` : 'Ninguna es una marca'}</button>
    </section>
  );
}

// En la lista de Empresas: las marcas que el Hub encontró en las empresas de cada una, para confirmarlas de una vez. Sin nada pendiente, no se ve.
interface Pendientes { empresas: Array<{ id: number; nombre: string; de: string | null; propuestas: Propuesta[] }> }
export function MarcasPendientes() {
  const { meta } = useMeta();
  const toast = useToast();
  const admin = meta.me.role === 'admin';
  const [todas, setTodas] = useState(admin);
  const [abierto, setAbierto] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const res = useAsync(() => http<Pendientes>('GET', `/marcas/pendientes${todas ? '?todas=1' : ''}`), [todas]);
  const lista = res.data?.empresas ?? [];
  if (!abierto && !lista.length) return null;
  const guardar = async (id: number, agregar: string[], descartar: string[]) => {
    setOcupado(true);
    try {
      await http('POST', `/records/company/${id}/marcas`, { agregar, descartar });
      res.reload(); toast(confirmadas(agregar.length));
    } catch (e) { toast((e as Error).message, true); } finally { setOcupado(false); }
  };
  return (
    <>
      <button type="button" className="btn" onClick={() => setAbierto(true)} title="El Hub encontró posibles marcas en los negocios y logos de estas empresas">Marcas para confirmar <span className="muted">{lista.length}</span></button>
      {abierto && createPortal(<Modal wide title="Marcas para confirmar" tag={<Beta de="marcas-cliente" />} onClose={() => setAbierto(false)}>
        <p className="muted" style={{ margin: 0 }}>Salen de los negocios, logos y contactos de cada empresa. Destildá lo que no sea una marca y confirmá: recién ahí aparecen en la ficha.</p>
        {admin && <div className="seg" style={{ alignSelf: 'flex-start' }} role="group" aria-label="De quién"><button type="button" className={todas ? '' : 'on'} aria-pressed={!todas} onClick={() => setTodas(false)}>Mis empresas</button>
          <button type="button" className={todas ? 'on' : ''} aria-pressed={todas} onClick={() => setTodas(true)}>Todas</button></div>}
        {res.loading && !res.data ? <Cargando /> : !lista.length ? <p className="muted">No queda ninguna para confirmar.</p>
          : lista.map((e) => <Confirmar key={e.id} propuestas={e.propuestas} ocupado={ocupado} onListo={(si, no) => void guardar(e.id, si, no)}
            titulo={<h3><Link to={recordUrl('company', e.id)}>{e.nombre}</Link>{todas && e.de && <span className="small muted"> {e.de}</span>}</h3>} />)}
      </Modal>, document.body)}
    </>
  );
}
