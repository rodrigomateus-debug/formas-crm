import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { MetaProvider, ToastProvider } from './lib';
import Raiz from './Raiz';
import { ErrorPantalla } from './ErrorPantalla';
import './errores'; // Salud del Hub: avisa al Hub lo que se rompe en la pantalla (docs/SALUD.md)
import './instalar'; // service worker y «Instalar el Hub en la compu» (docs/ESCRITORIO.md)
import './styles.css';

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
  </StrictMode>,
);
