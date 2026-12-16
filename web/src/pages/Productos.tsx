import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { http, qs, useDebounced, Icon, fmtRelative, fmtNumber, Cargando, AvisoError } from '../lib';
import { ChipNc } from '../ncAlertas';
import { Select } from '../Select';
import { FichaProducto, GRAVEDAD, useCambioNotas, type Gravedad, type ResumenNotas } from '../notasProducto';

// Productos (pedido de Rodrigo del 01/12/2026), en Recursos: dos pestañas.
// - «Vendidos»: todos los productos que aparecen en pedidos, para buscarlos y anotarles algo desde la ficha sin esperar a
//   que vuelvan a Producción (notasproducto.ts, productosVendidos). Solo totales, sin clientes ni precios.
// - «Con notas» (la pantalla «Notas de productos» del 16/11/2026): todos los SKU con notas de Producción, los que tienen
//   algo «no recomendado» primero. Para consultar antes de cotizar («¿este producto tiene problemas?»).
// Un clic abre la ficha del SKU; ahí escriben notas Producción y los administradores. «Abrir un SKU» sirve para uno que
// todavía no se vendió.

type Tab = 'vendidos' | 'notas';

export default function ProductosPage() {
  const [sp, setSp] = useSearchParams();
  const tab: Tab = sp.get('t') === 'notas' ? 'notas' : 'vendidos';
  const [sku, setSku] = useState('');
  const abierto = sp.get('sku');
  const abrir = (s: string | null, nueva = false) => setSp((p) => {
    const n = new URLSearchParams(p);
    if (s) n.set('sku', s); else n.delete('sku');
    if (s && nueva) n.set('nueva', '1'); else n.delete('nueva');
    return n;
  }, { replace: true });
  const elegir = (t: Tab) => setSp((p) => { const n = new URLSearchParams(p); if (t === 'notas') n.set('t', 'notas'); else n.delete('t'); return n; }, { replace: true });
  return (
    <div className="content">
      <div className="page-head">
        <h1>Productos</h1>
        <form className="row" style={{ gap: 6 }} onSubmit={(e) => { e.preventDefault(); if (sku.trim()) { abrir(sku.trim().toUpperCase(), true); setSku(''); } }}>
          <input className="input" style={{ width: 200 }} placeholder="SKU (ej. ZEC-12345)" value={sku} onChange={(e) => setSku(e.target.value)} aria-label="SKU para abrir" />
          <button type="submit" className="btn" disabled={!sku.trim()}>Abrir un SKU</button>
        </form>
      </div>
      <p className="muted" style={{ marginTop: -8, marginBottom: 12, maxWidth: 760 }}>
        Los productos que se vendieron y lo que Producción aprendió de cada uno. Cada nota queda atada al SKU y aparece sola cada vez que se vuelve a vender: en Producción, en los productos del pedido y con un aviso a la vendedora.
      </p>
      <div className="tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'vendidos'} className={`tab${tab === 'vendidos' ? ' on' : ''}`} onClick={() => elegir('vendidos')}>Vendidos</button>
        <button type="button" role="tab" aria-selected={tab === 'notas'} className={`tab${tab === 'notas' ? ' on' : ''}`} onClick={() => elegir('notas')}>Con notas</button>
      </div>
      {tab === 'vendidos' ? <Vendidos abrir={abrir} /> : <ConNotas abrir={abrir} />}
      {abierto && <FichaProducto sku={abierto} nueva={sp.get('nueva') === '1'} onClose={() => abrir(null)} />}
    </div>
  );
}

// ---------- Vendidos ----------

interface Vendido { sku: string; raiz: string | null; nombre: string | null; foto: string | null; pedidos: number; unidades: number; ultima: string; talles: number; notas: ResumenNotas | null }

