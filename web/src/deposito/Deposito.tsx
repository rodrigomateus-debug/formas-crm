import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Cargando } from '../lib';
import { achicarImagen, cabecerasVerComo, esDeposito, http, Icon, tienePerfil, unidadDeTexto, useMeta, useToast, verComo } from '../lib';
import { contarEnvio } from '../sinGuardar';
import { Rotulos } from '../Rotulos';
import { ChipSinLogo } from '../bocetoProduccion';
import { useTema } from '../theme';
import { useInstalar } from '../instalar';
import { cadaBulto, cajaPlana, conBultos, conCadaBulto, conEntran, MAX_A_MANO, modoDe, partes, recalcular, resumenBultos, textoAntes, type EntranAntes, type Modo } from '../porBulto';
import { crearCola } from './guardarBultos';
import { createPortal } from 'react-dom';
import { MEDIDAS, textoBultos, textoTotalPdv, totalBultos, type Bultos, type TotalBultosPdv } from '../bultos';
import { BotonCerrar } from '../botones';
import { VistaPdf } from '../pages/Bocetos';
import { AmpliarFoto } from '../FotoProducto';
import { Avatar, Modal, nombreEstado, UnidadBadge } from '../components';
import { movVista, type CarrilMov } from '../movimientos';
import './deposito.css';

// «Hoy en el depósito» (perfil Depósito, pedido de Rodrigo del 15/12/2026; src/worker/deposito.ts, docs/DEPOSITO.md). La única
// pantalla del perfil: lo que sale y lo que entra hoy, mañana y lo atrasado, para la mesa de producción y depósito. Una sola
// pantalla que se acomoda al ancho: en la compu y la tablet, la lista y la tarjeta abierta lado a lado (con atajos de
// teclado en la compu); en el celular, la lista y la tarjeta a pantalla completa. Botones grandes (se usa de pie, a veces
// con guantes) y nunca el color solo: siempre con ícono y palabra. Parte 1: solo para mirar; el control y los bultos, después.
// En cada tarjeta, el chat interno del pedido con Producción y Logística (ChatInterno, abajo): es lo único que escriben.

type Sentido = 'sale' | 'entra';
type NombreDia = 'atrasado' | 'hoy' | 'manana';
// El control de la mesa sobre un producto (parte 2) y la verificación de Logística (parte 3); deposito.ts.
interface Control {
  estado: 'ok' | 'problema'; motivo: string | null; nota: string | null; recibido: Record<string, number> | null; quien: string | null; at: string;
  verificado: 'ok' | 'devuelto' | null; verif_motivo: string | null; verif_quien: string | null; verif_at: string | null;
}
interface Producto {
  dir?: number; destino?: string;
  id: string; ids: string[]; nombre: string; cantidad: number | null; talles: Array<{ id: string; talle: string; cantidad: number | null }> | null; foto: string | null;
  listo: boolean | null; hecho: boolean; control: Control | null; falta: string | null;
  piezas?: string[];             // un artículo desglosado sale armado: qué lleva (kits.ts)
  sin_logo?: boolean;            // se entrega liso: sin logo ni boceto (ChipSinLogo)
  np: string | null;   // lo que llega del proveedor o se le va a buscar: el número de pedido que hay que pedir allá
  entran_antes?: EntranAntes[];  // cuántos entraron por bulto otras veces, por caja (29/12/2026)
  foto_real?: FotoReal | null;   // la foto que le sacó la mesa al salir o al entrar (opcional; Rodrigo 16/12/2026)
  bocetos?: Boceto[];            // los bocetos del pedido atados a este producto (Rodrigo 17/12/2026)
}
// Un boceto del pedido (la última versión de cada producto; deposito.ts, conBocetos).
interface Boceto { id: number; nombre: string; tipo: string; estado: string; version: number; mime: string | null; producto: string | null; url: string;
  origen?: 'conversacion'; enviado?: { quien: string | null; at: string } | null }   // conversacion: mandado por el chat, sin cargar en un producto
interface FotoReal { adjunto_id: number; quien: string | null; at: string }
interface Tarjeta {
  pedida?: number;   // cuándo se le pidió al servidor (hora de esta pantalla): lo escrito después no se pisa
  clave: string; sentido: Sentido; tipo: string; que: string; fecha: string; hora: string | null; chofer: string | null; retira_en_formas: boolean;
  cliente: string | null; pdv: string | null; lugar: string | null; sitio: string | null; parte: string | null; unidad: string | null; evento: boolean; beneficio?: boolean; hecho: boolean;
  bultos: Bultos | null; renglones: Renglon[] | null; notas: string[]; avisos: string[]; comercial: string | null; responsables: string[]; productos: Producto[];
  // Con foto (18/12/2026). Las tarjetas guardadas antes en el navegador pueden no traerlos.
  comercial_foto?: string | null; produccion?: { nombre: string; foto: string | null }[];
  pedido_id: number | null; chat: { total: number; sin_leer: number } | null;
  bocetos?: Boceto[];   // los generales del PDV (sin producto, o de uno que no está en Producción)
}
// Un renglón de bultos (16/12/2026): cantidad + medida + a qué productos va (ninguno = todo el pedido; varios = combinados).
type Medida = '40x30' | '60x40' | 'otra';
interface Renglon { cantidad: number | null; medida: Medida; detalle: string | null; productos: string[]; por_caja?: number | null; por_bulto?: number[] | null; modo?: Modo }
interface Dia { fecha: string; nombre: NombreDia; sale: number; entra: number; pendientes: number; total: number; faltan: number; problemas: number }
interface DiaDeposito { hoy: string; dias: Dia[]; tarjetas: Tarjeta[]; motivos: string[] }

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const fechaLarga = (d: string) => { const x = new Date(`${d}T12:00:00`); return `${DIAS[x.getDay()]} ${x.getDate()}/${x.getMonth() + 1}`; };
const num = new Intl.NumberFormat('es-AR');
// Los nombres de ClickUp y Finnegans vienen en mayúsculas: se muestran como se escriben (como lindo() del Cronograma).
const lindo = (s: string | null | undefined) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return !t || /[a-záéíóúñ]/.test(t) ? t : t.toLowerCase().replace(/(^|[\s(/\-.])([a-záéíóúñ])/g, (_, a: string, b: string) => a + b.toUpperCase()).replace(/\bS\.?a\.?\b/g, 'S.A.');
};
// El título es el cliente (también en lo que entra: tres tarjetas «Win» no se distinguían, crítica del 16/12/2026); en lo que
// va al impresor o entra, el lugar va abajo («Vuelve de Win»).
const titulo = (t: Tarjeta) => lindo(t.cliente) || lindo(t.lugar) || (t.pdv ? `PDV ${t.pdv}` : 'Sin nombre');
const mov = (t: Tarjeta) => movVista(t.tipo, { retiraEnFormas: t.retira_en_formas });
// Lo que la mesa ya terminó: hecho, o con todo controlado (como terminada() de deposito.ts).
const terminada = (t: Tarjeta) => t.hecho || (t.productos.length > 0 && t.productos.every((p) => p.control));
const diasDesde = (fecha: string, hoy: string) => Math.round((Date.parse(`${hoy}T12:00:00Z`) - Date.parse(`${fecha}T12:00:00Z`)) / 86400_000);
// El grupo de la lista, como grupoDe() de deposito.ts (el servidor ya las manda ordenadas así: cada grupo sale una vez).
const grupoDe = (t: Tarjeta) => (t.sentido === 'entra' ? (t.tipo === 'ingreso' || t.tipo === 'ingreso_impresor' ? 'Lo traen al depósito' : 'Lo va a buscar nuestro chofer')
  : t.retira_en_formas ? 'Lo retira el cliente en Formas' : t.chofer ? lindo(t.chofer) : 'Sin chofer asignado');

// Los bloques de la lista (Rodrigo 29/12/2026: «las entregas deberían estar bien diferenciadas de lo que envías al impresor»):
// lo que va al cliente y lo que va al impresor, nunca mezclados; en lo que entra, lo que traen y lo que se va a buscar.
const BLOQUES: Array<{ k: CarrilMov; icono: string; titulo: string }> = [
  { k: 'E', icono: 'company', titulo: 'Entregas al cliente' }, { k: 'G', icono: 'printer', titulo: 'Van al impresor' },
  { k: 'I', icono: 'box', titulo: 'Lo traen al depósito' }, { k: 'R', icono: 'truck', titulo: 'Lo va a buscar nuestro chofer' },
];
const nBloque = (t: Tarjeta) => BLOQUES.findIndex((b) => b.k === mov(t).k);

// El estado de la tarjeta, como los colores de la planilla pero con ícono y palabra. En la parte 1 sale de lo que ya sabe el
// Hub: si se hizo y, en lo que sale, si Producción ya terminó todo. El control del depósito (OK o problema) llega después.
type Estado = { k: EstadoK; icono: string; texto: string };
type EstadoK = 'hecho' | 'listo' | 'prod' | 'espera' | 'ok' | 'problema' | 'visto';
function estadoDe(t: Tarjeta, hoy?: string): Estado {
  // El control de la mesa manda mientras no se hizo: un problema, en rojo; todo controlado, en verde.
  if (!t.hecho && t.productos.some((p) => p.control?.estado === 'problema' && p.control.verificado !== 'ok')) return { k: 'problema', icono: '!', texto: 'Problema' };
  if (!t.hecho && t.productos.some((p) => p.control?.verificado === 'devuelto')) return { k: 'problema', icono: '↩', texto: 'Revisar' };
  // Un problema que Logística ya vio sigue siendo un problema: en naranja, nunca en verde (crítica del 16/12/2026).
  if (!t.hecho && t.productos.some((p) => p.control?.estado === 'problema')) return { k: 'visto', icono: '!', texto: 'Problema visto' };
  if (!t.hecho && t.productos.length && t.productos.every((p) => p.control)) return { k: 'ok', icono: '✓', texto: 'Controlado' };
  if (t.hecho) return { k: 'hecho', icono: '✓', texto: t.sentido === 'sale' ? 'Salió' : 'Llegó' };
  if (t.sentido === 'entra') {
    const n = hoy ? diasDesde(t.fecha, hoy) : 0;
    return n > 0 ? { k: 'problema', icono: '○', texto: n === 1 ? 'No llegó · ayer' : `No llegó · hace ${n} días` } : { k: 'espera', icono: '○', texto: 'Por llegar' };
  }
  return t.productos.every((p) => p.listo) ? { k: 'listo', icono: '●', texto: 'Para preparar' } : { k: 'prod', icono: '◐', texto: 'En producción' };
}

// Pide el día y lo vuelve a pedir cada 2 minutos (la pantalla puede quedar abierta todo el día en la mesa) y al volver a la
// pestaña. Si una vuelta falla, sigue mostrando lo último con el aviso; nunca lo confunde con «no hay nada».
function useDia() {
  const [datos, setDatos] = useState<DiaDeposito | null>(null);
  const [error, setError] = useState('');
  const [cuando, setCuando] = useState<Date | null>(null);
  const [cargando, setCargando] = useState(false);
  const vista = useRef(0);   // de cuándo es lo que se ve: una respuesta más vieja que llega tarde no lo pisa
  const pedir = useCallback(async () => {
    setCargando(true);
    const pedida = Date.now();
    try { const d = await http<DiaDeposito>('GET', '/deposito/dia'); if (pedida >= vista.current) { vista.current = pedida; setDatos({ ...d, tarjetas: d.tarjetas.map((t) => ({ ...t, pedida })) }); } setError(''); setCuando(new Date()); } catch (e) { setError((e as Error).message || 'No se pudo cargar.'); } finally { setCargando(false); }
  }, []);
  useEffect(() => {
    pedir();
    const t = setInterval(pedir, 120_000);
    const v = () => { if (document.visibilityState === 'visible') pedir(); };
    document.addEventListener('visibilitychange', v);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', v); };
  }, [pedir]);
  return { datos, error, cuando, cargando, pedir };
}

// embebido: la misma pantalla dentro del Hub, en Operaciones → Depósito, para Logística, Producción y los administradores
// (sin la barra azul propia: ya están el menú y la barra del Hub). Logística ve además «Para verificar» (parte 3).
// El «hoy» de la lista (el del servidor), para decir «No llegó · hace 3 días».
const HoyCtx = createContext<{ hoy?: string }>({});

