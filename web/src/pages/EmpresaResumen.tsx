import { Fragment, type ReactNode } from 'react';
import { http, useMeta, propOf, formatValue, fmtFechaCorta, fmtHaceDias, unidadDeEmpresa, Icon, type CrmRecord, type Meta, type ObjectType } from '../lib';
import { Avatar, EstadoCliente, UnidadBadge, UserChip } from '../components';
import { MarcasRelacion } from '../relacionMarcas';

// Una empresa que no es del perfil de quien mira: de quién es y sus datos básicos, sin actividad ni historial (docs/PERFILES.md,
// «De quién es cada empresa»). Lo que trae lo decide el servidor (src/empresaResumen.ts). En la ficha, la vista previa y el celular.
export interface Resumen { record: CrmRecord; propietario: { id: number; nombre: string | null; activo: boolean } | null; redirect?: number }

// La ficha o, si es una empresa de otra persona, su resumen.
export async function pedirFicha<T extends object>(meta: Meta, type: ObjectType, id: number | string): Promise<T & { resumen?: Resumen }> {
  try { return await http<T>('GET', `/records/${type}/${id}`); } catch (e) {
    if (type !== 'company' || !meta.listado_empresas || !(e as { data?: { ajeno?: boolean } }).data?.ajeno) throw e;
    const resumen = await http<Resumen>('GET', `/empresas/${id}/resumen`);
    return { ...(resumen.redirect ? { redirect: resumen.redirect } : {}), resumen } as unknown as T & { resumen?: Resumen };
  }
}

const DATOS = ['razon_social', 'marcas', 'cuit', 'industry', 'city', 'state', 'grupo'];
export function EmpresaResumen({ r, as: H = 'h1' }: { r: Resumen; as?: 'h1' | 'h2' }) {
  const { meta } = useMeta();
  const { record, propietario } = r;
  const p = record.props;
  const unidades = unidadDeEmpresa(meta, p).keys;
  const filas: Array<[string, ReactNode]> = [
    ['Asignada a', propietario ? <span className="emp-duenio"><UserChip id={propietario.id} name={propietario.nombre} />{!propietario.activo && <span className="muted small">ya no usa el Hub</span>}</span> : 'Sin asignar'],
    ...(unidades.length ? [['Unidad de negocio', <span key="u" className="unidades">{unidades.map((k) => <UnidadBadge key={k} k={k} />)}</span>] as [string, ReactNode]] : []),
    ...(p.estado_cliente ? [['Estado del cliente', <EstadoCliente key="e" value={String(p.estado_cliente)} />] as [string, ReactNode]] : []),
    ...(p.fecha_ultima_compra ? [['Última compra', <>{fmtHaceDias(p.fecha_ultima_compra)} <span className="muted">· {fmtFechaCorta(p.fecha_ultima_compra)}</span></>] as [string, ReactNode]] : []),
    ...DATOS.filter((k) => p[k]).map((k) => [propOf(meta, 'company', k)?.label ?? k, formatValue(meta, 'company', k, p[k], p)] as [string, ReactNode]),
  ];
  return (
    <div className="emp-resumen">
      <div className="emp-cab">
        <Avatar name={record.name} type="company" size="lg" domain={p.domain} />
        <div className="grow"><H>{record.name}</H>{p.domain && <div className="muted small">{p.domain}</div>}<MarcasRelacion props={p} small sinSoloCliente /></div>
      </div>
      <dl className="preview-datos">{filas.map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>)}</dl>
      <p className="muted small emp-nota"><Icon name="lock" size={14} />{propietario ? 'La actividad y el historial los ve quien la tiene asignada.' : 'La actividad y el historial no están en tu perfil.'}</p>
    </div>
  );
}

// Arriba de la actividad de una empresa asignada a otra comercial, que se ve por tener ahí un negocio o un contacto propio.
export const AvisoLimitada = ({ duenio }: { duenio: unknown }) => (
  <p className="muted small emp-nota"><Icon name="lock" size={14} /><span>Esta empresa está asignada a <UserChip id={duenio} size="xs" />. Acá ves lo que hiciste vos y lo de tus registros.</span></p>
);
