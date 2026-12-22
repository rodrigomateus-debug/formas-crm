import { useEffect, useState } from 'react';
import { http, Cargando, useMeta, useToast, useAsync } from '../lib';

// Email marketing, parte 6 (src/worker/envio.ts, docs/EMAIL-MARKETING.md): el envío real por Amazon SES. La ven Marketing y
// los administradores; la cambia solo un administrador (y queda registrado). Las claves de AWS no se cargan acá: son secretos
// del Worker.

interface Envio {
  activo: boolean; region: string; desde: string; responder_a: string; config_set: string; topic_arn: string; por_segundo: number; por_dia: number;
  claves: boolean; sns_url: string | null; faltan: string[]; puede_cambiar: boolean;
  numeros: { ultimas_24h: number; enviados_30d: number; rebotes_30d: number; quejas_30d: number; errores_30d: number } | null;
  cuenta: null | { error: string } | { produccion: boolean; enviando: boolean; estado: string | null; max_24h: number | null; por_segundo_max: number | null; enviados_24h: number | null };
  frenos: { rebotes_min: number; rebotes: number; quejas_min: number; quejas: number };
}
const n = (x: number | null | undefined) => (x ?? 0).toLocaleString('es-AR');
const pct = (a: number, b: number) => (b ? `${(Math.round((a / b) * 1000) / 10).toLocaleString('es-AR')}%` : '—');
const CAMPOS = ['region', 'desde', 'responder_a', 'config_set', 'topic_arn', 'por_segundo', 'por_dia'] as const;

export function EnvioPanel() {
  const { meta } = useMeta();
  const toast = useToast();
  const [probar, setProbar] = useState(false);
  const res = useAsync(() => http<Envio>('GET', `/marketing/envio${probar ? '?probar=1' : ''}`), [probar]);
  const [f, setF] = useState<Record<string, string>>({});
  const [guardando, setGuardando] = useState(false);
  const d = res.data;
  useEffect(() => { if (d) setF(Object.fromEntries(CAMPOS.map((k) => [k, String(d[k] ?? '')]))); }, [d]);
  const admin = !!d?.puede_cambiar && !meta.real_user;
  const guardar = async (extra: Record<string, unknown> = {}) => {
    setGuardando(true);
    try {
      await http('PUT', '/marketing/envio', { ...f, por_segundo: Number(f.por_segundo), por_dia: Number(f.por_dia), ...extra });
      toast('Guardado'); res.reload?.();
    } catch (e) { toast((e as Error).message, true); }
    setGuardando(false);
  };
  if (res.error) return <div className="panel panel-body muted">{res.error}</div>;
  if (!d) return <Cargando />;
  const c = d.cuenta && !('error' in d.cuenta) ? d.cuenta : null;
  const campo = (k: (typeof CAMPOS)[number], titulo: string, ayuda: string, tipo = 'text') => (
    <label className="field">{titulo}
      <input className="input" type={tipo} value={f[k] ?? ''} disabled={!admin} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))} />
      <span className="small muted">{ayuda}</span>
    </label>
  );
  return (
    <>
      <p className="muted small" style={{ maxWidth: 760 }}>
        Los mails de las campañas salen por Amazon SES desde un subdominio propio, cada uno con sus datos, su link de baja y la baja en un clic de Gmail.
        Las bajas, los rebotes duros y las quejas van solos a la supresión.
      </p>
      <div className="panel"><div className="panel-body stack" style={{ gap: 10 }}>
        <div className="row wrap" style={{ gap: 10, alignItems: 'center' }}>
          <span className={`estado-cliente ${d.activo ? 'ec-activo' : 'ec-dormido'}`}>{d.activo ? 'Envío real prendido' : 'Modo prueba (no sale nada)'}</span>
          <span className="grow" />
          {admin && !d.activo && <button className="btn primary" disabled={guardando || d.faltan.length > 0}
            onClick={() => confirm('Desde ahora, las campañas que se programen salen de verdad. ¿Prender el envío real?') && guardar({ activo: true })}>Prender el envío real</button>}
          {admin && d.activo && <button className="btn" disabled={guardando}
            onClick={() => confirm('Las campañas que se están mandando quedan esperando hasta que se vuelva a prender. ¿Apagar el envío real?') && guardar({ activo: false })}>Apagar</button>}
        </div>
        {d.faltan.length > 0 && <div className="small mk-avisos"><b>Para mandar de verdad falta:</b>
          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{d.faltan.map((x) => <li key={x}>{x}</li>)}</ul></div>}
        {d.numeros && <div className="small">
          Últimas 24 horas: <b>{n(d.numeros.ultimas_24h)}</b> de {n(d.por_dia)} por día · Últimos 30 días: {n(d.numeros.enviados_30d)} enviados,
          rebotes duros {n(d.numeros.rebotes_30d)} ({pct(d.numeros.rebotes_30d, d.numeros.enviados_30d)}), marcaron spam {n(d.numeros.quejas_30d)} ({pct(d.numeros.quejas_30d, d.numeros.enviados_30d)})
          {d.numeros.errores_30d ? `, SES no aceptó ${n(d.numeros.errores_30d)}` : ''}.
        </div>}
        <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
          <button className="btn" disabled={res.loading} onClick={() => (probar ? res.reload?.() : setProbar(true))}>Consultar la cuenta de SES</button>
          {d.cuenta && 'error' in d.cuenta && <span className="small" style={{ color: 'var(--ui-negative-ink)' }}>{d.cuenta.error}</span>}
          {c && <span className="small">
            {c.produccion ? 'Fuera del sandbox' : <b>En el sandbox (solo a casillas verificadas, 200 por día)</b>} · cupo {c.max_24h != null && c.max_24h > 0 ? n(c.max_24h) : 'sin límite'} por día,
            {' '}{n(c.enviados_24h)} usados · hasta {n(c.por_segundo_max)} por segundo · {c.estado === 'HEALTHY' ? 'cuenta sana' : c.estado === 'PROBATION' ? <b>AWS tiene la cuenta en revisión</b> : c.estado === 'SHUTDOWN' ? <b>AWS pausó la cuenta</b> : c.estado ?? ''}
            {!c.enviando && <b> · SES no deja mandar</b>}
          </span>}
        </div>
      </div></div>

      <Seguimiento />

      <div className="panel"><div className="panel-head"><h3>Configuración</h3>{!admin && <span className="small muted">La cambia un administrador.</span>}</div>
        <div className="panel-body">
          <div className="grid-2" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }}>
            {campo('desde', 'Dirección de envío', 'Del subdominio verificado en SES (por ejemplo novedades@…). El nombre que se ve es «Formas» o «Nombre de Formas», según la campaña.', 'email')}
            {campo('responder_a', 'Casilla de respuestas', 'A donde van las respuestas de las campañas que firma «Formas». Las que firma una persona le responden a ella.', 'email')}
            {campo('region', 'Región de AWS', 'Donde está la cuenta de SES, por ejemplo us-east-1.')}
            {campo('config_set', 'Configuration set', 'El de SES que manda entregas, rebotes y quejas al tema de SNS.')}
            {campo('topic_arn', 'Tema de SNS (opcional)', 'Si se carga, solo se aceptan avisos de ese tema.')}
            {campo('por_segundo', 'Mails por segundo', 'Hasta lo que permita la cuenta de SES (se respeta el menor).', 'number')}
            {campo('por_dia', 'Tope por día', 'Para calentar el dominio nuevo: empezá bajo y subilo de a poco si no hay rebotes ni quejas. También se respeta el cupo de SES.', 'number')}
          </div>
          {admin && <div className="row" style={{ marginTop: 12 }}><button className="btn primary" disabled={guardando} onClick={() => guardar()}>Guardar</button></div>}
          {d.sns_url && <div className="small" style={{ marginTop: 14 }}>
            <b>Dirección para la suscripción de SNS</b> (HTTPS): <code style={{ wordBreak: 'break-all' }}>{d.sns_url}</code>{' '}
            <button className="btn ghost" onClick={() => { void navigator.clipboard?.writeText(d.sns_url!); toast('Copiada'); }}>Copiar</button>
            <div className="muted">Lleva una clave: no la compartas. Al suscribirla, el Hub confirma la suscripción solo.</div>
          </div>}
          {!d.claves && <p className="small muted" style={{ marginTop: 12 }}>Las claves de AWS no se cargan acá: van como secretos del Worker (AWS_SES_ACCESS_KEY_ID y AWS_SES_SECRET_ACCESS_KEY).</p>}
        </div>
      </div>

      <div className="panel"><div className="panel-head"><h3>Frenos</h3></div>
        <div className="panel-body small stack" style={{ gap: 4 }}>
          <div>Una campaña se pausa sola si rebota el {d.frenos.rebotes * 100}% o más (desde {d.frenos.rebotes_min} enviados) o si la marcan como spam el {(d.frenos.quejas * 100).toLocaleString('es-AR')}% o más
            (desde {d.frenos.quejas_min} quejas). AWS revisa la cuenta con 5% de rebotes o 0,1% de quejas.</div>
          <div>Si AWS pausa la cuenta o las claves dejan de andar, se pausan las campañas que se estaban mandando. Se reanudan a mano, después de revisar.</div>
          <div>Además, cada mail se vuelve a controlar justo antes de salir: supresión, permiso, tema y el tope de la semana por contacto.</div>
        </div>
      </div>
    </>
  );
}

