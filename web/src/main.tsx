import { EMPRESA } from '../../src/empresa';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { MetaProvider, ToastProvider } from './lib';
import Raiz from './Raiz';
import { avisarError } from './errores'; // Salud del Hub: avisa al Hub lo que se rompe en la pantalla (docs/SALUD.md)
import { VersionNueva } from './VersionNueva';
import { ErrorPantalla } from './ErrorPantalla';
import './instalar'; // service worker y «Instalar el Hub en la compu» (docs/ESCRITORIO.md)
import './styles.css';
import './pantallaChica.css'; // notebooks de 14 pulgadas o menos
import './menuIconos.css'; // la barra lateral achicada a solo los íconos

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <MetaProvider>
          <ErrorPantalla>
            <Raiz />
          </ErrorPantalla>
        </MetaProvider>
      </ToastProvider>
    </BrowserRouter>
    {/* Afuera de todo: tiene que andar también si la versión vieja se rompió o no pudo abrir. */}
    <VersionNueva archivo="/version.json" nombre={EMPRESA.hub} onNoPudo={() => avisarError('No se pudo actualizar a la versión nueva: después de recargar dos veces sigue la vieja.')} />
  </StrictMode>,
);