function Vendidos({ abrir }: { abrir: (s: string | null, nueva?: boolean) => void }) {
  const [buscar, setBuscar] = useState('');
  const q = useDebounced(buscar, 250);
  const [orden, setOrden] = useState('');
  const [datos, setDatos] = useState<{ productos: Vendido[]; mas: boolean } | null>(null);
  const [error, setError] = useState('');
  // Solo vale la respuesta de lo último que se pidió: una búsqueda vieja que tarda no pisa la nueva.
  const ultima = useRef(0);
  const cargar = () => {
    const n = ++ultima.current;
    return http<{ productos: Vendido[]; mas: boolean }>('GET', `/productos/vendidos${qs({ q: q || undefined, orden: orden || undefined })}`)
      .then((d) => { if (n === ultima.current) { setDatos(d); setError(''); } }, (e) => { if (n === ultima.current) setError((e as Error).message); });
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { cargar(); }, [q, orden]);
  useCambioNotas(cargar);
  const filas = datos?.productos ?? [];
  return (
    <>
      <div className="toolbar">
        <Select className="input bar-select" value={orden} onChange={(e) => setOrden(e.target.value)} aria-label="Orden">
          <option value="">Lo último vendido</option>
          <option value="pedidos">En más pedidos</option>
        </Select>
        {datos && <span className="muted small">{datos.mas ? `Los primeros ${filas.length.toLocaleString('es-AR')}: buscá para encontrar otro` : `${filas.length.toLocaleString('es-AR')} productos`}</span>}
        <input className="input search a-la-derecha" placeholder="Buscar por SKU o producto" value={buscar} onChange={(e) => setBuscar(e.target.value)} aria-label="Buscar" />
      </div>
      {error && <AvisoError mensaje={error} reintentar={cargar} />}
      {!datos && !error && <Cargando />}
      {datos && !filas.length && <div className="panel"><div className="panel-body muted">{q ? 'No hay productos vendidos que coincidan.' : 'Todavía no hay productos en los pedidos.'}</div></div>}
      {filas.length > 0 && (
        <div className="panel nota-lista">
          {filas.map((f) => (
            <button key={f.raiz ?? f.sku} type="button" className="nota-lista-fila" onClick={() => abrir(f.sku, !f.notas)}>
              {f.foto ? <span className="product-img"><img src={f.foto} alt="" loading="lazy" /></span> : <span className="product-img none" aria-hidden><Icon name="order" size={18} /></span>}
              <span className="grow" style={{ minWidth: 0 }}>
                <span className="row" style={{ gap: 6, alignItems: 'center', minWidth: 0 }}>
                  <b className="ellipsis">{f.nombre ?? f.sku}</b>
                  {f.notas && <span className={`tag ${GRAVEDAD[f.notas.gravedad].cls}`}>{f.notas.n === 1 ? GRAVEDAD[f.notas.gravedad].label : `${f.notas.n} notas`}</span>}
                  <ChipNc codigo={f.sku} nombre={f.nombre} />
                </span>
                <span className="small muted ellipsis" style={{ display: 'block' }}>
                  <span className="num">{f.sku}</span>{f.talles > 1 ? ` y ${f.talles - 1} talle${f.talles > 2 ? 's' : ''} más` : ''}
                </span>
                {f.notas && <span className="small ellipsis" style={{ display: 'block' }}>{f.notas.ultima}</span>}
              </span>
              <span className="small muted" style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                {f.pedidos === 1 ? '1 pedido' : `${fmtNumber(f.pedidos)} pedidos`} · {fmtNumber(f.unidades)} u.<br />{fmtRelative(f.ultima)}
              </span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

// ---------- Con notas ----------

interface Fila {
  sku: string; modelo: string | null; raiz?: string | null; nombre: string | null; vigentes: number; total: number; gravedad: Gravedad | null; tipos: string[];
  ultima: string; texto: string | null; foto: string | null;
}

function ConNotas({ abrir }: { abrir: (s: string | null, nueva?: boolean) => void }) {
  const [buscar, setBuscar] = useState('');
  const q = useDebounced(buscar, 200);
  const [tipo, setTipo] = useState('');
  const [gravedad, setGravedad] = useState('');
  const [archivadas, setArchivadas] = useState(false);
  const [datos, setDatos] = useState<{ productos: Fila[]; tipos: Record<string, string> } | null>(null);
  const [error, setError] = useState('');
  const ultima = useRef(0);
  const cargar = () => {
    const n = ++ultima.current;
    return http<{ productos: Fila[]; tipos: Record<string, string> }>('GET', `/productos/notas${qs({ q: q || undefined, tipo: tipo || undefined, gravedad: gravedad || undefined, archivadas: archivadas ? 1 : undefined })}`)
      .then((d) => { if (n === ultima.current) { setDatos(d); setError(''); } }, (e) => { if (n === ultima.current) setError((e as Error).message); });
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { cargar(); }, [q, tipo, gravedad, archivadas]);
  useCambioNotas(cargar);
  const filas = datos?.productos ?? [];
  return (
    <>
      <div className="toolbar">
        <Select className="input bar-select" value={tipo} onChange={(e) => setTipo(e.target.value)} aria-label="Tipo">
          <option value="">Todos los tipos</option>
          {Object.entries(datos?.tipos ?? {}).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select>
        <Select className="input bar-select" value={gravedad} onChange={(e) => setGravedad(e.target.value)} aria-label="Gravedad">
          <option value="">Cualquier gravedad</option>
          {(['no', 'ojo', 'info'] as const).map((g) => <option key={g} value={g}>{GRAVEDAD[g].label}</option>)}
        </Select>
        <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={archivadas} onChange={(e) => setArchivadas(e.target.checked)} />Incluir las que ya no aplican</label>
        {datos && <span className="muted small">{filas.length.toLocaleString('es-AR')} productos</span>}
        <input className="input search a-la-derecha" placeholder="Buscar por SKU, producto o lo que dice la nota" value={buscar} onChange={(e) => setBuscar(e.target.value)} aria-label="Buscar" />
      </div>
      {error && <AvisoError mensaje={error} reintentar={cargar} />}
      {!datos && !error && <Cargando />}
      {datos && !filas.length && (
        <div className="panel"><div className="panel-body muted">
          {q || tipo || gravedad ? 'No hay notas con esos filtros.' : 'Todavía no hay notas. Se cargan desde Producción (botón «+ Nota» al pasar el mouse por un artículo), desde la pestaña «Vendidos» o con «Abrir un SKU».'}
        </div></div>
      )}
      {filas.length > 0 && (
        <div className="panel nota-lista">
          {filas.map((f) => (
            <button key={f.sku} type="button" className="nota-lista-fila" onClick={() => abrir(f.sku)}>
              {f.foto ? <span className="product-img"><img src={f.foto} alt="" loading="lazy" /></span> : <span className="product-img none" aria-hidden><Icon name="order" size={18} /></span>}
              <span className="grow" style={{ minWidth: 0 }}>
                <span className="row" style={{ gap: 6, alignItems: 'center', minWidth: 0 }}>
                  <b className="ellipsis">{f.nombre ?? f.sku}</b>
                  {f.gravedad ? <span className={`tag ${GRAVEDAD[f.gravedad].cls}`}>{GRAVEDAD[f.gravedad].label}</span> : <span className="tag">Ya no aplica</span>}
                </span>
                <span className="small muted ellipsis" style={{ display: 'block' }}>
                  <span className="num">{f.sku}</span>{f.modelo ? ' y sus colores' : ''}{f.raiz ? ' y sus talles' : ''} · {f.tipos.map((t) => datos!.tipos[t] ?? t).join(', ')}
                </span>
                {f.texto && <span className="small ellipsis" style={{ display: 'block' }}>{f.texto}</span>}
              </span>
              <span className="small muted" style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                {f.vigentes === 1 ? '1 nota' : `${f.vigentes} notas`}{f.total > f.vigentes ? ` (+${f.total - f.vigentes})` : ''}<br />{fmtRelative(f.ultima)}
              </span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}
