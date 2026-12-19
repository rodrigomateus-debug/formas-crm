import { UNIDADES_EOS, type UnidadEos } from './eos';

// Objetivos de venta por unidad y por mes, los mismos del tablero de Formas Shop: se cargan en Finnegans como documentos
// «Objetivos de venta» (el de Formas Shop es grupal, de la unidad entera). Los trae scripts/pedidos-totales.mjs en su
// corrida de cada hora y se guardan en settings ('objetivos_venta'): {shop: {"2026-12": 80000000}, noestres: {…}}.
// Los usa la pestaña «Plata» de Prioridades (bandejaPlata.ts). Sin migración: es un valor chico.
const CLAVE = 'objetivos_venta';
type Objetivos = Partial<Record<UnidadEos, Record<string, number>>>;

async function leer(db: D1Database): Promise<Objetivos> {
  const r = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(CLAVE).first<{ value: string }>();
  try { return r ? JSON.parse(r.value) : {}; } catch { return {}; }
}

// Lo que manda la corrida reemplaza esos meses de esa unidad (un objetivo corregido en Finnegans pisa el anterior); los
// demás meses quedan. Devuelve solo cuántos meses llegaron, nunca montos (el repo es público).
export async function aplicarObjetivos(db: D1Database, entrada: unknown) {
  const actual = await leer(db);
  let meses = 0;
  if (entrada && typeof entrada === 'object') {
    for (const k of UNIDADES_EOS) {
      const porMes = (entrada as Record<string, unknown>)[k];
      if (!porMes || typeof porMes !== 'object') continue;
      for (const [mes, v] of Object.entries(porMes as Record<string, unknown>)) {
        const monto = Number(v);
        if (!/^\d{4}-\d{2}$/.test(mes) || !Number.isFinite(monto) || monto < 0) continue;
        (actual[k] ??= {})[mes] = Math.round(monto * 100) / 100;
        meses++;
      }
    }
  }
  if (meses) {
    await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .bind(CLAVE, JSON.stringify(actual)).run();
  }
  return { meses };
}

// {shop: 80000000, noestres: 30000000} del mes AAAA-MM (las unidades sin objetivo cargado no aparecen).
export async function objetivosDelMes(db: D1Database, mes: string): Promise<Partial<Record<UnidadEos, number>>> {
  const o = await leer(db);
  const out: Partial<Record<UnidadEos, number>> = {};
  for (const k of UNIDADES_EOS) { const v = o[k]?.[mes]; if (v && v > 0) out[k] = v; }
  return out;
}
