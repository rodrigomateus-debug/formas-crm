// Diagnóstico temporal: cuántas descripciones de productos traen shortcodes de WordPress ([vc_row]…) o HTML.
// Imprime solo cantidades y nombres de etiquetas (el log del repo es público).
import { execFileSync } from 'node:child_process';
const q = (sql) => JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--remote', '--json', '--command', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }))[0].results;
const cuentas = {
  productos_total: "SELECT COUNT(*) n FROM products",
  productos_vc: "SELECT COUNT(*) n FROM products WHERE description LIKE '%[vc_%'",
  productos_shortcode: "SELECT COUNT(*) n FROM products WHERE description GLOB '*\\[[a-z]*' OR description GLOB '*[[][a-z_]*[] ]*'",
  productos_html: "SELECT COUNT(*) n FROM products WHERE description GLOB '*<[a-zA-Z/]*'",
  productos_entities: "SELECT COUNT(*) n FROM products WHERE description LIKE '%&nbsp;%' OR description LIKE '%&amp;%' OR description LIKE '%&#%'",
  renglones_vc: "SELECT COUNT(*) n FROM line_items WHERE description LIKE '%[vc_%'",
  renglones_html: "SELECT COUNT(*) n FROM line_items WHERE description GLOB '*<[a-zA-Z/]*'",
  renglones_que_muestran_vc: "SELECT COUNT(*) n FROM line_items li JOIN products p ON p.code = li.code WHERE (li.description IS NULL OR li.description = '') AND p.description LIKE '%[vc_%'",
  pedidos_que_muestran_vc: "SELECT COUNT(DISTINCT li.record_id) n FROM line_items li LEFT JOIN products p ON p.code = li.code WHERE COALESCE(NULLIF(li.description, ''), p.description) LIKE '%[vc_%'",
  pedidos_que_muestran_html: "SELECT COUNT(DISTINCT li.record_id) n FROM line_items li LEFT JOIN products p ON p.code = li.code WHERE COALESCE(NULLIF(li.description, ''), p.description) GLOB '*<[a-zA-Z/]*'",
  ejemplo_en_products: "SELECT COUNT(*) n FROM products WHERE code = 'NFM_B60_22679' AND description LIKE '%[vc_%'",
  ejemplo_en_line_items: "SELECT COUNT(*) n FROM line_items WHERE code = 'NFM_B60_22679' AND description LIKE '%[vc_%'",
  ejemplo_li_sin_desc: "SELECT COUNT(*) n FROM line_items WHERE code = 'NFM_B60_22679' AND (description IS NULL OR description = '')",
};
for (const [k, sql] of Object.entries(cuentas)) {
  try { console.log(k, q(sql)[0].n); } catch (e) { console.log(k, 'error'); }
}
// Qué etiquetas aparecen (solo nombres), para saber qué limpiar.
const rows = q("SELECT description d FROM products WHERE description LIKE '%[%]%' OR description GLOB '*<[a-zA-Z/]*' LIMIT 3000");
const sc = new Map(), html = new Map();
let largoAntes = 0, largoTexto = 0;
for (const { d } of rows) {
  for (const m of d.matchAll(/\[\/?([a-zA-Z_][\w-]*)/g)) sc.set(m[1], (sc.get(m[1]) ?? 0) + 1);
  for (const m of d.matchAll(/<\/?([a-zA-Z][\w-]*)/g)) html.set(m[1].toLowerCase(), (html.get(m[1].toLowerCase()) ?? 0) + 1);
  largoAntes += d.length;
  largoTexto += d.replace(/\[\/?[a-zA-Z_][^\]]*\]/g, ' ').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().length;
}
console.log('filas_revisadas', rows.length);
console.log('shortcodes', JSON.stringify([...sc].sort((a, b) => b[1] - a[1]).slice(0, 40)));
console.log('html', JSON.stringify([...html].sort((a, b) => b[1] - a[1]).slice(0, 30)));
console.log('largo_promedio_antes', Math.round(largoAntes / (rows.length || 1)), 'texto_util', Math.round(largoTexto / (rows.length || 1)));
// Cuántas quedan vacías después de limpiar.
console.log('quedan_vacias', rows.filter(({ d }) => !d.replace(/\[\/?[a-zA-Z_][^\]]*\]/g, ' ').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').trim()).length);
