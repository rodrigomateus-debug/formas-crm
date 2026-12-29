import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './lib';
import { useFloating } from './Select';

// Selector de fecha del CRM (pedido de Rodrigo del 12/11/2026, Producción). En lugar del campo de fecha del navegador
// (que ensanchaba la columna, cambiaba el formato a 10/11/2026 y traía un calendario con otro estilo en cada navegador):
// la celda queda igual y el calendario se abre flotando, con atajos (hoy, mañana, en una semana, quitar). Elegir un día
// lo guarda y cierra. Teclado: flechas para moverse, Re Pág / Av Pág para cambiar de mes, Enter para elegir, Esc para salir.

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DIAS = ['lu', 'ma', 'mi', 'ju', 'vi', 'sá', 'do'];

// AAAA-MM-DD ↔ fecha local (al mediodía, para que el huso no la corra de día).
export const isoDia = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const deIso = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };
const sumar = (d: Date, dias: number) => { const x = new Date(d); x.setDate(x.getDate() + dias); return x; };
const hoyDia = () => { const d = new Date(); d.setHours(12, 0, 0, 0); return d; };

export function SelectorFecha({ valor, onElegir, label, children, className, title, aviso }: {
  valor: string | null; onElegir: (v: string) => void; label: string; children: React.ReactNode; className?: string; title?: string; aviso?: string;
}) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const cerrar = (volverAlBoton = true) => { setOpen(false); if (volverAlBoton) btn.current?.focus(); };
  const { style } = useFloating(btn, pop, open, () => setOpen(false), 420);
  useEffect(() => {
    if (!open) return;
    const fuera = (e: MouseEvent) => { if (!pop.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', fuera);
    return () => document.removeEventListener('mousedown', fuera);
  }, [open]);
  const elegir = (v: string) => { cerrar(); if (v !== (valor ?? '')) onElegir(v); };
  return (
    <>
      <button ref={btn} type="button" className={className} title={title} aria-label={label} aria-haspopup="dialog" aria-expanded={open}
        onClick={() => setOpen(!open)} onKeyDown={(e) => { if (e.key === 'ArrowDown' && !open) { e.preventDefault(); setOpen(true); } }}>
        {children}
      </button>
      {open && createPortal(
        <div ref={pop} className="popover cal-pop" role="dialog" aria-label={label} style={{ ...style, minWidth: 0, maxHeight: 'none' }}
          onMouseDown={(e) => e.stopPropagation()}>
          {aviso && <div className="select-aviso">{aviso}</div>}
          <Calendario valor={valor} onElegir={elegir} onCerrar={() => cerrar()} />
        </div>,
        document.body,
      )}
    </>
  );
}

// También lo usa el «⋯» de las tarjetas del Cronograma («Pasar a otro día…» abre el calendario en el mismo menú).
export function Calendario({ valor, onElegir, onCerrar }: { valor: string | null; onElegir: (v: string) => void; onCerrar: () => void }) {
  const hoy = useMemo(hoyDia, []);
  const [foco, setFoco] = useState<Date>(() => (valor ? deIso(valor) : hoy));
  const mes = new Date(foco.getFullYear(), foco.getMonth(), 1, 12);
  // Seis semanas desde el lunes de la semana del 1.
  const inicio = sumar(mes, -((mes.getDay() + 6) % 7));
  const dias = Array.from({ length: 42 }, (_, i) => sumar(inicio, i));
  const grilla = useRef<HTMLDivElement>(null);
  const fIso = isoDia(foco);
  useEffect(() => { grilla.current?.querySelector<HTMLButtonElement>(`[data-dia="${fIso}"]`)?.focus(); }, [fIso]);
  const mover = (d: number) => setFoco((f) => sumar(f, d));
  const cambiarMes = (d: number) => setFoco((f) => {
    const x = new Date(f.getFullYear(), f.getMonth() + d, 1, 12);
    x.setDate(Math.min(f.getDate(), new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate()));
    return x;
  });
  const tecla = (e: React.KeyboardEvent) => {
    const k: Record<string, () => void> = {
      ArrowLeft: () => mover(-1), ArrowRight: () => mover(1), ArrowUp: () => mover(-7), ArrowDown: () => mover(7),
      PageUp: () => cambiarMes(-1), PageDown: () => cambiarMes(1), Home: () => mover(-((foco.getDay() + 6) % 7)), End: () => mover(6 - ((foco.getDay() + 6) % 7)),
      Escape: onCerrar,
    };
    if (k[e.key]) { e.preventDefault(); e.stopPropagation(); k[e.key](); }
  };
  const atajos: Array<[string, Date]> = [['Hoy', hoy], ['Mañana', sumar(hoy, 1)], ['En una semana', sumar(hoy, 7)]];
  return (
    <div className="cal" onKeyDown={tecla}>
      <div className="cal-head">
        <button type="button" className="btn ghost sm icon" onClick={() => cambiarMes(-1)} aria-label="Mes anterior"><Icon name="chevron" size={16} /></button>
        <b className="cal-mes" aria-live="polite">{MESES[mes.getMonth()]} {mes.getFullYear()}</b>
        <button type="button" className="btn ghost sm icon cal-sig" onClick={() => cambiarMes(1)} aria-label="Mes siguiente"><Icon name="chevron" size={16} /></button>
      </div>
      <div className="cal-grid" role="grid" ref={grilla}>
        {DIAS.map((d) => <span key={d} className="cal-dow" role="columnheader">{d}</span>)}
        {dias.map((d) => {
          const iso = isoDia(d);
          const otro = d.getMonth() !== mes.getMonth();
          const cls = ['cal-dia', otro && 'otro', iso === isoDia(hoy) && 'hoy', iso === valor && 'sel', d.getDay() % 6 === 0 && 'finde'].filter(Boolean).join(' ');
          return (
            <button key={iso} type="button" role="gridcell" data-dia={iso} className={cls} tabIndex={iso === fIso ? 0 : -1} aria-selected={iso === valor}
              aria-label={d.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
              onClick={() => onElegir(iso)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onElegir(iso); } }}>
              {d.getDate()}
            </button>
          );
        })}
      </div>
      <div className="cal-atajos">
        {atajos.map(([l, d]) => <button key={l} type="button" className="chip" onClick={() => onElegir(isoDia(d))}>{l}</button>)}
        {valor && <button type="button" className="btn ghost sm cal-quitar" onClick={() => onElegir('')}>Quitar fecha</button>}
      </div>
    </div>
  );
}

