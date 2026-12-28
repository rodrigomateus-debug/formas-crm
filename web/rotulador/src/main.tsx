import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MetaProvider, ToastProvider } from '../../src/lib';
import { VersionNueva } from '../../src/VersionNueva';
import { ErrorPantalla } from '../../src/ErrorPantalla';
import '../../src/errores'; // Salud del Hub: avisa lo que se rompe en la pantalla
import App from './App';
import '../../src/styles.css';
import './rotulador.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ToastProvider>
      <MetaProvider>
        <ErrorPantalla>
          <App />
        </ErrorPantalla>
      </MetaProvider>
    </ToastProvider>
    <VersionNueva archivo={`${import.meta.env.BASE_URL}version.json`} nombre="Rotulador" />
  </StrictMode>,
);