export default function Deposito({ embebido = false }: { embebido?: boolean }) {
  const { meta } = useMeta();
  const verifica = puedeVerificar(meta.me);
  const [soloVerificar, setSoloVerificar] = useState(false);
  const { tema, elegir } = useTema();
  // Instalar «Hoy en el depósito» como app de la compu (instalar.tsx, docs/ESCRITORIO.md): el mismo Hub en su ventana, con ícono.
  const instalarApp = useInstalar();
  const { datos, error, cuando, cargando, pedir } = useDia();
  const [dia, setDia] = useState<NombreDia>('hoy');
  const [sentido, setSentido] = useState<Sentido>('sale');
  // Desde el Cronograma («Se edita en Depósito»): /deposito?pdv=…&tarjeta=… llega con el PDV buscado y esa tarjeta abierta,
  // aunque sea de otro día.
  const [enlace] = useState(() => { const p = new URLSearchParams(window.location.search); return { pdv: p.get('pdv') ?? '', tarjeta: p.get('tarjeta') }; });
  const [buscar, setBuscar] = useState(enlace.pdv);
  const [abierta, setAbierta] = useState<string | null>(enlace.tarjeta);
  const [verHechas, setVerHechas] = useState(false);
  const lista = useRef<HTMLDivElement>(null);
  const [ayuda, setAyuda] = useState(false);

  const delDia = useMemo(() => {
    if (!datos) return [];
    const d = datos.dias.find((x) => x.nombre === dia)!;
    return datos.tarjetas.filter((t) => (dia === 'atrasado' ? t.fecha < datos.hoy : t.fecha === d.fecha));
  }, [datos, dia]);
  const q = buscar.trim().toLowerCase();
  const porVerificar = (t: Tarjeta) => t.productos.some((p) => p.control && !p.control.verificado);
  // «Para verificar» mira todos los días y Sale y Entra juntos (crítica del 16/12/2026, punto 13).
  const visibles = useMemo(() => (soloVerificar ? (datos?.tarjetas ?? []).filter(porVerificar) : delDia.filter((t) => t.sentido === sentido))
    .filter((t) => !q || [t.cliente, t.lugar, t.pdv, t.chofer, ...t.productos.flatMap((p) => [p.nombre, p.np])].some((x) => (x ?? '').toLowerCase().includes(q))), [datos, delDia, sentido, q, soloVerificar]);
  const nVerificar = (datos?.tarjetas ?? []).filter(porVerificar).length;
  // Lo terminado (hecho o con todo controlado) va plegado al final: arriba queda solo lo que falta.
  // En el orden de los bloques que se ven (menos en «Para verificar», que va por día): las flechas del teclado lo siguen.
  const sueltas = visibles.filter((t) => !terminada(t));
  const pendientes = soloVerificar ? sueltas : [...sueltas].sort((a, b) => nBloque(a) - nBloque(b));
  const hechas = visibles.filter((t) => terminada(t));
  const navegables = verHechas ? [...pendientes, ...hechas] : pendientes;
  const pdvBuscado = usePdv(q);
  const tarjeta = navegables.find((t) => t.clave === abierta) ?? visibles.find((t) => t.clave === abierta)
    ?? pdvBuscado.res?.tarjetas.find((t) => t.clave === abierta) ?? null;

  // En la compu y la tablet, siempre hay una abierta (la primera); en el celular, ninguna hasta tocarla.
  const ancha = useAncha();
  const chatAlCostado = useChatAlCostado(embebido);
  const chatCol = chatAlCostado && tarjeta?.pedido_id ? tarjeta.pedido_id : null;
  // La del enlace se espera hasta que llegue la búsqueda de su PDV: si no, se abriría otra tarjeta del mismo PDV.
  const esperandoEnlace = !!abierta && abierta === enlace.tarjeta && !!pdvBuscado.pdv && !pdvBuscado.res && !pdvBuscado.error;
  useEffect(() => {
    if (ancha && !tarjeta && !esperandoEnlace && navegables.length) setAbierta(navegables[0].clave);
  }, [ancha, tarjeta, esperandoEnlace, navegables]);

  // Atajos de la compu: ↑ ↓ cambian de tarjeta, S y E entre Sale y Entra, 1 2 3 el día, / busca, Esc cierra.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const escribiendo = (e.target as HTMLElement)?.closest('input, textarea, select');
      if (e.key === 'Escape') { if (escribiendo) (e.target as HTMLElement).blur(); else if (!ancha) setAbierta(null); return; }
      if (escribiendo || e.metaKey || e.ctrlKey || e.altKey) return;
      const i = navegables.findIndex((t) => t.clave === abierta);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const n = navegables[Math.max(0, Math.min(navegables.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
        if (n) { setAbierta(n.clave); lista.current?.querySelector(`[data-clave="${CSS.escape(n.clave)}"]`)?.scrollIntoView({ block: 'nearest' }); }
      } else if (e.key.toLowerCase() === 's') setSentido('sale');
      else if (e.key.toLowerCase() === 'e') setSentido('entra');
      else if (['1', '2', '3'].includes(e.key)) setDia((['atrasado', 'hoy', 'manana'] as const)[Number(e.key) - 1]);
      else if (e.key === '/') { e.preventDefault(); document.getElementById('dep-buscar')?.focus(); }
      else if (e.key.toLowerCase() === 'c') { const x = document.getElementById('dep-chat-texto'); if (x) { e.preventDefault(); x.focus(); } }
      // O y P: «Todo OK» o «Problema» del primer producto sin controlar; B: los bultos (crítica del 16/12/2026, punto 22).
      else if (['o', 'p'].includes(e.key.toLowerCase())) {
        const b = document.querySelector<HTMLButtonElement>(`.dep-detalle [data-ctl="${e.key.toLowerCase() === 'o' ? 'ok' : 'problema'}"]:not(:disabled)`);
        if (b) { e.preventDefault(); b.scrollIntoView({ block: 'center' }); b.click(); }
      } else if (e.key.toLowerCase() === 'b') {
        const x = document.querySelector<HTMLInputElement>('.dep-detalle .dep-carga input[inputmode="numeric"]');
        if (x) { e.preventDefault(); x.scrollIntoView({ block: 'center' }); x.focus(); }
      } else if (e.key === '?') setAyuda((v) => !v);
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [navegables, abierta, ancha]);

  // Agrupadas por quién lo lleva (en lo que sale) o por cómo llega (en lo que entra). Juntas por título, por si acaso.
  const grupos = (ts: Tarjeta[]) => {
    const out: Array<{ titulo: string; ts: Tarjeta[] }> = [];
    for (const t of ts) {
      const g = grupoDe(t);
      // En lo que entra, el grupo ya lo dice el título del bloque.
      const conFecha = soloVerificar ? `${t.fecha === datos?.hoy ? 'Hoy' : fechaLarga(t.fecha)} · ${t.sentido === 'sale' ? 'Sale' : 'Entra'}` : [dia === 'atrasado' ? fechaLarga(t.fecha) : null, t.sentido === 'sale' ? g : null].filter(Boolean).join(' · ');
      const ya = out.find((x) => x.titulo === conFecha);
      if (ya) ya.ts.push(t); else out.push({ titulo: conFecha, ts: [t] });
    }
    return out;
  };

  const cont = datos?.dias.find((x) => x.nombre === dia);
  return (
    <HoyCtx.Provider value={{ hoy: datos?.hoy }}>
    <div className={`dep${chatCol ? ' dep-con-chat' : ''}${tarjeta && !ancha ? ' dep-abierta' : ''}${embebido ? ' dep-embebido' : ''}`}>
      {instalarApp.ventana}
      {/* Un administrador mirando con «Ver como» (auth.ts): la pantalla de Depósito no tiene el menú del nombre, así que la vuelta
          va acá, siempre a la vista (Rodrigo 16/12/2026: «puse ver como depósito y ahora no puedo volver a mi vista de admin»). */}
      {meta.real_user && !embebido && <div className="dep-ver-como" role="status">
        <Icon name="eye" size={18} /><span>Estás viendo como <b>{meta.me.name}</b> (Depósito). Es solo para mirar.</span>
        <button type="button" onClick={() => verComo(null)}>Volver a {meta.real_user.name.split(' ')[0]}</button>
      </div>}
      {!embebido && <header className="dep-top">
        <div className="dep-marca"><img src="/formas-logo-white.png" alt="Formas" /><span>Hoy en el depósito</span></div>
        <div className="dep-yo">
          <span className="dep-cuando" title={cuando ? `Actualizado a las ${cuando.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}` : undefined}>
            {cargando ? 'Actualizando…' : cuando ? `Al ${cuando.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}` : ''}</span>
          <button type="button" className="dep-icono" onClick={pedir} aria-label="Actualizar" title="Actualizar (se actualiza solo cada 2 minutos)"><Icon name="refresh" size={20} /></button>
          <button type="button" className="dep-icono" onClick={() => elegir(tema === 'contrast' ? 'auto' : 'contrast')} aria-pressed={tema === 'contrast'}
            aria-label="Alto contraste" title={tema === 'contrast' ? 'Volver a los colores de siempre' : 'Alto contraste (para cuando hay mucha luz)'}><Icon name="theme" size={20} /></button>
          {instalarApp.modo && <button type="button" className="dep-salir" onClick={() => void instalarApp.instalar()}
            title="Abrir «Hoy en el depósito» en su propia ventana, con ícono en la barra de tareas o el Dock"><Icon name="download" size={18} /><span>Instalar en la compu</span></button>}
          <a className="dep-salir" href="/rotulador/" title="Rotulador: los rótulos de las cajas de cualquier PDV"><Icon name="printer" size={18} /><span>Rotulador</span></a>
          <span className="dep-nombre">{meta.me.name}</span>
          <a className="dep-salir" href="/auth/salir" title="Salir (en una tablet compartida, para que entre otra persona)"><Icon name="logout" size={18} /><span>Salir</span></a>
        </div>
      </header>}

      <nav className="dep-dias" aria-label="Día">
        {(datos?.dias ?? [{ nombre: 'atrasado' }, { nombre: 'hoy' }, { nombre: 'manana' }] as Array<Partial<Dia> & { nombre: NombreDia }>).map((d, i) => {
          // Cuánto le falta a la mesa (no cuánto hay): baja a medida que se controla. «de N»: el total del día.
          const n = d.faltan != null ? d.faltan : null;
          return (
            <button key={d.nombre} type="button" className={`dep-dia${dia === d.nombre ? ' on' : ''}${d.nombre === 'atrasado' && n ? ' tarde' : ''}`} aria-pressed={dia === d.nombre}
              onClick={() => { setDia(d.nombre); setAbierta(null); }} title={`Atajo: ${i + 1}`}>
              <span className="dep-dia-nombre">{d.nombre === 'atrasado' ? 'Atrasado' : d.nombre === 'hoy' ? 'Hoy' : 'Mañana'}</span>
              <span className="dep-dia-n">{n ?? '–'}</span>
              <span className="dep-dia-fecha">{d.total != null ? (n ? `faltan de ${d.total}` : d.total ? 'listo todo' : 'nada') : ''}{d.fecha && d.nombre !== 'atrasado' ? ` · ${fechaLarga(d.fecha)}` : d.nombre === 'atrasado' ? ' · última semana' : ''}
                {d.problemas ? <b className="dep-dia-prob"> · {d.problemas} con problema</b> : null}</span>
            </button>
          );
        })}
      </nav>

      <div className="dep-cuerpo">
        <section className="dep-lista" aria-label="Tarjetas">
          <div className="dep-sentidos" role="tablist">
            {(['sale', 'entra'] as const).map((s) => (
              <button key={s} type="button" role="tab" aria-selected={sentido === s} className={`dep-sentido${sentido === s ? ' on' : ''}`}
                onClick={() => { setSentido(s); setAbierta(null); }} title={`Atajo: ${s === 'sale' ? 'S' : 'E'}`}>
                <Icon name={s} size={22} />{s === 'sale' ? 'Sale' : 'Entra'}<span className="dep-sentido-n">{cont ? (s === 'sale' ? cont.sale : cont.entra) : ''}</span>
              </button>
            ))}
          </div>
          {verifica && <button type="button" className={`dep-verif-filtro${soloVerificar ? ' on' : ''}`} aria-pressed={soloVerificar}
            onClick={() => { setSoloVerificar((v) => !v); setAbierta(null); }}>
            <Icon name="check" size={18} />Para verificar<span className="dep-sentido-n">{nVerificar}</span></button>}
          <label className="dep-buscar"><Icon name="search" size={18} />
            <input id="dep-buscar" value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar cliente, PDV o producto" aria-label="Buscar" />
            {buscar && <button type="button" onClick={() => setBuscar('')} aria-label="Borrar la búsqueda"><Icon name="x" size={16} /></button>}</label>
          <div className="dep-scroll" ref={lista}>
            {error && <div className="dep-aviso" role="alert">{datos ? 'No se pudo actualizar: se ve lo último que llegó. ' : ''}{error}
              <button type="button" className="dep-btn chico" onClick={pedir}>Reintentar</button></div>}
            {!datos && !error && <Cargando texto="Cargando el día…" />}
            {pdvBuscado.pdv && <PdvEnTodos b={pdvBuscado} abierta={abierta} onAbrir={setAbierta} />}
            {datos && !visibles.length && !pdvBuscado.pdv && <div className="dep-vacio">{q ? 'No hay nada con esa búsqueda.' : sentido === 'sale' ? 'No sale nada este día.' : 'No entra nada este día.'}</div>}
            {datos && !visibles.length && pdvBuscado.pdv && <div className="dep-vacio chico">Nada de esto en {dia === 'hoy' ? 'hoy' : dia === 'manana' ? 'mañana' : 'lo atrasado'} ({sentido === 'sale' ? 'Sale' : 'Entra'}).</div>}
            {soloVerificar ? grupos(pendientes).map((g) => <Grupo key={g.titulo} g={g} etiqueta abierta={abierta} onAbrir={setAbierta} />)
              : BLOQUES.map((b) => {
                const ts = pendientes.filter((t) => mov(t).k === b.k);
                return ts.length > 0 && (
                  <section key={b.k} className={`dep-bloque cr-k-${b.k}`} aria-label={b.titulo}>
                    <h2 className="dep-bloque-t"><Icon name={b.icono} size={20} />{b.titulo}<span>{ts.length}</span></h2>
                    {grupos(ts).map((g) => <Grupo key={g.titulo} g={g} abierta={abierta} onAbrir={setAbierta} />)}
                  </section>
                );
              })}
            {!!hechas.length && (
              <div className="dep-grupo">
                <button type="button" className="dep-plegado" aria-expanded={verHechas} onClick={() => setVerHechas(!verHechas)}>
                  <Icon name={verHechas ? 'down' : 'chevron'} size={16} />Terminadas: controladas, {sentido === 'sale' ? 'ya salieron' : 'ya llegaron'} ({hechas.length})</button>
                {verHechas && hechas.map((t) => <Fila key={t.clave} t={t} etiqueta abierta={t.clave === abierta} onAbrir={() => setAbierta(t.clave)} />)}
              </div>
            )}
          </div>
          {ancha && <div className="dep-atajos">
            <button type="button" className="dep-atajos-b" aria-expanded={ayuda} onClick={() => setAyuda(!ayuda)}><kbd>?</kbd> Atajos del teclado</button>
            {ayuda && <p><kbd>O</kbd> todo OK · <kbd>P</kbd> problema · <kbd>B</kbd> bultos · <kbd>↑</kbd><kbd>↓</kbd> tarjeta · <kbd>S</kbd> sale · <kbd>E</kbd> entra · <kbd>1</kbd><kbd>2</kbd><kbd>3</kbd> día · <kbd>/</kbd> buscar · <kbd>C</kbd> chat</p>}
          </div>}
        </section>

        <section className="dep-detalle" aria-label="Tarjeta abierta">
          {tarjeta ? <Detalle t={tarjeta} motivos={datos?.motivos ?? []} chatAparte={!!chatCol} onVolver={ancha ? undefined : () => setAbierta(null)} onChat={pedir} onCambio={() => { pedir(); if (pdvBuscado.pdv) pdvBuscado.recargar(); }} />
            : <div className="dep-vacio grande">{datos ? 'Elegí una tarjeta de la lista.' : ''}</div>}
        </section>
        {chatCol && <aside className="dep-chat-col" aria-label="Chat interno"><ChatInterno key={chatCol} pedido={chatCol} onCambio={pedir} /></aside>}
      </div>
    </div>
    </HoyCtx.Provider>
  );
}

// ---------- Buscar un PDV en toda la base ----------
// Con un número escrito en el buscador (Rodrigo 16/12/2026: «que puedan buscar por número de PDV y les muestre cuándo está
// pactada la entrega, o si ya se entregó… aunque no esté en el día de hoy; esto es para control»): todas sus tarjetas, de
// cualquier día, arriba de la lista. Se pueden abrir y controlar como las de hoy.
interface BusquedaPdv { pdv: string; encontrado: boolean; cliente: string | null; estado: string | null; hoy: string; tarjetas: Tarjeta[]; bultos: TotalBultosPdv | null;
  sin_fecha: Array<{ nombre: string; cantidad: number | null; estado: string }> }
type PdvBuscado = { pdv: string | null; res: BusquedaPdv | null; cargando: boolean; error: string; recargar: () => void };
function usePdv(q: string): PdvBuscado {
  const pdv = /^\d{4,8}$/.test(q.replace(/^pdv\s*/i, '').trim()) ? q.replace(/^pdv\s*/i, '').trim() : null;
  const [st, setSt] = useState<Omit<PdvBuscado, 'pdv' | 'recargar'>>({ res: null, cargando: false, error: '' });
  const [vuelta, setVuelta] = useState(0);
  useEffect(() => {
    if (!pdv) { setSt({ res: null, cargando: false, error: '' }); return; }
    let vivo = true;
    setSt((x) => ({ ...x, cargando: !x.res || x.res.pdv !== pdv, error: '' }));
    const h = window.setTimeout(() => {
      const pedida = Date.now();
      http<BusquedaPdv>('GET', `/deposito/buscar?pdv=${pdv}`).then((res) => { if (vivo) setSt({ res: { ...res, tarjetas: res.tarjetas.map((t) => ({ ...t, pedida })) }, cargando: false, error: '' }); },
        (e: Error) => { if (vivo) setSt({ res: null, cargando: false, error: e.message }); });
    }, 350);
    return () => { vivo = false; window.clearTimeout(h); };
  }, [pdv, vuelta]);
  const recargar = useCallback(() => setVuelta((n) => n + 1), []);
  return { pdv, ...st, recargar };
}
function PdvEnTodos({ b, abierta, onAbrir }: { b: PdvBuscado; abierta: string | null; onAbrir: (c: string) => void }) {
  const r = b.res;
  return (
    <div className="dep-grupo dep-pdv-todos">
      <h3>PDV {b.pdv} en todos los días</h3>
      {b.cargando && <div className="dep-vacio chico"><Cargando chico texto="Buscando…" /></div>}
      {b.error && <div className="dep-aviso" role="alert">{b.error}</div>}
      {r && !b.cargando && !r.encontrado && <div className="dep-vacio chico">No hay ningún PDV {b.pdv} en Producción.</div>}
      {r && !b.cargando && r.encontrado && <>
        <p className="dep-pdv-cab">{lindo(r.cliente) || 'Sin cliente'} · {nombreEstado(r.estado ?? '')}</p>
        {/* El total de bultos del PDV, de todas sus tarjetas (Rodrigo 16/12/2026). */}
        {textoTotalPdv(r.bultos) && <div className="dep-pdv-bultos"><Icon name="box" size={18} /><b>Total del PDV:</b> {textoTotalPdv(r.bultos, true)}</div>}
        {!r.tarjetas.length && !r.sin_fecha.length && <div className="dep-vacio chico">Todavía no tiene nada en el Cronograma.</div>}
        {r.tarjetas.map((t, i) => (
          <div key={t.clave} className="dep-pdv-fila">
            {(i === 0 || r.tarjetas[i - 1].fecha !== t.fecha || (r.tarjetas[i - 1].hora || '') !== (t.hora || '')) &&
              <span className={`dep-pdv-fecha${t.fecha === r.hoy ? ' hoy' : t.fecha < r.hoy ? ' antes' : ''}`}>{t.fecha === r.hoy ? 'Hoy' : fechaLarga(t.fecha)}{t.hora ? ` · ${t.hora}` : ''}</span>}
            <Fila t={t} etiqueta abierta={t.clave === abierta} onAbrir={() => onAbrir(t.clave)} />
          </div>
        ))}
        {r.sin_fecha.length > 0 && <div className="dep-nota"><Icon name="calendar" size={16} />
          <span>Sin fecha todavía: {r.sin_fecha.map((x) => `${x.cantidad != null ? `${num.format(x.cantidad)} ` : ''}${lindo(x.nombre)} (${nombreEstado(x.estado)})`).join(' · ')}</span></div>}
      </>}
    </div>
  );
}

// La compu y la tablet (desde 760 px): lista y tarjeta lado a lado.
// En la compu con pantalla ancha, el chat interno va en una columna a la derecha (Rodrigo 16/12/2026: «el chat interno
// quizás debería estar en un costado ocupando una columna en la versión desktop»). Dentro del Hub hay además el menú lateral.
function useChatAlCostado(embebido: boolean) {
  const q = `(min-width: ${embebido ? 1500 : 1280}px)`;
  const [si, setSi] = useState(() => matchMedia(q).matches);
  useEffect(() => { const m = matchMedia(q); const h = () => setSi(m.matches); h(); m.addEventListener('change', h); return () => m.removeEventListener('change', h); }, [q]);
  return si;
}
function useAncha() {
  const q = '(min-width: 760px)';
  const [si, setSi] = useState(() => matchMedia(q).matches);
  useEffect(() => { const m = matchMedia(q); const h = () => setSi(m.matches); m.addEventListener('change', h); return () => m.removeEventListener('change', h); }, []);
  return si;
}

// «2 de 3 controlados» (cuando ya se empezó y falta).
const controlados = (t: Tarjeta) => { const n = t.productos.filter((p) => p.control).length; return n && n < t.productos.length ? `${n} de ${t.productos.length} controlados` : null; };

// «2 ítems · 260 productos»: los renglones de la tarjeta y la suma de unidades (con talles, la suma de los talles).
const unidades = (p: Producto) => p.cantidad ?? (p.talles ?? []).reduce((a, x) => a + (x.cantidad ?? 0), 0);
const cantidades = (t: Pick<Tarjeta, 'productos'>) => {
  const items = t.productos.length, total = t.productos.reduce((a, p) => a + unidades(p), 0);
  return `${items} ítem${items === 1 ? '' : 's'}${total ? ` · ${num.format(total)} producto${total === 1 ? '' : 's'}` : ''}`;
};

// Qué movimiento es: color del Cronograma, ícono y palabra (movimientos.ts). En la tarjeta abierta y en las listas sin bloques.
function EtiquetaMov({ t, grande }: { t: Tarjeta; grande?: boolean }) {
  const m = mov(t);
  return <span className={`dep-mov cr-k-${m.k}${grande ? ' grande' : ''}`}><Icon name={m.icono} size={grande ? 18 : 15} />{m.texto}</span>;
}
function Grupo({ g, etiqueta, abierta, onAbrir }: { g: { titulo: string; ts: Tarjeta[] }; etiqueta?: boolean; abierta: string | null; onAbrir: (c: string) => void }) {
  return (
    <div className="dep-grupo">
      {g.titulo && <h3>{g.titulo}</h3>}
      {g.ts.map((t) => <Fila key={t.clave} t={t} etiqueta={etiqueta} abierta={t.clave === abierta} onAbrir={() => onAbrir(t.clave)} />)}
    </div>
  );
}
// etiqueta: la fila dice qué movimiento es; adentro de un bloque ya lo dice el título.
function Fila({ t, etiqueta, abierta, onAbrir }: { t: Tarjeta; etiqueta?: boolean; abierta: boolean; onAbrir: () => void }) {
  const { hoy } = useContext(HoyCtx);
  const e = estadoDe(t, hoy);
  const b = totalBultos(t.bultos);
  return (
    <button type="button" data-clave={t.clave} className={`dep-fila${abierta ? ' on' : ''}`} aria-current={abierta || undefined} onClick={onAbrir}>
      <span className={`dep-estado e-${e.k}`}><span className="dep-estado-i" aria-hidden="true">{e.icono}</span>{e.texto}</span>
      <span className="dep-fila-txt">
        {etiqueta && <EtiquetaMov t={t} />}
        {/* Orden de importancia (Rodrigo 18/12/2026): el N° de PDV bien grande, el cliente, de dónde viene (el proveedor o el
            impresor), si es evento, y cuántos ítems y cuántas unidades en total. */}
        <span className="dep-fila-pdv">{t.pdv ? <span className="dep-fila-pdv-num"><span className="dep-fila-pdv-l">PDV</span><span className="dep-fila-pdv-n">{t.pdv}</span></span> : <span className="dep-fila-pdv-l">Sin PDV</span>}
          {t.evento && <span className="dep-evento"><Icon name="star" size={12} />Evento</span>}{t.beneficio && <span className="dep-beneficio" title="Beneficios al personal">Beneficio</span>}</span>
        <span className="dep-fila-titulo">{titulo(t)}</span>
        {t.lugar && t.tipo !== 'entrega' && <span className={`dep-fila-lugar cr-k-${mov(t).k}`}><Icon name={mov(t).icono} size={15} />{lindo(t.lugar)}</span>}
        <span className="dep-fila-cant">{cantidades(t)}</span>
        {(t.sitio || t.parte || controlados(t)) && <span className="dep-fila-sub">{[t.sitio, t.parte ? `Parte ${t.parte}` : null, controlados(t)].filter(Boolean).join(' · ')}</span>}
        <span className="dep-fila-pie">{t.hora && <span className="dep-hora">{t.hora}</span>}
          {(b || t.sentido === 'sale') && <span className={b ? 'dep-bultos' : 'dep-bultos sin'}><Icon name="box" size={15} />{b ? textoBultos(b) : 'Sin bultos'}</span>}
          {t.notas.length > 0 && <span className="dep-chat-hay" title={t.notas.join(' · ')}><Icon name="note" size={15} />Nota</span>}
          {t.chat?.sin_leer ? <span className="dep-chat-nuevo" title="Mensajes nuevos en el chat interno"><Icon name="chat" size={15} />{t.chat.sin_leer} {t.chat.sin_leer === 1 ? 'nuevo' : 'nuevos'}</span>
            : t.chat?.total ? <span className="dep-chat-hay" title="Tiene chat interno"><Icon name="chat" size={15} />{t.chat.total}</span> : null}</span>
      </span>
    </button>
  );
}

function Detalle({ t, motivos, chatAparte, onVolver, onChat, onCambio }: { t: Tarjeta; motivos: string[]; chatAparte?: boolean; onVolver?: () => void; onChat: () => void; onCambio: () => void }) {
  const { meta } = useMeta();
  const verifica = puedeVerificar(meta.me);
  const controla = puedeControlar(meta.me);
  const bul = useBultos(t, onCambio);
  const sinVerificar = t.productos.filter((p) => p.control && !p.control.verificado).length;
  const { hoy } = useContext(HoyCtx);
  const e = estadoDe(t, hoy);
  const faltan = t.productos.filter((p) => p.listo === false).length;
  const unidad = unidadDeTexto(t.unidad);
  return (
    <div className="dep-det">
      <div className="dep-det-cab">
        {onVolver && <button type="button" className="dep-volver" onClick={onVolver}><Icon name="chevron" size={22} />Volver</button>}
        <div className="dep-det-titulo">
          <span className={`dep-estado grande e-${e.k}`}><span className="dep-estado-i" aria-hidden="true">{e.icono}</span>{e.texto}</span>
          <div>
            <EtiquetaMov t={t} grande />
            <h2>{titulo(t)}{t.evento && <span className="dep-evento"><Icon name="star" size={14} />Evento</span>}{t.beneficio && <span className="dep-beneficio" title="Beneficios al personal">Beneficio</span>}</h2>
            <p>{[t.tipo !== 'entrega' && t.lugar ? lindo(t.lugar) : null, t.pdv ? `PDV ${t.pdv}` : null, t.sitio, t.parte ? `Parte ${t.parte}` : null].filter(Boolean).join(' · ')}</p>
          </div>
        </div>
        <div className="dep-det-datos">
          <span><Icon name="calendar" size={16} />{fechaLarga(t.fecha)}{t.hora ? ` · ${t.hora}` : ''}</span>
          {(t.sentido === 'sale' || t.chofer || (t.tipo !== 'ingreso' && t.tipo !== 'ingreso_impresor')) &&
            <span><Icon name={t.retira_en_formas ? 'home' : 'truck'} size={16} />{t.retira_en_formas ? 'Lo retira el cliente' : t.chofer ? lindo(t.chofer) : 'Sin chofer asignado'}</span>}
          {/* Con la foto de cada uno (Rodrigo 18/12/2026: «para que sea más visual»); sin foto, sus iniciales. */}
          {t.comercial && <span className="dep-persona" title="De qué comercial es el pedido">Comercial:
            <span className="user-inline"><Avatar name={t.comercial} photo={t.comercial_foto} size="xs" />{t.comercial}</span></span>}
          {t.responsables.length > 0 && <span className="dep-persona" title="Quién lo tiene en Producción">Producción:
            {(t.produccion?.length ? t.produccion : t.responsables.map((nombre) => ({ nombre, foto: null }))).map((p) =>
              <span key={p.nombre} className="user-inline"><Avatar name={p.nombre} photo={p.foto} size="xs" />{p.nombre}</span>)}</span>}
          {/* El logo de la unidad, el mismo del resto del Hub (22/12/2026), en vez de un ícono con el nombre. */}
          {unidad && <UnidadBadge k={unidad} />}
        </div>
      </div>

      {t.sentido === 'sale' && !t.hecho && (faltan > 0
        ? <div className="dep-aviso amarillo"><Icon name="alert" size={18} />Faltan {faltan} de {t.productos.length} producto{t.productos.length === 1 ? '' : 's'}: todavía no se puede armar entero.</div>
        : <div className="dep-aviso verde"><Icon name="check" size={18} />Llegó todo: se puede armar.</div>)}
      {t.avisos.map((n) => <div key={n} className="dep-aviso amarillo"><Icon name="alert" size={18} />{n}</div>)}
      {t.notas.map((n) => <div key={n} className="dep-nota"><Icon name="note" size={16} /><span>{n}</span></div>)}

      {verifica && sinVerificar > 0 && <VerificarTodo t={t} n={sinVerificar} onCambio={onCambio} />}

      {t.bocetos && t.bocetos.length > 0 && (
        <section className="dep-bocetos-gral" aria-label="Bocetos generales del PDV">
          <h3><Icon name="boceto" size={18} />Bocetos del PDV</h3>
          {t.bocetos.some((b) => b.origen === 'conversacion') && <p className="dep-bocetos-nota">Los mandaron por la conversación del pedido y no están cargados en un producto.</p>}
          <BocetosLista lista={t.bocetos} conProducto />
        </section>
      )}

      {/* Con 1 a 3 productos, uno por renglón a todo el ancho; con más, en grilla (crítica del 16/12/2026, punto 16). */}
      <ul className={`dep-productos${t.productos.length <= 3 ? ' pocos' : ''}`}>
        {t.productos.map((p) => <ProductoCtl key={p.id} t={t} p={p} motivos={motivos} verifica={verifica} controla={controla} bul={bul} onCambio={onCambio} />)}
      </ul>

      <BultosCtl t={t} bul={bul} />

      {t.pedido_id && !chatAparte ? <ChatInterno key={t.pedido_id} pedido={t.pedido_id} onCambio={onChat} /> : null}
    </div>
  );
}

// ---------- Chat interno del pedido ----------
// El de la pestaña «🔒 Interno» de la conversación del pedido: lo ven Depósito, Producción, Logística y administradores, nunca los
// comerciales. Desde la mesa es lo único que se escribe. Mensajes con texto y fotos (la cámara del celular o la tablet, o
// arrastrar una desde la compu). Enter manda, Shift+Enter baja de renglón. Se actualiza solo cada 30 segundos.
interface MensajeChat { id: number; user_id: number | null; body: string; created_at: string; borrado: boolean; adjuntos: Array<{ id: number; nombre: string; mime: string }> }
interface Chat { pedido: number; nombre: string; mensajes: MensajeChat[]; personas: Array<{ id: number; name: string; photo_url: string | null }>; leido_hasta: number }
const hora = (iso: string) => { const d = new Date(iso); const hoy = new Date().toDateString() === d.toDateString();
  return `${hoy ? '' : `${d.getDate()}/${d.getMonth() + 1} `}${d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}`; };
// Las menciones van como @[Nombre](id): se muestran como @Nombre.
const sinMarcas = (s: string) => s.replace(/@\[([^\]]+)\]\(\d+\)/g, '@$1');

