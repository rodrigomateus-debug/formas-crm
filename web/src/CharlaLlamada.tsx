import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';
import { http, useToast, Icon } from './lib';

// La llamada de la charla semanal (pedido de Rodrigo del 10/12/2026; src/worker/charlas.ts, docs/CHARLAS.md).
//
// Al tocar «Empezar la charla» se abre una ventana grande con la asistente (un personaje propio, de la familia de Chispín),
// los temas que va a preguntar y lo que se va hablando. Se puede achicar a una cajita en la esquina y seguir hablando
// mientras se navega por el Hub (por ejemplo, para buscar un dato). Vive en la raíz de la app (App.tsx y Movil.tsx), así que
// cambiar de pantalla no corta la charla.
//
// Pasos: probar el micrófono (elegirlo y ver la barra) → conectar → charlar (con Pausa / Seguir y cambio de micrófono) →
// cortar: le avisa al Hub con el id de la conversación para que baje la transcripción y arme los cambios para revisar.

export interface TemaLlamada { n: number; tipo: string; nombre: string; empresa: string | null; detalle: string }
export type Modo = 'validacion' | 'automatico';
export interface CharlaParaLlamar { id: number; estado: string; agenda: TemaLlamada[]; modo?: Modo }

// Cómo termina la charla (pedido de Rodrigo del 21/12/2026): con validación, por defecto, o automático. Queda el último que
// eligió cada uno; se puede cambiar en la pantalla de la charla y antes de empezar.
export function ModoCharla({ modo, onCambio }: { modo: Modo; onCambio: (m: Modo) => void }) {
  const toast = useToast();
  const elegir = async (m: Modo) => {
    if (m === modo) return;
    onCambio(m);
    try { await http('PUT', '/charlas/modo', { modo: m }); } catch (e) { onCambio(modo); toast((e as Error).message, true); }
  };
  return (
    <div className="charla-modo">
      <div className="seg" role="group" aria-label="Al terminar la charla">
        {([['validacion', 'Con validación'], ['automatico', 'Automático']] as const).map(([k, t]) => (
          <button key={k} type="button" className={modo === k ? 'on' : ''} aria-pressed={modo === k} onClick={() => elegir(k)}>{t}</button>
        ))}
      </div>
      <p className="small muted">{modo === 'automatico'
        ? 'Al cortar se guardan los cambios y salen los mails que pidas, sin preguntarte. Lo que no quede claro espera tu revisión.'
        : 'Al final ves todos los cambios y los mails, y los aprobás juntos o de a uno.'}</p>
    </div>
  );
}

// ---------- Estado compartido: la pantalla de la charla sabe si hay una en curso ----------
type Fase = 'probando' | 'conectando' | 'hablando' | 'cerrando' | 'lista';
let actual: { charla: CharlaParaLlamar; fase: Fase } | null = null;
const oyentes = new Set<() => void>();
function cambiar(v: typeof actual) { actual = v; oyentes.forEach((f) => f()); }
const suscribir = (f: () => void) => { oyentes.add(f); return () => { oyentes.delete(f); }; };
/** La charla en curso (o null), para mostrar «Volver a la charla» y recargar cuando termina. */
export function useCharlaEnCurso() { return useSyncExternalStore(suscribir, () => actual); }
let abrirDesdeAfuera: ((c: CharlaParaLlamar) => void) | null = null;
let agrandarDesdeAfuera: (() => void) | null = null;
export function abrirLlamada(c: CharlaParaLlamar) { if (actual) agrandarDesdeAfuera?.(); else abrirDesdeAfuera?.(c); }

