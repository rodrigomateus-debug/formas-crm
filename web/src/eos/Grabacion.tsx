import { useEffect, useRef, useState } from 'react';
import { Nivel, SelectorMic, useMicrofonos } from '../CharlaLlamada';
import { Icon, useToast } from '../lib';
import { CIERRE, reloj } from '../../../src/eosReglas';
import type { Eos, Reunion } from './datos';
import * as g from './grabar';
import { ICONO } from './iconos';

// Lo que se ve de la grabación (docs/EOS.md, «Grabación y repaso»): el micrófono antes de empezar y, durante la reunión, el aviso
// de que se está grabando, en todas las pantallas. La grabadora está en grabar.ts.

const QUIERE = 'eos-grabar';
export const quiereGrabar = () => { try { return localStorage.getItem(QUIERE) !== 'no'; } catch { return true; } };
export const recordarGrabar = (v: boolean) => { try { if (v) localStorage.removeItem(QUIERE); else localStorage.setItem(QUIERE, 'no'); } catch { /* sin memoria: la próxima vuelve a «Sí» */ } };

function Oye() {
  const v = g.useNivel(), { mudo } = g.useGrabador();
  return <div className="eq-oye"><Nivel valor={v} bajo={mudo} /></div>;
}
// El micrófono de esta compu, con su nivel, y el sonido del Meet si hay alguien a distancia.
export function PanelMic({ meet }: { meet: boolean }) {
  const e = g.useGrabador(), mics = useMicrofonos(), toast = useToast(), oyo = useRef(false), nivel = g.useNivel();
  if (nivel > 0.05) oyo.current = true;
  const abrir = async (id = mics.elegido) => { oyo.current = false; try { await g.preparar(id); await mics.cargar(); } catch (x) { toast((x as Error).message, true); } };
  // Con el permiso ya dado se abre solo, y si se va sin empezar se suelta.
  useEffect(() => {
    void g.permisoDado().then((si) => { if (si && !g.grabador().listo) void abrir(); });
    return () => { if (g.grabador().fase === 'no') g.soltar(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <>
      <div className="eq-it eq-envuelve">
        {e.listo ? <><div className="grow"><SelectorMic lista={mics.lista} elegido={mics.elegido} onElegir={(id) => { mics.elegir(id); void abrir(id); }} /><Oye /></div>
          <span className={`tag ${oyo.current ? 'ok' : 'warn'}`} role="status">{oyo.current ? 'Se escucha' : 'No llega sonido'}</span></>
          : <><Icon name={ICONO.grabar} size={18} /><div className="grow">Micrófono de esta compu<div className="small muted">{e.error || 'Tiene que estar cerca de todos.'}</div></div><button type="button" className="btn" onClick={() => abrir()}>Probar el micrófono</button></>}
      </div>
      {meet && <div className="eq-it eq-envuelve"><Icon name={ICONO.sonido} size={18} /><div className="grow">Sonido del Meet<div className="small muted">{g.sePuedeSumarMeet() ? 'Elegí la pestaña del Meet y dejá marcado «Compartir también el audio de la pestaña».' : 'Este navegador no puede tomarlo: abrí el Hub en Chrome o Edge.'}</div></div>
        {e.meet ? <span className="tag ok">Sumado</span> : <button type="button" className="btn" disabled={!g.sePuedeSumarMeet()} onClick={() => g.sumarMeet().then(() => mics.cargar(), (x: Error) => toast(x.message, true))}>Sumar el sonido</button>}</div>}
    </>
  );
}

// En la reunión: si se graba, cuánto lleva y cómo pausarla. Pausar puede cualquiera; seguir, la compu que graba.
export function Grabando({ t, r, ahora }: { t: Eos; r: Reunion; ahora: number }) {
  const e = g.useGrabador(), toast = useToast(), x = r.grabacion, aca = e.reunion === r.id && e.fase !== 'no', [va, setVa] = useState(false);
  useEffect(() => { g.enSala(true); return () => g.enSala(false); }, []);
  useEffect(() => { g.segun(r, t.ahora); }, [r, t.ahora]);
  const corto = !aca && g.seCorto(r, t.graba_at, ahora), graba = x?.estado === 'grabando' && !corto, lleva = x ? x.segundos + (graba && x.tramo_desde ? Math.max(0, Math.floor((ahora - Date.parse(x.tramo_desde)) / 1000)) : 0) : 0;
  const seguir = async () => { setVa(true); try { await g.empezar(r.id, t.equipo.id); } catch (y) { toast((y as Error).message, true); } setVa(false); };
  // Se recargó la pestaña que grababa: vuelve sola si el navegador deja.
  useEffect(() => { if (r.conduce && !aca && x?.estado === 'grabando' && !x.meet && !r.pausada_at && g.eraEsta(r.id)) void g.permisoDado().then((si) => (si ? g.empezar(r.id, t.equipo.id) : undefined)).catch(() => undefined); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  if (r.paso === CIERRE || (!x && !(r.conduce && t.puede_grabar && g.sePuedeGrabar()))) return null;
  if (graba) return <span className="eq-graba" title="Se graba para el repaso de Claude. El audio se borra después."><i />Grabando <b className="eq-num">{reloj(lleva)}</b><button type="button" className="eq-lk" onClick={() => (aca ? g.pausar() : t.hacer('POST', `/eos/reuniones/${r.id}/grabacion/pausar`))}>Pausar</button></span>;
  const puede = r.conduce && !r.pausada_at && g.sePuedeGrabar(), dice = corto ? 'Se cortó la grabación' : x ? 'Grabación en pausa' : 'Sin grabar';
  return <span className={`eq-graba${corto ? ' mal' : ' no'}`}><Icon name={corto ? 'alert' : x ? 'pausa' : ICONO.grabar} size={14} />{dice}{puede && <button type="button" className="eq-lk" disabled={va} onClick={seguir}>{!x ? 'Grabar' : aca ? 'Seguir' : 'Seguir acá'}</button>}</span>;
}
// Abajo del reloj, solo en la compu que graba y solo si hay algo que arreglar.
export function AvisoGraba({ r }: { r: Reunion }) {
  const e = g.useGrabador(), toast = useToast();
  if (e.reunion !== r.id) return null;
  if (e.fase === 'graba' && e.mudo) return <div className="eq-alerta" role="alert"><Icon name="alert" size={17} /><span className="grow">Hace 30 segundos que no llega sonido. La reunión sigue, pero no se está grabando lo que hablan.</span><button type="button" className="btn sm" onClick={() => g.preparar().catch((x: Error) => toast(x.message, true))}>Probar el micrófono</button></div>;
  if (e.error) return <div className="eq-alerta" role="alert"><Icon name="alert" size={17} /><span className="grow">{e.error}</span>{!e.meet && r.modo === 'distancia' && e.fase === 'graba' && g.sePuedeSumarMeet() && <button type="button" className="btn sm" onClick={() => g.sumarMeet().then((ok) => ok && g.sinError(), (x: Error) => toast(x.message, true))}>Sumar el sonido</button>}<button type="button" className="btn ghost sm" onClick={g.sinError}>Listo</button></div>;
  if (e.pendientes > 3) return <div className="eq-alerta suave" role="status"><Icon name="alert" size={17} /><span className="grow">Internet está lento. La grabación se guarda en esta compu y se manda sola: no cierres la pestaña.</span></div>;
  return null;
}
