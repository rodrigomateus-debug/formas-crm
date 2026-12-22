// Prueba de índices (Salud del Hub, plan unificado, PR E; docs/SALUD.md).
//
// Pedido de Rodrigo del 17/12/2026: controlar la solidez de la base de todo el Hub «para evitar con tiempo problemas
// estructurales de escalabilidad». Esta prueba no necesita el servidor: arma una base vacía en memoria con todas las
// migraciones y le pide a SQLite el plan (EXPLAIN QUERY PLAN) de cada consulta escrita tal cual en src/worker. Si una
// consulta recorre entera (SCAN) una tabla que crece con el uso, falla: hay que agregarle un índice en una migración.
//
// Las consultas que ya recorrían una tabla grande el 17/12 están en PENDIENTES (archivo y tabla, cuántas). Esa lista
// solo puede achicarse: si se arregla una, hay que bajar el número (la prueba avisa), y una consulta nueva nunca entra.
// Si un recorrido es a propósito (una limpieza nocturna que lee todo), se marca en el código con un comentario
// `-- recorre: motivo` dentro del texto de la consulta.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';

const RAIZ = new URL('../', import.meta.url).pathname;

// Tablas que crecen con el uso (miles de filas o más en producción, ver «Tablas» en Salud del Hub).
const GRANDES = new Set(['records', 'associations', 'activities', 'activity_links', 'changes', 'files', 'line_items',
  'produccion', 'mensajes', 'produccion_cambios', 'darwin_eventos', 'darwin_mensajes', 'document_page_views',
  'document_sessions', 'mk_envios', 'mk_ses_eventos', 'mk_segmento_contactos', 'mk_historial', 'inbound_log',
  'tarea_lecturas', 'hub_errores']);

// Recorridos que ya estaban el 17/12/2026, por «archivo: tabla». Solo puede achicarse.
const PENDIENTES = {
  'api.ts: records': 1,
  'api.ts: activities': 1,
  'chequeos.ts: records': 1,
  'darwin.ts: darwin_eventos': 1,
  'documentos.ts: document_sessions': 1,
  'envio.ts: mk_envios': 2,
  'errores.ts: hub_errores': 1,
  'marketing.ts: mk_historial': 1,
  'notasproducto.ts: line_items': 1,
  'produccion.ts: produccion': 3,
  'records.ts: records': 1,
  'recorridos.ts: produccion': 3,
};

function baseVacia() {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync(RAIZ + 'migrations').filter((x) => x.endsWith('.sql')).sort()) {
    db.exec(readFileSync(RAIZ + 'migrations/' + f, 'utf8'));
  }
  return db;
}

// Consultas escritas tal cual (entre comillas o backticks, sin `${}`), con WHERE: las que se pueden planear sin correr el Hub.
function consultas() {
  const dir = RAIZ + 'src/worker/';
  const out = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.ts')).sort()) {
    const src = readFileSync(dir + f, 'utf8');
    const re = /(['`])((?:SELECT|UPDATE|DELETE)\b(?:(?!\1)[\s\S])*?)\1/g;
    let m;
    while ((m = re.exec(src))) {
      const sql = m[2];
      if (sql.includes('${') || !/\bWHERE\b/i.test(sql) || /--\s*recorre:/.test(sql)) continue;
      out.push({ archivo: f, sql });
    }
  }
  return out;
}

function recorridos() {
  const db = baseVacia();
  const cuenta = {};
  const detalle = [];
  for (const { archivo, sql } of consultas()) {
    let plan;
    try {
      const params = Array((sql.match(/\?(?!\d)/g) ?? []).length).fill(null);
      plan = db.prepare('EXPLAIN QUERY PLAN ' + sql).all(...params);
    } catch { continue; } // pedazos de texto que no son una consulta completa
    for (const p of plan) {
      const t = /^SCAN (\w+)/.exec(p.detail)?.[1];
      if (!t || !GRANDES.has(t)) continue;
      const k = `${archivo}: ${t}`;
      cuenta[k] = (cuenta[k] ?? 0) + 1;
      detalle.push(`${k}: ${sql.replace(/\s+/g, ' ').slice(0, 140)}`);
    }
  }
  return { cuenta, detalle };
}

test('las migraciones arman la base y hay consultas para revisar', () => {
  const n = consultas().length;
  assert.ok(n > 300, `se esperaban cientos de consultas para revisar y hay ${n}`);
});

test('ninguna consulta nueva recorre entera una tabla grande', () => {
  const { cuenta, detalle } = recorridos();
  const nuevas = Object.entries(cuenta).filter(([k, n]) => n > (PENDIENTES[k] ?? 0));
  assert.deepEqual(nuevas, [], 'Estas consultas recorren una tabla grande sin índice. Agregá un índice en una migración '
    + '(o, si el recorrido es a propósito, «-- recorre: motivo» en la consulta):\n'
    + detalle.filter((d) => nuevas.some(([k]) => d.startsWith(k + ':'))).join('\n'));
});

test('PENDIENTES solo se achica: si se arregló una, bajá el número', () => {
  const { cuenta } = recorridos();
  const sobran = Object.entries(PENDIENTES).filter(([k, n]) => (cuenta[k] ?? 0) < n);
  assert.deepEqual(sobran, [], 'Estas ya no recorren tanto: actualizá PENDIENTES con el número nuevo.');
});

test('Prioridades busca las tareas de cada negocio por vínculo y los resúmenes por conversación', () => {
  const db = baseVacia();
  const plan = (archivo, fragmento) => {
    const q = consultas().find(c => c.archivo === archivo && c.sql.includes(fragmento));
    assert.ok(q, fragmento);
    return db.prepare('EXPLAIN QUERY PLAN ' + q.sql).all().map(p => p.detail).join('\n');
  };
  // Un índice por tipo de actividad también pasa la regla de SCAN, pero lee todas las tareas
  // por cada negocio, aunque el negocio no tenga ninguna.
  const frenados = plan('bandejaPlata.ts', 'FROM activity_links l');
  assert.match(frenados, /SEARCH l USING (COVERING )?INDEX activity_links_record/);
  assert.match(frenados, /SEARCH a USING INTEGER PRIMARY KEY/);
  const resumenes = plan('bandejaWhatsapp.ts', 'FROM darwin_eventos e');
  assert.match(resumenes, /SEARCH e USING INDEX darwin_eventos_recientes/);
  assert.doesNotMatch(resumenes, /TEMP B-TREE/);
  const contactos = plan('tareaCliente.ts', 'FROM json_each(?) j');
  assert.match(contactos, /SEARCH r USING INTEGER PRIMARY KEY/);
  db.close();
});
