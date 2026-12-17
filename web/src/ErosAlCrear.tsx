import { lazy, Suspense, type RefObject } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { useMeta } from './lib';

// El dibujo se descarga solo para Eros Presa (migración 0111). Si falta, la pantalla sigue funcionando.
const Vuelo = lazy(() => import('./VueloEros').catch(() => ({ default: () => null })));

export function ErosAlCrear({ id, blanco }: { id: number; blanco: RefObject<HTMLButtonElement> }) {
  const { meta } = useMeta();
  const { state, key } = useLocation();
  const navegacion = useNavigationType();
  // Campañas abre con PUSH y Documentos con REPLACE. Recargar o volver al mismo registro es POP.
  if (navegacion === 'POP' || state?.altaId !== id || meta.me.id !== 84378462 || meta.real_user) return null;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return null;
  return <Suspense fallback={null}><Vuelo key={key} blanco={blanco} /></Suspense>;
}