// ---------- Micrófonos ----------
const MIC_KEY = 'charla.microfono';
const leerMic = () => { try { return localStorage.getItem(MIC_KEY) ?? ''; } catch { return ''; } };
export function useMicrofonos() {
  const [lista, setLista] = useState<MediaDeviceInfo[]>([]);
  const [elegido, setElegido] = useState<string>(leerMic);
  const cargar = async () => {
    const ds = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput' && d.deviceId);
    setLista(ds);
    setElegido((e) => (ds.some((d) => d.deviceId === e) ? e : ds.find((d) => d.deviceId === 'default')?.deviceId ?? ds[0]?.deviceId ?? ''));
  };
  const elegir = (id: string) => { setElegido(id); try { localStorage.setItem(MIC_KEY, id); } catch { /* sin almacenamiento */ } };
  return { lista, elegido, elegir, cargar };
}

export function SelectorMic({ lista, elegido, onElegir }: { lista: MediaDeviceInfo[]; elegido: string; onElegir: (id: string) => void }) {
  if (!lista.length) return null;
  return (
    <label className="llamada-mic small">
      <Icon name="mic" size={14} />
      <select className="input" value={elegido} onChange={(e) => onElegir(e.target.value)} aria-label="Micrófono">
        {lista.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Micrófono ${i + 1}`}</option>)}
      </select>
    </label>
  );
}

export function Nivel({ valor, bajo }: { valor: number; bajo?: boolean }) {
  return <div className={`charla-nivel${bajo ? ' bajo' : ''}`} aria-hidden><span style={{ width: `${Math.min(100, Math.round(valor * 100))}%` }} /></div>;
}

// Escucha el micrófono elegido y avisa el nivel (para la prueba de antes de empezar).
function PruebaMic({ deviceId, onNivel }: { deviceId: string; onNivel: (v: number) => void }) {
  useEffect(() => {
    let frenar = false;
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    let raf = 0;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: deviceId ? { deviceId: { exact: deviceId } } : true });
        if (frenar) { stream.getTracks().forEach((t) => t.stop()); return; }
        ctx = new AudioContext();
        const an = ctx.createAnalyser();
        an.fftSize = 512;
        ctx.createMediaStreamSource(stream).connect(an);
        const buf = new Uint8Array(an.fftSize);
        const paso = () => {
          an.getByteTimeDomainData(buf);
          let pico = 0;
          for (const b of buf) pico = Math.max(pico, Math.abs(b - 128) / 128);
          onNivel(Math.min(1, pico * 2.5));
          raf = requestAnimationFrame(paso);
        };
        paso();
      } catch { onNivel(0); }
    })();
    return () => { frenar = true; cancelAnimationFrame(raf); stream?.getTracks().forEach((t) => t.stop()); void ctx?.close(); };
  }, [deviceId]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

// ---------- La asistente ----------
// Una «forma» azul como Chispín, con vincha y micrófono verde lima: abre la boca con su propia voz (--boca) y, cuando te
// escucha, le sale un aro que late con tu voz (--oye). Parpadea; en pausa cierra los ojos.
// La asistente: una chica animada con vincha (web/public/asistente). En reposo parpadea y respira; cuando habla la IA, mueve
// la boca. Son dos videos cortos en loop, sin sonido; la imagen fija queda debajo mientras cargan (o si no hay video).
export function Asistente({ estado, boca, oye, chica }: { estado: 'habla' | 'escucha' | 'pausa' | 'espera'; boca: number; oye: number; chica?: boolean }) {
  const reposo = useRef<HTMLVideoElement>(null);
  const hablando = useRef<HTMLVideoElement>(null);
  const habla = estado === 'habla';
  useEffect(() => {
    for (const [v, activo] of [[reposo.current, !habla && estado !== 'pausa'], [hablando.current, habla]] as const) {
      if (!v) continue;
      if (activo) v.play().catch(() => {}); else v.pause();
    }
  }, [habla, estado]);
  return (
    <div className={`asistente ${estado}${chica ? ' chica' : ''}`} style={{ ['--boca' as string]: boca.toFixed(2), ['--oye' as string]: oye.toFixed(2) }} aria-hidden>
      <span className="asistente-aro" />
      <span className="asistente-cara">
        <img src="/asistente/asistente.webp" alt="" />
        <video ref={reposo} src="/asistente/reposo.mp4" muted loop playsInline autoPlay preload="auto" className={habla ? '' : 'activo'} />
        <video ref={hablando} src="/asistente/habla.mp4" muted loop playsInline preload="auto" className={habla ? 'activo' : ''} />
      </span>
    </div>
  );
}

type Sesion = {
  endSession: () => Promise<void>; getId: () => string; getInputVolume: () => number; getOutputVolume: () => number;
  changeInputDevice: (c: { inputDeviceId?: string }) => Promise<void>; setMicMuted: (m: boolean) => void; setVolume: (o: { volume: number }) => void;
  sendContextualUpdate: (t: string) => void; sendUserActivity: () => void;
};
type Linea = { rol: 'ia' | 'vos'; texto: string };

// ---------- La ventana (o la cajita) de la llamada, montada una sola vez en la raíz ----------
export default function LlamadaCharla() {
  const toast = useToast();
  const navigate = useNavigate();
  const [charla, setCharla] = useState<CharlaParaLlamar | null>(null);
  const [modo, setModo] = useState<Modo>('validacion');
  const [fase, setFase] = useState<Fase>('probando');
  const [chica, setChica] = useState(false);
  const [habla, setHabla] = useState<'ia' | 'vos'>('ia');
  const [lineas, setLineas] = useState<Linea[]>([]);
  const [nivel, setNivel] = useState(0);
  const [boca, setBoca] = useState(0);
  const [maxPrueba, setMaxPrueba] = useState(0);
  const [mudo, setMudo] = useState(false);
  const [pausa, setPausa] = useState(false);
  const mics = useMicrofonos();
  const sesion = useRef<Sesion | null>(null);
  const convId = useRef<string | null>(null);
  const cerrada = useRef(false);
  const charlaRef = useRef<CharlaParaLlamar | null>(null);
  const fin = useRef<HTMLDivElement>(null);

  const ponerFase = (f: Fase, c = charlaRef.current) => { setFase(f); cambiar(c ? { charla: c, fase: f } : null); };

  // Abrir: permiso del micrófono, la lista de micrófonos y la prueba.
  useEffect(() => {
    abrirDesdeAfuera = async (c) => {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: true });
        s.getTracks().forEach((t) => t.stop());
      } catch {
        toast('Sin micrófono no se puede hacer la charla: dale permiso al navegador y probá de nuevo.', true);
        return;
      }
      await mics.cargar();
      charlaRef.current = c;
      cerrada.current = false;
      sesion.current = null; convId.current = null;
      setCharla(c); setModo(c.modo ?? 'validacion'); setLineas([]); setMaxPrueba(0); setPausa(false); setMudo(false); setChica(false); setHabla('ia');
      ponerFase('probando', c);
    };
    agrandarDesdeAfuera = () => setChica(false);
    return () => { abrirDesdeAfuera = null; agrandarDesdeAfuera = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const cerrar = () => { charlaRef.current = null; setCharla(null); cambiar(null); };

  const terminar = async () => {
    if (cerrada.current) return;
    cerrada.current = true;
    ponerFase('cerrando');
    try { await sesion.current?.endSession(); } catch { /* ya estaba cerrada */ }
    const id = convId.current ?? sesion.current?.getId();
    const c = charlaRef.current;
    try {
      if (id && c) { await http('POST', `/charlas/${c.id}/terminar`, { conversation_id: id }); ponerFase('lista'); setChica(false); return; }
      toast('La charla no llegó a empezar. Probá de nuevo.', true);
    } catch (e) { toast((e as Error).message, true); }
    cerrar();
  };

  const empezar = async () => {
    const c = charlaRef.current;
    if (!c) return;
    ponerFase('conectando');
    cerrada.current = false;
    try {
      const { signed_url, dynamic_variables } = await http<{ signed_url: string; dynamic_variables: Record<string, string | number> }>('POST', `/charlas/${c.id}/iniciar`, { modo });
      const { Conversation } = await import('@elevenlabs/client');
      sesion.current = await Conversation.startSession({
        signedUrl: signed_url,
        dynamicVariables: dynamic_variables,
        ...(mics.elegido ? { inputDeviceId: mics.elegido } : {}),
        onConnect: ({ conversationId }: { conversationId: string }) => { convId.current = conversationId; ponerFase('hablando'); },
        onDisconnect: () => { void terminar(); },
        onModeChange: ({ mode }: { mode: string }) => setHabla(mode === 'speaking' ? 'ia' : 'vos'),
        onMessage: ({ message, source }: { message: string; source: string }) => setLineas((l) => [...l, { rol: source === 'user' ? 'vos' : 'ia', texto: message }]),
        onError: (m: string) => toast(`Error en la charla: ${m}`, true),
      } as never) as unknown as Sesion;
      convId.current = sesion.current.getId() || convId.current;
    } catch (e) {
      toast((e as Error).message, true);
      ponerFase('probando');
    }
  };

  // Durante la charla: la voz de cada uno (para la boca y el aro), y un aviso si en 12 segundos no llegó nada del micrófono.
  // En pausa: cada 2 segundos «sigue ahí», para que la IA no la apure.
  useEffect(() => {
    if (fase !== 'hablando') return;
    if (pausa) {
      setNivel(0); setBoca(0); setMudo(false);
      const t = setInterval(() => { try { sesion.current?.sendUserActivity(); } catch { /* cerrada */ } }, 2000);
      return () => clearInterval(t);
    }
    let ultimaVoz = Date.now();
    const t = setInterval(() => {
      const v = sesion.current?.getInputVolume?.() ?? 0;
      setNivel(v);
      setBoca(sesion.current?.getOutputVolume?.() ?? 0);
      if (v > 0.04) ultimaVoz = Date.now();
      setMudo(Date.now() - ultimaVoz > 12000);
    }, 120);
    return () => clearInterval(t);
  }, [fase, pausa]);

  // Lo último que se dijo, siempre a la vista.
  useEffect(() => { fin.current?.scrollIntoView({ block: 'end' }); }, [lineas, chica]);

  // Cerrar la pestaña con la charla abierta: avisa (y si igual se va, se corta y queda para procesar).
  useEffect(() => {
    if (fase !== 'hablando' && fase !== 'conectando') return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    addEventListener('beforeunload', h);
    return () => removeEventListener('beforeunload', h);
  }, [fase]);

  // Esc achica la ventana (no corta la charla).
  useEffect(() => {
    if (!charla || chica) return;
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') { if (fase === 'probando') cerrar(); else if (fase !== 'lista') setChica(true); } };
    addEventListener('keydown', h);
    return () => removeEventListener('keydown', h);
  }, [charla, chica, fase]); // eslint-disable-line react-hooks/exhaustive-deps

  const cambiarMic = async (id: string) => {
    mics.elegir(id);
    if (fase !== 'hablando') { setMaxPrueba(0); return; }
    try { await sesion.current?.changeInputDevice({ inputDeviceId: id }); setMudo(false); } catch (e) { toast(`No se pudo cambiar el micrófono: ${(e as Error).message}`, true); }
  };

  const pausar = (si: boolean) => {
    const s = sesion.current;
    if (!s) return;
    try {
      s.setMicMuted(si);
      s.setVolume({ volume: si ? 0 : 1 });
      s.sendContextualUpdate(si
        ? 'La vendedora puso la charla en pausa para buscar algo. Su micrófono está apagado. No le hables ni le preguntes si está ahí: esperá en silencio a que vuelva.'
        : 'La vendedora volvió de la pausa. Retomá donde quedaron, sin repetir todo: si estaba buscando un dato, preguntale qué encontró.');
      setPausa(si);
    } catch (e) { toast(`No se pudo ${si ? 'pausar' : 'retomar'}: ${(e as Error).message}`, true); }
  };

  if (!charla) return null;
  const enVivo = fase === 'hablando';
  const estadoAsis = pausa ? 'pausa' : enVivo ? (habla === 'ia' ? 'habla' : 'escucha') : 'espera';
  const titulo = fase === 'probando' ? 'Antes de empezar, probá el micrófono' : fase === 'conectando' ? 'Conectando…' : fase === 'cerrando' ? 'Cerrando la charla…'
    : fase === 'lista' ? '¡Listo! Gracias' : pausa ? 'En pausa: no te escucha' : habla === 'ia' ? 'Te está hablando' : 'Te escucha';
  // Una vez que se escuchó la voz, queda habilitado; solo vuelve a pedir la prueba si cambia el micrófono.
  // (Antes el máximo se leía de un valor viejo y el botón se prendía y apagaba con el ruido del momento.)
  const anda = maxPrueba > 0.15;
  const botones = enVivo && (
    <>
      {pausa
        ? <button type="button" className="btn primary" onClick={() => pausar(false)}><Icon name="mic" size={15} />Seguir</button>
        : <button type="button" className="btn" onClick={() => pausar(true)} title="Apaga el micrófono y el parlante: la IA espera hasta que vuelvas"><Icon name="pausa" size={15} />Pausa</button>}
      <button type="button" className="btn danger" onClick={terminar}><Icon name="x" size={15} />Terminar</button>
    </>
  );

  // ---------- Achicada: una cajita en la esquina, para seguir navegando ----------
  if (chica) {
    const ultima = [...lineas].reverse().find((l) => l.rol === 'ia');
    return (
      <div className="llamada-chica" data-no-interrumpir role="dialog" aria-label="Charla semanal en curso">
        <button type="button" className="llamada-chica-cara" onClick={() => setChica(false)} title="Agrandar">
          <Asistente estado={estadoAsis} boca={boca} oye={nivel} chica />
        </button>
        <div className="llamada-chica-txt">
          <b>{titulo}</b>
          {mudo && !pausa ? <span className="small bad-text">No me llega tu voz</span> : ultima ? <span className="small muted ellipsis">{ultima.texto}</span> : null}
        </div>
        <div className="llamada-chica-botones">
          {enVivo && (pausa
            ? <button type="button" className="btn sm primary" onClick={() => pausar(false)} title="Seguir"><Icon name="mic" size={14} /></button>
            : <button type="button" className="btn sm" onClick={() => pausar(true)} title="Pausa"><Icon name="pausa" size={14} /></button>)}
          <button type="button" className="btn sm" onClick={() => setChica(false)} title="Agrandar"><Icon name="agrandar" size={14} /></button>
          {enVivo && <button type="button" className="btn sm danger" onClick={terminar} title="Terminar"><Icon name="x" size={14} /></button>}
        </div>
      </div>
    );
  }

  // ---------- La ventana grande ----------
  return (
    <div className="llamada-fondo" data-no-interrumpir={fase === 'hablando' || fase === 'conectando' || undefined}>
      <div className="llamada" role="dialog" aria-modal="true" aria-label="Charla semanal">
        <header className="llamada-cab">
          <Asistente estado={estadoAsis} boca={boca} oye={fase === 'probando' ? nivel : enVivo ? nivel : 0} />
          <div className="grow">
            <div className="small muted">Charla semanal</div>
            <h2 aria-live="polite">{titulo}</h2>
            {enVivo && <Nivel valor={nivel} bajo={mudo && !pausa} />}
            {enVivo && mudo && !pausa && <p className="small bad-text">No me llega tu voz: revisá que el micrófono no esté silenciado o elegí otro.</p>}
            {enVivo && pausa && <p className="small muted">Buscá lo que necesites (podés achicar esta ventana y navegar el Hub). Cuando vuelvas, tocá «Seguir».</p>}
          </div>
          {fase !== 'lista' && fase !== 'probando' && <button type="button" className="btn ghost" onClick={() => setChica(true)} title="Achicar y seguir navegando el Hub (Esc)"><Icon name="achicar" size={16} />Achicar</button>}
          {(fase === 'probando' || fase === 'lista') && <button type="button" className="btn ghost icon" onClick={cerrar} aria-label="Cerrar"><Icon name="x" size={18} /></button>}
        </header>

        {fase === 'lista' ? (
          <div className="llamada-fin">
            {modo === 'automatico'
              ? <p>En un minuto se guardan los cambios en el Hub y salen los mails que pediste. En la pantalla de la charla ves <b>lo que se hizo</b> y lo que haya quedado para revisar.</p>
              : <p>En un minuto aparecen en la pantalla de la charla los <b>cambios para guardar en el Hub</b> con lo que contaste. Revisalos: nada se guarda sin tu OK.</p>}
            <button type="button" className="btn primary" onClick={() => { cerrar(); navigate('/charla'); }}>Ver los cambios</button>
          </div>
        ) : (
          <div className="llamada-cuerpo">
            <section className="llamada-temas">
              <h3>{charla.agenda.length ? `Te va a preguntar por ${charla.agenda.length} ${charla.agenda.length === 1 ? 'tema' : 'temas'}` : 'Esta semana no hay nada trabado'}</h3>
              {charla.agenda.length === 0 && <p className="small muted">La charla va a ser cortita: solo si hay algo nuevo.</p>}
              <ol>
                {charla.agenda.map((t) => (
                  <li key={`${t.tipo}-${t.n}`}><b>{t.nombre}</b>{t.empresa ? <span className="muted"> · {t.empresa}</span> : null}<div className="small muted">{t.detalle}</div></li>
                ))}
                <li className="muted"><b>Al final:</b> si hay algo nuevo (un cliente, un negocio).</li>
              </ol>
            </section>
            <section className="llamada-charla">
              {fase === 'probando' ? (
                <div className="llamada-prueba">
                  <PruebaMic deviceId={mics.elegido} onNivel={(v) => { setNivel(v); setMaxPrueba((m) => Math.max(m, v)); }} />
                  <SelectorMic lista={mics.lista} elegido={mics.elegido} onElegir={cambiarMic} />
                  <Nivel valor={nivel} />
                  <p className="small muted">{anda ? 'Te escucho bien.' : 'Decí algo en voz alta: la barra se tiene que mover. Si no se mueve, elegí otro micrófono.'}</p>
                  <p className="small muted">Son unos {Math.max(3, charla.agenda.length + 2)} minutos. Usá auriculares si podés. También podés pedirle que mande un mail desde tu casilla.</p>
                  <ModoCharla modo={modo} onCambio={setModo} />
                </div>
              ) : (
                <div className="llamada-lineas" aria-live="polite">
                  {lineas.length === 0 && <p className="muted small">{fase === 'conectando' ? 'Conectando con la asistente…' : 'Acá va a aparecer lo que se habla.'}</p>}
                  {lineas.map((l, i) => <p key={i} className={l.rol}><b>{l.rol === 'ia' ? 'Asistente' : 'Vos'}</b>{l.texto}</p>)}
                  <div ref={fin} />
                </div>
              )}
            </section>
          </div>
        )}

        {fase !== 'lista' && (
          <footer className="llamada-pie">
            {fase === 'probando' ? (
              <>
                <button type="button" className="btn" onClick={cerrar}>Cancelar</button>
                {!anda && <button type="button" className="btn" onClick={empezar} title="Si la barra no se mueve, lo más probable es que la IA tampoco te escuche">Empezar igual</button>}
                <button type="button" className="btn primary" onClick={empezar} disabled={!anda}><Icon name="mic" size={16} />Empezar la charla</button>
              </>
            ) : (
              <>
                {enVivo && <SelectorMic lista={mics.lista} elegido={mics.elegido} onElegir={cambiarMic} />}
                <span className="grow" />
                {botones}
              </>
            )}
          </footer>
        )}
      </div>
    </div>
  );
}
