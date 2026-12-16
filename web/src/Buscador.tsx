import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useConsulta, qs, useMeta, useDebounced, recordUrl, OBJECTS, Icon, esOperaciones, type CrmRecord, type ObjectType } from './lib';
import { Avatar, UserChip } from './components';

// El buscador de arriba (Ctrl+K), en el escritorio y en la versión celular. Va aparte de App.tsx para que el celular no
// tenga que bajar todo el escritorio para usarlo.

// En el buscador se encuentra todo; los que no son clientes llevan su marca (tipo de relación, relacion.ts).
// En el perfil Ventas, los contactos y empresas de otra vendedora vienen marcados «ajeno» (solo el nombre y de quién es).
type Encontrado = CrmRecord & { ajeno?: boolean };
const RELACION_MARCA: Record<string, string> = { proveedor: 'Proveedor', equipo: 'Equipo Formas', otro: 'Otro' };

// Si se buscó un número (6 dígitos o más), el teléfono del registro que coincide, para mostrarlo abajo del nombre en vez
// del mail: así se ve por qué apareció. Se compara por los últimos 8 dígitos (o 6), que no cambian con el 0, el 15 o el +54 9.
const CAMPO_TELEFONO = /phone|tel[eé]fono|celular|whatsapp|movil|móvil/i;
function telefonoQueCoincide(r: CrmRecord, q: string): string | null {
  const cola = q.replace(/\D/g, '');
  if (cola.length < 6) return null;
  const tels = Object.entries(r.props).filter(([k, v]) => CAMPO_TELEFONO.test(k) && (typeof v === 'string' || typeof v === 'number') && String(v).replace(/\D/g, '').length >= 6)
    .map(([, v]) => String(v));
  const con = (largo: number) => tels.find((t) => t.replace(/\D/g, '').includes(cola.slice(-largo)));
  return (cola.length >= 8 ? con(8) : undefined) ?? con(6) ?? null;
}

export function GlobalSearch({ corto }: { corto?: boolean }) {
  const operaciones = esOperaciones(useMeta().meta.me);
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 200);
  const [open, setOpen] = useState(false);
  const [indice, setIndice] = useState(0);
  const listaId = useId();
  const visible = open && q.trim().length >= 2;
  const { data: res, error, loading, reload } = useConsulta<Record<ObjectType, Encontrado[]>>(
    visible && q === dq ? `/search${qs({ q: dq })}` : null,
  );
  const navigate = useNavigate();
  const ref = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const k = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !document.querySelector('[aria-modal="true"]')) { e.preventDefault(); input.current?.focus(); setOpen(true); }
    };
    document.addEventListener('mousedown', h);
    window.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); window.removeEventListener('keydown', k); };
  }, []);
  const go = (t: ObjectType, id: number) => { setOpen(false); setQ(''); setIndice(0); navigate(recordUrl(t, id)); };
  const all = res ? (Object.entries(res) as Array<[ObjectType, Encontrado[]]>).filter(([, l]) => l.length) : [];
  const opciones = all.flatMap(([tipo, lista]) => lista.filter((r) => !r.ajeno).map((r) => ({ tipo, id: r.id })));
  const activa = opciones[indice] ?? opciones[0];
  const opcionId = (tipo: ObjectType, id: number) => `${listaId}-${tipo}-${id}`;
  const activaId = activa && opcionId(activa.tipo, activa.id);
  useEffect(() => {
    if (activaId) document.getElementById(activaId)?.scrollIntoView({ block: 'nearest' });
  }, [activaId]);
  return (
    <div className="gsearch" ref={ref} onBlur={(e) => {
      if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
    }}>
      <div className="search"><Icon name="search" />
        <input ref={input} className="input" role="combobox" aria-label="Buscar en el Hub" aria-autocomplete="list"
          aria-expanded={visible && !!all.length} aria-controls={visible && all.length ? listaId : undefined}
          aria-activedescendant={activaId} placeholder={corto ? (operaciones ? 'Buscar pedidos, proveedores…' : 'Buscar clientes, negocios…') : operaciones ? 'Buscar pedidos, clientes, proveedores… (Ctrl+K)' : 'Buscar contactos, empresas, negocios… (Ctrl+K)'} value={q}
          onChange={(e) => { setQ(e.target.value); setIndice(0); setOpen(true); }}
          onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Escape' && visible) { e.preventDefault(); setOpen(false); }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setOpen(true);
              if (opciones.length) setIndice((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + opciones.length) % opciones.length);
            }
            if (e.key === 'Enter' && activa) { e.preventDefault(); go(activa.tipo, activa.id); }
          }} />
      </div>
      {visible && !all.length && (
        <div className="popover">
          {error ? <div className="aviso bad row wrap" role="alert">
            <span className="grow">{error}</span>
            <button className="btn sm" onClick={() => { input.current?.focus(); reload(); }}>Reintentar</button>
          </div> : <div className="opt muted" role="status">{loading ? 'Buscando…' : `Sin resultados para «${dq}»`}</div>}
        </div>
      )}
      {visible && all.length > 0 && (
        <div className="popover" id={listaId} role="listbox" aria-label="Resultados" onMouseDown={(e) => e.preventDefault()}>
          {all.map(([t, list]) => (
            <div key={t} role="group" aria-label={OBJECTS[t].plural}>
              <div className="grp">{OBJECTS[t].plural}</div>
              {list.map((r) => r.ajeno ? (
                // Perfil Ventas: ya existe, pero es de otra vendedora. No se abre; sirve para no cargarlo de nuevo.
                <div key={r.id} className="opt ajeno" role="option" aria-disabled="true" title="Ya existe y es de otra vendedora: pedile a un administrador que te lo pase.">
                  <Avatar name={r.name} type={t} />
                  <div className="grow"><div className="ellipsis">{r.name}</div>
                    <div className="small muted ellipsis row" style={{ gap: 4 }}>Ya existe · es de <UserChip id={r.props.owner_id} size="xs" /></div></div>
                </div>
              ) : (
                <div key={r.id} id={opcionId(t, r.id)} className="opt" role="option"
                  aria-selected={activaId === opcionId(t, r.id)}
                  onMouseMove={() => setIndice(opciones.findIndex((o) => o.tipo === t && o.id === r.id))}
                  onClick={() => go(t, r.id)}>
                  <Avatar name={r.name} type={t} />
                  <div className="grow"><div className="ellipsis">{r.name}{RELACION_MARCA[String(r.props.tipo_de_relacion ?? '')] && <span className="tag" style={{ marginLeft: 6 }}>{RELACION_MARCA[String(r.props.tipo_de_relacion)]}</span>}</div>
                    <div className="small muted ellipsis">{telefonoQueCoincide(r, dq) ?? (r.props.email || r.props.domain || r.props.company || '')}</div></div>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
