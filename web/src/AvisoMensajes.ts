import { useEffect } from 'react';
import { useMeta } from './lib';
import { alLeerNotificaciones, refrescarNotificaciones } from './Notificaciones';
import { alLeerNoLeidas, refrescarNoLeidas } from './pages/Conversacion';
import { alLlegarMensaje } from './presencia';
import { prepararAlTocar, sonarPor } from './sonidoMensajes';

// Cuando a la persona le llega un mensaje suena el Hub (idea del Buzón del 28/12/2026; docs/CONVERSACION.md).
//
// Qué es un mensaje: lo que escribió otra persona en una conversación que sigue (también el chat interno), una mención, una
// respuesta o un comentario en una tarea suya. Los avisos automáticos, las tareas que le asignan y lo propio no suenan.
//
// Se entera por dos lados, sin preguntarle a la base más seguido que antes:
// - La conexión de presencia.ts avisa en el momento, también con la pestaña en segundo plano.
// - Si esa conexión no está, las lecturas que el Hub ya hace cada 45 segundos con la pestaña a la vista.
const RECIENTE_MS = 10 * 60_000;   // de una lectura, solo lo de recién: marcar como no leído algo viejo no suena

export function useAvisoMensajes() {
  const { meta } = useMeta();
  const mirandoComo = !!meta.real_user;
  const activo = !mirandoComo && meta.me.sonido_mensajes !== 0;

  useEffect(() => (activo ? prepararAlTocar() : undefined), [activo]);

  useEffect(() => {
    if (mirandoComo) return;   // «Ver como»: los mensajes son de otra persona
    const visto = { mensaje: 0, tarea: 0 };
    const titulo = document.title;
    let nuevos = 0, refrescar = 0;
    const pendiente = new Set<'mensaje' | 'tarea'>();
    const leer = () => {
      if (document.visibilityState !== 'visible') return;
      if (pendiente.has('mensaje')) void refrescarNoLeidas();
      if (pendiente.has('tarea')) void refrescarNotificaciones();
      pendiente.clear();
    };
    const llego = (tipo: 'mensaje' | 'tarea', id: number, en: number) => {
      if (id <= visto[tipo]) return;
      visto[tipo] = id;
      // En segundo plano, el número va en el nombre de la pestaña, para ver de dónde vino.
      if (document.visibilityState !== 'visible') document.title = `(${++nuevos}) ${titulo}`;
      if (activo) void sonarPor(tipo, id, en);
    };
    const bajas = [
      alLlegarMensaje((m) => {
        llego(m.tipo, m.id, m.en);
        // El globito de Conversaciones (o la campanita, si es de una tarea) al día con lo que sonó: una sola lectura aunque lleguen varios.
        pendiente.add(m.tipo);
        clearTimeout(refrescar);
        refrescar = window.setTimeout(leer, 600);
      }),
      alPrimeroNo(alLeerNoLeidas, (r, primera) => {
        for (const c of r.conversaciones) if (c.ultimo) mirar('mensaje', c.ultimo.id, c.record_id, c.ultimo.created_at, primera);
      }),
      alPrimeroNo(alLeerNotificaciones, (r, primera) => {
        for (const n of r.items) {
          if (n.leido_at) continue;
          if (n.kind === 'mencion' || n.kind === 'respuesta') mirar('mensaje', n.mensaje_id, n.record_id, n.created_at, primera);
          if (n.kind === 'tarea_mencion' || n.kind === 'tarea_comentario') mirar('tarea', n.comentario_id, n.activity_id, n.created_at, primera);
        }
      }),
    ];
    // Lo que ya estaba sin leer al abrir el Hub no suena.
    function mirar(tipo: 'mensaje' | 'tarea', id: number | null | undefined, en: number | null, at: string, primera: boolean) {
      if (!id) return;
      if (primera) visto[tipo] = Math.max(visto[tipo], id);
      else if (Date.now() - Date.parse(at) < RECIENTE_MS) llego(tipo, id, en ?? 0);
    }
    const alVolver = () => {
      if (document.visibilityState !== 'visible') return;
      nuevos = 0;
      document.title = titulo;
      leer();
    };
    document.addEventListener('visibilitychange', alVolver);
    return () => {
      bajas.forEach((f) => f());
      clearTimeout(refrescar);
      document.removeEventListener('visibilitychange', alVolver);
      document.title = titulo;
    };
  }, [activo, mirandoComo]);
}

// Suscribirse a una lectura sabiendo cuál es la primera.
function alPrimeroNo<T>(suscribir: (f: (r: T) => void) => () => void, f: (r: T, primera: boolean) => void) {
  let primera = true;
  return suscribir((r) => { f(r, primera); primera = false; });
}