function ChatInterno({ pedido, onCambio }: { pedido: number; onCambio: () => void }) {
  const { meta } = useMeta();
  const yo = meta.me.id;
  const [chat, setChat] = useState<Chat | null>(null);
  const [error, setError] = useState('');
  const [texto, setTexto] = useState('');
  const [fotos, setFotos] = useState<Array<{ tmp: string; url: string; id?: number; error?: string }>>([]);
  const [mandando, setMandando] = useState(false);
  const [arrastrando, setArrastrando] = useState(false);
  const lista = useRef<HTMLDivElement>(null);
  const leidoHasta = useRef(0);

  const pedir = useCallback(async () => {
    try {
      const c = await http<Chat>('GET', `/deposito/chat/${pedido}`);
      setChat(c); setError('');
      const ultimo = c.mensajes.at(-1)?.id ?? 0;
      if (ultimo > Math.max(c.leido_hasta, leidoHasta.current)) {
        leidoHasta.current = ultimo;
        await http('POST', `/deposito/chat/${pedido}/leido`, { hasta: ultimo }).catch(() => undefined);
        onCambio();
      }
    } catch (e) { setError((e as Error).message || 'No se pudo cargar el chat.'); }
  }, [pedido, onCambio]);
  useEffect(() => { void pedir(); const t = setInterval(() => { if (document.visibilityState === 'visible') void pedir(); }, 30_000); return () => clearInterval(t); }, [pedir]);
  // Lo último, a la vista (moviendo solo la lista del chat, no la tarjeta).
  useEffect(() => { const l = lista.current; if (l) l.scrollTop = l.scrollHeight; }, [chat?.mensajes.length]);

  const subir = (files: File[]) => {
    for (const f of files.filter((x) => x.type.startsWith('image/')).slice(0, 6)) {
      const tmp = `${Date.now()}-${Math.random()}`;
      setFotos((fs) => [...fs, { tmp, url: URL.createObjectURL(f) }]);
      (async () => {
        const fd = new FormData();
        fd.append('archivo', await achicarImagen(f, 2000, 1_800_000), f.name || 'foto.jpg');
        const res = await contarEnvio(fetch(`/api/deposito/chat/${pedido}/adjuntos`, { method: 'POST', body: fd, credentials: 'same-origin', headers: cabecerasVerComo() }));
        const data = await res.json().catch(() => null) as { id?: number; error?: string } | null;
        if (!res.ok || !data?.id) throw new Error(data?.error ?? `Error ${res.status}`);
        return data.id;
      })().then((id) => setFotos((fs) => fs.map((x) => (x.tmp === tmp ? { ...x, id } : x))),
        (e: Error) => setFotos((fs) => fs.map((x) => (x.tmp === tmp ? { ...x, error: e.message } : x))));
    }
  };
  const quitar = (tmp: string) => setFotos((fs) => {
    const f = fs.find((x) => x.tmp === tmp);
    if (f) { URL.revokeObjectURL(f.url); if (f.id) http('DELETE', `/mensaje-adjuntos/${f.id}`).catch(() => undefined); }
    return fs.filter((x) => x.tmp !== tmp);
  });
  const subiendo = fotos.some((f) => !f.id && !f.error);
  const mandar = async () => {
    const body = texto.trim();
    const adjuntos = fotos.filter((f) => f.id).map((f) => f.id!);
    if ((!body && !adjuntos.length) || mandando || subiendo) return;
    setMandando(true);
    try {
      await http('POST', `/deposito/chat/${pedido}`, { body, adjuntos });
      setTexto(''); fotos.forEach((f) => URL.revokeObjectURL(f.url)); setFotos([]);
      await pedir();
    } catch (e) { setError((e as Error).message || 'No se pudo mandar.'); } finally { setMandando(false); }
  };

  const persona = (id: number | null) => chat?.personas.find((p) => p.id === id);
  return (
    <section className={`dep-chat${arrastrando ? ' soltar' : ''}`} aria-label="Chat interno con Producción y Logística"
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setArrastrando(true); } }}
      onDragLeave={() => setArrastrando(false)}
      onDrop={(e) => { e.preventDefault(); setArrastrando(false); subir([...e.dataTransfer.files]); }}>
      <header className="dep-chat-cab">
        <Icon name="lock" size={18} />
        <div><b>Chat interno</b><span>Con Producción y Logística. Los comerciales no lo ven.</span></div>
      </header>
      {error && <div className="dep-aviso">{error}</div>}
      <div className="dep-chat-lista" ref={lista}>
        {chat && !chat.mensajes.length && <p className="dep-chat-vacio">Todavía no hay mensajes. Escribí si falta algo, si vino algo mal o para avisar que está listo.</p>}
        {chat?.mensajes.map((m) => {
          const p = persona(m.user_id);
          const mio = m.user_id === yo;
          return (
            <div key={m.id} className={`dep-msj${mio ? ' mio' : ''}`}>
              {!mio && (p?.photo_url ? <img className="dep-msj-foto" src={p.photo_url} alt="" referrerPolicy="no-referrer" /> : <span className="dep-msj-foto">{(p?.name ?? '?').slice(0, 1)}</span>)}
              <div className="dep-msj-globo">
                <div className="dep-msj-quien">{mio ? 'Vos' : p?.name ?? 'Alguien'} · {hora(m.created_at)}</div>
                {m.borrado ? <i className="dep-msj-borrado">Mensaje borrado</i> : <>
                  {m.body && <div className="dep-msj-txt">{sinMarcas(m.body)}</div>}
                  {m.adjuntos.length > 0 && <div className="dep-msj-fotos">{m.adjuntos.map((a) => (
                    a.mime.startsWith('image/') ? <AmpliarFoto key={a.id} url={`/api/deposito/adjuntos/${a.id}`} nombre={a.nombre} etiqueta={`Ver ${a.nombre}`}><img src={`/api/deposito/adjuntos/${a.id}`} alt="" /></AmpliarFoto>
                      : <a key={a.id} href={`/api/deposito/adjuntos/${a.id}`} target="_blank" rel="noreferrer">{a.nombre}</a>))}</div>}
                </>}
              </div>
            </div>
          );
        })}
      </div>
      {fotos.length > 0 && <div className="dep-chat-pend" data-sin-guardar>{fotos.map((f) => (
        <span key={f.tmp} className={f.error ? 'error' : f.id ? '' : 'subiendo'} title={f.error}>
          <img src={f.url} alt="" /><button type="button" onClick={() => quitar(f.tmp)} aria-label="Sacar la foto"><Icon name="x" size={14} /></button>
        </span>))}</div>}
      <div className="dep-chat-escribir">
        <label className="dep-chat-foto" title="Sacar o elegir una foto">
          <Icon name="camera" size={22} /><span>Foto</span>
          <input type="file" accept="image/*" capture="environment" multiple hidden onChange={(e) => { subir([...(e.target.files ?? [])]); e.target.value = ''; }} />
        </label>
        <textarea id="dep-chat-texto" rows={2} value={texto} placeholder="Escribí un mensaje…" onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void mandar(); } }}
          onPaste={(e) => { const fs = [...e.clipboardData.files]; if (fs.length) { e.preventDefault(); subir(fs); } }} />
        <button type="button" className="dep-chat-mandar" disabled={mandando || subiendo || (!texto.trim() && !fotos.some((f) => f.id))} onClick={() => void mandar()}>
          <Icon name="send" size={20} /><span>Mandar</span>
        </button>
      </div>
    </section>
  );
}

