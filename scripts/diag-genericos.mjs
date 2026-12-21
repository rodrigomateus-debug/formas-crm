// Diagnóstico temporal: renglones con SKU genérico (_GE_) y si traen el producto real en la descripción.
// Imprime solo cantidades (el log del repo es público): nada de clientes ni descripciones.
import { execFileSync } from 'node:child_process';
const q = (sql) => JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--remote', '--json', '--command', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }))[0].results;
const GE = "(instr(UPPER(li.code), '_GE_') > 0 OR substr(UPPER(TRIM(li.code)), -3) = '_GE')";
const rows = q(`SELECT li.record_id, li.code, li.description d, li.name li_name, li.source, li.clickup_task, p.name pname,
    pr.nombre art, r.owner_id, upper(json_extract(r.props, '$.unidad_de_negocio')) unidad, substr(r.created_at, 1, 7) mes
  FROM line_items li JOIN records r ON r.id = li.record_id AND r.archived = 0
  LEFT JOIN products p ON p.code = li.code LEFT JOIN produccion pr ON pr.task_id = li.clickup_task
  WHERE ${GE} AND r.created_at >= '2026-06-01'`);
const norm = (s) => String(s ?? '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Z0-9]+/g, ' ').trim();
const clase = (r) => {
  const d = norm(r.d);
  if (!d) return 'vacia';
  if (d === norm(r.pname) || /GENERIC/.test(d)) return 'repite_generico';
  if (d.length < 4) return 'muy_corta';
  return 'con_producto';
};
const artClase = (r) => !r.clickup_task ? 'sin_articulo' : !r.art ? 'articulo_no_encontrado' : /GENERIC/i.test(r.art) ? 'art_generico' : 'art_con_nombre_real';
const cnt = (key) => { const m = {}; for (const r of rows) { const k = key(r); m[k] = (m[k] ?? 0) + 1; } return m; };
console.log('renglones_genericos', rows.length, 'pedidos', new Set(rows.map((r) => r.record_id)).size);
console.log('por_clase', JSON.stringify(cnt(clase)));
console.log('por_fuente', JSON.stringify(cnt((r) => `${r.source ?? 'finnegans'}|${clase(r)}`)));
console.log('por_unidad', JSON.stringify(cnt((r) => `${r.unidad}|${clase(r)}`)));
console.log('por_owner', JSON.stringify(cnt((r) => `${r.owner_id}|${clase(r)}`)));
console.log('por_mes', JSON.stringify(cnt((r) => `${r.mes}|${clase(r)}`)));
console.log('articulo', JSON.stringify(cnt((r) => `${artClase(r)}|${clase(r)}`)));
console.log('art_origen', JSON.stringify(cnt((r) => `${String(r.clickup_task ?? '').startsWith('hub-') ? 'hub' : r.clickup_task ? 'clickup' : '-'}|${artClase(r)}|${clase(r)}`)));
// Largo de las descripciones útiles y si el artículo con nombre real coincide con la descripción.
const utiles = rows.filter((r) => clase(r) === 'con_producto');
const largos = utiles.map((r) => norm(r.d).length).sort((a, b) => a - b);
console.log('largo_desc_util p10/p50/p90/max', largos[Math.floor(largos.length * .1)], largos[Math.floor(largos.length * .5)], largos[Math.floor(largos.length * .9)], largos.at(-1));
console.log('art_real_igual_desc', utiles.filter((r) => r.art && !/GENERIC/i.test(r.art) && norm(r.art) === norm(r.d)).length,
  'art_real_distinto_desc', utiles.filter((r) => r.art && !/GENERIC/i.test(r.art) && norm(r.art) !== norm(r.d)).length);
// Códigos genéricos usados (son códigos de catálogo, no de clientes).
console.log('codigos', JSON.stringify(cnt((r) => r.code)));
// Pedidos con varios renglones genéricos del mismo código.
