import type { Ctx, Env } from './env';
import { HttpError } from './env';
import { bocetoPorId } from './bocetos';
import { usadosAntes } from './usadosAntes';

// El Boceteador adentro del Hub (Ro, 21/12/2026): «Nuevo boceto» y «Repetir con cambios». El PDF lo dibuja el Boceteador en el
// navegador (web/src/pages/Boceteador.tsx); acá sale con qué se abre: los datos del pedido y, para repetir, cuál y de dónde.

export interface ParaRepetir {
  clave: string; boceto_id: number | null; nombre: string; url: string; tiene_datos: boolean; producto: string | null; producto_nombre: string | null;
  de: string | null; mismo: boolean; version: number | null;
}
const RUTAS: Record<string, string> = { order: 'orders', deal: 'deals' };

export async function datosBoceteador(env: Env, ctx: Ctx, rec: { id: number; object_type: string; name: string; props: string; owner_id?: number | null },
  origen: string, q: Record<string, string | undefined>) {
  if (!RUTAS[rec.object_type]) throw new HttpError(400, 'Los bocetos van en pedidos o negocios.');
  const db = env.DB;
  const usados = await usadosAntes(db, ctx, rec);
  const p = JSON.parse(rec.props || '{}') as Record<string, unknown>;
  const dueño = rec.owner_id ? await db.prepare('SELECT name FROM users WHERE id = ?').bind(rec.owner_id).first<{ name: string }>() : null;
  let repetir: ParaRepetir | null = null;
  if (q.repetir) {
    const [, fuente, id] = q.repetir.match(/^(boceto|adjunto):(\d+)$/) ?? [];
    const propio = fuente === 'boceto' ? await bocetoPorId(db, Number(id)).catch(() => null) : null;
    // Uno de este mismo registro, o uno de los anteriores de la empresa que el usuario puede ver.
    const f = usados.origenes.get(q.repetir);
    const mismo = propio?.record_id === rec.id;
    if (!mismo && (!f || f.tipo !== 'boceto')) throw new HttpError(404, 'Ese boceto no está entre los de la empresa: volvé a abrir la lista.');
    const mime = mismo ? propio!.mime : f!.mime;
    if (mime !== 'application/pdf') throw new HttpError(400, 'Ese boceto es una imagen: para repetirlo hace falta el PDF. Podés usarlo tal cual o hacer uno nuevo.');
    repetir = {
      clave: q.repetir, boceto_id: propio?.id ?? null, nombre: mismo ? propio!.nombre : f!.archivo,
      url: fuente === 'boceto' ? `/api/bocetos/${id}/archivo` : `/api/mensaje-adjuntos/${id}`, tiene_datos: !!propio?.tiene_datos,
      producto: propio?.producto ?? null, producto_nombre: propio?.producto_nombre ?? f?.producto ?? null, de: mismo ? null : f!.de_nombre, mismo, version: propio?.version ?? null,
    };
  }
  // El link que abre la pantalla con todo cargado (lo usa el conector de Claude: boceto_preparar).
  const params = new URLSearchParams({ boceteador: '1' });
  for (const k of ['repetir', 'producto', 'cantidad', 'obs_producto', 'obs_logo']) if (q[k]) params.set(k, q[k]!);
  return {
    pdv: rec.object_type === 'order' ? String(p.pdv_finnegans ?? '').trim() : '', cliente: usados.empresa ?? '', ejecutivo: dueño?.name ?? '',
    fecha: new Date().toLocaleDateString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', year: 'numeric' }),
    repetir, link: `${origen}/${RUTAS[rec.object_type]}/${rec.id}?${params}`,
  };
}