// ---------- Parte 2: el control de la mesa ----------
// Cada producto: OK o Problema, con botones grandes. En lo que entra, primero cuántos llegaron (por talle si tiene talles),
// con − y + grandes: si no es lo esperado, el botón pasa a «Llegaron menos» o «Llegaron de más». Un problema pide qué pasó y
// una foto (salvo las diferencias de cantidad) y avisa en el chat interno. Parte 3: Logística verifica o devuelve.
// Rodrigo 16/12/2026: «es importante también que marquen cuántas llegaron».

// Quién verifica: Logística y los administradores (como puedeVerificar de deposito.ts).
const puedeVerificar = (u: Parameters<typeof esDeposito>[0]) => u.role === 'admin' || (tienePerfil(u, 'logistica') && !esDeposito(u));
// Quién marca el control (como puedeControlar de deposito.ts): la mesa, Producción y admin. Logística solo verifica o devuelve.
const puedeControlar = (u: Parameters<typeof esDeposito>[0]) => u.role === 'admin' || esDeposito(u) || tienePerfil(u, 'produccion');
// Por qué Logística devuelve un control (el panel de «Devolver», como el de «Problema»).
const MOTIVOS_DEVOLVER = ['Contar de nuevo', 'Revisar la calidad', 'Falta la foto o no se ve', 'Otro'];
const horaCorta = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }) : '');

