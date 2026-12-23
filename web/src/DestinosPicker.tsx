import { useMemo, useRef, useState } from 'react';
import { useFloating } from './Select';
import { Icon } from './lib';
import { PROVINCIAS, localidadesDe } from './localidades';
import { limpiar, type DestinoExpreso } from './destinosExpreso';

// Elegir a qué provincias y localidades lleva un expreso (pedido de Rodrigo del 22/12/2026), del listado oficial de
// Georef. Un solo buscador: lo escrito encuentra provincias (se agrega la provincia entera) y localidades (con su
// provincia al lado, porque hay nombres repetidos). Lo elegido queda abajo en chips que se sacan con la ×. Lo que se
// había escrito a mano antes y no está en el listado aparece marcado, para cambiarlo por uno de la lista.
const clave = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

interface Opcion { provincia: string; localidad: string | null; texto: string }
let indice: Opcion[] | null = null;
function opciones(): Opcion[] {
  if (!indice) indice = PROVINCIAS.flatMap((p) => [{ provincia: p, localidad: null, texto: clave(p) },
    ...localidadesDe(p).map((l) => ({ provincia: p, localidad: l, texto: clave(l) }))]);
  return indice;
}

export function DestinosPicker({ valor, onChange }: { valor: DestinoExpreso[]; onChange: (v: DestinoExpreso[]) => void }) {
  const [q, setQ] = useState('');
  const [abierto, setAbierto] = useState(false);
  const [activo, setActivo] = useState(0);
  const campo = useRef<HTMLInputElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const { style } = useFloating(campo, pop, abierto && !!q.trim(), () => setAbierto(false), 300);
  const elegidos = useMemo(() => new Set(valor.map((d) => `${d.provincia}|${d.localidad ?? ''}`)), [valor]);
  const enteras = useMemo(() => new Set(valor.filter((d) => d.provincia && !d.localidad).map((d) => d.provincia)), [valor]);

  // Una localidad de una provincia que ya va entera se muestra apagada: así se entiende por qué no hace falta elegirla.
  const incluida = (o: Opcion) => !!o.localidad && enteras.has(o.provincia);

  // Primero las provincias, después las localidades que empiezan con lo escrito y al final las que lo contienen.
  const lista = useMemo(() => {
    const k = clave(q.trim());
    if (!k) return [];
    const r = opciones().filter((o) => o.texto.includes(k) && !elegidos.has(`${o.provincia}|${o.localidad ?? ''}`));
    const peso = (o: Opcion) => (incluida(o) ? 10 : 0) + (o.localidad ? 1 : 0) * 2 + (o.texto.startsWith(k) ? 0 : 1);
    return r.sort((a, b) => peso(a) - peso(b) || a.texto.localeCompare(b.texto)).slice(0, 40);
  }, [q, elegidos, enteras]);

  const agregar = (o: Opcion) => {
    if (incluida(o)) return;
    onChange(limpiar([...valor, { provincia: o.provincia, localidad: o.localidad }]));
    setQ(''); setActivo(0); campo.current?.focus();
  };
  const sacar = (i: number) => onChange(valor.filter((_, j) => j !== i));

  return (
    <div className="dx">
      <input ref={campo} className="input" value={q} placeholder="Buscar una provincia o una localidad…" aria-label="Agregar provincia o localidad"
        role="combobox" aria-expanded={abierto && lista.length > 0} aria-autocomplete="list"
        onChange={(e) => { setQ(e.target.value); setAbierto(true); setActivo(0); }} onFocus={() => setAbierto(true)} onBlur={() => setAbierto(false)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setActivo((a) => Math.min(a + 1, lista.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActivo((a) => Math.max(a - 1, 0)); }
          else if (e.key === 'Enter') { e.preventDefault(); if (lista[activo]) agregar(lista[activo]); }
          else if (e.key === 'Escape' && q) { e.stopPropagation(); setQ(''); }
          else if (e.key === 'Backspace' && !q && valor.length) sacar(valor.length - 1);
        }} />
      {valor.length > 0 && (
        <ul className="dx-elegidos" aria-label="Destinos elegidos">
          {valor.map((d, i) => (
            <li key={`${d.provincia}|${d.localidad}`} className={`dx-chip${d.provincia ? '' : ' fuera'}`}
              title={d.provincia ? undefined : 'Escrito a mano antes: no está en el listado. Sacalo y elegilo de la lista.'}>
              <span>{d.localidad ? <><b>{d.localidad}</b>{d.provincia && <span className="dx-prov">{d.provincia}</span>}</>
                : <><b>{d.provincia}</b><span className="dx-prov">toda la provincia</span></>}
                {!d.provincia && <span className="dx-prov">no está en el listado</span>}</span>
              <button type="button" onClick={() => sacar(i)} aria-label={`Sacar ${d.localidad ?? d.provincia}`}><Icon name="x" size={12} /></button>
            </li>
          ))}
        </ul>
      )}
      {valor.some((d) => !d.provincia) && <p className="small muted dx-aviso">Los marcados se escribieron a mano antes y no están en el listado: buscalos arriba para elegirlos bien. Si cambiás la lista, al guardar se sacan.</p>}
      {abierto && q.trim() && (
        <div ref={pop} className="select-pop" style={style} onMouseDown={(e) => e.preventDefault()}>
          <div className="select-list" role="listbox" aria-label="Provincias y localidades">
            {lista.map((o, i) => (
              <div key={`${o.provincia}|${o.localidad}`} role="option" aria-selected={false} aria-disabled={incluida(o) || undefined} className={`select-opt${i === activo ? ' act' : ''}${incluida(o) ? ' off' : ''}`}
                onMouseMove={() => setActivo(i)} onClick={() => agregar(o)}>
                <span className="select-text">{o.localidad ?? o.provincia}
                  <span className="dx-opt-sub">{o.localidad ? o.provincia : 'Toda la provincia'}</span></span>
                {incluida(o) && <span className="dx-incluida">Ya va con toda la provincia</span>}
              </div>
            ))}
            {!lista.length && <div className="select-empty">No hay provincias ni localidades con «{q.trim()}».</div>}
          </div>
        </div>
      )}
    </div>
  );
}
