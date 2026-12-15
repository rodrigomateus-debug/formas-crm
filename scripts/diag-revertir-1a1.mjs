// Temporal, solo lectura: cuenta lo que el 1 a 1 del 15/12/2026 pisó. Imprime solo cantidades (el repo es público).
import { execFileSync } from 'node:child_process';
const T0 = '2026-12-15T14:06:00Z';
const OWN = '93736392, 93736324';
const run = (sql) => JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--remote', '--json', '--command', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 }))[0].results;
const q = (name, sql) => {
  try { console.log(`\n== ${name}`); for (const r of run(sql)) console.log(JSON.stringify(r)); }
  catch (e) { console.log(`ERROR ${String(e.stderr || e.message).slice(0, 300)}`); }
};
q('nativos combinados hoy con uno de HubSpot', `SELECT object_type, COUNT(*) n FROM records WHERE id >= 900000000001 AND merged_into IS NOT NULL AND updated_at >= '${T0}' GROUP BY object_type`);
q('nativos combinados hoy: de quién era el que quedó', `SELECT w.owner_id, COUNT(*) n FROM records r JOIN records w ON w.id = r.merged_into WHERE r.id >= 900000000001 AND r.merged_into IS NOT NULL AND r.updated_at >= '${T0}' GROUP BY w.owner_id`);
// Regla: se vuelve al último valor puesto en el Hub solo si es posterior al último cambio de HubSpot de ese campo (si HubSpot lo registró).
q('etapas: último cambio en el Hub posterior al de HubSpot y distinto del actual', `WITH u AS (SELECT c.record_id, c.new_value, c.changed_at, ROW_NUMBER() OVER (PARTITION BY c.record_id ORDER BY c.changed_at DESC, c.id DESC) rn
    FROM changes c JOIN records r ON r.id = c.record_id WHERE c.prop = 'dealstage' AND c.source != 'hubspot' AND r.owner_id IN (${OWN}) AND r.id < 900000000001)
  SELECT r.owner_id, COUNT(*) n, SUM(u.changed_at > COALESCE((SELECT MAX(h.changed_at) FROM changes h WHERE h.record_id = u.record_id AND h.prop = 'dealstage' AND h.source = 'hubspot'), '')) hub_mas_nuevo
  FROM u JOIN records r ON r.id = u.record_id WHERE u.rn = 1 AND COALESCE(r.stage_id, '') != COALESCE(u.new_value, '') GROUP BY r.owner_id`);
q('quién hizo esos cambios de etapa (fuente)', `WITH u AS (SELECT c.record_id, c.new_value, c.source, ROW_NUMBER() OVER (PARTITION BY c.record_id ORDER BY c.changed_at DESC, c.id DESC) rn
    FROM changes c JOIN records r ON r.id = c.record_id WHERE c.prop = 'dealstage' AND c.source != 'hubspot' AND r.owner_id IN (${OWN}) AND r.id < 900000000001)
  SELECT u.source, COUNT(*) n FROM u JOIN records r ON r.id = u.record_id WHERE u.rn = 1 AND COALESCE(r.stage_id, '') != COALESCE(u.new_value, '') GROUP BY u.source`);
q('otros campos pisados por fuente', `WITH u AS (SELECT c.record_id, c.prop, c.new_value, c.source, ROW_NUMBER() OVER (PARTITION BY c.record_id, c.prop ORDER BY c.changed_at DESC, c.id DESC) rn
    FROM changes c JOIN records r ON r.id = c.record_id WHERE c.source != 'hubspot' AND c.prop NOT IN ('association', 'archived', 'dealstage', 'merged') AND r.owner_id IN (${OWN}) AND r.id < 900000000001)
  SELECT u.source, u.prop, COUNT(*) n FROM u JOIN records r ON r.id = u.record_id WHERE u.rn = 1 AND COALESCE(CAST(json_extract(r.props, '$.' || u.prop) AS TEXT), '') != COALESCE(u.new_value, '') GROUP BY u.source, u.prop ORDER BY n DESC LIMIT 30`);
q('asociaciones agregadas en el Hub que no están, por fuente', `WITH u AS (SELECT c.record_id, c.new_value, c.changed_at, c.source FROM changes c JOIN records r ON r.id = c.record_id
    WHERE c.prop = 'association' AND c.source != 'hubspot' AND c.new_value IS NOT NULL AND r.owner_id IN (${OWN}))
  SELECT u.source, COUNT(*) n, SUM(EXISTS (SELECT 1 FROM records x WHERE x.id = CAST(substr(u.new_value, instr(u.new_value, ':') + 1) AS INTEGER) AND x.archived = 0)) destino_vivo FROM u
  WHERE NOT EXISTS (SELECT 1 FROM associations a WHERE a.from_id = u.record_id AND a.to_id = CAST(substr(u.new_value, instr(u.new_value, ':') + 1) AS INTEGER))
    AND NOT EXISTS (SELECT 1 FROM changes d WHERE d.record_id = u.record_id AND d.prop = 'association' AND d.old_value = substr(u.new_value, instr(u.new_value, ':') + 1) AND d.changed_at > u.changed_at AND d.source != 'hubspot')
  GROUP BY u.source`);
// Tareas de HubSpot abiertas: ¿se tocaron en el Hub después de la última modificación en HubSpot?
try {
  const tasks = run(`SELECT id, owner_id, updated_at FROM activities WHERE type = 'task' AND archived = 0 AND source = 'hubspot' AND owner_id IN (${OWN}) AND COALESCE(status, '') != 'COMPLETED'`);
  const hsMod = {};
  for (let i = 0; i < tasks.length; i += 100) {
    const res = await fetch('https://api.hubapi.com/crm/v3/objects/tasks/batch/read', { method: 'POST', headers: { authorization: `Bearer ${process.env.HUBSPOT_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ properties: ['hs_lastmodifieddate', 'hs_task_status'], inputs: tasks.slice(i, i + 100).map((t) => ({ id: String(t.id) })) }) });
    const j = await res.json();
    for (const r of j.results ?? []) hsMod[r.id] = r.properties;
  }
  const out = {};
  for (const t of tasks) {
    const k = `${t.owner_id}`;
    out[k] ??= { abiertas: 0, tocadas_en_el_hub: 0, no_en_hubspot: 0 };
    out[k].abiertas++;
    const h = hsMod[String(t.id)];
    if (!h) { out[k].no_en_hubspot++; continue; }
    if (new Date(t.updated_at) - new Date(h.hs_lastmodifieddate) > 120000) out[k].tocadas_en_el_hub++;
  }
  console.log('\n== tareas de HubSpot abiertas tocadas en el Hub después que en HubSpot'); console.log(JSON.stringify(out));
} catch (e) { console.log('tareas: ERROR', String(e.message).slice(0, 200)); }