// valor null: todavía no se contó (el casillero queda vacío con «?»; el + arranca en 1).
function Contador({ valor, onCambio, etiqueta, esperado }: { valor: number | null; onCambio: (n: number | null) => void; etiqueta: string; esperado: number | null }) {
  const distinto = esperado != null && valor != null && valor !== esperado;
  return (
    <div className={`dep-contador${distinto ? ' distinto' : ''}${valor == null ? ' sin-contar' : ''}`}>
      <span className="dep-contador-et">{etiqueta}{esperado != null && <small>de {num.format(esperado)}</small>}</span>
      <button type="button" disabled={!valor} onClick={() => onCambio(Math.max(0, (valor ?? 0) - 1))} aria-label={`Uno menos (${etiqueta})`}>−</button>
      <input inputMode="numeric" value={valor == null ? '' : String(valor)} placeholder="?" aria-label={etiqueta}
        onChange={(e) => { const d = e.target.value.replace(/\D/g, ''); onCambio(d === '' ? null : Math.min(Number(d), 999999)); }}
        onFocus={(e) => e.target.select()} />
      <button type="button" onClick={() => onCambio((valor ?? 0) + 1)} aria-label={`Uno más (${etiqueta})`}>+</button>
    </div>
  );
}

// La foto del producto, que se abre grande al tocarla; si no hay o no carga, el ícono gris de imagen (crítica del 16/12/2026, punto 20).
function Foto({ src, nombre }: { src: string | null; nombre: string }) {
  const [rota, setRota] = useState(false);
  useEffect(() => setRota(false), [src]);
  const ok = src && !rota;
  if (!ok) return <span className="dep-foto sin"><Icon name="image" size={28} /></span>;
  return <AmpliarFoto url={src} nombre={nombre} className="dep-foto"><img src={src} alt="" loading="lazy" onError={() => setRota(true)} /></AmpliarFoto>;
}

// Lo que se va contando y todavía no se anotó, por tarjeta y producto: si se cambia de tarjeta (o se actualiza la lista),
// al volver sigue ahí. Vive mientras la pantalla está abierta.
const borradores = new Map<string, Record<string, number | null>>();

