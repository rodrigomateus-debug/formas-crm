// Temporal: vuelve a lo puesto en el Hub los campos y asociaciones que el 1 a 1 del 15/12/2026 pisó con lo de HubSpot.
// Sin APLICAR=si solo cuenta. Imprime solo cantidades (el repo es público).
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const OWNERS = (process.env.OWNERS ?? '93736392,93736324').split(',').map(Number).filter(Boolean);
const APLICAR = process.env.APLICAR === 'si';
const NATIVE = 900000000001;
const SALTEAR = ['association', 'archived', 'merged', 'owner_id'];
const NUM = new Set(['amount', 'hs_total_price']);
const sqlStr = (v) => (v == null ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`);
const run = (sql) => JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--remote', '--json', '--command', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 }))[0].results;
const own = OWNERS.join(',');

// Último valor que puso el Hub (una persona o un proceso del Hub) en cada campo, si hoy no es el que tiene el registro.
// Etapas: solo si el cambio en el Hub es posterior al último de HubSpot.
const campos = run(`WITH u AS (SELECT c.record_id, c.prop, c.new_value, c.changed_at, ROW_NUMBER() OVER (PARTITION BY c.record_id, c.prop ORDER BY c.changed_at DESC, c.id DESC) rn
    FROM changes c JOIN records r ON r.id = c.record_id
    WHERE c.source NOT IN ('hubspot', 'revertir') AND c.prop NOT IN (${SALTEAR.map(sqlStr).join(',')}) AND r.owner_id IN (${own}) AND r.id < ${NATIVE} AND r.archived = 0)
  SELECT u.record_id, r.object_type, r.owner_id, u.prop, u.new_value, u.changed_at, CAST(json_extract(r.props, '$.' || u.prop) AS TEXT) actual,
    (SELECT MAX(h.changed_at) FROM changes h WHERE h.record_id = u.record_id AND h.prop = u.prop AND h.source = 'hubspot') hs_at
  FROM u JOIN records r ON r.id = u.record_id
  WHERE u.rn = 1 AND COALESCE(CAST(json_extract(r.props, '$.' || u.prop) AS TEXT), '') != COALESCE(u.new_value, '')`)
  .filter((x) => x.prop !== 'dealstage' || !x.hs_at || x.changed_at > x.hs_at)
  .filter((x) => !(x.new_value != null && x.actual != null && x.new_value !== '' && !isNaN(+x.new_value) && +x.new_value === +x.actual));

const asocs = run(`WITH u AS (SELECT c.record_id, CAST(substr(c.new_value, instr(c.new_value, ':') + 1) AS INTEGER) to_id, c.changed_at FROM changes c JOIN records r ON r.id = c.record_id
    WHERE c.prop = 'association' AND c.source NOT IN ('hubspot', 'revertir') AND c.new_value IS NOT NULL AND r.owner_id IN (${own}) AND r.archived = 0)
  SELECT DISTINCT u.record_id, u.to_id, a.object_type from_type, b.object_type to_type, a.owner_id FROM u JOIN records a ON a.id = u.record_id JOIN records b ON b.id = u.to_id AND b.archived = 0
  WHERE NOT EXISTS (SELECT 1 FROM associations x WHERE x.from_id = u.record_id AND x.to_id = u.to_id)
    AND NOT EXISTS (SELECT 1 FROM changes d WHERE d.record_id = u.record_id AND d.prop = 'association' AND d.old_value = CAST(u.to_id AS TEXT) AND d.changed_at > u.changed_at AND d.source != 'hubspot')`);

// Negocios de HubSpot que absorbieron (15-16/12) un negocio creado en el Hub: vuelven a la etapa y datos del de el Hub.
const COMB = ['dealstage', 'motivo_de_cierre_perdido', 'closed_lost_reason', 'amount', 'closedate'];
const comb = [];
for (const x of run(`SELECT w.id, w.owner_id, w.props wp, x.props xp, x.stage_entered_at xs FROM records w JOIN records x ON x.merged_into = w.id AND x.id >= ${NATIVE}
    WHERE w.object_type = 'deal' AND w.archived = 0 AND w.owner_id IN (${own}) AND x.updated_at >= '2026-12-15' AND COALESCE(x.stage_id, '') != COALESCE(w.stage_id, '')
    ORDER BY x.updated_at`)) {
  const wp = JSON.parse(x.wp || '{}'); const xp = JSON.parse(x.xp || '{}');
  for (const k of COMB) {
    const v = xp[k]; if (v == null || v === '' || String(v) === String(wp[k] ?? '')) continue;
    if (comb.some((c) => c.record_id === x.id && c.prop === k)) continue;
    comb.push({ record_id: x.id, object_type: 'deal', owner_id: x.owner_id, prop: k, new_value: String(v), actual: wp[k] == null ? null : String(wp[k]), changed_at: x.xs ?? new Date().toISOString(), comb: true });
  }
}
// Si el negocio absorbió un nativo cuya etapa es más nueva que el último cambio propio, manda la del nativo.
const nativoEtapa = {}; for (const r of run(`SELECT x.merged_into w, MAX(x.stage_entered_at) xs FROM records x JOIN records w ON w.id = x.merged_into
    WHERE x.id >= ${NATIVE} AND w.owner_id IN (${own}) GROUP BY x.merged_into`)) nativoEtapa[r.w] = r.xs;
for (let i = campos.length - 1; i >= 0; i--) { const c = campos[i]; if (c.prop === 'dealstage' && nativoEtapa[c.record_id] && nativoEtapa[c.record_id] > c.changed_at) campos.splice(i, 1); }
const yaEn = new Set(campos.map((c) => `${c.record_id}:${c.prop}`));
for (const c of comb) if (!yaEn.has(`${c.record_id}:${c.prop}`)) campos.push(c);
if (process.env.DETALLE === 'si') for (const c of campos.filter((c) => c.prop === 'dealstage' && !c.comb)) {
  const xs = run(`SELECT MAX(x.stage_entered_at) xs, MAX(x.updated_at) xu FROM records x WHERE x.merged_into = ${Number(c.record_id)}`)[0] ?? {};
  const rv = run(`SELECT MAX(changed_at) m FROM changes WHERE record_id = ${Number(c.record_id)} AND prop = 'dealstage' AND source = 'revertir'`)[0] ?? {};
  console.log('DET', c.owner_id, 'propio', c.changed_at, 'nativo_etapa', xs.xs, 'nativo_upd', xs.xu, 'revertir', rv.m, 'hs', c.hs_at);
}
const rc = {}; for (const c of comb) if (c.prop === 'dealstage') rc[c.owner_id] = (rc[c.owner_id] ?? 0) + 1;
console.log('Negocios combinados que vuelven a la etapa del Hub, por vendedor:', JSON.stringify(rc));
const resumen = {};
const tramo = (d) => (d < '2026-11-17' ? 'antes17-11' : d < '2026-12-15' ? '17-11a14-12' : d < '2026-12-15T15:42' ? '15-12manana' : 'desde15-12tarde');
for (const c of campos) { const k = `${c.owner_id} ${c.prop} ${tramo(c.changed_at)}`; resumen[k] = (resumen[k] ?? 0) + 1; }
console.log('Campos a volver, por vendedor y campo:'); for (const [k, n] of Object.entries(resumen).sort()) console.log(`  ${k}: ${n}`);
const ra = {}; for (const a of asocs) ra[a.owner_id] = (ra[a.owner_id] ?? 0) + 1;
console.log('Asociaciones a volver a poner, por vendedor:', JSON.stringify(ra));
if (!APLICAR) { console.log('Solo conteo (APLICAR != si).'); process.exit(0); }

const ts = new Date().toISOString();
const stmts = [];
for (const c of campos) {
  const val = c.new_value == null || c.new_value === '' ? null : c.new_value;
  const set = val == null ? `json_remove(props, '$.${c.prop}')` : `json_set(props, '$.${c.prop}', ${NUM.has(c.prop) ? `CAST(${sqlStr(val)} AS REAL)` : sqlStr(val)})`;
  const extra = [];
  if (c.prop === 'dealstage') extra.push(`stage_id = ${sqlStr(val)}`, `stage_entered_at = ${sqlStr(c.changed_at)}`);
  if (c.prop === 'amount' && c.object_type === 'deal') extra.push(`amount = ${val == null ? 'NULL' : `CAST(${sqlStr(val)} AS REAL)`}`);
  if (c.prop === 'hs_total_price' && c.object_type === 'order') extra.push(`amount = ${val == null ? 'NULL' : `CAST(${sqlStr(val)} AS REAL)`}`);
  stmts.push(`UPDATE records SET props = ${set}${extra.length ? ', ' + extra.join(', ') : ''}, updated_at = ${sqlStr(ts)} WHERE id = ${Number(c.record_id)};`);
  stmts.push(`INSERT INTO changes (record_id, prop, old_value, new_value, changed_at, source) VALUES (${Number(c.record_id)}, ${sqlStr(c.prop)}, ${sqlStr(c.actual)}, ${sqlStr(val)}, ${sqlStr(ts)}, 'revertir');`);
}
// Nombre visible de los contactos con nombre o apellido vuelto atrás.
const contactos = [...new Set(campos.filter((c) => c.object_type === 'contact' && ['firstname', 'lastname'].includes(c.prop)).map((c) => Number(c.record_id)))];
for (const id of contactos) stmts.push(`UPDATE records SET name = COALESCE(NULLIF(TRIM(COALESCE(json_extract(props, '$.firstname'), '') || ' ' || COALESCE(json_extract(props, '$.lastname'), '')), ''), name) WHERE id = ${id};`);
for (const a of asocs) {
  for (const [f, ft, t, tt] of [[a.record_id, a.from_type, a.to_id, a.to_type], [a.to_id, a.to_type, a.record_id, a.from_type]]) {
    stmts.push(`INSERT OR IGNORE INTO associations (from_type, from_id, to_type, to_id, is_primary, created_at) VALUES (${sqlStr(ft)}, ${Number(f)}, ${sqlStr(tt)}, ${Number(t)}, 0, ${sqlStr(ts)});`);
  }
  stmts.push(`INSERT INTO changes (record_id, prop, new_value, changed_at, source) VALUES (${Number(a.record_id)}, 'association', ${sqlStr(`${a.to_type}:${a.to_id}`)}, ${sqlStr(ts)}, 'revertir');`);
}
// De a 200 sentencias por archivo, para no tener a D1 ocupada mucho tiempo seguido.
for (let i = 0, n = 0; i < stmts.length; i += 200, n++) {
  writeFileSync(`/tmp/revertir-${n}.sql`, stmts.slice(i, i + 200).join('\n'));
  execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--remote', '--yes', `--file=/tmp/revertir-${n}.sql`], { stdio: ['ignore', 'ignore', 'inherit'] });
  await new Promise((r) => setTimeout(r, 2000));
}
console.log(`Aplicado: ${campos.length} campos, ${asocs.length} asociaciones, ${stmts.length} sentencias.`);
if (process.env.APLICAR !== 'si') console.log('Negocios abiertos por vendedor:', JSON.stringify(run(`SELECT r.owner_id, COUNT(*) n FROM records r JOIN stages s ON s.id = r.stage_id
  WHERE r.object_type = 'deal' AND r.archived = 0 AND r.owner_id IN (${own}) AND COALESCE(s.is_closed, 0) = 0 GROUP BY r.owner_id`)));
