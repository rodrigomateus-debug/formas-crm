import { useState } from 'react';
import { fmtDate, http, useAsync, useToast } from '../lib';
import { Beta } from '../beta';
import { BotonAgregar, BotonIcono, MostrarOcultar } from '../botones';
import { Select } from '../Select';
import { nombrePide, TIPOS_PIDE, type Pide, type Pregunta, type Respuesta } from '../rotuloPide';
import '../rotulos.css';

// «Cómo trabaja este cliente» en la ficha de la empresa (Rodrigo 29/12/2026; docs/CLIENTE-PIDE.md): lo que pide siempre, con quién lo
// anotó y de dónde salió, y los códigos que usa. El Depósito lo ve al imprimir los rótulos, que es donde se puede completar.
interface Datos { pide: Pide[]; codigos: Array<{ id: number; nuestro: string; nombre: string | null; codigo: string | null; at: string }>; con_grupo: boolean; puede: boolean; preguntas: Pregunta[]; no_pide: Respuesta[] }

export function ComoTrabajaCard({ companyId }: { companyId: number }) {
  const toast = useToast();
  const res = useAsync(() => http<Datos>('GET', `/records/company/${companyId}/pide`), [companyId]);
  const [alta, setAlta] = useState(false);
  const [codigos, setCodigos] = useState(false);
  const d = res.data;
  const borrar = async (url: string, que: string) => {
    if (!confirm(que)) return;
    try { await http('DELETE', `/records/company/${companyId}/${url}`); res.reload(); } catch (e) { toast((e as Error).message, true); }
  };
  const contestar = async (p: Pregunta, respuesta: string) => {
    try { await http('POST', `/records/company/${companyId}/pregunta`, { clave: p.clave, respuesta }); res.reload(); } catch (e) { toast((e as Error).message, true); }
  };
  const pregunta = d?.preguntas[0];
  return (
    <div className="panel assoc-card">
      <div className="panel-head"><h3>Cómo trabaja este cliente <Beta de="cliente-pide" /></h3>
        {d?.puede && !alta && <BotonAgregar onClick={() => setAlta(true)}>Agregar</BotonAgregar>}</div>
      <div className="panel-body como-trabaja">
        {res.error && <p className="small muted" role="alert">{res.error}</p>}
        {d && !d.pide.length && !d.no_pide.length && !pregunta && !alta && <p className="small muted">Anotá lo que pide siempre, por ejemplo su orden de compra en el rótulo. El Depósito lo ve antes de imprimir.</p>}
        {pregunta && !alta && <section className="rot-pregunta" aria-label="Pregunta del Hub">
          <p><b>{pregunta.texto}</b><small>{pregunta.por}</small></p>
          <div>{([['si', 'Sí'], ['no', 'No'], ['no_se', 'No sé']] as const).map(([k, t]) => <button key={k} type="button" className="btn sm" onClick={() => void contestar(pregunta, k)}>{t}</button>)}</div>
        </section>}
        {!!d?.pide.length && <ul>{d.pide.map((p) => <li key={p.id}><span><b>{nombrePide(p.tipo)}</b>
          {p.lugar_texto && <small>Solo al entregar en {p.lugar_texto}</small>}
          {p.company_id !== companyId ? <small>De {p.cliente}, para todo el grupo</small> : p.grupo && <small>Vale para todo el grupo</small>}
          <small>{[`${p.quien ?? 'El Hub'}, ${fmtDate(p.at)}`, p.detalle].filter(Boolean).join(' · ')}</small></span>
          {d.puede && p.company_id === companyId && <BotonIcono icono="x" titulo={`Quitar: ${nombrePide(p.tipo)}`} chico onClick={() => void borrar(`pide/${p.id}`, `¿Quitar «${nombrePide(p.tipo)}»? El Hub deja de controlarlo.`)} />}</li>)}</ul>}
        {!!d?.no_pide.length && <ul>{d.no_pide.map((r) => <li key={r.id}><span>No pide: {nombrePide(r.tipo).toLowerCase()}
          {r.lugar_texto && <small>Al entregar en {r.lugar_texto}</small>}<small>{r.quien ?? 'Alguien'}, {fmtDate(r.at)}</small></span>
          {d.puede && <BotonIcono icono="x" titulo={`Volver a preguntar: ${nombrePide(r.tipo)}`} chico onClick={() => void borrar(`respuestas/${r.id}`, '¿Borrar esta respuesta? El Hub lo vuelve a preguntar.')} />}</li>)}</ul>}
        {alta && <Alta companyId={companyId} conGrupo={!!d?.con_grupo} onCerrar={() => setAlta(false)} onListo={() => { setAlta(false); res.reload(); }} />}
        {!!d?.codigos.length && <>
          <MostrarOcultar abierto={codigos} onClick={() => setCodigos(!codigos)}>{`Códigos de sus productos (${d.codigos.length})`}</MostrarOcultar>
          {codigos && <ul>{d.codigos.map((x) => <li key={x.id}><span><b>{[x.codigo, x.nombre].filter(Boolean).join(' · ')}</b><small>{x.nuestro}</small></span>
            {d.puede && <BotonIcono icono="x" titulo={`Olvidar el código de ${x.nuestro}`} chico onClick={() => void borrar(`codigos/${x.id}`, `¿Olvidar cómo llama a ${x.nuestro}?`)} />}</li>)}</ul>}
        </>}
      </div>
    </div>
  );
}

function Alta({ companyId, conGrupo, onCerrar, onListo }: { companyId: number; conGrupo: boolean; onCerrar: () => void; onListo: () => void }) {
  const toast = useToast();
  const [tipo, setTipo] = useState<string>(TIPOS_PIDE[0].id);
  const [lugar, setLugar] = useState('');
  const [detalle, setDetalle] = useState('');
  const [grupo, setGrupo] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const guardar = async () => {
    setGuardando(true);
    try { await http('POST', `/records/company/${companyId}/pide`, { tipo, lugar, detalle, grupo }); onListo(); } catch (e) { toast((e as Error).message, true); setGuardando(false); }
  };
  return (
    <form className="como-trabaja-alta" onSubmit={(e) => { e.preventDefault(); void guardar(); }}>
      <label className="field">Qué pide<Select className="input" value={tipo} onChange={(e) => setTipo(e.target.value)}>{TIPOS_PIDE.map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}</Select></label>
      <label className="field">Solo en una dirección (opcional)<input className="input" value={lugar} maxLength={200} placeholder="Calle y altura" onChange={(e) => setLugar(e.target.value)} /></label>
      <label className="field">De dónde salió (opcional)<input className="input" value={detalle} maxLength={300} placeholder="Por ejemplo, un mail del cliente" onChange={(e) => setDetalle(e.target.value)} /></label>
      {conGrupo && <label className="como-trabaja-grupo"><input type="checkbox" checked={grupo} onChange={(e) => setGrupo(e.target.checked)} />También para las otras empresas del grupo</label>}
      <div className="como-trabaja-botones"><button type="button" className="btn sm" onClick={onCerrar}>Cancelar</button><button type="submit" className="btn primary sm" disabled={guardando}>Guardar</button></div>
    </form>
  );
}
