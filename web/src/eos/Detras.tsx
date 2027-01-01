import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { AvisoError, Cargando, http, Icon, useAsync } from '../lib';
import { Select } from '../Select';
import { ThCol, totalTexto, useOrden } from '../tablas';
import { enMeta, sumarDias } from '../../../src/eosReglas';
import { diaMes, dm, usePersonas, verMeta, verValor, type Eos, type Numero } from './datos';
import { ICONO, Ico } from './iconos';
import { AAsuntos, Foto, Panel, Vacio } from './partes';

// Un número del tablero por dentro: cómo viene y qué hay detrás (docs/EOS.md, «Vínculos»), que son los pedidos, los negocios o las no conformidades de esa semana,
// según lo que puede ver cada uno.
interface Fila { id: number; objeto: 'order' | 'deal' | 'nc'; nombre: string; url: string; dia: string | null; monto: number | null; tarde: boolean; pactada: string | null; detalle: string | null; persona: number | null }
const QUE = { order: ['pedido', 'pedidos'], deal: ['negocio', 'negocios'], nc: ['no conformidad', 'no conformidades'] } as const;
interface Datos { semana: string; filas: Fila[]; total: number; ocultos: number; motivo?: string; ahora?: boolean }

function Detras({ t, n, semana, elegir }: { t: Eos; n: Numero; semana: string; elegir: (s: string) => void }) {
  const { data, error, loading, reload } = useAsync(() => http<Datos>('GET', `/eos/numeros/${n.id}/detalle?semana=${semana}`), [n.id, semana]), enReunion = new URLSearchParams(useLocation().search).get('t') === 'reunion';
  const fs = data?.filas ?? [], conMonto = fs.some((f) => f.monto != null), conPactada = fs.some((f) => f.pactada), [todas, setTodas] = useState(false);
  const { filas, orden, setOrden } = useOrden(fs, { nombre: (f) => f.nombre, dia: (f) => f.dia, pactada: (f) => f.pactada, monto: (f) => f.monto, persona: (f) => f.persona }), ve = todas ? filas : filas.slice(0, 12);
  const que = QUE[fs[0]?.objeto ?? (n.fuente === 'nc_abiertas' ? 'nc' : 'order')];
  const valor = n.valores[t.semanas.indexOf(semana)], tarde = fs.filter((f) => f.tarde).length;
  return (
    <Panel icono={ICONO.detras} titulo="Qué hay detrás" nota={data && !data.motivo ? `${totalTexto(data.total, data.total, que[0], que[1])}${tarde ? `, ${tarde} tarde` : ''}` : undefined}
      ayuda="Se arma ahora con lo que hay en el Hub. El número quedó fijo el lunes, así que puede no dar justo."
      acciones={<Select className="input eq-persona" value={semana} onChange={(e) => elegir(e.target.value)} aria-label="Semana">{t.semanas.map((s) => <option key={s} value={s}>{dm(s)} al {dm(sumarDias(s, 6))}</option>)}</Select>}>
      {error ? <AvisoError mensaje={error} reintentar={reload} /> : loading && !data ? <Cargando chico /> : data?.motivo ? <Vacio>{data.motivo}</Vacio> : !fs.length ? <Vacio>{data?.total ? `Hay ${data.total}, pero no están en tu perfil.` : 'Esa semana no hubo ninguno.'}</Vacio> : <>
        <div className="table-wrap eq-lisa"><table className="grid eq-detras"><thead><tr>
          <ThCol col="nombre" orden={orden} onOrden={setOrden}>Qué</ThCol><ThCol col="dia" orden={orden} onOrden={setOrden} num>{conPactada ? 'Entregado' : 'Día'}</ThCol>
          {conPactada && <ThCol col="pactada" orden={orden} onOrden={setOrden} num>Pactado</ThCol>}{conMonto && <ThCol col="monto" orden={orden} onOrden={setOrden} num>Monto</ThCol>}<ThCol col="persona" orden={orden} onOrden={setOrden}>De</ThCol></tr></thead>
          <tbody>{ve.map((f) => (
            <tr key={`${f.objeto}${f.id}`}><td className="eq-quees"><Icon name={f.objeto === 'nc' ? 'alert' : f.objeto} size={15} /><div><Link className="eq-lk" to={f.url} target={enReunion ? '_blank' : undefined}>{f.nombre}</Link>{f.detalle && <div className="small muted">{f.detalle}</div>}</div></td>
              <td className={`numcell${f.tarde ? ' eq-mal' : ''}`}>{f.tarde && <Ico name={ICONO.hora} dice="Llegó tarde" size={13} />} {f.dia ? diaMes(f.dia) : ''}</td>
              {conPactada && <td className="numcell">{f.pactada ? diaMes(f.pactada) : ''}</td>}{conMonto && <td className="numcell">{verValor(f.monto, 'pesos')}</td>}<td>{f.persona ? <Foto id={f.persona} /> : null}</td></tr>))}</tbody></table></div>
        {(filas.length > ve.length || !!data?.ocultos || valor != null) && <div className="eq-it small muted">{filas.length > ve.length && <button type="button" className="btn sm" onClick={() => setTodas(true)}>Ver los {filas.length}</button>}
          <span className="grow">{data?.ahora ? 'Las que están abiertas ahora.' : valor != null && <>Esa semana el número fue <b className={enMeta(valor, n.meta, n.regla) === false ? 'eq-mal' : undefined}>{verValor(valor, n.unidad)}</b>.</>}{data?.ocultos ? ` Hay ${data.ocultos} que no están en tu perfil.` : ''}</span></div>}
      </>}
    </Panel>
  );
}

