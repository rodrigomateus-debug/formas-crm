import { useEffect, useMemo, useState } from 'react';
import { http, useMeta, useToast, propsOf, OBJECTS, esMarketing, type ObjectType } from '../lib';
import { Modal } from '../components';
import { Select } from '../Select';

// CSV con comillas, separador , o ; (lo detecta), BOM de Excel incluido.
export function parseCsv(text: string): string[][] {
  text = text.replace(/^﻿/, '');
  const firstLine = text.split(/\r?\n/)[0] ?? '';
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');

// Email marketing (marketing.ts, docs/EMAIL-MARKETING.md, parte 2): al importar contactos, Marketing y los administradores
// ven antes cómo vienen los mails (mal escritos, tipeos, dominios sin correo, repetidos, ya dados de baja) y eligen el permiso
// de marketing de todo el archivo. Sin elegir, entran «sin permiso» (IMP-02). Con permiso, confirman que son clientes o lo
// dieron, y queda registrado con su usuario (IMP-07). La supresión manda: los dados de baja siguen así (IMP-03).
interface Revision {
  total: number; ok: number; invalidos: number; tipeos: number; sin_correo: number; suprimidos: number; duplicados: number; de_sector: number; descartables: number; dominios_sin_revisar: number;
  problemas: Array<{ fila: number; email: string; problema: 'invalido' | 'tipeo' | 'sin_correo' | 'suprimido' | 'duplicado' | null; sugerencia?: string; rol?: boolean; descartable?: boolean; motivo_supresion?: string }>;
}
interface OpcionesMk { bases: Record<string, string>; temas: Array<{ clave: string; nombre: string }>; confirmacion: string }
const PROBLEMA: Record<string, string> = { invalido: 'Mal escrito', tipeo: 'Error de tipeo', sin_correo: 'El dominio no recibe mails', suprimido: 'Se dio de baja o rebotó', duplicado: 'Repetido en el archivo' };
type Progreso = { done: number; created: number; updated: number; errors: Array<{ row: number; error: string }>; saltadas: number; marketing: { con_permiso: number; ya_tenia: number; suprimido: number; sin_email: number; en_pausa: number } | null };

export default function ImportModal({ type, onClose }: { type: ObjectType; onClose: () => void }) {
  const { meta } = useMeta();
  const toast = useToast();
  const props = propsOf(meta, type).filter((p) => !p.read_only);
  const [rows, setRows] = useState<string[][] | null>(null);
  const [archivo, setArchivo] = useState('');
  const [map, setMap] = useState<string[]>([]);
  const [progress, setProgress] = useState<Progreso | null>(null);
  const targets = useMemo(() => [
    ...props.map((p) => ({ value: p.name, label: p.label })),
    ...(type !== 'company' ? [{ value: '__company', label: 'Empresa (nombre, para asociar)' }] : []),
  ], [props, type]);
  // Marketing: solo contactos, y solo Marketing y los administradores.
  const conMk = type === 'contact' && (meta.me.role === 'admin' || esMarketing(meta.me)) && !meta.real_user;
  const colEmail = map.indexOf('email');
  const [rev, setRev] = useState<Revision | null>(null);
  const [revisando, setRevisando] = useState(false);
  const [corregir, setCorregir] = useState(true);
  const [saltear, setSaltear] = useState(true);
  const [opc, setOpc] = useState<OpcionesMk | null>(null);
  const [base, setBase] = useState('');
  const [temas, setTemas] = useState<string[]>([]);
  const [detalle, setDetalle] = useState('');
  const [confirmo, setConfirmo] = useState(false);
  useEffect(() => { if (conMk) http<OpcionesMk>('GET', '/marketing/opciones').then((o) => { setOpc(o); setTemas(o.temas.slice(0, 1).map((t) => t.clave)); }).catch(() => {}); }, [conMk]);
  useEffect(() => {
    setRev(null);
    if (!conMk || !rows || colEmail < 0) return;
    setRevisando(true);
    http<Revision>('POST', '/marketing/revisar-emails', { emails: rows.slice(1).map((r) => r[colEmail] ?? '') })
      .then(setRev, (e) => toast((e as Error).message, true)).finally(() => setRevisando(false));
  }, [conMk, rows, colEmail]); // eslint-disable-line react-hooks/exhaustive-deps
  // La revisión numera las filas de datos desde 1, en el orden del archivo.
  const porFila = useMemo(() => new Map((rev?.problemas ?? []).map((p) => [p.fila - 1, p] as const)), [rev]);
  const aSaltear = rev ? rev.invalidos + rev.sin_correo + (corregir ? 0 : rev.tipeos) : 0;
  const faltaMk = conMk && !!base && (!temas.length || !detalle.trim() || !confirmo);

  const load = async (file: File) => {
    const parsed = parseCsv(await file.text());
    if (parsed.length < 2) { toast('El archivo no tiene filas', true); return; }
    setArchivo(file.name);
    setRows(parsed);
    setMap(parsed[0].map((h) => {
      const n = norm(h);
      const alias: Record<string, string> = { nombre: type === 'company' ? 'name' : 'firstname', apellido: 'lastname', mail: 'email', correo: 'email', telefono: 'phone', celular: 'mobilephone', cargo: 'jobtitle', empresa: type === 'company' ? 'name' : '__company', propietario: 'owner_id', monto: 'amount', etapa: 'dealstage' };
      return targets.find((t) => norm(t.label) === n || norm(t.value) === n)?.value ?? alias[n] ?? '';
    }));
  };

  const run = async () => {
    if (!rows) return;
    const data: Array<{ fila: number; o: Record<string, unknown> }> = [];
    let saltadas = 0;
    rows.slice(1).forEach((r, idx) => {
      const o: Record<string, unknown> = {};
      map.forEach((target, i) => {
        if (!target || r[i] == null || r[i] === '') return;
        let v: unknown = r[i].trim();
        if (target === 'owner_id') v = meta.users.find((u) => norm(u.name) === norm(String(v)) || u.email === v)?.id ?? v;
        o[target] = v;
      });
      const p = porFila.get(idx);
      if (p?.problema === 'tipeo' && corregir && p.sugerencia) o.email = p.sugerencia;
      else if (saltear && p && (p.problema === 'invalido' || p.problema === 'sin_correo' || p.problema === 'tipeo')) { saltadas++; return; }
      data.push({ fila: idx + 2, o });
    });
    const mk = conMk && base ? { base, temas, detalle, confirmo, archivo } : null;
    const res: Progreso = { done: 0, created: 0, updated: 0, errors: [], saltadas, marketing: mk ? { con_permiso: 0, ya_tenia: 0, suprimido: 0, sin_email: 0, en_pausa: 0 } : null };
    setProgress({ ...res });
    for (let i = 0; i < data.length; i += 200) {
      const tanda = data.slice(i, i + 200);
      try {
        const r = await http<{ created: number; updated: number; errors: Array<{ row: number; error: string }>; marketing?: NonNullable<Progreso['marketing']> }>('POST', `/import/${type}`,
          { rows: tanda.map((t) => t.o), ...(mk ? { marketing: mk, desde_fila: tanda[0].fila - 1 } : {}) });
        res.created += r.created; res.updated += r.updated;
        res.errors.push(...r.errors.map((e) => ({ row: tanda[e.row - 1]?.fila ?? e.row, error: e.error })));
        if (res.marketing && r.marketing) for (const k of Object.keys(res.marketing) as Array<keyof NonNullable<Progreso['marketing']>>) res.marketing[k] += r.marketing[k] ?? 0;
      } catch (e) {
        res.errors.push({ row: tanda[0].fila, error: (e as Error).message });
      }
      res.done = Math.min(i + 200, data.length);
      setProgress({ ...res });
    }
    toast(`Importación terminada: ${res.created} nuevos, ${res.updated} actualizados`);
  };

  return (
    <Modal title={`Importar ${OBJECTS[type].plural.toLowerCase()}`} onClose={onClose} footer={rows && !progress ? <>
      <button className="btn" onClick={() => setRows(null)}>Otro archivo</button>
      <button className="btn primary" disabled={!map.some(Boolean) || revisando || faltaMk} onClick={run}>Importar {rows.length - 1 - (saltear ? aSaltear : 0)} filas</button>
    </> : <button className="btn" onClick={onClose}>Cerrar</button>}>
      {!rows && <>
        <p style={{ margin: 0 }}>Subí un CSV (Excel → Guardar como CSV). La primera fila son los títulos de las columnas.</p>
        <p className="muted small" style={{ margin: 0 }}>
          {type === 'contact' ? 'Los contactos se buscan por email o teléfono: si ya existen, se completan los datos vacíos.' : type === 'company' ? 'Las empresas se buscan por dominio o nombre: si ya existen, se completan los datos vacíos.' : 'Cada fila crea un registro nuevo.'}
        </p>
        <input type="file" accept=".csv,text/csv" onChange={(e) => e.target.files?.[0] && load(e.target.files[0])} />
      </>}
      {rows && !progress && (
        <div className="stack">
          <b className="small">Relacioná cada columna con una propiedad</b>
          {rows[0].map((h, i) => (
            <div key={i} className="row">
              <span className="grow ellipsis" title={rows[1]?.[i]}>{h} <span className="muted small">· ej. {rows[1]?.[i] || '—'}</span></span>
              <Select className="input" style={{ width: 260 }} value={map[i] ?? ''} onChange={(e) => setMap(map.map((m, j) => (j === i ? e.target.value : m)))}>
                <option value="">No importar</option>
                {targets.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </Select>
            </div>
          ))}
          {conMk && colEmail >= 0 && <RevisionMails rev={rev} revisando={revisando} corregir={corregir} setCorregir={setCorregir} saltear={saltear} setSaltear={setSaltear} aSaltear={aSaltear} />}
          {conMk && opc && <div className="panel panel-body stack" style={{ gap: 8 }}>
            <b className="small">Permiso de marketing de estos contactos</b>
            <Select className="input" value={base} onChange={(e) => { setBase(e.target.value); setConfirmo(false); }}>
              <option value="">Sin permiso: no reciben marketing</option>
              {Object.entries(opc.bases).map(([k, l]) => <option key={k} value={k}>Pueden recibir · {l}</option>)}
            </Select>
            {base && <>
              <div className="row wrap" style={{ gap: 6 }}>
                {opc.temas.map((t) => <button key={t.clave} type="button" className={`chip${temas.includes(t.clave) ? ' on' : ''}`}
                  onClick={() => setTemas((v) => v.includes(t.clave) ? v.filter((x) => x !== t.clave) : [...v, t.clave])}>{t.nombre}</button>)}
              </div>
              <label className="field small">De dónde sale el archivo y cómo dieron el permiso (queda como evidencia en cada contacto)
                <textarea className="input" rows={2} value={detalle} onChange={(e) => setDetalle(e.target.value)} placeholder="Ej.: inscriptos a la feria Expo Regalos 2026; el formulario decía que iban a recibir novedades." />
              </label>
              <label className="row small" style={{ gap: 8, alignItems: 'flex-start' }}>
                <input type="checkbox" checked={confirmo} onChange={(e) => setConfirmo(e.target.checked)} style={{ marginTop: 3 }} />
                <span>{opc.confirmacion}</span>
              </label>
              <span className="muted small">Los que se dieron de baja, rebotaron o marcaron spam siguen sin recibir. Los que ya podían recibir quedan como estaban.</span>
            </>}
          </div>}
        </div>
      )}
      {progress && (
        <div className="stack">
          <div>{progress.done} de {rows!.length - 1 - progress.saltadas} filas · <b>{progress.created}</b> nuevos · <b>{progress.updated}</b> actualizados{progress.saltadas ? ` · ${progress.saltadas} salteadas por el mail` : ''}</div>
          {progress.marketing && <div className="small">Email marketing: <b>{progress.marketing.con_permiso}</b> con permiso · {progress.marketing.ya_tenia} ya lo tenían · {progress.marketing.suprimido} siguen dados de baja o rebotados · {progress.marketing.sin_email} sin email · {progress.marketing.en_pausa} siguen en pausa</div>}
          {progress.errors.length > 0 && <div className="panel panel-body small" style={{ maxHeight: 220, overflow: 'auto' }}>
            {progress.errors.map((e, i) => <div key={i}>Fila {e.row}: {e.error}</div>)}
          </div>}
        </div>
      )}
    </Modal>
  );
}

function RevisionMails({ rev, revisando, corregir, setCorregir, saltear, setSaltear, aSaltear }: {
  rev: Revision | null; revisando: boolean; corregir: boolean; setCorregir: (v: boolean) => void; saltear: boolean; setSaltear: (v: boolean) => void; aSaltear: number;
}) {
  const [ver, setVer] = useState(false);
  if (revisando) return <div className="panel panel-body small muted">Revisando los mails…</div>;
  if (!rev) return null;
  const pl = (n: number, uno: string, varios: string) => (n === 1 ? uno : varios);
  const items: Array<[number, string]> = [[rev.invalidos, pl(rev.invalidos, 'mal escrito', 'mal escritos')], [rev.tipeos, 'con error de tipeo'],
    [rev.sin_correo, pl(rev.sin_correo, 'de un dominio que no recibe mails', 'de dominios que no reciben mails')], [rev.duplicados, pl(rev.duplicados, 'repetido en el archivo', 'repetidos en el archivo')],
    [rev.suprimidos, pl(rev.suprimidos, 'ya dado de baja o rebotado', 'ya dados de baja o rebotados')], [rev.de_sector, 'de un sector (info@, ventas@…)'], [rev.descartables, pl(rev.descartables, 'descartable', 'descartables')]];
  const hay = items.filter(([n]) => n > 0);
  return (
    <div className="panel panel-body stack small" style={{ gap: 6 }}>
      <b>Mails: {rev.ok.toLocaleString('es-AR')} de {rev.total.toLocaleString('es-AR')} bien</b>
      {!hay.length && <span className="muted">No encontré problemas.</span>}
      {hay.length > 0 && <span>{hay.map(([n, t]) => `${n.toLocaleString('es-AR')} ${t}`).join(' · ')}</span>}
      {rev.dominios_sin_revisar > 0 && <span className="muted">{rev.dominios_sin_revisar === 1 ? 'Un dominio no se pudo revisar.' : `${rev.dominios_sin_revisar} dominios no se pudieron revisar.`}</span>}
      {rev.tipeos > 0 && <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={corregir} onChange={(e) => setCorregir(e.target.checked)} />Corregir los errores de tipeo (gmial.com → gmail.com)</label>}
      {(rev.invalidos + rev.sin_correo + (corregir ? 0 : rev.tipeos)) > 0 && <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={saltear} onChange={(e) => setSaltear(e.target.checked)} />{aSaltear === 1 ? 'Saltear la fila con el mail mal escrito o sin correo' : `Saltear las ${aSaltear} filas con el mail mal escrito o sin correo`}</label>}
      {rev.suprimidos > 0 && <span className="muted">Los dados de baja o rebotados se importan igual, pero no reciben marketing.</span>}
      {rev.problemas.length > 0 && <button type="button" className="btn sm ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setVer(!ver)}>{ver ? 'Ocultar el detalle' : 'Ver el detalle'}</button>}
      {ver && <div style={{ maxHeight: 200, overflow: 'auto' }}>
        {rev.problemas.slice(0, 300).map((p) => <div key={`${p.fila}-${p.email}`}>
          {p.email} · {p.problema ? PROBLEMA[p.problema] : p.rol ? 'De un sector' : 'Descartable'}{p.sugerencia ? ` → ${p.sugerencia}` : ''}
        </div>)}
      </div>}
    </div>
  );
}
