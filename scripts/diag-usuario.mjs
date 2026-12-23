// Temporal (no se mergea): pasa el dominio de ingreso de un usuario y controla la fila. El registro es público: sin mails.
const { CLOUDFLARE_API_TOKEN: T, CLOUDFLARE_ACCOUNT_ID: A } = process.env;
const ID = 224301829, DE = '@formas.ar', A_ = '@formaspublicitarias.com';
const tapar = (s) => String(s).replace(/[^\s"':;,<>()]+@[^\s"':;,<>()]+/g, '<mail>');
const api = async (ruta, body) => {
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${A}/d1/database${ruta}`, {
    method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${T}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const j = await r.json();
  if (!j.success) { console.log('Error', r.status, tapar(JSON.stringify(j.errors))); process.exit(1); }
  return j.result;
};
const base = (await api('?name=formas-crm')).find((d) => d.name === 'formas-crm');
const q = async (sql) => (await api(`/${base.uuid}/query`, { sql }))[0];
const viejo = `(SELECT replace(lower(email), '${A_}', '${DE}') FROM users WHERE id = ${ID})`;
const nuevo = `(SELECT replace(lower(email), '${DE}', '${A_}') FROM users WHERE id = ${ID})`;
const fila = async () => (await q(`SELECT lower(email) LIKE '%${DE}' AS dominio_viejo, lower(email) LIKE '%${A_}' AS dominio_nuevo,
  active, deleted_at IS NOT NULL AS eliminado, role, profile, perfiles, team_id, (SELECT COUNT(*) FROM users) AS usuarios,
  (SELECT COUNT(*) FROM users o WHERE o.id != ${ID} AND lower(o.email) IN (${viejo}, ${nuevo})) AS otros_con_ese_mail,
  (SELECT COUNT(*) FROM records r WHERE r.owner_id = ${ID} AND r.archived = 0) AS registros FROM users WHERE id = ${ID}`)).results[0];
const antes = await fila();
console.log('antes', antes);
if (!antes || antes.eliminado || antes.otros_con_ese_mail) { console.log('No se cambia nada.'); process.exit(1); }
if (antes.dominio_viejo) {
  const r = await q(`UPDATE users SET email = replace(lower(email), '${DE}', '${A_}') WHERE id = ${ID} AND lower(email) LIKE '%${DE}'`);
  console.log('filas cambiadas', r.meta.changes);
}
console.log('despues', await fila());
// Dónde más estaba el mail anterior (solo mirar).
for (const clave of ['gmail', 'calendar']) {
  const s = (await q(`SELECT value, instr(lower(value), ${viejo}) > 0 AS nombra_viejo, instr(lower(value), ${nuevo}) > 0 AS nombra_nuevo FROM settings WHERE key = '${clave}'`)).results[0];
  const v = s ? JSON.parse(s.value) : null;
  console.log(clave, v && { enabled: v.enabled, users: Array.isArray(v.users) ? v.users.length : v.users, lookback: v.lookback_days, dominios: v.internal_domains, viejo: s.nombra_viejo, nuevo: s.nombra_nuevo });
  const u = (await q(`SELECT value FROM settings WHERE key = '${clave}_last_run'`)).results[0];
  const m = (await q(`SELECT ${viejo} AS v, ${nuevo} AS n`)).results[0];
  const run = u ? JSON.parse(u.value) : {};
  for (const x of run.out ?? []) if ([m.v, m.n].includes(String(x.mailbox ?? x.calendar).toLowerCase())) console.log(clave, run.at, x.mailbox === m.v || x.calendar === m.v ? 'viejo' : 'nuevo', tapar(JSON.stringify(x)));
}
console.log('settings que nombran el viejo', (await q(`SELECT key FROM settings WHERE instr(lower(key || ' ' || value), ${viejo}) > 0`)).results.map((r) => tapar(r.key)));
console.log('mails de los ultimos 14 dias', (await q(`SELECT
  SUM(json_extract(meta, '$.from') = ${viejo}) AS manda_viejo, SUM(json_extract(meta, '$.from') = ${nuevo}) AS manda_nuevo,
  SUM(instr(lower(meta), ${viejo}) > 0) AS nombra_viejo, SUM(instr(lower(meta), ${nuevo}) > 0) AS nombra_nuevo,
  SUM(owner_id IS NOT NULL AND owner_id != ${ID} AND COALESCE(created_by, 0) != ${ID} AND instr(lower(meta), ${viejo}) > 0 AND instr(lower(meta), ${nuevo}) = 0) AS ajenos_solo_viejo
  FROM activities WHERE type = 'email' AND occurred_at > date('now', '-14 days') AND json_valid(meta)`)).results[0]);