export function DetalleNumero({ t, n, volver }: { t: Eos; n: Numero; volver: () => void }) {
  const [semana, setSemana] = useState(t.semanas[0]);
  const { nombre } = usePersonas(), va = enMeta(n.valores[0], n.meta, n.regla), vs = [...n.valores].reverse(), sem = [...t.semanas].reverse();
  const W = 560, H = 130, ancho = W / vs.length, max = Math.max(...vs.map((v) => v ?? 0), n.meta ?? 0, 1) * 1.08, y = (v: number) => H - (Math.max(0, v) / max) * H;
  return (
    <>
      <div className="row wrap eq-titulo"><button type="button" className="btn" onClick={volver} aria-label="Volver al tablero"><Icon name="chevron" size={14} />Tablero</button><h2>{n.nombre}</h2>
        {n.valores[0] == null ? <span className="tag bad">Falta cargar</span> : va == null ? null : <span className={`tag ${va ? 'ok' : 'bad'}`}>{va ? 'En meta' : 'Fuera de meta'}</span>}
        <span className="grow" /><AAsuntos t={t} origen="numero" id={n.id} titulo={`${n.nombre}: ${n.valores[0] == null ? 'falta cargar' : 'fuera de meta'}`} /></div>
      <div className="eq-dos">
        <Panel icono={ICONO.tablero} titulo="Últimas 13 semanas" nota={<span className="eq-con"><Ico name={ICONO.meta} dice="Meta" />{verMeta(n)}</span>}>
          <div className="panel-body"><svg viewBox={`0 0 ${W} ${H + 20}`} className="eq-barras" role="img" aria-label={`${n.nombre}: ${vs.map((v, i) => `semana del ${dm(sem[i])}, ${v == null ? 'sin dato' : verValor(v, n.unidad)}`).join('; ')}`}>
            {vs.map((v, i) => v != null && <rect key={sem[i]} x={i * ancho + 5} width={ancho - 10} y={Math.min(y(v), H - 2)} height={Math.max(2, H - y(v))} rx="3" className={`${enMeta(v, n.meta, n.regla) === false ? 'mal' : ''}${n.fuente ? ' toca' : ''}${n.fuente && sem[i] !== semana ? ' otra' : ''}`} onClick={n.fuente ? () => setSemana(sem[i]) : undefined}><title>{`Semana del ${dm(sem[i])}: ${verValor(v, n.unidad)}`}</title></rect>)}
            {n.meta != null && <line x1="0" x2={W} y1={y(n.meta)} y2={y(n.meta)} />}
            {[0, 6, 12].map((i) => <text key={i} x={i * ancho + ancho / 2} y={H + 15} textAnchor="middle">{dm(sem[i])}</text>)}
          </svg></div>
        </Panel>
        <Panel icono={n.fuente ? ICONO.solo : ICONO.mano} titulo={n.fuente ? 'Se carga solo' : 'Se carga a mano'}>
          <div className="eq-it"><Foto id={n.duenio_id} /><span className="grow">{n.duenio_id ? nombre(n.duenio_id) : 'Falta elegir quién'}<div className="small muted">{n.fuente ? 'Los lunes a las 9, con lo que hay en el Hub.' : 'Antes de cada reunión.'}</div></span></div>
        </Panel>
      </div>
      {n.fuente && <div className="eq-abajo"><Detras t={t} n={n} semana={semana} elegir={setSemana} /></div>}
    </>
  );
}
