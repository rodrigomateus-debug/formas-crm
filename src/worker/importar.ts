import type { Ctx, ObjectType } from './env';
import { HttpError } from './env';
import { createRecord, type RecordRow } from './records';
import { associate } from './associations';
import { findCompany, findContact, upsertCompany, upsertContact } from './upsert';
import { esMarketing, marketingPuedeCambiar } from './alcance';
import { darPermisos, normEmail, validarPermisoImportacion, type PermisoImportacion } from './marketing';

// Importar filas (hasta 200 por llamada): lo usan la pantalla de importar (POST /api/import/:type) y Claude
// (marketing_importar_contactos, marketingMcp.ts), así las dos pasan por las mismas reglas.
export interface CuerpoImportacion { rows: Array<Record<string, unknown>>; company_by_name?: boolean; marketing?: PermisoImportacion | null; desde_fila?: number }
export const MAX_FILAS = 200;

export async function importarFilas(db: D1Database, ctx: Ctx, type: ObjectType, body: CuerpoImportacion) {
  const { rows, company_by_name, marketing, desde_fila } = body;
  if (!Array.isArray(rows)) throw new HttpError(400, 'Faltan las filas.');
  const result = { created: 0, updated: 0, errors: [] as Array<{ row: number; error: string }>,
    marketing: { con_permiso: 0, ya_tenia: 0, suprimido: 0, sin_email: 0 } as Record<'con_permiso' | 'ya_tenia' | 'suprimido' | 'sin_email' | 'en_pausa', number> };
  // Para archivos antiguos se conservan los campos existentes. Solo se informan las pausas si las hubo.
  // Email marketing (marketing.ts, IMP-02/07): el permiso elegido para todo el archivo, con la confirmación de quien importa.
  if (marketing) {
    if (type !== 'contact') throw new HttpError(400, 'El permiso de marketing va con los contactos.');
    await validarPermisoImportacion(db, ctx, marketing);
  }
  for (const [i, raw] of rows.slice(0, MAX_FILAS).entries()) {
    try {
      const { __company, ...props } = raw as Record<string, unknown> & { __company?: string };
      // Marketing (alcance.ts): lo que ya existe y es de otra persona no lo completa (lo deja como está y lo avisa).
      if (esMarketing(ctx.user)) {
        const ya = type === 'contact' ? await findContact(db, props) : type === 'company' ? await findCompany(db, props) : null;
        await marketingPuedeCambiar(db, ctx.user, ya ?? { object_type: type, name: '', owner_id: null }, props);
      }
      let row: RecordRow;
      if (type === 'contact') {
        const r = await upsertContact(db, ctx, props, { autoCompany: !__company });
        row = r.row; r.created ? result.created++ : result.updated++;
        if (marketing) {
          // El teléfono puede haber coincidido con una ficha que conserva otra dirección.
          if (normEmail(props.email) && normEmail(props.email) !== normEmail(row.email)) {
            result.errors.push({ row: i + 1, error: 'La ficha tiene otro correo. No se dio permiso de marketing.' });
          } else {
            const resumen = await darPermisos(db, ctx, [{ id: row.id, email: normEmail(props.email) }], marketing, (Number(desde_fila) || 0) + i + 1);
            for (const k of Object.keys(resumen) as (keyof typeof resumen)[]) {
              if (resumen[k]) result.marketing[k] = (result.marketing[k] ?? 0) + resumen[k];
            }
          }
        }
        if (__company && company_by_name !== false) {
          // Marketing reparte leads (alcance.ts): si la empresa es nueva, queda de la misma comercial que el contacto.
          const duenio = esMarketing(ctx.user) && row.owner_id != null && !(await findCompany(db, { name: __company })) ? { owner_id: row.owner_id } : {};
          const comp = await upsertCompany(db, ctx, { name: __company, ...duenio });
          await associate(db, ctx, row.id, comp.row.id);
        }
      } else if (type === 'company') {
        const r = await upsertCompany(db, ctx, props);
        r.created ? result.created++ : result.updated++;
      } else {
        row = await createRecord(db, ctx, type, props, { strict: false });
        result.created++;
        if (__company) {
          const comp = await upsertCompany(db, ctx, { name: __company });
          await associate(db, ctx, row.id, comp.row.id);
        }
      }
    } catch (e) {
      result.errors.push({ row: i + 1, error: (e as Error).message });
    }
  }
  return result;
}
