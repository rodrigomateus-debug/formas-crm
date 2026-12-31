import { useState } from 'react';
import { http, Icon, useAsync, useToast } from '../lib';
import { MenuMas } from '../MenuMas';
import { MarcaNombre, type Marca } from './MarcaNombre';

// De qué marca del cliente es un contacto o un negocio (docs/MARCAS.md). El Hub la sugiere y la persona la confirma con un clic. Si la empresa no
// tiene marcas, no se ve nada.
type Corta = Pick<Marca, 'id' | 'nombre' | 'imagen'>;
interface Datos { marcas: Corta[]; sugeridas: Array<{ marca: Corta; motivo: string }>; opciones: Corta[]; puede: boolean }

// `clave`: lo que cambia las opciones o la sugerencia (el nombre, el cargo, las empresas y los contactos).
export function MarcaRegistro({ type, id, clave, onChange }: { type: 'contact' | 'deal'; id: number; clave: string; onChange?: () => void }) {
  const toast = useToast();
  const ruta = `/records/${type}/${id}/marcas`;
  const res = useAsync(() => http<Datos>('GET', ruta), [type, id, clave]);
  const [ocupado, setOcupado] = useState(false);
  const d = res.data;
  if (!d?.marcas || (!d.marcas.length && !(d.puede && d.opciones.length))) return null;
  const cambiar = async (b: { agregar?: number[]; quitar?: number[] }, listo: string) => {
    setOcupado(true);
    try { await http('POST', ruta, b); toast(listo); res.reload(); onChange?.(); } catch (e) { toast((e as Error).message, true); } finally { setOcupado(false); }
  };
  const ids = d.sugeridas.map((s) => s.marca.id), tiene = new Set(d.marcas.map((m) => m.id));
  return (
    <div className="rec-marca" role="group" aria-label="Marca del cliente">
      {d.marcas.map((m) => <MarcaNombre key={m.id} marca={m} />)}
      {!!d.sugeridas.length && <>
        <span className="rec-marca-sug"><span className="small muted">¿Es de</span>{d.sugeridas.map((s) => <MarcaNombre key={s.marca.id} marca={s.marca} />)}<span className="small muted">?</span></span>
        <span className="small muted rec-marca-motivo">{d.sugeridas[0].motivo}</span>
        <button type="button" className="btn sm" disabled={ocupado} onClick={() => void cambiar({ agregar: ids }, 'Marca guardada')}>Sí</button>
        <button type="button" className="btn sm" disabled={ocupado} onClick={() => void cambiar({ quitar: ids }, 'No se vuelve a sugerir')}>No</button>
      </>}
      {d.puede && <MenuMas label="Cambiar la marca" ancho={220} boton={{ className: 'btn ghost sm', title: 'De qué marca del cliente es', contenido: d.marcas.length ? <Icon name="edit" size={13} /> : <><Icon name="plus" size={13} />{d.sugeridas.length ? 'Otra' : 'Marca'}</> }}
        items={[...d.marcas.map((m) => ({ label: `Quitar ${m.nombre}`, icon: 'x', onClick: () => void cambiar({ quitar: [m.id] }, `${m.nombre} quitada`) })),
          ...d.opciones.filter((m) => !tiene.has(m.id)).map((m) => ({ label: m.nombre, icon: 'plus', onClick: () => void cambiar({ agregar: [m.id] }, `Es de ${m.nombre}`) }))]} />}
    </div>
  );
}