// Rango entre dos fechas (pedido de Rodrigo del 15/12/2026: «elegir dos fechas» en los filtros de fecha de las listas y en
// Producción). El mismo calendario, con el tramo marcado: el primer toque marca «desde», el segundo «hasta» (si es anterior,
// se dan vuelta) y entonces se aplica. Con el mouse encima se ve el tramo antes de elegir. Teclado como en Calendario.
export type RangoFechas = { desde?: string; hasta?: string };
export const fechaCorta = (s?: string) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(2, 4)}` : '');
export function CalendarioRango({ valor, onElegir, onCerrar, onQuitar }: {
  valor: RangoFechas | null; onElegir: (r: { desde: string; hasta: string }) => void; onCerrar?: () => void; onQuitar?: () => void;
}) {
  const hoy = useMemo(hoyDia, []);
  // `ini`: el primer día tocado, esperando el segundo. Si no hay, se muestra el rango que ya está elegido.
  const [ini, setIni] = useState<string | null>(null);
  const [sobre, setSobre] = useState<string | null>(null);
  const [foco, setFoco] = useState<Date>(() => (valor?.hasta ? deIso(valor.hasta) : valor?.desde ? deIso(valor.desde) : hoy));
  const mes = new Date(foco.getFullYear(), foco.getMonth(), 1, 12);
  const inicio = sumar(mes, -((mes.getDay() + 6) % 7));
  const dias = Array.from({ length: 42 }, (_, i) => sumar(inicio, i));
  const grilla = useRef<HTMLDivElement>(null);
  const fIso = isoDia(foco);
  const primera = useRef(true);
  // Al abrir, el foco no se roba (el calendario puede estar adentro de una lista de opciones); después, sigue a las flechas.
  useEffect(() => { if (primera.current) { primera.current = false; return; } grilla.current?.querySelector<HTMLButtonElement>(`[data-dia="${fIso}"]`)?.focus(); }, [fIso]);
  const mover = (d: number) => setFoco((f) => sumar(f, d));
  const cambiarMes = (d: number) => setFoco((f) => {
    const x = new Date(f.getFullYear(), f.getMonth() + d, 1, 12);
    x.setDate(Math.min(f.getDate(), new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate()));
    return x;
  });
  const tocar = (iso: string) => {
    if (!ini) { setIni(iso); return; }
    const [a, b] = ini <= iso ? [ini, iso] : [iso, ini];
    setIni(null); setSobre(null);
    onElegir({ desde: a, hasta: b });
  };
  const tecla = (e: React.KeyboardEvent) => {
    const k: Record<string, () => void> = {
      ArrowLeft: () => mover(-1), ArrowRight: () => mover(1), ArrowUp: () => mover(-7), ArrowDown: () => mover(7),
      PageUp: () => cambiarMes(-1), PageDown: () => cambiarMes(1),
      Escape: () => (ini ? setIni(null) : onCerrar?.()),
    };
    if (k[e.key]) { e.preventDefault(); e.stopPropagation(); k[e.key](); }
  };
  // El tramo que se pinta: el que se está eligiendo (hasta donde está el mouse) o el ya elegido.
  const [desde, hasta] = ini
    ? (sobre && sobre < ini ? [sobre, ini] : [ini, sobre ?? ini])
    : [valor?.desde ?? null, valor?.hasta ?? null];
  const texto = ini ? `Desde ${fechaCorta(ini)}: tocá el último día` : valor?.desde || valor?.hasta
    ? `${valor?.desde ? fechaCorta(valor.desde) : '…'} al ${valor?.hasta ? fechaCorta(valor.hasta) : '…'}` : 'Tocá el primer día';
  return (
    <div className="cal cal-rango" onKeyDown={tecla} onMouseLeave={() => setSobre(null)}>
      <div className="cal-head">
        <button type="button" className="btn ghost sm icon" onClick={() => cambiarMes(-1)} aria-label="Mes anterior"><Icon name="chevron" size={16} /></button>
        <b className="cal-mes" aria-live="polite">{MESES[mes.getMonth()]} {mes.getFullYear()}</b>
        <button type="button" className="btn ghost sm icon cal-sig" onClick={() => cambiarMes(1)} aria-label="Mes siguiente"><Icon name="chevron" size={16} /></button>
      </div>
      <div className="cal-grid" role="grid" ref={grilla}>
        {DIAS.map((d) => <span key={d} className="cal-dow" role="columnheader">{d}</span>)}
        {dias.map((d) => {
          const iso = isoDia(d);
          const otro = d.getMonth() !== mes.getMonth();
          const dentro = !!desde && !!hasta && iso > desde && iso < hasta;
          const punta = iso === desde || iso === hasta;
          const cls = ['cal-dia', otro && 'otro', iso === isoDia(hoy) && 'hoy', d.getDay() % 6 === 0 && 'finde',
            dentro && 'tramo', punta && 'sel', iso === desde && hasta && hasta !== desde && 'ini', iso === hasta && desde && hasta !== desde && 'fin'].filter(Boolean).join(' ');
          return (
            <button key={iso} type="button" role="gridcell" data-dia={iso} className={cls} tabIndex={iso === fIso ? 0 : -1} aria-selected={punta || dentro}
              aria-label={d.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
              onMouseEnter={() => ini && setSobre(iso)} onFocus={() => ini && setSobre(iso)}
              onClick={() => tocar(iso)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tocar(iso); } }}>
              {d.getDate()}
            </button>
          );
        })}
      </div>
      <div className="cal-atajos">
        <span className="small muted" aria-live="polite">{texto}</span>
        {onQuitar && (valor?.desde || valor?.hasta) && !ini && <button type="button" className="btn ghost sm cal-quitar" onClick={onQuitar}>Quitar</button>}
      </div>
    </div>
  );
}

// Un botón que abre el calendario de rango flotando (para filtros con «desde» y «hasta» sueltos: Consultas, los filtros
// avanzados, los períodos de los Inicios). Elegir el segundo día aplica y cierra.
export function BotonRango({ valor, onElegir, onQuitar, label, children, className, title }: {
  valor: RangoFechas | null; onElegir: (r: { desde: string; hasta: string }) => void; onQuitar?: () => void; label: string; children: React.ReactNode; className?: string; title?: string;
}) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const cerrar = () => { setOpen(false); btn.current?.focus(); };
  const { style } = useFloating(btn, pop, open, () => setOpen(false), 420);
  useEffect(() => {
    if (!open) return;
    const fuera = (e: MouseEvent) => { if (!pop.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', fuera);
    return () => document.removeEventListener('mousedown', fuera);
  }, [open]);
  return (
    <>
      <button ref={btn} type="button" className={className} title={title} aria-label={label} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        {children}
      </button>
      {open && createPortal(
        <div ref={pop} className="popover cal-pop" role="dialog" aria-label={label} style={{ ...style, minWidth: 0, maxHeight: 'none' }} onMouseDown={(e) => e.stopPropagation()}>
          <CalendarioRango valor={valor} onElegir={(r) => { cerrar(); onElegir(r); }} onCerrar={cerrar} onQuitar={onQuitar && (() => { cerrar(); onQuitar(); })} />
        </div>,
        document.body,
      )}
    </>
  );
}

// Períodos listos para filtros por fecha que van al servidor con desde y hasta (Consultas, No conformidades → Números,
// Recorridos → Rendimiento): el mismo menú que los filtros de las listas, con «El año pasado» y «Elegir fechas…».
export type PeriodoListo = { k: string; l: string; rango: (hoy: string) => [string, string] };
const restar = (iso: string, n: number) => isoDia(sumar(deIso(iso), -n));
const lunesDe = (iso: string) => restar(iso, (deIso(iso).getDay() + 6) % 7);
export const PERIODOS_LISTOS: Record<string, PeriodoListo> = {
  hoy: { k: 'hoy', l: 'Hoy', rango: (h) => [h, h] },
  semana: { k: 'semana', l: 'Esta semana', rango: (h) => [lunesDe(h), h] },
  semana_pasada: { k: 'semana_pasada', l: 'La semana pasada', rango: (h) => [restar(lunesDe(h), 7), restar(lunesDe(h), 1)] },
  ultimos7: { k: 'ultimos7', l: 'Últimos 7 días', rango: (h) => [restar(h, 6), h] },
  mes: { k: 'mes', l: 'Este mes', rango: (h) => [`${h.slice(0, 7)}-01`, h] },
  mes_pasado: { k: 'mes_pasado', l: 'El mes pasado', rango: (h) => { const p = restar(`${h.slice(0, 7)}-01`, 1); return [`${p.slice(0, 7)}-01`, p]; } },
  ultimos30: { k: 'ultimos30', l: 'Últimos 30 días', rango: (h) => [restar(h, 29), h] },
  ultimos90: { k: 'ultimos90', l: 'Últimos 90 días', rango: (h) => [restar(h, 89), h] },
  anio: { k: 'anio', l: 'Este año', rango: (h) => [`${h.slice(0, 4)}-01-01`, h] },
  anio_pasado: { k: 'anio_pasado', l: 'El año pasado', rango: (h) => { const y = Number(h.slice(0, 4)) - 1; return [`${y}-01-01`, `${y}-12-31`]; } },
};
// Valor de un filtro de período: la clave de un período listo, un rango propio o nada (cualquier fecha).
export type Periodo = { k: string } | { desde: string; hasta: string } | null;
export const limitesPeriodo = (p: Periodo, hoy: string): { desde: string; hasta: string } | null =>
  !p ? null : 'k' in p ? (() => { const x = PERIODOS_LISTOS[p.k]; if (!x) return null; const [desde, hasta] = x.rango(hoy); return { desde, hasta }; })() : p;
export const textoPeriodo = (p: Periodo) => (!p ? '' : 'k' in p ? PERIODOS_LISTOS[p.k]?.l ?? '' : p.desde === p.hasta ? fechaCorta(p.desde) : `${fechaCorta(p.desde)} al ${fechaCorta(p.hasta)}`);

// El botón del período con su menú: los períodos listos (`claves`, en ese orden), «Elegir fechas…» con el calendario de rango
// y, si `cualquiera`, «Todas las fechas» arriba (sin filtro; el botón dice «Fecha: todas», pedido de Rodrigo del 16/12/2026).
// Se ve igual que los filtros rápidos de las listas.
export function FiltroPeriodo({ valor, onChange, claves, label, cualquiera }: {
  valor: Periodo; onChange: (p: Periodo) => void; claves: string[]; label: string; cualquiera?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [elegir, setElegir] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const { style } = useFloating(btn, pop, open, () => setOpen(false), 520);
  const rango = valor && !('k' in valor) ? valor : null;
  useEffect(() => { if (open) setElegir(!!rango); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return;
    const fuera = (e: MouseEvent) => { if (!pop.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); btn.current?.focus(); } };
    document.addEventListener('mousedown', fuera); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', fuera); document.removeEventListener('keydown', esc); };
  }, [open]);
  const poner = (p: Periodo) => { setOpen(false); btn.current?.focus(); onChange(p); };
  const txt = textoPeriodo(valor);
  return (
    <>
      <button ref={btn} type="button" className={`btn qf-btn${valor && cualquiera ? ' on' : ''}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        {txt ? `${label}: ${txt}` : cualquiera ? `${label}: todas` : label}<span className="caret" aria-hidden="true">▾</span>
      </button>
      {open && createPortal(
        <div ref={pop} className="popover qf-pop" role="dialog" aria-label={label} style={{ ...style, minWidth: 240, maxHeight: 'none' }} onMouseDown={(e) => e.stopPropagation()}>
          <div className="stack" style={{ gap: 0 }}>
            {elegir ? (
              <>
                <div className="opt" role="button" onClick={() => setElegir(false)}><Icon name="chevron" size={14} />Períodos listos</div>
                <div className="qf-rango"><CalendarioRango valor={rango} onElegir={(r) => poner(r)} onCerrar={() => setOpen(false)} /></div>
              </>
            ) : (
              <>
                {cualquiera && <div className={`opt${!valor ? ' on' : ''}`} role="option" aria-selected={!valor} onClick={() => poner(null)}>Todas las fechas</div>}
                {claves.map((k) => PERIODOS_LISTOS[k]).filter(Boolean).map((p) => {
                  const on = !!valor && 'k' in valor && valor.k === p.k;
                  return <div key={p.k} className={`opt${on ? ' on' : ''}`} role="option" aria-selected={on} onClick={() => poner({ k: p.k })}>{p.l}</div>;
                })}
                <div className={`opt${rango ? ' on' : ''}`} role="option" aria-selected={!!rango} onClick={() => setElegir(true)}>
                  <Icon name="calendar" size={14} />Elegir fechas…
                </div>
              </>
            )}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