function ProductoCtl({ t, p, motivos, verifica, controla, bul, onCambio }: { t: Tarjeta; p: Producto; motivos: string[]; verifica: boolean; controla: boolean; bul: BultosEstado; onCambio: () => void }) {
  const toast = useToast();
  const c = p.control;
  const entra = t.sentido === 'entra';
  // Lo que llegó: lo ya anotado, lo que se venía contando o vacío. Nunca precargado con lo esperado: si no, alcanza un
  // toque en «Todo OK» sin contar (crítica del 16/12/2026; Rodrigo: «que marquen cuántas llegaron»).
  const clave = `${t.clave}|${p.id}`;
  const lineas = p.talles ?? [{ id: p.ids[0], talle: 'Llegaron', cantidad: p.cantidad }];
  const inicial = (): Record<string, number | null> => borradores.get(clave)
    ?? Object.fromEntries(lineas.map((x) => [x.id, c?.recibido?.[x.id] ?? null]));
  const [recibido, setRecibidoEstado] = useState<Record<string, number | null>>(inicial);
  const setRecibido = (f: (r: Record<string, number | null>) => Record<string, number | null>) =>
    setRecibidoEstado((r) => { const n = f(r); borradores.set(clave, n); return n; });
  const [editando, setEditando] = useState(!c && controla);
  const [devolviendo, setDevolviendo] = useState(false);
  const [problema, setProblema] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [nota, setNota] = useState('');
  const [fotos, setFotos] = useState<Array<{ tmp: string; url: string; id?: number; error?: string }>>([]);
  const [guardando, setGuardando] = useState(false);
  useEffect(() => { setRecibidoEstado(inicial()); setEditando(!p.control && controla); setProblema(false); setDevolviendo(false); }, [p.control?.at, clave]); // eslint-disable-line react-hooks/exhaustive-deps

  const contado = lineas.every((x) => recibido[x.id] != null);
  const llegaron = Object.values(recibido).reduce<number>((a, b) => a + (b ?? 0), 0);
  const diferencia = entra && contado && p.cantidad != null && llegaron !== p.cantidad;
  const dif = p.cantidad != null ? Math.abs(llegaron - p.cantidad) : 0;
  const motivosVisibles = motivos.filter((m) => entra || !m.startsWith('Llegaron'));
  const sinFoto = motivo.startsWith('Llegaron');
  const subiendo = fotos.some((f) => !f.id && !f.error);

  const subir = (files: File[]) => {
    if (!t.pedido_id) return;
    for (const f of files.filter((x) => x.type.startsWith('image/')).slice(0, 6)) {
      const tmp = `${Date.now()}-${Math.random()}`;
      setFotos((fs) => [...fs, { tmp, url: URL.createObjectURL(f) }]);
      (async () => {
        const fd = new FormData();
        fd.append('archivo', await achicarImagen(f, 2000, 1_800_000), f.name || 'foto.jpg');
        const res = await contarEnvio(fetch(`/api/deposito/chat/${t.pedido_id}/adjuntos`, { method: 'POST', body: fd, credentials: 'same-origin', headers: cabecerasVerComo() }));
        const data = await res.json().catch(() => null) as { id?: number; error?: string } | null;
        if (!res.ok || !data?.id) throw new Error(data?.error ?? `Error ${res.status}`);
        return data.id;
      })().then((id) => setFotos((fs) => fs.map((x) => (x.tmp === tmp ? { ...x, id } : x))),
        (e: Error) => { toast(e.message, true); setFotos((fs) => fs.filter((x) => x.tmp !== tmp)); });
    }
  };
  const guardar = async (estado: 'ok' | 'problema' | null) => {
    if (entra && estado && !contado) { toast('Primero contá cuántos llegaron', true); return; }
    setGuardando(true);
    try {
      await http('POST', '/deposito/control', { tarjeta: t.clave, producto: p.id, estado, ...(entra && estado ? { recibido } : {}),
        ...(estado === 'problema' ? { motivo, nota, adjuntos: fotos.filter((f) => f.id).map((f) => f.id) } : {}) });
      fotos.forEach((f) => URL.revokeObjectURL(f.url));
      setFotos([]); setMotivo(''); setNota(''); setProblema(false);
      borradores.delete(clave);
      // «Deshacer» unos segundos, para un toque sin querer. Solo si antes no había nada marcado (si no, «Cambiar»).
      const deshacer = estado && !c ? { label: 'Deshacer', onClick: () => {
        http('POST', '/deposito/control', { tarjeta: t.clave, producto: p.id, estado: null }).then(() => { toast('Se deshizo el control'); onCambio(); },
          (e: Error) => toast(e.message, true));
      } } : undefined;
      toast(estado == null ? 'Se deshizo el control' : estado === 'ok' && !diferencia ? 'Controlado ✓' : 'Problema anotado: se avisó en el chat interno', false, deshacer);
      onCambio();
    } catch (e) { toast((e as Error).message, true); } finally { setGuardando(false); }
  };
  // Logística: «Verificar» con «Deshacer» unos segundos; «Devolver» con su panel (motivo, nota y foto), no la ventanita del
  // navegador (crítica del 16/12/2026, punto 11).
  const verificar = async (accion: 'ok' | 'devolver' | 'deshacer') => {
    const motivoV = accion === 'devolver' ? [motivo, nota.trim()].filter(Boolean).join(': ') : '';
    setGuardando(true);
    try {
      await http('POST', '/deposito/verificar', { tarjeta: t.clave, producto: p.id, accion, motivo: motivoV,
        ...(accion === 'devolver' ? { adjuntos: fotos.filter((f) => f.id).map((f) => f.id) } : {}) });
      if (accion === 'devolver') { fotos.forEach((f) => URL.revokeObjectURL(f.url)); setFotos([]); setMotivo(''); setNota(''); setDevolviendo(false); }
      const deshacer = accion === 'ok' ? { label: 'Deshacer', onClick: () => {
        http('POST', '/deposito/verificar', { tarjeta: t.clave, producto: p.id, accion: 'deshacer' }).then(() => { toast('Se deshizo la verificación'); onCambio(); },
          (e: Error) => toast(e.message, true));
      } } : undefined;
      toast(accion === 'ok' ? 'Verificado' : accion === 'devolver' ? 'Devuelto a la mesa: se avisó en el chat interno' : 'Se deshizo la verificación', false, deshacer);
      onCambio();
    } catch (e) { toast((e as Error).message, true); } finally { setGuardando(false); }
  };

  return (
    <li className={`dep-producto${c ? ` ctl-${c.verificado === 'devuelto' ? 'devuelto' : c.estado}` : ''}`}>
      <div className="dep-producto-arriba">
        <Foto src={p.foto} nombre={lindo(p.nombre)} />
        <span className="dep-producto-txt">
          <span className="dep-producto-cant">{entra && <small>Esperan</small>}{p.cantidad != null ? num.format(p.cantidad) : '–'}</span>
          <span className="dep-producto-nombre">{lindo(p.nombre)}</span>
          {p.destino && <strong>{p.destino}</strong>}
          {!!p.piezas?.length && <small className="muted">Con {p.piezas.map(lindo).join(p.piezas.length === 2 ? ' y ' : ', ')}</small>}
          {p.sin_logo && <ChipSinLogo grande />}
          {p.np && <span className="dep-np" title="NP del proveedor: el número de pedido que hay que pedir allá">NP proveedor <b>{p.np}</b></span>}
          {p.talles && <span className="dep-talles">{p.talles.map((x) => <span key={x.id}><b>{x.talle}</b> {x.cantidad != null ? num.format(x.cantidad) : '–'}</span>)}</span>}
          {p.listo === false && !p.hecho && <span className="dep-chip amarillo"><span aria-hidden="true">◐</span>{p.falta ?? 'En producción'}</span>}
          {p.listo && !p.hecho && <span className="dep-chip azul"><span aria-hidden="true">●</span>Listo</span>}
          {p.hecho && <span className="dep-chip verde"><span aria-hidden="true">✓</span>{t.sentido === 'sale' ? 'Salió' : 'Llegó'}</span>}
        </span>
      </div>
      {p.bocetos && p.bocetos.length > 0 && <div className="dep-producto-bocetos"><BocetosLista lista={p.bocetos} /></div>}
      {/* Bultos y foto real del producto: su propio renglón, a todo el ancho de la columna (antes iban dentro del texto, al
          lado de la foto, y el editor de bultos se salía de la tarjeta; Rodrigo 17/12/2026: «todo descuajeringado»). */}
      <div className="dep-producto-acc"><div className="dep-carga"><Renglones bul={bul} p={p} /></div><FotoRealCtl t={t} p={p} controla={controla} onCambio={onCambio} /></div>

      {/* El control (lo marcado, contar, OK/Problema): en la compu, a la derecha de la foto y los bultos; en el celular, abajo. */}
      <div className="dep-producto-ctl">

      {/* Lo que marcó la mesa (y lo que dijo Logística). */}
      {c && !editando && (
        <div className={`dep-ctl-hecho ${c.estado}`}>
          <span className="dep-ctl-i" aria-hidden="true">{c.estado === 'ok' ? '✓' : '!'}</span>
          <div>
            <b>{c.estado === 'ok' ? (entra ? `Llegaron ${num.format(llegaron)} · OK` : 'Controlado · OK') : `Problema: ${c.motivo}`}</b>
            {c.estado === 'problema' && entra && p.cantidad != null && <span>Llegaron {num.format(llegaron)} de {num.format(p.cantidad)}</span>}
            {c.nota && <span>{c.nota}</span>}
            <small>{c.quien ?? 'Depósito'} · {horaCorta(c.at)}</small>
            {c.verificado === 'ok' && <small className="dep-verif ok">✔ Verificado por {c.verif_quien ?? 'Logística'} · {horaCorta(c.verif_at)}</small>}
            {c.verificado === 'devuelto' && <small className="dep-verif devuelto">↩ Logística lo devolvió: {c.verif_motivo}</small>}
          </div>
          {!devolviendo && <span className="dep-ctl-acc">
            {verifica && !c.verificado && <><button type="button" className="dep-b verde" disabled={guardando} onClick={() => void verificar('ok')}>Verificar</button>
              <button type="button" className="dep-b" disabled={guardando} onClick={() => { setMotivo(''); setNota(''); setDevolviendo(true); }}>Devolver</button></>}
            {verifica && c.verificado && <button type="button" className="dep-b" disabled={guardando} onClick={() => void verificar('deshacer')}>Deshacer verificación</button>}
            {controla && <button type="button" className="dep-b" onClick={() => setEditando(true)}>{c.verificado === 'devuelto' ? 'Volver a controlar' : 'Cambiar'}</button>}
          </span>}
        </div>
      )}
      {c && !editando && devolviendo && (
        <div className="dep-problema dep-devolver"
          onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
          onDrop={(e) => { e.preventDefault(); subir([...e.dataTransfer.files]); }}>
          <span className="dep-ctl-titulo">¿Qué tiene que revisar la mesa?</span>
          <div className="dep-motivos" role="radiogroup">
            {MOTIVOS_DEVOLVER.map((m) => <button key={m} type="button" role="radio" aria-checked={motivo === m} className={motivo === m ? 'on' : ''} onClick={() => setMotivo(m)}>{m}</button>)}
          </div>
          <textarea rows={2} value={nota} onChange={(e) => setNota(e.target.value)} placeholder={motivo === 'Otro' ? 'Contá qué hay que revisar (obligatorio)' : 'Algo más (opcional)'} />
          {t.pedido_id ? <div className="dep-problema-fotos">
            <label className="dep-grande foto"><Icon name="camera" size={22} />Foto (opcional)
              <input type="file" accept="image/*" capture="environment" multiple hidden onChange={(e) => { subir([...(e.target.files ?? [])]); e.target.value = ''; }} />
            </label>
            {fotos.map((f) => <span key={f.tmp} data-sin-guardar className={`dep-mini${f.id ? '' : ' subiendo'}`}><img src={f.url} alt="" /></span>)}
          </div> : null}
          <div className="dep-ctl-botones">
            <button type="button" className="dep-grande rojo" disabled={guardando || subiendo || !motivo || (motivo === 'Otro' && !nota.trim())}
              onClick={() => void verificar('devolver')}><span aria-hidden="true">↩</span>Devolver a la mesa</button>
            <button type="button" className="dep-b" onClick={() => setDevolviendo(false)}>Cancelar</button>
          </div>
        </div>
      )}
      {!c && !controla && <div className="dep-ctl-espera">Todavía no lo controló la mesa.</div>}

      {editando && (
        <div className="dep-ctl">
          {entra && (
            <div className="dep-ctl-cuenta">
              <span className="dep-ctl-titulo">¿Cuántos llegaron? Contalos</span>
              {lineas.map((x) => (
                <Contador key={x.id} etiqueta={p.talles ? x.talle : 'Llegaron'} esperado={p.talles ? x.cantidad : null} valor={recibido[x.id] ?? null}
                  onCambio={(n) => setRecibido((r) => ({ ...r, [x.id]: n }))} />
              ))}
              {contado && p.cantidad != null && <span className={`dep-ctl-dif${diferencia ? '' : ' igual'}`}>
                Contaste {num.format(llegaron)} de {num.format(p.cantidad)}{diferencia ? ` · ${llegaron < p.cantidad ? 'faltan' : 'sobran'} ${num.format(dif)}` : ' · están todas'}</span>}
            </div>
          )}
          {!problema ? (
            <div className="dep-ctl-botones">
              <button type="button" className={`dep-grande ${diferencia ? 'rojo' : 'verde'}`} disabled={guardando || (entra && !contado)} onClick={() => void guardar('ok')} data-ctl="ok">
                <span aria-hidden="true">{diferencia ? '!' : '✓'}</span>
                {entra && !contado ? 'Contá primero' : diferencia ? `Anotar que ${llegaron < p.cantidad! ? 'faltan' : 'sobran'} ${num.format(dif)}` : 'Todo OK'}</button>
              <button type="button" className="dep-grande rojo-borde" disabled={guardando} onClick={() => setProblema(true)} data-ctl="problema"><span aria-hidden="true">!</span>Problema</button>
              {c && <button type="button" className="dep-b" onClick={() => setEditando(false)}>Cancelar</button>}
              {c && <span className="dep-sep" aria-hidden="true" />}
              {c && <button type="button" className="dep-link-rojo" onClick={() => { if (window.confirm('¿Borrar el control de este producto?')) void guardar(null); }}>Deshacer el control</button>}
            </div>
          ) : (
            <div className="dep-problema"
              onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
              onDrop={(e) => { e.preventDefault(); subir([...e.dataTransfer.files]); }}>
              <span className="dep-ctl-titulo">¿Qué pasó?</span>
              <div className="dep-motivos" role="radiogroup">
                {motivosVisibles.map((m) => <button key={m} type="button" role="radio" aria-checked={motivo === m} className={motivo === m ? 'on' : ''} onClick={() => setMotivo(m)}>{m}</button>)}
              </div>
              <textarea rows={2} value={nota} onChange={(e) => setNota(e.target.value)} placeholder={motivo === 'Otro' ? 'Contá qué pasó (obligatorio)' : 'Algo más (opcional)'} />
              <div className="dep-problema-fotos">
                <label className={`dep-grande foto${!sinFoto && !fotos.length ? ' falta' : ''}`}>
                  <Icon name="camera" size={22} />{sinFoto ? 'Foto (opcional)' : 'Sacar foto'}
                  <input type="file" accept="image/*" capture="environment" multiple hidden onChange={(e) => { subir([...(e.target.files ?? [])]); e.target.value = ''; }} />
                </label>
                {fotos.map((f) => <span key={f.tmp} data-sin-guardar className={`dep-mini${f.id ? '' : ' subiendo'}`}><img src={f.url} alt="" /></span>)}
              </div>
              <div className="dep-ctl-botones">
                <button type="button" className="dep-grande rojo" disabled={guardando || subiendo || !motivo || (!sinFoto && !fotos.some((f) => f.id)) || (motivo === 'Otro' && !nota.trim())}
                  onClick={() => void guardar('problema')}><span aria-hidden="true">!</span>Anotar el problema</button>
                <button type="button" className="dep-b" onClick={() => setProblema(false)}>Cancelar</button>
              </div>
            </div>
          )}
        </div>
      )}
      </div>
    </li>
  );
}

// ---------- Bultos (Rodrigo 16/12/2026: «en cada producto la opción de agregar bultos, y los totales abajo») ----------
// Cada producto tiene su carga siempre a la vista (29/12/2026, opción A): caja, cuántos entran y bultos; nada se abre ni corre lo
// de abajo. Con cuántos entran, los bultos salen solos (porBulto.ts); si va en dos medidas, dos renglones. Abajo, «Bultos
// totales»: la suma de los productos, o a mano cuando van combinados (un bulto con varios productos). Se guarda todo junto en la
// tarjeta (POST /deposito/bultos con renglones: los de un producto llevan su id; los del total a mano, ninguno).
const MEDIDAS_RENGLON: Array<{ k: Medida; nombre: string }> = [{ k: '40x30', nombre: '40×30' }, { k: '60x40', nombre: '60×40' }, { k: 'otra', nombre: 'Otra' }];
// Lo que había sin detalle (anotado desde la Ruta o el Cronograma): el total a mano, un renglón por medida. Con un solo producto,
// todos los bultos son de ese.
function renglonesDe(t: Tarjeta): Renglon[] {
  const b = t.bultos;
  const rs: Renglon[] = t.renglones?.length ? t.renglones.map((r) => ({ ...r }))
    : b ? MEDIDAS.flatMap((m, i) => (b[m.k] ? [{ cantidad: b[m.k], medida: MEDIDAS_RENGLON[i].k, detalle: null, productos: [] }] : [])) : [];
  return t.productos.length === 1 ? rs.map((r) => (r.productos.length ? r : { ...r, productos: [t.productos[0].id] })) : rs;
}
const paraGuardar = (rs: Renglon[]) => rs.filter((r) => r.cantidad).map((r) => ({ cantidad: r.cantidad, medida: r.medida, detalle: r.detalle, productos: r.productos, ...(r.por_caja ? { por_caja: r.por_caja } : {}), ...(r.por_bulto ? { por_bulto: r.por_bulto } : {}) }));
const medidaTexto = (r: Renglon) => (r.medida === 'otra' ? (r.detalle ? r.detalle.replace(/x/gi, '×') : 'otra medida') : r.medida.replace('x', '×'));
const esManual = (r: Renglon) => r.productos.length !== 1;
const textoRenglones = (rs: Renglon[]) => rs.filter((r) => r.cantidad).map((r) => `${num.format(r.cantidad!)} de ${medidaTexto(r)}`).join(' · ');

