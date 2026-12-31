import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Icon, leerDeFondo } from '../lib';
import type { Reunion } from './datos';
import * as g from './grabar';

// Quien graba la reunión de EOS y se fue a otra sección: sigue grabando, se ve abajo y vuelve con un clic (App.tsx).
export default function GrabandoAfuera() {
  const e = g.useGrabador(), ver = e.fase !== 'no' && !e.enSala, id = e.reunion;
  // Sin la pantalla de la reunión, alguien tiene que mirar si llegó al cierre o la pausaron.
  useEffect(() => {
    if (!ver || !id) return;
    const t = setInterval(() => leerDeFondo<Reunion & { ahora: string }>(`/eos/reuniones/${id}`).then((r) => g.segun(r, r.ahora), () => undefined), 5000);
    return () => clearInterval(t);
  }, [ver, id]);
  if (!ver) return null;
  return (
    <div className="llamada-chica" role="status" data-no-interrumpir>
      <Icon name={e.fase === 'graba' ? 'mic' : 'pausa'} size={18} />
      <div className="llamada-chica-txt"><b>{e.fase === 'graba' ? 'Grabando la reunión de EOS' : 'Grabación en pausa'}</b>{(e.error || e.mudo) && <span className="small">{e.error || 'No llega sonido.'}</span>}</div>
      <Link className="btn sm" to={`/eos?e=${e.equipo}&t=reunion`}>Volver</Link>
    </div>
  );
}