// Parte 7 (seguimiento.ts): la llave «Medir aperturas y clics». La ven Marketing y Admin; la cambia Admin.
function Seguimiento() {
  const toast = useToast();
  const { meta } = useMeta();
  const res = useAsync(() => http<{ prendido: boolean; puede_cambiar: boolean }>('GET', '/marketing/seguimiento'), []);
  const d = res.data;
  if (!d) return null;
  const cambiar = async (prendido: boolean) => {
    try { await http('PUT', '/marketing/seguimiento', { prendido }); toast(prendido ? 'Medición prendida' : 'Medición apagada'); res.reload?.(); }
    catch (e) { toast((e as Error).message, true); }
  };
  return (
    <div className="panel"><div className="panel-head"><h3>Aperturas y clics</h3>
      <span className={`estado-cliente ${d.prendido ? 'ec-activo' : 'ec-dormido'}`}>{d.prendido ? 'Se miden' : 'No se miden'}</span>
      <span className="grow" />
      {d.puede_cambiar && !meta.real_user && (d.prendido
        ? <button className="btn" onClick={() => confirm('Los mails que salgan desde ahora no van a medir aperturas ni clics. ¿Apagar?') && cambiar(false)}>Apagar</button>
        : <button className="btn primary" onClick={() => cambiar(true)}>Prender</button>)}
    </div>
      <div className="panel-body small stack" style={{ gap: 4, maxWidth: 760 }}>
        <span>Cada mail lleva una imagen invisible (cuenta la apertura) y sus links pasan un instante por el Hub antes de ir a destino (cuenta el clic). Lo ves en cada campaña.</span>
        <span className="muted">El pie del mail lo avisa. Los clics de antivirus que prueban todos los links solos no cuentan. Las aperturas son estimadas: Apple Mail abre todos los mails solo.</span>
      </div>
    </div>
  );
}
