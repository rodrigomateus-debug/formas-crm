import { useState } from 'react';
import { BotonIcono } from '../botones';
import { Icon, useToast } from '../lib';
import { NOMBRE_ROL, QUE_HACE, ROLES, seEspera, type Reparto, type Rol } from '../../../src/eosReglas';
import { usePersonas, type Eos, type Reunion, type UnRol } from './datos';
import { ICONO, ICONO_ROL } from './iconos';
import { ElegirPersona, Foto, Panel } from './partes';

// Los cuatro roles de la reunión (docs/EOS.md): los sortea el Hub al terminar la anterior. Acá se ven, antes y durante, y se
// cambian: los de la próxima, quien lidera el equipo; los de la reunión en curso, quien la conduce.

const dice = (rol: Rol, quien: string) => `${NOMBRE_ROL[rol]}: ${quien}. ${QUE_HACE[rol]}`;
const de = (roles: UnRol[], rol: Rol) => roles.find((r) => r.rol === rol)?.user_id ?? null;

// Cambiar uno. Si se cambiaron dos entre ellos, el cartelito dice los dos.
function useCambiar(t: Eos) {
  const toast = useToast(), { pila } = usePersonas();
  return async (rol: Rol, d: { user_id: number } | { sortear: true }) => {
    const r = await t.hacer('PUT', `/eos/equipos/${t.equipo.id}/roles`, { rol, ...d }) as { pasan: Array<{ rol: Rol; user_id: number }> } | null;
    if (r) toast(r.pasan.map((x) => `${NOMBRE_ROL[x.rol]}: ${pila(x.user_id)}.`).join(' ') || 'Quedó igual.');
  };
}

// Arriba, en la pantalla del equipo: a quién le toca qué. Lo mío, resaltado. Lleva a donde se ve completo.
export function RolesArriba({ t, abrir }: { t: Eos; abrir: () => void }) {
  const { yo, nombre, pila } = usePersonas();
  if (!t.roles.length) return null;
  return <div className="eq-roles" role="group" aria-label={t.reunion ? 'Roles de la reunión' : 'Roles de la próxima reunión'}>{ROLES.map((rol) => { const id = de(t.roles, rol); return id == null ? null : (
    <button key={rol} type="button" className={`eq-rol${id === yo ? ' mio' : ''}`} title={dice(rol, nombre(id))} onClick={abrir}><Icon name={ICONO_ROL[rol]} size={14} /><span>{NOMBRE_ROL[rol]}</span><b>{id === yo ? 'Vos' : pila(id)}</b></button>); })}</div>;
}

// Completo: qué hace cada uno y quién lo tiene. `falta`: quién no vino, que al empezar deja su rol para sortear.
export function PanelRoles({ t, titulo, nota, falta = [] }: { t: Eos; titulo: string; nota?: string; falta?: number[] }) {
  const { nombre } = usePersonas(), cambiar = useCambiar(t), puede = t.reunion ? t.reunion.conduce : t.manda;
  const ids = t.reunion ? t.miembros.filter((id) => seEspera(t.reunion!.asistencia[id])) : t.miembros.filter((id) => !falta.includes(id));
  if (!t.roles.length) return null;
  return (
    <Panel icono={ICONO.roles} titulo={titulo} nota={nota} ayuda="Se sortean al terminar cada reunión: nadie repite el de la última y todos pasan por los cuatro">
      <div className="eq-roles-g">{ROLES.map((rol) => { const id = de(t.roles, rol); return (
        <div className="eq-it" key={rol}><Icon name={ICONO_ROL[rol]} size={18} /><div className="grow">{NOMBRE_ROL[rol]}<div className="small muted">{QUE_HACE[rol]}</div></div>
          {id != null && falta.includes(id) ? <span className="small muted">Se sortea al empezar</span>
            : puede ? <><ElegirPersona ids={ids} value={id} onChange={(x) => { if (x && x !== id) void cambiar(rol, { user_id: x }); }} label={NOMBRE_ROL[rol]} />{ids.length > 1 && <BotonIcono icono="refresh" titulo={`Sortear de nuevo: ${NOMBRE_ROL[rol]}`} chico onClick={() => void cambiar(rol, { sortear: true })} />}</>
              : <><Foto id={id} /><span>{nombre(id)}</span></>}</div>); })}</div>
    </Panel>
  );
}

// En la reunión, al costado. Quien la conduce toca uno para cambiarlo.
export function RolesSala({ t, r }: { t: Eos; r: Reunion }) {
  const { nombre, pila } = usePersonas(), cambiar = useCambiar(t), [abierto, setAbierto] = useState<Rol | null>(null), estan = t.miembros.filter((id) => seEspera(r.asistencia[id]));
  if (!Object.keys(r.roles).length) return null;
  return (
    <div className="eq-asistencia"><h3><Icon name={ICONO.roles} size={17} />Roles</h3>{ROLES.map((rol) => { const id = r.roles[rol]; return id == null ? null : (
      <div key={rol}><button type="button" className="eq-rolsala" disabled={!r.conduce} aria-expanded={r.conduce ? abierto === rol : undefined} title={dice(rol, nombre(id))} onClick={() => setAbierto(abierto === rol ? null : rol)}><Icon name={ICONO_ROL[rol]} size={16} /><span className="grow">{NOMBRE_ROL[rol]}</span><b className="ellipsis">{pila(id)}</b></button>
        {r.conduce && abierto === rol && <div className="row"><ElegirPersona ids={estan} value={id} onChange={(x) => { setAbierto(null); if (x && x !== id) void cambiar(rol, { user_id: x }); }} label={NOMBRE_ROL[rol]} />{estan.length > 1 && <BotonIcono icono="refresh" titulo={`Sortear de nuevo: ${NOMBRE_ROL[rol]}`} chico onClick={() => { setAbierto(null); void cambiar(rol, { sortear: true }); }} />}</div>}</div>); })}</div>
  );
}

// En una línea: los de una reunión que ya pasó, y los de hoy en el título grande con el que empieza.
export function RolesFila({ roles, conNombre = false }: { roles: Reparto; conNombre?: boolean }) {
  const { nombre, pila } = usePersonas();
  return <>{ROLES.map((rol) => { const id = roles[rol]; return id == null ? null : <span key={rol} className="eq-con" title={dice(rol, nombre(id))}><Icon name={ICONO_ROL[rol]} size={conNombre ? 20 : 15} />{conNombre ? <>{NOMBRE_ROL[rol]}: {pila(id)}</> : <Foto id={id} />}</span>; })}</>;
}