// El estado de los bultos de la tarjeta abierta, con guardado solo (un segundo después del último cambio, y al cambiar de tarjeta).
// Lo que se escribe manda: una respuesta del servidor nunca lo pisa si es de antes de guardarlo (guardarBultos.ts).
const colaBultos = crearCola<Renglon[]>((clave, rs) => http('POST', '/deposito/bultos', { tarjeta: clave, renglones: paraGuardar(rs) }));
const iguales = (a: Renglon[], b: Renglon[]) => JSON.stringify(paraGuardar(a)) === JSON.stringify(paraGuardar(b));
function useBultos(t: Tarjeta, onCambio: () => void) {
  const toast = useToast();
  const clave = t.clave, pedida = t.pedida ?? 0;
  const delServidor = () => colaBultos.propio(clave, pedida) ?? renglonesDe(t);
  const [rs, setRs] = useState<Renglon[]>(delServidor);
  const [estado, setEstado] = useState<'' | 'guardando' | 'guardado'>('');
  const timer = useRef<number>();
  const cambio = useRef(onCambio); cambio.current = onCambio;
  useEffect(() => colaBultos.escuchar({ estado: (k, e) => { if (k === clave) setEstado(e); }, listo: () => cambio.current(),
    error: (m) => toast(`No se guardaron los bultos: ${m}`, true) }), [clave, toast]);
  useEffect(() => { setEstado(''); setRs(delServidor()); return () => { window.clearTimeout(timer.current); colaBultos.enviar(); }; }, [clave]); // eslint-disable-line react-hooks/exhaustive-deps
  // Llegó algo nuevo del servidor. Si es lo mismo que hay, no se toca nada; lo que está a medio cargar (la caja elegida, sin los
  // bultos) tampoco se pierde, salvo que ese producto ya venga con sus bultos.
  useEffect(() => {
    if (colaBultos.propio(clave, pedida)) return;
    const nuevos = renglonesDe(t);
    setRs((antes) => (iguales(nuevos, antes) ? antes : [...nuevos, ...antes.filter((r) => !r.cantidad && !nuevos.some((n) => n.productos.join() === r.productos.join()))]));
  }, [clave, pedida, JSON.stringify([t.bultos, t.renglones])]); // eslint-disable-line react-hooks/exhaustive-deps
  const cambiar = (n: Renglon[], ya = false) => {
    setRs(n);
    if (!colaBultos.pendiente(clave) && iguales(n, rs)) return;   // nada nuevo para guardar
    setEstado('');
    colaBultos.poner(clave, n);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(colaBultos.enviar, ya ? 0 : 1000);
  };
  return { rs, cambiar, estado, sinGuardar: colaBultos.pendiente(clave) };
}
type BultosEstado = ReturnType<typeof useBultos>;

// Un número que se escribe (con el teclado numérico en el celular).
function Numero({ etiqueta, valor, onCambio, nombre, foco }: { etiqueta: string; valor: number | null; onCambio: (n: number | null) => void; nombre: string; foco?: boolean }) {
  return <label className="dep-num">{etiqueta}<input inputMode="numeric" autoFocus={foco} value={valor || ''} placeholder="0" aria-label={`${etiqueta}${nombre}`} onFocus={(e) => e.target.select()}
    onChange={(e) => { const d = e.target.value.replace(/\D/g, '').slice(0, 6); onCambio(Number(d) || null); }} /></label>;
}

// Un renglón: la caja (y cuál, si es «Otra») y un dato, el que se elige: cuántos entran por bulto o cuántos bultos son. El otro se lee
// abajo y nunca se escribe solo. En dos medidas, la primera pide los dos: lo que no entra ahí va en la que sigue.
function RenglonBultos({ r, nombre, onCambio, onEntran, onBultos, onSacar, ultimo }: { r: Renglon; nombre: string; onCambio: (c: Partial<Renglon>) => void; onEntran?: (n: number | null) => void; onBultos: (n: number | null) => void; onSacar?: () => void; ultimo: boolean }) {
  const modo = onEntran ? modoDe(r) : 'bultos';
  const [eligio, setEligio] = useState(false);   // al elegir cómo cargar, el cursor va al campo
  return (
    <div className="dep-renglon">
      <div className="dep-num dep-caja"><span>Caja</span>
        <div className="dep-seg" role="group" aria-label={`Caja${nombre}`}>
          {MEDIDAS_RENGLON.map((m) => (m.k === 'otra' && r.medida === 'otra'
            ? <input key={m.k} autoFocus={!r.detalle && !r.cantidad} value={r.detalle ?? ''} placeholder="30x50" maxLength={30} aria-label={`Qué medida${nombre}`} onChange={(e) => onCambio({ detalle: e.target.value || null })} />
            : <button key={m.k} type="button" className={r.medida === m.k ? 'activo' : undefined} aria-pressed={r.medida === m.k} onClick={() => onCambio({ medida: m.k, detalle: null })}>{m.nombre}</button>))}
        </div>
      </div>
      {onEntran && ultimo && <div className="dep-num dep-modo"><span>Cargar por</span>
        <div className="dep-seg dos" role="group" aria-label={`Cargar por${nombre}`}>
          {([['entran', 'Entran'], ['bultos', 'Bultos']] as const).map(([k, n]) => <button key={k} type="button" className={modo === k ? 'activo' : undefined} aria-pressed={modo === k} onClick={() => { setEligio(true); onCambio({ modo: k }); }}>{n}</button>)}
        </div>
      </div>}
      {onEntran && (!ultimo || modo === 'entran') && <Numero key="entran" etiqueta="Entran por bulto" valor={r.por_caja ?? null} onCambio={onEntran} nombre={nombre} foco={eligio} />}
      {(!ultimo || modo === 'bultos') && <Numero key="bultos" etiqueta="Cuántos bultos" valor={r.cantidad} onCambio={onBultos} nombre={nombre} foco={eligio} />}
      {onSacar && <button type="button" className="dep-renglon-sacar" aria-label={`Sacar esta medida${nombre}`} title="Sacar esta medida" onClick={onSacar}><Icon name="trash" size={18} /></button>}
    </div>
  );
}

// Los renglones de un grupo: los de un producto (`p`), o los del total a mano. Siempre hay uno a la vista, aunque esté vacío.
function Renglones({ bul, p, pie }: { bul: BultosEstado; p?: Producto; pie?: ReactNode }) {
  const [cada, setCada] = useState(false);
  const mios = bul.rs.flatMap((r, i) => ((p ? r.productos.length === 1 && r.productos[0] === p.id : esManual(r)) ? [i] : []));
  // La primera vez, la caja que más se usó con este producto; si no, 40×30.
  const usual = mios.length ? undefined : p?.entran_antes?.[0];
  const nuevo: Renglon = { cantidad: null, medida: usual?.medida ?? '40x30', detalle: usual?.detalle ?? null, productos: p ? [p.id] : [] };
  const ver = mios.length ? mios.map((i) => bul.rs[i]) : [nuevo];
  const total = p?.cantidad ?? null;
  // Los míos quedan en su lugar; uno nuevo va al final.
  const poner = (n: Renglon[]) => bul.cambiar([...bul.rs.flatMap((r, i) => { const k = mios.indexOf(i); return k < 0 ? [r] : n[k] ? [n[k]] : []; }), ...n.slice(mios.length)]);
  const editar = (k: number, c: Partial<Renglon>) => poner((p ? recalcular<Renglon> : (_: number | null, x: Renglon[]) => x)(total, ver.map((r, i) => (i === k ? { ...r, ...c } : r))));
  const nombre = p ? ` de ${lindo(p.nombre)}${p.destino ? ` para ${p.destino}` : ''}` : '';
  // Cuántos entraron otras veces en la caja elegida: se sugiere, y se usa con un toque.
  const antes = p?.cantidad && ver.every((r) => !r.cantidad && !r.por_caja)
    ? p.entran_antes?.find((a) => a.medida === ver[0].medida && (a.medida !== 'otra' || !ver[0].detalle || a.detalle === cajaPlana(ver[0].detalle))) : undefined;
  const como = p ? resumenBultos(total, ver) : null;
  const hay = ver.reduce((a, r) => a + (r.cantidad ?? 0), 0);
  const aMano = !!total && hay > 1 && hay <= Math.min(MAX_A_MANO, total) && ver.some((r) => r.cantidad && !r.por_caja);
  return (
    <>
      {ver.map((r, k) => <RenglonBultos key={k} r={r} nombre={k ? `${nombre}, medida ${k + 1}` : nombre} ultimo={k === ver.length - 1} onCambio={(c) => editar(k, c)}
        onEntran={total ? (n) => editar(k, conEntran(total, ver, k, n)) : undefined} onBultos={(n) => editar(k, p ? conBultos(ver, k, n) : { cantidad: n })}
        onSacar={ver.length > 1 ? () => bul.cambiar(bul.rs.filter((_, i) => i !== mios[k]), true) : undefined} />)}
      <div className="dep-renglon-pie">
        {antes ? <>
          <span className="dep-como">{textoAntes(antes)}</span>
          <button type="button" className="dep-b dep-usar" onClick={() => editar(0, { ...conEntran(total, ver, 0, antes.por_caja), detalle: ver[0].detalle ?? antes.detalle })}>Usar {num.format(antes.por_caja)}</button>
        </> : <>
          {como && <span className={`dep-como${como.mal ? ' mal' : hay ? ' bien' : ''}`} role="status">{como.texto}</span>}
          <span className="dep-renglon-acc">
            {aMano && <button type="button" className="dep-link" onClick={() => setCada(true)}>Corregir cada bulto</button>}
            {hay > 0 && <button type="button" className="dep-link dep-renglon-mas" onClick={() => poner([...ver, { cantidad: null, medida: ver.some((r) => r.medida === '40x30') ? '60x40' : '40x30', detalle: null, productos: nuevo.productos }])}><Icon name="plus" size={16} />Otra medida</button>}
          </span>
        </>}
        {pie}
      </div>
      {cada && p && total && <CadaBulto p={p} total={total} rs={ver} onCerrar={() => setCada(false)} onListo={(xs) => { setCada(false); poner(conCadaBulto(ver, xs)); }} />}
    </>
  );
}

// Cuántos van en cada bulto (Rodrigo 29/12/2026): arranca como está repartido y se corrige el que haga falta. Tiene que sumar lo que
// lleva el producto: arriba dice siempre cuánto falta o sobra.
function CadaBulto({ p, total, rs, onCerrar, onListo }: { p: Producto; total: number; rs: Renglon[]; onCerrar: () => void; onListo: (xs: number[]) => void }) {
  const [xs, setXs] = useState<number[]>(() => cadaBulto(total, rs));
  const cajas = rs.flatMap((r) => Array.from({ length: r.cantidad ?? 0 }, () => medidaTexto(r)));
  const falta = total - xs.reduce((a, b) => a + b, 0), vacios = xs.filter((x) => !x).length;
  const ultimo = xs[xs.length - 1] + falta;
  const bien = !falta && !vacios;
  // En el body: adentro de la carga (un contenedor que mide su ancho) la ventana quedaría recortada.
  return createPortal(
    <Modal title="Cuántos van en cada bulto" onClose={onCerrar} footer={<>
      <button type="button" className="btn" onClick={onCerrar}>Cancelar</button>
      <button type="button" className="btn primary" disabled={!bien} onClick={() => onListo(xs)}>Listo</button></>}>
      <div className="dep-cada">
        <div className="dep-cada-cab">
          <p>{lindo(p.nombre)}: <b>{num.format(total)}</b> en {xs.length} bultos</p>
          <div className="dep-cada-falta"><span className={bien ? 'bien' : 'mal'} role="status">{falta > 0 ? `Faltan ${num.format(falta)}` : falta < 0 ? `Sobran ${num.format(-falta)}` : vacios ? 'Hay un bulto vacío' : 'Suma justo'}</span>
            {falta !== 0 && ultimo > 0 && <button type="button" className="dep-link" onClick={() => setXs([...xs.slice(0, -1), ultimo])}>{falta > 0 ? 'Sumarlos al último' : 'Sacarlos del último'}</button>}
            {!falta && total >= xs.length && <button type="button" className="dep-link" onClick={() => setXs(partes(total, xs.length))}>Repartir parejo</button>}</div>
        </div>
        <div className="dep-cada-lista">
          {xs.map((x, i) => <Numero key={i} etiqueta={`Bulto ${i + 1}`} nombre={rs.length > 1 ? `, ${cajas[i]}` : ''} valor={x} onCambio={(n) => setXs(xs.map((y, k) => (k === i ? n ?? 0 : y)))} />)}
        </div>
      </div>
    </Modal>, document.body);
}

