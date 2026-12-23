import { usuarioPorNombre } from './clickup';
import { UNIDADES_EOS, type UnidadEos } from './eos';

// Objetivos de venta por unidad y por mes, los mismos del tablero de Formas Shop: se cargan en Finnegans como documentos
// «Objetivos de venta» (el de Formas Shop es grupal, de la unidad entera). Los trae scripts/pedidos-totales.mjs en su
// corrida de cada hora y se guardan en settings ('objetivos_venta'): {shop: {"2026-12": 80000000}, noestres: {…}}.
// Los usa la pestaña «Plata» de Prioridades (bandejaPlata.ts). Sin migración: es un valor chico.
const CLAVE = 'objetivos_venta';
// `vendedoras`: los objetivos personales, por unidad y por el nombre de la vendedora en Finnegans (hoy, solo Corporate:
// pedido de Ro del 21/12/2026). {corporate: {"Ana Pérez": {"2026-12": 30000000}}}.
type PorMes = Record<string, number>;
type Objetivos = Partial<Record<UnidadEos, PorMes>> & { vendedoras?: Partial<Record<UnidadEos, Record<string, PorMes>>> };
const mesValido = (mes: string, v: unknown) => /^\d{4}-\d{2}$/.test(mes) && Number.isFinite(Number(v)) && Number(v) >= 0;

async function leer(db: D1Database): Promise<Objetivos> {
  const r = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(CLAVE).first<{ value: string }>();
  try { return r ? JSON.parse(r.value) : {}; } catch { return {}; }
}

// Lo que manda la corrida reemplaza esos meses de esa unidad (un objetivo corregido en Finnegans pisa el anterior); los
// demás meses quedan. Devuelve solo cuántos meses llegaron, nunca montos (el repo es público).
export async function aplicarObjetivos(db: D1Database, entrada: unknown) {
  const actual = await leer(db);
  let meses = 0, vendedoras = 0;
  if (entrada && typeof entrada === 'object') {
    for (const k of UNIDADES_EOS) {
      const porMes = (entrada as Record<string, unknown>)[k];
      if (!porMes || typeof porMes !== 'object') continue;
      for (const [mes, v] of Object.entries(porMes as Record<string, unknown>)) {
        if (!mesValido(mes, v)) continue;
        (actual[k] ??= {})[mes] = Math.round(Number(v) * 100) / 100;
        meses++;
      }
    }
    const vend = (entrada as Record<string, unknown>).vendedoras;
    if (vend && typeof vend === 'object') {
      for (const k of UNIDADES_EOS) {
        const porNombre = (vend as Record<string, unknown>)[k];
        if (!porNombre || typeof porNombre !== 'object') continue;
        for (const [nombre, porMes] of Object.entries(porNombre as Record<string, unknown>)) {
          const n = nombre.trim().slice(0, 80);
          if (!n || !porMes || typeof porMes !== 'object') continue;
          let alguno = false;
          for (const [mes, v] of Object.entries(porMes as Record<string, unknown>)) {
            if (!mesValido(mes, v)) continue;
            ((actual.vendedoras ??= {})[k] ??= {})[n] ??= {};
            actual.vendedoras![k]![n][mes] = Math.round(Number(v) * 100) / 100;
            alguno = true;
          }
          if (alguno) vendedoras++;
        }
      }
    }
  }
  if (meses || vendedoras) {
    await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .bind(CLAVE, JSON.stringify(actual)).run();
  }
  return { meses, vendedoras };
}

// {shop: 80000000, noestres: 30000000} del mes AAAA-MM (las unidades sin objetivo cargado no aparecen).
export async function objetivosDelMes(db: D1Database, mes: string): Promise<Partial<Record<UnidadEos, number>>> {
  const o = await leer(db);
  const out: Partial<Record<UnidadEos, number>> = {};
  for (const k of UNIDADES_EOS) { const v = o[k]?.[mes]; if (v && v > 0) out[k] = v; }
  return out;
}

// Los objetivos personales del mes de una unidad, con el usuario del Hub de cada vendedora (por su nombre, como el
// propietario de los pedidos: clickup.ts usuarioPorNombre). Las que no tienen usuario van con user_id null.
export async function objetivosDeVendedoras(db: D1Database, mes: string, unidad: UnidadEos): Promise<Array<{ nombre: string; user_id: number | null; objetivo: number }>> {
  const porNombre = (await leer(db)).vendedoras?.[unidad];
  if (!porNombre) return [];
  const users = (await db.prepare('SELECT id, name, email FROM users WHERE deleted_at IS NULL').all<{ id: number; name: string; email: string }>()).results;
  return Object.entries(porNombre).map(([nombre, m]) => ({ nombre, user_id: usuarioPorNombre(users, nombre), objetivo: Number(m[mes] ?? 0) }))
    .filter((x) => x.objetivo > 0);
}

// El objetivo del año AAAA de una unidad hasta hoy (pedido de Ro del 22/12/2026: «cuánto vamos en el año»): el de cada mes
// sumado, el exigible a hoy (los meses cerrados enteros y el mes en curso por los días que pasaron) y cuántos meses tienen
// objetivo cargado. Con `userIds`, la suma de los objetivos personales de esas vendedoras (Corporate); sin, el de la unidad.
export async function objetivoDelAnio(db: D1Database, hoy: string, unidad: UnidadEos, userIds: number[] | null) {
  const o = await leer(db);
  const anio = hoy.slice(0, 4), mesHoy = hoy.slice(0, 7), dia = Number(hoy.slice(8, 10));
  const [a, m] = mesHoy.split('-').map(Number);
  const diasMes = new Date(Date.UTC(a, m, 0)).getUTCDate();
  let porMes: PorMes = {};
  if (userIds == null) porMes = o[unidad] ?? {};
  else if (userIds.length) {
    const porNombre = o.vendedoras?.[unidad] ?? {};
    const users = (await db.prepare('SELECT id, name, email FROM users WHERE deleted_at IS NULL').all<{ id: number; name: string; email: string }>()).results;
    for (const [nombre, pm] of Object.entries(porNombre)) {
      const id = usuarioPorNombre(users, nombre);
      if (id == null || !userIds.includes(id)) continue;
      for (const [mes, v] of Object.entries(pm)) porMes[mes] = (porMes[mes] ?? 0) + Number(v);
    }
  }
  let total = 0, aHoy = 0, meses = 0;
  for (const [mes, v] of Object.entries(porMes)) {
    if (!mes.startsWith(`${anio}-`) || !(v > 0)) continue;
    total += v; meses++;
    if (mes < mesHoy) aHoy += v; else if (mes === mesHoy) aHoy += (v * dia) / diasMes;
  }
  return total ? { total: Math.round(total), a_hoy: Math.round(aHoy), meses } : null;
}
