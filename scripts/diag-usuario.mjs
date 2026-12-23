// Temporal (no se mergea): controla la fila de un usuario (solo lectura). El registro es público: sin mails.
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
console.log('fila', await fila());
const m = (await q(`SELECT ${viejo} AS v, ${nuevo} AS n`)).results[0];
for (const clave of ['gmail', 'calendar']) {
  const e = (await q(`SELECT key = '${clave}_state:' || ${nuevo} AS es_nuevo, json_extract(value, '$.at') AS at, json_extract(value, '$.after') AS after,
    json_extract(value, '$.pending') AS pendientes, json_extract(value, '$.logged') AS anotados FROM settings WHERE key IN ('${clave}_state:' || ${viejo}, '${clave}_state:' || ${nuevo})`)).results;
  console.log(clave, 'estado', e);
  const u = (await q(`SELECT value FROM settings WHERE key = '${clave}_last_run'`)).results[0];
  const run = u ? JSON.parse(u.value) : {};
  for (const x of run.out ?? []) { const c = String(x.mailbox ?? x.calendar).toLowerCase(); if (c === m.v || c === m.n) console.log(clave, run.at, c === m.n ? 'nuevo' : 'viejo', tapar(JSON.stringify(x))); }
}
// segunda lectura