// En cada producto, además de los bultos: la «Foto real» al salir o al entrar (Rodrigo 16/12/2026: «por cada producto una
// foto», por ahora opcional). Se saca con la cámara y queda también en el chat interno del pedido.
function FotoRealCtl({ t, p, controla, onCambio }: { t: Tarjeta; p: Producto; controla: boolean; onCambio: () => void }) {
  const toast = useToast();
  const [subiendo, setSubiendo] = useState<string | null>(null);   // la vista previa mientras sube
  const f = p.foto_real;
  const etiqueta = t.sentido === 'sale' ? 'al salir' : 'al entrar';
  const subir = async (file: File | undefined) => {
    if (!file || !t.pedido_id) return;
    const url = URL.createObjectURL(file);
    setSubiendo(url);
    try {
      const fd = new FormData();
      fd.append('archivo', await achicarImagen(file, 2000, 1_800_000), file.name || 'foto.jpg');
      const res = await contarEnvio(fetch(`/api/deposito/chat/${t.pedido_id}/adjuntos`, { method: 'POST', body: fd, credentials: 'same-origin', headers: cabecerasVerComo() }));
      const data = await res.json().catch(() => null) as { id?: number; error?: string } | null;
      if (!res.ok || !data?.id) throw new Error(data?.error ?? `Error ${res.status}`);
      await http('POST', '/deposito/foto', { tarjeta: t.clave, producto: p.id, adjunto: data.id });
      toast(`Foto real ${etiqueta} guardada`);
      onCambio();
    } catch (e) { toast((e as Error).message || 'No se pudo guardar la foto.', true); } finally { URL.revokeObjectURL(url); setSubiendo(null); }
  };
  const sacar = async () => {
    try { await http('POST', '/deposito/foto', { tarjeta: t.clave, producto: p.id, adjunto: null }); toast('Se sacó la foto real'); onCambio(); }
    catch (e) { toast((e as Error).message, true); }
  };
  const input = <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void subir(e.target.files?.[0]); e.target.value = ''; }} />;
  if (subiendo) return <span className="dep-foto-real"><img src={subiendo} alt="" /><span>Subiendo…</span></span>;
  if (f) {
    const src = `/api/deposito/adjuntos/${f.adjunto_id}`;
    const titulo = `Foto real ${etiqueta}${f.quien ? `, de ${f.quien}` : ''}`;
    return (
      <span className="dep-foto-real">
        <AmpliarFoto url={src} nombre={titulo} title={titulo} etiqueta={`Ver la ${titulo.replace('Foto', 'foto')}`}><img src={src} alt="" loading="lazy" /></AmpliarFoto>
        <span>Foto real</span>
        {controla && <label className="dep-link">Cambiar{input}</label>}
        {controla && <button type="button" className="dep-link-rojo" onClick={() => void sacar()}>Sacar</button>}
      </span>
    );
  }
  if (!controla || !t.pedido_id) return null;
  return <label className="dep-bultos-prod vacio dep-foto-real-btn"><Icon name="camera" size={18} />Foto real{input}</label>;
}

// Los bocetos (Rodrigo 17/12/2026: «para control del depo»): la miniatura (la imagen, o la primera hoja del PDF) y, al
// tocarla, el visor con el boceto entero (todas las hojas del PDF). No dice si está aprobado: en la mesa solo se mira.
function BocetosLista({ lista, conProducto }: { lista: Boceto[]; conProducto?: boolean }) {
  const [abierto, setAbierto] = useState<Boceto | null>(null);
  return (
    <>
      <ul className="dep-bocetos">
        {lista.map((b) => (
          <li key={b.id}>
            <button type="button" className="dep-boceto" onClick={() => setAbierto(b)} aria-label={`Ver el boceto${b.producto && conProducto ? ` de ${lindo(b.producto)}` : ''}`}>
              <span className="dep-boceto-mini">{esImagenBoceto(b) ? <img src={b.url} alt="" loading="lazy" /> : <MiniPdfBoceto url={b.url} />}</span>
              <span className="dep-boceto-txt">
                <b>Boceto</b>
                {conProducto && b.producto ? <span>{lindo(b.producto)}</span>
                  : b.origen === 'conversacion' ? <span title={b.nombre}>De la conversación{b.enviado?.quien ? ` · ${b.enviado.quien.split(' ')[0]}` : ''}</span>
                  : <span>Tocá para verlo</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {abierto && <VisorBoceto b={abierto} onClose={() => setAbierto(null)} />}
    </>
  );
}
const esImagenBoceto = (b: Boceto) => !!b.mime?.startsWith('image/');

// La primera hoja de un PDF, chiquita (pdf.js se carga solo cuando hace falta). Queda guardada mientras la pantalla esté abierta.
const minisPdf = new Map<string, string>();
function MiniPdfBoceto({ url }: { url: string }) {
  const [src, setSrc] = useState(() => minisPdf.get(url) ?? null);
  useEffect(() => {
    if (src) return;
    let vivo = true;
    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
        const res = await fetch(url, { credentials: 'same-origin', headers: cabecerasVerComo() });
        if (!res.ok) return;
        const doc = await pdfjs.getDocument({ data: new Uint8Array(await res.arrayBuffer()) }).promise;
        const page = await doc.getPage(1);
        const vp = page.getViewport({ scale: 160 / page.getViewport({ scale: 1 }).width });
        const canvas = document.createElement('canvas');
        canvas.width = vp.width; canvas.height = vp.height;
        await page.render({ canvasContext: canvas.getContext('2d')!, viewport: vp }).promise;
        await doc.destroy();
        const dato = canvas.toDataURL('image/jpeg', 0.8);
        minisPdf.set(url, dato);
        if (vivo) setSrc(dato);
      } catch { /* sin miniatura: queda el ícono */ }
    })();
    return () => { vivo = false; };
  }, [url, src]);
  return src ? <img src={src} alt="" /> : <span className="dep-boceto-pdf"><Icon name="boceto" size={20} /><small>PDF</small></span>;
}

// El boceto entero, encima de la pantalla: el PDF con todas sus hojas (pdf.js, igual en la compu y en el celular) o la
// imagen. Se cierra con la X, tocando afuera o con Esc.
function VisorBoceto({ b, onClose }: { b: Boceto; onClose: () => void }) {
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [onClose]);
  return (
    <div className="dep-visor-fondo" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="dep-visor" role="dialog" aria-modal="true" aria-label="Boceto">
        <div className="dep-visor-cab">
          <b>{b.producto ? `Boceto · ${lindo(b.producto)}` : b.origen === 'conversacion' ? b.nombre.replace(/\.[a-z0-9]+$/i, '') : 'Boceto'}</b>
          <a className="dep-link" href={b.url} target="_blank" rel="noreferrer"><Icon name="external" size={16} />Abrir aparte</a>
          <BotonCerrar onClick={onClose} autoFocus />
        </div>
        <div className="dep-visor-cuerpo">
          {esImagenBoceto(b) ? <img src={b.url} alt="Boceto" />
            : <VistaPdf url={b.url} paginas={200} cargando="Cargando el boceto…" ayuda="Probá con «Abrir aparte»." />}
        </div>
      </div>
    </div>
  );
}

// Dos lugares pueden llamarse igual. La cuenta sigue a la dirección y espera a que estén todos sus productos.
function resumenDestinos(productos: Producto[], rs: Renglon[]) {
  if (!productos.some((p) => p.dir)) return '';
  const porProducto = new Map<string, number>();
  for (const r of rs) porProducto.set(r.productos[0], (porProducto.get(r.productos[0]) ?? 0) + (r.cantidad ?? 0));
  const porLugar = new Map<number, { nombre: string; n: number; falta: boolean }>();
  for (const p of productos) {
    if (!p.dir || !p.destino) continue;
    const lugar = porLugar.get(p.dir) ?? { nombre: p.destino, n: 0, falta: false };
    const n = porProducto.get(p.id) ?? 0;
    lugar.n += n;
    if (!n) lugar.falta = true;
    porLugar.set(p.dir, lugar);
  }
  return [...porLugar.values()].map(({ nombre, n, falta }) => `${nombre} · ${falta ? 'falta contar' : textoBultos(n)}`).join(' / ');
}

// Abajo: «Bultos totales». La suma de los productos; o a mano, cuando van combinados (un bulto con varios productos).
function BultosCtl({ t, bul }: { t: Tarjeta; bul: BultosEstado }) {
  const manual = bul.rs.filter(esManual);
  const aMano = manual.length > 0;
  const cuentan = aMano ? manual : bul.rs;
  const total = cuentan.reduce((a, r) => a + (r.cantidad ?? 0), 0);
  const reparto = aMano ? '' : resumenDestinos(t.productos, bul.rs);
  const deProductos = bul.rs.filter((r) => !esManual(r)).reduce((a, r) => a + (r.cantidad ?? 0), 0);
  const [editando, setEditando] = useState(false);
  const [rotulos, setRotulos] = useState(false);
  useEffect(() => { setEditando(false); setRotulos(false); }, [t.clave]);
  return (
    <div className="dep-bultos-ctl" data-sin-guardar={bul.sinGuardar || undefined}>
      <div className="dep-bultos-cab"><Icon name="box" size={22} /><b>{total ? `Bultos totales: ${num.format(total)}` : 'Bultos totales'}</b>
        <span>{total ? textoRenglones(cuentan) : 'Todavía no se anotaron: van en cada producto'}</span>
        <span className="dep-bultos-estado" role="status">{bul.estado === 'guardando' ? 'Guardando…' : bul.estado === 'guardado' ? '✓ Guardado' : bul.sinGuardar ? 'Sin guardar…' : ''}</span></div>
      {!aMano && !editando && t.productos.length > 1 && <div className="dep-bultos-pie">
        <span>{reparto || (deProductos ? 'Es la suma de los productos.' : '')}</span>
        <button type="button" className="dep-b" onClick={() => setEditando(true)}>
          Poner el total a mano (van combinados)</button>
      </div>}
      {(aMano || editando) && <>
        <span className="dep-bultos-nota">A mano: cuando un bulto lleva varios productos. Este es el total que ven la Ruta y el Cronograma{deProductos ? ` (los productos suman ${num.format(deProductos)})` : ''}.</span>
        <Renglones bul={bul}
          pie={<button type="button" className="dep-link" onClick={() => { setEditando(false); bul.cambiar(bul.rs.filter((r) => !esManual(r)), true); }}>
            Volver a la suma de los productos</button>} />
      </>}
      {/* Los rótulos de las cajas, uno por bulto (23/12/2026). Espera a que se guarden los bultos: salen de ahí. */}
      {t.tipo === 'entrega' && <div className="dep-bultos-pie">
        <span>Un rótulo por bulto, para la Zebra.</span>
        <button type="button" className="dep-b dep-b-icono" disabled={bul.sinGuardar || bul.estado === 'guardando'} onClick={() => setRotulos(true)}><Icon name="printer" size={18} />Imprimir rótulos</button>
      </div>}
      {rotulos && <Rotulos tarjeta={t.clave} onCerrar={() => setRotulos(false)} />}
    </div>
  );
}

// Para Logística: verificar de una todo lo controlado de la tarjeta.
function VerificarTodo({ t, n, onCambio }: { t: Tarjeta; n: number; onCambio: () => void }) {
  const toast = useToast();
  return (
    <div className="dep-verificar">
      <Icon name="check" size={20} /><span><b>{n === 1 ? '1 producto controlado' : `${n} productos controlados`}</b> por el depósito, para verificar.</span>
      <button type="button" className="dep-b verde" onClick={async () => {
        try { await http('POST', '/deposito/verificar', { tarjeta: t.clave, accion: 'ok' }); toast('Verificado'); onCambio(); } catch (e) { toast((e as Error).message, true); }
      }}>Verificar todo</button>
    </div>
  );
}
