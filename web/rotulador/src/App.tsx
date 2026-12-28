import { useCallback, useEffect, useState } from 'react';
import { AvisoError, Cargando, http, Icon, useMeta } from '../../src/lib';
import { Beta } from '../../src/beta';
import { Pdv } from './Pdv';
import { enBlanco, limpiarBorradores, type DatosPdv } from './entregas';

// Rotulador (28/12/2026; docs/ROTULOS.md): los rótulos de las cajas eligiendo solo el PDV. Viene todo cargado del Hub y se puede
// cambiar todo, sin tocar el pedido. La dirección lleva el PDV (/rotulador/?pdv=123), así se puede abrir o mandar directo.
interface Fila { pdv: string; cliente: string; unidad: string; fecha: string | null; entregado: boolean }
const pdvDeLaUrl = () => new URLSearchParams(window.location.search).get('pdv')?.replace(/\D/g, '') || null;
const A_MANO: DatosPdv = { pdv: '', cliente: '', unidad: '', hoy: '', entregas: [] };
export const dia = (f: string) => new Date(`${f}T12:00:00`).toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/[.,]/g, '');

export default function App() {
  const { meta } = useMeta();
  const [pdv, setPdv] = useState(pdvDeLaUrl);
  const [aMano, setAMano] = useState<DatosPdv | null>(null);
  useEffect(() => {
    limpiarBorradores();
    const volver = () => { setPdv(pdvDeLaUrl()); setAMano(null); };
    window.addEventListener('popstate', volver);
    return () => window.removeEventListener('popstate', volver);
  }, []);
  const ir = (n: string | null) => {
    window.history.pushState(null, '', n ? `?pdv=${n}` : window.location.pathname);
    setPdv(n); setAMano(null); window.scrollTo(0, 0);
  };
  return (
    <div className="rtl">
      <header className="rtl-top">
        <button type="button" className="rtl-marca" onClick={() => ir(null)} aria-label="Rotulador, elegir un PDV"><img src="/formas-logo-white.png" alt="" /><span>Rotulador</span></button>
        <Beta de="rotulador" />
        <div className="rtl-derecha"><span className="rtl-quien">{meta.me.name}</span>
        <a href="/" title="Ir al Hub">Hub</a>
        <a href="/auth/salir" title="Salir, para que entre otra persona">Salir</a></div>
      </header>
      <main>
        {aMano ? <Pdv key="a-mano" datos={aMano} inicial={[enBlanco()]} onVolver={() => ir(null)} />
          : pdv ? <CargarPdv key={pdv} pdv={pdv} onVolver={() => ir(null)} onAMano={() => setAMano({ ...A_MANO, pdv })} />
            : <Elegir onElegir={ir} onAMano={() => setAMano(A_MANO)} />}
      </main>
    </div>
  );
}

function Elegir({ onElegir, onAMano }: { onElegir: (pdv: string) => void; onAMano: () => void }) {
  const [q, setQ] = useState('');
  const [r, setR] = useState<{ q: string; proximas: boolean; pdvs: Fila[] } | null>(null);
  const [error, setError] = useState('');
  const [vez, setVez] = useState(0);
  const texto = q.trim();
  useEffect(() => {
    let vivo = true;
    const t = window.setTimeout(() => {
      http<{ proximas: boolean; pdvs: Fila[] }>('GET', `/deposito/rotulador?q=${encodeURIComponent(texto)}`)
        .then((x) => { if (vivo) { setR({ ...x, q: texto }); setError(''); } }, (e: Error) => { if (vivo) setError(e.message); });
    }, texto ? 250 : 0);
    return () => { vivo = false; window.clearTimeout(t); };
  }, [texto, vez]);
  const listo = r?.q === texto;
  return (
    <section className="rtl-elegir">
      <h1>¿De qué PDV son las cajas?</h1>
      <form onSubmit={(e) => { e.preventDefault(); const solo = /^\d{3,}$/.test(texto) ? r?.pdvs.find((p) => p.pdv.replace(/^0+/, '') === texto.replace(/^0+/, '')) : null; if (solo) onElegir(solo.pdv); else if (listo && r?.pdvs.length === 1) onElegir(r.pdvs[0].pdv); }}>
        <label className="rtl-buscar"><Icon name="search" size={20} />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Número de PDV o cliente" aria-label="Número de PDV o cliente" autoComplete="off" /></label>
      </form>
      <button type="button" className="btn" onClick={onAMano}><Icon name="plus" size={16} />Hacer un rótulo en blanco</button>
      {error ? <AvisoError mensaje={error} reintentar={() => setVez(vez + 1)} /> : !r || !listo ? <Cargando chico texto="Buscando los PDV…" /> : <>
        <h2>{r.proximas ? 'Salen en estos días' : 'Resultados'}</h2>
        {r.pdvs.length ? <ul className="rtl-pdvs">{r.pdvs.map((p) => (
          <li key={p.pdv}><button type="button" onClick={() => onElegir(p.pdv)}>
            <b>{p.pdv.replace(/^0+(?=\d)/, '')}</b><span className="rtl-cliente">{p.cliente || 'Sin cliente'}<small>{p.unidad}</small></span>
            <span className="rtl-fecha">{p.entregado ? 'Entregado' : p.fecha ? dia(p.fecha) : 'Sin fecha'}</span></button></li>))}</ul>
          : <p className="rtl-nota">{r.proximas ? 'No hay entregas con fecha en estos días. Buscá el PDV por número o por cliente.' : texto.length < 2 ? 'Seguí escribiendo.' : 'No hay ningún PDV con eso.'}</p>}
      </>}
    </section>
  );
}

function CargarPdv({ pdv, onVolver, onAMano }: { pdv: string; onVolver: () => void; onAMano: () => void }) {
  const [datos, setDatos] = useState<DatosPdv | null>(null);
  const [error, setError] = useState<{ mensaje: string; noEsta: boolean } | null>(null);
  const pedir = useCallback(() => {
    setError(null);
    http<DatosPdv>('GET', `/deposito/rotulador/pdv?pdv=${pdv}`).then(setDatos, (e: Error & { status?: number }) => setError({ mensaje: e.message, noEsta: e.status === 404 || /^No está el PDV/.test(e.message) }));
  }, [pdv]);
  useEffect(pedir, [pedir]);
  if (error) return <section className="rtl-elegir">
    {error.noEsta ? <div role="alert"><h1>{error.mensaje.replace(/\.$/, '')}</h1><p className="rtl-nota">Revisá el número. Si todavía no se cargó, podés armar el rótulo a mano.</p></div> : <AvisoError mensaje={error.mensaje} reintentar={pedir} />}
    <div className="rtl-botones"><button type="button" className="btn primary" onClick={onVolver}>Elegir otro PDV</button>
      {error.noEsta && <button type="button" className="btn" onClick={onAMano}>Armar el rótulo a mano</button>}</div>
  </section>;
  if (!datos) return <Cargando texto={`Cargando el PDV ${pdv}…`} />;
  return <Pdv datos={datos} onVolver={onVolver} />;
}
