import { EMPRESA } from '../../src/empresa';
import { lazy, Suspense } from 'react';
import { useMeta, Cargando, esDeposito } from './lib';
import { useModoMovil } from './movil/modo';
import { usePresencia } from './presencia';
import { importarConRecarga } from './recargaVersion';

// Qué CRM se dibuja: el de escritorio o la versión celular (perfiles Ventas y Logística en el teléfono, docs/MOVIL.md). Cada uno se baja
// por separado, así el teléfono no carga todo el escritorio (revisión del 18/11/2026: tardaba 3 s con 4G lenta).
const Escritorio = lazy(importarConRecarga(() => import('./App')));
const Movil = lazy(importarConRecarga(() => import('./movil/Movil')));
// La nota de una reunión de EOS (docs/EOS.md), con el link que se comparte: una página sola, para cualquier perfil y pantalla.
const NotaEos = lazy(importarConRecarga(() => import('./eos/Nota')));
// Perfil Depósito: una sola pantalla, «Hoy en el depósito», en compu, tablet y celular (docs/DEPOSITO.md). No baja el escritorio.
const Deposito = lazy(importarConRecarga(() => import('./deposito/Deposito')));

export default function Raiz() {
  const { meta } = useMeta();
  const modo = useModoMovil(meta.me);
  const deposito = esDeposito(meta.me);
  usePresencia();   // quién está usando el Hub: se cuenta en todas las versiones; las fotos van solo en la de escritorio
  return (
    <Suspense fallback={<Cargando pantalla texto={`Abriendo ${EMPRESA.hub}…`} />}>
      {window.location.pathname.startsWith('/nota/') ? <NotaEos /> : deposito ? <Deposito /> : modo.movil ? <Movil perfil={modo.movil} /> : <Escritorio puedeVolver={modo.puedeVolver} />}
    </Suspense>
  );
}
